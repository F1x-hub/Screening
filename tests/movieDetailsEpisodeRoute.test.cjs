/**
 * Movie Details: `?movieId=X&autoplay=true&season=S&episode=E` opens that episode.
 * The saved position is kept only when it belongs to that episode and is unfinished; a wrong
 * or missing season/episode opens the page as without them (plain «Смотреть»).
 */
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const selection = require(path.join(root, 'src/shared/services/player/PlaybackSelection.js'));
globalThis.isSeriesMedia = selection.isSeriesMedia;
globalThis.ProgressService = require(path.join(root, 'src/shared/services/ProgressService.js')).ProgressService;
const { MovieDetailsWatchActionsMethods } = require(path.join(root, 'src/pages/movie-details/WatchActions.js'));
const methods = MovieDetailsWatchActionsMethods.prototype;

const route = (query, movie) => methods.episodeRouteFrom(new URLSearchParams(query), movie);
const series = {
    kinopoiskId: 77, type: 'tv-series',
    seasonsInfo: [{ number: 1, episodesCount: 8 }, { number: 2, episodesCount: 6 }]
};

(async () => {
    // Parsing and the catalogue check.
    assert.deepEqual(route('season=2&episode=5', series), { seasonNumber: 2, episodeNumber: 5 });
    assert.deepEqual(route('season=1&episode=8', series), { seasonNumber: 1, episodeNumber: 8 });
    assert.equal(route('', series), null, 'no parameters: as before');
    assert.equal(route('season=2', series), null, 'both are needed');
    assert.equal(route('season=3&episode=1', series), null, 'no such season');
    assert.equal(route('season=2&episode=7', series), null, 'no such episode');
    assert.equal(route('season=1&episode=0', series), null);
    for (const bad of ['season=-1&episode=2', 'season=1.5&episode=2', 'season=x&episode=2', 'season=1&episode=2e1', 'season= &episode=2']) {
        assert.equal(route(bad, series), null, bad);
    }
    assert.equal(route('season=1&episode=1', { kinopoiskId: 1, type: 'movie' }), null, 'a film ignores them');
    assert.equal(route('season=1&episode=1', null), null);
    // TMDB seasons (episode_count) and a catalogue without counts.
    assert.deepEqual(route('season=1&episode=3', { type: 'tv-series', seasons: [{ season_number: 1, episode_count: 3 }] }), { seasonNumber: 1, episodeNumber: 3 });
    assert.equal(route('season=1&episode=4', { type: 'tv-series', seasons: [{ season_number: 1, episode_count: 3 }] }), null);
    assert.deepEqual(route('season=4&episode=40', { type: 'tv-series', isSeries: true }), { seasonNumber: 4, episodeNumber: 40 }, 'unknown catalogue: trusted');
    assert.deepEqual(route('season=2&episode=9', { type: 'tv-series', seasonsInfo: [{ number: 2 }] }), { seasonNumber: 2, episodeNumber: 9 }, 'a season without a count');

    // No online source has specials: the player says so, and nothing plays a regular episode instead.
    function special(seasonNumber, more = {}) {
        const calls = [];
        const page = Object.assign(Object.create(methods), {
            playbackController: { getSelection: () => ({ seasonNumber, episodeNumber: 3 }), close: () => calls.push('close') },
            beginSourceSwitchRequest: () => calls.push('request'), unmountActivePlayer: () => calls.push('unmount'),
            getPlayerSurface: () => ({ clear: () => calls.push('clear') }), showNoWatchSource: () => calls.push('notice'), ...more
        });
        return { refused: page.refuseSpecialOnline(), calls };
    }
    assert.deepEqual(special(0), { refused: true, calls: ['request', 'unmount', 'close', 'clear', 'notice'] });
    assert.deepEqual(special(null), { refused: false, calls: [] }, 'a film has no season');
    assert.deepEqual(special(1), { refused: false, calls: [] });
    const toasts = [];
    globalThis.Utils = { showToast: message => toasts.push(message) };
    globalThis.window = { PlayerLocale: { t: (key, values, fallback) => fallback } };
    assert.deepEqual(special(0, { torrentPlaybackSession: {} }), { refused: true, calls: [] }, 'the torrent that plays it goes on');
    assert.deepEqual(toasts, ['Спецвыпусков в онлайн-источниках нет.']);
    delete globalThis.window;

    // The position: the saved one only for the same unfinished episode.
    async function play(progress, target = { seasonNumber: 2, episodeNumber: 5 }, { closed = false } = {}) {
        const calls = [];
        const page = Object.assign(Object.create(methods), {
            selectedMovie: series,
            progressService: { getProgress: async id => { calls.push(['progress', id]); if (progress instanceof Error) throw progress; return progress; } },
            openPlayerWindow: movie => calls.push(['window', movie.kinopoiskId]),
            getPlayerModal: () => ({ isShown: () => !closed, isMinimized: () => false }),
            handleEpisodePlay: (...args) => calls.push(['play', ...args])
        });
        await page.playEpisodeRoute(target);
        assert.deepEqual(calls.slice(0, 2), [['window', 77], ['progress', 77]], 'the player opens before the position is read');
        return calls.filter(call => call[0] === 'play')[0];
    }
    assert.deepEqual(await play({ season: 2, episode: 5, timestamp: 600 }), ['play', 2, 5, null, 600], 'same episode resumes');
    assert.deepEqual(await play({ season: '2', episode: 'Серия 5', timestamp: 90 }), ['play', 2, 5, null, 90]);
    assert.deepEqual(await play({ season: 2, episode: 4, timestamp: 600 }), ['play', 2, 5, null, 0], 'another episode: from the start');
    assert.deepEqual(await play({ season: 2, episode: 5, timestamp: 2400, completed: true }), ['play', 2, 5, null, 0], 'a finished one starts over');
    assert.deepEqual(await play({ season: 2, episode: 5, timestamp: 2350, duration: 2400 }), ['play', 2, 5, null, 0], 'and one left in its credits');
    assert.deepEqual(await play(null), ['play', 2, 5, null, 0]);
    const warn = console.warn;
    console.warn = () => {};
    assert.deepEqual(await play(new Error('offline')), ['play', 2, 5, null, 0], 'unread progress: from the start');
    console.warn = warn;
    assert.equal(await play({ season: 2, episode: 5, timestamp: 600 }, undefined, { closed: true }), undefined, 'closed meanwhile: nothing starts behind the page');

    // `autoplay=true` plays once, on the first film shown that is enough for it.
    const autoplay = (query, ...films) => {
        const calls = [];
        const page = Object.assign(Object.create(methods), {
            autoplayRoute: new URLSearchParams(query),
            handleWatchClick: () => calls.push('watch'),
            playEpisodeRoute: ({ seasonNumber, episodeNumber }) => calls.push(`S${seasonNumber}E${episodeNumber}`)
        });
        films.forEach((movie, index) => {
            page.selectedMovie = movie;
            const isWhole = index === films.length - 1;
            page.startAutoplay(isWhole);
            calls.push(isWhole ? 'whole' : 'first');
        });
        return calls;
    };
    const film = { kinopoiskId: 1, type: 'movie' };
    const bare = { kinopoiskId: 77, type: 'tv-series' };
    assert.deepEqual(autoplay('autoplay=true', film, film), ['watch', 'first', 'whole'], 'a copy is enough, and it plays once');
    assert.deepEqual(autoplay('autoplay=true', series), ['watch', 'whole']);
    assert.deepEqual(autoplay('season=2&episode=5', series, series), ['S2E5', 'first', 'whole'], 'the copy knows the episode');
    assert.deepEqual(autoplay('season=2&episode=7', series, { ...series, seasonsInfo: [{ number: 2, episodesCount: 7 }] }),
        ['first', 'S2E7', 'whole'], 'an episode newer than the copy waits for the whole film');
    assert.deepEqual(autoplay('season=2&episode=5', bare, series), ['first', 'S2E5', 'whole'], 'so does one in a copy without seasons');
    assert.deepEqual(autoplay('season=2&episode=9', series, series), ['first', 'watch', 'whole'], 'an episode nobody has: «Смотреть»');
    assert.deepEqual(autoplay('season=1&episode=1', film, film), ['first', 'watch', 'whole'], 'a film ignores the episode');

    console.log('movieDetailsEpisodeRoute: season/episode parsing, catalogue check, resume only on the same unfinished episode — ok');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
