// HubUpdateView.js: what the settings pane, the popup banner and the Extension
// Hub prompt say about each state of the Extension Hub client, and that every
// text they use exists in both languages.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import {
    describe, reasonList, playbackOnly, ownState, hubProblem, hubPromptReason,
    extensionView, playerView, hubCardView, bannerView, resultView, hubDownload, HUB_STATE_KEY, PLAYER_ID
} from '../src/shared/services/HubUpdateView.js';
import { locales } from '../src/shared/i18n/locales.js';

const require = createRequire(import.meta.url);
const HubUpdates = require('../src/shared/services/HubUpdates.js');
const pick = (locale, key) => key.split('.').reduce((value, part) => value?.[part], locales[locale]);
const ru = key => pick('ru', key) ?? key;
const en = key => pick('en', key) ?? key;

function state(overrides = {}) {
    const { hub, components, ...rest } = overrides;
    return {
        schema: 1, productId: 'movielist', runningVersion: '1.8.0', enabled: true, autoUpdate: true,
        hub: { status: 'ok', version: '2.1.0', latestVersion: '2.1.0', updateAvailable: false, requiredVersion: null, feedError: null, update: null, ...hub },
        connected: true, bindingVerified: true, folderMismatch: false, installedVersion: '1.8.0', diskVersion: '1.8.0',
        latestVersion: '1.8.0', updateAvailable: false, skippedVersion: null, feedError: null, checkedAt: 1, operation: null,
        components: components ?? {
            [PLAYER_ID]: { installed: true, layoutValid: true, version: '0.1.9', status: 'installed', latestVersion: '0.1.9',
                updateAvailable: false, requiredHubVersion: null, catalogError: null, autoUpdate: true, waitingFor: [], operation: null, needsFullSetup: false }
        },
        phase: 'idle', waitingFor: [], releaseWithoutHub: null, error: null, updatedAt: 1,
        ...rest
    };
}
const player = (fields, base = {}) => state({ ...base, components: { [PLAYER_ID]: { ...state().components[PLAYER_ID], ...fields } } });

// ---- small helpers ----
assert.equal(HUB_STATE_KEY, 'extensionHub.state');
const release = 'https://github.com/F1x-hub/ExtensionHub/releases/latest';
assert.equal(hubDownload({ os: 'win', arch: 'x86-64' }).url, `${release}/download/ExtensionHubSetup.exe`);
assert.equal(hubDownload({ os: 'mac', arch: 'arm64' }).url, `${release}/download/ExtensionHub-mac-arm64.zip`);
assert.equal(hubDownload({ os: 'mac', arch: 'arm' }).system, 'mac', 'older Chrome calls Apple silicon arm');
for (const other of [{ os: 'mac', arch: 'x86-64' }, { os: 'linux', arch: 'x86-64' }, undefined])
    assert.deepEqual(hubDownload(other), { system: null, url: release, then: null }, 'no file of the hub runs there');
assert.equal(reasonList(ru, [{ id: 'radio' }, { id: 'playback' }, { id: 'radio' }]), 'играет радио, идёт видео', 'each reason once');
assert.equal(reasonList(en, [{ id: 'future', label: 'Something new' }]), 'Something new', 'an unknown reason keeps its label');
assert.equal(describe(ru, { key: 'settings.updates.state.waiting', values: { version: '1.9.0', reasons: [{ id: 'playback' }] } }),
    'Версия 1.9.0 ждёт, пока закончится: идёт видео.');
