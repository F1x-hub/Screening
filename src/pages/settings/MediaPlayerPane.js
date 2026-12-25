import { i18n } from '../../shared/i18n/I18n.js';
import { repaint, repaintRows } from '../../shared/utils/repaint.js';

// The MediaPlayer section of Settings. What the extension keeps of it, on or off and the checked
// installation, is part of the page's SettingsState. The download folder, how long films stay and
// the Jackett indexers belong to the service on this computer: they are asked from it, changed in it
// at once and never written to browser storage, cloud settings or the setup.

export const MEDIA_PLAYER_SETUP_KEY = 'mediaplayer_setup_v1';

/** Jackett's own names, as its catalogue writes them. */
const JACKETT_CATEGORIES = ['Audio', 'Books', 'Console', 'Movies', 'Other', 'PC', 'TV', 'XXX'];

const say = (key, values) => i18n.get(`settings.${key}`, values);

/** A text of the table, or `fallback` where the table has none under this key. */
function sayOr(key, fallback) {
    const text = i18n.get(`settings.${key}`);
    return text === `settings.${key}` ? fallback : text;
}

const accessName = type => sayOr(`mediaplayer.indexers.access.${type}`, type);
const categoryName = category => sayOr(`mediaplayer.indexers.categories.${category.toLowerCase()}`, category);

/** Only the language: "ru-RU" and "ru-UA" are both Russian for somebody who looks for a site. */
function languageName(code) {
    try {
        const { language } = new Intl.Locale(code);
        return new Intl.DisplayNames([i18n.localeTag], { type: 'language' }).of(language);
    } catch {
        return code;
    }
}

const describeIndexer = ({ language, type }) => [languageName(language), accessName(type)].filter(Boolean);

/** The kept setup with every field in place; one that was never finished still waits for its folder. */
export function normalizeMediaPlayerSetup(value) {
    const source = value && typeof value === 'object' ? value : {};
    const isOn = source.enabled === true;
    const text = field => String(source[field] || '').trim();
    const status = ['ready', 'error'].includes(source.status) ? source.status : 'path_required';
    return {
        ...source,
        enabled: isOn,
        status: isOn ? status : 'disabled',
        installPath: text('installPath'),
        version: text('version'),
        verifiedAt: text('verifiedAt'),
        checks: Array.isArray(source.checks) ? source.checks : [],
        errorCode: text('errorCode')
    };
}

/**
 * @param {object} options
 * @param {import('./SettingsState.js').SettingsState} options.state - holds `mediaPlayerEnabled` and the setup
 * @returns {{ show: () => void, open: () => void, follow: () => void }}
 */
