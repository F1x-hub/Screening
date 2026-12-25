import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import '../src/shared/services/WhatsNewService.js';
import { WhatsNewDialog, canShowWhatsNew } from '../src/shared/components/WhatsNewDialog.js';
import { locales } from '../src/shared/i18n/locales.js';
import { bindWhatsNewSettings } from '../src/shared/components/WhatsNewSettings.js';
import '../src/shared/services/WhatsNewPlaybackService.js';
import gate from '../scripts/validate-whats-new.cjs';

globalThis.Utils = { removeAfterExit: node => node.remove() };
const Service = globalThis.WhatsNewService;
const highlight = id => ({ id, title: { ru: `Заголовок ${id}`, en: `Title ${id}` }, text: { ru: 'Описание', en: 'Description' } });
const entry = (version, count = 3) => ({ id: version, version, date: '2026-10-10', highlights: Array.from({ length: count }, (_, i) => highlight(String(i))) });
function store(initial = {}) {
    const data = structuredClone(initial), listeners = new Set();
    return {
        data, listeners, writes: 0,
        async get(key) { return { [key]: structuredClone(data[key]) }; },
        async set(patch) {
            this.writes++;
            Object.assign(data, structuredClone(patch));
            for (const listener of [...listeners]) listener(Object.fromEntries(Object.entries(patch).map(([key, newValue]) => [key, { newValue }])), 'local');
        }
    };
}
const make = (storage, version = '1.3.6', entries = [entry('1.3.6')]) => new Service({ storage, version, entries });
assert(Service.compare('1.3.9', '1.3.10') < 0);
assert.equal(Service.compare('1.3.5', '1.3.5.0'), 0);
assert(Service.compare('1.3.5.1', '1.3.5') > 0);
assert.throws(() => Service.compare('next', '1.3.5'));

for (const [details, baseline] of [
    [{ reason: 'install' }, '1.3.6'],
    [{ reason: 'update', previousVersion: '1.3.5' }, '1.3.5'],
    [{ reason: 'update', previousVersion: '1.3.6' }, '1.3.6'],
    [{ reason: 'update', previousVersion: '1.3.7' }, '1.3.6']
]) {
    const storage = store(), service = make(storage);
    await service.observeInstallation(details);
    assert.equal(storage.data.whatsNewV1.seenVersion, baseline);
    assert.equal((await service.pending()).entries.length, baseline === '1.3.5' ? 1 : 0);
}
const fresh = store();
assert.equal((await make(fresh).pending()).entries.length, 0);
assert.equal(fresh.data.whatsNewV1.seenVersion, '1.3.6');
const old = store({ whatsNewV1: { seenVersion: '1.0.0' } });
const skippedEvent = make(old);
assert.equal((await skippedEvent.pending()).entries.length, 1);
assert.equal(old.data.whatsNewV1.seenVersion, '1.0.0', 'opening without ack never marks seen');
await skippedEvent.observeInstallation({ reason: 'update', previousVersion: '1.3.5' });
assert.equal(old.data.whatsNewV1.seenVersion, '1.0.0');
const downgraded = store({ whatsNewV1: { seenVersion: '1.3.7' } });
assert.equal((await make(downgraded).pending()).entries.length, 0);
await make(downgraded).acknowledge();
assert.equal(downgraded.data.whatsNewV1.seenVersion, '1.3.7');
const silent = make(old, '1.3.6', [{ ...entry('1.3.6', 0), skipAnnouncement: true }]);
assert.equal((await silent.pending()).entries.length, 0);
assert.equal(old.data.whatsNewV1.seenVersion, '1.3.6');
const versions = [entry('1.3.8'), { ...entry('next'), draft: true }, entry('1.3.6', 6), entry('1.3.5', 6), entry('1.3.4'), entry('1.3.3')];
const historyStore = store({ whatsNewV1: { seenVersion: '1.0.0' } });
const history = make(historyStore, '1.3.6', versions);
const selection = await history.pending();
assert.equal(selection.entries.length, 4);
assert.equal(selection.entries.reduce((n, release) => n + release.highlights.length, 0), 18, 'automatic history no longer truncates highlights');
assert.equal(history.history().length, 4);
assert.equal(history.history({ preview: true })[0].version, 'next');
const complete = await make(historyStore, '1.3.6', versions.map(release => release.draft ? release : { ...release, highlights: release.highlights.slice(0, 3) })).pending();
assert.equal(complete.entries.length, 4);

