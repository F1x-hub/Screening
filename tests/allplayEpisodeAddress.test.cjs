/**
 * The Allplay player behind Ex-FS, KinoGo's stravers/allarknow mirrors and Alloha opens a
 * series on its last episode and drops its menu to the first episode after a season
 * change. In the owner's Chrome on 2026-11-30 Ex-FS opened «Игра престолов» on S8E6 and
 * «Тетрадь смерти» on episode 37 under a S1E1 header, «Серии» → S3E5 played S3E1, and
 * KinoGo's picker S4 → E3 opened S4E1. Such a frame is opened on the episode by its address.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function environment() {
    const dom = new JSDOM('<div id="host"></div>', { url: 'https://host.test/', runScripts: 'outside-only' });
    const w = dom.window;
    w.chrome = { storage: { local: { get: async () => ({}), set: async () => undefined } } };
    w.eval(read('src/shared/services/parsers/BaseParserService.js'));
    w.eval('window.FixtureParser = class extends BaseParserService { constructor() { super({ id: "exfs", name: "Ex-FS", baseUrl: "https://ex-fs.net" }); } search() { return null; } getVideoSources() { return []; } };');
    return { dom, w, parser: new w.FixtureParser() };
}

const EXFS = 'https://harald-as.stloadi.live/?kp=464963&token=e7b61f129f4a392ac4bf6726a9dd6a';
const KINOGO = 'https://kinogomy.stravers.live/?token_movie=83a9126c6994b1d6414b0f387f3cdf';

test('an Allplay frame is opened on the episode its selection names', t => {
    const { dom, parser } = environment();
    t.after(() => dom.window.close());
    for (const url of [EXFS, KINOGO, 'https://x.allarknow.online/?token=abc&token_movie=def']) {
        const opened = new URL(parser.getFrameUrl({ url }, { season: 3, episode: 5 }));
        assert.equal(opened.searchParams.get('season'), '3', url);
        assert.equal(opened.searchParams.get('episode'), '5', url);
    }
    // An address that already names an episode (Ex-FS series pages do) takes the viewer's.
    const replaced = new URL(parser.getFrameUrl({ url: `${EXFS}&season=8&episode=6` }, { season: 1, episode: 1 }));
    assert.deepEqual([replaced.searchParams.getAll('season'), replaced.searchParams.getAll('episode')], [['1'], ['1']]);
    // A film and an incomplete selection keep the source's address.
    for (const options of [{}, { season: null, episode: null }, { season: 0, episode: 1 }, { season: 1 }, { season: '1x', episode: 2 }]) {
        assert.equal(parser.getFrameUrl({ url: EXFS }, options), EXFS, JSON.stringify(options));
    }
    // Other players are moved through their own menus (Venom, Cinemar) or not at all.
    for (const url of ['https://api.corevia.ws/embed/kp/464963', 'https://cinemar.cc/embed/28717', 'https://evil.stloadi.live.example/?token=1',
        'http://harald-as.stloadi.live/?kp=1&token=1', 'https://harald-as.stloadi.live/embed/1']) {
        assert.equal(parser.getFrameUrl({ url }, { season: 1, episode: 2 }), url, url);
    }
});

test('the renderer puts that address into the frame', t => {
    const { dom, w, parser } = environment();
    t.after(() => dom.window.close());
    const host = w.document.getElementById('host');
    parser.renderPlayer(host, [{ url: EXFS, type: 'iframe' }], { season: 2, episode: 4, lifecycle: false, frameHello: false });
    const frame = new URL(host.querySelector('iframe').src);
    assert.equal(frame.searchParams.get('season'), '2');
    assert.equal(frame.searchParams.get('episode'), '4');
    assert.equal(frame.searchParams.get('kp'), '464963');
});

test('Ex-FS and KinoGo decline another episode in place, so the page opens the frame on it', async () => {
    const { ExFsAdapter } = require('../src/shared/services/player/adapters/ExFsAdapter.js');
    const { KinogoAdapter } = require('../src/shared/services/player/adapters/KinogoAdapter.js');
    const dom = new JSDOM('<div id="host"></div>');
    try {
        for (const Adapter of [ExFsAdapter, KinogoAdapter]) {
            const adapter = new Adapter();
            const host = dom.window.document.getElementById('host');
            host.innerHTML = `<iframe data-player-source-active="true" src="${EXFS}&season=3&episode=5"></iframe>`;
            adapter.activeContainer = host;
            assert.equal(await adapter.applySelection({ seasonNumber: 3, episodeNumber: 6 }), false, `${adapter.id}: another episode`);
            assert.equal(await adapter.applySelection({ seasonNumber: 4, episodeNumber: 1 }), false, `${adapter.id}: another season`);
            assert.equal(adapter._frameAddressNamesOtherEpisode({ seasonNumber: 3, episodeNumber: 5 }), false,
                `${adapter.id}: the episode it was opened on goes to the bridge, which confirms it`);
            // A frame opened without an episode in its address is still moved by the bridge.
            host.innerHTML = `<iframe data-player-source-active="true" src="${EXFS}"></iframe>`;
            assert.equal(adapter._frameAddressNamesOtherEpisode({ seasonNumber: 3, episodeNumber: 6 }), false);
        }
    } finally {
        dom.window.close();
    }
});

test('Ex-FS and KinoGo mounts pass the episode to the renderer', () => {
    for (const file of ['src/shared/services/player/adapters/ExFsAdapter.js', 'src/shared/services/player/adapters/KinogoAdapter.js']) {
        const source = read(file);
        assert.match(source, /season: selection\.seasonNumber \?\? null,\s*episode: selection\.episodeNumber \?\? null/, file);
    }
});
