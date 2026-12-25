import assert from 'node:assert/strict';
import {
    fetchCalendarEpisodes,
    isTmdbConfigured,
    getTrackedItems,
    getTmdbId,
    getMovieRelease,
    getUpcomingEpisodes
} from '../src/shared/services/CalendarService.js';
import Utils from '../src/shared/utils/Utils.js';

globalThis.Utils = Utils; // calendar.html loads it before the view

console.log('🧪 Running CalendarService Test Suite...');

// Mock TMDBService with Proxy Access (hasProxyAccess = true, hasDirectCredentials = false)
class MockTMDBServiceProxy {
    constructor() {
        this.baseUrl = 'https://api.themoviedb.org/3';
        this.defaultLanguage = 'ru-RU';
    }
    hasDirectCredentials() {
        return false;
    }
    hasProxyAccess() {
        return true;
    }
    isConfigured() {
        return true;
    }
    async _fetchWithRotation(url) {
        if (url.includes('/find/tt1234567')) {
            return {
                ok: true,
                json: async () => ({
                    tv_results: [{ id: 101, name: 'Mock Series' }],
                    movie_results: []
                })
            };
        }
        if (url.includes('/tv/101/season/1')) {
            const futureDate = new Date();
            futureDate.setDate(futureDate.getDate() + 10);
            const airDate = futureDate.toISOString().split('T')[0];

            return {
                ok: true,
                json: async () => ({
                    episodes: [
                        { season_number: 1, episode_number: 1, name: 'Episode 1', air_date: airDate }
                    ]
                })
            };
        }
        if (url.includes('/tv/101')) {
            return {
                ok: true,
                json: async () => ({
                    id: 101,
                    name: 'Mock Series',
                    number_of_seasons: 1,
                    next_episode_to_air: { season_number: 1, episode_number: 1 }
                })
            };
        }
        if (url.includes('/movie/202')) {
            const futureDate = new Date();
            futureDate.setDate(futureDate.getDate() + 20);
            const airDate = futureDate.toISOString().split('T')[0];
            return {
                ok: true,
                json: async () => ({
                    id: 202,
                    title: 'Mock Movie',
                    release_date: airDate
                })
            };
        }
        if (url.toLowerCase().includes('/search/movie?query=mock%20movie')) {
            return {
                ok: true,
                json: async () => ({
                    results: [{ id: 202, title: 'Mock Movie', release_date: '2026-09-01' }]
                })
            };
        }
        return {
            ok: false,
            status: 404,
            text: async () => 'Not found'
        };
    }
}

// 1. isTmdbConfigured with Mock TMDBService Proxy
assert.equal(isTmdbConfigured(new MockTMDBServiceProxy()), true, 'isTmdbConfigured must return true when proxy is enabled');

// 2. Unconfigured Service Test
class UnconfiguredTMDBService {
    isConfigured() { return false; }
    hasDirectCredentials() { return false; }
    hasProxyAccess() { return false; }
}
assert.equal(isTmdbConfigured(new UnconfiguredTMDBService()), false, 'isTmdbConfigured must return false when unconfigured');

// 3. fetchCalendarEpisodes throws when unconfigured
await assert.rejects(
    async () => {
        await fetchCalendarEpisodes({ tmdbService: new UnconfiguredTMDBService(), items: [{ id: 1 }] });
    },
    /TMDB API key is not configured/,
    'fetchCalendarEpisodes must reject when TMDB is unconfigured'
);

// 4. Empty items handling
const emptyResult = await fetchCalendarEpisodes({
    tmdbService: new MockTMDBServiceProxy(),
    items: []
});
assert.deepEqual(emptyResult.grouped, {}, 'Empty items must yield an empty grouped object');
assert.equal(emptyResult.total, 0, 'Empty items must yield 0 total');
assert.deepEqual(emptyResult.events, [], 'Empty items must yield no events');

// 5. Resolving series via IMDb and fetching upcoming episodes
const mockSeriesItem = {
    movieId: 1001,
    movieTitleRu: 'Тестовый Сериал',
    imdbId: 'tt1234567',
    isSeries: true
};

const result = await fetchCalendarEpisodes({
    tmdbService: new MockTMDBServiceProxy(),
    items: [mockSeriesItem]
});

assert.equal(result.total, 1, 'Should resolve 1 upcoming episode');
const monthKeys = Object.keys(result.grouped);
assert.equal(monthKeys.length, 1, 'Should have 1 grouped month');
const dayKeys = Object.keys(result.grouped[monthKeys[0]]);
assert.equal(dayKeys.length, 1, 'Should have 1 grouped day');
const event = result.grouped[monthKeys[0]][dayKeys[0]][0];
assert.equal(event.showName, 'Тестовый Сериал');
assert.equal(event.kinoId, '1001', 'Kinopoisk IDs are strings in events');
assert.equal(event.tmdbId, 101);
assert.equal(event.season, 1);
assert.equal(event.episode, 1);

