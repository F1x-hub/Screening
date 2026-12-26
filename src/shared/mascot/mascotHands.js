// What hands do to Popcorn: press, hold, drag, throw, stroke, startle, hover. The body and the scripts do the rest.
import { throwOf } from './mascotGames.js';

const HOLD_MS = 300; // a press that long squeezes him like a spring
const DRAG_PX = 6; // a press that moves this far takes him

export function createHands({ stage, body, life, games, pointer, opt, ui, wake }) {
    const { hit } = stage,
        { M } = body,
        H = {};
    let press = null,
        hist = [],
        clicks = [],
        hold = 0,
        off = 0,
        side = 0,
        travel = 0,
        turns = [],
        sample = [0, 0, 0],
        pass = null;

    const page = new AbortController(),
        on = (target, type, fn, o = {}) => target.addEventListener(type, fn, { signal: page.signal, ...o });
    const playing = () => games.name === 'catch' || games.name === 'seek';

    // ---------- where the pointer is ----------
    function moved(e) {
        const now = performance.now(),
            dt = now - sample[0];
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        pointer.inside = true;
        pointer.moved = pointer.active = now;
        if (dt > 60) {
            // the speed over a longer step than one event: a single jump of a slow mouse is not a rush
            pointer.speed = (Math.hypot(e.clientX - sample[1], e.clientY - sample[2]) / dt) * 1000;
            const was = Math.hypot(sample[1] - M.x, sample[2] - M.y);
            sample = [now, e.clientX, e.clientY];
            if (dt < 250 && pointer.speed > 2600 && was > 240 && body.near(120)) life.boo();
        }
        if (press) dragged(e);
        else life.makeWay();
        wake(M.mode === 'hang' || press ? 0 : 30);
    }
    on(document, 'pointermove', moved, { passive: true, capture: true });
    // A card being dragged sends no pointer events; its own ones carry the place.
    for (const type of ['dragenter', 'dragover'])
        on(
            document,
            type,
            e => {
                pointer.x = e.clientX;
                pointer.y = e.clientY;
                pointer.inside = true;
                pointer.active = performance.now();
            },
            { passive: true, capture: true }
        );
    on(document.documentElement, 'pointerleave', () => {
        pointer.inside = false;
    });
    for (const type of ['keydown', 'wheel', 'pointerdown'])
        on(
            document,
            type,
            () => {
                pointer.active = performance.now();
                if (M.mode === 'sleep') wake();
            },
            { passive: true, capture: true }
        );
    // While he hangs on the pointer a press shakes him off.
    on(
        document,
        'pointerdown',
        () => {
            if (M.mode === 'hang') letGo();
        },
        { capture: true }
    );
    function letGo() {
        life.drop();
        body.release(M.bvx * 0.5, Math.min(-160, M.bvy * 0.4), true);
        wake();
    }

    // ---------- press ----------
    on(hit, 'mousedown', e => e.preventDefault()); // the field someone types in keeps its focus
    on(hit, 'pointerdown', e => {
        if (games.name === 'seek') {
            if (e.button === 0) {
                games.found();
                wake();
            }
            return;
        }
        if (e.button !== 0 || press || playing()) return;
        hit.setPointerCapture(e.pointerId);
        ui.closeMenu();
        ui.more(false);
        press = {
            x: e.clientX,
            y: e.clientY,
            gx: (e.clientX - M.x) / body.cell(),
            gy: (e.clientY - M.y) / body.cell(),
            held: false,
            squeeze: false
        };
        hist = [[performance.now(), e.clientX, e.clientY]];
        clearTimeout(hold);
        hold = setTimeout(() => {
            if (!press || press.held || opt.still || !M.on || playing()) return;
            life.drop();
            body.squeeze();
            press.squeeze = true;
            wake();
        }, HOLD_MS);
        wake();
    });
    function dragged(e) {
        hist.push([performance.now(), e.clientX, e.clientY]);
        if (hist.length > 12) hist.shift();
        if (press.held || Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX) return;
        clearTimeout(hold);
        press.held = true;
        games.dropBall();
        life.drop();
        body.grab(0, press.gy * body.cell());
        hit.classList.add('held');
        clicks = [];
    }
    function released(e) {
        if (!press) return;
        clearTimeout(hold);
        const p = press;
        press = null;
        hit.classList.remove('held');
        wake();
        if (p.held) {
            const [vx, vy] = throwOf(hist),
                slow = performance.now() - hist[hist.length - 1][0] > 120;
            body.release(slow ? 0 : vx, slow ? 0 : vy);
        } else if (p.squeeze) {
            clicks = [];
            body.spring();
        } else if (e.type === 'pointerup') clicked(p);
    }
    on(hit, 'pointerup', released);
    on(hit, 'pointercancel', released);
    on(hit, 'lostpointercapture', released);
    function clicked(p) {
        const now = performance.now();
        clicks = clicks.filter(t => now - t < 1600);
        const quick = clicks.length && now - clicks[clicks.length - 1] < 330;
        clicks.push(now);
        if (clicks.length >= 7) {
            clicks = [];
            life.knock();
        } else if (clicks.length === 4) life.annoy();
        else if (clicks.length === 2 && quick) life.trick();
        else if (clicks.length === 1 || !quick) life.poke(p.gy > -6 ? 'feet' : p.gy < -15 ? 'head' : 'body');
    }

    // ---------- the pointer over him ----------
    on(hit, 'pointermove', e => {
        if (press || playing()) return;
        const dx = e.movementX;
        if (!dx) return;
        // Back and forth over him is a stroke.
        const now = performance.now(),
            sg = Math.sign(dx);
        travel += Math.abs(dx);
        if (sg !== side) {
            if (side && travel > 9) turns.push(now);
            side = sg;
            travel = 0;
        }
        turns = turns.filter(t => now - t < 1000);
        if (turns.length >= 3) {
            life.pet();
            ui.more(false);
        }
    });
    function over(is) {
        clearTimeout(off);
        if (is) {
            if (!pointer.over) {
                pointer.over = true;
                life.attend();
                wake();
            }
            if (!playing() && !press) ui.more(true);
        } else
            off = setTimeout(() => {
                pointer.over = false;
                ui.more(false);
            }, 450);
    }
    on(hit, 'pointerenter', () => over(true));
    on(hit, 'pointerleave', () => over(false));
    H.over = over;
    on(hit, 'contextmenu', e => {
        e.preventDefault();
        if (!playing()) ui.openMenu();
    });

    /** Before the body moves: he follows the hand; and when he may not be pressed the page under him may. */
    H.step = () => {
        if (press?.held && M.mode === 'held') {
            M.x = pointer.x - press.gx * body.cell();
            M.y = pointer.y - press.gy * body.cell();
        }
        if (life.mayHang()) life.hang();
        if (M.mode === 'hang' && (M.t > 2600 || (pointer.speed > 2600 && M.t > 300) || !pointer.inside)) letGo();
        const through = M.mode === 'hang' || games.name === 'catch' || M.alpha < 0.5;
        if (through !== pass) {
            pass = through;
            hit.style.pointerEvents = through ? 'none' : '';
        }
    };
    H.held = () => !!press?.held;
    H.destroy = () => {
        page.abort();
        clearTimeout(hold);
        clearTimeout(off);
    };
    return H;
}
