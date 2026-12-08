/**
 * Time in the den (CatDen), one clock per opening. A story is a chain of `wait` and
 * `tween`: `skip()` plays what is left of it at once, and without motion it has no
 * length. `pause` and `later` keep their time even then. `dispose()` drops it all:
 * pending waits reject with an AbortError, timers are cleared, and anything that
 * outlived the opening can tell by `disposed`. Every timer is held in one Set, so a
 * long visit leaves nothing behind.
 */
import { clamp } from './catMath.js';

const aborted = () => new DOMException('The den was closed', 'AbortError');

export class CatDenClock {
    /** @param {{reduced?: boolean}} [options] - reduced: no motion, stories take no time */
    constructor({ reduced = false } = {}) {
        this.reduced = reduced;
        this.skipping = false;
        this.disposed = false;
        this.timers = new Set();
        /** Story waits not yet over: each can be finished early or failed. */
        this.pending = new Set();
    }

    /** Throws once the den is closed: a story stops at its next step. */
    check() {
        if (this.disposed) throw aborted();
    }

    /** Runs `work` after `ms` unless the den closes first. */
    later(work, ms) {
        if (this.disposed) return 0;
        const timer = setTimeout(() => {
            this.timers.delete(timer);
            work();
        }, ms);
        this.timers.add(timer);
        return timer;
    }

    cancel(timer) {
        if (!timer) return;
        clearTimeout(timer);
        this.timers.delete(timer);
    }

    /** A wait in a story: over at once when skipping or without motion. */
    wait(ms) {
        this.check();
        if (this.skipping || this.reduced) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const entry = {
                finish: () => {
                    this.cancel(timer);
                    this.pending.delete(entry);
                    resolve();
                },
                fail: () => {
                    this.cancel(timer);
                    this.pending.delete(entry);
                    reject(aborted());
                }
            };
            const timer = this.later(entry.finish, ms);
            this.pending.add(entry);
        });
    }

    /** A wait out of the story: never skipped, only dropped with the den. */
    pause(ms) {
        return new Promise(resolve => this.later(resolve, ms));
    }

    /** Draws 0–1 over time, one frame at a time. */
    async tween(ms, draw) {
        const start = performance.now();
        while (!this.skipping && !this.reduced) {
            const now = await new Promise(requestAnimationFrame);
            this.check();
            const share = clamp((now - start) / ms, 0, 1);
            draw(share);
            if (share === 1) return;
        }
        draw(1);
    }

    /** element.animate(), already at its end when the story is being skipped. */
    play(element, frames, timing) {
        const animation = element.animate(frames, timing);
        if (this.skipping) animation.finish();
        return animation;
    }

    /** Plays the rest of the running story at once; `layer` holds animations to finish too. */
    skip(layer) {
        this.skipping = true;
        [...this.pending].forEach(entry => entry.finish());
        layer?.getAnimations({ subtree: true })
            .forEach(animation => animation.effect?.getComputedTiming().iterations !== Infinity && animation.finish());
    }

    dispose() {
        this.disposed = true;
        [...this.pending].forEach(entry => entry.fail());
        this.timers.forEach(clearTimeout);
        this.timers.clear();
    }
}
