const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const SkipSegmentsService = require('../src/shared/services/player/SkipSegmentsService.js');
const Controls = require('../src/shared/services/player/PlayerSkipControls.js');

/** A fetch that answers from a table of URL prefixes and records every call. */
function fakeFetch(routes) {
    const calls = [];
    const fetchImpl = async url => {
        calls.push(url);
        const route = Object.keys(routes).find(prefix => url.startsWith(prefix));
        const body = route ? routes[route] : undefined;
        if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
        if (body instanceof Error) throw body;
        return { ok: true, status: 200, json: async () => (typeof body === 'function' ? body(url) : body) };
    };
    return { fetchImpl, calls };
}

const JJK = { title: { name: 'Магическая битва', alternativeName: 'Jujutsu Kaisen', year: 2020 }, ids: { tmdb: 95479 }, anime: true };

test('anime: the season comes from ARM, the opening from AniLiberty and the ending from AniSkip', async () => {
    const { fetchImpl, calls } = fakeFetch({
        'https://arm.haglund.dev/api/v2/themoviedb?id=95479': [
            { myanimelist: 40748, thetvdb: 377543, 'thetvdb-season': 1, 'themoviedb-season': 1 },
            { myanimelist: 51009, thetvdb: 377543, 'thetvdb-season': 2, 'themoviedb-season': 2 }
        ],
        'https://api.anilibria.app/api/v1/app/search/releases': [
            { id: 8789, year: 2020, name: { main: 'Магическая битва', english: 'Jujutsu Kaisen' }, mal: { id: 40748 } },
            { id: 9500, year: 2023, name: { main: 'Магическая битва 2', english: 'Jujutsu Kaisen 2nd Season' }, mal: { id: 51009 } }
        ],
        'https://api.anilibria.app/api/v1/anime/releases/9500': { episodes: [
            { ordinal: 1, duration: 1420, opening: { start: 650, stop: 739 }, ending: { start: null, stop: null } }
        ] },
        'https://api.aniskip.com/v2/skip-times/51009/1': { found: true, results: [
            { interval: { startTime: 1332, endTime: 1420 }, skipType: 'ed', episodeLength: 1421 }
        ] }
    });
    const service = new SkipSegmentsService({ fetchImpl, storage: null });
    const result = await service.getSegments({ ...JJK, season: 2, episode: 1, duration: 1420 });
    assert.deepEqual(result.intro, { start: 650, end: 739 });
    assert.deepEqual(result.credits, { start: 1332, end: 1420 });
    assert.deepEqual(result.sources, { intro: 'aniliberty', credits: 'aniskip' });
    assert.ok(calls.some(url => url.includes('episodeLength=1420')), 'AniSkip gets the real length of the video');
    assert.ok(!calls.some(url => url.includes('myanimelist.net')), 'MAL pages are never scraped');
});

test('a release cut of another length is ignored instead of skipping to the wrong place', async () => {
    const { fetchImpl } = fakeFetch({
        'https://arm.haglund.dev/': [{ myanimelist: 40748, 'themoviedb-season': 1 }],
        'https://api.anilibria.app/api/v1/app/search/releases': [{ id: 8789, year: 2020, name: { main: 'Магическая битва' }, mal: { id: 40748 } }],
        'https://api.anilibria.app/api/v1/anime/releases/8789': { episodes: [
            { ordinal: 1, duration: 1500, opening: { start: 3, stop: 93 }, ending: { start: 1400, stop: 1490 } }
        ] },
        // Episode length 1435 has no submission, the retry without a length finds one for 1493 s.
        'https://api.aniskip.com/v2/skip-times/40748/1': url => (url.endsWith('episodeLength=0')
            ? { found: true, results: [{ interval: { startTime: 3, endTime: 93 }, skipType: 'op', episodeLength: 1493 }] }
            : { found: false, results: [] })
    });
    const service = new SkipSegmentsService({ fetchImpl, storage: null });
    assert.equal(await service.getSegments({ ...JJK, season: 1, episode: 1, duration: 1435 }), null);
});

