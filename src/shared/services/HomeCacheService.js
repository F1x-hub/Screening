/**
 * HomeCacheService - Manages discovery showcase data caching for home.html
 * Implements TMDB candidate discovery with strict semantic classification and
 * Stale-While-Revalidate caching in chrome.storage.local. Kinopoisk identity
 * resolution is deliberately deferred until a Home card is opened.
 * 
 * INVARIANT: Every card entering the cache/DOM MUST have a valid TMDB identity.
 * A Kinopoisk ID is optional until the user opens the card.
 * 
 * SEMANTIC CONTRACT:
 *  - featured: «Топ недели», the head of the charts, films and series together (up to 10)
 *  - films:    Live-action movies (media_type = movie AND !animation)
 *  - series:   Live-action TV series (media_type = tv AND !animation)
 *  - cartoons: Non-Japanese animation (isAnimation AND !isAnime) [movies & TV]
 *  - anime:    Japanese animation (isAnimation AND isAnime) [movies & TV]
 *
 * RANKING: every section merges several charts (HomePopularityRanker): what an
 * audience watches (HomeChartsService: an online cinema's views, anime list
 * members) leads, TMDB's trending day and week confirm it, freshness lowers old
 * titles, and catalogue lists only fill the places left. Without the audience
 * charts the same code ranks from TMDB alone. The four tabs never share a title;
 * the hero may repeat the leaders of a tab.
 */

const _ClassifierModule = (typeof require !== 'undefined')
    ? (() => { try { return require('../utils/MediaClassifier.js'); } catch { return null; } })()
    : (typeof window !== 'undefined' ? window.MediaClassifier : (typeof globalThis !== 'undefined' ? globalThis.MediaClassifier : null));

const _RankerModule = (typeof require !== 'undefined')
    ? (() => { try { return require('../utils/HomePopularityRanker.js'); } catch { return null; } })()
    : (typeof window !== 'undefined' ? window.HomePopularityRanker : null);

const SECTION_TARGETS = Object.freeze({
    featured: 10,
    films: 12,
    series: 12,
    cartoons: 12,
    anime: 12,
    shows: 12 // backward-compatibility alias for anime
});

// Minimum TMDB vote counts for Home sections. Provider lists such as
// now_playing and trending/tv otherwise surface obscure titles with a
// handful of votes ahead of recognisable releases.
const SECTION_MIN_VOTES = Object.freeze({
    featured: 20,
    films: 100,
    series: 50,
    cartoons: 30,
    anime: 30
});
// A title an audience chart names (views, list members) has its viewers; the
// TMDB floor then only keeps out records nobody has opened.
const CHARTED_MIN_VOTES = Object.freeze({
    featured: 5,
    films: 10,
    series: 10,
    cartoons: 5,
    anime: 0
});

// How much each chart's vote counts in the Home ranking (HomePopularityRanker.rank).
const HOME_SIGNAL_WEIGHTS = Object.freeze({
    views: 1,              // the online cinema's views over 90 days
    viewsSeriesInTop: 0.9, // its series chart inside the mixed «Топ недели»
    week: 0.7,             // TMDB trending, week
    day: 0.5,              // TMDB trending, day
    shikimori: 1,          // anime airing now, by list members
    anilist: 0.8,          // anime airing now, by recent activity
    airing: 0.5,           // TMDB's own list of airing anime
    filler: 0.3            // catalogue lists that only fill free places
});
// TMDB TV genres that are broadcasts, not series: News, Reality, Soap, Talk.
const SERIES_BROADCAST_GENRES = Object.freeze([10763, 10764, 10766, 10767]);
// TMDB search answers for chart rows: a found title for two weeks, a miss for three days.
const CHART_MATCHES_CACHE_PREFIX = 'home_chart_matches_v1_';
const CHART_MATCH_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const CHART_MISS_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const CHART_MAX_SEARCHES = 24;
const CHART_MAX_ANIME_LOOKUPS = 12;
// A chart that has not answered by then is left out of this refresh: Home does not
// wait for a hanging source. Its request goes on and its copy serves the next refresh.
const CHART_WAIT_MS = 4000;
// The first page of a TMDB trending list is the trend; further pages are its long
// tail, where evergreen titles (The Simpsons, Game of Thrones) sit all year.
const TRENDING_CHART_DEPTH = 20;

// Titles must contain Latin or Cyrillic letters. TMDB returns the original
// CJK title when no Russian translation exists, which users cannot read.
const READABLE_TITLE_PATTERN = /[A-Za-z\u0400-\u04FF]/;
// Older payloads, newest first. v15 is ranked by TMDB lists alone; v14 also lacks the hero's
// backdrop and overview (the hero shows the poster until the refresh); v13 also lacks the
// currently-airing Anime pool.
const LEGACY_TMDB_ONLY_CACHE_KEYS = Object.freeze([
    'home_discovery_cache_v15',
    'home_discovery_cache_v15_en-US',
    'home_discovery_cache_v14',
    'home_discovery_cache_v14_en-US',
    'home_discovery_cache_v13',
    'home_discovery_cache_v13_en-US',
    'home_discovery_cache_v12'
]);

class HomeCacheService {
    static SECTION_TARGETS = SECTION_TARGETS;

    /**
     * @param {Object} [firebaseManager] - Instance of FirebaseManager
     * @param {Object} [idMappingService] - Instance of IdMappingService
     * @param {Object} [tmdbService] - Instance of TMDBService
     * @param {Object|false} [chartsService] - HomeChartsService; `false` ranks from TMDB alone
     */
    constructor(firebaseManager = null, idMappingService = null, tmdbService = null, chartsService = null) {
        this.firebaseManager = firebaseManager;
        this.idMappingService = idMappingService || (firebaseManager?.getIdMappingService?.()) || (typeof IdMappingService !== 'undefined' ? new IdMappingService() : null);
        this.tmdbService = tmdbService || (firebaseManager?.getTMDBService?.()) || (typeof TMDBService !== 'undefined' ? new TMDBService() : null);
        
        this.chartsService = chartsService;
        this.chartWaitMs = CHART_WAIT_MS;

        this.CACHE_KEY = 'home_discovery_cache_v10';
        // v16: sections are ranked by merged popularity charts and cards carry chartSources.
        this.TMDB_ONLY_CACHE_KEY = 'home_discovery_cache_v16';
        this.CACHE_DURATION = 4 * 60 * 60 * 1000; // 4 hours Content Cache TTL
        this.isRefreshing = false;
        this.tmdbOnlyRefreshPromises = new Map();
        // TMDB-only refreshes lock per language: an English refresh must not
        // wait behind (or be mistaken for) a Russian one.
        this.tmdbOnlyRefreshingLanguages = new Set();
    }

    /**
     * TMDB language for an interface locale ('en' -> 'en-US'); Russian stays
     * the default because it is the original Home language.
     * @param {string} [locale]
     * @returns {string}
     */
    _tmdbLanguage(locale) {
        const base = String(locale || '').toLowerCase().split('-')[0];
        return base === 'en' ? 'en-US' : 'ru-RU';
    }

    /**
     * Each language has its own cache so titles always match the interface.
     * @param {string} language - TMDB language tag
     * @returns {string}
     */
    _tmdbOnlyCacheKey(language = 'ru-RU') {
        return language === 'ru-RU' ? this.TMDB_ONLY_CACHE_KEY : `${this.TMDB_ONLY_CACHE_KEY}_${language}`;
    }

    /**
     * A TMDB client that requests the given language without changing the
     * shared instance used elsewhere on the page.
     * @param {Object} base
     * @param {string} language
     * @returns {Object}
     */
    _tmdbForLanguage(base, language) {
        if (!base || !language || base.defaultLanguage === language) return base;
        return Object.assign(Object.create(base), { defaultLanguage: language });
    }

    /**
     * Check whether a TMDB candidate is good enough for a Home section.
     * @param {Object} item
     * @param {string} section
     * @param {{charted?: boolean}} [info] - whether an audience chart names the title
     * @returns {boolean}
     */
    _passesQualityGate(item, section, { charted = false } = {}) {
        if (!item) return false;
        const title = item.name || item.title || '';
        if (!READABLE_TITLE_PATTERN.test(title)) return false;
        // Currently airing anime passed its own audience check in
        // TMDBService.getAiringAnime; new series rarely have 30 votes yet.
        let minVotes = item.airingStatus ? 0 : (SECTION_MIN_VOTES[section] || 0);
        if (charted) minVotes = Math.min(minVotes, CHARTED_MIN_VOTES[section] ?? minVotes);
        const votes = Number(item.voteCount ?? item.vote_count) || 0;
        return votes >= minVotes;
    }

    /**
     * Rewrite cached `original` TMDB posters to the card size.
     * @param {Object} data
     * @returns {Object}
     */
    _withCardSizedPosters(data) {
        const resize = card => {
            if (!card || typeof card.posterUrl !== 'string') return card;
            return { ...card, posterUrl: card.posterUrl.replace('/t/p/original/', '/t/p/w342/') };
        };
        const result = { ...data };
        for (const section of ['featured', 'films', 'series', 'cartoons', 'anime']) {
            if (Array.isArray(data?.[section])) result[section] = data[section].map(resize);
        }
        result.shows = result.anime;
        return result;
    }