// 6. Resolving movie via Title and fetching release
const mockMovieItem = {
    movieId: 2002,
    movieTitle: 'Mock Movie',
    isSeries: false
};

const movieResult = await fetchCalendarEpisodes({
    tmdbService: new MockTMDBServiceProxy(),
    items: [mockMovieItem]
});

assert.equal(movieResult.total, 1, 'Should resolve 1 movie release');
const movieMonthKeys = Object.keys(movieResult.grouped);
const movieDayKeys = Object.keys(movieResult.grouped[movieMonthKeys[0]]);
const movieEvent = movieResult.grouped[movieMonthKeys[0]][movieDayKeys[0]][0];
assert.equal(movieEvent.showName, 'Mock Movie');
assert.equal(movieEvent.kinoId, '2002');
assert.equal(movieEvent.tmdbId, 202);
assert.equal(movieEvent.isMovie, true);

// 7. Load cost: long-released movies make no requests; finished shows fetch no seasons.
{
    const urls = [];
    class CountingTmdb extends MockTMDBServiceProxy {
        async _fetchWithRotation(url) {
            urls.push(url);
            if (url.includes('/tv/303')) {
                return { ok: true, json: async () => ({ id: 303, status: 'Ended', number_of_seasons: 5, last_episode_to_air: { season_number: 5 } }) };
            }
            return super._fetchWithRotation(url);
        }
    }
    const thisYear = new Date().getFullYear();
    const counted = await fetchCalendarEpisodes({
        tmdbService: new CountingTmdb(),
        useCache: false,
        items: [
            { movieId: 4004, movieTitle: 'Old Classic', year: thisYear - 30, isSeries: false },
            { movieId: 3003, movieTitle: 'Finished Show', tmdbId: 303, isSeries: true }
        ]
    });
    assert.equal(counted.total, 0);
    assert.ok(!urls.some(url => /Old%20Classic|search\/movie/.test(url)), 'a movie released decades ago is not looked up');
    assert.ok(!urls.some(url => url.includes('/season/')), 'an ended show needs no season requests');
    assert.equal(urls.length, 1, 'one details request for the ended show and nothing else');
}

// 8. Cache: a second open reuses TMDB IDs and events instead of refetching; snapshot paints instantly.
{
    const store = { user: { uid: 'u1' } };
    globalThis.chrome = { storage: { local: {
        get: async keys => Object.fromEntries(keys.filter(key => key in store).map(key => [key, structuredClone(store[key])])),
        set: async values => { Object.assign(store, structuredClone(values)); }
    } } };
    let requests = 0;
    class CountingTmdb extends MockTMDBServiceProxy {
        async _fetchWithRotation(url) { requests++; return super._fetchWithRotation(url); }
    }
    const items = [{ ...mockSeriesItem }];
    const first = await fetchCalendarEpisodes({ tmdbService: new CountingTmdb(), items });
    const afterFirst = requests;
    assert.ok(afterFirst > 0);
    const second = await fetchCalendarEpisodes({ tmdbService: new CountingTmdb(), items });
    assert.equal(requests, afterFirst, 'second open is served from the cache');
    assert.deepEqual(second, first);
    const { readCalendarSnapshot } = await import('../src/shared/services/CalendarService.js');
    const snapshot = await readCalendarSnapshot();
    assert.equal(snapshot.total, 1, 'snapshot of the last result is available for the first paint');
    delete globalThis.chrome;
}

