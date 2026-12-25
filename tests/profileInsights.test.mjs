import assert from 'node:assert/strict';
import { ProfileInsightsView } from '../src/pages/profile/ProfileInsightsView.js';
import {
    activityLevel,
    averageScore,
    compareScores,
    computeDecades,
    computeGenres,
    fillDecades,
    computeFavoritePeople,
    computeDailyActivity,
    computeTasteMatch,
    computeWatchTime,
    countFilms,
    normalizePinned,
    reactableRatingIds,
    searchRatings,
    selectFilms,
    sortFilms,
    summarizeReactions,
    swapPinned,
    togglePinned
} from '../src/pages/profile/ProfileInsights.js';
import Utils from '../src/shared/utils/Utils.js';

globalThis.Utils = { filmTitles: Utils.filmTitles };

const movies = {
    1: { year: 1999, movieLength: 136, persons: [
        { id: 10, name: 'Киану Ривз', enProfession: 'actor' },
        { id: 20, name: 'Лана Вачовски', enProfession: 'director' }
    ] },
    2: { year: 2003, movieLength: 138, persons: [
        { id: 10, name: 'Киану Ривз', enProfession: 'actor' },
        { id: 20, name: 'Лана Вачовски', enProfession: 'director' }
    ] },
    3: { year: 2008, type: 'tv-series', isSeries: true },
    4: { year: 2005 }
};

// Watch time: films only, unknown durations and series reported separately.
assert.deepEqual(
    computeWatchTime([{ movieId: 1 }, { movieId: '2' }, { movieId: 3 }, { movieId: 4 }], movies),
    { minutes: 274, films: 2, unknown: 1, series: 1 }
);

// Decades counted per title, oldest first.
assert.deepEqual(
    computeDecades([{ movieId: 1 }, { movieId: 2 }, { movieId: 3 }, { movieId: 4 }, { movieId: 99 }], movies),
    [{ decade: 1990, count: 1 }, { decade: 2000, count: 3 }]
);

// Daily activity: 53 Monday-first weeks ending today, future days left empty.
const now = new Date(2026, 9, 21, 15).getTime(); // Wednesday
const daily = computeDailyActivity([
    { createdAt: { seconds: new Date(2026, 9, 21, 9).getTime() / 1000 } },
    { createdAt: new Date(2026, 9, 21, 20) },
    { createdAt: new Date(2026, 9, 19).toISOString() },
    { createdAt: new Date(2024, 0, 1) }
], now);
assert.equal(daily.weeks.length, 53);
const lastWeek = daily.weeks[52];
assert.equal(lastWeek[0].date.getDay(), 1);
assert.equal(lastWeek[0].count, 1);
assert.equal(lastWeek[2].count, 2);
assert.equal(lastWeek[3], null);
assert.equal(daily.max, 2);
assert.equal(daily.total, 3);
assert.equal(daily.activeDays, 2);
assert.equal(daily.bestStreak, 1, 'Monday and Wednesday are not consecutive');
assert.equal(lastWeek[2].ratings.length, 2, 'a day keeps its ratings for the list under the calendar');
assert.equal(computeDailyActivity([19, 20, 21].map(day => ({ createdAt: new Date(2026, 9, day) })), now).bestStreak, 3);
assert.deepEqual([0, 1, 2, 3, 4, 5, 40].map(activityLevel), [0, 1, 2, 3, 3, 4, 4], 'a record day does not fade the others');

// Genres: counted once per title, with the average score; titles without genres are skipped.
assert.deepEqual(computeGenres([
    { movieId: 1, rating: 10 }, { movieId: 2, rating: '7' }, { movieId: 3, rating: 4 }, { movieId: 4, rating: 9 }, { movieId: 5, rating: null }
], {
    1: { genres: [{ name: 'фантастика' }, 'боевик', 'Боевик'] },
    2: { genres: ['фантастика'] },
    3: { genres: ['драма'] },
    4: {},
    5: { genres: ['драма'] }
}, { limit: 2 }), [{ name: 'фантастика', count: 2, average: 8.5 }, { name: 'Боевик', count: 1, average: 10 }]);

// Empty decades between rated ones keep their place on the axis.
assert.deepEqual(fillDecades([{ decade: 1930, count: 1 }, { decade: 1950, count: 2 }]),
    [{ decade: 1930, count: 1 }, { decade: 1940, count: 0 }, { decade: 1950, count: 2 }]);
assert.deepEqual(fillDecades([]), []);

