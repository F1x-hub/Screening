/**
 * NewsFeedService - the «Новости» page's data layer: reading the server-built feed by days,
 * the browser cache, the full text of an opened item and the user's filters.
 *
 * Firestore layout (written only by the `collectNewsFeeds` function every 10 minutes):
 * - `newsFeed/head`: days with part ids and revisions, «Главное» (`top`), sources and health;
 * - `newsDays/{day}_{n}`: the clusters of one day; a day is one part, rarely two;
 * - `newsBodies/{day}_{n}`: full RSS texts by cluster id; an item names its part in `bodyRef`.
 *
 * Read budget: opening the page is the head plus the changed parts of the first day (1-3
 * reads, 0 while the cached head is newer than the next server run), each further day 1-2,
 * opening an item at most 1 (none when its text part is cached). Parts are cached in
 * `chrome.storage.local` by id and revision, so an unchanged part is never read again.
 *
 * Filtering is pure functions (`filterNewsItems` and friends) over the stored items and
 * the settings object (`DEFAULT_NEWS_SETTINGS`), so the page and the tests share them.
 * Settings are saved like the other Settings panes, in `chrome.storage.local`
 * (`newsSettings`), and mirrored to the profile in `users/{uid}/settings/news` so they follow
 * the account to another browser.
 */

