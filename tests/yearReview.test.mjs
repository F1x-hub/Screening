import assert from 'node:assert/strict';
import {
    MIN_ROOM_OTHERS,
    buildYearReview,
    compareYears,
    computeGeoYear,
    percentChange,
    computeRhythm,
    computeTemper,
    filmOfYear,
    marathonYear,
    monthlyMinutes,
    percentileOf,
    pickGuess,
    ratingsBefore,
    ratingsInYear,
    roomAverage,
    roomSpread,
    roomTitles,
    typeTitles,
    viewerType
} from '../src/pages/profile/YearReview.js';
import { PREVIEW_DATE_KEY, latestReviewYear, reviewNow, windowYear, yearBounds } from '../src/shared/utils/yearReviewWindow.js';
import { locales } from '../src/shared/i18n/locales.js';
import {
    AVAILABLE_KEY,
    HIDDEN_KEY,
    MIN_YEAR_RATINGS as CUE_MIN_RATINGS,
    OPENED_KEY,
    RECHECK_MS,
    cueYear,
    keptReview,
    recordAvailability,
    recordOpened
} from '../src/shared/utils/yearReviewCue.js';
import { MIN_YEAR_RATINGS } from '../src/pages/profile/YearReview.js';

const at = (year, month, day, hour = 12) => new Date(year, month - 1, day, hour);

// ---- The window: 24 December of the year to 31 January of the next ----------------
assert.equal(windowYear(at(2026, 12, 23)), null);
assert.equal(windowYear(at(2026, 12, 24, 0)), 2026);
assert.equal(windowYear(at(2026, 12, 31, 23)), 2026);
assert.equal(windowYear(at(2027, 1, 1, 0)), 2026);
assert.equal(windowYear(at(2027, 1, 31, 23)), 2026);
assert.equal(windowYear(at(2027, 2, 1, 0)), null);
assert.equal(windowYear(at(2027, 7, 15)), null);
// «Статистика» always leads to the newest year that can be reviewed.
assert.equal(latestReviewYear(at(2026, 12, 23)), 2025);
assert.equal(latestReviewYear(at(2026, 12, 24)), 2026);
assert.equal(latestReviewYear(at(2027, 1, 10)), 2026);
assert.equal(latestReviewYear(at(2027, 8, 1)), 2026);

// A pinned date replaces the clock; anything malformed falls back to now.
const store = value => ({ getItem: key => (key === PREVIEW_DATE_KEY ? value : null) });
assert.deepEqual(reviewNow(store('2026-12-24')), at(2026, 12, 24));
assert.equal(windowYear(reviewNow(store('2027-01-31'))), 2026);
assert.ok(Math.abs(reviewNow(store('2026-13-40')).getTime() - Date.now()) < 5000);
assert.ok(Math.abs(reviewNow(store(null)).getTime() - Date.now()) < 5000);
assert.ok(Math.abs(reviewNow({ getItem() { throw new Error('denied'); } }).getTime() - Date.now()) < 5000);

const bounds = yearBounds(2026);
assert.equal(bounds.from, at(2026, 1, 1, 0).getTime());
assert.equal(bounds.to, at(2027, 1, 1, 0).getTime());

// ---- The year: first ratings given between 1 January and 31 December ----------------
const ratings = [
    { movieId: 1, rating: 9, createdAt: { seconds: at(2026, 1, 1, 0).getTime() / 1000 } },
    { movieId: 2, rating: 8, createdAt: at(2026, 12, 31, 23) },
    { movieId: 3, rating: 7, createdAt: at(2025, 12, 31, 23).toISOString() },
    { movieId: 4, rating: 6, createdAt: at(2027, 1, 1, 0) },
    { movieId: 5, rating: 5 }
];
assert.deepEqual(ratingsInYear(ratings, 2026).map(rating => rating.movieId), [1, 2]);
assert.deepEqual(ratingsBefore(ratings, 2026).map(rating => rating.movieId), [3]);

// ---- The room: everyone else's average, never Kinopoisk, at least 5 others ----------
assert.deepEqual(roomAverage({ ratingsCount: 6, ratingsSum: 40 }, 10), { average: 6, others: 5 });
assert.equal(roomAverage({ ratingsCount: 5, ratingsSum: 40 }, 8), null, 'four others are too few');
assert.equal(roomAverage({ ratingsCount: 6, ratingsSum: 4 }, 9), null, 'numbers that do not add up');
assert.equal(roomAverage({ kpRating: 7.5 }, 9), null);
assert.equal(roomAverage({ ratingsCount: 6, ratingsSum: 40 }, null), null);
assert.equal(MIN_ROOM_OTHERS, 5);

