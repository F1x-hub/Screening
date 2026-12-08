/**
 * Achievement badge artwork: medal-and-shield frames in seven looks (faceted
 * metal rim, rivets, laurels, wings, gem, crown, rays, ribbon) with the
 * achievement's illustrated scene inside. The look follows the share of the
 * achievement's tiers reached (badgeLevel): its first tier is always the plain
 * bronze medal and its last one always the full parade of rays, wings and
 * crown, whatever the tier count. The ribbon keeps the real tier number and
 * the scene its real tier. A one-off achievement wears a rosette with no
 * number, and a secret one not yet earned a plain medal with «?». Badges are
 * self-contained content art, so their metal colors are fixed and do not
 * follow the interface theme.
 */

import { renderScene } from './AchievementScenes.js';
import { CAT_FRAME } from './catTrail.js';

const PALETTES = [
    ['#F2C091', '#C9824A', '#8E5428', '#4A2A12'],
    ['#F4F7FA', '#C6CED6', '#8B96A2', '#3E4650'],
    ['#FFE79A', '#EDBB32', '#B4840C', '#5C4103'],
    ['#DDF7FA', '#8DD3DE', '#4A9AAA', '#1E4F5A'],
    ['#E9E3FF', '#A898FF', '#6C55E0', '#2F2180'],
    ['#FFD6E8', '#F27BAE', '#BE3B78', '#5E1636'],
    ['#FFE6BF', '#FFA23F', '#DA5616', '#6E2105']
];
// One-off rosettes: crimson pleats around a gold rim. Secret medals: plain steel.
const CRIMSON = ['#FFD0D4', '#EE5A66', '#B02638', '#4C0C16'];
const GOLD = PALETTES[2];
const STEEL = ['#E2E6EB', '#A3ABB5', '#646C77', '#262A31'];
const RUBY = ['#FFB3B8', '#E5484D', '#9E2329'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const CX = 60;
const CY = 60;
const LIGHT = [-0.55, -0.83];
const SHIELD = [[-30, -34], [0, -38], [30, -34], [33, -8], [27, 14], [15, 30], [0, 38], [-15, 30], [-27, 14], [-33, -8]];
// Scenes are drawn around (60,54); round faces sit lower and are smaller than shields.
const ROUND_FIT = 'translate(60 61) scale(0.86) translate(-60 -54)';
const SHIELD_FIT = 'translate(60 58) scale(0.9) translate(-60 -54)';
const ROSETTE_Y = 56;
const ROSETTE_FIT = `translate(60 ${ROSETTE_Y + 1}) scale(0.86) translate(-60 -54)`;
// Scene gradient and clip ids must be unique per badge on the page.
let sceneSeq = 0;

const f = n => n.toFixed(1);
const P = list => list.map(q => `${f(q[0])},${f(q[1])}`).join(' ');
const fill = color => `fill="${color}"`;
const line = (color, width, extra = '') => `fill="none" stroke="${color}" stroke-width="${width}"${extra && ' ' + extra}`;
const clampTier = tier => Math.max(1, Math.min(7, Math.round(Number(tier)) || 1));
const offset = (rel, scale = 1, dy = 0) => rel.map(q => [CX + q[0] * scale, CY + dy + q[1] * scale]);
const scaled = (pts, k, cx = CX, cy = CY) => pts.map(q => [cx + (q[0] - cx) * k, cy + (q[1] - cy) * k]);
const ringPts = (r, n, turn = 0, cx = CX, cy = CY) => Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + turn + i * 2 * Math.PI / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});
const starPts = (cx, cy, R, r) => Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + i * Math.PI / 5, k = i % 2 ? r : R;
    return [cx + k * Math.cos(a), cy + k * Math.sin(a)];
});

/**
 * Collects shapes in paint order. Consecutive shapes of one style share a
 * single <path>, so a frame is a few dozen nodes instead of a few hundred;
 * callers order their loops so that shapes of one style follow each other
 * wherever the overlap allows.
 */
class Ink {
    constructor() {
        this.parts = [];
        this.style = '';
        this.d = '';
    }

    path(d, style) {
        if (style !== this.style) this.flush();
        this.style = style;
        this.d += d;
        return this;
    }

    poly(pts, style) {
        return this.path(`M${P(pts)}Z`, style);
    }

