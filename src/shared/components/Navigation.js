/**
 * Navigation Component
 * Global navigation header for all pages
 */
class Navigation {
    // Cache key for storing user display data
    static USER_DISPLAY_CACHE_KEY = 'userDisplayCache';
    // Owned by MediaPlayerService; Navigation only reads it.
    static MEDIA_PLAYER_SETUP_KEY = 'mediaplayer_setup_v1';
    // Setup errors that mean "set up, but the service does not answer right now".
    static MEDIA_PLAYER_TRANSIENT_ERRORS = new Set(['connection_failed', 'timeout', 'torrent_not_configured', 'engine_closed']);
    // The year-in-review card's texts while i18n has not answered (`profile.year_review.*`).
    static YEAR_INVITE_FALLBACK = {
        dialog_label: 'Итоги {year}',
        banner_title: 'Ваш сеанс года готов',
        invite_text: 'Любимые фильмы, часы у экрана и ваши оценки за год.',
        banner_watch: 'Смотреть',
        banner_hide: 'Скрыть до следующего года',
        banner_hidden: 'Скрыто до следующего года. Итоги остаются в «Статистике» и в меню аккаунта.'
    };
    // Networked games with news for other pages. Imports stay literal: the page
    // bundler keeps a script with a relative import() out of a bundle.
    static GAME_NOTIFIERS = [
        {
            property: 'battleshipNotifier',
            pagePath: '/src/pages/battleship/',
            label: 'Battleship',
            load: () => import('./BattleshipNotifier.js').then(module => module.BattleshipNotifier)
        },
        {
            property: 'chessNotifier',
            pagePath: '/src/pages/chess/',
            label: 'Chess',
            load: () => import('./ChessNotifier.js').then(module => module.ChessNotifier)
        }
    ];

    /**
     * Whether the person has connected MediaPlayer in Settings. Downloads exist only
     * then: without it there is no Downloads entry at all. A setup that worked but
     * whose service is down right now still counts, so the page can say so.
     */
    static isMediaPlayerSetUp(enabled, setup) {
        if (enabled !== true || !setup || typeof setup !== 'object' || setup.enabled !== true) return false;
        if (setup.status === 'ready') return true;
        return setup.status === 'error'
            && Boolean(String(setup.installPath || '').trim())
            && Navigation.MEDIA_PLAYER_TRANSIENT_ERRORS.has(String(setup.errorCode || ''));
    }

    /** The name a profile shows, falling back to the session's own copy of the user. */
    static displayTextFor(profile, user) {
        if (profile?.displayNameFormat === 'username' && profile.username) return profile.username;
        const fullName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ');
        return fullName || profile?.displayName || user?.displayName || user?.email || 'User';
    }

    constructor(currentPage = '') {
        if (typeof window !== 'undefined' && window.navigationInstance instanceof Navigation) {
            const existing = window.navigationInstance;
            if (currentPage && currentPage !== existing.currentPage) {
                existing.currentPage = currentPage;
                existing.setActivePage(currentPage);
            }
            window.navigation = existing;
            return existing;
        }
        this.currentPage = currentPage;
        this.user = null;
        this.authCheckInterval = null;
        this.userId = null;
        this.watchlistService = null;
        this.favoriteService = null;
        this.watchingService = null;
        this.cachedUserDisplay = null;
        this.showGames = false;
        this.showDownloads = false;
        this.showRadio = false;
        this._updateInProgress = false;
        this._pendingUser = null;
        this._searchNavigationPending = false;
        this._stopRadioPolling = null;
        if (typeof window !== 'undefined') {
            window.navigationInstance = this;
            window.navigation = this;
            window.addEventListener('pagehide', () => this.destroy(), { once: true });
        }
        this.init();
    }

    async init() {
        window.ThemeService?.applyCurrentTheme();

        // CRITICAL: Load this BEFORE rendering, so nothing in the bar changes width a frame later
        await this.loadFirstPaintState();
        
        // Initialize i18n via dynamic import to maintain compatibility with non-module scripts
        try {
            const module = await import('../i18n/I18n.js');
            this.i18n = module.i18n;
            if (this.i18n) {
                if (!this.i18n.currentLocale || this.i18n.currentLocale === 'en') {
                    await this.i18n.init();
                }

                // Keep the protected admin surface consistent with its Russian copy.
                // This is intentionally local to the page and does not persist a global preference.
                if (this.currentPage === 'admin') {
                    this.i18n.currentLocale = 'ru';
                }
            }
        } catch (e) {
            console.warn('Navigation: i18n module not loaded', e);
        }

        this.render();
        this.setupEventListeners();
        this.setupAuthListener();
        this.setupDisplayCacheListener();
        this.setupNewsCount();
        
        if (this.i18n) {
            this.i18n.translatePage(); // Translate newly inserted navigation
        }
        if (this.currentPage !== 'admin') {
            void import('./WhatsNewDialog.js').then(module => module.showWhatsNew())
                .catch(error => console.warn('Navigation: release notes unavailable', error));
            void import('./HubPrompt.js').then(module => module.showHubPrompt())
                .catch(error => console.warn('Navigation: Extension Hub prompt unavailable', error));
            // Popcorn, the mascot, lives in the bar between the logo and the sections.
            void import('../mascot/Mascot.js').then(module => module.mountMascot())
                .catch(error => console.warn('Navigation: mascot unavailable', error));
        }
    }

