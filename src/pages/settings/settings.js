import { i18n } from '../../shared/i18n/I18n.js';
import { bindWhatsNewSettings } from '../../shared/components/WhatsNewSettings.js';
import { TvLoginPanel } from './TvLoginPanel.js';
import { NewsSettingsPane } from './NewsSettingsPane.js';
import { SettingsState } from './SettingsState.js';
import { MEDIA_PLAYER_SETUP_KEY, bindMediaPlayerPane, normalizeMediaPlayerSetup } from './MediaPlayerPane.js';
import { bindUpdatesPane, saveAutoUpdate } from './UpdatesPane.js';

// Everything on this page applies at once. What chrome.storage.local keeps goes through
// SettingsState; the theme, the cursor, the mascot, the news, the updates and MediaPlayer
// have keepers of their own.

const SUBTITLE_APPEARANCE_STORAGE_KEY = 'movieExtensionSubtitleAppearanceV1';
const ACTIVE_SETTINGS_PANE_STORAGE_KEY = 'movieExtensionActiveSettingsPaneV1';
const MASCOT_STORAGE_KEY = 'movieExtension.mascot';
/** What the page showed last, for its first picture: chrome.storage answers only after that one. */
const SETTINGS_COPY_KEY = 'movieExtension.settingsCopy';

// Copies of what servers and other sites keep: cleared, they are loaded again. Not here is what
// only this browser has: bookmarks and collections on their way to the server, the places films
// stopped at, the chosen source and dub, ID mappings made by hand.
const SAFE_LOCAL_STORAGE_CACHE_PREFIXES = Object.freeze([
    'admin_movies_cache',
    'admin_ratings_cache',
    'admin_users_cache',
    'bookmarks_films_',
    'box_office_',
    'calendar_cache_',
    'calendar_rated_',
    'calendar_snapshot_',
    'catalog_page_',
    'characterNameTranslations',
    'downloads_tmdb_meta_',
    'home_chart_matches_',
    'home_charts_',
    'home_community_top_',
    'home_discovery_cache_',
    'home_kp_html_mapping_',
    'kp_movie_poster_html_',
    'kp_person_awards_',
    'local_movie_cache_',
    'movieQuizApiCache',
    'movie_card_ratings_',
    'movie_recommendations_',
    'news_feed_',
    'parserSearchCache',
    'person_details_',
    'profile_cache',
    'ratings_cache',
    'recent_ratings_',
    'slim_movie_',
    'the_numbers_box_office_',
    'the_numbers_cache_',
    'tmdb_airing_details_',
    'tmdb_collection_cache_',
    'tmdb_season_cache_'
]);
const SAFE_WEB_STORAGE_CACHE_PREFIXES = Object.freeze([
    'kp_movie_',
    'kp_seasons_cache_',
    'kp_sequels_cache_',
    'kp_trailer_',
    'movieExtension.sourceProbe',
    'movie_details_perf_',
    'movie_sources_'
]);

const isSafeStorageLocalCacheKey = key => SAFE_LOCAL_STORAGE_CACHE_PREFIXES.some(prefix => key.startsWith(prefix));
const isSafeWebStorageCacheKey = key => SAFE_WEB_STORAGE_CACHE_PREFIXES.some(prefix => key.startsWith(prefix));

function formatByteSize(bytes) {
    const kilobytes = bytes / 1024;
    const [value, unit] = kilobytes < 1024 ? [kilobytes, 'kb'] : [kilobytes / 1024, 'mb'];
    return `${value ? Utils.formatDecimal(value) : 0} ${i18n.get(`downloads.units.${unit}`)}`;
}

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

function readSettingsCopy() {
    try {
        return JSON.parse(localStorage.getItem(SETTINGS_COPY_KEY)) || {};
    } catch {
        return {};
    }
}

function writeSettingsCopy(copy) {
    try {
        localStorage.setItem(SETTINGS_COPY_KEY, JSON.stringify(copy));
    } catch { /* the next visit starts from the defaults */ }
}

// settings.html loads this module with blocking="render", so the browser paints nothing
// until it runs, and by then the document is parsed and its classic scripts have run. A
// switched-on setting opens more rows, so the language, the section and the values have to
// be final in the first frame. Keep this part and the first drawing in start() synchronous.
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

setActivePane(readActivePane(), { persist: false });