test('series: TheIntroDB milliseconds, credits to the end, IntroDB fills what is missing', async () => {
    const { fetchImpl } = fakeFetch({
        'https://api.theintrodb.org/v4/media?tmdb_id=119051&season=1&episode=1': {
            intro: [], recap: [{ start_ms: null, end_ms: 42000 }], credits: [{ start_ms: 3312700, end_ms: null }]
        },
        'https://api.introdb.app/segments?imdb_id=tt13443470&season=1&episode=1': {
            intro: { start_sec: 169, end_sec: 234 }, recap: null, outro: null
        }
    });
    const service = new SkipSegmentsService({ fetchImpl, storage: null });
    const result = await service.getSegments({ title: { name: 'Уэнсдэй' }, ids: { tmdb: 119051, imdb: 'tt13443470' },
        anime: false, season: 1, episode: 1, duration: 3500 });
    assert.deepEqual(result.recap, { start: 0, end: 42 });
    assert.deepEqual(result.credits, { start: 3312.7, end: 3500 });
    assert.deepEqual(result.intro, { start: 169, end: 234 });
    assert.equal(result.sources.intro, 'introdb');
});

test('a broken database does not stop the chain, and answers are cached', async () => {
    const storageData = {};
    const storage = { get: async key => ({ [key]: storageData[key] }), set: async value => Object.assign(storageData, value) };
    const { fetchImpl, calls } = fakeFetch({
        'https://api.theintrodb.org/': new Error('network down'),
        'https://api.introdb.app/': { intro: { start_sec: 10, end_sec: 70 }, recap: null, outro: null }
    });
    const request = { ids: { imdb: 'tt0944947' }, season: 1, episode: 1, duration: 3700 };
    const first = await new SkipSegmentsService({ fetchImpl, storage }).getSegments(request);
    assert.deepEqual(first.intro, { start: 10, end: 70 });
    const before = calls.length;
    const second = await new SkipSegmentsService({ fetchImpl, storage }).getSegments(request);
    assert.deepEqual(second.intro, first.intro);
    assert.equal(calls.filter(url => url.includes('introdb.app')).length, 1, 'IntroDB came from the cache');
    assert.ok(calls.length - before <= 1, 'only the failed source is asked again');
});

test('no episode, no lookup', async () => {
    const { fetchImpl, calls } = fakeFetch({});
    assert.equal(await new SkipSegmentsService({ fetchImpl, storage: null }).getSegments({ ids: { tmdb: 1 } }), null);
    assert.equal(calls.length, 0);
});

test('decide: what the player offers at each moment', () => {
    const segments = { intro: { start: 60, end: 150 }, recap: null, credits: { start: 1250, end: 1340 } };
    const at = (time, extra = {}) => Controls.decide({ time, duration: 1440, segments, hasNext: true, ...extra })?.kind ?? null;
    assert.equal(at(30), null);
    assert.equal(at(58), 'intro', 'shown a moment before the opening');
    assert.equal(at(149.5), null, 'gone at its end');
    assert.equal(at(1260), 'credits-skip', 'credits followed by a scene: skip to the scene');
    assert.equal(Controls.decide({ time: 1260, duration: 1440, segments, hasNext: true }).target, 1340);
    assert.equal(at(1260, { duration: 1360 }), 'credits-next', 'credits to the end: the next episode');
    assert.equal(at(1260, { duration: 1360, hasNext: false }), 'credits-skip', 'last episode: skip to what follows the credits');
    assert.equal(at(1260, { duration: 1342, hasNext: false }), null, 'last episode ending with its credits: nothing to skip to');
    assert.equal(at(70, { dismissed: new Set(['intro']) }), null);
    assert.equal(at(70, { prefs: { intro: 'off', credits: 'countdown' } }), null);
    assert.equal(at(1260, { prefs: { intro: 'button', credits: 'off' } }), null);
    // Nothing known: the last stretch of a long episode still offers the next one.
    const bare = time => Controls.decide({ time, duration: 1440, segments: null, hasNext: true })?.kind ?? null;
    assert.equal(bare(1300), null);
    assert.equal(bare(1330), 'near-end-next');
    assert.equal(Controls.decide({ time: 280, duration: 300, segments: null, hasNext: true }), null, 'not on short videos');
});

