'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadBaseParserContext() {
    const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'services', 'parsers', 'BaseParserService.js'), 'utf8');
    const context = {
        console,
        window: {},
        globalThis: null,
        URL,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        AbortController,
        fetch: async () => ({ ok: false, status: 422, text: async () => '' }),
        document: {
            createElement: () => ({ innerHTML: '', querySelector: () => null })
        }
    };
    context.globalThis = context;
    vm.runInNewContext(code, context);
    return context;
}

test('BaseParserService.renderPlayer skips known-failed .ws balancer embeds when a healthy embed exists', () => {
    const ctx = loadBaseParserContext();
    const BaseParserService = ctx.window.BaseParserService;
    const BalancerDomains = ctx.window.BalancerDomains;
    class DummyParser extends BaseParserService {
        constructor() { super({ id: 'kinogo', name: 'KinoGo', baseUrl: 'https://kinogo.la' }); }
        async search() { return null; }
        async getVideoSources() { return []; }
    }
    const parser = new DummyParser();
    // Mark corevia.ws and datavex.ws as failed (422)
    BalancerDomains.apply({
        actualHost: 'api.corevia.ws',
        failed: { 'corevia.ws': Date.now(), 'datavex.ws': Date.now() }
    });
    assert.equal(BaseParserService.isKnownFailedBalancerUrl('https://api.datavex.ws/embed/movie/123'), true);
    assert.equal(BaseParserService.isKnownFailedBalancerUrl('https://rarity-as.stravers.live/?token=abc'), false);

    const container = { innerHTML: '', querySelector: () => null };
    parser.renderPlayer(container, [
        { type: 'iframe', url: 'https://api.datavex.ws/embed/movie/123' },
        { type: 'iframe', url: 'https://rarity-as.stravers.live/?token=abc' }
    ], { lifecycle: false, frameHello: false });

    assert.match(container.innerHTML, /rarity-as\.stravers\.live/, 'should mount healthy Allplay embed first');
    assert.doesNotMatch(container.innerHTML, /datavex\.ws|corevia\.ws/);

    // When only the failed .ws embed exists, still attempt it rather than refusing to render
    const onlyFailedContainer = { innerHTML: '', querySelector: () => null };
    parser.renderPlayer(onlyFailedContainer, [
        { type: 'iframe', url: 'https://api.datavex.ws/embed/movie/123' }
    ], { lifecycle: false, frameHello: false });
    assert.match(onlyFailedContainer.innerHTML, /api\.datavex\.ws\/embed\/movie\/123/);
});

test('WatchEntryPage exposes torrent action for TV series when MediaPlayer television support is ready', () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'movie-details', 'WatchEntryPage.js'), 'utf8');
    const context = { window: {}, globalThis: null, console, setTimeout, clearTimeout };
    context.globalThis = context;
    vm.runInNewContext(code, context);
    const methods = context.window.MovieDetailsWatchEntryMethods;

    const host = {
        mediaPlayerReady: true,
        isTorrentMovie: () => false,
        isTorrentAvailable: () => true,
        toggleTorrentPanel: () => {}
    };
    const actions = methods.getWatchTorrentAction.call(host);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].action, 'torrent');
});

