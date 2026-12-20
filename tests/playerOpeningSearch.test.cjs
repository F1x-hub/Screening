const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const Openings = require('../src/shared/services/player/PlayerOpeningSearch.js');
const SkipSegmentsService = require('../src/shared/services/player/SkipSegmentsService.js');

const WIDTH = 128;
const HEIGHT = 72;

/** One shot: blocks of light of its own, with the small noise of another encode. */
function picture(seed, noise = 0) {
    let state = seed * 2654435761 % 4294967296 || 1;
    const random = () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
    const blocks = Array.from({ length: 17 * 8 }, () => 30 + random() * 190);
    const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
        const value = blocks[Math.floor(y / 9) * 17 + Math.floor(x * 17 / WIDTH)] + (noise ? ((x * 7 + y * 13) % (noise * 2)) - noise : 0);
        data.set([value, value, value, 255], (y * WIDTH + x) * 4);
    }
    return data;
}

const printOf = (seed, noise) => Openings.framePrint(picture(seed, noise), WIDTH);

/**
 * The beginning of an episode by what it shows: `[[seconds, first shot], …]`, a new shot every
 * two seconds. The same first shot in two episodes is the same footage.
 */
function episode(parts, noise = 0) {
    const shots = [];
    for (const [seconds, first] of parts) for (let at = 0; at < seconds; at += 1) shots.push(first === null ? null : first + Math.floor(at / 2));
    const prints = new Map();
    return time => {
        const shot = shots[Math.floor(time)] ?? null;
        if (shot === null) return null;
        if (!prints.has(shot)) prints.set(shot, printOf(shot, noise));
        return prints.get(shot);
    };
}

const reference = (number, at, seconds, intro = null) => ({
    episode: number, intro,
    samples: Array.from({ length: seconds }, (_, time) => ({ time, print: at(time) })).filter(({ time }) => !intro || (time >= intro.start && time <= intro.end))
});

/** The search as the player runs it: the film read every second, three moments ahead of it for each. */
function play(search, at, { from = 0, seconds = 600 } = {}) {
    const told = [];
    for (let position = from; position < from + seconds && !search.settled; position += 1) {
        const read = time => {
            search.add(time, at(time));
            const found = search.evaluate(position);
            if (found) told.push({ position, ...found });
        };
        if (position <= search.window && !search.has(position)) read(position);
        for (let step = 0; step < 3 && !search.settled; step += 1) {
            const time = search.next(position);
            if (time !== null) read(time);
        }
    }
    return told;
}

// Adverts cut into the picture: the second episode has its opening 18 s later than the first.
const FIRST = [[130, 1000], [32, 5000], [300, 2000]];
const SECOND = [[148, 3000], [32, 5000], [300, 4000]];

test('a print is the same for another encode of a picture, far for another one and none for a fade', () => {
    assert.ok(Openings.bitsApart(printOf(1), printOf(1, 6)) <= 12);
    assert.ok(Openings.bitsApart(printOf(1), printOf(2)) > 40);
    assert.equal(Openings.framePrint(new Uint8ClampedArray(WIDTH * HEIGHT * 4), WIDTH), null);
    assert.equal(Openings.framePrint(new Uint8ClampedArray(64), 4), null);
    const samples = [{ time: 0, print: printOf(1) }, { time: 3, print: null }, { time: 12.34, print: printOf(2) }];
    assert.deepEqual(Openings.unpackPrints(Openings.packPrints(samples)), [{ time: 0, print: printOf(1) }, { time: 12.3, print: printOf(2) }]);
    assert.deepEqual(Openings.unpackPrints('not base64!'), []);
});

