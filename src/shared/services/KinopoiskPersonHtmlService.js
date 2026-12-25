/**
 * KinopoiskPersonHtmlService - reads person filmography from Kinopoisk HTML.
 *
 * Kinopoisk currently embeds the page data in
 * window.Ya.__ssr_initial_data.apolloState. Reading that state gives us native
 * Kinopoisk film IDs without issuing one API matching request per film.
 */
class KinopoiskPersonHtmlService {
    constructor(options = {}) {
        this.baseUrl = options.baseUrl || 'https://www.kinopoisk.ru';
        this.fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
        this.kinopoiskService = options.kinopoiskService || null;
        this.requestTimeoutMs = options.requestTimeoutMs ?? 9000;
        this.movieSearchCache = new Map();
        this.movieSearchInFlight = new Map();
        this.movieSearchBlocked = false;
        this.moviePosterCache = new Map();
        this.moviePosterInFlight = new Map();
        // Year and type read from the same film pages: { year, mediaType }.
        this.movieDetailsCache = new Map();
        // v3 invalidates previous promo/og:image results after switching to
        // exact `img.film-poster` extraction for every native movie ID. An entry
        // with `detailsVersion` also keeps the film's year and type. An entry without
        // `posterVersion` may hold the site's «no poster» picture and is read again.
        this.MOVIE_POSTER_CACHE_PREFIX = 'kp_movie_poster_html_v3_';
        this.MOVIE_POSTER_CACHE_INDEX_KEY = 'kp_movie_poster_html_index_v3';
        this.MOVIE_POSTER_CACHE_MAX_ENTRIES = 250;
        this.MOVIE_POSTER_CACHE_TTL = 30 * 24 * 60 * 60 * 1000;
        this.MOVIE_DETAILS_VERSION = 1;
        this.MOVIE_POSTER_VERSION = 1;
        this._posterIndexQueue = Promise.resolve();
    }

    static SERIES_TYPENAMES = new Set(['TvSeries', 'MiniSeries', 'TvShow']);

    async getPersonFilmography(names, options = {}) {
        const candidateNames = Array.isArray(names)
            ? names.filter(name => typeof name === 'string' && name.trim())
            : [names].filter(name => typeof name === 'string' && name.trim());

        if (candidateNames.length === 0) return null;

        try {
            const searchHtml = await this._fetchHtml(
                `${this.baseUrl}/new-search/?text=${encodeURIComponent(candidateNames[0].trim())}`,
                'KinopoiskPersonHtmlService.search',
                options
            );
            const personId = this.parsePersonSearchHtml(searchHtml, candidateNames);
            if (!personId) {
                console.warn('[KinopoiskPersonHtmlService] No person identity found in search response', {
                    length: searchHtml.length,
                    hasSsrState: searchHtml.includes('window.Ya.__ssr_initial_data'),
                    hasNameRoute: /\/name\/\d+\//i.test(searchHtml)
                });
                return null;
            }

            return await this.getPersonFilmographyById(personId, options);
        } catch (error) {
            console.warn('[KinopoiskPersonHtmlService] HTML person lookup failed:', error.message);
            return null;
        }
    }

    async getPersonFilmographyById(personId, options = {}) {
        const numericId = Number(personId);
        if (!Number.isSafeInteger(numericId) || numericId <= 0) return null;

        try {
            const html = await this._fetchHtml(
                `${this.baseUrl}/name/${numericId}/`,
                'KinopoiskPersonHtmlService.personPage',
                options
            );
            return this.parsePersonPageHtml(html, numericId);
        } catch (error) {
            console.warn('[KinopoiskPersonHtmlService] HTML person page failed:', error.message);
            return null;
        }
    }

    /**
     * Read a movie poster from the public Kinopoisk movie page without using
     * the Kinopoisk API. Results are cached by native movie ID for 30 days.
     * @param {number|string} kinopoiskId
     * @param {Object} [options]
     * @returns {Promise<string|null>}
     */
    async getMoviePosterById(kinopoiskId, options = {}) {
        const numericId = Number(kinopoiskId);
        if (!Number.isSafeInteger(numericId) || numericId <= 0) return null;

        // `withDetails` also wants the film's year and type: an entry cached before
        // they were kept is read again once.
        const known = !options.withDetails || this.movieDetailsCache.has(numericId);
        if (this.moviePosterCache.has(numericId) && known) {
            return this.moviePosterCache.get(numericId);
        }
        if (this.moviePosterInFlight.has(numericId)) {
            return this.moviePosterInFlight.get(numericId);
        }

        const request = (async () => {
            const cached = options.posterCache?.get(numericId) || await this._readMoviePosterCache(numericId);
            if (cached.details) this.movieDetailsCache.set(numericId, cached.details);
            if (cached.hit && (!options.withDetails || cached.details)) {
                this.moviePosterCache.set(numericId, cached.posterUrl);
                return cached.posterUrl;
            }

            try {
                const html = await this._fetchHtml(
                    `${this.baseUrl}/film/${numericId}/`,
                    'KinopoiskPersonHtmlService.moviePosterPage',
                    options
                );
                if (options.signal?.aborted) throw options.signal.reason;
                const posterUrl = this.parseMoviePosterHtml(html, numericId);
                const details = this.parseMovieDetailsHtml(html, numericId);
                this.movieDetailsCache.set(numericId, details);
                // A page with neither a poster nor a year is not a film page (a check
                // page, for one) and is tried again; a real film may have no poster.
                if (!posterUrl && !details.year && !details.mediaType && options.reportFailure) {
                    throw new Error('Movie page has no valid poster');
                }
                this.moviePosterCache.set(numericId, posterUrl);
                await this._writeMoviePosterCache(numericId, posterUrl, details);
                return posterUrl;
            } catch (error) {
                console.warn('[KinopoiskPersonHtmlService] Movie poster page failed:', {
                    kinopoiskId: numericId,
                    message: error.message
                });
                if (options.reportFailure) throw error;
                return null;
            }
        })().finally(() => this.moviePosterInFlight.delete(numericId));

        this.moviePosterInFlight.set(numericId, request);
        return request;
    }