    /**
     * Reads from chrome.storage.local what the first paint needs.
     */
    async loadFirstPaintState() {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                const result = await chrome.storage.local.get([
                    Navigation.USER_DISPLAY_CACHE_KEY,
                    'isAuthenticated',
                    'user',
                    'showGames',
                    'showAnimeRadio',
                    'mediaPlayerEnabled',
                    Navigation.MEDIA_PLAYER_SETUP_KEY
                ]);
                this.showGames = Boolean(result.showGames);
                // The radio sits in the bar's flow, so it must be there from the first paint.
                this.showRadio = Boolean(result.showAnimeRadio);
                this.showDownloads = Navigation.isMediaPlayerSetUp(
                    result.mediaPlayerEnabled,
                    result[Navigation.MEDIA_PLAYER_SETUP_KEY]
                );
                if (result.isAuthenticated) {
                    this.cachedUserDisplay = await this.bestKnownUserDisplay(result[Navigation.USER_DISPLAY_CACHE_KEY], result.user);
                }
            }
        } catch (error) {
            console.warn('Navigation: Could not load cached user display:', error);
        }
    }

    /**
     * The saved display if it belongs to this session, however old: Firestore
     * corrects it anyway, and it is the closest guess. Otherwise the profile the
     * popup keeps, as signing in there saves no display, then the session's copy.
     */
    async bestKnownUserDisplay(cache, user) {
        if (cache) {
            if (cache.uid === user?.uid) return cache;
            await chrome.storage.local.remove([Navigation.USER_DISPLAY_CACHE_KEY]);
        }
        if (!user) return null;
        const profileKey = `user_profile_${user.uid}`;
        const { [profileKey]: profile } = await chrome.storage.local.get([profileKey]);
        return {
            uid: user.uid,
            displayName: Navigation.displayTextFor(profile, user),
            photoURL: profile?.photoURL || user.photoURL || null
        };
    }

    /**
     * Listen for display cache changes from other tabs
     */
    setupDisplayCacheListener() {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
            chrome.storage.onChanged.addListener((changes, areaName) => {
                if (areaName === 'local' && changes[Navigation.USER_DISPLAY_CACHE_KEY]) {
                    const newCache = changes[Navigation.USER_DISPLAY_CACHE_KEY].newValue;
                    this.handleDisplayCacheUpdate(newCache);
                }
                if (areaName === 'local' && changes.navRankFrame) {
                    this.applyRankFrame(changes.navRankFrame.newValue);
                }
            });
        }
        chrome.storage?.local?.get(['navRankFrame']).then(result => this.applyRankFrame(result?.navRankFrame)).catch(() => {});
    }

    /**
     * Profile rank frame around the navbar avatar. The profile page publishes
     * {uid, level} to chrome.storage.local (level 0 = no frame or hidden by the
     * owner), so other pages draw it without reading Firestore.
     */
    async applyRankFrame(state) {
        const frame = document.getElementById('navRankFrame');
        if (!frame) return;
        const uid = this.user?.uid || this.cachedUserDisplay?.uid;
        const level = Number(state?.level) || 0;
        if (!state || !uid || state.uid !== uid || level === 0) {
            frame.hidden = true;
            frame.innerHTML = '';
            return;
        }
        try {
            const { renderAvatarFrame } = await import('../achievements/AchievementBadge.js');
            // The navbar avatar is small: rays and wings would only blur into it.
            frame.innerHTML = renderAvatarFrame(level, { label: false, compact: true });
            frame.hidden = false;
        } catch (error) {
            console.warn('Navigation: rank frame unavailable', error);
        }
    }

    /**
     * Handle display cache updates from other tabs
     */
    handleDisplayCacheUpdate(newCache) {
        if (newCache && this.user && newCache.uid === this.user.uid) {
            this.cachedUserDisplay = newCache;
            // Update UI without full re-render
            const userAvatar = document.getElementById('navUserAvatar');
            const userName = document.getElementById('navUserName');
            if (userAvatar && newCache.photoURL) {
                userAvatar.src = newCache.photoURL;
            }
            if (userName && newCache.displayName) {
                userName.textContent = newCache.displayName;
            }
            // console.log('Navigation: Updated display from other tab cache:', newCache.displayName);
        }
    }



    /**
     * Get the absolute URL for a page
     */
    getPageUrl(page) {
        switch (page) {
            case 'home':
                return chrome.runtime.getURL('src/pages/home/home.html');
            case 'search':
                return chrome.runtime.getURL('src/pages/search/search.html');
            case 'ratings':
                return chrome.runtime.getURL('src/pages/ratings/ratings.html');
            case 'bookmarks':
                return chrome.runtime.getURL('src/pages/bookmarks/bookmarks.html');
            case 'random':
                return chrome.runtime.getURL('src/pages/random/random.html');
            case 'profile':
                return chrome.runtime.getURL('src/pages/profile/profile.html');
            case 'settings':
                return chrome.runtime.getURL('src/pages/settings/settings.html');
            case 'admin':
                return chrome.runtime.getURL('src/pages/admin/admin.html');
            case 'calendar':
                return chrome.runtime.getURL('src/pages/calendar/calendar.html');
            case 'live':
                return chrome.runtime.getURL('src/pages/live/live.html');
            case 'downloads':
                return chrome.runtime.getURL('src/pages/downloads/downloads.html');
            case 'box-office':
                return chrome.runtime.getURL('src/pages/box-office/box-office.html');
            case 'games':
                return chrome.runtime.getURL('src/pages/games/games.html');
            case 'news':
                return chrome.runtime.getURL('src/pages/news/news.html');
            default:
                console.warn(`[Navigation] No URL mapping for page: "${page}", falling back to "#"`);
                return '#';
        }
    }

    render() {
        // Check if navigation already exists in DOM
        const existingNav = document.querySelector('.nav-header');
        if (existingNav) {
            // Navigation already rendered, just set active page
            this.setActivePage(this.currentPage);
            return;
        }

        // Everything in the bar sits where the account block leaves room, so it
        // paints in its final shape, as far as anything known so far can tell.
        const cachedName = this.cachedUserDisplay?.displayName || 'User';
        const cachedAvatar = this.cachedUserDisplay?.photoURL || chrome.runtime.getURL('src/shared/assets/icons/app/icon48.png');
        const isSignedIn = !!this.cachedUserDisplay;
        // The seasonal mark is a declared logo: SeasonalThemeService swaps it when the season changes.
        const seasonId = window.SeasonalThemeService?.getActiveDecor?.()?.id || '';

        const navHTML = `
            <header class="nav-header">
                <div class="nav-container">
                    <!-- Logo Section -->
                    <a href="${this.getPageUrl('home')}" class="nav-logo" id="navLogo" aria-label="${this.i18n?.get('navbar.home') || 'Главная'}" data-seasonal-logo="nav-logo-image"${seasonId ? ` data-seasonal-logo-for="${seasonId}"` : ''}>
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" class="nav-logo-image nav-logo-image--default" aria-hidden="true" style="fill: var(--theme-text-primary, currentColor);"><g transform="translate(28 112) rotate(-14) translate(0 -42)"><path fill-rule="evenodd" d="M11 0H189A11 11 0 0 1 200 11V31A11 11 0 0 1 189 42H11A11 11 0 0 1 0 31V11A11 11 0 0 1 11 0ZM22 34L36 8L56 8L42 34ZM66 34L80 8L100 8L86 34ZM110 34L124 8L144 8L130 34ZM154 34L168 8L188 8L174 34Z"/></g><path fill-rule="evenodd" d="M46 120H210A18 18 0 0 1 228 138V218A18 18 0 0 1 210 236H46A18 18 0 0 1 28 218V138A18 18 0 0 1 46 120ZM110 155Q110 148 116.12 151.4L157.88 174.6Q164 178 157.88 181.4L116.12 204.6Q110 208 110 201Z"/></svg>${window.SeasonalThemeService?.getLogoMarkup?.('nav-logo-image', seasonId || undefined) || ''}
                    </a>

                    <!-- Mobile Toggle: last in the bar on phones (order in navigation.css) -->
                    <button type="button" class="nav-mobile-toggle" id="navMobileToggle" aria-controls="navMenu" aria-expanded="false" aria-label="${this.i18n?.get('navbar.open_menu') || 'Открыть меню'}">
                        <span>${this.icon('MENU')}</span>
                    </button>

                    <!-- Sections, centred. Those that do not fit move into «Ещё» (fitSections). -->
                    <nav class="nav-menu" id="navMenu">
                        <div class="nav-item" data-nav-section>
                            <a href="${this.getPageUrl('random')}" class="nav-link" data-page="random" id="navRandom">
                                <span class="nav-icon">${this.icon('DICE')}</span>
                                <span data-i18n="navbar.random">Random</span>
                            </a>
                        </div>

                        <div class="nav-item" data-nav-section>
                            <a href="${this.getPageUrl('ratings')}" class="nav-link" data-page="ratings" id="navRatings">
                                <span class="nav-icon">${this.icon('RATED')}</span>
                                <span data-i18n="navbar.rated">Rated</span>
                            </a>
                        </div>

                        <!-- «Афиша» entries: always in its menu on wider screens, rows of the burger menu on phones -->
                        <div class="nav-item nav-item--afisha" data-nav-afisha>
                            <a href="${this.getPageUrl('live')}" class="nav-link" data-page="live" id="navLive">
                                <span class="nav-icon">${this.icon('LIVE')}</span>
                                <span data-i18n="navbar.live">Эфир</span>
                            </a>
                        </div>

                        <div class="nav-item nav-item--afisha" data-nav-afisha>
                            <a href="${this.getPageUrl('box-office')}" class="nav-link" data-page="box-office" id="navBoxOffice">
                                <span class="nav-icon">${this.icon('CHART_BARS')}</span>
                                <span data-i18n="navbar.box_office">Прокат</span>
                            </a>
                        </div>

                        <!-- «Новости»: the count of items new since the last visit (refreshNewsCount) -->
                        <div class="nav-item nav-item--afisha" data-nav-afisha>
                            <a href="${this.getPageUrl('news')}" class="nav-link" data-page="news" id="navNews">
                                <span class="nav-icon">${this.icon('DOCUMENT')}</span>
                                <span data-i18n="navbar.news">Новости</span>
                                <span class="nav-mine-count" data-news-count hidden></span>
                            </a>
                        </div>

                        <!-- «Афиша»: «Эфир» and «Прокат», plus the sections that do not fit (fitSections) -->
                        <div class="nav-item nav-item--more" id="navMoreItem" hidden>
                            <button type="button" class="nav-link nav-more-toggle" id="navMoreBtn" aria-expanded="false" aria-controls="navMoreMenu">
                                <span class="nav-icon">${this.icon('FILM')}</span>
                                <span data-i18n="navbar.afisha">Афиша</span>
                                <span class="nav-mine-dot" id="navAfishaDot" hidden></span>
                                <span class="nav-more-chevron">${this.icon('CHEVRON_DOWN')}</span>
                            </button>
                            <div class="nav-user-dropdown nav-more-dropdown" id="navMoreMenu" inert></div>
                        </div>

                        <!-- Phones only: the icons of the right side, with their names -->
                        <div class="nav-menu-mine" role="group" aria-labelledby="navMenuMineLabel">
                            <div class="nav-menu-mine__label" id="navMenuMineLabel" data-i18n="navbar.mine">Моё</div>
                            <a href="${this.getPageUrl('bookmarks')}" class="nav-link" data-page="bookmarks">
                                <span class="nav-icon">${this.icon('BOOKMARK')}</span>
                                <span data-i18n="bookmarks.title">Закладки</span>
                            </a>
                            <a href="${this.getPageUrl('calendar')}" class="nav-link" data-page="calendar">
                                <span class="nav-icon">${this.icon('CALENDAR')}</span>
                                <span data-i18n="navbar.calendar">Календарь</span>
                            </a>
                            <a href="${this.getPageUrl('downloads')}" class="nav-link" data-page="downloads" id="navMenuDownloads" style="display: ${this.showDownloads ? 'flex' : 'none'};">
                                <span class="nav-icon">${this.icon('DOWNLOADS')}</span>
                                <span data-i18n="navbar.downloads">Загрузки</span>
                            </a>
                            <a href="${this.getPageUrl('games')}" class="nav-link" data-page="games" id="navMenuGames" style="display: ${this.showGames ? 'flex' : 'none'};">
                                <span class="nav-icon">${this.icon('GAMES')}</span>
                                <span data-i18n="navbar.games">Мини-игры</span>
                            </a>
                        </div>
                    </nav>

                    <!-- Right side: search | my lists | radio and games | account. A wrapper of
                         its own, as wide a column as the logo's, so the sections sit in the page's middle. -->
                    <div class="nav-end">
                    <div class="nav-search-container">
                        <button type="button" class="nav-search-toggle" id="navSearchToggle" aria-controls="navSearchInputWrapper" aria-expanded="false" aria-label="${this.i18n?.get('navbar.search') || 'Поиск фильмов'}" title="${this.i18n?.get('navbar.search') || 'Поиск фильмов'}">
                            <span class="nav-icon">${this.icon('SEARCH')}</span>
                        </button>
                        <div class="nav-search-input-wrapper" id="navSearchInputWrapper">
                            <input type="text" class="nav-search-input" id="navSearchInput" data-i18n="navbar.search_placeholder" placeholder="Search movies...">
                        </div>

                        <!-- «Моё»: bookmarks, calendar and downloads in one menu. Their counts sit by
                             their rows; the button shows one dot while any of them has something new. -->
                        <div class="nav-group nav-group--mine">
                            <div class="nav-mine">
                                <button type="button" class="nav-link nav-mine-toggle" id="navMineBtn" aria-expanded="false" aria-controls="navMineMenu">
                                    <span class="nav-icon">${this.icon('BOOKMARK')}</span>
                                    <span data-i18n="navbar.mine">Моё</span>
                                    <span class="nav-mine-dot" id="navMineDot" hidden></span>
                                    <span class="nav-more-chevron">${this.icon('CHEVRON_DOWN')}</span>
                                </button>
                                <div class="nav-user-dropdown nav-mine-dropdown" id="navMineMenu" inert>
                                    <a href="${this.getPageUrl('bookmarks')}" class="nav-dropdown-item" id="navBookmarksBtn" data-page="bookmarks">
                                        <span class="nav-dropdown-icon">${this.icon('BOOKMARK')}</span>
                                        <span data-i18n="bookmarks.title">Закладки</span>
                                        <span class="nav-mine-count" data-mine-count="bookmarks" hidden></span>
                                    </a>
                                    <a href="${this.getPageUrl('calendar')}" class="nav-dropdown-item" id="navCalendarBtn" data-page="calendar">
                                        <span class="nav-dropdown-icon">${this.icon('CALENDAR')}</span>
                                        <span data-i18n="navbar.calendar">Календарь</span>
                                        <span class="nav-mine-count" data-mine-count="calendar" hidden></span>
                                    </a>
                                    <!-- Downloads: only once MediaPlayer is connected in Settings -->
                                    <a href="${this.getPageUrl('downloads')}" class="nav-dropdown-item" id="navDownloadsBtn" data-page="downloads" style="display: ${this.showDownloads ? 'flex' : 'none'};">
                                        <span class="nav-dropdown-icon">${this.icon('DOWNLOADS')}</span>
                                        <span data-i18n="navbar.downloads">Загрузки</span>
                                        <span class="nav-mine-count" data-mine-count="downloads" hidden></span>
                                    </a>
                                </div>
                            </div>
                        </div>

                        <!-- The group and its line hide when neither radio nor games is on (navigation.css) -->
                        <div class="nav-group nav-group--play">
                            <!-- Radio: one button; the player opens under it. Settings shows and hides it by id. -->
                            <div id="navigationLeft" class="nav-radio" style="display: ${this.showRadio ? 'flex' : 'none'};">
                                <button type="button" class="nav-icon-btn nav-radio-toggle" id="navRadioToggle" aria-expanded="false" aria-controls="navRadioPanel" aria-label="${this.i18n?.get('navbar.radio') || 'Радио'}" title="${this.i18n?.get('navbar.radio') || 'Радио'}">
                                    <span class="nav-icon nav-radio-idle">${this.icon('HEADPHONES')}</span>
                                    <span class="nav-radio-eq" aria-hidden="true"><i></i><i></i><i></i></span>
                                </button>
                                <div class="nav-radio-panel" id="navRadioPanel" role="group" aria-label="${this.i18n?.get('navbar.radio') || 'Радио'}" inert>
                                    <div class="nav-radio-meta" id="radioMeta">
                                        <img class="nav-radio-poster" id="radioPoster" alt="" style="display:none;">
                                        <div class="nav-radio-meta-text">
                                            <span class="nav-radio-track" id="radioTrackName">Anime Radio</span>
                                            <span class="nav-radio-duration" id="radioDuration"></span>
                                        </div>
                                    </div>
                                    <div class="nav-radio-row">
                                        <span class="nav-radio-controls">
                                            <button type="button" class="nav-radio-btn" id="radioPlayBtn" aria-label="${this.i18n?.get('navbar.radio_play') || 'Слушать'}" title="${this.i18n?.get('navbar.radio_play') || 'Слушать'}"><svg data-icon="PLAY" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg></button>
                                            <button type="button" class="nav-radio-btn" id="radioStopBtn" aria-label="${this.i18n?.get('navbar.radio_stop') || 'Остановить'}" title="${this.i18n?.get('navbar.radio_stop') || 'Остановить'}" style="display:none;"><svg data-icon="STOP" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.5 4H13.5A2.5 2.5 0 0 1 16 6.5V13.5A2.5 2.5 0 0 1 13.5 16H6.5A2.5 2.5 0 0 1 4 13.5V6.5A2.5 2.5 0 0 1 6.5 4Z"/></svg></button>
                                        </span>
                                        <span id="volumeControl" class="nav-radio-volume">
                                            <span id="volumeIcon"><svg data-icon="VOLUME_HIGH" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.4A3.8 3.8 0 0 1 13.6 12.6M15.8 4.6A7.6 7.6 0 0 1 15.8 15.4"/></svg></span>
                                            <input type="range" id="volumeSlider" class="nav-radio-slider" aria-label="${this.i18n?.get('navbar.radio_volume') || 'Громкость'}"
                                                min="0" max="1" step="0.05" value="0.8">
                                        </span>
                                    </div>
                                    <div class="nav-radio-sources" role="group" aria-label="${this.i18n?.get('navbar.radio_station') || 'Станция'}">
                                        <button type="button" class="nav-radio-source" aria-pressed="false" data-radio-source="anison">Anison FM</button>
                                        <button type="button" class="nav-radio-source" aria-pressed="false" data-radio-source="radionami">Radio Nami</button>
                                    </div>
                                </div>
                            </div>

                            <a href="${this.getPageUrl('games')}" class="nav-icon-btn" data-page="games" id="navGamesBtn" aria-label="${this.i18n?.get('navbar.games') || 'Мини-игры'}" title="${this.i18n?.get('navbar.games') || 'Мини-игры'}" style="display: ${this.showGames ? 'inline-flex' : 'none'};">
                                <span class="nav-icon">${this.icon('GAMES')}</span>
                            </a>
                        </div>
                    </div>

                    <!-- User Section -->
                    <div class="nav-user" id="navUser">
                        <!-- User Profile Dropdown -->
                        <div class="nav-user-profile" id="navUserProfile" style="display: ${isSignedIn ? 'block' : 'none'};">
                            <button type="button" class="nav-user-trigger" id="navUserTrigger" aria-controls="navUserDropdown" aria-expanded="false">
                                <span class="nav-user-avatar-wrap"><img src="${cachedAvatar}" alt="User" class="nav-user-avatar" id="navUserAvatar"><span class="nav-rank-frame" id="navRankFrame" hidden></span></span>
                                <span class="nav-user-name" id="navUserName">${this.escapeHtml(cachedName)}</span>
                                <span class="nav-dropdown-arrow">${this.icon('CHEVRON_DOWN')}</span>
                            </button>
                            
                            <!-- Dropdown Menu -->
                            <div class="nav-user-dropdown" id="navUserDropdown">
                                <a href="${this.getPageUrl('profile')}" class="nav-dropdown-item" id="navDropdownSettings">
                                    <span class="nav-dropdown-icon">${this.icon('USER')}</span>
                                    <span data-i18n="navbar.view_profile">View Profile</span>
                                </a>
                                <!-- «Итоги года»: from 24 December to 31 January (yearReviewWindow.js) -->
                                <a href="${this.getPageUrl('profile')}?yearReview=open" class="nav-dropdown-item" id="navDropdownYearReview" style="display: none;">
                                    <span class="nav-dropdown-icon">${this.icon('MOVIE_CLAPPER')}</span>
                                    <span id="navYearReviewLabel"></span>
                                </a>
                                <a href="${this.getPageUrl('settings')}" class="nav-dropdown-item" id="navDropdownSettingsPage">
                                    <span class="nav-dropdown-icon">${this.icon('SETTINGS')}</span>
                                    <span data-i18n="navbar.settings">Settings</span>
                                </a>
                                <a href="${this.getPageUrl('admin')}" class="nav-dropdown-item" id="navDropdownAdmin" style="display: none;">
                                    <span class="nav-dropdown-icon">${this.icon('ADMIN')}</span>
                                    <span data-i18n="navbar.admin_panel">Admin Panel</span>
                                </a>
                                <div class="nav-theme" role="radiogroup" aria-label="${this.i18n?.get('navbar.theme') || 'Тема'}">
                                    ${this.themeOption('dark', 'MOON', 'Тёмная')}
                                    ${this.themeOption('light', 'SUN', 'Светлая')}
                                    ${this.themeOption('auto', 'SYSTEM', 'Как в системе')}
                                </div>
                                <div class="nav-dropdown-divider"></div>
                                <button type="button" class="nav-dropdown-item nav-dropdown-logout" id="navDropdownLogout">
                                    <span class="nav-dropdown-icon">${this.icon('LOGOUT')}</span>
                                    <span data-i18n="navbar.log_out">Log Out</span>
                                </button>
                            </div>
                        </div>
                        
                        <!-- A guest has no account menu: theme and language are in Settings -->
                        <a href="${this.getPageUrl('settings')}" class="nav-icon-btn" id="navGuestSettingsBtn" data-page="settings" aria-label="${this.i18n?.get('navbar.settings') || 'Настройки'}" title="${this.i18n?.get('navbar.settings') || 'Настройки'}" style="display: ${isSignedIn ? 'none' : 'flex'};">
                            <span class="nav-icon">${this.icon('SETTINGS')}</span>
                        </a>

                        <!-- Sign In Button (for non-authenticated users) -->
                        <button class="nav-signin-btn" id="navSignInBtn" style="display: ${isSignedIn ? 'none' : 'flex'};">
                            <span class="nav-signin-icon">${this.icon('USER')}</span>
                            <span data-i18n="navbar.sign_in">Sign In</span>
                        </button>
                    </div>
                    </div>
                </div>
            </header>
        `;

        // Insert navigation at the beginning of body
        document.body.insertAdjacentHTML('afterbegin', navHTML);
        
        // Set active page
        this.setActivePage(this.currentPage);
    }

    setupEventListeners() {
        // Pages can create Navigation twice (Home: the auto-init below and the page's own).
        // The bar is rendered once, so its controls are bound once: a second click handler
        // on the burger would open and close the phone menu in the same click.
        const header = document.querySelector('.nav-header');
        if (header && header.dataset.listenersAttached !== 'true') {
            header.dataset.listenersAttached = 'true';
            this.bindBarControls();
        }
        this.watchBarSettings();
    }

    bindBarControls() {
        // Mobile toggle
        const mobileToggle = document.getElementById('navMobileToggle');
        const navMenu = document.getElementById('navMenu');
        
        if (mobileToggle && navMenu) {
            mobileToggle.addEventListener('click', () => {
                // One menu at a time: the radio panel or the account menu closes under it.
                if (!navMenu.classList.contains('active')) this.closeAllDropdowns();
                const isOpen = navMenu.classList.toggle('active');
                mobileToggle.setAttribute('aria-expanded', String(isOpen));
            });
        }

        // Navigation links
        const navLinks = document.querySelectorAll('.nav-link');
        navLinks.forEach(link => {
            link.addEventListener('mousedown', (e) => {
                // If it's not a left click, let the browser handle it (e.g. middle click for new tab)
                if (e.button !== 0) return;
                
                const page = link.dataset.page;
                if (!page) return;
                e.preventDefault();
                this.navigateToPage(page);
            });
        });

        // «Итоги YYYY» in the account menu: a plain click opens the story on this page; the
        // link itself (the profile with `?yearReview=open`) is for a new tab.
        document.getElementById('navDropdownYearReview')?.addEventListener('click', (e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            this.closeAllDropdowns();
            void this.openYearReviewHere(document.getElementById('navUserTrigger'));
        });

        // Logo click - go to popup/home
        const navLogo = document.getElementById('navLogo');
        if (navLogo) {
            navLogo.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                this.navigateToPage('home');
            });
        }

        // User dropdown functionality
        this.setupUserDropdown();

        // Sign In button
        const signInBtn = document.getElementById('navSignInBtn');
        if (signInBtn) {
            signInBtn.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                this.handleSignIn();
            });
        }

        // Search toggle functionality
        this.setupSearchToggle();

        // Radio player
        this.setupRadioPlayer();

        // Bookmarks button functionality
        const bookmarksBtn = document.getElementById('navBookmarksBtn');
        if (bookmarksBtn) {
            bookmarksBtn.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                // console.log('Bookmarks button clicked');
                e.preventDefault();
                this.navigateToPage('bookmarks');
            });
        } else {
            console.error('Bookmarks button not found in DOM during setup');
        }

        const calendarBtn = document.getElementById('navCalendarBtn');
        if (calendarBtn) {
            calendarBtn.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                this.navigateToPage('calendar');
            });
        }

        const downloadsBtn = document.getElementById('navDownloadsBtn');
        if (downloadsBtn) {
            downloadsBtn.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                this.navigateToPage('downloads');
            });
        }

        this.setupMoreMenu();
        this.setupMineMenu();
        this.setupRadioPanel();
        this.setupSectionFitting();

        // Close mobile menu when clicking outside
        document.addEventListener('mousedown', (e) => {
            if (navMenu && !navMenu.contains(e.target) && !mobileToggle.contains(e.target)) {
                navMenu.classList.remove('active');
                mobileToggle.setAttribute('aria-expanded', 'false');
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && navMenu?.classList.contains('active')) {
                navMenu.classList.remove('active');
                mobileToggle.setAttribute('aria-expanded', 'false');
                mobileToggle.focus();
            }
        });
    }

    /** Settings changed in another tab (or in Settings) reach the bar without a reload. */
    watchBarSettings() {
        if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local') return;
            if (changes.showGames) {
                const btn = document.getElementById('navGamesBtn');
                if (btn) {
                    btn.style.display = changes.showGames.newValue ? 'inline-flex' : 'none';
                }
                const menuGames = document.getElementById('navMenuGames');
                if (menuGames) menuGames.style.display = changes.showGames.newValue ? 'flex' : 'none';
                this.showGames = Boolean(changes.showGames.newValue);
                this.fitSections();
                if (this.showGames && this.user) this.startGameNotifiers(this.user);
                else this.stopGameNotifiers();
            }
            if (changes.showAnimeRadio) {
                this.showRadio = Boolean(changes.showAnimeRadio.newValue);
                const radioBlock = document.getElementById('navigationLeft');
                if (radioBlock) radioBlock.style.display = this.showRadio ? 'flex' : 'none';
                if (!this.showRadio) this.closeRadioPanel();
                this.fitSections();
            }
            if (changes.mediaPlayerEnabled || changes[Navigation.MEDIA_PLAYER_SETUP_KEY]) {
                void this.refreshDownloadsEntry();
            }
            // The story opened, its banner hidden or the year's answer learnt on another page.
            if (Object.keys(changes).some(key => key.startsWith('yearReview'))) {
                void this.refreshYearReviewCue();
            }
        });
    }

    /**
     * The year-in-review card over the page (YearReviewInvite.js) while the year is offered to
     * this account and not yet opened; yearReviewCue.js decides. Not on the profile, which has
     * its own banner, nor in the admin panel. Guests never get it.
     */
    async refreshYearReviewCue(user = this.user) {
        const token = (this._yearCueToken || 0) + 1;
        this._yearCueToken = token;
        const onProfileOrAdmin = this.currentPage === 'profile' || this.currentPage === 'admin'
            || /\/src\/pages\/(?:profile|admin)\//.test(window.location.pathname);
        let year = null;
        try {
            if (user?.uid && !onProfileOrAdmin) {
                const { cueYear } = await import('../utils/yearReviewCue.js');
                year = await cueYear({ uid: user.uid, count: (uid, reviewYear) => this.countYearRatings(uid, reviewYear) });
            }
            if (token !== this._yearCueToken) return;
            if (year === null && !document.getElementById('yearReviewInvite') && !this._yearInviteLoaded) return;
            const invite = await import('./YearReviewInvite.js');
            this._yearInviteLoaded = true;
            if (token !== this._yearCueToken) return;
            if (year === null) {
                invite.removeYearReviewInvite();
                return;
            }
            const t = (key, params = {}) => {
                const fullKey = `profile.year_review.${key}`;
                let text = this.i18n?.get(fullKey);
                if (!text || text === fullKey) text = Navigation.YEAR_INVITE_FALLBACK[key] || '';
                return Object.entries(params).reduce((result, [name, value]) => result.replaceAll(`{${name}}`, String(value)), text);
            };
            invite.showYearReviewInvite({
                year,
                href: `${this.getPageUrl('profile')}?yearReview=open`,
                t,
                open: opener => { void this.openYearReviewHere(opener); }
            });
        } catch (error) {
            console.warn('Navigation: year in review card unavailable', error);
        }
    }

    /**
     * Opens the year in review on the page the person is on (YearReviewLauncher.js, imported on
     * the click; it loads what the page lacks and reads only then). Opening it takes the card
     * away through `yearReviewOpened`. Without the launcher the profile opens it as before.
     * @param {Element|null} opener - the clicked control: it waits and gets the focus back
     */
    async openYearReviewHere(opener = null) {
        let launcher;
        try {
            launcher = await import('../../pages/profile/YearReviewLauncher.js');
        } catch (error) {
            console.warn('Navigation: year in review cannot open here', error);
            window.location.assign(`${this.getPageUrl('profile')}?yearReview=open`);
            return;
        }
        await launcher.openYearReview({ opener });
    }

    /**
     * Ratings the account first gave in the year, up to MIN_YEAR_RATINGS of them: enough to
     * know whether the year has a review. Ratings are public; null when Firestore is not here.
     */
    async countYearRatings(uid, year) {
        const manager = typeof firebaseManager !== 'undefined' ? firebaseManager : null;
        await manager?.waitForAuthReady?.(10000);
        const db = manager?.db;
        if (!db) return null;
        const [{ yearBounds }, { MIN_YEAR_RATINGS }] = await Promise.all([
            import('../utils/yearReviewWindow.js'),
            import('../utils/yearReviewCue.js')
        ]);
        const { from, to } = yearBounds(year);
        const snapshot = await db.collection('ratings')
            .where('userId', '==', uid)
            .where('createdAt', '>=', new Date(from))
            .where('createdAt', '<', new Date(to))
            .orderBy('createdAt', 'desc')
            .limit(MIN_YEAR_RATINGS)
            .get();
        return snapshot.size;
    }

    /** «Итоги YYYY» in the account menu while the year in review is offered. */
    async showYearReviewEntry() {
        const item = document.getElementById('navDropdownYearReview');
        if (!item) return;
        try {
            const { reviewNow, windowYear } = await import('../utils/yearReviewWindow.js');
            const year = windowYear(reviewNow());
            if (year === null) return;
            const label = this.i18n?.get('navbar.year_review');
            document.getElementById('navYearReviewLabel').textContent = (label && label !== 'navbar.year_review' ? label : 'Итоги {year}').replace('{year}', year);
            item.style.display = 'flex';
        } catch (error) {
            console.warn('Navigation: year in review entry unavailable', error);
        }
    }

    setupUserDropdown() {
        const userTrigger = document.getElementById('navUserTrigger');
        const userDropdown = document.getElementById('navUserDropdown');
        const dropdownSettings = document.getElementById('navDropdownSettings');
        const dropdownLogout = document.getElementById('navDropdownLogout');

        if (userTrigger && userDropdown) {
            // Prevent duplicate listeners
            if (userTrigger.dataset.listenerAttached === 'true') {
                return;
            }
            userTrigger.dataset.listenerAttached = 'true';
            
            // Toggle dropdown on user trigger click
            userTrigger.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                
                const isOpen = userDropdown.classList.contains('active');
                
                // Close all other dropdowns first
                this.closeAllDropdowns();
                
                if (!isOpen) {
                    userDropdown.classList.add('active');
                    userDropdown.inert = false;
                    userTrigger.classList.add('active');
                    userTrigger.setAttribute('aria-expanded', 'true');
                }
            });

            this.showYearReviewEntry();

            // Settings dropdown item (View Profile)
            if (dropdownSettings) {
                dropdownSettings.addEventListener('mousedown', (e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    this.closeAllDropdowns();
                    this.navigateToPage('profile');
                });
            }

            // Settings page dropdown item
            const dropdownSettingsPage = document.getElementById('navDropdownSettingsPage');
            if (dropdownSettingsPage) {
                dropdownSettingsPage.addEventListener('mousedown', (e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    this.closeAllDropdowns();
                    this.navigateToPage('settings');
                });
            }

            // Admin Panel dropdown item
            const dropdownAdmin = document.getElementById('navDropdownAdmin');
            if (dropdownAdmin) {
                dropdownAdmin.addEventListener('mousedown', (e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    this.closeAllDropdowns();
                    this.navigateToPage('admin');
                });
            }

            const themeRadios = [...(userDropdown.querySelectorAll?.('input[name="navTheme"]') ?? [])];
            if (window.ThemeService && themeRadios.length) {
                const showTheme = () => {
                    const preference = window.ThemeService.getPreference();
                    themeRadios.forEach(radio => { radio.checked = radio.value === preference; });
                };
                showTheme();
                window.ThemeService.subscribe(showTheme);
                themeRadios.forEach(radio => radio.addEventListener('change', () => window.ThemeService.applyTheme(radio.value)));
            }

            // Logout dropdown item
            if (dropdownLogout) {
                dropdownLogout.addEventListener('click', () => {
                    this.closeAllDropdowns();
                    this.handleLogout();
                });
            }

            // Close dropdown when clicking outside. Only this one: the radio and «Ещё» close
            // on their own outside clicks, so a click inside them keeps them open.
            document.addEventListener('mousedown', (e) => {
                if (!userTrigger.contains(e.target) && !userDropdown.contains(e.target)) {
                    this.closeUserDropdown();
                }
            });

            // Escape closes this menu only: the others close themselves and take focus back
            // to their own button.
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && userDropdown.classList.contains('active')) {
                    this.closeUserDropdown();
                    userTrigger.focus();
                }
            });
        }
    }

    closeAllDropdowns() {
        this.closeMoreMenu();
        this.closeMineMenu();
        this.closeRadioPanel();
        this.closeUserDropdown();
    }

    closeUserDropdown() {
        const userDropdown = document.getElementById('navUserDropdown');
        const userTrigger = document.getElementById('navUserTrigger');
        
        if (userDropdown && userTrigger) {
            userDropdown.classList.remove('active');
            userDropdown.inert = true;
            userTrigger.classList.remove('active');
            userTrigger.setAttribute('aria-expanded', 'false');
        }
    }

    setupSearchToggle() {
        const searchToggle = document.getElementById('navSearchToggle');
        const searchInputWrapper = document.getElementById('navSearchInputWrapper');
        const searchInput = document.getElementById('navSearchInput');

        if (!searchToggle || !searchInputWrapper || !searchInput) return;

        // Toggle search input on button click
        // The open field covers the bar's middle: sections under it move into «Ещё» meanwhile.
        const closeSearch = () => {
            if (!searchInputWrapper.classList.contains('active')) return;
            searchInputWrapper.classList.remove('active');
            searchToggle.setAttribute('aria-expanded', 'false');
            this.fitSections();
        };
        searchToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = searchInputWrapper.classList.contains('active');
            
            if (isOpen) {
                const query = searchInput.value.trim();
                if (query) {
                    closeSearch();
                    this.navigateToSearchWithQuery(query);
                }
            } else {
                searchInputWrapper.classList.add('active');
                searchToggle.setAttribute('aria-expanded', 'true');
                this.fitSections();
                searchInput.focus();
            }
        });

        // Handle Enter key to navigate to search page
        searchInput.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;

            e.preventDefault();
            if (e.repeat || this._searchNavigationPending) return;

            const query = searchInput.value.trim();
            closeSearch();
            this.navigateToSearchWithQuery(query);
        });

        // Close search when clicking outside
        document.addEventListener('mousedown', (e) => {
            if (!searchToggle.contains(e.target) && !searchInputWrapper.contains(e.target)) {
                closeSearch();
            }
        });

        // Close search on Escape key
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && searchInputWrapper.classList.contains('active')) {
                closeSearch();
                searchToggle.focus();
            }
        });
    }

    navigateToSearchWithQuery(query) {
        if (this._searchNavigationPending) return;

        const normalizedQuery = String(query ?? '').trim();
        const queryString = normalizedQuery ? `?q=${encodeURIComponent(normalizedQuery)}` : '';
        const searchUrl = chrome.runtime.getURL(`src/pages/search/search.html${queryString}`);
        this._searchNavigationPending = true;

        if (window.location.pathname.includes('popup.html')) {
            chrome.tabs.create({ url: searchUrl });
        } else {
            window.location.href = searchUrl;
        }
    }

    async setupRadioPlayer() {
        const playBtn = document.getElementById('radioPlayBtn');
        const stopBtn = document.getElementById('radioStopBtn');
        const volumeSlider = document.getElementById('volumeSlider');
        const volumeIcon = document.getElementById('volumeIcon');
        const trackNameEl = document.getElementById('radioTrackName');
        const durationEl = document.getElementById('radioDuration');
        const posterEl = document.getElementById('radioPoster');

        // A second Navigation on the page must not send every command twice.
        if (!playBtn || !stopBtn || playBtn.dataset.listenerAttached === 'true') return;
        playBtn.dataset.listenerAttached = 'true';

        // Check visibility setting
        const radioBlock = document.getElementById('navigationLeft');
        if (radioBlock) {
            chrome.storage.local.get('showAnimeRadio', (data) => {
                radioBlock.style.display = (data?.showAnimeRadio ?? false) ? 'flex' : 'none';
            });
        }

        // Stream URL resolver (fresh cache-buster per play for Anison.FM)
        const getStreamUrl = (source) => (source === 'radionami'
            ? 'https://relay.radionami.com/any-anime.ru'
            : `https://pool.anison.fm/AniSonFM(320)?nocache=${Date.now()}`);

        // Read selected source
        let currentSource = 'anison';
        try {
            const data = await new Promise(resolve => {
                chrome.storage.local.get('animeRadioSource', resolve);
            });
            currentSource = data.animeRadioSource || 'anison';
        } catch { /* default */ }

        // The station choice in the player: the same setting as in Settings. The background
        // switches the stream when it changes; the listener below updates this player.
        const sourceButtons = [...document.querySelectorAll('[data-radio-source]')];
        const showSource = () => sourceButtons.forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.radioSource === currentSource));
        });
        showSource();
        sourceButtons.forEach(button => button.addEventListener('click', () => {
            const source = button.dataset.radioSource;
            if (source === currentSource) return;
            chrome.storage.local.set({ animeRadioSource: source });
        }));

        // Helper to send commands to the offscreen radio via background
        const radioCmd = (type, data = {}) => {
            return chrome.runtime.sendMessage({ type, ...data });
        };

        // Listen for storage changes to update UI dynamically
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes.animeRadioSource) {
                const newSource = changes.animeRadioSource.newValue;
                if (newSource && newSource !== currentSource) {
                    currentSource = newSource;
                    showSource();
                    if (currentSource === 'radionami') {
                        if (trackNameEl) trackNameEl.textContent = 'Radio Nami';
                        if (posterEl) posterEl.style.display = 'none';
                        if (durationEl) durationEl.textContent = '';
                        stopMetaPolling();
                    } else if (currentSource === 'anison') {
                        if (trackNameEl) trackNameEl.textContent = 'Anison.FM';
                        radioCmd('RADIO_GET_STATE').then(state => {
                            if (state && state.isPlaying) {
                                startMetaPolling();
                            }
                        }).catch(() => {});
                    }
                }
            }
        });

        const updateVolumeIcon = (vol) => {
            if (!volumeIcon) return;
            if (vol == 0) volumeIcon.innerHTML = `<svg data-icon="VOLUME_MUTE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.8L18 12.2M18 7.8L13.6 12.2"/></svg>`;
            else if (vol < 0.5) volumeIcon.innerHTML = `<svg data-icon="VOLUME_LOW" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.4A3.8 3.8 0 0 1 13.6 12.6"/></svg>`;
            else volumeIcon.innerHTML = `<svg data-icon="VOLUME_HIGH" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.4A3.8 3.8 0 0 1 13.6 12.6M15.8 4.6A7.6 7.6 0 0 1 15.8 15.4"/></svg>`;
        };

        // --- Metadata display for Anison.FM ---
        let metaInterval = null;
        let countdownInterval = null;
        let remainingSeconds = 0;

        const formatTime = (totalSec) => {
            if (totalSec <= 0) return '';
            const m = Math.floor(totalSec / 60);
            const s = totalSec % 60;
            return `${m}:${s.toString().padStart(2, '0')}`;
        };

        const parseDuration = (str) => {
            // "2:40" → 160 seconds
            if (!str) return 0;
            const parts = str.split(':').map(Number);
            if (parts.length === 2) return parts[0] * 60 + parts[1];
            if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
            return 0;
        };

        const startCountdown = () => {
            stopCountdown();
            countdownInterval = setInterval(() => {
                if (remainingSeconds > 0) {
                    remainingSeconds--;
                    if (durationEl) durationEl.textContent = formatTime(remainingSeconds);
                } else {
                    // Time's up — fetch fresh metadata
                    updateMetadata();
                }
            }, 1000);
        };

        const stopCountdown = () => {
            if (countdownInterval) {
                clearInterval(countdownInterval);
                countdownInterval = null;
            }
        };

        const updateMetadata = async () => {
            if (currentSource !== 'anison') return;
            try {
                const meta = await radioCmd('RADIO_GET_METADATA');
                if (meta && !meta.error) {
                    const fullName = meta.animeName
                        ? `${meta.animeName} — ${meta.trackTitle}`
                        : (meta.trackTitle || 'Anison.FM');
                    if (trackNameEl) {
                        trackNameEl.textContent = fullName;
                        trackNameEl.title = fullName; // tooltip on hover
                    }
                    // Sync countdown from server
                    remainingSeconds = parseDuration(meta.duration);
                    if (durationEl) durationEl.textContent = formatTime(remainingSeconds);

                    if (posterEl && meta.posterUrl) {
                        posterEl.src = meta.posterUrl;
                        posterEl.style.display = 'block';
                    }
                }
            } catch {
                // Metadata fetch failed, not critical
            }
        };

        const startMetaPolling = () => {
            if (currentSource !== 'anison') return;
            stopMetaPolling();
            updateMetadata();
            metaInterval = setInterval(updateMetadata, 10000);
            startCountdown();
        };

        const stopMetaPolling = () => {
            if (metaInterval) {
                clearInterval(metaInterval);
                metaInterval = null;
            }
            stopCountdown();
        };
        this._stopRadioPolling = stopMetaPolling;

        // While it plays, the bar's button shows moving bars instead of the headphones.
        const setPlaying = (playing) => {
            radioBlock?.classList.toggle('is-playing', playing);
        };

        // Set default label based on source
        if (currentSource === 'radionami') {
            if (trackNameEl) trackNameEl.textContent = 'Radio Nami';
            if (posterEl) posterEl.style.display = 'none';
            if (durationEl) durationEl.textContent = '';
        }

        // Restore UI from offscreen state
        try {
            const state = await radioCmd('RADIO_GET_STATE');
            if (state && !state.error) {
                if (state.isPlaying) {
                    playBtn.style.display = 'none';
                    stopBtn.style.display = 'inline-flex';
                    setPlaying(true);
                    startMetaPolling();
                }
                if (volumeSlider) {
                    volumeSlider.value = state.isMuted ? 0 : state.volume;
                }
                updateVolumeIcon(state.isMuted ? 0 : state.volume);
            }
        } catch {
            // Offscreen not created yet — that's fine, defaults are used
        }

        playBtn.addEventListener('mousedown', () => {
            radioCmd('RADIO_PLAY', { streamUrl: getStreamUrl(currentSource) });
            playBtn.style.display = 'none';
            stopBtn.style.display = 'inline-flex';
            setPlaying(true);
            startMetaPolling();
        });

        stopBtn.addEventListener('mousedown', () => {
            radioCmd('RADIO_STOP');
            stopBtn.style.display = 'none';
            playBtn.style.display = 'inline-flex';
            setPlaying(false);
            stopMetaPolling();
            if (currentSource === 'anison') {
                if (trackNameEl) trackNameEl.textContent = 'Anison.FM';
            } else {
                if (trackNameEl) trackNameEl.textContent = 'Radio Nami';
            }
            if (durationEl) durationEl.textContent = '';
        });

        // Volume control
        if (volumeSlider && volumeIcon) {
            volumeSlider.addEventListener('input', (e) => {
                const vol = parseFloat(e.target.value);
                radioCmd('RADIO_SET_VOLUME', { volume: vol });
                if (vol > 0) radioCmd('RADIO_SET_MUTED', { muted: false });
                updateVolumeIcon(vol);
            });

            // Toggle mute on icon click
            volumeIcon.addEventListener('mousedown', async () => {
                try {
                    const state = await radioCmd('RADIO_GET_STATE');
                    const newMuted = !state.isMuted;
                    radioCmd('RADIO_SET_MUTED', { muted: newMuted });
                    if (newMuted) {
                        updateVolumeIcon(0);
                        volumeSlider.value = 0;
                    } else {
                        updateVolumeIcon(state.volume);
                        volumeSlider.value = state.volume;
                    }
                } catch (e) {
                    console.warn('Radio mute toggle error:', e);
                }
            });
            volumeIcon.style.cursor = 'var(--cursor-pointer, pointer)';
        }
    }





    escapeHtml(text) {
        // Quote-safe: the result also goes into attribute values. Utils is not loaded on every page.
        if (typeof Utils !== 'undefined' && Utils.escapeHtml) return Utils.escapeHtml(text);
        if (text === null || text === undefined) return '';
        return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }

    async updateCounts() {
        await Promise.all([
            this.updateWatchlistCount(),
            this.updateFavoritesCount(),
            this.updateWatchingCount()
        ]);
    }


    async updateWatchingCount() {
        try {
            if (typeof firebaseManager === 'undefined') {
                return;
            }

            const countElement = document.getElementById('watchingCount');
            if (!countElement) return;

            const user = firebaseManager.getCurrentUser();
            if (!user) {
                countElement.textContent = '(0)';
                return;
            }

            const watchingService = firebaseManager.getWatchingService();
            if (watchingService) {
                const count = await watchingService.getWatchingCount(user.uid);
                if (countElement) {
                    countElement.textContent = `(${count})`;
                }
            }
        } catch (error) {
            console.error('Error updating watching count:', error);
        }
    }

    async updateWatchlistCount() {
        try {
            if (typeof firebaseManager === 'undefined') {
                return;
            }

            const countElement = document.getElementById('watchlistCount');
            if (!countElement) return;

            const user = firebaseManager.getCurrentUser();
            if (!user) {
                countElement.textContent = '(0)';
                return;
            }

            // check if service is available before calling
            try {
                const watchlistService = firebaseManager.getWatchlistService();
                if (watchlistService) {
                    const count = await watchlistService.getWatchlistCount(user.uid);
                    if (countElement) {
                        countElement.textContent = `(${count})`;
                    }
                }
            } catch (e) {
                console.warn('WatchlistService not available:', e.message);
            }
        } catch (error) {
            console.error('Error updating watchlist count:', error);
        }
    }

    async updateFavoritesCount() {
        try {
            if (typeof firebaseManager === 'undefined') {
                return;
            }

            const countElement = document.getElementById('favoritesCount');
            if (!countElement) return;

            const user = firebaseManager.getCurrentUser();
            if (!user) {
                const countElement = document.getElementById('favoritesCount');
                if (countElement) {
                    countElement.textContent = '(0)';
                }
                return;
            }

            const favoriteService = firebaseManager.getFavoriteService();
            if (favoriteService) {
                const count = await favoriteService.getFavoritesCount(user.uid);
                const countElement = document.getElementById('favoritesCount');
                if (countElement) {
                    countElement.textContent = `(${count})`;
                }
            }
        } catch (error) {
            console.error('Error updating favorites count:', error);
        }
    }

    setupAuthListener() {
        // Listen for auth state changes via firebaseManager
        if (typeof firebaseManager !== 'undefined') {
            // console.log('Navigation: Firebase Manager available, setting up auth listener');
            window.addEventListener('authStateChanged', (e) => {
                if (e.detail?.fromAuthModal) return;
                const user = e.detail.user;
                // console.log('Navigation: Firebase auth state changed:', user ? (user.displayName || user.email) : 'No user');
                this.updateUserDisplay(user);
            });
            
            // Also check current user immediately
            const currentUser = firebaseManager.getCurrentUser();
            if (currentUser) {
                // console.log('Navigation: Found current Firebase user:', currentUser.displayName || currentUser.email);
                this.updateUserDisplay(currentUser);
            }
        } else {
            // Fallback for pages without firebaseManager
            // console.log('Navigation: Firebase Manager not available, setting up fallback');
            setTimeout(() => {
                if (typeof firebaseManager !== 'undefined') {
                    // console.log('Navigation: Firebase Manager became available');
                    window.addEventListener('authStateChanged', (e) => {
                        if (e.detail?.fromAuthModal) return;
                        const user = e.detail.user;
                        // console.log('Navigation: Firebase auth state changed (delayed):', user ? (user.displayName || user.email) : 'No user');
                        this.updateUserDisplay(user);
                    });
                    
                    // Check current user
                    const currentUser = firebaseManager.getCurrentUser();
                    if (currentUser) {
                        // console.log('Navigation: Found current Firebase user (delayed):', currentUser.displayName || currentUser.email);
                        this.updateUserDisplay(currentUser);
                    }
                } else {
                    // If no firebaseManager, check chrome.storage periodically
                    // console.log('Navigation: Firebase Manager still not available, using storage fallback');
                    this.startStorageAuthCheck();
                }
            }, 1000);
        }

        // Also check chrome.storage for auth state
        this.checkStorageAuth();
        
        // Listen for storage changes to sync auth state across pages
        this.setupStorageListener();
        
        // Listen for firebaseManagerReady event
        window.addEventListener('firebaseManagerReady', () => {
            // console.log('Navigation: Received firebaseManagerReady event');
            if (typeof firebaseManager !== 'undefined') {
                const currentUser = firebaseManager.getCurrentUser();
                if (currentUser) {
                    // console.log('Navigation: Found user after firebaseManagerReady:', currentUser.displayName || currentUser.email);
                    this.updateUserDisplay(currentUser);
                }
            }
        });
    }

    async checkStorageAuth() {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                const result = await chrome.storage.local.get(['user', 'isAuthenticated', 'authTimestamp']);
                
                if (result.isAuthenticated && result.user) {
                    // Check if auth data is not too old (max 24 hours)
                    const authAge = Date.now() - (result.authTimestamp || 0);
                    const maxAge = 24 * 60 * 60 * 1000; // 24 hours
                    // Firebase on this page answers for the session and refreshes this
                    // copy. Clearing the copy first would show the sign-in button until then.
                    const firebaseWillAnswer = typeof firebaseManager !== 'undefined' && firebaseManager.isInitialized;

                    if (authAge < maxAge || firebaseWillAnswer) {
                        // User is authenticated according to storage
                        // console.log('Navigation: Found valid auth in storage:', result.user.displayName || result.user.email);
                        this.updateUserDisplay(result.user);
                        return;
                    } else {
                        // Auth data is too old, clear it
                        await chrome.storage.local.set({
                            user: null,
                            isAuthenticated: false,
                            authTimestamp: null
                        });
                    }
                }
                
                // Not authenticated or auth expired
                // console.log('Navigation: No valid auth found in storage');
                this.updateUserDisplay(null);
            }
        } catch (error) {
            console.log('Chrome storage not available or error:', error);
        }
    }

    setupStorageListener() {
        // Listen for chrome.storage changes to sync auth state across pages
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
            chrome.storage.onChanged.addListener((changes, namespace) => {
                if (namespace === 'local' && (changes.user || changes.isAuthenticated)) {
                    // console.log('Navigation: Storage auth state changed, updating display');
                    this.checkStorageAuth();
                }
            });
        }
    }

    startStorageAuthCheck() {
        // Check auth state every 5 seconds if firebaseManager is not available
        this.authCheckInterval = setInterval(() => {
            this.checkStorageAuth();
        }, 5000);
    }

    stopStorageAuthCheck() {
        if (this.authCheckInterval) {
            clearInterval(this.authCheckInterval);
            this.authCheckInterval = null;
        }
    }

    /**
     * Show unread reactions on the user's ratings once per page. The module
     * reads one Firestore document at most every 10 minutes across pages.
     * @param {Object} user - Firebase user
     */
    async checkReactionNotifications(user) {
        const uid = user?.uid;
        const manager = typeof firebaseManager !== 'undefined' ? firebaseManager : null;
        if (!uid || !manager || this._reactionNotificationsUid === uid) return;
        this._reactionNotificationsUid = uid;
        try {
            // The first call often comes from the chrome.storage auth copy,
            // before Firebase Auth restores the session. Reading the inbox then
            // fails the owner rule, so wait until Firebase signs in as this uid.
            await manager.waitForAuthReady?.(10000);
            const db = manager.db;
            if (!db || manager.getCurrentUser?.()?.uid !== uid) {
                this._reactionNotificationsUid = null;
                return;
            }
            const { ReactionNotificationCenter } = await import('./ReactionNotifications.js');
            this.reactionNotifications = this.reactionNotifications
                || new ReactionNotificationCenter({ db, i18n: this.i18n });
            await this.reactionNotifications.checkOnOpen(uid);
        } catch (error) {
            console.warn('Navigation: reaction notifications unavailable', error);
        }
    }

    /**
     * Achievements earned on this page (a rating, a bookmark, a game) are recomputed and
     * announced here, a few seconds later (`src/shared/achievements/pendingSync.js`). The
     * profile recomputes on its own; the popup and the admin page stay out of it.
     * @param {Object|null} user - Firebase user; null stops watching
     */
    async watchAchievements(user) {
        const uid = user?.uid || null;
        if ((this._achievementsWatch?.uid ?? null) === uid) return;
        this._achievementsWatch?.stop();
        this._achievementsWatch = null;
        if (!uid || this.currentPage === 'admin' || /\/src\/(?:pages\/(?:profile|admin)|popup)\//.test(window.location.pathname)) return;
        const watch = { uid, stop: () => {} };
        this._achievementsWatch = watch;
        try {
            const { watchPendingAchievements } = await import('../achievements/pendingSync.js');
            if (this._achievementsWatch !== watch) return;
            watch.stop = watchPendingAchievements({ uid, i18n: this.i18n, profileUrl: this.getPageUrl('profile') });
        } catch (error) {
            console.warn('Navigation: achievements watch unavailable', error);
        }
    }

    /**
     * News from the networked games (Battleship, chess) on every page but the
     * game's own. Only with mini-games switched on: each holds one listener on
     * the player's own document, so nobody who never plays pays for it.
     * @param {Object} user - Firebase user
     */
    startGameNotifiers(user) {
        Navigation.GAME_NOTIFIERS.forEach(entry => this.startGameNotifier(entry, user));
    }

    stopGameNotifiers() {
        Navigation.GAME_NOTIFIERS.forEach(entry => this.stopGameNotifier(entry));
    }

    startGameNotifier(entry, user) {
        const uid = user?.uid;
        const onGamePage = typeof location !== 'undefined' && location.pathname.includes(entry.pagePath);
        const state = this.gameNotifierState(entry);
        if (!uid || !this.showGames || onGamePage) {
            this.stopGameNotifier(entry);
            return;
        }
        if (state.uid === uid) return;
        this.stopGameNotifier(entry);
        state.uid = uid;
        const token = state.token;
        const manager = typeof firebaseManager !== 'undefined' ? firebaseManager : null;
        (async () => {
            // Like the reaction inbox: wait until Firebase itself is signed in as this uid.
            await manager?.waitForAuthReady?.(10000);
            if (token !== state.token || manager?.auth?.currentUser?.uid !== uid || !manager.db) {
                if (token === state.token) state.uid = null;
                return;
            }
            const Notifier = await entry.load();
            if (token !== state.token) return;
            this[entry.property] = new Notifier({ db: manager.db, uid });
            this[entry.property].start();
        })().catch(error => {
            if (token === state.token) state.uid = null;
            console.warn(`Navigation: ${entry.label} notifications unavailable`, error);
        });
    }

    stopGameNotifier(entry) {
        const state = this.gameNotifierState(entry);
        state.token += 1;
        state.uid = null;
        this[entry.property]?.stop();
        this[entry.property] = null;
    }

    gameNotifierState(entry) {
        this._gameNotifierStates = this._gameNotifierStates || {};
        if (!this._gameNotifierStates[entry.property]) this._gameNotifierStates[entry.property] = { uid: null, token: 0 };
        return this._gameNotifierStates[entry.property];
    }

    async updateUserDisplay(user) {
        // Prevent multiple simultaneous updates (race condition protection)
        if (this._updateInProgress) {
            // Another account, or none, corrects the one running: it must not be lost.
            const sameAccount = (user?.uid ?? null) === (this.user?.uid ?? null);
            this._pendingUser = sameAccount ? null : { user };
            return;
        }
        this._updateInProgress = true;

        try {
            this.user = user;
            // The rank frame belongs to one account: re-check it whenever the user changes.
            chrome.storage?.local?.get(['navRankFrame']).then(result => this.applyRankFrame(result?.navRankFrame)).catch(() => {});
            const userProfile = document.getElementById('navUserProfile');
            const userAvatar = document.getElementById('navUserAvatar');
            const userName = document.getElementById('navUserName');
            const signInBtn = document.getElementById('navSignInBtn');
            const guestSettingsBtn = document.getElementById('navGuestSettingsBtn');

            // console.log('Navigation: Updating user display:', user ? (user.displayName || user.email) : 'No user');

            if (user && userProfile && userName) {
                // Show user profile dropdown
                userProfile.style.display = 'block';
                if (signInBtn) signInBtn.style.display = 'none';
                if (guestSettingsBtn) guestSettingsBtn.style.display = 'none';

                // Non-blocking: unread reactions on the user's ratings.
                this.checkReactionNotifications(user);
                this.startGameNotifiers(user);
                this.watchAchievements(user);

                // Get display name based on user preference
                let displayText = Navigation.displayTextFor(null, user);
                let photoURL = user.photoURL || null;
                
                // Try to get from cache first for immediate update
                try {
                    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                        const cacheKey = `user_profile_${user.uid}`;
                        const cachedResult = await chrome.storage.local.get([cacheKey]);
                        const cachedProfile = cachedResult[cacheKey];

                        if (cachedProfile) {
                            displayText = Navigation.displayTextFor(cachedProfile, user);
                            // Use cached photoURL if available
                            if (cachedProfile.photoURL) {
                                photoURL = cachedProfile.photoURL;
                            }
                        }
                    }
                } catch (error) {
                    console.error('Error loading cached profile:', error);
                }

                let fetchedProfile = null;
                if (typeof firebaseManager !== 'undefined' && firebaseManager.getUserService) {
                    try {
                        const userService = firebaseManager.getUserService();
                        const profile = await userService.getUserProfile(user.uid);
                        fetchedProfile = profile;
                        
                        if (profile) {
                            // Check if user is pending or rejected
                            if (profile.approvalStatus === 'pending' || profile.approvalStatus === 'rejected') {
                                console.warn(`[Navigation] User status is "${profile.approvalStatus}", revoking active session`);
                                this._updateInProgress = false;
                                await this.handleLogout(false);
                                await this.showAuthModal('approval', { status: profile.approvalStatus, isNewRegistration: false });
                                return;
                            }

                            displayText = Navigation.displayTextFor(profile, user);
                            // Use profile photoURL if available
                            if (profile.photoURL) {
                                photoURL = profile.photoURL;
                            }
                        }
                    } catch (error) {
                        console.error('Error loading user profile for display:', error);
                    }
                }

                userName.textContent = displayText;
                
                // Determine final avatar URL
                let finalAvatarUrl;
                if (photoURL) {
                    finalAvatarUrl = photoURL;
                } else if (user.photoURL) {
                    finalAvatarUrl = user.photoURL;
                } else {
                    // Use default avatar if no photo
                    finalAvatarUrl = chrome.runtime.getURL('src/shared/assets/icons/app/icon48.png');
                }
                
                if (userAvatar) {
                    userAvatar.src = finalAvatarUrl;
                }

                // Save to display cache for instant loading on next page visit
                try {
                    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                        const cacheData = {
                            displayName: displayText,
                            photoURL: finalAvatarUrl,
                            uid: user.uid
                        };
                        await chrome.storage.local.set({
                            [Navigation.USER_DISPLAY_CACHE_KEY]: cacheData
                        });
                        this.cachedUserDisplay = cacheData;
                        // console.log('Navigation: Saved user display cache:', displayText);
                    }
                } catch (error) {
                    console.warn('Navigation: Could not save user display cache:', error);
                }

                // Show/hide Admin Panel menu item based on admin status
                const adminMenuItem = document.getElementById('navDropdownAdmin');
                if (adminMenuItem) {
                    try {
                        let profile = fetchedProfile;
                        if (!profile && typeof firebaseManager !== 'undefined' && firebaseManager.getUserService) {
                            const userService = firebaseManager.getUserService();
                            profile = await userService.getUserProfile(user.uid);
                        }
                        if (profile && profile.isAdmin === true) {
                            adminMenuItem.style.display = 'flex';
                        } else {
                            adminMenuItem.style.display = 'none';
                        }
                    } catch (error) {
                        console.error('Error checking admin status:', error);
                        adminMenuItem.style.display = 'none';
                    }
                }

                // Update watchlist and favorites counts when user is logged in
                this.updateWatchlistCount();
                this.updateFavoritesCount();
                void this.refreshYearReviewCue(user);
            } else {
                this.stopGameNotifiers();
                this.watchAchievements(null);
                void this.refreshYearReviewCue(null);
                // Hide user profile, show sign in button
                if (userProfile) userProfile.style.display = 'none';
                if (signInBtn) signInBtn.style.display = 'flex';
                if (guestSettingsBtn) guestSettingsBtn.style.display = 'flex';
                
                // Reset watchlist and favorites counts
                const watchlistCountElement = document.getElementById('watchlistCount');
                if (watchlistCountElement) {
                    watchlistCountElement.textContent = '(0)';
                }
                const favoritesCountElement = document.getElementById('favoritesCount');
                if (favoritesCountElement) {
                    favoritesCountElement.textContent = '(0)';
                }
            }
        } finally {
            this._updateInProgress = false;
            const pending = this._pendingUser;
            this._pendingUser = null;
            if (pending) this.updateUserDisplay(pending.user);
        }
    }

    /** Shows or hides the Downloads entry after MediaPlayer is connected or turned off. */
    async refreshDownloadsEntry() {
        try {
            const result = await chrome.storage.local.get(['mediaPlayerEnabled', Navigation.MEDIA_PLAYER_SETUP_KEY]);
            this.showDownloads = Navigation.isMediaPlayerSetUp(
                result.mediaPlayerEnabled,
                result[Navigation.MEDIA_PLAYER_SETUP_KEY]
            );
        } catch (error) {
            console.warn('Navigation: Could not read MediaPlayer setup:', error);
            return;
        }
        const btn = document.getElementById('navDownloadsBtn');
        if (btn) btn.style.display = this.showDownloads ? 'flex' : 'none';
        this.updateMineDot();
        const menuDownloads = document.getElementById('navMenuDownloads');
        if (menuDownloads) menuDownloads.style.display = this.showDownloads ? 'flex' : 'none';
        this.fitSections();
    }

    setActivePage(page) {
        // Remove active class from all links
        const navLinks = document.querySelectorAll('.nav-link, .nav-icon-btn[data-page], .nav-dropdown-item[data-page]');
        navLinks.forEach(link => {
            link.classList.remove('active');
            link.removeAttribute('aria-current');
        });

        // The bar's entry, its copy in the phone menu and the icon button: marked for the eye
        // and for screen readers.
        document.querySelectorAll(`.nav-header [data-page="${page}"]`).forEach(link => {
            link.classList.add('active');
            if (link.matches('a')) link.setAttribute('aria-current', 'page');
        });

        // «Моё» (a .nav-link, unmarked above) is marked like «Афиша» when the open page is one of its rows.
        if (document.querySelector(`#navMineMenu [data-page="${page}"]`)) document.getElementById('navMineBtn')?.classList.add('active');

        this.currentPage = page;
        this.fitSections();
    }

    /**
     * Sections sit in the page's middle while the logo's and the right side's columns
     * leave room for that (navigation.css: 1fr auto 1fr), and between them otherwise.
     * «Афиша» (#navMoreItem) always holds «Эфир» and «Прокат» ([data-nav-afisha]); while the
     * sections do not fit between the columns' 16px gaps, or would run under the open search
     * field, the last ones join them there (priority+). On phones the whole menu is the burger
     * panel: nothing moves and «Афиша» hides. «Афиша» is marked when the open page is in it.
     */
    fitSections() {
        const menu = document.getElementById('navMenu');
        const moreItem = document.getElementById('navMoreItem');
        const moreBtn = document.getElementById('navMoreBtn');
        const moreMenu = document.getElementById('navMoreMenu');
        if (!menu || !moreItem || !moreBtn || !moreMenu) return;
        const sections = [...menu.querySelectorAll('[data-nav-section]')];
        const afisha = [...menu.querySelectorAll('[data-nav-afisha]')];
        sections.forEach(section => { section.hidden = false; });
        // The limits of navigation.css: a burger menu, then the sections as icons.
        const phone = window.matchMedia?.('(max-width: 640px)').matches;
        const iconsOnly = !phone && window.matchMedia?.('(max-width: 1024px)').matches;
        for (const link of [...sections.map(section => section.querySelector('.nav-link')), moreBtn, document.getElementById('navMineBtn')]) {
            const name = link?.querySelector('[data-i18n]')?.textContent.trim();
            if (iconsOnly && name) link.title = name;
            else link?.removeAttribute('title');
        }
        moreItem.hidden = phone || !afisha.length;
        moreBtn.classList.remove('active');
        const container = menu.parentElement;
        const logo = document.getElementById('navLogo');
        const end = container?.querySelector('.nav-end');
        if (container) container.style.gridTemplateColumns = '';
        if (!phone && container?.clientWidth > 0 && logo && end) {
            const containerStyle = getComputedStyle(container);
            const inner = container.clientWidth - parseFloat(containerStyle.paddingLeft) - parseFloat(containerStyle.paddingRight);
            // The grid's column gaps keep the sections 16px off the logo and the right side.
            const room = inner - logo.offsetWidth - end.offsetWidth - 2 * (parseFloat(containerStyle.columnGap) || 0);
            const gap = parseFloat(getComputedStyle(menu).columnGap) || 0;
            const shownItems = () => [...sections, moreItem].filter(item => !item.hidden);
            const contentWidth = () => {
                const shown = shownItems();
                return shown.reduce((sum, item) => sum + item.offsetWidth, 0) + gap * Math.max(0, shown.length - 1);
            };
            // The open search field lies over the bar's middle, left of the search button.
            const search = document.getElementById('navSearchInputWrapper');
            const searching = search?.classList.contains('active');
            const searchLeft = searching ? search.getBoundingClientRect().left - 16 : Infinity;
            if (searching) {
                // Hold the sections where they stand: re-centred, the ones left would slide
                // under the field as the others move out.
                const left = menu.getBoundingClientRect().left - container.getBoundingClientRect().left
                    - parseFloat(containerStyle.paddingLeft) - (parseFloat(containerStyle.columnGap) || 0);
                container.style.gridTemplateColumns = `${Math.max(0, left)}px auto 1fr`;
            }
            const clear = () => {
                const shown = shownItems();
                return !shown.length || shown.at(-1).getBoundingClientRect().right <= searchLeft;
            };
            for (let i = sections.length - 1; i >= 0 && (contentWidth() > room || !clear()); i--) {
                sections[i].hidden = true;
            }
        }
        // Our own section markup, copied as it is: no outside text goes in here.
        moreMenu.innerHTML = [...sections.filter(section => section.hidden), ...afisha].map(section => {
            const link = section.querySelector('.nav-link');
            const current = link.classList.contains('active');
            if (current) moreBtn.classList.add('active');
            return `<a href="${link.getAttribute('href')}" class="nav-dropdown-item" data-page="${link.dataset.page}"${current ? ' aria-current="page"' : ''}>${link.innerHTML}</a>`;
        }).join('');
        if (moreItem.hidden) this.closeMoreMenu();
    }

    setupSectionFitting() {
        let frame = 0;
        const refit = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => this.fitSections());
        };
        this.fitSections();
        if (typeof ResizeObserver === 'function') {
            // The bar's width and the right side's (account, radio, games, downloads). Not the
            // menu: its width follows from what fitSections leaves in it.
            const observer = new ResizeObserver(refit);
            ['.nav-header .nav-container', '.nav-header .nav-end'].forEach(selector => {
                const element = document.querySelector(selector);
                if (element) observer.observe(element);
            });
        }
        document.fonts?.ready?.then(refit).catch(() => {});
    }

    setupMoreMenu() {
        this.setupBarMenu('navMoreBtn', 'navMoreMenu', () => this.closeMoreMenu());
        // Its rows are rebuilt by fitSections, so one handler on the menu opens them.
        const moreMenu = document.getElementById('navMoreMenu');
        if (!moreMenu || moreMenu.dataset.listenerAttached === 'true') return;
        moreMenu.dataset.listenerAttached = 'true';
        moreMenu.addEventListener('mousedown', (e) => {
            const item = e.target.closest('[data-page]');
            if (!item || e.button !== 0) return;
            e.preventDefault();
            this.closeMoreMenu();
            this.navigateToPage(item.dataset.page);
        });
    }

    setupMineMenu() {
        this.setupBarMenu('navMineBtn', 'navMineMenu', () => this.closeMineMenu());
    }

    /**
     * A button with its menu under it («Афиша», «Моё»): the click toggles it and closes the
     * others, Escape and a click outside close it. Bound once: pages can create Navigation
     * twice, and a second handler would close what the first opened.
     */
    setupBarMenu(buttonId, menuId, close) {
        const button = document.getElementById(buttonId);
        const menu = document.getElementById(menuId);
        if (!button || !menu || button.dataset.listenerAttached === 'true') return;
        button.dataset.listenerAttached = 'true';
        button.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const isOpen = menu.classList.contains('active');
            this.closeAllDropdowns();
            if (!isOpen) {
                menu.classList.add('active');
                menu.inert = false;
                button.setAttribute('aria-expanded', 'true');
            }
        });
        document.addEventListener('mousedown', (e) => {
            if (!button.contains(e.target) && !menu.contains(e.target)) close();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && menu.classList.contains('active')) {
                close();
                button.focus();
            }
        });
    }

    closeBarMenu(buttonId, menuId) {
        const button = document.getElementById(buttonId);
        const menu = document.getElementById(menuId);
        if (!button || !menu) return;
        menu.classList.remove('active');
        menu.inert = true;
        button.setAttribute('aria-expanded', 'false');
    }

    closeMoreMenu() {
        this.closeBarMenu('navMoreBtn', 'navMoreMenu');
    }

    closeMineMenu() {
        this.closeBarMenu('navMineBtn', 'navMineMenu');
    }

    /**
     * A count by a row of «Моё» (bookmarks, calendar or downloads); 0 or nothing hides it.
     * The button shows one dot while any shown row has a count.
     */
    setMineCount(page, count) {
        const slot = document.querySelector(`#navMineMenu [data-mine-count="${page}"]`);
        if (!slot) return;
        const value = Number(count) || 0;
        slot.textContent = value > 0 ? String(value) : '';
        slot.hidden = value <= 0;
        this.updateMineDot();
    }

    /**
     * «Новости» in «Афиша»: items newer than the last visit to the page, after the user's
     * news settings, by the row (and its copy in the menu); one dot on «Афиша» while any.
     */
    setNewsCount(count) {
        const value = Math.max(0, Number(count) || 0);
        document.querySelectorAll('[data-news-count]').forEach(slot => {
            slot.textContent = value > 99 ? '99+' : value > 0 ? String(value) : '';
            slot.hidden = value <= 0;
        });
        const dot = document.getElementById('navAfishaDot');
        if (dot) dot.hidden = value <= 0;
    }

    /** NewsFeedService on pages that do not load it themselves (the news page does). */
    loadNewsService() {
        if (typeof NewsFeedService === 'function') return Promise.resolve(NewsFeedService);
        if (typeof globalThis !== 'undefined' && typeof globalThis.NewsFeedService === 'function') {
            return Promise.resolve(globalThis.NewsFeedService);
        }
        Navigation._newsServiceLoading ||= new Promise((resolve, reject) => {
            const url = chrome.runtime.getURL('src/shared/services/NewsFeedService.js');
            const existing = Array.from(document.scripts || []).find(s => s.src === url);
            const script = existing || document.createElement('script');
            const onDone = () => {
                const Service = typeof NewsFeedService === 'function'
                    ? NewsFeedService
                    : (typeof globalThis !== 'undefined' ? globalThis.NewsFeedService : null);
                return typeof Service === 'function' ? resolve(Service) : reject(new Error('NewsFeedService missing'));
            };
            script.addEventListener('load', onDone, { once: true });
            script.addEventListener('error', () => reject(new Error('NewsFeedService not loaded')), { once: true });
            if (!existing) {
                script.src = url;
                document.head.append(script);
            }
        }).catch(error => {
            Navigation._newsServiceLoading = null;
            throw error;
        });
        return Navigation._newsServiceLoading;
    }

    /**
     * Counts the first day's new items. NewsFeedService keeps the head until the server's next
     * run and every part by revision, so a page view usually reads nothing from Firestore,
     * at most the head and the parts that changed. Needs a signed-in user (the rules).
     */
    async refreshNewsCount() {
        if (this.currentPage === 'admin' || this.currentPage === 'news' || typeof chrome === 'undefined' || !chrome.storage?.local) return;
        try {
            const manager = typeof firebaseManager === 'undefined' ? null : firebaseManager;
            const user = manager?.getCurrentUser?.() || null;
            if (!user || !manager?.db) { this.setNewsCount(0); return; }
            const stored = await chrome.storage.local.get(['news_last_visit_v1', 'newsSettings']);
            if (stored.newsSettings?.view?.showNavCount === false) { this.setNewsCount(0); return; }
            const Service = await this.loadNewsService();
            const settings = Service.normalizeNewsSettings(stored.newsSettings);
            if (!settings.view.showNavCount || this.currentPage === 'news') { this.setNewsCount(0); return; }
            this._newsService ||= new Service({ db: manager.db });
            const day = await this._newsService.getDay(0);
            const visible = Service.filterNewsItems(day.items, settings).items;
            this.setNewsCount(Service.countNewItems(visible, Number(stored.news_last_visit_v1?.at) || 0));
        } catch (error) {
            // An empty feed (before the first collection) or offline: no count.
            if (error?.code !== 'news/empty') console.warn('Navigation: news count unavailable', error?.message || error);
            this.setNewsCount(0);
        }
    }

    setupNewsCount() {
        if (this._newsCountBound || this.currentPage === 'admin' || typeof chrome === 'undefined') return;
        this._newsCountBound = true;
        const refresh = () => {
            clearTimeout(this._newsCountTimer);
            this._newsCountTimer = setTimeout(() => void this.refreshNewsCount(), 1500);
        };
        window.addEventListener('authStateChanged', refresh);
        chrome.storage?.onChanged?.addListener?.((changes, area) => {
            if (area === 'local' && (changes.news_last_visit_v1 || changes.newsSettings)) refresh();
        });
        const manager = typeof firebaseManager === 'undefined' ? null : firebaseManager;
        if (manager?.waitForAuthReady) manager.waitForAuthReady(8000).then(refresh, refresh);
        else refresh();
    }

    updateMineDot() {
        const dot = document.getElementById('navMineDot');
        if (!dot) return;
        const slots = [...document.querySelectorAll('#navMineMenu [data-mine-count]')];
        dot.hidden = !slots.some(slot => !slot.hidden && slot.closest('a')?.style.display !== 'none');
    }

    /** The radio is one button in the bar; its player (track, play/stop, volume) opens under it. */
    setupRadioPanel() {
        const toggle = document.getElementById('navRadioToggle');
        const panel = document.getElementById('navRadioPanel');
        if (!toggle || !panel || toggle.dataset.listenerAttached === 'true') return;
        toggle.dataset.listenerAttached = 'true';
        toggle.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const isOpen = panel.classList.contains('active');
            this.closeAllDropdowns();
            if (!isOpen) {
                panel.classList.add('active');
                panel.inert = false;
                toggle.setAttribute('aria-expanded', 'true');
            }
        });
        document.addEventListener('mousedown', (e) => {
            if (!toggle.contains(e.target) && !panel.contains(e.target)) this.closeRadioPanel();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && panel.classList.contains('active')) {
                this.closeRadioPanel();
                toggle.focus();
            }
        });
    }

    closeRadioPanel() {
        const toggle = document.getElementById('navRadioToggle');
        const panel = document.getElementById('navRadioPanel');
        if (!toggle || !panel) return;
        panel.classList.remove('active');
        panel.inert = true;
        toggle.setAttribute('aria-expanded', 'false');
    }

    navigateToPage(page) {
        // console.log(`[Navigation] navigateToPage called with page: ${page}`);
        
        const url = this.getPageUrl(page);
        if (!url || url === '#') {
            console.warn(`[Navigation] No valid URL found for page: ${page}`);
            return;
        }

        // Check if we're in popup context
        if (window.location.pathname.includes('popup.html')) {
            // console.log('[Navigation] Context: Popup, opening in new tab');
            if (url && chrome.tabs) {
                chrome.tabs.create({ url });
            }
            return;
        }

        // For extension pages, use simple navigation on same tab
        // console.log('[Navigation] Context: Extension Page, navigating current tab');
        window.location.href = url;
    }

    themeOption(value, icon, fallback) {
        const label = this.i18n?.get(`navbar.theme_${value}`) || fallback;
        return `<label class="nav-theme__option" title="${label}"><input type="radio" name="navTheme" value="${value}" aria-label="${label}"><span class="nav-dropdown-icon">${this.icon(icon)}</span></label>`;
    }

    /** Markup from the shared icon set; every page loads Icons.js before the header is built. */
    icon(name) {
        return (typeof Icons !== 'undefined' && Icons[name]) || '';
    }

    /**
     * Show FullPageAuth modal in-place on full-page pages
     * @param {'login'|'register'|'approval'} initialView
     * @param {Object} [approvalParams]
     */
    async showAuthModal(initialView = 'login', approvalParams = null) {
        if (window.location.pathname.includes('popup.html')) {
            window.location.reload();
            return;
        }

        // Close any existing modal
        if (this.authModal) {
            this.authModal.destroy();
            this.authModal = null;
        }

        // Lazy-inject full-page-auth.css
        if (!document.getElementById('fullPageAuthStyles')) {
            const link = document.createElement('link');
            link.id = 'fullPageAuthStyles';
            link.rel = 'stylesheet';
            link.href = chrome.runtime.getURL('src/shared/styles/full-page-auth.css');
            document.head.appendChild(link);
        }

        // Lazy-load FullPageAuth class if not present in window
        let AuthClass = (typeof FullPageAuth !== 'undefined') ? FullPageAuth : (window.FullPageAuth || null);
        if (!AuthClass) {
            try {
                const module = await import('./FullPageAuth.js');
                AuthClass = module.default || module.FullPageAuth || window.FullPageAuth;
            } catch {
                try {
                    await new Promise((resolve) => {
                        const script = document.createElement('script');
                        script.src = chrome.runtime.getURL('src/shared/components/FullPageAuth.js');
                        script.onload = resolve;
                        script.onerror = resolve;
                        document.head.appendChild(script);
                    });
                    AuthClass = window.FullPageAuth || null;
                } catch (scriptErr) {
                    console.error('[Navigation] Failed to load FullPageAuth script:', scriptErr);
                }
            }
        }

        if (!AuthClass) {
            console.error('[Navigation] FullPageAuth class is not available');
            return;
        }

        const authTitle = document.body.classList.contains('admin-page-body')
            ? 'Админ-панель'
            : null;
        const authLocale = document.body.classList.contains('admin-page-body')
            ? 'ru'
            : null;

        this.authModal = new AuthClass({
            container: document.body,
            mode: 'modal',
            initialView: initialView,
            title: authTitle,
            locale: authLocale,
            onAuthSuccess: async (user) => {
                if (this.authModal) {
                    this.authModal.destroy();
                    this.authModal = null;
                }
                await this.updateUserDisplay(user);
                // Dispatch event so active page and sub-components update seamlessly
                window.dispatchEvent(new CustomEvent('authStateChanged', {
                    detail: { user, isAuthenticated: !!user, fromAuthModal: true }
                }));
            },
            onCancel: () => {
                if (this.authModal) {
                    this.authModal.destroy();
                    this.authModal = null;
                }
            }
        });

        if (initialView === 'approval' && approvalParams) {
            this.authModal.switchView('approval', approvalParams);
        }
    }

    handleSignIn() {
        if (window.location.pathname.includes('popup.html')) {
            window.location.reload();
            return;
        }
        this.showAuthModal('login');
    }

    async handleLogout(showModalAfter = true) {
        try {
            // Clear display cache before logout
            try {
                if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                    await chrome.storage.local.remove([Navigation.USER_DISPLAY_CACHE_KEY]);
                    this.cachedUserDisplay = null;
                    // console.log('Navigation: Cleared user display cache on logout');
                }
            } catch (cacheError) {
                console.warn('Navigation: Could not clear user display cache:', cacheError);
            }

            if (typeof AuthManager !== 'undefined' && AuthManager.clearAuthData) {
                await AuthManager.clearAuthData();
            }

            if (typeof firebaseManager !== 'undefined' && firebaseManager.signOut) {
                await firebaseManager.signOut();
            }

            await this.updateUserDisplay(null);

            // In popup context, just reload. On full-page, show in-place auth component!
            if (!window.location.pathname.includes('popup.html')) {
                if (showModalAfter) {
                    await this.showAuthModal('login');
                }
            } else {
                window.location.reload();
            }
        } catch (error) {
            console.error('Logout error:', error);
            (window.ConfirmDialog ? window.ConfirmDialog.alert({ message: 'Failed to sign out. Please try again.' }) : window.alert('Failed to sign out. Please try again.'));
        }
    }

    // Public method to update active page from outside
    updateActivePage(page) {
        this.setActivePage(page);
    }

    // Method to show loading state
    setLoading(isLoading) {
        const navHeader = document.querySelector('.nav-header');
        if (navHeader) {
            if (isLoading) {
                navHeader.classList.add('nav-loading');
            } else {
                navHeader.classList.remove('nav-loading');
            }
        }
    }

    // Cleanup method
    destroy() {
        this.stopStorageAuthCheck();
        if (this._newsCountTimer) {
            clearTimeout(this._newsCountTimer);
            this._newsCountTimer = null;
        }
        if (typeof this._stopRadioPolling === 'function') {
            this._stopRadioPolling();
            this._stopRadioPolling = null;
        }
        this.closeAllDropdowns();
        if (typeof window !== 'undefined' && window.navigationInstance === this) {
            window.navigationInstance = null;
        }
    }
}

