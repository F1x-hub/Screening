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
        if (credits) {
            // A film's credits cut by scenes: each stretch of credits skips to what follows it.
            const parts = Array.isArray(credits.scenes) && credits.scenes.length
                ? creditsParts(credits, total).filter(part => part.kind === 'credits')
                : [{ start: credits.start, end: credits.end }];
            parts.forEach((part, index) => { part.key = index ? `credits:${index}` : 'credits'; });
            const part = parts.find(item => t >= item.start && t < item.end - 1);
            if (!part || dismissed.has(part.key)) return null;
            const end = total ? Math.min(part.end, total) : part.end;
            if (hasNext && (!total || end >= total - CREDITS_TAIL_SECONDS)) return { kind: 'credits-next', target: null, key: part.key };
            if (total && end < total - 5) return { kind: 'credits-skip', target: end, key: part.key };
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
    // pixels two to each side; at 128×72 such credits gave 0.55–6% of the frame on 6–47 rows.
    // That alone is «text-like»: bright film scenes reach it on every second frame («Даун Хаус»,
    // «Алита», «Фантастическая четвёрка: Первые шаги» measured 30–50% of their last minutes), as
    // does the small type over «Олдбой»'s mountains, so it never starts the credits by itself.
    // Lines of real lettering are 2–3 rows tall at 72 rows, each strokes row run apart from the
    // next: «Молчание ягнят» had 3–11 such runs, no run taller than 3 and strokes on ≥ 15% of
    // its light pixels; the film frames that passed the old test had runs of 5–52 rows, single
    // stray rows, or strokes on 1–3% of a bright frame's light pixels.
    const CREDITS_TEXT_MIN_WIDTH = 96;
    const CREDITS_TEXT_SHARE = 0.0055;
    const CREDITS_TEXT_ROWS = 6;
    const CREDITS_LINE_RUNS = 3;
    const CREDITS_LINE_RUN_SHARE = 0.6;
    const CREDITS_LINE_MAX_ROWS = 4;
    const CREDITS_STROKES_PER_LIGHT = 0.12;
    // A frame whose pixels all sit within a step of one tone, but for this share, is blank.
    const BLANK_DETAIL_SHARE = 0.002;

    /** 'text' (lines of lettering), 'weak' (text-like strokes only) or null. */
    function creditsText(lum, chromaOf, width) {
        const height = Math.floor(lum.length / width);
        let strokes = 0;
        let rows = 0;
        let light = 0;
        const runs = [];
        let run = 0;
        for (let y = 1; y < height - 1; y += 1) {
            let inRow = 0;
            for (let x = 2; x < width - 2; x += 1) {
                const p = y * width + x;
                const value = lum[p];
                if (value < 140 || chromaOf[p] > 60) continue;
                light += 1;
                if (value - Math.max(lum[p - 2], lum[p + 2]) >= 40) inRow += 1;
            }
            strokes += inRow;
            if (inRow >= 3) {
                rows += 1;
                run += 1;
            } else if (run) {
                runs.push(run);
                run = 0;
            }
        }
        if (run) runs.push(run);
        if (!(strokes / lum.length >= CREDITS_TEXT_SHARE && rows >= CREDITS_TEXT_ROWS)) return null;
        const lines = runs.filter(length => length === 2 || length === 3).length;
        const lettered = lines >= CREDITS_LINE_RUNS && lines >= runs.length * CREDITS_LINE_RUN_SHARE
            && Math.max(...runs) <= CREDITS_LINE_MAX_ROWS && strokes >= light * CREDITS_STROKES_PER_LIGHT;
        return lettered ? 'text' : 'weak';
    }

    /**
     * What a small frame (RGBA pixels, 64×36 or 128×72) shows at the end of a film:
     * 'credits' — almost no colour, a dark background for most of the frame and a little light
     *   text, one tone all over with something on it (a card), coloured letters on black, or
     *   from 96 pixels wide lines of white lettering over a picture;
     * 'weak' — text-like strokes over a picture that a bright scene gives as well;
     * 'blank' — black or one flat tone with nothing on it (a fade says nothing either way);
     * 'film' — anything else.
     */
    function classifyCreditsFrame(data, width = 64) {
        const count = Math.floor((data?.length || 0) / 4);
        if (count < 16) return 'film';
        let text = null;
        if (width >= CREDITS_TEXT_MIN_WIDTH && count % width === 0) {
            const lumOf = new Float32Array(count);
            const chromaOf = new Uint8Array(count);
            for (let i = 0, p = 0; p < count; i += 4, p += 1) {
                lumOf[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
                chromaOf[p] = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
            }
            text = creditsText(lumOf, chromaOf, width);
            if (text === 'text') return 'credits';
        }
        const card = creditsCard(data, count);
        if (card) return card;
        return text || 'film';
    }

    /** Does a small frame look like closing credits (see classifyCreditsFrame)? */
    function looksLikeCredits(data, width = 64) {
        return classifyCreditsFrame(data, width) === 'credits';
    }

    /** 'credits' or 'blank' for a card (black, plain or coloured letters on black), else null. */
    function creditsCard(data, count) {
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
        // A fade to black or a flat frame with nothing on it: the black between two shots of
        // the film looks the same as the black before the credits.
        if (count - near <= Math.max(2, count * BLANK_DETAIL_SHARE)) return 'blank';
        near /= count;
        bright /= count;
        if (bright > 0.30) return null;
        // Measured on «Интерстеллар» & «Мстители: Финал»: black end cards and rolling text
        // have chroma 0–1 (dense multi-column credits drop `near` to ~0.78 while keeping
        // median=0 and chroma~0), whereas dark film scenes carry color (`chroma >= 9`) or
        // break the monochrome floor within seconds.
        // Coloured text on black («Подержанные автомобили», 1980: red-orange names) puts all
        // its colour in the letters: average chroma 14–25, but the black around them has
        // 0.6–4.4 at a median of 0–0.7, where every film scene of that film measured 15–40.
        const avgChroma = chroma / count;
        if (avgChroma >= 10) return median < 8 && near >= 0.68 && backgroundChroma < 6 ? 'credits' : null;
        // Below that, a dark film scene keeps a colour of its own: the basement of «Молчание
        // ягнят» measured 4–9 at a median of 1–20 (near 0.8–0.99), a night room of «Олдбой»
        // 3.3–8, while credits on a black or grey card stay at 0–1. Such a frame is no card.
        if (avgChroma >= 3) return null;
        return (median < 16 && near >= 0.68) || (median < 40 && near >= 0.85 && bright <= 0.25) || near >= 0.95
            ? 'credits' : null;
    }

    // Where a film's closing credits start, and the scenes inside or after them, from frames of
    // its tail (the background search reads them through a second, hidden video). One frame
    // decides little: a bright scene can look like text, a fade looks like a black card, and
    // the gap between two blocks of credits over a picture looks like the film. So the whole
    // tail is read every TAIL_STEP_S seconds and judged as stretches:
    // - CREDITS_FILM_RUN frames of film in a row are the film (a scene), two at the very end a
    //   scene after the credits; one text-like frame between two of film does not break them;
    // - the credits are the last stretch between such runs with a 'credits' frame in it, and
    //   the stretch before a scene is credits too when it has CREDITS_BLOCK_MIN of them («Первые
    //   шаги»: titles, a scene, the roll, a scene), so one odd frame of the film is not enough;
    // - the credits start at the first 'credits' frame of their first stretch, and a scene at
    //   its first frame of film, each narrowed to REFINE_S seconds with a few more frames.
    const TAIL_SHARE = 0.15;
    const TAIL_STEP_S = 15;
    const CREDITS_FILM_RUN = 3;
    const CREDITS_TAIL_SCENE_RUN = 2;
    const CREDITS_BLOCK_MIN = 3;
    const REFINE_S = 4;
    const MAX_SCENES = 4;
    const WEAK_TAIL_MIN = 6;
    const WEAK_TAIL_SHARE = 0.6;
    // An episode's credits last a minute, not ten: its tail is read closer. The studio cards
    // after them (two of 5 s each in «Третий лишний», 2026) are no scene, so a scene lasts
    // longer; and as the next episode opens by itself over the credits, they need three frames
    // that look like credits, never small type alone (a cartoon's drawing gives that for minutes).
    // The black the episode ends on is theirs («Во все тяжкие»: the first name comes out of it).
    const EPISODE_TAIL = Object.freeze({ step: 5, filmRun: 3, tailRun: 3, minCredits: 3, fromBlack: true });
    const EPISODE_TAIL_MIN_S = 150;
    const EPISODE_TAIL_MAX_S = 420;

    /** The stretches of a tail read at even steps: `{ start, scenes }` or null. */
    function analyseCreditsTail(samples, { duration, step = TAIL_STEP_S, filmRun = CREDITS_FILM_RUN,
        tailRun = CREDITS_TAIL_SCENE_RUN, minCredits = 1, fromBlack = false } = {}) {
        const list = (samples || []).filter(sample => Number.isFinite(sample?.time)).sort((a, b) => a.time - b.time);
        if (!list.length || !(duration > 0)) return null;
        // One text-like or black frame between two of film is the film (a fade between shots).
        const film = list.map((sample, index) => sample.kind === 'film'
            || ((sample.kind === 'weak' || sample.kind === 'blank') && list[index - 1]?.kind === 'film' && list[index + 1]?.kind === 'film'));
        // A film fades to black at its very end, its last seconds may not decode (read as blank),
        // and a last scene may close on a title («Первые шаги»: its last point read as text-like,
        // and the scene after the credits was lost). Only film or credits frames end the tail.
        let last = list.length - 1;
        while (last >= 0 && list[last].kind !== 'film' && list[last].kind !== 'credits') last -= 1;
        const runs = [];
        for (let index = 0; index < list.length;) {
            if (!film[index]) { index += 1; continue; }
            let end = index;
            while (end + 1 < list.length && film[end + 1]) end += 1;
            const length = end - index + 1;
            const atEnd = end >= last;
            if (length >= filmRun || (atEnd && length >= tailRun)) runs.push({ from: index, to: end });
            index = end + 1;
        }
        // Stretches between the runs, with how many credits frames each holds.
        const blocks = [];
        let cursor = 0;
        for (const run of [...runs, { from: list.length, to: list.length }]) {
            if (run.from > cursor) {
                const credits = [];
                for (let index = cursor; index < run.from; index += 1) if (list[index].kind === 'credits') credits.push(index);
                blocks.push({ from: cursor, to: run.from - 1, credits });
            }
            cursor = run.to + 1;
        }
        let at = blocks.length - 1;
        while (at >= 0 && blocks[at].credits.length < minCredits) at -= 1;
        if (at < 0) {
            if (minCredits > 1) return null;
            // Small type over the last shot to the very end («Олдбой»: mountains) and its card
            // missed between two points: a long last stretch of text-like frames, no film.
            const last = blocks.at(-1);
            if (!last || last.to !== list.length - 1 || last.to - last.from + 1 < WEAK_TAIL_MIN) return null;
            const part = list.slice(last.from, last.to + 1);
            if (part.some(sample => sample.kind === 'film') || part.filter(sample => sample.kind === 'weak').length < part.length * WEAK_TAIL_SHARE) return null;
            return { first: last.from, start: list[last.from].time, before: list[last.from - 1]?.time ?? null, inside: 'any', scenes: [] };
        }
        // Back over scenes inside the credits while the stretch before each is credits too.
        while (at > 0 && blocks[at - 1].credits.length >= CREDITS_BLOCK_MIN) at -= 1;
        let first = blocks[at].credits[0];
        if (fromBlack && first > blocks[at].from && list[first - 1].kind === 'blank') first -= 1;
        const scenes = runs.filter(run => run.from > first).slice(0, MAX_SCENES).map(run => ({
            from: run.from,
            start: list[run.from].time,
            before: list[run.from - 1]?.time ?? null,
            end: run.to >= last ? duration : Math.min(duration, list[run.to].time + step / 2)
        }));
        return { first, start: list[first].time, before: list[first - 1]?.time ?? null, inside: fromBlack ? 'card' : 'credits', scenes };
    }

    /**
     * The background search as a sequence of points: `next()` names the time to read (null when
     * nothing is left), `report(time, kind)` gives what the frame there showed, `result()` is
     * `{ start, scenes: [{start, end}] }` or null once `done`. `episode`: the tail of an
     * episode of a series (EPISODE_TAIL), not of a film.
     */
    class CreditsTailSearch {
        constructor({ duration, episode = false } = {}) {
            this.duration = Number(duration);
            this.reading = episode ? EPISODE_TAIL : { step: TAIL_STEP_S };
            const share = this.duration * TAIL_SHARE;
            const tail = episode ? Math.min(EPISODE_TAIL_MAX_S, Math.max(EPISODE_TAIL_MIN_S, share)) : share;
            this.points = [];
            for (let time = Math.round(this.duration - tail); time < this.duration - 3; time += this.reading.step) this.points.push(time);
            this.samples = [];
            this.index = 0;
            this.phase = this.points.length ? 'scan' : 'done';
            this.found = null;
            this.refining = [];
        }

        get done() { return this.phase === 'done'; }

        next() {
            if (this.phase === 'scan') return this.points[this.index] ?? null;
            if (this.phase === 'refine') {
                const edge = this.refining[0];
                return edge ? Math.round((edge.lo + edge.hi) / 2) : null;
            }
            return null;
        }

        report(time, kind) {
            if (this.phase === 'scan') {
                if (time !== this.points[this.index]) return;
                this.samples.push({ time, kind });
                this.index += 1;
                if (this.index >= this.points.length) this._analyse();
                return;
            }
            if (this.phase !== 'refine') return;
            const edge = this.refining[0];
            if (!edge || time !== Math.round((edge.lo + edge.hi) / 2)) return;
            // The edge of the credits: a credits frame on its side (a black one too for an episode,
            // any but film for small type over a picture). Of a scene: a film frame.
            if (edge.inside === 'any' ? kind !== 'film' : kind === edge.inside || (edge.inside === 'card' && ['credits', 'blank'].includes(kind))) edge.hi = time;
            else edge.lo = time;
            if (edge.hi - edge.lo <= REFINE_S) {
                edge.apply(edge.hi);
                this.refining.shift();
            }
            if (!this.refining.length) this.phase = 'done';
        }

        /** Gives up on what is left to narrow: the result keeps the scan's own edges. */
        skipRefine() {
            if (this.phase === 'refine') { this.refining = []; this.phase = 'done'; }
        }

        result() {
            if (!this.done || !this.found) return null;
            const start = Math.round(this.found.start);
            const scenes = this.found.scenes
                .map(scene => ({ start: Math.round(scene.start), end: Math.round(scene.end) }))
                .filter(scene => scene.start > start && scene.end - scene.start >= 5);
            return { start, scenes };
        }

        _analyse() {
            this.found = analyseCreditsTail(this.samples, { duration: this.duration, ...this.reading });
            this.phase = this.found ? 'refine' : 'done';
            if (!this.found) return;
            const found = this.found;
            const edges = [];
            if (found.before !== null) {
                edges.push({ lo: found.before, hi: found.start, inside: found.inside, apply: time => { found.start = time; } });
            }
            for (const scene of found.scenes) {
                if (scene.before !== null) edges.push({ lo: scene.before, hi: scene.start, inside: 'film', apply: time => { scene.start = time; } });
            }
            this.refining = edges.filter(edge => edge.hi - edge.lo > REFINE_S);
            if (!this.refining.length) this.phase = 'done';
        }
    }

    /**
     * The credits of a film cut by the scenes inside or after them: `[{kind: 'credits'|'scene',
     * start, end}]`, empty without credits.
     */
    function creditsParts(credits, duration) {
        const start = Number(credits?.start);
        const total = Number(duration) > 0 ? Number(duration) : Number(credits?.end);
        if (!Number.isFinite(start) || !(total > start)) return [];
        const end = Math.min(total, Number.isFinite(Number(credits.end)) ? Number(credits.end) : total);
        const parts = [];
        let cursor = start;
        const scenes = (Array.isArray(credits.scenes) ? credits.scenes : [])
            .filter(scene => Number(scene?.start) > start && Number(scene?.end) > Number(scene?.start))
            .sort((a, b) => a.start - b.start);
        for (const scene of scenes) {
            const from = Math.max(cursor, Number(scene.start));
            const to = Math.min(end, Number(scene.end));
            if (to - from < 1) continue;
            if (from - cursor >= 1) parts.push({ kind: 'credits', start: cursor, end: from });
            parts.push({ kind: 'scene', start: from, end: to });
            cursor = to;
        }
        if (end - cursor >= 1) parts.push({ kind: 'credits', start: cursor, end });
        return parts;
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
        // What a skip or dismissal remembers: each stretch of a film's credits on its own.
        const segmentKey = offer => offer.key || (offer.kind === 'near-end-next' ? 'near-end' : offer.kind.startsWith('credits') ? 'credits' : offer.kind);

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
            const key = segmentKey(chosen);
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
            const changed = !current || current.kind !== next.kind || current.key !== next.key;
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
            if (current) dismissed.add(segmentKey(current));
            hide();
        });
        ['pointerdown', 'mousedown', 'dblclick'].forEach(kind => root.addEventListener(kind, event => event.stopPropagation()));

        return {
            /** Segments of the episode now playing (`null`: none known). Only an episode of a series offers anything. */
            setSegments(next, { isAnime = false, isEpisodic = true } = {}) {
                const before = segments;
                segments = next || null;
                anime = Boolean(isAnime);
                episodic = Boolean(isEpisodic);
                // Told again because another mark was found: a stretch that did not move stays
                // skipped or dismissed, and a countdown over it goes on.
                const moved = kind => {
                    const [from, to] = [before?.[kind], segments?.[kind]];
                    return Boolean(from) !== Boolean(to)
                        || Boolean(from && (Math.abs(from.start - to.start) > 1 || Math.abs(from.end - to.end) > 1));
                };
                for (const keys of [dismissed, autoSkipped]) {
                    for (const key of keys) if (moved(key === 'near-end' ? 'credits' : key.split(':')[0])) keys.delete(key);
                }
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
            /** The page offers the next episode with its own card now: this button gives way until a seek back. */
            yieldNext() {
                const video = getVideo();
                // The end may be told in the very moment the button would come.
                const offer = current || decide({ time: video?.currentTime, duration: video?.duration, segments, hasNext: true, prefs, dismissed });
                if (offer?.target !== null) return;
                dismissed.add(segmentKey(offer));
                hide();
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
                // Each stretch of credits between scenes is offered again once sought before it.
                creditsParts(segments?.credits, getVideo()?.duration).filter(part => part.kind === 'credits').forEach((part, index) => {
                    if (index && time < part.start - PRE_SHOW_SECONDS) dismissed.delete(`credits:${index}`);
                });
                if (segments && !segments.credits) {
                    const duration = getVideo()?.duration;
                    if (duration > 0 && time < duration - FALLBACK_MAX_SECONDS) dismissed.delete('near-end');
                }
                update(time);
            },
            update,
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
        classifyCreditsFrame, analyseCreditsTail, CreditsTailSearch, creditsParts,
        readPrefs: async () => normalizePrefs(await readStorage()),
        PREFS_KEY, DEFAULT_PREFS, INTRO_MODES, CREDITS_MODES, COUNTDOWN_SECONDS,
        FILM_RATING_FALLBACK_MAX_SECONDS, FILM_RATING_FALLBACK_SHARE, CREDITS_FRAME_WIDTH: 128, CREDITS_FRAME_HEIGHT: 72 });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.PlayerSkipControls = api;
})(typeof window !== 'undefined' ? window : globalThis);
