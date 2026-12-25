const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function createParserEnv() {
    const dom = new JSDOM('<div id="player"></div>', { url: 'https://host.test/', runScripts: 'outside-only' });
    const w = dom.window;
    const store = {};
    w.chrome = {
        storage: {
            local: {
                get: async (key) => {
                    const keys = Array.isArray(key) ? key : [key];
                    return Object.fromEntries(keys.filter(k => k in store).map(k => [k, structuredClone(store[k])]));
                },
                set: async (obj) => { Object.assign(store, structuredClone(obj)); },
                remove: async (keys) => { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete store[k]); }
            }
        }
    };
    w.fetch = async () => { throw new Error('unexpected network in test'); };
    w.console.error = () => {};
    w.console.warn = () => {};
    w.eval(read('src/shared/services/parsers/BaseParserService.js'));
    w.eval(read('src/shared/services/parsers/ParserRegistry.js'));
    w.eval(read('src/shared/services/parsers/NativeStreamParser.js'));
    w.eval(read('src/shared/services/parsers/AnimeVostParser.js'));
    w.eval(read('src/shared/services/parsers/DreamCastParser.js'));
    w.eval(read('src/shared/services/parsers/AniLibertyParser.js'));
    w.eval(read('src/shared/services/parsers/SeasonvarParser.js'));
    w.eval(read('src/shared/services/parsers/KpBalancerParser.js'));
    return { dom, w };
}

test('ParserRegistry.searchAll skips anime and series-only parsers for non-anime films and deduplicates fallbackTitle', async t => {
    const { dom, w } = createParserEnv();
    t.after(() => dom.window.close());

    const registry = new w.ParserRegistry();
    const calls = { animevost: 0, dreamcast: 0, aniliberty: 0, seasonvar: 0, collaps: 0 };

    const animevost = new w.AnimeVostParser();
    animevost.search = async () => { calls.animevost++; return null; };
    const dreamcast = new w.DreamCastParser();
    dreamcast.search = async () => { calls.dreamcast++; return null; };
    const aniliberty = new w.AniLibertyParser();
    aniliberty.search = async () => { calls.aniliberty++; return null; };
    const seasonvar = new w.SeasonvarParser();
    seasonvar.search = async () => { calls.seasonvar++; return null; };
    const collaps = new w.KpBalancerParser('collaps');
    collaps.search = async () => { calls.collaps++; return null; };

    [animevost, dreamcast, aniliberty, seasonvar, collaps].forEach(p => registry.register(p));

    await registry.searchAll('Начало', 2010, {
        mediaType: 'movie',
        movie: { type: 'movie', genres: [{ name: 'фантастика' }], countries: [{ name: 'США' }] },
        kinopoiskId: 447301,
        fallbackTitle: 'Inception',
        altName: 'Inception'
    });

    assert.equal(calls.animevost, 0, 'animevost must not run on non-anime film');
    assert.equal(calls.dreamcast, 0, 'dreamcast must not run on non-anime film');
    assert.equal(calls.aniliberty, 0, 'aniliberty must not run on non-anime film');
    assert.equal(calls.seasonvar, 0, 'seasonvar must not run on film');
    assert.equal(calls.collaps, 1, 'collaps must not run twice for fallbackTitle when cache key matches');

    // For anime, anime parsers run once (not twice for fallbackTitle) because handlesAltNameInternally is true
    await registry.searchAll('Атака титанов', 2013, {
        mediaType: 'anime',
        movie: { type: 'anime', genres: [{ name: 'аниме' }] },
        kinopoiskId: 749374,
        fallbackTitle: 'Shingeki no Kyojin',
        altName: 'Shingeki no Kyojin'
    });
    assert.equal(calls.animevost, 1, 'animevost handles altName internally and must not be called twice');
    assert.equal(calls.dreamcast, 1, 'dreamcast handles altName internally and must not be called twice');
    assert.equal(calls.aniliberty, 1, 'aniliberty handles altName internally and must not be called twice');
});

test('AnimeVostParser treats HTTP 404 as clean miss and attaches err.status on 502', async t => {
    const { dom, w } = createParserEnv();
    t.after(() => dom.window.close());

    const parser = new w.AnimeVostParser();
    let statusToReturn = 404;
    parser.fetchWithTimeout = async () => ({
        ok: false,
        status: statusToReturn,
        json: async () => ({})
    });

    const miss = await parser.search('Несуществующее аниме', 2024);
    assert.equal(miss, null, '404 from AnimeVost API should return null cleanly');

    statusToReturn = 502;
    await assert.rejects(
        () => parser.search('Сбой сервера', 2024),
        err => err && err.status === 502,
        '502 from AnimeVost API must reject with err.status = 502'
    );
});

