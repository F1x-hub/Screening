// What belongs to the page rather than to one source's frame: full screen, the keys wherever the focus fell, the
// small window in the corner (a pause, the countdown to the next episode), the volume and the speed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const { installMovieDetailsPlayerHost } = require('../src/pages/movie-details/PlayerHost.js');
const { installMovieDetailsWatchActions } = require('../src/pages/movie-details/WatchActions.js');
const { MovieDetailsPlayerModal } = require('../src/pages/movie-details/PlayerModalController.js');
const { AutoNextCoordinator } = require('../src/shared/services/player/AutoNextCoordinator.js');
require('../src/shared/services/player/PlayerMediaControls.js');

const MARKUP = `
    <button id="page">Страница</button>
    <div id="videoPlayerModal" style="display: flex"><div class="modal">
        <div id="playerStage">
            <div id="playerTopBar"><button id="episodesButton" aria-expanded="false"></button><button id="sourcesButton" aria-expanded="false"></button>
                <div><button id="roomButton" aria-expanded="false"></button><button id="torrentEntryBtn" aria-expanded="true"></button></div></div>
            <div id="videoContainer" tabindex="-1"><iframe src="https://vidlink.pro/tv/1/1/2"></iframe></div>
            <button id="stageButton">Источник</button><input id="stageField"><button id="minimizeVideoBtn"></button>
        </div>
        <div id="cinemaMiniBar" hidden><b id="cinemaMiniTitle"></b><small id="cinemaMiniMeta"></small>
            <button id="cinemaMiniPlayBtn"></button><button id="cinemaMiniExpandBtn"></button><button id="cinemaMiniCloseBtn"></button></div>
    </div></div>`;

function pageWithPlayer() {
    const dom = new JSDOM(MARKUP, { url: 'https://example.test/', pretendToBeVisual: true });
    const { window } = dom;
    const { document } = window;
    let full = null;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    const setFull = element => { full = element; document.dispatchEvent(new window.Event('fullscreenchange')); };
    document.documentElement.requestFullscreen = async () => setFull(document.documentElement);
    document.exitFullscreen = async () => setFull(null);
    Object.assign(globalThis, { window, document });

    class Manager {
        static PLAYER_SHORTCUT_KEYS = new Set([' ', 'k', 'f', 'e']);
        static playerShortcutKey(event) { return event.key.toLowerCase(); }
    }
    installMovieDetailsPlayerHost(Manager);
    installMovieDetailsWatchActions(Manager, () => ({ MEDIA_PLAYER_TORRENT_SOURCE: 'mediaplayer:torrent' }));
    const byId = id => document.getElementById(id);
    const sent = [];
    const manager = Object.assign(new Manager(), {
        elements: { videoPlayerModal: byId('videoPlayerModal'), videoContainer: byId('videoContainer'), playerStage: byId('playerStage'), playerTopBar: byId('playerTopBar'),
            minimizeVideoBtn: byId('minimizeVideoBtn'), videoTitle: { textContent: 'Он' }, videoSubtitle: { textContent: 'S1E2' } },
        postToPlayerFrame: (frame, message) => { sent.push(message); return true; },
        isTrustedPlayerMessage: () => true,
        closeEpisodePicker() { byId('episodesButton').setAttribute('aria-expanded', 'false'); },
        watchEntryController: { close: () => byId('sourcesButton').setAttribute('aria-expanded', 'false') },
        toggleWatchRoomPanel: force => byId('roomButton').setAttribute('aria-expanded', String(force)),
        destroyPlayer() {},
        getPlayerModal() { return this.modal ||= new MovieDetailsPlayerModal({ getModal: () => byId('videoPlayerModal'), getPicture: () => byId('videoContainer') }); },
        isVideoPlayerShown() { return this.getPlayerModal().isShown(); }
    });
    manager.setupPlayerMessageListener();
    manager.bindPlayerShortcutForwarding();
    return {
        manager, sent, byId, window, document,
        fromFrame: async data => {
            window.dispatchEvent(new window.MessageEvent('message', { data }));
            await new Promise(resolve => setImmediate(resolve));
        },
        press: (key, target) => {
            sent.length = 0;
            const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
            target.dispatchEvent(event);
            return { sent: sent.map(message => `${message.type} ${message.key}`), kept: event.defaultPrevented };
        },
        close: () => window.close()
    };
}

