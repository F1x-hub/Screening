/**
 * The list of the search page: cards from Kinopoisk's short answer that get the rest in their
 * place, a start before the sign-in is confirmed, the endless list, failures and the way back.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
global.KINOPOISK_CONFIG = {};
const KinopoiskService = require('../src/shared/services/KinopoiskService.js');
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); };

const partial = (id, more) => ({
    kinopoiskId: id, name: `Фильм ${id}`, alternativeName: '', year: 2001, posterUrl: `https://avatars.mds.yandex.net/get-kinopoisk-image/1/${id}/orig`,
    kpRating: 7, imdbRating: 0, genres: [], countries: [], description: '', isSeries: false, type: 'movie', isPartial: true, ...more
});
const whole = (id, more) => ({ ...partial(id), genres: ['драма'], countries: ['США'], description: 'О чём', isPartial: false, ...more });
const range = (from, count) => Array.from({ length: count }, (_, index) => from + index);
/** Kinopoisk's own answer, its cards first. */
const own = (docs, wholeFilms = new Promise(() => {})) => ({ docs, wholeFilms, total: docs.length, pages: 1, searchSource: 'kinopoisk-graphql' });
const page = (docs, pages = 9) => ({ docs, total: pages * 30, pages, searchSource: 'api-fallback' });

/**
 * @param {Object} [options]
 * @param {(asked: Object) => Promise<Object>} [options.answer] - the search service
 * @param {Object[]} [options.batch] - whole films by number
 * @param {Object|null} [options.visitor] - who is signed in, or a promise of it
 */
async function openSearch({ search = '?q=Кино', place, answer = () => page([]), batch = () => [], visitor = { uid: 'me' }, savedId = 'me', scores = {}, filters, kept = {}, searches = [] } = {}) {
    const { window } = new JSDOM(read('src/pages/search/search.html'), {
        url: `https://extension.test/src/pages/search/search.html${search}`, runScripts: 'outside-only', pretendToBeVisual: true
    });
    if (window.document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve));
    if (place) window.history.replaceState({ place }, '');
    Object.entries(kept).forEach(([key, value]) => window.sessionStorage.setItem(key, JSON.stringify(value)));
    if (filters) window.localStorage.setItem('movieSearchFilters', JSON.stringify({ openYears: true, ...filters }));
    window.scrollTo = () => {};
    window.console.error = window.console.warn = () => {};
    const storage = { movieSearchHistory: searches };
    window.chrome = {
        runtime: { getURL: file => `https://extension.test/${file}`, onMessage: { addListener() {} } },
        storage: {
            local: {
                get: async keys => Object.fromEntries(keys.map(key => [key, structuredClone(storage[key])])),
                set: async values => { Object.assign(storage, structuredClone(values)); }
            }
        }
    };
    let end = null;
    window.IntersectionObserver = class {
        constructor(callback) { end = isIntersecting => callback([{ isIntersecting }]); }
        observe() {}
        unobserve() {}
    };
    window.eval(read('src/shared/i18n/locales.js').replace('export const locales', 'const locales') + '\nwindow.testLocales = locales;');
    window.i18n = {
        currentLocale: 'ru', init: async () => {}, translatePage() {}, onLocaleChange() {}, formatRelativeTime: () => '',
        get: key => key.split('.').reduce((node, part) => node?.[part], window.testLocales.ru) ?? key
    };
    const asked = [];
    const batches = [];
    const service = Object.assign(Object.create(KinopoiskService.prototype), {
        isConfigured: () => true,
        async searchMovies(query, number, limit, options) {
            asked.push({ query, page: number, ...options });
            return answer(asked.at(-1), asked.length);
        },
        async getMoviesByIdsBatch(items) {
            batches.push(Array.from(items, item => item.id));
            return batch(items);
        }
    });
    window.firebaseManager = {
        savedUserId: async () => savedId,
        getVisitor: async () => visitor,
        getKinopoiskService: () => service,
        getRatingService: () => ({ followScores: async (uid, draw) => draw(new Map(Object.entries(scores))) })
    };
    let actions = null;
    window.MovieCardActions = class {
        constructor(options) { actions = options; }
        bind() {}
    };
    for (const file of ['src/shared/services/SearchHistoryService.js', 'src/shared/errors/AppError.js', 'src/shared/errors/ErrorRegistry.js', 'src/shared/errors/modules/ProviderErrorModules.js',
        'src/shared/errors/ErrorNormalizer.js', 'src/shared/errors/ErrorPresentation.js', 'src/shared/utils/Utils.js', 'src/shared/components/MovieCard.js',
        'src/shared/config/discoveryFilters.js', 'src/shared/components/FilterControls.js']) window.eval(read(file));
    window.eval(read('src/pages/search/search.js').replace(/^import .*$/m, '') + '\nwindow.SearchManager = SearchManager;');
    const manager = new window.SearchManager();
    await settle();
    const $ = id => window.document.getElementById(id);
    return {
        window, manager, asked, batches, actions, $, storage,
        cards: () => [...$('resultsGrid').querySelectorAll('.movie-card-component')],
        lines: () => [...$('resultsGrid').querySelectorAll('.mc-meta-subtitle')].map(line => line.textContent.trim()),
        count: () => ($('resultsHeader').style.display === 'none' ? null : $('resultsInfo').textContent),
        isShown: id => $(id).style.display !== 'none',
        reachEnd: async () => { end(true); await settle(); },
        scroll: async () => { window.dispatchEvent(new window.Event('scroll')); await settle(); }
    };
}

