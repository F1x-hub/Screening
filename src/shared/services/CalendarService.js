import {
    CALENDAR_SNAPSHOT_KEY,
    DAYS_AHEAD,
    MISSED_WINDOW_DAYS,
    addDays,
    compareEvents,
    mergeEpisodeEvents,
    normalizeAirDate,
    snapshotEvents,
    toDateKey
} from '../utils/CalendarProgress.js';

const SERIES_TYPE_HINTS = ['tv', 'series', 'anime', 'animated'];
const PLACEHOLDER_TITLES = new Set(['unknown title', 'неизвестное название']);
const FINISHED_SERIES_STATUSES = new Set(['Ended', 'Canceled']);
const RELEASED_MOVIE_STATUSES = new Set(['Released', 'Canceled']);
const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w185';

// Every open used to re-search TMDB for each tracked title and refetch its
// seasons, all at once. Results are now cached and requests run in a small pool.
// v2 keeps the last 60 days (for «Вышло, пока вас не было»), season sizes and release kinds.
const CACHE_KEY = 'calendar_cache_v2';
const SNAPSHOT_KEY = CALENDAR_SNAPSHOT_KEY;
const RETIRED_KEYS = ['calendar_cache_v1', 'calendar_snapshot_v1'];
const EVENTS_TTL_MS = 6 * 60 * 60 * 1000;
const TMDB_ID_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TMDB_ID_MISS_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_CONCURRENT_ITEMS = 6;
const MAX_CACHE_ENTRIES = 600;

function hasChromeStorage() {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

async function readStorage(key) {
    if (!hasChromeStorage()) return null;
    try {
        const result = await chrome.storage.local.get([key]);
        return result[key] ?? null;
    } catch {
        return null;
    }
}

async function writeStorage(key, value) {
    if (!hasChromeStorage()) return;
    try {
        await chrome.storage.local.set({ [key]: value });
    } catch (error) {
        console.warn('[Calendar] Cache write failed:', error);
    }
}

function pruneEntries(entries) {
    const list = Object.entries(entries || {});
    if (list.length <= MAX_CACHE_ENTRIES) return entries || {};
    return Object.fromEntries(list.sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, MAX_CACHE_ENTRIES));
}

async function getStoredUserId() {
    const user = await readStorage('user');
    return user?.uid || null;
}

/**
 * The account whose lists the calendar shows. Once Firebase has answered, its answer
 * wins, a signed-out guest included: the stored `user` copy is written after that
 * answer, so reading it first could show the previous account. The copy is used
 * only while auth is unresolved or on a page without Firebase.
 */
export async function resolveCalendarUserId() {
    const manager = typeof window !== 'undefined' ? window.firebaseManager : null;
    if (manager) {
        await manager.waitForAuthReady?.();
        const uid = manager.getCurrentUser?.()?.uid || null;
        if (uid || manager.isAuthReady) return uid;
    }
    return getStoredUserId();
}

function itemKey(item) {
    return String(item.movieId || item.kinopoiskId || item.id || '');
}

/** A movie that came out more than a year ago will not get a premiere in the window. */
function isLongReleasedMovie(item, now = new Date()) {
    if (hasSeriesHints(item)) return false;
    const year = Number(item.releaseYear || item.year || 0);
    return Number.isInteger(year) && year > 0 && year < now.getFullYear() - 1;
}

async function runPool(items, limit, worker) {
    let next = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            await worker(items[index], index);
        }
    });
    await Promise.all(runners);
}

function groupEvents(events) {
    const grouped = {};
    let total = 0;
    [...events].sort(compareEvents).forEach((event) => {
        if (!event.airDate) return;
        const [year, month] = String(event.airDate).split('-').map(Number);
        // "YYYY-MM": the page names the month in the reader's language.
        const monthKey = `${year}-${String(month).padStart(2, '0')}`;
        grouped[monthKey] = grouped[monthKey] || {};
        grouped[monthKey][event.airDate] = grouped[monthKey][event.airDate] || [];
        grouped[monthKey][event.airDate].push(event);
        total++;
    });
    return { grouped, total };
}

