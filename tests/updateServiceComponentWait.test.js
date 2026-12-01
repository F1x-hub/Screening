// An extension update that arrives while the host installs a component
// (MediaPlayer Suite or the updater) waits for it instead of failing with
// UPDATE_BLOCKED, and installs by itself once the component is done.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const source = fs.readFileSync('src/shared/services/UpdateService.js', 'utf8');
const settingsSource = fs.readFileSync('src/pages/settings/settings.js', 'utf8');
const popupSource = fs.readFileSync('src/popup/popup.js', 'utf8');
const localesSource = fs.readFileSync('src/shared/i18n/locales.js', 'utf8');

const SUITE_RUNNING = { operationId: 'suite-op', componentId: 'mediaPlayerSuite', version: '0.1.9', status: 'installing' };
const SUITE_DONE = { ...SUITE_RUNNING, status: 'succeeded' };
// The finished journal of an earlier extension update, as the host keeps it.
const OLD_EXTENSION_JOURNAL = { operationId: 'old-op', status: 'succeeded', version: '1.3.0' };

function createHarness({ componentOperation = null, applyRefusedOnce = false } = {}) {
    const storage = {
        extension_update_state_v2: {
            status: 'available',
            currentVersion: '1.3.0',
            availableVersion: '1.3.1',
            metadata: { version: '1.3.1', minUpdaterVersion: '1.1.1', extensionId: 'ext' },
            metadataText: '{}',
            signature: 'signature'
        },
        extension_update_settings_v1: { autoUpdateEnabled: true }
    };
    const alarms = [];
    const host = { componentOperation, applyRefusedOnce, applyCalls: 0 };
    const chrome = {
        runtime: {
            id: 'ext',
            getManifest: () => ({ version: '1.3.0' }),
            lastError: null,
            reload: () => {},
            sendMessage: () => undefined,
            sendNativeMessage: (name, message, callback) => {
                if (message.action === 'apply') {
                    host.applyCalls += 1;
                    if (host.applyRefusedOnce) {
                        // The component worker started between status and apply.
                        host.applyRefusedOnce = false;
                        host.componentOperation = SUITE_RUNNING;
                        callback({ success: false, errorCode: 'UPDATE_IN_PROGRESS' });
                        return;
                    }
                    callback({ success: true, status: 'queued', operationId: 'operation-1' });
                    return;
                }
                callback({ success: true, configured: true, updaterVersion: '1.2.2',
                    operation: OLD_EXTENSION_JOURNAL, componentOperation: host.componentOperation });
            }
        },
        storage: {
            local: {
                async get(keys) { return Object.fromEntries(keys.map(key => [key, storage[key]])); },
                async set(values) { Object.assign(storage, values); }
            }
        },
        offscreen: { hasDocument: async () => false },
        tabs: { query: async () => [], sendMessage: (id, m, cb) => cb({ isPlaying: false }), remove: async () => {} },
        scripting: { executeScript: async () => [{ result: false }] },
        alarms: { create(name, info) { alarms.push({ name, info }); }, clear: async () => true }
    };
    const context = {
        chrome, console, AbortController, URL,
        fetch: async () => { throw new Error('no network in this test'); },
        clearTimeout: () => {},
        setTimeout: (callback, delay) => (delay >= 1000 ? 0 : (callback(), 0)),
        crypto: { randomUUID: () => 'operation-1' },
        globalThis: null
    };
    context.globalThis = context;
    vm.runInNewContext(source, context, { filename: 'UpdateService.js' });
    return { service: context.UpdateService, host, alarms, state: () => storage.extension_update_state_v2 };
}

(async () => {
    // 1. The host is already installing the Suite: wait, do not call apply.
    const busy = createHarness({ componentOperation: SUITE_RUNNING });
    const waiting = await busy.service.applyUpdate({ automatic: true });
    assert.strictEqual(waiting.status, 'waiting_for_component');
    assert.strictEqual(waiting.errorCode, null, 'waiting for a component is not an error');
    assert.deepStrictEqual({ ...waiting.waitingComponent }, { componentId: 'mediaPlayerSuite', version: '0.1.9' });
    assert.strictEqual(busy.host.applyCalls, 0);
    assert.ok(busy.alarms.some(alarm => alarm.name === 'checkUpdatesSafeRetry' && alarm.info.delayInMinutes === 1),
        'the extension update is retried a minute later');

    // A status read meanwhile must not turn the wait into the old journal's "succeeded".
    await busy.service.syncNativeOperation();
    assert.strictEqual(busy.state().status, 'waiting_for_component');

    // Still installing at the retry: keep waiting.
    busy.alarms.length = 0;
    await busy.service.handleAlarm({ name: 'checkUpdatesSafeRetry' });
    assert.strictEqual(busy.state().status, 'waiting_for_component');
    assert.strictEqual(busy.host.applyCalls, 0);
    assert.ok(busy.alarms.some(alarm => alarm.name === 'checkUpdatesSafeRetry'));

    // The Suite is done: the held-back extension update installs by itself.
    busy.host.componentOperation = SUITE_DONE;
    await busy.service.handleAlarm({ name: 'checkUpdatesSafeRetry' });
    assert.strictEqual(busy.host.applyCalls, 1);
    assert.strictEqual(busy.state().status, 'queued');

    // 2. The component worker starts between the status check and apply: the
    //    host answers UPDATE_IN_PROGRESS, which used to become UPDATE_BLOCKED.
    const race = createHarness({ applyRefusedOnce: true });
    const raced = await race.service.applyUpdate({ automatic: true });
    assert.strictEqual(raced.status, 'waiting_for_component');
    assert.notStrictEqual(raced.errorCode, 'UPDATE_BLOCKED');
    assert.strictEqual(race.host.applyCalls, 1);

    // 3. Settings and the popup say what the update waits for, in both languages.
    for (const key of ['waiting_for_component_mediaPlayerSuite', 'waiting_for_component_updater',
        'waiting_mediaPlayerSuite', 'waiting_updater']) {
        assert.strictEqual(localesSource.split(`${key}:`).length - 1, 2, `${key} in English and Russian`);
    }
    assert.match(settingsSource, /settings\.updates\.waiting_for_component_/);
    assert.match(popupSource, /popup\.update\.waiting_/);
    assert.match(popupSource, /'awaiting_confirmation', 'waiting_for_component'\]\.includes\(status\)/,
        'the popup keeps its Update button disabled while the update waits');

    console.log('Update service component wait passed: waits for a running component, keeps waiting, installs after it, survives the apply race.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