(function (global) {
'use strict';

if (typeof global.NewsFeedService === 'function') {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = global.NewsFeedService;
        module.exports.DEFAULT_NEWS_SETTINGS = global.NewsFeedService.DEFAULT_SETTINGS;
    }
    return;
}

const NEWS_COLLECT_INTERVAL_MS = 10 * 60 * 1000;
const NEWS_HEAD_MIN_AGE_MS = 60 * 1000;
const NEWS_SETTINGS_SYNC_MS = 6 * 60 * 60 * 1000;
const NEWS_STORAGE_KEYS = {
    head: 'news_feed_head_v1',
    index: 'news_feed_cache_index_v1',
    partPrefix: 'news_feed_part_v1_',
    bodyPrefix: 'news_feed_body_v1_',
    settings: 'newsSettings',
    settingsSyncedAt: 'newsSettingsSyncedAt'
};

const NEWS_CATEGORIES = ['movie', 'tv', 'anime', 'other'];
const NEWS_TYPES = ['trailer', 'casting', 'release_date', 'renewal', 'cancellation', 'box_office', 'review', 'festival', 'rumor', 'digest', 'other'];
const NEWS_LANGUAGES = ['en', 'ru'];
const NEWS_KINDS = ['editorial', 'blog', 'promo'];
const NEWS_SETTINGS_VERSION = 2;

/**
 * Countries counted as «российское и СНГ» (ISO 3166-1, SU for Soviet titles): Russia, the
 * other CIS and former Soviet states except the Baltic ones. A title is «российское и СНГ»
 * when every one of its production countries is here; a co-production with any other
 * country counts as foreign.
 */
const RU_CIS_COUNTRIES = Object.freeze(['RU', 'SU', 'BY', 'KZ', 'UA', 'AM', 'AZ', 'GE', 'KG', 'MD', 'TJ', 'TM', 'UZ']);

/**
 * Origin of a story with no linked title (most news has none: the server links a title only
 * when TMDB finds it). Outlets that write mostly about Russian film and TV count as
 * «российское и СНГ»; elsewhere the Russian text is searched for the marks below. Everything
 * else, and every English-language story, is foreign.
 */
const RU_CINEMA_SOURCES = Object.freeze(['kinoteatr', 'cinemaplex']);
const RU_SUBJECT = '(?:фильм|сериал|кино(?!прокат|театр)|мульт|комеди|драм|мелодрам|блокбастер|хоррор|триллер|фэнтези|боевик|сказк|режисс|акт[её]р|актрис|продюс|сценарист|студи|проект|премьер|зрител|кинорын|кинематограф|аниматор|анимаци|онлайн-кинотеатр|стриминг)';
const RU_ORIGIN_MARKS = [
    new RegExp(`(?:российск|отечественн)[а-яё]*\\s+(?:[а-яё-]+\\s+)?${RU_SUBJECT}`, 'i'),
    /российско-[а-яё]+/i,
    /(?:^|[^а-яё])(?:минкультуры|минкульт[а-яё]*|фонд[а-яё]* кино|институт[а-яё]* развития интернета|ири|прокатн[а-яё]+ удостоверени[а-яё]+|кинотавр[а-яё]*|ммкф|золот[а-яё]+ ор[её]л[а-яё]*|мосфильм[а-яё]*|ленфильм[а-яё]*|союзмультфильм[а-яё]*|централ партнершип|первый канал|первого канала|россия[- ]1|тнт|стс|нтв|кион|окко|иви)(?![а-яё])/i,
    /(?:^|[^a-z])(?:okko|wink|kion|ivi|premier)(?![a-z])/i
];
/** Given names common in Russia; with a surname of a Russian form they mark a Russian person. */
const RU_GIVEN_NAMES = new Set(`александр александра алексей алена алёна алина алиса алла анастасия анатолий ангелина андрей антон арина
    аркадий арсений артем артём артур борис вадим валентин валентина валерий валерия варвара василий вера вероника виктор виктория виталий
    владимир владислав всеволод вячеслав галина геннадий георгий глеб григорий данила данил даниил дарья денис дмитрий евгений евгения егор
    екатерина елена елизавета жанна зоя иван игорь илья инна ирина карина кирилл константин ксения лариса лев леонид лидия любовь людмила
    максим маргарита марина матвей милана милена михаил надежда наталья наталия никита николай нина оксана олег олеся ольга павел петр пётр
    полина равшана роман ростислав руслан светлана семен семён серафима сергей софья станислав степан таисия тамара татьяна тимофей тимур
    федор фёдор филипп эдуард юлия юрий яна ярослав анна мария саша маша даша паша миша катя настя лиза ксюша женя`
    .split(/\s+/).map(name => name.replace(/[аяйь]$/, '')));
// With case endings: «с Денисом Никифоровым», «Марии Ароновой».
const RU_SURNAME = /(?:(?:ов|ев|ёв|ин|ын)(?:а|у|ым|ой|е|ом|ы|ых)?|(?:ск|цк)(?:ий|ая|ого|ой|им|ую|ому)|енко|ых|их|ич(?:а|у|ем)?)$/;
const RU_NAME_PAIR = /(?:^|[^А-Яа-яЁё])([А-ЯЁ][а-яё]+)\s+([А-ЯЁ][а-яё]+)(?![а-яё])/g;

/**
 * Settings → «Новости». Every field has a default; `normalizeNewsSettings` fills gaps and
 * drops unknown values, so an old or hand-edited object is always safe to use.
 */
const DEFAULT_NEWS_SETTINGS = Object.freeze({
    version: NEWS_SETTINGS_VERSION,
    /** What to show: categories and types on by default (`digest`: lists, tops, weekly round-ups). */
    categories: { movie: true, tv: true, anime: true, other: true },
    types: {
        trailer: true, casting: true, release_date: true, renewal: true, cancellation: true,
        box_office: true, review: true, festival: true, rumor: true, digest: true, other: true
    },
    /** News languages; each outlet has one (`head.sources[].lang`). */
    languages: { en: true, ru: true },
    /**
     * When one story is told in both languages, which publication leads the item:
     * 'ru' (a Russian one if any), 'original' (an English one if any) or 'earliest'.
     */
    preferLang: 'ru',
    /** Whose film and TV the news is about (`itemOrigins`): linked titles, else outlet and text. */
    origin: { foreign: true, ru_cis: false },
    /** Kinds of material: editorial news, blogs and columns, promo of services and studios. */
    kinds: { editorial: true, blog: false, promo: false },
    /** Sources switched off: `{ [sourceId]: false }`; a missing source is on. */
    sources: {},
    /** «Только моё». */
    mine: {
        openWithMineOnly: false,
        lists: { plan_to_watch: true, watching: true, favorite: true, watched: false },
        followedPeople: true,
        highRated: false,
        highRatedMin: 8
    },
    /** Words: an item must contain one of `show` (when any), and none of `hide`; hide wins. */
    keywords: { show: [], hide: [] },
    /** «Без спойлеров»: blur flagged items for titles in scope ('watching', 'mine' or 'all'). */
    spoilers: { hide: true, scope: 'watching' },
    /** Translation through Chrome's Translator API: 'original', 'button' or 'auto_titles'. */
    translation: { mode: 'button', summaries: false },
    /**
     * View. `textSize`: 's', 'm' or 'l'. `spacing`: 'dense', 'normal' or 'roomy'. `images`: 'all',
     * 'top' (only stories several outlets told) or 'none'. `summary`: the teaser under the headline.
     * `readOn`: 'open' or 'scroll'. `expandFirst`: 'media' or 'text'.
     */
    view: { textSize: 'm', spacing: 'normal', images: 'all', summary: true, expandFirst: 'media', readOn: 'open', showNavCount: true },
    /** «Главное за сутки» folded. */
    topCollapsed: false
});

function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_NEWS_SETTINGS));
}

function boolOr(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}

function oneOf(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
}

