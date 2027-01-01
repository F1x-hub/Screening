// A search that found nothing is not asked again for this long; a failed one always is.
const PARSER_SEARCH_MISS_TTL_MS = 3 * 60 * 1000;
const PARSER_SEARCH_MISS_LIMIT = 300;
// One broken provider is written to PlayerMetrics at most this often per page.
const PARSER_SEARCH_FAIL_GAP_MS = 10 * 60 * 1000;
const PARSER_SEARCH_STORE_PREFIX = 'parserSearchCacheV1:';
const PARSER_SEARCH_STORE_LIMIT = 150;

/** A text of the player's group in the page's language. */
const parserText = (key, fallback, params = {}) => globalThis.PlayerLocale?.t?.(key, params, fallback) || fallback;
/** A line in place of the player. */
const showParserNote = (container, key, fallback) => {
    container.innerHTML = `<div class="video-placeholder"><span>${parserText(key, fallback)}</span></div>`;
};

/**
 * BaseParserService - Abstract base class for all video source parsers.
 * All parsers MUST extend this class and implement search() and getVideoSources().
 * 
 * @abstract
 */
class BaseParserService {
    /**
     * @param {Object} config
     * @param {string} config.id - Unique parser identifier (e.g. 'exfs', 'seasonvar')
     * @param {string} config.name - Human-readable name (e.g. 'Ex-FS', 'Seasonvar')
     * @param {string} config.baseUrl - Base URL of the source website
     * @param {number} [config.cacheTTL=3600000] - Cache TTL in ms (default: 1 hour)
     * @param {number} [config.requestTimeoutMs=8000] - Per-request network deadline in ms
     * @param {number} [config.persistentSearchTTL=0] - How long a found provider page is
     *   kept in `chrome.storage.local` across page loads; 0 keeps it in memory only
     */
    constructor({ id, name, baseUrl, cacheTTL = 3600000, requestTimeoutMs = 8000, persistentSearchTTL = 0 }) {
        if (new.target === BaseParserService) {
            throw new TypeError('BaseParserService is abstract and cannot be instantiated directly');
        }
        if (!id || !name) {
            throw new Error('Parser must have id and name');
        }

        /** @type {string} */
        this.id = id;
        /** @type {string} */
        this.name = name;
        /** @type {string} */
        this.baseUrl = baseUrl;
        /** @type {number} */
        this.cacheTTL = cacheTTL;
        /** @type {number} */
        this.requestTimeoutMs = requestTimeoutMs;
        /** @private @type {Map<string, {data: any, timestamp: number}>} */
        this._searchCache = new Map();
        /** @private @type {Map<string, Promise<any>>} */
        this._searchInFlight = new Map();
        /** @private @type {Map<string, {data: Array<VideoSource>, timestamp: number}>} */
        this._sourceCache = new Map();
        this._embedChecks = new Map();
        /** @private @type {Map<string, Promise<Array<VideoSource>>>} */
        this._sourceInFlight = new Map();
        /** @private @type {number} */
        this._cacheGeneration = 0;
        /** @private @type {Map<string, number>} An honest "no such title", for a short while. */
        this._searchMisses = new Map();
        this.searchMissTTL = PARSER_SEARCH_MISS_TTL_MS;
        this.persistentSearchTTL = persistentSearchTTL;
        /** @private */
        this._searchFailReportedAt = 0;
        /** @private @type {Promise<void>} Serializes writes of the persistent search cache. */
        this._persistQueue = Promise.resolve();
    }

    // ─── Abstract Methods (MUST be implemented) ───────────────────────

    /**
     * Search for a movie/series by title and year.
     * @param {string} title - Movie or series title
     * @param {string|number|null} year - Release year
     * @returns {Promise<SearchResult|null>} Found result or null
     * @abstract
     */
    async search(title, year) {
        throw new Error(`${this.constructor.name}.search() is not implemented`);
    }

    /**
     * Get video sources/players from a search result.
     * @param {SearchResult} searchResult - Result from search()
     * @returns {Promise<Array<VideoSource>>} List of video sources
     * @abstract
     */
    async getVideoSources(searchResult) {
        throw new Error(`${this.constructor.name}.getVideoSources() is not implemented`);
    }

    // ─── Optional Methods (CAN be overridden) ─────────────────────────

    /**
     * Render a player for this parser's sources.
     * Default implementation prefers getPlayerType(), then falls back to any valid source type.
     * Override for custom player UIs (e.g. Seasonvar's episode selector).
     * 
     * @param {HTMLElement} container - DOM container element
     * @param {Array<VideoSource>} sources - Video sources
     * @param {Object} [options] - Additional options
     * @param {'film'|'series'} [options.pageVideo] - The page keeps the place of this video
     *     (ProgressService) and, in a series, moves between its episodes. It stands in the markup
     *     because the player's script takes a video over the moment it is in the page: marked
     *     later, it also gets the script's own place, one per title, and the next episode
     *     starts where the last one stopped.
     * @returns {boolean} Whether a compatible source was rendered
     */
    renderPlayer(container, sources, options = {}) {
        if (!sources || sources.length === 0) {
            showParserNote(container, 'source_failed', 'Не удалось загрузить источник.');
            return false;
        }

        const preferredPlayerType = this.getPlayerType();
        const compatibleSources = sources.filter(candidate => this.supportsSourceType(candidate));
        const preferred = compatibleSources.filter(candidate =>
            this.getSourcePlayerType(candidate) === preferredPlayerType
        );
        const isHealthy = candidate => !BalancerDomains.isKnownFailedUrl(candidate.url)
            && !BaseParserService.isEmbedHostFailed(candidate.url);
        const source = preferred.find(isHealthy)
            || preferred.find(candidate => !BalancerDomains.isKnownFailedUrl(candidate.url))
            || preferred[0]
            || compatibleSources.find(isHealthy)
            || compatibleSources.find(candidate => !BalancerDomains.isKnownFailedUrl(candidate.url))
            || compatibleSources[0];
        if (!source) {
            console.warn(`[BaseParserService] ${this.id} has no supported iframe/video sources`);
            showParserNote(container, 'source_failed', 'Не удалось загрузить источник.');
            return false;
        }

        const playerType = this.getSourcePlayerType(source);
        let greets = false;

        container._hlsMountVideo = null;
        if (container._hlsInstance) {
            try { container._hlsInstance.destroy?.(); } catch { /* ignore */ }
            container._hlsInstance = null;
        }

        if (playerType === 'video') {
            const isHls = source.type === 'hls' || source.url?.includes('.m3u8');
            const mediaSrc = toPlayerMediaSrcAttribute(source.url);
            if (!mediaSrc) {
                console.warn(`[${this.name}] Rejected media URL with an unsupported scheme`);
                showParserNote(container, 'source_bad_address', 'Источник прислал неверный адрес видео.');
                return false;
            }
            const owner = !options.pageVideo ? ''
                : ` data-progress-owner="canonical"${options.pageVideo === 'series' ? ' data-canonical-episode-nav="true"' : ''}`;
            if (isHls) {
                container.innerHTML = `<video class="player-surface__media" controls playsinline${owner}></video>`;
            } else {
                container.innerHTML = `<video class="player-surface__media" controls playsinline${owner} src="${mediaSrc}"><source src="${mediaSrc}" type="video/mp4"></video>`;
            }
            const video = container.querySelector?.('video');

            if (isHls && video && typeof window !== 'undefined') {
                container._hlsMountVideo = video;
                const isCurrent = () => container._hlsMountVideo === video
                    && !video._movieExtensionStreamFailed
                    && (!options.isRequestCurrent || options.isRequestCurrent());
                const fail = (reason, data) => {
                    if (!isCurrent()) return false;
                    return this._handleStreamFailure({ container, video, failedSource: source, sources, options, reason, data });
                };
                const mountHls = () => {
                    if (!isCurrent()) return;
                    const factory = window.HlsPlaybackFactory;
                    const hls = factory?.create(video, source.url, {
                        networkProfile: 'remote',
                        onSourceExpired: options.onSourceExpired,
                        isCurrent,
                        beforeLoad: (instance) => {
                            container._hlsInstance = instance;
                            video._movieExtensionHls = instance;
                        },
                        onFatal: ({ reason, data }) => fail(reason, data)
                    });
                    if (hls && isCurrent()) {
                        container._hlsInstance = hls;
                        video._movieExtensionHls = hls;
                        // The shared native-player menu owns all visible controls.
                        // Keep the HLS instance on its media element so that menu can
                        // expose its quality choices without creating a second control.
                        video.dataset.playerProvider = this.id;
                        // hls.js adapts by itself, so there is no step down here: a film that
                        // still stops for good in plain view goes to the next source. A parser
                        // with its own quality ladder (AnimeGo) replaces this watcher.
                        video._movieExtensionStopStallWatch?.();
                        video._movieExtensionStopStallWatch = factory.watchStalls?.(video, () => false, {
                            onStuck: () => fail('playback-stalled')
                        }) || null;
                    } else if (!hls) fail('unsupported');
                };

                if (typeof Hls !== 'undefined') {
                    mountHls();
                } else if (window.LazyLoader) {
                    window.LazyLoader.loadScript('../../shared/lib/hls.min.js').then(mountHls).catch(err => {
                        console.warn('[BaseParserService] Failed to load HLS library:', globalThis.PlayerDiagnostics?.sanitizeError(err) || { category: 'unknown' });
                        fail('unsupported');
                    });
                } else fail('unsupported');
            }
        } else {
            const frameUrl = BalancerDomains.actualize(this.getFrameUrl(source, options));
            const iframeSourceUrl = toPlayerFrameSrcAttribute(withVenomAdFreeParam(frameUrl, this.baseUrl));
            if (!iframeSourceUrl) {
                console.warn(`[${this.name}] Rejected player URL with an unsupported scheme`);
                showParserNote(container, 'source_bad_address', 'Источник прислал неверный адрес видео.');
                return false;
            }
            greets = carriesPlayerScripts(frameUrl) || (isVenomProviderUrl(frameUrl)
                && typeof globalThis.chrome?.scripting?.registerContentScripts === 'function');
            const iframeReferrerPolicy = isVenomProviderUrl(frameUrl)
                ? ' referrerpolicy="no-referrer"'
                : '';
            const sandbox = typeof window !== 'undefined'
                ? window.MovieDetailsPlayerSurface?.getProviderSandbox?.(frameUrl) : null;
            const sandboxAttribute = sandbox ? ` sandbox="${escapePlayerAttribute(sandbox)}"` : '';
            container.innerHTML = `<iframe class="player-surface__media" src="${iframeSourceUrl}"${iframeReferrerPolicy}${sandboxAttribute} allowfullscreen allow="autoplay; fullscreen" title="${escapePlayerAttribute(this.name)} player"></iframe>`;
        }

        const lifecycle = typeof window !== 'undefined' ? window.PlayerSourceLifecycle : null;
        const playerElement = container.querySelector?.(playerType === 'video' ? 'video' : 'iframe');
        if (playerElement) {
            playerElement.dataset.playerSourceActive = 'true';
            if (options.requestId !== null && options.requestId !== undefined) {
                playerElement.dataset.playerRequestId = String(options.requestId);
            }
        }
        if (lifecycle && playerElement && options.lifecycle !== false) {
            container._playerSourceWatcher?.cancel?.();
            // A runtime fallback renders off-DOM and is then swapped in; its
            // overlay belongs to the element's real host.
            const lifecycleHost = options.lifecycleHost || container;
            const onState = (state, detail) => {
                if (options.isRequestCurrent && !options.isRequestCurrent()) return;
                if (detail?.reason === 'provider-unreachable') {
                    void this._replaceSilentFrame({ frame: playerElement, container, source, sources, options });
                    return;
                }
                lifecycle.setState(lifecycleHost, state, {
                    message: state === 'loading'
                        ? parserText('loading_source_named', `Загрузка «${this.name}»…`, { source: this.name }) : undefined,
                    onRetry: options.onRetry || (() => this.renderPlayer(container, sources, options)),
                    onResearch: options.onResearch,
                    onTryOther: options.onTryOther
                });
                options.onLifecycleState?.(state, { ...detail, source, parserId: this.id });
            };
            const watch = playerType === 'video' ? lifecycle.watchVideo : lifecycle.watchIframe;
            container._playerSourceWatcher = watch(playerElement, {
                timeoutMs: options.timeoutMs,
                greets,
                isRequestCurrent: options.isRequestCurrent,
                onState
            });
        }

        // Mount first; probe availability in parallel. Ignore stale mounts.
        if (playerType === 'iframe' && playerElement
            && (BaseParserService.isCheckableEmbedUrl(BalancerDomains.actualize(source.url)) || BalancerDomains.isUnknownEmbed(source.url))) {
            const mountedHost = BalancerDomains.actualHost;
            void this.checkEmbedAvailable(source.url).then(available => {
                if (!playerElement.isConnected
                    || (options.isRequestCurrent && !options.isRequestCurrent())) return;
                // The balancer moved while this frame loaded, or the page printed its new
                // domain before anyone knew it: the same sources work from there.
                if (BalancerDomains.actualHost !== mountedHost && container.isConnected) {
                    this.renderPlayer(container, sources, options);
                    return;
                }
                if (available) return;
                this._handleStreamFailure({ container, video: playerElement, failedSource: source,
                    sources, options, reason: 'embed-missing' });
            });
        }
        return true;
    }

