/**
 * RatingsCacheService - Service for caching recent ratings data
 * Optimizes popup loading by caching ratings in chrome.storage.local
 */
class RatingsCacheService {
    constructor(firebaseManager) {
        this.firebaseManager = firebaseManager;
        this.CACHE_KEY = 'recent_ratings_cache';
        this.CACHE_TIMESTAMP_KEY = 'recent_ratings_timestamp';
        this.CACHE_HASH_KEY = 'recent_ratings_hash';
        this.CACHE_VERSION_KEY = 'recent_ratings_schema_version';
        this.CACHE_SCHEMA_VERSION = 2;
        this.AVERAGE_RATINGS_CACHE_KEY = 'average_ratings_cache';
        this.AVERAGE_RATINGS_TIMESTAMP_KEY = 'average_ratings_timestamp';
        this.CACHE_DURATION = 24 * 60 * 60 * 1000; // 24 hours in milliseconds
        this.MAX_CACHED_RATINGS = 50;
        this.consecutiveCriticalErrors = 0;
        this.MAX_CONSECUTIVE_CRITICAL_ERRORS = 3;
        this.firstPageRequestGenerations = new Map();
        this.cacheWriteQueues = new Map();
        this.cacheClearQueue = Promise.resolve();
    }

    getCacheKey(userId = null) {
        return userId ? `${this.CACHE_KEY}_${userId}` : this.CACHE_KEY;
    }

    getCacheTimestampKey(userId = null) {
        return userId ? `${this.CACHE_TIMESTAMP_KEY}_${userId}` : this.CACHE_TIMESTAMP_KEY;
    }

    getCacheHashKey(userId = null) {
        return userId ? `${this.CACHE_HASH_KEY}_${userId}` : this.CACHE_HASH_KEY;
    }

    isCurrentCacheRequest(cacheKey, generation) {
        return generation === null || (this.firstPageRequestGenerations.get(cacheKey) || 0) === generation;
    }

    beginFirstPageRequest(cacheKey) {
        const generation = (this.firstPageRequestGenerations.get(cacheKey) || 0) + 1;
        this.firstPageRequestGenerations.set(cacheKey, generation);
        return generation;
    }

    queueCacheClear(clearStorage) {
        this.firstPageRequestGenerations.forEach((generation, key) => {
            this.firstPageRequestGenerations.set(key, generation + 1);
        });
        const pendingWrites = [...this.cacheWriteQueues.values()];
        const clearing = this.cacheClearQueue.then(async () => {
            await Promise.allSettled(pendingWrites);
            await clearStorage();
        });
        // New writes wait until removal completes, even when a clear attempt fails.
        this.cacheClearQueue = clearing.catch(() => {});
        return clearing;
    }

    /**
     * Get cached ratings or fetch from server if cache is invalid
     * @param {number} limit - Maximum number of ratings to return
     * @param {string|null} userId - Optional user ID
     * @returns {Promise<Array>} - Array of ratings with movie data
     */
    async getCachedRatings(limit = 50, userId = null) {
        try {
            // First try to get cached data
            const cachedData = await this.getCacheData(userId);
            
            if (cachedData && this.isCacheValid(cachedData.timestamp)) {
                console.log('Using cached ratings data');
                return await this.repairCachedRatings(cachedData, limit, userId);
            }

            // Cache is invalid or doesn't exist, fetch from server
            console.log('Cache invalid or missing, fetching from server');
            return await this.fetchAndCacheRatings(limit, null, userId);
        } catch (error) {
            console.error('Error getting cached ratings:', error);
            // Fallback to server fetch
            return await this.fetchAndCacheRatings(limit, null, userId);
        }
    }