(async () => {
    // Cards come from the short answer; the whole films complete them in their place.
    {
        const films = Promise.withResolvers();
        const search = await openSearch({ answer: () => own(range(1, 25).map(id => partial(id)), films.promise), scores: { 2: 9 } });
        assert.equal(search.asked[0].cardsFirst, true);
        assert.equal(search.cards().length, 12);
        assert.equal(search.lines()[0], '2001');
        assert.match(search.count(), /25/);
        assert.equal(search.cards()[1].dataset.userRating, '9');

        // A bookmark pressed now is written with the whole film.
        const bookmarked = search.actions.wholeMovie('1');
        const [first] = search.cards();
        films.resolve(range(1, 25).filter(id => id !== 20).map(id => whole(id, { name: `Другое имя ${id}` })));
        await settle();
        assert.equal(search.cards()[0], first, 'a card is completed, not drawn again');
        assert.equal(search.lines()[0], '2001 · драма');
        assert.equal(first.querySelector('.mc-title-link').textContent.trim(), 'Фильм 1', 'what is shown already stays');
        assert.deepEqual((await bookmarked).countries, ['США']);

        // The rest of the list is whole, without the film the API has no page for.
        await search.reachEnd();
        assert.equal(search.cards().length, 24);
        assert.equal(search.lines().at(-1), '2001 · драма');
        assert.equal(search.cards().some(card => card.dataset.movieId === '20'), false);
        assert.match(search.count(), /24/);
        search.window.close();
    }

    // Whole films that never came leave the cards as they are.
    {
        const search = await openSearch({ answer: () => own([partial(1), partial(2)], Promise.resolve([])) });
        assert.deepEqual(search.lines(), ['2001', '2001']);
        assert.ok(search.isShown('searchEndOfResults'), 'a short list of Kinopoisk is the whole of it');
        assert.equal((await search.actions.wholeMovie('1')).name, 'Фильм 1');
        search.window.close();
    }

    // The search begins on the sign-in this browser keeps, before it is confirmed.
    {
        const visitor = Promise.withResolvers();
        const search = await openSearch({ visitor: visitor.promise, answer: () => own([partial(1)]), scores: { 1: 8 } });
        assert.equal(search.cards().length, 1);
        assert.equal(search.cards()[0].dataset.userRating, '8', 'the own score comes with the card');
        visitor.resolve({ uid: 'me' });
        await settle();
        assert.equal(search.asked.length, 1);
        search.window.close();

        // It turned out to be over: a guest is asked to sign in and nothing goes on behind the card.
        const signedOut = Promise.withResolvers();
        const guest = await openSearch({ visitor: signedOut.promise, answer: () => new Promise(() => {}) });
        signedOut.resolve(null);
        await settle();
        assert.equal(guest.window.document.querySelector('.guest h2').textContent, guest.window.i18n.get('search.guest_query.title'));
        assert.equal(guest.isShown('resultsGrid'), false);
        assert.equal(guest.asked[0].signal.aborted, true);
        guest.window.close();

        // Without an answer about the sign-in the found films stay.
        const late = await openSearch({ visitor: Promise.reject(Object.assign(new Error('late'), { code: 'unavailable' })), answer: () => own([partial(1)]) });
        assert.equal(late.cards().length, 1);
        late.window.close();
    }

    // Nobody is signed in here: no search before the sign-in card.
    {
        const guest = await openSearch({ visitor: null, savedId: null });
        assert.equal(guest.asked.length, 0);
        assert.ok(guest.window.document.querySelector('.guest h2'));
        guest.window.close();
    }

    // Genres and countries come with the whole films alone, so a filter by them waits for those.
    {
        const search = await openSearch({
            filters: { genres: [{ id: 'genre-drama', state: 'exclude' }] },
            answer: () => ({ ...own([whole(1), whole(2, { genres: ['комедия'] })]), wholeFilms: undefined })
        });
        assert.equal(search.asked[0].cardsFirst, false);
        assert.deepEqual(search.cards().map(card => card.dataset.movieId), ['2']);
        search.window.close();

        const hidden = await openSearch({ filters: { yearFrom: '', yearTo: '1990' }, answer: () => own([partial(1), partial(2)]) });
        assert.equal(hidden.cards().length, 0);
        assert.equal(hidden.$('resultsGrid').querySelector('h3').textContent, hidden.window.i18n.get('search.hidden_by_filters_title'));
        assert.match(hidden.count(), /0/);
        hidden.window.close();
    }

    // The endless list goes on with the pages of the API: repeats are passed over, two reads between two scrolls.
    {
        const films = range(1, 30).map(id => partial(id));
        const search = await openSearch({
            answer: ({ page: number }, count) => (count === 1 ? own(films, Promise.resolve([]))
                : page(number <= 2 ? films : range(number * 100, 12).map(id => whole(id))))
        });
        await search.reachEnd();
        await search.reachEnd();
        assert.equal(search.cards().length, 30);
        assert.equal(search.asked.length, 1);
        await search.reachEnd();
        assert.deepEqual(search.asked.slice(1).map(({ page: number, skipScraper }) => [number, skipScraper]), [[1, true], [2, true], [3, true]]);
        assert.equal(search.cards().length, 42);
        await search.reachEnd();
        assert.equal(search.cards().length, 54);
        await search.reachEnd();
        assert.equal(search.cards().length, 54, 'without a scroll the list stops asking');
        await search.scroll();
        assert.equal(search.cards().length, 66);
        assert.ok(search.isShown('infiniteScrollTrigger'));
        search.window.close();
    }

    // Three pages in a row without a new film end the list.
    {
        const films = range(1, 30).map(id => whole(id));
        const search = await openSearch({ answer: () => page(films) });
        await search.reachEnd();
        await search.reachEnd();
        await search.reachEnd();
        assert.deepEqual(search.asked.map(({ page: number }) => number), [1, 2, 3, 4]);
        assert.equal(search.cards().length, 30);
        assert.ok(search.isShown('searchEndOfResults') && !search.isShown('infiniteScrollTrigger'));
        search.window.close();
    }

    // A page that did not come is asked for again by its own button.
    {
        const films = range(1, 12).map(id => whole(id));
        const search = await openSearch({
            answer: (request, count) => {
                if (count === 1) return page(films);
                if (count === 2) throw new Error('offline');
                return page([whole(50)], 2);
            }
        });
        await search.reachEnd();
        const banner = () => search.window.document.querySelector('[data-retry]');
        assert.ok(banner());
        assert.equal(search.cards().length, 12, 'what is found stays');
        banner().click();
        assert.equal(banner(), null);
        await search.reachEnd();
        assert.deepEqual(search.asked.map(({ page: number }) => number), [1, 2, 2]);
        assert.equal(search.cards().length, 13);
        assert.ok(search.isShown('searchEndOfResults'));
        search.window.close();
    }

    // Nothing found and nobody answering are different screens.
    {
        const nothing = await openSearch({ answer: () => page([], 0) });
        assert.equal(nothing.$('resultsGrid').querySelector('h3').textContent, nothing.window.i18n.get('search.no_results_title'));
        assert.equal(nothing.count(), null);
        nothing.window.close();

        const failed = await openSearch({ answer: (request, count) => { if (count === 1) throw new Error('offline'); return own([partial(1)]); } });
        assert.equal(failed.window.document.querySelectorAll('.error-state').length, 1);
        failed.window.document.querySelector('.error-state [data-retry]').click();
        await settle();
        assert.equal(failed.window.document.querySelectorAll('.error-state').length, 0);
        assert.equal(failed.cards().length, 1);
        failed.window.close();
    }

    // Another search ends the one before it; its late answer changes nothing.
    {
        const old = Promise.withResolvers();
        const search = await openSearch({ answer: ({ query }) => (query === 'Кино' ? old.promise : own([partial(7)])) });
        search.$('searchInput').value = 'Другое';
        search.$('searchBtn').click();
        await settle();
        assert.equal(search.asked[0].signal.aborted, true);
        old.resolve(own([partial(1)]));
        await settle();
        assert.deepEqual(search.cards().map(card => card.dataset.movieId), ['7']);
        assert.equal(new URLSearchParams(search.window.location.search).get('q'), 'Другое');
        search.window.close();
    }

    // «Back» from a film: the list as it was, without a search; films left half-drawn are completed.
    {
        const shown = [whole(1), partial(2)];
        const list = { shown, pool: [partial(3)], filters: {}, resultsFiltered: false, total: 0, apiPage: 0, isListOver: true };
        const search = await openSearch({
            place: { found: 'search_found_1' }, kept: { search_found_1: list },
            batch: items => items.map(item => whole(item.id))
        });
        assert.equal(search.asked.length, 0);
        assert.deepEqual(search.batches, [[2, 3]]);
        assert.deepEqual(search.lines(), ['2001 · драма', '2001 · драма']);
        await search.reachEnd();
        assert.equal(search.cards().length, 3);
        assert.ok(search.isShown('searchEndOfResults'));
        search.window.close();
    }

    // The searches made before: the last ones in the invitation, all of them in the pressed field, the fitting
    // ones while typing, and a way back for the removed.
    {
        const search = await openSearch({
            search: '',
            searches: ['Матрица', 'Дюна', 'Довод'].map((query, index) => ({ id: `h${index}`, query, timestamp: 1000 - index }))
        });
        const { $, window, storage } = search;
        const input = $('searchInput');
        const list = $('searchHistoryList');
        const rows = () => [...list.querySelectorAll('b')].map(row => row.textContent);
        const chips = () => [...$('searchEarlier').children].map(chip => chip.textContent);
        const type = async value => { input.value = value; input.dispatchEvent(new window.Event('input')); await settle(); };
        const press = async node => { node.focus(); node.click(); await settle(); };
        const undo = () => window.document.querySelector('.utils-toast:not(.is-leaving) .utils-toast__action');

        assert.equal(window.document.activeElement, input, 'the page opens ready to type');
        assert.ok($('searchHistoryDropdown').hidden, 'and nothing lies over it');
        assert.deepEqual(chips(), ['Матрица', 'Дюна', 'Довод']);
        await press(input);
        assert.equal($('searchHistoryDropdown').hidden, false);
        assert.deepEqual(rows(), ['Матрица', 'Дюна', 'Довод']);
        await type('ДО');
        assert.deepEqual(rows(), ['Довод']);
        await type('Аватар');
        assert.ok($('searchHistoryDropdown').hidden, 'nothing fits: the list is out of the way');
        await type('');

        await press(list.querySelector('.search-history__remove'));
        assert.deepEqual(rows(), ['Дюна', 'Довод']);
        assert.equal(window.document.activeElement, list.querySelector('.search-history__remove'), 'the next row takes the focus');
        assert.deepEqual(chips(), ['Дюна', 'Довод']);
        await press(undo());
        assert.deepEqual(rows(), ['Матрица', 'Дюна', 'Довод']);
        assert.deepEqual(chips(), rows());

        await press($('clearHistoryBtn'));
        assert.deepEqual(storage.movieSearchHistory, []);
        assert.ok($('searchHistoryDropdown').hidden && $('searchEarlier').hidden, 'nothing to choose from');
        assert.equal(window.document.activeElement, input);
        // «Дюна» was searched for again before «Отменить».
        await search.manager.searchHistoryService.addToHistory('дюна');
        await press(undo());
        assert.deepEqual(rows(), ['дюна', 'Матрица', 'Довод']);
        assert.ok(!$('searchHistoryDropdown').hidden && window.document.activeElement === input);

        // A list that was read after the focus left does not open.
        input.blur();
        search.manager.hideSearchHistory();
        input.focus();
        input.blur();
        await settle();
        assert.ok($('searchHistoryDropdown').hidden);

        await press($('searchEarlier').firstElementChild);
        assert.equal(input.value, 'дюна');
        assert.equal(search.asked.length, 1, 'a chip searches at once');
        window.close();
    }

    assert.doesNotMatch(read('src/pages/search/search.html'), /id="pagination"/);
    console.log('Search list: short answers completed in place, early start, filters, endless list, failures and the way back pass.');
})().catch(error => { console.error(error); process.exit(1); });
