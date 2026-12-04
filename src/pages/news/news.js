import { i18n } from '../../shared/i18n/I18n.js';
import { NewsSettingsPane } from '../settings/NewsSettingsPane.js';

/**
 * «Новости»: film, TV and anime news, newest first, by days, loaded as the end nears. A left
 * column holds the sections, «Только моё» and the sources; the feed column has search, «Вид»
 * (text size, spacing, pictures, teaser) and the story types. Items expand in place (picture or
 * trailer, full RSS text, every outlet, translation).
 * NewsFeedService owns reading, caching and filtering; this file only draws and keeps the
 * page's own state: the quick filters and the search (they never change the saved settings),
 * the read marks and the time of the last visit, both in chrome.storage.local. «Вид», the
 * source switches and the item menu change the saved settings at once; the rest of them open
 * in a side panel here (NewsSettingsPane in autosave mode, the same pane as Settings →
 * «Новости»). Settings saved anywhere reach an open tab through chrome.storage.onChanged.
 */

const LAST_VISIT_KEY = 'news_last_visit_v1';
const READ_KEY = 'news_read_v1';
const READ_LIMIT = 3000;
// A reopen within this time continues the same visit, so a reload keeps the «new» mark.
const VISIT_GAP_MS = 30 * 60 * 1000;
const AUTH_TIMEOUT_MS = 15000;
const TMDB_IMAGE = 'https://image.tmdb.org/t/p/';
// Quick type choices; «Продление» also catches «Закрытие».
const QUICK_TYPES = ['trailer', 'casting', 'release_date', 'renewal', 'box_office', 'review', 'festival', 'rumor'];
const LIST_ORDER = ['watching', 'plan_to_watch', 'favorite', 'watched'];
// Sources listed in the left column before «Ещё N».
const SOURCES_SHOWN = 8;
// «Вид»: the choices, in the order the menu shows them.
const VIEW_CHOICES = [
    ['textSize', ['s', 'm', 'l']],
    ['spacing', ['dense', 'normal', 'roomy']],
    ['images', ['all', 'top', 'none']]
];

const Service = globalThis.NewsFeedService;
const service = new Service();

const state = {
    phase: 'loading', // loading | ready | empty | collecting | error | signed-out
    stale: false,
    head: null,
    days: [], // { day, items } as read
    nextDay: 0,
    dayCount: 0,
    loadingMore: false,
    settings: Service.normalizeNewsSettings(null),
    topCollapsed: false,
    quick: { category: 'all', types: new Set(), mineOnly: false, search: '' },
    sourcesOpen: false,
    context: null,
    listContexts: [],
    uid: null,
    read: new Set(),
    previousVisit: 0,
    open: new Set(),
    menu: '',
    current: '',
    spoilerShown: new Set(),
    bodies: new Map(),
    playing: new Set(),
    brokenImages: new Set(),
    translations: new Map(), // id -> { title, summary, body }
    showOriginal: new Set(),
    translating: new Set()
};

// ----- text -----

function t(key, vars = {}) {
    return Object.entries(vars).reduce(
        (text, [name, value]) => text.replaceAll(`{${name}}`, value),
        i18n.get(`news.${key}`)
    );
}