test('the player asks for full screen and the page goes there itself, so its cards stay over the picture', async () => {
    const { document, fromFrame, sent, manager, close } = pageWithPlayer();
    await fromFrame({ type: 'PLAYER_CONTROLS_VISIBILITY', visible: true, paused: false });
    assert.deepEqual(sent.at(-1), { type: 'PLAYER_PRESENTATION', mini: false, fullscreen: false }, 'a new frame learns that the page decides');
    await fromFrame({ type: 'PLAYER_FULLSCREEN_TOGGLE' });
    assert.equal(document.fullscreenElement, document.documentElement);
    assert.equal(sent.at(-1).fullscreen, true, 'its button turns into the way back');
    let lists = 0;
    manager.toggleEpisodePicker = () => { lists += 1; };
    manager.playerEpisodeNavigation = { picker: true };
    await fromFrame({ type: 'PLAYER_EPISODE_PICKER_TOGGLE' });
    assert.deepEqual([lists, document.fullscreenElement], [1, document.documentElement], 'its «Серии» opens the list over the picture');
    await fromFrame({ type: 'PLAYER_FULLSCREEN_TOGGLE' });
    assert.equal(document.fullscreenElement, null);

    await fromFrame({ type: 'PLAYER_FULLSCREEN_TOGGLE' });
    await manager.minimizePlayer(false, { mini: true });
    assert.equal(document.fullscreenElement, null, 'the small window needs the page back');
    await fromFrame({ type: 'PLAYER_FULLSCREEN_TOGGLE' });
    assert.equal(document.fullscreenElement, null, 'the small window has no full screen');

    manager.restorePlayer();
    assert.equal(document.activeElement.id, 'videoContainer', 'the focus is on the picture, not on «Закрыть»');
    await fromFrame({ type: 'PLAYER_FULLSCREEN_TOGGLE' });
    manager.closeVideoModal();
    assert.equal(document.fullscreenElement, null, 'closing the player leaves full screen too');
    close();
});

test('the open settings of the player are marked on the stage: a small picture grows for them', async () => {
    const { byId, fromFrame, close } = pageWithPlayer();
    const marks = () => [...byId('playerStage').classList].filter(name => name !== 'player-stage');
    await fromFrame({ type: 'PLAYER_CONTROLS_VISIBILITY', visible: true, paused: false, menu: true });
    assert.deepEqual(marks(), ['has-player-menu']);
    await fromFrame({ type: 'PLAYER_CONTROLS_VISIBILITY', visible: false, paused: false, menu: false });
    assert.deepEqual(marks(), ['is-quiet']);
    close();
});

test('one list over the picture at a time: the player\'s panel takes the place of a list of the title bar, once', async () => {
    const { byId, fromFrame, manager, sent, close } = pageWithPlayer();
    const word = menu => fromFrame({ type: 'PLAYER_CONTROLS_VISIBILITY', visible: true, paused: false, menu });
    const open = () => manager.getOpenPlayerList()?.id || '';
    for (const id of ['episodesButton', 'sourcesButton', 'roomButton']) {
        byId(id).setAttribute('aria-expanded', 'true');
        assert.equal(open(), id, 'the torrent panel is a screen of its own');
        await word(true);
        assert.equal(open(), '');
        await word(false);
    }

    // A press on the title bar: the player is asked to close its panel; what it said just before must not close the new list.
    await word(true);
    sent.length = 0;
    manager.closePlayerMenu();
    assert.deepEqual(sent, [{ type: 'PLAYER_MENU_CLOSE' }]);
    byId('episodesButton').setAttribute('aria-expanded', 'true');
    await word(true);
    assert.equal(open(), 'episodesButton');
    await word(false);
    assert.equal(open(), 'episodesButton');
    sent.length = 0;
    manager.closePlayerMenu();
    assert.deepEqual(sent, [], 'nothing is open in the player');
    close();
});

test('Escape closes a list and gives the focus back only to a button reached by Tab', () => {
    const { byId, manager, document, close } = pageWithPlayer();
    const button = byId('sourcesButton');
    const leave = () => { button.setAttribute('aria-expanded', 'true'); document.activeElement.blur(); manager.leavePlayerList(); return document.activeElement; };
    assert.equal(leave(), document.body, 'opened by the mouse: the ring of a focused button would keep the bar over the film');
    manager.tabbedListButton = button;
    assert.equal(leave(), button);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    close();
});

