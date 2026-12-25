import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { locales } from '../src/shared/i18n/locales.js';
import Utils from '../src/shared/utils/Utils.js';
import {
    RandomWheelCanvas,
    buildPhysicsSpinPlan,
    buildWheelSectors,
    computeAnticipationOffset,
    computeFlickVelocity,
    computeSpinTargetAngle,
    getSectorIndexAtAngle,
    sampleSpinCurve,
    secureRandom
} from '../src/pages/random/RandomWheelCanvas.js';
import { RandomWheelAudio } from '../src/pages/random/RandomWheelAudio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pageCode = fs.readFileSync(path.join(root, 'src/pages/random/random.js'), 'utf8');

// 1. Proportional weights for Pool mode sum to 360 degrees and preserve ratios.
{
    const items = [
        { kpId: 1, title: 'Alpha' },
        { kpId: 2, title: 'Beta' },
        { kpId: 3, title: 'Gamma' }
    ];
    const sectors = buildWheelSectors(items, [1, 2, 1]);
    assert.equal(sectors.length, 3);
    assert.ok(Math.abs(sectors[0].spanDeg - 90) < 0.001);
    assert.ok(Math.abs(sectors[1].spanDeg - 180) < 0.001);
    assert.ok(Math.abs(sectors[2].spanDeg - 90) < 0.001);
    assert.equal(getSectorIndexAtAngle(sectors, 0), 0);
    assert.equal(getSectorIndexAtAngle(sectors, -45), 0);
    assert.equal(getSectorIndexAtAngle(sectors, -180), 1);
    assert.equal(getSectorIndexAtAngle(sectors, -315), 2);
}

// 2. Spin target angle always lands safely inside the winner sector across varied start angles and weights.
{
    const items = Array.from({ length: 9 }, (_, i) => ({ kpId: i + 1, title: `Film ${i + 1}` }));
    const weights = [1, 1.5, 1.1, 2.2, 1, 1.3, 1.8, 1, 1.2];
    const sectors = buildWheelSectors(items, weights);
    for (let winnerIdx = 0; winnerIdx < items.length; winnerIdx++) {
        for (const startAngle of [0, 37.5, 189.2, 412.7]) {
            const endAngle = computeSpinTargetAngle(sectors, winnerIdx, startAngle, 6);
            assert.ok(endAngle >= startAngle + 360 * 2, 'Spin must advance multiple full turns forward');
            assert.equal(
                getSectorIndexAtAngle(sectors, endAngle),
                winnerIdx,
                `Target angle for winner ${winnerIdx} from ${startAngle} must land in winner sector`
            );
        }
    }
}

// 3. Spin curve is monotonic [0..1] for both from-rest and from-pending modes.
for (const fromPending of [false, true]) {
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
        const { eased, normalizedSpeed } = sampleSpinCurve(i / 100, { fromPending, durationSeconds: 6 });
        assert.ok(eased >= prev - 1e-9, `Curve must be monotonically non-decreasing (fromPending=${fromPending})`);
        assert.ok(eased >= 0 && eased <= 1, 'Curve must stay in [0, 1]');
        assert.ok(normalizedSpeed >= 0 && normalizedSpeed <= 1.001);
        prev = eased;
    }
    assert.equal(sampleSpinCurve(0, { fromPending }).eased, 0);
    assert.equal(sampleSpinCurve(1, { fromPending }).eased, 1);
    assert.equal(sampleSpinCurve(1, { fromPending }).normalizedSpeed, 0);
    // Regression: wheel must still have visible rotation left at 80% progress (no 2-second dead stall before winner audio).
    assert.ok(sampleSpinCurve(0.8, { fromPending, durationSeconds: 6 }).eased < 0.99, `Wheel must not stall early (fromPending=${fromPending})`);
}