function start() {
    const copy = readSettingsCopy();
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
    document.getElementById('reportButton').addEventListener('click', () => window.navigation.openReport());

    // Settings → «Телевизор»: signs the Android TV app in to this account.
    const currentFirebaseUser = () => (typeof firebaseManager === 'undefined'
        ? null
        : firebaseManager.auth?.currentUser || firebaseManager.getCurrentUser?.() || null);
    const tvLoginPanel = new TvLoginPanel({ getUser: currentFirebaseUser });
    tvLoginPanel.bind();

    // Settings → «Новости» keeps its settings itself (NewsSettingsPane.js).
    const newsPane = new NewsSettingsPane({
        root: document.getElementById('pane-news'),
        i18n,
        lastSettings: copy.news,
        getUser: currentFirebaseUser,
        getDb: () => (typeof firebaseManager === 'undefined' ? null : firebaseManager.db || null)
    });
    const showAccount = () => {
        tvLoginPanel.applyUser(currentFirebaseUser());
        void newsPane.syncAccount();
    };
    window.addEventListener('authStateChanged', showAccount);
    const authReady = typeof firebaseManager === 'undefined' ? null : firebaseManager.waitForAuthReady?.();
    void Promise.resolve(authReady).catch(() => {}).then(showAccount);

    // Elements
    const displayModeRadios = document.getElementsByName('displayMode');
    const languageDropdown = document.getElementById('languageDropdown');
    const dropdownHeader = languageDropdown.querySelector('.dropdown-trigger');
    const dropdownItems = languageDropdown.querySelectorAll('.dropdown-option');
    const resetBtn = document.getElementById('resetBtn');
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

    // Storage & Cache Manager (pane-extras)
    const storageLocalSizeEl = document.getElementById('storageLocalSize');
    const storageLocalKeysEl = document.getElementById('storageLocalKeys');
    const storageWebSizeEl = document.getElementById('storageWebSize');
    const storageWebKeysEl = document.getElementById('storageWebKeys');
    const storageRefreshBtn = document.getElementById('storageRefreshBtn');
    const storageClearCacheBtn = document.getElementById('storageClearCacheBtn');
    const storageCacheStatusEl = document.getElementById('storageCacheStatus');

    // Mascot
    const mascotToggle = document.getElementById('mascotEnabledToggle');

    // What is told by message is what open pages do not follow in chrome.storage themselves.
    const MESSAGE_NAMES = {
        displayMode: 'displayMode',
        mediaPlayerEnabled: 'mediaPlayerEnabled',
        [MEDIA_PLAYER_SETUP_KEY]: 'mediaPlayerSetup'
    };
    const tellOpenPages = settings => {
        chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED', settings }).catch(() => { /* nobody listens */ });
    };

    /** A setting was not taken: its control shows the former value again. */
    const tellRefusal = error => {
        console.error('Failed to save settings:', error);
        Utils.showToast(i18n.get('settings.save_failed'), 'error');
    };

    const checkRadio = (radios, value) => {
        for (const radio of radios) radio.checked = radio.value === value;
    };
    const showRadio = ({ showAnimeRadio, animeRadioSource }) => {
        animeRadioToggle.checked = showAnimeRadio;
        radioSourceGroup.hidden = !showAnimeRadio;
        checkRadio(radioSourceRadios, animeRadioSource);
    };
    const showMediaPlayer = () => mediaPlayerPane.show();

    const state = new SettingsState({
        settings: {
            displayMode: {
                normalize: value => (value === 'sidepanel' ? value : 'popup'),
                show: ({ displayMode }) => checkRadio(displayModeRadios, displayMode)
            },
            showAnimeRadio: { normalize: value => value === true, show: showRadio },
            animeRadioSource: { normalize: value => (value === 'radionami' ? value : 'anison'), show: showRadio },
            showGames: { normalize: value => value === true, show: ({ showGames }) => { gamesToggle.checked = showGames; } },
            seasonalDecorEnabled: {
                normalize: value => value !== false,
                show: ({ seasonalDecorEnabled }) => { seasonalDecorToggle.checked = seasonalDecorEnabled; }
            },
            mediaPlayerEnabled: { normalize: value => value === true, show: showMediaPlayer },
            [MEDIA_PLAYER_SETUP_KEY]: { normalize: normalizeMediaPlayerSetup, show: showMediaPlayer },
            [SUBTITLE_APPEARANCE_STORAGE_KEY]: { normalize: normalizeSubtitleAppearance, show: showSubtitles }
        },
        tell(changes) {
            const told = Object.entries(changes).filter(([key]) => MESSAGE_NAMES[key]);
            if (told.length) tellOpenPages(Object.fromEntries(told.map(([key, value]) => [MESSAGE_NAMES[key], value])));
        },
        onFail: tellRefusal
    });
    const mediaPlayerPane = bindMediaPlayerPane({ state });
    const updatesPane = bindUpdatesPane({ confirmPlayback: showPlaybackUpdateDialog, lastState: copy.hub, onRefused: tellRefusal });
    let isRead = false;

    state.follow(copy.values || {});
    state.show();
    updateDropdownUI(i18n.currentLocale);
    showMascot();

    async function readSettings() {
        try {
            await state.read();
        } catch (error) {
            console.error('Failed to load settings:', error);
            Utils.showToast(i18n.get('settings.load_failed'), 'error');
            return;
        }
        isRead = true;
        openSection();
    }

    /** What a section asks for only when it is on the screen. */
    function openSection() {
        const { id } = document.querySelector('.settings-pane.active');
        if (id === 'pane-extras') void refreshStorageCacheStats();
        else if (id === 'pane-mediaplayer' && isRead) mediaPlayerPane.open();
    }

    const describeRecords = (total, cache) => (total ? i18n.get('settings.storage.records', { total, cache }) : '');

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
            if (storageLocalKeysEl) storageLocalKeysEl.textContent = describeRecords(localKeyCount, cacheKeyCount);
            if (storageWebSizeEl) storageWebSizeEl.textContent = formatByteSize(webBytes);
            if (storageWebKeysEl) storageWebKeysEl.textContent = describeRecords(webKeyCount, webCacheCount);
        } catch (error) {
            console.warn('[Settings] Failed to read storage stats:', error);
        }
    }

    async function clearSafeCaches() {
        const confirmed = await ConfirmDialog.confirm({
            title: i18n.get('settings.storage.clear_title'),
            message: i18n.get('settings.storage.clear_text'),
            confirmLabel: i18n.get('settings.storage.clear'),
            danger: false
        });
        if (!confirmed) return;

        if (storageClearCacheBtn) storageClearCacheBtn.disabled = true;
        if (storageCacheStatusEl) storageCacheStatusEl.textContent = i18n.get('settings.storage.clearing');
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
            if (storageCacheStatusEl) {
                storageCacheStatusEl.textContent = totalRemoved > 0
                    ? i18n.plural('settings.storage.cleared', totalRemoved)
                    : i18n.get('settings.storage.already_empty');
            }
        } catch (error) {
            console.error('[Settings] Failed to clear caches:', error);
            if (storageCacheStatusEl) storageCacheStatusEl.textContent = i18n.get('settings.storage.clear_failed');
        } finally {
            if (storageClearCacheBtn) storageClearCacheBtn.disabled = false;
        }
    }

    storageRefreshBtn?.addEventListener('click', () => { void refreshStorageCacheStats(); });
    storageClearCacheBtn?.addEventListener('click', () => { void clearSafeCaches(); });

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

    sidebarLinks.forEach(link => {
        link.addEventListener('click', () => {
            setActivePane(link.dataset.target);
            openSection();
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

    /** Languages chosen here that storage has not taken yet: its events tell of older ones meanwhile. */
    let languageWrites = 0;

    async function chooseLanguage(language) {
        setLanguageDropdownOpen(false, { restoreFocus: true });
        const former = i18n.currentLocale;
        if (language === former) return;
        await i18n.setLanguage(language, { persist: false });
        languageWrites += 1;
        try {
            await chrome.storage.sync.set({ language });
            tellOpenPages({ language });
        } catch (error) {
            if (i18n.currentLocale === language) await i18n.setLanguage(former, { persist: false });
            tellRefusal(error);
        } finally {
            languageWrites -= 1;
        }
    }

    /** The saved language: the copy I18n.js painted with can be stale, another window can change it. */
    async function followLanguage() {
        const shown = i18n.currentLocale;
        await i18n.init();
        if (i18n.currentLocale !== shown) await i18n.setLanguage(i18n.currentLocale, { persist: false });
    }

    i18n.onLocaleChange(language => {
        updateDropdownUI(language);
        newsPane.render();
        mediaPlayerPane.show();
        openSection();
    });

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
        item.addEventListener('click', () => { void chooseLanguage(item.dataset.value); });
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

    function showSubtitles({ [SUBTITLE_APPEARANCE_STORAGE_KEY]: appearance }) {
        const textShadows = {
            none: 'none',
            soft: '0 1px 3px rgb(0 0 0 / 0.72)',
            strong: '0 2px 6px rgb(0 0 0 / 0.92), 0 0 1px rgb(0 0 0 / 0.98)'
        };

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

    // ===== Presses =====

    for (const radio of displayModeRadios) {
        radio.addEventListener('change', () => state.change({ displayMode: radio.value }));
    }
    for (const radio of radioSourceRadios) {
        radio.addEventListener('change', () => state.change({ animeRadioSource: radio.value }));
    }
    animeRadioToggle.addEventListener('change', () => state.change({ showAnimeRadio: animeRadioToggle.checked }));
    gamesToggle.addEventListener('change', () => state.change({ showGames: gamesToggle.checked }));
    seasonalDecorToggle.addEventListener('change', () => state.change({ seasonalDecorEnabled: seasonalDecorToggle.checked }));

    const subtitleControls = {
        fontSizePercent: subtitleFontSizePercentInput,
        color: subtitleColorInput,
        position: subtitlePositionSelect,
        offsetPercent: subtitleOffsetPercentInput,
        backgroundOpacity: subtitleBackgroundOpacityInput,
        textShadow: subtitleTextShadowSelect
    };
    for (const [field, control] of Object.entries(subtitleControls)) {
        // A slider under the hand sends `input` on every step and `change` when it is let go.
        control.addEventListener('input', () => state.changeSoon({
            [SUBTITLE_APPEARANCE_STORAGE_KEY]: normalizeSubtitleAppearance({
                ...state.values[SUBTITLE_APPEARANCE_STORAGE_KEY],
                [field]: control.value
            })
        }));
        control.addEventListener('change', () => state.flush());
    }
    subtitleAppearanceResetBtn.addEventListener('click', () => {
        void state.change({ [SUBTITLE_APPEARANCE_STORAGE_KEY]: normalizeSubtitleAppearance() });
    });

    bindRatingIntegrations();

    /** Leaves the language, the connected sites and what the MediaPlayer service keeps itself. */
    async function resetSettings() {
        const isSure = await ConfirmDialog.confirm({
            title: i18n.get('confirm_dialog.reset_settings_title'),
            message: i18n.get('settings.reset_confirm'),
            confirmLabel: i18n.get('confirm_dialog.reset'),
            danger: true
        });
        if (!isSure) return;
        window.ThemeService.applyTheme(window.ThemeService.DEFAULT_THEME);
        window.CursorService.reset();
        switchMascot(true);
        saveAutoUpdate(true).catch(error => console.warn('Could not reset automatic updates:', error));
        const isKept = await state.change(state.normalize({}));
        mediaPlayerPane.follow();
        // A refusal has told of itself.
        if (await newsPane.reset() && isKept) Utils.showToast(i18n.get('settings.reset_done'), 'success');
    }

    resetBtn.addEventListener('click', () => { void resetSettings(); });

    // ThemeService is the single owner of persisted theme state and DOM classes.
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

    // CursorService owns the cursor like ThemeService owns the theme.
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

    // Popcorn, the mascot: the open tabs hear the storage event, this one hears the signal
    // (src/shared/mascot/Mascot.js). It is on unless switched off.
    function showMascot() {
        try {
            mascotToggle.checked = localStorage.getItem(MASCOT_STORAGE_KEY) !== 'off';
        } catch { /* as in the markup: on */ }
    }

    function switchMascot(isOn) {
        try {
            localStorage.setItem(MASCOT_STORAGE_KEY, isOn ? 'on' : 'off');
        } catch { /* storage off: nothing to keep */ }
        document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'enabled' } }));
        showMascot();
    }

    mascotToggle.addEventListener('change', () => switchMascot(mascotToggle.checked));
    window.addEventListener('storage', event => {
        if (event.key === MASCOT_STORAGE_KEY || event.key === null) showMascot();
    });

    function showPlaybackUpdateDialog(version) {
        return ConfirmDialog.confirm({
            title: i18n.get('settings.updates.playback_warning_title'),
            message: i18n.get('settings.updates.playback_warning').replace('{version}', version || 'latest'),
            confirmLabel: i18n.get('settings.updates.playback_confirm_button'),
            cancelLabel: i18n.get('settings.updates.playback_decline_button')
        });
    }

    // ===== The saved settings =====

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes.language && !languageWrites) void followLanguage();
        if (area !== 'local') return;
        const news = state.follow(Object.fromEntries(Object.entries(changes).map(([key, { newValue }]) => [key, newValue])));
        if (news.includes('mediaPlayerEnabled') || news.includes(MEDIA_PLAYER_SETUP_KEY)) mediaPlayerPane.follow();
        const newsSettings = changes[NewsFeedService.STORAGE_KEYS.settings];
        if (newsSettings) newsPane.applyExternal(newsSettings.newValue);
    });
    window.addEventListener('pagehide', () => {
        void state.flush();
        void newsPane.flush();
        // The download folder is not among them: it stays in the MediaPlayer service.
        writeSettingsCopy({ values: state.values, hub: updatesPane.getState(), news: newsPane.current });
    });
    void followLanguage();
    void readSettings();
    void newsPane.load();
}

start();

/**
 * External rating integration toggles (IMDb, Kinopoisk). Turning one on may open the
 * site's sign-in tab, and the toggle completes once the user is signed in there.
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
            else {
                toggle.checked = !toggle.checked;
                Utils.showToast(i18n.get('settings.integrations.failed'), 'error');
            }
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
    i18n.onLocaleChange(() => void refresh());
    void refresh();
}
