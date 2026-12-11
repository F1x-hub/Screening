/**
 * HomePage - Main Dashboard Orchestrator for Movie Rating Extension
 * Coordinates HomeDataController and HomeRenderer: the hero with the week's top,
 * the personal shelves, the «Популярное» tabs and the lists at the bottom.
 */
class HomePage {
    constructor() {
        // DOM Elements
        this.loader = document.getElementById('loader');
        this.errorScreen = document.getElementById('error-screen');
        this.errorMessage = document.getElementById('error-message');
        this.retryBtn = document.getElementById('retry-btn');
        this.contentContainer = document.getElementById('content');

        // UI State Manager
        this.page = Utils.createPageStateManager({
            loader: this.loader,
            errorScreen: this.errorScreen,
            errorMessage: this.errorMessage,
            contentContainer: this.contentContainer,
            onRetry: () => this.init(),
            onBack: () => window.history.back()
        });

        // Section Containers
        this.heroStage = document.getElementById('home-hero-stage');
        this.topList = document.getElementById('home-top-list');
        this.heroIndex = 0;
        this.personalTierSection = document.getElementById('personal-tier');
        this.dashboardSection = document.getElementById('dashboard-section');

        // Category Grids
        this.categoryElements = {
            filmsGrid: document.getElementById('films-grid'),
            seriesGrid: document.getElementById('series-grid'),
            cartoonsGrid: document.getElementById('cartoons-grid'),
            tvShowsGrid: document.getElementById('tvShows-grid')
        };

        // Subsystems
        this.dataController = new HomeDataController();
        this.ratingEnricher = typeof MovieRatingsEnrichmentService !== 'undefined'
            ? new MovieRatingsEnrichmentService({
                kinopoiskService: this.dataController.kinopoiskService,
                navigationService: this.dataController.homeMovieNavigationService,
                tmdbService: this.dataController.tmdbService,
                // The fallback is a bounded public HTML parse, not a KP API
                // call, and runs only when the search card has no rating.
                enableDetailFallback: true,
                // Per-card traces are diagnostics; enable them with
                // localStorage 'movielist:debug-ratings' = '1'.
                trace: HomePage.isRatingsTraceEnabled()
            })
            : null;
        // Read now, so the first rendered cards already show the ratings it holds.
        void this.ratingEnricher?.readCache();
        this.renderer = new HomeRenderer({
            resolveMovie: (item) => this.dataController.resolveHomeMovie(item),
            ratingEnricher: this.ratingEnricher,
            onResolveFailure: (item) => {
                console.warn('[HomePage] Home card could not be resolved:', {
                    tmdbId: item.tmdbId || null,
                    title: item.title || item.name || null,
                    year: item.year || null
                });
            }
        });
        this.personalGeneration = 0;
        this.dashboardGeneration = 0;
        this.discoveryGeneration = 0;
        this.authGeneration = 0;
        this.personalUid = undefined;
        this.personalSnapshot = null;
        this.personalRequest = null;

        this.bindEvents();
    }

    static isRatingsTraceEnabled() {
        try {
            return window.localStorage?.getItem('movielist:debug-ratings') === '1';
        } catch {
            return false;
        }
    }

    bindEvents() {
        if (this.retryBtn) {
            this.retryBtn.addEventListener('click', () => this.init());
        }
        this.bindHeroEvents();
        this.bindPopularTabs();

        // Listen for cross-tab or in-page auth state changes
        window.addEventListener('authStateChanged', (event) => {
            console.log('HomePage: Auth state changed, refreshing personal tier & dashboard', event.detail);
            const isAuth = event.detail?.isAuthenticated ?? !!event.detail?.user;
            const user = isAuth ? (event.detail?.user || this.dataController.getCurrentUser()) : false;
            ++this.authGeneration;
            this.updatePersonalTier(user);
            this.updateDashboard(user);
        });
        this.personalStorageListener = (changes, area) => {
            const uid = this.personalUid;
            if (area !== 'local' || !uid || !changes[`home_personal_preview_revision_${uid}`]) return;
            ++this.personalGeneration;
            this.personalRequest = null;
            this.dataController.clearFavoriteLists(uid);
            this.updatePersonalTier(uid);
            this.updateDashboard(uid);
        };
        globalThis.chrome?.storage?.onChanged?.addListener(this.personalStorageListener);
        window.addEventListener('pagehide', event => {
            if (event.persisted) return;
            ++this.personalGeneration;
            ++this.dashboardGeneration;
            globalThis.chrome?.storage?.onChanged?.removeListener(this.personalStorageListener);
            this.ratedObserver?.disconnect();
            clearTimeout(this.ratedMarkTimer);
            // Hidden Kinopoisk pages queued for these cards must not hold the slots
            // against the film page the user is opening.
            this.ratingEnricher?.dispose();
        });
    }

