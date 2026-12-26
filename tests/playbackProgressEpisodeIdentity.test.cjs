const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PlaybackController } = require('../src/shared/services/player/PlaybackController');

const SERIES = { kinopoiskId: 412344, title: 'Менталист', mediaType: 'tv-series', seasonNumber: 1, providerId: 'kinogo' };

function harness() {
    const saves = [];
    const controller = new PlaybackController({
        progressService: { saveProgress: async (movieId, payload) => { saves.push({ movieId, ...payload }); } }
    });
    controller.episodeHistoryService = null;
    const last = () => saves.at(-1);
    return { controller, saves, last };
}

test('a time report without the episode keeps the episode the player shows', () => {
    const { controller, last } = harness();
    controller.setSelection({ ...SERIES, episodeNumber: 7, source: 'PROVIDER_SWITCH' });
    // An Allplay frame (KinoGo) cannot read its own menus, so it reports the time alone.
    controller.handleProgressUpdate({ timestamp: 22, movieId: 412344 });
    assert.equal(last().season, '1 сезон');
    assert.equal(last().episode, '7 серия',
        'saved without the episode, every report erased it and «Смотреть» started the series at S1E1');
    assert.equal(last().timestamp, 22);
});

test('a film\'s time report stays a film\'s', () => {
    const { controller, last } = harness();
    controller.setSelection({ kinopoiskId: 301, title: 'Матрица', mediaType: 'movie' });
    controller.handleProgressUpdate({ timestamp: 1200, movieId: 301 });
    assert.equal(last().season, null);
    assert.equal(last().episode, null);
    assert.equal(last().timestamp, 1200);
});

test('a report that names the episode still wins over the selection', () => {
    const { controller, last } = harness();
    // Nothing canonical yet (no source chosen), so the provider's own episode is accepted.
    controller.setSelection({ ...SERIES, episodeNumber: 2, source: 'HERO_WATCH', providerId: null });
    controller.handleProgressUpdate({ season: 'Сезон 1', episode: 'Серия 3', timestamp: 340, movieId: 412344 });
    assert.equal(Number(String(last().episode).match(/\d+/)?.[0]), 3);
    assert.equal(last().timestamp, 340);
    assert.equal(controller.getSelection().episodeNumber, 3);
});

test('moving to another episode does not give it the old episode\'s time', async () => {
    const { controller, saves, last } = harness();
    controller.setSelection({ ...SERIES, episodeNumber: 1, source: 'PROVIDER_SWITCH' });
    controller.handleProgressUpdate({ timestamp: 133, movieId: 412344 });
    controller.setSelection({ ...SERIES, episodeNumber: 2, source: 'PLAYER_NAVIGATION', initialTimestamp: 0 });
    assert.deepEqual([last().episode, last().timestamp], ['1 серия', 133], 'the old episode keeps its time');
    // Closing or moving on before the new episode reports flushes again.
    await controller.flushProgress({ force: true });
    assert.deepEqual([last().episode, last().timestamp], ['2 серия', 0],
        'the flush saved episode 1\'s 2:13 as episode 2\'s position');
    assert.ok(saves.every(save => !(save.episode === '2 серия' && save.timestamp === 133)));
});

test('a resume selection keeps its own position until the episode reports', async () => {
    const { controller, last } = harness();
    controller.setSelection({ ...SERIES, episodeNumber: 3, source: 'PROVIDER_SWITCH' });
    controller.handleProgressUpdate({ timestamp: 50, movieId: 412344 });
    controller.setSelection({ ...SERIES, episodeNumber: 6, source: 'RESUME', initialTimestamp: 1335 });
    await controller.flushProgress({ force: true });
    assert.deepEqual([last().episode, last().timestamp], ['6 серия', 1335]);
});

test('the provider\'s own move to another episode starts it from the beginning', () => {
    const { controller } = harness();
    controller.setSelection({ ...SERIES, episodeNumber: 6, source: 'PROVIDER_SWITCH', initialTimestamp: 1366 });
    controller.updateSelection({ seasonNumber: 1, episodeNumber: 7, providerId: 'kinogo' });
    assert.equal(controller.getSelection().episodeNumber, 7);
    assert.equal(controller.getSelection().initialTimestamp, 0, 'a later remount would seek episode 7 to 22:46');

    controller.updateSelection({ providerId: 'exfs', source: 'PROVIDER_SWITCH', initialTimestamp: 90 });
    controller.updateSelection({ providerId: 'kinogo', source: 'PROVIDER_SWITCH' });
    assert.equal(controller.getSelection().initialTimestamp, 90, 'a source switch on the same episode keeps its position');
});

