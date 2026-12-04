const assert = require("node:assert/strict");
const {
  BUCKET_HOURS,
  buildYearAudience,
  currentRatings,
  latestReviewYear,
  needsBuild,
  tasteMatch,
  windowYear,
} = require("../yearReviewAudience");

// Noon in Tbilisi (UTC+4) on a calendar date.
const at = (year, month, day, hour = 12) => Date.UTC(year, month - 1, day, hour - 4);

// ---- The window, in the extension's home zone -------------------------------------
assert.equal(windowYear(at(2026, 12, 23)), null);
assert.equal(windowYear(at(2026, 12, 24, 0)), 2026);
assert.equal(windowYear(at(2027, 1, 31, 23)), 2026);
assert.equal(windowYear(at(2027, 2, 1, 0)), null);
assert.equal(latestReviewYear(at(2026, 12, 4)), 2025);
assert.equal(latestReviewYear(at(2026, 12, 24)), 2026);
assert.equal(latestReviewYear(at(2027, 1, 10)), 2026);

// Built once for a finished year; rebuilt daily only inside the window.
assert.equal(needsBuild(null, 2025, at(2026, 12, 4)), true);
assert.equal(needsBuild({ updatedAt: at(2026, 6, 1) }, 2025, at(2026, 12, 4)), false);
assert.equal(needsBuild({ updatedAt: at(2026, 12, 25, 1) }, 2026, at(2026, 12, 25, 10)), false);
assert.equal(needsBuild({ updatedAt: at(2026, 12, 24, 1) }, 2026, at(2026, 12, 25, 10)), true);

// ---- One current rating per user and title ----------------------------------------
const current = currentRatings([
  { id: "a_1", userId: "a", movieId: 1, rating: 9, createdAt: at(2026, 3, 1) },
  { id: "legacy", userId: "a", movieId: "1", rating: 4, createdAt: at(2026, 4, 1) },
  { id: "x", userId: "b", movieId: 2, rating: 3, createdAt: at(2026, 1, 1) },
  { id: "y", userId: "b", movieId: 2, rating: 7, createdAt: at(2026, 2, 1) },
  { id: "z", userId: "b", movieId: 3, rating: 0 },
  { id: "w", userId: "", movieId: 4, rating: 5 },
]);
assert.deepEqual(current.map(rating => [rating.userId, rating.movieId, rating.rating]).sort(), [["a", "1", 9], ["b", "2", 7]]);

// ---- Taste match, the profile's formula ---------------------------------------------
const scores = entries => new Map(entries.map(([movieId, score]) => [String(movieId), score]));
assert.equal(tasteMatch(scores([[1, 9]]), scores([[1, 9]])), null, "too few titles in common");
const same = tasteMatch(scores([[1, 9], [2, 8], [3, 2]]), scores([[1, 9], [2, 8], [3, 5]]), 3);
assert.equal(same.score, Math.round(((1 + 1 + (1 - 3 / 9)) / 3) * 100));
assert.equal(same.common, 3);
assert.equal(same.difference, 1);
assert.deepEqual(same.shared, ["1", "2"]);

// ---- The audience ----------------------------------------------------------------
const movies = {};
for (let id = 1; id <= 30; id++) movies[String(id)] = { movieLength: 120 };
movies["30"] = { type: "tv-series", movieLength: 45 };
const ratings = [];
const rate = (userId, movieId, rating, time) => ratings.push({ userId, movieId: String(movieId), rating, time });
// a and b rate the same 12 films alike; c rates them the other way round; d rates too little.
for (let id = 1; id <= 12; id++) {
  rate("a", id, 8 + (id % 3 === 0 ? 1 : 0), at(2026, 2, id));
  rate("b", id, 8 + (id % 3 === 0 ? 1 : 0), at(2026, 3, id));
  rate("c", id, 2, at(2026, 4, id));
}
rate("a", 30, 9, at(2026, 5, 1)); // a series: no hours
rate("d", 1, 9, at(2026, 6, 1));
rate("e", 1, 9, at(2025, 6, 1)); // another year
for (let id = 13; id <= 17; id++) rate("e", id, 7, at(2025, 7, id));

const { audience, viewers } = buildYearAudience({ year: 2026, ratings, movies });
assert.equal(audience.bucketHours, BUCKET_HOURS);
assert.equal(audience.viewers, 3, "a, b and c rated at least five titles in 2026");
// 12 films × 2 h = 24 h each → bucket 2 for all three.
assert.deepEqual(audience.hoursBuckets, [0, 0, 3]);
assert.equal(viewers.get("a").match.uid, "b");
assert.equal(viewers.get("a").match.score, 100);
assert.equal(viewers.get("a").match.common, 12);
assert.equal(viewers.get("a").match.shared.length, 8);
assert.deepEqual(viewers.get("a").runners, [{ uid: "c", score: Math.round((1 - (76 / 12) / 9) * 100) }]);
assert.equal(viewers.has("d"), false);
assert.equal(viewers.has("e"), false);

const lastYear = buildYearAudience({ year: 2025, ratings, movies });
assert.equal(lastYear.audience.viewers, 1);
assert.deepEqual(lastYear.viewers.get("e"), { match: null, runners: [] });

console.log("yearReviewAudience tests passed");
