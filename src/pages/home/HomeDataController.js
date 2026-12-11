/**
 * HomeDataController - Data Aggregation Layer for Home Page
 * Handles all service requests, API fetching, and data preparation without any DOM manipulation.
 */

// Two screens of a seven-poster row; the rest is behind «Все закладки».
const HOME_PERSONAL_PREVIEW_LIMIT = 14;
const HOME_COMMUNITY_TOP_LIMIT = 5;
// Candidate pool for the weighted community ranking; a plain avgRating sort
// lets a single 10/10 vote outrank widely rated films.
const HOME_COMMUNITY_POOL_SIZE = 24;
const HOME_COMMUNITY_PRIOR_VOTES = 5;
// Fixed prior mean: the candidate pools are biased towards high averages, so
// their own mean would let single-vote films keep winning.
const HOME_COMMUNITY_PRIOR_MEAN = 7;
const HOME_FAVORITES_REUSE_MS = 30 * 1000;
// v2 ignores previews that may have captured a conflicting legacy nested ID.
const HOME_PERSONAL_CACHE_PREFIX = 'home_personal_preview_v2_';
const HOME_PERSONAL_REVISION_PREFIX = 'home_personal_preview_revision_';
const HOME_PERSONAL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const HOME_RATING_STATS_TTL_MS = 5 * 60 * 1000;
const HOME_RATING_STATS_CACHE_PREFIX = 'home_rating_stats_v1_';
const HOME_PROGRESS_STORAGE_PREFIX = 'watching_progress_';
// Community picks are the same for every user; reading both candidate pools
// (~49 documents) on every visit cost ten times the original 5 reads.
const HOME_COMMUNITY_CACHE_KEY = 'home_community_top_v2';
// v1 held four picks; it goes once v2 is written.
const HOME_COMMUNITY_LEGACY_KEYS = Object.freeze(['home_community_top_v1']);
const HOME_COMMUNITY_TTL_MS = 30 * 60 * 1000;
// "Because you rated": newest ratings scanned for a seed, and seeds tried in turn.
const HOME_BECAUSE_RATINGS_WINDOW = 20;
const HOME_BECAUSE_MAX_SEEDS = 3;

function homeTimestampMs(value) {
    if (!value) return 0;
    if (typeof value === 'number') return value;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.toDate === 'function') return value.toDate().getTime();
    if (typeof value.seconds === 'number') return value.seconds * 1000;
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
}

class HomeDataController {
    /**
     * @param {Object} [firebaseManager] - Instance of FirebaseManager
     */
    constructor(firebaseManager = window.firebaseManager) {
        this.firebaseManager = firebaseManager;
        this.servicesOwner = undefined;
        this.favoriteListsRequest = null;
        this.personalCacheEpochs = new Map();
        this.personalCacheWrites = new Map();
        this.initServices();
    }

    /**
     * Initialize service references once per Firebase manager. Recreating
     * services on every fetch dropped their in-flight deduplication state.
     */
    initServices() {
        const fm = this.firebaseManager || window.firebaseManager;
        if (this.servicesOwner === (fm || null)) return;
        this.servicesOwner = fm || null;

        this.kinopoiskService = fm?.getKinopoiskService?.() || (typeof KinopoiskService !== 'undefined' ? new KinopoiskService() : null);
        this.tmdbService = typeof TMDBService !== 'undefined' ? new TMDBService() : null;
        this.homeCacheService = fm?.getHomeCacheService?.() || (typeof HomeCacheService !== 'undefined' ? new HomeCacheService(fm) : null);
        this.homeMovieNavigationService = this.homeMovieNavigationService
            || (typeof HomeMovieNavigationService !== 'undefined'
                ? new HomeMovieNavigationService({ kinopoiskService: this.kinopoiskService })
                : null);
        this.favoriteService = fm?.getFavoriteService?.() || (typeof FavoriteService !== 'undefined' && fm ? new FavoriteService(fm) : null);
        this.movieCacheService = fm?.getMovieCacheService?.() || (typeof MovieCacheService !== 'undefined' && fm ? new MovieCacheService(fm) : null);
        this.profileService = (typeof ProfileService !== 'undefined' && fm) ? new ProfileService(fm) : null;
    }