    /**
     * A frame loaded without a word from the extension's scripts (PlayerSourceLifecycle.watchIframe).
     * On a site the manifest names for them that is Chrome's own error page: the site did not open.
     * On a domain the balancer has just moved to they may be missing: the viewer is asked for access,
     * or they are registered again and the frame is mounted once more. Then the next source takes over.
     * @private
     */
    async _replaceSilentFrame({ frame, container, source, sources, options }) {
        const isCurrent = () => frame.isConnected && (!options.isRequestCurrent || options.isRequestCurrent());
        const isNamed = carriesPlayerScripts(frame.src);
        const domain = BalancerDomains.domainOf(BalancerDomains.actualHost);
        const isBalancer = isVenomProviderUrl(frame.src);
        console.warn('[BaseParserService] The player frame stayed silent', {
            providerId: globalThis.PlayerDiagnostics?.safeSourceId(this.id) || 'unknown', ...(isBalancer && { domain })
        });
        if (isBalancer && !await BalancerDomains.hasAccess()) {
            if (isCurrent()) this._askForFrameAccess({ container, sources, options });
            return;
        }
        if (!isNamed && !options.frameRecovery && container.isConnected) {
            await BalancerDomains.attachFrameScripts({ force: true });
            if (isCurrent()) this.renderPlayer(container, sources, { ...options, frameRecovery: true });
            return;
        }
        if (isCurrent()) this._handleStreamFailure({ container, video: frame, failedSource: source, sources, options,
            reason: isNamed ? 'provider-unreachable' : 'player-missing' });
    }

    /**
     * The balancer left the zone the extension has access to. Chrome asks the viewer once;
     * the request needs their click, so the player offers it.
     * @private
     */
    _askForFrameAccess({ container, sources, options }) {
        const lifecycle = typeof window !== 'undefined' ? window.PlayerSourceLifecycle : null;
        lifecycle?.setState(options.lifecycleHost || container, 'error', {
            message: parserText('source_moved', 'Источник переехал на новый адрес. Нажмите «Повторить» и разрешите доступ: Chrome спросит один раз.'),
            onRetry: async () => {
                await BalancerDomains.requestAccess();
                this.renderPlayer(container, sources, { ...options, frameRecovery: false });
            },
            onResearch: options.onResearch,
            onTryOther: options.onTryOther
        });
        options.onLifecycleState?.('error', { reason: 'frame-access', parserId: this.id });
    }

    /**
     * A stream failed after HlsPlaybackFactory exhausted its recovery (expired
     * signed manifest, repeated network or decode failures). Swap the player in
     * place for the next compatible source of this parser (for example the
     * Rutube embed after its direct HLS), or show the source error state.
     * @returns {boolean} true when a fallback source was mounted
     * @private
     */
    _handleStreamFailure({ container, video, failedSource, sources, options = {}, reason, data }) {
        if (options.isRequestCurrent && !options.isRequestCurrent()) return false;
        if (!video || video._movieExtensionStreamFailed) return false;
        video._movieExtensionStreamFailed = true;

        const hls = video._movieExtensionHls;
        // Policy failures already destroy their transport in the factory.
        if (reason !== 'policy') {
            try { hls?.destroy?.(); } catch { /* ignore */ }
        }
        video._movieExtensionHls = null;
        if (container?._hlsInstance === hls) container._hlsInstance = null;

        // The shared cleaner may have wrapped this same element in its UI.
        const mountRoot = video.closest?.('.native-player-wrapper') || video;
        const host = mountRoot.parentElement || container;
        const failedSourceUrls = [...(options.failedSourceUrls || []), failedSource?.url].filter(Boolean);
        const remaining = (sources || []).filter(candidate =>
            candidate
            && candidate !== failedSource
            && !failedSourceUrls.includes(candidate.url)
            && this.supportsSourceType(candidate)
        );

        console.warn('[BaseParserService] Stream failed', {
            providerId: globalThis.PlayerDiagnostics?.safeSourceId(this.id) || 'unknown', fallback: remaining.length > 0
        });

        const doc = typeof document !== 'undefined' ? document : null;
        if (remaining.length > 0 && doc && mountRoot.parentElement) {
            const staging = doc.createElement('div');
            const fallbackOptions = { ...options, failedSourceUrls, lifecycleHost: host };
            const rendered = this.renderPlayer(staging, remaining, fallbackOptions);
            const replacement = staging.firstElementChild;
            if (rendered && replacement) {
                container?._playerSourceWatcher?.cancel?.();
                mountRoot.replaceWith(replacement);
                if (container) {
                    container._hlsInstance = staging._hlsInstance || null;
                    container._playerSourceWatcher = staging._playerSourceWatcher || null;
                }
                options.onSourceFallback?.({ from: failedSource, reason, parserId: this.id });
                return true;
            }
        }

        const messages = {
            'embed-missing': () => parserText('not_on_source', `На «${this.name}» этого видео нет.`, { source: this.name }),
            'provider-unreachable': () => (globalThis.navigator?.onLine === false
                ? parserText('no_internet', 'Нет подключения к интернету.')
                : parserText('source_unreachable', 'Сайт источника не открывается в этом браузере.'))
        };
        const lifecycle = typeof window !== 'undefined' ? window.PlayerSourceLifecycle : null;
        lifecycle?.setState(host, 'error', {
            message: messages[reason]?.()
                || parserText('source_link_dead', 'Видео не открылось: ссылка устарела или источник не отвечает.'),
            onRetry: options.onRetry || (() => this.renderPlayer(container, sources, options)),
            onResearch: options.onResearch,
            onTryOther: options.onTryOther
        });
        options.onLifecycleState?.('error', { reason: reason || 'stream-failed', source: failedSource, data, parserId: this.id });
        return false;
    }

    /**
     * The address a source's frame is opened at. An Allplay frame (the player behind
     * Ex-FS, KinoGo's stravers/allarknow mirrors and Alloha) opens a series on its last
     * episode, and its menu drops to the first episode after a season change, so it
     * takes the season and episode in its address instead (`options.season`,
     * `options.episode`). Other frames open at the source's own address.
     * @param {VideoSource} source
     * @param {Object} [options] The render options
     * @returns {string}
     */
    getFrameUrl(source, options = {}) {
        return allplayEpisodeFrameUrl(source?.url, options?.season, options?.episode);
    }

    /**
     * Check whether a VideoSource can be mounted by the base renderer.
     * Compatibility belongs to the individual source; getPlayerType() is only a preference.
     * @param {VideoSource} source
     * @returns {boolean}
     */
    supportsSourceType(source) {
        return this.getSourcePlayerType(source) !== null;
    }

    /**
     * Resolve the DOM player type for one source.
     * Legacy sources without a type are treated as iframe sources.
     * @param {VideoSource} source
     * @returns {'iframe'|'video'|null}
     */
    getSourcePlayerType(source) {
        const sourceType = source?.type || 'iframe';
        if (sourceType === 'iframe') return 'iframe';
        if (sourceType === 'video' || sourceType === 'hls') return 'video';
        return null;
    }

    /**
     * Return the player type this parser uses.
     * @returns {'iframe'|'video'|'custom'} Player type
     */
    getPlayerType() {
        return 'iframe';
    }

    /**
     * Qualities for the player's settings menu: «Авто · 1080p» first, where the connection chooses.
     * @param {Array<{height: number}>} streams - best first
     * @param {{height: number}} playing
     * @param {boolean} isAutomatic
     * @returns {Array<{id: string, name: string, isActive: boolean}>}
     */
    qualityEntries(streams, playing, isAutomatic) {
        const auto = parserText('auto', 'Авто');
        return [
            { id: 'auto', name: isAutomatic ? `${auto} · ${playing.height}p` : auto, isActive: isAutomatic },
            ...streams.map(stream => ({
                id: String(stream.height), name: `${stream.height}p`, isActive: !isAutomatic && stream === playing
            }))
        ];
    }

