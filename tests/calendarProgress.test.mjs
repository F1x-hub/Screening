import assert from 'node:assert/strict';
import {
    CALENDAR_SNAPSHOT_KEY,
    EVENT_TAGS,
    addDays,
    daysBetween,
    mergeEpisodeEvents,
    missedEpisodes,
    nextEvent,
    normalizeAirDate,
    normalizeProgress,
    parseDateKey,
    furthestRatedEpisode,
    readCalendarEvents,
    readRatedEpisodes,
    readWatchingProgress,
    toDateKey,
    watchedPosition,
    withRatedEpisodes
} from '../src/shared/utils/CalendarProgress.js';

const NOW = new Date(2026, 11, 2, 15, 0); // 2 December 2026, afternoon
const TODAY = '2026-12-02';
const ago = days => addDays(TODAY, -days);

// Dates are local days: no UTC round trip moves them.
assert.equal(toDateKey(NOW), TODAY);
assert.equal(parseDateKey('2026-03-01').getDate(), 1);
assert.equal(normalizeAirDate('2026-12-18T00:00:00.000Z'), '2026-12-18', 'a TMDB release timestamp keeps its day');
assert.equal(normalizeAirDate('2026-12-18'), '2026-12-18');
assert.equal(normalizeAirDate(''), null);
assert.equal(addDays('2026-12-31', 1), '2027-01-01');
assert.equal(daysBetween('2026-12-02', '2026-11-30'), -2);
assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2, 'a DST change does not cost a day');

// Progress parses like ProgressService.
assert.deepEqual(normalizeProgress({ season: '2 сезон', episode: '5 серия', completed: true }), { season: 2, episode: 5, completed: true, updatedAt: 0 });
assert.equal(normalizeProgress(null), null);
assert.equal(normalizeProgress({ season: null, episode: 3 }).season, null);

// A season dropped at once becomes one event; a premiere and a finale get their tags.
{
    const drop = Array.from({ length: 8 }, (_, i) => ({ kinoId: '1', season: 3, episode: i + 1, airDate: '2026-12-09', seasonEpisodes: 8, episodeName: `E${i + 1}` }));
    const merged = mergeEpisodeEvents([
        ...drop,
        { kinoId: '2', season: 1, episode: 1, airDate: '2026-12-10', seasonEpisodes: 10, episodeName: 'Pilot' },
        { kinoId: '2', season: 1, episode: 10, airDate: '2027-02-10', seasonEpisodes: 10 },
        { kinoId: '2', season: 1, episode: 5, airDate: '2027-01-07', seasonEpisodes: 10 },
        { kinoId: '3', season: 2, episode: 3, airDate: '2026-12-10', seasonEpisodes: 10 },
        { kinoId: '3', season: 2, episode: 4, airDate: '2026-12-10', seasonEpisodes: 10 },
        { kinoId: '3', season: 2, episode: 7, airDate: '2026-12-10', seasonEpisodes: 10 },
        { kinoId: '4', isMovie: true, airDate: '2026-12-20', releaseKind: 'theatrical' },
        { kinoId: '5', isMovie: true, airDate: null }
    ]);
    const full = merged.find(event => event.kinoId === '1');
    assert.equal(merged.filter(event => event.kinoId === '1').length, 1, 'eight episodes on one day are one row');
    assert.equal(full.episode, 1);
    assert.equal(full.episodeEnd, 8);
    assert.equal(full.tag, EVENT_TAGS.FULL_SEASON);
    assert.equal(full.episodeName, '', 'a merged row names no single episode');
    assert.equal(merged.find(event => event.kinoId === '2' && event.episode === 1).tag, EVENT_TAGS.SEASON_PREMIERE);
    assert.equal(merged.find(event => event.kinoId === '2' && event.episode === 1).episodeName, 'Pilot');
    assert.equal(merged.find(event => event.kinoId === '2' && event.episode === 10).tag, EVENT_TAGS.SEASON_FINALE);
    assert.equal(merged.find(event => event.kinoId === '2' && event.episode === 5).tag, null);
    const runs = merged.filter(event => event.kinoId === '3').map(event => `${event.episode}-${event.episodeEnd}`);
    assert.deepEqual(runs, ['3-4', '7-7'], 'only consecutive episodes merge');
    assert.equal(merged.at(-1).airDate, null, 'undated events come last');
    assert.equal(merged.find(event => event.kinoId === '4').releaseKind, 'theatrical');
}

