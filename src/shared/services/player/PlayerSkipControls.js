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
    // Film rating prompt fallback when no credits segment is known: last 6% capped at 5 min.
    const FILM_RATING_FALLBACK_MAX_SECONDS = 300;
    const FILM_RATING_FALLBACK_SHARE = 0.06;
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

    /**
     * Whether the player should offer the in-player rating card at this playback moment.
     * Fires on known closing credits, live-detected film credits, near-end fallback when
     * no credits boundary is known, or natural playback end.
     * @returns {{active: boolean, reason: 'credits'|'credits-detected'|'near-end'|'ended'|null}}
     */
    function shouldOfferRating({ time, duration, segments = null, isFilm = false, creditsSeen = false, ended = false, dismissed = false } = {}) {
        if (dismissed) return { active: false, reason: null };
        const total = Number(duration) > 0 ? Number(duration) : 0;
        if (ended && (!total || total > 60)) return { active: true, reason: 'ended' };
        const t = Number(time);
        if (!Number.isFinite(t) || t < 0) return { active: false, reason: null };
        const credits = segments?.credits;
        if (credits && Number.isFinite(credits.start) && t >= credits.start) {
            return { active: true, reason: 'credits' };
        }
        if (isFilm && creditsSeen) {
            return { active: true, reason: 'credits-detected' };
        }
        if (!credits && total >= FALLBACK_MIN_DURATION) {
            const from = isFilm
                ? total - Math.min(FILM_RATING_FALLBACK_MAX_SECONDS, total * FILM_RATING_FALLBACK_SHARE)
                : total - Math.min(FALLBACK_MAX_SECONDS, total * FALLBACK_SHARE);
            if (t >= from) return { active: true, reason: 'near-end' };
        }
        return { active: false, reason: null };
    }

    // Credits over the film's last shot («Молчание ягнят»: a street, «Олдбой»: mountains) are
    // white letters on a picture. A letter's upright stroke is a light, grey pixel with darker
    // pixels two to each side; at 128×72 such credits gave 0.55–6% of the frame on 6–47 rows
    // (sparser between two blocks of text), the last minutes of both films before them at most
    // 0.44% on 2 rows. Stairs, windows and night streets mid-film reach credit levels too, so
    // only the film's tail is ever searched.
    const CREDITS_TEXT_MIN_WIDTH = 96;
    const CREDITS_TEXT_SHARE = 0.0055;
    const CREDITS_TEXT_ROWS = 6;

    function hasCreditsText(lum, chromaOf, width) {
        const height = Math.floor(lum.length / width);
        let strokes = 0;
        let rows = 0;
        for (let y = 1; y < height - 1; y += 1) {
            let inRow = 0;
            for (let x = 2; x < width - 2; x += 1) {
                const p = y * width + x;
                const value = lum[p];
                if (value < 140 || chromaOf[p] > 60) continue;
                if (value - Math.max(lum[p - 2], lum[p + 2]) >= 40) inRow += 1;
            }
            strokes += inRow;
            if (inRow >= 3) rows += 1;
        }
        return strokes / lum.length >= CREDITS_TEXT_SHARE && rows >= CREDITS_TEXT_ROWS;
    }

    /**
     * Does a small frame (RGBA pixels, 64×36 or 128×72) look like closing credits? Almost no
     * colour, a dark background for most of the frame and a little light text, or one tone all
     * over (a black or plain card); from 96 pixels wide also white text over a picture.
     * The player needs CREDITS_STREAK such seconds in a row.
     */
    function looksLikeCredits(data, width = 64) {
        const count = Math.floor((data?.length || 0) / 4);
        if (count < 16) return false;
        if (width >= CREDITS_TEXT_MIN_WIDTH && count % width === 0) {
            const lumOf = new Float32Array(count);
            const chromaOf = new Uint8Array(count);
            for (let i = 0, p = 0; p < count; i += 4, p += 1) {
                lumOf[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
                chromaOf[p] = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
            }
            if (hasCreditsText(lumOf, chromaOf, width)) return true;
        }
        const lum = new Float32Array(count);
        let chroma = 0;
        for (let i = 0, p = 0; p < count; i += 4, p += 1) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            lum[p] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            chroma += Math.max(r, g, b) - Math.min(r, g, b);
        }
        const median = Float32Array.from(lum).sort()[Math.floor(count / 2)];
        let near = 0;
        let bright = 0;
        // Colour of the background alone (pixels at the median's level), not of the text.
        let backgroundChroma = 0;
        for (let p = 0, i = 0; p < count; p += 1, i += 4) {
            const value = lum[p];
            if (Math.abs(value - median) <= 18) {
                near += 1;
                backgroundChroma += Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
            } else if (value > median + 60) bright += 1;
        }
        backgroundChroma = near ? backgroundChroma / near : 0;
        near /= count;
        bright /= count;
        if (bright > 0.30) return false;
        // Measured on «Интерстеллар» & «Мстители: Финал»: black end cards and rolling text
        // have chroma 0–1 (dense multi-column credits drop `near` to ~0.78 while keeping
        // median=0 and chroma~0), whereas dark film scenes carry color (`chroma >= 9`) or
        // break the monochrome floor within seconds.
        // Coloured text on black («Подержанные автомобили», 1980: red-orange names) puts all
        // its colour in the letters: average chroma 14–25, but the black around them has
        // 0.6–4.4 at a median of 0–0.7, where every film scene of that film measured 15–40.
        const avgChroma = chroma / count;
        if (avgChroma >= 10) return median < 8 && near >= 0.68 && backgroundChroma < 6;
        // Below that, a dark film scene keeps a colour of its own: the basement of «Молчание
        // ягнят» measured 4–9 at a median of 1–20 (near 0.8–0.99), a night room of «Олдбой»
        // 3.3–8, while credits on a black or grey card stay at 0–1. Such a frame is no card.
        if (avgChroma >= 3) return false;
        return (median < 16 && near >= 0.68) || (median < 40 && near >= 0.85 && bright <= 0.25) || near >= 0.95;
    }

    const STYLE_ID = 'movie-extension-skip-controls-style';
    // «Тишина»: the one button that changes with the chapter. It stands in the controls row,
    // just left of the row's right-hand buttons (the cleaner sets --player-skip-right), and
    // stays there when the rest of the controls fade out, so an opening can be skipped without
    // moving the mouse. Over the shade it is a light plate; over the bare picture a dark one.
    const STYLE = `
        .player-skip {
            position: absolute; right: var(--player-skip-right, 14px); bottom: 10px; z-index: 2147483630;
            display: flex; align-items: stretch; gap: 4px; height: 36px; box-sizing: border-box !important;
            pointer-events: auto; font: 600 13px/1.2 Inter, system-ui, "Segoe UI", sans-serif;
            animation: playerSkipIn 200ms cubic-bezier(0.16, 1, 0.3, 1);
        }
        .player-skip[hidden], .player-skip__close[hidden] { display: none !important; }
        .player-skip__action, .player-skip__close {
            position: relative; overflow: hidden; display: inline-flex; align-items: center; gap: 6px;
            margin: 0; border: 0; border-radius: 8px; box-sizing: border-box !important;
            background: rgba(18, 18, 21, 0.72); color: #f4f4f5;
            backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
            font: inherit; cursor: var(--cursor-pointer, pointer);
            transition: background-color 120ms cubic-bezier(.2, .8, .2, 1), transform 80ms ease;
        }
        .controls-visible > .player-skip .player-skip__action, .controls-visible > .player-skip .player-skip__close {
            background: rgba(255, 255, 255, 0.12); backdrop-filter: none; -webkit-backdrop-filter: none;
        }
        .player-skip__action { padding: 0 12px; }
        .player-skip__close { padding: 0 10px; font-size: 18px; line-height: 1; }
        .player-skip__action:hover, .player-skip__close:hover,
        .controls-visible > .player-skip .player-skip__action:hover,
        .controls-visible > .player-skip .player-skip__close:hover { background: rgba(255, 255, 255, 0.2); }
        .player-skip__action:active, .player-skip__close:active { transform: scale(.96); }
        .player-skip__action:focus-visible, .player-skip__close:focus-visible { outline: 2px solid #f4f4f5; outline-offset: 2px; }
        .player-skip__action svg { width: 20px; height: 20px; flex: none; order: 2; }
        .player-skip__label { position: relative; white-space: nowrap; }
        .player-skip__progress {
            position: absolute; inset: 0; transform-origin: left center; transform: scaleX(var(--player-skip-progress, 0));
            background: rgba(255, 255, 255, 0.18); pointer-events: none;
        }
        @keyframes playerSkipIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
        /* A narrow player has no room in the row: the button waits above the bar. */
        @media (max-width: 600px) {
            .player-skip { right: 8px; bottom: 8px; height: 32px; font-size: 12px; }
            .controls-visible > .player-skip { bottom: 58px; }
        }
        @media (prefers-reduced-motion: reduce) { .player-skip { animation: none; } .player-skip__action, .player-skip__close { transition: none; } }
    `;
    const SKIP_ICON = '<svg data-icon="SKIP_INTRO" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3.5 5.5L9.5 10L3.5 14.5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.5 5.5L16.5 10L10.5 14.5Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.5 5.5L16.5 10L10.5 14.5Z"/></svg>';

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
     * @param {(segments: object|null) => void} [options.onSegments] the episode's segments changed (chapters on the bar)
     */
    function create({ container, getVideo, hasNext, goNext, isBlocked = () => false, t = (_key, fallback) => fallback, onSegments = () => {} }) {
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
                onSegments(episodic ? segments : null);
            },
            /** The episode changed: forget what was offered for the previous one. */
            reset() {
                segments = null;
                dismissed = new Set();
                autoSkipped = new Set();
                hide();
                onSegments(null);
            },
            /** Presses the button shown now (the S key); false when nothing is offered. */
            performCurrent() {
                if (!current || root.hidden) return false;
                perform();
                return true;
            },
            getSegments: () => (episodic ? segments : null),
            isAnime: () => anime,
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

    const api = Object.freeze({ decide, shouldOfferRating, create, normalizePrefs, savePrefs, looksLikeCredits,
        readPrefs: async () => normalizePrefs(await readStorage()),
        PREFS_KEY, DEFAULT_PREFS, INTRO_MODES, CREDITS_MODES, COUNTDOWN_SECONDS,
        FILM_RATING_FALLBACK_MAX_SECONDS, FILM_RATING_FALLBACK_SHARE, CREDITS_FRAME_WIDTH: 128, CREDITS_FRAME_HEIGHT: 72 });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.PlayerSkipControls = api;
})(typeof window !== 'undefined' ? window : globalThis);
