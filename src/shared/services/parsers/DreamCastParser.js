/**
 * DreamCastParser - Direct 1080p/720p HLS anime parser for dreamerscast.com.
 *
 * Searches via Dream Cast's JSON POST endpoint (`POST https://dreamerscast.com/`),
 * decodes the PlayerJS playlist on the release page and plays adaptive HLS
 * (`https://play.dreamerscast.com/hls/.../master.m3u8`) directly inside the
 * extension's own video player.
 *
 * @extends BaseParserService
 */
class DreamCastParser extends BaseParserService {
    constructor() {
        super({
            id: 'dreamcast',
            name: 'Dream Cast',
            baseUrl: 'https://dreamerscast.com',
            persistentSearchTTL: 12 * 60 * 60 * 1000
        });
        this.ownTitleMatching = true;
        this.handlesAltNameInternally = true;
        /** @private @type {Map<string, {data: Array<Object>, timestamp: number}>} */
        this._pageCache = new Map();
        /** @private @type {Map<string, Promise<Array<Object>>>} */
        this._pageInFlight = new Map();
        /** @private @type {number} */
        this._renderSequence = 0;
    }

    getSupportedTypes() {
        return ['anime'];
    }

    getPlayerType() {
        return 'video';
    }

    supportsMedia(movie, mediaType) {
        if (mediaType && this.supportsType(mediaType)) return true;
        if (movie?.type === 'anime' || movie?.type === 'anime-film') return true;
        if (DreamCastParser.hasAnimeGenre(movie)) return true;
        const classifier = typeof MediaClassifier !== 'undefined'
            ? MediaClassifier
            : (typeof window !== 'undefined' ? window.MediaClassifier : null);
        return typeof classifier?.isAnime === 'function' && classifier.isAnime(movie) === true;
    }

    getSearchCacheKey(title, year, options = {}) {
        const mediaType = options?.mediaType || 'any';
        const season = Number(options?.seasonNumber) || 1;
        return `dreamcast_${String(title || '').toLowerCase().trim()}_${year || ''}_${mediaType}_s${season}`;
    }

    toStoredSearchResult(result) {
        if (!result?.url) return null;
        return {
            url: result.url,
            releaseId: result.releaseId ?? null,
            title: String(result.title || ''),
            year: result.year ?? null,
            parserId: this.id,
            source: this.id,
            titleVerified: true
        };
    }

    // ─── BaseParserService Contract ───────────────────────────────────

    async search(title, year, options = {}) {
        if (!title && !options?.altName) return null;
        const seasonNumber = Number(options?.seasonNumber) || 1;
        const targetYear = Number(year) || null;
        const isMovie = options?.mediaType === 'movie' || options?.mediaType === 'film';
        const queries = DreamCastParser.buildTitleVariants(title, options?.altName);

        for (const query of queries) {
            const response = await this.fetchWithTimeout(`${this.baseUrl}/`, {
                method: 'POST',
                credentials: 'omit',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: `search=${encodeURIComponent(query)}&pageNumber=1&pageSize=16`
            });
            if (!response.ok) {
                const err = new Error(`Dream Cast search failed: ${response.status}`);
                err.status = response.status;
                throw err;
            }
            const payload = await response.json();
            const items = Array.isArray(payload?.releases) ? payload.releases : [];
            if (items.length === 0) continue;

            const match = DreamCastParser.pickBestRelease(items, queries, {
                year: targetYear,
                isMovie,
                seasonNumber
            });
            if (match?.url) {
                const fullUrl = match.url.startsWith('http')
                    ? match.url
                    : `${this.baseUrl}${match.url.startsWith('/') ? '' : '/'}${match.url}`;
                return {
                    url: fullUrl,
                    releaseId: Number(match.id) || null,
                    title: match.russian || match.original || String(title || ''),
                    year: Number(match.dateissue) || null,
                    parserId: this.id,
                    source: this.id,
                    titleVerified: true
                };
            }
        }
        return null;
    }

    async getVideoSources(searchResult) {
        const pageUrl = typeof searchResult === 'string' ? searchResult : searchResult?.url;
        if (!pageUrl || !DreamCastParser.isReleasePageUrl(pageUrl)) return [];
        return this._fetchReleaseEpisodes(pageUrl);
    }

    async getSeasonEpisodeList(sources) {
        const episodes = (sources || []).filter(s => s?.type === DREAMCAST_EPISODE_SOURCE_TYPE && !s.isMovie);
        if (episodes.length === 0) return null;
        return episodes.map(ep => ({ episodeNumber: ep.episodeNumber, filler: false }));
    }

    clearCache() {
        super.clearCache();
        this._pageCache.clear();
        this._pageInFlight.clear();
    }

