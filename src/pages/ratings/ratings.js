import { i18n } from '../../shared/i18n/I18n.js';
import { getTimestamp } from '../../shared/utils/dateUtils.js';
import { buildProviderRatingCache, mergeProviderRatingsIntoMovies } from '../../shared/utils/providerRatings.js';
import { nextPicture } from '../../shared/utils/repaint.js';
import { titleMatcher } from '../../shared/utils/titleSearch.js';
import { getRatingTheme } from '../../shared/config/franchiseRatingThemes.js';
import { getRatingIconMarkup } from '../../shared/components/RatingIcons.js';

const REMOVE_ICON = globalThis.Icons?.CLOSE || '×';

/**
 * Ratings Page Manager
 * Handles the Rated page functionality
 */
class RatingsPageManager {
    static CACHE_KEY_PREFIX = 'ratings_cache_';
    static LEFT_LIST_KEY = 'ratings_left';
    static PROVIDER_RATINGS_CONCURRENCY = 6;
    /** The next films are asked for, or drawn, this far ahead of the scroll. */
    static LOAD_AHEAD_PX = 1200;
    /** Cards are drawn this many at a time, as many as fill a window: the more of them, the later a press is answered. */
    static SHOWN_STEP = 15;

    constructor() {
        this.filters = {
            search: '',
            genre: '',
            year: '',
            avgRatingFrom: 1.0,
            avgRatingTo: 10.0,
            user: '',
            myRating: '',
            sort: 'date-desc'
        };
        this.movies = [];
        this.filteredMovies = [];
        this.currentUser = null;
        this.isLoading = false;
        this.currentRequestId = 0;
        this.lastMovieDoc = null;
        this.allUsers = []; // Store all users who have rated movies
        this.userProfilesMap = new Map(); // Store user profiles for display name formatting
        this.fetchedProfileIds = new Set(); // Profile IDs already fetched from Firestore this session
        this.renderedMoviesState = new Map(); // Store rendered movie signatures for diffing
        // Live updates (newest rated movies listener + revalidation on return)
        this.liveUnsubscribe = null;
        this.liveSeenTimestamps = null; // movieId -> lastRatingUpdatedAt ms; null until the baseline snapshot
        this.liveBaselineMinTs = 0;
        this.pendingLiveMovies = new Map(); // movieId -> movie document awaiting display
        this.recentLocalEdits = new Map(); // movieId -> ms of a rating saved from this page
        this.applyingLive = false;
        this.lastRevalidateAt = 0;
        this.cacheSnapshot = null; // { timestamp, ids } of the cached first screen
        this.loadedQuery = null; // what the server was asked for; null before the first load
        this.isOutdated = false; // the cards on the screen are in the order chosen before
        this.allFilms = { total: 0, years: [], genres: [] }; // the loaded films are a part of all rated ones
        this.BATCH_SIZE = 12;
        // A filter passes over most of the films, a sort of the page's own needs every one: larger parts.
        this.FILTER_BATCH_SIZE = 100;
        this.WHOLE_BATCH_SIZE = 500;
        this.everyRating = null; // read once for all the large parts of a list
        this._moviesLoadTriggered = false;
        // «Back» from a film: the films that were loaded, kept by this tab and then in one read, and as many cards as were drawn.
        const left = Utils.keepPlace(() => ({ count: this.movies.length, shown: this.shownCount }));
        window.addEventListener('pagehide', () => this.keepLeftList());
        this.firstBatchSize = Math.max(this.BATCH_SIZE, left.count || 0);
        this.shownCount = Math.max(RatingsPageManager.SHOWN_STEP, left.shown || 0);
        this.init();
    }

    /** Localized ratings page text (`ratings.*`) with `{name}` placeholders filled in. */
    text(key, params = {}) {
        return Object.entries(params).reduce(
            (result, [name, value]) => result.split(`{${name}}`).join(String(value)),
            i18n.get(`ratings.${key}`)
        );
    }

    isUserInfoLoading(movieData) {
        const id = String(movieData?.userId || movieData?.uid || '').trim();
        return !this.userProfilesMap.has(id) && !this.fetchedProfileIds.has(id);
    }

    buildRenderSignature(movieData) {
        if (!movieData) return '';
        const signatureObj = {
            rating: movieData.rating,
            comment: Utils.normalizeRatingComment(movieData.comment),
            averageRating: movieData.averageRating,
            ratingsCount: movieData.ratingsCount,
            movieName: movieData.movie?.name,
            moviePosterUrl: movieData.movie?.posterUrl,
            movieYear: movieData.movie?.year,
            movieGenres: JSON.stringify(movieData.movie?.genres),
            movieDescription: movieData.movie?.description,
            movieKpRating: movieData.movie?.kpRating,
            movieImdbRating: movieData.movie?.imdbRating,
            userDisplayName: this.getDisplayNameForUser(movieData.userId || movieData.uid, movieData.userDisplayName, movieData.userName, movieData.userEmail),
            userPhoto: this.getUserPhoto(movieData.userId || movieData.uid, movieData.userPhoto),
            // Must match createMovieCard's userInfoLoading, or a profile that arrives with
            // the same name/photo as the fallback would leave the skeleton in place.
            userInfoLoading: this.isUserInfoLoading(movieData),
            hasReview: Boolean(movieData.hasReview),
            isRatedByMe: this.getMyRating(movieData).rating > 0,
            allRaters: JSON.stringify(
                (movieData.allRaters || []).map(r => ({
                    userId: r.userId || r.uid,
                    rating: r.rating,
                    createdAt: getTimestamp(r.createdAt),
                    comment: Utils.normalizeRatingComment(r.comment),
                    userDisplayName: this.getDisplayNameForUser(r.userId || r.uid, r.userDisplayName, r.userName, r.userEmail),
                    userPhoto: this.getUserPhoto(r.userId || r.uid, r.userPhoto)
                }))
            )
        };
        return JSON.stringify(signatureObj);
    }

    async init() {
        // Legacy ?collection= links open that collection in Bookmarks; leave before any work
        const collectionId = new URLSearchParams(window.location.search).get('collection');
        if (collectionId) {
            window.location.replace(chrome.runtime.getURL(`src/pages/bookmarks/bookmarks.html?filter=collection:${encodeURIComponent(collectionId)}`));
            return;
        }

        this.initializeElements();
        this.setupGridEventListeners();

        await i18n.init();
        i18n.translatePage();
        document.documentElement.lang = i18n.currentLocale;
        document.title = this.text('page_title');

        // Restore saved filters before the cached render: applyFilters() persists the
        // current filters, so rendering first used to overwrite them with defaults.
        this.initializeCustomDropdowns();
        this.loadFiltersFromStorage();
        this.loadFiltersCollapseState();
        this.setupViewToggle();

        // Load cached ratings immediately
        await this.loadCachedRatings();

        this.setupEventListeners();

        void this.setupFirebase();

        // Spoiler reveal logic
        Utils.bindSpoilerReveal(document);

        // Single controlled initial load
        this.ensureInitialLoad('init: end of initialization');
    }


    initializeElements() {
        this.elements = {
            // Filters
            movieSearchInput: document.getElementById('movieSearchInput'),
            genreFilter: document.getElementById('genreFilter'),
            yearFilter: document.getElementById('yearFilter'),
            avgRatingFrom: document.getElementById('avgRatingFrom'),
            avgRatingTo: document.getElementById('avgRatingTo'),
            avgRatingMinDisplay: document.getElementById('avgRatingMinDisplay'),
            avgRatingMaxDisplay: document.getElementById('avgRatingMaxDisplay'),
            avgRatingRange: document.getElementById('avgRatingRange'),
            userFilter: document.getElementById('userFilter'),
            myRatingFilter: document.getElementById('myRatingFilter'),
            sortFilter: document.getElementById('sortFilter'),
            clearFiltersBtn: document.getElementById('clearFiltersBtn'),
            
            // Content areas
            loadingSection: document.getElementById('loadingSection'),
            moviesGrid: document.getElementById('moviesGrid'),
            emptyState: document.getElementById('emptyState'),
            emptyStateSearchBtn: document.getElementById('emptyStateSearchBtn'),
            livePill: document.getElementById('ratingsLivePill'),
            livePillText: document.getElementById('ratingsLivePillText'),
            moreLoader: document.getElementById('moreLoader'),
            
            // Results info
            resultsCount: document.getElementById('resultsCount'),

            // Active Filters
            activeFiltersContainer: document.getElementById('activeFiltersContainer'),
            activeFiltersList: document.getElementById('activeFiltersList'),
            
            // Toggle Filters
            toggleFiltersBtn: document.getElementById('toggleFiltersBtn'),
            filtersSection: document.querySelector('.filters-section')
        };

        // UI State Manager
        this.page = Utils.createPageStateManager({
            loader: this.elements.loadingSection,
            contentContainer: this.elements.moviesGrid,
            extras: [this.elements.filtersSection, document.getElementById('resultsInfo')],
            onRetry: () => this.loadMovies('userAction')
        });
    }

    /** Native filter selects are enhanced by the shared SortControl component. */
    initializeCustomDropdowns() {
        this.dropdowns = {};
        for (const id of ['genreFilter', 'yearFilter', 'userFilter', 'myRatingFilter', 'sortFilter']) {
            this.dropdowns[id] = window.SortControl?.enhance(this.elements[id]);
        }
        this.sortControl = this.dropdowns.sortFilter;
        this.sortLocaleUnsubscribe?.();
        this.sortLocaleUnsubscribe = i18n.onLocaleChange?.(() => this.updateSortFilterUIState());
    }

    closeAllDropdowns() {
        Object.values(this.dropdowns || {}).forEach(control => control?.close());
    }

    updateDropdownValue(dropdownId, value) {
        const control = this.dropdowns?.[dropdownId] || (dropdownId === 'sortFilter' ? this.sortControl : null);
        if (control?.setValue) control.setValue(value);
        else if (this.elements[dropdownId]) this.elements[dropdownId].value = value;
    }

    setDropdownOptions(dropdownId, selectElement, allLabel, items) {
        const control = this.dropdowns?.[dropdownId];
        const options = [{ value: '', label: allLabel }, ...items];
        const optionsKey = JSON.stringify(options.map(item => [item.value, item.label]));
        if (control?.optionsKey === optionsKey) return false;
        if (control) control.optionsKey = optionsKey;
        if (control?.setOptions) control.setOptions(options);
        else if (selectElement) {
            selectElement.innerHTML = '';
            for (const item of options) {
                const option = document.createElement('option');
                option.value = item.value;
                option.textContent = item.label;
                selectElement.appendChild(option);
            }
        }
        return true;
    }

