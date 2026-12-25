// The Popcorn mascot: lives in the navigation bar, walks, can be picked up, shaken and thrown, and reacts to
// what happens in the extension. Navigation.js loads it on pages with the bar (mountMascot); pages and services
// tell it what happens with a document event: document.dispatchEvent(new CustomEvent('mascot:signal',
// { detail: { type } })) with type 'rated', 'added', 'error', 'loading' or 'player' with on: true/false, and
// 'enabled' after the switch below changed in this tab (other tabs hear it through the storage event).
// The renderer and engine come from the prototype in scratch/ (make-mascot-module.cjs).
import { W, H, CX, TOP0, PAL, OUTLINE, TICK, R, ST, LIVE, IDLE, emoteFrame, emoteAnchor } from './mascotArt.js';

const SLEEP_MS = 3 * 60 * 1000; // falls asleep after three minutes without the pointer, keys or the wheel
// The switch in Settings: localStorage[SWITCH] = 'off' keeps it away (the browser rig sets it for its screenshots).
const SWITCH = 'movieExtension.mascot';
let mounted = null, enabled = false, watching = false, loadingOff = 0;
const switchedOn = () => { try { return localStorage.getItem(SWITCH) !== 'off'; } catch { return true; } };

// Shows it, or hides it while the switch is off; returns the engine while it is shown, else null.
export function mountMascot() {
  if (!watching) {
    watching = true;
    addEventListener('storage', e => { if (e.key === SWITCH || e.key === null) apply(); });
    document.addEventListener('mascot:signal', onSignal);
  }
  return apply();
}

function onSignal(e) {
  const d = e.detail || {};
  if (d.type === 'enabled') { apply(); return; }
  if (!mounted) return;
  // a page that shows its loader and never says it is done does not keep it waiting
  if (d.type === 'loading') { clearTimeout(loadingOff); mounted.setFlag('loading', !!d.on); if (d.on) loadingOff = setTimeout(() => mounted.setFlag('loading', false), 15000); }
  else if (d.type === 'player') mounted.setFlag('player', !!d.on);
  else if (!enabled) return;
  else if (d.type === 'added') mounted.event('added', { el: d.el || document.activeElement });
  else if (d.type === 'rated' || d.type === 'error') mounted.event(d.type);
}

