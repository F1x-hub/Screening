/**
 * Bookmarks page: the real page module against the real markup, services replaced; the
 * bookmark service itself is real except for its reads and writes of the database.
 *
 * Covers the legacy «Избранное» status (shown as «Просмотрено» with a heart), tab
 * switches that do not load films again, the old `?filter=` addresses, search by the
 * original title, «Продолжить», pages of 48, the guest screen (a guest's local
 * collections stay hidden), the bulk changes with «Отменить», the «В коллекцию» picker, a
 * film that leaves the list and comes back, names of films without a document, this
 * browser's copies (the first frame, a repeated visit, another tab), and a server or a
 * sign-in that does not answer.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');
const { installPopovers, isOpen } = require('./helpers/popover.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const FavoriteService = require(path.join(root, 'src/shared/services/FavoriteService.js'));
const { MovieCardActions } = require(path.join(root, 'src/shared/components/MovieCardActions.js'));
const { PosterUrl } = require(path.join(root, 'src/shared/utils/PosterUrl.js'));

const BOOKMARKS = [
    { movieId: 1, movieTitle: 'Дюна', status: 'favorite', type: 'movie', updatedAt: 5 },
    { movieId: 2, movieTitle: 'Дюна: Часть вторая', status: 'watching', type: 'movie', updatedAt: 4 },
    { movieId: 3, movieTitle: 'Одни из нас', status: 'watching', type: 'tv-series', updatedAt: 3 },
    { movieId: 4, movieTitle: 'Начало', status: 'plan_to_watch', type: 'movie', updatedAt: 2 },
    { movieId: 5, movieTitle: 'Довод', status: 'watched', isFavorite: true, type: 'movie', updatedAt: 1 }
];
// Film documents of the database and, by number, what only Kinopoisk knows.
const MOVIES = {
    1: { name: 'Дюна', alternativeName: 'Dune', year: 2021 },
    4: { name: 'Начало', alternativeName: 'Inception', year: 2010, posterUrl: 'https://image.tmdb.org/t/p/w500/inception.jpg' },
    9: { name: 'Бегущий по лезвию', alternativeName: 'Blade Runner', year: 1982 }
};
const KINOPOISK = { 77: { kinopoiskId: 77, name: 'Солярис', year: 1972 } };
const COLLECTIONS = [
    { id: 'dune', name: 'Вселенная Дюны', icon: 'film', movieIds: [1, 2, 9], updatedAt: 10 },
    { id: 'nolan', name: 'Нолан', icon: 'film', movieIds: [4], updatedAt: 9 }
];
const USER = { uid: 'user-a' };
const COPY = { bookmarks: 'bookmarks_cache_user-a', collections: 'collections_cache_user-a', films: 'bookmarks_films_v1_user-a' };

const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const settle = async () => { for (let turn = 0; turn < 12; turn++) await wait(); };
const until = async (condition, message) => {
    for (let turn = 0; turn < 300; turn++) {
        if (condition()) return;
        await wait(10);
    }
    assert.fail(message);
};
/** Runs `work` without the messages the page prints about a failure. */
const quietly = async work => {
    const { error, warn } = console;
    console.error = console.warn = () => {};
    try { return await work(); } finally { Object.assign(console, { error, warn }); }
};

/** One browser: its storage outlives the pages opened with it, and tells them about every change. */
function openBrowser(stored = {}) {
    const data = structuredClone(stored);
    const listeners = new Set();
    const announce = changes => setTimeout(() => listeners.forEach(listener => listener(changes, 'local')));
    return {
        data,
        listeners,
        local: {
            get: async keys => structuredClone(Object.fromEntries([].concat(keys).filter(key => key in data).map(key => [key, data[key]]))),
            getKeys: async () => Object.keys(data),
            async set(values) {
                Object.assign(data, structuredClone(values));
                announce(Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }])));
            },
            async remove(keys) {
                for (const key of [].concat(keys)) delete data[key];
                announce(Object.fromEntries([].concat(keys).map(key => [key, {}])));
            }
        }
    };
}
/** A browser that has read the lists before. */
const withCopies = ({ timestamp = Date.now(), films = {} } = {}) => openBrowser({
    user: USER,
    [COPY.bookmarks]: { bookmarks: BOOKMARKS, timestamp },
    [COPY.collections]: { collections: COLLECTIONS, timestamp },
    [COPY.films]: films
});