function controlsHarness({ prefs, hasNext = true } = {}) {
    const dom = new JSDOM('<div id="player"><video></video></div>', { runScripts: 'outside-only' });
    const win = dom.window;
    const store = { [Controls.PREFS_KEY]: prefs };
    win.chrome = { runtime: {}, storage: {
        local: { get: (_key, callback) => callback(store), set: value => Object.assign(store, value) },
        onChanged: { addListener() {}, removeListener() {} }
    } };
    win.eval(fs.readFileSync(path.join(__dirname, '../src/shared/services/player/PlayerSkipControls.js'), 'utf8'));
    const video = win.document.querySelector('video');
    let time = 0;
    Object.defineProperty(video, 'currentTime', { get: () => time, set: value => { time = value; } });
    Object.defineProperty(video, 'duration', { get: () => 1430 });
    Object.defineProperty(video, 'paused', { get: () => false });
    let nexts = 0;
    const controls = win.PlayerSkipControls.create({ container: win.document.getElementById('player'), getVideo: () => video,
        hasNext: () => hasNext, goNext: () => { nexts += 1; } });
    return { win, dom, controls, video, setTime: value => { time = value; }, getTime: () => time, nexts: () => nexts };
}

test('the button skips the opening once, and a seek back offers it again', async () => {
    const h = controlsHarness();
    await new Promise(resolve => setTimeout(resolve, 0));
    h.controls.setSegments({ intro: { start: 60, end: 150 }, credits: { start: 1340, end: 1430 } }, { isAnime: true });
    h.setTime(65); h.controls.update(65);
    const root = h.win.document.querySelector('.player-skip');
    assert.equal(root.hidden, false);
    assert.equal(root.querySelector('.player-skip__label').textContent, 'Пропустить опенинг');
    root.querySelector('.player-skip__action').click();
    assert.equal(h.getTime(), 150);
    h.controls.update(100);
    assert.equal(root.hidden, true, 'not offered again after the skip');
    h.controls.seeked(10);
    h.controls.update(61);
    assert.equal(root.hidden, false, 'a seek back before the opening offers it again');
    h.controls.update(1345);
    assert.equal(root.querySelector('.player-skip__label').textContent, 'Следующая серия');
    root.querySelector('.player-skip__action').click();
    assert.equal(h.nexts(), 1);
    h.controls.dispose();
    h.dom.window.close();
});

test('automatic mode skips the opening with a single seek, and only where nobody watches along', async () => {
    const h = controlsHarness({ prefs: { intro: 'auto', credits: 'button' } });
    await new Promise(resolve => setTimeout(resolve, 0));
    h.controls.setSegments({ intro: { start: 60, end: 150 } }, { isAnime: false });
    h.controls.update(58);
    assert.equal(h.getTime(), 0, 'the button shows before the opening; the seek waits for its start');
    h.controls.update(60.2);
    assert.equal(h.getTime(), 150);
    h.setTime(70); h.controls.update(70);
    assert.equal(h.getTime(), 70, 'a viewer going back into the opening is not thrown out again');
    h.controls.dispose();
    h.dom.window.close();
});

test('nothing is offered for a film', async () => {
    const h = controlsHarness();
    await new Promise(resolve => setTimeout(resolve, 0));
    h.controls.setSegments(null, { isEpisodic: false });
    h.controls.update(1400);
    assert.equal(h.win.document.querySelector('.player-skip').hidden, true);
    h.controls.dispose();
    h.dom.window.close();
});

test('film: credits from TheIntroDB (no season or episode), opening logos are not a chapter', async () => {
    const { fetchImpl, calls } = fakeFetch({
        'https://api.theintrodb.org/v4/media?tmdb_id=157336': { type: 'movie', intro: [{ start_ms: null, end_ms: 53000 }],
            credits: [{ start_ms: 9900000, end_ms: null }] }
    });
    const service = new SkipSegmentsService({ fetchImpl, storage: null });
    const found = await service.getFilmSegments({ ids: { tmdb: 157336 }, duration: 10140, filmKey: 'film:258687' });
    assert.deepEqual(found.credits, { start: 9900, end: 10140 });
    assert.equal(found.intro, null);
    assert.ok(calls.every(url => !/season|episode/.test(url)), 'a film is asked without season and episode');
    assert.equal(await new SkipSegmentsService({ fetchImpl: fakeFetch({}).fetchImpl, storage: null })
        .getFilmSegments({ ids: { tmdb: 122 }, duration: 12000, filmKey: 'film:3498' }), null);
});

