const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const source = fs.readFileSync('src/shared/services/UpdateService.js', 'utf8');
const settingsSource = fs.readFileSync('src/pages/settings/settings.js', 'utf8');
const movieDetailsSource = require('./helpers/movieDetailsSource.cjs').readMovieDetailsSource();
const searchSource = fs.readFileSync('src/pages/search/search.js', 'utf8');
const localesSource = fs.readFileSync('src/shared/i18n/locales.js', 'utf8');

function createHarness({
    executeResult = false,
    executeError = false,
    automatic = false,
    allowPlayback = false,
    nativeApplyStatus = 'succeeded',
    nativeOperation = null,
    initialStatePatch = {},
    extensionPage = false,
    extensionPlayback = false
}) {
    const storage = {
        extension_update_state_v2: {
            status: 'available',
            currentVersion: '1.3.0',
            availableVersion: '1.3.1',
            metadata: {
                version: '1.3.1',
                minUpdaterVersion: '1.1.1',
                extensionId: 'ext',
                assetName: 'MovieList-extension-1.3.1.zip',
                assetUrl: 'https://github.com/F1x-hub/MovieListExtension/releases/download/v1.3.1/MovieList-extension-1.3.1.zip',
                sha256: 'a'.repeat(64),
                size: 123
            },
            metadataText: '{}',
            signature: 'signature',
            ...initialStatePatch
        },
        extension_update_settings_v1: { autoUpdateEnabled: true }
    };
    const alarms = [];
    let applyCalls = 0;
    let reloadCalls = 0;
    const removedTabIds = [];

    const chrome = {
        runtime: {
            id: 'ext',
            getManifest: () => ({ version: '1.3.0' }),
            lastError: null,
            reload: () => {
                reloadCalls += 1;
            },
            sendMessage: () => undefined,
            sendNativeMessage: (name, message, callback) => {
                if (message.action === 'apply') {
                    applyCalls += 1;
                    callback({ success: true, status: nativeApplyStatus, operationId: 'operation-1' });
                    return;
                }
            callback({ success: true, configured: true, updaterVersion: '1.1.1', operation: nativeOperation });
            }
        },
        storage: {
            local: {
                async get(keys) {
                    return Object.fromEntries(keys.map(key => [key, storage[key]]));
                },
                async set(values) {
                    Object.assign(storage, values);
                }
            }
        },
        offscreen: {
            hasDocument: async () => false
        },
        tabs: {
            query: async () => [{
                id: 7,
                url: extensionPage
                    ? 'chrome-extension://ext/src/pages/settings/settings.html'
                    : 'https://example.com'
            }],
            sendMessage: (tabId, message, callback) => {
                callback(extensionPlayback && message.type === 'UPDATE_QUERY_PLAYBACK'
                    ? { isPlaying: true }
                    : { isPlaying: false });
            },
            remove: async (tabId) => {
                removedTabIds.push(tabId);
            }
        },
        scripting: {
            executeScript: async () => {
                if (executeError) throw new Error('Missing host permission');
                return [{ result: executeResult }];
            }
        },
        alarms: {
            create(name, info) {
                alarms.push({ name, info });
            }
        }
    };

    const context = {
        chrome,
        console,
        fetch: async (url) => ({
            ok: true,
            status: 200,
            text: async () => url.endsWith('.sig')
                ? 'signature'
                : JSON.stringify(storage.extension_update_state_v2.metadata)
        }),
        AbortController,
        URL,
        clearTimeout: () => {},
        setTimeout: (callback, delay) => {
            if (delay >= 20000) return 0;
            callback();
            return 0;
        },
        crypto: { randomUUID: () => 'operation-1' },
        globalThis: null
    };
    context.globalThis = context;
    vm.runInNewContext(source, context, { filename: 'UpdateService.js' });

    return {
        apply: () => context.UpdateService.applyUpdate({ automatic, allowPlayback }),
        installLatest: () => context.UpdateService.checkAndInstallLatestRelease(),
        getState: () => context.UpdateService.getState(),
        get applyCalls() {
            return applyCalls;
        },
        get reloadCalls() {
            return reloadCalls;
        },
        removedTabIds,
        alarms
    };
}

