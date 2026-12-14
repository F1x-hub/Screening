/**
 * The year in review («Сеанс года»): pure calculations over one calendar year of a
 * person's ratings. Inputs are the same plain objects the profile statistics use
 * (rating documents, shared movie documents, marathon items), so everything here is
 * tested without Firestore. «Зал» (the room) is the extension's own viewers: a title's
 * room average leaves the person's own score out and counts only titles that at least
 * MIN_ROOM_OTHERS other viewers rated.
 */

import {
    LIKED_RATING,
    computeCountries,
    computeDecades,
    computeFavoritePeople,
    computeGenres,
    computeWatchTime,
    genreNames,
    scoreOf,
    toMillis
} from './ProfileInsights.js';
import { describeRound, listRounds, participation } from '../../shared/utils/marathonHistory.js';
import { yearBounds } from '../../shared/utils/yearReviewWindow.js';
import { MIN_YEAR_RATINGS } from '../../shared/utils/yearReviewCue.js';

/** Fewer ratings than this in a year make no story (the bar counts the same, yearReviewCue.js). */
export { MIN_YEAR_RATINGS };
/** Other viewers a title needs before its room average means anything. */
export const MIN_ROOM_OTHERS = 5;
/** Titles with a room average needed for the guess, «вы против зала» and the temper. */
export const MIN_ROOM_TITLES = 3;

const SERIES_TYPES = new Set(['tv-series', 'mini-series', 'animated-series', 'tv']);

function movieFor(movies, movieId) {
    if (!movies || movieId == null) return null;
    return movies[movieId] || movies[String(movieId)] || movies[Number(movieId)] || null;
}

function isSeries(movie) {
    return Boolean(movie?.isSeries || SERIES_TYPES.has(movie?.type));
}

const round1 = value => Math.round(value * 10) / 10;

/** Ratings first given inside the calendar year (local time). */
export function ratingsInYear(ratings = [], year) {
    const { from, to } = yearBounds(year);
    return ratings.filter(rating => {
        const time = toMillis(rating?.createdAt);
        return time >= from && time < to;
    });
}

/** Ratings given before the year began. */
export function ratingsBefore(ratings = [], year) {
    const { from } = yearBounds(year);
    return ratings.filter(rating => {
        const time = toMillis(rating?.createdAt);
        return time > 0 && time < from;
    });
}

/**
 * The room's average for a title without the person's own score:
 * (ratingsSum − own) / (ratingsCount − 1), from the shared `movies` document.
 * Null when fewer than `minOthers` other viewers rated it or the numbers do not add up.
 * @returns {{average: number, others: number}|null}
 */
export function roomAverage(movie, ownScore, { minOthers = MIN_ROOM_OTHERS } = {}) {
    const count = Number(movie?.ratingsCount);
    const sum = Number(movie?.ratingsSum);
    const own = Number(ownScore);
    if (!Number.isFinite(count) || !Number.isFinite(sum) || !Number.isFinite(own) || own < 1) return null;
    const others = count - 1;
    if (others < minOthers) return null;
    const average = (sum - own) / others;
    if (!(average >= 1 && average <= 10)) return null;
    return { average, others };
}

/**
 * The year's titles that have a room average, with the gap between the person and the room.
 * @returns {Array<{movieId: string, score: number, room: number, others: number, gap: number}>}
 */
export function roomTitles(yearRatings = [], movies = {}, options = {}) {
    const titles = [];
    const seen = new Set();
    for (const rating of yearRatings) {
        const movieId = String(rating?.movieId ?? '');
        const score = scoreOf(rating);
        if (!movieId || !score || seen.has(movieId)) continue;
        const room = roomAverage(movieFor(movies, movieId), score, options);
        if (!room) continue;
        seen.add(movieId);
        titles.push({ movieId, score, room: room.average, others: room.others, gap: score - room.average });
    }
    return titles;
}

