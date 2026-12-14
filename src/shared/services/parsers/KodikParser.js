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
 * @extends BaseParserService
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

class KodikParser extends BaseParserService {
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
        /** @private @type {number|null} */
        this._preferredHeight = null;
        /** @private @type {string|null} */
        this._preferredTranslation = null;
        /** @private @type {number} */
        this._preferenceRevision = 0;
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
            const page = await this._loadSerialPageForSeason(entry.url, Number(seasonNumber) || 1);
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

        this.loadTitlePreferences(options.movieId);

        let page;
        try {
            const seasonNumber = Number(options.season ?? options.resolvedSeasonNumber) || 1;
            page = entry.isSerial
                ? await this._loadSerialPageForSeason(entry.url, seasonNumber)
                : await this._fetchKodikPage(entry.url);
        } catch (error) {
            console.warn(`[${this.name}] Page metadata load failed, falling back to iframe:`, error);
            return this._mountIframeFallback(container, entry.url, options);
        }
        if (!isCurrent()) return false;

        // If the user has a preferred translation on this title, switch to it before resolving.
        if (this._preferredTranslation && page.translations.length > 1) {
            const preferred = page.translations.find(t => t.id === String(this._preferredTranslation));
            if (preferred && preferred.url && preferred.url !== page.pageUrl) {
                try {
                    const seasonNumber = Number(options.season ?? options.resolvedSeasonNumber) || 1;
                    const switched = entry.isSerial
                        ? await this._loadSerialPageForSeason(preferred.url, seasonNumber)
                        : await this._fetchKodikPage(preferred.url);
                    if (!isCurrent()) return false;
                    if (switched) page = switched;
                } catch { /* Keep the default translation. */ }
            }
        }

        const requestedEp = Number(options.episode ?? options.resolvedEpisodeNumber) || 1;
        const activeEpisode = entry.isSerial
            ? (page.episodes.find(ep => ep.number === requestedEp) || null)
            : null;

        if (entry.isSerial && page.episodes.length > 0 && !activeEpisode) {
            container.innerHTML = `<div class="video-placeholder"><span>Серия ${KodikParser.escapeHtml(requestedEp)} недоступна на Kodik</span></div>`;
            delete container.__kodikNativeState;
            return false;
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
            isSerial: entry.isSerial,
            seasonNumber: page.activeSeason ?? (Number(options.season ?? options.resolvedSeasonNumber) || 1),
            episodeNumber: activeEpisode ? activeEpisode.number : null,
            targetEmbedUrl,
            streams,
            stream: this.pickStream(streams),
            options: { ...options }
        };
        state.mountSources = this.buildMountSources(state);
        state.mountOptions = this.buildMountOptions(container, state);

        const rendered = await super.renderPlayer(container, state.mountSources, state.mountOptions);
        if (!rendered || !isCurrent()) return false;

