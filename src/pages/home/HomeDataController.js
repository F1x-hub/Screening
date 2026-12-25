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
const HOME_PROGRESS_STORAGE_PREFIX = 'watching_progress_';
// Community picks are the same for every user; reading both candidate pools
// (~49 documents) on every visit cost ten times the original 5 reads.
const HOME_COMMUNITY_CACHE_KEY = 'home_community_top_v2';
const HOME_COMMUNITY_TTL_MS = 30 * 60 * 1000;
// "Because you rated": newest ratings scanned for a seed, and seeds tried in turn.
const HOME_BECAUSE_RATINGS_WINDOW = 20;
const HOME_BECAUSE_MAX_SEEDS = 3;
// The row found last time; sign-out removes every `profile_cache_` key.
const HOME_BECAUSE_PREFIX = 'profile_cache_because_';
const HOME_BECAUSE_TTL_MS = 24 * 60 * 60 * 1000;
// The frames of «Продолжить просмотр», kept apart from the films' whole copies.
const HOME_ARTWORK_PREFIX = 'profile_cache_home_art_';
const HOME_ARTWORK_TTL_MS = 24 * 60 * 60 * 1000;

function homeTimestampMs(value) {
    if (!value) return 0;
    if (typeof value === 'number') return value;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.toDate === 'function') return value.toDate().getTime();
    if (typeof value.seconds === 'number') return value.seconds * 1000;
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
}

const homeFilmId = item => String(item?.movieId || item?.kinopoiskId || '');