assert.equal(describe(ru, null), '');
assert.equal(playbackOnly([{ id: 'radio' }, { id: 'page-silent' }]), true);
assert.equal(playbackOnly([{ id: 'radio' }, { id: 'starting' }]), false, 'a starting worker is never waved through');
assert.equal(playbackOnly([]), false);
assert.equal(ownState(state(), '1.8.0')?.runningVersion, '1.8.0');
assert.equal(ownState(state(), '1.9.0'), null, 'the state of the previous version is not read');
assert.equal(ownState({ schema: 2 }, '1.8.0'), null);
assert.equal(ownState(state(), undefined)?.schema, 1);
for (const id of Object.values(HubUpdates.REASONS).map(reason => reason.id))
    for (const locale of ['ru', 'en']) assert.equal(typeof pick(locale, `settings.updates.reasons.${id}`), 'string', `${locale} reason ${id}`);

// ---- what stands between the extension and the hub ----
assert.equal(hubProblem(state()), null);
assert.equal(hubProblem(null), null);
assert.equal(hubProblem(state({ hub: { status: 'missing' } })), 'missing');
assert.equal(hubProblem(state({ hub: { status: 'forbidden' } })), 'forbidden');
assert.equal(hubProblem(state({ hub: { status: 'failing' } })), 'failing');
assert.equal(hubProblem(state({ hub: { status: 'outdated', updateAvailable: true } })), 'outdated');
assert.equal(hubProblem(state({ hub: { status: 'outdated', updateAvailable: false } })), 'outdated_manual');
assert.equal(hubProblem(state({ hub: { status: 'ok', update: { status: 'downloading', version: '2.2.0' } } })), 'updating');
assert.equal(hubProblem(state({ connected: false })), 'not_connected');
assert.equal(hubProblem(state({ folderMismatch: true })), 'folder_mismatch');
assert.equal(hubProblem(state({ hub: { status: 'unknown' } })), null);
assert.equal(hubPromptReason(state({ hub: { status: 'missing' } }), 'win'), 'missing');

// ---- the extension's own update ----
const view = value => extensionView(value);
assert.deepEqual(view(null).status, { key: 'settings.updates.checking' });
assert.equal(view(state({ hub: { status: 'unknown' } })).canInstall, false);
assert.equal(describe(ru, view(state()).status), 'Установлена последняя версия.');
assert.equal(view(state()).canInstall, true);
assert.equal(view(state()).downloadHub, false);
assert.equal(describe(ru, view(state({ checkedAt: null })).status), ru('settings.updates.state.not_checked'));
assert.equal(describe(ru, view(state({ latestVersion: '1.9.0', updateAvailable: true })).status), 'Доступна версия 1.9.0. Она установится, когда ничего не воспроизводится.');
assert.equal(describe(ru, view(state({ latestVersion: '1.9.0', updateAvailable: true, autoUpdate: false })).status), 'Доступна версия 1.9.0.');
assert.match(describe(ru, view(state({ latestVersion: '1.9.0', updateAvailable: true, waitingFor: [{ id: 'radio' }] })).status), /играет радио/);
{
    const running = view(state({ phase: 'updating', operation: { version: '1.9.0' } }));
    assert.equal(describe(ru, running.status), 'Устанавливаем версию 1.9.0…');
    assert.equal(running.busy, true);
    assert.equal(running.canInstall, false);
}
{
    const restart = view(state({ phase: 'reload_pending', diskVersion: '1.9.0' }));
    assert.equal(restart.installLabel, 'settings.updates.restart_button');
    assert.equal(restart.canInstall, true);
    assert.match(describe(ru, restart.status), /1\.9\.0 установлена/);
}
assert.equal(view(state({ phase: 'needs_hub' })).canInstall, false);
assert.match(describe(ru, view(state({ phase: 'failed', operation: { version: '1.9.0', errorCode: 'SIGNATURE_INVALID' } })).status), /1\.9\.0 \(SIGNATURE_INVALID\)/);
assert.match(describe(ru, view(state({ skippedVersion: '1.9.0' })).status), /откатили/);
assert.match(describe(ru, view(state({ feedError: 'HTTP 503' })).status), /\(HTTP 503\)/);
assert.equal(describe(ru, view(state({ feedError: 'HUB_TOO_OLD' })).status), 'Установлена последняя версия.', 'a hub too old is said by the hub line, not as a failed check');
{
    const readOnly = view(state({ enabled: false }));
    assert.equal(readOnly.canInstall, false);
    assert.deepEqual(readOnly.detail, { key: 'settings.updates.state.read_only' });
}
{
    const missing = view(state({ hub: { status: 'missing', version: null }, components: {}, releaseWithoutHub: { version: '1.9.0' } }));
    assert.equal(missing.downloadHub, true);
    assert.equal(missing.canInstall, false);
    assert.match(describe(ru, missing.status), /не установлен/);
    assert.match(describe(ru, missing.detail), /1\.9\.0/);
    assert.equal(view(state({ hub: { status: 'missing' }, releaseWithoutHub: { version: '1.8.0' } })).detail, null, 'the running version needs no hub notice');
}
assert.equal(view(state({ hub: { status: 'outdated', version: '1.2.2', updateAvailable: false } })).downloadHub, true);
assert.equal(view(state({ hub: { status: 'outdated', version: '2.0.1', updateAvailable: true } })).downloadHub, false, 'a hub that updates itself needs no download');
assert.equal(view(state({ hub: { status: 'failing' } })).downloadHub, false);
assert.equal(view(state({ hub: { update: { status: 'replacing', version: '2.2.0' } } })).busy, true);