gate.validateCurrent();
const actualCatalog = gate.readCatalog('src/shared/config/whatsNew.js');
const currentInstallation = store({ whatsNewV1: { seenVersion: '1.3.5' } });
assert.equal((await make(currentInstallation, '1.3.5', actualCatalog).pending()).entries.length, 0, 'adding 1.3.5 history never announces it again');
assert.equal(currentInstallation.writes, 0);
assert.equal(make(currentInstallation, '1.3.5', actualCatalog).history().length, 3);
const releaseInstallation = store();
const releaseService = make(releaseInstallation, '1.3.6', actualCatalog);
await releaseService.observeInstallation({ reason: 'update', previousVersion: '1.3.5' });
const releaseAnnouncement = await releaseService.pending();
assert.equal(releaseAnnouncement.entries[0].version, '1.3.6');
assert.equal(releaseAnnouncement.entries[0].highlights.length, 6);
assert(!releaseAnnouncement.entries.some(release => release.draft));
await releaseService.acknowledge();
assert.equal((await releaseService.pending()).entries.length, 0, 'acknowledged 1.3.6 never announces again');
gate.validate([entry('1.3.6')], '1.3.6');
gate.validate([{ ...entry('1.3.6', 0), skipAnnouncement: true }], '1.3.6');
assert.throws(() => gate.validate([entry('1.3.7')], '1.3.6'), /exact/);
assert.throws(() => gate.validate([{ ...entry('next'), draft: true }], '1.3.6'), /exact/);
assert.throws(() => gate.validate([entry('1.3.6'), entry('1.3.6')], '1.3.6'), /Duplicate/);
assert.throws(() => gate.validate([entry('1.3.5'), entry('1.3.6')], '1.3.6'), /newest/);
assert.throws(() => gate.validate([{ ...entry('1.3.6'), date: '2026-02-30' }], '1.3.6'), /date/);
assert.throws(() => gate.validate([entry('1.3.6', 2)], '1.3.6'), /3–6/);
const missingEn = entry('1.3.6'); missingEn.highlights[0].text.en = '';
assert.throws(() => gate.validate([missingEn], '1.3.6'), /localized/);