    /**
     * Read an older TMDB-only cache so upgraded users see cards immediately
     * while the current payload is fetched.
     * @returns {Promise<Object|null>}
     */
    async _takeLegacyTmdbOnlyCache(language = 'ru-RU') {
        // Only legacy payloads in the requested language are reusable.
        const keys = LEGACY_TMDB_ONLY_CACHE_KEYS.filter(key => (language === 'ru-RU'
            ? !key.includes('_en-US')
            : key.endsWith(`_${language}`)));
        for (const key of keys) {
            const legacy = await this._getRawCache(key);
            if (legacy?.data && this._isUsableDiscoveryPayload(legacy.data)) {
                return this._withCardSizedPosters(legacy.data);
            }
        }
        return null;
    }

    /**
     * Map `movie:<id>`/`tv:<id>` to Russian titles from the cached Russian
     * payload (any age). It never fetches: an English refresh used to wait
     * for a whole Russian refresh first, doubling cold-start time.
     * @returns {Promise<Map<string, string>|null>} null when no Russian cache exists
     */
    async _readRussianTitleIndex() {
        const cached = await this._getRawCache(this._tmdbOnlyCacheKey('ru-RU'));
        if (!cached?.data) return null;
        const index = new Map();
        for (const section of ['featured', 'films', 'series', 'cartoons', 'anime']) {
            const cards = Array.isArray(cached.data[section]) ? cached.data[section] : [];
            cards.forEach(card => {
                if (!card?.tmdbId || !card.name) return;
                index.set(`${card.mediaType === 'tv' ? 'tv' : 'movie'}:${card.tmdbId}`, card.name);
            });
        }
        return index;
    }

    /**
     * Add Russian `searchTitle`s to cards of a non-Russian payload.
     * @param {Object} payload
     * @param {Map<string, string>} index
     * @returns {number} Number of cards that received a search title
     */
    _attachSearchTitles(payload, index) {
        let attached = 0;
        for (const section of ['featured', 'films', 'series', 'cartoons', 'anime']) {
            (Array.isArray(payload?.[section]) ? payload[section] : []).forEach(card => {
                const russianTitle = index.get(`${card.mediaType === 'tv' ? 'tv' : 'movie'}:${card.tmdbId}`);
                if (russianTitle && russianTitle !== card.name && card.searchTitle !== russianTitle) {
                    card.searchTitle = russianTitle;
                    attached += 1;
                }
            });
        }
        return attached;
    }

    /**
     * Without a Russian cache, fetch it in the background after the
     * non-Russian payload is saved, then add search titles to that payload
     * for the next visit. The current page never waits for it.
     * @param {string} language
     */
    _backfillSearchTitles(language) {
        this._startTmdbOnlyBackgroundRefresh('ru-RU')
            .then(async () => {
                const index = await this._readRussianTitleIndex();
                const cacheKey = this._tmdbOnlyCacheKey(language);
                const cached = await this._getRawCache(cacheKey);
                if (!index || !cached?.data) return;
                if (this._attachSearchTitles(cached.data, index) > 0) {
                    cached.data.shows = cached.data.anime;
                    await this._saveRawCache(cached.data, cacheKey, cached.timestamp);
                }
            })
            .catch(error => {
                console.warn('[HomeCacheService] Russian search titles backfill failed:', error);
            });
    }

    _removeLegacyTmdbOnlyCaches() {
        if (typeof chrome === 'undefined' || !chrome.storage?.local?.remove) return;
        try {
            chrome.storage.local.remove([...LEGACY_TMDB_ONLY_CACHE_KEYS]);
        } catch (error) {
            console.warn('[HomeCacheService] Failed to remove legacy Home caches:', error);
        }
    }

    /**
     * Start a TMDB-only background refresh, sharing one in-flight promise.
     * @returns {Promise<Object>}
     */
    _startTmdbOnlyBackgroundRefresh(language = 'ru-RU') {
        if (!this.tmdbOnlyRefreshPromises.has(language)) {
            const promise = this.refreshTmdbOnlyDiscoveryData({ language })
                .finally(() => { this.tmdbOnlyRefreshPromises.delete(language); });
            promise.catch(error => {
                console.warn('[HomeCacheService] Background TMDB-only refresh failed:', error);
            });
            this.tmdbOnlyRefreshPromises.set(language, promise);
        }
        return this.tmdbOnlyRefreshPromises.get(language);
    }

    /**
     * Helper to classify media items using centralized MediaClassifier.
     * @param {Object} item
     * @returns {'film'|'series'|'cartoon'|'anime'|'unknown'}
     */
    classifyMedia(item) {
        const classifier = _ClassifierModule || (typeof window !== 'undefined' ? window.MediaClassifier : (typeof globalThis !== 'undefined' ? globalThis.MediaClassifier : null));
        if (classifier && typeof classifier.classifyHomeMedia === 'function') {
            return classifier.classifyHomeMedia(item);
        }
        return 'unknown';
    }

    /**
     * Unified Category Gate Helper.
     * Checks whether a candidate strictly belongs to the requested section.
     * @param {Object} item
     * @param {'films'|'series'|'cartoons'|'anime'|'featured'} section
     * @returns {boolean}
     */
    isCandidateForSection(item, section) {
        if (!item) return false;
        const classifier = _ClassifierModule || (typeof window !== 'undefined' ? window.MediaClassifier : (typeof globalThis !== 'undefined' ? globalThis.MediaClassifier : null));
        if (classifier && typeof classifier.isCandidateForSection === 'function') {
            return classifier.isCandidateForSection(item, section);
        }

        const cat = this.classifyMedia(item);
        if (section === 'featured') return true;
        if (section === 'films') return cat === 'film';
        if (section === 'series') return cat === 'series';
        if (section === 'cartoons') return cat === 'cartoon';
        if (section === 'anime') return cat === 'anime';
        return false;
    }

    /**
     * Determine if a discovery payload is usable and healthy enough to be cached.
     * Prevents locking the UI into an empty or severely corrupted state for 4 hours.
     * @param {Object} payload
     * @returns {boolean}
     */
    _isUsableDiscoveryPayload(payload) {
        if (!payload || typeof payload !== 'object') return false;

        const featured = Array.isArray(payload.featured) ? payload.featured : [];
        const films = Array.isArray(payload.films) ? payload.films : [];
        const series = Array.isArray(payload.series) ? payload.series : [];
        const cartoons = Array.isArray(payload.cartoons) ? payload.cartoons : [];
        const anime = Array.isArray(payload.anime) ? payload.anime : (Array.isArray(payload.shows) ? payload.shows : []);

        const sections = [featured, films, series, cartoons, anime];
        const totalCards = sections.reduce((sum, sec) => sum + sec.length, 0);

        // Section counts: at least 3 cards to be considered populated
        const populatedSections = sections.filter(sec => sec.length >= 3).length;

        // Requirement: At least 15 total cards AND at least 3 well-populated sections
        return totalCards >= 15 && populatedSections >= 3;
    }

    /**
     * Get discovery showcase data (Featured, Films, Series, Cartoons, Anime).
     * Returns cached data immediately if available.
     * Triggers non-blocking background refresh if cache is expired or missing.
     * @param {Object} kinopoiskService - Instance of KinopoiskService
     * @param {Object} options - { forceRefresh: boolean }
     * @returns {Promise<{ data: Object, isFromCache: boolean, isStale?: boolean }>}
     */
    async getDiscoveryData(kinopoiskService, options = {}) {
        if (options.tmdbOnly) {
            return this.getTmdbOnlyDiscoveryData(options);
        }

        const legacyCacheKey = 'home_discovery_cache_v10';

        if (!kinopoiskService) {
            throw new Error('KinopoiskService instance is required for HomeCacheService');
        }

        if (options.forceRefresh) {
            const freshData = await this.refreshDiscoveryData(kinopoiskService, { cacheKey: legacyCacheKey });
            return { data: freshData, isFromCache: false };
        }

        try {
            const cached = await this._getRawCache(legacyCacheKey);

            if (cached && cached.data && this._isUsableDiscoveryPayload(cached.data) && this._isCacheValid(cached.timestamp)) {
                for (const sectionName of ['featured', 'films', 'series', 'cartoons', 'anime']) {
                    const section = Array.isArray(cached.data[sectionName]) ? cached.data[sectionName] : [];
                    section.forEach(() => globalThis.quotaTracker?.track('HomeCacheService', 'cacheHit'));
                }
                console.log('[HomeCacheService] Returning valid cached discovery data');
                return { data: cached.data, isFromCache: true };
            }

            if (cached && cached.data && this._isUsableDiscoveryPayload(cached.data)) {
                for (const sectionName of ['featured', 'films', 'series', 'cartoons', 'anime']) {
                    const section = Array.isArray(cached.data[sectionName]) ? cached.data[sectionName] : [];
                    section.forEach(() => globalThis.quotaTracker?.track('HomeCacheService', 'cacheHit'));
                }
                console.log('[HomeCacheService] Cache stale; returning cached data and triggering background refresh');
                // Stale-While-Revalidate: Return immediately, refresh in background
                this.refreshDiscoveryData(kinopoiskService, { cacheKey: legacyCacheKey }).catch(err => {
                    console.warn('[HomeCacheService] Background refresh failed:', err);
                });
                return { data: cached.data, isFromCache: true, isStale: true };
            }

            // Cold cache or unusable cache: must await initial fetch
            console.log('[HomeCacheService] Cold or unusable cache; fetching fresh discovery data');
            const freshData = await this.refreshDiscoveryData(kinopoiskService, { cacheKey: legacyCacheKey });
            return { data: freshData, isFromCache: false };
        } catch (error) {
            console.error('[HomeCacheService] Error in getDiscoveryData:', error);
            // Attempt direct fetch on cache failure
            const directData = await this.refreshDiscoveryData(kinopoiskService, { cacheKey: legacyCacheKey });
            return { data: directData, isFromCache: false };
        }
    }

