/**
 * Downloads page: every torrent the local MediaPlayer keeps for this browser,
 * in one place. Films and series can be filtered, searched, selected, paused,
 * resumed and deleted here; Watch opens the film's page, whose player
 * starts that exact copy (`?torrentDownload=`), so playback keeps the one
 * player with its timeline, tracks and saved position.
 *
 * MediaPlayer owns the records. The page polls them while it is visible and
 * backs off while the service does not answer. Rules that need no DOM live in
 * DownloadsLibraryModel.js. Every text the page writes comes from the
 * `downloads` locale group; texts MediaPlayer sends (error messages, file
 * names) are shown as they come.
 */
import { i18n } from '../../shared/i18n/I18n.js';

(function () {
    'use strict';

    const Model = window.DownloadsLibraryModel;
    const POLL_MS = 2500;
    const MAX_BACKOFF_MS = 30000;
    const SETUP_KEY = 'mediaplayer_setup_v1';
    const META_CACHE_KEY = 'downloads_tmdb_meta_v1';
    // MovieCacheService keeps each film page's card in this browser under this key.
    const LOCAL_FILM_PREFIX = 'local_movie_cache_';
    // ProgressService keeps where a title stopped under this key.
    const PROGRESS_PREFIX = 'watching_progress_';
    const META_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    const META_LIMIT = 300;
    const META_CONCURRENCY = 4;

    const STATUSES = Object.freeze(['starting', 'downloading', 'paused', 'error', 'complete']);

    const ICONS = Object.freeze({
        play: '<svg data-icon="PLAY" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>',
        pause: '<svg data-icon="PAUSE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.2 3H6.8A1.2 1.2 0 0 1 8 4.2V15.8A1.2 1.2 0 0 1 6.8 17H5.2A1.2 1.2 0 0 1 4 15.8V4.2A1.2 1.2 0 0 1 5.2 3ZM13.2 3H14.8A1.2 1.2 0 0 1 16 4.2V15.8A1.2 1.2 0 0 1 14.8 17H13.2A1.2 1.2 0 0 1 12 15.8V4.2A1.2 1.2 0 0 1 13.2 3Z"/></svg>',
        resume: '<svg data-icon="PLAY" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>',
        retry: '<svg data-icon="REFRESH" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9A7 7 0 0 1 15.6 5.6L17 7M17 3V7H13M17 11A7 7 0 0 1 4.4 14.4L3 13M3 17V13H7"/></svg>',
        delete: '<svg data-icon="TRASH" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7 4V3A1 1 0 0 1 8 2H12A1 1 0 0 1 13 3V4H16A1 1 0 0 1 17 5V6A1 1 0 0 1 16 7H4A1 1 0 0 1 3 6V5A1 1 0 0 1 4 4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 8V15A2 2 0 0 0 7 17H13A2 2 0 0 0 15 15V8M10 10V13"/></svg>',
        chevron: '<svg data-icon="CHEVRON_DOWN" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 7.5L10 12.5L15 7.5"/></svg>',
        film: '<svg data-icon="FILM" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg>',
        more: '<svg data-icon="MORE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4 8.4A1.6 1.6 0 1 0 4 11.6A1.6 1.6 0 1 0 4 8.4ZM10 8.4A1.6 1.6 0 1 0 10 11.6A1.6 1.6 0 1 0 10 8.4ZM16 8.4A1.6 1.6 0 1 0 16 11.6A1.6 1.6 0 1 0 16 8.4Z"/></svg>',
        moreOver: '<svg data-icon="MORE_VERTICAL" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2.4A1.6 1.6 0 1 0 10 5.6A1.6 1.6 0 1 0 10 2.4ZM10 8.4A1.6 1.6 0 1 0 10 11.6A1.6 1.6 0 1 0 10 8.4ZM10 14.4A1.6 1.6 0 1 0 10 17.6A1.6 1.6 0 1 0 10 14.4Z"/></svg>',
        downloads: '<svg data-icon="DOWNLOADS" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 13V15A2 2 0 0 0 5 17H15A2 2 0 0 0 17 15V13"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M9 2H11V7H13.6C14.4 7 14.8 7.9 14.2 8.5L10.7 12.2C10.3 12.6 9.7 12.6 9.3 12.2L5.8 8.5C5.2 7.9 5.6 7 6.4 7H9Z"/></svg>',
        link: '<svg data-icon="LINK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8.4 11.6L11.6 8.4M9.6 5.9L11.2 4.3A3.18 3.18 0 0 1 15.7 8.8L14.1 10.4M10.4 14.1L8.8 15.7A3.18 3.18 0 0 1 4.3 11.2L5.9 9.6"/></svg>',
        plug: '<svg data-icon="PLUG" aria-hidden="true" width="30" height="30" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 2.6V6M13 2.6V6M10 14V17.4"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4 6H16A1 1 0 0 1 17 7V8A7 7 0 0 1 3 8V7A1 1 0 0 1 4 6Z"/></svg>',
        state: Object.freeze({
            downloading: '<svg data-icon="DOWNLOADING" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6.6V13M7.2 10.2L10 13L12.8 10.2"/></svg>',
            starting: '<svg data-icon="LOADING" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 1 3 10"/></svg>',
            paused: '<svg data-icon="PAUSED" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7.6 7H8.4A0.6 0.6 0 0 1 9 7.6V12.4A0.6 0.6 0 0 1 8.4 13H7.6A0.6 0.6 0 0 1 7 12.4V7.6A0.6 0.6 0 0 1 7.6 7ZM11.6 7H12.4A0.6 0.6 0 0 1 13 7.6V12.4A0.6 0.6 0 0 1 12.4 13H11.6A0.6 0.6 0 0 1 11 12.4V7.6A0.6 0.6 0 0 1 11.6 7Z"/></svg>',
            error: '<svg data-icon="WARNING" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3.2L17.4 16H2.6Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3.2L17.4 16H2.6ZM10 7H10A1 1 0 0 1 11 8V10.6A1 1 0 0 1 10 11.6H10A1 1 0 0 1 9 10.6V8A1 1 0 0 1 10 7ZM10 12.45A1.15 1.15 0 1 0 10 14.75A1.15 1.15 0 1 0 10 12.45Z"/></svg>',
            unknown: '<svg data-icon="QUESTION" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M7.8 7.9A2.2 2.2 0 1 1 10.9 9.9C10.3 10.2 10 10.5 10 11.2"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 12.6A1.2 1.2 0 1 0 10 15A1.2 1.2 0 1 0 10 12.6Z"/></svg>',
            complete: '<svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg>'
        })
    });

    // ---------- Small helpers ----------

    function icon(markup) {
        const template = document.createElement('template');
        template.innerHTML = markup.trim();
        return template.content.firstElementChild;
    }

    function el(tag, className = '', text = null) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== null && text !== undefined) node.textContent = String(text);
        return node;
    }

    // ---------- Texts ----------

    /** The text under `downloads.<key>`, with `{name}` placeholders filled in. */
    function t(key, params = null) {
        const text = String(i18n.get(`downloads.${key}`));
        if (!params) return text;
        return text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
    }

    function locale() {
        return i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
    }

    /** The noun form for `count` from `downloads.plural.<noun>_one|_few|_many`. */
    function plural(count, noun) {
        let category = 'many';
        try {
            category = new Intl.PluralRules(i18n.currentLocale).select(Number(count));
        } catch { /* falls back to the general form */ }
        const form = category === 'one' || category === 'few' ? category : 'many';
        return t(`plural.${noun}_${form}`);
    }

    function number(value, digits = 1) {
        return Number(value).toLocaleString(locale(), { maximumFractionDigits: digits, minimumFractionDigits: 0 });
    }

    function formatBytes(value) {
        const bytes = Number(value);
        if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${t('units.b')}`;
        if (bytes < 1024) return `${Math.round(bytes)} ${t('units.b')}`;
        const units = ['kb', 'mb', 'gb', 'tb'];
        let amount = bytes;
        let unit = -1;
        do {
            amount /= 1024;
            unit += 1;
        } while (amount >= 1024 && unit < units.length - 1);
        return `${number(amount, amount >= 100 ? 0 : 1)} ${t(`units.${units[unit]}`)}`;
    }

    function formatRate(value) {
        const rate = Number(value);
        return t('units.rate', { size: formatBytes(Number.isFinite(rate) && rate > 0 ? rate : 0) });
    }

    function formatEta(value) {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds <= 0) return '';
        if (seconds < 60) return t('eta.less_than_minute');
        const minutes = Math.round(seconds / 60);
        if (minutes < 60) return t('eta.minutes', { minutes });
        const hours = Math.floor(minutes / 60);
        if (hours < 48) return t('eta.hours', { hours, minutes: minutes % 60 });
        return t('eta.days', { days: Math.round(hours / 24) });
    }

    function formatAgo(value) {
        const time = Date.parse(String(value || ''));
        if (!Number.isFinite(time)) return '';
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const startOfToday = today.getTime();
        if (time >= startOfToday) return t('ago.today');
        if (time >= startOfToday - 86400000) return t('ago.yesterday');
        const days = Math.ceil((startOfToday - time) / 86400000);
        return t('ago.days', { count: days, days: plural(days, 'day') });
    }

    function formatClock(time) {
        return new Date(time).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    }

    /** A playback position as 45:00 or 1:12:05. */
    function formatPosition(value) {
        const total = Math.max(0, Math.floor(Number(value) || 0));
        const hours = Math.floor(total / 3600);
        const minutes = Math.floor((total % 3600) / 60);
        const seconds = String(total % 60).padStart(2, '0');
        return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
    }

    function toast(message, type = 'info') {
        if (typeof Utils !== 'undefined' && typeof Utils.showToast === 'function') {
            Utils.showToast(message, type);
        }
    }

    function isSetUp(enabled, setup) {
        if (typeof Navigation !== 'undefined' && typeof Navigation.isMediaPlayerSetUp === 'function') {
            return Navigation.isMediaPlayerSetUp(enabled, setup);
        }
        return enabled === true && setup?.enabled === true && setup?.status === 'ready';
    }

    function storageGet(keys) {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.get(keys, result => resolve(chrome.runtime?.lastError ? {} : (result || {})));
            } catch {
                resolve({});
            }
        });
    }

    // ---------- Page ----------

    class DownloadsPage {
        constructor() {
            this.service = typeof MediaPlayerService !== 'undefined' ? new MediaPlayerService() : null;
            this.tmdb = typeof TMDBService !== 'undefined' ? new TMDBService() : null;
            this.idMapping = typeof IdMappingService !== 'undefined' ? new IdMappingService(null, this.tmdb) : null;
            this.downloads = [];
            this.items = [];
            this.entries = [];
            this.view = { filter: 'all', query: '', sort: 'activity' };
            this.selected = new Set();
            this.selecting = false;
            this.pending = new Set();
            // Series rows show their episodes until folded; finished series open theirs on demand.
            this.collapsed = new Set();
            this.drawers = new Set();
            this.menuCount = 0;
            // Where this browser stopped each title (`watching_progress_<Kinopoisk ID>`), read like Home does.
            this.positions = new Map();
            this.positionsPending = new Set();
            this.cards = new Map();
            this.cardSignatures = new WeakMap();
            this.meta = new Map();
            // Kinopoisk ID per linked item (null when this browser has no verified one).
            this.identities = new Map();
            this.metaPending = new Set();
            this.metaQueue = [];
            this.metaActive = 0;
            this.gate = 'checking';
            this.loaded = false;
            this.health = 'unknown';
            this.lastError = null;
            this.lastSuccessAt = 0;
            this.pollDelay = POLL_MS;
            this.nextPollAt = 0;
            this.pollTimer = null;
            this.waitingForVisible = false;
            this.refreshing = null;
            this.abortController = null;
            this.bulkBusy = false;
            this.storageInfo = null;

            this.elements = {
                filters: document.getElementById('downloadsFilters'),
                title: document.getElementById('downloadsTitle'),
                controls: document.getElementById('downloadsControls'),
                search: document.getElementById('downloadsSearch'),
                sort: document.getElementById('downloadsSort'),
                summary: document.getElementById('downloadsSummary'),
                banner: document.getElementById('downloadsBanner'),
                bannerTitle: document.getElementById('downloadsBannerTitle'),
                bannerText: document.getElementById('downloadsBannerText'),
                retry: document.getElementById('downloadsRetryBtn'),
                toolbar: document.getElementById('downloadsToolbar'),
                selectAll: document.getElementById('downloadsSelectAll'),
                loader: document.getElementById('downloadsLoader'),
                selectBtn: document.getElementById('downloadsSelectBtn'),
                pendingSection: document.getElementById('downloadsPendingSection'),
                pendingMeta: document.getElementById('downloadsPendingMeta'),
                pending: document.getElementById('downloadsPending'),
                readySection: document.getElementById('downloadsReadySection'),
                readyMeta: document.getElementById('downloadsReadyMeta'),
                ready: document.getElementById('downloadsReady'),
                empty: document.getElementById('downloadsEmpty'),
                diskBar: document.getElementById('downloadsDiskBar'),
                storage: document.getElementById('downloadsStorage'),
                storageTitle: document.getElementById('downloadsStorageTitle'),
                bulkBar: document.getElementById('downloadsBulkBar'),
                bulkCount: document.getElementById('downloadsBulkCount'),
                bulkPause: document.getElementById('downloadsBulkPause'),
                bulkResume: document.getElementById('downloadsBulkResume'),
                bulkDelete: document.getElementById('downloadsBulkDelete'),
                used: document.getElementById('downloadsUsed'),
                retention: document.getElementById('downloadsRetention'),
                settingsLink: document.getElementById('downloadsSettingsLink')
            };
        }

        async start() {
            // Paint in the last known language at once; init() confirms it from storage.
            i18n.restoreLanguage();
            this.translateStatic();
            await i18n.init();
            this.renderedLocale = i18n.currentLocale;
            this.translateStatic();
            this.bindEvents();
            try { this.sortControl = window.SortControl?.enhance(this.elements.sort); } catch { /* the native select stays */ }
            if (this.elements.settingsLink) {
                this.elements.settingsLink.href = this.settingsUrl();
            }
            await this.loadMetaCache();
            await this.applyGate();
            chrome.storage?.onChanged?.addListener((changes, area) => {
                if (area !== 'local') return;
                if (changes.mediaPlayerEnabled || changes[SETUP_KEY]) void this.applyGate();
                const moved = Object.keys(changes).filter(key => key.startsWith(PROGRESS_PREFIX));
                if (moved.length) {
                    moved.forEach(key => this.positions.set(Number(key.slice(PROGRESS_PREFIX.length)), changes[key].newValue || null));
                    this.render();
                }
            });
        }

        /** Markup texts (`data-i18n`) plus the few attributes one `data-i18n` cannot carry. */
        translateStatic() {
            i18n.translatePage();
            document.title = t('page_title');
            this.elements.search?.setAttribute('aria-label', t('controls.search_label'));
        }

        /**
         * Settings changed the language: repaint every text on the page. Cards are
         * rebuilt because their signature holds the locale.
         */
        async handleSettingsUpdate(settings) {
            if (!settings?.language || settings.language === this.renderedLocale) return;
            const refreshId = this.localeRefreshId = (this.localeRefreshId || 0) + 1;
            await i18n.init();
            if (refreshId !== this.localeRefreshId || i18n.currentLocale === this.renderedLocale) return;
            this.renderedLocale = i18n.currentLocale;
            this.translateStatic();
            if (this.elements.empty) delete this.elements.empty.dataset.kind;
            this.render();
        }

        settingsUrl() {
            return chrome.runtime.getURL('src/pages/settings/settings.html?pane=mediaplayer');
        }

        // ---------- MediaPlayer gate and polling ----------

        async applyGate() {
            const values = await storageGet(['mediaPlayerEnabled', SETUP_KEY]);
            const open = Boolean(this.service) && isSetUp(values.mediaPlayerEnabled, values[SETUP_KEY]);
            const next = open ? 'open' : 'off';
            if (next === this.gate) return;
            this.gate = next;
            if (open) {
                this.loaded = false;
                this.render();
                void this.loadStorageInfo();
                void this.poll();
            } else {
                this.stopPolling();
                this.downloads = [];
                this.selected.clear();
                this.render();
            }
        }

        stopPolling() {
            clearTimeout(this.pollTimer);
            this.pollTimer = null;
            this.abortController?.abort();
            this.abortController = null;
        }

        schedulePoll(delay = this.pollDelay) {
            clearTimeout(this.pollTimer);
            if (this.gate !== 'open') return;
            this.nextPollAt = Date.now() + delay;
            this.pollTimer = setTimeout(() => void this.poll(), delay);
        }

        async poll() {
            if (this.gate !== 'open') return;
            if (document.hidden) {
                // No requests for a tab nobody looks at; visibilitychange picks it up.
                this.waitingForVisible = true;
                return;
            }
            await this.refresh();
            this.schedulePoll();
        }

        async refresh() {
            if (!this.service || this.gate !== 'open') return false;
            if (this.refreshing) return this.refreshing;
            const controller = new AbortController();
            this.abortController = controller;
            this.refreshing = (async () => {
                try {
                    const downloads = await this.service.listDownloads({ signal: controller.signal });
                    if (controller.signal.aborted) return false;
                    const recovered = this.health === 'unavailable';
                    this.downloads = downloads;
                    this.health = 'healthy';
                    this.lastError = null;
                    this.lastSuccessAt = Date.now();
                    this.pollDelay = POLL_MS;
                    if (recovered && !this.storageInfo) void this.loadStorageInfo();
                    return true;
                } catch (error) {
                    if (controller.signal.aborted || this.service.isRequestAbortedError?.(error)) return false;
                    this.lastError = error;
                    if (this.service.isServiceUnavailableError?.(error)) {
                        this.health = 'unavailable';
                        this.pollDelay = Math.min(MAX_BACKOFF_MS, Math.max(5000, this.pollDelay * 2));
                    } else {
                        this.health = 'failed';
                        this.pollDelay = Math.min(MAX_BACKOFF_MS, Math.max(5000, this.pollDelay * 2));
                    }
                    return false;
                } finally {
                    if (this.abortController === controller) this.abortController = null;
                    this.loaded = true;
                    this.refreshing = null;
                    this.render();
                }
            })();
            return this.refreshing;
        }

        async refreshNow() {
            clearTimeout(this.pollTimer);
            await this.refresh();
            this.schedulePoll();
        }

        async loadStorageInfo() {
            if (!this.service?.getSettings) return;
            try {
                const settings = await this.service.getSettings();
                const disk = settings?.storage;
                this.storageInfo = {
                    folder: disk?.supported ? disk.downloadPath : '',
                    retentionDays: settings?.torrentRetentionDays,
                    // The downloads disk (MediaPlayer 0.1.9+): its size and free space.
                    totalBytes: Number.isFinite(disk?.totalBytes) && disk.totalBytes > 0 ? disk.totalBytes : null,
                    freeBytes: Number.isFinite(disk?.freeBytes) && disk.freeBytes >= 0 ? disk.freeBytes : null
                };
            } catch {
                this.storageInfo = null;
            }
            this.renderStorage();
        }

        // ---------- TMDB titles and posters ----------

        metaKey(item) {
            return item?.linked ? `${item.mediaType}:${item.tmdbId}` : '';
        }

        metaFor(item) {
            const value = this.meta.get(this.metaKey(item));
            return value && value.name !== undefined ? value : null;
        }

        displayTitle(item) {
            return this.metaFor(item)?.name || item.title || t('untitled');
        }

        async loadMetaCache() {
            const values = await storageGet([META_CACHE_KEY]);
            const cache = values[META_CACHE_KEY];
            if (!cache || typeof cache !== 'object') return;
            const now = Date.now();
            Object.entries(cache).forEach(([key, value]) => {
                if (value && typeof value === 'object' && now - Number(value.fetchedAt || 0) < META_TTL_MS) {
                    this.meta.set(key, value);
                }
            });
        }

        saveMetaCacheSoon() {
            clearTimeout(this.metaSaveTimer);
            this.metaSaveTimer = setTimeout(() => {
                // A card borrowed from the film's local copy is not kept, so TMDB is asked again next visit.
                const entries = [...this.meta.entries()]
                    .filter(([, value]) => value && value.name !== undefined && !value.localOnly)
                    .sort((first, second) => Number(second[1].fetchedAt || 0) - Number(first[1].fetchedAt || 0))
                    .slice(0, META_LIMIT);
                try {
                    chrome.storage.local.set({ [META_CACHE_KEY]: Object.fromEntries(entries) });
                } catch { /* Posters are only a convenience. */ }
            }, 400);
        }

        requestMeta(items) {
            items.forEach((item) => {
                const key = this.metaKey(item);
                if (!key || this.metaPending.has(key)) return;
                if (this.meta.has(key) && this.identities.has(key)) return;
                this.metaPending.add(key);
                this.metaQueue.push(item);
            });
            this.pumpMeta();
        }

        pumpMeta() {
            while (this.metaActive < META_CONCURRENCY && this.metaQueue.length) {
                const item = this.metaQueue.shift();
                const key = this.metaKey(item);
                this.metaActive += 1;
                this.loadItemMeta(item, key)
                    .catch(() => {
                        if (!this.meta.has(key)) this.meta.set(key, { failed: true });
                        if (!this.identities.has(key)) this.identities.set(key, null);
                    })
                    .finally(() => {
                        this.metaActive -= 1;
                        this.metaPending.delete(key);
                        this.render();
                        this.pumpMeta();
                    });
            }
        }

        /**
         * TMDB gives the title, year and poster; this browser's verified mapping
         * gives the Kinopoisk ID the film's page opens by. When TMDB does not
         * answer, the film's own page may have left its card here: its title,
         * year and poster stand in for this visit. Neither is retried during it.
         */
        async loadItemMeta(item, key) {
            const needsMeta = !this.meta.has(key);
            const [details, kinopoiskId] = await Promise.all([
                needsMeta ? this.fetchTmdbMeta(item) : null,
                this.identities.has(key) ? this.identities.get(key) : this.findKinopoiskId(item)
            ]);
            this.identities.set(key, kinopoiskId);
            if (!needsMeta) return;
            if (details) {
                this.meta.set(key, { ...details, fetchedAt: Date.now() });
                this.saveMetaCacheSoon();
                return;
            }
            const local = kinopoiskId ? await this.readLocalFilm(kinopoiskId) : null;
            this.meta.set(key, local ? { ...local, localOnly: true } : { failed: true });
        }

        async fetchTmdbMeta(item) {
            if (!this.tmdb?.getListingDetails) return null;
            try {
                return await this.tmdb.getListingDetails(item.tmdbId, item.mediaType);
            } catch {
                return null;
            }
        }

        async findKinopoiskId(item) {
            if (!this.idMapping?.findTrustedKinopoiskId) return null;
            try {
                const id = Number(await this.idMapping.findTrustedKinopoiskId(item.tmdbId, item.mediaType));
                return Number.isSafeInteger(id) && id > 0 ? id : null;
            } catch {
                return null;
            }
        }

        /** The title, year and poster of the film's card this browser keeps, or null. */
        async readLocalFilm(kinopoiskId) {
            const key = `${LOCAL_FILM_PREFIX}${kinopoiskId}`;
            const film = (await storageGet([key]))[key];
            const name = String(film?.name || '').trim();
            // A record can hold only parsed ratings (RatingsRefreshService), or a loading placeholder.
            if (!name || name === 'Loading...' || name === 'Unknown Movie') return null;
            const poster = [film.posterPreviewUrl, film.posterUrl, film.poster?.previewUrl, film.poster?.url]
                .find(url => typeof url === 'string' && /^https:\/\//i.test(url));
            const year = Number(film.year);
            return {
                name,
                alternativeName: String(film.alternativeName || film.enName || film.originalName || '').trim(),
                year: Number.isSafeInteger(year) && year > 0 ? year : 0,
                posterUrl: poster || ''
            };
        }

        // ---------- Where the person stopped ----------

        kinopoiskIdOf(item) {
            return this.identities.get(this.metaKey(item)) || null;
        }

        /** Reads `watching_progress_<id>` once per title; storage changes keep it fresh. */
        requestPositions(items) {
            const ids = items.map(item => this.kinopoiskIdOf(item))
                .filter(id => id && !this.positions.has(id) && !this.positionsPending.has(id));
            if (!ids.length) return;
            ids.forEach(id => this.positionsPending.add(id));
            void storageGet(ids.map(id => `${PROGRESS_PREFIX}${id}`)).then((values) => {
                ids.forEach((id) => {
                    this.positionsPending.delete(id);
                    this.positions.set(id, values[`${PROGRESS_PREFIX}${id}`] || null);
                });
                this.render();
            });
        }

        /**
         * Where a title stopped: `{ season, episode, timestamp, duration, completed, resumable }`
         * or null. Under a minute, or the last minute, is not a place to return to.
         */
        positionFor(item) {
            const record = this.positions.get(this.kinopoiskIdOf(item));
            if (!record || typeof record !== 'object') return null;
            const timestamp = Math.max(0, Math.floor(Number(record.timestamp) || 0));
            const duration = Math.max(0, Number(record.duration) || 0);
            const whole = value => (value !== null && value !== undefined && Number.isSafeInteger(Number(value)) ? Number(value) : null);
            const ended = record.completed === true || (duration > 0 && timestamp >= duration - 60);
            return { season: whole(record.season), episode: whole(record.episode), timestamp, duration, completed: ended, resumable: !ended && timestamp >= 60 };
        }

        /** The copy a series row plays: the episode the person stopped on, else the first one ready. */
        seriesWatchRecord(item, records) {
            const playable = records.filter(record => Model.canPlay(record) && Model.hasEpisode(record));
            const position = this.positionFor(item);
            const stopped = position && playable.find(record => record.seasonNumber === position.season && record.episodeNumber === position.episode);
            return stopped || playable.find(record => record.status === 'complete') || playable[0] || null;
        }

        // ---------- URLs ----------

        movieUrl(item, record = null) {
            const meta = this.metaFor(item) || {};
            const kinopoiskId = this.identities.get(this.metaKey(item));
            // A film this browser has a verified Kinopoisk ID for opens like any other
            // card; the others are looked up on the film page by title and year.
            const params = kinopoiskId
                ? new URLSearchParams({ movieId: String(kinopoiskId) })
                : new URLSearchParams({
                    resolveTmdbId: String(item.tmdbId),
                    source: 'home-tmdb-only',
                    title: meta.name || item.title || '',
                    originalTitle: meta.alternativeName || '',
                    year: meta.year ? String(meta.year) : '',
                    mediaType: item.mediaType === 'tv' ? 'tv' : 'movie'
                });
            if (record) {
                params.set('torrentDownload', record.id);
                if (Model.hasEpisode(record)) {
                    params.set('torrentSeason', String(record.seasonNumber));
                    params.set('torrentEpisode', String(record.episodeNumber));
                }
            }
            return chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?${params.toString()}`);
        }

        // ---------- Events ----------

        bindEvents() {
            this.elements.filters?.addEventListener('click', (event) => {
                const button = event.target.closest('[data-filter]');
                if (button) this.setFilter(button.dataset.filter);
            });
            this.elements.search?.addEventListener('input', () => {
                this.view.query = this.elements.search.value;
                this.render();
            });
            this.elements.sort?.addEventListener('change', () => {
                this.view.sort = Model.SORTS.includes(this.elements.sort.value) ? this.elements.sort.value : 'activity';
                this.render();
            });
            this.elements.selectBtn?.addEventListener('click', () => this.setSelecting(!this.selecting));
            this.elements.retry?.addEventListener('click', () => void this.refreshNow());
            this.elements.selectAll?.addEventListener('change', () => {
                const records = this.entries.flatMap(entry => entry.records);
                const state = Model.selectionState(records, this.selected);
                if (state === 'all') records.forEach(record => this.selected.delete(record.id));
                else records.forEach(record => this.selected.add(record.id));
                this.render();
            });
            [this.elements.pending, this.elements.ready].forEach((list) => {
                list?.addEventListener('click', (event) => {
                    const action = event.target.closest('[data-action]');
                    if (!action || !list.contains(action)) return;
                    // A menu closes once its item is chosen.
                    action.closest('[popover]')?.hidePopover?.();
                    if (action.tagName === 'A' && action.dataset.action === 'page') return;
                    if (action.disabled) return;
                    event.preventDefault();
                    void this.handleAction(action.dataset.action, action.dataset.id, action.dataset.key);
                });
                list?.addEventListener('change', (event) => {
                    const box = event.target.closest('input[type="checkbox"][data-select]');
                    if (!box) return;
                    const ids = String(box.dataset.select).split(',').filter(Boolean);
                    ids.forEach(id => (box.checked ? this.selected.add(id) : this.selected.delete(id)));
                    this.render();
                });
            });
            this.elements.empty?.addEventListener('click', (event) => {
                if (event.target.closest('[data-action="show-all"]')) {
                    this.elements.search.value = '';
                    this.view.query = '';
                    this.setFilter('all');
                }
            });
            this.elements.bulkBar?.addEventListener('click', (event) => {
                const button = event.target.closest('[data-bulk]');
                if (!button || button.disabled) return;
                void this.handleBulk(button.dataset.bulk);
            });
            document.addEventListener('keydown', (event) => {
                if (event.key !== 'Escape' || !this.selecting || window.ConfirmDialog?.isOpen?.()) return;
                // Escape in the search field, the sort menu or an open menu belongs to that control.
                if (event.target.closest?.('input:not([type="checkbox"]), select, textarea, [role="combobox"], [role="listbox"], [popover]')) return;
                if (document.querySelector('.dl-menu:popover-open')) return;
                this.setSelecting(false);
            });
            document.addEventListener('visibilitychange', () => {
                if (document.hidden || !this.waitingForVisible) return;
                this.waitingForVisible = false;
                void this.poll();
            });
            chrome.runtime?.onMessage?.addListener?.((message) => {
                if (message?.type === 'SETTINGS_UPDATED') void this.handleSettingsUpdate(message.settings);
            });
            window.addEventListener('pagehide', () => this.stopPolling());
            window.addEventListener('pageshow', (event) => {
                // Back from a film page restores this page from the cache with polling stopped.
                if (event.persisted && this.gate === 'open') void this.refreshNow();
            });
        }

        setFilter(filter) {
            this.view.filter = Model.FILTERS.includes(filter) ? filter : 'all';
            this.render();
        }

        /** «Выбрать» shows the boxes; leaving the mode drops the selection. */
        setSelecting(on) {
            this.selecting = Boolean(on);
            if (!this.selecting) this.selected.clear();
            this.render();
        }

        findRecord(id) {
            for (const item of this.items) {
                const record = item.records.find(candidate => candidate.id === id);
                if (record) return { item, record };
            }
            return null;
        }

        replaceRecord(updated) {
            if (!updated?.id) return;
            const index = this.downloads.findIndex(record => record.id === updated.id);
            if (index >= 0) this.downloads[index] = updated;
        }

        removeRecords(ids) {
            const gone = new Set(ids);
            this.downloads = this.downloads.filter(record => !gone.has(record.id));
            ids.forEach(id => this.selected.delete(id));
        }

        errorText(error) {
            if (this.service?.isServiceUnavailableError?.(error)) return t('errors.unavailable');
            return error?.message || t('errors.action_failed');
        }

        async handleAction(action, id, key) {
            if (action === 'toggle' || action === 'drawer') {
                const set = action === 'toggle' ? this.collapsed : this.drawers;
                if (set.has(key)) set.delete(key);
                else set.add(key);
                this.render();
                return;
            }
            if (action === 'play-blocked') {
                toast(t('toast.play_blocked'), 'info');
                return;
            }
            if (action === 'delete-series') {
                const item = this.items.find(candidate => candidate.key === key);
                if (item) await this.deleteRecords(item.records, { seriesTitle: this.displayTitle(item) });
                return;
            }
            const found = this.findRecord(id);
            if (!found) return;
            const { item, record } = found;
            if (action === 'play') {
                window.location.href = this.movieUrl(item, record);
                return;
            }
            if (action === 'delete') {
                await this.deleteRecords([record]);
                return;
            }
            if (action === 'pause' || action === 'resume') {
                this.pending.add(record.id);
                this.render();
                try {
                    const updated = action === 'pause'
                        ? await this.service.pauseDownload(record.id)
                        : await this.service.resumeDownload(record.id);
                    this.replaceRecord(updated);
                } catch (error) {
                    toast(this.errorText(error), 'error');
                } finally {
                    this.pending.delete(record.id);
                    this.render();
                    void this.refreshNow();
                }
            }
        }

        describeRecords(records, seriesTitle = '') {
            if (records.length === 1) {
                const found = this.findRecord(records[0].id);
                const title = found ? this.displayTitle(found.item) : records[0].title;
                const code = Model.episodeCode(records[0]);
                return code ? t('confirm.what_episode', { title, code }) : t('confirm.what_title', { title });
            }
            const count = records.length;
            if (seriesTitle) return t('confirm.what_episodes', { count, episodes: plural(count, 'episode'), title: seriesTitle });
            return t('confirm.what_downloads', { count, downloads: plural(count, 'download_acc') });
        }

        async deleteRecords(records, { seriesTitle = '' } = {}) {
            if (!records.length || this.bulkBusy) return false;
            const bytes = records.reduce((sum, record) => sum + Model.downloadedBytes(record), 0);
            const unfinished = records.some(record => record.status !== 'complete');
            const what = this.describeRecords(records, seriesTitle);
            const message = t('confirm.message', { size: formatBytes(bytes) })
                + (unfinished ? t('confirm.unfinished') : '') + t('confirm.keep');
            const confirmed = await window.ConfirmDialog?.confirm({
                title: t('confirm.title', { what }),
                message,
                confirmLabel: t('confirm.confirm'),
                danger: true
            });
            if (!confirmed) return false;

            this.bulkBusy = true;
            records.forEach(record => this.pending.add(record.id));
            this.render();
            const deleted = [];
            let failure = null;
            for (const record of records) {
                try {
                    await this.service.deleteDownload(record.id);
                    deleted.push(record);
                } catch (error) {
                    failure = failure || error;
                    if (this.service?.isServiceUnavailableError?.(error)) break;
                }
            }
            records.forEach(record => this.pending.delete(record.id));
            this.removeRecords(deleted.map(record => record.id));
            this.bulkBusy = false;
            this.render();

            const freed = deleted.reduce((sum, record) => sum + Model.downloadedBytes(record), 0);
            if (!failure) {
                toast(deleted.length > 1
                    ? t('toast.deleted_many', { count: deleted.length, size: formatBytes(freed) })
                    : t('toast.deleted_one', { size: formatBytes(freed) }), 'success');
            } else if (deleted.length) {
                toast(t('toast.deleted_partial', { done: deleted.length, total: records.length, error: this.errorText(failure) }), 'error');
            } else {
                toast(this.errorText(failure), 'error');
            }
            void this.refreshNow();
            return true;
        }

        async handleBulk(action) {
            if (action === 'clear') {
                this.setSelecting(false);
                return;
            }
            const summary = Model.selectionSummary(this.selected, this.entries);
            if (action === 'delete') {
                await this.deleteRecords(summary.records);
                return;
            }
            const targets = action === 'pause' ? summary.pausable : action === 'resume' ? summary.resumable : [];
            if (!targets.length || this.bulkBusy) return;
            this.bulkBusy = true;
            targets.forEach(record => this.pending.add(record.id));
            this.render();
            let done = 0;
            let failure = null;
            for (const record of targets) {
                try {
                    const updated = action === 'pause'
                        ? await this.service.pauseDownload(record.id)
                        : await this.service.resumeDownload(record.id);
                    this.replaceRecord(updated);
                    done += 1;
                } catch (error) {
                    failure = failure || error;
                    if (this.service?.isServiceUnavailableError?.(error)) break;
                }
            }
            targets.forEach(record => this.pending.delete(record.id));
            this.bulkBusy = false;
            this.render();
            const verb = action === 'pause' ? 'paused' : 'resumed';
            if (failure) {
                toast(t(`bulk.${verb}_partial`, { done, total: targets.length, error: this.errorText(failure) }), 'error');
            } else {
                toast(t(`bulk.${verb}`, { done }), 'success');
            }
            void this.refreshNow();
        }

        // ---------- Rendering ----------

        render() {
            const { elements } = this;
            const open = this.gate === 'open';
            this.items = open ? Model.groupDownloads(this.downloads) : [];
            this.entries = Model.visibleEntries(this.items, {
                ...this.view,
                titleOf: (item) => {
                    const meta = this.metaFor(item);
                    return [meta?.name || item.title, meta?.alternativeName].filter(Boolean);
                }
            });
            this.selected = this.selecting ? Model.pruneSelection(this.selected, this.entries) : new Set();
            if (open) {
                this.requestMeta(this.items);
                this.requestPositions(this.items);
            }

            const waiting = this.gate === 'checking' || (open && !this.loaded);
            const hasAny = this.items.length > 0;
            if (elements.loader) elements.loader.hidden = !waiting;
            if (elements.controls) elements.controls.hidden = !open || !hasAny;
            this.renderFilters();
            this.renderSummary(open && this.loaded && this.health === 'healthy', hasAny);
            this.renderBanner(open && this.loaded);
            this.renderStorage();
            this.renderSelectButton();

            let emptyKind = null;
            if (!open || !this.loaded) emptyKind = this.gate === 'off' ? 'off' : null;
            else if (!hasAny) emptyKind = this.health === 'healthy' ? 'none' : null;
            else if (!this.entries.length) emptyKind = this.view.query.trim() ? 'search' : 'filter';

            const showList = open && this.loaded && this.entries.length > 0;
            const { pending, ready } = showList ? Model.splitEntries(this.entries) : { pending: [], ready: [] };
            this.renderEmpty(emptyKind);
            this.renderToolbar(showList);
            this.renderSection('pending', pending);
            this.renderSection('ready', ready);
            this.renderBulkBar();
        }

        renderFilters() {
            const counts = Model.filterCounts(this.items);
            this.elements.filters?.querySelectorAll('[data-filter]').forEach((button) => {
                const filter = button.dataset.filter;
                const active = filter === this.view.filter;
                button.setAttribute('aria-pressed', String(active));
                // Empty sections stay out of the way, unless one is the current view.
                button.hidden = filter !== 'all' && !active && !counts[filter];
                const count = button.querySelector('[data-count]');
                if (count) count.textContent = String(counts[filter] || 0);
            });
        }

        renderSelectButton() {
            const button = this.elements.selectBtn;
            if (!button) return;
            button.textContent = this.selecting ? t('controls.select_done') : t('controls.select');
            button.setAttribute('aria-pressed', String(this.selecting));
        }

        renderSummary(visible, hasAny) {
            const node = this.elements.summary;
            if (!node) return;
            node.hidden = !visible && !hasAny;
            if (node.hidden) return;
            if (!hasAny) {
                node.textContent = t('summary.empty');
                return;
            }
            const summary = Model.summarize(this.items);
            const stale = this.health !== 'healthy';
            const parts = [
                t('summary.on_disk_line', { size: formatBytes(summary.onDiskBytes) })
            ];
            if (summary.activeCount && !stale) {
                parts.push(t('summary.active_line', { count: summary.activeCount }), formatRate(summary.downloadSpeed));
            }
            node.replaceChildren(
                el('b', '', `${summary.cards} ${plural(summary.cards, 'download')}`),
                document.createTextNode(` · ${parts.join(' · ')}`)
            );
        }

        renderBanner(visible) {
            const { banner, bannerTitle, bannerText } = this.elements;
            if (!banner) return;
            const show = visible && this.health !== 'healthy' && this.health !== 'unknown';
            banner.hidden = !show;
            if (!show) return;
            banner.classList.toggle('banner--danger', this.health !== 'unavailable');
            banner.classList.toggle('banner--warning', this.health === 'unavailable');
            const seconds = Math.max(1, Math.round(this.pollDelay / 1000));
            if (this.health === 'unavailable') {
                bannerTitle.textContent = t('banner.unavailable_title');
                bannerText.textContent = this.lastSuccessAt
                    ? t('banner.stale_text', { time: formatClock(this.lastSuccessAt), seconds })
                    : t('banner.offline_text', { seconds });
            } else {
                bannerTitle.textContent = t('banner.failed_title');
                bannerText.textContent = this.errorText(this.lastError);
            }
        }

        /**
         * The storage block: the disk the downloads live on, a bar of what they hold, how
         * long finished ones stay. MediaPlayer 0.1.9+ reports the disk's size and free space:
         * the bar is then the whole disk (downloads, other files, what downloads still need,
         * free space) and the line names the free space. An older service reports neither, so
         * the bar shows the downloads alone. With no downloads only the retention line and the
         * settings link are left.
         */
        renderStorage() {
            const { storage, storageTitle, used, retention, diskBar } = this.elements;
            const info = this.gate === 'open' ? this.storageInfo : null;
            const known = this.gate === 'open' && this.loaded && this.health !== 'failed';
            const parts = known ? Model.storageBreakdown(this.items) : null;
            const have = parts ? parts.readyBytes + parts.partialBytes : 0;
            const total = parts ? have + parts.leftBytes : 0;
            if (storage) {
                storage.hidden = this.gate !== 'open';
                storage.dataset.empty = String(!this.items.length);
            }
            if (storageTitle) {
                const letter = /^([a-z]):/i.exec(String(info?.folder || ''))?.[1];
                storageTitle.textContent = letter ? t('storage.disk', { letter: letter.toUpperCase() }) : t('storage.title');
                storageTitle.title = info?.folder || '';
            }
            const disk = info?.totalBytes && info?.freeBytes !== null ? info : null;
            if (used) {
                used.textContent = disk && this.items.length ? t('storage.free_line', { size: formatBytes(disk.freeBytes) })
                    : parts && this.items.length ? t('storage.used_line', { size: formatBytes(have) }) : '';
            }
            if (diskBar) {
                diskBar.hidden = !total;
                if (total) {
                    const extra = disk ? {
                        otherBytes: Math.max(0, disk.totalBytes - disk.freeBytes - have),
                        freeBytes: Math.max(0, disk.freeBytes - parts.leftBytes)
                    } : { otherBytes: 0, freeBytes: 0 };
                    diskBar.querySelectorAll('[data-part]').forEach((part) => {
                        const bytes = { ...parts, ...extra }[`${part.dataset.part}Bytes`] || 0;
                        part.style.flexGrow = String(bytes);
                        part.hidden = bytes <= 0;
                    });
                    const label = t('storage.bar_label', { have: formatBytes(have), left: formatBytes(parts.leftBytes) });
                    diskBar.setAttribute('aria-label', label);
                    diskBar.title = label;
                }
            }
            if (retention) {
                const days = Number(info?.retentionDays);
                retention.hidden = !info || !Number.isFinite(days);
                const kept = days === 0
                    ? t('storage.retention_forever')
                    : t('storage.retention_days', { count: days, days: plural(days, 'day') });
                // With the disk in the bar, the line also says how much the downloads take.
                retention.textContent = disk && this.items.length
                    ? `${t('storage.downloads_size', { size: formatBytes(have) })} · ${kept}` : kept;
            }
        }

        /** Whole days a finished download stays, or null when unknown or kept forever. */
        keptDaysLeft(records) {
            const days = Number(this.storageInfo?.retentionDays);
            if (!Number.isFinite(days) || days <= 0) return null;
            const last = records.map(record => Date.parse(record.lastAccessedAt || '')).filter(Number.isFinite);
            if (!last.length) return null;
            const until = Math.max(...last) + days * 86_400_000;
            return Math.ceil((until - Date.now()) / 86_400_000);
        }

        renderEmpty(kind) {
            const node = this.elements.empty;
            if (!node) return;
            if (!kind) {
                node.hidden = true;
                node.replaceChildren();
                delete node.dataset.kind;
                return;
            }
            if (node.dataset.kind === kind && !node.hidden) return;
            const showAll = (label) => {
                const button = el('button', 'btn empty-state-btn', label);
                button.type = 'button';
                button.dataset.action = 'show-all';
                return button;
            };
            const content = {
                off: {
                    icon: ICONS.plug,
                    title: t('empty.off_title'),
                    text: t('empty.off_text'),
                    action: () => {
                        const link = el('a', 'btn empty-state-btn', t('empty.off_action'));
                        link.href = this.settingsUrl();
                        return link;
                    }
                },
                none: {
                    icon: ICONS.downloads,
                    title: t('empty.none_title'),
                    text: t('empty.none_text'),
                    steps: [t('empty.none_step_film'), t('empty.none_step_player')],
                    action: () => {
                        const link = el('a', 'btn empty-state-btn', t('empty.none_action'));
                        link.href = chrome.runtime.getURL('src/pages/catalog/catalog.html');
                        return link;
                    }
                },
                filter: { icon: ICONS.film, title: t('empty.filter_title'), text: t('empty.filter_text'), action: () => showAll(t('empty.filter_action')) },
                search: { icon: ICONS.film, title: t('empty.search_title'), text: t('empty.search_text'), action: () => showAll(t('empty.search_action')) }
            }[kind];
            const state = el('div', `empty-state${kind === 'filter' || kind === 'search' ? ' empty-state--sm' : ''}`);
            const badge = el('div', 'empty-state-icon');
            badge.append(icon(content.icon));
            state.append(badge, el('h3', 'empty-state-title', content.title), el('p', 'empty-state-text', content.text));
            if (content.steps) {
                const list = el('ol', 'downloads-empty__steps');
                content.steps.forEach(step => list.append(el('li', '', step)));
                state.append(list);
            }
            if (content.action) state.append(content.action());
            node.replaceChildren(state);
            node.dataset.kind = kind;
            node.hidden = false;
        }

        renderToolbar(visible) {
            const { toolbar, selectAll } = this.elements;
            if (!toolbar || !selectAll) return;
            toolbar.hidden = !visible || !this.selecting;
            if (toolbar.hidden) return;
            const records = this.entries.flatMap(entry => entry.records);
            const state = Model.selectionState(records, this.selected);
            selectAll.checked = state === 'all';
            selectAll.indeterminate = state === 'some';
            selectAll.disabled = this.bulkBusy;
        }

        renderBulkBar() {
            const { bulkBar, bulkCount, bulkPause, bulkResume, bulkDelete } = this.elements;
            if (!bulkBar) return;
            const summary = Model.selectionSummary(this.selected, this.entries);
            bulkBar.hidden = summary.count === 0;
            if (!summary.count) return;
            const offline = this.health !== 'healthy';
            bulkCount.textContent = t('bulk.selected', { count: summary.count, size: formatBytes(summary.bytes) });
            bulkPause.textContent = t('bulk.pause');
            bulkResume.textContent = t('bulk.resume');
            bulkDelete.textContent = t('bulk.delete');
            bulkPause.setAttribute('aria-label', t('bulk.pause_count', { count: summary.pausable.length }));
            bulkResume.setAttribute('aria-label', t('bulk.resume_count', { count: summary.resumable.length }));
            bulkDelete.setAttribute('aria-label', t('bulk.delete_count', { count: summary.count }));
            bulkPause.disabled = offline || this.bulkBusy || !summary.pausable.length;
            bulkResume.disabled = offline || this.bulkBusy || !summary.resumable.length;
            bulkDelete.disabled = offline || this.bulkBusy;
            bulkPause.title = offline ? t('actions.offline') : (summary.pausable.length ? '' : t('bulk.no_pausable'));
            bulkResume.title = offline ? t('actions.offline') : (summary.resumable.length ? '' : t('bulk.no_resumable'));
        }

        /**
         * One section's list, rebuilt per entry only when what it shows changes, so
         * polling neither moves focus nor closes an open menu; the live numbers are
         * written into the kept elements.
         */
        renderSection(name, entries) {
            const list = this.elements[name];
            const section = this.elements[`${name}Section`];
            const meta = this.elements[`${name}Meta`];
            if (!list) return;
            if (section) section.hidden = !entries.length;
            if (meta) meta.textContent = String(entries.length);
            const focusKey = list.contains(document.activeElement) ? document.activeElement?.dataset?.focusKey : null;
            const keep = new Set();
            entries.forEach((entry, index) => {
                const key = `${name}:${entry.item.key}`;
                keep.add(key);
                let node = this.cards.get(key);
                const signature = this.cardSignature(entry, name);
                if (!node || this.cardSignatures.get(node) !== signature) {
                    const next = name === 'ready' ? this.buildTile(entry) : this.buildRow(entry);
                    this.cardSignatures.set(next, signature);
                    if (node) node.replaceWith(next);
                    node = next;
                    this.cards.set(key, node);
                }
                this.fillEntry(node, entry);
                if (list.children[index] !== node) list.insertBefore(node, list.children[index] || null);
            });
            this.cards.forEach((node, key) => {
                if (!key.startsWith(`${name}:`) || keep.has(key)) return;
                node.remove();
                this.cards.delete(key);
            });
            while (list.children.length > entries.length) list.lastElementChild.remove();
            if (focusKey && document.activeElement?.dataset?.focusKey !== focusKey) {
                const target = [...list.querySelectorAll('[data-focus-key]')].find(node => node.dataset.focusKey === focusKey);
                target?.focus({ preventScroll: true });
            }
        }

        /** Everything an entry shows except the numbers that change on each poll. */
        cardSignature(entry, section) {
            const { item, records } = entry;
            const meta = this.metaFor(item);
            return JSON.stringify([
                i18n.currentLocale,
                section,
                item.kind,
                this.displayTitle(item),
                meta?.year || 0,
                meta?.posterUrl || '',
                this.identities.get(this.metaKey(item)) || 0,
                this.positionFor(item),
                item.linked,
                this.collapsed.has(item.key),
                this.drawers.has(item.key),
                this.selecting,
                this.health,
                this.bulkBusy,
                item.records.length,
                item.records.map(record => record.status),
                records.map(record => [
                    record.id, record.status, record.quality, record.provider, record.completedAt,
                    this.selected.has(record.id), this.pending.has(record.id),
                    record.seasonNumber, record.episodeNumber
                ])
            ]);
        }

        // ---------- Building blocks ----------

        buildCheckbox(ids, label, state) {
            const wrap = el('label', 'dl-select');
            const box = el('input');
            box.type = 'checkbox';
            box.dataset.select = ids.join(',');
            box.dataset.focusKey = `select:${ids.join(',')}`;
            box.checked = state === 'all';
            box.indeterminate = state === 'some';
            box.disabled = this.bulkBusy;
            box.setAttribute('aria-label', label);
            wrap.append(box);
            return wrap;
        }

        buildPoster(item) {
            const poster = el('div', 'dl-poster');
            const fallback = el('span', 'dl-poster__fallback');
            fallback.append(icon(ICONS.film));
            poster.append(fallback);
            const url = this.metaFor(item)?.posterUrl;
            if (url) {
                const image = el('img');
                image.alt = '';
                image.loading = 'lazy';
                image.decoding = 'async';
                image.addEventListener('error', () => image.remove(), { once: true });
                image.src = url;
                poster.append(image);
            }
            return poster;
        }

        /** `stretched` draws the title's link over the whole tile (.card-link). */
        buildTitle(item, sub, { stretched = false } = {}) {
            const head = el('div', 'dl-title');
            const title = el('h3', 'dl-title__name');
            const text = this.displayTitle(item);
            if (item.linked) {
                const link = el('a', stretched ? 'card-link' : '', text);
                link.href = this.movieUrl(item);
                link.dataset.action = 'page';
                link.dataset.focusKey = `title:${item.key}`;
                title.append(link);
            } else {
                title.textContent = text;
            }
            head.append(title);
            if (sub) {
                const line = el('span', 'dl-title__sub', sub);
                line.title = sub;
                head.append(line);
            }
            return head;
        }

        /** «Год · качество · трекер» under a title; a series names its episodes instead. */
        subline(item, records) {
            const year = this.metaFor(item)?.year;
            if (item.kind === 'series') {
                const all = item.records;
                const ready = all.filter(record => record.status === 'complete').length;
                const active = this.health === 'healthy' ? all.filter(Model.isActive).length : 0;
                return [year || '', t('card.kind_series'),
                    t('card.episodes', { count: all.length, episodes: plural(all.length, 'episode') }),
                    t('card.ready', { ready, total: all.length }),
                    active ? t('card.downloading', { count: active }) : ''].filter(Boolean).join(' · ');
            }
            const record = records[0];
            const kind = item.linked ? t('card.kind_movie') : t('card.unlinked');
            return [year || '', kind, record.quality || t('card.quality_unknown'), record.provider].filter(Boolean).join(' · ');
        }

        unlinkedNote() {
            const note = el('span', 'dl-note');
            note.append(icon(ICONS.link), document.createTextNode(t('card.unlinked_note')));
            return note;
        }

        /** The «⋯» menu: the title's page and deletion, in a popover beside its button. */
        buildMenu(item, { record = null, label, dark = false } = {}) {
            const index = ++this.menuCount;
            const id = `dl-menu-${index}`;
            const anchor = `--dl-menu-${index}`;
            const offline = this.health !== 'healthy';
            const busy = this.bulkBusy || (record && this.pending.has(record.id));
            const button = el('button', `icon-btn icon-btn--sm dl-more${dark ? ' on-media dl-more--over' : ''}`);
            button.type = 'button';
            button.setAttribute('popovertarget', id);
            button.setAttribute('aria-label', t('menu.more', { title: label }));
            button.title = t('menu.more_short');
            button.dataset.focusKey = `menu:${item.key}:${record?.id || ''}`;
            button.style.setProperty('anchor-name', anchor);
            button.append(icon(dark ? ICONS.moreOver : ICONS.more));

            const menu = el('div', 'popover-surface dl-menu');
            menu.id = id;
            menu.setAttribute('popover', '');
            menu.setAttribute('role', 'menu');
            menu.style.setProperty('position-anchor', anchor);
            if (item.linked) {
                const link = el('a', 'menu-item');
                link.setAttribute('role', 'menuitem');
                link.href = this.movieUrl(item);
                link.dataset.action = 'page';
                link.append(icon(ICONS.film), document.createTextNode(t(item.kind === 'series' ? 'card.series_page' : 'card.movie_page')));
                menu.append(link, el('hr', 'dl-menu__rule'));
            }
            const remove = el('button', 'menu-item delete-item');
            remove.type = 'button';
            remove.setAttribute('role', 'menuitem');
            const records = record ? [record] : item.records;
            const bytes = records.reduce((sum, value) => sum + Model.downloadedBytes(value), 0);
            if (record) {
                remove.dataset.action = 'delete';
                remove.dataset.id = record.id;
            } else {
                remove.dataset.action = 'delete-series';
                remove.dataset.key = item.key;
            }
            remove.disabled = offline || Boolean(busy);
            if (remove.disabled) remove.title = offline ? t('actions.offline') : t('actions.busy');
            remove.append(icon(ICONS.delete), document.createTextNode(t(record ? 'menu.delete' : 'menu.delete_all', { size: formatBytes(bytes) })));
            menu.append(remove);
            return [button, menu];
        }

        iconButton(action, id, label, markup, { disabled = false, reason = '', key = '' } = {}) {
            const button = el('button', 'icon-btn icon-btn--sm');
            button.type = 'button';
            button.dataset.action = action;
            if (id) button.dataset.id = id;
            if (key) button.dataset.key = key;
            button.dataset.focusKey = `${action}:${id || key}`;
            const text = disabled && reason ? t('card.disabled_reason', { label, reason }) : label;
            button.title = text;
            button.setAttribute('aria-label', text);
            button.disabled = disabled;
            button.append(icon(markup));
            return button;
        }

        textButton(action, id, label, markup, { primary = false, media = false, disabled = false, reason = '', aria = '' } = {}) {
            const button = el('button', `btn btn-sm${primary ? ' btn-primary' : ''}${media ? ' on-media' : ''}`);
            button.type = 'button';
            button.dataset.action = action;
            button.dataset.id = id;
            button.dataset.focusKey = `${action}:${id}`;
            button.disabled = disabled;
            if (disabled && reason) button.title = reason;
            if (aria) button.setAttribute('aria-label', aria);
            button.append(icon(markup), document.createTextNode(label));
            return button;
        }

        /** «Смотреть», or the same button saying why it cannot open a player from here. */
        watchButton(item, record, { compact, title, label = '', media = false }) {
            const offline = this.health !== 'healthy';
            const episodeKnown = item.mediaType !== 'tv' || Model.hasEpisode(record);
            if (!item.linked || !episodeKnown) {
                const reason = !item.linked ? t('actions.not_linked') : t('actions.episode_unknown');
                const play = compact
                    ? this.iconButton('play-blocked', record.id, t('actions.watch_blocked', { title, reason }), ICONS.play)
                    : this.textButton('play-blocked', record.id, t('actions.watch'), ICONS.play, { media });
                play.setAttribute('aria-disabled', 'true');
                play.title = reason;
                return play;
            }
            return compact
                ? this.iconButton('play', record.id, t('actions.watch_title', { title }), ICONS.play, { disabled: offline, reason: t('actions.offline') })
                : this.textButton('play', record.id, label || t('actions.watch'), ICONS.play, { primary: true, media, disabled: offline, reason: t('actions.offline'), aria: t('actions.watch_title', { title }) });
        }

        /** «Смотреть с 45:00» when the film was left part way through. */
        movieWatchLabel(item) {
            const position = item.kind === 'movie' ? this.positionFor(item) : null;
            return position?.resumable ? t('actions.watch_from', { time: formatPosition(position.timestamp) }) : '';
        }

        /** Watch, pause or resume, as a row's buttons (or the icons of an episode line). */
        recordActions(item, record, { compact, title }) {
            const actions = [];
            const busy = this.pending.has(record.id) || this.bulkBusy;
            const state = { disabled: busy, reason: busy ? t('actions.busy') : '' };
            if (Model.canPlay(record)) actions.push(this.watchButton(item, record, { compact, title, label: compact ? '' : this.movieWatchLabel(item) }));
            // With the service down nothing can be paused, resumed or deleted.
            if (this.health !== 'healthy') return actions;
            if (Model.canPause(record)) {
                actions.push(compact
                    ? this.iconButton('pause', record.id, t('actions.pause_title', { title }), ICONS.pause, state)
                    : this.textButton('pause', record.id, t('actions.pause'), ICONS.pause, { ...state, aria: t('actions.pause_title', { title }) }));
            } else if (Model.canResume(record)) {
                const label = record.status === 'error' ? t('actions.retry') : t('actions.resume');
                const markup = record.status === 'error' ? ICONS.retry : ICONS.resume;
                actions.push(compact
                    ? this.iconButton('resume', record.id, t('actions.action_title', { label, title }), markup, state)
                    : this.textButton('resume', record.id, label, markup, { primary: true, ...state, aria: t('actions.action_title', { label, title }) }));
            }
            if (compact) {
                actions.push(this.iconButton('delete', record.id, t('actions.delete_title', { title }), ICONS.delete, state));
            }
            return actions;
        }

        /** The episodes of a series: code, file, its own progress, its buttons. */
        buildEpisodes(item, records, title) {
            const episodes = el('div', 'dl-episodes');
            episodes.id = `episodes-${item.key.replace(/[^a-z0-9-]/gi, '-')}`;
            records.forEach((record) => {
                const code = Model.episodeCode(record);
                const row = el('div', 'dl-episode');
                row.dataset.id = record.id;
                const label = code ? `${title}, ${code}` : title;
                if (this.selecting) {
                    row.append(this.buildCheckbox([record.id], t('card.select', { title: label }), this.selected.has(record.id) ? 'all' : 'none'));
                }
                row.append(el('span', 'dl-episode__code', code || t('card.file')));
                const body = el('div', 'dl-episode__body');
                const name = [record.selectedFile?.name && !code ? record.selectedFile.name : '', record.quality, record.provider]
                    .filter(Boolean).join(' · ');
                body.append(el('div', 'dl-episode__name', name || t('card.quality_unknown')), this.buildLive(record, 'compact'));
                const actions = el('div', 'dl-actions');
                actions.append(...this.recordActions(item, record, { compact: true, title: label }));
                row.append(body, actions);
                episodes.append(row);
            });
            return episodes;
        }

        /** «Качаются и ждут»: a wide row with the progress and the speed. */
        buildRow(entry) {
            const { item, records } = entry;
            const title = this.displayTitle(item);
            const series = item.kind === 'series';
            const selection = Model.selectionState(records, this.selected);
            const row = el('article', `dl-item dl-row${series ? ' dl-row--series' : ''}`);
            row.setAttribute('role', 'listitem');
            row.dataset.key = item.key;
            row.dataset.selected = String(selection !== 'none');
            if (this.selecting) {
                row.append(series
                    ? this.buildCheckbox(records.map(record => record.id), t('card.select_series', { title }), selection)
                    : this.buildCheckbox([records[0].id], t('card.select', { title }), selection));
            }
            row.append(this.buildPoster(item));

            const body = el('div', 'dl-row__body');
            body.append(this.buildTitle(item, this.subline(item, records)));
            body.append(series ? this.buildSeriesLive(item) : this.buildLive(records[0], 'row'));
            if (!item.linked) body.append(this.unlinkedNote());
            row.append(body);

            const actions = el('div', 'dl-actions');
            const menu = this.health === 'healthy'
                ? this.buildMenu(item, { record: series ? null : records[0], label: title })
                : [];
            if (series) {
                const collapsed = this.collapsed.has(item.key);
                const toggle = el('button', 'btn btn-sm dl-toggle');
                toggle.type = 'button';
                toggle.dataset.action = 'toggle';
                toggle.dataset.key = item.key;
                toggle.dataset.focusKey = `toggle:${item.key}`;
                toggle.setAttribute('aria-expanded', String(!collapsed));
                const text = collapsed ? t('card.show_episodes', { count: records.length }) : t('card.hide_episodes');
                toggle.title = text;
                toggle.append(icon(ICONS.chevron), el('span', 'dl-toggle__text', text));
                const target = this.seriesWatchRecord(item, records);
                if (target) {
                    const code = `S${target.seasonNumber}E${target.episodeNumber}`;
                    actions.append(this.watchButton(item, target, { compact: false, title: `${title}, ${code}`, label: t('actions.watch_episode', { code }) }));
                }
                actions.append(toggle, ...menu);
                row.append(actions);
                const episodes = this.buildEpisodes(item, records, title);
                episodes.hidden = collapsed;
                toggle.setAttribute('aria-controls', episodes.id);
                row.append(episodes);
            } else {
                actions.append(...this.recordActions(item, records[0], { compact: false, title }), ...menu);
                if (actions.childElementCount) row.append(actions);
            }
            return row;
        }

        /** «Готовы к просмотру»: the poster first, as in the catalogue. */
        buildTile(entry) {
            const { item, records } = entry;
            const title = this.displayTitle(item);
            const series = item.kind === 'series';
            const selection = Model.selectionState(records, this.selected);
            const cell = el('div', 'dl-cell');
            cell.setAttribute('role', 'listitem');
            const tile = el('article', `dl-item dl-tile${series ? ' dl-tile--series' : ''}`);
            tile.dataset.key = item.key;
            tile.dataset.selected = String(selection !== 'none');

            const cover = el('div', 'card-media dl-tile__cover');
            cover.append(this.buildPoster(item));
            if (this.selecting) {
                cover.append(series
                    ? this.buildCheckbox(records.map(record => record.id), t('card.select_series', { title }), selection)
                    : this.buildCheckbox([records[0].id], t('card.select', { title }), selection));
            } else {
                const badge = series
                    ? t('card.episodes', { count: records.length, episodes: plural(records.length, 'episode') })
                    : (records[0].quality || '');
                if (badge) cover.append(el('span', 'dl-tile__badge', badge));
                const [more, menu] = this.buildMenu(item, { record: series ? null : records[0], label: title, dark: true });
                cover.append(more, menu);
            }
            const action = el('div', 'dl-tile__action');
            if (series) {
                const open = this.drawers.has(item.key);
                const toggle = el('button', 'btn btn-sm btn-primary on-media dl-drawer-toggle');
                toggle.type = 'button';
                toggle.dataset.action = 'drawer';
                toggle.dataset.key = item.key;
                toggle.dataset.focusKey = `drawer:${item.key}`;
                toggle.setAttribute('aria-expanded', String(open));
                toggle.append(icon(ICONS.chevron), document.createTextNode(open
                    ? t('card.hide_episodes')
                    : t('card.show_episodes', { count: records.length })));
                action.append(toggle);
            } else {
                action.append(this.watchButton(item, records[0], { compact: false, media: true, title, label: this.positionFor(item)?.resumable ? t('actions.continue_watching') : '' }));
                const position = this.positionFor(item);
                if (position?.resumable && position.duration > 0) {
                    const seen = el('span', 'dl-tile__seen');
                    const fill = el('i');
                    fill.style.width = `${Math.min(100, (position.timestamp / position.duration) * 100).toFixed(1)}%`;
                    seen.append(fill);
                    cover.querySelector('.dl-poster')?.append(seen);
                }
            }
            cover.append(action);
            tile.append(cover);

            const sizeBytes = records.reduce((sum, record) => sum + Model.totalBytes(record), 0);
            const year = this.metaFor(item)?.year;
            const sub = series
                ? [year || '', formatBytes(sizeBytes)].filter(Boolean).join(' · ')
                : [year || '', item.linked ? '' : t('card.unlinked'), records[0].quality, formatBytes(sizeBytes)].filter(Boolean).join(' · ');
            tile.append(this.buildTitle(item, sub, { stretched: !this.selecting }));
            const latest = records.map(record => record.completedAt).filter(Boolean).sort().pop();
            const ago = formatAgo(latest);
            // «хранится ещё N дней»: retention counts from the last completion or playback
            // (lastAccessedAt, MediaPlayer 0.1.9+); without it the tile says when it was downloaded.
            const keptLeft = this.keptDaysLeft(records);
            const position = series ? null : this.positionFor(item);
            const seenText = position?.completed ? t('live.watched')
                : position?.resumable ? t('live.stopped_at', { time: formatPosition(position.timestamp) }) : '';
            const keptText = keptLeft === null ? '' : keptLeft <= 0 ? t('live.kept_today')
                : t('live.kept_left', { count: keptLeft, days: plural(keptLeft, 'day') });
            const line = el('span', 'dl-tile__line', [seenText, keptText || (ago ? t('live.downloaded_ago', { ago }) : '')]
                .filter(Boolean).join(' · '));
            if (line.textContent) tile.append(line);
            if (!item.linked) tile.append(el('span', 'dl-note', t('card.unlinked_note')));
            cell.append(tile);

            if (series && this.drawers.has(item.key)) {
                const drawer = el('div', 'card dl-drawer');
                drawer.append(el('h3', 'dl-drawer__title', title), this.buildEpisodes(item, records, title));
                cell.append(drawer);
                action.querySelector('[data-action="drawer"]')?.setAttribute('aria-controls', drawer.lastElementChild.id);
            }
            return cell;
        }

        buildLive(record, kind) {
            const live = el('div', `dl-live dl-live--${kind}`);
            live.dataset.id = record.id;
            return live;
        }

        buildSeriesLive(item) {
            const live = el('div', 'dl-live dl-live--row');
            live.dataset.series = item.key;
            return live;
        }

        fillEntry(node, entry) {
            entry.item.records.forEach(record => this.fillLive(node, record));
            const series = node.querySelector(`.dl-live[data-series]`);
            if (series) this.fillSeriesLive(series, entry.item);
        }

        progressBar(live, value, label) {
            const bar = el('div', 'dl-progress');
            bar.setAttribute('role', 'progressbar');
            bar.setAttribute('aria-valuemin', '0');
            bar.setAttribute('aria-valuemax', '100');
            bar.setAttribute('aria-valuenow', String(Math.round(value)));
            bar.setAttribute('aria-label', label);
            const fill = el('span');
            const width = `${Math.max(0, Math.min(100, value)).toFixed(2)}%`;
            // Keep the old width for one frame so the bar slides instead of jumping.
            const previous = live.querySelector('.dl-progress span')?.style.width;
            fill.style.width = previous || width;
            if (previous && previous !== width) requestAnimationFrame(() => { fill.style.width = width; });
            bar.append(fill);
            return bar;
        }

        /** The tag beside the title; with the service down nobody knows the state. */
        stateTag(status) {
            const stale = this.health !== 'healthy';
            const known = !stale && STATUSES.includes(status);
            const tone = !known ? '' : status === 'paused' ? ' tag--warning' : status === 'error' ? ' tag--danger' : '';
            const tag = el('span', `tag dl-state${tone}`);
            tag.append(icon(known ? ICONS.state[status] : ICONS.state.unknown), document.createTextNode(t(known ? `status.${status}` : 'status.unknown')));
            return tag;
        }

        /** The per-poll part of a record: state, sizes, speed, progress. Holds nothing focusable. */
        fillLive(node, record) {
            const live = [...node.querySelectorAll('.dl-live[data-id]')].find(candidate => candidate.dataset.id === record.id);
            if (!live) return;
            const stale = this.health !== 'healthy';
            const value = Model.percent(record);
            const percent = Math.round(value);
            const total = Model.totalBytes(record);
            const have = Model.downloadedBytes(record);
            const status = String(record.status || 'error');
            live.dataset.state = status;
            live.dataset.stale = String(stale);

            // An episode line has no tag: what its numbers and buttons do not say stands in words.
            const compact = live.classList.contains('dl-live--compact');
            const line = el('div', 'dl-status');
            const details = [];
            if (compact && !stale && !['complete', 'downloading'].includes(status)) {
                details.push(t(STATUSES.includes(status) ? `status.${status}` : 'status.unknown'));
            }
            if (status === 'complete') {
                details.push(formatBytes(total));
            } else {
                details.push(total ? t('live.percent_of', { percent, total: formatBytes(total) }) : formatBytes(have));
                if (!stale && Model.isActive(record)) {
                    details.push(formatRate(record.downloadSpeedBytesPerSecond));
                    const eta = formatEta(record.timeRemainingSeconds);
                    if (eta) details.push(t('live.remaining', { eta }));
                    const peers = Math.max(0, Number(record.peers) || 0);
                    details.push(t('live.peers', { count: peers, peers: plural(peers, 'peer') }));
                }
            }
            if (stale) details.push(t('live.stale'));
            details.forEach(text => line.append(el('span', 'dl-status__part', text)));
            if (Model.isActive(record) && !stale && record.playable) {
                line.append(el('span', 'tag dl-tag', t('live.playable')));
            }
            if (status === 'error' && !stale) {
                line.append(el('span', 'dl-status__error', record.errorMessage || t('live.error_default')));
            }
            const parts = compact ? [] : [this.stateTag(status)];
            if (status !== 'complete') parts.push(this.progressBar(live, value, t('live.progress_label', { percent })));
            parts.push(line);
            live.replaceChildren(...parts);
        }

        /** A series row's own line: how much of it is here, and how fast the rest comes. */
        fillSeriesLive(live, item) {
            const stale = this.health !== 'healthy';
            const records = item.records;
            const total = records.reduce((sum, record) => sum + Model.totalBytes(record), 0);
            const have = records.reduce((sum, record) => sum + Model.downloadedBytes(record), 0);
            const value = total ? (have / total) * 100 : 0;
            const active = records.filter(Model.isActive);
            const status = active.length ? 'downloading'
                : records.some(record => record.status === 'error') ? 'error'
                    : records.some(record => record.status === 'paused') ? 'paused' : 'complete';
            live.dataset.state = status;
            live.dataset.stale = String(stale);
            const line = el('div', 'dl-status');
            const details = [t('live.progress', { have: formatBytes(have), total: formatBytes(total) })];
            if (active.length && !stale) {
                const speed = active.reduce((sum, record) => sum + Math.max(0, Number(record.downloadSpeedBytesPerSecond) || 0), 0);
                const left = active.reduce((sum, record) => sum + Math.max(0, Model.totalBytes(record) - Model.downloadedBytes(record)), 0);
                details.push(formatRate(speed));
                const eta = speed ? formatEta(left / speed) : '';
                if (eta) details.push(t('live.remaining', { eta }));
            }
            if (stale) details.push(t('live.stale'));
            details.forEach(text => line.append(el('span', 'dl-status__part', text)));
            live.replaceChildren(this.stateTag(status), this.progressBar(live, value, t('live.progress_label', { percent: Math.round(value) })), line);
        }
    }

    function boot() {
        if (!Model) {
            console.error('[Downloads] DownloadsLibraryModel is not loaded');
            return;
        }
        const page = new DownloadsPage();
        window.downloadsPage = page;
        void page.start();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();