    /**
     * Get cached ratings with smart refresh logic
     * @param {number} limit - Maximum number of ratings to return
     * @param {string} lastDocId - Last document ID for pagination (if null, fetches first page)
     * @param {string|null} userId - Optional user ID
     * Cached pages expose refreshPromise for the current view to observe its refresh.
     * A failed expired-cache refresh retains the cached page with refreshError and isStale.
     * Cold reads and pagination failures reject rather than pretending the feed is empty.
     * @returns {Promise<Object>} - Ratings/cursors plus isFromCache, isStale, refreshError, refreshPromise
     */
    async getCachedRatingsWithBackgroundRefresh(limit = 50, lastDocId = null, userId = null) {
        const cacheKey = this.getCacheKey(userId);
        const requestGeneration = lastDocId ? null : this.beginFirstPageRequest(cacheKey);
        const cachedData = lastDocId ? null : await this.getCacheData(userId);
        if (!this.isCurrentCacheRequest(cacheKey, requestGeneration)) {
            return {
                ...this.createCachedRatingsPage(cachedData?.ratings.slice(0, limit) || [], limit, { isSuperseded: true }),
                isFromCache: Boolean(cachedData)
            };
        }
        if (cachedData?.ratings.length > 0 && this.isCacheValid(cachedData.timestamp)) {
            const ratings = await this.repairCachedRatings(cachedData, limit, userId, requestGeneration);
            if (!this.isCurrentCacheRequest(cacheKey, requestGeneration)) {
                return this.createCachedRatingsPage(ratings, limit, { isSuperseded: true });
            }
            const refreshPromise = this.refreshCacheInBackground(limit, userId, requestGeneration);
            // The view attaches its generation-aware handlers after receiving this page.
            // Observe rejection immediately without changing the promise it receives.
            refreshPromise.catch(() => {});
            return this.createCachedRatingsPage(ratings, limit, { refreshPromise });
        }

        try {
            const result = await this.fetchAndCacheRatings(limit, lastDocId, userId, requestGeneration);
            return { ...result, isFromCache: false, isStale: false, refreshError: null, refreshPromise: null };
        } catch (error) {
            if (cachedData?.ratings.length > 0) {
                return this.createCachedRatingsPage(cachedData.ratings.slice(0, limit), limit, {
                    isStale: true,
                    refreshError: error,
                    isSuperseded: !this.isCurrentCacheRequest(cacheKey, requestGeneration)
                });
            }
            throw error;
        }
    }

    createCachedRatingsPage(ratings, limit, { isStale = false, refreshError = null, refreshPromise = null, isSuperseded = false } = {}) {
        const lastItem = ratings.at(-1);
        return {
            ratings,
            lastDocId: lastItem?.id || null,
            lastDoc: null,
            hasMore: ratings.length === limit,
            isFromCache: true,
            isStale,
            refreshError,
            refreshPromise,
            isSuperseded
        };
    }

    /**
     * Repair cached ratings that were stored without movie metadata.
     * This is intentionally limited to the requested page so a legacy cache
     * does not block the popup unless it contains an incomplete visible card.
     * @param {Object} cachedData - Cached ratings payload
     * @param {number} limit - Maximum number of ratings to return
     * @param {string|null} userId - Optional user ID
     * @returns {Promise<Array>} - Ratings with repaired movie metadata when available
     */
    async repairCachedRatings(cachedData, limit, userId = null, reservedGeneration = null) {
        const ratings = cachedData.ratings.slice(0, limit);
        const incompleteRatings = ratings.filter(rating => (
            rating?.movieId && !rating.movie?.name
        ));

        if (incompleteRatings.length === 0) {
            return ratings;
        }

        const cacheKey = this.getCacheKey(userId);
        const requestGeneration = reservedGeneration ?? (this.firstPageRequestGenerations.get(cacheKey) || 0);
        if (!this.firstPageRequestGenerations.has(cacheKey)) this.firstPageRequestGenerations.set(cacheKey, requestGeneration);

        console.warn(`⚠️ [RatingsCacheService] Repairing ${incompleteRatings.length} cached ratings without movie metadata`);
        await this.enrichRatingsWithMovieData(incompleteRatings);

        // Persist the repaired objects so this migration runs only once per card.
        if (incompleteRatings.some(rating => rating.movie?.name)) {
            await this.cacheRatings(cachedData.ratings, userId, requestGeneration);
        }

        return ratings;
    }

    /**
     * Normalize Kinopoisk IDs before using them as map keys.
     * Firestore ratings can contain a string while movie cache DTOs use a number.
     * @param {number|string|null|undefined} movieId - Kinopoisk movie ID
     * @returns {string|null} - Stable map key
     */
    normalizeMovieId(movieId) {
        if (movieId === null || movieId === undefined) return null;

        const value = String(movieId).trim();
        if (!value) return null;

        const numericValue = Number(value);
        return Number.isInteger(numericValue) && numericValue > 0
            ? String(numericValue)
            : value;
    }