const roomMovies = {
    10: { ratingsCount: 11, ratingsSum: 9 + 10 * 5 }, // room 5.0, you 9 → +4
    11: { ratingsCount: 6, ratingsSum: 8 + 5 * 8 }, // room 8.0, you 8 → 0
    12: { ratingsCount: 6, ratingsSum: 4 + 5 * 7.6 }, // room 7.6, you 4 → −3.6
    13: { ratingsCount: 3, ratingsSum: 27 } // too few others
};
const roomRatings = [
    { movieId: 10, rating: 9 }, { movieId: 11, rating: 8 }, { movieId: 12, rating: 4 }, { movieId: 13, rating: 9 }, { movieId: 10, rating: 9 }
];
const titles = roomTitles(roomRatings, roomMovies);
assert.deepEqual(titles.map(title => title.movieId), ['10', '11', '12'], 'each title once, only with enough others');
assert.ok(Math.abs(titles[2].room - 7.6) < 1e-9);

const guess = pickGuess(titles);
assert.equal(guess.answer.movieId, '10', 'the biggest gap either way');
assert.deepEqual(new Set(guess.choices.map(choice => choice.movieId)), new Set(['10', '11', '12']));
assert.deepEqual(pickGuess(titles).choices.map(choice => choice.movieId), guess.choices.map(choice => choice.movieId), 'a stable order');
assert.equal(pickGuess(titles.slice(0, 2)), null);

const temper = computeTemper(titles);
assert.ok(Math.abs(temper.difference - (4 + 0 - 3.6) / 3) < 1e-9);
assert.equal(temper.higherShare, 1 / 3);
assert.equal(temper.agreeShare, 1 / 3);
assert.equal(temper.strictest.movieId, '12');
assert.equal(temper.kindest.movieId, '10');
assert.equal(computeTemper(titles.slice(0, 1)), null);

// The spread leaves the person out; the mode is the room's most common score.
const spread = roomSpread([
    { userId: 'me', rating: 9 }, { userId: 'a', rating: 5 }, { userId: 'b', rating: 5 }, { userId: 'c', rating: 9 }, { userId: 'd', rating: 0 }
], 'me', 9);
assert.deepEqual(spread.counts, [0, 0, 0, 0, 2, 0, 0, 0, 1, 0]);
assert.equal(spread.total, 3);
assert.equal(spread.mode, 5);
assert.equal(spread.same, 1);

// ---- Rhythm: the year's own calendar, the best run, the peak hours -------------------
const rhythm = computeRhythm([
    { createdAt: at(2026, 1, 2, 23) }, { createdAt: at(2026, 1, 3, 23) }, { createdAt: at(2026, 1, 4, 0) },
    { createdAt: at(2026, 3, 6, 21) }
], 2026);
assert.equal(rhythm.streak.length, 3);
assert.equal(rhythm.streak.from.getDate(), 2);
assert.equal(rhythm.streak.to.getDate(), 4);
assert.equal(rhythm.weeks[0][0], null, 'days before 1 January are outside the year');
assert.equal(rhythm.weeks.flat().filter(Boolean).length, 365);
assert.ok(rhythm.weeks.every(week => week.length === 7));
assert.equal(rhythm.peak.start, 23);
assert.equal(rhythm.peak.end, 1);
assert.equal(rhythm.peak.share, 3 / 4);
assert.equal(rhythm.weekday, 4, 'Friday, 2 January 2026, Monday first');

assert.deepEqual(viewerType('Фантастика', 23), { time: 'night', genre: 'scifi' });
assert.deepEqual(viewerType('неизвестный', 9), { time: 'morning', genre: 'default' });

// ---- Film of the year, countries ----------------------------------------------------
assert.equal(filmOfYear([
    { movieId: 1, rating: 10, createdAt: at(2026, 3, 1) },
    { movieId: 2, rating: 10, createdAt: at(2026, 2, 1), review: 'Пересматривал трижды.' },
    { movieId: 3, rating: 9, createdAt: at(2026, 4, 1), review: 'Хорошо.' }
]).movieId, '2', 'a written review wins a tie');