/** Within the calendar's reach: 60 days back, two years ahead. Undated events are kept. */
function isInWindow(airDate, now = new Date()) {
    if (!airDate) return true;
    const today = toDateKey(now);
    return airDate >= addDays(today, -MISSED_WINDOW_DAYS) && airDate <= addDays(today, DAYS_AHEAD);
}

/**
 * The page's data: `events` are all merged events in the window (past 60 days and undated
 * included) joined with `shows`; `grouped`/`total` count the dated ones from today on.
 */
function buildResult(events, shows, userId, now = new Date()) {
    const merged = snapshotEvents({ userId: userId || '_', shows, events: mergeEpisodeEvents(events) }, { userId: userId || '_', now });
    const today = toDateKey(now);
    const { grouped, total } = groupEvents(merged.filter(event => event.airDate && event.airDate >= today));
    return { grouped, total, events: merged, shows };
}

/** Last calendar result for the signed-in user, for an instant first paint. */
export async function readCalendarSnapshot({ userId: knownUserId, now = new Date() } = {}) {
    const [snapshot, userId] = await Promise.all([
        readStorage(SNAPSHOT_KEY),
        knownUserId !== undefined ? knownUserId : getStoredUserId()
    ]);
    if (!snapshot || !userId || snapshot.userId !== userId || !Array.isArray(snapshot.events)) return null;
    // Dates that left the window since the snapshot was taken drop out here.
    return buildResult(snapshot.events, snapshot.shows || {}, userId, now);
}

function resolveTMDBService(customService = null) {
    if (customService) return customService;
    if (typeof window !== 'undefined' && window.firebaseManager?.getTMDBService) {
        try {
            const svc = window.firebaseManager.getTMDBService();
            if (svc) return svc;
        } catch { /* Ignore */ }
    }
    if (typeof TMDBService !== 'undefined') {
        return new TMDBService();
    }
    if (typeof window !== 'undefined' && window.TMDBService) {
        return new window.TMDBService();
    }
    if (typeof globalThis !== 'undefined' && globalThis.TMDBService) {
        return new globalThis.TMDBService();
    }
    return null;
}

function isTmdbConfigured(tmdbService = resolveTMDBService()) {
    if (tmdbService && typeof tmdbService.isConfigured === 'function') {
        return tmdbService.isConfigured();
    }
    if (tmdbService && (tmdbService.hasDirectCredentials?.() || tmdbService.hasProxyAccess?.())) {
        return true;
    }
    const legacyConfig = typeof globalThis !== 'undefined' ? globalThis.TMDB_CONFIG : null;
    if (legacyConfig) {
        return (Array.isArray(legacyConfig.API_KEYS) && legacyConfig.API_KEYS.length > 0 && Boolean(legacyConfig.API_KEY)) ||
            Boolean(legacyConfig.TMDB_PROXY_URL);
    }
    return false;
}

function normalizeTitle(value = '') {
    return value
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9а-яё]+/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function uniqueValues(values) {
    return [...new Set(values.filter(Boolean))];
}

function getShowTitles(item) {
    return uniqueValues([
        item.movieTitleRu,
        item.movieTitle,
        item.nameRu,
        item.nameEn,
        item.name,
        item.title
    ].map((title) => String(title || '').trim())
        .filter((title) => !PLACEHOLDER_TITLES.has(title.toLowerCase())));
}

function getPrimaryTitle(item) {
    return getShowTitles(item)[0] || '';
}

function hasSeriesHints(item) {
    if (item.isSeries === true) {
        return true;
    }

    const type = String(item.type || item.kind || '').toLowerCase();
    if (SERIES_TYPE_HINTS.some((hint) => type.includes(hint))) {
        return true;
    }

    return Array.isArray(item.seasonsInfo) && item.seasonsInfo.length > 0;
}

function scoreTitlePair(source, target) {
    if (!source || !target) {
        return 0;
    }

    if (source === target) {
        return 100;
    }

    if (source.startsWith(target) || target.startsWith(source)) {
        return 88;
    }

    if (source.includes(target) || target.includes(source)) {
        return 76;
    }

    const sourceWords = source.split(' ');
    const targetWords = new Set(target.split(' '));
    const sharedWords = sourceWords.filter((word) => targetWords.has(word));

    if (!sharedWords.length) {
        return 0;
    }

    return Math.round((sharedWords.length / Math.max(sourceWords.length, targetWords.size)) * 70);
}