    // ─── Player Rendering & In-Place Switching ────────────────────────

    async renderPlayer(container, sources, options = {}) {
        if (!container) return false;
        if (options[DREAMCAST_RESOLVED_OPTION]) {
            return super.renderPlayer(container, sources, options);
        }

        const episodes = (sources || []).filter(s => s?.type === DREAMCAST_EPISODE_SOURCE_TYPE);
        if (episodes.length === 0) return super.renderPlayer(container, sources, options);

        const renderId = ++this._renderSequence;
        const isCurrent = () => renderId === this._renderSequence
            && (!options.isRequestCurrent || options.isRequestCurrent());

        const isSeries = options.mediaType !== 'movie' && options.mediaType !== 'film' && !episodes[0].isMovie;
        const requestedEp = Number(options.episode ?? options.resolvedEpisodeNumber);
        const episode = isSeries && Number.isFinite(requestedEp) && requestedEp > 0
            ? episodes.find(ep => ep.episodeNumber === requestedEp)
            : episodes[0];

        if (!episode) {
            container.innerHTML = `<div class="video-placeholder"><span>Серия ${DreamCastParser.escapeHtml(requestedEp)} недоступна на Dream Cast</span></div>`;
            delete container.__dreamcastNativeState;
            return false;
        }

        const state = {
            sources,
            episodes,
            episode,
            isSeries,
            options: { ...options }
        };
        state.mountSources = this.buildMountSources(state);
        state.mountOptions = this.buildMountOptions(container, state);

        const rendered = await super.renderPlayer(container, state.mountSources, state.mountOptions);
        if (!rendered || !isCurrent()) return false;

        this.markNativeVideo(container, state);
        return true;
    }

    async applyEpisodeSelection(container, selection) {
        const state = container?.__dreamcastNativeState;
        const episodeNumber = Number(selection?.episodeNumber);
        if (!state || !state.isSeries || !Number.isFinite(episodeNumber)) return false;

        const episode = state.episodes.find(ep => ep.episodeNumber === episodeNumber);
        if (!episode) return false;
        if (episode.episodeNumber === state.episode?.episodeNumber && container.querySelector?.('video')) return true;

        state.episode = episode;
        state.options = {
            ...state.options,
            episode: episodeNumber,
            resolvedEpisodeNumber: episodeNumber
        };
        state.mountSources = this.buildMountSources(state);
        state.mountOptions = this.buildMountOptions(container, state);

        const swapped = this.swapNativeStream(container, state, {
            startAt: Number(selection.initialTimestamp) || 0,
            play: true
        });
        if (!swapped) return false;
        this.markNativeVideo(container, state);
        return true;
    }

    /** @private */
    buildMountSources(state) {
        return [{
            name: state.episode.name,
            url: state.episode.url,
            type: 'hls',
            parserId: this.id
        }];
    }

    /** @private */
    buildMountOptions(container, state) {
        return {
            ...state.options,
            [DREAMCAST_RESOLVED_OPTION]: true,
            onSourceFallback: info => {
                delete container.__dreamcastNativeState;
                state.options.onSourceFallback?.(info);
            }
        };
    }

    /** @private */
    markNativeVideo(container, state) {
        container.__dreamcastNativeState = state;
        const video = container.querySelector?.('video');
        if (video) {
            if (state.isSeries) video.dataset.canonicalEpisodeNav = 'true';
            else delete video.dataset.canonicalEpisodeNav;
            video.dataset.progressOwner = 'canonical';
        }
    }

