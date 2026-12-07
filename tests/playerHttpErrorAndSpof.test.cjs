/**
 * Verifies:
 * 1. Fast HTTP error detection in provider iframes (`provider-http-error` for 502/503/504
 *    and static 404 stubs, while leaving Cloudflare challenges and mounted players alone).
 * 2. Allplay SPOF mitigation:
 *    - `BaseParserService` session failed-host tracking groups subdomains (`theatre.stravers.live`
 *      -> `rarity-as.stravers.live`) without affecting independent hosts (`cinemar.cc`, `stloadi.live`);
 *    - `KpBalancerParser` records 5xx Alloha failures into failed-host tracking;
 *    - `KinogoParser` keeps `.online/` (`allarknow.online`) embeds, supports mirror demotion,
 *      and proactively falls back from a mirror with only dead/failed embeds to an independent
 *      mirror (`kinogo.film` -> `cinemar.cc`).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const injectedCleaner = JSON.parse(read('manifest.json')).content_scripts
    .find(entry => entry.js.includes('content-scripts/player-cleaner.js')).js
    .map(file => read(file));

test('player-cleaner reports 502/503/504 and static 404 stubs promptly, leaving challenges and videos alone', async () => {
    const cases = [
        { name: 'Angie 502 Bad Gateway', status: 502, title: '502 Bad Gateway', body: '<center><h1>502 Bad Gateway</h1></center><hr><center>Angie</center>', expectedStatus: 502 },
        { name: 'nginx 503 Service Temporarily Unavailable', status: 503, title: '503 Service Temporarily Unavailable', body: '<h1>503 Service Temporarily Unavailable</h1><hr>nginx', expectedStatus: 503 },
        { name: '504 Gateway Time-out', status: 504, title: '504 Gateway Time-out', body: '<h1>504 Gateway Time-out</h1>', expectedStatus: 504 },
        { name: 'static 404 Not Found stub', status: 404, title: '404 Not Found', body: '<h1>404 Not Found</h1>', expectedStatus: 404 },
        { name: 'Cloudflare 503 challenge', status: 503, title: 'Just a moment...', body: '<form id="challenge-form">Checking your browser</form>', expectedStatus: null },
        { name: '502 page that already mounted a video', status: 502, title: '502 Bad Gateway', body: '<video></video><p>502 Bad Gateway</p>', expectedStatus: null },
        { name: 'normal 200 player', status: 200, title: 'Player', body: '<div id="player">Loading</div>', expectedStatus: null }
    ];

    const browser = await chromium.launch({ headless: true });
    try {
        const results = await Promise.all(cases.map(async item => {
            const page = await browser.newPage();
            try {
                await page.route('http://host.test/**', route => route.fulfill({
                    contentType: 'text/html',
                    body: '<!doctype html><body><iframe id="frame" src="http://provider.test/embed/1"></iframe></body>'
                }));
                await page.route('http://provider.test/**', route => route.fulfill({
                    status: item.status,
                    contentType: 'text/html',
                    body: `<!doctype html><html><head><title>${item.title}</title></head><body>${item.body}</body></html>`
                }));
                await page.goto('http://host.test/');
                await page.evaluate(() => {
                    globalThis.reports = [];
                    addEventListener('message', event => {
                        if (event.data?.type === 'PLAYER_SOURCE_STATE') globalThis.reports.push({ at: performance.now(), ...event.data });
                    });
                });
                const frame = page.frameLocator('#frame').owner();
                const handle = await (await frame.elementHandle()).contentFrame();
                await handle.evaluate(() => { globalThis.chrome = { runtime: { getURL: () => 'data:text/javascript,' } }; });
                const started = await page.evaluate(() => performance.now());
                for (const content of injectedCleaner) await handle.addScriptTag({ content });
                await page.waitForTimeout(2300);
                const reports = await page.evaluate(() => globalThis.reports);
                return reports.map(report => ({ ...report, after: report.at - started }));
            } finally {
                await page.close();
            }
        }));

        cases.forEach((item, index) => {
            const reports = results[index].filter(report => report.reason === 'provider-http-error');
            if (!item.expectedStatus) {
                assert.equal(reports.length, 0, `${item.name}: must not report provider-http-error`);
                return;
            }
            assert.equal(reports.length, 1, `${item.name}: reported once`);
            assert.equal(reports[0].state, 'unavailable', item.name);
            assert.equal(reports[0].status, item.expectedStatus, item.name);
            assert.ok(reports[0].after >= 650 && reports[0].after <= 2100,
                `${item.name}: reported promptly after load (${Math.round(reports[0].after)} ms)`);
        });
    } finally {
        await browser.close();
    }
});

test('BaseParserService failed-host tracking and KpBalancerParser 5xx prevent Allplay SPOF', async () => {
    const dom = new JSDOM('<div id="host"></div>', { url: 'https://host.test/', runScripts: 'outside-only' });
    const w = dom.window;
    w.chrome = { storage: { local: { get: async () => ({}), set: async () => undefined } } };
    w.AbortSignal = AbortSignal;
    w.fetch = async () => ({ ok: false, status: 502, body: { cancel: async () => undefined }, text: async () => '502 Bad Gateway' });
    w.eval(read('src/shared/services/parsers/BaseParserService.js'));
    w.eval(read('src/shared/services/parsers/KpBalancerParser.js'));
    w.BalancerDomains.load = async () => undefined;

    const alloha = new w.KpBalancerParser('alloha');
    await assert.rejects(() => alloha.search('Доктор Стрэндж 2', 2022, { kinopoiskId: 1219909 }), /502/);

    // Subdomain outage on theatre.stravers.live marks rarity-as.stravers.live as failing too,
    // without touching independent hosts.
    assert.equal(w.BaseParserService.isEmbedHostFailed('https://rarity-as.stravers.live/?token_movie=abc'), true);
    assert.equal(w.BaseParserService.isEmbedHostFailed('https://cinemar.cc/embed/53864/+tok'), false);
    assert.equal(w.BaseParserService.isEmbedHostFailed('https://harald-as.stloadi.live/?kp=1219909'), false);

    // renderPlayer skips the failed stravers.live embed and mounts cinemar.cc instead.
    class StubParser extends w.BaseParserService {
        constructor() { super({ id: 'stub', name: 'Stub', baseUrl: 'https://kinogo.film' }); }
        async search() { return null; }
        async getVideoSources() { return []; }
    }
    const stub = new StubParser();
    const container = w.document.getElementById('host');
    const rendered = stub.renderPlayer(container, [
        { name: 'Stub', url: 'https://rarity-as.stravers.live/?token_movie=abc&token=123', type: 'iframe' },
        { name: 'Stub', url: 'https://cinemar.cc/embed/53864/+token', type: 'iframe' }
    ], { frameHello: false });
    assert.equal(rendered, true);
    const iframe = container.querySelector('iframe');
    assert.ok(iframe?.src.includes('cinemar.cc/embed/53864/'), `expected cinemar.cc fallback, got ${iframe?.src}`);

    w.BaseParserService.clearFailedEmbedHosts();
    assert.equal(w.BaseParserService.isEmbedHostFailed('https://rarity-as.stravers.live/?token_movie=abc'), false);
    w.close();
});

test('KinogoParser keeps allarknow.online, demotes failed mirrors, and falls back to cinemar.cc when Allplay is down', async () => {
    const storageData = { kinogo_active_mirror: 'https://kinogo.is', kinogo_active_mirror_at: Date.now() };
    const ctx = vm.createContext({
        console: { ...console, warn() {}, info() {}, log() {} },
        window: {},
        URL,
        URLSearchParams,
        chrome: {
            storage: {
                local: {
                    get: (keys, cb) => {
                        const res = {};
                        (Array.isArray(keys) ? keys : [keys]).forEach(k => { res[k] = storageData[k]; });
                        if (cb) cb(res);
                        return Promise.resolve(res);
                    },
                    set: (items) => { Object.assign(storageData, items); return Promise.resolve(); },
                    remove: (keys) => {
                        (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storageData[k]; });
                        return Promise.resolve();
                    }
                }
            }
        },
        fetch: async (url) => {
            const href = String(url);
            if (href.startsWith('https://kinogo.is/306-doktor.html')) {
                return {
                    ok: true, status: 200,
                    text: async () => `
                        <iframe src="https://api.datavex.ws/embed/movie/43719"></iframe>
                        <iframe src="https://rarity-as.stravers.live/?token_movie=fb5867eb908b0f0f187a982955fd46&token=0ea980b4"></iframe>
                    `
                };
            }
            if (href.startsWith('https://kinogo.film/search/')) {
                return {
                    ok: true, status: 200,
                    text: async () => `<div class="shortstory"><div class="shortstory__title"><a href="/11478-doktor.html">Доктор Стрэндж 2 (2022)</a></div></div>`
                };
            }
            if (href.startsWith('https://kinogo.film/11478-doktor.html')) {
                return {
                    ok: true, status: 200,
                    text: async () => `<iframe src="https://cinemar.cc/embed/53864/+abc123"></iframe>`
                };
            }
            return { ok: false, status: 404, text: async () => '' };
        }
    });
    vm.runInContext(read('src/shared/services/parsers/BaseParserService.js'), ctx);
    vm.runInContext(read('src/shared/services/parsers/KinogoParser.js'), ctx);

    const { BaseParserService, BalancerDomains, KinogoParser } = ctx.window;
    const parser = new KinogoParser({ mirrors: ['https://kinogo.is', 'https://kinogo.film', 'https://kinogo.fm'], mirrorHedgeDelayMs: 0 });

    // 1. Regression: allarknow.online embeds from kinogo.fm must be preserved.
    const fmSources = parser.extractKinogoDirectSources(
        '<iframe src="https://Akafist-as.allarknow.online/?token_movie=fb5867eb908b0f0f187a982955fd46&token=f2382e7a552c"></iframe>',
        'https://kinogo.fm/493-doktor.html'
    );
    assert.equal(fmSources.length, 1);
    assert.ok(fmSources[0].url.includes('allarknow.online'));
    assert.equal(fmSources[0].mirror, 'https://kinogo.fm');

    // 2. When datavex.ws is 422-failed and stravers.live just 502'd, getVideoSources proactively
    //    switches from kinogo.is to kinogo.film (cinemar.cc) instead of mounting a broken frame.
    BalancerDomains.failed.set('corevia.ws', Date.now());
    BalancerDomains.failed.set('datavex.ws', Date.now());
    BaseParserService.noteFailedEmbedHost('https://theatre.stravers.live/?kp=1219909');

    const sources = await parser.getVideoSources({
        url: 'https://kinogo.is/306-doktor.html',
        title: 'Доктор Стрэндж 2',
        year: '2022',
        type: 'film',
        mirror: 'https://kinogo.is'
    });
    assert.equal(sources.length, 1);
    assert.ok(sources[0].url.includes('cinemar.cc/embed/53864/'), `expected cinemar.cc from alternate mirror, got ${sources[0].url}`);
    assert.equal(sources[0].mirror, 'https://kinogo.film');

    // 3. demoteMirror moves a failing mirror behind healthy mirrors and clears stale storage.
    parser._saveActiveMirror('https://kinogo.is');
    assert.equal(parser.getMirrors()[0], 'https://kinogo.is');
    parser.demoteMirror('https://kinogo.is');
    assert.notEqual(parser.getMirrors()[0], 'https://kinogo.is');
    assert.equal(parser.getMirrors().at(-1), 'https://kinogo.is');
    assert.equal(storageData.kinogo_active_mirror, undefined);
});