class HomeDataController {
    /**
     * @param {Object} [firebaseManager] - Instance of FirebaseManager
     */
    constructor(firebaseManager = window.firebaseManager) {
        this.firebaseManager = firebaseManager;
        this.servicesOwner = undefined;
        this.artwork = { readAt: 0, films: {}, asked: new Set() };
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
        this.ratingService = fm?.getRatingService?.() || null;
        this.progressService = typeof ProgressService !== 'undefined' ? new ProgressService() : null;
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

    // ---------- the signed-in person ----------

    /**
     * What this browser keeps of a person, for the first frame of the page. A part it does not have is null.
     * @param {string} uid
     * @returns {Promise<{bookmarks: Object[]|null, ratings: Object[]|null, community: Object[]|null}>}
     */
    async readPerson(uid) {
        const [bookmarks, ratings, community, artwork] = await Promise.all([
            FavoriteService.readCopy('bookmarks', uid),
            this.ratingService.readKeptRatings(uid),
            this.readStorage(HOME_COMMUNITY_CACHE_KEY),
            this.readStorage(`${HOME_ARTWORK_PREFIX}${uid}`)
        ]);
        this.artwork = { readAt: 0, films: {}, ...artwork, asked: new Set() };
        return { bookmarks: bookmarks?.items || null, ratings: ratings?.ratings || null, community: community?.movies || null };
    }

    /**
     * The same parts asked from the database, each on its own: one that fails does not hold the others.
     * @param {string} uid
     * @returns {Object<string, Promise<Object[]|null>>} null means that the kept part holds
     */
    askPerson(uid) {
        // Positions saved by the TV app or another browser come into this browser's storage; they are private.
        this.firebaseManager.getVisitor().then(() => this.progressService?.syncAllFromCloud()).catch(() => {});
        return {
            bookmarks: this.favoriteService.refreshCopy(uid),
            ratings: this.ratingService.loadUserRatings(uid),
            community: this.getCommunityTop()
        };
    }

    /**
     * «Продолжить просмотр» and «Буду смотреть» of a person, as HomeRenderer draws them.
     * @param {string} uid
     * @param {Object[]} bookmarks - every bookmark of the person
     * @returns {Promise<Object>}
     */
    async getPersonalRows(uid, bookmarks) {
        const listOf = status => bookmarks.filter(item => item.status === status)
            .sort((a, b) => homeTimestampMs(b.createdAt) - homeTimestampMs(a.createdAt));
        const allWatching = listOf('watching');
        const allPlanned = listOf('plan_to_watch');
        const progress = await this.getWatchingProgress(allWatching);
        const watching = this.sortByRecentActivity(allWatching.filter(item => !ProgressService.isFilmOver(progress[homeFilmId(item)])), progress)
            .slice(0, HOME_PERSONAL_PREVIEW_LIMIT)
            .map(item => ({ ...item, ...this.artwork.films[homeFilmId(item)], watchProgress: progress[homeFilmId(item)] }));
        return {
            isAuthenticated: true,
            userId: uid,
            watching,
            watchlist: allPlanned.slice(0, HOME_PERSONAL_PREVIEW_LIMIT),
            watchingTotal: allWatching.length,
            watchlistTotal: allPlanned.length,
            hasContent: watching.length + allPlanned.length > 0
        };
    }

    /**
     * The line of the person's own numbers; «—» for one that is not known.
     * @param {Object[]|null} ratings
     * @param {Object[]|null} bookmarks
     */
    getOwnNumbers(ratings, bookmarks) {
        const scores = ratings && [...this.ratingService.scoresOf(ratings).values()];
        return {
            totalRatings: scores ? scores.length : '—',
            averageRating: scores?.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : '—',
            watchingCount: bookmarks ? bookmarks.filter(({ status }) => status === 'watching').length : '—'
        };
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
     * «Продолжить просмотр» shows a wide frame and, for films, how much is left. Both are in the film's whole
     * copy in this browser (the film page saved it), up to 150 KB each: they are read after the row is drawn
     * and kept in a small record for the next visits. A film without a copy keeps its poster.
     * @param {string} uid
     * @param {Object[]} items - the films of the row
     * @returns {Promise<boolean>} true when the row has something new to show
     */
    async findArtwork(uid, items) {
        const { artwork } = this;
        const isOld = Date.now() - artwork.readAt > HOME_ARTWORK_TTL_MS;
        const row = items.map(homeFilmId).filter(Boolean);
        const ids = row.filter(id => !artwork.asked.has(id) && (isOld || !artwork.films[id]));
        if (!ids.length) return false;
        ids.forEach(id => artwork.asked.add(id));
        const copies = await this.movieCacheService.getLocalCachedMovies(ids);
        const before = JSON.stringify(artwork.films);
        for (const id of ids) {
            const movie = copies[id];
            if (!movie) continue;
            const backdrop = movie.backdropUrl || movie.backdrop?.url || movie.backdrop;
            const minutes = Number(movie.movieLength || movie.duration);
            artwork.films[id] = {
                ...(typeof backdrop === 'string' && backdrop.startsWith('https://') ? { backdropUrl: backdrop } : {}),
                ...(minutes > 0 ? { movieLength: minutes } : {})
            };
        }
        if (isOld) artwork.readAt = Date.now();
        const films = Object.fromEntries(row.filter(id => artwork.films[id]).map(id => [id, artwork.films[id]]));
        void this.writeStorage(`${HOME_ARTWORK_PREFIX}${uid}`, { readAt: artwork.readAt, films });
        return JSON.stringify(artwork.films) !== before;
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
            // The copy only makes the next visit faster.
        }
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
     * @returns {Promise<Array<Object>>} rejects when the database does not answer and nothing is kept
     */
    async getCommunityTop() {
        const cached = await this.readStorage(HOME_COMMUNITY_CACHE_KEY);
        if (cached && Array.isArray(cached.movies) && Date.now() - Number(cached.timestamp || 0) < HOME_COMMUNITY_TTL_MS) {
            return cached.movies;
        }
        const pools = await Promise.allSettled([
            this.movieCacheService.getMoviesByAvgRating({ sortBy: 'avgRating', sortDir: 'desc', limit: HOME_COMMUNITY_POOL_SIZE }),
            this.movieCacheService.getMostRatedMovies(HOME_COMMUNITY_POOL_SIZE)
        ]);
        const failed = pools.filter(({ status }) => status === 'rejected');
        if (failed.length === pools.length) {
            if (cached?.movies) return cached.movies;
            throw failed[0].reason;
        }

        const communityById = new Map();
        pools.flatMap(({ value }) => (Array.isArray(value) ? value : value?.movies || [])).forEach(movie => {
            if (movie?.id && !communityById.has(movie.id)) communityById.set(movie.id, movie);
        });
        const top = this.rankCommunityTop([...communityById.values()]);
        // A partial or empty answer is shown but not stored, so one bad read does
        // not leave «Пока нет оцененных фильмов» on Home for the whole TTL.
        if (failed.length || top.length === 0) {
            return top.length ? top : (cached?.movies || []);
        }
        // Firestore Timestamps and other class instances become plain data.
        const storable = JSON.parse(JSON.stringify(top));
        await this.writeStorage(HOME_COMMUNITY_CACHE_KEY, { timestamp: Date.now(), movies: storable });
        return top;
    }

    // ---------- «Потому что вы оценили» ----------

    /** The films the row may start from, the newest first: up to three the person rated 8 or higher lately. */
    becauseSeeds(ratings) {
        return this.ratingService.newestFirst(ratings || [])
            .slice(0, HOME_BECAUSE_RATINGS_WINDOW)
            .filter(({ movieId, rating }) => Number(rating) >= 8 && Number(movieId) > 0)
            .slice(0, HOME_BECAUSE_MAX_SEEDS)
            .map(({ movieId }) => Number(movieId));
    }

    /**
     * The row found last time. It is looked up again when it started from other films, when it is a day
     * old, and when nothing was found: a source that failed looks the same.
     * @returns {Promise<{row: Object|null, isFresh: boolean}|null>} null when none was looked up yet
     */
    async readBecause(uid, seeds, locale) {
        const kept = await this.readStorage(`${HOME_BECAUSE_PREFIX}${uid}`);
        if (kept?.locale !== locale) return null;
        return {
            row: kept.row,
            isFresh: Boolean(kept.row) && kept.seeds === String(seeds) && Date.now() - kept.at < HOME_BECAUSE_TTL_MS
        };
    }

    /**
     * Recommendations for the first of the `seeds` that has any, without the titles the person has rated.
     * Rating documents carry only the Kinopoisk ID, so the title comes from the movie cache and
     * the TMDB identity from IdMappingService (movie, then tv).
     * @param {string} uid
     * @param {Object} options
     * @param {number[]} options.seeds
     * @param {Map<string, number>} options.scores - the person's scores by film ID
     * @param {string} [options.locale]
     * @returns {Promise<{source: {kinopoiskId: number, name: string}, items: Object[]}|null>} rejects when
     *   nothing was found and a source did not answer
     */
    async getBecauseYouRated(uid, { seeds, scores, locale = 'ru' }) {
        const fm = this.firebaseManager;
        // The shared table of film IDs answers only a signed-in reader.
        await fm.getVisitor();
        const idMapping = fm.getIdMappingService();
        this.recommendationService ||= new RecommendationService({ tmdbService: fm.getTMDBService?.(), idMappingService: idMapping });

        let row = null;
        let failure = null;
        for (const kinopoiskId of seeds) {
            const cached = await this.movieCacheService.getCachedMovie(kinopoiskId, { localOnly: true }).catch(() => null);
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
            const found = await this.recommendationService.getRecommendationsForMovie(source, {
                language: locale === 'en' ? 'en-US' : 'ru-RU',
                // The row scrolls sideways: twelve is nearly two screens of it at seven in view.
                targetCount: 12
            }).catch(error => {
                failure = error;
                return [];
            });
            // Already rated titles are not news; keep the row about discovery.
            const items = found.filter(item => Number(item?.kinopoiskId) > 0 && !scores.has(String(Number(item.kinopoiskId))));
            if (items.length) {
                row = { source: { kinopoiskId, name: cached?.name || cached?.alternativeName || '' }, items };
                break;
            }
        }
        if (!row && failure) throw failure;
        await this.writeStorage(`${HOME_BECAUSE_PREFIX}${uid}`, { locale, seeds: String(seeds), at: Date.now(), row });
        return row;
    }
}

if (typeof window !== 'undefined') {
    window.HomeDataController = HomeDataController;
}