test('film: credits the player saw are kept per video length and answer before the databases', async () => {
    const data = {};
    const storage = { get: async key => ({ [key]: data[key] }), set: async values => Object.assign(data, values) };
    const { fetchImpl } = fakeFetch({});
    const first = new SkipSegmentsService({ fetchImpl, storage });
    assert.equal(await first.rememberDetectedCredits('film:3498', 12010, 11300), true);
    assert.equal(await first.rememberDetectedCredits('film:3498', 12010, 100), false, 'credits never start in the first half');
    assert.equal(await first.rememberDetectedCredits('3498', 12010, 11300), false);
    const later = new SkipSegmentsService({ fetchImpl, storage });
    assert.deepEqual((await later.getFilmSegments({ ids: {}, duration: 12000, filmKey: 'film:3498' })).credits,
        { start: 11300, end: 12000 });
    assert.equal(await later.getFilmSegments({ ids: {}, duration: 11000, filmKey: 'film:3498' }), null,
        'another cut of the film does not take these credits');
    // …but tells the player where to look first: the same credits length, from the nearest cut.
    assert.equal(await later.creditsHint('film:3498', 12400), 11690);
    assert.equal(await later.creditsHint('film:3498', 12000), null, 'the same cut needs no hint');
    assert.equal(await later.creditsHint('film:77', 12400), null, 'no other cut known');
    await later.rememberDetectedCredits('film:3498', 12700, 12100);
    assert.equal(await later.creditsHint('film:3498', 12690), null, 'that length is known itself (within 20 s)');
    assert.equal(await later.creditsHint('film:3498', 12500), 11900, 'the nearest cut gives the hint');
    assert.equal(await later.creditsHint('film:3498', 1200), null, 'a hint that cannot be credits is none');
});

test('credits look: dark one-colour frames with thin light text, not a film scene', () => {
    const frame = (paint) => {
        const data = new Uint8ClampedArray(64 * 36 * 4);
        for (let y = 0; y < 36; y += 1) for (let x = 0; x < 64; x += 1) data.set([...paint(x, y), 255], (y * 64 + x) * 4);
        return data;
    };
    const credits = frame((x, y) => (y % 6 === 0 && x > 20 && x < 44 ? [230, 230, 230] : [6, 6, 8]));
    const denseCredits = frame((x, y) => (y % 3 === 0 && x >= 10 && x < 54 && x % 4 !== 0 ? [220, 220, 220] : [0, 0, 0]));
    const black = frame(() => [0, 0, 0]);
    const sunset = frame((x, y) => [200 - y * 3, 90 + x, 60 + y * 2]);
    const greyRoom = frame((x, y) => [90 + ((x * 7 + y * 13) % 80), 90 + ((x * 7 + y * 13) % 80), 95 + ((x * 7 + y * 13) % 80)]);
    assert.equal(Controls.looksLikeCredits(credits), true);
    assert.equal(Controls.looksLikeCredits(denseCredits), true, 'dense multi-column monochrome scrolling credits');
    assert.equal(Controls.looksLikeCredits(black), true);
    assert.equal(Controls.looksLikeCredits(sunset), false);
    assert.equal(Controls.looksLikeCredits(greyRoom), false);
    assert.equal(Controls.looksLikeCredits(new Uint8ClampedArray(8)), false);
    // Coloured names on black («Подержанные автомобили», 1980): colour only in the letters.
    const redCredits = frame((x, y) => (y % 4 === 0 && x > 8 && x < 56 && x % 3 !== 0 ? [235, 70, 30] : [1, 0, 0]));
    assert.equal(Controls.looksLikeCredits(redCredits), true, 'red-orange text on black');
    // A night scene: dark, but its dark has a colour cast, with a few warm lights.
    const night = frame((x, y) => ((x * 5 + y * 3) % 23 === 0 ? [240, 150, 40] : [4, 10, 22]));
    assert.equal(Controls.looksLikeCredits(night), false, 'a tinted night scene is not credits');
    const dusk = frame((x, y) => [20 + (x % 9), 12, 40 + (y % 7)]);
    assert.equal(Controls.looksLikeCredits(dusk), false);
    // A dark scene keeps a tint of its own («Молчание ягнят», the basement: median 2, chroma 5).
    const basement = frame((x, y) => ((x * 3 + y * 7) % 11 === 0 ? [40, 30, 22] : [6, 3, 1]));
    assert.equal(Controls.looksLikeCredits(basement), false, 'a dark tinted scene is not a credits card');
});

