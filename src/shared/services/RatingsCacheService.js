/**
 * The popup's feed of ratings. Its first page is kept in this browser (`recent_ratings_cache` for
 * everyone's ratings, `recent_ratings_cache_<uid>` for one's own): the popup opens with it and reads the
 * fresh one behind. Any change of a rating drops the kept pages (RatingService.invalidateRatingsCache).
 */
class RatingsCacheService {
    constructor(firebaseManager) {
        this.firebaseManager = firebaseManager;
        this.CACHE_KEY = 'recent_ratings_cache';
        this.CACHE_VERSION_KEY = 'recent_ratings_schema_version';
        this.CACHE_SCHEMA_VERSION = 2;
        this.firstPageRequestGenerations = new Map();
        this.cacheWriteQueues = new Map();
        this.cacheClearQueue = Promise.resolve();
    }

    getCacheKey(userId = null) {
        return userId ? `${this.CACHE_KEY}_${userId}` : this.CACHE_KEY;
    }

    isCurrentCacheRequest(cacheKey, generation) {
        return generation === null || (this.firstPageRequestGenerations.get(cacheKey) || 0) === generation;
    }

    beginFirstPageRequest(cacheKey) {
        const generation = (this.firstPageRequestGenerations.get(cacheKey) || 0) + 1;
        this.firstPageRequestGenerations.set(cacheKey, generation);
        return generation;
    }

    /**
     * The first page as this browser keeps it, whatever its age, with a `refreshPromise` that brings
     * the fresh one. Without a kept page the page is read; a failed read rejects rather than pretending
     * the feed is empty.
     * @param {number} limit - Maximum number of ratings to return
     * @param {string|null} userId - One person's ratings; everyone's without it
     * @returns {Promise<Object>} - fetchAndCacheRatings' result with `refreshPromise`
     */
    async getCachedRatingsWithBackgroundRefresh(limit, userId = null) {
        const cacheKey = this.getCacheKey(userId);
        const generation = this.beginFirstPageRequest(cacheKey);
        const ratings = (await this.getCachedRatings(userId))?.slice(0, limit) || [];
        const isSuperseded = !this.isCurrentCacheRequest(cacheKey, generation);
        if (!ratings.length && !isSuperseded) {
            return { ...await this.fetchAndCacheRatings(limit, null, userId, generation), refreshPromise: null };
        }
        const refreshPromise = isSuperseded ? null : this.fetchAndCacheRatings(limit, null, userId, generation);
        // The view attaches its handlers after it has this page; the failure is theirs to show.
        refreshPromise?.catch(() => {});
        return {
            ratings,
            lastDocId: ratings.at(-1)?.id || null,
            lastDoc: null,
            hasMore: ratings.length === limit,
            isSuperseded,
            refreshPromise
        };
    }

    /**
     * A page of ratings with their films and their authors' present names; the first one is kept.
     * @param {number} limit - Maximum number of ratings to fetch
     * @param {string|DocumentSnapshot|null} lastCursor - Where the page before ended
     * @param {string|null} userId - One person's ratings; everyone's without it
     * @returns {Promise<{ratings: Array, lastDocId: string|null, lastDoc: DocumentSnapshot|null, hasMore: boolean, isSuperseded: boolean}>}
     *   isSuperseded: a newer request or a change of a rating came meanwhile
     */
    async fetchAndCacheRatings(limit, lastCursor = null, userId = null, reservedGeneration = null) {
        const cacheKey = this.getCacheKey(userId);
        const generation = lastCursor ? null : (reservedGeneration ?? this.beginFirstPageRequest(cacheKey));
        const isCurrent = () => this.isCurrentCacheRequest(cacheKey, generation);
        const page = await this.firebaseManager.getRatingService().getAllRatings(limit, lastCursor, userId, { throwOnError: true });
        if (isCurrent()) await Promise.all([this.addFilms(page.ratings), this.addAuthors(page.ratings)]);
        if (!lastCursor && isCurrent()) await this.cacheRatings(page.ratings, userId, generation);
        return { ...page, isSuperseded: !isCurrent() };
    }

    async addFilms(ratings) {
        const ids = ratings.map(({ movieId }) => movieId).filter(Boolean);
        const films = await this.firebaseManager.getMovieCacheService().getFilmCards(ids, ['avgRating', 'ratingsCount']);
        // A film rated a moment ago may have no document yet.
        const unknown = ids.filter(id => !films[id]);
        if (unknown.length) {
            const found = await this.firebaseManager.getKinopoiskService().getFilmCardsByIds(unknown).catch(() => []);
            for (const film of found) films[film.kinopoiskId] = film;
        }
        for (const rating of ratings) {
            if (films[rating.movieId]) rating.movie = films[rating.movieId];
        }
    }

    /** A rating keeps the name and the photo its author had then. */
    async addAuthors(ratings) {
        const profiles = await this.firebaseManager.getUserService().getUserProfilesByIds(ratings.map(({ userId }) => userId));
        const authors = new Map(profiles.map(profile => [profile.userId || profile.id, profile]));
        for (const rating of ratings) {
            const profile = authors.get(rating.userId);
            rating.userPhoto = profile?.photoURL || rating.userPhoto;
            rating.userName = (profile && Utils.getDisplayName(profile, null)) || rating.userName;
        }
    }

    /** Keeps a first page, unless a newer request or a change of a rating came meanwhile. */
    async cacheRatings(ratings, userId = null, generation = null) {
        const cacheKey = this.getCacheKey(userId);
        const previousWrite = this.cacheWriteQueues.get(cacheKey) || Promise.resolve();
        const clearBarrier = this.cacheClearQueue;
        const write = previousWrite.then(async () => {
            await clearBarrier;
            if (!this.isCurrentCacheRequest(cacheKey, generation)) return;
            await chrome.storage.local.set({ [cacheKey]: ratings, [this.CACHE_VERSION_KEY]: this.CACHE_SCHEMA_VERSION });
        }).catch(error => console.warn('[RatingsCache] The page was not kept:', error));
        this.cacheWriteQueues.set(cacheKey, write);
        await write;
        if (this.cacheWriteQueues.get(cacheKey) === write) this.cacheWriteQueues.delete(cacheKey);
    }

    /** @returns {Promise<Array|null>} the kept first page */
    async getCachedRatings(userId = null) {
        const cacheKey = this.getCacheKey(userId);
        const kept = await chrome.storage.local.get([cacheKey, this.CACHE_VERSION_KEY]).catch(() => ({}));
        return kept[this.CACHE_VERSION_KEY] === this.CACHE_SCHEMA_VERSION && Array.isArray(kept[cacheKey]) ? kept[cacheKey] : null;
    }

    /** Drops every kept page; what is being read or written now will not bring it back. */
    clearCache() {
        for (const [key, generation] of this.firstPageRequestGenerations) this.firstPageRequestGenerations.set(key, generation + 1);
        const pendingWrites = [...this.cacheWriteQueues.values()];
        const clearing = this.cacheClearQueue
            .then(() => Promise.all(pendingWrites))
            .then(() => this.firebaseManager.getRatingService().clearRatingsCacheStorage())
            .catch(error => console.warn('[RatingsCache] The kept pages were not dropped:', error));
        // New writes wait until the removal is over.
        this.cacheClearQueue = clearing;
        return clearing;
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = RatingsCacheService;
}
if (typeof window !== 'undefined') {
    window.RatingsCacheService = RatingsCacheService;
}
