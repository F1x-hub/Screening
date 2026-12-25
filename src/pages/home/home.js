/**
 * HomePage - Main Dashboard Orchestrator for Movie Rating Extension
 * Coordinates HomeDataController and HomeRenderer: the hero with the week's top,
 * the personal shelves, the «Популярное» tabs and the lists at the bottom.
 */
class HomePage {
    constructor() {
        // DOM Elements
        this.contentContainer = document.getElementById('content');

        // UI State Manager
        this.page = Utils.createPageStateManager({
            contentContainer: this.contentContainer,
            onRetry: () => this.init()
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
                enableDetailFallback: true
            })
            : null;
        // Read now, so the first rendered cards already show the ratings it holds.
        void this.ratingEnricher?.readCache();
        this.renderer = new HomeRenderer({
            resolveMovie: (item, options) => this.dataController.resolveHomeMovie(item, options),
            ratingEnricher: this.ratingEnricher
        });
        this.discoveryGeneration = 0;
        // Who the personal parts are for and what is known of theirs (see showPerson).
        this.person = null;
        this.listsGeneration = 0;
        this.because = {
            section: document.getElementById('because-section'),
            title: document.getElementById('because-title'),
            grid: document.getElementById('because-grid'),
            key: ''
        };
        // The hero's films as the lists gave them (genres and description for a new bookmark).
        this.heroFilms = [];
        this.heroWatchlistGeneration = 0;
        // Coming back from a film page: the tab, the hero's film and the place.
        const left = Utils.keepPlace(() => ({ tab: this.popularTab, hero: this.heroIndex }));
        this.heroIndex = left.hero || 0;
        this.popularTab = left.tab || 'films';

        void MovieCard.showOwnScores(...Object.values(this.categoryElements), this.because.grid);
        this.bindEvents();
    }

