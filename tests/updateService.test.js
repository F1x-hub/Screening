const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const source = fs.readFileSync('src/shared/services/UpdateService.js', 'utf8');
const backgroundSource = fs.readFileSync('src/background/background.js', 'utf8');
const popupSource = fs.readFileSync('src/popup/popup.js', 'utf8');
// The native host is the hub from F1x-hub/ExtensionHub and has no sources here.
// What it must keep doing for this service (apply without a test or
// same-version path, exact allowed_origins, the caller origin check) is pinned
// in that repository by contracts/movielist-v1.
const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const settingsHtmlSource = fs.readFileSync('src/pages/settings/settings.html', 'utf8');
const settingsJsSource = fs.readFileSync('src/pages/settings/settings.js', 'utf8');
const optionsJsSource = fs.readFileSync('src/pages/options/options.js', 'utf8');
const optionsHtmlSource = fs.readFileSync('src/pages/options/options.html', 'utf8');
const i18nSource = fs.readFileSync('src/shared/i18n/I18n.js', 'utf8');
const storage = {};
const alarms = [];
let nativeUpdaterVersion = '1.1.1';
const extensionId = 'dgdejomdgiabgcfijcdhjefijdfiemhd';

const chrome = {
    runtime: {
        id: extensionId,
        getManifest: () => ({ version: '1.2.9' }),
        sendNativeMessage: (name, message, callback) => {
            callback({ success: true, configured: true, updaterVersion: nativeUpdaterVersion, operation: null });
        }
    },
    storage: {
        local: {
            async get(keys) {
                if (Array.isArray(keys)) return Object.fromEntries(keys.map(key => [key, storage[key]]));
                return storage;
            },
            async set(values) {
                Object.assign(storage, values);
            }
        }
    },
    alarms: {
        create(name, info) {
            alarms.push({ name, info });
        }
    }
};

const metadata = {
    schemaVersion: 1,
    extensionId,
    version: '1.3.0',
    assetName: 'MovieList-extension-1.3.0.zip',
    assetUrl: 'https://github.com/F1x-hub/MovieListExtension/releases/download/v1.3.0/MovieList-extension-1.3.0.zip',
    sha256: 'a'.repeat(64),
    size: 123,
    minUpdaterVersion: '1.1.1',
    publishedAt: '2026-09-08T00:00:00.000Z'
};

let fetchCount = 0;
const context = {
    chrome,
    fetch: async (url) => {
        fetchCount += 1;
        return {
            ok: true,
            status: 200,
            async text() {
                return url.endsWith('.sig') ? 'test-signature' : JSON.stringify(metadata);
            }
        };
    },
    console,
    globalThis: null,
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' }
};
context.globalThis = context;
vm.runInNewContext(source, context, { filename: 'UpdateService.js' });

