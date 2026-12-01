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
remembered = { alloha: 1440 };
assert.equal(page.getSourceQualityHeight('alloha'), 1440);
page.sourceReportedQuality = { movieId: '258687', byProvider: { alloha: 1080 } };
assert.equal(page.getSourceQualityHeight('alloha'), 1080, 'the source\'s own answer wins over the memory');
page.sourceReportedQuality = { movieId: '1', byProvider: { alloha: 2160 } };
assert.equal(page.getSourceQualityHeight('alloha'), 1440, 'another title\'s answer is ignored');

// Signal: found = 2; fast search +1, slow −1; played here +1; the provider's week ±1; failure 0.
remembered = {};
page.sourceSearchTimes = null;
page.watchSourceHealth = null;
assert.equal(page.getSourceSignal('kinogo'), 2, 'a found title with nothing else known');
page.sourceSearchTimes = { movieId: '258687', byProvider: { kinogo: 900, exfs: 7000 } };
assert.equal(page.getSourceSignal('kinogo'), 3);
assert.equal(page.getSourceSignal('exfs'), 1);
remembered = { kinogo: 2160 };
page.watchSourceHealth = { kinogo: 0.95, exfs: 0.3 };
assert.equal(page.getSourceSignal('kinogo'), 4, 'capped at four');
assert.equal(page.getSourceSignal('exfs'), 1, 'never below one while it has not failed');
page.unavailableProviderIds.add('kinogo');
assert.equal(page.getSourceSignal('kinogo'), 0, 'a source that failed for this title shows no signal');
const button = { classList: { contains: name => name === 'active' } };
assert.equal(page.getSourceSignal('exfs', button, 'error'), 0, 'the playing source that failed');
assert.equal(page.getSourceSignal(null), null);

// Search times are kept per title, the first answer only.
global.performance = { now: () => 1500 };
page.sourceSearchTimes = null;
page.noteSourceSearchTime({ kinopoiskId: 404900 }, 'rutube', 500);
page.noteSourceSearchTime({ kinopoiskId: 404900 }, 'rutube', 0);
assert.deepEqual(page.sourceSearchTimes, { movieId: '404900', byProvider: { rutube: 1000 } });

console.log('sourceSignal.test.cjs: quality from the source then memory, signal from this title\'s search, plays and failures');
