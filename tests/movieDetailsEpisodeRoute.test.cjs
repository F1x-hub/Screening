/**
 * Movie Details: `?movieId=X&autoplay=true&season=S&episode=E` opens that episode.
 * The saved position is kept only when it belongs to that episode and is unfinished; a wrong
 * or missing season/episode opens the page as without them (plain «Смотреть»).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const selection = require(path.join(root, 'src/shared/services/player/PlaybackSelection.js'));
globalThis.isSeriesMedia = selection.isSeriesMedia;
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

    // The position: the saved one only for the same unfinished episode.
    async function play(progress, target = { seasonNumber: 2, episodeNumber: 5 }) {
        const calls = [];
        const page = {
            selectedMovie: series,
            progressService: { getProgress: async id => { calls.push(['progress', id]); if (progress instanceof Error) throw progress; return progress; } },
            handleEpisodePlay: (...args) => calls.push(['play', ...args])
        };
        await methods.playEpisodeRoute.call(page, target);
        return calls.filter(call => call[0] === 'play')[0];
    }
    assert.deepEqual(await play({ season: 2, episode: 5, timestamp: 600 }), ['play', 2, 5, null, 600], 'same episode resumes');
    assert.deepEqual(await play({ season: '2', episode: 'Серия 5', timestamp: 90 }), ['play', 2, 5, null, 90]);
    assert.deepEqual(await play({ season: 2, episode: 4, timestamp: 600 }), ['play', 2, 5, null, 0], 'another episode: from the start');
    assert.deepEqual(await play({ season: 2, episode: 5, timestamp: 2400, completed: true }), ['play', 2, 5, null, 0], 'a finished one starts over');
    assert.deepEqual(await play(null), ['play', 2, 5, null, 0]);
    const warn = console.warn;
    console.warn = () => {};
    assert.deepEqual(await play(new Error('offline')), ['play', 2, 5, null, 0], 'unread progress: from the start');
    console.warn = warn;

    // The page uses the route only with autoplay, falling back to «Смотреть»: at once in a
    // broadcast («Эфир»), after a short delay otherwise.
    const page = fs.readFileSync(path.join(root, 'src/pages/movie-details/movie-details.js'), 'utf8');
    assert.match(page, /const episodeRoute = this\.episodeRouteFrom\(urlParams, this\.selectedMovie\);\s*if \(this\.broadcastLock\) \{\s*void \(episodeRoute \? this\.playEpisodeRoute\(episodeRoute\) : this\.handleWatchClick\(\)\);\s*\} else \{\s*setTimeout\(\(\) => \(episodeRoute \? this\.playEpisodeRoute\(episodeRoute\) : this\.handleWatchClick\(\)\), 500\);\s*\}/);

    console.log('movieDetailsEpisodeRoute: season/episode parsing, catalogue check, resume only on the same unfinished episode — ok');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
