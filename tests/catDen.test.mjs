// The cat den's pieces that run without a page: the stroke meter, the den's clock and
// the words of the cat trail. The scene itself is checked in tests/e2e/specs/profile.spec.cjs.
import assert from 'node:assert/strict';
import { STROKES as DEN_STROKES, StrokeMeter as DenStrokeMeter } from '../src/shared/achievements/CatDen.js';
import { CatDenClock } from '../src/shared/achievements/CatDenClock.js';
import { STROKES, STROKE_LENGTH, StrokeMeter, TOO_FAST, WINDOW_MS } from '../src/shared/achievements/StrokeMeter.js';
import { isBox, saysMeow } from '../src/shared/achievements/catTrail.js';

assert.equal(DenStrokeMeter, StrokeMeter, 'CatDen.js still hands out the meter');
assert.equal(DEN_STROKES, STROKES);

/* ── The stroke meter ───────────────────────────────────────────────── */

const SCENE_UNITS = 640;

/**
 * A hand sweeping `reach` units of the drawing across the head and back, with a sine
 * speed profile of the given mean (units per ms), reported the way a browser does: at
 * `hz`, in whole device pixels of a scene `stagePx` CSS pixels wide.
 */
function sweep({ stagePx, hz, dpr = 1, mean, reach = 220, passes = STROKES, rest = 60 }) {
    const meter = new StrokeMeter();
    const unit = SCENE_UNITS / stagePx;
    const span = reach / unit;
    const passMs = reach / mean;
    const results = [];
    let start = 0;
    for (let pass = 0; pass < passes; pass++) {
        const [from, to] = pass % 2 ? [span, 0] : [0, span];
        for (let t = 0; t <= passMs; t += 1000 / hz) {
            const css = from + (to - from) * (1 - Math.cos(Math.PI * t / passMs)) / 2;
            const result = meter.move(Math.round(css * dpr) / dpr * unit, start + t);
            if (result) results.push(result);
            if (result === 'startle') return results;
        }
        start += passMs + rest;
    }
    return results;
}

// The same hand reads the same on any mouse, screen and scene: a 1000 Hz mouse reporting
// whole pixels on the narrow (358 px) scene once read every slow hand as a hurried one.
const slow = 0.85 * TOO_FAST * 2 / Math.PI; // its fastest moment is 85% of too fast
const fast = 2 * TOO_FAST;
for (const stagePx of [358, 640]) {
    for (const hz of [60, 125, 500, 1000]) {
        for (const dpr of [1, 1.25, 1.5, 2]) {
            const where = `${stagePx} px, ${hz} Hz, DPR ${dpr}`;
            for (const mean of [0.3, slow]) {
                assert.deepEqual(sweep({ stagePx, hz, dpr, mean }), Array(STROKES).fill('stroke'), `a slow hand (${mean.toFixed(2)} u/ms), ${where}`);
            }
            assert.deepEqual(sweep({ stagePx, hz, dpr, mean: fast }), ['startle'], `a hurried hand, ${where}`);
        }
    }
}

// Samples without a shift (a hand moving only up and down, a report repeated) move time on;
// they do not shorten the time the next shift is divided by.
{
    const unit = SCENE_UNITS / 358;
    const meter = new StrokeMeter();
    const results = [];
    // One pixel every 3 ms (0.6 u/ms), reported every millisecond.
    for (let t = 0; t <= 600; t++) results.push(meter.move(Math.floor(t / 3) * unit, t));
    assert.ok(!results.includes('startle'), 'a slow hand with repeated reports');
    assert.ok(results.includes('stroke'), 'and it still strokes');
}
{
    const meter = new StrokeMeter();
    const results = [];
    // Six units every 2 ms (3 u/ms), a repeated report in between.
    for (let t = 0; t <= 100 && !results.includes('startle'); t++) results.push(meter.move(Math.floor(t / 2) * 6, t));
    assert.deepEqual(results.filter(Boolean), ['startle'], 'a hurried hand with repeated reports');
}

// A hand that rests and then flicks is quick from its first move, not averaged with the rest.
for (const hz of [125, 1000]) {
    const meter = new StrokeMeter();
    meter.move(200, 0);
    const results = [];
    for (let t = 1000; t <= 1200 && !results.includes('startle'); t += 1000 / hz) {
        results.push(meter.move(200 + (t - 1000) * fast, t));
    }
    assert.deepEqual(results.filter(Boolean), ['startle'], `a flick after a rest, ${hz} Hz`);
}
{
    const meter = new StrokeMeter();
    meter.move(200, 0);
    const results = [];
    for (let t = 1000; t <= 1400; t++) results.push(meter.move(200 + (t - 1000) * 0.4, t));
    assert.deepEqual(results.filter(Boolean), ['stroke'], 'a slow start after a rest');
}

