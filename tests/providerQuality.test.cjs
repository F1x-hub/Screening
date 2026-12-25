/**
 * Providers' own players start low: Venom takes its lowest quality until the viewer picks
 * one, Allplay saves 480p as if it had been picked, and Venom uploads the film to others.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { mock, test } = require('node:test');

const root = path.join(__dirname, '..');
const guard = fs.readFileSync(path.join(root, 'content-scripts/provider-ad-guard.js'), 'utf8');

function frame(url, { storage = {}, flag = true } = {}) {
    const saved = new Map(Object.entries(storage));
    const handlers = [];
    const timers = [];
    const document = {
        referrer: '',
        addEventListener: (type, handler) => handlers.push([type, handler]),
        body: null
    };
    const href = flag ? `${url}${url.includes('?') ? '&' : '?'}santabarbaranoads=1` : url;
    const location = Object.assign(new URL(href), { ancestorOrigins: [] });
    const localStorage = {
        getItem: key => saved.get(key) ?? null,
        setItem: (key, value) => saved.set(key, String(value))
    };
    for (const key of saved.keys()) Object.defineProperty(localStorage, key, { enumerable: true, configurable: true, value: saved.get(key) });
    const window = {
        location, localStorage, document, history: { replaceState() {} },
        RTCPeerConnection: class {}, webkitRTCPeerConnection: class {}
    };
    const context = vm.createContext({
        window, document, URL, Date, Math, Number, Object, JSON, Array, self: {}, top: {},
        console: { info() {}, warn() {}, debug() {} },
        setTimeout: (handler, delay) => { timers.push({ handler, delay }); return timers.length; },
        clearTimeout: id => { if (timers[id - 1]) timers[id - 1].cleared = true; }
    });
    vm.runInContext(guard, context);
    const emit = (type, target) => handlers.filter(item => item[0] === type).forEach(item => item[1]({ type, target }));
    return { window, saved, timers, emit, context };
}

const film = (extra = {}) => ({
    tagName: 'VIDEO', dataset: {}, seeking: false, paused: false, readyState: 2,
    classList: { contains: name => name === 'allplay__video' }, ...extra
});

function venom({ qualities = ['480', '720', '1080'], current = 1080, storage } = {}) {
    const env = frame('https://api.corevia.ws/embed/movie/1', { storage });
    const listeners = [];
    const container = { contains: () => true, querySelectorAll: () => [], addEventListener: (type, handler) => listeners.push([type, handler]) };
    let made = null;
    const changes = [];
    const settings = { qualities, currentQuality: current, changeQuality: value => changes.push(value) };
    env.window.VenomPlayer = { make: options => { made = options; return { cp: { settings }, updateQuality() {} }; } };
    env.window.VenomPlayer.make({ container, ads: { vast: 1 }, stats: ['wss://stats.example'], p2p: { packetSize: 1 } });
    // Media events are watched on the whole frame: the cleaner moves the film out of Venom's container.
    return { ...env, made, changes, settings, listeners };
}

const stall = env => {
    const video = film();
    env.emit('waiting', video);
    // The 2.5 s check of a long stall (the 8 s one would step down by itself).
    const timer = env.timers.filter(item => item.delay === 2500).at(-1);
    if (!timer.cleared) timer.handler();
    env.emit('playing', video);
};

test('Venom starts at its best quality, without ads, upload or telemetry sockets', () => {
    const env = venom();
    assert.ok(env.made.quality > 4320, 'above every rung, which Venom reads as the highest one');
    assert.equal(env.made.ads, null);
    assert.equal(env.made.stats, null);
    assert.equal(env.window.RTCPeerConnection, undefined);
    assert.equal(env.window.webkitRTCPeerConnection, undefined);
});

test('Venom steps down once when the connection does not keep up, never from a quality the viewer chose', () => {
    const env = venom();
    env.emit('play', film());
    env.emit('playing', film());
    stall(env);
    assert.deepEqual(env.changes, [], 'one stall changes nothing');
    stall(env);
    assert.deepEqual(env.changes, [720]);
    assert.equal(env.settings.currentQuality, 720);

    const chosen = venom({ storage: { 'venom.quality': '1080' } });
    chosen.emit('playing', film());
    stall(chosen);
    stall(chosen);
    assert.deepEqual(chosen.changes, []);

    const lowest = venom({ current: 480 });
    lowest.emit('playing', film());
    stall(lowest);
    stall(lowest);
    assert.deepEqual(lowest.changes, [], 'nothing below the lowest');
});

test('a seek, a pause and the hover preview are not stalls; a start that hangs is', () => {
    const env = venom();
    const video = film();
    env.emit('play', video);
    const start = env.timers.at(-1);
    start.handler();
    assert.deepEqual(env.changes, [720], 'twelve seconds without a first frame');

    const calm = venom();
    calm.emit('playing', video);
    const before = calm.timers.length;
    calm.emit('waiting', film({ seeking: true }));
    calm.emit('waiting', film({ dataset: { ghost: 'true' } }));
    assert.equal(calm.timers.length, before);
    calm.emit('waiting', video);
    calm.emit('pause', video);
    assert.equal(calm.timers.at(-1).cleared, true);
});

test('Allplay starts at its best quality and keeps its other settings; a menu choice is kept', () => {
    const url = 'https://kinogomy.stravers.live/?token_movie=a';
    const fresh = frame(url, { storage: { allplay: JSON.stringify({ quality: 480, volume: 0.5 }) } });
    assert.deepEqual(JSON.parse(fresh.saved.get('allplay')), { quality: 2160, volume: 0.5 });
    fresh.emit('click', { closest: selector => (selector === '[data-allplay="quality"]' ? {} : null) });
    assert.equal(fresh.saved.get('movieExtension_qualityChosen'), '1');

    const chosen = frame(url, { storage: { allplay: JSON.stringify({ quality: 480 }), movieExtension_qualityChosen: '1' } });
    assert.equal(JSON.parse(chosen.saved.get('allplay')).quality, 480);

    const slow = frame(url);
    slow.window.player = { options: { quality: [1080, 720, 480] }, quality: 1080 };
    slow.emit('playing', film());
    stall(slow);
    stall(slow);
    assert.equal(slow.window.player.quality, 720);
});

test('Allplay goes back up by its own quality setting, and never from a chosen one', () => {
    const url = 'https://kinogomy.stravers.live/?token_movie=a';
    const slow = storage => {
        const env = frame(url, { storage });
        const levels = [{ height: 360, bitrate: 700_000 }, { height: 536, bitrate: 1_500_000 }, { height: 804, bitrate: 4_000_000 }];
        env.window.player = { options: { quality: [1080, 720, 480] }, quality: 480, hls: { levels, bandwidthEstimate: 8_000_000 } };
        env.emit('playing', film({ readyState: 4, duration: 6000, currentTime: 100 }));
        env.timers.filter(timer => timer.delay === 180_000).at(-1).handler();
        return env.window.player.quality;
    };
    assert.equal(slow({}), 1080, 'the rungs pair up with the stream\'s own heights');
    assert.equal(slow({ movieExtension_qualityChosen: '1' }), 480);
});

test('nothing changes in the same player on an ordinary site', () => {
    const env = frame('https://api.corevia.ws/embed/movie/1', { flag: false });
    assert.equal(typeof env.window.RTCPeerConnection, 'function');
    const library = { make: options => options };
    env.window.VenomPlayer = library;
    assert.equal(env.window.VenomPlayer, library);
});

/** The guard in a real DOM (jsdom), embedded by the extension, at `url`. */
function domFrame(url, { previewBridge = false } = {}) {
    const { JSDOM, VirtualConsole } = require('jsdom');
    const dom = new JSDOM('<!doctype html><body></body>', { url: `${url}${url.includes('?') ? '&' : '?'}santabarbaranoads=1`, virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
    const w = dom.window;
    const context = vm.createContext({
        window: w, document: w.document, URL, Date, Math, Number, Object, JSON, Array, Set, Map, WeakMap, String, Promise,
        self: {}, top: {}, console: { info() {}, warn() {}, debug() {} }, setTimeout, clearTimeout
    });
    // In the manifest provider-preview-bridge runs first and owns the Hls accessor.
    if (previewBridge) vm.runInContext(fs.readFileSync(path.join(root, 'content-scripts/provider-preview-bridge.js'), 'utf8'), context);
    vm.runInContext(guard, context);
    return { w, dom };
}

test('Venom\'s rungs get the stream\'s real heights for the extension\'s menu', () => {
    const { w, dom } = domFrame('https://api.nextembed.ws/embed/kp/452838');
    const listeners = [];
    const settings = { qualities: [720, 480], currentQuality: 720, changeQuality() {} };
    const facade = { cp: { settings }, on: (type, handler) => listeners.push([type, handler]), once() {} };
    w.VenomPlayer = { make: () => facade };
    w.VenomPlayer.make({ container: w.document.body });
    const internal = { source: { hls: { levels: [{ height: 720 }, { height: 720 }, { height: 414 }] } } };
    const tick = () => listeners.filter(([type]) => type === 'timeupdate').forEach(([, handler]) => handler.call(internal));
    tick();
    assert.deepEqual(JSON.parse(w.document.documentElement.dataset.movieExtensionQualityHeights), { 720: 720, 480: 414 });
    // Rungs that already are the heights, or that do not pair up, publish nothing.
    internal.source.hls.levels = [{ height: 720 }, { height: 480 }];
    tick();
    assert.equal(w.document.documentElement.dataset.movieExtensionQualityHeights, undefined);
    internal.source.hls.levels = [{ height: 1080 }, { height: 720 }, { height: 414 }];
    tick();
    assert.equal(w.document.documentElement.dataset.movieExtensionQualityHeights, undefined);
    dom.window.close();
});

test('Cinemar\'s PlayerJS starts at its best quality, lists its qualities and keeps only a pressed one', async () => {
    const make = (url, options) => {
        const { w, dom } = domFrame(url, options);
        class Hls {
            constructor() { this.handlers = {}; this.levels = []; this.autoLevelEnabled = true; this.loadLevel = 0; this.media = null; }
            on(type, handler) { (this.handlers[type] ||= []).push(handler); }
            emit(type) { (this.handlers[type] || []).forEach(handler => handler(type, {})); }
            attachMedia(media) { this.media = media; }
            loadSource() {}
            set currentLevel(value) { this.autoLevelEnabled = value === -1; if (value >= 0) this.loadLevel = value; this.switches = (this.switches || 0) + 1; }
            get currentLevel() { return this.autoLevelEnabled ? -1 : this.loadLevel; }
        }
        Hls.Events = { MANIFEST_PARSED: 'hlsManifestParsed', LEVEL_SWITCHING: 'hlsLevelSwitching', LEVEL_SWITCHED: 'hlsLevelSwitched', DESTROYING: 'hlsDestroying' };
        w.Hls = Hls;
        const start = () => {
            const hls = new w.Hls();
            hls.levels = [240, 360, 480, 720, 1080].map(height => ({ height, bitrate: height * 1000 }));
            hls.attachMedia(w.document.createElement('video'));
            // PlayerJS locks its lowest rung right after the manifest.
            hls.on('hlsManifestParsed', () => { hls.currentLevel = 0; });
            hls.emit('hlsManifestParsed');
            return hls;
        };
        return { w, dom, start };
    };
    const tick = () => new Promise(resolve => setTimeout(resolve, 5));

    const env = make('https://cinemar.cc/embed/28717/+token');
    const hls = env.start();
    await tick();
    assert.equal(hls.loadLevel, 4, 'the highest rung, 1080p');
    const bridge = env.w.document.querySelector('[data-player-quality-source]');
    const options = () => [...bridge.querySelectorAll('[data-quality-option]')];
    assert.deepEqual(options().map(item => item.textContent), ['Автоматически', '1080p', '720p', '480p', '360p', '240p']);
    assert.equal(options().find(item => item.classList.contains('active')).textContent, '1080p');
    options().find(item => item.textContent === '720p').click();
    assert.equal(hls.loadLevel, 3);
    assert.equal(env.w.localStorage.getItem('movieExtension_qualityHeight'), '720');
    // The next load (another dub, a reload) takes the pressed one.
    const again = env.start();
    await tick();
    assert.equal(again.loadLevel, 3);
    options().find(item => item.textContent === 'Автоматически').click();
    assert.equal(again.autoLevelEnabled, true);
    assert.equal(env.w.localStorage.getItem('movieExtension_qualityHeight'), null, 'an automatic choice is not saved');
    env.dom.window.close();

    const bridged = make('https://cinemar.cc/embed/28717/+token', { previewBridge: true });
    const behindBridge = bridged.start();
    await tick();
    assert.equal(behindBridge.loadLevel, 4, 'also behind the Hls accessor of the preview bridge');
    bridged.dom.window.close();

    const other = make('https://kinogomy.stravers.live/?token_movie=a');
    const untouched = other.start();
    await tick();
    assert.equal(untouched.loadLevel, 0, 'other providers keep their own hls.js levels');
    assert.equal(other.w.document.querySelector('[data-player-quality-source]'), null);
    other.dom.window.close();
});

test('PlayerJS steps down at once and goes back up with the next fragments', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { w, dom } = domFrame('https://cinemar.cc/embed/28717/+token');
    try {
        const flushed = [];
        class Hls {
            constructor() { this.handlers = {}; this.autoLevelEnabled = false; this.loadLevel = 0; this.bandwidthEstimate = 2_000_000; }
            on(type, handler) { (this.handlers[type] ||= []).push(handler); }
            attachMedia(media) { this.media = media; }
            set currentLevel(value) { this.loadLevel = value; flushed.push(value); }
        }
        w.Hls = Hls;
        const hls = new w.Hls();
        hls.levels = [480, 720, 1080].map(height => ({ height, bitrate: height * 5000 }));
        const video = w.document.body.appendChild(w.document.createElement('video'));
        Object.defineProperties(video, {
            paused: { value: false }, readyState: { value: 4, writable: true }, duration: { value: 6000 }, currentTime: { value: 10 }
        });
        const emit = type => video.dispatchEvent(new w.Event(type));
        hls.attachMedia(video);
        hls.handlers.hlsManifestParsed.forEach(handler => handler());
        mock.timers.tick(0);
        emit('playing');
        video.readyState = 2; emit('waiting'); mock.timers.tick(9000);
        assert.deepEqual(flushed, [2, 1], 'the best one, then one step down without waiting for the buffer');
        video.readyState = 4; emit('playing');
        mock.timers.tick(180_000);
        assert.equal(hls.loadLevel, 1, 'the connection carries no more');
        hls.bandwidthEstimate = 9_000_000;
        mock.timers.tick(60_000);
        assert.equal(hls.loadLevel, 2);
        assert.deepEqual(flushed, [2, 1], 'nothing loaded is thrown away on the way up');
        const active = w.document.querySelector('[data-quality-option].active');
        assert.equal(active.textContent, '1080p');
    } finally {
        dom.window.close();
        mock.timers.reset();
    }
});

/** A Venom frame on a fake clock: the ladder from a step down to giving the source up. */
function clockedVenom({ qualities = ['480', '720', '1080'], current = 1080, storage = {}, engine = null } = {}) {
    let now = 0; let seq = 0;
    const timers = new Map();
    const advance = ms => {
        const end = now + ms;
        for (;;) {
            let next = null;
            for (const [id, timer] of timers) if (timer.at <= end && (!next || timer.at < next[1].at)) next = [id, timer];
            if (!next) break;
            timers.delete(next[0]); now = next[1].at; next[1].fn();
        }
        now = end;
    };
    const handlers = [];
    const dispatched = [];
    const document = {
        referrer: '', body: null, hidden: false,
        addEventListener: (type, handler) => handlers.push([type, handler]),
        dispatchEvent: event => { dispatched.push([now, event.type]); return true; }
    };
    const location = Object.assign(new URL('https://api.corevia.ws/embed/movie/1?santabarbaranoads=1'), { ancestorOrigins: [] });
    const saved = new Map(Object.entries(storage));
    const localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, String(value)) };
    for (const key of saved.keys()) Object.defineProperty(localStorage, key, { enumerable: true, configurable: true, value: saved.get(key) });
    const window = { location, localStorage, document, history: { replaceState() {} }, RTCPeerConnection: class {}, webkitRTCPeerConnection: class {} };
    const context = vm.createContext({
        window, document, URL, Math, Number, Object, JSON, Array, Event, self: {}, top: {},
        Date: { now: () => now }, performance: { now: () => now }, console: { info() {}, warn() {}, debug() {} },
        setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + (ms || 0), fn }); return id; },
        clearTimeout: id => timers.delete(id)
    });
    vm.runInContext(guard, context);
    const changes = [];
    const settings = { qualities, currentQuality: current, changeQuality: value => changes.push([now, value]) };
    const once = (type, handler) => { if (engine) handler.call({ source: engine }); };
    window.VenomPlayer = { make: () => ({ cp: { settings }, updateQuality() {}, once }) };
    // Venom's container no longer holds the film: player-cleaner wrapped it.
    window.VenomPlayer.make({ container: { contains: () => false } });
    const video = film({ readyState: 4, ended: false, closest: selector => (selector === '.native-player-wrapper' ? {} : null) });
    const emit = type => handlers.filter(item => item[0] === type).forEach(item => item[1]({ type, target: video }));
    return { video, emit, advance, changes, dispatched, document, settings, at: () => now };
}