    async getTmdbOnlyDiscoveryData(options = {}) {
        const language = this._tmdbLanguage(options.locale);
        try {
            const cached = await this._getRawCache(this._tmdbOnlyCacheKey(language));

            if (cached && cached.data && this._isUsableDiscoveryPayload(cached.data) && this._isCacheValid(cached.timestamp)) {
                this._trackCachedSections(cached.data);
                console.log('[HomeCacheService] Returning valid TMDB-only discovery data');
                return { data: cached.data, isFromCache: true };
            }

            if (cached && cached.data && this._isUsableDiscoveryPayload(cached.data)) {
                this._trackCachedSections(cached.data);
                console.log('[HomeCacheService] TMDB-only cache stale; refreshing in background');
                const refreshPromise = this._startTmdbOnlyBackgroundRefresh(language);
                return { data: cached.data, isFromCache: true, isStale: true, refreshPromise };
            }

            const legacyData = await this._takeLegacyTmdbOnlyCache(language);
            if (legacyData) {
                this._trackCachedSections(legacyData);
                console.log('[HomeCacheService] Serving legacy TMDB-only cache while refreshing');
                const refreshPromise = this._startTmdbOnlyBackgroundRefresh(language);
                return { data: legacyData, isFromCache: true, isStale: true, refreshPromise };
            }

            console.log('[HomeCacheService] Cold cache; fetching TMDB-only discovery data');
            return {
                data: await this.refreshTmdbOnlyDiscoveryData({ language, onPartial: options.onPartial }),
                isFromCache: false
            };
        } catch (error) {
            console.error('[HomeCacheService] Error loading TMDB-only discovery data:', error);
            throw error;
        }
    }

    _trackCachedSections(data) {
        for (const sectionName of ['featured', 'films', 'series', 'cartoons', 'anime']) {
            const section = Array.isArray(data?.[sectionName]) ? data[sectionName] : [];
            section.forEach(() => globalThis.quotaTracker?.track('HomeCacheService', 'cacheHit'));
        }
    }

    /**
     * The audience charts, when the page loaded HomeChartsService. Pass `false`
     * to the constructor to rank from TMDB alone.
     * @returns {Object|null}
     */
    _getChartsService() {
        if (this.chartsService === null && typeof HomeChartsService !== 'undefined') {
            this.chartsService = new HomeChartsService();
        }
        return this.chartsService || null;
    }

    _chartMatchesKey(language) {
        return `${CHART_MATCHES_CACHE_PREFIX}${language}`;
    }

    /**
     * TMDB search answers for chart rows, per language (titles are localized).
     * @returns {Promise<Object>} row id -> { at, item|null }
     */
    async _readChartMatches(language) {
        const stored = await this._getRawCache(this._chartMatchesKey(language));
        const entries = stored?.data && typeof stored.data === 'object' ? stored.data : {};
        const now = Date.now();
        const live = {};
        for (const [rowId, entry] of Object.entries(entries)) {
            const age = now - Number(entry?.at || 0);
            if (age >= 0 && age < (entry?.item ? CHART_MATCH_TTL_MS : CHART_MISS_TTL_MS)) live[rowId] = entry;
        }
        return live;
    }

    async _writeChartMatches(language, entries) {
        const newest = Object.entries(entries)
            .sort((a, b) => Number(b[1]?.at || 0) - Number(a[1]?.at || 0))
            .slice(0, 200);
        await this._saveRawCache(Object.fromEntries(newest), this._chartMatchesKey(language));
    }

    /**
     * Ask TMDB which title a chart row is about. Only an exact title of the
     * row's year is accepted (HomePopularityRanker.pickSearchResult).
     * @returns {Promise<Object|null>} a normalized item, or null when nothing matches
     */
    async _searchChartRow(row, mediaTypes, tmdb, language, ranker) {
        const queries = [...new Set([row.originals?.[0], row.titles?.[0]].filter(Boolean))];
        const today = new Date().toISOString().split('T')[0];
        for (const mediaType of mediaTypes) {
            for (const query of queries) {
                const results = await tmdb.searchByTitleYearCandidates(query, row.year, mediaType, { language });
                const released = (Array.isArray(results) ? results : []).filter(result => {
                    const date = result?.release_date || result?.first_air_date;
                    return Boolean(date) && date <= today;
                });
                const hit = ranker.pickSearchResult(row, released);
                if (!hit) continue;
                const item = tmdb.normalizeTmdbItem(hit, mediaType === 'tv' ? 'tv-series' : 'movie');
                return { ...item, mediaType, description: String(item.description || '').slice(0, 600) };
            }
        }
        return null;
    }

    /**
     * Turn the online cinema's chart rows into title keys, in chart order.
     * A row is matched with the cards already loaded first; the rest are looked
     * up in TMDB, at most CHART_MAX_SEARCHES rows per refresh, and the answers
     * are kept so the next refresh asks only about new rows. A row that matches
     * nothing keeps its place as `null`.
     * @returns {Promise<{films: Array<string|null>, series: Array<string|null>, cartoons: Array<string|null>}>}
     */
    async _resolveViewCharts(charts, { pool, addToPool, identityKey, tmdb, language, ranker }) {
        const resolved = { films: [], series: [], cartoons: [] };
        if (!charts) return resolved;

        const mediaTypes = { films: ['movie'], series: ['tv'], cartoons: ['movie', 'tv'] };
        const loaded = { movie: [], tv: [] };
        for (const item of pool.values()) loaded[item.mediaType === 'tv' ? 'tv' : 'movie'].push(item);
        const canSearch = typeof tmdb.searchByTitleYearCandidates === 'function' && typeof tmdb.normalizeTmdbItem === 'function';
        const matches = canSearch ? await this._readChartMatches(language) : {};
        let matchesChanged = false;
        let searches = 0;
        const pending = [];

        for (const section of Object.keys(resolved)) {
            const rows = Array.isArray(charts[section]) ? charts[section] : [];
            resolved[section] = rows.map(() => null);
            rows.forEach((row, index) => {
                const local = ranker.matchChartRow(row, mediaTypes[section].flatMap(type => loaded[type]));
                if (local) {
                    resolved[section][index] = identityKey(local);
                    return;
                }
                if (!canSearch || !row?.id) return;
                const known = matches[row.id];
                if (known) {
                    if (known.item) resolved[section][index] = addToPool(known.item);
                    return;
                }
                if (searches >= CHART_MAX_SEARCHES) return;
                searches += 1;
                pending.push(this._searchChartRow(row, mediaTypes[section], tmdb, language, ranker).then(item => {
                    matches[row.id] = { at: Date.now(), item };
                    matchesChanged = true;
                    if (item) resolved[section][index] = addToPool(item);
                }, error => {
                    // A failed search says nothing about the row: no miss is written.
                    console.warn('[HomeCacheService] Chart row lookup failed:', error?.message || error);
                }));
            });
        }

        await Promise.all(pending);
        if (matchesChanged) await this._writeChartMatches(language, matches);
        return resolved;
    }

