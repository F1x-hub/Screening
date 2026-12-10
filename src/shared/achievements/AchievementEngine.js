/**
 * Achievement progress: pure functions from plain data (rating documents,
 * shared movie documents, reaction summaries, marathon items, list counts) to
 * the value of every metric and the reached tier of every achievement.
 * Persistence and Firestore reads live elsewhere, so this file is testable.
 */
import { ACHIEVEMENTS, ACHIEVEMENTS_BY_ID, RANK_THRESHOLDS, SERIES_BY_ID, clampTier, pointsFor } from './AchievementCatalog.js';
import { CAT_FRAME, advanceTrail, trailSteps } from './catTrail.js';
import { participation, wonRounds } from '../utils/marathonHistory.js';
import { gameTotals } from '../games/gameResults.js';
import { countryKey, filmCountries } from '../data/countries.js';

const SERIES_TYPES = new Set(['tv-series', 'mini-series', 'animated-series', 'tv', 'tv-show']);
const DAY_MS = 24 * 60 * 60 * 1000;
/** «Весь спектр» is a look at a taste, not a first task: it waits for this many ratings. */
export const SPECTRUM_MIN_RATINGS = 50;
/** A comment counts as a review once it says something: «.» or «ок» do not. */
export const REVIEW_MIN_LETTERS = 3;
/** A review this long, in characters, makes a «Писатель». */
export const LONG_REVIEW_CHARS = 1000;
/** A collection counts for «Куратор» with at least this many films. */
export const CURATED_MIN_FILMS = 3;

/**
 * Genres come in Kinopoisk's Russian names; TMDB's English ones (and its TV pairs)
 * are folded into them, so one genre counts once and «аниме», «мультфильм» and
 * «ужасы» are found whatever the source.
 */
const GENRE_ALIASES = {
    action: 'боевик', adventure: 'приключения', 'action & adventure': 'боевик', animation: 'мультфильм',
    anime: 'аниме', biography: 'биография', comedy: 'комедия', crime: 'криминал', documentary: 'документальный',
    drama: 'драма', family: 'семейный', fantasy: 'фэнтези', 'film-noir': 'фильм-нуар', history: 'история',
    horror: 'ужасы', kids: 'детский', music: 'музыка', musical: 'мюзикл', mystery: 'детектив', news: 'новости',
    reality: 'реальное тв', romance: 'мелодрама', 'science fiction': 'фантастика', 'sci-fi': 'фантастика',
    'sci-fi & fantasy': 'фантастика', sport: 'спорт', talk: 'ток-шоу', thriller: 'триллер', war: 'военный',
    'war & politics': 'военный', western: 'вестерн'
};

export function toMillis(value) {
    if (!value) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.toDate === 'function') return value.toDate().getTime();
    if (typeof value === 'object' && Number.isFinite(value.seconds)) return value.seconds * 1000;
    if (value instanceof Date) return value.getTime();
    const parsed = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function scoreOf(rating) {
    const value = Number(rating?.rating);
    if (!Number.isFinite(value) || value <= 0) return null;
    const rounded = Math.round(value);
    return rounded >= 1 && rounded <= 10 ? rounded : null;
}

const names = list => (Array.isArray(list) ? list : [])
    .map(item => String(item?.name ?? item ?? '').trim().toLowerCase())
    .filter(Boolean);
const genreNames = list => [...new Set(names(list).map(name => GENRE_ALIASES[name] || name))];
const letters = text => (String(text).match(/\p{L}/gu) || []).length;

/** Distinct reaction kinds of one reaction document (at most three). */
function reactionKinds(reaction) {
    const types = Array.isArray(reaction?.types) ? reaction.types : [reaction?.type];
    return Math.min(3, new Set(types.map(type => String(type ?? '').trim()).filter(Boolean)).size);
}

/**
 * Reactions received on one's reviews and given to other people's. `reactionsGiven` is
 * the user's own reaction documents ({ratingId, types}); a reaction to one's own review
 * counts on neither side, and its kinds come off that review's summary. A bare number
 * (an older caller) is taken as it is.
 */