function environment(storage, url = 'https://extension.test/src/pages/home/home.html') {
    const dom = new JSDOM('<button id="trigger">Open</button>', { url, pretendToBeVisual: true });
    const localeListeners = new Set();
    const locale = { currentLocale: 'ru', locales, onLocaleChange(fn) { localeListeners.add(fn); return () => localeListeners.delete(fn); } };
    const chrome = { runtime: { sendMessage: async () => ({ safe: true }) }, storage: { onChanged: {
        addListener: fn => storage.listeners.add(fn), removeListener: fn => storage.listeners.delete(fn)
    } } };
    const service = make(storage);
    return { dom, document: dom.window.document, locale, chrome, localeListeners,
        dialog: new WhatsNewDialog({ service, document: dom.window.document, chrome, locale }) };
}
const shared = store({ whatsNewV1: { seenVersion: '1.3.5' } });
const hung = environment(store({whatsNewV1:{seenVersion:'1.3.5'}}));
let completeProbe;
hung.chrome.runtime.sendMessage = () => new Promise(resolve => { completeProbe = resolve; });
hung.dialog.playbackTimeoutMs = 30;
const autoAttempt = hung.dialog.open();
await new Promise(resolve => setImmediate(resolve));
assert.equal(hung.dialog.opening, true);
await hung.dialog.open({manual:true});
assert(hung.dialog.root, 'manual opening bypasses a pending automatic attempt');
const manualRoot = hung.dialog.root;
completeProbe({safe:true}); await autoAttempt;
assert.equal(hung.dialog.root, manualRoot, 'stale automatic response cannot replace the manual dialog');
await hung.dialog.close(false);
const timed = environment(store({whatsNewV1:{seenVersion:'1.3.5'}}));
timed.dialog.playbackTimeoutMs = 20;
timed.chrome.runtime.sendMessage = () => new Promise(() => {});
await timed.dialog.open();
assert.equal(timed.dialog.opening, false);
assert.equal(timed.dialog.root, null);
timed.chrome.runtime.sendMessage = async () => ({safe:true});
await timed.dialog.open(); assert(timed.dialog.root, 'next automatic attempt works after timeout');
await timed.dialog.close(false);
const renderFailure = environment(store());
renderFailure.dialog.render = () => { throw new Error('render failed'); };
const originalError = console.error; console.error = () => {};
try {
    await assert.rejects(renderFailure.dialog.open({manual:true}), /render failed/);
    assert.equal(renderFailure.dialog.opening, false);
    assert.equal(renderFailure.dialog.root, null);
} finally { console.error = originalError; }
const probes = [];
const playbackChrome = {runtime:{getURL:()=> 'chrome-extension://self/',sendMessage: (_message, callback) => callback({isPlaying:false})},
    offscreen:{hasDocument:async()=>false}, tabs:{query:async()=>[
        {id:1,url:'chrome-extension://self/src/pages/movie-details/movie-details.html',status:'complete'},
        {id:2,url:'https://silent.test',status:'complete'},
        {id:3,url:'https://discarded.test',status:'complete',discarded:true},
        {id:4,url:'https://loading.test',status:'loading'},
        {id:5,url:'chrome://settings',status:'complete'}
    ],sendMessage:id=>probes.push(id)}};
const started = Date.now();
assert.deepEqual(await globalThis.WhatsNewPlaybackService.inspect(playbackChrome, 1, {timeoutMs:50,probeTimeoutMs:20}), {safe:false});
assert(Date.now()-started < 300, 'silent tab has a bounded background response');
assert.deepEqual(probes,[2], 'sender, discarded, loading and non-web tabs are excluded');
playbackChrome.tabs.query = () => new Promise(() => {});
assert.deepEqual(await globalThis.WhatsNewPlaybackService.inspect(playbackChrome, 1, {timeoutMs:20}), {safe:false});
playbackChrome.tabs.query = async () => [{id:2,url:'https://normal.test',status:'complete'}];
playbackChrome.tabs.sendMessage = (_id,_message,callback) => callback({isPlaying:false});
assert.deepEqual(await globalThis.WhatsNewPlaybackService.inspect(playbackChrome, 1), {safe:true});
playbackChrome.tabs.sendMessage = (_id,_message,callback) => callback({isPlaying:true});
assert.deepEqual(await globalThis.WhatsNewPlaybackService.inspect(playbackChrome, 1), {safe:false});
playbackChrome.tabs.query = async () => [];
playbackChrome.offscreen.hasDocument = async () => true;
playbackChrome.runtime.sendMessage = (_message,callback) => callback({isPlaying:true});
assert.deepEqual(await globalThis.WhatsNewPlaybackService.inspect(playbackChrome, 1), {safe:false});
const first = environment(shared), second = environment(shared);
first.document.querySelector('#trigger').focus();
await first.dialog.open(); await second.dialog.open();
assert(first.dialog.root && second.dialog.root, 'multiple surfaces may show independently');
assert.equal(first.dialog.root.getAttribute('role'), 'dialog');
assert.equal(first.document.activeElement.dataset.whatsNew, 'done');
const press = (env, key, shiftKey = false) => env.document.activeElement.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
press(first, 'Tab'); assert.equal(first.document.activeElement.dataset.whatsNew, 'close');
press(first, 'Tab', true); assert.equal(first.document.activeElement.dataset.whatsNew, 'done');
const body = first.dialog.root.querySelector('.whats-new-body'); body.scrollTop = 27;
first.locale.currentLocale = 'en';
for (const listener of first.localeListeners) listener('en');
assert(first.dialog.root.textContent.includes('What’s new'));
assert(first.dialog.root.textContent.includes('Version 1.3.6'));
assert.equal(first.dialog.root.querySelector('.whats-new-body').scrollTop, 27);
for (const listener of shared.listeners) listener({ language: { newValue: 'ru' } }, 'sync');
assert(first.dialog.root.textContent.includes('Версия 1.3.6'));
first.dialog.render('unknown'); assert(first.dialog.root.textContent.includes('Title 0'));
press(first, 'Escape');
await new Promise(resolve => setImmediate(resolve));
assert.equal(shared.data.whatsNewV1.seenVersion, '1.3.6');
assert.equal(first.dialog.root, null); assert.equal(second.dialog.root, null);
assert.equal(first.document.activeElement.id, 'trigger');
assert.equal(shared.listeners.size, 0);