function chooseBestTvMatch(item, results) {
    if (!Array.isArray(results) || !results.length) {
        return null;
    }

    const titles = getShowTitles(item).map(normalizeTitle).filter(Boolean);
    const requestedYear = Number(item.releaseYear || item.year || 0);

    const scored = results.map((result) => {
        const resultTitles = uniqueValues([result.name, result.original_name]).map(normalizeTitle);
        let score = 0;

        titles.forEach((title) => {
            resultTitles.forEach((resultTitle) => {
                score = Math.max(score, scoreTitlePair(title, resultTitle));
            });
        });

        const firstAirYear = Number((result.first_air_date || '').slice(0, 4) || 0);
        if (requestedYear && firstAirYear) {
            if (requestedYear === firstAirYear) {
                score += 12;
            } else if (Math.abs(requestedYear - firstAirYear) === 1) {
                score += 6;
            }
        }

        return { result, score };
    }).sort((a, b) => b.score - a.score);

    const [best, second] = scored;
    if (!best) {
        return null;
    }

    const threshold = 52;
    if (best.score < threshold) {
        return null;
    }

    if (second && best.score < 80 && best.score - second.score < 5) {
        return null;
    }

    return best.result;
}

function chooseBestMovieMatch(item, results) {
    if (!Array.isArray(results) || !results.length) {
        return null;
    }

    const titles = getShowTitles(item).map(normalizeTitle).filter(Boolean);
    const requestedYear = Number(item.releaseYear || item.year || 0);

    const scored = results.map((result) => {
        const resultTitles = uniqueValues([result.title, result.original_title]).map(normalizeTitle);
        let score = 0;

        titles.forEach((title) => {
            resultTitles.forEach((resultTitle) => {
                score = Math.max(score, scoreTitlePair(title, resultTitle));
            });
        });

        const releaseYear = Number((result.release_date || '').slice(0, 4) || 0);
        if (requestedYear && releaseYear) {
            if (requestedYear === releaseYear) {
                score += 15; 
            } else if (Math.abs(requestedYear - releaseYear) === 1) {
                score += 8;
            }
        }

        return { result, score };
    }).sort((a, b) => b.score - a.score);

    const [best, second] = scored;
    if (!best) {
        return null;
    }

    const threshold = 65; 
    if (best.score < threshold) {
        return null;
    }

    if (second && best.score < 80 && best.score - second.score < 5) {
        return null;
    }

    return best.result;
}

