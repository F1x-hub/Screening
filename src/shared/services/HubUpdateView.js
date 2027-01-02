// What the pages say about updates. Pure functions over the state the Extension
// Hub client keeps in chrome.storage.local (hub/hub-client.d.ts, HubState):
// each returns i18n keys with their values, so the settings pane, the popup
// banner and the Extension Hub prompt word the same state the same way, and
// tests can check every state without a browser.

export const PLAYER_ID = 'mediaPlayerSuite';
export const HUB_STATE_KEY = 'extensionHub.state';
const HUB_RELEASE = 'https://github.com/F1x-hub/ExtensionHub/releases/latest';

const COMPONENT_RUNNING = new Set(['queued', 'downloading', 'replacing', 'installing', 'verifying']);
const HUB_UPDATE_RUNNING = new Set(['queued', 'downloading', 'replacing', 'verifying']);
// Reasons a person can wave through: something plays or a page cannot say it is free.
const PLAYBACK_REASONS = new Set(['radio', 'playback', 'page-silent', 'busy-check-failed']);

const say = (key, values) => (values ? { key, values } : { key });

/**
 * Where this computer gets Extension Hub, and the text that says what to do with
 * the file. `system` is null where no file of the hub runs: the address is then
 * the page of the release.
 * @param {chrome.runtime.PlatformInfo} [info] - of chrome.runtime.getPlatformInfo()
 */
export function hubDownload({ os, arch } = {}) {
    if (os === 'win') return { system: 'win', url: `${HUB_RELEASE}/download/ExtensionHubSetup.exe`, then: say('hub_prompt.after_download') };
    if (os === 'mac' && /^arm/.test(arch)) return { system: 'mac', url: `${HUB_RELEASE}/download/ExtensionHub-mac-arm64.zip`, then: say('hub_prompt.after_download_mac') };
    return { system: null, url: HUB_RELEASE, then: null };
}

/** The text of a descriptor; lists of busy reasons are translated and joined. */
export function describe(t, descriptor) {
    if (!descriptor) return '';
    let value = t(descriptor.key);
    for (const [name, raw] of Object.entries(descriptor.values || {})) {
        const replacement = Array.isArray(raw) ? reasonList(t, raw) : String(raw ?? '');
        value = value.split(`{${name}}`).join(replacement);
    }
    return value;
}