test('an in-place episode change in an open player resets the position too', async () => {
    const { controller, last } = harness();
    controller.registerAdapter({
        id: 'kinogo', label: 'KinoGo', canHandle: () => true, canApplySelection: () => true,
        getSelectionMode: () => 'NATIVE_BRIDGE', supportsEpisodePicker: () => true, applySelection: async () => true
    });
    controller.setSelection({ ...SERIES, episodeNumber: 4, source: 'PROVIDER_SWITCH' });
    controller.setActiveProvider('kinogo');
    controller.isOpen = true;
    controller.handleProgressUpdate({ timestamp: 610, movieId: 412344 });
    const result = await controller.applySelection({ ...SERIES, episodeNumber: 5, source: 'PLAYER_PROVIDER_PICKER', initialTimestamp: 0 });
    assert.equal(result.status, 'PENDING_NATIVE_UI');
    assert.deepEqual(controller.getRuntimeState().mediaIdentity, { kinopoiskId: 412344, seasonNumber: 1, episodeNumber: 5 });
    await controller.flushProgress({ force: true });
    assert.deepEqual([last().episode, last().timestamp], ['5 серия', 0]);
});

const FILM = { kinopoiskId: 301, title: 'Матрица', mediaType: 'movie' };

/** A native video the controller follows itself (a torrent, AnimeGo, DreamCast). */
function followedVideo({ duration = 1500 } = {}) {
    const { controller, saves, last } = harness();
    const video = Object.assign(new EventTarget(), { currentTime: 0, duration, paused: false, isConnected: true });
    const adapter = {
        id: 'local', label: 'Local', canHandle: () => true, getProgressConfidence: () => 'RELIABLE',
        supportsTimestampResume: () => true, supportsEnded: () => true
    };
    controller.registerAdapter(adapter);
    const at = time => { video.currentTime = time; video.dispatchEvent(new Event('timeupdate')); };
    const load = () => video.dispatchEvent(new Event('loadedmetadata'));
    return { controller, saves, last, video, at, load };
}

test('a video followed here stays reliable beside the cleaner\'s own reports about it', () => {
    const { controller, saves, video, at } = followedVideo();
    controller.setSelection({ ...SERIES, episodeNumber: 2, providerId: 'local', source: 'RESUME' });
    assert.equal(controller.attachExternalVideo(video, { providerId: 'local' }), true);
    at(700);
    controller.handleProgressUpdate({ season: '1 сезон', episode: '2 серия', timestamp: 700, movieId: 412344 });
    assert.equal(controller.getRuntimeState().progressConfidence, 'RELIABLE');
    at(1400);
    assert.equal(saves.at(-1).completed, true, 'the report took the certainty away, and the episode was never marked watched');
    video.isConnected = false;
    controller.handleProgressUpdate({ season: '1 сезон', episode: '2 серия', timestamp: 90, movieId: 412344 });
    assert.equal(saves.at(-1).timestamp, 90, 'a video that has left the page has no say');
});

test('a film opened at a saved place keeps it until the source gets there', () => {
    const { controller, saves, last } = harness();
    controller.setSelection({ ...FILM, initialTimestamp: 2400, providerId: 'kinogo' });
    controller.handleProgressUpdate({ timestamp: 8, movieId: 301 });
    controller.flushProgress({ force: true });
    assert.equal(saves.length, 0, 'the seconds before the jump replaced 40 minutes');
    assert.equal(controller.getSelection().initialTimestamp, 2400);
    controller.handleProgressUpdate({ timestamp: 2395, movieId: 301 });
    assert.equal(last().timestamp, 2395);
    controller.handleProgressUpdate({ timestamp: 5, movieId: 301 });
    assert.equal(last().timestamp, 5, 'from there on every place is the viewer\'s, the beginning too');
});