const accordionStore = store({ whatsNewV1: { seenVersion: '1.2.2' } });
const accordion = environment(accordionStore);
accordion.dialog.service.entries = [
    { ...entry('1.3.0', 0), skipAnnouncement: true },
    ...Array.from({ length: 12 }, (_, index) => entry(`1.2.${12 - index}`))
];
await accordion.dialog.open({ manual: true });
let toggles = accordion.dialog.root.querySelectorAll('.whats-new-version-toggle');
assert.equal(toggles.length, 10);
assert.equal(toggles[0].getAttribute('aria-expanded'), 'true');
assert([...toggles].slice(1).every(toggle => toggle.getAttribute('aria-expanded') === 'false'));
assert.equal(accordion.dialog.root.querySelectorAll('.whats-new-version-new').length, 9);
assert(accordion.dialog.root.textContent.includes('10 октября 2026'));
assert.equal(accordion.dialog.root.querySelector('.whats-new-version-date').textContent, '· 10 октября 2026');
assert(!accordion.dialog.root.textContent.includes('Версия 1.3.0'), 'empty skip entries stay out of history');
for (const toggle of toggles) {
    const panel = accordion.document.getElementById(toggle.getAttribute('aria-controls'));
    assert.equal(panel.getAttribute('role'), 'region');
    assert.equal(panel.getAttribute('aria-labelledby'), toggle.id);
    assert.equal(panel.inert, toggle.getAttribute('aria-expanded') === 'false');
}
toggles[0].focus(); press(accordion, 'Enter');
assert.equal(toggles[0].getAttribute('aria-expanded'), 'false');
press(accordion, ' '); assert.equal(toggles[0].getAttribute('aria-expanded'), 'true');
toggles[1].click(); assert.equal(toggles[1].getAttribute('aria-expanded'), 'true', 'multiple panels may stay open');
accordion.dialog.render('en');
toggles = accordion.dialog.root.querySelectorAll('.whats-new-version-toggle');
assert.equal(toggles[1].getAttribute('aria-expanded'), 'true', 'language changes preserve accordion state');
assert(accordion.dialog.root.textContent.includes('October 10, 2026'));
assert(accordion.dialog.root.querySelector('.whats-new-version-new').textContent.includes('New'));
accordion.dialog.root.querySelector('[data-whats-new="more"]').click();
toggles = accordion.dialog.root.querySelectorAll('.whats-new-version-toggle');
assert.equal(toggles.length, 12);
assert.equal(toggles[10].getAttribute('aria-expanded'), 'false');
assert.equal(accordion.dialog.root.querySelector('[data-whats-new="more"]'), null);
assert.equal(accordion.document.activeElement, toggles[10]);
assert.equal(accordion.dialog.root.querySelector('[data-whats-new="history"]'), null);
await accordion.dialog.close(false);