function reactionTotals(summaries, reactionsGiven, ownRatingIds) {
    const received = summaries.reduce((sum, summary) => sum + (Number(summary?.total) || 0), 0);
    if (!Array.isArray(reactionsGiven)) return { received, given: Number(reactionsGiven) || 0 };
    const summarized = new Set(summaries.map(summary => String(summary?.ratingId ?? '')).filter(Boolean));
    let given = 0;
    let ownOnOwn = 0;
    for (const reaction of reactionsGiven) {
        const ratingId = String(reaction?.ratingId ?? '');
        if (!ownRatingIds.has(ratingId)) given++;
        else if (summarized.has(ratingId)) ownOnOwn += reactionKinds(reaction);
    }
    return { received: Math.max(0, received - ownOnOwn), given };
}

function movieFor(movies, movieId) {
    if (!movies || movieId == null) return null;
    return movies[movieId] || movies[String(movieId)] || movies[Number(movieId)] || null;
}

/** Longest run of consecutive calendar days (local time) with a rating or a re-rating. */
export function longestStreak(timestamps) {
    const days = [...new Set(timestamps.filter(Boolean).map(time => {
        const date = new Date(time);
        return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
    }))].sort((a, b) => a - b);
    let best = 0;
    let run = 0;
    for (let index = 0; index < days.length; index++) {
        run = index > 0 && days[index] - days[index - 1] === 1 ? run + 1 : 1;
        best = Math.max(best, run);
    }
    return best;
}

const validDate = time => {
    const date = new Date(time);
    return time && !Number.isNaN(date.getTime()) ? date : null;
};
const opening = (season, year) => new Date(year, season.start.month - 1, season.start.day);

/**
 * The year of the catalog `season` window a moment falls in, by local calendar
 * day, or null outside every window. A window crossing New Year's Eve belongs to
 * the year it starts in, like the seasons of SeasonalThemeService.
 */
export function seasonYear(season, time) {
    const date = validDate(time);
    if (!season || !date) return null;
    const crosses = season.end.month < season.start.month;
    const startYear = crosses && date.getMonth() + 1 < season.start.month ? date.getFullYear() - 1 : date.getFullYear();
    const dayAfterEnd = new Date(crosses ? startYear + 1 : startYear, season.end.month - 1, season.end.day + 1);
    return date >= opening(season, startYear) && date < dayAfterEnd ? startYear : null;
}

/** Whether a moment falls in a season; the season of a yearly achievement counts only its own year. */
export function inSeason(season, time) {
    const year = seasonYear(season, time);
    return year !== null && (season.year === undefined || year === season.year);
}

/** The year of the window that runs at a moment, or else of the next one to open. */
export function upcomingSeasonYear(season, time) {
    const running = seasonYear(season, time);
    if (running !== null) return running;
    const date = validDate(time) || new Date();
    return date < opening(season, date.getFullYear()) ? date.getFullYear() : date.getFullYear() + 1;
}

/** The year of the last window opened by a moment (the running one included). */
function openedSeasonYear(season, time) {
    const date = validDate(time) || new Date();
    return seasonYear(season, date) ?? (date >= opening(season, date.getFullYear()) ? date.getFullYear() : date.getFullYear() - 1);
}

const HALLOWEEN = SERIES_BY_ID.halloween.season;
const NEW_YEAR = SERIES_BY_ID.new_year.season;
const bump = (counts, year) => { counts[year] = (counts[year] || 0) + 1; };

/**
 * Stored entries under a yearly series' old single id (`halloween`) moved to the
 * year whose window last opened by their unlock date, but not before the series'
 * first year. An entry the year already has is kept as it is.
 * @returns {{stored: Object, moved: Object<string, string>}} moved: old id → its year's id, so the
 *   old field can be deleted; an entry whose year the catalog does not list yet stays where it is
 */
export function migrateLegacy(stored = {}) {
    const source = stored && typeof stored === 'object' ? stored : {};
    const next = { ...source };
    const moved = {};
    for (const [id, series] of Object.entries(SERIES_BY_ID)) {
        const entry = source[id];
        if (!entry) continue;
        const target = `${id}_${Math.max(series.first, openedSeasonYear(series.season, entry.at?.[1]))}`;
        // A year the catalog does not list yet (a clock running ahead) keeps the old field for later.
        if (!ACHIEVEMENTS_BY_ID[target]) continue;
        delete next[id];
        moved[id] = target;
        if (!(Number(next[target]?.tier) > 0)) next[target] = entry;
    }
    return { stored: next, moved };
}