// 8b. TMDB that does not answer takes nothing away: known dates stay, «not found» is not remembered,
//     and without a single answer the saved calendar is left alone.
{
    const store = { user: { uid: 'u1' } };
    globalThis.chrome = { storage: { local: {
        get: async keys => Object.fromEntries(keys.filter(key => key in store).map(key => [key, structuredClone(store[key])])),
        set: async values => { Object.assign(store, structuredClone(values)); }
    } } };
    let status = 0;
    class SilentTmdb extends MockTMDBServiceProxy {
        async _fetchWithRotation(url) {
            if (!status) return super._fetchWithRotation(url);
            if (status === 'no network') throw new TypeError('Failed to fetch');
            return { ok: false, status, text: async () => '' };
        }
    }
    const tmdbService = new SilentTmdb();
    const items = [{ ...mockSeriesItem }];
    const first = await fetchCalendarEpisodes({ tmdbService, items });
    const age = entries => Object.values(entries).forEach(entry => { entry.at = 1; });
    age(store.calendar_cache_v2.events);
    age(store.calendar_cache_v2.ids);
    status = 'no network';
    assert.deepEqual((await fetchCalendarEpisodes({ tmdbService, items })).events, first.events, 'outdated dates are better than none');

    delete store.calendar_cache_v2;
    const snapshot = structuredClone(store.calendar_snapshot_v2);
    await assert.rejects(fetchCalendarEpisodes({ tmdbService, items }), /Failed to fetch/);
    assert.deepEqual(store.calendar_snapshot_v2, snapshot, 'the saved calendar is not replaced by an empty one');
    assert.equal(store.calendar_cache_v2, undefined, 'the title is looked up again next time');

    status = 404;
    assert.deepEqual((await fetchCalendarEpisodes({ tmdbService, items: [{ ...mockSeriesItem, tmdbId: 101 }] })).events, [], 'a title removed from TMDB is an answer');
    delete globalThis.chrome;
}

// 9. Countdown wording, month and weekday names follow the page language.
{
    const { i18n } = await import('../src/shared/i18n/I18n.js');
    const { formatCountdown, formatMonthTitle, parseLocalDate, buildAgenda, renderAgenda, renderEmptyState, renderWeek, buildWeek } =
        await import('../src/pages/calendar/CalendarView.js');
    const previous = i18n.currentLocale;
    const now = new Date(2027, 0, 1);
    const premiere = [{ kinoId: '1', isMovie: true, showName: 'X', airDate: '2027-01-03', releaseKind: 'theatrical', listStatus: 'plan_to_watch' }];

    i18n.currentLocale = 'ru';
    assert.equal(formatCountdown(0).text, 'Сегодня');
    assert.equal(formatCountdown(1).text, 'Завтра');
    assert.equal(formatCountdown(3).text, 'через 3 дня');
    assert.equal(formatCountdown(11).text, 'через 11 дней');
    assert.equal(formatCountdown(21).text, 'через 21 день');
    assert.equal(formatCountdown(22).text, 'через 22 дня');
    assert.equal(formatCountdown(25).text, 'через 25 дней');
    assert.equal(formatCountdown(-1).text, 'вчера');
    assert.equal(formatCountdown(-5).text, '5 дней назад');
    assert.equal(formatMonthTitle('2027-01'), 'Январь 2027');
    const ruAgenda = renderAgenda(buildAgenda(premiere, { now }), { now });
    assert.match(ruAgenda, /Премьера в кино/);
    assert.match(ruAgenda, /через 2 дня/);
    assert.match(ruAgenda, /воскресенье/);

    i18n.currentLocale = 'en';
    assert.equal(formatCountdown(0).text, 'Today');
    assert.equal(formatCountdown(1).text, 'Tomorrow');
    assert.equal(formatCountdown(2).text, 'in 2 days');
    assert.equal(formatCountdown(21).text, 'in 21 days');
    assert.equal(formatMonthTitle('2027-01'), 'January 2027');
    const enAgenda = renderAgenda(buildAgenda(premiere, { now }), { now });
    assert.match(enAgenda, /In cinemas/);
    assert.match(enAgenda, /in 2 days/);
    assert.match(enAgenda, /Sunday/, 'weekday names come from the page language');
    const enWeek = renderWeek(buildWeek(premiere, { now }), { offset: 0 });
    assert.doesNotMatch(renderEmptyState() + enAgenda + enWeek, /[А-Яа-яЁё]/, 'no Russian text in the English calendar');

    i18n.currentLocale = previous;
    assert.equal(parseLocalDate('2026-03-01').getDate(), 1, 'YYYY-MM-DD is a local date, not UTC midnight');
}

// 10. Months are grouped by "YYYY-MM", not by a Russian month name.
{
    const keys = Object.keys(result.grouped);
    assert.ok(keys.every(key => /^\d{4}-\d{2}$/.test(key)), `month keys are YYYY-MM: ${keys.join(', ')}`);
}

