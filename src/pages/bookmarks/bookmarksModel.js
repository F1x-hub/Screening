/**
 * Bookmarks page: pure functions behind the page (no DOM, no services), so the rules are
 * tested in Node (`tests/bookmarksModel.test.mjs`).
 *
 * An item is one title on the page:
 *   { id, movieId, title, original, year, kind: 'movie'|'series', genre, poster, backdrop, kp, imdb,
 *     length, status, isFavorite, myRating, updatedAt, createdAt, inBookmarks }
 * A film card is what the page keeps of a film: see `filmCard`.
 */

import { intl } from '../../shared/utils/intl.js';

export const PAGE_SIZE = 48;
export const CONTINUE_LIMIT = 4;
export const RECENT_COLLECTIONS = 5;
export const STATUSES = ['watching', 'plan_to_watch', 'watched'];
export const TABS = ['all', 'watching', 'plan_to_watch', 'watched', 'favorite'];
const SERIES_TYPES = new Set(['tv-series', 'mini-series', 'animated-series', 'anime', 'tv-show', 'series', 'tv']);

/** Milliseconds of a Firestore Timestamp, its JSON copy, a Date, a number or a date string. */
export function toMillis(value) {
    if (!value) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (value instanceof Date) return value.getTime();
    if (typeof value.seconds === 'number') return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
    if (typeof value._seconds === 'number') return value._seconds * 1000;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

/** Lower case with «ё» as «е», for search. */
export function searchKey(text) {
    return String(text || '').toLowerCase().replace(/ё/g, 'е').trim();
}

/** A legacy «favorite» status reads as watched with the heart. */
export function normalizeStatus(bookmark) {
    if (!bookmark) return { status: null, isFavorite: false };
    if (bookmark.status === 'favorite') return { status: 'watched', isFavorite: true };
    return { status: STATUSES.includes(bookmark.status) ? bookmark.status : null, isFavorite: bookmark.isFavorite === true };
}

function positive(value) {
    const number = Number(typeof value === 'object' && value ? value.kp ?? value.value : value);
    return Number.isFinite(number) && number > 0 ? number : 0;
}

const isPicture = url => (typeof url === 'string' ? url : '');

/** The name a bookmark keeps of its film, '' when it has none. */
export function titleOf(bookmark) {
    return bookmark?.movieTitleRu || bookmark?.movieTitle || bookmark?.name || '';
}

/**
 * What the page shows of a film document or a Kinopoisk answer, only the fields it has.
 * `safe` answers the address of a picture that may be shown, '' for any other.
 */
export function filmCard(film, safe = isPicture) {
    const picture = (...urls) => urls.map(safe).find(Boolean);
    const card = {
        name: film.name || film.nameRu || film.alternativeName || film.enName,
        alternativeName: film.alternativeName || film.originalName || film.enName,
        enName: film.enName,
        year: Number(film.year || film.releaseYear),
        type: film.type || (film.mediaType === 'tv' && 'tv-series'),
        isSeries: film.isSeries || film.serial,
        genres: (film.genres || []).map(genre => genre?.name || genre).filter(genre => typeof genre === 'string'),
        posterUrl: picture(film.posterUrl, film.poster?.url, film.poster, film.posterPreviewUrl, film.poster?.previewUrl),
        backdropUrl: picture(film.backdrop?.url, film.backdropUrl, film.backdrop),
        movieLength: Number(film.movieLength || film.runtime || film.duration),
        kpRating: positive(film.kpRating) || positive(film.ratingKp) || positive(film.rating),
        imdbRating: positive(film.imdbRating) || positive(film.ratingImdb) || positive(film.rating?.imdb)
    };
    return Object.fromEntries(Object.entries(card).filter(([, value]) => (Array.isArray(value) ? value.length : value)));
}

/** Film or series from the stored type, the film card or the seasons in the bookmark. */
export function kindOf(bookmark = {}, card = {}) {
    const type = String(bookmark?.type || card?.type || bookmark?.movieType || '').toLowerCase();
    return SERIES_TYPES.has(type) || card?.isSeries === true || bookmark?.seasonsInfo?.length > 0 ? 'series' : 'movie';
}

/**
 * One page item from a bookmark (or null for a film of a collection that has none) and
 * the film's card. `rating` is the user's own score or 0. Without a name `title` is ''.
 */
export function toItem(movieId, bookmark = null, card = null, rating = 0, safe = isPicture) {
    const film = card || {};
    const b = bookmark || {};
    const { status, isFavorite } = normalizeStatus(bookmark);
    const names = Utils.filmTitles({ ...b, ...film });
    const genres = b.genres?.length ? b.genres : film.genres || [];
    return {
        id: String(movieId),
        movieId: Number(movieId),
        title: names.title,
        original: names.other,
        year: Number(b.releaseYear || b.year || film.year) || null,
        kind: kindOf(b, film),
        genre: genres.map(entry => (typeof entry === 'string' ? entry : entry?.name)).find(Boolean) || '',
        poster: safe(b.posterPath) || safe(b.posterUrl) || film.posterUrl || '',
        backdrop: film.backdropUrl || '',
        kp: film.kpRating || positive(b.kpRating),
        imdb: film.imdbRating || positive(b.imdbRating),
        length: film.movieLength || 0,
        status,
        isFavorite,
        myRating: Number(rating) || 0,
        updatedAt: toMillis(b.updatedAt) || toMillis(b.createdAt),
        createdAt: toMillis(b.createdAt),
        inBookmarks: Boolean(bookmark)
    };
}

/** Counts for the status tabs (favourites count hearts) and the collections tab. */
export function countItems(items, collectionsCount = 0) {
    const counts = { all: 0, watching: 0, plan_to_watch: 0, watched: 0, favorite: 0, collections: collectionsCount };
    for (const item of items) {
        if (!item.inBookmarks) continue;
        counts.all++;
        if (item.status && counts[item.status] !== undefined) counts[item.status]++;
        if (item.isFavorite) counts.favorite++;
    }
    return counts;
}

/** Search by the Russian and the original title. */
export function matchesQuery(item, query) {
    const q = searchKey(query);
    if (!q) return true;
    return searchKey(item.title).includes(q) || searchKey(item.original).includes(q);
}

/** The library: status tab, film/series chip, query. */
export function filterItems(items, { tab = 'all', kind = 'all', query = '' } = {}) {
    return items.filter(item => {
        if (tab === 'favorite' ? !item.isFavorite : tab !== 'all' && item.status !== tab) return false;
        if (kind !== 'all' && item.kind !== kind) return false;
        return matchesQuery(item, query);
    });
}

/** activity (last change first), title, year (newest first) or mine (highest score first). */
export function sortItems(items, sort = 'activity', locale = 'ru') {
    const list = [...items];
    const byTitle = (a, b) => a.title.localeCompare(b.title, locale);
    if (sort === 'title') return list.sort(byTitle);
    if (sort === 'year') return list.sort((a, b) => (b.year || 0) - (a.year || 0) || byTitle(a, b));
    if (sort === 'mine') return list.sort((a, b) => (b.myRating || 0) - (a.myRating || 0) || byTitle(a, b));
    return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || byTitle(a, b));
}