/** A small stable number for a string, so the guess order does not change between openings. */
function hashOf(text) {
    let hash = 0;
    for (const char of String(text)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return hash;
}

/**
 * The guess: the title where the person and the room parted most, and two others
 * (the closest one and one from the middle), in a stable order.
 * @returns {{answer: object, choices: Array<object>}|null}
 */
export function pickGuess(titles = []) {
    if (titles.length < MIN_ROOM_TITLES) return null;
    const byGap = [...titles].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || b.others - a.others || a.movieId.localeCompare(b.movieId));
    const answer = byGap[0];
    const rest = byGap.slice(1);
    const closest = rest[rest.length - 1];
    const middle = rest[Math.floor((rest.length - 1) / 2)] === closest ? rest[0] : rest[Math.floor((rest.length - 1) / 2)];
    const choices = [answer, middle, closest].sort((a, b) => hashOf(a.movieId) - hashOf(b.movieId) || a.movieId.localeCompare(b.movieId));
    return { answer, choices };
}

/**
 * How the room scored one title, without the person: counts per score 1–10.
 * @param {Array} ratings - everyone's current ratings of the title
 * @returns {{counts: number[], total: number, mode: number|null, same: number}}
 */
export function roomSpread(ratings = [], uid, ownScore) {
    const counts = Array(10).fill(0);
    for (const rating of ratings) {
        if (!rating || rating.userId === uid) continue;
        const score = scoreOf(rating);
        if (score) counts[score - 1]++;
    }
    const total = counts.reduce((sum, count) => sum + count, 0);
    const max = Math.max(...counts);
    return {
        counts,
        total,
        mode: total ? counts.indexOf(max) + 1 : null,
        same: ownScore >= 1 && ownScore <= 10 ? counts[ownScore - 1] : 0
    };
}

/**
 * The person against the room over the whole year.
 * @returns {{difference: number, higherShare: number, agreeShare: number, count: number, strictest: object|null, kindest: object|null}|null}
 */
export function computeTemper(titles = []) {
    if (titles.length < MIN_ROOM_TITLES) return null;
    const difference = titles.reduce((sum, title) => sum + title.gap, 0) / titles.length;
    const higher = titles.filter(title => title.gap > 0).length;
    const agree = titles.filter(title => Math.abs(title.gap) <= 1).length;
    const byGap = [...titles].sort((a, b) => a.gap - b.gap || b.others - a.others);
    const strictest = byGap[0].gap < 0 ? byGap[0] : null;
    const kindest = byGap[byGap.length - 1].gap > 0 ? byGap[byGap.length - 1] : null;
    return {
        difference,
        higherShare: higher / titles.length,
        agreeShare: agree / titles.length,
        count: titles.length,
        strictest,
        kindest
    };
}

/**
 * The year as a calendar (Monday-first weeks, days outside the year are null), the
 * longest run of days with ratings, ratings by hour and by weekday.
 */
export function computeRhythm(yearRatings = [], year) {
    const byDay = new Map();
    const hours = Array(24).fill(0);
    const weekdays = Array(7).fill(0);
    for (const rating of yearRatings) {
        const time = toMillis(rating?.createdAt);
        if (!time) continue;
        const date = new Date(time);
        const key = `${date.getMonth()}-${date.getDate()}`;
        byDay.set(key, (byDay.get(key) || 0) + 1);
        hours[date.getHours()]++;
        weekdays[(date.getDay() + 6) % 7]++;
    }
    const first = new Date(year, 0, 1);
    const start = new Date(year, 0, 1 - ((first.getDay() + 6) % 7));
    const weeks = [];
    let streak = 0;
    let streakFrom = null;
    let best = { length: 0, from: null, to: null };
    for (let week = 0; ; week++) {
        const days = [];
        for (let day = 0; day < 7; day++) {
            const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + day);
            if (date.getFullYear() !== year) { days.push(null); continue; }
            const count = byDay.get(`${date.getMonth()}-${date.getDate()}`) || 0;
            if (count) {
                if (!streak) streakFrom = date;
                streak++;
                if (streak > best.length) best = { length: streak, from: streakFrom, to: date };
            } else {
                streak = 0;
            }
            days.push({ date, count });
        }
        weeks.push(days);
        const last = new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + 6);
        if (last.getFullYear() > year) break;
    }
    const total = hours.reduce((sum, count) => sum + count, 0);
    let peak = { start: 0, count: -1 };
    for (let hour = 0; hour < 24; hour++) {
        const count = hours[hour] + hours[(hour + 1) % 24];
        if (count > peak.count) peak = { start: hour, count };
    }
    const maxWeekday = Math.max(...weekdays);
    return {
        weeks,
        hours,
        streak: best,
        weekday: total ? weekdays.indexOf(maxWeekday) : null,
        peak: total ? { start: peak.start, end: (peak.start + 2) % 24, share: peak.count / total } : null,
        total
    };
}