    /** @private */
    swapNativeStream(container, state, { startAt = null, play = null } = {}) {
        const video = container.querySelector?.('video');
        if (!video || !state.episode?.url || container.__dreamcastNativeState !== state
            || (state.options.isRequestCurrent && !state.options.isRequestCurrent())) return false;

        const resumeAt = startAt != null ? Math.max(0, Number(startAt) || 0) : (Number(video.currentTime) || 0);
        const wasPlaying = play != null ? Boolean(play) : (!video.paused && !video.ended);
        const url = state.episode.url;
        const swapToken = {};
        video._dreamcastSwapToken = swapToken;

        if (video._dreamcastRestoreMetadata) {
            video.removeEventListener('loadedmetadata', video._dreamcastRestoreMetadata);
            video._dreamcastRestoreMetadata = null;
        }
        try { video._movieExtensionHls?.destroy?.(); } catch { /* ignore */ }
        video._movieExtensionHls = null;
        video._movieExtensionStreamFailed = false;

        const isCurrent = () => container.__dreamcastNativeState === state
            && container.querySelector?.('video') === video
            && video._dreamcastSwapToken === swapToken
            && state.episode?.url === url
            && !video._movieExtensionStreamFailed
            && (!state.options.isRequestCurrent || state.options.isRequestCurrent());
        if (!isCurrent()) return false;

        const factory = typeof window !== 'undefined' ? window.HlsPlaybackFactory : null;
        const fail = reason => this._handleStreamFailure({
            container,
            video,
            failedSource: state.mountSources[0],
            sources: state.mountSources,
            options: state.mountOptions,
            reason
        });

        const hls = factory?.create(video, url, {
            networkProfile: 'remote',
            onSourceExpired: state.mountOptions?.onSourceExpired,
            isCurrent,
            beforeLoad: instance => {
                video._movieExtensionHls = instance;
                container._hlsInstance = instance;
            },
            onFatal: ({ reason }) => isCurrent() && fail(reason)
        });
        if (!hls || !isCurrent()) {
            if (!hls && isCurrent()) fail('unsupported');
            return false;
        }
        video._movieExtensionHls = hls;
        container._hlsInstance = hls;

        const restore = () => {
            video.removeEventListener('loadedmetadata', restore);
            if (video._dreamcastRestoreMetadata === restore) video._dreamcastRestoreMetadata = null;
            if (!isCurrent()) return;
            if (resumeAt > 0) {
                try { video.currentTime = resumeAt; } catch { /* ignore */ }
            }
            if (wasPlaying) {
                try { Promise.resolve(video.play?.()).catch(() => {}); } catch { /* ignore */ }
            }
        };
        video._dreamcastRestoreMetadata = restore;
        video.addEventListener('loadedmetadata', restore, { once: true });
        return true;
    }

    // ─── Fetch & PlayerJS Parsing ─────────────────────────────────────

    /** @private */
    async _fetchReleaseEpisodes(pageUrl) {
        const cached = this._pageCache.get(pageUrl);
        if (cached && Date.now() - cached.timestamp < DREAMCAST_PAGE_CACHE_TTL_MS) return cached.data;
        const inFlight = this._pageInFlight.get(pageUrl);
        if (inFlight) return inFlight;

        const request = (async () => {
            try {
                const response = await this.fetchWithTimeout(pageUrl, { credentials: 'omit' });
                if (!response.ok) throw new Error(`Dream Cast page failed: ${response.status}`);
                const episodes = DreamCastParser.parseReleaseEpisodes(await response.text(), this.id, this.name);
                this._pageCache.set(pageUrl, { data: episodes, timestamp: Date.now() });
                return episodes;
            } finally {
                if (this._pageInFlight.get(pageUrl) === request) this._pageInFlight.delete(pageUrl);
            }
        })();
        this._pageInFlight.set(pageUrl, request);
        return request;
    }

    // ─── Static Helpers ───────────────────────────────────────────────

    static hasAnimeGenre(movie) {
        const genres = Array.isArray(movie?.genres) ? movie.genres : [];
        return genres.some(g => {
            const label = typeof g === 'string' ? g : (g?.name || g?.genre || '');
            return /аниме|anime/i.test(String(label));
        });
    }

    static isReleasePageUrl(value) {
        try {
            const parsed = new URL(String(value || '').trim());
            const host = parsed.hostname.toLowerCase();
            return parsed.protocol === 'https:' && (host === 'dreamerscast.com' || host.endsWith('.dreamerscast.com'));
        } catch {
            return false;
        }
    }

    static normalizeTitle(value) {
        return String(value || '')
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    }

    static buildTitleVariants(title, altName) {
        const seen = new Set();
        const result = [];
        const add = raw => {
            const cleaned = String(raw || '').trim();
            if (!cleaned) return;
            const key = cleaned.toLowerCase();
            if (seen.has(key)) return;
            seen.add(key);
            result.push(cleaned);
        };
        for (const raw of [title, altName]) {
            if (!raw) continue;
            add(raw);
            String(raw).split(/\s*[:/]\s*/).forEach(part => {
                if (part.trim().length >= 3) add(part);
            });
        }
        return result;
    }