    /**
     * Resolve multiple native Kinopoisk movie posters with bounded concurrency.
     * @param {Array<number|string>} kinopoiskIds
     * @param {Object} [options]
     * @returns {Promise<Map<number, string|null>>}
     */
    async getMoviePostersByIds(kinopoiskIds, options = {}) {
        const ids = [...new Set((Array.isArray(kinopoiskIds) ? kinopoiskIds : [])
            .map(value => Number(value))
            .filter(value => Number.isSafeInteger(value) && value > 0))];
        const result = new Map();
        if (ids.length === 0) return result;

        // One storage read for the batch, including negative cached results.
        const posterCache = new Map();
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            const keys = ids.map(id => this.MOVIE_POSTER_CACHE_PREFIX + id);
            try {
                const entries = await chrome.storage.local.get(keys);
                for (const id of ids) {
                    const entry = entries[this.MOVIE_POSTER_CACHE_PREFIX + id];
                    posterCache.set(id, entry && entry.posterVersion === this.MOVIE_POSTER_VERSION
                        && Date.now() - entry.timestamp < this.MOVIE_POSTER_CACHE_TTL
                        ? { hit: true, posterUrl: this._normalizeArtworkUrl(entry.posterUrl), details: this._readCachedMovieDetails(entry) }
                        : { hit: false });
                }
            } catch { /* Per-ID reads remain available if storage failed. */ }
        }
        // A cached poster shows at once. With `withDetails`, a poster cached before the
        // year and type were kept is read again, after the films with no poster yet.
        const queue = [];
        const refresh = [];
        for (const id of ids) {
            const cached = posterCache.get(id);
            if (!cached?.hit) {
                queue.push(id);
                continue;
            }
            this.moviePosterCache.set(id, cached.posterUrl);
            if (cached.details) this.movieDetailsCache.set(id, cached.details);
            result.set(id, cached.posterUrl);
            options.onPoster?.(id, cached.posterUrl, cached.details || null);
            if (options.withDetails && !cached.details) refresh.push(id);
        }
        queue.push(...refresh);
        let nextIndex = 0;
        let failed = false;
        const workerCount = Math.min(2, queue.length);
        const worker = async () => {
            while (nextIndex < queue.length && !options.signal?.aborted) {
                const id = queue[nextIndex++];
                let poster;
                try {
                    poster = await this.getMoviePosterById(id, { ...options, posterCache });
                } catch {
                    failed = true;
                    // A page without a poster can still give the film's year and type.
                    if (this.movieDetailsCache.get(id)) options.onPoster?.(id, null, this.movieDetailsCache.get(id));
                    continue;
                }
                if (options.signal?.aborted) throw options.signal.reason;
                result.set(id, poster);
                options.onPoster?.(id, poster, this.movieDetailsCache.get(id) || null);
            }
        };