// The titles behind a bar are the ones the bar counts, whatever the case of the genre.
const shelf = {
    1: { year: 2003, genres: ['комедия', 'Комедия'], kpRating: 7.5, ratingsCount: 3, ratingsSum: 24 },
    2: { year: 2009, genres: [{ name: 'Комедия' }], rating: { kp: 6 }, ratingsCount: 1, ratingsSum: 9 },
    3: { year: 2003, genres: ['драма'] },
    4: { year: 1999, genres: ['комедия'] },
    5: { genres: ['комедия'] }
};
const shelfRatings = [
    { movieId: 1, rating: 8, createdAt: { seconds: 10 } },
    { movieId: '2', rating: 9, createdAt: { seconds: 20 } },
    { movieId: 3, rating: '5', createdAt: { seconds: 30 } },
    { movieId: 4, rating: 3, createdAt: { seconds: 40 } },
    { movieId: 5, rating: null }
];
const comedies = selectFilms(shelfRatings, shelf, { genre: 'комедия' });
assert.deepEqual(comedies.map(film => film.movieId), ['1', '2', '4']);
assert.equal(comedies.length, computeGenres(shelfRatings, shelf).find(genre => genre.name.toLowerCase() === 'комедия').count);
const noughties = selectFilms(shelfRatings, shelf, { decade: 2000 });
assert.deepEqual(noughties.map(film => film.movieId), ['1', '2', '3']);
assert.equal(noughties.length, computeDecades(shelfRatings, shelf).find(item => item.decade === 2000).count);
assert.deepEqual(countFilms(noughties, 'year', [2002, 2003, 2009]), [0, 2, 1]);
// Other people's average leaves the person's own score out; a title nobody else rated has none.
assert.deepEqual(noughties.map(film => film.others), [8, 0, 0]);
assert.equal('kinopoisk' in noughties[0], false, 'Only the users of the extension are compared');
// The average is over the titles both sides rated.
assert.deepEqual(compareScores(noughties, 'others'), { average: 8, difference: 0, films: 1 });
assert.equal(compareScores([noughties[2]], 'others'), null);
assert.equal(averageScore([]), null);
// A title without a valid score counts in its decade, as the bar does, and leaves the average alone.
assert.deepEqual(selectFilms([{ movieId: 1, rating: 'x' }], shelf, { decade: 2000 }).map(film => film.score), [null]);
assert.equal(averageScore([{ score: null }, { score: 4 }]), 4);
const orderOf = order => sortFilms(noughties, order).map(film => film.movieId);
assert.deepEqual(orderOf('best'), ['2', '1', '3']);
assert.deepEqual(orderOf('worst'), ['3', '1', '2']);
assert.deepEqual(orderOf('recent'), ['3', '2', '1']);
assert.deepEqual(orderOf('gap'), ['1', '3', '2'], 'titles nobody else rated come last, the newest of them first');

// Search: every word, in any known name, with «е» for «ё».
const named = {
    1: { name: 'Чёрный рыцарь', enName: 'The Dark Knight' },
    2: { name: 'Рыцарь дня', alternativeName: 'Knight & Day' },
    3: {}
};
const namedRatings = [{ movieId: 1 }, { movieId: 2 }, { movieId: 3, movieTitle: 'Черный лебедь' }];
const foundBy = query => searchRatings(namedRatings, named, query).map(rating => rating.movieId);
assert.deepEqual(foundBy('черный'), [1, 3]);
assert.deepEqual(foundBy(' РЫЦАРЬ  чёрный '), [1]);
assert.deepEqual(foundBy('knight'), [1, 2]);
assert.deepEqual(foundBy('нет такого'), []);
assert.deepEqual(foundBy('  '), [1, 2, 3]);

// Favorite people: only from titles rated 8+, at least two films.
const people = computeFavoritePeople([
    { movieId: 1, rating: 9 },
    { movieId: 2, rating: '8' },
    { movieId: 4, rating: 10 }
], movies);
assert.deepEqual(people.actors.map(person => [person.name, person.count]), [['Киану Ривз', 2]]);
assert.deepEqual(people.directors.map(person => person.id), [20]);
assert.equal(people.basis, 2);
assert.equal(computeFavoritePeople([{ movieId: 1, rating: 9 }, { movieId: 2, rating: 7 }], movies).actors.length, 0);