    async refreshTmdbOnlyDiscoveryData(options = {}) {
        const language = options.language || 'ru-RU';
        const cacheKey = this._tmdbOnlyCacheKey(language);
        // Kinopoisk search matches Russian titles best. Other languages take
        // them from the cached Russian payload without waiting for a fetch.
        const russianTitles = language === 'ru-RU' ? null : await this._readRussianTitleIndex();
        if (this.tmdbOnlyRefreshingLanguages.has(language)) {
            while (this.tmdbOnlyRefreshingLanguages.has(language)) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            // The finished refresh may have been for another language; only
            // reuse its result when it produced a usable cache for this one.
            const currentCache = await this._getRawCache(cacheKey);
            if (currentCache?.data && this._isUsableDiscoveryPayload(currentCache.data)) {
                return currentCache.data;
            }
        }

        this.tmdbOnlyRefreshingLanguages.add(language);
        try {
            const baseTmdb = this.tmdbService || (typeof TMDBService !== 'undefined' ? new TMDBService() : null);
            const tmdb = this._tmdbForLanguage(baseTmdb, language);
            if (!tmdb || typeof tmdb.isConfigured !== 'function' || !tmdb.isConfigured()) {
                throw new Error('TMDB service is not configured for Home discovery');
            }
            const ranker = _RankerModule || (typeof HomePopularityRanker !== 'undefined' ? HomePopularityRanker : null);
            if (!ranker) throw new Error('HomePopularityRanker is not loaded');
            const charts = this._getChartsService();

            const now = Date.now();
            const isoDate = offsetDays => new Date(now + offsetDays * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
            const list = async (method, ...args) => (typeof tmdb[method] === 'function' ? tmdb[method](...args) : []);
            // The animation catalogue only fills places the charts leave, so it
            // reaches back a year and a half, not three years.
            const animationWindow = { minReleaseDate: isoDate(-540) };
            const chart = method => new Promise(resolve => {
                const timer = setTimeout(() => resolve(null), this.chartWaitMs);
                const done = value => { clearTimeout(timer); resolve(value); };
                Promise.resolve().then(() => charts[method]()).then(done, () => done(null));
            });

            // The lists come in two groups. The first is everything the hero and
            // the «Фильмы», «Сериалы» and «Мультфильмы» tabs are ranked from; the
            // second is asked only for «Аниме» (the airing list alone costs a
            // request per series). A cold load passes `onPartial`: it gets the
            // first four sections as soon as they are ranked, and the second group
            // starts after the first so it does not queue ahead of it at the
            // proxy. A background refresh sends both in one parallel batch.
            // Trending TV page 3 is in the first group: the Series vote floor
            // exhausted pages 1-2 on every refresh. The audience charts load
            // alongside and never fail a batch.
            const staged = typeof options.onPartial === 'function';
            const viewChartsPromise = charts ? chart('getViewCharts') : Promise.resolve(null);
            const animeChartPromise = charts ? chart('getAnimeChart') : Promise.resolve(null);
            let animeLists = null;
            const loadAnimeLists = () => {
                animeLists ||= Promise.allSettled([
                    list('getAiringAnime'),
                    list('getFreshAnime', 1),
                    list('getFreshAnime', 2)
                ]);
                return animeLists;
            };
            const firstGroup = Promise.allSettled([
                list('getTrendingMovies', 'week', 1),
                list('getTrendingMovies', 'week', 2),
                list('getTrendingMovies', 'day', 1),
                list('getNowPlayingMovies', 1),
                list('getTrendingTvShows', 1),
                list('getTrendingTvShows', 2),
                list('getTrendingTvShows', 3),
                list('getTrendingTvShows', 1, null, 'day'),
                list('getFreshAnimation', 1, animationWindow),
                list('getFreshAnimation', 2, animationWindow),
                list('getTrendingAll', 'week', 1),
                list('getTrendingAll', 'day', 1)
            ]);
            if (!staged) loadAnimeLists();
            const [
                weekMovies1, weekMovies2, dayMovies, nowPlaying,
                weekTv1, weekTv2, weekTv3, dayTv, animation1, animation2,
                mixedWeek, mixedDay
            ] = await firstGroup;
            loadAnimeLists();

            // Every loaded title, once, under `movie:<id>` / `tv:<id>` (TMDB
            // movie and TV ids are separate namespaces). The first list to bring
            // a title defines its card; `prefer` lets a list with labels (the
            // airing anime) define it although it is collected later.
            const pool = new Map();
            const identityKey = item => `${item.mediaType === 'tv' ? 'tv' : 'movie'}:${item.tmdbId}`;
            const collect = (source, { mediaType = null, fallbackMediaType = 'movie', type = null, prefer = false } = {}) => {
                const items = Array.isArray(source)
                    ? source
                    : (source?.status === 'fulfilled' && Array.isArray(source.value) ? source.value : []);
                const keys = [];
                for (const item of items) {
                    if (item?.adult === true) continue;
                    if (!(item?.posterUrl || item?.posterPath || item?.poster)) continue;
                    const tmdbId = Number(item?.tmdbId || item?.id);
                    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) continue;
                    const candidate = {
                        ...item,
                        tmdbId,
                        mediaType: mediaType || item.mediaType || fallbackMediaType,
                        ...(type ? { type } : {})
                    };
                    const key = identityKey(candidate);
                    if (prefer || !pool.has(key)) pool.set(key, candidate);
                    keys.push(key);
                }
                return keys;
            };
            const addToPool = item => collect([item])[0] || null;

            const keysOf = {
                mixedWeek: collect(mixedWeek),
                mixedDay: collect(mixedDay),
                weekMovies: [...collect(weekMovies1, { mediaType: 'movie' }), ...collect(weekMovies2, { mediaType: 'movie' })],
                dayMovies: collect(dayMovies, { mediaType: 'movie' }),
                weekTv: [...collect(weekTv1, { mediaType: 'tv' }), ...collect(weekTv2, { mediaType: 'tv' }), ...collect(weekTv3, { mediaType: 'tv' })],
                dayTv: collect(dayTv, { mediaType: 'tv' }),
                nowPlaying: collect(nowPlaying, { mediaType: 'movie' }),
                animation: [...collect(animation1, { type: 'cartoon' }), ...collect(animation2, { type: 'cartoon' })]
            };

            const viewCharts = await viewChartsPromise;
            const views = await this._resolveViewCharts(viewCharts, { pool, addToPool, identityKey, tmdb, language, ranker });

            const currentYear = new Date().getFullYear();
            const minFilmsReleaseDate = `${currentYear - 2}-01-01`;
            const isFreshMovie = item => {
                if (item?.releaseDate) return item.releaseDate >= minFilmsReleaseDate;
                if (item?.release_date) return item.release_date >= minFilmsReleaseDate;
                if (item?.year) return Number(item.year) >= currentYear - 2;
                return true;
            };
            const isBroadcastSeries = item => (item.genreIds || item.genre_ids || []).some(id => SERIES_BROADCAST_GENRES.includes(id));

            const toCard = (item, defaultType, section, ranked = null) => {
                const tmdbId = Number(item?.tmdbId || item?.id);
                if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
                const mediaType = item.mediaType || (defaultType === 'movie' ? 'movie' : 'tv');
                return {
                    kinopoiskId: null,
                    tmdbId,
                    name: item.name || item.title || '',
                    alternativeName: item.alternativeName || item.originalTitle || item.original_title || item.original_name || '',
                    englishTitle: item.englishTitle || item.nameEn || item.englishName || item.originalTitle || item.original_title || item.original_name || item.alternativeName || '',
                    posterUrl: item.posterUrl || item.posterPath || item.poster || '',
                    year: item.year || (item.releaseDate || item.release_date || '').slice?.(0, 4) || null,
                    releaseDate: item.releaseDate || item.release_date || null,
                    kpRating: null,
                    ratingTmdb: item.ratingTmdb || item.vote_average || item.rating || null,
                    imdbRating: item.imdbRating || null,
                    voteCount: item.voteCount || item.vote_count || 0,
                    genreIds: item.genreIds || item.genre_ids || [],
                    originalLanguage: item.originalLanguage || item.original_language || '',
                    originCountry: item.originCountry || item.origin_country || [],
                    mediaType,
                    // Animation sections label cards by their section once the
                    // classifier has accepted them.
                    type: (section === 'anime' || section === 'cartoons') ? defaultType : (item.type || defaultType),
                    section,
                    ...(item.airingStatus ? { airingStatus: item.airingStatus } : {}),
                    ...(item.seasonNumber ? { seasonNumber: item.seasonNumber } : {}),
                    // Only the hero shows these, so only its cards carry them.
                    ...(section === 'featured' ? {
                        backdrop: item.backdrop || item.backdropUrl || '',
                        description: String(item.description || item.overview || '').slice(0, 600)
                    } : {}),
                    // Which charts placed the card, for diagnostics; nothing renders them.
                    ...(ranked?.sources?.length ? {
                        chartSources: ranked.sources,
                        chartScore: Math.round(ranked.score * 1000) / 1000
                    } : {}),
                    isTmdbOnly: true,
                    source: 'tmdb-only'
                };
            };

            // The four tabs never repeat a title. The hero may: «Топ недели» is
            // the head of the same charts, and taking its titles out of the tabs
            // left «Фильмы» without the films everyone watches.
            const usedKeys = new Set();
            const takeRanked = (section, defaultType, signals, { accept = () => true, unique = true, limit = SECTION_TARGETS[section] } = {}) => {
                const ranked = ranker.rank({
                    candidates: pool,
                    signals,
                    now,
                    accept: (item, info) => !(unique && usedKeys.has(identityKey(item)))
                        && accept(item, info)
                        && this.isCandidateForSection(item, section)
                        && this._passesQualityGate(item, section, info)
                });
                const result = [];
                for (const entry of ranked) {
                    if (result.length >= limit) break;
                    const type = typeof defaultType === 'function' ? defaultType(entry.item) : defaultType;
                    const card = toCard(entry.item, type, section, entry);
                    if (!card) continue;
                    if (unique) usedKeys.add(entry.key);
                    result.push(card);
                }
                return result;
            };
            // Extra TMDB pages, in TMDB's order, for a tab the charts did not fill.
            const takeMore = (candidates, section, defaultType, predicate, limit) => {
                const result = [];
                for (const item of candidates) {
                    if (result.length >= limit) break;
                    if (!predicate(item) || !this.isCandidateForSection(item, section)) continue;
                    if (!this._passesQualityGate(item, section)) continue;
                    const card = toCard(item, defaultType, section);
                    if (!card || usedKeys.has(identityKey(card))) continue;
                    usedKeys.add(identityKey(card));
                    result.push(card);
                }
                return result;
            };

            const weight = HOME_SIGNAL_WEIGHTS;
            // The mixed list is the only place TMDB compares films with series;
            // without it both lists vote and their leaders alternate.
            const mixedSignals = (name, mixedKeys, movieKeys, tvKeys, value) => (mixedKeys.length > 0
                ? [
                    { name, weight: value, keys: mixedKeys, depth: TRENDING_CHART_DEPTH },
                    // The mixed list loses its unreleased titles and can come short of the hero.
                    { name: `${name}-films`, weight: weight.filler, keys: movieKeys, filler: true },
                    { name: `${name}-tv`, weight: weight.filler, keys: tvKeys, filler: true }
                ]
                : [
                    { name, weight: value, keys: movieKeys, depth: TRENDING_CHART_DEPTH },
                    { name: `${name}-tv`, weight: value, keys: tvKeys, depth: TRENDING_CHART_DEPTH }
                ]);

            const featured = takeRanked('featured', item => (item.mediaType === 'tv' ? 'tv-series' : 'movie'), [
                { name: 'views', weight: weight.views, keys: views.films, audience: true },
                { name: 'views-tv', weight: weight.viewsSeriesInTop, keys: views.series, audience: true },
                ...mixedSignals('week', keysOf.mixedWeek, keysOf.weekMovies, keysOf.weekTv, weight.week),
                ...mixedSignals('day', keysOf.mixedDay, keysOf.dayMovies, keysOf.dayTv, weight.day)
            ], { unique: false, accept: item => !(item.mediaType === 'tv' && isBroadcastSeries(item)) });

            const films = takeRanked('films', 'movie', [
                { name: 'views', weight: weight.views, keys: views.films, audience: true },
                { name: 'week', weight: weight.week, keys: keysOf.weekMovies, depth: TRENDING_CHART_DEPTH },
                { name: 'day', weight: weight.day, keys: keysOf.dayMovies },
                { name: 'theatres', weight: weight.filler, keys: keysOf.nowPlaying, filler: true }
            ], {
                // A re-release must not bring an old film in through the cinema listing.
                accept: (item, info) => !info.fillerOnly || isFreshMovie(item)
            });
            if (films.length < SECTION_TARGETS.films && typeof tmdb.getFreshMovies === 'function') {
                for (let page = 1; page <= 3 && films.length < SECTION_TARGETS.films; page++) {
                    const extra = await tmdb.getFreshMovies(page, {
                        withoutGenres: 16,
                        minReleaseDate: minFilmsReleaseDate,
                        minVotes: SECTION_MIN_VOTES.films
                    });
                    const extraCandidates = Array.isArray(extra) ? extra.map(item => ({ ...item, tmdbId: Number(item.tmdbId || item.id), mediaType: 'movie' })) : [];
                    films.push(...takeMore(extraCandidates, 'films', 'movie', isFreshMovie, SECTION_TARGETS.films - films.length));
                }
            }

            const series = takeRanked('series', 'tv-series', [
                { name: 'views', weight: weight.views, keys: views.series, audience: true },
                { name: 'week', weight: weight.week, keys: keysOf.weekTv, depth: TRENDING_CHART_DEPTH },
                { name: 'day', weight: weight.day, keys: keysOf.dayTv }
            ], { accept: item => !isBroadcastSeries(item) });
            if (series.length < SECTION_TARGETS.series && typeof tmdb.getTrendingTvShows === 'function') {
                // The vote floor can exhaust the first three trending pages.
                for (let page = 4; page <= 5 && series.length < SECTION_TARGETS.series; page++) {
                    const extra = await tmdb.getTrendingTvShows(page);
                    const extraCandidates = Array.isArray(extra)
                        ? extra.map(item => ({ ...item, tmdbId: Number(item.tmdbId || item.id), mediaType: 'tv' }))
                        : [];
                    series.push(...takeMore(extraCandidates, 'series', 'tv-series', item => !isBroadcastSeries(item), SECTION_TARGETS.series - series.length));
                }
            }

            // Animated films and series trend in the same lists as live action;
            // the section gate picks them out.
            const cartoons = takeRanked('cartoons', 'cartoon', [
                { name: 'views', weight: weight.views, keys: views.cartoons, audience: true },
                { name: 'week', weight: weight.week, keys: keysOf.weekMovies, depth: TRENDING_CHART_DEPTH },
                { name: 'week-tv', weight: weight.week, keys: keysOf.weekTv, depth: TRENDING_CHART_DEPTH },
                { name: 'day', weight: weight.day, keys: keysOf.dayMovies },
                { name: 'day-tv', weight: weight.day, keys: keysOf.dayTv },
                { name: 'catalogue', weight: weight.filler, keys: keysOf.animation, filler: true }
            ]);

            // The first four sections are final here: nothing below changes them,
            // so a cold load can show them while «Аниме» is still loading.
            if (staged && featured.length > 0 && films.length > 0) {
                const partial = { featured, films, series, cartoons, anime: [], shows: [], pending: ['anime'] };
                if (russianTitles) this._attachSearchTitles(partial, russianTitles);
                try {
                    options.onPartial(partial);
                } catch (error) {
                    console.warn('[HomeCacheService] Partial discovery handler failed:', error?.message || error);
                }
            }

            // The second group: the airing list defines the cards it names (their
            // «новые серии» labels), also for a series a trending list brought first.
            const [airingAnime, anime1, anime2] = await loadAnimeLists();
            keysOf.airing = collect(airingAnime, { mediaType: 'tv', type: 'anime', prefer: true });
            keysOf.freshAnime = [...collect(anime1, { fallbackMediaType: 'tv', type: 'anime' }), ...collect(anime2, { fallbackMediaType: 'tv', type: 'anime' })];

            // Anime charts name TMDB series; the ones no TMDB list returned are
            // fetched by id, the highest places first.
            const animeChart = await animeChartPromise;
            const chartKeys = ids => (Array.isArray(ids) ? ids : []).map(id => `tv:${Number(id)}`);
            const animeCharts = { shikimori: chartKeys(animeChart?.shikimori), anilist: chartKeys(animeChart?.anilist) };
            const loadChartAnime = async () => {
                if (typeof tmdb.getAnimeShowsByIds !== 'function') return [];
                const place = new Map();
                for (const keys of Object.values(animeCharts)) {
                    keys.forEach((key, index) => { if (!pool.has(key)) place.set(key, Math.min(index, place.get(key) ?? Infinity)); });
                }
                const missing = [...place.entries()]
                    .sort((a, b) => a[1] - b[1])
                    .slice(0, CHART_MAX_ANIME_LOOKUPS)
                    .map(([key]) => Number(key.slice(3)));
                if (missing.length === 0) return [];
                try {
                    return await tmdb.getAnimeShowsByIds(missing);
                } catch (error) {
                    console.warn('[HomeCacheService] Chart anime lookup failed:', error?.message || error);
                    return [];
                }
            };
            collect(await loadChartAnime(), { mediaType: 'tv', type: 'anime' });
            // Both anime charts list only series that are airing, so a title
            // they name gets the «новые серии» label even when TMDB's airing
            // list missed it.
            for (const key of [...animeCharts.shikimori, ...animeCharts.anilist]) {
                const item = pool.get(key);
                if (item && !item.airingStatus) pool.set(key, { ...item, airingStatus: 'airing' });
            }

            // Anime is what is coming out now. Trending TV is not a source: it
            // surfaced year-round long-runners such as One Piece and Detective
            // Conan, which the audience charts and getAiringAnime both leave out.
            // The popular-in-3-years catalogue only fills remaining places.
            const anime = takeRanked('anime', 'anime', [
                { name: 'shikimori', weight: weight.shikimori, keys: animeCharts.shikimori, audience: true },
                { name: 'anilist', weight: weight.anilist, keys: animeCharts.anilist, audience: true },
                { name: 'airing', weight: weight.airing, keys: keysOf.airing },
                { name: 'catalogue', weight: weight.filler, keys: keysOf.freshAnime, filler: true }
            ]);

            const discoveryPayload = { featured, films, series, cartoons, anime, shows: anime };
            if (russianTitles) this._attachSearchTitles(discoveryPayload, russianTitles);

            if (!this._isUsableDiscoveryPayload(discoveryPayload)) {
                throw new Error('TMDB-only discovery returned an unusable payload');
            }

            await this._saveRawCache(discoveryPayload, cacheKey);
            // Any successful refresh retires older payloads, whatever the language.
            this._removeLegacyTmdbOnlyCaches();
            if (language !== 'ru-RU' && !russianTitles) this._backfillSearchTitles(language);
            console.log('[HomeCacheService] TMDB-only discovery refresh completed:', {
                featured: featured.length,
                films: films.length,
                series: series.length,
                cartoons: cartoons.length,
                anime: anime.length,
                viewCharts: Boolean(viewCharts),
                animeChart: Boolean(animeChart)
            });
            return discoveryPayload;
        } finally {
            this.tmdbOnlyRefreshingLanguages.delete(language);
        }
    }

