// Draws Popcorn: the sprite, its shadow, and the small things that fly about.
// The sprite is composed once per change on a canvas of one pixel per cell and blown up to whole device pixels, so a
// move of the figure is only a transform. The effects canvas covers the window, but holds pixels only while something
// flies, and only the boxes of what moved are cleared and drawn again.
import { W, H, PAL, OUTLINE, R, emoteFrame, emoteAnchor } from './mascotArt.js';
import { HATS, hatCells, UMBRELLA, HEART, STAR } from './mascotProps.js';

// The sprite's canvas in cells: column 0 of the figure sits at OX, its row 0 at PAD (room for a hat, a sign, the umbrella).
const OX = 18,
    PAD = 34,
    SW = W + OX * 2,
    SH = PAD + H + 7;
const FLAME = ['#fff3b0', '#ffb02e', '#ff5a36'];
const SHADOW_W = 26,
    SHADOW_H = 3;

// A loose kernel: a lump of 7 cells with its outline.
const KERNEL = (() => {
    const p = [
            [-1, -1, 'K'],
            [0, -1, 'K'],
            [-1, 0, 'K'],
            [0, 0, 'K'],
            [1, 0, 'k'],
            [0, 1, 'k'],
            [1, 1, 'k']
        ],
        seen = new Set(p.map(([a, b]) => a + ',' + b)),
        rim = [];
    for (const [a, b] of p)
        for (const [u, v] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1]
        ]) {
            const k = a + u + ',' + (b + v);
            if (!seen.has(k)) {
                seen.add(k);
                rim.push([a + u, b + v, 'O']);
            }
        }
    return [...rim, ...p];
})();
const KERNEL_BACK = KERNEL.map(([a, b, c]) => [-a, b, c]);
const GOLD = KERNEL.map(([a, b, c]) => [a, b, c === 'K' ? 'Y' : c === 'k' ? 'y' : c]);
const Z = [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [2, 1],
    [1, 2],
    [0, 3],
    [1, 3],
    [2, 3],
    [3, 3]
].map(([x, y]) => [x, y, 'O']);
const CONFETTI = ['#e63946', '#ffd23f', '#7cc8ff', '#ffffff', '#3ecf6e'];

// Digits for the points he scores, 3 by 5 cells, with an outline.
const DIGITS = {
    0: '75557',
    1: '26227',
    2: '71747',
    3: '71717',
    4: '55711',
    5: '74717',
    6: '74757',
    7: '71222',
    8: '75757',
    9: '75717',
    '+': '02720',
    '×': '05250',
    '!': '22202'
};
function textCells(text, colour) {
    const body = new Map(),
        rim = new Map();
    let x = 0;
    for (const ch of text) {
        [...(DIGITS[ch] || '00000')].forEach((row, y) => {
            for (let b = 0; b < 3; b++) if (row & (4 >> b)) body.set(x + b + ',' + y, [x + b, y, colour]);
        });
        x += 4;
    }
    for (const [a, b] of body.values())
        for (let u = -1; u <= 1; u++)
            for (let v = -1; v <= 1; v++) {
                const k = a + u + ',' + (b + v);
                if (!body.has(k)) rim.set(k, [a + u, b + v, 'O']);
            }
    return [...rim.values(), ...body.values()];
}

