// A series in the torrent panel: the releases of the chosen episode, and the next one from the same release.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
globalThis.Utils = require('../src/shared/utils/Utils.js');
const [lifecycle, locale, service] = ['PlayerSourceLifecycle.js', 'player/PlayerLocale.js', 'MediaPlayerService.js']
    .map(file => fs.readFileSync(path.join(root, 'src/shared/services', file), 'utf8'));
const { MovieDetailsTorrentPanelMethods: Panel, MOVIE_DETAILS_TORRENT_SOURCE: TORRENT } = require('../src/pages/movie-details/TorrentSourcePanel.js');
const { PlaybackController } = require('../src/shared/services/player/PlaybackController');
const { TorrentAdapter } = require('../src/shared/services/player/adapters/TorrentAdapter');
const { pageScript } = require('./helpers/i18n.cjs');

const html = fs.readFileSync(path.join(root, 'src/pages/movie-details/movie-details.html'), 'utf8');
const markup = new JSDOM(html).window.document.querySelector('#torrentSourcePanel').outerHTML;
const GB = 1024 ** 3;
const settled = async (times = 30) => { for (let index = 0; index < times; index += 1) await new Promise(resolve => setImmediate(resolve)); };
const release = (sourceId, title, extra = {}) => ({ sourceId, title, quality: '1080p', provider: 'tracker', seeders: 40, sizeBytes: 8 * GB, ...extra });
const named = (season, ...episodes) => episodes.map(episode => ({ fileId: `s${season}e${episode}`, name: `Show.S0${season}E0${episode}.mkv`,
    seasonNumber: season, episodeNumber: episode }));
const plain = (...names) => names.map(name => ({ fileId: name, name, seasonNumber: null, episodeNumber: null }));

const PACK = release('pack', 'Show S01 1080p BluRay x265-GRP');
const OTHER = release('other', 'Show S01 2160p WEB-DL-FOX', { quality: '4K', sizeBytes: 40 * GB });
const SECOND = release('second', 'Show S02 1080p BluRay x265-GRP');