// 11. A signed-out guest never sees the previous account's lists. Firebase has already
//     answered "no user" while the stored `user` copy still names the old account.
{
    const store = {
        user: { uid: 'old-account' },
        'bookmarks_cache_old-account': { bookmarks: [{ movieId: 7, movieTitle: 'Old Show', status: 'watching', isSeries: true }] },
        calendar_snapshot_v2: { userId: 'old-account', at: Date.now(), shows: {}, events: [{ kinoId: '7', airDate: '2999-01-01', showName: 'Old Show' }] }
    };
    globalThis.chrome = {
        storage: { local: {
            get: async keys => Object.fromEntries([].concat(keys).filter(key => key in store).map(key => [key, structuredClone(store[key])])),
            set: async values => { Object.assign(store, structuredClone(values)); }
        } }
    };
    globalThis.window = { firebaseManager: { isAuthReady: true, waitForAuthReady: async () => null, getCurrentUser: () => null } };
    const { resolveCalendarUserId, readCalendarSnapshot } = await import('../src/shared/services/CalendarService.js');

    assert.equal(await resolveCalendarUserId(), null, 'a resolved guest is a guest, whatever the stored copy says');
    assert.deepEqual(await getTrackedItems(), [], 'no lists of the previous account for a guest');
    const guestResult = await fetchCalendarEpisodes({ tmdbService: new MockTMDBServiceProxy() });
    assert.equal(guestResult.total, 0);
    assert.equal(store.calendar_snapshot_v2.userId, 'old-account', 'a guest load writes no snapshot');
    assert.equal(await readCalendarSnapshot({ userId: null }), null, 'no snapshot paint for a guest');

    // While Firebase has not answered yet, the stored copy is the best guess for the signed-in account.
    globalThis.window = { firebaseManager: { isAuthReady: false, waitForAuthReady: async () => null, getCurrentUser: () => null } };
    assert.equal(await resolveCalendarUserId(), 'old-account');
    assert.equal((await getTrackedItems()).length, 1);

    // A signed-in account reads its own cache.
    globalThis.window = { firebaseManager: { isAuthReady: true, waitForAuthReady: async () => null, getCurrentUser: () => ({ uid: 'old-account' }) } };
    assert.equal((await getTrackedItems()).length, 1);

    // Without a saved copy the lists are read; one that could not be read is a failure, not «nothing comes out»,
    // and the saved calendar (Bookmarks shows new episodes from it) stays.
    const saved = structuredClone(store.calendar_snapshot_v2);
    delete store['bookmarks_cache_old-account'];
    let answers = { watching: [{ movieId: 7, status: 'watching' }], plan_to_watch: [{ movieId: 8, status: 'plan_to_watch' }, { movieId: 7, status: 'watching' }] };
    window.firebaseManager.getFavoriteService = () => ({
        getFavorites: async (uid, status, sort, direction, { throwOnError }) => {
            assert.equal(throwOnError, true);
            if (answers[status] instanceof Error) throw answers[status];
            return answers[status];
        }
    });
    assert.deepEqual((await getTrackedItems()).map(item => item.movieId), [7, 8], 'both lists, each title once');
    answers = { ...answers, plan_to_watch: Object.assign(new Error('no answer'), { code: 'unavailable' }) };
    await assert.rejects(fetchCalendarEpisodes({ tmdbService: new MockTMDBServiceProxy() }), { code: 'unavailable' });
    assert.deepEqual(store.calendar_snapshot_v2, saved);

    delete globalThis.window;
    delete globalThis.chrome;
}

// 12. The page is translated and follows auth: static strings carry data-i18n, the page
//     waits for auth before a guest or personal state and listens for sign-in elsewhere.
{
    const { readFileSync } = await import('node:fs');
    const { locales } = await import('../src/shared/i18n/locales.js');
    const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
    const html = read('../src/pages/calendar/calendar.html');
    const page = read('../src/pages/calendar/calendar.js');
    const view = read('../src/pages/calendar/CalendarView.js');
    for (const key of ['title', 'loading_label', 'view_agenda', 'view_month', 'filter_all', 'only_watching', 'page_title']) {
        assert.ok(html.includes(`calendar.${key}`), `calendar.html translates calendar.${key}`);
    }
    const usedKeys = new Set([...(html + page + view).matchAll(/calendar\.([a-z_]+)/g)]
        .map(match => match[1])
        .filter(key => !['html', 'js', 'css'].includes(key)));
    for (const key of usedKeys) {
        assert.ok(locales.en.calendar[key], `en calendar.${key} exists`);
        assert.ok(locales.ru.calendar[key], `ru calendar.${key} exists`);
    }
    for (const key of Object.keys(locales.en.calendar)) assert.ok(locales.ru.calendar[key], `ru calendar.${key} exists`);
    assert.doesNotMatch(page + view, /[А-Яа-яЁё]/, 'calendar scripts hold no hardcoded Russian text');
    assert.match(page, /getVisitor/, 'an unresolved auth state is not treated as a guest');
    assert.match(page, /authStateChanged/);
    assert.match(page, /SETTINGS_UPDATED/);
}