test('the opening is the stretch another episode shows too, at its own place in each', () => {
    const search = new Openings.OpeningSearch({ duration: 700, references: [reference(1, episode(FIRST), 320)] });
    const told = play(search, episode(SECOND, 6));
    assert.ok(told.length >= 1);
    assert.ok(told[0].position < 110, `known well before 148 s, at ${told[0].position}`);
    for (const { start, end } of told) {
        assert.ok(Math.abs(start - 148) <= 1, `from ${start}`);
        assert.ok(Math.abs(end - 180) <= 1.5, `to ${end}`);
    }
    const last = told.at(-1);
    assert.equal(last.final, true, 'once the whole beginning is read nothing can change it');
    assert.equal(last.other.episode, 1);
    assert.ok(Math.abs(last.other.start - 130) <= 1 && Math.abs(last.other.end - 162) <= 1.5, 'and where it is in the first episode');
    assert.equal(search.next(300), null, 'nothing is read after that');
});

test('a shorter repeated stretch, the same advert, gives way to the opening', () => {
    const first = episode([[20, 1000], [16, 7000], [94, 1100], [32, 5000], [300, 2000]]);
    const second = episode([[60, 3000], [16, 7000], [72, 3100], [32, 5000], [300, 4000]]);
    const told = play(new Openings.OpeningSearch({ duration: 700, references: [reference(1, first, 630)] }), second);
    assert.ok(Math.abs(told.at(-1).start - 148) <= 1, `the longest one wins, got ${told.at(-1).start}`);
    assert.equal(told.at(-1).final, true);
});

test('an opening of quick cuts: few frames fit, so the place they point at is read closely', () => {
    // Sixteen seconds in which the two readings meet in the same shot about every second time
    // (by half seconds); of the moments read every other second only two do.
    const meets = new Set([0, 1, 5, 6, 11, 12, 13, 17, 21, 22, 25, 26, 27, 30, 31]);
    const quick = (from, own) => {
        const around = episode([[600, own]]);
        return time => {
            const slot = Math.round((time - from) * 2);
            if (slot < 0 || slot > 31) return around(time);
            return printOf(meets.has(slot) ? 5000 + slot : own + 900 + slot);
        };
    };
    const first = quick(130, 1000);
    const samples = Array.from({ length: 640 }, (_, index) => ({ time: index / 2, print: first(index / 2) }));
    const search = new Openings.OpeningSearch({ duration: 700, references: [{ episode: 1, intro: null, samples }] });
    const told = play(search, quick(148, 3000));
    assert.ok(told.length && told[0].position < 110, `known well before 148 s, at ${told[0]?.position}`);
    assert.ok(Math.abs(told[0].start - 148) <= 1 && Math.abs(told[0].end - 163.5) <= 1, `${told[0].start}–${told[0].end}`);
});

test('a known opening is recognised by a part of it and placed by its own edges', () => {
    const known = reference(1, episode(FIRST), 320, { start: 130, end: 162 });
    const search = new Openings.OpeningSearch({ duration: 700, references: [known] });
    // Opened in the middle of the opening: its first part is never seen.
    const told = play(search, episode(SECOND), { from: 155 });
    assert.equal(told.length, 1);
    assert.deepEqual([told[0].start, told[0].end, told[0].final, told[0].other], [148, 180, true, null]);
    assert.equal(search.settled, true);
});

/** A source that refuses a second video: only the film's own frames, twice a second. */
function watch(search, at, from, to) {
    const told = [];
    for (let time = from; time < to; time += 0.5) {
        search.add(time, at(time));
        const found = search.evaluate(time);
        if (found) told.push({ position: time, ...found });
    }
    return told;
}

test('read from the film alone, a known opening is recognised in its first seconds', () => {
    const known = reference(1, episode(FIRST), 320, { start: 130, end: 162 });
    const told = watch(new Openings.OpeningSearch({ duration: 700, references: [known] }), episode(SECOND), 100, 300);
    assert.equal(told.length, 1);
    assert.deepEqual([told[0].start, told[0].end, told[0].final], [148, 180, true]);
    assert.ok(told[0].position <= 153, `known at ${told[0].position}`);
});

