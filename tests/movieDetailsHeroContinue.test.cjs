const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');
const playbackSelection = require('../src/shared/services/player/PlaybackSelection.js');
const { isSeriesMedia, resolveWatchTarget } = playbackSelection;

function createHarness(language = 'ru') {
    const dom = new JSDOM('<div class="movie-actions-container"></div><div class="movie-detail-info-container"><div class="movie-detail-short-description"></div></div><div class="player-resume-hint" hidden><span class="player-resume-hint__text"></span></div>');
    const addEventListener = dom.window.document.addEventListener.bind(dom.window.document);
    dom.window.document.addEventListener = (type, ...args) => {
        if (type !== 'DOMContentLoaded') addEventListener(type, ...args);
    };
    const listeners = new Set();
    let pending = null;
    const context = vm.createContext({
        window: dom.window, document: dom.window.document, console: { ...console, error: () => {} },
        ...playbackSelection, EpisodeRelease: playbackSelection,
        chrome: { storage: { onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) } } },
        setTimeout: fn => { pending = fn; return 1; },
        clearTimeout: () => { pending = null; }
    });
    vm.runInContext(fs.readFileSync('src/shared/i18n/locales.js', 'utf8').replace('export const locales', 'const locales') + '\nglobalThis.testLocales = locales;', context);
    context.i18n = { get(key) {
        return key.split('.').reduce((value, part) => value?.[part], context.testLocales[language]) || key;
    } };
    for (const file of readMovieDetailsFiles()) vm.runInContext(file.source.replace(/^import .*;\r?$/gm, ''), context);
    const manager = Object.create(context.window.MovieDetailsManager.prototype);
    manager.pageGeneration = 1;
    manager.activePageContext = { generation: 1, kinopoiskId: '42' };
    manager.selectedMovie = {
        kinopoiskId: 42, name: 'Series', isSeries: true,
        seasons: [{ number: 1, episodes: [{ episodeNumber: 1, name: '<Title>' }, { episodeNumber: 2, name: 'Two' }] }],
        nextEpisode: { seasonNumber: 1, episodeNumber: 4, name: 'Future', airDate: '2099-01-01' }
    };
    manager.currentProgressRecord = { season: 1, episode: 1, timestamp: 10, duration: 100, completed: false };
    manager.currentWatchTarget = { reason: 'RESUME_IN_PROGRESS' };
    manager.currentEpisodeHistory = {};
    manager.updateSeasonsBrowserState = () => {};
    manager.updateEpisodeChartScrollControls = () => {};
    manager.elements = { playerResumeHint: dom.window.document.querySelector('.player-resume-hint') };
    dom.window.document.querySelector('.movie-actions-container').innerHTML = manager.renderHeroWatchButtons(manager.selectedMovie);
    return { manager, dom, listeners, flushTimer: () => { const fn = pending; pending = null; fn?.(); }, hasTimer: () => !!pending };
}

