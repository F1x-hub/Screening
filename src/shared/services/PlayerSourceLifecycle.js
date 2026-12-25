/**
 * Shared loading/ready/error/unavailable lifecycle for every player source.
 */
(function(global) {
    'use strict';

    const STATES = Object.freeze({
        LOADING: 'loading',
        READY: 'ready',
        ERROR: 'error',
        UNAVAILABLE: 'unavailable',
        CANCELLED: 'cancelled'
    });
    const DEFAULT_TIMEOUT_MS = 5000;
    // From a frame's load to the greeting of the extension's scripts, which run before that event.
    const FRAME_GREETING_MS = 1000;
    // Dispatched on the <video> by HlsPlaybackFactory.
    const HLS_FATAL_EVENT = 'extension-hls-fatal';
    const HLS_RETRY_EVENT = 'extension-hls-retry';
    const text = (key, fallback) => global.PlayerLocale?.t(key, {}, fallback) || fallback;
    function localize(container) {
        for (const node of container?.querySelectorAll?.('[data-player-locale-key]') || []) {
            node.textContent = text(node.dataset.playerLocaleKey, node.dataset.playerLocaleFallback);
        }
    }

    function ensureStyles(doc) {
        if (!doc?.head || doc.getElementById?.('player-source-lifecycle-styles')) return;
        const style = doc.createElement('style');
        style.id = 'player-source-lifecycle-styles';
        style.textContent = `
            .player-source-lifecycle-host { position: relative; }
            .player-source-lifecycle {
                position: absolute; inset: 0; z-index: 30; display: grid; place-items: center;
                padding: 24px; text-align: center; color: #f7f7f7;
                background: rgba(8, 10, 15, .92); font: 500 14px/1.45 system-ui, sans-serif;
            }
            .player-source-lifecycle[hidden] { display: none; }
            .player-source-lifecycle__content { display: grid; justify-items: center; gap: 12px; max-width: 360px; }
            .player-source-lifecycle__indicator {
                width: 28px; height: 28px; border: 3px solid rgba(255,255,255,.24);
                border-top-color: #fff; border-radius: 50%; animation: player-source-spin .8s linear infinite;
            }
            .player-source-lifecycle__actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
            .player-source-lifecycle__action {
                border: 1px solid rgba(255,255,255,.28); border-radius: 8px; padding: 8px 13px;
                color: inherit; background: rgba(255,255,255,.1); cursor: var(--cursor-pointer, pointer);
            }
            .player-source-lifecycle__action:hover { background: rgba(255,255,255,.18); }
            @keyframes player-source-spin { to { transform: rotate(360deg); } }
            @media (prefers-reduced-motion: reduce) { .player-source-lifecycle__indicator { animation: none; } }
        `;
        doc.head.appendChild(style);
    }

    function setState(container, state, options = {}) {
        if (!container || state === STATES.CANCELLED) return null;
        const doc = container.ownerDocument || global.document;
        ensureStyles(doc);
        container.querySelector?.('[data-player-bootstrap-loader]')?.remove();
        container.classList?.add('player-source-lifecycle-host');
        if (container.dataset) container.dataset.sourceState = state;

        let overlay = container.querySelector?.('.player-source-lifecycle');
        if (state === STATES.READY) {
            overlay?.remove();
            return null;
        }

        if (!overlay) {
            overlay = doc?.createElement?.('div');
            if (!overlay) return null;
            overlay.className = 'player-source-lifecycle';
            container.appendChild(overlay);
        }

        const isLoading = state === STATES.LOADING;
        // `busy`: the page is already moving on by itself (an automatic switch to the
        // next source), so the viewer gets a spinner and no buttons to press.
        const showIndicator = isLoading || options.busy === true;
        const defaultMessage = isLoading
            ? 'Загрузка источника…'
            : state === STATES.UNAVAILABLE
                ? 'Источник недоступен или не ответил вовремя.'
                : 'Не удалось загрузить источник.';
        overlay.setAttribute('role', showIndicator ? 'status' : 'alert');
        overlay.setAttribute('aria-live', 'polite');
        overlay.innerHTML = `
            <div class="player-source-lifecycle__content">
                ${showIndicator ? '<div class="player-source-lifecycle__indicator" aria-hidden="true"></div>' : ''}
                <div class="player-source-lifecycle__message"></div>
                <div class="player-source-lifecycle__actions"></div>
            </div>
        `;
        const message = overlay.querySelector('.player-source-lifecycle__message');
        if (message) message.textContent = options.message || defaultMessage;
        if (message && !options.message) {
            message.dataset.playerLocaleKey = isLoading ? 'loading_source' : state === STATES.UNAVAILABLE ? 'source_unavailable' : 'source_failed';
            message.dataset.playerLocaleFallback = defaultMessage;
        }
        const actions = overlay.querySelector('.player-source-lifecycle__actions');

        const addAction = (label, handler, action, localized = true) => {
            if (!actions || typeof handler !== 'function') return;
            const button = doc.createElement('button');
            button.type = 'button';
            button.className = 'player-source-lifecycle__action';
            button.dataset.action = action;
            if (localized) {
                button.dataset.playerLocaleKey = { retry: 'retry', research: 'research', 'try-other': 'try_other_source' }[action];
                button.dataset.playerLocaleFallback = label;
            }
            button.textContent = label;
            button.addEventListener('click', handler);
            actions.appendChild(button);
        };

        if (!showIndicator) {
            // Named choices first (another source, the torrent): their labels are
            // already in the viewer's language.
            for (const extra of Array.isArray(options.actions) ? options.actions : []) {
                if (extra?.label) addAction(String(extra.label), extra.onClick, String(extra.action || 'choose'), false);
            }
            addAction('Повторить', options.onRetry, 'retry');
            addAction('Искать источники заново', options.onResearch, 'research');
            addAction('Попробовать другой источник', options.onTryOther, 'try-other');
        }
        localize(container);
        return overlay;
    }

    /**
     * @param {boolean} [options.greets] The extension's scripts run in a frame at this address. Chrome's
     *   own error page fires «load» too, but never greets: here the first message means «ready», and a
     *   load without one that the site did not open (`provider-unreachable`).
     */
    function watchIframe(iframe, options = {}) {
        let open = true;
        // After a timeout the frame is still watched: a slow site that loads after all
        // is ready, so the page drops «unavailable» and no grace fallback replaces it.
        let late = false;
        let timer = null;
        const isCurrent = options.isRequestCurrent || (() => true);
        const view = options.greets ? iframe?.ownerDocument?.defaultView : null;

        const stop = () => {
            open = false;
            clearTimeout(timer);
            iframe?.removeEventListener?.('load', onLoad);
            iframe?.removeEventListener?.('error', onError);
            view?.removeEventListener('message', onMessage);
        };
        const settle = (state, reason) => {
            if (!open) return;
            late = reason === 'timeout';
            if (!late) stop();
            if (isCurrent()) options.onState?.(state, { reason });
        };
        const wait = (ms, reason) => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                // Chrome holds back the frames of a hidden page.
                if (iframe?.ownerDocument?.hidden) wait(ms, reason);
                else settle(STATES.UNAVAILABLE, reason);
            }, ms);
        };
        const arrive = () => settle(STATES.READY, late ? 'late-load' : 'load');
        const onLoad = () => {
            if (view) wait(FRAME_GREETING_MS, 'provider-unreachable');
            else arrive();
        };
        const onError = () => {
            if (late) stop();
            else settle(STATES.ERROR, 'error');
        };
        const onMessage = event => {
            if (!iframe.isConnected) stop();
            else if (event.source === iframe.contentWindow && /^PLAYER_/.test(String(event.data?.type || ''))) arrive();
        };

        iframe?.addEventListener?.('load', onLoad);
        iframe?.addEventListener?.('error', onError);
        view?.addEventListener('message', onMessage);
        if (isCurrent()) options.onState?.(STATES.LOADING, { reason: 'start' });
        wait(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 'timeout');

        return { cancel: stop };
    }

    function watchVideo(video, options = {}) {
        let active = true;
        // After a timeout the video is still watched: a slow stream that brings its
        // first data later is ready, so the page drops «unavailable» and the grace
        // fallback does not replace a video that plays.
        let late = false;
        let timer = null;
        const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        const isCurrent = options.isRequestCurrent || (() => true);
        const cleanup = () => {
            video?.removeEventListener?.('loadeddata', onReady);
            video?.removeEventListener?.('canplay', onReady);
            video?.removeEventListener?.('error', onError);
            video?.removeEventListener?.(HLS_FATAL_EVENT, onHlsFatal);
            video?.removeEventListener?.(HLS_RETRY_EVENT, onHlsRetry);
        };
        const armTimeout = (ms) => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                // Chrome loads no media for a hidden page that has played nothing yet, which
                // says nothing about the source. It gets its time once the page can be seen.
                if (video?.ownerDocument?.hidden) { armTimeout(ms); return; }
                finish(STATES.UNAVAILABLE, { reason: 'timeout' });
            }, ms);
        };
        const finish = (state, detail) => {
            if (!active) return;
            active = false;
            if (timer) clearTimeout(timer);
            late = state === STATES.UNAVAILABLE && detail?.reason === 'timeout';
            if (!late) cleanup();
            if (isCurrent()) options.onState?.(state, detail);
        };
        // A failure after the timeout changes nothing: the source is already unavailable.
        const stopLate = () => {
            if (!late) return false;
            late = false;
            cleanup();
            return true;
        };
        const onReady = () => {
            if (stopLate()) {
                if (isCurrent()) options.onState?.(STATES.READY, { reason: 'late-ready' });
                return;
            }
            finish(STATES.READY, { reason: 'ready' });
        };
        const onError = () => {
            if (stopLate()) return;
            finish(STATES.ERROR, { reason: 'media-error', error: video?.error || null });
        };
        // hls.js failures never set video.error; the factory reports them.
        const onHlsFatal = (event) => {
            if (stopLate()) return;
            finish(STATES.ERROR, { reason: 'hls-fatal', detail: event?.detail || null });
        };
        // A scheduled stream retry is progress, not a stalled source.
        const onHlsRetry = (event) => {
            if (!active) return;
            armTimeout(timeoutMs + (Number(event?.detail?.delayMs) || 0));
        };

        video?.addEventListener?.('loadeddata', onReady);
        video?.addEventListener?.('canplay', onReady);
        video?.addEventListener?.('error', onError);
        video?.addEventListener?.(HLS_FATAL_EVENT, onHlsFatal);
        video?.addEventListener?.(HLS_RETRY_EVENT, onHlsRetry);
        if (isCurrent()) options.onState?.(STATES.LOADING, { reason: 'start' });
        if (video?.error) {
            onError();
        } else if (video?.readyState >= 2) {
            onReady();
        } else {
            armTimeout(timeoutMs);
        }

        return {
            cancel() {
                if (stopLate()) return;
                if (!active) return;
                active = false;
                if (timer) clearTimeout(timer);
                cleanup();
            }
        };
    }

    global.PlayerSourceLifecycle = {
        STATES,
        DEFAULT_TIMEOUT_MS,
        setState,
        localize,
        watchIframe,
        watchVideo
    };
})(typeof window !== 'undefined' ? window : globalThis);
