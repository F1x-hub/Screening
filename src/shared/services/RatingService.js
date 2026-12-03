/**
 * RatingService - Service for managing movie ratings and comments
 * Handles user ratings, average calculations, and rating feeds
 */
class RatingService {
    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'ratings';
    }

    getRatingConfig() {
        const config = typeof globalThis !== 'undefined' ? globalThis.RatingConfig : null;
        if (!config || config.SHORT_COMMENT_MAX_LENGTH !== 500 || config.LONG_REVIEW_MAX_LENGTH !== 5000) {
            throw new Error('RatingConfig must be loaded before RatingService');
        }
        return config;
    }

    normalizeCommentForWrite(value) {
        const config = this.getRatingConfig();
        const normalized = value === null || value === undefined ? '' : String(value);
        return config.normalizeComment(normalized);
    }

    normalizeReviewForWrite(value) {
        return this.getRatingConfig().normalizeReview(value);
    }

    getLegacyEpisodeFieldsToDelete(data) {
        const updates = {};
        ['ratingSource', 'episodeAverage', 'episodesRatedCount'].forEach(field => {
            if (data && Object.prototype.hasOwnProperty.call(data, field)) {
                updates[field] = firebase.firestore.FieldValue.delete();
            }
        });
        return updates;
    }

    toRatingViewModel(rating, options = {}) {
        const includeReview = options?.includeReview === true;
        const source = rating && typeof rating === 'object' ? { ...rating } : {};
        delete source.ratingSource;
        delete source.episodeAverage;
        delete source.episodesRatedCount;
        const rawReview = typeof source.review === 'string' ? source.review : '';
        const review = rawReview.replace(/\r\n?/g, '\n').trim();
        source.comment = typeof source.comment === 'string' ? source.comment : '';
        source.hasReview = review.length > 0 || source.hasReview === true;
        source.reviewLength = review.length > 0
            ? Array.from(review).length
            : Math.max(0, Number(source.reviewLength) || 0);
        if (includeReview) {
            source.review = review;
        } else {
            delete source.review;
        }
        return source;
    }

    getRatingDocumentId(userId, movieId) {
        const normalizedUserId = String(userId || '').trim();
        const normalizedMovieId = Number(movieId);

        if (!normalizedUserId || normalizedUserId.includes('/')) {
            throw new Error('User ID must be a valid Firestore document key segment');
        }
        if (!Number.isInteger(normalizedMovieId) || normalizedMovieId <= 0) {
            throw new Error('Movie ID must be a positive integer');
        }

        return `${normalizedUserId}_${normalizedMovieId}`;
    }

    getRatingTimestampMillis(rating) {
        const timestamp = rating?.updatedAt || rating?.createdAt;
        if (timestamp?.toMillis) return timestamp.toMillis();
        const millis = new Date(timestamp).getTime();
        return Number.isFinite(millis) ? millis : 0;
    }

    getCurrentRatings(ratings, fallbackUserId = '') {
        const currentByUserAndMovie = new Map();

        for (const rating of ratings) {
            const normalizedMovieId = Number(rating?.movieId);
            const userId = String(rating?.userId || fallbackUserId || '').trim();
            const documentId = String(rating?.id || '');
            const key = userId && Number.isInteger(normalizedMovieId) && normalizedMovieId > 0
                ? `${userId}:${normalizedMovieId}`
                : `legacy:${documentId}`;
            const isCanonical = userId && Number.isInteger(normalizedMovieId) && normalizedMovieId > 0
                && documentId === `${userId}_${normalizedMovieId}`;
            const candidate = {
                ...rating,
                _isCanonicalRating: isCanonical,
                _ratingQueryPreference: Number.isInteger(rating?._ratingQueryPreference)
                    ? rating._ratingQueryPreference
                    : Number.MAX_SAFE_INTEGER,
                _ratingTimestampMillis: this.getRatingTimestampMillis(rating)
            };
            const current = currentByUserAndMovie.get(key);

            if (!current
                || (candidate._isCanonicalRating && !current._isCanonicalRating)
                || (candidate._isCanonicalRating === current._isCanonicalRating
                    && (candidate._ratingQueryPreference < current._ratingQueryPreference
                        || (candidate._ratingQueryPreference === current._ratingQueryPreference
                            && (candidate._ratingTimestampMillis > current._ratingTimestampMillis
                                || (candidate._ratingTimestampMillis === current._ratingTimestampMillis
                                    && candidate.id > current.id)))))) {
                currentByUserAndMovie.set(key, candidate);
            }
        }

        return [...currentByUserAndMovie.values()].map(({
            _isCanonicalRating,
            _ratingQueryPreference,
            _ratingTimestampMillis,
            ...rating
        }) => rating);
    }

    /**
     * Drop the popup's recent-ratings cache after a rating change.
     *
     * The Ratings page cache (`ratings_cache_{uid}`) is intentionally kept: that page
     * renders it instantly and always revalidates from Firestore in the background,
     * so deleting it only replaced the instant first screen with a full loader.
     * Removing one known key also avoids reading all of chrome.storage.local.
     */
    async invalidateRatingsCache(userId = null) {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                await chrome.storage.local.remove('recent_ratings_cache');
                // Home caches the user's rating statistics briefly; a rating
                // write must not leave its counters stale.
                if (userId) await chrome.storage.local.remove(`home_rating_stats_v1_${userId}`);
            }
        } catch (error) {
            console.warn('RatingService: Failed to invalidate cache', error);
        }
    }

    /**
     * Clear all cached average ratings from chrome.storage.local
     * These are stored under keys like 'averageRatings_...' by getBatchMovieAverageRatings
     */
    async invalidateAverageRatingsCache(movieId = null) {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                if (movieId) {
                    const result = await chrome.storage.local.get(['average_ratings_dict']);
                    const dict = result.average_ratings_dict || {};
                    if (dict[movieId]) {
                        delete dict[movieId];
                        await chrome.storage.local.set({ average_ratings_dict: dict });
                        console.log(`RatingService: Invalidated average rating cache for movie ${movieId}`);
                    }
                } else {
                    await chrome.storage.local.remove(['average_ratings_dict']);
                    console.log('RatingService: Invalidated entire average ratings cache');
                }
            }
        } catch (error) {
            console.warn('RatingService: Failed to invalidate average ratings cache', error);
        }
    }

    async migrateAverageRatingsCache() {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return {};
            
            const allData = await chrome.storage.local.get(null);
            const newDict = {};
            const keysToRemove = [];

            Object.keys(allData).forEach(key => {
                if (key.startsWith('averageRatings_') && !key.endsWith('_timestamp')) {
                    const averages = allData[key];
                    const timestamp = allData[`${key}_timestamp`] || Date.now();
                    
                    if (averages && typeof averages === 'object') {
                        Object.keys(averages).forEach(movieId => {
                            const val = averages[movieId];
                            if (val && typeof val === 'object') {
                                newDict[movieId] = {
                                    average: val.average || 0,
                                    count: val.count || 0,
                                    updatedAt: timestamp
                                };
                            }
                        });
                    }
                    keysToRemove.push(key);
                    keysToRemove.push(`${key}_timestamp`);
                }
            });

            if (Object.keys(newDict).length > 0) {
                await chrome.storage.local.set({ average_ratings_dict: newDict });
                if (keysToRemove.length > 0) {
                    await chrome.storage.local.remove(keysToRemove);
                }
                console.log(`RatingService: Successfully migrated legacy average ratings cache into average_ratings_dict. Removed legacy keys: ${keysToRemove.length}`);
            }
            return newDict;
        } catch (error) {
            console.error('RatingService: Failed to migrate average ratings cache:', error);
            return {};
        }
    }

    /**
     * Add or update a user's rating for a movie
     * @param {string} userId - User ID
     * @param {string} userName - User display name
     * @param {string} userPhoto - User photo URL
     * @param {number} movieId - Kinopoisk movie ID
     * @param {number} rating - Rating (1-10)
     * @param {string} comment - Optional comment (max 500 chars)
     * @param {Object} movieData - Movie data to cache (optional)
     * @param {Object} options - Optional presence-based fields, including review
     * @returns {Promise<Object>} - Created/updated rating
     */
    async addOrUpdateRating(userId, userName, userPhoto, movieId, rating, comment = '', movieData = null, options = {}) {
        try {
            const config = this.getRatingConfig();
            const normalizedMovieId = Number(movieId);
            if (!Number.isInteger(normalizedMovieId) || normalizedMovieId <= 0) {
                throw new Error('Movie ID must be a positive integer');
            }
            movieId = normalizedMovieId;

            // Validate rating
            if (rating < 1 || rating > 10 || !Number.isInteger(rating)) {
                throw new Error('Rating must be an integer between 1 and 10');
            }

            const normalizedComment = config.normalizeComment(comment === null || comment === undefined ? '' : String(comment));
            const hasReviewOption = Boolean(options && typeof options === 'object'
                && Object.prototype.hasOwnProperty.call(options, 'review'));
            const normalizedReview = hasReviewOption ? this.normalizeReviewForWrite(options.review) : null;

            const canonicalRatingId = this.getRatingDocumentId(userId, movieId);
            // Legacy documents stay updateable until the separately approved
            // data migration runs. New ratings always use the canonical ID.
            const existingRating = await this.getRating(userId, movieId);
            
            const ratingVal = Number(rating);
            const ratingRef = this.db.collection(this.collection).doc(existingRating?.id || canonicalRatingId);
            const resolvedMovieData = await this.resolveMovieDataForRating(movieId, movieData);

            let result;

            await this.db.runTransaction(async (transaction) => {
                // The rating event is the write owner. The Cloud Function trigger
                // rebuilds movies/{movieId}; the client must never calculate or
                // overwrite aggregate fields from a stale movie snapshot.
                const ratingDoc = await transaction.get(ratingRef);

                const ratingData = {
                    userId,
                    userName,
                    userPhoto,
                    movieId,
                    rating: ratingVal,
                    comment: normalizedComment,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                };

                const actualExistingData = ratingDoc.exists ? ratingDoc.data() : null;

                // Retire display metadata from the former aggregate model without
                // reading or changing the independent private episode document.
                const legacyEpisodeUpdates = this.getLegacyEpisodeFieldsToDelete(actualExistingData);
                Object.assign(ratingData, legacyEpisodeUpdates);

                if (hasReviewOption) {
                    ratingData.review = normalizedReview;
                }

                if (actualExistingData) {
                    ratingData.createdAt = actualExistingData.createdAt || firebase.firestore.FieldValue.serverTimestamp();
                    if (actualExistingData.isFavorite !== undefined) ratingData.isFavorite = actualExistingData.isFavorite;
                    if (actualExistingData.favoritedAt !== undefined) ratingData.favoritedAt = actualExistingData.favoritedAt;

                    transaction.update(ratingRef, ratingData);
                    result = { id: ratingRef.id, ...ratingData };
                    Object.keys(legacyEpisodeUpdates).forEach(field => { delete result[field]; });
                    if (!hasReviewOption && Object.prototype.hasOwnProperty.call(actualExistingData, 'review')) {
                        result.review = actualExistingData.review;
                    }

                } else {
                    ratingData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
                    ratingData.isFavorite = false;
                    ratingData.favoritedAt = null;

                    transaction.set(ratingRef, ratingData);
                    result = { id: ratingRef.id, ...ratingData };

                }
            });

            // Always cache movie metadata when rating to ensure name, poster, and flags are set in Firestore
            if (resolvedMovieData) {
                try {
                    const movieCacheService = window.firebaseManager?.getMovieCacheService();
                    if (movieCacheService) {
                        await movieCacheService.cacheMovie(resolvedMovieData, true);
                        console.log('Movie cached after rating:', resolvedMovieData.name || resolvedMovieData.kinopoiskId);
                    }
                } catch (cacheError) {
                    console.warn('Failed to cache movie after rating:', cacheError.message);
                }
            }

            // Invalidate ratings cache when a new rating is added/updated
            try {
                const ratingsCacheService = window.firebaseManager?.getRatingsCacheService();
                if (ratingsCacheService) {
                    await ratingsCacheService.clearCache();
                    console.log('Ratings cache cleared after rating update');
                }
            } catch (cacheError) {
                console.warn('Failed to clear ratings cache after rating update:', cacheError.message);
            }

            // Invalidate average ratings cache (getBatchMovieAverageRatings uses its own cache)
            try {
                await this.invalidateAverageRatingsCache(movieId);
            } catch (cacheError) {
                console.warn('Failed to clear average ratings cache after rating update:', cacheError.message);
            }

            // Invalidate cache
            await this.invalidateRatingsCache(userId);

            // «Оценка → Просмотрено». Every rating save passes here; a failed bookmark
            // write never fails the saved rating.
            const bookmarkChange = await this.applyBookmarkRule(userId, movieId, resolvedMovieData || movieData);
            if (bookmarkChange) result.bookmarkChange = bookmarkChange;

            this.syncExternalRating(movieId, resolvedMovieData || movieData, ratingVal);

            return result;
        } catch (error) {
            console.error('Error adding/updating rating:', error);
            throw new Error(`Failed to save rating: ${error.message}`, { cause: error });
        }
    }

    /**
     * The bookmark side of a saved rating (`FavoriteService.statusAfterRating`): no bookmark
     * or «Буду смотреть» becomes «Просмотрено», «Смотрю» and «Просмотрено» stay. After a write
     * it tells the page (`bookmarks:changed` on window) and shows a toast with «Отменить».
     * Returns `{ status, previousStatus }` when it wrote, else null; never throws.
     */
    async applyBookmarkRule(userId, movieId, movieData = null) {
        try {
            const manager = (typeof window !== 'undefined' && window.firebaseManager) || null;
            if (!manager || typeof FavoriteService === 'undefined') return null;
            const favoriteService = manager.getFavoriteService();
            const change = await favoriteService.applyRatingRule(userId, movieId, movieData);
            if (!change) return null;

            const announce = (status, previousStatus) => {
                try {
                    window.dispatchEvent(new CustomEvent('bookmarks:changed', {
                        detail: { movieId: Number(movieId), status, previousStatus, source: 'rating' }
                    }));
                    window.navigation?.updateCounts?.();
                } catch { /* no window */ }
            };
            announce(change.status, change.previousStatus);

            if (typeof Utils !== 'undefined' && typeof Utils.showToast === 'function') {
                const t = (key, fallback) => window.i18n?.get?.(key) || fallback;
                Utils.showToast(t('bookmarks.toast.rated_to_watched', 'Добавлено в «Просмотрено»'), 'success', 5000, {
                    actionLabel: t('confirm_dialog.undo', 'Отменить'),
                    onAction: () => {
                        favoriteService.undoRatingRule(userId, movieId, change)
                            .then(() => announce(change.previousStatus, change.status))
                            .catch(error => console.warn('RatingService: bookmark undo failed', error));
                    }
                });
            }
            return change;
        } catch (error) {
            console.warn('RatingService: bookmark rule after rating failed:', error?.message || error);
            return null;
        }
    }

    /**
     * Update only textual/profile content on an existing rating.
     * Rating identity, stars and aggregate timestamps remain untouched.
     * @param {string} userId - Authenticated owner ID
     * @param {string} ratingId - Existing rating document ID
     * @param {Object} patch - Presence-based content patch
     * @returns {Promise<Object>} Updated rating view model
     */
    async updateRatingText(userId, ratingId, patch = {}) {
        try {
            if (!userId || !ratingId || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
                throw new Error('A valid user, rating and content patch are required');
            }

            const allowedKeys = new Set(['comment', 'review', 'userName', 'userPhoto']);
            const patchKeys = Object.keys(patch);
            if (patchKeys.length === 0 || patchKeys.some(key => !allowedKeys.has(key))) {
                throw new Error('Unsupported rating content field');
            }

            const hasComment = Object.prototype.hasOwnProperty.call(patch, 'comment');
            const hasReview = Object.prototype.hasOwnProperty.call(patch, 'review');
            const hasUserName = Object.prototype.hasOwnProperty.call(patch, 'userName');
            const hasUserPhoto = Object.prototype.hasOwnProperty.call(patch, 'userPhoto');
            const updates = {};

            if (hasComment) updates.comment = this.normalizeCommentForWrite(patch.comment);
            if (hasReview) updates.review = this.normalizeReviewForWrite(patch.review);
            if (hasUserName) {
                if (typeof patch.userName !== 'string' || patch.userName.length > 120) {
                    throw new Error('User name must be a string of 120 characters or less');
                }
                updates.userName = patch.userName.trim();
            }
            if (hasUserPhoto) {
                if (typeof patch.userPhoto !== 'string' || patch.userPhoto.length > 2048) {
                    throw new Error('User photo must be a string of 2048 characters or less');
                }
                updates.userPhoto = patch.userPhoto;
            }
            updates.contentUpdatedAt = firebase.firestore.FieldValue.serverTimestamp();

            const ratingRef = this.db.collection(this.collection).doc(String(ratingId));
            let result = null;
            await this.db.runTransaction(async (transaction) => {
                const ratingDoc = await transaction.get(ratingRef);
                if (!ratingDoc.exists) throw new Error('Rating not found');

                const current = ratingDoc.data() || {};
                if (current.userId !== userId) throw new Error('Only the rating owner can edit its text');
                if (!Number.isInteger(Number(current.rating)) || Number(current.rating) < 1 || Number(current.rating) > 10) {
                    throw new Error('Rating is invalid');
                }

                Object.assign(updates, this.getLegacyEpisodeFieldsToDelete(current));

                transaction.update(ratingRef, updates);
                result = this.toRatingViewModel({ id: ratingRef.id, ...current, ...updates }, { includeReview: true });
            });

            await this.invalidateRatingTextCaches(userId, ratingId);
            return result;
        } catch (error) {
            console.error('Error updating rating text:', error);
            throw new Error(`Failed to update rating text: ${error.message}`, { cause: error });
        }
    }

    async invalidateRatingTextCaches(userId = null, ratingId = null) {
        try {
            const ratingsCacheService = typeof window !== 'undefined'
                ? window.firebaseManager?.getRatingsCacheService?.()
                : null;
            if (ratingsCacheService?.clearRatingTextCache) {
                await ratingsCacheService.clearRatingTextCache(userId, ratingId);
            } else if (ratingsCacheService?.clearCache) {
                await ratingsCacheService.clearCache(userId);
            }
            await this.invalidateRatingsCache(userId);
        } catch (error) {
            console.warn('RatingService: Failed to invalidate rating text caches', error);
        }
    }

    normalizeMovieDataForRating(movieId, movieData) {
        if (!movieData || typeof movieData !== 'object') return null;

        const normalized = { ...movieData };
        normalized.kinopoiskId = Number(normalized.kinopoiskId || normalized.id || movieId);
        if (!Number.isInteger(normalized.kinopoiskId) || normalized.kinopoiskId <= 0) return null;

        const hasMetadata = Boolean(
            normalized.name ||
            normalized.alternativeName ||
            normalized.posterUrl ||
            normalized.year ||
            normalized.description
        );
        if (!hasMetadata) return null;

        delete normalized.id;
        delete normalized._lru;
        delete normalized._cacheExpired;
        delete normalized.cachedAt;
        delete normalized.lastUpdated;
        delete normalized.hasRatings;
        delete normalized.hasCommunityRating;
        delete normalized.ratingsCount;
        delete normalized.ratingsSum;
        delete normalized.avgRating;
        delete normalized.lastRatingUpdatedAt;

        return normalized;
    }

    async resolveMovieDataForRating(movieId, movieData = null) {
        const directMovieData = this.normalizeMovieDataForRating(movieId, movieData);
        if (directMovieData) return directMovieData;

        const candidates = [];
        try {
            if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                const key = `local_movie_cache_${movieId}`;
                const stored = await chrome.storage.local.get(key);
                if (stored[key]) candidates.push(stored[key]);
            }
        } catch (error) {
            console.warn('RatingService: Failed to read Chrome movie cache', error);
        }

        try {
            if (typeof localStorage !== 'undefined') {
                const rawMovie = localStorage.getItem(`kp_movie_${movieId}`);
                if (rawMovie) candidates.push(JSON.parse(rawMovie));
            }
        } catch (error) {
            console.warn('RatingService: Failed to read legacy movie cache', error);
        }

        return candidates
            .map(candidate => this.normalizeMovieDataForRating(movieId, candidate))
            .find(Boolean) || null;
    }

    /**
     * Mirrors a saved rating (or a deletion, rating null) to connected external
     * accounts. Best effort: the background worker skips it when the integration
     * is off and never affects the extension's own rating.
     */
    syncExternalRating(movieId, movieData, rating) {
        if (typeof globalThis === 'undefined' || !globalThis.ExternalRatingSync) return;
        globalThis.ExternalRatingSync.requestSync({ kinopoiskId: movieId, movie: movieData, rating })
            .catch(() => {});
    }

    /**
     * Get user's rating for a specific movie
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<Object|null>} - User's rating or null
     */
    async getRating(userId, movieId) {
        try {
            const normalizedMovieId = Number(movieId);
            const canonicalRatingId = this.getRatingDocumentId(userId, normalizedMovieId);
            const canonicalSnapshot = await this.db.collection(this.collection).doc(canonicalRatingId).get();

            if (canonicalSnapshot.exists) {
                return { id: canonicalSnapshot.id, ...canonicalSnapshot.data() };
            }

            const movieIdCandidates = [...new Set([
                normalizedMovieId,
                String(movieId)
            ])].filter(candidate => candidate !== 'NaN' && candidate !== undefined);

            const matchingRatings = [];
            for (const movieIdCandidate of movieIdCandidates) {
                const query = this.db.collection(this.collection)
                    .where('userId', '==', userId)
                    .where('movieId', '==', movieIdCandidate);

                const results = await query.get();
                results.forEach(doc => matchingRatings.push({ id: doc.id, ...doc.data() }));
            }

            return this.getCurrentRatings(matchingRatings)[0] || null;
        } catch (error) {
            console.error('Error getting user rating:', error);
            return null;
        }
    }

    /**
     * Get a user's ratings for a set of movies without issuing one query per movie.
     * Numeric IDs are canonical, but a second string-ID query preserves compatibility
     * with legacy rating documents. Results are keyed by normalized numeric ID.
     * @param {string} userId - User ID
     * @param {Array<number|string>} movieIds - Kinopoisk movie IDs
     * @returns {Promise<Map<string, Object>>} - Ratings keyed by normalized movie ID
     */
    async getUserRatingsForMovies(userId, movieIds) {
        const ratingsByMovieId = new Map();

        if (!userId || !Array.isArray(movieIds) || movieIds.length === 0) {
            return ratingsByMovieId;
        }

        const normalizedMovieIds = [...new Set(
            movieIds
                .map(movieId => Number(movieId))
                .filter(movieId => Number.isInteger(movieId) && movieId > 0)
        )];

        if (normalizedMovieIds.length === 0) return ratingsByMovieId;

        const queryChunkSize = 30;
        const requests = [];

        for (let index = 0; index < normalizedMovieIds.length; index += queryChunkSize) {
            const chunk = normalizedMovieIds.slice(index, index + queryChunkSize);
            requests.push({
                preference: 0,
                values: chunk
            });
            requests.push({
                preference: 1,
                values: chunk.map(String)
            });
        }

        const settledRequests = await Promise.allSettled(requests.map(({ values }) => (
            this.db.collection(this.collection)
                .where('userId', '==', userId)
                .where('movieId', 'in', values)
                .get()
        )));

        const queriedRatings = [];
        settledRequests.forEach((result, index) => {
            if (result.status !== 'fulfilled') return;
            result.value.forEach(doc => queriedRatings.push({
                id: doc.id,
                ...doc.data(),
                _ratingQueryPreference: requests[index].preference
            }));
        });

        this.getCurrentRatings(queriedRatings, userId).forEach(data => {
            const normalizedMovieId = Number(data?.movieId);
            if (!Number.isInteger(normalizedMovieId) || normalizedMovieId <= 0) return;
            ratingsByMovieId.set(String(normalizedMovieId), this.toRatingViewModel(data));
        });

        const rejectedRequests = settledRequests.filter(result => result.status === 'rejected');
        if (rejectedRequests.length > 0) {
            console.warn('[RatingService] Some batch personal-rating queries failed:', {
                userId,
                rejectedRequests: rejectedRequests.length,
                requestedMovies: normalizedMovieIds.length,
                resolvedRatings: ratingsByMovieId.size
            });
        }

        return ratingsByMovieId;
    }

    /**
     * Get average rating for a movie
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<Object>} - Average rating and count
     */
    async getMovieAverageRating(movieId) {
        const startTime = performance.now();
        try {
            const queryStart = performance.now();
            const query = this.db.collection(this.collection)
                .where('movieId', '==', movieId);

            const results = await query.get();
            const queryTime = Math.round(performance.now() - queryStart);
            
            if (results.empty) {
                const totalTime = Math.round(performance.now() - startTime);
                if (totalTime > 50) {
                    console.log(`⏱️ [RatingService] getMovieAverageRating(${movieId}): ${totalTime}ms (empty)`);
                }
                return { average: 0, count: 0 };
            }

            const calcStart = performance.now();
            const currentRatings = this.getCurrentRatings(results.docs.map(doc => ({ id: doc.id, ...doc.data() })));
            const totalRating = currentRatings.reduce((sum, data) => sum + Number(data.rating), 0);
            const count = currentRatings.length;

            const average = count > 0 ? Math.round((totalRating / count) * 10) / 10 : 0;
            const calcTime = Math.round(performance.now() - calcStart);
            
            const totalTime = Math.round(performance.now() - startTime);
            if (totalTime > 100) {
                console.log(`⏱️ [RatingService] getMovieAverageRating(${movieId}): ${totalTime}ms (query: ${queryTime}ms, calc: ${calcTime}ms, count: ${count})`);
            }

            return { average, count };
        } catch (error) {
            const totalTime = Math.round(performance.now() - startTime);
            console.error(`❌ [RatingService] Error getting movie average rating for ${movieId} (${totalTime}ms):`, error);
            return { average: 0, count: 0 };
        }
    }

    /**
     * Get average ratings for multiple movies in batch (optimized)
     * @param {Array<number>} movieIds - Array of Kinopoisk movie IDs
     * @returns {Promise<Object>} - Map of movieId to {average, count}
     */
    async getBatchMovieAverageRatings(movieIds) {
        const startTime = performance.now();
        console.group('[RatingService] getBatchMovieAverageRatings');
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
                return await this.fetchAverageRatingsFromFirestore(movieIds);
            }

            // Read the dict cache
            let result = await chrome.storage.local.get(['average_ratings_dict']);
            let dict = result.average_ratings_dict;

            // If empty, run migration
            if (!dict || Object.keys(dict).length === 0) {
                dict = await this.migrateAverageRatingsCache();
            }

            const CACHE_DURATION = 24 * 60 * 60 * 1000; // 24 hours
            const now = Date.now();
            const averages = {};
            const cacheMissIds = [];

            movieIds.forEach(id => {
                const cached = dict[id];
                if (cached && (now - cached.updatedAt) < CACHE_DURATION) {
                    averages[id] = {
                        average: cached.average,
                        count: cached.count
                    };
                } else {
                    cacheMissIds.push(id);
                }
            });

            if (cacheMissIds.length > 0) {
                console.log(`[RatingService] Cache miss for ${cacheMissIds.length} of ${movieIds.length} movies. Fetching from Firestore...`);
                const freshAverages = await this.fetchAverageRatingsFromFirestore(cacheMissIds);
                
                // Merge fresh averages into dict
                Object.keys(freshAverages).forEach(id => {
                    dict[id] = {
                        average: freshAverages[id].average,
                        count: freshAverages[id].count,
                        updatedAt: now
                    };
                    averages[id] = freshAverages[id];
                });

                // Write dict back to storage
                await chrome.storage.local.set({ average_ratings_dict: dict });
            } else {
                console.log(`[RatingService] Using cached average ratings. Time: ${(performance.now() - startTime).toFixed(2)}ms`);
            }

            console.groupEnd();
            return averages;
        } catch (error) {
            console.error('[RatingService] Error batch loading average ratings:', error);
            console.groupEnd();
            
            // Fallback: return empty averages
            const averages = {};
            for (const movieId of movieIds) {
                averages[movieId] = { average: 0, count: 0 };
            }
            return averages;
        }
    }

    /**
     * Load the current (deduplicated) rating documents for several movies.
     * Numeric and legacy string movie IDs are queried together; chunks run in parallel.
     * @param {Array<number|string>} movieIds - Kinopoisk movie IDs
     * @returns {Promise<{normalizedMovieIds: number[], currentRatings: Array}>}
     */
    async fetchCurrentRatingsForMovies(movieIds) {
        // Firestore 'in' limit is 30
        const normalizedMovieIds = [...new Set((movieIds || [])
            .map(movieId => Number(movieId))
            .filter(movieId => Number.isInteger(movieId) && movieId > 0))];
        const queryMovieIds = normalizedMovieIds.flatMap(movieId => [movieId, String(movieId)]);
        const CHUNK_SIZE = 30;
        const movieIdChunks = [];
        for (let i = 0; i < queryMovieIds.length; i += CHUNK_SIZE) {
            movieIdChunks.push(queryMovieIds.slice(i, i + CHUNK_SIZE));
        }

        const snapshots = await Promise.all(movieIdChunks.map(chunk => this.db.collection(this.collection)
            .where('movieId', 'in', chunk)
            .get()));

        const allResults = [];
        snapshots.forEach(snapshot => {
            snapshot.forEach(doc => allResults.push({ id: doc.id, ...doc.data() }));
        });

        return {
            normalizedMovieIds,
            currentRatings: this.getCurrentRatings(allResults)
        };
    }

    /**
     * Batched replacement for calling getMovieRatings() once per movie: one query
     * set returns both per-movie averages and per-movie rater lists.
     * @param {Array<number|string>} movieIds - Kinopoisk movie IDs
     * @param {number} limit - Maximum raters per movie
     * @returns {Promise<{averages: Object, ratersByMovie: Map<number, Array>}>}
     */
    async getMovieRatingsBatch(movieIds, limit = 20, options = {}) {
        const { normalizedMovieIds, currentRatings } = await this.fetchCurrentRatingsForMovies(movieIds);
        const averages = this.buildAverageRatings(normalizedMovieIds, currentRatings, movieIds);

        const grouped = new Map(normalizedMovieIds.map(movieId => [movieId, []]));
        currentRatings.forEach(rating => {
            const movieId = Number(rating.movieId);
            if (grouped.has(movieId)) grouped.get(movieId).push(rating);
        });

        const ratersByMovie = new Map();
        grouped.forEach((ratings, movieId) => {
            // Same ordering as getMovieRatings(): newest createdAt first
            ratings.sort((a, b) => {
                const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt) || new Date(0);
                const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt) || new Date(0);
                return dateB - dateA;
            });
            ratersByMovie.set(movieId, ratings.slice(0, limit).map(rating => this.toRatingViewModel(rating, options)));
        });

        return { averages, ratersByMovie };
    }

    async fetchAverageRatingsFromFirestore(movieIds) {
        const { normalizedMovieIds, currentRatings } = await this.fetchCurrentRatingsForMovies(movieIds);
        return this.buildAverageRatings(normalizedMovieIds, currentRatings, movieIds);
    }

    buildAverageRatings(normalizedMovieIds, currentRatings, movieIds = []) {
        const movieRatings = {};
        currentRatings.forEach(data => {
            const movieId = Number(data.movieId);
            if (!Number.isInteger(movieId) || movieId <= 0) return;
            if (!movieRatings[movieId]) {
                movieRatings[movieId] = { ratings: [], count: 0 };
            }
            const ratingValue = Number(data.rating);
            if (!Number.isFinite(ratingValue)) return;
            movieRatings[movieId].ratings.push(ratingValue);
            movieRatings[movieId].count++;
        });

        const averages = {};
        for (const movieId of normalizedMovieIds) {
            if (movieRatings[movieId]) {
                const ratings = movieRatings[movieId].ratings;
                const total = ratings.reduce((sum, rating) => sum + rating, 0);
                const average = Math.round((total / ratings.length) * 10) / 10;
                averages[movieId] = { average, count: ratings.length };
            } else {
                averages[movieId] = { average: 0, count: 0 };
            }
        }

        // Keep the response compatible with callers that use string keys.
        movieIds.forEach(movieId => {
            const normalizedMovieId = Number(movieId);
            if (averages[normalizedMovieId]) averages[movieId] = averages[normalizedMovieId];
        });
        return averages;
    }

    /**
     * Get all ratings chronologically (for feed)
     * @param {number} limit - Maximum number of ratings to return
     * @param {string|DocumentSnapshot} lastDocInput - Last document ID or snapshot for pagination
     * @param {string|null} userId - Optional user ID to filter ratings
     * @param {Object} options - View-model options and opt-in throwOnError
     * @returns {Promise<Object>} - Ratings and pagination info
     */
    async getAllRatings(limit = 50, lastDocInput = null, userId = null, options = {}) {
        try {
            let query = this.db.collection(this.collection);

            if (userId) {
                query = query.where('userId', '==', userId);
            }

            query = query.orderBy('createdAt', 'desc').limit(limit);

            if (lastDocInput) {
                if (typeof lastDocInput === 'string') {
                    // It's a document ID string
                    const lastDoc = await this.db.collection(this.collection).doc(lastDocInput).get();
                    if (lastDoc.exists) {
                        query = query.startAfter(lastDoc);
                    }
                } else if (lastDocInput.id && typeof lastDocInput.get === 'function') {
                    // It's likely a DocumentSnapshot
                    query = query.startAfter(lastDocInput);
                }
            }

            const results = await query.get();
            const ratings = [];

            results.forEach(doc => {
                ratings.push(this.toRatingViewModel({ id: doc.id, ...doc.data() }, options));
            });

            const lastDoc = results.docs.length > 0 ? results.docs[results.docs.length - 1] : null;

            return {
                ratings,
                hasMore: results.size === limit,
                lastDocId: lastDoc ? lastDoc.id : null,
                lastDoc: lastDoc // Return the actual snapshot for better pagination performance
            };
        } catch (error) {
            console.error('Error getting all ratings:', error);
            if (options?.throwOnError === true) throw error;
            return { ratings: [], hasMore: false, lastDocId: null, lastDoc: null };
        }
    }

    /**
     * Get user's ratings by movie IDs
     * @param {string} userId - User ID
     * @param {Array<number>} movieIds - Array of movie IDs
     * @returns {Promise<Array>} - User's ratings for specified movies
     */
    async getUserRatingsByMovieIds(userId, movieIds) {
        try {
            if (!userId || !movieIds || movieIds.length === 0) {
                return [];
            }

            const ratings = [];
            
            for (const movieId of movieIds) {
                const rating = await this.getRating(userId, movieId);
                if (rating) {
                    ratings.push(rating);
                }
            }

            return ratings;
        } catch (error) {
            console.error('Error getting user ratings by movie IDs:', error);
            return [];
        }
    }

    /**
     * Get user's ratings
     * @param {string} userId - User ID
     * @param {number} limit - Maximum number of ratings
     * @returns {Promise<Array>} - User's ratings
     */
    async getUserRatings(userId, limit = 50) {
        try {
            // Check session cache first
            const cacheKey = `userRatings_${userId}_${limit}`;
            const cached = sessionStorage.getItem(cacheKey);
            if (cached) {
                return JSON.parse(cached);
            }
            
            // Temporary fix: remove orderBy to avoid index requirement
            const query = this.db.collection(this.collection)
                .where('userId', '==', userId)
                .limit(limit);

            const results = await query.get();
            const ratings = [];

            results.forEach(doc => {
                ratings.push({ id: doc.id, ...doc.data() });
            });

            // Sort in memory by createdAt desc
            ratings.sort((a, b) => {
                const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt) || new Date(0);
                const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt) || new Date(0);
                return dateB - dateA;
            });
            
            // Cache for this session
            sessionStorage.setItem(cacheKey, JSON.stringify(ratings));

            return ratings;
        } catch (error) {
            console.error('Error getting user ratings:', error);
            return [];
        }
    }

    /**
     * Delete a rating
     * @param {string} userId - User ID
     * @param {string} ratingId - Rating document ID
     * @returns {Promise<boolean>} - Success status
     */
    async deleteRating(userId, ratingId) {
        try {
            const ratingRef = this.db.collection(this.collection).doc(ratingId);
            const ratingDoc = await ratingRef.get();

            if (!ratingDoc.exists) {
                throw new Error('Rating not found');
            }

            if (ratingDoc.data().userId !== userId) {
                throw new Error('Unauthorized to delete this rating');
            }

            const ratingData = ratingDoc.data();
            const movieId = ratingData?.movieId;
            // Public title deletion never touches private episode scores.
            await ratingRef.delete();
            // The local movie cache usually still holds the IMDb ID for the deletion.
            this.resolveMovieDataForRating(movieId)
                .catch(() => null)
                .then(movieData => this.syncExternalRating(movieId, movieData, null));

            // Invalidate cache
            await this.invalidateRatingsCache(userId);
            await this.invalidateAverageRatingsCache(movieId);

            return true;
        } catch (error) {
            console.error('Error deleting rating:', error);
            throw new Error(`Failed to delete rating: ${error.message}`, { cause: error });
        }
    }

    /**
     * Get ratings for a specific movie
     * @param {number} movieId - Kinopoisk movie ID
     * @param {number} limit - Maximum number of ratings
     * @returns {Promise<Array>} - Movie ratings
     */
    async getMovieRatings(movieId, limit = 20, options = {}) {
        try {
            const ratings = [];
            const normalizedMovieId = Number(movieId);
            const movieIdCandidates = [...new Set([
                normalizedMovieId,
                String(movieId)
            ])].filter(candidate => candidate !== 'NaN' && candidate !== undefined);

            for (const movieIdCandidate of movieIdCandidates) {
                const query = this.db.collection(this.collection)
                    .where('movieId', '==', movieIdCandidate);
                const results = await query.get();

                results.forEach(doc => {
                    if (!ratings.some(rating => rating.id === doc.id)) {
                        ratings.push({ id: doc.id, ...doc.data() });
                    }
                });
            }

            // Sort by createdAt descending in memory (to avoid index requirement)
            const currentRatings = this.getCurrentRatings(ratings);
            currentRatings.sort((a, b) => {
                const dateA = a.createdAt?.toDate?.() || new Date(a.createdAt) || new Date(0);
                const dateB = b.createdAt?.toDate?.() || new Date(b.createdAt) || new Date(0);
                return dateB - dateA;
            });

            // Apply limit after sorting
            return currentRatings.slice(0, limit).map(rating => this.toRatingViewModel(rating, options));
        } catch (error) {
            console.error('Error getting movie ratings:', error);
            return [];
        }
    }

    /**
     * Get rating statistics for a user
     * @param {string} userId - User ID
     * @returns {Promise<Object>} - User rating statistics
     */
    async getUserRatingStats(userId) {
        try {
            const query = this.db.collection(this.collection)
                .where('userId', '==', userId);

            const results = await query.get();
            
            let totalRatings = 0;
            let averageRating = 0;
            let ratingDistribution = {};

            this.getCurrentRatings(results.docs.map(doc => ({ id: doc.id, ...doc.data() }))).forEach(data => {
                totalRatings++;
                averageRating += data.rating;
                
                const rating = data.rating;
                ratingDistribution[rating] = (ratingDistribution[rating] || 0) + 1;
            });

            averageRating = totalRatings > 0 ? Math.round((averageRating / totalRatings) * 10) / 10 : 0;

            return {
                totalRatings,
                averageRating,
                ratingDistribution
            };
        } catch (error) {
            console.error('Error getting user rating stats:', error);
            return {
                totalRatings: 0,
                averageRating: 0,
                ratingDistribution: {}
            };
        }
    }

    /**
     * Get all unique movie IDs that have ratings
     * @returns {Promise<Array<number>>} - Array of movie IDs with ratings
     */
    async getRatedMovieIds() {
        try {
            const snapshot = await this.db.collection(this.collection).get();
            const movieIds = new Set();
            
            snapshot.forEach(doc => {
                const data = doc.data();
                if (data.movieId) {
                    movieIds.add(data.movieId);
                }
            });
            
            return Array.from(movieIds);
        } catch (error) {
            console.error('Error getting rated movie IDs:', error);
            return [];
        }
    }

    /**
     * Update user profile data in all their ratings
     * @param {string} userId - User ID
     * @param {string} userName - New user display name
     * @param {string} userPhoto - New user photo URL
     * @returns {Promise<number>} - Number of ratings updated
     */
    async updateUserProfileInRatings(userId, userName, userPhoto) {
        try {
            const query = this.db.collection(this.collection)
                .where('userId', '==', userId);

            const results = await query.get();
            
            if (results.empty) {
                return 0;
            }

            const batch = this.db.batch();
            let updateCount = 0;

            results.forEach(doc => {
                const updateData = {
                    userName: userName,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                    ...this.getLegacyEpisodeFieldsToDelete(doc.data())
                };
                
                if (userPhoto) {
                    updateData.userPhoto = userPhoto;
                }
                
                batch.update(doc.ref, updateData);
                updateCount++;
            });

            await batch.commit();

            // Clear ratings cache after update
            try {
                const ratingsCacheService = window.firebaseManager?.getRatingsCacheService();
                if (ratingsCacheService) {
                    await ratingsCacheService.clearCache();
                }
            } catch (cacheError) {
                console.warn('Failed to clear ratings cache after profile update:', cacheError.message);
            }

            return updateCount;
        } catch (error) {
            console.error('Error updating user profile in ratings:', error);
            throw new Error(`Failed to update user profile in ratings: ${error.message}`, { cause: error });
        }
    }

    /**
     * Listen to real-time rating updates
     * @param {Function} callback - Callback function for updates
     * @returns {Function} - Unsubscribe function
     */
    listenToRatings(callback) {
        const unsubscribe = this.db.collection(this.collection)
            .orderBy('createdAt', 'desc')
            .limit(50)
            .onSnapshot((snapshot) => {
                const ratings = [];
                snapshot.forEach(doc => {
                    ratings.push({ id: doc.id, ...doc.data() });
                });
                callback(ratings);
            });

        return unsubscribe;
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = RatingService;
}
if (typeof window !== 'undefined') {
    window.RatingService = RatingService;
}