/** The first `limit` items of the next page: 48, 96… */
export function pageOf(items, limit = PAGE_SIZE) {
    return items.slice(0, Math.max(PAGE_SIZE, limit));
}

/** Collections most recently changed first (`updatedAt`, else `createdAt`). */
export function collectionTime(collection) {
    return toMillis(collection?.updatedAt) || toMillis(collection?.createdAt);
}

export function recentCollections(collections, limit = RECENT_COLLECTIONS) {
    return sortCollections(collections, 'recent').slice(0, limit);
}

/** The «Коллекции» tab: search by name, then recent, name or size. */
export function sortCollections(collections, mode = 'recent', query = '', locale = 'ru') {
    const q = searchKey(query);
    const list = (collections || []).filter(collection => !q || searchKey(collection.name).includes(q));
    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), locale);
    if (mode === 'name') return list.sort(byName);
    if (mode === 'size') return list.sort((a, b) => (b.movieIds?.length || 0) - (a.movieIds?.length || 0) || byName(a, b));
    return list.sort((a, b) => collectionTime(b) - collectionTime(a) || byName(a, b));
}

export function inCollection(collection, movieId) {
    return (collection?.movieIds || []).some(id => String(id) === String(movieId));
}

/** Collections holding a film. */
export function collectionsOf(collections, movieId) {
    return (collections || []).filter(collection => inCollection(collection, movieId));
}

