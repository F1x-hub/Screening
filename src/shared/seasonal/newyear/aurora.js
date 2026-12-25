/**
 * New Year season: the aurora's painter.
 *
 * The curtains are computed pixel by pixel on a small canvas, which the browser scales
 * up. The season's worker (sky.js) loads this file and calls the painter for the page's
 * sky and for the Home sign.
 */
(function (g) {
    'use strict';

    const DARK = [
        { y: 0.62, wave: 0.26, f: 2.1, s: 0.035, o: 0.3, rf: 22, rs: 0.07, ss: 0.02, tail: 0.34, sharp: 0.05, gain: 0.72, low: [0.22, 0.95, 0.66], high: [0.22, 0.4, 0.95] },
        { y: 0.4, wave: 0.24, f: 1.5, s: -0.025, o: 2.1, rf: 16, rs: -0.055, ss: 0.016, tail: 0.34, sharp: 0.055, gain: 0.54, low: [0.26, 0.78, 0.92], high: [0.62, 0.26, 0.92] },
        { y: 0.78, wave: 0.14, f: 3.1, s: 0.05, o: 4.7, rf: 30, rs: 0.1, ss: 0.03, tail: 0.2, sharp: 0.035, gain: 0.34, low: [0.4, 0.95, 0.74], high: [0.16, 0.6, 0.8] }
    ];
    const LIGHT = [
        { y: 0.74, wave: 0.1, f: 1.5, s: 0.03, o: 0.3, rf: 15, rs: 0.05, ss: 0.018, tail: 0.6, sharp: 0.12, gain: 0.5, low: [0.45, 0.72, 1], high: [0.72, 0.62, 1] },
        { y: 0.5, wave: 0.14, f: 1.1, s: -0.02, o: 2.1, rf: 11, rs: -0.04, ss: 0.014, tail: 0.5, sharp: 0.14, gain: 0.34, low: [0.98, 0.72, 0.8], high: [0.7, 0.8, 1] }
    ];

    /* Returns frame(t), which paints the aurora at time `t`. `table` is 2048 random numbers. */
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

    g.NyAurora = { painter, DARK, LIGHT };
})(self);