    async init() {
        try {
            if (window.i18n?.init && !this.i18nReady) {
                await window.i18n.init();
                window.i18n.translatePage?.();
                document.documentElement.lang = window.i18n.currentLocale || 'ru';
                this.i18nReady = true;
                window.i18n.onLocaleChange?.(locale => this.handleLocaleChange(locale));
            }
            if (window.HomeSeasonalBanner && !this.seasonalBanner) {
                this.seasonalBanner = new window.HomeSeasonalBanner();
            }
            this.seasonalBanner?.render();
            globalThis.quotaTracker?.resetForNewPageLoad();
            // Reserve the personal layout before revealing the page, without
            // waiting for Firestore or treating unresolved auth as a guest.
            await this.preparePersonalTier();
            this.page.showContent();
            // Progressive rendering: display content container without full-screen blocking overlay
            if (this.contentContainer) this.contentContainer.style.display = 'block';
            if (this.loader) this.loader.style.display = 'none';
            if (this.errorScreen) this.errorScreen.style.display = 'none';

            // Discovery and personal data load independently: a provider
            // failure must not hide the user's own lists.
            const discoveryTask = this.loadDiscovery();
            const personalTask = this.resolveInitialUser().then(currentUser => currentUser === undefined
                ? null : Promise.allSettled([
                    this.updatePersonalTier(currentUser || false),
                    this.updateDashboard(currentUser || false)
                ]));

            await Promise.allSettled([discoveryTask, personalTask]);
            globalThis.quotaTracker?.logSummary('Home page load');
        } catch (error) {
            console.error('HomePage Init Error:', error);
            this.page.showError(error, {
                context: { operation: 'home-load', category: 'provider' }
            });
        }
    }

    /**
     * A signed-in user must not see the guest banner while Firebase restores
     * the session. Unresolved auth keeps the prepared layout until an event.
     * @returns {Promise<Object|null|undefined>}
     */
    async resolveInitialUser() {
        const authGeneration = this.authGeneration;
        const user = await this.dataController.ensureAuthReady(350);
        if (authGeneration !== this.authGeneration) return undefined;
        const fm = this.dataController.firebaseManager || window.firebaseManager;
        if (!fm) return undefined;
        if (fm.isAuthReady !== false) return user;
        const restored = await this.dataController.ensureAuthReady(5000);
        if (authGeneration !== this.authGeneration || fm.isAuthReady === false) return undefined;
        return restored;
    }

    async preparePersonalTier() {
        const authGeneration = this.authGeneration;
        const fm = this.dataController.firebaseManager || window.firebaseManager;
        const user = this.dataController.getCurrentUser();
        if (fm && fm.isAuthReady !== false) {
            const uid = user?.uid || null;
            this.selectPersonalUid(uid);
            if (!uid) {
                this.renderPersonalData({ isAuthenticated: false });
                return;
            }
            const cached = await this.dataController.getPersonalPreview(uid);
            if (authGeneration === this.authGeneration && uid === this.personalUid && cached
                && !this.personalSnapshot) this.renderPersonalData(cached);
            return;
        }
        let knownUid = user?.uid;
        if (!knownUid) {
            try {
                const stored = await chrome.storage.local.get(['user', 'isAuthenticated']);
                if (stored?.isAuthenticated === true) knownUid = stored.user?.uid;
            } catch {
                // Unknown auth stays neutral; Firebase's eventual event resolves it.
            }
        }
        if (authGeneration !== this.authGeneration || this.personalSnapshot) return;
        if (knownUid) {
            this.reservePersonalLayout();
        } else if (fm) {
            // Most likely a guest, which only Firebase may confirm. Its answer
            // comes after the first paint, and fills this place when it does.
            this.renderer.reserveGuestInvitation(this.personalTierSection);
        }
    }