// 3b. Anticipation wind-up dips backward briefly from rest and is 0 from pending or at endpoints.
{
    assert.equal(computeAnticipationOffset(0, { fromPending: false }), 0);
    assert.equal(computeAnticipationOffset(1, { fromPending: false }), 0);
    assert.ok(computeAnticipationOffset(0.015, { fromPending: false, durationSeconds: 6 }) < 0, 'Start from rest winds back slightly');
    assert.equal(computeAnticipationOffset(0.015, { fromPending: true, durationSeconds: 6 }), 0, 'Pending handoff has no wind-up');
    for (let i = 0; i < 20; i++) {
        const v = secureRandom();
        assert.ok(v >= 0 && v < 1, 'secureRandom must stay in [0, 1)');
    }

    // 3c. Flick release velocity: stopping the hand before release returns 0; brisk flick returns real velocity.
    assert.equal(
        computeFlickVelocity([{ time: 100, angle: 0 }, { time: 140, angle: 25 }], 250),
        0,
        'Pausing hand for >80ms before release must produce 0 velocity (wheel stays stopped)'
    );
    assert.ok(
        Math.abs(computeFlickVelocity([{ time: 100, angle: 0 }, { time: 200, angle: 6 }], 210)) < 140,
        'Slow gentle positioning drag must stay below flick threshold'
    );
    assert.ok(
        computeFlickVelocity([{ time: 100, angle: 0 }, { time: 160, angle: 30 }], 170) >= 140,
        'Brisk flick released while moving must exceed flick threshold'
    );

    // 3d. Rigid-body physics spin plan: exact winner landing across counts, weights, directions (+1/-1) and durations (2s..1800s).
    for (const [count, duration, direction] of [[1, 6, 1], [2, 3, 1], [6, 6, -1], [14, 6, 1], [14, 6, -1], [14, 67, 1], [24, 15, 1], [10, 1800, 1]]) {
        const list = Array.from({ length: count }, (_, i) => ({ kpId: i + 1, title: `M${i + 1}` }));
        const weights = list.map((_, i) => 1 + i * 0.15);
        const sectors = buildWheelSectors(list, weights);
        const winnerIdx = Math.min(count - 1, Math.floor(count / 2));
        const t0 = performance.now();
        const plan = buildPhysicsSpinPlan({
            sectors,
            winnerIdx,
            startAngle: 42.5,
            durationSeconds: duration,
            direction,
            fromMotion: direction < 0,
            flickSpeed: direction < 0 ? 480 : 0
        });
        const elapsedMs = performance.now() - t0;
        assert.ok(elapsedMs < 100, `Physics solve for ${duration}s/${count} items must stay fast (took ${elapsedMs.toFixed(1)}ms)`);
        assert.equal(
            getSectorIndexAtAngle(sectors, plan.finalAngle),
            winnerIdx,
            `Physics plan (N=${count}, T=${duration}s, dir=${direction}) must come to rest inside winner ${winnerIdx}`
        );
        const mid = plan.sample(0.82);
        assert.ok(Math.abs(mid.velocity) > 5, `Wheel must still visibly move at 82% progress (N=${count}, T=${duration}s)`);
        const end = plan.sample(1);
        assert.equal(end.angle, plan.finalAngle);
        assert.equal(end.velocity, 0);
        assert.equal(Math.sign(plan.finalAngle - 42.5), direction, 'Final displacement must follow spin direction');
    }

    // 3e. 20% fast opening / 30% medium middle / 50% extended slow ant-crawl finale with C1 continuity (6s & 80s) and pending handoff.
    {
        const sectors = buildWheelSectors(Array.from({ length: 14 }, (_, i) => ({ kpId: i + 1, title: `M${i + 1}` })));
        const longPlan = buildPhysicsSpinPlan({ sectors, winnerIdx: 4, startAngle: 0, durationSeconds: 80, direction: 1, randomFn: () => 0.25 });
        const split = (80 - 28) / 80;
        const v05 = longPlan.sample(0.05).velocity;
        const v20 = longPlan.sample(0.20).velocity;
        const v50 = longPlan.sample(0.50).velocity;
        const vBefore = longPlan.sample(split - 0.0005).velocity;
        const vAfter = longPlan.sample(split + 0.0005).velocity;
        const v80 = longPlan.sample(0.80).velocity;
        const v90 = longPlan.sample(0.90).velocity;
        const v95 = longPlan.sample(0.95).velocity;
        const v98 = longPlan.sample(0.98).velocity;
        assert.ok(v05 > v20 && v20 > v50 && v50 > vBefore && vBefore > v80 && v80 > v90 && v90 > v95 && v95 > v98 && v98 > 0.3,
            `80s spin must decelerate smoothly through 20/30/50 phases into an ant-crawl (${v05.toFixed(0)} -> ${v20.toFixed(0)} -> ${v50.toFixed(0)} -> ${v80.toFixed(1)} -> ${v90.toFixed(1)} -> ${v95.toFixed(1)} -> ${v98.toFixed(1)})`);
        assert.ok(v05 < 560 && v20 < 310, `Fast opening (0-20%) must stay calm and readable (5%=${v05.toFixed(1)}, 20%=${v20.toFixed(1)})`);
        assert.ok(v50 < 100 && v80 < 24 && v95 < 6, `Slow half (50-100%) must creep progressively slower (50%=${v50.toFixed(1)}, 80%=${v80.toFixed(1)}, 95%=${v95.toFixed(1)})`);
        assert.ok(Math.abs(vBefore - vAfter) < 15, `Cruise->finale split velocity must be C1 smooth (${vBefore.toFixed(1)} vs ${vAfter.toFixed(1)})`);

        const shortPlan = buildPhysicsSpinPlan({ sectors, winnerIdx: 4, startAngle: 0, durationSeconds: 6, direction: 1 });
        assert.ok(shortPlan.sample(0.20).velocity > shortPlan.sample(0.50).velocity
            && shortPlan.sample(0.50).velocity > shortPlan.sample(0.80).velocity
            && shortPlan.sample(0.80).velocity > shortPlan.sample(0.95).velocity
            && shortPlan.sample(0.95).velocity > 2,
        '6s spin must follow the same 20/30/50 deceleration all the way to the final second');

        const pendingPlan = buildPhysicsSpinPlan({ sectors, winnerIdx: 4, startAngle: 120, durationSeconds: 6, direction: 1, fromMotion: true, fromPending: true });
        assert.equal(pendingPlan.sample(0).velocity, 520, 'Pending handoff starts smoothly at pending speed');

        // Wide weighted sector (~50 deg) cliffhanger still lands within 3.2 deg of a boundary peg (measured in degrees, not % of span).
        const wideSectors = buildWheelSectors(
            [{ kpId: 1, title: 'Wide' }, { kpId: 2, title: 'SmallA' }, { kpId: 3, title: 'SmallB' }, { kpId: 4, title: 'SmallC' }],
            [4.5, 1, 1, 1]
        );
        const wideAngle = computeSpinTargetAngle(wideSectors, 0, 0, 60, () => 0.1, 1);
        const wideLocal = (((-wideAngle) % 360) + 360) % 360;
        const distToPeg = Math.min(Math.abs(wideLocal - wideSectors[0].startDeg), Math.abs(wideSectors[0].endDeg - wideLocal));
        assert.ok(distToPeg >= 0.9 && distToPeg <= 3.2, `Wide sector cliffhanger must land 1-3 deg from peg, got ${distToPeg.toFixed(2)} deg`);
    }

    // 3f. _syncSize uses clientWidth (not transform-scaled getBoundingClientRect) so suspense zoom never rebuilds the disc.
    {
        const fakeCanvas = {
            width: 0,
            height: 0,
            clientWidth: 620,
            getBoundingClientRect: () => ({ width: 648 }), // scaled by CSS transform
            getContext: () => ({})
        };
        const wheel = new RandomWheelCanvas(fakeCanvas);
        wheel._syncSize();
        assert.equal(wheel._size, 620, 'Canvas must size from layout clientWidth, ignoring CSS scale');
        wheel._discDirty = false;
        fakeCanvas.getBoundingClientRect = () => ({ width: 660 });
        wheel._syncSize();
        assert.equal(wheel._discDirty, false, 'CSS transform scale change must not invalidate offscreen disc cache');
        wheel.destroy();
    }

    // 3g. RandomWheelAudio.unlock() safely resumes suspended contexts and skips when muted.
    {
        const audio = new RandomWheelAudio(0.8);
        let resumed = false;
        audio.context = {
            state: 'suspended',
            resume: () => {
                resumed = true;
                return Promise.resolve();
            }
        };
        audio.unlock();
        assert.equal(resumed, true, 'unlock() should resume a suspended AudioContext');

        const mutedAudio = new RandomWheelAudio(0);
        let mutedResumed = false;
        mutedAudio.context = {
            state: 'suspended',
            resume: () => {
                mutedResumed = true;
                return Promise.resolve();
            }
        };
        mutedAudio.unlock();
        assert.equal(mutedResumed, false, 'unlock() should be a no-op when wheel volume is 0');
    }
}

