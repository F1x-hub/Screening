import { i18n } from '../../shared/i18n/I18n.js';
import { intl } from '../../shared/utils/intl.js';
import { nextPicture, repaint, repaintRow, repaintRows } from '../../shared/utils/repaint.js';
import { NewsSettingsPane } from '../settings/NewsSettingsPane.js';
import { articleSupported, fetchArticle, joinBlock, splitBlock } from './newsArticle.js';
import { asideReason, buildIssue, groupStories, issueOrder } from './newsIssue.js';

/**
 * «Новости»: film, TV and anime news in two views. «Выпуск» (newsIssue.js) puts the last day
 * together: the main news, stories of one film or series, trailers, dates, short news, anime, and a
 * fold with what stayed out of it. «Лента» is everything in order, by days, loaded as the end nears;
 * a search always answers with it. A press on any news opens it in the middle of the window
 * (picture or trailer, the whole article, the film, how its story went, every outlet, translation);
 * the arrows there go on to the next one.
 * NewsFeedService owns reading, caching and filtering; this file only draws and keeps the
 * page's own state: the quick filters and the search (they never change the saved settings),
 * the read marks and the time of the last visit, both in chrome.storage.local. Everything
 * saved is in one place, the settings panel (NewsSettingsPane, the same pane as Settings →
 * «Новости»); the item menu and the choice of the view save at once too. Settings
 * saved anywhere reach an open tab through chrome.storage.onChanged.
 */