    /**
     * Check if user is currently authenticated
     * @returns {Object|null}
     */
    getCurrentUser() {
        const fm = this.firebaseManager || window.firebaseManager;
        return fm?.getCurrentUser?.() || fm?.user || fm?.auth?.currentUser || null;
    }

    /**
     * Ensure Firebase Auth session is ready before proceeding
     * @param {number} [timeoutMs=1000]
     * @returns {Promise<Object|null>}
     */
    async ensureAuthReady(timeoutMs = 1000) {
        const fm = this.firebaseManager || window.firebaseManager;
        if (fm?.waitForAuthReady) {
            return await fm.waitForAuthReady(timeoutMs);
        }
        return this.getCurrentUser();
    }

    /**
     * Normalize a discovery payload into the shape the renderer expects.
     * @param {Object} data
     * @returns {Object}
     */
    normalizeDiscovery(data = {}) {
        const animeList = Array.isArray(data.anime) ? data.anime : (Array.isArray(data.shows) ? data.shows : []);
        return {
            featured: Array.isArray(data.featured) ? data.featured : [],
            films: Array.isArray(data.films) ? data.films : [],
            series: Array.isArray(data.series) ? data.series : [],
            cartoons: Array.isArray(data.cartoons) ? data.cartoons : [],
            anime: animeList,
            shows: animeList,
            // Sections a cold load has not ranked yet (see fetchDiscoveryShowcase).
            ...(Array.isArray(data.pending) && data.pending.length ? { pending: [...data.pending] } : {})
        };
    }

    /**
     * Fetch discovery showcase data (Featured, Films, Series, Cartoons, Shows)
     * @param {Object} [options]
     * @param {Function} [options.onPartial] - on a cold load, called once with the sections
     *   that are ready before the rest; `pending` names the ones still loading. Those
     *   sections do not change in the final answer.
     * @returns {Promise<Object>} Normalized sections, plus `refreshPromise`
     *   resolving to fresh normalized sections when cached data was stale.
     */
    async fetchDiscoveryShowcase(options = {}) {
        this.initServices();

        if (!this.homeCacheService) {
            throw new Error('Required discovery service (HomeCacheService) is not available');
        }

        const result = await this.homeCacheService.getDiscoveryData(null, {
            tmdbOnly: true,
            // Titles come from TMDB in the interface language.
            locale: (typeof window !== 'undefined' && window.i18n?.currentLocale) || 'ru',
            ...(typeof options.onPartial === 'function'
                ? { onPartial: partial => options.onPartial(this.normalizeDiscovery(partial || {})) }
                : {})
        });

        return {
            ...this.normalizeDiscovery(result?.data || {}),
            isStale: !!result?.isStale,
            refreshPromise: result?.refreshPromise
                ? result.refreshPromise.then(fresh => this.normalizeDiscovery(fresh || {}))
                : null
        };
    }

    /**
     * @param {Object} item
     * @param {Object} [options] - `reportFailure: true` answers `{ failed }` for a search
     *   that did not finish, instead of the null of a film that is not on Kinopoisk.
     */
    async resolveHomeMovie(item, options = {}) {
        this.initServices();
        return this.homeMovieNavigationService?.resolve(item, options) || null;
    }

    /**
     * The Kinopoisk ID this browser has already verified for a Home card, without a search.
     * @param {Object} item
     * @returns {Promise<number>} 0 when it is not known yet
     */
    async findKnownHomeMovieId(item) {
        this.initServices();
        try {
            return Number(await this.homeMovieNavigationService?.findKnownMapping?.(item)) || 0;
        } catch {
            return 0;
        }
    }

    /**
     * Kinopoisk IDs of the user's «Буду смотреть», from the lists the personal tier reads.
     * @param {string} uid
     * @returns {Promise<Set<number>|null>} null when the list could not be read
     */
    async getWatchlistMovieIds(uid) {
        this.initServices();
        if (!uid || !this.favoriteService) return null;
        const lists = await this.getFavoriteLists(uid);
        if (lists.watchlistFailed) return null;
        return new Set(lists.watchlist
            .map(item => Number(item?.movieId || item?.kinopoiskId))
            .filter(id => Number.isSafeInteger(id) && id > 0));
    }

