/**
 * Live findings in the owner's Chrome on 2026-11-30, host side:
 * - Alloha numbers «Магическая битва» as 3 seasons (24/23/12) while the catalogue puts 59
 *   episodes in season 1: S2E1 «Предыдущая» asked S1E59, S1E24 «Следующая» asked S1E25,
 *   and the page then moved to another source by itself.
 * - «undefined сезон» in the picker for a catalogue Season 0.
 * - A picker choice was not in the progress 8 s later (Collaps «Ведьмак»).
 * - A film served in two parts saved its position as S1E2.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { loadI18n } = require('./helpers/i18n.cjs');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');
const { TorrentAdapter } = require('../src/shared/services/player/adapters/TorrentAdapter.js');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function loadManager({ elements = {} } = {}) {
    const window = {
        location: { href: 'chrome-extension://test-id/src/pages/movie-details/movie-details.html', origin: 'chrome-extension://test-id' },
        addEventListener() {}, postMessage() {}
    };
    const document = { addEventListener() {}, getElementById: id => elements[id] || null };
    const quiet = { ...console, info() {}, log() {}, warn() {}, groupCollapsed() {}, groupEnd() {} };
    const context = { window, document, console: quiet, URL, Map, Set, Date, Promise, setTimeout, clearTimeout, setInterval, clearInterval, AbortSignal, i18n: loadI18n() };
    context.globalThis = context;
    vm.createContext(context);
    // The page loads the shared episode helpers (resolveAdjacentEpisode) before itself.
    new vm.Script(read('src/shared/services/player/PlaybackSelection.js'), { filename: 'PlaybackSelection.js' }).runInContext(context);
    for (const { file, source } of readMovieDetailsFiles()) {
        new vm.Script(source.replace(/^import .*;\r?\n/gm, ''), { filename: file }).runInContext(context);
    }
    new vm.Script(read('src/pages/movie-details/WatchEntryPage.js'), { filename: 'WatchEntryPage.js' }).runInContext(context);
    const Manager = window.MovieDetailsManager;
    Object.assign(Manager.prototype, window.MovieDetailsWatchEntryMethods);
    return { Manager, window };
}

const JUJUTSU = {
    kinopoiskId: 1381125, isSeries: true, type: 'anime',
    // The catalogue's view: one season of 59 episodes.
    seasons: [{ number: 1, episodesCount: 59 }]
};

function manager(Manager, { providerId = 'alloha', mode = 'NATIVE_BRIDGE' } = {}) {
    const instance = Object.create(Manager.prototype);
    instance.selectedMovie = JUJUTSU;
    instance.isEpisodePlayableByDate = () => true;
    const adapter = providerId === 'mediaplayer:torrent' ? new TorrentAdapter() : { id: providerId, getSelectionMode: () => mode };
    instance.playbackController = { getActiveProvider: () => providerId, getAdapter: id => (id === providerId ? adapter : null) };
    return instance;
}
const at = (seasonNumber, episodeNumber) => ({ kinopoiskId: 1381125, mediaType: 'anime', seasonNumber, episodeNumber });
const pick = value => value && { seasonNumber: value.seasonNumber, episodeNumber: value.episodeNumber };

test('the arrows follow the seasons the active source numbers itself', () => {
    const { Manager } = loadManager();
    const m = manager(Manager);
    assert.deepEqual(pick(m.resolveAdjacentEpisode(JUJUTSU, at(1, 24), 'next')), { seasonNumber: 1, episodeNumber: 25 },
        'before the source has said anything the catalogue decides');

    assert.equal(m.noteProviderEpisodeLayout({ seasons: [1, 2, 3], seasonNumber: 1, episodeCount: 24 }), true);
    assert.deepEqual(pick(m.resolveAdjacentEpisode(JUJUTSU, at(1, 24), 'next')), { seasonNumber: 2, episodeNumber: 1 },
        'Alloha has no S1E25: its next episode is S2E1');
    assert.deepEqual(pick(m.resolveAdjacentEpisode(JUJUTSU, at(1, 23), 'next')), { seasonNumber: 1, episodeNumber: 24 });

    m.noteProviderEpisodeLayout({ seasons: [1, 2, 3], seasonNumber: 2, episodeCount: 23 });
    assert.deepEqual(pick(m.resolveAdjacentEpisode(JUJUTSU, at(2, 1), 'previous')), { seasonNumber: 1, episodeNumber: 24 },
        'S2E1 «Предыдущая» asked S1E59');
    assert.deepEqual(pick(m.resolveAdjacentEpisode(JUJUTSU, at(2, 3), 'next')), { seasonNumber: 2, episodeNumber: 4 },
        'S2E3 said «Следующая серия недоступна»');
    assert.deepEqual(pick(m.resolveAdjacentEpisode(JUJUTSU, at(2, 23), 'next')), { seasonNumber: 3, episodeNumber: 1 });
    assert.equal(m.resolveAdjacentEpisode(JUJUTSU, at(3, 1), 'previous')?.seasonNumber, 2);

    // Another source, or another film, has its own numbering.
    m.playbackController.getActiveProvider = () => 'kinogo';
    assert.equal(m.getActiveProviderEpisodeLayout(), null);
    m.playbackController.getActiveProvider = () => 'alloha';
    m.selectedMovie = { ...JUJUTSU, kinopoiskId: 2 };
    assert.equal(m.getActiveProviderEpisodeLayout(), null);
});

test('a neighbour episode carries its own name, never a number written as a name', () => {
    const { Manager } = loadManager();
    const m = manager(Manager);
    const names = ['Начало', '2 серия SD/FullHD', 'Серия 3', '', 'Шторм'];
    const series = { ...JUJUTSU, seasons: [{ number: 1, episodes: names.map((nameRu, index) => ({ episodeNumber: index + 1, nameRu })) }] };
    m.selectedMovie = series;
    const next = episode => m.resolveAdjacentEpisode(series, at(1, episode), 'next')?.episodeTitle ?? null;
    assert.deepEqual([1, 2, 3, 4].map(next), [null, null, null, 'Шторм']);
    assert.equal(m.resolveAdjacentEpisode(series, at(1, 2), 'previous').episodeTitle, 'Начало');

    // The page's own list (TMDB) knows more than the catalogue.
    m.seasonsBrowserCache = new Map([[1, { episodes: names.map((_name, index) => ({ episode_number: index + 1, name: `Глава ${index + 1}` })) }]]);
    assert.equal(next(1), 'Глава 2');

    // A source that cuts the season in its own way: its episode 5 is not the catalogue's.
    m.noteProviderEpisodeLayout({ seasons: [1, 2], seasonNumber: 1, episodeCount: 24 });
    assert.equal(next(4), null);
});

test('only a native source\'s well-formed layout is kept', () => {
    const { Manager } = loadManager();
    const direct = manager(Manager, { providerId: 'seasonvar', mode: 'DIRECT' });
    assert.equal(direct.noteProviderEpisodeLayout({ seasons: [1, 2], seasonNumber: 1, episodeCount: 3 }), false);
    const m = manager(Manager);
    for (const bad of [{}, { seasons: [1], seasonNumber: 2, episodeCount: 3 }, { seasons: [1], seasonNumber: 1, episodeCount: 0 },
        { seasons: 'x', seasonNumber: 1, episodeCount: 3 }, { seasons: [1], seasonNumber: 1, episodeCount: 1e9 }]) {
        assert.equal(m.noteProviderEpisodeLayout(bad), false, JSON.stringify(bad));
    }
});

function pickerElements() {
    const element = () => ({ style: {}, innerHTML: '', scrollLeft: 0, setAttribute() {}, querySelector: () => null,
        querySelectorAll: () => [], getBoundingClientRect: () => ({ left: 0, right: 0 }) });
    return { pickerSeasonsSection: element(), pickerSeasonsList: element(), pickerEpisodesList: element(),
        pickerEpisodeRanges: element(), pickerEpisodeHeader: element() };
}

test('the picker lists the active source\'s seasons and the episodes it has', async () => {
    const elements = pickerElements();
    const { Manager } = loadManager({ elements });
    const m = manager(Manager);
    m.playerRegistry = {};
    m.playbackController.getSelection = () => at(2, 3);
    m.noteProviderEpisodeLayout({ seasons: [1, 2, 3], seasonNumber: 2, episodeCount: 23 });
    await m.renderEpisodePickerContent();
    const seasons = [...elements.pickerSeasonsList.innerHTML.matchAll(/data-season-number="(\d+)"/g)].map(match => Number(match[1]));
    assert.deepEqual(seasons, [1, 2, 3]);
    const episodes = [...elements.pickerEpisodesList.innerHTML.matchAll(/data-episode-number="(\d+)"/g)].map(match => Number(match[1]));
    assert.equal(Math.max(...episodes), 23);
});

test('a catalogue Season 0 is not «undefined сезон», and is offered only from torrents', async () => {
    const elements = pickerElements();
    const { Manager } = loadManager({ elements });
    const m = manager(Manager, { providerId: 'kinogo' });
    m.playerRegistry = {};
    m.selectedMovie = { kinopoiskId: 749374, isSeries: true, seasons: [{ number: 0, episodesCount: 8 }, { number: 1, episodesCount: 25 }, { number: 2, episodesCount: 12 }] };
    m.playbackController.getSelection = () => ({ kinopoiskId: 749374, seasonNumber: 2, episodeNumber: 1 });
    await m.renderEpisodePickerContent();
    assert.doesNotMatch(elements.pickerSeasonsList.innerHTML, /undefined/);
    const seasons = [...elements.pickerSeasonsList.innerHTML.matchAll(/data-season-number="(\d+)"/g)].map(match => Number(match[1]));
    assert.deepEqual(seasons, [1, 2], 'KinoGo\'s menus have no specials to open');

    const pickerOf = async (providerId, mode, seasonNumber) => {
        const page = manager(Manager, { providerId, mode });
        page.playerRegistry = {};
        page.selectedMovie = m.selectedMovie;
        page.playbackController.getSelection = () => ({ kinopoiskId: 749374, mediaType: 'tv-series', seasonNumber, episodeNumber: 1 });
        await page.renderEpisodePickerContent();
        return page;
    };
    await pickerOf('vidlink', 'DIRECT', 2);
    assert.doesNotMatch(elements.pickerSeasonsList.innerHTML, /data-season-number="0"/, 'VidLink played a regular episode under a special\'s name');
    const torrent = await pickerOf('mediaplayer:torrent', 'DIRECT', 0);
    assert.match(elements.pickerSeasonsList.innerHTML, /class="picker-season-btn active" data-season-number="0"[^>]*>Спецвыпуски</, 'the special on screen is the open season');
    const chosen = [];
    torrent.playSelection = async selection => { chosen.push(selection); };
    torrent.closeEpisodePicker = () => {};
    torrent.pickerBrowsingSeasonNumber = 0;
    await torrent.onPickerEpisodeClick(3);
    assert.deepEqual([chosen[0].seasonNumber, chosen[0].episodeNumber], [0, 3], 'and its episodes stay specials');
});

test('a source without the episode says so and is not replaced by another source', () => {
    const { Manager, window } = loadManager();
    window.PlayerSourceLifecycle = { setState() {} };
    const m = Object.create(Manager.prototype);
    m.proPlayerEnabled = true;
    m.elements = { videoContainer: {} };
    const failures = [];
    m.handleWatchSourceFailure = (...args) => { failures.push(args); };
    m.setPlayerSourceState('unavailable', { reason: 'episode-unavailable', message: 'Источник не смог открыть эту серию.' });
    assert.deepEqual(failures, []);
    m.setPlayerSourceState('unavailable', { reason: 'no-playback' });
    assert.equal(failures.length, 1, 'a source that does not play at all still hands over');

    const lacking = [];
    const counted = [];
    Object.assign(m, {
        selectedMovie: { kinopoiskId: 42 }, sourceSwitchRequestId: 3, invalidateSourceCache() {},
        noteEpisodeMissing: value => lacking.push(value), observePlayerMetrics: state => counted.push(state)
    });
    const { onLifecycleState } = m.createSourceLifecycleOptions({ url: 'parser:kodik', parserId: 'kodik', movieId: 42, requestId: 3 });
    onLifecycleState('unavailable', { reason: 'episode-unavailable' });
    m.activeSourceValue = 'parser:exfs';
    m.setPlayerSourceState('unavailable', { reason: 'episode-unavailable' });
    assert.deepEqual(lacking, ['parser:kodik', 'parser:exfs']);
    assert.deepEqual(counted, [], 'nor is it counted as a failed start');
    assert.equal(failures.length, 1);
    onLifecycleState('error', { reason: 'media-error' });
    assert.deepEqual([counted, failures.length], [['error'], 2]);
});

test('a chosen episode moves the mounted player, else the page opens the source on it by its own lifecycle', async () => {
    const { Manager } = loadManager();
    const { PlaybackController } = require('../src/shared/services/player/PlaybackController.js');
    const NATIVE = { getSelectionMode: () => 'NATIVE_BRIDGE' };
    const IN_PLACE = { getSelectionMode: () => 'DIRECT', supportsInPlaceSelection: () => true, supportsDirectSeasonEpisode: () => true };
    const DIRECT = { getSelectionMode: () => 'DIRECT', supportsDirectSeasonEpisode: () => true };
    /** What the page did for S1E5, with a source whose adapter answers `applied`. */
    const choose = async (adapter, applied, { mounted = true, meanwhile = null } = {}) => {
        const done = [];
        const playbackController = new PlaybackController({ progressService: { saveProgress: async () => {} } });
        if (adapter) playbackController.registerAdapter({ id: 'one', canHandle: () => true, canApplySelection: () => true, unmount() {},
            async applySelection() { done.push('moved in place'); await null; meanwhile?.(playbackController, m); return applied; }, ...adapter });
        const m = Object.assign(Object.create(Manager.prototype), {
            selectedMovie: { kinopoiskId: 7 }, playbackController, activePlayerId: mounted ? 'one' : null,
            playerRegistry: { one: { initialized: mounted } },
            elements: { videoContainer: { querySelectorAll: () => [] }, videoPlayerModal: { style: { display: 'flex' } } }, getPlayerModal: () => ({ isMinimized: () => false }),
            updatePlayerHeaderTitle() {}, updatePlayerNavigationControls() {}, updateSourceGuidance() {}, refuseSpecialOnline: () => false,
            startPlayerFrame: () => done.push('frame started'), bindProviderVideoTracking: id => done.push(`progress of ${id}`),
            changeVideoSource: async value => { done.push(`opened ${value}`); return true; }
        });
        playbackController.setSelection({ kinopoiskId: 7, mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 4, source: 'SEASONS_TAB' });
        playbackController.setActiveProvider('one');
        await m.playSelection({ kinopoiskId: 7, mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 5, source: 'PLAYER_PROVIDER_PICKER' });
        return done;
    };
    assert.deepEqual(await choose(NATIVE, true), ['moved in place', 'frame started']);
    assert.deepEqual(await choose(IN_PLACE, true), ['moved in place', 'progress of one']);
    assert.deepEqual(await choose(NATIVE, false), ['moved in place', 'opened parser:one'], 'declined: not the last notice over a choice that did nothing');
    assert.deepEqual(await choose(IN_PLACE, false), ['moved in place', 'opened parser:one']);
    assert.deepEqual(await choose(IN_PLACE, true, { mounted: false }), ['opened parser:one'],
        'after a card there is no player: the adapter would mount one without a retry and other sources');
    assert.deepEqual(await choose(DIRECT, true), ['opened parser:one'], 'Seasonvar and the embeds open a new player for each episode');
    assert.deepEqual(await choose(null, true), ['opened parser:one'], 'a source without an adapter is not a dead end');
    assert.deepEqual(await choose(IN_PLACE, false, { meanwhile: owner => owner.setSelection({ ...owner.getSelection(), episodeNumber: 6 }) }),
        ['moved in place'], 'a later choice has the player');
    assert.deepEqual(await choose(IN_PLACE, false, { meanwhile: owner => owner.close() }), ['moved in place'], 'nothing opens in a closed window');

    // The release of the next episode may be looked for: meanwhile the arrows answer.
    const wanted = [];
    const torrent = Object.assign(Object.create(Manager.prototype), {
        selectedMovie: { kinopoiskId: 7 }, playbackController: new PlaybackController({ progressService: { saveProgress: async () => {} } }),
        activeSourceValue: 'mediaplayer:torrent', elements: { videoContainer: { querySelectorAll: () => [] }, videoPlayerModal: { style: { display: 'flex' } } },
        getPlayerModal: () => ({ isMinimized: () => false }), updatePlayerHeaderTitle() {}, updatePlayerNavigationControls() {},
        openTorrentEpisode() { wanted.push(this.playbackController.getSelection().episodeNumber); return new Promise(() => {}); }
    });
    for (const episodeNumber of [5, 6]) {
        await torrent.playSelection({ kinopoiskId: 7, mediaType: 'tv-series', seasonNumber: 1, episodeNumber, source: 'SEASONS_TAB' });
    }
    assert.deepEqual(wanted, [5, 6], 'a torrent goes on by itself');
});

