// HubUpdates.js: what MovieList gives the Extension Hub client in the service
// worker, and how background.js starts it. The client itself is tested in
// F1x-hub/ExtensionHub; here it is a fake that records what it was given.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const HubUpdates = require('../src/shared/services/HubUpdates.js');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const EXTENSION = 'chrome-extension://movielist/';
const settle = () => new Promise(resolve => setImmediate(resolve));

function fakeChrome({ stored = {}, tabs = [], answers = {}, radio = null } = {}) {
    const data = structuredClone(stored);
    const calls = { removed: [], removedTabs: [], cleared: [], sent: [] };
    const listeners = [];
    const chrome = {
        runtime: {
            lastError: null,
            getURL: suffix => EXTENSION + suffix,
            sendMessage(message, done) {
                calls.sent.push(message);
                done(radio);
            }
        },
        offscreen: { hasDocument: async () => radio !== null },
        tabs: {
            query: async () => tabs,
            sendMessage(id, message, done) {
                calls.sent.push({ id, ...message });
                const answer = answers[id];
                if (answer === 'never') return;
                if (answer === 'error') {
                    chrome.runtime.lastError = { message: 'Receiving end does not exist.' };
                    done(undefined);
                    chrome.runtime.lastError = null;
                    return;
                }
                done(answer);
            },
            remove: async id => { calls.removedTabs.push(id); }
        },
        alarms: { clear: async name => { calls.cleared.push(name); return true; } },
        storage: {
            local: {
                getKeys: async () => Object.keys(data),
                async get(keys) {
                    assert.ok(keys?.length, 'the worker never reads the whole storage: every page waits behind that');
                    return Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, data[key]]));
                },
                async set(values) {
                    Object.assign(data, values);
                    const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
                    listeners.forEach(listener => listener(changes, 'local'));
                },
                async remove(keys) {
                    for (const key of [].concat(keys)) { delete data[key]; calls.removed.push(key); }
                }
            },
            onChanged: { addListener: listener => listeners.push(listener) }
        }
    };
    return { chrome, data, calls };
}

function fakeHub() {
    const hub = { options: null, attached: 0, runs: [], HUB_STATE_KEY: 'extensionHub.state' };
    hub.createHubClient = options => {
        hub.options = options;
        return {
            attach() { hub.attached += 1; },
            async run(command) { hub.runs.push(command); return { ok: true }; }
        };
    };
    return hub;
}

async function testStart() {
    const errors = [];
    const original = console.error;
    console.error = message => errors.push(String(message));
    try {
        assert.equal(HubUpdates.start({ hub: undefined, chrome: fakeChrome().chrome, channel: 'release' }), null);
    } finally {
        console.error = original;
    }
    assert.match(errors[0], /client is missing/);

    for (const [channel, enabled] of [['release', true], [null, false], ['test', false], [undefined, false]]) {
        const hub = fakeHub();
        const client = HubUpdates.start({ hub, chrome: fakeChrome().chrome, channel });
        assert.ok(client);
        assert.equal(hub.attached, 1, 'the client attaches while the worker script runs');
        assert.equal(hub.options.enabled, enabled, `channel ${channel}: only a release build updates itself`);
        assert.equal(hub.options.productId, 'movielist');
        assert.equal(hub.options.hostName, 'com.movielist.updater');
        assert.equal(hub.options.releasesRepository, 'F1x-hub/Screening');
        assert.equal(typeof hub.options.beforeUpdate, 'function');
        assert.equal(hub.options.componentBusyReasons, hub.options.busyReasons, 'the media player waits for the same playback');
    }
}

