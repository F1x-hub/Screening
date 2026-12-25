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

/** «Третий лишний» (KP 7918857), first episode: the databases timed a cut of 1372 s. */
const TED = {
    'https://api.theintrodb.org/v4/media?imdb_id=tt1&season=1&episode=1': {
        intro: [{ start_ms: 117000, end_ms: 149000 }], recap: [{ start_ms: 30000, end_ms: 60000 }], credits: [{ start_ms: 1320000, end_ms: null }]
    },
    'https://api.introdb.app/segments?imdb_id=tt1&season=1&episode=1': {
        intro: { start_sec: 117, end_sec: 149 }, recap: null, outro: { start_sec: 1320, end_sec: 1372 }
    }
};
const tedRequest = duration => ({ episodeKey: '7918857:1:1', ids: { imdb: 'tt1' }, season: 1, episode: 1, duration });
const memory = () => { const data = {}; return { get: async key => ({ [key]: data[key] }), set: async values => Object.assign(data, values) }; };

test('an episode of the length the databases timed: their marks stand, nothing is searched', async () => {
    const service = new SkipSegmentsService({ fetchImpl: fakeFetch(TED).fetchImpl, storage: null });
    const { segments, search } = await service.getEpisodeSegments(tedRequest(1374));
    assert.deepEqual([segments.intro, segments.recap, segments.credits],
        [{ start: 117, end: 149 }, { start: 30, end: 60 }, { start: 1320, end: 1374 }]);
    assert.deepEqual(search, { credits: false, opening: false });
});

test('adverts cut into an episode: no opening from the databases, the credits counted from the end', async () => {
    const service = new SkipSegmentsService({ fetchImpl: fakeFetch(TED).fetchImpl, storage: memory() });
    const first = await service.getEpisodeSegments(tedRequest(1419));
    assert.deepEqual([first.segments.intro, first.segments.recap], [null, null]);
    assert.deepEqual(first.segments.credits, { start: 1367, end: 1419 }, 'they begin at 1365–1369 in that video');
    assert.deepEqual(first.search, { credits: true, opening: true, expected: { length: 32, from: 112, to: 169 } },
        'their opening says how long it is, and 47 s of adverts how late it may begin');
    // The player saw the credits at 1366 s and found the opening: both win, nothing is left to look for.
    assert.equal(await service.rememberEpisodeMarks('7918857:1:1', 1419, { credits: { start: 1366, scenes: [] }, creditsSearched: true }), true);
    const seen = await service.getEpisodeSegments(tedRequest(1419));
    assert.deepEqual([seen.segments.intro, seen.segments.credits, seen.segments.sources.credits],
        [null, { start: 1366, end: 1419, scenes: [] }, 'player'], 'credits 46 s from theirs: their opening is not shown either');
    await service.rememberEpisodeMarks('7918857:1:1', 1419, { intro: { start: 134, end: 166 } });
    assert.equal((await service.getEpisodeSegments(tedRequest(1419))).search.opening, true, 'until nothing can change it');
    await service.rememberEpisodeMarks('7918857:1:1', 1419, { intro: { start: 134, end: 166 }, introFinal: true });
    const both = await service.getEpisodeSegments(tedRequest(1419));
    assert.deepEqual([both.segments.intro, both.segments.credits.start, both.search], [{ start: 134, end: 166 }, 1366, { credits: false, opening: false }]);
    // Another dub has its adverts elsewhere: its marks are its own.
    const other = (await service.getEpisodeSegments(tedRequest(1402))).search;
    assert.deepEqual([other.credits, other.opening], [true, true]);
});

test('a few seconds longer than the databases have it is another cut already, shorter is not', async () => {
    const service = new SkipSegmentsService({ fetchImpl: fakeFetch(TED).fetchImpl, storage: null });
    // A dub studio's logo of 10 s before the episode moves every mark by 10 s.
    assert.equal((await service.getEpisodeSegments(tedRequest(1382))).segments.intro, null);
    // IntroDB's end may lie past the end of the file: 13 s in the first episode of KP 404900.
    const { segments, search } = await service.getEpisodeSegments(tedRequest(1359));
    assert.deepEqual(segments.intro, { start: 117, end: 149 });
    assert.deepEqual(search, { credits: true, opening: true }, 'the marks stand until the player has looked itself');
    assert.equal((await service.getEpisodeSegments(tedRequest(1350))).segments.intro, null);
});

