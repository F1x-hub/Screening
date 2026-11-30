/**
 * Items 8 and 9 of the one-click audit (2026-11-30): a provider that breaks while
 * searching is told apart from "no such title" and written to PlayerMetrics as
 * `searchFail`; honest misses are cached for a while, found pages across page loads;
 * an anonymous daily summary goes to Firestore; hls.js loads into a provider frame
 * only when a hover preview needs it. Nothing here reaches the network.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const DAY = 86400000;

function memoryStorage(initial = {}) {
    const data = { ...initial };
    return {
        data,
        get: async (key, callback) => {
            const keys = Array.isArray(key) ? key : [key];
            const result = Object.fromEntries(keys.filter(name => name in data).map(name => [name, structuredClone(data[name])]));
            callback?.(result);
            return result;
        },
        set: async (value, callback) => { for (const [key, item] of Object.entries(value)) data[key] = structuredClone(item); callback?.(); }
    };
}

function environment({ storage = memoryStorage() } = {}) {
    const dom = new JSDOM('<div id="host"></div>', { url: 'https://host.test/', runScripts: 'outside-only' });
    const w = dom.window;
    w.chrome = { storage: { local: storage } };
    w.fetch = async () => { throw new Error('no network in tests'); };
    w.console.error = () => {};
    w.eval(read('src/shared/services/parsers/BaseParserService.js'));
    const recorded = [];
    w.PlayerMetrics = { record: async (type, options) => { recorded.push([type, options.providerId, options.reason]); return true; } };
    w.eval(`class FakeParser extends BaseParserService {
        constructor(options = {}) { super({ id: 'exfs', name: 'Fake', baseUrl: 'https://ex-fs.net', ...options }); this.calls = []; this.answer = null; }
        async search(title, year, options) { this.calls.push(title); return typeof this.answer === 'function' ? this.answer(title) : this.answer; }
        verifySearchResult() { return true; }
    } window.FakeParser = FakeParser;`);
    return { dom, w, storage, recorded, parser: options => new w.FakeParser(options) };
}

test('an honest miss is not searched again for a while; clearCache() forgets it', async t => {
    const { dom, parser } = environment();
    t.after(() => dom.window.close());
    const fake = parser();
    assert.equal(await fake.cachedSearch('Нет такого', 2020, { mediaType: 'movie' }), null);
    assert.equal(await fake.cachedSearch('Нет такого', 2020, { mediaType: 'movie' }), null);
    assert.equal(fake.calls.length, 1, 'the second ask comes from the miss cache');
    fake.searchMissTTL = 0;
    await fake.cachedSearch('Нет такого', 2020, { mediaType: 'movie' });
    assert.equal(fake.calls.length, 2, 'an expired miss is asked again');
    fake.searchMissTTL = 60000;
    fake.clearCache();
    await fake.cachedSearch('Нет такого', 2020, { mediaType: 'movie' });
    assert.equal(fake.calls.length, 3, 'forceResearchSources (clearCache) searches again');
    // A pending access check (HDRezka) is no answer.
    fake.accessRequired = true;
    await fake.cachedSearch('Ещё', 2020, {});
    await fake.cachedSearch('Ещё', 2020, {});
    assert.equal(fake.calls.length, 5);
});

test('a broken provider is a searchFail with a reason, not cached, written once per gap', async t => {
    const { dom, recorded, parser } = environment();
    t.after(() => dom.window.close());
    const fake = parser();
    fake.answer = () => { throw new Error('Search failed: 503'); };
    assert.equal(await fake.cachedSearch('Матрица', 1999, {}), null);
    assert.equal(await fake.cachedSearch('Матрица', 1999, {}), null);
    assert.equal(fake.calls.length, 2, 'a failure is asked again');
    assert.deepEqual(recorded, [['searchFail', 'exfs', 'http']], 'written once within PARSER_SEARCH_FAIL_GAP_MS');

    const Base = dom.window.BaseParserService;
    const classify = error => Base.classifySearchFailure(error);
    assert.equal(classify(new Error('Ex-FS request timed out after 8000 ms')), 'timeout');
    assert.equal(classify(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timeout');
    assert.equal(classify(new Error('Collaps answered 422')), 'http');
    assert.equal(classify(new TypeError('Failed to fetch')), 'network');
    assert.equal(classify(Base.searchFailure('markup')), 'markup');
    assert.equal(classify(new TypeError("Cannot read properties of null (reading 'x')")), 'parse');
    assert.equal(classify(Object.assign(new Error('x'), { code: 'HDREZKA_ACCESS_REQUIRED' })), null, 'the viewer\'s access check is not a breakage');
    assert.equal(classify(Object.assign(new Error('x'), { name: 'AbortError' })), null);
});

test('a found page is kept across page loads, without signed addresses, until its TTL', async t => {
    const storage = memoryStorage();
    const first = environment({ storage });
    t.after(() => first.dom.window.close());
    const TTL = 12 * 60 * 60 * 1000;
    const a = first.parser({ persistentSearchTTL: TTL });
    a.answer = { url: 'https://ex-fs.net/film/1-matrica.html', title: 'Матрица', year: '1999', parserId: 'exfs', html: '<x>', nested: { a: 1 } };
    await a.cachedSearch('Матрица', 1999, { mediaType: 'movie', altName: 'The Matrix' });
    await a._persistQueue;
    const stored = storage.data['parserSearchCacheV1:exfs'];
    const [entry] = Object.values(stored.entries);
    assert.deepEqual(entry.result, { url: 'https://ex-fs.net/film/1-matrica.html', title: 'Матрица', year: '1999', parserId: 'exfs' },
        'only plain labels and the page address are kept');

    const second = environment({ storage });
    t.after(() => second.dom.window.close());
    const b = second.parser({ persistentSearchTTL: TTL });
    const found = await b.cachedSearch('Матрица', 1999, { mediaType: 'movie', altName: 'The Matrix' });
    assert.equal(found.url, 'https://ex-fs.net/film/1-matrica.html');
    assert.equal(b.calls.length, 0, 'the next page load does not search');
    assert.equal(await b.cachedSearch('Матрица', 1999, { mediaType: 'tv-series', altName: 'The Matrix' }), null,
        'another media type is another entry');
    assert.equal(b.calls.length, 1);

    // After clearCache() (forceResearchSources) the stored page is not trusted on this page.
    const c = second.parser({ persistentSearchTTL: TTL });
    c.clearCache();
    c.answer = null;
    await c.cachedSearch('Матрица', 1999, { mediaType: 'movie', altName: 'The Matrix' });
    await c._persistQueue;
    assert.equal(c.calls.length, 1);
    assert.equal(Object.keys(storage.data['parserSearchCacheV1:exfs'].entries).length, 0, 'a miss after re-research forgets the stored page');

    // Expired entries and signed addresses are never served.
    const d = second.parser({ persistentSearchTTL: TTL });
    d.answer = { url: 'https://cdn.example/film?token=abc', title: 'Матрица' };
    await d.cachedSearch('Подписанный', 1999, {});
    await d._persistQueue;
    assert.equal(Object.keys(storage.data['parserSearchCacheV1:exfs'].entries).length, 0);
    storage.data['parserSearchCacheV1:exfs'].entries.old = { savedAt: Date.now() - TTL - 1, result: { url: 'https://ex-fs.net/old.html' } };
    assert.equal(await d._readStoredSearch('old'), null);
    // A parser without a TTL keeps results in memory only.
    const memoryOnly = second.parser();
    memoryOnly.answer = { url: 'https://ex-fs.net/film/2.html', title: 'X' };
    await memoryOnly.cachedSearch('X', 2000, {});
    await memoryOnly._persistQueue;
    assert.equal(Object.keys(storage.data['parserSearchCacheV1:exfs'].entries).length, 1, 'only the injected old entry');
});

test('Ex-FS reports a page without its search markup; Seasonvar no longer hides its errors', async t => {
    const { dom, w, recorded } = environment();
    t.after(() => dom.window.close());
    w.eval(read('src/shared/services/parsers/ExFsParser.js'));
    w.eval(read('src/shared/services/parsers/SeasonvarParser.js'));
    const exfs = new w.ExFsParser();
    exfs.fetchSearchPage = async () => '<html><body><h1>Just a moment...</h1></body></html>';
    assert.equal(await exfs.cachedSearch('Начало', 2010, { mediaType: 'movie' }), null);
    assert.deepEqual(recorded.at(-1), ['searchFail', 'exfs', 'markup']);
    assert.equal(w.ExFsParser.looksLikeSearchPage('<div id="dle-content"></div>'), true);

    const seasonvar = new w.SeasonvarParser();
    seasonvar.fetchWithTimeout = async () => ({ ok: false, status: 502, text: async () => '' });
    await assert.rejects(() => seasonvar.search('Друзья', 1994, {}), /Search failed: 502/);
    assert.equal(await seasonvar.cachedSearch('Друзья', 1994, {}), null);
    assert.deepEqual(recorded.at(-1), ['searchFail', 'seasonvar', 'http']);
});

test('KinoGo throws only when every mirror failed to answer', async t => {
    const { dom, w } = environment();
    t.after(() => dom.window.close());
    w.eval(read('src/shared/services/parsers/KinogoParser.js'));
    const parser = new w.KinogoParser({ mirrorHedgeDelayMs: 0 });
    await parser._activeMirrorReady;
    parser.fetchWithTimeout = async () => ({ ok: false, status: 503, text: async () => '' });
    await assert.rejects(() => parser.search('Матрица', 1999, { mediaType: 'movie' }), /answered 503/);
    parser.fetchWithTimeout = async url => (String(url).includes('kinogo.la')
        ? { ok: true, status: 200, text: async () => '<html><body><div id="dle-content"></div></body></html>' }
        : { ok: false, status: 503, text: async () => '' });
    assert.equal(await parser.search('Матрица', 1999, { mediaType: 'movie' }), null, 'one mirror answered: an honest miss');
});

test('PlayerMetrics keeps searchFail with its reason and hands out one day', async () => {
    const storage = memoryStorage();
    const context = { chrome: { storage: { local: storage } }, navigator: {}, performance };
    context.globalThis = context;
    require('node:vm').runInNewContext(read('src/shared/services/player/PlayerMetrics.js'), context);
    const metrics = context.PlayerMetrics;
    await metrics.record('searchFail', { providerId: 'collaps', reason: 'http' });
    await metrics.record('searchFail', { providerId: 'collaps', reason: 'http' });
    await metrics.record('resolveOk', { providerId: 'alloha' });
    await metrics.record('searchFail', { providerId: 'exfs', reason: 'free text' });
    const today = Math.floor(Date.now() / DAY);
    assert.deepEqual({ ...await metrics.dayCounters(today) }, {
        'collaps:searchFail:http': 2, 'alloha:resolveOk:unknown': 1, 'exfs:searchFail:unknown': 1
    });
    assert.deepEqual({ ...await metrics.dayCounters(today - 1) }, {});
    const report = await metrics.report();
    assert.ok(report.counters.some(entry => entry.type === 'searchFail' && entry.providerId === 'collaps' && entry.count === 2));
});

test('source health counts searchFail as a failed attempt', () => {
    const context = { navigator: {} };
    context.globalThis = context;
    require('node:vm').runInNewContext(read('src/shared/services/player/WatchSourcePolicy.js'), context);
    const health = context.WatchSourcePolicy.healthFromReport({ counters: [
        { providerId: 'collaps', type: 'resolveOk', reason: 'unknown', count: 1 },
        { providerId: 'collaps', type: 'searchFail', reason: 'http', count: 3 }
    ] });
    assert.equal(health.collaps, 0.25);
});

function healthModule() {
    const context = { crypto: globalThis.crypto, console };
    context.globalThis = context;
    require('node:vm').runInNewContext(read('src/shared/services/player/SourceHealthReport.js'), context);
    return context.SourceHealthReport;
}

test('the daily summary carries counts and reasons only, for known providers', () => {
    const report = healthModule();
    const providers = report.summarize({
        'collaps:searchFail:http': 4, 'collaps:searchFail:timeout': 1, 'collaps:resolveOk:unknown': 2,
        'alloha:resolveFail:no-playback': 3, 'alloha:resolveFail:http': 1, 'alloha:fallback:unknown': 2,
        'unknown:resolveFail:http': 9, 'exfs:decodeFailed:decode': 5, 'kinogo:resolveOk:unknown': 0
    });
    assert.deepEqual(JSON.parse(JSON.stringify(providers)), {
        collaps: { ok: 2, fail: 0, searchFail: 5, fallback: 0, searchReason: 'http' },
        alloha: { ok: 0, fail: 4, searchFail: 0, fallback: 2, failReason: 'no-playback' }
    });
});

test('the summary is sent once a day, for yesterday, with a random ID and no identifiers', async () => {
    const report = healthModule();
    const storage = memoryStorage();
    const writes = [];
    const db = { collection: name => ({ doc: id => ({ set: async data => { writes.push({ name, id, data }); } }) }) };
    const now = Date.UTC(2026, 10, 30, 12);
    const yesterday = Math.floor(now / DAY) - 1;
    const metrics = { dayCounters: async day => (day === yesterday ? { 'collaps:searchFail:http': 2 } : {}) };
    const deps = { db, storage, metrics, now, version: '1.5.13' };
    assert.equal(await report.sendIfDue(deps), 'sent');
    assert.equal(await report.sendIfDue(deps), 'already');
    assert.equal(writes.length, 1);
    const [write] = writes;
    assert.equal(write.name, 'sourceHealthReports');
    assert.match(write.id, new RegExp(`^${yesterday}_[0-9a-f]{16}$`));
    assert.deepEqual(JSON.parse(JSON.stringify(write.data)), {
        schema: 1, day: yesterday, ver: '1.5.13',
        providers: { collaps: { ok: 0, fail: 0, searchFail: 2, fallback: 0, searchReason: 'http' } }
    });

    // A failed write lets a later page try again; an empty day sends nothing.
    const failing = { collection: () => ({ doc: () => ({ set: async () => { throw Object.assign(new Error('x'), { code: 'permission-denied' }); } }) }) };
    const other = memoryStorage();
    assert.equal(await report.sendIfDue({ ...deps, db: failing, storage: other }), 'failed');
    assert.equal(await report.sendIfDue({ ...deps, storage: other }), 'sent');
    assert.equal(await report.sendIfDue({ ...deps, storage: memoryStorage(), metrics: { dayCounters: async () => ({}) } }), 'empty');
    assert.equal(await report.sendIfDue({ ...deps, db: null }), 'unavailable');
});

test('the Firestore rules accept only the summary\'s shape and let only admins read it', () => {
    const rules = read('rules/firestore.rules');
    const block = rules.slice(rules.indexOf('match /sourceHealthReports/{reportId}'), rules.indexOf('// Reports collection'));
    assert.match(block, /allow create: if isApprovedUser\(\) && isValidSourceHealthReport\(reportId, request\.resource\.data\);/);
    assert.match(block, /allow read, delete: if isAdmin\(\);/);
    assert.match(block, /allow update: if false;/);
    assert.match(rules, /data\.keys\(\)\.hasOnly\(\['schema', 'day', 'ver', 'providers'\]\)/);
    assert.match(rules, /entry\.keys\(\)\.hasOnly\(\['ok', 'fail', 'searchFail', 'fallback', 'failReason', 'searchReason'\]\)/);
    const ids = rules.match(/function sourceHealthProviderIds\(\) \{\s*return \[([^\]]+)\]/)[1].match(/'([a-z]+)'/g).map(id => id.slice(1, -1));
    assert.deepEqual(ids, [...healthModule().PROVIDERS], 'the rules and the client name the same providers');
    for (const id of ids) assert.match(rules, new RegExp(`\\('${id}' in providers\\) \\|\\| isSourceHealthEntry\\(providers\\.${id}\\)`));
});

test('a provider frame gets hls.js only when a hover preview needs it', async t => {
    const manifest = JSON.parse(read('manifest.json'));
    assert.ok(!manifest.content_scripts.some(entry => entry.js.includes('src/shared/lib/hls.min.js')),
        'hls.js is not injected into every provider frame');
    assert.ok(manifest.web_accessible_resources.some(entry => entry.resources.includes('src/shared/lib/hls.min.js')),
        'the frame imports it from the extension');
    assert.match(read('content-scripts/player-cleaner.js'), /import\(chrome\.runtime\.getURL\('src\/shared\/lib\/hls\.min\.js'\)\)/);

    const dom = new JSDOM('<div id="player"><div id="track"></div><video id="movie"></video></div>', { url: 'https://cdn.corevia.ws/embed/1', runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const w = dom.window;
    w.cancelAnimationFrame ||= () => {};
    w.requestAnimationFrame ||= () => 0;
    w.eval(read('src/shared/services/player/PlayerMediaControls.js'));
    w.eval(read('src/shared/services/player/PlayerGhostPreview.js'));
    const created = [];
    class FakeHls {
        static isSupported() { return true; }
        static Events = { ERROR: 'error', MANIFEST_PARSED: 'parsed' };
        constructor(config) { this.config = config; created.push(this); }
        on() {} loadSource(url) { this.url = url; } attachMedia() {} startLoad() {} stopLoad() {} destroy() {}
    }
    let resolveLoad;
    let loads = 0;
    const ghost = new w.GhostPlayer({
        progressContainer: w.document.getElementById('track'),
        getActiveVideo: () => w.document.getElementById('movie'),
        getCurrentUrl: () => 'https://cdn.corevia.ws/stream/master.m3u8',
        getCurrentType: () => 'hls',
        getCurrentHls: () => null,
        HlsClass: null,
        loadHls: () => { loads += 1; return new Promise(resolve => { resolveLoad = resolve; }); }
    });
    t.after(() => ghost.destroy?.());
    assert.equal(loads, 0, 'nothing loads before a preview is asked for');
    assert.equal(ghost._seekGhost(10, null, 'hover'), true);
    assert.equal(ghost._seekGhost(20, null, 'hover'), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(loads, 1, 'one load for any number of requests');
    assert.equal(created.length, 0, 'the stream waits for the library');
    resolveLoad(FakeHls);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(created.length, 1, 'only the request still current opens the stream');
    assert.equal(created[0].url, 'https://cdn.corevia.ws/stream/master.m3u8');
    ghost._seekGhost(30, null, 'hover');
    assert.equal(loads, 1);
});
