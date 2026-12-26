import { i18n } from '../../shared/i18n/I18n.js';

/** Films in one page of the API, which goes on where Kinopoisk's own list ends. */
const PAGE_SIZE = 30;
/** Kinopoisk's own list shorter than this holds every title that fits the words. */
const WHOLE_LIST_BELOW = 20;
/** The last page the API gives on its free plan. */
const LAST_PAGE = 10;
/** Pages in a row without a new film after which the list is taken for finished. */
const EMPTY_PAGES = 3;
/** Times the list may ask the API for more between two scrolls: every page costs the daily quota. */
const READS_PER_SCROLL = 2;
/** Cards drawn at once. */
const CHUNK_SIZE = 12;
/** What a card shows of a film: it stays as shown when the rest of the film comes. */
const SHOWN_FIELDS = ['name', 'alternativeName', 'year', 'posterUrl', 'kpRating'];

/**
 * SearchManager - Controller for the movie search page
 *
 * Kinopoisk's own search answers in half a second with titles, years, posters and scores: the cards
 * are drawn from that (`drawNext`) and get their genres when the whole films come from the API
 * (`completeFound`). Words the search does not know, filters and later pages are the API's.
 */
class SearchManager {
    constructor() {
        this.elements = this.initializeElements();
        this.currentQuery = '';
        this.currentUser = null;
        this.searchHistoryService = new SearchHistoryService();

        this.searchGeneration = 0;
        this.searchController = null;
        this.observer = null;
        this.isNearEnd = false; // the end of the list is in view or close to it
        this.shownMovies = []; // films of the cards on screen, in order
        this.pool = []; // films found that wait for their turn
        this.foundKey = null; // where this tab keeps the list for «Back»
        this.startState = this.elements.resultsGrid.firstElementChild; // the invitation of the markup

        // UI State Manager (for search results area)
        this.page = Utils.createPageStateManager({
            contentContainer: document.getElementById('resultsGrid'),
            onRetry: () => this.initializeUI(this.currentQuery)
        });

        this.setupEventListeners();
        void MovieCard.showOwnScores(this.elements.resultsGrid);
        this.left = Utils.keepPlace(() => ({ found: this.foundKey }));
        window.addEventListener('popstate', () => this.returnToSearch());
        this.init();
        
        // Spoiler reveal logic
        Utils.bindSpoilerReveal(document);
    }