// The films behind the number: best score first, lower ones apart and not counted.
const cast = { persons: [{ id: 10, name: 'Киану Ривз', enProfession: 'actor', photo: 'p.jpg' }] };
const [keanu] = computeFavoritePeople([
    { movieId: 5, rating: 6 },
    { movieId: 1, rating: 8 },
    { movieId: 2, rating: 10 },
    { movieId: '2', rating: 9 },
    { movieId: 6, rating: 7 }
], { ...movies, 5: cast, 6: cast }).actors;
assert.equal(keanu.count, 2);
assert.equal(keanu.photo, 'p.jpg');
assert.deepEqual(keanu.liked, [{ movieId: '2', score: 10 }, { movieId: '1', score: 8 }]);
assert.deepEqual(keanu.other, [{ movieId: '6', score: 7 }, { movieId: '5', score: 6 }]);
assert.equal(computeFavoritePeople([{ movieId: 5, rating: 6 }], { 5: cast }).basis, 0);

// Taste match: identical scores give 100, opposite ends give 0, too few common titles give null.
assert.equal(computeTasteMatch(
    [{ movieId: 1, rating: 9 }, { movieId: 2, rating: 8 }, { movieId: 3, rating: 7 }],
    [{ movieId: '1', rating: 9 }, { movieId: '2', rating: 8 }, { movieId: '3', rating: 7 }]
).score, 100);
assert.equal(computeTasteMatch(
    [{ movieId: 1, rating: 1 }, { movieId: 2, rating: 1 }, { movieId: 3, rating: 1 }],
    [{ movieId: 1, rating: 10 }, { movieId: 2, rating: 10 }, { movieId: 3, rating: 10 }]
).score, 0);
const partial = computeTasteMatch([{ movieId: 1, rating: 9 }], [{ movieId: 1, rating: 9 }, { movieId: 5, rating: 4 }]);
assert.equal(partial.score, null);
assert.equal(partial.common, 1);
const match = computeTasteMatch(
    [{ movieId: 1, rating: 10 }, { movieId: 2, rating: 9 }, { movieId: 3, rating: 2 }, { movieId: 4, rating: 8 }],
    [{ movieId: 1, rating: 9 }, { movieId: 2, rating: 8 }, { movieId: 3, rating: 9 }, { movieId: 4, rating: 3 }]
);
assert.deepEqual(match.bothLiked.map(pair => pair.movieId), ['1', '2']);
assert.deepEqual(match.disagreements.map(pair => pair.movieId), ['3', '4']);
assert.equal(match.common, 4);

// Reactions belong to reviews: ratings without text are not queried.
assert.deepEqual(reactableRatingIds([
    { id: 'a', comment: 'Отлично' },
    { id: 'b', comment: '   ' },
    { id: 'c', review: 'Длинная рецензия' },
    { id: 'd' }
]), ['a', 'c']);
const reactions = summarizeReactions([
    { id: 'a', movieId: 1, total: 3, counts: { like: 2, fire: 1 } },
    { id: 'c', movieId: 2, total: 5, counts: { like: 4, love: 1 } },
    { id: 'e', total: 0, counts: {} }
]);
assert.equal(reactions.total, 8);
assert.equal(reactions.reviews, 2);
assert.deepEqual(reactions.byType[0], { type: 'like', count: 6 });
assert.deepEqual(reactions.top.map(item => item.ratingId), ['c', 'a']);

// Pinned favorites: unique numeric ids, at most five, toggling and a full list.
assert.deepEqual(normalizePinned([{ movieId: 1, title: 'A' }, { movieId: '1' }, { movieId: 'x' }, null]).map(item => item.movieId), ['1']);
let pinned = [];
for (let id = 1; id <= 5; id++) pinned = togglePinned(pinned, { movieId: id, title: String(id) });
assert.equal(pinned.length, 5);
assert.equal(togglePinned(pinned, { movieId: 6 }), null);
assert.deepEqual(togglePinned(pinned, { movieId: '3' }).map(item => item.movieId), ['1', '2', '4', '5']);
assert.equal(normalizePinned(Array.from({ length: 8 }, (_, index) => ({ movieId: index + 1 }))).length, 5);

// Reordering swaps two places and ignores invalid positions.
assert.deepEqual(swapPinned(pinned, 0, 1).map(item => item.movieId), ['2', '1', '3', '4', '5']);
assert.deepEqual(swapPinned(pinned, 4, 0).map(item => item.movieId), ['5', '2', '3', '4', '1']);
assert.deepEqual(swapPinned(pinned, 1, 9).map(item => item.movieId), ['1', '2', '3', '4', '5']);
assert.deepEqual(swapPinned(pinned, 2, 2).map(item => item.movieId), ['1', '2', '3', '4', '5']);

