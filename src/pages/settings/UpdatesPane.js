import { i18n } from '../../shared/i18n/I18n.js';
import {
    describe, extensionView, hubCardView, hubDownload, playerView, playbackOnly, resultView, PLAYER_ID
} from '../../shared/services/HubUpdateView.js';

// The Updates pane of the settings page. It reads the state the Extension Hub
// client keeps (hub/hub-client.js, loaded as a classic script before this
// module) and sends it commands; the client in the service worker does the
// work.

const hubClient = () => globalThis.ExtensionHubClient;

/** Saves the automatic update setting; throws when the client refused or did not answer. */
export async function saveAutoUpdate(value, hub = hubClient()) {
    if (!hub) throw new Error('Extension Hub client is not loaded');
    const result = await hub.sendHubCommand({ command: 'setAutoUpdate', value: value === true });
    if (!result?.ok) throw new Error(result?.message || result?.code || 'setAutoUpdate failed');
}

/**
 * @param {object} [options.lastState] - what the page showed last: drawn at once, until the kept state is read
 * @param {(answer: object) => void} [options.onRefused] - the switch of automatic updates was not taken and is back
 */
export function bindUpdatesPane({
    lastState = null,
    onRefused = () => {},
    document = globalThis.document,
    hub = hubClient(),
    locale = i18n,
    confirmPlayback = async () => false,
    openUrl = url => globalThis.chrome?.tabs?.create({ url }),
    platformInfo = async () => globalThis.chrome?.runtime?.getPlatformInfo?.()
} = {}) {
    const byId = id => document.getElementById(id);
    const status = byId('extensionUpdateStatus');
    const setupButton = byId('extensionUpdateSetupBtn');
    const installButton = byId('extensionUpdateInstallBtn');
    const logsButton = byId('extensionUpdateLogsBtn');
    const detail = byId('extensionUpdateInstallStatus');
    const checkButton = byId('componentUpdatesCheckBtn');
    const actionStatus = byId('componentUpdatesStatus');
    const autoToggle = byId('extensionAutoUpdateToggle');
    const hubCard = document.querySelector('.component-update-card[data-component-id="updater"]');
    const playerCard = document.querySelector(`.component-update-card[data-component-id="${PLAYER_ID}"]`);
    if (!status || !hub) return { getState: () => null, dispose() {} };

    const t = key => locale.get(key);
    let state = lastState?.schema === 1 ? lastState : null;
    let isCopy = Boolean(state);
    /** The switch of automatic updates as pressed, until the client has answered. */
    let wantedAuto = null;
    let autoTurn = 0;
    let busy = false;
    let download = hubDownload();
    let result = null;
    let componentMessage = null;
    let live = true;

    // A command's reply can arrive after a newer state from storage: keep the newer one.
    const take = next => {
        if (!next || typeof next !== 'object' || next.schema !== 1) return;
        if (state && !isCopy && (Number(next.updatedAt) || 0) < (Number(state.updatedAt) || 0)) return;
        state = next;
        isCopy = false;
    };

    async function send(command) {
        try {
            const answer = await hub.sendHubCommand(command);
            take(answer?.state);
            return answer;
        } catch (error) {
            return { ok: false, code: 'WORKER_SILENT', message: String(error?.message || error) };
        }
    }

    // A refusal for playback can be waved through after a warning.
    async function sendConfirmed(command, version) {
        const answer = await send(command);
        if (answer.ok || answer.code !== 'BUSY' || !playbackOnly(answer.reasons)) return answer;
        if (!await confirmPlayback(version)) return answer;
        return send({ ...command, force: true });
    }

    function setVersion(card, view) {
        const element = card?.querySelector('[data-component-version]');
        if (element) element.textContent = view.versionText || t(view.versionKey);
    }

    function render() {
        if (!live) return;
        const extension = extensionView(state);
        status.textContent = describe(t, extension.status);
        if (setupButton) {
            setupButton.hidden = !extension.downloadHub;
            setupButton.textContent = t('settings.updates.download_hub_button');
        }
        if (installButton) {
            installButton.textContent = t(extension.installLabel);
            installButton.disabled = busy || !extension.canInstall;
        }
        if (logsButton) logsButton.disabled = busy;
        if (autoToggle) autoToggle.checked = wantedAuto ?? state?.autoUpdate !== false;
        if (detail) {
            const line = result || extension.detail;
            detail.hidden = !line;
            detail.textContent = describe(t, line);
        }
        if (checkButton) checkButton.disabled = busy || !state;
        if (actionStatus) actionStatus.textContent = describe(t, componentMessage);

        if (hubCard) {
            const view = hubCardView(state);
            setVersion(hubCard, view);
            const line = hubCard.querySelector('[data-component-status]');
            if (line) line.textContent = describe(t, view.status);
            const apply = hubCard.querySelector('[data-component-apply]');
            if (apply) apply.disabled = busy || view.busy || !view.canUpdate;
            const setup = hubCard.querySelector('[data-component-setup]');
            if (setup) {
                setup.hidden = !view.download;
                setup.href = download.url;
            }
            hubCard.setAttribute('aria-busy', String(busy || view.busy));
        }

        if (playerCard) {
            const view = playerView(state);
            setVersion(playerCard, view);
            const line = playerCard.querySelector('[data-component-status]');
            if (line) line.textContent = describe(t, view.status);
            const note = playerCard.querySelector('[data-component-note]');
            if (note) {
                note.hidden = !view.note;
                note.textContent = describe(t, view.note);
            }
            const install = playerCard.querySelector('[data-component-install]');
            if (install) {
                install.hidden = !view.canInstall;
                install.disabled = busy;
                install.textContent = t(view.installLabel);
            }
            const apply = playerCard.querySelector('[data-component-apply]');
            if (apply) {
                apply.hidden = view.canInstall;
                apply.disabled = busy || !view.canUpdate;
            }
            const dismiss = playerCard.querySelector('[data-component-dismiss]');
            if (dismiss) {
                dismiss.hidden = !view.canDismiss;
                dismiss.disabled = busy;
            }
            const auto = playerCard.querySelector('[data-component-auto]');
            if (auto) {
                auto.checked = view.autoChecked;
                auto.disabled = busy || !view.autoEnabled;
            }
            playerCard.setAttribute('aria-busy', String(busy || view.busy));
        }
    }

    async function act(task) {
        if (busy) return;
        busy = true;
        render();
        try {
            await task();
        } finally {
            busy = false;
            render();
        }
    }

    function componentFailure(answer) {
        if (answer.ok) return null;
        if (answer.code === 'BUSY' && playbackOnly(answer.reasons)) return { key: 'settings.updates.install_latest_declined' };
        return { key: 'settings.component_updates.action_failed_with', values: { reason: describe(t, resultView(answer)) } };
    }

    installButton?.addEventListener('click', () => act(async () => {
        result = { key: 'settings.updates.install_latest_preparing' };
        render();
        let answer = await send({ command: 'check' });
        if (answer.ok) {
            const current = answer.state;
            const restart = current?.phase === 'reload_pending';
            if (restart || current?.updateAvailable) {
                const version = restart ? current.diskVersion : current.latestVersion;
                answer = await sendConfirmed({ command: restart ? 'reload' : 'update' }, version);
            }
        }
        result = resultView(answer);
    }));

    setupButton?.addEventListener('click', () => {
        openUrl(download.url);
        result = download.then;
        render();
    });
    hubCard?.querySelector('[data-component-setup]')?.addEventListener('click', () => {
        componentMessage = download.then;
        render();
    });

    autoToggle?.addEventListener('change', async () => {
        autoTurn += 1;
        const turn = autoTurn;
        wantedAuto = autoToggle.checked;
        const answer = await send({ command: 'setAutoUpdate', value: wantedAuto });
        // Pressed again meanwhile: that answer decides.
        if (turn !== autoTurn) return;
        wantedAuto = null;
        if (!answer?.ok) onRefused(answer);
        render();
    });

    logsButton?.addEventListener('click', () => act(async () => {
        const answer = await send({ command: 'report' });
        if (!answer?.ok || typeof answer.report !== 'string') {
            result = resultView(answer);
            return;
        }
        const url = URL.createObjectURL(new Blob([answer.report], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `MovieList-update-log-${Date.now()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }));

    checkButton?.addEventListener('click', () => act(async () => {
        componentMessage = { key: 'settings.component_updates.checking' };
        render();
        componentMessage = componentFailure(await send({ command: 'check' }));
    }));

    hubCard?.querySelector('[data-component-apply]')?.addEventListener('click', () => act(async () => {
        componentMessage = { key: 'settings.component_updates.applying' };
        render();
        componentMessage = componentFailure(await send({ command: 'updateHub' }));
    }));

    const componentAction = command => () => act(async () => {
        componentMessage = { key: 'settings.component_updates.applying' };
        render();
        const version = state?.components?.[PLAYER_ID]?.latestVersion || '';
        componentMessage = componentFailure(await sendConfirmed({ ...command, componentId: PLAYER_ID }, version));
    });
    playerCard?.querySelector('[data-component-apply]')?.addEventListener('click', componentAction({ command: 'updateComponent' }));
    playerCard?.querySelector('[data-component-install]')?.addEventListener('click', componentAction({ command: 'updateComponent', install: true }));
    playerCard?.querySelector('[data-component-dismiss]')?.addEventListener('click', componentAction({ command: 'dismissComponent' }));
    playerCard?.querySelector('[data-component-auto]')?.addEventListener('change', event => {
        const value = event.currentTarget.checked;
        void act(async () => {
            componentMessage = { key: 'settings.component_updates.saving_preference' };
            render();
            componentMessage = componentFailure(await send({ command: 'setComponentAutoUpdate', componentId: PLAYER_ID, value }));
        });
    });

    async function refresh() {
        try {
            const kept = await hub.readHubState();
            if (isCopy) state = null;
            isCopy = false;
            take(kept);
        } catch {
            // The pane keeps saying it is asking Extension Hub.
        }
        render();
        // Wakes the worker; its first pass writes a fresh state.
        void send({ command: 'state' }).then(render);
    }

    const stopWatching = hub.watchHubState(next => {
        take(next);
        render();
    });
    const stopLocale = locale.onLocaleChange?.(render);
    const onPageShow = event => {
        if (!event.persisted) return;
        live = true;
        void refresh();
    };
    const onPageHide = () => { live = false; };
    globalThis.addEventListener?.('pageshow', onPageShow);
    globalThis.addEventListener?.('pagehide', onPageHide);
    render();
    void refresh();
    void platformInfo().then(info => {
        download = hubDownload(info);
        render();
    }, () => {});

    return {
        render,
        refresh,
        getState: () => state,
        dispose() {
            live = false;
            stopWatching?.();
            stopLocale?.();
            globalThis.removeEventListener?.('pageshow', onPageShow);
            globalThis.removeEventListener?.('pagehide', onPageHide);
        }
    };
}
