/**
 * HomeChartsService - charts of what people actually watch, for Home's ranking.
 *
 * TMDB's trending lists measure activity on TMDB (page views, votes, watchlists),
 * so they also rise for films nobody can watch yet. These sources count an
 * audience instead:
 *  - Ex-FS, an online cinema the player already uses as a source: the «Популярные»
 *    tabs of its front page order films, series and cartoons by views over 90 days;
 *  - Shikimori: anime airing now, ordered by how many people keep it in their lists;
 *  - AniList: anime airing now, ordered by its trending score (recent activity).
 * Anime IDs become TMDB IDs through arm.haglund.dev.
 *
 * Every source is optional: a failed, slow or reshaped one returns its last good
 * copy (up to three days old) or null, never throws, and is not asked again for
 * twenty minutes. HomeCacheService then ranks without it.
 */
class HomeChartsService {
    static CACHE_PREFIX = 'home_charts_v1_';
    static FRESH_MS = 3 * 60 * 60 * 1000;
    static STALE_MS = 3 * 24 * 60 * 60 * 1000;
    static RETRY_MS = 20 * 60 * 1000;
    static TIMEOUT_MS = 8000;
    static EXFS_URL = 'https://ex-fs.net/';
    static EXFS_SECTIONS = Object.freeze({ '/film/': 'films', '/serials/': 'series', '/multfilm/': 'cartoons' });
    static EXFS_POPULAR_TAB = 'Популярные';
    static SHIKIMORI_URL = 'https://shikimori.io/api/animes?order=popularity&status=ongoing&limit=50';
    static ANILIST_URL = 'https://graphql.anilist.co';
    static ANILIST_QUERY = 'query ($perPage: Int) { Page(page: 1, perPage: $perPage) { media(type: ANIME, sort: TRENDING_DESC, status: RELEASING, isAdult: false, format_in: [TV, TV_SHORT, ONA]) { id idMal startDate { year } } } }';
    // No `include` filter: with one the service answers null for rows asked by another source.
    static ARM_URL = 'https://arm.haglund.dev/api/v2/ids';
    static ANIME_CHART_SIZE = 30;
    // A series that started longer ago than this airs all year round (One Piece,
    // Detective Conan); its new seasons are separate entries with their own date.
    static ANIME_MAX_AGE_YEARS = 2;
    // arm.haglund.dev rejects a whole batch holding an ID above this.
    static ARM_MAX_ID = 50000000;

    /**
     * @param {Object} [options]
     * @param {Function} [options.fetchImpl]
     * @param {Object} [options.storage] - chrome.storage.local-like
     * @param {() => number} [options.now]
     */
    constructor({ fetchImpl = null, storage = null, now = () => Date.now() } = {}) {
        this.fetchImpl = fetchImpl;
        this.storage = storage;
        this.now = now;
        this.inFlight = new Map();
    }

    /**
     * Views charts of the online cinema.
     * @returns {Promise<{films: Object[], series: Object[], cartoons: Object[]}|null>}
     *   Rows `{ id, titles, originals, year, views }` in chart order.
     */
    getViewCharts() {
        return this._cached('views', async () => {
            const html = await this._request(HomeChartsService.EXFS_URL, { responseType: 'text' });
            const charts = HomeChartsService.parseExFsHome(html);
            // A front page without the tabs is a redesign or a stub page, not an empty chart.
            if (charts.films.length < 5 && charts.series.length < 5) throw new Error('EXFS_CHART_MARKUP');
            return charts;
        });
    }

    /**
     * Anime airing now by audience, as TMDB TV IDs in chart order.
     * @returns {Promise<{shikimori: number[], anilist: number[]}|null>}
     */
    getAnimeChart() {
        return this._cached('anime', async () => {
            const [shikimoriRes, anilistRes] = await Promise.allSettled([this._loadShikimori(), this._loadAniList()]);
            const shikimori = shikimoriRes.status === 'fulfilled' ? shikimoriRes.value : [];
            const anilist = anilistRes.status === 'fulfilled' ? anilistRes.value : [];
            if (shikimori.length === 0 && anilist.length === 0) throw new Error('ANIME_CHARTS_UNAVAILABLE');

            const mapped = await this._mapToTmdb([...shikimori, ...anilist]);
            const chart = entries => [...new Set(entries.map(entry => mapped.get(HomeChartsService.armKey(entry))).filter(Boolean))];
            const result = { shikimori: chart(shikimori), anilist: chart(anilist) };
            if (result.shikimori.length === 0 && result.anilist.length === 0) throw new Error('ANIME_CHART_MAPPING_EMPTY');
            return result;
        });
    }

