// The MediaPlayer section of Settings in Chromium. The page runs its own files from the repository;
// Chrome's storage, the native host, the program's HTTP and the Extension Hub client are stood in for.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { loadI18n } = require('./helpers/i18n.cjs');

const root = path.resolve(__dirname, '..');
const origin = 'http://movielist.fixture';
const initialPath = 'C:\\MediaPlayer\\downloads';
const selectedPath = 'D:\\Films and series\\Очень длинная папка для семейной коллекции фильмов и сериалов';
const screenshots = path.join(root, 'artifacts/mediaplayer-download-folder');
// What signs in, asks the network or draws around the page is served empty.
const LEFT_OUT = /^\/(?:libs|hub)\/|\/(?:firestore|Navigation|TelemetryService|MigrationTool|SeasonalThemeService)\.js$/;

const PATCH = 'PATCH /api/settings';
const GRANT = 'grant_download_folder_access';
const NO_RIGHTS = { error: 'invalid_settings', reason: 'download_path_permission_denied', message: 'Fixture service cannot write.' };
const say = (key, language = 'ru') => loadI18n(language).get(`settings.${key}`);

// What the Extension Hub client wrote for a release build talking to hub 2.1.0.
function hubState(overrides = {}) {
    return {
        schema: 1, productId: 'movielist', clientVersion: '2.1.0', runningVersion: '1.8.0', enabled: true, autoUpdate: true,
        hub: { status: 'ok', version: '2.1.0', latestVersion: '2.1.0', updateAvailable: false, requiredVersion: null, feedError: null, update: null },
        connected: true, bindingVerified: true, folderMismatch: false, installedVersion: '1.8.0', diskVersion: '1.8.0',
        latestVersion: '1.8.0', updateAvailable: false, skippedVersion: null, notes: null, publishedAt: null, size: null,
        feedStale: false, feedError: null, checkedAt: 1_800_000_000_000, operation: null,
        components: {
            mediaPlayerSuite: {
                installed: true, layoutValid: true, version: '0.1.9', status: 'installed', brokerAvailable: true, running: true,
                ready: true, port: 8765, needsFullSetup: false, latestVersion: '0.1.9', updateAvailable: false,
                requiredHubVersion: null, catalogError: null, checkedAt: 1_800_000_000_000, autoUpdate: true, waitingFor: [], operation: null
            }
        },
        phase: 'idle', waitingFor: [], lastUpdate: null, releaseWithoutHub: null, error: null, updatedAt: 1_800_000_000_000,
        ...overrides
    };
}

