/**
 * PressService
 *
 * Whatever can be pressed answers the press: it sinks under the pointer at once and comes back when
 * it is let go. Both run off the main thread, so a slow click handler does not hold the answer, and
 * a tap shorter than the way down still shows all of it.
 *
 * - A control shrinks by 4 %, but never by more than 6px: a wide row or a card must not jump.
 *   `data-press="lively"` (the heart, ratings, achievements) sinks twice as deep and springs back.
 * - A stretched link (`.card-link`, `.mc-title-link`) presses the card it covers.
 * - The icon of a switch that a click has turned on pops, also when the page drew the switch anew.
 * - Let go in the ring the shrunk control has left, a press still counts: the browser would give
 *   that click to the parent.
 *
 * Left alone: the keyboard, disabled controls and everything in `data-press="off"` (the player, game
 * boards). Under reduced motion a control only dims.
 *
 * Loaded synchronously in <head> right after DragScrollService on every page.
 */
(function (global) {
    'use strict';

    const CONTROL = 'button, summary, a[href], label:has(input:is([type="checkbox"], [type="radio"])), [role="button"], '
        + '[role="tab"], [role="option"], [role^="menuitem"], [role="switch"], [role="radio"], [role="checkbox"]';
    const STRETCHED = '.card-link, .mc-title-link';
    const DISABLED = ':disabled, [aria-disabled="true"], [data-press="off"] *';
    /** A switch that is on; the card menus carry the last four. */
    const ON = '[aria-pressed="true"], [aria-checked="true"], [data-is-favorite="true"], [data-is-watching="true"], '
        + '[data-is-watched="true"], [data-is-in-watchlist="true"]';
    const PLAIN = { shrink: 0.04, limit: 6, down: 60, up: { duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' } };
    const LIVELY = {
        shrink: 0.08, limit: 12, down: 70,
        up: { duration: 460, easing: 'linear(0, 0.5 12%, 1.12 30%, 1.06 42%, 0.98 58%, 1.01 76%, 1)' }
    };
    /** Taller things (cards, pictures) keep their brightness. */
    const DIM_LIMIT = 96;
    const POP = 'press-pop';

    const isLively = control => control.dataset.press === 'lively';
    const isStill = view => view.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isInside = (box, { clientX: x, clientY: y }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

    /** Lets an icon jump out as it changes: a heart that was given, a star that filled. */
    function pop(node, { lively = false, delay = 0 } = {}) {
        const view = node?.ownerDocument.defaultView;
        if (!view || isStill(view)) return;
        if (lively) {
            node.animate([{ scale: 0.6 }, { scale: 1.28, offset: 0.32 }, { scale: 0.94, offset: 0.58 }, { scale: 1.03, offset: 0.78 }, { scale: 1 }],
                { id: POP, duration: 460, delay, fill: 'backwards' });
        } else {
            node.animate([{ scale: 0.8 }, { scale: 1 }], { id: POP, duration: 180, delay, fill: 'backwards', easing: PLAIN.up.easing });
        }
    }

    /** The mark that shows a switch is on: its last icon, unless the page makes it pop itself. */
    function popMark(control) {
        const mark = [...control.querySelectorAll('svg')].at(-1);
        if (mark && !mark.getAnimations().some(({ id }) => id === POP)) pop(mark, { lively: isLively(control) });
    }

    function install(view = global) {
        const doc = view.document;
        if (!doc || view.__pressInstalled) return;
        view.__pressInstalled = true;
        const listen = (type, listener) => view.addEventListener(type, listener, { capture: true, passive: type !== 'click' });
        let pressed = null;
        let missed = null; // the control whose click is about to go to its parent

        const release = () => {
            if (!pressed) return;
            const { surface, down, sunk, kind } = pressed;
            pressed = null;
            const rise = () => {
                surface.animate([sunk, {}], isStill(view) ? 0 : kind.up);
                down.cancel();
            };
            if (down.playState === 'finished') rise();
            else down.onfinish = rise;
        };

        listen('pointerdown', event => {
            release();
            missed = null;
            const control = event.button === 0 && event.isPrimary && event.target.closest?.(CONTROL);
            if (!control || control.matches(DISABLED)) return;
            const surface = (control.matches(STRETCHED) && control.offsetParent) || control;
            const box = surface.getBoundingClientRect();
            const kind = isLively(control) ? LIVELY : PLAIN;
            const still = isStill(view);
            const sunk = {
                scale: still ? 1 : 1 - Math.min(kind.shrink, kind.limit / Math.max(box.width, box.height)),
                opacity: view.getComputedStyle(surface).opacity * (box.height > DIM_LIMIT ? 1 : 0.85)
            };
            const down = surface.animate(sunk, { duration: still ? 0 : kind.down, easing: 'ease-out', fill: 'forwards' });
            pressed = { control, surface, box, kind, sunk, down };
        });
        listen('pointerup', event => {
            if (!pressed) return;
            const { control, surface, box } = pressed;
            if (!control.contains(event.target) && isInside(box, event) && !isInside(surface.getBoundingClientRect(), event)) missed = control;
            release();
        });
        // A drag that has begun (DragScrollService takes the pointer) is not a press any more.
        for (const type of ['pointercancel', 'gotpointercapture', 'dragstart', 'blur']) listen(type, release);

        listen('click', event => {
            if (missed && !missed.contains(event.target)) {
                const control = missed;
                missed = null;
                event.preventDefault();
                event.stopImmediatePropagation();
                control.dispatchEvent(new view.MouseEvent('click', event));
                return;
            }
            const control = event.detail && event.target.closest?.(CONTROL);
            if (!control || control.matches(ON)) return;
            // After the page has answered the click, before the next frame.
            view.requestAnimationFrame(() => {
                const now = control.isConnected ? control : doc.elementFromPoint(event.clientX, event.clientY)?.closest(CONTROL);
                if (now?.matches(ON) && now.dataset.action === control.dataset.action) popMark(now);
            });
        });
    }

    const api = { install, pop };
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        global.PressService = api;
        install(global);
    }
})(typeof window !== 'undefined' ? window : globalThis);