// 4. RandomWheelCanvas tracks peg crossings, spring pointer deflection, and active sector callbacks even without a 2D context.
{
    let ticks = 0;
    const activeSeen = [];
    const wheel = new RandomWheelCanvas({ getContext: () => null }, {
        onTick: () => { ticks++; },
        onActiveSectorChange: (item) => activeSeen.push(item.kpId)
    });
    wheel.setCandidates([
        { kpId: 10, title: 'One' },
        { kpId: 20, title: 'Two' },
        { kpId: 30, title: 'Three' },
        { kpId: 40, title: 'Four' }
    ]);
    for (let deg = 0; deg <= 360; deg += 15) {
        wheel.setAngle(deg, 1 / 60, 400);
    }
    assert.ok(ticks >= 4, 'Full rotation must trigger mechanical peg ticks');
    assert.ok(activeSeen.length >= 3, 'Full rotation must notify active sector changes');
    assert.ok(wheel.pointerDeg < 0, 'Spinning past pegs must deflect the spring pointer');
    wheel.setWinner(2);
    assert.equal(wheel.pointerDeg, 0, 'Winner state settles the pointer to rest');
    assert.equal(wheel.winnerIdx, 2);
    wheel.destroy();
}

// 5. RandomWheelAudio.playTick respects mute/volume and throttles cleanly.
{
    const audio = new RandomWheelAudio(0);
    let oscillators = 0;
    audio.context = {
        state: 'running',
        currentTime: 0,
        createOscillator() {
            oscillators++;
            return {
                type: '',
                frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                connect() {},
                disconnect() {},
                start() {},
                stop() {}
            };
        },
        createGain() {
            return {
                gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
                connect() {},
                disconnect() {}
            };
        }
    };
    audio.gain = {};
    audio.playTick(1);
    assert.equal(oscillators, 0, 'Muted wheel must not emit peg ticks');
    audio.volume = 0.8;
    audio.playTick(1, 0);
    audio.playTick(1, 0); // Immediate duplicate throttled
    assert.equal(oscillators, 1, 'Rapid consecutive peg ticks must be throttled');
    // High-suspense final ticks layer a resonant body oscillator
    audio._lastTickMs = -1000;
    audio.playTick(0.6, 0.85);
    assert.equal(oscillators, 3, 'Suspenseful slow ticks add a low-end body oscillator');
}

