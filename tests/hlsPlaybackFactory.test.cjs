const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const factorySource = fs.readFileSync(
    path.join(__dirname, '../src/shared/services/player/HlsPlaybackFactory.js'),
    'utf8'
);

const storage = new Map();
const localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key)
};
const context = vm.createContext({ console, setTimeout, clearTimeout, CustomEvent, EventTarget, localStorage, URL });
for (const file of ['UrlPolicy.js', 'HlsPolicyLoader.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/shared/services/player/', file), 'utf8'), context);
}
vm.runInContext(factorySource, context);
const factory = context.HlsPlaybackFactory;
assert.ok(factory, 'HlsPlaybackFactory must be exported');

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

class FakeHls {
    static Events = { ERROR: 'hlsError', DESTROYING: 'hlsDestroying', MANIFEST_PARSED: 'hlsManifestParsed', FRAG_LOADED: 'hlsFragLoaded' };
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError', OTHER_ERROR: 'otherError' };
    static isSupported() { return true; }
    constructor(config) {
        this.config = config;
        this.listeners = new Map();
        this.calls = [];
        FakeHls.last = this;
    }
    on(event, handler) {
        if (!this.listeners.has(event)) this.listeners.set(event, []);
        this.listeners.get(event).push(handler);
    }
    emit(event, data) {
        (this.listeners.get(event) || []).forEach(handler => handler(event, data));
    }
    loadSource(url) { this.calls.push(['loadSource', url]); }
    attachMedia() { this.calls.push(['attachMedia']); }
    startLoad(position) { this.calls.push(['startLoad', position]); }
    stopLoad() { this.calls.push(['stopLoad']); }
    recoverMediaError() { this.calls.push(['recoverMediaError']); }
    swapAudioCodec() { this.calls.push(['swapAudioCodec']); }
    destroy() { this.emit(FakeHls.Events.DESTROYING); this.calls.push(['destroy']); }
    count(name) { return this.calls.filter(call => call[0] === name).length; }
}

const networkError = (details, fatal = true, code = 0) => ({
    type: FakeHls.ErrorTypes.NETWORK_ERROR,
    details,
    fatal,
    response: code ? { code } : undefined
});
const mediaError = () => ({ type: FakeHls.ErrorTypes.MEDIA_ERROR, details: 'bufferStalledError', fatal: true });

function setup(options = {}) {
    const video = new EventTarget();
    const events = [];
    video.addEventListener(factory.HLS_FATAL_EVENT, event => events.push(['fatal', event.detail]));
    video.addEventListener(factory.HLS_RETRY_EVENT, event => events.push(['retry', event.detail]));
    const fatals = [];
    const retries = [];
    const hls = factory.create(video, 'https://cdn.test/master.m3u8', {
        Hls: FakeHls,
        retryBaseDelayMs: 2,
        onFatal: info => { fatals.push(info.reason); return options.handled === true; },
        onRetryScheduled: info => retries.push(info.delaySeconds),
        ...options
    });
    return { video, hls, events, fatals, retries };
}