test('PlayerHost in-player rating card context handles film and series episode eligibility and dismissal', () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'movie-details', 'PlayerHost.js'), 'utf8');
    const posted = [];
    const context = {
        window: {
            location: { origin: 'chrome-extension://test' },
            postMessage: msg => posted.push(msg),
            PlayerLocale: { t: (_k, _p, fb) => fb }
        },
        globalThis: null,
        console,
        setTimeout,
        clearTimeout,
        isSeriesMedia: movie => movie?.type === 'tv-series'
    };
    context.globalThis = context;
    vm.runInNewContext(code, context);
    const proto = context.MovieDetailsPlayerHostMethods.prototype;

    const manager = Object.create(proto);
    manager.currentUser = { uid: 'u1' };
    manager.broadcastEpisode = null;
    manager.broadcastLock = false;
    manager.selectedMovie = { kinopoiskId: 843650, name: 'Мстители: Финал', type: 'movie' };
    manager.currentPersonalRating = null;
    manager.elements = { videoContainer: { querySelectorAll: () => [] }, playerRatingPrompt: { hidden: true, dataset: {} } };
    manager.ensurePlayerRatingPromptBound = () => {};

    // Unrated film -> eligible
    const filmCtx = manager.getPlayerRatingContext();
    assert.equal(filmCtx.kind, 'film');
    assert.equal(filmCtx.mediaKey, 'film:843650');
    assert.equal(filmCtx.existingScore, 0);

    manager.handlePlayerRatingPrompt({ active: true, reason: 'credits' });
    assert.equal(manager.elements.playerRatingPrompt.hidden, false);
    assert.equal(posted.at(-1).type, 'PLAYER_RATING_STATE');
    assert.equal(posted.at(-1).eligible, true);

    // Dismissing suppresses subsequent prompts for the same mediaKey
    manager.dismissPlayerRatingPrompt();
    assert.equal(manager.elements.playerRatingPrompt.hidden, true);
    manager.handlePlayerRatingPrompt({ active: true, reason: 'credits' });
    assert.equal(manager.elements.playerRatingPrompt.hidden, true);
    assert.equal(posted.at(-1).eligible, false);

    // Series episode mode
    manager.selectedMovie = { kinopoiskId: 404900, tmdbId: 1396, name: 'Во все тяжкие', type: 'tv-series' };
    manager.hasEpisodeRatingAccess = () => true;
    manager.hasEpisodeRatingsPermissionDenied = () => false;
    manager.playbackController = { getSelection: () => ({ seasonNumber: 3, episodeNumber: 2 }) };
    manager.findEpisodeMetaForRating = () => ({ episode: { airDate: '2010-03-28' }, seasonAirDate: '2010-03-21', name: 'Caballo sin Nombre', tmdbEpisodeId: 62099 });
    manager.isEpisodeReleasedForRating = () => true;
    manager.getEpisodeRatingFor = () => null;

    const epCtx = manager.getPlayerRatingContext();
    assert.equal(epCtx.kind, 'episode');
    assert.equal(epCtx.mediaKey, 'ep:404900:3:2');
    assert.match(epCtx.subject, /S3E2/);

    // Already-rated episode -> not prompted
    manager.getEpisodeRatingFor = () => ({ r: 9 });
    manager.handlePlayerRatingPrompt({ active: true, reason: 'credits' });
    assert.equal(manager.elements.playerRatingPrompt.hidden, true);
});

test('GhostPlayer shows hovered chapter label above timestamp for series and film chapters', () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'services', 'player', 'PlayerGhostPreview.js'), 'utf8');
    const makeEl = tag => {
        const classes = new Set();
        const children = [];
        return {
            tagName: tag.toUpperCase(),
            className: '',
            style: {},
            dataset: {},
            hidden: false,
            textContent: '',
            children,
            parentElement: null,
            offsetWidth: 200,
            offsetHeight: 140,
            clientWidth: 1280,
            classList: {
                add: c => classes.add(c),
                remove: c => classes.delete(c),
                toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
                contains: c => classes.has(c)
            },
            setAttribute() {},
            removeAttribute() {},
            remove() {},
            load() {},
            addEventListener() {},
            removeEventListener() {},
            appendChild(child) { child.parentElement = this; children.push(child); return child; },
            getBoundingClientRect: () => ({ left: 0, top: 600, width: 1000, height: 10 }),
            closest: () => null,
            pause() {}
        };
    };
    const host = makeEl('div');
    const track = makeEl('div');
    track.closest = () => host;
    const context = {
        window: { innerWidth: 1280 },
        document: {
            body: host,
            fullscreenElement: null,
            createElement: makeEl
        },
        PlayerMediaControls: {
            Timeline: {
                describe: () => ({ duration: 3000, availableEnd: 3000, downloadedEnd: 3000 }),
                ratio: () => 0.95,
                isAvailable: () => true
            }
        },
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
        setTimeout: () => 1,
        clearTimeout: () => {},
        console
    };
    context.globalThis = context;
    vm.runInNewContext(code, context);

    const GhostPlayer = context.window.GhostPlayer || context.GhostPlayer;
    const ghost = new GhostPlayer({
        progressContainer: track,
        getActiveVideo: () => ({ duration: 3000 }),
        getCurrentUrl: () => null,
        getCurrentHls: () => null,
        getChapterLabel: t => (t < 90 ? 'Заставка' : t >= 2850 ? 'Титры' : 'Серия')
    });

    ghost._showTooltip(500, 600, 30);
    assert.equal(ghost._chapterLabel.hidden, false);
    assert.equal(ghost._chapterLabel.textContent, 'Заставка');
    assert.equal(ghost._timeLabel.textContent, '00:30');

    ghost._showTooltip(500, 600, 1200);
    assert.equal(ghost._chapterLabel.textContent, 'Серия');

    ghost._showTooltip(500, 600, 2900);
    assert.equal(ghost._chapterLabel.textContent, 'Титры');
    assert.equal(ghost._timeLabel.textContent, '48:20');

    // Without chapter label, element stays hidden
    ghost._getChapterLabel = () => '';
    ghost._showTooltip(500, 600, 500);
    assert.equal(ghost._chapterLabel.hidden, true);
    ghost.destroy();
});