function wordList(value) {
    if (!Array.isArray(value)) return [];
    const words = [];
    for (const entry of value) {
        const word = String(entry ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (word && !words.some(known => known.toLowerCase() === word.toLowerCase())) words.push(word);
        if (words.length >= 50) break;
    }
    return words;
}

/** A complete, valid settings object from anything stored. */
function normalizeNewsSettings(raw) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const settings = cloneDefaults();
    for (const category of NEWS_CATEGORIES) {
        settings.categories[category] = boolOr(input.categories?.[category], true);
    }
    for (const type of NEWS_TYPES) {
        settings.types[type] = boolOr(input.types?.[type], true);
    }
    // Version 1 had no languages, origin or kinds: they take their defaults (digest is on).
    for (const lang of NEWS_LANGUAGES) {
        settings.languages[lang] = boolOr(input.languages?.[lang], true);
    }
    settings.preferLang = oneOf(input.preferLang, ['ru', 'original', 'earliest'], 'ru');
    settings.origin.foreign = boolOr(input.origin?.foreign, true);
    settings.origin.ru_cis = boolOr(input.origin?.ru_cis, false);
    // Both off would hide every story: the default stands instead.
    if (!settings.origin.foreign && !settings.origin.ru_cis) settings.origin.foreign = true;
    settings.kinds.editorial = boolOr(input.kinds?.editorial, true);
    settings.kinds.blog = boolOr(input.kinds?.blog, false);
    settings.kinds.promo = boolOr(input.kinds?.promo, false);
    if (input.sources && typeof input.sources === 'object') {
        for (const [id, enabled] of Object.entries(input.sources)) {
            if (/^[a-z0-9-]{1,40}$/.test(id) && enabled === false) settings.sources[id] = false;
        }
    }
    const mine = input.mine || {};
    settings.mine.openWithMineOnly = boolOr(mine.openWithMineOnly, false);
    for (const list of Object.keys(settings.mine.lists)) {
        settings.mine.lists[list] = boolOr(mine.lists?.[list], settings.mine.lists[list]);
    }
    settings.mine.followedPeople = boolOr(mine.followedPeople, true);
    settings.mine.highRated = boolOr(mine.highRated, false);
    const minRating = Number(mine.highRatedMin);
    settings.mine.highRatedMin = Number.isFinite(minRating) && minRating >= 1 && minRating <= 10 ? Math.round(minRating) : 8;
    settings.keywords.show = wordList(input.keywords?.show);
    settings.keywords.hide = wordList(input.keywords?.hide);
    settings.spoilers.hide = boolOr(input.spoilers?.hide, true);
    settings.spoilers.scope = oneOf(input.spoilers?.scope, ['watching', 'mine', 'all'], 'watching');
    settings.translation.mode = oneOf(input.translation?.mode, ['original', 'button', 'auto_titles'], 'button');
    settings.translation.summaries = boolOr(input.translation?.summaries, false);
    // Before the view choices there was one switch, `density`: 'compact' meant no pictures, tight rows.
    const compact = input.view?.density === 'compact';
    settings.view.textSize = oneOf(input.view?.textSize, ['s', 'm', 'l'], 'm');
    settings.view.spacing = oneOf(input.view?.spacing, ['dense', 'normal', 'roomy'], compact ? 'dense' : 'normal');
    settings.view.images = oneOf(input.view?.images, ['all', 'top', 'none'], compact ? 'none' : 'all');
    settings.view.summary = boolOr(input.view?.summary, true);
    settings.view.expandFirst = oneOf(input.view?.expandFirst, ['media', 'text'], 'media');
    settings.view.readOn = oneOf(input.view?.readOn, ['open', 'scroll'], 'open');
    settings.view.showNavCount = boolOr(input.view?.showNavCount, true);
    settings.topCollapsed = boolOr(input.topCollapsed, false);
    COMPLETE_SETTINGS.add(settings);
    return settings;
}

// Settings made by `normalizeNewsSettings`: a filter asks for them several times per story.
const COMPLETE_SETTINGS = new WeakSet();

/** The same settings when they are complete already. */
function completeSettings(settings) {
    return COMPLETE_SETTINGS.has(settings) ? settings : normalizeNewsSettings(settings);
}

