// Calendar events read from the stored calendar snapshot, plus pure helpers over them.
// No network: the snapshot is written by CalendarService when the Calendar page loads,
// and Bookmarks reads it through this module for new-episode counts.

export const CALENDAR_SNAPSHOT_KEY = 'calendar_snapshot_v2';
export const MISSED_WINDOW_DAYS = 60;
export const DAYS_AHEAD = 730;
export const PROGRESS_KEY_PREFIX = 'watching_progress_';

export const EVENT_TAGS = Object.freeze({
    SEASON_PREMIERE: 'season_premiere',
    SEASON_FINALE: 'season_finale',
    FULL_SEASON: 'full_season'
});

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})/;

/** A local calendar day as "YYYY-MM-DD" (never through UTC, which moves the day). */
export function toDateKey(date = new Date()) {
    const value = date instanceof Date ? date : new Date(date);
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

/** "YYYY-MM-DD…" as a local Date at midnight, or null. */
export function parseDateKey(value) {
    const match = DATE_KEY.exec(String(value || ''));
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** The date part of a TMDB date or timestamp, untouched: TMDB gives a day without a time. */
export function normalizeAirDate(value) {
    const match = DATE_KEY.exec(String(value || ''));
    return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

export function addDays(dateKey, days) {
    const date = parseDateKey(dateKey);
    if (!date) return null;
    date.setDate(date.getDate() + days);
    return toDateKey(date);
}

/** Whole days from `fromKey` to `toKey` (negative for the past). */
export function daysBetween(fromKey, toKey) {
    const from = parseDateKey(fromKey);
    const to = parseDateKey(toKey);
    if (!from || !to) return null;
    return Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate())
        - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86400000);
}

function parsePositiveNumber(value, { allowZero = false } = {}) {
    if (typeof value === 'number') {
        return Number.isInteger(value) && (allowZero ? value >= 0 : value > 0) ? value : null;
    }
    if (typeof value === 'string') {
        const match = value.match(/(\d+)/);
        if (!match) return null;
        const number = parseInt(match[1], 10);
        return allowZero || number > 0 ? number : null;
    }
    return null;
}

/** Season and episode of a `watching_progress_*` record, parsed like ProgressService does. */
export function normalizeProgress(record) {
    if (!record || typeof record !== 'object') return null;
    return {
        season: record.season == null ? null : parsePositiveNumber(record.season, { allowZero: true }),
        episode: record.episode == null ? null : parsePositiveNumber(record.episode),
        completed: Boolean(record.completed),
        updatedAt: Number(record.updatedAt) || 0
    };
}

function tagFor(first, last, seasonEpisodes) {
    const count = Number(seasonEpisodes) || 0;
    if (first === 1 && count > 1 && last === count && last > first) return EVENT_TAGS.FULL_SEASON;
    if (first === 1) return EVENT_TAGS.SEASON_PREMIERE;
    if (count > 1 && last === count) return EVENT_TAGS.SEASON_FINALE;
    return null;
}

/**
 * Episodes of one show and season out on the same day become one event per run of
 * consecutive numbers (`episode`..`episodeEnd`), so a season dropped at once is one row.
 * Episodes get a tag; movies and undated events pass through.
 */
export function mergeEpisodeEvents(events) {
    const passThrough = [];
    const groups = new Map();
    for (const event of events || []) {
        if (!event) continue;
        if (event.isMovie || !event.airDate || !Number.isInteger(event.episode)) {
            passThrough.push(event.isMovie || !event.airDate ? { ...event } : { ...event, episodeEnd: event.episodeEnd ?? event.episode ?? null, tag: event.tag ?? null });
            continue;
        }
        const key = `${event.kinoId}|${event.season}|${event.airDate}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(event);
    }
    const merged = [];
    for (const group of groups.values()) {
        const sorted = [...group].sort((a, b) => a.episode - b.episode);
        let run = [];
        const flush = () => {
            if (!run.length) return;
            const first = run[0];
            const last = run[run.length - 1];
            const lastNumber = last.episodeEnd ?? last.episode;
            merged.push({
                ...first,
                episodeEnd: lastNumber,
                episodeName: run.length === 1 && first.episode === lastNumber ? (first.episodeName || '') : '',
                tag: tagFor(first.episode, lastNumber, first.seasonEpisodes)
            });
            run = [];
        };
        for (const event of sorted) {
            const previous = run[run.length - 1];
            if (previous && event.episode === (previous.episodeEnd ?? previous.episode)) continue; // duplicate
            if (previous && event.episode !== (previous.episodeEnd ?? previous.episode) + 1) flush();
            run.push(event);
        }
        flush();
    }
    return [...merged, ...passThrough].sort(compareEvents);
}

export function compareEvents(a, b) {
    const dateA = a.airDate || '9999-99-99';
    const dateB = b.airDate || '9999-99-99';
    if (dateA !== dateB) return dateA < dateB ? -1 : 1;
    const nameA = String(a.showName || '');
    const nameB = String(b.showName || '');
    if (nameA !== nameB) return nameA.localeCompare(nameB);
    return (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0);
}

function chromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null;
}

/**
 * Events of the snapshot for `userId`: the last 60 days, the next two years and the
 * undated ones (`airDate: null`). Each event: `{ kinoId, tmdbId, airDate, season,
 * episode, episodeEnd, isMovie, releaseKind, tag }` plus `showName`, `poster`,
 * `listStatus`, `episodeName`, `seasonEpisodes`, `prevSeasonEpisodes`. Empty for a guest,
 * another account's snapshot or no snapshot.
 */
export async function readCalendarEvents({ userId, storage = chromeStorage(), now = new Date() } = {}) {
    if (!userId || !storage) return [];
    let snapshot;
    try {
        snapshot = (await storage.get([CALENDAR_SNAPSHOT_KEY]))?.[CALENDAR_SNAPSHOT_KEY] ?? null;
    } catch {
        return [];
    }
    return snapshotEvents(snapshot, { userId, now });
}

/** The events of a snapshot object, joined with its show data and limited to the window. */
export function snapshotEvents(snapshot, { userId, now = new Date() } = {}) {
    if (!snapshot || !userId || snapshot.userId !== userId || !Array.isArray(snapshot.events)) return [];
    const today = toDateKey(now);
    const from = addDays(today, -MISSED_WINDOW_DAYS);
    const to = addDays(today, DAYS_AHEAD);
    const shows = snapshot.shows || {};
    return snapshot.events
        .filter(event => event && (!event.airDate || (event.airDate >= from && event.airDate <= to)))
        .map((event) => {
            const show = shows[String(event.kinoId)] || {};
            return {
                kinoId: String(event.kinoId),
                tmdbId: event.tmdbId ?? show.tmdbId ?? null,
                airDate: event.airDate || null,
                season: event.season ?? null,
                episode: event.episode ?? null,
                episodeEnd: event.episodeEnd ?? event.episode ?? null,
                isMovie: Boolean(event.isMovie),
                releaseKind: event.releaseKind ?? null,
                tag: event.tag ?? null,
                episodeName: event.episodeName || '',
                seasonEpisodes: event.seasonEpisodes ?? null,
                prevSeasonEpisodes: event.prevSeasonEpisodes ?? null,
                showName: show.title || event.showName || '',
                poster: show.poster || '',
                listStatus: show.listStatus || null
            };
        })
        .sort(compareEvents);
}

/**
 * Episodes of a series that came out in the last 60 days after the viewer's position
 * (`progress` is a `watching_progress_*` record). Nothing when the position has no season
 * or episode, is in season 0, or does not fit TMDB's numbering (an episode beyond the
 * season's count, as with absolute numbering). Episodes of the next season count only
 * once the position's season is finished. `events` come trimmed to the missed part.
 */
export function missedEpisodes(events, kinoId, progress, { now = new Date(), windowDays = MISSED_WINDOW_DAYS } = {}) {
    const none = { count: 0, events: [] };
    const position = normalizeProgress(progress);
    if (!position || position.season == null || position.episode == null || position.season < 1) return none;
    const id = String(kinoId);
    const today = toDateKey(now);
    const from = addDays(today, -windowDays);
    const own = (events || []).filter(event => event && !event.isMovie && String(event.kinoId) === id
        && event.airDate && Number.isInteger(event.season) && event.season >= 1 && Number.isInteger(event.episode));

    const seasonCount = own.find(event => event.season === position.season && event.seasonEpisodes > 0)?.seasonEpisodes
        ?? own.find(event => event.season === position.season + 1 && event.prevSeasonEpisodes > 0)?.prevSeasonEpisodes
        ?? null;
    if (seasonCount && position.episode > seasonCount) return none;

    const missed = [];
    let count = 0;
    for (const event of [...own].sort(compareEvents)) {
        if (event.airDate < from || event.airDate >= today) continue;
        const end = event.episodeEnd ?? event.episode;
        let start = event.episode;
        if (event.season === position.season) {
            if (end <= position.episode) continue;
            start = Math.max(start, position.episode + 1);
        } else if (event.season === position.season + 1) {
            if (!seasonCount || position.episode < seasonCount) continue;
        } else {
            continue;
        }
        count += end - start + 1;
        missed.push({ ...event, episode: start, episodeEnd: end });
    }
    return { count, events: missed };
}

/** The furthest regular episode among rated "season:episode" keys (specials left out), or null. */
export function furthestRatedEpisode(keys) {
    let best = null;
    for (const key of keys || []) {
        const match = /^(\d{1,3}):(\d{1,5})$/.exec(String(key));
        if (!match) continue;
        const season = Number(match[1]);
        const episode = Number(match[2]);
        if (season < 1 || episode < 1) continue;
        if (!best || season > best.season || (season === best.season && episode > best.episode)) best = { season, episode };
    }
    return best;
}

/**
 * Where the viewer is in a series: the further of the player's saved position and the last
 * episode they rated. A rated episode counts as watched to the end, so episodes are not
 * reported as missed after the viewer has scored them. The record keeps its other fields.
 */
export function watchedPosition(progress, ratedKeys) {
    const rated = furthestRatedEpisode(ratedKeys);
    if (!rated) return progress ?? null;
    const position = normalizeProgress(progress);
    if (position && position.season >= 1 && position.episode != null) {
        const order = position.season - rated.season || position.episode - rated.episode;
        if (order > 0) return progress;
        if (order === 0) return position.completed ? progress : { ...progress, completed: true };
    }
    return {
        ...(progress && typeof progress === 'object' ? progress : {}),
        season: rated.season,
        episode: rated.episode,
        timestamp: 0,
        completed: true,
        fromRating: true
    };
}

/**
 * Rated episode keys per series, read with `service.getEpisodeRatings(userId, id)`
 * (SeriesEpisodeRatingService), a few at a time: an empty list for a series without rated
 * episodes. A title that cannot be read is left out.
 */
export async function readRatedEpisodes(service, userId, ids, { concurrency = 6 } = {}) {
    const result = {};
    if (!service?.getEpisodeRatings || !userId) return result;
    const queue = [...new Set((ids || []).map(String).filter(id => /^\d+$/.test(id)))];
    const worker = async () => {
        while (queue.length) {
            const id = queue.shift();
            try {
                const state = await service.getEpisodeRatings(userId, Number(id));
                result[id] = Object.keys(state?.episodes || {});
            } catch { /* this title keeps the player's position only */ }
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
    return result;
}

/** `progressById` with each rated series moved to its furthest rated episode when that is further. */
export function withRatedEpisodes(progressById, ratedById) {
    const merged = { ...(progressById || {}) };
    for (const [id, keys] of Object.entries(ratedById || {})) {
        const position = watchedPosition(merged[id] ?? null, keys);
        if (position) merged[id] = position;
    }
    return merged;
}

/** The first event of a title from today on, or null. */
export function nextEvent(events, kinoId, { now = new Date() } = {}) {
    const id = String(kinoId);
    const today = toDateKey(now);
    return (events || [])
        .filter(event => event && String(event.kinoId) === id && event.airDate && event.airDate >= today)
        .sort(compareEvents)[0] || null;
}

/** All `watching_progress_*` records from local storage, keyed by Kinopoisk ID. */
export async function readWatchingProgress({ storage = chromeStorage() } = {}) {
    if (!storage) return {};
    try {
        let items;
        if (typeof storage.getKeys === 'function') {
            const keys = (await storage.getKeys()).filter(key => key.startsWith(PROGRESS_KEY_PREFIX));
            items = keys.length ? await storage.get(keys) : {};
        } else {
            items = await storage.get(null);
        }
        const progress = {};
        for (const [key, value] of Object.entries(items || {})) {
            if (!key.startsWith(PROGRESS_KEY_PREFIX)) continue;
            const record = normalizeProgress(value);
            if (record) progress[key.slice(PROGRESS_KEY_PREFIX.length)] = record;
        }
        return progress;
    } catch {
        return {};
    }
}
