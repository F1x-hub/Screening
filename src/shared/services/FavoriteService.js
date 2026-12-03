/**
 * FavoriteService - Service for managing unified user bookmarks (Favorites, Watching, Plan to Watch)
 * Handles adding, removing, and retrieving movies with status
 */
class FavoriteService {
    /** The three statuses a bookmark has. «Избранное» is the `isFavorite` mark on top of one. */
    static STATUSES = ['watching', 'plan_to_watch', 'watched'];

    /** The status older records carry instead of `watched` + `isFavorite: true`. */
    static LEGACY_FAVORITE = 'favorite';

    static FAVORITE_MIGRATION_KEY_PREFIX = 'bookmarks_favorite_mark_migrated_v1_';
    static RATING_MIGRATION_KEY_PREFIX = 'bookmarks_rating_watched_migrated_v1_';
    // One-time moves: the account document decides (users/{uid}/settings/migrations, a field per
    // move); the chrome.storage.local key is only a cache that saves the read.
    static MIGRATIONS = {
        favoriteMark: 'bookmarks_favorite_mark_migrated_v1_',
        ratedToWatched: 'bookmarks_rating_watched_migrated_v1_'
    };
    // A move the rules refused (an unapproved account) is not tried again until the browser restarts.
    static MIGRATION_DENIED_KEY = 'bookmarks_migration_denied_v1';
    static deniedMigrations = new Set();
    static MIGRATION_BATCH_SIZE = 400;

    /** True when the bookmark carries the heart, in the new field or the legacy status. */
    static isFavoriteBookmark(bookmark) {
        return Boolean(bookmark && (bookmark.isFavorite === true || bookmark.status === FavoriteService.LEGACY_FAVORITE));
    }

    /**
     * A bookmark as the rest of the extension reads it: one of the three statuses and a
     * boolean `isFavorite`. A legacy `favorite` record reads as watched with the heart.
     */
    static normalizeBookmark(bookmark) {
        if (!bookmark || typeof bookmark !== 'object') return bookmark;
        if (bookmark.status === FavoriteService.LEGACY_FAVORITE) {
            return { ...bookmark, status: 'watched', isFavorite: true };
        }
        return { ...bookmark, isFavorite: bookmark.isFavorite === true };
    }

    /** Whether a normalized bookmark belongs to a list: a status, `favorite` (hearts) or `all`. */
    static matchesList(bookmark, list) {
        if (!bookmark) return false;
        if (!list || list === 'all') return true;
        if (list === FavoriteService.LEGACY_FAVORITE) return FavoriteService.isFavoriteBookmark(bookmark);
        return FavoriteService.normalizeBookmark(bookmark).status === list;
    }

    /**
     * «Оценка → Просмотрено»: the status a saved rating sets, or null when nothing is written.
     * No bookmark and «Буду смотреть» become «Просмотрено»; «Смотрю» and «Просмотрено»
     * (the legacy favorite included) stay as they are.
     */
    static statusAfterRating(bookmark) {
        if (!bookmark) return 'watched';
        const status = FavoriteService.normalizeBookmark(bookmark).status;
        return status === 'plan_to_watch' ? 'watched' : null;
    }