test('read from the film alone, the second episode has the length of its opening from the database', () => {
    const search = expected => new Openings.OpeningSearch({ duration: 700, references: [reference(1, episode(FIRST), 320)], expected });
    const expected = { length: 30, from: 110, to: 160 };
    const told = watch(search(expected), episode(SECOND), 100, 300);
    assert.deepEqual([told[0].start, told[0].end, told[0].final, told[0].other], [148, 178, false, null]);
    assert.ok(told[0].position <= 153, `told at ${told[0].position}`);
    // Played to its end, the opening has its own edges, and the first episode learns them too.
    assert.ok(told.length === 2 && Math.abs(told[1].end - 180) <= 0.5 && told[1].other.episode === 1);
    assert.equal(told[1].final, true, 'as long as the database says: the pair is kept at once');
    const alone = watch(search(null), episode(SECOND), 100, 300);
    assert.deepEqual(alone.map(item => item.final), [false], 'without a length only the whole opening is known, and it may yet prove an advert');
    assert.equal(watch(search({ ...expected, to: 140 }), episode(SECOND), 100, 160).length, 0, 'an advert both episodes carry elsewhere is none');
    assert.equal(watch(search(expected), episode(SECOND), 155, 170).length, 0, 'entered in the middle: where it began is not known');
});

test('nothing in common, one still picture in common: no opening', () => {
    const still = episode([[100, 3000], [40, null], [500, 4000]]);
    const search = new Openings.OpeningSearch({ duration: 700, references: [reference(1, episode(FIRST), 320)] });
    assert.deepEqual(play(search, still), []);
    // A logo held for half a minute is one picture, not an opening.
    const logo = printOf(9000);
    const held = at => time => (time >= 50 && time < 80 ? logo : at(time));
    const other = new Openings.OpeningSearch({ duration: 700, references: [reference(1, held(episode(FIRST)), 100)] });
    assert.deepEqual(play(other, held(episode([[600, 3000]]))), []);
});

test('the first episode of a season: only what the viewer jumped over is read for the next ones', () => {
    const search = new Openings.OpeningSearch({ duration: 1400 });
    assert.equal(search.window, 630);
    assert.equal(search.next(0), null);
    for (let time = 0; time < 20; time += 1) search.add(time, printOf(time));
    assert.equal(search.next(20), null);
    assert.equal(search.next(40), 20, 'the gap behind a jump to 0:40');
    assert.equal(search.evaluate(40), null);
    assert.equal(new Openings.OpeningSearch({ duration: 3600 }).window, 720);
});

// --- What is kept between episodes ------------------------------------------------------------

function storage() {
    const data = {};
    return { data, get: async key => ({ [key]: data[key] }), set: async values => Object.assign(data, values) };
}

const service = (store = storage(), routes = {}) => new SkipSegmentsService({
    storage: store,
    fetchImpl: async url => {
        const route = Object.keys(routes).find(prefix => url.startsWith(prefix));
        return route ? { ok: true, status: 200, json: async () => routes[route] } : { ok: false, status: 404, json: async () => ({}) };
    }
});