test('in a frame an endless stall steps down, then gives the source up at the lowest quality', () => {
    const env = clockedVenom();
    env.emit('play'); env.emit('playing'); env.advance(30_000);
    env.video.readyState = 2; env.emit('waiting');
    env.advance(300_000);
    assert.deepEqual(env.changes, [[38_000, 720], [46_000, 480]], 'the film in the cleaner\'s wrapper steps down every 8 s');
    assert.deepEqual(env.dispatched, [[66_000, 'movie-extension-playback-stalled']], 'then 20 s at the lowest one, once');
});

test('in a frame the quality comes back up once the film has played three minutes without a stop', () => {
    let speed = 2_000; // kbit/s, as dash.js counts it
    const bitrates = { 480: 1_500_000, 720: 3_000_000, 1080: 6_000_000 };
    const dash = {
        getBitrateInfoListFor: () => Object.entries(bitrates).map(([height, bitrate]) => ({ height: Number(height), bitrate })),
        getAverageThroughput: () => speed
    };
    const env = clockedVenom({ engine: { dash } });
    Object.assign(env.video, { duration: 7200, currentTime: 60 });
    const stop = ms => { env.video.readyState = 2; env.emit('waiting'); env.advance(ms); env.video.readyState = 4; env.emit('playing'); };
    const changed = () => env.changes.splice(0).map(([, height]) => height);
    env.emit('play'); env.emit('playing');
    stop(25_000);
    assert.deepEqual(changed(), [720, 480], 'down to the lowest one');

    env.advance(180_000);
    assert.deepEqual(changed(), [], '2 Mbit/s do not carry 3');
    speed = 5_000;
    env.advance(30_000); env.video.paused = true; env.emit('pause');
    env.advance(600_000); env.video.paused = false; env.emit('playing');
    env.advance(29_000);
    assert.deepEqual(changed(), [], 'the viewer\'s pause does not count as smooth playing');
    env.advance(1_000);
    assert.deepEqual(changed(), [720], 'asked again a minute later, 1080p needs more');
    speed = 9_000;
    env.advance(180_000);
    assert.deepEqual(changed(), [1080]);
    stop(9_000);
    assert.deepEqual(changed(), [720], 'above the lowest one a long stop steps down again instead of giving the source up');
    assert.deepEqual(env.dispatched, []);
    env.advance(400_000);
    assert.deepEqual(changed(), [], '1080p has failed twice');
    env.emit('loadstart'); env.emit('playing');
    env.advance(180_000);
    assert.deepEqual(changed(), [1080], 'another episode has its own count');

    env.settings.currentQuality = 720; env.video.currentTime = 7100;
    env.advance(600_000);
    assert.deepEqual(changed(), [], 'the last minutes are left alone');
});

