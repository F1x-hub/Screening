import { i18n } from '../../shared/i18n/I18n.js';
import { bindWhatsNewSettings } from '../../shared/components/WhatsNewSettings.js';
import { TvLoginPanel } from './TvLoginPanel.js';
import { NewsSettingsPane } from './NewsSettingsPane.js';
import { bindUpdatesPane, readAutoUpdate, saveAutoUpdate } from './UpdatesPane.js';

const SUBTITLE_APPEARANCE_STORAGE_KEY = 'movieExtensionSubtitleAppearanceV1';
const MEDIA_PLAYER_SETUP_STORAGE_KEY = 'mediaplayer_setup_v1';
const ACTIVE_SETTINGS_PANE_STORAGE_KEY = 'movieExtensionActiveSettingsPaneV1';
const MEDIA_PLAYER_ENABLED_HINT_KEY = 'movieExtensionMediaPlayerEnabledHintV1';

const SAFE_LOCAL_STORAGE_CACHE_PREFIXES = Object.freeze([
    'local_movie_cache_',
    'slim_movie_',
    'kp_movie_poster_html_',
    'the_numbers_box_office_',
    'person_details_',
    'profile_cache',
    'ratings_cache',
    'admin_ratings_cache',
    'home_discovery_cache_',
    'tmdb_season_cache_',
    'tmdb_airing_details_',
    'news_feed_cache_',
    'movie_cache_index',
    'slim_movie_index',
    'card_ratings_cache',
    'kp_search_cache_',
    'parser_search_cache_'
]);
const SAFE_LOCAL_STORAGE_CACHE_EXACT = new Set([
    'ratings_text_cache',
    'average_ratings_cache'
]);
const SAFE_WEB_STORAGE_CACHE_PREFIXES = Object.freeze([
    'kp_movie_',
    'movie_sources_',
    'kp_trailer_',
    'admin_ratings_cache',
    'tmdb_search_',
    'kp_search_'
]);
const SAFE_WEB_STORAGE_CACHE_EXACT = new Set([
    'movieExtension.sourceProbeV1'
]);

function isSafeStorageLocalCacheKey(key) {
    if (typeof key !== 'string' || !key) return false;
    if (SAFE_LOCAL_STORAGE_CACHE_EXACT.has(key)) return true;
    return SAFE_LOCAL_STORAGE_CACHE_PREFIXES.some(prefix => key.startsWith(prefix));
}

function isSafeWebStorageCacheKey(key) {
    if (typeof key !== 'string' || !key) return false;
    if (SAFE_WEB_STORAGE_CACHE_EXACT.has(key)) return true;
    return SAFE_WEB_STORAGE_CACHE_PREFIXES.some(prefix => key.startsWith(prefix));
}