/** "radio is playing, a video is playing": each reason once, in the page's language. */
export function reasonList(t, reasons) {
    const seen = new Set();
    const texts = [];
    for (const reason of Array.isArray(reasons) ? reasons : []) {
        const id = String(reason?.id || '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const key = `settings.updates.reasons.${id}`;
        const translated = t(key);
        texts.push(translated !== key ? translated : String(reason.label || id));
    }
    return texts.join(', ');
}

/** True when every reason is one a person may override after a warning. */
export function playbackOnly(reasons) {
    return Array.isArray(reasons) && reasons.length > 0 && reasons.every(reason => PLAYBACK_REASONS.has(reason?.id));
}

/** The state of this version only: right after a reload storage may still hold the previous one. */
export function ownState(value, runningVersion) {
    if (!value || typeof value !== 'object' || value.schema !== 1) return null;
    if (runningVersion && value.runningVersion !== runningVersion) return null;
    return value;
}

function hubUpdateRuns(state) {
    return HUB_UPDATE_RUNNING.has(state?.hub?.update?.status);
}

/**
 * What stands between this extension and Extension Hub, or null when they
 * work together: missing, forbidden, failing, outdated (the hub updates
 * itself), outdated_manual (only a new download helps), updating,
 * not_connected, folder_mismatch.
 */
export function hubProblem(state) {
    const hub = state?.hub;
    if (!hub) return null;
    if (hubUpdateRuns(state)) return 'updating';
    switch (hub.status) {
        case 'missing': return 'missing';
        case 'forbidden': return 'forbidden';
        case 'failing': return 'failing';
        case 'outdated': return hub.updateAvailable ? 'outdated' : 'outdated_manual';
        case 'ok': break;
        default: return null;
    }
    if (state.connected === false) return 'not_connected';
    if (state.folderMismatch === true) return 'folder_mismatch';
    return null;
}

/** The Extension Hub prompt on full pages: 'missing', 'outdated' or null; only where the hub runs (`system` of hubDownload). */
export function hubPromptReason(state, system) {
    if (!system) return null;
    const problem = hubProblem(state);
    if (problem === 'missing' || problem === 'forbidden') return 'missing';
    if (problem === 'outdated_manual') return 'outdated';
    return null;
}

function hubProblemText(state, problem) {
    const hub = state.hub || {};
    if (problem === 'updating') return say('settings.updates.hub.updating', { version: hub.update?.version || hub.latestVersion || '' });
    if (problem === 'outdated') return say('settings.updates.hub.outdated', { version: hub.version || '' });
    return say(`settings.updates.hub.${problem}`);
}

/** The extension's own update, for the settings pane. */
export function extensionView(state) {
    const view = {
        status: say('settings.updates.checking'),
        detail: null,
        downloadHub: false,
        canInstall: false,
        installLabel: 'settings.updates.install_latest_button',
        busy: false
    };
    if (!state || state.hub?.status === 'unknown') return view;
    const problem = hubProblem(state);
    view.downloadHub = ['missing', 'forbidden', 'outdated_manual'].includes(problem);
    const version = state.latestVersion || '';

    if (problem) {
        view.status = hubProblemText(state, problem);
        view.busy = problem === 'updating';
        const release = state.releaseWithoutHub?.version;
        if (problem === 'missing' && release && release !== state.runningVersion)
            view.detail = say('settings.updates.state.release_without_hub', { version: release });
        else if (!state.enabled) view.detail = say('settings.updates.state.read_only');
        return view;
    }

    view.canInstall = state.enabled === true;
    if (!state.enabled) view.detail = say('settings.updates.state.read_only');

    switch (state.phase) {
        case 'updating':
            view.status = say('settings.updates.state.updating', { version: state.operation?.version || version });
            view.canInstall = false;
            view.busy = true;
            return view;
        case 'reload_pending':
            view.status = state.waitingFor?.length
                ? say('settings.updates.state.waiting', { version: state.diskVersion || version, reasons: state.waitingFor })
                : say('settings.updates.state.reload_pending', { version: state.diskVersion || version });
            view.installLabel = 'settings.updates.restart_button';
            return view;
        case 'needs_hub':
            view.status = say('settings.updates.state.needs_hub');
            view.canInstall = false;
            return view;
        case 'failed':
            view.status = say('settings.updates.state.failed', {
                version: state.operation?.version || version,
                code: state.operation?.errorCode || state.error?.code || '—'
            });
            return view;
        default:
            break;
    }

    if (state.updateAvailable && version) {
        view.status = state.waitingFor?.length
            ? say('settings.updates.state.waiting', { version, reasons: state.waitingFor })
            : say(state.autoUpdate && state.enabled ? 'settings.updates.state.available_auto' : 'settings.updates.state.available', { version });
    } else if (state.skippedVersion) {
        view.status = say('settings.updates.state.skipped', { version: state.skippedVersion });
    } else if (state.feedError && state.feedError !== 'HUB_TOO_OLD') {
        view.status = say('settings.updates.state.check_failed', { code: state.feedError });
    } else if (state.checkedAt) {
        view.status = say('settings.updates.state.up_to_date');
    } else {
        view.status = say('settings.updates.state.not_checked');
    }
    return view;
}

function componentOperationText(operation, latestVersion) {
    const status = operation?.status;
    if (status === 'downloading' && operation.totalBytes > 0 && operation.downloadedBytes >= 0) {
        const megabytes = bytes => Math.round(bytes / 1024 / 1024);
        const percent = Math.min(100, Math.floor(operation.downloadedBytes / operation.totalBytes * 100));
        return say('settings.component_updates.status.downloading_progress', {
            done: megabytes(operation.downloadedBytes), total: megabytes(operation.totalBytes), percent
        });
    }
    if (status === 'failed')
        return say('settings.component_updates.status.failed', { code: operation.errorCode || '—', version: operation.version || latestVersion || '' });
    return say(`settings.component_updates.status.${status}`);
}

/** The media player card. */
export function playerView(state) {
    const component = state?.components?.[PLAYER_ID] || null;
    const ready = Boolean(state?.enabled) && hubProblem(state) === null;
    const view = {
        known: Boolean(component),
        versionKey: 'settings.component_updates.unknown_version',
        versionText: '',
        status: say('settings.component_updates.status.unknown'),
        note: null,
        canUpdate: false,
        canInstall: false,
        installLabel: 'settings.component_updates.install',
        canDismiss: false,
        autoChecked: component ? component.autoUpdate !== false : true,
        autoEnabled: Boolean(state?.enabled),
        busy: false
    };
    if (!component) {
        // The hub describes the player only while it answers this extension.
        if (state && hubProblem(state)) view.status = say('settings.component_updates.status.no_hub');
        return view;
    }

    const absent = component.installed === false || component.status === 'absent';
    if (absent) view.versionKey = 'settings.component_updates.not_installed';
    else if (component.version) view.versionText = component.version;

    const operation = component.operation;
    const running = COMPONENT_RUNNING.has(operation?.status);
    view.busy = running;
    view.canDismiss = ready && (operation?.status === 'failed' || operation?.status === 'recovery_required');

    if (running) {
        view.status = componentOperationText(operation, component.latestVersion);
    } else if (operation?.status === 'recovery_required') {
        view.status = say('settings.component_updates.status.recovery_required');
    } else if (operation?.status === 'failed') {
        view.status = componentOperationText(operation, component.latestVersion);
    } else if (absent) {
        view.status = say('settings.component_updates.status.absent');
    } else if (component.requiredHubVersion) {
        view.status = say('settings.component_updates.status.hub_required', { version: component.requiredHubVersion });
    } else if (component.updateAvailable && component.latestVersion) {
        view.status = component.waitingFor?.length
            ? say('settings.component_updates.status.waiting', { version: component.latestVersion, reasons: component.waitingFor })
            : say('settings.component_updates.status.available', { version: component.latestVersion });
    } else if (component.catalogError) {
        view.status = say('settings.component_updates.catalog_failed', { code: component.catalogError });
    } else if (component.latestVersion) {
        view.status = say('settings.component_updates.status.up_to_date');
    }

    const repair = !absent && (component.needsFullSetup || component.layoutValid === false
        || ['installation_invalid', 'migration_required'].includes(component.status) || operation?.status === 'recovery_required');
    if (absent) view.note = say('settings.component_updates.absent_hint');
    else if (repair) view.note = say('settings.component_updates.repair_hint');

    const blocked = !ready || running || Boolean(component.requiredHubVersion);
    view.canInstall = !blocked && (absent || repair) && Boolean(component.latestVersion);
    view.installLabel = absent ? 'settings.component_updates.install' : 'settings.component_updates.repair';
    view.canUpdate = !blocked && !absent && !repair && component.updateAvailable === true;
    return view;
}

/** The Extension Hub card. */
export function hubCardView(state) {
    const hub = state?.hub || null;
    const view = {
        versionKey: 'settings.component_updates.unknown_version',
        versionText: '',
        status: say('settings.component_updates.status.unknown'),
        canUpdate: false,
        download: false,
        busy: false
    };
    if (!hub) return view;
    if (hub.status === 'missing') view.versionKey = 'settings.component_updates.not_installed';
    else if (hub.version) view.versionText = hub.version;

    const update = hub.update;
    if (HUB_UPDATE_RUNNING.has(update?.status)) {
        view.status = say('settings.component_updates.status.hub_updating', { version: update.version || hub.latestVersion || '' });
        view.busy = true;
        return view;
    }
    switch (hub.status) {
        case 'missing':
        case 'forbidden':
        case 'failing':
            view.status = say(`settings.component_updates.status.hub_${hub.status}`);
            view.download = hub.status !== 'failing';
            return view;
        case 'outdated':
            view.status = say('settings.component_updates.status.outdated', { version: hub.version || '' });
            view.download = !hub.updateAvailable;
            break;
        case 'ok':
            if (update?.status === 'failed')
                view.status = say('settings.component_updates.status.hub_failed', { version: update.version || '', code: update.errorCode || '—' });
            else if (hub.updateAvailable && hub.latestVersion)
                view.status = say('settings.component_updates.status.available', { version: hub.latestVersion });
            else if (hub.version)
                view.status = say('settings.component_updates.status.up_to_date');
            break;
        default:
            return view;
    }
    view.canUpdate = Boolean(state.enabled) && hub.updateAvailable === true;
    return view;
}

/**
 * The popup banner, or null when there is nothing to say. `action` is what the
 * button does: update, reload, download (Extension Hub) or none.
 */
export function bannerView(state) {
    if (!state) return null;
    const problem = hubProblem(state);
    const release = state.releaseWithoutHub?.version;
    if (problem === 'missing' || problem === 'forbidden' || problem === 'outdated_manual') {
        const version = problem === 'missing' ? release : state.hub?.requiredVersion || state.latestVersion;
        if (!version || version === state.runningVersion) return null;
        return { version, status: say('popup.update.get_hub'), action: 'download', label: 'popup.update.download_hub', disabled: false };
    }
    if (problem) return null;
    const version = state.latestVersion || '';
    switch (state.phase) {
        case 'updating':
            return { version: state.operation?.version || version, status: say('popup.update.installing'), action: 'none', label: 'popup.update.btn', disabled: true };
        case 'reload_pending':
            return { version: state.diskVersion || version, status: say('popup.update.restart_needed'), action: 'reload', label: 'popup.update.restart', disabled: !state.enabled };
        case 'needs_hub':
            return { version: state.operation?.version || version, status: say('popup.update.needs_hub'), action: 'none', label: 'popup.update.btn', disabled: true, hideButton: true };
        case 'failed':
            if (!version) return null;
            return { version, status: say('popup.update.failed'), action: 'update', label: 'popup.update.retry', disabled: !state.enabled };
        default:
            break;
    }
    if (!state.updateAvailable || !version) return null;
    return {
        version,
        status: state.waitingFor?.length ? say('popup.update.waiting', { reasons: state.waitingFor }) : say('popup.update.ready'),
        action: 'update',
        label: 'popup.update.btn',
        disabled: !state.enabled
    };
}

/** What a manual command came to, for the line under the buttons. */
export function resultView(result) {
    if (!result) return say('settings.updates.install_latest_failed', { code: '—' });
    const state = result.state || null;
    if (result.ok) {
        if (state?.phase === 'updating')
            return say('settings.updates.install_latest_started', { version: state.operation?.version || state.latestVersion || '' });
        if (state?.phase === 'reload_pending')
            return say('settings.updates.install_latest_restarting', { version: state.diskVersion || state.latestVersion || '' });
        return say('settings.updates.install_latest_up_to_date');
    }
    switch (result.code) {
        case 'NOTHING_TO_DO': return say('settings.updates.install_latest_up_to_date');
        case 'BUSY':
            return playbackOnly(result.reasons)
                ? say('settings.updates.install_latest_declined')
                : say('settings.updates.install_latest_waiting', { reasons: result.reasons || [] });
        case 'HUB_MISSING': return say('settings.updates.hub.missing');
        case 'HUB_FORBIDDEN': return say('settings.updates.hub.forbidden');
        case 'HUB_FAILING': return say('settings.updates.hub.failing');
        case 'HUB_OUTDATED': return say('settings.updates.hub.outdated_manual');
        case 'HUB_UPDATING': return say('settings.updates.hub.updating', { version: state?.hub?.update?.version || '' });
        case 'NOT_CONNECTED': return say('settings.updates.hub.not_connected');
        case 'FOLDER_NOT_LOADED': return say('settings.updates.hub.folder_mismatch');
        case 'READ_ONLY': return say('settings.updates.state.read_only');
        case 'UPDATE_IN_PROGRESS': return say('settings.updates.install_latest_in_progress');
        default: return say('settings.updates.install_latest_failed', { code: result.code || '—' });
    }
}