/** The page around the panel: the real markup, selection and adapter, a stand-in of MediaPlayer. */
async function page({ found = [PACK, OTHER], files = { pack: named(1, 1, 2, 3, 4), other: named(1, 1, 2, 3, 4) }, copies = [], episode = 3, season = 1, initialTimestamp = 0, language = null } = {}) {
    const { window } = new JSDOM(`<div id="stage"></div>${markup}`, { runScripts: 'outside-only' });
    window.eval(locale);
    window.eval(lifecycle);
    window.eval(service);
    window.eval(pageScript);
    window.i18n.currentLocale = language || 'ru';
    if (language) {
        window.i18n.translatePage();
        await window.PlayerLocale.init();
        window.PlayerLocale.setLocale(language);
    }
    globalThis.i18n = window.i18n; // Utils.js writes numbers in the language of the page.
    globalThis.window = window;
    globalThis.document = window.document;
    globalThis.Node = window.Node;
    globalThis.Event = window.Event;
    // jsdom has no moveBefore; it differs from insertBefore only in what a browser keeps.
    window.Element.prototype.moveBefore = window.Node.prototype.insertBefore;
    window.TorrentAdapter = TorrentAdapter;
    const { repaintRows } = await import('../src/shared/utils/repaint.js');
    const calls = [];
    const of = kind => calls.filter(call => call[0] === kind).map(call => call[1]);
    let search = null;
    const manager = Object.create(Panel.prototype);
    const $ = id => window.document.getElementById(id);
    Object.assign(manager, {
        repaintRows, isLive: true,
        // The panel shows any failure as a status line; one without a code is a mistake in the code.
        formatTorrentError: error => { if (!error.code) throw error; return Panel.prototype.formatTorrentError.call(manager, error); },
        selectedMovie: { kinopoiskId: 1, tmdbId: 2, name: 'Сериал', nameEn: 'Show', type: 'tv-series', year: 2020,
            seasons: [{ number: 1, episodeCount: 8, airDate: '2020-01-01' }, { number: 2, episodeCount: 4, airDate: '2024-01-01' }] },
        elements: Object.fromEntries(['torrentSourcePanel', 'torrentSourceStatus', 'torrentSourceControls', 'torrentSourceSort',
            'torrentSourceLanguageFilter', 'torrentSourceSearchBtn', 'torrentSourceList', 'torrentSourceSkeleton', 'torrentSourcesPane',
            'torrentTabSources', 'torrentTabDownloads', 'torrentCurrentDownload', 'torrentDownloadLibrary', 'torrentDownloadList',
            'torrentPrepCard', 'torrentPrepSteps', 'torrentPrepNote', 'torrentFilePicker'].map(id => [id, $(id)])
            .concat([['videoContainer', $('stage')]])),
        torrentSources: [], torrentDownloads: [], torrentRequestId: 0, torrentSearchState: { status: 'idle', found: 0 },
        torrentDownloadRequestToken: 0, torrentDownloadMonitorToken: 0, torrentProgressMonitorToken: 0, sourceSwitchRequestId: 0,
        latestTorrentPlaybackProgress: { state: 'starting' },
        isTorrentMovie: () => false, isTorrentAvailable: () => true, getMediaPlayerTmdbId: () => 2,
        getCanonicalSeasonLayout: () => [{ seasonNumber: 1, episodeCount: 8, airYear: 2020 }, { seasonNumber: 2, episodeCount: 4, airYear: 2024 }],
        resolveAdjacentEpisode: (_movie, { seasonNumber, episodeNumber }) => (seasonNumber === 1 && episodeNumber === 8
            ? { seasonNumber: 2, episodeNumber: 1 } : { seasonNumber, episodeNumber: episodeNumber + 1 }),
        refreshMediaPlayerReadiness: async () => true,
        updateActiveSourceButton: value => { manager.activeSourceValue = value; },
        beginSourceSwitchRequest: () => { manager.sourceSwitchRequestId += 1; },
        unmountActivePlayer: () => { calls.push(['unmount']); manager.activePlayerId = null; manager.detachTorrentPlaybackVideo(); },
        getPlayerSurface: () => ({ clear: () => $('stage').replaceChildren() }),
        refreshTorrentTracks: async () => {}, applyTorrentTrackSnapshot() {}, syncTorrentDownloadPill() {},
        startTorrentDownloadMonitoring() {}, startTorrentProgressMonitoring() {},
        async renderCustomPlayer() {
            const video = window.document.createElement('video');
            Object.assign(video, { play: async () => {}, pause() {}, load() {} });
            $('stage').replaceChildren(video);
            manager.attachTorrentPlaybackVideo(video);
        },
        playbackController: new PlaybackController(),
        mediaPlayerService: {
            capabilities: { playback: { fileSelection: true } },
            getCapabilities: async () => ({ torrents: { television: { supported: true, status: 'ready' }, movies: { status: 'ready' } } }),
            listDownloads: async () => copies,
            searchMovieSourcesIncrementally(args, { onStart, onBatch } = {}) {
                calls.push(['search', args]);
                onStart?.({ jobId: `job-${of('search').length}` });
                const { promise, resolve, reject } = Promise.withResolvers();
                search = {
                    show: sources => onBatch?.([], { status: 'running', sources }),
                    end: sources => resolve({ sources }),
                    fail: () => reject(Object.assign(new Error('cancelled'), { code: 'source_search_cancelled' }))
                };
                if (manager.isLive) setImmediate(() => search.end(found));
                return promise;
            },
            cancelMovieSourceSearch: async () => { calls.push(['cancel']); search.fail(); },
            async preparePlayback({ sourceId, seasonNumber, episodeNumber }) {
                calls.push(['prepare', `${sourceId} s${seasonNumber}e${episodeNumber}`]);
                if (!files[sourceId]) throw Object.assign(new Error('gone'), { code: 'source_not_found' });
                return { sourceId, files: files[sourceId], recommendedFileId: null };
            },
            async createPlaybackSession({ sourceId, fileId }) {
                calls.push(['play', `${sourceId}/${fileId}`]);
                return { sessionId: `${sourceId}/${fileId}`, preferHls: true, hlsUrl: 'http://127.0.0.1/x.m3u8',
                    selectedFile: files[sourceId].find(file => file.fileId === fileId) };
            },
            async playDownload(id) {
                calls.push(['copy', id]);
                const { seasonNumber, episodeNumber } = copies.find(copy => copy.id === id);
                return { sessionId: `copy-${id}`, downloadId: id, preferHls: true, hlsUrl: 'http://127.0.0.1/y.m3u8',
                    selectedFile: { fileId: 'f', name: 'copy.mkv', seasonNumber, episodeNumber } };
            },
            revokePlaybackSession: async id => { calls.push(['stop', id]); }
        }
    });
    const choose = (seasonNumber, episodeNumber, place = 0) => manager.playbackController.setSelection({
        kinopoiskId: 1, title: 'Show', mediaType: 'tv-series', seasonNumber, episodeNumber, initialTimestamp: place });
    choose(season, episode, initialTimestamp);
    const selected = () => { const { seasonNumber, episodeNumber } = manager.playbackController.getSelection(); return `s${seasonNumber}e${episodeNumber}`; };
    return {
        window, manager, calls, of, choose, selected, $,
        text: id => $(id).textContent.replace(/\s+/g, ' ').trim(),
        isPreparing: () => !$('torrentPrepCard').hidden,
        search: () => search,
        /** The film really plays: the panel steps aside. */
        plays: () => $('stage').querySelector('video').dispatchEvent(new window.Event('playing')),
        /** MediaPlayer reports on the session, once unless the caller goes on. */
        async tick(progress, { isLast = true } = {}) {
            manager.mediaPlayerService.getPlaybackProgress = typeof progress === 'function' ? progress : async () => progress;
            Panel.prototype.startTorrentProgressMonitoring.call(manager,
                Object.assign(manager.torrentPlaybackSession, { progressUrl: 'http://127.0.0.1/p' }));
            await settled();
            if (isLast) manager.stopTorrentProgressMonitoring();
        },
        /** Another episode is chosen in the player, as playSelection() does for a torrent. */
        async goTo(seasonNumber, episodeNumber) {
            choose(seasonNumber, episodeNumber);
            const opening = manager.openTorrentEpisode();
            await settled();
            return opening;
        }
    };
}

/** A page whose third episode plays from the pack. */
async function playing(options) {
    const opened = await page(options);
    await opened.manager.openTorrentPicker();
    await opened.manager.startTorrentPlayback(options?.start || 'pack', options?.file || null);
    opened.plays();
    opened.calls.length = 0;
    return opened;
}

test('the whole panel speaks English on an English page', async () => {
    const copy = { id: 'kept', mediaType: 'tv', tmdbId: 2, seasonNumber: 1, episodeNumber: 3, title: 'Show S01E03', quality: '1080p', status: 'downloading',
        sizeBytes: 2 * GB, totalBytes: 2 * GB, downloadedBytes: GB, progress: 0.5, downloadSpeedBytesPerSecond: 4e6, peers: 12, timeRemainingSeconds: 900 };
    const { manager, $, text, window } = await page({ language: 'en', copies: [copy], found: [PACK, OTHER, release('x', 'Show S01 720p', { quality: null }), SECOND] });
    const isEnglish = where => {
        const panel = $('torrentSourcePanel');
        const said = [panel.textContent, ...[...panel.querySelectorAll('*')].flatMap(node => ['title', 'aria-label'].map(name => node.getAttribute(name) || ''))].join('\n');
        assert.deepEqual(said.match(/.*[А-Яа-яЁё].*/g), null, where);
    };
    isEnglish('before a search');
    await manager.openTorrentPicker();
    await settled();
    assert.match(text('torrentSourceList'), /episode ≈1\.0 GB/);
    isEnglish('three releases');
    manager.setTorrentPanelView('all');
    manager.toggleOtherTorrents();
    isEnglish('every release');
    manager.setTorrentPanelTab('downloads');
    await settled();
    isEnglish('the copies of this computer');
    manager.setTorrentPanelTab('sources');
    await manager.startTorrentPlayback('pack');
    isEnglish('a release gets ready');
    await manager.startTorrentPlayback('gone');
    isEnglish('a release that is gone');
    window.close();
});

