import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { ACHIEVEMENTS, ACHIEVEMENTS_BY_ID, LAST_YEAR, RANK_THRESHOLDS, SERIES_BY_ID, YEARLY_SERIES, pointsFor, textKey, yearLabel } from '../src/shared/achievements/AchievementCatalog.js';
import {
    CURATED_MIN_FILMS,
    SPECTRUM_MIN_RATINGS,
    computeMetrics,
    evaluate,
    evaluateAll,
    frameChoices,
    frameLevel,
    inSeason,
    longestStreak,
    maxPoints,
    mergeUnlocks,
    metricValue,
    migrateLegacy,
    rankFor,
    rankThresholds,
    seasonYear,
    totalPoints,
    upcomingSeasonYear
} from '../src/shared/achievements/AchievementEngine.js';
import { topAchievements } from '../src/shared/achievements/AchievementShowcase.js';
import { BADGE_ICONS, renderAvatarFrame, renderBadge } from '../src/shared/achievements/AchievementBadge.js';
import { CAT_FRAME, advanceTrail, catFrameUnlocked, isBox, saysMeow, trailSteps } from '../src/shared/achievements/catTrail.js';
import { StrokeMeter } from '../src/shared/achievements/CatDen.js';
import { eyePaths, mouthPath, renderCat, renderPaws } from '../src/shared/achievements/CatDenArt.js';
import { FRAME_PARTS } from '../src/shared/achievements/CatFrameParts.js';
import { PARTS } from '../src/shared/achievements/CatPuppet.js';
import { SCENE_ICONS } from '../src/shared/achievements/AchievementScenes.js';
import { locales } from '../src/shared/i18n/locales.js';
import { filmsOfOwnRounds, participation, wonRounds } from '../src/shared/utils/marathonHistory.js';
import { GAME_IDS, gameTotals } from '../src/shared/games/gameResults.js';

// Catalog: unique ids, ascending thresholds, at most seven tiers, one-offs have one tier.
const ids = new Set();
for (const def of ACHIEVEMENTS) {
    assert.ok(!ids.has(def.id), `duplicate id ${def.id}`);
    ids.add(def.id);
    assert.ok(def.tiers.length >= 1 && def.tiers.length <= 7, def.id);
    def.tiers.forEach((value, index) => index && assert.ok(value > def.tiers[index - 1], `${def.id} thresholds ascend`));
    if (def.oneOff) assert.equal(def.tiers.length, 1, def.id);
}
assert.ok(ACHIEVEMENTS.length >= 30);

const day = (y, m, d, h = 12) => new Date(y, m, d, h).getTime();
const movies = {
    1: { year: 1965, movieLength: 120, genres: [{ name: 'драма' }], countries: [{ name: 'США' }], persons: [
        { id: 1, enProfession: 'actor' }, { id: 2, enProfession: 'director' }] },
    2: { year: 2003, movieLength: 90, genres: [{ name: 'аниме' }, { name: 'мультфильм' }], countries: [{ name: 'Япония' }], persons: [
        { id: 3, enProfession: 'actor' }, { id: 1, enProfession: 'actor' }] },
    3: { year: 2010, isSeries: true, genres: ['ужасы'], countries: ['Великобритания'] }
};
const ratings = [
    { id: 'a', movieId: 1, rating: 10, createdAt: { seconds: day(2026, 0, 1) / 1000 }, comment: 'x'.repeat(1200) },
    { id: 'b', movieId: 2, rating: '2', createdAt: new Date(day(2026, 0, 2, 3)), review: 'Неплохо' },
    { id: 'c', movieId: 3, rating: 8, createdAt: day(2026, 9, 20) }
];
const metrics = computeMetrics({
    ratings,
    movies,
    reactionSummaries: [{ total: 4 }, { total: 3 }],
    reactionsGiven: 6,
    uid: 'me',
    marathonItems: [
        { roundId: 1, state: 'watched', addedBy: 'me', kpId: 90 }, { roundId: 2, state: 'queued', addedBy: 'me', kpId: 91 }, { roundId: 3, state: 'removed', addedBy: 'me', kpId: 92 },
        // Someone else's film, rated (c, 20 October) while it was on, and one rated long before.
        { roundId: 4, state: 'watched', addedBy: 'friend', kpId: 3, selectedAt: day(2026, 9, 19), resolvedAt: day(2026, 9, 20) },
        { roundId: 5, state: 'watched', addedBy: 'friend', kpId: 1, selectedAt: day(2026, 5, 1), resolvedAt: day(2026, 5, 2) }
    ],
    watchlistCount: 12,
    watchingCount: 2,
    collections: [{ movieIds: [1, 2, 3] }, { movieIds: [3] }, { movieIds: [] }],
    pinned: [{}, {}],
    createdAt: day(2025, 0, 1),
    now: day(2026, 0, 1)
});
assert.equal(metrics.ratings, 3);
assert.equal(metrics.tens, 1);
assert.equal(metrics.lows, 1);
assert.equal(metrics.series, 1);
assert.equal(metrics.anime, 1);
assert.equal(metrics.cartoons, 0, 'an anime is not a cartoon too');
assert.equal(metrics.classics, 1);
assert.equal(metrics.countries, 3);
assert.equal(metrics.decades, 3);
assert.equal(metrics.actors, 2);
assert.equal(metrics.directors, 1, 'directors count only from films rated 8+');
assert.equal(metrics.hours, 3, 'series length is not counted; 210 minutes = 3 hours');
assert.equal(metrics.reviews, 2);
assert.equal(metrics.longReviews, 1);
assert.equal(metrics.nightRatings, 1);
assert.deepEqual(metrics.halloweenHorror, { 2026: 1 });
assert.deepEqual(metrics.newYearRatings, { 2025: 2 }, 'early January 2026 belongs to the 2025 holidays');
assert.ok(!ACHIEVEMENTS_BY_ID.new_year_2025, 'the New Year season first ran in 2026');
assert.equal(metrics.streak, 2);
assert.equal(metrics.reactionsReceived, 7);
assert.equal(metrics.reactionsGiven, 6);
assert.equal(metrics.marathonRounds, 3, 'bringing or rating a film on time counts; removed items and old ratings do not');
assert.equal(metrics.marathonWatched, 1, 'only the films one brought');
assert.equal(metrics.collections, 1, `only collections of ${CURATED_MIN_FILMS}+ films`);
assert.equal(metrics.collectionItems, 3, 'a film in two collections counts once');
assert.equal(metrics.pinned, 2);
assert.equal(metrics.accountDays, 365);
assert.equal(metrics.distinctScores, 0, `«Весь спектр» waits for ${SPECTRUM_MIN_RATINGS} ratings`);
assert.equal(metrics.marathonWins, 0, 'no scores of the company, no win');
assert.deepEqual([metrics.gamesPlayed, metrics.gamesWon, metrics.gamesTried, metrics.gameFeats], [0, 0, 0, 0]);
assert.deepEqual(metrics.yearReviewSeen, {});

