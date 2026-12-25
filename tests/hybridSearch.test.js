/**
 * The title search: Kinopoisk's suggestions first, its hidden search page and the API when they
 * have nothing, and what a caller gets: short answers, whole films, an honest failure.
 */
import assert from 'node:assert/strict';
import KINOPOISK_CONFIG from '../src/shared/config/kinopoisk.config.js';
globalThis.KINOPOISK_CONFIG = KINOPOISK_CONFIG;
import KinopoiskService from '../src/shared/services/KinopoiskService.js';

// Short waits: the silent cases do not hold the test up.
KinopoiskService.SUGGEST_HEAD_START_MS = 40;
KinopoiskService.PAGE_HEAD_START_MS = 40;
KinopoiskService.API_WAIT_MS = 150;
console.error = console.warn = () => {};

const silent = () => new Promise(() => {});
const after = (ms, value) => new Promise(resolve => setTimeout(resolve, ms, value));
const fail = message => () => { throw new Error(message); };

const SUGGESTED = [
    { type: 'film', id: 6530127, title: 'Вот это драма!', originalTitle: '', year: 2026, posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/1/a/orig', kpRating: 7.1 },
    { type: 'series', id: 843937, title: 'Драматическое убийство', originalTitle: 'Dramatical Murder', year: 2014, posterUrl: '', kpRating: 0 },
    { type: 'film', id: 549301, title: 'Драма', originalTitle: '', year: 2010, posterUrl: '', kpRating: 6 }
];
const FILMS = [
    { id: 549301, name: 'Драма', year: 2010, genres: [{ name: 'драма' }] },
    { id: 6530127, name: null, year: 2026, genres: [{ name: 'комедия' }] },
    { id: 843937, name: 'Драматическое убийство', year: 2014, genres: [{ name: 'аниме' }] }
];

/** A service whose sources answer as told; `asked` lists them in the order they were asked. */
function serviceWith({ suggest = () => SUGGESTED, page = () => null, batch = () => FILMS, api = () => [{ id: 326, name: 'Побег из Шоушенка', year: 1994 }] }) {
    const service = new KinopoiskService();
    const asked = [];
    const requests = [];
    service.graphqlService = { searchMovies: async () => { asked.push('suggest'); return suggest(); } };
    service.scrapeSearchResultsOffscreen = async () => { asked.push('page'); return page(); };
    service._fetchWithRotation = async (address, init) => {
        const url = new URL(address);
        const isSearch = url.pathname.endsWith('/movie/search');
        asked.push(isSearch ? 'api' : 'batch');
        requests.push({ url, init });
        const stopped = new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
        stopped.catch(() => {});
        const docs = await Promise.race([isSearch ? api() : batch(), stopped]);
        return { ok: true, status: 200, json: async () => ({ docs, total: docs.length, page: 1, pages: 4 }) };
    };
    return { service, asked, requests };
}
const names = answer => answer.docs.map(movie => movie.name);

// Whole films: in the order of the search, under the title it has shown, without those the API does not know.
{
    const { service, requests } = serviceWith({});
    const films = await service.getMoviesByIdsBatch([...SUGGESTED, { type: 'film', id: 5 }]);
    assert.deepEqual(films.map(movie => movie.name), ['Вот это драма!', 'Драматическое убийство', 'Драма']);
    assert.equal(films[1].isSeries, true);
    assert.deepEqual(films[0].genres, ['комедия']);
    const { searchParams } = requests[0].url;
    assert.deepEqual(searchParams.getAll('id'), ['6530127', '843937', '549301', '5']);
    // Without the list of fields the API sends persons and facts of thirty films.
    assert.ok(searchParams.getAll('selectFields').includes('poster') && !searchParams.getAll('selectFields').includes('persons'));
    assert.ok(requests[0].init.signal instanceof AbortSignal, 'the request has a time limit');

    const broken = serviceWith({ batch: fail('offline') });
    assert.deepEqual(await broken.service.getMoviesByIdsBatch(SUGGESTED), []);
}

// Kinopoisk's own answer wins, and nobody else is asked but for the films.
{
    const { service, asked } = serviceWith({});
    const answer = await service.searchMovies('драма');
    assert.equal(answer.searchSource, 'kinopoisk-graphql');
    assert.deepEqual(names(answer), ['Вот это драма!', 'Драматическое убийство', 'Драма']);
    assert.deepEqual(asked, ['suggest', 'batch']);
}

// `cardsOnly`: a title, year, poster and score cost no request of the API's daily quota.
{
    const { service, asked } = serviceWith({});
    const { docs } = await service.searchMovies('драма', 1, 5, { cardsOnly: true });
    assert.deepEqual(asked, ['suggest']);
    const { kinopoiskId, name, year, posterUrl, kpRating, isSeries, isPartial } = docs[0];
    assert.deepEqual({ kinopoiskId, name, year, posterUrl, kpRating, isSeries, isPartial }, {
        kinopoiskId: 6530127, name: 'Вот это драма!', year: 2026, posterUrl: SUGGESTED[0].posterUrl, kpRating: 7.1, isSeries: false, isPartial: true
    });
    assert.equal(docs[1].isSeries, true);
}

// `cardsFirst`: the short answer does not wait for the whole films, which follow in `wholeFilms`.
{
    const films = Promise.withResolvers();
    const { service } = serviceWith({ batch: () => films.promise });
    const answer = await service.searchMovies('драма', 1, 30, { cardsFirst: true });
    assert.equal(answer.docs[0].isPartial, true);
    films.resolve(FILMS);
    assert.deepEqual((await answer.wholeFilms).map(movie => movie.genres[0]), ['комедия', 'аниме', 'драма']);

    const broken = serviceWith({ batch: fail('offline') });
    assert.deepEqual(await (await broken.service.searchMovies('драма', 1, 30, { cardsFirst: true })).wholeFilms, []);
}

// Whole films that did not come leave the search to the API.
{
    const { service, asked } = serviceWith({ batch: () => [] });
    assert.equal((await service.searchMovies('драма')).searchSource, 'api-fallback');
    assert.deepEqual(asked, ['suggest', 'batch', 'api']);
}

// Words Kinopoisk does not know: the page and the API are asked together, the API's word is enough.
{
    const { service, asked } = serviceWith({ suggest: () => [], page: silent, api: () => [] });
    const answer = await service.searchMovies('фыва');
    assert.deepEqual(answer.docs, []);
    assert.equal(answer.searchSource, 'api-fallback');
    assert.deepEqual(asked, ['suggest', 'page', 'api']);
}

// Suggestions that failed at once: the page is asked alone for a moment and spares the quota.
{
    const { service, asked } = serviceWith({ suggest: fail('the query is not allowed'), page: () => after(10, SUGGESTED) });
    assert.equal((await service.searchMovies('драма')).searchSource, 'kinopoisk-offscreen-scrape');
    assert.deepEqual(asked, ['suggest', 'page', 'batch']);

    const slow = serviceWith({ suggest: fail('the query is not allowed'), page: silent });
    assert.equal((await slow.service.searchMovies('драма')).searchSource, 'api-fallback');
    assert.deepEqual(slow.asked, ['suggest', 'page', 'api']);

    const { service: popup, asked: askedByPopup } = serviceWith({ suggest: fail('the query is not allowed') });
    await popup.searchMovies('драма', 1, 5, { cardsOnly: true, skipOffscreen: true });
    assert.deepEqual(askedByPopup, ['suggest', 'api']);
}

// Silent suggestions: whoever finds something first, they themselves among them.
{
    const { service } = serviceWith({ suggest: silent, page: silent });
    assert.equal((await service.searchMovies('драма')).searchSource, 'api-fallback');

    const late = serviceWith({ suggest: () => after(70, SUGGESTED), page: silent, api: silent });
    const answer = await late.service.searchMovies('драма', 1, 30, { cardsOnly: true });
    assert.equal(answer.searchSource, 'kinopoisk-graphql');
    assert.equal(answer.docs.length, 3);
}

// A failed API waits for the page; nobody answering is a failure, not an empty list.
{
    const { service } = serviceWith({ suggest: () => [], page: () => after(30, SUGGESTED), api: fail('HTTP 500') });
    assert.equal((await service.searchMovies('драма')).searchSource, 'kinopoisk-offscreen-scrape');

    const { service: broken } = serviceWith({ suggest: fail('offline'), api: fail('offline') });
    await assert.rejects(broken.searchMovies('драма'), /offline/);

    // An API that never answers does not keep the page loading for ever.
    const { service: mute } = serviceWith({ suggest: () => after(90, null), api: silent });
    await assert.rejects(Promise.race([mute.searchMovies('драма', 1, 5, { skipOffscreen: true }), after(600)]), /timeout/);
}

// Without a network the hidden page is not opened: only its silence would be waited for.
{
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const { service, asked } = serviceWith({ suggest: fail('offline'), page: silent, api: fail('offline') });
    await assert.rejects(service.searchMovies('драма'), /offline/);
    assert.deepEqual(asked, ['suggest', 'api']);
    delete navigator.onLine;
}

// Filters by year and genre, and later pages, are the API's alone.
{
    const { service, asked, requests } = serviceWith({});
    await service.searchMovies('драма', 1, 30, { yearFrom: 1990, yearTo: 1999 });
    await service.searchMovies('драма', 1, 30, { genresInclude: ['драма'] });
    await service.searchMovies('драма', 2, 30, { skipScraper: true });
    assert.deepEqual(asked, ['api', 'api', 'api']);
    assert.equal(requests[0].url.searchParams.get('year'), '1990-1999');
    assert.equal(requests[2].url.searchParams.get('page'), '2');
}

// A search that is not needed any more asks nobody else.
{
    const controller = new AbortController();
    const { service, asked } = serviceWith({ suggest: () => { controller.abort(); return []; } });
    await assert.rejects(service.searchMovies('драма', 1, 30, { signal: controller.signal }), { name: 'AbortError' });
    assert.deepEqual(asked, ['suggest']);
}

console.log('Title search: order of the sources, short answers, whole films, silence, failures and filters pass.');