let server;
class FakeCollectionService {
    static calls = [];
    static renderIconHtml() { return '<i></i>'; }
    async getCollections() {
        if (!server.up) throw new Error('offline');
        return structuredClone(server.collections);
    }
    async write(call, change) {
        FakeCollectionService.calls.push(call);
        if (!server.up) throw new Error('offline');
        await FavoriteService.changeCopy('collections', USER.uid, change);
    }
    addMovieToCollection(id, ...movieIds) {
        return this.write(['add', id, ...movieIds], list => list.map(entry => (entry.id === id
            ? { ...entry, movieIds: [...new Set([...entry.movieIds, ...movieIds])] } : entry)));
    }
    removeMovieFromCollection(id, ...movieIds) {
        return this.write(['remove', id, ...movieIds], list => list.map(entry => (entry.id === id
            ? { ...entry, movieIds: entry.movieIds.filter(movieId => !movieIds.includes(movieId)) } : entry)));
    }
    async createCollection(name) {
        const made = { id: 'made', name, icon: 'film', movieIds: [], createdAt: Date.now() };
        await this.write(['create', name], list => [...list, made]);
        return made;
    }
}

let BookmarksPage;
let shown = null;

/**
 * Opens the page in `browser`, after closing the one before. `signIn` is what `getVisitor()` answers;
 * with a promise the page is returned before it does.
 */