// 13. The 60-day window, season sizes, a season dropped at once and undated seasons.
{
    const { addDays, toDateKey } = await import('../src/shared/utils/CalendarProgress.js');
    const now = new Date(2026, 11, 2, 12);
    const today = toDateKey(now);
    class WindowTmdb extends MockTMDBServiceProxy {
        async _fetchWithRotation(url) {
            const json = body => ({ ok: true, json: async () => body });
            if (url.includes('/tv/500/season/2')) {
                return json({ episodes: [
                    { season_number: 2, episode_number: 1, air_date: addDays(today, -90) },
                    { season_number: 2, episode_number: 2, air_date: addDays(today, -59) },
                    { season_number: 2, episode_number: 3, air_date: addDays(today, -10) }
                ] });
            }
            if (url.includes('/tv/500')) {
                return json({ id: 500, status: 'Returning Series', number_of_seasons: 3,
                    seasons: [{ season_number: 1, episode_count: 8 }, { season_number: 2, episode_count: 3 }, { season_number: 3, episode_count: 0, air_date: null }],
                    last_episode_to_air: { season_number: 2, air_date: addDays(today, -10) } });
            }
            if (url.includes('/tv/501/season/1')) {
                return json({ episodes: Array.from({ length: 8 }, (_, i) => ({ season_number: 1, episode_number: i + 1, air_date: addDays(today, 7) })) });
            }
            if (url.includes('/tv/501')) {
                return json({ id: 501, status: 'Returning Series', number_of_seasons: 1, seasons: [{ season_number: 1, episode_count: 8 }],
                    next_episode_to_air: { season_number: 1, air_date: addDays(today, 7) } });
            }
            if (url.includes('/movie/502')) {
                return json({ id: 502, status: 'Post Production', release_date: addDays(today, 30), release_dates: { results: [
                    { iso_3166_1: 'US', release_dates: [{ type: 3, release_date: `${addDays(today, 30)}T00:00:00.000Z` }, { type: 4, release_date: `${addDays(today, 75)}T00:00:00.000Z` }] },
                    { iso_3166_1: 'RU', release_dates: [{ type: 3, release_date: `${addDays(today, 31)}T00:00:00.000Z` }] }
                ] } });
            }
            if (url.includes('/movie/503')) return json({ id: 503, status: 'In Production', release_dates: { results: [] } });
            return super._fetchWithRotation(url);
        }
    }
    let lastProgress = null;
    const progressCalls = [];
    const result = await fetchCalendarEpisodes({
        tmdbService: new WindowTmdb(),
        useCache: false,
        now,
        items: [
            { movieId: 50, movieTitle: 'Window Show', tmdbId: 500, isSeries: true, status: 'watching' },
            { movieId: 51, movieTitle: 'Drop Show', tmdbId: 501, isSeries: true, status: 'plan_to_watch' },
            { movieId: 52, movieTitle: 'New Film', tmdbId: 502, isSeries: false, status: 'plan_to_watch', year: 2026 },
            { movieId: 53, movieTitle: 'Far Film', tmdbId: 503, isSeries: false, status: 'plan_to_watch', year: 2027 }
        ],
        onProgress: (partial, progress) => { lastProgress = progress; progressCalls.push(progress.done); }
    });
    assert.deepEqual(lastProgress, { done: 4, total: 4 }, 'progress reports every title');
    assert.equal(progressCalls[0], 0, 'progress starts before the first title resolves');

    const show = result.events.filter(event => event.kinoId === '50' && event.airDate);
    assert.deepEqual(show.map(event => event.episode), [2, 3], 'past episodes stay for 60 days, older ones go');
    assert.equal(show[0].seasonEpisodes, 3);
    assert.equal(show[0].prevSeasonEpisodes, 8);
    assert.equal(show[1].tag, 'season_finale');
    assert.ok(result.events.some(event => event.kinoId === '50' && event.airDate === null && event.season === 3), 'an announced season without dates is undated');

    const drop = result.events.filter(event => event.kinoId === '51');
    assert.equal(drop.length, 1, 'eight episodes on one day are one event');
    assert.equal(drop[0].episodeEnd, 8);
    assert.equal(drop[0].tag, 'full_season');
    assert.equal(drop[0].listStatus, 'plan_to_watch');

    const film = result.events.filter(event => event.kinoId === '52');
    assert.deepEqual(film.map(event => `${event.releaseKind}:${event.airDate}`), [`theatrical:${addDays(today, 31)}`, `digital:${addDays(today, 75)}`],
        'the Russian cinema date wins and the digital date comes from the type TMDB gave');
    assert.ok(result.events.some(event => event.kinoId === '53' && event.airDate === null), 'a film without any date is undated');
    assert.equal(result.total, 3, 'grouped counts dated events from today on');
}

