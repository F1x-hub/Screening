/**
 * RatingService - Service for managing movie ratings and comments
 * Handles user ratings, average calculations, and rating feeds
 */
class RatingService {
    static DRAFT_PREFIX = 'rating_draft_v1_';
    // The ratings of a person as this browser keeps them; sign-out removes every `profile_cache_` key.
    static STORE_PREFIX = 'profile_cache_ratings_';
    static STORE_LIMIT = 6;
    static REUSE_MS = 60 * 1000;

    constructor(firebaseManager) {
        this.firebaseManager = firebaseManager;
        this.db = firebaseManager.db;
        this.collection = 'ratings';
        this.userRatings = new Map(); // userId -> { promise, at }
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
                _ratingTimestampMillis: this.getRatingTimestampMillis(rating)
            };
            const current = currentByUserAndMovie.get(key);

            if (!current
                || (candidate._isCanonicalRating && !current._isCanonicalRating)
                || (candidate._isCanonicalRating === current._isCanonicalRating
                    && (candidate._ratingTimestampMillis > current._ratingTimestampMillis
                        || (candidate._ratingTimestampMillis === current._ratingTimestampMillis
                            && candidate.id > current.id)))) {
                currentByUserAndMovie.set(key, candidate);
            }
        }

        return [...currentByUserAndMovie.values()].map(({
            _isCanonicalRating,
            _ratingTimestampMillis,
            ...rating
        }) => rating);
    }

    // ---------- the ratings of a person ----------

    /**
     * Every rating of a person as it is stored, read at most once a minute; whoever asks meanwhile shares
     * the read. This browser keeps them, so a later visit asks only for the ratings changed since the newest
     * change it knows (`updatedAt`, or `contentUpdatedAt` of an edited text) and for their number; another
     * number means that one was deleted elsewhere, and all of them are read again.
     * Anyone may read ratings, so nothing here waits for the sign-in.
     * @param {string} userId
     * @returns {Promise<Object[]>} rejects when the database does not answer
     */
    loadUserRatings(userId) {
        const known = this.userRatings.get(userId);
        if (known && Date.now() - known.at < RatingService.REUSE_MS) return known.promise;
        const entry = { promise: this.readUserRatings(userId), at: Date.now() };
        this.userRatings.set(userId, entry);
        entry.promise.catch(() => {
            if (this.userRatings.get(userId) === entry) this.userRatings.delete(userId);
        });
        return entry.promise;
    }

    /** The next `loadUserRatings` asks the database. */
    forgetUserRatings(userId) {
        this.userRatings.delete(userId);
    }

    async readUserRatings(userId) {
        const kept = await this.readKeptRatings(userId);
        if (kept) {
            try {
                const ratings = await this.refreshRatings(userId, kept);
                if (ratings) return ratings;
            } catch (error) {
                // A database that is silent now would be silent to the whole read too.
                if (error?.code === 'unavailable') throw error;
                console.warn('[RatingService] The kept ratings were not refreshed, reading all of them:', error);
            }
        }
        const ratings = await this.queryRatings(userId);
        await this.keepRatings(userId, ratings);
        return ratings;
    }

    /** The kept ratings with what changed since; null when they cannot be trusted. */
    async refreshRatings(userId, { ratings, syncedAt }) {
        const [changed, edited, total] = await Promise.all([
            this.queryRatings(userId, 'updatedAt', syncedAt),
            this.queryRatings(userId, 'contentUpdatedAt', syncedAt),
            this.firebaseManager.countDocuments(this.collection, { field: 'userId', value: userId })
        ]);
        const byId = new Map([...ratings, ...changed, ...edited].map(rating => [rating.id, rating]));
        if (byId.size !== total) return null;
        const fresh = [...byId.values()];
        if (changed.length || edited.length) await this.keepRatings(userId, fresh);
        return fresh;
    }

    async queryRatings(userId, changedField, since) {
        const { rows } = await this.firebaseManager.queryFields(this.collection, {
            where: [['userId', '==', userId], ...(changedField ? [[changedField, '>=', new Date(since)]] : [])]
        });
        // A light read brings times as text; whoever shows ratings expects those of the SDK.
        for (const row of rows) {
            for (const name of ['createdAt', 'updatedAt', 'contentUpdatedAt', 'favoritedAt']) {
                if (row[name]) row[name] = firebase.firestore.Timestamp.fromMillis(Date.parse(row[name]));
            }
        }
        return rows;
    }

    static storeKey(userId) {
        return `${RatingService.STORE_PREFIX}${userId}`;
    }

    // Firestore Timestamps survive chrome.storage as {__ts: [seconds, nanoseconds]}.
    static packRating(rating) {
        return Object.fromEntries(Object.entries(rating).map(([name, value]) => [name,
            typeof value?.toMillis === 'function' ? { __ts: [value.seconds, value.nanoseconds || 0] } : value]));
    }

    static unpackRating(rating) {
        return Object.fromEntries(Object.entries(rating).map(([name, value]) => [name,
            Array.isArray(value?.__ts) ? new firebase.firestore.Timestamp(...value.__ts) : value]));
    }

    /** What this browser keeps of a person's ratings, or of the `isWanted` ones: `{ ratings, syncedAt }`, or null. */
    async readKeptRatings(userId, isWanted = () => true) {
        const key = RatingService.storeKey(userId);
        const kept = (await chrome.storage.local.get(key))[key];
        return kept?.v === 1 && kept.syncedAt > 0 && Array.isArray(kept.ratings)
            ? { syncedAt: kept.syncedAt, ratings: kept.ratings.filter(isWanted).map(RatingService.unpackRating) }
            : null;
    }

    /** The kept score of one film, null without one. Kept texts may be old, so they are left undefined: not known. */
    async readKeptRating(userId, movieId) {
        const kept = await this.readKeptRatings(userId, item => Number(item.movieId) === Number(movieId));
        const [rating] = this.getCurrentRatings(kept?.ratings || []);
        return rating ? { id: rating.id, rating: rating.rating, comment: undefined, review: undefined } : null;
    }

    async keepRatings(userId, ratings) {
        const key = RatingService.storeKey(userId);
        const syncedAt = Math.max(0, ...ratings.flatMap(({ updatedAt, contentUpdatedAt, createdAt }) => (
            [updatedAt, contentUpdatedAt, createdAt].map(time => time?.toMillis?.() || 0))));
        try {
            if (!syncedAt) {
                await chrome.storage.local.remove(key);
                return;
            }
            await chrome.storage.local.set({ [key]: { v: 1, syncedAt, savedAt: Date.now(), ratings: ratings.map(RatingService.packRating) } });
            // One's own ratings and those of the last few people whose profile was open.
            const own = RatingService.storeKey(this.firebaseManager.getCurrentUser?.()?.uid);
            const others = (await chrome.storage.local.getKeys()).filter(name => name.startsWith(RatingService.STORE_PREFIX) && name !== own);
            if (others.length < RatingService.STORE_LIMIT) return;
            const newestFirst = Object.entries(await chrome.storage.local.get(others)).sort(([, a], [, b]) => (b?.savedAt || 0) - (a?.savedAt || 0));
            await chrome.storage.local.remove(newestFirst.slice(RatingService.STORE_LIMIT - 1).map(([name]) => name));
        } catch (error) {
            console.warn('[RatingService] The ratings were not kept:', error);
        }
    }

    /** The kept ratings follow a write of this browser: cards show the score before the database is asked. */
    async changeKeptRating(userId, { id, movieId, rating }) {
        const key = RatingService.storeKey(userId);
        const kept = (await chrome.storage.local.get(key))[key];
        if (!Array.isArray(kept?.ratings)) return;
        const others = kept.ratings.filter(item => item.id !== id);
        // A new one is the newest until the database tells its time.
        const stored = kept.ratings.find(item => item.id === id) || { createdAt: { __ts: [Math.floor(Date.now() / 1000), 0] } };
        const ratings = rating ? [...others, { ...stored, id, userId, movieId, rating }] : others;
        await chrome.storage.local.set({ [key]: { ...kept, ratings } });
    }

    /** One rating for a film, the newest first. */
    newestFirst(ratings) {
        const created = ({ createdAt }) => this.getRatingTimestampMillis({ createdAt });
        return this.getCurrentRatings(ratings).sort((a, b) => created(b) - created(a));
    }

    /** Film ID -> score, one for a film. */
    scoresOf(ratings) {
        return new Map(this.getCurrentRatings(ratings)
            .map(({ movieId, rating }) => [String(Number(movieId)), Number(rating) || 0])
            .filter(([movieId, score]) => Number(movieId) > 0 && score > 0));
    }

    /**
     * The scores a person gave, a Map of film ID -> 1–10, for the marks on cards. `draw` gets those this
     * browser keeps at once, and again whenever the database or another tab has other ones.
     * @param {string} userId
     * @param {(scores: Map<string, number>) => void} draw
     * @param {Map<string, number>} [drawn] - what the page shows already
     * @returns {Promise<void>} when the database has answered; rejects when it does not
     */
    async followScores(userId, draw, drawn = null) {
        const key = RatingService.storeKey(userId);
        const show = ratings => {
            const scores = this.scoresOf(ratings);
            if (drawn?.size === scores.size && [...scores].every(([movieId, score]) => drawn.get(movieId) === score)) return;
            drawn = scores;
            draw(scores);
        };
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes[key]?.newValue) show(changes[key].newValue.ratings.map(RatingService.unpackRating));
        });
        const kept = await this.readKeptRatings(userId);
        if (kept) show(kept.ratings);
        show(await this.loadUserRatings(userId));
    }

    /** The same scores for a choice made once: the kept ones, refreshed behind it, or the database's when there are none. */
    async getScores(userId) {
        const kept = await this.readKeptRatings(userId);
        const read = this.loadUserRatings(userId);
        if (!kept) return this.scoresOf(await read);
        read.catch(error => console.warn('[RatingService] The kept ratings were not refreshed:', error));
        return this.scoresOf(kept.ratings);
    }

    /** Drops the lists of recent ratings the popup keeps (RatingsCacheService). */
    async clearRatingsCacheStorage() {
        const lists = (await chrome.storage.local.getKeys()).filter(key => key.startsWith('recent_ratings_'));
        if (lists.length) await chrome.storage.local.remove(lists);
    }

    /**
     * Every change of a rating passes here: the ratings this browser keeps follow it, the popup's lists go
     * and the achievements may have moved. The Ratings page keeps its copy (`ratings_cache_{uid}`): it
     * opens with it and always reads the fresh list behind.
     * @param {string} userId
     * @param {{id: string, movieId?: number, rating?: number}} [changed] - without a score it was deleted
     */
    async invalidateRatingsCache(userId, changed = null) {
        try {
            this.forgetUserRatings(userId);
            globalThis.firebaseManager?.markAchievementsPending?.(userId);
            // Only the popup has the class; a list it is reading now must not be kept either.
            const lists = typeof RatingsCacheService === 'function' ? window.firebaseManager.getRatingsCacheService() : null;
            await Promise.all([
                lists ? lists.clearCache() : this.clearRatingsCacheStorage(),
                changed && this.changeKeptRating(userId, changed)
            ]);
        } catch (error) {
            console.warn('RatingService: Failed to invalidate cache', error);
        }
    }

    /** Where the rating dialog keeps what a film's rating has not stored yet (localStorage). */
    draftKey(userId, movieId) {
        return `${RatingService.DRAFT_PREFIX}${userId}_${movieId}`;
    }

    /**
     * Stores what the rating dialog asked for: the texts alone, or the rating with the texts
     * that were changed.
     * @param {Object} user - the signed-in user
     * @param {number} movieId - Kinopoisk movie ID
     * @param {Object|null} movieData - Movie data to cache
     * @param {Object} request - see RatingDialog.js
     * @returns {Promise<Object>} the rating as it is stored
     */
    async saveRequest(user, movieId, movieData, request) {
        const { rating, comment, review, existingId, ratingChanged, commentChanged, reviewChanged } = request;
        const reviewPatch = reviewChanged ? { review } : {};
        if (existingId && !ratingChanged) {
            return this.updateRatingText(user.uid, existingId, commentChanged ? { comment, ...reviewPatch } : reviewPatch);
        }
        const profile = await this.firebaseManager.getUserService().getUserProfile(user.uid);
        // A dialog opened before Firebase confirmed the sign-in knows only whose it is.
        const account = this.firebaseManager.getCurrentUser() || user;
        return this.addOrUpdateRating(
            user.uid, Utils.getDisplayName(profile, account), profile?.photoURL || account.photoURL || '',
            movieId, rating, commentChanged ? comment : null, movieData, reviewPatch
        );
    }

    /**
     * Ends the saves of a page that was closed before the server answered: the rating dialog
     * keeps the request in the film's draft. A save that still runs in another tab holds the
     * lock of its film, and its request is gone when the lock is free.
     */
    async finishSaves(user) {
        const prefix = this.draftKey(user.uid, '');
        const keys = Object.keys(localStorage).filter(key => key.startsWith(prefix));
        await Promise.all(keys.map(key => navigator.locks.request(key, async () => {
            const text = localStorage.getItem(key);
            const { request, ...draft } = JSON.parse(text) || {};
            if (!request) return;
            // Written again meanwhile: the draft of a newer choice.
            const isSame = () => localStorage.getItem(key) === text;
            try {
                await this.saveRequest(user, Number(key.slice(prefix.length)), null, request);
                if (isSame()) localStorage.removeItem(key);
            } catch (error) {
                // Refused for good: the choice stays in the dialog as a draft. Anything else is
                // tried again by the next page.
                if (error.cause?.code === 'permission-denied' && isSame()) localStorage.setItem(key, JSON.stringify(draft));
            }
        })));
    }

    /**
     * Add or update a user's rating for a movie
     * @param {string} userId - User ID
     * @param {string} userName - User display name
     * @param {string} userPhoto - User photo URL
     * @param {number} movieId - Kinopoisk movie ID
     * @param {number} rating - Rating (1-10)
     * @param {string|null} comment - Optional comment (max 500 chars); null keeps the stored one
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

            // null: the comment was not edited, so the stored one stays as it is.
            const keepComment = comment === null;
            const normalizedComment = config.normalizeComment(keepComment || comment === undefined ? '' : String(comment));
            const hasReviewOption = Boolean(options && typeof options === 'object'
                && Object.prototype.hasOwnProperty.call(options, 'review'));
            const normalizedReview = hasReviewOption ? this.normalizeReviewForWrite(options.review) : null;

            const canonicalRatingId = this.getRatingDocumentId(userId, movieId);
            const [existingRating, resolvedMovieData] = await Promise.all([
                // Legacy documents stay updateable until the separately approved
                // data migration runs. New ratings always use the canonical ID.
                this.getRating(userId, movieId),
                this.resolveMovieDataForRating(movieId, movieData)
            ]);

            const ratingVal = Number(rating);
            const ratingRef = this.db.collection(this.collection).doc(existingRating?.id || canonicalRatingId);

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
                if (keepComment && actualExistingData) ratingData.comment = actualExistingData.comment || '';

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

            // The rating is stored. What follows from it runs side by side, and none of it
            // can fail the save.
            const [bookmarkChange] = await Promise.all([
                // «Оценка → Просмотрено»: every rating save passes here.
                this.applyBookmarkRule(userId, movieId, resolvedMovieData || movieData),
                this.cacheRatedMovie(resolvedMovieData),
                this.invalidateRatingsCache(userId, { id: ratingRef.id, movieId, rating: ratingVal })
            ]);
            if (bookmarkChange) result.bookmarkChange = bookmarkChange;

            this.syncExternalRating(movieId, resolvedMovieData || movieData, ratingVal);

            return result;
        } catch (error) {
            console.error('Error adding/updating rating:', error);
            throw new Error(`Failed to save rating: ${error.message}`, { cause: error });
        }
    }

    /** Keeps the name, poster and flags of a rated film in Firestore. */
    async cacheRatedMovie(movieData) {
        if (!movieData) return;
        try {
            await window.firebaseManager?.getMovieCacheService()?.cacheMovie(movieData, true);
        } catch (error) {
            console.warn('Failed to cache movie after rating:', error.message);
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

            await this.invalidateRatingsCache(userId);
            return result;
        } catch (error) {
            console.error('Error updating rating text:', error);
            throw new Error(`Failed to update rating text: ${error.message}`, { cause: error });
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
        delete normalized.updatedAt; // the Cloud Function's own, and light reads bring it as text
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
     * The user's rating of a film. Throws when the database did not answer.
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<Object|null>} - the rating, null without one
     */
    async getRating(userId, movieId) {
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
    }

    /**
     * Load the current (deduplicated) rating documents for several movies.
     * Numeric and legacy string movie IDs are queried together; chunks run in parallel.
     * @param {Array<number|string>} movieIds - Kinopoisk movie IDs
     * @param {Array} [known] - rating documents that are here already (readEveryRating)
     * @returns {Promise<{normalizedMovieIds: number[], currentRatings: Array}>}
     */
    async fetchCurrentRatingsForMovies(movieIds, known) {
        // Firestore 'in' limit is 30
        const normalizedMovieIds = [...new Set((movieIds || [])
            .map(movieId => Number(movieId))
            .filter(movieId => Number.isInteger(movieId) && movieId > 0))];
        if (known) return { normalizedMovieIds, currentRatings: this.getCurrentRatings(known) };

        const queryMovieIds = normalizedMovieIds.flatMap(movieId => [movieId, String(movieId)]);
        const CHUNK_SIZE = 30;
        const movieIdChunks = [];
        for (let i = 0; i < queryMovieIds.length; i += CHUNK_SIZE) {
            movieIdChunks.push(queryMovieIds.slice(i, i + CHUNK_SIZE));
        }

        const answers = await Promise.all(movieIdChunks.map(chunk =>
            this.firebaseManager.queryFields(this.collection, { where: [['movieId', 'in', chunk]] })));

        return {
            normalizedMovieIds,
            currentRatings: this.getCurrentRatings(answers.flatMap(({ rows }) => rows))
        };
    }

    /** Every rating there is, in one request: for a list of all rated films no more documents than film by film. */
    async readEveryRating() {
        return (await this.firebaseManager.queryFields(this.collection, {})).rows;
    }

    /**
     * Batched replacement for calling getMovieRatings() once per movie: one query
     * set returns both per-movie averages and per-movie rater lists.
     * @param {Array<number|string>} movieIds - Kinopoisk movie IDs
     * @param {number} limit - Maximum raters per movie
     * @param {Object} [options]
     * @param {Array} [options.known] - rating documents that are here already (readEveryRating)
     * @returns {Promise<{averages: Object, ratersByMovie: Map<number, Array>}>}
     */
    async getMovieRatingsBatch(movieIds, limit = 20, { known, ...options } = {}) {
        const { normalizedMovieIds, currentRatings } = await this.fetchCurrentRatingsForMovies(movieIds, known);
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

            await this.invalidateRatingsCache(userId, { id: ratingId });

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
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = RatingService;
}
if (typeof window !== 'undefined') {
    window.RatingService = RatingService;
}