test('BalancerDomains.recover probes previously-failed .ws alternatives when all candidates are failed', async t => {
    const { dom, w } = createParserEnv();
    t.after(() => dom.window.close());

    const domains = w.BalancerDomains;
    domains.failed.clear();
    domains.actualHost = 'api.delivembd.ws';
    domains.retired = new Set(['delivembd.ws', 'embess.ws']);
    domains.learned = new Set();
    domains.lastRecoveryAt = 0;
    domains.recovering = null;
    domains.failed.set('delivembd.ws', Date.now());
    domains.failed.set('embess.ws', Date.now() - 10000);
    domains.refresh = async () => false;
    domains.attachFrameScripts = async () => {};
    domains.save = async () => {};

    const probed = [];
    domains._answersAsBalancer = async (url) => {
        probed.push(url);
        return url.includes('api.embess.ws');
    };

    const recovered = await domains.recover('https://api.delivembd.ws/embed/kp/435');
    assert.equal(recovered, true, 'should recover by probing previously-failed .ws fallback');
    assert.equal(domains.actualHost, 'api.embess.ws');
    assert.equal(domains.failed.has('embess.ws'), false, 'recovered domain must be removed from failed map');
    assert.ok(probed.some(u => u.includes('api.embess.ws')), 'should have probed fallback domain');
});

test('PlaybackController stale switchProvider unmount preserves newly mounted provider element', async t => {
    const { dom, w } = createParserEnv();
    t.after(() => dom.window.close());

    w.eval(read('src/shared/services/player/PlaybackSelection.js'));
    w.eval(read('src/shared/services/player/PlaybackRuntime.js'));
    w.eval(read('src/shared/services/player/adapters/BasePlaybackAdapter.js'));
    w.eval(read('src/shared/services/player/adapters/ExFsAdapter.js'));
    w.eval(read('src/shared/services/player/adapters/KpBalancerAdapter.js'));
    w.eval(read('src/shared/services/player/PlaybackController.js'));

    const container = w.document.getElementById('player');
    let releaseSlowSearch;
    const slowSearchPromise = new Promise(resolve => { releaseSlowSearch = resolve; });

    const slowParser = {
        search: async () => slowSearchPromise,
        getVideoSources: async () => [{ url: 'https://slow.test/embed', type: 'iframe' }],
        renderPlayer: async (el) => {
            el.innerHTML = '<iframe id="slow-frame" src="https://slow.test/embed"></iframe>';
            return true;
        }
    };
    const fastParser = {
        cachedSearch: async () => ({ url: 'https://fast.test/embed' }),
        cachedVideoSources: async () => [{ url: 'https://fast.test/embed', type: 'iframe' }],
        renderPlayer: async (el) => {
            el.innerHTML = '<iframe id="fast-frame" src="https://fast.test/embed"></iframe>';
            return true;
        }
    };

    const controller = new w.PlaybackController({ container });
    controller.registerAdapter(new w.ExFsAdapter(slowParser));
    controller.registerAdapter(new w.KpBalancerAdapter('collaps', fastParser));
    controller.setSelection({ kinopoiskId: 435, title: 'Зелёная миля', mediaType: 'movie' });

    const slowSwitch = controller.switchProvider('exfs');
    const fastResult = await controller.switchProvider('collaps');

    assert.equal(fastResult.element?.id, 'fast-frame', 'adapter must return real DOM element rather than boolean true');
    assert.equal(container.querySelector('#fast-frame')?.id, 'fast-frame');

    // Now resolve the superseded Ex-FS search — it must abort before rendering and NEVER wipe fast-frame
    releaseSlowSearch({ url: 'https://slow.test/page' });
    await assert.rejects(() => slowSwitch, err => err && err.code === 'STALE_PLAYBACK_REQUEST');

    assert.equal(container.querySelector('#fast-frame')?.id, 'fast-frame', 'stale mount must never wipe newly mounted player');
    assert.equal(container.querySelector('#slow-frame'), null, 'stale mount must not inject its own frame');
});