// ---- the media player card ----
assert.equal(playerView(null).known, false);
assert.deepEqual(playerView(state({ hub: { status: 'missing' }, components: {} })).status, { key: 'settings.component_updates.status.no_hub' });
assert.equal(playerView(state()).versionText, '0.1.9');
assert.equal(describe(ru, playerView(state()).status), 'Установлена текущая версия.');
assert.equal(playerView(player({ updateAvailable: true, latestVersion: '0.2.0' })).canUpdate, true);
assert.equal(playerView(player({ updateAvailable: true, latestVersion: '0.2.0' }, { enabled: false })).canUpdate, false, 'a read-only build only shows');
assert.equal(playerView(player({ updateAvailable: true, latestVersion: '0.2.0' }, { connected: false })).canUpdate, false);
assert.equal(playerView(player({ updateAvailable: true, latestVersion: '0.2.0', requiredHubVersion: '2.2.0' })).canUpdate, false);
assert.match(describe(ru, playerView(player({ requiredHubVersion: '2.2.0' })).status), /Extension Hub 2\.2\.0/);
{
    const absent = playerView(player({ installed: false, status: 'absent', version: null }));
    assert.equal(absent.versionKey, 'settings.component_updates.not_installed');
    assert.equal(absent.canInstall, true);
    assert.equal(absent.installLabel, 'settings.component_updates.install');
    assert.equal(absent.canUpdate, false);
}
for (const broken of [{ needsFullSetup: true }, { layoutValid: false }, { status: 'installation_invalid' }, { status: 'migration_required' }]) {
    const repair = playerView(player(broken));
    assert.equal(repair.installLabel, 'settings.component_updates.repair', JSON.stringify(broken));
    assert.equal(repair.canInstall, true);
    assert.equal(repair.canUpdate, false);
}
{
    const downloading = playerView(player({ operation: { status: 'downloading', downloadedBytes: 3 * 1048576, totalBytes: 12 * 1048576 } }));
    assert.equal(describe(ru, downloading.status), 'Скачиваем: 3 / 12 МБ (25%)');
    assert.equal(downloading.busy, true);
    assert.equal(downloading.canInstall, false);
}
for (const status of ['queued', 'downloading', 'replacing', 'installing', 'verifying'])
    assert.equal(playerView(player({ operation: { status } })).busy, true, status);