    setupEventListeners() {
        // Filters
        this.elements.movieSearchInput?.addEventListener('input', (e) => {
            this.filters.search = e.target.value;
            this.debounceFilter();
        });
        
        const selects = { genreFilter: 'genre', yearFilter: 'year', userFilter: 'user', myRatingFilter: 'myRating', sortFilter: 'sort' };
        for (const [id, filter] of Object.entries(selects)) {
            this.elements[id]?.addEventListener('change', (e) => {
                this.filters[filter] = e.target.value;
                this.applyChoice();
            });
        }

        // Rating Range Slider
        if (this.elements.avgRatingFrom && this.elements.avgRatingTo) {
            this.initDoubleSlider(
                this.elements.avgRatingFrom,
                this.elements.avgRatingTo,
                this.elements.avgRatingMinDisplay,
                this.elements.avgRatingMaxDisplay,
                this.elements.avgRatingRange,
                (min, max) => {
                    this.filters.avgRatingFrom = parseFloat(min);
                    this.filters.avgRatingTo = parseFloat(max);
                    this.applyChoice();
                }
            );
        }

        // `click` (not mousedown) so every control also works from the keyboard
        this.elements.clearFiltersBtn?.addEventListener('click', () => this.clearFilters());
        
        // Active Filter Tags Click (Event Delegation)
        this.elements.activeFiltersList?.addEventListener('click', (e) => {
            const removeBtn = e.target.closest('.chip__remove');
            if (!removeBtn) return;
            this.removeFilter(removeBtn.dataset.filterType);
            (this.elements.activeFiltersList.querySelector('.chip__remove') || this.elements.clearFiltersBtn)?.focus({ preventScroll: true });
        });
        
        // Toggle Filters
        this.elements.toggleFiltersBtn?.addEventListener('click', () => this.toggleFilters());
        
        // Empty state: open Search (inline handlers are blocked by the extension CSP)
        this.elements.emptyStateSearchBtn?.addEventListener('click', () => {
            window.location.href = chrome.runtime.getURL('src/pages/search/search.html');
        });

        // Live updates: show queued new ratings, refresh when the user comes back
        this.elements.livePill?.addEventListener('click', () => this.applyPendingLiveMovies({ reveal: true }));
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) this.onPageReturn();
        });
        window.addEventListener('pageshow', (e) => {
            // Restored from the back/forward cache: the page state may be minutes old
            if (e.persisted) this.onPageReturn({ force: true });
        });
        // Scrolling back to the top shows queued new ratings without a click
        let scrollFrame = 0;
        window.addEventListener('scroll', () => {
            if (this.pendingLiveMovies.size === 0 || scrollFrame) return;
            scrollFrame = requestAnimationFrame(() => {
                scrollFrame = 0;
                if (this.isNearTop()) this.processPendingLiveMovies();
            });
        }, { passive: true });
        window.addEventListener('pagehide', () => this.stopLiveUpdates());
    }

    /** The list belongs to a signed-in user; a guest is asked to sign in, and the page goes on after that. */
    async setupFirebase() {
        window.addEventListener('authStateChanged', event => this.setVisitor(event.detail.user));
        try {
            this.setVisitor(await firebaseManager.getVisitor());
        } catch (error) {
            this.showLoadFailure(error);
        }
    }

    setVisitor(user) {
        const previousUid = this.currentUser?.uid;
        this.currentUser = user;
        if (previousUid && previousUid !== user?.uid) {
            // Another account or none: the list with the previous one's ratings is dropped with its requests.
            this._moviesLoadTriggered = false;
            this.isLoading = false;
            ++this.currentRequestId;
            this.loadedQuery = null;
            this.isOutdated = false;
            this.movies = [];
            this.filteredMovies = [];
            this.allUsers = [];
            this.renderedMoviesState.clear();
            this.userProfilesMap.clear();
            this.fetchedProfileIds.clear();
            this.stopLiveUpdates();
            this.cacheSnapshot = null;
            this.retryBanner?.remove();
        }
        if (!user) {
            this.hideEmptyState();
            this.page.showSignIn('ratings.guest');
            return;
        }
        const loadAlreadyStarted = this._moviesLoadTriggered;
        this.ensureInitialLoad('setVisitor');
        // A load started from the cached mock user may have run before
        // auth was restored, when `users` profiles could not be read.
        if (loadAlreadyStarted) this.refreshMissingProfiles();
    }

    /** The films that are here stay, as the present choice shows them: only a page without any is replaced by the error. */
    showLoadFailure(error) {
        this.isLoading = false;
        this.isOutdated = false;
        if (this.movies.length === 0) {
            this.page.showError(error);
            return;
        }
        this.retryBanner?.remove();
        this.retryBanner = Utils.retryBanner('errors.refresh_failed', () => this.loadMovies('userAction'), 'warning');
        this.elements.moviesGrid.before(this.retryBanner);
        this.applyFilters();
    }

    ensureInitialLoad(callerContext = 'unspecified') {
        if (this._moviesLoadTriggered) {
            return;
        }
        if (!this.currentUser) {
            return;
        }
        this._moviesLoadTriggered = true;
        this.loadMovies(callerContext);
        this.learnAllFilms();
    }

    /** The number, the years and the genres of all rated films: the filters offer more than the loaded ones have. */
    learnAllFilms() {
        const learn = known => {
            Object.assign(this.allFilms, known);
            this.populateYearFilter();
            this.populateGenreFilter();
            this.updateResultsInfo();
        };
        firebaseManager.getMovieCacheService().getRatedScan()
            .then(({ years, genres }) => learn({ years, genres }))
            .catch(error => console.warn('RatingsPage: The years and genres of all films are not known:', error));
        firebaseManager.countDocuments('movies', { field: 'hasCommunityRating', value: true })
            .then(total => total && learn({ total }));
    }

    async loadCachedRatings() {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

            const [{ user }, scan] = await Promise.all([
                chrome.storage.local.get(['user']),
                window.MovieCacheService?.keptRatedScan()
            ]);
            const userId = user?.uid;
            
            if (!userId) return;
            if (scan) this.allFilms = { total: scan.total, years: scan.years, genres: scan.genres };

            const cacheKey = `${RatingsPageManager.CACHE_KEY_PREFIX}${userId}`;
            const cache = this.readLeftList(userId) || (await chrome.storage.local.get([cacheKey]))[cacheKey];
            
            if (cache && cache.ratings) {
                
                // Restore rater profiles so cached cards render names/avatars instead of skeletons
                this.restoreCachedProfiles(cache.profiles);
                this.currentUser = { uid: userId }; // Temporary mock for current user
                this.allUsers = cache.users || [];
                this.extractAndPopulateUsers(cache.ratings);
                // Lets the first network load mark films rated since this cache was saved
                this.cacheSnapshot = {
                    timestamp: Number(cache.timestamp) || 0,
                    ids: new Set(cache.ratings.map(item => String(item.movieId || item.movie?.kinopoiskId)))
                };

                // The copy holds the first page, on «Back» all that was loaded; pagination starts
                // with the server load in loadMovies(), so no infinite scroll is set up here.
                const enrichedStart = this.enrichFromLocalStorage(cache.ratings.slice(0, this.firstBatchSize));
                if (enrichedStart.length > 0) {
                    this.movies = await this.mergeProviderRatingsForPage(enrichedStart);

                    this.populateYearFilter();
                    this.populateGenreFilter();
                    this.applyFilters();
                }
            }
        } catch (error) {
            console.error('RatingsPage: Error loading cache:', error);
        }
    }
    
    enrichFromLocalStorage(ratings) {
        return ratings.map(rating => {
            let movieData = null;
            try {
                const localKey = `kp_movie_${rating.movieId}`;
                const localData = localStorage.getItem(localKey);
                if (localData) {
                    movieData = JSON.parse(localData);
                }
            } catch {
                // Ignore local storage parse error
            }

            const cachedMovie = rating.movie && typeof rating.movie === 'object' ? rating.movie : null;
            const fallbackMovie = {
                ...(cachedMovie || {}),
                kinopoiskId: cachedMovie?.kinopoiskId || rating.movieId,
                name: cachedMovie?.name || 'Loading...',
                year: cachedMovie?.year || '',
                genres: cachedMovie?.genres || [],
                description: cachedMovie?.description || '',
                posterUrl: cachedMovie?.posterUrl || ''
            };

            const preferredMovie = movieData || cachedMovie || fallbackMovie;
            const metadataMerger = typeof window !== 'undefined'
                ? window.MovieCacheService?.mergeMovieMetadata
                : null;
            const hydratedMovie = metadataMerger
                ? metadataMerger(preferredMovie, movieData ? (cachedMovie || fallbackMovie) : fallbackMovie)
                : { ...fallbackMovie, ...(movieData || {}) };
            
            return {
                ...rating,
                movie: hydratedMovie,
                averageRating: rating.averageRating || 0, // Fallback
                ratingsCount: rating.ratingsCount || 0
            };
        });
    }

    async loadSharedProviderRatings() {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return {};
            const stored = await chrome.storage.local.get('movie_card_ratings_v4');
            return stored?.movie_card_ratings_v4 || {};
        } catch (error) {
            console.warn('[RatingsPage] Failed to load shared provider ratings:', error);
            return {};
        }
    }

    /** Kinopoisk and IMDb scores known in this browser; renderMovies() has the rest looked up. */
    async mergeProviderRatingsForPage(items) {
        const previousRatings = buildProviderRatingCache(this.movies);
        const withPreviousRatings = mergeProviderRatingsIntoMovies(items, previousRatings);
        const sharedRatings = await this.loadSharedProviderRatings();
        const merged = mergeProviderRatingsIntoMovies(withPreviousRatings, sharedRatings);
        return mergeProviderRatingsIntoMovies(merged, this.foundProviderRatings || {});
    }

    /** Puts a found rating on the page, however far the film's batch has got. */
    publishProviderRatings(kinopoiskId, record) {
        this.foundProviderRatings ||= {};
        this.foundProviderRatings[`kp:${kinopoiskId}`] = { ...record, expiresAt: Number.MAX_SAFE_INTEGER };
        if (!(this.movies || []).some(item => Number(item?.movie?.kinopoiskId || item?.movieId) === Number(kinopoiskId))) return;
        clearTimeout(this.providerRatingsRenderTimer);
        this.providerRatingsRenderTimer = setTimeout(() => this.applyFilters(), 40);
    }

    /**
     * Loads KP/IMDb ratings the shared cache lacks for the drawn films, through
     * the same path Movie Details uses (Kinopoisk GraphQL, hidden page fallback),
     * persists them to the shared card cache and patches the cards.
     */
    async backfillProviderRatings(items) {
        const kinopoiskService = typeof firebaseManager !== 'undefined' ? firebaseManager?.getKinopoiskService?.() : null;
        if (!kinopoiskService?.scrapeMoviePageRatingsOffscreen || typeof ProviderRatingsBackfill !== 'function') return;
        this.providerBackfillSeen ||= new Set();
        const entries = items.map(item => {
            const movie = item?.movie || item;
            return {
                kinopoiskId: movie?.kinopoiskId || item?.movieId || item?.id,
                kpRating: movie?.kpRating ?? movie?.rating?.kp,
                imdbRating: movie?.imdbRating ?? movie?.rating?.imdb,
                mediaType: movie?.type || movie?.mediaType || null
            };
        });
        // Every repaint passes here: the shared cache is read only for films not looked at yet.
        if (ProviderRatingsBackfill.select(entries, {}, this.providerBackfillSeen).length === 0) return;
        const pending = ProviderRatingsBackfill.select(entries, await this.loadSharedProviderRatings(), this.providerBackfillSeen);
        entries.forEach(({ kinopoiskId }) => this.providerBackfillSeen.add(Number(kinopoiskId)));
        if (pending.length === 0) return;

        const refreshService = typeof RatingsRefreshService === 'function' && typeof firebaseManager !== 'undefined'
            ? new RatingsRefreshService(firebaseManager)
            : null;
        const toRecord = ratings => ({
            kpRating: Number(ratings.kpRating) || 0,
            imdbRating: Number(ratings.imdbRating) || 0,
            imdbId: ratings.imdbId || null,
            votes: { kp: Number(ratings.kpVotes) || 0, imdb: Number(ratings.imdbVotes) || 0 },
            imdbChecked: ratings.imdbAnswered !== false
        });
        const queue = [...pending];
        const worker = async () => {
            while (queue.length > 0) {
                const { kinopoiskId, mediaType } = queue.shift();
                try {
                    const ratings = await kinopoiskService.scrapeMoviePageRatingsOffscreen(kinopoiskId, {
                        mediaType,
                        requestKey: `ratings-page:${kinopoiskId}`,
                        priority: 'below-viewport',
                        // Kinopoisk's own rating shows while the hidden page looks for IMDb.
                        onPartial: partial => this.publishProviderRatings(kinopoiskId, toRecord(partial))
                    });
                    if (!ratings) continue;
                    const record = toRecord(ratings);
                    this.publishProviderRatings(kinopoiskId, record);
                    await refreshService?.persistCardRatingPatch(kinopoiskId, record);
                } catch (error) {
                    console.warn('[RatingsPage] Provider rating backfill failed:', kinopoiskId, error?.message);
                }
            }
        };
        await Promise.all(Array.from({ length: RatingsPageManager.PROVIDER_RATINGS_CONCURRENCY }, worker));
    }

    mergeCachedMovieMetadata(items, movieCacheService) {
        const previousMovies = new Map(
            (this.movies || [])
                .map(item => {
                    const movie = item?.movie;
                    const movieId = movie?.kinopoiskId || item?.movieId || item?.id;
                    return movieId && movie ? [String(movieId), movie] : null;
                })
                .filter(Boolean)
        );

        return (items || []).map(movie => {
            const movieId = movie?.kinopoiskId || movie?.id;
            const cachedMovie = previousMovies.get(String(movieId));
            return cachedMovie
                ? movieCacheService.mergeMovieMetadata(movie, cachedMovie)
                : movie;
        });
    }

    /** The whole list for «Back» from a film: the copy for other visits holds its first page only. */
    keepLeftList() {
        if (!this.currentUser || this.movies.length <= this.BATCH_SIZE) return;
        try {
            sessionStorage.setItem(RatingsPageManager.LEFT_LIST_KEY,
                JSON.stringify({ uid: this.currentUser.uid, ...this.copyOf(this.movies) }));
        } catch { /* This tab's room is over: «Back» draws the first page and reads the rest. */ }
    }

    readLeftList(uid) {
        if (this.firstBatchSize <= this.BATCH_SIZE) return null;
        const left = JSON.parse(sessionStorage.getItem(RatingsPageManager.LEFT_LIST_KEY));
        return left?.uid === uid ? left : null;
    }

    /** Films as this page keeps them: without what only the film's own page shows. */
    copyOf(ratings) {
        const HEAVY_MOVIE_FIELDS = [
            'credits', 'persons', 'tmdbCredits', 'displayFrames', 'frames', 'stills',
            'facts', 'awards', 'videos', 'trailers', 'boxOffice', 'similarMovies',
            'sequelsAndPrequels', 'watchability', 'productionCompanies', 'distributors',
            'audience', 'seasons', 'seasonsInfo', 'fees', 'budget', 'premiere', 'networks', '_meta'
        ];
        return {
            ratings: ratings.map(item => {
                if (!item?.movie || typeof item.movie !== 'object') return item;
                const slimMovie = { ...item.movie };
                for (const field of HEAVY_MOVIE_FIELDS) delete slimMovie[field];
                return { ...item, movie: slimMovie };
            }),
            profiles: this.getCachedProfilesFor(ratings),
            users: this.allUsers,
            timestamp: Date.now()
        };
    }

    async saveRatingsToCache(ratings) {
        if (!this.currentUser?.uid) return;
        try {
            await chrome.storage.local.set({ [`${RatingsPageManager.CACHE_KEY_PREFIX}${this.currentUser.uid}`]: this.copyOf(ratings) });
        } catch (e) {
            console.warn('RatingsPage: Failed to save cache', e);
        }
    }

    async loadMovies(callerContext = 'unspecified') {
        if (this.isLoading && this.activeLoadPromise && callerContext !== 'filterChange' && callerContext !== 'userAction') {
            return this.activeLoadPromise;
        }

        const requestId = ++this.currentRequestId;

        this.activeLoadPromise = (async () => {
            // Cards on the screen stay until the answer is here; a page without any shows the loader.
            const hasCards = this.filteredMovies.length > 0;

            // Reset pagination cursors & state. A part that is still on its way belongs to
            // the previous request ID and discards its own result.
            this.loadedQuery = this.serverQuery();
            this.everyRating = null;
            this.lastMovieDoc = null;
            this.hasMore = true;
            this.loadingMore = false;
            this.retryBanner?.remove();
            // A reload fetches fresh data; queued live updates would only duplicate it
            this.pendingLiveMovies.clear();
            this.updateLivePill();
            
            this.isLoading = true;
            this.isOutdated = hasCards && callerContext === 'filterChange';
            if (!hasCards) {
                this.movies = [];
                this.hideEmptyState();
                this.page.showLoader();
            }

            const loadingTimeout = setTimeout(() => {
                if (this.isLoading && this.currentRequestId === requestId) {
                    console.warn('Loading timeout - forcing completion');
                    this.showLoadFailure(Object.assign(new Error('The list did not load in 30 seconds'), { code: 'unavailable' }));
                }
            }, 30000);
            
            try {
                // The first part refreshes every rater profile (cached ones may be stale)
                const part = await this.readPart(Math.max(this.firstBatchSize, this.partSize()), { refreshProfiles: true });
                if (!part) return;

                const enrichedMovies = part.films;
                this.lastMovieDoc = part.lastDoc;
                this.hasMore = part.hasMore;
                this.firstBatchSize = this.BATCH_SIZE;
                this.movies = enrichedMovies;
                this.isLoading = false;
                this.isOutdated = false;
                this.retryBanner?.remove(); // an answer after the 30 seconds
                this.refreshFilterOptionsAndRender();
                this.setupInfiniteScroll();

                // Films rated since the cached first screen was saved get the "new" mark once
                this.highlightNewSinceCache(enrichedMovies);
                // The very first rated film should appear without a reload too
                this.startLiveUpdates();
                // Fill cards whose movie document has no title/poster (does not block the page)
                this.hydrateMissingMetadata(enrichedMovies);
            } catch (error) {
                if (this.currentRequestId !== requestId) return;
                console.error('Error loading movies:', error);
                this.showLoadFailure(error);
            } finally {
                clearTimeout(loadingTimeout);
            }
        })();

        try {
            return await this.activeLoadPromise;
        } finally {
            if (this.currentRequestId === requestId) this.activeLoadPromise = null;
        }
    }

    /**
     * Split a sort key such as 'avg-rating-desc' into field and direction.
     * (A plain split('-') read 'avg-rating-desc' as field 'avg', direction 'rating'.)
     */
    isAvgRatingFilterActive() {
        return this.filters.avgRatingFrom > 1.0 || this.filters.avgRatingTo < 10.0;
    }

    /**
     * The sort actually in effect. While the average-rating range filter is active
     * Firestore can only order by avgRating (range filter + orderBy on the same field),
     * so the client must sort the same way or later pages land between earlier cards.
     * The user's chosen sort stays in filters.sort and returns when the filter is cleared.
     */
    getEffectiveSortKey() {
        return this.isAvgRatingFilterActive() ? 'avg-rating-desc' : this.filters.sort;
    }

    parseSortKey(sortKey = this.getEffectiveSortKey()) {
        const key = String(sortKey || 'date-desc');
        const separator = key.lastIndexOf('-');
        const direction = key.slice(separator + 1) === 'asc' ? 'asc' : 'desc';
        const field = separator > 0 ? key.slice(0, separator) : key;
        return { field: field === 'avg-rating' ? 'avg' : field, direction };
    }

    /**
     * Firestore can only order rated movies by fields every aggregate document has:
     * lastRatingUpdatedAt ('date') and avgRating ('avg'), and the database has no index of
     * dates from the oldest. "My rating" is per user and name/year may be missing (orderBy
     * would drop those movies), so those sorts load pages in date order and are sorted on
     * the client over the full list.
     */
    getServerSortParams() {
        const { field, direction } = this.parseSortKey();
        if (field === 'avg' || (field === 'date' && direction === 'desc')) {
            return { sortBy: field, sortDir: direction, clientOnly: false };
        }
        return { sortBy: 'date', sortDir: 'desc', clientOnly: true };
    }

    /** What the server is asked for: an order and a range of averages. Everything else is this page's own work. */
    serverQuery() {
        const { sortBy, sortDir } = this.getServerSortParams();
        return { minAvgRating: this.filters.avgRatingFrom, maxAvgRating: this.filters.avgRatingTo, sortBy, sortDir };
    }

    /** The server cannot order by this sort: the list is right only when every film is here. */
    needsFullList() {
        return this.getServerSortParams().clientOnly;
    }

    /** The server has given everything it was asked for. */
    isListComplete() {
        return Boolean(this.loadedQuery) && !this.hasMore;
    }

    /** Every film with such an average is here, so another order or filter needs no request. */
    hasEveryFilm(from = 1, to = 10) {
        return this.isListComplete() && from >= this.loadedQuery.minAvgRating && to <= this.loadedQuery.maxAvgRating;
    }

    /**
     * The films of the present choice are still on their way: a list in another order, or the rest of one that only
     * this page can sort. Nothing is drawn until then. After a failure what is here is shown.
     */
    isListPending() {
        if (this.retryBanner?.isConnected) return false;
        return Boolean(this.isOutdated || (this.loadedQuery && this.hasMore && this.needsFullList()));
    }

    /** Shows the list as it has just been chosen. The server is asked only for another order or a wider range. */
    applyChoice() {
        this.shownCount = RatingsPageManager.SHOWN_STEP;
        this.updateSortFilterUIState();
        // The cards of the last choice say that they are old, until this one is drawn.
        this.elements.moviesGrid?.setAttribute('aria-busy', 'true');
        if (this.loadedQuery && !this.hasEveryFilm(this.filters.avgRatingFrom, this.filters.avgRatingTo)
            && JSON.stringify(this.loadedQuery) !== JSON.stringify(this.serverQuery())) {
            this.loadMovies('filterChange');
        }
        this.applyFilters();
        this.saveFirstPageToCache();
        this.checkToFillViewport();
    }

    /** Rebuild the filter options from the loaded films and render the list. */
    refreshFilterOptionsAndRender() {
        this.extractAndPopulateUsers(this.movies);
        this.populateYearFilter();
        this.populateGenreFilter();
        this.applyFilters();
    }

    /** How many films the next request brings: few for a list read from its top, many where most are passed over. */
    partSize() {
        if (this.needsFullList()) return this.WHOLE_BATCH_SIZE;
        if (!this.hasClientFilters()) return this.BATCH_SIZE;
        const lookedThrough = this.lastMovieDoc ? this.movies.length : 0;
        return lookedThrough < this.FILTER_BATCH_SIZE ? this.FILTER_BATCH_SIZE : this.WHOLE_BATCH_SIZE;
    }

    /**
     * The next films of the list, with their ratings.
     * @returns {Promise<{films: Object[], lastDoc: *, hasMore: boolean}|null>} null: another list has been asked for since
     */
    async readPart(limit, { refreshProfiles = false } = {}) {
        const requestId = this.currentRequestId;
        const movieCacheService = firebaseManager.getMovieCacheService();
        const ratingService = firebaseManager.getRatingService();
        const [{ movies, lastDoc, hasMore }, known] = await Promise.all([
            movieCacheService.getMoviesByAvgRating({ ...this.loadedQuery, limit, lastDoc: this.lastMovieDoc }),
            // Nearly every rating belongs to so large a part: they do not wait for the films.
            limit >= this.WHOLE_BATCH_SIZE ? (this.everyRating ||= ratingService.readEveryRating()) : undefined
        ]);
        if (this.currentRequestId !== requestId) return null;
        const films = movies.length === 0 ? [] : await this.enrichMoviePage(
            this.mergeCachedMovieMetadata(movies, movieCacheService), ratingService, { refreshProfiles, known });
        return this.currentRequestId === requestId ? { films, lastDoc, hasMore } : null;
    }

    async loadNextBatch() {
        const requestId = this.currentRequestId;
        this.loadingMore = true;
        this.updateResultsInfo();

        try {
            const part = await this.readPart(this.partSize());
            if (!part) return;

            // The place in the list moves on only with the films: a failed part is asked for again.
            const enrichedBatch = part.films;
            this.lastMovieDoc = part.lastDoc;
            this.hasMore = part.hasMore;
            this.loadingMore = false;
            // Merge by ID: a film inserted live may come back in a later server page
            this.mergeMoviesById(enrichedBatch);
            this.hydrateMissingMetadata(enrichedBatch);
            this.refreshFilterOptionsAndRender();
            if (!this.hasMore) this.saveFirstPageToCache();
        } catch (error) {
            if (this.currentRequestId !== requestId) return;
            console.error('Error loading next batch:', error);
            this.everyRating = null;
            this.loadingMore = false;
            this.retryBanner = Utils.retryBanner('errors.more_failed', () => this.checkToFillViewport());
            this.elements.moviesGrid.after(this.retryBanner);
            this.applyFilters();
        }
    }

    /** After a failure the list waits for «Повторить». */
    canLoadMore() {
        return this.hasMore && !this.isLoading && !this.loadingMore && !this.retryBanner?.isConnected;
    }

    /**
     * Turn one page of rated movie documents into card data: with the community ratings (one
     * batched query set) and what this browser knows of Kinopoisk and IMDb scores. Names and
     * photos of the raters are loaded after that and come to the cards by themselves.
     */
    async enrichMoviePage(pagedMovies, ratingService, { refreshProfiles = false, known } = {}) {
        const requestId = this.currentRequestId;
        const movieIds = pagedMovies.map(m => parseInt(m.kinopoiskId || m.id)).filter(Boolean);

        const [moviesWithProviderRatings, { averages, ratersByMovie }] = await Promise.all([
            this.mergeProviderRatingsForPage(pagedMovies),
            ratingService.getMovieRatingsBatch(movieIds, 50, { known })
        ]);
        this.loadUserProfiles([...ratersByMovie.values()].flat(), { refresh: refreshProfiles }).then(asked => {
            if (!asked || requestId !== this.currentRequestId) return;
            this.refreshFilterOptionsAndRender();
            this.saveFirstPageToCache();
        });

        return moviesWithProviderRatings.map(movieObj => {
            const movieId = parseInt(movieObj.kinopoiskId || movieObj.id);
            const allRaters = ratersByMovie.get(movieId) || [];

            // The card features the signed-in user's rating when present, otherwise the
            // newest rater; myRating/myComment always describe the signed-in user only.
            const ownRating = allRaters.find(r => r.userId === this.currentUser?.uid) || null;
            const currentUserRating = ownRating || allRaters[0] || {};

            const avgInfo = averages[movieId] || { average: movieObj.avgRating || 0, count: movieObj.ratingsCount || 0 };
            const movieAverage = Number(movieObj.avgRating);
            const fetchedAverage = Number(avgInfo.average);
            const movieRatingsCount = Number(movieObj.ratingsCount);
            const fetchedRatingsCount = Number(avgInfo.count);

            // Use the same field Firestore sorts by (lastRatingUpdatedAt) to keep
            // client-side order consistent with server-side pagination order.
            // Previously Math.max() across 4 date sources caused order divergence.
            const effectiveDate = getTimestamp(movieObj.lastRatingUpdatedAt) ||
                getTimestamp(movieObj.updatedAt) ||
                Date.now();

            return {
                ...currentUserRating,
                movieId: movieId,
                movie: movieObj,
                createdAt: effectiveDate,
                rating: currentUserRating.rating || 0,
                comment: Utils.normalizeRatingComment(currentUserRating.comment),
                myRating: Number(ownRating?.rating) || 0,
                myComment: Utils.normalizeRatingComment(ownRating?.comment),
                averageRating: movieAverage > 0 ? movieAverage : (fetchedAverage > 0 ? fetchedAverage : 0),
                ratingsCount: movieRatingsCount > 0 ? movieRatingsCount : fetchedRatingsCount,
                allRaters: allRaters
            };
        });
    }

    // ---------------------------------------------------------------------------
    // Missing film metadata
    //
    // A movies/{id} document can carry only rating aggregates (title, poster and
    // description missing) — e.g. films first rated before cacheMovie() honoured
    // `isRated`, or when the rater's metadata write failed. Instead of showing a
    // placeholder until someone opens the details page, the page fills such cards
    // itself: local caches first, then a bounded Kinopoisk API lookup, and stores
    // the result in Firestore so the document is repaired for everyone.
    // ---------------------------------------------------------------------------

    static METADATA_HYDRATION_LIMIT = 8;
    static METADATA_API_CONCURRENCY = 2;

    hasDisplayMetadata(movie) {
        const name = typeof movie?.name === 'string' ? movie.name.trim().toLowerCase() : '';
        const hasName = Boolean(name) && !['loading...', 'unknown movie', 'unknown title'].includes(name);
        return hasName && Boolean(movie?.posterUrl);
    }

    async hydrateMissingMetadata(items = this.movies) {
        this.metadataHydrationAttempted = this.metadataHydrationAttempted || new Set();
        const missing = (items || [])
            .filter(item => !this.hasDisplayMetadata(item.movie))
            .map(item => this.getMovieKey(item))
            .filter(key => key && !this.metadataHydrationAttempted.has(key))
            .slice(0, RatingsPageManager.METADATA_HYDRATION_LIMIT);
        if (missing.length === 0) return;

        // Each film is tried once per page session so a failing lookup cannot loop
        missing.forEach(key => this.metadataHydrationAttempted.add(key));
        const requestId = this.currentRequestId;

        let movieCacheService;
        try {
            movieCacheService = firebaseManager.getMovieCacheService();
        } catch {
            return;
        }

        // 1. Local caches (this browser may have the metadata from browsing or rating).
        // Local only: the Firestore documents are the ones known to lack metadata.
        const found = new Map();
        try {
            const cached = typeof movieCacheService.getLocalCachedMovies === 'function'
                ? await movieCacheService.getLocalCachedMovies(missing) || {}
                : {};
            missing.forEach(key => {
                const movie = cached[key] || cached[Number(key)];
                if (this.hasDisplayMetadata(movie)) found.set(key, movie);
            });
        } catch (error) {
            console.warn('[RatingsPage] Local metadata lookup failed:', error);
        }

        // 2. Kinopoisk API for the rest, a few at a time to respect the shared quota
        const remaining = missing.filter(key => !found.has(key));
        let kinopoiskService = null;
        try {
            kinopoiskService = remaining.length ? firebaseManager.getKinopoiskService() : null;
        } catch {
            kinopoiskService = null;
        }
        if (kinopoiskService?.getMovieById) {
            for (let i = 0; i < remaining.length; i += RatingsPageManager.METADATA_API_CONCURRENCY) {
                const chunk = remaining.slice(i, i + RatingsPageManager.METADATA_API_CONCURRENCY);
                const results = await Promise.all(chunk.map(key => kinopoiskService.getMovieById(Number(key))
                    .catch(error => {
                        console.warn(`[RatingsPage] Metadata fetch failed for ${key}:`, error);
                        return null;
                    })));
                chunk.forEach((key, index) => {
                    if (this.hasDisplayMetadata(results[index])) found.set(key, results[index]);
                });
            }
        }
        if (found.size === 0 || requestId !== this.currentRequestId) return;

        // 3. Repair the Firestore document (metadata fields only) and update the cards
        const merge = window.MovieCacheService?.mergeMovieMetadata
            || ((primary, fallback) => ({ ...fallback, ...primary }));
        found.forEach((metadata, key) => {
            movieCacheService.cacheMovie({ ...metadata, kinopoiskId: Number(key) }, true)
                .catch(error => console.warn(`[RatingsPage] Could not store metadata for ${key}:`, error));
            this.movies.forEach(item => {
                if (this.getMovieKey(item) === key) item.movie = merge(item.movie || {}, metadata);
            });
        });

        this.populateYearFilter();
        this.populateGenreFilter();
        this.applyFilters();
        this.saveFirstPageToCache();
    }

    // ---------------------------------------------------------------------------
    // Live updates
    //
    // A Firestore listener watches the newest rated movies (the default first page).
    // A rating made elsewhere reaches it once aggregateMovieRatings has updated
    // movies/{id}. When the user is at the top of the default "newest first" list
    // the film is inserted directly; otherwise it waits behind the "new ratings"
    // pill so the grid never shifts under the user.
    // ---------------------------------------------------------------------------

    static LIVE_HIGHLIGHT_MS = 6000;
    static LOCAL_EDIT_GRACE_MS = 60000;
    static REVALIDATE_INTERVAL_MS = 30000;
    static NEAR_TOP_PX = 120;

    getMovieKey(item) {
        return String(item?.movie?.kinopoiskId || item?.movieId || item?.kinopoiskId || item?.id || '');
    }

    getLastRatingMs(item) {
        return getTimestamp(item?.lastRatingUpdatedAt ?? item?.movie?.lastRatingUpdatedAt) || 0;
    }

    startLiveUpdates() {
        if (this.liveUnsubscribe || !this.currentUser) return;
        let movieCacheService;
        try {
            movieCacheService = firebaseManager.getMovieCacheService();
        } catch {
            return;
        }
        if (typeof movieCacheService?.watchNewestRatedMovies !== 'function') return;

        this.liveSeenTimestamps = null;
        this.liveUnsubscribe = movieCacheService.watchNewestRatedMovies({
            limit: this.BATCH_SIZE,
            onChange: movies => this.handleLiveSnapshot(movies),
            // A failed listener is not fatal: revalidation on return still catches up
            onError: () => this.stopLiveUpdates()
        });
    }

    stopLiveUpdates() {
        if (this.liveUnsubscribe) {
            try { this.liveUnsubscribe(); } catch { /* already closed */ }
        }
        this.liveUnsubscribe = null;
        this.liveSeenTimestamps = null;
    }

    handleLiveSnapshot(movies) {
        // The first snapshot is the current state, already shown by loadMovies()
        if (!this.liveSeenTimestamps) {
            this.liveSeenTimestamps = new Map(movies.map(doc => [this.getMovieKey(doc), this.getLastRatingMs(doc)]));
            const timestamps = movies.map(doc => this.getLastRatingMs(doc)).filter(Boolean);
            this.liveBaselineMinTs = timestamps.length ? Math.min(...timestamps) : 0;
            return;
        }

        const now = Date.now();
        let queued = false;
        movies.forEach(doc => {
            const key = this.getMovieKey(doc);
            const ts = this.getLastRatingMs(doc);
            // A film that only slid into the top N because another one left it is
            // older than the baseline and is not "new"; a fresh rating is newer.
            const previous = this.liveSeenTimestamps.get(key) ?? this.liveBaselineMinTs;
            this.liveSeenTimestamps.set(key, Math.max(ts, previous));
            if (!key || ts <= previous) return;

            // A rating saved on this page is already shown (optimistically)
            const localEditAt = this.recentLocalEdits.get(key) || 0;
            if (now - localEditAt < RatingsPageManager.LOCAL_EDIT_GRACE_MS) return;

            this.pendingLiveMovies.set(key, doc);
            queued = true;
        });

        if (queued) this.processPendingLiveMovies();
    }

    isNearTop() {
        return (window.scrollY || 0) < RatingsPageManager.NEAR_TOP_PX;
    }

    /** True when the default newest-first list is shown without client-side filters. */
    isDefaultNewestView() {
        const { field, direction } = this.parseSortKey();
        return field === 'date' && direction === 'desc';
    }

    /** Filters this page applies itself, to the films it has; the range of averages is the server's. */
    hasClientFilters() {
        return Boolean(this.filters.search || this.filters.genre || this.filters.year || this.filters.user
            || this.parseMyRatingRange(this.filters.myRating));
    }

    processPendingLiveMovies() {
        if (this.pendingLiveMovies.size === 0) {
            this.updateLivePill();
            return;
        }
        const canInsertDirectly = !document.hidden
            && !this.isLoading
            && this.isNearTop()
            && this.isDefaultNewestView();

        if (canInsertDirectly) {
            this.applyPendingLiveMovies();
        } else {
            this.updateLivePill();
        }
    }

    updateLivePill() {
        const pill = this.elements?.livePill;
        if (!pill) return;
        const count = this.pendingLiveMovies.size;
        pill.hidden = count === 0;
        if (count > 0 && this.elements.livePillText) {
            this.elements.livePillText.textContent = this.text('live.new_ratings', { count });
        }
    }

    /**
     * Enrich queued live movies, merge them into the list and mark them as new.
     * With `reveal` (pill click) the view moves to them: the top of the default
     * list, or the first marked card for other sorts.
     */
    async applyPendingLiveMovies({ reveal = false } = {}) {
        if (this.applyingLive || this.pendingLiveMovies.size === 0) return;
        this.applyingLive = true;

        const pending = [...this.pendingLiveMovies.values()];
        this.pendingLiveMovies.clear();
        this.updateLivePill();
        const requestId = this.currentRequestId;

        try {
            const movieCacheService = firebaseManager.getMovieCacheService();
            const ratingService = firebaseManager.getRatingService();
            const enriched = await this.enrichMoviePage(
                this.mergeCachedMovieMetadata(pending, movieCacheService),
                ratingService
            );
            // A reload started meanwhile already carries this data
            if (requestId !== this.currentRequestId) return;

            enriched.forEach(item => {
                this.liveSeenTimestamps?.set(this.getMovieKey(item), this.getLastRatingMs(item));
            });
            this.mergeMoviesById(enriched);
            this.refreshFilterOptionsAndRender();
            this.saveFirstPageToCache();

            const keys = enriched.map(item => this.getMovieKey(item));
            if (reveal) this.drawUpTo(keys);
            this.highlightMovies(keys);
            if (reveal) this.revealMovies(keys);
            this.hydrateMissingMetadata(enriched);
        } catch (error) {
            console.warn('[RatingsPage] Failed to apply live rating updates:', error);
            // Put them back so the pill can retry
            pending.forEach(doc => this.pendingLiveMovies.set(this.getMovieKey(doc), doc));
            this.updateLivePill();
        } finally {
            this.applyingLive = false;
            if (this.pendingLiveMovies.size > 0) this.processPendingLiveMovies();
        }
    }

    /** Replace items already in this.movies by movie ID and append the rest. */
    mergeMoviesById(items) {
        const indexByKey = new Map(this.movies.map((item, index) => [this.getMovieKey(item), index]));
        items.forEach(item => {
            const index = indexByKey.get(this.getMovieKey(item));
            if (index === undefined) {
                indexByKey.set(this.getMovieKey(item), this.movies.length);
                this.movies.push(item);
            } else {
                this.movies[index] = item;
            }
        });
    }

    /** The next visit starts with the first screen as it is now, in this order; a filtered or an old one is not kept. */
    saveFirstPageToCache() {
        if (this.hasClientFilters() || this.isAvgRatingFilterActive() || this.isListPending() || this.filteredMovies.length === 0) return;
        this.saveRatingsToCache(this.filteredMovies.slice(0, this.BATCH_SIZE));
    }

    findCardElement(key) {
        const grid = this.elements?.moviesGrid;
        if (!grid || !key) return null;
        const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(key) : key.replace(/"/g, '\\"');
        return grid.querySelector(`.movie-card-component[data-movie-id="${escaped}"]`);
    }

    /** Neutral outline plus a "New" label (never color alone), removed after a few seconds. */
    highlightMovies(keys) {
        const label = this.text('live.new_badge');
        keys.forEach(key => {
            const card = this.findCardElement(key);
            if (!card) return;
            clearTimeout(card._ratingsNewTimer);
            card.classList.add('ratings-card--new');
            if (!card.querySelector('.ratings-new-badge')) {
                const badge = document.createElement('span');
                badge.className = 'ratings-new-badge';
                badge.textContent = label;
                (card.querySelector('.mc-poster-container') || card).appendChild(badge);
            }
            card._ratingsNewTimer = setTimeout(() => {
                card.classList.remove('ratings-card--new');
                card.querySelector('.ratings-new-badge')?.remove();
            }, RatingsPageManager.LIVE_HIGHLIGHT_MS);
        });
    }

    /** The first of the marked films may be far down the list, where no card is drawn yet. */
    drawUpTo(keys) {
        const index = this.filteredMovies.findIndex(item => keys.includes(this.getMovieKey(item)));
        if (index < this.shownCount) return;
        this.shownCount = index + 1;
        this.renderMovies();
    }

    revealMovies(keys) {
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const behavior = reducedMotion ? 'auto' : 'smooth';
        if (this.isDefaultNewestView()) {
            window.scrollTo({ top: 0, behavior });
            return;
        }
        const firstCard = keys.map(key => this.findCardElement(key)).find(Boolean);
        firstCard?.scrollIntoView({ behavior, block: 'center' });
    }

    /** Mark films whose latest rating is newer than the cached first screen. */
    highlightNewSinceCache(movies) {
        const snapshot = this.cacheSnapshot;
        this.cacheSnapshot = null; // only the first load after the cached render
        if (!snapshot?.timestamp) return;
        const keys = movies
            .filter(item => this.getLastRatingMs(item) > snapshot.timestamp)
            .map(item => this.getMovieKey(item));
        if (keys.length > 0) this.highlightMovies(keys);
    }

    /** Back on the tab or restored from the back/forward cache. */
    onPageReturn({ force = false } = {}) {
        if (!this._moviesLoadTriggered || !this.currentUser) return;
        this.startLiveUpdates();

        const now = Date.now();
        if (this.isLoading || (!force && now - this.lastRevalidateAt < RatingsPageManager.REVALIDATE_INTERVAL_MS)) {
            this.processPendingLiveMovies();
            return;
        }
        this.lastRevalidateAt = now;
        this.revalidateFirstPage();
    }

    /**
     * Re-read the first page of the current sort and queue changed or new films
     * through the live path. Loaded pages and scroll position are kept.
     */
    async revalidateFirstPage() {
        const requestId = this.currentRequestId;
        try {
            const movieCacheService = firebaseManager.getMovieCacheService();
            const { movies } = await movieCacheService.getMoviesByAvgRating({ ...this.serverQuery(), limit: this.BATCH_SIZE, lastDoc: null });
            if (requestId !== this.currentRequestId) return;

            const known = new Map(this.movies.map(item => [this.getMovieKey(item), item]));
            const now = Date.now();
            movies.forEach(doc => {
                const key = this.getMovieKey(doc);
                if (now - (this.recentLocalEdits.get(key) || 0) < RatingsPageManager.LOCAL_EDIT_GRACE_MS) return;
                const current = known.get(key);
                const changed = !current
                    || this.getLastRatingMs(doc) > this.getLastRatingMs(current)
                    || Number(doc.ratingsCount || 0) !== Number(current.ratingsCount || 0);
                if (key && changed) this.pendingLiveMovies.set(key, doc);
            });
            this.processPendingLiveMovies();
        } catch (error) {
            console.warn('[RatingsPage] Revalidation on return failed:', error);
        }
    }

    setupInfiniteScroll() {
        this.observer?.disconnect();
        this.observer = new IntersectionObserver(() => this.checkToFillViewport(),
            { rootMargin: `${RatingsPageManager.LOAD_AHEAD_PX}px` });

        this.observer.observe(document.getElementById('scrollSentinel'));
        this.checkToFillViewport();
    }

    /**
     * More films while the end of the list is near, a step after every picture: the loaded ones that are not drawn yet,
     * then the next part. A sort of the page's own has all of them read.
     */
    async checkToFillViewport() {
        if (this.canLoadMore() && this.needsFullList()) {
            await this.loadNextBatch();
        } else {
            if (this.isFilling) return;
            this.isFilling = true;
            await nextPicture();
            this.isFilling = false;
            const end = document.getElementById('scrollSentinel')?.getBoundingClientRect().top;
            if (!(end <= window.innerHeight + RatingsPageManager.LOAD_AHEAD_PX)) return;
            if (this.filteredMovies.length > this.shownCount) {
                this.shownCount += RatingsPageManager.SHOWN_STEP;
                this.renderMovies(this.shownCount - RatingsPageManager.SHOWN_STEP);
            } else if (this.canLoadMore()) await this.loadNextBatch();
            else return;
        }
        this.checkToFillViewport();
    }

    /**
     * Load rater profiles into userProfilesMap. Profiles accumulate across pages
     * (earlier cards keep their names/avatars); an ID is fetched once per session,
     * or again when `refresh` is set so profiles restored from cache get updated.
     * @returns {Promise<boolean>} whether any had to be asked for
     */
    async loadUserProfiles(ratings, { refresh = false } = {}) {
        try {
            // Collect all unique user IDs (handling both userId and uid fields for robustness)
            const userIdsSet = new Set();
            ratings.forEach(r => {
                if (r.userId) userIdsSet.add(String(r.userId).trim());
                if (r.uid) userIdsSet.add(String(r.uid).trim());
                if (r.allRaters) {
                    r.allRaters.forEach(arter => {
                        if (arter.userId) userIdsSet.add(String(arter.userId).trim());
                        if (arter.uid) userIdsSet.add(String(arter.uid).trim());
                    });
                }
            });
            
            const userIds = Array.from(userIdsSet)
                .filter(Boolean)
                .filter(id => refresh || !this.fetchedProfileIds.has(id));

            if (userIds.length === 0) return false;

            const userService = firebaseManager.getUserService();
            // `users` can only be read when signed in; failed lookups resolve to no
            // profiles, so an empty answer before auth is restored is not conclusive.
            const requestedWhileSignedIn = Boolean(firebaseManager.getCurrentUser?.());
            let userProfiles;
            let failedIds = null;
            if (typeof userService.getUserProfilesByIdsDetailed === 'function') {
                ({ profiles: userProfiles, failedIds } = await userService.getUserProfilesByIdsDetailed(userIds));
            } else {
                userProfiles = await userService.getUserProfilesByIds(userIds);
            }

            // A conclusive lookup marks every requested ID done, including users without a
            // profile document (they render their fallback name instead of a skeleton).
            // IDs whose lookup failed, or any ID before sign-in, stay open for a retry.
            if (failedIds) {
                if (requestedWhileSignedIn) {
                    const failed = new Set(failedIds.map(String));
                    userIds.filter(id => !failed.has(id)).forEach(id => this.fetchedProfileIds.add(id));
                }
            } else if (requestedWhileSignedIn || userProfiles.length > 0) {
                userIds.forEach(id => this.fetchedProfileIds.add(id));
            }
            userProfiles.forEach(profile => {
                const id = String(profile.userId || profile.id || '').trim();
                if (id) {
                    this.fetchedProfileIds.add(id);
                    if (profile.id) this.fetchedProfileIds.add(String(profile.id).trim());
                    this.userProfilesMap.set(id, profile);
                    // Also indexing by profile.id if it's different, just in case
                    if (profile.id && String(profile.id).trim() !== id) {
                        this.userProfilesMap.set(String(profile.id).trim(), profile);
                    }
                }
            });
        } catch (error) {
            console.error('[loadUserProfiles] Error loading user profiles:', error);
        }
        return true;
    }

    /** Fetch profiles still missing for loaded cards and repaint those cards. */
    async refreshMissingProfiles() {
        // Wait for an in-flight first load so its own profile request settles first
        if (this.activeLoadPromise) {
            try { await this.activeLoadPromise; } catch { /* handled by loadMovies */ }
        }

        const stateBefore = `${this.userProfilesMap.size}:${this.fetchedProfileIds.size}`;
        await this.loadUserProfiles(this.movies || []);
        if (`${this.userProfilesMap.size}:${this.fetchedProfileIds.size}` !== stateBefore) this.applyFilters();
    }

    /** Compact profile fields needed for display names/avatars, for the page cache. */
    getCachedProfilesFor(movies) {
        const ids = new Set();
        movies.forEach(item => {
            [item, ...(item.allRaters || [])].forEach(r => {
                const id = String(r?.userId || r?.uid || '').trim();
                if (id) ids.add(id);
            });
        });

        return [...ids]
            .map(id => this.userProfilesMap.get(id))
            .filter(Boolean)
            .map(profile => ({
                id: profile.id,
                userId: profile.userId,
                displayName: profile.displayName,
                displayNameFormat: profile.displayNameFormat,
                username: profile.username,
                firstName: profile.firstName,
                lastName: profile.lastName,
                email: profile.email,
                photoURL: profile.photoURL
            }));
    }

    restoreCachedProfiles(profiles) {
        if (!Array.isArray(profiles)) return;
        profiles.forEach(profile => {
            const id = String(profile?.userId || profile?.id || '').trim();
            if (id && !this.userProfilesMap.has(id)) this.userProfilesMap.set(id, profile);
        });
    }

    populateYearFilter() {
        const years = new Set(this.allFilms.years);
        this.movies.forEach(movie => {
            if (movie.movie?.year) {
                years.add(String(movie.movie.year));
            }
        });
        // Keep an active (e.g. restored) year selectable even before its films load
        if (this.filters.year) years.add(String(this.filters.year));

        const sortedYears = Array.from(years).sort((a, b) => b - a);
        const rebuilt = this.setDropdownOptions(
            'yearFilter',
            this.elements.yearFilter,
            i18n.get('ratings.filters.all_years'),
            sortedYears.map(year => ({ value: year, label: year }))
        );

        // Rebuilding the options reset the selection; restore the active year filter
        if (rebuilt && this.filters.year) this.updateDropdownValue('yearFilter', String(this.filters.year));
    }

    populateGenreFilter() {
        // One genre in two spellings is one choice. The active one goes first: it stays selectable even before its films load.
        const genres = new Map();
        for (const genre of [this.filters.genre, ...this.allFilms.genres, ...this.movies.flatMap(({ movie }) => Utils.normalizeGenres(movie?.genres))]) {
            const name = Utils.genreName(genre);
            if (name && !genres.has(name)) genres.set(name, genre);
        }

        const rebuilt = this.setDropdownOptions(
            'genreFilter',
            this.elements.genreFilter,
            i18n.get('ratings.filters.all_genres'),
            [...genres].map(([name, value]) => ({ value, label: name.charAt(0).toUpperCase() + name.slice(1) }))
                .sort((a, b) => a.label.localeCompare(b.label, i18n.currentLocale))
        );

        // Restores both the hidden select and the visible dropdown label
        if (rebuilt && this.filters.genre) this.updateDropdownValue('genreFilter', this.filters.genre);
    }

    getDisplayNameForUser(userId, userDisplayName, userName, userEmail) {
        const profileId = String(userId || '').trim();
        const userProfile = profileId ? this.userProfilesMap.get(profileId) : null;

        let targetDisplayName = null;
        if (userProfile && typeof Utils !== 'undefined' && Utils.getDisplayName) {
            targetDisplayName = Utils.getDisplayName(userProfile, null);
        } else {
            // If the ID lookup failed, try searching the map for a profile matching the email or name as a last resort
            if (userEmail || userDisplayName) {
                for (const profile of this.userProfilesMap.values()) {
                    if ((userEmail && profile.email === userEmail) || 
                        (userDisplayName && profile.displayName === userDisplayName)) {
                        targetDisplayName = Utils.getDisplayName(profile, null);
                        break;
                    }
                }
            }
            
            if (!targetDisplayName) {
                targetDisplayName = userDisplayName || userName || userEmail?.split('@')[0] || this.text('unknown_user');
            }
        }

        return targetDisplayName;
    }

    getUserPhoto(userId, userPhoto) {
        if (userId) {
            const userProfile = this.userProfilesMap.get(userId);
            if (userProfile?.photoURL) {
                return userProfile.photoURL;
            }
        }
        return userPhoto || '';
    }

    extractAndPopulateUsers(ratings) {
        // A person met once stays in the list: the loaded films are often a part of all.
        const usersMap = new Map(this.allUsers.map(user => [user.id, user]));
        
        ratings.forEach(rating => {
            const raters = rating.allRaters || [rating];
            raters.forEach(r => {
                if (r.userId && (r.userEmail || r.userName || r.userDisplayName)) {
                    const displayName = this.getDisplayNameForUser(
                        r.userId,
                        r.userDisplayName,
                        r.userName,
                        r.userEmail
                    );
                    usersMap.set(r.userId, {
                        id: r.userId,
                        email: r.userEmail,
                        displayName: displayName
                    });
                }
            });
        });
        
        this.allUsers = Array.from(usersMap.values()).sort((a, b) => 
            a.displayName.localeCompare(b.displayName)
        );
        
        const rebuilt = this.setDropdownOptions(
            'userFilter',
            this.elements.userFilter,
            i18n.get('ratings.filters.all_users') || 'All Users',
            this.allUsers.map(user => ({ value: user.id, label: user.displayName }))
        );

        // Rebuilding the options reset the selection; restore the active user filter
        if (rebuilt && this.filters.user) this.updateDropdownValue('userFilter', this.filters.user);
    }

    applyFilters() {
        if (!this.currentUser) return; // a guest has a card in the place of the list
        this.renderActiveTags();
        this.saveFiltersToStorage();
        if (this.isListPending()) {
            this.updateResultsInfo();
            return;
        }

        // Ratings found while a film's batch was still loading are not lost to the order
        // in which the requests finished.
        if (this.foundProviderRatings) {
            this.movies = mergeProviderRatingsIntoMovies(this.movies, this.foundProviderRatings);
        }
        let filtered = [...this.movies];

        // Search filter
        if (this.filters.search) {
            const matches = titleMatcher(this.filters.search);
            filtered = filtered.filter(({ movie }) => matches(movie?.name, movie?.alternativeName, movie?.enName, movie?.englishTitle));
        }
        
        // Genre filter
        if (this.filters.genre) {
            const genre = Utils.genreName(this.filters.genre);
            filtered = filtered.filter(({ movie }) => Utils.genreNames(movie?.genres).includes(genre));
        }
        
        // Year filter
        if (this.filters.year) {
            filtered = filtered.filter(movie => 
                movie.movie?.year?.toString() === this.filters.year
            );
        }
        
        // Average rating filter
        if (this.filters.avgRatingFrom !== 1.0 || this.filters.avgRatingTo !== 10.0) {
            filtered = filtered.filter(movie => 
                Number.isFinite(Number(movie.averageRating)) &&
                Number(movie.averageRating) >= this.filters.avgRatingFrom &&
                Number(movie.averageRating) <= this.filters.avgRatingTo
            );
        }
        
        // User filter
        if (this.filters.user) {
            filtered = filtered.filter(movie => {
                const raters = movie.allRaters || [movie];
                return raters.some(r => r.userId === this.filters.user);
            });
        }
        
        // My rating filter ("9-10", "7-8", ...); "none" keeps films I have not rated
        const myRange = this.parseMyRatingRange(this.filters.myRating);
        if (myRange) {
            filtered = filtered.filter(movie => {
                const mine = Number(this.getMyRating(movie).rating) || 0;
                return myRange.none ? mine === 0 : mine >= myRange.from && mine <= myRange.to;
            });
        }

        // Sort
        this.sortMovies(filtered);
        
        this.filteredMovies = filtered;
        this.elements.moviesGrid?.removeAttribute('aria-busy');
        this.renderMovies();
        this.updateResultsInfo();
    }

    parseMyRatingRange(value) {
        if (value === 'none') return { none: true };
        const match = /^(\d+)-(\d+)$/.exec(String(value || ''));
        return match ? { from: Number(match[1]), to: Number(match[2]) } : null;
    }

    renderActiveTags() {
        if (!this.elements.activeFiltersList) return;
        
        const tags = [];
        
        if (this.filters.search) {
            tags.push({ type: 'search', label: this.text('active_filters.search', { value: this.filters.search }) });
        }
        
        if (this.filters.genre) {
            tags.push({ type: 'genre', label: this.text('active_filters.genre', { value: Utils.genreName(this.filters.genre) }) });
        }
        
        if (this.filters.year) {
            tags.push({ type: 'year', label: this.text('active_filters.year', { value: this.filters.year }) });
        }
        
        if (this.filters.avgRatingFrom !== 1.0 || this.filters.avgRatingTo !== 10.0) {
            tags.push({ 
                type: 'avgRating', 
                label: this.text('active_filters.rating', { from: Utils.formatDecimal(this.filters.avgRatingFrom), to: Utils.formatDecimal(this.filters.avgRatingTo) })
            });
        }
        
        if (this.filters.user) {
            const user = this.allUsers.find(u => u.id === this.filters.user);
            tags.push({ type: 'user', label: this.text('active_filters.user', { value: user ? user.displayName : this.filters.user }) });
        }

        if (this.parseMyRatingRange(this.filters.myRating)) {
            const option = [...(this.elements.myRatingFilter?.options || [])].find(item => item.value === this.filters.myRating);
            tags.push({ type: 'myRating', label: this.text('active_filters.my_rating', { value: option?.textContent || this.filters.myRating }) });
        }
        
        // Render tags; the same ones stay, with the focus one of them may have
        const drawn = JSON.stringify(tags);
        if (this.drawnTags === drawn) return;
        this.drawnTags = drawn;
        this.elements.activeFiltersList.innerHTML = '';
        
        if (tags.length > 0) {
            tags.forEach(tag => {
                // Built with textContent: labels contain user input (the search text)
                const tagEl = document.createElement('span');
                tagEl.className = 'chip';
                const labelEl = document.createElement('span');
                labelEl.textContent = tag.label;
                const removeEl = document.createElement('button');
                removeEl.type = 'button';
                removeEl.className = 'chip__remove';
                removeEl.dataset.filterType = tag.type;
                removeEl.setAttribute('aria-label', `${this.text('active_filters.remove')}: ${tag.label}`);
                removeEl.innerHTML = REMOVE_ICON;
                tagEl.append(labelEl, removeEl);
                this.elements.activeFiltersList.appendChild(tagEl);
            });
            this.elements.activeFiltersContainer.style.display = 'flex';
        } else {
            this.elements.activeFiltersContainer.style.display = 'none';
        }
    }



    removeFilter(type) {
        switch (type) {
            case 'search':
                this.filters.search = '';
                if (this.elements.movieSearchInput) this.elements.movieSearchInput.value = '';
                break;
            case 'genre':
                this.filters.genre = '';
                this.updateDropdownValue('genreFilter', '');
                break;
            case 'year':
                this.filters.year = '';
                this.updateDropdownValue('yearFilter', '');
                break;
            case 'avgRating': {
                this.filters.avgRatingFrom = 1.0;
                this.filters.avgRatingTo = 10.0;
                if (this.elements.avgRatingFrom) this.elements.avgRatingFrom.value = 1.0;
                if (this.elements.avgRatingTo) this.elements.avgRatingTo.value = 10.0;
                this.avgRangeControl?.syncFromNative();
                // Trigger slider update visually
                const event = new Event('input');
                this.elements.avgRatingFrom?.dispatchEvent(event);
                break;
            }
            case 'user':
                this.filters.user = '';
                this.updateDropdownValue('userFilter', '');
                break;
            case 'myRating':
                this.filters.myRating = '';
                this.updateDropdownValue('myRatingFilter', '');
                break;
        }
        this.applyChoice();
    }

    initDoubleSlider(fromInput, toInput, fromDisplay, toDisplay, sliderRange, onChange) {
        this.avgRangeControl = RangeControl.enhance(fromInput, toInput, {
            fromDisplay, toDisplay, rangeBar: sliderRange, formatValue: value => Utils.formatDecimal(value),
            fromLabel: i18n.get('ratings.filters.avg_from'), toLabel: i18n.get('ratings.filters.avg_to'),
            onCommit: onChange
        });
    }

    updateSortFilterUIState() {
        const isFilterActive = this.isAvgRatingFilterActive();
        const sortFilter = this.elements.sortFilter;

        if (sortFilter) {
            sortFilter.disabled = isFilterActive;
        }

        // Show the sort in effect (fixed to average rating while the range filter is on)
        // without overwriting the user's choice in filters.sort.
        this.updateDropdownValue('sortFilter', this.getEffectiveSortKey());

        if (this.sortControl) {
            this.sortControl.setDisabled(isFilterActive,
                isFilterActive ? i18n.get('ratings.sort.locked_by_avg_filter') : '');
        }
    }

    sortMovies(movies) {
        const { field, direction } = this.parseSortKey();
        const titles = field === 'title' && new Map(movies.map(entry => [entry, Utils.filmTitles(entry.movie).title.toLowerCase()]));

        movies.sort((a, b) => {
            let valueA, valueB;

            switch (field) {
                case 'date':
                    valueA = getTimestamp(a.createdAt);
                    valueB = getTimestamp(b.createdAt);
                    break;
                case 'rating':
                    // "My rating": the signed-in user's own score, not the featured rater's
                    valueA = this.getMyRating(a).rating;
                    valueB = this.getMyRating(b).rating;
                    break;
                case 'avg':
                    valueA = a.averageRating || 0;
                    valueB = b.averageRating || 0;
                    break;
                case 'title':
                    valueA = titles.get(a);
                    valueB = titles.get(b);
                    break;
                case 'year':
                    valueA = a.movie?.year || 0;
                    valueB = b.movie?.year || 0;
                    break;
                default:
                    return 0;
            }
            
            if (valueA === valueB) {
                // Secondary tie-breaker by ID to guarantee deterministic order. Compared as
                // strings to match Firestore's orderBy(documentId()) on movie documents
                // ('999' sorts after '1000'), so ties keep the server pagination order.
                const idA = String(a.movieId || a.kinopoiskId || 0);
                const idB = String(b.movieId || b.kinopoiskId || 0);
                if (idA === idB) return 0;
                const ascending = idA < idB ? -1 : 1;
                return direction === 'desc' ? -ascending : ascending;
            }

            if (typeof valueA === 'string' && typeof valueB === 'string') {
                return direction === 'desc' ? valueB.localeCompare(valueA) : valueA.localeCompare(valueB);
            }

            return direction === 'desc' ? (valueB - valueA) : (valueA - valueB);
        });
    }

    /** Redraws who rated the film; an open list of raters stays open and keeps the focus. */
    updateUserInfo(current, fresh) {
        const button = root => root.querySelector('.mc-raters-count');
        const isOpen = button(current)?.getAttribute('aria-expanded') === 'true';
        if (isOpen) button(fresh)?.setAttribute('aria-expanded', 'true');
        if (current.innerHTML === fresh.innerHTML) return;

        const focused = current.contains(document.activeElement) ? document.activeElement : null;
        const raterId = focused?.closest('.mc-rater-row')?.dataset.userId;
        const onName = focused?.matches('.mc-user-link');
        current.innerHTML = fresh.innerHTML;
        if (focused) {
            const row = raterId && [...current.querySelectorAll('.mc-rater-row')].find(item => item.dataset.userId === raterId);
            (row || (onName ? current.querySelector('.mc-user-link') : button(current)))?.focus({ preventScroll: true });
        }
        // The focus leaving the old markup closes the list.
        if (isOpen) button(current)?.setAttribute('aria-expanded', 'true');
    }

    /** @param {number} [from] - the cards before this one are on the page as they should be */
    renderMovies(from = 0) {
        const grid = this.elements.moviesGrid;
        if (!grid) return;
        
        if (this.filteredMovies.length === 0) {
            grid.innerHTML = ''; // Safe to clear if empty
            // «Nothing found» is said once every film has been looked through.
            if (this.isListComplete()) this.showEmptyState();
            else {
                this.hideEmptyState();
                if (this.retryBanner?.isConnected) this.page.showContent();
                else this.page.showLoader();
            }
            return;
        }
        
        this.hideEmptyState();
        this.page.showContent();
        
        // DOM Reconciliation (Diffing) to prevent flickering
        const existingCards = new Map();
        Array.from(grid.children).forEach(child => {
            if (child.nodeType === 1) { // Element node
                // Try rating ID first, then movie ID
                const key = child.getAttribute('data-movie-id') || child.getAttribute('data-rating-id');
                if (key) existingCards.set(key, child);
            }
        });

        // Use a document fragment for new items if we were clearing, but here we update in place
        // Actually, for list reconciliation, we can just iterate and insertBefore
        
        let currentIdx = from;
        
        const shown = this.filteredMovies.slice(from, this.shownCount);
        shown.forEach(movieData => {
            this._renderingCardIndex = currentIdx;
            const key = (movieData.movieId || movieData.movie?.kinopoiskId || movieData.id).toString();
            let card = existingCards.get(key);
            
            const currentSignature = this.buildRenderSignature(movieData);
            
            // If card doesn't exist (new item), create it
            if (!card) {
                card = this.createMovieCard(movieData);
                // Ensure the card has the ID for future diffing
                if (movieData.id) card.setAttribute('data-rating-id', movieData.id);
                if (movieData.movieId || movieData.kinopoiskId) {
                    card.setAttribute('data-movie-id', movieData.movieId || movieData.kinopoiskId);
                }
                this.renderedMoviesState.set(key, currentSignature);
            } else {
                existingCards.delete(key);
                
                // Compare with previous signature
                const oldSignature = this.renderedMoviesState.get(key);
                if (oldSignature === currentSignature) {
                    // Item is identical, skip DOM update
                    const childAtPosition = grid.children[currentIdx];
                    if (childAtPosition !== card) {
                        if (childAtPosition) {
                            grid.insertBefore(card, childAtPosition);
                        } else {
                            grid.appendChild(card);
                        }
                    }
                    currentIdx++;
                    return;
                }
                
                // Save the new state signature
                this.renderedMoviesState.set(key, currentSignature);
                
                // create a temporary new card to extract the latest enriched HTML
                const newCardHTML = this.createMovieCard(movieData);

                if (card.classList.contains('mc-is-loading') && !newCardHTML.classList.contains('mc-is-loading')) {
                    // A placeholder card (no title/poster yet) is replaced as a whole once the
                    // film metadata arrives; patching it piecemeal left loading-only markup behind.
                    if (movieData.id) newCardHTML.setAttribute('data-rating-id', movieData.id);
                    newCardHTML.setAttribute('data-movie-id', key);
                    card.replaceWith(newCardHTML);
                    card = newCardHTML;
                } else {
                    // What the card's menu is drawn from
                    for (const name of ['hasReview', 'editRating']) {
                        if (newCardHTML.dataset[name]) card.dataset[name] = newCardHTML.dataset[name];
                        else delete card.dataset[name];
                    }

                    // Update movie title if changed (cache → enriched)
                    const titleEl = card.querySelector('.mc-title');
                    const newTitleEl = newCardHTML.querySelector('.mc-title');
                    if (titleEl && newTitleEl) {
                        if (titleEl.textContent.trim() !== newTitleEl.textContent.trim()) {
                            titleEl.textContent = newTitleEl.textContent;
                            titleEl.title = newTitleEl.title;
                        }
                        if (!newTitleEl.classList.contains('mc-skeleton')) {
                            titleEl.classList.remove('mc-skeleton');
                        }
                    }

                    // The mark of a review comes and goes with the rating
                    const reviewMark = card.querySelector('.mc-review-indicator');
                    const newReviewMark = newCardHTML.querySelector('.mc-review-indicator');
                    if (reviewMark && !newReviewMark) reviewMark.remove();
                    else if (newReviewMark && !reviewMark) titleEl?.after(newReviewMark);

                    // Update movie poster if changed
                    const posterContainer = card.querySelector('.mc-poster-container');
                    const newPosterContainer = newCardHTML.querySelector('.mc-poster-container');
                    if (posterContainer && newPosterContainer && !newPosterContainer.classList.contains('mc-skeleton')) {
                        posterContainer.classList.remove('mc-skeleton');
                    }

                    const posterEl = card.querySelector('.mc-poster');
                    const newPosterEl = newCardHTML.querySelector('.mc-poster');
                    if (posterEl && newPosterEl) {
                        const newPosterSrc = newPosterEl.getAttribute('src');
                        if (posterEl.getAttribute('src') !== newPosterSrc) {
                            posterEl.src = newPosterSrc;
                            posterEl.alt = newPosterEl.alt;
                        }
                    }

                    // Update the line of the year and the genres
                    const factsEl = card.querySelector('.mc-meta-subtitle');
                    const newFactsEl = newCardHTML.querySelector('.mc-meta-subtitle');
                    if (factsEl && newFactsEl) {
                        const facts = newFactsEl.textContent.trim();
                        if (factsEl.textContent.trim() !== facts) factsEl.textContent = facts;
                        if (!newFactsEl.classList.contains('mc-skeleton')) factsEl.classList.remove('mc-skeleton');
                    }

                    // Update the ratings row as a whole: a value that arrives also changes the
                    // cell's look, and a card without any rating has a different row.
                    const ratingsRow = card.querySelector('.mc-ratings-row');
                    const newRatingsRow = newCardHTML.querySelector('.mc-ratings-row');
                    if (ratingsRow && newRatingsRow && ratingsRow.outerHTML !== newRatingsRow.outerHTML) {
                        ratingsRow.replaceWith(newRatingsRow);
                    }

                    // Update movie description
                    let descEl = card.querySelector('.mc-description');
                    const newDescEl = newCardHTML.querySelector('.mc-description');
                    if (newDescEl) {
                        if (descEl) {
                            if (descEl.textContent.trim() !== newDescEl.textContent.trim()) {
                                descEl.textContent = newDescEl.textContent;
                            }
                        } else {
                            factsEl?.insertAdjacentHTML('afterend', newDescEl.outerHTML);
                        }
                    } else if (descEl) {
                        descEl.remove();
                    }

                    // Update user info section (avatar, name, rating, raters count, raters popup)
                    const oldUserInfo = card.querySelector('.mc-user-info');
                    const newUserInfo = newCardHTML.querySelector('.mc-user-info');
                    if (oldUserInfo && newUserInfo) {
                        this.updateUserInfo(oldUserInfo, newUserInfo);
                    } else if (!oldUserInfo && newUserInfo) {
                        const contentEl = card.querySelector('.mc-content');
                        if (contentEl) {
                            contentEl.appendChild(newUserInfo.cloneNode(true));
                        }
                    } else if (oldUserInfo && !newUserInfo) {
                        oldUserInfo.remove();
                    }
                }
            }
            
            // Insert at correct position
            const childAtPosition = grid.children[currentIdx];
            
            if (childAtPosition !== card) {
                if (childAtPosition) {
                    grid.insertBefore(card, childAtPosition);
                } else {
                    grid.appendChild(card);
                }
            }
            
            currentIdx++;
        });
        
        // Remove any remaining cards (items that are no longer in the filtered list)
        if (!from) existingCards.forEach(card => card.remove());
        this.backfillProviderRatings(shown).catch(error => {
            console.warn('[RatingsPage] Provider rating backfill failed:', error?.message);
        });
    }

    /** The items of the card menu; films, people and reviews are links of their own. */
    setupGridEventListeners() {
        const grid = this.elements.moviesGrid;
        if (!grid) return;

        new MovieCardActions({
            getUser: () => this.currentUser,
            getMovie: movieId => this.findMovieData(movieId)?.movie || null
        }).bind(grid);
        grid.addEventListener('click', event => {
            const button = event.target.closest('[data-action="edit-rating"]');
            if (button) this.editRating(button.closest('.movie-card-component').dataset.movieId);
        });
    }

    createMovieCard(movieData) {
        // Enrich user data with correct photo from profile
        const enrichedData = {
            ...movieData,
            userPhoto: this.getUserPhoto(movieData.userId || movieData.uid, movieData.userPhoto),
            userDisplayName: this.getDisplayNameForUser(
                movieData.userId || movieData.uid,
                movieData.userDisplayName,
                movieData.userName,
                movieData.userEmail
            )
        };
        
        if (enrichedData.allRaters) {
            enrichedData.allRaters = enrichedData.allRaters.map(r => ({
                ...r,
                userPhoto: this.getUserPhoto(r.userId || r.uid, r.userPhoto),
                userDisplayName: this.getDisplayNameForUser(r.userId || r.uid, r.userDisplayName, r.userName, r.userEmail)
            }));
        }

        // Clean titles
        if (enrichedData.name) enrichedData.name = Utils.cleanTitle(enrichedData.name);
        if (enrichedData.movie && enrichedData.movie.name) enrichedData.movie.name = Utils.cleanTitle(enrichedData.movie.name);

        
        // Use the new MovieCard component
        const card = MovieCard.create(enrichedData, {
            lazyPoster: (this._renderingCardIndex ?? 0) >= 8,
            showUserInfo: true,
            // Only the signed-in user's own rating can be edited here
            showEditRating: this.getMyRating(movieData).rating > 0,
            userInfoLoading: this.isUserInfoLoading(movieData)
        });

        this.markRatingSources(card);

        card.setAttribute('data-movie-id', movieData.kinopoiskId || movieData.movieId || (movieData.movie && movieData.movie.kinopoiskId));

        return card;
    }

    /** Each score is named by its source's short sign; the full name stays in the tooltip. */
    markRatingSources(card) {
        for (const [source, sign] of [['kp', MovieCard.sourceSign('kp')], ['imdb', MovieCard.sourceSign('imdb')], ['avg', i18n.get('ratings.average_sign')]]) {
            const item = card.querySelector?.(`.mc-rating-${source}`)?.closest('.mc-rating-item');
            const label = item?.querySelector('.mc-rating-label');
            if (!label) continue;
            item.title = label.textContent.trim();
            label.className = `source-badge source-badge--${source}`;
            label.textContent = sign;
        }
    }

    findMovieData(movieId) {
        const id = Number(movieId);
        const matches = m => Number(m.movie?.kinopoiskId || m.movieId) === id;
        return this.filteredMovies.find(matches) || this.movies.find(matches) || null;
    }

    /**
     * The signed-in user's own rating for a card item. `rating`/`comment` on the item
     * describe the featured rater shown on the card, who may be someone else.
     */
    getMyRating(movieData) {
        if (Number.isFinite(movieData?.myRating)) {
            return {
                rating: movieData.myRating,
                comment: movieData.myComment || ''
            };
        }
        const uid = this.currentUser?.uid;
        const own = uid ? (movieData?.allRaters || []).find(r => r.userId === uid) : null;
        return {
            rating: Number(own?.rating) || 0,
            comment: Utils.normalizeRatingComment(own?.comment)
        };
    }

    /** Opens the shared rating dialog for the signed-in user's own rating of a card's film. */
    editRating(movieId) {
        // movieId arrives as a string from data attributes; findMovieData compares numerically
        const movieData = this.findMovieData(movieId);
        if (!movieData || !this.currentUser || typeof window.RatingDialog === 'undefined') return;

        // Edit the signed-in user's own rating, never the featured rater's values
        const personalRating = this.getMyRating(movieData);
        if (!personalRating.rating) return;

        const movie = movieData.movie;
        const theme = getRatingTheme(movie);
        window.RatingDialog.shared().open({
            movie,
            user: this.currentUser,
            service: firebaseManager.getRatingService(),
            theme,
            iconMarkup: getRatingIconMarkup(theme),
            episodeLink: this.getEpisodeRatingLink(movieData),
            // The card has no review and no document ID; the dialog reads both.
            known: { id: null, rating: personalRating.rating, comment: personalRating.comment },
            show: request => this.showRating(movie, request),
            onSaved: saved => this.adoptRatingId(movie, saved.id)
        });
    }

    isSeriesMovie(movie) {
        return Boolean(movie?.isSeries
            || ['tv-series', 'mini-series', 'animated-series', 'tv-show', 'tv'].includes(movie?.type || movie?.mediaType));
    }

    /**
     * Series get a link to Movie Details, which owns episode scores: only released
     * episodes from the TMDB season catalog can be rated there, and title ratings
     * here stay independent of episode scores.
     * @returns {string|null}
     */
    getEpisodeRatingLink(movieData) {
        const movieId = Number(movieData?.movieId || movieData?.movie?.kinopoiskId);
        if (!(movieId > 0) || !this.isSeriesMovie(movieData?.movie)) return null;
        const params = new URLSearchParams({ movieId: String(movieId) });
        return chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?${params.toString()}`);
    }

    /**
     * Puts the dialog's rating on its card before it is stored.
     * @param {Object} movie
     * @param {Object} request - from RatingDialog
     * @returns {Function} takes it off that card again
     */
    showRating(movie, request) {
        const { rating, comment } = request;
        const uid = this.currentUser.uid;
        const userProfile = this.userProfilesMap.get(String(uid)) || null;
        const displayName = Utils.getDisplayName(userProfile, this.currentUser);
        const photoURL = userProfile?.photoURL || this.currentUser.photoURL || '';
        const movieId = Number(movie.kinopoiskId || movie.movieId);

        // Rollback restores only this card, so pages or live updates that arrive
        // while the write is in flight are kept.
        let backupItem = null;

        const movieIndex = this.movies.findIndex(m => Number(m.movie?.kinopoiskId || m.movieId) === movieId);
        if (movieIndex > -1) {
            const movieItem = this.movies[movieIndex];
            backupItem = this.cloneMovieItem(movieItem);
            // Mirrors aggregateMovieRatings: only a changed score moves the film's
            // lastRatingUpdatedAt. A comment-only edit keeps the card in place, as it
            // will be after a reload.
            const scoreChanged = this.getMyRating(movieItem).rating !== rating;
            // The saved rating becomes the card's featured rating
            movieItem.userId = uid;
            movieItem.userName = displayName;
            movieItem.userDisplayName = displayName;
            movieItem.userPhoto = photoURL;
            movieItem.rating = rating;
            movieItem.comment = comment;
            movieItem.myRating = rating;
            movieItem.myComment = comment;
            movieItem.allRaters = movieItem.allRaters || [];
            movieItem.updatedAt = new Date();
            if (scoreChanged) {
                movieItem.createdAt = new Date();
                if (movieItem.movie) movieItem.movie.lastRatingUpdatedAt = new Date();
                // The listener will report this change; the card is already up to date
                this.recentLocalEdits.set(String(movieId), Date.now());
            }

            const raterIndex = movieItem.allRaters.findIndex(r => r.userId === uid);
            // The mark follows the featured rating, which is now this one
            const hasReview = Boolean(request.reviewChanged
                ? request.review
                : movieItem.allRaters[raterIndex]?.hasReview);
            movieItem.hasReview = hasReview;
            if (raterIndex > -1) {
                movieItem.allRaters[raterIndex].rating = rating;
                movieItem.allRaters[raterIndex].comment = comment;
                movieItem.allRaters[raterIndex].hasReview = hasReview;
                movieItem.allRaters[raterIndex].updatedAt = new Date();
            } else {
                movieItem.allRaters.push({
                    userId: uid,
                    userName: displayName,
                    userPhoto: photoURL,
                    movieId: movieId,
                    rating: rating,
                    comment: comment,
                    hasReview,
                    createdAt: new Date(),
                    updatedAt: new Date()
                });
            }
            const sum = movieItem.allRaters.reduce((acc, r) => acc + r.rating, 0);
            movieItem.averageRating = Math.round((sum / movieItem.allRaters.length) * 10) / 10;
            movieItem.ratingsCount = movieItem.allRaters.length;
        } else {
            this.recentLocalEdits.set(String(movieId), Date.now());
            const newMovieItem = {
                id: `opt_${Date.now()}`,
                movieId: movieId,
                rating: rating,
                comment: comment,
                hasReview: Boolean(request.review),
                createdAt: new Date(),
                updatedAt: new Date(),
                allRaters: [
                    {
                        userId: uid,
                        userName: displayName,
                        userPhoto: photoURL,
                        movieId: movieId,
                        rating: rating,
                        comment: comment,
                        createdAt: new Date(),
                        updatedAt: new Date()
                    }
                ],
                myRating: rating,
                myComment: comment,
                averageRating: rating,
                ratingsCount: 1,
                movie
            };
            this.movies.unshift(newMovieItem);
        }

        this.applyFilters();
        return () => this.rollbackRating(movieId, backupItem);
    }

    /** A card added by showRating() has a temporary ID until its rating is stored. */
    adoptRatingId(movie, ratingId) {
        const movieData = this.findMovieData(movie.kinopoiskId || movie.movieId);
        if (String(movieData?.id).startsWith('opt_')) movieData.id = ratingId;
    }

    /** Copy of a card item deep enough to undo the optimistic edit in showRating(). */
    cloneMovieItem(item) {
        return {
            ...item,
            movie: item.movie ? { ...item.movie } : item.movie,
            allRaters: Array.isArray(item.allRaters) ? item.allRaters.map(rater => ({ ...rater })) : item.allRaters
        };
    }

    /** Undo one failed optimistic rating: restore the card's backup, or drop a new card. */
    rollbackRating(movieId, backupItem) {
        const key = String(movieId);
        this.recentLocalEdits.delete(key);
        const index = this.movies.findIndex(m => Number(m.movie?.kinopoiskId || m.movieId) === Number(movieId));
        if (index > -1) {
            if (backupItem) {
                this.movies[index] = backupItem;
            } else {
                this.movies.splice(index, 1);
            }
        }
        this.renderedMoviesState.delete(key);
        this.applyFilters();
    }

    showEmptyState() {
        this.page.showContent();
        if (this.elements.emptyState) this.elements.emptyState.style.display = 'flex';
    }

    hideEmptyState() {
        if (this.elements.emptyState) this.elements.emptyState.style.display = 'none';
    }

    clearFilters() {
        this.filters = {
            search: '',
            genre: '',
            year: '',
            avgRatingFrom: 1.0,
            avgRatingTo: 10.0,
            user: '',
            myRating: '',
            sort: 'date-desc'
        };
        
        if (this.elements.movieSearchInput) this.elements.movieSearchInput.value = '';
        this.updateDropdownValue('genreFilter', '');
        this.updateDropdownValue('yearFilter', '');
        this.updateDropdownValue('userFilter', '');
        this.updateDropdownValue('myRatingFilter', '');
        this.updateDropdownValue('sortFilter', this.filters.sort);

        // Reset slider
        if (this.elements.avgRatingFrom) this.elements.avgRatingFrom.value = 1.0;
        if (this.elements.avgRatingTo) this.elements.avgRatingTo.value = 10.0;
        this.avgRangeControl?.syncFromNative();
        const event = new Event('input');
        this.elements.avgRatingFrom?.dispatchEvent(event);
        this.applyChoice();
    }

    debounceFilter() {
        clearTimeout(this.searchTimeout);
        this.searchTimeout = setTimeout(() => this.applyChoice(), 150);
    }

    /** The line over the list and the loader at its end: how many films are shown, and whether more are looked for. */
    updateResultsInfo() {
        const count = this.filteredMovies.length;
        const total = this.hasEveryFilm() ? this.movies.length : this.allFilms.total;
        const isPending = this.isListPending();
        const isFiltered = this.hasClientFilters() || this.isAvgRatingFilterActive();

        let line;
        if (this.isListComplete()) line = this.text('results.count', { count, total: Math.max(count, total) });
        else if (isPending && this.needsFullList()) line = this.text('results.loading_all', { count: this.movies.length });
        else if (isFiltered && (this.isLoading || this.loadingMore)) line = this.text('results.searching', { count });
        else if (!count && !this.retryBanner?.isConnected) line = this.text('results.loading');
        else if (isFiltered || !total) line = this.text('results.shown', { count });
        else line = this.text('results.count', { count, total: Math.max(count, total) });

        this.elements.resultsCount.textContent = line;
        this.elements.moreLoader.hidden = !this.loadingMore || isPending || !count;
    }

    setupViewToggle() {
        const buttons = [...document.querySelectorAll('.results-view-btn')];
        if (!buttons.length) return;
        let saved = 'grid';
        try {
            saved = localStorage.getItem('ratingsViewMode') === 'list' ? 'list' : 'grid';
        } catch {
            // Grid is the default view.
        }
        this.applyViewMode(saved);
        buttons.forEach(button => button.addEventListener('click', () => {
            this.applyViewMode(button.dataset.view);
            try {
                localStorage.setItem('ratingsViewMode', this.viewMode);
            } catch {
                // The choice still applies to this page view.
            }
        }));
    }

    applyViewMode(mode) {
        this.viewMode = mode === 'list' ? 'list' : 'grid';
        this.elements?.moviesGrid?.classList.toggle('movies-grid--list', this.viewMode === 'list');
        document.querySelectorAll('.results-view-btn').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.view === this.viewMode));
        });
    }

    // Local showLoading/showError/hideError removed in favor of this.page (PageStateManager)

    saveFiltersToStorage() {
        localStorage.setItem('ratingsPageFilters', JSON.stringify(this.filters));
        this.syncFiltersToUrl();
    }

    /** Short URL keys for the shareable filters; defaults are left out of the address. */
    static URL_FILTER_KEYS = Object.freeze({ search: 'q', genre: 'genre', year: 'year', user: 'user', myRating: 'my', sort: 'sort' });

    syncFiltersToUrl() {
        try {
            const url = new URL(window.location.href);
            for (const [field, key] of Object.entries(RatingsPageManager.URL_FILTER_KEYS)) {
                const value = String(this.filters[field] ?? '');
                const isDefault = field === 'sort' ? value === 'date-desc' : value === '';
                if (isDefault) url.searchParams.delete(key);
                else url.searchParams.set(key, value);
            }
            const from = Number(this.filters.avgRatingFrom);
            const to = Number(this.filters.avgRatingTo);
            if (from > 1 || to < 10) url.searchParams.set('avg', `${from.toFixed(1)}-${to.toFixed(1)}`);
            else url.searchParams.delete('avg');
            if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
        } catch {
            // The address is a convenience; filters still apply without it.
        }
    }

    /** Filters named in the address override the saved ones (shared links, reloads). */
    readFiltersFromUrl() {
        const params = new URLSearchParams(window.location.search);
        const filters = {};
        for (const [field, key] of Object.entries(RatingsPageManager.URL_FILTER_KEYS)) {
            if (params.has(key)) filters[field] = params.get(key);
        }
        const sortOptions = [...(this.elements?.sortFilter?.options || [])].map(option => option.value);
        if (filters.sort && sortOptions.length && !sortOptions.includes(filters.sort)) delete filters.sort;
        const avg = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(params.get('avg') || '');
        if (avg) {
            filters.avgRatingFrom = Number(avg[1]);
            filters.avgRatingTo = Number(avg[2]);
        }
        return filters;
    }

    loadFiltersFromStorage() {
        let saved = {};
        const savedFilters = localStorage.getItem('ratingsPageFilters');
        if (savedFilters) {
            try {
                saved = JSON.parse(savedFilters) || {};
            } catch (error) {
                console.warn('Failed to load saved filters:', error);
            }
        }
        const fromUrl = this.readFiltersFromUrl();
        if (Object.keys(saved).length || Object.keys(fromUrl).length) {
            this.filters = { ...this.filters, ...saved, ...fromUrl };
            this.restoreFilterUI();
        }
    }

    restoreFilterUI() {
        if (this.elements.movieSearchInput) this.elements.movieSearchInput.value = this.filters.search;
        if (this.elements.genreFilter) {
            this.elements.genreFilter.value = this.filters.genre;
            this.updateDropdownValue('genreFilter', this.filters.genre);
        }
        if (this.elements.yearFilter) {
            this.elements.yearFilter.value = this.filters.year;
            this.updateDropdownValue('yearFilter', this.filters.year);
        }
        // Average rating range slider (the old code targeted a non-existent
        // avgRatingFilter element, so a saved range was applied but shown as 1–10)
        const clampRating = (value, fallback) => {
            const number = parseFloat(value);
            return Number.isFinite(number) ? Math.min(10, Math.max(1, number)) : fallback;
        };
        const from = clampRating(this.filters.avgRatingFrom, 1.0);
        const to = clampRating(this.filters.avgRatingTo, 10.0);
        this.filters.avgRatingFrom = Math.min(from, to);
        this.filters.avgRatingTo = Math.max(from, to);
        if (this.elements.avgRatingFrom) this.elements.avgRatingFrom.value = this.filters.avgRatingFrom;
        if (this.elements.avgRatingTo) this.elements.avgRatingTo.value = this.filters.avgRatingTo;
        this.avgRangeControl?.syncFromNative();
        if (this.elements.userFilter) {
            this.elements.userFilter.value = this.filters.user;
            this.updateDropdownValue('userFilter', this.filters.user);
        }
        if (this.elements.myRatingFilter) {
            if (!this.parseMyRatingRange(this.filters.myRating)) this.filters.myRating = '';
            this.elements.myRatingFilter.value = this.filters.myRating;
            this.updateDropdownValue('myRatingFilter', this.filters.myRating);
        }
        if (this.elements.sortFilter) {
            this.elements.sortFilter.value = this.filters.sort;
        }
        // Label shows the sort in effect (fixed to average rating under a saved range)
        this.updateSortFilterUIState();
    }

    escapeHtml(text) {
        if (typeof Utils !== 'undefined' && Utils.escapeHtml) {
            return Utils.escapeHtml(text);
        }
        
        return String(text ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    toggleFilters() {
        const isCollapsed = this.elements.toggleFiltersBtn.getAttribute('aria-expanded') === 'true';
        this.showFilters(!isCollapsed);
        localStorage.setItem('ratingsFiltersCollapsed', isCollapsed);
    }

    /** Without a choice of the user's the panel is open, and folded in a narrow window (ratings.css). */
    loadFiltersCollapseState() {
        const saved = localStorage.getItem('ratingsFiltersCollapsed');
        if (saved) this.showFilters(saved !== 'true');
        else this.elements.toggleFiltersBtn?.setAttribute('aria-expanded', String(!matchMedia('(max-width: 640px)').matches));
    }

    showFilters(isOpen) {
        this.elements.filtersSection?.classList.toggle('collapsed', !isOpen);
        this.elements.filtersSection?.classList.toggle('expanded', isOpen);
        this.elements.toggleFiltersBtn?.setAttribute('aria-expanded', String(isOpen));
    }
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    window.ratingsPage = new RatingsPageManager();
});