test('only releases that can hold the episode are offered, by the size of one episode', async () => {
    const wrong = [release('s2', 'Show S02 1080p BluRay x265-GRP'), release('e5', 'Show S01E05 1080p WEB-DL-GRP', { sizeBytes: 2 * GB })];
    const { manager, $, text, window } = await page({ found: [PACK, OTHER, ...wrong] });
    await manager.openTorrentPicker();
    assert.match(text('torrentSourceList'), /серия ≈1,0 ГБ/, 'a season of eight weighs as much as one file of it');
    assert.match(text('torrentSourceList'), /Все раздачи \(2\) ›/);
    assert.equal($('torrentTabSources').querySelector('[data-torrent-tab-count]').textContent, '2');
    manager.setTorrentPanelView('all');
    const rows = () => [...$('torrentSourceList').querySelectorAll('[data-source-id]')].map(row => row.dataset.sourceId).sort();
    assert.deepEqual(rows(), ['other', 'pack']);
    const more = $('torrentSourceList').querySelector('[data-torrent-others]');
    assert.equal(more.textContent, 'Раздачи других серий (2) ›');
    manager.toggleOtherTorrents();
    assert.deepEqual(rows(), ['e5', 'other', 'pack', 's2']);
    assert.equal(window.document.activeElement.textContent, 'Скрыть раздачи других серий', 'the pressed button keeps the focus');

    const nothing = await page({ found: wrong });
    await nothing.manager.openTorrentPicker();
    assert.equal(nothing.text('torrentSourceStatus'), 'Раздач с этой серией нет.');
    assert.match(nothing.text('torrentSourceList'), /Нашлись раздачи других серий: 2.*Показать их/);
});

test('a later season is searched for without the year of the first', async () => {
    const first = await page();
    await first.manager.openTorrentPicker();
    assert.equal(first.of('search')[0].year, 2020);
    const later = await page({ season: 2, episode: 1, found: [SECOND, release('old', 'Show S02 1080p WEB', { year: 2011 })] });
    await later.manager.openTorrentPicker();
    assert.equal('year' in later.of('search')[0], false);
    assert.deepEqual(later.manager.splitTorrentSources().fitting.map(source => source.sourceId), ['second'], 'another show of the same name is of another time');
});

test('an open panel follows the chosen episode; its list serves the whole season', async () => {
    const copy = { id: 'c4', mediaType: 'tv', tmdbId: 2, seasonNumber: 1, episodeNumber: 4, status: 'complete', title: 'x', provider: 'y' };
    const { manager, of, choose, $, text } = await page({ copies: [copy] });
    const intro = () => $('torrentSourcePanel').querySelector('.torrent-hello__text').textContent;
    await manager.openTorrentPicker();
    assert.match(intro(), /^Сезон 1, серия 3 скачивается на компьютер/, 'the panel covers the title, so it names the episode itself');
    assert.equal(text('torrentAllTitle'), 'Все раздачи · Сезон 1, серия 3');
    assert.equal($('torrentTabDownloads').querySelector('[data-torrent-tab-count]').textContent, '');
    choose(1, 4);
    await manager.openTorrentPicker();
    assert.equal(of('search').length, 1, 'the season has been searched already');
    assert.equal($('torrentTabDownloads').querySelector('[data-torrent-tab-count]').textContent, '1', 'the copies are of the new episode');
    assert.match(intro(), /^Сезон 1, серия 4 /);
    choose(2, 1);
    assert.equal(await manager.toggleTorrentPanel(), true, 'a panel open for another episode is not closed but opened anew');
    assert.equal(of('search').length, 2);
    assert.equal(await manager.toggleTorrentPanel(), false);
    assert.equal($('torrentSourcePanel').hidden, true);
});

test('the next episode goes on from the same release without a search', async () => {
    const { manager, calls, of, goTo, selected, isPreparing, text, $, plays } = await playing();
    assert.equal(isPreparing(), false);
    await goTo(1, 4);
    assert.deepEqual(calls.filter(call => call[0] !== 'cancel').map(call => call.join(' ')),
        ['stop pack/s1e3', 'unmount', 'prepare pack s1e4', 'play pack/s1e4', 'unmount'], 'the former episode stops first');
    assert.equal(selected(), 's1e4');
    assert.equal(manager.torrentPlaybackSession.sessionId, 'pack/s1e4');
    assert.equal(isPreparing(), true);
    assert.match(text('torrentPrepNote'), /серия ≈1,0 ГБ — загрузка пойдёт дальше сама/);
    plays();
    assert.equal(isPreparing(), false);
    assert.ok($('torrentSourcePanel').classList.contains('is-collapsed'));
    await goTo(1, 2);
    assert.equal(of('play').at(-1), 'pack/s1e2', 'the former one as well');
});

test('an old list is searched for anew and the release starts before the search ends', async () => {
    const opened = await playing();
    const { manager, of, isPreparing, text } = opened;
    manager.torrentSearchFinishedAt = Date.now() - 20 * 60_000;
    manager.isLive = false;
    opened.choose(1, 4);
    const opening = manager.openTorrentEpisode();
    await settled();
    assert.equal(isPreparing(), true);
    assert.match(text('torrentPrepSteps'), /Ищем эту серию в раздачах…/);
    opened.search().show([OTHER]);
    await settled();
    assert.deepEqual(of('prepare'), [], 'another release is not taken for the viewer');
    opened.search().show([OTHER, { ...PACK, sourceId: 'pack' }]);
    await settled();
    assert.deepEqual(of('play'), ['pack/s1e4']);
    assert.equal(of('cancel').length, 1, 'the search is stopped');
    await opening;
    assert.equal(manager.torrentSearchState.status, 'completed');
    assert.deepEqual(manager.torrentSources.map(source => source.sourceId), ['other', 'pack'], 'what it had found stays');
    assert.equal(manager.elements.torrentSourceSearchBtn.disabled, false);
});