// 6. Marathon background spoiler protection: Firestore snapshot updates during spin must NOT render #marathonCurrent until modal closes.
{
    const dom = new JSDOM(`<!doctype html><body>
        <div id="marathonSummary"></div>
        <div id="marathonCurrent" hidden></div>
        <div id="marathonSearchWrap"></div>
        <div class="marathon-card"><div id="marathonList"></div><div id="marathonActions"></div></div>
    </body>`, { url: 'https://wheel.test/' });
    const frames = [];
    let now = 0;
    const context = {
        document: dom.window.document,
        window: dom.window,
        localStorage: dom.window.localStorage,
        URL,
        RandomWheelAudio: class {
            setVolume() {}
            startSpin() {}
            finish() {}
            stop() {}
            playTick() {}
        },
        RandomWheelCanvas,
        buildPhysicsSpinPlan,
        buildWheelSectors,
        computeAnticipationOffset,
        computeSpinTargetAngle,
        sampleSpinCurve,
        secureRandom,
        Utils, KinopoiskService: class {},
        i18n: { get: (key) => key.split('.').reduce((node, part) => node?.[part], locales.ru) ?? key },
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        performance: { now: () => now },
        requestAnimationFrame: (fn) => frames.push(fn),
        cancelAnimationFrame: () => {},
        chrome: { runtime: { getURL: (p) => `https://wheel.test/${p}` } }
    };
    runInNewContext(`${pageCode.replace(/^import .*;\r?\n/gm, '')}\nglobalThis.RandomManager = RandomManager;`, context);
    context.RandomManager.prototype.init = () => {};
    const manager = new context.RandomManager();
    manager._buildRollOverlay();
    manager._marathonLoading = false;
    manager.marathonIsAdmin = true;
    manager.marathonState = {
        round: { roundId: 1, status: 'active', currentItemId: null },
        items: [
            { id: 'a', kpId: 11, title: 'Secret Winner', state: 'queued', year: 2024, rating: 8.1 },
            { id: 'b', kpId: 22, title: 'Other Film', state: 'queued', year: 2023, rating: 7.4 }
        ]
    };
    manager._renderMarathon();
    const currentEl = dom.window.document.getElementById('marathonCurrent');
    assert.doesNotMatch(currentEl.textContent, /Secret Winner/, 'No winner before spin');

    // Start spinning the wheel
    manager._showRollPendingAnimation(manager.marathonState.items);
    assert.equal(manager.rollAnimRunning, true);

    // Simulate live Firestore snapshot arriving immediately with the winner while the wheel is still spinning!
    manager.marathonState = {
        round: { roundId: 1, status: 'active', currentItemId: 'a' },
        items: [
            { id: 'a', kpId: 11, title: 'Secret Winner', state: 'current', year: 2024, rating: 8.1 },
            { id: 'b', kpId: 22, title: 'Other Film', state: 'queued', year: 2023, rating: 7.4 }
        ]
    };
    manager._renderMarathon();
    assert.doesNotMatch(
        currentEl.textContent,
        /Secret Winner/,
        'Background spotlight must NOT show the rolled movie while the wheel is spinning (no spoiler)'
    );
    assert.equal(manager._marathonRenderDeferred, true);

    // Finish spin -> verify winner highlight is set, then re-spin with the SAME candidates -> winner highlight & title must reset!
    manager._showRollAnimation(manager.marathonState.items, 0);
    now = 6000;
    frames.pop()(now);
    assert.equal(manager.rollAnimRunning, false);
    assert.equal(manager._wheelCanvas.winnerIdx, 0);
    assert.equal(dom.window.document.getElementById('rollTitle').textContent, 'Выпал фильм');

    // Re-spin with the exact same candidates (with reroll enabled, wheel becomes interactive again on finish)
    manager._showRollAnimation(manager.marathonState.items, 1, { reroll: () => {} });
    assert.equal(manager._wheelCanvas.winnerIdx, -1, 'Re-spinning must clear previous winner spotlight immediately');
    assert.notEqual(dom.window.document.getElementById('rollTitle').textContent, 'Выпал фильм', 'Re-spinning must reset the modal title');
    now = 12000;
    frames.pop()(now);
    assert.equal(manager._wheelCanvas.winnerIdx, 1);
    assert.equal(manager._wheelCanvas._interactive, true, 'Finished spin with reroll must allow grabbing and flicking again');
    assert.equal(manager.rollAnimRunning, false);
    dom.window.document.getElementById('rollCloseBtn').click();
    assert.match(
        currentEl.textContent,
        /Secret Winner/,
        'Closing the wheel after the spin must flush the deferred marathon spotlight'
    );

    // 7. Pool daily weight bonus is +5% per day (1.0 + days * 0.05) and never applied to Marathon.
    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    const todayIso = new Date().toISOString();
    const poolWeights = manager._getPoolWeights([{ addedAt: twentyDaysAgo }, { addedAt: todayIso }]);
    assert.ok(Math.abs(poolWeights[0] - 2.0) < 0.06, `20 days in pool should give ~2.0 weight (+100%), got ${poolWeights[0]}`);
    assert.equal(poolWeights[1], 1.0, 'Today movie must keep base weight 1.0');

    // 8. Duration badge and quick presets update rollDurationSeconds and persist.
    const preset15 = dom.window.document.querySelector('.roll-preset-btn[data-roll-preset="15"]');
    assert.ok(preset15, 'Quick duration preset 15s should exist');
    preset15.click();
    assert.equal(manager.rollDurationSeconds, 15);
    assert.equal(dom.window.document.getElementById('rollDurationBadge').textContent, '15с');
    assert.equal(preset15.classList.contains('is-active'), true);

    // 9. Live language change re-translates the wheel overlay labels and preset units.
    context.i18n.get = (key) => key.split('.').reduce((node, part) => node?.[part], locales.en) ?? key;
    manager._syncRollOverlayLocale();
    assert.equal(dom.window.document.getElementById('rollDurationBadge').textContent, '15s');
    assert.equal(preset15.textContent, '15s');
    assert.equal(dom.window.document.getElementById('rollRerollBtn').textContent, 'Spin again');
    dom.window.close();
}

console.log('Random wheel canvas, physics, peg ticks and spoiler protection passed.');