    resolveUid(userParam) {
        if (typeof userParam === 'string') return userParam;
        if (userParam && userParam.uid) return userParam.uid;
        if (userParam === null || userParam === undefined) return this.getCurrentUser()?.uid || null;
        return null;
    }

    clearFavoriteLists(uid) {
        if (!uid || this.favoriteListsRequest?.uid === uid) this.favoriteListsRequest = null;
    }

    // Store only preview fields, never bookmark notes or authentication data.
    compactPersonalPreview(uid, data) {
        if (!uid || !data?.isAuthenticated || data.userId !== uid) return null;
        if (!Array.isArray(data.watching) || !Array.isArray(data.watchlist)) return null;
        const fields = ['id', 'movieId', 'kinopoiskId', 'tmdbId', 'imdbId', 'isTmdbOnly',
            'name', 'movieTitle', 'title', 'alternativeName', 'originalTitle', 'originalName',
            'original_title', 'original_name', 'movieTitleEn', 'englishTitle', 'nameEn',
            'englishName', 'searchTitle', 'posterUrl', 'posterPath', 'poster', 'year',
            'releaseYear', 'releaseDate', 'release_date', 'mediaType', 'type', 'kpRating',
            'ratingKp', 'imdbRating', 'ratingImdb', 'rating', 'avgRating', 'averageRating',
            'ratingsCount', 'ratingId', 'backdropUrl', 'movieLength'];
        const project = item => {
            if (!item || typeof item !== 'object') return null;
            const result = {};
            for (const field of fields) {
                const value = item[field];
                if (typeof value === 'string' || typeof value === 'boolean'
                    || (typeof value === 'number' && Number.isFinite(value))) result[field] = value;
            }
            if (Array.isArray(item.genres)) {
                result.genres = item.genres.slice(0, 20).map(genre =>
                    typeof genre === 'string' ? genre : { name: String(genre?.name || genre?.genre || '') });
            }
            if (item.movie) result.movie = project(item.movie);
            if (item.watchProgress) {
                result.watchProgress = {};
                for (const field of ['season', 'episode', 'timestamp', 'duration', 'updatedAt']) {
                    const value = Number(item.watchProgress[field]);
                    if (Number.isFinite(value)) result.watchProgress[field] = value;
                }
            }
            return result;
        };
        const watching = data.watching.slice(0, HOME_PERSONAL_PREVIEW_LIMIT).map(project).filter(Boolean);
        const watchlist = data.watchlist.slice(0, HOME_PERSONAL_PREVIEW_LIMIT).map(project).filter(Boolean);
        const total = (value, items) => Math.max(items.length,
            Number.isFinite(Number(value)) ? Math.floor(Number(value)) : items.length);
        return {
            isAuthenticated: true, userId: uid, watching, watchlist,
            watchingTotal: total(data.watchingTotal, watching),
            watchlistTotal: total(data.watchlistTotal, watchlist),
            hasContent: watching.length > 0 || watchlist.length > 0
        };
    }

    async getPersonalRevision(uid) {
        return this.readStorage(`${HOME_PERSONAL_REVISION_PREFIX}${uid}`);
    }

    async getPersonalPreview(uid) {
        const epoch = this.personalCacheEpochs.get(uid) || 0;
        const [cached, revision] = await Promise.all([
            this.readStorage(`${HOME_PERSONAL_CACHE_PREFIX}${uid}`), this.getPersonalRevision(uid)
        ]);
        if (epoch !== (this.personalCacheEpochs.get(uid) || 0)) return null;
        const age = Date.now() - Number(cached?.timestamp);
        if (cached?.schemaVersion !== 2 || cached.userId !== uid || age < 0
            || !Number.isFinite(age) || age >= HOME_PERSONAL_CACHE_TTL_MS
            || (cached.revision || null) !== revision) return null;
        return this.compactPersonalPreview(uid, cached.data);
    }

