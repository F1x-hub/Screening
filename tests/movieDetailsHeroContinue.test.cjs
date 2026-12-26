const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');
const { loadI18n } = require('./helpers/i18n.cjs');
const playbackSelection = require('../src/shared/services/player/PlaybackSelection.js');
const { PlaybackController } = require('../src/shared/services/player/PlaybackController.js');
const { ProgressService } = require('../src/shared/services/ProgressService.js');

function createHarness(language = 'ru') {
    const dom = new JSDOM('<div class="movie-actions-container"></div><div class="movie-detail-info-container"><div class="movie-detail-title-body"></div></div><div class="player-resume-hint" hidden><span class="player-resume-hint__text"></span></div>');
    const addEventListener = dom.window.document.addEventListener.bind(dom.window.document);
    dom.window.document.addEventListener = (type, ...args) => {
        if (type !== 'DOMContentLoaded') addEventListener(type, ...args);
    };
    const listeners = new Set();
    let pending = null;
    const context = vm.createContext({
        window: dom.window, document: dom.window.document, console: { ...console, error: () => {} },
        ...playbackSelection, EpisodeRelease: playbackSelection, ProgressService,
        chrome: { storage: { onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) } } },
        setTimeout: fn => { pending = fn; return 1; },
        clearTimeout: () => { pending = null; },
        Utils: require('../src/shared/utils/Utils.js')
    });
    context.i18n = loadI18n(language);
    vm.runInContext(fs.readFileSync('src/pages/movie-details/MetaRenderer.js', 'utf8'), context);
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
    const note = doc.querySelector('.hero-watch-note');
    assert.equal(button.querySelector('.watch-movie-label').textContent, 'Продолжить');
    assert.equal(note.textContent, 'E1 «<Title>» · осталось 2\u00a0мин', 'the line under the button; one season needs no season number');
    assert.equal(button.getAttribute('aria-label'), 'Продолжить просмотр E1');
    assert.equal(restart.hidden, true, 'ten seconds in, there is nothing to start over');
    assert(doc.querySelector('.hero-next-episode-content').textContent.includes('E4'));
    button.focus();
    m.currentProgressRecord.timestamp = 75;
    m.patchHeroEpisodeCard();
    assert.equal(doc.querySelector('.watch-movie-btn'), button, 'a new position does not replace the button');
    assert.equal(doc.activeElement, button);
    assert.equal(restart.hidden, false);
    assert.equal(restart.querySelector('.watch-restart-label').textContent, 'Серию с начала');
    m.currentProgressRecord.timestamp = 45;
    const continueAction = () => m.getContinueWatchingAction();
    assert.equal(continueAction().timestamp, 45);
    assert.equal(continueAction().episodeTitle, '<Title>');
    assert.equal(continueAction().kind, 'resume');
    m.currentProgressRecord.episode = 2;
    m.patchHeroEpisodeCard();
    assert.equal(doc.activeElement, button, 'focus survives target changes');
    assert.match(note.textContent, /^E2 «Two»/);
    delete m.selectedMovie.nextEpisode;
    m.patchHeroEpisodeCard();
    assert.equal(doc.getElementById('heroNextEpisode'), null, 'no upcoming episode, no card');
    m.selectedMovie.status = 'ended';
    assert.equal(m.renderHeroNextEpisode(m.selectedMovie), '');
    m.currentProgressRecord.completed = true;
    m.currentWatchTarget = { reason: 'NEXT_AFTER_COMPLETED', seasonNumber: 2, episodeNumber: 1, episodeTitle: 'Next' };
    m.selectedMovie.seasons.push({ number: 2, episodes: [] });
    assert.equal(m.getHeroWatchState().label, 'Продолжить');
    assert.equal(m.getHeroWatchState().note, 'S2E1 «Next»', 'after a finished episode the line names the next one');
    assert.equal(m.getHeroWatchState().restart, false);
    assert.equal(continueAction().seasonNumber, 2);
    assert.equal(continueAction().timestamp, 0);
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

    // A player's «7 серия» only repeats the number; the season's list, once loaded, gives the name.
    const unnamed = createHarness().manager;
    unnamed.selectedMovie.seasons = [{ number: 1, episodeCount: 9 }];
    Object.assign(unnamed.currentProgressRecord, { episode: 7, episodeLabel: '7 серия' });
    assert.equal(unnamed.getContinueWatchingAction().episodeTitle, null);
    unnamed.elements.movieDetailsContainer = undefined;
    unnamed.seasonsBrowserCache = new Map([[1, { episodes: [{ episodeNumber: 7, name: 'Одна минута' }] }]]);
    unnamed.applySeasonDetails(1);
    assert.match(unnamed.getHeroWatchState().note, /^E7 «Одна минута»/);

    const en = createHarness('en').manager;
    assert.equal(en.getHeroWatchState().label, 'Continue');
    assert.match(en.getHeroWatchState().note, /^E1 «<Title>»/);
    assert(en.renderHeroNextEpisode(en.selectedMovie).includes('Next episode'));

    const hydrate = createHarness().manager;
    delete hydrate.selectedMovie.seasons;
    hydrate.progressService = { getProgress: async () => ({ season: 1, episode: 1, timestamp: 12, completed: false }) };
    hydrate.episodeHistoryService = { getHistory: async () => ({}) };
    await hydrate._hydrateSeasonsProgressAndHistory(hydrate.selectedMovie, null);
    assert.equal(hydrate.currentProgressRecord.timestamp, 12, 'resume hydrates even without a seasons list');

    // The place this browser has is in the first frame, for a guest as well; the cloud is asked afterwards.
    const first = createHarness().manager;
    const localReads = [];
    first.progressService = { getProgress: async (id, options) => { localReads.push(options?.localOnly); return { season: 1, episode: 2, timestamp: 77, completed: false }; } };
    first.episodeHistoryService = { getHistory: async () => ({ '1:1': { completed: true } }) };
    first.currentProgressRecord = first.currentWatchTarget = first.currentEpisodeHistory = null;
    await first.readKeptState('42');
    assert.deepEqual(localReads, [true]);
    assert.equal(first.currentProgressRecord, null, 'nothing is known before the film is drawn');
    first.applyKeptPlace({ kinopoiskId: 99, isSeries: true });
    assert.equal(first.currentProgressRecord, null, 'the place belongs to another film');
    first.applyKeptPlace(first.selectedMovie);
    assert.match(first.getHeroWatchState().note, /^E2 «Two»/);
    assert.equal(first.currentEpisodeHistory['1:1'].completed, true);
    first.currentProgressRecord = null;
    first.applyKeptPlace(first.selectedMovie);
    assert.equal(first.currentProgressRecord, null, 'read once: a place taken off since does not come back');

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
    assert.match(note.textContent, /^S1E2 «Two»/);
    assert.equal(restart.hidden, false, '77 s in offers «Серию с начала»');
    m.progressService.getProgress = async () => null;
    listener({ watching_progress_42: {} }, 'local');
    flushTimer();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(button.querySelector('.watch-movie-label').textContent, 'Смотреть', 'deleting progress removes resume');
    assert.equal(note.hidden, true);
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
    assert.equal(main.querySelector('.watch-movie-label').textContent, 'Продолжить');
    assert.equal(doc.querySelector('.hero-watch-note').textContent, 'Остановились на 1:12:30');
    assert.equal(main.getAttribute('aria-label'), 'Продолжить «Film» с 1:12:30');
    assert.equal(restart.hidden, false);
    assert.equal(restart.querySelector('.watch-restart-label').textContent, 'С начала');
    for (const progress of [
        { timestamp: 30, duration: 7200 },
        { timestamp: 7170, duration: 7200 },
        { timestamp: 6500, duration: 7200, completed: true },
        { timestamp: 4350, completed: true },
        null
    ]) {
        film.currentProgressRecord = progress;
        film.patchHeroWatchButtons();
        assert.equal(main.querySelector('.watch-movie-label').textContent, 'Смотреть', JSON.stringify(progress));
        assert.equal(main.hasAttribute('aria-label'), false);
        assert.equal(restart.hidden, true);
    }
    assert.equal(film.formatResumeTime(754), '12:34');
    // `completed` stays with a film for ever: watched again, it is continued like any other.
    film.currentProgressRecord = { timestamp: 4350, duration: 7200, completed: true };
    assert.equal(film.getHeroWatchState().label, 'Продолжить');
    // A source that does not tell the length: the film's own one decides.
    film.currentProgressRecord = { timestamp: 7170 };
    assert.equal(film.getHeroWatchState().label, 'Продолжить');
    film.selectedMovie.movieLength = 120;
    assert.equal(film.getHeroWatchState().label, 'Смотреть', '30 seconds before the end is finished');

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