async function run() {
    const { manager: m, dom, listeners, flushTimer, hasTimer } = createHarness();
    const doc = dom.window.document;
    m.patchHeroEpisodeCard();
    // The main watch button says where it starts; the old «Продолжить» chip is gone.
    const button = doc.querySelector('.watch-movie-btn');
    const restart = doc.querySelector('.watch-restart-btn');
    assert.equal(doc.querySelector('.hero-continue-button'), null);
    assert.equal(button.querySelector('.watch-movie-label').textContent, 'Продолжить · S1E1');
    assert.equal(button.getAttribute('aria-label'), 'Продолжить просмотр S1E1');
    assert.equal(restart.hidden, true, 'ten seconds in, there is nothing to start over');
    assert(doc.querySelector('.hero-next-episode-content').textContent.includes('S1E4'));
    button.focus();
    m.currentProgressRecord.timestamp = 75;
    m.patchHeroEpisodeCard();
    assert.equal(doc.querySelector('.watch-movie-btn'), button, 'a new position does not replace the button');
    assert.equal(doc.activeElement, button);
    assert.equal(restart.hidden, false);
    assert.equal(restart.querySelector('.watch-restart-label').textContent, 'Серию с начала');
    m.currentProgressRecord.timestamp = 45;
    const selections = [];
    m.playSelection = value => selections.push(value);
    m.handleContinueWatching();
    doc.body.insertAdjacentHTML('beforeend', m.renderSeasonsContinueBanner(m.selectedMovie, m.currentProgressRecord, m.currentWatchTarget, m.selectedMovie.seasons));
    m.handleContinueWatching();
    assert.deepEqual(selections[0], selections[1], 'both surfaces share canonical selection');
    assert.equal(selections[0].initialTimestamp, 45);
    assert.equal(selections[0].episodeTitle, '<Title>');
    assert.equal(selections[0].source, 'RESUME');
    m.currentProgressRecord.episode = 2;
    m.patchHeroEpisodeCard();
    assert.equal(doc.activeElement, button, 'focus survives target changes');
    assert.equal(button.querySelector('.watch-movie-label').textContent, 'Продолжить · S1E2');
    delete m.selectedMovie.nextEpisode;
    m.patchHeroEpisodeCard();
    assert.equal(doc.getElementById('heroNextEpisode'), null, 'no upcoming episode, no card');
    m.selectedMovie.status = 'ended';
    assert.equal(m.renderHeroNextEpisode(m.selectedMovie), '');
    m.currentProgressRecord.completed = true;
    m.currentWatchTarget = { reason: 'NEXT_AFTER_COMPLETED', seasonNumber: 2, episodeNumber: 1, episodeTitle: 'Next' };
    assert.equal(m.getHeroWatchState().label, 'Продолжить · S2E1', 'after a finished episode the button names the next one');
    assert.equal(m.getHeroWatchState().restart, false);
    m.handleContinueWatching();
    assert.equal(selections.at(-1).seasonNumber, 2);
    assert.equal(selections.at(-1).initialTimestamp, 0);
    m.currentWatchTarget.reason = 'FINAL_EPISODE_COMPLETED';
    assert.equal(m.renderHeroNextEpisode(m.selectedMovie), '');
    assert.equal(m.getHeroWatchState().label, 'Смотреть');
    m.currentProgressRecord = null;
    assert.equal(m.getContinueWatchingAction(), null);
    m.selectedMovie.status = 'returning';
    m.selectedMovie.nextEpisode = { seasonNumber: 1, episodeNumber: 4 };
    assert(m.renderHeroNextEpisode(m.selectedMovie).includes('play-next-episode'));
    assert(!m.renderHeroNextEpisode(m.selectedMovie).includes('continue-watch-progress'));
    m.currentProgressRecord = { season: NaN, episode: 1 };
    m.currentWatchTarget = { reason: 'RESUME_IN_PROGRESS' };
    assert.equal(m.getContinueWatchingAction(), null);
    m.currentProgressRecord.season = 0;
    assert.equal(m.getContinueWatchingAction().seasonNumber, 0, 'specials retain season zero');

    const en = createHarness('en').manager;
    assert.equal(en.getHeroWatchState().label, 'Continue · S1E1');
    assert(en.renderSeasonsContinueBanner(en.selectedMovie, en.currentProgressRecord, en.currentWatchTarget).includes('Continue watching'));
    assert(en.renderHeroNextEpisode(en.selectedMovie).includes('Next episode'));

    const hydrate = createHarness().manager;
    delete hydrate.selectedMovie.seasons;
    hydrate.progressService = { getProgress: async () => ({ season: 1, episode: 1, timestamp: 12, completed: false }) };
    hydrate.episodeHistoryService = { getHistory: async () => ({}) };
    await hydrate._hydrateSeasonsProgressAndHistory(hydrate.selectedMovie, null);
    assert.equal(hydrate.currentProgressRecord.timestamp, 12, 'resume hydrates even without a seasons list');
    const race = createHarness().manager;
    let resolveOldProgress;
    race.progressService = { getProgress: () => new Promise(resolve => { resolveOldProgress = resolve; }) };
    race.episodeHistoryService = { getHistory: async () => ({}) };
    const refresh = race.refreshSeasonsProgress();
    race.beginPageGeneration(99);
    race.selectedMovie = { kinopoiskId: 99, isSeries: true };
    resolveOldProgress({ season: 1, episode: 1, timestamp: 300 });
    await refresh;
    assert.equal(race.currentProgressRecord, null, 'late progress reads cannot overwrite the next movie');

    let reads = 0;
    m.progressService = { getProgress: async () => { reads++; return { season: 1, episode: 2, timestamp: 77, completed: false }; } };
    m.episodeHistoryService = { getHistory: async () => ({}) };
    m.bindProgressUpdates(m.selectedMovie);
    m.bindProgressUpdates(m.selectedMovie);
    assert.equal(listeners.size, 1);
    const listener = [...listeners][0];
    listener({ watching_progress_99: {} }, 'local');
    listener({ watching_progress_42: {} }, 'sync');
    assert(!hasTimer());
    for (let i = 0; i < 20; i++) listener({ watching_progress_42: {} }, 'local');
    flushTimer();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 1, 'writes coalesce');
    assert.equal(button.querySelector('.watch-movie-label').textContent, 'Продолжить · S1E2');
    assert.equal(restart.hidden, false, '77 s in offers «Серию с начала»');
    m.progressService.getProgress = async () => null;
    listener({ watching_progress_42: {} }, 'local');
    flushTimer();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(button.querySelector('.watch-movie-label').textContent, 'Смотреть', 'deleting progress removes resume');
    assert.equal(restart.hidden, true);
    listener({ watching_progress_42: {} }, 'local');
    m.resetMovieStateForNavigation('99');
    assert.equal(listeners.size, 0);
    assert(!hasTimer());
    assert.equal(m.currentProgressRecord, null);
    m.selectedMovie = { kinopoiskId: 99, isSeries: true };
    m.activePageContext = { generation: 2, kinopoiskId: '99' };
    listener({ watching_progress_42: {} }, 'local');
    assert(!hasTimer(), 'old callbacks cannot affect a new movie');
    m.bindProgressUpdates(m.selectedMovie);
    m.invalidatePageGeneration();
    assert.equal(listeners.size, 0, 'unload removes subscription');
    await runFilmAndRestart();
    console.log('MovieDetails hero continuation: real manager behavior passed');
}