(async () => {
    await chrome.storage.local.set({ extension_update_settings_v1: { autoUpdateEnabled: false } });
    const state = await context.UpdateService.checkForUpdates({ force: true });
    assert.strictEqual(state.status, 'available_manual');
    assert.strictEqual(state.availableVersion, '1.3.0');
assert.strictEqual(fetchCount, 2);
assert.match(source, /\\d\+\(\?:\\\.\\d\+\)\{2,3\}/);
    assert.strictEqual(alarms.length, 0);
    assert.strictEqual(
        context.UpdateService.getSetupUrl(),
        'https://github.com/F1x-hub/ExtensionHub/releases/latest/download/ExtensionHubSetup.exe'
    );
    assert.match(source, /checkAndInstallLatestRelease/);
    assert.doesNotMatch(source, /installLatestReleaseForTesting/);
    assert.doesNotMatch(source, /test_apply/);
    assert.strictEqual(fetchCount, 2);
    assert.match(settingsHtmlSource, /id="extensionUpdateInstallBtn"/);
    assert.match(settingsHtmlSource, /id="extensionCurrentVersion"/,
        'settings must expose the installed extension version');
    assert.match(settingsHtmlSource, /data-target="updates"/,
        'settings must expose a dedicated updates pane');
    assert.match(settingsHtmlSource, /id="pane-updates"/,
        'settings must render the dedicated updates pane');
    assert.doesNotMatch(settingsHtmlSource.slice(settingsHtmlSource.indexOf('id="pane-extras"'), settingsHtmlSource.indexOf('id="pane-updates"')), /id="extensionUpdateInstallBtn"/,
        'update actions must not remain inside the extras pane');
    assert.match(settingsJsSource, /getManifest\(\)\?\.version/,
        'settings must read the version from the installed extension manifest');
    assert.match(settingsJsSource, /ACTIVE_SETTINGS_PANE_STORAGE_KEY/,
        'settings must keep the selected pane across page reloads');
    assert.match(settingsJsSource, /localStorage\.getItem\(ACTIVE_SETTINGS_PANE_STORAGE_KEY\)/);
    assert.match(settingsJsSource, /localStorage\.setItem\(ACTIVE_SETTINGS_PANE_STORAGE_KEY/);
    assert.match(settingsJsSource, /const autoUpdateChanged/,
        'saving unrelated settings must not send an automatic-update mutation');
    assert.match(settingsJsSource, /i18n\.setLanguage\(lang, \{ persist: false \}\)/,
        'language preview must remain a draft until settings are saved');
    assert.match(i18nSource, /async setLanguage\(lang, \{ persist = true \} = \{\}\)/);
    assert.match(settingsJsSource, /sidebarLinks\.forEach\(link => \{\s*link\.addEventListener\('click'/,
        'settings navigation must work with keyboard and pointer activation');
    assert.match(optionsJsSource, /src\/pages\/settings\/settings\.html/,
        'legacy options entry must redirect to the unified settings page');
    assert.match(optionsHtmlSource, /options\.js/);
    assert.strictEqual(manifest.options_ui.page, 'src/pages/settings/settings.html',
        'Chrome options must open the unified settings page');
    assert.match(settingsJsSource, /type: 'CHECK_FOR_UPDATES'/);
    assert.match(settingsJsSource, /type: 'APPLY_UPDATE'/);
    assert.match(popupSource, /type: 'CHECK_FOR_UPDATES'/,
        'the popup update action must perform an interactive update check');
    assert.match(popupSource, /showPlaybackUpdateDialog/,
        'the popup must ask before interrupting active playback');
    assert.match(popupSource, /this\.updateActionInFlight = false/,
        'the popup must release its action lock after a terminal update state');
    assert.doesNotMatch(settingsHtmlSource, /\(test\)/i);
    assert.doesNotMatch(settingsJsSource, /extensionUpdateDownload/);
    assert.ok(
        manifest.host_permissions.includes('https://release-assets.githubusercontent.com/*'),
        'GitHub release redirects must remain accessible to extension fetches'
    );

    assert.match(backgroundSource, /\['checkUpdates', 'checkUpdatesSafeRetry', 'checkUpdateOperation'\]\.includes\(alarm\.name\)/);
    assert.match(source, /const OPERATION_ALARM = 'checkUpdateOperation'/);
    assert.match(source, /function isOperationPending\(/);
    assert.match(source, /activeCheckDidFetch/,
        'manual checks must detect when a shared check was throttled before fetching');
    assert.match(source, /async function closeExtensionPages\(/);
    assert.match(source, /await closeExtensionPages\(\)/);
    assert.match(source, /async function getState\(/);
    assert.match(backgroundSource, /interactive: message\.interactive === true/);
    assert.match(backgroundSource, /allowPlayback: message\.allowPlayback === true/);
    assert.match(source, /createOperationAlarm\(\)/);
    assert.match(source, /if \(isOperationPending\(state\) \|\| state\.status === 'awaiting_confirmation'\) return state/);
    assert.match(source, /await syncNativeOperation\(\)\.catch/);
    assert.doesNotMatch(source, /rollbackUpdate/);
    assert.doesNotMatch(backgroundSource, /ROLLBACK_UPDATE/);
    assert.doesNotMatch(popupSource, /rollbackAvailable|ROLLBACK_UPDATE/);
    const cachedState = await context.UpdateService.checkForUpdates();
    assert.strictEqual(cachedState.status, 'available_manual');
    assert.strictEqual(fetchCount, 2, 'a throttled check must not fetch the release again');
    await context.UpdateService.handleAlarm({ name: 'checkUpdatesSafeRetry' });
    assert.strictEqual(fetchCount, 4);
    nativeUpdaterVersion = '1.0.0';
    const migrationState = await context.UpdateService.checkForUpdates({ force: true });
    assert.strictEqual(migrationState.status, 'setup_required');
    assert.strictEqual(migrationState.errorCode, 'UPDATER_UPGRADE_REQUIRED');
    let failedRequests = 0;
    context.fetch = async () => {
        failedRequests += 1;
        throw new TypeError('Failed to fetch');
    };
    const failedCheck = await context.UpdateService.checkForUpdates({ force: true });
    assert.strictEqual(failedCheck.status, 'check_failed', 'stale metadata must not hide a network failure');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.strictEqual(failedRequests, 12, 'two metadata files on two sources each make at most three attempts');
    assert.match(failedCheck.errorMessage, /NETWORK_FAILED_/);
    nativeUpdaterVersion = '1.1.4';
    let githubFailures = 0;
    let mirrorRequests = 0;
    context.fetch = async url => {
        if (url.startsWith('https://github.com/')) {
            githubFailures++;
            throw new TypeError('unreachable');
        }
        mirrorRequests++;
        return { ok: true, status: 200, text: async () => url.endsWith('.sig') ? 'mirror-signature' : JSON.stringify(metadata) };
    };
    const mirrorState = await context.UpdateService.checkForUpdates({ force: true });
    assert.strictEqual(mirrorState.status, 'available_manual');
    assert.strictEqual(mirrorState.signature, 'mirror-signature');
    assert.strictEqual(githubFailures, 6);
    assert.strictEqual(mirrorRequests, 2);

    let releaseRaceRead;
    let raceReadBlocked = new Promise(resolve => { releaseRaceRead = resolve; });
    let raceFirstRead = true;
    let raceFetchCount = 0;
    const raceStorageData = {
        extension_update_state_v2: {
            status: 'up_to_date',
            currentVersion: '1.2.9',
            availableVersion: null,
            nextCheckAt: Date.now() + 60 * 60 * 1000
        },
        extension_update_settings_v1: { autoUpdateEnabled: false }
    };
    const raceStorage = {
        async get(keys) {
            if (raceFirstRead && Array.isArray(keys)
                && keys.includes('extension_update_state_v2')) {
                raceFirstRead = false;
                await raceReadBlocked;
            }
            if (Array.isArray(keys)) {
                return Object.fromEntries(keys.map(key => [key, raceStorageData[key]]));
            }
            return { ...raceStorageData };
        },
        async set(values) {
            Object.assign(raceStorageData, values);
        }
    };
    const raceChrome = {
        runtime: {
            id: extensionId,
            getManifest: () => ({ version: '1.2.9' }),
            sendNativeMessage: (name, message, callback) => {
                callback({ success: true, configured: true, updaterVersion: '1.1.4', operation: null });
            }
        },
        storage: { local: raceStorage },
        alarms: { create() {} }
    };
    const raceContext = {
        chrome: raceChrome,
        fetch: async url => {
            raceFetchCount += 1;
            return {
                ok: true,
                status: 200,
                async text() {
                    return url.endsWith('.sig') ? 'race-signature' : JSON.stringify(metadata);
                }
            };
        },
        console,
        globalThis: null,
        setTimeout,
        clearTimeout,
        AbortController,
        URL,
        crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000002' }
    };
    raceContext.globalThis = raceContext;
    vm.runInNewContext(source, raceContext, { filename: 'UpdateService-race.js' });
    const backgroundCheck = raceContext.UpdateService.checkForUpdates();
    const manualCheck = raceContext.UpdateService.checkForUpdates({ force: true, interactive: true });
    releaseRaceRead();
    const [backgroundState, manualState] = await Promise.all([backgroundCheck, manualCheck]);
    assert.strictEqual(backgroundState.status, 'up_to_date');
    assert.strictEqual(manualState.status, 'available_manual',
        'a manual force check must not inherit a throttled background result');
    assert.strictEqual(raceFetchCount, 2,
        'the manual request must perform one fresh metadata/signature fetch pair');

    // The hub prompt relies on this classification of Chrome's host errors.
    const originalNative = chrome.runtime.sendNativeMessage;
    for (const [message, expected] of [
        ['Specified native messaging host not found.', 'missing'],
        ['Access to the specified native messaging host is forbidden.', 'forbidden'],
        ['Native host has exited.', 'not_configured'],
        ['Error when communicating with the native messaging host.', 'unavailable']
    ]) {
        chrome.runtime.sendNativeMessage = (name, request, callback) => {
            chrome.runtime.lastError = { message };
            callback(undefined);
            delete chrome.runtime.lastError;
        };
        await context.UpdateService.getNativeStatus().catch(() => {});
        assert.strictEqual(storage.extension_update_state_v2.hostAvailability, expected, message);
    }
    chrome.runtime.sendNativeMessage = originalNative;
    await context.UpdateService.getNativeStatus();
    assert.strictEqual(storage.extension_update_state_v2.hostAvailability, 'available');

    // A newer build installed over an unfinished older update must drop the
    // stale offer and close the host journal instead of reloading for it.
    const staleOperationId = '00000000-0000-4000-8000-000000000003';
    const staleStorage = {
        extension_update_state_v2: {
            status: 'awaiting_confirmation',
            currentVersion: '1.4.5',
            availableVersion: '1.4.5',
            operationId: staleOperationId,
            metadata,
            signature: 'old-signature'
        }
    };
    const staleNativeActions = [];
    const staleContext = {
        chrome: {
            runtime: {
                id: extensionId,
                getManifest: () => ({ version: '1.4.9' }),
                sendMessage: () => Promise.resolve(),
                sendNativeMessage: (name, request, callback) => {
                    staleNativeActions.push(request);
                    callback({ success: true, configured: true, updaterVersion: '1.1.4',
                        operation: { operationId: staleOperationId, status: 'awaiting_confirmation', version: '1.4.5' } });
                }
            },
            storage: { local: {
                async get(keys) {
                    if (Array.isArray(keys)) return Object.fromEntries(keys.map(key => [key, staleStorage[key]]));
                    return { ...staleStorage };
                },
                async set(values) { Object.assign(staleStorage, values); }
            } },
            alarms: { create() {}, clear: () => Promise.resolve() }
        },
        console, globalThis: null, setTimeout, clearTimeout, AbortController, URL,
        crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000004' }
    };
    staleContext.globalThis = staleContext;
    vm.runInNewContext(source, staleContext, { filename: 'UpdateService-stale.js' });
    const { state: staleState } = await staleContext.UpdateService.getState();
    assert.strictEqual(staleState.status, 'idle', 'an update older than the running build must not be offered');
    assert.strictEqual(staleState.availableVersion, null);
    assert.strictEqual(staleState.currentVersion, '1.4.9');
    staleNativeActions.length = 0;
    await staleContext.UpdateService.syncNativeOperation();
    assert.ok(staleNativeActions.some(request => request.action === 'abandon'
        && request.operationId === staleOperationId && request.reason === 'SUPERSEDED'),
    'the host journal for the superseded version must be closed');
    assert.strictEqual(staleStorage.extension_update_state_v2.availableVersion, null);
    assert.ok(!staleStorage.extension_update_state_v2.reloadOperationId,
        'a superseded journal must not schedule an extension reload');

    // Automatic updates after a popup dismissal and across service-worker restarts.
    const settleWorker = async () => { for (let i = 0; i < 60; i += 1) await new Promise(resolve => setImmediate(resolve)); };
    function startWorker(workerStorage, existingAlarms = new Map()) {
        const applyRequests = [];
        const createdAlarms = [];
        const workerContext = {
            chrome: {
                runtime: {
                    id: extensionId,
                    getManifest: () => ({ version: '1.2.9' }),
                    sendNativeMessage: (name, message, callback) => {
                        if (message.action === 'apply') applyRequests.push(message.operationId);
                        callback({ success: true, configured: true, updaterVersion: '1.1.4', operation: null, status: 'queued' });
                    }
                },
                storage: { local: {
                    async get(keys) { return Object.fromEntries(keys.map(key => [key, workerStorage[key]])); },
                    async set(values) { Object.assign(workerStorage, JSON.parse(JSON.stringify(values))); }
                } },
                alarms: {
                    async get(name) { return existingAlarms.get(name); },
                    create(name, info) { createdAlarms.push({ name, info }); existingAlarms.set(name, { name, ...info }); },
                    clear: () => Promise.resolve(true)
                },
                tabs: { query: async () => [], sendMessage() {}, remove: async () => {} }
            },
            fetch: async (url) => ({ ok: true, status: url.includes('components') ? 404 : 200,
                async text() { return url.endsWith('.sig') ? 'test-signature' : JSON.stringify(metadata); } }),
            console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {}, AbortController, URL,
            crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000005' }
        };
        workerContext.globalThis = workerContext;
        vm.runInNewContext(source, workerContext, { filename: 'UpdateService-worker.js' });
        workerContext.UpdateService.setupBackground();
        return { applyRequests, createdAlarms };
    }

    const expiredDeferral = {
        extension_update_settings_v1: { autoUpdateEnabled: true },
        extension_update_state_v2: { status: 'deferred', deferredUntil: Date.now() - 60 * 60 * 1000, nextCheckAt: 0 }
    };
    const afterDeferral = startWorker(expiredDeferral);
    await settleWorker();
    assert.strictEqual(afterDeferral.applyRequests.length, 1,
        'an expired popup deferral must not block the automatic install');
    assert.strictEqual(expiredDeferral.extension_update_state_v2.deferredUntil, 0,
        'the expired deferral is cleared');

    const activeDeferral = {
        extension_update_settings_v1: { autoUpdateEnabled: true },
        extension_update_state_v2: { status: 'deferred', deferredUntil: Date.now() + 60 * 60 * 1000, nextCheckAt: 0 }
    };
    const duringDeferral = startWorker(activeDeferral);
    await settleWorker();
    assert.strictEqual(duringDeferral.applyRequests.length, 0, 'an unexpired deferral still waits');

    const foundBeforeRestart = {
        extension_update_settings_v1: { autoUpdateEnabled: true },
        extension_update_state_v2: {
            status: 'available', availableVersion: '1.3.0', metadata, metadataText: JSON.stringify(metadata),
            signature: 'test-signature', deferredUntil: 0, nextCheckAt: Date.now() + 5 * 60 * 60 * 1000
        }
    };
    const restartedWorker = startWorker(foundBeforeRestart);
    await settleWorker();
    assert.strictEqual(restartedWorker.applyRequests.length, 1,
        'a release already found is installed on restart without waiting for the next six-hour download');

    const sharedAlarms = new Map();
    const upToDate = { extension_update_settings_v1: { autoUpdateEnabled: true },
        extension_update_state_v2: { status: 'up_to_date', nextCheckAt: Date.now() + 60 * 60 * 1000 } };
    const firstStart = startWorker(upToDate, sharedAlarms);
    await settleWorker();
    const laterStart = startWorker(upToDate, sharedAlarms);
    await settleWorker();
    assert.deepStrictEqual(firstStart.createdAlarms.map(alarm => alarm.name), ['checkUpdates']);
    assert.strictEqual(laterStart.createdAlarms.length, 0,
        'a service-worker restart must keep the periodic check alarm instead of restarting its countdown');

    console.log('updateService.test.js passed');
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