    /**
     * Refresh cache in background without blocking UI
     * @param {number} limit - Maximum number of ratings to fetch
     * @param {string|null} userId - Optional user ID
     * @returns {Promise<Object>} - Full fetch result; rejects so the current view can show retry
     */
    async refreshCacheInBackground(limit = 50, userId = null, requestGeneration = null) {
        const startTime = performance.now();
        try {
            console.log('🔄 [RatingsCacheService] Starting background cache refresh');
            const result = await this.fetchAndCacheRatings(limit, null, userId, requestGeneration);
            const totalTime = Math.round(performance.now() - startTime);
            console.log(`✅ [RatingsCacheService] Background cache refresh completed in ${totalTime}ms`);
            return result;
        } catch (error) {
            const totalTime = Math.round(performance.now() - startTime);
            console.error(`❌ [RatingsCacheService] Error refreshing cache in background (${totalTime}ms):`, error);
            throw error;
        }
    }

    /**
     * Fetch ratings from server and cache them
     * @param {number} limit - Maximum number of ratings to fetch
     * @param {string|DocumentSnapshot} lastCursor - Last document ID (string) or snapshot for pagination
     * @param {string|null} userId - Optional user ID to filter
     * @returns {Promise<{ratings: Array, lastDocId: string, lastDoc: DocumentSnapshot, hasMore: boolean, criticalError?: boolean}>}
     */
    async fetchAndCacheRatings(limit = 50, lastCursor = null, userId = null, reservedGeneration = null) {
        const startTime = performance.now();
        const cacheKey = this.getCacheKey(userId);
        const requestGeneration = lastCursor ? null : (reservedGeneration ?? this.beginFirstPageRequest(cacheKey));
        try {
            // 🔍 Diagnostic: log exactly what cursor type was received
            console.log('🔮 [RatingsCacheService] fetchAndCacheRatings called:', {
                limit,
                cursorType: lastCursor === null ? 'null' : typeof lastCursor,
                cursorIsSnapshot: lastCursor !== null && typeof lastCursor === 'object',
                cursorId: lastCursor?.id ?? lastCursor, // log .id if snapshot, raw string otherwise
                cursorClass: lastCursor?.constructor?.name ?? 'N/A',
                userId: userId || 'all'
            });
            
            const fetchStart = performance.now();
            const ratingService = this.firebaseManager.getRatingService();
            const result = await ratingService.getAllRatings(limit, lastCursor, userId, { throwOnError: true });
            if (!this.isCurrentCacheRequest(cacheKey, requestGeneration)) {
                return { ...result, criticalError: false, isSuperseded: true };
            }
            const ratings = result.ratings;
            const fetchTime = Math.round(performance.now() - fetchStart);
            console.log(`⏱️ [RatingsCacheService] getAllRatings from Firebase: ${fetchTime}ms (${ratings.length} ratings)`);

            // 🔍 Diagnostic: log the returned cursor
            console.log('📦 [RatingsCacheService] getAllRatings returned cursor:', {
                lastDocId: result.lastDocId,
                lastDocType: result.lastDoc ? typeof result.lastDoc : 'null',
                lastDocClass: result.lastDoc?.constructor?.name ?? 'null',
                hasMore: result.hasMore
            });

            // Enrich ratings with movie data
            const enrichStart = performance.now();
            const enrichResult = await this.enrichRatingsWithMovieData(ratings);
            if (!this.isCurrentCacheRequest(cacheKey, requestGeneration)) {
                return { ...result, criticalError: false, isSuperseded: true };
            }
            const enrichTime = Math.round(performance.now() - enrichStart);
            console.log(`⏱️ [RatingsCacheService] enrichRatingsWithMovieData: ${enrichTime}ms`);

            // Cache the enriched ratings ONLY if it's the first page (no cursor)
            if (!lastCursor) {
                const cacheStart = performance.now();
                await this.cacheRatings(ratings, userId, requestGeneration);
                const cacheTime = Math.round(performance.now() - cacheStart);
                console.log(`⏱️ [RatingsCacheService] cacheRatings: ${cacheTime}ms`);
            } else {
                console.log(`⏱️ [RatingsCacheService] Pagination request, skipping cache write`);
            }

            const totalTime = Math.round(performance.now() - startTime);
            console.log(`✅ [RatingsCacheService] fetchAndCacheRatings completed in ${totalTime}ms`);
            
            return {
                ratings,
                lastDocId: result.lastDocId,
                lastDoc: result.lastDoc, // Propagate the snapshot for better pagination performance
                hasMore: enrichResult?.criticalError ? false : result.hasMore,
                criticalError: enrichResult?.criticalError || false,
                isSuperseded: !this.isCurrentCacheRequest(cacheKey, requestGeneration)
            };
        } catch (error) {
            const totalTime = Math.round(performance.now() - startTime);
            console.error(`❌ [RatingsCacheService] Error fetching and caching ratings (${totalTime}ms):`, error);
            throw error;
        }
    }

