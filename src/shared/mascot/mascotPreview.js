// The live example of Popcorn in Settings: the same body and pictures in a small box of the page, with a round of his
// movements instead of a life. Works whether he is switched on or not, and only while the box is on screen.
import { createStage } from './mascotStage.js';
import { createBody } from './mascotBody.js';
import { createSounds } from './mascotSounds.js';
import { createFriend } from './mascotFriend.js';
import { friendStore } from './mascotOptions.js';

const SHOW = ['hello', 'dance', 'snack', 'juggle', 'peekaboo', 'spin', 'hum', 'flip', 'giggle', 'bow'];
const ANSWERS = ['tickle', 'giggle', 'bonk'];
const rnd = (a, b) => a + Math.random() * (b - a);

/** options: what was chosen (mascotOptions()). */
export function createExample(host, options) {
    const motion = matchMedia('(prefers-reduced-motion: reduce)'),
        root = document.documentElement;
    const opt = {
        ...options,
        barCell: () => 1,
        pageCell: () => opt.size,
        get still() {
            return motion.matches;
        }
    };
    const pointer = { x: 0, y: 0, inside: false },
        world = { width: 0, height: 0, floor: 0, bar: -1e4, zone: [0, 0], home: 0, cramped: true, ledges: () => [] };
    const sound = createSounds(() => opt.sound),
        friend = createFriend(friendStore()),
        stage = createStage(host),
        body = createBody({ stage, world, opt, pointer, sound, tell: () => {} }),
        { M } = body;

    // ---------- what he does ----------
    let script = live(),
        wait = 0;
    function* live() {
        for (let i = 0; ; i = (i + 1) % SHOW.length) {
            yield () => !opt.still;
            yield body.play(SHOW[i]);
            yield rnd(500, 1200);
            const edge = body.half() + 8;
            yield body.goTo(rnd(edge, world.width - edge), { gait: Math.random() < 0.3 ? 'run' : 'walk' });
            yield rnd(700, 1500);
        }
    }
    /** A movement at once; then the round goes on. */
    function answer(name) {
        body.stop();
        script = (function* () {
            yield body.play(name);
            yield 600;
            yield* live();
        })();
        wait = 0;
        wake();
    }
    function run(dt) {
        if (typeof wait === 'number') {
            wait -= dt;
            if (wait > 0) return;
        } else if (!wait()) return;
        wait = script.next().value ?? 0;
    }

    // ---------- time ----------
    let raf = 0,
        timer = 0,
        before = 0,
        seen = false;
    function frame() {
        raf = 0;
        const now = performance.now(),
            dt = Math.min(250, now - before);
        before = now;
        body.update(dt);
        run(dt);
        M.hat = friend.hat;
        stage.particleCell = opt.pageCell();
        stage.draw(body.view());
        stage.drawParticles();
        const pause = Math.min(body.pause(), typeof wait === 'number' ? wait : M.busy ? Infinity : 200);
        if (pause > 4) timer = setTimeout(wake, pause);
        else wake();
    }
    function wake() {
        clearTimeout(timer);
        if (seen && !raf) raf = requestAnimationFrame(frame);
    }

    new ResizeObserver(() => {
        Object.assign(world, { width: host.clientWidth, height: host.clientHeight, floor: host.clientHeight - 16 });
        if (M.on?.kind !== 'floor' || M.x > world.width) body.settle({ kind: 'floor' }, world.width / 2);
        stage.resize();
        wake();
    }).observe(host);
    new IntersectionObserver(([entry]) => {
        seen = entry.isIntersecting;
        before = performance.now();
        wake();
    }).observe(host);
    const paint = () => {
        stage.light = root.classList.contains('light-theme');
        stage.repaint();
        wake();
    };
    new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ['class'] });
    paint();

    // ---------- the hand ----------
    host.addEventListener('pointermove', e => {
        const box = host.getBoundingClientRect();
        Object.assign(pointer, { x: e.clientX - box.left, y: e.clientY - box.top, inside: true });
        wake();
    });
    host.addEventListener('pointerleave', () => {
        pointer.inside = false;
    });
    stage.hit.addEventListener('click', () => answer(ANSWERS[Math.floor(Math.random() * ANSWERS.length)]));

    return {
        set(chosen) {
            const wasSilent = !opt.sound;
            Object.assign(opt, chosen);
            friend.sync();
            if (M.on) body.fit(false);
            if (wasSilent && opt.sound) answer('hello');
            wake();
        }
    };
}