// Auto-initialize navigation if not in popup
if (typeof window !== 'undefined' && !window.location.pathname.includes('popup.html')) {
    document.addEventListener('DOMContentLoaded', () => {
        // Skip auto-initialization if navigation already exists in DOM or was already constructed
        if (window.navigationInstance instanceof Navigation || document.querySelector('.nav-header')) {
            return;
        }
        
        // Determine current page from URL
        let currentPage = '';
        if (window.location.pathname.includes('search.html') || window.location.pathname.includes('src/pages/search/')) {
            currentPage = 'search';
        } else if (window.location.pathname.includes('ratings.html') || window.location.pathname.includes('src/pages/ratings/')) {
            currentPage = 'ratings';
        } else if (window.location.pathname.includes('calendar.html') || window.location.pathname.includes('src/pages/calendar/')) {
            currentPage = 'calendar';
        } else if (window.location.pathname.includes('src/pages/random/')) {
            currentPage = 'random';
        } else if (window.location.pathname.includes('src/pages/bookmarks/')) {
            currentPage = 'bookmarks';
        } else if (window.location.pathname.includes('src/pages/downloads/')) {
            currentPage = 'downloads';
        } else if (window.location.pathname.includes('src/pages/box-office/')) {
            currentPage = 'box-office';
        } else if (window.location.pathname.includes('src/pages/games/')) {
            currentPage = 'games';
        } else if (window.location.pathname.includes('admin.html') || window.location.pathname.includes('src/pages/admin/')) {
            // Admin page handles its own navigation init
            return;
        } else if (window.location.pathname.includes('settings.html') || window.location.pathname.includes('src/pages/settings/')) {
             // Settings page handles its own navigation init
            return;
        }
        
        window.navigation = new Navigation(currentPage);
    });
}