    /**
     * Fills a hidden list beside the video. The player's settings menu (player-cleaner) reads its
     * entries and presses the chosen one.
     * @param {HTMLElement} list
     * @param {'qualityOption'|'voiceoverOption'} key - dataset name of an entry's id
     * @param {Array<{id: string, name: string, isActive: boolean}>} entries
     * @param {(id: string) => void} choose
     */
    fillMenuList(list, key, entries, choose) {
        list.replaceChildren(...entries.map(({ id, name, isActive }) => {
            const entry = list.ownerDocument.createElement('button');
            entry.type = 'button';
            entry.dataset[key] = id;
            entry.textContent = name;
            entry.classList.toggle('active', isActive);
            entry.addEventListener('click', event => {
                event.stopPropagation();
                choose(id);
            });
            return entry;
        }));
    }

    /**
     * Return the list of supported movie types for this parser.
     * Return null to indicate all types are supported.
     * @returns {Array<string>|null} Supported types (e.g. ['tv-series', 'cartoon', 'anime']) or null for all
     */
    getSupportedTypes() {
        return null;
    }

    /**
     * Check if this parser supports the given movie type.
     * @param {string} movieType - The movie type to check
     * @returns {boolean}
     */
    supportsType(movieType) {
        const supported = this.getSupportedTypes();
        if (!supported) return true; // null = all types supported
        return supported.includes(movieType);
    }

    /**
     * Check whether this parser should be offered for a concrete title.
     * Defaults to the media-type gate; parsers whose audience is not a type
     * (for example anime, which providers label as series or films) override it.
     * @param {Object|null} _movie - Selected movie DTO
     * @param {string|null} mediaType - Normalized media type, if known
     * @returns {boolean}
     */
    supportsMedia(_movie, mediaType) {
        return !mediaType || this.supportsType(mediaType);
    }

    isSearchResultCompatible(_result, _movieType) {
        return true;
    }

    /** A text of the player's group in the page's language. */
    text(key, fallback, params = {}) {
        return parserText(key, fallback, params);
    }

    // ─── Cards in Place of the Player ─────────────────────────────────

    /**
     * @param {Object} buttons - onRetry, onResearch and onTryOther of the render options
     * @returns {boolean} false, like every render that mounted no player
     */
    showCard(container, state, message, { onRetry, onResearch, onTryOther } = {}) {
        container.innerHTML = '';
        if (typeof window !== 'undefined') {
            window.PlayerSourceLifecycle?.setState(container, state, { message, onRetry, onResearch, onTryOther });
        }
        return false;
    }

    /**
     * The source has the title, only not this episode. Never another episode under its name, and
     * not a failure of the source: the viewer picks another episode or source.
     */
    showMissingEpisode(container, options) {
        const params = {
            source: this.name,
            season: options.season ?? options.resolvedSeasonNumber ?? 1,
            episode: options.episode ?? options.resolvedEpisodeNumber
        };
        this.showCard(container, 'unavailable',
            parserText('episode_missing', 'На «{source}» нет серии S{season}E{episode}.', params), { ...options, onRetry: null });
        options.onLifecycleState?.('unavailable', { reason: 'episode-unavailable', parserId: this.id });
        return false;
    }

    /** The source did not give its video: a failed start, so an automatic run moves on. */
    showLoadFailure(container, options) {
        this.showCard(container, 'error',
            parserText('source_load_failed', 'Не удалось получить видео с «{source}».', { source: this.name }), options);
        options.onLifecycleState?.('error', { reason: 'provider-unavailable', parserId: this.id });
        return false;
    }

    // ─── Title Matching ───────────────────────────────────────────────

    /**
     * Lowercase, fold ё to е, and reduce punctuation to single spaces.
     * @param {*} value
     * @returns {string}
     */
    static normalizeTitle(value) {
        return String(value ?? '')
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[^a-zа-я0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * normalizeTitle() without spaces, for exact-title comparisons.
     * @param {*} value
     * @returns {string}
     */
    static compactTitle(value) {
        return BaseParserService.normalizeTitle(value).replace(/\s/g, '');
    }

    /**
     * Whole-word title comparison shared by search-page parsers.
     * Sequel and part numbers must agree, so "Джон Уик" does not match
     * "Джон Уик 3", and a bracketed release year in the provider title is
     * ignored. With `allowSeriesSuffix` an explicit season suffix
     * ("Джек Ричер 4 сезон") is stripped from the found title.
     * @param {string} foundTitle
     * @param {string} targetTitle
     * @param {{allowSeriesSuffix?: boolean}} [options]
     * @returns {boolean}
     */
    isTitleMatch(foundTitle, targetTitle, options = {}) {
        if (!foundTitle || !targetTitle) return false;
        const normalize = BaseParserService.normalizeTitle;
        let cleanFound = normalize(String(foundTitle).replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' '));
        const cleanTarget = normalize(targetTitle);
        if (!cleanFound || !cleanTarget) return false;
        if (cleanFound === cleanTarget) return true;

        if (options.allowSeriesSuffix) {
            cleanFound = cleanFound.replace(
                /\s+(?:(?:\d+|i|ii|iii|iv|v|vi|vii|viii|ix|x)\s+)?(?:сезон(?:а|ов)?|season|series)(?:\s.*)?$/i,
                ''
            ).trim();
            if (cleanFound === cleanTarget) return true;
        }

        const romanMap = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
        const extractNumbers = words => words
            .filter(word => /^(?:\d+|i|ii|iii|iv|v|vi|vii|viii|ix|x)$/.test(word))
            .map(word => romanMap[word] || String(Number(word)));

        const targetWordList = cleanTarget.split(' ');
        const foundWordList = cleanFound.split(' ');
        const targetNumbers = extractNumbers(targetWordList);
        const foundNumbers = extractNumbers(foundWordList);

        if (targetNumbers.length > 0) {
            if (!targetNumbers.every(num => foundNumbers.includes(num))) return false;
        } else if (foundNumbers.some(num => num !== '1')) {
            return false;
        }

        const targetWords = targetWordList.filter(word => word.length > 1);
        const foundWords = foundWordList.filter(word => word.length > 1);
        if (targetWords.length === 0) return false;

        const foundWordSet = new Set(foundWordList);
        const targetWordSet = new Set(targetWordList);
        const targetInFound = targetWords.every(word => foundWordSet.has(word));
        const foundInTarget = foundWords.length >= 2 && foundWords.every(word => targetWordSet.has(word));
        return targetInFound || foundInTarget;
    }

    /**
     * Rank title-matched candidates by release year and exact title, and
     * reject a best candidate whose year diverges by more than two years
     * unless its title is an exact match.
     * @param {Array<{title: string, year?: string|number|null}>} matches
     * @param {string} targetTitle
     * @param {string|number|null} targetYear
     * @param {(candidate: Object) => number} [extraScore]
     * @returns {Object|null}
     */
    rankTitleMatches(matches, targetTitle, targetYear, extraScore = null) {
        if (!Array.isArray(matches) || matches.length === 0) return null;
        const year = Number.parseInt(targetYear, 10);
        const hasYear = Number.isFinite(year);
        const target = BaseParserService.compactTitle(targetTitle);
        const scored = matches.map((candidate, index) => {
            let score = 0;
            const candidateYear = Number.parseInt(candidate.year, 10);
            if (hasYear && Number.isFinite(candidateYear)) {
                const diff = Math.abs(candidateYear - year);
                if (diff === 0) score += 100;
                else if (diff <= 1) score += 50;
                else score -= Math.min(100, diff * 10);
            }
            if (BaseParserService.compactTitle(candidate.title) === target) score += 50;
            if (typeof extraScore === 'function') score += extraScore(candidate) || 0;
            return { candidate, score, index };
        });
        scored.sort((a, b) => b.score - a.score || a.index - b.index);
        return scored[0].candidate;
    }

    /**
     * Whether a candidate's year diverges from the target by more than two years.
     * @param {Object} candidate
     * @param {string|number|null} targetYear
     * @returns {boolean}
     */
    /**
     * Last line of defence shared by every source: a result whose year or title
     * says it is another film (a remake, a namesake, an unrelated upload) is
     * dropped, so the player never opens «not that movie».
     *  - Films: a known result year must be within ±1 of the target year.
     *    Series are exempt (later seasons legitimately carry later years).
     *  - Title: one of the result's title variants («Рус / Original») must match
     *    the requested title or the original title, unless the parser already
     *    verified the title itself (`titleVerified`) or matches titles its own
     *    way (`ownTitleMatching`, e.g. stem-based anime matching).
     */
    verifySearchResult(result, title, year, options = {}) {
        if (!result || this.skipResultVerification) return true;
        const mediaType = options?.mediaType || null;
        const series = this.isSeriesMediaType?.(mediaType) || options?.seasonNumber != null;
        const target = Number.parseInt(year, 10);
        const found = Number.parseInt(result.year, 10);
        if (!series && Number.isFinite(target) && Number.isFinite(found) && Math.abs(found - target) > 1) return false;

        if (result.titleVerified || this.ownTitleMatching || !result.title) return true;
        const wanted = [title, options?.altName].filter(value => typeof value === 'string' && value.trim());
        if (!wanted.length) return true;
        const variants = String(result.title).split(/\s+\/\s+|\s+\|\s+/).map(part => part.trim()).filter(Boolean);
        return variants.some(variant => wanted.some(name => {
            if (BaseParserService.compactTitle(variant) === BaseParserService.compactTitle(name)) return true;
            return this.isTitleMatch(variant, name, { allowSeriesSuffix: series })
                && BaseParserService.extraTitleWords(variant, name, series) <= (BaseParserService.significantWords(name).length >= 3 ? 1 : 0);
        }));
    }

    /** Words that providers add around a title and that never make it another film. */
    static get TITLE_NOISE_WORDS() {
        return new Set(['фильм', 'фильма', 'кино', 'мультфильм', 'мультик', 'аниме', 'сериал', 'смотреть', 'онлайн', 'бесплатно',
            'хорошем', 'качестве', 'полный', 'полностью', 'hd', 'fullhd', 'full', 'uhd', '4k', '4к', '1080', '1080p', '720', '720p',
            'год', 'года', 'г', 'русская', 'озвучка', 'дубляж', 'дублированный', 'the', 'a', 'an', 'movie', 'film']);
    }

    static significantWords(value) {
        const noise = BaseParserService.TITLE_NOISE_WORDS;
        return BaseParserService.normalizeTitle(String(value || '').replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' '))
            .split(' ')
            .filter(word => word.length > 1 && !noise.has(word) && !/^(?:19|20)\d{2}$/.test(word));
    }

