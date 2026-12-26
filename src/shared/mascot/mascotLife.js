// What Popcorn does and why. Everything is a script: a generator that calls an action of the body and yields what to wait
// for (ms, or a function that says when). One script runs at a time; `live` picks the next small thing to do whenever
// nothing else runs, a reaction takes its place, and a hand stops everything.
import { IDLE_ACTS, SIT_ACTS } from './mascotMoves.js';
import { ballCells, REEL } from './mascotProps.js';

const rnd = (a, b) => a + Math.random() * (b - a),
    clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const SLEEPY_MS = 3 * 60 * 1000; // falls asleep after three minutes without the pointer, keys or the wheel
const REACH = 340; // how high he leaps, px

export function createLife({ body, world, stage, opt, pointer, friend, sound, flags, games }) {
    const { M } = body,
        L = { name: '', firm: false },
        queue = [],
        last = {};
    let cur = null,
        picked = null,
        half = 0;
    const cool = (what, ms) => {
        const now = performance.now();
        if (now - (last[what] ?? -1e9) < ms) return false;
        last[what] = now;
        return true;
    };
    const grounded = () => !!M.on && ['idle', 'sit', 'walk', 'sleep', 'land'].includes(M.mode);

    // ---------- running scripts ----------
    function run(name, gen, firm = false) {
        cur = { name, gen, firm, wait: 0 };
        L.name = name;
        L.firm = firm;
    }
    function end() {
        cur = null;
        L.name = '';
        L.firm = false;
        M.face = null;
        M.sign = null;
        if (!M.busy) body.setBase(null);
    }
    L.run = run;
    /** A hand took him: whatever he was doing is over. */
    L.drop = () => {
        cur?.gen.return?.();
        end();
        body.setBase(null);
        body.stop();
        M.z = undefined;
    };
    L.tick = dt => {
        if (queue.length && !cur?.firm && grounded()) {
            const q = queue.shift();
            L.drop();
            body.stand();
            run(q.name, q.gen(), q.firm);
        }
        if (!cur) {
            if (M.busy || !M.on) return;
            run('live', live());
        }
        for (let guard = 0; cur && guard < 12; guard++) {
            const c = cur,
                w = c.wait;
            if (typeof w === 'number') {
                c.wait -= dt;
                if (c.wait > 0) return;
                dt = 0;
            } else if (!w()) return;
            const r = c.gen.next();
            if (cur !== c) return;
            if (r.done) return end();
            c.wait = r.value ?? 0;
        }
    };
    /** When the running script wants to be asked again: its ms, 0 for the next frame, or Infinity. */
    L.wait = () =>
        !cur ? (M.busy ? Infinity : 0) : typeof cur.wait === 'number' ? Math.max(4, cur.wait) : M.busy ? Infinity : 120;
    /** Asks for a script: it starts when he has his feet on something and nothing firm runs; now: at once if it can. */
    function react(name, gen, { now = false, firm = false } = {}) {
        if (queue.some(q => q.name === name)) return;
        const q = { name, gen, firm };
        if (now) queue.unshift(q);
        else queue.push(q);
        if (queue.length > 4) queue.pop();
        if (now) L.tick(0);
    }
    L.react = react;
    const earn = what => {
        const level = friend.earn(what);
        if (level) react('level' + level, () => levelUp(level));
    };
    L.earn = earn;

    // ---------- small steps scripts are made of ----------
    const act = function* (name) {
        yield body.play(name);
    };
    const pick = table => {
        const names = Object.keys(table).filter(n => n !== picked);
        let r = Math.random() * names.reduce((a, n) => a + table[n], 0);
        for (const n of names) {
            r -= table[n];
            if (r < 0) return (picked = n);
        }
        return (picked = names[0]);
    };
    const calm = () => opt.calm || opt.still || flags.stay;
    const spotOnFloor = () => {
        for (let i = 0; i < 8; i++) {
            const x = rnd(body.half() + 10, world.width - body.half() - 10);
            if (!world.inTheWay(x, world.floor, body.half(), body.tall())) return x;
        }
        return null;
    };
    const pace = x => ({ gait: Math.abs(x - M.x) > 260 || Math.random() < 0.25 ? 'run' : 'walk' });
    const floor = { kind: 'floor' };
    /** Down to the floor from wherever he is. */
    function* toFloor(x = null) {
        if (body.isOn('floor')) return;
        body.stand();
        const to = x ?? spotOnFloor() ?? world.width / 2;
        if (body.isOn('ledge') && world.floor - M.y < 300)
            yield body.leapTo(floor, clamp(M.x + clamp(to - M.x, -170, 170), body.half(), world.width - body.half()));
        else yield body.glideTo(to);
    }
    L.toFloor = toFloor;
    function* home() {
        if (body.isOn('bar')) return;
        body.stand();
        // A full bar has no room for him: he stays on the page, or is out of sight altogether when he may not.
        if (world.cramped) {
            if (calm() || flags.player) body.settle({ kind: 'bar' }, world.home);
            return;
        }
        if (!body.isOn('floor') && M.y < world.floor - 40 && Math.random() < 0.3) yield* act('look');
        yield body.jetHome();
        body.sweep();
    }
    /** The ledges he can leap to from where he stands, nearest first. */
    const free = l => {
        for (let i = 0; i < 4; i++) {
            const x = i ? rnd(l.from, l.to) : clamp(M.x + rnd(-40, 40), l.from, l.to);
            if (!world.inTheWay(x, l.rect.top, body.half(), body.tall())) return { ...l, x };
        }
        return null;
    };
    const leapable = l => M.y - l.rect.top < REACH && l.rect.top - M.y < 420 && Math.abs(l.rect.top - M.y) > 20;
    /** Up to a card: by a leap when it is near, by rocket when it is high; where he would cover a button only for want of a better place. */
    function* climb() {
        const all = world.ledges(body.half(), body.tall()).filter(l => l.el !== M.on?.el);
        if (!all.length) return false;
        let some = all.map(free).filter(Boolean);
        if (!some.length) some = all.map(l => ({ ...l, x: clamp(M.x, l.from, l.to) }));
        const far = l => Math.abs(l.x - M.x),
            near = some.filter(leapable).sort((a, b) => far(a) - far(b)),
            fly = !near.length || Math.random() < 0.2;
        const l = fly
            ? some[Math.floor(Math.random() * some.length)]
            : near[Math.floor(Math.random() * Math.min(5, near.length))];
        if (fly) {
            yield* act('look');
            yield body.jetTo({ kind: 'ledge', el: l.el }, l.x);
            return true;
        }
        const x = body.isOn('floor') ? clamp(l.x + rnd(-120, 120), body.half(), world.width - body.half()) : M.x;
        if (body.isOn('floor') && Math.abs(x - M.x) > 60) yield body.goTo(x, pace(x));
        M.face = { eyes: 'up', mouth: 'o' };
        yield 260;
        M.face = null;
        yield body.leapTo({ kind: 'ledge', el: l.el }, l.x);
        return true;
    }

    // ---------- living ----------
    function* live() {
        if (opt.still) {
            if (!body.isOn('bar')) body.settle({ kind: 'bar' }, world.home);
            body.setBase(baseNow());
            yield () => false;
        }
        if (flags.player) {
            yield* cinema();
            return;
        }
        const base = baseNow(),
            ball = games.ball,
            thrown = () => ball.on && (ball.thrown || ball.held);
        if (ball.on && (!base || thrown())) {
            yield* games.fetch();
            return;
        }
        if (calm() && !body.isOn('bar')) {
            yield* home();
            return;
        }
        if (base) {
            body.stand();
            body.setBase(base);
            yield () => baseNow() !== base || !!flags.player || thrown();
            body.setBase(null);
            return;
        }
        if (body.crumbs().length) {
            if (body.isOn('floor')) yield* collect();
            else body.sweep();
            return;
        }
        if (M.lv < body.FULL) {
            const t = M.now;
            yield () => M.lv >= body.FULL || M.now - t > 9000;
            yield 700;
            return;
        }
        if (performance.now() - pointer.active > SLEEPY_MS) {
            yield* sleep();
            return;
        }
        yield rnd(900, 2600);
        if (body.isOn('bar')) yield* inBar();
        else if (body.isOn('ledge')) yield* onLedge();
        else yield* onFloor();
    }
    const baseNow = () => (flags.loading ? 'busy' : flags.offline ? 'unplugged' : flags.empty ? 'lonely' : null);

    let barSince = 0;
    function* inBar() {
        barSince = barSince || M.now;
        if (!calm() && (world.cramped || M.now - barSince > (last.down ? 22000 : 2500))) {
            barSince = 0;
            last.down = true;
            yield* toFloor();
            yield* act('look');
            return;
        }
        const r = Math.random();
        if (r < 0.45 && world.zone[1] - world.zone[0] > 12) {
            const x = Math.random() < 0.4 ? world.home : rnd(...world.zone);
            if (Math.abs(x - M.x) > 8) yield body.goTo(x);
        } else yield* act(pick(IDLE_ACTS));
    }
    function* onFloor() {
        if (world.inTheWay(M.x, M.y, body.half(), body.tall())) {
            const x = spotOnFloor();
            if (x !== null) {
                yield body.goTo(x, { gait: 'run' });
                return;
            }
            yield* climb();
            return;
        }
        const near = body.near(520),
            r = Math.random() * (near ? 11.5 : 10);
        if (r > 10 || (near && r > 8.6)) {
            if (yield* hunt()) return;
        }
        if (r < 3.4) yield* act(pick(IDLE_ACTS));
        else if (r < 5.6) {
            const x = spotOnFloor();
            if (x !== null) yield body.goTo(x, pace(x));
        } else if (r < 8) yield* climb();
        else if (r < 8.6) yield* games.toy();
        else if (r < 9.2) yield* trick();
        else if (r < 9.6) {
            yield* home();
        } else yield* act('look');
    }
    function* onLedge() {
        // A card he sits on may have become something under the pointer: he leaves it alone.
        body.sit();
        const until = M.now + rnd(7000, 18000);
        while (M.now < until && body.isOn('ledge')) {
            yield rnd(1200, 3200);
            if (Math.random() < 0.7) yield body.play(pick(SIT_ACTS));
        }
        body.stand();
        yield 200;
        if (Math.random() < 0.45) {
            if (yield* climb()) return;
        }
        yield* toFloor();
    }
    function* sleep() {
        body.sleep();
        yield () => performance.now() - pointer.active < 300 && body.near(260);
        yield body.wake();
        yield* act('hello');
    }
    /** His own popcorn on the floor: he runs over it and it hops back in. */
    function* collect() {
        const until = M.now + 9000;
        M.refill = false;
        M.face = { eyes: 'down', mouth: 'flat' };
        yield 300;
        const grab = () => {
            for (const p of body.crumbs())
                if (Math.abs(p.x - M.x) < 10 * body.cell()) {
                    stage.particles.splice(stage.particles.indexOf(p), 1);
                    body.toss(
                        p.x,
                        p.y,
                        () => {
                            half += 0.5;
                            if (half >= 1) {
                                half--;
                                body.feed(1);
                            }
                            sound('pop');
                        },
                        260
                    );
                }
        };
        while (body.crumbs().length && M.now < until && M.lv < body.FULL) {
            const p = body.crumbs().reduce((a, b) => (Math.abs(a.x - M.x) < Math.abs(b.x - M.x) ? a : b));
            yield body.goTo(p.x, {
                gait: 'run',
                until: () => {
                    grab();
                    return !stage.particles.includes(p);
                }
            });
            grab();
        }
        yield 300;
        M.face = null;
        M.refill = true;
        body.sweep();
        if (M.lv >= body.FULL) yield* act('gotOne');
    }
    /** A cat for a moment: creeps up to a resting pointer, wiggles, leaps and hangs on it. */
    function* hunt() {
        if (performance.now() - pointer.moved < 900 || performance.now() - pointer.moved > 25000 || !cool('hunt', 90000))
            return false;
        const px = pointer.x,
            py = pointer.y;
        if (M.y - py < 70 || M.y - py > 420 || py < world.bar + 90) return false;
        const still = () => Math.hypot(pointer.x - px, pointer.y - py) < 30;
        yield body.goTo(clamp(px + (M.x < px ? -1 : 1) * 70, body.half(), world.width - body.half()), {
            gait: 'tiptoe',
            until: () => !still()
        });
        if (!still()) {
            yield* act('look');
            return true;
        }
        body.stand();
        for (let i = 0; i < 9 && still(); i++) {
            M.face = { sq: 0.8, eyes: 'shine', look: [0, -1], turn: i % 2 ? 1 : -1, aL: 'low', aR: 'low' };
            yield 90;
        }
        M.face = null;
        if (!still()) {
            yield* act('look');
            return true;
        }
        yield body.leapTo({ kind: 'floor' }, clamp(px, body.half(), world.width - body.half()), M.y - py - 40);
        return true;
    }
    L.climb = climb;
    // On the way through the pointer he takes hold of it.
    L.mayHang = () =>
        L.name === 'live' &&
        M.mode === 'leap' &&
        M.leap.high > 20 &&
        Math.hypot(pointer.x - M.x, pointer.y - (M.y - 23 * body.cell())) < 30;
    L.hang = () => {
        L.drop();
        body.hang();
        sound('giggle');
    };

    // ---------- the film ----------
    // Beside the window of the player, on top of it when it is the small one in the corner, else at home. The window
    // may open, shrink, move or give way to picture-in-picture: he looks for a place again once it stands still.
    function* cinema() {
        const el = flags.player,
            start = performance.now(),
            see = () => (el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? el.getBoundingClientRect() : null),
            placeOf = r => [world.width, world.height, ...(r ? [r.left, r.top, r.right].map(Math.round) : [])].join();
        M.z = opt.overModal;
        while (flags.player) {
            const r = see(),
                at = placeOf(r),
                here = body.isOn('ledge') && M.on.el === el;
            body.setBase(null);
            if (r && world.width - r.right >= body.half() * 2 + 14 && !calm()) {
                const x = r.right + (world.width - r.right) / 2;
                yield* toFloor(x);
                if (Math.abs(M.x - x) > 4) yield body.goTo(x, { gait: 'run' });
            } else if (r && r.top - world.bar > body.tall() * 0.9 && !calm()) {
                if (!here) {
                    yield* toFloor(r.right - 80);
                    yield body.leapTo({ kind: 'ledge', el, fixed: true }, r.right - 80);
                }
            } else yield* home();
            body.stand();
            body.setBase('cinema');
            let was = at;
            yield () => {
                const now = placeOf(see()),
                    settled = now === was;
                was = now;
                return !flags.player || (settled && now !== at);
            };
        }
        body.setBase(null);
        M.z = undefined;
        if (performance.now() - start > 20000) {
            earn('watched');
            yield* act('goodScore');
        }
    }

    // ---------- tricks and friendship ----------
    function* trick(id = null) {
        const can = friend.tricks,
            name = id || can[Math.floor(Math.random() * can.length)];
        if (name !== 'fountain') {
            yield* act(name);
            return;
        }
        body.stand();
        yield* act('charge');
        const had = M.lv;
        M.refill = false;
        M.lv = 0;
        body.burst('kernel', 26);
        yield* act('blast');
        for (let i = 0; i < had; i++) {
            body.toss(
                M.x + rnd(-90, 90),
                M.y - rnd(150, 260),
                () => {
                    body.feed(1);
                    sound('pop');
                },
                420
            );
            M.face = { eyes: 'up', mouth: 'open', aL: 'out', aR: 'out' };
            yield 55;
        }
        yield 450;
        M.face = null;
        M.refill = true;
        yield* act('bow');
    }
    function* levelUp(level) {
        const { tricks, hats } = friend.opened(level);
        yield* act('idea');
        if (hats[0]) {
            body.puff(8);
            friend.wear(hats[0]);
            yield* act('triumph');
        } else yield* act('triumph');
        if (tricks[0]) yield* trick(tricks[0]);
    }
    L.trick = () =>
        react(
            'trick',
            function* () {
                yield* trick();
                earn('trick');
            },
            { now: true }
        );

    // ---------- the hand ----------
    L.poke = where => {
        if (M.mode === 'sleep') {
            react(
                'wake',
                function* () {
                    yield body.wake();
                },
                { now: true }
            );
            return;
        }
        react(
            'poke',
            function* () {
                yield* act({ head: 'bonk', body: Math.random() < 0.5 ? 'tickle' : 'hello', feet: 'stomp' }[where]);
            },
            { now: true }
        );
    };
    L.annoy = () =>
        react(
            'annoy',
            function* () {
                yield* act('annoyed');
            },
            { now: true }
        );
    L.knock = () =>
        react(
            'knock',
            function* () {
                yield* act('knocked');
            },
            { now: true }
        );
    let strokes = 0;
    L.pet = () => {
        strokes = performance.now();
        if (L.name === 'pet' || cur?.firm) return;
        react(
            'pet',
            function* () {
                const t = M.now;
                body.play('petted');
                while (performance.now() - strokes < 900) {
                    sound('purr');
                    yield 420;
                    if (M.now - t > 2600 && M.move?.name === 'petted') {
                        body.burst('heart', 3);
                        earn('pet');
                        yield* act('adored');
                        return;
                    }
                }
                body.stop();
                body.stand();
                yield 300;
            },
            { now: true }
        );
    };
    /** The pointer is on him: he stops and waits what comes, so that he can be caught; six seconds at most. */
    L.attend = () => {
        if (L.name !== 'live' || !['idle', 'walk'].includes(M.mode) || opt.still || !cool('attend', 4000)) return;
        react(
            'attend',
            function* () {
                const t = M.now;
                yield () => !pointer.over || M.now - t > 6000;
                yield 500;
            },
            { now: true }
        );
    };
    /** The pointer goes for a button he stands in front of: he makes way. */
    L.makeWay = () => {
        if (
            L.name !== 'live' ||
            pointer.over ||
            !['idle', 'sit', 'walk'].includes(M.mode) ||
            body.isOn('bar') ||
            opt.still ||
            !cool('way', 250)
        )
            return;
        const c = world.covered(M.x, M.y, body.half(), body.tall());
        if (!c || !world.wanted(c, pointer.x, pointer.y)) return;
        react(
            'way',
            function* () {
                const side = pointer.x < M.x ? 1 : -1;
                if (body.isOn('ledge')) {
                    yield* toFloor(clamp(M.x + side * 160, body.half(), world.width - body.half()));
                    return;
                }
                yield body.goTo(clamp(M.x + side * 200, body.half(), world.width - body.half()), { gait: 'run' });
            },
            { now: true }
        );
    };
    /** While his menu is open he stays where he is. */
    L.menu = open =>
        react(
            'menu',
            function* () {
                yield () => !open();
            },
            { now: true }
        );
    Object.defineProperty(L, 'staying', { get: () => !!flags.stay });
    L.stay = on => {
        flags.stay = on;
        L.flag();
    };
    L.boo = () => {
        if (L.name === 'live' && M.mode === 'idle' && !M.move && cool('boo', 25000))
            react(
                'boo',
                function* () {
                    yield* act('scared');
                },
                { now: true }
            );
    };

    // ---------- what happens in the extension ----------
    const reactions = {
        *hello() {
            yield* act('hello');
            earn('hello');
        },
        *rated({ score = 8 }) {
            earn('rated');
            yield* act(score >= 9 ? 'adoreScore' : score >= 7 ? 'goodScore' : score >= 5 ? 'sosoScore' : 'badScore');
        },
        *added({ el, at }) {
            earn('added');
            const r = at || (el?.isConnected ? el.getBoundingClientRect() : null);
            if (r && r.width) {
                let here = false;
                body.toss(r.left + r.width / 2, r.top + r.height / 2, () => {
                    here = true;
                    body.feed(1);
                });
                M.face = {
                    eyes: 'up',
                    mouth: 'o',
                    turn: clamp(Math.round((r.left + r.width / 2 - M.x) / 120), -2, 2),
                    aL: 'out',
                    aR: 'out'
                };
                yield () => here;
                M.face = null;
            }
            yield* act('gotOne');
        },
        *removed() {
            body.burst('kernel', 1);
            yield* act('goodbye');
        },
        *error() {
            yield* act('oops');
        },
        *online() {
            yield* act('phew');
        },
        *achievement() {
            yield* act('triumph');
        },
        *won() {
            yield* act('triumph');
        },
        *lost() {
            yield* act('defeat');
        },
        *downloaded() {
            for (let dy = -22; dy < 1; dy += 4) {
                M.carry = { id: 'reel' + dy, cells: REEL, dy };
                M.face = { eyes: 'up', mouth: 'o' };
                yield 30;
            }
            M.face = null;
            M.carry = { id: 'reel', cells: REEL, dy: 1 };
            yield* act('caught');
            body.puff(4);
            M.carry = null;
            yield* act('idea');
        },
        *light() {
            yield* act('lightsOn');
        },
        *dark() {
            yield* act('lightsOff');
        },
        *seasick() {
            yield* act('seasick');
        },
        *back() {
            yield* act('hello');
        }
    };
    L.signal = (type, data = {}) => {
        if (!reactions[type]) return;
        if (type === 'seasick' && !cool('seasick', 60000)) return;
        pointer.active = performance.now();
        if (opt.still) return still(type, data);
        react(type, () => reactions[type](data));
    };
    // With reduced motion a reaction is one key picture for two seconds.
    function still(type, { score = 8 } = {}) {
        const name =
            type === 'rated'
                ? score >= 7
                    ? 'goodScore'
                    : score >= 5
                      ? 'sosoScore'
                      : 'badScore'
                : {
                      added: 'gotOne',
                      error: 'oops',
                      achievement: 'goodScore',
                      won: 'goodScore',
                      lost: 'goodbye',
                      removed: 'goodbye',
                      hello: 'hello'
                  }[type];
        if (name)
            run(
                'still',
                (function* () {
                    body.setBase(name);
                    yield 2200;
                    body.setBase(null);
                })()
            );
    }
    /** A key pressed in a search field: he taps along. */
    let side = 0,
        typedAt = 0;
    L.type = el => {
        if (!cur || cur.firm || !['idle', 'sit'].includes(M.mode) || M.move || opt.still) return;
        typedAt = performance.now();
        side = 1 - side;
        const r = el.getBoundingClientRect(),
            turn = clamp(Math.round((r.left + r.width / 2 - M.x) / 160), -2, 2);
        if (L.name !== 'typing') {
            L.drop();
            body.stand();
            run(
                'typing',
                (function* () {
                    yield () => performance.now() - typedAt > 1600;
                    body.stand();
                    if (Math.random() < 0.5) yield* act('idea');
                })()
            );
        }
        M.face = {
            eyes: 'open',
            look: [Math.sign(turn), -1],
            turn,
            mouth: side ? 'smirk' : 'flat',
            sq: side ? 0.5 : 0,
            aL: side ? 'fwd' : 'low',
            aR: side ? 'low' : 'fwd'
        };
        sound('tick');
    };
    /** A film card is being dragged: he runs under it with his mouth open; `drag.on` goes false when it is let go. */
    L.card = drag => {
        if (cur?.firm || opt.still) return;
        L.drop();
        if (!grounded()) return;
        run(
            'card',
            (function* () {
                if (!calm()) yield* toFloor(clamp(pointer.x, body.half(), world.width - body.half()));
                body.stand();
                if (drag.on && !calm())
                    yield body.goTo(() => clamp(pointer.x, body.half(), world.width - body.half()), {
                        gait: 'dash',
                        until: () => {
                            M.face =
                                Math.hypot(pointer.x - M.x, pointer.y - M.y) < 260
                                    ? { mouth: 'bite', eyes: 'up', aL: 'out', aR: 'out' }
                                    : null;
                            return !drag.on;
                        }
                    });
                else {
                    M.face = { mouth: 'bite', eyes: 'up' };
                    yield () => !drag.on;
                }
                M.face = null;
                body.stand();
                if (drag.eaten) {
                    body.feed(3);
                    earn('added');
                    yield* act('gulp');
                } else yield* act('missed');
            })(),
            true
        );
    };

    /** After a fall he thinks of what to do; calm Popcorn goes home. */
    L.landed = tier => {
        if (tier === 'hard') M.refill = false;
        run(
            'after',
            (function* () {
                yield () => !M.busy;
                M.refill = true;
                if (calm() && !body.isOn('bar')) {
                    yield 300;
                    yield* home();
                }
            })()
        );
    };
    L.flag = () => {
        if (cur && !cur.firm) {
            L.drop();
            if (grounded()) body.stand();
        }
    };
    L.hat = () => {
        if (M.mode === 'sleep') return 'night';
        return friend.hat || (new Date().getHours() < 5 ? 'night' : opt.newYear() ? 'santa' : null);
    };
    L.queue = queue;
    L.ballOnHead = a => ({ id: 'ball', cells: ballCells(a), dy: -4 });
    return L;
}