/**
 * The year's genres: the main one with its share and average against the year's
 * average, three more, and a genre new this year when the year before had ratings.
 */
export function computeGenreYear(yearRatings = [], previousRatings = [], movies = {}) {
    const scored = yearRatings.filter(rating => scoreOf(rating));
    const genres = computeGenres(yearRatings, movies, { limit: 12 });
    if (!scored.length || !genres.length) return null;
    const average = scored.reduce((sum, rating) => sum + scoreOf(rating), 0) / scored.length;
    const share = count => count / scored.length;
    const before = new Set(computeGenres(previousRatings, movies, { limit: 1000 }).map(genre => genre.name.toLowerCase()));
    const fresh = previousRatings.filter(rating => scoreOf(rating)).length >= MIN_YEAR_RATINGS
        ? genres.slice(0, 6).find(genre => !before.has(genre.name.toLowerCase())) || null
        : null;
    const [top, ...rest] = genres;
    return {
        top: { ...top, share: share(top.count) },
        others: rest.slice(0, 3).map(genre => ({ ...genre, share: share(genre.count), width: genre.count / top.count })),
        average: round1(average),
        fresh: fresh ? { name: fresh.name, count: fresh.count } : null
    };
}

/**
 * Countries of the year's titles, the ones seen for the first time, the release decades
 * (three newest decades and the rest together) and the oldest title.
 */
export function computeGeoYear(yearRatings = [], earlierRatings = [], movies = {}) {
    const { countries } = computeCountries(yearRatings, movies);
    const known = new Set(computeCountries(earlierRatings, movies).countries.map(country => country.code));
    const hasHistory = earlierRatings.length > 0;
    const decades = computeDecades(yearRatings, movies).sort((a, b) => b.decade - a.decade);
    const dated = decades.reduce((sum, item) => sum + item.count, 0);
    const segments = decades.slice(0, 3).map(item => ({ decade: item.decade, share: item.count / dated }));
    const rest = decades.slice(3).reduce((sum, item) => sum + item.count, 0);
    if (rest) segments.push({ decade: null, share: rest / dated });
    let oldest = null;
    for (const rating of yearRatings) {
        const year = Number(movieFor(movies, rating.movieId)?.year);
        if (Number.isInteger(year) && year >= 1880 && (!oldest || year < oldest.year)) oldest = { movieId: String(rating.movieId), year };
    }
    return {
        countries: countries.map(country => ({ ...country, isNew: hasHistory && !known.has(country.code) })),
        decades: dated ? segments : [],
        oldest
    };
}

function reviewText(rating) {
    const text = [rating?.review, rating?.comment].find(value => typeof value === 'string' && value.trim());
    if (!text) return '';
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length <= 160) return clean;
    const sentence = clean.slice(0, 160).match(/^.*[.!?…](?=\s)/)?.[0];
    return sentence && sentence.length > 60 ? sentence : `${clean.slice(0, 157).trimEnd()}…`;
}

/** The best-scored title of the year: a written review wins a tie, then the later rating. */
export function filmOfYear(yearRatings = []) {
    let best = null;
    for (const rating of yearRatings) {
        const score = scoreOf(rating);
        if (!score || rating.movieId == null) continue;
        const entry = { movieId: String(rating.movieId), score, ratedAt: toMillis(rating.createdAt), quote: reviewText(rating) };
        const better = !best || score > best.score
            || (score === best.score && Boolean(entry.quote) > Boolean(best.quote))
            || (score === best.score && Boolean(entry.quote) === Boolean(best.quote) && entry.ratedAt > best.ratedAt);
        if (better) best = entry;
    }
    return best;
}

/** Best-scored titles, newest first among equals: the posters of the banner and the card. */
export function topTitles(yearRatings = [], limit = 5) {
    const seen = new Set();
    return [...yearRatings]
        .filter(rating => scoreOf(rating) && rating.movieId != null)
        .sort((a, b) => scoreOf(b) - scoreOf(a) || toMillis(b.createdAt) - toMillis(a.createdAt))
        .map(rating => String(rating.movieId))
        .filter(movieId => !seen.has(movieId) && seen.add(movieId))
        .slice(0, limit);
}