test('Escape pressed in a source\'s frame closes the top layer of the page, never the player of a broadcast', async () => {
    const { fromFrame, manager, close } = pageWithPlayer();
    const { MovieDetailsModalStack } = require('../src/pages/movie-details/ModalStack.js');
    const { getMovieDetailsMethod } = require('./helpers/movieDetailsSource.cjs');
    const closed = [];
    let list = true;
    const stack = new MovieDetailsModalStack();
    stack.register('video-player', { order: 80, isOpen: () => true, close: () => closed.push('player') });
    stack.register('player-list', { order: 45, isOpen: () => list, close: () => { closed.push('list'); list = false; } });
    manager.getModalStack = () => stack;
    manager.closeTopLayer = new Function(`return { ${getMovieDetailsMethod('closeTopLayer')} }.closeTopLayer`)();
    await fromFrame({ type: 'PLAYER_ESCAPE' });
    await fromFrame({ type: 'PLAYER_ESCAPE' });
    assert.deepEqual(closed, ['list', 'player']);
    manager.broadcastLock = {};
    await fromFrame({ type: 'PLAYER_ESCAPE' });
    assert.deepEqual(closed, ['list', 'player']);
    close();
});

test('the page takes its own player down at once: a message to itself would reach the next player', () => {
    const { manager, window, sent, close } = pageWithPlayer();
    const calls = [];
    window.MovieExtension_PlayerCleaner = { reset: () => calls.push('reset') };
    window.postMessage = message => calls.push(message.type);
    Object.assign(manager, { detachTorrentPlaybackVideo() {}, activePlayerId: null, playerRegistry: { rutube: { container: window.document.createElement('div'), dataOnly: false } } });
    manager.unmountActivePlayer();
    assert.deepEqual(calls, ['reset'], 'a torrent or a direct link');
    manager.activePlayerId = 'rutube';
    sent.length = 0;
    manager.unmountActivePlayer();
    assert.deepEqual(calls, ['reset', 'reset'], 'a source of the list');
    assert.equal(sent.some(message => message.type === 'PAUSE'), true);
    delete window.MovieExtension_PlayerCleaner;
    close();
});

test('keys reach the film from the picture and from the page left without a focus, not from a field', async () => {
    const { byId, document, press, manager, close } = pageWithPlayer();
    assert.deepEqual(press(' ', byId('videoContainer')), { sent: ['PLAYER_SHORTCUT  '], kept: true });
    assert.deepEqual(press('e', document.body), { sent: ['PLAYER_SHORTCUT e'], kept: true }, 'the frame that had the focus gave way to the next episode');
    assert.deepEqual(press(' ', byId('stageField')), { sent: [], kept: false });
    assert.deepEqual(press('k', byId('page')), { sent: [], kept: false }, 'the page behind keeps its keys');
    const button = byId('stageButton');
    assert.deepEqual(press(' ', button), { sent: ['PLAYER_SHORTCUT  '], kept: true }, 'a button clicked with the mouse does not swallow the pause');
    button.matches = selector => selector === ':focus-visible';
    assert.deepEqual(press(' ', button), { sent: [], kept: false }, 'a button reached by Tab is pressed by Space');
    await manager.minimizePlayer(false, { mini: true });
    assert.deepEqual(press(' ', document.body), { sent: [], kept: false }, 'the page scrolls again while the film plays in the corner');
    close();
});