async function fetchTmdbJson(url, tmdbService = resolveTMDBService()) {
    if (tmdbService && typeof tmdbService._fetchWithRotation === 'function') {
        const response = await tmdbService._fetchWithRotation(url, {
            headers: {
                Accept: 'application/json'
            }
        });
        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            throw new Error(`TMDB request failed: ${response.status} ${errorText}`);
        }
        return response.json();
    }

    if (tmdbService && typeof tmdbService.fetchJson === 'function') {
        return tmdbService.fetchJson(url);
    }

    // Direct credentials fallback
    const directKey = tmdbService?.apiKey || (typeof globalThis !== 'undefined' && globalThis.TMDB_CONFIG?.API_KEY);
    if (directKey) {
        const response = await fetch(url, {
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${directKey}`
            }
        });
        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            throw new Error(`TMDB request failed: ${response.status} ${errorText}`);
        }
        return response.json();
    }

    throw new Error('TMDBService is not available to execute TMDB request');
}

async function getTrackedItems(knownUserId) {
    const allItems = [];
    const seen = new Set();

    const addItem = (item) => {
        if (!item) return;
        const id = item.movieId || item.kinopoiskId || item.id;
        if (!id || seen.has(id)) return;
        seen.add(id);
        allItems.push(item);
    };

    const userId = knownUserId !== undefined ? knownUserId : await resolveCalendarUserId().catch(() => null);
    // A guest has no lists. The background fallback reads the stored `user` copy,
    // which can still name the previous account for a moment after sign-out.
    if (!userId) return allItems;

    // 1. Try reading from FavoriteService / local bookmarks cache
    try {
        // Check local cache first for instant resolution
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            const cacheKey = `bookmarks_cache_${userId}`;
            const cached = await chrome.storage.local.get([cacheKey]);
            const bookmarkList = cached[cacheKey]?.bookmarks || cached[cacheKey];
            if (Array.isArray(bookmarkList) && bookmarkList.length > 0) {
                for (const item of bookmarkList) {
                    if (item && (item.status === 'watching' || item.status === 'plan_to_watch')) {
                        addItem(item);
                    }
                }
                if (allItems.length > 0) return allItems;
            }
        }

        // Direct Firestore query if available
        const favService = typeof window !== 'undefined' && window.firebaseManager?.getFavoriteService
            ? window.firebaseManager.getFavoriteService()
            : (typeof FavoriteService !== 'undefined' && window.firebaseManager ? new FavoriteService(window.firebaseManager) : null);

        if (favService && typeof favService.getFavorites === 'function') {
            const [watching, planToWatch] = await Promise.all([
                favService.getFavorites(userId, 'watching').catch(() => []),
                favService.getFavorites(userId, 'plan_to_watch').catch(() => [])
            ]);
            for (const item of [...watching, ...planToWatch]) {
                addItem(item);
            }
            if (allItems.length > 0) return allItems;
        }
    } catch (error) {
        console.warn('[Calendar] FavoriteService item resolution encountered warning:', error);
    }

    if (allItems.length > 0) {
        return allItems;
    }

    // 2. Fallback to background messaging if available
    try {
        const statuses = ['watching', 'plan_to_watch'];
        for (const status of statuses) {
            const response = await new Promise((resolve) => {
                if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
                    resolve(null);
                    return;
                }
                chrome.runtime.sendMessage(
                    { action: 'getWatchlistByStatus', status: status },
                    (res) => {
                        if (chrome.runtime.lastError) {
                            resolve(null);
                            return;
                        }
                        resolve(res);
                    }
                );
            });

            if (response?.success && Array.isArray(response.items)) {
                response.items.forEach(addItem);
            }
        }
    } catch (e) {
        console.warn('[Calendar] Background message fallback failed:', e);
    }

    return allItems;
}

async function getTmdbId(item, tmdbService = resolveTMDBService()) {
    const tmdbBaseUrl = tmdbService?.baseUrl || 'https://api.themoviedb.org/3';
    const tmdbLanguage = tmdbService?.defaultLanguage || 'ru-RU';
    const isSeries = hasSeriesHints(item);
    const tmdbType = isSeries ? 'tv' : 'movie';
    const allTitles = getShowTitles(item);

    // 1. Try Find by IMDb ID (Best way)
    const imdbId = item.imdbId || item.externalId?.imdb;
    if (imdbId) {
        try {
            const data = await fetchTmdbJson(
                `${tmdbBaseUrl}/find/${encodeURIComponent(imdbId)}?external_source=imdb_id&language=${tmdbLanguage}`,
                tmdbService
            );
            const results = isSeries ? data.tv_results : data.movie_results;
            const found = results?.[0];
            if (found?.id) {
                return found.id;
            }
        } catch (e) {
            console.warn(`[Calendar] Find via IMDb failed:`, e);
        }
    }

    const year = item.releaseYear || item.year;
    const yearParamName = isSeries ? 'first_air_date_year' : 'primary_release_year';

    if (!allTitles.length) {
        console.warn('[Calendar] Skipping item without a reliable title or IMDb ID:', item.movieId || item.kinopoiskId || item.id);
        return null;
    }

    // 2. Try searching for EACH title we have
    for (const title of allTitles) {
        if (!title) continue;
        const query = encodeURIComponent(title);

        // a. Try with Year
        if (year) {
            try {
                const data = await fetchTmdbJson(
                    `${tmdbBaseUrl}/search/${tmdbType}?query=${query}&${yearParamName}=${year}&language=${tmdbLanguage}`,
                    tmdbService
                );
                const bestMatch = isSeries ? chooseBestTvMatch(item, data.results) : chooseBestMovieMatch(item, data.results);
                if (bestMatch?.id) return bestMatch.id;
            } catch { /* Ignore */ }
        }

        // b. Try without Year
        try {
            const data = await fetchTmdbJson(
                `${tmdbBaseUrl}/search/${tmdbType}?query=${query}&language=${tmdbLanguage}`,
                tmdbService
            );
            const bestMatch = isSeries ? chooseBestTvMatch(item, data.results) : chooseBestMovieMatch(item, data.results);
            if (bestMatch?.id) return bestMatch.id;
        } catch { /* Ignore */ }
    }

    console.warn(`[Calendar] Could not find ${tmdbType} on TMDB after trying all titles:`, allTitles[0]);
    return null;
}

// TMDB release types: 1 premiere, 2 limited theatrical, 3 theatrical, 4 digital, 5 physical, 6 TV.
const RELEASE_KINDS = { 1: 'premiere', 2: 'theatrical', 3: 'theatrical', 4: 'digital', 5: 'physical', 6: 'tv' };
const RELEASE_REGIONS = ['RU', 'US'];
const SHOWN_RELEASE_KINDS = ['theatrical', 'digital'];

/**
 * Dated releases of a movie, one per kind the calendar shows (in cinemas, digital), each
 * named by the type TMDB actually gave. Russian dates win over American ones, then the
 * earliest anywhere. With no typed date the primary `release_date` is used without a kind.
 */
export function pickMovieReleases(info) {
    const byKind = {};
    for (const region of info?.release_dates?.results || []) {
        for (const release of region?.release_dates || []) {
            const kind = RELEASE_KINDS[release?.type];
            const airDate = normalizeAirDate(release?.release_date);
            if (!kind || !airDate) continue;
            (byKind[kind] ||= []).push({ airDate, region: region.iso_3166_1 });
        }
    }
    const pick = (entries) => {
        for (const region of RELEASE_REGIONS) {
            const own = entries.filter(entry => entry.region === region).sort((a, b) => a.airDate.localeCompare(b.airDate));
            if (own.length) return own[0].airDate;
        }
        return [...entries].sort((a, b) => a.airDate.localeCompare(b.airDate))[0]?.airDate || null;
    };
    const releases = SHOWN_RELEASE_KINDS
        .filter(kind => byKind[kind]?.length)
        .map(kind => ({ releaseKind: kind, airDate: pick(byKind[kind]) }));
    if (releases.length) return releases;
    const primary = normalizeAirDate(info?.release_date);
    return primary ? [{ releaseKind: null, airDate: primary }] : [];
}

async function getMovieRelease(tmdbId, showName, kinoId, tmdbService = resolveTMDBService(), now = new Date()) {
    const tmdbBaseUrl = tmdbService?.baseUrl || 'https://api.themoviedb.org/3';
    const tmdbLanguage = tmdbService?.defaultLanguage || 'ru-RU';
    const info = await fetchTmdbJson(
        `${tmdbBaseUrl}/movie/${tmdbId}?append_to_response=release_dates&language=${tmdbLanguage}`,
        tmdbService
    );
    const base = { showName, kinoId, tmdbId, isMovie: true, poster: info?.poster_path ? `${TMDB_POSTER_BASE}${info.poster_path}` : '' };
    const releases = pickMovieReleases(info);
    if (!releases.length) {
        // Announced without any date yet.
        return RELEASED_MOVIE_STATUSES.has(info?.status) ? [] : [{ ...base, airDate: null, releaseKind: null }];
    }
    return releases
        .filter(release => isInWindow(release.airDate, now))
        .map(release => ({ ...base, airDate: release.airDate, releaseKind: release.releaseKind }));
}

async function getUpcomingEpisodes(tmdbId, showName, kinoId, tmdbService = resolveTMDBService(), now = new Date()) {
    const tmdbBaseUrl = tmdbService?.baseUrl || 'https://api.themoviedb.org/3';
    const tmdbLanguage = tmdbService?.defaultLanguage || 'ru-RU';
    const today = toDateKey(now);
    const windowStart = addDays(today, -MISSED_WINDOW_DAYS);

    const info = await fetchTmdbJson(
        `${tmdbBaseUrl}/tv/${tmdbId}?language=${tmdbLanguage}`,
        tmdbService
    );
    const poster = info?.poster_path ? `${TMDB_POSTER_BASE}${info.poster_path}` : '';

    // Episodes per season, for «Финал сезона», the season strip and numbering checks.
    const seasonEpisodes = {};
    for (const season of info.seasons || []) {
        if (Number.isInteger(season?.season_number)) seasonEpisodes[season.season_number] = Number(season.episode_count) || 0;
    }

    const episodes = [];
    const addedEpisodes = new Set();
    const seasonsToCheck = new Set();
    const nextSeason = info.next_episode_to_air?.season_number;
    const lastAired = info.last_episode_to_air;

    // Only seasons that can have episodes in the window: the one with the next episode,
    // the newest announced one and the one that aired in the last 60 days.
    if (nextSeason) {
        seasonsToCheck.add(nextSeason);
        if (info.number_of_seasons > nextSeason) seasonsToCheck.add(info.number_of_seasons);
    } else if (!FINISHED_SERIES_STATUSES.has(info.status) && info.number_of_seasons) {
        seasonsToCheck.add(info.number_of_seasons);
    }
    const lastAirDate = normalizeAirDate(lastAired?.air_date);
    if (lastAired?.season_number && lastAirDate && lastAirDate >= windowStart) seasonsToCheck.add(lastAired.season_number);

    let hasFutureDated = false;
    let undatedSeason = null;
    for (const seasonNumber of seasonsToCheck) {
        const season = await fetchTmdbJson(
            `${tmdbBaseUrl}/tv/${tmdbId}/season/${seasonNumber}?language=${tmdbLanguage}`,
            tmdbService
        );
        const list = season.episodes || [];
        seasonEpisodes[seasonNumber] = Math.max(seasonEpisodes[seasonNumber] || 0, list.length);

        for (const episode of list) {
            const airDate = normalizeAirDate(episode.air_date);
            if (!airDate) {
                if (seasonNumber > 0) undatedSeason = undatedSeason ?? seasonNumber;
                continue;
            }
            if (airDate >= today) hasFutureDated = true;
            if (!isInWindow(airDate, now)) continue;

            const dedupeKey = `${tmdbId}_${episode.season_number}_${episode.episode_number}_${airDate}`;
            if (addedEpisodes.has(dedupeKey)) continue;
            addedEpisodes.add(dedupeKey);
            episodes.push({
                showName,
                kinoId,
                tmdbId,
                season: episode.season_number,
                episode: episode.episode_number,
                episodeName: episode.name || '',
                airDate,
                poster
            });
        }
    }

    for (const episode of episodes) {
        episode.seasonEpisodes = seasonEpisodes[episode.season] || null;
        episode.prevSeasonEpisodes = seasonEpisodes[episode.season - 1] || null;
    }

    // An announced season with no dated episode ahead goes to «Дата пока неизвестна».
    if (!hasFutureDated && !FINISHED_SERIES_STATUSES.has(info.status)) {
        const announced = (info.seasons || [])
            .filter(season => season?.season_number > 0)
            .sort((a, b) => b.season_number - a.season_number)[0];
        const announcedDate = normalizeAirDate(announced?.air_date);
        const season = undatedSeason
            ?? (announced && (!announcedDate || announcedDate >= today) ? announced.season_number : null);
        if (season) {
            episodes.push({
                showName, kinoId, tmdbId, season, episode: null, airDate: null, poster,
                seasonEpisodes: seasonEpisodes[season] || null, prevSeasonEpisodes: seasonEpisodes[season - 1] || null
            });
        }
    }

    return episodes;
}

function chooseShowPoster(item, events) {
    const own = item.posterPath || item.posterUrl || item.poster || '';
    if (/^https?:\/\//i.test(own)) return own;
    return events.find(event => event.poster)?.poster || '';
}

/**
 * Loads the calendar for the user's «Смотрю» and «Буду смотреть». `onProgress(result,
 * { done, total })` reports after each title, so the page shows what is found while
 * the rest loads; the final result is also written as the snapshot for the next open.
 */
export async function fetchCalendarEpisodes(options = {}) {
    const tmdbService = resolveTMDBService(options.tmdbService);
    if (!isTmdbConfigured(tmdbService)) {
        throw new Error('TMDB API key is not configured');
    }

    const useCache = options.useCache !== false && hasChromeStorage();
    const now = options.now || new Date();
    const userId = options.userId !== undefined
        ? options.userId
        : (options.items ? await getStoredUserId() : await resolveCalendarUserId().catch(() => null));
    const items = options.items || await getTrackedItems(userId);
    const writeSnapshot = async (events, shows) => {
        if (!useCache || !userId) return;
        await writeStorage(SNAPSHOT_KEY, { userId, at: Date.now(), shows, events: mergeEpisodeEvents(events) });
        try { await chrome.storage.local.remove?.(RETIRED_KEYS); } catch { /* Nothing to clean. */ }
    };
    if (!items.length) {
        await writeSnapshot([], {});
        return buildResult([], {}, userId, now);
    }

    const cache = useCache ? (await readStorage(CACHE_KEY)) || {} : {};
    cache.ids = cache.ids || {};
    cache.events = cache.events || {};
    const allEvents = [];
    const shows = {};
    const relevantItems = items.filter(item => !isLongReleasedMovie(item, now));
    let done = 0;
    const report = () => options.onProgress?.(buildResult(allEvents, shows, userId, now), { done, total: relevantItems.length });
    report();

    await runPool(relevantItems, MAX_CONCURRENT_ITEMS, async (item) => {
        try {
            const key = itemKey(item);
            const isSeries = hasSeriesHints(item);
            let tmdbId = item.tmdbId || null;
            if (!tmdbId) {
                const cachedId = key ? cache.ids[key] : null;
                const ttl = cachedId?.tmdbId ? TMDB_ID_TTL_MS : TMDB_ID_MISS_TTL_MS;
                if (cachedId && Date.now() - cachedId.at < ttl) {
                    tmdbId = cachedId.tmdbId;
                } else {
                    tmdbId = await getTmdbId(item, tmdbService);
                    if (key) cache.ids[key] = { tmdbId: tmdbId || null, at: Date.now() };
                }
            }
            if (!tmdbId) return;

            const eventsKey = `${isSeries ? 'tv' : 'movie'}:${tmdbId}`;
            const cachedEvents = cache.events[eventsKey];
            let events;
            if (cachedEvents && Date.now() - cachedEvents.at < EVENTS_TTL_MS) {
                events = cachedEvents.events;
            } else {
                events = isSeries
                    ? await getUpcomingEpisodes(tmdbId, getPrimaryTitle(item), key, tmdbService, now)
                    : await getMovieRelease(tmdbId, getPrimaryTitle(item), key, tmdbService, now);
                cache.events[eventsKey] = { at: Date.now(), events };
            }

            const own = events.filter(event => isInWindow(event.airDate, now));
            if (!own.length) return;
            // Names, posters and links come from the user's own list entry.
            const kinoId = String(item.movieId || item.kinopoiskId || item.id || own[0].kinoId);
            shows[kinoId] = {
                title: getPrimaryTitle(item) || own[0].showName || '',
                poster: chooseShowPoster(item, own),
                listStatus: item.status || null,
                tmdbId,
                isMovie: !isSeries
            };
            allEvents.push(...own.map(({ poster: _poster, ...event }) => ({ ...event, showName: shows[kinoId].title, kinoId, tmdbId })));
        } catch (error) {
            console.warn('[Calendar] Failed to resolve item', getPrimaryTitle(item), error);
        } finally {
            done++;
            report();
        }
    });

    if (useCache) {
        await writeStorage(CACHE_KEY, { ids: pruneEntries(cache.ids), events: pruneEntries(cache.events) });
    }
    await writeSnapshot(allEvents, shows);

    return buildResult(allEvents, shows, userId, now);
}

export {
    isTmdbConfigured,
    getTrackedItems,
    getTmdbId,
    getMovieRelease,
    getUpcomingEpisodes
};