    /**
     * Enrich ratings with movie data (same logic as PopupManager)
     * @param {Array} ratings - Array of ratings to enrich
     */
    async enrichRatingsWithMovieData(ratings) {
        const startTime = performance.now();
        const movieCacheService = this.firebaseManager.getMovieCacheService();
        const kinopoiskService = this.firebaseManager.getKinopoiskService();
        const seenMovieIds = new Set();
        const movieIds = ratings
            .map(rating => rating.movieId)
            .filter(movieId => {
                const normalizedId = this.normalizeMovieId(movieId);
                if (!normalizedId || seenMovieIds.has(normalizedId)) return false;
                seenMovieIds.add(normalizedId);
                return true;
            });
        let hasCriticalQuotaOr403 = false;
        
        try {
            const movieCacheStart = performance.now();
            // Use getBatchCachedMovies for better performance (uses documentId query)
            const cachedMoviesObj = await movieCacheService.getBatchCachedMovies(movieIds);
            // Convert object to array format for compatibility
            const cachedMovies = Object.values(cachedMoviesObj);
            const movieMap = new Map();
            cachedMovies.forEach(movie => {
                const normalizedId = this.normalizeMovieId(movie?.kinopoiskId);
                if (normalizedId) movieMap.set(normalizedId, movie);
            });
            const movieCacheTime = Math.round(performance.now() - movieCacheStart);
            console.log(`⏱️ [RatingsCacheService] getBatchCachedMovies: ${movieCacheTime}ms (${cachedMovies.length}/${movieIds.length} cached)`);
            
            const missingMovieIds = movieIds.filter(id => !movieMap.has(this.normalizeMovieId(id)));
            
            if (missingMovieIds.length > 0) {
                console.log(`⏱️ [RatingsCacheService] Fetching ${missingMovieIds.length} movies from Kinopoisk API in parallel...`);
                const kinopoiskStart = performance.now();
                
                // Fetch missing movies in parallel for better performance
                const moviePromises = missingMovieIds.map(async (movieId, index) => {
                    const movieFetchStart = performance.now();
                    try {
                        const movieData = await kinopoiskService.getMovieById(movieId);
                        const movieFetchTime = Math.round(performance.now() - movieFetchStart);
                        if (movieData) {
                            const normalizedId = this.normalizeMovieId(movieData.kinopoiskId);
                            if (normalizedId) movieMap.set(normalizedId, movieData);
                            try {
                                await movieCacheService.cacheRatedMovie(movieData);
                            } catch (cacheErr) {
                                console.error(`❌ [RatingsCacheService] Failed to cache movie ${movieId}:`, cacheErr);
                                const isQuota = cacheErr.message?.includes('quota') || cacheErr.message?.includes('Resource::kQuotaBytes') || cacheErr.name === 'QuotaExceededError';
                                if (isQuota) {
                                    hasCriticalQuotaOr403 = true;
                                }
                            }
                            console.log(`⏱️ [RatingsCacheService] Movie ${index+1}/${missingMovieIds.length}: ${movieData.name} (${movieFetchTime}ms)`);
                        }
                    } catch (error) {
                        const movieFetchTime = Math.round(performance.now() - movieFetchStart);
                        console.error(`❌ [RatingsCacheService] Failed to fetch movie ${movieId} (${movieFetchTime}ms):`, error);
                        const is403 = error.message?.includes('403') || error.message?.includes('Forbidden');
                        const isQuota = error.message?.includes('quota') || error.message?.includes('Resource::kQuotaBytes');
                        if (is403 || isQuota) {
                            hasCriticalQuotaOr403 = true;
                        }
                    }
                });
                
                await Promise.all(moviePromises);
                
                const kinopoiskTime = Math.round(performance.now() - kinopoiskStart);
                console.log(`⏱️ [RatingsCacheService] Kinopoisk API parallel fetch: ${kinopoiskTime}ms (${missingMovieIds.length} movies)`);
            }
            
            // Enrich with user profile data
            const userDataStart = performance.now();
            await this.enrichRatingsWithUserData(ratings);
            const userDataTime = Math.round(performance.now() - userDataStart);
            console.log(`⏱️ [RatingsCacheService] enrichRatingsWithUserData: ${userDataTime}ms`);
            
            const mapStart = performance.now();
            ratings.forEach(rating => {
                const movie = movieMap.get(this.normalizeMovieId(rating.movieId));
                if (movie) rating.movie = movie;
            });
            const mapTime = Math.round(performance.now() - mapStart);
            console.log(`⏱️ [RatingsCacheService] Map movies to ratings: ${mapTime}ms`);
            
            if (hasCriticalQuotaOr403) {
                this.consecutiveCriticalErrors++;
                console.warn(`⚠️ [RatingsCacheService] Critical API/Storage error encountered (consecutive: ${this.consecutiveCriticalErrors}/${this.MAX_CONSECUTIVE_CRITICAL_ERRORS})`);
            } else {
                this.consecutiveCriticalErrors = 0;
            }

            const criticalErrorTripped = this.consecutiveCriticalErrors >= this.MAX_CONSECUTIVE_CRITICAL_ERRORS;
            if (criticalErrorTripped) {
                console.error(`🚨 [RatingsCacheService] CRITICAL CIRCUIT BREAKER TRIPPED: ${this.consecutiveCriticalErrors} consecutive quota/403 errors. Halting further pagination to protect storage and API quotas.`);
            }

            const totalTime = Math.round(performance.now() - startTime);
            console.log(`✅ [RatingsCacheService] enrichRatingsWithMovieData completed in ${totalTime}ms`);
            return { criticalError: criticalErrorTripped };
        } catch (error) {
            const totalTime = Math.round(performance.now() - startTime);
            console.error(`❌ [RatingsCacheService] Error enriching ratings with movie data (${totalTime}ms):`, error);
            return { criticalError: false };
        }
    }