async function openPage({ url = '', user = USER, signIn = user, browser = openBrowser(), bookmarks = BOOKMARKS, collections = COLLECTIONS, progress = {}, episodeRatings = {}, up = true } = {}) {
    if (shown) {
        Object.values(shown.page.timers).forEach(clearTimeout);
        Object.assign(shown.page, { whenIdle() {}, queueRender() {} });
        shown.browser.listeners.clear();
    }
    server = { up, gate: null, collections };
    FakeCollectionService.calls = [];

    const dom = new JSDOM(read('src/pages/bookmarks/bookmarks.html'), {
        url: `https://extension.test/src/pages/bookmarks/bookmarks.html${url}`,
        pretendToBeVisual: true
    });
    const { window } = dom;
    installPopovers(window);
    // jsdom has no moveBefore; it differs from insertBefore only in what a browser keeps.
    window.Element.prototype.moveBefore = window.Node.prototype.insertBefore;
    window.Element.prototype.checkVisibility = function () { return this.isConnected && !this.closest('[hidden]'); };
    window.scrollTo = () => {};

    const movieRequests = [];
    const kinopoiskRequests = [];
    const favoriteCalls = [];
    const toasts = [];
    // Whether the copy holds is asked by two counts; null is «not answered».
    const favoriteService = new FavoriteService({ db: null, getVisitor: async () => signIn, countDocuments: async () => null });
    const answer = async call => {
        favoriteCalls.push(call);
        await server.gate;
        if (!server.up) throw new Error('offline');
    };
    const storedOf = id => bookmarks.find(entry => String(entry.movieId) === String(id)) || null;
    /** Answers as FavoriteService does: the bookmark after the write and the record before it. */
    const change = async (call, id, patch) => {
        await answer(call);
        const previous = storedOf(id);
        const next = { ...FavoriteService.normalizeBookmark(previous), updatedAt: Date.now(), ...patch };
        const bookmark = next.status || next.isFavorite ? next : null;
        await favoriteService.invalidateBookmarksCache(USER.uid, [{ movieId: Number(id), bookmark }]);
        return { bookmark, previous };
    };
    Object.assign(favoriteService, {
        async getFavorites(uid, list, sortBy, order, options) {
            await answer(['get', uid, list, options?.throwOnError === true]);
            return structuredClone(bookmarks);
        },
        setStatus: (uid, movie, status) => change(['status', String(movie.movieId), status], movie.movieId, { status }),
        clearStatus: (uid, id, status) => change(['clear', String(id), status], id, { status: null }),
        setFavorite: (uid, movie, on) => change(['heart', String(movie.movieId), on], movie.movieId, { isFavorite: on }),
        restoreBookmark: (uid, id, previous) => change(['restore', String(id), previous?.status || null], id, previous),
        async changeMany(uid, ids, changes) {
            await answer(['many', ids, changes]);
            const films = ids.map(movieId => {
                const previous = storedOf(movieId);
                return { movieId, previous, bookmark: changes && { ...FavoriteService.normalizeBookmark(previous), ...changes, updatedAt: Date.now() } };
            });
            await favoriteService.invalidateBookmarksCache(uid, films);
            return films;
        },
        async restoreMany(uid, ids, films) {
            await answer(['restoreMany', films.map(film => [film.movieId, film.previous.status])]);
            await favoriteService.invalidateBookmarksCache(uid, films.map(({ movieId, previous }) => ({ movieId, bookmark: previous })));
        },
        async isFavoritesLimitReached() { return false; },
        async migrateNumericIds() { return 0; },
        async migrateLegacyFavorites() { return 0; },
        async migrateRatedToWatched() { return { created: 0, moved: 0 }; }
    });

    Object.assign(globalThis, {
        window,
        document: window.document,
        Node: window.Node,
        history: window.history,
        localStorage: window.localStorage,
        sessionStorage: window.sessionStorage,
        requestAnimationFrame: callback => setTimeout(callback, 0),
        IntersectionObserver: class { observe() {} },
        Utils: {
            escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
            showToast: (...args) => {
                const toast = { args, gone: false, dismiss() { toast.gone = true; } };
                toasts.push(toast);
                return toast;
            },
            keepPlace: () => window.history.state?.place || {},
            returnToPlace: () => window.history.state?.place || {},
            pictureAt: require('../src/shared/utils/Utils.js').pictureAt,
            filmTitles: require('../src/shared/utils/Utils.js').filmTitles,
            guestHtml: require('../src/shared/utils/Utils.js').guestHtml,
            genreName: require('../src/shared/utils/Utils.js').genreName
        },
        PosterUrl,
        FavoriteService,
        CollectionService: FakeCollectionService,
        MovieCardActions,
        MovieCard: { setBookmark() {}, bookmarkOf: () => ({ status: null, isFavorite: false }) },
        ProviderRatingsBackfill: class { constructor(options) { this.options = options; } start() { return this; } },
        ProgressService: class extends require('../src/shared/services/ProgressService.js').ProgressService {
            async getLocalProgress() { return progress; }
            async syncAllFromCloud() { return {}; }
        },
        ConfirmDialog: { confirm: async () => true },
        chrome: {
            storage: {
                local: browser.local,
                sync: { async get() { return { language: 'ru' }; } },
                onChanged: { addListener: listener => browser.listeners.add(listener) }
            }
        },
        firebaseManager: {
            getVisitor: async () => signIn,
            getFavoriteService: () => favoriteService,
            getMovieCacheService: () => ({
                async getFilmCards(ids) {
                    movieRequests.push([...ids]);
                    if (!server.up) throw new Error('offline');
                    return Object.fromEntries(ids.filter(id => MOVIES[id]).map(id => [id, MOVIES[id]]));
                }
            }),
            getKinopoiskService: () => ({
                async getFilmCardsByIds(ids) {
                    kinopoiskRequests.push([...ids]);
                    return ids.map(id => KINOPOISK[id]).filter(Boolean);
                }
            }),
            getRatingService: () => ({ readKeptRatings: async () => null, scoresOf: () => new Map(), async followScores() {} }),
            getSeriesEpisodeRatingService: () => ({
                async getEpisodeRatings(uid, id) { return { episodes: Object.fromEntries((episodeRatings[id] || []).map(key => [key, { r: 8 }])) }; }
            })
        }
    });
    window.Icons = new Proxy({}, { get: (_, name) => (typeof name === 'string' ? `<svg data-icon="${name}"></svg>` : undefined) });
    window.firebaseManager = globalThis.firebaseManager;
    // The module sets it on the window it was first loaded in.
    ({ i18n: window.i18n } = await import(pathToFileURL(path.join(root, 'src/shared/i18n/I18n.js')).href));

    if (!BookmarksPage) {
        ({ BookmarksPage } = await import(pathToFileURL(path.join(root, 'src/pages/bookmarks/bookmarks.js')).href));
    }
    const page = new BookmarksPage();
    shown = { page, browser };
    const started = page.init();
    if (!(signIn instanceof Promise)) await started;
    await settle();
    return {
        page, window, browser, movieRequests, kinopoiskRequests, favoriteCalls, toasts,
        $: selector => window.document.querySelector(selector),
        $$: selector => [...window.document.querySelectorAll(selector)],
        writes: () => favoriteCalls.filter(call => call[0] !== 'get'),
        reads: () => favoriteCalls.filter(call => call[0] === 'get').length
    };
}

