// The Updates pane of the settings page in Chromium. The page talks to the
// Extension Hub client through window.ExtensionHubClient; the fixture stands in
// for it (tests/mediaPlayerDownloadFolderBrowser.test.cjs, mount). The last
// check loads the real client and HubUpdates.js in an unpacked extension.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');
const { mount, hubState } = require('./mediaPlayerDownloadFolderBrowser.test.cjs');
const { launchExtensionContext } = require('./helpers/extensionContext.cjs');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'artifacts/component-updates-settings');
const HUB_SETUP = /ExtensionHubSetup\.exe$/;
const card = (page, id) => page.locator(`.component-update-card[data-component-id="${id}"]`);
// Commands the page sent, without the 'state' it sends to wake the worker.
const actions = page => page.evaluate(() => fixture.hubCalls.filter(call => call.command !== 'state'));
const idle = page => page.waitForFunction(() => !document.querySelector('#componentUpdatesCheckBtn').disabled);
// The journal button is off exactly while the pane runs a command.
const installIdle = page => page.waitForFunction(() => !document.querySelector('#extensionUpdateLogsBtn').disabled);

// Hub 2.0.1 with 2.1.0 out, the media player 0.1.8 with 0.1.9 out, MovieList current.
function withUpdates(overrides = {}) {
    const state = hubState(overrides);
    Object.assign(state.hub, { version: '2.0.1', latestVersion: '2.1.0', updateAvailable: true });
    Object.assign(state.components.mediaPlayerSuite, { version: '0.1.8', latestVersion: '0.1.9', updateAvailable: true });
    return state;
}

async function emit(page, change) {
    await page.evaluate(source => {
        const next = structuredClone(fixture.hubState);
        new Function('state', source)(next);
        next.updatedAt += 1;
        fixture.emitHubState(next);
    }, change);
}

async function verifyMatrix(browser) {
    for (const theme of ['dark-theme', 'light-theme']) {
        for (const width of [1280, 375]) {
            const { page, errors } = await mount(browser, { hub: withUpdates(), activePane: 'updates', theme, width });
            const hub = card(page, 'updater');
            const player = card(page, 'mediaPlayerSuite');
            await page.waitForFunction(() => document.querySelector('[data-component-id="updater"] [data-component-version]').textContent === '2.0.1');
            assert.equal(await player.locator('[data-component-version]').textContent(), '0.1.8');
            assert.equal(await page.locator('#extensionUpdateStatus').textContent(), 'Установлена последняя версия.');
            assert.equal(await hub.locator('[data-component-status]').textContent(), 'Доступна версия 2.1.0.');
            assert.equal(await player.locator('[data-component-status]').textContent(), 'Доступна версия 0.1.9.');
            assert.equal(await player.locator('[data-component-auto]').isChecked(), true);
            assert.equal(await page.locator('#extensionAutoUpdateToggle').isChecked(), true, 'the toggle shows the client setting');
            assert.equal(await page.locator('#extensionUpdateSetupBtn').isHidden(), true, 'a working hub hides the download');
            assert.equal(await hub.locator('[data-component-setup]').isHidden(), true);
            assert.deepEqual(await actions(page), [], 'rendering never checks or installs');
            assert.ok((await page.evaluate(() => fixture.hubCalls)).some(call => call.command === 'state'), 'the page wakes the worker');

            await page.locator('#componentUpdatesCheckBtn').click();
            await idle(page);
            await hub.locator('[data-component-apply]').click();
            await idle(page);
            await player.locator('[data-component-apply]').click();
            await idle(page);
            await player.locator('[data-component-auto]').uncheck();
            await idle(page);
            assert.deepEqual(await actions(page), [
                { command: 'check' },
                { command: 'updateHub' },
                { command: 'updateComponent', componentId: 'mediaPlayerSuite' },
                { command: 'setComponentAutoUpdate', componentId: 'mediaPlayerSuite', value: false }
            ]);
            assert.equal(await player.locator('[data-component-auto]').isChecked(), false);

            await page.screenshot({ path: path.join(output, `${theme}-${width}.png`), fullPage: true, animations: 'disabled' });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal overflow');
            assert.equal(await page.locator('.settings-actions-footer').evaluate(footer => [...footer.children].every(button => button.scrollWidth <= button.clientWidth)), true, 'footer labels remain readable');
            assert.equal(await page.locator('.updates-action-buttons').evaluate(row => [...row.querySelectorAll('button:not([hidden])')].every(button => button.scrollWidth <= button.clientWidth)), true, 'update action labels remain readable');

            await emit(page, "state.components.mediaPlayerSuite.waitingFor = [{ id: 'playback', label: 'A video is playing' }];");
            assert.equal(await player.locator('[data-component-status]').textContent(), 'Версия 0.1.9 ждёт, пока закончится: идёт видео.');
            await emit(page, `state.components.mediaPlayerSuite.waitingFor = [];
                state.components.mediaPlayerSuite.operation = { status: 'downloading', version: '0.1.9', install: false, downloadedBytes: 5 * 1048576, totalBytes: 10 * 1048576 };`);
            assert.equal(await player.locator('[data-component-status]').textContent(), 'Скачиваем: 5 / 10 МБ (50%)');
            assert.equal(await player.locator('[data-component-apply]').isDisabled(), true);
            assert.equal(await player.getAttribute('aria-busy'), 'true');
            await emit(page, `Object.assign(state.components.mediaPlayerSuite, { version: '0.1.9', updateAvailable: false,
                operation: { status: 'succeeded', version: '0.1.9', install: false } });`);
            assert.equal(await player.locator('[data-component-version]').textContent(), '0.1.9');
            assert.equal(await player.locator('[data-component-status]').textContent(), 'Установлена текущая версия.');
            assert.equal(await player.locator('[data-component-apply]').isDisabled(), true);
            assert.equal(await page.locator('#componentUpdatesCheckBtn').isEnabled(), true);
            await emit(page, "state.hub.update = { status: 'downloading', version: '2.1.0' };");
            assert.equal(await hub.locator('[data-component-status]').textContent(), 'Обновляется до 2.1.0…');
            assert.equal(await hub.locator('[data-component-apply]').isDisabled(), true);
            assert.deepEqual(errors, []);
            await page.close();
        }
    }
}