async function testMigration() {
    const legacy = {
        extension_update_settings_v1: { autoUpdateEnabled: false, componentAutoUpdateEnabled: { updater: true, mediaPlayerSuite: false } },
        extension_update_state_v2: { status: 'idle' },
        update_diagnostic_1: { at: 1 },
        update_diagnostic_2: { at: 2 },
        language: 'ru'
    };
    const { chrome, data, calls } = fakeChrome({ stored: legacy });
    const hub = fakeHub();
    HubUpdates.start({ hub, chrome, channel: 'release' });
    assert.deepEqual(await hub.options.busyReasons(), [HubUpdates.REASONS.starting], 'nothing updates before the old settings are read');
    for (let i = 0; i < 5; i += 1) await settle();
    assert.deepEqual(hub.runs, [
        { command: 'setAutoUpdate', value: false },
        { command: 'setComponentAutoUpdate', componentId: 'mediaPlayerSuite', value: false }
    ], 'choices the user made in 1.7.0 carry over');
    assert.deepEqual(Object.keys(data), ['language'], 'the old updater leaves nothing behind');
    assert.deepEqual(calls.cleared.sort(), ['checkUpdateOperation', 'checkUpdates', 'checkUpdatesSafeRetry']);
    assert.deepEqual(await hub.options.busyReasons(), [], 'after the migration only playback holds an update');

    const fresh = fakeChrome({ stored: { extension_update_settings_v1: { autoUpdateEnabled: true, componentAutoUpdateEnabled: { mediaPlayerSuite: true } } } });
    const second = fakeHub();
    assert.equal(await HubUpdates.migrateLegacyUpdater(fresh.chrome, second.createHubClient({})), 1);
    assert.deepEqual(second.runs, [], 'settings left on stay with the client defaults');
    const clean = fakeChrome();
    assert.equal(await HubUpdates.migrateLegacyUpdater(clean.chrome, fakeHub().createHubClient({})), 0);
}

async function testPlayback() {
    const tabs = [
        { id: 1, url: `${EXTENSION}src/pages/movie-details/movie-details.html` },
        { id: 2, url: `${EXTENSION}src/pages/search/search.html` },
        { id: 3, url: 'https://example.com/' },
        { id: 4, url: `${EXTENSION}src/pages/home/home.html`, discarded: true },
        { id: 5, url: `${EXTENSION}src/pages/home/home.html` }
    ];
    {
        const { chrome, calls } = fakeChrome({ tabs, answers: { 1: { isPlaying: true }, 2: { isPlaying: false }, 5: 'error' }, radio: { isPlaying: true } });
        const reasons = await HubUpdates.playbackReasons(chrome);
        assert.deepEqual(reasons.map(reason => reason.id), ['radio', 'playback']);
        const asked = calls.sent.filter(message => message.type === 'UPDATE_QUERY_PLAYBACK').map(message => message.id);
        assert.deepEqual(asked, [1, 2, 5], 'only live extension pages are asked; other sites are never touched');
    }
    {
        const { chrome } = fakeChrome({ tabs, answers: { 1: { isPlaying: false }, 2: 'never', 5: 'error' } });
        const started = Date.now();
        const reasons = await HubUpdates.playbackReasons(chrome);
        assert.deepEqual(reasons.map(reason => reason.id), ['page-silent'], 'a page that cannot say it is free holds the update');
        assert.ok(Date.now() - started < 4000, 'a silent page costs one probe timeout');
    }
    {
        const { chrome } = fakeChrome({ tabs: [], radio: null });
        assert.deepEqual(await HubUpdates.playbackReasons(chrome), []);
    }
}