    /**
     * Enrich ratings with current user profile data
     * @param {Array} ratings - Array of ratings to enrich
     */
    async enrichRatingsWithUserData(ratings) {
        const startTime = performance.now();
        try {
            const userIdsStart = performance.now();
            const userIds = [...new Set(ratings.map(r => r.userId))];
            const userIdsTime = Math.round(performance.now() - userIdsStart);
            console.log(`⏱️ [RatingsCacheService] Extract unique userIds: ${userIdsTime}ms (${userIds.length} users)`);
            
            const userService = this.firebaseManager.getUserService();
            const currentUser = this.firebaseManager.getCurrentUser();
            
            // Get profiles for all users in batch
            const profilesStart = performance.now();
            const userProfiles = await userService.getUserProfilesByIds(userIds);
            const userProfileMap = new Map(userProfiles.map(u => [u.userId || u.id, u]));
            const profilesTime = Math.round(performance.now() - profilesStart);
            console.log(`⏱️ [RatingsCacheService] getUserProfilesByIds: ${profilesTime}ms (${userProfiles.length} profiles)`);
            
            // Also check current user from auth
            if (currentUser) {
                const currentUserStart = performance.now();
                const currentUserProfile = await userService.getUserProfile(currentUser.uid);
                if (currentUserProfile) {
                    userProfileMap.set(currentUser.uid, currentUserProfile);
                } else if (currentUser.photoURL || currentUser.displayName) {
                    // Fallback to auth data if profile doesn't exist
                    userProfileMap.set(currentUser.uid, {
                        userId: currentUser.uid,
                        photoURL: currentUser.photoURL,
                        displayName: currentUser.displayName
                    });
                }
                const currentUserTime = Math.round(performance.now() - currentUserStart);
                console.log(`⏱️ [RatingsCacheService] Get current user profile: ${currentUserTime}ms`);
            }
            
            // Update ratings with current user data
            const updateStart = performance.now();
            ratings.forEach(rating => {
                const userProfile = userProfileMap.get(rating.userId);
                if (userProfile) {
                    // Update userPhoto if profile has a newer one
                    if (userProfile.photoURL && (!rating.userPhoto || rating.userPhoto !== userProfile.photoURL)) {
                        rating.userPhoto = userProfile.photoURL;
                    }
                    // Update userName if profile has a newer one
                    let bestName = userProfile.displayName;
                    if (typeof Utils !== 'undefined' && Utils.getDisplayName) {
                        bestName = Utils.getDisplayName(userProfile, null);
                    } else if (typeof window !== 'undefined' && window.Utils && window.Utils.getDisplayName) {
                        bestName = window.Utils.getDisplayName(userProfile, null);
                    }
                    
                    if (bestName && (!rating.userName || rating.userName !== bestName)) {
                        rating.userName = bestName;
                    }
                }
            });
            const updateTime = Math.round(performance.now() - updateStart);
            console.log(`⏱️ [RatingsCacheService] Update ratings with user data: ${updateTime}ms`);
            
            const totalTime = Math.round(performance.now() - startTime);
            console.log(`✅ [RatingsCacheService] enrichRatingsWithUserData completed in ${totalTime}ms`);
        } catch (error) {
            const totalTime = Math.round(performance.now() - startTime);
            console.error(`❌ [RatingsCacheService] Error enriching ratings with user data (${totalTime}ms):`, error);
        }
    }