test('the episode that is playing can be chosen again', async () => {
    const opened = await playing();
    await opened.goTo(1, 3);
    assert.deepEqual(opened.of('play'), ['pack/s1e3']);
    opened.plays();
    assert.equal(opened.isPreparing(), false);
});

test('a silent MediaPlayer is said in the player, and «Повторить» goes on with the release', async () => {
    const opened = await playing();
    const { manager, $ } = opened;
    let isUp = false;
    manager.refreshMediaPlayerReadiness = async () => { manager.mediaPlayerSetupState = { errorCode: isUp ? '' : 'connection_failed' }; return isUp; };
    await opened.goTo(1, 4);
    assert.deepEqual([$('torrentSourcePanel').hidden, opened.isPreparing()], [true, false]);
    assert.match(opened.text('stage'), /^MediaPlayer не отвечает\. .*Повторить$/);
    isUp = true;
    $('stage').querySelector('[data-action="retry"]').click();
    await settled();
    assert.deepEqual(opened.of('play'), ['pack/s1e4']);
});

test('a release that cannot be prepared gives the list back with the reason', async () => {
    const opened = await playing();
    await opened.goTo(1, 4);
    assert.equal(opened.isPreparing(), true);
    await opened.tick({ state: 'downloading', playback: { state: 'failed', message: 'ffmpeg exited with 1' } });
    assert.equal(opened.isPreparing(), false);
    assert.equal(opened.text('torrentSourceStatus'), 'Это видео не удалось подготовить. Выберите другую раздачу.');
    assert.equal(opened.$('stage').children.length, 0, 'no dead player waits under the list');
    assert.deepEqual(opened.of('stop'), ['pack/s1e3', 'pack/s1e4'], 'its session is given back');
    opened.manager.leaveTorrentPanel();
    assert.match(opened.$('stage').textContent, /Выберите раздачу или другой источник/);
});

test('a copy on this computer comes before any release', async () => {
    const copy = { id: 'c4', mediaType: 'tv', tmdbId: 2, seasonNumber: 1, episodeNumber: 4, status: 'complete', title: 'Show S01E04 720p', provider: 'x', sizeBytes: GB };
    const { of, goTo, isPreparing, text } = await playing({ copies: [copy] });
    await goTo(1, 4);
    assert.deepEqual(of('copy'), ['c4']);
    assert.deepEqual(of('prepare'), []);
    assert.equal(isPreparing(), true);
    assert.match(text('torrentPrepNote'), /уже на этом компьютере/);
});

test("single episodes go on with the same group's next one", async () => {
    const single = (number, tail = '1080p WEB h264-GRP') => release(`e${number}${tail.slice(-3)}`, `Show S01E0${number} ${tail}`, { sizeBytes: 2 * GB });
    const { of, goTo } = await playing({
        found: [single(3), single(4, '1080p WEB h264-FOX'), single(4)], files: { e3GRP: named(1, 3), e4GRP: plain('video.mkv'), e4FOX: named(1, 4) }, start: 'e3GRP'
    });
    await goTo(1, 4);
    assert.deepEqual(of('play'), ['e4GRP/video.mkv'], 'its only file is the episode the release is named after');
});

test('without the episode in the release the viewer chooses another one', async () => {
    const { manager, of, goTo, isPreparing, text } = await playing({ files: { pack: named(1, 1, 2, 3), other: named(1, 4) } });
    await goTo(1, 4);
    assert.deepEqual(of('play'), []);
    assert.equal(of('search').length, 1, 'a list from before is not the last word');
    assert.equal(isPreparing(), false);
    assert.equal(manager.torrentFollowed, null);
    assert.equal(text('torrentSourceStatus'), 'В прежней раздаче этой серии нет. Выберите другую.');
    assert.equal(manager.torrentPlaybackSession, null);
});

test('files that do not tell their episode are asked about, or known by the chosen name', async () => {
    const twice = await playing({ files: { pack: [...named(1, 3, 4), { ...named(1, 4)[0], fileId: 'longer' }] } });
    await twice.goTo(1, 4);
    assert.deepEqual(twice.of('play'), []);
    assert.equal(twice.$('torrentFilePicker').hidden, false);
    assert.equal(twice.isPreparing(), false);
    assert.equal(twice.of('search').length, 0, 'the question stays on the screen');

    const numbers = await playing({ files: { pack: plain('02. Два.mkv', '03. Три.mkv', '04. Четыре.mkv') }, file: '03. Три.mkv' });
    await numbers.goTo(1, 4);
    assert.deepEqual(numbers.of('play'), ['pack/04. Четыре.mkv']);
});

test('«Выбрать другую раздачу» and a closed panel end the going on', async () => {
    for (const leave of [opened => opened.manager.dismissTorrentPrep(), opened => opened.manager.closeTorrentPicker()]) {
        const opened = await playing();
        opened.manager.torrentSearchFinishedAt = 0;
        opened.manager.isLive = false;
        opened.choose(1, 4);
        void opened.manager.openTorrentEpisode();
        await settled();
        assert.equal(opened.$('torrentPrepNote').hidden, true, 'no release is found yet: there is no size to name');
        leave(opened);
        assert.equal(opened.isPreparing(), false);
        opened.search().show([PACK]);
        await settled();
        assert.deepEqual(opened.of('play'), []);
    }
    const kept = await playing();
    const { promise, resolve } = Promise.withResolvers();
    kept.manager.mediaPlayerService.preparePlayback = () => promise;
    kept.choose(1, 4);
    void kept.manager.openTorrentEpisode();
    await settled();
    assert.equal(kept.$('torrentPrepNote').hidden, false);
    kept.manager.dismissTorrentPrep();
    resolve({ sourceId: 'pack', files: named(1, 4) });
    await settled();
    assert.deepEqual([kept.of('search'), kept.of('play')], [[], []]);
    assert.notEqual(kept.text('torrentSourceList'), '', 'the releases on the screen stay there to choose from');
});

