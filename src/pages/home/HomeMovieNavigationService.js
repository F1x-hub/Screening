/**
 * Resolves a Home TMDB-only card to a Kinopoisk ID only when the user opens it.
 * This service never calls the Kinopoisk API.
 */
class HomeMovieNavigationService {
    constructor({ kinopoiskService = null, htmlSearchService = null, idMappingService = null, tmdbService = null } = {}) {
        this.kinopoiskService = kinopoiskService;
        // Read only when Kinopoisk shows several titles with the requested name.
        this.tmdbService = tmdbService;
        this.identityFactsCache = new Map();
        // Created on first use: only the film page's known-mapping check needs it.
        this.idMappingService = idMappingService;
        this.htmlSearchService = htmlSearchService || (
            typeof KinopoiskPersonHtmlService !== 'undefined'
                ? new KinopoiskPersonHtmlService({ kinopoiskService })
                : null
        );
        // v5 contains only mappings checked against real KP title, year, and type.
        this.cacheKey = 'home_kp_html_mapping_v5';
        this.resolvedCacheTtlMs = 30 * 24 * 60 * 60 * 1000;
        // Negative mappings are provisional because KP HTML can temporarily
        // return an SSO shell or an incompletely hydrated search page.
        this.negativeRetryMs = 15 * 60 * 1000;
        this.inFlight = new Map();
        this.cacheWritePromise = Promise.resolve();
    }

    /**
     * [KPCardTrace] diagnostics run per card and per search, so they are
     * opt-in: localStorage 'movielist:debug-ratings' = '1'. Errors always log.
     * @param {string} event
     * @param {Object} [details]
     */
    _kpTrace(event, details = {}) {
        if (event.includes('error')) {
            console.warn('[KPCardTrace]', event, details);
            return;
        }
        let enabled;
        try {
            enabled = globalThis.localStorage?.getItem('movielist:debug-ratings') === '1';
        } catch {
            enabled = false;
        }
        if (enabled) console.info('[KPCardTrace]', event, details);
    }

