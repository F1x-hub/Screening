/**
 * Bookmarks page: pure functions behind the page (no DOM, no services), so the rules are
 * tested in Node (`tests/bookmarksModel.test.mjs`).
 *
 * An item is one title on the page:
 *   { id, movieId, title, original, year, kind: 'movie'|'series', genre, poster, kp, imdb,
 *     length, status, isFavorite, myRating, updatedAt, createdAt, inBookmarks }
 */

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

/** Film or series from the stored type, the cached film or its seasons. */
export function kindOf(bookmark = {}, movie = {}) {
    const type = String(bookmark?.type || movie?.type || bookmark?.movieType || '').toLowerCase();
    if (SERIES_TYPES.has(type)) return 'series';
    if (type === 'cartoon' && (movie?.isSeries || movie?.seasonsInfo?.length)) return 'series';
    if (movie?.isSeries === true || movie?.serial === true) return 'series';
    if (Array.isArray(bookmark?.seasonsInfo) && bookmark.seasonsInfo.length > 0) return 'series';
    return 'movie';
}

/**
 * One page item from a bookmark (or null for a film of a collection that has none) and
 * the cached film data. `rating` is the user's own score or 0.
 */
export function toItem(movieId, bookmark = null, movie = null, rating = 0) {
    const id = String(movieId);
    const cached = movie || {};
    const b = bookmark || {};
    const { status, isFavorite } = normalizeStatus(bookmark);
    const title = b.movieTitleRu || b.movieTitle || b.name || cached.name || cached.nameRu || '';
    const originals = [b.movieTitleOriginal, b.originalName, cached.alternativeName, cached.originalName, cached.enName, b.movieTitle]
        .filter(value => value && value !== title);
    const genres = Array.isArray(b.genres) && b.genres.length ? b.genres : (cached.genres || []);
    const genre = genres.map(entry => (typeof entry === 'string' ? entry : entry?.name)).find(Boolean) || '';
    return {
        id,
        movieId: Number(movieId),
        title: title || id,
        original: originals[0] || '',
        year: Number(b.releaseYear || b.year || cached.year || cached.releaseYear) || null,
        kind: kindOf(b, cached),
        genre,
        poster: b.posterPath || b.posterUrl || cached.posterUrl || cached.poster?.url || (typeof cached.poster === 'string' ? cached.poster : '') || '',
        kp: positive(cached.kpRating ?? cached.ratingKp ?? cached.rating) || positive(b.kpRating),
        imdb: positive(cached.imdbRating ?? cached.ratingImdb ?? cached.rating?.imdb) || positive(b.imdbRating),
        length: Number(cached.movieLength || cached.runtime || cached.duration) || 0,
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

/**
 * The «В коллекцию» list: matching the query, the film's collections first, then recent.
 * `canCreate` when the query names no existing collection.
 */
export function pickerList(collections, movieId, query = '') {
    const q = searchKey(query);
    const list = sortCollections(collections, 'recent', query)
        .sort((a, b) => Number(inCollection(b, movieId)) - Number(inCollection(a, movieId)));
    const canCreate = Boolean(q) && !(collections || []).some(collection => searchKey(collection.name) === q);
    return { list, canCreate };
}

/** Minutes left and the share watched of a progress record with a known length. */
export function progressShare(progress) {
    const duration = Number(progress?.duration) || 0;
    const timestamp = Number(progress?.timestamp) || 0;
    if (duration <= 0) return { pct: progress?.completed ? 100 : 0, leftMin: 0 };
    const pct = progress?.completed ? 100 : Math.min(100, Math.max(0, Math.round((timestamp / duration) * 100)));
    const leftMin = progress?.completed ? 0 : Math.max(0, Math.ceil((duration - timestamp) / 60));
    return { pct, leftMin };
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
 * no play button). A finished season with no known next episode leaves the block.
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
    const share = progressShare(progress);
    const base = { item, progress, newCount: missed?.count || 0, next, ...share };

    if (item.kind === 'movie') {
        const started = Boolean(progress && (progress.timestamp > 0 || progress.completed));
        return { ...base, variant: started ? 'movie' : 'fresh', play: true };
    }
    if (!progress || !progress.episode) {
        return { ...base, variant: 'fresh', play: true, seasonEpisodes: seasonEpisodeCount(events, item.movieId, 1) };
    }
    const seasonEpisodes = seasonEpisodeCount(events, item.movieId, progress.season);
    const seasonDone = Boolean(events) && progress.completed === true
        && seasonEpisodes > 0 && Number(progress.episode) >= seasonEpisodes;
    if (seasonDone && !base.newCount) {
        return next ? { ...base, variant: 'done', play: false, pct: 100, seasonEpisodes } : null;
    }
    return { ...base, variant: 'episode', play: true, seasonEpisodes };
}

function safeCall(fn, fallback) {
    try { return fn() ?? fallback; } catch { return fallback; }
}

/** Whole days from today to an event's `airDate` ("YYYY-MM-DD"), or null. */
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
    if (!progress.completed) return { season: seasonNumber, episode };
    if (card.seasonEpisodes > 0 && episode >= card.seasonEpisodes) return { season: seasonNumber + 1, episode: 1 };
    return { season: seasonNumber, episode: episode + 1 };
}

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
        return new Intl.PluralRules(locale).select(Math.abs(Number(count) || 0));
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

/** Every id of `ids` that is not yet a key of `known`, once. */
export function missingIds(ids, known) {
    const seen = new Set();
    const out = [];
    for (const raw of ids || []) {
        const id = String(raw);
        if (!id || seen.has(id) || known.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out;
}
