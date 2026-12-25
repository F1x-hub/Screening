/**
 * RecommendationService: films like this one, for «Похожие» on the film page and «Потому что…» on Home.
 *
 * Kinopoisk's own page of similar films (`/like/`, read in the offscreen document) comes first: it costs
 * nothing of the API's daily limit, and its films have Kinopoisk IDs. TMDB's recommendations follow when it
 * gives too few, and TMDB's similar films when these are too few as well. Finding Kinopoisk IDs for TMDB's
 * films spends the limit, so while the page is still loading they are only listed. None of them enters the
 * admin's queue of unmapped titles, and a film without a Kinopoisk ID is left out.
 */

class RecommendationService {
    /**
     * @param {Object} [options]
     * @param {Object} [options.tmdbService]
     * @param {Object} [options.idMappingService]
     */
    constructor(options = {}) {
        this.tmdbService = options.tmdbService || (typeof TMDBService !== 'undefined' ? new TMDBService() : null);
        this.idMappingService = options.idMappingService || (typeof IdMappingService !== 'undefined' ? new IdMappingService() : null);
        this.kinopoiskService = options.kinopoiskService || null;

        this.CACHE_PREFIX = 'movie_recommendations_v1_';
        this.INDEX_KEY = 'movie_recommendations_index_v1';
        // Bump when the cached DTO contract changes. Version 2 invalidates
        // previously cached low-resolution Kinopoisk poster URLs immediately.
        this.CACHE_SCHEMA_VERSION = 2;
        this.MAX_CACHED_ENTRIES = 100;
        this.DEFAULT_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days for catalog
        this.FRESH_TTL_MS = 3 * 24 * 60 * 60 * 1000;    // 3 days for fresh/current-year titles
        this.TARGET_COUNT = 10;
        this.FALLBACK_DEFICIT_THRESHOLD = 6;
        // So many films of Kinopoisk's page need none of TMDB's.
        this.PARSER_ENOUGH = 4;
        // When the page takes longer, TMDB's list is asked for beside it.
        this.PARSER_HEAD_START_MS = 1200;

        // In-flight deduplication map: `${mediaType}:${tmdbId}` -> Promise
        this.inFlightRequests = new Map();

        // In-memory fallback if chrome.storage is unavailable (e.g. Node tests)
        this._memoryCache = new Map();
        this._memoryIndex = [];

        // Explicit exclusions: adult flag + hentai(198385), erotic(256466), softcore(155477), pornography(445), erotica(325693)
        this.EXPLICIT_KEYWORDS = new Set([198385, 256466, 155477, 445, 325693]);
        // Production companies for AnimeFesta short-form erotica: Suiseisha(149421), studio HōKIBOSHI(125825), Rabbit Gate(152965), WWWave(238639)
        this.EXPLICIT_COMPANIES = new Set([149421, 125825, 152965, 238639]);
    }

    /**
     * Build canonical storage key for recommendation cache.
     * @param {number|string} tmdbId
     * @param {'movie'|'tv'} mediaType
     * @returns {string}
     */
    getCacheKey(tmdbId, mediaType) {
        const normType = (mediaType === 'tv' || mediaType === 'tv-series' || mediaType === 'series') ? 'tv' : 'movie';
        return `${this.CACHE_PREFIX}${Number(tmdbId)}_${normType}`;
    }