test('a scene after the credits makes an episode longer too: credits seen where the databases have them bring the opening back', async () => {
    const service = new SkipSegmentsService({ fetchImpl: fakeFetch(TED).fetchImpl, storage: memory() });
    assert.equal((await service.getEpisodeSegments(tedRequest(1410))).segments.intro, null);
    await service.rememberEpisodeMarks('7918857:1:1', 1410, { credits: { start: 1322, scenes: [{ start: 1372, end: 1410 }] }, creditsSearched: true });
    const { segments, search } = await service.getEpisodeSegments(tedRequest(1410));
    assert.deepEqual(segments.intro, { start: 117, end: 149 });
    assert.deepEqual(segments.credits.scenes, [{ start: 1372, end: 1410 }]);
    assert.deepEqual(search, { credits: false, opening: false });
});

test('a database without a length: its marks stand until the player sees other credits', async () => {
    const routes = { 'https://api.theintrodb.org/': TED['https://api.theintrodb.org/v4/media?imdb_id=tt1&season=1&episode=1'] };
    const service = new SkipSegmentsService({ fetchImpl: fakeFetch(routes).fetchImpl, storage: memory() });
    const first = await service.getEpisodeSegments(tedRequest(1419));
    assert.deepEqual([first.segments.intro, first.segments.credits], [{ start: 117, end: 149 }, { start: 1320, end: 1419 }]);
    assert.deepEqual(first.search, { credits: true, opening: true });
    await service.rememberEpisodeMarks('7918857:1:1', 1419, { credits: null, creditsSearched: true });
    const none = await service.getEpisodeSegments(tedRequest(1419));
    assert.deepEqual([none.segments.credits.start, none.search.credits], [1320, false], 'nothing seen in the tail says nothing against them');
    await service.rememberEpisodeMarks('7918857:1:1', 1419, { credits: { start: 1366 }, creditsSearched: true });
    assert.equal((await service.getEpisodeSegments(tedRequest(1419))).segments.intro, null);
});