    bindEvents() {
        this.bindHeroEvents();
        this.bindPopularTabs();

        // A sign-in or a sign-out, here or in another tab, and the first answer about the saved one.
        window.addEventListener('authStateChanged', event => void this.showPerson(event.detail?.user?.uid || null));
        this.followStorage();
        window.addEventListener('pagehide', event => {
            // Hidden Kinopoisk pages queued for these cards must not hold the slots
            // against the film page the user is opening.
            if (!event.persisted) this.ratingEnricher?.dispose();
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
            // The films and the personal parts load independently: a provider
            // failure must not hide the user's own lists.
            const discovery = this.loadDiscovery();
            const savedUid = await window.firebaseManager.savedUserId();
            if (savedUid) await this.showPerson(savedUid);
            // Most likely a guest, which only Firebase may confirm. Its answer comes
            // after the first paint, and fills this place when it does.
            else if (!this.person) this.renderer.reserveGuestInvitation(this.personalTierSection);
            this.page.showContent();

            await Promise.allSettled([discovery, this.confirmPerson()]);
            globalThis.quotaTracker?.logSummary('Home page load');
        } catch (error) {
            console.error('HomePage Init Error:', error);
            this.page.showError(error, {
                context: { operation: 'home-load', category: 'provider' }
            });
        }
    }

    // ---------- the signed-in person ----------

    /** Firebase's answer about who is here. Without one what this browser keeps stays on the page. */
    async confirmPerson() {
        try {
            await this.showPerson((await window.firebaseManager.getVisitor())?.uid || null);
        } catch (error) {
            console.warn('HomePage: The sign-in was not confirmed:', error);
        }
    }

    /**
     * The personal parts for an account, null for a guest: at once from what this browser keeps, then
     * from the database. The saved account is on the page before Firebase confirms the sign-in; another
     * answer replaces it.
     */
    async showPerson(uid) {
        if (this.person?.uid === uid) {
            // A sign-in that came back late: what failed without it is asked again.
            if (this.person.failed.size) void this.refreshPerson();
            return;
        }
        // A part is null until it is known; `failed` names those the database did not give.
        const person = this.person = { uid, bookmarks: null, ratings: null, community: null, failed: new Set() };
        // The next account does not inherit a pressed button.
        this.heroWatchlistButtons().forEach(button => this.paintHeroWatchlist(button, false));
        if (uid) {
            const kept = await this.dataController.readPerson(uid);
            if (person !== this.person) return;
            // What came while the copies were read is newer.
            for (const [part, value] of Object.entries(kept)) person[part] ??= value;
        }
        this.renderer.resetPersonalTier(this.personalTierSection);
        this.because.section.hidden = true;
        await this.drawPerson();
        if (uid && person === this.person) void this.refreshPerson();
    }

    /** Asks the database for every part and draws each when it comes. */
    async refreshPerson() {
        const { person } = this;
        person.failed.clear();
        await Promise.all(Object.entries(this.dataController.askPerson(person.uid)).map(async ([part, read]) => {
            try {
                person[part] = await read ?? person[part];
            } catch (error) {
                console.warn(`HomePage: ${part} did not load:`, error);
                person.failed.add(part);
            }
            this.queueDraw();
        }));
    }

    /** The changes of other pages, and of this one, come through what the browser keeps. */
    followStorage() {
        chrome.storage.onChanged.addListener((changes, area) => {
            const { person } = this;
            if (area !== 'local' || !person?.uid) return;
            const bookmarks = changes[`bookmarks_cache_${person.uid}`]?.newValue;
            const ratings = changes[RatingService.storeKey(person.uid)]?.newValue?.ratings;
            if (bookmarks?.bookmarks) person.bookmarks = bookmarks.bookmarks;
            // Changed with no list to change: it has to be read.
            else if (bookmarks) void this.refreshPerson();
            if (ratings) person.ratings = ratings.map(RatingService.unpackRating);
            if (bookmarks || ratings || Object.keys(changes).some(key => key.startsWith('watching_progress_'))) this.queueDraw();
        });
    }

    /** Answers and changes that come together are drawn once. */
    queueDraw() {
        this.drawTimer ||= setTimeout(() => {
            this.drawTimer = null;
            void this.drawPerson();
        }, 16);
    }

    /** Draws the personal parts from what is known now; what did not change stays as it is. */
    async drawPerson() {
        const { person, dataController: data } = this;
        const retry = () => {
            void this.refreshPerson();
            void this.drawPerson();
        };
        void this.syncHeroWatchlist();
        this.renderer.renderDashboard({
            isAuthenticated: Boolean(person.uid),
            stats: data.getOwnNumbers(person.ratings, person.bookmarks),
            communityTop: person.community,
            communityFailed: person.failed.has('community')
        }, this.dashboardSection, retry);
        await Promise.all([this.drawLists(retry), this.drawBecause()]);
    }

    /** «Продолжить просмотр» and «Буду смотреть», or a guest's invitation in their place. */
    async drawLists(retry) {
        const generation = ++this.listsGeneration;
        const { person: { uid, bookmarks, failed }, renderer, personalTierSection: section } = this;
        if (uid && !bookmarks && !failed.has('bookmarks')) {
            renderer.renderPersonalSkeleton(section);
            return;
        }
        const rows = bookmarks
            ? await this.dataController.getPersonalRows(uid, bookmarks)
            : { isAuthenticated: Boolean(uid), userId: uid, loadFailed: Boolean(uid) };
        if (generation !== this.listsGeneration) return;
        renderer.renderPersonalTier(rows, section, () => this.handleAuthModal(), retry);
        if (rows.watching?.length) void this.dataController.findArtwork(uid, rows.watching).then(isNew => isNew && this.queueDraw());
    }

    /**
     * «Потому что вы оценили X»: titles like the last one the person rated 8 or higher. The row found last
     * time is drawn at once; the first one has its place held while it is looked up. Hidden for guests and
     * whenever nothing usable comes back.
     */
    async drawBecause() {
        const { person: { uid, ratings }, because, dataController: data } = this;
        const locale = window.i18n?.currentLocale || 'ru';
        const seeds = uid ? data.becauseSeeds(ratings) : [];
        const key = [uid, locale, ...seeds].join('|');
        if (because.key === key) return;
        because.key = key;
        const kept = seeds.length ? await data.readBecause(uid, seeds, locale) : { row: null };
        if (because.key !== key) return;
        if (kept) this.renderBecause(kept.row);
        else if (because.section.hidden) {
            because.title.textContent = this.renderer.t('because.title_generic', 'Похоже на то, что вы высоко оценили');
            this.renderer.renderGridSkeleton(because.grid);
            because.section.hidden = false;
        }
        if (seeds.length && !kept?.isFresh) void this.findBecause(key, seeds, locale, kept?.row || null);
    }

    async findBecause(key, seeds, locale, row) {
        const { person: { uid, ratings }, dataController: data } = this;
        try {
            row = await data.getBecauseYouRated(uid, { seeds, scores: data.ratingService.scoresOf(ratings), locale });
        } catch (error) {
            console.warn('HomePage: Because-you-rated load failed:', error);
        }
        if (this.because.key === key) this.renderBecause(row);
    }

    renderBecause(row) {
        const { section, title, grid } = this.because;
        const scores = this.dataController.ratingService.scoresOf(this.person.ratings || []);
        const items = (row?.items || []).filter(item => !scores.has(String(Number(item.kinopoiskId)))).slice(0, 12);
        section.hidden = items.length === 0;
        if (!items.length) return;
        title.textContent = row.source.name
            ? this.renderer.t('because.title', 'Потому что вы оценили «{title}»', { title: row.source.name })
            : this.renderer.t('because.title_generic', 'Похоже на то, что вы высоко оценили');
        this.renderer.renderCategoryGrid(items, grid);
    }

    handleLocaleChange(locale) {
        document.documentElement.lang = locale || 'ru';
        this.seasonalBanner?.render();
        // Discovery titles are language-specific, so reload that payload
        // (usually from its own cache) instead of re-rendering old titles.
        this.loadDiscovery();
        if (this.person) void this.drawPerson();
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
        void this.syncHeroWatchlist();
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

    paintHeroWatchlist(button, saved) {
        const card = button.closest('.featured-card');
        // A press on its way to the database is newer than the list.
        if (this.heroActions?.pending(card.dataset.movieId, card)) return;
        if ((button.getAttribute('aria-pressed') === 'true') !== saved) this.renderer.setHeroWatchlistState(button, saved);
    }

    /**
     * «Буду смотреть» on the hero cards shows the signed-in user's list: after a reload,
     * a redraw, a change made on another page. Until the list is known it stays as it is.
     * A card whose Kinopoisk ID this browser does not know yet stays unpressed.
     */
    async syncHeroWatchlist() {
        const generation = ++this.heroWatchlistGeneration;
        const { bookmarks } = this.person || {};
        if (!bookmarks) return;
        const planned = new Set(bookmarks.filter(({ status }) => status === 'plan_to_watch').map(({ movieId }) => Number(movieId)));
        const buttons = this.heroWatchlistButtons();
        // The card's own ID, or the one this browser has already verified for the film.
        const movieIds = await Promise.all(buttons.map(button => {
            const card = button.closest('.featured-card');
            return Number(card.dataset.movieId) || this.dataController.findKnownHomeMovieId(this.heroItem(card));
        }));
        // A newer pass or a press owns the buttons.
        if (generation !== this.heroWatchlistGeneration) return;
        buttons.forEach((button, index) => {
            if (button.isConnected) this.paintHeroWatchlist(button, planned.has(movieIds[index]));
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
        if (movieId > 0 && card) MovieCard.setMovieId(card, movieId);
        return { movieId: movieId || null, failed: false };
    }

    heroText(key, fallback) {
        const value = window.i18n?.get?.(key);
        return typeof value === 'string' && value !== key ? value : fallback;
    }

    /** «Смотреть»: the film page, which starts the player at once. */
    async watchHeroFilm(card, button) {
        await Utils.whilePending(button, async () => {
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
                const url = Utils.filmUrl(item);
                if (url) window.location.href = `${url}&autoplay=true`;
                else Utils.showToast?.(this.heroText('home.hero.not_found', 'Не нашли этот фильм на Кинопоиске'), 'error');
                return;
            }
            const params = new URLSearchParams({ movieId: String(movieId), autoplay: 'true' });
            if (item.tmdbId) params.set('tmdbId', String(item.tmdbId));
            window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?${params}`);
        });
    }

    /** The hero's «Буду смотреть»: the quick action of the film menus on a button of its own. */
    getHeroActions() {
        this.heroActions ||= new MovieCardActions({
            getUser: () => this.dataController.getCurrentUser(),
            getStatus: (movieId, card) => (card.querySelector('[data-hero-action="watchlist"]')?.getAttribute('aria-pressed') === 'true'
                ? 'plan_to_watch' : null),
            getMovie: (movieId, card) => this.heroFilm(card),
            getItem: card => this.heroItem(card),
            resolveMovie: (item, options) => this.dataController.resolveHomeMovie(item, options),
            onChange: (movieId, { status }, card) => {
                // A state pass that started before this change must not paint over it.
                ++this.heroWatchlistGeneration;
                this.renderer.setHeroWatchlistState(card.querySelector('[data-hero-action="watchlist"]'), status === 'plan_to_watch');
            }
        });
        return this.heroActions;
    }

    /**
     * The film of a hero card for a new bookmark, as the lists gave it: with its genres and
     * description, as when the film page makes one.
     */
    heroFilm(card) {
        const item = this.heroItem(card);
        const poster = this.topList?.querySelector(`[data-hero-select="${card.dataset.heroIndex}"] img.home-top__thumb`)?.getAttribute('src') || '';
        const film = (this.heroFilms || []).find(entry => Number(entry?.tmdbId) === item.tmdbId) || {};
        return {
            name: item.name,
            alternativeName: item.alternativeName,
            searchTitle: item.searchTitle,
            posterUrl: Utils.safeImageUrl(poster).replace(/\/t\/p\/w\d+\//, '/t/p/w342/'),
            year: Number(item.year) || null,
            genres: TMDBService.genreNames(film.genreIds || film.genre_ids),
            description: String(film.description || '').trim(),
            type: item.mediaType === 'tv' ? 'tv-series' : 'movie',
            kpRating: Number(card.dataset.kpRating) || 0,
            imdbRating: Number(card.dataset.imdbRating) || 0
        };
    }

    /** «Буду смотреть»: adds the film to the list, or takes it out when pressed again. */
    async toggleHeroWatchlist(card, button) {
        const actions = this.getHeroActions();
        if (!actions.uid()) {
            // In the first moments of the page nobody is known yet: such a press is not a guest's.
            await Utils.whilePending(button, () => window.firebaseManager.getVisitor().catch(() => null));
        }
        if (!actions.uid()) {
            this.handleAuthModal();
            return;
        }
        await actions.toggle(card.dataset.movieId || '', 'toggle-watchlist', card);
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
        // The tab of this history entry, after «Назад» from a film page.
        const restored = tabs.find(tab => tab.dataset.popularTab === this.popularTab);
        if (restored && restored.getAttribute('aria-selected') !== 'true') select(restored);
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