test('prints of a beginning are kept per season, and the opening found by them marks both episodes', async () => {
    const store = storage();
    const prints = Openings.packPrints(reference(1, episode(FIRST), 320).samples);
    const first = service(store);
    assert.equal(await first.rememberOpeningPrints('7918857:1:1', 1402, prints), true);
    assert.equal(await first.rememberOpeningPrints('7918857:1:1', 1402, '<script>'), false);
    assert.equal(await first.rememberOpeningPrints('film:7918857', 1402, prints), false);
    assert.deepEqual(await first.openingReferences('7918857:1:1'), [], 'an episode is not compared with itself');
    assert.deepEqual(await first.openingReferences('7918857:2:1'), [], 'nor with another season');

    const second = service(store);
    const [known] = await second.openingReferences('7918857:1:2');
    assert.deepEqual([known.episode, known.intro, known.prints], [1, null, prints]);
    assert.equal(await second.rememberOtherOpening('7918857:1:2', { episode: 1, start: 130, end: 162 }), true);
    const [bounded] = await second.openingReferences('7918857:1:3');
    assert.deepEqual(bounded.intro, { start: 130, end: 162 });
    const left = Openings.unpackPrints(bounded.prints);
    assert.deepEqual([left[0].time, left.at(-1).time], [130, 162], 'of the beginning only the opening is left');
    const again = await second.getEpisodeSegments({ episodeKey: '7918857:1:1', episode: 1, duration: 1402.3 });
    assert.deepEqual(again.segments.intro, { start: 130, end: 162 });
    assert.deepEqual(again.search, { credits: true, opening: false });
    // Its whole beginning does not replace the opening, and a season keeps two of each at most.
    assert.equal(await second.rememberOpeningPrints('7918857:1:1', 1402, prints), false);
    for (const number of [2, 3, 4]) await second.rememberOpeningPrints(`7918857:1:${number}`, 1400, prints);
    assert.deepEqual((await second.openingReferences('7918857:1:9')).map(item => item.episode), [1, 4, 3]);
});

// --- The player and the page ------------------------------------------------------------------

test('the hidden video reads the opening ahead first and the gaps behind the viewer last', () => {
    const code = fs.readFileSync(path.join(__dirname, '../src/shared/services/player/PlayerGhostPreview.js'), 'utf8');
    const element = () => ({
        dataset: {}, style: {}, classList: { add() {}, remove() {} }, readyState: 4, seeking: false, currentTime: 0,
        setAttribute() {}, removeAttribute() {}, remove() {}, load() {}, pause() {}, addEventListener() {}, removeEventListener() {},
        appendChild(child) { return child; }, append() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 10 }),
        closest: () => null, getContext: () => ({ drawImage() {}, getImageData: () => ({ data: 'pixels' }) })
    });
    const context = {
        window: { innerWidth: 1280, location: { protocol: 'https:', hostname: 'provider.example' },
            PlayerMediaControls: { Timeline: { describe: () => ({ duration: 1400, availableEnd: 1400 }) } } },
        location: { protocol: 'https:', hostname: 'provider.example' },
        document: { body: element(), hidden: false, createElement: element },
        requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, Date, console
    };
    context.globalThis = context;
    vm.runInNewContext(code, context);
    const film = { ...element(), duration: 1400, currentTime: 30, paused: false, buffered: { length: 1, start: () => 0, end: () => 200 } };
    const read = [];
    const reader = {
        urgent: true, point: 33,
        next: position => (read.push(['next', position]), reader.point),
        report: (time, pixels, width) => read.push(['report', time, pixels, width]),
        fail: time => read.push(['fail', time])
    };
    const scan = { points: [1200], next: () => 1200, report() {}, done: false };
    const ghost = new (context.window.GhostPlayer || context.GhostPlayer)({
        progressContainer: element(), getActiveVideo: () => film, getCurrentUrl: () => 'https://cdn.example/e2.mp4', getCurrentHls: () => null,
        shouldProbeCredits: () => ({ key: '7918857:1:2', duration: 1400, episode: true }), classifyCreditsFrame: () => 'film',
        CreditsSearch: class { constructor(options) { this.options = options; Object.assign(this, scan); } }, onCreditsFound() {},
        getOpeningReader: () => reader
    });
    ghost._lastUrl = 'https://cdn.example/e2.mp4';
    const kinds = [];
    const seek = ghost._seekGhost;
    ghost._seekGhost = function (time, cell, kind) { kinds.push([kind, time]); return seek.call(this, time, cell, kind); };
    const steady = ghost._framesFor;
    ghost._framesFor = function (...args) { const frames = steady.apply(this, args) || {}; return Object.assign(frames, { loaded: true, disabled: false }); };

    ghost._fillStep();
    assert.deepEqual(kinds, [['opening', 33]], 'the opening ahead of the viewer before the credits');
    assert.deepEqual(read, [['next', 30], ['report', 33, 'pixels', 128]]);
    reader.urgent = false;
    ghost._fillStep();
    assert.equal(kinds.at(-1)[0], 'credits', 'no other episode to compare with: the credits first');
    assert.equal(ghost._creditsScan.search.options.episode, true, 'the tail of an episode, not of a film');
    ghost._request = { kind: 'opening', time: 36 };
    ghost._failFillRequest();
    assert.deepEqual(read.at(-1), ['fail', 36], 'a moment that does not decode is told, not asked for ever');
    ghost._refused = { url: 'https://cdn.example/e2.mp4', times: 2 };
    assert.equal(ghost._seekGhost(40, null, 'opening'), true);
    ghost._refused.times = 3;
    assert.equal(ghost._seekGhost(42, null, 'opening'), false, 'a source that keeps refusing a second video is left alone');
    ghost.destroy();
});