// Missed episodes: the 60-day window after the viewer's position.
{
    const events = mergeEpisodeEvents([
        { kinoId: '10', season: 2, episode: 4, airDate: ago(70), seasonEpisodes: 10 },
        { kinoId: '10', season: 2, episode: 5, airDate: ago(21), seasonEpisodes: 10 },
        { kinoId: '10', season: 2, episode: 6, airDate: ago(14), seasonEpisodes: 10 },
        { kinoId: '10', season: 2, episode: 7, airDate: ago(7), seasonEpisodes: 10 },
        { kinoId: '10', season: 2, episode: 8, airDate: TODAY, seasonEpisodes: 10 },
        { kinoId: '10', season: 2, episode: 9, airDate: addDays(TODAY, 7), seasonEpisodes: 10 }
    ]);
    const missed = missedEpisodes(events, 10, { season: 2, episode: 5, completed: true }, { now: NOW });
    assert.equal(missed.count, 2, 'episodes 6 and 7: after the position, aired before today');
    assert.deepEqual(missed.events.map(event => event.episode), [6, 7]);
    assert.equal(missedEpisodes(events, '10', { season: 2, episode: 3 }, { now: NOW }).count, 3, 'episode 4 is older than 60 days');
    assert.equal(missedEpisodes(events, '10', { season: 2, episode: 8 }, { now: NOW }).count, 0);

    // Positions that cannot be matched with TMDB give nothing.
    assert.equal(missedEpisodes(events, '10', { season: null, episode: 5 }, { now: NOW }).count, 0, 'no season');
    assert.equal(missedEpisodes(events, '10', { season: 2, episode: null }, { now: NOW }).count, 0, 'no episode');
    assert.equal(missedEpisodes(events, '10', { season: 0, episode: 1 }, { now: NOW }).count, 0, 'season 0');
    assert.equal(missedEpisodes(events, '10', { season: 2, episode: 40 }, { now: NOW }).count, 0, 'absolute numbering');
    assert.equal(missedEpisodes(events, '10', null, { now: NOW }).count, 0);
    assert.equal(missedEpisodes(events, '11', { season: 2, episode: 5 }, { now: NOW }).count, 0, 'another title');
}

// A season dropped at once in the window counts every episode after the position.
{
    const events = mergeEpisodeEvents(Array.from({ length: 8 }, (_, i) => ({
        kinoId: '20', season: 3, episode: i + 1, airDate: ago(10), seasonEpisodes: 8, prevSeasonEpisodes: 10
    })));
    assert.equal(missedEpisodes(events, '20', { season: 3, episode: 2, completed: true }, { now: NOW }).count, 6);
    const next = missedEpisodes(events, '20', { season: 2, episode: 10, completed: true }, { now: NOW });
    assert.equal(next.count, 8, 'a finished season 2 leads into all of season 3');
    assert.equal(next.events[0].episode, 1);
    assert.equal(missedEpisodes(events, '20', { season: 2, episode: 6 }, { now: NOW }).count, 0, 'season 2 not finished');
    assert.equal(missedEpisodes(events, '20', { season: 2, episode: 14 }, { now: NOW }).count, 0, 'season 2 has 10 episodes');
    assert.equal(missedEpisodes(events, '20', { season: 1, episode: 10 }, { now: NOW }).count, 0, 'two seasons behind');
}

// The next event of a title, movies included.
{
    const events = mergeEpisodeEvents([
        { kinoId: '30', season: 1, episode: 2, airDate: ago(3), seasonEpisodes: 6 },
        { kinoId: '30', season: 1, episode: 3, airDate: addDays(TODAY, 4), seasonEpisodes: 6 },
        { kinoId: '31', isMovie: true, airDate: TODAY, releaseKind: 'digital' },
        { kinoId: '32', isMovie: true, airDate: null }
    ]);
    assert.equal(nextEvent(events, '30', { now: NOW }).episode, 3);
    assert.equal(nextEvent(events, 31, { now: NOW }).releaseKind, 'digital', 'today counts as next');
    assert.equal(nextEvent(events, '32', { now: NOW }), null, 'an undated event is not next');
}