    async savePersonalPreview(uid, data, revision = undefined) {
        const preview = this.compactPersonalPreview(uid, data);
        if (!preview || data.loadFailed || data.partialFailure) return;
        const epoch = this.personalCacheEpochs.get(uid) || 0;
        const expectedRevision = revision === undefined ? await this.getPersonalRevision(uid) : revision;
        const previous = this.personalCacheWrites.get(uid) || Promise.resolve();
        const write = previous.then(async () => {
            if (epoch !== (this.personalCacheEpochs.get(uid) || 0)
                || expectedRevision !== await this.getPersonalRevision(uid)) return;
            await this.writeStorage(`${HOME_PERSONAL_CACHE_PREFIX}${uid}`, {
                schemaVersion: 2, userId: uid, timestamp: Date.now(), revision: expectedRevision, data: preview
            });
        });
        this.personalCacheWrites.set(uid, write);
        await write;
        if (this.personalCacheWrites.get(uid) === write) this.personalCacheWrites.delete(uid);
    }

    async invalidatePersonalPreview(uid) {
        if (!uid) return;
        this.personalCacheEpochs.set(uid, (this.personalCacheEpochs.get(uid) || 0) + 1);
        this.clearFavoriteLists(uid);
        await this.personalCacheWrites.get(uid);
        try {
            await chrome.storage.local.remove([`${HOME_PERSONAL_CACHE_PREFIX}${uid}`]);
        } catch {
            // Cache invalidation must not block authentication or rendering.
        }
    }

    /**
     * Load the user's watching and watchlist bookmarks once and share them
     * between the personal tier and dashboard counters.
     * @param {string} uid
     * @returns {Promise<{watching: Array, watchlist: Array}>}
     */
    getFavoriteLists(uid) {
        const cached = this.favoriteListsRequest;
        if (cached && cached.uid === uid && Date.now() - cached.createdAt < HOME_FAVORITES_REUSE_MS) {
            return cached.promise;
        }

        const read = status => (this.favoriteService
            ? this.favoriteService.getFavorites(uid, status, 'createdAt', 'desc', { throwOnError: true })
            : Promise.resolve([]));

        const promise = (async () => {
            const [watchingRes, watchlistRes] = await Promise.allSettled([read('watching'), read('plan_to_watch')]);
            const lists = {
                watching: (watchingRes.status === 'fulfilled' && Array.isArray(watchingRes.value)) ? watchingRes.value : [],
                watchlist: (watchlistRes.status === 'fulfilled' && Array.isArray(watchlistRes.value)) ? watchlistRes.value : [],
                watchingFailed: watchingRes.status === 'rejected',
                watchlistFailed: watchlistRes.status === 'rejected'
            };
            // Failed reads must not be reused: the next render retries them.
            if ((lists.watchingFailed || lists.watchlistFailed) && this.favoriteListsRequest?.promise === promise) {
                this.favoriteListsRequest = null;
            }
            return lists;
        })();

        this.favoriteListsRequest = { uid, createdAt: Date.now(), promise };
        return promise;
    }

    /**
     * Read local playback progress for the given bookmarks in one storage call.
     * @param {Array<Object>} items
     * @returns {Promise<Object>} Map of movieId -> progress record
     */
    async getWatchingProgress(items = []) {
        const ids = items
            .map(item => item?.movieId || item?.kinopoiskId)
            .filter(id => id !== null && id !== undefined && id !== '')
            .map(String);
        if (ids.length === 0) return {};
        try {
            // Positions saved by the TV app or another browser arrive through the cloud copy.
            if (typeof ProgressService !== 'undefined') {
                this.progressService = this.progressService || new ProgressService();
                await this.progressService.syncAllFromCloud().catch(() => {});
            }
            const keys = ids.map(id => `${HOME_PROGRESS_STORAGE_PREFIX}${id}`);
            const stored = await chrome.storage.local.get(keys);
            const progress = {};
            ids.forEach(id => {
                const record = stored?.[`${HOME_PROGRESS_STORAGE_PREFIX}${id}`];
                if (record && typeof record === 'object') progress[id] = record;
            });
            return progress;
        } catch {
            return {};
        }
    }

    /**
     * "Continue watching" is ordered by the latest playback, then by the
     * latest bookmark change, instead of by when the title was bookmarked.
     * @param {Array<Object>} items
     * @param {Object} progress
     * @returns {Array<Object>}
     */
    sortByRecentActivity(items, progress) {
        const activity = item => {
            const id = String(item?.movieId || item?.kinopoiskId || '');
            return Math.max(
                homeTimestampMs(progress[id]?.updatedAt),
                homeTimestampMs(item?.updatedAt),
                homeTimestampMs(item?.createdAt)
            );
        };
        return [...items].sort((a, b) => activity(b) - activity(a));
    }