test('the page keeps what the player found in the episode on screen and tells its marks again', async () => {
    const code = fs.readFileSync(path.join(__dirname, '../src/pages/movie-details/PlayerHost.js'), 'utf8');
    const context = { window: { location: { origin: 'chrome-extension://test' } }, document: {}, console, isSeriesMedia: () => true };
    context.globalThis = context;
    vm.runInNewContext(code, context);
    const host = Object.create(context.MovieDetailsPlayerHostMethods.prototype);
    const store = storage();
    host.selectedMovie = { kinopoiskId: 7918857 };
    host.playbackController = { getSelection: () => ({ seasonNumber: 1, episodeNumber: 2 }) };
    host.skipSegmentsService = service(store);
    const answers = [];
    const source = { postMessage: message => answers.push(JSON.parse(JSON.stringify(message))) };
    const send = data => ({ data, source, origin: 'https://provider.example' });

    const prints = Openings.packPrints(reference(1, episode(FIRST), 320).samples);
    await host.skipSegmentsService.rememberOpeningPrints('7918857:1:1', 1402, prints);
    await host.answerSkipSegmentsRequest(send({ requestId: 4, duration: 1346 }));
    assert.deepEqual(answers.map(answer => answer.pending), [true, false]);
    assert.deepEqual(answers[1].search, { credits: true, opening: { references: [{ episode: 1, intro: null, prints }], expected: null } });

    answers.length = 0;
    await host.rememberEpisodeMarks(send({ requestId: 4, episodeKey: '7918857:1:2', duration: 1346, intro: { start: 149, end: 179 },
        introFinal: true, other: { episode: 1, start: 131, end: 161 } }));
    assert.equal(answers.length, 1, 'no empty answer in between');
    assert.deepEqual([answers[0].requestId, answers[0].pending, answers[0].segments.intro], [4, false, { start: 149, end: 179 }]);
    assert.deepEqual(answers[0].search, { credits: true, opening: null });
    assert.deepEqual((await host.skipSegmentsService.episodeMarks('7918857:1:1', 1402)).intro, { start: 131, end: 161 });

    answers.length = 0;
    await host.rememberEpisodeMarks(send({ requestId: 4, episodeKey: '7918857:1:2', duration: 1346, credits: { start: 1294, scenes: [] }, creditsSearched: true }));
    assert.deepEqual(answers[0].segments.credits, { start: 1294, end: 1346, scenes: [] });
    assert.deepEqual(answers[0].search, { credits: false, opening: null });

    answers.length = 0;
    await host.rememberEpisodeMarks(send({ requestId: 4, episodeKey: '7918857:1:3', duration: 1346, intro: { start: 5, end: 60 } }));
    host.broadcastEpisode = {};
    await host.rememberEpisodeMarks(send({ requestId: 4, episodeKey: '7918857:1:2', duration: 1346, intro: { start: 5, end: 60 } }));
    assert.deepEqual(answers, [], 'nothing for an episode not on screen, nothing during a broadcast');
});
