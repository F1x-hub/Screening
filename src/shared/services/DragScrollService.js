/**
 * DragScrollService
 *
 * Every scroll container of the extension (a row of posters, a list in a modal, a
 * horizontal strip of tabs) scrolls by dragging it with the mouse: press anywhere inside,
 * move, let go. Vertical and horizontal alike; a throw carries on in one native smooth
 * scroll that also settles on a snap point.
 * The page itself is not dragged, only containers inside it.
 *
 * One listener set on `window` covers every page and every container drawn later. A drag
 * starts only after the pointer has moved a few pixels, so a plain click still clicks;
 * the click that ends a drag is swallowed, so dropping a poster does not open it.
 *
 * In a row of tabs or switch options that does not fit, the one that is pressed comes fully
 * into view: the edge of the row may have cut it.
 *
 * Left alone: a drag along an axis no container scrolls (a link or a poster pulled out of its
 * row is then dragged by the browser), touch and pen (they scroll natively), presses with a modifier key (Shift,
 * Ctrl, Alt or Meta keep text selection), form fields and editable text, canvases, frames,
 * media, explicit `draggable="true"` elements, sliders, anything whose own cursor says it
 * is dragged or resized, a press some other handler already took (`preventDefault` on
 * pointerdown or mousedown), and any subtree marked `data-drag-scroll="off"`.
 *
 * Loaded synchronously in <head> right after CursorService on every page.
 */