test('a source that never goes to the saved place is believed after 20 seconds', () => {
    const { controller, last } = harness();
    controller.setSelection({ ...FILM, initialTimestamp: 2400, providerId: 'exfs' });
    controller.handleProgressUpdate({ timestamp: 21, movieId: 301 });
    assert.equal(last().timestamp, 21);
    assert.equal(controller.getSelection().initialTimestamp, 21);
});

test('a live report moves the place another source starts from and stores nothing', () => {
    const { controller, saves } = harness();
    controller.setSelection({ ...FILM, providerId: 'kinogo' });
    controller.handleProgressUpdate({ timestamp: 130, movieId: 301 });
    controller.handleProgressUpdate({ timestamp: 155, movieId: 301, live: true });
    assert.equal(controller.getSelection().initialTimestamp, 155);
    assert.deepEqual(saves.map(save => save.timestamp), [130]);
});

test('another source goes on from where the viewer is, a film\'s too', () => {
    const { controller, saves } = harness();
    controller.setSelection({ ...FILM, initialTimestamp: 600, providerId: 'kinogo' });
    controller.handleProgressUpdate({ timestamp: 3120.8, movieId: 301 });
    controller.updateSelection({ providerId: 'exfs', source: 'PROVIDER_SWITCH' });
    assert.equal(controller.getSelection().initialTimestamp, 3120);
    controller.handleProgressUpdate({ timestamp: 2, movieId: 301 });
    assert.equal(controller.getSelection().initialTimestamp, 3120, 'the new source has not got there yet');
    assert.ok(saves.every(save => save.timestamp > 600));
});

test('closing keeps the place, and writes nothing for a film that has not begun', () => {
    const { controller, saves } = harness();
    controller.setSelection({ ...FILM, providerId: 'kinogo' });
    controller.updateRuntimeState({ progressConfidence: 'PARTIAL', mediaIdentity: { kinopoiskId: 301, seasonNumber: null, episodeNumber: null } });
    controller.close();
    assert.equal(saves.length, 0, 'a 0 took the place of the position in the account');

    controller.setSelection({ ...FILM, providerId: 'kinogo' });
    controller.setActiveProvider('kinogo');
    controller.handleProgressUpdate({ timestamp: 1500, movieId: 301 });
    controller.close();
    assert.equal(controller.getSelection().initialTimestamp, 1500);
    assert.equal(controller.getActiveProvider(), null, 'nothing plays after it: the next choice opens a player anew');
});

test('a report\'s length is kept with what it was measured on', () => {
    const { controller, last } = harness();
    controller.setSelection({ ...SERIES, episodeNumber: 1, source: 'HERO_WATCH', providerId: null });
    controller.handleProgressUpdate({ season: 1, episode: 1, timestamp: 100, duration: 2600, movieId: 412344 });
    assert.equal(last().duration, 2600);
    controller.handleProgressUpdate({ season: 1, episode: 1, timestamp: 130, movieId: 412344 });
    assert.equal(last().duration, 2600, 'the same episode');
    controller.handleProgressUpdate({ season: 1, episode: 2, timestamp: 30, movieId: 412344 });
    assert.equal(last().episode, '2 серия');
    assert.equal(last().duration, undefined, 'the next one has not said its own');
});

test('a video attached again half-way goes on from its place', () => {
    const { controller, video, at, load } = followedVideo();
    controller.setSelection({ ...SERIES, episodeNumber: 2, providerId: 'local', source: 'RESUME', initialTimestamp: 300 });
    controller.attachExternalVideo(video, { providerId: 'local' });
    load();
    assert.equal(video.currentTime, 300);
    at(900);
    controller.attachExternalVideo(video, { providerId: 'local' });
    video.currentTime = 0; // another dub loads its own file
    load();
    assert.equal(video.currentTime, 900, 'it went back to where the player was opened');
});

test('playing on after the end stops the countdown', () => {
    const { controller, video } = followedVideo();
    controller.setSelection({ ...SERIES, episodeNumber: 2, providerId: 'local', source: 'RESUME' });
    controller.attachExternalVideo(video, { providerId: 'local' });
    let cancelled = 0;
    controller.subscribeCancelAutoNext(() => { cancelled += 1; });
    video.dispatchEvent(new Event('play'));
    assert.equal(cancelled, 0);
    video.dispatchEvent(new Event('ended'));
    video.dispatchEvent(new Event('play'));
    assert.equal(cancelled, 1);
});