    /**
     * Read the «Популярные» tab of each front-page block.
     * @param {string} html
     * @returns {{films: Object[], series: Object[], cartoons: Object[]}}
     */
    static parseExFsHome(html) {
        const charts = { films: [], series: [], cartoons: [] };
        const ranker = HomeChartsService.ranker();
        const decode = text => (ranker ? ranker.decodeEntities(text) : String(text ?? '')).replace(/\s+/g, ' ').trim();
        const blocks = String(html || '').split('<div class="mtabs">').slice(1);
        for (const block of blocks) {
            const panes = block.split(/<div class="mtabs-pane"/);
            const head = panes.shift();
            const section = HomeChartsService.EXFS_SECTIONS[(head.match(/<a href="([^"]+)" class="btn/) || [])[1]];
            if (!section) continue;
            const tabs = [...head.matchAll(/role="tab"[^>]*>([^<]*)</g)].map(match => decode(match[1]));
            const pane = panes[tabs.indexOf(HomeChartsService.EXFS_POPULAR_TAB)];
            if (!pane) continue;

            const seen = new Set();
            for (const card of pane.split('<div class="MiniPost">').slice(1)) {
                const href = (card.match(/<a href="([^"]+)" class="MiniPostPoster"/) || [])[1] || '';
                const title = decode((card.match(/class="MiniPostName">\s*<a[^>]*title="([^"]*)"/) || [])[1]);
                const original = decode((card.match(/class="CardOrig"[^>]*title="([^"]*)"/) || [])[1]);
                const year = Number((card.match(/class="CardYear">\s*(\d{4})/) || [])[1]) || 0;
                const views = Number(((card.match(/glyphicon-eye-open"><\/span>([\d\s]+)/) || [])[1] || '').replace(/\D/g, '')) || 0;
                let id = href;
                try { id = new URL(href, HomeChartsService.EXFS_URL).pathname; } catch { /* keep the raw link */ }
                if (!id || !title || !year || seen.has(id)) continue;
                seen.add(id);
                const split = text => text.split(/\s+\/\s+/).map(part => part.trim()).filter(Boolean);
                charts[section].push({ id, titles: split(title), originals: split(original), year, views });
            }
        }
        return charts;
    }

    static ranker() {
        if (typeof HomePopularityRanker !== 'undefined') return HomePopularityRanker;
        if (typeof require !== 'undefined') {
            try { return require('../utils/HomePopularityRanker.js'); } catch { return null; }
        }
        return null;
    }

    static armKey(entry) {
        return `${entry.source}:${entry.id}`;
    }

    async _loadShikimori() {
        const list = await this._request(HomeChartsService.SHIKIMORI_URL);
        const minYear = new Date(this.now()).getFullYear() - HomeChartsService.ANIME_MAX_AGE_YEARS;
        return (Array.isArray(list) ? list : [])
            .filter(anime => (anime?.kind === 'tv' || anime?.kind === 'ona')
                && Number(String(anime.aired_on || '').slice(0, 4)) >= minYear)
            .map(anime => ({ source: 'myanimelist', id: Number(anime.id) }))
            .filter(entry => Number.isSafeInteger(entry.id) && entry.id > 0)
            .slice(0, HomeChartsService.ANIME_CHART_SIZE);
    }

    async _loadAniList() {
        const body = await this._request(HomeChartsService.ANILIST_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ query: HomeChartsService.ANILIST_QUERY, variables: { perPage: 50 } })
        });
        const minYear = new Date(this.now()).getFullYear() - HomeChartsService.ANIME_MAX_AGE_YEARS;
        return (Array.isArray(body?.data?.Page?.media) ? body.data.Page.media : [])
            .filter(media => Number(media?.startDate?.year) >= minYear)
            // Shikimori's IDs are MyAnimeList's, so one title counts once in both charts.
            .map(media => (Number(media.idMal) > 0
                ? { source: 'myanimelist', id: Number(media.idMal) }
                : { source: 'anilist', id: Number(media.id) }))
            .filter(entry => Number.isSafeInteger(entry.id) && entry.id > 0)
            .slice(0, HomeChartsService.ANIME_CHART_SIZE);
    }

    /**
     * @param {Array<{source: string, id: number}>} entries
     * @returns {Promise<Map<string, number>>} `source:id` -> TMDB TV ID
     */
    async _mapToTmdb(entries) {
        const unique = [...new Map(entries
            .filter(entry => entry.id <= HomeChartsService.ARM_MAX_ID)
            .map(entry => [HomeChartsService.armKey(entry), entry])).values()];
        const mapped = new Map();
        if (unique.length === 0) return mapped;
        const answer = await this._request(HomeChartsService.ARM_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(unique.map(entry => ({ [entry.source]: entry.id })))
        });
        (Array.isArray(answer) ? answer : []).forEach((row, index) => {
            const tmdbId = Number(row?.themoviedb);
            // Films live in TMDB's other namespace; the chart is of series.
            if (!unique[index] || String(row?.media || '').toUpperCase() === 'MOVIE') return;
            if (Number.isSafeInteger(tmdbId) && tmdbId > 0) mapped.set(HomeChartsService.armKey(unique[index]), tmdbId);
        });
        return mapped;
    }