test('two quick choices play the last one', async () => {
    const opened = await playing();
    opened.choose(1, 4);
    const first = opened.manager.openTorrentEpisode();
    opened.choose(1, 5);
    opened.manager.mediaPlayerService.preparePlayback = async ({ episodeNumber }) => ({ sourceId: 'pack', files: named(1, 3, 4, 5), episodeNumber });
    await Promise.all([first, opened.manager.openTorrentEpisode()]);
    await settled();
    assert.equal(opened.selected(), 's1e5');
    assert.equal(opened.manager.torrentPlaybackSession.sessionId, 'pack/s1e5');
});

test('a release pressed while the search runs keeps the list and is no failed search', async () => {
    const opened = await page();
    opened.manager.isLive = false;
    void opened.manager.openTorrentPicker();
    await settled();
    opened.search().show([PACK, OTHER]);
    await opened.manager.startTorrentPlayback('pack');
    await settled();
    assert.deepEqual(opened.of('play'), ['pack/s1e3']);
    assert.equal(opened.manager.torrentSources.length, 2);
    assert.notEqual(opened.manager.torrentSearchState.status, 'error');
    assert.doesNotMatch(opened.text('torrentSourceStatus'), /cancelled|не удалось/i);
    opened.plays();
    opened.manager.isLive = true;
    await opened.manager.toggleTorrentPanel();
    await settled();
    assert.equal(opened.of('search').length, 2, 'the list cut short is completed when the viewer comes back to it');
});

test('a panel closed over an online film gives the film its source back', async () => {
    const { manager } = await page();
    manager.activePlayerId = 'vidlink';
    await manager.openTorrentPicker();
    assert.equal(manager.activeSourceValue, TORRENT);
    manager.closeTorrentPicker();
    assert.equal(manager.activeSourceValue, 'parser:vidlink', 'otherwise the next episode would open the releases');
});

/** What the buttons of the three releases say, by the release. */
const buttons = ({ $ }) => Object.fromEntries([...$('torrentSourceList').querySelectorAll('.torrent-pick__watch')]
    .map(button => [button.dataset.sourceId, button.textContent]));
const FAILED = { state: 'downloading', playback: { state: 'failed', message: 'ffmpeg exited with code 1' } };

test('another release gets ready behind the playing one; the one on the screen says so and leads back', async () => {
    const opened = await playing();
    const { manager, of, $ } = opened;
    const step = () => $('torrentPrepSteps').querySelector('.is-now').textContent;
    await manager.toggleTorrentPanel();
    assert.deepEqual(buttons(opened), { pack: 'Сейчас играет', other: 'Смотреть' });
    const { promise, resolve } = Promise.withResolvers();
    manager.mediaPlayerService.preparePlayback = () => promise;
    void manager.startTorrentPlayback('other');
    manager.renderTorrentPlaybackStatus({ state: 'downloading', playback: { state: 'transcoding' } });
    assert.equal(step(), 'Подключаемся к раздаче…', 'how the playing one is doing says nothing about it');
    assert.deepEqual(buttons(opened), { pack: 'Сейчас играет', other: 'Запускаем…' });

    let resumed = 0;
    manager.torrentPlaybackVideo.play = async () => { resumed += 1; };
    await manager.startTorrentPlayback('pack');
    resolve({ sourceId: 'other', files: named(1, 3) });
    await settled();
    assert.deepEqual(of('play'), [], 'nothing starts anew, the other release is given up');
    assert.deepEqual([$('torrentSourcePanel').hidden, resumed], [true, 1], 'the viewer is back at the film');
    assert.equal(manager.torrentActiveContext.title, PACK.title, 'the next episode goes on from what plays');
    await manager.toggleTorrentPanel();
    assert.deepEqual(buttons(opened), { pack: 'Сейчас играет', other: 'Смотреть' });
});

test('a release that cannot be prepared is offered again, and the next one shows its own steps', async () => {
    const opened = await playing();
    const { manager, text, $ } = opened;
    await manager.toggleTorrentPanel();
    await manager.startTorrentPlayback('other');
    assert.equal(opened.isPreparing(), true);
    await opened.tick(FAILED);
    assert.equal(opened.isPreparing(), false);
    assert.deepEqual(buttons(opened), { pack: 'Смотреть', other: 'Смотреть' });
    assert.equal(text('torrentSourceStatus'), 'Это видео не удалось подготовить. Выберите другую раздачу.');
    assert.equal(manager.getTorrentPlaybackSummary(FAILED), 'Просмотр: не удалось подготовить видео · загрузка продолжается');
    const starting = manager.startTorrentPlayback('pack');
    assert.equal(opened.isPreparing(), true, 'the failure of the former one is not its own');
    assert.equal($('torrentPrepSteps').querySelector('.is-now').textContent, 'Подключаемся к раздаче…');
    await starting;
    opened.plays();
    assert.equal(manager.torrentPlaybackSession.sessionId, 'pack/s1e3');
});

test('a copy on this computer that plays is not started anew', async () => {
    const copy = { id: 'c3', mediaType: 'tv', tmdbId: 2, seasonNumber: 1, episodeNumber: 3, status: 'complete', title: 'Копия', provider: 'tracker' };
    const { manager, of, $, plays } = await page({ copies: [copy] });
    await manager.openTorrentPicker();
    await manager.playSavedTorrent('c3');
    plays();
    await manager.toggleTorrentPanel();
    await manager.playSavedTorrent('c3');
    assert.deepEqual(of('copy'), ['c3']);
    assert.equal($('torrentSourcePanel').hidden, true);
});

test('a panel closed over an empty stage leaves a choice instead of a black screen', async () => {
    const opened = await page();
    const { manager, $ } = opened;
    const card = () => $('stage').querySelector('.player-source-lifecycle');
    const labels = () => [...card().querySelectorAll('button')].map(button => button.textContent);
    await manager.openTorrentPicker();
    manager.leaveTorrentPanel();
    assert.equal(card().querySelector('.player-source-lifecycle__message').textContent, 'Выберите раздачу или другой источник.');
    assert.deepEqual(labels(), ['Торрент'], 'no online sources to try here');
    card().querySelector('button').click();
    await settled();
    assert.equal($('torrentSourcePanel').hidden, false);
    $('stage').replaceChildren();
    manager.proPlayerEnabled = true;
    manager.leaveTorrentPanel();
    assert.deepEqual(labels(), ['Торрент', 'Попробовать другой источник']);

    await manager.toggleTorrentPanel();
    await manager.startTorrentPlayback('pack');
    opened.plays();
    await manager.toggleTorrentPanel();
    manager.leaveTorrentPanel();
    assert.equal(card(), null, 'the film is there to look at');
});

