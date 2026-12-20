/**
 * New Year season: the aurora's painter.
 *
 * The curtains are computed pixel by pixel, 24 times a second. That work runs in a
 * worker, on a canvas handed over with transferControlToOffscreen, so the page's own
 * thread only sends the time of the next frame. This file is both halves: a page loads
 * it as a script and gets `NyAurora`, and the same file is started as the worker.
 *
 * If the worker cannot start or fails, the same painter runs on the page instead.
 */
(function (g) {
    'use strict';

    /* The noise table comes from the page (art.js owns the seeded generator). */
    function painter(canvas, o, table) {
        const w = o.w, h = o.h;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        const img = ctx.createImageData(w, h), d = img.data;
        const noise = x => {
            const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f), a = table[i & 2047];
            return a + (table[(i + 1) & 2047] - a) * u;
        };
        const fbm = x => noise(x) * 0.58 + noise(x * 2.13 + 11.3) * 0.29 + noise(x * 4.37 + 37.1) * 0.13;
        const cur = o.curtains.map(c => {
            const fall = new Float32Array(h * 2), tone = new Float32Array(h * 2);
            const tail = h * c.tail, sharp = h * c.sharp;
            for (let i = 0; i < h * 2; i++) {
                const dd = i - h;
                fall[i] = dd > 0 ? Math.exp(-(dd * dd) / (2 * sharp * sharp)) : Math.exp(dd / tail);
                tone[i] = Math.min(1, Math.max(0, -dd / (tail * 1.15)));
            }
            return Object.assign({}, c, { fall, tone, base: new Float32Array(w), amp: new Float32Array(w) });
        });
        const RR = new Float32Array(w * h), GG = new Float32Array(w * h), BB = new Float32Array(w * h);
        const alpha = o.alpha == null ? 1 : o.alpha;

        return function frame(t) {
            RR.fill(0); GG.fill(0); BB.fill(0);
            for (let n = 0; n < cur.length; n++) {
                const c = cur[n];
                for (let x = 0; x < w; x++) {
                    const u = x / w;
                    c.base[x] = h * (c.y + c.wave * (fbm(u * c.f + t * c.s + c.o) - 0.5) * 2);
                    const ray = 0.55 + fbm(u * c.rf + t * c.rs + c.o * 3) * 0.9;
                    const sweep = fbm(u * 1.3 - t * c.ss + c.o * 2);
                    c.amp[x] = ray * (0.1 + sweep * sweep * sweep * 3.2) * c.gain;
                }
                const lo = c.low, hi = c.high;
                for (let y = 0; y < h; y++) {
                    const row = y * w;
                    for (let x = 0; x < w; x++) {
                        const idx = (y - c.base[x] | 0) + h;
                        if (idx < 0 || idx >= h * 2) continue;
                        const v = c.fall[idx] * c.amp[x];
                        if (v < 0.004) continue;
                        const m = c.tone[idx], p = row + x;
                        RR[p] += v * (lo[0] + (hi[0] - lo[0]) * m);
                        GG[p] += v * (lo[1] + (hi[1] - lo[1]) * m);
                        BB[p] += v * (lo[2] + (hi[2] - lo[2]) * m);
                    }
                }
            }
            for (let p = 0, q = 0; p < w * h; p++, q += 4) {
                const r = RR[p], gr = GG[p], b = BB[p];
                const m = r > gr ? (r > b ? r : b) : (gr > b ? gr : b);
                if (m < 0.003) { d[q + 3] = 0; continue; }
                d[q] = r / m * 255;
                d[q + 1] = gr / m * 255;
                d[q + 2] = b / m * 255;
                d[q + 3] = (m > 1 ? 1 : m) * 255 * alpha;
            }
            ctx.putImageData(img, 0, 0);
        };
    }

    /* ---------- Worker half: one painter per canvas it was handed ---------- */

    if (typeof g.document === 'undefined') {
        const painters = new Map();
        g.onmessage = event => {
            const m = event.data;
            if (m.canvas) painters.set(m.id, painter(m.canvas, m.o, m.table));
            else if (m.drop) painters.delete(m.id);
            else {
                painters.get(m.id)?.(m.t);
                g.postMessage({ done: m.id });
            }
        };
        return;
    }

    /* ---------- Page half ---------- */

    const PATH = 'src/shared/seasonal/newyear/aurora.js';
    let worker = null, failed = false, nextId = 0;
    /* id → switch that aurora to painting on the page. */
    const remote = new Map();
    /* id → notified when the worker finishes painting a frame (backpressure). */
    const onDone = new Map();
    /* A canvas given to the worker cannot be drawn on again: its place is taken by a copy. */
    const spent = new WeakSet(), replaced = new WeakMap();

    function getWorker() {
        if (worker || failed) return worker;
        try {
            worker = new Worker(g.chrome?.runtime?.getURL ? g.chrome.runtime.getURL(PATH) : '/' + PATH);
            worker.onmessage = event => {
                const id = event.data?.done;
                if (id) onDone.get(id)?.();
            };
            worker.onerror = () => {
                failed = true;
                worker.terminate();
                worker = null;
                onDone.clear();
                remote.forEach(toPage => toPage());
                remote.clear();
            };
        } catch {
            failed = true;
            worker = null;
        }
        return worker;
    }

    function usable(asked) {
        const canvas = replaced.get(asked) || asked;
        if (!spent.has(canvas)) return canvas;
        const copy = canvas.cloneNode(false);
        canvas.replaceWith(copy);
        replaced.set(asked, copy);
        return copy;
    }

    /**
     * Returns `frame(t)`, which paints the aurora at time `t`, and `frame.release()`.
     */
    function create(asked, o, table) {
        let canvas = usable(asked);
        const w = canvas.transferControlToOffscreen ? getWorker() : null;
        if (!w) return Object.assign(painter(canvas, o, table), { release() {} });

        const id = ++nextId;
        let local = null, lastT = null, released = false, busy = false, queuedT = null;
        canvas.width = o.w;
        canvas.height = o.h;
        const offscreen = canvas.transferControlToOffscreen();
        spent.add(canvas);
        w.postMessage({ id, canvas: offscreen, o, table }, [offscreen]);
        onDone.set(id, () => {
            busy = false;
            if (released || local || queuedT == null || !worker) return;
            const next = queuedT;
            queuedT = null;
            busy = true;
            worker.postMessage({ id, t: next });
        });
        remote.set(id, () => {
            if (released) return;
            busy = false;
            queuedT = null;
            canvas = usable(asked);
            local = painter(canvas, o, table);
            if (lastT != null) local(lastT);
        });

        return Object.assign(t => {
            lastT = t;
            if (local) { local(t); return; }
            if (busy) { queuedT = t; return; }
            busy = true;
            w.postMessage({ id, t });
        }, {
            release() {
                released = true;
                onDone.delete(id);
                if (remote.delete(id)) w.postMessage({ id, drop: true });
                retireSoon();
            }
        });
    }

    /* A worker left with no aurora ends; a theme switch, which releases and creates at once, keeps it. */
    let retireTimer = 0;
    function retireSoon() {
        clearTimeout(retireTimer);
        retireTimer = setTimeout(() => {
            if (!worker || remote.size) return;
            worker.terminate();
            worker = null;
        }, 5000);
    }

    g.NyAurora = { create };
})(self);
