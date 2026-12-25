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
    static RATED_SCAN_KEY = 'ratings_missing_sort_field_scan_v1';
    static RATED_SCAN_LIFETIME = 12 * 60 * 60 * 1000;
    static LOCAL_CACHE_INDEX_KEY = 'local_movie_cache_index_v1';
    static LOCAL_CACHE_MAX_ENTRIES = 120;
    static SLIM_CACHE_INDEX_KEY = 'slim_movie_index_v1';
    static SLIM_CACHE_MAX_ENTRIES = 1000;
    static LEGACY_LS_CLEANED_KEY = 'movielist:kp-movie-ls-cleaned-v1';

    /** What a card, a row of a list and its sorting need of a film. */
    static CARD_FIELDS = [
        'name', 'alternativeName', 'enName', 'year', 'type', 'isSeries', 'genres', 'posterUrl', 'posterPreviewUrl',
        'backdropUrl', 'backdrop', 'movieLength', 'duration', 'kpRating', 'imdbRating', 'rating'
    ];

    /** The same for lists of rated films: with the community's figures and with what a rating given from the list is stored with. */
    static RATED_FIELDS = [
        ...MovieCacheService.CARD_FIELDS, 'kinopoiskId', 'tmdbId', 'imdbId', 'mediaType', 'englishTitle', 'releaseDate', 'premiere',
        'description', 'posterFallbackUrl', 'hasCommunityRating', 'avgRating', 'ratingsCount', 'lastRatingUpdatedAt', 'updatedAt'
    ];

    /** What the profile, the achievements and the year in review read of every film a person has rated. */
    static LIBRARY_FIELDS = [
        'name', 'alternativeName', 'enName', 'originalName', 'year', 'type', 'isSeries', 'genres', 'countries',
        'movieLength', 'duration', 'posterUrl', 'persons'
    ];
    static COMMUNITY_FIELDS = ['ratingsSum', 'ratingsCount'];
    // What a film is hardly changes, its community does.
    static LIBRARY_LIFETIME = 30 * 24 * 60 * 60 * 1000;
    static COMMUNITY_LIFETIME = 12 * 60 * 60 * 1000;

    constructor(firebaseManager) {
        this.firebaseManager = firebaseManager;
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
        const id = String(kinopoiskId);
        try {
            if (options.localOnly) {
                const movies = await this.getLocalCachedMovies([kinopoiskId]);
                const movie = movies[id];
                return MovieCacheService.hasDisplayTitle(movie) ? movie : null;
            }
            // One request; the SDK would open its channel first. Without an answer the copy of this browser serves.
            const data = await this.firebaseManager.readFields(this.collection, [id]).then(found => found.get(id), error => {
                console.warn('[MovieCacheService] The shared copy could not be read:', error);
            });
            if (data?.hasCommunityRating === true) {
                if (this.isMetadataCacheValid(data)) {
                    const local = await this.getLocalMovieCache(kinopoiskId);
                    const localUpdated = new Date(local?.lastUpdated || 0).getTime();
                    const documentUpdated = new Date(data.lastUpdated || 0).getTime();
                    if (local?._meta?.providers?.kp?.relationsSchemaVersion === 1 && this.isMetadataCacheValid(local)
                        && Number.isFinite(localUpdated) && Number.isFinite(documentUpdated)
                        && localUpdated >= documentUpdated) {
                        const movieData = { ...data, ...local, id };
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
                    const movieData = { id, ...data };
                    this.saveToLocalStorage(kinopoiskId, movieData);
                    return movieData;
                }
                return { id, ...data, _cacheExpired: true };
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
     * Films for a list, with CARD_FIELDS and the fields the list adds: a whole document weighs about
     * 110 KB. Nothing is added to this browser's cache of films; one the database has no title of comes
     * from there.
     * @param {Array<number|string>} kinopoiskIds
     * @param {string[]} [moreFields]
     * @returns {Promise<Object>} id → film; one nobody knows is not in it
     * @throws when the database did not answer
     */
    async getFilmCards(kinopoiskIds, moreFields = []) {
        const ids = [...new Set(kinopoiskIds.map(String))];
        const films = await this.firebaseManager.readFields(this.collection, ids, [...MovieCacheService.CARD_FIELDS, ...moreFields]);
        return this.addLocalFilms(ids, films);
    }

    /** The films with a title of `films`; the rest of `ids` as this browser knows them. */
    async addLocalFilms(ids, films) {
        const named = entries => Object.fromEntries(entries.filter(([, film]) => MovieCacheService.hasDisplayTitle(film)));
        return named(Object.entries(await this.getLocalCachedMovies(ids, named([...films]))));
    }

    /**
     * The films a person has rated, hundreds at once, with LIBRARY_FIELDS: from the compact copies of this
     * browser, `slim_movie_<id>`, and from the database those that have none.
     * @param {Array<number|string>} kinopoiskIds
     * @param {Object} [options]
     * @param {boolean} [options.withCommunity] - with COMMUNITY_FIELDS no older than COMMUNITY_LIFETIME
     * @param {boolean} [options.onlyKept] - the copies of this browser alone, whatever their age
     * @returns {Promise<Object>} id → film. A silent database leaves what this browser knows
     */
    async getLibraryFilms(kinopoiskIds, { withCommunity = false, onlyKept = false } = {}) {
        const { LIBRARY_FIELDS, COMMUNITY_FIELDS, LIBRARY_LIFETIME, COMMUNITY_LIFETIME, slimMovieKey } = MovieCacheService;
        const storage = globalThis.chrome?.storage?.local;
        const ids = [...new Set(kinopoiskIds.map(String))];
        const now = Date.now();
        const kept = await storage?.get(ids.map(slimMovieKey)).catch(() => null) || {};
        const copies = new Map(ids.map(id => [id, kept[slimMovieKey(id)]]).filter(([, copy]) => copy?.movie));
        const films = () => this.addLocalFilms(ids, [...copies].map(([id, { movie }]) => [id, { ...movie, id }]));
        if (onlyKept) return films();

        const isOlder = (time, lifetime) => !(now - time < lifetime);
        const unknown = ids.filter(id => isOlder(copies.get(id)?.fetchedAt, LIBRARY_LIFETIME));
        const outdated = withCommunity ? [...copies].filter(([, copy]) => !isOlder(copy.fetchedAt, LIBRARY_LIFETIME)
            && isOlder(copy.communityAt ?? copy.fetchedAt, COMMUNITY_LIFETIME)).map(([id]) => id) : [];

        // Each part is kept when it comes: the page may be closed before the last one.
        const read = async (part, fields, toCopy) => {
            const fresh = {};
            for (const [id, data] of await this.firebaseManager.readFields(this.collection, part, fields)) {
                const copy = data && toCopy(data, copies.get(id));
                if (!MovieCacheService.hasDisplayTitle(copy?.movie)) continue;
                copies.set(id, copy);
                fresh[slimMovieKey(id)] = copy;
            }
            storage?.set(fresh)
                .then(() => this._touchLruIndex(MovieCacheService.SLIM_CACHE_INDEX_KEY, Object.keys(fresh), MovieCacheService.SLIM_CACHE_MAX_ENTRIES))
                .catch(error => console.warn('[MovieCache] Could not keep compact copies:', error));
        };
        const PART = 50;
        const parts = Array.from({ length: Math.ceil(unknown.length / PART) }, (_, index) => unknown.slice(index * PART, (index + 1) * PART));
        const reads = await Promise.allSettled([
            ...parts.map(part => read(part, [...LIBRARY_FIELDS, ...COMMUNITY_FIELDS], ({ persons, ...film }) => (
                { fetchedAt: now, movie: { ...film, persons: MovieCacheService.libraryPeople(persons) } }))),
            read(outdated, COMMUNITY_FIELDS, (figures, copy) => ({ ...copy, communityAt: now, movie: { ...copy.movie, ...figures } }))
        ]);
        const failed = reads.find(({ status }) => status === 'rejected');
        if (failed) console.warn('[MovieCache] Some films could not be read:', failed.reason);

        return films();
    }

    static slimMovieKey(id) {
        return `slim_movie_${id}`;
    }

    /** The profile draws a film's directors and its first ten actors; the achievements count the rest by ID. */
    static libraryPeople(persons) {
        let actors = 0;
        return (Array.isArray(persons) ? persons : []).flatMap(person => {
            const enProfession = String(person?.enProfession || '').toLowerCase();
            if (enProfession !== 'actor' && enProfession !== 'director') return [];
            if (enProfession === 'actor' && ++actors > 10) return { id: person.id, enProfession };
            return { id: person.id, name: person.name, enName: person.enName, photo: person.photo, enProfession };
        });
    }

    /**
     * Keep a film in this browser and, once it is rated, in the shared `movies` collection.
     * This browser's copy is kept even when the shared one cannot be read or written.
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
            let existingMovieData = {};
            let sharedRead = true;
            try {
                const existingMovie = await movieRef.get();
                if (existingMovie.exists) existingMovieData = existingMovie.data();
            } catch (error) {
                sharedRead = false;
                console.warn('[MovieCacheService] The shared copy could not be read:', error);
            }

            // A film rated from a list comes without its cast: a fuller copy in this browser stays.
            const local = await this.getLocalMovieCache(movieId);
            if (movieData.persons?.length || !local?.persons?.length) {
                await this.setLocalMovieCache(movieId, MovieCacheService.keepParsedRatings({
                    ...this.mergeMovieMetadata(movieData, existingMovieData),
                    lastUpdated: cacheData.lastUpdated
                }, local));
            }

            // `isRated` comes from callers that have just written (or found) a rating.
            // For a film's first rating, aggregateMovieRatings has not set
            // hasCommunityRating yet; checking only the document sent the metadata to
            // the local cache and left an aggregate-only movie (no title or poster).
            // Unrated films stay out of Firestore.
            const safeCacheData = this.mergeMovieMetadata(cacheData, existingMovieData);
            if (sharedRead && (isRated === true || existingMovieData.hasCommunityRating === true)) {
                // Merge pure metadata into existing Firestore document without touching aggregate fields
                await movieRef.set(safeCacheData, { merge: true });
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
     * What a look through all rated films finds: their years, genres and number, and the IDs of legacy aggregates
     * without `lastRatingUpdatedAt`, which the ordered ratings query cannot see. It reads a document of every film, so
     * the result is kept in this browser. An expired one is still used at once while one look behind the page renews
     * it; only the very first call waits.
     * @returns {Promise<{ids: string[], years: string[], genres: string[], total: number}>}
     */
    async getRatedScan() {
        const kept = await MovieCacheService.keptRatedScan();
        if (!kept) return this.scanRatedMovies();
        // One kept before it had the years is renewed as an expired one is.
        if (!kept.total || Date.now() - kept.scannedAt >= MovieCacheService.RATED_SCAN_LIFETIME) {
            this.scanRatedMovies().catch(error => console.warn('[MovieCache] Background scan of rated films failed:', error));
        }
        return kept;
    }

    /** The last scan of this browser, of any age; null without one. */
    static async keptRatedScan() {
        try {
            const kept = (await chrome.storage.local.get(MovieCacheService.RATED_SCAN_KEY))[MovieCacheService.RATED_SCAN_KEY];
            if (!Array.isArray(kept?.ids) || !Number.isFinite(kept.scannedAt)) return null;
            return { years: [], genres: [], total: 0, ...kept };
        } catch (error) {
            console.warn('[MovieCache] Failed to read the scan of rated films:', error);
            return null;
        }
    }

    /** Rated movies that lack `lastRatingUpdatedAt` (see getRatedScan), with RATED_FIELDS. */
    async getMissingSortFieldMovies() {
        const { ids } = await this.getRatedScan();
        if (ids.length === 0) return [];
        const movies = await this.firebaseManager.readFields(this.collection, ids, MovieCacheService.RATED_FIELDS);
        return [...movies].filter(([, data]) => MovieCacheService.isMissingSortField(data)).map(([id, data]) => ({ ...data, id }));
    }

    static isMissingSortField(data) {
        return data?.hasCommunityRating === true
            && (data.lastRatingUpdatedAt === undefined || data.lastRatingUpdatedAt === null);
    }

    /** Looks through all rated films now; one look at a time. */
    scanRatedMovies() {
        if (this.ratedScanPromise) return this.ratedScanPromise;

        const query = { where: [['hasCommunityRating', '==', true]] };
        this.ratedScanPromise = this.firebaseManager.queryFields(this.collection, query, ['hasCommunityRating', 'lastRatingUpdatedAt', 'year', 'genres'])
            .then(async ({ rows }) => {
                const genreName = genre => String(genre?.name || genre?.genre || genre || '').trim();
                const scan = {
                    ids: rows.filter(MovieCacheService.isMissingSortField).map(({ id }) => id),
                    years: [...new Set(rows.map(({ year }) => String(year || '')))].filter(Boolean),
                    genres: [...new Set(rows.flatMap(({ genres }) => (Array.isArray(genres) ? genres : []).map(genreName)))].filter(Boolean),
                    total: rows.length,
                    scannedAt: Date.now()
                };
                try {
                    await chrome.storage.local.set({ [MovieCacheService.RATED_SCAN_KEY]: scan });
                } catch (error) {
                    console.warn('[MovieCache] Failed to keep the scan of rated films:', error);
                }
                return scan;
            })
            .finally(() => { this.ratedScanPromise = null; });

        return this.ratedScanPromise;
    }

    /**
     * Live updates for the newest rated movies: the same first-page query the Ratings
     * page uses for the default "date, newest first" sort. A listener gets documents
     * whole, so it watches the newest one alone: any new rating makes its film the
     * newest, and the list is then read by its fields.
     * @param {Object} options - { limit, onChange(movies), onError(error) }
     * @returns {Function} - Unsubscribe
     */
    watchNewestRatedMovies({ limit = 8, onChange, onError } = {}) {
        let latest = 0;
        const fail = error => {
            console.warn('[MovieCache] Newest rated movies listener failed:', error);
            onError?.(error);
        };
        const unsubscribe = this.db.collection(this.collection)
            .where('hasCommunityRating', '==', true)
            .orderBy('lastRatingUpdatedAt', 'desc')
            .orderBy(firebase.firestore.FieldPath.documentId(), 'desc')
            .limit(1)
            .onSnapshot(async () => {
                const reading = ++latest;
                try {
                    const { movies } = await this.getMoviesByAvgRating({ limit });
                    if (reading === latest) onChange?.(movies);
                } catch (error) {
                    if (reading === latest) fail(error);
                }
            }, fail);
        return () => {
            latest = -1;
            unsubscribe();
        };
    }

    /**
     * Get the movies with the most community ratings, with RATED_FIELDS. A single-field
     * orderBy uses Firestore's automatic index, so no composite index is required;
     * documents without `ratingsCount` are naturally excluded.
     * @param {number} [limit=24]
     * @returns {Promise<Array<Object>>}
     */
    async getMostRatedMovies(limit = 24) {
        const { rows } = await this.firebaseManager.queryFields(this.collection,
            { orderBy: [['ratingsCount', 'desc']], limit }, MovieCacheService.RATED_FIELDS);
        return rows.filter(movie => movie.hasCommunityRating === true && Number(movie.ratingsCount) > 0);
    }

    /**
     * Rated movies filtered by avgRating (server-side pagination), with RATED_FIELDS.
     * @param {Object} options - { minAvgRating, maxAvgRating, sortBy, sortDir, limit, lastDoc }
     * @returns {Promise<Object>} - { movies, hasMore, lastDoc }; lastDoc of one page asks for the next one
     *
     * NOTE: the document's ID is the tie-breaker for stable pagination: every document has one.
     * The real cause of disappearing movies was documents missing `lastRatingUpdatedAt`,
     * which is now guaranteed by the `aggregateMovieRatings` Cloud Function trigger.
     */
    async getMoviesByAvgRating({ minAvgRating = 1.0, maxAvgRating = 10.0, sortBy = 'lastRatingUpdatedAt', sortDir = 'desc', limit = 6, lastDoc = null } = {}) {
        try {
            const isFilterActive = minAvgRating > 1.0 || maxAvgRating < 10.0;
            // Short UI aliases: 'date' and 'avg' come from the ratings page sort keys.
            const SORT_FIELD_ALIASES = { date: 'lastRatingUpdatedAt', avg: 'avgRating', rating: 'avgRating', title: 'name' };
            const sortField = SORT_FIELD_ALIASES[sortBy] || sortBy;
            // Firestore can only order by the field of the range filter.
            const [field, direction] = isFilterActive ? ['avgRating', 'desc'] : [sortField, sortDir];

            // Firestore excludes documents that do not have an orderBy field. Check
            // for those legacy aggregates on the first page as well; waiting until
            // the final page made them disappear whenever healthy documents filled
            // the first page. All missing-field documents are merged once, while the
            // normal ordered query keeps ownership of subsequent-page pagination.
            // The lookup runs in parallel with the page query and reuses a cached
            // scan result instead of looking through the whole collection on every load.
            const checkMissingSortField = !lastDoc && sortField === 'lastRatingUpdatedAt';
            const [{ rows, next }, missingSortFieldMovies] = await Promise.all([
                this.firebaseManager.queryFields(this.collection, {
                    where: [
                        ['hasCommunityRating', '==', true],
                        ...(isFilterActive ? [['avgRating', '>=', minAvgRating], ['avgRating', '<=', maxAvgRating]] : [])
                    ],
                    orderBy: [[field, direction], ['__name__', direction]],
                    limit,
                    after: lastDoc
                }, MovieCacheService.RATED_FIELDS),
                checkMissingSortField ? this.getMissingSortFieldMovies() : []
            ]);

            const fallbackMovies = missingSortFieldMovies.filter(movie => !isFilterActive
                || (Number(movie.avgRating) >= minAvgRating && Number(movie.avgRating) <= maxAvgRating));
            let movies = rows;
            if (fallbackMovies.length > 0) {
                console.warn('[MovieCache] Rated movies without lastRatingUpdatedAt:', fallbackMovies.map(movie => movie.id));
                // Healthy documents sort by the same field the ordered query uses
                const time = movie => new Date(movie.lastRatingUpdatedAt || movie.updatedAt || 0).getTime() || 0;
                movies = [...rows, ...fallbackMovies].sort((a, b) => (sortDir === 'asc' ? time(a) - time(b) : time(b) - time(a)));
            }

            return { movies, hasMore: Boolean(next), lastDoc: next };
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
