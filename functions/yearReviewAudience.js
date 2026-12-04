/**
 * Numbers across the whole audience for the year in review («Сеанс года»), which the client
 * must never count by downloading other users' documents:
 *   yearReviews/{year}               {bucketHours, hoursBuckets, viewers, updatedAt}
 *   yearReviews/{year}/viewers/{uid} {match: {uid, score, common, difference, shared}, runners}
 * Hours are the minutes of films (not series) a viewer first rated in the year, from the same
 * `movieLength`/`duration` fields the profile uses. A match is the taste agreement the profile
 * shows (1 − |a − b| / 9 averaged over titles both rated, all time), among viewers active in
 * the year. Only approved accounts take part. The client side: src/pages/profile/YearReviewView.js.
 */

const MIN_YEAR_RATINGS = 5;
const MIN_MATCH_COMMON = 10;
const LIKED_RATING = 8;
const BUCKET_HOURS = 10;
const MAX_BUCKETS = 40;
const SHARED_LIMIT = 8;
const SERIES_TYPES = new Set(["tv-series", "mini-series", "animated-series", "tv"]);
// The extension's home time zone (Asia/Tbilisi, UTC+4, no daylight saving).
const ZONE_OFFSET_MS = 4 * 60 * 60 * 1000;
const STALE_MS = 20 * 60 * 60 * 1000;

function toMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.seconds === "number") return value.seconds * 1000;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

function scoreOf(rating) {
  const value = Number(rating?.rating);
  if (!Number.isFinite(value) || value <= 0) return null;
  const rounded = Math.round(value);
  return rounded >= 1 && rounded <= 10 ? rounded : null;
}

function yearBounds(year) {
  return { from: Date.UTC(year, 0, 1) - ZONE_OFFSET_MS, to: Date.UTC(year + 1, 0, 1) - ZONE_OFFSET_MS };
}

/** The local calendar date in the home zone. */
function localDate(now) {
  const shifted = new Date(now + ZONE_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/** The year the story covers on this day (24 December – 31 January), or null. */
function windowYear(now) {
  const { year, month, day } = localDate(now);
  if (month === 12 && day >= 24) return year;
  if (month === 1) return year - 1;
  return null;
}

/** The newest year a viewer can open, the same rule as the client's latestReviewYear. */
function latestReviewYear(now) {
  const { year, month, day } = localDate(now);
  return month === 12 && day >= 24 ? year : year - 1;
}

function isApproved(user) {
  return Boolean(user) && (user.approvalStatus === "approved" || !("approvalStatus" in user));
}

/** One rating per user and title: the canonical `${uid}_${movieId}` document, else the newest. */
function currentRatings(docs) {
  const byKey = new Map();
  for (const doc of docs) {
    const userId = String(doc.userId || "").trim();
    const movieId = Number(doc.movieId);
    if (!userId || !Number.isInteger(movieId) || movieId <= 0 || !scoreOf(doc)) continue;
    const key = `${userId}:${movieId}`;
    const candidate = { ...doc, movieId: String(movieId), userId, canonical: doc.id === `${userId}_${movieId}`, time: toMillis(doc.createdAt) };
    const current = byKey.get(key);
    if (!current
      || (candidate.canonical && !current.canonical)
      || (candidate.canonical === current.canonical && (toMillis(doc.updatedAt) || candidate.time) > (toMillis(current.updatedAt) || current.time))) {
      byKey.set(key, candidate);
    }
  }
  return [...byKey.values()];
}

function filmMinutes(movie) {
  if (!movie || movie.isSeries || SERIES_TYPES.has(movie.type)) return 0;
  const length = Number(movie.movieLength || movie.duration || 0);
  return Number.isFinite(length) && length > 0 && length < 1000 ? length : 0;
}

/** Taste agreement over titles both rated; null below the minimum overlap. */
function tasteMatch(own, other, minCommon = MIN_MATCH_COMMON) {
  const pairs = [];
  for (const [movieId, mine] of own) {
    const theirs = other.get(movieId);
    if (theirs) pairs.push({ movieId, mine, theirs });
  }
  if (pairs.length < minCommon) return null;
  const similarity = pairs.reduce((sum, pair) => sum + (1 - Math.abs(pair.mine - pair.theirs) / 9), 0);
  const difference = pairs.reduce((sum, pair) => sum + Math.abs(pair.mine - pair.theirs), 0) / pairs.length;
  const shared = pairs
    .filter(pair => pair.mine >= LIKED_RATING && pair.theirs >= LIKED_RATING)
    .sort((a, b) => (b.mine + b.theirs) - (a.mine + a.theirs) || a.movieId.localeCompare(b.movieId))
    .slice(0, SHARED_LIMIT)
    .map(pair => pair.movieId);
  return { score: Math.round((similarity / pairs.length) * 100), common: pairs.length, difference: Math.round(difference * 10) / 10, shared };
}

/**
 * @param {object} input
 * @param {number} input.year
 * @param {Array} input.ratings - current ratings of approved viewers (all time)
 * @param {object} input.movies - movie fields by movie ID
 * @returns {{audience: object, viewers: Map<string, object>}}
 */
function buildYearAudience({ year, ratings, movies }) {
  const { from, to } = yearBounds(year);
  const scores = new Map();
  const yearly = new Map();
  for (const rating of ratings) {
    if (!scores.has(rating.userId)) scores.set(rating.userId, new Map());
    scores.get(rating.userId).set(rating.movieId, scoreOf(rating));
    const time = rating.time ?? toMillis(rating.createdAt);
    if (time >= from && time < to) {
      const entry = yearly.get(rating.userId) || { count: 0, minutes: 0 };
      entry.count += 1;
      entry.minutes += filmMinutes(movies[rating.movieId]);
      yearly.set(rating.userId, entry);
    }
  }
  const active = [...yearly.entries()].filter(([, entry]) => entry.count >= MIN_YEAR_RATINGS).map(([userId]) => userId).sort();

  const hoursBuckets = [];
  for (const userId of active) {
    const hours = Math.round(yearly.get(userId).minutes / 60);
    const bucket = Math.min(MAX_BUCKETS - 1, Math.floor(hours / BUCKET_HOURS));
    while (hoursBuckets.length <= bucket) hoursBuckets.push(0);
    hoursBuckets[bucket] += 1;
  }

  const matches = new Map(active.map(userId => [userId, []]));
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const match = tasteMatch(scores.get(active[i]), scores.get(active[j]));
      if (!match) continue;
      matches.get(active[i]).push({ uid: active[j], ...match });
      matches.get(active[j]).push({ uid: active[i], ...match });
    }
  }
  const viewers = new Map();
  for (const userId of active) {
    const sorted = matches.get(userId).sort((a, b) => b.score - a.score || b.common - a.common || a.uid.localeCompare(b.uid));
    viewers.set(userId, sorted.length
      ? { match: sorted[0], runners: sorted.slice(1, 3).map(({ uid, score }) => ({ uid, score })) }
      : { match: null, runners: [] });
  }
  return { audience: { bucketHours: BUCKET_HOURS, hoursBuckets, viewers: active.length }, viewers };
}

