/**
 * KodikParser - Direct Kodik provider by Kinopoisk ID (`v1.kod-api.com/get-player`).
 *
 * Resolves anime, doramas, Asian series, cartoons and films directly by
 * `kinopoiskId` without scraping a third-party site, then extracts seasons,
 * episodes and translations from the Kodik embed page and resolves direct HLS
 * manifests via `KodikStreamResolver`. Falls back to the Kodik iframe if
 * stream resolution fails.
 *
 * The public player token is kept in `chrome.storage.local` (`kodikApiTokenV1`)
 * and refreshed from `https://kodik-add.com/add-players.min.js` only on 401/403.
 *
 * @extends NativeStreamParser
 */

const KODIK_API_HOST = 'https://v1.kod-api.com';
const KODIK_TOKEN_SCRIPT_URL = 'https://kodik-add.com/add-players.min.js';
const KODIK_TOKEN_STORAGE_KEY = 'kodikApiTokenV1';
const KODIK_DEFAULT_TOKEN = '447d179e875efe44217f20d1ee2146be';
const KODIK_TOKEN_REFRESH_GAP_MS = 6 * 60 * 60 * 1000;
const KODIK_MISS_TTL_MS = 5 * 60 * 1000;
const KODIK_MISS_LIMIT = 200;
const KODIK_PAGE_CACHE_TTL_MS = 10 * 60 * 1000;
const KODIK_SOURCE_TYPE = 'kodik-direct';
const KODIK_RESOLVED_OPTION = '_kodikResolved';