function formatByteSize(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '0 КБ';
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} КБ`;
    return `${(value / (1024 * 1024)).toFixed(2)} МБ`;
}
const JACKETT_CATEGORY_FILTER_VALUES = Object.freeze([
    'Audio',
    'Books',
    'Console',
    'Movies',
    'Other',
    'PC',
    'TV',
    'XXX'
]);
const MEDIA_PLAYER_SETUP_DEFAULTS = Object.freeze({
    enabled: false,
    status: 'disabled',
    installPath: '',
    version: '',
    verifiedAt: '',
    checks: [],
    errorCode: '',
    errorMessage: ''
});
const SUBTITLE_APPEARANCE_DEFAULTS = Object.freeze({
    version: 1,
    fontSizePercent: 100,
    color: '#ffffff',
    position: 'bottom',
    offsetPercent: 6,
    backgroundOpacity: 0.45,
    textShadow: 'strong'
});

const SUBTITLE_APPEARANCE_LIMITS = Object.freeze({
    fontSizePercent: { min: 75, max: 200, step: 5 },
    offsetPercent: { min: 2, max: 20, step: 1 },
    backgroundOpacity: { min: 0, max: 0.9, step: 0.05 }
});

function normalizeSubtitleAppearanceNumber(value, { min, max, step }, fallback) {
    if (
        (typeof value !== 'number' && typeof value !== 'string') ||
        (typeof value === 'string' && value.trim() === '')
    ) {
        return fallback;
    }

    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) return fallback;

    const boundedValue = Math.min(max, Math.max(min, numericValue));
    const steppedValue = Math.round((boundedValue - min) / step) * step + min;
    return Number(steppedValue.toFixed(2));
}

function normalizeSubtitleAppearance(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const color = typeof source.color === 'string' && /^#[\da-f]{6}$/i.test(source.color)
        ? source.color.toLowerCase()
        : SUBTITLE_APPEARANCE_DEFAULTS.color;

    return {
        version: SUBTITLE_APPEARANCE_DEFAULTS.version,
        fontSizePercent: normalizeSubtitleAppearanceNumber(
            source.fontSizePercent,
            SUBTITLE_APPEARANCE_LIMITS.fontSizePercent,
            SUBTITLE_APPEARANCE_DEFAULTS.fontSizePercent
        ),
        color,
        position: ['bottom', 'top'].includes(source.position)
            ? source.position
            : SUBTITLE_APPEARANCE_DEFAULTS.position,
        offsetPercent: normalizeSubtitleAppearanceNumber(
            source.offsetPercent,
            SUBTITLE_APPEARANCE_LIMITS.offsetPercent,
            SUBTITLE_APPEARANCE_DEFAULTS.offsetPercent
        ),
        backgroundOpacity: normalizeSubtitleAppearanceNumber(
            source.backgroundOpacity,
            SUBTITLE_APPEARANCE_LIMITS.backgroundOpacity,
            SUBTITLE_APPEARANCE_DEFAULTS.backgroundOpacity
        ),
        textShadow: ['none', 'soft', 'strong'].includes(source.textShadow)
            ? source.textShadow
            : SUBTITLE_APPEARANCE_DEFAULTS.textShadow
    };
}

function createDefaultSubtitleAppearance() {
    return { ...SUBTITLE_APPEARANCE_DEFAULTS };
}

function normalizeMediaPlayerSetup(value, enabled = false) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const isEnabled = enabled === true || source.enabled === true;
    const validStatuses = ['disabled', 'path_required', 'verifying', 'ready', 'error'];
    const status = !isEnabled
        ? 'disabled'
        : validStatuses.includes(source.status) && source.status !== 'disabled'
            ? source.status
            : 'path_required';
    return {
        ...MEDIA_PLAYER_SETUP_DEFAULTS,
        ...source,
        enabled: isEnabled,
        status,
        installPath: String(source.installPath || '').trim(),
        version: source.version ? String(source.version) : '',
        verifiedAt: source.verifiedAt ? String(source.verifiedAt) : '',
        checks: Array.isArray(source.checks) ? source.checks : [],
        errorCode: source.errorCode ? String(source.errorCode) : '',
        errorMessage: source.errorMessage ? String(source.errorMessage) : ''
    };
}

function createDefaultMediaPlayerSetup() {
    return { ...MEDIA_PLAYER_SETUP_DEFAULTS, checks: [] };
}

function haveMatchingMediaPlayerSetup(first, second) {
    const left = normalizeMediaPlayerSetup(first, first?.enabled === true);
    const right = normalizeMediaPlayerSetup(second, second?.enabled === true);
    return left.enabled === right.enabled
        && left.status === right.status
        && left.installPath === right.installPath;
}

function haveMatchingSubtitleAppearances(first, second) {
    return Object.keys(SUBTITLE_APPEARANCE_DEFAULTS)
        .every((key) => first?.[key] === second?.[key]);
}

let initialState = {
    displayMode: 'popup',
    language: 'en',
    showAnimeRadio: false,
    animeRadioSource: 'anison',
    showGames: false,
    seasonalDecorEnabled: true,
    torrentRetentionDays: 7,
    mediaPlayerEnabled: false,
    mediaPlayerSetup: createDefaultMediaPlayerSetup(),
    subtitleAppearance: createDefaultSubtitleAppearance(),
    autoUpdateEnabled: true
};

let currentState = { ...initialState };
let isDirty = false;

// settings.html loads this module with blocking="render", so the browser paints nothing
// until it runs, and by then the document is parsed. The footer buttons are as wide as
// their labels and the footer sits below the open section, so the language and the
// section have to be final in the first frame. Keep this part synchronous.
const sidebarLinks = document.querySelectorAll('.sidebar-link');
const settingsPanes = document.querySelectorAll('.settings-pane');
const paneTargets = new Set(Array.from(sidebarLinks)
    .map((link) => link.dataset.target)
    .filter(Boolean));
const defaultPaneTarget = sidebarLinks[0]?.dataset.target || 'appearance';

function readActivePane() {
    try {
        // Other pages link straight to a section, e.g. Downloads → ?pane=mediaplayer.
        const requestedPane = new URLSearchParams(window.location.search).get('pane');
        if (paneTargets.has(requestedPane)) return requestedPane;
        const savedPane = typeof localStorage !== 'undefined'
            ? localStorage.getItem(ACTIVE_SETTINGS_PANE_STORAGE_KEY)
            : null;
        return paneTargets.has(savedPane) ? savedPane : defaultPaneTarget;
    } catch {
        return defaultPaneTarget;
    }
}

/** The part of a slider's track before its knob, drawn by settings.css. */
function showRangeFill(range) {
    if (!range) return;
    const min = Number(range.min);
    range.style.setProperty('--range-fill', `${(Number(range.value) - min) / (Number(range.max) - min) * 100}%`);
}

function persistActivePane(target) {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ACTIVE_SETTINGS_PANE_STORAGE_KEY, target);
        }
    } catch {
        // Settings navigation still works when storage is unavailable.
    }
}

function setActivePane(target, { persist = true } = {}) {
    const activeTarget = paneTargets.has(target) ? target : defaultPaneTarget;
    sidebarLinks.forEach((link) => {
        const isActive = link.dataset.target === activeTarget;
        link.classList.toggle('active', isActive);
        if (isActive) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
        // On a narrow page the sections are one scrolling row: keep the open one in sight.
        const row = isActive ? link.parentElement : null;
        if (row?.scrollWidth > row?.clientWidth) row.scrollLeft = link.offsetLeft - row.offsetLeft - (row.clientWidth - link.offsetWidth) / 2;
    });
    settingsPanes.forEach((pane) => {
        pane.classList.toggle('active', pane.id === `pane-${activeTarget}`);
    });
    if (persist) persistActivePane(activeTarget);
}

i18n.restoreLanguage();
i18n.translatePage();
setActivePane(readActivePane(), { persist: false });
try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(MEDIA_PLAYER_ENABLED_HINT_KEY) === '1') {
        const setupPanel = document.getElementById('mediaPlayerSetupPanel');
        if (setupPanel) setupPanel.hidden = false;
    }
} catch { /* ignore storage restrictions */ }

document.addEventListener('DOMContentLoaded', async () => {
    // The saved language itself, in case the copy used above has gone stale.
    await i18n.init();
    i18n.translatePage();
    const previewWhatsNew = new URLSearchParams(window.location.search).get('whatsNewPreview') === 'draft';
    const openWhatsNew = () => import('../../shared/components/WhatsNewDialog.js')
        .then(module => module.showWhatsNew({ manual: true, preview: previewWhatsNew }))
        .catch(error => {
            console.error('[Settings] Release notes unavailable:', error);
            Utils.showToast(i18n.get('whats_new.open_failed'), 'error');
        });
    bindWhatsNewSettings({ openDialog: openWhatsNew });
    if (previewWhatsNew) void openWhatsNew();
    // Initialize Navigation. It renders itself once it knows the session; rendering
    // any earlier would paint the account block without it.
    new Navigation('navbar');

    // Settings → «Телевизор»: signs the Android TV app in to this account.
    const currentFirebaseUser = () => (typeof firebaseManager === 'undefined'
        ? null
        : firebaseManager.auth?.currentUser || firebaseManager.getCurrentUser?.() || null);
    const tvLoginPanel = new TvLoginPanel({ getUser: currentFirebaseUser });
    tvLoginPanel.bind();
    window.addEventListener('authStateChanged', () => tvLoginPanel.applyUser(currentFirebaseUser()));
    if (typeof firebaseManager !== 'undefined' && firebaseManager.waitForAuthReady) {
        firebaseManager.waitForAuthReady(5000)
            .then(() => tvLoginPanel.applyUser(currentFirebaseUser()))
            .catch(() => {});
    }

    // Intercept Navigation
    setupNavigationInterception();

    // Elements
    const displayModeRadios = document.getElementsByName('displayMode');
    const languageDropdown = document.getElementById('languageDropdown');
    const dropdownHeader = languageDropdown.querySelector('.dropdown-trigger');
    const dropdownItems = languageDropdown.querySelectorAll('.dropdown-option');
    const saveBtn = document.getElementById('saveBtn');
    const resetBtn = document.getElementById('resetBtn');

    // Settings → «Новости»: its own draft under the common Save/Reset (NewsSettingsPane.js).
    const newsPaneRoot = document.getElementById('pane-news');
    const newsPane = newsPaneRoot && typeof NewsFeedService === 'function'
        ? new NewsSettingsPane({
            root: newsPaneRoot,
            i18n,
            onChange: () => updateDirtyState(),
            getUser: currentFirebaseUser,
            getDb: () => (typeof firebaseManager === 'undefined' ? null : firebaseManager.db || null)
        })
        : null;
    if (newsPane) {
        // Render local news settings immediately without waiting up to 5s for Firebase Auth.
        void newsPane.load().then(() => updateDirtyState());
        const authReady = typeof firebaseManager !== 'undefined' && firebaseManager.waitForAuthReady
            ? firebaseManager.waitForAuthReady(5000).catch(() => {})
            : Promise.resolve();
        void authReady.then(() => newsPane.syncAccount?.()).then(() => updateDirtyState());
        // The «Новости» page's panel and item menu save the same settings: show them here.
        chrome.storage.onChanged.addListener((changes, area) => {
            const change = changes[NewsFeedService.STORAGE_KEYS.settings];
            if (area === 'local' && change) newsPane.applyExternal(change.newValue);
        });
    }
    const torrentRetentionSelect = document.getElementById('torrentRetentionDays');
    const mediaplayerRetentionStatus = document.getElementById('mediaplayerRetentionStatus');
    const mediaPlayerStorage = document.getElementById('mediaPlayerStorage');
    const mediaPlayerDownloadPath = document.getElementById('mediaPlayerDownloadPath');
    const mediaPlayerDownloadChooseBtn = document.getElementById('mediaPlayerDownloadChooseBtn');
    const mediaPlayerDownloadDraft = document.getElementById('mediaPlayerDownloadDraft');
    const mediaPlayerDownloadPreview = document.getElementById('mediaPlayerDownloadPreview');
    const mediaPlayerDownloadSaveBtn = document.getElementById('mediaPlayerDownloadSaveBtn');
    const mediaPlayerDownloadCancelBtn = document.getElementById('mediaPlayerDownloadCancelBtn');
    const mediaPlayerDownloadGrantBtn = document.getElementById('mediaPlayerDownloadGrantBtn');
    const mediaPlayerStorageStatus = document.getElementById('mediaPlayerStorageStatus');
    const mediaPlayerEnabledToggle = document.getElementById('mediaPlayerEnabledToggle');
    const mediaPlayerSetupPanel = document.getElementById('mediaPlayerSetupPanel');
    const mediaPlayerInstallPath = document.getElementById('mediaPlayerInstallPath');
    const mediaPlayerChooseFolderBtn = document.getElementById('mediaPlayerChooseFolderBtn');
    const mediaPlayerVerifyBtn = document.getElementById('mediaPlayerVerifyBtn');
    const mediaPlayerSetupStatus = document.getElementById('mediaPlayerSetupStatus');
    const mediaPlayerSetupChecks = document.getElementById('mediaPlayerSetupChecks');
    const mediaPlayerService = typeof window.MediaPlayerService === 'function'
        ? new window.MediaPlayerService()
        : null;
    let mediaPlayerRetentionLoaded = false;
    let mediaPlayerSetupRequest = 0;
    // Download destinations live only in this page and the local MediaPlayer API.
    // Never include them in browser storage, cloud settings, or setup state.
    let mediaPlayerStorageState = { supported: false, downloadPath: '', defaultDownloadPath: '' };
    let mediaPlayerDownloadDraftPath = '';
    let mediaPlayerFolderAccessDeniedPath = '';
    let mediaPlayerFolderAccessIncludeRetention = false;
    let mediaPlayerStorageStatusState = { key: 'loading', detail: '' };
    let mediaPlayerSettingsRequest = 0;
    let mediaPlayerSettingsController = null;
    let mediaPlayerFolderController = null;
    let mediaPlayerStorageLoading = false;
    let mediaPlayerFolderChoosing = false;
    let mediaPlayerSettingsSaving = false;
    let settingsSaveInFlight = false;
    const jackettIndexersStatus = document.getElementById('jackettIndexersStatus');
    const jackettIndexersList = document.getElementById('jackettIndexersList');
    const jackettIndexerAddBtn = document.getElementById('jackettIndexerAddBtn');
    const jackettIndexersRefreshBtn = document.getElementById('jackettIndexersRefreshBtn');
    let jackettIndexersState = { indexers: [], enabledIds: [] };
    let jackettIndexersLoading = false;
    let jackettIndexerMutation = false;
    const subtitleFontSizePercentInput = document.getElementById('subtitleFontSizePercent');
    const subtitleFontSizePercentOutput = document.getElementById('subtitleFontSizePercentOutput');
    const subtitleColorInput = document.getElementById('subtitleColor');
    const subtitleColorOutput = document.getElementById('subtitleColorOutput');
    const subtitlePositionSelect = document.getElementById('subtitlePosition');
    const subtitleOffsetPercentInput = document.getElementById('subtitleOffsetPercent');
    const subtitleOffsetPercentOutput = document.getElementById('subtitleOffsetPercentOutput');
    const subtitleBackgroundOpacityInput = document.getElementById('subtitleBackgroundOpacity');
    const subtitleBackgroundOpacityOutput = document.getElementById('subtitleBackgroundOpacityOutput');
    const subtitleTextShadowSelect = document.getElementById('subtitleTextShadow');
    const subtitleAppearanceResetBtn = document.getElementById('subtitleAppearanceResetBtn');
    const subtitleAppearancePreviewFrame = document.getElementById('subtitleAppearancePreviewFrame');
    const subtitleAppearancePreviewCaption = document.getElementById('subtitleAppearancePreviewCaption');
    
    // Anime Radio Elements
    const animeRadioToggle = document.getElementById('animeRadioToggle');
    const radioSourceGroup = document.getElementById('radioSourceGroup');
    const radioSourceRadios = document.getElementsByName('radioSource');

    // Mini Games Elements
    const gamesToggle = document.getElementById('gamesToggle');
    const seasonalDecorToggle = document.getElementById('seasonalDecorToggle');
    const extensionCurrentVersion = document.getElementById('extensionCurrentVersion');
    const extensionAutoUpdateToggle = document.getElementById('extensionAutoUpdateToggle');

    // Storage & Cache Manager (pane-extras)
    const storageLocalSizeEl = document.getElementById('storageLocalSize');
    const storageLocalKeysEl = document.getElementById('storageLocalKeys');
    const storageWebSizeEl = document.getElementById('storageWebSize');
    const storageWebKeysEl = document.getElementById('storageWebKeys');
    const storageRefreshBtn = document.getElementById('storageRefreshBtn');
    const storageClearCacheBtn = document.getElementById('storageClearCacheBtn');
    const storageCacheStatusEl = document.getElementById('storageCacheStatus');

    async function refreshStorageCacheStats() {
        if (!storageLocalSizeEl && !storageWebSizeEl) return;
        try {
            let localBytes = 0;
            let localKeyCount = 0;
            let cacheKeyCount = 0;
            if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                if (typeof chrome.storage.local.getBytesInUse === 'function') {
                    localBytes = await new Promise(resolve => {
                        chrome.storage.local.getBytesInUse(null, bytes => resolve(chrome.runtime?.lastError ? 0 : (Number(bytes) || 0)));
                    });
                }
                if (typeof chrome.storage.local.getKeys === 'function') {
                    const keys = await chrome.storage.local.getKeys();
                    localKeyCount = keys.length;
                    cacheKeyCount = keys.filter(isSafeStorageLocalCacheKey).length;
                }
            }
            let webBytes = 0;
            let webKeyCount = 0;
            let webCacheCount = 0;
            try {
                if (typeof localStorage !== 'undefined') {
                    webKeyCount = localStorage.length;
                    for (let i = 0; i < localStorage.length; i += 1) {
                        const key = localStorage.key(i);
                        if (!key) continue;
                        const val = localStorage.getItem(key) || '';
                        webBytes += (key.length + val.length) * 2;
                        if (isSafeWebStorageCacheKey(key)) webCacheCount += 1;
                    }
                }
            } catch { /* ignore */ }

            if (storageLocalSizeEl) storageLocalSizeEl.textContent = formatByteSize(localBytes);
            if (storageLocalKeysEl) storageLocalKeysEl.textContent = localKeyCount ? `Всего записей: ${localKeyCount} (кэш: ${cacheKeyCount})` : '';
            if (storageWebSizeEl) storageWebSizeEl.textContent = formatByteSize(webBytes);
            if (storageWebKeysEl) storageWebKeysEl.textContent = webKeyCount ? `Всего записей: ${webKeyCount} (кэш: ${webCacheCount})` : '';
        } catch (error) {
            console.warn('[Settings] Failed to read storage stats:', error);
        }
    }

    async function clearSafeCaches() {
        const confirmed = await ConfirmDialog.confirm({
            title: 'Очистить кэш расширения?',
            message: 'Будут удалены только временные кэши фильмов, постеров, персон и витрин. Настройки, аккаунт, закладки, оценки, коллекции, прогресс просмотра и ручные сопоставления ID сохранятся.',
            confirmLabel: 'Очистить кэш',
            danger: false
        });
        if (!confirmed) return;

        if (storageClearCacheBtn) storageClearCacheBtn.disabled = true;
        if (storageCacheStatusEl) storageCacheStatusEl.textContent = 'Очистка кэша…';
        try {
            let removedLocal = 0;
            let removedWeb = 0;
            if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                const keys = typeof chrome.storage.local.getKeys === 'function'
                    ? await chrome.storage.local.getKeys()
                    : Object.keys(await chrome.storage.local.get(null));
                const cacheKeys = keys.filter(isSafeStorageLocalCacheKey);
                if (cacheKeys.length > 0) {
                    await chrome.storage.local.remove(cacheKeys);
                    removedLocal = cacheKeys.length;
                }
            }
            try {
                if (typeof localStorage !== 'undefined') {
                    const toRemove = [];
                    for (let i = 0; i < localStorage.length; i += 1) {
                        const key = localStorage.key(i);
                        if (key && isSafeWebStorageCacheKey(key)) toRemove.push(key);
                    }
                    toRemove.forEach(key => localStorage.removeItem(key));
                    removedWeb = toRemove.length;
                }
            } catch { /* ignore */ }
            Utils?.noteTmdbImageDirectSuccess?.();
            await refreshStorageCacheStats();
            const totalRemoved = removedLocal + removedWeb;
            const msg = totalRemoved > 0
                ? `Кэш очищен (удалено записей: ${totalRemoved}).`
                : 'Кэш уже пуст.';
            if (storageCacheStatusEl) storageCacheStatusEl.textContent = msg;
            Utils.showToast(msg, 'success');
        } catch (error) {
            console.error('[Settings] Failed to clear caches:', error);
            if (storageCacheStatusEl) storageCacheStatusEl.textContent = 'Не удалось очистить кэш.';
            Utils.showToast('Не удалось очистить кэш', 'error');
        } finally {
            if (storageClearCacheBtn) storageClearCacheBtn.disabled = false;
        }
    }

    storageRefreshBtn?.addEventListener('click', () => { void refreshStorageCacheStats(); });
    storageClearCacheBtn?.addEventListener('click', () => { void clearSafeCaches(); });
    sidebarLinks.forEach(link => {
        if (link.dataset.target === 'extras') {
            link.addEventListener('click', () => { void refreshStorageCacheStats(); });
        }
    });
    if (document.getElementById('pane-extras')?.classList.contains('active')) {
        void refreshStorageCacheStats();
    }

    if (extensionCurrentVersion) {
        let currentVersion = '';
        try {
            currentVersion = typeof chrome !== 'undefined' && chrome.runtime?.getManifest
                ? chrome.runtime.getManifest()?.version
                : '';
        } catch (error) {
            console.warn('Could not read extension manifest version:', error);
        }
        extensionCurrentVersion.textContent = currentVersion || '—';
    }

    /**
     * Handle Sidebar Navigation
     */
    sidebarLinks.forEach(link => {
        link.addEventListener('click', () => {
            setActivePane(link.dataset.target);
        });
    });

    /**
     * Update Dropdown UI
     */
    function updateDropdownUI(lang) {
        // Update header
        const selectedItem = Array.from(dropdownItems).find(item => item.dataset.value === lang);
        if (selectedItem) {
            dropdownHeader.querySelector('.selected-name').textContent = selectedItem.querySelector('.native-name').textContent;
        }

        // Update active state in list
        dropdownItems.forEach(item => {
            const isSelected = item.dataset.value === lang;
            if (isSelected) {
                item.classList.add('selected');
            } else {
                item.classList.remove('selected');
            }
            item.setAttribute('aria-selected', String(isSelected));
            item.tabIndex = isSelected ? 0 : -1;
        });
    }

    function setLanguageDropdownOpen(open, { focusSelected = false, restoreFocus = false } = {}) {
        languageDropdown.classList.toggle('active', open);
        const list = languageDropdown.querySelector('.dropdown-list');
        if (list) list.inert = !open;
        dropdownHeader.setAttribute('aria-expanded', String(open));

        if (open && focusSelected) {
            const selectedItem = Array.from(dropdownItems).find(item => item.getAttribute('aria-selected') === 'true');
            (selectedItem || dropdownItems[0])?.focus();
        } else if (!open && restoreFocus) {
            dropdownHeader.focus();
        }
    }

    function focusLanguageOption(currentItem, offset) {
        const items = Array.from(dropdownItems);
        const currentIndex = items.indexOf(currentItem);
        const nextIndex = currentIndex < 0
            ? 0
            : (currentIndex + offset + items.length) % items.length;
        items[nextIndex]?.focus();
    }

    /**
     * Shows an unsaved seasonal-decor choice on this page only; a saved or
     * reverted value hands control back to SeasonalThemeService.
     */
    function previewSeasonalDecor() {
        const changed = currentState.seasonalDecorEnabled !== initialState.seasonalDecorEnabled;
        window.SeasonalThemeService?.preview(changed ? currentState.seasonalDecorEnabled !== false : null);
    }

    /**
     * Handle Setting Changes tracking
     */
    function updateDirtyState() {
        isDirty = 
            currentState.displayMode !== initialState.displayMode ||
            currentState.language !== initialState.language ||
            currentState.showAnimeRadio !== initialState.showAnimeRadio ||
            currentState.animeRadioSource !== initialState.animeRadioSource ||
            currentState.showGames !== initialState.showGames ||
            currentState.seasonalDecorEnabled !== initialState.seasonalDecorEnabled ||
            currentState.mediaPlayerEnabled !== initialState.mediaPlayerEnabled ||
            !haveMatchingMediaPlayerSetup(currentState.mediaPlayerSetup, initialState.mediaPlayerSetup) ||
            !haveMatchingSubtitleAppearances(currentState.subtitleAppearance, initialState.subtitleAppearance) ||
            currentState.autoUpdateEnabled !== initialState.autoUpdateEnabled ||
            (mediaPlayerRetentionLoaded && currentState.torrentRetentionDays !== initialState.torrentRetentionDays) ||
            Boolean(newsPane?.isDirty()) ||
            hasMediaPlayerDownloadDraft();
            
        saveBtn.classList.toggle('is-dirty', isDirty);
        return isDirty;
    }

    /**
     * Handle Language Change (UI Only until Save)
     */
    async function handleLanguageChange(lang) {
        if (lang !== currentState.language) {
            currentState.language = lang;
            updateDropdownUI(lang);
            updateDirtyState();

            // Preview language temporarily
            try {
                await i18n.setLanguage(lang, { persist: false });
                i18n.translatePage();
                newsPane?.render();
            } catch (error) {
                console.error('Failed to preview language:', error);
            }
        }
        setLanguageDropdownOpen(false, { restoreFocus: true });
    }

    // Dropdown Event Listeners
    dropdownHeader.addEventListener('click', () => {
        const open = !languageDropdown.classList.contains('active');
        setLanguageDropdownOpen(open, { focusSelected: open });
    });

    dropdownHeader.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setLanguageDropdownOpen(true, { focusSelected: true });
        } else if (event.key === 'Escape' && languageDropdown.classList.contains('active')) {
            event.preventDefault();
            setLanguageDropdownOpen(false, { restoreFocus: true });
        }
    });

    document.addEventListener('click', (event) => {
        if (!languageDropdown.contains(event.target)) setLanguageDropdownOpen(false);
    });

    dropdownItems.forEach(item => {
        item.addEventListener('click', async () => {
            const lang = item.dataset.value;
            await handleLanguageChange(lang);
        });
        item.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                focusLanguageOption(item, 1);
            } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                focusLanguageOption(item, -1);
            } else if (event.key === 'Home' || event.key === 'End') {
                event.preventDefault();
                const target = event.key === 'Home' ? dropdownItems[0] : dropdownItems[dropdownItems.length - 1];
                target?.focus();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                setLanguageDropdownOpen(false, { restoreFocus: true });
            } else if (event.key === 'Tab') {
                setLanguageDropdownOpen(false);
            }
        });
    });

    // Default Settings
    const DEFAULT_SETTINGS = {
        displayMode: 'popup',
        language: 'en',
        showAnimeRadio: false,
        animeRadioSource: 'anison',
        showGames: false,
        seasonalDecorEnabled: true,
        mediaPlayerEnabled: false
    };

    function updateSubtitleAppearanceUI() {
        const appearance = normalizeSubtitleAppearance(currentState.subtitleAppearance);
        const textShadows = {
            none: 'none',
            soft: '0 1px 3px rgb(0 0 0 / 0.72)',
            strong: '0 2px 6px rgb(0 0 0 / 0.92), 0 0 1px rgb(0 0 0 / 0.98)'
        };

        currentState.subtitleAppearance = appearance;

        if (subtitleFontSizePercentInput) subtitleFontSizePercentInput.value = String(appearance.fontSizePercent);
        if (subtitleFontSizePercentOutput) subtitleFontSizePercentOutput.textContent = `${appearance.fontSizePercent}%`;
        if (subtitleColorInput) subtitleColorInput.value = appearance.color;
        if (subtitleColorOutput) subtitleColorOutput.textContent = appearance.color.toUpperCase();
        if (subtitlePositionSelect) subtitlePositionSelect.value = appearance.position;
        if (subtitleOffsetPercentInput) subtitleOffsetPercentInput.value = String(appearance.offsetPercent);
        if (subtitleOffsetPercentOutput) subtitleOffsetPercentOutput.textContent = `${appearance.offsetPercent}%`;
        if (subtitleBackgroundOpacityInput) subtitleBackgroundOpacityInput.value = String(appearance.backgroundOpacity);
        if (subtitleBackgroundOpacityOutput) subtitleBackgroundOpacityOutput.textContent = `${Math.round(appearance.backgroundOpacity * 100)}%`;
        if (subtitleTextShadowSelect) subtitleTextShadowSelect.value = appearance.textShadow;
        [subtitleFontSizePercentInput, subtitleOffsetPercentInput, subtitleBackgroundOpacityInput].forEach(showRangeFill);

        if (subtitleAppearancePreviewFrame) {
            subtitleAppearancePreviewFrame.dataset.position = appearance.position;
            subtitleAppearancePreviewFrame.style.setProperty(
                '--subtitle-preview-offset',
                `${Math.round(appearance.offsetPercent * 1.8)}px`
            );
        }

        if (subtitleAppearancePreviewCaption) {
            subtitleAppearancePreviewCaption.style.setProperty('--subtitle-preview-color', appearance.color);
            subtitleAppearancePreviewCaption.style.setProperty('--subtitle-preview-font-size', `${appearance.fontSizePercent / 100}rem`);
            subtitleAppearancePreviewCaption.style.setProperty('--subtitle-preview-background-opacity', String(appearance.backgroundOpacity));
            subtitleAppearancePreviewCaption.style.setProperty('--subtitle-preview-text-shadow', textShadows[appearance.textShadow]);
        }
    }

    function updateSubtitleAppearance(field, value) {
        currentState.subtitleAppearance = normalizeSubtitleAppearance({
            ...currentState.subtitleAppearance,
            [field]: value
        });
        updateSubtitleAppearanceUI();
        updateDirtyState();
    }

    function getMediaPlayerSetupStatusText(setup) {
        if (!currentState.mediaPlayerEnabled) return 'MediaPlayer выключен.';
        if (setup.status === 'path_required') return 'Укажите папку установки MediaPlayer.';
        if (setup.status === 'verifying') return 'Проверяем MediaPlayer…';
        if (setup.status === 'ready') {
            return setup.version
                ? `MediaPlayer готов к работе (версия ${setup.version}).`
                : 'MediaPlayer готов к работе.';
        }
        return setup.errorMessage || 'Проверка установки MediaPlayer не пройдена.';
    }

    function hasMediaPlayerDownloadDraft() {
        return Boolean(mediaPlayerDownloadDraftPath && mediaPlayerDownloadDraftPath !== mediaPlayerStorageState.downloadPath);
    }

    function invalidateMediaPlayerStorage() {
        mediaPlayerSettingsRequest += 1;
        mediaPlayerSettingsController?.abort();
        mediaPlayerFolderController?.abort();
        mediaPlayerStorageLoading = false;
        mediaPlayerStorageState = { supported: false, downloadPath: '', defaultDownloadPath: '' };
        mediaPlayerDownloadDraftPath = '';
        mediaPlayerFolderAccessDeniedPath = '';
        mediaPlayerStorageStatusState = { key: 'disabled', detail: '' };
    }

    function setMediaPlayerStorageStatus(key, detail = '') {
        mediaPlayerStorageStatusState = { key, detail };
        renderMediaPlayerStorage();
    }

    function mediaPlayerStorageErrorMessage(error) {
        const reason = error?.reason || error?.code || '';
        const key = `settings.mediaplayer_storage.errors.${reason}`;
        const translated = i18n.get(key);
        return translated !== key ? translated : (error?.message || i18n.get('settings.mediaplayer_storage.failed'));
    }

    function renderMediaPlayerStorage() {
        const enabled = currentState.mediaPlayerEnabled === true;
        const ready = enabled && currentState.mediaPlayerSetup.status === 'ready' && mediaPlayerRetentionLoaded;
        const busy = mediaPlayerFolderChoosing || mediaPlayerSettingsSaving || settingsSaveInFlight;
        const supported = ready && mediaPlayerStorageState.supported;
        const draft = hasMediaPlayerDownloadDraft();
        if (mediaPlayerStorage) mediaPlayerStorage.setAttribute('aria-busy', String(busy || mediaPlayerStorageLoading));
        if (mediaPlayerDownloadPath) {
            mediaPlayerDownloadPath.value = mediaPlayerStorageState.downloadPath;
            mediaPlayerDownloadPath.title = mediaPlayerStorageState.downloadPath;
        }
        if (mediaPlayerDownloadChooseBtn) mediaPlayerDownloadChooseBtn.disabled = !supported || busy;
        if (mediaPlayerDownloadDraft) mediaPlayerDownloadDraft.hidden = !draft;
        if (mediaPlayerDownloadPreview) mediaPlayerDownloadPreview.textContent = mediaPlayerDownloadDraftPath;
        if (mediaPlayerDownloadSaveBtn) mediaPlayerDownloadSaveBtn.disabled = !supported || !draft || busy;
        if (mediaPlayerDownloadCancelBtn) mediaPlayerDownloadCancelBtn.disabled = !draft || busy;
        if (mediaPlayerDownloadGrantBtn) {
            mediaPlayerDownloadGrantBtn.hidden = !draft || mediaPlayerFolderAccessDeniedPath !== mediaPlayerDownloadDraftPath;
            mediaPlayerDownloadGrantBtn.disabled = !supported || !draft || busy;
        }
        if (torrentRetentionSelect) torrentRetentionSelect.disabled = !ready || mediaPlayerSettingsSaving || settingsSaveInFlight;
        saveBtn.disabled = busy;
        resetBtn.disabled = busy;
        let status = mediaPlayerStorageStatusState.key;
        if (!enabled) status = 'disabled';
        else if (mediaPlayerStorageLoading) status = 'loading';
        else if (status !== 'error' && !ready) status = 'disabled';
        else if (ready && !mediaPlayerStorageState.supported) status = 'update_required';
        if (mediaPlayerStorageStatus) {
            mediaPlayerStorageStatus.dataset.state = status;
            mediaPlayerStorageStatus.textContent = status === 'error'
                ? `${i18n.get('settings.mediaplayer_storage.failed')} ${mediaPlayerStorageStatusState.detail}`
                : i18n.get(`settings.mediaplayer_storage.${status}`);
        }
    }

    async function chooseMediaPlayerDownloadFolder() {
        if (!mediaPlayerService || !mediaPlayerStorageState.supported || !mediaPlayerRetentionLoaded
            || !currentState.mediaPlayerEnabled || currentState.mediaPlayerSetup.status !== 'ready'
            || mediaPlayerFolderChoosing || mediaPlayerSettingsSaving || settingsSaveInFlight) return;
        const request = mediaPlayerSettingsRequest;
        const controller = new AbortController();
        mediaPlayerFolderController = controller;
        mediaPlayerFolderChoosing = true;
        setMediaPlayerStorageStatus('choosing');
        try {
            const result = await mediaPlayerService.chooseDownloadFolder({ signal: controller.signal });
            if (controller.signal.aborted || request !== mediaPlayerSettingsRequest || !currentState.mediaPlayerEnabled) return;
            mediaPlayerDownloadDraftPath = result.downloadPath;
            mediaPlayerFolderAccessDeniedPath = '';
            setMediaPlayerStorageStatus(hasMediaPlayerDownloadDraft() ? 'selected' : 'ready');
        } catch (error) {
            if (controller.signal.aborted || request !== mediaPlayerSettingsRequest || !currentState.mediaPlayerEnabled) return;
            setMediaPlayerStorageStatus(error?.code === 'folder_selection_cancelled' ? 'cancelled' : 'error', mediaPlayerStorageErrorMessage(error));
        } finally {
            if (mediaPlayerFolderController === controller) {
                mediaPlayerFolderController = null;
                mediaPlayerFolderChoosing = false;
            }
            renderMediaPlayerStorage();
            updateDirtyState();
        }
    }

    function cancelMediaPlayerDownloadDraft() {
        if (mediaPlayerSettingsSaving || settingsSaveInFlight) return;
        mediaPlayerDownloadDraftPath = '';
        mediaPlayerFolderAccessDeniedPath = '';
        setMediaPlayerStorageStatus('cancelled');
        updateDirtyState();
        mediaPlayerDownloadChooseBtn?.focus();
    }

    async function persistMediaPlayerSettings({ includeRetention = false } = {}) {
        if (mediaPlayerSettingsSaving || mediaPlayerFolderChoosing) return false;
        const pathChanged = hasMediaPlayerDownloadDraft();
        const retentionChanged = includeRetention && mediaPlayerRetentionLoaded
            && currentState.torrentRetentionDays !== initialState.torrentRetentionDays;
        if (!pathChanged && !retentionChanged) return true;
        if (!mediaPlayerService || !currentState.mediaPlayerEnabled || currentState.mediaPlayerSetup.status !== 'ready') return false;
        const request = mediaPlayerSettingsRequest;
        const controller = new AbortController();
        mediaPlayerSettingsController = controller;
        mediaPlayerSettingsSaving = true;
        mediaPlayerFolderAccessDeniedPath = '';
        setMediaPlayerStorageStatus('saving');
        try {
            const changes = {};
            if (pathChanged) changes.downloadPath = mediaPlayerDownloadDraftPath;
            if (retentionChanged) changes.torrentRetentionDays = currentState.torrentRetentionDays;
            const settings = pathChanged && !retentionChanged
                ? await mediaPlayerService.setDownloadPath(changes.downloadPath, { signal: controller.signal })
                : await mediaPlayerService.updateSettings(changes, { signal: controller.signal });
            if (controller.signal.aborted || request !== mediaPlayerSettingsRequest || !currentState.mediaPlayerEnabled) return false;
            if (pathChanged) {
                mediaPlayerStorageState = settings.storage;
                mediaPlayerDownloadDraftPath = '';
                mediaPlayerFolderAccessDeniedPath = '';
            }
            if (retentionChanged) {
                currentState.torrentRetentionDays = settings.torrentRetentionDays;
                initialState.torrentRetentionDays = settings.torrentRetentionDays;
                if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = 'Срок хранения обновлён.';
            }
            setMediaPlayerStorageStatus(pathChanged ? 'saved' : 'ready');
            if (pathChanged) mediaPlayerDownloadChooseBtn?.focus();
            return true;
        } catch (error) {
            if (controller.signal.aborted || request !== mediaPlayerSettingsRequest || !currentState.mediaPlayerEnabled) return false;
            if (pathChanged && error?.reason === 'download_path_permission_denied') {
                mediaPlayerFolderAccessDeniedPath = mediaPlayerDownloadDraftPath;
                mediaPlayerFolderAccessIncludeRetention = includeRetention;
            }
            setMediaPlayerStorageStatus('error', mediaPlayerStorageErrorMessage(error));
            return false;
        } finally {
            if (mediaPlayerSettingsController === controller) mediaPlayerSettingsController = null;
            mediaPlayerSettingsSaving = false;
            renderMediaPlayerStorage();
            updateDirtyState();
        }
    }

    async function grantMediaPlayerDownloadFolderAccess() {
        if (!mediaPlayerService || !hasMediaPlayerDownloadDraft() || mediaPlayerFolderAccessDeniedPath !== mediaPlayerDownloadDraftPath
            || !currentState.mediaPlayerEnabled || !mediaPlayerStorageState.supported || mediaPlayerSettingsSaving
            || mediaPlayerFolderChoosing || settingsSaveInFlight) return;
        const request = mediaPlayerSettingsRequest;
        const controller = new AbortController();
        mediaPlayerFolderController = controller;
        mediaPlayerFolderChoosing = true;
        setMediaPlayerStorageStatus('granting');
        try {
            const result = await mediaPlayerService.grantDownloadFolderAccess(mediaPlayerDownloadDraftPath, { signal: controller.signal });
            if (controller.signal.aborted || request !== mediaPlayerSettingsRequest || !currentState.mediaPlayerEnabled) return;
            mediaPlayerDownloadDraftPath = result.downloadPath;
            mediaPlayerFolderAccessDeniedPath = '';
            mediaPlayerFolderChoosing = false;
            await persistMediaPlayerSettings({ includeRetention: mediaPlayerFolderAccessIncludeRetention });
        } catch (error) {
            if (controller.signal.aborted || request !== mediaPlayerSettingsRequest || !currentState.mediaPlayerEnabled) return;
            setMediaPlayerStorageStatus('error', mediaPlayerStorageErrorMessage(error));
        } finally {
            if (mediaPlayerFolderController === controller) {
                mediaPlayerFolderController = null;
                mediaPlayerFolderChoosing = false;
            }
            renderMediaPlayerStorage();
        }
    }

    i18n.onLocaleChange?.(() => {
        renderMediaPlayerStorage();
    });
    window.addEventListener('pagehide', () => {
        invalidateMediaPlayerStorage();
    });
    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            void loadMediaPlayerSettings();
        }
    });

    function renderMediaPlayerSetup() {
        const setup = normalizeMediaPlayerSetup(currentState.mediaPlayerSetup, currentState.mediaPlayerEnabled);
        currentState.mediaPlayerSetup = setup;
        const enabled = currentState.mediaPlayerEnabled === true;

        if (mediaPlayerEnabledToggle) mediaPlayerEnabledToggle.checked = enabled;
        if (mediaPlayerSetupPanel) mediaPlayerSetupPanel.hidden = !enabled;
        if (mediaPlayerInstallPath) mediaPlayerInstallPath.value = setup.installPath;
        if (mediaPlayerChooseFolderBtn) mediaPlayerChooseFolderBtn.disabled = !enabled || setup.status === 'verifying';
        if (mediaPlayerVerifyBtn) mediaPlayerVerifyBtn.disabled = !enabled || setup.status === 'verifying';
        if (mediaPlayerSetupStatus) {
            mediaPlayerSetupStatus.textContent = getMediaPlayerSetupStatusText(setup);
            mediaPlayerSetupStatus.dataset.state = setup.status;
        }
        if (mediaPlayerSetupChecks) {
            mediaPlayerSetupChecks.replaceChildren();
            setup.checks.forEach(check => {
                const item = document.createElement('li');
                item.className = 'mediaplayer-setup-check';
                item.dataset.status = String(check.status || 'pending');
                const label = document.createElement('span');
                label.textContent = check.label || check.id || 'Проверка';
                const message = document.createElement('span');
                message.textContent = check.message || check.status || '';
                item.append(label, message);
                mediaPlayerSetupChecks.appendChild(item);
            });
        }

        if (torrentRetentionSelect) {
            torrentRetentionSelect.disabled = !mediaPlayerRetentionLoaded || !enabled || setup.status !== 'ready';
        }
        renderMediaPlayerStorage();
    }

    function renderJackettIndexers() {
        if (!jackettIndexersList) return;
        const ready = currentState.mediaPlayerEnabled && currentState.mediaPlayerSetup.status === 'ready';
        if (jackettIndexersRefreshBtn) {
            jackettIndexersRefreshBtn.disabled = !ready || jackettIndexersLoading || jackettIndexerMutation;
        }
        if (jackettIndexerAddBtn) {
            jackettIndexerAddBtn.disabled = !ready || jackettIndexersLoading || jackettIndexerMutation;
        }
        jackettIndexersList.replaceChildren();
        jackettIndexersState.indexers.forEach((indexer) => {
            const row = document.createElement('div');
            row.className = 'mediaplayer-indexer-row';
            row.setAttribute('role', 'listitem');

            const toggleSwitch = document.createElement('label');
            toggleSwitch.className = 'toggle-switch';
            const toggle = document.createElement('input');
            toggle.className = 'mediaplayer-indexer-toggle';
            toggle.setAttribute('role', 'switch');
            toggle.type = 'checkbox';
            toggle.checked = indexer.enabled === true;
            toggle.disabled = !ready || jackettIndexersLoading || jackettIndexerMutation;
            toggle.dataset.indexerId = indexer.id;
            toggle.setAttribute('aria-label', `Использовать ${indexer.name}`);
            const toggleSlider = document.createElement('span');
            toggleSlider.className = 'toggle-slider';
            toggleSwitch.append(toggle, toggleSlider);

            const info = document.createElement('div');
            info.className = 'mediaplayer-indexer-info';
            const name = document.createElement('span');
            name.className = 'mediaplayer-indexer-name';
            name.textContent = indexer.name;
            const meta = document.createElement('span');
            meta.className = 'mediaplayer-indexer-meta';
            meta.textContent = [indexer.language, indexer.type, indexer.id].filter(Boolean).join(' · ');
            info.append(name, meta);

            const testBtn = document.createElement('button');
            testBtn.className = 'btn btn-sm mediaplayer-indexer-test';
            testBtn.type = 'button';
            testBtn.textContent = 'Проверить';
            testBtn.disabled = !ready || jackettIndexersLoading || jackettIndexerMutation;
            testBtn.dataset.indexerTestId = indexer.id;

            const actions = document.createElement('div');
            actions.className = 'mediaplayer-indexer-actions';

            const configureBtn = document.createElement('button');
            configureBtn.className = 'btn btn-sm mediaplayer-indexer-configure';
            configureBtn.type = 'button';
            configureBtn.textContent = 'Настроить';
            configureBtn.disabled = !ready || jackettIndexersLoading || jackettIndexerMutation;
            configureBtn.dataset.indexerConfigureId = indexer.id;
            configureBtn.setAttribute('aria-label', `Настроить ${indexer.name}`);

            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'btn btn-sm btn-danger mediaplayer-indexer-delete';
            deleteBtn.type = 'button';
            deleteBtn.textContent = 'Удалить';
            deleteBtn.disabled = !ready || jackettIndexersLoading || jackettIndexerMutation;
            deleteBtn.dataset.indexerDeleteId = indexer.id;
            deleteBtn.setAttribute('aria-label', `Удалить ${indexer.name} из Jackett`);

            actions.append(testBtn, configureBtn, deleteBtn);
            row.append(toggleSwitch, info, actions);
            jackettIndexersList.appendChild(row);
        });
    }

    function setJackettIndexersStatus(message, state = '') {
        if (!jackettIndexersStatus) return;
        jackettIndexersStatus.textContent = message;
        jackettIndexersStatus.dataset.state = state;
    }

    async function loadJackettIndexers() {
        const ready = currentState.mediaPlayerEnabled && currentState.mediaPlayerSetup.status === 'ready';
        if (!ready || !mediaPlayerService) {
            jackettIndexersState = { indexers: [], enabledIds: [] };
            setJackettIndexersStatus('Включите и проверьте MediaPlayer, чтобы управлять индексерами.');
            renderJackettIndexers();
            return;
        }

        jackettIndexersLoading = true;
        setJackettIndexersStatus('Загружаем настроенные индексеры Jackett…');
        renderJackettIndexers();
        try {
            jackettIndexersState = await mediaPlayerService.getJackettIndexers();
            const enabledCount = jackettIndexersState.enabledIds.length;
            setJackettIndexersStatus(`Настроено: ${jackettIndexersState.indexers.length}; активно в поиске: ${enabledCount}.`);
        } catch (error) {
            jackettIndexersState = { indexers: [], enabledIds: [] };
            setJackettIndexersStatus(error?.message || 'Не удалось загрузить индексеры Jackett.', 'error');
        } finally {
            jackettIndexersLoading = false;
            renderJackettIndexers();
        }
    }

    async function updateJackettIndexerSelection() {
        if (!mediaPlayerService || jackettIndexerMutation) return;
        const previous = jackettIndexersState;
        const enabledIds = Array.from(jackettIndexersList?.querySelectorAll('[data-indexer-id]:checked') || [])
            .map(input => input.dataset.indexerId)
            .filter(Boolean);
        if (!enabledIds.length) {
            setJackettIndexersStatus('Оставьте активным хотя бы один индексер.', 'error');
            renderJackettIndexers();
            return;
        }

        jackettIndexerMutation = true;
        setJackettIndexersStatus('Сохраняем активные индексеры…');
        renderJackettIndexers();
        try {
            jackettIndexersState = await mediaPlayerService.updateJackettIndexers(enabledIds);
            setJackettIndexersStatus(`Активно в поиске: ${jackettIndexersState.enabledIds.length}.`);
        } catch (error) {
            jackettIndexersState = previous;
            setJackettIndexersStatus(error?.message || 'Не удалось сохранить выбор индексеров.', 'error');
        } finally {
            jackettIndexerMutation = false;
            renderJackettIndexers();
        }
    }

    async function testJackettIndexer(indexerId) {
        if (!mediaPlayerService || jackettIndexerMutation) return;
        jackettIndexerMutation = true;
        setJackettIndexersStatus('Проверяем индексер Jackett…');
        renderJackettIndexers();
        try {
            const result = await mediaPlayerService.testJackettIndexer(indexerId);
            setJackettIndexersStatus(result?.message || 'Индексер Jackett доступен.');
        } catch (error) {
            setJackettIndexersStatus(error?.message || 'Проверка индексера не пройдена.', 'error');
        } finally {
            jackettIndexerMutation = false;
            renderJackettIndexers();
        }
    }

    function getJackettIndexer(indexerId) {
        const id = String(indexerId || '').trim().toLowerCase();
        return jackettIndexersState.indexers.find(indexer => indexer.id === id) || { id, name: id };
    }

    async function configureJackettIndexer(indexerId) {
        if (!mediaPlayerService || jackettIndexerMutation) return;
        const indexer = getJackettIndexer(indexerId);
        jackettIndexerMutation = true;
        setJackettIndexersStatus(`Загружаем настройки ${indexer.name}…`);
        renderJackettIndexers();
        try {
            const config = await mediaPlayerService.getJackettIndexerConfig(indexer.id);
            const updates = await showJackettIndexerConfigDialog(indexer, config);
            if (!updates) return;
            setJackettIndexersStatus(`Сохраняем настройки ${indexer.name}…`);
            await mediaPlayerService.updateJackettIndexerConfig(indexer.id, updates);
            setJackettIndexersStatus(`Настройки ${indexer.name} сохранены.`);
        } catch (error) {
            setJackettIndexersStatus(error?.message || 'Не удалось изменить настройки индексера.', 'error');
        } finally {
            jackettIndexerMutation = false;
            renderJackettIndexers();
        }
    }

    async function deleteJackettIndexer(indexerId) {
        if (!mediaPlayerService || jackettIndexerMutation) return;
        const indexer = getJackettIndexer(indexerId);
        if (!await showJackettDeleteDialog(indexer)) return;

        jackettIndexerMutation = true;
        setJackettIndexersStatus(`Удаляем ${indexer.name} из Jackett…`);
        renderJackettIndexers();
        try {
            jackettIndexersState = await mediaPlayerService.deleteJackettIndexer(indexer.id);
            setJackettIndexersStatus(`${indexer.name} удалён из Jackett.`);
        } catch (error) {
            setJackettIndexersStatus(error?.message || 'Не удалось удалить индексер.', 'error');
        } finally {
            jackettIndexerMutation = false;
            renderJackettIndexers();
        }
    }

    async function addJackettIndexer() {
        if (!mediaPlayerService || jackettIndexerMutation || jackettIndexersLoading) return;

        jackettIndexersLoading = true;
        setJackettIndexersStatus('Загружаем каталог доступных индексеров Jackett…');
        renderJackettIndexers();
        try {
            const availableIndexers = await mediaPlayerService.getAvailableJackettIndexers();
            jackettIndexersLoading = false;
            renderJackettIndexers();
            const selectedId = await showJackettIndexerAddDialog(availableIndexers);
            if (!selectedId) {
                setJackettIndexersStatus(`Настроено: ${jackettIndexersState.indexers.length}; активно в поиске: ${jackettIndexersState.enabledIds.length}.`);
                return;
            }

            const selected = availableIndexers.find(indexer => indexer.id === selectedId) || { id: selectedId, name: selectedId };
            jackettIndexerMutation = true;
            setJackettIndexersStatus(`Добавляем ${selected.name} в Jackett…`);
            renderJackettIndexers();
            jackettIndexersState = await mediaPlayerService.addJackettIndexer(selected.id);
            setJackettIndexersStatus(`${selected.name} добавлен в Jackett и включён в поиск.`);
        } catch (error) {
            setJackettIndexersStatus(error?.message || 'Не удалось добавить индексер Jackett.', 'error');
        } finally {
            jackettIndexersLoading = false;
            jackettIndexerMutation = false;
            renderJackettIndexers();
        }
    }

    function createSettingsDialog(className, titleText, descriptionText) {
        const overlay = document.createElement('div');
        overlay.className = `modal-overlay settings-dialog-overlay ${className}`;
        const dialog = document.createElement('div');
        dialog.className = 'modal settings-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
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
        dialog.append(header, body, footer);
        overlay.appendChild(dialog);
        return { overlay, dialog, body, footer };
    }

    function showJackettIndexerAddDialog(indexers) {
        return new Promise(resolve => {
            const { overlay, dialog, body, footer } = createSettingsDialog(
                'jackett-add-dialog-overlay',
                'Добавить индексер Jackett',
                'Найдите источник в каталоге Jackett и добавьте его. Секретные параметры настраиваются после добавления.'
            );
            dialog.classList.add('settings-dialog--catalog');
            const searchInput = document.createElement('input');
            searchInput.className = 'form-input jackett-available-search';
            searchInput.type = 'search';
            searchInput.placeholder = 'Поиск по имени, ID или описанию…';
            searchInput.setAttribute('aria-label', 'Поиск доступных индексеров');
            const catalog = Array.isArray(indexers) ? indexers : [];
            const normalizeFilterValue = value => String(value || '').trim().toLocaleLowerCase();
            const collectFilterValues = getValue => {
                const values = new Map();
                catalog.forEach(indexer => {
                    const rawValue = getValue(indexer);
                    const source = Array.isArray(rawValue) ? rawValue : [rawValue];
                    source.forEach(value => {
                        const text = String(value || '').trim();
                        const key = normalizeFilterValue(text);
                        if (key && !values.has(key)) values.set(key, text);
                    });
                });
                return [...values.values()].sort((left, right) => left.localeCompare(right, 'ru'));
            };
            const createFilter = (labelText, allText, values, className) => {
                const wrapper = document.createElement('label');
                wrapper.className = 'jackett-available-filter';
                const label = document.createElement('span');
                label.className = 'form-label';
                label.textContent = labelText;
                const select = document.createElement('select');
                select.className = `form-input ${className}`;
                select.setAttribute('aria-label', labelText);
                const allOption = document.createElement('option');
                allOption.value = '';
                allOption.textContent = allText;
                select.appendChild(allOption);
                values.forEach(value => {
                    const option = document.createElement('option');
                    option.value = value;
                    option.textContent = value;
                    select.appendChild(option);
                });
                wrapper.append(label, select);
                return select;
            };
            const filters = document.createElement('div');
            filters.className = 'jackett-available-filters';
            const languageFilter = createFilter(
                'Язык',
                'Все языки',
                collectFilterValues(indexer => indexer.language),
                'jackett-available-language-filter'
            );
            const accessTypeFilter = createFilter(
                'Доступ',
                'Любой доступ',
                collectFilterValues(indexer => indexer.type),
                'jackett-available-type-filter'
            );
            const categoryFilter = createFilter(
                'Категория',
                'Все категории',
                JACKETT_CATEGORY_FILTER_VALUES,
                'jackett-available-category-filter'
            );
            filters.append(languageFilter.parentElement, accessTypeFilter.parentElement, categoryFilter.parentElement);
            const summary = document.createElement('div');
            summary.className = 'jackett-available-summary';
            summary.setAttribute('aria-live', 'polite');
            const list = document.createElement('div');
            list.className = 'jackett-available-list';
            list.setAttribute('role', 'list');
            body.append(searchInput, filters, summary, list);

            const cancelBtn = document.createElement('button');
            cancelBtn.className = 'btn';
            cancelBtn.type = 'button';
            cancelBtn.textContent = 'Отмена';
            footer.appendChild(cancelBtn);

            let settled = false;
            const finish = value => {
                if (settled) return;
                settled = true;
                document.removeEventListener('keydown', onKeyDown);
                overlay.classList.remove('active');
                removeOverlayAfterMotion(overlay);
                resolve(value);
            };
            const onKeyDown = event => {
                if (event.key === 'Escape') finish(null);
            };
            const render = () => {
                const query = searchInput.value.trim().toLocaleLowerCase();
                const language = normalizeFilterValue(languageFilter.value);
                const accessType = normalizeFilterValue(accessTypeFilter.value);
                const category = normalizeFilterValue(categoryFilter.value);
                const filtered = catalog.filter(indexer => [
                    indexer.name,
                    indexer.id,
                    indexer.description,
                    indexer.site,
                    indexer.language,
                    indexer.type,
                    ...(Array.isArray(indexer.categories) ? indexer.categories : [])
                ].join(' ').toLocaleLowerCase().includes(query)
                    && (!language || normalizeFilterValue(indexer.language) === language)
                    && (!accessType || normalizeFilterValue(indexer.type) === accessType)
                    && (!category || (Array.isArray(indexer.categories) && indexer.categories.some(
                        item => normalizeFilterValue(item) === category
                    ))));
                summary.textContent = `Показано: ${filtered.length} из ${catalog.length}`;
                list.replaceChildren();
                if (!filtered.length) {
                    const empty = document.createElement('div');
                    empty.className = 'jackett-available-empty';
                    empty.textContent = catalog.length ? 'По вашему запросу ничего не найдено.' : 'Доступных не настроенных индексеров нет.';
                    list.appendChild(empty);
                    return;
                }
                filtered.forEach(indexer => {
                    const row = document.createElement('div');
                    row.className = 'jackett-available-row';
                    row.setAttribute('role', 'listitem');
                    const info = document.createElement('div');
                    info.className = 'jackett-available-info';
                    const name = document.createElement('span');
                    name.className = 'jackett-available-name';
                    name.textContent = indexer.name;
                    const meta = document.createElement('span');
                    meta.className = 'jackett-available-meta';
                    meta.textContent = [indexer.language, indexer.type, indexer.id, ...(indexer.categories || [])]
                        .filter(Boolean)
                        .join(' · ');
                    info.append(name, meta);
                    if (indexer.description) {
                        const description = document.createElement('span');
                        description.className = 'jackett-available-description';
                        description.textContent = indexer.description;
                        info.appendChild(description);
                    }
                    const addBtn = document.createElement('button');
                    addBtn.className = 'btn btn-sm';
                    addBtn.type = 'button';
                    addBtn.textContent = 'Добавить';
                    addBtn.addEventListener('click', () => finish(indexer.id));
                    row.append(info, addBtn);
                    list.appendChild(row);
                });
            };
            const onSearch = () => render();
            searchInput.addEventListener('input', onSearch);
            languageFilter.addEventListener('change', onSearch);
            accessTypeFilter.addEventListener('change', onSearch);
            categoryFilter.addEventListener('change', onSearch);
            cancelBtn.addEventListener('click', () => finish(null));
            overlay.addEventListener('click', event => {
                if (event.target === overlay) finish(null);
            });
            document.addEventListener('keydown', onKeyDown);
            document.body.appendChild(overlay);
            render();
            requestAnimationFrame(() => {
                overlay.classList.add('active');
                searchInput.focus();
            });
        });
    }

    function showJackettDeleteDialog(indexer) {
        return ConfirmDialog.confirm({
            title: `Удалить ${indexer.name}?`,
            message: 'Jackett удалит индексер из настроенных источников. Скачанные файлы MediaPlayer не затрагиваются.',
            confirmLabel: 'Удалить',
            danger: true
        });
    }

    function showJackettIndexerConfigDialog(indexer, config) {
        return new Promise(resolve => {
            const { overlay, body, footer } = createSettingsDialog(
                'jackett-config-dialog-overlay',
                `Настройка ${indexer.name}`,
                'Параметры сохраняются в Jackett. Секретные поля не показываются; оставьте их пустыми, чтобы сохранить текущее значение.'
            );
            const form = document.createElement('form');
            form.className = 'jackett-config-form';
            form.id = 'jackettConfigForm';
            const fields = Array.isArray(config?.fields) ? config.fields : [];
            fields.forEach(field => {
                const type = String(field.type || 'inputstring').toLowerCase();
                if (['displayinfo', 'displaytitle', 'info'].includes(type)) {
                    const info = document.createElement('p');
                    info.className = 'jackett-config-info';
                    info.textContent = field.name || 'Информация';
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
                    Object.entries(field.options || {}).forEach(([value, optionLabel]) => {
                        const option = document.createElement('option');
                        option.value = value;
                        option.textContent = optionLabel;
                        input.appendChild(option);
                    });
                    if (field.value !== null && field.value !== undefined) input.value = String(field.value);
                } else {
                    input = document.createElement('input');
                    input.type = field.sensitive || type.includes('password') ? 'password' : 'text';
                    input.value = field.sensitive ? '' : field.value === null || field.value === undefined ? '' : String(field.value);
                    if (field.sensitive && field.hasValue) input.placeholder = 'Сохранено — оставьте пустым без изменений';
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

            const cancelBtn = document.createElement('button');
            cancelBtn.className = 'btn';
            cancelBtn.type = 'button';
            cancelBtn.textContent = 'Отмена';
            const saveBtn = document.createElement('button');
            saveBtn.className = 'btn btn-primary';
            saveBtn.type = 'submit';
            saveBtn.setAttribute('form', form.id);
            saveBtn.textContent = 'Сохранить';
            footer.append(cancelBtn, saveBtn);
            body.appendChild(form);

            let settled = false;
            const finish = value => {
                if (settled) return;
                settled = true;
                document.removeEventListener('keydown', onKeyDown);
                overlay.classList.remove('active');
                removeOverlayAfterMotion(overlay);
                resolve(value);
            };
            const onKeyDown = event => {
                if (event.key === 'Escape') finish(null);
            };
            cancelBtn.addEventListener('click', () => finish(null));
            form.addEventListener('submit', event => {
                event.preventDefault();
                const updates = Array.from(form.querySelectorAll('[data-jackett-config-field]')).map(input => ({
                    id: input.dataset.jackettConfigField,
                    value: input.type === 'checkbox' ? input.checked : input.value
                }));
                finish(updates);
            });
            overlay.addEventListener('click', event => {
                if (event.target === overlay) finish(null);
            });
            document.addEventListener('keydown', onKeyDown);
            document.body.appendChild(overlay);
            requestAnimationFrame(() => {
                overlay.classList.add('active');
                (form.querySelector('input, select') || cancelBtn).focus();
            });
        });
    }

    async function chooseMediaPlayerFolder() {
        if (!mediaPlayerService || !currentState.mediaPlayerEnabled) return;
        const request = ++mediaPlayerSetupRequest;
        try {
            const result = await mediaPlayerService.selectInstallFolder();
            if (request !== mediaPlayerSetupRequest || !currentState.mediaPlayerEnabled) return;
            currentState.mediaPlayerSetup = normalizeMediaPlayerSetup({
                ...currentState.mediaPlayerSetup,
                enabled: true,
                status: 'path_required',
                installPath: result.installPath,
                checks: [],
                errorCode: '',
                errorMessage: ''
            }, true);
            mediaPlayerRetentionLoaded = false;
            renderMediaPlayerSetup();
            if (mediaplayerRetentionStatus) {
                mediaplayerRetentionStatus.textContent = 'Проверьте установку MediaPlayer, чтобы открыть настройки торрентов.';
            }
            updateDirtyState();
            await verifyMediaPlayerInstallation();
        } catch (error) {
            if (request !== mediaPlayerSetupRequest || !currentState.mediaPlayerEnabled) return;
            currentState.mediaPlayerSetup = normalizeMediaPlayerSetup({
                ...currentState.mediaPlayerSetup,
                enabled: true,
                status: 'error',
                errorCode: error?.code || 'setup_verification_failed',
                errorMessage: error?.message || 'Не удалось выбрать папку MediaPlayer.'
            }, true);
            renderMediaPlayerSetup();
            updateDirtyState();
        }
    }

    async function verifyMediaPlayerInstallation() {
        const installPath = currentState.mediaPlayerSetup?.installPath;
        if (!mediaPlayerService || !currentState.mediaPlayerEnabled) return;
        invalidateMediaPlayerStorage();
        const request = ++mediaPlayerSetupRequest;
        const isCurrent = () => request === mediaPlayerSetupRequest && currentState.mediaPlayerEnabled;
        currentState.mediaPlayerSetup = normalizeMediaPlayerSetup({
            ...currentState.mediaPlayerSetup,
            enabled: true,
            status: 'verifying',
            errorCode: '',
            errorMessage: ''
        }, true);
        renderMediaPlayerSetup();
        try {
            const setup = installPath
                ? await mediaPlayerService.verifyInstallation(installPath, { shouldPersist: isCurrent })
                : await mediaPlayerService.autoConnectInstallation({ shouldPersist: isCurrent });
            if (!isCurrent()) return;
            currentState.mediaPlayerSetup = normalizeMediaPlayerSetup(setup, true);
            mediaPlayerRetentionLoaded = false;
            renderMediaPlayerSetup();
            if (currentState.mediaPlayerSetup.status === 'ready') {
                await loadMediaPlayerSettings();
            } else if (mediaplayerRetentionStatus) {
                mediaplayerRetentionStatus.textContent = 'Настройки торрентов заблокированы до успешной проверки.';
            }
            updateDirtyState();
        } catch (error) {
            if (!isCurrent()) return;
            currentState.mediaPlayerSetup = normalizeMediaPlayerSetup({
                ...currentState.mediaPlayerSetup,
                enabled: true,
                status: 'error',
                errorCode: error?.code || 'setup_verification_failed',
                errorMessage: error?.message || 'Не удалось проверить MediaPlayer.'
            }, true);
            mediaPlayerRetentionLoaded = false;
            renderMediaPlayerSetup();
            if (mediaplayerRetentionStatus) {
                mediaplayerRetentionStatus.textContent = 'Настройки торрентов заблокированы до успешной проверки.';
            }
            updateDirtyState();
        }
    }

    /**
     * Update UI from currentState
     */
    function updateUIFromState() {
        // Set radio button for display mode
        for (const radio of displayModeRadios) {
            if (radio.value === currentState.displayMode) {
                radio.checked = true;
                break;
            }
        }
        
        // Set language dropdown
        updateDropdownUI(currentState.language);

        // Anime radio toggle
        if (animeRadioToggle) {
            animeRadioToggle.checked = currentState.showAnimeRadio;
            if (radioSourceGroup) {
                radioSourceGroup.style.display = currentState.showAnimeRadio ? 'block' : 'none';
            }
            const radioBlock = document.getElementById('navigationLeft');
            if (radioBlock) {
                radioBlock.style.display = currentState.showAnimeRadio ? 'flex' : 'none';
            }
        }

        // Set source radio
        if (radioSourceRadios) {
            for (const radio of radioSourceRadios) {
                radio.checked = (radio.value === currentState.animeRadioSource);
            }
        }

        // Mini games toggle
        if (gamesToggle) {
            gamesToggle.checked = currentState.showGames;
            const gamesBtn = document.getElementById('navGamesBtn');
            if (gamesBtn) {
                gamesBtn.style.display = currentState.showGames ? 'inline-flex' : 'none';
            }
        }

        if (seasonalDecorToggle) {
            seasonalDecorToggle.checked = currentState.seasonalDecorEnabled !== false;
        }
        previewSeasonalDecor();

        if (extensionAutoUpdateToggle) {
            extensionAutoUpdateToggle.checked = currentState.autoUpdateEnabled === true;
        }

        if (torrentRetentionSelect && mediaPlayerRetentionLoaded) {
            torrentRetentionSelect.value = String(currentState.torrentRetentionDays);
        }

        renderMediaPlayerSetup();
        updateSubtitleAppearanceUI();
    }

    /**
     * Load current settings from storage
     */
    async function loadSettings() {
        try {
            invalidateMediaPlayerStorage();
            mediaPlayerRetentionLoaded = false;
            if (torrentRetentionSelect) torrentRetentionSelect.disabled = true;
            const result = await chrome.storage.local.get([
                'displayMode',
                'language',
                'showAnimeRadio',
                'animeRadioSource',
                'showGames',
                'seasonalDecorEnabled',
                'mediaPlayerEnabled',
                MEDIA_PLAYER_SETUP_STORAGE_KEY,
                SUBTITLE_APPEARANCE_STORAGE_KEY
            ]);
            // Null until the Extension Hub client of this version first ran: on by default.
            const autoUpdate = await readAutoUpdate();
            const mediaPlayerEnabled = result.mediaPlayerEnabled === true;
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(MEDIA_PLAYER_ENABLED_HINT_KEY, mediaPlayerEnabled ? '1' : '0');
                }
            } catch { /* ignore */ }
            const storedMediaPlayerSetup = normalizeMediaPlayerSetup(
                result[MEDIA_PLAYER_SETUP_STORAGE_KEY],
                mediaPlayerEnabled
            );
            
            initialState = {
                displayMode: result.displayMode || DEFAULT_SETTINGS.displayMode,
                language: result.language || i18n.currentLocale || DEFAULT_SETTINGS.language,
                showAnimeRadio: result.showAnimeRadio ?? false,
                animeRadioSource: result.animeRadioSource || 'anison',
                showGames: result.showGames ?? false,
                seasonalDecorEnabled: result.seasonalDecorEnabled !== false,
                torrentRetentionDays: initialState.torrentRetentionDays ?? 7,
                mediaPlayerEnabled,
                mediaPlayerSetup: storedMediaPlayerSetup,
                subtitleAppearance: normalizeSubtitleAppearance(result[SUBTITLE_APPEARANCE_STORAGE_KEY]),
                autoUpdateEnabled: autoUpdate !== false
            };
            
            currentState = {
                ...initialState,
                subtitleAppearance: { ...initialState.subtitleAppearance }
            };
            
            updateUIFromState();
            
            // Ensure language matches initial
            if (i18n.currentLocale !== initialState.language) {
                await i18n.setLanguage(initialState.language);
                i18n.translatePage();
            }
            
            updateDirtyState();
            await loadMediaPlayerSettings();
        } catch (error) {
            console.error('Failed to load settings:', error);
        }
    }

    async function loadMediaPlayerSettings() {
        invalidateMediaPlayerStorage();
        const request = mediaPlayerSettingsRequest;
        const controller = new AbortController();
        mediaPlayerSettingsController = controller;
        const isCurrent = () => request === mediaPlayerSettingsRequest && !controller.signal.aborted
            && currentState.mediaPlayerEnabled;
        if (!currentState.mediaPlayerEnabled) {
            mediaPlayerRetentionLoaded = false;
            if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = 'Включите MediaPlayer и завершите проверку установки.';
            await loadJackettIndexers();
            renderMediaPlayerSetup();
            return;
        }
        if (currentState.mediaPlayerSetup.status !== 'ready') {
            mediaPlayerRetentionLoaded = false;
            if (torrentRetentionSelect) torrentRetentionSelect.disabled = true;
            if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = 'Настройки торрентов заблокированы до успешной проверки.';
            await loadJackettIndexers();
            renderMediaPlayerSetup();
            return;
        }
        if (!mediaPlayerService || !torrentRetentionSelect) {
            if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = 'MediaPlayer недоступен на этой странице.';
            return;
        }
        mediaPlayerStorageLoading = true;
        setMediaPlayerStorageStatus('loading');
        if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = 'Подключение к MediaPlayer…';
        try {
            const runtimeSetup = await mediaPlayerService.getRuntimeReadiness({ signal: controller.signal, shouldPersist: isCurrent });
            if (!isCurrent()) return;
            currentState.mediaPlayerSetup = normalizeMediaPlayerSetup(runtimeSetup, true);
            initialState.mediaPlayerSetup = normalizeMediaPlayerSetup(runtimeSetup, true);
            if (currentState.mediaPlayerSetup.status !== 'ready') {
                mediaPlayerRetentionLoaded = false;
                if (torrentRetentionSelect) torrentRetentionSelect.disabled = true;
                renderMediaPlayerSetup();
                if (mediaplayerRetentionStatus) {
                    mediaplayerRetentionStatus.textContent = 'Настройки торрентов заблокированы до успешной проверки.';
                }
                await loadJackettIndexers();
                return;
            }
            const settings = await mediaPlayerService.getSettings({ signal: controller.signal });
            if (!isCurrent()) return;
            const days = Number(settings.torrentRetentionDays);
            currentState.torrentRetentionDays = days;
            initialState.torrentRetentionDays = days;
            mediaPlayerRetentionLoaded = true;
            mediaPlayerStorageState = settings.storage;
            mediaPlayerStorageLoading = false;
            setMediaPlayerStorageStatus('ready');
            torrentRetentionSelect.disabled = false;
            updateUIFromState();
            await loadJackettIndexers();
            if (!isCurrent()) return;
            updateDirtyState();
            if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = 'Изменения применяются после нажатия «Сохранить».';
        } catch (error) {
            if (!isCurrent()) return;
            mediaPlayerRetentionLoaded = false;
            torrentRetentionSelect.disabled = true;
            currentState.mediaPlayerSetup = normalizeMediaPlayerSetup({
                ...currentState.mediaPlayerSetup,
                enabled: true,
                status: 'error',
                errorCode: error?.code || 'connection_failed',
                errorMessage: error?.message || 'Проверьте запуск службы.'
            }, true);
            renderMediaPlayerSetup();
            mediaPlayerStorageLoading = false;
            setMediaPlayerStorageStatus('error', mediaPlayerStorageErrorMessage(error));
            await loadJackettIndexers();
            if (!isCurrent()) return;
            if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = `MediaPlayer недоступен: ${error?.message || 'проверьте запуск службы.'}`;
            updateDirtyState();
        } finally {
            if (request === mediaPlayerSettingsRequest) {
                mediaPlayerStorageLoading = false;
                if (mediaPlayerSettingsController === controller) mediaPlayerSettingsController = null;
                renderMediaPlayerStorage();
            }
        }
    }

    /**
     * Save settings to storage
     */
    async function saveSettings() {
        if (settingsSaveInFlight || mediaPlayerSettingsSaving || mediaPlayerFolderChoosing) return false;
        settingsSaveInFlight = true;
        renderMediaPlayerStorage();
        try {
            const autoUpdateChanged = currentState.autoUpdateEnabled !== initialState.autoUpdateEnabled;
            if (!await persistMediaPlayerSettings({ includeRetention: true })) return false;
            await newsPane?.save();
            const subtitleAppearance = normalizeSubtitleAppearance(currentState.subtitleAppearance);
            currentState.subtitleAppearance = subtitleAppearance;
            if (!currentState.mediaPlayerEnabled) {
                currentState.mediaPlayerSetup = createDefaultMediaPlayerSetup();
            } else {
                currentState.mediaPlayerSetup = normalizeMediaPlayerSetup(currentState.mediaPlayerSetup, true);
            }
            if (mediaPlayerService) {
                await mediaPlayerService.writeSetupState(currentState.mediaPlayerSetup);
            }
            await chrome.storage.local.set({
                displayMode: currentState.displayMode,
                language: currentState.language,
                showAnimeRadio: currentState.showAnimeRadio,
                animeRadioSource: currentState.animeRadioSource,
                showGames: currentState.showGames,
                seasonalDecorEnabled: currentState.seasonalDecorEnabled !== false,
                mediaPlayerEnabled: currentState.mediaPlayerEnabled,
                [MEDIA_PLAYER_SETUP_STORAGE_KEY]: currentState.mediaPlayerSetup,
                [SUBTITLE_APPEARANCE_STORAGE_KEY]: subtitleAppearance
            });
            await chrome.storage.sync.set({ language: currentState.language });
            window.SeasonalThemeService?.setEnabled(currentState.seasonalDecorEnabled !== false);

            if (autoUpdateChanged) {
                await saveAutoUpdate(currentState.autoUpdateEnabled === true);
            }

            // If language changed, ensure i18n saves it globally depending on how it's structured, but i18n.setLanguage was already called on preview.
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(MEDIA_PLAYER_ENABLED_HINT_KEY, currentState.mediaPlayerEnabled ? '1' : '0');
                }
            } catch { /* ignore */ }

            // Notify background script
            chrome.runtime.sendMessage({
                type: 'SETTINGS_UPDATED',
                settings: { 
                    displayMode: currentState.displayMode,
                    language: currentState.language,
                    showAnimeRadio: currentState.showAnimeRadio,
                    animeRadioSource: currentState.animeRadioSource,
                    showGames: currentState.showGames,
                    mediaPlayerEnabled: currentState.mediaPlayerEnabled,
                    autoUpdateEnabled: currentState.autoUpdateEnabled,
                    mediaPlayerSetup: currentState.mediaPlayerSetup,
                    [SUBTITLE_APPEARANCE_STORAGE_KEY]: subtitleAppearance
                }
            });

            initialState = {
                ...currentState,
                subtitleAppearance: { ...subtitleAppearance }
            };
            updateDirtyState();

            Utils.showToast(i18n.get('settings.saved'), 'success');
            return true;
        } catch (error) {
            console.error('Failed to save settings:', error);
            Utils.showToast(i18n.get('settings.save_failed'), 'error');
            return false;
        } finally {
            settingsSaveInFlight = false;
            renderMediaPlayerStorage();
        }
    }

    /**
     * Reset settings to defaults
     */
    async function resetSettings() {
        if (settingsSaveInFlight || mediaPlayerSettingsSaving || mediaPlayerFolderChoosing) return;
        const confirmed = await ConfirmDialog.confirm({
            title: i18n.get('confirm_dialog.reset_settings_title'),
            message: i18n.get('settings.reset_confirm'),
            confirmLabel: i18n.get('confirm_dialog.reset'),
            danger: true
        });
        if (confirmed) {
            try {
                if (mediaPlayerRetentionLoaded && currentState.torrentRetentionDays !== 7) {
                    if (!mediaPlayerService) throw new Error('MediaPlayer недоступен.');
                    await mediaPlayerService.updateSettings({ torrentRetentionDays: 7 });
                }
                const defaultSubtitleAppearance = createDefaultSubtitleAppearance();
                const defaultMediaPlayerSetup = createDefaultMediaPlayerSetup();
                if (mediaPlayerService) await mediaPlayerService.writeSetupState(defaultMediaPlayerSetup);
                await chrome.storage.local.set({
                    ...DEFAULT_SETTINGS,
                    [MEDIA_PLAYER_SETUP_STORAGE_KEY]: defaultMediaPlayerSetup,
                    [SUBTITLE_APPEARANCE_STORAGE_KEY]: defaultSubtitleAppearance
                });
                await chrome.storage.sync.set({ language: DEFAULT_SETTINGS.language });
                await newsPane?.reset();
                await saveAutoUpdate(true).catch(error => console.warn('Could not reset automatic updates:', error));
                
                // Reload UI
                await loadSettings();
                
                // Notify background
                chrome.runtime.sendMessage({
                    type: 'SETTINGS_UPDATED',
                    settings: {
                        ...DEFAULT_SETTINGS,
                        mediaPlayerSetup: defaultMediaPlayerSetup,
                        [SUBTITLE_APPEARANCE_STORAGE_KEY]: defaultSubtitleAppearance
                    }
                });

                Utils.showToast(i18n.get('settings.reset_done'), 'success');
            } catch (error) {
                console.error('Failed to reset settings:', error);
            }
        }
    }

    function removeOverlayAfterMotion(overlay) {
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) overlay.remove();
        else setTimeout(() => overlay.remove(), 200);
    }

    // Input Event Listeners for tracking dirty state
    for (const radio of displayModeRadios) {
        radio.addEventListener('change', (e) => {
            currentState.displayMode = e.target.value;
            updateDirtyState();
        });
    }

    if (animeRadioToggle) {
        animeRadioToggle.addEventListener('change', (e) => {
            currentState.showAnimeRadio = e.target.checked;
            updateDirtyState();
            
            // Immediately update visually 
            if (radioSourceGroup) {
                radioSourceGroup.style.display = e.target.checked ? 'block' : 'none';
            }
            const radioBlock = document.getElementById('navigationLeft');
            if (radioBlock) {
                radioBlock.style.display = e.target.checked ? 'flex' : 'none';
            }
        });
    }

    if (gamesToggle) {
        gamesToggle.addEventListener('change', (e) => {
            currentState.showGames = e.target.checked;
            updateDirtyState();
            
            const gamesBtn = document.getElementById('navGamesBtn');
            if (gamesBtn) {
                gamesBtn.style.display = e.target.checked ? 'inline-flex' : 'none';
            }
        });
    }

    if (seasonalDecorToggle) {
        seasonalDecorToggle.addEventListener('change', (e) => {
            currentState.seasonalDecorEnabled = e.target.checked;
            updateDirtyState();
            previewSeasonalDecor();
        });
    }

    bindRatingIntegrations();

    for (const radio of radioSourceRadios) {
        radio.addEventListener('change', (e) => {
            currentState.animeRadioSource = e.target.value;
            updateDirtyState();
        });
    }

    if (extensionAutoUpdateToggle) {
        extensionAutoUpdateToggle.addEventListener('change', (event) => {
            currentState.autoUpdateEnabled = event.target.checked;
            updateDirtyState();
        });
    }

    bindUpdatesPane({ confirmPlayback: showPlaybackUpdateDialog });

    if (subtitleFontSizePercentInput) {
        subtitleFontSizePercentInput.addEventListener('input', (event) => {
            updateSubtitleAppearance('fontSizePercent', event.target.value);
        });
    }

    if (subtitleColorInput) {
        subtitleColorInput.addEventListener('input', (event) => {
            updateSubtitleAppearance('color', event.target.value);
        });
    }

    if (subtitlePositionSelect) {
        subtitlePositionSelect.addEventListener('change', (event) => {
            updateSubtitleAppearance('position', event.target.value);
        });
    }

    if (subtitleOffsetPercentInput) {
        subtitleOffsetPercentInput.addEventListener('input', (event) => {
            updateSubtitleAppearance('offsetPercent', event.target.value);
        });
    }

    if (subtitleBackgroundOpacityInput) {
        subtitleBackgroundOpacityInput.addEventListener('input', (event) => {
            updateSubtitleAppearance('backgroundOpacity', event.target.value);
        });
    }

    if (subtitleTextShadowSelect) {
        subtitleTextShadowSelect.addEventListener('change', (event) => {
            updateSubtitleAppearance('textShadow', event.target.value);
        });
    }

    if (subtitleAppearanceResetBtn) {
        subtitleAppearanceResetBtn.addEventListener('click', () => {
            currentState.subtitleAppearance = createDefaultSubtitleAppearance();
            updateSubtitleAppearanceUI();
            updateDirtyState();
        });
    }

    if (mediaPlayerEnabledToggle) {
        mediaPlayerEnabledToggle.addEventListener('change', (event) => {
            mediaPlayerSetupRequest += 1;
            invalidateMediaPlayerStorage();
            const enabled = event.target.checked;
            currentState.mediaPlayerEnabled = enabled;
            currentState.mediaPlayerSetup = normalizeMediaPlayerSetup({
                ...currentState.mediaPlayerSetup,
                enabled,
                status: enabled ? 'path_required' : 'disabled',
                errorCode: '',
                errorMessage: ''
            }, enabled);
            mediaPlayerRetentionLoaded = false;
            renderMediaPlayerSetup();
            if (mediaplayerRetentionStatus) {
                mediaplayerRetentionStatus.textContent = enabled
                    ? 'Подключаем установленный MediaPlayer…'
                    : 'Включите MediaPlayer и завершите проверку установки.';
            }
            void loadJackettIndexers();
            updateDirtyState();
            if (enabled) void verifyMediaPlayerInstallation();
        });
    }

    if (mediaPlayerChooseFolderBtn) {
        mediaPlayerChooseFolderBtn.addEventListener('click', chooseMediaPlayerFolder);
    }

    if (mediaPlayerVerifyBtn) {
        mediaPlayerVerifyBtn.addEventListener('click', verifyMediaPlayerInstallation);
    }

    mediaPlayerDownloadChooseBtn?.addEventListener('click', chooseMediaPlayerDownloadFolder);
    mediaPlayerDownloadSaveBtn?.addEventListener('click', () => { void persistMediaPlayerSettings(); });
    mediaPlayerDownloadCancelBtn?.addEventListener('click', cancelMediaPlayerDownloadDraft);
    mediaPlayerDownloadGrantBtn?.addEventListener('click', grantMediaPlayerDownloadFolderAccess);

    if (jackettIndexersRefreshBtn) {
        jackettIndexersRefreshBtn.addEventListener('click', () => {
            void loadJackettIndexers();
        });
    }

    if (jackettIndexerAddBtn) {
        jackettIndexerAddBtn.addEventListener('click', () => {
            void addJackettIndexer();
        });
    }

    if (jackettIndexersList) {
        jackettIndexersList.addEventListener('change', (event) => {
            if (event.target?.matches?.('[data-indexer-id]')) {
                void updateJackettIndexerSelection();
            }
        });
        jackettIndexersList.addEventListener('click', (event) => {
            const configureButton = event.target?.closest?.('[data-indexer-configure-id]');
            if (configureButton) {
                void configureJackettIndexer(configureButton.dataset.indexerConfigureId);
                return;
            }
            const deleteButton = event.target?.closest?.('[data-indexer-delete-id]');
            if (deleteButton) {
                void deleteJackettIndexer(deleteButton.dataset.indexerDeleteId);
                return;
            }
            const testButton = event.target?.closest?.('[data-indexer-test-id]');
            if (testButton) void testJackettIndexer(testButton.dataset.indexerTestId);
        });
    }

    if (torrentRetentionSelect) {
        torrentRetentionSelect.addEventListener('change', (event) => {
            currentState.torrentRetentionDays = Number(event.target.value);
            if (mediaplayerRetentionStatus) mediaplayerRetentionStatus.textContent = 'Есть несохранённое изменение.';
            updateDirtyState();
        });
    }

    // Event Listeners for buttons
    saveBtn.addEventListener('click', saveSettings);
    resetBtn.addEventListener('click', resetSettings);

    // Initialize
    loadSettings();
    
    // ThemeService is the single owner of persisted theme state and DOM classes.
    // A choice applies at once on every open page, so Save and Reset do not cover it.
    if (window.ThemeService) {
        const themeRadios = [...document.querySelectorAll('input[name="theme"]')];
        const showTheme = () => {
            const preference = window.ThemeService.getPreference();
            themeRadios.forEach(radio => { radio.checked = radio.value === preference; });
        };
        window.ThemeService.subscribe(showTheme);
        window.ThemeService.applyCurrentTheme();
        themeRadios.forEach(radio => radio.addEventListener('change', () => window.ThemeService.applyTheme(radio.value)));
    }

    // CursorService owns the cursor like ThemeService owns the theme: a choice applies
    // at once on every open page, so Save and Reset do not cover it either.
    if (window.CursorService) setupCursorSettings(window.CursorService);

    function setupCursorSettings(cursors) {
        const toggle = document.getElementById('cursorEnabledToggle');
        const body = document.getElementById('cursorSettingsBody');
        const size = document.getElementById('cursorSize');
        const softness = document.getElementById('cursorSoftness');
        const sizeOutput = document.getElementById('cursorSizeOutput');
        const softnessOutput = document.getElementById('cursorSoftnessOutput');
        const resetBtn = document.getElementById('cursorResetBtn');
        const variantRadios = [...document.querySelectorAll('input[name="cursorVariant"]')];
        if (!toggle || !body || !size || !softness) return;

        const { min: softMin, max: softMax } = cursors.LIMITS.softness;
        const softnessPercent = value => Math.round((value - softMin) / (softMax - softMin) * 100);

        const pageInk = () => (document.documentElement.classList.contains('light-theme') ? 'light' : 'dark');

        const imageRow = (settings, ink) => {
            const sources = cursors.images({ ...settings, enabled: true }, ink);
            return ['default', 'pointer', 'text'].map(name => {
                const image = document.createElement('img');
                image.src = sources[name];
                image.alt = '';
                return image;
            });
        };

        const show = settings => {
            toggle.checked = settings.enabled;
            body.hidden = !settings.enabled;
            size.value = String(settings.size);
            softness.value = String(settings.softness);
            [size, softness].forEach(showRangeFill);
            if (sizeOutput) sizeOutput.textContent = `${settings.size} px`;
            if (softnessOutput) softnessOutput.textContent = `${softnessPercent(settings.softness)}%`;
            variantRadios.forEach(radio => { radio.checked = radio.value === settings.variant; });
            // Previews at 1.5× the chosen size, so the size slider is visible in them too.
            body.style.setProperty('--cursor-preview-size', `${settings.size * 1.5}px`);
            document.querySelectorAll('[data-cursor-preview]').forEach(scene => {
                scene.replaceChildren(...imageRow(settings, scene.dataset.cursorPreview));
            });
            document.querySelectorAll('[data-cursor-variant-preview]').forEach(card => {
                card.replaceChildren(...imageRow({ ...settings, variant: card.dataset.cursorVariantPreview }, pageInk()));
            });
        };

        cursors.subscribe(show);
        show(cursors.getSettings());
        window.ThemeService?.subscribe(() => show(cursors.getSettings()));

        toggle.addEventListener('change', () => cursors.update({ enabled: toggle.checked }));
        size.addEventListener('input', () => cursors.update({ size: Number(size.value) }));
        softness.addEventListener('input', () => cursors.update({ softness: Number(softness.value) }));
        variantRadios.forEach(radio => radio.addEventListener('change', () => {
            if (radio.checked) cursors.update({ variant: radio.value });
        }));
        resetBtn?.addEventListener('click', () => cursors.reset());
    }

    // Popcorn, the mascot, applies at once too: the open tabs hear the storage event, this
    // one hears the signal (src/shared/mascot/Mascot.js). It is on unless switched off.
    setupMascotSettings();

    function setupMascotSettings() {
        const toggle = document.getElementById('mascotEnabledToggle');
        if (!toggle) return;
        const KEY = 'movieExtension.mascot';
        const read = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
        toggle.checked = read();
        toggle.addEventListener('change', () => {
            try { localStorage.setItem(KEY, toggle.checked ? 'on' : 'off'); } catch { /* storage off: nothing to keep */ }
            document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'enabled' } }));
        });
        window.addEventListener('storage', event => {
            if (event.key === KEY || event.key === null) toggle.checked = read();
        });
    }

    /**
     * Custom Unsaved Dialog UI
     */
    function showUnsavedDialog(onCancel, onSave) {
        const { overlay, footer } = createSettingsDialog(
            'unsaved-dialog-overlay',
            'Внимание',
            'У вас есть несохранённые изменения. Что хотите сделать?'
        );

        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'btn';
        cancelBtn.type = 'button';
        cancelBtn.textContent = 'Отменить изменения';
        cancelBtn.addEventListener('click', async () => {
            overlay.classList.remove('active');
            removeOverlayAfterMotion(overlay);
            
            // Revert state (deep clone nested objects and discard NewsSettingsPane draft)
            currentState = {
                ...initialState,
                subtitleAppearance: { ...initialState.subtitleAppearance },
                mediaPlayerSetup: normalizeMediaPlayerSetup(initialState.mediaPlayerSetup, initialState.mediaPlayerEnabled)
            };
            mediaPlayerDownloadDraftPath = '';
            mediaPlayerStorageStatusState = { key: 'ready', detail: '' };
            newsPane?.discardDraft?.();
            updateUIFromState();
            updateDirtyState();
            if (i18n.currentLocale !== initialState.language) {
                await i18n.setLanguage(initialState.language);
                i18n.translatePage();
            }
            
            if (onCancel) onCancel();
        });

        const confirmBtn = document.createElement('button');
        confirmBtn.className = 'btn btn-primary';
        confirmBtn.type = 'button';
        confirmBtn.textContent = 'Сохранить';
        confirmBtn.addEventListener('click', async () => {
            overlay.classList.remove('active');
            removeOverlayAfterMotion(overlay);
            
            const saved = await saveSettings();
            if (saved && onSave) onSave();
        });

        footer.append(cancelBtn, confirmBtn);

        document.body.appendChild(overlay);

        // Trigger animation
        requestAnimationFrame(() => {
            overlay.classList.add('active');
        });
    }

    function showPlaybackUpdateDialog(version) {
        return ConfirmDialog.confirm({
            title: i18n.get('settings.updates.playback_warning_title'),
            message: i18n.get('settings.updates.playback_warning').replace('{version}', version || 'latest'),
            confirmLabel: i18n.get('settings.updates.playback_confirm_button'),
            cancelLabel: i18n.get('settings.updates.playback_decline_button')
        });
    }

    /**
     * Intercept Navigation
     */
    function setupNavigationInterception() {
        // 1. Intercept all global link clicks
        const linkInterceptor = (e) => {
            const link = e.target.closest('a');
            if (link && link.href && !link.href.startsWith('javascript:') && !link.href.includes('#')) {
                if (updateDirtyState()) {
                    e.preventDefault();
                    e.stopPropagation();
                    const targetHref = link.href;
                    showUnsavedDialog(
                        () => { window.location.href = targetHref; },
                        async () => { window.location.href = targetHref; }
                    );
                }
            }
        };
        
        document.addEventListener('mousedown', linkInterceptor, true);
        document.addEventListener('click', (e) => {
            const link = e.target.closest('a');
            // If we caught it in mousedown, just prevent click on dirty forms to avoid double triggers
            if (link && link.href && !link.href.startsWith('javascript:') && !link.href.includes('#')) {
                if (updateDirtyState()) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }
        }, true);

        // 2. Intercept Navigation.js methods securely via prototype
        if (typeof Navigation !== 'undefined') {
            const origNavigate = Navigation.prototype.navigateToPage;
            if (origNavigate && !Navigation.prototype._navigateIntercepted) {
                Navigation.prototype._navigateIntercepted = true;
                Navigation.prototype.navigateToPage = function(page) {
                    if (updateDirtyState() && page !== 'settings') {
                        showUnsavedDialog(
                            () => { origNavigate.call(this, page); },
                            async () => { origNavigate.call(this, page); }
                        );
                        return;
                    }
                    origNavigate.call(this, page);
                };
            }

            const origNavSearch = Navigation.prototype.navigateToSearchWithQuery;
            if (origNavSearch && !Navigation.prototype._searchIntercepted) {
                Navigation.prototype._searchIntercepted = true;
                Navigation.prototype.navigateToSearchWithQuery = function(query) {
                    if (updateDirtyState()) {
                        showUnsavedDialog(
                            () => { origNavSearch.call(this, query); },
                            async () => { origNavSearch.call(this, query); }
                        );
                        return;
                    }
                    origNavSearch.call(this, query);
                };
            }
        }

        // 3. Intercept chrome.tabs.create (e.g. from Navigation.js or anywhere else)
        if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
            const origTabsCreate = chrome.tabs.create;
            if (!chrome.tabs.create._intercepted) {
                chrome.tabs.create = function(createProperties, callback) {
                    if (updateDirtyState() && typeof createProperties.url === 'string' && !createProperties.url.includes('settings.html')) {
                        showUnsavedDialog(
                            () => { origTabsCreate.call(chrome.tabs, createProperties, callback); },
                            async () => { origTabsCreate.call(chrome.tabs, createProperties, callback); }
                        );
                        return;
                    }
                    origTabsCreate.call(chrome.tabs, createProperties, callback);
                };
                chrome.tabs.create._intercepted = true;
            }
        }

        // 4. Intercept history.pushState
        if (typeof history !== 'undefined' && history.pushState) {
            const origPushState = history.pushState;
            if (!history.pushState._intercepted) {
                history.pushState = function(state, unused, url) {
                    if (updateDirtyState()) {
                        showUnsavedDialog(
                            () => { origPushState.call(history, state, unused, url); },
                            async () => { origPushState.call(history, state, unused, url); }
                        );
                        return;
                    }
                    origPushState.call(history, state, unused, url);
                };
                history.pushState._intercepted = true;
            }
        }
    }

});

/**
 * External rating integration toggles (IMDb, Kinopoisk). They apply immediately
 * (not through Save): turning one on may open the site's sign-in tab, and the
 * toggle completes once the user is signed in there.
 */
function bindRatingIntegrations() {
    if (typeof ExternalRatingSync === 'undefined') return;
    bindRatingIntegration('imdb', ImdbRatingSync, 'imdbIntegrationToggle', 'imdbIntegrationStatus');
    bindRatingIntegration('kinopoisk', KinopoiskRatingSync, 'kinopoiskIntegrationToggle', 'kinopoiskIntegrationStatus');
}

function bindRatingIntegration(provider, SyncClass, toggleId, statusId) {
    const toggle = document.getElementById(toggleId);
    const statusEl = document.getElementById(statusId);
    if (!toggle) return;

    let busy = false;
    const render = (status) => {
        if (!status || status.status === 'failed') return;
        toggle.checked = Boolean(status.connected || status.pendingConnect);
        let text;
        if (status.connected) {
            text = status.pending > 0
                ? ` ${i18n.get('settings.integrations.status_pending').replace('{count}', status.pending)}` : '';
        } else if (status.pendingConnect) {
            text = i18n.get(`settings.integrations.status_waiting_${provider}`);
        } else if (status.enabled && !status.signedIn) {
            text = i18n.get(`settings.integrations.status_signed_out_${provider}`);
        } else {
            text = i18n.get('settings.integrations.status_off');
        }
        if (statusEl) {
            statusEl.textContent = text;
            if (status.connected) {
                const tag = document.createElement('span');
                tag.className = 'tag tag--success';
                tag.textContent = i18n.get('settings.integrations.status_connected');
                statusEl.prepend(tag);
            }
        }
    };
    const refresh = async () => {
        if (busy) return;
        render(await ExternalRatingSync.send({ type: 'INTEGRATION_STATUS', provider }));
    };

    toggle.addEventListener('change', async () => {
        busy = true;
        toggle.disabled = true;
        try {
            const type = toggle.checked ? 'INTEGRATION_CONNECT' : 'INTEGRATION_DISCONNECT';
            const status = await ExternalRatingSync.send({ type, provider });
            if (status && status.status !== 'failed') render(status);
            else toggle.checked = !toggle.checked;
        } finally {
            busy = false;
            toggle.disabled = false;
        }
    });

    // The user signs in on another tab: pick up the change when the worker saves it
    // or when this tab gets focus back.
    chrome.storage?.onChanged.addListener((changes, area) => {
        if (area === 'local' && (changes[SyncClass.SETTINGS_KEY] || changes[SyncClass.QUEUE_KEY])) void refresh();
    });
    window.addEventListener('focus', () => {
        if (document.visibilityState === 'hidden') return;
        const pane = document.getElementById('pane-integrations');
        if (pane && !pane.classList.contains('active')) return;
        void refresh();
    });
    void refresh();
}