/** A press starts what the button names, from the place it names, whatever was chosen before. */
async function runWatchPress() {
    const film = { kinopoiskId: 7, name: 'Film', type: 'movie' };
    const series = { kinopoiskId: 42, name: 'Series', isSeries: true, type: 'tv-series', seasons: [{ number: 1, episodes: [
        { episodeNumber: 1, name: 'One' }, { episodeNumber: 2, name: 'Two' }, { episodeNumber: 3, name: 'Three' }] }] };
    const open = (movie, progress) => {
        const { manager } = createHarness();
        const started = [];
        const progressService = { getProgress: async () => progress, saveProgress: async () => {} };
        const controller = new PlaybackController({ progressService });
        Object.assign(manager, {
            selectedMovie: movie, currentProgressRecord: progress, progressService, playbackController: controller,
            proPlayerEnabled: false, playerRegistry: {}, currentSources: [{ url: 'https://source.test/1' }],
            seasonsBrowserCache: new Map(), hasMountedPlayerFor: () => false,
            getPlayerModal: () => ({ isMinimized: () => false, isShown: () => true }), getLastSource: async () => null,
            changeVideoSource: async () => { started.push(controller.getSelection()); return true; }
        });
        manager.elements = {
            videoContainer: { innerHTML: '', querySelectorAll: () => [], querySelector: () => null },
            videoPlayerModal: { style: { display: 'block' } },
            sourceButtonsContainer: { querySelectorAll: () => [], querySelector: () => ({ getAttribute: () => 'parser:kinogo' }) }
        };
        for (const name of ['openPlayerWindow', 'updatePlayerHeaderTitle', 'updatePlayerNavigationControls', 'populateSourceSelector',
            'updateActiveSourceButton', 'togglePlayPause', 'setupPlayerMessageListener']) manager[name] = () => {};
        const place = () => { const { seasonNumber, episodeNumber, initialTimestamp } = started.at(-1); return [seasonNumber, episodeNumber, initialTimestamp]; };
        return { manager, controller, started, place };
    };

    const stopped = open(film, { timestamp: 4350, duration: 7200 });
    await stopped.manager.handleWatchClick();
    assert.deepEqual(stopped.place(), [null, null, 4350], '«Продолжить» of a film started it from the beginning');
    assert.equal(stopped.manager.pendingPlaybackRestart, null);
    stopped.manager.handleWatchFromStart();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(stopped.place(), [null, null, 0], '«С начала»');
    assert.equal(stopped.manager.pendingPlaybackRestart.kinopoiskId, '7');

    const watched = open(film, { timestamp: 7150, duration: 7200, completed: true });
    await watched.manager.handleWatchClick();
    assert.deepEqual(watched.place(), [null, null, 0]);
    assert.equal(watched.manager.pendingPlaybackRestart.kinopoiskId, '7', 'the source would go back to the credits by itself');

    // The episode opened before the player was closed used to win over the button.
    const back = open(series, { season: '1 сезон', episode: '2 серия', timestamp: 600, duration: 2400 });
    back.controller.setSelection({ kinopoiskId: 42, mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 3, source: 'SEASONS_TAB' });
    back.controller.setActiveProvider('kinogo');
    back.controller.close();
    await back.manager.handleWatchClick();
    assert.deepEqual(back.place(), [1, 2, 600]);
    // And an episode picked after closing opened an empty player: it starts a new one.
    back.controller.close();
    await back.manager.playSelection({ kinopoiskId: 42, mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 3, source: 'SEASONS_TAB', initialTimestamp: 0 });
    assert.deepEqual(back.place(), [1, 3, 0]);
    assert.equal(back.started.length, 2);

    // Picked in the open window while the position is still being read.
    const picked = open(series, null);
    let answer;
    picked.manager.progressService.getProgress = () => new Promise(resolve => { answer = resolve; });
    const press = picked.manager.handleWatchClick();
    picked.controller.setSelection({ kinopoiskId: 42, mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 3, source: 'PLAYER_PROVIDER_PICKER' });
    answer({ season: '1 сезон', episode: '1 серия', timestamp: 90, duration: 2400 });
    await press;
    assert.deepEqual(picked.place(), [1, 3, 0]);

    // The programme of «Эфир» keeps its episode and reads no position.
    const live = open(series, null);
    live.manager.broadcastEpisode = { seasonNumber: 1, episodeNumber: 2 };
    live.controller.setBroadcastSelection({ kinopoiskId: 42, mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 2 });
    live.manager.progressService.getProgress = async () => { throw new Error('a broadcast reads no position'); };
    await live.manager.handleWatchClick();
    assert.deepEqual(live.place(), [1, 2, 0]);
    console.log('MovieDetails watch press: starts what the button names');
}

module.exports = { createHarness };
if (require.main === module) run().then(runWatchPress).catch(error => { console.error(error); process.exitCode = 1; });