const titles = ($$, list = '#bmList') => $$(`${list} .bm-card__title`).map(link => link.textContent);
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
        assert.equal($('#bmRandomBtn').disabled, true);
        assert.equal($('#bmRandomBtn').title, 'В «Буду смотреть» нет сериалов');
        $('#bmLibBar [data-kind="all"]').click();
        assert.equal($('#bmRandomBtn').disabled, false);
        assert.equal($('#bmRandomBtn').hasAttribute('title'), false);

        // A tab switch filters what is loaded; it asks for no films again, and a card that stays is the same one.
        const requests = movieRequests.length;
        const card = $('#bmList [data-key="card-5"]');
        $('#bmTabs [data-tab="favorite"]').click();
        assert.deepEqual(titles($$), ['Дюна', 'Довод']);
        assert.equal($('#bmList [data-key="card-5"]'), card);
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

    // A copy of this browser is drawn before the sign-in is known, with the place each title was left at;
    // a press made then is written after it.
    {
        let signIn;
        const { $, $$, window, page, favoriteCalls, writes, reads } = await openPage({
            browser: withCopies(),
            signIn: new Promise(resolve => { signIn = resolve; }),
            progress: { 2: { timestamp: 600, duration: 6000, updatedAt: 9 } }
        });
        assert.equal(titles($$).length, 5);
        assert.match($('#bmContinueList [data-key="cont-2"]').textContent, /осталось 90 мин/);
        $('#bmList [data-key="card-4"] [data-action="toggle-watching"]').click();
        await settle();
        assert.deepEqual(favoriteCalls, []);
        signIn(USER);
        window.dispatchEvent(new window.CustomEvent('authStateChanged', { detail: { user: USER } }));
        await until(() => page.bookmarks.get('4').status === 'watching', 'the press goes on after the sign-in');
        await settle();
        assert.deepEqual(writes(), [['status', '4', 'watching']]);
        assert.equal(reads(), 0, 'a copy less than an hour old needs no reading of the bookmarks');
    }

    // The copies follow a press, and the next visit asks for no film again.
    {
        const browser = openBrowser({ user: USER });
        const first = await openPage({ browser });
        assert.deepEqual(first.movieRequests.flat().sort(), ['1', '2', '3', '4', '5', '9'], 'every film of both lists, once');
        assert.deepEqual(first.kinopoiskRequests.flat().sort(), ['2', '3', '5'], 'the films without a document');
        assert.equal(first.page.movies.get('4').alternativeName, 'Inception');
        first.$('#bmList [data-key="card-4"] [data-action="toggle-watched"]').click();
        await until(() => browser.data[COPY.bookmarks].bookmarks.find(entry => entry.movieId === 4).status === 'watched', 'the copy has the change');

        const second = await openPage({ browser });
        assert.deepEqual(second.movieRequests, []);
        assert.equal(second.reads(), 0);
        assert.equal(count(second.$, 'watched'), '3');
        assert.equal(second.page.itemById.get('9').title, 'Бегущий по лезвию');
    }

    // Another tab changes a bookmark and a collection: this one follows the copies without a read…
    {
        const { $, $$, page, browser, reads } = await openPage({ browser: withCopies() });
        await FavoriteService.changeCopy('bookmarks', USER.uid, list => list.filter(entry => entry.movieId !== 4));
        await FavoriteService.changeCopy('collections', USER.uid, list => list.map(entry => ({ ...entry, name: `${entry.name}!` })));
        await until(() => count($, 'all') === '4', 'the film another tab removed leaves the list');
        assert.equal($$('#bmShelves .bm-shelf__text b')[0].textContent, 'Вселенная Дюны!');
        assert.equal(reads(), 0);

        // …but not before its own press is written: the copy does not have it.
        let written;
        server.gate = new Promise(resolve => { written = resolve; });
        $('#bmList [data-key="card-2"] [data-action="toggle-favorite"]').click();
        await browser.local.set({ [COPY.bookmarks]: { bookmarks: BOOKMARKS.slice(0, 2), timestamp: Date.now() } });
        await wait(400);
        assert.equal(page.bookmarks.get('2').isFavorite, true);
        assert.equal(count($, 'all'), '4');
        written();
        await until(() => count($, 'all') === '2', 'then it follows');
        assert.equal(page.bookmarks.get('2').isFavorite, true);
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
    // to the film's poster instead of leaving the card empty.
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

    // `?filter=collection:dune` opens the collection; a film without a bookmark is marked. One the
    // database does not know is named by Kinopoisk, one nobody knows by its number.
    {
        const { $, $$ } = await openPage({
            url: '?filter=collection:dune',
            collections: [{ ...COLLECTIONS[0], movieIds: [1, 9, 77, 78] }]
        });
        assert.equal($('#bmCollection').hidden, false);
        assert.equal($('#bmShelf').hidden, true);
        assert.equal($('#bmCollTitle').textContent, 'Вселенная Дюны');
        assert.equal(document.title, 'Вселенная Дюны — Сеанс');
        assert.deepEqual(titles($$, '#bmCollList'), ['Дюна', 'Бегущий по лезвию', 'Солярис', 'Фильм 78']);
        assert.equal($$('#bmCollList .bm-card__nobm').length, 3);
        $('[data-bm-action="close-collection"]').click();
        assert.equal($('#bmCollection').hidden, true);
        assert.equal($('#bmShelf').hidden, false);
        assert.equal(document.title, 'Закладки — Сеанс');
        assert.doesNotMatch(globalThis.window.location.search, /collection/);
    }

    // Pages of 48 with «Показать ещё».
    {
        const many = Array.from({ length: 60 }, (_, index) => ({ movieId: 100 + index, movieTitle: `Фильм ${index}`, status: 'watched', updatedAt: index }));
        const { $, $$ } = await openPage({ bookmarks: many });
        assert.equal($$('#bmList .bm-card').length, 48);
        assert.equal($('#bmMore').hidden, false);
        $('#bmMore [data-bm-action="more"]').click();
        assert.equal($$('#bmList .bm-card').length, 60);
        assert.equal($('#bmMore').hidden, true);
    }

    // A guest sees the sign-in screen and no collections, local ones and another account's copies included.
    {
        const { $, page } = await openPage({ user: null, browser: withCopies() });
        assert.equal($('#bmShelf').hidden, true);
        assert.equal($('#bmBlank').hidden, false);
        assert.ok($('#bmBlank [data-sign-in="login"]'));
        assert.deepEqual(page.collections, []);
        assert.equal(page.bookmarks.size, 0);
    }

    // Selection: a bulk status change is one write of what changes, and its toast takes it back.
    {
        const { $, $$, page, writes, toasts } = await openPage();
        $('#bmSelectBtn').click();
        assert.equal($$('#bmList [data-select-id]').length, 5);
        page.toggleSelected('4');
        page.toggleSelected('5');
        assert.equal($('#bmBulk').hidden, false);
        await page.bulkStatus('watched');
        assert.deepEqual(writes(), [['many', [4], { status: 'watched' }]]);
        assert.equal(page.bookmarks.get('4').status, 'watched');
        assert.equal(toasts.length, 1);
        assert.equal(toasts[0].args[0], 'Перенесено: 2');
        toasts[0].args[3].onAction();
        assert.deepEqual([page.bookmarks.get('4').status, page.bookmarks.get('4').updatedAt], ['plan_to_watch', 2], 'back at once, in its old place');
        await settle();
        assert.deepEqual(writes().at(-1), ['restoreMany', [[4, 'plan_to_watch']]]);

        // What leaves the tab leaves the selection.
        $('#bmTabs [data-tab="watching"]').click();
        page.selectAll();
        assert.equal(page.state.selected.size, 2);
        await page.bulkStatus('watched');
        assert.equal(page.state.selected.size, 0);
        await settle();
        assert.deepEqual(titles($$), []);

        // Not saved: the list goes back to what is stored, and the toast says so.
        $('#bmTabs [data-tab="all"]').click();
        await wait(300);
        page.toggleSelected('5');
        server.up = false;
        await quietly(() => page.bulkRemove());
        assert.equal(page.bookmarks.has('5'), false, 'gone at the press');
        assert.equal(toasts.at(-1).args[1], 'error');
        assert.equal(toasts.at(-2).gone, true);
        await until(() => page.bookmarks.has('5'), 'the film comes back');
        page.endSelection();
        assert.equal($('#bmBulk').hidden, true);
    }

    // A group goes into a collection: only the films that are not there, and «Отменить» takes out only those.
    {
        const { page, toasts } = await openPage();
        page.startSelection();
        ['1', '2', '4'].forEach(id => page.toggleSelected(id));
        await page.bulkAddToCollection('dune');
        assert.deepEqual(FakeCollectionService.calls, [['add', 'dune', 4]]);
        toasts.at(-1).args[3].onAction();
        await settle();
        assert.deepEqual(FakeCollectionService.calls.at(-1), ['remove', 'dune', 4]);
        assert.deepEqual(page.collections.find(entry => entry.id === 'dune').movieIds, [1, 2, 9]);
    }

    // The «В коллекцию» picker ticks the collections that hold the film; its button closes it again.
    {
        const { $, page } = await openPage();
        const popover = $('#bmPopover');
        const anchor = () => $('#bmList [data-bm-action="pick"][data-id="1"]');
        const row = id => popover.querySelector(`[data-bm-action="pick-toggle"][data-id="${id}"]`);
        anchor().click();
        assert.equal(isOpen(popover), true);
        assert.equal(document.activeElement, popover.querySelector('[data-popover-search]'));
        assert.equal(row('dune').getAttribute('aria-checked'), 'true');
        assert.equal(row('nolan').getAttribute('aria-checked'), 'false');
        const button = anchor();
        const nolan = row('nolan');
        nolan.click();
        await settle();
        assert.deepEqual(page.collections.find(entry => entry.id === 'nolan').movieIds, [4, 1]);
        assert.deepEqual(FakeCollectionService.calls, [['add', 'nolan', 1]]);
        assert.equal(row('nolan'), nolan, 'the row is the same, with its focus');
        assert.equal(nolan.getAttribute('aria-checked'), 'true');
        assert.equal(anchor(), button);
        assert.equal(button.getAttribute('aria-expanded'), 'true', 'the redrawn button is still the open one');

        // «Создать …»: the new collection holds the film and stands first.
        const search = popover.querySelector('[data-popover-search]');
        search.value = 'Пески';
        search.dispatchEvent(new globalThis.window.Event('input', { bubbles: true }));
        popover.querySelector('[data-bm-action="pick-create"]').click();
        await until(() => FakeCollectionService.calls.length === 3, 'the film goes into the new collection');
        assert.deepEqual(FakeCollectionService.calls.slice(1), [['create', 'Пески'], ['add', 'made', 1]]);
        assert.equal(search.value, '');
        assert.equal(popover.querySelector('.bm-pick').dataset.id, 'made');

        anchor().click();
        await settle();
        assert.equal(isOpen(popover), false);
        assert.equal(anchor().hasAttribute('aria-expanded'), false);
        assert.equal(page.popover.mode, null);
    }

    // A film goes at once when its only status is pressed again, and «Отменить» brings it back whole.
    {
        const { $, $$, page, writes, toasts } = await openPage({ url: '?filter=watchlist' });
        $('#bmList [data-action="toggle-watchlist"]').click();
        await settle();
        assert.deepEqual(titles($$), [], 'no question is asked');
        assert.equal(count($, 'all'), '4');
        assert.deepEqual(writes(), [['clear', '4', 'plan_to_watch']]);
        toasts.at(-1).args[3].onAction();
        await settle();
        assert.deepEqual(titles($$), ['Начало']);
        assert.deepEqual(writes().at(-1), ['restore', '4', 'plan_to_watch']);
        assert.equal(page.bookmarks.get('4').updatedAt, 2, 'it is the same record, in its old place');
    }

    // The heart of a film is not its status: both marks live apart, and a failed write goes back.
    {
        const { $, $$, page } = await openPage();
        const heart = () => $('#bmList [data-key="card-4"] [data-action="toggle-favorite"]');
        heart().click();
        await settle();
        assert.deepEqual([page.bookmarks.get('4').status, page.bookmarks.get('4').isFavorite], ['plan_to_watch', true]);
        assert.equal(count($, 'favorite'), '3');
        assert.equal(titles($$)[3], 'Начало', 'the card stays under the cursor');
        await wait(400);
        assert.equal(titles($$)[3], 'Начало', '…when the copy has the new time too');
        $('#bmTabs [data-tab="favorite"]').click();
        assert.equal(titles($$)[0], 'Начало', 'a list opened anew has the last change first');
        $('#bmTabs [data-tab="all"]').click();
        server.up = false;
        await quietly(async () => {
            heart().click();
            await settle();
        });
        assert.equal(page.bookmarks.get('4').isFavorite, true, 'the heart comes back when it was not saved');
        assert.equal(titles($$).length, 5);
    }

    // The server does not answer: never «пусто», and «Повторить» reads again.
    {
        const { $, $$, browser, favoriteCalls } = await quietly(() => openPage({ up: false }));
        assert.equal($('#bmShelf').hidden, true);
        assert.match($('#bmBlank').textContent, /Закладки не загрузились/);
        assert.equal(browser.data[COPY.bookmarks], undefined, 'a failed read is not kept as an empty list');
        assert.equal(favoriteCalls[0][3], true, 'the page asks to be told about a failure');
        server.up = true;
        $('#bmBlank [data-bm-action="retry"]').click();
        await settle();
        assert.equal(titles($$).length, 5);
        assert.equal(browser.data[COPY.bookmarks].bookmarks.length, 5);
    }

    // …and an older copy of this browser stays on screen.
    {
        const { $, $$ } = await quietly(() => openPage({ up: false, browser: withCopies({ timestamp: 1 }) }));
        assert.equal($('#bmShelf').hidden, false);
        assert.equal(titles($$).length, 5);
    }

    // A saved sign-in that was not restored is not a guest: a copy stays, without one there is «Повторить».
    {
        const lost = () => Promise.reject(Object.assign(new Error('The saved sign-in was not restored in time'), { code: 'unavailable' }));
        const withCopy = await quietly(() => openPage({ signIn: lost(), browser: withCopies() }));
        assert.equal(titles(withCopy.$$).length, 5);
        const { $, $$ } = await quietly(() => openPage({ signIn: lost() }));
        assert.match($('#bmBlank').textContent, /Закладки не загрузились/);
        globalThis.firebaseManager.getVisitor = async () => USER;
        $('#bmBlank [data-bm-action="retry"]').click();
        await until(() => titles($$).length === 5, '«Повторить» asks who is here again');
    }

    console.log('bookmarksPageSwitch: lists, tabs, addresses, search, continue, pages, guest, groups, picker, undo, copies, another tab, names, failures — ok');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