// Reviews: the longer field decides, and a comment needs a few letters to be a review.
{
    const texts = computeMetrics({ ratings: [
        { id: 'r1', movieId: 1, rating: 8, comment: 'Отлично', review: 'y'.repeat(1200) },
        { id: 'r2', movieId: 1, rating: 8, comment: '.' },
        { id: 'r3', movieId: 1, rating: 8, comment: 'ок' },
        { id: 'r4', movieId: 1, rating: 8, review: 'Шедевр' }
    ] });
    assert.equal(texts.longReviews, 1, 'a long review next to a short opinion counts');
    assert.equal(texts.reviews, 2, '«.» and «ок» are not reviews');
}

// Own reactions: none on one's own review counts, received or given.
{
    const reactionMetrics = computeMetrics({
        ratings: [{ id: 'mine', movieId: 1, rating: 8, comment: 'Хороший фильм' }],
        reactionSummaries: [{ ratingId: 'mine', total: 5 }],
        reactionsGiven: [{ ratingId: 'mine', types: ['like', 'fire', 'like'] }, { ratingId: 'theirs', types: ['like'] }, { ratingId: 'other', type: 'fire' }]
    });
    assert.equal(reactionMetrics.reactionsReceived, 3, 'two kinds of my own reaction come off my review');
    assert.equal(reactionMetrics.reactionsGiven, 2, 'only reactions to other people count as given');
}

// English genres from TMDB fold into the Russian ones; anime, cartoons and horror find them.
{
    const tmdb = computeMetrics({
        ratings: [{ movieId: 7, rating: 7 }, { movieId: 8, rating: 7 }, { movieId: 9, rating: 7 }],
        movies: { 7: { genres: [{ name: 'Animation' }, { name: 'Family' }] }, 8: { genres: ['Horror', 'ужасы'] }, 9: { type: 'tv-show', genres: [] } }
    });
    assert.equal(tmdb.cartoons, 1);
    assert.equal(tmdb.genres, 3, 'Horror and «ужасы» are one genre');
    assert.equal(tmdb.series, 1, 'a TV show is a series');
}

// «Весь спектр» counts from its minimum of ratings on.
{
    const many = Array.from({ length: SPECTRUM_MIN_RATINGS }, (_, index) => ({ movieId: index, rating: (index % 10) + 1 }));
    assert.equal(computeMetrics({ ratings: many }).distinctScores, 10);
    assert.equal(computeMetrics({ ratings: many.slice(1) }).distinctScores, 0);
}

// A re-rating on a later day continues a streak.
{
    const rerated = computeMetrics({ ratings: [
        { movieId: 1, rating: 7, createdAt: day(2026, 3, 1), updatedAt: day(2026, 3, 2) },
        { movieId: 2, rating: 7, createdAt: day(2026, 3, 3) }
    ] });
    assert.equal(rerated.streak, 3);
}

// A film brought to a round still being gathered does not count the round yet.
{
    const items = [{ roundId: 7, state: 'queued', addedBy: 'me', kpId: 1 }, { roundId: 6, state: 'watched', addedBy: 'me', kpId: 2 }];
    assert.equal(participation(items, 'me', [], { roundId: 7, status: 'collecting' }).rounds, 1);
    assert.equal(participation(items, 'me', [], { roundId: 7, status: 'completed' }).rounds, 2);
    assert.equal(participation(items, 'me', []).rounds, 2, 'without the round document every round counts');
}

// «Десятка» ends at 50 tens.
assert.deepEqual(ACHIEVEMENTS_BY_ID.perfect.tiers, [1, 5, 10, 25, 50]);
assert.equal(evaluate(ACHIEVEMENTS_BY_ID.perfect, 50).tier, 5);