// 14. A TMDB date stays the same day in any timezone.
{
    const { execFileSync } = await import('node:child_process');
    const script = "import('./src/shared/utils/CalendarProgress.js').then(m => { process.stdout.write([m.normalizeAirDate('2026-12-18T00:00:00.000Z'), m.toDateKey(m.parseDateKey('2026-12-18')), String(m.daysBetween('2026-12-02', '2026-12-18'))].join(',')); })";
    for (const tz of ['America/Los_Angeles', 'Europe/Moscow', 'Pacific/Kiritimati']) {
        const out = execFileSync(process.execPath, ['--no-warnings', '-e', script], { cwd: new URL('..', import.meta.url), env: { ...process.env, TZ: tz } }).toString();
        assert.equal(out, '2026-12-18,2026-12-18,16', `dates are not shifted in ${tz}`);
    }
}

// 15. Limits: a week column shows three events, the agenda 30 days, a month cell three posters.
{
    const { i18n } = await import('../src/shared/i18n/I18n.js');
    const view = await import('../src/pages/calendar/CalendarView.js');
    const { addDays, toDateKey } = await import('../src/shared/utils/CalendarProgress.js');
    i18n.currentLocale = 'ru';
    const now = new Date(2026, 11, 2, 12);
    const today = toDateKey(now);
    const nine = Array.from({ length: 9 }, (_, i) => ({ kinoId: String(100 + i), showName: `Show ${i}`, season: 1, episode: 1, episodeEnd: 1, airDate: today, listStatus: 'watching' }));
    const week = view.buildWeek(nine, { now });
    assert.equal(week.length, 7);
    assert.equal(week[0].date.getDay(), 1, 'weeks start on Monday');
    assert.ok(week.find(day => day.isToday));
    assert.ok(week.filter(day => day.isPast).every(day => day.key < today));
    const weekHtml = view.renderWeek(week, { offset: 0 });
    assert.equal((weekHtml.match(/class="cal-wev"/g) || []).length, 3, 'three events per column');
    assert.match(weekHtml, /ещё 6/);
    assert.equal((view.renderWeek(week, { offset: 0, openDay: today }).match(/class="cal-wev"/g) || []).length, 9, 'an opened column shows all');
    assert.match(weekHtml, /data-action="week-prev"[^>]*disabled/, 'no going back before this week');

    const spread = Array.from({ length: 90 }, (_, i) => ({ kinoId: '1', showName: 'S', season: 1, episode: i + 1, episodeEnd: i + 1, airDate: addDays(today, i) }));
    const agenda = view.buildAgenda([...spread, { kinoId: '2', showName: 'T', season: 2, episode: null, airDate: null }], { now });
    assert.equal(agenda.groups.length, 31, 'today and the next 30 days');
    assert.equal(agenda.rest, 59);
    assert.equal(agenda.tba.length, 1);
    assert.equal(view.buildAgenda(spread, { now, days: 60 }).groups.length, 61, '«Показать ещё» adds 30 days');
    const agendaHtml = view.renderAgenda(agenda, { now });
    assert.match(agendaHtml, /Дальше ещё 59 событий/);
    assert.match(agendaHtml, /Дата пока неизвестна/);

    const sameShowTwice = [...nine, { ...nine[0], episode: 2, episodeEnd: 2 }];
    const month = view.buildMonth(sameShowTwice, { now });
    assert.equal(month.cells.length, 42);
    const cell = month.cells.find(item => item.key === today);
    assert.equal(cell.titles.length, 9, 'each title once per day');
    const monthHtml = view.renderMonthView(month, { selectedDay: today, events: sameShowTwice, now });
    assert.match(monthHtml, /\+6/);
    assert.match(monthHtml, /data-action="month-prev"[^>]*disabled/);
    assert.match(view.renderMonthView(view.buildMonth([], { now, offset: view.MONTHS_AHEAD }), { offset: view.MONTHS_AHEAD, selectedDay: today, now }), /data-action="month-next"[^>]*disabled/, 'no further than 23 months ahead');

    // Missed block: five rows, hidden titles left out, «Смотрю» only.
    const missedEvents = Array.from({ length: 7 }, (_, i) => ({ kinoId: String(200 + i), showName: `M${i}`, season: 1, episode: 3, episodeEnd: 3, seasonEpisodes: 8, airDate: addDays(today, -3 - i), listStatus: 'watching' }));
    missedEvents.push({ kinoId: '300', showName: 'Plan', season: 1, episode: 3, episodeEnd: 3, seasonEpisodes: 8, airDate: addDays(today, -2), listStatus: 'plan_to_watch' });
    const progress = Object.fromEntries([...Array.from({ length: 7 }, (_, i) => String(200 + i)), '300'].map(id => [id, { season: 1, episode: 2, completed: true }]));
    const rows = view.buildMissed(missedEvents, progress, { now, hidden: new Set(['206']) });
    assert.equal(rows.length, 6, 'hidden and plan-to-watch titles are left out');
    const missedHtml = view.renderMissed(rows, { hiddenCount: 1, now });
    assert.equal((missedHtml.match(/class="cal-missed-row"/g) || []).length, 5);
    assert.match(missedHtml, /Показать ещё 1/);
    assert.match(missedHtml, /Смотреть 3 серию/);
    assert.match(missedHtml, /autoplay=true&amp;season=1&amp;episode=3/, 'the button names the first missed episode');
    assert.match(missedHtml, /Скрыто: 1/);
    assert.equal(view.renderMissed([], { hiddenCount: 0 }), '');
}