export function bindMediaPlayerPane({ state }) {
    const { MediaPlayerService } = window;
    const service = new MediaPlayerService();
    const byId = id => document.getElementById(id);
    const toggle = byId('mediaPlayerEnabledToggle');
    const setupPanel = byId('mediaPlayerSetupPanel');
    const installPath = byId('mediaPlayerInstallPath');
    const installButton = byId('mediaPlayerChooseFolderBtn');
    const connectButton = byId('mediaPlayerVerifyBtn');
    const setupStatus = byId('mediaPlayerSetupStatus');
    const setupChecks = byId('mediaPlayerSetupChecks');
    const serviceSections = document.querySelectorAll('[data-needs-mediaplayer]');
    const storageBox = byId('mediaPlayerStorage');
    const downloadPath = byId('mediaPlayerDownloadPath');
    const folderButton = byId('mediaPlayerDownloadChooseBtn');
    const folderStatus = byId('mediaPlayerStorageStatus');
    const refusedBox = byId('mediaPlayerRefusedFolder');
    const refusedPath = byId('mediaPlayerRefusedPath');
    const allowButton = byId('mediaPlayerDownloadGrantBtn');
    const giveUpButton = byId('mediaPlayerDownloadCancelBtn');
    const retentionSelect = byId('torrentRetentionDays');
    const retentionStatus = byId('mediaplayerRetentionStatus');
    const indexersStatus = byId('jackettIndexersStatus');
    const indexersList = byId('jackettIndexersList');
    const addButton = byId('jackettIndexerAddBtn');
    const refreshButton = byId('jackettIndexersRefreshBtn');

    /** Everything asked for belongs to a session: switched off, checked anew or left, its answers are not wanted. */
    let session = new AbortController();
    let isOpened = false;
    let isConnecting = false;
    let isAsking = false;
    /** Why the window of Windows did not open. Not kept: the installation is as it was. */
    let problem = null;
    /** What the service answered; null until then. */
    let settings = null;
    let folderNote = null;
    /** A folder the service has no right to write to yet. */
    let refusedFolder = '';
    /** The days chosen here until the service has them. */
    let chosenDays = null;
    let retentionWork = null;
    let retentionNote = null;
    let indexers = null;
    /** Ids of the indexers switched on, as the page shows them. */
    let wanted = new Set();
    let listNote = null;
    /** By id of an indexer: how the last press in its row ended. */
    const rowNotes = new Map();
    /** Buttons at work: 'folder', 'test rutracker'… */
    const busy = new Set();
    let turn = Promise.resolve();

    const setup = () => state.values[MEDIA_PLAYER_SETUP_KEY];
    const isReady = () => state.values.mediaPlayerEnabled && setup().status === 'ready';
    /** A note is asked for its text when it is drawn, so it follows a change of the language. */
    const errorNote = (error, key) => ({ say: () => error?.message || say(key), state: 'error' });

    function restart() {
        session.abort();
        session = new AbortController();
        isConnecting = false;
        isAsking = false;
        problem = null;
        refusedFolder = '';
        chosenDays = null;
        folderNote = null;
        retentionNote = null;
        listNote = null;
        rowNotes.clear();
    }

    function forget() {
        settings = null;
        indexers = null;
        wanted = new Set();
    }

    // ===== What is on the screen =====

    /** The button keeps the focus while it works, so it is not disabled: `run` takes no second press. */
    function showWork(button, isBusy) {
        button.classList.toggle('btn--pending', isBusy);
        button.ariaBusy = isBusy ? 'true' : null;
    }

    function showNote(line, note) {
        line.textContent = note?.say() || '';
        line.dataset.state = note?.state || '';
    }

    function show() {
        const isOn = state.values.mediaPlayerEnabled;
        toggle.checked = isOn;
        setupPanel.hidden = !isOn;
        for (const section of serviceSections) section.hidden = !isReady();
        showSetup();
        showStorage();
        showIndexers();
    }

    function setupNote() {
        const { status, version, errorCode } = setup();
        if (isConnecting) return { say: () => say('mediaplayer.checking') };
        if (problem) return problem;
        if (status === 'error') return { say: () => (errorCode ? MediaPlayerService.errorText(errorCode) : say('mediaplayer.check_failed')), state: 'error' };
        if (status !== 'ready') return { say: () => say('mediaplayer.not_connected') };
        return { say: () => (version ? say('mediaplayer.ready_version', { version }) : say('mediaplayer.ready')), state: 'ready' };
    }

    function showSetup() {
        const { status, checks, installPath: path } = setup();
        installPath.value = path;
        installPath.title = path;
        showWork(installButton, busy.has('install'));
        installButton.disabled = isConnecting;
        showWork(connectButton, isConnecting);
        connectButton.disabled = busy.has('install');
        connectButton.classList.toggle('btn-primary', status !== 'ready');
        connectButton.textContent = say(status === 'ready' ? 'mediaplayer.check_again' : 'mediaplayer.connect');
        showNote(setupStatus, setupNote());
        const escape = Utils.escapeHtml;
        repaint(setupChecks, status !== 'error' || isConnecting ? '' : checks.map(check => `
            <li class="mediaplayer-setup-check" data-status="${escape(check.status || 'pending')}">
                <span>${escape(check.label || check.id || '')}</span>
                <span>${escape(check.message || check.status || '')}</span>
            </li>`).join(''));
    }

    function showStorage() {
        const { storage } = settings || {};
        const isBusy = busy.has('folder') || busy.has('allow');
        storageBox.ariaBusy = String(isBusy || isAsking);
        downloadPath.value = storage?.downloadPath || '';
        downloadPath.title = downloadPath.value;
        downloadPath.placeholder = say(settings || folderNote?.state === 'error'
            ? 'mediaplayer_storage.unavailable_path'
            : 'mediaplayer_storage.loading');
        showWork(folderButton, busy.has('folder'));
        // Allowed, the refused folder is gone while its button still finishes.
        folderButton.disabled = !storage?.supported || (busy.has('allow') && refusedFolder !== '');
        refusedBox.hidden = !refusedFolder;
        refusedPath.textContent = refusedFolder;
        showWork(allowButton, busy.has('allow'));
        allowButton.disabled = busy.has('folder');
        giveUpButton.disabled = isBusy;
        showNote(folderStatus, folderNote || (storage?.supported === false
            ? { say: () => say('mediaplayer_storage.update_required') }
            : null));
        retentionSelect.disabled = !settings;
        // Days the list does not offer leave it blank.
        retentionSelect.value = settings ? String(chosenDays ?? settings.torrentRetentionDays) : '';
        showNote(retentionStatus, retentionNote);
    }

    function indexerRow(indexer) {
        const escape = Utils.escapeHtml;
        const { id, name } = indexer;
        const note = rowNotes.get(id);
        const button = (action, kind = '') => {
            const isBusy = busy.has(`${action} ${id}`);
            const label = say(`mediaplayer.indexers.${action}`);
            return `<button type="button" class="btn btn-sm${kind}${isBusy ? ' btn--pending' : ''}" data-indexer-action="${action}"
                aria-label="${escape(`${label}: ${name}`)}"${isBusy ? ' aria-busy="true"' : ''}>${escape(label)}</button>`;
        };
        return `
            <div class="mediaplayer-indexer-row" role="listitem" data-key="${escape(id)}">
                <label class="toggle-switch">
                    <input type="checkbox" role="switch" data-indexer-switch aria-label="${escape(say('mediaplayer.indexers.use', { name }))}">
                    <span class="toggle-slider"></span>
                </label>
                <div class="mediaplayer-indexer-info">
                    <span class="mediaplayer-indexer-name">${escape(name)}</span>
                    <span class="mediaplayer-indexer-meta" aria-live="polite" data-state="${note?.state || ''}">${escape(note ? note.say() : describeIndexer(indexer).join(' · '))}</span>
                </div>
                <div class="mediaplayer-indexer-actions">${button('test')}${button('configure')}${button('delete', ' btn-danger')}</div>
            </div>`;
    }

    function showIndexers() {
        const list = indexers?.indexers || [];
        showNote(indexersStatus, listNote || {
            say: () => (indexers
                ? say('mediaplayer.indexers.used', { used: wanted.size, total: list.length })
                : say('mediaplayer.indexers.loading'))
        });
        showWork(addButton, busy.has('add'));
        showWork(refreshButton, busy.has('refresh'));
        // The service has no word for "none yet": it only refuses the list, and the first one must be possible.
        addButton.disabled = !indexers && !listNote;
        if (indexers && !list.length) indexersList.dataset.empty = say('mediaplayer.indexers.empty');
        else delete indexersList.dataset.empty;
        repaintRows(indexersList, list.map(indexerRow));
        for (const input of indexersList.querySelectorAll('[data-indexer-switch]')) {
            input.checked = wanted.has(input.closest('[data-key]').dataset.key);
        }
    }

    // ===== The installation =====

    /** Runs what a button started: the button shows it and takes no second press meanwhile. */
    async function run(key, job) {
        if (busy.has(key)) return;
        busy.add(key);
        show();
        try {
            await job(session.signal);
        } finally {
            busy.delete(key);
            show();
        }
    }

    /** A folder chosen by hand is the only one tried; otherwise the kept one and then what the computer reports. */
    async function connect(chosenPath = '') {
        restart();
        const { signal } = session;
        const options = { shouldPersist: () => !signal.aborted };
        const path = chosenPath || setup().installPath;
        const refusal = (error, folder) => ({
            status: 'error',
            installPath: folder,
            errorCode: error?.code || 'setup_verification_failed'
        });
        isConnecting = true;
        show();
        let found = path ? await service.verifyInstallation(path, options).catch(error => refusal(error, path)) : null;
        if (!signal.aborted && !chosenPath && !MediaPlayerService.isSetUp({ ...found, enabled: true })) {
            found = await service.autoConnectInstallation(options).catch(error => found || refusal(error, ''));
        }
        if (signal.aborted) return;
        isConnecting = false;
        await state.change({ [MEDIA_PLAYER_SETUP_KEY]: normalizeMediaPlayerSetup({ ...found, enabled: true }) });
        if (signal.aborted) return;
        if (isReady()) {
            await ask(signal);
            return;
        }
        forget();
        show();
    }

    async function chooseInstallation(signal) {
        problem = null;
        let chosen;
        try {
            chosen = await service.selectInstallFolder();
        } catch (error) {
            // Closing the window changes nothing and is no failure.
            if (!signal.aborted && error?.code !== 'folder_selection_cancelled') problem = errorNote(error, 'mediaplayer.folder_failed');
            return;
        }
        // Not awaited: the button that opened the window has done its work.
        if (!signal.aborted) void connect(chosen.installPath);
    }

    /** Whether MediaPlayer still answers, and then what it keeps itself. */
    async function load() {
        if (!state.values.mediaPlayerEnabled) return;
        if (!MediaPlayerService.isSetUp(setup())) {
            await connect();
            return;
        }
        restart();
        const { signal } = session;
        isAsking = true;
        show();
        const kept = await service.getRuntimeReadiness({ signal, shouldPersist: () => !signal.aborted }).catch(() => null);
        if (signal.aborted) return;
        if (kept) state.follow({ [MEDIA_PLAYER_SETUP_KEY]: kept });
        if (isReady()) {
            await ask(signal);
            return;
        }
        isAsking = false;
        forget();
        show();
    }

    async function ask(signal) {
        isAsking = true;
        show();
        try {
            const answer = await service.getSettings({ signal });
            if (signal.aborted) return;
            settings = answer;
        } catch (error) {
            if (signal.aborted) return;
            settings = null;
            folderNote = { say: () => folderError(error), state: 'error' };
        }
        isAsking = false;
        show();
        await loadIndexers(signal);
    }

    // ===== The folder and the days =====

    const folderError = error => sayOr(
        `mediaplayer_storage.errors.${error?.reason || error?.code}`,
        error?.message || say('mediaplayer_storage.failed')
    );

    function tellFolder(key) {
        folderNote = key ? { say: () => say(`mediaplayer_storage.${key}`) } : null;
        showStorage();
    }

    function tellFolderFailure(error) {
        folderNote = { say: () => `${say('mediaplayer_storage.failed')} ${folderError(error)}`, state: 'error' };
    }

    async function useFolder(path, signal) {
        tellFolder('saving');
        try {
            const { storage } = await service.setDownloadPath(path, { signal });
            if (signal.aborted) return;
            settings = { ...settings, storage };
            refusedFolder = '';
            tellFolder('saved');
        } catch (error) {
            if (signal.aborted) return;
            refusedFolder = error?.reason === 'download_path_permission_denied' ? path : '';
            tellFolderFailure(error);
        }
    }

    async function chooseFolder(signal) {
        tellFolder('choosing');
        let path;
        try {
            ({ downloadPath: path } = await service.chooseDownloadFolder({ signal }));
        } catch (error) {
            if (signal.aborted) return;
            if (error?.code === 'folder_selection_cancelled') tellFolder('');
            else tellFolderFailure(error);
            return;
        }
        if (signal.aborted) return;
        refusedFolder = '';
        if (path === settings.storage.downloadPath) tellFolder('');
        else await useFolder(path, signal);
    }

    async function allowFolder(signal) {
        tellFolder('granting');
        let path;
        try {
            ({ downloadPath: path } = await service.grantDownloadFolderAccess(refusedFolder, { signal }));
        } catch (error) {
            if (!signal.aborted) tellFolderFailure(error);
            return;
        }
        if (signal.aborted) return;
        await useFolder(path, signal);
        // The pressed button is gone with its block.
        if (!signal.aborted && !refusedFolder) folderButton.focus({ preventScroll: true });
    }

    function giveUpFolder() {
        refusedFolder = '';
        tellFolder('');
        folderButton.focus({ preventScroll: true });
    }

    /** The newest choice wins: one still on its way to the service is given up. */
    async function chooseDays() {
        retentionWork?.abort();
        retentionWork = new AbortController();
        const signal = AbortSignal.any([session.signal, retentionWork.signal]);
        chosenDays = Number(retentionSelect.value);
        retentionNote = null;
        showStorage();
        try {
            const { torrentRetentionDays } = await service.updateSettings({ torrentRetentionDays: chosenDays }, { signal });
            if (signal.aborted) return;
            settings = { ...settings, torrentRetentionDays };
        } catch (error) {
            if (signal.aborted) return;
            retentionNote = errorNote(error, 'mediaplayer.keep_failed');
        }
        chosenDays = null;
        showStorage();
    }

    // ===== Jackett's indexers =====

    /** What changes the list goes one after another: every answer is the whole list. */
    function inTurn(job) {
        turn = turn.then(job, job);
        return turn;
    }

    /** A switch pressed after the request was sent stays as pressed: its own request is on the way. */
    function take(answer, asked) {
        const isOn = ({ id }) => (wanted.has(id) !== asked.has(id) ? wanted.has(id) : answer.enabledIds.includes(id));
        wanted = new Set(answer.indexers.filter(isOn).map(({ id }) => id));
        indexers = answer;
    }

    async function loadIndexers(signal) {
        const asked = wanted;
        try {
            const answer = await service.getJackettIndexers();
            if (signal.aborted) return;
            take(answer, asked);
            listNote = null;
        } catch (error) {
            if (signal.aborted) return;
            listNote = error?.code === 'indexers_unavailable'
                ? { say: () => say('mediaplayer.indexers.none'), state: 'error' }
                : errorNote(error, 'mediaplayer.indexers.failed');
        }
        showIndexers();
    }

    const refreshIndexers = signal => inTurn(async () => {
        rowNotes.clear();
        await loadIndexers(signal);
    });

    async function switchIndexer(id, isOn) {
        const { signal } = session;
        const next = new Set(wanted);
        if (isOn) next.add(id);
        else next.delete(id);
        rowNotes.delete(id);
        if (next.size) wanted = next;
        else rowNotes.set(id, { say: () => say('mediaplayer.indexers.keep_one'), state: 'error' });
        showIndexers();
        if (!next.size) return;
        await inTurn(async () => {
            // Several presses in a row leave with the first request.
            const isKnown = indexers?.enabledIds.length === wanted.size && indexers.enabledIds.every(one => wanted.has(one));
            if (signal.aborted || isKnown) return;
            const asked = wanted;
            try {
                const answer = await service.updateJackettIndexers([...asked]);
                if (signal.aborted) return;
                take(answer, asked);
            } catch (error) {
                if (signal.aborted) return;
                const back = new Set(wanted);
                if (indexers.enabledIds.includes(id)) back.add(id);
                else back.delete(id);
                wanted = back;
                rowNotes.set(id, errorNote(error, 'mediaplayer.indexers.switch_failed'));
            }
            showIndexers();
        });
    }

    /** A press in a row: resolves with what `job` returned, undefined when it failed; the row says how. */
    async function runInRow(action, id, job) {
        let result;
        await run(`${action} ${id}`, async signal => {
            rowNotes.delete(id);
            showIndexers();
            try {
                result = await job(signal);
            } catch (error) {
                if (!signal.aborted) rowNotes.set(id, errorNote(error, `mediaplayer.indexers.${action}_failed`));
            }
        });
        return result;
    }

    const rowActions = {
        test: ({ id }) => runInRow('test', id, async () => {
            await service.testJackettIndexer(id);
            rowNotes.set(id, { say: () => say('mediaplayer.indexers.works'), state: 'ready' });
        }),
        async configure({ id, name }) {
            const config = await runInRow('configure', id, () => service.getJackettIndexerConfig(id));
            const updates = config && await showConfigDialog(name, config);
            if (!updates) return;
            await runInRow('configure', id, async () => {
                await service.updateJackettIndexerConfig(id, updates);
                rowNotes.set(id, { say: () => say('mediaplayer.indexers.configured'), state: 'ready' });
            });
        },
        async delete({ id, name }) {
            if (indexers.indexers.length === 1) {
                rowNotes.set(id, { say: () => say('mediaplayer.indexers.delete_last'), state: 'error' });
                showIndexers();
                return;
            }
            const isSure = await ConfirmDialog.confirm({
                title: say('mediaplayer.indexers.delete_title', { name }),
                message: say('mediaplayer.indexers.delete_text'),
                confirmLabel: say('mediaplayer.indexers.delete'),
                danger: true
            });
            if (!isSure) return;
            await runInRow('delete', id, signal => inTurn(async () => {
                const asked = wanted;
                const answer = await service.deleteJackettIndexer(id);
                if (!signal.aborted) take(answer, asked);
            }));
            if (document.activeElement === document.body) addButton.focus({ preventScroll: true });
        }
    };

    async function addIndexer(signal) {
        listNote = null;
        try {
            const catalog = await service.getAvailableJackettIndexers();
            const chosen = signal.aborted ? null : await showCatalogDialog(catalog);
            if (!chosen || signal.aborted) return;
            await inTurn(async () => {
                const asked = wanted;
                const answer = await service.addJackettIndexer(chosen.id);
                if (!signal.aborted) take(answer, asked);
            });
            if (!signal.aborted) listNote = { say: () => say('mediaplayer.indexers.added', { name: chosen.name }) };
        } catch (error) {
            if (!signal.aborted) listNote = errorNote(error, 'mediaplayer.indexers.add_failed');
        }
    }

    // ===== Presses =====

    toggle.addEventListener('change', async () => {
        const isOn = toggle.checked;
        restart();
        forget();
        const { signal } = session;
        isConnecting = isOn;
        const isKept = await state.change({
            mediaPlayerEnabled: isOn,
            // The folder stays: switched on again, MediaPlayer is found where it was.
            [MEDIA_PLAYER_SETUP_KEY]: normalizeMediaPlayerSetup({ installPath: setup().installPath, enabled: isOn })
        });
        if (signal.aborted) return;
        isConnecting = false;
        if (isKept && isOn) await connect();
        else show();
    });
    installButton.addEventListener('click', () => run('install', chooseInstallation));
    connectButton.addEventListener('click', () => { if (!isConnecting) void connect(); });
    folderButton.addEventListener('click', () => run('folder', chooseFolder));
    allowButton.addEventListener('click', () => run('allow', allowFolder));
    giveUpButton.addEventListener('click', giveUpFolder);
    retentionSelect.addEventListener('change', chooseDays);
    addButton.addEventListener('click', () => run('add', addIndexer));
    refreshButton.addEventListener('click', () => run('refresh', refreshIndexers));
    indexersList.addEventListener('change', event => {
        if (event.target.matches('[data-indexer-switch]')) {
            void switchIndexer(event.target.closest('[data-key]').dataset.key, event.target.checked);
        }
    });
    indexersList.addEventListener('click', event => {
        const button = event.target.closest('[data-indexer-action]');
        if (!button) return;
        const { key } = button.closest('[data-key]').dataset;
        void rowActions[button.dataset.indexerAction](indexers.indexers.find(({ id }) => id === key));
    });

    return {
        show,
        /** The section is on the screen: only now is the service asked. */
        open() {
            if (isOpened) return;
            isOpened = true;
            void load();
        },
        /** Another page has switched MediaPlayer or checked it. */
        follow() {
            if (!state.values.mediaPlayerEnabled) restart();
            if (isConnecting || isAsking) return;
            if (!isReady()) forget();
            else if (isOpened && !settings) void load();
            show();
        }
    };
}