    async resolve(item = {}, options = {}) {
        this._kpTrace('resolve:start', {
            tmdbId: item.tmdbId || item.id || null,
            title: item.name || item.title || null,
            year: item.year || item.releaseDate || item.release_date || null,
            mediaType: item.mediaType || item.type || null
        });
        const directId = Number(item.kinopoiskId || item.movieId);
        if (Number.isSafeInteger(directId) && directId > 0) {
            const directResult = {
                kinopoiskId: directId,
                originalTitle: item.englishTitle
                    || item.alternativeName
                    || item.originalTitle
                    || item.originalName
                    || item.original_title
                    || null,
                kpRating: Number(item.kpRating) || 0,
                kpVotes: Number(item.kpVotes) || 0,
                imdbRating: Number(item.imdbRating) || 0,
                imdbId: item.imdbId || null,
                source: 'card'
            };

            if (options.lookupRatings === true
                && (directResult.kpRating <= 0 || directResult.imdbRating <= 0)) {
                const htmlRatings = await this._resolveDirectHtmlRatings(item, directId, options);
                return { ...directResult, ...htmlRatings, source: 'card+html' };
            }

            return directResult;
        }

        const tmdbId = Number(item.tmdbId || item.id);
        const mediaType = this._normalizeMediaType(item.mediaType || item.type);
        if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;

        const key = `${mediaType}:${tmdbId}`;
        // The shared lookup always reports failures; each caller then sees
        // { failed } only if it asked for it (a click expects a KP ID or null).
        const forCaller = result => (result?.failed && !options.reportFailure ? null : result);
        if (this.inFlight.has(key)) {
            this._kpTrace('resolve:in-flight-hit', { key });
            return forCaller(await this.inFlight.get(key));
        }

        const promise = this._resolveUnmapped(item, key, mediaType, tmdbId, { ...options, reportFailure: true })
            .finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, promise);
        return forCaller(await promise);
    }

    /**
     * The Kinopoisk ID this browser has already verified for a card, or null.
     * Reads local storage only, so it is safe before the session is known.
     * An identity IdMappingService already trusts needs no title or year, so a
     * route that arrives without them (Downloads while TMDB is down) still opens.
     */
    async findKnownMapping(item = {}) {
        const tmdbId = Number(item.tmdbId || item.id);
        if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
        const mediaType = this._normalizeMediaType(item.mediaType || item.type);
        const trusted = await this._findTrustedIdentity(tmdbId, mediaType);
        if (trusted) return trusted;
        const cached = (await this._readCache())[`${mediaType}:${tmdbId}`];
        return this._isUsableMapping(cached, item, mediaType) ? Number(cached.kpId) : null;
    }

    async _findTrustedIdentity(tmdbId, mediaType) {
        if (!this.idMappingService && typeof IdMappingService !== 'undefined') {
            this.idMappingService = new IdMappingService();
        }
        if (typeof this.idMappingService?.findTrustedKinopoiskId !== 'function') return null;
        try {
            const kinopoiskId = Number(await this.idMappingService.findTrustedKinopoiskId(tmdbId, mediaType));
            return Number.isSafeInteger(kinopoiskId) && kinopoiskId > 0 ? kinopoiskId : null;
        } catch (error) {
            console.warn('[HomeMovieNavigation] Local identity lookup failed:', error?.message || error);
            return null;
        }
    }

    _isUsableMapping(cached, item, mediaType) {
        if (cached?.userChosen === true && cached.status === 'resolved' && Number(cached.kpId) > 0) return true;
        const cacheAge = Date.now() - Number(cached?.updatedAt);
        return cached?.status === 'resolved' && cached.verified === true && Number(cached.kpId) > 0
            && cacheAge >= 0 && cacheAge < this.resolvedCacheTtlMs
            && this._isVerifiedIdentity(cached, this._requestedTitles(item), this._requestedYear(item), mediaType);
    }

    async _resolveUnmapped(item, key, mediaType, tmdbId, options = {}) {
        const cache = await this._readCache();
        const cached = cache[key];
        const titles = this._requestedTitles(item);
        const year = this._requestedYear(item);
        if (options.forceRetry !== true
            && this._isUsableMapping(cached, item, mediaType)
            && (options.requireRating !== true || Number(cached.kpRating) > 0)) {
            this._kpTrace('resolve:cache-hit', {
                key,
                kpId: cached.kpId,
                kpRating: cached.kpRating || 0,
                imdbRating: cached.imdbRating || 0,
                imdbId: cached.imdbId || null
            });
            return {
                kinopoiskId: Number(cached.kpId),
                tmdbId: Number(cached.tmdbId),
                kpRating: Number(cached.kpRating) || 0,
                kpVotes: Number(cached.kpVotes) || 0,
                imdbRating: Number(cached.imdbRating) || 0,
                imdbId: cached.imdbId || null,
                originalTitle: cached.originalTitle || null,
                name: cached.title,
                year: Number(cached.year),
                mediaType: cached.resolvedMediaType,
                verified: true,
                userChosen: cached.userChosen === true,
                source: cached.userChosen === true ? 'user-choice' : 'html-cache'
            };
        }
        if (cached?.status === 'not-found'
            && Number(cached.expiresAt) > Date.now()
            && Number(cached.retryAfter) > Date.now()
            && options.forceRetry !== true) {
            this._kpTrace('resolve:negative-cache-hit', {
                key,
                retryAfter: cached.retryAfter
            });
            return null;
        }

        if (!this.htmlSearchService || titles.length === 0) {
            await this._writeNegative(cache, key);
            return null;
        }

        const result = await this.htmlSearchService.findMovieByTitle(titles, year, {
            sourceName: 'HomeMovieNavigationService.htmlSearch',
            allowYearTolerance: true,
            maxYearDelta: 1,
            mediaType,
            requireVerifiedIdentity: true,
            requestKey: options.requestKey || null,
            priority: options.priority || 'visible-identity',
            sessionId: options.sessionId || null,
            isWanted: options.isWanted,
            // Identity and rating are separate contracts. A search card can
            // expose a valid KP ID before its numeric rating is rendered.
            requireRating: false,
            reportFailure: true,
            // Same-name titles are told apart by TMDB's countries and running time.
            factsKey: key,
            identityFacts: () => this._identityFacts(tmdbId, mediaType)
        });
        if (result?.failed) {
            // The search did not run to completion: no negative mapping, so
            // the next attempt is not blocked for the negative-retry window.
            console.warn('[HomeMovieNavigation] Kinopoisk search failed:', { tmdbId, mediaType, reason: result.reason });
            return options.reportFailure ? { failed: true, reason: result.reason } : null;
        }
        this._kpTrace('resolve:html-result', {
            key,
            titles,
            year,
            kpId: result?.kinopoiskId || 0,
            kpRating: result?.kpRating || 0,
            imdbRating: result?.imdbRating || 0,
            imdbId: result?.imdbId || null
        });
        if (!Number.isSafeInteger(Number(result?.kinopoiskId)) || Number(result.kinopoiskId) <= 0
            || !this._isVerifiedIdentity(result, titles, year, mediaType)) {
            console.warn('[HomeMovieNavigation] No Kinopoisk HTML mapping found:', {
                tmdbId,
                mediaType,
                titles,
                year,
                candidateId: Number(result?.kinopoiskId) || null,
                candidateTitle: result?.name || result?.title || null,
                candidateYear: Number(result?.year) || null,
                candidateMediaType: result?.mediaType || result?.type || null
            });
            await this._writeNegative(cache, key);
            return null;
        }

        cache[key] = {
            status: 'resolved',
            kpId: Number(result.kinopoiskId),
            tmdbId,
            mediaType,
            title: String(result.name || result.title || '').trim(),
            originalTitle: String(result.originalTitle || result.originalName || '').trim() || null,
            year: Number(result.year),
            resolvedMediaType: this._normalizeMediaType(result.mediaType || result.type),
            source: 'kinopoisk-html',
            verified: true,
            kpRating: Number(result.kpRating) || 0,
            kpVotes: Number(result.kpVotes) || 0,
            imdbRating: Number(result.imdbRating) || 0,
            imdbId: result.imdbId || null,
            updatedAt: Date.now()
        };
        await this._writeCache(cache);
        console.log('[HomeMovieNavigation] HTML mapping resolved:', {
            tmdbId,
            mediaType,
            title: titles[0],
            year,
            kinopoiskId: Number(result.kinopoiskId)
        });
        return {
            kinopoiskId: Number(result.kinopoiskId),
            tmdbId,
            name: result.name || result.title,
            originalTitle: result.originalTitle || result.originalName || null,
            year: Number(result.year),
            mediaType: this._normalizeMediaType(result.mediaType || result.type),
            verified: true,
            kpRating: Number(result.kpRating) || 0,
            kpVotes: Number(result.kpVotes) || 0,
            imdbRating: Number(result.imdbRating) || 0,
            imdbId: result.imdbId || null,
            source: 'kinopoisk-html'
        };
    }

    /** TMDB's countries and running time for a title, once per service. */
    _identityFacts(tmdbId, mediaType) {
        const key = `${mediaType}:${tmdbId}`;
        if (!this.identityFactsCache.has(key)) {
            const tmdb = this.tmdbService
                || globalThis.firebaseManager?.getTMDBService?.()
                || (typeof TMDBService !== 'undefined' ? new TMDBService() : null);
            const promise = typeof tmdb?.getIdentityFacts === 'function'
                ? tmdb.getIdentityFacts(tmdbId, mediaType).catch(error => {
                    this.identityFactsCache.delete(key);
                    throw error;
                })
                : Promise.resolve(null);
            this.identityFactsCache.set(key, promise);
        }
        return this.identityFactsCache.get(key);
    }

    /**
     * Saves the Kinopoisk title a person picked for a TMDB card. It is their answer,
     * so it needs no title or year check and does not expire; the card and its route
     * open it from then on.
     * @param {Object} item - the card (tmdbId, mediaType)
     * @param {Object} choice - a search result: id, type, title, originalTitle, year, kpRating
     * @returns {Promise<number|null>} the Kinopoisk ID saved
     */
    async rememberChoice(item = {}, choice = {}) {
        const tmdbId = Number(item.tmdbId || item.id);
        const kpId = Number(choice.id || choice.kinopoiskId);
        if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0 || !Number.isSafeInteger(kpId) || kpId <= 0) return null;
        const mediaType = this._normalizeMediaType(item.mediaType || item.type);
        const key = `${mediaType}:${tmdbId}`;
        await this._writeCache({
            [key]: {
                status: 'resolved',
                kpId,
                tmdbId,
                mediaType,
                title: String(choice.title || choice.name || '').trim(),
                originalTitle: String(choice.originalTitle || '').trim() || null,
                year: Number(choice.year) || null,
                resolvedMediaType: this._normalizeMediaType(choice.type === 'series' ? 'tv' : (choice.mediaType || 'movie')),
                source: 'user-choice',
                verified: true,
                userChosen: true,
                kpRating: Number(choice.kpRating) || 0,
                kpVotes: Number(choice.kpVotes) || 0,
                imdbRating: 0,
                imdbId: null,
                updatedAt: Date.now()
            }
        });
        await this.forgetCardRatings(item, { always: true });
        return kpId;
    }

    /**
     * Drops what the card-ratings cache (MovieRatingsEnrichmentService,
     * `movie_card_ratings_v4`) holds for a TMDB card, so the next Home or catalogue
     * view asks for its ratings by the Kinopoisk ID now known instead of showing the
     * old «КП —» until that record expires. Without `always`, a record that already
     * has a Kinopoisk rating is kept.
     * @param {Object} item - the card (tmdbId, mediaType)
     * @returns {Promise<boolean>} whether a record was removed
     */
    async forgetCardRatings(item = {}, { always = false } = {}) {
        const tmdbId = Number(item.tmdbId || item.id);
        if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return false;
        const storage = globalThis.chrome?.storage?.local;
        if (!storage?.get || !storage?.set) return false;
        const cacheKey = HomeMovieNavigationService.CARD_RATINGS_CACHE_KEY;
        const recordKey = `tmdb:${this._normalizeMediaType(item.mediaType || item.type)}:${tmdbId}`;
        const remove = async () => {
            const cache = await new Promise(resolve => storage.get([cacheKey], result => resolve(result?.[cacheKey] || {})));
            const record = cache[recordKey];
            if (!record || (!always && Number(record.kpRating) > 0)) return false;
            delete cache[recordKey];
            await new Promise(resolve => storage.set({ [cacheKey]: cache }, resolve));
            return true;
        };
        const locks = globalThis.navigator?.locks;
        try {
            // The enrichment service writes this cache under the same lock.
            return locks?.request ? await locks.request(`movie-ratings-cache:${cacheKey}`, remove) : await remove();
        } catch (error) {
            console.warn('[HomeMovieNavigation] Could not reset card ratings:', error?.message || error);
            return false;
        }
    }

    _requestedTitles(item) {
        return [item.searchTitle, item.name || item.title, item.alternativeName || item.originalName || item.original_title]
            .filter(value => typeof value === 'string' && value.trim())
            .map(value => value.trim())
            .filter((value, index, values) => values.indexOf(value) === index);
    }

    _requestedYear(item) {
        return Number(item.year || String(item.releaseDate || item.release_date || '').slice(0, 4)) || null;
    }

    _normalizeIdentityTitle(value) {
        return String(value || '')
            .normalize('NFKC')
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim()
            .replace(/\s+/g, ' ');
    }

    _isVerifiedIdentity(candidate, requestedTitles, requestedYear, requestedMediaType) {
        const expectedTitles = requestedTitles.map(title => this._normalizeIdentityTitle(title)).filter(Boolean);
        const candidateTitles = [candidate?.name, candidate?.title, candidate?.originalTitle, candidate?.originalName]
            .map(title => this._normalizeIdentityTitle(title)).filter(Boolean);
        const candidateYear = Number(candidate?.year);
        const candidateMediaType = this._normalizeMediaType(
            candidate?.resolvedMediaType || candidate?.mediaType || candidate?.type
        );
        return expectedTitles.length > 0
            && expectedTitles.some(title => candidateTitles.includes(title))
            && Number.isSafeInteger(Number(requestedYear)) && Number(requestedYear) > 0
            && Number.isSafeInteger(candidateYear) && candidateYear > 0
            && Math.abs(candidateYear - Number(requestedYear)) <= 1
            && candidateMediaType === requestedMediaType;
    }

    async _resolveDirectHtmlRatings(item, directId, options = {}) {
        const titles = [item.searchTitle, item.name || item.title, item.alternativeName || item.originalName || item.original_title]
            .filter(value => typeof value === 'string' && value.trim())
            .map(value => value.trim())
            .filter((value, index, values) => values.indexOf(value) === index);
        const year = Number(item.year || String(item.releaseDate || item.release_date || '').slice(0, 4)) || null;

        if (!this.htmlSearchService?.findMovieByTitle || titles.length === 0) {
            return {};
        }

        try {
            const result = await this.htmlSearchService.findMovieByTitle(titles, year, {
                sourceName: options.sourceName || 'HomeMovieNavigationService.directHtmlRatings',
                allowYearTolerance: true,
                maxYearDelta: 1,
                mediaType: this._normalizeMediaType(item.mediaType || item.type),
                requireVerifiedIdentity: true,
                requestKey: options.requestKey || null,
                requireRating: true
            });
            const resultId = Number(result?.kinopoiskId) || 0;
            if (resultId !== directId || !this._isVerifiedIdentity(
                result,
                titles,
                year,
                this._normalizeMediaType(item.mediaType || item.type)
            )) {
                this._kpTrace('resolve:direct-rating-mismatch', {
                    directId,
                    resultId,
                    title: titles[0],
                    year
                });
                return {};
            }

            const ratings = {
                kpRating: Number(result?.kpRating) || 0,
                kpVotes: Number(result?.kpVotes) || 0,
                imdbRating: Number(result?.imdbRating) || 0,
                imdbId: result?.imdbId || null,
                originalTitle: result?.originalTitle || result?.originalName || null
            };
            this._kpTrace('resolve:direct-rating-result', {
                directId,
                title: titles[0],
                year,
                ...ratings
            });
            return ratings;
        } catch (error) {
            this._kpTrace('resolve:direct-rating-error', {
                directId,
                title: titles[0],
                message: error.message
            });
            return {};
        }
    }

    async _writeNegative(cache, key) {
        cache[key] = {
            status: 'not-found',
            expiresAt: Date.now() + 24 * 60 * 60 * 1000,
            retryAfter: Date.now() + this.negativeRetryMs,
            updatedAt: Date.now()
        };
        await this._writeCache(cache);
    }

    _normalizeMediaType(type) {
        const value = String(type || '').toLowerCase();
        return ['tv', 'tv-series', 'series', 'anime', 'cartoon'].includes(value) ? 'tv' : 'movie';
    }

    async _readCache() {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return {};
        return new Promise(resolve => {
            chrome.storage.local.get([this.cacheKey], result => resolve(result?.[this.cacheKey] || {}));
        });
    }

    withCacheWriteLock(callback) {
        const locks = globalThis.navigator?.locks;
        return locks?.request
            ? locks.request(`home-kp-mapping-cache:${this.cacheKey}`, callback)
            : callback();
    }

    async _writeCache(cache) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
        const write = () => this.withCacheWriteLock(async () => {
            const latest = await this._readCache();
            const merged = { ...latest };
            const now = Date.now();
            Object.entries(cache).forEach(([key, value]) => {
                const previous = merged[key];
                // A person's own choice is replaced only by another choice.
                if (previous?.userChosen === true && value?.userChosen !== true) return;
                if (!previous || Number(value?.updatedAt) >= Number(previous?.updatedAt)) {
                    merged[key] = value;
                }
            });
            // Prune expired entries and cap automatic entries at 500 while preserving userChosen entries.
            const maxAutoEntries = 500;
            const autoEntries = [];
            for (const [key, entry] of Object.entries(merged)) {
                if (entry?.userChosen === true) continue;
                const expiresAt = Number(entry?.expiresAt);
                if (Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt <= now) {
                    delete merged[key];
                    continue;
                }
                autoEntries.push({ key, updatedAt: Number(entry?.updatedAt) || 0 });
            }
            if (autoEntries.length > maxAutoEntries) {
                autoEntries.sort((a, b) => a.updatedAt - b.updatedAt);
                const overflow = autoEntries.length - maxAutoEntries;
                for (let i = 0; i < overflow; i++) delete merged[autoEntries[i].key];
            }
            await new Promise(resolve => {
                chrome.storage.local.set({ [this.cacheKey]: merged }, resolve);
            });
        });
        this.cacheWritePromise = this.cacheWritePromise.then(write, write);
        return this.cacheWritePromise;
    }
}

HomeMovieNavigationService.CARD_RATINGS_CACHE_KEY = 'movie_card_ratings_v4';

if (typeof window !== 'undefined') window.HomeMovieNavigationService = HomeMovieNavigationService;
if (typeof globalThis !== 'undefined') globalThis.HomeMovieNavigationService = HomeMovieNavigationService;
if (typeof module !== 'undefined' && module.exports) module.exports = HomeMovieNavigationService;
