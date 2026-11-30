const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(require('node:path').join(__dirname, '../src/shared/services/player/WatchSourcePolicy.js'), 'utf8');
const scope = {};
vm.runInNewContext(source, scope);
const policy = scope.WatchSourcePolicy;

const report = {
    counters: [
        { providerId: 'exfs', type: 'resolveOk', reason: 'unknown', count: 1 },
        { providerId: 'exfs', type: 'resolveFail', reason: 'network', count: 6 },
        { providerId: 'kinogo', type: 'resolveOk', reason: 'unknown', count: 9 },
        { providerId: 'kinogo', type: 'resolveFail', reason: 'timeout', count: 1 },
        { providerId: 'rutube', type: 'resolveOk', reason: 'unknown', count: 1 }
    ],
    ttff: [{ providerId: 'kinogo', quality: 'exact', p50Ms: 1500 }]
};

test('health scores come from this user\'s real start rate, with too-few attempts kept neutral', () => {
    const health = policy.healthFromReport(report);
    assert.ok(health.kinogo > 0.8, 'reliable source scores high');
    assert.ok(health.exfs < 0.2, 'mostly failing source scores low');
    assert.equal(health.rutube, undefined, 'one attempt is not evidence');
});

test('ranking follows the measured order and moves a source that keeps failing behind', () => {
    const values = ['parser:exfs', 'parser:kinogo', 'parser:seasonvar'];
    const health = policy.healthFromReport(report);
    assert.deepEqual([...policy.rank(values, { health })], ['parser:kinogo', 'parser:seasonvar', 'parser:exfs']);
    assert.deepEqual([...policy.rank(values, {})], ['parser:kinogo', 'parser:exfs', 'parser:seasonvar'], 'no metrics: measured order');
    // Anime preference still beats health.
    assert.equal(policy.rank(['parser:kinogo', 'parser:animego'], { anime: true, health })[0], 'parser:animego');
});

test('each kind of title gets its own best-first order', () => {
    const values = ['parser:veoveo', 'parser:rutube', 'parser:seasonvar', 'parser:exfs', 'parser:kinogo', 'parser:alloha', 'parser:collaps', 'parser:animego', 'parser:hdrezka'];
    assert.deepEqual([...policy.rank(values, { film: true })].slice(0, 3), ['parser:alloha', 'parser:collaps', 'parser:kinogo']);
    assert.deepEqual([...policy.rank(values, {})].slice(0, 3), ['parser:alloha', 'parser:collaps', 'parser:kinogo'], 'series');
    assert.deepEqual([...policy.rank(values, { anime: true })].slice(0, 3), ['parser:animego', 'parser:alloha', 'parser:kinogo']);
    for (const options of [{ film: true }, {}, { anime: true }]) {
        assert.equal([...policy.rank(values, options)].at(-1), 'parser:veoveo', 'Veoveo is last');
    }
    // The button list uses the same order, and keeps the registry order for unknown providers.
    const parsers = ['kinogo', 'exfs', 'mystery', 'alloha', 'veoveo'].map(id => ({ id }));
    assert.deepEqual(policy.orderProviders(parsers, { film: true }).map(parser => parser.id), ['alloha', 'kinogo', 'exfs', 'veoveo', 'mystery']);
    assert.equal(policy.kindOf({ anime: true, film: true }), 'anime', 'an anime film is ranked as anime');
});

test('a remembered source that keeps failing here gives way to the healthiest one', () => {
    const values = ['parser:exfs', 'parser:kinogo', 'parser:seasonvar'];
    const health = policy.healthFromReport(report);
    assert.equal(policy.isKnownBad('parser:exfs', health), true);
    assert.equal(policy.isKnownBad('parser:rutube', health), false, 'too few attempts is not a verdict');
    assert.equal(policy.select(values, { last: 'parser:exfs', health }), 'parser:kinogo', 'a failing last source is skipped');
    assert.equal(policy.select(values, { preference: 'parser:exfs', last: 'parser:seasonvar', health }), 'parser:seasonvar',
        'the next remembered source that still works wins');
    assert.equal(policy.select(values, { explicit: 'parser:exfs', health }), 'parser:exfs', 'the viewer\'s own press still wins');
    assert.equal(policy.select(values, { room: 'parser:exfs', health }), 'parser:exfs', 'a watch room still wins');
    assert.equal(policy.select(values, { last: 'parser:exfs' }), 'parser:exfs', 'without metrics the last source is kept');
});