test('a start whose panel is closed goes on: the stage says what it waits for, and why it failed', async () => {
    const opened = await playing();
    const { manager, $ } = opened;
    const card = () => $('stage').querySelector('.player-source-lifecycle');
    const buttonsOf = () => [...card().querySelectorAll('button')].map(button => button.textContent);
    await opened.goTo(1, 4);
    assert.equal(card(), null, 'the open panel says it');
    manager.leaveTorrentPanel();
    assert.equal(card().textContent.trim(), 'Подключаемся к раздаче…');
    assert.deepEqual(buttonsOf(), []);
    await opened.tick({ state: 'downloading', playback: { state: 'probing' } });
    assert.equal(card().textContent.trim(), 'Проверяем кодеки…');
    const kept = card().firstElementChild;
    await opened.tick({ state: 'downloading', playback: { state: 'probing' } });
    assert.equal(card().firstElementChild, kept, 'the same words do not start its sign anew');

    await manager.toggleTorrentPanel();
    assert.deepEqual([opened.isPreparing(), card()], [true, null], 'opened again, the panel shows the steps');
    manager.leaveTorrentPanel();
    assert.ok(card());
    opened.plays();
    assert.deepEqual([card(), manager.torrentPrepSourceId], [null, null]);

    await opened.goTo(1, 2);
    manager.leaveTorrentPanel();
    await opened.tick(FAILED);
    assert.match(card().textContent, /Это видео не удалось подготовить\. Выберите другую раздачу\./);
    assert.deepEqual(buttonsOf(), ['Торрент']);
    assert.equal($('stage').querySelector('video'), null);
});

/** MediaPlayer after a restart: it does not know the session it is asked about, a new one is ready at once. */
const LOST = async url => {
    if (url) throw Object.assign(new Error('gone'), { code: 'playback_session_not_found', status: 404 });
    return { playback: { isReady: true, isComplete: true } };
};
/** A page with a copy of the third episode on this computer; every start of it is a session of its own. */
async function withCopy() {
    const copies = [{ id: 'c3', mediaType: 'tv', tmdbId: 2, seasonNumber: 1, episodeNumber: 3, status: 'complete', title: 'Копия', provider: 'tracker' }];
    const opened = await page({ copies });
    const service = opened.manager.mediaPlayerService;
    const play = service.playDownload;
    service.playDownload = async (...args) => ({ ...await play(...args), sessionId: `copy-${opened.of('copy').length}` });
    await opened.manager.openTorrentPicker();
    await opened.manager.playSavedTorrent('c3');
    return { ...opened, copies };
}
/** What is said over the film, and whether it still stands there. */
function collectNotices() {
    const notices = [];
    Utils.showToast = message => {
        const notice = { message, isShown: true, dismiss: () => { notice.isShown = false; } };
        notices.push(notice);
        return notice;
    };
    return notices;
}

test('a session MediaPlayer forgot goes on in a new one, from the same second', async () => {
    const notices = collectNotices();
    for (const paused of [false, true]) {
        const { manager, $, plays, tick, of, isPreparing } = await withCopy();
        plays();
        const video = $('stage').querySelector('video');
        Object.defineProperty(video, 'paused', { value: paused });
        video.currentTime = 321;
        await tick(LOST);
        assert.deepEqual(of('copy'), ['c3', 'c3']);
        assert.equal(manager.torrentPlaybackSession.sessionId, 'copy-2');
        assert.deepEqual([manager.torrentPlaybackResume.currentTime, manager.torrentPlaybackResume.paused], [321, paused]);
        assert.equal(isPreparing(), false, 'the former player covers the change');
    }
    assert.deepEqual(notices, []);
});

test('a start whose session is forgotten is to be pressed again; a copy that is gone ends the film', async () => {
    const starting = await withCopy();
    await starting.tick(LOST);
    assert.deepEqual([starting.isPreparing(), starting.$('stage').childElementCount], [false, 0]);
    assert.equal(starting.text('torrentSourceStatus'), 'MediaPlayer перезапустился. Нажмите «Смотреть» ещё раз.');

    const watched = await withCopy();
    watched.plays();
    watched.copies.length = 0;
    await watched.tick(LOST);
    assert.equal(watched.$('stage').querySelector('video'), null);
    assert.match(watched.$('stage').textContent, /Этой раздачи больше нет на компьютере\. Выберите другую\./);
    assert.deepEqual(watched.of('copy'), ['c3']);
});

test('a film that stands because MediaPlayer is silent says so, until the answer', async context => {
    const notices = collectNotices();
    const { manager, plays, tick, $ } = await withCopy();
    plays();
    let isSilent = true;
    let readyState = 4;
    Object.defineProperty($('stage').querySelector('video'), 'readyState', { get: () => readyState });
    context.mock.timers.enable({ apis: ['setTimeout'] });
    await tick(async () => {
        if (isSilent) throw Object.assign(new Error('off'), { code: 'connection_failed' });
        return { state: 'complete' };
    }, { isLast: false });
    const next = async () => { context.mock.timers.tick(5000); await settled(); };
    await next();
    assert.deepEqual(notices, [], 'the film goes on from its buffer');
    readyState = 2;
    await next();
    await next();
    assert.deepEqual(notices.map(({ message, isShown }) => [message, isShown]),
        [['MediaPlayer не отвечает. Просмотр продолжится, как только он ответит.', true]]);
    isSilent = false;
    await next();
    assert.equal(notices[0].isShown, false);
    isSilent = true;
    await next();
    await next();
    assert.equal(notices.length, 2);
    await manager.revokeTorrentPlaybackSession();
    assert.equal(notices[1].isShown, false, 'a closed player has nothing to wait for');
});