function normalizeText(text) {
    return String(text || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/&/g, ' and ')
        .replace(/['’‘`]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/** Key of a title by name and year, for lists that know only Kinopoisk ids and names. */
function titleKey(name, year) {
    const normalized = normalizeText(name);
    if (!normalized) return '';
    const numericYear = Number(year);
    return Number.isInteger(numericYear) && numericYear > 1880 ? `${normalized}|${numericYear}` : normalized;
}

function addTitleKeys(target, entry) {
    const year = entry.releaseYear ?? entry.year ?? null;
    for (const name of [entry.movieTitle, entry.movieTitleRu, entry.title, entry.titleRu, entry.originalTitle, entry.name]) {
        const key = titleKey(name, year);
        if (key) target.add(key);
        const bare = titleKey(name);
        if (bare) target.add(bare);
    }
}

function emptyTitleSet() {
    return { kpIds: new Set(), tmdbKeys: new Set(), titleKeys: new Set() };
}

function addTitle(set, entry) {
    const kpId = Number(entry.kinopoiskId ?? entry.kpId ?? entry.movieId);
    if (Number.isInteger(kpId) && kpId > 0) set.kpIds.add(kpId);
    const tmdbId = Number(entry.tmdbId);
    if (Number.isInteger(tmdbId) && tmdbId > 0) {
        const mediaType = entry.mediaType || entry.tmdbMediaType;
        if (mediaType === 'movie' || mediaType === 'tv') set.tmdbKeys.add(`${mediaType}:${tmdbId}`);
        else { set.tmdbKeys.add(`movie:${tmdbId}`); set.tmdbKeys.add(`tv:${tmdbId}`); }
    }
    addTitleKeys(set.titleKeys, entry);
}

/**
 * What «моё» means for this user: titles in the chosen bookmark lists (`FavoriteService`
 * entries: `movieId` is the Kinopoisk id, plus names and year; `tmdbId`/`mediaType` when
 * known), optionally titles rated `highRatedMin`+, and followed people (TMDB person ids).
 * `progress` maps `kp:<id>` or `tmdb:<type>:<id>` to `{ season, episode }` for spoilers.
 */
function buildMineContext({ favorites = [], ratings = [], followedPeople = [], progress = {}, settings = DEFAULT_NEWS_SETTINGS } = {}) {
    const normalized = normalizeNewsSettings(settings);
    const mine = emptyTitleSet();
    const watching = emptyTitleSet();
    for (const entry of favorites) {
        if (!entry) continue;
        // «Избранное» is a heart on top of a status; an old record has it as its status.
        const hearted = entry.isFavorite === true || entry.status === 'favorite';
        const status = entry.status === 'favorite' ? 'watched' : entry.status;
        if (normalized.mine.lists[status] || (hearted && normalized.mine.lists.favorite)) addTitle(mine, entry);
        if (status === 'watching') addTitle(watching, entry);
    }
    if (normalized.mine.highRated) {
        for (const entry of ratings) {
            if (Number(entry?.rating) >= normalized.mine.highRatedMin) addTitle(mine, entry);
        }
    }
    const personIds = new Set();
    if (normalized.mine.followedPeople) {
        for (const person of followedPeople) {
            const id = Number(person?.tmdbId ?? person?.id ?? person);
            if (Number.isInteger(id) && id > 0) personIds.add(id);
        }
    }
    return { mine, watching, personIds, progress: progress || {} };
}

function titleMatches(title, set) {
    if (!title || !set) return false;
    if (title.kpId && set.kpIds.has(Number(title.kpId))) return true;
    if (set.tmdbKeys.has(`${title.mediaType}:${title.tmdbId}`)) return true;
    for (const name of [title.title, title.titleRu]) {
        if (!name) continue;
        if (title.year && set.titleKeys.has(titleKey(name, title.year))) return true;
        if (!title.year && set.titleKeys.has(titleKey(name))) return true;
    }
    return false;
}

/** The item is about the user's titles or followed people. */
function isMine(item, context) {
    if (!context) return false;
    if ((item.titles || []).some(title => titleMatches(title, context.mine))) return true;
    return (item.people || []).some(person => context.personIds?.has(Number(person.tmdbId)));
}

function itemText(item) {
    const names = (item.titles || []).flatMap(title => [title.title, title.titleRu]);
    const people = (item.people || []).map(person => person.name);
    const alsoTitles = (item.also || []).flatMap(entry => [entry.title, entry.summary]);
    return ` ${normalizeText([item.title, item.summary, ...alsoTitles, ...names, ...people].filter(Boolean).join(' '))} `;
}

function containsWord(text, word) {
    const needle = normalizeText(word);
    return Boolean(needle) && text.includes(` ${needle} `);
}

/** 'hide' when a hide word matches, 'show' when a show word does, else 'none'. */
function keywordState(item, settings) {
    const { show, hide } = completeSettings(settings).keywords;
    if (!show.length && !hide.length) return 'none';
    const text = itemText(item);
    if (hide.some(word => containsWord(text, word))) return 'hide';
    if (show.some(word => containsWord(text, word))) return 'show';
    return 'none';
}

function progressFor(title, progress) {
    if (!progress || !title) return null;
    return progress[`tmdb:${title.mediaType}:${title.tmdbId}`] || (title.kpId ? progress[`kp:${title.kpId}`] : null) || null;
}

/**
 * Whether to blur a flagged item. Scope 'all' blurs every flagged item, 'mine' those about
 * the user's titles, 'watching' those about titles in «Смотрю». With known progress, an item
 * about an episode the user has already seen is not blurred.
 */
function isSpoilerHidden(item, settings, context) {
    const normalized = completeSettings(settings);
    if (!normalized.spoilers.hide || !item.spoiler?.flagged) return false;
    const titles = item.titles || [];
    let inScope;
    if (normalized.spoilers.scope === 'all') inScope = true;
    else if (normalized.spoilers.scope === 'mine') inScope = titles.some(title => titleMatches(title, context?.mine));
    else inScope = titles.some(title => titleMatches(title, context?.watching));
    if (!inScope) return false;
    const season = Number(item.spoiler.season);
    if (!season) return true;
    const seen = titles.map(title => progressFor(title, context?.progress)).find(Boolean);
    if (!seen) return true;
    const seenSeason = Number(seen.season) || 0;
    const seenEpisode = Number(seen.episode) || 0;
    if (seenSeason > season) return false;
    if (seenSeason < season) return true;
    const episode = Number(item.spoiler.episode);
    return !episode || seenEpisode < episode;
}

function sourceEnabled(sourceId, settings) {
    return settings.sources[sourceId] !== false;
}

/** Why a publication is not shown ('language', 'source', 'kind'), or null when it is. */
function entryBlock(entry, settings) {
    const lang = NEWS_LANGUAGES.includes(entry.lang) ? entry.lang : 'en';
    if (!settings.languages[lang]) return 'language';
    if (!sourceEnabled(entry.sourceId, settings)) return 'source';
    const kind = NEWS_KINDS.includes(entry.kind) ? entry.kind : 'editorial';
    if (!settings.kinds[kind]) return 'kind';
    return null;
}

/** The cluster's publications: the stored main one first, then `also`. */
function clusterEntries(item) {
    return [
        {
            sourceId: item.sourceId, url: item.url, title: item.title, summary: item.summary,
            image: item.image || null, publishedAt: item.publishedAt, lang: item.lang || 'en',
            kind: item.kind || 'editorial', isStoredMain: true
        },
        ...(item.also || []).map(entry => ({
            ...entry, lang: entry.lang || 'en', kind: entry.kind || 'editorial', isStoredMain: false
        }))
    ];
}

/**
 * The publication to lead a cluster with and the rest, among those the settings allow
 * (languages, sources, kinds), by `preferLang`: 'ru' takes the earliest Russian one, 'original'
 * the earliest English one, 'earliest' the earliest of all; with no publication in the preferred
 * language the stored main one leads if allowed, else the earliest. Returns null when none is
 * allowed, with `reason` set to the main publication's block.
 */
function selectMainEntry(item, settings) {
    const normalized = completeSettings(settings);
    const entries = clusterEntries(item);
    const allowed = entries.filter(entry => !entryBlock(entry, normalized));
    if (!allowed.length) return { main: null, others: [], reason: entryBlock(entries[0], normalized) };
    const byTime = (left, right) => Date.parse(left.publishedAt) - Date.parse(right.publishedAt);
    const wanted = normalized.preferLang === 'ru' ? 'ru' : normalized.preferLang === 'original' ? 'en' : null;
    let main;
    if (wanted) {
        main = allowed.filter(entry => entry.lang === wanted).sort(byTime)[0];
    } else {
        main = allowed.slice().sort(byTime)[0];
    }
    main = main || allowed.find(entry => entry.isStoredMain) || allowed.slice().sort(byTime)[0];
    return { main, others: allowed.filter(entry => entry !== main), reason: null };
}

/** Other outlets of a cluster that the settings allow (languages, sources, kinds). */
function visibleAlso(item, settings) {
    return selectMainEntry(item, settings).others;
}

/** 'ru_cis', 'foreign', or null when the title's countries are unknown. */
function titleOrigin(title) {
    const countries = Array.isArray(title?.originCountries) ? title.originCountries.map(code => String(code).toUpperCase()) : [];
    if (!countries.length) return null;
    return countries.every(code => RU_CIS_COUNTRIES.includes(code)) ? 'ru_cis' : 'foreign';
}

function isRussianGivenName(word) {
    const name = word.toLowerCase();
    for (const stem of RU_GIVEN_NAMES) {
        if (name.startsWith(stem) && name.length - stem.length <= 3) return true;
    }
    return false;
}

/**
 * People named in a Russian text, as «Имя Фамилия» pairs: `russian` when a pair has a Russian
 * given name and a surname of a Russian form, `givenOnly` when at least the given name is
 * Russian, `other` when a pair has neither (a transliterated foreign name).
 */
function peopleIn(text) {
    const found = { russian: false, givenOnly: false, other: false };
    for (const [, given, surname] of text.matchAll(RU_NAME_PAIR)) {
        if (!isRussianGivenName(given)) found.other = true;
        else if (RU_SURNAME.test(surname.toLowerCase())) found.russian = true;
        else found.givenOnly = true;
    }
    return found;
}

/** 'ru_cis' or 'foreign' for a story that has no title with known countries. */
function textOrigin(item) {
    const russian = [{ lang: item.lang, title: item.title, summary: item.summary }, ...(item.also || [])]
        .filter(entry => entry.lang === 'ru')
        .map(entry => `${entry.title || ''}\n${entry.summary || ''}`)
        .join('\n');
    if (!russian.trim()) return 'foreign';
    const people = peopleIn(russian);
    if (RU_ORIGIN_MARKS.some(pattern => pattern.test(russian)) || people.russian) return 'ru_cis';
    const sources = [item.sourceId, ...(item.also || []).map(entry => entry.sourceId)];
    if (!sources.every(id => RU_CINEMA_SOURCES.includes(id))) return 'foreign';
    // An outlet about Russian film: foreign only when the people it names are all foreign.
    return people.other && !people.givenOnly ? 'foreign' : 'ru_cis';
}

/**
 * Origins of what a story is about: of its linked titles when TMDB knows their countries,
 * else one guessed from the outlet and the text (`textOrigin`).
 */
function itemOrigins(item) {
    const origins = (item.titles || []).map(titleOrigin).filter(Boolean);
    return origins.length ? [...new Set(origins)] : [textOrigin(item)];
}

/** A story passes when one of its origins is on. */
function originAllowed(item, settings) {
    const normalized = completeSettings(settings);
    return itemOrigins(item).some(origin => normalized.origin[origin]);
}

/**
 * Items to show, and why the rest are hidden. `settings` are the saved ones; `quick` is the
 * page's own row (`{ category: 'all'|'movie'|..., types: [...], mineOnly }`), which changes
 * only the current view. Spoilers are marked, not hidden.
 *
 * Each shown item gets the publication to lead with (`selectMainEntry`): `display` (the whole
 * entry) and `displaySourceId`, `displayUrl`, `displayTitle`, `displaySummary`, `displayImage`,
 * `displayLang`, `displayKind`, `displayPublishedAt`; `displayIsStoredMain` says whether the
 * stored text (`getBody`, `bodyRef`) belongs to it. Only the stored main publication has a
 * full text; another one has its teaser and «Открыть на сайте».
 */
function filterNewsItems(items, settings, context = null, quick = {}) {
    const normalized = normalizeNewsSettings(settings);
    const hidden = { total: 0, category: 0, type: 0, source: 0, language: 0, kind: 0, origin: 0, keyword: 0, mine: 0, quick: 0 };
    const visible = [];
    const quickTypes = Array.isArray(quick.types) ? quick.types.filter(type => NEWS_TYPES.includes(type)) : [];
    const mineOnly = quick.mineOnly ?? false;
    for (const item of items || []) {
        const hide = reason => { hidden.total += 1; hidden[reason] += 1; };
        const { main, others, reason } = selectMainEntry(item, normalized);
        if (!main) { hide(reason || 'source'); continue; }
        if (!originAllowed(item, normalized)) { hide('origin'); continue; }
        const category = NEWS_CATEGORIES.includes(item.category) ? item.category : 'other';
        if (!normalized.categories[category]) { hide('category'); continue; }
        const types = (item.types || []).length ? item.types : ['other'];
        if (!types.some(type => normalized.types[type] !== false)) { hide('type'); continue; }
        const words = keywordState(item, normalized);
        if (words === 'hide' || (normalized.keywords.show.length && words !== 'show')) { hide('keyword'); continue; }
        const mine = isMine(item, context);
        if (mineOnly && !mine) { hide('mine'); continue; }
        if (quick.category && quick.category !== 'all' && quick.category !== category) { hide('quick'); continue; }
        if (quickTypes.length && !types.some(type => quickTypes.includes(type))) { hide('quick'); continue; }
        visible.push({
            ...item,
            display: main,
            displaySourceId: main.sourceId,
            displayUrl: main.url,
            displayTitle: main.title,
            displaySummary: main.summary || (main.isStoredMain ? item.summary : '') || '',
            displayImage: main.image || item.image || null,
            displayLang: main.lang,
            displayKind: main.kind,
            displayPublishedAt: main.publishedAt,
            displayIsStoredMain: main.isStoredMain,
            visibleAlso: others,
            visibleOutletCount: 1 + others.length,
            isMine: mine,
            spoilerHidden: isSpoilerHidden(item, normalized, context)
        });
    }
    return { items: visible, hidden };
}

/** «Главное за сутки»: the head's `top` ids that are still visible, in the head's order. */
function topNewsItems(head, visibleItems, limit = 5) {
    const byId = new Map((visibleItems || []).map(item => [item.id, item]));
    return (head?.top || []).map(id => byId.get(id)).filter(item => item && item.visibleOutletCount >= 2).slice(0, limit);
}

/** Items newer than the last visit (for the count in «Афиша» and «Вы остановились здесь»). */
function countNewItems(items, lastVisitAt) {
    const since = Number(lastVisitAt) || 0;
    return (items || []).filter(item => Date.parse(item.publishedAt) > since).length;
}

/** Day groups in the viewer's own time zone, newest first. */
function groupItemsByDay(items, timeZone) {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const groups = new Map();
    for (const item of items || []) {
        const day = formatter.format(new Date(item.publishedAt));
        if (!groups.has(day)) groups.set(day, []);
        groups.get(day).push(item);
    }
    return [...groups.entries()]
        .sort((left, right) => (left[0] < right[0] ? 1 : -1))
        .map(([day, list]) => ({ day, items: list.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)) }));
}

function chromeStorage() {
    const area = globalThis.chrome?.storage?.local;
    if (!area) return null;
    return {
        get: async keys => area.get(keys),
        set: async values => area.set(values),
        remove: async keys => area.remove(keys)
    };
}

const newestFirst = lists => lists.flat().sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));