        this.mountNativeBridge(container, state);
        const video = container.querySelector?.('video');
        if (video) {
            this._watchNativeStalls(container, state, video, () => container.__kodikNativeState === state && isCurrent());
        }
        return true;
    }

    async applyEpisodeSelection(container, selection) {
        const state = container?.__kodikNativeState;
        const episodeNumber = Number(selection?.episodeNumber);
        if (!state || !state.isSerial || !Number.isFinite(episodeNumber)) return false;

        const renderId = ++this._renderSequence;
        const isCurrent = () => renderId === this._renderSequence
            && container.__kodikNativeState === state
            && (!state.options.isRequestCurrent || state.options.isRequestCurrent());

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
        state.streams = streams;
        state.stream = this.pickStream(streams);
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
        const state = container?.__kodikNativeState;
        const episodeNumber = Number(selection?.episodeNumber);
        if (!state || !state.isSerial || !Number.isFinite(episodeNumber)) return false;
        const episode = state.page?.episodes?.find(ep => ep.number === episodeNumber);
        if (!episode?.url || episode.url === state.targetEmbedUrl) return false;
        const streams = await this._resolveStreams(episode.url);
        return streams.length > 0;
    }

    switchNativeQuality(container, height) {
        const state = container?.__kodikNativeState;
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

    async switchNativeDub(container, translationId) {
        const state = container?.__kodikNativeState;
        const translation = state?.page?.translations?.find(t => t.id === String(translationId));
        if (!state || !translation || translation.id === state.page.activeTranslationId) return false;

        this._preferredTranslation = translation.id;
        this._preferenceRevision += 1;
        this.persistTitlePreferences(state.options.movieId, { translationId: translation.id });

        container.querySelectorAll?.('[data-voiceover-option]').forEach(item => {
            item.classList.toggle('active', item.dataset.voiceoverOption === translation.id);
        });

        const renderId = ++this._renderSequence;
        const isCurrent = () => renderId === this._renderSequence
            && container.__kodikNativeState === state
            && (!state.options.isRequestCurrent || state.options.isRequestCurrent());

        let nextPage;
        try {
            nextPage = state.isSerial
                ? await this._loadSerialPageForSeason(translation.url, state.seasonNumber)
                : await this._fetchKodikPage(translation.url);
        } catch {
            return false;
        }
        if (!isCurrent() || !nextPage) return false;

        const episode = state.isSerial
            ? (nextPage.episodes.find(ep => ep.number === state.episodeNumber) || nextPage.episodes[0])
            : null;
        const targetUrl = episode ? episode.url : nextPage.pageUrl;
        const streams = await this._resolveStreams(targetUrl);
        if (!isCurrent()) return false;

        if (streams.length === 0) {
            return this._mountIframeFallback(container, targetUrl, state.options);
        }

        state.page = nextPage;
        state.targetEmbedUrl = targetUrl;
        state.streams = streams;
        state.stream = this.pickStream(streams);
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
        return [
            { name: this.name, url: state.stream.url, type: 'hls', parserId: this.id },
            { name: this.name, url: state.targetEmbedUrl, type: 'iframe', parserId: this.id }
        ];
    }

    /** @private */
    buildMountOptions(container, state) {
        return {
            ...state.options,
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

    /** @private */
    mountNativeBridge(container, state) {
        this.unmountNativeBridge(container);
        const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
        if (!doc) return;
        container.__kodikNativeState = state;

        const video = container.querySelector?.('video');
        if (video) {
            if (state.isSerial) video.dataset.canonicalEpisodeNav = 'true';
            else delete video.dataset.canonicalEpisodeNav;
            video.dataset.progressOwner = 'canonical';
        }

        const hasDubs = state.page.translations.length > 1;
        const hasQualities = state.streams.length > 1;
        if (!hasDubs && !hasQualities) return;

        const bridge = doc.createElement('div');
        bridge.className = 'player-surface__bridge';
        bridge.hidden = true;
        bridge.setAttribute('aria-hidden', 'true');
        bridge.dataset.kodikBridge = 'true';

        if (hasDubs) {
            const list = doc.createElement('div');
            list.dataset.playerVoiceoverSource = this.id;
            state.page.translations.forEach(translation => {
                const item = doc.createElement('div');
                item.dataset.voiceoverOption = translation.id;
                item.textContent = translation.name;
                if (translation.id === state.page.activeTranslationId) item.classList.add('active');
                item.addEventListener('click', event => {
                    event.stopPropagation?.();
                    void this.switchNativeDub(container, translation.id);
                });
                list.appendChild(item);
            });
            bridge.appendChild(list);
        }

        if (hasQualities) {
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
        }

        container.appendChild(bridge);
    }

    /** @private */
    unmountNativeBridge(container) {
        if (!container) return;
        container.querySelectorAll?.('[data-kodik-bridge]').forEach(node => node.remove());
        delete container.__kodikNativeState;
    }

    /** @private */
    _watchNativeStalls(container, state, video, isCurrent, { started = false } = {}) {
        video._movieExtensionStopStallWatch?.();
        video._movieExtensionStopStallWatch = null;
        video._kodikStopStallWatch?.();
        video._kodikStopStallWatch = window.HlsPlaybackFactory?.watchStalls?.(video, () => {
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
        if (!video || !state.stream || container.__kodikNativeState !== state
            || (state.options.isRequestCurrent && !state.options.isRequestCurrent())) return false;

        const resumeAt = startAt != null ? Math.max(0, Number(startAt) || 0) : (Number(video.currentTime) || 0);
        const wasPlaying = play != null ? Boolean(play) : (!video.paused && !video.ended);
        const url = state.stream.url;
        const swapToken = {};
        video._kodikSwapToken = swapToken;

        if (video._kodikRestoreMetadata) {
            video.removeEventListener('loadedmetadata', video._kodikRestoreMetadata);
            video._kodikRestoreMetadata = null;
        }
        try { video._movieExtensionHls?.destroy?.(); } catch { /* ignore */ }
        video._movieExtensionHls = null;
        video._movieExtensionStreamFailed = false;

        const isCurrent = () => container.__kodikNativeState === state
            && container.querySelector?.('video') === video
            && video._kodikSwapToken === swapToken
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
            if (video._kodikRestoreMetadata === restore) video._kodikRestoreMetadata = null;
            if (!isCurrent()) return;
            if (resumeAt > 0) {
                try { video.currentTime = resumeAt; } catch { /* ignore */ }
            }
            if (wasPlaying) {
                try { Promise.resolve(video.play?.()).catch(() => {}); } catch { /* ignore */ }
            }
        };
        video._kodikRestoreMetadata = restore;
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
            if (stored.translationId) {
                this._preferredTranslation = String(stored.translationId);
            }
        }).catch(() => {});
    }

    persistTitlePreferences(movieId, patch) {
        const prefs = globalThis.WatchPreferences;
        if (!movieId || !prefs?.patch) return;
        Promise.resolve(prefs.patch(movieId, patch)).catch(() => {});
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

    /** @private */
    async _loadSerialPageForSeason(pageUrl, seasonNumber) {
        const initial = await this._fetchKodikPage(pageUrl);
        if (!initial || !Number.isFinite(seasonNumber) || seasonNumber <= 0) return initial;
        if (initial.activeSeason === seasonNumber) return initial;
        const targetSeason = initial.seasons.find(s => s.number === seasonNumber);
        if (!targetSeason?.url || targetSeason.url === initial.pageUrl) return initial;
        return this._fetchKodikPage(targetSeason.url);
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

    static escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }
}

if (typeof window !== 'undefined') {
    window.KodikParser = KodikParser;
    window.KodikTokenStore = KodikTokenStore;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { KodikParser, KodikTokenStore };
}