    /**
     * The personal tier and the dashboard load independently. Both hold their
     * space from the first paint, so whichever answers first cannot pull the
     * sections below into view.
     */
    reservePersonalLayout() {
        this.renderer.renderPersonalSkeleton(this.personalTierSection);
        // A placeholder already on screen stays: drawing it again restarts its pulse.
        if (!this.dashboardSection?.hasAttribute?.('aria-busy')) {
            this.renderer.renderDashboardSkeleton(this.dashboardSection);
        }
    }

    selectPersonalUid(uid) {
        if (this.personalUid === uid) return;
        const previousUid = this.personalUid;
        ++this.personalGeneration;
        this.personalRequest = null;
        this.personalSnapshot = null;
        this.personalUid = uid;
        this.dataController.clearFavoriteLists();
        if (previousUid) this.dataController.invalidatePersonalPreview(previousUid);
        // The first confirmed account can reuse its already mounted skeleton.
        if (previousUid !== undefined || !uid) this.renderer.resetPersonalTier(this.personalTierSection);
        if (uid) this.reservePersonalLayout();
    }

    renderPersonalData(data) {
        this.renderer.renderPersonalTier(data, this.personalTierSection,
            () => this.handleAuthModal(),
            () => {
                this.dataController.clearFavoriteLists(this.personalUid);
                return this.updatePersonalTier(this.personalUid || false);
            });
        if (data.isAuthenticated && !data.loadFailed) this.personalSnapshot = data;
    }

    handleLocaleChange(locale) {
        document.documentElement.lang = locale || 'ru';
        this.seasonalBanner?.render();
        // Discovery titles are language-specific, so reload that payload
        // (usually from its own cache) instead of re-rendering old titles.
        this.loadDiscovery();
        if (this.personalSnapshot) this.renderPersonalData(this.personalSnapshot);
        else if (this.personalTierSection?.hasAttribute('aria-busy')) {
            this.renderer.renderPersonalSkeleton(this.personalTierSection);
        }
        if (this.dashboardSection?.hasAttribute('aria-busy')) {
            this.renderer.renderDashboardSkeleton(this.dashboardSection);
        }
        if (this.personalUid !== undefined) {
            this.updatePersonalTier(this.personalUid || false);
            this.updateDashboard(this.personalUid || false);
        }
    }

    renderDiscovery(discovery) {
        // An unchanged hero keeps the film the user picked.
        const featured = Array.isArray(discovery.featured) ? discovery.featured : [];
        this.renderer.renderHero(featured, this.heroStage, this.topList, this.heroIndex);
        this.heroIndex = this.renderer.showHero(this.heroStage, this.topList, this.heroIndex);
        this.renderer.renderCategoryGrids(discovery, this.categoryElements, () => this.loadDiscovery());
        this.markRatedCards(this.personalUid);
    }