async function testPagesAndPort() {
    const tabs = [
        { id: 1, url: `${EXTENSION}src/pages/home/home.html` },
        { id: 2, url: 'https://example.com/' },
        { id: 3, url: `${EXTENSION}src/pages/settings/settings.html` }
    ];
    const { chrome, calls } = fakeChrome({ tabs });
    let waited = 0;
    assert.equal(await HubUpdates.closeExtensionPages(chrome, async ms => { waited = ms; }), 2);
    assert.deepEqual(calls.removedTabs, [1, 3], 'the hub moves the folder only after extension pages close');
    assert.equal(waited, 250);
    const none = fakeChrome({ tabs: [{ id: 9, url: 'https://example.com/' }] });
    let waitedForNothing = false;
    assert.equal(await HubUpdates.closeExtensionPages(none.chrome, async () => { waitedForNothing = true; }), 0);
    assert.equal(waitedForNothing, false);

    const port = fakeChrome({ stored: { mediaPlayerServicePort: 8765 } });
    const component = value => ({ components: { mediaPlayerSuite: { port: value } } });
    assert.equal(await HubUpdates.syncPlayerPort(port.chrome, component(8765)), false, 'the same port is not rewritten');
    assert.equal(await HubUpdates.syncPlayerPort(port.chrome, component(9001)), true);
    assert.equal(port.data.mediaPlayerServicePort, 9001);
    for (const bad of [null, 0, 70000, '9001', 1.5]) assert.equal(await HubUpdates.syncPlayerPort(port.chrome, component(bad)), false);
    assert.equal(await HubUpdates.syncPlayerPort(port.chrome, null), false);

    // The worker follows the port the client writes.
    const live = fakeChrome();
    HubUpdates.start({ hub: fakeHub(), chrome: live.chrome, channel: null });
    await live.chrome.storage.local.set({ 'extensionHub.state': component(8800) });
    for (let i = 0; i < 5; i += 1) await settle();
    assert.equal(live.data.mediaPlayerServicePort, 8800);
}

function testWiring() {
    const background = read('src/background/background.js');
    const order = ["importScripts('../../hub/hub-client.js')", "importScripts('../shared/config/hubChannel.js')",
        "importScripts('../shared/services/HubUpdates.js')", 'HubUpdates.start()'].map(part => background.indexOf(part));
    assert.ok(order.every(index => index >= 0), 'the worker loads the client, the channel and HubUpdates');
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'in this order');
    assert.ok(order[3] < background.indexOf("importScripts('../shared/utils/IconUtils.js')"), 'updates start before anything else can fail');
    for (const gone of ['UpdateService', 'checkUpdatesSafeRetry', 'GET_UPDATE_STATE', 'extension_update_state_v2'])
        assert.ok(!background.includes(gone), `background.js no longer mentions ${gone}`);
    assert.ok(!fs.existsSync(path.join(root, 'src/shared/services/UpdateService.js')));
    assert.equal(read('src/shared/config/hubChannel.js').match(/^globalThis\.MOVIELIST_HUB_CHANNEL\s*=\s*([^;]+);/m)[1].trim(), 'null',
        'the committed channel is null; only the release workflow writes release');

    const manifest = JSON.parse(read('manifest.json'));
    assert.ok(manifest.permissions.includes('nativeMessaging') && manifest.permissions.includes('alarms'));
    const pkg = JSON.parse(read('package.json'));
    assert.match(pkg.scripts['copy-hub'], /hub\/hub-client\.js/);
    assert.match(pkg.scripts['copy-files'], /npm run copy-hub/);
    for (const page of ['src/pages/settings/settings.html', 'src/popup/popup.html']) {
        const html = read(page);
        assert.match(html, /<script src="(\.\.\/)+hub\/hub-client\.js"><\/script>/, `${page} loads the client`);
        assert.ok(!html.includes('UpdateService'), `${page} no longer loads UpdateService`);
        const src = html.match(/<script src="((?:\.\.\/)+hub\/hub-client\.js)"/)[1];
        assert.ok(fs.existsSync(path.resolve(root, path.dirname(page), src)), `${page} points at hub/hub-client.js`);
    }
}

(async () => {
    await testStart();
    await testMigration();
    await testPlayback();
    await testPagesAndPort();
    testWiring();
    console.log('hubUpdates.test.cjs passed: client options per channel, legacy settings carried over and removed, playback and silent pages, page closing, media player port, worker and page wiring');
})().catch(error => { console.error(error); process.exitCode = 1; });
