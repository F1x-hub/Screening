// Games with Popcorn: a ball to throw, kernels to flick into his mouth, and hide and seek among the cards.
import { ballCells } from './mascotProps.js';
import { paintCells } from './mascotStage.js';

const rnd = (a, b) => a + Math.random() * (b - a),
    clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const BALL_G = 1500,
    KERNEL_G = 2300,
    CATCH_MS = 40000,
    ROUNDS = 5;
const throwOf = hist => {
    const now = performance.now(),
        h = hist.filter(p => now - p[0] < 90),
        a = h[0] || hist[0],
        b = hist[hist.length - 1],
        s = Math.max(16, b[0] - a[0]) / 1000;
    return [(b[1] - a[1]) / s, (b[2] - a[2]) / s];
};
export { throwOf };

export function createGames({ body, world, stage, opt, pointer, friend, sound, ui, wake }) {
    const { M } = body;
    let life = null;
    const G = {
        name: null,
        tie: l => {
            life = l;
        }
    };

    // ---------- the ball ----------
    const el = document.createElement('canvas');
    el.className = 'mascot-ball';
    el.setAttribute('aria-hidden', 'true');
    el.hidden = true;
    document.body.appendChild(el);
    const ball = (G.ball = { on: false, x: 0, y: 0, vx: 0, vy: 0, a: 0, held: false, carried: false, thrown: 0, moving: false });
    const radius = () => 4.5 * stage.CELL;
    let shown = '';
    function paintBall() {
        const visible = ball.on && !ball.carried;
        if (el.hidden === visible) el.hidden = !visible;
        if (!visible) return;
        const cells = ballCells(ball.a),
            id = cells.length + '|' + Math.round((ball.a * 12) / 6.283) + '|' + stage.CELL + stage.light;
        if (id !== shown) {
            shown = id;
            paintCells(el, cells, stage.CELL, stage.colour, [6, 6, 13, 13]);
        }
        const c = stage.CELL,
            D = stage.DPR;
        el.style.transform = `translate(${Math.round((ball.x - 6.5 * c) * D) / D - 8}px, ${Math.round((ball.y - 6.5 * c) * D) / D - 8}px)`;
    }
    function moveBall(s) {
        ball.moving = false;
        if (!ball.on || ball.held || ball.carried) return;
        const r = radius(),
            floor = world.floor - r;
        if (ball.y >= floor - 0.5 && Math.abs(ball.vy) < 60 && Math.abs(ball.vx) < 6) {
            ball.y = floor;
            ball.vx = ball.vy = 0;
            return;
        }
        ball.moving = true;
        ball.vy += BALL_G * s;
        ball.x += ball.vx * s;
        ball.y += ball.vy * s;
        ball.a += (ball.vx * s) / r;
        if (ball.x < r || ball.x > world.width - r) {
            ball.x = clamp(ball.x, r, world.width - r);
            ball.vx *= -0.72;
            sound('bounce');
        }
        if (ball.y < r) {
            ball.y = r;
            ball.vy = Math.abs(ball.vy) * 0.6;
        }
        if (ball.y >= floor) {
            ball.y = floor;
            if (ball.vy > 110) {
                sound('bounce');
                ball.vy *= -0.64;
                ball.vx *= 0.86;
            } else {
                ball.vy = 0;
                ball.vx *= Math.exp(-1.7 * s);
            }
        }
    }
    function drag(target, onStart, onMove, onEnd) {
        target.addEventListener('pointerdown', e => {
            if (e.button) return;
            e.preventDefault();
            target.setPointerCapture(e.pointerId);
            const hist = [[performance.now(), e.clientX, e.clientY]];
            if (onStart(e) === false) return;
            const move = ev => {
                hist.push([performance.now(), ev.clientX, ev.clientY]);
                if (hist.length > 10) hist.shift();
                onMove(ev);
                wake();
            };
            const up = () => {
                target.removeEventListener('pointermove', move);
                target.removeEventListener('pointerup', up);
                target.removeEventListener('pointercancel', up);
                onEnd(...throwOf(hist));
                wake();
            };
            target.addEventListener('pointermove', move);
            target.addEventListener('pointerup', up);
            target.addEventListener('pointercancel', up);
            wake();
        });
    }
    drag(
        el,
        e => {
            ball.held = true;
            ball.ox = e.clientX - ball.x;
            ball.oy = e.clientY - ball.y;
            el.classList.add('held');
            sound('pop');
        },
        e => {
            ball.a += ((e.clientX - ball.ox - ball.x) / radius()) * 0.4;
            ball.x = e.clientX - ball.ox;
            ball.y = Math.min(world.floor - radius(), e.clientY - ball.oy);
        },
        (vx, vy) => {
            ball.held = false;
            el.classList.remove('held');
            if (Math.hypot(vx, vy) < 120) {
                vx = (ball.x > M.x ? 1 : -1) * 160;
                vy = -520;
            }
            ball.vx = clamp(vx, -1700, 1700);
            ball.vy = clamp(vy, -1700, 1700);
            ball.thrown = performance.now();
            sound('jump');
        }
    );

    /** Where something thrown will be when it comes down to the height y; walls turn it back. */
    function landing(x, y, vx, vy, yEnd, g, back) {
        const d = Math.max(0, vy * vy + 2 * g * (yEnd - y)),
            t = (Math.sqrt(d) - vy) / g,
            w = world.width;
        let to = x + vx * t;
        for (let i = 0; i < 4 && (to < 0 || to > w); i++) to = to < 0 ? -to * back : w - (to - w) * back;
        return [clamp(to, 0, w), t];
    }
    const touches = () => {
        const c = body.cell(),
            r = radius();
        return Math.abs(ball.x - M.x) < 10 * c + r && ball.y > M.y - 26 * c - r;
    };
    const take = () => {
        ball.carried = true;
        M.carry = life.ballOnHead(ball.a);
    };
    function give(vx, vy) {
        M.carry = null;
        ball.carried = false;
        ball.x = M.x;
        ball.y = M.y - 30 * stage.CELL;
        ball.vx = vx;
        ball.vy = vy;
        sound('kick');
    }
    G.putAway = () => {
        if (!ball.on) return;
        if (!ball.carried)
            for (let i = 0; i < 6; i++)
                stage.particles.push({
                    type: 'smoke',
                    x: ball.x + rnd(-8, 8),
                    y: ball.y + rnd(-8, 8),
                    vx: rnd(-40, 40),
                    vy: rnd(-40, 10),
                    t: 0,
                    life: 450
                });
        ball.on = false;
        ball.carried = false;
        M.carry = null;
        ui.hud(null);
    };
    G.fetch = function* () {
        if (ball.on && ball.carried) give((M.x < world.width / 2 ? 1 : -1) * 140, -430);
        yield* life.toFloor();
        body.stand();
        if (!ball.on) {
            Object.assign(ball, { on: true, held: false, thrown: 0, a: 0 });
            give((M.x < world.width / 2 ? 1 : -1) * 140, -620);
        }
        let row = 0;
        for (;;) {
            const asked = M.now;
            body.stand();
            body.setBase('ready');
            yield () => !ball.on || ball.thrown || (!ball.held && M.now - asked > 16000);
            body.setBase(null);
            if (!ball.on) return;
            if (!ball.thrown) {
                G.putAway();
                yield body.play('look');
                return;
            }
            let high = false;
            const from = performance.now() + 160;
            yield body.goTo(
                () => {
                    const y = world.floor - 20 * stage.CELL;
                    return ball.held
                        ? ball.x
                        : ball.y < y - 10
                          ? landing(ball.x, ball.y, ball.vx, ball.vy, y, BALL_G, 0.72)[0]
                          : ball.x + ball.vx * 0.12;
                },
                {
                    gait: 'dash',
                    until: () => {
                        if (!ball.on) return true;
                        M.face = !ball.held && ball.y < M.y - 60 ? { eyes: 'up', mouth: 'open' } : null;
                        if (ball.held || performance.now() < from || !touches()) return false;
                        high = ball.y < M.y - 22 * stage.CELL && ball.moving;
                        return true;
                    }
                }
            );
            M.face = null;
            if (!ball.on) return;
            ball.thrown = 0;
            take();
            if (high) {
                row++;
                M.cvy -= 60;
                body.burst('star', 3 + Math.min(5, row));
                ui.plus(row > 1 ? '×' + row : '!', M.x, M.y - body.tall() - 30);
                sound('gold');
                yield body.play('caught');
            } else {
                row = 0;
                yield body.play('pickUp');
            }
            life.earn('fetch');
            const to = clamp(pointer.x + (M.x < pointer.x ? -90 : 90), 60, world.width - 60);
            if (Math.abs(to - M.x) > 40) yield body.goTo(to, { gait: 'run' });
            give(clamp(pointer.x - M.x, -120, 120) * 1.1, -430);
            yield 300;
        }
    };
    /** Plays with it alone for a while. */
    G.toy = function* () {
        if (ball.on) return;
        Object.assign(ball, { on: true, held: false, thrown: 0, a: 0 });
        give(M.x < world.width / 2 ? 90 : -90, -520);
        yield 500;
        for (let i = 0; i < 4; i++) {
            if (ball.thrown || ball.held) return; // a hand joined: the next thing he does is the real game
            yield body.goTo(() => ball.x - Math.sign(ball.x - M.x) * 12 * stage.CELL, {
                gait: 'run',
                until: () => ball.held || (Math.abs(ball.x - M.x) < 17 * stage.CELL && ball.y > world.floor - 60)
            });
            if (ball.held) return;
            body.stand();
            M.dir = Math.sign(ball.x - M.x) || 1;
            ball.vx = M.dir * rnd(240, 520);
            ball.vy = -rnd(260, 620);
            yield body.play('kickBall');
            yield rnd(300, 900);
        }
        if (!ball.held && !ball.thrown) {
            G.putAway();
            yield body.play('goodScore');
        }
    };

    // ---------- kernels to catch ----------
    const arena = document.createElement('div');
    arena.className = 'mascot-arena';
    arena.hidden = true;
    document.body.appendChild(arena);
    let C = null,
        held = null;
    arena.addEventListener('mousedown', e => e.preventDefault()); // no text gets selected by a flick
    // It goes a moment after the game, so that the last flick does not press something of the page.
    let away = 0;
    const field = game => {
        clearTimeout(away);
        if (game) {
            arena.dataset.game = game;
            arena.hidden = false;
        } else
            away = setTimeout(() => {
                arena.hidden = true;
                arena.classList.remove('held');
            }, 500);
    };
    drag(
        arena,
        e => {
            if (G.name !== 'catch') {
                if (G.name === 'seek') G.miss?.(e);
                return false;
            }
            if (!C || C.over || held) return false;
            C.made++;
            const gold = C.made % 6 === 0;
            held = {
                type: gold ? 'gold' : 'pop',
                own: true,
                x: e.clientX,
                y: e.clientY,
                vx: 0,
                vy: 0,
                t: 0,
                life: 1e9,
                game: true,
                f: false
            };
            stage.particles.push(held);
            arena.classList.add('held');
            sound('pop');
        },
        e => {
            if (held) {
                held.x = e.clientX;
                held.y = Math.min(world.floor - 30, e.clientY);
            }
        },
        (vx, vy) => {
            if (!held) return;
            const p = held;
            held = null;
            arena.classList.remove('held');
            p.own = false;
            p.vx = clamp(vx * 0.9, -1700, 1700);
            p.vy = clamp(vy * 0.9, -1800, 1200);
            p.from = performance.now();
            p.x0 = M.x;
            if (!C.start) C.start = performance.now();
            sound('jump');
        }
    );
    const flying = () => stage.particles.filter(p => p.game && !p.own && !p.rest);
    const mouthY = () => M.y - 9 * stage.CELL;
    const left = () => (C.start ? Math.max(0, CATCH_MS - (performance.now() - C.start)) : CATCH_MS);
    function scoreHud() {
        ui.hud({
            title: ui.say('catch'),
            values: [
                [ui.say('time'), ui.seconds(Math.ceil(left() / 1000) * 1000, 0)],
                [ui.say('score'), C.score],
                [ui.say('row'), C.row + (C.times() > 1 ? ' ×' + C.times() : '')]
            ],
            hint: C.start ? null : ui.say('catch_hint'),
            stop: () => {
                C.over = true;
                C.quit = true;
            }
        });
    }
    function judge() {
        if (!C) return;
        const c = stage.CELL;
        for (const p of stage.particles.filter(q => q.game && !q.own)) {
            if (p.rest) {
                p.game = false;
                p.life = p.t + 1200;
                p.fade = p.t + 700;
                if (!C.over) {
                    C.row = 0;
                    body.quick('missed');
                }
                continue;
            }
            const dx = Math.abs(p.x - M.x),
                y = M.y - p.y;
            if (dx < 11 * c && y > 3 * c && y < 24 * c && p.vy > -200) {
                stage.particles.splice(stage.particles.indexOf(p), 1);
                const air = performance.now() - p.from,
                    n =
                        (1 + Math.floor(air / 380) + Math.floor(Math.abs(M.x - p.x0) / 190)) *
                        C.times() *
                        (p.type === 'gold' ? 3 : 1);
                C.score += n;
                C.row++;
                C.top = Math.max(C.top, C.row);
                body.quick('chomp');
                M.cvy -= 20;
                ui.plus('+' + n, M.x, M.y - body.tall() - 26, p.type === 'gold');
                if (p.type === 'gold') {
                    sound('gold');
                    body.burst('star', 5);
                }
            }
        }
        M.sign = C.row >= 6 ? 'fire' : null;
        const second = Math.ceil(left() / 1000) + '|' + C.score + '|' + C.row;
        if (second !== C.said) {
            C.said = second;
            scoreHud();
        }
        if (C.start && left() <= 0) C.over = true;
    }
    G.catchKernels = function* () {
        C = { start: 0, score: 0, row: 0, top: 0, made: 0, over: false, times: () => Math.min(5, 1 + Math.floor(C.row / 3)) };
        G.name = 'catch';
        field('catch');
        scoreHud();
        try {
            yield* life.toFloor(world.width / 2);
            M.refill = false;
            body.stand();
            yield body.goTo(
                () => {
                    const next = flying()
                        .map(p => landing(p.x, p.y, p.vx, p.vy, mouthY(), KERNEL_G, 0.5))
                        .sort((a, b) => a[1] - b[1])[0];
                    M.face = next && next[1] < 0.75 ? { mouth: 'bite', eyes: 'up', aL: 'out', aR: 'out' } : null;
                    return next
                        ? clamp(next[0], body.half(), world.width - body.half())
                        : held
                          ? M.x + clamp(held.x - M.x, -60, 60) * 0.2
                          : M.x;
                },
                {
                    gait: 'dash',
                    until: () => {
                        judge();
                        return C.over && !flying().length;
                    }
                }
            );
            M.face = null;
            M.sign = null;
            body.stand();
            field(null);
            G.name = null;
            M.refill = true;
            if (C.quit && !C.score) {
                ui.hud(null);
                return;
            }
            const best = friend.record('catch', C.score);
            life.earn('catch');
            ui.hud({
                title: ui.say(best ? 'new_best' : 'catch'),
                values: [
                    [ui.say('score'), C.score],
                    [ui.say('best'), friend.best.catch],
                    [ui.say('best_row'), C.top]
                ],
                again: () => G.start('catch'),
                stop: () => ui.hud(null)
            });
            yield body.play(best ? 'triumph' : C.score ? 'goodScore' : 'sosoScore');
        } finally {
            field(null);
            held = null;
            if (G.name === 'catch') ui.hud(null); // broken off
            for (const p of stage.particles)
                if (p.game) {
                    p.game = false;
                    p.own = false;
                    p.life = p.t + 800;
                    p.fade = p.t + 300;
                }
            if (G.name === 'catch') G.name = null;
            M.refill = true;
        }
    };

    // ---------- hide and seek ----------
    let Q = null;
    G.found = () => {
        if (Q && !Q.found && M.mode === 'hide') {
            Q.found = true;
            return true;
        }
        return !!Q;
    };
    G.miss = e => {
        if (!Q || Q.found) return;
        Q.miss++;
        for (let i = 0; i < 4; i++)
            stage.particles.push({
                type: 'smoke',
                x: e.clientX + rnd(-6, 6),
                y: e.clientY + rnd(-6, 6),
                vx: rnd(-40, 40),
                vy: rnd(-40, 10),
                t: 0,
                life: 420
            });
        sound('miss');
    };
    const spent = () => Q.time + (Q.since ? performance.now() - Q.since : 0);
    const seekHud = () =>
        ui.hud({
            title: ui.say('seek'),
            values: [
                [ui.say('found'), ui.say('count', { some: Q.round, all: ROUNDS })],
                [ui.say('time'), ui.seconds(spent())]
            ],
            hint: Q.round ? null : ui.say('seek_hint'),
            stop: () => {
                Q.quit = true;
            }
        });
    G.seek = function* () {
        Q = { round: 0, time: 0, since: 0, found: false, quit: false, miss: 0 };
        G.name = 'seek';
        let was = null;
        field('seek');
        seekHud();
        try {
            body.stand();
            yield body.play('count');
            while (Q.round < ROUNDS && !Q.quit) {
                body.puff(12);
                sound('open');
                M.alpha = 0;
                yield 750;
                const spot = () => {
                    const all = world
                        .hideouts(body.half(), body.tall())
                        .filter(h => !was || h.el !== was.el || h.side !== was.side);
                    const far = all.filter(h => {
                        const p = world.hideoutAt(h);
                        return Math.hypot(p.x - pointer.x, p.y - pointer.y) > 200;
                    });
                    return (was = (far.length ? far : all)[Math.floor(Math.random() * (far.length || all.length))]);
                };
                const quick = Q.round >= 3,
                    peek = [13, 10, 7, 10, 9][Q.round],
                    stay = Q.round === 3 ? 2400 : 1700;
                body.hideAt(spot(), quick ? 0 : peek);
                Q.found = false;
                Q.since = performance.now();
                let said = 0,
                    moved = M.now,
                    out = false;
                while (!Q.found && !Q.quit) {
                    yield 90;
                    if (performance.now() - said > 240) {
                        said = performance.now();
                        seekHud();
                    }
                    const t = M.now - moved,
                        at = world.hideoutAt(was);
                    if (at.y < world.bar || at.y > world.height + 4 || at.x < 0 || at.x > world.width) {
                        moved = M.now;
                        out = false;
                        body.hideAt(spot(), quick ? 0 : peek);
                        continue;
                    } // his card has been scrolled away
                    if (quick) {
                        // he looks out for a moment, now here, now there
                        const now = t > 350 && t < stay;
                        if (now !== out) {
                            out = now;
                            body.showMore(out ? peek : 0);
                            if (out) sound('squeak');
                        }
                        if (t > stay + 400 && !Q.found) {
                            moved = M.now;
                            out = false;
                            body.hideAt(spot(), 0);
                        }
                    } else if (t > 4500) {
                        moved = M.now;
                        body.showMore(peek + 8);
                        sound('giggle');
                        body.burst('kernel', 1);
                        yield 650;
                        if (!Q.found) body.showMore(peek);
                    }
                }
                Q.time += performance.now() - Q.since;
                Q.since = 0;
                if (Q.quit) break;
                Q.round++;
                seekHud();
                body.showMore(24);
                yield body.play('found');
            }
            const done = Q.round >= ROUNDS,
                time = Q.time;
            const x = clamp(M.x, body.half(), world.width - body.half());
            body.puff(10);
            body.settle({ kind: 'floor' }, x);
            body.puff(8);
            field(null);
            G.name = null;
            if (!done) {
                ui.hud(null);
                return;
            }
            const best = friend.record('seek', Math.round(time), true);
            life.earn('seek');
            ui.hud({
                title: ui.say(best ? 'new_best' : 'seek'),
                values: [
                    [ui.say('time'), ui.seconds(time)],
                    [ui.say('best'), ui.seconds(friend.best.seek)],
                    [ui.say('missed'), Q.miss]
                ],
                again: () => G.start('seek'),
                stop: () => ui.hud(null)
            });
            yield body.play('triumph');
        } finally {
            field(null);
            if (G.name === 'seek') {
                G.name = null;
                ui.hud(null);
            }
            Q = null;
            M.alpha = 1;
            if (M.mode === 'hide') body.settle({ kind: 'floor' }, clamp(M.x, body.half(), world.width - body.half()));
        }
    };

    G.start = name => {
        if (opt.still) return;
        ui.hud(null);
        if (name !== 'ball') G.putAway();
        life.drop();
        life.queue.length = 0;
        life.react(name, { ball: G.fetch, catch: G.catchKernels, seek: G.seek }[name], { now: true, firm: name !== 'ball' });
        wake();
    };
    G.stop = () => {
        if (G.name) life.drop();
        G.putAway();
        ui.hud(null);
    };
    G.step = dt => {
        for (let n = dt; n > 0.01; n -= 16) moveBall(Math.min(16, n) / 1000);
        paintBall();
    };
    G.moving = () => ball.on && (ball.moving || ball.held);
    /** He is taken away or runs elsewhere: the ball he carries stays behind. */
    G.dropBall = () => {
        if (ball.carried) give(0, -200);
    };
    G.destroy = () => {
        el.remove();
        arena.remove();
    };
    return G;
}