(async () => {
    const inaccessibleTab = createHarness({ executeError: true });
    const inaccessibleResult = await inaccessibleTab.apply();
    assert.strictEqual(inaccessibleResult.status, 'succeeded',
        'an inaccessible ordinary tab must not be treated as active playback');
    assert.strictEqual(inaccessibleTab.applyCalls, 1);

    const reloadBeforeReplacement = createHarness({ nativeApplyStatus: 'queued' });
    const queuedResult = await reloadBeforeReplacement.apply();
    assert.strictEqual(queuedResult.status, 'queued');
    assert.strictEqual(reloadBeforeReplacement.reloadCalls, 0,
        'queued updates must not reload the old version before replacement finishes');

    const readyUpdate = createHarness({
        nativeOperation: { operationId: 'operation-1', status: 'awaiting_confirmation', version: '1.3.1' },
        initialStatePatch: { status: 'installing', operationId: 'operation-1' }
    });
    await readyUpdate.getState();
    assert.strictEqual(readyUpdate.reloadCalls, 1,
        'a settings status read must activate the new version when replacement is ready');
    await readyUpdate.getState();
    assert.strictEqual(readyUpdate.reloadCalls, 1,
        'concurrent status reads must not schedule duplicate reloads');
    assert.ok(readyUpdate.alarms.some(alarm => alarm.name === 'checkUpdateOperation'),
        'ready updates must retain the operation alarm until activation is confirmed');

    const resumedReadyUpdate = createHarness({
        nativeOperation: { operationId: 'operation-1', status: 'awaiting_confirmation', version: '1.3.1' },
        initialStatePatch: { status: 'awaiting_confirmation', operationId: 'operation-1' }
    });
    await resumedReadyUpdate.getState();
    assert.strictEqual(resumedReadyUpdate.reloadCalls, 1,
        'a resumed ready operation must still trigger activation');

    const extensionPage = createHarness({ nativeApplyStatus: 'queued', extensionPage: true });
    await extensionPage.apply();
    assert.deepStrictEqual(extensionPage.removedTabIds, [7],
        'the background updater must close extension pages before replacing the unpacked folder');

    const extensionPagePlayback = createHarness({ extensionPage: true, extensionPlayback: true });
    const extensionPlaybackResult = await extensionPagePlayback.apply();
    assert.strictEqual(extensionPlaybackResult.status, 'waiting_for_safe_moment',
        'extension-owned playback must block a manual update');
    assert.deepStrictEqual(Array.from(extensionPlaybackResult.playbackReasons), ['extension_page_media']);

    const staleStartedState = createHarness({
        nativeOperation: {
            operationId: 'operation-1',
            status: 'failed',
            errorCode: 'UPDATE_REPLACEMENT_FAILED',
            errorMessage: 'The extension folder could not be replaced.'
        },
        initialStatePatch: {
            status: 'installing',
            operationId: 'operation-1'
        }
    });
    const reconciledState = await staleStartedState.getState();
    assert.strictEqual(reconciledState.state.status, 'failed',
        'settings must reconcile a stale installing state with the native operation journal');
    assert.strictEqual(reconciledState.state.errorCode, 'UPDATE_REPLACEMENT_FAILED');

    // An ordinary tab (YouTube, music) is untouched by an extension reload, so
    // its playback never holds an update back, automatic or manual.
    for (const automaticRun of [true, false]) {
        const ordinaryTabPlayback = createHarness({ executeResult: true, automatic: automaticRun });
        const ordinaryResult = await ordinaryTabPlayback.apply();
        assert.strictEqual(ordinaryResult.status, 'succeeded',
            'playback in an ordinary tab must not block an update');
        assert.strictEqual(ordinaryTabPlayback.applyCalls, 1);
    }

    const activePlayback = createHarness({ extensionPage: true, extensionPlayback: true });
    const blockedResult = await activePlayback.apply();
    assert.strictEqual(blockedResult.status, 'waiting_for_safe_moment');
    assert.strictEqual(blockedResult.requiresConfirmation, true,
        'manual update must expose a confirmation requirement');
    assert.deepStrictEqual(Array.from(blockedResult.playbackReasons), ['extension_page_media']);
    assert.strictEqual(activePlayback.applyCalls, 0);
    assert.strictEqual(activePlayback.alarms.length, 1);

    const manualFlow = createHarness({ extensionPage: true, extensionPlayback: true });
    const manualResult = await manualFlow.installLatest();
    assert.strictEqual(manualResult.status, 'waiting_for_safe_moment');
    assert.strictEqual(manualResult.requiresConfirmation, true,
        'the settings button must receive a confirmation-required result');

    const confirmedPlayback = createHarness({ extensionPage: true, extensionPlayback: true, allowPlayback: true });
    const confirmedResult = await confirmedPlayback.apply();
    assert.strictEqual(confirmedResult.status, 'succeeded',
        'explicit user confirmation must allow a manual update during playback');
    assert.strictEqual(confirmedPlayback.applyCalls, 1);

    const automaticPlayback = createHarness({ extensionPage: true, extensionPlayback: true, automatic: true });
    const automaticResult = await automaticPlayback.apply();
    assert.strictEqual(automaticResult.status, 'waiting_for_safe_moment');
    assert.strictEqual(automaticResult.requiresConfirmation, false,
        'automatic updates must wait silently instead of opening a confirmation flow');

    assert.match(settingsSource, /showPlaybackUpdateDialog/);
    assert.match(settingsSource, /allowPlayback: true/);
    assert.match(settingsSource, /result\.status === 'waiting_for_safe_moment' && result\.requiresConfirmation/,
        'manual settings updates must confirm playback discovered after the initial metadata check');
    assert.doesNotMatch(source, /executeScript/,
        'the updater must not inspect ordinary tabs for playback');
    assert.match(movieDetailsSource, /HAVE_METADATA/,
        'the player page must require loaded media metadata before it reports playback');
    assert.match(movieDetailsSource, /getRuntimeState\?\.\(\)\.isPlaying/,
        'the player page must report provider-frame playback through its runtime state');
    assert.match(source, /target: 'offscreen-radio'/,
        'radio state queries must reach the offscreen audio document');
    assert.match(source, /UPDATE_QUERY_PLAYBACK/,
        'extension-owned pages must report their playback state');
    assert.match(movieDetailsSource, /UPDATE_QUERY_PLAYBACK/,
        'movie details must answer the updater playback query');
    assert.match(searchSource, /UPDATE_QUERY_PLAYBACK/,
        'search playback must answer the updater playback query');
    assert.match(source, /options\.interactive === true/,
        'manual checks must preserve intent while a background check is in flight');
    assert.match(source, /playbackReasons: Array\.isArray\(state\.playbackReasons\)/,
        'diagnostics must export the playback reason');
    assert.match(settingsSource, /EXTENSION_UPDATE_STATE_STORAGE_KEY/);
    assert.match(settingsSource, /storage\.onChanged\.addListener/);
    assert.match(localesSource, /playback_confirm_button/);
    assert.match(localesSource, /playback_decline_button/);

    console.log('updateServicePlayback.test.js passed');
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