    /**
     * Cache ratings data in chrome.storage.local
     * @param {Array} ratings - Ratings to cache
     * @param {string|null} userId - Optional user ID
     * @param {number|null} requestGeneration - Skip writes invalidated by a newer fetch or clear
     */
    async cacheRatings(ratings, userId = null, requestGeneration = null) {
        try {
            // Check if chrome.storage is available
            if (!chrome || !chrome.storage || !chrome.storage.local) {
                console.error('RatingsCacheService: chrome.storage.local is not available for caching');
                return;
            }

            const timestamp = Date.now();
            const hash = this.generateRatingsHash(ratings);
            const cacheKey = this.getCacheKey(userId);
            const timestampKey = this.getCacheTimestampKey(userId);
            const hashKey = this.getCacheHashKey(userId);
            
            const HEAVY_MOVIE_FIELDS = [
                'credits', 'persons', 'tmdbCredits', 'displayFrames', 'frames', 'stills',
                'facts', 'awards', 'videos', 'trailers', 'boxOffice', 'similarMovies',
                'sequelsAndPrequels', 'watchability', 'productionCompanies', 'distributors',
                'audience', 'seasons', 'seasonsInfo', 'fees', 'budget', 'premiere', 'networks', '_meta'
            ];
            const slimCachedMovie = (movie) => {
                if (!movie || typeof movie !== 'object') return movie;
                const copy = { ...movie };
                for (const field of HEAVY_MOVIE_FIELDS) delete copy[field];
                return copy;
            };

            const cacheData = {
                [cacheKey]: ratings.slice(0, this.MAX_CACHED_RATINGS).map(rating => {
                    const safeRating = { ...rating };
                    if (safeRating.movie && typeof safeRating.movie === 'object') {
                        safeRating.movie = slimCachedMovie(safeRating.movie);
                    }
                    const review = typeof safeRating.review === 'string'
                        ? safeRating.review.replace(/\r\n?/g, '\n').trim()
                        : '';
                    const hasReview = review.length > 0 || safeRating.hasReview === true;
                    const reviewLength = review.length > 0
                        ? Array.from(review).length
                        : Math.max(0, Number(safeRating.reviewLength) || 0);
                    delete safeRating.review;
                    safeRating.hasReview = hasReview;
                    safeRating.reviewLength = reviewLength;
                    return safeRating;
                }),
                [timestampKey]: timestamp,
                [hashKey]: hash,
                [this.CACHE_VERSION_KEY]: this.CACHE_SCHEMA_VERSION
            };

            const previousWrite = this.cacheWriteQueues.get(cacheKey) || Promise.resolve();
            const clearBarrier = this.cacheClearQueue;
            const write = previousWrite.catch(() => {}).then(async () => {
                await clearBarrier;
                if (!this.isCurrentCacheRequest(cacheKey, requestGeneration)) return;
                await chrome.storage.local.set(cacheData);
                return true;
            });
            this.cacheWriteQueues.set(cacheKey, write);
            try {
                if (await write) {
                    console.log(`RatingsCacheService: Cached ${ratings.length} ratings for user ${userId || 'all'} at ${new Date(timestamp).toISOString()}`);
                }
            } finally {
                if (this.cacheWriteQueues.get(cacheKey) === write) this.cacheWriteQueues.delete(cacheKey);
            }
        } catch (error) {
            console.error('Error caching ratings:', error);
        }
    }

