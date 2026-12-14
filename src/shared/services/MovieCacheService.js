/**
 * MovieCacheService - Service for caching movie data in Firestore
 * Reduces API calls by storing movie information locally
 */
const MOVIE_METADATA_FIELDS = [
    'name',
    'alternativeName',
    'enName',
    'englishTitle',
    'year',
    'releaseDate',
    'posterUrl',
    'posterPreviewUrl',
    'backdropUrl',
    'backdrop',
    'description',
    'shortDescription',
    'slogan',
    'genres',
    'countries',
    'duration',
    'movieLength',
    'type',
    'mediaType',
    'isSeries'
];

function hasUsableMovieMetadata(field, value) {
    if (value === undefined || value === null) return false;

    if (Array.isArray(value)) {
        return value.length > 0;
    }

    if (typeof value === 'string') {
        const normalized = value.trim();
        if (!normalized || ['loading...', 'unknown movie', 'unknown title'].includes(normalized.toLowerCase())) {
            return false;
        }
        if (field === 'description' || field === 'shortDescription') {
            return normalized.length >= 20;
        }
        if (field.endsWith('Url') || field === 'backdrop') {
            return /^https?:\/\//i.test(normalized);
        }
        return true;
    }

    if (typeof value === 'number') {
        return Number.isFinite(value) && value > 0;
    }

    if (typeof value === 'object') {
        return Object.keys(value).length > 0;
    }

    return true;
}