    circle(cx, cy, r, style) {
        return this.path(`M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`, style);
    }

    raw(markup) {
        this.flush();
        if (markup) this.parts.push(markup);
        return this;
    }

    flush() {
        if (this.d) this.parts.push(`<path d="${this.d}" ${this.style}/>`);
        this.d = '';
        this.style = '';
    }

    toString() {
        this.flush();
        return this.parts.join('');
    }
}

function toneIndex(dx, dy) {
    const k = (dx * LIGHT[0] + dy * LIGHT[1]) / (Math.hypot(dx, dy) || 1);
    return k > 0.35 ? 0 : k > -0.25 ? 1 : 2;
}

/** A faceted rim lit from the top left; returns the face inside it. */
function bevel(ink, outer, k, p, face, cx = CX, cy = CY) {
    const inner = scaled(outer, k, cx, cy);
    const facets = [[], [], []];
    outer.forEach((a, i) => {
        const j = (i + 1) % outer.length, b = outer[j];
        facets[toneIndex((a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cy)].push([a, b, inner[j], inner[i]]);
    });
    facets.forEach((list, tone) => list.forEach(quad => ink.poly(quad, fill(p[tone]))));
    if (face) ink.poly(inner, fill(face));
    ink.poly(scaled(outer, k - 0.05, cx, cy), line(p[2], 0.8));
    return inner;
}

function gem(ink, cx, cy, r, c = RUBY) {
    ink.poly([[cx, cy - r], [cx + r * 0.8, cy], [cx, cy]], fill(c[0]));
    ink.poly([[cx - r * 0.8, cy], [cx, cy - r], [cx, cy]], fill(c[1]));
    ink.poly([[cx - r * 0.8, cy], [cx, cy + r], [cx, cy]], fill(c[1]));
    ink.poly([[cx + r * 0.8, cy], [cx, cy + r], [cx, cy]], fill(c[2]));
}

/** The badge ribbon: tall enough for a 15-unit numeral, 12 px on a 96 px badge. */
function badgeRibbon(ink, p, text, last) {
    const y = 101, w = last ? 34 : 30;
    for (const d of [-1, 1]) {
        ink.poly([[CX + d * w, y - 3], [CX + d * (w + 11), y - 3], [CX + d * (w + 6), y + 5], [CX + d * (w + 11), y + 13], [CX + d * w, y + 13]], fill(p[2]));
    }
    ink.poly([[CX - w, y - 9], [CX + w, y - 9], [CX + w, y + 9], [CX - w, y + 9]], fill(p[1]));
    ink.poly([[CX - w, y - 9], [CX + w, y - 9], [CX + w, y - 5.5], [CX - w, y - 5.5]], fill(p[0]));
    // The last tier's ribbon carries a star at each end, around the numeral rather than in its place.
    if (last) for (const d of [-1, 1]) ink.poly(starPts(CX + d * (w - 8), y + 0.5, 4.8, 2), fill(p[3]));
    if (text) ink.raw(`<text x="${CX}" y="${f(y + 5.3)}" text-anchor="middle" font-family="Outfit, system-ui, sans-serif" font-size="15" font-weight="700" fill="${p[3]}">${text}</text>`);
}

/** The avatar frame's ribbon, sized to sit under the photo. */
function frameRibbon(ink, p, level, label, y) {
    const w = level >= 6 ? 32 : 28;
    for (const d of [-1, 1]) {
        ink.poly([[CX + d * w, y - 3], [CX + d * (w + 10), y - 3], [CX + d * (w + 5), y + 3], [CX + d * (w + 10), y + 9], [CX + d * w, y + 9]], fill(p[2]));
    }
    ink.poly([[CX - w, y - 7], [CX + w, y - 7], [CX + w, y + 6], [CX - w, y + 6]], fill(p[1]));
    ink.poly([[CX - w, y - 7], [CX + w, y - 7], [CX + w, y - 4], [CX - w, y - 4]], fill(p[0]));
    if (label) ink.raw(`<text x="${CX}" y="${y + 3.5}" text-anchor="middle" font-family="Outfit, system-ui, sans-serif" font-size="10" font-weight="600" fill="${p[3]}">${label}</text>`);
}

function laurel(ink, p) {
    const stems = [], leaves = [[], [], []], veins = [];
    for (const d of [-1, 1]) {
        const P0 = [CX + d * 8, CY + 40], P1 = [CX + d * 50, CY + 30], P2 = [CX + d * 42, CY - 26];
        const at = t => [(1 - t) ** 2 * P0[0] + 2 * (1 - t) * t * P1[0] + t * t * P2[0], (1 - t) ** 2 * P0[1] + 2 * (1 - t) * t * P1[1] + t * t * P2[1]];
        const tangent = t => {
            const x = 2 * (1 - t) * (P1[0] - P0[0]) + 2 * t * (P2[0] - P1[0]);
            const y = 2 * (1 - t) * (P1[1] - P0[1]) + 2 * t * (P2[1] - P1[1]);
            const m = Math.hypot(x, y);
            return [x / m, y / m];
        };
        stems.push(`M${f(P0[0])} ${f(P0[1])}Q${f(P1[0])} ${f(P1[1])} ${f(P2[0])} ${f(P2[1])}`);
        const leaf = (t, side, len, tone) => {
            const b = at(t), g = tangent(t), n = [-g[1] * side * d, g[0] * side * d];
            const dir = [g[0] * Math.cos(0.55) + n[0] * Math.sin(0.55), g[1] * Math.cos(0.55) + n[1] * Math.sin(0.55)];
            const tip = [b[0] + dir[0] * len, b[1] + dir[1] * len];
            const perp = [-dir[1], dir[0]], width = len * 0.32, mid = [(b[0] + tip[0]) / 2, (b[1] + tip[1]) / 2];
            leaves[tone].push(`M${f(b[0])} ${f(b[1])}Q${f(mid[0] + perp[0] * width)} ${f(mid[1] + perp[1] * width)} ${f(tip[0])} ${f(tip[1])}Q${f(mid[0] - perp[0] * width)} ${f(mid[1] - perp[1] * width)} ${f(b[0])} ${f(b[1])}Z`);
            veins.push(`M${f(b[0])} ${f(b[1])}L${f(mid[0])} ${f(mid[1])}`);
        };
        for (let i = 0; i < 6; i++) {
            const t = 0.14 + i * 0.15;
            leaf(t, 1, 11 - i * 0.6, 1);
            leaf(t + 0.06, -1, 10 - i * 0.6, 2);
        }
        leaf(1, 1, 9, 0);
    }
    ink.path(stems.join(''), line(p[2], 2.2, 'stroke-linecap="round"'));
    for (const tone of [2, 1, 0]) ink.path(leaves[tone].join(''), fill(p[tone]));
    ink.path(veins.join(''), line(p[3], 0.6, 'opacity=".5"'));
    for (const d of [-1, 1]) {
        const t = 0.08, x = (1 - t) ** 2 * (CX + d * 8) + 2 * (1 - t) * t * (CX + d * 50) + t * t * (CX + d * 42);
        const y = (1 - t) ** 2 * (CY + 40) + 2 * (1 - t) * t * (CY + 30) + t * t * (CY - 26);
        ink.circle(x, y, 2.2, fill(p[0]));
    }
    ink.circle(CX, CY + 41, 3.2, fill(p[2]));
}

/** Badge wings, lowest feather first; each feather's left and right halves share a path. */
function wings(ink, p, big) {
    const n = big ? 5 : 4;
    for (let j = n - 1; j >= 0; j--) {
        const by = CY - 14 + j * 7, len = (big ? 30 : 24) - j * 3.2, ty = by - 14 + j * 3;
        for (const d of [-1, 1]) {
            const bx = CX + d * 26, tx = CX + d * (26 + len);
            ink.poly([[bx, by - 3.5], [tx, ty], [tx - d * 4, ty + 5], [bx, by + 3.5]], fill(j % 2 ? p[2] : p[1]));
        }
        for (const d of [-1, 1]) {
            const bx = CX + d * 26, tx = CX + d * (26 + len);
            ink.poly([[bx, by - 3.5], [tx, ty], [bx + d * len * 0.5, by - 1]], fill(p[0]));
        }
    }
}

/** Wings for the avatar frame: rooted at the ring so the feathers stay outside the photo. */
function frameWings(ink, p, big) {
    const n = big ? 5 : 4;
    for (let j = n - 1; j >= 0; j--) {
        const by = CY - 22 + j * 8, len = (big ? 19 : 15) - j * 2.2, ty = by - 9 + j * 2;
        for (const d of [-1, 1]) {
            const bx = CX + d * 40, tx = CX + d * (40 + len);
            ink.poly([[bx, by - 3.2], [tx, ty], [tx - d * 3, ty + 4.5], [bx, by + 3.2]], `${fill(j % 2 ? p[2] : p[1])} stroke="${p[3]}" stroke-width="0.4" stroke-opacity=".5"`);
        }
        for (const d of [-1, 1]) {
            const bx = CX + d * 40, tx = CX + d * (40 + len);
            ink.poly([[bx, by - 3.2], [tx, ty], [bx + d * len * 0.5, by - 0.8]], fill(p[0]));
        }
    }
}

function rays(ink, p, inner = 20) {
    const w = inner > 20 ? 0.05 : 0.12;
    for (const tone of [0, 1]) {
        for (let i = tone; i < 16; i += 2) {
            const a = i * Math.PI / 8;
            ink.poly([[CX + inner * Math.cos(a - w), CY + inner * Math.sin(a - w)], [CX + 58 * Math.cos(a), CY + 58 * Math.sin(a)], [CX + inner * Math.cos(a + w), CY + inner * Math.sin(a + w)]], `${fill(p[tone])} fill-opacity="0.55"`);
        }
    }
}

function crown(ink, p, sideGems, y = CY - 41) {
    ink.poly([[CX - 15, y], [CX - 17, y - 13], [CX - 8, y - 6], [CX, y - 17], [CX + 8, y - 6], [CX + 17, y - 13], [CX + 15, y]], `${fill(p[1])} stroke="${p[2]}" stroke-width="0.8" stroke-linejoin="round"`);
    ink.poly([[CX - 15, y], [CX + 15, y], [CX + 15, y - 3], [CX - 15, y - 3]], fill(p[2]));
    gem(ink, CX, y - 17, 4);
    if (sideGems) for (const d of [-1, 1]) ink.circle(CX + d * 17, y - 13, 2.3, fill(RUBY[1]));
}

// Line icons on a 24-unit grid, drawn in the tier's light metal.
const GLYPHS = {
    tv: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2 12 7 7 2"/>',
    ten: '<path d="M5 8l3-2v12"/><rect x="12" y="6" width="7" height="12" rx="3.5"/>',
    thumbsDown: '<path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/>',
    flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    shapes: '<path d="M8.3 10a.7.7 0 0 1-.63-1.08L11.4 3a.7.7 0 0 1 1.2-.04L16.3 8.9a.7.7 0 0 1-.57 1.1Z"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/>',
    hourglass: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22"/><path d="M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2"/>',
    landmark: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M12 2 20 7H4z"/>',
    sparkles: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.58 6.14a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
    smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    camera: '<path d="m16 13 5.22 3.48a.5.5 0 0 0 .78-.42V7.87a.5.5 0 0 0-.75-.43L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    playCircle: '<circle cx="12" cy="12" r="10"/><path d="M10 8l6 4-6 4z"/>',
    bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
    pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    thumbsUp: '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
    wheel: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="2"/><path d="M12 2v8"/><path d="M12 14v8"/><path d="M2 12h8"/><path d="M14 12h8"/><path d="m4.93 4.93 5.66 5.66"/><path d="m13.41 13.41 5.66 5.66"/>',
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16v-3"/><path d="M11 16v-6"/><path d="M15 16v-9"/><path d="M19 16V4"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    cat: '<path d="M4 3l4 4h8l4-4v10a8 8 0 0 1-16 0Z"/><path d="M9 12h.01"/><path d="M15 12h.01"/><path d="M11 16l1 1 1-1"/>',
    pumpkin: '<ellipse cx="12" cy="14.5" rx="9" ry="7"/><path d="M12 7.5c-2.5 2-2.5 12 0 14"/><path d="M12 7.5c2.5 2 2.5 12 0 14"/><path d="M12 7.5V4c1-1 2.5-1 3 0"/>',
    tree: '<path d="M12 2 7 8h3l-4 6h3l-4 6h14l-4-6h3l-4-6h3z"/><path d="M12 20v2"/>',
    podium: '<path d="M2 21h20"/><path d="M9 21V10h6v11"/><path d="M3 21v-6h6"/><path d="M15 21v-4h6v4"/><path d="m12 3 .9 1.8 2 .3-1.45 1.4.35 2L12 7.55 10.2 8.5l.35-2L9.1 5.1l2-.3z"/>',
    gamepad: '<path d="M6 11h4"/><path d="M8 9v4"/><path d="M15 12h.01"/><path d="M18 10h.01"/><path d="M17.32 5H6.68a4 4 0 0 0-3.98 3.59C2.6 9.42 2 14.46 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.41-1.41A2 2 0 0 1 9.83 16h4.34a2 2 0 0 1 1.41.59L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.55-.6-6.58-.69-7.26A4 4 0 0 0 17.32 5z"/>',
    crown: '<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.3l4.27-3.67a.5.5 0 0 1 .8.52l-2.83 10.25a1 1 0 0 1-.96.73H5.81a1 1 0 0 1-.96-.73L2.02 6.02a.5.5 0 0 1 .8-.52l4.27 3.67a1 1 0 0 0 1.52-.3z"/><path d="M5 21h14"/>',
    dice: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M16 8h.01"/><path d="M8 8h.01"/><path d="M8 16h.01"/><path d="M16 16h.01"/><path d="M12 12h.01"/>',
    joystick: '<path d="M21 17a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2Z"/><path d="M6 15v-2"/><path d="M12 15V9"/><circle cx="12" cy="6" r="3"/>',
    ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>'
};
const QUESTION = '<path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>';

/** A line icon centred on the face; the shields' faces take a larger one. */
function glyph(paths, scale, p, cy, plate) {
    if (!paths) return '';
    const size = 24 * scale;
    const back = plate ? `<circle cx="${CX}" cy="${f(cy + 4)}" r="${f(size * 0.62)}" fill="${p[2]}" opacity=".45"/>` : '';
    return back + `<g transform="translate(${f(CX - size / 2)} ${f(cy + 4 - size / 2)}) scale(${scale})" fill="none" stroke="${p[0]}" stroke-width="${f(2.1 / scale * 1.25)}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
}

function accents(ink, level, p, cy) {
    if (level >= 5) for (const [x, y] of [[-24, -14], [24, -12], [-23, 14], [23, 14]]) ink.poly(starPts(CX + x, cy + y + 4, 3.8, 1.3), fill(p[0]));
    if (level === 7) ink.circle(CX, cy + 3, 25, line(p[1], 1, 'stroke-dasharray="1.5 2.5"'));
}

/** The achievement's illustrated scene, clipped to the frame face; '' when the icon has none. */
function illustration(icon, level, p, face, fit) {
    const uid = `ach${++sceneSeq}`;
    const art = renderScene(icon, level, uid);
    if (!art) return '';
    return `<clipPath id="${uid}-clip"><polygon points="${P(face)}"/></clipPath>`
        + `<g clip-path="url(#${uid}-clip)"><g transform="${fit}">${art}</g></g>`
        + `<polygon points="${P(face)}" ${line(p[2], 0.8)}/>`;
}

/**
 * The look (1..7) a tier of an achievement wears: the first tier is always 1,
 * the last always 7 and the ones between spread evenly, so the look grows
 * with the share of tiers reached and every step of the same achievement
 * looks different. An achievement with one tier, or a tier past its last,
 * wears 7.
 * @param {Object} def - catalog entry; without tiers it counts as seven
 * @param {number} tier - 1-based tier
 */
export function badgeLevel(def, tier) {
    const total = Math.max(1, Math.min(7, def?.tiers?.length || 7));
    const reached = Math.min(clampTier(tier), total);
    return total === 1 ? 7 : 1 + Math.round((reached - 1) * 6 / (total - 1));
}

function tieredArt(def, tier, label) {
    const real = clampTier(tier);
    const level = badgeLevel(def, real);
    const p = PALETTES[level - 1];
    const shield = level >= 3;
    const ink = new Ink();
    if (level === 7) rays(ink, p);
    if (level >= 5) wings(ink, p, level >= 6);
    if (level === 4) laurel(ink, p);
    // I: a smooth round medal; II: an eight-sided one with rivets; III and up: a shield.
    const outline = shield ? offset(SHIELD, 1, -2) : level === 2 ? ringPts(37, 8, Math.PI / 8) : ringPts(36, 28);
    const face = bevel(ink, outline, shield ? 0.8 : 0.78, p, p[3]);
    if (level === 2) for (const [x, y] of ringPts(33, 8, Math.PI / 8)) ink.circle(x, y, 1.7, `${fill(p[0])} stroke="${p[3]}" stroke-width="0.5"`);
    const scene = illustration(def?.icon, real, p, face, shield ? SHIELD_FIT : ROUND_FIT);
    if (scene) ink.raw(scene);
    else {
        const top = shield ? CY - 9 : CY - 6;
        ink.raw(glyph(GLYPHS[def?.icon], shield ? 1.42 : 1.3, p, top, level >= 4));
        accents(ink, level, p, top);
    }
    if (level === 4 || level === 5) gem(ink, CX, CY - 42, 6);
    if (level >= 6) crown(ink, p, level === 7);
    if (level >= 2) badgeRibbon(ink, p, label ? ROMAN[real - 1] : '', level === 7);
    return String(ink);
}

/** A one-off achievement: a pleated rosette on two ribbon tails, with no tier number. */
function rosetteArt(def) {
    const p = CRIMSON, cy = ROSETTE_Y;
    const ink = new Ink();
    for (const d of [-1, 1]) {
        ink.poly([[CX + d * 3, cy + 26], [CX + d * 17, cy + 22], [CX + d * 31, cy + 56], [CX + d * 23.5, cy + 51], [CX + d * 18, cy + 59], [CX + d * 6, cy + 30]], fill(p[2]));
    }
    for (const d of [-1, 1]) ink.poly([[CX + d * 10, cy + 25], [CX + d * 17, cy + 22], [CX + d * 31, cy + 56], [CX + d * 27, cy + 53.5]], fill(p[1]));
    const pleats = (R, r, n, turn) => Array.from({ length: 2 * n }, (_, i) => {
        const a = -Math.PI / 2 + turn + i * Math.PI / n, k = i % 2 ? r : R;
        return [CX + k * Math.cos(a), cy + k * Math.sin(a)];
    });
    ink.poly(pleats(45, 39, 18, 0), fill(p[2]));
    ink.poly(pleats(42, 37, 18, Math.PI / 18), fill(p[1]));
    ink.circle(CX, cy, 38.5, line(p[0], 0.8, 'opacity=".6"'));
    const face = bevel(ink, ringPts(35, 28, 0, CX, cy), 0.8, GOLD, GOLD[3], CX, cy);
    const scene = illustration(def?.icon, 5, GOLD, face, ROSETTE_FIT);
    ink.raw(scene || glyph(GLYPHS[def?.icon], 1.3, GOLD, cy - 4, false));
    return String(ink);
}

/** A secret achievement not yet earned: a plain steel medal with «?», the same for all of them. */
function secretArt() {
    const p = STEEL;
    const ink = new Ink();
    bevel(ink, ringPts(36, 28), 0.78, p, p[3]);
    ink.raw(glyph(QUESTION, 1.75, p, CY - 4, false));
    return String(ink);
}

/**
 * SVG markup of one badge.
 * @param {Object} def - catalog entry
 * @param {number} tier - 1-based tier to draw (a one-off wears its rosette)
 * @param {{title?: string, label?: boolean, secret?: boolean}} [options] -
 *   title: accessible name (otherwise the badge is decorative); label: false
 *   leaves the ribbon blank for small sizes, where the numeral is unreadable;
 *   secret: the common «?» medal instead of the achievement's art, for a secret
 *   achievement not yet earned (pass a title that does not name it)
 */
export function renderBadge(def, tier, { title = '', label = true, secret = false } = {}) {
    const a11y = title ? ` role="img" aria-label="${String(title).replace(/[&<>"]/g, '')}"` : ' aria-hidden="true"';
    const art = secret ? secretArt() : def?.oneOff ? rosetteArt(def) : tieredArt(def, tier, label);
    return `<svg class="achievement-badge${secret ? ' achievement-badge--secret' : ''}" viewBox="0 0 120 120"${a11y}>${art}</svg>`;
}

