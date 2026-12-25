/**
 * KinopoiskService - Service for interacting with Kinopoisk API
 * Handles movie search and detailed movie information retrieval
 */
class QuotaExhaustedError extends Error {
    constructor(message = 'Kinopoisk daily quota exhausted') {
        super(message);
        this.name = 'QuotaExhaustedError';
        this.code = 'DAILY_LIMIT_REACHED';
    }
}

class KinopoiskNetworkError extends Error {
    constructor(message, cause = null) {
        super(message || 'Kinopoisk network request failed');
        this.name = 'KinopoiskNetworkError';
        this.code = 'KINOPOISK_NETWORK';
        this.cause = cause;
    }
}

class KinopoiskAuthError extends Error {
    constructor(status = 401) {
        super(`Kinopoisk API authentication failed (${status})`);
        this.name = 'KinopoiskAuthError';
        this.code = 'KINOPOISK_AUTH';
        this.status = status;
    }
}

class KinopoiskAccessError extends Error {
    constructor(status, message = `Kinopoisk API access denied (${status})`) {
        super(message);
        this.name = 'KinopoiskAccessError';
        this.code = 'KINOPOISK_ACCESS_DENIED';
        this.status = status;
    }
}

class KinopoiskRateLimitError extends Error {
    constructor(retryAfterMs = null) {
        super('Kinopoisk API rate limit reached');
        this.name = 'KinopoiskRateLimitError';
        this.code = 'KINOPOISK_RATE_LIMITED';
        this.status = 429;
        this.retryAfterMs = Number.isFinite(retryAfterMs) ? retryAfterMs : null;
    }
}

class KinopoiskServerError extends Error {
    constructor(status = 500) {
        super(`Kinopoisk API server error (${status})`);
        this.name = 'KinopoiskServerError';
        this.code = 'KINOPOISK_SERVER';
        this.status = status;
    }
}

function isQuotaExhaustedError(error) {
    return error instanceof QuotaExhaustedError || error?.name === 'QuotaExhaustedError';
}

function kinopoiskTraceNow() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
}

// Per-search traces are diagnostics: localStorage 'movielist:debug-ratings' = '1'.
function isKinopoiskSearchTraceEnabled() {
    try {
        return globalThis.localStorage?.getItem('movielist:debug-ratings') === '1';
    } catch {
        return false;
    }
}