const unfinishedStore = store({ whatsNewV1: { seenVersion: '1.3.5' } });
const unfinished = environment(unfinishedStore);
await unfinished.dialog.open(); unfinished.dom.window.dispatchEvent(new unfinished.dom.window.Event('pagehide'));
assert.equal(unfinishedStore.data.whatsNewV1.seenVersion, '1.3.5');
await unfinished.dialog.open(); assert(unfinished.dialog.root); await unfinished.dialog.close(false);
for (const path of ['admin/admin.html', 'options/options.html', 'offscreen/offscreen.html']) {
    const env = environment(unfinishedStore, `https://extension.test/src/pages/${path}`);
    await env.dialog.open(); assert.equal(env.dialog.root, null);
}
const blocked = environment(unfinishedStore);
blocked.document.body.append(blocked.document.createElement('div'));
blocked.document.body.lastChild.setAttribute('role', 'dialog');
assert(!canShowWhatsNew(blocked.document, blocked.document.location.pathname));
await blocked.dialog.open(); assert.equal(blocked.dialog.root, null);
blocked.document.body.lastChild.remove();
const hiddenParent = blocked.document.createElement('div');
hiddenParent.style.display = 'none';
hiddenParent.innerHTML = '<div role="dialog"></div>';
blocked.document.body.append(hiddenParent);
assert(canShowWhatsNew(blocked.document, blocked.document.location.pathname), 'a dialog inside a closed surface cannot block release notes');
hiddenParent.remove();
Object.defineProperty(blocked.document, 'fullscreenElement', { value: blocked.document.body, configurable: true });
await blocked.dialog.open(); assert.equal(blocked.dialog.root, null);
Object.defineProperty(blocked.document, 'fullscreenElement', { value: null });
blocked.chrome.runtime.sendMessage = async () => ({ safe: false });
await blocked.dialog.open(); assert.equal(blocked.dialog.root, null);

const previewStore = store(), preview = environment(previewStore, 'https://extension.test/src/pages/settings/settings.html?whatsNewPreview=draft');
assert(!canShowWhatsNew(preview.document, preview.document.location.pathname), 'draft preview cannot initialize automatic acknowledgement');
preview.dialog.service.entries = versions;
await preview.dialog.open({ manual: true, preview: true });
assert(preview.dialog.root.textContent.includes('Черновик следующей версии'));
assert.equal(preview.dialog.root.querySelectorAll('.whats-new-version-toggle').length, 5, 'preview includes published history below the draft');
await preview.dialog.close(true); assert.equal(previewStore.writes, 0);
const manual = environment(downgraded);
await manual.dialog.open({ manual: true }); await manual.dialog.close(true);
assert.equal(downgraded.data.whatsNewV1.seenVersion, '1.3.7');

const broken = environment({ ...store(), async get() { throw new Error('storage unavailable'); } });
const originalWarn = console.warn; console.warn = () => {};
try { await broken.dialog.open(); assert.equal(broken.dialog.root, null); } finally { console.warn = originalWarn; }
const backdrop = environment(unfinishedStore); await backdrop.dialog.open();
assert.equal(backdrop.dialog.root.tabIndex, -1, 'a press on the text keeps the focus, and with it Esc, in the window');
backdrop.dialog.root.click(); assert(backdrop.dialog.root, 'a press that began inside the window does not close it');
backdrop.dialog.root.dispatchEvent(new backdrop.document.defaultView.MouseEvent('mousedown')); await new Promise(resolve => setImmediate(resolve));
assert.equal(backdrop.dialog.root, null);
assert.equal(unfinishedStore.data.whatsNewV1.seenVersion, '1.3.6');

