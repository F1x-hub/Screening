/**
 * «Пропустить заставку» and «Следующая серия» over the player, from the segments the page
 * found for the episode playing (SkipSegmentsService).
 *
 * `decide()` is the whole policy and has no DOM: what to offer at a moment of the episode.
 * `create()` draws one button for it inside the player container. Each segment is offered
 * once: a skip, a dismissal or a seek back past it is remembered until the episode changes.
 * Preferences live in chrome.storage.local under PREFS_KEY and follow every player at once.
 */
(function (global) {
    'use strict';

    const PREFS_KEY = 'movieExtensionSkipPrefsV1';
    const DEFAULT_PREFS = Object.freeze({ intro: 'button', credits: 'countdown' });
    const INTRO_MODES = ['button', 'auto', 'off'];
    const CREDITS_MODES = ['countdown', 'button', 'off'];
    const PRE_SHOW_SECONDS = 3;
    const COUNTDOWN_SECONDS = 8;
    // Without known credits the last stretch of a long episode still offers the next one.
    const FALLBACK_MIN_DURATION = 600;
    const FALLBACK_MAX_SECONDS = 120;
    const FALLBACK_SHARE = 0.08;
    // Credits that end this close to the end of the file are the end of the episode.
    const CREDITS_TAIL_SECONDS = 45;

    function normalizePrefs(value) {
        return {
            intro: INTRO_MODES.includes(value?.intro) ? value.intro : DEFAULT_PREFS.intro,
            credits: CREDITS_MODES.includes(value?.credits) ? value.credits : DEFAULT_PREFS.credits
        };
    }

    /**
     * @returns {{kind: 'intro'|'recap'|'credits-next'|'credits-skip'|'near-end-next', target: number|null}|null}
     */
    function decide({ time, duration, segments, hasNext, prefs = DEFAULT_PREFS, dismissed = new Set() }) {
        const t = Number(time);
        if (!Number.isFinite(t)) return null;
        const total = Number(duration) > 0 ? Number(duration) : 0;
        if (prefs.intro !== 'off') {
            for (const kind of ['recap', 'intro']) {
                const part = segments?.[kind];
                if (!part || dismissed.has(kind)) continue;
                if (t >= part.start - PRE_SHOW_SECONDS && t < part.end - 1) return { kind, target: part.end };
            }
        }
        if (prefs.credits === 'off') return null;
        const credits = segments?.credits;
        if (credits && !dismissed.has('credits')) {
            const end = total ? Math.min(credits.end, total) : credits.end;
            if (t >= credits.start && t < end - 1) {
                if (hasNext && (!total || end >= total - CREDITS_TAIL_SECONDS)) return { kind: 'credits-next', target: null };
                if (total && end < total - 5) return { kind: 'credits-skip', target: end };
            }
            return null;
        }
        if (!credits && hasNext && total >= FALLBACK_MIN_DURATION && !dismissed.has('near-end')) {
            const from = total - Math.min(FALLBACK_MAX_SECONDS, total * FALLBACK_SHARE);
            if (t >= from && t < total - 1) return { kind: 'near-end-next', target: null };
        }
        return null;
    }

    const STYLE_ID = 'movie-extension-skip-controls-style';
    const STYLE = `
        .player-skip {
            position: absolute; right: 24px; bottom: 84px; z-index: 60;
            display: flex; align-items: stretch; gap: 4px;
            pointer-events: auto; font: 600 15px/1.2 system-ui, sans-serif;
            animation: playerSkipIn 200ms cubic-bezier(0.16, 1, 0.3, 1);
        }
        .player-skip[hidden] { display: none !important; }
        .player-skip__action, .player-skip__close {
            position: relative; overflow: hidden; display: inline-flex; align-items: center; gap: 8px;
            border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 10px;
            background: rgba(15, 15, 18, 0.86); color: #fff;
            backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
            font: inherit; cursor: var(--cursor-pointer, pointer);
            transition: background-color 160ms ease, border-color 160ms ease;
        }
        .player-skip__action { padding: 11px 18px; }
        .player-skip__close { padding: 0 12px; font-size: 18px; line-height: 1; }
        .player-skip__action:hover, .player-skip__close:hover { background: rgba(40, 40, 46, 0.92); border-color: rgba(255, 255, 255, 0.3); }
        .player-skip__action:focus-visible, .player-skip__close:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        .player-skip__action svg { width: 18px; height: 18px; flex: none; }
        .player-skip__label { position: relative; }
        .player-skip__progress {
            position: absolute; inset: 0; transform-origin: left center; transform: scaleX(var(--player-skip-progress, 0));
            background: rgba(255, 255, 255, 0.18); pointer-events: none;
        }
        @keyframes playerSkipIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
        @media (max-width: 640px) { .player-skip { right: 12px; bottom: 72px; font-size: 13px; } }
        @media (prefers-reduced-motion: reduce) { .player-skip { animation: none; } }
    `;
    const SKIP_ICON = '<svg data-icon="SKIP" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M3 4.3C3 3.3 3.9 2.7 4.7 3.3L12.2 8.9C13 9.5 13 10.5 12.2 11.1L4.7 16.7C3.9 17.3 3 16.7 3 15.7ZM14.8 3H15.2A0.8 0.8 0 0 1 16 3.8V16.2A0.8 0.8 0 0 1 15.2 17H14.8A0.8 0.8 0 0 1 14 16.2V3.8A0.8 0.8 0 0 1 14.8 3Z"/></svg>';

    function readStorage() {
        return new Promise(resolve => {
            try {
                global.chrome.storage.local.get(PREFS_KEY, stored => resolve(global.chrome.runtime?.lastError ? null : stored?.[PREFS_KEY]));
            } catch { resolve(null); }
        });
    }

    /**
     * @param {object} options
     * @param {HTMLElement} options.container player container the button sits in
     * @param {() => HTMLVideoElement|null} options.getVideo
     * @param {() => boolean} options.hasNext whether a next episode can be opened now
     * @param {() => void} options.goNext opens the next episode the way the player's own arrow does
     * @param {() => boolean} [options.isBlocked] true in a broadcast or a watch room: nothing automatic
     * @param {(key: string, fallback: string) => string} [options.t]
     */
    function create({ container, getVideo, hasNext, goNext, isBlocked = () => false, t = (_key, fallback) => fallback }) {
        const doc = container.ownerDocument;
        if (!doc.getElementById(STYLE_ID)) {
            const style = doc.createElement('style');
            style.id = STYLE_ID;
            style.textContent = STYLE;
            (doc.head || doc.documentElement).appendChild(style);
        }
        const root = doc.createElement('div');
        root.className = 'player-skip';
        root.hidden = true;
        const action = doc.createElement('button');
        action.type = 'button';
        action.className = 'player-skip__action';
        action.innerHTML = `<span class="player-skip__progress" aria-hidden="true"></span>${SKIP_ICON}<span class="player-skip__label"></span>`;
        const close = doc.createElement('button');
        close.type = 'button';
        close.className = 'player-skip__close';
        close.textContent = '×';
        close.setAttribute('aria-label', t('skip_dismiss', 'Скрыть'));
        root.append(action, close);
        container.appendChild(root);

        let segments = null;
        let anime = false;
        let episodic = false;
        let prefs = { ...DEFAULT_PREFS };
        let dismissed = new Set();
        let autoSkipped = new Set();
        let current = null;
        let countdown = null;
        let disposed = false;

        readStorage().then(value => { prefs = normalizePrefs(value); refresh(); });
        const onStorage = (changes, area) => {
            if (area !== 'local' || !changes[PREFS_KEY]) return;
            prefs = normalizePrefs(changes[PREFS_KEY].newValue);
            refresh();
        };
        try { global.chrome?.storage?.onChanged?.addListener(onStorage); } catch { /* No extension storage here. */ }

        const labelFor = kind => {
            if (kind === 'intro') return anime ? t('skip_opening', 'Пропустить опенинг') : t('skip_intro', 'Пропустить заставку');
            if (kind === 'recap') return t('skip_recap', 'Пропустить пересказ');
            if (kind === 'credits-skip') return anime ? t('skip_ending', 'Пропустить эндинг') : t('skip_credits', 'Пропустить титры');
            return t('next_episode', 'Следующая серия');
        };
        const segmentKey = kind => (kind === 'near-end-next' ? 'near-end' : kind.startsWith('credits') ? 'credits' : kind);

        const stopCountdown = () => {
            if (countdown) global.clearInterval(countdown.timer);
            countdown = null;
            action.style.setProperty('--player-skip-progress', '0');
        };

        const startCountdown = () => {
            if (countdown || prefs.credits !== 'countdown' || isBlocked()) return;
            const video = getVideo();
            if (!video || video.paused) return;
            countdown = { elapsed: 0, last: Date.now(), timer: 0 };
            countdown.timer = global.setInterval(() => {
                const playing = getVideo();
                if (!countdown) return;
                const now = Date.now();
                // A paused or hidden player does not count down.
                if (playing && !playing.paused && !doc.hidden) countdown.elapsed += now - countdown.last;
                countdown.last = now;
                const share = Math.min(1, countdown.elapsed / (COUNTDOWN_SECONDS * 1000));
                action.style.setProperty('--player-skip-progress', String(share));
                if (share >= 1) {
                    stopCountdown();
                    perform();
                }
            }, 200);
        };

        const hide = () => {
            stopCountdown();
            current = null;
            root.hidden = true;
        };

        function perform() {
            const chosen = current;
            if (!chosen) return;
            const key = segmentKey(chosen.kind);
            dismissed.add(key);
            hide();
            if (chosen.target !== null) {
                const video = getVideo();
                if (video && Number.isFinite(chosen.target)) {
                    video.currentTime = chosen.target;
                    video.focus?.({ preventScroll: true });
                }
                return;
            }
            if (hasNext()) goNext();
        }

        function render(next) {
            if (!next) { hide(); return; }
            const changed = !current || current.kind !== next.kind;
            current = next;
            if (changed) {
                stopCountdown();
                action.querySelector('.player-skip__label').textContent = labelFor(next.kind);
                action.setAttribute('aria-label', labelFor(next.kind));
            }
            root.hidden = false;
            close.hidden = next.kind !== 'credits-next' && next.kind !== 'near-end-next';
            if (next.kind === 'credits-next') startCountdown();
            else stopCountdown();
        }

        function update(time) {
            if (disposed) return;
            const video = getVideo();
            if (!episodic || !video) { hide(); return; }
            const duration = video?.duration;
            const next = decide({ time: time ?? video?.currentTime, duration, segments, hasNext: hasNext(), prefs, dismissed });
            if (next && (next.kind === 'intro' || next.kind === 'recap') && prefs.intro === 'auto' && !isBlocked()
                && !autoSkipped.has(next.kind) && video && Number(time ?? video.currentTime) >= segments[next.kind].start) {
                // One seek per segment: Venom changes its engine after three quick seeks.
                autoSkipped.add(next.kind);
                dismissed.add(next.kind);
                video.currentTime = next.target;
                hide();
                return;
            }
            render(next);
        }

        function refresh() {
            const video = getVideo();
            update(video ? video.currentTime : null);
        }

        action.addEventListener('click', event => { event.stopPropagation(); perform(); });
        close.addEventListener('click', event => {
            event.stopPropagation();
            if (current) dismissed.add(segmentKey(current.kind));
            hide();
        });
        ['pointerdown', 'mousedown', 'dblclick'].forEach(kind => root.addEventListener(kind, event => event.stopPropagation()));

        return {
            /** Segments of the episode now playing (`null`: none known). Only an episode of a series offers anything. */
            setSegments(next, { isAnime = false, isEpisodic = true } = {}) {
                segments = next || null;
                anime = Boolean(isAnime);
                episodic = Boolean(isEpisodic);
                dismissed = new Set();
                autoSkipped = new Set();
                hide();
                refresh();
            },
            /** The episode changed: forget what was offered for the previous one. */
            reset() {
                segments = null;
                dismissed = new Set();
                autoSkipped = new Set();
                hide();
            },
            /** A seek back before a segment offers it again. */
            seeked(time) {
                for (const kind of ['intro', 'recap', 'credits']) {
                    const part = segments?.[kind];
                    if (part && time < part.start - PRE_SHOW_SECONDS) dismissed.delete(kind);
                }
                if (segments && !segments.credits) {
                    const duration = getVideo()?.duration;
                    if (duration > 0 && time < duration - FALLBACK_MAX_SECONDS) dismissed.delete('near-end');
                }
                update(time);
            },
            update,
            hasSegments: () => Boolean(segments),
            isEpisodic: () => episodic,
            getPrefs: () => ({ ...prefs }),
            setPrefs(next) { prefs = normalizePrefs(next); refresh(); },
            dispose() {
                disposed = true;
                hide();
                root.remove();
                try { global.chrome?.storage?.onChanged?.removeListener(onStorage); } catch { /* Already gone. */ }
            }
        };
    }

    function savePrefs(next) {
        const value = normalizePrefs(next);
        try { global.chrome.storage.local.set({ [PREFS_KEY]: value }); } catch { /* Not saved outside the extension. */ }
        return value;
    }

    const api = Object.freeze({ decide, create, normalizePrefs, savePrefs, readPrefs: async () => normalizePrefs(await readStorage()),
        PREFS_KEY, DEFAULT_PREFS, INTRO_MODES, CREDITS_MODES, COUNTDOWN_SECONDS });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.PlayerSkipControls = api;
})(typeof window !== 'undefined' ? window : globalThis);