/**
 * Every metric the catalog counts.
 * @param {Object} data - { uid, ratings, movies, reactionSummaries, reactionsGiven, marathonItems (of every round),
 *   marathonRatings (everyone's ratings of filmsOfOwnRounds), marathonCurrent (the current round document),
 *   watchlistCount, watchingCount, collections, catTrail (steps already passed), pinned, createdAt,
 *   gameStats (the user document's), stored (achievements already stored), now }
 */
export function computeMetrics(data = {}) {
    const ratings = Array.isArray(data.ratings) ? data.ratings : [];
    const movies = data.movies || {};
    const now = Number(data.now) || Date.now();
    const countries = new Set();
    const genres = new Set();
    const decades = new Set();
    const actors = new Set();
    const directors = new Set();
    const scores = new Set();
    // halloweenHorror and newYearRatings count per season year: {2026: 3}.
    const metrics = {
        ratings: 0, series: 0, tens: 0, lows: 0, classics: 0, anime: 0, cartoons: 0,
        reviews: 0, longReviews: 0, nightRatings: 0, halloweenHorror: {}, newYearRatings: {}, hours: 0
    };
    let minutes = 0;
    const times = [];

    for (const rating of ratings) {
        const score = scoreOf(rating);
        if (!score) continue;
        metrics.ratings++;
        scores.add(score);
        if (score === 10) metrics.tens++;
        if (score <= 3) metrics.lows++;
        const time = toMillis(rating.createdAt);
        // A changed score is a day with a rating too: re-rating keeps `createdAt`.
        const changed = toMillis(rating.updatedAt);
        if (changed && changed !== time) times.push(changed);
        if (time) {
            times.push(time);
            const hour = new Date(time).getHours();
            if (hour >= 2 && hour < 5) metrics.nightRatings++;
            const newYear = seasonYear(NEW_YEAR, time);
            if (newYear !== null) bump(metrics.newYearRatings, newYear);
        }
        // The short opinion and the long review are separate fields: either may make it count.
        const texts = [rating.comment, rating.review].filter(value => typeof value === 'string').map(value => value.trim());
        if (texts.some(text => letters(text) >= REVIEW_MIN_LETTERS)) metrics.reviews++;
        if (texts.some(text => Array.from(text).length >= LONG_REVIEW_CHARS)) metrics.longReviews++;

        const movie = movieFor(movies, rating.movieId);
        if (!movie) continue;
        const movieGenres = genreNames(movie.genres);
        movieGenres.forEach(genre => genres.add(genre));
        // One country however the catalogue spells it: «США» and «United States of America».
        filmCountries(movie).map(countryKey).filter(Boolean).forEach(country => countries.add(country));
        const isSeries = Boolean(movie.isSeries || SERIES_TYPES.has(movie.type));
        if (isSeries) metrics.series++;
        // Anime has an achievement of its own, so «Мультипликатор» leaves it out.
        const isAnime = movieGenres.includes('аниме') || movie.type === 'anime';
        if (isAnime) metrics.anime++;
        else if (movieGenres.includes('мультфильм') || movie.type === 'cartoon' || movie.type === 'animated-series') metrics.cartoons++;
        const halloween = movieGenres.includes('ужасы') ? seasonYear(HALLOWEEN, time) : null;
        if (halloween !== null) bump(metrics.halloweenHorror, halloween);
        const year = Number(movie.year);
        if (Number.isInteger(year) && year >= 1880 && year <= 2100) {
            decades.add(Math.floor(year / 10));
            if (year < 1970) metrics.classics++;
        }
        const length = Number(movie.movieLength || movie.duration || 0);
        if (!isSeries && length > 0 && length < 1000) minutes += length;
        const persons = Array.isArray(movie.persons) ? movie.persons : [];
        persons.forEach(person => {
            const id = Number(person?.id);
            if (!Number.isInteger(id) || id <= 0) return;
            const profession = String(person?.enProfession || '').toLowerCase();
            if (profession === 'actor') actors.add(id);
            if (profession === 'director' && score >= 8) directors.add(id);
        });
    }

    const summaries = Array.isArray(data.reactionSummaries) ? data.reactionSummaries : [];
    const reactions = reactionTotals(summaries, data.reactionsGiven, new Set(ratings.map(rating => rating?.id).filter(Boolean).map(String)));
    const marathon = participation(data.marathonItems, data.uid, ratings, data.marathonCurrent);
    const collections = Array.isArray(data.collections) ? data.collections : [];
    const filmsOf = collection => (Array.isArray(collection?.movieIds) ? collection.movieIds : []).map(String);
    const createdAt = toMillis(data.createdAt);
    const games = gameTotals(data.gameStats);
    const stored = migrateLegacy(data.stored).stored;

    return {
        ...metrics,
        hours: Math.floor(minutes / 60),
        streak: longestStreak(times),
        countries: countries.size,
        genres: genres.size,
        decades: decades.size,
        actors: actors.size,
        directors: directors.size,
        distinctScores: metrics.ratings >= SPECTRUM_MIN_RATINGS ? scores.size : 0,
        reactionsReceived: reactions.received,
        reactionsGiven: reactions.given,
        marathonRounds: marathon.rounds,
        marathonWatched: marathon.broughtWatched,
        marathonWins: wonRounds(data.marathonItems, data.marathonRatings, data.uid, data.marathonCurrent),
        gamesPlayed: games.played,
        gamesWon: games.won,
        gamesTried: games.tried,
        gameFeats: games.feats,
        // Written once a year by YearReviewLauncher when that year's review is opened; the recompute only keeps it.
        yearReviewSeen: Object.fromEntries(ACHIEVEMENTS
            .filter(def => def.series === 'year_review' && Number(stored[def.id]?.tier) > 0)
            .map(def => [def.year, 1])),
        watchlist: Number(data.watchlistCount) || 0,
        watching: Number(data.watchingCount) || 0,
        // An empty collection, or one film in four collections, is not curating.
        collections: collections.filter(collection => new Set(filmsOf(collection)).size >= CURATED_MIN_FILMS).length,
        collectionItems: new Set(collections.flatMap(filmsOf)).size,
        catTrail: advanceTrail(data.catTrail, { ratings, collections }),
        pinned: Array.isArray(data.pinned) ? data.pinned.length : 0,
        accountDays: createdAt ? Math.max(0, Math.floor((now - createdAt) / DAY_MS)) : 0
    };
}