async function verifyHubMissing(browser) {
    const missing = hubState({ components: {}, releaseWithoutHub: { version: '1.9.0', checkedAt: 1 } });
    missing.hub = { status: 'missing', version: null, latestVersion: null, updateAvailable: false, requiredVersion: null, feedError: null, update: null };
    const { page, errors } = await mount(browser, { hub: missing, activePane: 'updates', language: 'en' });
    await page.evaluate(() => {
        fixture.opened = [];
        chrome.tabs = { create: ({ url }) => fixture.opened.push(url) };
    });
    const hub = card(page, 'updater');
    await page.locator('#extensionUpdateSetupBtn').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#extensionUpdateSetupBtn').textContent(), 'Download Extension Hub');
    assert.match(await page.locator('#extensionUpdateStatus').textContent(), /Extension Hub is not installed/);
    assert.match(await page.locator('#extensionUpdateInstallStatus').textContent(), /1\.9\.0/, 'names the release that waits for the hub');
    assert.equal(await page.locator('#extensionUpdateInstallBtn').isDisabled(), true);
    assert.equal(await hub.locator('[data-component-version]').textContent(), 'Not installed');
    assert.match(await hub.locator('[data-component-setup]').getAttribute('href'), HUB_SETUP);
    assert.equal(await hub.locator('[data-component-apply]').isDisabled(), true);
    assert.equal(await card(page, 'mediaPlayerSuite').locator('[data-component-apply]').isDisabled(), true);
    assert.match(await card(page, 'mediaPlayerSuite').locator('[data-component-status]').textContent(), /Extension Hub/);
    await page.locator('#extensionUpdateSetupBtn').click();
    assert.equal((await page.evaluate(() => fixture.opened)).length, 1);
    assert.match((await page.evaluate(() => fixture.opened))[0], HUB_SETUP);
    assert.deepEqual(await actions(page), []);
    assert.deepEqual(errors, []);
    await page.close();
}