// Marathon poster fallback chain: saved poster, cached title poster, Kinopoisk poster by ID.
{
    const stub = {
        safeImageUrl: url => (typeof url === 'string' && /^https?:\/\//i.test(url.trim()) ? url.trim() : ''),
        escape: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
        movieUrl: id => `/movie?movieId=${id}`,
        t: key => key,
        formatScore: value => value.toFixed(1),
        locale: 'ru-RU',
        marathonPosterUrls: ProfileInsightsView.prototype.marathonPosterUrls,
        poster: ProfileInsightsView.prototype.poster,
        pictureAt: ProfileInsightsView.prototype.pictureAt
    };
    const titles = new Map([
        ['4540126', { title: 'Дюна: Часть вторая', posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/dune/600x900' }]
    ]);

    // Missing marathon poster falls back to cached movie poster, then Kinopoisk poster by ID.
    assert.deepEqual(
        ProfileInsightsView.prototype.marathonPosterUrls.call(stub, { kpId: 4540126, poster: '' }, titles),
        [
            'https://avatars.mds.yandex.net/get-kinopoisk-image/dune/600x900',
            'https://st.kp.yandex.net/images/film_iphone/iphone360_4540126.jpg'
        ]
    );
    // Unrated film without a saved poster still gets the Kinopoisk poster by ID.
    assert.deepEqual(
        ProfileInsightsView.prototype.marathonPosterUrls.call(stub, { kpId: 301, poster: '' }, titles),
        ['https://st.kp.yandex.net/images/film_iphone/iphone360_301.jpg']
    );
    // Saved poster stays first and duplicates are removed.
    assert.deepEqual(
        ProfileInsightsView.prototype.marathonPosterUrls.call(stub, { kpId: 4540126, poster: 'https://avatars.mds.yandex.net/get-kinopoisk-image/dune/600x900' }, titles),
        [
            'https://avatars.mds.yandex.net/get-kinopoisk-image/dune/600x900',
            'https://st.kp.yandex.net/images/film_iphone/iphone360_4540126.jpg'
        ]
    );
    const html = ProfileInsightsView.prototype.marathonPoster.call(stub, { kpId: 4540126, title: 'Дюна: Часть вторая', poster: '', average: 9, watchedAt: 0 }, titles);
    assert.match(html, /src="https:\/\/avatars\.mds\.yandex\.net\/get-kinopoisk-image\/dune\/600x900"/);
    assert.match(html, /data-fallback-posters=/);
}

// Favorites change at once; the last choice stays, a refused one gives its place back.
{
    const answers = [];
    const saved = [];
    const toasts = [];
    globalThis.document = { getElementById: () => null, querySelectorAll: () => [] };
    globalThis.Utils = { showToast: text => toasts.push(text) };
    const view = new ProfileInsightsView({
        i18n: { currentLocale: 'ru', get: key => key }, safeImageUrl: String, escapeHtml: String, movieUrl: String,
        onPinnedChange: list => { saved.push(list.map(item => item.movieId)); return new Promise((resolve, reject) => answers.push({ resolve, reject })); }
    });
    const ids = () => view.pinned.map(item => item.movieId);
    const settled = () => new Promise(resolve => setImmediate(resolve));
    view.renderFavorites([{ movieId: 1 }], { isOwn: true });

    view.togglePin({ movieId: 2 });
    assert.deepEqual(ids(), ['1', '2'], 'the film is there before the answer');
    view.togglePin({ movieId: 1 });
    assert.deepEqual(ids(), ['2'], 'a second press does not wait for the first');
    assert.deepEqual(saved, [['1', '2'], ['2']]);
    answers[0].resolve();
    await settled();
    assert.deepEqual(ids(), ['2'], 'the answer to an earlier press changes nothing');
    const { error } = console;
    console.error = () => {};
    answers[1].reject(new Error('offline'));
    await settled();
    assert.deepEqual(ids(), ['1', '2'], 'refused: the last stored list is back');
    assert.deepEqual(toasts, ['profile.insights.pin_failed']);

    view.togglePin({ movieId: 3 });
    answers[2].reject(new Error('offline'));
    await settled();
    console.error = error;
    assert.deepEqual(ids(), ['1', '2']);
    for (const movieId of [4, 5, 6]) view.togglePin({ movieId });
    view.togglePin({ movieId: 7 });
    assert.deepEqual(ids(), ['1', '2', '4', '5', '6']);
    assert.equal(toasts.at(-1), 'profile.insights.pinned_full_toast', 'a full list says so');
    delete globalThis.document;
    delete globalThis.Utils;
}

// Empty places for favorites: one invitation while there are none, then one place after the last film.
{
    const cell = () => ({ hidden: true, innerHTML: '', dataset: {}, childNodes: [1], addEventListener() {} });
    const cells = { profileFavorites: cell(), profileFavoritesList: cell(), profileFavoritesHint: cell() };
    globalThis.document = { getElementById: id => cells[id] ?? null, querySelectorAll: () => [] };
    globalThis.Utils = { posterHtml: () => '', filmTitles: Utils.filmTitles };
    const view = new ProfileInsightsView({
        i18n: { currentLocale: 'ru', get: key => key }, safeImageUrl: String, escapeHtml: String, movieUrl: String, onPinnedChange: async () => {}
    });
    const shown = (count, isOwn = true) => {
        view.renderFavorites(Array.from({ length: count }, (_, index) => ({ movieId: index + 1 })), { isOwn });
        const { innerHTML } = cells.profileFavoritesList;
        return [innerHTML.split('data-index=').length - 1, innerHTML.split('data-add-slot').length - 1, innerHTML.includes('banner--promo')];
    };
    assert.deepEqual(shown(0), [0, 1, true]);
    assert.equal(cells.profileFavoritesHint.hidden, true);
    assert.deepEqual(shown(2), [2, 1, false]);
    assert.equal(cells.profileFavoritesHint.hidden, false);
    assert.deepEqual(shown(5), [5, 0, false]);
    assert.deepEqual(shown(2, false), [2, 0, false], 'nobody adds films to another profile');
    shown(0, false);
    assert.equal(cells.profileFavorites.hidden, true);
    delete globalThis.document;
    globalThis.Utils = { filmTitles: Utils.filmTitles };
}

// The taste match is found beside the header: from the kept ratings of both people, or from the database.
{
    const cell = () => ({ hidden: true, innerHTML: '', childNodes: [1], classList: { toggle() {} }, querySelectorAll: () => [] });
    globalThis.document = { getElementById: id => (id === 'profileMatch' ? match : null) };
    const match = cell();
    const rated = (scores, unique = true) => Object.entries(scores).map(([movieId, rating]) => ({ movieId: Number(movieId), rating, unique }));
    const mine = { 1: 9, 2: 9, 3: 2, 4: 7, 5: 7, 6: 7 };
    const theirs = { 1: 10, 2: 8, 3: 9, 4: 7, 5: 7, 6: 7 };
    const known = { 1: { name: 'Известный', posterUrl: '' } };
    const asked = [];
    const view = new ProfileInsightsView({
        db: null, userService: null, safeImageUrl: url => url || '', escapeHtml: String, movieUrl: String,
        i18n: { currentLocale: 'ru', get: key => key },
        profileService: {
            getSortedUniqueRatings: async uid => { asked.push(uid); if (uid === 'broken') throw new Error('offline'); return rated(uid === 'me' ? mine : theirs); },
            ratingService: {
                readKeptRatings: async uid => (uid === 'stranger' ? null : { ratings: rated(uid === 'me' ? mine : theirs) }),
                newestFirst: ratings => ratings
            },
            movieCacheService: { getLibraryFilms: async (ids, options) => { assert.equal(options.onlyKept, true, 'the header does not wait for films'); return known; } }
        }
    });

    const kept = await view.findMatch({ targetUid: 'friend', viewerUid: 'me', onlyKept: true });
    assert.deepEqual(asked, [], 'the first frame asks the database for nothing');
    assert.equal(kept.common, 6);
    assert.deepEqual([...kept.titles.keys()], ['1'], 'a film nobody knows here is not called unknown');
    assert.equal(await view.findMatch({ targetUid: 'stranger', viewerUid: 'me', onlyKept: true }), null);

    view.showMatch(kept, 'Друг');
    assert.equal(match.hidden, false);
    assert.match(match.innerHTML, /Известный/);
    assert.match(match.innerHTML, /insight-list__title">\u00a0</, 'the place of a title that is still unknown');
    const first = match.innerHTML;
    view.renderMatch(kept.titles);
    assert.equal(match.innerHTML, first);
    view.renderMatch(new Map([['1', { title: 'Известный' }], ['3', { title: 'Спорный' }]]));
    assert.match(match.innerHTML, /insight-list__title">Спорный</);

    const { warn } = console;
    console.warn = () => {};
    assert.equal(await view.findMatch({ targetUid: 'friend', viewerUid: 'broken' }), null, 'a failure is no match, not an error');
    console.warn = warn;
    assert.equal((await view.findMatch({ targetUid: 'friend', viewerUid: 'me' })).score, kept.score);
    view.showMatch(null);
    assert.equal(match.hidden, true);
    delete globalThis.document;
}

console.log('Profile insights tests passed');