/** Whether the year's documents need (re)building now: missing, or stale inside the window. */
function needsBuild(existing, year, now) {
  if (!existing) return true;
  if (windowYear(now) !== year) return false;
  return now - toMillis(existing.updatedAt) > STALE_MS;
}

/**
 * Reads what it needs with field masks and writes the year's documents.
 * @param {object} deps - {db, now, toTimestamp}
 */
async function runYearAudience({ db, now = Date.now(), toTimestamp = ms => new Date(ms), force = false, year: requested } = {}) {
  const year = requested ?? latestReviewYear(now);
  const yearRef = db.collection("yearReviews").doc(String(year));
  const existing = await yearRef.get();
  if (!force && !needsBuild(existing.exists ? existing.data() : null, year, now)) return { year, skipped: true };

  const users = await db.collection("users").select("approvalStatus").get();
  const approved = new Set(users.docs.filter(doc => isApproved(doc.data())).map(doc => doc.id));
  const ratingDocs = await db.collection("ratings").select("userId", "movieId", "rating", "createdAt", "updatedAt").get();
  const ratings = currentRatings(ratingDocs.docs.map(doc => ({ id: doc.id, ...doc.data() })))
    .filter(rating => approved.has(rating.userId));

  const { from, to } = yearBounds(year);
  const movieIds = [...new Set(ratings.filter(rating => rating.time >= from && rating.time < to).map(rating => rating.movieId))];
  const movies = {};
  for (let i = 0; i < movieIds.length; i += 300) {
    const refs = movieIds.slice(i, i + 300).map(movieId => db.collection("movies").doc(movieId));
    const snapshots = await db.getAll(...refs, { fieldMask: ["movieLength", "duration", "type", "isSeries"] });
    snapshots.forEach(snapshot => { if (snapshot.exists) movies[snapshot.id] = snapshot.data(); });
  }

  const { audience, viewers } = buildYearAudience({ year, ratings, movies });
  const stale = await yearRef.collection("viewers").select().get();
  let batch = db.batch();
  let pending = 0;
  const flush = async () => { if (pending) { await batch.commit(); batch = db.batch(); pending = 0; } };
  for (const [userId, data] of viewers) {
    batch.set(yearRef.collection("viewers").doc(userId), data);
    if (++pending >= 400) await flush();
  }
  for (const doc of stale.docs) {
    if (viewers.has(doc.id)) continue;
    batch.delete(doc.ref);
    if (++pending >= 400) await flush();
  }
  batch.set(yearRef, { ...audience, updatedAt: toTimestamp(now) });
  pending++;
  await flush();
  return { year, viewers: audience.viewers, ratings: ratings.length, movies: movieIds.length, matched: [...viewers.values()].filter(entry => entry.match).length };
}

module.exports = {
  BUCKET_HOURS,
  MIN_MATCH_COMMON,
  MIN_YEAR_RATINGS,
  buildYearAudience,
  currentRatings,
  latestReviewYear,
  needsBuild,
  runYearAudience,
  tasteMatch,
  windowYear,
};