    /**
     * Fetch personal tier data (Watching and Watchlist/Plan to watch)
     * @param {string|Object} [userParam] - User ID string or User object
     * @returns {Promise<Object>}
     */
    async fetchPersonalData(userParam = null) {
        this.initServices();
        const uid = this.resolveUid(userParam);

        if (!uid) {
            return {
                isAuthenticated: false,
                watching: [],
                watchingTotal: 0,
                watchlist: [],
                watchlistTotal: 0
            };
        }

        const lists = await this.getFavoriteLists(uid);
        if (lists.watchingFailed && lists.watchlistFailed) {
            return {
                isAuthenticated: true,
                userId: uid,
                loadFailed: true,
                watching: [],
                watchingTotal: 0,
                watchlist: [],
                watchlistTotal: 0,
                hasContent: false
            };
        }

        const progress = await this.getWatchingProgress(lists.watching);
        const watching = this.sortByRecentActivity(lists.watching, progress)
            .slice(0, HOME_PERSONAL_PREVIEW_LIMIT)
            .map(item => {
                const record = progress[String(item?.movieId || item?.kinopoiskId || '')];
                return record ? { ...item, watchProgress: record } : item;
            });
        await this.addWatchingArtwork(watching);
        const watchingAll = lists.watching;
        const watchlistAll = lists.watchlist;
        const watchlist = watchlistAll.slice(0, HOME_PERSONAL_PREVIEW_LIMIT);

        return {
            ...this.compactPersonalPreview(uid, {
                isAuthenticated: true, userId: uid, watching, watchlist,
                watchingTotal: watchingAll.length, watchlistTotal: watchlistAll.length
            }),
            watchingFailed: lists.watchingFailed,
            watchlistFailed: lists.watchlistFailed,
            partialFailure: lists.watchingFailed || lists.watchlistFailed
        };
    }

