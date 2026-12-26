// Popcorn's body: where he is, how he moves and falls, the popcorn on his rim, and the pose for this moment. It decides
// nothing by itself: scripts (mascotLife.js, mascotGames.js) call its actions and wait until `M.busy` is false.
// Everything is in time, not in frames: the same result at 30, 60 or 144 frames a second.
import { TICK, TOP0, CX, IDLE, LIVE, R } from './mascotArt.js';
import { MOVES } from './mascotMoves.js';

const FULL = 13; // popcorn in the bucket, 0..13
const G = 2300; // gravity, px/s²
const HANDS = 9; // the row of his raised hands: what he hangs by
export const HALF = 13,
    TALL = 24; // half his width and his height, in cells
const rnd = (a, b) => a + Math.random() * (b - a),
    clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// How bad a landing is, by the speed at contact; and how much popcorn it costs.
const tierOf = v => (v < 760 ? 'soft' : v < 1250 ? 'medium' : 'hard');
const lossOf = v => (v < 980 ? 0 : v < 1250 ? 1 : 4 + Math.round((v - 1250) / 90));

export function createBody({ stage, world, opt, pointer, sound, tell }) {
    const P = stage.particles;
    const M = {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        mode: 'idle',
        t: 0,
        busy: false,
        on: { kind: 'bar' },
        now: 0,
        zoom: 1,
        alpha: 1,
        dir: 1,
        lv: FULL,
        lost: 0,
        cx: 0,
        cy: 0,
        cvx: 0,
        cvy: 0,
        px: 0,
        py: 0,
        bvx: 0,
        bvy: 0,
        pops: [],
        popT: 0,
        refill: true,
        move: null,
        base: null,
        quick: null,
        face: null,
        th: 0,
        thv: 0,
        pivot: 31,
        flame: 0,
        carry: null,
        hat: null,
        look: true,
        rev: [],
        sgx: 0,
        sgy: 0,
        shaking: false,
        shook: -1e9,
        tier: null,
        emo: { k: null },
        hide: null,
        page: null
    };
    const B = { M, FULL };
    const cell = () => stage.CELL * M.zoom;
    B.cell = cell;
    B.half = () => HALF * stage.CELL;
    B.tall = () => TALL * stage.CELL;
    const set = (mode, busy = true, extra = {}) => Object.assign(M, { mode, t: 0, busy, umbrella: false, flame: 0 }, extra);
    B.stop = () => {
        M.move = null;
        M.quick = null;
        M.face = null;
        if (M.mode === 'walk') set('idle', false);
        else if (['idle', 'sit', 'hide'].includes(M.mode)) M.busy = false;
    };

    // ---------- places ----------
    // on: { kind: 'bar' }, { kind: 'floor' }, { kind: 'ledge', el, dx } (dx from the left edge of el), or null in the air.
    const rectOf = on => on.el.getBoundingClientRect();
    B.groundOf = on => (!on || on.kind === 'floor' ? world.floor : on.kind === 'bar' ? world.bar : rectOf(on).top);
    B.isOn = kind => M.on?.kind === kind;
    /** The size for a place: small in the bar, his own on the page. He grows and shrinks on the way. */
    function fit(bar) {
        const was = cell();
        stage.setCell(bar ? opt.barCell() : opt.pageCell());
        M.zoom = was / stage.CELL;
        if (Math.abs(M.zoom - 1) < 0.02) M.zoom = 1;
    }
    B.fit = fit;
    B.settle = (on, x = M.x) => {
        M.on = on;
        M.x = M.px = x;
        M.y = M.py = B.groundOf(on);
        if (on.kind === 'ledge') on.dx = x - rectOf(on).left;
        fit(on.kind === 'bar');
        M.zoom = 1;
        M.alpha = 1;
        M.hide = null;
        set('idle', false);
    };

    // ---------- actions ----------
    B.stand = () => {
        if (M.mode !== 'idle' && M.mode !== 'sit') set('idle', false);
        M.busy = false;
    };
    B.sit = () => set('sit', false);
    /** Plays a movement on the spot. */
    B.play = name => {
        const m = MOVES[name];
        if (!m) throw new Error('no move ' + name);
        if (!['idle', 'sit', 'hide'].includes(M.mode)) set('idle');
        M.move = { name, m, t: 0, i: -1 };
        M.busy = !m.loop;
        return waitFree;
    };
    B.quick = name => {
        M.quick = { name, m: MOVES[name], t: 0, i: -1 };
    };
    B.setBase = name => {
        if ((M.base?.name || null) === name) return;
        M.base = name ? { name, m: MOVES[name], t: 0, i: -1 } : null;
    };
    /** Walks to x (or to what a function returns every moment) until there, or until `until` says so. */
    B.goTo = (x, { gait = 'walk', until = null } = {}) => {
        M.move = null;
        set('walk', true, { target: x, gait, until });
        return waitFree;
    };
    /** A leap onto a place: { kind, el? }, at x. */
    B.leapTo = (on, x, high = 0) => {
        M.move = null;
        if (on.kind === 'ledge') on = { ...on, dx: x - rectOf(on).left };
        set('crouch', true, { leap: { on, x, high } });
        return waitFree;
    };
    /** Hops off the edge and floats down to the floor under an umbrella. */
    B.glideTo = x => {
        M.move = null;
        set('crouch', true, { leap: { glide: true, x } });
        return waitFree;
    };
    /** By rocket to the bar, or up to a card too high to leap onto: { kind: 'ledge', el } at x. */
    B.jetTo = (on, x) => {
        M.move = null;
        M.on = M.on || { kind: 'floor' };
        if (on.kind === 'ledge') on = { ...on, dx: x - rectOf(on).left };
        set('ignite', true, { dest: { on, x } });
        sound('ignite');
        return waitFree;
    };
    B.jetHome = () => B.jetTo({ kind: 'bar' }, world.home);
    const goal = () => {
        const { on, x } = M.dest;
        return [on.kind === 'ledge' ? rectOf(on).left + on.dx : on.kind === 'bar' ? world.home : x, B.groundOf(on) - 8];
    };
    B.sleep = () => {
        M.move = null;
        set('sleep', false, { zt: 0 });
    };
    B.wake = () => {
        set('idle');
        return B.play('wake');
    };
    const waitFree = () => !M.busy;
    B.free = waitFree;

    // the hand
    B.grab = (ox, oy) => {
        drop();
        fit(false);
        M.on = null;
        set('held', true, {
            th: 0,
            thv: 0,
            calm: 0,
            rev: [],
            sgx: 0,
            sgy: 0,
            shaking: false,
            shook: -1e9,
            lost: 0,
            lastSpill: -1e9,
            pivot: clamp(Math.round(32 + oy / cell()), 2, 31)
        });
    };
    B.hang = () => {
        drop();
        M.on = null;
        set('hang', true, { th: 0, thv: 0, pivot: HANDS });
    };
    B.squeeze = () => {
        drop();
        set('squeeze', true, { sqz: 0 });
    };
    B.release = (vx, vy, soft = false) => {
        if (opt.still) {
            M.moved = false;
            return set('away', true, { alpha: 1 });
        }
        const top = v => clamp(v, -1900, 1900);
        M.on = null;
        fit(false);
        M.ledges = world.ledges(B.half(), B.tall());
        set('fall', true, { vx: top(vx), vy: top(vy), bounce: 0, struck: false, tier: null, soft });
    };
    B.spring = () => {
        const k = M.sqz || 0;
        M.cvy -= 60 + 60 * k;
        sound('spring');
        B.release(rnd(-60, 60), -(420 + 780 * k), true);
    };
    function drop() {
        M.move = null;
        M.quick = null;
        M.pops = [];
        M.hide = null;
        M.umbrella = false;
        M.flame = 0;
    }

    // hide and seek
    B.hideAt = (spot, shown) => {
        M.move = null;
        M.on = null;
        fit(false);
        M.zoom = 1;
        M.alpha = 1;
        set('hide', false, { hide: { spot, shown: 0, want: shown } });
    };
    B.showMore = shown => {
        if (M.hide) M.hide.want = shown;
    };
    B.puff = (n = 10) => {
        for (let i = 0; i < n; i++)
            P.push({
                type: 'smoke',
                x: M.x + rnd(-12, 12) * cell(),
                y: M.y - rnd(2, 22) * cell(),
                vx: rnd(-50, 50),
                vy: rnd(-50, 10),
                t: 0,
                life: rnd(350, 700)
            });
    };

    // ---------- popcorn ----------
    const top = () => M.y - 24 * cell() + M.cy * cell();
    function spill(n, vx, vy, spread) {
        n = Math.min(n, M.lv);
        if (n <= 0 || opt.still) return 0;
        M.lv -= n;
        M.lost += n;
        for (let k = 0; k < n * 2; k++)
            P.push({
                type: 'pop',
                x: M.x + rnd(-8, 8) * cell(),
                y: top() + rnd(-3, 2) * cell(),
                vx: vx + rnd(-spread, spread),
                vy: vy - rnd(0, spread * 0.8),
                t: 0,
                life: 1e9,
                f: Math.random() < 0.5
            });
        let crumbs = P.filter(p => p.type === 'pop');
        while (crumbs.length > 90) {
            P.splice(P.indexOf(crumbs.shift()), 1);
        }
        sound('spill');
        return n;
    }
    B.spill = spill;
    B.crumbs = () => P.filter(p => p.type === 'pop' && p.rest && !p.fade);
    B.sweep = () => {
        let k = 0;
        for (const p of B.crumbs()) {
            p.life = p.t + 1400 + 40 * k++;
            p.fade = p.life - 600;
        }
    };
    B.burst = (what, n) => {
        if (opt.still) return;
        const c = cell(),
            y = M.y - (24 + (M.up || 0)) * c;
        for (let i = 0; i < n; i++) {
            if (what === 'kernel')
                P.push({
                    type: 'pop',
                    x: M.x + rnd(-6, 6) * c,
                    y,
                    vx: rnd(-90, 90),
                    vy: rnd(-420, -260),
                    t: 0,
                    life: 2600,
                    fade: 2000,
                    f: i % 2 > 0
                });
            else if (what === 'confetti')
                P.push({
                    type: what,
                    x: M.x,
                    y,
                    vx: rnd(-330, 330),
                    vy: rnd(-760, -300),
                    t: 0,
                    life: rnd(1500, 2500),
                    fade: 1300,
                    seed: i,
                    drag: 1.6
                });
            else
                P.push({
                    type: what,
                    x: M.x + rnd(-8, 8) * c,
                    y: y + rnd(-2, 8) * c,
                    vx: rnd(-90, 90),
                    vy: rnd(-190, -90),
                    t: 0,
                    life: rnd(900, 1500),
                    fade: 600,
                    float: true
                });
        }
    };
    B.smoke = (ground = false) => {
        for (const s of [-3, 3])
            P.push({
                type: 'smoke',
                x: M.x + s * cell() + rnd(-2, 2),
                y: M.y + rnd(0, 3),
                vx: rnd(-25, 25) + (ground ? s * 12 : -M.vx * 0.15),
                vy: ground ? rnd(-12, -4) : rnd(10, 40) - M.vy * 0.1,
                t: 0,
                life: rnd(500, 900)
            });
    };
    const dust = n => {
        if (opt.still) return;
        for (const s of [-1, 1])
            for (let k = 0; k < n; k++)
                P.push({
                    type: 'smoke',
                    x: M.x + s * rnd(6, 12) * cell(),
                    y: M.y - cell(),
                    vx: s * rnd(40, 80) * (0.6 + n * 0.3),
                    vy: rnd(-25, -8),
                    t: 0,
                    life: rnd(350, 550)
                });
    };
    /** A kernel flies to him from a point of the window; onLand when he has it. */
    B.toss = (x, y, onLand, life = 850) => P.push({ type: 'kernel', x, y, x0: x, y0: y, t: 0, life, onLand });
    B.feed = n => {
        M.lv = Math.min(FULL, M.lv + n);
        M.cvy -= 25;
    };

    // The surface of the popcorn per column: where a popped kernel lands.
    const surfaces = new Map();
    function surfaceAt(lv, x) {
        let s = surfaces.get(lv);
        if (!s) {
            s = {};
            for (const [k, c] of R({ crown: lv }))
                if (c === 'K' || c === 'k') {
                    const [a, b] = k.split(',').map(Number);
                    if (s[a] === undefined || b < s[a]) s[a] = b;
                }
            surfaces.set(lv, s);
        }
        return s[x] ?? TOP0 - 2;
    }
    const canRefill = () => M.refill && !opt.still && M.on && ['idle', 'sit'].includes(M.mode) && !M.move && !M.base;
    function refill(dt) {
        if (opt.still && M.lv < FULL && M.on) M.lv = FULL;
        if (!canRefill()) {
            if (M.pops.length) M.pops = [];
            return;
        }
        if (M.lv >= FULL && !M.pops.length) return;
        M.popT -= dt;
        if (M.lv + M.pops.length < FULL && M.popT <= 0 && M.pops.length < 2) {
            M.pops.push({ t: 0, x0: CX + Math.round(rnd(-6, 6)), vx: rnd(-0.5, 0.5) });
            M.popT = 300;
            sound('pop');
        }
        for (let n = M.pops.length - 1; n >= 0; n--) {
            const p = M.pops[n];
            p.t += dt;
            const f = p.t / TICK,
                x = p.x0 + p.vx * f,
                base = surfaceAt(M.lv, p.x0) - 1,
                y = base - 2.9 * f + 0.45 * f * f;
            p.pos = [x, y];
            if (f > 2 && y >= surfaceAt(M.lv, Math.round(x)) - 1) {
                M.pops.splice(n, 1);
                M.lv = Math.min(FULL, M.lv + 1);
                M.cvy -= 4;
                if (M.lv === FULL) {
                    M.glad = M.now + 1200;
                    M.lost = 0;
                }
            }
        }
    }

    // ---------- time ----------
    B.update = dt => {
        dt = Math.min(dt, 250);
        const s = Math.max(dt / 1000, 0.001);
        const vx = (M.x - M.px) / s,
            vy = (M.y - M.py) / s,
            a = 1 - Math.exp(-dt / 27);
        M.px = M.x;
        M.py = M.y;
        M.bvx += (clamp(vx, -4000, 4000) - M.bvx) * a;
        M.bvy += (clamp(vy, -4000, 4000) - M.bvy) * a;
        for (let left = dt; left > 0.01; left -= 16) step(Math.min(16, left));
        signs();
    };
    function play(a, dt, main) {
        a.t += dt;
        const { m } = a,
            last = m.f.length - 1,
            raw = Math.floor(a.t / m.ms),
            i = m.loop ? raw : Math.min(last, raw);
        while (a.i < i) {
            a.i++;
            const f = a.i % m.f.length;
            if (m.sfx?.[f]) sound(m.sfx[f]);
            if (m.kick?.[f]) M.cvy += m.kick[f] * 0.6;
            if (m.burst?.[f]) B.burst(...m.burst[f]);
        }
        if (!m.loop && raw > last) {
            if (main) {
                M.move = null;
                M.busy = false;
            }
            return false;
        }
        return true;
    }
    function step(dt) {
        M.t += dt;
        M.now += dt;
        const s = dt / 1000;
        if (M.zoom !== 1) {
            M.zoom += (1 - M.zoom) * (1 - Math.exp(-dt / 85));
            if (Math.abs(M.zoom - 1) < 0.015) M.zoom = 1;
        }
        // The popcorn lags behind the bucket on a spring: it slides on the rim, lifts when he drops fast, jiggles back.
        const tx = clamp(-M.bvx / 600, -1.5, 1.5),
            ty = clamp(-Math.max(0, M.bvy - 150) / 450, -2, 0);
        M.cvx += (260 * (tx - M.cx) - 16 * M.cvx) * s;
        M.cvy += (260 * (ty - M.cy) - 16 * M.cvy) * s;
        M.cx = clamp(M.cx + M.cvx * s, -1.5, 1.5);
        M.cy += M.cvy * s;
        if (M.cy > 0) {
            M.cy = 0;
            M.cvy *= -0.3;
        }
        if (M.cy < -3) {
            M.cy = -3;
            M.cvy = Math.max(0, M.cvy);
        }
        particles(dt, s);
        refill(dt);
        if (M.quick && !play(M.quick, dt, false)) M.quick = null;
        if (M.base) play(M.base, dt, false);
        // What he stands on may scroll away or go.
        if (M.on?.kind === 'ledge' && !['crouch'].includes(M.mode)) {
            const r = M.on.el.isConnected ? rectOf(M.on) : null,
                x = r && r.left + M.on.dx;
            if (!r || !r.width || r.top < world.bar + 6 || r.top > world.height + 10 || x < -10 || x > world.width + 10) {
                lost(r);
                return;
            }
            M.x = x;
            M.y = r.top;
        } else if (M.on && ['idle', 'sit', 'sleep', 'walk', 'squeeze'].includes(M.mode)) M.y = B.groundOf(M.on);
        const m = M.mode,
            c = cell();
        if (m === 'idle' || m === 'sit') {
            if (M.move) play(M.move, dt, true);
        } else if (m === 'walk') {
            const tx2 = typeof M.target === 'function' ? M.target() : M.target,
                d = tx2 - M.x,
                [v0, v1] = { walk: [0, 34], tiptoe: [0, 22], run: [100, 100], dash: [150, 140] }[M.gait],
                v = v0 + v1 * stage.CELL;
            if (M.until?.()) {
                M.busy = false;
                set('idle', false);
            } else if (Math.abs(d) <= v * s + 0.5) {
                if (typeof M.target !== 'function') {
                    shift(d);
                    set('idle', false);
                } else M.still = true;
            } else {
                M.still = false;
                M.dir = Math.sign(d);
                const x0 = M.x;
                shift(M.dir * v * s);
                if (M.x === x0) {
                    if (typeof M.target === 'function') M.still = true;
                    else set('idle', false);
                }
                /* the edge of a card or of the window */ if (
                    M.gait !== 'walk' &&
                    M.gait !== 'tiptoe' &&
                    (M.puffT = (M.puffT || 0) + dt) > 190
                ) {
                    M.puffT = 0;
                    P.push({ type: 'smoke', x: M.x - M.dir * 6 * c, y: M.y - c, vx: -M.dir * 30, vy: -14, t: 0, life: 380 });
                }
            }
        } else if (m === 'crouch') {
            if (M.t > 130) takeOff();
        } else if (m === 'leap') {
            const L = M.leap;
            if (L.on.kind === 'ledge' && !rectOf(L.on).width) {
                // The card he leapt for is gone.
                B.release(0, 0, true);
                tell('lost');
                return;
            }
            L.t += s;
            const [x1, y1] = [L.on.kind === 'ledge' ? rectOf(L.on).left + L.on.dx : L.x, B.groundOf(L.on)],
                u = Math.min(1, L.t / L.T);
            M.x = L.x0 + (x1 - L.x0) * u;
            M.y = u < 1 ? L.y0 + L.v * L.t + (G / 2) * L.t * L.t + (y1 - L.y1) * u : y1;
            M.vy = L.v + G * L.t;
            M.dir = Math.sign(x1 - L.x0) || M.dir;
            if (u >= 1) {
                M.on = L.on;
                M.vy = 0;
                dust(1);
                sound('land');
                M.cvy -= 14;
                set('land');
            }
        } else if (m === 'land') {
            if (M.t > 170) set('idle', false);
        } else if (m === 'glide') {
            const open = M.vy > 40;
            if (open && !M.umbrella) {
                M.umbrella = true;
                M.cvy -= 20;
                sound('open');
                M.vy = 40;
            }
            if (!M.umbrella) M.vy += G * 0.55 * s;
            else M.vy += (185 * Math.max(1, stage.CELL / 2) - M.vy) * 3 * s;
            M.y += M.vy * s;
            M.glideT = (M.glideT || 0) + dt;
            const sway = M.umbrella ? Math.sin(M.glideT / 520) : 0;
            M.x += ((M.leap.x - M.x) * 0.9 + sway * 70) * s;
            M.sway = sway;
            if (M.y >= world.floor) {
                M.y = world.floor;
                M.on = { kind: 'floor' };
                M.umbrella = false;
                dust(1);
                sound('land');
                M.cvy -= 10;
                set('land');
            }
        } else if (m === 'held' || m === 'hang') {
            if (m === 'hang') {
                M.x = pointer.x;
                M.y = pointer.y + (32 - HANDS) * c;
            }
            // A pendulum: the lower body lags behind the hand, springs back, overshoots and settles.
            const target = opt.still ? 0 : clamp(-M.bvx * 0.00035, -0.3, 0.3);
            M.thv += (90 * (target - M.th) - 7 * M.thv) * s;
            M.th = clamp(M.th + M.thv * s, -0.32, 0.32);
            if (Math.hypot(M.bvx, M.bvy) > 500) M.calm = M.t;
            for (const [v, k] of [
                [M.bvx, 'sgx'],
                [M.bvy, 'sgy']
            ])
                if (Math.abs(v) > 420) {
                    const sg = Math.sign(v);
                    if (M[k] && sg !== M[k]) M.rev.push(M.t);
                    M[k] = sg;
                }
            M.rev = M.rev.filter(t => M.t - t < 700);
            M.shaking = M.rev.length >= 2;
            if (M.shaking) {
                M.shook = M.t;
                if (M.t - (M.lastSpill || -1e9) > 150 && M.lv > 0 && m === 'held') {
                    M.lastSpill = M.t;
                    spill(1, M.bvx * 0.45, Math.min(0, M.bvy * 0.45) - 220, 120);
                    M.cvy -= 6;
                }
            }
        } else if (m === 'squeeze') {
            M.sqz = Math.min(1, M.t / 900);
        } else if (m === 'fall') fall(s, dt);
        else if (m === 'impact') {
            const end = { soft: 200, medium: 1150, hard: 2700 }[M.tier];
            if (M.t > end) set('idle', false);
        } else if (m === 'ignite') {
            M.flame = 1.2 + M.t / 400;
            if ((M.sacc = (M.sacc || 0) + dt) >= 90) {
                M.sacc -= 90;
                B.smoke(true);
            }
            if (M.t > 480) {
                const y = M.y;
                M.on = null;
                set('jet', true, { vy: -520, vx: 0, y });
            }
        } else if (
            (m === 'jet' || (m === 'touch' && M.drop)) &&
            M.dest.on.kind === 'ledge' &&
            (!M.dest.on.el.isConnected || rectOf(M.dest.on).top < world.bar + 6)
        ) {
            B.release(M.vx || 0, 0, true);
            tell('lost');
        } else if (m === 'jet') {
            const [gx, gy] = goal(),
                bar = M.dest.on.kind === 'bar',
                dx = gx - M.x,
                dy = gy - M.y,
                d = Math.hypot(dx, dy) || 1,
                sp = Math.min(1150, d * 2.6 + 30),
                ax = ((dx / d) * sp - M.vx) * 4.5,
                ay = ((dy / d) * sp - M.vy) * 4.5;
            M.vx += ax * s;
            M.vy += ay * s;
            M.x += M.vx * s;
            M.y += M.vy * s;
            M.flame = 2.2 + Math.min(2, Math.hypot(ax, ay) / 1500);
            if (bar && d < 170 && stage.CELL !== opt.barCell()) fit(true);
            if ((M.sacc = (M.sacc || 0) + dt) >= 40) {
                M.sacc -= 40;
                B.smoke();
            }
            if (d < 5 && Math.hypot(M.vx, M.vy) < 95) {
                M.x = gx;
                fit(bar);
                set('touch', true, { drop: true, vy: 0 });
            }
        } else if (m === 'touch') {
            if (M.drop) {
                const y = B.groundOf(M.dest.on);
                M.vy += 1800 * s;
                M.y += M.vy * s;
                M.t = 0;
                if (M.y >= y) {
                    M.y = y;
                    M.on = M.dest.on;
                    M.drop = false;
                    dust(1);
                    M.cvy -= 8;
                    sound('land');
                }
            } else if (M.t > 520) set('idle', false);
        } else if (m === 'sleep') {
            if (!opt.still && M.t - (M.zt || 0) > 1700) {
                M.zt = M.t;
                P.push({ type: 'z', x: M.x + 8 * c, y: M.y - 28 * c, vx: 6, vy: -16, t: 0, life: 2600 });
            }
        } else if (m === 'hide') {
            const h = M.hide;
            h.shown += (h.want - h.shown) * (1 - Math.exp(-dt / 70));
            if (Math.abs(h.want - h.shown) < 0.1) h.shown = h.want;
            hidden();
            if (M.move) play(M.move, dt, true);
        } else if (m === 'away') {
            M.alpha = M.t < 200 ? 1 - M.t / 200 : Math.min(1, (M.t - 200) / 200);
            if (M.t >= 200 && !M.moved) {
                M.moved = true;
                B.settle({ kind: 'bar' }, world.home);
                set('away', true, { t: 200, alpha: 0 });
            }
            if (M.t > 400) {
                M.alpha = 1;
                set('idle', false);
            }
        }
    }
    // A step along what he stands on; on a card he stops at its edges.
    function shift(d) {
        if (M.on?.kind === 'ledge') {
            const w = rectOf(M.on).width,
                h = HALF * 0.6 * stage.CELL;
            const dx = clamp(M.on.dx + d, Math.min(h, w / 2), Math.max(w - h, w / 2));
            M.x += dx - M.on.dx;
            M.on.dx = dx;
        } else M.x = clamp(M.x + d, HALF * stage.CELL, world.width - HALF * stage.CELL);
    }
    function takeOff() {
        const L = M.leap,
            page = L.glide || L.on.kind !== 'bar';
        M.on = null;
        fit(!page);
        sound('jump');
        if (L.glide) return set('glide', true, { vy: -380, glideT: 0, umbrella: false });
        const y1 = B.groundOf(L.on),
            apex = Math.min(M.y, y1) - Math.max(26, Math.abs(L.x - M.x) * 0.14) - L.high,
            v = -Math.sqrt(2 * G * (M.y - apex));
        set('leap', true, { leap: { ...L, t: 0, x0: M.x, y0: M.y, y1, v, T: -v / G + Math.sqrt((2 * (y1 - apex)) / G) } });
    }
    function hidden() {
        const { spot, shown } = M.hide,
            h = world.hideoutAt(spot),
            c = stage.CELL;
        M.hide.at = h.at;
        if (spot.side === 'top') {
            M.x = h.x;
            M.y = h.at + (23 - shown) * c;
        } else {
            M.y = h.y;
            M.x = spot.side === 'left' ? h.at + (HALF - shown) * c : h.at - (HALF - shown) * c;
        }
        M.px = M.x;
        M.py = M.y;
    }
    function lost(r) {
        const x = clamp(M.x, B.half(), world.width - B.half());
        M.on = null;
        M.move = null;
        M.x = M.px = x;
        M.y = M.py = r && r.width ? clamp(r.top, world.bar + B.tall(), world.floor - 2) : world.bar + B.tall();
        B.release(0, 0, true);
        tell('lost');
    }
    function fall(s, dt) {
        const c = cell(),
            half = HALF * c,
            tall = 30 * c,
            py = M.y;
        M.vy += G * s;
        M.x += M.vx * s;
        M.y += M.vy * s;
        if (M.x < half || M.x > world.width - half) {
            M.x = clamp(M.x, half, world.width - half);
            if (Math.abs(M.vx) > 500) {
                sound('bump');
                M.cvx += M.vx * 0.02;
                M.bounce = 110;
            }
            M.vx *= -0.55;
        }
        if (M.y - tall < 0 && M.vy < 0) {
            M.y = tall;
            M.vy = Math.abs(M.vy) * 0.4;
        }
        M.bounce = Math.max(0, (M.bounce || 0) - dt);
        if (M.vy <= 0) return;
        if (py <= world.bar && M.y >= world.bar && M.x >= world.zone[0] - 6 && M.x <= world.zone[1] + 6 && !world.cramped)
            return contact({ kind: 'bar' }, world.bar);
        for (const l of M.ledges || []) {
            const y = l.rect.top;
            if (py <= y && M.y >= y && M.x >= l.from - 6 && M.x <= l.to + 6)
                return contact({ kind: 'ledge', el: l.el, dx: M.x - l.rect.left }, y);
        }
        if (M.y >= world.floor) contact({ kind: 'floor' }, world.floor);
    }
    // The first contact of a fall decides how bad it was.
    function contact(on, y) {
        const v = M.vy;
        M.y = y;
        if (!M.struck) {
            M.struck = true;
            M.tier = M.soft ? 'soft' : tierOf(v);
            if (M.tier === 'hard' && on.kind === 'bar') M.tier = 'medium';
            M.spilt = M.soft ? 0 : spill(lossOf(v), M.vx * 0.3, -(200 + v * 0.3), 140 + v * 0.12);
            M.cvy -= Math.min(30, v / 70);
            dust(M.tier === 'soft' ? 1 : M.tier === 'medium' ? 2 : 3);
            sound(M.tier === 'hard' ? 'crash' : 'land');
        }
        if (M.tier === 'hard' && v >= 760 && on.kind !== 'bar') {
            M.vy = -v * 0.3;
            M.vx *= 0.6;
            M.bounce = 120;
            return;
        }
        M.vx = M.vy = 0;
        M.on = on;
        fit(on.kind === 'bar');
        set('impact');
        tell('landed', { tier: M.tier });
    }
    function particles(dt, s) {
        const c = cell();
        for (let n = P.length - 1; n >= 0; n--) {
            const p = P[n];
            p.t += dt;
            if (p.t >= p.life) {
                P.splice(n, 1);
                p.onLand?.();
                continue;
            }
            if (p.type === 'kernel') {
                const u = p.t / p.life,
                    ty = M.y - 27 * c;
                p.x = p.x0 + (M.x - p.x0) * u;
                p.y = p.y0 + (ty - p.y0) * u - Math.sin(u * Math.PI) * 140;
            } else if (p.type === 'pop' || p.type === 'gold') {
                if (p.rest || p.own) continue;
                p.vy += G * s;
                p.x += p.vx * s;
                p.y += p.vy * s;
                const floor = world.floor - 2 * c;
                if (p.x < 2 * c || p.x > world.width - 2 * c) {
                    p.vx *= -0.5;
                    p.x = clamp(p.x, 2 * c, world.width - 2 * c);
                }
                if (p.y >= floor) {
                    p.y = floor;
                    if (p.vy > 140) {
                        p.vy *= -0.35;
                        p.vx *= 0.6;
                    } else {
                        p.vx = p.vy = 0;
                        p.rest = true;
                    }
                }
            } else if (p.type === 'confetti') {
                p.vy += 900 * s;
                p.vx -= p.vx * p.drag * s;
                p.vy -= p.vy * p.drag * s;
                p.x += p.vx * s + Math.sin(p.t / 130 + p.seed) * 0.6;
                p.y += p.vy * s;
            } else {
                p.x += p.vx * s;
                p.y += p.vy * s;
                if (p.float) {
                    p.vx -= p.vx * 1.5 * s;
                    p.x += Math.sin(p.t / 160) * 0.4;
                }
                if (p.type === 'z') p.x += Math.sin(p.t / 300) * 0.25;
            }
        }
    }

    // ---------- the pose for this moment ----------
    let blinkAt = 0,
        blinkFrom = -1e9,
        twice = false;
    function blinking() {
        if (M.now >= blinkAt) {
            blinkFrom = M.now;
            twice = Math.random() < IDLE.double;
            blinkAt = M.now + rnd(...IDLE.blink);
        }
        const t = M.now - blinkFrom;
        return twice ? t < TICK || (t >= 2 * TICK && t < 3 * TICK) : t < 2 * TICK;
    }
    const frame = a => {
        const { f, ms, loop } = a.m,
            i = Math.floor(a.t / ms);
        return f[loop ? i % f.length : Math.min(f.length - 1, i)];
    };
    const rise = a => {
        const { f, ms, loop } = a.m,
            i = Math.floor(a.t / ms),
            n = loop ? i % f.length : Math.min(f.length - 1, i),
            next = f[loop ? (n + 1) % f.length : n + 1];
        return (f[n].up || 0) + ((next?.up || 0) - (f[n].up || 0)) * (a.t / ms - i);
    };
    const toPointer = () => {
        const dx = pointer.x - M.x,
            dy = pointer.y - (M.y - 14 * cell());
        return {
            look: [Math.abs(dx) > 14 ? Math.sign(dx) : 0, Math.abs(dy) > 34 ? Math.sign(dy) : 0],
            turn: Math.abs(dx) > 190 ? 2 * Math.sign(dx) : Math.abs(dx) > 46 ? Math.sign(dx) : 0
        };
    };
    B.near = d => pointer.inside && Math.hypot(pointer.x - M.x, pointer.y - (M.y - 14 * cell())) < d;

    B.view = () => {
        const m = M.mode,
            t = M.t,
            c = cell();
        let st,
            lean = 0,
            pivot = 31,
            rot = 0,
            up = 0,
            flame = 0;
        const loop = (name, ms) => {
                const mv = MOVES[name];
                return mv.f[Math.floor(t / (ms || mv.ms)) % mv.f.length];
            },
            once = (list, ms) => list[Math.min(list.length - 1, Math.floor(t / ms))];
        if (m === 'idle' || m === 'sit' || m === 'hide') {
            st = opt.still ? {} : IDLE.breath(Math.floor(M.now / TICK) % 20);
            const sitting = m === 'sit',
                a = M.move || M.base;
            if (sitting) st = { ...st, ...loop('sit') };
            if (a) {
                const f = opt.still
                        ? a.m.f[a.name === 'cinema' ? 0 : Math.min(a.m.f.length - 1, Math.floor(a.m.f.length * 0.6))]
                        : frame(a),
                    { up: u, rot: r, lean: l, ...p } = f;
                if (sitting) {
                    delete p.legs;
                    delete p.dy;
                    delete p.back;
                    Object.assign(st, p);
                } else {
                    Object.assign(st, p);
                    if (!opt.still) up = rise(a);
                    rot = r || 0;
                }
                lean = l || 0;
            } else if (M.face) Object.assign(st, M.face);
            else if (M.pops.length) Object.assign(st, { eyes: 'up', mouth: 'o' });
            else if (M.glad > M.now) Object.assign(st, { eyes: 'happy', mouth: 'smile', cheeks: true });
            else if (M.lv < FULL && !opt.still) Object.assign(st, { eyes: 'down', mouth: 'flat' });
            else if (m !== 'hide' && B.near(460)) Object.assign(st, toPointer());
            if (!a && !opt.still && (st.eyes === undefined || st.eyes === 'open') && blinking()) st.eyes = 'blink';
        } else if (m === 'walk') {
            const g = M.still ? null : M.gait === 'dash' ? 'run' : M.gait;
            st = g ? { ...loop(g), turn: 2 * M.dir, look: [M.dir, 0] } : { ...loop('ready') };
            if (st.up) {
                up = st.up;
            }
            delete st.up;
            lean = g === 'run' ? -0.13 * M.dir : g ? -0.05 * M.dir : 0;
            if (M.face) Object.assign(st, M.face);
            else if (blinking() && !st.eyes) st.eyes = 'blink';
        } else if (m === 'crouch')
            st = {
                sq: 1,
                eyes: 'up',
                mouth: 'flat',
                aL: 'low',
                aR: 'low',
                turn: M.leap?.x !== undefined ? clamp(Math.round((M.leap.x - M.x) / 60), -2, 2) : 0
            };
        else if (m === 'leap') {
            st =
                M.vy < 0
                    ? { sq: -0.7, legs: 'tuck', aL: 'up', aR: 'up', eyes: 'up', mouth: 'open', turn: M.dir }
                    : { dy: -1, legs: [3, 2], aL: 'out', aR: 'out', eyes: 'down', mouth: 'o', turn: M.dir };
            lean = clamp(-(M.leap.x - M.leap.x0) / 3200, -0.12, 0.12);
        } else if (m === 'land') st = { sq: t < 80 ? 1 : 0.5, eyes: 'happy', mouth: 'smile', aL: 'out', aR: 'out' };
        else if (m === 'glide') {
            st = M.umbrella ? { ...loop('glide') } : { sq: -0.7, legs: 'tuck', aL: 'up', aR: 'up', eyes: 'happy', mouth: 'open' };
            if (M.umbrella) {
                lean = 0.07 * (M.sway || 0);
                pivot = 0;
                st.turn = M.sway > 0.4 ? 1 : M.sway < -0.4 ? -1 : 0;
            }
        } else if (m === 'held' || m === 'hang') {
            const after = M.t - M.shook < 1800 && !M.shaking,
                calm = t - (M.calm || 0) > 2500;
            if (M.shaking) st = { ...loop('held', 70), eyes: M.lv > 0 ? 'wide' : 'mad', mouth: M.lv > 0 ? 'o' : 'sad' };
            else if (m === 'hang') st = { ...loop('hang') };
            else if (after && M.lost)
                st = { ...LIVE.resigned[0], eyes: 'mad', mouth: M.lv ? 'flat' : 'sad', aL: 'out', aR: 'out' };
            else st = calm ? { ...loop('tired') } : { ...loop('held') };
            lean = M.th;
            pivot = M.pivot;
        } else if (m === 'squeeze') {
            const k = M.sqz;
            st = {
                sq: Math.round(k * 10) / 10,
                eyes: k > 0.35 ? 'squint' : 'up',
                mouth: k > 0.35 ? 'wave' : 'flat',
                cheeks: k > 0.7,
                aL: 'low',
                aR: 'low'
            };
            lean = k > 0.9 ? (Math.floor(t / 45) % 2 ? 0.035 : -0.035) : 0;
        } else if (m === 'fall') {
            st =
                M.soft && M.vy < 0
                    ? { sq: -0.8, legs: 'tuck', aL: 'up', aR: 'up', eyes: 'happy', mouth: 'open', cheeks: true }
                    : { ...loop('fall') };
            if (M.bounce > 0) st = { ...LIVE.land[0] };
            lean = clamp(-M.vx / 4000, -0.12, 0.12);
        } else if (m === 'impact') {
            if (M.tier === 'soft')
                st =
                    t < 110
                        ? { sq: 0.9, eyes: 'happy', mouth: 'open', aL: 'out', aR: 'out' }
                        : { sq: 0.3, eyes: 'happy', mouth: 'smile' };
            else if (M.tier === 'medium')
                st =
                    t < 120
                        ? { sq: 1, eyes: 'squint', mouth: 'flat', aL: 'out', aR: 'out' }
                        : t < 420
                          ? { sq: 0.6, eyes: 'dot', mouth: 'o' }
                          : t < 900
                            ? { eyes: 'half', mouth: 'wave', turn: t % 200 < 100 ? 1 : -1 }
                            : { eyes: 'open', mouth: 'smirk' };
            else if (t < 360) st = once(LIVE.land, 120);
            else if (t < 1600) {
                st = { ...LIVE.land[2], sq: Math.round((0.3 + 0.3 * Math.sin(t / 140)) * 20) / 20 };
                lean = 0.05 * Math.sin(t / 110);
            } else if (t < 2200) st = { eyes: 'open', look: [t < 1900 ? -1 : 1, 1], turn: t < 1900 ? -1 : 1, mouth: 'sad' };
            else st = { eyes: 'blink', mouth: 'flat', sq: 0.8 };
        } else if (m === 'ignite') {
            st = { ...LIVE.ignite[0] };
            flame = M.flame;
        } else if (m === 'jet') {
            const [gx, gy] = goal(),
                close = Math.hypot(gx - M.x, gy - M.y) < 90;
            st = close
                ? { ...LIVE.jet[1] }
                : { ...LIVE.jet[0], look: [Math.sign(gx - M.x), -1], turn: clamp(Math.round((gx - M.x) / 90), -2, 2) };
            lean = clamp(-M.vx / 2500, -0.15, 0.15);
            flame = M.flame;
        } else if (m === 'touch') {
            st = M.drop ? { ...LIVE.jet[1] } : { ...once(LIVE.touch, 120) };
            if (M.drop) flame = 1.2;
        } else if (m === 'sleep') st = opt.still ? { ...LIVE.sleep[0] } : { ...loop('sleep') };
        else st = {};
        if (M.quick && m !== 'held') {
            const { up: u, rot: r, lean: l, ...p } = frame(M.quick);
            if (m === 'walk') {
                delete p.legs;
                delete p.dy;
            }
            Object.assign(st, p);
        }
        st = { ...st };
        if (st.crown === undefined || st.crown === 'full') st.crown = M.lv;
        else if (st.crown === 'over' && M.lv < FULL) st.crown = M.lv;
        if (typeof st.crown === 'number') {
            if (st.crown > 0) {
                st.cdx = Math.round(M.cx);
                st.cdy = Math.round(M.cy);
            }
            if (M.pops.length) st.parts = (st.parts || []).concat(M.pops.filter(p => p.pos).map(p => p.pos));
        }
        if (st.parts) st.parts = st.parts.map(q => [Math.round(q[0]), Math.round(q[1]), ...q.slice(2)]);
        M.up = up;
        const e = M.emo,
            sat = m === 'sit' ? 3 * c : 0,
            x = m === 'ignite' ? M.x + (Math.floor(t / 50) % 2 ? 1 : -1) * c : M.x;
        const ground =
            !M.on && !['fall', 'leap', 'jet', 'touch', 'held', 'glide', 'hang'].includes(m)
                ? null
                : M.on
                  ? m === 'sit'
                      ? null
                      : M.y
                  : M.y <= world.bar + 1 && M.x > world.zone[0] - 24 && M.x < world.zone[1] + 24
                    ? world.bar
                    : world.floor;
        return {
            st,
            x,
            y: M.y + sat,
            up,
            lean,
            pivot,
            rot,
            flame,
            zoom: M.zoom,
            alpha: M.alpha,
            hat: M.hat,
            carry: M.carry,
            umbrella: M.umbrella,
            time: M.now,
            z: M.z,
            ground,
            page: M.on?.kind === 'ledge' && !M.on.fixed,
            clip: m === 'hide' ? { side: M.hide.spot.side, at: M.hide.at } : null,
            beside: M.on?.kind === 'bar',
            emote: e.k ? { k: e.k, age: M.now - e.since, still: opt.still, alpha: e.gone ? 0.5 : 1 } : null
        };
    };

    // ---------- signs over the head ----------
    function wanted() {
        const m = M.mode,
            t = M.t;
        for (const a of [M.quick, M.move, M.base])
            if (a?.m.emote) {
                const i = Math.floor(a.t / a.m.ms) % a.m.f.length,
                    e = a.m.emote.find(([, from, to]) => i >= from && i < to);
                if (e) return e[0];
            }
        if (m === 'impact')
            return M.tier === 'hard'
                ? t > 360 && t < 1600
                    ? 'dizzy'
                    : null
                : M.tier === 'medium' && t > 120 && t < 900
                  ? 'sweat'
                  : null;
        if (m === 'held')
            return M.shaking
                ? M.lv > 0
                    ? 'sweat'
                    : 'anger'
                : t - M.shook < 1800 && M.lost
                  ? 'anger'
                  : t < 650
                    ? 'surprise'
                    : t - (M.calm || 0) > 2500
                      ? 'sigh'
                      : null;
        if (m === 'idle' && M.glad > M.now) return 'sparkle';
        return M.sign || null;
    }
    function signs() {
        const want = wanted(),
            e = M.emo;
        if (want && want !== e.k) M.emo = { k: want, since: M.now, gone: 0 };
        else if (want && e.gone) e.gone = 0;
        else if (!want && e.k && !e.gone) e.gone = M.now;
        if (M.emo.gone && M.now - M.emo.gone > 220) M.emo = { k: null };
    }

    /** How long the picture may wait: 0 for every display frame, else ms. */
    B.pause = () => {
        if (!['idle', 'sit', 'sleep', 'hide'].includes(M.mode) || M.zoom !== 1) return 0;
        if (P.some(p => !p.rest && p.type !== 'z')) return 0;
        for (const a of [M.move, M.quick])
            if (a) {
                if (a.m.f.some(f => f.up || f.rot || f.lean)) return 0;
                return Math.max(4, a.m.ms - (a.t % a.m.ms) + 1);
            }
        if (M.hide && M.hide.shown !== M.hide.want) return 0;
        if (
            Math.abs(M.cx) > 0.02 ||
            Math.abs(M.cy) > 0.02 ||
            Math.abs(M.cvx) > 0.05 ||
            Math.abs(M.cvy) > 0.05 ||
            Math.abs(M.bvx) + Math.abs(M.bvy) > 1 ||
            M.pops.length ||
            M.emo.k
        )
            return 33;
        if (M.base) return Math.max(4, M.base.m.ms - (M.base.t % M.base.m.ms) + 1);
        return M.mode === 'sleep' ? 75 : Math.max(4, TICK - (M.now % TICK) + 1);
    };
    return B;
}
