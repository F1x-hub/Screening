/**
 * HlsPlaybackFactory - the single place that creates hls.js instances for
 * extension-owned <video> players and decides how stream errors recover.
 *
 * Policies:
 * - `bounded` (scraped provider streams): fatal network errors are retried
 *   with backoff a limited number of times; manifests rejected with
 *   401/403/404/410 (expired or signed-off URLs) fail immediately so the
 *   caller can fall back to another source.
 * - `persistent` (local torrent sessions): the backend answers 5xx while the
 *   torrent buffers, so network errors are retried indefinitely.
 *
 * Fatal media errors are recovered in place (recoverMediaError, then one
 * swapAudioCodec attempt) under both policies. Retry state resets once the
 * video plays again. When recovery is exhausted, `onFatal` is called; unless
 * it returns true (failure handled, e.g. by a source fallback), an
 * `extension-hls-fatal` event is dispatched on the video element.
 *
 * Quality and buffering: the best rendition the connection carries plays whatever the
 * player's size, and drops only when the computer loses frames. Provider streams start at
 * that rendition, from the last measured bandwidth or Chrome's own estimate, without
 * hls.js' low-quality test fragment. The buffer is bounded by seconds and by bytes, so a
 * heavy stream stays inside Chrome's media memory.
 */
(function(global) {
    'use strict';

    const HLS_FATAL_EVENT = 'extension-hls-fatal';
    const HLS_RETRY_EVENT = 'extension-hls-retry';
    const TERMINAL_MANIFEST_STATUSES = new Set([401, 403, 404, 410]);
    const DEFAULTS = Object.freeze({
        maxNetworkRetries: 3,
        maxMediaRecoveries: 2,
        maxRetryDelaySeconds: 8,
        retryBaseDelayMs: 1000
    });
    const DEFAULT_HLS_CONFIG = Object.freeze({
        enableWorker: true,
        capLevelToPlayerSize: false,
        capLevelOnFPSDrop: true,
        // hls.js keeps the whole played-back buffer by default (Infinity). Five minutes let
        // −10 s presses rewind that far without loading again; at high bitrates Chrome's own
        // memory limit for a stream evicts the oldest part earlier.
        backBufferLength: 300,
        maxBufferLength: 60,
        maxMaxBufferLength: 240,
        maxBufferSize: 90 * 1000 * 1000
    });
    // Chrome never reports more than 10 Mbit/s, which is also a sane first guess.
    const FIRST_GUESS_FACTOR = 0.8;
    const STALL_MS = 2500;
    const STALL_WINDOW_MS = 120_000;
    const START_LIMIT_MS = 12_000;
    // One stop this long steps down without waiting for a second one.
    const LONG_STALL_MS = 8_000;
    // Stopped this long in all within STALL_WINDOW_MS, short stops included: step down.
    const STALL_SHARE_MS = 15_000;
    // At the lowest quality, one stop this long (from the last step down) or this much
    // stopped time in the window gives the source up, so the page can try another one.
    const STUCK_MS = 20_000;
    const STUCK_SHARE_MS = 20_000;
    // Shorter stops are the player's own hiccups, not lost time.
    const MIN_COUNTED_STALL_MS = 250;
    // After this much play without a stop a better quality may be tried again; refused, it is
    // asked for again after SMOOTH_AGAIN_MS.
    const SMOOTH_MS = 180_000;
    const SMOOTH_AGAIN_MS = 60_000;
    // The measured bandwidth must hold the better stream with this much to spare.
    const CLIMB_MARGIN = 1.3;
    // A height that stopped the film this often is not tried again in the same episode.
    const MAX_FAILURES = 2;
    const HELD_PICTURE_MS = 8_000;
    const BANDWIDTH_STORAGE_KEY = 'movieExtension.hlsBandwidthEstimate';
    const BANDWIDTH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
    const BANDWIDTH_MIN_BPS = 150_000;
    const BANDWIDTH_MAX_BPS = 200_000_000;
    const BANDWIDTH_SAVE_INTERVAL_MS = 15_000;

    const isPlausibleBandwidth = (bps) => Number.isFinite(bps)
        && bps >= BANDWIDTH_MIN_BPS
        && bps <= BANDWIDTH_MAX_BPS;

    /**
     * Last bandwidth measured by a provider stream, or null when absent/stale.
     * Storage may be unavailable (private mode, tests); that only loses the hint.
     * @returns {number|null} bits per second
     */
    function readBandwidthEstimate() {
        try {
            const stored = JSON.parse(global.localStorage?.getItem(BANDWIDTH_STORAGE_KEY) || 'null');
            const bps = Number(stored?.bps);
            const measuredAt = Number(stored?.measuredAt);
            if (!isPlausibleBandwidth(bps) || !Number.isFinite(measuredAt)) return null;
            if (Date.now() - measuredAt > BANDWIDTH_MAX_AGE_MS) return null;
            return Math.round(bps);
        } catch {
            return null;
        }
    }

    /** Chrome's estimate of the connection, for a browser that has measured no stream yet. */
    function guessBandwidth() {
        const bps = Number(global.navigator?.connection?.downlink) * 1_000_000 * FIRST_GUESS_FACTOR;
        return isPlausibleBandwidth(bps) ? Math.round(bps) : null;
    }

    function writeBandwidthEstimate(bps) {
        if (!isPlausibleBandwidth(bps)) return;
        try {
            global.localStorage?.setItem(BANDWIDTH_STORAGE_KEY, JSON.stringify({
                bps: Math.round(bps),
                measuredAt: Date.now()
            }));
        } catch { /* ignore */ }
    }

    /**
     * hls.js config for one stream: shared defaults, then the remembered
     * bandwidth (provider streams only), then caller quality/buffer overrides.
     * Transport restrictions are applied last and cannot be overridden.
     * @param {Object} [overrides]
     * @param {{rememberBandwidth?: boolean, networkProfile?: 'remote'|'local', localManifestUrl?: string}} [options]
     * @returns {Object|null}
     */
    function buildConfig(overrides = {}, { rememberBandwidth = true, networkProfile = 'remote', localManifestUrl } = {}) {
        if (!['remote', 'local'].includes(networkProfile)
            || typeof global.UrlPolicy?.check !== 'function'
            || typeof global.UrlPolicy?.kindOf !== 'function'
            || typeof global.HlsPolicyLoader?.forProfile !== 'function') return null;
        const loader = global.HlsPolicyLoader.forProfile(networkProfile, { localManifestUrl });
        if (typeof loader !== 'function') return null;
        const config = { ...DEFAULT_HLS_CONFIG };
        const estimate = rememberBandwidth ? Math.max(readBandwidthEstimate() || 0, guessBandwidth() || 0) : 0;
        if (estimate) {
            config.abrEwmaDefaultEstimate = estimate;
            config.testBandwidth = false;
        }
        return {
            ...config, ...(overrides || {}), loader,
            pLoader: undefined, fLoader: undefined,
            fetchSetup: undefined, xhrSetup: undefined,
            cmcd: undefined, cmcdController: undefined,
            progressive: false,
            emeEnabled: false, emeController: undefined,
            drmSystems: undefined, drmSystemOptions: undefined,
            widevineLicenseUrl: undefined, licenseXhrSetup: undefined,
            licenseResponseCallback: undefined,
            contentSteeringController: undefined,
            // Asset-list contexts are outside this first controlled HLS slice.
            interstitialsController: undefined
        };
    }

    /** Bytes and seconds of film loaded by each hls.js instance: what its stream weighs. */
    const weights = new WeakMap();

    /** Whether the measured connection holds a stream `scale` times as heavy as the one `hls` plays. */
    function carries(hls, scale) {
        const weight = weights.get(hls);
        return Boolean(weight) && Number(hls.bandwidthEstimate) >= weight.bytes * 8 / weight.seconds * scale * CLIMB_MARGIN;
    }

    const tallest = streams => streams.reduce((best, stream) => (best && best.height >= stream.height ? best : stream), null);

    /**
     * Qualities that are separate streams (AniLiberty, AnimeGo, Kodik): hls.js cannot
     * change between them, so `watchStalls` says when and these two say to which one.
     * `failures` (height → how often it stopped the film) belongs to one episode.
     * @param {Array<{height: number}>} streams
     * @param {{height: number}} playing - it has just failed to keep the film going
     * @param {Map<number, number>} failures
     */
    function lowerStream(streams, playing, failures) {
        failures.set(playing.height, (failures.get(playing.height) || 0) + 1);
        return tallest(streams.filter(stream => stream.height < playing.height));
    }

    /** The best stream above the playing one that the connection carries, or null. */
    function betterStream(streams, playing, failures, hls) {
        return tallest(streams.filter(stream => stream.height > playing.height
            && !(failures.get(stream.height) >= MAX_FAILURES)
            && carries(hls, (stream.height / playing.height) ** 2)));
    }

    /**
     * Keeps the last frame over a video whose stream is being replaced, until the new stream
     * shows its first one: the picture stands still instead of going black.
     * @param {HTMLVideoElement} video
     */
    function holdPicture(video) {
        if (!(video?.videoWidth > 0) || video.readyState < 2 || !video.parentElement) return;
        const canvas = video.ownerDocument.createElement('canvas');
        canvas.className = 'player-held-picture';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')?.drawImage(video, 0, 0);
        video.after(canvas);
        const timer = setTimeout(() => canvas.remove(), HELD_PICTURE_MS);
        video.addEventListener('loadedmetadata', () => video.requestVideoFrameCallback(() => {
            clearTimeout(timer);
            canvas.remove();
        }), { once: true });
    }

    const isManifestError = (data) => /^manifest/i.test(String(data?.details || ''));
    const responseStatus = (data) => Number(data?.response?.code ?? data?.networkDetails?.status) || 0;

    /**
     * Whether a stream error means the URL itself is no longer valid, so a
     * retry cannot help (expired token, removed video, forbidden embed).
     * @param {Object} data - hls.js ERROR event data
     * @returns {boolean}
     */
    function isTerminalNetworkError(data) {
        return isManifestError(data) && TERMINAL_MANIFEST_STATUSES.has(responseStatus(data));
    }

    /**
     * Create, attach and load an hls.js instance with shared error recovery.
     * The returned instance is a plain Hls object; destroying it also cancels
     * pending recovery timers.
     *
     * @param {HTMLVideoElement} video
     * @param {string} url
     * @param {Object} [options]
     * @param {Function} [options.Hls] - hls.js constructor (defaults to global Hls)
     * @param {Object} [options.config] - Extra hls.js config
     * @param {'bounded'|'persistent'} [options.policy='bounded']
     * @param {'remote'|'local'} [options.networkProfile='remote'] - Independent URL trust boundary
     * @param {string} [options.localManifestUrl] - Captured local session manifest; scopes every local request
     * @param {number} [options.maxNetworkRetries=3] - bounded policy only
     * @param {number} [options.maxMediaRecoveries=2]
     * @param {number} [options.retryBaseDelayMs=1000] - Backoff unit (1, 2, 4, 8 units)
     * @param {() => boolean} [options.isCurrent] - Ignore events once false
     * @param {(info: {delaySeconds: number, attempt: number, data: Object}) => void} [options.onRetryScheduled]
     * @param {(info: {reason: string, data: Object}) => boolean|void} [options.onFatal] - Return true when handled
     * @param {() => void} [options.onRecovered] - Playback resumed after a retry/recovery
     * @param {(hls: Object) => void} [options.beforeLoad] - Register listeners/ownership before loading starts
     * @param {boolean} [options.attachFirst=false] - attachMedia() before loadSource()
     * @param {boolean} [options.rememberBandwidth] - Seed/persist the ABR estimate
     *   (defaults to true for `bounded`; local torrent throughput would skew it)
     * @returns {Object|null} Hls instance, or null when hls.js is unavailable/unsupported
     */
    function create(video, url, options = {}) {
        const HlsCtor = options.Hls || global.Hls;
        if (!video || !url || typeof HlsCtor !== 'function' || !HlsCtor.isSupported?.()) return null;

        const policy = options.policy === 'persistent' ? 'persistent' : 'bounded';
        const maxNetworkRetries = options.maxNetworkRetries ?? DEFAULTS.maxNetworkRetries;
        const maxMediaRecoveries = options.maxMediaRecoveries ?? DEFAULTS.maxMediaRecoveries;
        const retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs;
        const isCurrent = typeof options.isCurrent === 'function' ? options.isCurrent : () => true;
        const Events = HlsCtor.Events || {};
        const ErrorTypes = HlsCtor.ErrorTypes || {};
        const NETWORK_ERROR = ErrorTypes.NETWORK_ERROR || 'networkError';
        const MEDIA_ERROR = ErrorTypes.MEDIA_ERROR || 'mediaError';

        const rememberBandwidth = options.rememberBandwidth ?? policy === 'bounded';
        const config = buildConfig(options.config, {
            rememberBandwidth, networkProfile: options.networkProfile, localManifestUrl: options.localManifestUrl
        });
        if (!config) return null;
        const hls = new HlsCtor(config);
        let networkRetries = 0;
        let mediaRecoveries = 0;
        let audioCodecSwapped = false;
        let retryTimer = null;
        let recovering = false;
        let failed = false;
        let destroyed = false;
        let refreshPending = false;
        let refreshAttempted = false;

        const clearRetryTimer = () => {
            if (retryTimer !== null) clearTimeout(retryTimer);
            retryTimer = null;
        };
        const active = () => !destroyed && !failed && isCurrent();

        const fail = (reason, data, destroyTransport = false) => {
            if (failed || destroyed) return;
            failed = true;
            clearRetryTimer();
            try { hls.stopLoad(); } catch { /* ignore */ }
            if (destroyTransport) {
                // Set failed before destroy: DESTROYING or nested ERROR events
                // must never reopen recovery or report this failure twice.
                try { hls.destroy(); } catch { /* ignore */ }
            }
            if (!isCurrent()) return;
            let handled = false;
            try { handled = options.onFatal?.({ reason, data }) === true; } catch (error) {
                console.warn('[HlsPlaybackFactory] onFatal handler failed:', global.PlayerDiagnostics?.sanitizeError(error) || { category: 'unknown' });
            }
            // A handler that already replaced the source (fallback) owns the
            // UI; outer lifecycle watchers must not report an error.
            if (handled) return;
            try {
                video.dispatchEvent(new CustomEvent(HLS_FATAL_EVENT, { detail: { reason, url } }));
            } catch { /* ignore */ }
        };

        const scheduleNetworkRetry = (data) => {
            if (!active() || retryTimer !== null) return;
            if (policy === 'bounded' && networkRetries >= maxNetworkRetries) {
                fail('network-retries-exhausted', data);
                return;
            }
            const attempt = networkRetries;
            networkRetries += 1;
            recovering = true;
            const delaySeconds = Math.min(DEFAULTS.maxRetryDelaySeconds, 2 ** Math.min(attempt, 3));
            const delayMs = delaySeconds * retryBaseDelayMs;
            const reloadManifest = isManifestError(data);
            try { options.onRetryScheduled?.({ delaySeconds, attempt: networkRetries, data }); } catch { /* ignore */ }
            try {
                video.dispatchEvent(new CustomEvent(HLS_RETRY_EVENT, { detail: { delayMs } }));
            } catch { /* ignore */ }
            retryTimer = setTimeout(() => {
                retryTimer = null;
                if (!active()) return;
                try {
                    // A failed manifest never produced levels: startLoad() alone
                    // would not request it again.
                    if (reloadManifest) {
                        hls.loadSource(url);
                    } else {
                        hls.stopLoad();
                        // A growing playlist is live to hls.js: before the first frame,
                        // startLoad(-1) would jump to its live edge, past the caller's start.
                        const configuredStart = Number(hls.config?.startPosition);
                        hls.startLoad(!(video.currentTime > 0) && configuredStart >= 0 ? configuredStart : -1);
                    }
                } catch (error) {
                    console.warn('[HlsPlaybackFactory] HLS recovery retry failed:', global.PlayerDiagnostics?.sanitizeError(error) || { category: 'unknown' });
                    scheduleNetworkRetry(data);
                }
            }, delayMs);
        };

        const recoverMedia = (data) => {
            if (mediaRecoveries < maxMediaRecoveries && typeof hls.recoverMediaError === 'function') {
                mediaRecoveries += 1;
                recovering = true;
                hls.recoverMediaError();
                return;
            }
            if (!audioCodecSwapped && typeof hls.swapAudioCodec === 'function'
                && typeof hls.recoverMediaError === 'function') {
                audioCodecSwapped = true;
                recovering = true;
                hls.swapAudioCodec();
                hls.recoverMediaError();
                return;
            }
            fail('media-recovery-exhausted', data);
        };

        hls.on(Events.ERROR || 'hlsError', (_event, data) => {
            if (!active()) return;
            if (data?.response?.text === 'POLICY_VIOLATION') {
                fail('policy', data, true);
                return;
            }
            const status = responseStatus(data);
            if (refreshPending) return;
            const resource = /key/i.test(data?.details || '') ? 'key'
                : /frag/i.test(data?.details || '') ? 'fragment'
                    : /manifest/i.test(data?.details || '') ? 'manifest'
                        : /level|audioTrack|subtitleTrack/i.test(data?.details || '') ? 'level' : null;
            if (options.networkProfile !== 'local' && resource && TERMINAL_MANIFEST_STATUSES.has(status)
                && typeof options.onSourceExpired === 'function') {
                if (refreshAttempted) { fail('source-rejected', data); return; }
                refreshAttempted = refreshPending = true;
                clearRetryTimer();
                try { hls.stopLoad(); } catch { /* ignore */ }
                Promise.resolve().then(() => active() && options.onSourceExpired({ status, resource, data }))
                    .then(result => {
                        refreshPending = false;
                        if (active() && result !== true && result?.recovered !== true) fail('source-rejected', data);
                    }).catch(() => {
                        refreshPending = false;
                        if (active()) fail('source-rejected', data);
                    });
                return;
            }

            if (data?.type === MEDIA_ERROR && data?.fatal) {
                recoverMedia(data);
                return;
            }

            if (policy === 'persistent') {
                // Torrent HLS: 5xx while buffering is expected and transient.
                if (data?.type === NETWORK_ERROR || status >= 500 || data?.fatal) {
                    scheduleNetworkRetry(data);
                }
                return;
            }

            if (!data?.fatal) return; // hls.js retries non-fatal errors itself.
            if (isTerminalNetworkError(data)) {
                fail('source-rejected', data);
                return;
            }
            if (data.type === NETWORK_ERROR) {
                scheduleNetworkRetry(data);
                return;
            }
            fail('fatal-error', data);
        });

        const onPlaying = () => {
            if (destroyed || failed) return;
            clearRetryTimer();
            networkRetries = 0;
            mediaRecoveries = 0;
            if (recovering) {
                recovering = false;
                try { options.onRecovered?.(); } catch { /* ignore */ }
            }
        };
        video.addEventListener('playing', onPlaying);

        // Persist the measured throughput so the next stream starts at a
        // realistic quality. Sample after real fragment loads, throttled.
        let measuredBandwidth = false;
        let lastBandwidthSaveAt = 0;
        const saveBandwidth = () => {
            if (!rememberBandwidth || !measuredBandwidth) return;
            writeBandwidthEstimate(Number(hls.bandwidthEstimate));
            lastBandwidthSaveAt = Date.now();
        };
        hls.on(Events.FRAG_LOADED || 'hlsFragLoaded', (_event, data) => {
            const { type, duration, stats } = data?.frag || {};
            if (type === 'main' && duration > 0 && stats?.loaded > 0) {
                const weight = weights.get(hls) || { bytes: 0, seconds: 0 };
                weights.set(hls, { bytes: weight.bytes + stats.loaded, seconds: weight.seconds + duration });
            }
            measuredBandwidth = true;
            if (Date.now() - lastBandwidthSaveAt >= BANDWIDTH_SAVE_INTERVAL_MS) saveBandwidth();
        });

        hls.on(Events.DESTROYING || 'hlsDestroying', () => {
            saveBandwidth();
            destroyed = true;
            clearRetryTimer();
            video.removeEventListener('playing', onPlaying);
        });

        options.beforeLoad?.(hls);
        if (!active()) return null;
        if (options.attachFirst) {
            hls.attachMedia(video);
            if (!active()) return null;
            hls.loadSource(url);
        } else {
            hls.loadSource(url);
            if (!active()) return null;
            hls.attachMedia(video);
        }
        return active() ? hls : null;
    }

    /**
     * Buffering after the start, as a ladder: a step down first, giving the source up once the
     * quality is already the lowest and the film still does not play, and a step back up after
     * a while without a stop.
     *
     * `onPersistent()` is asked for one step down when the connection does not keep the
     * quality playing: two stops of STALL_MS within STALL_WINDOW_MS, one stop of
     * LONG_STALL_MS, STALL_SHARE_MS stopped in all within the window (many short stops),
     * or a start slower than START_LIMIT_MS. It returns `false` when it cannot step down
     * (lowest quality, or one the viewer chose); anything else counts as a step.
     *
     * `onStuck({ reason })` is called once, only after a `false`: when one stop lasts
     * STUCK_MS from its start or the last step down (`reason: 'stall'`), or the window
     * holds STUCK_SHARE_MS stopped (`'share'`). Time paused by the viewer, spent seeking or
     * with the page hidden never counts; neither does anything before the film first plays.
     *
     * `onSmooth()` is asked for a better quality once the film has played SMOOTH_MS without a
     * stop, unless it is about to end. `false` means not now, and it is asked again later.
     *
     * @param {HTMLVideoElement} video
     * @param {() => boolean|void} onPersistent
     * @param {{onStuck?: (info: {reason: 'stall'|'share'}) => void, onSmooth?: () => boolean|void, started?: boolean}} [options]
     *   `started: true` for a watcher built mid-film (a new quality of the same film): a stop
     *   already under way counts from now.
     * @returns {() => void} stop watching
     */
    function watchStalls(video, onPersistent, options = {}) {
        const onStuck = typeof options?.onStuck === 'function' ? options.onStuck : null;
        const onSmooth = typeof options?.onSmooth === 'function' ? options.onSmooth : null;
        const stalls = [];
        const spans = [];
        const doc = global.document;
        let started = options?.started === true;
        let stallSince = null;
        let lastStepAt = 0;
        let floor = false;
        let gaveUp = false;
        let shortTimer = null;
        let checkTimer = null;
        let startTimer = null;
        let smoothMs = 0;
        let smoothSince = null;
        let smoothTimer = null;
        const hidden = () => Boolean(doc?.hidden);
        const stalled = () => !video.paused && !video.seeking && !video.ended && video.readyState <= 2;
        const clearStallTimers = () => {
            clearTimeout(shortTimer);
            clearTimeout(checkTimer);
            shortTimer = checkTimer = null;
        };
        // The time played without a stop: a pause or a seek only interrupts it.
        const pauseSmooth = () => {
            clearTimeout(smoothTimer);
            if (smoothSince !== null) smoothMs += Date.now() - smoothSince;
            smoothSince = null;
        };
        const resumeSmooth = () => {
            if (!onSmooth || smoothSince !== null || hidden()) return;
            smoothSince = Date.now();
            smoothTimer = setTimeout(() => {
                pauseSmooth();
                if ((video.duration - video.currentTime) * 1000 < SMOOTH_MS) return;
                let result;
                try { result = onSmooth(); } catch { result = false; }
                if (result !== false) return;
                smoothMs = SMOOTH_MS - SMOOTH_AGAIN_MS;
                resumeSmooth();
            }, Math.max(0, SMOOTH_MS - smoothMs));
        };
        const giveUp = reason => {
            if (gaveUp || !onStuck) return;
            gaveUp = true;
            clearStallTimers();
            stallSince = null;
            try { onStuck({ reason }); } catch { /* The page keeps this source. */ }
        };
        const stepDown = () => {
            stalls.length = 0;
            let result;
            try { result = onPersistent(); } catch { result = false; }
            if (result === false) {
                floor = true;
                return false;
            }
            spans.length = 0;
            lastStepAt = Date.now();
            return true;
        };
        // Only the part of each stop inside the last STALL_WINDOW_MS counts.
        const stoppedInWindow = now => {
            const from = now - STALL_WINDOW_MS;
            while (spans.length && spans[0].end <= from) spans.shift();
            return spans.reduce((sum, span) => sum + span.end - Math.max(span.end - span.ms, from), 0);
        };
        const judgeShare = now => {
            const total = stoppedInWindow(now);
            if (floor) {
                if (total >= STUCK_SHARE_MS) giveUp('share');
                return;
            }
            if (total >= STALL_SHARE_MS && !stepDown() && total >= STUCK_SHARE_MS) giveUp('share');
        };
        const scheduleCheck = () => {
            clearTimeout(checkTimer);
            checkTimer = floor
                ? setTimeout(onStuckCheck, Math.max(0, Math.max(stallSince, lastStepAt) + STUCK_MS - Date.now()))
                : setTimeout(onLongCheck, LONG_STALL_MS);
        };
        function onLongCheck() {
            checkTimer = null;
            if (stallSince === null || !stalled() || hidden()) return;
            stepDown();
            scheduleCheck();
        }
        function onStuckCheck() {
            checkTimer = null;
            if (stallSince === null || !stalled() || hidden()) return;
            giveUp('stall');
        }
        const onShortCheck = () => {
            shortTimer = null;
            if (stallSince === null || !stalled()) return;
            const now = Date.now();
            stalls.push(now);
            while (now - stalls[0] > STALL_WINDOW_MS) stalls.shift();
            if (stalls.length >= 2) stepDown();
        };
        const beginStall = () => {
            if (!started || gaveUp || stallSince !== null || hidden() || video.paused || video.seeking) return;
            stallSince = Date.now();
            shortTimer = setTimeout(onShortCheck, STALL_MS);
            scheduleCheck();
        };
        // `keep` false: the stop was the viewer's (pause, seek) or unseen (hidden page).
        const endStall = (keep = true) => {
            if (stallSince === null) return;
            const now = Date.now();
            // A quality is judged by its own stops, not by the one that brought it.
            const ms = now - Math.max(stallSince, lastStepAt);
            stallSince = null;
            clearStallTimers();
            if (!keep || ms < MIN_COUNTED_STALL_MS) return;
            smoothMs = 0;
            spans.push({ end: now, ms });
            judgeShare(now);
        };
        const handlers = {
            play: () => {
                if (started || startTimer) return;
                startTimer = setTimeout(() => { startTimer = null; stepDown(); }, START_LIMIT_MS);
            },
            playing: () => {
                started = true;
                clearTimeout(startTimer);
                startTimer = null;
                endStall();
                resumeSmooth();
            },
            pause: () => {
                clearTimeout(startTimer);
                startTimer = null;
                endStall(false);
                pauseSmooth();
            },
            seeking: () => endStall(false),
            waiting: () => {
                pauseSmooth();
                if (!video.seeking) beginStall();
            }
        };
        const onVisibility = () => {
            if (hidden()) {
                endStall(false);
                pauseSmooth();
            } else if (stalled()) beginStall();
            else if (started && !video.paused) resumeSmooth();
        };
        for (const [type, handler] of Object.entries(handlers)) video.addEventListener(type, handler);
        doc?.addEventListener?.('visibilitychange', onVisibility);
        if (started && stalled()) beginStall();
        return () => {
            clearStallTimers();
            clearTimeout(startTimer);
            clearTimeout(smoothTimer);
            for (const [type, handler] of Object.entries(handlers)) video.removeEventListener(type, handler);
            doc?.removeEventListener?.('visibilitychange', onVisibility);
        };
    }

    global.HlsPlaybackFactory = {
        watchStalls,
        lowerStream,
        betterStream,
        holdPicture,
        STALL_LIMITS: Object.freeze({
            STALL_MS, STALL_WINDOW_MS, START_LIMIT_MS, LONG_STALL_MS, STALL_SHARE_MS, STUCK_MS, STUCK_SHARE_MS,
            SMOOTH_MS, SMOOTH_AGAIN_MS, CLIMB_MARGIN, MAX_FAILURES
        }),
        HLS_FATAL_EVENT,
        HLS_RETRY_EVENT,
        DEFAULTS,
        DEFAULT_HLS_CONFIG,
        BANDWIDTH_STORAGE_KEY,
        buildConfig,
        create,
        isTerminalNetworkError
    };
})(typeof window !== 'undefined' ? window : globalThis);