(async () => {
    // Defaults and load order.
    {
        const { hls } = setup();
        assert.equal(hls.config.enableWorker, true, 'workers stay enabled by default');
        assert.deepEqual(hls.calls.map(call => call[0]), ['loadSource', 'attachMedia']);
        const attachFirst = setup({ attachFirst: true }).hls;
        assert.deepEqual(attachFirst.calls.map(call => call[0]), ['attachMedia', 'loadSource']);
        assert.equal(factory.create(new EventTarget(), 'x', { Hls: { isSupported: () => false } }), null,
            'unsupported hls.js must return null so callers can use native HLS');
    }

    // Expired / forbidden manifest fails immediately (no pointless retries).
    {
        const { hls, fatals, events, retries } = setup();
        hls.emit('hlsError', networkError('manifestLoadError', true, 403));
        assert.deepEqual(fatals, ['source-rejected']);
        assert.equal(retries.length, 0);
        assert.equal(events.filter(event => event[0] === 'fatal').length, 1, 'unhandled fatal must be dispatched on the video');
    }

    // A handled fatal (source fallback) must not be re-reported to outer watchers.
    {
        const { hls, fatals, events } = setup({ handled: true });
        hls.emit('hlsError', networkError('manifestLoadError', true, 404));
        assert.deepEqual(fatals, ['source-rejected']);
        assert.equal(events.filter(event => event[0] === 'fatal').length, 0);
    }

    // Bounded network recovery: backoff retries, then a single fatal.
    {
        const { hls, fatals, retries, events } = setup({ maxNetworkRetries: 2 });
        hls.emit('hlsError', networkError('fragLoadError'));
        assert.deepEqual(retries, [1]);
        assert.equal(events.filter(event => event[0] === 'retry').length, 1, 'retries extend lifecycle timeouts');
        await delay(10);
        assert.equal(hls.count('startLoad'), 1, 'fragment errors resume loading');
        assert.deepEqual(hls.calls.find(call => call[0] === 'startLoad'), ['startLoad', -1]);
        hls.emit('hlsError', networkError('fragLoadError'));
        assert.deepEqual(retries, [1, 2]);
        await delay(15);
        hls.emit('hlsError', networkError('fragLoadError'));
        assert.deepEqual(fatals, ['network-retries-exhausted']);
        hls.emit('hlsError', networkError('fragLoadError'));
        assert.equal(fatals.length, 1, 'a failed stream reports fatal once');
    }

    // Manifest timeouts reload the manifest (startLoad alone would not).
    {
        const { hls } = setup();
        hls.emit('hlsError', networkError('manifestLoadTimeOut'));
        await delay(10);
        assert.equal(hls.count('loadSource'), 2);
        assert.equal(hls.count('startLoad'), 0);
    }

    // Non-fatal errors are left to hls.js under the bounded policy.
    {
        const { hls, retries, fatals } = setup();
        hls.emit('hlsError', networkError('fragLoadError', false, 503));
        assert.equal(retries.length, 0);
        assert.equal(fatals.length, 0);
    }

    // Persistent (torrent) policy: never gives up on the network; 5xx retries even when non-fatal.
    {
        const { hls, fatals, retries } = setup({ policy: 'persistent', maxNetworkRetries: 1 });
        for (let attempt = 0; attempt < 5; attempt += 1) {
            hls.emit('hlsError', networkError('fragLoadError', attempt % 2 === 0, 503));
            await delay(20);
        }
        assert.equal(fatals.length, 0, 'torrent streams keep retrying while buffering');
        assert.equal(retries.length, 5);
        assert.deepEqual(retries.slice(0, 4), [1, 2, 4, 8], 'backoff is capped at 8 units');
    }

    // Media errors: recover twice, swap audio codec once, then fail.
    {
        const { hls, fatals } = setup();
        hls.emit('hlsError', mediaError());
        hls.emit('hlsError', mediaError());
        assert.equal(hls.count('recoverMediaError'), 2);
        hls.emit('hlsError', mediaError());
        assert.equal(hls.count('swapAudioCodec'), 1);
        assert.equal(hls.count('recoverMediaError'), 3);
        hls.emit('hlsError', mediaError());
        assert.deepEqual(fatals, ['media-recovery-exhausted']);
    }

    // Playback resets the budget and reports recovery.
    {
        let recovered = 0;
        const { hls, video, fatals } = setup({ maxNetworkRetries: 1, onRecovered: () => { recovered += 1; } });
        hls.emit('hlsError', networkError('fragLoadError'));
        await delay(10);
        video.dispatchEvent(new Event('playing'));
        assert.equal(recovered, 1);
        hls.emit('hlsError', networkError('fragLoadError'));
        assert.equal(fatals.length, 0, 'retry budget restarts after playback resumes');
    }

    // Destroy cancels a pending retry; stale players ignore errors.
    {
        const { hls } = setup();
        hls.emit('hlsError', networkError('fragLoadError'));
        hls.destroy();
        await delay(10);
        assert.equal(hls.count('startLoad'), 0, 'destroyed instance must not resume loading');

        let current = true;
        const stale = setup({ isCurrent: () => current });
        current = false;
        stale.hls.emit('hlsError', networkError('manifestLoadError', true, 403));
        assert.equal(stale.fatals.length, 0, 'a replaced player must not report errors');
    }

    // Quality/buffer defaults; caller config still wins.
    {
        storage.clear();
        const { hls } = setup();
        assert.equal(hls.config.capLevelToPlayerSize, false, 'the best rendition plays whatever the player size');
        assert.equal(hls.config.capLevelOnFPSDrop, true, 'a computer that loses frames steps down');
        assert.equal(hls.config.backBufferLength, 300, 'played-back buffer is bounded to five minutes');
        assert.equal(hls.config.maxBufferLength, 60);
        assert.equal(hls.config.maxMaxBufferLength, 240);
        assert.ok(hls.config.maxBufferSize * 8 <= 150e6 * 8, 'inside Chrome\'s media memory');
        assert.equal(hls.config.abrEwmaDefaultEstimate, undefined, 'no estimate without a measurement');
        assert.equal(hls.config.testBandwidth, undefined, 'without one hls.js still measures first');
        const overridden = setup({ config: { capLevelToPlayerSize: true, backBufferLength: 10 } }).hls;
        assert.equal(overridden.config.capLevelToPlayerSize, true);
        assert.equal(overridden.config.backBufferLength, 10);
    }

    // Bandwidth memory: provider streams persist and reuse the measured estimate.
    {
        storage.clear();
        const first = setup().hls;
        first.bandwidthEstimate = 500_000;
        first.destroy();
        assert.equal(storage.size, 0, 'nothing is stored before a fragment was actually measured');

        const measured = setup().hls;
        measured.bandwidthEstimate = 12_000_000;
        measured.emit('hlsFragLoaded');
        measured.destroy();
        const saved = JSON.parse(storage.get(factory.BANDWIDTH_STORAGE_KEY));
        assert.equal(saved.bps, 12_000_000);

        const next = setup().hls;
        assert.equal(next.config.abrEwmaDefaultEstimate, 12_000_000, 'the next stream starts from the last estimate');
        assert.equal(next.config.testBandwidth, false, 'and at that quality, without a low test fragment');

        storage.set(factory.BANDWIDTH_STORAGE_KEY, JSON.stringify({ bps: 12_000_000, measuredAt: Date.now() - 8 * 24 * 3600 * 1000 }));
        assert.equal(setup().hls.config.abrEwmaDefaultEstimate, undefined, 'stale estimates are ignored');

        storage.set(factory.BANDWIDTH_STORAGE_KEY, 'not-json');
        assert.equal(setup().hls.config.abrEwmaDefaultEstimate, undefined, 'corrupt storage is ignored');

        storage.clear();
        const absurd = setup().hls;
        absurd.bandwidthEstimate = 5e9;
        absurd.emit('hlsFragLoaded');
        absurd.destroy();
        assert.equal(storage.size, 0, 'implausible estimates are not stored');
    }

    // Local torrent throughput must not skew remote provider estimates.
    {
        storage.clear();
        const torrent = setup({ policy: 'persistent' }).hls;
        torrent.bandwidthEstimate = 150_000_000;
        torrent.emit('hlsFragLoaded');
        torrent.destroy();
        assert.equal(storage.size, 0, 'torrent sessions do not persist bandwidth');
        storage.set(factory.BANDWIDTH_STORAGE_KEY, JSON.stringify({ bps: 9_000_000, measuredAt: Date.now() }));
        assert.equal(setup({ policy: 'persistent' }).hls.config.abrEwmaDefaultEstimate, undefined,
            'torrent sessions do not consume the provider estimate');
    }

    // Qualities that are separate streams: hls.js cannot step down between them. The ladder
    // runs on a fake clock: a step down first, the source given up only at the lowest one.
    {
        const clock = (() => {
            let now = 0; let seq = 0; const timers = new Map();
            return {
                now: () => now,
                setTimeout(fn, ms) { const id = ++seq; timers.set(id, { at: now + (ms || 0), fn }); return id; },
                clearTimeout(id) { timers.delete(id); },
                advance(ms) {
                    const end = now + ms;
                    for (;;) {
                        let next = null;
                        for (const [id, timer] of timers) if (timer.at <= end && (!next || timer.at < next[1].at)) next = [id, timer];
                        if (!next) break;
                        timers.delete(next[0]); now = next[1].at; next[1].fn();
                    }
                    now = end;
                },
                pending: () => timers.size
            };
        })();
        const doc = new EventTarget();
        doc.hidden = false;
        const clocked = vm.createContext({ console, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
            Date: { now: clock.now }, document: doc, CustomEvent, EventTarget, localStorage, URL });
        vm.runInContext(factorySource, clocked);
        const ladder = clocked.HlsPlaybackFactory;
        class Film extends EventTarget {
            constructor() { super(); Object.assign(this, { paused: false, seeking: false, ended: false, readyState: 4, duration: 6000, currentTime: 60 }); }
            fire(type) { this.dispatchEvent(new Event(type)); }
            stop() { this.readyState = 2; this.fire('waiting'); }
            go() { this.readyState = 4; this.fire('playing'); }
        }
        const watch = ({ rungs = 0, started, onSmooth } = {}) => {
            const film = new Film();
            const log = { steps: [], stuck: [] };
            let left = rungs;
            const dispose = ladder.watchStalls(film, () => {
                if (left <= 0) return false;
                left -= 1;
                log.steps.push(clock.now());
                return true;
            }, { onStuck: ({ reason }) => log.stuck.push([clock.now(), reason]), onSmooth, started });
            const t0 = clock.now();
            const at = () => clock.now() - t0;
            return { film, log, dispose, at, t0 };
        };

        // One stall is bad luck; a seek and the time before the first frame are not stalls.
        {
            const { film, log, dispose } = watch({ rungs: 3 });
            film.stop();
            clock.advance(30_000);
            assert.deepEqual(log.steps, [], 'loading before the first frame is not a stall');
            film.go();
            film.stop(); clock.advance(4000); film.go();
            assert.equal(log.steps.length, 0, 'one stall is bad luck');
            film.seeking = true; film.stop(); clock.advance(10_000); film.seeking = false; film.go();
            assert.equal(log.steps.length, 0, 'a seek is not a stall');
            clock.advance(20_000);
            film.stop(); clock.advance(4000); film.go();
            assert.equal(log.steps.length, 1, 'the second long one is a connection that does not keep up');
            dispose();
            assert.equal(clock.pending(), 0, 'stopping leaves no timer');
        }
        // A start that takes too long steps down; it is the start lifecycle's job to give up.
        {
            const { film, log, dispose } = watch({ rungs: 0 });
            film.readyState = 1; film.fire('play');
            clock.advance(60_000);
            assert.deepEqual(log.stuck, [], 'never given up before the first frame');
            dispose();
            const slow = watch({ rungs: 1 });
            slow.film.readyState = 1; slow.film.fire('play'); clock.advance(13_000);
            assert.equal(slow.log.steps.length, 1, 'so is a start that takes too long');
            slow.dispose();
        }
        // An endless stall: steps down every 8 s, then gives up 20 s after the last step.
        {
            const { film, log, dispose, t0 } = watch({ rungs: 2 });
            film.fire('play'); film.go(); clock.advance(30_000);
            film.stop(); clock.advance(300_000);
            assert.deepEqual(log.steps.map(time => time - t0), [38_000, 46_000]);
            assert.deepEqual(log.stuck.map(([time, reason]) => [time - t0, reason]), [[66_000, 'stall']]);
            dispose();
        }
        // Without lower qualities the same stall gives up after 20 s; never twice.
        {
            const { film, log, dispose, t0 } = watch({ rungs: 0 });
            film.go(); clock.advance(10_000);
            film.stop(); clock.advance(60_000); film.go(); film.stop(); clock.advance(60_000);
            assert.deepEqual(log.stuck.map(([time]) => time - t0), [30_000]);
            dispose();
        }
        // Many short stalls: 2 s every 10 s steps down on the stopped share, then gives up at the floor.
        {
            const { film, log, dispose, at } = watch({ rungs: 1 });
            film.go();
            for (let i = 0; i < 30 && !log.stuck.length; i += 1) { clock.advance(8000); film.stop(); clock.advance(2000); film.go(); }
            assert.equal(log.steps.length, 1, 'one step down');
            assert.equal(log.stuck.length, 1, 'then given up');
            assert.equal(log.stuck[0][1], 'share');
            assert.ok(at() <= 200_000, `within about three minutes (${at()} ms)`);
            dispose();
        }
        // The viewer's pause, a hidden page and a watcher without onStuck never give up.
        {
            const paused = watch({ rungs: 0 });
            paused.film.go(); paused.film.stop(); clock.advance(5000);
            paused.film.paused = true; paused.film.fire('pause'); clock.advance(120_000);
            assert.deepEqual(paused.log.stuck, [], 'paused by the viewer');
            paused.dispose();

            const unseen = watch({ rungs: 0 });
            unseen.film.go(); unseen.film.stop(); clock.advance(5000);
            doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'));
            clock.advance(120_000);
            assert.deepEqual(unseen.log.stuck, [], 'hidden page');
            doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'));
            clock.advance(21_000);
            assert.equal(unseen.log.stuck.length, 1, 'the stop counts again once the page is seen, from that moment');
            unseen.dispose();

            const film = new Film();
            let steps = 0;
            const plain = ladder.watchStalls(film, () => { steps += 1; });
            film.go(); film.stop(); clock.advance(300_000);
            assert.ok(steps >= 2, 'an old caller still gets its step downs');
            plain();
        }
        // A watcher built mid-film (a lower quality of the same film) counts a stop already under way.
        {
            const film = new Film();
            film.readyState = 0;
            const stuck = [];
            const start = clock.now();
            const stop = ladder.watchStalls(film, () => false, { started: true, onStuck: () => stuck.push(clock.now() - start) });
            clock.advance(25_000);
            assert.deepEqual(stuck, [20_000]);
            stop();
        }
        // The way back up: a better quality is offered after three minutes without a stop.
        {
            const asked = [];
            const answers = [false, true];
            const { film, dispose, at } = watch({ rungs: 1, onSmooth: () => { asked.push(at()); return answers.shift(); } });
            clock.advance(200_000);
            assert.deepEqual(asked, [], 'nothing before the first frame');
            film.go(); clock.advance(100_000);
            film.stop(); clock.advance(100); film.go(); clock.advance(70_000);
            film.stop(); clock.advance(1000); film.go(); clock.advance(100_000);
            assert.deepEqual(asked, [], 'a real stop starts the time again');
            film.paused = true; film.fire('pause'); clock.advance(600_000);
            film.paused = false; film.go(); clock.advance(79_000);
            assert.deepEqual(asked, [], 'a pause does not count as play');
            clock.advance(2000);
            assert.equal(asked.length, 1, 'and does not take the played time away');
            clock.advance(58_000);
            assert.equal(asked.length, 1);
            clock.advance(2000);
            assert.equal(asked.length, 2, 'refused, it is offered again a minute later');
            clock.advance(600_000);
            assert.equal(asked.length, 2, 'taken, it is the next watcher\'s turn');
            dispose();
            assert.equal(clock.pending(), 0);

            const unseen = [];
            const away = watch({ onSmooth: () => { unseen.push(1); return false; } });
            away.film.go(); clock.advance(100_000);
            doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'));
            clock.advance(600_000);
            assert.deepEqual(unseen, [], 'stops of a hidden page are not seen, so its time proves nothing');
            doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'));
            clock.advance(81_000);
            assert.equal(unseen.length, 1);
            away.dispose();

            const ending = [];
            const late = watch({ onSmooth: () => { ending.push(1); return false; } });
            late.film.currentTime = 5900;
            late.film.go(); clock.advance(600_000);
            assert.deepEqual(ending, [], 'the last minutes stay as they are');
            late.dispose();
        }
    }

    // Which stream: down to the next one, up to the best the measured connection holds.
    {
        const streams = [{ height: 1080 }, { height: 720 }, { height: 480 }, { height: 360 }];
        const [best, middle, low] = streams;
        const failures = new Map();
        assert.equal(factory.lowerStream(streams, best, failures), middle);
        assert.equal(factory.lowerStream(streams, streams[3], failures), null, 'nothing below the lowest');
        const { hls } = setup();
        const loaded = (bytes, type = 'main') => hls.emit('hlsFragLoaded', { frag: { type, duration: 10, stats: { loaded: bytes } } });
        hls.bandwidthEstimate = 50_000_000;
        assert.equal(factory.betterStream(streams, low, new Map(), hls), null, 'nothing is known of the stream yet');
        // 480p at 1.2 Mbit/s: 720p is about 2.7 and 1080p about 6.1, with a third to spare.
        loaded(1_500_000);
        loaded(9_000_000, 'audio');
        assert.equal(factory.betterStream(streams, low, new Map(), hls), best);
        hls.bandwidthEstimate = 5_000_000;
        assert.equal(factory.betterStream(streams, low, new Map(), hls), middle);
        hls.bandwidthEstimate = 3_000_000;
        assert.equal(factory.betterStream(streams, low, new Map(), hls), null, 'a connection that only just holds this one');
        hls.bandwidthEstimate = 50_000_000;
        assert.equal(factory.betterStream(streams, low, failures, hls), best, 'one failure may be bad luck');
        factory.lowerStream(streams, best, failures);
        assert.equal(factory.betterStream(streams, low, failures, hls), middle, 'the second one is not');
        assert.equal(factory.betterStream(streams, best, new Map(), hls), null, 'nothing above the best');
        assert.equal(factory.betterStream(streams, low, new Map(), null), null);
        hls.destroy();
    }

    console.log('✅ HlsPlaybackFactory recovery tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