class NewsFeedService {
    static COLLECTIONS = { head: ['newsFeed', 'head'], days: 'newsDays', bodies: 'newsBodies' };
    static STORAGE_KEYS = NEWS_STORAGE_KEYS;
    static COLLECT_INTERVAL_MS = NEWS_COLLECT_INTERVAL_MS;
    static DEFAULT_SETTINGS = DEFAULT_NEWS_SETTINGS;

    constructor({ db = globalThis.firebaseManager?.db || null, storage = chromeStorage(), now = () => Date.now() } = {}) {
        this.db = db;
        this.storage = storage;
        this.now = now;
        this.head = null;
        this.headReadAt = 0;
        this.parts = new Map();
        this.bodies = new Map();
        this.reads = 0;
        this._headPromise = null;
        this._restored = false;
        this._indexQueue = Promise.resolve();
    }

    _serializeIndex(task) {
        const next = this._indexQueue.then(task, task);
        this._indexQueue = next.catch(() => {});
        return next;
    }

    async _restore() {
        if (this._restored || !this.storage) return;
        this._restored = true;
        try {
            const stored = await this.storage.get([NEWS_STORAGE_KEYS.head]);
            const entry = stored?.[NEWS_STORAGE_KEYS.head];
            if (entry?.head && !this.head) {
                this.head = entry.head;
                this.headReadAt = Number(entry.readAt) || 0;
            }
        } catch { /* The cache is a convenience; Firestore is the source. */ }
    }