test('while a torrent plays its panel does not count as open', async () => {
    const { manager, plays, window } = await page();
    const toggle = window.document.body.appendChild(window.document.createElement('button'));
    toggle.id = 'torrentEntryBtn';
    await manager.openTorrentPicker();
    assert.deepEqual([manager.isTorrentPanelShown(), toggle.ariaExpanded ?? toggle.getAttribute('aria-expanded')], [true, 'true']);
    await manager.startTorrentPlayback('pack');
    plays();
    assert.deepEqual([manager.isTorrentPanelShown(), toggle.getAttribute('aria-expanded')], [false, 'false'], 'Escape belongs to the player');
    await manager.toggleTorrentPanel();
    assert.deepEqual([manager.isTorrentPanelShown(), toggle.getAttribute('aria-expanded')], [true, 'true']);
});

test('the place a film was left at is waited for as long as it takes, or the film starts from the beginning', async context => {
    const start = async () => {
        const opened = await page({ initialTimestamp: 500 });
        const { manager, $ } = opened;
        await manager.openTorrentPicker();
        await manager.startTorrentPlayback('pack');
        const video = $('stage').querySelector('video');
        const state = { ready: 40, plays: 0 };
        const range = end => ({ length: 1, start: () => 0, end: () => end });
        Object.defineProperties(video, { readyState: { value: 4 }, duration: { value: 720 }, buffered: { get: () => range(20) }, seekable: { get: () => range(state.ready) } });
        video.play = async () => { state.plays += 1; };
        const report = async ready => {
            state.ready = ready;
            await opened.tick({ state: 'downloading', playback: { state: 'remuxing', isReady: true, isComplete: false, availableDurationSeconds: ready, startupBufferSeconds: 2 } });
        };
        await report(40);
        return { opened, manager, video, state, report, fromStart: $('torrentPrepCard').querySelector('[data-torrent-prep-start]') };
    };
    const late = await start();
    context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    late.manager.waitForTorrentPlaybackStart(late.video, () => true);
    context.mock.timers.tick(400);
    for (let seconds = 0; seconds < 90; seconds += 1) context.mock.timers.tick(1000);
    assert.equal(late.state.plays, 0, 'neither from the beginning nor given up after a while');
    context.mock.timers.reset();
    await late.report(308);
    assert.equal(late.opened.isPreparing(), true);
    assert.equal(late.opened.$('torrentPrepSteps').querySelector('.is-now').textContent, 'Готовим место, где вы остановились…');
    assert.equal(late.opened.text('torrentPrepNote'), 'Готово 05:08 из 08:20');
    assert.equal(late.fromStart.hidden, false);
    late.manager.leaveTorrentPanel();
    assert.match(late.opened.$('stage').textContent, /Готовим место, где вы остановились\. Готово 05:08 из 08:20/);
    await late.report(502);
    late.manager.waitForTorrentPlaybackStart(late.video, () => true);
    assert.deepEqual([late.state.plays, late.video.currentTime], [1, 500]);

    const early = await start();
    assert.equal(early.fromStart.hidden, false);
    early.manager.startTorrentFromBeginning();
    assert.equal(early.fromStart.hidden, true);
    early.manager.waitForTorrentPlaybackStart(early.video, () => true);
    assert.deepEqual([early.state.plays, early.video.currentTime], [1, 0]);

    const pressed = await start();
    pressed.opened.plays(); // the viewer's ▶
    assert.deepEqual([pressed.opened.isPreparing(), pressed.manager.torrentPlaybackResume], [false, null]);
    await pressed.report(502);
    pressed.manager.waitForTorrentPlaybackStart(pressed.video, () => true);
    assert.equal(pressed.video.currentTime, 0, 'a film that plays does not leap to the place once it is ready');
});

test('a start Chrome wants a press for leaves the player with its ▶, not the endless steps', async () => {
    const opened = await page();
    await opened.manager.openTorrentPicker();
    await opened.manager.startTorrentPlayback('pack');
    const video = opened.$('stage').querySelector('video');
    Object.defineProperties(video, { readyState: { value: 4 }, buffered: { value: { length: 1, start: () => 0, end: () => 20 } } });
    video.play = async () => { throw new Error('NotAllowedError'); };
    opened.manager.waitForTorrentPlaybackStart(video, () => true);
    await settled();
    assert.deepEqual([opened.isPreparing(), opened.manager.isTorrentPanelShown()], [false, false]);
});

test('near the end the releases of the next episode are found quietly', async () => {
    const opened = await playing({ episode: 8, found: [release('last', 'Show S01 1080p BluRay x265-GRP')], files: { last: named(1, 8), second: named(2, 1) }, start: 'last' });
    const { manager, of } = opened;
    const shown = manager.torrentSources;
    const adapter = manager.playbackController.getAdapter(TORRENT);
    const quiet = adapter.prewarmNextEpisode();
    opened.search().end([SECOND]);
    await quiet;
    assert.equal(of('search').length, 1);
    assert.equal(of('search')[0].seasonNumber, 2, 'the next one opens another season');
    assert.equal('year' in of('search')[0], false);
    assert.equal(manager.torrentSources, shown, 'the open list is left alone');
    await opened.goTo(2, 1);
    assert.equal(of('search').length, 1, 'no second search');
    assert.deepEqual(of('play'), ['second/s2e1']);
});

const cardsOf = $ => [...$('torrentSourceList').querySelectorAll('.torrent-pick')]
    .map(card => card.dataset.key + (card.classList.contains('is-awaited') ? ' …' : ''));