class MovieCacheService {
    static MISSING_SORT_FIELD_CACHE_KEY = 'ratings_missing_sort_field_scan_v1';
    static MISSING_SORT_FIELD_SCAN_TTL = 12 * 60 * 60 * 1000; // 12 hours
    static LOCAL_CACHE_INDEX_KEY = 'local_movie_cache_index_v1';
    static LOCAL_CACHE_MAX_ENTRIES = 120;
    static SLIM_CACHE_INDEX_KEY = 'slim_movie_index_v1';
    static SLIM_CACHE_MAX_ENTRIES = 400;
    static LEGACY_LS_CLEANED_KEY = 'movielist:kp-movie-ls-cleaned-v1';

    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'movies';
        this.localMovieCachePrefix = 'local_movie_cache_';
        this._indexQueue = Promise.resolve();
    }

    _serializeIndex(task) {
        const next = this._indexQueue.then(task, task);
        this._indexQueue = next.catch(() => {});
        return next;
    }

    /**
     * Trims duplicated/ephemeral fields from a full movie DTO before writing to
     * chrome.storage.local so each film occupies ~25-40 KB instead of ~150 KB.
     */
    static compactForLocalCache(movie) {
        if (!movie || typeof movie !== 'object') return movie;
        const copy = { ...movie };
        // `displayFrames` is computed dynamically by CreditsAndVideos when rendering.
        delete copy.displayFrames;
        // When unified `credits` exists, drop legacy duplicate `tmdbCredits` and slim raw `persons`.
        const hasCredits = (Array.isArray(copy.credits?.cast) && copy.credits.cast.length > 0)
            || (Array.isArray(copy.credits?.crew) && copy.credits.crew.length > 0);
        if (hasCredits) {
            delete copy.tmdbCredits;
            if (Array.isArray(copy.persons) && copy.persons.length > 0) {
                copy.persons = copy.persons
                    .filter(person => ['actor', 'director'].includes(String(person?.enProfession || '').toLowerCase()))
                    .slice(0, 40)
                    .map(({ id, name, enName, photo, profession, enProfession }) => ({ id, name, enName, photo, profession, enProfession }));
            }
        }
        if (Array.isArray(copy.frames) && copy.frames.length > 30) copy.frames = copy.frames.slice(0, 30);
        if (Array.isArray(copy.stills) && copy.stills.length > 30) copy.stills = copy.stills.slice(0, 30);
        if (Array.isArray(copy.facts) && copy.facts.length > 30) copy.facts = copy.facts.slice(0, 30);
        if (Array.isArray(copy.videos) && copy.videos.length > 15) copy.videos = copy.videos.slice(0, 15);
        if (Array.isArray(copy.similarMovies) && copy.similarMovies.length > 15) copy.similarMovies = copy.similarMovies.slice(0, 15);
        if (Array.isArray(copy.sequelsAndPrequels) && copy.sequelsAndPrequels.length > 15) copy.sequelsAndPrequels = copy.sequelsAndPrequels.slice(0, 15);
        return copy;
    }

    /**
     * One-time removal of legacy `kp_movie_*` entries from synchronous localStorage
     * so they cannot fill Chrome's 5 MB quota now that chrome.storage.local holds them.
     */
    static purgeLegacyLocalStorageMovies() {
        if (typeof localStorage === 'undefined') return;
        try {
            if (localStorage.getItem(MovieCacheService.LEGACY_LS_CLEANED_KEY) === '1') return;
            const toRemove = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && key.startsWith('kp_movie_')) toRemove.push(key);
            }
            toRemove.forEach(key => localStorage.removeItem(key));
            localStorage.setItem(MovieCacheService.LEGACY_LS_CLEANED_KEY, '1');
        } catch {
            // Ignore restricted storage
        }
    }

    async _touchLruIndex(indexKey, keysToTouch, maxEntries) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local || !keysToTouch.length) return;
        return this._serializeIndex(async () => {
            try {
                const stored = await chrome.storage.local.get(indexKey);
                const list = Array.isArray(stored?.[indexKey]) ? stored[indexKey] : [];
                const touchedSet = new Set(keysToTouch);
                const next = list.filter(k => !touchedSet.has(k));
                next.push(...keysToTouch);
                const evicted = next.length > maxEntries ? next.splice(0, next.length - maxEntries) : [];
                await chrome.storage.local.set({ [indexKey]: next });
                if (evicted.length) await chrome.storage.local.remove(evicted);
            } catch {
                // LRU maintenance is best-effort
            }
        });
    }

    /**
     * Merge movie metadata without allowing empty or placeholder fields from a
     * newer partial response to erase a complete cached value.
     *
     * `primary` remains authoritative when its field is usable. `fallback` is
     * used only to heal missing or clearly incomplete metadata fields.
     */
    static mergeMovieMetadata(primary = {}, fallback = {}) {
        const preferred = primary && typeof primary === 'object' ? primary : {};
        const backup = fallback && typeof fallback === 'object' ? fallback : {};
        const merged = { ...preferred };

        MOVIE_METADATA_FIELDS.forEach(field => {
            if (!hasUsableMovieMetadata(field, preferred[field]) && hasUsableMovieMetadata(field, backup[field])) {
                merged[field] = backup[field];
            }
        });

        return merged;
    }

    mergeMovieMetadata(primary = {}, fallback = {}) {
        return MovieCacheService.mergeMovieMetadata(primary, fallback);
    }

    /**
     * Return only metadata fields suitable for a movie-document update.
     * Aggregate rating fields must remain owned by the rating transaction and
     * Cloud Function.
     */
    getMovieMetadataPatch(primary = {}, fallback = {}) {
        const merged = this.mergeMovieMetadata(primary, fallback);
        return MOVIE_METADATA_FIELDS.reduce((patch, field) => {
            if (Object.prototype.hasOwnProperty.call(merged, field) && merged[field] !== undefined) {
                patch[field] = merged[field];
            }
            return patch;
        }, {});
    }

    getLocalMovieCacheKey(kinopoiskId) {
        return `${this.localMovieCachePrefix}${kinopoiskId}`;
    }

    async getLocalMovieCache(kinopoiskId) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
        const key = this.getLocalMovieCacheKey(kinopoiskId);
        const stored = await chrome.storage.local.get(key);
        return stored[key] || null;
    }

    async setLocalMovieCache(kinopoiskId, data) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
        try {
            const key = this.getLocalMovieCacheKey(kinopoiskId);
            const compacted = MovieCacheService.compactForLocalCache({ ...data, id: String(kinopoiskId) });
            await chrome.storage.local.set({ [key]: compacted });
            void this._touchLruIndex(MovieCacheService.LOCAL_CACHE_INDEX_KEY, [key], MovieCacheService.LOCAL_CACHE_MAX_ENTRIES);
        } catch (error) {
            console.warn(`[MovieCacheService] Failed to set local storage cache for ${kinopoiskId}:`, error);
        }
    }

    async removeLocalMovieCache(kinopoiskId) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
        await chrome.storage.local.remove(this.getLocalMovieCacheKey(kinopoiskId));
    }

    isMetadataCacheValid(movie) {
        const lastUpdated = new Date(movie?.lastUpdated || 0).getTime();
        return Number.isFinite(lastUpdated) && Date.now() - lastUpdated < KINOPOISK_CONFIG.CACHE_DURATION;
    }

    /**
     * RatingsRefreshService keeps a film's parsed ratings under the same key, so a
     * record can hold ratings and no film at all. Such a record cannot be shown.
     */
    static hasDisplayTitle(movie) {
        const name = String(movie?.name || '').trim();
        return Boolean(name) && name !== 'Loading...' && name !== 'Unknown Movie';
    }

    /** A local rewrite must not lose the ratings RatingsRefreshService parsed for a week. */
    static keepParsedRatings(movie, existing) {
        if (!existing) return movie;
        const kept = { ...movie };
        if (existing.lastRatingsParsedAt) kept.lastRatingsParsedAt = existing.lastRatingsParsedAt;
        for (const field of ['kpRating', 'imdbRating']) {
            if (!(Number(kept[field]) > 0) && Number(existing[field]) > 0) kept[field] = existing[field];
        }
        for (const provider of ['kp', 'imdb']) {
            if (!(Number(kept.votes?.[provider]) > 0) && Number(existing.votes?.[provider]) > 0) {
                kept.votes = { ...kept.votes, [provider]: existing.votes[provider] };
            }
        }
        return kept;
    }

    /**
     * Get cached movie by Kinopoisk ID
     * @param {number} kinopoiskId - Kinopoisk movie ID
     * @param {Object} options - localOnly skips Firestore and preserves stale local metadata
     * @returns {Promise<Object|null>} - Cached movie data or null
     */
    async getCachedMovie(kinopoiskId, options = {}) {
        try {
            if (options.localOnly) {
                const movies = await this.getLocalCachedMovies([kinopoiskId]);
                const movie = movies[String(kinopoiskId)];
                return MovieCacheService.hasDisplayTitle(movie) ? movie : null;
            }
            const docRef = this.db.collection(this.collection).doc(kinopoiskId.toString());
            const doc = await docRef.get();
            if (doc.exists && doc.data().hasCommunityRating === true) {
                const data = doc.data();
                if (this.isMetadataCacheValid(data)) {
                    const local = await this.getLocalMovieCache(kinopoiskId);
                    const localUpdated = new Date(local?.lastUpdated || 0).getTime();
                    const documentUpdated = new Date(data.lastUpdated || 0).getTime();
                    if (local?._meta?.providers?.kp?.relationsSchemaVersion === 1 && this.isMetadataCacheValid(local)
                        && Number.isFinite(localUpdated) && Number.isFinite(documentUpdated)
                        && localUpdated >= documentUpdated) {
                        const movieData = { ...data, ...local, id: doc.id };
                        for (const field of ['hasRatings', 'hasCommunityRating', 'ratingsCount', 'ratingsSum', 'avgRating', 'lastRatingUpdatedAt', 'kpRating', 'imdbRating']) {
                            if (Object.hasOwn(data, field)) movieData[field] = data[field];
                        }
                        for (const field of ['votes', 'rating']) {
                            for (const provider of ['kp', 'imdb']) {
                                if (data[field] && Object.hasOwn(data[field], provider)) {
                                    movieData[field] = { ...movieData[field], [provider]: data[field][provider] };
                                }
                            }
                        }
                        return movieData;
                    }
                    const movieData = { id: doc.id, ...data };
                    this.saveToLocalStorage(kinopoiskId, movieData);
                    return movieData;
                }
                return { id: doc.id, ...data, _cacheExpired: true };
            }

            const localMovie = await this.getLocalMovieCache(kinopoiskId);
            if (!MovieCacheService.hasDisplayTitle(localMovie)) return null;
            return this.isMetadataCacheValid(localMovie)
                ? localMovie
                : { ...localMovie, _cacheExpired: true };
        } catch (error) {
            console.error('Error getting cached movie:', error);
            return null;
        }
    }

    /**
     * Look up movies in this browser's caches only (chrome.storage.local, then the
     * legacy localStorage entries) without any Firestore read.
     * @param {Array<number|string>} kinopoiskIds - Kinopoisk movie IDs
     * @param {Object} target - Map to fill (existing entries are kept)
     * @returns {Promise<Object>} - Map of movieId to cached movie data
     */
    async getLocalCachedMovies(kinopoiskIds, target = {}) {
        const cachedMovies = target;
        const uniqueIds = Array.from(new Set((kinopoiskIds || []).map(id => id?.toString()).filter(Boolean)))
            .filter(id => !cachedMovies[id]);
        if (uniqueIds.length === 0) return cachedMovies;

        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            try {
                const localMovies = await chrome.storage.local.get(uniqueIds.map(id => this.getLocalMovieCacheKey(id)));
                uniqueIds.forEach(id => {
                    const localMovie = localMovies?.[this.getLocalMovieCacheKey(id)];
                    if (localMovie) {
                        cachedMovies[id] = this.isMetadataCacheValid(localMovie)
                            ? localMovie
                            : { ...localMovie, _cacheExpired: true };
                    }
                });
            } catch (error) {
                console.warn('[MovieCacheService] Failed to read chrome.storage movie cache:', error);
            }
        }

        // Preserve compatibility with the older localStorage cache used by
        // rated movie metadata. This is especially important when the
        // Kinopoisk API is temporarily unavailable: the popup can still
        // render a real title and poster instead of "Unknown Movie".
        if (typeof localStorage !== 'undefined') {
            uniqueIds.forEach(id => {
                if (cachedMovies[id]) return;

                try {
                    const rawMovie = localStorage.getItem(`kp_movie_${id}`);
                    if (!rawMovie) return;

                    const localMovie = JSON.parse(rawMovie);
                    if (!localMovie || typeof localMovie !== 'object') return;

                    const normalizedMovie = {
                        ...localMovie,
                        kinopoiskId: localMovie.kinopoiskId || Number(id),
                        id: localMovie.id || id
                    };
                    cachedMovies[id] = this.isMetadataCacheValid(normalizedMovie)
                        ? normalizedMovie
                        : { ...normalizedMovie, _cacheExpired: true };
                } catch (error) {
                    console.warn(`[MovieCacheService] Failed to read legacy localStorage cache for ${id}:`, error);
                }
            });
        }

        return cachedMovies;
    }

    /**
     * Get multiple cached movies by Kinopoisk IDs (batch operation)
     * @param {Array<number>} kinopoiskIds - Array of Kinopoisk movie IDs
     * @param {Object} [options]
     * @param {number} [options.localMaxAgeMs] - pages that show hundreds of rated films at
     *   once (Profile, Achievements): take a film this browser read from Firestore less than
     *   this long ago from its compact local copy (see slimMovie) instead of reading it again.
     *   Community aggregates may then be up to that old, and the copy lacks the heavy fields.
     * @returns {Promise<Object>} - Map of movieId to cached movie data
     */
    async getBatchCachedMovies(kinopoiskIds, options = {}) {
        const uniqueIds = Array.from(new Set(kinopoiskIds.map(id => id?.toString()).filter(Boolean)));
        try {
            const cachedMovies = {};
            const maxAge = Number(options.localMaxAgeMs) || 0;
            const remoteIds = maxAge > 0 ? await this.takeFreshSlimMovies(uniqueIds, maxAge, cachedMovies) : uniqueIds;

            // Firestore 'in' queries take at most 10 document IDs; chunks run in parallel
            const CHUNK_SIZE = 10;
            const chunks = [];
            for (let i = 0; i < remoteIds.length; i += CHUNK_SIZE) {
                chunks.push(remoteIds.slice(i, i + CHUNK_SIZE));
            }

            // One failed chunk loses only its own films: the others, and this browser's copies
            // of the missing ones, still come back.
            const settled = await Promise.allSettled(chunks.map(chunk => this.db.collection(this.collection)
                .where(firebase.firestore.FieldPath.documentId(), 'in', chunk)
                .get()));
            const failed = settled.filter(result => result.status === 'rejected');
            if (failed.length) console.warn(`[MovieCache] ${failed.length} of ${chunks.length} batch reads failed:`, failed[0].reason?.code || failed[0].reason?.message || failed[0].reason);
            const snapshots = settled.filter(result => result.status === 'fulfilled').map(result => result.value);

            const slimCopies = {};
            snapshots.forEach(querySnapshot => querySnapshot.forEach(doc => {
                const kinopoiskId = parseInt(doc.id);
                const data = doc.data();

                if (data.hasCommunityRating === true && this.isMetadataCacheValid(data)) {
                    const movieData = { id: doc.id, ...data };
                    cachedMovies[kinopoiskId] = movieData;
                    this.saveToLocalStorage(kinopoiskId, movieData);
                } else if (data.hasCommunityRating === true) {
                    cachedMovies[kinopoiskId] = { id: doc.id, ...data, _cacheExpired: true };
                }
                if (maxAge > 0 && data.hasCommunityRating === true) {
                    slimCopies[MovieCacheService.slimMovieKey(doc.id)] = { fetchedAt: Date.now(), movie: MovieCacheService.slimMovie({ id: doc.id, ...data }) };
                }
            }));
            if (Object.keys(slimCopies).length && typeof chrome !== 'undefined' && chrome.storage?.local) {
                chrome.storage.local.set(slimCopies)
                    .then(() => this._touchLruIndex(
                        MovieCacheService.SLIM_CACHE_INDEX_KEY,
                        Object.keys(slimCopies),
                        MovieCacheService.SLIM_CACHE_MAX_ENTRIES
                    ))
                    .catch(error => console.warn('[MovieCache] Could not keep compact copies:', error));
            }

            await this.getLocalCachedMovies(uniqueIds.filter(id => !cachedMovies[id]), cachedMovies);
            return cachedMovies;
        } catch (error) {
            console.error('[MovieCache] Error batch checking cache:', error);
            return {};
        }
    }

    static slimMovieKey(id) {
        return `slim_movie_${id}`;
    }

    // Film documents run to 15–66 KB, mostly credits, facts, frames and similar films. The
    // profile, its statistics and the achievements read titles, years, genres, countries,
    // lengths, posters, community aggregates and the actors and directors in `persons`.
    static SLIM_MOVIE_DROPPED_FIELDS = [
        'credits', 'tmdbCredits', 'facts', 'frames', 'similarMovies', 'sequelsAndPrequels',
        'description', 'shortDescription', 'slogan', 'productionCompanies', 'distributors',
        'fees', 'budget', 'premiere', 'audience', 'videos', 'stills', 'trailers', 'networks', 'watchability', '_meta'
    ];

    static slimMovie(movie) {
        const slim = { ...movie };
        for (const field of MovieCacheService.SLIM_MOVIE_DROPPED_FIELDS) delete slim[field];
        if (Array.isArray(movie.persons)) {
            slim.persons = movie.persons
                .filter(person => ['actor', 'director'].includes(String(person?.enProfession || '').toLowerCase()))
                .map(({ id, name, enName, photo, profession, enProfession }) => ({ id, name, enName, photo, profession, enProfession }));
        }
        return slim;
    }

    /**
     * Fills `target` with compact copies younger than `maxAgeMs` that still carry a community
     * rating; one with old Kinopoisk metadata keeps its _cacheExpired mark, as a Firestore
     * read would give it. Returns the IDs still to read from Firestore.
     */
    async takeFreshSlimMovies(ids, maxAgeMs, target) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return ids;
        const stored = await chrome.storage.local.get(ids.map(id => MovieCacheService.slimMovieKey(id))).catch(() => null);
        if (!stored) return ids;
        const now = Date.now();
        const remaining = [];
        for (const id of ids) {
            const entry = stored[MovieCacheService.slimMovieKey(id)];
            const movie = entry?.movie;
            if (movie && movie.hasCommunityRating === true && now - (Number(entry.fetchedAt) || 0) < maxAgeMs
                && MovieCacheService.hasDisplayTitle(movie)) {
                target[parseInt(id, 10)] = this.isMetadataCacheValid(movie)
                    ? { ...movie, id: String(id) }
                    : { ...movie, id: String(id), _cacheExpired: true };
                continue;
            }
            remaining.push(id);
        }
        return remaining;
    }

    /**
     * Cache movie data in Firestore and LocalStorage
     * @param {Object} movieData - Movie data to cache
     * @param {boolean} isRated - Whether this movie has ratings (required to cache)
     * @returns {Promise<Object>} - Cached movie data with ID
     */
    async cacheMovie(movieData, isRated = false, options = {}) {
        try {
            if (!movieData || !movieData.kinopoiskId) return null;
            
            const movieId = movieData.kinopoiskId.toString();
            if (options.localOnly) {
                const existing = await this.getLocalMovieCache(movieId);
                const localData = { ...MovieCacheService.keepParsedRatings(movieData, existing), lastUpdated: new Date().toISOString() };
                await this.setLocalMovieCache(movieId, localData);
                return { id: movieId, ...localData };
            }
            
            const cacheData = {
                ...movieData,
                lastUpdated: new Date().toISOString(),
                cachedAt: firebase.firestore.FieldValue.serverTimestamp()
            };

            // Relation recovery belongs to browser-local DTOs, not shared metadata.
            delete cacheData.sequelsAndPrequels;
            delete cacheData.similarMovies;
            if (cacheData._meta?.providers?.kp) {
                const { relationsChecked, relationsSchemaVersion, ...kpMetadata } = cacheData._meta.providers.kp;
                cacheData._meta = { ...cacheData._meta, providers: { ...cacheData._meta.providers, kp: kpMetadata } };
            }

            // CRITICAL: API metadata caching must NEVER overwrite ratings parsed from public KP/IMDb pages
            // nor community rating aggregates managed by the Cloud Function / RatingService.
            delete cacheData.kpRating;
            delete cacheData.imdbRating;
            if (cacheData.rating) {
                const { kp, imdb, ...otherRatings } = cacheData.rating;
                if (Object.keys(otherRatings).length > 0) cacheData.rating = otherRatings;
                else delete cacheData.rating;
            }
            if (cacheData.votes) {
                const { kp, imdb, ...nonRatingVotes } = cacheData.votes;
                if (Object.keys(nonRatingVotes).length > 0) {
                    cacheData.votes = nonRatingVotes;
                } else {
                    delete cacheData.votes;
                }
            }

            // Strip all protected community aggregate fields from the metadata object
            // to ensure set(cacheData, { merge: true }) can NEVER overwrite or clear aggregates.
            delete cacheData.hasRatings;
            delete cacheData.hasCommunityRating;
            delete cacheData.ratingsCount;
            delete cacheData.ratingsSum;
            delete cacheData.avgRating;
            delete cacheData.lastRatingUpdatedAt;

            const movieRef = this.db.collection(this.collection).doc(movieId);
            const existingMovie = await movieRef.get();
            const existingMovieData = existingMovie.exists ? existingMovie.data() : {};
            const safeCacheData = this.mergeMovieMetadata(cacheData, existingMovieData);
            const isCommunityRated = existingMovie.exists && existingMovie.data().hasCommunityRating === true;

            // `isRated` comes from callers that have just written (or found) a rating.
            // For a film's first rating, aggregateMovieRatings has not set
            // hasCommunityRating yet; checking only the document sent the metadata to
            // the local cache and left an aggregate-only movie (no title or poster).
            if (isRated === true || isCommunityRated) {
                // Merge pure metadata into existing Firestore document without touching aggregate fields
                await movieRef.set(safeCacheData, { merge: true });
                this.saveToLocalStorage(movieId, {
                    id: movieId,
                    ...this.mergeMovieMetadata(movieData, existingMovieData),
                    lastUpdated: cacheData.lastUpdated
                });
                await this.setLocalMovieCache(movieId, {
                    ...this.mergeMovieMetadata(movieData, existingMovieData),
                    lastUpdated: cacheData.lastUpdated
                });
            } else {
                // Keep purely unrated movies in local cache to avoid polluting Firestore
                await this.setLocalMovieCache(movieId, { ...movieData, lastUpdated: cacheData.lastUpdated });
            }

            return { id: movieId, ...safeCacheData };
        } catch (error) {
            console.warn('[MovieCacheService] Warning while caching movie:', error);
            return { id: movieData.kinopoiskId || movieData.id, ...movieData };
        }
    }

    /**
     * Kept for caller compatibility: routes movie caching to bounded async
     * chrome.storage.local instead of filling synchronous 5 MB localStorage,
     * and sweeps legacy `kp_movie_*` entries from localStorage once.
     */
    saveToLocalStorage(id, data) {
        MovieCacheService.purgeLegacyLocalStorageMovies();
        // Don't cache placeholder data
        if (!data || data.name === 'Loading...' || data.name === 'Unknown Movie') {
            return;
        }
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            void this.setLocalMovieCache(id, data);
        }
    }

    /**
     * Search cached movies by query
     * @param {string} query - Search query
     * @param {number} limit - Maximum results
     * @returns {Promise<Array>} - Array of cached movies
     */
    async searchCachedMovies(query, limit = 20) {
        try {
            const queryLower = query.toLowerCase().trim();
            
            // Get all movies and filter client-side for better relevance
            const allMoviesQuery = this.db.collection(this.collection)
                .limit(limit * 3); // Get more to filter

            const allResults = await allMoviesQuery.get();
            let movies = [];
            
            allResults.forEach(doc => {
                const data = doc.data();
                const name = data.name?.toLowerCase() || '';
                const altName = data.alternativeName?.toLowerCase() || '';
                
                // Check if movie matches query
                if (name.includes(queryLower) || altName.includes(queryLower)) {
                    movies.push({ id: doc.id, ...data });
                }
            });

            // Sort by relevance: exact match first, then by popularity
            movies = this.sortCachedMoviesByRelevance(movies, queryLower);
            
            // Return limited results
            return movies.slice(0, limit);
        } catch (error) {
            console.error('Error searching cached movies:', error);
            return [];
        }
    }

    /**
     * Sort cached movies by relevance
     * @param {Array} movies - Array of movies
     * @param {string} queryLower - Lowercase search query
     * @returns {Array} - Sorted movies
     */
    sortCachedMoviesByRelevance(movies, queryLower) {
        return movies.sort((a, b) => {
            const aName = a.name?.toLowerCase() || '';
            const bName = b.name?.toLowerCase() || '';
            
            // Exact match gets highest priority
            const aExactMatch = aName === queryLower;
            const bExactMatch = bName === queryLower;
            
            if (aExactMatch && !bExactMatch) return -1;
            if (!aExactMatch && bExactMatch) return 1;
            
            // Starts with query gets second priority
            const aStartsWith = aName.startsWith(queryLower);
            const bStartsWith = bName.startsWith(queryLower);
            
            if (aStartsWith && !bStartsWith) return -1;
            if (!aStartsWith && bStartsWith) return 1;
            
            // Contains query gets third priority
            const aContains = aName.includes(queryLower);
            const bContains = bName.includes(queryLower);
            
            if (aContains && !bContains) return -1;
            if (!aContains && bContains) return 1;
            
            // Finally sort by popularity (votes.kp) descending
            const aVotes = a.votes?.kp || 0;
            const bVotes = b.votes?.kp || 0;
            
            return bVotes - aVotes;
        });
    }

    /**
     * Return rated movies that lack `lastRatingUpdatedAt` (legacy aggregates that the
     * ordered ratings query cannot see). The full-collection scan is expensive, so its
     * result (the list of missing IDs) is cached in chrome.storage.local and only the
     * known IDs are re-read. An expired result is still used (stale-while-revalidate)
     * while one background scan refreshes it, so the scan never delays a page load;
     * only the very first call without any cached result waits for it.
     * @returns {Promise<Array<Object>>} - Movie documents still missing the field
     */
    async getMissingSortFieldMovies() {
        const cacheKey = MovieCacheService.MISSING_SORT_FIELD_CACHE_KEY;
        const hasStorage = typeof chrome !== 'undefined' && chrome.storage?.local;

        let cached = null;
        try {
            if (hasStorage) cached = (await chrome.storage.local.get(cacheKey))?.[cacheKey] || null;
        } catch (error) {
            console.warn('[MovieCache] Failed to read missing sort field cache:', error);
        }

        const hasResult = cached && Array.isArray(cached.ids) && Number.isFinite(cached.scannedAt);
        if (!hasResult) return this.scanMissingSortFieldMovies();

        const isFresh = Date.now() - cached.scannedAt < MovieCacheService.MISSING_SORT_FIELD_SCAN_TTL;
        if (!isFresh) {
            this.scanMissingSortFieldMovies().catch(error => {
                console.warn('[MovieCache] Background missing sort field scan failed:', error);
            });
        }

        if (cached.ids.length === 0) return [];
        const CHUNK_SIZE = 10;
        const chunks = [];
        for (let i = 0; i < cached.ids.length; i += CHUNK_SIZE) {
            chunks.push(cached.ids.slice(i, i + CHUNK_SIZE));
        }
        const snapshots = await Promise.all(chunks.map(chunk => this.db.collection(this.collection)
            .where(firebase.firestore.FieldPath.documentId(), 'in', chunk)
            .get()));
        const movies = [];
        snapshots.forEach(snapshot => snapshot.docs.forEach(doc => {
            const data = doc.data();
            if (MovieCacheService.isMissingSortField(data)) movies.push({ id: doc.id, ...data });
        }));
        return movies;
    }

    static isMissingSortField(data) {
        return data?.hasCommunityRating === true
            && (data.lastRatingUpdatedAt === undefined || data.lastRatingUpdatedAt === null);
    }

    /** Full scan for legacy aggregates without `lastRatingUpdatedAt`; one at a time. */
    scanMissingSortFieldMovies() {
        if (this.missingSortFieldScanPromise) return this.missingSortFieldScanPromise;

        const cacheKey = MovieCacheService.MISSING_SORT_FIELD_CACHE_KEY;
        const hasStorage = typeof chrome !== 'undefined' && chrome.storage?.local;
        const query = this.db.collection(this.collection)
            .where('hasCommunityRating', '==', true)
            .get();

        this.missingSortFieldScanPromise = (async () => {
            const snapshot = await query;
            const movies = snapshot.docs
                .filter(doc => MovieCacheService.isMissingSortField(doc.data()))
                .map(doc => ({ id: doc.id, ...doc.data() }));

            try {
                if (hasStorage) {
                    await chrome.storage.local.set({
                        [cacheKey]: { ids: movies.map(movie => movie.id), scannedAt: Date.now() }
                    });
                }
            } catch (error) {
                console.warn('[MovieCache] Failed to save missing sort field cache:', error);
            }

            return movies;
        })().finally(() => {
            this.missingSortFieldScanPromise = null;
        });

        return this.missingSortFieldScanPromise;
    }

    /**
     * Live updates for the newest rated movies: the same first-page query the Ratings
     * page uses for the default "date, newest first" sort. Firestore bills the initial
     * `limit` documents once and then one read per changed document.
     * @param {Object} options - { limit, onChange(movies, snapshot), onError(error) }
     * @returns {Function} - Unsubscribe
     */
    watchNewestRatedMovies({ limit = 8, onChange, onError } = {}) {
        const query = this.db.collection(this.collection)
            .where('hasCommunityRating', '==', true)
            .orderBy('lastRatingUpdatedAt', 'desc')
            .orderBy(firebase.firestore.FieldPath.documentId(), 'desc')
            .limit(limit);

        return query.onSnapshot(
            snapshot => {
                const movies = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                onChange?.(movies, snapshot);
            },
            error => {
                console.warn('[MovieCache] Newest rated movies listener failed:', error);
                onError?.(error);
            }
        );
    }

    /**
     * Get the movies with the most community ratings. A single-field orderBy
     * uses Firestore's automatic index, so no composite index is required;
     * documents without `ratingsCount` are naturally excluded.
     * @param {number} [limit=24]
     * @returns {Promise<Array<Object>>}
     */
    async getMostRatedMovies(limit = 24) {
        const snapshot = await this.db.collection(this.collection)
            .orderBy('ratingsCount', 'desc')
            .limit(limit)
            .get();
        return snapshot.docs
            .map(doc => ({ id: doc.id, ...doc.data() }))
            .filter(movie => movie.hasCommunityRating === true && Number(movie.ratingsCount) > 0);
    }

    /**
     * Get rated movies filtered by avgRating from movies collection (server-side pagination)
     * @param {Object} options - { minAvgRating, maxAvgRating, sortBy, sortDir, limit, lastDoc }
     * @returns {Promise<Object>} - { movies, hasMore, lastDoc }
     *
     * NOTE: orderBy(documentId()) is used as a tie-breaker for stable pagination.
     * documentId() always exists on every document — it is safe and will NOT filter out any docs.
     * The real cause of disappearing movies was documents missing `lastRatingUpdatedAt`,
     * which is now guaranteed by the `aggregateMovieRatings` Cloud Function trigger.
     */
    async getMoviesByAvgRating({ minAvgRating = 1.0, maxAvgRating = 10.0, sortBy = 'lastRatingUpdatedAt', sortDir = 'desc', limit = 6, lastDoc = null } = {}) {
        try {
            const isFilterActive = minAvgRating > 1.0 || maxAvgRating < 10.0;

            let query = this.db.collection(this.collection)
                .where('hasCommunityRating', '==', true);

            // Short UI aliases: 'date' and 'avg' come from the ratings page sort keys.
            const SORT_FIELD_ALIASES = { date: 'lastRatingUpdatedAt', avg: 'avgRating', rating: 'avgRating', title: 'name' };
            const firestoreSortField = SORT_FIELD_ALIASES[sortBy] || sortBy;

            if (isFilterActive) {
                query = query
                    .where('avgRating', '>=', minAvgRating)
                    .where('avgRating', '<=', maxAvgRating)
                    .orderBy('avgRating', 'desc');
            } else {
                if (firestoreSortField) {
                    query = query.orderBy(firestoreSortField, sortDir);
                }
            }

            // Tie-breaker for stable pagination when multiple docs share the same sort value.
            // documentId() always exists — safe to use as secondary orderBy.
            query = query.orderBy(firebase.firestore.FieldPath.documentId(), sortDir);

            // Fetch one extra document to reliably detect if there are more pages.
            query = query.limit(limit + 1);

            if (lastDoc) {
                query = query.startAfter(lastDoc);
            }

            // Firestore excludes documents that do not have an orderBy field. Check
            // for those legacy aggregates on the first page as well; waiting until
            // the final page made them disappear whenever healthy documents filled
            // the first page. All missing-field documents are merged once, while the
            // normal ordered query keeps ownership of subsequent-page pagination.
            // The lookup runs in parallel with the page query and reuses a cached
            // scan result instead of reading the whole collection on every load.
            const checkMissingSortField = !lastDoc && firestoreSortField === 'lastRatingUpdatedAt';
            const [snapshot, missingSortFieldMovies] = await Promise.all([
                query.get(),
                checkMissingSortField ? this.getMissingSortFieldMovies() : Promise.resolve([])
            ]);
            const allDocs = snapshot.docs;

            const hasMore = allDocs.length > limit;
            const pageDocs = hasMore ? allDocs.slice(0, limit) : allDocs;
            let movies = pageDocs.map(doc => ({ id: doc.id, ...doc.data() }));

            if (checkMissingSortField) {
                const fallbackMovies = missingSortFieldMovies
                    .filter(movie => {
                        if (!isFilterActive) return true;
                        const avgRating = Number(movie.avgRating);
                        return avgRating >= minAvgRating && avgRating <= maxAvgRating;
                    });

                if (fallbackMovies.length > 0) {
                    console.error('[MovieCache] Ratings query excluded rated movies without lastRatingUpdatedAt', {
                        missingCount: fallbackMovies.length,
                        movieIds: fallbackMovies.map(movie => movie.id)
                    });

                    const getFallbackTimestamp = movie => {
                        // Healthy documents sort by the same field the ordered query uses
                        const value = movie.lastRatingUpdatedAt || movie.updatedAt || movie.lastUpdated || 0;
                        if (typeof value?.toMillis === 'function') return value.toMillis();
                        if (typeof value?.toDate === 'function') return value.toDate().getTime();
                        if (typeof value?.seconds === 'number') return value.seconds * 1000;
                        const parsed = new Date(value).getTime();
                        return Number.isNaN(parsed) ? 0 : parsed;
                    };

                    movies = [...movies, ...fallbackMovies].sort((a, b) => {
                        const aTimestamp = getFallbackTimestamp(a);
                        const bTimestamp = getFallbackTimestamp(b);
                        return sortDir === 'asc' ? aTimestamp - bTimestamp : bTimestamp - aTimestamp;
                    });
                }
            }

            const nextLastDoc = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;

            return {
                movies,
                hasMore,
                lastDoc: nextLastDoc
            };
        } catch (error) {
            console.error('Error querying movies by avgRating:', error);
            throw error;
        }
    }

    /**
     * Remove expired cache entries
     * @returns {Promise<number>} - Number of removed entries
     *
     * ⚠️ CRITICAL: Never delete documents with hasCommunityRating: true.
     * Those documents contain avgRating, ratingsCount, lastRatingUpdatedAt which
     * are queried by the ratings page. Deleting them causes movies to disappear.
     */
    async cleanupExpiredCache() {
        try {
            const maxAge = KINOPOISK_CONFIG.CACHE_DURATION;
            const cutoffTime = new Date(Date.now() - maxAge).toISOString();
            
            const query = this.db.collection(this.collection)
                .where('lastUpdated', '<', cutoffTime)
                .limit(100); // Process in batches
            
            const results = await query.get();
            let count = 0;
            let skippedRated = 0;
            
            results.forEach(doc => {
                const data = doc.data();
                // NEVER delete documents with community ratings — they are the
                // source of truth for the ratings page query.
                if (data.hasCommunityRating) {
                    skippedRated++;
                    return;
                }
                console.warn(`[MovieCache] Found unrated Firestore cache document ${doc.id}; cleanup is handled by cleanupUnratedMovies Cloud Function`);
                count++;
            });
            
            if (skippedRated > 0) {
                console.log(`[MovieCache] cleanupExpiredCache: skipped ${skippedRated} rated movies, found ${count} expired unrated entries`);
            }
            
            return count;
        } catch (error) {
            console.error('Error cleaning up expired cache:', error);
            return 0;
        }
    }

    /**
     * Cache movie when it gets its first rating
     * @param {Object} movieData - Movie data to cache
     * @returns {Promise<Object>} - Cached movie data with ID
     */
    async cacheRatedMovie(movieData) {
        return this.cacheMovie(movieData, true);
    }

    /**
     * Remove movies from cache that no longer have ratings
     * @param {Array<number>} ratedMovieIds - Array of movie IDs that have ratings
     * @returns {Promise<number>} - Number of removed movies
     */
    async cleanupUnratedMovies(ratedMovieIds) {
        console.warn('[MovieCache] cleanupUnratedMovies is disabled on the client; use cleanupUnratedMovies Cloud Function instead');
        return 0;
    }

    /**
     * Get cache statistics
     * @returns {Promise<Object>} - Cache statistics
     */
    async getCacheStats() {
        try {
            const snapshot = await this.db.collection(this.collection).get();
            const now = Date.now();
            const maxAge = KINOPOISK_CONFIG.CACHE_DURATION;
            
            let totalMovies = 0;
            let expiredMovies = 0;
            let validMovies = 0;
            let ratedMovies = 0;
            
            snapshot.forEach(doc => {
                totalMovies++;
                const data = doc.data();
                const cacheAge = now - new Date(data.lastUpdated).getTime();
                
                if (data.hasRatings) {
                    ratedMovies++;
                }
                
                if (cacheAge > maxAge) {
                    expiredMovies++;
                } else {
                    validMovies++;
                }
            });
            
            return {
                totalMovies,
                validMovies,
                expiredMovies,
                ratedMovies,
                cacheHitRate: totalMovies > 0 ? (validMovies / totalMovies) * 100 : 0
            };
        } catch (error) {
            console.error('Error getting cache stats:', error);
            return {
                totalMovies: 0,
                validMovies: 0,
                expiredMovies: 0,
                ratedMovies: 0,
                cacheHitRate: 0
            };
        }
    }

    /**
     * Clear cache for a specific movie
     * @param {number} kinopoiskId - Kinopoisk movie ID
     * @returns {Promise<boolean>} - True if cache was cleared successfully
     */
    async clearMovieCache(kinopoiskId) {
        try {
            const movieId = kinopoiskId.toString();
            
            // Remove from Firestore
            const docRef = this.db.collection(this.collection).doc(movieId);
            const doc = await docRef.get();
            
            if (doc.exists) {
                const data = doc.data();
                if (data.hasCommunityRating) {
                    // Don't delete the entire document — only clear KP metadata fields
                    // while preserving rating aggregate fields
                    console.log(`Clearing KP metadata cache for movie ${movieId} (preserving rating data)`);
                    // We keep: hasCommunityRating, lastRatingUpdatedAt, ratingsCount, avgRating, ratingsSum, hasRatings
                    // We clear: lastUpdated (to force re-fetch of KP metadata on next access)
                    await docRef.set({ lastUpdated: null }, { merge: true });
                }
            }
            
            // Remove from localStorage
            const localKey = `kp_movie_${movieId}`;
            if (localStorage.getItem(localKey)) {
                localStorage.removeItem(localKey);
                console.log(`Cleared localStorage cache for movie ${movieId}`);
            }
            await this.removeLocalMovieCache(movieId);
            
            return true;
        } catch (error) {
            console.error('Error clearing movie cache:', error);
            throw new Error(`Failed to clear cache for movie ${kinopoiskId}: ${error.message}`, { cause: error });
        }
    }
}

// Export for use in other modules
// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = MovieCacheService;
}
if (typeof window !== 'undefined') {
    window.MovieCacheService = MovieCacheService;
}