    static pickBestRelease(items, queries, { year = null, isMovie = false, seasonNumber = 1 } = {}) {
        const normalizedQueries = queries.map(DreamCastParser.normalizeTitle).filter(Boolean);
        let best = null;
        let bestScore = -1;

        for (const item of items) {
            if (!item?.url) continue;
            const typeValue = String(item.type || '').toUpperCase();
            const itemIsMovie = typeValue === 'MOVIE' || /фильм/i.test(typeValue);
            if (isMovie && !itemIsMovie) continue;
            if (!isMovie && itemIsMovie) continue;

            const names = [item.russian, item.original].map(DreamCastParser.normalizeTitle).filter(Boolean);
            if (names.length === 0) continue;

            let titleScore = 0;
            for (const q of normalizedQueries) {
                for (const name of names) {
                    if (name === q) titleScore = Math.max(titleScore, 100);
                    else if (name.startsWith(`${q} `) || q.startsWith(`${name} `)) titleScore = Math.max(titleScore, 75);
                    else if (q.length >= 5 && name.includes(q)) titleScore = Math.max(titleScore, 50);
                }
            }
            if (titleScore === 0) continue;

            let score = titleScore;
            const itemYear = Number(item.dateissue) || null;
            if (year && itemYear) {
                const diff = Math.abs(itemYear - year);
                if (diff === 0) score += 30;
                else if (diff === 1) score += 15;
                else if (seasonNumber <= 1 && diff > 2) score -= 40;
            }
            if (seasonNumber > 1) {
                const marker = new RegExp(`(?:^|\\s)(?:${seasonNumber}|season\\s*${seasonNumber}|${seasonNumber}\\s*сезон)(?:$|\\s)`, 'i');
                if (names.some(n => marker.test(n))) score += 25;
            } else if (/(?:^|\s)(?:2|3|4|season\s*[2-9]|[2-9]\s*сезон)(?:$|\s)/i.test(names[0])) {
                score -= 15;
            }

            if (score > bestScore) {
                bestScore = score;
                best = item;
            }
        }
        return bestScore >= 50 ? best : null;
    }

    /**
     * Decode PlayerJS `#2...` obfuscated JSON payload.
     * @param {string} encoded
     * @returns {Object|null}
     */
    static decodePlayerJsPayload(encoded) {
        try {
            const raw = String(encoded || '').trim();
            if (!raw.startsWith('#2')) return null;
            const b64 = raw.slice(2).replace(/\/\/[A-Za-z0-9+/]+={1,2}/g, '');
            const utf8 = typeof atob === 'function'
                ? decodeURIComponent(Array.from(atob(b64), ch => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''))
                : Buffer.from(b64, 'base64').toString('utf8');
            return JSON.parse(utf8);
        } catch {
            return null;
        }
    }

    static isApprovedHlsUrl(value) {
        try {
            const url = new URL(String(value || '').trim());
            if (url.protocol !== 'https:' || !/\.m3u8$/i.test(url.pathname)) return false;
            const policy = globalThis.UrlPolicy;
            if (policy?.check) return policy.check(url.href, { kind: 'manifest', profile: 'remote' }).ok === true;
            const host = url.hostname.toLowerCase();
            return host === 'dreamerscast.com' || host.endsWith('.dreamerscast.com');
        } catch {
            return false;
        }
    }

    /**
     * Extract HLS episode descriptors from Dream Cast release HTML.
     * @param {string} html
     * @param {string} [parserId]
     * @param {string} [parserName]
     * @returns {Array<Object>}
     */
    static parseReleaseEpisodes(html, parserId = 'dreamcast', parserName = 'Dream Cast') {
        const match = String(html || '').match(/new\s+Playerjs\(\s*["'](#2[^"']+)["']\s*\)/);
        if (!match) return [];
        const config = DreamCastParser.decodePlayerJsPayload(match[1]);
        const list = Array.isArray(config?.file) ? config.file : [];
        if (list.length === 0) return [];

        const isMovie = list.length === 1 && !/\d+\s*сери|серия\s*\d+/i.test(String(list[0]?.title || ''));
        const episodes = [];
        list.forEach((entry, index) => {
            const candidates = String(entry?.file || '').split(/\s+or\s+/i).map(s => s.trim());
            const hlsUrl = candidates.find(DreamCastParser.isApprovedHlsUrl);
            if (!hlsUrl) return;
            const epMatch = String(entry?.title || '').match(/(\d+)/);
            const episodeNumber = epMatch ? Number.parseInt(epMatch[1], 10) : (index + 1);
            episodes.push({
                name: isMovie ? parserName : `Серия ${episodeNumber}`,
                url: hlsUrl,
                type: DREAMCAST_EPISODE_SOURCE_TYPE,
                parserId,
                episodeNumber,
                isMovie
            });
        });
        return episodes.sort((a, b) => a.episodeNumber - b.episodeNumber);
    }

    static escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }
}

const DREAMCAST_EPISODE_SOURCE_TYPE = 'dreamcast-episode';
const DREAMCAST_RESOLVED_OPTION = '_dreamcastResolved';
const DREAMCAST_PAGE_CACHE_TTL_MS = 10 * 60 * 1000;

if (typeof window !== 'undefined') {
    window.DreamCastParser = DreamCastParser;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DreamCastParser };
}
