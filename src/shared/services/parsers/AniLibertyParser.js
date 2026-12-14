/**
 * AniLibertyParser - Direct HLS anime parser for the official AniLiberty API v1.
 *
 * Uses `https://api.anilibria.app/api/v1` (no auth, no Cloudflare) to search
 * releases, resolve multi-season franchises and load per-episode HLS streams
 * (1080p / 720p / 480p) directly into the extension's own video player.
 *
 * @extends BaseParserService
 */
class AniLibertyParser extends BaseParserService {
    constructor() {
        super({
            id: 'aniliberty',
            name: 'AniLiberty',
            baseUrl: 'https://api.anilibria.app/api/v1',
            persistentSearchTTL: 12 * 60 * 60 * 1000
        });
        this.ownTitleMatching = true;
        this.handlesAltNameInternally = true;
        /** @private @type {Map<string, {data: Object, timestamp: number}>} */
        this._releaseCache = new Map();
        /** @private @type {Map<string, Promise<Object>>} */
        this._releaseInFlight = new Map();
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
        if (AniLibertyParser.hasAnimeGenre(movie)) return true;
        const classifier = typeof MediaClassifier !== 'undefined'
            ? MediaClassifier
            : (typeof window !== 'undefined' ? window.MediaClassifier : null);
        return typeof classifier?.isAnime === 'function' && classifier.isAnime(movie) === true;
    }

    getSearchCacheKey(title, year, options = {}) {
        const mediaType = options?.mediaType || 'any';
        const season = Number(options?.seasonNumber) || 1;
        return `aniliberty_${String(title || '').toLowerCase().trim()}_${year || ''}_${mediaType}_s${season}`;
    }

    toStoredSearchResult(result) {
        if (!result?.url) return null;
        return {
            url: result.url,
            releaseId: result.releaseId ?? AniLibertyParser.extractReleaseId(result.url),
            title: String(result.title || ''),
            year: result.year ?? null,
            parserId: this.id,
            source: this.id,
            titleVerified: true
        };
    }

    // ─── BaseParserService Contract ───────────────────────────────────

    /**
     * Search AniLiberty by title (and optional altName) and resolve the
     * requested season via franchise data when `seasonNumber > 1`.
     * @param {string} title
     * @param {string|number|null} year
     * @param {Object} [options]
     * @returns {Promise<Object|null>}
     */
    async search(title, year, options = {}) {
        if (!title && !options?.altName) return null;
        const seasonNumber = Number(options?.seasonNumber);
        const targetYear = Number(year) || null;
        const isMovie = options?.mediaType === 'movie' || options?.mediaType === 'film';
        const queries = AniLibertyParser.buildTitleVariants(title, options?.altName);

        let bestMatch = null;
        for (const query of queries) {
            const url = `${this.baseUrl}/app/search/releases?query=${encodeURIComponent(query)}`;
            const response = await this.fetchWithTimeout(url, {
                credentials: 'omit',
                headers: { Accept: 'application/json' }
            });
            if (!response.ok) {
                const err = new Error(`AniLiberty search failed: ${response.status}`);
                err.status = response.status;
                throw err;
            }
            const items = await response.json();
            if (!Array.isArray(items) || items.length === 0) continue;

            const candidate = AniLibertyParser.pickBestRelease(items, queries, {
                year: targetYear,
                isMovie,
                seasonNumber: Number.isInteger(seasonNumber) && seasonNumber > 0 ? seasonNumber : 1
            });
            if (candidate) {
                bestMatch = candidate;
                break;
            }
        }

        if (!bestMatch?.id) return null;

        let resolvedRelease = bestMatch;
        if (!isMovie && Number.isInteger(seasonNumber) && seasonNumber > 1) {
            const franchiseRelease = await this._resolveFranchiseSeason(bestMatch.id, seasonNumber);
            if (franchiseRelease?.id) resolvedRelease = franchiseRelease;
        }

        const releaseId = Number(resolvedRelease.id);
        return {
            url: `${this.baseUrl}/anime/releases/${releaseId}`,
            releaseId,
            title: resolvedRelease.name?.main || resolvedRelease.name?.english || String(title || ''),
            year: Number(resolvedRelease.year) || null,
            parserId: this.id,
            source: this.id,
            titleVerified: true
        };
    }

