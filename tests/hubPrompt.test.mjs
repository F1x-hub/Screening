import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

globalThis.chrome = { storage: { sync: { get: async () => ({}) } } };
globalThis.Utils = { removeAfterExit: node => node.remove() };
const { HubPrompt } = await import('../src/shared/components/HubPrompt.js');
const { hubPromptReason } = await import('../src/shared/services/HubUpdateView.js');
const { locales } = await import('../src/shared/i18n/locales.js');

const windows = 'win';
// What the Extension Hub client writes under extensionHub.state (hub/hub-client.d.ts).
const hubState = (status, hub = {}, extra = {}) => ({
    schema: 1, productId: 'movielist', runningVersion: '1.8.0', enabled: true, connected: true, folderMismatch: false,
    hub: { status, version: status === 'missing' ? null : '2.1.0', latestVersion: '2.1.0', updateAvailable: false, requiredVersion: null, update: null, ...hub },
    ...extra
});
assert.equal(hubPromptReason(hubState('missing'), windows), 'missing');
assert.equal(hubPromptReason(hubState('forbidden'), windows), 'missing');
assert.equal(hubPromptReason(hubState('failing'), windows), null, 'a hub that does not answer for a moment never prompts');
assert.equal(hubPromptReason(hubState('outdated', { version: '1.2.2' }), windows), 'outdated', 'a hub that cannot update itself needs a download');
assert.equal(hubPromptReason(hubState('outdated', { version: '2.0.1', updateAvailable: true }), windows), null, 'a hub that updates itself needs nothing');
assert.equal(hubPromptReason(hubState('ok'), windows), null);
assert.equal(hubPromptReason(hubState('ok', {}, { connected: false }), windows), null, 'connecting the folder is said on the settings page');
assert.equal(hubPromptReason(hubState('unknown'), windows), null, 'no host check yet means no prompt');
assert.equal(hubPromptReason(null, windows), null);
assert.equal(hubPromptReason(hubState('missing'), 'mac'), 'missing');
assert.equal(hubPromptReason(hubState('missing'), null), null, 'no prompt where the hub does not run');

function environment(state, { path = '/src/pages/home/home.html', prompt, now = 1_000_000, version, info = { os: 'win', arch: 'x86-64' } } = {}) {
    const dom = new JSDOM('<body></body>', { url: `https://extension.test${path}` });
    const data = { 'extensionHub.state': state, ...(prompt ? { hubPromptV1: prompt } : {}) };
    const listeners = new Set();
    const chrome = { storage: {
        local: {
            async get(keys) { return Object.fromEntries(keys.map(key => [key, data[key]])); },
            async set(values) {
                Object.assign(data, values);
                const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
                listeners.forEach(listener => listener(changes, 'local'));
            }
        },
        onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) }
    }, runtime: { getPlatformInfo: async () => info, ...(version ? { getManifest: () => ({ version }) } : {}) } };
    const locale = { get: key => key.split('.').reduce((value, part) => value?.[part], locales.ru) };
    const hub = new HubPrompt({ document: dom.window.document, chrome, locale, now: () => now });
    return { dom, data, hub, document: dom.window.document };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const missing = environment(hubState('missing'));
await missing.hub.start();
const root = missing.document.querySelector('.hub-prompt');
assert(root, 'a missing host shows the prompt');
assert.equal(root.getAttribute('role'), 'region', 'the prompt is a non-modal region, never a blocking dialog');
assert.equal(root.querySelector('.hub-prompt__title').textContent, 'Установите Extension Hub');
assert.equal(root.querySelector('.hub-prompt__download').getAttribute('href'),
    'https://github.com/F1x-hub/ExtensionHub/releases/latest/download/ExtensionHubSetup.exe');