// Marathon wins: a finished round whose best-liked film is mine, scored by someone else too.
{
    const items = [
        // Round 1: my film 10 beats the friend's 20. Round 2: the friend's film wins.
        { roundId: 1, state: 'watched', addedBy: 'me', kpId: 10, selectedAt: day(2026, 1, 1), resolvedAt: day(2026, 1, 1, 22) },
        { roundId: 1, state: 'watched', addedBy: 'friend', kpId: 20, selectedAt: day(2026, 1, 2), resolvedAt: day(2026, 1, 2, 22) },
        { roundId: 2, state: 'watched', addedBy: 'me', kpId: 30, selectedAt: day(2026, 2, 1), resolvedAt: day(2026, 2, 1, 22) },
        { roundId: 2, state: 'watched', addedBy: 'friend', kpId: 40, selectedAt: day(2026, 2, 2), resolvedAt: day(2026, 2, 2, 22) },
        // Round 3: only I scored my film, so it is not the company's opinion.
        { roundId: 3, state: 'watched', addedBy: 'me', kpId: 50, selectedAt: day(2026, 3, 1), resolvedAt: day(2026, 3, 1, 22) },
        // Round 4 is still running: my film leads, but its winner can change.
        { roundId: 4, state: 'watched', addedBy: 'me', kpId: 60, selectedAt: day(2026, 4, 1), resolvedAt: day(2026, 4, 1, 22) }
    ];
    const score = (userId, movieId, rating, date) => ({ userId, movieId, rating, createdAt: date });
    const marathonRatings = [
        score('me', 10, 9, day(2026, 1, 2)), score('friend', 10, 9, day(2026, 1, 2)),
        score('me', 20, 6, day(2026, 1, 3)), score('friend', 20, 7, day(2026, 1, 3)),
        score('me', 30, 5, day(2026, 2, 2)), score('friend', 30, 5, day(2026, 2, 2)),
        score('me', 40, 9, day(2026, 2, 3)), score('friend', 40, 9, day(2026, 2, 3)),
        score('me', 50, 10, day(2026, 3, 2)),
        score('me', 60, 10, day(2026, 4, 2)), score('friend', 60, 10, day(2026, 4, 2))
    ];
    const wins = current => computeMetrics({ uid: 'me', marathonItems: items, marathonRatings, marathonCurrent: current }).marathonWins;
    assert.equal(wins({ roundId: 4, status: 'running' }), 1, 'only round 1: round 2 went to the friend, round 3 had no other score, round 4 runs');
    assert.equal(wins({ roundId: 4, status: 'completed' }), 2, 'a completed current round counts');
    assert.deepEqual(filmsOfOwnRounds(items, 'me', { roundId: 4, status: 'running' }).sort((a, b) => a - b), [10, 20, 30, 40, 50]);
    assert.equal(wonRounds(items, marathonRatings, 'friend', { roundId: 4, status: 'running' }), 1);
}

// Game results: only known games count; a feat is counted per game, not per result.
{
    const stats = { played: { tetris: 12, chess: 3, g2048: 1, unknown: 99 }, won: { chess: 2, g2048: 1, unknown: 5 }, feats: { tetris: true, chess: true, snake: false, unknown: true } };
    assert.deepEqual(gameTotals(stats), { played: 16, won: 3, tried: 3, feats: 2 });
    assert.deepEqual(gameTotals(undefined), { played: 0, won: 0, tried: 0, feats: 0 });
    const gameMetrics = computeMetrics({ gameStats: stats, stored: { year_review_2026: { tier: 1 } } });
    assert.deepEqual([gameMetrics.gamesPlayed, gameMetrics.gamesWon, gameMetrics.gamesTried, gameMetrics.gameFeats], [16, 3, 3, 2]);
    assert.deepEqual(gameMetrics.yearReviewSeen, { 2026: 1 }, 'the stored year review stays earned, for its year only');
    const results = evaluateAll(gameMetrics);
    assert.equal(results.find(result => result.id === 'gamer').tier, 1);
    assert.equal(results.find(result => result.id === 'game_winner').tier, 1);
    assert.equal(results.find(result => result.id === 'game_explorer').tier, 1);
    assert.equal(results.find(result => result.id === 'game_master').tier, 1);
    assert.equal(mergeUnlocks({ year_review_2026: { tier: 1, at: { 1: 'x' } } }, []).stored.year_review_2026.tier, 1, 'a one-off written by an action is kept');
    assert.ok(GAME_IDS.length === 9 && ACHIEVEMENTS_BY_ID.game_explorer.tiers.at(-1) === GAME_IDS.length - 1, 'the last tier of «Всё перепробовал» leaves out one game: «Залп» needs a live team');
    assert.ok(ACHIEVEMENTS_BY_ID.game_master.tiers.at(-1) === GAME_IDS.length - 1);
    assert.ok(ACHIEVEMENTS_BY_ID.year_review_2026.season, 'the year review has its window and stays out of the maximum, like seasonal achievements');
}

// Yearly series: one achievement per year, from the first year to the year after this one, newest first.
assert.equal(LAST_YEAR, new Date().getFullYear() + 1);
for (const series of YEARLY_SERIES) {
    const defs = ACHIEVEMENTS.filter(def => def.series === series.series);
    assert.deepEqual(defs.map(def => def.year), Array.from({ length: LAST_YEAR - series.first + 1 }, (_, index) => LAST_YEAR - index), series.series);
    for (const def of defs) {
        assert.equal(def.id, `${series.series}_${def.year}`);
        assert.equal(def.season.year, def.year);
        assert.ok(!('first' in def) && def.oneOff, def.id);
    }
    assert.ok(!ACHIEVEMENTS_BY_ID[series.series], `${series.series} has no single achievement any more`);
}
assert.equal(yearLabel(ACHIEVEMENTS_BY_ID.halloween_2026), '2026');
assert.equal(yearLabel(ACHIEVEMENTS_BY_ID.year_review_2026), '2026');
assert.equal(yearLabel(ACHIEVEMENTS_BY_ID.new_year_2026), '2026', 'the holidays are named after the year they start in');
assert.equal(yearLabel(ACHIEVEMENTS_BY_ID.rater), '');