/** Watch time by month (minutes of films with a known length), January first. */
export function monthlyMinutes(yearRatings = [], movies = {}) {
    const months = Array.from({ length: 12 }, () => []);
    for (const rating of yearRatings) {
        const time = toMillis(rating?.createdAt);
        if (time) months[new Date(time).getMonth()].push(rating);
    }
    return months.map(list => computeWatchTime(list, movies).minutes);
}

/**
 * The titles behind the viewer type: the main genre's best-scored ones, those rated in
 * the peak hours first. Unique, at most `limit`.
 */
export function typeTitles(yearRatings = [], movies = {}, genreName = '', peak = null, limit = 6) {
    const key = String(genreName || '').trim().toLowerCase();
    if (!key) return [];
    const inPeak = rating => {
        if (!peak) return false;
        const hour = new Date(toMillis(rating.createdAt)).getHours();
        return hour === peak.start || hour === (peak.start + 1) % 24;
    };
    const seen = new Set();
    return yearRatings
        .filter(rating => scoreOf(rating) && rating.movieId != null && genreNames(movieFor(movies, rating.movieId)).has(key))
        .sort((a, b) => Number(inPeak(b)) - Number(inPeak(a)) || scoreOf(b) - scoreOf(a) || toMillis(b.createdAt) - toMillis(a.createdAt))
        .map(rating => String(rating.movieId))
        .filter(movieId => !seen.has(movieId) && seen.add(movieId))
        .slice(0, limit);
}

// Genre names as Kinopoisk spells them, to the viewer-type word of `type_genre`.
const GENRE_TYPES = {
    'фантастика': 'scifi', 'ужасы': 'horror', 'комедия': 'comedy', 'драма': 'drama', 'боевик': 'action',
    'триллер': 'thriller', 'мультфильм': 'animation', 'аниме': 'anime', 'детектив': 'detective',
    'документальный': 'documentary', 'мелодрама': 'romance', 'фэнтези': 'fantasy', 'криминал': 'crime',
    'приключения': 'adventure', 'история': 'history', 'военный': 'war', 'мюзикл': 'music', 'музыка': 'music',
    'биография': 'biography', 'семейный': 'family', 'спорт': 'sport', 'вестерн': 'western'
};

/** The time of day of a peak that starts at `hour`. */
export function timeOfDay(hour) {
    if (hour === null || hour === undefined) return null;
    if (hour >= 22 || hour < 4) return 'night';
    if (hour < 11) return 'morning';
    if (hour < 17) return 'day';
    return 'evening';
}

/** The words of the viewer type: a time of day and a genre (or a plain film lover). */
export function viewerType(genreName, peakHour) {
    return {
        time: timeOfDay(peakHour) || 'evening',
        genre: GENRE_TYPES[String(genreName || '').trim().toLowerCase()] || 'default'
    };
}

/**
 * Share of the audience with fewer hours, from a yearly histogram of everyone's hours
 * (`{bucketHours, hoursBuckets}`); null when there is no such data.
 */
export function percentileOf(hours, audience) {
    const size = Number(audience?.bucketHours);
    const buckets = Array.isArray(audience?.hoursBuckets) ? audience.hoursBuckets.map(Number) : [];
    const total = buckets.reduce((sum, count) => sum + (count > 0 ? count : 0), 0);
    if (!(size > 0) || total < 20 || !(hours >= 0)) return null;
    const own = Math.min(buckets.length - 1, Math.floor(hours / size));
    const below = buckets.slice(0, own).reduce((sum, count) => sum + (count > 0 ? count : 0), 0);
    return {
        share: (below + Math.max(0, buckets[own]) / 2) / total,
        bucket: own,
        size,
        buckets
    };
}

/**
 * The marathon rounds of the year: finished in it, with every round's winner (the person
 * who brought its best film) and the person's own part.
 * @param {Array} items - items of every round
 * @param {Array} ratings - everyone's ratings of the films of those rounds
 */