        await Promise.all(Array.from({ length: workerCount }, () => worker()));
        if (options.signal?.aborted) throw options.signal.reason;
        if (failed) throw new Error('Some Kinopoisk poster requests failed');
        return result;
    }

    /**
     * Find a movie ID through Kinopoisk's HTML search page.
     * This is a bounded HTML fallback for credits absent from the person's
     * initial SSR slice; it never calls the Kinopoisk API.
     * @param {string|string[]} titles
     * @param {number|string|null} year
     * @param {Object} [options] - Optional diagnostics sourceName
     * @returns {Promise<{kinopoiskId:number,name:string,year:number|null}|null>}
     */
    /**
     * [KPCardTrace] diagnostics run per card and per search, so they are
     * opt-in: localStorage 'movielist:debug-ratings' = '1'. Errors always log.
     * @param {string} event
     * @param {Object} [details]
     */
    /**
     * Several results share the requested name and year: when the caller knows what
     * the title is (options.identityFacts, an async TMDB lookup), the full search page,
     * which shows countries and running time, settles which one it is. The quick
     * GraphQL search has neither, so this costs one page load, only in this case.
     * @returns {Promise<Object|null>}
     */
    async _pickSameNameResult(results, candidateTitles, year, searchTitle, options = {}) {
        if (typeof options.identityFacts !== 'function') return null;
        const matches = this._matchingMovieSearchResults(results, candidateTitles, year, options);
        if (matches.length < 2) return null;
        let facts;
        try {
            facts = await options.identityFacts();
        } catch (error) {
            this._kpTrace('search:identity-facts-error', { searchTitle, message: error?.message || String(error) });
            return null;
        }
        if (!facts || (!(facts.countries || []).length && !(Number(facts.runtime) > 0))) return null;

        let detailed = matches;
        if (!matches.some(movie => Array.isArray(movie.countries) || Number(movie.runtimeMinutes) > 0)) {
            try {
                const response = await this.kinopoiskService.scrapeSearchResultsOffscreen(searchTitle, {
                    limit: 20,
                    timeoutMs: 10000,
                    mediaType: options.mediaType || null,
                    skipGraphql: true,
                    requestKey: `kp-search-detailed:${this._normalizeMovieTitle(searchTitle)}`,
                    priority: options.priority || 'visible-identity',
                    sessionId: options.sessionId || null,
                    returnDiagnostics: true
                });
                const items = Array.isArray(response) ? response : response?.items;
                detailed = this._matchingMovieSearchResults(items, candidateTitles, year, options);
            } catch (error) {
                this._kpTrace('search:detailed-error', { searchTitle, message: error?.message || String(error) });
                return null;
            }
        }
        const picked = this.pickByIdentityFacts(detailed, facts);
        this._kpTrace('search:same-name-pick', {
            searchTitle,
            candidates: detailed.map(movie => ({ id: movie.id, year: movie.year, countries: movie.countries, runtime: movie.runtimeMinutes })),
            facts,
            pickedId: Number(picked?.id) || null
        });
        return picked;
    }

    /**
     * Every film or series the search page shows for a title, with what it tells
     * about each (poster, countries, director, running time), for a person to choose
     * from when the search could not decide alone.
     * @returns {Promise<Array<Object>|null>} null when the search did not finish
     */
    async searchMovieCandidates(title, options = {}) {
        const query = String(title || '').trim();
        if (!query || typeof this.kinopoiskService?.scrapeSearchResultsOffscreen !== 'function') return null;
        const response = await this.kinopoiskService.scrapeSearchResultsOffscreen(query, {
            limit: 20,
            timeoutMs: 10000,
            skipGraphql: true,
            // A person reads these: the page waits until the ratings are drawn.
            requireRating: true,
            requestKey: `kp-search-detailed:${this._normalizeMovieTitle(query)}|rating`,
            priority: 'visible-identity',
            returnDiagnostics: true
        });
        const items = Array.isArray(response) ? response : response?.items;
        if (!Array.isArray(items)) return null;
        return items.filter(item => Number(item?.id) > 0 && (item.type === 'film' || item.type === 'series'));
    }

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

    async findMovieByTitle(titles, year = null, options = {}) {
        const firstTitle = (Array.isArray(titles) ? titles : [titles])
            .find(title => typeof title === 'string' && title.trim());
        if (!firstTitle) return this._findMovieByTitle(titles, year, options);
        // Scheduler requests need one background consumer per card. The
        // background queue owns physical deduplication and cancellation
        // accounting, so do not collapse these callers in this service map.
        if (options.requestKey) {
            const result = await this._findMovieByTitle(titles, year, options);
            return result?.failed && !options.reportFailure ? null : result;
        }
        const inFlightKey = `${this._normalizeMovieTitle(firstTitle)}|${Number(year) || ''}|${options.mediaType || ''}|${options.allowYearTolerance ? 'tolerant' : 'strict'}|${Number(options.maxYearDelta) || ''}|${options.requireRating ? 'rating' : 'identity'}${options.factsKey ? `|${options.factsKey}` : ''}`;
        if (this.movieSearchInFlight.has(inFlightKey)) {
            this._kpTrace('search:in-flight-hit', { inFlightKey });
            return this.movieSearchInFlight.get(inFlightKey);
        }
        const promise = this._findMovieByTitle(titles, year, { ...options, reportFailure: true })
            .finally(() => this.movieSearchInFlight.delete(inFlightKey));
        this.movieSearchInFlight.set(inFlightKey, promise);
        const result = await promise;
        return result?.failed && !options.reportFailure ? null : result;
    }

    async _findMovieByTitle(titles, year = null, options = {}) {
        const startedAt = Date.now();
        const candidateTitles = (Array.isArray(titles) ? titles : [titles])
            .filter(title => typeof title === 'string' && title.trim())
            .map(title => title.trim())
            .filter((title, index, values) => values.indexOf(title) === index);
        if (candidateTitles.length === 0) return null;

        const sourceName = options.sourceName || 'KinopoiskPersonHtmlService.movieSearch';
        // A technical failure (timeout, blocked page, network) is not "this
        // title is not on Kinopoisk": it is not cached for the session, and
        // callers that pass `reportFailure` get { failed, reason } to retry
        // sooner instead of storing a negative mapping.
        const technicalFailure = reason => {
            this._kpTrace('search:failed', { searchTitle: candidateTitles[0], reason });
            return options.reportFailure ? { failed: true, reason } : null;
        };
        if (this.movieSearchBlocked) return technicalFailure('SSO_BLOCKED');

        const searchTitle = candidateTitles[0];
        // Every title counts: two films can share the name that is searched for.
        // A caller that can tell same-name titles apart (factsKey: its TMDB identity)
        // may get a different answer than one that cannot.
        const cacheKey = `${candidateTitles.map(title => this._normalizeMovieTitle(title)).join('/')}|${Number(year) || ''}|${options.mediaType || ''}|${options.allowYearTolerance ? 'tolerant' : 'strict'}|${Number(options.maxYearDelta) || ''}|${options.requireRating ? 'rating' : 'identity'}${options.factsKey ? `|${options.factsKey}` : ''}`;
        this._kpTrace('search:start', {
            searchTitle,
            candidateTitles,
            year: Number(year) || null,
            cacheKey
        });
        if (this.movieSearchCache.has(cacheKey)) {
            const cached = this.movieSearchCache.get(cacheKey);
            this._kpTrace('search:cache-hit', {
                durationMs: Date.now() - startedAt,
                searchTitle,
                result: cached
            });
            return cached;
        }
        let offscreenFailureReason = null;

        // Prefer the existing browser-context scraper. A plain extension fetch
        // can receive an SSO shell even when the same search works in Chrome.
        if (typeof this.kinopoiskService?.scrapeSearchResultsOffscreen === 'function') {
            try {
                this._kpTrace('search:offscreen-request', {
                    searchTitle,
                    timeoutMs: 8000
                });
                globalThis.quotaTracker?.track(sourceName, 'network');
                const scrapeResponse = await this.kinopoiskService.scrapeSearchResultsOffscreen(searchTitle, {
                    limit: 10,
                    timeoutMs: 8000,
                    requireRating: options.requireRating === true,
                    mediaType: options.mediaType || null,
                    requestKey: options.requestKey
                        || `kp-search:${this._normalizeMovieTitle(searchTitle)}|${Number(year) || ''}|${options.requireRating ? 'rating' : 'identity'}`,
                    priority: options.priority || 'visible-identity',
                    sessionId: options.sessionId || null,
                    isWanted: options.isWanted,
                    returnDiagnostics: true
                });
                const results = Array.isArray(scrapeResponse)
                    ? scrapeResponse
                    : scrapeResponse?.items;
                const failureReason = Array.isArray(scrapeResponse)
                    ? null
                    : scrapeResponse?.failureReason || null;
                let firstMovie = this._selectMovieSearchResult(results, candidateTitles, year, options);
                if (!firstMovie && Array.isArray(results)) {
                    firstMovie = await this._pickSameNameResult(results, candidateTitles, year, searchTitle, options);
                }
                if (!firstMovie && results !== null) {
                    console.warn('[KinopoiskPersonHtmlService] No verified movie match in browser results:', {
                        titles: candidateTitles,
                        requestedYear: Number(year) || null,
                        allowYearTolerance: options.allowYearTolerance === true,
                        candidates: Array.isArray(results) ? results.slice(0, 10).map(movie => ({
                            id: Number(movie?.id) || null,
                            type: movie?.type || null,
                            title: movie?.title || null,
                            originalTitle: movie?.originalTitle || null,
                            year: Number(movie?.year) || null
                        })) : []
                    });
                }
                const result = firstMovie
                    ? {
                        kinopoiskId: Number(firstMovie.id),
                        name: firstMovie.title || firstMovie.originalTitle || null,
                        ...(firstMovie.originalTitle ? { originalTitle: firstMovie.originalTitle } : {}),
                        year: Number(firstMovie.year) || null,
                        mediaType: firstMovie.type === 'series' ? 'tv' : 'movie',
                        ...(Number(firstMovie.kpRating) > 0 ? { kpRating: Number(firstMovie.kpRating) } : {}),
                        ...(Number(firstMovie.kpVotes) > 0 ? { kpVotes: Number(firstMovie.kpVotes) } : {}),
                        ...(Number(firstMovie.imdbRating) > 0 ? { imdbRating: Number(firstMovie.imdbRating) } : {}),
                        ...(firstMovie.imdbId ? { imdbId: firstMovie.imdbId } : {})
                    }
                    : null;
                this._kpTrace('search:offscreen-result', {
                    durationMs: Date.now() - startedAt,
                    searchTitle,
                    resultCount: Array.isArray(results) ? results.length : null,
                    ratingCount: Array.isArray(results)
                        ? results.filter(item => Number(item?.kpRating) > 0).length
                        : 0,
                    result
                });
                const ratingFound = Number(result?.kpRating) > 0;
                // Cache only completed searches; a failed scrape (no results
                // list) must not read as "not found" for the whole session.
                if (results !== null && results !== undefined) this.movieSearchCache.set(cacheKey, result);
                if (result && (!options.requireRating || ratingFound)) return result;
                if (result && options.requireRating) {
                    this._kpTrace('search:offscreen-without-rating', {
                        durationMs: Date.now() - startedAt,
                        searchTitle,
                        kinopoiskId: result.kinopoiskId
                    });
                }
                if (results !== null && !(result && options.requireRating && !ratingFound)) return null;
                if (failureReason && !this.isHtmlFallbackAllowed(failureReason)) {
                    this._kpTrace('search:html-fallback-skipped', {
                        durationMs: Date.now() - startedAt,
                        searchTitle,
                        failureReason
                    });
                    return technicalFailure(failureReason);
                }
            } catch (error) {
                offscreenFailureReason = error?.reason || 'OFFSCREEN_MESSAGE_FAILED';
                this._kpTrace('search:offscreen-error', {
                    durationMs: Date.now() - startedAt,
                    searchTitle,
                    message: error.message
                });
                console.warn('[KinopoiskPersonHtmlService] Browser-context movie search failed:', error.message);
            }
        }

        if (offscreenFailureReason && !this.isHtmlFallbackAllowed(offscreenFailureReason)) {
            this._kpTrace('search:html-fallback-skipped', {
                durationMs: Date.now() - startedAt,
                searchTitle,
                failureReason: offscreenFailureReason
            });
            return technicalFailure(offscreenFailureReason);
        }

        try {
            this._kpTrace('search:html-request', { searchTitle });
            const html = await this._fetchHtml(
                `${this.baseUrl}/new-search/?text=${encodeURIComponent(searchTitle)}`,
                sourceName,
                options
            );
            const responseDiagnostics = {
                title: searchTitle,
                length: html.length,
                hasFilmRoute: html.includes('/film/'),
                hasSsrState: html.includes('window.Ya.__ssr_initial_data'),
                hasSsoGate: html.includes('sso.kinopoisk.ru')
            };
            console.log('[KinopoiskPersonHtmlService] Movie search response', responseDiagnostics);
            if (responseDiagnostics.hasSsoGate && !responseDiagnostics.hasFilmRoute) {
                this.movieSearchBlocked = true;
                console.warn('[KinopoiskPersonHtmlService] Movie search blocked by Kinopoisk SSO gate');
                return technicalFailure('SSO_BLOCKED');
            }
            const result = this.parseMovieSearchHtml(html, candidateTitles, year, options);
            this._kpTrace('search:html-result', {
                durationMs: Date.now() - startedAt,
                searchTitle,
                htmlLength: html.length,
                result
            });
            this.movieSearchCache.set(cacheKey, result);
            return result;
        } catch (error) {
            this._kpTrace('search:html-error', {
                durationMs: Date.now() - startedAt,
                searchTitle,
                message: error.message
            });
            console.warn('[KinopoiskPersonHtmlService] HTML movie search failed:', {
                title: searchTitle,
                message: error.message
            });
            return technicalFailure('HTML_SEARCH_FAILED');
        }
    }

    isHtmlFallbackAllowed(failureReason) {
        return [
            'SCRAPE_BLOCKED_EVEN_WITH_SESSION',
            'OFFSCREEN_INIT_FAILED',
            'OFFSCREEN_UNAVAILABLE'
        ].includes(String(failureReason || ''));
    }

    async _fetchHtml(url, sourceName, options = {}) {
        if (typeof this.fetchImpl !== 'function') {
            throw new Error('fetch is not available');
        }

        const controller = new AbortController();
        const abort = () => controller.abort(options.signal?.reason);
        if (options.signal?.aborted) abort();
        else options.signal?.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(() => controller.abort(new DOMException('Kinopoisk HTML deadline', 'TimeoutError')), this.requestTimeoutMs);
        let rejectAbort;
        const cancelled = new Promise((_, reject) => {
            rejectAbort = () => reject(controller.signal.reason);
            if (controller.signal.aborted) rejectAbort();
            else controller.signal.addEventListener('abort', rejectAbort, { once: true });
        });
        try {
            return await Promise.race([(async () => {
                if (controller.signal.aborted) throw controller.signal.reason;
                globalThis.quotaTracker?.track(sourceName, 'network');
                const response = await this.fetchImpl(url, {
                    credentials: 'include',
                    headers: { Accept: 'text/html,application/xhtml+xml' },
                    signal: controller.signal
                });
                if (!response.ok) {
                    const error = new Error(`Kinopoisk HTML request failed: HTTP ${response.status}`);
                    error.status = response.status;
                    throw error;
                }
                return await response.text();
            })(), cancelled]);
        } finally {
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', abort);
            controller.signal.removeEventListener('abort', rejectAbort);
        }
    }

    /**
     * Parse a public Kinopoisk movie page for its poster URL. The film's own posters in
     * the Apollo state decide: a film without one has `vertical: null` there, while
     * `img.film-poster` then shows the site's shared «no poster» picture. The image tag
     * is read when the state does not name the film's posters.
     * @param {string} html
     * @param {number|string|null} kinopoiskId
     * @returns {string|null}
     */
    parseMoviePosterHtml(html, kinopoiskId = null) {
        if (typeof html !== 'string' || html.length === 0) return null;

        const apolloState = this._extractSsrState(html)?.apolloState || {};
        const stateKeys = this._movieStateKeys(apolloState, kinopoiskId);
        for (const key of stateKeys) {
            const posters = apolloState[key]?.gallery?.posters;
            if (!posters || !('vertical' in posters)) continue;
            return this._readPosterUrl(posters.vertical);
        }

        // The movie page exposes the actual vertical poster as a dedicated
        // `img.film-poster`. It must win over social metadata: `og:image` can
        // point to a trailer thumbnail or a Kinopoisk/Yandex promo graphic.
        const imageTags = html.match(/<img\b[^>]*>/gi) || [];
        for (const tag of imageTags) {
            const className = this._readHtmlAttribute(tag, 'class');
            if (!/\bfilm-poster\b/i.test(className)) continue;

            const posterUrl = this._normalizeArtworkUrl(
                this._readHtmlAttribute(tag, 'src')
                || this._readHtmlAttribute(tag, 'data-src')
                || this._readHtmlAttribute(tag, 'data-original')
            );
            if (posterUrl) return posterUrl;
        }

        for (const key of stateKeys) {
            const movie = apolloState[key];
            const posterUrl = this._readPosterUrl(movie?.poster)
                || this._readPosterUrl(movie?.cover);
            if (posterUrl) return posterUrl;
        }

        return null;
    }

    /**
     * The film's year and whether it is a series, from a public Kinopoisk film page:
     * its SSR state first, then the page title («Настоящий детектив (сериал, 2014 – ...)»).
     * @param {string} html
     * @param {number|string|null} kinopoiskId
     * @returns {{year: number|null, mediaType: 'movie'|'tv'|null}}
     */
    parseMovieDetailsHtml(html, kinopoiskId = null) {
        const details = { year: null, mediaType: null };
        if (typeof html !== 'string' || html.length === 0) return details;

        const apolloState = this._extractSsrState(html)?.apolloState || {};
        for (const key of this._movieStateKeys(apolloState, kinopoiskId)) {
            const movie = apolloState[key];
            if (!movie) continue;
            const typename = movie.__typename || key.split(':')[0];
            details.mediaType = KinopoiskPersonHtmlService.SERIES_TYPENAMES.has(typename) ? 'tv' : 'movie';
            details.year = this._readMovieYear(movie);
            break;
        }

        const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '';
        const parenthetical = title.match(/\(([^()]*\b(?:18|19|20|21)\d{2}\b[^()]*)\)/)?.[1] || '';
        if (!details.year) {
            const year = Number(parenthetical.match(/\b((?:18|19|20|21)\d{2})\b/)?.[1]);
            details.year = Number.isInteger(year) ? year : null;
        }
        if (!details.mediaType && parenthetical) {
            details.mediaType = /сериал|series|тв-шоу|tv show/i.test(parenthetical) ? 'tv' : 'movie';
        }
        return details;
    }

    /**
     * Apollo keys of the film itself on its page, in the order they are tried.
     * @private
     */
    _movieStateKeys(apolloState, kinopoiskId) {
        const numericId = Number(kinopoiskId);
        const typenames = ['Film', ...KinopoiskPersonHtmlService.SERIES_TYPENAMES];
        return Number.isSafeInteger(numericId) && numericId > 0
            ? typenames.map(typename => `${typename}:${numericId}`)
            : Object.keys(apolloState).filter(key => new RegExp(`^(${typenames.join('|')}):\\d+$`).test(key));
    }

    /**
     * Year and type kept with a cached poster, when the entry has them.
     * @private
     */
    _readCachedMovieDetails(entry) {
        if (!entry || entry.detailsVersion !== this.MOVIE_DETAILS_VERSION) return null;
        const year = Number(entry.year);
        return {
            year: Number.isInteger(year) && year > 0 ? year : null,
            mediaType: entry.mediaType === 'tv' || entry.mediaType === 'movie' ? entry.mediaType : null
        };
    }

    _readHtmlAttribute(tag, attributeName) {
        const escapedName = attributeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const match = tag.match(new RegExp(`\\b${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
        return match ? (match[1] || match[2] || match[3] || '').trim() : '';
    }

    _normalizeArtworkUrl(value) {
        if (typeof value !== 'string' || value.trim().length === 0) return null;
        const decoded = value.trim()
            .replace(/&amp;/gi, '&')
            .replace(/&quot;/gi, '"')
            .replace(/&#x2F;/gi, '/');
        const normalized = decoded.startsWith('//') ? `https:${decoded}` : decoded;
        try {
            const url = new URL(normalized);
            return url.protocol === 'http:' || url.protocol === 'https:' ? normalized : null;
        } catch {
            return null;
        }
    }

    async _readMoviePosterCache(kinopoiskId) {
        const storageKey = `${this.MOVIE_POSTER_CACHE_PREFIX}${kinopoiskId}`;
        if (typeof chrome === 'undefined' || !chrome.storage?.local) {
            return { hit: false, posterUrl: null };
        }

        try {
            const result = await chrome.storage.local.get(storageKey);
            const entry = result[storageKey];
            if (!entry || typeof entry !== 'object' || typeof entry.timestamp !== 'number'
                || entry.posterVersion !== this.MOVIE_POSTER_VERSION) {
                return { hit: false, posterUrl: null };
            }
            if (Date.now() - entry.timestamp > this.MOVIE_POSTER_CACHE_TTL) {
                await chrome.storage.local.remove(storageKey);
                return { hit: false, posterUrl: null };
            }
            return {
                hit: true,
                posterUrl: this._normalizeArtworkUrl(entry.posterUrl),
                details: this._readCachedMovieDetails(entry)
            };
        } catch (error) {
            console.warn('[KinopoiskPersonHtmlService] Movie poster cache read failed:', error.message);
            return { hit: false, posterUrl: null };
        }
    }

    async _writeMoviePosterCache(kinopoiskId, posterUrl, details = null) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
        const storageKey = `${this.MOVIE_POSTER_CACHE_PREFIX}${kinopoiskId}`;
        try {
            await chrome.storage.local.set({
                [storageKey]: {
                    posterUrl: posterUrl || null,
                    posterVersion: this.MOVIE_POSTER_VERSION,
                    ...(details ? {
                        year: details.year || null,
                        mediaType: details.mediaType || null,
                        detailsVersion: this.MOVIE_DETAILS_VERSION
                    } : {}),
                    timestamp: Date.now()
                }
            });
            const updateIndex = async () => {
                try {
                    const stored = await chrome.storage.local.get(this.MOVIE_POSTER_CACHE_INDEX_KEY);
                    const list = Array.isArray(stored?.[this.MOVIE_POSTER_CACHE_INDEX_KEY]) ? stored[this.MOVIE_POSTER_CACHE_INDEX_KEY] : [];
                    const next = list.filter(k => k !== storageKey);
                    next.push(storageKey);
                    const evicted = next.length > this.MOVIE_POSTER_CACHE_MAX_ENTRIES
                        ? next.splice(0, next.length - this.MOVIE_POSTER_CACHE_MAX_ENTRIES)
                        : [];
                    await chrome.storage.local.set({ [this.MOVIE_POSTER_CACHE_INDEX_KEY]: next });
                    if (evicted.length) await chrome.storage.local.remove(evicted);
                } catch {
                    // Best-effort LRU pruning
                }
            };
            const nextOp = this._posterIndexQueue.then(updateIndex, updateIndex);
            this._posterIndexQueue = nextOp.catch(() => {});
        } catch (error) {
            console.warn('[KinopoiskPersonHtmlService] Movie poster cache write failed:', error.message);
        }
    }

    parsePersonSearchHtml(html, candidateNames = []) {
        if (typeof html !== 'string' || html.length === 0) return null;

        const normalizedHtml = html.replace(/\\\//g, '/');
        const wanted = candidateNames
            .map(name => this._normalizeText(name))
            .filter(Boolean);
        const people = [];
        const linkPattern = /href=["'](?:https?:\/\/[^"']+)?\/name\/(\d+)\/?(?:["'#?])/gi;
        let match;

        while ((match = linkPattern.exec(normalizedHtml))) {
            const linkStart = normalizedHtml.lastIndexOf('<a', match.index);
            const linkEnd = normalizedHtml.indexOf('</a>', match.index);
            const person = {
                id: Number(match[1]),
                name: this._normalizeText(linkStart >= 0 && linkEnd > match.index
                    ? this._stripHtml(normalizedHtml.slice(linkStart, linkEnd))
                    : '')
            };
            if (person.id > 0 && !people.some(item => item.id === person.id)) {
                people.push(person);
            }
        }

        // Some search responses expose the route only inside serialized SSR
        // state and do not render an anchor in the response body.
        if (people.length === 0) {
            const looseRoutePattern = /(?:https?:\/\/[^\s"']+)?\/name\/(\d+)\/(?![a-z])/gi;
            while ((match = looseRoutePattern.exec(normalizedHtml))) {
                const id = Number(match[1]);
                if (id > 0 && !people.some(item => item.id === id)) {
                    people.push({ id, name: '' });
                }
            }
        }

        if (people.length === 0) {
            const state = this._extractSsrState(normalizedHtml);
            const apolloState = state?.apolloState || {};
            for (const [key, person] of Object.entries(apolloState)) {
                if (!key.startsWith('Person:') || !person || typeof person !== 'object') continue;
                const id = Number(person.id || key.slice('Person:'.length));
                if (!Number.isSafeInteger(id) || id <= 0) continue;
                people.push({
                    id,
                    name: this._normalizeText(`${person.name || ''} ${person.originalName || ''}`)
                });
            }
        }

        const exact = people.find(person => wanted.some(name => person.name === name));
        const contained = people.find(person => wanted
            .slice()
            .sort((left, right) => right.length - left.length)
            .some(name => person.name.includes(name)));
        return (exact || contained || people[0])?.id || null;
    }

    /**
     * Parse movie links from a Kinopoisk new-search HTML response.
     * @param {string} html
     * @param {string[]} candidateTitles
     * @param {number|string|null} year
     * @param {Object} [options]
     * @returns {{kinopoiskId:number,name:string,year:number|null}|null}
     */
    parseMovieSearchHtml(html, candidateTitles = [], year = null, options = {}) {
        if (typeof html !== 'string' || html.length === 0) return null;

        const normalizedHtml = html.replace(/\\\//g, '/');
        const wanted = candidateTitles
            .map(title => this._normalizeMovieTitle(title))
            .filter(Boolean);
        if (wanted.length === 0) return null;

        const candidates = [];
        const linkPattern = /href=["'](?:https?:\/\/(?:www\.)?kinopoisk\.ru)?\/(film|series)\/(\d+)(?:\/[^"']*)?["']/gi;
        let match;

        while ((match = linkPattern.exec(normalizedHtml))) {
            const linkStart = normalizedHtml.lastIndexOf('<a', match.index);
            const linkEnd = normalizedHtml.indexOf('</a>', match.index);
            const anchorHtml = linkStart >= 0 && linkEnd > match.index
                ? normalizedHtml.slice(linkStart, linkEnd)
                : '';
            const secondaryAnchorTitle = this._extractSecondaryMovieTitle(anchorHtml);
            const primaryAnchorHtml = secondaryAnchorTitle
                ? anchorHtml.replace(/<span\b(?=[^>]*class=["'][^"']*secondaryTitle__[^"']*["'])[^>]*>[\s\S]*?<\/span>/i, ' ')
                : anchorHtml;
            const anchorText = this._normalizeMovieTitle(this._stripHtml(primaryAnchorHtml));
            const contextStart = Math.max(0, linkStart >= 0 ? linkStart : match.index - 300);
            const contextEnd = Math.min(normalizedHtml.length, (linkEnd >= 0 ? linkEnd : match.index) + 300);
            const context = normalizedHtml.slice(contextStart, contextEnd);
            const itemMarker = 'data-test-id="movie-list-item"';
            const itemMarkerIndex = normalizedHtml.lastIndexOf(itemMarker, match.index);
            const itemStart = itemMarkerIndex >= 0
                ? normalizedHtml.lastIndexOf('<div', itemMarkerIndex)
                : -1;
            const nextItemMarker = normalizedHtml.indexOf(itemMarker, match.index + 1);
            const itemHtml = itemStart >= 0
                ? normalizedHtml.slice(itemStart, nextItemMarker >= 0 ? nextItemMarker : normalizedHtml.length)
                : context;
            const years = [...itemHtml.matchAll(/\b((?:18|19|20)\d{2})\b/g)].map(item => Number(item[1]));
            const candidateYear = years.find(value => value === Number(year))
                || (options.allowYearTolerance === true
                    ? years.find(value => Math.abs(value - Number(year)) <= (Number(options.maxYearDelta) || 1))
                    : null)
                || (years.length === 1 ? years[0] : null);
            const mediaType = match[1] === 'series' ? 'tv' : 'movie';
            const wantedKind = this._normalizeSearchMediaType(options.mediaType);
            const anchorTitles = [anchorText, this._normalizeMovieTitle(secondaryAnchorTitle)]
                .filter(Boolean);
            if (!candidateYear || !anchorTitles.some(title => wanted.includes(title))) continue;
            if (wantedKind && mediaType !== wantedKind) continue;
            if (Number(year) && Math.abs(candidateYear - Number(year)) > (options.allowYearTolerance === true
                ? (Number(options.maxYearDelta) || 1) : 0)) continue;
            candidates.push({
                kinopoiskId: Number(match[2]),
                name: this._stripHtml(primaryAnchorHtml).replace(/\s+/g, ' ').trim(),
                originalTitle: secondaryAnchorTitle
                    || this._extractSecondaryMovieTitle(itemHtml),
                year: candidateYear,
                mediaType,
                ...this._extractMovieSearchRatingMetadata(itemHtml)
            });
        }

        const distinctCandidates = [...new Map(candidates.map(candidate => [candidate.kinopoiskId, candidate])).values()];
        if (distinctCandidates.length !== 1 || distinctCandidates[0].kinopoiskId <= 0) return null;
        const best = distinctCandidates[0];

        return {
            kinopoiskId: best.kinopoiskId,
            name: best.name,
            ...(best.originalTitle ? { originalTitle: best.originalTitle } : {}),
            year: best.year,
            mediaType: best.mediaType,
            ...(Number(best.kpRating) > 0 ? { kpRating: best.kpRating } : {}),
            ...(Number(best.kpVotes) > 0 ? { kpVotes: best.kpVotes } : {}),
            ...(Number(best.imdbRating) > 0 ? { imdbRating: best.imdbRating } : {}),
            ...(best.imdbId ? { imdbId: best.imdbId } : {})
        };
    }

    _extractMovieSearchRatingMetadata(html) {
        const text = this._stripHtml(html);
        const ratingMatch = text.match(/Рейтинг\s+Кинопоиска\s*([0-9]+(?:[.,][0-9]+)?)/i)
            || String(html || '').match(/class=["'][^"']*kinopoiskValue(?:Positive|Neutral|Negative)[^"']*["'][^>]*>\s*([0-9]+(?:[.,][0-9]+)?)/i);
        const votesMatch = String(html || '').match(/class=["'][^"']*kinopoiskCount[^"']*["'][^>]*>\s*([\d\s\u00A0]+)/i)
            || text.match(/([\d\s\u00A0]+)\s*оцен/i);
        const kpRating = ratingMatch ? Number.parseFloat(ratingMatch[1].replace(',', '.')) : 0;
        const kpVotes = votesMatch ? Number.parseInt(votesMatch[1].replace(/\D/g, ''), 10) : 0;

        return {
            ...(Number.isFinite(kpRating) && kpRating > 0 ? { kpRating } : {}),
            ...(Number.isInteger(kpVotes) && kpVotes > 0 ? { kpVotes } : {})
        };
    }

    _extractSecondaryMovieTitle(html) {
        if (!html) return '';

        // Kinopoisk renders the English/original movie title in a span whose
        // generated class contains `secondaryTitle__`. Keep this selector
        // narrower than `secondaryTitle` so we do not capture the surrounding
        // `secondaryTitleSlot` container.
        const match = String(html).match(
            /<[^>]*class=["'][^"']*secondaryTitle__[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i
        );
        return match
            ? this._stripHtml(match[1]).replace(/\s+/g, ' ').trim()
            : '';
    }

    _selectMovieSearchResult(results, candidateTitles, year, options = {}) {
        const distinctMatches = this._matchingMovieSearchResults(results, candidateTitles, year, options);
        if (distinctMatches.length <= 1) return distinctMatches[0] || null;
        // Several titles share a name. Both names matching are independent evidence;
        // with no single title like that nothing is guessed, however close the year.
        const wanted = candidateTitles.map(title => this._normalizeMovieTitle(title)).filter(Boolean);
        const bothNames = distinctMatches.filter(movie => {
            const title = this._normalizeMovieTitle(movie.title);
            const original = this._normalizeMovieTitle(movie.originalTitle);
            return title && original && title !== original && wanted.includes(title) && wanted.includes(original);
        });
        return bothNames.length === 1 ? bothNames[0] : null;
    }

    /**
     * Picks one of several same-name search results by what the requested title is
     * known to be (TMDB's countries and running time). A result is kept only when at
     * least one fact agrees and none disagrees, and only a single kept result wins:
     * «Надежда» (Korea, 156 min) against «Надежда» (Turkey, 114 min).
     * @param {Array<Object>} matches - results that already match the title and year
     * @param {{countries?: string[], runtime?: number}|null} facts - ISO country codes, minutes
     * @returns {Object|null}
     */
    pickByIdentityFacts(matches, facts) {
        if (!Array.isArray(matches) || matches.length === 0 || !facts) return null;
        const wantedCountries = new Set((facts.countries || [])
            .flatMap(code => KinopoiskPersonHtmlService.countryNames(code)));
        const runtime = Number(facts.runtime) || 0;
        const kept = matches.filter(movie => {
            let agrees = 0;
            const countries = (movie.countries || []).map(name => KinopoiskPersonHtmlService.normalizeCountry(name)).filter(Boolean);
            if (countries.length && wantedCountries.size) {
                if (!countries.some(name => wantedCountries.has(name))) return false;
                agrees += 1;
            }
            const minutes = Number(movie.runtimeMinutes) || 0;
            if (minutes > 0 && runtime > 0 && movie.type !== 'series') {
                const delta = Math.abs(minutes - runtime);
                if (delta > 15) return false;
                if (delta <= 5) agrees += 1;
            }
            return agrees > 0;
        });
        return kept.length === 1 ? kept[0] : null;
    }

    static normalizeCountry(name) {
        return String(name || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    }

    /** The names Kinopoisk may give a country (ISO 3166 code), normalized. */
    static countryNames(code) {
        const iso = String(code || '').trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(iso)) return [];
        const names = [...(KinopoiskPersonHtmlService.COUNTRY_ALIASES[iso] || [])];
        try {
            names.push(new Intl.DisplayNames(['ru'], { type: 'region' }).of(iso));
        } catch {
            // Without Intl names only the aliases are compared.
        }
        return names.map(name => KinopoiskPersonHtmlService.normalizeCountry(name)).filter(Boolean);
    }

    /** Search results that match one of the titles, the media type and the year. */
    _matchingMovieSearchResults(results, candidateTitles, year, options = {}) {
        const movies = Array.isArray(results)
            ? results.filter(item => Number(item?.id) > 0 && (item.type === 'film' || item.type === 'series'))
            : [];
        if (movies.length === 0) return [];

        const wanted = candidateTitles.map(title => this._normalizeMovieTitle(title)).filter(Boolean);
        const targetYear = Number(year) || null;
        const wantedKind = this._normalizeSearchMediaType(options.mediaType);
        const allowYearTolerance = options.allowYearTolerance === true;
        const maxYearDelta = Number(options.maxYearDelta) || 1;
        const matches = movies.filter(movie => {
            const movieTitles = [movie.title, movie.originalTitle]
                .map(title => this._normalizeMovieTitle(title))
                .filter(Boolean);
            const movieYear = Number(movie.year) || null;
            const mediaType = this._normalizeSearchMediaType(movie.type);
            if (!movieTitles.some(title => wanted.includes(title)) || !movieYear || !mediaType) return false;
            if (wantedKind && mediaType !== wantedKind) return false;
            return !targetYear || Math.abs(movieYear - targetYear) <= (allowYearTolerance ? maxYearDelta : 0);
        });
        return [...new Map(matches.map(movie => [Number(movie.id), movie])).values()];
    }

    _normalizeSearchMediaType(value) {
        const normalized = String(value || '').toLowerCase();
        if (['film', 'movie'].includes(normalized)) return 'movie';
        if (['series', 'tv', 'tv-series', 'mini-series', 'animated-series', 'anime'].includes(normalized)) return 'tv';
        return null;
    }

    parsePersonPageHtml(html, personId = null) {
        if (typeof html !== 'string' || html.length === 0) return null;

        const state = this._extractSsrState(html);
        if (!state || !state.apolloState) return null;

        const apolloState = state.apolloState;
        const numericId = Number(personId);
        const personKey = Number.isSafeInteger(numericId) && numericId > 0
            ? `Person:${numericId}`
            : Object.keys(apolloState).find(key => key.startsWith('Person:'));
        const person = personKey ? apolloState[personKey] : null;
        if (!person) return null;

        const items = this._extractFilmographyItems(person, apolloState);
        if (items.length === 0) return null;

        return {
            personId: Number(person.id) || numericId || null,
            name: person.name || null,
            originalName: person.originalName || null,
            posterUrl: this._readPosterUrl(person.poster),
            birthday: person.dateOfBirth?.date || null,
            birthplace: person.birthPlace || null,
            professions: this._extractProfessions(person),
            items
        };
    }

    _extractFilmographyItems(person, apolloState) {
        const relationEntries = Object.entries(person)
            .filter(([key, value]) => key.startsWith('filmographyRelations:') && Array.isArray(value?.items));
        const items = [];
        const seen = new Set();

        for (const [, relation] of relationEntries) {
            for (const relationItem of relation.items) {
                const movieRef = relationItem?.movie?.__ref;
                const movie = movieRef ? apolloState[movieRef] : null;
                const movieId = Number(movie?.id);
                if (!movie || !Number.isSafeInteger(movieId) || movieId <= 0 || seen.has(movieId)) continue;

                const participations = Object.entries(relationItem)
                    .filter(([key, value]) => key.startsWith('participations') && Array.isArray(value?.items))
                    .flatMap(([, value]) => value.items);
                const roles = participations
                    .map(participation => ({
                        slug: participation?.role?.slug || null,
                        title: participation?.role?.title?.russian || null,
                        character: participation?.name || null,
                        notice: participation?.notice || null
                    }))
                    .filter(role => role.slug || role.title || role.character);
                const primaryRole = roles[0] || {};
                const year = this._readMovieYear(movie);

                seen.add(movieId);
                items.push({
                    providerMediaId: movieId,
                    providerMediaType: KinopoiskPersonHtmlService.SERIES_TYPENAMES.has(movie.__typename) ? 'tv' : 'movie',
                    kinopoiskId: movieId,
                    name: movie.title?.russian || movie.title?.original || '',
                    originalName: movie.title?.original || null,
                    year,
                    releaseDate: year ? `${year}-01-01` : null,
                    posterUrl: this._readPosterUrl(movie.gallery?.posters?.vertical),
                    posterSource: this._readPosterUrl(movie.gallery?.posters?.vertical) ? 'kp' : null,
                    rating: movie.rating?.kinopoisk?.value || null,
                    role: primaryRole.character,
                    job: primaryRole.title,
                    roleSlug: primaryRole.slug,
                    category: this._mapRoleToCategory(primaryRole.slug, primaryRole.title),
                    roles
                });
            }
        }

        return items;
    }

    _extractProfessions(person) {
        const relation = person['roles({"isCareer":true})'];
        return Array.isArray(relation?.items)
            ? relation.items.map(item => item?.role?.title?.russian).filter(Boolean)
            : [];
    }

    _readMovieYear(movie) {
        const year = movie.productionYear || movie.releaseYears?.[0]?.start || movie.releaseYears?.start;
        return Number.isInteger(Number(year)) ? Number(year) : null;
    }

    _readPosterUrl(poster) {
        const url = typeof poster === 'string'
            ? poster
            : poster?.avatarsUrl || poster?.fallbackUrl || poster?.url || poster?.previewUrl || null;
        const normalized = this._normalizeArtworkUrl(url);
        // Kinopoisk keeps the image path without a size, which its CDN answers with 400.
        return normalized && /\/get-(?:kinopoisk-image|ott)\/\d+\/[\w-]+$/.test(normalized) ? `${normalized}/300x450` : normalized;
    }

    _mapRoleToCategory(slug, title) {
        const normalized = `${slug || ''} ${title || ''}`.toUpperCase();
        if (normalized.includes('ACTOR') || normalized.includes('АКТЕР')) return 'acting';
        if (normalized.includes('DIRECTOR') || normalized.includes('РЕЖИССЕР')) return 'directing';
        if (normalized.includes('WRITER') || normalized.includes('СЦЕНАРИСТ')) return 'writing';
        if (normalized.includes('PRODUCER') || normalized.includes('ПРОДЮСЕР')) return 'production';
        if (normalized.includes('COMPOSER') || normalized.includes('КОМПОЗИТОР')) return 'music';
        return 'other';
    }

    _extractSsrState(html) {
        const marker = 'window.Ya.__ssr_initial_data = ';
        const markerIndex = html.indexOf(marker);
        if (markerIndex < 0) return null;

        const jsonStart = html.indexOf('{', markerIndex + marker.length);
        if (jsonStart < 0) return null;

        const jsonText = this._extractBalancedJson(html, jsonStart);
        if (!jsonText) return null;

        try {
            return JSON.parse(jsonText);
        } catch (error) {
            console.warn('[KinopoiskPersonHtmlService] SSR state JSON parse failed:', error.message);
            return null;
        }
    }

    _extractBalancedJson(text, startIndex) {
        let depth = 0;
        let inString = false;
        let escaped = false;

        for (let index = startIndex; index < text.length; index++) {
            const char = text[index];

            if (inString) {
                if (escaped) escaped = false;
                else if (char === '\\') escaped = true;
                else if (char === '"') inString = false;
                continue;
            }

            if (char === '"') {
                inString = true;
            } else if (char === '{') {
                depth++;
            } else if (char === '}') {
                depth--;
                if (depth === 0) return text.slice(startIndex, index + 1);
            }
        }

        return null;
    }

    _normalizeText(value) {
        return String(value || '')
            .replace(/<[^>]*>/g, ' ')
            .replace(/&nbsp;/gi, ' ')
            .replace(/&amp;/gi, '&')
            .replace(/\s+/g, ' ')
            .trim()
            .toLocaleLowerCase('ru-RU');
    }

    _normalizeMovieTitle(value) {
        return String(value || '')
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLocaleLowerCase('ru-RU')
            .replace(/ё/g, 'е')
            .replace(/[^\p{L}\p{N}]+/gu, '');
    }

    _stripHtml(value) {
        return String(value || '').replace(/<[^>]*>/g, ' ');
    }
}

/** Kinopoisk's own names where they differ from the Russian names Intl gives. */
KinopoiskPersonHtmlService.COUNTRY_ALIASES = Object.freeze({
    US: ['США'],
    KR: ['Корея Южная', 'Южная Корея'],
    KP: ['Корея Северная', 'КНДР'],
    GB: ['Великобритания'],
    SU: ['СССР'],
    CZ: ['Чехия'],
    AE: ['ОАЭ'],
    HK: ['Гонконг'],
    MO: ['Макао'],
    TW: ['Тайвань'],
    IR: ['Иран'],
    VN: ['Вьетнам'],
    MK: ['Северная Македония', 'Македония'],
    MD: ['Молдова'],
    BY: ['Беларусь'],
    KG: ['Киргизия', 'Кыргызстан'],
    LA: ['Лаос'],
    SY: ['Сирия'],
    TZ: ['Танзания'],
    VE: ['Венесуэла'],
    BO: ['Боливия'],
    PS: ['Палестина'],
    CD: ['Конго (ДРК)', 'ДР Конго']
});

if (typeof module !== 'undefined' && module.exports) {
    module.exports = KinopoiskPersonHtmlService;
}
if (typeof window !== 'undefined') {
    window.KinopoiskPersonHtmlService = KinopoiskPersonHtmlService;
}