const geoMovies = {
    1: { year: 2024, countries: [{ name: 'США' }] },
    2: { year: 1942, countries: [{ name: 'США' }] },
    3: { year: 2019, countries: [{ name: 'Иран' }] }
};
const geo = computeGeoYear(
    [{ movieId: 1, rating: 8 }, { movieId: 2, rating: 9 }, { movieId: 3, rating: 7 }],
    [{ movieId: 1, rating: 8 }],
    geoMovies
);
assert.deepEqual(geo.countries.map(country => [country.code, country.isNew]), [['US', false], ['IR', true]]);
assert.deepEqual(geo.oldest, { movieId: '2', year: 1942 });
assert.deepEqual(geo.decades.map(item => item.decade), [2020, 2010, 1940]);

// ---- The audience: hidden until a yearly histogram exists ---------------------------
assert.equal(percentileOf(100, null), null);
assert.equal(percentileOf(100, { bucketHours: 40, hoursBuckets: [1, 1] }), null, 'too few viewers');
const audience = percentileOf(100, { bucketHours: 40, hoursBuckets: [10, 10, 10, 10] });
assert.equal(audience.bucket, 2);
assert.equal(audience.share, (20 + 5) / 40);

// ---- Marathons of the year -------------------------------------------------------------
const ts = date => ({ seconds: date.getTime() / 1000 });
const items = [
    { roundId: 1, kpId: 101, state: 'watched', addedBy: 'me', selectedAt: ts(at(2026, 5, 1)), resolvedAt: ts(at(2026, 5, 2)) },
    { roundId: 1, kpId: 102, state: 'watched', addedBy: 'maria', selectedAt: ts(at(2026, 5, 3)), resolvedAt: ts(at(2026, 5, 4)) },
    { roundId: 2, kpId: 201, state: 'watched', addedBy: 'maria', selectedAt: ts(at(2025, 5, 1)), resolvedAt: ts(at(2025, 5, 2)) }
];
const marathonRatings = [
    { movieId: 101, userId: 'me', rating: 9, createdAt: ts(at(2026, 5, 2)) },
    { movieId: 101, userId: 'maria', rating: 10, createdAt: ts(at(2026, 5, 2)) },
    { movieId: 102, userId: 'me', rating: 6, createdAt: ts(at(2026, 5, 4)) },
    { movieId: 102, userId: 'maria', rating: 7, createdAt: ts(at(2026, 5, 4)) }
];
const ownMarathon = marathonRatings.filter(rating => rating.userId === 'me');
const marathon = marathonYear(items, marathonRatings, 'me', ownMarathon, 2026);
assert.equal(marathon.rounds, 1, 'the 2025 round is left out');
assert.equal(marathon.taken, 1);
assert.equal(marathon.myWins, 1);
assert.deepEqual(marathon.podium, [{ userId: 'me', wins: 1 }]);
assert.equal(marathon.best.kpId, 101);
assert.equal(marathonYear(items, marathonRatings, 'me', ownMarathon, 2024).taken, 0);

// ---- The whole review ---------------------------------------------------------------
assert.equal(buildYearReview({ year: 2026, ratings: ratings.slice(0, 2), movies: {} }), null, 'too few ratings');
const many = Array.from({ length: 6 }, (_, index) => ({ movieId: 10 + (index % 3), rating: [9, 8, 4][index % 3], createdAt: at(2026, 2, 1 + index, 22) }));
const review = buildYearReview({ year: 2026, ratings: many, movies: roomMovies });
assert.equal(review.count, 6);
assert.equal(review.room.length, 3);
assert.equal(review.guess.answer.movieId, '10');
assert.equal(review.hours, 0);
assert.deepEqual(review.top.slice(0, 1), ['10']);

// ---- Strings: both languages, every plural form -------------------------------------
// ---- Hours by month and the films behind the type --------------------------------
{
    const movies = {
        1: { movieLength: 120, genres: [{ name: 'драма' }] },
        2: { movieLength: 90, genres: [{ name: 'Драма' }, { name: 'комедия' }] },
        3: { movieLength: 100, genres: [{ name: 'комедия' }] },
        4: { isSeries: true, genres: [{ name: 'драма' }] }
    };
    const rated = [
        { movieId: 1, rating: 7, createdAt: at(2026, 1, 5, 23) },
        { movieId: 2, rating: 9, createdAt: at(2026, 1, 9, 15) },
        { movieId: 3, rating: 8, createdAt: at(2026, 3, 2, 20) },
        { movieId: 4, rating: 10, createdAt: at(2026, 3, 3, 22) }
    ];
    const months = monthlyMinutes(rated, movies);
    assert.equal(months.length, 12);
    assert.equal(months[0], 210);
    assert.equal(months[2], 100, 'a series has no length and adds nothing');
    // Peak-hour titles of the genre come first, then the higher score; other genres stay out.
    assert.deepEqual(typeTitles(rated, movies, 'Драма', { start: 22 }), ['4', '1', '2']);
    assert.deepEqual(typeTitles(rated, movies, 'драма', null), ['4', '2', '1']);
    assert.deepEqual(typeTitles(rated, movies, '', null), []);
}