    /**
     * Get cached data from chrome.storage.local
     * @param {string|null} userId - Optional user ID
     * @returns {Promise<Object|null>} - Cached data or null
     */
    async getCacheData(userId = null) {
        try {
            // Check if chrome.storage is available
            if (!chrome || !chrome.storage || !chrome.storage.local) {
                console.error('RatingsCacheService: chrome.storage.local is not available');
                return null;
            }

            const cacheKey = this.getCacheKey(userId);
            const timestampKey = this.getCacheTimestampKey(userId);
            const hashKey = this.getCacheHashKey(userId);

            const result = await chrome.storage.local.get([
                cacheKey,
                timestampKey,
                hashKey,
                this.CACHE_VERSION_KEY
            ]);

            if (!Array.isArray(result[cacheKey])
                || !result[timestampKey]
                || result[this.CACHE_VERSION_KEY] !== this.CACHE_SCHEMA_VERSION) {
                console.log(`RatingsCacheService: No cached data found for user ${userId || 'all'}`);
                return null;
            }

            console.log(`RatingsCacheService: Found cached data with ${result[cacheKey].length} ratings for user ${userId || 'all'}`);
            return {
                ratings: result[cacheKey],
                timestamp: result[timestampKey],
                hash: result[hashKey]
            };
        } catch (error) {
            console.error('Error getting cache data:', error);
            return null;
        }
    }

    /**
     * Check if cache is still valid (within 24 hours)
     * @param {number} timestamp - Cache timestamp
     * @returns {boolean} - True if cache is valid
     */
    isCacheValid(timestamp) {
        if (!timestamp) return false;
        const now = Date.now();
        const age = now - timestamp;
        return age < this.CACHE_DURATION;
    }

    /**
     * Generate a simple hash of ratings for change detection
     * @param {Array} ratings - Ratings array
     * @returns {string} - Hash string
     */
    generateRatingsHash(ratings) {
        if (!ratings || ratings.length === 0) return '';
        
        // Create hash based on first 10 rating IDs and timestamps
        const hashData = ratings.slice(0, 10).map(r => `${r.id}-${r.createdAt?.seconds || 0}`).join('|');
        
        // Simple hash function
        let hash = 0;
        for (let i = 0; i < hashData.length; i++) {
            const char = hashData.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return hash.toString();
    }

    /**
     * Clear all cached ratings data
     * @param {string|null} userId - Optional user ID
     */
    async clearCache(userId = null) {
        try {
            await this.queueCacheClear(async () => {
                const keysToRemove = [
                    this.CACHE_KEY,
                    this.CACHE_TIMESTAMP_KEY,
                    this.CACHE_HASH_KEY,
                    this.AVERAGE_RATINGS_CACHE_KEY,
                    this.AVERAGE_RATINGS_TIMESTAMP_KEY
                ];

                if (userId) {
                    keysToRemove.push(
                        this.getCacheKey(userId),
                        this.getCacheTimestampKey(userId),
                        this.getCacheHashKey(userId)
                    );
                }

                if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                    const storage = chrome.storage.local;
                    const allKeys = typeof storage.getKeys === 'function'
                        ? await storage.getKeys().catch(async () => Object.keys((await storage.get(null)) || {}))
                        : Object.keys((await storage.get(null)) || {});
                    allKeys.forEach(k => {
                        if (k.startsWith('recent_ratings_')) {
                            keysToRemove.push(k);
                        }
                    });
                }

                await chrome.storage.local.remove([...new Set(keysToRemove)]);
            });
            console.log('Ratings cache cleared');
        } catch (error) {
            console.error('Error clearing cache:', error);
        }
    }

