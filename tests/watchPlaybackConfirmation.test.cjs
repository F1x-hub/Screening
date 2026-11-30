/**
 * A provider frame that loads is not yet a working source: only its film playing is.
 * The page waits for PLAYER_PLAYBACK_STARTED after PLAYER_START, gives the source up
 * when it never comes, and counts the start for the source's health only then. The
 * limit is the provider's own (15 s without data), an advert or a loading film moves it
 * on, another episode in the same frame is checked again, and a film that stopped after
 * its start (PLAYER_PLAYBACK_FAILED) is left at the position it reached.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../src/pages/movie-details/WatchEntryPage.js'), 'utf8');
const policySource = fs.readFileSync(path.join(__dirname, '../src/shared/services/player/WatchSourcePolicy.js'), 'utf8');

function harness({ confidence = 'PARTIAL', policy = false } = {}) {
    let now = 0;
    let nextId = 1;
    const timers = new Map();
    const listeners = new Map();
    const records = [];
    const scope = {
        console: { ...console, warn() {} },
        Date: { now: () => now },
        setTimeout(callback, delay = 0) { const id = nextId++; timers.set(id, { at: now + delay, callback }); return id; },
        clearTimeout(id) { timers.delete(id); },
        addEventListener(type, listener) { listeners.set(type, listener); },
        removeEventListener(type) { listeners.delete(type); },
        document: { hidden: false, activeElement: null },
        PlayerMetrics: { record: async (type, options) => { if (type.startsWith('resolve') || type === 'ttff') records.push({ type, ...options }); return true; }, attach: () => () => {} }
    };
    vm.createContext(scope);
    if (policy) vm.runInContext(policySource, scope);
    vm.runInContext(source, scope);
    const advance = ms => {
        const target = now + ms;
        for (;;) {
            const due = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            timers.delete(due[0]);
            now = due[1].at;
            due[1].callback();
        }
        now = target;
    };
    const iframe = { isConnected: true, dataset: { playerSourceActive: 'true' } };
    const container = { dataset: {}, querySelector: selector => (selector.includes('iframe') ? iframe : null) };
    const states = [];
    const saved = [];
    let selection = { kinopoiskId: 42, seasonNumber: null, episodeNumber: null, initialTimestamp: 0 };
    const manager = {
        ...scope.MovieDetailsWatchEntryMethods,
        proPlayerEnabled: true, sourceSwitchRequestId: 1, activePlayerId: 'kinogo',
        selectedMovie: { kinopoiskId: 42 },
        elements: { videoContainer: container },
        saveLastSource: async (movieId, value) => { saved.push([movieId, value]); },
        playbackController: { getActiveProvider: () => 'kinogo', getAdapter: () => ({ getProgressConfidence: () => confidence }),
            getSelection: () => selection, updateSelection: patch => { selection = { ...selection, ...patch }; } },
        isSourceSwitchRequestCurrent(id) { return id === this.sourceSwitchRequestId; },
        postToPlayerFrame() { return true; },
        setPlayerSourceState(state, options = {}) {
            states.push({ state, ...options });
            container.dataset.sourceState = state;
            this.observePlayerMetrics(state, { requestId: this.sourceSwitchRequestId, parserId: 'kinogo', reason: options.reason || state });
        }
    };
    manager.playerMetricsAttempt = { requestId: 1, providerId: 'kinogo', startAt: 0, complete: false, attached: false,
        awaitPlayback: manager.isPlaybackConfirmable('kinogo'), value: 'parser:kinogo', movieId: '42' };
    const setSelection = patch => { selection = { ...selection, ...patch }; };
    return { scope, manager, iframe, container, states, records, saved, advance, listeners, setSelection, selection: () => selection };
}

test('a frame that loads but never plays is given up and counted as a failed start', () => {
    const h = harness();
    h.manager.observePlayerMetrics('ready', { requestId: 1, parserId: 'kinogo', reason: 'load' });
    assert.equal(h.records.length, 0, 'the load event alone records nothing');
    h.manager.startPlayerFrame(h.iframe);
    h.advance(14000);
    assert.equal(h.states.length, 0, 'not before the limit');
    h.advance(1500);
    assert.equal(h.states.length, 1, 'given up after 15 s without data, not 30');
    assert.equal(h.states[0].state, 'unavailable');
    assert.equal(h.states[0].reason, 'no-playback');
    assert.deepEqual(h.records.filter(record => record.type !== 'ttff').map(record => [record.type, record.reason]), [['resolveFail', 'no-playback']]);
    assert.deepEqual(h.saved, [], 'a source that never started is not remembered');
});

test('the film playing confirms the source and stops the check', () => {
    const h = harness();
    h.manager.startPlayerFrame(h.iframe);
    h.advance(6000);
    h.manager.confirmFramePlayback();
    h.advance(60000);
    assert.equal(h.states.length, 0);
    assert.deepEqual(h.records.map(record => record.type), ['resolveOk', 'ttff']);
    assert.equal(h.records[1].approximate, true, 'a frame\'s start time is approximate');
    assert.equal(h.records[1].durationMs, 6000);
    assert.deepEqual(h.saved, [['42', 'parser:kinogo']], 'a confirmed start becomes lastSource');
});

test('a source given up too early that plays after all comes back', () => {
    const h = harness();
    h.manager.startPlayerFrame(h.iframe);
    h.advance(16000);
    h.manager.confirmFramePlayback();
    assert.deepEqual(h.states.map(state => state.state), ['unavailable', 'ready']);
});

test('frames without the extension scripts and stale requests are left alone', () => {
    const opaque = harness({ confidence: 'OPAQUE' });
    opaque.manager.startPlayerFrame(opaque.iframe);
    opaque.advance(60000);
    assert.equal(opaque.states.length, 0, 'an opaque frame cannot say when it plays');
    opaque.manager.observePlayerMetrics('ready', { requestId: 1, parserId: 'kinogo' });
    assert.deepEqual(opaque.records.map(record => record.type), ['resolveOk', 'ttff'], 'its load stays the success signal');

    const stale = harness();
    stale.manager.startPlayerFrame(stale.iframe);
    stale.manager.sourceSwitchRequestId = 2;
    stale.advance(60000);
    assert.equal(stale.states.length, 0, 'the viewer moved on');
});

test('a hidden page and a viewer busy in the frame get more time', () => {
    const hidden = harness();
    hidden.manager.startPlayerFrame(hidden.iframe);
    hidden.scope.document.hidden = true;
    hidden.advance(90000);
    assert.equal(hidden.states.length, 0, 'Chrome holds back a hidden page\'s media');
    hidden.scope.document.hidden = false;
    hidden.advance(6000);
    assert.equal(hidden.states.length, 1);

    const busy = harness();
    busy.manager.startPlayerFrame(busy.iframe);
    busy.advance(12000);
    busy.scope.document.activeElement = busy.iframe;
    busy.listeners.get('blur')();
    busy.advance(1);
    busy.advance(13000);
    assert.equal(busy.states.length, 0, 'a click in the frame near the limit extends it');
    busy.advance(3000);
    assert.equal(busy.states.length, 1);
});

test('a slow load is not counted as a failure while the frame may still play', () => {
    const h = harness();
    h.manager.observePlayerMetrics('unavailable', { requestId: 1, parserId: 'kinogo', reason: 'timeout' });
    assert.equal(h.records.length, 0);
    h.manager.confirmFramePlayback();
    assert.deepEqual(h.records.map(record => record.type), ['resolveOk', 'ttff']);
});

test('a frame that only shows a notice, with no video and so no PLAYER_READY, is given up from its load', () => {
    const h = harness();
    h.manager.observePlayerMetrics('ready', { requestId: 1, parserId: 'kinogo', reason: 'load' });
    h.manager.observePlayerMetrics('ready', { requestId: 1, parserId: 'kinogo', reason: 'late-load' });
    h.advance(14000);
    assert.equal(h.states.length, 0, 'a second load report does not restart the clock early');
    h.advance(1500);
    assert.deepEqual(h.states.map(state => state.reason), ['no-playback']);
});

test('PLAYER_START after the load restarts the clock', () => {
    const h = harness();
    h.manager.observePlayerMetrics('ready', { requestId: 1, parserId: 'kinogo', reason: 'load' });
    h.advance(10000);
    h.manager.startPlayerFrame(h.iframe);
    h.advance(14000);
    assert.equal(h.states.length, 0);
    h.advance(1500);
    assert.equal(h.states.length, 1);
});

test('the limit is the provider\'s own start time from the report, within 12-20 s', () => {
    const h = harness({ policy: true });
    const policy = h.scope.WatchSourcePolicy;
    const limits = policy.startLimitsFromReport({ ttff: [
        { providerId: 'kinogo', quality: 'approximate', p95Ms: 15000, measuredCount: 5 },
        { providerId: 'collaps', quality: 'exact', p95Ms: 2000, measuredCount: 9 },
        { providerId: 'alloha', quality: 'approximate', p95Ms: 8000, measuredCount: 2 },
        { providerId: 'exfs', quality: 'unknown', p95Ms: null, count: 40 }
    ] });
    assert.deepEqual({ ...limits }, { kinogo: 20000, collaps: 12000 }, 'p95 ×1.5, clamped; too few or unmeasured starts give no limit');
    assert.equal(policy.startLimitFor('parser:alloha', limits), 15000, 'the default without data');
    h.manager.watchStartLimits = limits;
    h.manager.startPlayerFrame(h.iframe);
    h.advance(19000);
    assert.equal(h.states.length, 0, 'a provider that is slow for this viewer gets its own longer limit');
    h.advance(1500);
    assert.equal(h.states.length, 1);
});

test('an advert or a loading film moves the limit on, up to two minutes after the start', () => {
    const h = harness();
    h.manager.startPlayerFrame(h.iframe);
    for (let at = 3000; at <= 45000; at += 3000) {
        h.advance(3000);
        h.manager.notePlaybackStartProgress();
    }
    h.advance(9000);
    assert.equal(h.states.length, 0, 'a 45 s pre-roll does not push away a working source');
    h.manager.confirmFramePlayback();
    h.advance(60000);
    assert.equal(h.states.length, 0);

    const endless = harness();
    endless.manager.startPlayerFrame(endless.iframe);
    for (let at = 3000; at <= 150000; at += 3000) {
        endless.advance(3000);
        endless.manager.notePlaybackStartProgress();
    }
    assert.equal(endless.states.length, 1, 'progress that never becomes the film is given up at the cap');
    assert.equal(endless.states[0].reason, 'no-playback');
});

test('another episode in the same frame has to start by itself', () => {
    const h = harness();
    h.setSelection({ seasonNumber: 1, episodeNumber: 1 });
    h.manager.startPlayerFrame(h.iframe);
    h.advance(4000);
    h.manager.confirmFramePlayback();
    assert.equal(h.manager.armPlaybackConfirmation(h.iframe), false, 'the same episode is not checked again');
    // The picker, the arrows or the next episode: the same request, another episode.
    h.setSelection({ episodeNumber: 2, initialTimestamp: 0 });
    h.manager.startPlayerFrame(h.iframe);
    assert.equal(h.manager.playbackConfirmation.episodeChange, true);
    h.advance(14000);
    assert.equal(h.states.length, 0);
    h.advance(1500);
    assert.equal(h.states.length, 1, 'S1E2 that never starts is given up, so the run moves on');
    assert.equal(h.states[0].reason, 'no-playback');
    assert.match(h.states[0].message, /не отдаёт серию S1E2/, 'the card names the episode the source lacks');
});

test('the never-started card names the source, and the episode for a series', () => {
    const h = harness();
    h.manager.sourceLabel = value => (value === 'parser:alloha' ? 'Alloha' : 'источник');
    h.setSelection({ seasonNumber: 2, episodeNumber: 5 });
    assert.match(h.manager.describeSourceNoPlayback('alloha'), /^«Alloha» не отдаёт серию S2E5: .*На другом источнике она может быть\.$/);
    h.setSelection({ seasonNumber: null, episodeNumber: null });
    assert.match(h.manager.describeSourceNoPlayback('alloha'), /^«Alloha» не отдаёт это видео: .*Попробуйте другой источник\.$/);
});

test('a film that stopped after its start is reported once, at the position it reached', () => {
    const h = harness();
    assert.equal(h.manager.handleFramePlaybackFailure({ reason: 'playback-stalled', position: 50 }), false,
        'before its start the host\'s own limit decides');
    h.manager.startPlayerFrame(h.iframe);
    h.advance(4000);
    h.manager.confirmFramePlayback();
    assert.equal(h.manager.handleFramePlaybackFailure({ reason: '<script>', position: 1234.7 }), true);
    assert.equal(h.states.at(-1).state, 'unavailable');
    assert.equal(h.states.at(-1).reason, 'playback-stalled', 'an unknown reason is not passed on');
    assert.equal(h.selection().initialTimestamp, 1234, 'the next source continues from here');
    h.container.dataset.sourceState = 'ready';
    assert.equal(h.manager.handleFramePlaybackFailure({ reason: 'media-error', position: 1300 }), false, 'once per start');

    const room = harness();
    room.manager.watchRoomController = { room: { id: 'r' } };
    room.manager.playbackConfirmation = { requestId: 1, confirmed: true };
    assert.equal(room.manager.handleFramePlaybackFailure({ reason: 'media-error', position: 10 }), false, 'a watch room keeps its source');
});

test('the switch notice names the sources without their state', () => {
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<div id="row"><button class="source-btn" data-value="parser:kinogo">KinoGo<span class="source-btn__state">, воспроизводится</span></button><button class="source-btn" data-value="parser:exfs">Ex-FS<span class="source-btn__state">, обнаружен — воспроизведение ещё не проверено</span></button></div>');
    const h = harness();
    h.manager.elements.sourceButtonsContainer = dom.window.document.getElementById('row');
    assert.equal(h.manager.sourceLabel('parser:kinogo'), 'KinoGo');
    assert.equal(h.manager.sourceLabel('parser:exfs'), 'Ex-FS');
    assert.equal(h.manager.sourceLabel('parser:none'), 'источник');
});