test('the small window names the pause and the next episode, and its button starts it there', async t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const { manager, byId, fromFrame, sent, close } = pageWithPlayer();
    const played = [];
    manager.autoNextCoordinator = new AutoNextCoordinator({ onPlayNext: target => played.push(target), onChange: () => manager.syncCinemaMiniBar() });
    const button = byId('cinemaMiniPlayBtn');
    const row = () => [byId('cinemaMiniMeta').textContent, button.getAttribute('aria-label'), button.dataset.paused];

    await fromFrame({ type: 'PLAYER_CONTROLS_VISIBILITY', visible: true, paused: true });
    await manager.minimizePlayer(false, { mini: true });
    assert.deepEqual(row(), ['S1E2', 'Смотреть', 'true'], 'minimised on a pause: the film is not said to play');
    await fromFrame({ type: 'PLAYER_CONTROLS_VISIBILITY', visible: false, paused: false });
    assert.deepEqual(row(), ['S1E2', 'Пауза', 'false']);

    const next = { kinopoiskId: 1, seasonNumber: 1, episodeNumber: 3, source: 'AUTO_NEXT' };
    manager.autoNextCoordinator.startPrompt(next, null);
    assert.deepEqual(row(), ['Следующая через 10 сек', 'Смотреть сейчас', 'true']);
    t.mock.timers.tick(2000);
    assert.equal(row()[0], 'Следующая через 8 сек');
    sent.length = 0;
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(played, [next]);
    assert.deepEqual(row(), ['S1E2', 'Пауза', 'false'], 'the countdown is over');
    assert.equal(sent.some(message => message.type === 'PLAYER_START'), false, 'the finished episode does not start again');

    manager.elements.videoContainer.replaceChildren();
    manager.syncCinemaMiniBar();
    assert.equal(row()[1], 'Смотреть', 'nothing plays yet: a release or a source has to be chosen');
    button.click();
    assert.equal(manager.getPlayerModal().isMini(), false, 'and that is done in the big window');
    close();
});

test('an episode that starts by itself stays in the small window; a chosen one opens the player', async () => {
    const { manager, close } = pageWithPlayer();
    Object.assign(manager, { selectedMovie: { kinopoiskId: 1 }, updatePlayerHeaderTitle() {}, updatePlayerNavigationControls() {},
        refuseSpecialOnline: () => true });
    await manager.minimizePlayer(false, { mini: true });
    await manager.playSelection({ seasonNumber: 1, episodeNumber: 3, source: 'AUTO_NEXT' });
    assert.equal(manager.getPlayerModal().isMini(), true);
    await manager.playSelection({ seasonNumber: 1, episodeNumber: 4, source: 'SEASONS_TAB' });
    assert.equal(manager.getPlayerModal().isShown(), true);
    close();
});

test('the page keeps one volume for all sources and the speed of a title; a mute lasts while it is open', async () => {
    const { manager, sent, fromFrame, window, close } = pageWithPlayer();
    window.PlayerMediaControls = globalThis.PlayerMediaControls;
    const kept = { 7: { rate: 1.5 } };
    globalThis.WatchPreferences = { get: async id => ({ ...kept[id] }), patch: async (id, { rate }) => { kept[id] = { rate }; } };
    manager.selectedMovie = { kinopoiskId: 7 };
    /** What a frame that has just opened is told. */
    const newFrame = async () => {
        sent.length = 0;
        await fromFrame({ type: 'PLAYER_FRAME_HELLO' });
        const { type, ...levels } = sent.find(message => message.type === 'PLAYER_LEVELS');
        return levels;
    };
    assert.deepEqual(await newFrame(), { volume: null, muted: false, evenVolume: null, rate: 1.5, rateLocked: false }, 'no volume yet: the source tells its own');
    await fromFrame({ type: 'PLAYER_LEVELS_SET', volume: .4, muted: false });
    await fromFrame({ type: 'PLAYER_LEVELS_SET', rate: 1.75 });
    await fromFrame({ type: 'PLAYER_LEVELS_SET', evenVolume: true });
    await fromFrame({ type: 'PLAYER_LEVELS_SET', volume: .4, muted: true });
    assert.deepEqual(await newFrame(), { volume: .4, muted: true, evenVolume: true, rate: 1.75, rateLocked: false }, 'another source, the next episode');
    assert.equal(kept[7].rate, 1.75);
    assert.equal(window.localStorage.getItem('movieExtension_videoVolume'), '0.4', 'the next visit has the sound');

    manager.watchRoomController = { room: {}, handleProviderPlayerMessage: () => false };
    assert.equal((await newFrame()).rateLocked, true);
    await fromFrame({ type: 'PLAYER_LEVELS_SET', rate: 2 });
    assert.equal(kept[7].rate, 1.75, 'a room changes nothing in what is kept');
    manager.watchRoomController = null;

    manager.selectedMovie = { kinopoiskId: 8 };
    assert.deepEqual(await newFrame(), { volume: .4, muted: true, evenVolume: true, rate: 1, rateLocked: false }, 'the speed belongs to its title');
    manager.selectedMovie = { kinopoiskId: 7 };
    assert.equal((await newFrame()).rate, 1.75);
    delete globalThis.WatchPreferences;
    close();
});
