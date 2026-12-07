import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { locales } from '../src/shared/i18n/locales.js';
import {
    RandomWheelCanvas,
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
            assert.ok(endAngle > startAngle + 360 * 3, 'Spin must advance multiple full turns forward');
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
    audio.playTick(1);
    audio.playTick(1); // Immediate duplicate throttled
    assert.equal(oscillators, 1, 'Rapid consecutive peg ticks must be throttled');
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
        buildWheelSectors,
        computeAnticipationOffset,
        computeSpinTargetAngle,
        sampleSpinCurve,
        secureRandom,
        KinopoiskService: class {},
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
    dom.window.close();
}

console.log('Random wheel canvas, physics, peg ticks and spoiler protection passed.');