    /**
     * How many meaningful words the found title has beyond the wanted one
     * («Мама, я дома» vs «Мама» → 1). Season suffixes are ignored for series.
     */
    static extraTitleWords(found, wanted, series = false) {
        let cleanFound = String(found || '');
        if (series) cleanFound = cleanFound.replace(/\s+(?:\d+\s+)?(?:сезон\S*|season|серия|серии|series)(?:\s.*)?$/i, ' ');
        const wantedSet = new Set(BaseParserService.significantWords(wanted));
        return BaseParserService.significantWords(cleanFound).filter(word => !wantedSet.has(word) && !/^\d+$/.test(word)).length;
    }

    /** Whether a media type describes episodic content. */
    isSeriesMediaType(mediaType) {
        return /series|tv|show|serial/i.test(String(mediaType || ''));
    }

    static hasYearDivergence(candidate, targetYear) {
        const year = Number.parseInt(targetYear, 10);
        const candidateYear = Number.parseInt(candidate?.year, 10);
        return Number.isFinite(year) && Number.isFinite(candidateYear)
            && Math.abs(candidateYear - year) > 2;
    }

    // ─── Diagnostics ──────────────────────────────────────────────────

    /**
     * Verbose parser tracing is opt-in so normal playback does not flood the
     * console (and serialize candidate lists) on every search. Enable with
     * `localStorage.setItem('movieExtension.debugParsers', '1')`.
     * @returns {boolean}
     */
    static isDebugEnabled() {
        try {
            return globalThis.localStorage?.getItem(PARSER_DEBUG_STORAGE_KEY) === '1';
        } catch {
            return false;
        }
    }

    /**
     * console.log() only when parser debugging is enabled.
     * @param {...any} args
     */
    debugLog(...args) {
        if (BaseParserService.isDebugEnabled()) console.log(...args);
    }

    // ─── Network ──────────────────────────────────────────────────────

    /**
     * fetch() with a hard deadline that also covers reading the body.
     * A provider mirror that accepts the connection but never answers must not
     * hold source discovery until the browser's own network timeout. An
     * optional `options.signal` (for example a mirror race) aborts it as well.
     * @param {string} url
     * @param {RequestInit} [options]
     * @param {number} [timeoutMs]
     * @returns {Promise<Response>}
     */
    fetchWithTimeout(url, options = {}, timeoutMs = this.requestTimeoutMs) {
        if (typeof AbortController === 'undefined') return fetch(url, options);

        const controller = new AbortController();
        const externalSignal = options?.signal;
        if (externalSignal) {
            if (externalSignal.aborted) controller.abort(externalSignal.reason);
            else externalSignal.addEventListener?.('abort', () => controller.abort(externalSignal.reason), { once: true });
        }
        if (typeof setTimeout === 'function' && timeoutMs > 0) {
            // The timer intentionally outlives the response headers so a stalled
            // body is aborted too; aborting a consumed response is a no-op.
            const timer = setTimeout(() => {
                controller.abort(new Error(`${this.name} request timed out after ${timeoutMs} ms`));
            }, timeoutMs);
            timer?.unref?.();
        }
        return fetch(url, { ...options, signal: controller.signal });
    }

    // ─── Built-in Caching ─────────────────────────────────────────────

    /**
     * Cached wrapper around search(). Uses in-memory cache with configurable TTL.
     * @param {string} title
     * @param {string|number|null} year
     * @param {Object} [options] - Provider-specific search options
     * @returns {Promise<SearchResult|null>}
     */
    getPerfCategory(operation) {
        const provider = { kinogo: 'KINOGO', exfs: 'EXFS', seasonvar: 'SEASONVAR', rutube: 'RUTUBE', animego: 'ANIMEGO' }[this.id];
        return provider ? `${provider}_${operation}` : 'OTHER';
    }

    /**
     * What makes two searches the same one. A parser that finds a title by its
     * ID rather than by its name overrides this.
     * @returns {string}
     */
    getSearchCacheKey(title, year, options = {}) {
        const mediaType = options?.mediaType || null;
        const seasonNumber = options?.seasonNumber ?? '';
        const seasonYear = options?.seasonYear ?? '';
        const altName = options?.altName || '';
        return `${title}_${year || ''}_${mediaType || ''}_${seasonNumber}_${seasonYear}_${altName}`;
    }

    async cachedSearch(title, year, options = {}) {
        const cacheKey = this.getSearchCacheKey(title, year, options);
        const cached = this._searchCache.get(cacheKey);
        const perf = typeof window !== 'undefined' ? window.MovieDetailsPerf : null;

        if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
            perf?.recordCall(this.getPerfCategory('SEARCH'), { cacheHit: true });
            return cached.data;
        }
        const missedAt = this._searchMisses.get(cacheKey);
        if (missedAt !== undefined && Date.now() - missedAt < this.searchMissTTL) {
            perf?.recordCall(this.getPerfCategory('SEARCH'), { cacheHit: true });
            return null;
        }

        const inFlight = this._searchInFlight.get(cacheKey);
        if (inFlight) {
            perf?.recordCall(this.getPerfCategory('SEARCH'), { inFlightDedupHit: true });
            return inFlight;
        }
        const cacheGeneration = this._cacheGeneration;

        const request = (async () => {
            try {
                // A page found on an earlier visit; never after clearCache() on this page.
                const stored = cacheGeneration === 0 ? await this._readStoredSearch(cacheKey) : null;
                if (stored) {
                    perf?.recordCall(this.getPerfCategory('SEARCH'), { cacheHit: true });
                    if (cacheGeneration === this._cacheGeneration) {
                        this._searchCache.set(cacheKey, { data: stored, timestamp: Date.now() });
                    }
                    return stored;
                }
                perf?.recordCall(this.getPerfCategory('SEARCH'));
                let result = await this.search(title, year, options);
                if (result && !this.verifySearchResult(result, title, year, options)) {
                    console.info('[BaseParserService] Rejected a result for a different title', {
                        parserId: this.id,
                        wanted: { title, year: year || null },
                        found: { title: result.title || null, year: result.year || null }
                    });
                    result = null;
                }
                if (cacheGeneration === this._cacheGeneration) {
                    if (result) {
                        this._searchCache.set(cacheKey, { data: result, timestamp: Date.now() });
                        this._searchMisses.delete(cacheKey);
                    } else {
                        // The provider answered and has no such title. A failure
                        // (thrown below) is asked again.
                        if (this._searchMisses.size >= PARSER_SEARCH_MISS_LIMIT) {
                            this._searchMisses.delete(this._searchMisses.keys().next().value);
                        }
                        this._searchMisses.set(cacheKey, Date.now());
                    }
                }
                if (this.persistentSearchTTL > 0) void this._writeStoredSearch(cacheKey, result);
                return result;
            } catch (error) {
                console.error('[BaseParserService] Search error:', globalThis.PlayerDiagnostics?.sanitizeError(error) || { category: 'unknown' });
                this.noteSearchFailure(error);
                return null;
            } finally {
                if (this._searchInFlight.get(cacheKey) === request) {
                    this._searchInFlight.delete(cacheKey);
                }
            }
        })();