/**
 * Reached tier, next threshold and progress of one achievement for a metric value.
 * `tier` is what the value reaches now; `held` also counts a stored tier, which never
 * goes down, so the next goal is the tier after the one already held even when the
 * value has dropped (fewer bookmarks than when the tier was earned).
 */
export function evaluate(def, value, storedTier = 0) {
    const tier = def.tiers.filter(threshold => value >= threshold).length;
    const held = Math.max(tier, clampTier(def, storedTier));
    const next = def.tiers[held] ?? null;
    const previous = held > 0 ? def.tiers[held - 1] : 0;
    const progress = next === null ? 1 : Math.max(0, Math.min(1, (value - previous) / (next - previous)));
    return { id: def.id, value, tier, held, total: def.tiers.length, next, progress };
}

/** A metric's value for one achievement: a yearly one reads its year's count. */
export function metricValue(metrics, def) {
    const value = metrics?.[def.metric];
    return Number(def.year === undefined ? value : value?.[def.year]) || 0;
}

/** Every achievement for a set of metrics; `stored` (the record so far) sets the next goals. */
export function evaluateAll(metrics, stored = {}) {
    const held = migrateLegacy(stored).stored;
    return ACHIEVEMENTS.map(def => evaluate(def, metricValue(metrics, def), held?.[def.id]?.tier));
}