assert.equal(playerView(player({ operation: { status: 'failed', errorCode: 'X', version: '0.2.0' } })).canDismiss, true);
assert.equal(playerView(player({ operation: { status: 'recovery_required' } })).canInstall, true, 'an interrupted update is repaired by a full install');
assert.match(describe(ru, playerView(player({ catalogError: 'SIGNATURE_INVALID' })).status), /SIGNATURE_INVALID/);
assert.equal(playerView(player({ autoUpdate: false })).autoChecked, false);
assert.equal(playerView(player({}, { enabled: false })).autoEnabled, false);

// ---- the Extension Hub card ----
assert.equal(hubCardView(null).canUpdate, false);
assert.equal(hubCardView(state()).versionText, '2.1.0');
assert.equal(describe(ru, hubCardView(state()).status), 'Установлена текущая версия.');
assert.equal(hubCardView(state({ hub: { version: '2.0.1', updateAvailable: true, latestVersion: '2.1.0' } })).canUpdate, true);
assert.equal(hubCardView(state({ enabled: false, hub: { version: '2.0.1', updateAvailable: true } })).canUpdate, false);
assert.equal(hubCardView(state({ hub: { status: 'missing', version: null } })).download, true);
assert.equal(hubCardView(state({ hub: { status: 'missing', version: null } })).versionKey, 'settings.component_updates.not_installed');
assert.equal(hubCardView(state({ hub: { status: 'failing' } })).download, false);
assert.equal(hubCardView(state({ hub: { status: 'outdated', version: '1.2.2', updateAvailable: false } })).download, true);
assert.equal(hubCardView(state({ hub: { status: 'outdated', version: '2.0.1', updateAvailable: true } })).canUpdate, true);
assert.equal(hubCardView(state({ hub: { update: { status: 'verifying', version: '2.2.0' } } })).busy, true);
assert.match(describe(ru, hubCardView(state({ hub: { update: { status: 'failed', version: '2.2.0', errorCode: 'E' } } })).status), /2\.2\.0 \(E\)/);

// ---- the popup banner ----
assert.equal(bannerView(null), null);
assert.equal(bannerView(state()), null, 'nothing to say when current');
assert.deepEqual(bannerView(state({ latestVersion: '1.9.0', updateAvailable: true })),
    { version: '1.9.0', status: { key: 'popup.update.ready' }, action: 'update', label: 'popup.update.btn', disabled: false });
assert.equal(bannerView(state({ latestVersion: '1.9.0', updateAvailable: true, enabled: false })).disabled, true);
assert.equal(bannerView(state({ phase: 'reload_pending', diskVersion: '1.9.0' })).action, 'reload');
assert.equal(bannerView(state({ phase: 'updating', operation: { version: '1.9.0' } })).disabled, true);
assert.equal(bannerView(state({ phase: 'needs_hub' })).hideButton, true);
assert.equal(bannerView(state({ phase: 'failed', latestVersion: '1.9.0' })).label, 'popup.update.retry');
assert.equal(bannerView(state({ phase: 'failed', latestVersion: '' })), null);
assert.equal(bannerView(state({ hub: { status: 'missing' }, releaseWithoutHub: { version: '1.9.0' } })).action, 'download');
assert.equal(bannerView(state({ hub: { status: 'missing' }, releaseWithoutHub: null })), null, 'no release, no nagging');
assert.equal(bannerView(state({ hub: { status: 'outdated', updateAvailable: false, requiredVersion: '2.1.0' } })).version, '2.1.0');
assert.equal(bannerView(state({ hub: { status: 'outdated', updateAvailable: true }, latestVersion: '1.9.0', updateAvailable: true })), null, 'the hub updates itself first');
assert.equal(bannerView(state({ connected: false, latestVersion: '1.9.0', updateAvailable: true })), null);