async function runFilmAndRestart() {
    const { manager: film, dom } = createHarness();
    const doc = dom.window.document;
    film.selectedMovie = { kinopoiskId: 7, name: 'Film', type: 'movie' };
    film.currentProgressRecord = { season: null, episode: null, timestamp: 4350, duration: 7200, completed: false };
    film.patchHeroWatchButtons();
    const main = doc.querySelector('.watch-movie-btn');
    const restart = doc.querySelector('.watch-restart-btn');
    assert.equal(main.querySelector('.watch-movie-label').textContent, 'Продолжить с 1:12:30');
    assert.equal(main.getAttribute('aria-label'), 'Продолжить «Film» с 1:12:30');
    assert.equal(restart.hidden, false);
    assert.equal(restart.querySelector('.watch-restart-label').textContent, 'С начала');
    for (const progress of [
        { timestamp: 30, duration: 7200 },
        { timestamp: 7170, duration: 7200 },
        { timestamp: 4350, duration: 7200, completed: true },
        null
    ]) {
        film.currentProgressRecord = progress;
        film.patchHeroWatchButtons();
        assert.equal(main.querySelector('.watch-movie-label').textContent, 'Смотреть', JSON.stringify(progress));
        assert.equal(main.hasAttribute('aria-label'), false);
        assert.equal(restart.hidden, true);
    }
    assert.equal(film.formatResumeTime(754), '12:34');

    // «С начала» for a film: the watch flow runs with a restart waiting for the frame.
    film.currentProgressRecord = { timestamp: 4350, duration: 7200 };
    let watched = 0;
    film.handleWatchClick = async () => { watched++; };
    film.handleWatchFromStart();
    assert.equal(watched, 1);
    const posted = [];
    film.postToPlayerFrame = (frame, message) => posted.push(message);
    film.playbackController = { getSelection: () => ({ kinopoiskId: 7, mediaType: 'movie', seasonNumber: null, episodeNumber: null }) };
    film.isExplicitPlaybackSelection = () => false;
    film.progressService = { getProgress: async () => { throw new Error('a restart reads no position'); } };
    film.restoreProgressForReadyIframe({ contentWindow: {} });
    assert.deepEqual(JSON.parse(JSON.stringify(posted)), [{ type: 'PLAYER_RESTART', seasonNumber: null, episodeNumber: null }]);
    assert.equal(film.pendingPlaybackRestart, null, 'consumed once');

    // For a series it restarts the episode in progress, through the explicit episode path.
    const { manager: series } = createHarness();
    series.currentProgressRecord.timestamp = 600;
    const plays = [];
    series.handleEpisodePlay = (...args) => plays.push(args);
    series.handleWatchFromStart();
    assert.deepEqual(JSON.parse(JSON.stringify(plays[0])), [1, 1, '<Title>', 0]);
    assert.deepEqual([series.pendingPlaybackRestart.seasonNumber, series.pendingPlaybackRestart.episodeNumber], [1, 1]);
    series.playbackController = { getSelection: () => ({ seasonNumber: 1, episodeNumber: 2 }) };
    assert.equal(series.takePendingPlaybackRestart(), null, 'another episode does not take it');
    series.playbackController = { getSelection: () => ({ seasonNumber: 1, episodeNumber: 1 }) };
    assert.equal(series.takePendingPlaybackRestart().episodeNumber, 1);

    // The player's hint: shown for a real position, never in a watch room.
    const hint = doc.querySelector('.player-resume-hint');
    film.showPlayerResumeHint(20);
    assert.equal(hint.hidden, true);
    film.showPlayerResumeHint(4340);
    assert.equal(hint.hidden, false);
    assert.equal(hint.querySelector('.player-resume-hint__text').textContent, 'Продолжаем с 1:12:20');
    film.hidePlayerResumeHint();
    film.watchRoomController = { room: { id: 'r' } };
    film.showPlayerResumeHint(4340);
    assert.equal(hint.hidden, true);
}

module.exports = { createHarness };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