async function verifyPlayerStates(browser) {
    {
        const absent = hubState();
        Object.assign(absent.components.mediaPlayerSuite, { installed: false, status: 'absent', version: null, running: false, ready: false, port: null });
        const { page, errors } = await mount(browser, { hub: absent, activePane: 'updates' });
        const player = card(page, 'mediaPlayerSuite');
        await player.locator('[data-component-install]').waitFor({ state: 'visible' });
        assert.equal(await player.locator('[data-component-version]').textContent(), 'Не установлен');
        assert.equal(await player.locator('[data-component-install]').textContent(), 'Установить');
        assert.equal(await player.locator('[data-component-apply]').isHidden(), true);
        assert.match(await player.locator('[data-component-note]').textContent(), /не обязателен/);
        assert.deepEqual(await actions(page), [], 'an absent player is never installed by itself');
        await player.locator('[data-component-install]').click();
        await idle(page);
        assert.deepEqual(await actions(page), [{ command: 'updateComponent', install: true, componentId: 'mediaPlayerSuite' }]);
        assert.deepEqual(errors, []);
        await page.close();
    }
    {
        const repair = hubState();
        Object.assign(repair.components.mediaPlayerSuite, { needsFullSetup: true, updateAvailable: true, latestVersion: '0.2.0' });
        const { page, errors } = await mount(browser, { hub: repair, activePane: 'updates' });
        const player = card(page, 'mediaPlayerSuite');
        await player.locator('[data-component-install]').waitFor({ state: 'visible' });
        assert.equal(await player.locator('[data-component-install]').textContent(), 'Восстановить установку');
        assert.match(await player.locator('[data-component-note]').textContent(), /фильмы, настройки и привязка сохранятся/);
        assert.equal(await player.locator('[data-component-apply]').isHidden(), true, 'a quiet update cannot repair the layout');
        assert.deepEqual(errors, []);
        await page.close();
    }
    {
        const failed = hubState();
        failed.components.mediaPlayerSuite.operation = { status: 'failed', errorCode: 'SIGNATURE_INVALID', version: '0.1.9', install: false };
        const { page, errors } = await mount(browser, { hub: failed, activePane: 'updates' });
        const player = card(page, 'mediaPlayerSuite');
        await player.locator('[data-component-dismiss]').waitFor({ state: 'visible' });
        assert.equal(await player.locator('[data-component-status]').textContent(), 'Не удалось обновить до 0.1.9 (SIGNATURE_INVALID).');
        await page.evaluate(() => { fixture.hubAnswers.dismissComponent = { ok: false, code: 'HUB_FAILING' }; });
        await player.locator('[data-component-dismiss]').click();
        await idle(page);
        assert.deepEqual(await actions(page), [{ command: 'dismissComponent', componentId: 'mediaPlayerSuite' }]);
        assert.match(await page.locator('#componentUpdatesStatus').textContent(), /^Не получилось: Extension Hub не отвечает/);
        assert.deepEqual(errors, []);
        await page.close();
    }
}