// Seasonal windows: inclusive local days; a window crossing New Year's Eve belongs to the year it starts in.
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const NEW_YEAR = SERIES_BY_ID.new_year.season;
const HALLOWEEN = SERIES_BY_ID.halloween.season;
const REVIEW = SERIES_BY_ID.year_review.season;
assert.equal(seasonYear(NEW_YEAR, at(2026, 12, 14, 23, 59)), null);
assert.equal(seasonYear(NEW_YEAR, at(2026, 12, 15, 0, 0)), 2026);
assert.equal(seasonYear(NEW_YEAR, at(2026, 12, 31, 23, 59)), 2026);
assert.equal(seasonYear(NEW_YEAR, at(2027, 1, 1, 0, 0)), 2026);
assert.equal(seasonYear(NEW_YEAR, at(2027, 1, 14, 23, 59)), 2026);
assert.equal(seasonYear(NEW_YEAR, at(2027, 1, 15, 0, 0)), null);
assert.equal(seasonYear(NEW_YEAR, at(2027, 6, 1)), null);
assert.equal(seasonYear(NEW_YEAR, at(2027, 12, 20)), 2027);
assert.equal(seasonYear(HALLOWEEN, at(2026, 10, 16, 23, 59)), null);
assert.equal(seasonYear(HALLOWEEN, at(2026, 10, 17, 0, 0)), 2026);
assert.equal(seasonYear(HALLOWEEN, at(2026, 11, 7, 23, 59)), 2026);
assert.equal(seasonYear(HALLOWEEN, at(2026, 11, 8, 0, 0)), null);
assert.equal(seasonYear(HALLOWEEN, at(2019, 10, 31)), 2019);
assert.equal(seasonYear(REVIEW, at(2026, 12, 23, 23, 59)), null);
assert.equal(seasonYear(REVIEW, at(2027, 1, 31, 23, 59)), 2026);
assert.equal(seasonYear(NEW_YEAR, 0), null);
assert.equal(seasonYear(NEW_YEAR, Number.NaN), null);
assert.equal(inSeason(undefined, at(2026, 12, 20)), false);
// The season of a yearly achievement is that year's window only.
const newYearDef = ACHIEVEMENTS_BY_ID.new_year_2026;
assert.equal(inSeason(newYearDef.season, at(2026, 12, 20)), true);
assert.equal(inSeason(newYearDef.season, at(2027, 1, 10)), true, 'early January 2027 belongs to the 2026 holidays');
assert.equal(inSeason(newYearDef.season, at(2027, 12, 20)), false, 'the next holidays are the next achievement');
assert.equal(inSeason(newYearDef.season, at(2026, 1, 10)), false);
assert.equal(inSeason(NEW_YEAR, at(2030, 12, 20)), true, 'a series window counts any year');
// The window that runs, or else the next one to open.
assert.equal(upcomingSeasonYear(NEW_YEAR, at(2026, 12, 8)), 2026);
assert.equal(upcomingSeasonYear(NEW_YEAR, at(2027, 1, 10)), 2026);
assert.equal(upcomingSeasonYear(NEW_YEAR, at(2027, 1, 15)), 2027);
assert.equal(upcomingSeasonYear(HALLOWEEN, at(2026, 10, 20)), 2026);
assert.equal(upcomingSeasonYear(HALLOWEEN, at(2026, 12, 8)), 2027, 'after Halloween the next one is next year');
assert.equal(upcomingSeasonYear(REVIEW, at(2026, 12, 8)), 2026);
assert.equal(upcomingSeasonYear(REVIEW, at(2027, 1, 31, 23)), 2026);
assert.equal(upcomingSeasonYear(REVIEW, at(2027, 2, 1)), 2027);

// Halloween counts horror films per year: each year's window earns that year's achievement.
const horror = (year, count) => Array.from({ length: count }, (_, index) => ({ movieId: 3, rating: 6, createdAt: at(year, 10, 20 + index) }));
const spooky = computeMetrics({ ratings: [...horror(2026, 5), ...horror(2019, 2), { movieId: 1, rating: 7, createdAt: at(2026, 10, 30) }], movies });
assert.deepEqual(spooky.halloweenHorror, { 2019: 2, 2026: 5 }, 'only horror films count');
const spookyTier = id => evaluateAll(spooky).find(result => result.id === id).tier;
assert.equal(spookyTier('halloween_2026'), 1);
assert.equal(spookyTier('halloween_2027'), 0, 'next year starts from zero');
assert.equal(metricValue(spooky, ACHIEVEMENTS_BY_ID.rater), 8);

// New Year counts any rated title inside the season, cached or not.
const holidayRatings = [
    { movieId: 1, rating: 7, createdAt: { seconds: at(2026, 12, 15, 0, 5) / 1000 } },
    { movieId: 2, rating: 8, createdAt: new Date(at(2027, 1, 14, 23, 50)) },
    { movieId: 404, rating: 6, createdAt: at(2026, 12, 31, 23, 59) },
    { movieId: 3, rating: 9, createdAt: at(2027, 1, 15, 0, 1) },
    { movieId: 1, rating: 5, createdAt: at(2025, 12, 25) },
    { movieId: 2, rating: 0, createdAt: at(2026, 12, 20) },
    { movieId: 3, rating: 4 }
];
assert.deepEqual(computeMetrics({ ratings: holidayRatings, movies }).newYearRatings, { 2025: 1, 2026: 3 });
const tenEvenings = Array.from({ length: 10 }, (_, index) => ({ movieId: index + 1, rating: 7, createdAt: at(2026, 12, 28 + index, 21) }));
const holidayValue = (list, def = newYearDef) => metricValue(computeMetrics({ ratings: list }), def);
assert.equal(evaluate(newYearDef, holidayValue(tenEvenings)).tier, 1, 'ten films from 28 December to 6 January');
assert.equal(evaluate(newYearDef, holidayValue(tenEvenings.slice(1))).tier, 0);
assert.equal(holidayValue(tenEvenings, ACHIEVEMENTS_BY_ID.new_year_2027), 0);
assert.equal(newYearDef.oneOff, true);
assert.ok(!newYearDef.hidden, 'the season goal is shown before it is earned');