export function marathonYear(items = [], ratings = [], uid, ownRatings = [], year) {
    const { from, to } = yearBounds(year);
    const rounds = listRounds(items).filter(round => round.to >= from && round.to < to);
    const wins = new Map();
    let taken = 0;
    let best = null;
    for (const round of rounds) {
        const { best: winner, films } = describeRound(round, ratings, new Map());
        if (winner?.addedBy && winner.ratedByOthers) wins.set(winner.addedBy, (wins.get(winner.addedBy) || 0) + 1);
        if (participation(round.items, uid, ownRatings).rounds) taken++;
        for (const film of films) {
            if (film.addedBy !== uid || !film.ratedByOthers || film.average === null) continue;
            if (!best || film.average > best.average) best = film;
        }
    }
    const podium = [...wins.entries()]
        .map(([userId, count]) => ({ userId, wins: count }))
        .sort((a, b) => b.wins - a.wins || (a.userId === uid ? -1 : b.userId === uid ? 1 : a.userId.localeCompare(b.userId)))
        .slice(0, 3);
    return { rounds: rounds.length, taken, myWins: wins.get(uid) || 0, podium, best };
}

/** Change from `before` to `now` in whole percent; null when there was nothing before. */
export function percentChange(now, before) {
    if (!(before > 0)) return null;
    return Math.round(((now - before) / before) * 100);
}

/** Average score of the scored ratings, to one decimal; null without any. */
function averageScore(ratings = []) {
    const scores = ratings.map(scoreOf).filter(Boolean);
    return scores.length ? round1(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
}

const activeDaysOf = rhythm => rhythm.weeks.flat().filter(day => day?.count).length;

/**
 * The year against the one before, for the comparisons on the story's pages. Null when the
 * year before has fewer than MIN_YEAR_RATINGS ratings: a change against a handful means
 * nothing. Percent changes are null where the year before had none of that thing.
 * @returns {{year: number, ratings: number, hours: number|null, average: number|null,
 *   streak: number, activeDays: number, countries: number|null}|null} - `year` is the year
 *   before; `average` in score points, `streak` and `activeDays` in days, the rest in percent
 */
export function compareYears({ year, yearRatings = [], previous = [], movies = {}, watch, rhythm, countries = 0 }) {
    if (previous.length < MIN_YEAR_RATINGS) return null;
    const before = computeWatchTime(previous, movies);
    const beforeRhythm = computeRhythm(previous, year - 1);
    const now = averageScore(yearRatings);
    const then = averageScore(previous);
    return {
        year: year - 1,
        ratings: percentChange(yearRatings.length, previous.length),
        hours: percentChange(watch.minutes, before.minutes),
        average: now !== null && then !== null ? round1(now - then) : null,
        streak: rhythm.streak.length - beforeRhythm.streak.length,
        activeDays: activeDaysOf(rhythm) - activeDaysOf(beforeRhythm),
        countries: percentChange(countries, computeCountries(previous, movies).countries.length)
    };
}

/**
 * Everything the story needs that comes from the ratings and movie documents alone.
 * Parts that need another read (a title's score spread, marathons, the audience) are
 * added by the view. Null when the year has too few ratings.
 */
export function buildYearReview({ year, ratings = [], movies = {} }) {
    const yearRatings = ratingsInYear(ratings, year);
    if (yearRatings.length < MIN_YEAR_RATINGS) return null;
    const previous = ratingsInYear(ratings, year - 1);
    const earlier = ratingsBefore(ratings, year);
    const watch = computeWatchTime(yearRatings, movies);
    const series = yearRatings.filter(rating => isSeries(movieFor(movies, rating.movieId))).length;
    const rhythm = computeRhythm(yearRatings, year);
    const genre = computeGenreYear(yearRatings, previous, movies);
    const people = computeFavoritePeople(yearRatings, movies, { minRating: LIKED_RATING, minCount: 2, limit: 3 });
    const room = roomTitles(yearRatings, movies);
    const geo = computeGeoYear(yearRatings, earlier, movies);
    return {
        year,
        ratings: yearRatings,
        count: yearRatings.length,
        films: yearRatings.length - series,
        series,
        watch,
        hours: Math.round(watch.minutes / 60),
        // The year before, as the pages compare with it (null: too little to compare).
        vs: compareYears({ year, yearRatings, previous, movies, watch, rhythm, countries: geo.countries.length }),
        rhythm,
        genre,
        actor: people.actors[0] || null,
        director: people.directors[0] || null,
        room,
        guess: pickGuess(room),
        temper: computeTemper(room),
        film: filmOfYear(yearRatings),
        geo,
        type: viewerType(genre?.top.name, rhythm.peak?.start ?? null),
        typeTitles: typeTitles(yearRatings, movies, genre?.top.name, rhythm.peak),
        months: monthlyMinutes(yearRatings, movies),
        top: topTitles(yearRatings, 5)
    };
}