    /**
     * «Продолжить просмотр» shows a wide frame and, for films, how much is left. Both come
     * from the film's copy in this browser's movie cache (the film page saved it), so this
     * costs no request; a film without a copy keeps its poster.
     * @param {Object[]} items - watching bookmarks, changed in place
     */
    async addWatchingArtwork(items = []) {
        const movieCache = this.firebaseManager?.getMovieCacheService?.();
        if (!items.length || typeof movieCache?.getLocalCachedMovies !== 'function') return;
        try {
            const ids = items.map(item => item?.movieId || item?.kinopoiskId).filter(Boolean).map(String);
            const cached = await movieCache.getLocalCachedMovies(ids);
            items.forEach(item => {
                const movie = cached?.[String(item?.movieId || item?.kinopoiskId || '')];
                if (!movie) return;
                const backdrop = movie.backdropUrl || movie.backdrop?.url || movie.backdrop;
                if (typeof backdrop === 'string' && /^https:\/\//.test(backdrop)) item.backdropUrl = backdrop;
                const minutes = Number(movie.movieLength || movie.duration);
                if (Number.isFinite(minutes) && minutes > 0) item.movieLength = minutes;
            });
        } catch {
            // Artwork is decoration: the poster stays.
        }
    }

    async readStorage(key) {
        try {
            const result = await chrome.storage.local.get([key]);
            return result?.[key] ?? null;
        } catch {
            return null;
        }
    }

    async writeStorage(key, value) {
        try {
            await chrome.storage.local.set({ [key]: value });
        } catch {
            // Statistics cache is an optimization only.
        }
    }

    /**
     * Rating statistics read every rating document of the user, so Home keeps
     * a short-lived local copy instead of repeating that scan on every visit.
     * @param {string} uid
     * @returns {Promise<{totalRatings: number, averageRating: number}|null>}
     */
    async getRatingStatistics(uid) {
        const cacheKey = `${HOME_RATING_STATS_CACHE_PREFIX}${uid}`;
        const cached = await this.readStorage(cacheKey);
        if (cached && Date.now() - Number(cached.timestamp || 0) < HOME_RATING_STATS_TTL_MS) {
            return cached.stats;
        }

        if (!this.profileService?.getRatingsStatistics) return cached?.stats || null;
        // A failed read must not be stored as zero ratings: it would show
        // «0 оценок» until the copy expires. Fall back to the last good copy.
        let stats;
        try {
            stats = await this.profileService.getRatingsStatistics(uid, { throwOnError: true });
        } catch (error) {
            if (cached?.stats) return cached.stats;
            throw error;
        }
        const compact = {
            totalRatings: Number(stats?.totalRatings) || 0,
            averageRating: Number(stats?.averageRating) || 0
        };
        await this.writeStorage(cacheKey, { timestamp: Date.now(), stats: compact });
        return compact;
    }

    /**
     * Rank community films by a Bayesian average so a handful of votes
     * cannot outrank films rated by many users.
     * @param {Array<Object>} movies
     * @param {number} limit
     * @returns {Array<Object>}
     */
    rankCommunityTop(movies = [], limit = HOME_COMMUNITY_TOP_LIMIT) {
        const rated = movies.filter(movie => Number(movie?.avgRating) > 0);
        if (rated.length === 0) return [];

        const globalMean = HOME_COMMUNITY_PRIOR_MEAN;
        const prior = HOME_COMMUNITY_PRIOR_VOTES;
        const score = movie => {
            const votes = Math.max(1, Number(movie.ratingsCount) || 1);
            return (votes * Number(movie.avgRating) + prior * globalMean) / (votes + prior);
        };

        return rated
            .map(movie => ({ movie, score: score(movie) }))
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map(entry => entry.movie);
    }

    /**
     * Community picks from two candidate pools, the highest averages and the
     * most rated films (ranking only the top averages missed widely rated
     * films), cached locally for every user of this browser.
     * @returns {Promise<Array<Object>>}
     */
    async getCommunityTop() {
        const cached = await this.readStorage(HOME_COMMUNITY_CACHE_KEY);
        if (cached && Array.isArray(cached.movies) && Date.now() - Number(cached.timestamp || 0) < HOME_COMMUNITY_TTL_MS) {
            return cached.movies;
        }
        if (!this.movieCacheService) return cached?.movies || [];

        const [topAverageRes, mostRatedRes] = await Promise.allSettled([
            this.movieCacheService.getMoviesByAvgRating({ sortBy: 'avgRating', sortDir: 'desc', limit: HOME_COMMUNITY_POOL_SIZE }),
            this.movieCacheService.getMostRatedMovies
                ? this.movieCacheService.getMostRatedMovies(HOME_COMMUNITY_POOL_SIZE)
                : Promise.resolve([])
        ]);
        const toArray = result => {
            if (result.status !== 'fulfilled') return [];
            return Array.isArray(result.value) ? result.value : (result.value?.movies || []);
        };
        const anyFailed = topAverageRes.status === 'rejected' || mostRatedRes.status === 'rejected';
        if (topAverageRes.status === 'rejected' && mostRatedRes.status === 'rejected') {
            return cached?.movies || [];
        }

        const communityById = new Map();
        [...toArray(topAverageRes), ...toArray(mostRatedRes)].forEach(movie => {
            if (movie?.id && !communityById.has(movie.id)) communityById.set(movie.id, movie);
        });
        const top = this.rankCommunityTop([...communityById.values()]);
        // A partial or empty answer is shown but not stored, so one bad read does
        // not leave «Пока нет оцененных фильмов» on Home for the whole TTL.
        if (anyFailed || top.length === 0) {
            return top.length ? top : (cached?.movies || []);
        }
        // Firestore Timestamps and other class instances become plain data.
        const storable = JSON.parse(JSON.stringify(top));
        await this.writeStorage(HOME_COMMUNITY_CACHE_KEY, { timestamp: Date.now(), movies: storable });
        try { await chrome.storage.local.remove([...HOME_COMMUNITY_LEGACY_KEYS]); } catch { /* an optimization only */ }
        return top;
    }

    /**
     * Fetch dashboard data (User Statistics and Community Top)
     * @param {string|Object|boolean} [userParam] - User ID string, User object, or false if logged out
     * @returns {Promise<Object>}
     */
    async fetchDashboardData(userParam = null) {
        this.initServices();
        const uid = this.resolveUid(userParam);

        if (!uid) {
            return {
                isAuthenticated: false,
                stats: null,
                communityTop: []
            };
        }

        const [ratingStatsRes, listsRes, communityRes] = await Promise.allSettled([
            this.getRatingStatistics(uid),
            this.getFavoriteLists(uid),
            this.getCommunityTop()
        ]);

        const ratingStats = ratingStatsRes.status === 'fulfilled' ? ratingStatsRes.value : null;
        const lists = listsRes.status === 'fulfilled' ? listsRes.value : null;
        const countOrDash = (failed, list) => (failed ? '—' : list.length);

        return {
            isAuthenticated: true,
            userId: uid,
            stats: (ratingStats || lists) ? {
                totalRatings: ratingStats ? ratingStats.totalRatings : '—',
                averageRating: ratingStats?.averageRating ? Number(ratingStats.averageRating).toFixed(1) : '—',
                watchingCount: lists ? countOrDash(lists.watchingFailed, lists.watching) : '—'
            } : null,
            communityTop: communityRes.status === 'fulfilled' ? communityRes.value : []
        };
    }

    /**
     * Recommendations seeded by the user's most recently added rating of 8 or higher.
     * Ratings are read newest first (`userId` + `createdAt desc`, an indexed query).
     * Rating documents carry only the Kinopoisk ID, so the title comes from the
     * movie cache and the TMDB identity from IdMappingService (movie, then tv).
     * Titles the user already rated are removed with one batched lookup of the
     * recommended IDs, not by scanning the user's whole history.
     * RecommendationService caches results for days, so repeat visits stay cheap.
     * @param {string} uid
     * @param {string} [locale]
     * @returns {Promise<{source: {kinopoiskId: number, name: string}, items: Object[]}|null>}
     */
    async getBecauseYouRated(uid, locale = 'ru') {
        this.initServices();
        const fm = this.firebaseManager || window.firebaseManager;
        const ratingService = fm?.getRatingService?.();
        const idMapping = fm?.getIdMappingService?.();
        if (!uid || !ratingService?.getAllRatings || !idMapping || typeof RecommendationService === 'undefined') return null;
        this.recommendationService ||= new RecommendationService({
            tmdbService: fm?.getTMDBService?.(),
            idMappingService: idMapping
        });

        const { ratings = [] } = await ratingService.getAllRatings(HOME_BECAUSE_RATINGS_WINDOW, null, uid) || {};
        const seeds = ratings
            .filter(rating => Number(rating?.rating) >= 8 && Number(rating?.movieId) > 0)
            .slice(0, HOME_BECAUSE_MAX_SEEDS);

        for (const seed of seeds) {
            const kinopoiskId = Number(seed.movieId);
            const cached = await this.movieCacheService?.getCachedMovie?.(kinopoiskId, { localOnly: true }).catch(() => null);
            const isSeries = Boolean(cached?.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv-show'].includes(cached?.type));
            let mapping = null;
            for (const mediaType of isSeries ? ['tv', 'movie'] : ['movie', 'tv']) {
                mapping = await idMapping.resolveTmdbIdByKinopoiskId(kinopoiskId, mediaType).catch(() => null);
                if (mapping?.tmdbId) break;
            }
            if (!mapping?.tmdbId) continue;

            const source = {
                ...(cached || {}),
                kinopoiskId,
                tmdbId: mapping.tmdbId,
                mediaType: mapping.mediaType || (isSeries ? 'tv' : 'movie')
            };
            const items = await this.recommendationService.getRecommendationsForMovie(source, {
                language: locale === 'en' ? 'en-US' : 'ru-RU',
                // The row scrolls sideways: twelve is nearly two screens of it at seven in view.
                targetCount: 12
            }).catch(() => []);
            // Already rated titles are not news; keep the row about discovery.
            const candidates = (items || []).filter(item => Number(item?.kinopoiskId) > 0);
            const rated = candidates.length && ratingService.getUserRatingsForMovies
                ? await ratingService.getUserRatingsForMovies(uid, candidates.map(item => Number(item.kinopoiskId))).catch(() => new Map())
                : new Map();
            const fresh = candidates.filter(item => !(Number(rated.get?.(String(Number(item.kinopoiskId)))?.rating) > 0));
            if (fresh.length) {
                return { source: { kinopoiskId, name: cached?.name || cached?.alternativeName || '' }, items: fresh };
            }
        }
        return null;
    }
}

if (typeof window !== 'undefined') {
    window.HomeDataController = HomeDataController;
}