/** host: a box of the page to live in, with coordinates from its corner (the example in Settings); else the whole window. */
export function createStage(host = null) {
    const area = host || document.documentElement;
    const make = (tag, cls) => {
        const e = document.createElement(tag);
        e.className = cls;
        e.setAttribute('aria-hidden', 'true');
        (host || document.body).appendChild(e);
        return e;
    };
    const hit = make('div', 'mascot-hit'),
        layer = make('canvas', 'mascot-layer'),
        shadow = make('canvas', 'mascot-shadow'),
        sprite = make('canvas', 'mascot-sprite');
    layer.hidden = true;
    const sx = sprite.getContext('2d'),
        fx = layer.getContext('2d'),
        shx = shadow.getContext('2d');
    const comp = new OffscreenCanvas(SW, SH),
        cx = comp.getContext('2d');
    const S = { hit, sprite, shadow, layer, light: false, DPR: 1, K: 1, CELL: 1, W, H };

    const colour = c => (c === 'O' ? (S.light ? OUTLINE.light : OUTLINE.dark) : PAL[c]);

    // ---------- the figure ----------
    const frames = new Map(),
        pictures = new Map();
    const remember = (map, key, value, most) => {
        map.set(key, value);
        if (map.size > most) map.delete(map.keys().next().value);
        return value;
    };
    function frameOf(st, key) {
        return (
            frames.get(key) ||
            remember(
                frames,
                key,
                (() => {
                    const all = R(st),
                        cells = all.map(([k, c]) => {
                            const [x, y] = k.split(',').map(Number);
                            return [x, y, c];
                        });
                    cells.head = all.head;
                    return cells;
                })(),
                900
            )
        );
    }
    function pictureOf(st, key) {
        const id = key + (S.light ? 'L' : 'D');
        return (
            pictures.get(id) ||
            remember(
                pictures,
                id,
                (() => {
                    const c = new OffscreenCanvas(W, H),
                        g = c.getContext('2d');
                    for (const [x, y, col] of frameOf(st, key)) {
                        g.fillStyle = colour(col);
                        g.fillRect(x, y, 1, 1);
                    }
                    return c;
                })(),
                400
            )
        );
    }
    const put = (cells, x, y) => {
        for (const [a, b, c] of cells) {
            cx.fillStyle = colour(c);
            cx.fillRect(x + a, y + b, 1, 1);
        }
    };

    /** Device pixels per cell. The canvases are made for one size; growing and shrinking on the way is a CSS scale. */
    S.setCell = cssPx => {
        S.DPR = window.devicePixelRatio || 1;
        const K = Math.max(1, Math.round(cssPx * S.DPR));
        if (K === S.K && sprite.width === SW * K) {
            S.CELL = K / S.DPR;
            return;
        }
        S.K = K;
        S.CELL = K / S.DPR;
        shown = shadowShown = '';
        sprite.width = SW * K;
        sprite.height = SH * K;
        sprite.style.width = SW * S.CELL + 'px';
        sprite.style.height = SH * S.CELL + 'px';
        shadow.width = SHADOW_W * K;
        shadow.height = SHADOW_H * K;
        shadow.style.width = SHADOW_W * S.CELL + 'px';
        shadow.style.height = SHADOW_H * S.CELL + 'px';
        sprite.style.transformOrigin = `${(OX + 16) * S.CELL}px ${(PAD + H) * S.CELL}px`;
        shadow.style.transformOrigin = '50% 100%';
    };

    let shown = '',
        shadowShown = '',
        fixed = true,
        layerZ = '';
    /**
     * v.st the pose; v.x, v.y the feet in CSS px of the window; v.up cells over the ground; v.lean cells a row; v.pivot the
     * row that does not move; v.rot degrees; v.hat, v.carry, v.umbrella, v.flame, v.emote; v.zoom; v.alpha; v.clip {side, at};
     * v.page: he sits on something of the page and scrolls with it; v.ground: the line the shadow lies on, null for none.
     */
    S.draw = v => {
        const { st } = v,
            key = JSON.stringify(st),
            cells = frameOf(st, key),
            head = cells.head;
        const offs = [];
        for (let r = 0; r < H; r++) offs.push(Math.round((v.lean || 0) * (r - (v.pivot ?? 31))));
        const at = r => offs[Math.max(0, Math.min(H - 1, r))];
        let emote = null;
        if (v.emote) {
            const e = emoteFrame(v.emote.k, v.emote.age, v.emote.still);
            if (e) emote = { ...e, alpha: v.emote.alpha };
        }
        const hat = v.hat && HATS[v.hat] ? hatCells(v.hat, v.time) : null,
            hatTop = hat ? Math.min(...hat.map(c => c[1])) + HATS[v.hat].sink : 0;
        const carryTop = v.carry ? -9 : 0,
            lift = Math.min(hatTop, carryTop);
        const id = [
            key,
            S.light,
            offs.join(),
            hat && HATS[v.hat].ms ? Math.floor(v.time / HATS[v.hat].ms) % HATS[v.hat].frames.length : 0,
            v.hat,
            v.carry?.id,
            !!v.umbrella,
            emote && emote.id + emote.alpha,
            v.rot || 0,
            v.beside
        ].join('|');
        if (v.flame || id !== shown) {
            shown = v.flame ? '' : id;
            cx.clearRect(0, 0, SW, SH);
            cx.imageSmoothingEnabled = false;
            if (v.umbrella) put(UMBRELLA, OX + 16 + at(head), PAD + head + 3);
            if (emote)
                for (const [x, y, c, back] of emote.cells)
                    if (back) {
                        const [ax, ay] = anchor(emote, head, lift, v.beside);
                        cx.globalAlpha = emote.alpha;
                        cx.fillStyle = colour(c);
                        cx.fillRect(OX + at(head) + ax + x, PAD + ay + y, 1, 1);
                    }
            cx.globalAlpha = 1;
            const pic = pictureOf(st, key);
            for (let r = 0; r < H;) {
                let e = r + 1;
                while (e < H && offs[e] === offs[r]) e++;
                cx.drawImage(pic, 0, r, W, e - r, OX + offs[r], PAD + r, W, e - r);
                r = e;
            }
            if (hat) put(hat, OX + 16 + at(head) + Math.round((st.turn || 0) / 2), PAD + head + HATS[v.hat].sink);
            if (v.carry) put(v.carry.cells, OX + 16 + at(head), PAD + head + v.carry.dy);
            if (v.flame)
                for (const x of [12, 18]) {
                    const L = Math.max(1, Math.round(v.flame + Math.random() * 1.6 - 0.8));
                    for (let r = 0; r < L; r++) {
                        cx.fillStyle = FLAME[r === 0 ? 0 : r < L - 1 ? 1 : 2];
                        const wide = r < L - 1 || L === 1;
                        cx.fillRect(OX + x + (wide ? 0 : Math.round(Math.random())), PAD + 31 + r, wide ? 2 : 1, 1);
                    }
                }
            if (emote) {
                const [ax, ay] = anchor(emote, head, lift, v.beside);
                cx.globalAlpha = emote.alpha;
                for (const [x, y, c, back] of emote.cells)
                    if (!back) {
                        cx.fillStyle = colour(c);
                        cx.fillRect(OX + at(head) + ax + x, PAD + ay + y, 1, 1);
                    }
                cx.globalAlpha = 1;
            }
            sx.setTransform(1, 0, 0, 1, 0, 0);
            sx.clearRect(0, 0, sprite.width, sprite.height);
            sx.imageSmoothingEnabled = false;
            if (v.rot) {
                const mx = (OX + 16) * S.K,
                    my = (PAD + 19) * S.K;
                sx.translate(mx, my);
                sx.rotate((v.rot * Math.PI) / 180);
                sx.translate(-mx, -my);
            }
            sx.drawImage(comp, 0, 0, SW * S.K, SH * S.K);
        }
        place(v);
        drawShadow(v);
    };
    const anchor = (emote, head, lift, beside) => {
        const top = head + (emote.at === 'side' ? 0 : lift);
        return beside && emote.at === 'top' ? [36, head + 9] : emoteAnchor(emote.at, emote.at === 'orbit' ? head : top);
    };

    function place(v) {
        const page = !!v.page;
        if (page === fixed) {
            fixed = !page;
            for (const e of [sprite, shadow, hit]) e.style.position = page ? 'absolute' : 'fixed';
        }
        const ox = page ? scrollX : 0,
            oy = page ? scrollY : 0,
            D = S.DPR,
            zoom = v.zoom ?? 1;
        const snap = n => Math.round(n * D) / D,
            x = snap(v.x + ox),
            y = snap(v.y + oy - (v.up || 0) * S.CELL * zoom);
        sprite.style.transform =
            `translate(${x - (OX + 16) * S.CELL}px, ${y - (PAD + H) * S.CELL}px)` +
            (zoom === 1 ? '' : ` scale(${zoom.toFixed(3)})`);
        sprite.style.opacity = v.alpha ?? 1;
        // Behind the edge of a card: what the card covers is cut off.
        let l = v.x - 15 * S.CELL * zoom,
            r = v.x + 15 * S.CELL * zoom,
            t = v.y - (v.up || 0) * S.CELL * zoom - 25 * S.CELL * zoom,
            b = v.y - (v.up || 0) * S.CELL * zoom;
        if (v.clip) {
            const left = v.x - (OX + 16) * S.CELL,
                top = v.y - (v.up || 0) * S.CELL - (PAD + H) * S.CELL,
                w = SW * S.CELL,
                h = SH * S.CELL,
                { side, at } = v.clip,
                cut = n => Math.max(0, n).toFixed(1) + 'px';
            sprite.style.clipPath =
                side === 'top'
                    ? `inset(0 0 ${cut(top + h - at)} 0)`
                    : side === 'left'
                      ? `inset(0 ${cut(left + w - at)} 0 0)`
                      : side === 'right'
                        ? `inset(0 0 0 ${cut(at - left)})`
                        : `inset(${cut(at - top)} 0 0 0)`;
            if (side === 'top') b = Math.min(b, at);
            else if (side === 'left') r = Math.min(r, at);
            else if (side === 'right') l = Math.max(l, at);
            else t = Math.max(t, at);
        } else if (sprite.style.clipPath) sprite.style.clipPath = '';
        hit.style.width = Math.max(0, r - l) + 'px';
        hit.style.height = Math.max(0, b - t) + 'px';
        hit.style.transform = `translate(${l + ox}px, ${t + oy}px)`;
        const z = v.z || '';
        if (z !== layerZ) {
            layerZ = z;
            for (const e of [sprite, shadow, hit, layer]) e.style.zIndex = z;
        }
    }
    function drawShadow(v) {
        const show = v.ground !== null && v.ground !== undefined && !v.clip,
            zoom = v.zoom ?? 1;
        const height = show ? Math.max(0, v.ground - v.y + (v.up || 0) * S.CELL) : 0,
            k = Math.min(1, height / (180 * S.CELL));
        const w = show ? 2 * Math.round((20 - 12 * k) / 2) : 0,
            a = Math.round((S.light ? 0.2 : 0.16) * (1 - 0.7 * k) * (v.alpha ?? 1) * 50) / 50,
            id = w + '|' + a + '|' + S.light;
        if (id !== shadowShown) {
            shadowShown = id;
            shx.clearRect(0, 0, shadow.width, shadow.height);
            if (w && a) {
                shx.fillStyle = S.light ? '#18181b' : '#ffffff';
                shx.globalAlpha = a;
                [w - 6, w, w - 6].forEach((n, r) => {
                    n = Math.max(2, n);
                    shx.fillRect(((SHADOW_W - n) >> 1) * S.K, r * S.K, n * S.K, S.K);
                });
                shx.globalAlpha = 1;
            }
        }
        if (!show) return;
        const D = S.DPR,
            ox = v.page ? scrollX : 0,
            oy = v.page ? scrollY : 0;
        shadow.style.transform =
            `translate(${Math.round((v.x + ox) * D) / D - (SHADOW_W / 2) * S.CELL}px, ${Math.round((v.ground + oy) * D) / D - SHADOW_H * S.CELL}px)` +
            (zoom === 1 ? '' : ` scale(${zoom.toFixed(3)})`);
    }

    // ---------- what flies about ----------
    // p.type: smoke, z, kernel (flying to him along an arc), pop and gold (thrown, with weight), heart, star, confetti,
    // text (points: p.text, p.gold; x is its middle).
    const P = (S.particles = []);
    let on = false,
        all = true,
        drawn = [];
    function size(show) {
        if (show === on) return;
        on = show;
        layer.hidden = !show;
        layer.width = show ? Math.round(area.clientWidth * S.DPR) : 0;
        layer.height = show ? Math.round(area.clientHeight * S.DPR) : 0;
        if (show) {
            layer.style.width = area.clientWidth + 'px';
            layer.style.height = area.clientHeight + 'px';
        }
    }
    const fade = p =>
        p.fade && p.t > p.fade ? Math.round(Math.max(0, 1 - (p.t - p.fade) / Math.max(1, p.life - p.fade)) * 20) / 20 : 1;
    function look(p) {
        const u = p.t / p.life;
        if (p.type === 'smoke') {
            const n = 1 + Math.round(u * 2),
                cells = [];
            for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) cells.push([a - (n >> 1), b - (n >> 1)]);
            return [cells, S.light ? '#a1a1aa' : '#71717a', Math.round(0.55 * (1 - u) * 20) / 20];
        }
        if (p.type === 'z')
            return [Z, S.light ? '#52525b' : '#a1a1aa', Math.round((u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85) * 20) / 20];
        if (p.type === 'confetti')
            return [
                Math.floor(p.t / 90 + p.seed) % 2
                    ? [
                          [0, 0],
                          [1, 0]
                      ]
                    : [
                          [0, 0],
                          [0, 1]
                      ],
                CONFETTI[p.seed % CONFETTI.length],
                fade(p)
            ];
        if (p.type === 'heart') return [HEART, null, fade(p)];
        if (p.type === 'star') return [STAR, null, fade(p)];
        if (p.type === 'text') return [(p.cells ??= textCells(p.text, p.gold ? 'Y' : 'W')), null, fade(p)];
        if (p.type === 'gold') return [GOLD, null, fade(p)];
        return [p.f ? KERNEL_BACK : KERNEL, null, fade(p)];
    }
    S.drawParticles = () => {
        if (!P.length) {
            if (on) {
                size(false);
                drawn = [];
            }
            return;
        }
        if (!on) {
            size(true);
            all = true;
        }
        const small = Math.max(1, Math.round(S.particleCell * S.DPR)),
            big = Math.max(small + 1, Math.round(small * 1.5));
        let changed = all || drawn.length !== P.length;
        const next = P.map((p, i) => {
            const [cells, tint, alpha] = look(p),
                K = p.game ? big : small,
                wide = p.text ? p.text.length * 4 : 0,
                X = Math.round(p.x * S.DPR) - (wide >> 1) * K,
                Y = Math.round(p.y * S.DPR),
                id = [p.type, X, Y, cells.length, cells[1]?.join(), alpha].join('|');
            if (!changed && drawn[i].id !== id) changed = true;
            return { id, X, Y, K, cells, tint, alpha, box: [X - 5 * K, Y - 8 * K, (11 + wide) * K, 15 * K] };
        });
        if (!changed) return;
        if (all) fx.clearRect(0, 0, layer.width, layer.height);
        else for (const d of drawn) fx.clearRect(...d.box);
        all = false;
        for (const d of next) {
            fx.globalAlpha = d.alpha;
            for (const [x, y, c] of d.cells) {
                fx.fillStyle = d.tint || colour(c);
                fx.fillRect(d.X + x * d.K, d.Y + y * d.K, d.K, d.K);
            }
        }
        fx.globalAlpha = 1;
        drawn = next;
    };
    S.resize = () => {
        if (on) {
            on = false;
            size(true);
        }
        all = true;
    };
    S.repaint = () => {
        shown = shadowShown = '';
        all = true;
    };
    S.show = visible => {
        for (const e of [hit, sprite, shadow]) e.hidden = !visible;
        if (!visible) {
            P.length = 0;
            size(false);
            drawn = [];
        }
    };
    S.remove = () => {
        for (const e of [hit, sprite, shadow, layer]) e.remove();
    };
    S.particleCell = 1;
    S.colour = colour;
    return S;
}

/** A small picture of cells on its own canvas: the ball in play, the hats in his menu. */
export function paintCells(canvas, cells, cellPx, colour, [ox, oy, w, h]) {
    const K = Math.max(1, Math.round(cellPx * (window.devicePixelRatio || 1))),
        css = K / (window.devicePixelRatio || 1);
    if (canvas.width !== w * K) {
        canvas.width = w * K;
        canvas.height = h * K;
        canvas.style.width = w * css + 'px';
        canvas.style.height = h * css + 'px';
    }
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    for (const [x, y, c] of cells) {
        g.fillStyle = colour(c);
        g.fillRect((x + ox) * K, (y + oy) * K, K, K);
    }
    return css;
}