test('in a frame a quality the viewer chose is not changed, and the same stall gives up after 20 s', () => {
    const env = clockedVenom({ storage: { 'venom.quality': '1080' } });
    env.emit('playing'); env.advance(5000);
    env.video.readyState = 2; env.emit('waiting');
    env.advance(60_000);
    assert.deepEqual(env.changes, []);
    assert.deepEqual(env.dispatched.map(([time]) => time), [25_000]);
});

test('in a frame a pause, a seek or a hidden page never gives the source up', () => {
    const paused = clockedVenom({ current: 480 });
    paused.emit('playing'); paused.video.readyState = 2; paused.emit('waiting'); paused.advance(5000);
    paused.video.paused = true; paused.emit('pause'); paused.advance(120_000);
    assert.deepEqual(paused.dispatched, []);

    const seeking = clockedVenom({ current: 480 });
    seeking.emit('playing'); seeking.video.readyState = 2; seeking.video.seeking = true; seeking.emit('seeking'); seeking.emit('waiting');
    seeking.advance(120_000);
    assert.deepEqual(seeking.dispatched, []);

    const hidden = clockedVenom({ current: 480 });
    hidden.emit('playing'); hidden.document.hidden = true; hidden.video.readyState = 2; hidden.emit('waiting');
    hidden.advance(120_000);
    assert.deepEqual(hidden.dispatched, []);
});

test('in a frame many short stalls at the lowest quality give the source up', () => {
    const env = clockedVenom({ current: 480 });
    env.emit('playing');
    for (let i = 0; i < 30 && !env.dispatched.length; i += 1) {
        env.advance(8000); env.video.readyState = 2; env.emit('waiting'); env.advance(2000); env.video.readyState = 4; env.emit('playing');
    }
    assert.equal(env.dispatched.length, 1);
    assert.ok(env.at() <= 120_000, `2 s of every 10 s stopped (${env.at()} ms)`);
});
