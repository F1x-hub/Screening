/**
 * Bookmarks page: the real page module against the real markup, services replaced.
 *
 * Covers the legacy «Избранное» status (shown as «Просмотрено» with a heart), tab
 * switches that do not load films again, the old `?filter=` addresses, search by the
 * original title, «Продолжить», pages of 48, the guest screen (a guest's local
 * collections stay hidden), the bulk status change and the «В коллекцию» picker.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const FavoriteService = require(path.join(root, 'src/shared/services/FavoriteService.js'));
const { PosterUrl } = require(path.join(root, 'src/shared/utils/PosterUrl.js'));

const BOOKMARKS = [
    { movieId: 1, movieTitle: 'Дюна', status: 'favorite', type: 'movie', updatedAt: 5 },
    { movieId: 2, movieTitle: 'Дюна: Часть вторая', status: 'watching', type: 'movie', updatedAt: 4 },
    { movieId: 3, movieTitle: 'Одни из нас', status: 'watching', type: 'tv-series', updatedAt: 3 },
    { movieId: 4, movieTitle: 'Начало', status: 'plan_to_watch', type: 'movie', updatedAt: 2 },
    { movieId: 5, movieTitle: 'Довод', status: 'watched', isFavorite: true, type: 'movie', updatedAt: 1 }
];
const MOVIES = {
    1: { name: 'Дюна', alternativeName: 'Dune', year: 2021 },
    4: { name: 'Начало', alternativeName: 'Inception', year: 2010, posterUrl: 'https://image.tmdb.org/t/p/w500/inception.jpg' },
    9: { name: 'Бегущий по лезвию', alternativeName: 'Blade Runner', year: 1982 }
};
const COLLECTIONS = [
    { id: 'dune', name: 'Вселенная Дюны', icon: 'film', movieIds: [1, 2, 9], updatedAt: 10 },
    { id: 'nolan', name: 'Нолан', icon: 'film', movieIds: [4], updatedAt: 9 }
];

const settle = async () => {
    for (let turn = 0; turn < 30; turn++) await new Promise(resolve => setTimeout(resolve, 0));
};

class FakeCollectionService {
    constructor() { this.calls = []; }
    async getCollections() { return FakeCollectionService.list(); }
    async addMovieToCollection(id, movieId) { this.calls.push(['add', id, movieId]); }
    async removeMovieFromCollection(id, movieId) { this.calls.push(['remove', id, movieId]); }
    static renderIconHtml() { return '<i></i>'; }
}
FakeCollectionService.list = () => COLLECTIONS.map(entry => ({ ...entry, movieIds: [...entry.movieIds] }));

let BookmarksPage;

async function openPage({ url = '', user = { uid: 'user-a' }, bookmarks = BOOKMARKS, progress = {}, stored = {}, episodeRatings = {} } = {}) {
    const dom = new JSDOM(read('src/pages/bookmarks/bookmarks.html'), {
        url: `https://extension.test/src/pages/bookmarks/bookmarks.html${url}`,
        pretendToBeVisual: true
    });
    const { window } = dom;
    window.HTMLElement.prototype.showPopover = function () { this.dataset.testOpen = 'true'; };
    window.HTMLElement.prototype.hidePopover = function () { delete this.dataset.testOpen; };
    window.scrollTo = () => {};

    const storage = { ...stored };
    const movieRequests = [];
    const favoriteCalls = [];
    const toasts = [];
    const favoriteService = {
        async getFavorites(uid, list) {
            favoriteCalls.push(['get', uid, list]);
            return bookmarks.map(entry => ({ ...entry }));
        },
        async updateStatus(uid, id, status) { favoriteCalls.push(['update', uid, String(id), status]); },
        async addToFavorites(uid, movie, status) { favoriteCalls.push(['add', uid, String(movie.movieId), status]); },
        async migrateLegacyFavorites() { return 0; },
        async migrateRatedToWatched() { return { created: 0, moved: 0 }; }
    };

    Object.assign(globalThis, {
        window,
        document: window.document,
        history: window.history,
        localStorage: window.localStorage,
        sessionStorage: window.sessionStorage,
        requestAnimationFrame: callback => setTimeout(callback, 0),
        CSS: { escape: value => String(value).replace(/["\\\]]/g, '\\$&') },
        Utils: {
            escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
            showToast: (...args) => toasts.push(args)
        },
        PosterUrl,
        FavoriteService,
        CollectionService: FakeCollectionService,
        MovieCardActions: class { bind() { return this; } },
        ProviderRatingsBackfill: class { constructor(options) { this.options = options; } start() { return this; } },
        ProgressService: class { async getAllProgress() { return progress; } },
        chrome: {
            storage: {
                local: {
                    async get(keys) {
                        const result = {};
                        for (const key of [].concat(keys)) if (key in storage) result[key] = storage[key];
                        return result;
                    },
                    async set(values) { Object.assign(storage, values); }
                },
                sync: { async get() { return { language: 'ru' }; } },
                onChanged: { addListener() {} }
            }
        },
        firebaseManager: {
            async waitForAuthReady() {},
            getCurrentUser: () => user,
            getFavoriteService: () => favoriteService,
            getMovieCacheService: () => ({
                async getBatchCachedMovies(ids) {
                    movieRequests.push([...ids]);
                    return Object.fromEntries(ids.filter(id => MOVIES[id]).map(id => [id, MOVIES[id]]));
                }
            }),
            getRatingService: () => null,
            getSeriesEpisodeRatingService: () => ({
                async getEpisodeRatings(uid, id) { return { episodes: Object.fromEntries((episodeRatings[id] || []).map(key => [key, { r: 8 }])) }; }
            })
        }
    });
    window.Icons = new Proxy({}, { get: (_, name) => (typeof name === 'string' ? `<svg data-icon="${name}"></svg>` : undefined) });
    window.firebaseManager = globalThis.firebaseManager;

    if (!BookmarksPage) {
        ({ BookmarksPage } = await import(pathToFileURL(path.join(root, 'src/pages/bookmarks/bookmarks.js')).href));
    }
    const page = new BookmarksPage();
    await page.init();
    await settle();
    const $ = selector => window.document.querySelector(selector);
    const $$ = selector => [...window.document.querySelectorAll(selector)];
    return { page, window, $, $$, storage, movieRequests, favoriteCalls, toasts };
}

const titles = $$ => $$('#bmList .bm-card__title').map(link => link.textContent);
const count = ($, tab) => $(`#bmTabs [data-tab="${tab}"] [data-count]`).textContent;

(async () => {
    // Legacy «Избранное» reads as «Просмотрено» with a heart; counts follow.
    {
        const { $, $$, page, movieRequests } = await openPage();
        assert.equal($('#bmShelf').hidden, false);
        assert.equal(count($, 'all'), '5');
        assert.equal(count($, 'watched'), '2', 'the legacy favourite is a watched title');
        assert.equal(count($, 'favorite'), '2', 'both hearts count');
        assert.equal(count($, 'watching'), '2');
        assert.equal(count($, 'collections'), '2');
        assert.equal(page.bookmarks.get('1').status, 'watched');
        assert.equal(page.bookmarks.get('1').isFavorite, true);
        assert.equal($$('#bmList .bm-card__fav').length, 2);
        assert.equal($('#bmRandomBtn').hidden, false, '«Что посмотреть?» shows while «Буду смотреть» has a title');
        // «Буду смотреть» holds only a film: with «Сериалы» on, the button is off with a hint.
        $('#bmLibBar [data-kind="series"]').click();
        await settle();
        assert.equal($('#bmRandomBtn').disabled, true);
        assert.equal($('#bmRandomBtn').title, 'В «Буду смотреть» нет сериалов');
        $('#bmLibBar [data-kind="all"]').click();
        await settle();
        assert.equal($('#bmRandomBtn').disabled, false);
        assert.equal($('#bmRandomBtn').hasAttribute('title'), false);

        // A tab switch filters what is loaded; it asks for no films again.
        const requests = movieRequests.length;
        $('#bmTabs [data-tab="favorite"]').click();
        await settle();
        assert.deepEqual(titles($$), ['Дюна', 'Довод']);
        assert.equal($('#bmTabs [data-tab="favorite"]').getAttribute('aria-selected'), 'true');
        assert.match(globalThis.window.location.search, /filter=favorite/);
        $('#bmTabs [data-tab="plan_to_watch"]').click();
        await settle();
        assert.deepEqual(titles($$), ['Начало']);
        assert.equal(movieRequests.length, requests, 'switching tabs loads no films');

        // Search matches the original title too.
        $('#bmTabs [data-tab="all"]').click();
        page.el.search.value = 'incep';
        page.el.search.dispatchEvent(new globalThis.window.Event('input'));
        await new Promise(resolve => setTimeout(resolve, 150));
        await settle();
        assert.deepEqual(titles($$), ['Начало']);

        // «Продолжить»: both «Смотрю» titles, each with a play button.
        assert.equal($('#bmContinue').hidden, false);
        assert.equal($$('#bmContinueList .bm-cont').length, 2);
        assert.equal($$('#bmContinueList [data-bm-action="play"]').length, 2);
        const seriesPlay = $('#bmContinueList [data-bm-action="play"][data-id="3"]');
        assert.deepEqual([seriesPlay.dataset.season, seriesPlay.dataset.episode], ['1', '1'], 'a series without progress opens S1E1');
        assert.equal($('#bmContinueList [data-bm-action="play"][data-id="2"]').hasAttribute('data-season'), false, 'a film names no episode');

        // Shelves: the recent collections and «Новая коллекция».
        assert.equal($$('#bmShelves [data-bm-action="open-collection"]').length, 2);
        assert.ok($('#bmShelves [data-bm-action="new-collection"]'));
    }

    // Bookmarks drawn from a fresh local cache still get their films once the user is known.
    {
        const { page, movieRequests, favoriteCalls } = await openPage({
            stored: {
                user: { uid: 'user-a' },
                'bookmarks_cache_user-a': { bookmarks: BOOKMARKS.map(entry => ({ ...entry })), timestamp: Date.now() }
            }
        });
        assert.equal(favoriteCalls.filter(call => call[0] === 'get').length, 0, 'a fresh cache skips the bookmark read');
        const asked = new Set(movieRequests.flat().map(String));
        for (const entry of BOOKMARKS) assert.ok(asked.has(String(entry.movieId)), `film ${entry.movieId} of a cached bookmark is requested`);
        assert.equal(page.movies.get('4')?.alternativeName, 'Inception');
    }

    // A rated episode counts as watched: the player stopped at 1×2, episodes up to 1×5 are
    // rated, so «Продолжить» opens 1×6.
    {
        const { $, page } = await openPage({
            progress: { 3: { season: 1, episode: 2, completed: false, timestamp: 600, duration: 3000, updatedAt: 9 } },
            episodeRatings: { 3: ['1:1', '1:2', '1:3', '1:4', '1:5'] }
        });
        assert.equal(page.playerProgress['3'].episode, 2, 'the player position is kept as saved');
        assert.equal(page.progress['3'].episode, 5);
        const play = $('#bmContinueList [data-bm-action="play"][data-id="3"]');
        assert.deepEqual([play.dataset.season, play.dataset.episode], ['1', '6']);
    }

    // Posters: Kinopoisk's Yandex CDN is accepted, and a refused bookmark address falls back
    // to the cached film's poster instead of leaving the card empty.
    {
        const cdn = 'https://cdnrrviubnyuntopbez5.svc.cdn.yandex.net/get-kinopoisk-image/4483445/522a8440/600x900';
        const { page } = await openPage({
            bookmarks: [
                { movieId: 1, movieTitle: 'Дюна', status: 'watched', type: 'movie', posterPath: cdn, updatedAt: 2 },
                { movieId: 4, movieTitle: 'Начало', status: 'watched', type: 'movie', posterPath: 'https://evil.example/a.jpg', updatedAt: 1 }
            ]
        });
        assert.equal(page.itemById.get('1').poster, cdn);
        assert.equal(page.itemById.get('4').poster, MOVIES[4].posterUrl);
    }

    // `?filter=watchlist` opens «Буду смотреть»; an empty watchlist hides «Что посмотреть?».
    {
        const { $, $$ } = await openPage({ url: '?filter=watchlist' });
        assert.equal($('#bmTabs [data-tab="plan_to_watch"]').getAttribute('aria-selected'), 'true');
        assert.deepEqual(titles($$), ['Начало']);
    }
    {
        const { $ } = await openPage({ bookmarks: BOOKMARKS.filter(entry => entry.status !== 'plan_to_watch') });
        assert.equal($('#bmRandomBtn').hidden, true);
    }

    // `?filter=collection:dune` opens the collection; a film without a bookmark is marked.
    {
        const { $, $$ } = await openPage({ url: '?filter=collection:dune' });
        assert.equal($('#bmCollection').hidden, false);
        assert.equal($('#bmShelf').hidden, true);
        assert.equal($('#bmCollTitle').textContent, 'Вселенная Дюны');
        assert.equal($$('#bmCollList .bm-card').length, 3);
        assert.equal($$('#bmCollList .bm-card__nobm').length, 1, 'Бегущий по лезвию is not bookmarked');
        $('[data-bm-action="close-collection"]').click();
        await settle();
        assert.equal($('#bmCollection').hidden, true);
        assert.equal($('#bmShelf').hidden, false);
        assert.doesNotMatch(globalThis.window.location.search, /collection/);
    }

    // Pages of 48 with «Показать ещё».
    {
        const many = Array.from({ length: 60 }, (_, index) => ({ movieId: 100 + index, movieTitle: `Фильм ${index}`, status: 'watched', updatedAt: index }));
        const { $, $$ } = await openPage({ bookmarks: many });
        assert.equal($$('#bmList .bm-card').length, 48);
        assert.equal($('#bmMore').hidden, false);
        $('#bmMore [data-bm-action="more"]').click();
        await settle();
        assert.equal($$('#bmList .bm-card').length, 60);
        assert.equal($('#bmMore').hidden, true);
    }

    // A guest sees the sign-in screen and no collections, local ones included.
    {
        const { $, page } = await openPage({ user: null });
        assert.equal($('#bmShelf').hidden, true);
        assert.equal($('#bmBlank').hidden, false);
        assert.ok($('#bmBlank [data-bm-action="sign-in"]'));
        assert.deepEqual(page.collections, []);
    }

    // Selection: a bulk status change writes only what changes.
    {
        const { $, $$, page, favoriteCalls, toasts } = await openPage();
        $('#bmSelectBtn').click();
        await settle();
        assert.equal($$('#bmList [data-select-id]').length, 5);
        page.toggleSelected('4');
        page.toggleSelected('5');
        await settle();
        assert.equal($('#bmBulk').hidden, false);
        await page.bulkStatus('watched');
        await settle();
        assert.deepEqual(favoriteCalls.filter(call => call[0] !== 'get'), [['update', 'user-a', '4', 'watched']]);
        assert.equal(page.bookmarks.get('4').status, 'watched');
        assert.equal(toasts.length, 1);
        page.endSelection();
        assert.equal($('#bmBulk').hidden, true);
    }

    // The «В коллекцию» picker ticks the collections that hold the film.
    {
        const { $, page } = await openPage();
        const anchor = $('#bmList [data-bm-action="pick"][data-id="1"]');
        assert.ok(anchor, 'the folder button is on the card');
        page.openPopover('item', anchor, '1', { focusSearch: true });
        const rows = [...page.el.popover.querySelectorAll('[data-bm-action="pick-toggle"]')];
        assert.equal(rows.length, 2);
        const dune = rows.find(row => row.dataset.collectionId === 'dune');
        const nolan = rows.find(row => row.dataset.collectionId === 'nolan');
        assert.equal(dune.getAttribute('aria-checked') ?? dune.getAttribute('aria-pressed'), 'true');
        assert.equal(nolan.getAttribute('aria-checked') ?? nolan.getAttribute('aria-pressed'), 'false');
        await page.toggleInCollection('1', 'nolan');
        assert.deepEqual(page.collections.find(entry => entry.id === 'nolan').movieIds.map(String), ['4', '1']);
    }

    console.log('bookmarksPageSwitch: legacy favourite, tabs without reloads, ?filter= addresses, search, continue, pages, guest, bulk status, picker — ok');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