// Seasonal points are a bonus: they count in the total, not in the catalog's maximum.
assert.equal(maxPoints(), ACHIEVEMENTS.filter(def => !def.season && !def.bonus).reduce((sum, def) => sum + pointsFor(def, def.tiers.length), 0));
assert.equal(totalPoints({ new_year_2026: { tier: 1 }, halloween_2026: { tier: 1 }, halloween_2027: { tier: 1 } }), 300);

// An entry under a series' old id moves to the year whose window last opened by its unlock
// date, not before the series' first year, keeps its date and points and is no new unlock.
{
    const legacy = { halloween: { tier: 1, at: { 1: '2026-10-25T10:00:00.000Z' } }, rater: { tier: 1, at: { 1: 'x' } } };
    const migrated = migrateLegacy(legacy);
    const ahead = migrateLegacy({ halloween: { tier: 1, at: { 1: `${LAST_YEAR + 3}-10-25T10:00:00.000Z` } } });
    assert.deepEqual(ahead.moved, {}, 'a year the catalog does not list yet keeps the old field');
    assert.ok(ahead.stored.halloween);
    assert.deepEqual(migrated.moved, { halloween: 'halloween_2026' });
    assert.deepEqual(migrated.stored, { rater: legacy.rater, halloween_2026: legacy.halloween });
    const movedTo = (id, iso) => migrateLegacy({ [id]: { tier: 1, at: { 1: iso } } }).moved[id];
    assert.equal(movedTo('halloween', '2026-12-01T10:00:00.000Z'), 'halloween_2026', 'after the season: the one that last opened');
    assert.equal(movedTo('year_review', '2026-11-01T10:00:00.000Z'), 'year_review_2026', 'not before the first year');
    assert.equal(movedTo('new_year', '2027-01-05T10:00:00.000Z'), 'new_year_2026');
    const merged = mergeUnlocks(legacy, evaluateAll({}), '2026-12-08T00:00:00.000Z');
    assert.deepEqual(merged.unlocked, []);
    assert.deepEqual(merged.removedIds, ['halloween']);
    assert.deepEqual(merged.changedIds, ['halloween_2026']);
    assert.ok(merged.changed);
    assert.deepEqual(merged.stored.halloween_2026, legacy.halloween);
    assert.equal(totalPoints(legacy), 110, 'the old id still counts until it has moved');
    assert.equal(totalPoints(merged.stored), 110);
    const both = migrateLegacy({ halloween: { tier: 1, at: { 1: '2026-10-30T10:00:00.000Z' } }, halloween_2026: { tier: 1, at: { 1: 'kept' } } });
    assert.equal(both.stored.halloween_2026.at[1], 'kept', 'the year already earned keeps its own entry');
    assert.deepEqual(both.moved, { halloween: 'halloween_2026' });
    assert.deepEqual(mergeUnlocks({ rater: { tier: 1, at: {} } }, []).removedIds, []);
    assert.deepEqual(topAchievements(legacy).map(item => item.def.id), ['halloween_2026', 'rater'], 'the showcase reads the old id as its year');
}

// Streak: consecutive days, gaps reset it.
assert.equal(longestStreak([day(2026, 0, 1), day(2026, 0, 1, 20), day(2026, 0, 2), day(2026, 0, 3), day(2026, 0, 5)]), 3);
assert.equal(longestStreak([]), 0);

// Evaluation: tier, next threshold and progress.
const rater = ACHIEVEMENTS_BY_ID.rater;
assert.deepEqual(evaluate(rater, 0), { id: 'rater', value: 0, tier: 0, held: 0, total: 7, next: 5, progress: 0 });
const mid = evaluate(rater, 137);
assert.equal(mid.tier, 4);
assert.equal(mid.next, 250);
assert.ok(Math.abs(mid.progress - 37 / 150) < 1e-9);
assert.equal(evaluate(rater, 5000).next, null);
assert.equal(evaluate(rater, 5000).progress, 1);
assert.equal(evaluateAll(metrics).length, ACHIEVEMENTS.length);
// A held tier sets the next goal even when the value has dropped below it.
const collector = ACHIEVEMENTS_BY_ID.collector;
const dropped = evaluate(collector, 30, 2);
assert.deepEqual([dropped.tier, dropped.held, dropped.next, dropped.progress], [1, 2, 100, 0]);
assert.equal(evaluateAll({ watchlist: 30 }, { collector: { tier: 2 } }).find(result => result.id === 'collector').next, 100);