async function verifyExtensionInstall(browser) {
    const available = () => {
        const state = hubState({ latestVersion: '1.9.0', updateAvailable: true });
        state.updatedAt += 10;
        return state;
    };
    const busyThenStarted = reasons => `command => command.force
        ? { ok: true, state: { ...structuredClone(fixture.hubState), phase: 'updating', operation: { version: '1.9.0' }, updatedAt: fixture.hubState.updatedAt + 20 } }
        : { ok: false, code: 'BUSY', reasons: ${JSON.stringify(reasons)}, state: structuredClone(fixture.hubState) }`;
    for (const [confirmed, reasons, expected, forced] of [
        [true, [{ id: 'playback', label: 'video' }], 'Установка версии 1.9.0 запущена.', true],
        [false, [{ id: 'radio', label: 'radio' }], 'Обновление отложено. Воспроизведение может продолжаться.', false],
        [true, [{ id: 'starting', label: 'starting' }], 'Обновление ждёт, пока закончится: расширение запускается.', false]
    ]) {
        const { page, errors } = await mount(browser, { hub: hubState(), activePane: 'updates' });
        await page.evaluate(({ confirmed, next, update }) => {
            fixture.confirmations = [];
            window.ConfirmDialog = { confirm: async options => { fixture.confirmations.push(options.message); return confirmed; } };
            fixture.hubAnswers.check = () => ({ ok: true, state: next });
            fixture.hubAnswers.update = new Function('return ' + update)();
            fixture.hubState = next;
        }, { confirmed, next: available(), update: busyThenStarted(reasons) });
        await page.locator('#extensionUpdateInstallBtn').click();
        await installIdle(page);
        await page.waitForFunction(text => document.querySelector('#extensionUpdateInstallStatus').textContent === text, expected);
        const calls = await actions(page);
        assert.deepEqual(calls.map(call => call.command), forced ? ['check', 'update', 'update'] : ['check', 'update']);
        if (forced) assert.deepEqual(calls[2], { command: 'update', force: true });
        const asked = await page.evaluate(() => fixture.confirmations);
        assert.equal(asked.length, reasons[0].id === 'starting' ? 0 : 1, 'only playback can be waved through');
        if (asked.length) assert.match(asked[0], /1\.9\.0/);
        assert.deepEqual(errors, []);
        await page.close();
    }
    {
        const pending = hubState({ phase: 'reload_pending', diskVersion: '1.9.0', latestVersion: '1.9.0' });
        const { page, errors } = await mount(browser, { hub: pending, activePane: 'updates' });
        await page.waitForFunction(() => document.querySelector('#extensionUpdateInstallBtn').textContent === 'Перезапустить расширение');
        assert.equal(await page.locator('#extensionUpdateStatus').textContent(), 'Версия 1.9.0 установлена. Расширение перезапустится, когда ничего не воспроизводится.');
        await page.locator('#extensionUpdateInstallBtn').click();
        await installIdle(page);
        assert.deepEqual((await actions(page)).map(call => call.command), ['check', 'reload']);
        assert.deepEqual(errors, []);
        await page.close();
    }
    {
        const { page, errors } = await mount(browser, { hub: hubState(), activePane: 'updates' });
        await page.evaluate(() => {
            fixture.downloads = [];
            HTMLAnchorElement.prototype.click = function () { fixture.downloads.push(this.download); };
        });
        await page.locator('#extensionUpdateLogsBtn').click();
        await page.waitForFunction(() => fixture.downloads.length === 1);
        assert.match((await page.evaluate(() => fixture.downloads))[0], /^MovieList-update-log-\d+\.json$/);
        assert.deepEqual(await actions(page), [{ command: 'report' }]);
        assert.deepEqual(errors, []);
        await page.close();
    }
    {
        // The automatic update toggle saves with the page, through the client.
        const { page, errors } = await mount(browser, { hub: hubState(), activePane: 'updates' });
        await page.locator('#extensionAutoUpdateToggle').evaluate(toggle => { toggle.checked = false; toggle.dispatchEvent(new Event('change', { bubbles: true })); });
        await page.locator('#saveBtn').click();
        await page.waitForFunction(() => fixture.hubCalls.some(call => call.command === 'setAutoUpdate'));
        assert.deepEqual((await actions(page)).filter(call => call.command === 'setAutoUpdate'), [{ command: 'setAutoUpdate', value: false }]);
        assert.deepEqual(errors, []);
        await page.close();
    }
}

