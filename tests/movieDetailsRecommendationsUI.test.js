// «Похожие» on the film page with the real cards, classifier and recommendation service.
// The states of the section and the personal marks are in movieDetailsHistorySimilar.test.cjs.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { i18n } from '../src/shared/i18n/I18n.js';
import MediaClassifier from '../src/shared/utils/MediaClassifier.js';
import RecommendationService from '../src/shared/services/RecommendationService.js';
import TMDBService from '../src/shared/services/TMDBService.js';
import MovieCardModule from '../src/shared/components/MovieCard.js';
import Utils from '../src/shared/utils/Utils.js';
import helper from './helpers/movieDetailsSource.cjs';

i18n.currentLocale = 'ru';
const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://film.test/' });
const { document } = window;
window.i18n = i18n;
Object.assign(globalThis, {
    window, document, i18n, Utils, MediaClassifier, TMDBService, MovieCard: MovieCardModule.MovieCard || MovieCardModule,
    chrome: { runtime: { getURL: path => path, sendMessage: async () => {} } }
});
document.addEventListener = () => {}; // the page does not start by itself
const { warn, error } = console;
console.warn = console.error = () => {}; // about the files of the page that are not loaded here
vm.runInThisContext(helper.readMovieDetailsFiles().map(file => file.source.replace(/^import .*;\r?$/gm, '')).join('\n'));
Object.assign(console, { warn, error });

const film = { kinopoiskId: 1200, tmdbId: 55, type: 'FILM', genres: [{ name: 'драма' }] };
const similar = (...ids) => ids.map(id => ({ kinopoiskId: id, tmdbId: 90000 + id, name: `Фильм ${id}`, year: 2021, genreIds: [18] }));

/** A page of the film with its section drawn; `answer` is what the recommendation service gives. */
function openPage(answer, { user = null, bookmarks = {}, movie = film } = {}) {
    const page = Object.create(window.MovieDetailsManager.prototype);
    const calls = { recommendations: 0, bookmarks: [] };
    Object.assign(page, { elements: {}, currentUser: user, selectedMovie: movie });
    globalThis.firebaseManager = window.firebaseManager = {
        getFavoriteService: () => ({ getBookmarksBatch: async (uid, ids) => { calls.bookmarks.push(ids); return bookmarks; } }),
        getRatingService: () => ({ getScores: async () => new Map() }),
        getRecommendationService: () => ({ getRecommendationsForMovie: async () => { calls.recommendations += 1; return answer; } })
    };
    document.body.innerHTML = page.renderRecommendationsSectionPlaceholder(movie);
    return { page, calls };
}
const cards = () => [...document.querySelectorAll('#movieRecommendationsCarousel .movie-card-component:not(.md-similar-skeleton)')];
const cardIds = () => cards().map(card => Number(card.dataset.movieId));

// The heading follows the kind of the title, on the screen and for a screen reader.
for (const [heading, movie] of [
    ['Похожие фильмы', { type: 'FILM', genres: [{ name: 'боевик' }] }],
    ['Похожие сериалы', { type: 'TV_SERIES', isSeries: true, genres: [{ name: 'драма' }] }],
    ['Похожие мультфильмы', { type: 'FILM', genres: [{ name: 'мультфильм' }] }],
    ['Похожее', { type: 'ANIME', isSeries: true, genres: [{ name: 'аниме' }] }]
]) {
    openPage([], { movie: { kinopoiskId: 1, ...movie } });
    assert.equal(document.getElementById('movieRecommendationsTitle').textContent, heading);
    const rail = document.getElementById('movieRecommendationsCarousel');
    assert.deepEqual(['role', 'tabindex', 'aria-label'].map(name => rail.getAttribute(name)), ['region', '0', heading]);
    assert.equal(rail.querySelectorAll('.md-similar-skeleton').length, 5);
    assert.doesNotMatch(document.body.innerHTML, /\son(click|error|load)=/, 'the page forbids inline handlers');
}

// Every card leads to a Kinopoisk number; the film itself and its own parts are not «similar».
{
    const movie = { ...film, sequelsAndPrequels: [{ id: 1301 }, { filmId: 1302 }] };
    const { page, calls } = openPage(similar(1200, 1301, 1302, 301, 302, 303, 304), { movie });
    await page.loadRecommendationsAsync(movie);
    assert.deepEqual(cardIds(), [301, 302, 303, 304]);
    for (const card of cards()) {
        const links = [...card.querySelectorAll('a[href]')].map(link => new URL(link.href, 'https://film.test/').searchParams.get('movieId'));
        assert.ok(links.length > 0 && links.every(id => id === card.dataset.movieId), 'a TMDB number never gets into an address');
    }
    assert.deepEqual(calls.bookmarks, [], 'a guest has no bookmarks to read');
    await page.loadRecommendationsAsync(movie);
    assert.equal(calls.recommendations, 1, 'the page asks once');
    assert.deepEqual(cardIds(), [301, 302, 303, 304]);
}

// All bookmarks come in one read, and the menu of each card opens with the right marks.
{
    const { page, calls } = openPage(similar(501, 502, 503, 504, 505), {
        user: { uid: 'me' },
        bookmarks: { 501: { status: 'watching' }, 502: { status: null, isFavorite: true }, 503: { status: 'plan_to_watch' }, 504: { status: 'watched', isFavorite: true } }
    });
    await page.loadRecommendationsAsync(film);
    assert.equal(calls.bookmarks.length, 1);
    assert.deepEqual(cards().map(card => MovieCard.bookmarkOf(card)), [
        { status: 'watching', isFavorite: false },
        { status: null, isFavorite: true },
        { status: 'plan_to_watch', isFavorite: false },
        { status: 'watched', isFavorite: true },
        { status: null, isFavorite: false }
    ]);
}

// Bookmarks that cannot be read do not take the section down.
{
    const { page } = openPage(similar(601, 602, 603, 604), { user: { uid: 'me' } });
    firebaseManager.getFavoriteService = () => ({ getBookmarksBatch: async () => { throw new Error('permission denied'); } });
    console.warn = () => {};
    await page.loadRecommendationsAsync(film);
    console.warn = warn;
    assert.deepEqual(cardIds(), [601, 602, 603, 604]);
}

// An answer for a film the viewer has already left changes nothing.
{
    let answer;
    const { page } = openPage(new Promise(resolve => { answer = resolve; }));
    const loading = page.loadRecommendationsAsync(film);
    page.selectedMovie = { kinopoiskId: 1702, type: 'FILM' };
    answer(similar(701, 702, 703, 704));
    await loading;
    assert.deepEqual(cardIds(), []);
}

// The service keeps its answer: the second visit costs no request.
{
    let requests = 0;
    const service = new RecommendationService({
        tmdbService: {
            getRecommendations: async () => {
                requests += 1;
                return [1, 2, 3, 4, 5, 6].map(id => ({ id, title: `W${id}`, release_date: '2021', genre_ids: [28] }));
            },
            getSimilar: async () => []
        },
        idMappingService: {
            buildKey: (type, id) => `${type || 'movie'}:${id}`,
            resolveBatch: async items => new Map(items.map((item, index) => [`${item.mediaType || 'movie'}:${item.tmdbId || item.id}`, { kinopoiskId: 50000 + index }]))
        }
    });
    const first = await service.getRecommendationsForMovie(film);
    assert.equal(first.length, 6);
    assert.deepEqual(await service.getRecommendationsForMovie(film), first);
    assert.equal(requests, 1);
}

window.close();
console.log('«Похожие»: headings, links, own parts, bookmarks, a page left early and the kept answer passed');
