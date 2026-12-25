// Settings apply at once (src/pages/settings/SettingsState.js).
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { SettingsState } from '../src/pages/settings/SettingsState.js';

/** Storage whose writes end when the test says so. */
function setup(stored = {}) {
    const writes = [];
    const shown = [];
    const told = [];
    const failures = [];
    const showLook = values => shown.push(['look', values.size, values.colour]);
    const state = new SettingsState({
        settings: {
            games: { normalize: value => value === true, show: values => shown.push(['games', values.games]) },
            size: { normalize: value => Number(value) || 100, show: showLook },
            colour: { normalize: value => value || 'white', show: showLook }
        },
        tell: changes => told.push(changes),
        onFail: error => failures.push(error.message),
        storage: {
            get: async keys => Object.fromEntries(keys.filter(key => key in stored).map(key => [key, stored[key]])),
            set(changes) {
                const { promise, resolve, reject } = Promise.withResolvers();
                writes.push({ changes, done: resolve, fail: () => reject(new Error('refused')) });
                return promise;
            }
        }
    });
    return { state, writes, shown, told, failures };
}

test('a change shows at once, and only what changed is written and told', async () => {
    const { state, writes, shown, told } = setup();
    const saved = state.change({ games: true });
    assert.deepEqual(shown, [['games', true]], 'before storage has answered');
    assert.deepEqual(told, [], 'the pages hear of it when storage holds it');
    assert.deepEqual(writes.map(write => write.changes), [{ games: true }]);
    writes[0].done();
    assert.equal(await saved, true);
    assert.deepEqual(told, [{ games: true }]);
});

test('settings drawn by one function are drawn once', () => {
    const { state, shown } = setup();
    void state.change({ size: 120, colour: 'yellow' });
    assert.deepEqual(shown, [['look', 120, 'yellow']]);
});

test('reading shows only what differs from what the page shows, and mends broken values', async () => {
    const { state, shown } = setup({ size: 140, colour: null });
    await state.read();
    assert.deepEqual(state.values, { games: false, size: 140, colour: 'white' });
    assert.deepEqual(shown, [['look', 140, 'white']]);
});

test('a refused change goes back and is reported, nobody is told', async () => {
    const { state, writes, shown, told, failures } = setup();
    const saved = state.change({ games: true });
    writes[0].fail();
    assert.equal(await saved, false);
    assert.deepEqual(shown, [['games', true], ['games', false]]);
    assert.deepEqual(failures, ['refused']);
    assert.deepEqual(told, []);
});

test('a refused change does not undo the press made after it', async () => {
    const { state, writes } = setup();
    const first = state.change({ size: 110 });
    const second = state.change({ size: 120 });
    writes[0].fail();
    await first;
    assert.equal(state.values.size, 120);
    writes[1].fail();
    await second;
    assert.equal(state.values.size, 100, 'both refused: what storage holds');
});

test('a slider shows every step and writes the newest one now and then', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        const { state, writes, shown } = setup();
        for (const size of [105, 110, 115]) state.changeSoon({ size });
        assert.equal(shown.length, 3);
        assert.equal(writes.length, 0);
        mock.timers.tick(120);
        assert.deepEqual(writes.map(write => write.changes), [{ size: 115 }]);
        state.changeSoon({ size: 125 });
        void state.flush();
        assert.deepEqual(writes.at(-1).changes, { size: 125 }, 'let go: written without waiting');
        mock.timers.tick(1000);
        assert.equal(writes.length, 2, 'and not once more');
    } finally {
        mock.timers.reset();
    }
});

test('a press takes the waiting step of its slider with it', () => {
    const { state, writes } = setup();
    state.changeSoon({ size: 180 });
    void state.change({ size: 100, colour: 'white' });
    assert.deepEqual(writes.map(write => write.changes), [{ size: 100, colour: 'white' }]);
});

test('a change from another page is shown, unless a newer one of this page is on its way', async () => {
    const { state, writes, shown } = setup();
    assert.deepEqual(state.follow({ games: true, unknown: 1 }), ['games'], 'tells which settings became different');
    assert.deepEqual(shown, [['games', true]]);
    assert.deepEqual(state.follow({ games: true }), []);
    assert.equal(shown.length, 1, 'the page shows it already');

    const saved = state.change({ size: 130 });
    state.follow({ size: 90, colour: 'yellow' });
    assert.deepEqual([state.values.size, state.values.colour], [130, 'yellow'], 'the other setting is taken in');
    writes[0].fail();
    await saved;
    assert.equal(state.values.size, 90, 'refused: back to what the other page wrote');
});