/** A native dialog: Esc, a press outside, Tab and the way back of the focus are the browser's. */
function createSettingsDialog(titleText, descriptionText) {
    const dialog = document.createElement('dialog');
    dialog.className = 'modal settings-dialog';
    dialog.setAttribute('closedby', 'any');
    dialog.setAttribute('aria-label', titleText);
    const header = document.createElement('div');
    header.className = 'modal-header';
    const title = document.createElement('h2');
    title.className = 'modal-title';
    title.textContent = titleText;
    header.appendChild(title);
    const body = document.createElement('div');
    body.className = 'modal-body';
    const description = document.createElement('p');
    description.className = 'settings-dialog__text';
    description.textContent = descriptionText;
    body.appendChild(description);
    const footer = document.createElement('div');
    footer.className = 'modal-footer';
    const cancelButton = document.createElement('button');
    cancelButton.className = 'btn';
    cancelButton.type = 'button';
    cancelButton.textContent = i18n.get('confirm_dialog.cancel');
    cancelButton.addEventListener('click', () => dialog.close());
    footer.appendChild(cancelButton);
    dialog.append(header, body, footer);
    dialog.addEventListener('close', () => Utils.removeAfterExit(dialog));
    return { dialog, body, footer, cancelButton };
}

/** Resolves with the chosen indexer of Jackett's catalogue, null when the window was closed. */
function showCatalogDialog(catalog) {
    return new Promise(resolve => {
        const { dialog, body } = createSettingsDialog(
            say('mediaplayer.indexers.catalog.title'),
            say('mediaplayer.indexers.catalog.description')
        );
        dialog.classList.add('settings-dialog--catalog');
        const searchInput = document.createElement('input');
        searchInput.className = 'form-input jackett-available-search';
        searchInput.type = 'search';
        searchInput.placeholder = say('mediaplayer.indexers.catalog.search');
        searchInput.setAttribute('aria-label', say('mediaplayer.indexers.catalog.search_label'));

        const createFilter = (labelText, allText, options) => {
            const names = [...new Set(options.filter(Boolean))].sort((left, right) => left.localeCompare(right, i18n.localeTag));
            const wrapper = document.createElement('label');
            wrapper.className = 'jackett-available-filter';
            const label = document.createElement('span');
            label.className = 'form-label';
            label.textContent = labelText;
            const select = document.createElement('select');
            select.className = 'form-input';
            select.append(new Option(allText, ''), ...names.map(name => new Option(name, name)));
            wrapper.append(label, select);
            return select;
        };
        const languageFilter = createFilter(
            say('mediaplayer.indexers.catalog.language'),
            say('mediaplayer.indexers.catalog.any_language'),
            catalog.map(({ language }) => languageName(language))
        );
        const accessFilter = createFilter(
            say('mediaplayer.indexers.catalog.access'),
            say('mediaplayer.indexers.catalog.any_access'),
            catalog.map(({ type }) => accessName(type))
        );
        const categoryFilter = createFilter(
            say('mediaplayer.indexers.catalog.category'),
            say('mediaplayer.indexers.catalog.any_category'),
            JACKETT_CATEGORIES.map(categoryName)
        );
        const filters = document.createElement('div');
        filters.className = 'jackett-available-filters';
        filters.append(languageFilter.parentElement, accessFilter.parentElement, categoryFilter.parentElement);
        const summary = document.createElement('div');
        summary.className = 'jackett-available-summary';
        summary.setAttribute('aria-live', 'polite');
        const list = document.createElement('div');
        list.className = 'jackett-available-list';
        list.setAttribute('role', 'list');
        body.append(searchInput, filters, summary, list);

        let chosen = null;
        dialog.addEventListener('close', () => resolve(chosen));
        // Hundreds of sites: the rows are built once, a filter only hides some of them.
        const rows = catalog.map(indexer => {
            const about = [...describeIndexer(indexer), ...(indexer.categories || []).map(categoryName)];
            const row = document.createElement('div');
            row.className = 'jackett-available-row';
            row.setAttribute('role', 'listitem');
            const info = document.createElement('div');
            info.className = 'jackett-available-info';
            const line = (className, text) => {
                const element = document.createElement('span');
                element.className = className;
                element.textContent = text;
                info.appendChild(element);
            };
            line('jackett-available-name', indexer.name);
            line('jackett-available-meta', about.join(' · '));
            if (indexer.description) line('jackett-available-description', indexer.description);
            const addButton = document.createElement('button');
            addButton.className = 'btn btn-sm';
            addButton.type = 'button';
            addButton.textContent = say('mediaplayer.indexers.catalog.add');
            addButton.setAttribute('aria-label', `${addButton.textContent}: ${indexer.name}`);
            addButton.addEventListener('click', () => {
                chosen = indexer;
                dialog.close();
            });
            row.append(info, addButton);
            const words = [indexer.name, indexer.id, indexer.description, indexer.site, ...about].join(' ').toLocaleLowerCase();
            return { row, words, about };
        });
        const empty = document.createElement('div');
        empty.className = 'jackett-available-empty';
        empty.textContent = say(`mediaplayer.indexers.catalog.${catalog.length ? 'nothing' : 'none_left'}`);
        list.append(...rows.map(({ row }) => row), empty);
        const render = () => {
            const query = searchInput.value.trim().toLocaleLowerCase();
            const chosenNames = [languageFilter, accessFilter, categoryFilter].map(({ value }) => value).filter(Boolean);
            let shown = 0;
            for (const { row, words, about } of rows) {
                row.hidden = !words.includes(query) || !chosenNames.every(name => about.includes(name));
                if (!row.hidden) shown += 1;
            }
            empty.hidden = shown > 0;
            summary.textContent = say('mediaplayer.indexers.catalog.shown', { shown, total: catalog.length });
        };
        searchInput.addEventListener('input', render);
        filters.addEventListener('change', render);
        document.body.appendChild(dialog);
        render();
        dialog.showModal();
        searchInput.focus();
    });
}

