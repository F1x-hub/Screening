/**
 * Auto-next for provider frames (Alloha, Collaps, KinoGo, Ex-FS, VidLink, VidFast):
 * player-cleaner reports the end of the host's episode as
 * PLAYER_EPISODE_ENDED, PlaybackController.handleFrameEpisodeEnded accepts it only
 * for the canonical episode, and the same AutoNextCoordinator countdown follows.
 * A frame-reported end is never a reliable completion.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { readMovieDetailsSource, getMovieDetailsMethod } = require('./helpers/movieDetailsSource.cjs');

global.localStorage = {
    _data: {},
    getItem(key) { return this._data[key] || null; },
    setItem(key, val) { this._data[key] = String(val); },
    removeItem(key) { delete this._data[key]; }
};
global.window = { localStorage: global.localStorage };

const { canAutoNext } = require('../src/shared/services/player/PlaybackRuntime');
const { PlaybackController } = require('../src/shared/services/player/PlaybackController');
const { AutoNextCoordinator } = require('../src/shared/services/player/AutoNextCoordinator');
const { KpBalancerAdapter } = require('../src/shared/services/player/adapters/KpBalancerAdapter');
const { KinogoAdapter } = require('../src/shared/services/player/adapters/KinogoAdapter');
const { ExFsAdapter } = require('../src/shared/services/player/adapters/ExFsAdapter');
const { TmdbEmbedAdapter } = require('../src/shared/services/player/adapters/TmdbEmbedAdapter');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try {
        fn();
        passed += 1;
        console.log(`  ✓ ${name}`);
    } catch (error) {
        failed += 1;
        console.error(`  ✗ ${name}`);
        console.error(error);
    }
}

const series = { mediaType: 'tv-series', kinopoiskId: 404900, seasonNumber: 2, episodeNumber: 3 };
const nextEpisode = { seasonNumber: 2, episodeNumber: 4, isReleased: true };
const frameEnd = { progressConfidence: 'PARTIAL', isEnded: true, endedSignal: 'FRAME_CONFIRMED' };

test('canAutoNext: a confirmed frame end is eligible', () => {
    for (const adapter of [new KpBalancerAdapter('alloha'), new KpBalancerAdapter('collaps'), new KinogoAdapter(), new ExFsAdapter(), new TmdbEmbedAdapter('vidlink')]) {
        assert.strictEqual(canAutoNext({ selection: { ...series, providerId: adapter.id }, runtime: frameEnd, providerCapabilities: adapter, nextEpisode }), true, adapter.id);
    }
});

test('canAutoNext: PARTIAL without the frame signal, Veoveo and films stay ineligible', () => {
    const alloha = new KpBalancerAdapter('alloha');
    assert.strictEqual(canAutoNext({ selection: series, runtime: { progressConfidence: 'PARTIAL', isEnded: true }, providerCapabilities: alloha, nextEpisode }), false);
    assert.strictEqual(canAutoNext({ selection: series, runtime: frameEnd, providerCapabilities: new KpBalancerAdapter('veoveo'), nextEpisode }), false);
    assert.strictEqual(canAutoNext({ selection: { ...series, mediaType: 'movie' }, runtime: frameEnd, providerCapabilities: alloha, nextEpisode }), false);
    assert.strictEqual(canAutoNext({ selection: series, runtime: { ...frameEnd, isEnded: false }, providerCapabilities: alloha, nextEpisode }), false);
    assert.strictEqual(canAutoNext({ selection: series, runtime: frameEnd, providerCapabilities: null, nextEpisode }), false);
});

function createController() {
    const saved = [];
    const marked = [];
    const controller = new PlaybackController({
        progressService: { saveProgress: async (id, payload) => { saved.push(payload); } },
        episodeHistoryService: { markCompleted: async (...args) => { marked.push(args); } }
    });
    controller.setSelection({ ...series, title: 'Во все тяжкие', providerId: 'alloha', source: 'HERO_WATCH' });
    controller.setActiveProvider('alloha');
    return { controller, saved, marked };
}

const endReport = { reason: 'near-end', seasonNumber: 2, episodeNumber: 3, currentTime: 2878, duration: 2880 };

test('handleFrameEpisodeEnded notifies ended listeners for the canonical episode, without completion', () => {
    const { controller, saved, marked } = createController();
    const events = [];
    controller.subscribeEnded(event => events.push(event));
    assert.strictEqual(controller.handleFrameEpisodeEnded(endReport), true);
    assert.strictEqual(events.length, 1);
    assert.strictEqual(events[0].runtime.isEnded, true);
    assert.strictEqual(events[0].runtime.endedSignal, 'FRAME_CONFIRMED');
    assert.strictEqual(events[0].adapter.id, 'alloha');
    assert.ok(saved.every(payload => payload.completed === false), 'a frame end is not a completion');
    assert.strictEqual(marked.length, 0, 'EpisodeHistory is not written');
    // Reported once per episode.
    assert.strictEqual(controller.handleFrameEpisodeEnded({ ...endReport, reason: 'ended', currentTime: 2880 }), false);
    controller.destroy();
});

test('handleFrameEpisodeEnded rejects another episode, short media, early positions, films, Veoveo and broadcasts', () => {
    const { controller } = createController();
    let count = 0;
    controller.subscribeEnded(() => { count += 1; });
    assert.strictEqual(controller.handleFrameEpisodeEnded({ ...endReport, episodeNumber: 4 }), false);
    assert.strictEqual(controller.handleFrameEpisodeEnded({ ...endReport, duration: 100, currentTime: 99 }), false);
    assert.strictEqual(controller.handleFrameEpisodeEnded({ ...endReport, currentTime: 2870 }), false);
    assert.strictEqual(controller.handleFrameEpisodeEnded({ ...endReport, reason: 'ended', duration: 30, currentTime: 30 }), false);
    assert.strictEqual(controller.handleFrameEpisodeEnded({ ...endReport, selectionVersion: controller.selectionVersion + 1 }), false);
    controller.setActiveProvider('veoveo');
    assert.strictEqual(controller.handleFrameEpisodeEnded(endReport), false);
    controller.setActiveProvider('seasonvar');
    assert.strictEqual(controller.handleFrameEpisodeEnded(endReport), false, 'the page follows Seasonvar\'s own video');
    controller.setActiveProvider('alloha');
    controller.broadcastMode = true;
    assert.strictEqual(controller.handleFrameEpisodeEnded(endReport), false);
    controller.broadcastMode = false;
    controller.setSelection({ kinopoiskId: 1, mediaType: 'movie', providerId: 'alloha' });
    assert.strictEqual(controller.handleFrameEpisodeEnded({ ...endReport, seasonNumber: null, episodeNumber: null }), false);
    assert.strictEqual(count, 0);
    controller.destroy();
});

function wire(prompt = {}) {
    const { controller } = createController();
    const played = [];
    const coordinator = new AutoNextCoordinator({
        playbackController: controller,
        onPlayNext: target => played.push(target),
        resolveNextEpisode: () => ({ seasonNumber: 2, episodeNumber: 4, isReleased: true })
    });
    controller.subscribeEnded(event => coordinator.handlePlaybackEnded({
        movie: { kinopoiskId: series.kinopoiskId },
        selection: event.selection,
        runtime: event.runtime,
        adapter: controller.getAdapter(event.selection?.providerId),
        mountToken: event.token,
        ...prompt
    }));
    controller.subscribeCancelAutoNext(() => coordinator.cancel());
    return { controller, coordinator, played };
}

test('the frame end starts the same 10 s countdown, and «Смотреть сейчас» plays the next episode', () => {
    const { controller, coordinator, played } = wire();
    controller.handleFrameEpisodeEnded(endReport);
    const state = coordinator.getState();
    assert.strictEqual(state.active, true);
    assert.strictEqual(state.remainingSeconds, 10);
    assert.deepStrictEqual([state.targetSelection.seasonNumber, state.targetSelection.episodeNumber, state.targetSelection.source], [2, 4, 'AUTO_NEXT']);
    coordinator.playNow();
    assert.strictEqual(played.length, 1);
    controller.destroy();
    coordinator.destroy();
});

test('the provider playing the next episode itself cancels the countdown, so nothing switches twice', () => {
    const { controller, coordinator, played } = wire();
    controller.handleFrameEpisodeEnded(endReport);
    assert.strictEqual(coordinator.getState().active, true);
    // EPISODE_CHANGED from the frame (noticeLoadedMenuEpisode) → updateSelection.
    controller.updateSelection({ seasonNumber: 2, episodeNumber: 4 });
    assert.strictEqual(coordinator.getState().active, false);
    coordinator.playNow();
    assert.strictEqual(played.length, 0);
    // The next episode's progress leaves the runtime no longer ended.
    controller.handleProgressUpdate({ seasonNumber: 2, episodeNumber: 4, timestamp: 12, movieId: series.kinopoiskId });
    assert.strictEqual(controller.getRuntimeState().isEnded, false);
    assert.strictEqual(controller.getRuntimeState().endedSignal, null);
    controller.destroy();
    coordinator.destroy();
});

test('closing the player stops the countdown: the next episode must not open it again', () => {
    const { controller, coordinator, played } = wire();
    controller.handleFrameEpisodeEnded(endReport);
    controller.close();
    assert.strictEqual(coordinator.getState().active, false);
    coordinator.playNow();
    assert.strictEqual(played.length, 0);
    controller.destroy();
    coordinator.destroy();
});

test('without a countdown the next episode is offered and waits for a press', () => {
    const { controller, coordinator, played } = wire({ countdown: false });
    controller.handleFrameEpisodeEnded(endReport);
    assert.strictEqual(coordinator.getState().active, true);
    assert.strictEqual(coordinator.getState().remainingSeconds, 0);
    assert.strictEqual(coordinator.timerId ?? null, null, 'nothing counts down');
    coordinator.playNow();
    assert.strictEqual(played.length, 1);
    controller.destroy();
    coordinator.destroy();
});

test('VidLink: the end of the episode its address names brings the next one', () => {
    const { controller, coordinator, played } = wire();
    controller.setActiveProvider('vidlink');
    controller.updateSelection({ providerId: 'vidlink' });
    assert.strictEqual(controller.handleFrameEpisodeEnded(endReport), true);
    coordinator.playNow();
    assert.deepStrictEqual([played[0].seasonNumber, played[0].episodeNumber], [2, 4]);
    controller.destroy();
    coordinator.destroy();
});

test('a seek back from the end stops the countdown', () => {
    const { controller, coordinator, played } = wire();
    controller.handleFrameEpisodeEnded(endReport);
    assert.strictEqual(controller.handleFrameEpisodeResumed(), true);
    assert.strictEqual(coordinator.getState().active, false);
    assert.strictEqual(played.length, 0);
    assert.strictEqual(controller.handleFrameEpisodeResumed(), false);
    controller.destroy();
    coordinator.destroy();
});

test('player-cleaner reports the end only for a named episode, and the page trusts the messages', () => {
    const cleaner = fs.readFileSync(path.join(__dirname, '../content-scripts/player-cleaner.js'), 'utf8');
    const block = cleaner.slice(cleaner.indexOf('const endingEpisode'), cleaner.indexOf("type: 'PLAYER_EPISODE_ENDED'"));
    for (const guard of ['broadcastState', 'canonicalPickerRequested', 'nativeSelectionOperation', 'playingEpisodeKey() === selectionKey(canonicalSelectionContext)', 'isContentVideo(media)']) {
        assert.ok(block.includes(guard), `missing guard ${guard}`);
    }
    assert.ok(cleaner.includes("type: 'PLAYER_EPISODE_RESUMED'"));
    const page = readMovieDetailsSource();
    const trustedMethod = getMovieDetailsMethod('isTrustedPlayerMessage');
    const trusted = trustedMethod.slice(0, trustedMethod.indexOf('if (!playerMessageTypes.has'));
    assert.ok(trusted.includes("'PLAYER_EPISODE_ENDED'") && trusted.includes("'PLAYER_EPISODE_RESUMED'"));
    assert.ok(page.includes('handleFrameEpisodeEnded?.('));
});

console.log(`\nframeEpisodeAutoNext: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