// A pass counts once, however long; a short one does not count.
{
    const meter = new StrokeMeter();
    const results = [];
    for (let t = 0; t <= 1000; t += 8) results.push(meter.move(t * 0.4, t));
    assert.deepEqual(results.filter(Boolean), ['stroke']);
    const short = new StrokeMeter();
    for (let t = 0; t <= 100; t += 8) assert.equal(short.move(t * (STROKE_LENGTH - 5) / 100, t), null);
}
assert.ok(WINDOW_MS >= 24 && WINDOW_MS <= 32, 'speed is measured over a few frames');

/* ── The den's clock ───────────────────────────────────────────────── */

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
{
    const clock = new CatDenClock();
    let fired = 0;
    clock.later(() => fired++, 5);
    assert.equal(clock.timers.size, 1);
    await sleep(20);
    assert.equal(fired, 1);
    assert.equal(clock.timers.size, 0, 'a timer that fired is forgotten');
    clock.cancel(clock.later(() => fired++, 5));
    assert.equal(clock.timers.size, 0, 'a cancelled timer is forgotten');
    // A long visit with a busy hand leaves nothing behind.
    for (let index = 0; index < 200; index++) clock.later(() => {}, 1);
    await sleep(20);
    assert.equal(clock.timers.size, 0);

    // A skip ends the waits of the story now and the next ones at once; a pause keeps its time.
    const waiting = clock.wait(60000);
    assert.equal(clock.pending.size, 1);
    clock.skip();
    await waiting;
    assert.equal(clock.pending.size, 0);
    await clock.wait(60000);
    let paused = false;
    clock.pause(10).then(() => { paused = true; });
    await sleep(0);
    assert.equal(paused, false, 'a pause is not part of the story');
    await sleep(25);
    assert.equal(paused, true);
    clock.skipping = false;

    // Closing drops everything: waits fail as aborted, timers never fire, no new ones start.
    const left = clock.wait(60000);
    let late = 0;
    clock.later(() => late++, 5);
    clock.dispose();
    await assert.rejects(left, { name: 'AbortError' });
    assert.equal(clock.timers.size, 0);
    assert.equal(clock.pending.size, 0);
    assert.equal(clock.later(() => late++, 1), 0);
    await sleep(20);
    assert.equal(late, 0);
    assert.throws(() => clock.check(), { name: 'AbortError' });
    assert.throws(() => clock.wait(10), { name: 'AbortError' });
}
{
    // Without motion a story takes no time.
    const still = new CatDenClock({ reduced: true });
    await still.wait(60000);
    assert.equal(still.timers.size, 0);
}
{
    // Animations of a skipped story are at their end; endless ones (a float, a spinner) keep going.
    const animation = (iterations = 1) => ({ done: false, effect: { getComputedTiming: () => ({ iterations }) }, finish() { this.done = true; } });
    const clock = new CatDenClock();
    const finite = animation();
    const endless = animation(Infinity);
    clock.skip({ getAnimations: ({ subtree }) => (subtree ? [finite, endless] : []) });
    assert.equal(finite.done, true);
    assert.equal(endless.done, false);
    const played = animation();
    assert.equal(clock.play({ animate: () => played }, [], {}), played);
    assert.equal(played.done, true, 'an animation started while skipping starts at its end');
}

/* ── The words of the trail ─────────────────────────────────────────── */

for (const text of ['мяу', 'м-я-у', 'мяв', 'Мяв!', 'miau', 'Miauuu', 'mew', 'Meeew.', 'meow', 'miaow']) assert.ok(saysMeow(text), text);
for (const text of ['мяукать', 'замяукал', 'мявкнул', 'homeowner', 'mewing', 'который', 'м я у']) assert.ok(!saysMeow(text), text);
for (const name of ['Boxes', 'Короб', 'коробками', 'коробках', 'коробкою', 'Коробок', 'Коробочки', '📦', 'Фильмы 📦', 'Кино в коробке']) {
    assert.ok(isBox({ name, movieIds: [1] }), name);
}
for (const name of ['Коробейники', 'Xbox', 'Shoebox', 'Боксёры', 'boxer']) assert.ok(!isBox({ name, movieIds: [1] }), name);
assert.ok(!isBox({ name: '📦', movieIds: [] }), 'an empty box is still not enough');

console.log('Cat den tests passed');