/** Resolves with the filled fields, null when the window was closed. */
function showConfigDialog(indexerName, config) {
    return new Promise(resolve => {
        const { dialog, body, footer, cancelButton } = createSettingsDialog(
            say('mediaplayer.indexers.config.title', { name: indexerName }),
            say('mediaplayer.indexers.config.description')
        );
        // A press outside would lose a typed password.
        dialog.setAttribute('closedby', 'closerequest');
        const form = document.createElement('form');
        form.className = 'jackett-config-form';
        form.id = 'jackettConfigForm';
        const fields = Array.isArray(config.fields) ? config.fields : [];
        fields.forEach(field => {
            const type = String(field.type || 'inputstring').toLowerCase();
            if (['displayinfo', 'displaytitle', 'info'].includes(type)) {
                const info = document.createElement('p');
                info.className = 'jackett-config-info';
                info.textContent = field.name || say('mediaplayer.indexers.config.info');
                form.appendChild(info);
                return;
            }

            const wrapper = document.createElement('label');
            wrapper.className = 'jackett-config-field';
            const label = document.createElement('span');
            label.className = 'form-label jackett-config-label';
            label.textContent = field.name || field.id;
            wrapper.appendChild(label);

            let input;
            if (type === 'inputbool') {
                input = document.createElement('input');
                input.type = 'checkbox';
                input.checked = field.value === true;
                wrapper.classList.add('jackett-config-field--checkbox');
            } else if (type === 'inputselect') {
                input = document.createElement('select');
                input.append(...Object.entries(field.options || {}).map(([value, name]) => new Option(name, value)));
                if (field.value !== null && field.value !== undefined) input.value = String(field.value);
            } else {
                input = document.createElement('input');
                input.type = field.sensitive || type.includes('password') ? 'password' : 'text';
                input.value = field.sensitive ? '' : String(field.value ?? '');
                if (field.sensitive && field.hasValue) input.placeholder = say('mediaplayer.indexers.config.secret_kept');
                if (field.pattern) input.pattern = field.pattern;
                if (field.separator) input.dataset.separator = field.separator;
            }
            if (type !== 'inputbool') input.className = 'form-input';
            input.dataset.jackettConfigField = field.id;
            input.dataset.jackettConfigType = type;
            input.dataset.jackettConfigSensitive = field.sensitive === true ? 'true' : 'false';
            wrapper.appendChild(input);
            form.appendChild(wrapper);
        });

        const saveButton = document.createElement('button');
        saveButton.className = 'btn btn-primary';
        saveButton.type = 'submit';
        saveButton.setAttribute('form', form.id);
        saveButton.textContent = say('mediaplayer.indexers.config.save');
        footer.append(saveButton);
        body.appendChild(form);

        let updates = null;
        dialog.addEventListener('close', () => resolve(updates));
        form.addEventListener('submit', event => {
            event.preventDefault();
            updates = Array.from(form.querySelectorAll('[data-jackett-config-field]')).map(input => ({
                id: input.dataset.jackettConfigField,
                value: input.type === 'checkbox' ? input.checked : input.value
            }));
            dialog.close();
        });
        document.body.appendChild(dialog);
        dialog.showModal();
        (form.querySelector('input, select') || cancelButton).focus();
    });
}