    /**
     * No cookies go out: the charts are public and the request must not touch
     * the user's session on the site.
     */
    async _request(url, { responseType = 'json', ...init } = {}) {
        const fetchImpl = this.fetchImpl || globalThis.fetch;
        const response = await fetchImpl(url, {
            credentials: 'omit',
            cache: 'no-store',
            ...init,
            signal: AbortSignal.timeout(HomeChartsService.TIMEOUT_MS)
        });
        if (!response.ok) {
            const error = new Error(`HTTP ${response.status}`);
            error.httpStatus = response.status;
            throw error;
        }
        return responseType === 'text' ? response.text() : response.json();
    }

    /**
     * Fresh copy, else a new answer, else the last good copy while it is not too old.
     * Concurrent callers (the Russian and the English refresh) share one request.
     */
    _cached(name, load) {
        if (!this.inFlight.has(name)) {
            const promise = this._resolve(name, load).finally(() => this.inFlight.delete(name));
            this.inFlight.set(name, promise);
        }
        return this.inFlight.get(name);
    }

    async _resolve(name, load) {
        const key = `${HomeChartsService.CACHE_PREFIX}${name}`;
        const cached = await this._read(key);
        const now = this.now();
        const age = now - Number(cached?.fetchedAt || 0);
        const stale = cached?.data && age >= 0 && age < HomeChartsService.STALE_MS ? cached.data : null;
        if (stale && age < HomeChartsService.FRESH_MS) return stale;
        if (now - Number(cached?.failedAt || 0) < HomeChartsService.RETRY_MS) return stale;
        try {
            const data = await load();
            await this._write(key, { fetchedAt: this.now(), data });
            return data;
        } catch (error) {
            console.warn(`[HomeChartsService] ${name} chart is unavailable:`, error?.message || error);
            globalThis.TelemetryService?.recordApiError?.({
                provider: `home-chart-${name}`,
                httpStatus: error?.httpStatus || null,
                reason: error?.httpStatus ? 'http' : (error?.name === 'TimeoutError' ? 'timeout' : 'network'),
                message: error?.message || ''
            });
            await this._write(key, { ...(cached || {}), failedAt: this.now() });
            return stale;
        }
    }

    _storage() {
        return this.storage || (typeof chrome !== 'undefined' ? chrome.storage?.local : null) || null;
    }

    async _read(key) {
        try {
            const stored = await this._storage()?.get([key]);
            return stored?.[key] || null;
        } catch {
            return null;
        }
    }

    async _write(key, value) {
        try {
            await this._storage()?.set({ [key]: value });
        } catch {
            // The copy is an optimization only.
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = HomeChartsService;
}
if (typeof window !== 'undefined') {
    window.HomeChartsService = HomeChartsService;
}