const css = fs.readFileSync('src/shared/styles/components.css', 'utf8');
assert(css.includes('max-height: min(680px, calc(100dvh - 24px))'));
assert(/\.whats-new-body\s*\{[^}]*overflow-y: auto/.test(css));
assert(css.includes('var(--ui-color-surface)') && css.includes('var(--ui-color-content)'));
assert(css.includes('grid-template-rows: 0fr') && css.includes('grid-template-rows: 1fr'));
assert(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.whats-new-version-panel, \.whats-new-version-chevron \{ transition: none;/s.test(css));
const popup = fs.readFileSync('src/popup/popup.js', 'utf8');
assert(!popup.includes('WhatsNewDialog'), 'release notes must not open automatically in the popup');
const popupDom = new JSDOM('', { url: 'https://extension.test/src/popup/popup.html' });
assert.equal(canShowWhatsNew(popupDom.window.document, popupDom.window.location.pathname), false,
    'the popup is excluded even if a future script imports the dialog');
const settings = fs.readFileSync('src/pages/settings/settings.js', 'utf8');
assert(settings.includes("get('whatsNewPreview') === 'draft'"));
const settingsDom = new JSDOM(fs.readFileSync('src/pages/settings/settings.html', 'utf8'));
const settingsButton = settingsDom.window.document.getElementById('whatsNewButton');
assert(settingsButton.closest('#pane-updates .updates-settings-section'));
assert.equal(settingsDom.window.document.querySelectorAll('#whatsNewButton').length, 1);
const settingsStore = store({ whatsNewV1: { seenVersion: '1.3.5' } });
const settingsService = make(settingsStore);
let settingsOpened = 0;
const disposeSettings = bindWhatsNewSettings({ document: settingsDom.window.document,
    chrome: {storage:{onChanged:{addListener: fn => settingsStore.listeners.add(fn), removeListener: fn => settingsStore.listeners.delete(fn)}}},
    service: settingsService, openDialog: () => settingsOpened++ });
await new Promise(resolve => setImmediate(resolve));
const settingsBadge = settingsDom.window.document.getElementById('whatsNewBadge');
assert.equal(settingsBadge.hidden, false);
assert.equal(settingsStore.writes, 0, 'badge detection must not acknowledge');
settingsButton.click(); assert.equal(settingsOpened, 1);
await settingsService.acknowledge();
await new Promise(resolve => setImmediate(resolve));
assert.equal(settingsBadge.hidden, true, 'acknowledgement hides badge through storage change');
assert.equal(await make(store()).hasUnseenRelease(), false, 'missing baseline stays quiet without writes');
assert.equal(await make(store({whatsNewV1:{seenVersion:'1.3.6'}})).hasUnseenRelease(), false);
assert.equal(await make(store({whatsNewV1:{seenVersion:'1.3.7'}})).hasUnseenRelease(), false);
assert.equal(await make(store({whatsNewV1:{seenVersion:'1.3.5'}}), '1.3.6', [{...entry('next'),draft:true},entry('1.3.7')]).hasUnseenRelease(), false);
disposeSettings(); assert.equal(settingsStore.listeners.size, 0);
assert.equal(locales.ru.whats_new.open_button, 'Открыть');
assert.equal(locales.en.whats_new.open_button, 'Open');
// The notes are text; the only markup is our own icons.
assert.deepEqual(fs.readFileSync('src/shared/components/WhatsNewDialog.js', 'utf8').match(/^.*innerHTML.*$/gm).map(line => line.trim()), [
    "close.innerHTML = globalThis.Icons?.CLOSE || '×';", "chevron.innerHTML = globalThis.Icons?.CHEVRON_RIGHT || '›';"
]);
const background = fs.readFileSync('src/background/background.js', 'utf8');
assert(background.includes('observeInstallation(details)'), 'the installed version is recorded for What\'s New');
assert(!background.includes('UpdateService'), 'the Extension Hub client confirms installs, not the old updater');
assert(background.includes('WhatsNewPlaybackService.inspect(chrome, sender.tab?.id).then(sendResponse)'));
assert(fs.readFileSync('scripts/package-release.js', 'utf8').indexOf('validateCurrent()') < fs.readFileSync('scripts/package-release.js', 'utf8').indexOf("run('npm'"));
console.log('WhatsNew service, dialog, localization, preview and release contracts passed');