// Reading the snapshot: only the account's own, the window, joined with show data.
{
    const store = {
        [CALENDAR_SNAPSHOT_KEY]: {
            userId: 'u1',
            at: Date.now(),
            shows: { 40: { title: 'Show', poster: 'https://img/1.jpg', listStatus: 'watching', tmdbId: 400 } },
            events: [
                { kinoId: 40, tmdbId: 400, season: 1, episode: 1, episodeEnd: 1, airDate: ago(61), tag: 'season_premiere' },
                { kinoId: 40, tmdbId: 400, season: 1, episode: 2, episodeEnd: 2, airDate: ago(60) },
                { kinoId: 40, tmdbId: 400, season: 1, episode: 3, episodeEnd: 3, airDate: addDays(TODAY, 3) },
                { kinoId: 40, tmdbId: 400, season: 2, episode: null, airDate: null }
            ]
        },
        watching_progress_40: { season: '1 сезон', episode: 1, completed: true },
        watching_progress_41: { season: 1, episode: 2 },
        other_key: 1
    };
    const storage = {
        get: async keys => Object.fromEntries((keys === null ? Object.keys(store) : [].concat(keys)).filter(key => key in store).map(key => [key, structuredClone(store[key])])),
        getKeys: async () => Object.keys(store)
    };
    const events = await readCalendarEvents({ userId: 'u1', storage, now: NOW });
    assert.equal(events.length, 3, 'older than 60 days is dropped, the undated one stays');
    assert.equal(events[0].kinoId, '40');
    assert.equal(events[0].showName, 'Show');
    assert.equal(events[0].listStatus, 'watching');
    assert.equal(events[0].poster, 'https://img/1.jpg');
    for (const key of ['kinoId', 'tmdbId', 'airDate', 'season', 'episode', 'episodeEnd', 'isMovie', 'releaseKind', 'tag']) {
        assert.ok(key in events[0], `event has ${key}`);
    }
    assert.deepEqual(await readCalendarEvents({ userId: 'u2', storage, now: NOW }), [], 'another account sees nothing');
    assert.deepEqual(await readCalendarEvents({ userId: null, storage, now: NOW }), [], 'a guest sees nothing');
    assert.deepEqual(await readCalendarEvents({ userId: 'u1', storage: null }), []);

    const progress = await readWatchingProgress({ storage });
    assert.deepEqual(Object.keys(progress).sort(), ['40', '41']);
    assert.equal(progress['40'].season, 1);
    assert.equal(missedEpisodes(events, '40', progress['40'], { now: NOW }).count, 1, 'episode 2, exactly 60 days ago');
}

// Rated episodes count as watched: the position is the further of the player's and the last rated.
{
    const events = mergeEpisodeEvents([
        { kinoId: '50', season: 1, episode: 6, airDate: ago(30), seasonEpisodes: 8 },
        { kinoId: '50', season: 1, episode: 7, airDate: ago(23), seasonEpisodes: 8 },
        { kinoId: '50', season: 1, episode: 8, airDate: ago(16), seasonEpisodes: 8 }
    ]);
    assert.deepEqual(furthestRatedEpisode(['1:2', '1:8', '0:3', '1:5', 'bad', '2:0']), { season: 1, episode: 8 }, 'specials and malformed keys are left out');
    assert.equal(furthestRatedEpisode([]), null);

    // Player stopped at 1×5, every episode rated: nothing is missed.
    const stale = { season: 1, episode: 5, completed: false, timestamp: 900, updatedAt: 7 };
    const rated = ['1:1', '1:2', '1:3', '1:4', '1:5', '1:6', '1:7', '1:8'];
    assert.equal(missedEpisodes(events, '50', stale, { now: NOW }).count, 3, 'without ratings the old position misses 6–8');
    const position = watchedPosition(stale, rated);
    assert.deepEqual([position.season, position.episode, position.completed, position.updatedAt], [1, 8, true, 7]);
    assert.equal(missedEpisodes(events, '50', position, { now: NOW }).count, 0, 'all rated: nothing missed');
    assert.equal(missedEpisodes(events, '50', watchedPosition(stale, ['1:6']), { now: NOW }).count, 2, 'rated up to 6: 7 and 8 missed');

    // No player position at all: the last rated episode is the position.
    assert.equal(missedEpisodes(events, '50', watchedPosition(null, ['1:6']), { now: NOW }).count, 2);
    // A player further than the ratings keeps its own record; the same episode becomes finished.
    const ahead = { season: 1, episode: 7, completed: false, timestamp: 300 };
    assert.equal(watchedPosition(ahead, ['1:6']), ahead);
    assert.deepEqual(watchedPosition(ahead, ['1:7']), { ...ahead, completed: true });
    assert.equal(watchedPosition(ahead, []), ahead);
    assert.equal(watchedPosition(undefined, []), null);

    const merged = withRatedEpisodes({ 50: stale, 60: ahead }, { 50: rated });
    assert.equal(merged['50'].episode, 8);
    assert.equal(merged['60'], ahead);

    // Ratings are read per title; a title that fails keeps the player's position.
    const service = {
        async getEpisodeRatings(uid, id) {
            assert.equal(uid, 'user-a');
            if (id === 70) throw new Error('offline');
            return { episodes: id === 50 ? { '1:8': { r: 9 } } : {} };
        }
    };
    assert.deepEqual(await readRatedEpisodes(service, 'user-a', ['50', 50, '60', '70', 'x']), { 50: ['1:8'], 60: [] });
    assert.deepEqual(await readRatedEpisodes(null, 'user-a', ['50']), {});
}

console.log('calendarProgress tests passed');