    async init() {
        await i18n.init();
        i18n.translatePage();
        await this.initializeUI('', this.left);
        
        // Listen for language changes
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            if (message.type === 'UPDATE_QUERY_PLAYBACK') {
                const nativeMediaPlaying = Array.from(document.querySelectorAll('audio,video'))
                    .some(media => Boolean(media.currentSrc || media.src || media.srcObject)
                        && media.readyState >= HTMLMediaElement.HAVE_METADATA
                        && !media.paused && !media.ended && !media.error);
                sendResponse({ isPlaying: nativeMediaPlaying });
                return false;
            }
            if (message.type === 'SETTINGS_UPDATED') {
                this.handleSettingsUpdate(message.settings);
            }
        });
    }

    async handleSettingsUpdate(settings) {
        if (settings.language && settings.language !== this._filterLocale) {
            await i18n.init();
            i18n.translatePage();
            
            // Re-initialize filters to update their labels
            this.initializeFilters();
            this.updateFiltersCount();
            
            if (this.currentQuery) {
                await this.searchMovies();
            }
        }
    }

    initializeElements() {
        return {
            // Search
            searchInput: document.getElementById('searchInput'),
            searchBtn: document.getElementById('searchBtn'),
            clearSearchInputBtn: document.getElementById('clearSearchInputBtn'),
            toggleFiltersBtn: document.getElementById('toggleFiltersBtn'),
            filtersCount: document.getElementById('filtersCount'),
            filters: document.getElementById('filters'),
            clearFiltersBtn: document.getElementById('clearFiltersBtn'),
            
            // Search History
            searchInputWrapper: document.querySelector('.search-input-wrapper'),
            searchHistoryDropdown: document.getElementById('searchHistoryDropdown'),
            searchHistoryList: document.getElementById('searchHistoryList'),
            clearHistoryBtn: document.getElementById('clearHistoryBtn'),
            searchEarlier: document.getElementById('searchEarlier'),
            
            // Filters
            yearFromFilter: document.getElementById('yearFromFilter'),
            yearToFilter: document.getElementById('yearToFilter'),
            genreCheckboxes: document.getElementById('genreCheckboxes'),
            countryCheckboxes: document.getElementById('countryCheckboxes'),
            applyFiltersBtn: document.getElementById('applyFiltersBtn'),
            
            // Results
            resultsHeader: document.getElementById('resultsHeader'),
            resultsInfo: document.getElementById('resultsInfo'),
            resultsGrid: document.getElementById('resultsGrid'),
            infiniteScrollTrigger: document.getElementById('infiniteScrollTrigger'),
            searchEndOfResults: document.getElementById('searchEndOfResults'),
        };

    }

    setupEventListeners() {
        // Search
        if (this.elements.searchInput) {
            this.elements.searchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') this.performSearch();
            });
            for (const type of ['focus', 'click']) {
                this.elements.searchInput.addEventListener(type, () => {
                    if (this.elements.searchHistoryDropdown.hidden) void this.showSearchHistory('');
                });
            }
            this.elements.searchInput.addEventListener('input', () => this.showSearchHistory(this.elements.searchInput.value));
        }
        this.elements.clearSearchInputBtn?.addEventListener('click', () => {
            this.elements.searchInput.value = '';
            this.elements.searchInput.focus();
        });
        if (this.elements.searchBtn) {
            this.elements.searchBtn.addEventListener('click', () => this.performSearch());
        }
        
        this.elements.clearHistoryBtn?.addEventListener('click', () => this.clearSearchHistory());
        this.elements.searchHistoryList?.addEventListener('click', event => {
            const row = event.target.closest('.search-history__item');
            if (event.target.closest('.search-history__remove')) void this.removeHistoryItem(row);
            else if (row) void this.selectHistoryItem(row.querySelector('b').textContent);
        });
        this.elements.searchEarlier?.addEventListener('click', event => {
            const chip = event.target.closest('.chip');
            if (chip) void this.selectHistoryItem(chip.textContent);
        });
        if (this.elements.searchInputWrapper) {
            Utils.closeOnLeave(this.elements.searchInputWrapper, () => this.hideSearchHistory());
        }
        if (this.elements.toggleFiltersBtn) {
            this.elements.toggleFiltersBtn.addEventListener('click', () => this.toggleFilters());
            this.elements.filters?.addEventListener('keydown', event => {
                if (event.key !== 'Escape' || event.defaultPrevented) return;
                this.toggleFilters();
                this.elements.toggleFiltersBtn.focus();
            });
        }
        if (this.elements.clearFiltersBtn) {
            this.elements.clearFiltersBtn.addEventListener('click', () => this.clearFilters());
        }
        if (this.elements.applyFiltersBtn) {
            this.elements.applyFiltersBtn.addEventListener('click', () => this.applyFilters());
        }
        // Every choice and year commit inside the panel bubbles a change event.
        this.elements.filters?.addEventListener('change', () => this.updateFiltersCount());
        
        this.setupIntersectionObserver();
        window.addEventListener('scroll', () => {
            this.readsSinceScroll = 0;
            if (this.isNearEnd) this.loadMoreResults();
        }, { passive: true });

        // Statuses, the heart and collections of the card menu
        const film = movieId => this.shownMovies.find(movie => String(movie.kinopoiskId) === String(movieId)) || null;
        new MovieCardActions({
            getUser: () => this.currentUser,
            getMovie: film,
            wholeMovie: async movieId => {
                await this.completing;
                return film(movieId);
            }
        }).bind(this.elements.resultsGrid);
    }

    /** «Back» between the searches of this page. */
    returnToSearch() {
        this.stopSearch();
        this.elements.resultsHeader.style.display = 'none';
        this.elements.searchInput.value = this.currentQuery = '';
        void this.initializeUI('', Utils.returnToPlace());
    }

    /**
     * @param {string} [typed] - words to go on with after a sign-in or a failure, before those of the address
     * @param {{found?: string}} [left] - what the history entry holds: the list found earlier
     */
    async initializeUI(typed = '', left = {}) {
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const movieId = urlParams.get('movieId');
            const query = typed || urlParams.get('q') || urlParams.get('query');
            const legacyCatalogType = urlParams.get('type');

            // Handle legacy redirects immediately without blocking on Firebase Auth.
            if (urlParams.has('sourceUrl')) {
                urlParams.delete('sourceUrl');
                const rest = urlParams.toString();
                window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
            }

            if (!movieId && !query && legacyCatalogType) {
                const category = typeof window.normalizeCatalogCategory === 'function'
                    ? window.normalizeCatalogCategory(legacyCatalogType)
                    : 'films';
                const catalogUrl = chrome.runtime.getURL(`src/pages/catalog/catalog.html?category=${encodeURIComponent(category)}`);
                window.location.replace(catalogUrl);
                return;
            }

            if (movieId) {
                let redirectUrl = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${movieId}`);
                if (urlParams.get('autoplay') === 'true') {
                    redirectUrl += '&autoplay=true';
                }
                window.location.replace(redirectUrl);
                return;
            }

            if (query) {
                this.elements.searchInput.value = query;
                this.currentQuery = query;
                // A list kept for «Back» is drawn at once.
                if (!left.found) this.showSearchLoading();
            } else this.showStart();

            if (!window.firebaseManager) await this.waitForFirebaseManager();
            this.initializeFilters();
            this.loadFilterState();
            this.updateFiltersCount();
            if (!await this.mayStart(query)) return;

            if (!query) {
                // The page is opened to type a title. The list of earlier searches waits for a press or a letter.
                if (document.activeElement === document.body) {
                    this.elements.searchInput.focus();
                    this.hideSearchHistory();
                }
            } else if (!this.showFound(left.found)) await this.searchMovies();
        } catch (error) {
            console.error('[SearchInit] Failed to initialize search page:', error);
            this.page.showError(error);
        }
    }

    /** A sign-in this browser keeps is enough to begin: the search goes on while it is being confirmed. */
    async mayStart(query) {
        const isKept = Boolean(await firebaseManager.savedUserId());
        const confirmed = this.requireUser(query);
        if (!isKept) return confirmed;
        confirmed.catch(error => console.warn('[Search] The sign-in was not confirmed:', error));
        return true;
    }

    /** Search works for an account: a guest is asked to sign in, and the page goes on with the typed words. */
    async requireUser(query) {
        this.currentUser = await firebaseManager.getVisitor();
        if (this.currentUser) return true;
        this.stopSearch();
        this.page.showSignIn(query ? 'search.guest_query' : 'search.guest',
            () => this.initializeUI(this.elements.searchInput.value.trim()));
        return false;
    }

    waitForFirebaseManager(timeoutMs = 3000) {
        if (window.firebaseManager) return Promise.resolve(window.firebaseManager);

        return new Promise((resolve, reject) => {
            const startedAt = Date.now();
            const check = () => {
                if (window.firebaseManager) {
                    resolve(window.firebaseManager);
                    return;
                }
                if (Date.now() - startedAt >= timeoutMs) {
                    reject(new Error('Firebase Manager initialization timed out'));
                    return;
                }
                setTimeout(check, 50);
            };
            check();
        });
    }

    initializeFilters() {
        this._filterLocale = i18n.currentLocale;
        const previous = new Map();
        for (const container of [this.elements.genreCheckboxes, this.elements.countryCheckboxes]) {
            container.querySelectorAll('[data-filter-id]').forEach(item =>
                previous.set(item.dataset.filterId, item.dataset.filterState));
        }
        const options = DiscoveryFilters.getOptions(i18n);
        let legendId = null;
        for (const [name, prefix, container, captionKey] of [
            ['genres', 'genre', this.elements.genreCheckboxes, 'search.genres'],
            ['countries', 'country', this.elements.countryCheckboxes, 'search.countries']
        ]) {
            container.replaceChildren(...options[name].map(option => {
                const id = `${prefix}-${option.labelKey.split('.').at(-1)}`;
                const item = this.createCheckboxItem(id, option.value, option.label);
                FilterChoice.setState(item, previous.get(id) || 'neutral');
                return item;
            }));
            FilterChoice.enhanceGroup(container, { label: i18n.get(captionKey), showLegend: legendId === null, legendId, compactLimit: 6 });
            legendId ||= container.querySelector('.filter-choices__legend')?.id || null;
            FilterChoice.enhanceSummary(container);
        }
        this.yearRange = RangeControl.enhance(this.elements.yearFromFilter, this.elements.yearToFilter, {
            fromLabel: `${i18n.get('search.year_range')} ${i18n.get('search.from')}`,
            toLabel: `${i18n.get('search.year_range')} ${i18n.get('search.to')}`
        });
        this.yearRange.syncFromNative();
    }

    createCheckboxItem(id, value, label) {
        const item = FilterChoice.create({ id, value, label, className: 'checkbox-item' });
        item.dataset.filterId = id;
        item.dataset.filterValue = value;
        return item;
    }

    setupIntersectionObserver() {
        this.observer = new IntersectionObserver(entries => {
            this.isNearEnd = entries.at(-1).isIntersecting;
            if (this.isNearEnd) this.loadMoreResults();
        }, { rootMargin: '600px' });
    }

    /** The line under the list: more is on its way, or that was all. */
    showListEnd() {
        this.retryBanner?.remove();
        if (this.hasMore()) {
            this.showTrigger();
            this.hideEndOfResults();
        } else {
            this.hideTrigger();
            this.showEndOfResults();
        }
    }

    showTrigger() {
        const el = this.elements.infiniteScrollTrigger;
        // Watched anew, the end of a list that has grown and is still in view is told of again.
        this.observer.unobserve(el);
        el.style.display = 'flex';
        this.observer.observe(el);
    }

    hideTrigger() {
        this.observer.unobserve(this.elements.infiniteScrollTrigger);
        this.elements.infiniteScrollTrigger.style.display = 'none';
        this.isNearEnd = false;
    }

    showEndOfResults() {
        if (this.elements.searchEndOfResults) {
            this.elements.searchEndOfResults.style.display = 'flex';
        }
    }

    hideEndOfResults() {
        if (this.elements.searchEndOfResults) {
            this.elements.searchEndOfResults.style.display = 'none';
        }
    }

    async performSearch() {
        const query = this.elements.searchInput.value.trim();
        if (!query) {
            Utils.showToast(i18n.get('search.error_query'), 'warning');
            this.elements.searchInput.focus();
            return;
        }

        this.hideSearchHistory();
        this.currentQuery = query;
        try {
            if (!await this.mayStart(query)) {
                window.navigation?.showAuthModal?.('login');
                return;
            }
        } catch (error) {
            this.page.showError(error);
            return;
        }
        void this.searchHistoryService.addToHistory(query);
        this.writeQueryToUrl(query);
        await this.searchMovies();
    }

    /** A search after another one is a step of «Back». */
    writeQueryToUrl(query) {
        const url = new URL(window.location.href);
        const earlier = url.searchParams.get('q');
        if (earlier === query) return;
        url.searchParams.delete('query');
        url.searchParams.set('q', query);
        window.history[earlier ? 'pushState' : 'replaceState']({}, '', url);
    }

    /** Keeps the found list for «Back» from a film: what is on screen, what waits, where the pages stopped. */
    keepFound() {
        const found = JSON.stringify({
            shown: this.shownMovies, pool: this.pool, filters: this.filters, resultsFiltered: this.resultsFiltered,
            total: this.total, apiPage: this.apiPage, isListOver: this.isListOver
        });
        try {
            sessionStorage.setItem(this.foundKey, found);
        } catch {
            // This tab's room is over: earlier searches give way.
            Object.keys(sessionStorage).filter(key => key.startsWith('search_found_')).forEach(key => sessionStorage.removeItem(key));
            try { sessionStorage.setItem(this.foundKey, found); } catch { /* «Back» searches again. */ }
        }
        // The next search may start from the keyboard, with no click or scroll to save this one.
        Utils.savePlace();
    }

    /** @returns {boolean} false: nothing is kept under this key */
    showFound(key) {
        const kept = key && sessionStorage.getItem(key);
        if (!kept) return false;
        const { shown, ...list } = JSON.parse(kept);
        this.startList({ ...list, foundKey: key });
        this.drawNext(shown);
        // The page was left before the rest of these films had come.
        const partial = [...shown, ...this.pool].filter(movie => movie.isPartial);
        if (partial.length) {
            const items = partial.map(movie => ({ id: movie.kinopoiskId, type: movie.isSeries ? 'series' : 'film' }));
            const wholeFilms = firebaseManager.getKinopoiskService().getMoviesByIdsBatch(items, { signal: this.searchController.signal });
            this.completing = this.completeFound(wholeFilms, partial, this.searchGeneration);
        }
        return true;
    }

    isCurrentSearchGeneration(generation) {
        return generation === this.searchGeneration;
    }

    /** What the list on screen still waits for does not matter any more. */
    stopSearch() {
        this.searchGeneration += 1;
        this.searchController?.abort();
        this.retryBanner?.remove();
    }

    /** An empty list in place of the last one; `state`: what is known of it already. */
    startList(state) {
        this.stopSearch();
        this.searchController = new AbortController();
        Object.assign(this, {
            shownMovies: [], pool: [],
            total: 0, // all the API has found; Kinopoisk's own list does not tell
            apiPage: 0, // the last page of the API that was read
            isListOver: true, // no later pages
            completing: null, isLoadingMore: false, readsSinceScroll: 0
        }, state);
    }

    hasMore() {
        return this.pool.length > 0 || !this.isListOver;
    }

    async searchMovies() {
        const query = this.currentQuery;
        const filters = this.getSelectedFilters();
        this.startList({ filters, resultsFiltered: this.countActiveFilters(filters) > 0, foundKey: `search_found_${Date.now()}` });
        const generation = this.searchGeneration;
        const { signal } = this.searchController;
        this.showSearchLoading();

        try {
            if (!window.firebaseManager) await this.waitForFirebaseManager();
            const kinopoiskService = firebaseManager.getKinopoiskService();
            if (!kinopoiskService.isConfigured()) throw new AppError('KINOPOISK_AUTH', { retryable: false });

            // Genres and countries come with the whole films alone.
            const cardsFirst = [filters.genresInclude, filters.genresExclude, filters.countriesInclude, filters.countriesExclude].every(chosen => !chosen.length);
            const answer = await kinopoiskService.searchMovies(query, 1, PAGE_SIZE, { ...filters, signal, cardsFirst });
            if (!this.isCurrentSearchGeneration(generation)) return;

            // Catalogue stubs (cancelled projects, fan shorts) give a viewer nothing to open.
            const useful = kinopoiskService.withoutEmptyRecords(answer.docs, query);
            if (answer.searchSource === 'api-fallback') {
                this.total = answer.total - (answer.docs.length - useful.length);
                this.apiPage = 1;
                this.isListOver = answer.pages <= 1;
            } else {
                this.isListOver = answer.docs.length < WHOLE_LIST_BELOW;
            }
            this.pool = this.applyClientSideFilters(useful, filters);
            if (!this.pool.length) {
                this.displayEmptyResults(useful.length);
                return;
            }
            this.drawNext();
            if (answer.wholeFilms) this.completing = this.completeFound(answer.wholeFilms, answer.docs, generation);
        } catch (error) {
            if (!this.isCurrentSearchGeneration(generation)) return;
            console.error('Search error:', error);
            this.page.showError(error, { context: { operation: 'search', category: 'provider' } });
        } finally {
            if (this.isCurrentSearchGeneration(generation)) this.hideSearchLoading();
        }
    }

    /**
     * The rest of the films drawn from Kinopoisk's short answer has come: their cards get what they
     * lacked, and those waiting for their turn become whole.
     */
    async completeFound(wholeFilms, found, generation) {
        const whole = new Map((await wholeFilms).map(movie => [movie.kinopoiskId, movie]));
        if (!whole.size || !this.isCurrentSearchGeneration(generation)) return;
        for (const movie of found) {
            const shown = Object.fromEntries(SHOWN_FIELDS.filter(name => movie[name]).map(name => [name, movie[name]]));
            Object.assign(movie, whole.get(movie.kinopoiskId), shown, { isPartial: false });
        }
        // A film the API does not know has no page to open; a seeming stub may have turned out a film.
        const known = firebaseManager.getKinopoiskService()
            .withoutEmptyRecords(found.filter(movie => whole.has(movie.kinopoiskId)), this.currentQuery);
        this.pool = this.pool.filter(movie => !found.includes(movie));
        this.pool = [...this.newFilms(this.applyClientSideFilters(known, this.filters)), ...this.pool];
        this.shownMovies.filter(movie => whole.has(movie.kinopoiskId)).forEach(movie => MovieCard.complete(this.cardOf(movie), movie));
        this.renderResultsCount();
        this.keepFound();
        this.showListEnd();
    }

    /** Those of the films that are not in the list yet. */
    newFilms(movies) {
        const listed = new Set([...this.shownMovies, ...this.pool].map(movie => movie.kinopoiskId));
        return movies.filter(movie => !listed.has(movie.kinopoiskId) && listed.add(movie.kinopoiskId));
    }

    /** The next portion of the list: films already found, then the later pages of the API. */
    async loadMoreResults() {
        if (this.isLoadingMore || !this.hasMore()) return;
        if (this.pool.length) {
            this.drawNext();
            return;
        }
        if (this.readsSinceScroll >= READS_PER_SCROLL) return;
        this.readsSinceScroll += 1;
        this.isLoadingMore = true;
        const generation = this.searchGeneration;
        try {
            await this.readPages(generation);
            if (!this.isCurrentSearchGeneration(generation)) return;
            if (this.pool.length) this.drawNext();
            else this.showListEnd();
        } catch (error) {
            if (!this.isCurrentSearchGeneration(generation)) return;
            console.error('Error loading more search results:', error);
            this.hideTrigger();
            this.retryBanner = Utils.retryBanner('errors.more_failed', () => {
                this.readsSinceScroll = 0;
                this.showListEnd();
            });
            this.elements.resultsGrid.after(this.retryBanner);
        } finally {
            if (this.isCurrentSearchGeneration(generation)) this.isLoadingMore = false;
        }
    }

    /** Reads pages of the API until one of them brings a film that is not in the list yet. */
    async readPages(generation) {
        const kinopoiskService = firebaseManager.getKinopoiskService();
        const { signal } = this.searchController;
        for (let read = 0; read < EMPTY_PAGES && !this.pool.length && !this.isListOver; read += 1) {
            const { docs, pages } = await kinopoiskService.searchMovies(this.currentQuery, this.apiPage + 1, PAGE_SIZE,
                { ...this.filters, skipScraper: true, signal });
            if (!this.isCurrentSearchGeneration(generation)) return;
            this.apiPage += 1;
            this.isListOver = !docs.length || this.apiPage >= Math.min(pages, LAST_PAGE);
            const useful = kinopoiskService.withoutEmptyRecords(docs, this.currentQuery, { laterPage: true });
            this.pool = this.newFilms(this.applyClientSideFilters(useful, this.filters));
        }
        if (!this.pool.length) this.isListOver = true;
    }

    /** @param {number} hiddenCount - titles the query found but the filters left out */
    displayEmptyResults(hiddenCount = 0) {
        const title = hiddenCount > 0 ? 'hidden_by_filters_title' : 'no_results_title';
        const text = hiddenCount > 0
            ? i18n.get('search.hidden_by_filters_text').replace('{count}', hiddenCount)
            : i18n.get('search.no_results_text');
        this.elements.resultsGrid.removeAttribute('aria-busy');
        this.elements.resultsGrid.classList.add('single-item');
        this.elements.resultsGrid.innerHTML = `
            <div class="empty-state" data-mascot-empty>
                <div class="empty-state-icon">${window.Icons?.[hiddenCount > 0 ? 'FILTER' : 'SEARCH'] || ''}</div>
                <h3 class="empty-state-title">${i18n.get(`search.${title}`)}</h3>
                <p class="empty-state-text">${text}</p>
                ${hiddenCount > 0 ? `<button type="button" class="btn empty-state-btn">${i18n.get('search.clear_filters_action')}</button>` : ''}
            </div>
        `;
        this.elements.resultsGrid.querySelector('.empty-state-btn')?.addEventListener('click', () => this.clearFilters());
        // The filters hid everything: the count above says 0. Nothing found at all has no count.
        this.elements.resultsHeader.style.display = hiddenCount > 0 ? 'block' : 'none';
        if (hiddenCount > 0) this.renderResultsCount();
        this.hideTrigger();
        this.hideEndOfResults();
    }

    /** Draws the next films of the list under those on screen. */
    drawNext(movies = this.pool.splice(0, CHUNK_SIZE)) {
        const { resultsGrid, resultsHeader } = this.elements;
        const isFirst = !this.shownMovies.length;
        if (isFirst) {
            this.hideSearchLoading();
            resultsGrid.classList.remove('single-item');
            resultsGrid.replaceChildren();
        }
        resultsGrid.append(...movies.map((movie, index) => {
            movie.name = Utils.cleanTitle(movie.name);
            return MovieCard.create({ movie }, { variant: 'search', ratingBadges: 'single', lazyPoster: !isFirst || index >= 8 });
        }));
        this.shownMovies.push(...movies);
        resultsHeader.style.display = 'block';
        this.renderResultsCount();
        this.keepFound();
        this.showListEnd();
    }

    cardOf(movie) {
        return this.elements.resultsGrid.querySelector(`.movie-card-component[data-movie-id="${movie.kinopoiskId}"]`);
    }

    toggleFilters() {
        const isVisible = this.elements.filters.style.display !== 'none';
        this.elements.filters.style.display = isVisible ? 'none' : 'grid';
        this.elements.toggleFiltersBtn.setAttribute('aria-expanded', String(!isVisible));
        this.elements.toggleFiltersBtn.setAttribute('aria-controls', 'filters');
        const label = this.elements.toggleFiltersBtn.querySelector('[data-i18n="search.filters_btn"]');
        if (label) label.textContent = i18n.get('search.filters_btn');
    }

    clearFilters() {
        this.elements.yearFromFilter.value = '';
        this.elements.yearToFilter.value = '';
        this.yearRange?.syncFromNative();
        for (const container of [this.elements.genreCheckboxes, this.elements.countryCheckboxes]) {
            container.querySelectorAll('.checkbox-item').forEach(item => FilterChoice.setState(item, 'neutral'));
        }
        // Persist open bounds as empty values.
        this.saveFilterState();
        this.updateFiltersCount();
        // Results on screen were cut by the filters just cleared.
        if (this.resultsFiltered || this.elements.resultsGrid?.querySelector('.empty-state-btn')) this.searchAgain();
    }

    applyFilters() {
        this.saveFilterState();
        // Without a title there is nothing to search yet: the filters wait for one.
        if (!this.elements.searchInput.value.trim()) this.elements.searchInput.focus();
        else this.performSearch();
    }

    /** Repeats the query on screen, unless another title is being typed. */
    searchAgain() {
        if (this.currentQuery && this.elements.searchInput.value.trim() === this.currentQuery) this.performSearch();
    }

    /** The year range counts once, every included or excluded choice separately. */
    countActiveFilters(filters = this.getSelectedFilters()) {
        return (filters.yearFrom || filters.yearTo ? 1 : 0)
            + [filters.genresInclude, filters.genresExclude, filters.countriesInclude, filters.countriesExclude]
                .reduce((total, values) => total + (values?.length || 0), 0);
    }

    updateFiltersCount() {
        const badge = this.elements.filtersCount;
        if (!badge) return;
        const count = this.countActiveFilters();
        badge.hidden = count === 0;
        badge.textContent = String(count);
        if (count) this.elements.toggleFiltersBtn.setAttribute('aria-label', i18n.get('search.filters_active').replace('{count}', count));
        else this.elements.toggleFiltersBtn.removeAttribute('aria-label');
    }

    renderResultsCount() {
        const listed = this.shownMovies.length + this.pool.length;
        const [before, after = ''] = i18n.get(this.resultsFiltered ? 'search.found_filtered' : 'search.found_count').split('{count}');
        const count = document.createElement('b');
        count.textContent = String(this.resultsFiltered ? listed : Math.max(listed, this.total));
        const { resultsInfo } = this.elements;
        // Read out by screen readers when it changes.
        if (resultsInfo.textContent !== `${before}${count.textContent}${after}`) resultsInfo.replaceChildren(before, count, after);
    }

    getSelectedFilters() {
        this.yearRange?.syncFromNative();
        const filters = {
            yearFrom: this.elements.yearFromFilter.value ? parseInt(this.elements.yearFromFilter.value) : null,
            yearTo: this.elements.yearToFilter.value ? parseInt(this.elements.yearToFilter.value) : null,
            genresInclude: [],
            genresExclude: [],
            countriesInclude: [],
            countriesExclude: []
        };
        
        // Get genre filters by state
        this.elements.genreCheckboxes.querySelectorAll('.checkbox-item').forEach(item => {
            const state = item.getAttribute('data-filter-state');
            const value = item.getAttribute('data-filter-value');
            
            if (state === 'include') {
                filters.genresInclude.push(value);
            } else if (state === 'exclude') {
                filters.genresExclude.push(value);
            }
        });

        // Get country filters by state
        this.elements.countryCheckboxes.querySelectorAll('.checkbox-item').forEach(item => {
            const state = item.getAttribute('data-filter-state');
            const value = item.getAttribute('data-filter-value');
            
            if (state === 'include') {
                filters.countriesInclude.push(value);
            } else if (state === 'exclude') {
                filters.countriesExclude.push(value);
            }
        });
        
        return filters;
    }

    /**
     * Apply client-side filtering to movie results
     * Used for filters not supported by the API or for additional filtering
     */
    applyClientSideFilters(movies, filters) {
        if (!movies || movies.length === 0) return movies;
        
        return movies.filter(movie => {
            // Year range filter
            if (filters.yearFrom && movie.year < filters.yearFrom) return false;
            if (filters.yearTo && movie.year > filters.yearTo) return false;
            
            // Genre include filter (movie must have at least one of these genres)
            if (filters.genresInclude && filters.genresInclude.length > 0) {
                const movieGenres = typeof Utils !== 'undefined' && Utils.normalizeGenres ? Utils.normalizeGenres(movie.genres) : (movie.genres || []);
                const hasIncludedGenre = filters.genresInclude.some(genre =>
                    movieGenres.some(mg => (typeof mg === 'string' ? mg.toLowerCase() : '') === genre.toLowerCase())
                );
                if (!hasIncludedGenre) return false;
            }
            
            // Genre exclude filter (movie must not have any of these genres)
            if (filters.genresExclude && filters.genresExclude.length > 0) {
                const movieGenres = typeof Utils !== 'undefined' && Utils.normalizeGenres ? Utils.normalizeGenres(movie.genres) : (movie.genres || []);
                const hasExcludedGenre = filters.genresExclude.some(genre =>
                    movieGenres.some(mg => (typeof mg === 'string' ? mg.toLowerCase() : '') === genre.toLowerCase())
                );
                if (hasExcludedGenre) return false;
            }
            
            // Country include filter (movie must be from at least one of these countries)
            if (filters.countriesInclude && filters.countriesInclude.length > 0) {
                const movieCountries = typeof Utils !== 'undefined' && Utils.normalizeCountries ? Utils.normalizeCountries(movie.countries) : (movie.countries || []);
                const hasIncludedCountry = filters.countriesInclude.some(country =>
                    movieCountries.some(mc => (typeof mc === 'string' ? mc.toLowerCase() : '') === country.toLowerCase())
                );
                if (!hasIncludedCountry) return false;
            }
            
            // Country exclude filter (movie must not be from any of these countries)
            if (filters.countriesExclude && filters.countriesExclude.length > 0) {
                const movieCountries = typeof Utils !== 'undefined' && Utils.normalizeCountries ? Utils.normalizeCountries(movie.countries) : (movie.countries || []);
                const hasExcludedCountry = filters.countriesExclude.some(country =>
                    movieCountries.some(mc => (typeof mc === 'string' ? mc.toLowerCase() : '') === country.toLowerCase())
                );
                if (hasExcludedCountry) return false;
            }
            
            return true;
        });
    }

    /**
     * Save current filter state to localStorage
     */
    saveFilterState() {
        const filterState = {
            openYears: true,
            yearFrom: this.elements.yearFromFilter.value,
            yearTo: this.elements.yearToFilter.value,
            genres: [],
            countries: []
        };

        // Save genre filter states
        this.elements.genreCheckboxes.querySelectorAll('.checkbox-item').forEach(item => {
            const state = item.getAttribute('data-filter-state');
            if (state !== 'neutral') {
                filterState.genres.push({
                    id: item.getAttribute('data-filter-id'),
                    value: item.getAttribute('data-filter-value'),
                    state: state
                });
            }
        });

        // Save country filter states
        this.elements.countryCheckboxes.querySelectorAll('.checkbox-item').forEach(item => {
            const state = item.getAttribute('data-filter-state');
            if (state !== 'neutral') {
                filterState.countries.push({
                    id: item.getAttribute('data-filter-id'),
                    value: item.getAttribute('data-filter-value'),
                    state: state
                });
            }
        });

        localStorage.setItem('movieSearchFilters', JSON.stringify(filterState));
    }

    /**
     * Load filter state from localStorage
     */
    loadFilterState() {
        try {
            const savedState = localStorage.getItem('movieSearchFilters');
            if (!savedState) return;
            const filterState = JSON.parse(savedState);
            if (!filterState || typeof filterState !== 'object' || Array.isArray(filterState)) return;
            // The upper year used to fill itself in with the current one and was saved as a choice.
            if (!filterState.openYears && !filterState.yearFrom && Number(filterState.yearTo) === new Date().getFullYear()) filterState.yearTo = '';
            for (const [key, input] of [['yearFrom', this.elements.yearFromFilter], ['yearTo', this.elements.yearToFilter]]) {
                if (Object.hasOwn(filterState, key)) input.value = filterState[key] ?? '';
            }
            this.yearRange?.syncFromNative();
            for (const [key, container] of [['genres', this.elements.genreCheckboxes], ['countries', this.elements.countryCheckboxes]]) {
                for (const saved of Array.isArray(filterState[key]) ? filterState[key] : []) {
                    // Stable IDs migrate older localized values without altering provider data.
                    const item = Array.from(container.querySelectorAll('.checkbox-item'))
                        .find(choice => choice.dataset.filterId === saved?.id);
                    if (item) FilterChoice.setState(item, saved.state);
                }
            }
        } catch (error) {
            console.error('Error loading filter state:', error);
        }
    }

    showSearchLoading() {
        const { resultsGrid, resultsHeader, resultsInfo } = this.elements;
        this.page.showContent();
        // The heading and the line of the count keep their place: the cards stay where the waiting ones stood.
        resultsHeader.style.display = 'block';
        resultsInfo.textContent = '\u00a0';
        this.hideTrigger();
        this.hideEndOfResults();
        resultsGrid.classList.remove('single-item');
        if (!resultsGrid.hasAttribute('aria-busy')) resultsGrid.innerHTML = MovieCard.skeletons(i18n.get('search.loading'));
        resultsGrid.setAttribute('aria-busy', 'true');
    }

    /** Takes the waiting cards away, unless something stands in their place already. */
    hideSearchLoading() {
        const { resultsGrid } = this.elements;
        if (!resultsGrid.hasAttribute('aria-busy')) return;
        resultsGrid.removeAttribute('aria-busy');
        resultsGrid.replaceChildren();
        this.elements.resultsHeader.style.display = 'none';
    }

    /** The page before anything is asked: the invitation its markup came with. */
    showStart() {
        const { resultsGrid } = this.elements;
        void this.showEarlierSearches();
        if (this.startState.isConnected && resultsGrid.style.display !== 'none') return;
        this.hideSearchLoading();
        this.hideTrigger();
        this.hideEndOfResults();
        resultsGrid.classList.add('single-item');
        resultsGrid.replaceChildren(this.startState);
        i18n.translatePage(resultsGrid);
        this.page.showContent();
    }

    /** The last searches, one press away in the invitation. */
    async showEarlierSearches() {
        const history = (await this.searchHistoryService.getHistory()).slice(0, 5);
        this.elements.searchEarlier.innerHTML = history.map(({ query }) =>
            `<button type="button" class="chip">${window.Icons?.CLOCK || ''}<span>${this.escapeHtml(query)}</span></button>`).join('');
        this.elements.searchEarlier.hidden = !history.length;
    }

    /**
     * The searches made before, in a list under the field: all of them when the field is pressed or
     * gets the focus, the fitting ones while a title is typed. Without any the list stays closed.
     * @param {string} [words] - the list keeps its own when they are left out
     */
    async showSearchHistory(words = this.historyWords) {
        this.historyWords = words;
        const history = await this.searchHistoryService.getHistory();
        // The focus may have moved on while the list was read.
        if (words !== this.historyWords || !this.elements.searchInputWrapper.contains(document.activeElement)) return;
        const typed = words.trim().toLowerCase();
        const fitting = history.filter(item => item.query.toLowerCase().includes(typed));
        this.renderSearchHistory(fitting);
        this.elements.searchHistoryDropdown.hidden = !fitting.length;
    }

    hideSearchHistory() {
        this.historyWords = null;
        if (this.elements.searchHistoryDropdown) this.elements.searchHistoryDropdown.hidden = true;
    }

    renderSearchHistory(history) {
        this.elements.searchHistoryList.innerHTML = history.map(item => `
            <div class="search-history__item" data-item-id="${this.escapeHtml(item.id)}">
                <button type="button" class="menu-item search-history__query">
                    ${window.Icons?.CLOCK || ''}
                    <span>
                        <b>${this.escapeHtml(item.query)}</b>
                        <small>${this.escapeHtml(i18n.formatRelativeTime(item.timestamp))}</small>
                    </span>
                </button>
                <button type="button" class="icon-btn icon-btn--sm search-history__remove" title="${this.escapeHtml(i18n.get('search.remove_from_history'))}">
                    ${window.Icons?.CLOSE || '×'}
                </button>
            </div>
        `).join('');
    }

    async selectHistoryItem(query) {
        this.elements.searchInput.value = query;
        await this.performSearch();
    }

    async removeHistoryItem(row) {
        const place = [...row.parentNode.children].indexOf(row);
        const removed = await this.searchHistoryService.removeFromHistory(row.dataset.itemId);
        await this.forgetSearches(removed, i18n.get('search.history_removed').replace('{query}', row.querySelector('b').textContent));
        // The removed row had the focus: the next one takes it.
        const { children } = this.elements.searchHistoryList;
        (children[Math.min(place, children.length - 1)]?.querySelector('.search-history__remove') || this.elements.searchInput).focus();
    }

    async clearSearchHistory() {
        await this.forgetSearches(await this.searchHistoryService.clearHistory(), i18n.get('search.history_cleared'));
        this.elements.searchInput.focus();
    }

    /** Shows the list without the removed searches; the toast puts them back. */
    async forgetSearches(removed, message) {
        await Promise.all([this.showSearchHistory(), this.showEarlierSearches()]);
        if (!removed.length) return;
        this.historyToast?.dismiss();
        this.historyToast = Utils.showToast(message, 'info', 3000, {
            actionLabel: i18n.get('confirm_dialog.undo'),
            onAction: async () => {
                await this.searchHistoryService.restore(removed);
                await Promise.all([this.showSearchHistory(), this.showEarlierSearches()]);
                this.elements.searchInput.focus();
            }
        });
    }

    escapeHtml(text) {
        // Quote-safe: the result also goes into attribute values.
        return Utils.escapeHtml(text);
    }
}

// Initialize search manager when DOM is loaded
document.addEventListener('DOMContentLoaded', () => new SearchManager());
