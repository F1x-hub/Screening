/**
 * An episode's opening, found by what sets it apart: it repeats in another episode.
 *
 * The first part of every episode is kept as small prints of its frames (framePrint), and an
 * episode is compared with one or more others of its season. The same stretch of frames at one
 * constant offset is the opening, wherever it stands in each episode: adverts cut into a
 * release move it, which is why public databases (SkipSegmentsService) can miss.
 *
 * No DOM here. `OpeningSearch` names the moments to read and judges what was read; the frames
 * come from the film while it plays and from GhostPlayer's hidden video ahead of it.
 */
(function (global) {
    'use strict';

    // A print is 128 signs «is this part of the picture brighter than the next one»: 16 across,
    // 8 down. The same moment differs in 5 signs or so, but the two readings of it are up to
    // half a step apart, and in an opening of quick cuts («Во все тяжкие») that alone makes 15–30.
    // Unrelated frames are as close as 30 in one pair of a thousand.
    const COLUMNS = 16;
    const ROWS = 8;
    const WORDS = 4;
    const SAME_BITS = 30;
    // The difference in light a sign needs: without it a flat area is noise.
    const SIGN_LIGHT = 1;
    // Less light between the picture's dark and bright parts than this is a fade, not a picture.
    const FLAT_LIGHT = 8;

    // Openings are looked for in the first part of an episode.
    const WINDOW_SHARE = 0.45;
    const WINDOW_MAX_S = 720;
    // Frames are kept twice a second while the film plays. The hidden video reads every other
    // second ahead of the viewer, every second of what they jumped over (the next episode is
    // compared with it), and half a second apart where an opening is suspected: in one of quick
    // cuts few frames read further apart are alike.
    const LIVE_STEP_S = 0.5;
    const AHEAD_STEP_S = 2;
    const BEHIND_STEP_S = 1;
    // Around a stretch found in frames read further apart, every second this far is read too:
    // quick cuts within an opening can miss for a few seconds.
    const EDGE_REACH_S = 6;
    // Two prints stand for one moment when their times fit the offset this closely.
    const MOMENT_S = 1;
    // Of two prints as much alike the nearer in time is the same moment.
    const LATE_BITS = 8;
    const MIN_OPENING_S = 12;
    const MAX_OPENING_S = 180;
    // A stretch goes on over this long without a match, or over two frames read further apart.
    const MAX_GAP_S = 7;
    const MAX_GAP_FRAMES = 2;
    const MIN_HITS = 3;
    const MIN_HIT_SHARE = 0.33;
    // The logos before an episode repeat too (half a minute in «Третий лишний»: the dub's studio,
    // the channel, the producers). On black they set 10–40 signs, a picture 43–75: only
    // pictures make an opening, and at least three different ones, so a still is none.
    const PICTURE_SIGNS = 42;
    const MIN_PICTURES = 3;
    // An opening whose length is known is recognised by its first seconds.
    const KNOWN_S = 4;
    const KNOWN_PICTURES = 2;
    const LENGTH_AGREES_S = 3;
    // Votes for an offset are counted by moments of VOTE_S, and only moments in a row, this many
    // apart at most: the right offset has 4–14 of them, any other 1 or 2. From two on the place is
    // worth a closer look.
    const VOTE_S = 3;
    const VOTE_GAP = 4;
    const MIN_VOTES = 2;
    const MAX_OFFSETS = 8;
    const MAX_SUSPECTS = 3;

    const searchWindow = duration => Math.min(WINDOW_MAX_S, Math.max(0, Number(duration) || 0) * WINDOW_SHARE);

    /** Print of an RGBA frame, or null for a flat one (a fade has nothing to compare). */
    function framePrint(data, width) {
        const height = Math.floor((data?.length || 0) / 4 / width);
        if (!(width >= COLUMNS + 1) || height < ROWS) return null;
        const cells = new Float64Array((COLUMNS + 1) * ROWS);
        const counts = new Uint32Array(cells.length);
        for (let y = 0; y < height; y += 1) {
            const row = Math.min(ROWS - 1, Math.floor(y * ROWS / height)) * (COLUMNS + 1);
            for (let x = 0; x < width; x += 1) {
                const cell = row + Math.min(COLUMNS, Math.floor(x * (COLUMNS + 1) / width));
                const i = (y * width + x) * 4;
                cells[cell] += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
                counts[cell] += 1;
            }
        }
        for (let i = 0; i < cells.length; i += 1) cells[i] /= counts[i];
        const sorted = Float64Array.from(cells).sort();
        if (sorted[Math.floor(cells.length * 0.9)] - sorted[Math.floor(cells.length * 0.1)] < FLAT_LIGHT) return null;
        const print = new Uint32Array(WORDS);
        for (let row = 0; row < ROWS; row += 1) {
            for (let column = 0; column < COLUMNS; column += 1) {
                const at = row * (COLUMNS + 1) + column;
                if (cells[at] > cells[at + 1] + SIGN_LIGHT) {
                    const bit = row * COLUMNS + column;
                    print[bit >> 5] |= 1 << (bit & 31);
                }
            }
        }
        return print;
    }

    const BLANK = new Uint32Array(WORDS);

    function bitsApart(a, b) {
        let apart = 0;
        for (let i = 0; i < WORDS; i += 1) {
            let v = a[i] ^ b[i];
            v -= (v >>> 1) & 0x55555555;
            v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
            apart += (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
        }
        return apart;
    }

    /** `[{ time, print }]` as base64: two bytes of time in tenths of a second and the print. */
    function packPrints(samples) {
        const kept = (samples || []).filter(sample => sample?.print && sample.time >= 0 && sample.time < 6500);
        const bytes = new Uint8Array(kept.length * (2 + WORDS * 4));
        const view = new DataView(bytes.buffer);
        kept.forEach((sample, index) => {
            const at = index * (2 + WORDS * 4);
            view.setUint16(at, Math.round(sample.time * 10));
            for (let word = 0; word < WORDS; word += 1) view.setUint32(at + 2 + word * 4, sample.print[word]);
        });
        let text = '';
        for (const byte of bytes) text += String.fromCharCode(byte);
        return btoa(text);
    }

    function unpackPrints(packed) {
        let text;
        try { text = atob(String(packed || '')); } catch { return []; }
        const size = 2 + WORDS * 4;
        const view = new DataView(Uint8Array.from(text, char => char.charCodeAt(0)).buffer);
        const samples = [];
        for (let at = 0; at + size <= view.byteLength; at += size) {
            const print = new Uint32Array(WORDS);
            for (let word = 0; word < WORDS; word += 1) print[word] = view.getUint32(at + 2 + word * 4);
            samples.push({ time: view.getUint16(at) / 10, print });
        }
        return samples;
    }

    /** Index of the first sample at or after `time` in a list sorted by time. */
    function firstAt(samples, time) {
        let lo = 0;
        let hi = samples.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (samples[mid].time < time) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    /**
     * Another episode's prints against the one playing. Every picture of the episode votes for
     * the offsets at which the other shows the same; the offsets with most votes are then read
     * as stretches. Votes are counted once per VOTE_S seconds, so a still scene read every second
     * does not outvote an opening read every few.
     */
    class Comparison {
        constructor(samples) {
            this.known = (samples || []).filter(sample => sample?.print).sort((a, b) => a.time - b.time);
            this.votes = new Map();
            this.order = null;
        }

        add({ time, print }) {
            if (!print || bitsApart(print, BLANK) < PICTURE_SIGNS) return;
            const moment = Math.floor(time / VOTE_S);
            for (const other of this.known) {
                if (bitsApart(print, other.print) > SAME_BITS) continue;
                const offset = Math.round(time - other.time);
                if (!this.votes.has(offset)) this.votes.set(offset, new Set());
                this.votes.get(offset).add(moment);
                this.order = null;
            }
        }

        /** Offsets with a run of votes, `[{ offset, votes, from, to }]`, the longest run first. */
        ranked() {
            if (this.order) return this.order;
            const around = offset => [offset - 1, offset, offset + 1].flatMap(near => [...(this.votes.get(near) || [])]);
            const order = [];
            for (const offset of this.votes.keys()) {
                const moments = [...new Set(around(offset))].sort((a, b) => a - b);
                let first = 0;
                let best = null;
                for (let last = 0; last < moments.length; last += 1) {
                    if (last && moments[last] - moments[last - 1] > VOTE_GAP) first = last;
                    const votes = last - first + 1;
                    if (votes > (best?.votes || 0)) best = { offset, votes, from: moments[first] * VOTE_S, to: (moments[last] + 1) * VOTE_S };
                }
                if (best.votes >= MIN_VOTES) order.push(best);
            }
            const own = offset => this.votes.get(offset).size;
            order.sort((a, b) => b.votes - a.votes || own(b.offset) - own(a.offset));
            // Neighbours of an offset speak of the same stretch.
            this.order = [];
            for (const item of order) {
                if (this.order.length >= MAX_OFFSETS) break;
                if (!this.order.some(other => Math.abs(other.offset - item.offset) <= 2)) this.order.push(item);
            }
            return this.order;
        }

        /**
         * Stretches of `here` the other episode shows as well, `[{ offset, start, end, length,
         * apart }]` in the time of `here`: `length` from its first picture to its last, `apart` how
         * well the pictures fit at that offset (less is better).
         */
        stretches(here, minLength = MIN_OPENING_S) {
            return this.ranked().flatMap(({ offset }) => stretchesAt(here, this.known, offset, minLength));
        }

        /** The longest of them; offsets next to the right one fit a little too, so the best fit of those. */
        longest(here, minLength) {
            const all = this.stretches(here, minLength);
            const longest = Math.max(...all.map(stretch => stretch.length));
            return all.filter(stretch => stretch.length >= longest - 3).sort((a, b) => a.apart - b.apart)[0] || null;
        }
    }

    function stretchesAt(here, known, offset, minLength) {
        // What each moment says: 'hit', 'miss', or nothing (a fade, or no print of the other there).
        const marks = [];
        for (const sample of here) {
            if (!sample.print) continue;
            let best = null;
            for (let at = firstAt(known, sample.time - offset - MOMENT_S); at < known.length; at += 1) {
                const late = known[at].time - (sample.time - offset);
                if (late > MOMENT_S) break;
                const bits = bitsApart(sample.print, known[at].print);
                const apart = bits + Math.abs(late) * LATE_BITS;
                if (!best || apart < best.apart) best = { apart, hit: bits <= SAME_BITS, offset: sample.time - known[at].time };
            }
            if (best) marks.push({ time: sample.time, print: sample.print, ...best });
        }
        const stretches = [];
        for (let index = 0; index < marks.length;) {
            if (!marks[index].hit) { index += 1; continue; }
            let last = index;
            for (let next = index + 1; next < marks.length; next += 1) {
                if (marks[next].time - marks[last].time > MAX_GAP_S && next - last > MAX_GAP_FRAMES + 1) break;
                if (marks[next].hit) last = next;
            }
            const inside = marks.slice(index, last + 1);
            const hits = inside.filter(mark => mark.hit);
            const shown = hits.filter(mark => bitsApart(mark.print, BLANK) >= PICTURE_SIGNS);
            const length = shown.length ? shown.at(-1).time - shown[0].time : 0;
            const span = marks[last].time - marks[index].time;
            if (span >= minLength && span <= MAX_OPENING_S && shown.length >= MIN_HITS
                && hits.length >= inside.length * MIN_HIT_SHARE && pictures(shown) >= (minLength < MIN_OPENING_S ? KNOWN_PICTURES : MIN_PICTURES)) {
                const offsets = hits.map(mark => mark.offset).sort((a, b) => a - b);
                stretches.push({
                    offset: offsets[Math.floor(offsets.length / 2)],
                    start: marks[index].time,
                    end: marks[last].time,
                    length,
                    apart: hits.reduce((sum, mark) => sum + mark.apart, 0) / hits.length
                });
            }
            index = last + 1;
        }
        return stretches;
    }

    /** How many times the picture changes among these moments, counting the first. */
    function pictures(marks) {
        let count = 0;
        let shown = null;
        for (const { print } of marks) {
            if (shown && bitsApart(shown, print) <= SAME_BITS) continue;
            shown = print;
            count += 1;
        }
        return count;
    }

    /**
     * The search in the episode playing. `references` are other episodes of the season:
     * `{ episode, samples, intro }`, where `intro` {start, end} is known once two episodes have
     * been compared and `samples` then hold the opening alone. Without references it only
     * collects this episode's prints for the next one. `expected` is what a database says of an
     * opening it has at another place: how long it is and between which moments it may begin.
     */
    class OpeningSearch {
        constructor({ duration, references = [], expected = null } = {}) {
            this.duration = Number(duration);
            this.expected = expected;
            this.window = searchWindow(this.duration);
            this.references = references.filter(reference => reference?.samples?.length)
                .map(reference => ({ ...reference, comparison: new Comparison(reference.samples) }));
            this.samples = [];
            this.found = null;
            this.told = null;
            this.begun = false;
            this.settled = false;
        }

        /** A frame read at `time`; `print` null for a fade or a frame that did not decode. */
        add(time, print) {
            if (!(time >= 0) || time > this.window) return;
            const at = firstAt(this.samples, time);
            if (this.samples[at]?.time === time) this.samples[at] = { time, print };
            else this.samples.splice(at, 0, { time, print });
            for (const reference of this.references) reference.comparison.add({ time, print });
        }

        /** Whether a frame near `time` is already read. */
        has(time, near = LIVE_STEP_S * 0.8) {
            const at = firstAt(this.samples, time - near);
            return at < this.samples.length && this.samples[at].time <= time + near;
        }

        /**
         * The next moment to read through the hidden video, or null: the edges of what was found,
         * a place that may be the opening, what lies ahead of the viewer, what they jumped over.
         */
        next(position = 0) {
            if (this.settled) return null;
            const close = this._edgePoint() ?? this._suspectPoint();
            if (close !== null) return close;
            const ahead = this.references.length ? this._unread(Math.max(0, position), this.window, AHEAD_STEP_S) : null;
            return ahead ?? this._unread(0, Math.min(this.window, position - AHEAD_STEP_S), BEHIND_STEP_S);
        }

        _unread(from, to, step) {
            for (let time = Math.ceil(from / step) * step; time <= to; time += step) {
                if (!this.has(time, step * 0.4)) return time;
            }
            return null;
        }

        /** A second around the stretch found that is not read yet: its edges are exact to one. */
        _edgePoint() {
            const found = this.found;
            if (!found || found.exact) return null;
            for (const [edge, side] of [[Math.round(found.end), 1], [Math.round(found.start), -1]]) {
                for (let reach = 1; reach <= EDGE_REACH_S; reach += 1) {
                    const time = edge + side * reach;
                    if (time >= 0 && time <= this.window && !this.has(time, 0.6)) return time;
                }
            }
            return null;
        }

        /**
         * Where a few moments in a row fit another episode, all of them are read, once the frames
         * after them are: most openings are found by then without it.
         */
        _suspectPoint() {
            const { start = Infinity, end = -Infinity } = this.found || {};
            for (const { comparison } of this.references) {
                for (const { from, to } of comparison.ranked().slice(0, MAX_SUSPECTS)) {
                    if (from <= end + MAX_GAP_S && to >= start - MAX_GAP_S) continue;
                    if (!this.has(Math.min(this.window, to + MAX_GAP_S), AHEAD_STEP_S)) continue;
                    const time = this._unread(Math.max(0, from - EDGE_REACH_S), Math.min(this.window, to + EDGE_REACH_S), LIVE_STEP_S);
                    if (time !== null) return time;
                }
            }
            return null;
        }

        /**
         * The opening by its first seconds: the picture says where it begins, the database how
         * long it is. Only for frames read up to that moment in a row, so it is the beginning.
         */
        _beginning() {
            const { length, from, to } = this.expected || {};
            if (this.begun || !(length > 0)) return null;
            for (const { comparison } of this.references) {
                for (const { start } of comparison.stretches(this.samples, KNOWN_S)) {
                    if (start < from || start > to) continue;
                    if ([1, 2].every(back => start < back || this.has(start - back, LIVE_STEP_S))) return { start, end: start + length };
                }
            }
            return null;
        }

        /**
         * Compares what is read so far. Returns `{ start, end, final, other }` when the opening
         * is known, has moved or has become final since the last call, else null. `final` says
         * nothing read later can change it; `other` is the same stretch in the episode it was
         * found by, `{ episode, start, end }`, when its place there was not known before.
         */
        evaluate(position = 0) {
            if (this.settled) return null;
            let best = null;
            for (const reference of this.references) {
                const bounds = reference.intro;
                const stretch = reference.comparison.longest(this.samples, bounds ? KNOWN_S : MIN_OPENING_S);
                if (!stretch) continue;
                const found = bounds
                    ? { ...stretch, start: bounds.start + stretch.offset, end: bounds.end + stretch.offset, exact: true, reference }
                    : { ...stretch, exact: false, reference };
                if (!best || (found.exact && !best.exact)
                    || (found.exact === best.exact && found.length > best.length)) best = found;
            }
            this.found = best;
            if (!best) {
                const begun = this._beginning();
                this.begun ||= Boolean(begun);
                return begun && { ...begun, final: false, other: null };
            }
            if (this._edgePoint() !== null) return null;
            // As long as the database says and where it may stand: no advert, so nothing else to wait for.
            const { length, from, to } = this.expected || {};
            const agreed = Math.abs(best.end - best.start - length) <= LENGTH_AGREES_S && best.start >= from && best.start <= to;
            const final = best.exact || agreed || this.next(position) === null;
            this.settled = final;
            const start = Math.max(0, best.start);
            const end = Math.min(this.duration, best.end);
            const told = this.told;
            if (told && !final && Math.abs(told.start - start) < 1.5 && Math.abs(told.end - end) < 1.5) return null;
            this.told = { start, end };
            const other = best.exact ? null
                : { episode: best.reference.episode, start: Math.max(0, best.start - best.offset), end: best.end - best.offset };
            return { start, end, final, other };
        }
    }

    const api = Object.freeze({ framePrint, bitsApart, packPrints, unpackPrints, Comparison, searchWindow, OpeningSearch, LIVE_STEP_S });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.PlayerOpeningSearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