function createKinopoiskSearchTrace(traceId, query, startedAtOverride = null) {
    const startedAt = Number.isFinite(startedAtOverride)
        ? startedAtOverride
        : kinopoiskTraceNow();
    return {
        traceId: traceId || `kp-search-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        query,
        startedAt,
        mark(stage, details = {}) {
            const elapsedMs = Math.round((kinopoiskTraceNow() - startedAt) * 10) / 10;
            if (isKinopoiskSearchTraceEnabled()) console.info('[KinopoiskSearchTrace]', {
                traceId: this.traceId,
                query: this.query,
                stage,
                elapsedMs,
                ...details
            });
            return elapsedMs;
        }
    };
}

function stageDurationMs(startedAt) {
    return Math.round((kinopoiskTraceNow() - startedAt) * 10) / 10;
}

/** What `promise` gives, undefined when it is still silent after `ms`. */
function answerWithin(promise, ms) {
    let timer;
    return Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, ms); })])
        .finally(() => clearTimeout(timer));
}

/** The first of the answers that holds something, null when none does. */
function firstFound(answers) {
    return Promise.any(answers.map(async answer => await answer || Promise.reject(null))).catch(() => null);
}

/** A signal that gives up after `ms`, or as soon as the caller's own one does. */
function signalWithin(ms, signal) {
    const deadline = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

async function responseIndicatesDailyLimit(response) {
    if (!response || ![402, 403, 503].includes(Number(response.status))) return false;

    try {
        const body = typeof response.clone === 'function'
            ? await response.clone().json()
            : typeof response.json === 'function'
                ? await response.json()
                : null;
        const text = JSON.stringify(body || '').toLowerCase();
        return /daily[_ -]?limit|daily[_ -]?quota|quota[_ -]?exhausted|kp_quota_exhausted|суточн|лимит/.test(text);
    } catch {
        return false;
    }
}

const DEFAULT_KINOPOISK_PROXY_URL = 'https://us-central1-movielistdb-13208.cloudfunctions.net/kinopoiskProxy';

async function getKinopoiskIdToken() {
    if (typeof firebase !== 'undefined' && typeof firebase.auth === 'function') {
        try {
            const currentUser = firebase.auth().currentUser;
            if (currentUser?.getIdToken) {
                return await currentUser.getIdToken();
            }
        } catch (error) {
            console.warn('KinopoiskService: Firebase token lookup failed:', error?.message || error);
        }
    }

    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        const response = await chrome.runtime.sendMessage({ type: 'GET_ID_TOKEN' });
        if (response?.success && response.token) return response.token;
    }

    throw new KinopoiskAuthError(401);
}

function getKinopoiskProxyErrorCode(response) {
    if (!response || typeof response.clone !== 'function') return Promise.resolve('');

    return response.clone().json()
        .then(body => body?.error?.code || body?.code || '')
        .catch(() => '');
}

class KinopoiskService {
    /** How long the search suggestions are waited for (they need 0.2-0.7 s) before others are asked beside them. */
    static SUGGEST_HEAD_START_MS = 1500;
    /** How long Kinopoisk's search page is asked alone before the API is asked beside it. */
    static PAGE_HEAD_START_MS = 1200;
    /** How long the API may be silent before a search or a list of films counts as failed. */
    static API_WAIT_MS = 9000;
    /** What is used of a found film: by its card and bookmark, the quiz and the check of an identity. */
    static FOUND_FILM_FIELDS = ['id', 'externalId', 'name', 'alternativeName', 'enName', 'type', 'isSeries', 'year', 'premiere',
        'genres', 'countries', 'poster', 'description', 'shortDescription', 'rating', 'votes', 'ageRating', 'movieLength',
        'seriesLength', 'seasonsInfo'];

    constructor(tmdbService = null) {
        this.baseUrl = KINOPOISK_CONFIG.BASE_URL;
        this.apiKey = KINOPOISK_CONFIG.API_KEY;
        this.defaultLimit = KINOPOISK_CONFIG.DEFAULT_LIMIT;
        this.tmdbService = tmdbService || (typeof TMDBService !== 'undefined' ? new TMDBService() : null);
        this.tmdbFallbackQueueService = typeof TmdbFallbackQueueService !== 'undefined'
            ? new TmdbFallbackQueueService() : null;
    }

    /**
     * Internal fetch method that routes Kinopoisk API traffic through Firebase.
     * @param {string} url - Kinopoisk API URL
     * @param {Object} options - Fetch options
     * @returns {Promise<Response>} - Proxy response
     */
    async _fetchWithRotation(url, options = {}) {
        const quotaState = typeof globalThis !== 'undefined' ? globalThis.kinopoiskQuota : null;
        if (typeof quotaState?.isQuotaExhausted === 'function' && await quotaState.isQuotaExhausted()) {
            globalThis.quotaTracker?.track('KinopoiskService.fetchWithRotation', 'skipped');
            console.warn('[KinopoiskQuota] Request skipped by local circuit breaker',
                typeof quotaState.getQuotaStatus === 'function' ? quotaState.getQuotaStatus() : undefined);
            throw new QuotaExhaustedError();
        }

        let targetUrl;
        try {
            targetUrl = new URL(url);
            const apiOrigin = new URL(this.baseUrl).origin;
            if (targetUrl.origin !== apiOrigin || !targetUrl.pathname.startsWith('/v1.4/')) {
                throw new Error('Kinopoisk proxy rejected an invalid target URL');
            }
        } catch (error) {
            throw new KinopoiskNetworkError(error.message, error);
        }

        const proxyUrl = new URL(KINOPOISK_CONFIG.PROXY_URL || DEFAULT_KINOPOISK_PROXY_URL);
        proxyUrl.searchParams.set('path', `${targetUrl.pathname}${targetUrl.search}`);

        let response;
        try {
            const token = await getKinopoiskIdToken();
            globalThis.quotaTracker?.track('KinopoiskService.fetchWithRotation', 'network');
            response = await fetch(proxyUrl.toString(), {
                ...options,
                headers: {
                    'Accept': 'application/json',
                    ...options.headers,
                    'Authorization': `Bearer ${token}`
                }
            });
        } catch (netErr) {
            if (netErr?.name === 'AbortError') throw netErr;
            globalThis.TelemetryService?.recordApiError?.({
                provider: 'kinopoisk',
                endpoint: targetUrl.pathname,
                reason: netErr instanceof KinopoiskAuthError ? 'auth' : 'network',
                message: netErr?.message || ''
            });
            throw netErr instanceof KinopoiskAuthError
                ? netErr
                : new KinopoiskNetworkError(netErr.message, netErr);
        }

        const proxyErrorCode = await getKinopoiskProxyErrorCode(response);
        if (response.status === 401 || proxyErrorCode === 'AUTH_REQUIRED') {
            globalThis.TelemetryService?.recordApiError?.({
                provider: 'kinopoisk',
                endpoint: targetUrl.pathname,
                httpStatus: response.status || 401,
                reason: 'auth'
            });
            throw new KinopoiskAuthError(response.status || 401);
        }

        if (response.status === 503 && (proxyErrorCode === 'KP_QUOTA_EXHAUSTED' || await responseIndicatesDailyLimit(response))) {
            if (typeof quotaState?.markQuotaExhausted === 'function') {
                await quotaState.markQuotaExhausted();
            }
            globalThis.TelemetryService?.recordApiError?.({
                provider: 'kinopoisk',
                endpoint: targetUrl.pathname,
                httpStatus: 503,
                reason: 'quota-exhausted'
            });
            throw new QuotaExhaustedError();
        }

        if (response.status === 429) {
            const retryAfter = Number.parseInt(response.headers?.get?.('Retry-After'), 10);
            const delay = Number.isFinite(retryAfter) ? retryAfter * 1000 : null;
            globalThis.TelemetryService?.recordApiError?.({
                provider: 'kinopoisk',
                endpoint: targetUrl.pathname,
                httpStatus: 429,
                reason: 'rate-limit'
            });
            throw new KinopoiskRateLimitError(delay);
        }

        if (response.status >= 500) {
            globalThis.TelemetryService?.recordApiError?.({
                provider: 'kinopoisk',
                endpoint: targetUrl.pathname,
                httpStatus: response.status,
                reason: 'http'
            });
            throw new KinopoiskServerError(response.status);
        }

        return response;
    }

    getGraphqlService() {
        if (this.graphqlService === undefined) {
            this.graphqlService = typeof KinopoiskGraphqlService === 'function' ? new KinopoiskGraphqlService() : null;
        }
        return this.graphqlService;
    }

    /**
     * GraphQL title search: [] when Kinopoisk knows no such title, null when it did not answer
     * (callers fall back).
     */
    async searchViaGraphql(query, options = {}) {
        const service = this.getGraphqlService();
        if (!service || options.skipGraphql === true) return null;
        try {
            // The suggest endpoint returns up to 50 titles per request.
            return await service.searchMovies(query, { limit: Math.min(options.limit || 10, 50) });
        } catch (error) {
            console.warn('[KinopoiskGraphql] search failed, using the hidden page:', error.message);
            return null;
        }
    }

    /** GraphQL ratings by Kinopoisk ID; null when unavailable or failed. */
    async movieRatingsViaGraphql(kinopoiskId) {
        const service = this.getGraphqlService();
        if (!service) return null;
        try {
            return await service.getMovieRatings(kinopoiskId);
        } catch (error) {
            console.warn('[KinopoiskGraphql] ratings failed, using the hidden page:', error.message);
            return null;
        }
    }

    /**
     * Scrape search results from kinopoisk.ru using real browser context (offscreen document + iframe + content script)
     * @param {string} query - Raw search query
     * @param {Object} options - { limit, timeoutMs, signal }
     * @returns {Promise<Array<{ type: string, id: number }>|null>}
     */
    async scrapeSearchResultsOffscreen(query, options = {}) {
        const cleanQuery = this.normalizeQuery(query);
        if (!cleanQuery) return [];

        // Fast path: the site's own GraphQL search suggestions answer in one JSON
        // request; the hidden search page stays the fallback.
        const graphqlItems = await this.searchViaGraphql(cleanQuery, options);
        if (graphqlItems?.length) {
            const items = graphqlItems.slice(0, options.limit || 30);
            return options.returnDiagnostics === true ? { items, failureReason: null, metrics: { source: 'graphql' } } : items;
        }
        // Whoever asked has gone meanwhile (a card that left the screen): no hidden page for them.
        if (options.isWanted?.() === false) {
            return options.returnDiagnostics === true ? { items: null, failureReason: 'REQUEST_CANCELLED', metrics: null } : null;
        }

        if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
            // Not running in Chrome extension context (e.g. unit tests or node)
            return null;
        }

        const trace = createKinopoiskSearchTrace(
            options.traceId,
            cleanQuery,
            options.traceStartedAt
        );
        const stageStartedAt = kinopoiskTraceNow();

        try {
            if (isKinopoiskSearchTraceEnabled()) console.log(`KinopoiskService: Requesting offscreen browser scraping for "${cleanQuery}"`);
            const timeoutMs = options.timeoutMs || 8000;
            trace.mark('offscreen:start', {
                timeoutMs,
                requireRating: options.requireRating === true,
                requestKey: options.requestKey || null
            });

            const response = await chrome.runtime.sendMessage({
                type: 'KINOPOISK_OFFSCREEN_SCRAPE',
                query: cleanQuery,
                timeoutMs,
                requireRating: options.requireRating === true,
                requestKey: options.requestKey || null,
                traceId: options.traceId || null,
                priority: options.priority || 'visible-identity',
                sessionId: options.sessionId || null
            });
            trace.mark('offscreen:response', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                success: response?.success === true,
                reason: response?.reason || null,
                itemCount: Array.isArray(response?.items) ? response.items.length : 0,
                providerRequestId: response?.metrics?.requestId || null
            });
            if (response?.metrics) {
                console.info('[KinopoiskRatingsMetrics] search', response.metrics);
            }

            if (response && response.success && Array.isArray(response.items) && response.items.length > 0) {
                const ratingCount = response.items.filter(item => Number(item?.kpRating) > 0).length;
                console.log(`KinopoiskService: Offscreen scraper succeeded with ${response.items.length} items`, {
                    requireRating: options.requireRating === true,
                    ratingCount
                });
                const items = response.items.slice(0, options.limit || 30);
                trace.mark('offscreen:success', {
                    stageDurationMs: stageDurationMs(stageStartedAt),
                    itemCount: items.length,
                    ratingCount
                });
                return options.returnDiagnostics === true
                    ? { items, failureReason: null, metrics: response.metrics || null }
                    : items;
            }

            if (response?.reason === 'SCRAPE_BLOCKED_EVEN_WITH_SESSION') {
                console.warn('[Scraper Diagnostic] SCRAPE_BLOCKED_EVEN_WITH_SESSION: Anti-bot / SSO challenge detected despite browser context');
            } else if (response?.reason) {
                console.warn(`[Scraper Diagnostic] Offscreen scraper failed with reason: ${response.reason}`);
            }

            trace.mark('offscreen:failed', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                reason: response?.reason || 'OFFSCREEN_UNKNOWN_FAILURE'
            });

            return options.returnDiagnostics === true
                ? {
                    items: response?.success ? [] : null,
                    failureReason: response?.reason || 'OFFSCREEN_UNKNOWN_FAILURE',
                    metrics: response?.metrics || null
                }
                : null;
        } catch (error) {
            console.warn('KinopoiskService: Offscreen scrape communication error:', error);
            trace.mark('offscreen:error', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                errorName: error?.name || 'Error',
                errorMessage: error?.message || String(error)
            });
            if (options.returnDiagnostics === true) {
                return { items: null, failureReason: 'OFFSCREEN_MESSAGE_FAILED', error: error.message };
            }
            return null;
        }
    }

    /**
     * Read KP and IMDb ratings from a Kinopoisk movie page in the existing
     * hidden browser-context scraper. This avoids IMDb's service-worker 202
     * challenge and does not open a visible tab.
     * @param {number|string} kinopoiskId
     * @param {Object} options - { timeoutMs, onPartial, graphqlRatings }
     *   onPartial(ratings) receives GraphQL's answer while the hidden page is still
     *   loading; graphqlRatings passes an answer the caller already has (null: none).
     * @returns {Promise<{kpRating:number, imdbRating:number, imdbId:string|null, imdbAnswered:boolean}|null>}
     *   imdbAnswered is false when neither source could read IMDb data.
     */
    async scrapeMoviePageRatingsOffscreen(kinopoiskId, options = {}) {
        const numericId = Number(kinopoiskId);
        if (!Number.isInteger(numericId) || numericId <= 0) return null;

        // Fast path: Kinopoisk's GraphQL returns both ratings with vote counts.
        // The hidden movie page is loaded only when Kinopoisk has no IMDb block
        // for the title yet (new releases show IMDb on the page earlier).
        const graphqlRatings = options.graphqlRatings === undefined
            ? await this.movieRatingsViaGraphql(numericId)
            : options.graphqlRatings;
        // GraphQL's answer stays valid whatever happens to the page below.
        const known = graphqlRatings ? { ...graphqlRatings, imdbId: null, source: 'graphql' } : null;
        if (known?.imdbAnswered || (known && options.kpOnly === true)) {
            return options.returnDiagnostics === true ? { ratings: known, failureReason: null, metrics: { source: 'graphql' } } : known;
        }
        if (known) {
            try {
                options.onPartial?.(known);
            } catch (error) {
                console.warn('[KinopoiskRatingsTrace] partial result handler failed:', error.message);
            }
        }

        if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
            return known;
        }

        try {
            const response = await chrome.runtime.sendMessage({
                type: 'KINOPOISK_MOVIE_RATINGS_OFFSCREEN',
                kinopoiskId: numericId,
                mediaType: options.mediaType || null,
                timeoutMs: options.timeoutMs || 8000,
                requestKey: options.requestKey || `kp-detail:${numericId}:${options.mediaType || 'movie'}`,
                priority: options.priority || 'visible-ratings',
                sessionId: options.sessionId || null
            });
            if (response?.metrics) {
                console.info('[KinopoiskRatingsMetrics] movie-page', response.metrics);
            }

            if (response?.success && response.ratings) {
                console.info('[KinopoiskRatingsTrace] movie-page-result', {
                    kinopoiskId: numericId,
                    ratings: response.ratings
                });
                const page = response.ratings;
                const ratings = {
                    ...page,
                    kpRating: Number(page.kpRating) > 0 ? page.kpRating : (known?.kpRating || 0),
                    kpVotes: Number(page.kpVotes) > 0 ? page.kpVotes : (known?.kpVotes || 0),
                    imdbRating: Number(page.imdbRating) > 0 ? page.imdbRating : (known?.imdbRating || 0),
                    imdbVotes: Number(page.imdbVotes) > 0 ? page.imdbVotes : (known?.imdbVotes || 0),
                    imdbAnswered: true,
                    source: 'page'
                };
                return options.returnDiagnostics === true
                    ? { ratings, failureReason: null, metrics: response.metrics || null }
                    : ratings;
            }

            console.info('[KinopoiskRatingsTrace] movie-page-empty', {
                kinopoiskId: numericId,
                reason: response?.reason || 'NO_RATINGS'
            });
            return options.returnDiagnostics === true
                ? { ratings: known, failureReason: response?.reason || 'OFFSCREEN_UNKNOWN_FAILURE', metrics: response?.metrics || null }
                : known;
        } catch (error) {
            console.warn('[KinopoiskRatingsTrace] movie-page-error', {
                kinopoiskId: numericId,
                message: error.message
            });
            if (options.returnDiagnostics === true) {
                return { ratings: known, failureReason: 'OFFSCREEN_MESSAGE_FAILED', error: error.message };
            }
            return known;
        }
    }

    /**
     * Films out of what the search itself says of them, without the slower API request: `isPartial`,
     * with no genres, IMDb score, countries and description.
     * @param {Array<{ type: string, id: number, title?: string, originalTitle?: string, year?: number, posterUrl?: string, kpRating?: number, kpVotes?: number }>} items
     * @returns {Array<Object>}
     */
    createScrapedSearchCandidates(items = []) {
        return items
            .map(item => {
                const id = Number(item?.id);
                if (!Number.isInteger(id) || id <= 0) return null;

                const isSeries = item.type === 'series';
                const name = item.title || item.originalTitle || `Кино #${id}`;
                return {
                    kinopoiskId: id,
                    name,
                    alternativeName: item.originalTitle || '',
                    posterUrl: item.posterUrl || '',
                    year: Number(item.year) || 0,
                    kpRating: Number(item.kpRating) || 0,
                    imdbRating: 0,
                    kpVotes: Number(item.kpVotes) || 0,
                    description: '',
                    genres: [],
                    countries: [],
                    duration: 0,
                    isSeries,
                    type: isSeries ? 'tv-series' : 'movie',
                    isPartial: true
                };
            })
            .filter(Boolean);
    }

    /**
     * The whole films of what a search found, in one API request and in the order of the items.
     * @param {Array<{ type: string, id: number, title?: string }>} items
     * @param {Object} options - Options { signal }
     * @returns {Promise<Array<Object>>} - Normalized films without those the API does not know; [] when it failed
     */
    async getMoviesByIdsBatch(items, options = {}) {
        if (!items || items.length === 0) return [];

        const ids = items.map(item => item.id).filter(Boolean);
        if (ids.length === 0) return [];

        const trace = createKinopoiskSearchTrace(options.traceId, 'batch-by-ids', options.traceStartedAt);
        const stageStartedAt = kinopoiskTraceNow();
        trace.mark('batch-by-ids:start', { requestedIdCount: ids.length });

        try {
            const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}`;
            const params = new URLSearchParams({
                limit: Math.min(ids.length, 100).toString(),
                page: '1'
            });
            KinopoiskService.FOUND_FILM_FIELDS.forEach(field => params.append('selectFields', field));
            ids.forEach(id => params.append('id', id.toString()));

            const response = await this._fetchWithRotation(`${url}?${params}`, {
                method: 'GET',
                signal: signalWithin(KinopoiskService.API_WAIT_MS, options.signal)
            });
            trace.mark('batch-by-ids:response', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                status: response.status,
                ok: response.ok
            });

            if (!response.ok) {
                console.warn(`KinopoiskService: Batch fetch by IDs failed with status ${response.status}`);
                trace.mark('batch-by-ids:failed', {
                    stageDurationMs: stageDurationMs(stageStartedAt),
                    reason: `HTTP_${response.status}`
                });
                return [];
            }

            const data = await response.json();
            const docs = data.docs || [];
            trace.mark('batch-by-ids:body-read', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                apiDocCount: docs.length
            });
            const docsById = new Map(docs.map(doc => [Number(doc.id), doc]));
            const orderedMovies = items.filter(item => docsById.has(Number(item.id))).map(item => {
                // The API has films without any title; the search has shown one.
                const movie = this.normalizeMovieData({ title: item.title, ...docsById.get(Number(item.id)) });
                if (item.type === 'series') movie.isSeries = true;
                return movie;
            });

            trace.mark('batch-by-ids:success', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                apiDocCount: docs.length,
                orderedMovieCount: orderedMovies.length,
                missingMovieCount: Math.max(0, ids.length - orderedMovies.length)
            });
            return orderedMovies;
        } catch (error) {
            if (error?.name !== 'AbortError') console.error('KinopoiskService: Error in getMoviesByIdsBatch:', error);
            trace.mark('batch-by-ids:error', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                errorName: error?.name || 'Error',
                errorMessage: error?.message || String(error)
            });
            return [];
        }
    }

    /**
     * Parse Kinopoisk's full recommendations page (/like/) in browser context.
     * This is deliberately separate from the API search path: one HTML page
     * contains ordered cards and does not consume Kinopoisk API quota.
     * @param {number|string} kinopoiskId - Source Kinopoisk ID
     * @param {Object} options - { mediaType, timeoutMs, signal, traceId, requestKey }
     * @returns {Promise<Array<Object>|null>}
     */
    async scrapeSimilarMoviesOffscreen(kinopoiskId, options = {}) {
        const numericId = Number(kinopoiskId);
        if (!Number.isInteger(numericId) || numericId <= 0) return [];

        if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
            return null;
        }

        const trace = createKinopoiskSearchTrace(
            options.traceId,
            `similar:${numericId}`,
            options.traceStartedAt
        );
        const stageStartedAt = kinopoiskTraceNow();
        const timeoutMs = options.timeoutMs || 8000;
        const queueDeadlineMs = Number(options.queueDeadlineMs) || timeoutMs;

        trace.mark('similar:offscreen:start', {
            kinopoiskId: numericId,
            mediaType: options.mediaType || null,
            timeoutMs,
            queueDeadlineMs,
            requestKey: options.requestKey || null
        });

        try {
            const response = await chrome.runtime.sendMessage({
                type: 'KINOPOISK_SIMILAR_OFFSCREEN',
                kinopoiskId: numericId,
                mediaType: options.mediaType || null,
                timeoutMs,
                queueDeadlineMs,
                requestKey: options.requestKey || null,
                traceId: options.traceId || null,
                priority: options.priority || 'below-viewport',
                sessionId: options.sessionId || null
            });

            const items = Array.isArray(response?.items) ? response.items : [];
            trace.mark('similar:offscreen:response', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                success: response?.success === true,
                reason: response?.reason || null,
                itemCount: items.length,
                providerRequestId: response?.metrics?.requestId || null,
                scraperDiagnostics: response?.diagnostics || null
            });
            if (response?.metrics) {
                console.info('[KinopoiskSimilarMetrics] scrape', response.metrics);
            }

            if (response?.success === true) {
                console.log(`KinopoiskService: Similar page scraper succeeded with ${items.length} items`, {
                    kinopoiskId: numericId,
                    mediaType: options.mediaType || null,
                    apiQuotaRequests: 0
                });
                return items;
            }

            console.warn('[Scraper Diagnostic] Similar page scrape failed', {
                kinopoiskId: numericId,
                reason: response?.reason || 'OFFSCREEN_UNKNOWN_FAILURE'
            });
            return null;
        } catch (error) {
            trace.mark('similar:offscreen:error', {
                stageDurationMs: stageDurationMs(stageStartedAt),
                errorName: error?.name || 'Error',
                errorMessage: error?.message || String(error)
            });
            console.warn('KinopoiskService: Similar page scraper request failed:', error);
            return null;
        }
    }

    /**
     * Search for movies by query. The first page without filters is Kinopoisk's own search and keeps
     * its order; other pages and filters by year, genre or country are the API's.
     * @param {string} query - Search query
     * @param {number} page - Page number (default: 1)
     * @param {number} limit - Results per page (default: 20)
     * @param {Object} filters - Optional filters object {yearFrom, yearTo, genresInclude, genresExclude, countriesInclude, countriesExclude}
     *   and options: signal; skipScraper: the API only; skipGraphql; skipOffscreen: no hidden page;
     *   candidateLimit; cardsOnly: a title, year, poster and score are enough, so Kinopoisk's own
     *   answer is given as it is and costs no API request; cardsFirst: that answer at once and the
     *   whole films in `wholeFilms`, a promise ([] when they did not come)
     * @returns {Promise<Object>} - Search results. Throws when nobody answered or the API's quota is over.
     */
    async searchMovies(query, page = 1, limit = this.defaultLimit, filters = null) {
        const cleanQuery = this.normalizeQuery(query);
        const trace = createKinopoiskSearchTrace('', cleanQuery);
        const search = { query, cleanQuery, page, limit, filters, trace };
        const isDefaultSearch = page === 1 && !filters?.yearFrom && !filters?.genresInclude?.length && !filters?.countriesInclude?.length;
        trace.mark('search:start', { page, limit, isDefaultSearch, skipScraper: filters?.skipScraper === true });
        if (!isDefaultSearch || filters?.skipScraper) return this.searchByApi(search);

        const suggested = this.searchViaGraphql(cleanQuery, { limit: Math.max(limit, 30), skipGraphql: filters?.skipGraphql })
            .then(items => ({ items, found: items?.length ? { items, source: 'kinopoisk-graphql' } : null }));
        const early = await answerWithin(suggested, KinopoiskService.SUGGEST_HEAD_START_MS);
        trace.mark('graphql:end', { silent: !early, itemCount: early?.items?.length ?? null });
        let found = early?.found;
        if (!found) {
            const first = await this.searchPageAndApi(search, {
                suggested: suggested.then(answer => answer.found),
                // Suggestions that failed at once may do so all day: the page then spares the quota.
                isPageFirst: early?.items === null
            });
            if (first.answer) return first.answer;
            found = first.found;
        }
        return await this.resolveFound(found, search) || this.searchByApi(search);
    }

    /**
     * Kinopoisk's suggestions gave nothing: they failed, are still silent or know no such title. Its
     * hidden search page keeps the site's order and the API answers sooner, so both are asked, the
     * page alone for a moment when `isPageFirst`. The first to find something wins, the late
     * suggestions among them; when the API has answered, its word is enough, and when it failed,
     * the others are waited for. Without a network the page would only be waited for in vain.
     * @returns {Promise<{ found?: { items: Array<Object>, source: string }, answer?: Object }>}
     */
    async searchPageAndApi(search, { suggested, isPageFirst }) {
        const { query, limit, filters, trace } = search;
        filters?.signal?.throwIfAborted();
        const page = filters?.skipOffscreen || navigator.onLine === false ? null : this.scrapeSearchResultsOffscreen(query, {
            limit: Math.max(limit, 30),
            skipGraphql: true,
            traceId: trace.traceId,
            traceStartedAt: trace.startedAt
        }).then(items => (items?.length ? { items, source: 'kinopoisk-offscreen-scrape' } : null));
        const site = firstFound([suggested, page]).then(found => found && { found });
        const early = page && isPageFirst ? await answerWithin(site, KinopoiskService.PAGE_HEAD_START_MS) : null;
        if (early) return early;
        const api = this.searchByApi(search).then(answer => ({ answer }), error => ({ error }));
        const first = await Promise.race([api, site.then(found => found || api)]);
        if (!first.error) return first;
        const late = filters?.signal?.aborted ? null : await site;
        if (late) return late;
        throw first.error;
    }

    /** The films of what the search found, in its order; null when they must be whole and did not come. */
    async resolveFound({ items, source }, { limit, filters, trace }) {
        const answer = (docs, rest) => ({
            docs, total: docs.length, page: 1, limit, pages: Math.ceil(docs.length / limit) || 1, searchSource: source, ...rest
        });
        // Only the suggestions tell the poster of every film that has one.
        const hasCards = source === 'kinopoisk-graphql';
        if (hasCards && filters?.cardsOnly) return answer(this.createScrapedSearchCandidates(items));
        const wholeFilms = this.getMoviesByIdsBatch(items, { signal: filters?.signal, traceId: trace.traceId, traceStartedAt: trace.startedAt });
        if (hasCards && filters?.cardsFirst) return answer(this.createScrapedSearchCandidates(items), { wholeFilms });
        const docs = await wholeFilms;
        return docs.length > 0 ? answer(docs) : null;
    }

    /** The API's own search: one request of the quota, sorted by relevance here. */
    async searchByApi({ query, cleanQuery, page, limit, filters, trace }) {
        const startedAt = kinopoiskTraceNow();
        try {
            const params = new URLSearchParams({
                query: cleanQuery,
                page: String(page),
                limit: String(Math.max(limit, Number(filters?.candidateLimit) || 0))
            });
            // An open upper bound keeps announced films of the next years.
            if (filters?.yearFrom) params.append('year', `${filters.yearFrom}-${filters.yearTo || new Date().getFullYear() + 5}`);
            const response = await this._fetchWithRotation(`${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.SEARCH}?${params}`, {
                method: 'GET',
                signal: signalWithin(KinopoiskService.API_WAIT_MS, filters?.signal)
            });
            trace.mark('api:response', { stageDurationMs: stageDurationMs(startedAt), status: response.status });
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            return { ...this.normalizeSearchResults(await response.json(), query), searchSource: 'api-fallback' };
        } catch (error) {
            trace.mark('api:error', { stageDurationMs: stageDurationMs(startedAt), errorName: error?.name || 'Error' });
            if (error?.name === 'AbortError' || isQuotaExhaustedError(error)) throw error;
            console.error('Error searching movies:', error);
            throw new Error(`Failed to search movies: ${error.message}`, { cause: error });
        }
    }

    /**
     * Helper to resolve a list of TMDB candidate items to Kinopoisk normalized movie objects.
     * Matches by name/altName and release year, and attaches TMDB posters/ratings if missing on KP.
     * @param {Array<Object>} tmdbItems - Array of TMDB items
     * @param {number} limit - Target number of resolved items
     * @param {AbortSignal} [signal=null] - Optional abort signal
     * @returns {Promise<Array<Object>>} - Array of normalized movie objects with kinopoiskId
     */
    /**
    /**
     * Get featured movies for discovery hero carousel directly from Kinopoisk catalog.
     * @param {number} limit - Maximum number of movies (default: 10)
     * @param {Object} options - Optional parameters { signal, yearRange }
     * @returns {Promise<Array<Object>>} - Array of normalized movie objects with kinopoiskId
     */
    async getFeaturedMovies(limit = 10, options = {}) {
        try {
            const currentYear = new Date().getFullYear();
            const yearRange = options.yearRange || `${currentYear - 2}-${currentYear}`;
            const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}`;

            const params = new URLSearchParams({
                page: '1',
                limit: Math.max(limit + 5, 10).toString(),
                'rating.kp': '7.2-10',
                'votes.kp': '20000-10000000',
                'poster.url': '!null',
                'name': '!null',
                'year': yearRange,
                'sortField': 'votes.kp',
                'sortType': '-1'
            });

            const fullUrl = `${url}?${params}`;

            const response = await this._fetchWithRotation(fullUrl, { method: 'GET', signal: options.signal });

            if (response.ok) {
                const data = await response.json();
                const docs = Array.isArray(data.docs) ? data.docs : [];
                return docs
                    .map(doc => this.normalizeMovieData(doc))
                    .filter(item => item && item.kinopoiskId)
                    .slice(0, limit);
            }
            return [];
        } catch (error) {
            if (error?.name === 'AbortError') throw error;
            console.error('KinopoiskService: Error getting featured movies:', error);
            return [];
        }
    }

    /**
     * Get popular movies by category / type with high ratings directly from Kinopoisk catalog.
     * Handles type: 'movie' | 'tv-series' | 'cartoon' | 'anime' | 'tv-show'.
     * @param {Object} params - { type, limit, page, genres, yearRange, allTime, signal }
     * @returns {Promise<Array<Object>>} - Array of normalized movie objects
     */
    async getPopularMovies({ type = 'movie', limit = 12, page = 1, genres = null, yearRange = null, allTime = false, signal = null } = {}) {
        try {
            // Specialized handling for tv-show with anime fallback
            if (type === 'tv-show') {
                return await this._getPopularTvShowsWithFallback({ limit, page, yearRange, allTime, signal });
            }

            const currentYear = new Date().getFullYear();
            const effectiveYear = allTime ? null : (yearRange || `${currentYear - 2}-${currentYear}`);

            const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}`;
            const params = new URLSearchParams({
                page: page.toString(),
                limit: Math.max(limit + 4, 10).toString(),
                'votes.kp': '1000-10000000',
                'rating.kp': '6.8-10',
                'poster.url': '!null',
                'name': '!null',
                'sortField': 'votes.kp',
                'sortType': '-1'
            });

            if (effectiveYear) params.append('year', effectiveYear);
            if (type) params.append('type', type);
            if (genres) {
                if (Array.isArray(genres)) genres.forEach(g => params.append('genres.name', g));
                else params.append('genres.name', genres);
            }

            const fullUrl = `${url}?${params}`;

            const response = await this._fetchWithRotation(fullUrl, { method: 'GET', signal });

            if (response.ok) {
                const data = await response.json();
                const docs = Array.isArray(data.docs) ? data.docs : [];
                return docs
                    .map(doc => this.normalizeMovieData(doc))
                    .filter(item => item && item.kinopoiskId)
                    .slice(0, limit);
            }

            return [];
        } catch (error) {
            console.error(`KinopoiskService: Error getting popular movies for ${type}:`, error);
            return [];
        }
    }

    /**
     * Helper for TV shows with combined filters and anime fallback if < 6 items.
     * @param {Object} params - { limit, page, yearRange, allTime, signal }
     * @returns {Promise<Array<Object>>}
     */
    async _getPopularTvShowsWithFallback({ limit = 12, page = 1, yearRange = null, allTime = false, signal = null } = {}) {
        const currentYear = new Date().getFullYear();
        const effectiveYear = allTime ? null : (yearRange || `${currentYear - 2}-${currentYear}`);

        try {
            const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}`;
            const params = new URLSearchParams({
                page: page.toString(),
                limit: limit.toString(),
                'votes.kp': '300-10000000',
                'poster.url': '!null',
                'name': '!null',
                'sortField': 'votes.kp',
                'sortType': '-1'
            });

            if (effectiveYear) {
                params.append('year', effectiveYear);
            }

            // Combined types
            params.append('type', 'tv-series');
            params.append('type', 'tv-show');

            // Show-related genres
            const showGenres = ['ток-шоу', 'реалити-шоу', 'игра', 'документальный'];
            showGenres.forEach(g => params.append('genres.name', g));

            const fullUrl = `${url}?${params}`;

            const response = await this._fetchWithRotation(fullUrl, { method: 'GET', signal });
            if (response.ok) {
                const data = await response.json();
                const items = data.docs ? data.docs.map(movie => this.normalizeMovieData(movie)) : [];
                if (items.length >= 6) {
                    return items;
                }
                console.warn(`KinopoiskService: TV shows yielded only ${items.length} items (< 6), falling back to Anime`);
            }
        } catch (showError) {
            console.warn('KinopoiskService: Error fetching TV shows, falling back to Anime:', showError);
        }

        // Anime fallback: top anime from Kinopoisk
        try {
            const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}`;
            const params = new URLSearchParams({
                page: page.toString(),
                limit: limit.toString(),
                'type': 'anime',
                'rating.kp': '7.2-10',
                'votes.kp': '500-10000000',
                'poster.url': '!null',
                'name': '!null',
                'sortField': 'votes.kp',
                'sortType': '-1'
            });

            if (effectiveYear) {
                params.append('year', effectiveYear);
            }

            const fullUrl = `${url}?${params}`;

            const response = await this._fetchWithRotation(fullUrl, { method: 'GET', signal });
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

            const data = await response.json();
            return data.docs ? data.docs.map(movie => this.normalizeMovieData(movie)) : [];
        } catch (animeError) {
            console.error('KinopoiskService: Error fetching anime fallback:', animeError);
            return [];
        }
    }

    /**
     * What the admin «Проверка ID» needs to find a Kinopoisk film elsewhere: the raw
     * card's names, year, type, countries, length and the TMDB/IMDb IDs Kinopoisk
     * knows. One request, no TMDB enrichment and no fallback queue report.
     * @param {number|string} movieId - Kinopoisk movie ID
     * @returns {Promise<Object|null>} null when Kinopoisk has no such card
     */
    async getIdentityFacts(movieId) {
        const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}/${encodeURIComponent(movieId)}`;
        const response = await this._fetchWithRotation(url, { method: 'GET', signal: AbortSignal.timeout(12000) });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        const movie = await response.json();
        const kpId = Number(movie?.id || movie?.kinopoiskId);
        if (!Number.isSafeInteger(kpId) || kpId <= 0) return null;
        const names = (list) => (Array.isArray(list)
            ? list.map((entry) => (typeof entry === 'string' ? entry : entry?.name)).filter(Boolean).slice(0, 5)
            : []);
        const imdb = typeof movie.externalId?.imdb === 'string' ? movie.externalId.imdb.trim() : '';
        const tmdb = Number(movie.externalId?.tmdb);
        return {
            kpId,
            name: String(movie.name || ''),
            alternativeName: String(movie.alternativeName || ''),
            enName: String(movie.enName || ''),
            year: Number(movie.year) || null,
            type: String(movie.type || ''),
            isSeries: movie.isSeries === true || /series/.test(String(movie.type || '')),
            countries: names(movie.countries),
            genres: names(movie.genres),
            movieLength: Number(movie.movieLength) || null,
            seriesLength: Number(movie.seriesLength) || null,
            description: String(movie.shortDescription || movie.description || '').slice(0, 600),
            posterUrl: movie.poster?.previewUrl || movie.poster?.url || '',
            externalId: {
                imdb: /^tt\d{7,10}$/i.test(imdb) ? imdb : null,
                tmdb: Number.isSafeInteger(tmdb) && tmdb > 0 ? tmdb : null
            }
        };
    }

    /**
     * Get detailed movie information by ID
     * @param {number} movieId - Kinopoisk movie ID
     * @param {Object} fallbackContext - Existing cache and optional reliable title/year context
     * @returns {Promise<Object>} - Movie details
     */
    async getMovieById(movieId, fallbackContext = {}) {
        try {
            const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}/${movieId}`;
            
            const response = await this._fetchWithRotation(url, {
                method: 'GET',
                signal: AbortSignal.timeout(12000)
            });

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();
            let movieData = this.normalizeMovieData(data);

            if (!Utils.hasDetailedMovieInfo(movieData)) {
                // Prefer any cached KP object as the stable merge base. It can
                // contain KP-specific metadata omitted by the current response.
                const mergeBase = fallbackContext.cachedMovie || movieData;
                movieData = await this.enrichIncompleteMovieWithTmdb(mergeBase);
            }

            return movieData;
        } catch (error) {
            console.error('Error getting movie details:', error);
            if (fallbackContext.requireProviderResponse) throw error;
            const tmdbFallback = await this.getTmdbFallbackAfterKinopoiskFailure(movieId, fallbackContext);
            if (tmdbFallback) return tmdbFallback;
            throw new Error(`Failed to get movie details: ${error.message}`, { cause: error });
        }
    }

    /**
     * Enrich an incomplete Kinopoisk response only when it already carries a
     * reliable IMDb ID. TMDB failures never discard the Kinopoisk response.
     * @param {Object} kpMovie - Normalized Kinopoisk movie
     * @returns {Promise<Object>}
     */
    async enrichIncompleteMovieWithTmdb(kpMovie) {
        const imdbId = await this.getReliableImdbId(kpMovie);
        const configured = this.tmdbService?.isConfigured();
        if (!imdbId || !configured) {
            if (!imdbId) await this.tmdbFallbackQueueService?.reportMissingImdb(kpMovie);
            return kpMovie;
        }

        try {
            console.info('[TMDB fallback] merge-with-cache: incomplete Kinopoisk metadata; using findByImdbId.', {
                kinopoiskId: kpMovie.kinopoiskId,
                imdbId
            });
            const tmdbData = await this.tmdbService.findByImdbId(imdbId);
            if (!tmdbData) {
                console.info('[TMDB fallback] merge-with-cache: findByImdbId returned no movie.', { imdbId });
                return kpMovie;
            }

            const mergedMovie = TMDBService.mergeWithTmdbData(kpMovie, tmdbData);
            console.info('[TMDB fallback] merge-with-cache: Kinopoisk movie merged with TMDB fields.', {
                kinopoiskId: kpMovie.kinopoiskId,
                fields: mergedMovie.additionalDataFields || []
            });
            return mergedMovie;
        } catch (tmdbError) {
            console.warn('[TMDB fallback] merge-with-cache: could not enrich incomplete Kinopoisk metadata:', tmdbError);
            return kpMovie;
        }
    }

    async getReliableImdbId(movie) {
        const kpImdbId = movie?.externalId?.imdb?.trim();
        if (typeof TmdbFallbackQueueService !== 'undefined' &&
            TmdbFallbackQueueService.isValidImdbId(kpImdbId)) return kpImdbId;
        return this.tmdbFallbackQueueService?.getManualImdbId(movie?.kinopoiskId) || null;
    }

    /**
     * Recover from a complete Kinopoisk failure without replacing the KP ID.
     * A cached KP object always remains the merge base; title search is reserved
     * solely for a genuinely cold cache with explicit title/year context.
     * @param {number} movieId - Kinopoisk movie ID
     * @param {Object} fallbackContext - { cachedMovie, title, year }
     * @returns {Promise<Object|null>}
     */
    async getTmdbFallbackAfterKinopoiskFailure(movieId, fallbackContext = {}) {
        if (!this.tmdbService?.isConfigured()) return null;

        const cachedMovie = fallbackContext.cachedMovie;
        try {
            const imdbId = await this.getReliableImdbId(cachedMovie);
            if (cachedMovie && imdbId) {
                console.info('[TMDB fallback] merge-with-cache: Kinopoisk failed; enriching cached KP movie via findByImdbId.', {
                    kinopoiskId: movieId,
                    imdbId
                });
                const tmdbData = await this.tmdbService.findByImdbId(imdbId);
                if (!tmdbData) {
                    console.info('[TMDB fallback] merge-with-cache: findByImdbId returned no movie.', { imdbId });
                    return cachedMovie;
                }

                const mergedMovie = TMDBService.mergeWithTmdbData(cachedMovie, tmdbData);
                console.info('[TMDB fallback] merge-with-cache: cached KP movie merged with TMDB fields.', {
                    kinopoiskId: movieId,
                    fields: mergedMovie.additionalDataFields || []
                });
                return mergedMovie;
            }

            if (cachedMovie) {
                await this.tmdbFallbackQueueService?.reportMissingImdb(cachedMovie);
                console.warn('[TMDB fallback] merge-with-cache: cached KP movie has no reliable IMDb ID; TMDB skipped.', {
                    kinopoiskId: movieId
                });
                return cachedMovie;
            }

            const title = fallbackContext.title?.trim();
            const year = fallbackContext.year;
            if (title && year) {
                // This is the sole permitted title-search path: a cold cache and a
                // complete Kinopoisk failure leave no reliable IMDb ID to use.
                console.info('[TMDB fallback] cold-search-only: cold cache and Kinopoisk failure; using searchByTitleYear.', {
                    kinopoiskId: movieId,
                    title,
                    year
                });
                const tmdbData = await this.tmdbService.searchByTitleYear(title, year);
                return tmdbData ? this.createTmdbOnlyMovie(movieId, tmdbData) : null;
            }

            console.warn('[TMDB fallback] cold-search-only: no title/year context; title search skipped.', {
                kinopoiskId: movieId
            });
            return null;
        } catch (tmdbError) {
            console.warn('[TMDB fallback] TMDB recovery failed:', tmdbError);
            return null;
        }
    }

    createTmdbOnlyMovie(movieId, tmdbData, imdbId = '') {
        return Object.assign({}, tmdbData, {
            kinopoiskId: Number(movieId) || movieId,
            externalId: Object.assign({}, tmdbData.externalId, imdbId ? { imdb: imdbId } : {}),
            additionalDataSource: 'tmdb'
        });
    }

    /**
     * Get movie images/frames by ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<Array>} - Movie images
     */
    async getMovieImages(movieId, options = {}) {
        try {
            // Try the images endpoint if it exists
            // The API's default page is 10 stills; callers that show a gallery ask for more.
            const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 250) : 10;
            const url = `${this.baseUrl}/image?movieId=${movieId}&type=still&limit=${limit}`;
            
            const response = await this._fetchWithRotation(url, {
                method: 'GET',
                signal: options.signal
            });

            if (!response.ok) {
                if (options.throwOnLimit && [402, 403, 429].includes(response.status)) {
                    throw new Error(`HTTP error! status: ${response.status}`);
                }
                // Images are not critical, just return empty array on failure
                console.warn(`Failed to get images: ${response.status}`);
                return [];
            }

            const data = await response.json();
            return data.items || data.docs || [];
        } catch (error) {
            if (error?.name === 'AbortError' || error?.cause?.name === 'AbortError') throw error;
            if (options.throwOnLimit && (
                String(error?.code || '').startsWith('KINOPOISK_') ||
                /HTTP error! status: (402|403|429)/i.test(String(error?.message))
            )) throw error;
            console.error('Error getting movie images:', error);
            return [];
        }
    }



    /**
     * Normalize search results to consistent format
     * @param {Object} data - Raw API response
     * @param {string} query - Original search query
     * @returns {Object} - Normalized search results
     */
    normalizeSearchResults(data, query = '') {
        let movies = data.docs ? data.docs.map(movie => this.normalizeMovieData(movie)) : [];
        
        // Sort by relevance: exact name match first, then by popularity
        if (query) {
            movies = this.sortMoviesByRelevance(movies, query);
        }
        
        return {
            docs: movies,
            total: data.total || 0,
            page: data.page || 1,
            limit: data.limit || this.defaultLimit,
            pages: data.pages || 1
        };
    }

    /**
     * Sort movies by relevance: exact name match first, then by popularity
     * @param {Array} movies - Array of movies
     * @param {string} query - Search query
     * @returns {Array} - Sorted movies
     */
    sortMoviesByRelevance(movies, query) {
        const queryLower = query.toLowerCase().trim().replace(/ё/g, 'е');

        // Stem the query if the Snowball stemmer is available (handles Russian inflection)
        const stemmer = (typeof RussianStemmer !== 'undefined') ? RussianStemmer : null;
        const queryStem = stemmer ? stemmer.stemPhrase(queryLower) : queryLower;

        // Score a single movie against the query combining text relevance and popularity (vote count)
        const score = (movie) => {
            const name = (movie.name || '').toLowerCase().replace(/ё/g, 'е');
            const altName = (movie.alternativeName || '').toLowerCase();

            // Calculate vote count from kp or imdb
            const kpVotes = typeof movie.votes === 'object' ? (movie.votes?.kp || 0) : (movie.votes || 0);
            const imdbVotes = typeof movie.votes === 'object' ? (movie.votes?.imdb || 0) : 0;
            const maxVotes = Math.max(Number(kpVotes) || 0, Number(imdbVotes) || 0);

            // Popularity bonus on a logarithmic scale (e.g. 900,000 votes adds ~89 pts; 1,000 votes adds ~45 pts)
            const popularityBonus = maxVotes > 0 ? Math.log10(maxVotes + 1) * 15 : 0;

            let textScore = 0;

            // Tier 1: exact match on primary or alternative name
            if (name === queryLower || altName === queryLower) {
                textScore = 100;
            }
            // Tier 2: primary or alternative name starts with query followed by subtitle delimiter (:, -, space)
            // e.g. query "мстители" -> "Мстители: Война бесконечности", "Мстители: Финал"
            else if (new RegExp(`^${queryLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s:\\-–—]`).test(name) ||
                     new RegExp(`^${queryLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s:\\-–—]`).test(altName)) {
                textScore = 95;
            }
            // Tier 3: primary name starts with query
            else if (name.startsWith(queryLower)) {
                textScore = 85;
            }
            // Tier 4: alternative name starts with query
            else if (altName.startsWith(queryLower)) {
                textScore = 75;
            }
            // Tier 5: primary or alternative name contains query as a whole word
            else {
                const safeQuery = queryLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const wordBoundary = new RegExp(`(^|\\s)${safeQuery}(\\s|$)`);
                if (wordBoundary.test(name)) textScore = 65;
                else if (wordBoundary.test(altName)) textScore = 55;
                else if (name.includes(queryLower)) textScore = 40;
                else if (altName.includes(queryLower)) textScore = 30;
            }

            // Stemmer fallback scoring if no text match yet
            if (textScore === 0 && stemmer && queryStem && queryStem !== queryLower) {
                const nameStem = stemmer.stemPhrase(name);
                const altNameStem = stemmer.stemPhrase(altName);
                const safeStem = queryStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

                if (nameStem === queryStem) textScore = 90;
                else {
                    const stemWordRe = new RegExp(`(^| )${safeStem}( |$)`);
                    if (stemWordRe.test(nameStem)) textScore = 35;
                    else if (nameStem.includes(queryStem)) textScore = 20;
                    else if (altNameStem === queryStem) textScore = 80;
                    else if (stemWordRe.test(altNameStem)) textScore = 30;
                    else if (altNameStem.includes(queryStem)) textScore = 15;
                }
            }

            // Title matches (textScore > 0) get textScore + full popularityBonus (range 50..180).
            // Non-title matches (textScore === 0) get only 5% of popularityBonus (range 0..4.5),
            // guaranteeing that EVERY title match ranks ahead of any non-title match!
            if (textScore === 0) {
                return popularityBonus * 0.05;
            }

            return textScore + popularityBonus;
        };

        return movies.sort((a, b) => score(b) - score(a));
    }

    /**
     * A catalogue stub: cancelled projects, untitled plans and fan shorts that have no
     * poster, no description and no rating anyone noticed. Announced films of the next
     * years have nothing to show yet and are kept.
     */
    isEmptyRecord(movie) {
        if (!movie || movie.posterUrl || String(movie.description || '').trim()) return false;
        if (Number(movie.year) > new Date().getFullYear()) return false;
        if (Number(movie.kpRating) > 0) return false;
        const imdbVotes = Number(movie.votes?.imdb) || 0;
        return !(Number(movie.imdbRating) > 0) || (imdbVotes > 0 && imdbVotes < 100);
    }

    /**
     * Search results without catalogue stubs. A stub stays when its title is the query
     * itself and no real title has it, or when a first page holds nothing else.
     * @param {Object} options - { laterPage: true } never falls back to stubs
     */
    withoutEmptyRecords(movies, query = '', { laterPage = false } = {}) {
        if (!Array.isArray(movies)) return movies;
        const useful = movies.filter(movie => !this.isEmptyRecord(movie));
        if (laterPage || useful.length === movies.length) return useful;
        if (useful.length === 0) return movies;
        const key = value => String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        const wanted = key(query);
        const isWanted = movie => Boolean(wanted) && [movie.name, movie.alternativeName].some(title => key(title) === wanted);
        if (useful.some(isWanted)) return useful;
        return movies.filter(movie => !this.isEmptyRecord(movie) || isWanted(movie));
    }

    /**
     * Normalize movie data to consistent format
     * @param {Object} movie - Raw movie data from API
     * @returns {Object} - Normalized movie data
     */
    /**
     * Kinopoisk `videos.trailers` as page videos: YouTube links only (the page plays them in
     * its own YouTube player), in Russian, without repeats.
     * @param {Array<Object>} trailers
     * @returns {Array<Object>}
     */
    static normalizeTrailers(trailers) {
        if (!Array.isArray(trailers)) return [];
        const seen = new Set();
        return trailers.map(trailer => {
            const url = typeof trailer?.url === 'string' ? trailer.url.trim() : '';
            const match = url.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?(?:.*&)?v=|v\/)|youtu\.be\/)([\w-]{11})/i);
            if (!match || seen.has(match[1])) return null;
            seen.add(match[1]);
            return {
                provider: 'YouTube',
                key: match[1],
                name: String(trailer.name || '').trim(),
                type: 'Trailer',
                official: false,
                language: 'ru',
                source: 'kinopoisk'
            };
        }).filter(Boolean).slice(0, 10);
    }

    normalizeMovieData(movie) {
        // Process poster URL to ensure it's valid
        let posterUrl = movie.poster?.url || movie.posterUrl || '';
        if (posterUrl && !posterUrl.startsWith('http')) {
            posterUrl = '';
        } else if (posterUrl) {
            posterUrl = posterUrl.replace(
                /^https?:\/\/[a-z0-9-]+\.svc\.cdn\.yandex\.net(\/get-kinopoisk-image\/)/i,
                'https://avatars.mds.yandex.net$1'
            );
        }
        
        return {
            kinopoiskId: movie.id || movie.kinopoiskId,
            // Titles without a Russian name carry only the original one.
            name: movie.name || movie.title || movie.alternativeName || movie.enName
                || movie.names?.find?.(item => item?.name)?.name || 'Без названия',
            alternativeName: movie.alternativeName || movie.alternativeTitle || '',
            posterUrl: posterUrl,
            year: movie.year || 0,
            kpRating: movie.rating?.kp || movie.kpRating || 0,
            imdbRating: movie.rating?.imdb || movie.imdbRating || 0,
            description: movie.description || movie.shortDescription || '',
            slogan: movie.slogan || '',
            genres: movie.genres?.map(g => g.name) || movie.genre || [],
            countries: movie.countries?.map(c => c.name) || movie.country || [],
            duration: movie.movieLength || movie.duration || 0,
            isSeries: movie.isSeries === true,
            seriesLength: movie.seriesLength || 0,
            ageRating: movie.ageRating || 0,
            ratingMpaa: movie.ratingMpaa || '',
            type: movie.type || 'movie',
            // Additional rich provider metadata (Phase 1B)
            shortDescription: movie.shortDescription || '',
            backdropUrl: movie.backdrop?.url || movie.backdropUrl || '',
            logoUrl: movie.logo?.url || movie.logoUrl || (typeof movie.logo === 'string' ? movie.logo : ''),
            rating: {
                kp: movie.rating?.kp || movie.kpRating || 0,
                imdb: movie.rating?.imdb || movie.imdbRating || 0,
                tmdb: movie.rating?.tmdb || 0,
                filmCritics: movie.rating?.filmCritics || movie.ratingFilmCritics || null,
                russianFilmCritics: movie.rating?.russianFilmCritics || movie.ratingRussianFilmCritics || null,
                await: movie.rating?.await || null
            },
            votes: {
                kp: movie.votes?.kp || 0,
                imdb: movie.votes?.imdb || 0,
                tmdb: movie.votes?.tmdb || 0,
                filmCritics: movie.votes?.filmCritics || movie.votesFilmCritics || null,
                russianFilmCritics: movie.votes?.russianFilmCritics || movie.votesRussianFilmCritics || null,
                await: movie.votes?.await || null
            },
            facts: Array.isArray(movie.facts)
                ? movie.facts.filter(f => (typeof f === 'string' ? f.trim().length > 0 : (f && f.value && String(f.value).trim().length > 0)))
                : [],
            watchability: movie.watchability?.items || (Array.isArray(movie.watchability) ? movie.watchability : []),
            
            // Crew and cast (persons)
            persons: movie.persons || [],
            
            // Box office and budget
            budget: movie.budget || null,
            fees: {
                world: movie.fees?.world || null,
                usa: movie.fees?.usa || null,
                russia: movie.fees?.russia || null
            },
            
            // Audience stats
            audience: movie.audience || [],
            
            // Premieres
            premiere: {
                world: movie.premiere?.world || null,
                russia: movie.premiere?.russia || null,
                digital: movie.premiere?.digital || null
            },
            
            // Release information
            distributors: movie.distributors || null,
            
            // Sequels and Prequels
            sequelsAndPrequels: Array.isArray(movie.sequelsAndPrequels) ? movie.sequelsAndPrequels : [],
            relationsChecked: Array.isArray(movie.sequelsAndPrequels) && Array.isArray(movie.similarMovies),
            relationFieldsChecked: { sequelsAndPrequels: Array.isArray(movie.sequelsAndPrequels), similarMovies: Array.isArray(movie.similarMovies) },
            
            // Similar Movies
            similarMovies: Array.isArray(movie.similarMovies) ? movie.similarMovies : [],

            // Kinopoisk's own trailers (YouTube only), shown beside TMDB's videos
            trailers: Array.isArray(movie.trailers) ? movie.trailers : KinopoiskService.normalizeTrailers(movie.videos?.trailers),
            
            // Additional fields for caching
            lastUpdated: new Date().toISOString(),
            
            // IDs
            externalId: movie.externalId || {},
            
            // Serialize seasons info if available
            seasonsInfo: movie.seasonsInfo || []
        };
    }
    
    /**
     * Get persons by profession from movie data
     * @param {Array} persons - Array of person objects from movie
     * @param {string} profession - Profession to filter by (e.g., 'DIRECTOR', 'ACTOR', 'WRITER')
     * @param {number} limit - Max number of persons to return
     * @returns {Array} - Filtered persons
     */
    getPersonsByProfession(persons, profession, limit = null) {
        if (!persons || !Array.isArray(persons)) return [];
        
        const targetProf = profession.toString().toLowerCase();
        
        const filtered = persons.filter(person => {
            const enProf = person.enProfession ? person.enProfession.toString().toLowerCase() : '';
            // If checking localized profession, strict match might be needed, but usually we search by EN key
            // The search.js passes 'DIRECTOR' etc.
            return enProf === targetProf;
        });
        
        return limit ? filtered.slice(0, limit) : filtered;
    }
    
    /**
     * Format persons list as comma-separated names
     * @param {Array} persons - Array of person objects
     * @returns {string} - Formatted names
     */
    formatPersonNames(persons) {
        if (!persons || persons.length === 0) return '';
        
        return persons
            .map(person => person.name || person.enName || 'Unknown')
            .filter(name => name !== 'Unknown')
            .join(', ');
    }
    
    /**
     * Check if the authenticated API proxy is configured.
     * @returns {boolean} - True when a proxy endpoint is available
     */
    isConfigured() {
        return Boolean(KINOPOISK_CONFIG.PROXY_URL || DEFAULT_KINOPOISK_PROXY_URL);
    }

    /**
     * Normalize search query for better API compatibility
     * @param {string} query - Original query
     * @returns {string} - Normalized query
     */
    normalizeQuery(query) {
        if (!query) return '';
        
        // Trim whitespace
        let normalized = query.trim();
        
        // Replace multiple spaces with single space
        normalized = normalized.replace(/\s+/g, ' ');
        
        // For Cyrillic queries, try some common normalizations
        if (this.hasCyrillic(normalized)) {
            // Convert to lowercase for consistency
            normalized = normalized.toLowerCase();
            
            // Only replace ё→е (safe). Do NOT replace й→и — that breaks words
            // like 'Бойцовский' → 'Боицовскии' which destroys search accuracy.
            normalized = normalized.replace(/ё/g, 'е');
        }
        
        return normalized;
    }

    /**
     * Check if string contains Cyrillic characters
     * @param {string} str - String to check
     * @returns {boolean} - True if contains Cyrillic
     */
    hasCyrillic(str) {
        return /[а-яё]/i.test(str);
    }

    /**
     * Get a random movie based on filters
     * @param {Object} filters - Filters: { countries, genres, yearFrom, yearTo, ratingFrom, ratingTo }
     * @returns {Promise<Object>} - Random movie data
     */
    async getRandomMovie(filters = {}) {
        try {
            
            const url = `${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.RANDOM}`;
            const params = new URLSearchParams();

            // API v1.4 random endpoint parameters
            // Standard filters
            if (filters.yearFrom || filters.yearTo) {
                const start = filters.yearFrom || 1900;
                const end = filters.yearTo || new Date().getFullYear();
                params.append('year', `${start}-${end}`);
            }

            if (filters.ratingFrom || filters.ratingTo) {
                const start = filters.ratingFrom || 1;
                const end = filters.ratingTo || 10;
                params.append('rating.kp', `${start}-${end}`);
            }

            if (filters.votesFrom || filters.votesTo) {
                const start = filters.votesFrom || 0;
                const end = filters.votesTo || 10000000;
                params.append('votes.kp', `${start}-${end}`);
            }

            // Handle multiple values for countries and genres
            // include: ['USA', 'France'] -> countries.name=USA&countries.name=France
            // exclude: ['Horror'] -> genres.name=!Horror (if supported) or handled client side
            // Note: The official docs saying "list of strings". We'll try appending multiple times.
            
            if (filters.countries && filters.countries.length > 0) {
                filters.countries.forEach(country => {
                    params.append('countries.name', country);
                });
            }

            if (filters.genres && filters.genres.length > 0) {
                filters.genres.forEach(genre => {
                    params.append('genres.name', genre);
                });
            }

            // Exclude filters - API v1.4 often supports !value
            // We'll try passing negated values
            if (filters.excludeCountries && filters.excludeCountries.length > 0) {
                filters.excludeCountries.forEach(country => {
                    params.append('countries.name', `!${country}`);
                });
            }

            if (filters.excludeGenres && filters.excludeGenres.length > 0) {
                filters.excludeGenres.forEach(genre => {
                    params.append('genres.name', `!${genre}`);
                });
            }

            if (filters.types && filters.types.length > 0) {
                filters.types.forEach(type => {
                    params.append('type', type);
                });
            }

            if (filters.excludeTypes && filters.excludeTypes.length > 0) {
                filters.excludeTypes.forEach(type => {
                    params.append('type', `!${type}`);
                });
            }

            // Ensure we get non-null name and poster
            params.append('notNullFields', 'name');
            params.append('notNullFields', 'poster.url');

            const fullUrl = `${url}?${params}`;

            const response = await this._fetchWithRotation(fullUrl, {
                method: 'GET'
            });

            if (!response.ok) {
                if (response.status === 403 || response.status === 402) throw new QuotaExhaustedError();
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();
            // Random endpoint returns a single object, not docs array
            // But sometimes it might return docs if used differently. 
            // In v1.4/movie/random it returns a single movie object.
            
            
            if (!data || (!data.id && !data.kinopoiskId)) {
                return null;
            }

            return this.normalizeMovieData(data);

        } catch (error) {
            console.error('Error getting random movie:', error);
            throw error;
        }
    }

    /**
     * The card fields of up to 250 films in one request: a person's filmography comes from the API
     * without posters, years, types and votes, and a collection keeps the numbers of its films alone.
     * Failures throw, so the caller can tell them from films without a poster.
     * @param {Array<number|string>} kinopoiskIds
     * @param {Object} [options={}] - Options { signal, timeoutMs }
     * @returns {Promise<Array<{kinopoiskId: number, name: string, alternativeName: string, genres: string[], movieLength: number|null, posterUrl: string|null, year: number|null, mediaType: 'movie'|'tv'|null, ratingKp: number|null, votesKp: number|null}>>}
     */
    async getFilmCardsByIds(kinopoiskIds, options = {}) {
        const ids = [...new Set((kinopoiskIds || []).map(Number).filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 250);
        if (ids.length === 0) return [];

        const params = new URLSearchParams({ limit: String(ids.length), page: '1' });
        ['id', 'name', 'alternativeName', 'enName', 'genres', 'movieLength', 'poster', 'year', 'type', 'isSeries', 'rating', 'votes'].forEach(field => params.append('selectFields', field));
        ids.forEach(id => params.append('id', String(id)));
        const response = await this._fetchWithRotation(`${this.baseUrl}${KINOPOISK_CONFIG.ENDPOINTS.MOVIE}?${params}`, {
            method: 'GET',
            signal: signalWithin(options.timeoutMs ?? KinopoiskService.API_WAIT_MS, options.signal)
        });
        if (!response.ok) {
            const error = new Error(`Kinopoisk film cards request failed: HTTP ${response.status}`);
            error.status = response.status;
            throw error;
        }
        const data = await response.json();
        return (Array.isArray(data?.docs) ? data.docs : []).map(doc => {
            const rawPosterUrl = String(doc?.poster?.previewUrl || doc?.poster?.url || '').trim();
            const posterUrl = rawPosterUrl.replace(
                /^https?:\/\/[a-z0-9-]+\.svc\.cdn\.yandex\.net(\/get-kinopoisk-image\/)/i,
                'https://avatars.mds.yandex.net$1'
            );
            const year = Number(doc?.year);
            const rating = Number(doc?.rating?.kp);
            const votes = Number(doc?.votes?.kp);
            const isSeries = typeof doc?.isSeries === 'boolean' ? doc.isSeries : null;
            const typed = doc?.type ? /series|anime|tv-show/i.test(doc.type) : null;
            const series = isSeries ?? typed;
            return {
                kinopoiskId: Number(doc?.id),
                name: doc?.name || doc?.alternativeName || doc?.enName || '',
                alternativeName: doc?.alternativeName || doc?.enName || '',
                genres: (doc?.genres || []).map(genre => genre?.name).filter(Boolean),
                movieLength: Number(doc?.movieLength) || null,
                posterUrl: /^https?:\/\/\S+$/.test(posterUrl) && !posterUrl.endsWith('null') ? posterUrl : null,
                year: Number.isInteger(year) && year > 1850 && year < 2200 ? year : null,
                mediaType: series === null ? null : (series ? 'tv' : 'movie'),
                ratingKp: rating > 0 ? rating : null,
                votesKp: votes > 0 ? votes : null
            };
        }).filter(film => film.kinopoiskId > 0);
    }

    /**
     * Get person details from Kinopoisk API (/v1.4/person/{id}).
     * @param {number|string} personId - Kinopoisk person ID
     * @param {Object} [options={}] - Options { signal }
     * @returns {Promise<Object>} Raw Kinopoisk person response
     */
    async getPersonDetails(personId, options = {}) {
        const numId = Number(personId);
        if (!numId || isNaN(numId) || numId <= 0) {
            throw new Error(`Invalid Kinopoisk person ID: ${personId}`);
        }

        const url = `${this.baseUrl}/person/${encodeURIComponent(numId)}`;
        const controller = new AbortController();
        const abort = () => controller.abort(options.signal?.reason);
        if (options.signal?.aborted) abort();
        else options.signal?.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(() => controller.abort(new DOMException('Kinopoisk person deadline', 'TimeoutError')), options.timeoutMs ?? 9000);
        let rejectAbort;
        const cancelled = new Promise((_, reject) => {
            rejectAbort = () => reject(controller.signal.reason);
            if (controller.signal.aborted) rejectAbort();
            else controller.signal.addEventListener('abort', rejectAbort, { once: true });
        });
        try {
            return await Promise.race([(async () => {
                if (controller.signal.aborted) throw controller.signal.reason;
                const response = await this._fetchWithRotation(url, { method: 'GET', signal: controller.signal });
                if (!response.ok) {
                    const err = new Error(`Kinopoisk person request failed: HTTP ${response.status}`);
                    err.status = response.status;
                    throw err;
                }
                return await response.json();
            })(), cancelled]);
        } finally {
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', abort);
            controller.signal.removeEventListener('abort', rejectAbort);
        }
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = KinopoiskService;
    module.exports.QuotaExhaustedError = QuotaExhaustedError;
    module.exports.KinopoiskNetworkError = KinopoiskNetworkError;
    module.exports.KinopoiskAuthError = KinopoiskAuthError;
    module.exports.KinopoiskAccessError = KinopoiskAccessError;
    module.exports.KinopoiskRateLimitError = KinopoiskRateLimitError;
    module.exports.KinopoiskServerError = KinopoiskServerError;
}
if (typeof window !== 'undefined') {
    window.KinopoiskService = KinopoiskService;
}
if (typeof globalThis !== 'undefined') {
    globalThis.QuotaExhaustedError = QuotaExhaustedError;
    globalThis.isQuotaExhaustedError = isQuotaExhaustedError;
    globalThis.KinopoiskNetworkError = KinopoiskNetworkError;
    globalThis.KinopoiskAuthError = KinopoiskAuthError;
    globalThis.KinopoiskAccessError = KinopoiskAccessError;
    globalThis.KinopoiskRateLimitError = KinopoiskRateLimitError;
    globalThis.KinopoiskServerError = KinopoiskServerError;
}
