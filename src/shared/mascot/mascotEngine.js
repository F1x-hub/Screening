// Popcorn, put together: the stage, the body, the scripts, the hands, the games, the menu, and the loop that runs them.
// The page tells him what happens with signal() and flag(); he never reads the page's data himself.
import { createStage } from './mascotStage.js';
import { createWorld } from './mascotWorld.js';
import { createBody, HALF } from './mascotBody.js';
import { createLife } from './mascotLife.js';
import { createGames } from './mascotGames.js';
import { createHands } from './mascotHands.js';
import { createUi } from './mascotUi.js';
import { createFriend } from './mascotFriend.js';
import { createSounds } from './mascotSounds.js';

/**
 * place: { header, logo, menu, perches } (perches: a selector of the cards he may stand on);
 * options: { size: 1 | 2 | 3 cells in CSS px, calm, sound, newYear(): is it the season of the red cap };
 * i18n: the texts of his menu and games (`mascot.*`);
 * store: { read(), write(o) } for the friendship; session: the same for where he was on the last page;
 * cardOf(target, dataTransfer): the film card being dragged, or null; onCard(card): it was dropped on him.
 */
export function createMascot({ place, options, i18n, store, session, cardOf, onCard }) {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const opt = {
        size: 2,
        calm: false,
        sound: false,
        newYear: () => false,
        ...options,
        overModal: 'calc(var(--z-modal) + 1)', // beside the player, whose window is a dialog
        barCell: () => 1,
        pageCell: () => opt.size,
        get still() {
            return motion.matches;
        }
    };
    const flags = { player: null, loading: false, offline: !navigator.onLine, empty: false, stay: false };
    const pointer = { x: -1e4, y: -1e4, inside: false, over: false, speed: 0, moved: -1e9, active: performance.now() };
    const page = new AbortController(),
        on = (target, type, fn, o = {}) => target.addEventListener(type, fn, { signal: page.signal, ...o });

    const stage = createStage(),
        world = createWorld(place),
        sound = createSounds(() => opt.sound);
    const friend = createFriend(store);
    // The parts know each other; what is made later is reached through these.
    const late = {},
        ui = new Proxy({}, { get: (_, k) => late.ui[k] }),
        games = new Proxy({}, { get: (_, k) => late.games[k] });
    const body = createBody({
        stage,
        world,
        opt,
        pointer,
        sound,
        tell: (what, data) => {
            if (what === 'lost') life.drop();
            else life.landed(data.tier);
        }
    });
    const life = createLife({ body, world, stage, opt, pointer, friend, sound, flags, games });
    late.games = createGames({ body, world, stage, opt, pointer, friend, sound, ui, wake });
    late.games.tie(life);
    late.ui = createUi({ stage, body, world, friend, life, games, opt, i18n, wake, over: is => hands.over(is) });
    const hands = createHands({ stage, body, life, games, pointer, opt, ui, wake });
    const { M } = body;

    // ---------- time ----------
    let raf = 0,
        timer = 0,
        due = 0,
        before = performance.now(),
        hidden = false,
        gone = false,
        inSight = true;
    // Not over a film in full screen, and not in a bar too full for him.
    function sight() {
        const is = !document.fullscreenElement && !(world.cramped && body.isOn('bar'));
        if (is === inSight) return;
        inSight = is;
        stage.show(is);
        if (!is) late.ui.hide();
    }
    function frame() {
        raf = 0;
        clearTimeout(timer);
        timer = 0;
        if (hidden || gone) return;
        const now = performance.now(),
            dt = Math.min(250, now - before);
        before = now;
        hands.step();
        body.update(dt);
        life.tick(dt);
        late.games.step(dt);
        sight();
        M.hat = life.hat();
        stage.particleCell = body.isOn('bar') && !late.games.name ? 1 : opt.pageCell();
        stage.draw(body.view());
        stage.drawParticles();
        late.ui.step();
        const wait = hands.held() || late.games.moving() ? 0 : Math.min(body.pause(), life.wait()); // display frames only while something moves
        if (wait <= 4) raf = requestAnimationFrame(frame);
        else {
            due = now + wait;
            timer = setTimeout(frame, wait);
        }
    }
    /** Something happened: the next picture comes at once, or within `ms`. */
    function wake(ms = 0) {
        if (hidden || gone || raf) return;
        if (ms && due - performance.now() < ms) return;
        clearTimeout(timer);
        timer = 0;
        if (ms) {
            due = performance.now() + ms;
            timer = setTimeout(frame, ms);
        } else raf = requestAnimationFrame(frame);
    }
    function rest(is) {
        if (is === hidden) return;
        hidden = is;
        if (is) {
            cancelAnimationFrame(raf);
            clearTimeout(timer);
            raf = timer = 0;
        } else {
            before = performance.now();
            wake();
        }
    }

    // ---------- the page ----------
    function measure() {
        world.measure(HALF);
        if (body.isOn('bar')) M.x = M.px = Math.max(world.zone[0], Math.min(world.zone[1], M.x));
        stage.resize();
        wake();
    }
    on(window, 'resize', measure);
    const sizes = new ResizeObserver(measure);
    for (const e of [place.header, place.logo, place.menu]) if (e) sizes.observe(e);
    let scrolled = 0,
        scrollAt = 0,
        lastY = scrollY,
        leftAt = 0;
    on(
        window,
        'scroll',
        () => {
            const now = performance.now();
            if (now - scrollAt > 700) scrolled = 0;
            scrollAt = now;
            scrolled += Math.abs(scrollY - lastY);
            lastY = scrollY;
            if (scrolled > world.height * 6) {
                scrolled = 0;
                if (!late.games.name) life.signal('seasick');
            }
            wake();
        },
        { passive: true, capture: true }
    );
    on(document, 'visibilitychange', () => {
        if (document.hidden) {
            leftAt = performance.now();
            rest(true);
        } else {
            rest(!!document.fullscreenElement);
            if (performance.now() - leftAt > 60000) life.signal('back');
        }
    });
    on(document, 'fullscreenchange', () => {
        const full = !!document.fullscreenElement;
        sight();
        if (full) late.games.stop();
        rest(full || document.hidden);
    });
    on(window, 'offline', () => A.flag('offline', true));
    on(window, 'online', () => {
        A.flag('offline', false);
        life.signal('online');
    });
    on(
        document,
        'input',
        e => {
            if (e.target.matches?.('input[type="search"], input[type="text"], input:not([type]), textarea')) {
                life.type(e.target);
                wake();
            }
        },
        { passive: true }
    );
    // Escape ends a game, as the button of its panel does.
    on(document, 'keydown', e => {
        if (e.key === 'Escape' && late.ui.hudOpen()) {
            late.games.stop();
            wake();
        }
    });
    on(motion, 'change', () => {
        life.flag();
        wake();
    });
    on(window, 'pagehide', () => session?.write({ floor: M.on ? !body.isOn('bar') : true, x: M.x, stay: flags.stay }));

    // A film card dragged over the page: it can be dropped on him, and a little beside him too.
    let drag = null;
    const onHim = () => drag && inSight && Math.hypot(pointer.x - M.x, pointer.y - (M.y - body.tall() / 2)) < Math.max(60, body.tall());
    on(document, 'dragstart', e => {
        const card = e.defaultPrevented || late.games.name ? null : cardOf(e.target, e.dataTransfer); // prevented: the press scrolls a row
        if (!card) return;
        drag = { on: true, eaten: false, card };
        e.dataTransfer.effectAllowed = 'copyLink';
        late.games.dropBall();
        setTimeout(() => {
            if (drag) {
                life.card(drag);
                wake();
            }
        }, 60);
    });
    // Entering another element is an answer too: without it a drop at that moment is refused.
    for (const type of ['dragenter', 'dragover'])
        on(document, type, e => {
            if (onHim()) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
            }
        });
    on(document, 'drop', e => {
        if (!onHim()) return;
        e.preventDefault();
        drag.eaten = true;
        drag.on = false;
        onCard(drag.card);
        wake();
    });
    const letGo = () => {
        if (drag) {
            drag.on = false;
            drag = null;
            wake();
        }
    };
    on(document, 'dragend', letGo);
    on(document, 'pointermove', letGo, { passive: true }); // none come during a drag; the card may be gone, and its dragend with it

    const A = {
        /** Something happened: rated {score}, added {el | at}, removed, achievement, won, lost, downloaded, error, hello… */
        signal: (type, data) => {
            life.signal(type, data);
            wake();
        },
        /** Something lasts: loading, empty, offline (true or false), player (its window or null). */
        flag(name, value) {
            if (flags[name] === value) return;
            flags[name] = value;
            if (name === 'player' && value) {
                late.games.stop();
                late.ui.hide();
            }
            life.flag();
            wake();
        },
        theme(light, say = true) {
            if (stage.light === light) return;
            stage.light = light;
            stage.repaint();
            if (say) life.signal(light ? 'light' : 'dark');
            wake();
        },
        set(options) {
            const { calm, size } = opt;
            Object.assign(opt, options);
            if (opt.size !== size && M.on) body.fit(body.isOn('bar'));
            if (opt.calm !== calm) life.flag();
            wake();
        },
        /** For the tests: what he is doing. */
        state: () => ({
            mode: M.mode,
            on: M.on?.kind ?? null,
            x: M.x,
            y: M.y,
            lv: M.lv,
            tier: M.tier,
            script: life.name,
            move: M.move?.name ?? null,
            base: M.base?.name ?? null,
            hat: M.hat,
            game: late.games.name,
            level: friend.level,
            cell: stage.CELL,
            shown: inSight,
            flags: { ...flags, player: !!flags.player },
            world: { bar: world.bar, floor: world.floor, home: world.home, zone: [...world.zone], cramped: world.cramped }
        }),
        destroy() {
            gone = true;
            late.games.stop();
            page.abort();
            sizes.disconnect();
            hands.destroy();
            late.ui.destroy();
            late.games.destroy();
            cancelAnimationFrame(raf);
            clearTimeout(timer);
            sound.close();
            stage.remove();
        },
        life,
        body,
        friend,
        games: late.games,
        ui: late.ui
    };

    // ---------- the first picture ----------
    world.measure(HALF);
    const was = session?.read();
    if (was?.stay) flags.stay = true;
    if (was?.floor && !opt.calm && !opt.still && !flags.stay)
        body.settle({ kind: 'floor' }, Math.max(40, Math.min(world.width - 40, was.x)));
    else body.settle({ kind: 'bar' }, world.home);
    wake();
    return A;
}