const KodikTokenStore = {
    token: KODIK_DEFAULT_TOKEN,
    refreshedAt: 0,
    loading: null,
    refreshing: null,

    load() {
        this.loading ||= (async () => {
            try {
                const stored = await globalThis.chrome?.storage?.local?.get?.(KODIK_TOKEN_STORAGE_KEY);
                const data = stored?.[KODIK_TOKEN_STORAGE_KEY];
                if (typeof data?.token === 'string' && /^[a-f0-9]{16,64}$/i.test(data.token)) {
                    this.token = data.token;
                }
                if (Number.isFinite(Number(data?.refreshedAt)) && Number(data.refreshedAt) <= Date.now()) {
                    this.refreshedAt = Number(data.refreshedAt);
                }
            } catch { /* Built-in token stays active. */ }
        })();
        return this.loading;
    },

    async save() {
        try {
            await globalThis.chrome?.storage?.local?.set?.({
                [KODIK_TOKEN_STORAGE_KEY]: { token: this.token, refreshedAt: this.refreshedAt }
            });
        } catch { /* Memory still holds the token. */ }
    },

    refresh(fetchImpl) {
        if (this.refreshing) return this.refreshing;
        if (Date.now() - this.refreshedAt < KODIK_TOKEN_REFRESH_GAP_MS) return Promise.resolve(false);
        this.refreshedAt = Date.now();
        this.refreshing = (async () => {
            try {
                await this.save();
                const response = await fetchImpl(KODIK_TOKEN_SCRIPT_URL, {
                    credentials: 'omit',
                    referrerPolicy: 'no-referrer'
                });
                if (!response.ok) return false;
                const text = await response.text();
                const match = text.match(/token\s*=\s*["']([a-f0-9]{16,64})["']/i);
                if (!match || match[1] === this.token) return false;
                this.token = match[1];
                await this.save();
                return true;
            } catch {
                return false;
            } finally {
                this.refreshing = null;
            }
        })();
        return this.refreshing;
    }
};

class KodikParser extends NativeStreamParser {
    constructor() {
        super({
            id: 'kodik',
            name: 'Kodik',
            baseUrl: KODIK_API_HOST
        });
        /** @private @type {Map<string, number>} */
        this._misses = new Map();
        /** @private @type {Map<string, {data: Object, timestamp: number}>} */
        this._pageCache = new Map();
        /** @private @type {Map<string, Promise<Object>>} */
        this._pageInFlight = new Map();
        /** @private @type {KodikStreamResolver|null} */
        this._streamResolver = null;
        /** @private @type {number} */
        this._renderSequence = 0;
    }

    getSupportedTypes() {
        return ['anime', 'anime-film', 'series', 'tv-series', 'mini-series', 'animated-series', 'tv-show', 'cartoon', 'movie', 'film'];
    }

    getPlayerType() {
        return 'video';
    }

    getSearchCacheKey(_title, _year, options = {}) {
        const kp = KodikParser.kinopoiskId(options?.kinopoiskId) || '';
        const season = Number.isInteger(Number(options?.seasonNumber)) && Number(options.seasonNumber) > 0
            ? `_s${Number(options.seasonNumber)}`
            : '';
        return `kodik_kp_${kp}${season}`;
    }

    // ─── BaseParserService Contract ───────────────────────────────────

    async search(title, _year, options = {}) {
        const id = KodikParser.kinopoiskId(options?.kinopoiskId);
        if (!id) return null;
        const seasonNumber = Number.isInteger(Number(options?.seasonNumber)) && Number(options.seasonNumber) > 0
            ? Number(options.seasonNumber)
            : null;
        const missKey = seasonNumber ? `${id}_s${seasonNumber}` : id;

        const missedAt = this._misses.get(missKey);
        if (missedAt && Date.now() - missedAt < KODIK_MISS_TTL_MS) return null;

        let payload = await this._queryGetPlayer(id, seasonNumber);
        if (!payload?.link && seasonNumber === 1) {
            payload = await this._queryGetPlayer(id, null);
        }
        if (!payload?.link) {
            if (this._misses.size >= KODIK_MISS_LIMIT) this._misses.delete(this._misses.keys().next().value);
            this._misses.set(missKey, Date.now());
            return null;
        }
        this._misses.delete(missKey);

        const embedUrl = KodikParser.normalizeEmbedUrl(payload.link);
        if (!embedUrl) return null;

        return {
            url: embedUrl,
            kinopoiskId: id,
            seasonNumber,
            title: String(title || ''),
            year: null,
            quality: payload.quality || null,
            translation: payload.translation || null,
            parserId: this.id,
            source: this.id,
            titleVerified: true
        };
    }

    async getVideoSources(searchResult) {
        const embedUrl = KodikParser.normalizeEmbedUrl(typeof searchResult === 'string' ? searchResult : searchResult?.url);
        if (!embedUrl) return [];
        const isSerial = /\/serial\/\d+\//.test(embedUrl);
        return [{
            name: this.name,
            url: embedUrl,
            type: KODIK_SOURCE_TYPE,
            parserId: this.id,
            isSerial,
            kinopoiskId: typeof searchResult === 'object' ? (searchResult.kinopoiskId || null) : null,
            seasonNumber: typeof searchResult === 'object' ? (searchResult.seasonNumber || null) : null,
            translation: typeof searchResult === 'object' ? (searchResult.translation || null) : null
        }];
    }

    async getSeasonEpisodeList(sources, seasonNumber) {
        const entry = (sources || []).find(s => s?.type === KODIK_SOURCE_TYPE);
        if (!entry?.isSerial) return null;
        try {
            const page = await this._entryPage(entry, Number(seasonNumber) || 1);
            if (!page?.episodes?.length) return null;
            return page.episodes.map(ep => ({ episodeNumber: ep.number, filler: false }));
        } catch {
            return null;
        }
    }

    clearCache() {
        super.clearCache();
        this._misses.clear();
        this._pageCache.clear();
        this._pageInFlight.clear();
        this._streamResolver?.clearCache?.();
    }

    // ─── Player Rendering & In-Place Switching ────────────────────────

    getStreamResolver() {
        if (this._streamResolver) return this._streamResolver;
        const Resolver = typeof KodikStreamResolver !== 'undefined'
            ? KodikStreamResolver
            : (typeof window !== 'undefined' ? window.KodikStreamResolver : null);
        if (typeof Resolver !== 'function') return null;
        this._streamResolver = new Resolver({
            fetch: (url, init) => this.fetchWithTimeout(url, init),
            settleManifests: true
        });
        return this._streamResolver;
    }

    async renderPlayer(container, sources, options = {}) {
        if (!container) return false;
        if (options[KODIK_RESOLVED_OPTION]) {
            return super.renderPlayer(container, sources, options);
        }

        const entry = (sources || []).find(s => s?.type === KODIK_SOURCE_TYPE);
        if (!entry?.url) return super.renderPlayer(container, sources, options);

        const renderId = ++this._renderSequence;
        const isCurrent = () => renderId === this._renderSequence
            && (!options.isRequestCurrent || options.isRequestCurrent());

        const seasonNumber = Number(options.season ?? options.resolvedSeasonNumber) || 1;
        const requestedEp = Number(options.episode ?? options.resolvedEpisodeNumber) || 1;
        const choiceRestored = this.restoreTitleChoice(options.movieId, isCurrent);

        let page;
        try {
            page = await this._entryPage(entry, seasonNumber);
        } catch (error) {
            console.warn(`[${this.name}] Page metadata load failed, falling back to iframe:`, error);
            return this._mountIframeFallback(container, entry.url, options);
        }
        await choiceRestored;
        if (page && isCurrent()) page = await this._pageInChosenDub(page, entry.isSerial ? requestedEp : null);
        if (!isCurrent()) return false;

        const activeEpisode = entry.isSerial
            ? (page?.episodes.find(ep => ep.number === requestedEp) || null)
            : null;

        if (!page || (entry.isSerial && page.episodes.length > 0 && !activeEpisode)) {
            this.unmountNativeBridge(container);
            return this.showMissingEpisode(container, options);
        }

        const targetEmbedUrl = activeEpisode ? activeEpisode.url : page.pageUrl;
        const streams = await this._resolveStreams(targetEmbedUrl);
        if (!isCurrent()) return false;

        if (streams.length === 0) {
            return this._mountIframeFallback(container, targetEmbedUrl, options);
        }

        const state = {
            sources,
            entry,
            page,
            kinopoiskId: entry.kinopoiskId || KodikParser.kinopoiskId(options.movieId),
            isSeries: entry.isSerial,
            // The page's season: Kodik may count it differently (`page.activeSeason`).
            seasonNumber,
            episodeNumber: activeEpisode ? activeEpisode.number : null,
            targetEmbedUrl,
            streams,
            stream: this.pickStream(streams),
            failures: new Map(),
            options: { ...options }
        };
        state.mountSources = this.buildMountSources(state);
        state.mountOptions = this.buildMountOptions(container, state);

        const rendered = await super.renderPlayer(container, state.mountSources, state.mountOptions);
        if (!rendered || !isCurrent()) return false;

        this.adoptMount(container, state);
        return true;
    }

    async applyEpisodeSelection(container, selection) {
        const state = container?.__nativeStreamState;
        const episodeNumber = Number(selection?.episodeNumber);
        if (!state?.isSeries || !Number.isFinite(episodeNumber)) return false;

        const renderId = ++this._renderSequence;
        const isCurrent = () => renderId === this._renderSequence && this.isMounted(container, state);

        const wantedSeason = Number(selection.seasonNumber ?? state.seasonNumber) || 1;
        let page = state.page;
        if (wantedSeason !== state.seasonNumber) {
            try {
                const inBox = page.seasons?.find(s => s.number === wantedSeason);
                if (inBox?.url) {
                    page = await this._fetchKodikPage(inBox.url);
                } else if (state.kinopoiskId) {
                    const nextPayload = await this._queryGetPlayer(state.kinopoiskId, wantedSeason);
                    const nextUrl = KodikParser.normalizeEmbedUrl(nextPayload?.link);
                    page = nextUrl ? await this._fetchKodikPage(nextUrl) : null;
                } else {
                    page = await this._loadSerialPageForSeason(page.pageUrl, wantedSeason);
                }
                if (page) page = await this._pageInChosenDub(page, episodeNumber);
            } catch {
                return false;
            }
            if (!isCurrent() || !page) return false;
        }

        const episode = page.episodes.find(ep => ep.number === episodeNumber);
        if (!episode) return false;
        if (episode.url === state.targetEmbedUrl && container.querySelector?.('video')) return true;

        const streams = await this._resolveStreams(episode.url);
        if (!isCurrent() || streams.length === 0) return false;

        state.page = page;
        state.seasonNumber = wantedSeason;
        state.episodeNumber = episode.number;
        state.targetEmbedUrl = episode.url;
        state.failures = new Map();
        this.takeStreams(container, state, streams);
        state.options = {
            ...state.options,
            season: wantedSeason,
            resolvedSeasonNumber: wantedSeason,
            episode: episode.number,
            resolvedEpisodeNumber: episode.number
        };
        state.mountSources = this.buildMountSources(state);
        state.mountOptions = this.buildMountOptions(container, state);

        const swapped = this.swapNativeStream(container, state, {
            startAt: Number(selection.initialTimestamp) || 0,
            play: true
        });
        if (!swapped) return false;
        this.mountNativeBridge(container, state);
        return true;
    }

    /**
     * Background pre-warm of the next episode's Kodik HLS manifest into
     * KodikStreamResolver's cache so «Следующая» / auto-next starts instantly.
     * @param {HTMLElement} container
     * @param {{seasonNumber?: number, episodeNumber: number}} selection
     * @returns {Promise<boolean>}
     */
    async prewarmEpisode(container, selection) {
        const state = container?.__nativeStreamState;
        const episodeNumber = Number(selection?.episodeNumber);
        if (!state?.isSeries || !Number.isFinite(episodeNumber)) return false;
        const episode = state.page?.episodes?.find(ep => ep.number === episodeNumber);
        if (!episode?.url || episode.url === state.targetEmbedUrl) return false;
        const streams = await this._resolveStreams(episode.url);
        return streams.length > 0;
    }

    /**
     * Plays another dub of the mounted film or episode from the same place. The list names the
     * pressed dub at once and goes back when it does not open; only a dub that opened is kept.
     * The playing dub, pressed again, drops the one still on its way.
     * @param {HTMLElement} container
     * @param {string} translationId
     * @returns {Promise<boolean>}
     */
    async switchNativeDub(container, translationId) {
        const state = container?.__nativeStreamState;
        const translation = state?.page?.translations?.find(t => t.id === String(translationId));
        if (!translation) return false;

        const renderId = ++this._renderSequence;
        const isCurrent = () => renderId === this._renderSequence && this.isMounted(container, state);
        const keep = () => {
            this._preferredTranslation = translation.id;
            this.persistTitlePreferences(state.options.movieId, { translationId: translation.id });
        };
        this._preferenceRevision += 1;
        if (translation.id === state.page.activeTranslationId) {
            keep();
            this.mountNativeBridge(container, state);
            return true;
        }
        container.querySelectorAll?.('[data-voiceover-option]').forEach(item => {
            item.classList.toggle('active', item.dataset.voiceoverOption === translation.id);
        });
        const refuse = message => {
            this.mountNativeBridge(container, state);
            window.Utils?.showToast?.(message, 'info');
            return false;
        };

        let page;
        try {
            page = await this._loadSerialPageForSeason(translation.url, state.page.activeSeason);
        } catch {
            if (!isCurrent()) return false;
            return refuse(this.text('dub_failed', 'Озвучка «{dub}» не открылась.', { dub: translation.name }));
        }
        if (!isCurrent()) return false;

        const episode = state.isSeries ? page?.episodes.find(ep => ep.number === state.episodeNumber) : null;
        if (state.isSeries && !episode) {
            return refuse(this.text('dub_without_episode', 'В озвучке «{dub}» этой серии нет.', { dub: translation.name }));
        }
        const targetUrl = episode ? episode.url : page.pageUrl;
        const streams = await this._resolveStreams(targetUrl);
        if (!isCurrent()) return false;

        keep();
        if (streams.length === 0) {
            return this._mountIframeFallback(container, targetUrl, state.options);
        }

        state.page = page;
        state.targetEmbedUrl = targetUrl;
        this.takeStreams(container, state, streams);
        this.changeStream(container, state, state.stream);
        return true;
    }

    dubsOf(state) {
        return state.page.translations.map(({ id, name }) => ({ id, name, isActive: id === state.page.activeTranslationId }));
    }

    /** @private */
    buildMountSources(state) {
        return [
            { name: this.name, url: state.stream.url, type: 'hls', parserId: this.id },
            { name: this.name, url: state.targetEmbedUrl, type: 'iframe', parserId: this.id }
        ];
    }

    /** @private */
    buildMountOptions(container, state) {
        return {
            ...state.options,
            pageVideo: state.isSeries ? 'series' : 'film',
            [KODIK_RESOLVED_OPTION]: true,
            onSourceFallback: info => {
                this.unmountNativeBridge(container);
                state.options.onSourceFallback?.(info);
            }
        };
    }

    /** @private */
    async _mountIframeFallback(container, embedUrl, options) {
        this.unmountNativeBridge(container);
        return super.renderPlayer(container, [{ name: this.name, url: embedUrl, type: 'iframe', parserId: this.id }], {
            ...options,
            [KODIK_RESOLVED_OPTION]: true
        });
    }

    // ─── Network & Parsing Helpers ────────────────────────────────────

    /** @private */
    async _queryGetPlayer(kinopoiskId, seasonNumber = null) {
        await KodikTokenStore.load();
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const seasonQuery = Number.isInteger(seasonNumber) && seasonNumber > 0 ? `&season=${seasonNumber}` : '';
            const url = `${KODIK_API_HOST}/get-player?token=${encodeURIComponent(KodikTokenStore.token)}&kinopoiskID=${encodeURIComponent(kinopoiskId)}${seasonQuery}`;
            const response = await this.fetchWithTimeout(url, {
                credentials: 'omit',
                referrerPolicy: 'no-referrer'
            });
            if (response.status === 401 || response.status === 403) {
                if (attempt === 0 && await KodikTokenStore.refresh((u, init) => this.fetchWithTimeout(u, init))) {
                    continue;
                }
                const tokenErr = BaseParserService.searchFailure('token', `Kodik rejected token (${response.status})`);
                tokenErr.status = response.status;
                throw tokenErr;
            }
            if (response.status === 404) return null;
            if (!response.ok) {
                const err = new Error(`Kodik get-player failed: ${response.status}`);
                err.status = response.status;
                throw err;
            }
            const data = await response.json();
            if (!data || data.found === false || data.allowed === 0 || !data.link) return null;
            return data;
        }
        return null;
    }

    /** @private */
    async _resolveStreams(embedUrl) {
        const resolver = this.getStreamResolver();
        if (!resolver) return [];
        try {
            return await resolver.resolve(embedUrl);
        } catch (error) {
            console.warn(`[${this.name}] Direct stream resolution failed:`, error);
            return [];
        }
    }

    /** The page of a season, or null when Kodik lists its seasons and this one is not among them. @private */
    async _loadSerialPageForSeason(pageUrl, seasonNumber) {
        const initial = await this._fetchKodikPage(pageUrl);
        if (!initial || !Number.isFinite(seasonNumber) || seasonNumber <= 0) return initial;
        if (initial.activeSeason === seasonNumber || initial.seasons.length === 0) return initial;
        const targetSeason = initial.seasons.find(s => s.number === seasonNumber);
        return targetSeason ? this._fetchKodikPage(targetSeason.url) : null;
    }

    /** A source's page for a season. The link Kodik gave for this very season is taken as it is. @private */
    async _entryPage(entry, seasonNumber) {
        if (!entry.isSerial) return this._fetchKodikPage(entry.url);
        return await this._loadSerialPageForSeason(entry.url, seasonNumber)
            || (entry.seasonNumber === seasonNumber ? this._fetchKodikPage(entry.url) : null);
    }

    /**
     * The same film or season in the dub the viewer chose. A dub without this episode (they come
     * out later) leaves the page as it is.
     * @param {Object} page
     * @param {number|null} episodeNumber - null for a film
     * @private
     */
    async _pageInChosenDub(page, episodeNumber) {
        const chosen = page.translations.find(item => item.id === this._preferredTranslation);
        if (!chosen || chosen.id === page.activeTranslationId) return page;
        try {
            const dubbed = await this._loadSerialPageForSeason(chosen.url, page.activeSeason);
            return episodeNumber == null || dubbed?.episodes.some(ep => ep.number === episodeNumber) ? dubbed : page;
        } catch {
            return page;
        }
    }

    /** @private */
    async _fetchKodikPage(pageUrl) {
        const normalized = KodikParser.normalizeEmbedUrl(pageUrl);
        if (!normalized) throw new Error('Invalid Kodik embed URL');

        const cached = this._pageCache.get(normalized);
        if (cached && Date.now() - cached.timestamp < KODIK_PAGE_CACHE_TTL_MS) return cached.data;
        const inFlight = this._pageInFlight.get(normalized);
        if (inFlight) return inFlight;

        const request = (async () => {
            try {
                const response = await this.fetchWithTimeout(normalized, {
                    credentials: 'omit',
                    referrerPolicy: 'no-referrer'
                });
                if (!response.ok) throw new Error(`Kodik page failed: ${response.status}`);
                const parsed = KodikParser.parseEmbedMetadata(await response.text(), normalized);
                this._pageCache.set(normalized, { data: parsed, timestamp: Date.now() });
                return parsed;
            } finally {
                if (this._pageInFlight.get(normalized) === request) this._pageInFlight.delete(normalized);
            }
        })();
        this._pageInFlight.set(normalized, request);
        return request;
    }

    // ─── Static Helpers ───────────────────────────────────────────────

    static kinopoiskId(value) {
        const id = typeof value === 'number' ? String(value) : value;
        return typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id) ? id : null;
    }

    static normalizeEmbedUrl(value) {
        try {
            const raw = String(value || '').trim();
            if (!raw) return null;
            const parsed = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
            const host = parsed.hostname.toLowerCase();
            if (host !== 'kodikplayer.com' && !host.endsWith('.kodikplayer.com')) return null;
            parsed.protocol = 'https:';
            return parsed.href;
        } catch {
            return null;
        }
    }

    /**
     * Parse translations, seasons and episodes from a Kodik embed page HTML.
     * @param {string} html
     * @param {string} pageUrl
     * @returns {{pageUrl: string, translations: Array, activeTranslationId: string|null, seasons: Array, activeSeason: number|null, episodes: Array}}
     */
    static parseEmbedMetadata(html, pageUrl) {
        const source = String(html || '');
        const origin = new URL(pageUrl).origin;

        const readOptions = boxClass => {
            const boxMatch = source.match(new RegExp(`<div\\s+class=["'][^"']*${boxClass}[^"']*["'][^>]*>[\\s\\S]*?<\\/div>`, 'i'));
            if (!boxMatch) return [];
            const options = [];
            const re = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
            let m;
            while ((m = re.exec(boxMatch[0])) !== null) {
                const attrs = m[1];
                const text = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
                const attr = name => {
                    const am = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
                    return am ? am[1] : null;
                };
                options.push({
                    value: attr('value'),
                    id: attr('data-id'),
                    hash: attr('data-hash'),
                    mediaId: attr('data-media-id'),
                    mediaHash: attr('data-media-hash'),
                    mediaType: attr('data-media-type'),
                    serialId: attr('data-serial-id'),
                    serialHash: attr('data-serial-hash'),
                    title: attr('data-title') || text,
                    selected: /\bselected\b/i.test(attrs),
                    text
                });
            }
            return options;
        };

        const transOpts = readOptions('(?:serial|movie)-translations-box');
        let activeTranslationId = null;
        const translations = transOpts
            .filter(o => o.mediaId && o.mediaHash)
            .map(o => {
                const id = String(o.id || o.value || o.mediaId);
                if (o.selected) activeTranslationId = id;
                const mediaType = o.mediaType === 'video' ? 'video' : 'serial';
                return {
                    id,
                    name: o.title || o.text || id,
                    url: `${origin}/${mediaType}/${o.mediaId}/${o.mediaHash}/720p`
                };
            });

        const seasonOpts = readOptions('serial-seasons-box');
        let activeSeason = null;
        const seasons = seasonOpts
            .filter(o => o.serialId && o.serialHash)
            .map(o => {
                const number = Number.parseInt(o.value, 10);
                if (o.selected && Number.isFinite(number)) activeSeason = number;
                return {
                    number,
                    url: `${origin}/serial/${o.serialId}/${o.serialHash}/720p`
                };
            })
            .filter(s => Number.isFinite(s.number) && s.number > 0);

        const epOpts = readOptions('serial-series-box');
        const episodes = epOpts
            .filter(o => o.id && o.hash)
            .map((o, index) => {
                const number = Number.parseInt(o.value, 10) || (index + 1);
                return {
                    number,
                    id: o.id,
                    hash: o.hash,
                    title: o.title || `Серия ${number}`,
                    url: `${origin}/seria/${o.id}/${o.hash}/720p`
                };
            });

        return { pageUrl, translations, activeTranslationId, seasons, activeSeason, episodes };
    }
}

if (typeof window !== 'undefined') {
    window.KodikParser = KodikParser;
    window.KodikTokenStore = KodikTokenStore;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { KodikParser, KodikTokenStore };
}