test('credits look: white text over the last shot, read at 128×72', () => {
    const W = 128;
    const H = 72;
    const frame = (paint) => {
        const data = new Uint8ClampedArray(W * H * 4);
        for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set([...paint(x, y), 255], (y * W + x) * 4);
        return data;
    };
    // «Олдбой»: mountains under a dusk sky; «Молчание ягнят»: a street. Both colourful and bright.
    const landscape = (x, y) => [110 + ((x * 3 + y * 5) % 40), 95 + ((x + y * 2) % 30), 120 + (y % 25)];
    const textLines = (x, y) => y % 5 === 1 && x > 30 && x < 98 && x % 3 === 0;
    const credits = frame((x, y) => (textLines(x, y) ? [235, 235, 235] : landscape(x, y)));
    assert.equal(Controls.looksLikeCredits(credits, W), true, 'text over a picture');
    assert.equal(Controls.looksLikeCredits(frame(landscape), W), false, 'the same picture without text');
    // Too small to read letters: 64×36 frames judge only the card.
    assert.equal(Controls.looksLikeCredits(credits), false);
    assert.equal(Controls.CREDITS_FRAME_WIDTH, W);
    assert.equal(Controls.CREDITS_FRAME_HEIGHT, H);
});

test('film: TheIntroDB falls back from missing tmdb_id to imdb_id', async () => {
    const { fetchImpl, calls } = fakeFetch({
        'https://api.theintrodb.org/v4/media?imdb_id=tt4154796': {
            type: 'movie',
            credits: [{ start_ms: 10200000, end_ms: null }]
        }
    });
    const service = new SkipSegmentsService({ fetchImpl, storage: null });
    const found = await service.getFilmSegments({ ids: { tmdb: 299534, imdb: 'tt4154796' }, duration: 10860, filmKey: 'film:843650' });
    assert.deepEqual(found.credits, { start: 10200, end: 10860 });
    assert.ok(calls.some(u => u.includes('tmdb_id=299534')) && calls.some(u => u.includes('imdb_id=tt4154796')));
});

test('shouldOfferRating: fires on credits, detected film credits, near-end fallback, and natural end', () => {
    const segs = { credits: { start: 6800, end: 7200 } };
    assert.deepEqual(Controls.shouldOfferRating({ time: 6700, duration: 7200, segments: segs, isFilm: true }), { active: false, reason: null });
    assert.deepEqual(Controls.shouldOfferRating({ time: 6810, duration: 7200, segments: segs, isFilm: true }), { active: true, reason: 'credits' });
    assert.deepEqual(Controls.shouldOfferRating({ time: 6810, duration: 7200, segments: segs, isFilm: true, dismissed: true }), { active: false, reason: null });

    // Live-detected credits on film without stored credits segment
    assert.deepEqual(Controls.shouldOfferRating({ time: 6300, duration: 7200, segments: null, isFilm: true, creditsSeen: true }), { active: true, reason: 'credits-detected' });
    // Film near-end fallback (last 6%, capped at 300 s -> 6900 for 7200s film)
    assert.deepEqual(Controls.shouldOfferRating({ time: 6850, duration: 7200, segments: null, isFilm: true }), { active: false, reason: null });
    assert.deepEqual(Controls.shouldOfferRating({ time: 6910, duration: 7200, segments: null, isFilm: true }), { active: true, reason: 'near-end' });

    // Episode near-end fallback (last 8%, capped at 120 s -> 2880 for 3000s episode)
    assert.deepEqual(Controls.shouldOfferRating({ time: 2800, duration: 3000, segments: null, isFilm: false }), { active: false, reason: null });
    assert.deepEqual(Controls.shouldOfferRating({ time: 2890, duration: 3000, segments: null, isFilm: false }), { active: true, reason: 'near-end' });

    // Natural playback end on short/opaque video (> 60s)
    assert.deepEqual(Controls.shouldOfferRating({ time: 300, duration: 300, segments: null, isFilm: true, ended: true }), { active: true, reason: 'ended' });
});