    /**
     * Invalidate only rating text caches. Average-rating caches are independent
     * and must survive review/comment edits.
     * @param {string|null} userId - Optional owner cache scope
     * @param {string|null} ratingId - Reserved for future targeted invalidation
     */
    async clearRatingTextCache(userId = null, ratingId = null) {
        void ratingId;
        void userId;
        try {
            await this.queueCacheClear(async () => {
                if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
                const storage = chrome.storage.local;
                const allKeys = typeof storage.getKeys === 'function'
                    ? await storage.getKeys().catch(async () => Object.keys((await storage.get(null)) || {}))
                    : Object.keys((await storage.get(null)) || {});
                const keys = allKeys.filter(key => {
                    // A text edit changes both the author's cache and public movie feeds.
                    // Clear every compact ratings snapshot so no surface can show stale text.
                    return key.startsWith('recent_ratings_');
                });
                if (keys.length > 0) await chrome.storage.local.remove(keys);
            });
        } catch (error) {
            console.error('Error clearing rating text cache:', error);
        }
    }

    /**
     * Get cache statistics
     * @returns {Promise<Object>} - Cache statistics
     */
    async getCacheStats() {
        try {
            const cachedData = await this.getCacheData();
            if (!cachedData) {
                return { exists: false, size: 0, age: 0, isValid: false };
            }

            const age = Date.now() - cachedData.timestamp;
            const isValid = this.isCacheValid(cachedData.timestamp);

            return {
                exists: true,
                size: cachedData.ratings.length,
                age: Math.round(age / 1000 / 60), // Age in minutes
                isValid,
                timestamp: new Date(cachedData.timestamp).toISOString()
            };
        } catch (error) {
            console.error('Error getting cache stats:', error);
            return { exists: false, size: 0, age: 0, isValid: false };
        }
    }

    /**
     * Cache average ratings for movies
     * @param {Map|Object} averageRatingsMap - Map or object with movieId as key and {average, count} as value
     */
    async cacheAverageRatings(averageRatingsMap) {
        try {
            if (!chrome || !chrome.storage || !chrome.storage.local) {
                console.error('RatingsCacheService: chrome.storage.local is not available for caching average ratings');
                return;
            }

            const timestamp = Date.now();
            const averageRatingsObj = averageRatingsMap instanceof Map 
                ? Object.fromEntries(averageRatingsMap)
                : averageRatingsMap;

            const cacheData = {
                [this.AVERAGE_RATINGS_CACHE_KEY]: averageRatingsObj,
                [this.AVERAGE_RATINGS_TIMESTAMP_KEY]: timestamp
            };

            await chrome.storage.local.set(cacheData);
            console.log(`RatingsCacheService: Cached average ratings for ${Object.keys(averageRatingsObj).length} movies`);
        } catch (error) {
            console.error('Error caching average ratings:', error);
        }
    }

    /**
     * Get cached average ratings
     * @returns {Promise<Map|null>} - Map of movieId to {average, count} or null
     */
    async getCachedAverageRatings() {
        try {
            if (!chrome || !chrome.storage || !chrome.storage.local) {
                console.error('RatingsCacheService: chrome.storage.local is not available');
                return null;
            }

            const result = await chrome.storage.local.get([
                this.AVERAGE_RATINGS_CACHE_KEY,
                this.AVERAGE_RATINGS_TIMESTAMP_KEY
            ]);

            if (!result[this.AVERAGE_RATINGS_CACHE_KEY] || !result[this.AVERAGE_RATINGS_TIMESTAMP_KEY]) {
                console.log('RatingsCacheService: No cached average ratings found');
                return null;
            }

            if (!this.isCacheValid(result[this.AVERAGE_RATINGS_TIMESTAMP_KEY])) {
                console.log('RatingsCacheService: Cached average ratings expired');
                return null;
            }

            const averageRatingsObj = result[this.AVERAGE_RATINGS_CACHE_KEY];
            const averageRatingsMap = new Map(Object.entries(averageRatingsObj));
            
            console.log(`RatingsCacheService: Found cached average ratings for ${averageRatingsMap.size} movies`);
            return averageRatingsMap;
        } catch (error) {
            console.error('Error getting cached average ratings:', error);
            return null;
        }
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = RatingsCacheService;
}
if (typeof window !== 'undefined') {
    window.RatingsCacheService = RatingsCacheService;
}