/** Runs in the page before its scripts and leaves `fixture` there. */
function standIns({ legacy, enabled, hold, refuse, theme, language, initialPath, selectedPath, hub, mac }) {
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: mac ? 'macOS' : 'Windows' } });
    localStorage.setItem('movieExtensionTheme', theme.replace('-theme', ''));
    const setup = { enabled, status: enabled ? 'ready' : 'disabled', installPath: 'C:\\Fixture\\MediaPlayer', version: '0.1.9', checks: [] };
    const fixture = window.fixture = {
        kept: { local: { mediaPlayerEnabled: enabled, mediaplayer_setup_v1: setup, mediaplayer_device_token_v1: 'fixture-token' }, sync: { language } },
        /** Everything asked from the native host and the program: `{ name, body }`. */
        calls: [],
        /** Names whose answers wait for `release()`, and by name the answers that are refusals. */
        hold: new Set(hold), held: [], refuse,
        release: () => fixture.held.splice(0).forEach(answer => answer()),
        nextFolder: selectedPath,
        settings: {
            torrentRetentionDays: 7, options: [0, 1, 3, 7, 14, 30], updatedAt: null,
            storage: { supported: true, downloadPath: initialPath, defaultDownloadPath: initialPath }
        },
        indexers: [
            { id: 'first', name: 'First', language: 'ru-RU', type: 'public', enabled: true },
            { id: 'second', name: 'Second', language: 'en-US', type: 'private', enabled: true }
        ]
    };

    // ----- Chrome -----
    const listeners = [];
    const area = name => {
        const kept = fixture.kept[name];
        const list = keys => (typeof keys === 'string' ? [keys] : keys);
        const done = (value, callback) => { callback?.(value); return Promise.resolve(value); };
        const tell = changes => listeners.forEach(listener => listener(structuredClone(changes), name));
        return {
            get: (keys, callback) => done(structuredClone(Object.fromEntries(list(keys).filter(key => key in kept).map(key => [key, kept[key]]))), callback),
            getKeys: async () => Object.keys(kept),
            set(values, callback) {
                Object.assign(kept, structuredClone(values));
                tell(Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }])));
                return done(undefined, callback);
            },
            remove(keys, callback) {
                list(keys).forEach(key => delete kept[key]);
                tell(Object.fromEntries(list(keys).map(key => [key, {}])));
                return done(undefined, callback);
            }
        };
    };
    const answer = (name, body, reply) => {
        fixture.calls.push({ name, body });
        const result = () => fixture.refuse[name] || reply?.(body);
        return fixture.hold.has(name) ? new Promise(resolve => fixture.held.push(() => resolve(result()))) : Promise.resolve(result());
    };
    const native = {
        detect_installation: () => ({ installPath: setup.installPath }),
        verify_installation: () => ({ ready: true, version: '0.1.9', checks: [] }),
        select_download_folder: () => ({ downloadPath: fixture.nextFolder }),
        grant_download_folder_access({ downloadPath }) {
            delete fixture.refuse['PATCH /api/settings'];
            return { downloadPath, granted: true };
        },
        pair: () => ({ accessToken: 'fixture-token' })
    };
    window.chrome = {
        i18n: { getUILanguage: () => language },
        storage: { local: area('local'), sync: area('sync'), onChanged: { addListener: listener => listeners.push(listener), removeListener() {} } },
        runtime: {
            getManifest: () => ({ version: '1.4.0' }),
            getPlatformInfo: async () => (mac ? { os: 'mac', arch: 'arm64' } : { os: 'win', arch: 'x86-64' }),
            getURL: file => new URL(file, `${location.origin}/`).href,
            sendMessage: async () => ({ success: true }),
            sendNativeMessage(_host, { action, ...body }, callback) {
                void answer(action, body, native[action]).then(callback);
            }
        }
    };
    window.Navigation = class {};

    // ----- The program -----
    const settings = () => (legacy ? { ...fixture.settings, storage: undefined } : fixture.settings);
    // With none left switched on the service searches in all of them.
    const list = () => {
        const on = fixture.indexers.filter(({ enabled }) => enabled);
        return { indexers: fixture.indexers, enabledIds: (on.length ? on : fixture.indexers).map(({ id }) => id) };
    };
    const service = {
        'GET /api/capabilities': () => ({ torrents: { movies: { supported: true, status: 'ready' } } }),
        'GET /api/settings': settings,
        'PATCH /api/settings'({ downloadPath, torrentRetentionDays }) {
            if (downloadPath) fixture.settings.storage.downloadPath = downloadPath;
            if (torrentRetentionDays !== undefined) fixture.settings.torrentRetentionDays = torrentRetentionDays;
            return settings();
        },
        'GET /api/jackett/indexers': list,
        'PATCH /api/jackett/indexers'({ enabledIds }) {
            for (const indexer of fixture.indexers) indexer.enabled = enabledIds.includes(indexer.id);
            return list();
        },
        'POST /api/jackett/indexers/first/test': () => ({ status: 'ok' }),
        'DELETE /api/jackett/indexers/first'() {
            fixture.indexers = fixture.indexers.filter(({ id }) => id !== 'first');
            return list();
        }
    };
    window.fetch = (url, { method = 'GET', body, signal } = {}) => new Promise((resolve, reject) => {
        const name = `${method} ${new URL(url).pathname}`;
        if (!service[name]) throw new Error(`Unexpected fixture request: ${name}`);
        signal?.addEventListener('abort', () => reject(signal.reason));
        void answer(name, body && JSON.parse(body), service[name]).then(result => {
            const isRefused = Boolean(result.error);
            resolve({ ok: !isRefused, status: isRefused ? 400 : 200, json: async () => structuredClone(result) });
        });
    });

    // ----- The Extension Hub client as pages see it (hub/hub-client.d.ts) -----
    Object.assign(fixture, { hubState: hub, hubCalls: [], hubAnswers: {}, hubMode: 'success', pendingHub: [], hubWatchers: [] });
    fixture.emitHubState = state => {
        fixture.hubState = state;
        fixture.hubWatchers.forEach(listener => listener(structuredClone(state)));
    };
    window.ExtensionHubClient = {
        HUB_STATE_KEY: 'extensionHub.state',
        readHubState: async () => structuredClone(fixture.hubState),
        watchHubState(listener) {
            fixture.hubWatchers.push(listener);
            return () => { fixture.hubWatchers = fixture.hubWatchers.filter(item => item !== listener); };
        },
        async sendHubCommand(command) {
            fixture.hubCalls.push(structuredClone(command));
            const answer = fixture.hubAnswers[command.command];
            if (typeof answer === 'function') return answer(command);
            if (answer) return structuredClone(answer);
            if (command.command === 'report') return { ok: true, report: '{"fixture":true}' };
            if (command.command === 'setAutoUpdate') fixture.hubState.autoUpdate = command.value;
            if (command.command === 'setComponentAutoUpdate' && fixture.hubState.components[command.componentId]) {
                fixture.hubState.components[command.componentId].autoUpdate = command.value;
            }
            const reply = () => ({ ok: true, state: structuredClone(fixture.hubState) });
            if (fixture.hubMode === 'pending' && command.command !== 'state') return new Promise(resolve => fixture.pendingHub.push(() => resolve(reply())));
            return reply();
        }
    };
}

