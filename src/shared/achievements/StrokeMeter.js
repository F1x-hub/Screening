/**
 * Counts strokes of a hand over the cat's head (CatDen). A stroke is a slow pass in
 * one direction: at least STROKE_LENGTH units of the 640-wide drawing, and no sooner
 * than STROKE_PAUSE_MS after the last one. A hand that hurries startles the cat.
 *
 * Speed is the travel over the last WINDOW_MS, not between two neighbouring samples:
 * a 1000 Hz mouse reports whole pixels a millisecond apart, and on a narrow scene one
 * pixel is more than a unit, so neighbouring samples would read every slow hand as a
 * fast one. Samples without a shift only move time on, and a pause longer than the
 * window counts as a hand at rest, not as a slow one.
 */

export const STROKES = 9;
export const STROKE_LENGTH = 70;
export const STROKE_PAUSE_MS = 240;
/** Units per millisecond, measured over the window. */
export const TOO_FAST = 1.4;
export const WINDOW_MS = 28;
/** Readings in a row above TOO_FAST that startle. */
export const FAST_SAMPLES = 3;

export class StrokeMeter {
    constructor() {
        this.lift();
        this.lastStroke = -Infinity;
    }

    /** The hand left the head. */
    lift() {
        /** Recent positions, oldest first; the first one is at or before the window's start. */
        this.samples = [];
        this.direction = 0;
        this.travel = 0;
        this.counted = false;
        this.fast = 0;
    }

    /** Units per millisecond over the window, from the samples so far. */
    speed() {
        const { samples } = this;
        if (samples.length < 2) return 0;
        const [first, second] = samples;
        const last = samples.at(-1);
        const start = last.time - WINDOW_MS;
        // Where the hand was as the window began: between the two samples around that moment.
        const x = first.time < start && second.time > first.time
            ? first.x + (second.x - first.x) * Math.min(1, (start - first.time) / (second.time - first.time))
            : first.x;
        return Math.abs(last.x - x) / WINDOW_MS;
    }

    /**
     * @param {number} x - position in units of the drawing
     * @param {number} time - the sample's time in milliseconds
     * @returns {'stroke'|'startle'|null}
     */
    move(x, time) {
        const { samples } = this;
        const last = samples.at(-1);
        if (!last) {
            samples.push({ x, time });
            return null;
        }
        // Samples may arrive with the same time, never with an earlier one.
        const at = Math.max(time, last.time);
        // A pointer reports only when it moves: nothing for longer than the window means the
        // hand rested where it was until the window began, so a quick start reads as quick.
        if (at - last.time > WINDOW_MS) last.time = at - WINDOW_MS;
        const dx = x - last.x;
        samples.push({ x, time: at });
        while (samples.length > 2 && samples[1].time <= at - WINDOW_MS) samples.shift();
        this.fast = this.speed() > TOO_FAST ? this.fast + 1 : 0;
        if (this.fast >= FAST_SAMPLES) {
            this.lift();
            return 'startle';
        }
        if (!dx) return null;
        const direction = Math.sign(dx);
        if (direction !== this.direction) {
            this.direction = direction;
            this.travel = 0;
            this.counted = false;
        }
        this.travel += Math.abs(dx);
        // A pass counts once, and only while the hand is slow.
        if (this.counted || this.fast || this.travel < STROKE_LENGTH || at - this.lastStroke < STROKE_PAUSE_MS) return null;
        this.counted = true;
        this.lastStroke = at;
        return 'stroke';
    }
}