// 16. Reminders: pruning, and the background check shows each one once on its day.
{
    const { pruneReminders } = await import('../src/shared/services/CalendarReminderService.js');
    const now = new Date(2026, 11, 2, 12);
    const pruned = pruneReminders([
        { id: 'a', kinoId: 1, airDate: '2026-11-01', title: 'Old' },
        { id: 'b', kinoId: 2, airDate: '2026-12-02', title: 'Today', text: 'S1E1' },
        { id: 'b', kinoId: 2, airDate: '2026-12-02', title: 'Dup' },
        { id: 'c', kinoId: 3, airDate: 'soon' }
    ], now);
    assert.deepEqual(pruned.map(item => item.id), ['b']);
    assert.equal(pruned[0].kinoId, '2');

    const { createRequire } = await import('node:module');
    const reminders = createRequire(import.meta.url)('../src/background/calendarReminders.js');
    const store = { user: { uid: 'u1' }, calendar_reminders_v1: { userId: 'u1', updatedAtMs: 1, items: [
        { id: 'b', kinoId: '2', airDate: '2026-12-02', title: 'Today', text: 'S1E1' },
        { id: 'd', kinoId: '4', airDate: '2026-12-03', title: 'Tomorrow' }
    ] } };
    const shown = [];
    const chromeApi = {
        storage: { local: {
            get: async keys => Object.fromEntries([].concat(keys).filter(key => key in store).map(key => [key, structuredClone(store[key])])),
            set: async values => { Object.assign(store, structuredClone(values)); }
        } },
        notifications: { create: async (id, options) => { shown.push({ id, ...options }); } },
        runtime: { getURL: path => `chrome-extension://x/${path}` }
    };
    const first = await reminders.runCheck({ chromeApi, fetchImpl: null, now });
    assert.deepEqual(first.map(item => item.id), ['b']);
    assert.equal(shown[0].title, 'Today');
    assert.ok(shown[0].id.startsWith('calendar-reminder|2|'), 'the notification names the title to open');
    assert.equal((await reminders.runCheck({ chromeApi, fetchImpl: null, now })).length, 0, 'a reminder is shown once');
    store.user = { uid: 'other' };
    assert.equal((await reminders.runCheck({ chromeApi, fetchImpl: null, now: new Date(2026, 11, 3, 12) })).length, 0, 'another account sees no reminders');
    assert.ok(reminders.nextCheckTime(new Date(2026, 11, 2, 10)) > new Date(2026, 11, 2, 10).getTime());
    assert.deepEqual(reminders.decodeFields({ items: { arrayValue: { values: [{ mapValue: { fields: { id: { stringValue: 'x' }, n: { integerValue: '3' } } } }] } } }), { items: [{ id: 'x', n: 3 }] });
}