test('GhostPlayer aborts background work on active video seek and searches the film tail for credits', () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'services', 'player', 'PlayerGhostPreview.js'), 'utf8');
    const makeEl = tag => {
        const classes = new Set();
        const listeners = new Map();
        const children = [];
        return {
            tagName: tag.toUpperCase(),
            className: '',
            style: {},
            dataset: {},
            hidden: false,
            textContent: '',
            children,
            parentElement: null,
            offsetWidth: 200,
            offsetHeight: 140,
            clientWidth: 1280,
            readyState: 4,
            seeking: false,
            currentTime: 0,
            classList: {
                add: c => classes.add(c),
                remove: c => classes.delete(c),
                toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
                contains: c => classes.has(c)
            },
            setAttribute() {},
            removeAttribute() {},
            remove() {},
            load() {},
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn);
            },
            removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
            emit(type) { for (const fn of listeners.get(type) || []) fn({ target: this }); },
            appendChild(child) { child.parentElement = this; children.push(child); return child; },
            getBoundingClientRect: () => ({ left: 0, top: 600, width: 1000, height: 10 }),
            closest: () => null,
            pause() {},
            getContext: () => ({
                drawImage() {},
                getImageData: () => ({ data: new Uint8ClampedArray(64 * 36 * 4) })
            })
        };
    };
    const host = makeEl('div');
    const track = makeEl('div');
    track.closest = () => host;
    const activeVideo = makeEl('video');
    activeVideo.duration = 10896;
    activeVideo.paused = false;
    activeVideo.buffered = { length: 1, start: () => 0, end: () => 1000 };

    const context = {
        window: { innerWidth: 1280, location: { protocol: 'https:', hostname: 'kinogomy.stravers.live' } },
        location: { protocol: 'https:', hostname: 'kinogomy.stravers.live' },
        document: { body: host, fullscreenElement: null, hidden: false, createElement: makeEl },
        PlayerMediaControls: {
            Timeline: {
                describe: () => ({ duration: 10896, availableEnd: 10896, downloadedEnd: 10896 }),
                ratio: () => 0.5,
                isAvailable: () => true
            }
        },
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
        setTimeout: () => 1,
        clearTimeout: () => {},
        Date,
        console
    };
    context.globalThis = context;
    vm.runInNewContext(code, context);

    const { CreditsTailSearch } = require('../src/shared/services/player/PlayerSkipControls.js');
    let stopLoadCalls = 0;
    const found = [];
    const GhostPlayer = context.window.GhostPlayer || context.GhostPlayer;
    // «Мстители: Финал»: credits from 10430 s, a short scene in the middle of them.
    const endgameKind = time => (time >= 10430 && !(time >= 10700 && time < 10760) ? 'credits' : 'film');
    const ghost = new GhostPlayer({
        progressContainer: track,
        getActiveVideo: () => activeVideo,
        getCurrentUrl: () => 'https://cdn.example/video.m3u8',
        getCurrentHls: () => null,
        shouldProbeCredits: () => (found.length ? null : { key: 'film:843650', duration: 10896 }),
        classifyCreditsFrame: () => endgameKind(ghost._ghostVideo.currentTime),
        CreditsSearch: CreditsTailSearch,
        onCreditsFound: (result, duration, key) => found.push({ result, duration, key })
    });
    ghost._ghostHls = { stopLoad: () => { stopLoadCalls += 1; }, destroy() {}, startLoad() {} };

    // 1. Seeking the active video immediately cancels in-flight background fill and pauses steadiness
    ghost._watchActiveVideo(activeVideo);
    ghost._request = { kind: 'fill', time: 500, cell: 1, frames: null };
    activeVideo.emit('seeking');
    assert.equal(ghost._request, null);
    assert.equal(stopLoadCalls, 1);
    assert.equal(ghost._isFilmSteady(activeVideo), false);

    // 2. The background search reads the whole tail, then narrows the credits and the scene.
    ghost._lastMainSeekAt = 0;
    const probes = [];
    for (let step = 0; step < 200 && !found.length; step += 1) {
        const scan = ghost._ensureCreditsScan(10896);
        if (!scan) break;
        probes.push(scan.probeTime);
        ghost._ghostVideo.currentTime = scan.probeTime;
        ghost._inspectCreditsFrame(ghost._ghostVideo);
    }
    assert.equal(probes[0], Math.round(10896 * 0.85), 'from the last 15 % of the film');
    assert.equal(found.length, 1);
    assert.equal(found[0].key, 'film:843650');
    assert.equal(found[0].duration, 10896);
    assert.ok(found[0].result.start >= 10430 && found[0].result.start <= 10434, `expected ~10430, got ${found[0].result.start}`);
    assert.equal(found[0].result.scenes.length, 1);
    assert.ok(Math.abs(found[0].result.scenes[0].start - 10700) <= 4, `scene from ${found[0].result.scenes[0].start}`);
    assert.equal(ghost._ensureCreditsScan(10896), null, 'reported once');
    ghost.destroy();

    // 3. A source still preparing its tail (a torrent) waits; points that never decode count as
    //    blank, and after a few the search gives up without reporting anything.
    const failing = [];
    const broken = new GhostPlayer({
        progressContainer: track,
        getActiveVideo: () => activeVideo,
        getCurrentUrl: () => 'https://cdn.example/broken.m3u8',
        getCurrentHls: () => null,
        shouldProbeCredits: () => ({ key: 'film:77', duration: 7200 }),
        classifyCreditsFrame: () => 'film',
        CreditsSearch: CreditsTailSearch,
        onCreditsFound: result => failing.push(result)
    });
    broken._ghostHls = { stopLoad() {}, destroy() {}, startLoad() {} };
    assert.equal(broken._ensureCreditsScan(1000), null, 'the tail is not served yet');
    for (let step = 0; step < 10; step += 1) {
        const scan = broken._ensureCreditsScan(7200);
        if (!scan) break;
        broken._request = { kind: 'credits', time: scan.probeTime };
        broken._failFillRequest();
    }
    assert.equal(broken._creditsScan.failures, 6);
    assert.equal(broken._ensureCreditsScan(7200), null, 'given up');
    assert.deepEqual(failing, [], 'nothing is reported from frames that never decoded');
    broken.destroy();

    // 4. A tail with no credits in it reports null once, so the player stops asking.
    const empty = [];
    const plain = new GhostPlayer({
        progressContainer: track,
        getActiveVideo: () => activeVideo,
        getCurrentUrl: () => 'https://cdn.example/plain.m3u8',
        getCurrentHls: () => null,
        shouldProbeCredits: () => (empty.length ? null : { key: 'film:78', duration: 7200 }),
        classifyCreditsFrame: () => 'film',
        CreditsSearch: CreditsTailSearch,
        onCreditsFound: (result, duration, key) => empty.push({ result, duration, key })
    });
    plain._ghostHls = { stopLoad() {}, destroy() {}, startLoad() {} };
    for (let step = 0; step < 200 && !empty.length; step += 1) {
        const scan = plain._ensureCreditsScan(7200);
        if (!scan) break;
        plain._ghostVideo.currentTime = scan.probeTime;
        plain._inspectCreditsFrame(plain._ghostVideo);
    }
    assert.deepEqual(empty, [{ result: null, duration: 7200, key: 'film:78' }]);
    plain.destroy();
});