const LAST_VISIT_KEY = 'news_last_visit_v1';
const READ_KEY = 'news_read_v1';
const READ_LIMIT = 3000;
// A reopen within this time continues the same visit, so a reload keeps the «new» mark.
const VISIT_GAP_MS = 30 * 60 * 1000;
const TMDB_IMAGE = 'https://image.tmdb.org/t/p/';
// Quick type choices; «Продление» also catches «Закрытие».
const QUICK_TYPES = ['trailer', 'casting', 'release_date', 'renewal', 'box_office', 'review', 'festival', 'rumor'];
const LIST_ORDER = ['watching', 'plan_to_watch', 'favorite', 'watched'];
// Days read at once: an issue tells how a story went, not only its last day.
const OPEN_DAYS = 3;
// A narrower picture would blur across the lead's card.
const LARGE_PICTURE_MIN = 480;
const STORY_LINE = 5;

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
    reads: 0, // grows with every new list of days, so a day asked for an older one is dropped
    settings: Service.normalizeNewsSettings(null),
    quick: { category: 'all', types: new Set(), mineOnly: false, search: '' },
    context: null,
    listContexts: [],
    uid: null,
    read: new Set(),
    previousVisit: 0,
    reading: '', // id of the news in the open-news dialog
    playing: '', // id of the news whose video runs there
    menu: '', // 'row:id' or 'reader:id'
    current: '',
    spoilerShown: new Set(),
    bodies: new Map(),
    articles: new Map(), // id -> { url, loading, paragraphs }: the article read from the outlet's page
    brokenImages: new Set(),
    smallImages: new Set(),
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
    const form = intl('PluralRules', localeTag()).select(n);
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
    return intl('DateTimeFormat', localeTag(), { hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
}

function timeAgo(iso) {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return '';
    if (Date.now() - at < 12 * 3600000) return i18n.formatRelativeTime(at);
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
    const text = intl('DateTimeFormat', localeTag(), { weekday: 'long', day: 'numeric', month: 'long' }).format(value);
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function dayShort(day) {
    const [year, month, date] = day.split('-').map(Number);
    return intl('DateTimeFormat', localeTag(), { day: 'numeric', month: 'long' }).format(new Date(year, month - 1, date));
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
    const isBlurred = size === 'large' && state.smallImages.has(own);
    // Some outlets name their own icon as the picture of a news without one.
    if (own && /^https:\/\//.test(own) && !/favicon/i.test(own) && !state.brokenImages.has(own) && !isBlurred) return { kind: 'own', src: own };
    const title = firstTitle(item);
    if (title?.backdropPath) {
        const src = `${TMDB_IMAGE}${size === 'large' ? 'w780' : 'w300'}${title.backdropPath}`;
        if (!state.brokenImages.has(src)) return { kind: 'tmdb', src };
    }
    return { kind: 'none' };
}

/** «Картинки» in the settings: all, in the feed only news several outlets told, or none. */
function thumbOf(item, size = 'small') {
    const images = state.settings.view.images;
    if (images === 'none' || (images === 'top' && view() === 'feed' && (item.visibleOutletCount || 1) < 2)) return { kind: 'none' };
    return picture(item, size);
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

// ----- filtering, search, views -----

const allItems = () => state.days.flatMap(day => day.items);

const foldText = value => String(value || '').toLocaleLowerCase().replaceAll('ё', 'е');
const searchWords = query => foldText(query).split(/\s+/).filter(Boolean);
const isSearching = () => searchWords(state.quick.search).length > 0;

/** 'issue' or 'feed': the saved choice, but a search is answered by the feed. */
const view = () => (isSearching() ? 'feed' : state.settings.view.layout);

/** The kinds of news are the feed's own filter: an issue is sorted by them already. */
function quickFilter() {
    const types = view() === 'feed' ? [...state.quick.types] : [];
    if (types.includes('renewal')) types.push('cancellation');
    return { category: state.quick.category, types, mineOnly: state.quick.mineOnly, search: state.quick.search };
}

/** Search over what the item shows: headline, teaser (and their translation), outlets, titles, the story. */
function matchesSearch(item, words) {
    const translated = state.translations.get(item.id);
    const text = foldText([
        itemTitle(item), item.title, itemSummary(item), translated?.title, translated?.summary, item.ru?.title, item.ru?.text,
        item.story?.name, item.story?.nameRu,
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

const quickActive = () => state.quick.category !== 'all' || state.quick.mineOnly || isSearching() || (view() === 'feed' && state.quick.types.size > 0);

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

/** The Russian headline and digest the collector had written (functions/newsDigest.js). */
const serverTranslation = item => (uiLang() === 'ru' && item.ru?.title
    ? { from: itemLang(item), to: 'ru', sourceId: item.displaySourceId, title: item.ru.title, summary: item.ru.text || '', server: true }
    : null);

async function translateItem(item, { withBody = false, quiet = false } = {}) {
    if (state.translating.has(item.id)) return;
    state.translating.add(item.id);
    if (!quiet) renderItem(item.id);
    try {
        const from = itemLang(item);
        const to = uiLang();
        if ((await translator.availability(from, to)) === 'unavailable') throw new Error('unavailable');
        const known = state.translations.get(item.id);
        // A translation into another language, or of another outlet's copy, starts over.
        const entry = fitsTranslation(known, item) ? known : serverTranslation(item) || { from, to, sourceId: item.displaySourceId };
        const summary = itemSummary(item);
        entry.title ||= await translator.text(itemTitle(item), from, to);
        if (summary && (withBody || state.settings.translation.summaries || state.reading === item.id)) entry.summary ||= await translator.text(summary, from, to);
        const body = articleText(item)?.paragraphs;
        if (withBody && body && !entry.body) entry.body = await Promise.all(body.map(async block => {
            // The marks of a heading, a quote and a list item stay outside the translated text.
            const { kind, text } = splitBlock(block);
            return joinBlock(kind, await translator.text(text, from, to));
        }));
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
    return fitsTranslation(entry, item) ? entry : serverTranslation(item);
}

/** Nothing the open news shows is left in the outlet's language. */
const isWholeTranslation = (entry, item) => Boolean(entry?.title) && Boolean(articleText(item) ? entry.body : entry.summary || !itemSummary(item));

/** «Автоперевод заголовков»: only while the model is already on the device; never starts a download by itself. */
async function autoTranslateTitles(items) {
    if (state.settings.translation.mode !== 'auto_titles') return;
    const ready = new Map();
    for (const item of items) {
        if (!item || !translationWanted(item) || shownTranslation(item)?.title || state.showOriginal.has(item.id)) continue;
        const from = itemLang(item);
        if (!ready.has(from)) ready.set(from, (await translator.availability(from)) === 'available');
        if (ready.get(from)) await translateItem(item, { quiet: true });
    }
}

// ----- parts of a news item -----

const itemType = item => ((item.types || []).length ? item.types : ['other'])[0];
const spoilerHidden = item => item.spoilerHidden && !state.spoilerShown.has(item.id);
const storyName = story => (i18n.currentLocale === 'ru' && story.nameRu) || story.name || story.nameRu || '';

/** The outlet; its language is named only when it is not the interface's. */
const outlet = item => `<span class="news-source">${esc(sourceOf(item.displaySourceId).name)}${itemLang(item) === uiLang() ? '' : langLabel(itemLang(item))}</span>`;
const timeTag = item => `<time datetime="${esc(itemTime(item))}">${esc(timeAgo(itemTime(item)))}</time>`;
const DOT = '<span class="news-dot" aria-hidden="true"></span>';

function kindTag(item) {
    const kind = itemKind(item);
    return kind === 'blog' || kind === 'promo' ? `<span class="news-tag--kind">${icon(kind === 'blog' ? 'PEN' : 'FLAG', 12)}${esc(t(`kind_${kind}`))}</span>` : '';
}

function headline(item) {
    if (spoilerHidden(item)) return `<span class="news-spoiler__title">${esc(t('spoiler_title', { title: titleName(firstTitle(item)) || sourceOf(item.displaySourceId).name }))}</span>`;
    const translated = shownTranslation(item);
    return translated?.title
        ? `<span lang="${translated.to}">${esc(translated.title)}</span>`
        : `<span lang="${itemLang(item)}">${esc(itemTitle(item))}</span>`;
}

/** The teaser as a paragraph, or nothing: the digest or its translation, else the outlet's own. */
function teaser(item, className) {
    if (spoilerHidden(item)) return '';
    const translated = shownTranslation(item);
    const ownDigest = uiLang() === 'ru' && itemLang(item) === 'ru' && item.ru?.text;
    const text = translated?.summary || ownDigest || itemSummary(item);
    return text ? `<p class="${className}" lang="${translated?.summary ? translated.to : itemLang(item)}">${esc(text)}</p>` : '';
}

/** The headline as the button that opens it for reading. */
const opener = (item, extra = '') => `<button type="button" class="news-hit" data-action="read" data-id="${esc(item.id)}"${extra}>${headline(item)}</button>`;

/** What every news on the page carries: its id for the keys, the read mark, the keyboard's place. */
const cardAttributes = item => ` data-no-frost data-card="${esc(item.id)}" data-read="${state.read.has(item.id)}"${state.current === item.id ? ' data-current="true"' : ''}${spoilerHidden(item) ? ' data-spoiler="hidden"' : ''}`;

/** The picture with what lies on it: where a still is from, the play mark, the spoiler veil. */
function thumb(item, size = 'small') {
    const pic = thumbOf(item, size);
    if (pic.kind === 'none') return '';
    const isHidden = spoilerHidden(item);
    return `<span class="news-thumb"><img src="${esc(pic.src)}" alt=""${size === 'large' ? ' data-large' : ' loading="lazy"'} decoding="async">
        ${pic.kind === 'tmdb' && !isHidden ? `<span class="news-thumb__label">${t('tmdb_still')}</span>` : ''}
        ${videoOf(item) && !isHidden ? `<span class="news-play">${icon('PLAY', 18)}</span>` : ''}
        ${isHidden ? `<span class="news-spoiler">${icon('EYE_OFF', 18)}<span>${t('spoiler_short')}</span></span>` : ''}
    </span>`;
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

/** The item's menu: the title's card, three ways to see less of such news, the read mark. */
function menu(item, place) {
    const open = state.menu === `${place}:${item.id}`;
    const title = firstTitle(item);
    const type = itemType(item);
    const entry = (action, iconName, label, note) => `<button type="button" role="menuitem" data-action="${action}" data-id="${esc(item.id)}">${icon(iconName)}<span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span></button>`;
    return `<span class="news-menu" data-open="${open}">
        <button type="button" class="icon-btn icon-btn--sm" data-action="menu" data-place="${place}" data-id="${esc(item.id)}" aria-expanded="${open}" aria-haspopup="menu" aria-label="${esc(t('menu'))}" title="${esc(t('menu'))}">${icon('MORE_VERTICAL')}</button>
        <span class="news-menu__list popover-surface" role="menu"${open ? '' : ' hidden'}>
            ${title?.tmdbId ? entry('open-title', 'FILM', t('menu_title', { title: titleName(title) }), t('menu_title_note')) : ''}
            ${title?.tmdbId ? entry('hide-title', 'EYE_OFF', t('menu_hide_title', { title: titleName(title) }), t('menu_hide_title_note')) : ''}
            ${entry('hide-type', 'EYE_OFF', t('menu_hide_type'), t(`type_${type === 'cancellation' ? 'renewal' : type}`))}
            ${entry('hide-source', 'CLOSE', t('menu_hide_source'), sourceOf(item.displaySourceId).name)}
            ${entry('toggle-read', 'CHECK', state.read.has(item.id) ? t('menu_mark_unread') : t('menu_mark_read'), '')}
        </span>
    </span>`;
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
    if (video && state.playing === item.id) {
        if (video.file) {
            return `<div class="news-hero news-hero--video"><video src="${esc(video.file)}"${pic.kind === 'none' ? '' : ` poster="${esc(pic.src)}"`} controls autoplay playsinline preload="metadata" aria-label="${esc(label)}"></video></div>`;
        }
        if (typeof PlayerConfig !== 'undefined') {
            return `<div class="news-hero news-hero--video"><iframe src="${esc(PlayerConfig.buildYouTubePlayerUrl(video.youtubeId))}" title="${esc(label)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
        }
    }
    if (pic.kind === 'none' && !video?.file) return '';
    return `<div class="news-hero${video ? ' news-hero--video' : ' news-hero--picture'}">
        ${pic.kind === 'none' ? '' : `<img src="${esc(pic.src)}" alt="" decoding="async">`}
        ${video ? `<button type="button" class="news-play" data-action="play" data-id="${esc(item.id)}" aria-label="${esc(t(isTrailer ? 'play_trailer' : 'play_video'))}">${icon('PLAY', 32)}</button><span class="news-hero__caption">${label}</span>` : ''}
        ${pic.kind === 'tmdb' ? `<span class="news-hero__caption">${esc(t('tmdb_caption', { title: titleName(firstTitle(item)) }))}</span>` : ''}
    </div>`;
}

/**
 * The article text to show: the one read from the outlet's page (when it said more than the
 * stored one), else the stored text of the main publication, else null (the teaser is shown).
 */
function articleText(item) {
    const page = state.articles.get(item.id);
    if (page?.url === item.displayUrl && page.paragraphs?.length) return { paragraphs: page.paragraphs, from: 'page' };
    const body = hasStoredBody(item) ? state.bodies.get(item.id) : null;
    if (Array.isArray(body) && body.length) return { paragraphs: body, from: item.bodySource === 'page' ? 'page' : 'rss' };
    return null;
}

/** Blocks of an article as paragraphs, headings, quotes and lists (newsArticle.js marks them). */
function blocksHtml(blocks) {
    let html = '';
    let list = [];
    const flush = () => {
        if (list.length) html += `<ul>${list.map(text => `<li>${esc(text)}</li>`).join('')}</ul>`;
        list = [];
    };
    for (const block of blocks) {
        const { kind, text } = splitBlock(block);
        if (kind === 'item') { list.push(text); continue; }
        flush();
        if (kind === 'heading') html += `<h4>${esc(text)}</h4>`;
        else if (kind === 'quote') html += `<blockquote>${esc(text)}</blockquote>`;
        else html += `<p>${esc(text)}</p>`;
    }
    flush();
    return html;
}

const siteLabel = item => (/^https:\/\/(?:www\.)?youtube\.com\//.test(item.displayUrl || '') ? t('open_youtube') : t('open_site'));

/** «Как развивалось»: every loaded news of the same film or series, newest first. */
function storyLine(item) {
    const story = item.story && stories.get(item.story.key);
    const shown = story ? [item, ...story.items.filter(entry => entry !== item).slice(0, STORY_LINE - 1)] : [];
    if (shown.length < 2) return '';
    shown.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
    return `<section class="news-reader__story" aria-labelledby="newsStoryTitle">
        <h3 id="newsStoryTitle">${esc(t('story_title'))}</h3>
        <ol class="news-line">${shown.map(entry => `<li${entry === item ? ' aria-current="true"' : ''}>${entry === item ? headline(entry) : opener(entry)}<small>${outlet(entry)}, ${timeTag(entry)}</small></li>`).join('')}</ol>
        ${story.items.length > shown.length ? `<button type="button" class="news-linkbtn" data-action="story-all" data-id="${esc(item.id)}">${esc(t('story_all', { n: story.items.length }))}</button>` : ''}
    </section>`;
}

/** Where the open news stands among those on the page; -1 for one the page does not list. */
function readingPlace(item) {
    const at = order.indexOf(item.id);
    if (at >= 0 || !item.story) return at;
    // Opened from «Как развивалось»: its story's place.
    return order.findIndex(id => visibleById.get(id)?.story?.key === item.story.key);
}

/** The news after this one, at the end of the text: reading goes on without a way back to the top. */
function nextNews(place) {
    const next = place >= 0 && itemById(order[place + 1]);
    if (!next) return '';
    return `<button type="button" class="news-next" data-action="reader-step" data-step="1">
        <span class="news-next__text"><small>${esc(t('reader_next'))}</small><span class="news-next__title">${headline(next)}</span></span>
        ${thumb(next)}${icon('ARROW_RIGHT', 20)}</button>`;
}

/**
 * The open news: a page of its own in the middle of the window, the arrows beside it. The article is
 * keyed by the item, so another news comes with its own picture, and a running trailer plays on while
 * the same one is drawn again.
 */
function readerHtml(item) {
    const translated = shownTranslation(item);
    const text = articleText(item);
    const loadingBody = (hasStoredBody(item) && state.bodies.get(item.id) === 'loading') || Boolean(state.articles.get(item.id)?.loading);
    const paragraphs = translated?.body || text?.paragraphs || null;
    const source = sourceOf(item.displaySourceId).name;
    const also = item.visibleAlso || [];
    const busy = state.translating.has(item.id);
    const isWhole = isWholeTranslation(translated, item);
    const id = esc(item.id);
    const place = readingPlace(item);
    const type = itemType(item);
    let note;
    if (loadingBody) {
        note = `<div class="news-reader__loading" role="status"><span></span><span></span><span></span><p>${esc(t('text_loading', { source }))}</p></div>`;
    } else if (paragraphs) {
        note = `<p class="news-reader__src">${esc(t(text?.from === 'page' ? 'text_from_page' : 'text_from_rss', { source }))}</p>`;
    } else {
        note = `<div class="news-reader__short">${icon('DOCUMENT', 20)}<p>${esc(t(itemSummary(item) ? 'summary_only' : 'headline_only', { source }))}</p>
            <a href="${esc(item.displayUrl)}" class="btn btn-primary btn-sm" target="_blank" rel="noopener noreferrer">${icon('EXTERNAL')}${esc(t('read_on_site'))}</a></div>`;
    }
    const step = (by, label, name, isOn) => `<button type="button" class="news-reader__step" data-key="step${by}" data-action="reader-step" data-step="${by}" title="${esc(t(label))}" aria-label="${esc(t(label))}"${isOn ? '' : ' disabled'}>${icon(name, 24)}</button>`;
    return `<div class="news-reader__page" data-key="page">
        <div class="news-reader__bar">
            <span class="news-reader__place">${place >= 0 ? esc(t('reader_place', { n: place + 1, total: order.length })) : ''}</span>
            <span class="news-reader__tools">
                ${translationWanted(item) ? `<button type="button" class="btn btn-ghost btn-sm${busy ? ' btn--pending' : ''}" data-action="translate" data-id="${id}"${busy ? ' disabled aria-busy="true"' : ''}>${icon('GLOBE')}<span>${esc(t(isWhole ? 'original' : 'translate'))}</span></button>` : ''}
                <a href="${esc(item.displayUrl)}" class="icon-btn" target="_blank" rel="noopener noreferrer" title="${esc(siteLabel(item))}" aria-label="${esc(siteLabel(item))}">${icon('EXTERNAL')}</a>
                ${menu(item, 'reader')}
                <button type="button" class="icon-btn" data-action="reader-close" title="${esc(t('reader_close'))}" aria-label="${esc(t('reader_close'))}">${icon('CLOSE')}</button>
            </span>
        </div>
        <article class="news-reader__body" data-key="${id}" tabindex="-1">
            <h2 class="news-reader__title" id="newsReaderTitle">${headline(item)}</h2>
            <div class="news-meta">${outlet(item)}${DOT}${timeTag(item)}${type === 'other' ? '' : `${DOT}<span>${esc(t(`one_${type}`))}</span>`}${kindTag(item)}</div>
            ${hero(item)}
            <div class="news-reader__text" lang="${translated?.body ? translated.to : itemLang(item)}">
                ${paragraphs ? `${item.ru?.text ? teaser(item, 'news-reader__digest') : ''}${blocksHtml(paragraphs)}` : teaser(item, 'news-reader__digest')}
            </div>
            ${translated?.server ? `<p class="news-reader__src">${esc(t('ai_note', { source, title: itemTitle(item) }))}</p>` : ''}
            ${translated && (translated.body || !translated.server) ? `<p class="news-reader__src">${esc(t(`translated_note_${translated.from}`))}</p>` : ''}
            ${note}
            ${film(item)}
            ${also.length ? `<div class="news-outlets">
                <div class="news-outlets__head">${esc(plural('outlets_head', also.length))}</div>
                ${also.map(entry => `<a href="${esc(entry.url)}" target="_blank" rel="noopener noreferrer">${sourceMark(entry.sourceId)}<span>${esc(sourceOf(entry.sourceId).name)}${langLabel(entryLang(entry))}</span><small>${esc(timeAgo(entry.publishedAt))}</small>${icon('EXTERNAL')}</a>`).join('')}
            </div>` : ''}
            ${storyLine(item)}
            ${nextNews(place)}
        </article>
    </div>
    ${step(-1, 'reader_prev', 'ARROW_LEFT', place > 0)}
    ${step(1, 'reader_next', 'ARROW_RIGHT', place >= 0 && place < order.length - 1)}`;
}

// ----- «Выпуск» -----

/** «21 публикация из 9 изданий, последняя вчера, 19:25» of a story, or the outlet and the time. */
function weight(item, issue) {
    const story = item.story && issue.allStories.get(item.story.key);
    const publications = story?.publications || 1 + (item.visibleAlso?.length || 0);
    const outlets = story?.outlets || publications;
    return publications < 2
        ? `${outlet(item)}, ${timeTag(item)}`
        : esc(t('story_weight', { publications: plural('publications', publications), outlets: plural('from_outlets', outlets), time: timeAgo(new Date(story?.last || Date.parse(item.publishedAt)).toISOString()) }));
}

/** News of one story under its card, the newest first. */
const eventLine = items => `<ol class="news-line">${items.map(item => `<li data-read="${state.read.has(item.id)}">${opener(item)}<small>${timeTag(item)}</small></li>`).join('')}</ol>`;

function frontCard(item, issue, isLead) {
    return `<article class="panel news-front__card${isLead ? ' news-front__card--lead' : ''}" data-key="front-${esc(item.id)}"${cardAttributes(item)}>
        ${thumb(item, 'large')}
        <div class="news-front__text">
            <div><h2 class="news-front__title">${opener(item)}</h2>
            ${isLead ? teaser(item, 'news-front__teaser') : ''}
            <p class="news-front__meta">${weight(item, issue)}</p></div>
            ${isLead && issue.leadMore.length ? eventLine(issue.leadMore) : ''}
        </div>
    </article>`;
}

function storyCard(story) {
    const title = story.items.map(firstTitle).find(entry => entry?.posterPath) || null;
    const [newest] = story.items;
    const poster = title && `${TMDB_IMAGE}w154${title.posterPath}`;
    // No poster (a film TMDB does not know, a festival): the picture of its news.
    const src = poster && !state.brokenImages.has(poster) ? poster : story.items.map(item => (spoilerHidden(item) ? null : picture(item, 'small').src)).find(Boolean);
    const pic = state.settings.view.images === 'none' ? '' : src
        ? `<img src="${esc(src)}" alt="" loading="lazy">` : `<span class="news-story__noposter" aria-hidden="true">${icon('FILM', 20)}</span>`;
    return `<article class="panel news-story" data-key="story-${esc(story.key)}"${cardAttributes(newest)}>
        <div class="news-story__head">${pic}<div>
            <h3><button type="button" class="news-hit" data-action="read" data-id="${esc(newest.id)}">${esc(title ? titleName(title) : storyName(story))}</button></h3>
            <p>${esc(plural('publications', story.publications))}</p></div></div>
        ${eventLine(story.items.slice(0, 3))}
    </article>`;
}

/** A row of pictures to scroll sideways: trailers play as soon as the panel opens. */
const shelf = (items, { plays = false } = {}) => `<div class="news-shelf">${items.map(item => `<article class="news-shelf__card" data-key="${esc(item.id)}"${cardAttributes(item)}>
        ${thumb(item)}
        <h3>${opener(item, plays ? ' data-play' : '')}</h3>
        <p>${outlet(item)}, ${timeTag(item)}</p>
    </article>`).join('')}</div>`;

/** «14 января», with the year when it is another one; «апрель 2027» when only the month is known. */
function eventDate(value) {
    const [year, month, date] = value.split('-').map(Number);
    const options = !date ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'long', ...(year === new Date().getFullYear() ? {} : { year: 'numeric' }) };
    return intl('DateTimeFormat', localeTag(), options).format(new Date(year, month - 1, date || 1)).replace(/ г\.$/, '');
}

function dateRow(item) {
    const title = firstTitle(item);
    const name = title ? titleName(title) : item.story ? storyName(item.story) : '';
    const what = uiLang() === 'ru' ? item.event.what : '';
    return `<li class="panel news-dates__row" data-key="${esc(item.id)}"${cardAttributes(item)}>
        <time datetime="${esc(item.event.date)}">${esc(eventDate(item.event.date))}</time>
        <div>${name ? `<strong>${esc(name)}</strong>` : ''}<p>${what && !spoilerHidden(item) ? opener({ ...item, displayTitle: what, displayLang: 'ru' }) : opener(item)}</p></div>
        ${title?.tmdbId ? `<a href="${esc(filmUrl(title))}" class="icon-btn icon-btn--sm" title="${esc(t('menu_title', { title: name }))}" aria-label="${esc(t('menu_title', { title: name }))}">${icon('CHEVRON_RIGHT')}</a>` : ''}
    </li>`;
}

/** A short news with its picture: the headline, then whose it is and when. */
const briefCard = item => `<li class="news-brief__card" data-key="${esc(item.id)}"${cardAttributes(item)}>${thumb(item)}<div>${opener(item)}<small>${outlet(item)}, ${timeTag(item)}</small></div></li>`;

const briefRow = item => `<li class="news-brief__row" data-key="${esc(item.id)}"${cardAttributes(item)}><time datetime="${esc(itemTime(item))}">${esc(clockTime(Date.parse(itemTime(item))))}</time>${opener(item)}<small>${outlet(item)}</small></li>`;

function asideHtml(issue) {
    const hidden = issue.aside.reduce((sum, group) => sum + group.items.length, 0);
    if (!hidden) return '';
    return `<details class="news-aside" data-key="aside"${asideOpen ? ' open' : ''}>
        <summary>${icon('CHEVRON_DOWN')}<span>${esc(t('aside_title', { n: hidden, total: issue.freshCount }))}</span></summary>
        ${issue.aside.map(({ reason, items }) => `<h3>${esc(t(`aside_${reason}`))}: ${items.length}</h3><ul class="news-brief">${items.map(briefRow).join('')}</ul>`).join('')}
    </details>`;
}
let asideOpen = false;

function issueHtml(issue) {
    const section = (key, title, note, body) => `<section class="news-section" data-key="${key}" aria-labelledby="newsSection-${key}">
        <div class="section-header"><h2 id="newsSection-${key}">${esc(t(title))}</h2>${note ? `<p>${esc(t(note))}</p>` : ''}</div>${body}</section>`;
    const aside = asideHtml(issue);
    const dates = issue.dates.length ? section('dates', 'section_dates', '', `<ul class="news-cells news-dates">${issue.dates.map(dateRow).join('')}</ul>`) : '';
    const brief = issue.brief.length || aside ? section('brief', 'section_brief', '', `<div class="panel news-brief-panel">
        ${issue.brief.length ? `<ul class="news-brief news-brief--cards">${issue.brief.map(briefCard).join('')}</ul>` : `<p class="news-brief__none">${esc(t('brief_none'))}</p>`}
        <button type="button" class="news-brief__more" data-action="view" data-view="feed">${esc(issue.more ? t('more_in_feed', { n: issue.more }) : t('whole_feed'))}${icon('ARROW_RIGHT')}</button>
        ${aside}</div>`) : '';
    return `${issue.lead ? `<div class="news-front" data-key="front" data-sides="${issue.sides.length}">
            ${frontCard(issue.lead, issue, true)}
            ${issue.sides.length ? `<div class="news-front__sides" data-key="sides">${issue.sides.map(item => frontCard(item, issue, false)).join('')}</div>` : ''}
        </div>` : ''}
        ${issue.stories.length ? section('stories', 'section_stories', 'section_stories_note', `<div class="news-cells">${issue.stories.map(storyCard).join('')}</div>`) : ''}
        ${issue.trailers.length ? section('trailers', 'section_trailers', '', shelf(issue.trailers, { plays: true })) : ''}
        ${dates}${brief}
        ${issue.anime.length ? section('anime', 'section_anime', '', shelf(issue.anime)) : ''}
        <p class="news-keys" data-key="keys">${esc(t('keys_hint'))}</p>`;
}

// ----- «Лента» -----

/** One line of the feed: the time, the picture, the headline with its teaser, whose news it is. */
function itemHtml(item) {
    const also = item.visibleAlso?.length || 0;
    const type = itemType(item);
    const about = titleName(firstTitle(item)) || (item.story ? storyName(item.story) : '');
    const subject = about && !spoilerHidden(item) ? about : type === 'other' ? '' : t(`one_${type}`);
    return `<article class="news-item" data-key="${esc(item.id)}"${cardAttributes(item)}${state.menu === `row:${item.id}` ? ' data-menu-open="true"' : ''}>
        <time class="news-item__time" datetime="${esc(itemTime(item))}">${esc(clockTime(Date.parse(itemTime(item))))}</time>
        ${thumb(item)}
        <div class="news-item__main">
            <h3 class="news-item__title">${opener(item)}</h3>
            ${state.settings.view.summary ? teaser(item, 'news-item__summary') : ''}
        </div>
        <div class="news-item__about">
            <span>${outlet(item)}${also ? ` <span class="news-item__also">${esc(plural('also', also))}</span>` : ''}</span>
            ${subject ? `<span class="news-item__subject">${esc(subject)}</span>` : ''}${kindTag(item)}
        </div>
        ${menu(item, 'row')}
    </article>`;
}

// ----- drawing the page -----

let visibleById = new Map(); // every news the settings let through
let listed = []; // what the quick filters leave of it
let stories = new Map();
let order = []; // ids as the page shows them, for the arrows of the open news

const itemNode = id => document.querySelector(`.news-item[data-key="${CSS.escape(id)}"]`);
const readerDialog = () => document.getElementById('newsReader');

let drawing = false;
/** Draws the page once for all the changes of this moment. */
function renderSoon() {
    if (drawing) return;
    drawing = true;
    setTimeout(() => {
        drawing = false;
        if (state.phase === 'ready') render();
    });
}

/** Draws one item anew where it stands: its line in the feed and the open news. */
function renderItem(id) {
    const item = visibleById.get(id);
    if (!item) return;
    if (state.reading === id) renderReader();
    const node = view() === 'feed' && itemNode(id);
    if (node) repaintRow(node, itemHtml(item));
    // An issue shows an item in several places; a line of a new list may still be on its way (repaintRows).
    else renderSoon();
}

function renderReader() {
    const item = visibleById.get(state.reading);
    if (item) repaint(readerDialog(), readerHtml(item));
}

function resumeHtml(newer) {
    return `<div class="news-resume" data-key="resume" role="separator" aria-label="${esc(t('resume'))}">
        <span>${t('resume')}</span><small>${esc(t('resume_note', { time: clockTime(state.previousVisit) }))}${newer ? ` · ${esc(plural('new_count', newer))}` : ''}</small></div>`;
}

function loadMoreHtml() {
    if (state.moreFailed) return `<div class="banner banner--danger banner--list" role="alert"><span class="banner__icon">${icon('WARNING')}</span><span class="banner__body">${esc(i18n.get('errors.more_failed'))}</span><button type="button" class="btn btn-sm" data-action="more" data-retry>${esc(t('retry'))}</button></div>`;
    if (state.nextDay >= state.dayCount) return `<div class="news-loadmore news-loadmore--end" role="status"><span>${t('end')}</span><span class="news-keys">${esc(t('keys_hint'))}</span></div>`;
    const next = state.head?.days?.[state.nextDay]?.day;
    return `<div class="news-loadmore" id="newsSentinel" role="status" aria-live="polite">
        <span class="app-loader app-loader--inline"><span class="app-loader__indicator" aria-hidden="true"></span></span>
        ${esc(next ? t('loading_more', { day: dayShort(next) }) : t('loading'))}</div>`;
}

function skeletonHtml() {
    const blocks = view() === 'issue'
        ? '<div class="news-skeleton news-skeleton--issue"><span></span><span></span><span></span><span></span><span></span><span></span></div>'
        : `<div class="news-skeleton">${'<span></span>'.repeat(10)}</div>`;
    return `<div class="app-loader app-loader--skeleton" role="status"><p class="app-loader__label">${t('loading')}</p>${blocks}</div>`;
}

function stateCard(kind, iconName, title, text, actions = '') {
    return `<div class="${kind === 'error' ? 'error-state' : 'empty-state'}"${kind === 'error' ? ' role="alert"' : ''}>
        <div class="${kind === 'error' ? 'error-state-icon' : 'empty-state-icon'}">${icon(iconName, 24)}</div>
        <h2 class="${kind === 'error' ? 'error-state-title' : 'empty-state-title'}">${esc(title)}</h2>
        <p class="${kind === 'error' ? 'error-state-text' : 'empty-state-text'}">${esc(text)}</p>
        ${actions ? `<div class="${kind === 'error' ? 'error-actions' : 'empty-state-actions'}">${actions}</div>` : ''}
    </div>`;
}

/** «Прочитать все» stands beside the count of what it marks: all the news here, the filtered ones in the quiet line. */
const markAllButton = items => items.some(item => !state.read.has(item.id))
    ? `<button type="button" class="news-linkbtn" data-action="mark-all">${esc(t('mark_all_read'))}</button>` : '';

function renderSubtitle(baseVisible) {
    const fresh = Service.countNewItems(baseVisible, state.previousVisit);
    const updated = Number(state.head?.updatedAtMs) || 0;
    const markAll = quickActive() ? '' : markAllButton(baseVisible);
    repaint(document.getElementById('newsSubtitle'), `${fresh ? `<strong>${esc(plural('new_count', fresh))}</strong> ${esc(t('new_since'))}` : esc(t('no_new'))}${updated ? ` · ${esc(t('updated', { time: clockTime(updated) }))}` : ''}${markAll ? ` · ${markAll}` : ''}`);
}

/** Sections with counts, then «Моё», a switch at the end of the same row. */
function renderTabs(baseVisible) {
    const counts = { all: baseVisible.length, movie: 0, tv: 0, anime: 0 };
    for (const item of baseVisible) if (item.category in counts) counts[item.category] += 1;
    const mineCount = baseVisible.filter(item => item.isMine).length;
    const count = number => `<span class="tabs__count${state.phase === 'ready' ? '' : ' holds-place'}">${number}</span>`;
    repaint(document.getElementById('newsCategories'), `${['all', 'movie', 'tv', 'anime'].map(category => `<button type="button" data-action="category" data-category="${category}" aria-current="${state.quick.category === category}">
            <span>${esc(t(`cat_${category}`))}</span>${count(counts[category])}</button>`).join('')}
        <button type="button" class="news-tab--mine" data-action="mine" aria-pressed="${state.quick.mineOnly}" title="${esc(t('mine_hint'))}"${state.uid ? '' : ' disabled'}>
            ${icon(state.quick.mineOnly ? 'BOOKMARK_FILLED' : 'BOOKMARK', 16)}<span>${esc(t('mine_only'))}</span>${count(mineCount)}
        </button>`);
}

/** Story types: «Все темы» and one chip per type that has news (or is chosen). */
function renderTypes(baseVisible) {
    const typeCounts = Object.fromEntries(QUICK_TYPES.map(type => [type, baseVisible.filter(item => (item.types || []).some(entry => entry === type || (type === 'renewal' && entry === 'cancellation'))).length]));
    const types = view() === 'feed' ? QUICK_TYPES.filter(type => typeCounts[type] > 0 || state.quick.types.has(type)) : [];
    repaint(document.getElementById('newsTypes'), types.length ? `<button type="button" class="chip" data-key="all" data-action="types-clear" aria-pressed="${state.quick.types.size === 0}">${esc(t('types_all'))}</button>
        ${types.map(type => `<button type="button" class="chip" data-key="${type}" data-action="type" data-type="${type}" aria-pressed="${state.quick.types.has(type)}">${esc(t(`type_${type}`))}<span class="chip__count">${typeCounts[type]}</span></button>`).join('')}` : '');
}

/** What the quick filters show or what the settings hide; an issue says it by itself. */
function renderQuietLine(baseResult) {
    const line = document.getElementById('newsActive');
    if (view() === 'issue') {
        repaint(line, '');
        return;
    }
    if (quickActive()) {
        const query = state.quick.search.trim();
        repaint(line, `<span>${esc(query ? t('found', { n: listed.length, query }) : t('shown_of', { n: listed.length, total: baseResult.items.length }))}</span><button type="button" class="news-linkbtn" data-action="reset">${t('reset')}</button>${markAllButton(listed)}`);
        return;
    }
    const hidden = baseResult.hidden;
    const hiddenTotal = hidden.source + hidden.category + hidden.type + hidden.kind + hidden.keyword + hidden.origin;
    const detail = t('hidden_detail', { source: hidden.source, type: hidden.category + hidden.type + hidden.kind, keyword: hidden.keyword, origin: hidden.origin });
    repaint(line, hiddenTotal ? `<span title="${esc(detail)}">${esc(t('hidden_by_settings', { n: hiddenTotal }))}</span><button type="button" class="news-linkbtn" data-action="settings">${t('change')}</button>` : '');
}

/** The page reads the view from the settings: text size, spacing and the layout are attributes for CSS. */
function applyView() {
    const page = document.getElementById('newsPage');
    page.dataset.size = state.settings.view.textSize;
    page.dataset.spacing = state.settings.view.spacing;
    page.dataset.view = view();
    for (const button of document.querySelectorAll('#newsView [data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === view()));
}

function render() {
    const feed = document.getElementById('newsFeed');
    feed.setAttribute('aria-busy', String(state.phase === 'loading'));
    document.getElementById('newsPage').dataset.phase = state.phase;
    applyView();
    const stale = document.getElementById('newsStale');
    stale.hidden = !state.stale;
    if (state.stale) {
        repaint(stale, `<span class="banner__icon">${icon('WARNING')}</span><span class="banner__body">${esc(t('stale', { time: clockTime(service.headReadAt || Number(state.head?.updatedAtMs) || Date.now()) }))}</span><button type="button" class="btn btn-sm" data-action="retry" data-retry>${t('retry')}</button>`);
    }

    if (state.phase !== 'ready') {
        repaint(document.getElementById('newsSubtitle'), '');
        renderTabs([]);
        renderTypes([]);
        repaint(document.getElementById('newsActive'), '');
    }
    if (state.phase === 'loading') {
        repaint(feed, skeletonHtml());
        return;
    }
    if (state.phase === 'signed-out') {
        repaint(feed, Utils.guestHtml('news.guest', 'rows'));
        return;
    }
    if (state.phase === 'collecting') {
        repaint(feed, stateCard('empty', 'CLOCK', t('collecting_title'), t('collecting_text'),
            `<button type="button" class="btn" data-action="retry" data-retry>${icon('REFRESH')}${t('retry')}</button>`));
        return;
    }
    if (state.phase === 'error') {
        repaint(feed, stateCard('error', 'PLUG', t('error_title'), t('error_text'),
            `<button type="button" class="btn btn-primary" data-action="retry" data-retry>${icon('REFRESH')}${t('retry')}</button>`));
        return;
    }

    const base = filtered({});
    listed = quickActive() ? filtered().items : base.items;
    visibleById = new Map(base.items.map(item => [item.id, item]));
    stories = groupStories(base.items.filter(item => !asideReason(item)));
    renderSubtitle(base.items);
    renderTabs(base.items);
    renderTypes(base.items);
    renderQuietLine(base);

    if (!listed.length) {
        order = [];
        closeGoneReader();
        // Nothing among the days read so far: the older ones are asked first, and only then is the feed empty.
        if (state.nextDay < state.dayCount && !state.moreFailed) {
            repaint(feed, skeletonHtml() + loadMoreHtml());
            observeSentinel();
            return;
        }
        const allHidden = !base.items.length && allItems().length > 0;
        const searching = isSearching();
        repaint(feed, (allHidden
            ? stateCard('empty', 'FILTER', t('hidden_all_title'), t('hidden_all_text'), `<button type="button" class="btn btn-primary" data-action="settings">${t('change')}</button>`)
            : stateCard('empty', searching ? 'SEARCH' : 'FILTER', searching ? t('search_empty_title') : t('empty_title'), searching ? t('search_empty_text') : t('empty_text'),
                `<button type="button" class="btn btn-primary" data-action="reset">${t('reset_filters')}</button>${state.quick.mineOnly ? `<button type="button" class="btn" data-action="mine">${t('not_only_mine')}</button>` : ''}`))
            + (state.moreFailed ? loadMoreHtml() : ''));
        return;
    }
    if (view() === 'issue') renderIssue(feed);
    else renderFeed(feed);
    closeGoneReader();
    renderReader();
}

function renderIssue(feed) {
    const noPictures = state.settings.view.images === 'none';
    const issue = buildIssue(listed, {
        hasPicture: (item, isLarge) => noPictures || picture(item, isLarge ? 'large' : 'small').kind !== 'none',
        withAnime: state.quick.category === 'all' && !state.quick.mineOnly
    });
    order = issueOrder(issue);
    repaint(feed, issueHtml(issue));
    sentinelObserver?.disconnect();
    readObserver?.disconnect();
    void autoTranslateTitles([...order.map(itemById), ...issue.stories.flatMap(story => story.items.slice(1, 3))]);
}

function renderFeed(feed) {
    const groups = Service.groupItemsByDay(listed, Intl.DateTimeFormat().resolvedOptions().timeZone);
    order = groups.flatMap(group => group.items.map(item => item.id));
    // «Вы остановились здесь»: before the first item the user could have seen on the last visit.
    const firstOld = state.previousVisit ? listed.find(item => Date.parse(item.publishedAt) <= state.previousVisit) : null;
    const newer = firstOld ? listed.filter(item => Date.parse(item.publishedAt) > state.previousVisit).length : 0;
    repaint(feed, groups.map(group => `<section class="news-day" data-key="${group.day}">
        <div class="section-header"><h2>${esc(dayTitle(group.day))}</h2><span class="section-header__count">${group.items.length}</span></div>
        <div class="panel news-feed" data-rows></div>
    </section>`).join('') + loadMoreHtml());
    // Rows that fill the window; the rest of the feed comes right after that picture.
    let room = Utils.isReturning ? Infinity : Math.ceil(window.innerHeight / 60);
    feed.querySelectorAll('[data-rows]').forEach((list, index) => {
        room -= repaintRows(list, groups[index].items.flatMap(item => (newer && firstOld.id === item.id ? [resumeHtml(newer), itemHtml(item)] : [itemHtml(item)])), room);
    });
    // The end of the feed and the items passed by are watched when every row has its place.
    nextPicture().then(() => {
        if (view() !== 'feed') return;
        observeSentinel();
        observeRead();
    });
    void autoTranslateTitles(listed.slice(0, 30));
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
if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
        sentinelObserver?.disconnect();
        readObserver?.disconnect();
    }, { once: true });
}
function observeRead() {
    readObserver?.disconnect();
    if (state.settings.view.readOn !== 'scroll') return;
    readObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
            const id = entry.target.dataset.key;
            if (!entry.isIntersecting && entry.boundingClientRect.bottom < 0 && !state.read.has(id)) {
                markRead(id);
                renderItem(id);
            }
        }
    });
    document.querySelectorAll('.news-item').forEach(node => readObserver.observe(node));
}

async function loadNextDay() {
    if (state.loadingMore || state.nextDay >= state.dayCount) return;
    state.loadingMore = true;
    const { reads } = state;
    let next = null;
    try {
        next = await service.getDay(state.nextDay);
    } catch (error) {
        console.warn('[News] day not loaded', error);
    }
    state.loadingMore = false;
    // The days were read anew meanwhile: their own end asks for the next one.
    if (reads !== state.reads) return observeSentinel();
    if (next) {
        state.days.push({ day: next.day, items: next.items });
        state.nextDay += 1;
    } else {
        state.moreFailed = true;
    }
    render();
}

function setDays(days) {
    state.reads += 1;
    state.days = days;
    state.nextDay = days.length;
}

/** The feed this browser keeps, on screen while the sign-in and the fresh feed are on their way. */
function showKept({ head, days }) {
    if (!days.length) return;
    state.head = head;
    state.dayCount = head.days.length;
    setDays(days);
    state.phase = 'ready';
    render();
}

/**
 * Reads the feed; days already on screen stay there until the fresh ones come.
 * @param {number} [openDays] - «Back» returns to that many days of the feed
 */
async function loadFeed(openDays = OPEN_DAYS) {
    const isShown = state.phase === 'ready';
    if (!isShown || state.stale || state.moreFailed) {
        Object.assign(state, { stale: false, moreFailed: false });
        if (!isShown) {
            state.phase = 'loading';
            setDays([]);
        }
        render();
    }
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
    const wanted = Math.min(Math.max(openDays, state.nextDay), state.dayCount);
    const days = await Promise.allSettled(Array.from({ length: wanted }, (_, index) => service.getDay(index)));
    const failed = days.findIndex(day => day.status === 'rejected');
    if (failed >= 0) console.warn('[News] day not loaded', days[failed].reason);
    const read = days.slice(0, failed < 0 ? days.length : failed).map(({ value }) => ({ day: value.day, items: value.items }));
    if (read.length || !isShown) setDays(read);
    else state.stale = true;
    state.phase = state.nextDay ? 'ready' : 'error';
    render();
    if (state.phase === 'ready') {
        chrome.storage.local.set({ [LAST_VISIT_KEY]: { at: Date.now(), previous: state.previousVisit } }).catch(() => {});
    }
}

/** «Моё» of these bookmarks: for «Только моё», the list chip and spoilers. */
function setMine(favorites) {
    state.context = Service.buildMineContext({ favorites, settings: state.settings });
    const allLists = { mine: { lists: { plan_to_watch: true, watching: true, favorite: true, watched: true } } };
    // «Избранное» is the heart (`isFavorite`), not a status of its own.
    const inList = (entry, status) => (status === 'favorite' ? entry.isFavorite === true : entry.status === status);
    state.listContexts = LIST_ORDER.map(status => ({
        status,
        context: Service.buildMineContext({ favorites: favorites.filter(entry => inList(entry, status)), settings: allLists })
    }));
}

/** Brings the kept bookmarks up to date: the page starts from them. */
async function loadMine() {
    const { uid } = state;
    try {
        let favorites = await firebaseManager.getFavoriteService().refreshCopy(uid);
        // The copy holds, and the page may have opened with nobody's lists.
        if (!favorites && !state.context) favorites = (await FavoriteService.readCopy('bookmarks', uid))?.items;
        if (!favorites || uid !== state.uid) return;
        setMine(favorites);
        if (state.phase === 'ready') render();
    } catch (error) {
        console.warn('[News] bookmarks not loaded', error);
    }
}

const SETTINGS_KEY = Service.STORAGE_KEYS.settings;
const sameSettings = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/**
 * Changes one thing in the saved settings (the item menu, the view). Starts from the newest stored
 * copy, not this tab's, so a change made in Settings or the panel since this tab read them is kept.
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

/** New settings for the feed: from the panel, the item menu, another tab or Settings. */
function applySettings(next) {
    if (sameSettings(next, state.settings)) return;
    state.settings = next;
    if (state.phase === 'ready' || state.phase === 'empty') render(); else applyView();
}

// ----- the settings panel -----

const panel = { dialog: null, pane: null, opener: null };

function openPanel(opener) {
    const dialog = document.getElementById('newsSettingsPanel');
    if (!dialog || dialog.open) return;
    panel.dialog = dialog;
    panel.opener = opener?.isConnected ? opener : document.getElementById('newsOpenSettings');
    if (!panel.pane) {
        panel.pane = new NewsSettingsPane({
            root: document.getElementById('newsPanelPane'),
            i18n,
            lastSettings: state.settings,
            showHeader: false,
            onChange: settings => applySettings(Service.normalizeNewsSettings(settings)),
            getUser: () => state.uid && { uid: state.uid },
            getDb: () => firebaseManager?.db || null
        });
        void panel.pane.load();
        void panel.pane.syncAccount();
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
    document.getElementById('newsPanelClose')?.addEventListener('click', closePanel);
    dialog.addEventListener('close', () => {
        void panel.pane?.flush();
        panel.opener?.focus({ preventScroll: true });
    });
}

// ----- the open news -----

function itemById(id) {
    return visibleById.get(id) || null;
}

const reader = { opener: null, first: '' };

/** Opens the panel on a news item, or goes on to it in the open one. */
async function openReader(id, { play = false } = {}) {
    const item = itemById(id);
    if (!item) return;
    const dialog = readerDialog();
    const isNew = !dialog.open;
    if (isNew) Object.assign(reader, { opener: document.activeElement, first: id });
    // Steps by the arrows beside the page keep the focus there; a news from inside the text takes it.
    const keepsFocus = !isNew && document.activeElement?.closest('.news-reader__step');
    Object.assign(state, { reading: id, menu: '', playing: play && videoOf(item) ? id : '' });
    state.spoilerShown.add(id);
    markRead(id);
    renderReader();
    if (isNew) dialog.showModal();
    dialog.scrollTop = 0;
    if (!keepsFocus || document.activeElement?.disabled) dialog.querySelector('.news-reader__body')?.focus({ preventScroll: true });
    renderItem(id);
    if (item.bodyRef && hasStoredBody(item) && !state.bodies.has(id)) {
        state.bodies.set(id, 'loading');
        renderItem(id);
        try { state.bodies.set(id, await service.getBody(item)); } catch { state.bodies.set(id, null); }
        renderItem(id);
    }
    void loadArticle(item);
}

function closeReader() {
    if (readerDialog().open) readerDialog().close();
}

/** Its news left the page (hidden from the panel's own menu, or by the settings). */
function closeGoneReader() {
    if (state.reading && !visibleById.has(state.reading)) closeReader();
}

function stepReader(step) {
    const item = itemById(state.reading);
    const next = item && order[readingPlace(item) + step];
    if (next && readingPlace(item) >= 0) void openReader(next);
}

function bindReader() {
    // The dialog fills the window, so that the wheel turns the page from anywhere: what lies beside the
    // page is the dialog itself. A press that began on the text (a selection) does not close it.
    let isPressOutside = false;
    readerDialog().addEventListener('pointerdown', event => { isPressOutside = event.target === readerDialog(); });
    readerDialog().addEventListener('click', event => {
        if (isPressOutside && event.target === readerDialog()) closeReader();
    });
    readerDialog().addEventListener('close', () => {
        const id = state.reading;
        state.playing = '';
        // A video would sound on behind the page.
        if (itemById(id)) renderReader(); else repaint(readerDialog(), '');
        // The keyboard goes on from the news read last.
        Object.assign(state, { reading: '', menu: '', current: state.current && id });
        // Back to the news read last, wherever the arrows led.
        const hit = document.querySelector(`#newsFeed [data-card="${CSS.escape(id)}"] .news-hit`);
        const target = id !== reader.first && hit ? hit : reader.opener;
        if (target === hit) hit?.scrollIntoView({ block: 'nearest' });
        target?.focus({ preventScroll: true });
        renderSoon();
    });
}

/**
 * Reads the article from the outlet's page (newsArticle.js) once per item and address, and
 * shows it when it says more than the stored text or the teaser: feeds cut texts short, and
 * the collector's server cannot reach every outlet.
 */
async function loadArticle(item) {
    const id = item.id;
    const url = item.displayUrl;
    if (!articleSupported(item.displaySourceId, url) || state.articles.get(id)?.url === url) return;
    state.articles.set(id, { url, loading: true, paragraphs: null });
    renderItem(id);
    const paragraphs = await fetchArticle(url, item.displaySourceId);
    const stored = articleText(item)?.paragraphs || [itemSummary(item) || ''];
    const longer = paragraphs.join(' ').length > stored.join(' ').length + 40;
    state.articles.set(id, { url, loading: false, paragraphs: longer ? paragraphs : null });
    const translation = state.translations.get(id);
    if (longer && translation?.body) {
        // The translated text was of the shorter copy: translate the article again.
        delete translation.body;
        if (!state.showOriginal.has(id)) void translateItem(item, { withBody: true, quiet: true });
    }
    renderItem(id);
}

const openMenuNode = () => document.querySelector('.news-menu[data-open="true"]');

/** Opens the menu of `row:id` or `reader:id`, or closes the open one. */
function setMenu(next) {
    const previous = state.menu;
    state.menu = next;
    for (const id of new Set([previous, next].filter(Boolean).map(value => value.slice(value.indexOf(':') + 1)))) renderItem(id);
}

const closeMenu = () => { if (state.menu) setMenu(''); };

function setSearch(value) {
    state.quick.search = value;
    document.getElementById('newsSearch').value = value;
}

function resetQuick() {
    Object.assign(state.quick, { category: 'all', types: new Set(), mineOnly: false });
    setSearch('');
}

/** The whole story in the feed, whatever section the page shows. */
function searchFor(name) {
    resetQuick();
    setSearch(name);
    render();
    window.scrollTo(0, 0);
}

/**
 * «Не показывать» of an item's menu: the stories go at once, the toast brings them back.
 * @param {(settings: object) => ((latest: object) => void)} hide - changes the settings and gives back its undoing
 * @param {string} text
 */
function hideNews(hide, text) {
    let undo;
    closeMenu();
    void updateSettings(settings => { undo = hide(settings); });
    showUndo(text, 'info', () => void updateSettings(undo));
}

const showUndo = (text, type, onAction) => Utils.showToast(text, type, 3000, { actionLabel: i18n.get('confirm_dialog.undo'), onAction });

/** Switches off some of a group of the settings. */
const switchOff = (group, keys) => settings => {
    const before = keys.map(key => [key, settings[group][key]]);
    for (const key of keys) settings[group][key] = false;
    return latest => { for (const [key, value] of before) latest[group][key] = value; };
};

// ----- actions -----

async function handle(target) {
    const action = target.dataset.action;
    const id = target.dataset.id;
    switch (action) {
        case 'read': await openReader(id, { play: 'play' in target.dataset }); break;
        case 'reader-step': stepReader(Number(target.dataset.step)); break;
        case 'reader-close': closeReader(); break;
        case 'story-all': {
            const { story } = itemById(id) || {};
            closeReader();
            if (story) searchFor(storyName(story));
            break;
        }
        case 'view':
            // Leaving a search for the issue ends the search.
            if (isSearching()) setSearch('');
            if (target.dataset.view === state.settings.view.layout) render();
            else await updateSettings(settings => { settings.view.layout = target.dataset.view; });
            if (target.closest('.news-main')) window.scrollTo(0, 0);
            break;
        case 'menu': {
            const own = `${target.dataset.place}:${id}`;
            setMenu(state.menu === own ? '' : own);
            openMenuNode()?.querySelector('[role="menuitem"]')?.focus();
            break;
        }
        case 'open-title': {
            const title = firstTitle(itemById(id) || {});
            if (title) location.href = filmUrl(title);
            break;
        }
        case 'hide-title': {
            const title = firstTitle(itemById(id) || {});
            const name = titleName(title);
            if (!name) break;
            // Both names of the title: outlets in the other language use the other one.
            const words = [...new Set([title.title, title.titleRu, name].filter(Boolean).map(word => String(word).trim()))];
            hideNews(settings => {
                const known = new Set(settings.keywords.hide);
                settings.keywords.hide.push(...words);
                return latest => { latest.keywords.hide = latest.keywords.hide.filter(word => known.has(word) || !words.some(own => own.startsWith(word))); };
            }, t('hidden_title_toast', { title: name }));
            break;
        }
        case 'hide-type': {
            const item = itemById(id);
            const type = item ? itemType(item) : 'other';
            // «Продление и закрытие» is one choice in the settings.
            const isPair = type === 'renewal' || type === 'cancellation';
            hideNews(switchOff('types', isPair ? ['renewal', 'cancellation'] : [type]),
                t('hidden_type_toast', { type: t(`type_${isPair ? 'renewal' : type}`) }));
            break;
        }
        case 'hide-source': {
            const item = itemById(id);
            const sourceId = item?.displaySourceId;
            if (sourceId) hideNews(switchOff('sources', [sourceId]), t('hidden_source_toast', { source: sourceOf(sourceId).name }));
            break;
        }
        case 'toggle-read':
            markRead(id, !state.read.has(id));
            closeMenu();
            break;
        case 'play':
            state.playing = id;
            renderReader();
            break;
        case 'translate': {
            const item = itemById(id);
            if (!item) break;
            if (isWholeTranslation(shownTranslation(item), item)) {
                state.showOriginal.add(id);
                renderItem(id);
                break;
            }
            state.showOriginal.delete(id);
            if (isWholeTranslation(shownTranslation(item), item)) renderItem(id);
            else await translateItem(item, { withBody: true });
            break;
        }
        case 'category': state.quick.category = target.dataset.category; render(); break;
        case 'type': {
            const type = target.dataset.type;
            if (state.quick.types.has(type)) state.quick.types.delete(type); else state.quick.types.add(type);
            render();
            break;
        }
        case 'types-clear': state.quick.types.clear(); render(); break;
        case 'mine': state.quick.mineOnly = !state.quick.mineOnly; render(); break;
        case 'reset':
            resetQuick();
            render();
            break;
        case 'mark-all': {
            const unread = listed.map(item => item.id).filter(itemId => !state.read.has(itemId));
            const markUnread = read => {
                for (const itemId of unread) markRead(itemId, read);
                render();
            };
            markUnread(true);
            showUndo(t('marked_all_toast', { n: unread.length }), 'success', () => markUnread(false));
            break;
        }
        case 'retry': await loadFeed(); break;
        case 'more': state.moreFailed = false; render(); break;
        case 'settings': openPanel(target); break;
        default: break;
    }
}

/** The keyboard's step over the news on the page, whichever view shows them. */
function stepCurrent(step) {
    const ids = [...new Set([...document.querySelectorAll('#newsFeed [data-card]')].filter(node => node.checkVisibility()).map(node => node.dataset.card))];
    if (!ids.length) return;
    const nodeOf = id => document.querySelector(`#newsFeed [data-card="${CSS.escape(id)}"]`);
    const index = ids.indexOf(state.current);
    if (state.current) nodeOf(state.current)?.removeAttribute('data-current');
    state.current = ids[Math.max(0, Math.min(ids.length - 1, index < 0 ? 0 : index + step))];
    const node = nodeOf(state.current);
    node.setAttribute('data-current', 'true');
    node.scrollIntoView({ block: 'nearest' });
}

/** Arrows, Home and End inside an open menu; Esc and Tab close it. True when the key was the menu's. */
function menuKey(event) {
    const node = openMenuNode();
    if (event.key === 'Escape' || event.key === 'Tab') {
        const hadFocus = node?.contains(document.activeElement) || document.activeElement === document.body;
        // Esc is the menu's alone: the open news under it stays open.
        if (event.key === 'Escape') event.preventDefault();
        closeMenu();
        // From the menu button, Tab itself goes on to the next control.
        if (hadFocus) node?.querySelector('[data-action="menu"]')?.focus();
        return true;
    }
    const entries = [...node?.querySelectorAll('[role="menuitem"]') || []];
    const at = entries.indexOf(document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined || !entries.length) return false;
    event.preventDefault();
    entries.at(next % entries.length).focus();
    return true;
}

function bindEvents() {
    const page = document.getElementById('newsPage');
    page.addEventListener('click', event => {
        const target = event.target.closest('[data-action]');
        if (state.menu && !event.target.closest('.news-menu')) {
            // A press outside an open menu only closes the menu.
            closeMenu();
            if (target?.dataset.action === 'read') return;
        }
        if (!target || target.disabled) return;
        void handle(target);
    });
    document.addEventListener('click', event => {
        if (state.menu && !page.contains(event.target) && event.target.isConnected) closeMenu();
    });
    // Drawn again, the issue keeps the fold as the user left it.
    page.addEventListener('toggle', event => {
        if (event.target.matches?.('.news-aside')) asideOpen = event.target.open;
    }, true);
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
    const drawAgain = image => {
        if (image.closest('#newsReader')) renderReader();
        const row = image.closest('.news-item');
        if (row) renderItem(row.dataset.key);
        else renderSoon();
    };
    // A picture that fails to load falls back to the TMDB still, then to none.
    page.addEventListener('error', event => {
        const image = event.target;
        const src = image instanceof HTMLImageElement && image.getAttribute('src');
        if (!src || state.brokenImages.has(src)) return;
        state.brokenImages.add(src);
        drawAgain(image);
    }, true);
    // A thumbnail of the outlet is no picture for the front.
    page.addEventListener('load', event => {
        const image = event.target;
        if (!(image instanceof HTMLImageElement) || !('large' in image.dataset) || image.naturalWidth >= LARGE_PICTURE_MIN) return;
        state.smallImages.add(image.getAttribute('src'));
        drawAgain(image);
    }, true);
    document.addEventListener('keydown', event => {
        if (state.menu && menuKey(event)) return;
        if (document.getElementById('newsSettingsPanel')?.open) return;
        if (event.target.closest?.('input, textarea, select, video, [contenteditable="true"]')) return;
        if (event.ctrlKey || event.metaKey || event.altKey || state.phase !== 'ready') return;
        // By place on the keyboard: the letters work in the Russian layout too.
        const action = { KeyJ: 'next', KeyK: 'previous', KeyO: 'open', KeyM: 'mark', ...(state.reading ? { ArrowRight: 'next', ArrowLeft: 'previous' } : {}) }[event.code];
        if (!action) return;
        event.preventDefault();
        const id = state.reading || state.current;
        if (action === 'next' || action === 'previous') (state.reading ? stepReader : stepCurrent)(action === 'next' ? 1 : -1);
        else if (action === 'open') {
            if (state.reading) closeReader();
            else if (id) void openReader(id);
        } else if (id) {
            markRead(id, !state.read.has(id));
            renderItem(id);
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

async function start() {
    const left = Utils.keepPlace(() => ({
        days: state.nextDay,
        quick: { ...state.quick, types: [...state.quick.types] },
        reading: state.reading
    }));
    await i18n.init();
    i18n.translatePage();
    document.title = t('page_title');
    ensureNavigation();
    bindEvents();
    bindPanel();
    bindReader();
    await loadLocalState();
    // Settings saved in Settings, the panel, another «Новости» tab or by the profile sync.
    chrome.storage.onChanged.addListener((changes, area) => {
        const change = changes[SETTINGS_KEY];
        if (area !== 'local' || !change || !state.uid) return;
        const next = Service.normalizeNewsSettings(change.newValue);
        applySettings(next);
        panel.pane?.applyExternal(next);
    });
    // «Back» from a film: the same filters, days and the news that was open.
    const reopen = () => {
        if (!itemById(left.reading)) return;
        void openReader(left.reading);
        left.reading = '';
    };
    const useSettings = settings => {
        state.settings = settings;
        state.quick.mineOnly = settings.mine.openWithMineOnly;
        if (!left.quick) return;
        state.quick = { ...left.quick, types: new Set(left.quick.types) };
        document.getElementById('newsSearch').value = state.quick.search;
    };
    const days = left.days || OPEN_DAYS;
    try {
        state.uid = await firebaseManager.savedUserId();
        if (state.uid) {
            const [settings, bookmarks, kept] = await Promise.all([Service.loadSettings(), FavoriteService.readCopy('bookmarks', state.uid), service.getKept(days)]);
            useSettings(settings);
            // Spoilers are hidden by the bookmarks: without them the feed waits.
            if (bookmarks) {
                setMine(bookmarks.items);
                showKept(kept);
                reopen();
            }
        }
        // Drawn after the kept feed was asked for: nothing on the page has to give way to it.
        const isShown = state.phase === 'ready';
        if (!isShown) render();
        const uid = (await firebaseManager.getVisitor())?.uid || null;
        if (uid !== state.uid) state.context = null;
        state.uid = uid;
        if (uid) {
            const settings = await Service.loadSettings({ uid, db: firebaseManager.db });
            if (isShown) applySettings(settings);
            else useSettings(settings);
            void loadMine();
            await loadFeed(days);
            reopen();
        } else {
            state.phase = 'signed-out';
            render();
        }
    } catch (error) {
        console.warn('[News] not opened', error);
        if (state.phase === 'ready') state.stale = true;
        else state.phase = 'error';
        render();
    }
    window.addEventListener('authStateChanged', event => {
        const uid = event.detail?.user?.uid || null;
        if (uid === state.uid) return;
        location.reload();
    });
    i18n.onLocaleChange?.(() => {
        i18n.translatePage();
        render();
    });
}

start();