    /**
     * Retrieve cached recommendations with TTL and schema validation.
     * @param {number|string} tmdbId
     * @param {'movie'|'tv'} mediaType
     * @returns {Promise<Array<Object>|null>}
     */
    async getCachedRecommendations(tmdbId, mediaType) {
        const numTmdbId = Number(tmdbId);
        if (!numTmdbId || isNaN(numTmdbId)) return null;

        const key = this.getCacheKey(numTmdbId, mediaType);

        try {
            let entry = null;
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                const res = await new Promise(resolve => chrome.storage.local.get([key], resolve));
                entry = res ? res[key] : null;
            } else {
                entry = this._memoryCache.get(key) || null;
            }

            if (!entry || typeof entry !== 'object') return null;
            if (entry.schemaVersion !== this.CACHE_SCHEMA_VERSION || entry.tmdbId !== numTmdbId) return null;
            if (!Array.isArray(entry.items) || typeof entry.cachedAt !== 'number') return null;

            const now = Date.now();
            const ttlMs = entry.isFresh ? this.FRESH_TTL_MS : this.DEFAULT_TTL_MS;
            const age = now - entry.cachedAt;

            if (age < ttlMs) {
                return entry.items;
            }

            return null; // Expired
        } catch (err) {
            console.warn(`[RecommendationService] Cache read error for ${key}:`, err?.message);
            return null;
        }
    }

    /**
     * Save recommendation list to cache with bounded LRU maintenance.
     * @param {number|string} tmdbId
     * @param {'movie'|'tv'} mediaType
     * @param {Array<Object>} items
     * @param {boolean} [isFresh=false]
     * @returns {Promise<void>}
     */
    async setCachedRecommendations(tmdbId, mediaType, items, isFresh = false) {
        const numTmdbId = Number(tmdbId);
        if (!numTmdbId || isNaN(numTmdbId) || !Array.isArray(items)) return;

        const normType = (mediaType === 'tv' || mediaType === 'tv-series' || mediaType === 'series') ? 'tv' : 'movie';
        const key = this.getCacheKey(numTmdbId, normType);
        const now = Date.now();

        const entry = {
            schemaVersion: this.CACHE_SCHEMA_VERSION,
            tmdbId: numTmdbId,
            mediaType: normType,
            cachedAt: now,
            isFresh: Boolean(isFresh),
            items
        };

        try {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                await new Promise(resolve => chrome.storage.local.set({ [key]: entry }, resolve));

                // Maintain bounded LRU index
                const indexRes = await new Promise(resolve => chrome.storage.local.get([this.INDEX_KEY], resolve));
                let index = Array.isArray(indexRes?.[this.INDEX_KEY]) ? indexRes[this.INDEX_KEY] : [];

                index = index.filter(it => it && it.key !== key);
                index.push({ key, tmdbId: numTmdbId, mediaType: normType, cachedAt: now });

                if (index.length > this.MAX_CACHED_ENTRIES) {
                    const toRemove = index.slice(0, index.length - this.MAX_CACHED_ENTRIES);
                    index = index.slice(index.length - this.MAX_CACHED_ENTRIES);
                    const keysToRemove = toRemove.map(it => it.key);
                    await new Promise(resolve => chrome.storage.local.remove(keysToRemove, resolve));
                }

                await new Promise(resolve => chrome.storage.local.set({ [this.INDEX_KEY]: index }, resolve));
            } else {
                this._memoryCache.set(key, entry);
                this._memoryIndex = this._memoryIndex.filter(it => it.key !== key);
                this._memoryIndex.push({ key, tmdbId: numTmdbId, mediaType: normType, cachedAt: now });

                if (this._memoryIndex.length > this.MAX_CACHED_ENTRIES) {
                    const toRemove = this._memoryIndex.slice(0, this._memoryIndex.length - this.MAX_CACHED_ENTRIES);
                    this._memoryIndex = this._memoryIndex.slice(this._memoryIndex.length - this.MAX_CACHED_ENTRIES);
                    toRemove.forEach(it => this._memoryCache.delete(it.key));
                }
            }
        } catch (err) {
            console.warn(`[RecommendationService] Cache write error for ${key}:`, err?.message);
        }
    }

    /**
     * Check if a candidate item is semantically compatible with the source entity.
     * Reuses MediaClassifier as the single source of truth.
     * @param {Object} candidate - Normalized TMDB candidate
     * @param {string} sourceSection - 'film' | 'series' | 'cartoon' | 'anime' | 'unknown'
     * @returns {boolean}
     */
    isCompatibleWithSource(candidate, sourceSection) {
        if (!candidate || candidate.adult) return false;

        const classifier = (typeof MediaClassifier !== 'undefined')
            ? MediaClassifier
            : (typeof globalThis !== 'undefined' && globalThis.MediaClassifier ? globalThis.MediaClassifier : null);

        if (!classifier) return true; // Fallback permissive if classifier unbundled

        const candidateSection = classifier.classifyHomeMedia(candidate);

        // 1. Cartoon Source: Must strictly remain non-Japanese Western animation (NO anime leakage)
        if (sourceSection === 'cartoon') {
            return candidateSection === 'cartoon';
        }

        // 2. Anime Source: Japanese anime movies and anime TV series freely cross-recommend
        if (sourceSection === 'anime') {
            return candidateSection === 'anime';
        }

        // 3. Live-Action Film: Recommends films; reject unrequested anime/cartoons
        if (sourceSection === 'film') {
            if (candidateSection === 'anime' || candidateSection === 'cartoon') {
                return false;
            }
            return candidateSection === 'film';
        }

        // 4. Live-Action Series: Recommends series; reject unrequested anime/cartoons
        if (sourceSection === 'series') {
            if (candidateSection === 'anime' || candidateSection === 'cartoon') {
                return false;
            }
            return candidateSection === 'series';
        }

        // Unknown / unclassified source: reject explicit adult/erotica, allow standard
        return candidateSection !== 'unknown';
    }

    /**
     * Check if candidate contains explicit or adult metadata.
     * @param {Object} candidate
     * @returns {boolean}
     */
    isExplicitContent(candidate) {
        if (!candidate) return true;
        if (candidate.adult === true) return true;

        // Check genre IDs for erotica / hentai keywords if present
        const genreIds = Array.isArray(candidate.genreIds) ? candidate.genreIds : (Array.isArray(candidate.genre_ids) ? candidate.genre_ids : []);
        for (const gid of genreIds) {
            if (this.EXPLICIT_KEYWORDS.has(Number(gid))) return true;
        }

        return false;
    }

    /**
     * Films like this one, as card DTOs. Kept for two weeks, for three days when the title is new.
     * @param {Object} sourceMovie - UnifiedMovieDTO, KP movie, or metadata object with a TMDB ID
     * @param {Object} [options={}]
     * @param {boolean} [options.forceRefresh=false]
     * @param {number} [options.targetCount=10]
     * @param {number} [options.minFallbackThreshold=6] - fewer films than this ask TMDB for its similar ones
     * @param {number} [options.parserTimeoutMs=3500]
     * @param {AbortSignal} [options.signal=null]
     * @param {string} [options.language='ru-RU'] - of the titles TMDB gives
     * @returns {Promise<Array<Object>>} rejects when TMDB was needed and did not answer
     */
    async getRecommendationsForMovie(sourceMovie, options = {}) {
        const tmdbId = Number(sourceMovie?.tmdbId || sourceMovie?.externalId?.tmdb || (!sourceMovie?.kinopoiskId && sourceMovie?.id));
        if (!(tmdbId > 0)) return [];

        const isSeries = Boolean(
            sourceMovie.isSeries ||
            sourceMovie.mediaType === 'tv' ||
            ['tv-series', 'mini-series', 'animated-series', 'tv', 'tv-show'].includes(sourceMovie.type)
        );
        const mediaType = isSeries ? 'tv' : 'movie';
        const kept = options.forceRefresh ? null : await this.getCachedRecommendations(tmdbId, mediaType);
        if (kept?.length) return kept.slice(0, Number(options.targetCount) || this.TARGET_COUNT);

        const key = `${mediaType}:${tmdbId}`;
        if (!this.inFlightRequests.has(key)) {
            this.inFlightRequests.set(key, this.findRecommendations({
                tmdbId,
                mediaType,
                kinopoiskId: typeof Utils !== 'undefined' && Utils.extractKinopoiskId
                    ? Utils.extractKinopoiskId(sourceMovie)
                    : (Number(sourceMovie.kinopoiskId || sourceMovie.movieId || sourceMovie.id) || null),
                section: typeof MediaClassifier !== 'undefined'
                    ? MediaClassifier.classifyHomeMedia(sourceMovie)
                    : (isSeries ? 'series' : 'film'),
                isNew: Number(sourceMovie.year) >= new Date().getFullYear() - 1
            }, options).finally(() => this.inFlightRequests.delete(key)));
        }
        return this.inFlightRequests.get(key);
    }

    /**
     * @param {{ tmdbId: number, mediaType: string, kinopoiskId: number|null, section: string, isNew: boolean }} source
     * @param {Object} options - of getRecommendationsForMovie()
     */
    async findRecommendations(source, options) {
        const { tmdbId, mediaType } = source;
        const { language = 'ru-RU', signal = null } = options;
        const targetCount = Number(options.targetCount) || this.TARGET_COUNT;
        const minThreshold = Number(options.minFallbackThreshold) || this.FALLBACK_DEFICIT_THRESHOLD;
        const isEnough = films => films?.length >= Math.min(targetCount, this.PARSER_ENOUGH);

        const parsing = this.parseSimilar(source, Math.max(1000, Number(options.parserTimeoutMs) || 3500));
        let headStart;
        let films = await Promise.race([
            parsing,
            new Promise(resolve => { headStart = setTimeout(resolve, this.PARSER_HEAD_START_MS); })
        ]);
        clearTimeout(headStart);
        if (!isEnough(films)) {
            const listed = this.tmdbService.getRecommendations(tmdbId, mediaType, { language, signal });
            // The page may still give enough, and then nobody asks how this ended.
            listed.catch(() => {});
            films = await parsing;
            if (!isEnough(films)) {
                const seen = { tmdb: new Set([tmdbId]), kinopoisk: new Set([source.kinopoiskId, ...films.map(film => film.kinopoiskId)]) };
                const add = async (items, tag) => {
                    films = [...films, ...await this.withKinopoiskIds(items, tag, source, seen, {
                        signal,
                        limit: Math.max(targetCount, minThreshold),
                        maxFallbackCandidates: Math.min(4, minThreshold)
                    })];
                };
                await add(await listed, 'TMDB_RECOMMENDATIONS');
                if (films.length < minThreshold) {
                    await add(await this.tmdbService.getSimilar(tmdbId, mediaType, { language, signal }), 'TMDB_SIMILAR');
                }
            }
        }
        films = films.slice(0, targetCount);
        if (films.length) await this.setCachedRecommendations(tmdbId, mediaType, films, source.isNew);
        return films;
    }

    /** Kinopoisk's own similar films, in its order; none when its page did not open in time. */
    async parseSimilar({ kinopoiskId, mediaType, section }, timeoutMs) {
        const kinopoisk = this.kinopoiskService || globalThis.firebaseManager?.getKinopoiskService?.();
        if (!kinopoiskId || !kinopoisk?.scrapeSimilarMoviesOffscreen) return [];
        const parsed = await kinopoisk.scrapeSimilarMoviesOffscreen(kinopoiskId, {
            mediaType,
            timeoutMs,
            queueDeadlineMs: timeoutMs,
            requestKey: `recommendations:${mediaType}:${kinopoiskId}`
        });
        const wantedType = { film: 'movie', series: 'tv', unknown: mediaType }[section];
        const films = new Map();
        for (const candidate of parsed || []) {
            const id = Number(candidate?.kinopoiskId);
            if (!(id > 0) || id === Number(kinopoiskId) || films.has(id) || this.isExplicitContent(candidate)) continue;
            const type = candidate.mediaType === 'tv' || candidate.type === 'series' ? 'tv' : 'movie';
            const isFit = wantedType ? type === wantedType : this.isCompatibleWithSource({ ...candidate, mediaType: type }, section);
            if (isFit) films.set(id, this._createParsedRecommendationDTO(candidate, films.size));
        }
        return [...films.values()];
    }

    /** Those of TMDB's films that may stand beside the source and are known to Kinopoisk. */
    async withKinopoiskIds(items, sourceTag, { mediaType, section }, seen, { limit, maxFallbackCandidates, signal }) {
        const candidates = [];
        for (const item of items) {
            const tmdbId = Number(item.tmdbId || item.id);
            if (!tmdbId || seen.tmdb.has(tmdbId) || this.isExplicitContent(item) || !this.isCompatibleWithSource(item, section)) continue;
            seen.tmdb.add(tmdbId);
            candidates.push({ ...item, tmdbId, mediaType: item.mediaType || mediaType });
        }
        candidates.splice(limit);
        const mapped = await this.idMappingService.resolveBatch(candidates, {
            skipQueue: true,
            context: 'recommendations',
            signal,
            fastPath: true,
            maxFallbackCandidates
        });
        return candidates.flatMap(item => {
            const kinopoiskId = Number(mapped.get(this.idMappingService.buildKey(item.mediaType, item.tmdbId))?.kinopoiskId);
            if (!(kinopoiskId > 0) || seen.kinopoisk.has(kinopoiskId)) return [];
            seen.kinopoisk.add(kinopoiskId);
            return this._createRecommendationDTO(item, kinopoiskId, sourceTag);
        });
    }

    /**
     * Create a lean, card-renderable Recommendation DTO.
     * @param {Object} candidate - Raw/normalized TMDB candidate
     * @param {number} kinopoiskId - Verified Kinopoisk ID
     * @param {'TMDB_RECOMMENDATIONS'|'TMDB_SIMILAR'} sourceTag
     * @returns {Object} RecommendationDTO
     * @private
     */
    _createRecommendationDTO(candidate, kinopoiskId, sourceTag) {
        const rating = Number(candidate.ratingTmdb) || Number(candidate.vote_average) || 0;
        const voteCount = Number(candidate.voteCount) || Number(candidate.vote_count) || 0;

        return {
            tmdbId: Number(candidate.tmdbId || candidate.id),
            kinopoiskId: Number(kinopoiskId),
            name: candidate.name || candidate.title || '',
            alternativeName: candidate.alternativeName || candidate.original_name || candidate.original_title || '',
            year: Number(candidate.year) || (candidate.releaseDate ? parseInt(candidate.releaseDate, 10) : null),
            posterUrl: candidate.posterUrl || '',
            backdropUrl: candidate.backdrop || candidate.backdropUrl || '',
            ratingTmdb: rating,
            voteCount,
            genreIds: Array.isArray(candidate.genreIds) ? candidate.genreIds : (Array.isArray(candidate.genre_ids) ? candidate.genre_ids : []),
            mediaType: candidate.mediaType || 'movie',
            recommendationSource: sourceTag
        };
    }

    /**
     * Convert a Kinopoisk /like/ parser item into the card DTO without forcing
     * a TMDB or Kinopoisk API lookup for every recommendation.
     * @param {Object} candidate
     * @param {number} sourcePosition
     * @returns {Object}
     * @private
     */
    _createParsedRecommendationDTO(candidate, sourcePosition) {
        const kpId = Number(candidate.kinopoiskId);
        const mediaType = candidate.mediaType === 'tv' || candidate.type === 'series' ? 'tv' : 'movie';
        const genres = Array.isArray(candidate.genres) ? candidate.genres.filter(Boolean) : [];

        return {
            tmdbId: null,
            kinopoiskId: kpId,
            name: candidate.name || '',
            alternativeName: candidate.alternativeName || candidate.originalTitle || '',
            year: Number(candidate.year) || null,
            posterUrl: candidate.posterUrl || '',
            backdropUrl: '',
            ratingTmdb: 0,
            ratingKp: Number(candidate.kpRating) || 0,
            kpRating: Number(candidate.kpRating) || 0,
            imdbRating: Number(candidate.imdbRating) || 0,
            kpVotes: Number(candidate.kpVotes) || 0,
            imdbVotes: Number(candidate.imdbVotes) || 0,
            voteCount: Number(candidate.kpVotes) || 0,
            genreIds: [],
            genres,
            mediaType,
            sourcePosition: Number.isInteger(candidate.sourcePosition) ? candidate.sourcePosition : sourcePosition,
            recommendationSource: 'KINOPOISK_LIKE_PARSER'
        };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = RecommendationService;
}
if (typeof window !== 'undefined') {
    window.RecommendationService = RecommendationService;
}
if (typeof globalThis !== 'undefined') {
    globalThis.RecommendationService = RecommendationService;
}