// Export for use in other modules
// Tactile feedback: toggle-style actions (favourite, watchlist, watched…) give a short spring pop.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.addEventListener && !window.__uiPopFeedbackBound) {
    window.__uiPopFeedbackBound = true;
    document.addEventListener('click', (event) => {
        const target = event.target instanceof Element
            ? event.target.closest('[data-action^="toggle-"], .rate-movie-btn')
            : null;
        if (!target) return;
        const icon = target.querySelector('svg') || target;
        icon.classList.remove('ui-pop');
        // Restart the animation when the same control is pressed again quickly.
        void icon.getBoundingClientRect();
        icon.classList.add('ui-pop');
        icon.addEventListener('animationend', () => icon.classList.remove('ui-pop'), { once: true });
    }, true);
}

// Count-up: numbers marked with data-count-to roll up from zero once when they appear.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof MutationObserver === 'function' && !window.__countUpBound) {
    window.__countUpBound = true;
    const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const animate = (element) => {
        if (element.dataset.counted) return;
        element.dataset.counted = 'true';
        const raw = String(element.dataset.countTo || '');
        const target = parseFloat(raw.replace(',', '.'));
        if (!Number.isFinite(target) || target <= 0 || reduceMotion()) return;
        const decimals = (raw.split(/[.,]/)[1] || '').length;
        const start = performance.now();
        const duration = 650;
        const step = (now) => {
            if (!element.isConnected) return;
            // A frame's time can precede `start` when a long task ran in between; a
            // negative progress would roll the number below zero.
            const progress = Math.min(1, Math.max(0, (now - start) / duration));
            const eased = 1 - Math.pow(1 - progress, 3);
            element.textContent = progress < 1 ? (target * eased).toFixed(decimals) : raw;
            if (progress < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    };
    const scan = (root) => {
        if (!(root instanceof Element) || !root.isConnected) return;
        if (root.hasAttribute('data-count-to')) animate(root);
        if (root.childElementCount > 0) {
            root.querySelectorAll('[data-count-to]:not([data-counted])').forEach(animate);
        }
    };
    const start = () => {
        scan(document.body);
        const pending = new Set();
        let scheduled = false;
        const flush = () => {
            scheduled = false;
            for (const node of pending) scan(node);
            pending.clear();
        };
        const observer = new MutationObserver((records) => {
            for (const record of records) {
                for (const node of record.addedNodes) {
                    if (node instanceof Element && (node.hasAttribute('data-count-to') || node.childElementCount > 0)) {
                        pending.add(node);
                    }
                }
            }
            if (pending.size > 0 && !scheduled) {
                scheduled = true;
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
                else Promise.resolve().then(flush);
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
    };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Navigation;
} else {
    window.Navigation = Navigation;
}