    _headIsFresh() {
        if (!this.head) return false;
        const now = this.now();
        if (now - this.headReadAt < NEWS_HEAD_MIN_AGE_MS) return true;
        // The server writes the head once per run: nothing new can exist before the next run.
        return now < (Number(this.head.updatedAtMs) || 0) + NEWS_COLLECT_INTERVAL_MS && this.headReadAt >= (Number(this.head.updatedAtMs) || 0);
    }

    /** The feed's head: cached until the next server run is due, then one read. */
    async getHead({ force = false } = {}) {
        await this._restore();
        if (!force && this._headIsFresh()) return this.head;
        if (this._headPromise) return this._headPromise;
        this._headPromise = (async () => {
            if (!this.db) throw Object.assign(new Error('Firebase не готов'), { code: 'news/no-db' });
            const [collection, id] = NewsFeedService.COLLECTIONS.head;
            const snapshot = await this.db.collection(collection).doc(id).get();
            this.reads += 1;
            if (!snapshot.exists) throw Object.assign(new Error('Лента новостей ещё не собрана'), { code: 'news/empty' });
            this.head = snapshot.data();
            this.headReadAt = this.now();
            await this._persist({ [NEWS_STORAGE_KEYS.head]: { head: this.head, readAt: this.headReadAt } });
            await this._prune();
            return this.head;
        })();
        try {
            return await this._headPromise;
        } finally {
            this._headPromise = null;
        }
    }