const localeTag = () => (i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US');

function plural(key, n) {
    const form = new Intl.PluralRules(localeTag()).select(n);
    const exact = i18n.get(`news.${key}_${form}`);
    const text = exact && exact !== `news.${key}_${form}` ? exact : i18n.get(`news.${key}_other`);
    return text.replaceAll('{n}', String(n));
}

const esc = value => Utils.escapeHtml(String(value ?? ''));
const icon = (name, size = 16) => {
    const svg = (typeof Icons !== 'undefined' && Icons[name]) || '';
    return size === 20 ? svg : svg.replace('width="20" height="20"', `width="${size}" height="${size}"`);
};

function clockTime(ms) {
    return new Intl.DateTimeFormat(localeTag(), { hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}

function timeAgo(iso) {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return '';
    const minutes = Math.max(1, Math.round((Date.now() - at) / 60000));
    if (minutes < 60) return t('minutes_ago', { n: minutes });
    if (minutes < 12 * 60) return t('hours_ago', { n: Math.round(minutes / 60) });
    const today = new Date();
    const day = new Date(at);
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (day.toDateString() === yesterday.toDateString()) return t('yesterday_at', { time: clockTime(at) });
    return clockTime(at);
}

function dayTitle(day) {
    const [year, month, date] = day.split('-').map(Number);
    const value = new Date(year, month - 1, date);
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const diff = Math.round((start - value) / 86400000);
    if (diff === 0) return t('today');
    if (diff === 1) return t('yesterday');
    const text = new Intl.DateTimeFormat(localeTag(), { weekday: 'long', day: 'numeric', month: 'long' }).format(value);
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function dayShort(day) {
    const [year, month, date] = day.split('-').map(Number);
    return new Intl.DateTimeFormat(localeTag(), { day: 'numeric', month: 'long' }).format(new Date(year, month - 1, date));
}

// ----- sources, pictures, titles -----

function sourceOf(id) {
    return (state.head?.sources || []).find(source => source.id === id) || { id, name: id };
}

function sourceMark(id) {
    const name = sourceOf(id).name || id;
    const letter = name.replace(/^the\s+/i, '').replace(/[^\p{L}\p{N}]/gu, '').charAt(0).toUpperCase() || '·';
    return `<span class="news-source__mark" aria-hidden="true">${esc(letter)}</span>`;
}

const firstTitle = item => (item.titles || [])[0] || null;

// ----- languages -----

const LANGS = ['en', 'ru'];
/** The extension's language: news in it needs no translation, and others translate into it. */
const uiLang = () => (i18n.currentLocale === 'ru' ? 'ru' : 'en');
const knownLang = value => (LANGS.includes(value) ? value : null);
/**
 * The publication the item leads with: `filterNewsItems` picks it by `preferLang` and sets the
 * `display*` fields (another language's copy of a story may lead instead of the stored one).
 */
const itemLang = item => knownLang(item.displayLang) || 'en';
const entryLang = entry => knownLang(entry.lang) || 'en';
const itemKind = item => item.displayKind || 'editorial';
const itemTitle = item => item.displayTitle || item.title || '';
const itemSummary = item => item.displaySummary || '';
const itemTime = item => item.displayPublishedAt || item.publishedAt;
/** The RSS text in `newsBodies` belongs to the stored publication only. */
const hasStoredBody = item => item.displayIsStoredMain !== false;

function langLabel(lang) {
    return `<abbr class="news-lang" title="${esc(t(`lang_title_${lang}`))}">${esc(t(`lang_${lang}`))}</abbr>`;
}

function titleName(title) {
    if (!title) return '';
    return (i18n.currentLocale === 'ru' && title.titleRu) || title.title || title.titleRu || '';
}

/** Own picture, else a still of the linked title from TMDB, else none. */
function picture(item, size) {
    const own = (item.displayImage || item.image)?.url;
    if (own && /^https:\/\//.test(own) && !state.brokenImages.has(own)) return { kind: 'own', src: own };
    const title = firstTitle(item);
    if (title?.backdropPath) {
        const src = `${TMDB_IMAGE}${size === 'large' ? 'w780' : 'w300'}${title.backdropPath}`;
        if (!state.brokenImages.has(src)) return { kind: 'tmdb', src };
    }
    return { kind: 'none' };
}

/** «Картинки» in «Вид»: all, only stories several outlets told, or none. */
function thumbOf(item) {
    const images = state.settings.view.images;
    if (images === 'none' || (images === 'top' && (item.visibleOutletCount || 1) < 2)) return { kind: 'none' };
    return picture(item, 'small');
}

function filmUrl(title) {
    const base = '../movie-details/movie-details.html';
    if (Number(title.kpId) > 0) return `${base}?movieId=${encodeURIComponent(title.kpId)}`;
    const params = new URLSearchParams({
        resolveTmdbId: String(title.tmdbId),
        source: 'home-tmdb-only',
        title: title.titleRu || title.title || '',
        originalTitle: title.title || '',
        year: title.year ? String(title.year) : '',
        mediaType: title.mediaType === 'tv' ? 'tv' : 'movie'
    });
    return `${base}?${params}`;
}

/** Which of the user's lists holds the item's title, for the chip. */
function listOf(item) {
    for (const { status, context } of state.listContexts) {
        if (Service.isMine({ titles: item.titles }, context)) return status;
    }
    return null;
}

// ----- filtering and search -----

function quickFilter() {
    const types = [...state.quick.types];
    if (types.includes('renewal')) types.push('cancellation');
    return { category: state.quick.category, types, mineOnly: state.quick.mineOnly, search: state.quick.search };
}

const allItems = () => state.days.flatMap(day => day.items);

const foldText = value => String(value || '').toLocaleLowerCase().replaceAll('ё', 'е');
const searchWords = query => foldText(query).split(/\s+/).filter(Boolean);

/** Search over what the item shows: headline, teaser (and their translation), outlets, titles. */
function matchesSearch(item, words) {
    const translated = state.translations.get(item.id);
    const text = foldText([
        itemTitle(item), item.title, itemSummary(item), translated?.title, translated?.summary,
        sourceOf(item.displaySourceId).name, ...(item.visibleAlso || []).map(entry => sourceOf(entry.sourceId).name),
        ...(item.titles || []).flatMap(title => [title.title, title.titleRu])
    ].filter(Boolean).join('\n'));
    return words.every(word => text.includes(word));
}

function filtered(quick = quickFilter()) {
    const result = Service.filterNewsItems(allItems(), state.settings, state.context, quick);
    const words = searchWords(quick.search);
    return words.length ? { ...result, items: result.items.filter(item => matchesSearch(item, words)) } : result;
}

const quickActive = () => state.quick.category !== 'all' || state.quick.types.size > 0 || state.quick.mineOnly || searchWords(state.quick.search).length > 0;

// ----- read marks and visits -----

async function loadLocalState() {
    try {
        const stored = await chrome.storage.local.get([READ_KEY, LAST_VISIT_KEY]);
        state.read = new Set(Array.isArray(stored[READ_KEY]) ? stored[READ_KEY] : []);
        const visit = stored[LAST_VISIT_KEY] || {};
        const last = Number(visit.at) || 0;
        state.previousVisit = last && Date.now() - last < VISIT_GAP_MS ? Number(visit.previous) || 0 : last;
    } catch { /* A fresh start: nothing read, no last visit. */ }
}

let readWrite = 0;
function persistRead() {
    clearTimeout(readWrite);
    readWrite = setTimeout(() => {
        const list = [...state.read].slice(-READ_LIMIT);
        chrome.storage.local.set({ [READ_KEY]: list }).catch(() => {});
    }, 300);
}

function markRead(id, read = true) {
    if (read) state.read.add(id); else state.read.delete(id);
    persistRead();
}

// ----- translation (Chrome's Translator API, on the device) -----

/** Translates from the item's language into the extension's language; one model per pair. */
const translator = {
    instances: new Map(),
    creating: new Map(),
    cache: new Map(),
    supported: () => typeof globalThis.Translator?.availability === 'function',
    async availability(from, to = uiLang()) {
        if (!this.supported() || from === to) return 'unavailable';
        try { return await Translator.availability({ sourceLanguage: from, targetLanguage: to }); } catch { return 'unavailable'; }
    },
    /** Creating may start a model download, which needs the click that called it. */
    async get(from, to) {
        const pair = `${from}>${to}`;
        if (this.instances.has(pair)) return this.instances.get(pair);
        if (!this.creating.has(pair)) {
            this.creating.set(pair, Translator.create({ sourceLanguage: from, targetLanguage: to })
                .then(instance => { this.instances.set(pair, instance); return instance; })
                .finally(() => { this.creating.delete(pair); }));
        }
        return this.creating.get(pair);
    },
    async text(value, from, to = uiLang()) {
        const source = String(value || '').trim();
        if (!source) return '';
        const key = `${from}>${to}\n${source}`;
        if (this.cache.has(key)) return this.cache.get(key);
        const instance = await this.get(from, to);
        const result = await instance.translate(source);
        this.cache.set(key, result);
        return result;
    }
};

/** «Перевести» only for an item in another language than the extension's, and not in «Оригинал» mode. */
const translationWanted = item => state.settings.translation.mode !== 'original' && itemLang(item) !== uiLang();

async function translateItem(item, { withBody = false, quiet = false } = {}) {
    if (state.translating.has(item.id)) return;
    state.translating.add(item.id);
    renderItem(item.id);
    try {
        const from = itemLang(item);
        const to = uiLang();
        if ((await translator.availability(from, to)) === 'unavailable') throw new Error('unavailable');
        const known = state.translations.get(item.id);
        // A translation into another language, or of another outlet's copy, starts over.
        const entry = fitsTranslation(known, item) ? known : { from, to, sourceId: item.displaySourceId };
        const summary = itemSummary(item);
        entry.title ||= await translator.text(itemTitle(item), from, to);
        if (summary && (withBody || state.settings.translation.summaries || state.open.has(item.id))) entry.summary ||= await translator.text(summary, from, to);
        const body = hasStoredBody(item) ? state.bodies.get(item.id) : null;
        if (withBody && Array.isArray(body) && !entry.body) entry.body = await Promise.all(body.map(paragraph => translator.text(paragraph, from, to)));
        state.translations.set(item.id, entry);
        state.showOriginal.delete(item.id);
    } catch (error) {
        if (!quiet) Utils.showToast(error?.message === 'unavailable' ? t('translate_unavailable') : t('translate_failed'), 'error');
    } finally {
        state.translating.delete(item.id);
        renderItem(item.id);
    }
}

/** A stored translation still matches: same languages and the same lead publication. */
const fitsTranslation = (entry, item) => Boolean(entry) && entry.to === uiLang() && entry.from === itemLang(item) && entry.sourceId === item.displaySourceId;

function shownTranslation(item) {
    if (state.showOriginal.has(item.id) || !translationWanted(item)) return null;
    const entry = state.translations.get(item.id);
    return fitsTranslation(entry, item) ? entry : null;
}

/** «Автоперевод заголовков»: only while the model is already on the device; never starts a download by itself. */
async function autoTranslateTitles(items) {
    if (state.settings.translation.mode !== 'auto_titles') return;
    const ready = new Map();
    for (const item of items) {
        if (!translationWanted(item) || shownTranslation(item)?.title || state.showOriginal.has(item.id)) continue;
        const from = itemLang(item);
        if (!ready.has(from)) ready.set(from, (await translator.availability(from)) === 'available');
        if (ready.get(from)) await translateItem(item, { quiet: true });
    }
}

// ----- drawing an item -----

/**
 * One line above the headline: the unread mark, the outlet, the time, then «Категория · Тип».
 * Unread is a small square with its word for screen readers, not a label on every item.
 */
function meta(item, { unreadMark = true } = {}) {
    const types = (item.types || []).length ? item.types : ['other'];
    const kind = itemKind(item);
    const unread = unreadMark && !state.read.has(item.id);
    return `<div class="news-meta">
        ${unread ? `<span class="news-unread" role="img" aria-label="${esc(t('label_new'))}" title="${esc(t('label_new'))}"></span>` : ''}
        <span class="news-source">${sourceMark(item.displaySourceId)}${esc(sourceOf(item.displaySourceId).name)}${langLabel(itemLang(item))}</span>
        <span class="news-dot" aria-hidden="true"></span><time datetime="${esc(itemTime(item))}">${esc(timeAgo(itemTime(item)))}</time>
        <span class="news-dot" aria-hidden="true"></span><span class="news-labels">${esc(t(`cat_${item.category || 'other'}`))} · ${esc(t(`one_${types[0]}`))}</span>
        ${kind === 'blog' || kind === 'promo' ? `<span class="news-tag--kind">${icon(kind === 'blog' ? 'PEN' : 'FLAG', 12)}${esc(t(`kind_${kind}`))}</span>` : ''}
    </div>`;
}

function film(item) {
    const title = firstTitle(item);
    if (!title || !title.tmdbId) return '';
    const name = titleName(title);
    const list = item.isMine ? listOf(item) : null;
    const kind = item.category === 'anime' ? t('film_anime') : title.mediaType === 'tv' ? t('film_tv') : t('film_movie');
    const poster = title.posterPath ? `<img src="${TMDB_IMAGE}w92${esc(title.posterPath)}" alt="" loading="lazy">` : `<span class="news-film__noposter" aria-hidden="true">${icon('FILM')}</span>`;
    return `<a href="${esc(filmUrl(title))}" class="news-film" title="${esc(t('menu_title', { title: name }))}">
        ${poster}
        <span><span class="news-film__name">${esc(name)}</span>
        <span class="news-film__meta">${list ? `${icon('BOOKMARK_FILLED', 14)}${esc(t(`list_${list}`))} · ` : ''}${esc(kind)}${title.year ? ` · ${esc(title.year)}` : ''}</span></span>
        ${icon('CHEVRON_RIGHT')}
    </a>`;
}

function menu(item) {
    const open = state.menu === item.id;
    const title = firstTitle(item);
    const type = ((item.types || []).length ? item.types : ['other'])[0];
    return `<span class="news-menu">
        <button type="button" class="btn btn-ghost btn-sm btn-icon-only" data-action="menu" data-id="${esc(item.id)}" aria-expanded="${open}" aria-haspopup="menu" aria-label="${esc(t('menu'))}">${icon('MORE_VERTICAL')}</button>
        <span class="news-menu__list popover-surface" role="menu"${open ? '' : ' hidden'}>
            ${title?.tmdbId ? `<button type="button" role="menuitem" data-action="open-title" data-id="${esc(item.id)}">${icon('FILM')}<span>${esc(t('menu_title', { title: titleName(title) }))}<small>${esc(t('menu_title_note'))}</small></span></button>` : ''}
            <button type="button" role="menuitem" data-action="hide-type" data-id="${esc(item.id)}">${icon('EYE_OFF')}<span>${esc(t('menu_hide_type'))}<small>${esc(t(`one_${type}`))}</small></span></button>
            <button type="button" role="menuitem" data-action="hide-source" data-id="${esc(item.id)}">${icon('CLOSE')}<span>${esc(t('menu_hide_source'))}<small>${esc(t('menu_hide_source_note', { source: sourceOf(item.displaySourceId).name }))}</small></span></button>
            <button type="button" role="menuitem" data-action="toggle-read" data-id="${esc(item.id)}">${icon('CHECK')}<span>${esc(state.read.has(item.id) ? t('menu_mark_unread') : t('menu_mark_read'))}<small>${esc(t('menu_key_m'))}</small></span></button>
        </span>
    </span>`;
}

const spoilerHidden = item => item.spoilerHidden && !state.spoilerShown.has(item.id);

function headline(item) {
    const translated = shownTranslation(item);
    return translated?.title
        ? `<span lang="${translated.to}">${esc(translated.title)}</span>`
        : `<span lang="${itemLang(item)}">${esc(itemTitle(item))}</span>`;
}

/** Collapsed: text on the left, the picture on the right; the whole card opens the item. */
function collapsed(item) {
    const hide = spoilerHidden(item);
    const pic = thumbOf(item);
    const translated = shownTranslation(item);
    const summary = state.settings.view.summary ? translated?.summary || itemSummary(item) : '';
    const also = item.visibleAlso?.length || 0;
    const linked = firstTitle(item)?.tmdbId ? film(item) : '';
    return `<div class="news-item__row" data-action="expand" data-id="${esc(item.id)}">
        <div class="news-item__main">
            <div class="news-item__top">${meta(item)}${menu(item)}</div>
            <h3 class="news-item__title">${hide
                ? `<button type="button" class="news-item__toggle news-spoiler__title" data-action="expand" data-id="${esc(item.id)}" aria-expanded="false">${esc(t('spoiler_title', { title: titleName(firstTitle(item)) || sourceOf(item.displaySourceId).name }))}</button>`
                : `<button type="button" class="news-item__toggle" data-action="expand" data-id="${esc(item.id)}" aria-expanded="false">${headline(item)}</button>`}</h3>
            ${hide || !summary ? '' : `<p class="news-item__summary" lang="${translated?.summary ? translated.to : itemLang(item)}">${esc(summary)}</p>`}
            ${linked || also ? `<div class="news-item__foot">${linked}${also ? `<span class="news-also__count">${esc(plural('also', also))}</span>` : ''}</div>` : ''}
        </div>
        ${pic.kind === 'none' ? '' : `<span class="news-thumb">
            <img src="${esc(pic.src)}" alt="" loading="lazy" decoding="async">
            ${pic.kind === 'tmdb' && !hide ? `<span class="news-thumb__label">${t('tmdb_still')}</span>` : ''}
            ${videoOf(item) && !hide ? `<span class="news-play">${icon('PLAY', 18)}</span>` : ''}
            ${hide ? `<span class="news-spoiler">${icon('EYE_OFF', 18)}<span>${t('spoiler_short')}</span></span>` : ''}
        </span>`}
    </div>`;
}

/**
 * The item's video: a YouTube id, or a video file of the outlet itself (Мир фантастики uploads
 * its trailers as MP4). Only https files count.
 */
function videoOf(item) {
    const video = item.video;
    if (typeof video?.youtubeId === 'string' && /^[\w-]{11}$/.test(video.youtubeId)) return { youtubeId: video.youtubeId };
    if (typeof video?.file === 'string' && /^https:\/\/[^\s"'<>]+\.(?:mp4|webm)(?:[?#][^\s"'<>]*)?$/i.test(video.file)) return { file: video.file };
    return null;
}

function hero(item) {
    const video = videoOf(item);
    if (state.settings.view.expandFirst === 'text' && !video) return '';
    const pic = picture(item, 'large');
    const isTrailer = (item.types || []).includes('trailer') || Boolean(sourceOf(item.displaySourceId).channelId);
    const label = t(isTrailer ? 'trailer' : 'video');
    if (video && state.playing.has(item.id)) {
        if (video.file) {
            return `<div class="news-hero news-hero--video"><video src="${esc(video.file)}"${pic.kind === 'none' ? '' : ` poster="${esc(pic.src)}"`} controls autoplay playsinline preload="metadata" aria-label="${esc(label)}"></video></div>`;
        }
        if (typeof PlayerConfig !== 'undefined') {
            return `<div class="news-hero news-hero--video"><iframe src="${esc(PlayerConfig.buildYouTubePlayerUrl(video.youtubeId))}" title="${esc(label)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
        }
    }
    if (pic.kind === 'none' && !video?.file) return '';
    return `<div class="news-hero${video ? ' news-hero--video' : ''}">
        ${pic.kind === 'none' ? '' : `<img src="${esc(pic.src)}" alt="" decoding="async">`}
        ${video ? `<button type="button" class="news-play" data-action="play" data-id="${esc(item.id)}" aria-label="${esc(t(isTrailer ? 'play_trailer' : 'play_video'))}">${icon('PLAY', 32)}</button><span class="news-hero__caption">${label}</span>` : ''}
        ${pic.kind === 'tmdb' ? `<span class="news-hero__caption">${esc(t('tmdb_caption', { title: titleName(firstTitle(item)) }))}</span>` : ''}
    </div>`;
}

function expanded(item) {
    const translated = shownTranslation(item);
    const body = hasStoredBody(item) ? state.bodies.get(item.id) : null;
    const loadingBody = body === 'loading';
    const paragraphs = translated?.body || (Array.isArray(body) && body.length ? body : null);
    const fallback = translated?.summary || itemSummary(item);
    const source = sourceOf(item.displaySourceId);
    const also = item.visibleAlso || [];
    const busy = state.translating.has(item.id);
    const canTranslate = translationWanted(item);
    const isTranslated = Boolean(translated);
    return `<div class="news-open">
        <div class="news-open__top">
            ${meta(item, { unreadMark: false })}
            <span class="news-open__tools">${menu(item)}<button type="button" class="btn btn-ghost btn-sm" data-action="collapse" data-id="${esc(item.id)}" aria-expanded="true">${icon('CHEVRON_UP')}${t('collapse_item')}</button></span>
        </div>
        <h3 class="news-open__title">${headline(item)}</h3>
        ${isTranslated ? `<p class="news-translated">${t(`translated_note_${translated.from}`)}</p>` : ''}
        ${hero(item)}
        <div class="news-open__text" lang="${translated?.body || (!paragraphs && translated?.summary) ? translated.to : itemLang(item)}">
            ${paragraphs ? paragraphs.map(paragraph => `<p>${esc(paragraph)}</p>`).join('') : fallback ? `<p>${esc(fallback)}</p>` : ''}
            ${loadingBody ? '<span class="app-loader app-loader--inline" role="status"><span class="app-loader__indicator" aria-hidden="true"></span></span>' : ''}
        </div>
        ${loadingBody ? '' : `<p class="news-open__src">${esc(paragraphs ? t('text_from_rss', { source: source.name }) : fallback ? t('summary_only') : t('headline_only'))}</p>`}
        ${also.length ? `<div class="news-outlets">
            <div class="news-outlets__head">${plural('outlets_head', also.length)}</div>
            ${also.map(entry => `<a href="${esc(entry.url)}" target="_blank" rel="noopener noreferrer">${sourceMark(entry.sourceId)}<span>${esc(sourceOf(entry.sourceId).name)}${langLabel(entryLang(entry))}</span><small>${esc(timeAgo(entry.publishedAt))}</small>${icon('EXTERNAL')}</a>`).join('')}
        </div>` : ''}
        ${film(item)}
        <div class="news-actions">
            ${canTranslate ? `<button type="button" class="btn btn-secondary btn-sm${busy ? ' btn--pending' : ''}" data-action="translate" data-id="${esc(item.id)}" aria-pressed="${isTranslated}"${busy ? ' disabled aria-busy="true"' : ''}>${icon('GLOBE')}${isTranslated ? t('original') : t('translate')}</button>` : ''}
            <a href="${esc(item.displayUrl)}" class="btn btn-primary btn-sm" target="_blank" rel="noopener noreferrer">${icon('EXTERNAL')}${/^https:\/\/(?:www\.)?youtube\.com\//.test(item.displayUrl || '') ? t('open_youtube') : t('open_site')}</a>
        </div>
    </div>`;
}

function itemHtml(item) {
    const open = state.open.has(item.id);
    const noPicture = thumbOf(item).kind === 'none';
    // data-no-frost: the New Year frost stays off the cards, whose whole width is text.
    return `<article class="news-item${noPicture ? ' news-item--noimg' : ''}" data-no-frost data-key="${esc(item.id)}" data-open="${open}" data-read="${state.read.has(item.id)}"${state.current === item.id ? ' data-current="true"' : ''}${spoilerHidden(item) && !open ? ' data-spoiler="hidden"' : ''}${state.menu === item.id ? ' data-menu-open="true"' : ''}>
        ${open ? expanded(item) : collapsed(item)}
    </article>`;
}

let visibleById = new Map();

/** Repaints one item in place (a playing trailer elsewhere keeps playing). */
function renderItem(id) {
    const node = document.querySelector(`.news-item[data-key="${CSS.escape(id)}"]`);
    const item = visibleById.get(id);
    if (!node || !item) return;
    const hadFocus = node.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    node.outerHTML = itemHtml(item);
    if (hadFocus) document.querySelector(`.news-item[data-key="${CSS.escape(id)}"] [data-action="${hadFocus}"]`)?.focus({ preventScroll: true });
    observeRead();
}

// ----- drawing the feed -----

function resumeHtml(newer) {
    return `<div class="news-resume" role="separator" aria-label="${esc(t('resume'))}">
        <span>${t('resume')}</span><small>${esc(t('resume_note', { time: clockTime(state.previousVisit) }))}${newer ? ` · ${esc(plural('new_count', newer))}` : ''}</small></div>`;
}

function topHtml(visible) {
    if (quickActive()) return '';
    const items = Service.topNewsItems(state.head, visible, 5);
    if (!items.length) return '';
    const folded = state.topCollapsed;
    const name = item => shownTranslation(item)?.title || itemTitle(item);
    return `<section class="news-top" data-collapsed="${folded}" aria-labelledby="newsTopTitle">
        <div class="news-top__head">
            <h2 class="news-top__title" id="newsTopTitle">${t('top_title')}</h2>
            ${folded
                ? `<span class="news-top__peek">${esc(name(items[0]))}${items.length > 1 ? `<span class="news-top__more"> ${esc(t('top_more', { n: items.length - 1 }))}</span>` : ''}</span>`
                : `<span class="news-top__note">${t('top_note')}</span>`}
            <button type="button" class="btn btn-ghost btn-sm news-top__fold" data-action="top-fold" aria-expanded="${!folded}" aria-controls="newsTopList">${icon(folded ? 'CHEVRON_DOWN' : 'CHEVRON_UP')}${folded ? t('expand') : t('collapse')}</button>
        </div>
        <ol class="news-top__list" id="newsTopList"${folded ? ' hidden' : ''}>${items.map(item => `<li><button type="button" class="news-top__link" data-action="goto" data-id="${esc(item.id)}">${esc(name(item))}</button>
            <span class="news-top__meta">${esc(plural('outlets', item.visibleOutletCount))} · ${esc(timeAgo(itemTime(item)))}</span></li>`).join('')}</ol>
    </section>`;
}

function loadMoreHtml() {
    if (state.nextDay >= state.dayCount) return `<div class="news-loadmore news-loadmore--end" role="status">${t('end')}</div>`;
    const next = state.head?.days?.[state.nextDay]?.day;
    return `<div class="news-loadmore" id="newsSentinel" role="status" aria-live="polite">
        <span class="app-loader app-loader--inline"><span class="app-loader__indicator" aria-hidden="true"></span></span>
        ${esc(next ? t('loading_more', { day: dayShort(next) }) : t('loading'))}</div>`;
}

function stateCard(kind, iconName, title, text, actions = '') {
    return `<div class="${kind === 'error' ? 'error-state' : 'empty-state'}"${kind === 'error' ? ' role="alert"' : ''}>
        <div class="${kind === 'error' ? 'error-state-icon' : 'empty-state-icon'}">${icon(iconName, 40)}</div>
        <h2 class="${kind === 'error' ? 'error-state-title' : 'empty-state-title'}">${esc(title)}</h2>
        <p class="${kind === 'error' ? 'error-state-text' : 'empty-state-text'}">${esc(text)}</p>
        ${actions ? `<div class="news-empty-actions">${actions}</div>` : ''}
    </div>`;
}

/** Puts focus back on the control a repaint replaced (the same data-* key). */
function keepFocus(container, paint) {
    const active = container.contains(document.activeElement) ? document.activeElement : null;
    const key = active && ['data-category', 'data-type', 'data-source', 'data-view-key', 'data-view-summary', 'data-action']
        .map(name => (active.hasAttribute(name) ? `[${name}="${CSS.escape(active.getAttribute(name))}"]` : ''))
        .join('');
    const value = active?.dataset.value ? `[data-value="${CSS.escape(active.dataset.value)}"]` : '';
    paint();
    if (key) container.querySelector(`${key}${value}`)?.focus({ preventScroll: true });
}

function renderSubtitle(baseVisible) {
    const subtitle = document.getElementById('newsSubtitle');
    const fresh = Service.countNewItems(baseVisible, state.previousVisit);
    const updated = Number(state.head?.updatedAtMs) || 0;
    subtitle.innerHTML = `${fresh ? `<strong>${esc(plural('new_count', fresh))}</strong> ${esc(t('new_since'))}` : esc(t('no_new'))}${updated ? ` · ${esc(t('updated', { time: clockTime(updated) }))}` : ''}`;
}

/** Left column: sections with counts, «Только моё», the sources with their switches. */
function renderSide(baseVisible) {
    const side = document.getElementById('newsSide');
    const counts = { all: baseVisible.length, movie: 0, tv: 0, anime: 0 };
    for (const item of baseVisible) if (item.category in counts) counts[item.category] += 1;
    const mineCount = baseVisible.filter(item => item.isMine).length;

    // Every outlet in a language that is on, by how much it wrote in the loaded days.
    const written = new Map();
    for (const item of allItems()) written.set(item.sourceId, (written.get(item.sourceId) || 0) + 1);
    const sources = (state.head?.sources || [])
        .filter(source => state.settings.languages[knownLang(source.lang) || 'en'] !== false)
        .map(source => ({ ...source, count: written.get(source.id) || 0, on: state.settings.sources[source.id] !== false }))
        .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)));
    const shown = state.sourcesOpen ? sources : sources.slice(0, SOURCES_SHOWN);
    const more = sources.length - SOURCES_SHOWN;

    keepFocus(side, () => {
        side.innerHTML = `<div class="news-side__group" id="newsCategories" role="group" aria-label="${esc(t('category'))}">
            ${['all', 'movie', 'tv', 'anime'].map(category => `<button type="button" class="news-side__item" data-action="category" data-category="${category}" aria-pressed="${state.quick.category === category}">
                <span>${esc(t(`cat_${category}`))}</span><span class="news-count">${counts[category]}</span></button>`).join('')}
        </div>
        <button type="button" class="news-side__item news-mine" data-action="mine" aria-pressed="${state.quick.mineOnly}" title="${esc(t('mine_hint'))}"${state.uid ? '' : ' disabled'}>
            <span class="news-check" aria-hidden="true">${icon('CHECK', 12)}</span><span>${esc(t('mine_only'))}</span><span class="news-count">${mineCount}</span>
        </button>
        ${sources.length ? `<section class="news-side__sources" aria-labelledby="newsSourcesTitle">
            <h2 class="news-side__title" id="newsSourcesTitle">${esc(t('sources_head'))}</h2>
            <div class="news-side__list">
                ${shown.map(source => `<label class="news-src" data-off="${!source.on}">
                    <input type="checkbox" data-source="${esc(source.id)}"${source.on ? ' checked' : ''}>
                    <span class="news-check" aria-hidden="true">${icon('CHECK', 12)}</span>
                    ${sourceMark(source.id)}<span class="news-src__name">${esc(source.name)}</span><span class="news-count">${source.count}</span>
                </label>`).join('')}
            </div>
            ${more > 0 ? `<button type="button" class="news-linkbtn news-side__more" data-action="sources-more" aria-expanded="${state.sourcesOpen}">${esc(state.sourcesOpen ? t('sources_less') : t('sources_more', { n: more }))}</button>` : ''}
            <button type="button" class="news-linkbtn news-side__all" data-action="settings">${esc(t('sources_all'))}${icon('CHEVRON_RIGHT', 14)}</button>
        </section>` : ''}`;
    });
}

/** Story types: «Все типы» and one chip per type that has news (or is chosen). */
function renderTypes(baseVisible) {
    const row = document.getElementById('newsTypes');
    const typeCounts = Object.fromEntries(QUICK_TYPES.map(type => [type, baseVisible.filter(item => (item.types || []).some(entry => entry === type || (type === 'renewal' && entry === 'cancellation'))).length]));
    const types = QUICK_TYPES.filter(type => typeCounts[type] > 0 || state.quick.types.has(type));
    keepFocus(row, () => {
        row.innerHTML = types.length ? `<button type="button" class="news-type" data-action="types-clear" aria-pressed="${state.quick.types.size === 0}">${esc(t('types_all'))}</button>
            ${types.map(type => `<button type="button" class="news-type" data-action="type" data-type="${type}" aria-pressed="${state.quick.types.has(type)}">${esc(t(`type_${type}`))}<span class="news-count">${typeCounts[type]}</span></button>`).join('')}` : '';
    });
}

function renderQuietLine(baseResult, shown) {
    const line = document.getElementById('newsActive');
    if (quickActive()) {
        const query = state.quick.search.trim();
        line.innerHTML = `<span>${esc(query ? t('found', { n: shown, query }) : t('shown_of', { n: shown, total: baseResult.items.length }))}</span><button type="button" class="news-linkbtn" data-action="reset">${t('reset')}</button>`;
        return;
    }
    const hidden = baseResult.hidden;
    const hiddenTotal = hidden.source + hidden.category + hidden.type + hidden.keyword;
    const detail = t('hidden_detail', { source: hidden.source, type: hidden.category + hidden.type, keyword: hidden.keyword });
    line.innerHTML = `${hiddenTotal ? `<span title="${esc(detail)}">${esc(t('hidden_by_settings', { n: hiddenTotal }))}</span><button type="button" class="news-linkbtn" data-action="settings">${t('change')}</button>` : ''}
        <span class="news-keys" aria-label="${esc(t('keys_label'))}"><kbd>J</kbd><kbd>K</kbd> ${t('keys_move')} · <kbd>O</kbd> ${t('keys_open')} · <kbd>M</kbd> ${t('keys_read')}</span>`;
}

/** «Вид»: text size, spacing, pictures and the teaser. Saved at once; the menu stays open. */
function renderViewMenu() {
    const menu = document.getElementById('newsViewMenu');
    const view = state.settings.view;
    keepFocus(menu, () => {
        menu.innerHTML = `${VIEW_CHOICES.map(([key, values]) => `<div class="news-viewmenu__group">
                <span class="news-viewmenu__label" id="newsView-${key}">${esc(t(`view_${key}`))}</span>
                <div class="news-seg" role="group" aria-labelledby="newsView-${key}">${values.map(value => `<button type="button" data-action="view-set" data-view-key="${key}" data-value="${value}" aria-pressed="${view[key] === value}">${esc(t(`view_${key}_${value}`))}</button>`).join('')}</div>
            </div>`).join('')}
            <div class="news-viewmenu__row">
                <span id="newsViewSummary">${esc(t('view_summary'))}</span>
                <label class="toggle-switch"><input type="checkbox" role="switch" data-view-summary aria-labelledby="newsViewSummary"${view.summary ? ' checked' : ''}><span class="toggle-slider"></span></label>
            </div>
            ${view.images === 'top' ? `<p class="news-viewmenu__note">${esc(t('view_images_top_note'))}</p>` : ''}
            <button type="button" class="news-linkbtn news-viewmenu__more" data-action="settings">${esc(t('view_more'))}${icon('CHEVRON_RIGHT', 14)}</button>`;
    });
}

/** The page reads the view from the settings: text size and spacing are attributes for CSS. */
function applyView() {
    const page = document.getElementById('newsPage');
    page.dataset.size = state.settings.view.textSize;
    page.dataset.spacing = state.settings.view.spacing;
    renderViewMenu();
}

function render() {
    const feed = document.getElementById('newsFeed');
    const scrollY = window.scrollY;
    feed.setAttribute('aria-busy', String(state.phase === 'loading'));
    applyView();
    const stale = document.getElementById('newsStale');
    stale.hidden = !state.stale;
    if (state.stale) {
        stale.innerHTML = `${icon('WARNING')}<span>${esc(t('stale', { time: clockTime(service.headReadAt || Number(state.head?.updatedAtMs) || Date.now()) }))}</span><button type="button" class="btn btn-secondary btn-sm" data-action="retry">${t('retry')}</button>`;
    }

    if (state.phase !== 'ready') {
        renderSubtitle([]);
        renderSide([]);
        renderTypes([]);
        document.getElementById('newsActive').textContent = '';
    }
    if (state.phase === 'loading') {
        feed.innerHTML = `<div class="app-loader app-loader--skeleton" role="status">
            <p class="app-loader__label">${t('loading')}</p>
            <div class="news-skeleton">${'<div class="news-skeleton__card"><div class="news-skeleton__lines"><span></span><span></span><span></span><span></span></div><span></span></div>'.repeat(4)}</div>
        </div>`;
        return;
    }
    if (state.phase === 'signed-out') {
        feed.innerHTML = stateCard('empty', 'USER', t('signed_out_title'), t('signed_out_text'),
            `<button type="button" class="btn btn-primary" data-action="sign-in">${t('sign_in')}</button>`);
        return;
    }
    if (state.phase === 'collecting') {
        feed.innerHTML = stateCard('empty', 'CLOCK', t('collecting_title'), t('collecting_text'),
            `<button type="button" class="btn btn-secondary" data-action="retry">${icon('REFRESH')}${t('retry')}</button>`);
        return;
    }
    if (state.phase === 'error') {
        feed.innerHTML = stateCard('error', 'PLUG', t('error_title'), t('error_text'),
            `<button type="button" class="btn btn-primary" data-action="retry">${icon('REFRESH')}${t('retry')}</button>`);
        return;
    }

    const base = filtered({});
    const result = quickActive() ? filtered() : base;
    visibleById = new Map(result.items.map(item => [item.id, item]));
    renderSubtitle(base.items);
    renderSide(base.items);
    renderTypes(base.items);
    renderQuietLine(base, result.items.length);

    if (!result.items.length) {
        const allHidden = !base.items.length && allItems().length > 0;
        const done = state.nextDay >= state.dayCount;
        const searching = searchWords(state.quick.search).length > 0;
        feed.innerHTML = (allHidden
            ? stateCard('empty', 'FILTER', t('hidden_all_title'), t('hidden_all_text'), `<button type="button" class="btn btn-primary" data-action="settings">${t('change')}</button>`)
            : stateCard('empty', searching ? 'SEARCH' : 'FILTER', searching ? t('search_empty_title') : t('empty_title'), searching ? t('search_empty_text') : t('empty_text'),
                `<button type="button" class="btn btn-primary" data-action="reset">${t('reset_filters')}</button>${state.quick.mineOnly ? `<button type="button" class="btn btn-secondary" data-action="mine">${t('not_only_mine')}</button>` : ''}`))
            + (done ? '' : loadMoreHtml());
        observeSentinel();
        return;
    }

    const groups = Service.groupItemsByDay(result.items, Intl.DateTimeFormat().resolvedOptions().timeZone);
    // «Вы остановились здесь»: before the first item the user could have seen on the last visit.
    const firstOld = state.previousVisit ? result.items.find(item => Date.parse(item.publishedAt) <= state.previousVisit) : null;
    const newer = firstOld ? result.items.filter(item => Date.parse(item.publishedAt) > state.previousVisit).length : 0;
    feed.innerHTML = topHtml(base.items) + groups.map(group => `<section class="news-day">
        <div class="news-day__head"><h2 class="news-day__title">${esc(dayTitle(group.day))}</h2><span class="news-day__count">${group.items.length}</span></div>
        <div class="news-feed">${group.items.map(item => (newer && firstOld?.id === item.id ? resumeHtml(newer) : '') + itemHtml(item)).join('')}</div>
    </section>`).join('') + loadMoreHtml();
    window.scrollTo(0, scrollY);
    observeSentinel();
    observeRead();
    void autoTranslateTitles(result.items.slice(0, 30));
}

// ----- loading -----

let sentinelObserver = null;
function observeSentinel() {
    sentinelObserver?.disconnect();
    const sentinel = document.getElementById('newsSentinel');
    if (!sentinel) return;
    sentinelObserver = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) void loadNextDay();
    }, { rootMargin: '0px 0px 600px 0px' });
    sentinelObserver.observe(sentinel);
}

/** «Прочитанным при прокрутке мимо»: an item whose bottom left the top of the screen. */
let readObserver = null;
function observeRead() {
    readObserver?.disconnect();
    if (state.settings.view.readOn !== 'scroll') return;
    readObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
            const id = entry.target.dataset.key;
            if (!entry.isIntersecting && entry.boundingClientRect.bottom < 0 && !state.read.has(id)) {
                markRead(id);
                entry.target.dataset.read = 'true';
                entry.target.querySelector('.news-unread')?.remove();
            }
        }
    });
    document.querySelectorAll('.news-item').forEach(node => readObserver.observe(node));
}

async function loadNextDay() {
    if (state.loadingMore || state.nextDay >= state.dayCount) return;
    state.loadingMore = true;
    try {
        const { day, items } = await service.getDay(state.nextDay);
        state.days.push({ day, items });
        state.nextDay += 1;
    } catch (error) {
        console.warn('[News] day not loaded', error);
        state.stale = true;
        state.dayCount = state.nextDay; // stop the sentinel until a retry
    } finally {
        state.loadingMore = false;
    }
    render();
}

async function loadFeed() {
    state.phase = 'loading';
    state.stale = false;
    state.days = [];
    state.nextDay = 0;
    render();
    try {
        state.head = await service.getHead();
    } catch (error) {
        if (error?.code === 'news/empty') { state.phase = 'collecting'; render(); return; }
        if (service.head) {
            // Offline with a saved head: show what the browser has.
            // NewsFeedService has no stale mode, so the cached head is treated as fresh here.
            state.head = service.head;
            service.headReadAt = Date.now();
            state.stale = true;
        } else {
            console.warn('[News] feed not loaded', error);
            state.phase = 'error';
            render();
            return;
        }
    }
    state.dayCount = (state.head.days || []).length;
    if (!state.dayCount) { state.phase = 'collecting'; render(); return; }
    try {
        const { day, items } = await service.getDay(0);
        state.days.push({ day, items });
        state.nextDay = 1;
        state.phase = 'ready';
    } catch (error) {
        console.warn('[News] first day not loaded', error);
        state.phase = 'error';
    }
    render();
    if (state.phase === 'ready') {
        chrome.storage.local.set({ [LAST_VISIT_KEY]: { at: Date.now(), previous: state.previousVisit } }).catch(() => {});
    }
}

/** «Моё»: the user's bookmarks (one query), for «Только моё», the list chip and spoilers. */
async function loadMine() {
    if (!state.uid || typeof FavoriteService !== 'function') return;
    try {
        const favorites = await new FavoriteService(firebaseManager).getFavorites(state.uid, 'all', 'createdAt', 'desc', { throwOnError: true });
        state.context = Service.buildMineContext({ favorites, settings: state.settings });
        const allLists = { mine: { lists: { plan_to_watch: true, watching: true, favorite: true, watched: true } } };
        // «Избранное» is the heart (`isFavorite`), not a status of its own.
        const inList = (entry, status) => (status === 'favorite' ? entry.isFavorite === true : entry.status === status);
        state.listContexts = LIST_ORDER.map(status => ({
            status,
            context: Service.buildMineContext({ favorites: favorites.filter(entry => inList(entry, status)), settings: allLists })
        }));
        if (state.phase === 'ready') render();
    } catch (error) {
        console.warn('[News] bookmarks not loaded', error);
    }
}

const SETTINGS_KEY = Service.STORAGE_KEYS.settings;
const sameSettings = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Changes one thing in the saved settings («Вид», a source switch, the item menu, the fold of
 * «Главное»). Starts from the newest stored copy, not this tab's, so a change made in Settings
 * or the panel since this tab read them is kept.
 */
async function updateSettings(mutate) {
    let latest = state.settings;
    try {
        const stored = await chrome.storage.local.get(SETTINGS_KEY);
        if (stored?.[SETTINGS_KEY]) latest = Service.normalizeNewsSettings(stored[SETTINGS_KEY]);
    } catch { /* This tab's copy stands. */ }
    const next = structuredClone(latest);
    mutate(next);
    applySettings(Service.normalizeNewsSettings(next));
    panel.pane?.applyExternal(state.settings);
    try {
        await Service.saveSettings(state.settings, { uid: state.uid, db: firebaseManager?.db || null });
    } catch (error) {
        console.warn('[News] settings not saved to the profile', error);
    }
}

/** New settings for the feed: from «Вид», the panel, another tab or Settings. */
function applySettings(next) {
    if (sameSettings(next, state.settings)) return;
    state.settings = next;
    state.topCollapsed = next.topCollapsed;
    if (state.phase === 'ready' || state.phase === 'empty') render(); else applyView();
}

// ----- the settings panel -----

const panel = { dialog: null, pane: null, opener: null };

function openPanel(opener) {
    const dialog = document.getElementById('newsSettingsPanel');
    if (!dialog || dialog.open) return;
    document.getElementById('newsViewMenu')?.hidePopover?.();
    panel.dialog = dialog;
    panel.opener = opener?.isConnected && !opener.closest('[popover]') ? opener : document.getElementById('newsOpenSettings');
    if (!panel.pane) {
        panel.pane = new NewsSettingsPane({
            root: document.getElementById('newsPanelPane'),
            i18n,
            autosave: true,
            showHeader: false,
            onChange: settings => applySettings(Service.normalizeNewsSettings(settings)),
            getUser: () => firebaseManager?.getCurrentUser?.() || null,
            getDb: () => firebaseManager?.db || null
        });
        void panel.pane.load();
    } else {
        panel.pane.applyExternal(state.settings);
    }
    dialog.showModal();
    document.getElementById('newsPanelClose')?.focus();
}

function closePanel() {
    if (panel.dialog?.open) panel.dialog.close();
}

function bindPanel() {
    const dialog = document.getElementById('newsSettingsPanel');
    if (!dialog) return;
    // A press on the dimmed page outside the panel closes it (the panel fills the dialog box).
    dialog.addEventListener('click', event => {
        if (event.target === dialog) closePanel();
    });
    document.getElementById('newsPanelClose')?.addEventListener('click', closePanel);
    dialog.addEventListener('close', () => {
        void panel.pane?.flush();
        panel.opener?.focus({ preventScroll: true });
    });
}

// ----- actions -----

function itemById(id) {
    return visibleById.get(id) || allItems().find(item => item.id === id) || null;
}

async function openItem(id) {
    const item = itemById(id);
    if (!item) return;
    state.open.add(id);
    state.spoilerShown.add(id);
    if (state.settings.view.readOn === 'open') markRead(id);
    if (item.bodyRef && hasStoredBody(item) && !state.bodies.has(id)) {
        state.bodies.set(id, 'loading');
        renderItem(id);
        try { state.bodies.set(id, await service.getBody(item)); } catch { state.bodies.set(id, null); }
    }
    renderItem(id);
}

function toggleItem(id, { focus = true } = {}) {
    if (state.open.has(id)) {
        state.open.delete(id);
        state.playing.delete(id);
        renderItem(id);
        if (focus) document.querySelector(`.news-item[data-key="${CSS.escape(id)}"] .news-item__toggle`)?.focus({ preventScroll: true });
    } else {
        void openItem(id).then(() => {
            if (focus) document.querySelector(`.news-item[data-key="${CSS.escape(id)}"] [data-action="collapse"]`)?.focus({ preventScroll: true });
        });
    }
}

function closeMenu() {
    const hadMenu = state.menu;
    state.menu = '';
    if (hadMenu) renderItem(hadMenu);
}

function resetQuick() {
    state.quick = { category: 'all', types: new Set(), mineOnly: false, search: '' };
    document.getElementById('newsSearch').value = '';
}

async function handle(target, event) {
    const action = target.dataset.action;
    const id = target.dataset.id;
    switch (action) {
        case 'expand':
            if (event.target.closest('a, .news-menu')) return;
            toggleItem(id);
            break;
        case 'collapse': toggleItem(id); break;
        case 'menu': {
            const previous = state.menu;
            state.menu = previous === id ? '' : id;
            if (previous && previous !== id) renderItem(previous);
            renderItem(id);
            if (state.menu) document.querySelector(`.news-item[data-key="${CSS.escape(id)}"] [role="menuitem"]`)?.focus();
            break;
        }
        case 'open-title': {
            const title = firstTitle(itemById(id) || {});
            if (title) location.href = filmUrl(title);
            break;
        }
        case 'hide-type': {
            const item = itemById(id);
            const type = ((item?.types || []).length ? item.types : ['other'])[0];
            state.menu = '';
            await updateSettings(settings => { settings.types[type] = false; });
            Utils.showToast(t('hidden_type_toast', { type: t(`type_${type}`) }), 'info');
            render();
            break;
        }
        case 'hide-source': {
            const item = itemById(id);
            const sourceId = item?.displaySourceId;
            if (!sourceId) break;
            state.menu = '';
            await updateSettings(settings => { settings.sources[sourceId] = false; });
            Utils.showToast(t('hidden_source_toast', { source: sourceOf(sourceId).name }), 'info');
            render();
            break;
        }
        case 'toggle-read':
            markRead(id, !state.read.has(id));
            state.menu = '';
            renderItem(id);
            break;
        case 'play':
            state.playing.add(id);
            renderItem(id);
            break;
        case 'translate': {
            const item = itemById(id);
            if (!item) break;
            const known = state.translations.get(id);
            const fits = fitsTranslation(known, item);
            if (shownTranslation(item)) {
                state.showOriginal.add(id);
                renderItem(id);
            } else if (fits && (known.body || (!Array.isArray(state.bodies.get(id)) && known.summary))) {
                state.showOriginal.delete(id);
                renderItem(id);
            } else {
                await translateItem(item, { withBody: true });
            }
            break;
        }
        case 'goto':
            if (!state.open.has(id)) await openItem(id);
            document.querySelector(`.news-item[data-key="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' });
            break;
        case 'top-fold':
            state.topCollapsed = !state.topCollapsed;
            render();
            document.querySelector('[data-action="top-fold"]')?.focus({ preventScroll: true });
            await updateSettings(settings => { settings.topCollapsed = state.topCollapsed; });
            break;
        case 'category': state.quick.category = target.dataset.category; render(); break;
        case 'type': {
            const type = target.dataset.type;
            if (state.quick.types.has(type)) state.quick.types.delete(type); else state.quick.types.add(type);
            render();
            break;
        }
        case 'types-clear': state.quick.types.clear(); render(); break;
        case 'mine': state.quick.mineOnly = !state.quick.mineOnly; render(); break;
        case 'sources-more': state.sourcesOpen = !state.sourcesOpen; render(); break;
        case 'reset':
            resetQuick();
            render();
            break;
        case 'view-set': {
            const { viewKey, value } = target.dataset;
            await updateSettings(settings => { settings.view[viewKey] = value; });
            break;
        }
        case 'mark-all':
            for (const item of visibleById.values()) markRead(item.id);
            render();
            break;
        case 'retry': await loadFeed(); break;
        case 'settings': openPanel(target); break;
        case 'sign-in': window.navigation?.showAuthModal?.('login'); break;
        default: break;
    }
}

/** The head's buttons: their icons and words come from code (they follow the language). */
function renderTools() {
    const search = document.getElementById('newsSearch');
    search.setAttribute('aria-label', t('search_placeholder'));
    search.placeholder = t('search_placeholder');
    document.getElementById('newsSearchIcon').innerHTML = icon('SEARCH');
    const view = document.getElementById('newsViewBtn');
    view.innerHTML = `${icon('GRID')}${esc(t('view_button'))}`;
    const markAll = document.getElementById('newsMarkAll');
    markAll.dataset.action = 'mark-all';
    markAll.innerHTML = `${icon('CHECK')}${esc(t('mark_all_read'))}`;
    const settings = document.getElementById('newsOpenSettings');
    settings.dataset.action = 'settings';
    settings.innerHTML = icon('SLIDERS');
    settings.title = t('settings');
    document.getElementById('newsViewMenu').setAttribute('aria-label', t('view_menu'));
    const close = document.getElementById('newsPanelClose');
    if (close) {
        close.innerHTML = icon('CLOSE');
        close.setAttribute('aria-label', t('panel_close'));
        close.title = t('panel_close');
    }
}

function bindEvents() {
    const page = document.getElementById('newsPage');
    page.addEventListener('click', event => {
        const target = event.target.closest('[data-action]');
        if (state.menu && !event.target.closest('.news-menu') && target?.dataset.action !== 'menu') closeMenu();
        if (!target || target.disabled) return;
        void handle(target, event);
    });
    // «Показывать анонс» in «Вид», and a source switch in the left column: saved at once.
    page.addEventListener('change', event => {
        if (event.target.matches('input[data-view-summary]')) {
            const checked = event.target.checked;
            void updateSettings(settings => { settings.view.summary = checked; });
            return;
        }
        const input = event.target.closest('input[data-source]');
        if (!input) return;
        const id = input.dataset.source;
        void updateSettings(settings => {
            if (input.checked) delete settings.sources[id];
            else settings.sources[id] = false;
        });
    });
    // Search over the loaded days, as you type.
    let typing = 0;
    const search = document.getElementById('newsSearch');
    search.addEventListener('input', () => {
        clearTimeout(typing);
        typing = setTimeout(() => {
            state.quick.search = search.value;
            if (state.phase === 'ready') render();
        }, 150);
    });
    const viewButton = document.getElementById('newsViewBtn');
    document.getElementById('newsViewMenu').addEventListener('toggle', event => {
        viewButton.setAttribute('aria-expanded', String(event.newState === 'open'));
    });
    // A picture that fails to load falls back to the TMDB still, then to the no-picture row.
    page.addEventListener('error', event => {
        const image = event.target;
        if (!(image instanceof HTMLImageElement)) return;
        const src = image.getAttribute('src');
        if (!src || state.brokenImages.has(src)) return;
        state.brokenImages.add(src);
        const id = image.closest('.news-item')?.dataset.key;
        if (id) renderItem(id);
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && state.menu) {
            const menuId = state.menu;
            closeMenu();
            document.querySelector(`.news-item[data-key="${CSS.escape(menuId)}"] [data-action="menu"]`)?.focus();
            return;
        }
        if (document.getElementById('newsSettingsPanel')?.open || document.querySelector('#newsViewMenu:popover-open')) return;
        if (event.target.closest?.('input, textarea, select, [contenteditable="true"]') || event.ctrlKey || event.metaKey || event.altKey) return;
        const key = event.key.toLowerCase();
        if (!['j', 'k', 'o', 'm'].includes(key) || state.phase !== 'ready') return;
        const keys = [...document.querySelectorAll('.news-item')].map(node => node.dataset.key);
        if (!keys.length) return;
        event.preventDefault();
        if (key === 'j' || key === 'k') {
            const index = keys.indexOf(state.current);
            const next = keys[Math.max(0, Math.min(keys.length - 1, index < 0 ? 0 : index + (key === 'j' ? 1 : -1)))];
            const previous = state.current;
            state.current = next;
            if (previous) document.querySelector(`.news-item[data-key="${CSS.escape(previous)}"]`)?.removeAttribute('data-current');
            const node = document.querySelector(`.news-item[data-key="${CSS.escape(next)}"]`);
            node?.setAttribute('data-current', 'true');
            node?.scrollIntoView({ block: 'nearest' });
        } else if (key === 'o' && state.current) {
            toggleItem(state.current, { focus: false });
        } else if (key === 'm' && state.current) {
            markRead(state.current, !state.read.has(state.current));
            renderItem(state.current);
        }
    });
}

function ensureNavigation() {
    if (window.navigation && typeof window.navigation.setActivePage === 'function') {
        window.navigation.setActivePage('news');
        return;
    }
    if (typeof Navigation !== 'undefined') window.navigation = new Navigation('news');
}

async function waitForUser() {
    const manager = typeof firebaseManager === 'undefined' ? null : firebaseManager;
    if (!manager) return null;
    try { await manager.waitForAuthReady?.(AUTH_TIMEOUT_MS); } catch { /* Answered below. */ }
    return manager.getCurrentUser?.() || null;
}

async function start() {
    await i18n.init();
    i18n.translatePage();
    document.title = t('page_title');
    ensureNavigation();
    renderTools();
    bindEvents();
    bindPanel();
    render();
    await loadLocalState();
    // Settings saved in Settings, the panel, another «Новости» tab or by the profile sync.
    chrome.storage.onChanged.addListener((changes, area) => {
        const change = changes[SETTINGS_KEY];
        if (area !== 'local' || !change || !state.uid) return;
        const next = Service.normalizeNewsSettings(change.newValue);
        applySettings(next);
        panel.pane?.applyExternal(next);
    });
    const user = await waitForUser();
    state.uid = user?.uid || null;
    if (!state.uid) {
        state.phase = 'signed-out';
        render();
    } else {
        state.settings = await Service.loadSettings({ uid: state.uid, db: firebaseManager?.db || null });
        state.topCollapsed = state.settings.topCollapsed;
        state.quick.mineOnly = state.settings.mine.openWithMineOnly;
        void loadMine();
        await loadFeed();
    }
    window.addEventListener('authStateChanged', event => {
        const uid = event.detail?.user?.uid || null;
        if (uid === state.uid) return;
        location.reload();
    });
    i18n.onLocaleChange?.(() => {
        document.title = t('page_title');
        renderTools();
        render();
    });
}

start();