// ---- what a manual command came to ----
assert.equal(describe(ru, resultView({ ok: true, state: state({ phase: 'updating', operation: { version: '1.9.0' } }) })), 'Установка версии 1.9.0 запущена.');
assert.match(describe(ru, resultView({ ok: true, state: state({ phase: 'reload_pending', diskVersion: '1.9.0' }) })), /1\.9\.0 готова/);
assert.equal(describe(ru, resultView({ ok: true, state: state() })), ru('settings.updates.install_latest_up_to_date'));
assert.equal(describe(ru, resultView({ ok: false, code: 'BUSY', reasons: [{ id: 'playback' }] })), ru('settings.updates.install_latest_declined'));
assert.match(describe(ru, resultView({ ok: false, code: 'BUSY', reasons: [{ id: 'starting' }] })), /расширение запускается/);
assert.match(describe(ru, resultView({ ok: false, code: 'SOMETHING_NEW' })), /\(SOMETHING_NEW\)/);
assert.match(describe(ru, resultView(null)), /\(—\)/);
for (const code of ['NOTHING_TO_DO', 'HUB_MISSING', 'HUB_FORBIDDEN', 'HUB_FAILING', 'HUB_OUTDATED', 'HUB_UPDATING', 'NOT_CONNECTED', 'FOLDER_NOT_LOADED', 'READ_ONLY', 'UPDATE_IN_PROGRESS'])
    assert.notEqual(resultView({ ok: false, code }).key, 'settings.updates.install_latest_failed', `${code} has its own text`);

// ---- every text exists in both languages ----
const blocks = ['settings.updates', 'settings.component_updates', 'popup.update'];
const flatten = (value, prefix) => (typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, child]) => flatten(child, `${prefix}.${key}`))
    : [prefix]);
for (const block of blocks) {
    assert.deepEqual(flatten(pick('en', block), block).sort(), flatten(pick('ru', block), block).sort(), `${block}: en and ru have the same keys`);
}
const sources = ['src/shared/services/HubUpdateView.js', 'src/pages/settings/UpdatesPane.js', 'src/popup/popup.js', 'src/pages/settings/settings.js',
    'src/pages/settings/settings.html', 'src/popup/popup.html', 'src/shared/components/HubPrompt.js'].map(file => fs.readFileSync(file, 'utf8')).join('\n');
const literal = [...sources.matchAll(/['"`]((?:settings\.(?:updates|component_updates)|popup\.update)\.[A-Za-z_.-]*[A-Za-z_])['"`]/g)].map(match => match[1]);
const dynamic = [
    ...['missing', 'forbidden', 'failing', 'outdated', 'outdated_manual', 'updating', 'not_connected', 'folder_mismatch'].map(id => `settings.updates.hub.${id}`),
    ...['queued', 'downloading', 'replacing', 'installing', 'verifying', 'succeeded', 'failed', 'recovery_required', 'dismissed'].map(id => `settings.component_updates.status.${id}`),
    ...['missing', 'forbidden', 'failing'].map(id => `settings.component_updates.status.hub_${id}`)
];
assert.ok(literal.length > 40, 'the scan finds the keys');
for (const key of new Set([...literal, ...dynamic]))
    for (const locale of ['ru', 'en']) assert.equal(typeof pick(locale, key), 'string', `${locale}: ${key}`);

// ---- the pages load the client, not UpdateService ----
const popup = fs.readFileSync('src/popup/popup.js', 'utf8');
assert.match(popup, /from '\.\.\/shared\/services\/HubUpdateView\.js'/);
assert.ok(!popup.includes('GET_UPDATE_STATE') && !popup.includes('UpdateService'));
assert.match(popup, /updateBannerSnooze/, 'Close hides one version for a day');
const settings = fs.readFileSync('src/pages/settings/settings.js', 'utf8');
assert.match(settings, /bindUpdatesPane\(\{ confirmPlayback: showPlaybackUpdateDialog, lastState: copy\.hub, onRefused: tellRefusal \}\)/);
assert.ok(!settings.includes('UpdateService') && !settings.includes('extension_update_'));
console.log('hubUpdateView.test.mjs passed: hub problems, extension/player/hub/banner views, command results, en/ru texts, page wiring');