    /**
     * Fetch release details and build per-episode HLS source descriptors.
     * @param {Object|string} searchResult
     * @returns {Promise<Array<Object>>}
     */
    async getVideoSources(searchResult) {
        const releaseId = AniLibertyParser.extractReleaseId(searchResult);
        if (!releaseId) return [];
        const release = await this._fetchRelease(releaseId);
        const episodes = Array.isArray(release?.episodes) ? release.episodes : [];
        if (episodes.length === 0) return [];

        const sorted = [...episodes].sort((a, b) => (Number(a?.ordinal ?? a?.sort_order) || 0) - (Number(b?.ordinal ?? b?.sort_order) || 0));
        const isMovie = String(release?.type?.value || '').toUpperCase() === 'MOVIE' && sorted.length === 1;
        const sources = [];
        sorted.forEach((ep, index) => {
            const streams = AniLibertyParser.extractStreams(ep);
            if (streams.length === 0) return;
            const episodeNumber = Number(ep?.ordinal) || (index + 1);
            sources.push({
                name: isMovie ? 'AniLiberty' : `Серия ${episodeNumber}`,
                url: streams[0].url,
                type: ANILIBERTY_EPISODE_SOURCE_TYPE,
                parserId: this.id,
                releaseId,
                episodeId: String(ep?.id || `${releaseId}:${episodeNumber}`),
                episodeNumber,
                isMovie,
                duration: Number(ep?.duration) || null,
                streams
            });
        });
        return sources;
    }

    /**
     * Return episode list for the episode picker.
     * @param {Array<Object>} sources
     * @returns {Promise<Array<{episodeNumber: number, filler: boolean}>|null>}
     */
    async getSeasonEpisodeList(sources) {
        const episodes = (sources || []).filter(s => s?.type === ANILIBERTY_EPISODE_SOURCE_TYPE && !s.isMovie);
        if (episodes.length === 0) return null;
        return episodes.map(ep => ({ episodeNumber: ep.episodeNumber, filler: false }));
    }

    clearCache() {
        super.clearCache();
        this._releaseCache.clear();
        this._releaseInFlight.clear();
    }

    // ─── Player Rendering & In-Place Switching ────────────────────────

    async renderPlayer(container, sources, options = {}) {
        if (!container) return false;
        if (options[ANILIBERTY_RESOLVED_OPTION]) {
            return super.renderPlayer(container, sources, options);
        }

        const episodes = (sources || []).filter(s => s?.type === ANILIBERTY_EPISODE_SOURCE_TYPE);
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
            container.innerHTML = `<div class="video-placeholder"><span>Серия ${AniLibertyParser.escapeHtml(requestedEp)} недоступна на AniLiberty</span></div>`;
            delete container.__anilibertyNativeState;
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
        const video = container.querySelector?.('video');
        if (video) {
            this._watchNativeStalls(container, state, video, () => container.__anilibertyNativeState === state && isCurrent());
        }
        return true;
    }