    /**
     * Fetch fresh discovery data via TMDB Candidate Pool -> Semantic Classification -> Batch IdMapping -> Category-Aware KP Supplement.
     * @param {Object} kinopoiskService - KinopoiskService instance
     * @returns {Promise<Object>}
     */
    async refreshDiscoveryData(kinopoiskService, options = {}) {
        const cacheKey = options.cacheKey || 'home_discovery_cache_v10';
        if (this.isRefreshing) {
            console.log('[HomeCacheService] Refresh already in progress; waiting for existing operation');
            while (this.isRefreshing) {
                await new Promise(resolve => setTimeout(resolve, 200));
            }
            const currentCache = await this._getRawCache(cacheKey);
            if (currentCache && currentCache.data) {
                return currentCache.data;
            }
        }

        this.isRefreshing = true;

        try {
            console.log('[HomeCacheService] Starting Semantic Home Discovery & batch mapping pipeline...');

            const tmdb = this.tmdbService || (typeof TMDBService !== 'undefined' ? new TMDBService() : null);
            const mappingService = this.idMappingService || (typeof IdMappingService !== 'undefined' ? new IdMappingService(kinopoiskService) : null);
            const isTmdbReady = tmdb && typeof tmdb.isConfigured === 'function' && tmdb.isConfigured();

            const currentYear = new Date().getFullYear();
            const minFilmsReleaseDate = `${currentYear - 2}-01-01`;

            let featuredCandidates = [];
            let filmsCandidates = [];
            let seriesCandidates = [];
            let cartoonsCandidates = [];
            let animeCandidates = [];

            // Step 1: Collect Category Candidate Pools from TMDB with semantic parameter filtering
            if (isTmdbReady) {
                console.log('[HomeCacheService] Fetching TMDB candidate pools for all discovery sections...');
                const [feat1, feat2, film1, film2, ser1, ser2, cart1, cart2, ani1, ani2] = await Promise.allSettled([
                    typeof tmdb.getTrendingMovies === 'function' ? tmdb.getTrendingMovies('week', 1) : Promise.resolve([]),
                    typeof tmdb.getTrendingMovies === 'function' ? tmdb.getTrendingMovies('week', 2) : Promise.resolve([]),
                    typeof tmdb.getNowPlayingMovies === 'function' ? tmdb.getNowPlayingMovies(1) : Promise.resolve([]),
                    typeof tmdb.getNowPlayingMovies === 'function' ? tmdb.getNowPlayingMovies(2) : Promise.resolve([]),
                    typeof tmdb.getTrendingTvShows === 'function' ? tmdb.getTrendingTvShows(1) : Promise.resolve([]),
                    typeof tmdb.getTrendingTvShows === 'function' ? tmdb.getTrendingTvShows(2) : Promise.resolve([]),
                    typeof tmdb.getFreshAnimation === 'function' ? tmdb.getFreshAnimation(1) : Promise.resolve([]),
                    typeof tmdb.getFreshAnimation === 'function' ? tmdb.getFreshAnimation(2) : Promise.resolve([]),
                    typeof tmdb.getFreshAnime === 'function' ? tmdb.getFreshAnime(1) : Promise.resolve([]),
                    typeof tmdb.getFreshAnime === 'function' ? tmdb.getFreshAnime(2) : Promise.resolve([])
                ]);

                const mergeCandidates = (...results) => {
                    const seen = new Set();
                    const result = [];
                    for (const res of results) {
                        const list = res.status === 'fulfilled' && Array.isArray(res.value) ? res.value : [];
                        for (const item of list) {
                            // Defensive Adult Exclusion Gate
                            if (item?.adult === true) continue;
                            const id = item?.tmdbId || item?.id;
                            if (id && !seen.has(id)) {
                                seen.add(id);
                                result.push(item);
                            }
                        }
                    }
                    return result;
                };

                featuredCandidates = mergeCandidates(feat1, feat2);
                filmsCandidates = mergeCandidates(film1, film2);
                seriesCandidates = mergeCandidates(ser1, ser2);
                cartoonsCandidates = mergeCandidates(cart1, cart2);
                animeCandidates = mergeCandidates(ani1, ani2);
            }

            // Freshness filter for Films (reusable across candidate ranking and resolution)
            const isFreshMovie = (card) => {
                if (card?.releaseDate) return card.releaseDate >= minFilmsReleaseDate;
                if (card?.release_date) return card.release_date >= minFilmsReleaseDate;
                if (card?.year) return card.year >= currentYear - 2;
                return true;
            };

            // Helper to get true semantic section for queue and Home candidates
            const getSemanticSection = (c, defaultSec) => {
                if (typeof MediaClassifier !== 'undefined') {
                    if (typeof MediaClassifier.classifyHomeMedia === 'function') {
                        const cat = MediaClassifier.classifyHomeMedia(c);
                        if (cat === 'anime') return 'anime';
                        if (cat === 'cartoon') return 'cartoons';
                        if (cat === 'series') return 'series';
                        if (cat === 'film') return 'films';
                    } else if (typeof MediaClassifier.isAnime === 'function' && MediaClassifier.isAnime(c)) {
                        return 'anime';
                    }
                }
                return defaultSec;
            };

            // Step 2: Compute pre-mapping Product Ranks for each section
            // 1) Featured Top 10 headliners (capture TMDB keys for Films exclusion)
            const featuredTmdbKeys = new Set(
                featuredCandidates.slice(0, 10).map(c => `movie:${Number(c.tmdbId || c.id)}`)
            );

            // 2) Films: Live-action movies, fresh (<= 2 years), excluding Featured
            let filmProdRank = 1;
            const filmsWithRanks = filmsCandidates.map((c, i) => {
                const tmdbId = Number(c.tmdbId || c.id);
                const tmdbKey = `movie:${tmdbId}`;
                const isFilm = this.isCandidateForSection(c, 'films');
                const fresh = isFreshMovie(c);
                const inFeatured = featuredTmdbKeys.has(tmdbKey);
                let productRank = null;
                if (isFilm && fresh && !inFeatured) {
                    productRank = filmProdRank++;
                }
                return {
                    ...c,
                    tmdbId,
                    mediaType: 'movie',
                    section: getSemanticSection(c, 'films'),
                    tmdbRank: i + 1,
                    productRank
                };
            });

            // 3) Series: Live-action series (non-animation)
            let seriesProdRank = 1;
            const seriesWithRanks = seriesCandidates.map((c, i) => {
                const tmdbId = Number(c.tmdbId || c.id);
                const isSeries = this.isCandidateForSection(c, 'series');
                let productRank = null;
                if (isSeries) {
                    productRank = seriesProdRank++;
                }
                return {
                    ...c,
                    tmdbId,
                    mediaType: 'tv',
                    section: getSemanticSection(c, 'series'),
                    tmdbRank: i + 1,
                    productRank
                };
            });

            // 4) Cartoons: Non-Japanese animations
            let cartoonProdRank = 1;
            const cartoonsWithRanks = cartoonsCandidates.map((c, i) => {
                const tmdbId = Number(c.tmdbId || c.id);
                const isCartoon = this.isCandidateForSection(c, 'cartoons');
                let productRank = null;
                if (isCartoon) {
                    productRank = cartoonProdRank++;
                }
                return {
                    ...c,
                    tmdbId,
                    mediaType: c.mediaType || 'movie',
                    type: 'cartoon',
                    section: getSemanticSection(c, 'cartoons'),
                    tmdbRank: i + 1,
                    productRank
                };
            });

            // 5) Anime: Japanese animations
            let animeProdRank = 1;
            const animeWithRanks = animeCandidates.map((c, i) => {
                const tmdbId = Number(c.tmdbId || c.id);
                const isAnime = this.isCandidateForSection(c, 'anime');
                let productRank = null;
                if (isAnime) {
                    productRank = animeProdRank++;
                }
                return {
                    ...c,
                    tmdbId,
                    mediaType: c.mediaType || 'tv',
                    type: 'anime',
                    section: getSemanticSection(c, 'anime'),
                    tmdbRank: i + 1,
                    productRank
                };
            });

            // Featured candidates with ranks
            const featuredWithRanks = featuredCandidates.map((c, i) => {
                const tmdbId = Number(c.tmdbId || c.id);
                return {
                    ...c,
                    tmdbId,
                    mediaType: c.mediaType || 'movie',
                    section: i < 10 ? 'featured' : getSemanticSection(c, 'films'),
                    tmdbRank: i + 1,
                    productRank: i < 10 ? i + 1 : null
                };
            });

            // Step 2.1: Assemble all unique TMDB candidates for unified batch resolution with section, tmdbRank & productRank metadata
            const allCandidates = [
                ...featuredWithRanks,
                ...filmsWithRanks,
                ...seriesWithRanks,
                ...cartoonsWithRanks,
                ...animeWithRanks
            ].filter(c => !c.adult);

            let mappingResults = new Map();
            if (allCandidates.length > 0 && mappingService) {
                console.log(`[HomeCacheService] Resolving ${allCandidates.length} TMDB candidates via IdMappingService...`);
                mappingResults = await mappingService.resolveBatch(allCandidates, { kinopoiskService });
            }

            // Identity metrics tracking for Home mapping observability
            const identityMetrics = {
                verifiedFull: 0,
                verifiedDraftRecovered: 0,
                unverifiedRejected: 0,
                trueNotFound: 0
            };

            // Helper to enrich candidates against mappingResults
            const buildResolvedSection = (candidates, defaultType = 'movie') => {
                const resolved = [];
                const seenKpIds = new Set();

                for (const item of candidates) {
                    const tmdbId = Number(item.tmdbId || item.id);
                    const mediaType = mappingService ? mappingService.normalizeMediaType(item.mediaType || item.type || defaultType) : (defaultType === 'movie' ? 'movie' : 'tv');
                    const key = mappingService ? mappingService.buildKey(mediaType, tmdbId) : `${mediaType}:${tmdbId}`;
                    const mapping = mappingResults.get(key);

                    if (mapping) {
                        if (mapping.status === 'not-found') {
                            identityMetrics.trueNotFound++;
                            continue;
                        }
                        if (mapping.status !== 'resolved' || !mapping.kinopoiskId) {
                            continue;
                        }

                        // Identity verification gate:
                        // Only VERIFIED or legacy resolved mappings are accepted on Home
                        if (mapping.identityStatus && mapping.identityStatus !== 'VERIFIED') {
                            identityMetrics.unverifiedRejected++;
                            continue;
                        }

                        const kpId = Number(mapping.kinopoiskId);
                        if (Number.isInteger(kpId) && kpId > 0 && !seenKpIds.has(kpId)) {
                            seenKpIds.add(kpId);

                            if (mapping.metadataQuality === 'DRAFT' || mapping.isDraft) {
                                identityMetrics.verifiedDraftRecovered++;
                            } else {
                                identityMetrics.verifiedFull++;
                            }

                            resolved.push({
                                kinopoiskId: kpId,
                                tmdbId: item.tmdbId || null,
                                name: item.name || item.title || '',
                                alternativeName: item.alternativeName || item.originalTitle || item.original_title || item.original_name || '',
                                englishTitle: item.englishTitle || item.nameEn || item.englishName || item.originalTitle || item.original_title || item.original_name || item.alternativeName || '',
                                posterUrl: item.posterUrl || '',
                                backdrop: item.backdrop || '',
                                year: item.year || null,
                                releaseDate: item.releaseDate || null,
                                description: item.description || '',
                                kpRating: item.kpRating || null,
                                ratingTmdb: item.ratingTmdb || null,
                                imdbRating: item.imdbRating || null,
                                voteCount: item.voteCount || 0,
                                genreIds: item.genreIds || item.genre_ids || [],
                                originalLanguage: item.originalLanguage || item.original_language || '',
                                originCountry: item.originCountry || item.origin_country || [],
                                mediaType: item.mediaType || mediaType,
                                type: item.type || defaultType,
                                isTmdbOnly: false,
                                source: 'tmdb'
                            });
                        }
                    }
                }
                return resolved;
            };

            // Semantic Gate tracking for diagnostic tracing
            const semanticGateTrace = {
                films: { accepted: 0, rejectedCartoon: 0, rejectedAnime: 0, rejectedUnknown: 0 },
                series: { accepted: 0, rejectedCartoon: 0, rejectedAnime: 0, rejectedUnknown: 0 },
                cartoons: { accepted: 0, rejectedNonAnim: 0, rejectedAnime: 0, rejectedUnknown: 0 },
                anime: { accepted: 0, rejectedNonAnime: 0, rejectedUnknown: 0 }
            };

            // Step 3: Category-Aware Kinopoisk direct discovery supplement ONLY for deficit
            const supplementSection = async (currentList, expectedCategory, targetCount, fetchFn, excludedKpIds = new Set()) => {
                const deficit = targetCount - currentList.length;
                if (deficit <= 0 || typeof fetchFn !== 'function') {
                    return currentList;
                }

                try {
                    const fetchLimit = Math.min(targetCount, deficit + 3);
                    const kpItems = await fetchFn(fetchLimit);

                    const seenKpIds = new Set([
                        ...currentList.map(c => Number(c?.kinopoiskId)).filter(id => Number.isInteger(id) && id > 0),
                        ...[...excludedKpIds].map(id => Number(id)).filter(id => Number.isInteger(id) && id > 0)
                    ]);

                    const sectionKey = expectedCategory === 'film' ? 'films'
                        : (expectedCategory === 'series' ? 'series'
                        : (expectedCategory === 'cartoon' ? 'cartoons'
                        : (expectedCategory === 'anime' ? 'anime' : 'featured')));

                    for (const item of (kpItems || [])) {
                        const kpId = Number(item?.kinopoiskId);
                        if (Number.isInteger(kpId) && kpId > 0 && !seenKpIds.has(kpId)) {
                            // Ensure item has proper type fallback for category matching
                            const fallbackType = expectedCategory === 'film' ? 'movie' : (expectedCategory === 'series' ? 'tv-series' : (expectedCategory === 'cartoon' ? 'cartoon' : 'anime'));
                            const itemWithType = { ...item, type: item.type || fallbackType };

                            // Enforce strict category gate on supplement items (reject 'unknown' or mismatched categories)
                            if (expectedCategory && !this.isCandidateForSection(itemWithType, sectionKey)) {
                                continue;
                            }

                            seenKpIds.add(kpId);
                            globalThis.quotaTracker?.track('HomeCacheService', 'network');
                            currentList.push({
                                ...itemWithType,
                                kinopoiskId: kpId,
                                source: 'kinopoisk-supplement'
                            });
                            if (currentList.length >= targetCount) {
                                break;
                            }
                        }
                    }
                } catch (e) {
                    console.warn(`[HomeCacheService] Supplement for ${expectedCategory} failed:`, e.message);
                }

                return currentList.slice(0, targetCount);
            };

            // Track used Kinopoisk IDs across dedicated sections to guarantee cross-section isolation
            const usedKpIds = new Set();

            // 1. Featured Section (Trending headliners - up to 10)
            const allResolvedFeatured = buildResolvedSection(featuredCandidates, 'movie');
            let featured = [];
            const featuredKpIds = new Set();
            for (const card of allResolvedFeatured) {
                if (!featuredKpIds.has(card.kinopoiskId)) {
                    featuredKpIds.add(card.kinopoiskId);
                    featured.push(card);
                    if (featured.length >= SECTION_TARGETS.featured) break;
                }
            }

            if (featured.length < SECTION_TARGETS.featured && typeof kinopoiskService.getFeaturedMovies === 'function') {
                featured = await supplementSection(
                    featured,
                    null, // Featured can be mixed
                    SECTION_TARGETS.featured,
                    (limit) => kinopoiskService.getFeaturedMovies(limit, { forceKpOnly: true })
                );
                featured.forEach(c => featuredKpIds.add(c.kinopoiskId));
            }

            // 2. Films Section: Strictly live-action movies, fresh, excluding Featured & usedKpIds
            const allResolvedFilms = buildResolvedSection(filmsCandidates, 'movie');
            let films = [];
            for (const card of allResolvedFilms) {
                const cat = this.classifyMedia(card);
                if (cat === 'cartoon') semanticGateTrace.films.rejectedCartoon++;
                else if (cat === 'anime') semanticGateTrace.films.rejectedAnime++;
                else if (cat === 'unknown') semanticGateTrace.films.rejectedUnknown++;

                if (this.isCandidateForSection(card, 'films') && isFreshMovie(card) && !featuredKpIds.has(card.kinopoiskId) && !usedKpIds.has(card.kinopoiskId)) {
                    usedKpIds.add(card.kinopoiskId);
                    films.push(card);
                    semanticGateTrace.films.accepted++;
                    if (films.length >= SECTION_TARGETS.films) break;
                }
            }

            // Fresh TMDB discover/movie fallback for Films deficit
            const MAX_TMDB_DISCOVER_PAGES = 3;
            let currentDiscoverPage = 1;
            while (films.length < SECTION_TARGETS.films && currentDiscoverPage <= MAX_TMDB_DISCOVER_PAGES && tmdb && typeof tmdb.getFreshMovies === 'function') {
                try {
                    const nextCandidates = await tmdb.getFreshMovies(currentDiscoverPage, {
                        withoutGenres: 16,
                        minReleaseDate: minFilmsReleaseDate
                    });
                    if (!Array.isArray(nextCandidates) || nextCandidates.length === 0) break;

                    const existingTmdbIds = new Set(films.map(f => f.tmdbId).filter(Boolean));
                    const unmapped = nextCandidates.filter(c => c.tmdbId && !existingTmdbIds.has(c.tmdbId));
                    if (unmapped.length === 0) {
                        currentDiscoverPage++;
                        continue;
                    }

                    const movieCandidates = unmapped.map(c => ({ ...c, mediaType: 'movie' }));
                    const nextMappingResults = mappingService ? await mappingService.resolveBatch(movieCandidates, { kinopoiskService }) : new Map();

                    for (const item of movieCandidates) {
                        if (!this.isCandidateForSection(item, 'films') || !isFreshMovie(item)) continue;

                        const mediaType = mappingService ? mappingService.normalizeMediaType(item.mediaType || 'movie') : 'movie';
                        const key = mappingService ? mappingService.buildKey(mediaType, item.tmdbId) : `${mediaType}:${item.tmdbId}`;
                        const mapping = nextMappingResults.get(key);

                        if (mapping && mapping.status === 'resolved' && mapping.kinopoiskId) {
                            const kpId = Number(mapping.kinopoiskId);
                            if (Number.isInteger(kpId) && kpId > 0 && !featuredKpIds.has(kpId) && !usedKpIds.has(kpId)) {
                                const cardObj = {
                                    kinopoiskId: kpId,
                                    tmdbId: item.tmdbId || null,
                                    name: item.name || item.title || '',
                                    alternativeName: item.alternativeName || item.originalTitle || item.original_title || item.original_name || '',
                                    englishTitle: item.englishTitle || item.nameEn || item.englishName || item.originalTitle || item.original_title || item.original_name || item.alternativeName || '',
                                    posterUrl: item.posterUrl || '',
                                    backdrop: item.backdrop || '',
                                    year: item.year || null,
                                    releaseDate: item.releaseDate || null,
                                    description: item.description || '',
                                    kpRating: item.kpRating || null,
                                    ratingTmdb: item.ratingTmdb || null,
                                    imdbRating: item.imdbRating || null,
                                    voteCount: item.voteCount || 0,
                                    genreIds: item.genreIds || item.genre_ids || [],
                                    originalLanguage: item.originalLanguage || item.original_language || '',
                                    originCountry: item.originCountry || item.origin_country || [],
                                    mediaType: 'movie',
                                    type: 'movie',
                                    isTmdbOnly: false,
                                    source: 'tmdb'
                                };

                                if (this.isCandidateForSection(cardObj, 'films')) {
                                    usedKpIds.add(kpId);
                                    films.push(cardObj);
                                    semanticGateTrace.films.accepted++;
                                    if (films.length >= SECTION_TARGETS.films) break;
                                }
                            }
                        }
                    }
                } catch (e) {
                    console.warn(`[HomeCacheService] Fresh TMDB discover fallback (page ${currentDiscoverPage}) failed:`, e.message);
                    break;
                }
                currentDiscoverPage++;
            }

            // 3. Series Section: Strictly live-action TV series
            const allResolvedSeries = buildResolvedSection(seriesCandidates, 'tv-series');
            let series = [];
            for (const card of allResolvedSeries) {
                const cat = this.classifyMedia(card);
                if (cat === 'cartoon') semanticGateTrace.series.rejectedCartoon++;
                else if (cat === 'anime') semanticGateTrace.series.rejectedAnime++;
                else if (cat === 'unknown') semanticGateTrace.series.rejectedUnknown++;

                if (this.isCandidateForSection(card, 'series') && !usedKpIds.has(card.kinopoiskId)) {
                    usedKpIds.add(card.kinopoiskId);
                    series.push(card);
                    semanticGateTrace.series.accepted++;
                    if (series.length >= SECTION_TARGETS.series) break;
                }
            }

            // 4. Cartoons Section: Non-Japanese Animation (movies + TV)
            const allResolvedCartoons = buildResolvedSection(cartoonsCandidates, 'cartoon');
            let cartoons = [];
            for (const card of allResolvedCartoons) {
                const cat = this.classifyMedia(card);
                if (cat === 'anime') semanticGateTrace.cartoons.rejectedAnime++;
                else if (cat === 'film' || cat === 'series') semanticGateTrace.cartoons.rejectedNonAnim++;
                else if (cat === 'unknown') semanticGateTrace.cartoons.rejectedUnknown++;

                if (this.isCandidateForSection(card, 'cartoons') && !usedKpIds.has(card.kinopoiskId)) {
                    usedKpIds.add(card.kinopoiskId);
                    cartoons.push(card);
                    semanticGateTrace.cartoons.accepted++;
                    if (cartoons.length >= SECTION_TARGETS.cartoons) break;
                }
            }

            // 5. Anime Section: Japanese Animation (movies + TV)
            const allResolvedAnime = buildResolvedSection(animeCandidates, 'anime');
            let anime = [];
            for (const card of allResolvedAnime) {
                const cat = this.classifyMedia(card);
                if (cat !== 'anime' && cat !== 'unknown') semanticGateTrace.anime.rejectedNonAnime++;
                else if (cat === 'unknown') semanticGateTrace.anime.rejectedUnknown++;

                if (this.isCandidateForSection(card, 'anime') && !usedKpIds.has(card.kinopoiskId)) {
                    usedKpIds.add(card.kinopoiskId);
                    anime.push(card);
                    semanticGateTrace.anime.accepted++;
                    if (anime.length >= SECTION_TARGETS.anime) break;
                }
            }

            // Kinopoisk supplement for remaining deficits (with category validation)
            if (films.length < SECTION_TARGETS.films) {
                films = await supplementSection(
                    films,
                    'film',
                    SECTION_TARGETS.films,
                    (limit) => kinopoiskService.getPopularMovies({ type: 'movie', limit, allTime: false }),
                    new Set([...featuredKpIds, ...usedKpIds])
                );
                films.forEach(c => usedKpIds.add(c.kinopoiskId));
            }
            if (series.length < SECTION_TARGETS.series) {
                series = await supplementSection(
                    series,
                    'series',
                    SECTION_TARGETS.series,
                    (limit) => kinopoiskService.getPopularMovies({ type: 'tv-series', limit, allTime: false }),
                    usedKpIds
                );
                series.forEach(c => usedKpIds.add(c.kinopoiskId));
            }
            if (cartoons.length < SECTION_TARGETS.cartoons) {
                cartoons = await supplementSection(
                    cartoons,
                    'cartoon',
                    SECTION_TARGETS.cartoons,
                    (limit) => kinopoiskService.getPopularMovies({ type: 'cartoon', limit, allTime: false }),
                    usedKpIds
                );
                cartoons.forEach(c => usedKpIds.add(c.kinopoiskId));
            }
            if (anime.length < SECTION_TARGETS.anime) {
                anime = await supplementSection(
                    anime,
                    'anime',
                    SECTION_TARGETS.anime,
                    (limit) => kinopoiskService.getPopularMovies({ type: 'anime', limit, allTime: false }),
                    usedKpIds
                );
                anime.forEach(c => usedKpIds.add(c.kinopoiskId));
            }

            console.log('[HomeCacheService] Identity Mapping Summary:', identityMetrics);
            console.log('[SemanticGate] Gate Trace Summary:', semanticGateTrace);

            // Step 4: Strict Invariant Filter: Every clickable card MUST have a positive integer kinopoiskId
            const isValidCard = (c) => Boolean(c) && Number.isInteger(Number(c.kinopoiskId)) && Number(c.kinopoiskId) > 0;

            const discoveryPayload = {
                featured: featured.filter(isValidCard),
                films: films.filter(isValidCard),
                series: series.filter(isValidCard),
                cartoons: cartoons.filter(isValidCard),
                anime: anime.filter(isValidCard),
                shows: anime.filter(isValidCard) // Backward-compatibility alias
            };

            const isUsable = this._isUsableDiscoveryPayload(discoveryPayload);

            if (isUsable) {
                await this._saveRawCache(discoveryPayload, cacheKey);
                console.log('[HomeCacheService] Semantic discovery refresh completed successfully. Resolved counts:', {
                    featured: discoveryPayload.featured.length,
                    films: discoveryPayload.films.length,
                    series: discoveryPayload.series.length,
                    cartoons: discoveryPayload.cartoons.length,
                    anime: discoveryPayload.anime.length
                });
            } else {
                console.warn('[HomeCacheService] Discovery refresh yielded unusable/unhealthy payload. Existing cache preserved.');
            }

            return discoveryPayload;
        } catch (error) {
            console.error('[HomeCacheService] Error refreshing discovery data:', error);
            throw error;
        } finally {
            this.isRefreshing = false;
        }
    }

