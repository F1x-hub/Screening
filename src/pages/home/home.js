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
        // What a press of the hero's «Буду смотреть» changed, by `uid:movieId`, so a second
        // press undoes exactly that. Kept here, not on the button: the hero is drawn again
        // on a language change and belongs to whoever is signed in.
        this.heroWatchlistUndo = new Map();
        // The hero's films as the lists gave them (genres and description for a new bookmark).
        this.heroFilms = [];
        this.heroWatchlistGeneration = 0;
        this.heroWatchlistUid = undefined;
        // Coming back from a film page loads Home again (extension pages are not kept
        // in the back/forward cache): the tab, the hero's film and the scroll position
        // of this history entry are put back.
        this.restoredView = HomePage.readViewState();
        this.heroIndex = this.restoredView?.hero || 0;
        this.popularTab = this.restoredView?.tab || 'films';

        this.bindEvents();
    }

    /**
     * What the user left on this history entry, or null on a fresh visit. The browser's
     * own scroll restoration runs before the rows exist and stops short, so it is off.
     * @returns {{tab: string, hero: number, scrollY: number}|null}
     */
    static readViewState() {
        try {
            if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
            const view = window.history.state?.homeView;
            if (!view || typeof view !== 'object') return null;
            return {
                tab: String(view.tab || ''),
                hero: Math.max(0, Math.floor(Number(view.hero) || 0)),
                scrollY: Math.max(0, Math.round(Number(view.scrollY) || 0))
            };
        } catch {
            return null;
        }
    }

    saveViewState() {
        try {
            const view = { tab: this.popularTab, hero: this.heroIndex, scrollY: Math.round(window.scrollY || 0) };
            window.history.replaceState({ ...(window.history.state || {}), homeView: view }, '');
        } catch {
            // Without history the page simply opens at its top.
        }
    }

    /**
     * Scroll to where the user was, unless they have already moved the page themselves.
     * Called as the page fills: an early call may stop short of a page that is not tall yet.
     * @param {boolean} [last] - nothing more will load; stop restoring after this call
     */
    restoreScroll(last = false) {
        const top = this.restoredView?.scrollY || 0;
        if (top > 0 && !this.viewTouched && Math.abs((window.scrollY || 0) - top) > 1) {
            window.scrollTo?.({ top, behavior: 'instant' });
        }
        if (last) this.restoredView = null;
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
        // The scroll position is saved when a scroll ends; the user's own input before
        // the position is restored cancels the restore.
        window.addEventListener('scrollend', () => this.saveViewState(), { passive: true });
        const touched = () => { this.viewTouched = true; };
        ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(type => {
            window.addEventListener(type, touched, { capture: true, passive: true, once: true });
        });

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
            this.heroIdObserver?.disconnect();
            clearTimeout(this.heroWatchlistTimer);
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
            // Placeholders already hold the page's height; the later calls correct
            // whatever was still missing.
            this.restoreScroll();
            void discoveryTask.then(() => this.restoreScroll());
            const personalTask = this.resolveInitialUser().then(currentUser => currentUser === undefined
                ? null : Promise.allSettled([
                    this.updatePersonalTier(currentUser || false),
                    this.updateDashboard(currentUser || false)
                ]));

            await Promise.allSettled([discoveryTask, personalTask]);
            this.restoreScroll(true);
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

    /**
     * @param {Object} discovery
     * @param {Object} [options]
     * @param {string[]} [options.only] - draw just these tab sections and leave the hero
     *   and the other tabs as they are (the rest of a cold load arriving)
     */
    renderDiscovery(discovery, { only = null } = {}) {
        if (!only) {
            // An unchanged hero keeps the film the user picked.
            const featured = Array.isArray(discovery.featured) ? discovery.featured : [];
            this.heroFilms = featured;
            this.renderer.renderHero(featured, this.heroStage, this.topList, this.heroIndex);
            this.heroIndex = this.renderer.showHero(this.heroStage, this.topList, this.heroIndex);
        }
        this.renderer.renderCategoryGrids(discovery, this.categoryElements, () => this.loadDiscovery(), { only });
        this.markRatedCards(this.personalUid);
        void this.syncHeroWatchlist();
    }

    bindHeroEvents() {
        this.topList?.addEventListener('click', event => {
            const button = event.target.closest('[data-hero-select]');
            if (!button) return;
            this.heroIndex = this.renderer.showHero(this.heroStage, this.topList, Number(button.dataset.heroSelect));
            this.saveViewState();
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
        // Hero cards learn their Kinopoisk ID after they are drawn (rating enrichment,
        // or a press); only then can «Буду смотреть» show whether the film is in the list.
        if (this.heroStage && typeof MutationObserver !== 'undefined') {
            this.heroIdObserver = new MutationObserver(() => {
                clearTimeout(this.heroWatchlistTimer);
                this.heroWatchlistTimer = setTimeout(() => void this.syncHeroWatchlist(), 150);
            });
            this.heroIdObserver.observe(this.heroStage, { subtree: true, attributes: true, attributeFilter: ['data-movie-id'] });
        }
    }

    heroWatchlistButtons() {
        return Array.from(this.heroStage?.querySelectorAll?.('[data-hero-action="watchlist"]') || []);
    }

    /**
     * «Буду смотреть» on the hero cards shows the signed-in user's list: after a reload,
     * a redraw, a change made on another page, and never the state of a previous account.
     * A card whose Kinopoisk ID this browser does not know yet stays unpressed; a press
     * reads the bookmark itself, so a wrong guess here cannot damage it.
     */
    async syncHeroWatchlist() {
        const generation = ++this.heroWatchlistGeneration;
        const uid = this.personalUid || null;
        const paint = (button, saved) => {
            // A press in progress sets its own state when it ends.
            if (button.disabled) return;
            if ((button.getAttribute('aria-pressed') === 'true') !== saved) this.renderer.setHeroWatchlistState(button, saved);
        };
        const buttons = this.heroWatchlistButtons();
        if (uid !== this.heroWatchlistUid) {
            this.heroWatchlistUid = uid;
            buttons.forEach(button => paint(button, false));
        }
        if (!uid || buttons.length === 0) return;
        let movieIds = [];
        let saved = null;
        try {
            // The card's own ID, or the one this browser has already verified for the film.
            movieIds = await Promise.all(buttons.map(async button => {
                const card = button.closest('.featured-card');
                return Number(card?.dataset?.movieId)
                    || Number(await this.dataController.findKnownHomeMovieId(this.heroItem(card))) || 0;
            }));
            if (!movieIds.some(id => id > 0)) return;
            saved = await this.dataController.getWatchlistMovieIds(uid);
        } catch (error) {
            console.warn('HomePage: hero watchlist state could not be read:', error);
        }
        // An unreadable list keeps what is shown; a newer pass or a press owns the buttons.
        if (!saved || generation !== this.heroWatchlistGeneration || uid !== this.personalUid) return;
        buttons.forEach((button, index) => {
            if (button.isConnected !== false) paint(button, movieIds[index] > 0 && saved.has(movieIds[index]));
        });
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
     * @returns {Promise<{movieId: number|null, failed: boolean}>} `failed`: the search did
     *   not finish (network, the hidden page), which is not «this film is not on Kinopoisk».
     */
    async resolveHeroMovie(card) {
        const known = Number(card?.dataset?.movieId) || 0;
        if (known > 0) return { movieId: known, failed: false };
        const resolved = await this.dataController.resolveHomeMovie(this.heroItem(card), { reportFailure: true });
        if (resolved?.failed) return { movieId: null, failed: true };
        const movieId = Number(resolved?.kinopoiskId || resolved?.movieId || resolved) || 0;
        if (movieId > 0 && card) card.dataset.movieId = String(movieId);
        return { movieId: movieId || null, failed: false };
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
                ({ movieId } = await this.resolveHeroMovie(card));
            } catch (error) {
                console.warn('HomePage: hero film could not be resolved:', error);
            }
            const item = this.heroItem(card);
            if (!movieId) {
                // The same page a click on the card opens: it repeats a search that failed,
                // asks which of two same-name films is meant, and says so when there is none.
                if (item.tmdbId && Utils.openMovieResolutionPage) Utils.openMovieResolutionPage(item);
                else Utils.showToast?.(this.heroText('home.hero.not_found', 'Не нашли этот фильм на Кинопоиске'), 'error');
                return;
            }
            const params = new URLSearchParams({ movieId: String(movieId), autoplay: 'true' });
            if (item.tmdbId) params.set('tmdbId', String(item.tmdbId));
            window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?${params}`);
        });
    }

    /** @returns {Promise<boolean>} whether the user agreed to delete a bookmark with a note or a heart */
    async confirmHeroWatchlistRemoval() {
        if (typeof ConfirmDialog === 'undefined' || !ConfirmDialog.confirm) return false;
        return ConfirmDialog.confirm({
            title: this.heroText('home.hero.watchlist_remove_title', 'Убрать из закладок?'),
            message: this.heroText('home.hero.watchlist_remove_message', 'У этой закладки есть заметка или отметка «Избранное». Они удалятся вместе с ней.'),
            confirmLabel: this.heroText('home.hero.watchlist_remove_confirm', 'Убрать'),
            danger: true
        });
    }

    /** «Буду смотреть»: adds the film to the list, or takes it out when pressed again. */
    async toggleHeroWatchlist(card, button) {
        await this.runHeroAction(button, async () => {
            let uid = this.personalUid || this.dataController.getCurrentUser()?.uid || null;
            if (!uid && this.personalUid === undefined) {
                // Pressed before the saved session came back: wait for it instead of
                // asking a signed-in user to sign in.
                const user = await this.dataController.ensureAuthReady(3000).catch(() => null);
                uid = user?.uid || this.dataController.getCurrentUser()?.uid || null;
            }
            if (!uid) {
                this.handleAuthModal();
                return;
            }
            const favoriteService = this.dataController.firebaseManager?.getFavoriteService?.()
                || window.firebaseManager?.getFavoriteService?.();
            if (!favoriteService) return;
            try {
                const { movieId, failed } = await this.resolveHeroMovie(card);
                if (!movieId) {
                    if (failed) {
                        Utils.showToast?.(this.heroText('home.hero.search_failed', 'Не удалось найти фильм на Кинопоиске. Попробуйте ещё раз'), 'error');
                        return;
                    }
                    // No single match: none at all, or two films of the same name. The film
                    // page sorts that out (it asks which one is meant), so the toast leads there.
                    const item = this.heroItem(card);
                    const canOpen = Boolean(item.tmdbId && Utils.openMovieResolutionPage);
                    Utils.showToast?.(this.heroText('home.hero.not_found', 'Не нашли этот фильм на Кинопоиске'), 'error', 3000, canOpen ? {
                        actionLabel: this.heroText('home.hero.open_film', 'Открыть фильм'),
                        onAction: () => Utils.openMovieResolutionPage(item)
                    } : {});
                    return;
                }
                // What is written follows the bookmark as it is now, not what the button shows:
                // the button may not have known the film yet, or the list changed elsewhere.
                const bookmark = await favoriteService.getBookmark(uid, movieId, { throwOnError: true });
                const inList = bookmark?.status === 'plan_to_watch';
                const add = button.getAttribute('aria-pressed') !== 'true';
                const undoKey = `${uid}:${movieId}`;
                const undo = this.heroWatchlistUndo.get(undoKey);
                let message = add
                    ? ['home.hero.watchlist_saved', 'Добавлено в «Буду смотреть»']
                    : ['home.hero.watchlist_removed', 'Убрано из «Буду смотреть»'];
                if (add && inList) {
                    message = ['home.hero.watchlist_already', 'Уже в списке «Буду смотреть»'];
                } else if (add && bookmark) {
                    // Another status, with its notes and heart: only the status moves,
                    // and a second press puts it back.
                    await favoriteService.updateStatus(uid, movieId, 'plan_to_watch');
                    this.heroWatchlistUndo.set(undoKey, { previousStatus: bookmark.status });
                } else if (add) {
                    const item = this.heroItem(card);
                    const poster = this.topList?.querySelector(`[data-hero-select="${card.dataset.heroIndex}"] img.home-top__thumb`)?.getAttribute('src') || '';
                    // The film as the lists gave it: its genres and description go into the
                    // bookmark, as they do when the film page makes one.
                    const film = (this.heroFilms || []).find(entry => Number(entry?.tmdbId) === item.tmdbId) || {};
                    const genres = typeof RecommendationService !== 'undefined' && RecommendationService.genreNames
                        ? RecommendationService.genreNames(film.genreIds || film.genre_ids || [])
                        : [];
                    await favoriteService.addToFavorites(uid, {
                        movieId,
                        name: item.name,
                        posterUrl: poster.replace(/\/t\/p\/w\d+\//, '/t/p/w342/'),
                        year: Number(item.year) || null,
                        genres,
                        description: String(film.description || '').trim(),
                        type: item.mediaType === 'tv' ? 'tv-series' : 'movie',
                        kpRating: Number(card.dataset.kpRating) || 0,
                        imdbRating: Number(card.dataset.imdbRating) || 0
                    }, 'plan_to_watch');
                    this.heroWatchlistUndo.set(undoKey, { created: true });
                } else if (inList) {
                    if (undo?.previousStatus) {
                        await favoriteService.updateStatus(uid, movieId, undo.previousStatus);
                    } else {
                        // Removing deletes the bookmark. One this button made a moment ago
                        // goes silently; one that carries a note or a heart is asked about.
                        const carriesData = !undo?.created
                            && (String(bookmark.notes || '').trim() !== '' || bookmark.isFavorite === true);
                        if (carriesData && !(await this.confirmHeroWatchlistRemoval())) return;
                        await favoriteService.removeFromFavorites(uid, movieId);
                    }
                    this.heroWatchlistUndo.delete(undoKey);
                } else {
                    // Already taken out of the list elsewhere: nothing to write.
                    this.heroWatchlistUndo.delete(undoKey);
                }
                // A state pass that started before this write must not paint over it.
                ++this.heroWatchlistGeneration;
                this.renderer.setHeroWatchlistState(button, add);
                Utils.showToast?.(this.heroText(message[0], message[1]), 'success');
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
            this.popularTab = links[tab.dataset.popularTab] ? tab.dataset.popularTab : 'films';
            if (seeAll) seeAll.href = `../catalog/catalog.html?category=${category}`;
            if (seeAllText) {
                seeAllText.dataset.i18n = key;
                seeAllText.textContent = this.heroText(key, fallback);
            }
            if (focus) tab.focus();
        };
        // A hidden panel's posters are lazy and start loading only when it opens. Pointing
        // at a tab starts the first screen of them, so they are there when it is pressed.
        const warm = tab => {
            const panel = document.getElementById(tab.getAttribute('aria-controls'));
            if (!panel?.hidden) return;
            [...panel.querySelectorAll('img[loading="lazy"]')].slice(0, 8).forEach(image => { image.loading = 'eager'; });
        };
        tabs.forEach((tab, index) => {
            tab.addEventListener('pointerenter', () => warm(tab));
            tab.addEventListener('focus', () => warm(tab));
            tab.addEventListener('click', () => {
                select(tab);
                this.saveViewState();
            });
            tab.addEventListener('keydown', event => {
                const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
                let target = null;
                if (step) target = tabs[(index + step + tabs.length) % tabs.length];
                else if (event.key === 'Home') target = tabs[0];
                else if (event.key === 'End') target = tabs[tabs.length - 1];
                if (!target) return;
                event.preventDefault();
                select(target, true);
                this.saveViewState();
            });
        });
        // The tab of this history entry, after «Назад» from a film page.
        const restored = tabs.find(tab => tab.dataset.popularTab === this.popularTab);
        if (restored && restored.getAttribute('aria-selected') !== 'true') select(restored);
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
        // A cold load shows the hero and the first tabs before «Аниме» is ranked;
        // what arrives later fills only the tabs that were still loading.
        let shownPending = null;
        try {
            console.log('HomePage: Loading discovery showcase data...');
            const discovery = await this.dataController.fetchDiscoveryShowcase({
                onPartial: partial => {
                    if (generation !== this.discoveryGeneration || !partial?.pending?.length) return;
                    this.renderDiscovery(partial);
                    shownPending = partial.pending;
                }
            });
            if (generation !== this.discoveryGeneration) return;
            this.renderDiscovery(discovery, shownPending ? { only: shownPending } : {});
            this.applyBackgroundRefresh(discovery.refreshPromise, generation);
        } catch (error) {
            if (generation !== this.discoveryGeneration) return;
            console.error('HomePage: Discovery load failed:', error);
            if (shownPending) {
                // What is on screen is good; only the late tabs say they did not load.
                this.renderDiscovery({}, { only: shownPending });
                return;
            }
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
        void this.syncHeroWatchlist();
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
