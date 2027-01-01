/**
 * The automatic run over sources (WatchEntryPage.handleWatchSourceFailure) on a fake
 * clock, with the real PlayerSourceLifecycle and WatchSourcePolicy:
 * - only sources that report their start are switched to; Veoveo, Rutube and YouTube are
 *   offered by name on the run's summary, «Ни один источник не запустился»;
 * - a failure reported while the run is switching is handled once the switch settles;
 * - «Попробовать другой источник» skips what already failed for this title;
 * - a source that lacks the chosen episode is passed by under that reason, not as a dead one;
 * - a frame that missed its load timeout shows where the run goes next, not an error,
 *   and is counted as a failed start when the run moves on;
 * - the empty and final screens tell a missing title from a missing network, and their
 *   button searches every source again;
 * - «Смотреть» waits for a better-ranked source only briefly once one is found.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');
const { getMovieDetailsMethod } = require('./helpers/movieDetailsSource.cjs');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const CONFIDENCE = { exfs: 'PARTIAL', kinogo: 'PARTIAL', alloha: 'PARTIAL', collaps: 'PARTIAL', animego: 'RELIABLE', rutube: 'OPAQUE', veoveo: 'OPAQUE' };

function harness({ values = ['parser:exfs', 'parser:animego', 'parser:rutube', 'parser:veoveo'], film = true, online = true } = {}) {
    const dom = new JSDOM('<div id="sources"></div><div id="video"></div>');
    const doc = dom.window.document;
    let now = 0;
    let nextId = 1;
    const timers = new Map();
    const toasts = [];
    const records = [];
    const scope = {
        console: { ...console, warn() {}, info() {} },
        document: doc,
        navigator: { onLine: online },
        Date: { now: () => now },
        performance: { now: () => now },
        setTimeout(callback, delay = 0) { const id = nextId++; timers.set(id, { at: now + delay, callback }); return id; },
        clearTimeout(id) { timers.delete(id); },
        addEventListener() {}, removeEventListener() {},
        Utils: { showToast(message, type) {
            const toast = { message, type, dismissed: false };
            toasts.push(toast);
            return { dismiss() { toast.dismissed = true; } };
        } },
        PlayerMetrics: { record: async (type, options) => { records.push({ type, ...options }); return true; }, attach: () => () => {} },
        PlayerDiagnostics: { safeSourceId: value => String(value || '').replace(/^parser:/, '') || 'unknown' }
    };
    scope.window = scope;
    vm.createContext(scope);
    for (const file of ['src/shared/services/PlayerSourceLifecycle.js', 'src/shared/services/player/WatchSourcePolicy.js', 'src/pages/movie-details/WatchEntryPage.js']) {
        vm.runInContext(read(file), scope, { filename: file });
    }
    const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
    const advance = async ms => {
        const target = now + ms;
        for (;;) {
            await flush();
            const due = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            timers.delete(due[0]);
            now = due[1].at;
            due[1].callback();
        }
        now = target;
        await flush();
    };
    const buttons = doc.getElementById('sources');
    for (const value of values) {
        const button = doc.createElement('button');
        button.className = 'source-btn';
        button.dataset.value = value;
        button.textContent = value.replace(/^parser:/, '');
        buttons.append(button);
    }
    const container = doc.getElementById('video');
    const changes = [];
    const manager = Object.assign({
        proPlayerEnabled: true, selectedMovie: { kinopoiskId: 42 }, sourceSwitchRequestId: 1, activeSourceValue: values[0],
        elements: { sourceButtonsContainer: buttons, videoContainer: container },
        isTorrentMovie: () => film,
        playbackController: {
            getAdapter: id => (CONFIDENCE[id] ? { getProgressConfidence: () => CONFIDENCE[id] } : null),
            getActiveProvider: () => null, getSelection: () => null, getRuntimeState: () => null
        },
        isSourceSwitchRequestCurrent(id) { return id === this.sourceSwitchRequestId; },
        // What movie-details.js does around a switch: a new request, the button, the run.
        mounts: {},
        async changeVideoSource(value, options = {}) {
            changes.push({ value, ...options });
            this.sourceSwitchRequestId += 1;
            this.activeSourceValue = value;
            if (options.userInitiated) this.watchSourceRun = scope.WatchSourcePolicy.createRun(42, true);
            this.watchSourceRun.requestId = this.sourceSwitchRequestId;
            this.watchSourceRun.attempted.add(value);
            const mount = this.mounts[value];
            return mount ? mount.call(this, this.sourceSwitchRequestId) : true;
        }
    }, scope.MovieDetailsWatchEntryMethods);
    manager.watchSourceRun = scope.WatchSourcePolicy.createRun(42);
    manager.watchSourceRun.attempted.add(values[0]);
    manager.watchSourceRun.requestId = 1;
    const overlay = () => {
        const node = container.querySelector('.player-source-lifecycle');
        return node ? {
            message: node.querySelector('.player-source-lifecycle__message')?.textContent,
            buttons: [...node.querySelectorAll('button')].map(button => button.textContent),
            busy: Boolean(node.querySelector('.player-source-lifecycle__indicator')),
            click: label => [...node.querySelectorAll('button')].find(button => button.textContent === label)?.click()
        } : null;
    };
    return { scope, manager, container, changes, toasts, records, advance, overlay, flush };
}

test('silent sources are not switched to: the run ends in an honest summary that offers them', async () => {
    const h = harness();
    assert.equal(await h.manager.handleWatchSourceFailure('parser:exfs', 1, 'no-playback'), true);
    assert.deepEqual(h.changes.map(change => change.value), ['parser:animego'], 'the reporting source comes first');
    assert.equal(await h.manager.handleWatchSourceFailure('parser:animego', 2, 'media-error'), false);
    assert.deepEqual(h.changes.map(change => change.value), ['parser:animego'], 'Rutube and Veoveo are never mounted by themselves');
    const summary = h.overlay();
    assert.equal(summary.message, 'Ни один источник не запустился.', 'not the last source\'s own reason');
    assert.deepEqual(h.toasts.map(toast => [toast.message, toast.dismissed]),
        [['«exfs» не запустился. Пробуем «animego» (2 из 4).', true]], '«Пробуем…» does not stand beside the summary');
    assert.deepEqual(summary.buttons, ['Открыть «rutube»', 'Открыть «veoveo»', 'Искать источники заново']);
    assert.equal(summary.buttons.includes('Попробовать другой источник'), false, 'there is no other source to try');
    assert.equal(h.manager.watchRunSummaryRequestId, 2, 'the page knows not to cover the summary with the source\'s card');
    summary.click('Открыть «veoveo»');
    await h.flush();
    assert.deepEqual(h.changes.at(-1), { value: 'parser:veoveo', userInitiated: true }, 'a silent source is the viewer\'s own choice');
    assert.match(h.toasts.at(-1).message, /нажмите ▶ в плеере источника/);
});

test('sources that fail one after another leave one notice on the screen, about the newest', async () => {
    const h = harness({ values: ['parser:exfs', 'parser:kinogo', 'parser:alloha', 'parser:collaps'] });
    for (let requestId = 1; requestId <= 3; requestId++) {
        assert.equal(await h.manager.handleWatchSourceFailure(h.manager.activeSourceValue, requestId, 'provider-unreachable'), true);
    }
    assert.deepEqual(h.toasts.map(toast => toast.dismissed), [true, true, false]);
});

test('without a network the summary says so and «Повторить» searches again', async () => {
    const h = harness({ values: ['parser:exfs'], online: false });
    let restarts = 0;
    h.manager.restartWatchSearch = async () => { restarts += 1; };
    assert.equal(await h.manager.handleWatchSourceFailure('parser:exfs', 1, 'error'), false);
    assert.equal(h.overlay().message, 'Ни один источник не запустился: нет подключения к интернету.');
    h.overlay().click('Повторить');
    assert.equal(restarts, 1);
});

test('a failure reported while the run is switching is handled once the switch settles', async () => {
    const h = harness({ values: ['parser:exfs', 'parser:kinogo', 'parser:animego'] });
    // The renderer fails while it mounts (an unsupported stream), then reports success.
    h.manager.mounts['parser:kinogo'] = async function(requestId) {
        assert.equal(await this.handleWatchSourceFailure('parser:kinogo', requestId, 'error'), false);
        return true;
    };
    assert.equal(await h.manager.handleWatchSourceFailure('parser:exfs', 1, 'no-playback'), true);
    assert.deepEqual(h.changes.map(change => change.value), ['parser:kinogo', 'parser:animego'], 'the lost failure moves the run on');
    assert.equal(h.manager.watchSourceRun.switching, false);
    assert.equal(h.manager.watchSourceRun.pendingFailure, null);
    assert.equal(h.records.filter(record => record.type === 'fallback').map(record => record.providerId).join(), 'exfs,kinogo');
});

test('«Попробовать другой источник» skips what already failed for this title', async () => {
    const h = harness({ values: ['parser:exfs', 'parser:kinogo', 'parser:animego'] });
    await h.manager.handleWatchSourceFailure('parser:exfs', 1, 'no-playback');
    // KinoGo is the viewer's own pick now, and fails: a manual run shows the card.
    await h.manager.changeVideoSource('parser:kinogo', { userInitiated: true });
    assert.equal(await h.manager.handleWatchSourceFailure('parser:kinogo', h.manager.sourceSwitchRequestId, 'no-playback'), false);
    h.changes.length = 0;
    h.manager.tryOtherWatchSource();
    await h.flush();
    assert.deepEqual(h.changes.map(change => change.value), ['parser:animego'], 'Ex-FS and KinoGo are not tried again');
    // A source that starts later is no longer counted as failed.
    h.manager.playerMetricsAttempt = { requestId: h.manager.sourceSwitchRequestId, value: 'parser:kinogo', movieId: '42', complete: false };
    h.manager.saveLastSource = async () => {};
    h.manager.observePlayerMetrics('confirmed', { requestId: h.manager.sourceSwitchRequestId, parserId: 'kinogo' });
    assert.deepEqual([...h.manager.watchFailedSources.get('42')], ['parser:exfs']);
});

test('a source without the chosen episode is passed by in these words, and the summary says so', async () => {
    const values = ['parser:exfs', 'parser:kinogo', 'parser:animego', 'parser:collaps'];
    // What a parser's showMissingEpisode comes to on the page (createSourceLifecycleOptions).
    const lacks = value => async function() { this.noteEpisodeMissing(value); return false; };
    const at = episodeNumber => ({ kinopoiskId: '42', seasonNumber: 1, episodeNumber });
    const make = missing => {
        const h = harness({ values, film: false });
        h.manager.playbackController.getSelection = () => at(5);
        for (const value of missing) h.manager.mounts[value] = lacks(value);
        return h;
    };

    const some = make(['parser:kinogo', 'parser:collaps']);
    assert.equal(await some.manager.handleWatchSourceFailure('parser:exfs', 1, 'no-playback'), true);
    assert.deepEqual(some.toasts.map(toast => toast.message), [
        '«exfs» не запустился. Пробуем «collaps» (2 из 4).',
        'На «collaps» этой серии нет. Пробуем «kinogo» (3 из 4).',
        'На «kinogo» этой серии нет. Пробуем «animego» (4 из 4).'
    ]);
    assert.deepEqual(some.records.filter(record => record.type === 'fallback').map(record => record.providerId), ['exfs'],
        'a missing episode is no fault of the source');
    assert.equal(await some.manager.handleWatchSourceFailure('parser:animego', some.manager.sourceSwitchRequestId, 'media-error'), false);
    assert.equal(some.overlay().message, 'Часть источников не запустилась, а на других этой серии нет.');
    assert.deepEqual(some.overlay().buttons, ['Искать источники заново']);

    // The viewer stands on the card of a source without the episode and presses «другой источник».
    const none = make(values);
    none.manager.noteEpisodeMissing('parser:exfs');
    none.manager.noteEpisodeMissing('parser:animego');
    none.manager.tryOtherWatchSource();
    await none.flush();
    assert.deepEqual(none.changes.map(change => change.value), ['parser:collaps', 'parser:kinogo'], 'a source known to lack it is not opened again');
    assert.equal(none.toasts[0].message, 'На «exfs» этой серии нет. Пробуем «collaps» (3 из 4).');
    assert.equal(none.overlay().message, 'Этой серии нет ни в одном проверенном источнике.');

    // Another episode, or a new search, asks every source again.
    none.manager.playbackController.getSelection = () => at(4);
    assert.equal(none.manager.lacksEpisode('parser:exfs'), false);
    none.manager.playbackController.getSelection = () => at(5);
    assert.equal(none.manager.lacksEpisode('parser:exfs'), true);
    none.manager.handleWatchClick = async () => {};
    none.overlay().click('Искать источники заново');
    await none.flush();
    assert.equal(none.manager.lacksEpisode('parser:exfs'), false);
});

test('a frame that never loads: the switch is shown at once, made 5 s later and counted as a failed start', async () => {
    const h = harness();
    h.manager.playerMetricsAttempt = { requestId: 1, providerId: 'exfs', startAt: 0, complete: false, attached: false, awaitPlayback: true, value: 'parser:exfs', movieId: '42' };
    // The lifecycle's own timeout card, then its report.
    h.scope.PlayerSourceLifecycle.setState(h.container, 'unavailable', { onRetry() {}, onResearch() {}, onTryOther() {} });
    assert.equal(h.overlay().buttons.length, 3);
    h.manager.observePlayerMetrics('unavailable', { requestId: 1, parserId: 'exfs', reason: 'timeout' });
    await h.manager.handleWatchSourceFailure('parser:exfs', 1, 'timeout');
    const waiting = h.overlay();
    assert.equal(waiting.message, 'Источник не отвечает. Пробуем «animego»…');
    assert.deepEqual(waiting.buttons, [], 'no buttons while the page moves on by itself');
    assert.equal(waiting.busy, true);
    assert.equal(h.container.dataset.sourceState, 'unavailable', 'a late load still clears it');
    await h.advance(4900);
    assert.equal(h.changes.length, 0);
    await h.advance(200);
    assert.deepEqual(h.changes.map(change => change.value), ['parser:animego']);
    assert.deepEqual(h.records.filter(record => record.type === 'resolveFail').map(record => record.reason), ['stalled'],
        'a source whose frame never loads ranks down');

    const late = harness();
    late.scope.PlayerSourceLifecycle.setState(late.container, 'unavailable', {});
    await late.manager.handleWatchSourceFailure('parser:exfs', 1, 'timeout');
    late.scope.PlayerSourceLifecycle.setState(late.container, 'ready', {});
    await late.advance(10000);
    assert.equal(late.changes.length, 0, 'a frame that loaded late is kept');
});

test('what is known of a failure reaches both of its records', async () => {
    const h = harness();
    const facts = { httpStatus: 502, detail: 'player.example' };
    h.manager.playerMetricsAttempt = { requestId: 1, providerId: 'exfs', startAt: 0, complete: false, attached: false, value: 'parser:exfs', movieId: '42' };
    h.manager.observePlayerMetrics('error', { requestId: 1, parserId: 'exfs', reason: 'provider-http-error', facts });
    await h.manager.handleWatchSourceFailure('parser:exfs', 1, 'provider-http-error', facts);
    const known = { providerId: 'exfs', reason: 'provider-http-error', ...facts };
    assert.deepEqual(h.records.filter(record => ['resolveFail', 'fallback'].includes(record.type)).map(record => ({ ...record })),
        [{ type: 'resolveFail', ...known }, { type: 'fallback', ...known }]);
});

test('nothing found: the empty screen names the kind of title or the network, and searches again', async () => {
    const film = harness();
    film.manager.showNoWatchSource();
    assert.equal(film.overlay().message, 'Этого фильма нет ни в одном источнике.');
    assert.deepEqual(film.overlay().buttons, ['Повторить'], 'no «другой источник» that would do nothing');

    const series = harness({ film: false });
    series.manager.showNoWatchSource();
    assert.equal(series.overlay().message, 'Этого сериала нет ни в одном источнике.');

    // A special is asked of the torrents only: a new search would find nothing.
    const special = harness({ film: false, online: false });
    special.manager.playbackController = { getSelection: () => ({ seasonNumber: 0, episodeNumber: 3 }) };
    special.manager.showNoWatchSource();
    assert.equal(special.overlay().message, 'Спецвыпусков в онлайн-источниках нет.');
    assert.deepEqual(special.overlay().buttons, []);

    const offline = harness({ online: false });
    offline.manager.showNoWatchSource();
    assert.match(offline.overlay().message, /Проверьте интернет/);
    const failedSearches = harness();
    failedSearches.manager.sourceProbeAllFailed = true;
    failedSearches.manager.showNoWatchSource();
    assert.match(failedSearches.overlay().message, /Источники не ответили/, 'every search failing is not «no such film»');

    let watches = 0;
    let cleared = 0;
    const retry = harness();
    Object.assign(retry.manager, {
        parserRegistry: { getAll: () => [{ clearCache: () => { cleared += 1; } }, { clearCache: () => { cleared += 1; } }] },
        sourceProbePromise: Promise.resolve(), sourceProbeMovieId: '42', sourceAvailability: new Map([['exfs', 'missing']]),
        currentSources: [{ url: 'x' }], activeSourceValue: 'parser:exfs', populateSourceSelector() {},
        handleWatchClick: async () => { watches += 1; }
    });
    retry.manager.noteWatchSourceFailed('42', 'parser:exfs');
    retry.manager.showNoWatchSource();
    retry.overlay().click('Повторить');
    await retry.flush();
    assert.equal(watches, 1, 'the button really starts a new search');
    assert.equal(cleared, 2, 'every provider searches again');
    assert.equal(retry.manager.sourceProbePromise, null);
    assert.equal(retry.manager.sourceAvailability.size, 0);
    assert.equal(retry.manager.activeSourceValue, null, 'the failed source is not taken for the viewer\'s choice');
    assert.equal(retry.manager.watchFailedSources.has('42'), false);
});

test('the availability check asks both titles at once and tells failed searches from a missing title', async () => {
    const method = getMovieDetailsMethod('probeSourceAvailability');
    assert.match(method, /^probeSourceAvailability\(movieId = /, 'probeSourceAvailability signature');
    // The 20 s limit of a search must not keep this process alive once every case has passed.
    const timer = (run, ms) => { const id = setTimeout(run, ms); return ms > 1000 ? id.unref() : id; };
    const context = { setTimeout: timer, clearTimeout, Promise, Map, Set, String, Boolean };
    vm.createContext(context);
    vm.runInContext(`class Page { ${method}\n${['sourceQuery', 'seasonNames'].map(getMovieDetailsMethod).join('\n')} }\nthis.Page = Page;`, context);
    const make = parsers => Object.assign(new context.Page(), {
        selectedMovie: { kinopoiskId: 42, name: 'Фильм', alternativeName: 'Film', year: 2020, type: 'film' },
        parserRegistry: { get: id => parsers[id] }, getParserSelectorIds: () => new Set(Object.keys(parsers)),
        populateSourceSelector() {}
    });
    const asked = [];
    const slow = { id: 'slow', cachedSearch: (title) => { asked.push(title); return new Promise(resolve => setTimeout(() => resolve(title === 'Film' ? { url: 'x' } : null), 30)); } };
    const page = make({ slow });
    const started = Date.now();
    await page.probeSourceAvailability();
    assert.deepEqual(asked, ['Фильм', 'Film'], 'both titles are asked together');
    assert.equal(page.sourceAvailability.get('slow'), 'found');
    assert.ok(Date.now() - started < 55, 'in the time of one search, not two');
    assert.equal(page.sourceProbeAllFailed, false);

    const broken = make({ a: { id: 'a', cachedSearch: async () => { throw new Error('offline'); } },
        b: { id: 'b', cachedSearch: async () => { throw new Error('offline'); } } });
    await broken.probeSourceAvailability();
    assert.equal(broken.sourceAvailability.get('a'), 'missing');
    assert.equal(broken.sourceProbeAllFailed, true, 'every search failed: the network, not the catalogue');

    const missing = make({ a: { id: 'a', cachedSearch: async () => null }, b: { id: 'b', cachedSearch: async () => { throw new Error('x'); } } });
    await missing.probeSourceAvailability();
    assert.equal(missing.sourceProbeAllFailed, false, 'a provider that answered «no such film» is an answer');

    // The first film shown may be a copy; the whole one is asked for again only when it is looked for by other data.
    const answers = [];
    const later = make({
        title: { id: 'title', cachedSearch: async title => { answers.push(title); return { url: 'x' }; } },
        number: { id: 'number', cachedSearch: async (_title, _year, { tmdbId }) => { answers.push(tmdbId); return tmdbId ? { url: 'y' } : null; } }
    });
    later.selectedMovie = { kinopoiskId: 42, name: 'Фильм', year: 2020, type: 'film' };
    const first = later.probeSourceAvailability();
    later.selectedMovie = { ...later.selectedMovie, description: 'whole' };
    assert.equal(later.probeSourceAvailability(), first, 'the same data: the same search');
    await first;
    assert.deepEqual([...later.sourceAvailability], [['title', 'found'], ['number', 'missing']]);
    later.selectedMovie = { ...later.selectedMovie, tmdbId: 7 };
    const second = later.probeSourceAvailability();
    assert.notEqual(second, first);
    assert.deepEqual([...later.sourceAvailability], [['title', 'found']], 'a found source stays in the list meanwhile');
    await second;
    assert.deepEqual([...later.sourceAvailability], [['title', 'found'], ['number', 'found']]);
    assert.deepEqual(answers, ['Фильм', null, 'Фильм', 7]);

    // Whoever waits for the first verdict gets the one of the better search.
    later.sourceProbePromise = null;
    later.selectedMovie = { kinopoiskId: 42, name: 'Фильм', year: 2020, type: 'film' };
    const early = later.probeSourceAvailability();
    later.selectedMovie = { ...later.selectedMovie, tmdbId: 7 };
    void later.probeSourceAvailability();
    await early;
    assert.equal(later.sourceAvailability.get('number'), 'found');
    assert.equal(later.sourceProbeDone, true);
});

test('«Смотреть» waits for a better-ranked source at most 2.5 s once one is found', async () => {
    const h = harness({ values: [] });
    const buttons = h.manager.elements.sourceButtonsContainer;
    h.manager.sourceAvailability = new Map();
    h.manager.getParserSelectorIds = () => new Set(['alloha', 'collaps']);
    h.manager.probeSourceAvailability = () => new Promise(() => {});
    const choose = list => h.scope.WatchSourcePolicy.select(list, { film: true });
    let done = false;
    const waiting = h.manager.waitForWatchSource(choose).then(() => { done = true; });
    await h.advance(1000);
    // Collaps answers; Alloha, ranked higher, is still being checked.
    const button = h.manager.elements.sourceButtonsContainer.ownerDocument.createElement('button');
    button.className = 'source-btn';
    button.dataset.value = 'parser:collaps';
    buttons.append(button);
    h.manager.sourceAvailability.set('collaps', 'found');
    await h.advance(2000);
    assert.equal(done, false, 'a moment for the better one');
    await h.advance(700);
    await waiting;
    assert.equal(done, true, 'started about 2.5 s after the first source was found, not at 10 s');
});