// ---- The year against the one before (review.vs) --------------------------------------
{
    const rate = (movieId, score, year, month, day) => ({ movieId, rating: score, createdAt: at(year, month, day).getTime() });
    const movies = {};
    const ratings = [];
    [[1, 1], [1, 2], [1, 3], [3, 5], [3, 10]].forEach(([month, day], i) => {
        movies[`p${i}`] = { movieLength: 60, countries: [{ name: 'США' }] };
        ratings.push(rate(`p${i}`, 6, 2025, month, day));
    });
    [[2, 1], [2, 2], [2, 3], [2, 4], [5, 1], [5, 3]].forEach(([month, day], i) => {
        movies[`c${i}`] = { movieLength: 60, countries: [{ name: i % 2 ? 'Иран' : 'США' }] };
        ratings.push(rate(`c${i}`, 7, 2026, month, day));
    });
    const vs = buildYearReview({ year: 2026, ratings, movies }).vs;
    assert.deepEqual(vs, { year: 2025, ratings: 20, hours: 20, average: 1, streak: 1, activeDays: 1, countries: 100 });
    const thin = ratings.filter(rating => rating.movieId !== 'p4');
    assert.equal(buildYearReview({ year: 2026, ratings: thin, movies }).vs, null, 'fewer than MIN_YEAR_RATINGS the year before: no comparison');
    const noLengths = compareYears({
        year: 2026,
        yearRatings: ratingsInYear(ratings, 2026),
        previous: ratingsInYear(ratings, 2025).map(rating => ({ ...rating, movieId: 'unknown' })),
        movies,
        watch: { minutes: 360 },
        rhythm: computeRhythm(ratingsInYear(ratings, 2026), 2026),
        countries: 2
    });
    assert.equal(noLengths.hours, null, 'no hours the year before: no hours change');
    assert.equal(noLengths.countries, null, 'no countries the year before: no countries change');
    assert.equal(percentChange(0, 4), -100);
    assert.equal(percentChange(3, 0), null);
}

const ru = locales.ru.profile.year_review;
const en = locales.en.profile.year_review;
for (const key of Object.keys(ru)) {
    const plural = /_(one|few|many|other)$/.exec(key);
    if (plural) {
        const base = key.slice(0, -plural[0].length);
        for (const form of ['one', 'few', 'many', 'other']) assert.ok(ru[`${base}_${form}`], `ru ${base}_${form}`);
        for (const form of ['one', 'other']) assert.ok(en[`${base}_${form}`], `en ${base}_${form}`);
    } else {
        assert.ok(en[key], `en ${key}`);
    }
}
for (const key of Object.keys(en)) {
    const base = key.replace(/_(one|other)$/, '');
    assert.ok(ru[key] || ru[`${base}_many`], `ru ${key}`);
}
assert.ok(locales.ru.navbar.year_review.includes('{year}'));
assert.ok(locales.en.navbar.year_review.includes('{year}'));
for (const key of ['banner_title', 'invite_text', 'banner_watch', 'banner_hide', 'banner_hidden', 'open_failed']) {
    assert.ok(locales.ru.profile.year_review[key], `ru profile.year_review.${key}`);
    assert.ok(locales.en.profile.year_review[key], `en profile.year_review.${key}`);
}

