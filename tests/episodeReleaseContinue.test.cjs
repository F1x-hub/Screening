/**
 * «Продолжить» after an episode watched into its credits, and announced episodes and
 * seasons kept out of every list, count and «next episode». The rules live in
 * PlaybackSelection.js (shared with the page's arrows, auto-next and picker); «досмотрено» itself
 * is ProgressService's, one for every page.
 * Dates are fixed: «today» is 2026-11-30 unless a case says otherwise.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');
const {
    resolveWatchTarget, resolveAdjacentEpisode, getReleasedSeasons, getReleasedEpisodes,
    isAirDateReached, settleEpisodeRefs
} = require('../src/shared/services/player/PlaybackSelection.js');
const { ProgressService: { isWatchedThrough, isFilmOver } } = require('../src/shared/services/ProgressService.js');
const { createHarness } = require('./movieDetailsHeroContinue.test.cjs');

const TODAY = new Date(2026, 10, 30, 12, 0, 0);
const at = (season, episode, timestamp, duration = null, completed = false) => ({ season, episode, timestamp, duration, completed });

// JoJo's Bizarre Adventure as TMDB had it on 2026-11-30: Steel Ball Run (season 6) lists
// 12 episodes, the 12th airs on 2026-12-04.
const JOJO = {
    kinopoiskId: 677580, isSeries: true, type: 'anime',
    seasons: [
        { number: 0, episodeCount: 7, airDate: '2017-06-15', isSpecial: true },
        { number: 1, episodeCount: 26, airDate: '2012-10-06' },
        { number: 5, episodeCount: 38, airDate: '2021-12-01' },
        { number: 6, episodeCount: 12, airDate: '2026-03-19' }
    ],
    lastEpisode: { seasonNumber: 6, episodeNumber: 11, airDate: '2026-11-27', runtime: 25 },
    nextEpisode: { seasonNumber: 6, episodeNumber: 12, airDate: '2026-12-04', runtime: null }
};

test('watched through: 90% of the episode or inside the credits tail, never guessed', () => {
    const ep24 = 24 * 60;
    assert.equal(isWatchedThrough(at(1, 9, 20 * 60, ep24)), false, '4 min left of 24 is not the credits');
    assert.equal(isWatchedThrough(at(1, 9, 21 * 60, ep24)), true, 'the last 3 min of an anime episode are its ending');
    assert.equal(isWatchedThrough(at(1, 9, 20 * 60, 23 * 60)), true, '3 min left of 23');
    assert.equal(isWatchedThrough(at(1, 1, 40 * 60, 45 * 60)), false, '5 min left of 45 (89%)');
    assert.equal(isWatchedThrough(at(1, 1, 40.5 * 60, 45 * 60)), true, '90% of 45 min');
    assert.equal(isWatchedThrough(at(1, 1, 8.4 * 60, 10 * 60)), false, 'a 10-minute short keeps a 1:30 tail, not 3 min');
    assert.equal(isWatchedThrough(at(1, 1, 8.6 * 60, 10 * 60)), true);
    assert.equal(isWatchedThrough(at(1, 1, 100, 110)), false, '2 minutes or less is never judged by position');
    assert.equal(isWatchedThrough(at(1, 9, 21 * 60)), false, 'no length anywhere: stays where it was');
    assert.equal(isWatchedThrough(at(1, 9, 21 * 60), ep24), true, 'the catalogue runtime stands in for a missing length');
    assert.equal(isWatchedThrough(at(1, 9, 60, ep24, true)), true, 'a finished episode stays finished');
    const film = (timestamp, duration = 7200, completed = false) => at(null, null, timestamp, duration, completed);
    assert.equal(isWatchedThrough(film(6600)), false, '10 min left of a film are not its credits');
    assert.equal(isWatchedThrough(film(6840)), true, '95% of a film');
    assert.equal(isWatchedThrough(film(6600, 7200, true)), true, 'a film finished once: from 90%');
    assert.equal(isWatchedThrough(film(1800, 7200, true)), false, 'a film watched again is where it is, not finished');
    assert.equal(isWatchedThrough(film(1800, null, true)), true, 'without a length only the mark tells');
    assert.deepEqual([film(6840), at(1, 9, 21 * 60, ep24), null].map(record => isFilmOver(record)), [true, false, false],
        'only a film leaves nothing to go on with');
});

test('a watched-through episode moves to the next one, across a season, never into specials', () => {
    const series = {
        isSeries: true,
        seasons: [{ number: 0, episodeCount: 3 }, { number: 1, episodeCount: 10 }, { number: 2, episodeCount: 8 }]
    };
    const options = { now: TODAY };
    assert.deepEqual(resolveWatchTarget(series, at(1, 9, 1300, 1440), options),
        { seasonNumber: 1, episodeNumber: 10, initialTimestamp: 0, reason: 'NEXT_AFTER_WATCHED' });
    assert.deepEqual(resolveWatchTarget(series, at(1, 9, 1100, 1440), options),
        { seasonNumber: 1, episodeNumber: 9, initialTimestamp: 1100, reason: 'RESUME_IN_PROGRESS' }, 'not finished: resume');
    assert.deepEqual(resolveWatchTarget(series, at(1, 10, 1300, 1440), options),
        { seasonNumber: 2, episodeNumber: 1, initialTimestamp: 0, reason: 'NEXT_AFTER_WATCHED' }, 'the season boundary');
    assert.deepEqual(resolveWatchTarget(series, at(2, 8, 1300, 1440), options),
        { seasonNumber: 2, episodeNumber: 8, initialTimestamp: 1300, reason: 'RESUME_IN_PROGRESS' }, 'the last episode: nothing to move to');
    assert.equal(resolveWatchTarget(series, at(0, 3, 1300, 1440), options).reason, 'RESUME_IN_PROGRESS',
        'the last special does not lead into season 1');
    assert.deepEqual(resolveWatchTarget({ isSeries: true }, at(1, 9, 1300, 1440), options),
        { seasonNumber: 1, episodeNumber: 9, initialTimestamp: 1300, reason: 'RESUME_IN_PROGRESS' }, 'no metadata: no guess');
    assert.equal(resolveWatchTarget(series, at(1, 9, 1300, null), { ...options, episodeDurationSeconds: 1440 }).reason,
        'NEXT_AFTER_WATCHED', 'the page passes the catalogue runtime');
    // A reliably completed episode still moves on as before.
    assert.equal(resolveWatchTarget(series, at(1, 3, 600, 1440, true), options).reason, 'NEXT_AFTER_COMPLETED');
});

test('the next episode not out yet: this one is offered again, until its date comes', () => {
    const progress = at(6, 11, 23 * 60, 25 * 60);
    const before = resolveWatchTarget(JOJO, progress, { now: TODAY });
    assert.equal(before.reason, 'NEXT_NOT_RELEASED');
    assert.deepEqual([before.seasonNumber, before.episodeNumber, before.initialTimestamp], [6, 11, 0]);
    assert.deepEqual(before.upcoming, { seasonNumber: 6, episodeNumber: 12, airDate: '2026-12-04' });
    const completed = resolveWatchTarget(JOJO, { ...progress, completed: true }, { now: TODAY });
    assert.equal(completed.reason, 'NEXT_NOT_RELEASED', 'a reliable completion says the same');
    const onAirDay = resolveWatchTarget(JOJO, progress, { now: new Date(2026, 11, 4, 0, 5) });
    assert.deepEqual([onAirDay.reason, onAirDay.seasonNumber, onAirDay.episodeNumber], ['NEXT_AFTER_WATCHED', 6, 12],
        'from the start of its air day (local time) the episode is out');
    // A next season announced but not started.
    const between = {
        isSeries: true,
        seasons: [{ number: 1, episodeCount: 12, airDate: '2025-01-01' }, { number: 2, episodeCount: 12, airDate: '2027-01-10' }],
        nextEpisode: { seasonNumber: 2, episodeNumber: 1, airDate: '2027-01-10' }
    };
    const waiting = resolveWatchTarget(between, at(1, 12, 1400, 1440), { now: TODAY });
    assert.deepEqual([waiting.reason, waiting.seasonNumber, waiting.episodeNumber], ['NEXT_NOT_RELEASED', 1, 12]);
});

test('announced episodes and seasons are left out (JoJo, today 2026-11-30)', () => {
    const released = getReleasedSeasons(JOJO.seasons, { lastEpisode: JOJO.lastEpisode, nextEpisode: JOJO.nextEpisode, now: TODAY });
    assert.deepEqual(released.map(season => [season.number, season.episodeCount]), [[0, 7], [1, 26], [5, 38], [6, 11]]);
    assert.equal(released[3].announcedEpisodeCount, 12);
    assert.equal(released[1], JOJO.seasons[1], 'unchanged seasons are the same objects');
    assert.equal(getReleasedSeasons(released, { lastEpisode: JOJO.lastEpisode, nextEpisode: JOJO.nextEpisode, now: TODAY }), released, 'idempotent');
    const withSeven = [...JOJO.seasons, { number: 7, episodeCount: 0, airDate: null }, { number: 8, episodeCount: 24, airDate: '2027-10-01' }];
    assert.deepEqual(getReleasedSeasons(withSeven, { lastEpisode: JOJO.lastEpisode, nextEpisode: JOJO.nextEpisode, now: TODAY })
        .map(season => season.number), [0, 1, 5, 6], 'empty and future seasons are dropped whole');
    // The arrows and auto-next stop at S6E11; previous still works.
    const sel = (s, e) => ({ mediaType: 'anime', seasonNumber: s, episodeNumber: e });
    assert.equal(resolveAdjacentEpisode(JOJO, sel(6, 11), 'next', { now: TODAY }), null);
    assert.equal(resolveAdjacentEpisode(JOJO, sel(6, 10), 'next', { now: TODAY }).episodeNumber, 11);
    assert.deepEqual(resolveAdjacentEpisode(JOJO, sel(6, 1), 'previous', { now: TODAY }).seasonNumber, 5);
    // Without TMDB's last/next episode a summary is left as it is: nothing to judge by.
    const kp = [{ number: 1, episodeCount: 24 }, { number: 2, episodeCount: 0 }];
    assert.equal(getReleasedSeasons(kp, { now: TODAY }), kp);
});

test('a season list: future and placeholder episodes out, today in, undated gaps kept', () => {
    const episodes = [
        { episodeNumber: 1, airDate: '2026-11-16' },
        { episodeNumber: 2, airDate: null },
        { episodeNumber: 3, airDate: '2026-11-30' },
        { episodeNumber: 4, airDate: '2026-12-07' },
        { episodeNumber: 5, airDate: null }
    ];
    assert.deepEqual(getReleasedEpisodes(episodes, TODAY).map(ep => ep.episodeNumber), [1, 2, 3],
        'E2 has no date but comes before an aired one; E3 airs today; E5 is a placeholder');
    assert.deepEqual(getReleasedEpisodes([{ episodeNumber: 1 }, { episodeNumber: 2 }], TODAY).map(ep => ep.episodeNumber), [1, 2],
        'a season without any date keeps everything');
    assert.equal(getReleasedEpisodes([{ episodeNumber: 1, airDate: '2027-01-01' }], TODAY).length, 0);
    assert.equal(isAirDateReached('2026-11-30', TODAY), true);
    assert.equal(isAirDateReached('2026-12-01', new Date(2026, 10, 30, 23, 59)), false);
    assert.equal(isAirDateReached('', TODAY), null);
});

// Two episodes on the first day: TMDB still says «the next one is the first» and nothing has aired.
const PREMIERE = () => ({
    kinopoiskId: 43, tmdbId: 9, name: 'Premiere', isSeries: true, type: 'tv-series', status: 'returning',
    seasons: [{ number: 1, episodeCount: 8, airDate: '2026-11-30', episodes: [] }],
    lastEpisode: null,
    nextEpisode: { seasonNumber: 1, episodeNumber: 1, airDate: '2026-11-30', name: 'Pilot' }
});
const PREMIERE_DAYS = [[1, '2026-11-30'], [2, '2026-11-30'], [3, '2026-12-07'], [4, '2026-12-14']]
    .map(([episodeNumber, airDate]) => ({ episodeNumber, airDate, name: `Part ${episodeNumber}`, runtime: 60 }));

test('a loaded season knows better than the catalogue which episodes are out', () => {
    const refs = settleEpisodeRefs(PREMIERE(), 1, PREMIERE_DAYS, TODAY);
    assert.deepEqual([refs.lastEpisode.seasonNumber, refs.lastEpisode.episodeNumber], [1, 2]);
    assert.deepEqual([refs.nextEpisode.episodeNumber, refs.nextEpisode.airDate], [3, '2026-12-07']);
    const settled = { ...PREMIERE(), ...refs };
    assert.equal(getReleasedSeasons(settled.seasons, { ...refs, now: TODAY })[0].episodeCount, 2);
    assert.equal(resolveAdjacentEpisode(settled, { mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 1 }, 'next', { now: TODAY }).episodeNumber, 2);
    assert.equal(settleEpisodeRefs(settled, 1, PREMIERE_DAYS, TODAY), null, 'said once');
    // One episode a week: its own day stays on the line under the title.
    assert.equal(settleEpisodeRefs(PREMIERE(), 1, PREMIERE_DAYS.filter(ep => ep.episodeNumber !== 2), TODAY), null);
    // An earlier season, an undated one and a title the catalogue says nothing about change nothing.
    assert.equal(settleEpisodeRefs(JOJO, 5, [{ episodeNumber: 38, airDate: '2022-12-01' }], TODAY), null);
    assert.equal(settleEpisodeRefs(PREMIERE(), 1, [{ episodeNumber: 1 }, { episodeNumber: 2 }], TODAY), null);
    assert.equal(settleEpisodeRefs({ seasons: [] }, 1, PREMIERE_DAYS, TODAY), null);
    // The announced start of the next season stays announced.
    const between = { lastEpisode: { seasonNumber: 1, episodeNumber: 1, airDate: '2026-11-23' }, nextEpisode: { seasonNumber: 2, episodeNumber: 1, airDate: '2027-01-10' } };
    assert.equal(settleEpisodeRefs(between, 1, PREMIERE_DAYS, TODAY).nextEpisode, between.nextEpisode);
});

test('the page: hero button, arrows and the seasons tab use only what is out', () => {
    const { manager: m, dom } = createHarness();
    const doc = dom.window.document;
    // Dates far from the real today keep the page cases stable.
    m.selectedMovie = {
        kinopoiskId: 42, name: 'Series', isSeries: true, status: 'returning',
        seasons: [{ number: 1, episodeCount: 10, airDate: '2000-01-01' }, { number: 2, episodeCount: 0, airDate: null }],
        lastEpisode: { seasonNumber: 1, episodeNumber: 9, airDate: '2000-03-01' },
        nextEpisode: { seasonNumber: 1, episodeNumber: 10, airDate: '2099-01-01', name: 'Finale' }
    };
    // The verb on the button and, in the line under it, the episode it starts.
    const label = () => `${doc.querySelector('.watch-movie-label').textContent} · ${doc.querySelector('.hero-watch-note').textContent.split(' ')[0]}`;
    const show = progress => {
        m.currentProgressRecord = progress;
        m.currentWatchTarget = m.resolveWatchTarget(m.selectedMovie, progress);
        m.patchHeroWatchButtons(m.selectedMovie);
    };
    show(at(1, 8, 20 * 60, 24 * 60));
    assert.equal(label(), 'Продолжить · E8', 'four minutes left: resume');
    show(at(1, 8, 21.5 * 60, 24 * 60));
    assert.equal(label(), 'Продолжить · E9', 'into the credits: the next episode, from its start');
    assert.equal(m.getHeroWatchState().timestamp, 0);
    assert.equal(doc.querySelector('.watch-restart-btn').hidden, true);
    show(at(1, 9, 21.5 * 60, 24 * 60));
    assert.equal(label(), 'Пересмотреть · E9', 'the next one is announced: this one again');
    assert.equal(doc.querySelector('.watch-movie-btn').getAttribute('aria-label'), 'Пересмотреть E9: следующая серия ещё не вышла');
    assert(m.renderHeroNextEpisode(m.selectedMovie).includes('E10'), 'the line under the title names the coming episode and its date');
    // No stored length: the catalogue runtime decides once it is known.
    m.selectedMovie.nextEpisode = null;
    m.selectedMovie.lastEpisode = { seasonNumber: 1, episodeNumber: 10, airDate: '2000-03-08' };
    show(at(1, 8, 21.5 * 60, null));
    assert.equal(label(), 'Продолжить · E8', 'no length known: the position stays');
    m.seasonsBrowserCache = new Map([[1, { episodes: [{ seasonNumber: 1, episodeNumber: 8, runtime: 24 }] }]]);
    m.refreshWatchTargetFromCatalogue(1);
    assert.equal(label(), 'Продолжить · E9');

    // Arrows: an announced episode is never the next one, even when the season summary counts it.
    m.selectedMovie.lastEpisode = { seasonNumber: 1, episodeNumber: 9, airDate: '2000-03-01' };
    m.selectedMovie.nextEpisode = { seasonNumber: 1, episodeNumber: 10, airDate: '2099-01-01' };
    const sel = (s, e) => ({ mediaType: 'tv-series', seasonNumber: s, episodeNumber: e });
    assert.equal(m.resolveAdjacentEpisode(m.selectedMovie, sel(1, 9), 'next'), null);
    assert.equal(m.resolveAdjacentEpisode(m.selectedMovie, sel(1, 8), 'next').episodeNumber, 9);
    assert.deepEqual(m.getReleasedMovie(m.selectedMovie).seasons.map(season => [season.number, season.episodeCount]), [[1, 9]],
        'the empty announced season 2 is gone');

    // Seasons tab: the announced episode stays, muted with its date, out of the count;
    // an undated placeholder after it is dropped, and a duplicate number shows once.
    const episodes = m.normalizeBrowserEpisodes([
        { episodeNumber: 9, airDate: '2000-03-01' }, { episodeNumber: 8, airDate: '2000-02-23' },
        { episodeNumber: 9, airDate: '2000-03-01' }, { episodeNumber: 10, airDate: '2099-01-01' }, { episodeNumber: 11 }
    ], 1);
    assert.deepEqual(episodes.map(ep => ep.episodeNumber), [8, 9, 10]);
    m.seasonsBrowserSeasons = [{ number: 1, episodeCount: 9 }];
    m.getEpisodeRatingFor = () => null;
    m.renderEpisodeRatingControl = () => '';
    m.seasonsBrowserSeason = 1;
    const list = new JSDOM(m.renderEpisodesList(episodes, '2000-01-01', { progress: null, watchTarget: null, history: {} })).window.document;
    assert.deepEqual([...list.querySelectorAll('.episode-row')].map(row => row.dataset.episodeNumber), ['8', '9', '10']);
    const upcoming = list.querySelector('.episode-row.is-upcoming');
    assert.equal(upcoming.dataset.episodeNumber, '10');
    assert.equal(upcoming.querySelector('.tag').textContent, 'Выйдет 1 января 2099');
    assert.equal(upcoming.querySelector('button'), null, 'an episode not out yet cannot be played, marked or rated');
    assert.match(m.getEpisodeSeasonSummary(episodes, m.getSeasonEpisodeChartStats(episodes, '2000-01-01'), 1), /^2 серии/, 'the announced one is not counted');
    const tab = m.renderSeasonsTab(m.selectedMovie.seasons, m.selectedMovie.nextEpisode, m.selectedMovie.lastEpisode, 1, null, null, {});
    assert.doesNotMatch(tab, /role="tab"|season-picker/, 'season 2 (announced, empty) is not offered, and one season needs no picker');

    // Two episodes out on the first day: the season's own dates reach the arrows, the player's list and the line under the title.
    m.selectedMovie = { ...m.selectedMovie, seasons: [{ number: 1, episodeCount: 8, airDate: '2000-01-01', episodes: [] }],
        lastEpisode: null, nextEpisode: { seasonNumber: 1, episodeNumber: 1, airDate: '2000-01-01' } };
    const released = () => m.getReleasedMovie().seasons[0].episodeCount;
    assert.equal(released(), 1, 'all the catalogue knows');
    m.seasonsBrowserIdentity = null;
    m.seasonsBrowserCache = new Map([[1, { episodes: [
        { episodeNumber: 1, airDate: '2000-01-01' }, { episodeNumber: 2, airDate: '2000-01-01' }, { episodeNumber: 3, airDate: '2099-01-01' }
    ] }]]);
    m.applySeasonDetails(1);
    assert.equal(released(), 2);
    assert.equal(m.resolveAdjacentEpisode(m.selectedMovie, sel(1, 1), 'next').episodeNumber, 2);
    assert.match(doc.querySelector('.hero-next-episode').textContent, /E3/);
    m.seasonsBrowserIdentity = 'another title';
    m.selectedMovie = { ...m.selectedMovie, lastEpisode: null, nextEpisode: { seasonNumber: 1, episodeNumber: 1, airDate: '2000-01-01' } };
    assert.equal(m.settleEpisodeDates(), false, "another title's seasons say nothing about this one");
});
