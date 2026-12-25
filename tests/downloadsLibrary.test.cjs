/**
 * Downloads page: library rules, the navigation entry that exists only once
 * MediaPlayer is connected, and the Movie Details route that plays one saved copy.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const Model = require('../src/pages/downloads/DownloadsLibraryModel.js');
const Navigation = require('../src/shared/components/Navigation.js');

const GB = 1024 ** 3;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const record = (overrides) => ({
    id: uuid(overrides.n),
    mediaType: 'movie',
    tmdbId: 100 + overrides.n,
    title: `Фильм ${overrides.n}`,
    provider: 'Rutracker',
    quality: '1080p',
    status: 'complete',
    progress: 1,
    totalBytes: 2 * GB,
    downloadedBytes: 0,
    downloadSpeedBytesPerSecond: 0,
    seasonNumber: null,
    episodeNumber: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    ...overrides
});

// ---------- Model ----------

const downloads = [
    record({ n: 1, title: 'Дюна: Часть вторая', status: 'downloading', progress: 0.5, totalBytes: 24 * GB, downloadedBytes: 12 * GB, downloadSpeedBytesPerSecond: 10_000_000, createdAt: '2026-11-08T08:00:00.000Z', updatedAt: '2026-11-08T08:00:00.000Z' }),
    record({ n: 2, title: 'Оппенгеймер', status: 'paused', progress: 41, totalBytes: 10 * GB }),
    record({ n: 3, title: 'Ёлки', status: 'error', progress: 0.1, totalBytes: 4 * GB }),
    record({ n: 4, title: 'Интерстеллар', status: 'complete', totalBytes: 14 * GB, createdAt: '2026-10-01T10:00:00.000Z' }),
    record({ n: 5, title: 'Во все тяжкие', mediaType: 'tv', tmdbId: 1396, seasonNumber: 1, episodeNumber: 2, status: 'complete' }),
    record({ n: 6, title: 'Во все тяжкие', mediaType: 'tv', tmdbId: 1396, seasonNumber: 1, episodeNumber: 1, status: 'downloading', progress: 0.25, downloadSpeedBytesPerSecond: 5_000_000 }),
    record({ n: 7, title: 'Planet.Earth.III.1080p', tmdbId: null, status: 'complete', totalBytes: 3 * GB }),
    { id: '', title: 'broken' },
    null
];

const items = Model.groupDownloads(downloads);
assert.equal(items.length, 6, 'one card per film record, one per series, invalid records dropped');
const series = items.find(item => item.kind === 'series');
assert.equal(series.key, 'tv:1396');
assert.deepEqual(series.records.map(Model.episodeCode), ['S01E01', 'S01E02'], 'episodes are ordered');
const unlinked = items.find(item => !item.linked);
assert.equal(unlinked.tmdbId, null);
assert.equal(unlinked.kind, 'movie');

assert.equal(Model.percent({ progress: 0.5 }), 50, 'a fraction is a share of one');
assert.equal(Model.percent({ progress: 41 }), 41, 'older services report percent');
assert.equal(Model.percent({ status: 'complete', progress: 0 }), 100);
assert.equal(Model.downloadedBytes({ status: 'complete', totalBytes: 5 }), 5);
assert.equal(Model.downloadedBytes({ status: 'paused', progress: 0.5, totalBytes: 10 }), 5, 'derived from progress without a byte count');
assert.equal(Model.downloadedBytes({ status: 'downloading', downloadedBytes: 99, totalBytes: 10 }), 10, 'never more than the file');

assert.deepEqual(Model.filterCounts(items), { all: 6, active: 2, ready: 3, paused: 1, error: 1 },
    'a series counts once per filter that one of its episodes matches');

const activeEntries = Model.visibleEntries(items, { filter: 'active' });
assert.deepEqual(activeEntries.map(entry => entry.item.key).sort(), [`movie:${uuid(1)}`, 'tv:1396'].sort());
assert.deepEqual(activeEntries.find(entry => entry.item.key === 'tv:1396').records.map(r => r.id), [uuid(6)],
    'a filtered series shows only its matching episodes');

const byActivity = Model.visibleEntries(items, { sort: 'activity' }).map(entry => entry.item.title);
assert.equal(byActivity[0], 'Дюна: Часть вторая', 'active downloads come first, newest first');
assert.ok(byActivity.indexOf('Ёлки') < byActivity.indexOf('Оппенгеймер'), 'errors before paused');
assert.ok(byActivity.indexOf('Оппенгеймер') < byActivity.indexOf('Интерстеллар'), 'paused before finished');
assert.equal(Model.visibleEntries(items, { sort: 'size' })[0].item.title, 'Дюна: Часть вторая');
assert.equal(Model.visibleEntries(items, { sort: 'title' })[0].item.title, 'Во все тяжкие');

assert.deepEqual(Model.visibleEntries(items, { query: 'елки' }).map(entry => entry.item.title), ['Ёлки'], 'ё and е match');
assert.deepEqual(Model.visibleEntries(items, { query: 'planet earth' }).map(entry => entry.item.title), ['Planet.Earth.III.1080p'],
    'dots in release names match spaces');
assert.deepEqual(
    Model.visibleEntries(items, { query: 'breaking', titleOf: item => (item.tmdbId === 1396 ? ['Во все тяжкие', 'Breaking Bad'] : []) })
        .map(entry => entry.item.key),
    ['tv:1396'],
    'the original title from TMDB is searchable'
);

const summary = Model.summarize(items);
assert.equal(summary.cards, 6);
assert.equal(summary.activeCount, 2);
assert.equal(summary.downloadSpeed, 15_000_000);
assert.ok(summary.onDiskBytes > 12 * GB + 14 * GB, 'finished files count in full, unfinished by what is on disk');

const allEntries = Model.visibleEntries(items, {});
const pruned = Model.pruneSelection(new Set([uuid(1), uuid(2), 'gone']), Model.visibleEntries(items, { filter: 'active' }));
assert.deepEqual([...pruned], [uuid(1)], 'selection keeps only what is still shown');
const selection = Model.selectionSummary(new Set([uuid(1), uuid(2), uuid(3), uuid(4)]), allEntries);
assert.equal(selection.count, 4);
assert.deepEqual(selection.pausable.map(r => r.id), [uuid(1)]);
assert.deepEqual(selection.resumable.map(r => r.id).sort(), [uuid(2), uuid(3)].sort());
assert.equal(Model.selectionState(series.records, new Set()), 'none');
assert.equal(Model.selectionState(series.records, new Set([uuid(5)])), 'some');
assert.equal(Model.selectionState(series.records, new Set([uuid(5), uuid(6)])), 'all');

assert.equal(Model.canPlay({ status: 'complete' }), true);
assert.equal(Model.canPlay({ status: 'starting' }), true);
assert.equal(Model.canPlay({ status: 'paused' }), false, 'as in the film panel: paused copies resume first');
assert.equal(Model.canResume({ status: 'error' }), true);

// ---------- The copy a series row plays ----------

const copies = [[1, 1], [1, 2], [1, 4], [2, 1]].map(([seasonNumber, episodeNumber], index) =>
    record({ n: 50 + index, mediaType: 'tv', tmdbId: 7, seasonNumber, episodeNumber }));
const chosen = (position, list = copies) => Model.episodeCode(Model.copyToWatch(list, position));
const at = (season, episode, completed = false) => ({ season, episode, completed });
assert.equal(chosen(null), 'S01E01', 'nothing watched yet: the first one');
assert.equal(chosen(at(1, 2)), 'S01E02', 'the episode left half-way');
assert.equal(chosen(at(1, 1, true)), 'S01E02', 'a finished one gives way to the next');
assert.equal(chosen(at(1, 2, true)), 'S01E04', 'the nearest copy there is');
assert.equal(chosen(at(1, 4, true)), 'S02E01', 'and on into the next season');
assert.equal(chosen(at(1, 1, true), copies.slice(1)), 'S01E02', 'the finished copy may be deleted already');
assert.equal(chosen(at(2, 1, true)), 'S02E01', 'nothing later: the same one again');
assert.equal(chosen(at(null, null)), 'S01E01', 'a place without an episode says nothing');
const withSpecials = [record({ n: 60, mediaType: 'tv', tmdbId: 7, seasonNumber: 0, episodeNumber: 1 }), ...copies];
assert.equal(chosen(at(0, 1, true), withSpecials), 'S00E01', 'a special never leads into the first season');
assert.equal(Model.copyToWatch([record({ n: 61, mediaType: 'tv', seasonNumber: null, episodeNumber: null })], null), null);

// ---------- Sections and storage ----------

const sections = Model.splitEntries(Model.visibleEntries(Model.groupDownloads(downloads)));
assert.ok(sections.pending.every(entry => entry.records.some(record => record.status !== 'complete')),
    '«Качаются и ждут» holds every entry with an unfinished record');
assert.ok(sections.ready.length > 0 && sections.ready.every(entry => entry.records.every(record => record.status === 'complete')),
    '«Готовы к просмотру» holds only finished entries');
assert.equal(sections.pending.length + sections.ready.length, Model.visibleEntries(Model.groupDownloads(downloads)).length);
const onlyReadyEpisodes = Model.splitEntries(Model.visibleEntries(Model.groupDownloads(downloads), { filter: 'ready' }));
assert.equal(onlyReadyEpisodes.pending.length, 0, 'the «Готовы» filter leaves nothing unfinished');

const breakdown = Model.storageBreakdown([{ records: [
    { status: 'complete', totalBytes: 100 },
    { status: 'downloading', totalBytes: 200, downloadedBytes: 50 },
    { status: 'paused', totalBytes: 80, progress: 0.5 }
] }]);
assert.deepEqual(breakdown, { readyBytes: 100, partialBytes: 90, leftBytes: 190 });

// ---------- Navigation entry ----------

const ready = { enabled: true, status: 'ready', installPath: 'D:\\MediaPlayer Suite' };
assert.equal(Navigation.isMediaPlayerSetUp(true, ready), true);
assert.equal(Navigation.isMediaPlayerSetUp(false, ready), false, 'MediaPlayer turned off in Settings: no entry');
assert.equal(Navigation.isMediaPlayerSetUp(undefined, undefined), false, 'never connected: no entry');
assert.equal(Navigation.isMediaPlayerSetUp(true, { enabled: true, status: 'path_required' }), false, 'setup not finished');
assert.equal(Navigation.isMediaPlayerSetUp(true, { enabled: true, status: 'verifying', installPath: 'D:\\x' }), false);
assert.equal(Navigation.isMediaPlayerSetUp(true, { ...ready, status: 'error', errorCode: 'connection_failed' }), true,
    'connected, but the service does not answer now: the page says so');
assert.equal(Navigation.isMediaPlayerSetUp(true, { ...ready, status: 'error', errorCode: 'setup_verification_failed' }), false,
    'an installation that never passed verification has no entry');

// The film page asks the service by the same rule: one missed answer does not switch torrents off.
require('../src/shared/services/MediaPlayerService.js');
for (const errorCode of ['', 'connection_failed', 'timeout', 'torrent_not_configured', 'engine_closed', 'setup_verification_failed']) {
    const setup = { ...ready, status: 'error', errorCode };
    assert.equal(MediaPlayerService.isSetUp(setup), Navigation.isMediaPlayerSetUp(true, setup), errorCode || 'no code');
}
{
    let stored = { ...ready, status: 'error', errorCode: 'connection_failed' };
    const service = new MediaPlayerService({ baseUrl: 'http://127.0.0.1:3000',
        fetchImpl: async () => ({ ok: true, json: async () => ({ torrents: { movies: { supported: true, status: 'ready' } } }) }),
        chromeApi: { storage: { local: { get: (key, done) => done({ [key]: stored }), set: (values, done) => { stored = Object.values(values)[0]; done(); } } } } });
    service.getRuntimeReadiness().then(state => {
        assert.deepEqual([state.status, state.errorCode, stored.status], ['ready', '', 'ready'], 'back as soon as the service answers');
    });
}

const navigationSource = fs.readFileSync(path.join(root, 'src/shared/components/Navigation.js'), 'utf8');
assert.match(navigationSource, /id="navDownloadsBtn"[^>]*style="display: \$\{this\.showDownloads \? 'flex' : 'none'\};"/,
    'the entry renders hidden unless MediaPlayer is set up, so nothing appears and disappears');
assert.match(navigationSource, /case 'downloads':\s*return chrome\.runtime\.getURL\('src\/pages\/downloads\/downloads\.html'\)/);

const pageHtml = fs.readFileSync(path.join(root, 'src/pages/downloads/downloads.html'), 'utf8');
const scripts = [...pageHtml.matchAll(/<script[^>]*src="([^"]+)"/g)].map(match => match[1]);
for (const script of ['../../shared/services/MediaPlayerService.js', '../../shared/services/TMDBService.js',
    '../../shared/services/ProgressService.js', '../../shared/components/ConfirmDialog.js', '../../shared/components/Navigation.js',
    'DownloadsLibraryModel.js', 'downloads.js']) {
    assert.ok(scripts.includes(script), `downloads.html loads ${script}`);
}
assert.ok(scripts.indexOf('DownloadsLibraryModel.js') < scripts.indexOf('downloads.js'), 'the model loads before the page');
for (const script of scripts) {
    assert.ok(fs.existsSync(path.resolve(root, 'src/pages/downloads', script)), `${script} exists`);
}

// ---------- Movie Details route ----------

const movieDetailsSource = require('./helpers/movieDetailsSource.cjs').readMovieDetailsFiles().map(item => item.source).join('\n');
const torrentPanelSource = fs.readFileSync(path.join(root, 'src/pages/movie-details/TorrentSourcePanel.js'), 'utf8');
const replaced = [];
const location = { href: 'chrome-extension://id/src/pages/movie-details/movie-details.html' };
const context = vm.createContext({
    console,
    Utils: require('../src/shared/utils/Utils.js'),
    ProgressService: require('../src/shared/services/ProgressService.js').ProgressService,
    i18n: require('./helpers/i18n.cjs').loadI18n('ru'),
    document: { addEventListener() {} },
    window: { location, history: { state: null, replaceState: (_state, _title, url) => { replaced.push(url); location.href = url; } } },
    URL,
    URLSearchParams,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    AbortController
});
vm.runInContext(`${torrentPanelSource}\n${movieDetailsSource.replace(/^import .*?;\r?\n/gm, '')}\nthis.__MovieDetailsManager = MovieDetailsManager;`,
    context, { filename: 'movie-details.js' });
const Manager = context.__MovieDetailsManager;

(async () => {
    const id = uuid(42);
    location.href = `chrome-extension://id/src/pages/movie-details/movie-details.html?movieId=1&torrentDownload=${id}&torrentSeason=2&torrentEpisode=5`;
    const parser = Object.create(Manager.prototype);
    const route = parser.takeTorrentDownloadRoute(new URL(location.href).searchParams);
    assert.deepEqual({ ...route }, { downloadId: id, seasonNumber: 2, episodeNumber: 5 });
    assert.equal(new URL(location.href).searchParams.has('torrentDownload'), false, 'the request leaves the address');
    assert.equal(new URL(location.href).searchParams.get('movieId'), '1', 'the rest of the address stays');
    assert.equal(parser.takeTorrentDownloadRoute(new URLSearchParams('torrentDownload=../../x')), null, 'only a download ID is accepted');
    const embedded = Object.create(Manager.prototype);
    embedded.isEmbedded = true;
    assert.equal(embedded.takeTorrentDownloadRoute(new URLSearchParams(`torrentDownload=${id}`)), null, 'never inside an embedded player');

    const requests = Object.create(Manager.prototype);
    const loaded = { kinopoiskId: 47814, name: 'Весна, лето, осень, зима... и снова весна' };
    requests.torrentRequestId = 3;
    requests.selectedMovie = loaded;
    assert.equal(requests.isTorrentRequestCurrent(3, loaded), true);
    requests.selectedMovie = { ...loaded, providerRatings: { imdb: 8 } };
    assert.equal(requests.isTorrentRequestCurrent(3, loaded), true,
        'an enriched copy of the same film keeps the request: the panel must not stop on «Проверяем…»');
    requests.selectedMovie = { kinopoiskId: 301, name: 'Матрица' };
    assert.equal(requests.isTorrentRequestCurrent(3, loaded), false, 'another film makes it stale');
    requests.selectedMovie = loaded;
    assert.equal(requests.isTorrentRequestCurrent(2, loaded), false, 'a newer request makes it stale');

    function pickerHarness({ downloadsList, series = false, selection = null }) {
        const manager = Object.create(Manager.prototype);
        const calls = { play: [], search: 0, tab: [], status: [] };
        manager.selectedMovie = { kinopoiskId: 7, tmdbId: 1396, name: 'Во все тяжкие', type: series ? 'tv-series' : 'movie' };
        manager.elements = { torrentSourcePanel: { hidden: true, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } } };
        manager.mediaPlayerService = { getCapabilities: async () => ({ torrents: { movies: { status: 'ready' }, television: { status: 'ready', supported: true } } }) };
        manager.playbackController = { getSelection: () => selection };
        manager.isTorrentMovie = () => !series;
        manager.isTorrentAvailable = () => true;
        manager.refreshMediaPlayerReadiness = async () => true;
        manager.isTorrentSearchReusable = () => false;
        manager.isTorrentRequestCurrent = () => true;
        manager.clearTorrentFileSelection = () => {};
        manager.focusTorrentRegion = () => {};
        manager.updateActiveSourceButton = () => {};
        manager.stopTorrentDownloadMonitoring = () => {};
        manager.startTorrentDownloadMonitoring = () => {};
        manager.syncTorrentPanelChrome = () => {};
        manager.ensureTorrentActiveContextFromDownloads = () => {};
        manager.getTorrentActiveDownload = () => null;
        manager.renderTorrentPlaybackStatus = () => {};
        manager.cancelActiveTorrentSearch = () => {};
        manager.setTorrentSourceStatus = (message, state) => calls.status.push([message, state]);
        manager.setTorrentPanelTab = (tab) => calls.tab.push(tab);
        manager.refreshTorrentDownloads = async () => { manager.torrentDownloads = downloadsList; return true; };
        manager.playSavedTorrent = async (downloadId) => { calls.play.push(downloadId); return true; };
        manager.searchTorrentSources = async () => { calls.search += 1; return true; };
        return { manager, calls };
    }

    const film = { id, mediaType: 'movie', tmdbId: 1396, status: 'complete' };
    let harness = pickerHarness({ downloadsList: [film] });
    assert.equal(await harness.manager.openTorrentPicker({ playDownloadId: id }), true);
    assert.deepEqual(harness.calls.play, [id], 'the routed copy plays');
    assert.equal(harness.calls.search, 0, 'no release search for a routed copy');
    assert.equal(harness.calls.tab.at(-1), 'downloads', 'the panel ends on the saved copies tab');

    const notices = [];
    context.Utils.showToast = (message, type) => { notices.push([message, type]); return { dismiss() {} }; };
    harness = pickerHarness({ downloadsList: [{ ...film, tmdbId: 9 }] });
    await harness.manager.openTorrentPicker({ playDownloadId: id });
    assert.deepEqual(harness.calls.play, [], 'a copy of another film never plays');
    assert.equal(harness.calls.search, 1, 'the panel falls back to its usual search');
    assert.deepEqual(notices, [['Этой раздачи больше нет на компьютере. Выберите другую.', 'error']],
        'and says it over the page: the line of the search would replace it in the panel');

    harness = pickerHarness({ downloadsList: [film] });
    await harness.manager.openTorrentPicker();
    assert.deepEqual(harness.calls.play, [], 'opening the panel by hand never auto-plays');
    assert.equal(harness.calls.search, 1);

    // The copy goes on from where the film, or this very episode, was left.
    const { PlaybackController } = require('../src/shared/services/player/PlaybackController.js');
    const episode = { id, mediaType: 'tv', tmdbId: 1396, status: 'complete', seasonNumber: 2, episodeNumber: 5 };
    function windowHarness({ progress = null, series = false, copy = series ? episode : film, minimized = false } = {}) {
        const opened = pickerHarness({ downloadsList: [copy], series });
        const { manager, calls } = opened;
        Object.assign(calls, { windows: 0, unfolded: 0, picker: [] });
        manager.playbackController = new PlaybackController();
        Object.assign(manager.elements, { videoContainer: {}, videoPlayerModal: {} });
        manager.progressService = { getProgress: async () => progress };
        manager.getPlayerModal = () => ({ isMinimized: () => minimized, isShown: () => minimized || calls.windows > 0 });
        manager.showVideoModal = () => { calls.windows += 1; };
        manager.restorePlayer = () => { calls.unfolded += 1; };
        manager.populateSourceSelector = () => {};
        manager.playSavedTorrent = async (downloadId) => {
            const { seasonNumber, episodeNumber, initialTimestamp } = manager.playbackController.getSelection();
            calls.play.push([downloadId, seasonNumber, episodeNumber, initialTimestamp]);
            return true;
        };
        const picker = manager.openTorrentPicker;
        manager.openTorrentPicker = (args) => { calls.picker.push(args?.playDownloadId ?? null); return picker.call(manager, args); };
        return opened;
    }
    const played = async (options, route = {}) => {
        const { manager, calls } = windowHarness(options);
        await manager.openTorrentDownloadRoute({ downloadId: id, ...route });
        return calls.play[0];
    };
    const toEpisode = { seasonNumber: 2, episodeNumber: 5 };
    assert.deepEqual(await played({ progress: { season: null, episode: null, timestamp: 2700, duration: 7200 } }), [id, null, null, 2700],
        '«Смотреть с 45:00» starts at 45:00');
    assert.deepEqual(await played({ progress: { season: null, episode: null, timestamp: 7100, duration: 7200 } }), [id, null, null, 0],
        'a film left in its credits starts over');
    assert.deepEqual(await played({ series: true, progress: { season: 2, episode: 5, timestamp: 720, duration: 2400 } }, toEpisode), [id, 2, 5, 720],
        "a series selects the copy's episode, at its place");
    assert.deepEqual(await played({ series: true, progress: { season: 2, episode: 4, timestamp: 720, duration: 2400 } }, toEpisode), [id, 2, 5, 0],
        'the place of another episode is not this one');
    assert.deepEqual(await played({ series: true, progress: { season: 2, episode: 5, timestamp: 2350, duration: 2400 } }, toEpisode), [id, 2, 5, 0]);

    // The place is read behind the open window; what is chosen meanwhile stays.
    let answer;
    harness = windowHarness({ series: true });
    harness.manager.progressService.getProgress = () => new Promise((resolve) => { answer = resolve; });
    const starting = harness.manager.openTorrentDownloadRoute({ downloadId: id, ...toEpisode });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(harness.calls.windows, 1, 'the window does not wait');
    assert.deepEqual(harness.calls.play, [], 'the copy does');
    harness.manager.playbackController.setSelection({ kinopoiskId: 7, mediaType: 'tv-series', seasonNumber: 2, episodeNumber: 6 });
    answer({ season: 2, episode: 5, timestamp: 720, duration: 2400 });
    await starting;
    assert.deepEqual(harness.calls.play, [[id, 2, 6, 0]]);

    // An episode-less series copy only opens the panel, and no episode's place goes with it.
    harness = windowHarness({ series: true, progress: { season: 2, episode: 5, timestamp: 720, duration: 2400 } });
    await harness.manager.openTorrentDownloadRoute({ downloadId: id });
    assert.deepEqual(harness.calls.picker, [null]);
    assert.equal(harness.manager.playbackController.getSelection().initialTimestamp, 0);

    // The hero's «Скачать»: the releases at once; a player folded to the corner keeps what it plays.
    harness = windowHarness({ progress: { season: null, episode: null, timestamp: 2700, duration: 7200 } });
    await harness.manager.openHeroTorrent();
    assert.equal(harness.calls.windows, 1);
    assert.equal(harness.manager.playbackController.getSelection().initialTimestamp, 2700);
    harness = windowHarness({ minimized: true });
    harness.manager.playbackController.setSelection({ kinopoiskId: 7, mediaType: 'movie', initialTimestamp: 3000 });
    await harness.manager.openHeroTorrent();
    assert.deepEqual([harness.calls.unfolded, harness.calls.windows, harness.calls.picker.length], [1, 0, 1]);
    assert.equal(harness.manager.playbackController.getSelection().initialTimestamp, 3000);

    // ---------- Hero «Скачать» square («4K») joined to «Смотреть» ----------

    function heroHarness() {
        const manager = Object.create(Manager.prototype);
        const label = { textContent: '' };
        const button = { hidden: true, dataset: {}, attributes: {}, querySelector: () => label, setAttribute(name, value) { this.attributes[name] = value; } };
        const searches = [];
        manager.selectedMovie = { kinopoiskId: 301, tmdbId: 603, name: 'Матрица', type: 'movie', year: 1999 };
        manager.elements = { movieDetailsContainer: { querySelector: () => button } };
        manager.mediaPlayerReady = true;
        manager.isTorrentMovie = () => true;
        manager.isTorrentAvailable = () => true;
        manager.playbackController = { getSelection: () => null };
        manager.mediaPlayerService = {
            searchMovieSourcesIncrementally: async (args, options) => {
                searches.push(args);
                options.onStart?.({ jobId: 'job-1' });
                const sources = [
                    { title: 'The Matrix 1999 1080p BDRip', quality: '1080p', seeders: 40 },
                    { title: 'The Matrix 1999 2160p UHD', quality: '2160p', seeders: 12 },
                    { title: 'The Matrix 1999 2160p HDR', quality: '2160p', seeders: 1 }
                ];
                options.onBatch?.([], { status: 'running', sources: sources.slice(0, 1) });
                return { sources };
            },
            cancelMovieSourceSearch: async () => {}
        };
        return { manager, button, label, searches };
    }

    let hero = heroHarness();
    hero.manager.syncHeroDownloadButton();
    assert.equal(hero.button.hidden, false, 'shown once MediaPlayer is ready for this film');
    assert.equal(hero.label.textContent, '', 'only the icon while releases are being looked for');
    assert.equal(hero.button.title, 'Скачать');
    assert.equal(await hero.manager.prefetchHeroTorrentQuality(hero.manager.selectedMovie), true);
    assert.equal(hero.searches.length, 1);
    assert.equal(hero.label.textContent, '4K', 'names the best picture with enough seeders');
    assert.equal(hero.button.title, 'Скачать в 4K', 'the full words stay in the tooltip');
    assert.equal(hero.button.attributes['aria-label'], 'Скачать в 4K: выбрать торрент-раздачу');
    assert.equal(await hero.manager.prefetchHeroTorrentQuality(hero.manager.selectedMovie), false, 'one quiet search per film');
    clearTimeout(hero.manager.heroTorrentPreviewTimer?.id);

    hero = heroHarness();
    hero.manager.torrentSearchKey = hero.manager.getTorrentSearchKey(hero.manager.selectedMovie);
    hero.manager.torrentSources = [{ title: 'The Matrix 1999 1080p', quality: '1080p', seeders: 30 }];
    hero.manager.syncHeroDownloadButton();
    assert.equal(hero.label.textContent, '1080p', 'the own results of the picker name it when they exist');
    assert.equal(hero.manager.heroTorrentPreviewTimer, undefined, 'and no quiet search starts then');

    hero = heroHarness();
    hero.manager.mediaPlayerReady = false;
    hero.manager.syncHeroDownloadButton();
    assert.equal(hero.button.hidden, true, 'hidden without MediaPlayer');

    console.log('downloadsLibrary tests passed');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
