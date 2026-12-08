/**
 * The «Есть у N%» counters (functions/achievementStats.js) keep their own copy of the
 * catalog's ids and tier counts, because Cloud Functions cannot import the extension's
 * code. This test keeps the copy in step with src/shared/achievements/AchievementCatalog.js:
 * a new, removed or re-tiered achievement fails it until the functions list is updated
 * (and the aggregateAchievementStats and rebuildAchievementStats functions are deployed).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ACHIEVEMENTS, YEARLY_SERIES, LAST_YEAR } from '../src/shared/achievements/AchievementCatalog.js';

const require = createRequire(import.meta.url);
const stats = require('../functions/achievementStats.js');

const permanent = Object.fromEntries(ACHIEVEMENTS
    .filter(def => def.series === undefined)
    .map(def => [def.id, def.tiers.length]));
assert.deepEqual({ ...stats.ACHIEVEMENT_TIERS }, permanent,
    'functions/achievementStats.js ACHIEVEMENT_TIERS lists every permanent achievement with its tier count');

const series = Object.fromEntries(YEARLY_SERIES.map(item => [item.series, { tiers: item.tiers.length, first: item.first }]));
assert.deepEqual(JSON.parse(JSON.stringify(stats.YEARLY_SERIES)), series,
    'functions/achievementStats.js YEARLY_SERIES matches the catalog series, their tier counts and first years');

// Every achievement the catalog lists today (yearly ones up to next year) counts, with its own tiers.
// The functions take next year in UTC and the catalog in local time: around New Year a local
// clock ahead of UTC lists one more year, which the counters pick up a few hours later.
const now = new Date();
for (const def of ACHIEVEMENTS) {
    if (def.year > now.getUTCFullYear() + 1) continue;
    assert.equal(stats.tierCount(def.id, now), def.tiers.length, `${def.id} counts with ${def.tiers.length} tier(s)`);
}
for (const item of YEARLY_SERIES) {
    assert.equal(stats.tierCount(`${item.series}_${item.first - 1}`, now), 0, `${item.series} before its first year`);
    assert.equal(stats.tierCount(`${item.series}_${LAST_YEAR + 1}`, now), 0, `${item.series} after next year`);
}

console.log('Achievement stats catalog tests passed');