        this._searchInFlight.set(cacheKey, request);
        return request;
    }

    // ─── Search failures ──────────────────────────────────────────────

    /**
     * An error a parser throws when the provider answered with something its code no
     * longer understands (`markup`), or refused the request (`token`, `http`).
     * @param {'markup'|'parse'|'token'|'http'|'timeout'|'network'} reason
     */
    static searchFailure(reason, message = `search failed (${reason})`) {
        const error = new Error(message);
        error.searchFailure = reason;
        return error;
    }

    /**
     * What broke in a failed search, as a `PlayerMetrics` reason, or null when it is
     * not the provider's fault (a cancelled race).
     * @returns {'markup'|'parse'|'token'|'http'|'timeout'|'network'|null}
     */
    static classifySearchFailure(error) {
        const explicit = error?.searchFailure;
        if (['markup', 'parse', 'token', 'http', 'timeout', 'network'].includes(explicit)) return explicit;
        const message = String(error?.message || error || '');
        if (error?.name === 'TimeoutError' || /timed out|timeout/i.test(message)) return 'timeout';
        if (error?.name === 'AbortError') return null;
        if (Number.isInteger(error?.status) || /\b(?:answered|failed:?|status|HTTP)\s*\d{3}\b/i.test(message)) return 'http';
        if (error?.name === 'TypeError' && /fetch|network|load failed/i.test(message)) return 'network';
        return 'parse';
    }

    static extractHttpStatus(error) {
        const direct = Number(error?.status ?? error?.httpStatus);
        if (Number.isInteger(direct) && direct >= 100 && direct <= 599) return direct;
        const message = String(error?.message || error || '');
        const match = message.match(/\b(?:answered|failed:?|status|HTTP)\s*(\d{3})\b/i);
        if (match) {
            const parsed = Number(match[1]);
            if (Number.isInteger(parsed) && parsed >= 100 && parsed <= 599) return parsed;
        }
        return null;
    }

    /**
     * Writes a broken provider to `PlayerMetrics` as `searchFail`, so its health and
     * the daily summary see it; never twice within PARSER_SEARCH_FAIL_GAP_MS.
     * @returns {string|null} The reason written, or null.
     */
    noteSearchFailure(error) {
        const reason = BaseParserService.classifySearchFailure(error);
        if (!reason) return null;
        const now = Date.now();
        if (now - this._searchFailReportedAt < PARSER_SEARCH_FAIL_GAP_MS) return null;
        this._searchFailReportedAt = now;
        const httpStatus = BaseParserService.extractHttpStatus(error);
        const payload = { providerId: this.id, reason, ...globalThis.PlayerDiagnostics?.failureFacts?.({ error, url: this.baseUrl }) };
        if (httpStatus) payload.httpStatus = httpStatus;
        try { void globalThis.PlayerMetrics?.record?.('searchFail', payload); } catch { /* Metrics stay optional. */ }
        return reason;
    }

    // ─── Search results kept across page loads ───────────────────────

    /**
     * What of a search result may be kept in storage: the provider's public page of the
     * title and its labels, never a signed address. Null keeps the result in memory only.
     * Parsers override this (and `fromStoredSearchResult`) to keep more.
     * @returns {Object|null}
     */
    toStoredSearchResult(result) {
        if (!BaseParserService.isStorablePageUrl(result?.url)) return null;
        const stored = {};
        for (const key of ['url', 'title', 'originalTitle', 'year', 'isSeries', 'type', 'kind', 'seasonNumber',
            'animeId', 'parserId', 'source', 'titleVerified', 'query', 'queryYear']) {
            const value = result[key];
            if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) stored[key] = value;
            else if (typeof value === 'string' && value.length <= 500) stored[key] = value;
        }
        return stored;
    }

    /** @returns {Object|null} A stored result back as a search result. */
    fromStoredSearchResult(stored) {
        return stored && BaseParserService.isStorablePageUrl(stored.url) ? { ...stored } : null;
    }

    /** A plain https page: no credentials, no token, signature or expiry in it. */
    static isStorablePageUrl(value) {
        try {
            const url = new URL(String(value || ''));
            if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false;
            return ![...url.searchParams.keys()].some(key => /token|sign|hash|expire|auth|key|session/i.test(key));
        } catch {
            return false;
        }
    }

    /** @private */
    _storeKey() {
        return `${PARSER_SEARCH_STORE_PREFIX}${this.id}`;
    }

    /** @private @returns {Promise<Object|null>} */
    async _readStoredSearch(cacheKey) {
        if (!(this.persistentSearchTTL > 0)) return null;
        try {
            const storage = globalThis.chrome?.storage?.local;
            if (!storage) return null;
            const entry = (await storage.get(this._storeKey()))?.[this._storeKey()]?.entries?.[cacheKey];
            const age = Date.now() - Number(entry?.savedAt);
            if (!(age >= 0 && age < this.persistentSearchTTL)) return null;
            return this.fromStoredSearchResult(entry.result);
        } catch {
            return null;
        }
    }

    /**
     * Keeps a found page (or forgets the title's entry after a miss), the newest
     * PARSER_SEARCH_STORE_LIMIT per provider.
     * @private
     */
    _writeStoredSearch(cacheKey, result) {
        const stored = result ? this.toStoredSearchResult(result) : null;
        const task = async () => {
            const storage = globalThis.chrome?.storage?.local;
            if (!storage) return;
            const key = this._storeKey();
            const current = (await storage.get(key))?.[key];
            const entries = current && typeof current.entries === 'object' && current.entries ? { ...current.entries } : {};
            if (!stored && !(cacheKey in entries)) return;
            if (stored) entries[cacheKey] = { savedAt: Date.now(), result: stored };
            else delete entries[cacheKey];
            const now = Date.now();
            const kept = Object.entries(entries)
                .filter(([, entry]) => now - Number(entry?.savedAt) < this.persistentSearchTTL)
                .sort((left, right) => Number(right[1].savedAt) - Number(left[1].savedAt))
                .slice(0, PARSER_SEARCH_STORE_LIMIT);
            await storage.set({ [key]: { schema: 1, entries: Object.fromEntries(kept) } });
        };
        this._persistQueue = this._persistQueue.then(task, task).catch(() => {});
        return this._persistQueue;
    }

    /**
     * Cache and coalesce source extraction for one search result.
     * This prevents background discovery and an immediate user click from fetching
     * and parsing the same third-party movie page twice.
     * @param {SearchResult|string} searchResult
     * @returns {Promise<Array<VideoSource>>}
     */
    async cachedVideoSources(searchResult, options = {}) {
        const sourceKey = typeof searchResult === 'string' ? searchResult : searchResult?.url;
        if (!sourceKey) return [];

        const forceRefresh = options?.forceRefresh === true;

        const cached = this._sourceCache.get(sourceKey);
        const perf = typeof window !== 'undefined' ? window.MovieDetailsPerf : null;
        if (!forceRefresh && cached && Date.now() - cached.timestamp < this.cacheTTL) {
            perf?.recordCall(this.getPerfCategory('SOURCE'), { cacheHit: true });
            return cached.data;
        }

        const inFlight = this._sourceInFlight.get(sourceKey);
        if (!forceRefresh && inFlight) {
            perf?.recordCall(this.getPerfCategory('SOURCE'), { inFlightDedupHit: true });
            return inFlight;
        }
        if (forceRefresh) {
            perf?.recordCall(this.getPerfCategory('SOURCE'), { cacheBypass: true });
        }
        perf?.recordCall(this.getPerfCategory('SOURCE'));
        const cacheGeneration = this._cacheGeneration;

        const request = (async () => {
            try {
                const sources = await this.getVideoSources(searchResult);
                const normalized = Array.isArray(sources) ? sources : [];
                // An empty source list is not a successful discovery result. Do
                // not poison the source cache after a transient provider page,
                // expired token, or incomplete iframe response.
                if (cacheGeneration === this._cacheGeneration && normalized.length > 0) {
                    this._sourceCache.set(sourceKey, { data: normalized, timestamp: Date.now() });
                }
                // Refine future cache hits without holding up this mount or
                // mutating an array already handed to an active player.
                void this.dropMissingEmbedSources(normalized).then(available => {
                    if (cacheGeneration !== this._cacheGeneration
                        || this._sourceCache.get(sourceKey)?.data !== normalized) return;
                    if (available.length) this._sourceCache.set(sourceKey, { data: available, timestamp: Date.now() });
                    else this._sourceCache.delete(sourceKey);
                });
                return normalized;
            } finally {
                if (this._sourceInFlight.get(sourceKey) === request) {
                    this._sourceInFlight.delete(sourceKey);
                }
            }
        })();

        this._sourceInFlight.set(sourceKey, request);
        return request;
    }

    /**
     * Drop player embeds that the player service reports as missing.
     * A Venom embed (`…/embed/kp/<id>`) for a title the service does not have
     * still loads as a page that only says "видео не найдено", so the
     * extension would show it as a working player. The service answers such
     * requests with HTTP 404, which is checked in parallel with mounting. Only a
     * definitive 404/410 drops a source; network errors and timeouts keep it.
     * Token-signed URLs are never pre-fetched.
     * @param {Array<VideoSource>} sources
     * @returns {Promise<Array<VideoSource>>}
     */
    async dropMissingEmbedSources(sources) {
        if (!Array.isArray(sources) || sources.length === 0) return sources;
        const checks = await Promise.all(sources.map(source => this.checkEmbedAvailable(source?.url)));
        const available = sources.filter((_source, index) => checks[index]);
        Object.keys(sources).forEach(key => {
            if (!/^\d+$/.test(key)) available[key] = sources[key];
        });
        return available;
    }

    async checkEmbedAvailable(sourceUrl) {
        BalancerDomains.noteHost(sourceUrl);
        if (BalancerDomains.isUnknownEmbed(sourceUrl) || BalancerDomains.mayReplaceActual(sourceUrl)) {
            await BalancerDomains.adopt(sourceUrl);
        }
        return this._checkKnownEmbed(sourceUrl);
    }

    /** @private */
    _checkKnownEmbed(sourceUrl, attempt = 0) {
        const url = BalancerDomains.actualize(sourceUrl);
        if (!BaseParserService.isCheckableEmbedUrl(url)) return Promise.resolve(true);
        const cached = this._embedChecks.get(url);
        if (cached && Date.now() - cached.timestamp < this.cacheTTL) return cached.promise;
        const entry = { timestamp: Date.now() };
        entry.promise = (async () => {
            try {
                const request = () => this.fetchWithTimeout(url, {
                    credentials: 'omit',
                    cache: 'no-store'
                }, EMBED_CHECK_TIMEOUT_MS);
                const perf = typeof window !== 'undefined' ? window.MovieDetailsPerf : null;
                const response = perf ? await perf.trackRequest('EMBED_CHECK', { purpose: this.getPerfCategory('EMBED_CHECK') }, request) : await request();
                try { await response.body?.cancel?.(); } catch { /* ignore */ }
                // What a domain the balancer has left answers: the same film from the
                // domain that answers now, when one is found.
                if (response.status === 422) {
                    if (attempt < 2 && await BalancerDomains.recover(url) && BalancerDomains.actualize(sourceUrl) !== url) {
                        return this._checkKnownEmbed(sourceUrl, attempt + 1);
                    }
                    return false;
                }
                if (response.status === 404 || response.status === 410) {
                    console.warn('[BaseParserService] Player embed has no video', { status: response.status });
                    return false;
                }
                return true;
            } catch {
                if (this._embedChecks.get(url) === entry) this._embedChecks.delete(url);
                return true;
            }
        })();
        if (this._embedChecks.size >= 100) this._embedChecks.delete(this._embedChecks.keys().next().value);
        this._embedChecks.set(url, entry);
        return entry.promise;
    }

    /**
     * Whether a source URL is an unsigned Venom embed that can be pre-checked.
     * @param {string} sourceUrl
     * @returns {boolean}
     */
    static isCheckableEmbedUrl(sourceUrl) {
        try {
            const parsed = new URL(String(sourceUrl || ''));
            if (parsed.protocol !== 'https:' || !isVenomProviderUrl(parsed)) return false;
            if (!/\/embed\//.test(parsed.pathname) || /\/embed\/trailer/.test(parsed.pathname)) return false;
            return ![...parsed.searchParams.keys()].some(key => /token|sign|hash|expires/i.test(key));
        } catch {
            return false;
        }
    }

    /**
     * Clear the search cache.
     */
    clearCache() {
        this._cacheGeneration += 1;
        this._searchCache.clear();
        this._searchMisses.clear();
        this._searchInFlight.clear();
        this._sourceCache.clear();
        this._sourceInFlight.clear();
        this._embedChecks.clear();
    }

    // ─── Provider Pages ────────────────────────────────────────────────

    /**
     * Removes inline event handler attributes (`onclick=`, `onerror=`, ...) from provider HTML.
     * Chrome reports each one as a CSP violation, twice, while DOMParser reads the page, even
     * though a parsed document never runs them; a movie page used to log hundreds of these and
     * bury real errors. Only attributes inside tags are touched: text, other attributes and
     * whole <script>/<style> blocks (parsers read player tokens from scripts) stay as they are.
     * @param {string} html
     * @returns {string}
     */
    static stripInlineHandlers(html) {
        if (typeof html !== 'string' || !/\son[a-z]/i.test(html)) return html;
        return html.replace(
            /<(script|style)\b[\s\S]*?<\/\1\s*>|<[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi,
            (tag, rawBlock) => (rawBlock ? tag : tag.replace(
                /(\s+)([^\s=>/"']+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g,
                (attribute, space, name) => (/^on/i.test(name) ? '' : attribute)
            ))
        );
    }

    /**
     * Parses a provider page into an inert Document without its inline handlers.
     * @param {string} html
     * @returns {Document}
     */
    parseHtmlDocument(html) {
        return new DOMParser().parseFromString(BaseParserService.stripInlineHandlers(html), 'text/html');
    }

    // ─── Markup Helpers (for custom renderers) ────────────────────────

    /**
     * Escape provider text for HTML text or a quoted attribute.
     * @param {*} value
     * @returns {string}
     */
    static escapeAttribute(value) {
        return escapePlayerAttribute(value);
    }

    /**
     * Validate a direct media URL and escape it for a quoted src attribute.
     * @param {string} sourceUrl
     * @returns {string|null} Escaped URL, or null for unsupported schemes
     */
    static toMediaSrcAttribute(sourceUrl) {
        return toPlayerMediaSrcAttribute(sourceUrl);
    }

    /**
     * Whether a frame URL belongs to a provider the extension supports inside
     * the frame (player-cleaner ad isolation and the episode bridge).
     * @param {string} sourceUrl
     * @returns {boolean}
     */
    static isSupportedProviderFrameUrl(sourceUrl) {
        return isVenomProviderUrl(sourceUrl);
    }

    /**
     * The same address on the domain the balancer answers from today.
     * @param {string} sourceUrl
     * @returns {string}
     */
    static actualizeProviderUrl(sourceUrl) {
        return BalancerDomains.actualize(sourceUrl);
    }

    /**
     * @param {string} sourceUrl
     * @returns {boolean} Whether the address is on the balancer's current domain.
     */
    static isActualBalancerUrl(sourceUrl) {
        try {
            const actualDomain = BalancerDomains.domainOf(BalancerDomains.actualHost);
            return BalancerDomains.domainOf(new URL(sourceUrl).hostname) === actualDomain && !BalancerDomains.isFailed(actualDomain);
        } catch {
            return false;
        }
    }

    /**
     * @param {string} sourceUrl
     * @returns {boolean} Whether the address resolves to a balancer domain that already answered 422 lately.
     */
    static isKnownFailedBalancerUrl(sourceUrl) {
        return BalancerDomains.isKnownFailedUrl(sourceUrl);
    }

    /**
     * Registrable host key for embed failover tracking (e.g. `rarity-as.stravers.live` -> `stravers.live`),
     * so a 502 outage on one subdomain lets other providers avoid the same failing backend.
     * @param {string} sourceUrl
     * @returns {string|null}
     */
    static embedHostKey(sourceUrl) {
        if (typeof sourceUrl !== 'string' || !sourceUrl) return null;
        try {
            const parsed = new URL(sourceUrl, 'https://relative.invalid');
            if (parsed.hostname === 'relative.invalid') return null;
            const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
            const parts = host.split('.').filter(Boolean);
            if (parts.length < 2) return null;
            return parts.slice(-2).join('.');
        } catch {
            return null;
        }
    }

    /**
     * Marks an embed host as temporarily failing (5xx outage, 403 CDN loop) in this page
     * session so subsequent mounts prefer independent hosts/mirrors while the outage lasts.
     * @param {string} sourceUrl
     * @param {{ttlMs?: number}} [options]
     * @returns {boolean}
     */
    static noteFailedEmbedHost(sourceUrl, { ttlMs = FAILED_EMBED_HOST_TTL_MS } = {}) {
        const key = this.embedHostKey(sourceUrl);
        if (!key) return false;
        const duration = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : FAILED_EMBED_HOST_TTL_MS;
        if (FAILED_EMBED_HOSTS.size >= FAILED_EMBED_HOST_LIMIT && !FAILED_EMBED_HOSTS.has(key)) {
            FAILED_EMBED_HOSTS.delete(FAILED_EMBED_HOSTS.keys().next().value);
        }
        FAILED_EMBED_HOSTS.set(key, Date.now() + duration);
        return true;
    }

    /** @param {string} sourceUrl */
    static isEmbedHostFailed(sourceUrl) {
        const key = this.embedHostKey(sourceUrl);
        if (!key) return false;
        const expiresAt = FAILED_EMBED_HOSTS.get(key);
        if (!expiresAt) return false;
        if (Date.now() >= expiresAt) {
            FAILED_EMBED_HOSTS.delete(key);
            return false;
        }
        return true;
    }

    static clearFailedEmbedHosts() {
        FAILED_EMBED_HOSTS.clear();
    }

    /** @param {string} sourceUrl */
    static isUnhealthyEmbedUrl(sourceUrl) {
        return this.isKnownFailedBalancerUrl(sourceUrl) || this.isEmbedHostFailed(sourceUrl);
    }
}

const FAILED_EMBED_HOST_TTL_MS = 3 * 60 * 1000;
const FAILED_EMBED_HOST_LIMIT = 50;
const FAILED_EMBED_HOSTS = new Map();

const PARSER_DEBUG_STORAGE_KEY = 'movieExtension.debugParsers';

// Background availability check for player embeds; a slow answer keeps the source.
const EMBED_CHECK_TIMEOUT_MS = 4000;

// The script that puts the extension's player into a provider's frame.
const PLAYER_FRAME_SCRIPT = 'content-scripts/player-cleaner.js';

const VENOM_AD_FREE_HOSTS = new Set([
    'corevia.ws',
    'datavex.ws',
    'femd.ws',
    'namy.ws',
    'variyt.ws',
    'nextembed.ws',
    'ortified.ws',
    'lumex.cloud',
    'cinemar.cc',
    'stravers.live',
    'allarknow.online',
    'stloadi.live'
]);

const BALANCER_SCRIPT_URL = 'https://kodir2.github.io/actualize.js';
const BALANCER_STORAGE_KEY = 'venomBalancerDomainsV1';
const BALANCER_REFRESH_MS = 60 * 60 * 1000;
const BALANCER_FORCED_REFRESH_GAP_MS = 60 * 1000;
const BALANCER_SCRIPT_TIMEOUT_MS = 5000;
// Manifest entries written for this domain are what a balancer frame needs.
const BALANCER_FRAME_MATCH = '*://*.femd.ws/*';
const BALANCER_FRAME_SCRIPT_PREFIX = 'venom-balancer-frame-';
// The sites that embed the balancer name its script; one of these paths is all we accept.
const BALANCER_SCRIPT_PATTERN = /https:\/\/[a-z0-9.-]+\/(?:[a-z0-9._-]+\/)*actualize\.js/i;
const BALANCER_EMBED_PATH = /^\/embed\/[a-z]+\/\d+/i;
// The manifest's Referer rules already cover this zone.
const BALANCER_ZONE = 'ws';
const BALANCER_DYNAMIC_RULE_BASE = 5200;
// A balancer address: the same shape the balancer's own script looks for.
const BALANCER_HOST_PATTERN = /^(?:mm|app?i\w*)\.((?:[a-z0-9-]+\.)+[a-z]{2,})$/;
// A domain that answered 422 is not taken back from actualize.js for this long.
const BALANCER_FAILED_TTL_MS = 12 * 60 * 60 * 1000;
// Other domains asked at once when the current one answers 422.
const BALANCER_PROBE_LIMIT = 5;
// Hosts the sites' own pages printed lately, tried first.
const BALANCER_LEARNED_LIMIT = 4;

/**
 * The balancer behind KinoGo and Ex-FS keeps moving to new domains. A domain it has
 * left answers every embed with HTTP 422, yet those sites go on printing the address:
 * on their pages a script of the balancer's own rewrites it (actualize.js). The
 * extension reads the sites' HTML without running it, so it rewrites the address here.
 * It reads the same script, as text and never as code, to follow the next move without
 * a release. Frame scripts for a domain the manifest does not name are registered
 * before its address is used (attachFrameScripts); they reach it while it stays inside
 * the manifest's host permissions, which cover the .ws zone the balancer keeps to;
 * elsewhere the player asks the viewer once. The next domain is learned from the
 * balancer's script, wherever the sites load it from, or from an address a film page
 * already prints.
 *
 * actualize.js can name a domain that already answers 422 (corevia.ws on 2026-11-30,
 * while nextembed.ws, on its own list, played). Its list is what it rewrites, not what
 * is dead: on the sites a frame keeps its printed address when the rewrite fails. So a
 * domain that answered 422 is remembered (`failed`), is not taken back from the script,
 * and nothing is rewritten onto it; `recover` then looks for a domain that answers,
 * first among the hosts the sites printed (`learned`), then among the listed ones.
 */
const BalancerDomains = {
    // As published by actualize.js on 2026-11-25.
    actualHost: 'api.corevia.ws',
    retired: new Set([
        'delivembed.cc', 'buildplayer.com', 'embedstorage.net', 'embf.net', 'mir-dikogo-zapada.com', 'multikland.net',
        'placehere.link', 'synchroncode.com', 'ameytools.club',
        ...['tobaco', 'topdbltj', 'delivembd', 'hostemb', 'loadbox', 'getcodes', 'strvid', 'ebder', 'framprox',
            'embprox', 'bedemp2', 'embr', 'lessornot', 'linktodo', 'insertunit', 'marts', 'ninsel', 'embess',
            'luxembd', 'domem', 'atomics', 'namy', 'variyt', 'zenithjs', 'ortified', 'nextembed',
            'femd', 'datavex'
        ].map(name => `${name}.ws`)
    ]),
    // Where the sites themselves load that script from, once a page has shown another place.
    scriptUrl: BALANCER_SCRIPT_URL,
    // Domain -> when it last answered 422.
    failed: new Map(),
    // Balancer hosts the sites' pages printed, newest first.
    learned: [],
    checkedAt: 0,
    lastForcedAt: 0,
    lastRecoveryAt: 0,
    loading: null,
    refreshing: null,
    recovering: null,

    domainOf(host) {
        return BALANCER_HOST_PATTERN.exec(String(host || '').toLowerCase())?.[1] || null;
    },

    /** @returns {{actualHost: string, retired: string[]}|null} null when it is not the script we know. */
    parseScript(text) {
        const source = String(text || '');
        const actualHost = /\bactual\s*=\s*["']https:\/\/([a-z0-9.-]+?)\/?["']/i.exec(source)?.[1]?.toLowerCase();
        if (!this.domainOf(actualHost)) return null;
        const pattern = /\bre\s*=\s*\/(.+)\//.exec(source)?.[1] || '';
        const retired = [
            // Single names: delivembed\.cc
            ...[...pattern.matchAll(/(?<![a-z0-9-])([a-z0-9-]+\\\.[a-z]{2,})(?=\||\))/gi)].map(match => match[1].replace('\\', '')),
            // Groups sharing a zone, in either form the script has used:
            // (?:embedstorage|embf|multikland)\.net and (tobaco|namy)(\.ws)
            ...[...pattern.matchAll(/\((?:\?:)?([a-z0-9|-]+)\)\(?\\\.([a-z]{2,})\)?/gi)]
                .flatMap(match => match[1].split('|').filter(Boolean).map(name => `${name}.${match[2]}`))
        ].map(domain => domain.toLowerCase());
        return { actualHost, retired };
    },

    /**
     * @param {object} state What actualize.js, storage or a checked page says.
     * @param {boolean} [state.verified] The host has just answered as the balancer.
     * @returns {boolean} Whether the current host changed.
     */
    apply({ actualHost, retired = [], checkedAt = 0, scriptUrl = null, failed = null, learned = null, verified = false } = {}) {
        if (BALANCER_SCRIPT_PATTERN.test(scriptUrl || '')) this.scriptUrl = scriptUrl;
        if (failed && typeof failed === 'object') {
            for (const [domain, at] of Object.entries(failed)) {
                if (this.domainOf(`api.${domain}`) && Number(at) > (this.failed.get(domain) || 0)) this.failed.set(domain, Number(at));
            }
        }
        if (Array.isArray(learned)) learned.forEach(host => this._learn(host, { last: true }));
        const nextDomain = this.domainOf(actualHost);
        if (!nextDomain) return false;
        const previousDomain = this.domainOf(this.actualHost);
        if (verified) this.failed.delete(nextDomain);
        else if (nextDomain !== previousDomain && this.isFailed(nextDomain)) {
            // A stale script or page names a domain that already refused: keep the one in use.
            retired.forEach(domain => this.retired.add(domain));
            this.retired.delete(previousDomain);
            this.checkedAt = Math.max(this.checkedAt, Number(checkedAt) || 0);
            return false;
        }
        const moved = actualHost !== this.actualHost;
        if (moved && previousDomain && previousDomain !== nextDomain) this.retired.add(previousDomain);
        retired.forEach(domain => this.retired.add(domain));
        this.retired.delete(nextDomain);
        this.actualHost = actualHost;
        this.checkedAt = Math.max(this.checkedAt, Number(checkedAt) || 0);
        return moved;
    },

    /** Reads what an earlier page learned, then checks for a move in the background. */
    load() {
        this.loading ||= (async () => {
            try {
                const stored = await globalThis.chrome?.storage?.local?.get?.(BALANCER_STORAGE_KEY);
                this.apply(stored?.[BALANCER_STORAGE_KEY]);
            } catch { /* The built-in domain still works. */ }
            await this.attachFrameScripts();
            if (Date.now() - this.checkedAt >= BALANCER_REFRESH_MS) void this.refresh();
        })();
        return this.loading;
    },

    /** @returns {Promise<boolean>} Whether the balancer turned out to have moved. */
    refresh({ force = false } = {}) {
        if (this.refreshing) return this.refreshing;
        const now = Date.now();
        if (force && now - this.lastForcedAt < BALANCER_FORCED_REFRESH_GAP_MS) return Promise.resolve(false);
        if (force) this.lastForcedAt = now;
        this.refreshing = (async () => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), BALANCER_SCRIPT_TIMEOUT_MS);
            try {
                let parsed = null;
                for (const url of new Set([this.scriptUrl, BALANCER_SCRIPT_URL])) {
                    try {
                        const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: controller.signal });
                        parsed = response.ok ? this.parseScript(await response.text()) : null;
                    } catch (error) {
                        if (controller.signal.aborted) throw error;
                    }
                    if (parsed) break;
                }
                if (!parsed) {
                    console.warn('[BalancerDomains] The balancer script has changed; keeping the known domain');
                    return false;
                }
                const moved = this.apply({ ...parsed, checkedAt: Date.now() });
                if (moved) console.info('[BalancerDomains] The balancer moved', { actualHost: this.actualHost });
                await this.attachFrameScripts();
                await this.save();
                return moved;
            } catch {
                // Nothing to act on: the next page checks again.
                return false;
            } finally {
                clearTimeout(timer);
                this.refreshing = null;
            }
        })();
        return this.refreshing;
    },

    async save() {
        await globalThis.chrome?.storage?.local?.set?.({ [BALANCER_STORAGE_KEY]: {
            actualHost: this.actualHost, retired: [...this.retired], checkedAt: this.checkedAt, scriptUrl: this.scriptUrl,
            failed: Object.fromEntries([...this.failed].filter(([domain]) => this.isFailed(domain))),
            learned: [...this.learned]
        } });
    },

    /** Whether a domain answered 422 lately. */
    isFailed(domain) {
        const at = this.failed.get(domain);
        return Boolean(at) && Date.now() - at < BALANCER_FAILED_TTL_MS;
    },

    /** Whether an embed URL resolves onto a balancer domain that already answered 422 lately. */
    isKnownFailedUrl(sourceUrl) {
        if (typeof sourceUrl !== 'string' || !sourceUrl) return false;
        try {
            const actualized = this.actualize(sourceUrl);
            const parsed = new URL(actualized, 'https://relative.invalid');
            const domain = this.domainOf(parsed.hostname);
            if (!domain || !BALANCER_EMBED_PATH.test(parsed.pathname)) return false;
            return this.isFailed(domain);
        } catch {
            return false;
        }
    },

    /** @private */
    _learn(host, { last = false } = {}) {
        const name = String(host || '').toLowerCase();
        if (!this.domainOf(name)) return;
        const others = this.learned.filter(known => known !== name);
        this.learned = (last ? [...others, name] : [name, ...others]).slice(0, BALANCER_LEARNED_LIMIT);
    },

    /** Remembers a balancer host a site's page printed: where the sites point today. */
    noteHost(sourceUrl) {
        try {
            const url = new URL(sourceUrl, 'https://relative.invalid');
            if (url.hostname === 'relative.invalid' || !BALANCER_EMBED_PATH.test(url.pathname)) return;
            const domain = this.domainOf(url.hostname);
            if (domain && (this.retired.has(domain) || isVenomProviderUrl(url))) this._learn(url.hostname);
        } catch { /* not an address */ }
    },

    /**
     * A known balancer address on another domain while the current one refuses: the
     * page that prints it may be where the balancer answers.
     */
    mayReplaceActual(sourceUrl) {
        try {
            const url = new URL(sourceUrl, 'https://relative.invalid');
            const domain = this.domainOf(url.hostname);
            const actualDomain = this.domainOf(this.actualHost);
            return Boolean(domain) && domain !== actualDomain && BALANCER_EMBED_PATH.test(url.pathname)
                && this.isFailed(actualDomain) && !this.isFailed(domain)
                && (this.retired.has(domain) || isVenomProviderUrl(url));
        } catch {
            return false;
        }
    },

    /** @private The balancer's own player page for that very host, or nothing. */
    async _answersAsBalancer(href) {
        const url = new URL(href);
        const response = await fetch(url.href, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout?.(BALANCER_SCRIPT_TIMEOUT_MS) });
        if (!response.ok || response.status !== 200) {
            try { await response.body?.cancel?.(); } catch { /* ignore */ }
            const domain = this.domainOf(url.hostname);
            if (response.status === 422 && domain) this.failed.set(domain, Date.now());
            return false;
        }
        const page = await response.text();
        const host = /\bembedHost\s*=\s*["']([a-z0-9.-]+)["']/i.exec(page)?.[1]?.toLowerCase();
        return host === url.hostname.toLowerCase() && /\bVenomPlayer\b/.test(page);
    },

    /**
     * The address answered 422. Its domain is remembered as refusing, actualize.js is read
     * again, and when it still names a refusing domain the same address is asked of the
     * other domains (the sites' printed hosts first, then the newest listed ones in the
     * zone the manifest covers). The first that answers as the balancer becomes current.
     * @param {string} failedUrl
     * @returns {Promise<boolean>} Whether a domain that answers is now current.
     */
    recover(failedUrl) {
        let url;
        try { url = new URL(failedUrl); } catch { return Promise.resolve(false); }
        const domain = this.domainOf(url.hostname);
        if (!domain) return Promise.resolve(false);
        this.failed.set(domain, Date.now());
        // Another source of the same page already found the way.
        if (!this.isFailed(this.domainOf(this.actualHost))) return Promise.resolve(true);
        if (this.recovering) return this.recovering;
        if (Date.now() - this.lastRecoveryAt < BALANCER_FORCED_REFRESH_GAP_MS) return Promise.resolve(false);
        this.lastRecoveryAt = Date.now();
        this.recovering = (async () => {
            try {
                await this.refresh({ force: true });
                if (!this.isFailed(this.domainOf(this.actualHost))) return true;
                const path = `${url.pathname}${url.search}`;
                const allKnown = [...this.learned, ...[...this.retired].reverse().map(name => `api.${name}`)]
                    .filter((host, index, all) => {
                        const candidate = this.domainOf(host);
                        return candidate && candidate.endsWith(`.${BALANCER_ZONE}`)
                            && all.findIndex(other => this.domainOf(other) === candidate) === index;
                    });
                let candidates = allKnown
                    .filter(host => !this.isFailed(this.domainOf(host)))
                    .slice(0, BALANCER_PROBE_LIMIT);
                // If every known .ws domain was marked failed earlier (e.g. balancer moved back),
                // probe the oldest-failed alternatives (excluding the domain that just failed).
                if (candidates.length === 0) {
                    candidates = allKnown
                        .filter(host => this.domainOf(host) !== domain)
                        .sort((a, b) => (this.failed.get(this.domainOf(a)) || 0) - (this.failed.get(this.domainOf(b)) || 0))
                        .slice(0, BALANCER_PROBE_LIMIT);
                }
                const answers = await Promise.all(candidates.map(host =>
                    this._answersAsBalancer(`https://${host}${path}`).catch(() => false)));
                const found = candidates.find((_host, index) => answers[index]);
                if (!found) {
                    console.warn('[BalancerDomains] No balancer domain answers', { tried: candidates.length });
                    await this.save();
                    return false;
                }
                this.failed.delete(this.domainOf(found));
                this.apply({ actualHost: found, verified: true });
                console.info('[BalancerDomains] The balancer answers from another domain', { actualHost: this.actualHost });
                await this.attachFrameScripts();
                await this.save();
                return true;
            } catch {
                return false;
            } finally {
                this.recovering = null;
            }
        })();
        return this.recovering;
    },

    /** Remembers where a site's page loads the balancer's script from. */
    noteScript(html) {
        const found = BALANCER_SCRIPT_PATTERN.exec(String(html || ''))?.[0];
        if (!found || found === this.scriptUrl) return;
        this.scriptUrl = found;
        void this.refresh({ force: true });
    },

    /** An address shaped like the balancer's, on a domain nobody has named yet. */
    isUnknownEmbed(sourceUrl) {
        try {
            const url = new URL(sourceUrl, 'https://relative.invalid');
            const domain = this.domainOf(url.hostname);
            return Boolean(domain) && BALANCER_EMBED_PATH.test(url.pathname)
                && !this.retired.has(domain) && !this.isFailed(domain) && !isVenomProviderUrl(url);
        } catch {
            return false;
        }
    },

    /**
     * Learns the new domain from a film page that already prints it. The answer must be
     * the balancer's own player page for that very host; anything else changes nothing.
     */
    async adopt(sourceUrl) {
        const url = new URL(sourceUrl, 'https://relative.invalid');
        url.protocol = 'https:';
        try {
            if (!await this._answersAsBalancer(url.href)) return false;
            const moved = this.apply({ actualHost: url.hostname.toLowerCase(), verified: true });
            await this.attachFrameScripts();
            await this.save();
            if (moved) console.info('[BalancerDomains] The balancer moved', { actualHost: this.actualHost });
            return moved;
        } catch {
            return false;
        }
    },

    accessRequest() {
        const domain = this.domainOf(this.actualHost);
        return domain ? { origins: [`https://*.${domain}/*`] } : null;
    },

    /** Whether the extension's scripts may run on the current domain. */
    async hasAccess() {
        const request = this.accessRequest();
        const permissions = globalThis.chrome?.permissions;
        if (!request || !permissions?.contains) return true;
        return permissions.contains(request).catch(() => true);
    },

    /** Only from a click: Chrome shows its own question. */
    async requestAccess() {
        const request = this.accessRequest();
        const granted = request ? await globalThis.chrome?.permissions?.request?.(request).catch(() => false) : false;
        if (granted) await this.attachFrameScripts({ force: true });
        return Boolean(granted);
    },

    /** The Referer rules for a domain outside the zone the static ones cover. */
    async attachRefererRules(domain) {
        const dnr = globalThis.chrome?.declarativeNetRequest;
        if (!dnr?.updateDynamicRules || !dnr.getDynamicRules) return;
        const old = (await dnr.getDynamicRules())
            .filter(rule => rule.id >= BALANCER_DYNAMIC_RULE_BASE && rule.id < BALANCER_DYNAMIC_RULE_BASE + 100);
        const outside = !domain.endsWith(`.${BALANCER_ZONE}`);
        if (!outside && old.length === 0) return;
        if (outside && old.length && old.every(rule => rule.condition.requestDomains?.includes(domain))) return;
        const template = outside
            ? await (await fetch(globalThis.chrome.runtime.getURL('src/background/provider-embed-rules.json'))).json()
            : [];
        const added = template
            .filter(rule => rule.condition.requestDomains?.includes(BALANCER_ZONE))
            .map((rule, index) => ({ ...rule, id: BALANCER_DYNAMIC_RULE_BASE + index, condition: { ...rule.condition, requestDomains: [domain] } }));
        await dnr.updateDynamicRules({ removeRuleIds: old.map(rule => rule.id), addRules: added });
    },

    /**
     * Gives the current domain the same frame scripts the manifest gives the known ones.
     * Without them its frame shows the balancer's own player. Chrome drops the
     * registration on an extension update, so every page confirms it.
     */
    async attachFrameScripts({ force = false } = {}) {
        const api = globalThis.chrome;
        const domain = this.domainOf(this.actualHost);
        if (!domain || !api?.scripting?.registerContentScripts || !api.runtime?.getManifest) return;
        const match = `*://*.${domain}/*`;
        const attach = async () => {
            await this.attachRefererRules(domain).catch(() => undefined);
            const wanted = (api.runtime.getManifest().content_scripts || [])
                .filter(entry => entry.matches.includes(BALANCER_FRAME_MATCH) && !entry.matches.includes(match))
                .map((entry, index) => ({
                    id: `${BALANCER_FRAME_SCRIPT_PREFIX}${index}`,
                    matches: [match],
                    js: entry.js,
                    runAt: entry.run_at,
                    allFrames: entry.all_frames === true,
                    world: entry.world || 'ISOLATED',
                    ...(entry.match_about_blank ? { matchOriginAsFallback: true } : {})
                }));
            const registered = (await api.scripting.getRegisteredContentScripts())
                .filter(script => script.id.startsWith(BALANCER_FRAME_SCRIPT_PREFIX));
            if (!force && registered.length === wanted.length && registered.every(script => script.matches.includes(match))) return;
            if (registered.length) await api.scripting.unregisterContentScripts({ ids: registered.map(script => script.id) });
            if (wanted.length) await api.scripting.registerContentScripts(wanted);
        };
        try {
            // Two pages can learn of the move at once; the second finds it done.
            if (globalThis.navigator?.locks) await globalThis.navigator.locks.request(BALANCER_FRAME_SCRIPT_PREFIX, attach);
            else await attach();
        } catch (error) {
            console.warn('[BalancerDomains] Could not prepare the player for the new domain', error?.message || error);
        }
    },

    /** The same address on the domain the balancer answers from today. */
    actualize(sourceUrl) {
        if (typeof sourceUrl !== 'string' || !sourceUrl) return sourceUrl;
        try {
            const parsed = new URL(sourceUrl, 'https://relative.invalid');
            const domain = this.domainOf(parsed.hostname);
            if (!domain || domain === this.domainOf(this.actualHost)) return sourceUrl;
            if (!this.retired.has(domain) && !this.isFailed(domain)) return sourceUrl;
            // Onto a domain that refuses, a printed address is better kept: it may answer.
            if (this.isFailed(this.domainOf(this.actualHost))) return sourceUrl;
            parsed.protocol = 'https:';
            parsed.host = this.actualHost;
            return parsed.href;
        } catch {
            return sourceUrl;
        }
    }
};