test('the places of the three releases stand from the first moment, and the releases come into them', async () => {
    const { manager, $, text, search } = await page();
    manager.isLive = false;
    const { promise, resolve } = Promise.withResolvers();
    const { getCapabilities } = manager.mediaPlayerService;
    manager.mediaPlayerService.getCapabilities = () => promise.then(getCapabilities);
    const opening = manager.openTorrentPicker();
    await settled();
    assert.equal($('torrentSourcePanel').dataset.view, 'picks', 'before MediaPlayer has answered');
    assert.deepEqual(cardsOf($), ['fast …', 'best …', 'small …']);
    assert.match(text('torrentSourceList'), /Ищем раздачи…$/);
    const best = $('torrentSourceList').querySelector('[data-key="best"]');
    resolve();
    await settled();
    search().show([PACK]);
    assert.deepEqual(cardsOf($), ['fast …', 'best …', 'small …'], 'one release is no choice yet');
    assert.match(text('torrentSourceList'), /Все раздачи \(1\) ›Ищем ещё…$/, 'but it is within reach');
    search().show([PACK, OTHER]);
    assert.deepEqual(cardsOf($), ['fast', 'best', 'small …']);
    assert.equal($('torrentSourceList').querySelector('[data-key="best"]'), best, 'the place itself became the card');
    assert.equal(best.hasAttribute('aria-hidden'), false);
    assert.equal(best.querySelector('.torrent-pick__watch').disabled, false);
    search().end([PACK, OTHER]);
    await opening;
    assert.deepEqual(cardsOf($), ['fast', 'best']);
    assert.match(text('torrentSourceList'), /Все раздачи \(2\) ›$/);
});

test('a panel that cannot look for releases says why and offers to try again', async () => {
    const { manager, $, text } = await page();
    const { getCapabilities } = manager.mediaPlayerService;
    manager.mediaPlayerService.getCapabilities = async () => { throw Object.assign(new Error('silent'), { code: 'connection_failed' }); };
    assert.equal(await manager.openTorrentPicker(), false);
    assert.deepEqual(cardsOf($), [], 'nothing pretends to be on its way');
    assert.equal($('torrentSourceStatus').dataset.state, 'error');
    assert.match(text('torrentSourceList'), /Поиск не удался.*Повторить/);
    manager.mediaPlayerService.getCapabilities = getCapabilities;
    await manager.searchTorrentSources();
    assert.deepEqual(cardsOf($), ['fast', 'best']);
});

const COPY = { id: 'c3', mediaType: 'tv', tmdbId: 2, seasonNumber: 1, episodeNumber: 3, status: 'complete',
    title: PACK.title, provider: 'tracker', quality: '1080p', sizeBytes: 2.1 * GB, totalBytes: 2.1 * GB };

test('a copy on this computer stands over the releases, ready to be watched', async () => {
    const copies = [COPY];
    const { manager, $, text, window } = await page({ copies });
    const intro = () => window.document.querySelector('.torrent-hello__text').textContent;
    const panes = () => ['torrentSourcesPane', 'torrentDownloadLibrary'].filter(id => !$(id).hidden).join();
    await manager.openTorrentPicker();
    assert.equal($('torrentSourcePanel').dataset.view, 'picks');
    assert.equal(panes(), 'torrentSourcesPane', 'the releases stay in sight');
    assert.deepEqual(cardsOf($), ['fast', 'best']);
    assert.equal($('torrentCurrentDownload').querySelector('[data-download-action="play"]').textContent, 'Смотреть');
    assert.equal(intro(), 'Сезон 1, серия 3 уже на этом компьютере. Можно смотреть сразу или выбрать другую раздачу.');
    assert.doesNotMatch(text('torrentSourceList'), /Уже скачано/, 'the only copy is on the screen already');
    assert.match(text('torrentDownloadList'), /Других загрузок нет/);

    copies.push({ ...COPY, id: 'c3-4k', quality: '4K' });
    await manager.refreshTorrentDownloads();
    manager.renderTorrentSources(manager.torrentSources);
    assert.match(text('torrentSourceList'), /Уже скачано \(2\) ›$/);
    manager.setTorrentPanelView('all', { tab: 'downloads' });
    assert.equal(panes(), 'torrentDownloadLibrary');
    assert.equal(text('torrentAllTitle'), 'Уже скачано · Сезон 1, серия 3');
    manager.setTorrentPanelView('picks');
    assert.equal(panes(), 'torrentSourcesPane', '«Назад» leads to the releases');

    // One release is not a choice of three: its list is the only way to the other copies.
    manager.torrentSources = [PACK];
    manager.renderTorrentSources([PACK]);
    assert.equal($('torrentSourcePanel').dataset.view, 'all');
    assert.match(text('torrentSourceList'), /Уже скачано \(2\) ›$/);

    manager.mediaPlayerService.playDownload = () => new Promise(() => {});
    void manager.playSavedTorrent('c3');
    await settled();
    assert.equal(text('torrentPrepNote'), '1080p · 2,1 ГБ — уже на этом компьютере', 'the file itself, not a share of its season');

    const empty = await page();
    await empty.manager.openTorrentPicker();
    assert.match(empty.window.document.querySelector('.torrent-hello__text').textContent, /^Сезон 1, серия 3 скачивается на компьютер/);
    assert.equal(empty.$('torrentCurrentDownload').hidden, true);
});

test('a copy opened from Downloads looks for releases once they are asked for', async () => {
    const { manager, $, of, plays, text } = await page({ copies: [COPY] });
    await manager.openTorrentPicker({ playDownloadId: 'c3' });
    plays();
    assert.deepEqual([of('copy'), of('search').length], [['c3'], 0]);
    await manager.toggleTorrentPanel();
    await settled();
    assert.equal(of('search').length, 1);
    assert.equal($('torrentSourcePanel').dataset.view, 'picks');
    assert.equal($('torrentSourcesPane').hidden, false);
    assert.deepEqual(cardsOf($), ['fast', 'best']);
    assert.match(text('torrentCurrentDownload'), /Сейчас играет/);

    const waiting = await page({ copies: [COPY] });
    waiting.manager.mediaPlayerService.playDownload = () => new Promise(() => {});
    void waiting.manager.openTorrentPicker({ playDownloadId: 'c3' });
    await settled();
    assert.equal(waiting.isPreparing(), true);
    waiting.manager.dismissTorrentPrep();
    await settled();
    assert.equal(waiting.isPreparing(), false);
    assert.deepEqual([waiting.of('search').length, cardsOf(waiting.$)], [1, ['fast', 'best']], '«Выбрать другую раздачу» finds the others');
});