/** The order an opened «В коллекцию» list keeps (ids): the film's collections first, then recent. */
export function pickerOrder(collections, movieId = null) {
    return sortCollections(collections, 'recent')
        .sort((a, b) => Number(inCollection(b, movieId)) - Number(inCollection(a, movieId)))
        .map(collection => collection.id);
}

/**
 * The collections it lists for the query; one made since it opened comes first.
 * `canCreate` when the query names no existing collection.
 */
export function pickerList(collections, query = '', order = []) {
    const q = searchKey(query);
    const list = sortCollections(collections, 'recent', query).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const canCreate = Boolean(q) && !(collections || []).some(collection => searchKey(collection.name) === q);
    return { list, canCreate };
}

/**
 * How far a record got: the share watched, the minutes left, and whether it is in the credits
 * (ProgressService.isWatchedThrough). A film whose record has no length has the catalogue's.
 */
export function progressShare(progress, item = null) {
    const isFilm = item?.kind === 'movie';
    const duration = Number(progress?.duration) || (isFilm ? (Number(item.length) || 0) * 60 : 0);
    if (ProgressService.isWatchedThrough(progress, duration)) return { pct: 100, leftMin: 0, finished: true };
    const timestamp = Number(progress?.timestamp) || 0;
    if (!progress || duration <= 0 || (isFilm && timestamp <= 0)) return { pct: 0, leftMin: 0, finished: false };
    return {
        pct: Math.min(100, Math.max(0, Math.round((timestamp / duration) * 100))),
        leftMin: Math.max(0, Math.ceil((duration - timestamp) / 60)),
        finished: false
    };
}

/** Number of episodes TMDB gives for a season of a title, from the calendar events. */
export function seasonEpisodeCount(events, movieId, season) {
    if (!Array.isArray(events) || !season) return 0;
    let count = 0;
    for (const event of events) {
        if (Number(event.kinoId) !== Number(movieId) || event.isMovie) continue;
        if (Number(event.season) === Number(season)) count = Math.max(count, Number(event.seasonEpisodes) || 0);
    }
    return count;
}

/**
 * «Продолжить»: titles in «Смотрю», the last watched first, at most `limit`.
 * `progressById` maps an id to a ProgressService record; `calendar` is
 * `{ events, missedEpisodes, nextEvent }` or null when the calendar is not available.
 * Variants: `episode` (a series in progress), `movie` (a film with progress), `fresh`
 * (nothing watched yet) and `done` (the season is finished and the next episode is known,
 * no play button). A finished film, and a finished season with no known next episode, leave the block.
 */
export function continueCards(items, progressById = {}, calendar = null, { now = new Date(), limit = CONTINUE_LIMIT } = {}) {
    const watching = items.filter(item => item.inBookmarks && item.status === 'watching');
    const ranked = watching
        .map(item => ({ item, progress: progressById[item.id] || progressById[item.movieId] || null }))
        .sort((a, b) => (toMillis(b.progress?.updatedAt) - toMillis(a.progress?.updatedAt)) || (b.item.updatedAt - a.item.updatedAt));

    const cards = [];
    for (const { item, progress } of ranked) {
        const card = continueCard(item, progress, calendar, now);
        if (card) cards.push(card);
        if (cards.length >= limit) break;
    }
    return cards;
}

