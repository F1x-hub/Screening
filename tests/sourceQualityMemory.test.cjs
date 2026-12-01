const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../src/shared/services/player/SourceQualityMemory.js'), 'utf8');

function load() {
    const store = {};
    const writes = [];
    const scope = {
        chrome: { storage: { local: {
            async get(keys) { return Object.fromEntries(keys.filter(key => key in store).map(key => [key, structuredClone(store[key])])); },
            async set(values) { writes.push(values); Object.assign(store, structuredClone(values)); }
        } } },
        document: { hidden: false }
    };
    vm.runInNewContext(source, scope);
    return { memory: scope.SourceQualityMemory, store, writes, scope };
}

const DAY = 24 * 60 * 60 * 1000;

test('keeps the highest height per title and source, only for plausible input', async () => {
    const { memory, store } = load();
    const now = 1_000_000_000_000;
    assert.equal(await memory.record('535341', 'collaps', 540, now), 540);
    assert.equal(await memory.record('535341', 'collaps', 360, now + 1000), 540, 'a step down does not lower it');
    assert.equal(await memory.record('535341', 'collaps', 720, now + 2000), 720);
    assert.equal(await memory.record('535341', 'alloha', 1080, now), 1080);
    assert.equal(await memory.record('535341', 'torrent', 1080, now), 0, 'the torrent is not a source');
    assert.equal(await memory.record('535341', 'Bad Id', 1080, now), 0);
    assert.equal(await memory.record('535341', 'kinogo', 50, now), 0, 'not a picture height');
    assert.equal(await memory.record('', 'kinogo', 720, now), 0);
    assert.deepEqual({ ...(await memory.forMovie('535341', now + 3000)) }, { collaps: 720, alloha: 1080 });
    assert.deepEqual({ ...(await memory.forMovie('1', now)) }, {});
    assert.equal(Object.keys(store[memory.STORAGE_KEY]).length, 2);
});

test('entries expire after 30 days and at most 200 are kept, newest first', async () => {
    const { memory, store } = load();
    const now = 1_000_000_000_000;
    await memory.record('1', 'alloha', 1080, now);
    assert.deepEqual({ ...(await memory.forMovie('1', now + 31 * DAY)) }, {}, 'expired');
    assert.equal(await memory.record('1', 'alloha', 480, now + 31 * DAY), 480, 'an expired height is replaced, not kept');
    for (let id = 2; id <= 230; id += 1) await memory.record(String(id), 'collaps', 720, now + 31 * DAY + id);
    const kept = Object.keys(store[memory.STORAGE_KEY]);
    assert.equal(kept.length, memory.MAX_ENTRIES);
    assert.ok(kept.includes('230|collaps') && !kept.includes('1|alloha') && !kept.includes('30|collaps'), 'the oldest go first');
});

test('the same height is rewritten at most once a day', async () => {
    const { memory, writes } = load();
    const now = 1_000_000_000_000;
    await memory.record('7', 'kinogo', 1080, now);
    await memory.record('7', 'kinogo', 1080, now + 60_000);
    assert.equal(writes.length, 1);
    await memory.record('7', 'kinogo', 1080, now + 2 * DAY);
    assert.equal(writes.length, 2, 'refreshing its age');
});

test('a wide film counts by its width, and only settled playback reports a height', () => {
    const { memory, scope } = load();
    assert.equal(memory.heightOf({ videoWidth: 1920, videoHeight: 800 }), 1080);
    assert.equal(memory.heightOf({ videoWidth: 3840, videoHeight: 1606 }), 2160);
    assert.equal(memory.heightOf({ videoWidth: 3841, videoHeight: 1608 }), 2160, '1px over 4K width snaps cleanly to 2160p');
    assert.equal(memory.normalizeHeight(2161), 2160);
    assert.equal(memory.normalizeHeight(1072), 1080);
    assert.equal(memory.heightOf({ videoWidth: 722, videoHeight: 406 }), 406);
    assert.equal(memory.heightOf({ videoWidth: 0, videoHeight: 0 }), 0);

    const video = new EventTarget();
    Object.assign(video, { currentTime: 0, paused: false, seeking: false, videoWidth: 854, videoHeight: 480 });
    const heights = [];
    const stop = memory.watchVideo(video, height => heights.push(height));
    const tick = (seconds = 1) => { video.currentTime += seconds; video.dispatchEvent(new Event('timeupdate')); };
    video.dispatchEvent(new Event('timeupdate'));
    for (let i = 0; i < 10; i += 1) tick();
    video.dispatchEvent(new Event('seeking'));
    video.currentTime += 600; // a jump is not playback
    video.dispatchEvent(new Event('timeupdate'));
    scope.document.hidden = true;
    for (let i = 0; i < 20; i += 1) tick();
    scope.document.hidden = false;
    assert.deepEqual(heights, [], 'ten seconds watched, the rest jumped or hidden');
    for (let i = 0; i < 10; i += 1) tick();
    assert.deepEqual(heights, [480], 'reported once settled');
    Object.assign(video, { videoWidth: 1920, videoHeight: 1080 });
    tick(); tick();
    Object.assign(video, { videoWidth: 1280, videoHeight: 720 });
    tick();
    assert.deepEqual(heights, [480, 1080], 'only a new highest height is reported');
    stop();
    Object.assign(video, { videoWidth: 3840, videoHeight: 2160 });
    tick();
    assert.deepEqual(heights, [480, 1080]);
});