    /**
     * Invalidate and remove home discovery cache
     */
    async clearCache() {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            return new Promise((resolve) => {
                chrome.storage.local.remove([
                    this.CACHE_KEY, this.TMDB_ONLY_CACHE_KEY, this._tmdbOnlyCacheKey('en-US'),
                    this._chartMatchesKey('ru-RU'), this._chartMatchesKey('en-US'),
                    ...LEGACY_TMDB_ONLY_CACHE_KEYS
                ], () => {
                    console.log('[HomeCacheService] Discovery cache cleared');
                    resolve();
                });
            });
        }
    }

    _isCacheValid(timestamp) {
        if (!timestamp) return false;
        return (Date.now() - timestamp) < this.CACHE_DURATION;
    }

    async _getRawCache(cacheKey = this.CACHE_KEY) {
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
            return null;
        }

        return new Promise((resolve) => {
            chrome.storage.local.get([cacheKey], (result) => {
                resolve(result ? result[cacheKey] : null);
            });
        });
    }

    async _saveRawCache(data, cacheKey = this.CACHE_KEY, timestamp = Date.now()) {
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
            return;
        }

        // Pass the original timestamp when patching a payload, so the patch
        // does not extend its freshness.
        const cacheObject = {
            timestamp,
            version: '3.0',
            data: data
        };

        return new Promise((resolve) => {
                chrome.storage.local.set({ [cacheKey]: cacheObject }, () => {
                resolve();
            });
        });
    }
}

// Export for environments
if (typeof module !== 'undefined' && module.exports) {
    module.exports = HomeCacheService;
}
if (typeof window !== 'undefined') {
    window.HomeCacheService = HomeCacheService;
}
if (typeof globalThis !== 'undefined') {
    globalThis.HomeCacheService = HomeCacheService;
}
