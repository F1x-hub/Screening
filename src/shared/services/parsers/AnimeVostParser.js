/**
 * AnimeVostParser - Direct HTTPS MP4 anime parser for the public AnimeVost API v1.
 *
 * Uses `https://api.animevost.org/v1/search` and `/v1/playlist` (no auth, no
 * Cloudflare) and plays 720p/480p MP4 streams from `video.animetop.info`
 * directly inside the extension's own video player.
 *
 * @extends BaseParserService
 */
class AnimeVostParser extends BaseParserService {
    constructor() {
        super({
            id: 'animevost',
            name: 'AnimeVost',
            baseUrl: 'https://api.animevost.org/v1',
            persistentSearchTTL: 12 * 60 * 60 * 1000
        });
        this.ownTitleMatching = true;
        this.handlesAltNameInternally = true;
        /** @private @type {Map<string, {data: Array<Object>, timestamp: number}>} */
        this._playlistCache = new Map();
        /** @private @type {Map<string, Promise<Array<Object>>>} */
        this._playlistInFlight = new Map();
        /** @private @type {number} */
        this._renderSequence = 0;
        /** @private @type {number|null} */
        this._preferredHeight = null;
        /** @private @type {number} */
        this._preferenceRevision = 0;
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
        if (AnimeVostParser.hasAnimeGenre(movie)) return true;
        const classifier = typeof MediaClassifier !== 'undefined'
            ? MediaClassifier
            : (typeof window !== 'undefined' ? window.MediaClassifier : null);
        return typeof classifier?.isAnime === 'function' && classifier.isAnime(movie) === true;
    }

    getSearchCacheKey(title, year, options = {}) {
        const mediaType = options?.mediaType || 'any';
        const season = Number(options?.seasonNumber) || 1;
        return `animevost_${String(title || '').toLowerCase().trim()}_${year || ''}_${mediaType}_s${season}`;
    }