    /**
     * Swap to another episode in place without remounting the player chrome.
     * @param {HTMLElement} container
     * @param {{episodeNumber: number, initialTimestamp?: number}} selection
     * @returns {Promise<boolean>}
     */
    async applyEpisodeSelection(container, selection) {
        const state = container?.__anilibertyNativeState;
        const episodeNumber = Number(selection?.episodeNumber);
        if (!state || !state.isSeries || !Number.isFinite(episodeNumber)) return false;

        const episode = state.episodes.find(ep => ep.episodeNumber === episodeNumber);
        if (!episode) return false;
        if (episode.episodeId === state.episode?.episodeId && container.querySelector?.('video')) return true;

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

    /**
     * Switch quality in place while preserving playback position.
     * @param {HTMLElement} container
     * @param {number} height
     * @returns {boolean}
     */
    switchNativeQuality(container, height) {
        const state = container?.__anilibertyNativeState;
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
            type: 'hls',
            parserId: this.id
        }];
    }

    /** @private */
    buildMountOptions(container, state) {
        return {
            ...state.options,
            [ANILIBERTY_RESOLVED_OPTION]: true,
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
        container.__anilibertyNativeState = state;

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
            bridge.dataset.anilibertyBridge = 'true';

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
        container.querySelectorAll?.('[data-aniliberty-bridge]').forEach(node => node.remove());
        delete container.__anilibertyNativeState;
    }

    /** @private */
    _watchNativeStalls(container, state, video, isCurrent, { started = false } = {}) {
        video._movieExtensionStopStallWatch?.();
        video._movieExtensionStopStallWatch = null;
        video._anilibertyStopStallWatch?.();
        video._anilibertyStopStallWatch = window.HlsPlaybackFactory?.watchStalls?.(video, () => {
            const lower = state.streams[state.streams.indexOf(state.stream) + 1];
            if (this._preferredHeight || !lower || !isCurrent()) return false;
            state.stream = lower;
            state.mountSources = this.buildMountSources(state);
            this.swapNativeStream(container, state);
            this.mountNativeBridge(container, state);
            return true;
        }, {
            started,
            onStuck: () => {
                if (!isCurrent()) return;
                this._handleStreamFailure({
                    container,
                    video,
                    failedSource: state.mountSources?.[0],
                    sources: state.mountSources,
                    options: state.mountOptions,
                    reason: 'playback-stalled'
                });
            }
        }) || null;
    }

    /** @private */
    swapNativeStream(container, state, { startAt = null, play = null } = {}) {
        const video = container.querySelector?.('video');
        if (!video || !state.stream || container.__anilibertyNativeState !== state
            || (state.options.isRequestCurrent && !state.options.isRequestCurrent())) return false;

        const resumeAt = startAt != null ? Math.max(0, Number(startAt) || 0) : (Number(video.currentTime) || 0);
        const wasPlaying = play != null ? Boolean(play) : (!video.paused && !video.ended);
        const url = state.stream.url;
        const swapToken = {};
        video._anilibertySwapToken = swapToken;

        if (video._anilibertyRestoreMetadata) {
            video.removeEventListener('loadedmetadata', video._anilibertyRestoreMetadata);
            video._anilibertyRestoreMetadata = null;
        }
        try { video._movieExtensionHls?.destroy?.(); } catch { /* ignore */ }
        video._movieExtensionHls = null;
        video._movieExtensionStreamFailed = false;

        const isCurrent = () => container.__anilibertyNativeState === state
            && container.querySelector?.('video') === video
            && video._anilibertySwapToken === swapToken
            && state.stream?.url === url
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

        this._watchNativeStalls(container, state, video, isCurrent, { started: startAt == null && resumeAt > 0 && wasPlaying });

        const restore = () => {
            video.removeEventListener('loadedmetadata', restore);
            if (video._anilibertyRestoreMetadata === restore) video._anilibertyRestoreMetadata = null;
            if (!isCurrent()) return;
            if (resumeAt > 0) {
                try { video.currentTime = resumeAt; } catch { /* ignore */ }
            }
            if (wasPlaying) {
                try { Promise.resolve(video.play?.()).catch(() => {}); } catch { /* ignore */ }
            }
        };
        video._anilibertyRestoreMetadata = restore;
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
    async _fetchRelease(releaseId) {
        const key = String(releaseId);
        const cached = this._releaseCache.get(key);
        if (cached && Date.now() - cached.timestamp < ANILIBERTY_RELEASE_CACHE_TTL_MS) return cached.data;
        const inFlight = this._releaseInFlight.get(key);
        if (inFlight) return inFlight;

        const request = (async () => {
            try {
                const response = await this.fetchWithTimeout(`${this.baseUrl}/anime/releases/${encodeURIComponent(key)}`, {
                    credentials: 'omit',
                    headers: { Accept: 'application/json' }
                });
                if (!response.ok) throw new Error(`AniLiberty release failed: ${response.status}`);
                const data = await response.json();
                this._releaseCache.set(key, { data, timestamp: Date.now() });
                return data;
            } finally {
                if (this._releaseInFlight.get(key) === request) this._releaseInFlight.delete(key);
            }
        })();
        this._releaseInFlight.set(key, request);
        return request;
    }

    /** @private */
    async _resolveFranchiseSeason(releaseId, seasonNumber) {
        try {
            const response = await this.fetchWithTimeout(`${this.baseUrl}/anime/franchises/release/${encodeURIComponent(releaseId)}`, {
                credentials: 'omit',
                headers: { Accept: 'application/json' }
            });
            if (!response.ok) return null;
            const franchises = await response.json();
            const releases = Array.isArray(franchises?.[0]?.franchise_releases)
                ? franchises[0].franchise_releases
                : [];
            const tvReleases = releases
                .filter(entry => {
                    const type = String(entry?.release?.type?.value || '').toUpperCase();
                    return type !== 'MOVIE' && type !== 'SPECIAL';
                })
                .sort((a, b) => (Number(a?.sort_order) || 0) - (Number(b?.sort_order) || 0));

            const exact = tvReleases[seasonNumber - 1]?.release;
            if (exact?.id) return exact;
        } catch {
            // Franchise lookup is optional; fall back to the matched release.
        }
        return null;
    }

    // ─── Static Helpers ───────────────────────────────────────────────

    static hasAnimeGenre(movie) {
        const genres = Array.isArray(movie?.genres) ? movie.genres : [];
        return genres.some(g => {
            const label = typeof g === 'string' ? g : (g?.name || g?.genre || '');
            return /аниме|anime/i.test(String(label));
        });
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
        const normalizedQueries = queries.map(AniLibertyParser.normalizeTitle).filter(Boolean);
        let best = null;
        let bestScore = -1;

        for (const item of items) {
            if (!item?.id) continue;
            const typeValue = String(item?.type?.value || '').toUpperCase();
            const itemIsMovie = typeValue === 'MOVIE';
            if (isMovie && !itemIsMovie) continue;
            if (!isMovie && itemIsMovie) continue;

            const names = [item.name?.main, item.name?.english, item.name?.alternative]
                .map(AniLibertyParser.normalizeTitle)
                .filter(Boolean);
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
            const itemYear = Number(item.year) || null;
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

    static extractReleaseId(value) {
        if (!value) return null;
        if (typeof value === 'object' && Number.isInteger(Number(value.releaseId))) return Number(value.releaseId);
        const url = typeof value === 'string' ? value : value?.url;
        const match = String(url || '').match(/\/anime\/releases\/(\d+)/);
        return match ? Number(match[1]) : null;
    }

    static isApprovedHlsUrl(value) {
        try {
            const url = new URL(String(value || '').trim());
            if (url.protocol !== 'https:' || !/\.m3u8$/i.test(url.pathname)) return false;
            const policy = globalThis.UrlPolicy;
            if (policy?.check) return policy.check(url.href, { kind: 'manifest', profile: 'remote' }).ok === true;
            const host = url.hostname.toLowerCase();
            return host === 'libria.fun' || host.endsWith('.libria.fun');
        } catch {
            return false;
        }
    }

    static extractStreams(episode) {
        const candidates = [
            { height: 1080, url: episode?.hls_1080 },
            { height: 720, url: episode?.hls_720 },
            { height: 480, url: episode?.hls_480 }
        ];
        return candidates
            .filter(entry => entry.url && AniLibertyParser.isApprovedHlsUrl(entry.url))
            .map(entry => ({ height: entry.height, url: String(entry.url).trim() }));
    }

    static escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }
}

const ANILIBERTY_EPISODE_SOURCE_TYPE = 'aniliberty-episode';
const ANILIBERTY_RESOLVED_OPTION = '_anilibertyResolved';
const ANILIBERTY_RELEASE_CACHE_TTL_MS = 10 * 60 * 1000;

if (typeof window !== 'undefined') {
    window.AniLibertyParser = AniLibertyParser;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AniLibertyParser };
}