// Provider URLs come from scraped pages. Only web/extension schemes may become
// frame sources, and the serialized URL is escaped for a quoted attribute.
function toPlayerFrameSrcAttribute(sourceUrl) {
    try {
        const parsed = new URL(String(sourceUrl || ''), typeof window !== 'undefined' ? window.location?.href : undefined);
        if (!['https:', 'http:', 'chrome-extension:'].includes(parsed.protocol)) return null;
        return escapePlayerAttribute(parsed.href);
    } catch {
        return null;
    }
}

// Direct media URLs come from scraped pages or decoded provider playlists. Only
// network/blob schemes may become <video>/<source> sources, escaped for a quoted attribute.
function toPlayerMediaSrcAttribute(sourceUrl) {
    try {
        const parsed = new URL(String(sourceUrl || ''), typeof window !== 'undefined' ? window.location?.href : undefined);
        if (!['https:', 'http:', 'blob:'].includes(parsed.protocol)) return null;
        return escapePlayerAttribute(parsed.href);
    } catch {
        return null;
    }
}

function escapePlayerAttribute(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function withVenomAdFreeParam(sourceUrl, sourceSite) {
    if (typeof sourceUrl !== 'string' || !sourceUrl.trim()) return sourceUrl;

    try {
        const parsed = new URL(sourceUrl, typeof window !== 'undefined' ? window.location?.href : undefined);
        if (!isVenomProviderUrl(parsed)) return sourceUrl;

        // player-venom supports this flag natively and checks it before any
        // pre-roll, mid-roll, post-roll, or non-linear ad is initialized.
        parsed.searchParams.set('santabarbaranoads', '1');
        // The embed API signs different media URLs without the source site's
        // HTTP Referer. Its `host` query alone does not preserve that context.
        // Narrow DNR rules restore the Referer for marked extension frames.
        if (sourceSite) {
            const site = new URL(sourceSite);
            if (site.protocol === 'https:') parsed.searchParams.set('movieExtensionSite', site.hostname);
        }
        return parsed.toString();
    } catch {
        return sourceUrl;
    }
}

// The Allplay player's hosts. Its frames are addressed by a partner token (`token`,
// `token_movie`) or a Kinopoisk ID, and take `season` and `episode` in the address.
const ALLPLAY_FRAME_HOST = /(?:^|\.)(?:stravers\.live|allarknow\.online|stloadi\.live)$/i;

function isAllplayFrameUrl(sourceUrl) {
    try {
        const parsed = new URL(String(sourceUrl || ''));
        return parsed.protocol === 'https:' && ALLPLAY_FRAME_HOST.test(parsed.hostname)
            && ['token', 'token_movie', 'kp'].some(name => parsed.searchParams.has(name));
    } catch {
        return false;
    }
}

/** An Allplay frame's address opened on one episode; any other address unchanged. */
function allplayEpisodeFrameUrl(sourceUrl, season, episode) {
    const seasonNumber = typeof season === 'string' && !/^\d+$/.test(season) ? NaN : Number(season);
    const episodeNumber = typeof episode === 'string' && !/^\d+$/.test(episode) ? NaN : Number(episode);
    if (season == null || episode == null || !Number.isInteger(seasonNumber) || seasonNumber < 1
        || !Number.isInteger(episodeNumber) || episodeNumber < 1 || !isAllplayFrameUrl(sourceUrl)) return sourceUrl;
    const url = new URL(sourceUrl);
    url.searchParams.set('season', String(seasonNumber));
    url.searchParams.set('episode', String(episodeNumber));
    return url.href;
}

/** Whether the manifest puts the extension's player into a frame at this address. */
function carriesPlayerScripts(frameUrl) {
    try {
        const { protocol, hostname, pathname } = new URL(frameUrl);
        return globalThis.chrome.runtime.getManifest().content_scripts
            .filter(entry => entry.js?.includes(PLAYER_FRAME_SCRIPT))
            .some(entry => entry.matches.some(match => {
                const [, scheme, anySubdomain, host, path] = /^(\*|https):\/\/(\*\.)?([^/]+)(\/.*)\*$/.exec(match) || [];
                return (hostname === host || anySubdomain && hostname.endsWith(`.${host}`))
                    && (protocol === 'https:' || scheme === '*' && protocol === 'http:') && pathname.startsWith(path);
            }));
    } catch {
        return false;
    }
}

function isVenomProviderUrl(sourceUrl) {
    try {
        const parsed = sourceUrl instanceof URL
            ? sourceUrl
            : new URL(sourceUrl, typeof window !== 'undefined' ? window.location?.href : undefined);
        const hostname = parsed.hostname.toLowerCase();
        return [...VENOM_AD_FREE_HOSTS, BalancerDomains.domainOf(BalancerDomains.actualHost)].some(host =>
            hostname === host || hostname.endsWith(`.${host}`)
        );
    } catch {
        return false;
    }
}

/**
 * @typedef {Object} SearchResult
 * @property {string} url - URL for getVideoSources
 * @property {string} title - Title of the found content
 * @property {string} parserId - ID of the parser that found this result
 * @property {string|null} [year] - Release year
 * @property {boolean} [isSeries] - Whether it's a series
 * @property {string} [source] - Source identifier
 */

/**
 * @typedef {Object} VideoSource
 * @property {string} name - Display name of the source/player
 * @property {string} url - URL to the video or player
 * @property {'iframe'|'video'|'hls'} type - Source type
 */

// Export
if (typeof window !== 'undefined') {
    window.BaseParserService = BaseParserService;
    window.BalancerDomains = BalancerDomains;
    window.AllplayFrames = { isFrameUrl: isAllplayFrameUrl, episodeUrl: allplayEpisodeFrameUrl };
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BaseParserService };
}