test('PlayerHost.submitInPlayerRating publishes immediate saving feedback and settles on success and failure', async () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'movie-details', 'PlayerHost.js'), 'utf8');
    const posted = [];
    const makeEl = () => {
        const classes = new Set();
        const attrs = new Map();
        const children = [];
        return {
            hidden: false,
            disabled: false,
            textContent: '',
            dataset: {},
            children,
            classList: {
                add: c => classes.add(c),
                remove: c => classes.delete(c),
                toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
                contains: c => classes.has(c)
            },
            setAttribute: (k, v) => attrs.set(k, String(v)),
            removeAttribute: k => attrs.delete(k),
            getAttribute: k => attrs.get(k),
            addEventListener() {},
            replaceChildren() { children.length = 0; },
            appendChild(child) { children.push(child); return child; },
            querySelectorAll(sel) {
                return sel === '.player-rating-prompt__btn' ? children : [];
            }
        };
    };
    const context = {
        window: {
            location: { origin: 'chrome-extension://test' },
            postMessage: msg => posted.push(msg),
            PlayerLocale: { t: (_k, _p, fb) => fb }
        },
        document: { createElement: () => makeEl() },
        globalThis: null,
        console,
        setTimeout,
        clearTimeout,
        isSeriesMedia: movie => movie?.type === 'tv-series'
    };
    context.globalThis = context;
    vm.runInNewContext(code, context);
    const proto = context.MovieDetailsPlayerHostMethods.prototype;

    const root = makeEl();
    root.hidden = true;
    const scale = makeEl();
    const hint = makeEl();
    const reviewBtn = makeEl();

    const manager = Object.create(proto);
    manager.currentUser = { uid: 'u1' };
    manager.broadcastEpisode = null;
    manager.broadcastLock = false;
    manager.selectedMovie = { kinopoiskId: 843650, name: 'Мстители: Финал', type: 'movie' };
    manager.currentPersonalRating = null;
    manager.elements = {
        videoContainer: { querySelectorAll: () => [] },
        playerRatingPrompt: root,
        playerRatingScale: scale,
        playerRatingHint: hint,
        playerRatingReviewBtn: reviewBtn,
        playerRatingEyebrow: makeEl(),
        playerRatingSubject: makeEl()
    };

    let resolveSave;
    let saveCalls = 0;
    manager.saveRating = () => {
        saveCalls += 1;
        return new Promise(resolve => { resolveSave = resolve; });
    };
    manager.refreshAfterRatingSave = async () => {};

    manager.handlePlayerRatingPrompt({ active: true, reason: 'credits' });
    const pendingPromise = manager.submitInPlayerRating(8, { mediaKey: 'film:843650' });

    // Immediate saving feedback before saveRating resolves
    assert.equal(root.dataset.saving, 'true');
    assert.equal(root.getAttribute('aria-busy'), 'true');
    assert.equal(hint.textContent, 'Сохраняем…');
    assert.equal(reviewBtn.disabled, true);
    assert.equal(scale.children.every(b => b.disabled), true);
    assert.equal(scale.children[7].classList.contains('is-pending'), true);
    assert.equal(scale.children[7].classList.contains('is-selected'), true);
    assert.equal(scale.children[8].classList.contains('is-selected'), false);
    assert.equal(posted.at(-1).type, 'PLAYER_RATING_STATE');
    assert.equal(posted.at(-1).saving, true);
    assert.equal(posted.at(-1).saved, false);
    assert.equal(posted.at(-1).score, 8);

    // Duplicate click while saving is ignored, and active:false does not hide mid-save
    assert.equal(await manager.submitInPlayerRating(9, { mediaKey: 'film:843650' }), false);
    assert.equal(saveCalls, 1);
    manager.handlePlayerRatingPrompt({ active: false });
    assert.equal(root.hidden, false);

    resolveSave();
    assert.equal(await pendingPromise, true);
    assert.equal(root.dataset.saving, 'false');
    assert.equal(root.dataset.saved, 'true');
    assert.equal(root.getAttribute('aria-busy'), undefined);
    assert.equal(scale.children[7].classList.contains('is-pending'), false);
    assert.equal(scale.children.every(b => !b.disabled), true);
    assert.equal(reviewBtn.disabled, false);
    assert.equal(hint.textContent, 'Ваша оценка: 8/10');
    assert.equal(posted.at(-1).saving, false);
    assert.equal(posted.at(-1).saved, true);
    assert.equal(posted.at(-1).score, 8);
    clearTimeout(manager.playerRatingAutoHideTimer);

    // Failure path clears saving state and notifies fullscreen overlay with error:true
    manager.saveRating = async () => { throw new Error('network'); };
    manager.playerRatingPromptState = null;
    manager.handlePlayerRatingPrompt({ active: true, reason: 'credits' });
    const origError = console.error;
    console.error = () => {};
    let failRes;
    try {
        failRes = await manager.submitInPlayerRating(6, { mediaKey: 'film:843650' });
    } finally {
        console.error = origError;
    }
    assert.equal(failRes, false);
    assert.equal(root.dataset.saving, 'false');
    assert.equal(root.dataset.saved, 'false');
    assert.equal(scale.children.every(b => !b.disabled && !b.classList.contains('is-pending')), true);
    assert.equal(hint.textContent, 'Не удалось сохранить оценку');
    assert.equal(posted.at(-1).saving, false);
    assert.equal(posted.at(-1).saved, false);
    assert.equal(posted.at(-1).error, true);
});
