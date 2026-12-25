'use strict';
// «<Франшиза> — вся история» and «Похожие» on Movie Details: the merged story (order,
// dedupe, meta), poster badges and the watched progress from the viewer's own data,
// the personal mark of «Похожие», «Скрыть просмотренные» and the section states.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');

const source = readMovieDetailsFiles()
    .map(file => file.source.replace(/^import .*;\r?$/gm, ''))
    .join('\n');

function createStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem: key => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key),
        values
    };
}

function createHarness({ user = { uid: 'user-a' }, bookmarks = {}, ratings = {}, storage = createStorage(), recommendations = null } = {}) {
    const dom = new JSDOM('<!doctype html><body><div class="movie-detail-description"><div id="userRatingsSection"></div></div></body>');
    const { document } = dom.window;
    document.addEventListener = () => {};
    const reads = { bookmarks: [], ratings: [] };
    const createdCards = [];
    const firebaseManager = {
        getFavoriteService: () => ({
            getBookmarksBatch: async (uid, ids, { onRead }) => {
                reads.bookmarks.push({ uid, ids, onRead });
                if (bookmarks instanceof Error) throw bookmarks;
                return bookmarks;
            }
        }),
        getRatingService: () => ({
            getScores: async uid => {
                reads.ratings.push(uid);
                return new Map(Object.entries(ratings));
            }
        }),
        getRecommendationService: () => ({
            getRecommendationsForMovie: async () => {
                if (recommendations instanceof Error) throw recommendations;
                return recommendations || [];
            }
        })
    };
    const MovieCard = {
        create(data, options) {
            const card = document.createElement('div');
            card.className = 'movie-card-component mc-variant-search';
            card.dataset.kinopoiskId = card.dataset.movieId = String(data.movie.kinopoiskId);
            createdCards.push({ data, options, card });
            return card;
        },
        setBookmark() {},
        setPersonalMark(card, label) { card.dataset.mark = label; }
    };
    const context = vm.createContext({
        window: { document }, document, console, Date, Number, String, Boolean, Array, Object, Map, Set, Math, Promise,
        setTimeout, clearTimeout, URLSearchParams,
        localStorage: storage, firebaseManager, MovieCard,
        i18n: { currentLocale: 'ru', get: key => key },
        Utils: require('../src/shared/utils/Utils.js')
    });
    vm.runInContext(source, context);
    const manager = Object.create(context.window.MovieDetailsManager.prototype);
    manager.escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    manager.currentUser = user;
    manager.elements = {};
    return { manager, document, reads, createdCards, storage };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const plain = value => JSON.parse(JSON.stringify(value));
const ids = cards => Array.from(cards).map(card => card.dataset.kinopoiskId);

const thisYear = new Date().getFullYear();
const movie = {
    kinopoiskId: 2,
    tmdbId: 20,
    name: 'Часть 2',
    year: 2004,
    collection: { tmdbId: 9, name: 'Сага' },
    sequelsAndPrequels: [
        { id: 1, name: 'Часть 1', year: 2002, relationType: 'PREQUEL' },
        { id: 3, name: 'Часть 3 (дубль)', year: 2007, relationType: 'SEQUEL' },
        { id: 7, name: 'Сериал по мотивам', year: 2010, type: 'tv-series', relationType: 'SPIN_OFF' }
    ]
};
const parts = [
    { kinopoiskId: 3, tmdbId: 30, title: 'Часть 3', releaseDate: '2007-05-01' },
    { kinopoiskId: 2, tmdbId: 20, title: 'Часть 2', releaseDate: '2004-06-30' },
    { kinopoiskId: 4, tmdbId: 40, title: 'Часть 4', releaseDate: `${thisYear + 2}-01-01` }
];

// 1. One story: collection parts, the relations they lack, the current title; by year, no duplicates.
{
    const { manager } = createHarness();
    const items = manager.buildHistoryItems(movie, parts);
    assert.deepEqual(plain(items.map(item => item.kinopoiskId)), [1, 2, 3, 7, 4], 'sorted by year, the future part last');
    assert.equal(items.filter(item => item.kinopoiskId === 3).length, 1, 'a relation the collection covers is not repeated');
    assert.equal(items.find(item => item.kinopoiskId === 3).source, 'collection', 'the collection wins a duplicate');
    assert.deepEqual(plain(items.filter(item => item.current).map(item => item.kinopoiskId)), [2], 'only this page is current');
    assert.deepEqual(plain(items.filter(item => item.upcoming).map(item => item.kinopoiskId)), [4], 'a future release is upcoming');

    const meta = Object.fromEntries(items.map(item => [item.kinopoiskId, manager.getHistoryMeta(item)]));
    assert.equal(meta[1], '2002 · фильм, приквел');
    assert.equal(meta[2], '2004 · фильм');
    assert.equal(meta[7], '2010 · сериал, спин-офф');

    // Without a collection the relations alone tell the story, the current title included once.
    const standalone = manager.buildHistoryItems({ ...movie, collection: null, isSeries: true, year: 2005 }, []);
    assert.deepEqual(plain(standalone.map(item => item.kinopoiskId)), [1, 2, 3, 7]);
    assert.equal(standalone.find(item => item.current).kind, 'series', 'isSeries makes the current title a series');

    // Titles only match by stable IDs, never by name.
    const sameName = manager.buildHistoryItems({ kinopoiskId: 50, name: 'X', sequelsAndPrequels: [{ id: 51, name: 'X' }, { id: 52, name: 'X' }] }, []);
    assert.equal(sameName.length, 3);
}

// 2. Badges: «Сейчас» beats everything, a watched title shows the own score, «Скоро» only otherwise.
{
    const { manager } = createHarness();
    assert.equal(manager.getHistoryBadge({ current: true }, { watched: true, rating: 9 }).text, 'Сейчас');
    assert.equal(manager.getHistoryBadge({}, { watched: true, rating: 8 }).text, 'Смотрел · 8');
    assert.equal(manager.getHistoryBadge({}, { watched: true, rating: 7.5 }).text, 'Смотрел · 7,5');
    assert.equal(manager.getHistoryBadge({}, { watched: true, rating: 0 }).text, 'Смотрел');
    assert.equal(manager.getHistoryBadge({ upcoming: true }, null).text, 'Скоро');
    assert.equal(manager.getHistoryBadge({}, { plan: true, watched: false }), null, 'a plan is not a history badge');
    assert.equal(manager.getHistoryBadge({}, null), null, 'no data, no badge');
}

// 3. readPersonalMarks: one batch per service, legacy «favorite» = watched, a score = watched, signed out = null.
(async () => {
    {
        const { manager, reads } = createHarness({
            bookmarks: { 1: { status: 'favorite' }, 3: { status: 'plan_to_watch' }, 5: { status: 'watching' } },
            ratings: { 3: 6, 4: 0 }
        });
        const result = await manager.readPersonalMarks([1, 3, 3, '4', 5, 0, 'x']);
        assert.equal(reads.bookmarks.length, 1);
        assert.equal(reads.ratings.length, 1);
        assert.deepEqual(plain(reads.bookmarks[0].ids), [1, 3, 4, 5], 'ids are deduped and cleaned once');
        assert.deepEqual(plain(result.marks.get('1')), { rating: 0, status: 'watched', watched: true, plan: false });
        assert.deepEqual(plain(result.marks.get('3')), { rating: 6, status: 'plan_to_watch', watched: true, plan: true });
        assert.equal(result.marks.has('4'), false, 'a zero score is no mark');
        assert.equal(result.marks.get('5').watched, false, '«watching» is not watched');
    }
    {
        const { manager, reads } = createHarness({ user: null });
        assert.equal(await manager.readPersonalMarks([1, 2]), null, 'signed out reads nothing');
        assert.equal(reads.bookmarks.length + reads.ratings.length, 0);
    }
    {
        const { manager } = createHarness({ bookmarks: new Error('offline'), ratings: { 1: 8 } });
        const warn = console.warn;
        console.warn = () => {};
        const result = await manager.readPersonalMarks([1, 2]);
        console.warn = warn;
        assert.deepEqual([...result.marks.keys()], ['1'], 'a failed batch invents nothing; the other one still counts');
    }

    // 4. The history section: drawn without marks, then badges and «Вы посмотрели X из Y вышедших».
    {
        const { manager, document, reads } = createHarness({ bookmarks: { 1: { status: 'watched' } }, ratings: { 3: 8 } });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('afterbegin', manager.renderHistorySection(movie));
        const section = document.getElementById('movieHistorySection');
        assert.equal(section.querySelector('.md-section-label').textContent, 'Франшиза и связанное');
        assert.equal(section.querySelector('h2').textContent, 'Сага — вся история');
        assert(section.querySelector('.md-skeleton-card'), 'the collection waits on skeletons');

        manager.renderHistoryInto(movie, parts);
        assert.deepEqual(ids(section.querySelectorAll('.md-history-card')), ['1', '2', '3', '7', '4']);
        assert.equal(section.querySelector('.md-history-badge--watched'), null, 'no personal badge before the read');
        await tick();
        await tick();
        assert.equal(reads.bookmarks.length, 1, 'one batch for the whole rail');
        const badges = Object.fromEntries(Array.from(section.querySelectorAll('.md-history-card'))
            .map(card => [card.dataset.kinopoiskId, card.querySelector('.md-history-badge')?.textContent || '']));
        assert.deepEqual(badges, { 1: 'Смотрел', 2: 'Сейчас', 3: 'Смотрел · 8', 7: '', 4: 'Скоро' });
        const progress = section.querySelector('.md-history-progress');
        assert.equal(progress.hidden, false);
        assert.equal(progress.querySelector('.md-history-progress-text').textContent, 'Вы посмотрели 2 из 4 вышедших',
            'the upcoming part is not counted; the current one is');
        assert.equal(progress.querySelector('.md-history-progress-fill').style.width, '50%');

        // Same title again: cached marks, no second read.
        manager.renderHistoryInto(movie, parts);
        await tick();
        assert.equal(reads.bookmarks.length, 1);

        // The film marked or scored on its own page counts at once, and stops counting as soon.
        const watched = () => progress.querySelector('.md-history-progress-text').textContent;
        manager.patchBookmarkState({ status: 'watched' });
        assert.equal(watched(), 'Вы посмотрели 3 из 4 вышедших');
        manager.patchPersonalRating({ rating: 9 }, manager.capturePageContext());
        manager.patchBookmarkState(null);
        assert.equal(watched(), 'Вы посмотрели 3 из 4 вышедших', 'a scored film is a watched one');
        manager.patchPersonalRating(null, manager.capturePageContext());
        assert.equal(watched(), 'Вы посмотрели 2 из 4 вышедших');
    }
    {
        const { manager, document } = createHarness({ user: null });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('afterbegin', manager.renderHistorySection(movie));
        manager.renderHistoryInto(movie, parts);
        await tick();
        assert.equal(document.querySelector('.md-history-progress').hidden, true, 'no progress for a guest');
        assert.equal(document.querySelectorAll('.md-history-badge--watched').length, 0);
    }
    {
        // Fewer than two released titles: no progress even for a signed-in viewer.
        const { manager, document } = createHarness({ ratings: { 60: 7 } });
        const short = { kinopoiskId: 60, name: 'Один', year: 2001, sequelsAndPrequels: [{ id: 61, name: 'Анонс', year: thisYear + 3 }] };
        manager.selectedMovie = short;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('afterbegin', manager.renderHistorySection(short));
        await tick();
        await tick();
        assert.equal(document.querySelectorAll('.md-history-card').length, 2);
        assert.equal(document.querySelector('.md-history-progress').hidden, true, 'Y < 2 hides the progress');
    }
    {
        // A mark that arrives after the viewer left for another title is dropped.
        const { manager, document } = createHarness({ ratings: { 1: 9 } });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('afterbegin', manager.renderHistorySection(movie));
        manager.renderHistoryInto(movie, parts);
        manager.selectedMovie = { kinopoiskId: 99, name: 'Другой' };
        await tick();
        await tick();
        assert.equal(document.querySelectorAll('.md-history-badge--watched').length, 0, 'stale marks do not paint');
    }

    // 5. «Похожие»: KP-only cards, the personal mark, hide-watched with its stored choice.
    const recs = Array.from({ length: 6 }, (_, index) => ({ kinopoiskId: 100 + index, name: `Похожий ${index}`, genres: [] }));
    {
        const storage = createStorage();
        const { manager, document, createdCards, reads } = createHarness({
            storage,
            recommendations: [...recs, { kinopoiskId: 2, name: 'Сама страница', genres: [] }],
            bookmarks: { 100: { status: 'watched' }, 101: { status: 'plan_to_watch' } },
            ratings: { 102: 8, 103: 6.5 }
        });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('beforeend', manager.renderRecommendationsSectionPlaceholder(movie));
        const toggle = document.getElementById('movieSimilarHideWatched');
        assert.equal(toggle.getAttribute('role'), 'switch');
        assert.equal(toggle.getAttribute('aria-checked'), 'false');
        assert.equal(toggle.hidden, true, 'the switch waits for personal data');

        await manager.loadRecommendationsAsync(movie);
        assert.equal(reads.bookmarks.length, 1, 'one bookmarks batch for the rail');
        assert.deepEqual(createdCards.map(entry => entry.data.movie.kinopoiskId), [100, 101, 102, 103, 104, 105],
            'the page itself is excluded');
        assert(createdCards.every(entry => entry.options.ratingBadges === 'kp'), 'only the KP score on the poster');
        assert.deepEqual(createdCards.map(entry => entry.options.personalMark), ['', 'В планах', 'Ваша 8', 'Ваша 6,5', '', '']);
        assert.equal(createdCards[0].data.isWatched, true, 'the card menu still knows the bookmark');
        assert.equal(toggle.hidden, false, 'a signed-in viewer gets the switch');

        const carousel = document.getElementById('movieRecommendationsCarousel');
        const visible = () => Array.from(carousel.querySelectorAll('.movie-card-component')).filter(card => !card.hidden).length;
        assert.equal(visible(), 6);

        manager.toggleHideWatchedSimilar();
        assert.equal(storage.getItem('movie_details_hide_watched_similar'), '1', 'the choice is remembered');
        assert.equal(toggle.getAttribute('aria-checked'), 'true');
        assert.deepEqual(ids(Array.from(carousel.querySelectorAll('.movie-card-component')).filter(card => card.hidden)),
            ['100', '102', '103'], 'watched and scored cards hide');
        assert.equal(visible(), 3);
        assert.equal(carousel.hidden, true, 'fewer than four left gives way to one line');
        assert.equal(document.getElementById('movieSimilarAllWatched').hidden, false);
        assert.equal(document.getElementById('movieSimilarAllWatched').textContent, 'Всё похожее вы уже посмотрели');

        manager.toggleHideWatchedSimilar();
        assert.equal(storage.getItem('movie_details_hide_watched_similar'), null);
        assert.equal(visible(), 6);
        assert.equal(carousel.hidden, false);
        assert.equal(document.getElementById('movieSimilarAllWatched').hidden, true);

        // A status chosen in the card's own menu shows on its poster at once; a score stays above it.
        const markOf = id => carousel.querySelector(`[data-movie-id="${id}"]`).dataset.mark;
        manager.changePersonalMark(104, { status: 'plan_to_watch' });
        assert.equal(markOf(104), 'В планах');
        manager.changePersonalMark(101, { status: null });
        assert.equal(markOf(101), '');
        manager.changePersonalMark(102, { status: 'plan_to_watch' });
        assert.equal(markOf(102), 'Ваша 8');
        // The copy of the bookmarks was old, and the database has others.
        reads.bookmarks[0].onRead({ 101: { status: 'plan_to_watch' }, 104: { status: 'plan_to_watch' }, 100: { status: 'watched' } });
        assert.deepEqual([markOf(101), markOf(104), markOf(102)], ['В планах', 'В планах', 'Ваша 8']);
        manager.changePersonalMark(101, { status: null });
        manager.toggleHideWatchedSimilar();
        const hidden = () => ids(Array.from(carousel.querySelectorAll('.movie-card-component')).filter(card => card.hidden));
        manager.changePersonalMark(100, { status: null });
        assert.deepEqual(hidden(), ['102', '103']);
        manager.changePersonalMark(105, { status: 'watched' });
        assert.deepEqual(hidden(), ['102', '103', '105'], 'it goes with the other watched ones');
        manager.toggleHideWatchedSimilar();
    }
    {
        // A stored «on» applies on the next page; with four or more left the rail stays.
        const storage = createStorage({ movie_details_hide_watched_similar: '1' });
        const { manager, document } = createHarness({ storage, recommendations: recs, ratings: { 100: 7 } });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('beforeend', manager.renderRecommendationsSectionPlaceholder(movie));
        assert.equal(document.getElementById('movieSimilarHideWatched').getAttribute('aria-checked'), 'true');
        await manager.loadRecommendationsAsync(movie);
        const carousel = document.getElementById('movieRecommendationsCarousel');
        assert.equal(Array.from(carousel.children).filter(card => card.hidden).length, 1);
        assert.equal(carousel.hidden, false);
        assert.equal(document.getElementById('movieSimilarAllWatched').hidden, true);
    }
    {
        // A guest: no switch, no marks, nothing hidden.
        const { manager, document, createdCards } = createHarness({ user: null, recommendations: recs });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('beforeend', manager.renderRecommendationsSectionPlaceholder(movie));
        await manager.loadRecommendationsAsync(movie);
        assert.equal(document.getElementById('movieSimilarHideWatched').hidden, true);
        assert(createdCards.every(entry => entry.options.personalMark === ''));
    }

    // 6. States: an error keeps the section with «Повторить»; too few folds it away.
    {
        const { manager, document } = createHarness({ recommendations: new Error('down') });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('beforeend', manager.renderRecommendationsSectionPlaceholder(movie));
        const warn = console.warn;
        const error = console.error;
        console.warn = () => {};
        console.error = () => {};
        await manager.loadRecommendationsAsync(movie);
        console.warn = warn;
        console.error = error;
        const retry = document.querySelector('#movieRecommendationsCarousel [data-action="retry-similar"]');
        assert(retry, 'a retry row replaces the skeletons');
        assert.equal(retry.textContent, 'Повторить');
        assert.notEqual(document.getElementById('movieRecommendationsSection').dataset.collapsed, 'true');
    }
    {
        const { manager, document } = createHarness({ recommendations: recs.slice(0, 3) });
        manager.selectedMovie = movie;
        document.querySelector('.movie-detail-description')
            .insertAdjacentHTML('beforeend', manager.renderRecommendationsSectionPlaceholder(movie));
        await manager.loadRecommendationsAsync(movie);
        const section = document.getElementById('movieRecommendationsSection');
        assert.equal(section.dataset.collapsed, 'true', 'three similar titles fold the section');
        assert.equal(section.getAttribute('aria-hidden'), 'true');
        assert(section.hasAttribute('inert'));
        assert(section.isConnected, 'the folded section stays in the DOM');
    }

    console.log('Movie Details history and «Похожие»: merge, badges, progress, personal marks, hide-watched and states passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