export function continueCard(item, progress, calendar, now = new Date()) {
    const events = calendar?.events || null;
    const missed = events && progress && item.kind === 'series'
        ? safeCall(() => calendar.missedEpisodes(events, item.movieId, progress, { now }), { count: 0, events: [] })
        : { count: 0, events: [] };
    const next = events ? safeCall(() => calendar.nextEvent(events, item.movieId, { now }), null) : null;
    const share = progressShare(progress, item);
    const base = { item, progress, newCount: missed?.count || 0, next, ...share };

    if (item.kind === 'movie') {
        return share.finished ? null : { ...base, variant: progress?.timestamp > 0 ? 'movie' : 'fresh', play: true };
    }
    if (!progress || !progress.episode) {
        return { ...base, variant: 'fresh', play: true, seasonEpisodes: seasonEpisodeCount(events, item.movieId, 1) };
    }
    const seasonEpisodes = seasonEpisodeCount(events, item.movieId, progress.season);
    const seasonDone = Boolean(events) && share.finished
        && seasonEpisodes > 0 && Number(progress.episode) >= seasonEpisodes;
    if (seasonDone && !base.newCount) {
        return next ? { ...base, variant: 'done', play: false, pct: 100, seasonEpisodes } : null;
    }
    return { ...base, variant: 'episode', play: true, seasonEpisodes };
}

function safeCall(fn, fallback) {
    try { return fn() ?? fallback; } catch { return fallback; }
}

/**
 * The episode «Продолжить» opens (`&season=&episode=` on the film page), or null for a film.
 * No progress: S1E1. A finished episode: the next one (the next season's first when the
 * calendar says the season is over). Otherwise the current one.
 */
export function playTarget(card) {
    if (!card || card.item?.kind !== 'series') return null;
    const progress = card.progress;
    const season = Number(progress?.season) || 0;
    const episode = Number(progress?.episode) || 0;
    if (!progress || !episode) return { season: 1, episode: 1 };
    const seasonNumber = season || 1;
    if (!progressShare(progress).finished) return { season: seasonNumber, episode };
    if (card.seasonEpisodes > 0 && episode >= card.seasonEpisodes) return { season: seasonNumber + 1, episode: 1 };
    return { season: seasonNumber, episode: episode + 1 };
}

/** Whole days from today to an event's `airDate` ("YYYY-MM-DD"), or null. */
export function daysUntil(airDate, now = new Date()) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(airDate || ''));
    if (!match) return null;
    const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((day - today) / 86400000);
}

/** New episodes waiting across «Смотрю» (the header line). */
export function totalNewEpisodes(items, progressById, calendar, now = new Date()) {
    if (!calendar?.events) return 0;
    let total = 0;
    for (const item of items) {
        if (!item.inBookmarks || item.status !== 'watching' || item.kind !== 'series') continue;
        const progress = progressById[item.id] || progressById[item.movieId];
        if (!progress) continue;
        total += safeCall(() => calendar.missedEpisodes(calendar.events, item.movieId, progress, { now }), { count: 0 }).count || 0;
    }
    return total;
}

/** Russian-style plural category for a count (`one`, `few`, `many`), English `one`/`other`. */
export function pluralCategory(count, locale = 'ru') {
    try {
        return intl('PluralRules', locale).select(Math.abs(Number(count) || 0));
    } catch {
        return Number(count) === 1 ? 'one' : 'other';
    }
}

/** A random film of «Буду смотреть» (respecting the film/series chip), or null. */
export function randomPool(items, kind = 'all') {
    return items.filter(item => item.inBookmarks && item.status === 'plan_to_watch' && (kind === 'all' || item.kind === kind));
}

/** A random «Буду смотреть» title of the kind; `exclude` (the last pick) is skipped while another exists. */
export function pickRandom(items, { kind = 'all', exclude = null, random = Math.random } = {}) {
    const all = randomPool(items, kind);
    const others = exclude == null ? all : all.filter(item => item.id !== String(exclude));
    const pool = others.length ? others : all;
    if (!pool.length) return null;
    return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}