// 17. A bell changes one reminder: this browser has it at once, the account's own list gets it after that.
{
    const { changeReminder, loadReminders, REMINDERS_LOCAL_KEY } = await import('../src/shared/services/CalendarReminderService.js');
    const now = new Date(2026, 11, 2, 12);
    const bell = id => ({ id, kinoId: '1', airDate: '2026-12-05', title: id, text: '' });
    const ids = items => items.map(item => item.id).sort();
    const settle = () => new Promise(resolve => setTimeout(resolve, 20));
    const store = {};
    const storage = {
        get: async keys => { await null; return Object.fromEntries(keys.filter(key => key in store).map(key => [key, structuredClone(store[key])])); },
        set: async values => { await null; Object.assign(store, structuredClone(values)); }
    };
    const account = { list: null, held: null, fails: false };
    const doc = { async get() { const data = account.list; await account.held; return { data: () => data ?? undefined }; } };
    const db = {
        collection: () => ({ doc: () => ({ collection: () => ({ doc: () => doc }) }) }),
        async runTransaction(work) {
            if (account.fails) throw Object.assign(new Error('denied'), { code: 'permission-denied' });
            return work({ get: async () => ({ data: () => account.list ?? undefined }), set: (_, data) => { account.list = structuredClone(data); } });
        }
    };
    const options = { uid: 'u1', db, storage, now };
    const copy = () => store[REMINDERS_LOCAL_KEY];
    const originalWarn = console.warn;
    console.warn = () => {};

    assert.deepEqual(await loadReminders(options), [], 'no list in the account yet');
    account.list = { items: [bell('a')], updatedAtMs: 5 };
    assert.deepEqual(ids(await loadReminders(options)), ['a']);
    assert.deepEqual(copy(), { userId: 'u1', items: [bell('a')], updatedAtMs: 5 });

    // Pressed while the account's list is on its way. Another device has set one of its own since the last visit.
    account.list = { items: [bell('a'), bell('other')], updatedAtMs: 6 };
    const answer = Promise.withResolvers();
    account.held = answer.promise;
    const loading = loadReminders(options);
    assert.deepEqual(ids(await changeReminder('b', bell('b'), options)), ['a', 'b'], 'at once, over what is known here');
    answer.resolve();
    account.held = null;
    assert.deepEqual(ids(await loading), ['a', 'b', 'other']);
    await settle();
    assert.deepEqual([ids(account.list.items), ids(copy().items), copy().changes], [['a', 'b', 'other'], ['a', 'b', 'other'], undefined]);

    // Two presses in a row, one of them back and forth.
    const [, last] = await Promise.all([changeReminder('c', bell('c'), options), changeReminder('a', null, options), changeReminder('c', null, options)]);
    assert.deepEqual(ids(last), ['b', 'c', 'other']);
    await settle();
    assert.deepEqual([ids(account.list.items), ids(copy().items), copy().changes], [['b', 'other'], ['b', 'other'], undefined]);

    // A device whose clock is ahead has written last: this one's next change still counts as the later one.
    account.list = { items: [bell('b'), bell('other')], updatedAtMs: Date.now() + 60000 };
    const ahead = account.list.updatedAtMs;
    await changeReminder('f', bell('f'), options);
    await settle();
    assert.equal(account.list.updatedAtMs, ahead + 1);
    assert.deepEqual(ids(await loadReminders(options)), ['b', 'f', 'other']);
    await changeReminder('f', null, options);
    await settle();

    // The account does not take it: it works in this browser, and a later visit sends it.
    account.fails = true;
    assert.deepEqual(ids(await changeReminder('d', bell('d'), options)), ['b', 'd', 'other']);
    await settle();
    assert.deepEqual(ids(account.list.items), ['b', 'other']);
    assert.deepEqual(copy().changes, { d: bell('d') });
    assert.deepEqual(ids(await loadReminders({ ...options, db: null })), ['b', 'd', 'other']);

    // The daily check reads the account too: it does not lose what is still to be sent.
    {
        const { createRequire } = await import('node:module');
        const { runCheck } = createRequire(import.meta.url)('../src/background/calendarReminders.js');
        const text = value => ({ stringValue: value });
        const remote = { fields: { updatedAtMs: { integerValue: String(ahead + 5000) }, items: { arrayValue: { values: [{ mapValue: { fields: { id: text('late'), kinoId: text('9'), airDate: text('2026-12-05'), title: text('late') } } }] } } } };
        Object.assign(store, { user: { uid: 'u1' }, authToken: 'token', authTokenExpiry: Date.now() + 60000 });
        const due = await runCheck({
            chromeApi: { storage: { local: storage }, notifications: { create: async () => {} }, runtime: { getURL: path => path } },
            fetchImpl: async () => ({ ok: true, status: 200, json: async () => remote }), now: new Date(2026, 11, 5, 12)
        });
        assert.deepEqual(ids(due), ['d', 'late']);
        assert.deepEqual(copy().changes, { d: bell('d') });
    }
    account.fails = false;
    account.list.updatedAtMs = ahead + 6000;
    assert.deepEqual(ids(await loadReminders(options)), ['b', 'd', 'other']);
    await settle();
    assert.deepEqual([ids(account.list.items), copy().changes], [['b', 'd', 'other'], undefined]);

    assert.deepEqual(await loadReminders({ ...options, uid: 'u2', db: null }), [], 'the copy of another account');
    await assert.rejects(changeReminder('e', bell('e'), { ...options, storage: { ...storage, set: async () => { throw new Error('full'); } } }));
    console.warn = originalWarn;
}

console.log('✅ ALL CalendarService Tests Passed Successfully!');