test('marks of an episode: only plausible ones are kept', async () => {
    const service = new SkipSegmentsService({ fetchImpl: fakeFetch({}).fetchImpl, storage: memory() });
    const keep = (found, key = '7918857:1:1', duration = 1400) => service.rememberEpisodeMarks(key, duration, found);
    assert.equal(await keep({ intro: { start: 900, end: 930 } }), false, 'an opening in the second half');
    assert.equal(await keep({ intro: { start: 10, end: 400 } }), false, 'an opening of six minutes');
    assert.equal(await keep({ credits: { start: 300 } }), false);
    assert.equal(await keep({ intro: { start: 10, end: 40 } }, 'film:1'), false);
    assert.equal(await keep({ intro: { start: 10, end: 40 } }, '7918857:1:1', 300), false);
    assert.deepEqual(await service.getEpisodeSegments({ episodeKey: '7918857:1:1', episode: 1, duration: 1400 }),
        { segments: null, search: { credits: true, opening: true } });
    assert.deepEqual((await service.getEpisodeSegments({ episodeKey: '7918857:1:1', episode: 1, duration: 300 })).search,
        { credits: false, opening: false }, 'short videos are left alone');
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

test('the page offers the next episode with its own card: the button gives way until a seek back', async () => {
    const h = controlsHarness();
    await new Promise(resolve => setTimeout(resolve, 0));
    h.controls.setSegments({ intro: { start: 60, end: 150 }, credits: { start: 1340, end: 1430 } });
    const root = h.win.document.querySelector('.player-skip');
    h.controls.update(65);
    h.controls.yieldNext();
    assert.equal(root.hidden, false, 'an opening is not a next episode');
    h.controls.update(1400);
    assert.equal(root.querySelector('.player-skip__label').textContent, 'Следующая серия');
    h.controls.yieldNext();
    assert.equal(root.hidden, true);
    h.controls.update(1405);
    assert.equal(root.hidden, true, 'one offer at a time');
    h.controls.seeked(1200);
    h.controls.update(1345);
    assert.equal(root.hidden, false);
    h.controls.reset();
    h.controls.setSegments({ credits: { start: 1340, end: 1430 } });
    h.setTime(1427);
    h.controls.yieldNext();
    h.controls.update(1427);
    assert.equal(root.hidden, true, 'told before the button came: it does not come');
    h.controls.dispose();
    h.dom.window.close();
});

test('marks told again: a skipped opening that did not move is not offered again, a moved one is', async () => {
    const h = controlsHarness();
    await new Promise(resolve => setTimeout(resolve, 0));
    const root = h.win.document.querySelector('.player-skip');
    h.setTime(65);
    h.controls.setSegments({ intro: { start: 60, end: 150 } });
    root.querySelector('.player-skip__action').click();
    h.setTime(100);
    h.controls.setSegments({ intro: { start: 60.4, end: 150 }, credits: { start: 1340, end: 1430 } });
    assert.equal(root.hidden, true, 'the credits were found: the opening stays skipped');
    h.controls.setSegments({ intro: { start: 78, end: 168 }, credits: { start: 1340, end: 1430 } });
    assert.equal(root.hidden, false, 'the opening is elsewhere: offered at its place');
    h.controls.setSegments({ credits: { start: 1340, end: 1430 } });
    assert.equal(root.hidden, true, 'and gone with it');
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

test('a film\'s roll between two scenes is skipped on its own and offered again after a seek back', async () => {
    const h = controlsHarness({ hasNext: false });
    await new Promise(resolve => setTimeout(resolve, 0));
    h.controls.setSegments({ credits: { start: 1000, end: 1430, scenes: [{ start: 1100, end: 1150 }, { start: 1380, end: 1430 }] } });
    const root = h.win.document.querySelector('.player-skip');
    h.setTime(1200); h.controls.update(1200);
    assert.equal(root.hidden, false);
    assert.equal(root.querySelector('.player-skip__label').textContent, 'Пропустить титры');
    root.querySelector('.player-skip__action').click();
    assert.equal(h.getTime(), 1380, 'to the scene after the roll');
    h.controls.update(1200);
    assert.equal(root.hidden, true);
    h.controls.seeked(1050);
    h.controls.update(1200);
    assert.equal(root.hidden, false, 'a seek back before the roll offers it again');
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
        { start: 11300, end: 12000, scenes: [], scanned: false }, 'the live probe saw only where they begin');
    assert.equal(await later.getFilmSegments({ ids: {}, duration: 11000, filmKey: 'film:3498' }), null,
        'another cut of the film does not take these credits');
    assert.ok(Object.keys(data).some(key => key.endsWith('detected3:film:3498')), 'kept under the v3 key');
    assert.equal(typeof later.creditsHint, 'undefined', 'the search reads the whole tail: no hint from another cut');
});

test('film: the whole-tail search keeps the scenes inside and after the credits', async () => {
    const data = {};
    const storage = { get: async key => ({ [key]: data[key] }), set: async values => Object.assign(data, values) };
    const { fetchImpl } = fakeFetch({});
    const service = new SkipSegmentsService({ fetchImpl, storage });
    // «Фантастическая четвёрка: Первые шаги»: titles, a mid-credits scene, the roll, a last scene.
    assert.equal(await service.rememberDetectedCredits('film:1287545', 6875, 6224, {
        scanned: true,
        scenes: [
            { start: 6826, end: 6875 },
            { start: 6330, end: 6412 },
            { start: 6100, end: 6200 }, // before the credits
            { start: 6500, end: 6503 }, // too short
            { start: 6400, end: 6450 }, // overlaps the scene before it
            { start: 'x', end: 6600 }
        ]
    }), true);
    const fresh = new SkipSegmentsService({ fetchImpl, storage });
    assert.deepEqual((await fresh.getFilmSegments({ ids: {}, duration: 6870, filmKey: 'film:1287545' })).credits, {
        start: 6224, end: 6870, scenes: [{ start: 6330, end: 6412 }, { start: 6826, end: 6870 }], scanned: true
    });
    // An older entry kept under the v2 key (a bright scene taken for text) is not read any more.
    data['skipSegments:v1:detected2:film:41149'] = { value: [{ duration: 4791, start: 4152 }], expires: Date.now() + 1e9 };
    assert.equal(await fresh.getFilmSegments({ ids: {}, duration: 4791, filmKey: 'film:41149' }), null);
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
    // Black between two shots looks the same as black before the credits: it says nothing.
    assert.equal(Controls.classifyCreditsFrame(black), 'blank');
    assert.equal(Controls.classifyCreditsFrame(frame(() => [128, 128, 128])), 'blank', 'a flat grey frame');
    assert.equal(Controls.looksLikeCredits(black), false);
    assert.equal(Controls.classifyCreditsFrame(credits), 'credits');
    assert.equal(Controls.classifyCreditsFrame(sunset), 'film');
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
    // Lines of lettering: two rows tall at 72 rows, each apart from the next.
    const textLines = (x, y) => y % 6 >= 1 && y % 6 <= 2 && x > 30 && x < 98 && x % 3 === 0;
    const credits = frame((x, y) => (textLines(x, y) ? [235, 235, 235] : landscape(x, y)));
    assert.equal(Controls.looksLikeCredits(credits, W), true, 'text over a picture');
    assert.equal(Controls.classifyCreditsFrame(credits, W), 'credits');
    assert.equal(Controls.looksLikeCredits(frame(landscape), W), false, 'the same picture without text');
    // Strokes that are no lines of text: single rows, or a bright pattern down the whole frame
    // (blinds, a fence: «Даун Хаус» and «Алита» gave runs of 5–52 rows). Text-like, never enough.
    const thinRows = frame((x, y) => (y % 5 === 1 && x > 30 && x < 98 && x % 3 === 0 ? [235, 235, 235] : landscape(x, y)));
    assert.equal(Controls.classifyCreditsFrame(thinRows, W), 'weak');
    const blinds = frame((x, y) => (x % 4 === 0 && y > 4 && y < 66 ? [235, 235, 235] : landscape(x, y)));
    assert.equal(Controls.classifyCreditsFrame(blinds, W), 'weak');
    // Too small to read letters: 64×36 frames judge only the card.
    assert.equal(Controls.looksLikeCredits(credits), false);
    assert.equal(Controls.CREDITS_FRAME_WIDTH, W);
    assert.equal(Controls.CREDITS_FRAME_HEIGHT, H);
});

/** Samples every 15 s from `from`, one kind per letter: f film, c credits, w weak, b blank. */
function tail(pattern, from = 1000) {
    const kinds = { f: 'film', c: 'credits', w: 'weak', b: 'blank' };
    return [...pattern].map((letter, index) => ({ time: from + index * 15, kind: kinds[letter] }));
}

test('credits tail: stretches of the tail, not single frames, decide', () => {
    const at = (pattern, duration = 1400) => Controls.analyseCreditsTail(tail(pattern), { duration, step: 15 });
    // Film, then the roll to the end.
    assert.deepEqual(at('ffffffcccccc'), { first: 6, start: 1090, before: 1075, inside: 'credits', scenes: [] });
    // Bright scenes look like text now and then: without a credits frame there are no credits.
    assert.equal(at('ffwfwffwffff'), null);
    // One odd frame of the film taken for a card does not pull the start back to it.
    assert.equal(at('ffcffffccccc').start, 1105);
    // A lone text-like frame between two of film is the film: one scene, not two halves.
    assert.deepEqual(at('ffffcccffwffcccc').scenes.map(({ start, end }) => ({ start, end })), [{ start: 1105, end: 1172.5 }]);
    assert.deepEqual(at('ffffcccfwcccc').scenes, [], 'one film frame among the credits is no scene');
    // «Первые шаги»: titles, a mid-credits scene, the roll, a scene at the very end.
    const film = at('ffffcccbfffffcccccccff', 1330);
    assert.equal(film.start, 1060, 'the credits begin at the titles, before the first scene');
    assert.deepEqual(film.scenes.map(({ start, end }) => ({ start, end })), [
        { start: 1120, end: 1187.5 },
        { start: 1300, end: 1330 }
    ]);
    // The film fades to black at its very end, or its last point does not decode (read as blank):
    // the last scene still runs to the end. A black frame between two shots is the film too.
    assert.deepEqual(at('ffffccccccffb', 1330).scenes.map(({ start, end }) => ({ start, end })), [{ start: 1150, end: 1330 }]);
    assert.deepEqual(at('ffffccccccffw', 1330).scenes.map(({ start, end }) => ({ start, end })), [{ start: 1150, end: 1330 }],
        'a last scene closing on a title (live «Первые шаги»)');
    assert.deepEqual(at('ffffcccfbfcccc').scenes.map(({ start }) => start), [1105]);
    // «Олдбой»: small type over the last shot to the end, its card missed between two points.
    assert.deepEqual(at('fffffwwwbwww'), { first: 5, start: 1075, before: 1060, inside: 'any', scenes: [] });
    assert.equal(at('fffffwww'), null, 'a short text-like stretch is the film');
    assert.equal(at('fffffwwfwwww'), null, 'film among it is the film');
});

test('credits tail search: scans the tail, then narrows each edge to a few seconds', () => {
    // 6000 s: film to 5600, credits, a scene 5800–5850, the roll, a last scene from 5950.
    const kindAt = time => {
        if (time < 5600) return Math.floor(time / 15) % 7 === 0 ? 'weak' : 'film';
        if (time < 5800) return 'credits';
        if (time < 5850) return 'film';
        if (time < 5950) return time % 2 ? 'credits' : 'blank';
        return 'film';
    };
    const run = (skip = false) => {
        const search = new Controls.CreditsTailSearch({ duration: 6000 });
        assert.equal(search.next(), 5100, 'from the last 15 %');
        let reads = 0;
        for (let time = search.next(); time !== null; time = search.next()) {
            search.report(time, kindAt(time));
            reads += 1;
            if (skip && search.phase === 'refine') search.skipRefine();
            assert.ok(reads < 200, 'the search ends');
        }
        assert.equal(search.done, true);
        return { result: search.result(), reads };
    };
    const { result, reads } = run();
    assert.ok(result.start >= 5600 && result.start <= 5604, `credits from ${result.start}`);
    assert.equal(result.scenes.length, 2);
    assert.ok(result.scenes[0].start >= 5800 && result.scenes[0].start <= 5804, `scene from ${result.scenes[0].start}`);
    assert.equal(result.scenes[0].end, 5843, 'half a step after its last film frame');
    assert.ok(result.scenes[1].start >= 5950 && result.scenes[1].start <= 5954);
    assert.equal(result.scenes[1].end, 6000, 'a scene at the end runs to the end');
    assert.ok(reads <= 60 + 12, `${reads} frames: the scan and a few per edge`);
    // Frames that cannot be read while narrowing: the scan's own edges are kept.
    assert.equal(run(true).result.start, 5610);
    // A film with no credits in its tail.
    const none = new Controls.CreditsTailSearch({ duration: 6000 });
    for (let time = none.next(); time !== null; time = none.next()) none.report(time, 'film');
    assert.equal(none.done, true);
    assert.equal(none.result(), null);
    // A report for another point than the one asked for is ignored.
    const stray = new Controls.CreditsTailSearch({ duration: 6000 });
    stray.report(5115, 'credits');
    assert.equal(stray.next(), 5100);
});

test('credits tail of an episode: read every five seconds, studio cards are no scene', () => {
    const run = (duration, kindAt) => {
        const search = new Controls.CreditsTailSearch({ duration, episode: true });
        const first = search.next();
        for (let time = first; time !== null; time = search.next()) search.report(time, kindAt(time));
        return { first, result: search.result() };
    };
    // «Третий лишний», first episode: 43 s of credits, a white card, a black one.
    const { first, result } = run(1402, time => (time < 1350 ? (time % 4 ? 'weak' : 'film') : time < 1393 ? 'credits' : time < 1399 ? 'film' : 'credits'));
    assert.equal(first, 1402 - 210);
    assert.ok(result.start >= 1350 && result.start <= 1354, `credits from ${result.start}`);
    assert.deepEqual(result.scenes, []);
    // A scene after the credits is one.
    assert.equal(run(1402, time => (time >= 1300 && time < 1350 ? 'credits' : 'film')).result.scenes.length, 1);
    // The next episode opens by itself over the credits: small type alone or a single card is not enough.
    assert.equal(run(1402, time => (time < 1300 ? 'film' : 'weak')).result, null);
    assert.equal(run(1402, time => (time >= 1330 && time < 1338 ? 'credits' : 'film')).result, null);
    assert.equal(run(700, () => 'film').first, 550, 'at least two and a half minutes');
    assert.equal(run(3700, () => 'film').first, 3280, 'and seven at most');
});

test('credits parts: the credits cut by the scenes inside and after them', () => {
    const credits = { start: 5600, end: 6000, scenes: [{ start: 5950, end: 6000 }, { start: 5800, end: 5843 }] };
    assert.deepEqual(Controls.creditsParts(credits, 6000), [
        { kind: 'credits', start: 5600, end: 5800 },
        { kind: 'scene', start: 5800, end: 5843 },
        { kind: 'credits', start: 5843, end: 5950 },
        { kind: 'scene', start: 5950, end: 6000 }
    ]);
    assert.deepEqual(Controls.creditsParts({ start: 5600, end: 6000 }, 6000), [{ kind: 'credits', start: 5600, end: 6000 }]);
    assert.deepEqual(Controls.creditsParts(null, 6000), []);
});

test('decide: each stretch of a film\'s credits skips to the scene after it', () => {
    const segments = { credits: { start: 5600, end: 6000, scenes: [{ start: 5800, end: 5843 }, { start: 5950, end: 6000 }] } };
    const at = (time, extra = {}) => Controls.decide({ time, duration: 6000, segments, hasNext: false, ...extra });
    assert.deepEqual(at(5700), { kind: 'credits-skip', target: 5800, key: 'credits' });
    assert.equal(at(5820), null, 'nothing is offered over a scene');
    assert.deepEqual(at(5900), { kind: 'credits-skip', target: 5950, key: 'credits:1' });
    assert.equal(at(5700, { dismissed: new Set(['credits']) }), null);
    assert.equal(at(5900, { dismissed: new Set(['credits']) }).key, 'credits:1', 'skipping the titles leaves the roll offered');
    assert.equal(at(5990), null, 'the last scene is the film');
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