    /**
     * The writes of the one-time move of rated titles: `ratedIds` are the rated Kinopoisk ids,
     * `bookmarksById` maps an id to its bookmark. Returns `{ create: [ids], toWatched: [ids] }`,
     * each id once.
     */
    static planRatingMigration(ratedIds, bookmarksById = {}) {
        const create = [];
        const toWatched = [];
        const seen = new Set();
        for (const raw of ratedIds || []) {
            const id = Number(raw);
            if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
            seen.add(id);
            const bookmark = bookmarksById[id] || bookmarksById[String(id)] || null;
            if (FavoriteService.statusAfterRating(bookmark) !== 'watched') continue;
            (bookmark ? toWatched : create).push(id);
        }
        return { create, toWatched };
    }

    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'favorites';
        this.favoritesLimit = 200; // Increased limit for combined collection
        this.validStatuses = [...FavoriteService.STATUSES];
    }

    /**
     * Invalidate the bookmarks cache - call this after any mutation
     * This will trigger a re-fetch on the bookmarks page
     */
    async invalidateBookmarksCache(userId) {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                const cacheKey = `bookmarks_cache_${userId}`;
                await chrome.storage.local.remove([
                    cacheKey,
                    `home_personal_preview_v1_${userId}`,
                    `home_personal_preview_v2_${userId}`
                ]);
                // A revision event also reaches an open Home page when no
                // preview has been cached yet. In-flight older reads expire.
                await chrome.storage.local.set({
                    [`home_personal_preview_revision_${userId}`]: `${Date.now()}-${Math.random()}`
                });
                console.log('FavoriteService: Bookmarks cache invalidated for', userId);
            }
        } catch (error) {
            console.warn('FavoriteService: Failed to invalidate cache', error);
        }
    }

    /**
     * Add or update a movie in bookmarks with specific status
     * @param {string} userId - User ID
     * @param {Object} movieData - Movie data
     * @param {string} status - Status ('watching', 'plan_to_watch', 'favorite')
     * @returns {Promise<Object>} - Created/Updated entry
     */
    async addToFavorites(userId, movieData, status = 'watched', { isFavorite } = {}) {
        try {
            if (!userId) {
                throw new Error('User ID is required');
            }

            if (!movieData || (!movieData.movieId && !movieData.id)) {
                throw new Error('Movie data with movieId is required');
            }

            // Older callers still ask for the «favorite» status: it is watched with the heart.
            if (status === FavoriteService.LEGACY_FAVORITE) {
                status = 'watched';
                isFavorite = true;
            }

            if (!this.validStatuses.includes(status)) {
                throw new Error(`Invalid status. Must be one of: ${this.validStatuses.join(', ')}`);
            }

            const movieId = movieData.movieId || movieData.id;
            const canonicalKinopoiskId = Number(movieData.kinopoiskId);
            const suppliedMovieId = Number(movieId);
            if (Number.isSafeInteger(canonicalKinopoiskId) && canonicalKinopoiskId > 0
                && Number.isSafeInteger(suppliedMovieId) && suppliedMovieId > 0
                && canonicalKinopoiskId !== suppliedMovieId) {
                console.warn('FavoriteService: Refusing bookmark with conflicting movie IDs', {
                    movieId: suppliedMovieId,
                    kinopoiskId: canonicalKinopoiskId
                });
                throw new Error('Movie ID conflicts with Kinopoisk ID');
            }
            const docId = `${userId}_${movieId}`;
            const favoriteRef = this.db.collection(this.collection).doc(docId);

            // Check limit only if creating new document (simplified check)
            // Ideally we check count of THAT status, but for now global limit might be safer?
            // Let's rely on standard limit or skip for now since it's a migration.
            
            const favoriteData = {
                userId,
                movieId: movieId,
                movieTitle: movieData.movieTitle || movieData.name || '',
                movieTitleRu: movieData.movieTitleRu || '',
                posterPath: movieData.posterPath || movieData.posterUrl || '',
                releaseYear: movieData.releaseYear || movieData.year || null,
                genres: movieData.genres || [],
                description: movieData.description || '',
                kpRating: movieData.kpRating || 0,
                imdbRating: movieData.imdbRating || 0,
                avgRating: movieData.avgRating || 0,
                userRating: movieData.userRating || 0,
                notes: movieData.notes || '',
                type: movieData.type || null,
                status: status,
                seasonsInfo: movieData.seasonsInfo || [],
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            };

            // Use set with merge to preserve fields like createdAt if it exists
            // But we want to ensure critical fields are updated
            const doc = await favoriteRef.get();
            if (!doc.exists) {
                favoriteData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
                favoriteData.favoritedAt = firebase.firestore.FieldValue.serverTimestamp(); // Legacy support
                favoriteData.isFavorite = isFavorite === true;
            } else if (typeof isFavorite === 'boolean') {
                favoriteData.isFavorite = isFavorite;
            } else if ((typeof doc.data === 'function' ? doc.data() : null)?.status === FavoriteService.LEGACY_FAVORITE) {
                // A legacy favorite keeps its heart when its status changes.
                favoriteData.isFavorite = true;
            }

            await favoriteRef.set(favoriteData, { merge: true });

            // Invalidate cache so bookmarks page will fetch fresh data
            await this.invalidateBookmarksCache(userId);

            const stored = doc.exists && typeof doc.data === 'function' ? doc.data() || {} : {};
            return FavoriteService.normalizeBookmark({ id: docId, ...stored, ...favoriteData });
        } catch (error) {
            console.error('Error adding to bookmarks:', error);
            throw new Error(`Failed to add to bookmarks: ${error.message}`, { cause: error });
        }
    }

    /**
     * Update status of an existing bookmark
     * @param {string} userId 
     * @param {number|string} movieId 
     * @param {string} newStatus 
     */
    async updateStatus(userId, movieId, newStatus) {
        try {
            const updates = { updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
            if (newStatus === FavoriteService.LEGACY_FAVORITE) {
                newStatus = 'watched';
                updates.isFavorite = true;
            }
            if (!this.validStatuses.includes(newStatus)) {
                throw new Error(`Invalid status: ${newStatus}`);
            }
            updates.status = newStatus;

            const docId = `${userId}_${movieId}`;
            const ref = this.db.collection(this.collection).doc(docId);

            if (updates.isFavorite === undefined) {
                // A legacy favorite moved to another status keeps its heart.
                const current = await ref.get();
                const data = current?.exists && typeof current.data === 'function' ? current.data() : null;
                if (data?.status === FavoriteService.LEGACY_FAVORITE) updates.isFavorite = true;
            }

            await ref.update(updates);

            // Invalidate cache so bookmarks page will fetch fresh data
            await this.invalidateBookmarksCache(userId);

            return true;
        } catch (error) {
            console.error('Error updating status:', error);
            throw new Error(`Failed to update status: ${error.message}`, { cause: error });
        }
    }

    /**
     * Remove a movie from bookmarks completely
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<boolean>} - Success status
     */
    async removeFromFavorites(userId, movieId) {
        try {
            if (!userId || !movieId) {
                return false;
            }

            const docId = `${userId}_${movieId}`;
            const favoriteRef = this.db.collection(this.collection).doc(docId);
            
            const doc = await favoriteRef.get();
            if (!doc.exists) {
                return false;
            }

            await favoriteRef.delete();

            // Invalidate cache so bookmarks page will fetch fresh data
            await this.invalidateBookmarksCache(userId);

            return true;
        } catch (error) {
            console.error('Error removing from bookmarks:', error);
            throw new Error(`Failed to remove from bookmarks: ${error.message}`, { cause: error });
        }
    }

    /**
     * Puts or takes the «Избранное» heart. The status stays; a film without a bookmark
     * becomes «Просмотрено» with the heart (a favourite is something seen).
     * @returns {Promise<Object>} the bookmark after the write
     */
    async setFavorite(userId, movieData, isFavorite) {
        if (!userId) throw new Error('User ID is required');
        const movieId = movieData?.movieId || movieData?.id || movieData?.kinopoiskId;
        if (!movieId) throw new Error('Movie data with movieId is required');
        const ref = this.db.collection(this.collection).doc(`${userId}_${movieId}`);
        const doc = await ref.get();
        if (!doc.exists) {
            if (!isFavorite) return null;
            return this.addToFavorites(userId, { ...movieData, movieId }, 'watched', { isFavorite: true });
        }
        const updates = {
            isFavorite: Boolean(isFavorite),
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        };
        if (doc.data()?.status === FavoriteService.LEGACY_FAVORITE) updates.status = 'watched';
        await ref.update(updates);
        await this.invalidateBookmarksCache(userId);
        return FavoriteService.normalizeBookmark({ id: doc.id, ...doc.data(), ...updates });
    }

    /**
     * «Оценка → Просмотрено» after a saved rating. Returns `{ status, previousStatus }`
     * when it wrote (previousStatus null = there was no bookmark), else null.
     * `movieData` names a newly created bookmark.
     */
    async applyRatingRule(userId, movieId, movieData = null) {
        const id = Number(movieId);
        if (!userId || !Number.isSafeInteger(id) || id <= 0) return null;
        const bookmark = await this.getBookmark(userId, id, { throwOnError: true });
        const next = FavoriteService.statusAfterRating(bookmark);
        if (!next) return null;
        if (bookmark) {
            await this.updateStatus(userId, id, next);
            return { status: next, previousStatus: bookmark.status };
        }
        await this.addToFavorites(userId, { ...(movieData || {}), movieId: id, name: movieData?.name || movieData?.movieTitle || '' }, next);
        return { status: next, previousStatus: null };
    }

    /** Undoes `applyRatingRule`: puts the old status back, or removes the new bookmark. */
    async undoRatingRule(userId, movieId, change) {
        if (!change) return;
        if (change.previousStatus) await this.updateStatus(userId, movieId, change.previousStatus);
        else await this.removeFromFavorites(userId, movieId);
    }

    migrationsRef(userId) {
        return this.db.collection('users').doc(userId).collection('settings').doc('migrations');
    }

    static isPermissionError(error) {
        return error?.code === 'permission-denied' || /permission/i.test(String(error?.message || ''));
    }

    /**
     * Whether a one-time move is done or must wait: the local cache, a refusal earlier in this
     * browser session, then the account document. An unreadable account document also waits
     * (the move is tried on a later visit), so a move never runs on a guess.
     */
    async isMigrationDone(userId, name) {
        const localKey = `${FavoriteService.MIGRATIONS[name]}${userId}`;
        const deniedKey = `${userId}:${name}`;
        if (FavoriteService.deniedMigrations.has(deniedKey)) return true;
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return true;
            if ((await chrome.storage.local.get(localKey))?.[localKey]) return true;
            if (chrome.storage.session) {
                const key = FavoriteService.MIGRATION_DENIED_KEY;
                if ((await chrome.storage.session.get(key))?.[key]?.[deniedKey]) return true;
            }
        } catch {
            return true;
        }
        try {
            const doc = await this.migrationsRef(userId).get();
            const done = doc.exists ? doc.data()?.[name] : null;
            if (!done) return false;
            await chrome.storage.local.set({ [localKey]: done });
            return true;
        } catch (error) {
            console.warn('FavoriteService: migration state not read; the move waits', error);
            return true;
        }
    }

    async markMigrationDone(userId, name) {
        const now = Date.now();
        try {
            await this.migrationsRef(userId).set({ [name]: now }, { merge: true });
        } catch (error) {
            console.warn('FavoriteService: migration state not saved to the account', error);
        }
        try {
            await chrome.storage.local.set({ [`${FavoriteService.MIGRATIONS[name]}${userId}`]: now });
        } catch (error) {
            console.warn('FavoriteService: migration cache not saved', error);
        }
    }

    async markMigrationDenied(userId, name) {
        const deniedKey = `${userId}:${name}`;
        FavoriteService.deniedMigrations.add(deniedKey);
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.session) return;
            const key = FavoriteService.MIGRATION_DENIED_KEY;
            const denied = (await chrome.storage.session.get(key))?.[key] || {};
            await chrome.storage.session.set({ [key]: { ...denied, [deniedKey]: Date.now() } });
        } catch { /* this page only */ }
    }

    /** Runs a one-time move once per account; a refusal by the rules stops it for this browser session. */
    async runMigrationOnce(userId, name, work, empty) {
        if (!userId || await this.isMigrationDone(userId, name)) return empty;
        try {
            const result = await work();
            await this.markMigrationDone(userId, name);
            return result;
        } catch (error) {
            if (FavoriteService.isPermissionError(error)) await this.markMigrationDenied(userId, name);
            throw error;
        }
    }

    /** Commits `writes` (functions taking a batch) in Firestore batches. */
    async commitInBatches(writes) {
        for (let start = 0; start < writes.length; start += FavoriteService.MIGRATION_BATCH_SIZE) {
            const batch = this.db.batch();
            writes.slice(start, start + FavoriteService.MIGRATION_BATCH_SIZE).forEach(write => write(batch));
            await batch.commit();
        }
    }

    /**
     * One-time move of legacy `favorite` records to `watched` + `isFavorite: true`.
     * Idempotent; marked done (account + local cache) only after every batch is written.
     * @returns {Promise<number>} how many records were moved (0 when already done)
     */
    async migrateLegacyFavorites(userId) {
        return this.runMigrationOnce(userId, 'favoriteMark', () => this.moveLegacyFavorites(userId), 0);
    }

    async moveLegacyFavorites(userId) {
        const snapshot = await this.db.collection(this.collection)
            .where('userId', '==', userId)
            .where('status', '==', FavoriteService.LEGACY_FAVORITE)
            .get();
        const refs = [];
        snapshot.forEach(doc => refs.push(doc.ref));
        const stamp = firebase.firestore.FieldValue.serverTimestamp();
        await this.commitInBatches(refs.map(ref => batch => batch.update(ref, { status: 'watched', isFavorite: true, updatedAt: stamp })));
        if (refs.length) await this.invalidateBookmarksCache(userId);
        return refs.length;
    }

    /**
     * One-time move of rated titles by the «оценка → Просмотрено» rule: a rated film without
     * a bookmark becomes «Просмотрено», a rated one in «Буду смотреть» moves there.
     * `loadMovies(ids)` returns `{ id: movie }` to name new bookmarks (optional).
     * @returns {Promise<{created: number, moved: number}>}
     */
    async migrateRatedToWatched(userId, { loadMovies = null } = {}) {
        return this.runMigrationOnce(userId, 'ratedToWatched', () => this.moveRatedToWatched(userId, loadMovies), { created: 0, moved: 0 });
    }

    async moveRatedToWatched(userId, loadMovies) {
        const ratingsSnapshot = await this.db.collection('ratings').where('userId', '==', userId).get();
        const ratedIds = [];
        ratingsSnapshot.forEach(doc => {
            const data = doc.data() || {};
            const score = Number(data.rating);
            if (Number.isInteger(score) && score >= 1 && score <= 10) ratedIds.push(data.movieId);
        });
        const bookmarksSnapshot = await this.db.collection(this.collection).where('userId', '==', userId).get();
        const bookmarksById = {};
        bookmarksSnapshot.forEach(doc => {
            const data = doc.data() || {};
            if (data.movieId != null) bookmarksById[Number(data.movieId)] = data;
        });

        const plan = FavoriteService.planRatingMigration(ratedIds, bookmarksById);
        let movies = {};
        if (plan.create.length && typeof loadMovies === 'function') {
            try { movies = (await loadMovies(plan.create)) || {}; } catch (error) {
                console.warn('FavoriteService: titles for rated films not loaded', error);
            }
        }
        const stamp = firebase.firestore.FieldValue.serverTimestamp();
        const collection = this.db.collection(this.collection);
        const writes = [
            ...plan.toWatched.map(id => batch => batch.update(collection.doc(`${userId}_${id}`), { status: 'watched', updatedAt: stamp })),
            ...plan.create.map(id => {
                const movie = movies[id] || movies[String(id)] || {};
                return batch => batch.set(collection.doc(`${userId}_${id}`), {
                    userId,
                    movieId: id,
                    movieTitle: movie.name || movie.movieTitle || '',
                    movieTitleRu: movie.name || '',
                    movieTitleOriginal: movie.alternativeName || movie.originalName || '',
                    posterPath: movie.posterUrl || movie.posterPath || movie.poster || '',
                    releaseYear: movie.year || movie.releaseYear || null,
                    genres: Array.isArray(movie.genres) ? movie.genres : [],
                    type: movie.type || null,
                    status: 'watched',
                    isFavorite: false,
                    createdAt: stamp,
                    updatedAt: stamp
                }, { merge: true });
            })
        ];
        await this.commitInBatches(writes);
        if (writes.length) await this.invalidateBookmarksCache(userId);
        return { created: plan.create.length, moved: plan.toWatched.length };
    }

    /**
     * Get user's bookmarks with sorting and filtering by status
     * @param {string} userId - User ID
     * @param {string} status - Filter by status ('all', 'watching', 'plan_to_watch', 'favorite')
     * @param {string} sortBy - Field to sort by
     * @param {string} order - Sort order: 'asc' or 'desc'
     * @param {Object} [options]
     * @param {boolean} [options.throwOnError=false] - Rethrow read failures instead of
     *   returning an empty list, so callers can tell "no bookmarks" from "offline".
     * @returns {Promise<Array>} - Array of entries
     */
    async getFavorites(userId, status = 'all', sortBy = 'createdAt', order = 'desc', options = {}) {
        try {
            if (!userId) {
                return [];
            }

            // «Смотрю» and «Буду смотреть» are read by status; «Просмотрено» also takes the
            // legacy «favorite» status; «Избранное» (a field or that status) and «all» read
            // every bookmark of the user. The list is checked again in memory.
            let query = this.db.collection(this.collection).where('userId', '==', userId);
            if (status === 'watching' || status === 'plan_to_watch') query = query.where('status', '==', status);
            else if (status === 'watched') query = query.where('status', 'in', ['watched', FavoriteService.LEGACY_FAVORITE]);
            const snapshot = await query.get();
            const favorites = [];

            snapshot.forEach(doc => {
                const bookmark = { id: doc.id, ...doc.data() };
                if (FavoriteService.matchesList(bookmark, status)) favorites.push(FavoriteService.normalizeBookmark(bookmark));
            });

            // Memory sort
            favorites.sort((a, b) => {
                let valA = a[sortBy];
                let valB = b[sortBy];

                // Handle dates (Firestore Timestamp)
                if (valA && typeof valA.toDate === 'function') valA = valA.toDate();
                if (valB && typeof valB.toDate === 'function') valB = valB.toDate();
                
                // Fallback for missing values
                if (!valA) valA = 0;
                if (!valB) valB = 0;

                if (valA < valB) return order === 'asc' ? -1 : 1;
                if (valA > valB) return order === 'asc' ? 1 : -1;
                return 0;
            });

            return favorites;
        } catch (error) {
            console.error('Error getting bookmarks:', error);
            if (options.throwOnError) throw error;
            return [];
        }
    }

    /**
     * Get count of bookmarks for a user, optionally filtered by status
     * @param {string} userId - User ID
     * @param {string} status - Optional status filter
     * @returns {Promise<number>} - Count
     */
    async getFavoritesCount(userId, status = 'all', { throwOnError = false } = {}) {
        try {
            if (!userId) {
                return 0;
            }

            // Same reads as getFavorites: by status where the status alone decides.
            let query = this.db.collection(this.collection).where('userId', '==', userId);
            if (status === 'watching' || status === 'plan_to_watch') query = query.where('status', '==', status);
            const snapshot = await query.get();
            if (!status || status === 'all' || status === 'watching' || status === 'plan_to_watch') return snapshot.size;
            let count = 0;
            snapshot.forEach(doc => {
                if (FavoriteService.matchesList(doc.data(), status)) count++;
            });
            return count;
        } catch (error) {
            console.error('Error getting bookmarks count:', error);
            if (throwOnError) throw error;
            return 0;
        }
    }

    /**
     * Check if a movie is in bookmarks (and optionally check specific status)
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<Object|null>} - Returns the document data if found, null otherwise
     */
    async getBookmark(userId, movieId, { throwOnError = false } = {}) {
        try {
            if (!userId || !movieId) {
                return null;
            }

            const docId = `${userId}_${movieId}`;
            const doc = await this.db.collection(this.collection).doc(docId).get();

            if (doc.exists) {
                return FavoriteService.normalizeBookmark({ id: doc.id, ...doc.data() });
            }
            return null;
        } catch (error) {
            console.error('Error checking bookmark:', error);
            if (throwOnError) throw error;
            return null;
        }
    }

    /**
     * Get bookmarks for multiple movies in batch
     * @param {string} userId - User ID
     * @param {Array<number>} movieIds - Array of Kinopoisk movie IDs
     * @returns {Promise<Object>} - Map of movieId to bookmark data
     */
    async getBookmarksBatch(userId, movieIds) {
        try {
            if (!userId || !movieIds || movieIds.length === 0) {
                return {};
            }

            const cleanMovieIds = [...new Set(movieIds.map(id => Number(id)).filter(Boolean))];
            if (cleanMovieIds.length === 0) {
                return {};
            }

            const CHUNK_SIZE = 30;
            const chunks = [];
            for (let i = 0; i < cleanMovieIds.length; i += CHUNK_SIZE) {
                chunks.push(cleanMovieIds.slice(i, i + CHUNK_SIZE));
            }

            const bookmarksMap = {};

            for (const chunk of chunks) {
                const query = this.db.collection(this.collection)
                    .where('userId', '==', userId)
                    .where('movieId', 'in', chunk);
                
                const snapshot = await query.get();
                snapshot.forEach(doc => {
                    const data = doc.data();
                    if (data && data.movieId) {
                        bookmarksMap[data.movieId] = FavoriteService.normalizeBookmark({ id: doc.id, ...data });
                    }
                });
            }

            return bookmarksMap;
        } catch (error) {
            console.error('Error checking bookmarks batch:', error);
            return {};
        }
    }

    /**
     * Search bookmarks
     */
    async searchFavorites(userId, searchTerm, status = 'all') {
        try {
            const allItems = await this.getFavorites(userId, status); // Reuse getFavorites which handles status filter
            const lowerSearchTerm = searchTerm.toLowerCase().trim();

            if (!lowerSearchTerm) {
                return allItems;
            }

            return allItems.filter(item => {
                const title = (item.movieTitle || item.name || '').toLowerCase();
                const titleRu = (item.movieTitleRu || '').toLowerCase();
                return title.includes(lowerSearchTerm) || titleRu.includes(lowerSearchTerm);
            });
        } catch (error) {
            console.error('Error searching bookmarks:', error);
            return [];
        }
    }

    async isFavoritesLimitReached(userId, limit = null) {
        try {
            const effectiveLimit = limit || this.favoritesLimit;
            // Hearts, in the new field or the legacy status.
            const count = await this.getFavoritesCount(userId, FavoriteService.LEGACY_FAVORITE);
            return count >= effectiveLimit;
        } catch (error) {
            console.error('Error checking favorites limit:', error);
            return false; // Fail safe, allow adding if check fails
        }
    }

    // Deprecated / Alias methods for backward compatibility during migration
    async isFavorite(userId, movieId) {
        const item = await this.getBookmark(userId, movieId);
        return FavoriteService.isFavoriteBookmark(item);
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = FavoriteService;
}
if (typeof window !== 'undefined') {
    window.FavoriteService = FavoriteService;
}