    bindHeroEvents() {
        this.topList?.addEventListener('click', event => {
            const button = event.target.closest('[data-hero-select]');
            if (!button) return;
            this.heroIndex = this.renderer.showHero(this.heroStage, this.topList, Number(button.dataset.heroSelect));
        });
        // Capture: these buttons sit inside a card whose clicks open the film page.
        const onAction = event => {
            const button = event.target.closest?.('[data-hero-action]');
            if (!button || !this.heroStage.contains(button)) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.type !== 'click' || button.disabled) return;
            const card = button.closest('.featured-card');
            if (button.dataset.heroAction === 'watch') void this.watchHeroFilm(card, button);
            else if (button.dataset.heroAction === 'watchlist') void this.toggleHeroWatchlist(card, button);
        };
        this.heroStage?.addEventListener('click', onAction, true);
        this.heroStage?.addEventListener('auxclick', onAction, true);
    }

    /** The film of a hero card, as card navigation and bookmarks read it. */
    heroItem(card) {
        const data = card?.dataset || {};
        return {
            tmdbId: Number(data.tmdbId) || null,
            kinopoiskId: Number(data.movieId) || null,
            name: data.movieTitle || '',
            title: data.movieTitle || '',
            alternativeName: data.movieOriginalTitle || '',
            searchTitle: data.movieSearchTitle || '',
            year: data.movieYear || '',
            mediaType: data.mediaType || 'movie',
            isTmdbOnly: data.isTmdbOnly === 'true'
        };
    }

    /**
     * Home's cards know only the TMDB film; the Kinopoisk ID is looked up on demand,
     * as for a click on the card, and kept on the card.
     * @returns {Promise<number|null>}
     */
    async resolveHeroMovieId(card) {
        const known = Number(card?.dataset?.movieId) || 0;
        if (known > 0) return known;
        const resolved = await this.dataController.resolveHomeMovie(this.heroItem(card));
        const movieId = Number(resolved?.kinopoiskId || resolved?.movieId || resolved) || 0;
        if (movieId > 0 && card) card.dataset.movieId = String(movieId);
        return movieId || null;
    }

    async runHeroAction(button, work) {
        button.disabled = true;
        button.classList.add('btn--pending');
        button.setAttribute('aria-busy', 'true');
        try {
            return await work();
        } finally {
            button.disabled = false;
            button.classList.remove('btn--pending');
            button.removeAttribute('aria-busy');
        }
    }

    heroText(key, fallback) {
        const value = window.i18n?.get?.(key);
        return typeof value === 'string' && value !== key ? value : fallback;
    }

    /** «Смотреть»: the film page, which starts the player at once. */
    async watchHeroFilm(card, button) {
        await this.runHeroAction(button, async () => {
            let movieId = null;
            try {
                movieId = await this.resolveHeroMovieId(card);
            } catch (error) {
                console.warn('HomePage: hero film could not be resolved:', error);
            }
            if (!movieId) {
                Utils.showToast?.(this.heroText('home.hero.not_found', 'Не нашли этот фильм на Кинопоиске'), 'error');
                return;
            }
            const item = this.heroItem(card);
            const params = new URLSearchParams({ movieId: String(movieId), autoplay: 'true' });
            if (item.tmdbId) params.set('tmdbId', String(item.tmdbId));
            window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?${params}`);
        });
    }

    /** «Буду смотреть»: adds the film to the list, or takes it out when pressed again. */
    async toggleHeroWatchlist(card, button) {
        const uid = this.personalUid || this.dataController.getCurrentUser()?.uid || null;
        if (!uid) {
            this.handleAuthModal();
            return;
        }
        const favoriteService = this.dataController.firebaseManager?.getFavoriteService?.()
            || window.firebaseManager?.getFavoriteService?.();
        if (!favoriteService) return;
        await this.runHeroAction(button, async () => {
            try {
                const movieId = await this.resolveHeroMovieId(card);
                if (!movieId) {
                    Utils.showToast?.(this.heroText('home.hero.not_found', 'Не нашли этот фильм на Кинопоиске'), 'error');
                    return;
                }
                // The bookmark may already exist with another status, notes and a heart:
                // pressing here only moves it into the list, and pressing again puts it back.
                const bookmark = await favoriteService.getBookmark(uid, movieId, { throwOnError: true });
                const saved = button.getAttribute('aria-pressed') === 'true';
                if (saved) {
                    const previous = button.dataset.previousStatus || '';
                    if (bookmark?.status === 'plan_to_watch') {
                        if (previous) await favoriteService.updateStatus(uid, movieId, previous);
                        else await favoriteService.removeFromFavorites(uid, movieId);
                    }
                    delete button.dataset.previousStatus;
                } else if (bookmark) {
                    if (bookmark.status !== 'plan_to_watch') {
                        await favoriteService.updateStatus(uid, movieId, 'plan_to_watch');
                        button.dataset.previousStatus = bookmark.status;
                    }
                } else {
                    const item = this.heroItem(card);
                    const poster = this.topList?.querySelector(`[data-hero-select="${card.dataset.heroIndex}"] img.home-top__thumb`)?.getAttribute('src') || '';
                    await favoriteService.addToFavorites(uid, {
                        movieId,
                        name: item.name,
                        posterUrl: poster.replace(/\/t\/p\/w\d+\//, '/t/p/w342/'),
                        year: Number(item.year) || null,
                        type: item.mediaType === 'tv' ? 'tv-series' : 'movie',
                        kpRating: Number(card.dataset.kpRating) || 0,
                        imdbRating: Number(card.dataset.imdbRating) || 0
                    }, 'plan_to_watch');
                }
                this.renderer.setHeroWatchlistState(button, !saved);
                Utils.showToast?.(this.heroText(saved ? 'home.hero.watchlist_removed' : 'home.hero.watchlist_saved',
                    saved ? 'Убрано из «Буду смотреть»' : 'Добавлено в «Буду смотреть»'), 'success');
            } catch (error) {
                console.warn('HomePage: hero watchlist change failed:', error);
                Utils.showToast?.(this.heroText('home.hero.watchlist_error', 'Не удалось изменить список'), 'error');
            }
        });
    }

    /**
     * «Популярное»: four categories behind tabs; the link beside them follows the tab.
     * Arrow keys move between tabs, as in any tab list.
     */
    bindPopularTabs() {
        const tabs = [...document.querySelectorAll('[data-popular-tab]')];
        if (!tabs.length) return;
        const links = {
            films: ['films', 'home.see_all.films', 'Все фильмы'],
            series: ['series', 'home.see_all.series', 'Все сериалы'],
            cartoons: ['cartoons', 'home.see_all.cartoons', 'Все мультфильмы'],
            anime: ['anime', 'home.see_all.anime', 'Всё аниме']
        };
        const seeAll = document.getElementById('popular-see-all');
        const seeAllText = document.getElementById('popular-see-all-text');
        const select = (tab, focus = false) => {
            tabs.forEach(other => {
                const active = other === tab;
                other.setAttribute('aria-selected', active ? 'true' : 'false');
                other.tabIndex = active ? 0 : -1;
                const panel = document.getElementById(other.getAttribute('aria-controls'));
                if (panel) panel.hidden = !active;
            });
            const [category, key, fallback] = links[tab.dataset.popularTab] || links.films;
            if (seeAll) seeAll.href = `../catalog/catalog.html?category=${category}`;
            if (seeAllText) {
                seeAllText.dataset.i18n = key;
                seeAllText.textContent = this.heroText(key, fallback);
            }
            if (focus) tab.focus();
        };
        tabs.forEach((tab, index) => {
            tab.addEventListener('click', () => select(tab));
            tab.addEventListener('keydown', event => {
                const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
                let target = null;
                if (step) target = tabs[(index + step + tabs.length) % tabs.length];
                else if (event.key === 'Home') target = tabs[0];
                else if (event.key === 'End') target = tabs[tabs.length - 1];
                if (!target) return;
                event.preventDefault();
                select(target, true);
            });
        });
    }

    /**
     * «Потому что вы оценили X»: one row of recommendations for signed-in users.
     * Hidden for guests and whenever nothing usable comes back.
     * @param {string|null|undefined} uid
     */
    async loadBecauseYouRated(uid) {
        const section = document.getElementById('because-section');
        const grid = document.getElementById('because-grid');
        const title = document.getElementById('because-title');
        if (!section || !grid || !title) return;
        const generation = this.becauseGeneration = (this.becauseGeneration || 0) + 1;
        if (!uid) {
            section.hidden = true;
            grid.innerHTML = '';
            return;
        }
        // updatePersonalTier runs on auth, list and language events; one request per
        // user and language serves them all for this page view.
        const locale = window.i18n?.currentLocale || 'ru';
        const requestKey = `${uid}|${locale}`;
        if (this.becauseRequest?.key !== requestKey) {
            this.becauseRequest = { key: requestKey, promise: this.dataController.getBecauseYouRated(uid, locale) };
            // A failed request may be retried by the next event.
            const request = this.becauseRequest;
            request.promise.catch(() => {
                if (this.becauseRequest === request) this.becauseRequest = null;
            });
        }
        let result = null;
        try {
            result = await this.becauseRequest.promise;
        } catch (error) {
            console.warn('HomePage: Because-you-rated load failed:', error);
        }
        if (generation !== this.becauseGeneration || uid !== this.personalUid) return;
        if (!result?.items?.length) {
            section.hidden = true;
            return;
        }
        const t = (key, fallback) => {
            const value = window.i18n?.get?.(key);
            return typeof value === 'string' && value !== key ? value : fallback;
        };
        title.textContent = result.source.name
            ? t('home.because.title', 'Потому что вы оценили «{title}»').replace('{title}', result.source.name)
            : t('home.because.title_generic', 'Похоже на то, что вы высоко оценили');
        this.renderer.renderCategoryGrid(result.items.slice(0, 12), grid);
        section.hidden = false;
    }

    /**
     * Mark discovery cards the signed-in user has already rated.
     * Discovery cards are TMDB-only at render time; MovieRatingsEnrichmentService
     * writes `data-movie-id` later, as cards become visible. A MutationObserver
     * therefore re-runs the pass for newly identified cards, and scores are kept
     * per user so each Kinopoisk ID is queried once (in batches) per page view.
     * @param {string|null|undefined} uid
     * @returns {Promise<void>}
     */
    markRatedCards(uid) {
        if (this.ratedUid !== uid) {
            this.ratedUid = uid;
            this.ratedScores = new Map();
        }
        this.observeRatedCardIds();
        return this.applyRatedMarks();
    }

    getRatedMarkGrids() {
        return Object.entries(this.categoryElements || {})
            .filter(([key, element]) => key.endsWith('Grid') && element)
            .map(([, element]) => element);
    }

    getRatedMarkCards() {
        return this.getRatedMarkGrids().flatMap(grid => [...grid.querySelectorAll('.movie-card-component')]);
    }

    observeRatedCardIds() {
        if (this.ratedObserver || typeof MutationObserver === 'undefined') return;
        const grids = new Set(this.getRatedMarkGrids());
        this.ratedObserver = new MutationObserver(mutations => {
            // Only re-rendered grids and newly identified cards matter; badge
            // writes inside cards must not schedule another pass.
            const relevant = mutations.some(mutation => (mutation.type === 'childList' && grids.has(mutation.target))
                || (mutation.attributeName === 'data-movie-id' && mutation.target.classList?.contains('movie-card-component')));
            if (!relevant) return;
            clearTimeout(this.ratedMarkTimer);
            this.ratedMarkTimer = setTimeout(() => this.applyRatedMarks(), 250);
        });
        grids.forEach(grid => {
            this.ratedObserver.observe(grid, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-movie-id'] });
        });
    }

    async applyRatedMarks() {
        const uid = this.ratedUid;
        const scores = this.ratedScores;
        const cards = this.getRatedMarkCards();
        const ratingService = this.dataController.firebaseManager?.getRatingService?.();
        if (uid && scores && ratingService?.getUserRatingsForMovies) {
            const unknown = [...new Set(cards
                .map(card => Number(card.dataset.movieId))
                .filter(id => id > 0 && !scores.has(String(id))))];
            if (unknown.length) {
                try {
                    const ratings = await ratingService.getUserRatingsForMovies(uid, unknown);
                    unknown.forEach(id => scores.set(String(id), Number(ratings?.get?.(String(id))?.rating) || 0));
                } catch {
                    // Unknown IDs stay unmarked and are retried on the next pass.
                }
            }
        }
        // A newer user (or sign-out) owns the marks now.
        if (uid !== this.ratedUid) return;
        const label = window.i18n?.get?.('home.rated_badge');
        const title = label && label !== 'home.rated_badge' ? label : 'Вы оценили';
        this.getRatedMarkCards().forEach(card => {
            const score = uid ? Number(scores?.get?.(String(Number(card.dataset.movieId)))) || 0 : 0;
            let badge = card.querySelector(':scope > .home-rated-badge');
            card.classList.toggle('home-rated', score > 0);
            if (score <= 0) {
                badge?.remove();
                return;
            }
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'home-rated-badge';
                card.append(badge);
            }
            const text = `★ ${score}`;
            if (badge.textContent !== text) badge.textContent = text;
            if (badge.title !== title) badge.title = title;
        });
    }

    async loadDiscovery() {
        const hasRenderedDiscovery = Boolean(this.heroStage?.querySelector('.featured-card:not(.featured-card--skeleton)'));
        if (!hasRenderedDiscovery) {
            this.renderer.renderDiscoverySkeletons(this.heroStage, { ...this.categoryElements, topList: this.topList });
        }

        // Only the latest request may render: a slower response for a
        // previous language must not replace the current titles.
        const generation = ++this.discoveryGeneration;
        try {
            console.log('HomePage: Loading discovery showcase data...');
            const discovery = await this.dataController.fetchDiscoveryShowcase();
            if (generation !== this.discoveryGeneration) return;
            this.renderDiscovery(discovery);
            this.applyBackgroundRefresh(discovery.refreshPromise, generation);
        } catch (error) {
            if (generation !== this.discoveryGeneration) return;
            console.error('HomePage: Discovery load failed:', error);
            this.renderer.renderDiscoveryError(this.heroStage, { ...this.categoryElements, topList: this.topList }, () => this.loadDiscovery());
        }
    }

    /**
     * Stale cache is shown immediately; apply the refreshed payload only while
     * the user is still at the top of the page so cards never jump under them.
     * @param {Promise<Object>|null} refreshPromise
     * @param {number} generation - Discovery request that started the refresh
     */
    applyBackgroundRefresh(refreshPromise, generation) {
        if (!refreshPromise) return;
        refreshPromise
            .then(fresh => {
                if (generation !== this.discoveryGeneration) return;
                const hasCards = ['featured', 'films', 'series', 'cartoons', 'anime']
                    .some(section => Array.isArray(fresh?.[section]) && fresh[section].length > 0);
                if (!hasCards) return;
                const nearTop = (window.scrollY || 0) < 120;
                const focusInDiscovery = this.contentContainer?.contains(document.activeElement)
                    && document.activeElement !== document.body;
                if (!nearTop || focusInDiscovery) return;
                this.renderDiscovery(fresh);
            })
            .catch(() => {
                // Background refresh failures are logged by HomeCacheService.
            });
    }

    // Each update takes a generation number and renders only if no newer
    // update started meanwhile, so a slow response for a previous user can
    // never overwrite the current state (e.g. after sign-out).
    async updatePersonalTier(userParam = null) {
        const uid = this.dataController.resolveUid(userParam);
        this.selectPersonalUid(uid);
        this.markRatedCards(uid);
        this.loadBecauseYouRated(uid);
        if (!uid) {
            this.renderPersonalData({ isAuthenticated: false });
            return;
        }
        if (this.personalRequest?.uid === uid) return this.personalRequest.promise;
        const generation = ++this.personalGeneration;
        const request = { uid, promise: null };
        this.personalRequest = request;
        request.promise = (async () => {
            try {
                if (!this.personalSnapshot) {
                    const cached = await this.dataController.getPersonalPreview(uid);
                    if (generation !== this.personalGeneration) return;
                    if (cached) this.renderPersonalData(cached);
                }
                const revision = await this.dataController.getPersonalRevision(uid);
                let personalData = await this.dataController.fetchPersonalData(uid);
                if (generation !== this.personalGeneration) return;
                if (revision !== await this.dataController.getPersonalRevision(uid)) {
                    if (generation !== this.personalGeneration) return;
                    this.dataController.clearFavoriteLists(uid);
                    this.personalRequest = null;
                    return this.updatePersonalTier(uid);
                }
                if (generation !== this.personalGeneration) return;
                // A failed list cannot erase the accepted preview of that list.
                if (personalData.partialFailure && this.personalSnapshot) {
                    personalData = { ...personalData };
                    for (const list of ['watching', 'watchlist']) {
                        if (personalData[`${list}Failed`]) {
                            personalData[list] = this.personalSnapshot[list];
                            personalData[`${list}Total`] = this.personalSnapshot[`${list}Total`];
                        }
                    }
                    personalData.hasContent = personalData.watching.length > 0 || personalData.watchlist.length > 0;
                }
                this.renderPersonalData(personalData);
                await this.dataController.savePersonalPreview(uid, personalData, revision);
            } catch (error) {
                if (generation !== this.personalGeneration) return;
                console.warn('HomePage: Error updating personal tier:', error);
                this.renderPersonalData({ isAuthenticated: true, userId: uid, loadFailed: true });
            } finally {
                if (this.personalRequest === request) this.personalRequest = null;
            }
        })();
        return request.promise;
    }

    async updateDashboard(userParam = null) {
        const generation = ++this.dashboardGeneration;
        try {
            const dashboardData = await this.dataController.fetchDashboardData(userParam);
            if (generation !== this.dashboardGeneration) return;
            this.renderer.renderDashboard(dashboardData, this.dashboardSection);
        } catch (error) {
            console.warn('HomePage: Error updating dashboard:', error);
            if (generation === this.dashboardGeneration) this.renderer.clearDashboardSkeleton(this.dashboardSection);
        }
    }

    handleAuthModal() {
        const nav = window.navigationInstance || window.navigation;
        if (nav?.showAuthModal) {
            nav.showAuthModal('login');
        } else {
            const navSignIn = document.getElementById('navSignInBtn');
            if (navSignIn) navSignIn.click();
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    if (typeof Navigation !== 'undefined') {
        // Navigation.js creates the bar on this same event; a second instance is not needed.
        if (!window.navigationInstance) window.navigationInstance = new Navigation();
    } else {
        console.error('HomePage: Navigation class not found');
    }

    window.homePage = new HomePage();
    window.homePage.init();
});