    async _persist(values) {
        if (!this.storage) return;
        try { await this.storage.set(values); } catch { /* Quota or a closed context: keep memory only. */ }
    }

    /** Drops cached parts and texts that the head no longer lists (older than 7 days). */
    async _prune() {
        if (!this.storage || !this.head) return;
        const live = new Set();
        for (const day of this.head.days || []) {
            for (const part of day.parts || []) live.add(`${NEWS_STORAGE_KEYS.partPrefix}${part.id}`);
            for (const part of day.bodyParts || []) live.add(`${NEWS_STORAGE_KEYS.bodyPrefix}${part.id}`);
        }
        return this._serializeIndex(async () => {
            try {
                const stored = await this.storage.get([NEWS_STORAGE_KEYS.index]);
                const known = Array.isArray(stored?.[NEWS_STORAGE_KEYS.index]) ? stored[NEWS_STORAGE_KEYS.index] : [];
                const stale = known.filter(key => !live.has(key));
                if (stale.length) await this.storage.remove(stale);
                await this.storage.set({ [NEWS_STORAGE_KEYS.index]: known.filter(key => live.has(key)) });
            } catch { /* Pruning waits for the next head. */ }
        });
    }

    async _remember(key) {
        if (!this.storage) return;
        return this._serializeIndex(async () => {
            try {
                const stored = await this.storage.get([NEWS_STORAGE_KEYS.index]);
                const known = Array.isArray(stored?.[NEWS_STORAGE_KEYS.index]) ? stored[NEWS_STORAGE_KEYS.index] : [];
                if (!known.includes(key)) await this.storage.set({ [NEWS_STORAGE_KEYS.index]: [...known, key] });
            } catch { /* Not remembered: pruned with the next full clean only. */ }
        });
    }

    /** A part as this browser keeps it, null for one that is missing or of another revision. */
    async _keptPart(part) {
        const memory = this.parts.get(part.id);
        if (memory && memory.rev === part.rev) return memory.items;
        const key = `${NEWS_STORAGE_KEYS.partPrefix}${part.id}`;
        try {
            const stored = (await this.storage?.get([key]))?.[key];
            if (stored && stored.rev === part.rev && Array.isArray(stored.items)) {
                this.parts.set(part.id, stored);
                return stored.items;
            }
        } catch { /* Read from Firestore. */ }
        return null;
    }

    async _readPart(part) {
        const kept = await this._keptPart(part);
        if (kept) return kept;
        const key = `${NEWS_STORAGE_KEYS.partPrefix}${part.id}`;
        const snapshot = await this.db.collection(NewsFeedService.COLLECTIONS.days).doc(part.id).get();
        this.reads += 1;
        const data = snapshot.exists ? snapshot.data() : null;
        const entry = { rev: data?.rev ?? part.rev, items: Array.isArray(data?.items) ? data.items : [] };
        this.parts.set(part.id, entry);
        await this._persist({ [key]: entry });
        await this._remember(key);
        return entry.items;
    }

    /** Number of days the feed holds (pages for infinite scroll). */
    async getDayCount() {
        const head = await this.getHead();
        return (head.days || []).length;
    }

    /** The newest days as this browser keeps them, without a request; a day with a missing part ends them. */
    async getKept(days = 1) {
        await this._restore();
        const wanted = (this.head?.days || []).slice(0, days);
        const lists = await Promise.all(wanted.map(day => Promise.all((day.parts || []).map(part => this._keptPart(part)))));
        const missing = lists.findIndex(parts => parts.includes(null));
        const whole = missing < 0 ? lists : lists.slice(0, missing);
        return { head: this.head, days: whole.map((parts, index) => ({ day: wanted[index].day, items: newestFirst(parts) })) };
    }

