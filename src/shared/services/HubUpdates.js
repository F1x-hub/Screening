/*
 * Extension Hub in the service worker.
 *
 * The shared client (hub/hub-client.js, a copy of an F1x-hub/ExtensionHub
 * release written by `npm run hub:sync`) speaks the protocol with the hub,
 * keeps the state in chrome.storage.local and answers the pages' commands.
 * This file gives it what only MovieList knows: when an update would cut off
 * playback, which pages close before the hub moves the folder, where the
 * media player listens, and what the updater of versions up to 1.7.0 left
 * behind.
 */
(function (global) {
    'use strict';

    const PRODUCT_ID = 'movielist';
    const HOST_NAME = 'com.movielist.updater';
    const RELEASES_REPOSITORY = 'F1x-hub/Screening';
    const PLAYER_ID = 'mediaPlayerSuite';
    const PORT_KEY = 'mediaPlayerServicePort';
    const PROBE_TIMEOUT_MS = 1500;

    // What UpdateService (versions up to 1.7.0) kept.
    const LEGACY_STATE_KEY = 'extension_update_state_v2';
    const LEGACY_SETTINGS_KEY = 'extension_update_settings_v1';
    const LEGACY_DIAGNOSTIC_PREFIX = 'update_diagnostic_';
    const LEGACY_ALARMS = ['checkUpdates', 'checkUpdatesSafeRetry', 'checkUpdateOperation'];

    /** Busy reasons the pages turn into text (settings.updates.reasons.<id>). */
    const REASONS = Object.freeze({
        starting: { id: 'starting', label: 'The extension is starting' },
        radio: { id: 'radio', label: 'Anime radio is playing' },
        playback: { id: 'playback', label: 'A video is playing in the extension' },
        silent: { id: 'page-silent', label: 'An extension page did not answer' }
    });

    function within(promise, timeoutMs, fallback) {
        let timer;
        return Promise.race([
            Promise.resolve(promise).catch(() => fallback),
            new Promise(resolve => { timer = setTimeout(() => resolve(fallback), timeoutMs); })
        ]).finally(() => clearTimeout(timer));
    }

    function callback(chrome, start) {
        return new Promise((resolve) => {
            try {
                start((response) => resolve(chrome.runtime.lastError ? null : response));
            } catch {
                resolve(null);
            }
        });
    }

    function isExtensionPage(chrome, tab) {
        return Number.isInteger(tab?.id) && String(tab.url || '').startsWith(chrome.runtime.getURL(''));
    }

    /**
     * Only the extension's own playback counts: an update reloads the
     * extension and closes its pages, ordinary tabs are never touched. The
     * player pages answer for their provider frames (UPDATE_QUERY_PLAYBACK).
     */
    async function playbackReasons(chrome) {
        const reasons = [];
        const radio = (async () => {
            if (typeof chrome.offscreen?.hasDocument !== 'function' || !await chrome.offscreen.hasDocument()) return false;
            const state = await callback(chrome, done =>
                chrome.runtime.sendMessage({ type: 'RADIO_GET_STATE', target: 'offscreen-radio' }, done));
            return state?.isPlaying === true;
        })();
        const pages = (async () => {
            if (typeof chrome.tabs?.query !== 'function' || typeof chrome.tabs?.sendMessage !== 'function') return [];
            const tabs = await chrome.tabs.query({});
            return Promise.all((Array.isArray(tabs) ? tabs : []).filter(tab => isExtensionPage(chrome, tab) && !tab.discarded)
                .map(tab => within(callback(chrome, done => chrome.tabs.sendMessage(tab.id, { type: 'UPDATE_QUERY_PLAYBACK' }, done)),
                    PROBE_TIMEOUT_MS, 'silent')));
        })();
        const [radioPlaying, answers] = await Promise.all([
            within(radio, PROBE_TIMEOUT_MS, false),
            pages.catch(() => [])
        ]);
        if (radioPlaying === true) reasons.push(REASONS.radio);
        if (answers.some(answer => answer?.isPlaying === true)) reasons.push(REASONS.playback);
        // A page that cannot say it is free is not closed under the user.
        if (answers.includes('silent')) reasons.push(REASONS.silent);
        return reasons;
    }

    /**
     * The hub moves the whole unpacked folder: extension tabs close first, and
     * Chrome gets a moment to release their file handles.
     */
    async function closeExtensionPages(chrome, wait = (ms) => new Promise(resolve => setTimeout(resolve, ms))) {
        if (typeof chrome.tabs?.query !== 'function' || typeof chrome.tabs?.remove !== 'function') return 0;
        let tabs;
        try {
            tabs = await chrome.tabs.query({});
        } catch {
            return 0;
        }
        const ids = (Array.isArray(tabs) ? tabs : []).filter(tab => isExtensionPage(chrome, tab)).map(tab => tab.id);
        await Promise.all(ids.map(id => Promise.resolve().then(() => chrome.tabs.remove(id)).catch(() => {})));
        if (ids.length > 0) await wait(250);
        return ids.length;
    }

    /** MediaPlayerService reads the port from storage when it was given no address. */
    async function syncPlayerPort(chrome, state) {
        const port = state?.components?.[PLAYER_ID]?.port;
        if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
        const stored = await chrome.storage.local.get([PORT_KEY]);
        if (stored[PORT_KEY] === port) return false;
        await chrome.storage.local.set({ [PORT_KEY]: port });
        return true;
    }

    /**
     * After an update from 1.7.0 or older: the user's choices move into the
     * client, and the old updater's state, journal and alarms go away. It looks
     * at every start of the worker, so it reads names only: a page that woke the
     * worker waits behind a read of the whole storage.
     */
    async function migrateLegacyUpdater(chrome, client) {
        const [names, { [LEGACY_SETTINGS_KEY]: settings }] = await Promise.all([
            chrome.storage.local.getKeys(),
            chrome.storage.local.get([LEGACY_SETTINGS_KEY])
        ]);
        if (settings?.autoUpdateEnabled === false) await client.run({ command: 'setAutoUpdate', value: false });
        if (settings?.componentAutoUpdateEnabled?.[PLAYER_ID] === false)
            await client.run({ command: 'setComponentAutoUpdate', componentId: PLAYER_ID, value: false });
        const stale = names.filter(key => key === LEGACY_STATE_KEY || key === LEGACY_SETTINGS_KEY
            || key.startsWith(LEGACY_DIAGNOSTIC_PREFIX));
        if (stale.length > 0) await chrome.storage.local.remove(stale);
        if (typeof chrome.alarms?.clear === 'function')
            await Promise.all(LEGACY_ALARMS.map(name => Promise.resolve().then(() => chrome.alarms.clear(name)).catch(() => false)));
        return stale.length;
    }

    /**
     * Call while the worker script is evaluated: the client registers its
     * alarm, install and message listeners in attach().
     */
    function start({ hub = global.ExtensionHubClient, chrome = global.chrome, channel = global.MOVIELIST_HUB_CHANNEL } = {}) {
        if (typeof hub?.createHubClient !== 'function') {
            console.error('[Update] The Extension Hub client is missing; updates are off in this build.');
            return null;
        }
        // Until the old settings are read, nothing starts: an automatic update
        // the user had turned off must not slip in during the first pass.
        let legacyRead = false;
        const busyReasons = async () => (legacyRead ? playbackReasons(chrome) : [REASONS.starting]);
        const client = hub.createHubClient({
            productId: PRODUCT_ID,
            hostName: HOST_NAME,
            enabled: channel === 'release',
            busyReasons,
            componentBusyReasons: busyReasons,
            beforeUpdate: async () => { await closeExtensionPages(chrome); },
            releasesRepository: RELEASES_REPOSITORY
        });
        client.attach();

        const stateKey = hub.HUB_STATE_KEY;
        const portFailed = (error) => console.warn('[Update] Could not save the media player port:', error);
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes[stateKey]?.newValue) void syncPlayerPort(chrome, changes[stateKey].newValue).catch(portFailed);
        });
        void chrome.storage.local.get([stateKey]).then(stored => syncPlayerPort(chrome, stored[stateKey])).catch(portFailed);

        void migrateLegacyUpdater(chrome, client)
            .catch(error => console.warn('[Update] Could not read the settings of the previous updater:', error))
            .finally(() => { legacyRead = true; });
        return client;
    }

    const api = { start, playbackReasons, closeExtensionPages, syncPlayerPort, migrateLegacyUpdater, REASONS, PLAYER_ID };
    global.HubUpdates = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(globalThis));