async function verifyStaleReplies(browser) {
    const { page, errors } = await mount(browser, { hub: withUpdates(), activePane: 'updates' });
    await page.waitForFunction(() => document.querySelector('[data-component-id="updater"] [data-component-version]').textContent === '2.0.1');
    await page.evaluate(() => { fixture.hubMode = 'pending'; });
    await page.locator('#componentUpdatesCheckBtn').click();
    await page.waitForFunction(() => fixture.pendingHub.length === 1);
    await page.evaluate(() => {
        document.querySelector('#componentUpdatesCheckBtn').click();
        document.querySelector('[data-component-id="updater"] [data-component-apply]').click();
        // The reply was composed before the hub moved on.
        const stale = structuredClone(fixture.hubState);
        const newer = structuredClone(fixture.hubState);
        Object.assign(newer.hub, { version: '2.1.0', updateAvailable: false });
        newer.updatedAt += 5;
        fixture.emitHubState(newer);
        fixture.hubState = stale;
        fixture.pendingHub.shift()();
    });
    await idle(page);
    assert.equal((await actions(page)).length, 1, 'overlapping operations are suppressed');
    assert.equal(await card(page, 'updater').locator('[data-component-version]').textContent(), '2.1.0', 'a late reply cannot overwrite a newer state');

    await page.evaluate(() => {
        fixture.hubMode = 'success';
        window.dispatchEvent(new PageTransitionEvent('pagehide'));
        const next = structuredClone(fixture.hubState);
        next.components.mediaPlayerSuite.version = 'hidden-page';
        next.updatedAt += 100;
        fixture.emitHubState(next);
    });
    assert.equal(await card(page, 'mediaPlayerSuite').locator('[data-component-version]').textContent(), '0.1.8', 'a hidden page does not render');
    await page.evaluate(() => {
        fixture.hubState.components.mediaPlayerSuite.version = '0.1.9';
        fixture.hubState.updatedAt += 1;
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await page.waitForFunction(() => document.querySelector('[data-component-id="mediaPlayerSuite"] [data-component-version]').textContent === '0.1.9');
    assert.deepEqual(errors, []);
    await page.close();
}

// The real client and HubUpdates.js in an unpacked extension: the worker
// starts the client, writes its state, and two pages change both settings at
// once without losing either.
async function verifyRealClient() {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'movielist-hub-client-'));
    let harness;
    try {
        const { key } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
        fs.writeFileSync(path.join(fixture, 'manifest.json'), JSON.stringify({ manifest_version: 3,
            name: 'Hub client fixture', version: '1.8.0', key, permissions: ['storage', 'alarms', 'nativeMessaging'],
            background: { service_worker: 'background.js' } }));
        fs.copyFileSync(path.join(root, 'hub/hub-client.js'), path.join(fixture, 'hub-client.js'));
        fs.copyFileSync(path.join(root, 'src/shared/config/hubChannel.js'), path.join(fixture, 'hubChannel.js'));
        // Chromium also finds the hosts Extension Hub registers for Google Chrome, so on a
        // machine with the hub installed the real com.movielist.updater would answer. The
        // fixture asks for a host nobody registers: the hub is missing, and the real one
        // is never started.
        const hubUpdates = fs.readFileSync(path.join(root, 'src/shared/services/HubUpdates.js'), 'utf8');
        assert.equal(hubUpdates.split("'com.movielist.updater'").length, 2, 'HubUpdates.js names the host once');
        fs.writeFileSync(path.join(fixture, 'HubUpdates.js'), hubUpdates.replace("'com.movielist.updater'", "'com.movielist.updater.test.fixture'"));
        fs.writeFileSync(path.join(fixture, 'background.js'), "importScripts('hub-client.js', 'hubChannel.js', 'HubUpdates.js');\nHubUpdates.start();\n");
        fs.writeFileSync(path.join(fixture, 'settings.html'), '<!doctype html><script src="hub-client.js"></script>');
        harness = await launchExtensionContext({ extensionPath: fixture, fixtureOrigin: 'http://127.0.0.1:9' });
        const pages = await Promise.all([harness.context.newPage(), harness.context.newPage()]);
        await Promise.all(pages.map(page => page.goto(`chrome-extension://${harness.extensionId}/settings.html`)));
        const first = await pages[0].evaluate(() => ExtensionHubClient.sendHubCommand({ command: 'state' }));
        assert.equal(first.ok, true);
        assert.equal(first.state.productId, 'movielist');
        assert.equal(first.state.enabled, false, 'a build without a channel only reads');
        await pages[0].waitForFunction(async () => (await ExtensionHubClient.readHubState())?.hub.status === 'missing', null, { timeout: 30000 });
        const answers = await Promise.all([
            pages[0].evaluate(() => ExtensionHubClient.sendHubCommand({ command: 'setAutoUpdate', value: false })),
            pages[1].evaluate(() => ExtensionHubClient.sendHubCommand({ command: 'setComponentAutoUpdate', componentId: 'mediaPlayerSuite', value: false }))
        ]);
        assert.deepEqual(answers.map(answer => answer.ok), [true, true]);
        const settings = await pages[1].evaluate(async () => (await chrome.storage.local.get('extensionHub.settings'))['extensionHub.settings']);
        assert.equal(settings.autoUpdate, false);
        assert.equal(settings.componentAutoUpdate.mediaPlayerSuite, false, 'simultaneous writes from two pages keep both settings');
        const state = await pages[1].evaluate(() => ExtensionHubClient.readHubState());
        assert.equal(state.autoUpdate, false);
        assert.equal(harness.externalResponses(), 0, 'a read-only build without a hub asks no network');
    } finally {
        await harness?.close();
        fs.rmSync(fixture, { recursive: true, force: true });
    }
}

(async () => {
    const browser = await chromium.launch({ headless: true });
    fs.mkdirSync(output, { recursive: true });
    try {
        await verifyMatrix(browser);
        await verifyHubMissing(browser);
        await verifyPlayerStates(browser);
        await verifyExtensionInstall(browser);
        await verifyStaleReplies(browser);
        await verifyRealClient();
        console.log('PASS Settings updates pane in Chromium: hub and player cards, commands, hub missing, absent/repair/failed player, playback override, restart, journal, Save toggle, stale replies, real client in an unpacked extension, dark/light × 1280/375');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