// ---- The year-in-review card over the pages (yearReviewCue.js, YearReviewInvite.js) ----
{
    const area = (initial = {}) => {
        const data = { ...initial };
        return { data, async get(keys) { return Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]])); }, async set(obj) { Object.assign(data, obj); } };
    };
    const counter = (answer) => {
        const fn = async () => { fn.calls++; return answer; };
        fn.calls = 0;
        return fn;
    };
    const inWindow = at(2026, 12, 26);
    const clock = 1_000_000;
    assert.equal(CUE_MIN_RATINGS, MIN_YEAR_RATINGS, 'the bar and the story agree on what makes a year');

    // Outside the window, or with nobody signed in: no entry and no read.
    let count = counter(9);
    assert.equal(await cueYear({ uid: 'u', count, now: at(2026, 12, 23), clock, storage: area() }), null);
    assert.equal(await cueYear({ uid: null, count, now: inWindow, clock, storage: area() }), null);
    assert.equal(count.calls, 0);

    // Enough ratings: offered, and the yes is kept for good.
    let storage = area();
    count = counter(MIN_YEAR_RATINGS);
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock, storage }), 2026);
    assert.deepEqual(storage.data[AVAILABLE_KEY], { uid: 'u', year: 2026, ok: true, at: clock });
    assert.equal(await cueYear({ uid: 'u', count, now: at(2027, 1, 31), clock: clock + 30 * RECHECK_MS, storage }), 2026);
    assert.equal(count.calls, 1);

    // Too few: not offered; asked again only after RECHECK_MS.
    storage = area();
    count = counter(MIN_YEAR_RATINGS - 1);
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock, storage }), null);
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock: clock + RECHECK_MS - 1, storage }), null);
    assert.equal(count.calls, 1);
    count = counter(MIN_YEAR_RATINGS);
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock: clock + RECHECK_MS, storage }), 2026);
    assert.equal(count.calls, 1);

    // Another account's answer is not this one's.
    count = counter(0);
    assert.equal(await cueYear({ uid: 'other', count, now: inWindow, clock, storage }), null);
    assert.equal(count.calls, 1);

    // An unknown count (no Firestore) shows nothing and keeps nothing.
    storage = area();
    assert.equal(await cueYear({ uid: 'u', count: counter(null), now: inWindow, clock, storage }), null);
    assert.equal(storage.data[AVAILABLE_KEY], undefined);

    // Opened or banner hidden: gone for that year only.
    const yes = { uid: 'u', year: 2026, ok: true, at: clock };
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock, storage: area({ [AVAILABLE_KEY]: yes, [OPENED_KEY]: { uid: 'u', year: 2026 } }) }), null);
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock, storage: area({ [AVAILABLE_KEY]: yes, [OPENED_KEY]: { uid: 'u', year: 2025 } }) }), 2026);
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock, storage: area({ [AVAILABLE_KEY]: yes, [OPENED_KEY]: { uid: 'x', year: 2026 } }) }), 2026);
    assert.equal(await cueYear({ uid: 'u', count, now: inWindow, clock, storage: area({ [AVAILABLE_KEY]: yes, [HIDDEN_KEY]: 2026 }) }), null);

    // Two bars on one page asking at once: one count.
    storage = area();
    count = counter(MIN_YEAR_RATINGS);
    const both = await Promise.all([1, 2].map(() => cueYear({ uid: 'u', count, now: inWindow, clock, storage })));
    assert.deepEqual(both, [2026, 2026]);
    assert.equal(count.calls, 1);

    // What the profile records.
    storage = area();
    await recordAvailability('u', 2026, false, { clock, storage });
    assert.equal(await cueYear({ uid: 'u', count: counter(9), now: inWindow, clock, storage }), null);
    await recordAvailability('u', 2026, true, { clock, storage });
    assert.equal(await cueYear({ uid: 'u', count: counter(0), now: inWindow, clock, storage }), 2026);
    // What the profile's banner is drawn from before the year is counted again.
    const facts = { count: 7, posters: ['a', 'b'] };
    assert.deepEqual(await keptReview('u', { now: inWindow, storage }), { facts: { uid: 'u', year: 2026 }, isHidden: false });
    await recordAvailability('u', 2026, true, { facts, clock, storage });
    assert.deepEqual(await keptReview('u', { now: inWindow, storage }), { facts: { ...facts, uid: 'u', year: 2026 }, isHidden: false });
    await recordAvailability('u', 2026, true, { clock, storage });
    assert.equal((await keptReview('u', { now: inWindow, storage })).facts.count, 7, 'who knows only that there is a review keeps its facts');
    assert.equal(await keptReview('other', { now: inWindow, storage }), null);
    assert.equal(await keptReview('u', { now: at(2026, 12, 23), storage }), null);
    await recordOpened('u', 2026, { storage });
    assert.deepEqual(storage.data[OPENED_KEY], { uid: 'u', year: 2026 });
    assert.equal(await cueYear({ uid: 'u', count: counter(9), now: inWindow, clock, storage }), null);
}

console.log('yearReview tests passed');