function apply() {
  enabled = switchedOn();
  if (mounted) { mounted.setEnabled(enabled); return enabled ? mounted : null; }
  if (!enabled) return null;
  const header = document.querySelector('.nav-header');
  if (!header || !document.getElementById('navLogo')) return null;
  if (!document.querySelector('link[data-mascot-style]')) {
    const link = document.createElement('link'); link.rel = 'stylesheet'; link.dataset.mascotStyle = '';
    link.href = chrome.runtime.getURL('src/shared/styles/mascot.css'); document.head.appendChild(link);
  }
  const make = (tag, cls) => { const e = document.createElement(tag); e.className = cls; e.setAttribute('aria-hidden', 'true'); document.body.appendChild(e); return e; };
  const el = { header, hit: make('div', 'mascot-hit'), layer: make('canvas', 'mascot-layer'), shadow: make('canvas', 'mascot-shadow'), sprite: make('canvas', 'mascot-sprite') };
  el.layer.hidden = true;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const opt = { pal: 'color', light: document.documentElement.classList.contains('light-theme'), size: 44, reduced: motion.matches };
  const flags = { loading: false, empty: false, player: false };
  mounted = engine(el, opt, flags);
  new MutationObserver(() => { const light = document.documentElement.classList.contains('light-theme'); if (light !== opt.light) { opt.light = light; mounted.repaint(); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const bar = document.getElementById('navMenu');
  if (bar) { let first = true; new ResizeObserver(() => { if (first) { first = false; return; } mounted.relayout(); }).observe(bar); }
  motion.addEventListener('change', () => { opt.reduced = motion.matches; mounted.repaint(); });
  watchEmpty();
  return mounted;
}

// An empty list: pages mark their main empty state with data-mascot-empty (Ratings, Bookmarks, a search that
// found nothing), and it looks sad while one is on screen. Its own canvases move every frame: those changes
// are skipped before anything is checked.
function watchEmpty() {
  const own = node => node.parentNode === document.body && typeof node.className === 'string' && node.className.startsWith('mascot-');
  const check = () => { pending = 0; mounted?.setFlag('empty', [...document.querySelectorAll('[data-mascot-empty]')].some(e => e.checkVisibility())); };
  let pending = 0;
  new MutationObserver(records => {
    if (pending || records.every(r => own(r.target))) return;
    pending = setTimeout(check, 200);
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
  check();
}

function engine(el, opt, flags) {
'use strict';
// ---------- rendering ----------
// Two canvases. The sprite has its own small canvas: a move is only a transform (no repaint), and the picture is
// redrawn only when it changes, from a cached 32x32 bitmap of the frame (one drawImage, or one per run of rows
// when it leans). The effects canvas covers the window but has no pixels while there are no effects, and only
// the box around the effects is cleared and redrawn, and only while something in it moves.
const fxc = el.layer, fx = fxc.getContext('2d'), sc = el.sprite, sx = sc.getContext('2d'), hit = el.hit, header = el.header;
let DPR = 1, K = 1, CELL = 1; // device px per cell, CSS px per cell
// Sprite canvas in cells: the frame's column 0 sits at OX (room for a lean and an emote beside the head), its
// row 0 at PAD (room for an emote above the head); 6 rows under the feet hold the rocket flame.
const SW = 52, PAD = 12, SH = PAD + 38, OX = 10;
const shc = el.shadow, shx = shc.getContext('2d'), SHW = 24, SHH = 3; // the shadow's own canvas, in cells
const cache = new Map();
const frameOf = (st, key = JSON.stringify(st)) => { let f = cache.get(key); if (!f) { f = R(st).map(([k, c]) => { const [x, y] = k.split(',').map(Number); return [x, y, c]; }); cache.set(key, f); if (cache.size > 900) cache.delete(cache.keys().next().value); } return f; };
const col = c => c === 'O' ? (opt.light ? OUTLINE.light[opt.pal] : OUTLINE.dark) : PAL[opt.pal][c];
const FLAME = { color: ['#fff3b0', '#ffb02e', '#ff5a36'], mono: ['#ffffff', '#d4d4d8', '#a1a1aa'] };
const bmp = new Map();
function bitmapOf(key, cells) {
  const k2 = key + '|' + opt.pal + (opt.light ? 'L' : 'D'); let b = bmp.get(k2);
  if (!b) { b = new OffscreenCanvas(W, H); const g = b.getContext('2d'); for (const [x, y, c] of cells) { g.fillStyle = col(c); g.fillRect(x, y, 1, 1); } bmp.set(k2, b); if (bmp.size > 400) bmp.delete(bmp.keys().next().value); }
  return b;
}
let shown = '', placed = '';
const topOf = cells => cells.top ?? (cells.top = Math.min(...cells.map(c => c[1])));
// Each row moves sideways by round(sh * (row - pivot)) cells: a pixel-exact lean or swing.
// emo: {id, at, cells, alpha, right} from emoteFrame; it follows the lean of the head's top row. `right` puts an
// emote meant for above the head beside it instead (at home in the bar there is no room above).
function paintSprite(key, cells, sh, pivot, flame, alpha, emo) {
  const offs = []; for (let r = 0; r < H; r++) offs.push(Math.round(sh * (r - pivot)));
  const id = key + '|' + opt.pal + opt.light + '|' + offs.join(',') + '|' + alpha + '|' + (emo ? emo.id + emo.alpha + emo.right : '');
  if (!flame && id === shown) return;
  shown = id;
  sx.clearRect(0, 0, sc.width, sc.height); sx.globalAlpha = alpha; sx.imageSmoothingEnabled = false;
  const b = bitmapOf(key, cells);
  for (let r = 0; r < H;) { let e = r + 1; while (e < H && offs[e] === offs[r]) e++; sx.drawImage(b, 0, r, W, e - r, (OX + offs[r]) * K, (PAD + r) * K, W * K, (e - r) * K); r = e; }
  if (flame) { const F = FLAME[opt.pal];
    for (const fxp of [12, 18]) { const L = Math.max(1, Math.round(flame + Math.random() * 1.6 - 0.8));
      for (let r = 0; r < L; r++) { const row = 31 + r, off = OX + Math.round(sh * (row - 31)); sx.fillStyle = r === 0 ? F[0] : r < L - 1 ? F[1] : F[2];
        if (r < L - 1 || L === 1) sx.fillRect((fxp + off) * K, (PAD + row) * K, 2 * K, K); else sx.fillRect((fxp + off + (Math.random() < 0.5 ? 0 : 1)) * K, (PAD + row) * K, K, K); } } }
  if (emo) {
    const top = topOf(cells), [ax, ay] = emo.at === 'top' && emo.right ? [35, top + 9] : emoteAnchor(emo.at, top), off = OX + offs[Math.max(0, Math.min(H - 1, top))];
    sx.globalAlpha = alpha * emo.alpha;
    for (const back of [true, false]) { sx.globalCompositeOperation = back ? 'destination-over' : 'source-over';
      for (const [x, y, c, b2] of emo.cells) if (b2 === back) { sx.fillStyle = col(c); sx.fillRect((off + ax + x) * K, (PAD + ay + y) * K, K, K); } }
    sx.globalCompositeOperation = 'source-over';
  }
  sx.globalAlpha = 1;
}
// Anchor (x, y) in CSS px: x = the frame's middle column, y = the bottom edge of the outline row under the feet.
// The canvas lands on whole device pixels, so the cells stay sharp.
function placeSprite(x, y) {
  const tx = (Math.round(x * DPR) - (16 + OX) * K) / DPR, ty = (Math.round(y * DPR) - (PAD + 32) * K) / DPR, id = tx + ',' + ty;
  if (id !== placed) { placed = id; sc.style.transform = `translate(${tx}px, ${ty}px)`; }
}
// The shadow (in the dark theme a faint pool of light): a flat pixel oval on the ground under the feet, w cells wide, 3 rows; smaller and fainter the higher
// it is. Repainted only when its width, strength or the theme change; moved by a transform.
let shadowShown = '', shadowPlaced = '';
function paintShadow(w, a) {
  const id = w + '|' + a + '|' + opt.light; if (id === shadowShown) return; shadowShown = id;
  shx.clearRect(0, 0, shc.width, shc.height); if (w <= 0 || a <= 0) return;
  shx.fillStyle = opt.light ? '#18181b' : '#ffffff'; shx.globalAlpha = a; // dark theme: a pool of light, a shadow would vanish on #09090b
  [w - 6, w, w - 6].forEach((rw, r) => { rw = Math.max(2, rw); shx.fillRect(((SHW - rw) >> 1) * K, r * K, rw * K, K); });
  shx.globalAlpha = 1;
}
// x: the centre column of the feet; y: the ground line (the shadow's bottom row ends on it).
function placeShadow(x, y) {
  const tx = (Math.round(x * DPR) - (SHW >> 1) * K) / DPR, ty = (Math.round(y * DPR) - SHH * K) / DPR, id = tx + ',' + ty;
  if (id !== shadowPlaced) { shadowPlaced = id; shc.style.transform = `translate(${tx}px, ${ty}px)`; }
}
// A loose kernel for the "added" flight: the 7 px lump of the core with its outline.
const KERN = (() => { const p = [[-1, -1, 'K'], [0, -1, 'K'], [-1, 0, 'K'], [0, 0, 'K'], [1, 0, 'k'], [0, 1, 'k'], [1, 1, 'k']]; const s = new Set(p.map(([a, b]) => a + ',' + b)), o = [];
  p.forEach(([a, b]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([u, v]) => { const k = (a + u) + ',' + (b + v); if (!s.has(k)) { s.add(k); o.push([a + u, b + v, 'O']); } })); return [...o, ...p]; })();
function drawCells(list, x, y, color, alpha = 1) { const X = Math.round(x * DPR), Y = Math.round(y * DPR); fx.globalAlpha = alpha; for (const [a, b, c] of list) { fx.fillStyle = color || col(c); fx.fillRect(X + a * K, Y + b * K, K, K); } fx.globalAlpha = 1; }
const ZGLYPH = [[0, 0], [1, 0], [2, 0], [3, 0], [2, 1], [1, 2], [0, 3], [1, 3], [2, 3], [3, 3]];
let fxOn = false;
function fxSize(on) { // the window-sized canvas only holds pixels while it has effects to show
  if (on === fxOn) return; fxOn = on; fxc.hidden = !on;
  if (on) { fxc.width = Math.round(innerWidth * DPR); fxc.height = Math.round(innerHeight * DPR); fxc.style.width = innerWidth + 'px'; fxc.style.height = innerHeight + 'px'; }
  else { fxc.width = 0; fxc.height = 0; }
}

// ---------- layout ----------
// `cramped`: a full bar leaves no place between the logo and the sections, so Popcorn waits off stage.
let zone = [0, 0], home = 0, navFloor = 52, pageFloor = 600, cramped = false, wanted = true;
function layout() {
  DPR = window.devicePixelRatio || 1;
  const hb = header.getBoundingClientRect();
  // Whole device pixels per cell, the nearest to the chosen size, never taller than the bar.
  const fit = Math.max(1, Math.floor((hb.height - 3) * DPR / 30));
  K = Math.min(fit, Math.max(1, Math.round(opt.size * DPR / 32))); CELL = K / DPR;
  sc.width = SW * K; sc.height = SH * K; sc.style.width = SW * CELL + 'px'; sc.style.height = SH * CELL + 'px'; shown = ''; placed = '';
  shc.width = SHW * K; shc.height = SHH * K; shc.style.width = SHW * CELL + 'px'; shc.style.height = SHH * CELL + 'px'; shadowShown = ''; shadowPlaced = '';
  if (fxOn) { fxOn = false; fxSize(true); }
  navFloor = hb.bottom - 1; pageFloor = innerHeight - 6;
  const logo = document.getElementById('navLogo').getBoundingClientRect(), menuEl = document.getElementById('navMenu'), half = 14 * CELL;
  const menu = menuEl && menuEl.getBoundingClientRect().width ? menuEl.getBoundingClientRect() : { left: logo.right + 3 + half * 2 + 16 };
  // 8 px from the logo itself: its link is 5 px wider on every side, the area that answers a press.
  zone = [logo.right + 3 + half, menu.left - 8 - half];
  home = zone[0] + 4;
  cramped = zone[1] < home;
  if (cramped) zone[1] = home;
}

// ---------- state ----------
// lv: popcorn in the bucket, 0..13. cx/cy: where the popcorn sits on the bucket, in cells (cy <= 0 is lifted
// off the rim); it lags behind the bucket's motion on a spring, so the two read as separate bodies.
const M = { x: 0, y: 0, vx: 0, vy: 0, mode: 'idle', t: 0, dur: 4000, i: 0, pivot: 31, th: 0, thv: 0, alpha: 1, target: 0, then: null, ev: null, flame: 0,
  lv: 13, cx: 0, cy: 0, cvx: 0, cvy: 0, px: 0, py: 0, bvx: 0, bvy: 0, rev: [], sgx: 0, sgy: 0, lastSpill: 0, lost: 0, tier: null, hit: false, impact: null, pops: [], popT: 0, glad: 0, emo: { k: null } };
let simT = 0; // time the engine has lived, ms (the emotes' and the idle acts' clock)
// Living idle: the act playing (a key of IDLE.acts) and when it started, when the next one may start, the last
// one (never twice running), whether its kick was given; the next blink, the current one and if it is double.
const LIFE = { act: null, t0: 0, next: 0, last: null, kicked: false, free: false, blink: 0, b0: -1e9, dbl: false };

const P = []; // particles: smoke, z, kernel (flying to the bucket), pop (a spilled kernel with physics)
const ptr = { x: -999, y: -999, active: performance.now(), over: false };
let clicks = [];
function status() {}
function set(mode, extra = {}) { Object.assign(M, { mode, t: 0, i: 0 }, extra); }
const rnd = (a, b) => a + Math.random() * (b - a);
const near = d => Math.hypot(ptr.x - M.x, ptr.y - (M.y - 18 * CELL)) < d;
const baseState = () => flags.loading ? ST[2] : flags.player ? ST[6] : flags.empty ? ST[3] : ST[0];
const busy = () => ['held', 'fall', 'impact', 'ignite', 'jet', 'touch', 'away'].includes(M.mode);
const atHome = () => Math.abs(M.y - navFloor) < 1 && ['idle', 'walk', 'event', 'await', 'sleep', 'wake'].includes(M.mode);
const G = 2400; // gravity, CSS px/s²
// impact tiers by the speed at contact: up to ~55 px of fall is soft, up to ~230 px it hurts (popcorn spills
// from ~125 px), higher knocks it out and throws popcorn out; from the bar to the floor the bucket empties
const TIER = v => v < 520 ? 'soft' : v < 1050 ? 'medium' : 'hard';
const lossFor = v => v < 780 ? 0 : v < 1050 ? (v < 920 ? 1 : 2) : 4 + Math.round((v - 1050) / 105);

function idleNext() {
  if (opt.reduced || flags.loading || flags.player) return set('idle', { dur: 1e9 });
  if (M.lv < 13) return set('idle', { dur: 600 }); // it refills first, then goes for a walk
  if (performance.now() - ptr.active > SLEEP_MS) return Math.abs(M.x - home) > 2 ? set('walk', { target: home, then: 'sleep' }) : set('sleep');
  if (zone[1] - zone[0] < 8 || Math.random() < 0.35) return set('idle', { dur: rnd(3000, 7000) });
  const t = Math.random() < 0.4 ? home : rnd(zone[0], zone[1]);
  if (Math.abs(t - M.x) < 10) return set('idle', { dur: rnd(3000, 6000) });
  set('walk', { target: t, then: null });
}
// One-shot reactions. Queued while the mascot is in the air or in a hand.
const queue = [];
function event(name, data = {}) {
  kick(); if (busy()) { if (!queue.find(q => q.name === name)) queue.push({ name, data }); return; }
  ptr.active = performance.now();
  if (name === 'added') {
    if (opt.reduced) { M.lv = Math.min(13, M.lv + 4); return set('event', { ev: { label: 'радуется: в списке', st: ST[4], from: 6, to: 15, keyOnly: true, emote: 'sparkle' } }); }
    const r = data.el?.isConnected ? data.el.getBoundingClientRect() : null;
    if (!r || !r.width) { M.lv = Math.min(13, M.lv + 4); return set('event', { ev: { label: 'радуется: в списке', st: ST[4], from: 6, to: 15, keyOnly: true, emote: 'sparkle' } }); }
    const sx = r.left + r.width / 2, sy = r.top + r.height / 2;
    P.push({ type: 'kernel', x0: sx, y0: sy, t: 0, life: 900 });
    return set('await', { dur: 900 });
  }
  if (name === 'rated') return set('event', { ev: { label: 'радуется оценке', st: ST[5], from: 0, to: 19, emote: 'heart' } });
  if (name === 'error') return set('event', { ev: { label: 'расстроен: ошибка сети', st: ST[7], from: 0, to: 48, next: 'refill', emote: 'cloud' } });
  if (name === 'refill') return set('event', { ev: { label: 'попкорн вернулся', st: ST[4], from: 6, to: 15, emote: 'sparkle' } });
  if (name === 'hello') return set('event', { ev: { label: 'здоровается', st: ST[1], from: 0, to: 25, emote: 'note' } });
  if (name === 'sleep') return set('walk', { target: home, then: 'sleep' });
}
function flushQueue() { const q = queue.shift(); if (q) event(q.name, q.data); }

// ---------- popcorn ----------
// A spilled kernel: flies out of the crown, bounces on the floor, lies there; swept away once the mascot is home.
function spill(n, vx0, vy0, spread) {
  n = Math.min(n, M.lv); if (n <= 0) return 0; M.lv -= n; M.lost += n;
  const top = M.y - 24 * CELL + M.cy * CELL;
  for (let k = 0; k < n * 2; k++) P.push({ type: 'pop', x: M.x + rnd(-8, 8) * CELL, y: top + rnd(-3, 2) * CELL, vx: vx0 + rnd(-spread, spread), vy: vy0 - rnd(0, spread * 0.8), t: 0, life: 1e9, f: Math.random() < 0.5, rest: false });
  while (P.filter(p => p.type === 'pop').length > 90) P.splice(P.findIndex(p => p.type === 'pop'), 1);
  return n;
}
function sweep() { let k = 0; for (const p of P) if (p.type === 'pop' && p.life > 1e8) { p.life = p.t + 2600 + 90 * k++; p.fade = p.life - 600; } }
// Crown surface of a level, per column: where a popped kernel lands.
const surf = new Map();
function surfaceAt(lv, x) { let s = surf.get(lv); if (!s) { s = {}; for (const [cx, cy, c] of frameOf({ crown: lv })) if ((c === 'K' || c === 'k') && (s[cx] === undefined || cy < s[cx])) s[cx] = cy; surf.set(lv, s); } return s[x] ?? (TOP0 - 2); }
// Refill: while it stands in the bar, kernels pop up out of the bucket one after another and land on the crown.
function refill(dt) {
  if (M.lv >= 13 && !M.pops.length) return;
  M.popT -= dt;
  if (M.lv + M.pops.length < 13 && M.popT <= 0 && M.pops.length < 2) { const x0 = CX + Math.round(rnd(-6, 6)); M.pops.push({ t: 0, x0, vx: rnd(-0.5, 0.5) }); M.popT = 300; }
  for (let n = M.pops.length - 1; n >= 0; n--) { const p = M.pops[n]; p.t += dt; const f = p.t / TICK; const x = p.x0 + p.vx * f, base = surfaceAt(M.lv, p.x0) - 1, y = base - 2.9 * f + 0.45 * f * f;
    p.pos = [x, y]; if (f > 2 && y >= surfaceAt(M.lv, Math.round(x)) - 1) { M.pops.splice(n, 1); M.lv = Math.min(13, M.lv + 1); M.cvy -= 4; if (M.lv === 13) { M.glad = 1200; M.lost = 0; } status(); } }
}

// ---------- update ----------
// Everything is in time, not in frames: the same result at 30, 60 or 144 frames a second and on a slow tick.
// The bucket's velocity is measured over the whole frame (a hand moves it between frames) and smoothed with a
// 27 ms time constant; the rest runs in steps of at most 16 ms.
function update(dt) {
  dt = Math.min(dt, 250); const s = dt / 1000;
  const bvx = (M.x - M.px) / Math.max(s, 0.001), bvy = (M.y - M.py) / Math.max(s, 0.001); M.px = M.x; M.py = M.y;
  const a = 1 - Math.exp(-dt / 27); M.bvx += (bvx - M.bvx) * a; M.bvy += (bvy - M.bvy) * a;
  for (let left = dt; left > 0.01; left -= 16) step(Math.min(16, left));
  simT += dt; lifeTick(); emoteTick();
}
// ---------- emotes ----------
// What it feels right now, from what is happening to it; null for nothing to say.
function wantEmote() {
  const m = M.mode, t = M.t;
  if (m === 'impact') {
    if (M.tier === 'hard') return t > 360 && t < 1700 ? 'dizzy' : t >= 2300 && t < 2800 ? 'sigh' : null;
    return M.tier === 'medium' && t > 120 && t < 1150 ? 'sweat' : null;
  }
  if (m === 'held') {
    if (M.shaking) return M.lv > 0 ? 'sweat' : 'anger';
    if (M.shook && t - M.shook < 1800 && M.lost) return 'anger';
    if (t < 650) return 'surprise';
    return t - (M.calm || 0) > 2500 ? 'sigh' : null;
  }
  if (m === 'event') return M.ev.emote || null;
  if (m === 'wake') return 'question';
  if (m === 'idle' || m === 'walk') {
    if (M.glad > 0) return 'sparkle';
    if (ptr.over && simT - ptr.overSince > 900) return 'heart'; // a pointer resting on it: petting
    const A = m === 'idle' && LIFE.act && IDLE.acts[LIFE.act], f = actFrame();
    if (A && A.emote && f >= A.emote[1] && f < A.emote[2]) return A.emote[0];
  }
  return null;
}
// A new emote starts its own clock; one that ends fades for 220 ms; a different one replaces it at once.
function emoteTick() {
  const want = wantEmote(), e = M.emo;
  if (want && want !== e.k) M.emo = { k: want, since: simT, gone: 0 };
  else if (want && e.gone) e.gone = 0;
  else if (!want && e.k && !e.gone) e.gone = simT;
  if (M.emo.gone && simT - M.emo.gone > 220) M.emo = { k: null };
}
// ---------- living idle ----------
// Acts play only while it stands at ease: in idle, full bucket, no event state, nobody petting it or near it.
// Anything else stops the act at once; once it is free again the next act waits 1.5-4 s at least.
// Frames of an act start on a tick of clock(), so the idle timer, which wakes on those ticks, shows every frame.
const actFrame = () => Math.floor((simT - LIFE.t0) / TICK);
const lifeFree = () => M.mode === 'idle' && !opt.reduced && baseState() === ST[0] && M.lv === 13 && !M.glad && !ptr.over && !M.pops.length && !near(320);
function startAct(name) {
  if (!name) { const names = Object.keys(IDLE.acts).filter(n => n !== LIFE.last); let r = Math.random() * names.reduce((a, n) => a + IDLE.acts[n].w, 0); name = names[names.length - 1];
    for (const n of names) { r -= IDLE.acts[n].w; if (r < 0) { name = n; break; } } }
  Object.assign(LIFE, { act: name, last: name, t0: simT - (clock() % TICK), kicked: false }); status();
}
function lifeTick() {
  if (opt.reduced) { if (LIFE.act) { LIFE.act = null; status(); } return; }
  const free = lifeFree();
  if (LIFE.act) { const A = IDLE.acts[LIFE.act], f = actFrame();
    if (!free || f >= A.f.length) { LIFE.act = null; LIFE.next = simT + rnd(IDLE.gap[0], IDLE.gap[1]); status(); }
    else if (A.kick && !LIFE.kicked && f >= A.kick[0]) { LIFE.kicked = true; M.cvy += A.kick[1]; } }
  else if (free) { if (!LIFE.free) LIFE.next = Math.max(LIFE.next, simT + rnd(1500, 4000)); if (simT >= LIFE.next) startAct(); }
  LIFE.free = free;
  // blinks, standing or walking: once every 2.2-6 s, sometimes twice in a row
  if (simT >= LIFE.blink) { LIFE.b0 = simT - (clock() % TICK); LIFE.dbl = Math.random() < IDLE.double; LIFE.blink = simT + rnd(IDLE.blink[0], IDLE.blink[1]); }
}
const blinking = () => { const t = simT - LIFE.b0; return LIFE.dbl ? t < TICK || (t >= 2 * TICK && t < 3 * TICK) : t < 2 * TICK; };
function step(dt) {
  M.t += dt; const s = dt / 1000;
  // the popcorn's spring: it lags sideways, lifts when the bucket drops fast, jiggles back
  const tx = Math.max(-1.5, Math.min(1.5, -M.bvx / 600)), ty = Math.max(-2, Math.min(0, -Math.max(0, M.bvy - 150) / 450));
  M.cvx += (260 * (tx - M.cx) - 16 * M.cvx) * s; M.cvy += (260 * (ty - M.cy) - 16 * M.cvy) * s; M.cx += M.cvx * s; M.cy += M.cvy * s;
  M.cx = Math.max(-1.5, Math.min(1.5, M.cx)); if (M.cy > 0) { M.cy = 0; M.cvy = -M.cvy * 0.3; } if (M.cy < -3) { M.cy = -3; M.cvy = Math.max(0, M.cvy); }
  M.glad = Math.max(0, M.glad - dt);
  // particles
  for (let n = P.length - 1; n >= 0; n--) { const p = P[n]; p.t += dt;
    if (p.t >= p.life) { P.splice(n, 1); if (p.type === 'kernel' && M.mode === 'await') { const was = M.lv; M.lv = Math.min(13, M.lv + 4); set('event', { ev: { label: 'радуется: в списке', st: ST[4], from: 6, to: 15, wasFull: was === 13, emote: 'sparkle' } }); } continue; }
    if (p.type === 'pop') { if (p.rest) continue; p.vy += G * s; p.x += p.vx * s; p.y += p.vy * s; const fl = pageFloor - 2 * CELL;
      if (p.x < 2 * CELL || p.x > innerWidth - 2 * CELL) { p.vx = -p.vx * 0.5; p.x = Math.max(2 * CELL, Math.min(innerWidth - 2 * CELL, p.x)); }
      if (p.y >= fl) { p.y = fl; if (p.vy > 140) { p.vy = -p.vy * 0.35; p.vx *= 0.6; } else { p.vy = 0; p.vx = 0; p.rest = true; } } continue; }
    if (p.type !== 'kernel') { p.x += p.vx * s; p.y += p.vy * s; if (p.type === 'z') p.x += Math.sin(p.t / 300) * 0.25; } }
  if (atHome() && !opt.reduced) refill(dt); else if (opt.reduced && atHome() && M.lv < 13) { M.lv = 13; status(); }

  const m = M.mode;
  if (m === 'idle') { M.y = navFloor; if (M.t > M.dur && !LIFE.act) idleNext(); if (!opt.reduced && !flags.loading && !flags.player && Math.abs(M.x - home) > 2 && zone[1] < M.x) set('walk', { target: home }); }
  else if (m === 'walk') {
    M.y = navFloor; const d = M.target - M.x, step = 34 * s;
    if (Math.abs(d) <= step) { M.x = M.target; M.then === 'sleep' ? set('sleep') : set('idle', { dur: rnd(2500, 6000) }); }
    else { M.x += Math.sign(d) * step; M.dir = Math.sign(d); }
  }
  else if (m === 'sleep') { M.y = navFloor; if (!opt.reduced && M.t - (M.zt || 0) > 1700) { M.zt = M.t; P.push({ type: 'z', x: M.x + 8 * CELL, y: M.y - 28 * CELL, vx: 6, vy: -16, t: 0, life: 2600 }); }
    if (performance.now() - ptr.active < 300 && near(220)) set('wake'); }
  else if (m === 'wake') { if (M.t > 5 * 140) set('idle', { dur: rnd(3000, 5000) }); }
  else if (m === 'event') { const e = M.ev, n = e.to - e.from; if (M.t > (opt.reduced ? 2400 : n * TICK)) { if (e.next) event(e.next); else { set('idle', { dur: rnd(2000, 4000) }); flushQueue(); } } }
  else if (m === 'held') {
    // pendulum: the lower body lags behind the hand, springs back, overshoots and settles
    const target = opt.reduced ? 0 : Math.max(-0.3, Math.min(0.3, -M.bvx * 0.00035));
    M.thv += (90 * (target - M.th) - 7 * M.thv) * s; M.th += M.thv * s; M.th = Math.max(-0.32, Math.min(0.32, M.th));
    if (Math.hypot(M.bvx, M.bvy) > 500) M.calm = M.t;
    // shaking: the bucket's direction flips at speed, twice or more within 0.7 s; then popcorn flies out
    const now = M.t; for (const [v, k] of [[M.bvx, 'sgx'], [M.bvy, 'sgy']]) if (Math.abs(v) > 380) { const sg = Math.sign(v); if (M[k] && sg !== M[k]) M.rev.push(now); M[k] = sg; }
    M.rev = M.rev.filter(t => now - t < 700); M.shaking = M.rev.length >= 2;
    if (M.shaking) { M.shook = now; if (now - M.lastSpill > 150 && M.lv > 0 && !opt.reduced) { M.lastSpill = now; spill(1, M.bvx * 0.45, Math.min(0, M.bvy * 0.45) - 220, 120); M.cvy -= 6; } }
  }
  else if (m === 'fall') {
    M.vy += G * s; const py = M.y; M.x += M.vx * s; M.y += M.vy * s;
    const half = 13 * CELL, top = 30 * CELL;
    if (M.x < half) { M.x = half; M.vx = Math.abs(M.vx) * 0.6; } if (M.x > innerWidth - half) { M.x = innerWidth - half; M.vx = -Math.abs(M.vx) * 0.6; }
    if (M.y - top < 0 && M.vy < 0) { M.y = top; M.vy = Math.abs(M.vy) * 0.4; }
    const onNav = M.vy > 0 && py <= navFloor && M.y >= navFloor && M.x >= zone[0] - 6 && M.x <= zone[1] + 6;
    if (onNav || M.y >= pageFloor) contact(onNav ? 'nav' : 'page');
    M.bounce = Math.max(0, (M.bounce || 0) - dt);
  }
  else if (m === 'impact') {
    const where = M.where, T = M.tier, end = { soft: where === 'nav' ? 220 : 650, medium: 1250, hard: 3000 }[T];
    M.y = where === 'nav' ? navFloor : pageFloor;
    if (M.t > end) { if (where === 'nav') { set('idle', { dur: rnd(1500, 3000) }); flushQueue(); } else set('ignite'); }
  }
  else if (m === 'ignite') { M.y = pageFloor; M.flame = 1.2 + M.t / 400; M.sacc = (M.sacc || 0) + dt; if (M.sacc >= 90) { M.sacc -= 90; smoke(1); } if (M.t > 550) { set('jet'); M.vy = -520; M.vx = 0; } }
  else if (m === 'jet') {
    const tx2 = home, ty2 = navFloor - 8, dx = tx2 - M.x, dy = ty2 - M.y, d = Math.hypot(dx, dy) || 1;
    const sp = Math.min(1000, d * 2.6 + 30), ax = (dx / d * sp - M.vx) * 4.5, ay = (dy / d * sp - M.vy) * 4.5;
    M.vx += ax * s; M.vy += ay * s; M.x += M.vx * s; M.y += M.vy * s + Math.sin(M.t / 120) * 0.15;
    M.flame = 2.2 + Math.min(2, Math.hypot(ax, ay) / 1500);
    M.sacc = (M.sacc || 0) + dt; if (M.sacc >= 40) { M.sacc -= 40; smoke(0); }
    if (d < 4 && Math.hypot(M.vx, M.vy) < 90) set('touch', { drop: true, vy: 0 });
  }
  else if (m === 'touch') {
    if (M.drop) { M.vy += 1800 * s; M.y += M.vy * s; if (M.y >= navFloor) { M.y = navFloor; M.drop = false; M.t = 0; dust(0); M.cvy -= 8; } else M.t = 0; }
    else if (M.t > 3 * 120 + 200) { sweep(); set('idle', { dur: rnd(2000, 4000) }); flushQueue(); }
  }
  else if (m === 'away') { // reduced motion: no flight, it fades out and reappears at home
    M.alpha = M.t < 200 ? 1 - M.t / 200 : Math.min(1, (M.t - 200) / 200); if (M.t >= 200 && !M.moved) { M.x = home; M.y = navFloor; M.moved = true; }
    if (M.t > 400) { M.alpha = 1; set('idle', { dur: 1e9 }); flushQueue(); }
  }
}
// Hitting the floor (page) or the bar (nav). The first contact of a fall decides how bad it was.
function contact(where) {
  const v = M.vy; M.y = where === 'nav' ? navFloor : pageFloor;
  if (!M.hit) { M.hit = true; M.tier = TIER(v); M.impactV = Math.round(v);
    const n = opt.reduced ? 0 : spill(lossFor(v), M.vx * 0.3, -(200 + v * 0.35), 140 + v * 0.12);
    M.impact = { v: Math.round(v), tier: M.tier, lost: n, where }; M.cvy -= Math.min(30, v / 70); dust(v); }
  if (M.tier === 'hard' && v >= 700 && where === 'page') { M.vy = -v * 0.3; M.vx *= 0.6; M.bounce = 120; return; }
  M.vx = 0; M.vy = 0; set('impact', { where });
}
function smoke(ground) { for (const fx of [-3, 3]) P.push({ type: 'smoke', x: M.x + fx * CELL + rnd(-2, 2), y: M.y + rnd(0, 3), vx: rnd(-25, 25) + (ground ? fx * 12 : -M.vx * 0.15), vy: ground ? rnd(-12, -4) : rnd(10, 40) - M.vy * 0.1, t: 0, life: rnd(500, 900) }); }
function dust(v) { if (opt.reduced) return; const n = v < 520 ? 1 : v < 1050 ? 2 : 3; for (const sd of [-1, 1]) for (let k = 0; k < n; k++) P.push({ type: 'smoke', x: M.x + sd * rnd(6, 12) * CELL, y: M.y - CELL, vx: sd * rnd(40, 80) * (0.6 + n * 0.3), vy: rnd(-25, -8), t: 0, life: rnd(350, 550) }); }

// ---------- pose for this moment ----------
function pose() {
  const m = M.mode, t = M.t, at = (list, ms) => list[Math.floor(t / ms) % list.length], once = (list, ms) => list[Math.min(list.length - 1, Math.floor(t / ms))];
  const look = () => { const ex = M.x, ey = M.y - 18 * CELL, dx = ptr.x - ex, dy = ptr.y - ey; return [Math.abs(dx) > 14 ? Math.sign(dx) : 0, Math.abs(dy) > 30 ? Math.sign(dy) : 0]; };
  const spilled = () => { const k = P.filter(p => p.type === 'pop'); if (!k.length) return [0, 1]; const avg = k.reduce((a, p) => a + p.x, 0) / k.length; return [Math.abs(avg - M.x) > 20 ? Math.sign(avg - M.x) : 0, 1]; };
  let st, sh = 0, pivot = 31, src = null;
  if (m === 'idle' || m === 'await') {
    const S = baseState(); src = S;
    if (S === ST[0] && !opt.reduced) { st = IDLE.breath(Math.floor(clock() / TICK) % 20); if (m === 'idle' && LIFE.act) { const f = IDLE.acts[LIFE.act].f; Object.assign(st, f[Math.min(f.length - 1, actFrame())]); } }
    else st = { ...(opt.reduced ? S.f[S.key || 0] : S.f[Math.floor(clock() / TICK) % S.f.length]) };
    if (m === 'await') { const kp = P.find(p => p.type === 'kernel'); if (kp) { const [kx, ky] = kernelPos(kp); st.eyes = 'open'; st.look = [Math.sign(kx - M.x), ky < M.y - 18 * CELL ? -1 : 0]; st.mouth = 'o'; delete st.parts; } }
    else if (M.pops.length && S === ST[0]) { st.eyes = 'up'; st.mouth = 'o'; delete st.parts; }
    else if ((M.glad > 0 || ptr.over) && S === ST[0]) { st.eyes = 'happy'; st.cheeks = true; st.mouth = 'smile'; delete st.parts; }
    else if (M.lv < 13 && S === ST[0]) { st.eyes = 'down'; st.mouth = 'flat'; delete st.parts; }
    else if (near(320) && st.eyes === undefined && S === ST[0]) st.look = look();
    if (S === ST[0] && !opt.reduced && (st.eyes === undefined || st.eyes === 'open') && blinking()) st.eyes = 'blink';
  }
  else if (m === 'walk') { st = { ...at(LIVE.walk, 140), look: [M.dir, 0] }; if (ptr.over) { st.eyes = 'happy'; st.cheeks = true; } else if (blinking()) st.eyes = 'blink'; sh = -0.06 * M.dir; }
  else if (m === 'sleep') st = opt.reduced ? LIVE.sleep[0] : at(LIVE.sleep, 150);
  else if (m === 'wake') st = once(LIVE.wake, 140);
  else if (m === 'event') { const e = M.ev, S = e.st; src = S; st = { ...(opt.reduced || e.keyOnly ? S.f[S.key || 0] : S.f[Math.min(e.to - 1, e.from + Math.floor(t / TICK))]) }; if (st.crown === 'over' && !e.wasFull) st.crown = M.lv; }
  else if (m === 'held') {
    const calm = t - (M.calm || 0) > 2500, after = M.shook && t - M.shook < 1800 && !M.shaking;
    if (M.shaking) st = { ...at(LIVE.held, 70), eyes: M.lv > 0 ? 'wide' : 'mad', mouth: M.lv > 0 ? 'o' : 'sad' };
    else if (after && M.lost) st = { ...LIVE.resigned[0], eyes: 'mad', mouth: M.lv ? 'flat' : 'sad', aL: 'out', aR: 'out' };
    else st = calm ? at(LIVE.resigned, 600) : at(LIVE.held, 130);
    sh = M.th; pivot = M.pivot;
  }
  else if (m === 'fall') { st = at(LIVE.fall, 90); if (M.bounce > 0) st = { ...LIVE.land[0] }; sh = Math.max(-0.12, Math.min(0.12, -M.vx / 4000)); }
  else if (m === 'impact') {
    const T = M.tier, lost = M.impact && M.impact.lost;
    if (T === 'soft') st = t < 160 ? { sq: 0.6, eyes: 'open', mouth: 'smile' } : { eyes: 'up', mouth: 'smile' };
    else if (T === 'medium') st = t < 120 ? { sq: 1, eyes: 'blink', mouth: 'flat', aL: 'out', aR: 'out' } : t < 320 ? { sq: 0.6, eyes: 'wide', mouth: 'o' } : t < 950 ? (lost ? { eyes: 'open', look: spilled(), mouth: 'sad' } : { eyes: 'blink', mouth: 'flat' }) : { eyes: 'up', mouth: 'o' };
    else { // hard: squash, knocked out, sees what it lost, sighs, looks up
      if (t < 360) st = once(LIVE.land, 120); else if (t < 1700) { st = { ...LIVE.land[2], sq: Math.round((0.3 + 0.3 * Math.sin(t / 140)) * 20) / 20 }; sh = 0.05 * Math.sin(t / 110); }
      else if (t < 2300) st = M.lv === 0 ? { eyes: 'down', mouth: 'sad', sq: 0.3 } : { eyes: 'open', look: spilled(), mouth: 'sad' };
      else if (t < 2600) st = { eyes: 'blink', mouth: 'flat', sq: 1 };
      else st = { eyes: 'up', mouth: 'o' };
    }
  }
  else if (m === 'ignite') st = LIVE.ignite[0];
  else if (m === 'jet') { const close = Math.hypot(home - M.x, navFloor - 8 - M.y) < 70; st = close ? LIVE.jet[1] : { ...LIVE.jet[0], look: [Math.sign(home - M.x), -1] }; sh = Math.max(-0.15, Math.min(0.15, -M.vx / 2500)); }
  else if (m === 'touch') st = M.drop ? LIVE.jet[1] : once(LIVE.touch, 120);
  else st = ST[0].f[0];
  // the popcorn: current level and its offset on the rim; kernels popping during a refill
  st = { ...st };
  if (st.crown === undefined || st.crown === 'full') st.crown = M.lv;
  if (typeof st.crown === 'number') {
    if (st.crown < 13 && (src === ST[0] || src === ST[2] || src === ST[5])) delete st.parts; // those pops land on a full crown
    if (st.crown > 0) { st.cdx = Math.round(M.cx); st.cdy = Math.round(M.cy); }
    if (M.pops.length && atHome()) st.parts = (st.parts || []).concat(M.pops.filter(p => p.pos).map(p => [Math.round(p.pos[0]), Math.round(p.pos[1])]));
  }
  return { st, sh, pivot };
}
function kernelPos(p) { const u = Math.min(1, p.t / p.life), tx = M.x, ty = M.y - 27 * CELL; const x = p.x0 + (tx - p.x0) * u, y = p.y0 + (ty - p.y0) * u - Math.sin(u * Math.PI) * 140; return [x, y]; }

// ---------- draw ----------
const KERN_M = KERN.map(([a, b, c]) => [-a, b, c]);
let hitId = '', fxAll = true, drawn = [];
// Effects: each particle remembers where and how it was drawn. Only the boxes of particles that moved, faded or
// went away are cleared, and only those particles (plus still ones under a cleared box) are drawn again.
// Kernels lying on the floor cost nothing until something moves near them.
function fxSpec(p) {
  const u = p.t / p.life;
  if (p.type === 'smoke') { const sz = 1 + Math.round(u * 2), cells = []; for (let a = 0; a < sz; a++) for (let b = 0; b < sz; b++) cells.push([a - (sz >> 1), b - (sz >> 1)]); return [p.x, p.y, cells, opt.light ? '#a1a1aa' : '#71717a', Math.round(0.55 * (1 - u) * 20) / 20]; }
  if (p.type === 'z') return [p.x, p.y, ZGLYPH, opt.light ? '#52525b' : '#a1a1aa', Math.round((u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85) * 20) / 20];
  if (p.type === 'kernel') { const [x, y] = kernelPos(p); return [x, y, KERN, null, 1]; }
  return [p.x, p.y, p.f ? KERN_M : KERN, null, p.fade && p.t > p.fade ? Math.round(Math.max(0, 1 - (p.t - p.fade) / 600) * 20) / 20 : 1];
}
const boxOf = (X, Y) => [X - 2 * K - 1, Y - 2 * K - 1, 7 * K + 2, 7 * K + 2];
const meets = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
function drawFx() {
  if (!P.length) { if (fxOn) { fxSize(false); drawn = []; } return; }
  if (!fxOn) { fxSize(true); fxAll = true; }
  const live = new Set(P), dirty = [], todo = [];
  if (fxAll) { fx.clearRect(0, 0, fxc.width, fxc.height); }
  else for (const p of drawn) if (!live.has(p)) dirty.push(p._box);
  for (const p of P) {
    const s = fxSpec(p), X = Math.round(s[0] * DPR), Y = Math.round(s[1] * DPR), id = X + ',' + Y + ',' + s[2].length + ',' + s[3] + ',' + s[4];
    if (fxAll || id !== p._id) { if (p._box && !fxAll) dirty.push(p._box); p._id = id; p._box = boxOf(X, Y); p._s = s; todo.push(p); }
  }
  if (!todo.length && !dirty.length) return;
  fxAll = false;
  for (const b of dirty) { fx.clearRect(b[0], b[1], b[2], b[3]); }
  const redraw = new Set(todo);
  if (dirty.length) for (const p of P) if (!redraw.has(p) && dirty.some(b => meets(b, p._box))) redraw.add(p);
  for (const p of P) if (redraw.has(p)) { const s = p._s; drawCells(s[2], s[0], s[1], s[3], s[4]); }
  drawn = P.slice();
}
// The ground under it: the bar while it is over the bar's walking zone and not below it, else the floor of the page.
// The higher above the ground, the smaller and fainter the shadow (gone at about 360 px up, it keeps a trace).
function drawShadow(x, y, sh, pivot) {
  const fx2 = x + Math.round(sh * (31 - pivot)) * CELL, inBar = y <= navFloor + 1 && fx2 >= zone[0] - 24 && fx2 <= zone[1] + 24;
  const ground = inBar ? navFloor : pageFloor, k = Math.min(1, Math.max(0, ground - y) / 360);
  const w = 2 * Math.round((20 - 12 * k) / 2), a = Math.round((opt.light ? 0.2 : 0.16) * (1 - 0.7 * k) * M.alpha * 50) / 50;
  paintShadow(w, a); placeShadow(fx2, ground);
}
function draw() {
  const { st, sh, pivot } = pose();
  if (st.parts) st.parts = st.parts.map(q => [Math.round(q[0]), Math.round(q[1]), ...q.slice(2)]); // the core rounds them too
  let x = M.x, y = M.y;
  if (M.mode === 'ignite') x += (Math.floor(M.t / 50) % 2 ? 1 : -1) * CELL;
  const key = JSON.stringify(st);
  const cells = frameOf(st, key);
  let emo = null;
  if (M.emo.k) { const e = emoteFrame(M.emo.k, simT - M.emo.since, opt.reduced);
    // above the head needs 11 free rows; at home in the bar the head is near the top of the window
    if (e) emo = { ...e, alpha: M.emo.gone ? 0.5 : 1, right: y - (32 - topOf(cells) + 11) * CELL < 2 }; }
  paintSprite(key, cells, sh, pivot, st.legs === 'jet' ? (M.flame || 1.5) : 0, M.alpha, emo);
  drawShadow(x, y, sh, pivot);
  placeSprite(x, y);
  const w = 26 * CELL, h = 29 * CELL, hx = Math.round(x - w / 2), hy = Math.round(y - h - CELL), id = hx + ',' + hy + ',' + w;
  if (id !== hitId) { hitId = id; hit.style.width = w + 'px'; hit.style.height = h + 'px'; hit.style.transform = `translate(${hx}px, ${hy}px)`; }
  drawFx();
}
function repaint() { shown = ''; shadowShown = ''; fxAll = true; hitId = ''; kick(); }

// ---------- input ----------
let drag = null;
addEventListener('pointermove', e => { ptr.x = e.clientX; ptr.y = e.clientY; ptr.active = performance.now(); });
for (const type of ['keydown', 'wheel']) addEventListener(type, () => { ptr.active = performance.now(); }, { passive: true, capture: true });
hit.addEventListener('pointerenter', () => { ptr.over = true; ptr.overSince = simT; });
hit.addEventListener('pointerleave', () => { ptr.over = false; });
function grab(ox, oy) { if (M.mode === 'await') { for (let n = P.length - 1; n >= 0; n--) if (P[n].type === 'kernel') P.splice(n, 1); }
  M.pops = []; hit.classList.add('held'); set('held', { th: 0, thv: 0, calm: 0, rev: [], sgx: 0, sgy: 0, shaking: false, shook: 0, lost: 0, lastSpill: -1e9, pivot: Math.max(2, Math.min(31, Math.round(32 + oy / CELL))) }); }
function throwAt(vx, vy) { const cap = v => Math.max(-1800, Math.min(1800, v)); hit.classList.remove('held');
  if (opt.reduced) { M.moved = false; return set('away', { alpha: 1 }); }
  set('fall', { vx: cap(vx), vy: cap(vy), bounce: 0, hit: false, tier: null }); }
hit.addEventListener('pointerdown', e => {
  if (e.button !== 0) return; e.preventDefault(); try { hit.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
  drag = { sx: e.clientX, sy: e.clientY, ox: e.clientX - M.x, oy: e.clientY - M.y, moved: false, hist: [[performance.now(), e.clientX, e.clientY]] };
});
hit.addEventListener('pointermove', e => {
  if (!drag) return; const now = performance.now();
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4) { drag.moved = true; grab(drag.ox, drag.oy); }
  if (!drag.moved) return;
  drag.hist.push([now, e.clientX, e.clientY]); if (drag.hist.length > 8) drag.hist.shift();
  M.x = e.clientX - drag.ox; M.y = e.clientY - drag.oy;
});
const release = () => {
  if (!drag) return; const d = drag; drag = null;
  if (!d.moved) { // a click: hello; four quick clicks make it dizzy
    hit.classList.remove('held'); const now = performance.now(); clicks = clicks.filter(t => now - t < 1600); clicks.push(now);
    if (busy()) return;
    if (M.mode === 'sleep') return set('wake');
    if (clicks.length >= 4 && !opt.reduced) { clicks = []; return set('event', { ev: { label: 'голова кружится', emote: 'dizzy', st: { f: LIVE.land.concat(Array(10).fill({ ...LIVE.land[2] })), key: 2 }, from: 0, to: 13 } }); }
    return event('hello');
  }
  const now = performance.now(), h = d.hist.filter(p => now - p[0] < 90), a = h[0] || d.hist[0], b = d.hist[d.hist.length - 1], dts = Math.max(16, b[0] - a[0]) / 1000;
  throwAt((b[1] - a[1]) / dts, (b[2] - a[2]) / dts);
};
hit.addEventListener('pointerup', release); hit.addEventListener('pointercancel', release);

// page events
function relayout() { if (!wanted) return; layout(); if (cramped !== paused) return setShown(!cramped); if (paused) return; if (!busy()) { M.y = navFloor; if (M.x < zone[0] || M.x > zone[1]) M.x = home; } repaint(); }
addEventListener('resize', relayout);
function setEnabled(on) { wanted = on; if (on) layout(); setShown(on && !cramped); }
function setShown(on) {
  for (const k of ['hit', 'shadow', 'sprite']) el[k].hidden = !on;
  if (!on) { if (drag) { drag = null; hit.classList.remove('held'); } fxSize(false); paused = true; cancelAnimationFrame(raf); raf = 0; clearTimeout(tmr); tmr = 0; return; }
  if (!paused) return;
  P.length = 0; queue.length = 0; M.lv = 13; M.pops = []; M.lost = 0; M.alpha = 1; M.emo = { k: null }; LIFE.act = null; ptr.over = false; ptr.active = performance.now();
  layout(); M.x = M.px = home; M.y = M.py = navFloor; M.cx = M.cy = M.cvx = M.cvy = M.bvx = M.bvy = 0; set('idle', { dur: 900 });
  paused = false; prev = performance.now(); repaint();
}

// ---------- loop ----------
// Display frames (rAF) run only while something moves across the screen: walking, a hand, a fall, the flight,
// flying kernels and smoke. When only the picture changes in place (an event's frames, a refill, the popcorn
// settling on the rim) a timer wakes it at the next frame of that animation, or about 30 times a second.
// Standing or sleeping, the timer waits for the next animation tick. A pointer near it, a click or an event
// brings display frames back at once. A hidden tab gets nothing at all.
let vnow = null; // a virtual clock for measurements; null means real time
function clock() { return vnow ?? performance.now(); }
let raf = 0, tmr = 0, prev = performance.now(), paused = false;
const restingPop = p => p.type === 'pop' && p.rest && !(p.fade && p.t > p.fade - 20);
// 0: every display frame. Otherwise the ms to wait.
function plan() {
  const m = M.mode;
  if (m !== 'idle' && m !== 'sleep' && m !== 'event' && m !== 'wake') return 0;
  if (P.some(p => p.type !== 'z' && !(p.type === 'pop' && p.rest))) return 0;
  let d = 1e9;
  const settling = Math.abs(M.cx) > 0.02 || Math.abs(M.cy) > 0.02 || Math.abs(M.cvx) > 0.05 || Math.abs(M.cvy) > 0.05 || Math.abs(M.bvx) + Math.abs(M.bvy) > 1;
  const fading = P.some(p => p.type === 'pop' && !restingPop(p)); // kernels on the floor fading out in place
  if (settling || fading || M.pops.length || (M.lv < 13 && atHome() && !opt.reduced)) d = 33;
  if (m === 'event') d = Math.min(d, opt.reduced ? 2400 - M.t : TICK - (M.t % TICK));
  else if (m === 'wake') d = Math.min(d, 140 - (M.t % 140));
  else if (m === 'sleep') d = Math.min(d, P.some(p => p.type === 'z') ? 75 : 150 - (M.t % 150));
  else d = Math.min(d, opt.reduced ? 1000 : TICK - (clock() % TICK), LIFE.act ? 1e9 : M.dur - M.t);
  for (const p of P) if (p.type === 'pop' && p.fade) d = Math.min(d, p.fade - p.t, p.life - p.t);
  if (M.emo.k) d = Math.min(d, 35);
  if (ptr.over && !M.emo.k && (m === 'idle' || m === 'walk')) d = Math.min(d, Math.max(0, ptr.overSince + 900 - simT));
  return Math.max(4, d + 1);
}
function tick(now) {
  const dt = Math.min(250, now - prev); prev = now;
  if (!paused) { update(dt); draw(); }
  schedule();
}
function frame(now) { raf = 0; tick(now); }
function schedule() {
  if (raf || tmr || paused || document.hidden) return;
  const d = plan();
  if (!d) { raf = requestAnimationFrame(frame); return; }
  tmr = setTimeout(() => { tmr = 0; tick(performance.now()); }, d);
}
function kick() { if (tmr) { clearTimeout(tmr); tmr = 0; } if (!raf && !paused && !document.hidden) raf = requestAnimationFrame(frame); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(raf); raf = 0; clearTimeout(tmr); tmr = 0; }
  else { prev = performance.now(); kick(); }
});
addEventListener('pointermove', e => { if (drag || ptr.over || near(400)) kick(); }, { passive: true });
document.addEventListener('pointerdown', kick, true);
document.addEventListener('click', kick, true);

const KEEP = 'mascotState', KEEP_MS = 30 * 60 * 1000;
function saveState() {
  try {
    if (paused) { sessionStorage.removeItem(KEEP); return; }
    const onBar = !busy() && Math.abs(M.y - navFloor) < 1;
    sessionStorage.setItem(KEEP, JSON.stringify({ at: Date.now(), lv: Math.min(13, M.lv + M.pops.length), dx: onBar ? Math.round(M.x - home) : 0, sleep: M.mode === 'sleep', quiet: Math.round(performance.now() - ptr.active) }));
  } catch { /* storage off: the next page starts fresh */ }
}
function restoreState() {
  let s = null; try { s = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); } catch { /* unreadable: start fresh */ }
  if (!s || !(Date.now() - s.at < KEEP_MS)) return;
  if (Number.isFinite(s.lv)) { M.lv = Math.max(0, Math.min(13, Math.round(s.lv))); M.lost = 13 - M.lv; }
  if (Number.isFinite(s.dx) && zone[1] >= zone[0]) M.x = M.px = Math.max(zone[0], Math.min(zone[1], home + s.dx));
  if (Number.isFinite(s.quiet)) ptr.active = performance.now() - Math.max(0, s.quiet);
  if (s.sleep) set('sleep');
}
addEventListener('pagehide', saveState);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveState(); });
layout(); M.x = M.px = home; M.y = M.py = navFloor; set('idle', { dur: 900 });
restoreState();
function helloOnce() { chrome.storage?.session?.get('mascotHello').then(r => { if (r.mascotHello) return; void chrome.storage.session.set({ mascotHello: true }); setTimeout(() => event('hello'), 700); }).catch(() => { /* no session storage: no hello */ }); }
if (cramped) setShown(false);
helloOnce();
kick();
return { event, setFlag: (k, v) => { if (flags[k] === v) return; kick(); flags[k] = v; ptr.active = performance.now(); if (!busy() && ['idle', 'walk', 'sleep', 'wake'].includes(M.mode)) set('idle', { dur: v ? 1e9 : rnd(2000, 4000) }); }, repaint, relayout, setEnabled, state: () => ({ mode: M.mode, lv: M.lv, lost: M.lost, tier: M.tier, x: M.x, y: M.y, home, navFloor, act: LIFE.act, emote: M.emo.k, flags: { ...flags } }) };
}