(function (global) {
    'use strict';

    const THRESHOLD_PX = 6;
    const STYLE_ID = 'extension-drag-scroll';
    const ACTIVE_CLASS = 'is-drag-scrolling';
    const TARGET_ATTR = 'data-drag-scrolling';
    const SKIP_SELECTOR = [
        'input', 'textarea', 'select', 'option', 'canvas', 'iframe', 'video', 'audio', 'embed', 'object',
        '[contenteditable=""]', '[contenteditable="true"]', '[contenteditable="plaintext-only"]',
        '[draggable="true"]', '[role="slider"]', '[role="scrollbar"]', '[data-drag-scroll="off"]',
    ].join(', ');
    const OWN_DRAG_CURSOR = /\b(grab|grabbing|move|[a-z]{1,2}-resize|col-resize|row-resize)\b/;
    const VELOCITY_WINDOW_MS = 80; // the speed of a throw is measured over the last moves
    const STILL_MS = 60; // a pointer that rested this long before letting go is not thrown
    const MIN_THROW_SPEED = 0.25; // px per ms
    const MAX_THROW_SPEED = 3; // px per ms
    const THROW_MS = 220; // a throw carries on by the distance its speed covers in this time
    const SETTLE_LIMIT_MS = 1200; // snapping comes back by then even if no scrollend arrives

    const scrollsAlong = (overflow) => overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay';

    function parentOf(node) {
        if (node.parentElement) return node.parentElement;
        const root = node.getRootNode?.();
        return root && root.host ? root.host : null;
    }

    function isPageScroller(element, doc) {
        return element === doc.documentElement || element === doc.body || element === doc.scrollingElement;
    }

    /** Scrollable ancestors of `start`, innermost first, with the axes each can move along. */
    function scrollableAncestors(start, view) {
        const doc = start.ownerDocument;
        const found = [];
        for (let node = start; node && node.nodeType === 1; node = parentOf(node)) {
            if (isPageScroller(node, doc)) break;
            const style = view.getComputedStyle(node);
            const x = scrollsAlong(style.overflowX) && node.scrollWidth - node.clientWidth > 1;
            const y = scrollsAlong(style.overflowY) && node.scrollHeight - node.clientHeight > 1;
            if (x || y) found.push({ element: node, x, y });
        }
        return found;
    }

    function canMove(element, axis, delta) {
        if (axis === 'x') {
            const max = element.scrollWidth - element.clientWidth;
            return delta < 0 ? element.scrollLeft < max - 0.5 : element.scrollLeft > 0.5;
        }
        const max = element.scrollHeight - element.clientHeight;
        return delta < 0 ? element.scrollTop < max - 0.5 : element.scrollTop > 0.5;
    }

    /** The container that takes a drag along `axis` by `delta`: the innermost one that can still move that way. */
    function pickContainer(candidates, axis, delta) {
        const along = candidates.filter(candidate => candidate[axis]);
        return along.find(candidate => canMove(candidate.element, axis, delta)) || along[0] || null;
    }

    function ownsItsDrag(target, view) {
        if (target.closest(SKIP_SELECTOR)) return true;
        const cursor = view.getComputedStyle(target).cursor || '';
        return OWN_DRAG_CURSOR.test(cursor);
    }

    /** The press landed on the container's own scrollbar, which keeps its native behaviour. */
    function onScrollbar(event, element) {
        if (event.target !== element || typeof element.getBoundingClientRect !== 'function') return false;
        const rect = element.getBoundingClientRect();
        const x = event.clientX - rect.left - element.clientLeft;
        const y = event.clientY - rect.top - element.clientTop;
        return x >= element.clientWidth || y >= element.clientHeight;
    }

    /** Which axes a computed `scroll-snap-type` snaps (horizontal writing assumed: inline is x). */
    function snapAxes(snapType) {
        const value = String(snapType || 'none').trim().split(/\s+/)[0];
        return {
            x: value === 'x' || value === 'inline' || value === 'both',
            y: value === 'y' || value === 'block' || value === 'both',
        };
    }

    /**
     * The snap position along `axis` nearest to `desired`, from the container's snap
     * areas (its children, or its grandchildren when no child snaps), their
     * `scroll-snap-align` and `scroll-margin`, and the container's `scroll-padding`.
     * Returns `desired` when nothing snaps.
     */
    function nearestSnap(element, axis, desired, view) {
        const horizontal = axis === 'x';
        const style = view.getComputedStyle(element);
        const px = value => parseFloat(value) || 0;
        const padStart = px(horizontal ? style.scrollPaddingLeft : style.scrollPaddingTop);
        const padEnd = px(horizontal ? style.scrollPaddingRight : style.scrollPaddingBottom);
        const viewport = horizontal ? element.clientWidth : element.clientHeight;
        const max = horizontal ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
        const current = horizontal ? element.scrollLeft : element.scrollTop;
        const box = element.getBoundingClientRect();
        const origin = (horizontal ? box.left + element.clientLeft : box.top + element.clientTop) - current;
        /*
         * Where a snap area lies in the container's scroll coordinates. Layout offsets, not
         * getBoundingClientRect: a pressed or hovered card is scaled or lifted by a transform,
         * which moves its box on screen but not its snap position.
         */
        const extentOf = (child) => {
            const offset = horizontal ? child.offsetLeft : child.offsetTop;
            const size = horizontal ? child.offsetWidth : child.offsetHeight;
            if (child.offsetParent === element) return [offset, offset + size];
            if (child.offsetParent && child.offsetParent === element.offsetParent) {
                const base = (horizontal ? element.offsetLeft + element.clientLeft : element.offsetTop + element.clientTop);
                return [offset - base, offset - base + size];
            }
            const rect = child.getBoundingClientRect();
            return horizontal ? [rect.left - origin, rect.right - origin] : [rect.top - origin, rect.bottom - origin];
        };
        const alignOf = (child) => {
            const parts = String(view.getComputedStyle(child).scrollSnapAlign || 'none').trim().split(/\s+/);
            // One value is both axes; two are block then inline.
            return parts.length > 1 ? (horizontal ? parts[1] : parts[0]) : parts[0];
        };
        let areas = Array.from(element.children);
        if (!areas.some(child => alignOf(child) !== 'none')) {
            areas = areas.flatMap(child => Array.from(child.children));
        }
        let best = desired;
        let bestDistance = Infinity;
        for (const child of areas) {
            const align = alignOf(child);
            if (align === 'none') continue;
            const childStyle = view.getComputedStyle(child);
            const [areaStart, areaEnd] = extentOf(child);
            const start = areaStart - px(horizontal ? childStyle.scrollMarginLeft : childStyle.scrollMarginTop);
            const end = areaEnd + px(horizontal ? childStyle.scrollMarginRight : childStyle.scrollMarginBottom);
            let position;
            if (align === 'start') position = start - padStart;
            else if (align === 'end') position = end - viewport + padEnd;
            else if (align === 'center') position = (start + end) / 2 - (padStart + viewport - padEnd) / 2;
            else continue;
            position = Math.min(Math.max(position, 0), max);
            const distance = Math.abs(position - desired);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = position;
            }
        }
        // The two ends are always reachable, as Chrome lets a snapped container rest there.
        for (const edge of [0, max]) {
            if (Math.abs(edge - desired) < bestDistance) {
                bestDistance = Math.abs(edge - desired);
                best = edge;
            }
        }
        return best;
    }

    function install(view = global) {
        const doc = view.document;
        if (!doc || view.__dragScrollInstalled) return null;
        view.__dragScrollInstalled = true;

        let pending = null;
        let active = null;
        let swallowClickUntil = 0;
        const now = () => (view.performance?.now ? view.performance.now() : Date.now());
        const reduceMotion = () => Boolean(view.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

        function ensureStyle() {
            if (doc.getElementById(STYLE_ID)) return;
            const style = doc.createElement('style');
            style.id = STYLE_ID;
            // Only the dragged container's subtree: restyling the whole page on every drag costs a frame.
            style.textContent = `[${TARGET_ATTR}], [${TARGET_ATTR}] * {`
                + ' cursor: var(--cursor-grabbing, grabbing) !important;'
                + ' user-select: none !important; }';
            (doc.head || doc.documentElement).append(style);
        }

        // A container still easing onto its snap point after the last drag; snapping is off until it lands.
        let settling = null;

        function freeze(element) {
            let saved;
            if (settling && settling.element === element) {
                // Pressed again before it landed: snapping is still off, keep what it was.
                saved = settling.saved;
                clearSettling();
            } else {
                saved = {
                    snap: element.style.scrollSnapType,
                    behavior: element.style.scrollBehavior,
                    snapType: view.getComputedStyle(element).scrollSnapType || 'none',
                };
            }
            element.style.scrollSnapType = 'none';
            element.style.scrollBehavior = 'auto';
            element.setAttribute(TARGET_ATTR, '');
            return saved;
        }

        function thaw(element, saved) {
            element.style.scrollSnapType = saved.snap;
            element.style.scrollBehavior = saved.behavior;
            element.removeAttribute(TARGET_ATTR);
        }

        function clearSettling() {
            if (!settling) return;
            view.clearTimeout(settling.timer);
            settling.element.removeEventListener('scrollend', settling.done);
            settling = null;
        }

        /*
         * Bringing snapping back makes Chrome jump to the nearest snap point at once, so
         * the container is first eased to that point and snapping returns only when it
         * has landed there, with nothing left to jump.
         */
        function settle(element, saved, left, top) {
            clearSettling();
            const done = () => {
                if (settling?.element !== element) return;
                clearSettling();
                thaw(element, saved);
            };
            settling = { element, saved, done, timer: view.setTimeout(done, SETTLE_LIMIT_MS) };
            element.addEventListener('scrollend', done);
            element.scrollTo?.({ left, top, behavior: reduceMotion() ? 'instant' : 'smooth' });
            const max = (axis) => (axis === 'x' ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight);
            const there = Math.abs(element.scrollLeft - Math.min(Math.max(left, 0), max('x'))) < 1
                && Math.abs(element.scrollTop - Math.min(Math.max(top, 0), max('y'))) < 1;
            if (there) done(); // no scroll happened, so no scrollend comes
        }

        /*
         * Letting go ends in one native smooth scroll, which runs off the main thread and
         * eases out by itself. A throw carries on by the distance its speed would cover;
         * a pointer that rested before letting go adds nothing. In a container with scroll
         * snapping the scroll ends on the snap point nearest to where it would stop.
         */
        function release(drag) {
            const element = drag.element;
            element.removeAttribute(TARGET_ATTR);
            const releasedAt = now();
            const recent = drag.samples.filter(sample => releasedAt - sample.t <= VELOCITY_WINDOW_MS);
            let dx = 0;
            let dy = 0;
            if (!reduceMotion() && recent.length >= 2 && releasedAt - drag.lastTime <= STILL_MS) {
                const first = recent[0];
                const span = Math.max(drag.lastTime - first.t, 8);
                const throwOf = (from, to) => {
                    const speed = Math.max(-MAX_THROW_SPEED, Math.min(MAX_THROW_SPEED, (from - to) / span));
                    return Math.abs(speed) < MIN_THROW_SPEED ? 0 : speed * THROW_MS;
                };
                if (drag.x) dx = throwOf(first.x, drag.lastX);
                if (drag.y) dy = throwOf(first.y, drag.lastY);
            }
            let left = element.scrollLeft + dx;
            let top = element.scrollTop + dy;
            const snap = snapAxes(drag.saved.snapType);
            if (snap.x) left = nearestSnap(element, 'x', left, view);
            if (snap.y) top = nearestSnap(element, 'y', top, view);
            if (!snap.x && !snap.y) {
                thaw(element, drag.saved);
                if (dx || dy) element.scrollTo?.({ left, top, behavior: 'smooth' });
                return;
            }
            settle(element, drag.saved, left, top);
        }

        function begin(event, axis, delta) {
            const candidate = pickContainer(pending.candidates, axis, delta);
            if (!candidate) {
                pending = null;
                return;
            }
            const element = candidate.element;
            ensureStyle();
            active = {
                element,
                pointerId: pending.pointerId,
                x: candidate.x,
                y: candidate.y,
                // Measured from the press, so the content stays under the pointer.
                startX: pending.x,
                startY: pending.y,
                scrollLeft: element.scrollLeft,
                scrollTop: element.scrollTop,
                saved: freeze(element),
                samples: [],
                lastX: event.clientX,
                lastY: event.clientY,
                lastTime: now(),
            };
            pending = null;
            doc.documentElement.classList.add(ACTIVE_CLASS);
            view.getSelection?.()?.removeAllRanges?.();
            try { element.setPointerCapture?.(active.pointerId); } catch { /* the pointer is already gone */ }
        }

        function move(event) {
            const drag = active;
            if (drag.x) drag.element.scrollLeft = drag.scrollLeft - (event.clientX - drag.startX);
            if (drag.y) drag.element.scrollTop = drag.scrollTop - (event.clientY - drag.startY);
            drag.lastX = event.clientX;
            drag.lastY = event.clientY;
            drag.lastTime = now();
            drag.samples.push({ x: event.clientX, y: event.clientY, t: drag.lastTime });
            if (drag.samples.length > 12) drag.samples.shift();
        }

        function finish(event, cancelled) {
            const drag = active;
            active = null;
            doc.documentElement.classList.remove(ACTIVE_CLASS);
            try { drag.element.releasePointerCapture?.(drag.pointerId); } catch { /* already released */ }
            if (cancelled) {
                thaw(drag.element, drag.saved);
                return;
            }
            // The click that follows this pointerup belongs to the drag, not to what lies under it.
            swallowClickUntil = now() + 400;
            release(drag);
        }

        view.addEventListener('pointerdown', (event) => {
            pending = null;
            if (active) return;
            if (event.pointerType !== 'mouse' || event.button !== 0) return;
            if (event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
            const target = event.composedPath?.()[0] || event.target;
            if (!target || target.nodeType !== 1 || ownsItsDrag(target, view)) return;
            const candidates = scrollableAncestors(target, view);
            if (!candidates.length || onScrollbar(event, candidates[0].element)) return;
            pending = {
                pointerId: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                candidates,
            };
        });

        // A handler that takes the press on mousedown (a cropper, a game piece) keeps it.
        view.addEventListener('mousedown', (event) => {
            if (pending && event.defaultPrevented) pending = null;
        });

        view.addEventListener('pointermove', (event) => {
            if (active) {
                if (event.pointerId !== active.pointerId) return;
                if ((event.buttons & 1) === 0) {
                    finish(event, false);
                    return;
                }
                event.preventDefault();
                move(event);
                return;
            }
            if (!pending || event.pointerId !== pending.pointerId) return;
            if ((event.buttons & 1) === 0) {
                pending = null;
                return;
            }
            const dx = event.clientX - pending.x;
            const dy = event.clientY - pending.y;
            const horizontal = Math.abs(dx) >= Math.abs(dy);
            pending.axis = horizontal ? 'x' : 'y';
            if (Math.hypot(dx, dy) < THRESHOLD_PX) return;
            begin(event, pending.axis, horizontal ? dx : dy);
            if (active) {
                event.preventDefault();
                move(event);
            }
        }, { passive: false });

        view.addEventListener('pointerup', (event) => {
            if (active && event.pointerId === active.pointerId) finish(event, false);
            pending = null;
        });
        view.addEventListener('pointercancel', (event) => {
            if (active && event.pointerId === active.pointerId) finish(event, true);
            pending = null;
        });

        // Images and links are natively draggable; inside a scroll container the press scrolls instead. A drag
        // no container can follow stays native: a film pulled out of its row, up or down, can be given to the mascot.
        view.addEventListener('dragstart', (event) => {
            if (pending?.axis && !pending.candidates.some(candidate => candidate[pending.axis])) pending = null;
            if (pending || active) event.preventDefault();
        }, true);

        view.addEventListener('click', (event) => {
            if (swallowClickUntil && now() <= swallowClickUntil) {
                swallowClickUntil = 0;
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        }, true);
        // A click that never comes (released outside the window) must not eat a later one.
        view.addEventListener('pointerdown', () => { swallowClickUntil = 0; }, true);

        view.addEventListener('click', (event) => {
            event.target.closest('.tabs > *, .segmented--scroll > *')?.scrollIntoView({
                block: 'nearest', inline: 'nearest', container: 'nearest', behavior: reduceMotion() ? 'instant' : 'smooth',
            });
        });

        view.addEventListener('blur', () => {
            pending = null;
            if (active) finish(null, true);
        });

        return {
            get dragging() { return Boolean(active); },
        };
    }

    const api = { install, scrollableAncestors, pickContainer, snapAxes, nearestSnap, THRESHOLD_PX, ACTIVE_CLASS };
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        global.DragScrollService = api;
        install(global);
    }
})(typeof window !== 'undefined' ? window : globalThis);