/**
 * Profile rank frame around the avatar: the same metals and ornaments as the
 * badge looks drawn as a ring. The ring's inner edge (radius 39 of 120) sits
 * on the avatar's edge, so the overlay is sized 120/78 of the avatar.
 * @param {number} level - rank 1..7, or CAT_FRAME for the cat's
 * @param {{label?: boolean, compact?: boolean}} [options] - label: false leaves
 *   the ribbon blank for small previews; compact: no rays and wings, which
 *   reach past the ring, and a firmer outline, for a small avatar next to text
 *   (the cat's frame is one picture and stays whole)
 */
export function renderAvatarFrame(level, { label = true, compact = false } = {}) {
    if (Number(level) === CAT_FRAME) return kittyFrame(label);
    const rank = Math.max(1, Math.min(7, Number(level) || 1));
    const p = PALETTES[rank - 1];
    const ink = new Ink();
    // The frame sits above the photo, so rays and wings start outside the ring.
    if (!compact && rank === 7) rays(ink, p, 45);
    if (!compact && rank >= 5) frameWings(ink, p, rank >= 6);
    if (rank === 4) laurel(ink, p);
    bevel(ink, ringPts(46, 40), 0.85, p, '');
    // A dark outline keeps pale metals (silver, platinum) visible on the light theme.
    ink.circle(CX, CY, 46, line(p[3], compact ? 2 : 0.9, 'opacity=".7"'));
    ink.circle(CX, CY, 39.2, line(p[3], 0.7, 'opacity=".7"'));
    // II: a second, inner band.
    if (rank >= 2) {
        ink.circle(CX, CY, 40.7, line(p[0], 2.2));
        ink.circle(CX, CY, 42, line(p[2], 0.6));
    }
    // III: notches around the rim and rivets.
    if (rank >= 3) {
        let notches = '';
        for (let i = 0; i < 40; i++) {
            const a = i * Math.PI / 20;
            notches += `M${f(CX + 43.6 * Math.cos(a))} ${f(CY + 43.6 * Math.sin(a))}L${f(CX + 45.6 * Math.cos(a))} ${f(CY + 45.6 * Math.sin(a))}`;
        }
        ink.path(notches, line(p[2], 0.7));
        for (let i = 0; i < 8; i++) {
            const a = -Math.PI / 2 + Math.PI / 8 + i * Math.PI / 4;
            ink.circle(CX + 43.6 * Math.cos(a), CY + 43.6 * Math.sin(a), 2.3, `${fill(p[0])} stroke="${p[3]}" stroke-width="0.6"`);
        }
    }
    if (rank === 4 || rank === 5) gem(ink, CX, CY - 47, 6);
    if (rank === 5) for (const d of [-1, 1]) gem(ink, CX + d * 46, CY, 4.2);
    // The crown rests on the ring; higher, its centre gem (17 + 4 units above the base) leaves the viewBox.
    if (rank >= 6) crown(ink, p, rank === 7, CY - 37);
    frameRibbon(ink, p, rank, label ? (rank === 7 ? '★ VII ★' : ROMAN[rank - 1]) : '', CY + 41);
    return `<svg class="rank-frame${compact ? ' rank-frame--compact' : ''}" viewBox="0 0 120 120" aria-hidden="true">${ink}</svg>`;
}

/**
 * The cat's frame: a 2280x1900 picture around (1140, 990), scaled so its
 * opening (radius 709) overlaps the photo's edge like the rank rings do.
 * The lettering is part of a second picture, left out of small previews.
 */
function kittyFrame(label) {
    const k = 38.6 / 709, x = CX - 1140 * k, y = CY - 990 * k;
    const path = `src/shared/assets/frames/kitty${label ? '-label' : ''}.webp`;
    const url = globalThis.chrome?.runtime?.getURL ? globalThis.chrome.runtime.getURL(path) : '/' + path;
    const s = `<image href="${url}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${(2280 * k).toFixed(2)}" height="${(1900 * k).toFixed(2)}"/>`;
    return `<svg class="rank-frame rank-frame--cat" viewBox="0 0 120 120" aria-hidden="true">${s}</svg>`;
}

export const BADGE_ICONS = Object.keys(GLYPHS).concat('clapper');