async function mount(browser, {
    legacy = false, enabled = true, hold = [], refuse = {}, theme = 'dark-theme', width = 1280, language = 'ru', hub = hubState(), activePane = 'mediaplayer', mac = false
} = {}) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(`${origin}/**`, route => {
        const { pathname } = new URL(route.request().url());
        if (LEFT_OUT.test(pathname)) return route.fulfill({ contentType: 'text/javascript', body: '' });
        const file = path.join(root, pathname);
        return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    await page.addInitScript(standIns, { legacy, enabled, hold, refuse, theme, language, initialPath, selectedPath, hub, mac });
    await page.goto(`${origin}/src/pages/settings/settings.html?pane=${activePane}`);
    if (activePane === 'mediaplayer' && enabled && !hold.length) await page.waitForSelector('#jackettIndexerAddBtn:enabled');
    return { page, errors };
}

/** What the page asked for under this name. */
const asked = (page, name) => page.evaluate(name => fixture.calls.filter(call => call.name === name).map(({ body }) => body), name);
const shows = (page, selector, text) => page.waitForFunction(
    ([selector, text]) => document.querySelector(selector).textContent.includes(text), [selector, text]
);
const status = '#mediaPlayerStorageStatus';
const hasFocus = locator => locator.evaluate(node => node === document.activeElement);

function parts(page) {
    return {
        folder: page.locator('#mediaPlayerDownloadPath'),
        choose: page.locator('#mediaPlayerDownloadChooseBtn'),
        refused: page.locator('#mediaPlayerRefusedFolder'),
        allow: page.locator('#mediaPlayerDownloadGrantBtn'),
        giveUp: page.locator('#mediaPlayerDownloadCancelBtn'),
        days: page.locator('#torrentRetentionDays'),
        pressToggle: () => page.locator('#mediaPlayerEnabledToggle').locator('..').click()
    };
}

/** A folder and the days apply at once, a closed window changes nothing, a refusal leaves what was. */
async function folderAndDays(browser, theme, width) {
    const { page, errors } = await mount(browser, { theme, width });
    const { folder, choose, refused, giveUp, days } = parts(page);
    assert.equal(await page.evaluate(theme => document.documentElement.classList.contains(theme), theme), true);
    assert.equal(await folder.inputValue(), initialPath);
    assert.equal(await days.inputValue(), '7');
    assert.deepEqual(await asked(page, PATCH), []);

    await choose.click();
    await shows(page, status, say('mediaplayer_storage.saved'));
    assert.equal(await folder.inputValue(), selectedPath);
    assert.deepEqual(await asked(page, PATCH), [{ downloadPath: selectedPath }], 'the chosen folder is taken at once');
    await days.selectOption('14');
    await page.waitForFunction(() => fixture.settings.torrentRetentionDays === 14);

    await page.evaluate(() => { fixture.refuse.select_download_folder = { error: 'folder_selection_cancelled' }; });
    await choose.click();
    await page.waitForFunction(selector => document.querySelector(selector).textContent === '', status);
    assert.equal(await folder.inputValue(), selectedPath, 'a closed window changes nothing');
    assert.equal(await page.locator(status).getAttribute('data-state'), '', 'and is no failure');

    await page.evaluate(([patch, refusal]) => {
        delete fixture.refuse.select_download_folder;
        fixture.nextFolder = 'E:\\Closed';
        fixture.refuse[patch] = refusal;
    }, [PATCH, NO_RIGHTS]);
    await choose.click();
    await shows(page, status, say('mediaplayer_storage.errors.download_path_permission_denied'));
    assert.equal(await page.locator(status).getAttribute('data-state'), 'error');
    assert.equal(await folder.inputValue(), selectedPath, 'the former folder stays in use');
    assert.equal(await page.locator('#mediaPlayerRefusedPath').textContent(), 'E:\\Closed');
    assert.equal(await days.inputValue(), '14');
    assert.deepEqual(await asked(page, GRANT), [], 'a refusal never grants access by itself');
    await page.screenshot({ path: path.join(screenshots, `${theme}-${width}-refused.png`), fullPage: true, animations: 'disabled' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal overflow');

    await giveUp.click();
    assert.equal(await refused.isHidden(), true);
    assert.equal(await page.locator(status).textContent(), '');
    assert.equal(await hasFocus(choose), true, 'the focus does not fall out of the page');
    assert.deepEqual(await asked(page, PATCH), [{ downloadPath: selectedPath }, { torrentRetentionDays: 14 }, { downloadPath: 'E:\\Closed' }]);

    // The page keeps its last values for the next first picture when it is left.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    const kept = await page.evaluate(() => JSON.stringify([fixture.kept, { ...localStorage }]));
    for (const place of [initialPath, selectedPath]) {
        assert.equal(kept.includes(JSON.stringify(place).slice(1, -1)), false, 'folders never enter browser storage');
    }
    assert.deepEqual(errors, []);
    await page.close();
}

async function folderRights(browser) {
    const refuse = (page, refusals) => page.evaluate(refusals => Object.assign(fixture.refuse, refusals), refusals);
    {
        const { page, errors } = await mount(browser);
        const { folder, choose, refused, allow } = parts(page);
        await refuse(page, { [PATCH]: NO_RIGHTS });
        await choose.click();
        await allow.click();
        await shows(page, status, say('mediaplayer_storage.saved'));
        assert.equal(await folder.inputValue(), selectedPath);
        assert.deepEqual(await asked(page, GRANT), [{ downloadPath: selectedPath }]);
        assert.deepEqual(await asked(page, PATCH), [{ downloadPath: selectedPath }, { downloadPath: selectedPath }], 'allowed, the folder is tried again');
        assert.equal(await refused.isHidden(), true);
        await page.waitForFunction(() => document.activeElement.id === 'mediaPlayerDownloadChooseBtn');
        assert.deepEqual(errors, []);
        await page.close();
    }
    {
        const { page, errors } = await mount(browser);
        const { folder, choose, refused, allow } = parts(page);
        await refuse(page, { [PATCH]: NO_RIGHTS, [GRANT]: { error: 'download_folder_not_owned' } });
        await choose.click();
        await allow.click();
        await shows(page, status, say('mediaplayer_storage.errors.download_folder_not_owned'));
        assert.equal(await folder.inputValue(), initialPath);
        assert.equal(await refused.isVisible(), true, 'another try stays possible');
        assert.equal((await asked(page, PATCH)).length, 1, 'without the rights the folder is not tried again');

        await refuse(page, { [PATCH]: { ...NO_RIGHTS, reason: 'download_path_future_reason', message: 'The words of the service itself.' } });
        await choose.click();
        await shows(page, status, loadI18n('ru').get('media_service.invalid_settings'));
        assert.equal(await refused.isHidden(), true, 'only missing rights can be granted');
        assert.deepEqual(errors, []);
        await page.close();
    }
}

/** The newest choice of days wins; a refused one gives the former days back. */
async function days(browser) {
    const { page, errors } = await mount(browser);
    const { days: select } = parts(page);
    await page.evaluate(patch => fixture.hold.add(patch), PATCH);
    await select.selectOption('14');
    await select.selectOption('30');
    await page.evaluate(() => fixture.release());
    await page.waitForFunction(() => fixture.settings.torrentRetentionDays === 30);
    assert.equal(await select.inputValue(), '30');
    await page.evaluate(patch => {
        fixture.hold.clear();
        fixture.refuse[patch] = { error: 'internal_error' };
    }, PATCH);
    await select.selectOption('1');
    await page.waitForFunction(() => document.querySelector('#mediaplayerRetentionStatus').dataset.state === 'error');
    assert.equal(await select.inputValue(), '30');
    assert.deepEqual(errors, []);
    await page.close();
}

/** A service that cannot move its folder yet still keeps the days. */
async function olderService(browser) {
    const { page, errors } = await mount(browser, { legacy: true, language: 'en' });
    const { choose, days: select } = parts(page);
    assert.equal(await choose.isDisabled(), true);
    assert.equal(await page.locator(status).textContent(), say('mediaplayer_storage.update_required', 'en'));
    await select.selectOption('30');
    await page.waitForFunction(() => fixture.settings.torrentRetentionDays === 30);
    assert.deepEqual(await asked(page, PATCH), [{ torrentRetentionDays: 30 }]);
    assert.deepEqual(errors, []);
    await page.close();
}

async function switchedOff(browser) {
    const { page, errors } = await mount(browser, { enabled: false });
    const { choose, days: select, pressToggle } = parts(page);
    for (const part of [choose, select]) assert.equal(await part.isHidden(), true);
    assert.deepEqual(await page.evaluate(() => fixture.calls), [], 'switched off, the section asks nothing');
    await pressToggle();
    await page.waitForSelector('#jackettIndexersList [data-key]');
    assert.equal(await select.inputValue(), '7');
    assert.equal(await page.evaluate(() => fixture.kept.local.mediaPlayerEnabled), true);
    assert.deepEqual(errors, []);
    await page.close();
}

/** Switched off in the middle of work, late answers are not wanted. */
async function lateAnswers(browser) {
    for (const [late, start] of [
        ['GET /api/settings', null],
        ['select_download_folder', async page => {
            const { choose } = parts(page);
            await choose.click();
            await choose.click();
        }],
        [PATCH, page => parts(page).choose.click()]
    ]) {
        const { page, errors } = await mount(browser, { hold: start ? [] : [late] });
        if (start) await page.evaluate(late => fixture.hold.add(late), late);
        await start?.(page);
        await page.waitForFunction(() => fixture.held.length > 0);
        assert.equal((await asked(page, late)).length, 1, 'a button at work takes no second press');
        const { folder, choose, pressToggle } = parts(page);
        await pressToggle();
        await page.evaluate(async () => {
            fixture.release();
            await new Promise(resolve => setTimeout(resolve, 50));
        });
        assert.equal(await choose.isHidden(), true);
        assert.equal(await folder.inputValue(), '', `${late}: a late answer cannot revive the section`);
        assert.equal((await asked(page, PATCH)).length, late === PATCH ? 1 : 0);
        assert.deepEqual(errors, []);
        await page.close();
    }
}

async function indexers(browser) {
    const { page, errors } = await mount(browser);
    const row = id => page.locator(`#jackettIndexersList [data-key="${id}"]`);
    const press = id => row(id).locator('.toggle-switch').click();
    const isOn = id => row(id).locator('[data-indexer-switch]').isChecked();
    const SWITCH = 'PATCH /api/jackett/indexers';

    await press('second');
    await page.waitForFunction(() => !fixture.indexers[1].enabled);
    await press('first');
    assert.equal(await isOn('first'), true, 'the last indexer of the search stays on');
    await shows(page, '#jackettIndexersList [data-key="first"]', say('mediaplayer.indexers.keep_one'));
    assert.deepEqual(await asked(page, SWITCH), [{ enabledIds: ['first'] }]);

    await page.evaluate(name => { fixture.refuse[name] = { error: 'internal_error' }; }, SWITCH);
    await press('second');
    await page.waitForSelector('#jackettIndexersList [data-key="second"] [data-state="error"]');
    assert.equal(await isOn('second'), false, 'a refused switch goes back');

    await row('first').locator('[data-indexer-action="test"]').click();
    await shows(page, '#jackettIndexersList [data-key="first"]', say('mediaplayer.indexers.works'));

    const remove = row('first').locator('[data-indexer-action="delete"]');
    const question = page.getByRole('alertdialog');
    await remove.click();
    assert.match(await question.textContent(), /First/);
    await question.locator('[data-confirm-dialog="cancel"]').click();
    assert.equal(await row('first').count(), 1);
    await remove.click();
    await question.locator('[data-confirm-dialog="confirm"]').click();
    await row('first').waitFor({ state: 'detached' });
    assert.equal((await asked(page, 'DELETE /api/jackett/indexers/first')).length, 1);
    assert.equal(await isOn('second'), true, 'the list is what the service answered');
    await page.waitForFunction(() => document.activeElement.id === 'jackettIndexerAddBtn');

    // The service cannot list an empty Jackett, so the last one stays, without a question.
    await question.waitFor({ state: 'hidden' });
    await row('second').locator('[data-indexer-action="delete"]').click();
    await shows(page, '#jackettIndexersList [data-key="second"]', say('mediaplayer.indexers.delete_last'));
    assert.equal(await question.isHidden(), true);
    assert.deepEqual(errors, []);
    await page.close();

    // How the service answers when Jackett has none: the first one can still be added.
    const empty = await mount(browser, { refuse: { 'GET /api/jackett/indexers': { error: 'indexers_unavailable' } } });
    assert.equal(await empty.page.locator('#jackettIndexersStatus').textContent(), say('mediaplayer.indexers.none'));
    assert.deepEqual(empty.errors, []);
    await empty.page.close();
}

async function main() {
    const browser = await chromium.launch({ headless: true });
    fs.mkdirSync(screenshots, { recursive: true });
    try {
        for (const theme of ['dark-theme', 'light-theme']) {
            for (const width of [1280, 375]) await folderAndDays(browser, theme, width);
        }
        for (const scenario of [folderRights, days, olderService, switchedOff, lateAnswers, indexers]) await scenario(browser);
        console.log('PASS MediaPlayer section of Settings in Chromium: folder, days and indexers apply at once, refusals, rights, old service, switched off, late answers; dark/light × 1280/375');
    } finally { await browser.close(); }
}

module.exports = { mount, hubState };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