// Unlocks: new tiers get a date, tiers never go down, unchanged input is not "changed".
const first = mergeUnlocks({}, [{ id: 'rater', tier: 2 }], '2026-10-01T00:00:00.000Z');
assert.deepEqual(first.unlocked, [{ id: 'rater', tier: 1 }, { id: 'rater', tier: 2 }]);
assert.equal(first.stored.rater.tier, 2);
assert.equal(first.stored.rater.at[2], '2026-10-01T00:00:00.000Z');
const later = mergeUnlocks(first.stored, [{ id: 'rater', tier: 1 }], '2026-10-02T00:00:00.000Z');
assert.equal(later.stored.rater.tier, 2, 'tiers never decrease');
assert.equal(later.changed, false);
const third = mergeUnlocks(first.stored, [{ id: 'rater', tier: 3 }], '2026-10-03T00:00:00.000Z');
assert.deepEqual(third.unlocked, [{ id: 'rater', tier: 3 }]);
assert.equal(third.stored.rater.at[1], '2026-10-01T00:00:00.000Z', 'earlier dates are kept');
assert.equal(mergeUnlocks({ rater: { tier: 99 } }, []).stored.rater.tier, 7, 'stored tiers are clamped');

// Points.
assert.equal(pointsFor(rater, 3), 10 + 25 + 50);
assert.equal(pointsFor(ACHIEVEMENTS_BY_ID.showcase, 7), 85, 'a stored tier past the last counts as the last');
assert.equal(totalPoints({ genres: { tier: 99 } }), pointsFor(ACHIEVEMENTS_BY_ID.genres, 4));
assert.equal(totalPoints(third.stored), 85);
assert.ok(maxPoints() > 0);

// Every achievement has an icon, text in both languages and renders on every tier.
for (const def of ACHIEVEMENTS) {
    assert.ok(BADGE_ICONS.includes(def.icon), `${def.id} icon ${def.icon}`);
    for (const lang of ['ru', 'en']) {
        const item = locales[lang].achievements.items[textKey(def)];
        assert.ok(item && item.name && item.condition && item.text, `${lang} text for ${def.id}`);
        if (def.year !== undefined) assert.ok(item.name.includes('{year}'), `${lang} name of ${def.id} shows its year`);
    }
    for (let tier = 1; tier <= def.tiers.length; tier++) {
        const svg = renderBadge(def, tier);
        assert.match(svg, /^<svg class="achievement-badge"/);
        assert.ok(!svg.includes('NaN') && !svg.includes('undefined'), `${def.id} tier ${tier} renders cleanly`);
    }
}
assert.match(renderBadge(ACHIEVEMENTS_BY_ID.rater, 7, { title: 'A <b>' }), /aria-label="A b"/);

