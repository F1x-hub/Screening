const assert = require('node:assert/strict');
const { create } = require('../src/shared/services/player/WatchPreferences.js');
const { MovieDetailsPlayerSourcesMethods } = require('../src/pages/movie-details/PlayerSources.js');

(async () => {
    const data = { watchPrefs_123: { innerId: 'parser:animego' } };
    const storage = {
        get: async keys => { await new Promise(resolve => setTimeout(resolve, 1)); return structuredClone(data); },
        set: async values => { await new Promise(resolve => setTimeout(resolve, 1)); Object.assign(data, structuredClone(values)); }
    };
    const prefs = create({ storage, locks: null });
    assert.deepEqual(await prefs.get(123), { innerId: 'parser:animego' });
    await Promise.all([
        prefs.patch(123, { providers: { animego: { translationId: '42', qualityHeight: 720 } } }),
        prefs.patch(123, { innerId: 'parser:seasonvar' }),
        prefs.patch(123, { providers: { seasonvar: { translationId: 'stable-dub' } } })
    ]);
    assert.deepEqual(await prefs.get('123'), { innerId: 'parser:seasonvar', providers: {
        animego: { translationId: '42', qualityHeight: 720 }, seasonvar: { translationId: 'stable-dub' }
    } });
    const second = create({ storage, locks: null });
    await Promise.all([prefs.patch(123, { innerId: 'parser:animego' }), second.patch(123, { providers: { animego: { qualityHeight: 1080 } } })]);
    assert.equal((await prefs.get(123)).providers.animego.qualityHeight, 1080);
    assert.equal((await prefs.get(123)).innerId, 'parser:animego');
    const secretUrl = 'https://user:secret@provider.example/secret?token=secret#secret';
    await prefs.patch(123, { providers: {
        animego: { translationId: secretUrl, qualityHeight: 'secret', trackIndex: 1, url: secretUrl },
        'provider-secret': { translationId: secretUrl }
    } });
    assert.ok(!JSON.stringify(data).includes('secret'));
    await prefs.patch(123, { providers: { animego: { qualityHeight: 0, translationId: null } } });
    assert.deepEqual((await prefs.get(123)).providers.animego, { qualityHeight: 0 });
    await prefs.patch(123, { providers: { animego: null } });
    assert.equal((await prefs.get(123)).providers.animego, undefined);
    await prefs.patch(124, { innerId: secretUrl });
    assert.equal((await prefs.get(124)).innerId, secretUrl, 'legacy innerId URL remains compatible');
    for (const id of ['../secret', '', '0', -1, {}, Number.MAX_SAFE_INTEGER + 1]) assert.deepEqual(await prefs.patch(id, { innerId: 'x' }), {});
    const offline = create({ storage: { get: async () => { throw Error(); }, set: async () => { throw Error(); } }, locks: null });
    await offline.patch(123, { innerId: 'parser:animego' });
    await offline.patch(123, { providers: { animego: { translationId: 42 } } });
    assert.deepEqual(await offline.get(123), { innerId: 'parser:animego', providers: { animego: { translationId: '42' } } });
    const readOnlyStorage = create({ storage: { get: storage.get, set: async () => { throw Error(); } }, locks: null });
    await readOnlyStorage.patch(123, { innerId: 'parser:seasonvar' });
    await readOnlyStorage.patch(123, { providers: { animego: { qualityHeight: 2160 } } });
    assert.equal((await readOnlyStorage.get(123)).innerId, 'parser:seasonvar', 'failed writes are not overwritten by stale persisted data');
    // «Запомнить выбор» off: source, dub and quality are neither offered nor written; on brings them back.
    const remember = create({ storage, locks: null });
    await remember.patch(126, { innerId: 'parser:animego', providers: { animego: { translationId: '7' } } });
    assert.equal(await remember.remembers(126), true);
    await remember.patch(126, { remember: false });
    assert.equal(await remember.remembers(126), false);
    assert.deepEqual(await remember.get(126), { rememberOff: true });
    await remember.patch(126, { innerId: 'parser:seasonvar', providers: { animego: { translationId: '9' } } });
    await remember.patch(126, { remember: true });
    assert.deepEqual(await remember.get(126), { innerId: 'parser:animego', providers: { animego: { translationId: '7' } } });
    assert.equal(data.watchPrefs_126.rememberOff, undefined, 'on is the default and is not stored');
    // The speed of a title: 1× is what it plays at anyway and is not stored.
    for (const rate of [0, 9, '1.5', NaN]) assert.equal((await remember.patch(127, { rate })).rate, undefined);
    assert.equal((await remember.patch(127, { rate: 1.5 })).rate, 1.5);
    await remember.patch(127, { providers: { animego: { qualityHeight: 720 } } });
    assert.equal((await remember.get(127)).rate, 1.5, 'another choice leaves it alone');
    await remember.patch(127, { remember: false });
    await remember.patch(127, { rate: 2 });
    assert.deepEqual(await remember.get(127), { rememberOff: true });
    await remember.patch(127, { remember: true });
    assert.equal((await remember.get(127)).rate, 1.5);
    assert.equal((await remember.patch(127, { rate: 1 })).rate, undefined);
    assert.equal('rate' in data.watchPrefs_127, false);
    // The source that started last follows the same switch.
    globalThis.WatchPreferences = remember;
    globalThis.chrome = { storage: { local: storage } };
    globalThis.localStorage = { getItem: () => null, removeItem() {} };
    const page = new MovieDetailsPlayerSourcesMethods();
    await page.saveLastSource(126, 'parser:kodik');
    assert.equal(await page.getLastSource(126), 'parser:kodik');
    await remember.patch(126, { remember: false });
    await page.saveLastSource(126, 'parser:alloha');
    assert.equal(await page.getLastSource(126), null, 'off: the next start picks the best source again');
    await remember.patch(126, { remember: true });
    assert.equal(await page.getLastSource(126), 'parser:kodik', 'and what started meanwhile was not kept');
    let lockCount = 0;
    const locked = create({ storage, locks: { request: async (name, task) => { assert.match(name, /^movie-watch-preferences:watchPrefs_\d+$/); lockCount++; return task(); } } });
    await locked.patch(125, { innerId: 'parser:animego' });
    assert.equal(lockCount, 1);
    console.log('Watch preferences tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
