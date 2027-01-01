// Runs in MAIN before a supported provider constructs its VenomPlayer.
// player-venom exposes a native no-ad query flag; use it only for provider
// frames owned by this extension and leave ordinary website embeds unchanged.
(() => {
    'use strict';

    // Venom never adapts: without a choice saved by the viewer it plays its lowest
    // quality. A number above every rung makes it take the highest one.
    const BEST_QUALITY = 99999;
    // Allplay saves whatever it plays (480p at first) as if the viewer had chosen it.
    const ALLPLAY_STORAGE_KEY = 'allplay';
    const ALLPLAY_CHOSEN_KEY = 'movieExtension_qualityChosen';
    const ALLPLAY_BEST = 2160;
    const STALL_MS = 2500;
    const STALL_WINDOW_MS = 120000;
    const START_LIMIT_MS = 12000;
    const LONG_STALL_MS = 8000;
    const STALL_SHARE_MS = 15000;
    const STUCK_MS = 20000;
    const STUCK_SHARE_MS = 20000;
    const MIN_COUNTED_STALL_MS = 250;
    const SMOOTH_MS = 180000;
    const SMOOTH_AGAIN_MS = 60000;
    const CLIMB_MARGIN = 1.3;
    const MAX_FAILURES = 2;
    // Heard by player-cleaner, which owns the messages to the page.
    const PLAYBACK_STALLED_EVENT = 'movie-extension-playback-stalled';
    const SOURCE_BLOCKED_EVENT = 'movie-extension-source-blocked';
    const STREAM_LOADING_EVENT = 'movie-extension-stream-loading';
    const STREAM_LOADING_GAP_MS = 3000;
    const ALLPLAY_FORBIDDEN_CAP = 18;

    const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}(?:\/|$)/i;
    const origins = [];
    try {
        if (document.referrer) origins.push(document.referrer);
    } catch {
        // Ignore restricted referrer access and rely on ancestorOrigins.
    }
    try {
        origins.push(...Array.from(window.location.ancestorOrigins || []));
    } catch {
        // Ignore browsers that do not expose ancestorOrigins.
    }

    let embedded = true;
    try {
        embedded = self !== top;
    } catch {
        // A cross-origin top window is still an embedded provider frame.
    }
    if (!embedded) return;

    try {
        const providerUrl = new URL(window.location.href);
        const extensionAncestor = origins.some(origin => extensionOrigin.test(origin));
        const hasNoAdFlag = providerUrl.searchParams.get('santabarbaranoads') === '1';
        // Chromium can hide both document.referrer and ancestorOrigins when a
        // cross-origin provider iframe uses referrerpolicy=no-referrer. The
        // flag is an explicit marker added by this extension, so it is safe to
        // use it as the second half of the embedding boundary.
        if (!extensionAncestor && !hasNoAdFlag) return;

        if (!hasNoAdFlag) {
            providerUrl.searchParams.set('santabarbaranoads', '1');
            window.history.replaceState(null, '', providerUrl.href);
        }

        // player-venom normally honors santabarbaranoads itself. Keep a
        // provider-side fallback as well: some builds resolve the URL through
        // top.location before their query parser, then still pass adsConfig to
        // the constructor. Install these accessors before the provider's
        // inline scripts assign adsConfig and the UMD library.
        installVenomAdConfigGuard();
        // Set by the host page beside the ad flag: a plain website embed never has both.
        disablePeerToPeer();
        installVenomFactoryGuard();
        reportStreamLoading();
        preferBestAllplayQuality();
        controlPlayerJsQuality();
        console.info('[ProviderAdGuard] Venom no-ad mode enabled', {
            host: providerUrl.hostname,
            embeddedBy: origins.find(origin => extensionOrigin.test(origin)) || 'santabarbaranoads'
        });
    } catch (error) {
        console.warn('[ProviderAdGuard] Failed to enable Venom no-ad mode:', error);
    }

    // Venom serves what it has downloaded to other viewers over WebRTC. That takes the
    // viewer's upload and processor; the film itself comes from the CDN either way.
    function disablePeerToPeer() {
        for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
            try { Object.defineProperty(window, name, { configurable: true, writable: true, value: undefined }); }
            catch { /* Playback does not depend on it. */ }
        }
    }

    function hasSavedQuality() {
        try { return Object.keys(window.localStorage).some(key => key.endsWith('.quality')); }
        catch { return false; }
    }

    // Allplay takes its quality from storage when it starts and settles on the nearest one
    // the episode has. A press in its quality menu, or in ours, is the viewer's choice.
    function preferBestAllplayQuality() {
        if (!/(?:^|\.)(?:stravers\.live|allarknow\.online|stloadi\.live)$/.test(window.location.hostname)) return;
        const chosen = () => {
            try { return window.localStorage.getItem(ALLPLAY_CHOSEN_KEY) === '1'; } catch { return true; }
        };
        const remember = () => {
            if (chosen()) return;
            try {
                const saved = JSON.parse(window.localStorage.getItem(ALLPLAY_STORAGE_KEY) || '{}') || {};
                window.localStorage.setItem(ALLPLAY_STORAGE_KEY, JSON.stringify({ ...saved, quality: ALLPLAY_BEST }));
            } catch { /* Storage may be closed: Allplay keeps its own default. */ }
        };
        remember();
        switchOffAllplayAdverts();
        watchAllplayForbiddenLoop();
        watchAllplaySeekRecovery();
        document.addEventListener('click', event => {
            if (!event.target?.closest?.('[data-allplay="quality"]')) return;
            try { window.localStorage.setItem(ALLPLAY_CHOSEN_KEY, '1'); } catch { /* Not kept. */ }
        }, true);
        watchStalls(document, video => video.classList.contains('allplay__video'), qualityLadder(() => {
            const player = window.player;
            if (chosen() || !Array.isArray(player?.options?.quality)) return null;
            return {
                playing: Number(player.quality),
                rungs: namedRungs(player.options.quality, heightRungs(player.hls?.levels)),
                speed: player.hls?.bandwidthEstimate,
                play: quality => {
                    player.quality = quality;
                    // The next episode starts from the best one again.
                    setTimeout(remember, 0);
                }
            };
        }));
    }

    // A video element says nothing until its first fragment has arrived whole: 2.6 MB of an
    // Alloha episode take 35 s at 0.6 Mbit/s, and the page gave the source up after 15. The
    // bytes on their way are progress too, and player-cleaner tells the page.
    function reportStreamLoading() {
        const proto = window.XMLHttpRequest?.prototype;
        if (!proto) return;
        const nativeSend = proto.send;
        let reportedAt = 0;
        proto.send = function(...args) {
            this.addEventListener('progress', event => {
                // hls.js asks for fragments, and only for them, as an ArrayBuffer.
                if (this.responseType !== 'arraybuffer' || this.status < 200 || this.status >= 300 || !event.loaded) return;
                const now = Date.now();
                if (now - reportedAt < STREAM_LOADING_GAP_MS) return;
                reportedAt = now;
                document.dispatchEvent(new Event(STREAM_LOADING_EVENT));
            });
            return nativeSend.apply(this, args);
        };
    }

    // When every Allplay CDN mirror answers 403, its HLS engine cycles mirror 1 -> 2 -> 3 -> 1
    // indefinitely, flickering play/pause and tripping CDN IP rate limits. Once at least two
    // distinct external CDN hosts have answered 403 across ALLPLAY_FORBIDDEN_LIMIT consecutive
    // manifest requests without a single 200, stop playback and tell player-cleaner so the host
    // page can switch to another source immediately.
    function watchAllplayForbiddenLoop() {
        const proto = window.XMLHttpRequest?.prototype;
        if (!proto || proto.__movieExtensionForbiddenWatch) return;
        proto.__movieExtensionForbiddenWatch = true;
        const nativeOpen = proto.open;
        const nativeSend = proto.send;
        let consecutive403 = 0;
        let hostTransitions = 0;
        let lastHost = '';
        const failedHosts = new Set();
        let reported = false;

        const reset = () => {
            consecutive403 = 0;
            hostTransitions = 0;
            lastHost = '';
            failedHosts.clear();
            reported = false;
        };
        document.addEventListener('movie-extension-reset-blocked', reset);
        document.addEventListener('playing', event => {
            if (event.target?.tagName === 'VIDEO' && event.target.classList?.contains('allplay__video')) {
                reset();
            }
        }, true);

        proto.open = function(method, url, ...rest) {
            try { this.__meReqUrl = typeof url === 'string' ? url : String(url || ''); } catch { this.__meReqUrl = ''; }
            return nativeOpen.call(this, method, url, ...rest);
        };
        proto.send = function(...args) {
            const rawUrl = this.__meReqUrl || '';
            let targetHost = '';
            if (/^https?:\/\//i.test(rawUrl) && /\.(?:m3u8|mpd)(?:$|[?#])/i.test(rawUrl)) {
                try {
                    const parsed = new URL(rawUrl);
                    if (parsed.hostname && parsed.hostname !== window.location.hostname) {
                        targetHost = parsed.hostname.toLowerCase();
                    }
                } catch { /* ignore invalid URLs */ }
            }
            if (targetHost) {
                this.addEventListener('loadend', () => {
                    const status = Number(this.status);
                    if (status >= 200 && status < 300) {
                        reset();
                        return;
                    }
                    if (status === 403) {
                        consecutive403 += 1;
                        if (targetHost !== lastHost) {
                            hostTransitions += 1;
                            lastHost = targetHost;
                        }
                        failedHosts.add(targetHost);
                        // Wait until Allplay wraps back after trying every mirror (3+ hosts -> 4th transition,
                        // or 2 hosts cycling back three times -> 7th transition) so a healthy 3rd reserve mirror can play.
                        const looped = (failedHosts.size >= 3 && hostTransitions >= 4)
                            || (failedHosts.size >= 2 && hostTransitions >= 7)
                            || consecutive403 >= ALLPLAY_FORBIDDEN_CAP;
                        if (!reported && looped) {
                            reported = true;
                            try { window.player?.hls?.stopLoad?.(); } catch { /* ignore */ }
                            try { window.player?.pause?.(); } catch { /* ignore */ }
                            try {
                                document.querySelectorAll('video').forEach(v => {
                                    try { v.pause(); } catch { /* ignore */ }
                                });
                            } catch { /* ignore */ }
                            try {
                                document.dispatchEvent(new CustomEvent(SOURCE_BLOCKED_EVENT, {
                                    detail: { reason: 'cdn-forbidden', count: consecutive403, hosts: failedHosts.size }
                                }));
                            } catch { /* ignore */ }
                        }
                    }
                }, { once: true });
            }
            return nativeSend.apply(this, args);
        };
    }

    // If an Allplay HLS stream stays stalled after a seek (readyState <= 2 while playing),
    // nudge hls.js to restart loading at currentTime, and if still wedged, run one
    // recoverMediaError() so the viewer never has to reload the whole page.
    function watchAllplaySeekRecovery() {
        const SEEK_NUDGE_MS = 4000;
        const SEEK_RECOVER_MS = 9000;
        const RECOVER_COOLDOWN_MS = 20000;
        let nudgeTimer = null;
        let recoverTimer = null;
        let lastRecoverAt = 0;

        const isAllplayVideo = target => target?.tagName === 'VIDEO'
            && target.classList?.contains('allplay__video')
            && target.dataset?.ghost !== 'true';
        const clearTimers = () => {
            clearTimeout(nudgeTimer);
            clearTimeout(recoverTimer);
            nudgeTimer = recoverTimer = null;
        };

        document.addEventListener('seeking', event => {
            const video = event.target;
            if (!isAllplayVideo(video)) return;
            clearTimers();
            nudgeTimer = setTimeout(() => {
                nudgeTimer = null;
                if (!video.isConnected || video.paused || video.ended) return;
                if (video.readyState > 2 && !video.seeking) return;
                try { window.player?.hls?.startLoad?.(video.currentTime); } catch { /* ignore */ }
            }, SEEK_NUDGE_MS);
            recoverTimer = setTimeout(() => {
                recoverTimer = null;
                if (!video.isConnected || video.paused || video.ended) return;
                if (video.readyState > 2 && !video.seeking) return;
                const now = Date.now();
                if (now - lastRecoverAt < RECOVER_COOLDOWN_MS) return;
                lastRecoverAt = now;
                try { window.player?.hls?.recoverMediaError?.(); } catch { /* ignore */ }
                try { window.player?.hls?.startLoad?.(video.currentTime); } catch { /* ignore */ }
            }, SEEK_RECOVER_MS);
        }, true);

        ['playing', 'canplay', 'pause', 'ended'].forEach(type => {
            document.addEventListener(type, event => {
                if (isAllplayVideo(event.target)) clearTimers();
            }, true);
        });
    }

    // Venom's quality follows the connection (see watchStalls). A quality the viewer chose stays.
    function keepPlaybackSmooth(player, options) {
        const container = options?.container || document.body;
        // player-cleaner moves the film into its own wrapper, out of Venom's container;
        // Venom's adverts never go there.
        const owns = video => Boolean(container?.contains?.(video) || video.closest?.('.native-player-wrapper'));
        // Only the internal player, which Venom hands to listeners as `this`, has the engine.
        let engine = null;
        document.addEventListener('playing', () => {
            player?.once?.('timeupdate', function captureEngine() { engine = this?.source || null; });
        }, true);
        watchStalls(document, owns, qualityLadder(() => {
            const settings = player?.cp?.settings;
            if (hasSavedQuality() || !Array.isArray(settings?.qualities) || typeof settings.changeQuality !== 'function') return null;
            const { rungs, speed } = readEngine(engine);
            return {
                playing: Number(settings.currentQuality),
                rungs: namedRungs(settings.qualities, rungs),
                speed,
                play: quality => {
                    settings.changeQuality(quality);
                    player.updateQuality?.(quality);
                    settings.currentQuality = quality;
                }
            };
        }));
    }

    /** One rung per height of an engine's levels, the richest variant of it, best first. */
    function heightRungs(levels) {
        const byHeight = new Map();
        (Array.isArray(levels) ? levels : []).forEach((level, index) => {
            const height = Math.round(Number(level?.height));
            const bitrate = Number(level?.bitrate) || 0;
            if (height > 0 && !(byHeight.get(height)?.bitrate >= bitrate)) byHeight.set(height, { height, index, bitrate });
        });
        return [...byHeight.values()].sort((a, b) => b.height - a.height);
    }

    /** The qualities a player names (1080, 720), best first, with its stream's bitrates when the two pair up. */
    function namedRungs(names, rungs) {
        const heights = [...new Set(names.map(Number).filter(height => height > 0))].sort((a, b) => b - a);
        return heights.map((height, index) => ({ height, bitrate: heights.length === rungs.length ? rungs[index].bitrate : 0 }));
    }

    /** The rungs of a Venom engine (hls.js or dash.js) and the speed it measured, in bit/s. */
    function readEngine(engine) {
        try {
            if (engine?.hls?.levels?.length) return { rungs: heightRungs(engine.hls.levels), speed: engine.hls.bandwidthEstimate };
        } catch { /* No HLS engine. */ }
        for (const name of ['dash', 'player', null]) {
            try {
                const dash = name ? engine?.[name] : engine;
                const rungs = heightRungs(dash?.getBitrateInfoListFor?.('video'));
                if (rungs.length) return { rungs, speed: dash.getAverageThroughput?.('video') * 1000 };
            } catch { /* Not a dash.js player. */ }
        }
        return { rungs: [], speed: NaN };
    }

    // The two steps of watchStalls: the next lower quality, or the best one above that has not
    // failed MAX_FAILURES times in this film and whose bitrate fits the measured speed with a
    // margin (lowerStream and betterStream of HlsPlaybackFactory). `read()` tells what plays:
    // its height, the rungs best first (a rung without a known bitrate is never climbed to),
    // the speed in bit/s and how to change; null leaves a quality the viewer chose alone.
    function qualityLadder(read) {
        const failures = new Map();
        return {
            down() {
                const film = read();
                const lower = film?.rungs.find(rung => rung.height < film.playing);
                if (!lower) return false;
                failures.set(film.playing, (failures.get(film.playing) || 0) + 1);
                film.play(lower.height);
                return true;
            },
            up() {
                const film = read();
                const better = film?.rungs.find(rung => rung.height > film.playing && rung.bitrate > 0
                    && !(failures.get(rung.height) >= MAX_FAILURES) && film.speed >= rung.bitrate * CLIMB_MARGIN);
                if (!better) return false;
                film.play(better.height, true);
                return true;
            },
            forget: () => failures.clear()
        };
    }

    // Buffering after the start, as a ladder (the same rules as HlsPlaybackFactory.watchStalls
    // on extension pages): `ladder.down()` steps one quality down on two stops of STALL_MS
    // within STALL_WINDOW_MS, one stop of LONG_STALL_MS, STALL_SHARE_MS stopped in all within
    // the window, or a slow start; it returns false when it cannot (lowest quality, a quality
    // the viewer chose). After a false, one stop of STUCK_MS (from its start or the last
    // step down) or STUCK_SHARE_MS stopped in the window gives the source up once
    // (`reportPlaybackStalled`): player-cleaner tells the page, which continues on another
    // source at the same moment. `ladder.up()` is asked once the film has played SMOOTH_MS
    // without a stop, and again after SMOOTH_AGAIN_MS when it has nothing better to offer.
    // The viewer's pause, seeks, a hidden page and anything before the film first plays never
    // count; adverts are other elements (`owns`).
    function watchStalls(root, owns, ladder) {
        const stalls = [];
        const spans = [];
        let film = null;
        let started = false;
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
        const stalled = () => Boolean(film) && !film.paused && !film.seeking && !film.ended && film.readyState <= 2;
        const clearStallTimers = () => {
            clearTimeout(shortTimer);
            clearTimeout(checkTimer);
            shortTimer = checkTimer = null;
        };
        const giveUp = () => {
            if (gaveUp) return;
            gaveUp = true;
            clearStallTimers();
            stallSince = null;
            reportPlaybackStalled();
        };
        const change = step => { try { return step(); } catch { return false; } };
        const stepDown = () => {
            stalls.length = 0;
            floor = !change(ladder.down);
            if (floor) return false;
            spans.length = 0;
            lastStepAt = Date.now();
            return true;
        };
        // The time played without a stop: a pause or a seek only interrupts it.
        const pauseSmooth = () => {
            clearTimeout(smoothTimer);
            if (smoothSince !== null) smoothMs += Date.now() - smoothSince;
            smoothSince = null;
        };
        const resumeSmooth = () => {
            if (smoothSince !== null || document.hidden) return;
            smoothSince = Date.now();
            smoothTimer = setTimeout(stepUp, Math.max(0, SMOOTH_MS - smoothMs));
        };
        function stepUp() {
            pauseSmooth();
            // The closing minutes are not worth a change.
            if ((film.duration - film.currentTime) * 1000 < SMOOTH_MS) return;
            const isBetter = change(ladder.up);
            if (isBetter) floor = false;
            smoothMs = isBetter ? 0 : SMOOTH_MS - SMOOTH_AGAIN_MS;
            resumeSmooth();
        }
        // Only the part of each stop inside the last STALL_WINDOW_MS counts.
        const stoppedInWindow = now => {
            const from = now - STALL_WINDOW_MS;
            while (spans.length && spans[0].end <= from) spans.shift();
            return spans.reduce((sum, span) => sum + span.end - Math.max(span.end - span.ms, from), 0);
        };
        const judgeShare = now => {
            const total = stoppedInWindow(now);
            if (floor) {
                if (total >= STUCK_SHARE_MS) giveUp();
                return;
            }
            if (total >= STALL_SHARE_MS && !stepDown() && total >= STUCK_SHARE_MS) giveUp();
        };
        const scheduleCheck = () => {
            clearTimeout(checkTimer);
            checkTimer = floor
                ? setTimeout(onStuckCheck, Math.max(0, Math.max(stallSince, lastStepAt) + STUCK_MS - Date.now()))
                : setTimeout(onLongCheck, LONG_STALL_MS);
        };
        function onLongCheck() {
            checkTimer = null;
            if (stallSince === null || !stalled() || document.hidden) return;
            stepDown();
            scheduleCheck();
        }
        function onStuckCheck() {
            checkTimer = null;
            if (stallSince === null || !stalled() || document.hidden) return;
            giveUp();
        }
        const onShortCheck = () => {
            shortTimer = null;
            if (stallSince === null || !stalled()) return;
            const now = Date.now();
            stalls.push(now);
            while (stalls.length && now - stalls[0] > STALL_WINDOW_MS) stalls.shift();
            if (stalls.length >= 2) stepDown();
        };
        const beginStall = () => {
            if (!started || gaveUp || stallSince !== null || document.hidden || !film || film.paused || film.seeking) return;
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
        const isFilm = video => video?.tagName === 'VIDEO' && video.dataset.ghost !== 'true' && owns(video);
        const on = (type, handler) => root.addEventListener(type, event => {
            if (isFilm(event.target)) handler(event.target);
        }, true);
        // Another episode, or Venom's other engine: its qualities have not failed yet.
        on('loadstart', () => {
            pauseSmooth();
            smoothMs = 0;
            floor = false;
            ladder.forget();
        });
        on('play', () => {
            if (started || startTimer) return;
            startTimer = setTimeout(() => { startTimer = null; stepDown(); }, START_LIMIT_MS);
        });
        on('playing', video => {
            film = video;
            started = true;
            // Playing again (a retry in the same frame): a later stall may give it up anew.
            gaveUp = false;
            clearTimeout(startTimer);
            startTimer = null;
            endStall();
            resumeSmooth();
        });
        on('pause', () => {
            clearTimeout(startTimer);
            startTimer = null;
            endStall(false);
            pauseSmooth();
        });
        on('seeking', () => endStall(false));
        on('waiting', video => {
            pauseSmooth();
            if (video.seeking) return;
            // Venom's engine switch builds a new element for the same film.
            if (video !== film) endStall(false);
            film = video;
            beginStall();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                endStall(false);
                pauseSmooth();
            } else if (stalled()) beginStall();
            else if (started && !film.paused) resumeSmooth();
        });
    }

    // Once per frame load and film start: player-cleaner (isolated world) hears the event
    // on the shared document and reports PLAYER_PLAYBACK_FAILED to the page.
    function reportPlaybackStalled() {
        try { document.dispatchEvent(new Event(PLAYBACK_STALLED_EVENT)); } catch { /* The page keeps this source. */ }
    }

    // Venom plays DASH (`dash`, or `dasha` for AV1) before HLS. Its DASH engine, dash.js
    // 3.0, throws away all but the fragment being played on every seek, so jumping around
    // loads again; its HLS engine keeps what it loaded, but this balancer's HLS stops at
    // 720p while DASH has 1080p. So DASH plays while the viewer watches, HLS takes over
    // while they jump around, and DASH comes back after a while of plain watching. The
    // switch is Venom's own `renew` with `_fallFrom`, the path it takes itself when DASH
    // fails to decode: a new player at the same moment, the dub kept. Measured on Collaps
    // on 2026-11-28: HLS plays 1–7.5 s after the burst (its first fragments are slow to
    // come), DASH about 2 s after the calm period, unseen at a pause. A new episode starts
    // on DASH.
    const SEEK_BURST = 3;
    const SEEK_BURST_MS = 5000;
    // The burst is over: the jump the viewer settled on is where HLS starts.
    const SEEK_SETTLE_MS = 700;
    const CALM_BEFORE_DASH_MS = 120000;
    const PAUSE_AFTER_SEEK_MS = 20000;
    // A starting film seeks by itself (Venom's resume, then the move to the asked moment):
    // those are not the viewer's, so seeks count from a while after it plays.
    const QUIET_AFTER_START_MS = 3000;
    const RESUME_LIMIT_MS = 8000;
    // Its HLS module is fetched on the first switch, so the first start can take seconds.
    const PLAY_RETRY_MS = 20000;

    function switchEngineBySeeking(facade, options) {
        if (typeof facade?.once !== 'function') return;
        // The extension's controls move the film into their own wrapper, out of Venom's
        // container, so media events are watched on the whole frame.
        const container = document;
        let player = null;
        // Venom hands its internal player to listeners as `this`; only it can renew.
        const capture = () => facade.once('timeupdate', function captureInternal() {
            if (typeof this?.renew === 'function' && this.config?.source) player = this;
        });
        capture();
        const film = () => [...container.querySelectorAll('video')]
            .filter(video => video.isConnected && video.dataset.ghost !== 'true' && (video.currentSrc || video.src))
            .sort((a, b) => (Number(b.duration) || 0) - (Number(a.duration) || 0))[0] || null;
        const hasDash = source => Boolean(source && (source.dash || source.dasha));
        const hasHls = source => Boolean(source && (source.hls || source.hlsList));
        let dashSource = null;
        let onHls = false;
        let switching = false;
        let seeks = [];
        let settleTimer = null;
        let calmTimer = null;
        let quietUntil = Infinity;
        // A new episode or title builds its source from the playlist: DASH again.
        function onEpisode() {
            quietUntil = Infinity;
            onHls = false;
            dashSource = null;
            seeks = [];
            clearTimeout(calmTimer);
            clearTimeout(settleTimer);
            capture();
        }

        const renewAt = (config, time, wasPaused) => {
            switching = true;
            quietUntil = Infinity;
            const previous = film();
            // A time in the frame's address outranks `time` unless it is ignored.
            const next = player.renew({ ...config, time, ignoreUrlTime: true });
            player = next;
            // Listeners belong to one player: the new one needs its own.
            next.on?.('playlistItem', onEpisode);
            capture();
            // In case Venom still starts elsewhere, the film is moved to `time` below.
            const started = performance.now();
            let finished = false;
            const done = () => {
                if (finished) return;
                finished = true;
                switching = false;
                waitForCalm();
            };
            const settle = () => {
                const video = film();
                if (!video || video === previous) {
                    if (performance.now() - started < RESUME_LIMIT_MS) setTimeout(settle, 50);
                    else done();
                    return;
                }
                // Venom's HLS loads nothing until the film is played, and it first fetches
                // its HLS module and attaches a new source, which undoes an early play().
                if (!wasPaused) {
                    const until = performance.now() + PLAY_RETRY_MS;
                    const keepPlaying = () => {
                        if (!video.isConnected || performance.now() > until) return;
                        if (video.paused) video.play().catch(() => {});
                        if (video.paused || video.readyState < 3) setTimeout(keepPlaying, 250);
                    };
                    keepPlaying();
                }
                const go = () => {
                    if (Math.abs(video.currentTime - time) > 1) video.currentTime = time;
                    setTimeout(done, 1000);
                };
                if (video.readyState >= 1) go();
                else {
                    video.addEventListener('loadedmetadata', go, { once: true });
                    // A paused film loads on the viewer's play: the count of seeks may go on.
                    if (wasPaused) setTimeout(done, 1000);
                }
            };
            settle();
        };

        // Which engine plays, for diagnostics and the live check.
        const mark = engine => { document.documentElement.dataset.movieExtensionEngine = engine; };

        const toHls = () => {
            const video = film();
            const source = player?.config?.source;
            if (!video || switching || onHls || !hasDash(source) || !hasHls(source)) return;
            dashSource = { ...source };
            onHls = true;
            seeks = [];
            mark('hls');
            renewAt({ ...player.config, source: { ...source }, _fallFrom: source.dash ? 'dash' : 'dasha' }, video.currentTime, video.paused);
            waitForCalm();
        };

        // While playing the switch back costs a short stop (about 2 s measured); at the
        // viewer's own pause it costs nothing they see, so a pause is taken when one comes.
        const toDash = ({ atPause = false } = {}) => {
            const video = film();
            if (!video || switching || !onHls || !dashSource || video.seeking) return;
            if (atPause ? !video.paused : video.paused) return;
            onHls = false;
            clearTimeout(calmTimer);
            mark('dash');
            // The HLS player's config may still carry the `_fallFrom` that dropped DASH.
            const { _fallFrom: dropped, ...config } = player.config;
            renewAt({ ...config, source: { ...dashSource } }, video.currentTime, atPause);
        };

        const waitForCalm = () => {
            clearTimeout(calmTimer);
            if (onHls) calmTimer = setTimeout(toDash, CALM_BEFORE_DASH_MS);
        };

        let lastSeekAt = 0;
        container.addEventListener('seeking', event => {
            if (switching || !player || event.target?.tagName !== 'VIDEO' || event.target.dataset.ghost === 'true') return;
            if (performance.now() < quietUntil) return;
            lastSeekAt = performance.now();
            if (onHls) { waitForCalm(); return; }
            const now = performance.now();
            seeks = seeks.filter(at => now - at < SEEK_BURST_MS);
            seeks.push(now);
            clearTimeout(settleTimer);
            if (seeks.length >= SEEK_BURST) settleTimer = setTimeout(toHls, SEEK_SETTLE_MS);
        }, true);
        // Calm means watching: a paused film waits, and the count starts again on play.
        container.addEventListener('pause', event => {
            if (switching || event.target?.tagName !== 'VIDEO' || event.target.dataset.ghost === 'true') return;
            clearTimeout(calmTimer);
            // A pause right after jumping around is part of the search, not the end of it.
            if (onHls && performance.now() - lastSeekAt >= PAUSE_AFTER_SEEK_MS) setTimeout(() => toDash({ atPause: true }), 300);
        }, true);
        container.addEventListener('playing', event => {
            if (event.target?.tagName !== 'VIDEO' || event.target.dataset.ghost === 'true') return;
            if (quietUntil === Infinity) quietUntil = performance.now() + QUIET_AFTER_START_MS;
            if (onHls && !switching) waitForCalm();
        }, true);
        facade.on?.('playlistItem', onEpisode);
    }

    // Venom names its audio tracks from the balancer's list (`source.audio.names`) by
    // position alone. For some films that list belongs to another release: «Мстители»
    // (KP 263531) carries «Рус. Дублированный, Укр., Ю. Сербин, Eng.Original» over files
    // that are English, English, Russian dub, Russian, so «Дублированный» played English
    // (heard on 2026-11-28). The HLS manifest tags every track with its language
    // (`NAME="rus2",LANGUAGE="ru"`), and on other films those tags match the names. When
    // they clearly disagree, the names are moved onto the tracks of their language.
    const NAME_LANGUAGES = [
        ['ru', /^(?:рус|rus)|\(рус/i],
        ['uk', /^(?:укр|ukr)|\(укр|дубльован/i],
        ['en', /^(?:eng|англ)|english/i]
    ];
    const TAG_LANGUAGES = { rus: 'ru', ukr: 'uk', eng: 'en' };

    function nameLanguage(name) {
        const text = String(name || '').trim();
        return NAME_LANGUAGES.find(([, pattern]) => pattern.test(text))?.[0] || null;
    }

    /** Languages of the first audio group, in track order, from an HLS master playlist. */
    function trackLanguages(master) {
        const tracks = String(master).split(/\r?\n/).filter(line => line.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/.test(line));
        const group = tracks[0]?.match(/GROUP-ID="([^"]*)"/)?.[1];
        return tracks.filter(line => line.match(/GROUP-ID="([^"]*)"/)?.[1] === group).map(line => {
            const language = line.match(/LANGUAGE="([a-z]{2,3})/i)?.[1]?.toLowerCase();
            if (language) return TAG_LANGUAGES[language] || language;
            const name = line.match(/NAME="([a-z]{3})/i)?.[1]?.toLowerCase();
            return TAG_LANGUAGES[name] || null;
        });
    }

    /** Names placed on the tracks of their language, or null when the names fit already. */
    function namesForTracks(names, languages) {
        if (names.length !== languages.length || new Set(languages.filter(Boolean)).size < 2) return null;
        const spoken = names.map(nameLanguage);
        const conflicts = spoken.filter((language, index) => language && languages[index] && language !== languages[index]).length;
        // One stray tag proves nothing; a list from another release disagrees in several places.
        if (conflicts < 2) return null;
        const placed = new Array(names.length).fill(null);
        const place = (name, language) => {
            const index = languages.findIndex((tag, at) => tag === language && placed[at] === null);
            if (index >= 0) placed[index] = name;
        };
        names.forEach((name, index) => { if (spoken[index]) place(name, spoken[index]); });
        // A name without a language marker is a voiceover author: Russian in these catalogues.
        names.forEach((name, index) => { if (!spoken[index] && name !== 'delete') place(name, 'ru'); });
        return placed.map((name, index) => name ?? `Дорожка ${index + 1} (${languages[index] || '?'})`);
    }

    function alignAudioNamesWithTracks(facade, options) {
        const source = options?.source;
        const names = source?.audio?.names;
        if (!Array.isArray(names) || names.length < 2 || typeof source.hls !== 'string'
            || typeof window.fetch !== 'function' || typeof facade?.once !== 'function') return;
        let internal = null;
        let believed = null;
        // Venom reads the names when its engine reports the tracks. A list it built
        // before the manifest came is built again, and the track Venom believed it was
        // playing is asked for under its new place.
        const rebuild = () => {
            const engine = internal?.source;
            if (!believed || !engine || typeof engine.transformAudioList !== 'function' || !Array.isArray(engine.audioList)) return;
            const order = engine.audioOrder?.length === names.length ? engine.audioOrder : names.map((_, index) => index);
            const expected = [];
            names.forEach((name, index) => { expected[order[index]] = name; });
            const visible = expected.filter(name => !engine.isAudioBlocked?.(name));
            if (visible.length === engine.audioList.length && visible.every((name, index) => name === engine.audioList[index])) return;
            let playing = null;
            try { playing = believed[engine.originalAudio]; } catch { /* No engine yet. */ }
            engine.transformAudioList(names.map((_, index) => String(index + 1)));
            engine.emit?.(engine.events?.AUDIO_LIST || 'audioList', engine.audioList);
            const wanted = engine.audioList.indexOf(playing);
            if (wanted >= 0) engine.audio = wanted;
        };
        facade.once('timeupdate', function captureInternal() {
            if (this?.source) internal = this;
            rebuild();
        });
        window.fetch(source.hls).then(response => (response.ok ? response.text() : '')).then(master => {
            const fixed = namesForTracks(names, trackLanguages(master));
            if (!fixed) return;
            believed = [...names];
            // Venom keeps this very array: changed in place, its engines and renewals see it.
            names.splice(0, names.length, ...fixed);
            console.info('[ProviderAdGuard] Audio names moved onto their tracks', { from: believed, to: fixed });
            rebuild();
        }).catch(() => { /* Venom keeps the balancer's names. */ });
    }

    // Venom names its quality rungs (720, 480) whatever height the stream has: Collaps'
    // «Стальной алхимик» plays 1280×720 and 720×414 under «720p» and «480p». The real
    // height of each rung goes to `<html data-movie-extension-quality-heights>`, which the
    // extension's quality menu reads; only when the rungs and the stream's heights pair up.
    function venomQualityHeights(rungs, heights) {
        const steps = [...new Set((rungs || []).map(Number).filter(value => value > 0 && value < BEST_QUALITY))]
            .sort((a, b) => b - a);
        if (!steps.length || steps.length !== heights.length || steps.every((step, index) => step === heights[index])) return null;
        return Object.fromEntries(steps.map((step, index) => [String(step), heights[index]]));
    }

    function labelVenomQualities(facade) {
        if (typeof facade?.on !== 'function') return;
        let published = '';
        facade.on('timeupdate', function publishHeights() {
            let map = null;
            try {
                const settings = facade.cp?.settings || this?.cp?.settings;
                map = venomQualityHeights(settings?.qualities, readEngine(this?.source).rungs.map(rung => rung.height));
            } catch { /* The menu keeps Venom's labels. */ }
            const text = map ? JSON.stringify(map) : '';
            if (text === published) return;
            published = text;
            const root = document.documentElement;
            if (text) root.dataset.movieExtensionQualityHeights = text;
            else delete root.dataset.movieExtensionQualityHeights;
        });
    }

    // Cinemar's PlayerJS plays HLS through the page's hls.js and stayed on its lowest rung
    // (240p of 240…1080 for a whole film). It starts at the highest one, a viewer's choice
    // (`movieExtension_qualityHeight`, kept only for a press, never for «Автоматически»)
    // wins, and otherwise it follows the connection (see watchStalls). Its qualities reach the
    // extension's menu through the hidden `[data-player-quality-source]` list.
    function controlPlayerJsQuality() {
        // Called while the guard starts, before the constants further down are set.
        const QUALITY_HEIGHT_KEY = 'movieExtension_qualityHeight';
        const LEVEL_HOLD_MS = 10000;
        if (!/(?:^|\.)cinemar\.cc$/.test(window.location.hostname)) return;
        let active = null;
        const savedHeight = () => {
            try {
                const value = Number.parseInt(window.localStorage.getItem(QUALITY_HEIGHT_KEY), 10);
                return value > 0 ? value : null;
            } catch { return null; }
        };
        const wantedIndex = hls => {
            const list = heightRungs(hls?.levels);
            if (!list.length) return -1;
            const height = savedHeight();
            if (!height) return list[0].index;
            return (list.find(item => item.height <= height) || list.at(-1)).index;
        };
        const state = new WeakMap();
        const stateOf = hls => {
            if (!state.has(hls)) state.set(hls, { holdUntil: 0, auto: false, onLadder: false });
            return state.get(hls);
        };
        const apply = hls => {
            const own = stateOf(hls);
            if (own.auto || own.onLadder) return;
            const index = wantedIndex(hls);
            if (index < 0) return;
            if (hls.autoLevelEnabled || hls.loadLevel !== index) hls.currentLevel = index;
        };

        const render = () => {
            const hls = active;
            let root = document.querySelector('[data-player-quality-source][data-movie-extension-owner="provider-ad-guard"]');
            const list = heightRungs(hls?.levels);
            if (list.length < 2) { root?.remove(); return; }
            if (!root) {
                root = document.createElement('div');
                root.hidden = true;
                root.dataset.playerQualitySource = 'playerjs';
                root.dataset.movieExtensionOwner = 'provider-ad-guard';
                document.documentElement.appendChild(root);
            }
            const own = stateOf(hls);
            const item = (label, isActive, choose) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.dataset.qualityOption = '';
                button.textContent = label;
                if (isActive) button.classList.add('active');
                button.addEventListener('click', choose);
                return button;
            };
            root.replaceChildren(
                item('Автоматически', hls.autoLevelEnabled, () => {
                    own.auto = true;
                    try { window.localStorage.removeItem(QUALITY_HEIGHT_KEY); } catch { /* Not kept. */ }
                    hls.currentLevel = -1;
                    render();
                }),
                ...list.map(({ height, index }) => item(`${height}p`, !hls.autoLevelEnabled && hls.loadLevel === index, () => {
                    own.auto = false;
                    own.onLadder = false;
                    try { window.localStorage.setItem(QUALITY_HEIGHT_KEY, String(height)); } catch { /* Not kept. */ }
                    hls.currentLevel = index;
                    render();
                }))
            );
        };

        const adopt = (hls, library) => {
            if (state.has(hls) && active === hls) return;
            active = hls;
            const own = stateOf(hls);
            const events = library?.Events || {};
            const on = (name, fallback, handler) => { try { hls.on(events[name] || fallback, handler); } catch { /* Old hls.js. */ } };
            on('MANIFEST_PARSED', 'hlsManifestParsed', () => {
                own.holdUntil = Date.now() + LEVEL_HOLD_MS;
                apply(hls);
                // PlayerJS sets its own level from the same event, after this listener.
                setTimeout(() => { apply(hls); render(); }, 0);
                render();
            });
            // In the first seconds PlayerJS may still put its default level back.
            on('LEVEL_SWITCHING', 'hlsLevelSwitching', () => {
                if (Date.now() < own.holdUntil) setTimeout(() => apply(hls), 0);
            });
            on('LEVEL_SWITCHED', 'hlsLevelSwitched', render);
            on('DESTROYING', 'hlsDestroying', () => { if (active === hls) { active = null; render(); } });
        };

        const hook = library => {
            const prototype = library?.prototype;
            if (typeof prototype?.attachMedia !== 'function' || prototype._movieExtensionQuality) return library;
            try {
                const attachMedia = prototype.attachMedia;
                prototype.attachMedia = function(media) {
                    const result = attachMedia.call(this, media);
                    try { adopt(this, library); } catch { /* PlayerJS keeps its level. */ }
                    return result;
                };
                Object.defineProperty(prototype, '_movieExtensionQuality', { value: true });
            } catch { /* A read-only library keeps its behaviour. */ }
            return library;
        };
        // provider-preview-bridge may already own the accessor; this one sits on top of it.
        const descriptor = Object.getOwnPropertyDescriptor(window, 'Hls');
        if (descriptor?.set && descriptor.configurable) {
            Object.defineProperty(window, 'Hls', {
                configurable: true, enumerable: true,
                get: descriptor.get,
                set(value) { descriptor.set.call(window, value); hook(descriptor.get.call(window)); }
            });
            hook(descriptor.get?.call(window));
        } else if (!descriptor || (descriptor.configurable && 'value' in descriptor)) {
            let library = hook(window.Hls);
            Object.defineProperty(window, 'Hls', {
                configurable: true, enumerable: true,
                get() { return library; }, set(value) { library = hook(value); }
            });
        } else hook(window.Hls);

        watchStalls(document, video => Boolean(active?.media) && video === active.media, qualityLadder(() => {
            const hls = active;
            if (!hls || savedHeight() || stateOf(hls).auto || hls.autoLevelEnabled) return null;
            const rungs = heightRungs(hls.levels);
            return {
                playing: rungs.find(rung => rung.index === hls.loadLevel)?.height,
                rungs,
                speed: hls.bandwidthEstimate,
                play: (height, isBetter) => {
                    const { index } = rungs.find(rung => rung.height === height);
                    stateOf(hls).onLadder = true;
                    // Up with the next fragments: what is loaded already plays on without a stop.
                    if (isBetter) hls.loadLevel = index;
                    else hls.currentLevel = index;
                    render();
                }
            };
        }));
    }

    // Allplay's page parses its player's settings in an inline script, and the player starts
    // adverts only while `ads.enabled` is set there. Under our player they are hidden and
    // muted, yet Allplay pauses the film while they run.
    function switchOffAllplayAdverts() {
        const parse = JSON.parse;
        const guarded = function (...args) {
            const value = parse.apply(this, args);
            if (typeof value?.ads?.enabled !== 'boolean') return value;
            value.ads.enabled = false;
            if (JSON.parse === guarded) JSON.parse = parse;
            return value;
        };
        JSON.parse = guarded;
    }

    function installVenomFactoryGuard() {
        let library;
        Object.defineProperty(window, 'VenomPlayer', {
            configurable: true,
            enumerable: true,
            get() { return library; },
            set(value) {
                if (!value || typeof value.make !== 'function') {
                    library = value;
                    return;
                }
                // The UMD bundle assigns this global before the page calls
                // make(). Its module exports may be read-only; do not mutate them.
                library = Object.create(value);
                Object.defineProperty(library, 'make', {
                    value(options, ...args) {
                        const prepared = options && typeof options === 'object'
                            ? { ...options, ads: null, stats: null, quality: BEST_QUALITY } : options;
                        const player = value.make.call(value, prepared, ...args);
                        try { switchEngineBySeeking(player, prepared); }
                        catch { /* Venom keeps the engine it chose. */ }
                        try { keepPlaybackSmooth(player, prepared); }
                        catch { /* The chosen quality stays. */ }
                        try { alignAudioNamesWithTracks(player, prepared); }
                        catch { /* Venom keeps the balancer's names. */ }
                        try { labelVenomQualities(player); }
                        catch { /* The menu keeps Venom's labels. */ }
                        try { window.MovieExtensionPreviewBridge?.trackVenom(player, prepared); }
                        catch { /* Preview discovery must not interrupt provider playback. */ }
                        return player;
                    }
                });
            }
        });
    }

    function installVenomAdConfigGuard() {
        let adsConfigValue;

        try {
            Object.defineProperty(window, 'adsConfig', {
                configurable: true,
                enumerable: true,
                get() {
                    return adsConfigValue;
                },
                set(value) {
                    // A null value makes player-venom take its explicit
                    // no-ads path (`!options.ads`) even if its own query
                    // detection is bypassed by an embedding boundary.
                    adsConfigValue = value && typeof value === 'object' ? null : value;
                }
            });
        } catch (error) {
            console.debug('[ProviderAdGuard] Could not guard adsConfig:', error);
        }

    }
})();