root.querySelector('.hub-prompt__download').dispatchEvent(new missing.dom.window.MouseEvent('click', { cancelable: true }));
await settle();
assert(missing.document.querySelector('.hub-prompt'), 'download instructions stay visible after the click');
assert.match(missing.document.querySelector('.hub-prompt__text').textContent, /ExtensionHubSetup\.exe/);
assert.equal(missing.data.hubPromptV1.reason, 'missing');
missing.document.querySelector('.hub-prompt__later').click();
assert.equal(missing.document.querySelector('.hub-prompt'), null, 'Close removes the instructions');

const mac = environment(hubState('missing'), { info: { os: 'mac', arch: 'arm64' } });
await mac.hub.start();
const macLink = mac.document.querySelector('.hub-prompt__download');
assert.match(macLink.getAttribute('href'), /\/ExtensionHub-mac-arm64\.zip$/);
macLink.dispatchEvent(new mac.dom.window.MouseEvent('click', { cancelable: true }));
assert.match(mac.document.querySelector('.hub-prompt__text').textContent, /«Всё равно открыть»/, 'a Mac needs its own way past the first refusal');
const intelMac = environment(hubState('missing'), { info: { os: 'mac', arch: 'x86-64' } });
await intelMac.hub.start();
assert.equal(intelMac.document.querySelector('.hub-prompt'), null, 'there is no hub for an Intel Mac');

const later = environment(hubState('outdated', { version: '1.2.2' }));
await later.hub.start();
assert.equal(later.document.querySelector('.hub-prompt__title').textContent, 'Обновите Extension Hub');
later.document.querySelector('.hub-prompt__later').click();
await settle();
assert.equal(later.document.querySelector('.hub-prompt'), null);
assert.equal(later.data.hubPromptV1.until, 1_000_000 + 7 * 24 * 60 * 60 * 1000, 'Later snoozes for a week');

const snoozed = environment(hubState('missing'), { prompt: { reason: 'missing', until: 2_000_000 } });
await snoozed.hub.start();
assert.equal(snoozed.document.querySelector('.hub-prompt'), null, 'a snoozed reason stays hidden');
const changedReason = environment(hubState('outdated', { version: '1.2.2' }), { prompt: { reason: 'missing', until: 2_000_000 } });
await changedReason.hub.start();
assert(changedReason.document.querySelector('.hub-prompt'), 'a different reason is not covered by an older snooze');

const fixed = environment(hubState('missing'));
await fixed.hub.start();
await fixed.hub.chrome.storage.local.set({ 'extensionHub.state': hubState('ok') });
await settle();
assert.equal(fixed.document.querySelector('.hub-prompt'), null, 'the prompt disappears once the hub connects');

const popup = environment(hubState('missing'), { path: '/src/popup/popup.html' });
await popup.hub.start();
assert.equal(popup.document.querySelector('.hub-prompt'), null, 'the popup never shows the prompt');

// Right after an update storage may still hold the state the previous version wrote.
const previous = environment(hubState('missing', {}, { runningVersion: '1.7.0' }), { version: '1.8.0' });
await previous.hub.start();
assert.equal(previous.document.querySelector('.hub-prompt'), null, 'the state of another version is ignored');
const own = environment(hubState('missing'), { version: '1.8.0' });
await own.hub.start();
assert(own.document.querySelector('.hub-prompt'), 'the state of this version is read');

const navigation = fs.readFileSync('src/shared/components/Navigation.js', 'utf8');
assert(navigation.includes("import('./HubPrompt.js')"), 'extension pages load the prompt through Navigation');
assert(!fs.readFileSync('src/popup/popup.js', 'utf8').includes('HubPrompt'));
for (const locale of ['ru', 'en']) {
    for (const key of ['missing_title', 'missing_text', 'outdated_title', 'outdated_text', 'download', 'later', 'close', 'after_download', 'after_download_mac'])
        assert.equal(typeof locales[locale].hub_prompt[key], 'string', `${locale}.hub_prompt.${key}`);
}
console.log('hubPrompt.test.mjs passed: missing/outdated detection from the Extension Hub client state, transient failures ignored, other versions ignored, non-modal region, download link, weekly snooze, live dismissal and popup exclusion');
