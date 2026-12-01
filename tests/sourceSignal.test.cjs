// «Кинозал» source list: «до 1080p» and the signal bars come only from real data for the title.
const assert = require('node:assert/strict');
const path = require('node:path');

global.window = global;
global.SourceQualityMemory = { normalizeHeight: value => (Number(value) >= 144 && Number(value) <= 4320 ? Math.round(Number(value)) : 0) };
const { MovieDetailsPlayerSourcesMethods } = require(path.join(__dirname, '../src/pages/movie-details/PlayerSources.js'));

const page = Object.create(MovieDetailsPlayerSourcesMethods.prototype);
page.selectedMovie = { kinopoiskId: 258687 };
page.unavailableProviderIds = new Set();
let remembered = {};
page.getWatchSourceQuality = () => remembered;

// Quality: what the source said for this title first, then what it played before, else nothing.
assert.equal(page.getSourceQualityHeight('alloha'), 0, 'nothing known, nothing shown');
assert.equal(page.getSourceQualityText('alloha'), '');
remembered = { alloha: 1440 };
assert.equal(page.getSourceQualityText('alloha'), 'до 1440p');
page.sourceProbes = { movieId: '258687', byProvider: { alloha: { height: 2160, label: '', ok: true, ms: 400 },
    kinogo: { height: 0, label: 'WEB-DL', ok: true, ms: 600 }, exfs: { height: 0, label: '', ok: false, ms: 8000 } } };
assert.equal(page.getSourceQualityText('alloha'), 'до 2160p', 'the source\'s own answer wins over the memory');
assert.equal(page.getSourceQualityText('kinogo'), 'WEB-DL', 'a copy\'s kind when no height is named');
page.sourceProbes = { movieId: '1', byProvider: { alloha: { height: 4320, ok: true } } };
assert.equal(page.getSourceQualityHeight('alloha'), 1440, 'another title\'s answer is ignored');

// Signal: 0 after a failure, 2 with nothing but «found», otherwise 1 + 3 × the mean of known parts.
remembered = {};
page.sourceProbes = null;
page.sourceSearchTimes = null;
page.watchSourceHealth = null;
assert.equal(page.getSourceSignal('kinogo'), 2, 'a found title with nothing else known');
page.sourceSearchTimes = { movieId: '258687', byProvider: { kinogo: 400, exfs: 7600, alloha: 900 } };
page.sourceProbes = { movieId: '258687', byProvider: {
    alloha: { height: 2160, label: '', ok: true, ms: 500 },
    exfs: { height: 0, label: '', ok: false, ms: 8000 } } };
page.watchSourceHealth = { alloha: 0.95, exfs: 0.4 };
const signals = ['alloha', 'kinogo', 'exfs'].map(id => page.getSourceSignal(id));
assert.deepEqual(signals, [4, 3, 2], 'a fast 4K source that answered, a fast one with an unknown picture, a slow one that failed');
remembered = { veoveo: 720 };
assert.equal(page.getSourceSignal('veoveo'), 3, 'a 720p it played here');
page.unavailableProviderIds.add('kinogo');
assert.equal(page.getSourceSignal('kinogo'), 0, 'a source that failed for this title');
const button = { classList: { contains: name => name === 'active' } };
assert.equal(page.getSourceSignal('alloha', button, 'error'), 0, 'the playing source that failed');
assert.equal(page.getSourceSignal(null), null);
page.watchFailedSources = new Map([[258687, new Set(['parser:veoveo'])]]);
assert.equal(page.getSourceSignal('veoveo'), 0, '«Смотреть» moved on from it for this title');

// Search times are kept per title, the first answer only.
global.performance = { now: () => 1500 };
page.sourceSearchTimes = null;
page.noteSourceSearchTime({ kinopoiskId: 404900 }, 'rutube', 500);
page.noteSourceSearchTime({ kinopoiskId: 404900 }, 'rutube', 0);
assert.deepEqual(page.sourceSearchTimes, { movieId: '404900', byProvider: { rutube: 1000 } });

// Which sources can be asked: Rutube's playlist, HDRezka's streams, the Alloha balancer's page.
page.parserRegistry = { get: () => null };
page.currentSources = [
    { parserId: 'rutube', type: 'hls', url: 'https://bl.rutube.ru/route/x.m3u8' },
    { parserId: 'alloha', type: 'iframe', url: 'https://theatre.stravers.live/?token=t&token_movie=m' },
    { parserId: 'kinogo', type: 'iframe', url: 'https://api.ortified.ws/embed/movie/180' },
    { parserId: 'kinogo', type: 'iframe', url: 'https://kinogomy.stravers.live/?token_movie=m' },
    { parserId: 'veoveo', type: 'iframe', url: 'https://player.shortener2.link/balancer-api/iframe?kp=1' }
];
assert.equal(typeof page.getSourceProbeJob('rutube'), 'function');
assert.equal(typeof page.getSourceProbeJob('alloha'), 'function');
assert.equal(page.getSourceProbeJob('kinogo'), null, 'KinoGo plays its Collaps frame first: nothing to ask');
assert.equal(page.getSourceProbeJob('veoveo'), null);
assert.equal(page.getSourceProbeJob('hdrezka'), null, 'no HDRezka source, no request');

console.log('sourceSignal.test.cjs: quality from the source then memory, a signal that tells sources apart');