/**
 * Merges freshly computed tiers into the stored record. Tiers and trail steps
 * never go down (an earned tier stays earned after a rating is deleted) and each
 * newly reached tier gets an unlock date. Entries under a yearly series' old id
 * move to their year (migrateLegacy) without a new unlock.
 * @returns {{ stored: Object, unlocked: Array<{id, tier}>, changedIds: string[], removedIds: string[], changed: boolean }}
 *   removedIds: stored fields that no longer belong to the record
 */
export function mergeUnlocks(storedBefore = {}, results = [], nowIso = new Date().toISOString()) {
    const { stored, moved } = migrateLegacy(storedBefore);
    const removedIds = Object.keys(moved);
    const next = {};
    const unlocked = [];
    const changedIds = Object.values(moved).filter(Boolean);
    for (const def of ACHIEVEMENTS) {
        const previous = stored?.[def.id];
        const previousTier = Math.max(0, Math.min(def.tiers.length, Number(previous?.tier) || 0));
        const at = previous?.at && typeof previous.at === 'object' ? { ...previous.at } : {};
        const result = results.find(item => item.id === def.id);
        const reached = Math.max(previousTier, result?.tier || 0);
        for (let tier = previousTier + 1; tier <= reached; tier++) {
            at[tier] = nowIso;
            unlocked.push({ id: def.id, tier });
        }
        const previousSteps = def.trail ? trailSteps(stored) : 0;
        const steps = def.trail ? Math.max(previousSteps, Number(result?.value) || 0) : 0;
        if ((reached > previousTier || steps > previousSteps) && !changedIds.includes(def.id)) changedIds.push(def.id);
        if (reached > 0 || steps > 0) next[def.id] = { tier: reached, at, ...(def.trail ? { steps } : {}) };
    }
    return { stored: next, unlocked, changedIds, removedIds, changed: changedIds.length > 0 || removedIds.length > 0 };
}

export function totalPoints(stored = {}) {
    return Object.entries(migrateLegacy(stored).stored)
        .reduce((sum, [id, entry]) => sum + pointsFor(ACHIEVEMENTS_BY_ID[id], entry?.tier), 0);
}

/** Every point the permanent catalog gives; seasonal and bonus points come on top (see the catalog). */
export function maxPoints() {
    return ACHIEVEMENTS.reduce((sum, def) => sum + (def.season || def.bonus ? 0 : pointsFor(def, def.tiers.length)), 0);
}

/** The stored choice of no frame at all; a missing choice (null) follows the current rank instead. */
export const NO_FRAME = 0;

/**
 * Frame shown for a rank: the owner may pick no frame, any unlocked rank's frame, or
 * the cat's once its trail is done; any other choice falls back to the current rank.
 */
export function frameLevel(rankLevel, chosen, catUnlocked = false) {
    const rank = Math.max(0, Number(rankLevel) || 0);
    if (chosen === NO_FRAME) return NO_FRAME;
    const pick = Math.floor(Number(chosen) || 0);
    return (catUnlocked && pick === CAT_FRAME) || (pick >= 1 && pick <= rank) ? pick : rank;
}

/** Frames the owner pages through, in order: the cat's (a silhouette until earned), no frame, then every reached rank. */
export function frameChoices(rankLevel) {
    const rank = Math.max(0, Number(rankLevel) || 0);
    return [CAT_FRAME, NO_FRAME, ...Array.from({ length: rank }, (_, index) => index + 1)];
}

/** Point thresholds of ranks I–VII: fixed numbers, so a new achievement never lowers a rank. */
export function rankThresholds() {
    return [...RANK_THRESHOLDS];
}

/**
 * Profile rank for a point total.
 * @returns {{level: number, points: number, next: number|null, previous: number, progress: number}}
 *   level 0 means no rank yet; next is null at the top rank.
 */
export function rankFor(points) {
    const thresholds = rankThresholds();
    const value = Math.max(0, Number(points) || 0);
    const level = thresholds.filter(threshold => value >= threshold).length;
    const next = thresholds[level] ?? null;
    const previous = level > 0 ? thresholds[level - 1] : 0;
    const progress = next === null ? 1 : Math.max(0, Math.min(1, (value - previous) / (next - previous)));
    return { level, points: value, next, previous, progress };
}