// Illustrated scenes are clipped to the frame face and every tier from I to VII renders cleanly.
for (const icon of SCENE_ICONS) {
    for (let tier = 1; tier <= 7; tier++) {
        const svg = renderBadge({ icon }, tier);
        assert.match(svg, /<clipPath id="ach\d+-clip">/, `${icon} tier ${tier} scene is clipped`);
        assert.ok(!svg.includes('NaN') && !svg.includes('undefined') && !svg.includes('${'), `${icon} tier ${tier} scene renders cleanly`);
    }
}
// Two copies of a badge on one page must not share gradient or clip ids.
const sceneIds = svg => [...svg.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
const firstIds = sceneIds(renderBadge(ACHIEVEMENTS_BY_ID.night_owl, 1));
assert.ok(firstIds.length > 0 && !sceneIds(renderBadge(ACHIEVEMENTS_BY_ID.night_owl, 1)).some(id => firstIds.includes(id)));
// An icon without a scene keeps its line glyph.
assert.ok(!renderBadge({ icon: 'unknownIcon' }, 3).includes('clipPath'));
// Every catalog achievement has an illustrated scene.
for (const def of ACHIEVEMENTS) assert.ok(SCENE_ICONS.includes(def.icon), `${def.id} has a scene`);

// Higher tiers are worth more points than lower ones.
for (let tier = 2; tier <= 7; tier++) assert.ok(pointsFor(rater, tier) - pointsFor(rater, tier - 1) > pointsFor(rater, tier - 1) - pointsFor(rater, tier - 2));

// Ranks: fixed ascending thresholds that never follow the catalog; the top one near 65% of it.
const thresholds = rankThresholds();
thresholds.forEach((value, index) => index && assert.ok(value > thresholds[index - 1]));
assert.deepEqual(thresholds, RANK_THRESHOLDS);
assert.ok(thresholds[6] < maxPoints() * 0.7, 'rank VII needs years of use, not every tier');
assert.equal(rankFor(firstStepPoints()).level, 1, 'the first rating gives rank I');
function firstStepPoints() { return totalPoints({ first_step: { tier: 1 } }); }
assert.equal(rankFor(thresholds[6] + 5000).level, 7, 'points may run past the last rank');
assert.equal(rankFor(0).level, 0);
assert.equal(rankFor(thresholds[0]).level, 1);
assert.equal(rankFor(thresholds[6]).level, 7);
assert.equal(rankFor(thresholds[6]).next, null);
assert.equal(rankFor(maxPoints() - 1).level, 7, 'the top rank does not need every tier');
const halfway = rankFor((thresholds[2] + thresholds[3]) / 2);
assert.equal(halfway.level, 3);
assert.ok(Math.abs(halfway.progress - 0.5) < 1e-9);
for (let level = 1; level <= 7; level++) assert.match(renderAvatarFrame(level), /^<svg class="rank-frame"/);

// The cat's frame comes first and needs its trail, not a rank; without a choice nothing changes.
assert.deepEqual(frameChoices(0), [CAT_FRAME, 0]);
assert.deepEqual(frameChoices(3), [CAT_FRAME, 0, 1, 2, 3], 'no frame sits between the cat and the first rank');
assert.equal(frameLevel(0, CAT_FRAME, true), CAT_FRAME);
assert.equal(frameLevel(4, CAT_FRAME, true), CAT_FRAME);
assert.equal(frameLevel(0, CAT_FRAME), 0);
assert.equal(frameLevel(4, CAT_FRAME), 4, 'a locked cat frame falls back to the rank');
assert.equal(frameLevel(0, undefined), 0);
assert.equal(frameLevel(4, null), 4);
assert.equal(frameLevel(4, 2), 2);
assert.equal(frameLevel(2, 5), 2, 'a rank not reached falls back to the current one');
assert.equal(frameLevel(2, -2), 2);
assert.equal(frameLevel(4, 0), 0, 'an explicit no-frame choice is kept');
assert.equal(frameLevel(4, 0, true), 0);
assert.equal(frameLevel(4, '0'), 4, 'only the number 0 means no frame');
assert.match(renderAvatarFrame(CAT_FRAME), /assets\/frames\/kitty-label\.webp/);
assert.match(renderAvatarFrame(CAT_FRAME, { label: false }), /assets\/frames\/kitty\.webp/);
for (const name of ['kitty', 'kitty-label']) assert.ok(existsSync(new URL(`../src/shared/assets/frames/${name}.webp`, import.meta.url)), name);

// The cat trail: «мяу» as a word of its own, then a box with a film, in this order.
for (const text of ['мяу', 'Ну МЯУ!!!', 'мяяяу', 'мяу-мяу', 'Meow.', 'кот сказал "мяу"']) assert.ok(saysMeow(text), text);
for (const text of ['мяукать', 'замяукал', 'homeowner', 'который', '', null]) assert.ok(!saysMeow(text), String(text));
for (const name of ['Коробка', 'моя коробка!', 'КОРОБОЧКА', 'Картонная коробка с кино', 'The Box']) assert.ok(isBox({ name, movieIds: [1] }), name);
assert.ok(!isBox({ name: 'Коробка', movieIds: [] }), 'an empty box is not enough');
for (const name of ['Коробейники', 'Xbox', 'Боксёры', '']) assert.ok(!isBox({ name, movieIds: [1] }), name);
const meow = { rating: 7, comment: 'Мяу', createdAt: 1 };
const box = { name: 'Коробка', movieIds: [1] };
assert.equal(advanceTrail(0, { ratings: [], collections: [box] }), 0, 'the box waits for the call');
assert.equal(advanceTrail(0, { ratings: [meow] }), 1);
assert.equal(advanceTrail(0, { ratings: [{ review: 'мяу' }], collections: [box] }), 2);
assert.equal(advanceTrail(1, { ratings: [], collections: [box] }), 2, 'a passed step survives a deleted review');
const trailDef = ACHIEVEMENTS_BY_ID.cat_trail;
const trailResults = value => [evaluate(trailDef, value)];
const afterCall = mergeUnlocks({}, trailResults(1));
assert.deepEqual(afterCall.unlocked, []);
assert.deepEqual(afterCall.changedIds, ['cat_trail']);
assert.equal(trailSteps(afterCall.stored), 1);
assert.equal(totalPoints(afterCall.stored), 0, 'steps alone are worth nothing');
assert.equal(mergeUnlocks(afterCall.stored, trailResults(0)).changed, false, 'steps never go down');
assert.equal(trailSteps(mergeUnlocks(afterCall.stored, trailResults(0)).stored), 1);
assert.equal(trailSteps({ cat_trail: { steps: 3 } }), 2, 'the last step needs the tier');
const petted = { cat_trail: { tier: 1, steps: 3, at: { 1: 'x' } } };
assert.ok(catFrameUnlocked(petted) && !catFrameUnlocked(afterCall.stored));
assert.deepEqual(mergeUnlocks(petted, trailResults(3)).stored.cat_trail, petted.cat_trail);
assert.equal(computeMetrics({ ratings: [meow], collections: [box] }).catTrail, 2);

// Petting: a slow pass counts once per direction; hurrying startles.
const pass = (meter, from, to, start, ms, samples = 10) => Array.from({ length: samples + 1 }, (_, i) =>
    meter.move(from + (to - from) * i / samples, start + ms * i / samples)).filter(Boolean);
const hand = new StrokeMeter();
assert.deepEqual(pass(hand, 250, 390, 0, 400), ['stroke']);
assert.deepEqual(pass(hand, 390, 430, 410, 200), [], 'the same direction is still the same stroke');
assert.deepEqual(pass(hand, 430, 260, 620, 400), ['stroke']);
assert.deepEqual(pass(new StrokeMeter(), 250, 280, 0, 300), [], 'too short to be a stroke');
assert.equal(pass(new StrokeMeter(), 200, 440, 0, 50)[0], 'startle');

// The drawing needs no filters (they stall the first frames); every part the puppet moves is there once, every reference resolves, and two drawings share no ids.
const drawings = [renderCat(), renderCat({ compact: true })];
for (const svg of drawings) {
    assert.ok(!/NaN|undefined|\$\{|<filter/.test(svg));
    for (const part of PARTS) assert.equal(svg.split(`data-cat="${part}"`).length, 2, part);
    const known = new Set([...svg.matchAll(/ id="([^"]+)"/g)].map(match => match[1]));
    for (const [, id] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(known.has(id), id);
}
const idsOf = svg => [...svg.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
assert.ok(!idsOf(drawings[0]).some(id => idsOf(drawings[1]).includes(id)));
assert.equal(renderPaws(3).split('class="cat-paw"').length, 4);
// Eyelids: any mix of shapes is one path with the same points, and a closed eye is nearly a line.
const heightOf = options => {
    const numbers = eyePaths(options).outline.match(/-?[\d.]+/g).map(Number);
    assert.equal(numbers.length, 26);
    assert.ok(numbers.every(Number.isFinite));
    // From the middle of the upper lid to the middle of the lower one.
    return numbers[19] - numbers[7];
};
for (const way of [{}, { happy: 1 }, { tense: 1 }, { happy: 0.5, tense: 0.3 }]) {
    const open = heightOf(way);
    const half = heightOf({ ...way, lid: 0.5 });
    const shut = heightOf({ ...way, lid: 1 });
    assert.ok(open > 40 && half < open && half > 8 && shut < 2, JSON.stringify([way, open, half, shut]));
}
assert.ok(heightOf({ wide: 1 }) > heightOf({}));
assert.ok(!/NaN/.test(mouthPath({ smile: 1, open: 1 })));
for (const { name, picture = name } of FRAME_PARTS) assert.ok(existsSync(new URL(`../src/shared/assets/frames/kitty/${picture}.webp`, import.meta.url)), picture);
assert.deepEqual(Object.keys(locales.ru.achievements.cat).sort(), Object.keys(locales.en.achievements.cat).sort());

// The card and the dialog say when a seasonal achievement can be earned.
globalThis.document = { getElementById: () => null, addEventListener() {} };
const { AchievementsView } = await import('../src/shared/achievements/AchievementsView.js');
const viewFor = lang => new AchievementsView({
    i18n: { currentLocale: lang, get: key => key.split('.').reduce((node, part) => node?.[part], locales[lang]) },
    db: null,
    profileService: null
});
const ruView = viewFor('ru');
const enView = viewFor('en');
// A running season is marked; one still to come is a plain chip.
const chip = text => `<span class="ach-chip">${text}</span>`;
const live = text => `<span class="ach-chip ach-chip--live">${text}</span>`;
assert.equal(ruView.seasonChip(newYearDef, at(2026, 11, 17)), chip('Откроется 15 декабря'));
assert.equal(ruView.seasonChip(newYearDef, at(2026, 12, 15, 0, 0)), live('Идёт до 14 января'));
assert.equal(ruView.seasonChip(newYearDef, at(2027, 1, 14, 23, 59)), live('Идёт до 14 января'));
assert.equal(ruView.seasonChip(newYearDef, at(2027, 1, 15, 0, 0)), chip('Откроется 15 декабря'));
assert.equal(enView.seasonChip(newYearDef, at(2026, 11, 17)), chip('Opens 15 December'));
assert.equal(enView.seasonChip(newYearDef, at(2026, 12, 20)), live('Until 14 January'));
assert.equal(ruView.item('new_year_2026', 'condition', { n: 10, ...ruView.seasonDates(newYearDef) }), 'Оценить 10 фильмов с 15 декабря по 14 января');
assert.equal(enView.item('new_year_2026', 'condition', { n: 10, ...enView.seasonDates(newYearDef) }), 'Rate 10 films between 15 December and 14 January');
assert.match(ruView.cardHTML(newYearDef), /<span class="ach-chip( ach-chip--live)?">(Откроется 15 декабря|Идёт до 14 января)<\/span>/);
// A secret one shows its season too, so nobody misses it for a year.
assert.equal(ruView.seasonChip(ACHIEVEMENTS_BY_ID.halloween_2026, at(2026, 10, 20)), live('Идёт до 7 ноября'));
assert.equal(ruView.seasonChip(rater, at(2026, 12, 20)), '');
// A yearly achievement is named with its year and reads its series' texts.
assert.equal(ruView.item('new_year_2026', 'name'), 'Кино под ёлкой 2026');
assert.equal(ruView.item('halloween_2027', 'name'), 'Хэллоуин 2027');
assert.equal(ruView.item('year_review_2026', 'name'), 'Итоги года 2026');
const reviewDef = ACHIEVEMENTS_BY_ID.year_review_2026;
assert.equal(ruView.item(reviewDef.id, 'condition', ruView.seasonDates(reviewDef)), 'Открыть «Сеанс года 2026» с 24 декабря по 31 января');
assert.equal(enView.item(reviewDef.id, 'condition', enView.seasonDates(reviewDef)), 'Open your 2026 in film between 24 December and 31 January');
assert.equal(enView.item('rater', 'name'), locales.en.achievements.items.rater.name);
ruView.stored = { new_year_2026: { tier: 1, at: { 1: '2026-12-20T18:00:00.000Z' } } };
assert.equal(ruView.seasonChip(newYearDef, at(2026, 12, 20)), '', 'an earned achievement needs no dates');

// The page lists every lasting achievement and, of a yearly series, the years earned plus the
// one that runs now or opens next; a missed year is not listed.
ruView.stored = { halloween_2026: { tier: 1, at: { 1: '2026-10-30T18:00:00.000Z' } } };
const yearlyShown = now => ruView.visibleDefs(now).filter(def => def.year !== undefined).map(def => def.id);
assert.deepEqual(yearlyShown(at(2026, 12, 8)), ['year_review_2026', 'halloween_2027', 'halloween_2026', 'new_year_2026']);
assert.deepEqual(yearlyShown(at(2027, 1, 20)), ['year_review_2026', 'halloween_2027', 'halloween_2026', 'new_year_2027']);
assert.deepEqual(yearlyShown(at(2027, 2, 1)), ['year_review_2027', 'halloween_2027', 'halloween_2026', 'new_year_2027']);
assert.equal(ruView.visibleDefs(at(2026, 12, 8)).filter(def => def.year === undefined).length, ACHIEVEMENTS.filter(def => def.year === undefined).length);

console.log('Achievement engine tests passed');
