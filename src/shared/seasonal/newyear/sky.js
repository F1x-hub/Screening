/**
 * New Year season: everything that moves in the air, drawn in a worker.
 *
 * The page (fx.js) hands its canvases over and then only says what happens to it: a
 * scroll, the pointer, a card with snow on it that came, moved or left. Falling snow,
 * the northern lights, Santa's flight, fireworks and sparks are drawn here on the
 * worker's own frames, so they never take a moment from scrolling and clicks, and a
 * busy page never stops them.
 *
 * The snow on cards is drawn by the page, which it scrolls with, but its height is kept
 * here: flakes land on it, the pointer brushes it, a flung page shakes it off. Changed
 * heights go back in batches; while the page scrolls only the ones that lost snow do.
 *
 * Coordinates of cards are the document's, everything in the air is the window's.
 */
(function (g) {
    'use strict';

    g.importScripts('art.js', 'aurora.js', 'sleigh.js');

    const A = g.NyArt;
    const TAU = Math.PI * 2;
    const { sprite, dot: dotSprite, glow: glowSprite, core: coreSprite, glint: glintSprite } = A.sprites;
    const R = A.rng(1234);

    /* Where snow may slip off a fir in the margins, in wing coordinates (272 x 1124). */
    const WING_DUMPS = {
        left: [[186, 534, 88], [40, 164, 172], [158, 862, 50]],
        right: [[96, 404, 100], [242, 284, 156], [156, 784, 60]]
    };

    let W = 0, H = 0, wing = 0, dpr = 1, column = 3;
    let light = false, lite = false;
    let sky = {}, ctx = null, SP = null;

    /* ---------- Pictures ---------- */

    const bokehSprite = c => sprite(64, (x, s) => {
        const gr = x.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2);
        gr.addColorStop(0, 'rgba(' + c + ',0.9)');
        gr.addColorStop(0.5, 'rgba(' + c + ',0.6)');
        gr.addColorStop(1, 'rgba(' + c + ',0)');
        x.fillStyle = gr;
        x.fillRect(0, 0, s, s);
    });

    function crystalPath(x, s) {
        const r = s * 0.46, m = s / 2;
        x.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = i * Math.PI / 3, ux = Math.cos(a), uy = Math.sin(a);
            x.moveTo(m, m);
            x.lineTo(m + ux * r, m + uy * r);
            [[0.42, 0.3], [0.72, 0.24]].forEach(p => {
                const bx = m + ux * r * p[0], by = m + uy * r * p[0];
                [1, -1].forEach(d => {
                    const b = a + d * Math.PI / 3;
                    x.moveTo(bx, by);
                    x.lineTo(bx + Math.cos(b) * r * p[1], by + Math.sin(b) * r * p[1]);
                });
            });
        }
        x.stroke();
    }

    /* Painted at less than twice the size it is drawn at: shrunk further, its thin arms break into dots. */
    const crystalSprite = (c, size) => sprite(size, (x, s) => {
        const width = 0.6 + s * 0.038;
        x.lineCap = 'round';
        x.strokeStyle = 'rgba(' + c + ',0.22)';
        x.lineWidth = width * 2.4;
        crystalPath(x, s);
        x.strokeStyle = 'rgba(' + c + ',1)';
        x.lineWidth = width;
        crystalPath(x, s);
    });

    const FIRE = ['255,214,130', '255,120,120', '140,215,255', '190,150,255', '150,240,190', '255,255,245'];
    let fireSprites = null, fireGlows = null;

    /* ---------- Falling snow in three depths ---------- */

    const flakes = [];
    function seedFlakes() {
        flakes.length = 0;
        const area = A.clamp((W * H) / (1920 * 1080), 0.3, 1.25) * (lite ? 0.5 : 1);
        const make = (kind, zA, zB, sA, sB, aA, aB, fA, fB) => {
            const z = A.lerp(zA, zB, R());
            flakes.push({
                kind, z,
                x: R() * (W + 200) - 100, y: R() * H, py: 0,
                s: A.lerp(sA, sB, R()), a: A.lerp(aA, aB, R()), fall: A.lerp(fA, fB, R()),
                ph: R() * TAU, fq: 0.5 + R() * 1.1, sw: 6 + R() * 18 * (0.4 + z),
                rot: R() * TAU, rv: (R() - 0.5) * 1.6, tp: R() * TAU, tv: 0.5 + R() * 1.2,
                ex: 0, ey: 0
            });
        };
        for (let i = 0; i < 150 * area; i++) make(0, 0.06, 0.3, 1, 2, 0.22, 0.55, 20, 40);
        for (let i = 0; i < 90 * area; i++) make(1, 0.42, 0.72, 2.2, 4, 0.55, 0.9, 46, 82);
        for (let i = 0; i < 26 * area; i++) make(2, 0.5, 0.86, 10, 19, 0.5, 0.92, 50, 84);
        for (let i = 0; i < 14 * area; i++) make(3, 0.95, 1.25, 9, 20, 0.08, 0.2, 120, 190);
    }

    function drawFlake(f, dt, wind, pSpeed) {
        f.py = f.y;
        f.x += (wind * (0.22 + f.z) + Math.sin(t * f.fq + f.ph) * f.sw + f.ex) * dt;
        f.y += (f.fall + f.ey - scrollV * (0.02 + 0.15 * f.z)) * dt;
        if (P.seen) {
            const dx = f.x - P.x, dy = f.y - P.y, d2 = dx * dx + dy * dy, RR = 170;
            if (d2 < RR * RR) {
                const d = Math.sqrt(d2) + 0.01, q = 1 - d / RR, push = q * q * (70 + pSpeed * 0.65);
                f.ex += (dx / d * push + P.vx * q * 0.55) * dt * (0.5 + f.z);
                f.ey += (dy / d * push + P.vy * q * 0.55) * dt * (0.5 + f.z);
            }
        }
        const damp = Math.exp(-dt * 1.5);
        f.ex *= damp;
        f.ey *= damp;
        if (f.x < -80) f.x += W + 160;
        else if (f.x > W + 80) f.x -= W + 160;
        if (f.y > H + 40 || f.y < -120) {
            f.y = f.y > 0 ? -20 - R() * 50 : H + 20;
            f.py = f.y;
            f.x = R() * (W + 160) - 80;
        }
        /* Mid-depth flakes can land. */
        if (f.z > 0.4 && f.z < 0.9 && f.y > f.py) land(f);

        ctx.globalAlpha = f.a;
        if (f.kind === 2) {
            f.rot += f.rv * dt;
            const c = Math.cos(f.rot), sn = Math.sin(f.rot), sy = 0.45 + 0.55 * Math.abs(Math.cos(t * f.tv + f.tp));
            ctx.setTransform(c, sn, -sn * sy, c * sy, f.x, f.y);
            ctx.drawImage(f.s < 13 ? SP.crystalet : SP.crystal, -f.s / 2, -f.s / 2, f.s, f.s);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
        } else {
            ctx.drawImage(f.kind === 3 ? SP.bokeh : SP.dot, f.x - f.s / 2, f.y - f.s / 2, f.s, f.s);
        }
    }

    /* ---------- Snow lying on cards ---------- */

    /* id → { x, y: its top left corner in the document, w, l, r: the part a sideways row shows,
       h, cap: snow and its most in every column, vx, vy: the corner in the window }. */
    const piles = new Map();
    let creepT = 0, heldUntil = 0, calm = true;

    function land(f) {
        for (const s of piles.values()) {
            if (!s.on || f.x < s.vx || f.x > s.vx + s.w || f.x < s.vl || f.x > s.vr || f.y < s.vy - 22 || f.py > s.vy + 2) continue;
            const c = (f.x - s.vx) / column | 0;
            if (c < 0 || c >= s.h.length) continue;
            const top = s.vy - s.h[c];
            if (f.py > top || f.y < top) continue;
            if (s.h[c] < s.cap[c]) deposit(s, c, f.kind === 2 ? 1.5 : 0.8);
            f.y = -20 - R() * 60;
            f.py = f.y;
            f.x = R() * (W + 160) - 80;
            return;
        }
    }

    function deposit(s, c, amount) {
        for (let k = -2; k <= 2; k++) {
            const i = c + k;
            if (i < 0 || i >= s.h.length) continue;
            s.h[i] = Math.min(s.cap[i], s.h[i] + amount * (k === 0 ? 1 : Math.abs(k) === 1 ? 0.62 : 0.26));
        }
        s.grown += amount;
    }

    function shed(s, power, vy, keep) {
        const n = s.h.length;
        for (let i = Math.min(n, 2 + n * power * 0.5 | 0); i > 0; i--) {
            const c = R() * n | 0;
            const take = Math.min(s.h[c] - s.cap[c] * (keep || 0), (0.5 + R() * 2.4) * (0.4 + power * 2));
            if (take <= 0.05) continue;
            s.h[c] -= take;
            s.shaken = true;
            if (R() < 0.7) emit(s.vx + c * column, s.vy - s.h[c] - 1, (R() - 0.5) * 70, A.clamp(vy, -260, 260) * 0.2 - R() * 40, 0.9 + R() * 1.1, 1.3 + R() * 2.2, 0);
        }
    }

    /* The cursor brushes snow off. */
    function brush(s, pSpeed) {
        if (P.y < s.vy - 28 || P.y > s.vy + 12 || P.x < s.vx - 16 || P.x > s.vx + s.w + 16) return;
        const at = (P.x - s.vx) / column, reach = 11;
        for (let c = Math.max(0, at - reach | 0); c < Math.min(s.h.length, at + reach); c++) {
            const q = 1 - Math.abs(c - at) / reach;
            if (q <= 0) continue;
            const take = Math.min(s.h[c], q * q * (0.5 + pSpeed * 0.012));
            if (take <= 0.02) continue;
            s.h[c] -= take;
            s.shaken = true;
            if (R() < 0.45 + take * 0.2) emit(s.vx + c * column, s.vy - s.h[c] - 1, P.vx * (0.14 + R() * 0.26) + (R() - 0.5) * 50, -28 - R() * 90 + P.vy * 0.14, 0.7 + R() * 1, 1.1 + R() * 2, 0);
        }
    }

    /* Snow creeps back on its own and slumps toward a natural slope. */
    function creep(s, dt) {
        const { h, cap } = s;
        let most = 0;
        for (let c = 0; c < h.length - 1; c++) {
            if (h[c] < cap[c] * 0.92) {
                const add = 0.0105 * cap[c] * dt;
                h[c] += add;
                if (add > most) most = add;
            }
            const diff = h[c] - h[c + 1];
            if (Math.abs(diff) > 0.7) {
                const move = diff * 0.08;
                h[c] -= move;
                h[c + 1] += move;
                if (Math.abs(move) > most) most = Math.abs(move);
            }
        }
        s.grown += most;
    }

    function movePiles(dt, scrollDelta) {
        /* Calm scrolling leaves the snow alone: only a card that moves by itself (the hover lift)
           or a really fast fling knocks some of it off. */
        const fling = (Math.abs(scrollV) - 1000) / 1800;
        if (Math.abs(scrollV) < 200) {
            if (!calm) piles.forEach(s => { s.grip = R() * 0.8; });
            calm = true;
        } else if (fling > 0) {
            calm = false;
        }
        const pSpeed = Math.hypot(P.vx, P.vy), held = last < heldUntil;
        creepT += dt;
        const settled = creepT >= 0.25 ? creepT : 0;
        if (settled) creepT = 0;
        const still = Math.abs(scrollV) < 40;
        const changed = [], buffers = [];
        piles.forEach((s, id) => {
            s.vx = s.x - scrollLeft;
            s.vy = s.y - scrollTop;
            s.vl = s.l - scrollLeft;
            s.vr = s.r - scrollLeft;
            s.on = s.vy > -30 && s.vy < H + 30;
            const moved = s.y - s.lastY, own = moved / dt;
            s.lastY = s.y;
            if (s.on) {
                /* A card that jumped further was moved by the page's layout: its snow goes along. */
                if (Math.abs(own) > 30 && Math.abs(moved) < 40 && !held) shed(s, Math.min(0.3, Math.abs(own) / 900), own);
                if (fling > s.grip) shed(s, Math.min(0.45, (fling - s.grip) * 0.9), own - scrollDelta / dt, 0.5);
                if (P.seen && pSpeed > 14) brush(s, pSpeed);
            }
            if (settled) creep(s, settled);
            /* The page redraws a pile at once when it lost snow, and only now and then as it grows. */
            if (!s.shaken && !(settled && still && s.grown > 1.5)) return;
            s.shaken = false;
            s.grown = 0;
            const heights = s.h.slice();
            changed.push(id, heights);
            buffers.push(heights.buffer);
        });
        if (changed.length) g.postMessage({ piles: changed }, buffers);
    }

    /* ---------- Everything loose: shaken snow (0), sparks (1), firework stars (2 and up) ---------- */

    const parts = [];
    function emit(x, y, vx, vy, life, s, kind) {
        if (parts.length > 700) return;
        parts.push({ x, y, vx, vy, max: life, s, kind, age: 0, ph: R() * TAU });
    }

    function drawParts(dt, wind) {
        ctx.lineCap = 'round';
        for (let i = parts.length - 1; i >= 0; i--) {
            const p = parts[i];
            p.age += dt;
            if (p.age >= p.max) {
                parts[i] = parts[parts.length - 1];
                parts.pop();
                continue;
            }
            const q = p.age / p.max;
            const drag = Math.exp(-dt * (p.kind === 0 ? 1.7 : p.kind === 1 ? 3.4 : 2.1));
            p.vy = (p.vy + (p.kind === 0 ? 340 : p.kind === 1 ? 300 : 150) * dt) * drag;
            p.vx = p.vx * drag + (p.kind === 0 ? wind * 0.5 * dt : 0);
            p.x += p.vx * dt;
            p.y += (p.vy - (p.kind === 0 ? scrollV * 0.25 : 0)) * dt;
            if (p.kind === 0) {
                ctx.globalAlpha = (1 - q) * 0.95;
                ctx.drawImage(SP.dot, p.x - p.s, p.y - p.s, p.s * 2, p.s * 2);
                continue;
            }
            ctx.globalCompositeOperation = p.kind > 1 && light ? 'source-over' : 'lighter';
            if (p.kind === 1) {
                ctx.globalAlpha = (1 - q) * 0.95;
                ctx.strokeStyle = 'rgb(255,204,120)';
                ctx.lineWidth = 1.1;
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - p.vx * 0.034, p.y - p.vy * 0.034);
                ctx.stroke();
            } else {
                const ci = (p.kind - 2) % FIRE.length;
                const al = (1 - q * q) * (q > 0.62 ? Math.sin(p.age * 38 + p.ph) * 0.5 + 0.5 : 1);
                ctx.globalAlpha = al * 0.7;
                ctx.strokeStyle = 'rgb(' + FIRE[ci] + ')';
                ctx.lineWidth = p.s * 1.05;
                ctx.beginPath();
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - p.vx * 0.1, p.y - p.vy * 0.1);
                ctx.stroke();
                ctx.globalAlpha = al;
                const size = p.s * 3.6;
                ctx.drawImage(fireSprites[ci], p.x - size / 2, p.y - size / 2, size, size);
            }
            ctx.globalCompositeOperation = 'source-over';
        }
        ctx.globalAlpha = 1;
    }

    /* A clump of snow lets go of a bough somewhere in the forest. */
    let dumpIn = 3.4;
    function dumpSnow(dt) {
        dumpIn -= dt;
        if (dumpIn > 0) return;
        dumpIn = 2.6 + R() * 4.2;
        const side = R() < 0.5 ? 'left' : 'right';
        const k = (wing + 48) / 272;
        const fir = WING_DUMPS[side][R() * 3 | 0];
        const u = 0.2 + (R() * 7 | 0) * 0.1;
        const top = H + 44 - 1124 * k + fir[1] * k;
        const px = (fir[0] - 24 + (R() < 0.5 ? -1 : 1) * fir[2] * 0.55 * u) * k;
        const x = side === 'left' ? px : W - px;
        const y = top + (1000 * k - fir[1] * k) * u;
        for (let i = 26 + R() * 30 | 0; i > 0; i--) emit(x + (R() - 0.5) * 26, y + (R() - 0.5) * 6, (R() - 0.5) * 34, R() * 30, 1.2 + R() * 1.4, 1 + R() * 2.4, 0);
    }

    /* Snow banks in the margins glitter. */
    function drawGlints() {
        for (let i = 0; i < 46; i++) {
            const v = Math.sin(t * (0.5 + (i * 37 % 14) / 10) + i * 1.7);
            if (v <= 0.965) continue;
            const z = (v - 0.965) / 0.035, size = 3 + z * 9, sx = (i * 53) % wing;
            ctx.globalAlpha = z;
            ctx.drawImage(SP.glint, (i % 2 ? sx : W - sx) - size / 2, H - 8 - ((i * 29) % 44) - size / 2, size, size);
        }
        ctx.globalAlpha = 1;
    }

    /* ---------- Sparkler: the cursor writes with light inside the sign ---------- */

    const trail = [];
    let zone = null;
    function sparkle() {
        if (!P.seen || !zone) return;
        const l = zone[0] - scrollLeft, top = zone[1] - scrollTop, r = zone[2] - scrollLeft, b = zone[3] - scrollTop;
        const speed = Math.hypot(P.vx, P.vy);
        if (speed < 8 || P.x < l + 24 || P.x > r - 24 || P.y < top + 24 || P.y > b - 24) return;
        const head = trail[trail.length - 1];
        const gap = head ? Math.hypot(P.x - head.x, P.y - head.y) : Infinity;
        if (gap > 2.5) trail.push({ x: P.x, y: P.y, age: 0, br: gap > 80 });
        for (let i = 2 + Math.min(6, speed / 180) | 0; i > 0; i--) {
            const a = R() * TAU, v = 60 + R() * 240;
            emit(P.x, P.y, Math.cos(a) * v + P.vx * 0.1, Math.sin(a) * v + P.vy * 0.1, 0.25 + R() * 0.5, 1, 1);
        }
    }

    /* The sparkler's light trail fades like a long exposure. */
    function drawTrail(dt) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 0; i < trail.length; i++) trail[i].age += dt;
        while (trail.length && trail[0].age > 1.5) trail.shift();
        for (let i = 1; i < trail.length; i++) {
            const a = trail[i - 1], b = trail[i];
            if (b.br) continue;
            const q = 1 - b.age / 1.5;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = 'rgba(255,190,96,' + (q * q * 0.36) + ')';
            ctx.lineWidth = 7 * q;
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255,242,214,' + (q * q) + ')';
            ctx.lineWidth = 1.7 * q + 0.3;
            ctx.stroke();
        }
        const head = trail[trail.length - 1];
        if (head && head.age < 0.3) {
            ctx.globalAlpha = 1 - head.age / 0.3;
            ctx.drawImage(SP.bulb, head.x - 22, head.y - 22, 44, 44);
            ctx.globalAlpha = 1;
        }
        ctx.globalCompositeOperation = 'source-over';
    }

    /* ---------- Fireworks, for the first day of the year ---------- */

    let fireworks = false, nextRocket = 0.6;
    const rockets = [], flashes = [];
    const small = () => W < 900;
    function launch() {
        rockets.push({ x: W * (0.08 + R() * 0.84), y: H * 0.62, vx: (R() - 0.5) * 60, vy: -(small() ? 380 : 520) - R() * 170, fuse: 0.75 + R() * 0.55, c: R() * FIRE.length | 0 });
    }

    function burst(x, y, c) {
        /* Three shapes: a round peony, a thin ring and a long falling willow. */
        const shape = R();
        const n = small() ? 70 : 150;
        const speed = (small() ? 150 : 250) + R() * 130;
        flashes.push({ x, y, c, age: 0, r: small() ? 110 : 200 });
        for (let i = 0; i < n; i++) {
            const a = i / n * TAU + R() * 0.04;
            const v = shape < 0.3 ? speed * (0.92 + R() * 0.12) : speed * Math.pow(R(), 0.5) * 1.05;
            const life = shape > 0.72 ? 1.9 + R() * 1.1 : 1.1 + R() * 0.9;
            emit(x, y, Math.cos(a) * v, Math.sin(a) * v, life, shape > 0.72 ? 1.5 : 1.9, shape > 0.72 ? 2 : 2 + c);
        }
        if (shape < 0.72) {
            for (let i = 0; i < n / 3; i++) {
                const a = R() * TAU, v = speed * 0.34 * R();
                emit(x, y, Math.cos(a) * v, Math.sin(a) * v, 0.6 + R() * 0.6, 1.5, 2 + 5);
            }
        }
    }

    function drawFireworks(dt) {
        nextRocket -= dt;
        if (nextRocket <= 0) {
            launch();
            nextRocket = 0.45 + R() * 1.1;
        }
        ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
        for (let i = rockets.length - 1; i >= 0; i--) {
            const k = rockets[i];
            k.x += k.vx * dt;
            k.y += k.vy * dt;
            k.vy += 90 * dt;
            k.fuse -= dt;
            ctx.globalAlpha = 0.9;
            ctx.drawImage(fireSprites[k.c], k.x - 3, k.y - 3, 6, 6);
            if (R() < 0.7) emit(k.x, k.y, (R() - 0.5) * 16, 18 + R() * 30, 0.3 + R() * 0.3, 1, 1);
            if (k.fuse <= 0) {
                burst(k.x, k.y, k.c);
                rockets.splice(i, 1);
            }
        }
        for (let i = flashes.length - 1; i >= 0; i--) {
            const f = flashes[i];
            f.age += dt;
            if (f.age > 0.3) {
                flashes.splice(i, 1);
                continue;
            }
            ctx.globalAlpha = (1 - f.age / 0.3) * 0.55;
            const size = f.r * (0.7 + f.age * 2);
            ctx.drawImage(fireGlows[f.c], f.x - size, f.y - size, size * 2, size * 2);
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
    }

    /* ---------- Northern lights and Santa ---------- */

    /* id → { frame(t), on }: the page's sky is 0, the sign brings its own. */
    const auroras = new Map();
    let auroraT = 0;
    function addAurora(id, canvas, options) {
        const seeded = A.rng(options.seed), table = new Float32Array(2048);
        for (let i = 0; i < table.length; i++) table[i] = seeded();
        auroras.set(id, { frame: g.NyAurora.painter(canvas, options, table), on: true });
    }

    function paintSkyAurora() {
        addAurora(0, sky.aurora, {
            w: small() ? 180 : 240, h: small() ? 96 : 104, seed: 5,
            curtains: light ? g.NyAurora.LIGHT : g.NyAurora.DARK, alpha: light ? 0.55 : 1
        });
    }

    let flight = null;
    function fly(band) {
        flight = g.NySleigh.Flight(sky.flight, { W, H, dpr, light, pairs: small() ? 2 : 3 });
        flight.start(g.NySleigh.route(W, band, small()), () => {
            flight = null;
            /* The picture is as large as the window: it is not kept for the 45 seconds between flights. */
            sky.flight.width = sky.flight.height = 1;
            g.postMessage({ landed: true });
        });
    }

    /* ---------- The frame ---------- */

    const P = { x: 0, y: 0, vx: 0, vy: 0, seen: false, t: 0 };
    let t = 8, last = 0, seen = 0, raf = 0, running = false, late = 0;
    let scrollTop = 0, scrollLeft = 0, scrollLast = 0, scrollV = 0;

    function step(now) {
        raf = g.requestAnimationFrame(step);
        /* A computer that misses a third of its frames gets half the snow at half the rate, here
           and on the next pages. */
        late = now - seen > 24 ? late + 2 : Math.max(0, late - 1);
        seen = now;
        if (late > 120 && !lite) {
            lite = true;
            seedFlakes();
            g.postMessage({ lite: true });
        }
        /* High-refresh displays (120 to 240 Hz) keep about 60 to 75 frames a second. */
        const gap = now - last;
        if (gap < (lite ? 30 : 12.5)) return;
        last = now;
        frame(A.clamp(gap / 1000, 1 / 240, 0.05));
    }

    function frame(dt) {
        t += dt;
        P.vx *= Math.exp(-dt * 7);
        P.vy *= Math.exp(-dt * 7);
        /* The wheel moves the page in jumps. Everything in the air follows a smoothed speed. */
        const scrollDelta = scrollTop - scrollLast;
        scrollLast = scrollTop;
        scrollV += (A.clamp(scrollDelta / dt, -2600, 2600) - scrollV) * (1 - Math.exp(-dt * 5));

        auroraT += dt;
        if (auroraT > (lite ? 1 / 8 : 1 / 15)) {
            auroraT = 0;
            auroras.forEach(one => { if (one.on) one.frame(t); });
        }
        movePiles(dt, scrollDelta);

        ctx.clearRect(0, 0, W, H);
        const wind = 12 + 20 * Math.sin(t * 0.13) + 14 * Math.sin(t * 0.37 + 1.7) + 6 * Math.sin(t * 1.1);
        const pSpeed = Math.hypot(P.vx, P.vy);
        for (let i = 0; i < flakes.length; i++) drawFlake(flakes[i], dt, wind, pSpeed);
        ctx.globalAlpha = 1;
        sparkle();
        if (wing) {
            drawGlints();
            dumpSnow(dt);
        }
        if (fireworks) drawFireworks(dt);
        drawParts(dt, wind);
        if (trail.length) drawTrail(dt);
        flight?.update(dt);
    }

    /* ---------- What the page says ---------- */

    function resize() {
        sky.stars.width = W;
        sky.stars.height = 720;
        A.paintStars(sky.stars.getContext('2d'), W, 720, sky.colors);
        if (!sky.snow) return;
        sky.snow.width = W;
        sky.snow.height = H;
        flight?.resize(W, H);
        seedFlakes();
    }

    function recolor(colors) {
        sky.colors = colors;
        light = colors.isLight;
        SP = {
            dot: dotSprite(colors.flake), bokeh: bokehSprite(colors.flake),
            crystal: crystalSprite(colors.flake, 32), crystalet: crystalSprite(colors.flake, 20),
            bulb: glowSprite('255,190,104'), glint: glintSprite(light ? '120,165,215' : '255,255,255')
        };
        paintSkyAurora();
    }

    const says = {
        start(m) {
            ({ W, H, wing, dpr, column, lite } = m);
            sky = m.sky;
            ctx = sky.snow?.getContext('2d') || null;
            recolor(m.colors);
            resize();
            /* Beside a broadcast and under reduced motion the sky holds still: this one picture. */
            auroras.get(0).frame(t);
        },
        size(m) {
            [W, H, wing] = m;
            resize();
        },
        colors(colors) {
            recolor(colors);
            A.paintStars(sky.stars.getContext('2d'), W, 720, colors);
            auroras.get(0).frame(t);
        },
        run(on) {
            if (on === running) return;
            running = on;
            g.cancelAnimationFrame(raf);
            if (!on) return;
            last = seen = late = 0;
            scrollLast = scrollTop;
            raf = g.requestAnimationFrame(step);
        },
        scroll(m) { [scrollLeft, scrollTop] = m; },
        pointer([x, y, at]) {
            const dt = Math.max(0.008, (at - P.t) / 1000);
            if (P.seen) {
                P.vx += ((x - P.x) / dt - P.vx) * 0.35;
                P.vy += ((y - P.y) / dt - P.vy) * 0.35;
            }
            P.x = x;
            P.y = y;
            P.t = at;
            P.seen = true;
        },
        came(list) {
            list.forEach(s => piles.set(s.id, Object.assign(s, { vx: 0, vy: 0, vl: 0, vr: 0, on: false, lastY: s.y, grip: R() * 0.8, grown: R() * 1.5, shaken: false })));
        },
        moved(list) {
            for (let i = 0; i < list.length; i += 5) {
                const s = piles.get(list[i]);
                if (!s) continue;
                s.x = list[i + 1];
                s.y = list[i + 2];
                s.l = list[i + 3];
                s.r = list[i + 4];
            }
        },
        left(list) { list.forEach(id => piles.delete(id)); },
        /* For a change of layout: cards that slide with the page keep their snow. */
        hold(ms) { heldUntil = last + ms; },
        parts(list) {
            for (let i = 0; i < list.length; i += 7) emit(list[i], list[i + 1], list[i + 2], list[i + 3], list[i + 4], list[i + 5], list[i + 6]);
        },
        zone(rect) { zone = rect; },
        fireworks(on) {
            fireworks = on;
            if (!on || fireSprites) return;
            fireSprites = FIRE.map(coreSprite);
            fireGlows = FIRE.map(glowSprite);
        },
        aurora(m) {
            addAurora(m.id, m.canvas, { w: 300, h: 110, seed: 19, curtains: g.NyAurora.DARK, alpha: 1 });
            auroras.get(m.id).frame(t);
        },
        show([id, on]) {
            const one = auroras.get(id);
            if (one) one.on = on;
        },
        drop(id) { auroras.delete(id); },
        fly
    };

    g.onmessage = event => {
        for (const name in event.data) says[name](event.data[name]);
    };
})(self);