function controller() {
    const { PlaybackController } = require('../src/shared/services/player/PlaybackController.js');
    const saves = [];
    const progressService = { saveProgress: async (id, payload) => { saves.push({ id, ...payload }); } };
    const instance = new PlaybackController({ progressService });
    return { instance, saves };
}

test('an explicitly chosen episode is in the progress at once, after the old one', async () => {
    const { instance, saves } = controller();
    const adapter = { id: 'collaps', getProgressConfidence: () => 'PARTIAL' };
    instance.getAdapter = id => (id === 'collaps' ? adapter : null);
    instance.activeProviderId = 'collaps';
    instance.setSelection({ kinopoiskId: 1044004, mediaType: 'tv-series', seasonNumber: 1, episodeNumber: 3, source: 'RESUME', providerId: 'collaps' });
    instance.runtimeState.mediaIdentity = { kinopoiskId: 1044004, seasonNumber: 1, episodeNumber: 3 };
    instance.runtimeState.currentTime = 500;
    instance.runtimeState.progressConfidence = 'PARTIAL';
    saves.length = 0;
    instance.setSelection({ kinopoiskId: 1044004, mediaType: 'tv-series', seasonNumber: 2, episodeNumber: 1, source: 'PLAYER_PROVIDER_PICKER', providerId: 'collaps' });
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(saves.map(save => [save.season, save.episode, save.timestamp]), [['1 сезон', '3 серия', 500], ['2 сезон', '1 серия', 0]]);

    // A special that no online source has must not become what «Продолжить» opens.
    saves.length = 0;
    instance.setSelection({ kinopoiskId: 1044004, mediaType: 'tv-series', seasonNumber: 0, episodeNumber: 5, source: 'SEASONS_TAB', providerId: 'collaps' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(saves.some(save => save.episode === '5 серия'), false);

    // An opaque source never writes a position it cannot see.
    adapter.getProgressConfidence = () => 'OPAQUE';
    saves.length = 0;
    instance.setSelection({ kinopoiskId: 1044004, mediaType: 'tv-series', seasonNumber: 2, episodeNumber: 2, source: 'PLAYER_PROVIDER_PICKER', providerId: 'collaps' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(saves.some(save => save.episode === '2 серия' && save.timestamp === 0), false);
});

test('a film keeps no episode in its progress, even when its provider serves it in parts', () => {
    const { instance, saves } = controller();
    instance.setSelection({ kinopoiskId: 46708, mediaType: 'movie', seasonNumber: null, episodeNumber: null, source: 'HERO_WATCH' });
    instance.handleProgressUpdate({ season: 'Сезон 1', episode: 'Серия 2', timestamp: 900, movieId: 46708 });
    const save = saves.at(-1);
    assert.equal(save.timestamp, 900);
    assert.equal(save.season, null);
    assert.equal(save.episode, null);
});