    toStoredSearchResult(result) {
        if (!result?.url) return null;
        return {
            url: result.url,
            animeId: result.animeId ?? AnimeVostParser.extractAnimeId(result.url),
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
        const queries = AnimeVostParser.buildTitleVariants(title, options?.altName);

        for (const query of queries) {
            const response = await this.fetchWithTimeout(`${this.baseUrl}/search`, {
                method: 'POST',
                credentials: 'omit',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: `name=${encodeURIComponent(query)}`
            });
            if (response.status === 404) continue;
            if (!response.ok) {
                const err = new Error(`AnimeVost search failed: ${response.status}`);
                err.status = response.status;
                throw err;
            }
            const payload = await response.json();
            const items = Array.isArray(payload?.data) ? payload.data : [];
            if (items.length === 0) continue;

            const match = AnimeVostParser.pickBestRelease(items, queries, {
                year: targetYear,
                isMovie,
                seasonNumber
            });
            if (match?.id) {
                const animeId = Number(match.id);
                return {
                    url: `${this.baseUrl}/playlist?id=${animeId}`,
                    animeId,
                    title: AnimeVostParser.cleanTitle(match.title) || String(title || ''),
                    year: Number(match.year) || null,
                    parserId: this.id,
                    source: this.id,
                    titleVerified: true
                };
            }
        }
        return null;
    }

    async getVideoSources(searchResult) {
        const animeId = AnimeVostParser.extractAnimeId(searchResult);
        if (!animeId) return [];
        const items = await this._fetchPlaylist(animeId);
        if (!Array.isArray(items) || items.length === 0) return [];

        const isMovie = items.length === 1 && !/\d+\s*сери/i.test(String(items[0]?.name || ''));
        const sources = [];
        items.forEach((ep, index) => {
            const streams = AnimeVostParser.extractStreams(ep);
            if (streams.length === 0) return;
            const episodeNumber = AnimeVostParser.parseEpisodeNumber(ep?.name, index + 1);
            sources.push({
                name: isMovie ? this.name : `Серия ${episodeNumber}`,
                url: streams[0].url,
                type: ANIMEVOST_EPISODE_SOURCE_TYPE,
                parserId: this.id,
                animeId,
                episodeNumber,
                isMovie,
                streams
            });
        });
        return sources.sort((a, b) => a.episodeNumber - b.episodeNumber);
    }

    async getSeasonEpisodeList(sources) {
        const episodes = (sources || []).filter(s => s?.type === ANIMEVOST_EPISODE_SOURCE_TYPE && !s.isMovie);
        if (episodes.length === 0) return null;
        return episodes.map(ep => ({ episodeNumber: ep.episodeNumber, filler: false }));
    }

    clearCache() {
        super.clearCache();
        this._playlistCache.clear();
        this._playlistInFlight.clear();
    }

    // ─── Player Rendering & In-Place Switching ────────────────────────

    async renderPlayer(container, sources, options = {}) {
        if (!container) return false;
        if (options[ANIMEVOST_RESOLVED_OPTION]) {
            return super.renderPlayer(container, sources, options);
        }

        const episodes = (sources || []).filter(s => s?.type === ANIMEVOST_EPISODE_SOURCE_TYPE);
        if (episodes.length === 0) return super.renderPlayer(container, sources, options);

        const renderId = ++this._renderSequence;
        const isCurrent = () => renderId === this._renderSequence
            && (!options.isRequestCurrent || options.isRequestCurrent());

        this.loadTitlePreferences(options.movieId);

        const isSeries = options.mediaType !== 'movie' && options.mediaType !== 'film' && !episodes[0].isMovie;
        const requestedEp = Number(options.episode ?? options.resolvedEpisodeNumber);
        const episode = isSeries && Number.isFinite(requestedEp) && requestedEp > 0
            ? episodes.find(ep => ep.episodeNumber === requestedEp)
            : episodes[0];

        if (!episode) {
            container.innerHTML = `<div class="video-placeholder"><span>Серия ${AnimeVostParser.escapeHtml(requestedEp)} недоступна на AnimeVost</span></div>`;
            delete container.__animevostNativeState;
            return false;
        }

        const stream = this.pickStream(episode.streams);
        if (!stream) return false;

        const state = {
            sources,
            episodes,
            episode,
            isSeries,
            streams: episode.streams,
            stream,
            options: { ...options }
        };
        state.mountSources = this.buildMountSources(state);
        state.mountOptions = this.buildMountOptions(container, state);

        const rendered = await super.renderPlayer(container, state.mountSources, state.mountOptions);
        if (!rendered || !isCurrent()) return false;

        this.mountNativeBridge(container, state);
        return true;
    }

    async applyEpisodeSelection(container, selection) {
        const state = container?.__animevostNativeState;
        const episodeNumber = Number(selection?.episodeNumber);
        if (!state || !state.isSeries || !Number.isFinite(episodeNumber)) return false;

        const episode = state.episodes.find(ep => ep.episodeNumber === episodeNumber);
        if (!episode) return false;
        if (episode.episodeNumber === state.episode?.episodeNumber && container.querySelector?.('video')) return true;

        const stream = this.pickStream(episode.streams);
        if (!stream) return false;

        state.episode = episode;
        state.streams = episode.streams;
        state.stream = stream;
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
        this.mountNativeBridge(container, state);
        return true;
    }

    switchNativeQuality(container, height) {
        const state = container?.__animevostNativeState;
        const stream = state?.streams.find(s => s.height === Number(height));
        if (!state || !stream || stream === state.stream) return false;

        this._preferredHeight = stream.height;
        this._preferenceRevision += 1;
        this.persistTitlePreferences(state.options.movieId, { qualityHeight: stream.height });

        state.stream = stream;
        state.mountSources = this.buildMountSources(state);
        this.swapNativeStream(container, state);
        this.mountNativeBridge(container, state);
        return true;
    }

    pickStream(streams) {
        if (!Array.isArray(streams) || streams.length === 0) return null;
        return streams.find(s => s.height === this._preferredHeight) || streams[0];
    }

    /** @private */
    buildMountSources(state) {
        return [{
            name: state.episode.name,
            url: state.stream.url,
            type: 'mp4',
            parserId: this.id
        }];
    }

    /** @private */
    buildMountOptions(container, state) {
        return {
            ...state.options,
            [ANIMEVOST_RESOLVED_OPTION]: true,
            onSourceFallback: info => {
                this.unmountNativeBridge(container);
                state.options.onSourceFallback?.(info);
            }
        };
    }

    /** @private */
    mountNativeBridge(container, state) {
        this.unmountNativeBridge(container);
        const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
        if (!doc) return;
        container.__animevostNativeState = state;

        const video = container.querySelector?.('video');
        if (video) {
            if (state.isSeries) video.dataset.canonicalEpisodeNav = 'true';
            else delete video.dataset.canonicalEpisodeNav;
            video.dataset.progressOwner = 'canonical';
        }

        if (state.streams.length > 1) {
            const bridge = doc.createElement('div');
            bridge.className = 'player-surface__bridge';
            bridge.hidden = true;
            bridge.setAttribute('aria-hidden', 'true');
            bridge.dataset.animevostBridge = 'true';

            const list = doc.createElement('div');
            list.dataset.playerQualitySource = this.id;
            state.streams.forEach(stream => {
                const item = doc.createElement('div');
                item.dataset.qualityOption = String(stream.height);
                item.textContent = `${stream.height}p`;
                if (stream === state.stream) item.classList.add('active');
                item.addEventListener('click', event => {
                    event.stopPropagation?.();
                    this.switchNativeQuality(container, stream.height);
                });
                list.appendChild(item);
            });
            bridge.appendChild(list);
            container.appendChild(bridge);
        }
    }

    /** @private */
    unmountNativeBridge(container) {
        if (!container) return;
        container.querySelectorAll?.('[data-animevost-bridge]').forEach(node => node.remove());
        delete container.__animevostNativeState;
    }

    /** @private */
    swapNativeStream(container, state, { startAt = null, play = null } = {}) {
        const video = container.querySelector?.('video');
        if (!video || !state.stream || container.__animevostNativeState !== state
            || (state.options.isRequestCurrent && !state.options.isRequestCurrent())) return false;

        const resumeAt = startAt != null ? Math.max(0, Number(startAt) || 0) : (Number(video.currentTime) || 0);
        const wasPlaying = play != null ? Boolean(play) : (!video.paused && !video.ended);
        const url = state.stream.url;
        const swapToken = {};
        video._animevostSwapToken = swapToken;

        if (video._animevostRestoreMetadata) {
            video.removeEventListener('loadedmetadata', video._animevostRestoreMetadata);
            video._animevostRestoreMetadata = null;
        }
        try { video._movieExtensionHls?.destroy?.(); } catch { /* ignore */ }
        video._movieExtensionHls = null;
        video._movieExtensionStreamFailed = false;

        video.src = url;
        video.load();

        const isCurrent = () => container.__animevostNativeState === state
            && container.querySelector?.('video') === video
            && video._animevostSwapToken === swapToken
            && state.stream?.url === url;

        const restore = () => {
            video.removeEventListener('loadedmetadata', restore);
            if (video._animevostRestoreMetadata === restore) video._animevostRestoreMetadata = null;
            if (!isCurrent()) return;
            if (resumeAt > 0) {
                try { video.currentTime = resumeAt; } catch { /* ignore */ }
            }
            if (wasPlaying) {
                try { Promise.resolve(video.play?.()).catch(() => {}); } catch { /* ignore */ }
            }
        };
        video._animevostRestoreMetadata = restore;
        video.addEventListener('loadedmetadata', restore, { once: true });
        return true;
    }

    // ─── Preferences ──────────────────────────────────────────────────

    loadTitlePreferences(movieId) {
        const prefs = globalThis.WatchPreferences;
        if (!movieId || !prefs) return;
        const revision = this._preferenceRevision;
        Promise.resolve(prefs.load?.(movieId)).then(stored => {
            if (revision !== this._preferenceRevision || !stored || !prefs.remembers?.(stored)) return;
            if (Number.isFinite(Number(stored.qualityHeight)) && Number(stored.qualityHeight) > 0) {
                this._preferredHeight = Number(stored.qualityHeight);
            }
        }).catch(() => {});
    }

    persistTitlePreferences(movieId, patch) {
        const prefs = globalThis.WatchPreferences;
        if (!movieId || !prefs?.patch) return;
        Promise.resolve(prefs.patch(movieId, patch)).catch(() => {});
    }

    // ─── API Helpers ──────────────────────────────────────────────────

    /** @private */
    async _fetchPlaylist(animeId) {
        const key = String(animeId);
        const cached = this._playlistCache.get(key);
        if (cached && Date.now() - cached.timestamp < ANIMEVOST_PLAYLIST_CACHE_TTL_MS) return cached.data;
        const inFlight = this._playlistInFlight.get(key);
        if (inFlight) return inFlight;

        const request = (async () => {
            try {
                const response = await this.fetchWithTimeout(`${this.baseUrl}/playlist`, {
                    method: 'POST',
                    credentials: 'omit',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                    body: `id=${encodeURIComponent(key)}`
                });
                if (!response.ok) throw new Error(`AnimeVost playlist failed: ${response.status}`);
                const data = await response.json();
                const list = Array.isArray(data) ? data : [];
                this._playlistCache.set(key, { data: list, timestamp: Date.now() });
                return list;
            } finally {
                if (this._playlistInFlight.get(key) === request) this._playlistInFlight.delete(key);
            }
        })();
        this._playlistInFlight.set(key, request);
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

    static cleanTitle(raw) {
        return String(raw || '').replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    }

    static normalizeTitle(value) {
        return AnimeVostParser.cleanTitle(value)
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
        const normalizedQueries = queries.map(AnimeVostParser.normalizeTitle).filter(Boolean);
        let best = null;
        let bestScore = -1;

        for (const item of items) {
            if (!item?.id || !item?.title) continue;
            const typeText = String(item.type || '').toLowerCase();
            const itemIsMovie = /фильм|movie|полнометраж/i.test(typeText);
            if (isMovie && !itemIsMovie) continue;
            if (!isMovie && itemIsMovie) continue;

            const parts = AnimeVostParser.cleanTitle(item.title).split(/\s*\/\s*/).map(AnimeVostParser.normalizeTitle).filter(Boolean);
            if (parts.length === 0) continue;

            let titleScore = 0;
            for (const q of normalizedQueries) {
                for (const name of parts) {
                    if (name === q) titleScore = Math.max(titleScore, 100);
                    else if (name.startsWith(`${q} `) || q.startsWith(`${name} `)) titleScore = Math.max(titleScore, 75);
                    else if (q.length >= 5 && name.includes(q)) titleScore = Math.max(titleScore, 50);
                }
            }
            if (titleScore === 0) continue;

            let score = titleScore;
            const itemYear = Number(item.year) || null;
            if (year && itemYear) {
                const diff = Math.abs(itemYear - year);
                if (diff === 0) score += 30;
                else if (diff === 1) score += 15;
                else if (seasonNumber <= 1 && diff > 2) score -= 40;
            }
            if (seasonNumber > 1) {
                const marker = new RegExp(`(?:^|\\s)(?:${seasonNumber}|season\\s*${seasonNumber}|${seasonNumber}\\s*сезон)(?:$|\\s)`, 'i');
                if (parts.some(n => marker.test(n))) score += 25;
            } else if (/(?:^|\s)(?:2|3|4|season\s*[2-9]|[2-9]\s*сезон)(?:$|\s)/i.test(parts[0])) {
                score -= 15;
            }

            if (score > bestScore) {
                bestScore = score;
                best = item;
            }
        }
        return bestScore >= 50 ? best : null;
    }

    static extractAnimeId(value) {
        if (!value) return null;
        if (typeof value === 'object' && Number.isInteger(Number(value.animeId))) return Number(value.animeId);
        const url = typeof value === 'string' ? value : value?.url;
        const match = String(url || '').match(/[?&]id=(\d+)/);
        return match ? Number(match[1]) : null;
    }

    static parseEpisodeNumber(name, fallback) {
        const match = String(name || '').match(/(\d+)/);
        const num = match ? Number.parseInt(match[1], 10) : NaN;
        return Number.isFinite(num) && num > 0 ? num : fallback;
    }

    static normalizeStreamUrl(raw) {
        try {
            const text = String(raw || '').trim();
            if (!text) return null;
            const parsed = new URL(text.replace(/^http:\/\//i, 'https://'));
            if (parsed.protocol !== 'https:') return null;
            const policy = globalThis.UrlPolicy;
            if (policy?.check) {
                return policy.check(parsed.href, { kind: 'file', profile: 'remote' }).ok === true ? parsed.href : null;
            }
            const host = parsed.hostname.toLowerCase();
            return (host === 'animetop.info' || host.endsWith('.animetop.info')) ? parsed.href : null;
        } catch {
            return null;
        }
    }

    static extractStreams(episode) {
        const candidates = [
            { height: 720, raw: episode?.hd },
            { height: 480, raw: episode?.std }
        ];
        const seen = new Set();
        const result = [];
        for (const entry of candidates) {
            const url = AnimeVostParser.normalizeStreamUrl(entry.raw);
            if (!url || seen.has(url)) continue;
            seen.add(url);
            result.push({ height: entry.height, url });
        }
        return result;
    }

    static escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }
}

const ANIMEVOST_EPISODE_SOURCE_TYPE = 'animevost-episode';
const ANIMEVOST_RESOLVED_OPTION = '_animevostResolved';
const ANIMEVOST_PLAYLIST_CACHE_TTL_MS = 10 * 60 * 1000;

if (typeof window !== 'undefined') {
    window.AnimeVostParser = AnimeVostParser;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AnimeVostParser };
}