    /**
     * All items of the `index`-th day (0 = the newest), newest first. Reads only the parts
     * whose revision changed since they were cached.
     */
    async getDay(index = 0) {
        const head = await this.getHead();
        const day = (head.days || [])[index];
        if (!day) return { day: null, items: [], done: true };
        const lists = await Promise.all((day.parts || []).map(part => this._readPart(part)));
        return { day: day.day, items: newestFirst(lists), done: index >= head.days.length - 1 };
    }

    /** Paragraphs of an item's full RSS text, or null (then the page shows `summary`). */
    async getBody(item) {
        if (!item?.bodyRef) return null;
        const head = await this.getHead();
        const part = (head.days || []).flatMap(day => day.bodyParts || []).find(entry => entry.id === item.bodyRef);
        const rev = part?.rev ?? 0;
        const key = `${NEWS_STORAGE_KEYS.bodyPrefix}${item.bodyRef}`;
        const fromEntry = entry => {
            const text = entry?.bodies?.[item.id];
            return typeof text === 'string' ? text.split(/\n{2,}/).filter(Boolean) : undefined;
        };
        const memory = this.bodies.get(item.bodyRef);
        if (memory && memory.rev === rev && fromEntry(memory)) return fromEntry(memory);
        if (this.storage) {
            try {
                const stored = (await this.storage.get([key]))?.[key];
                if (stored && stored.rev === rev && fromEntry(stored)) {
                    this.bodies.set(item.bodyRef, stored);
                    return fromEntry(stored);
                }
            } catch { /* Read from Firestore. */ }
        }
        const snapshot = await this.db.collection(NewsFeedService.COLLECTIONS.bodies).doc(item.bodyRef).get();
        this.reads += 1;
        const entry = { rev, bodies: snapshot.exists ? (snapshot.data()?.bodies || {}) : {} };
        this.bodies.set(item.bodyRef, entry);
        await this._persist({ [key]: entry });
        await this._remember(key);
        return fromEntry(entry) || null;
    }

    /** Sources with names, groups and feed health (`status`: 'ok', 'down' or 'unknown'). */
    async getSources() {
        const head = await this.getHead();
        return head.sources || [];
    }

    /** Saved settings: local first; the profile copy is read at most every six hours. */
    static async loadSettings({ storage = chromeStorage(), db = globalThis.firebaseManager?.db || null, uid = null, now = Date.now() } = {}) {
        let local = null;
        let syncedAt = 0;
        try {
            const stored = await storage?.get([NEWS_STORAGE_KEYS.settings, NEWS_STORAGE_KEYS.settingsSyncedAt]);
            local = stored?.[NEWS_STORAGE_KEYS.settings] || null;
            syncedAt = Number(stored?.[NEWS_STORAGE_KEYS.settingsSyncedAt]) || 0;
        } catch { /* Defaults below. */ }
        if (uid && db && now - syncedAt >= NEWS_SETTINGS_SYNC_MS) {
            try {
                const snapshot = await db.collection('users').doc(uid).collection('settings').doc('news').get();
                const remote = snapshot.exists ? snapshot.data() : null;
                if (remote?.settings && (Number(remote.updatedAtMs) || 0) > (Number(local?.updatedAtMs) || 0)) {
                    local = { ...remote.settings, updatedAtMs: remote.updatedAtMs };
                    await storage?.set({ [NEWS_STORAGE_KEYS.settings]: local });
                }
                await storage?.set({ [NEWS_STORAGE_KEYS.settingsSyncedAt]: now });
            } catch { /* Offline or signed out: the local copy stands. */ }
        }
        return normalizeNewsSettings(local);
    }

    /** Save from Settings → «Новости»: local copy and the profile mirror. */
    static async saveSettings(settings, { storage = chromeStorage(), db = globalThis.firebaseManager?.db || null, uid = null, now = Date.now() } = {}) {
        const normalized = normalizeNewsSettings(settings);
        await storage?.set({ [NEWS_STORAGE_KEYS.settings]: { ...normalized, updatedAtMs: now } });
        if (uid && db) {
            await db.collection('users').doc(uid).collection('settings').doc('news').set({ settings: normalized, updatedAtMs: now });
            await storage?.set({ [NEWS_STORAGE_KEYS.settingsSyncedAt]: now });
        }
        return normalized;
    }
}

Object.assign(NewsFeedService, {
    RU_CIS_COUNTRIES,
    NEWS_TYPES,
    NEWS_LANGUAGES,
    NEWS_KINDS,
    normalizeNewsSettings,
    selectMainEntry,
    clusterEntries,
    titleOrigin,
    originAllowed,
    itemOrigins,
    textOrigin,
    buildMineContext,
    isMine,
    keywordState,
    isSpoilerHidden,
    visibleAlso,
    filterNewsItems,
    topNewsItems,
    countNewItems,
    groupItemsByDay,
    titleKey
});

if (typeof module !== 'undefined' && module.exports) {
    module.exports = NewsFeedService;
    module.exports.DEFAULT_NEWS_SETTINGS = DEFAULT_NEWS_SETTINGS;
}
global.NewsFeedService = NewsFeedService;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
