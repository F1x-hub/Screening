import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

console.log('🧪 Running Ex-FS search markup and paging tests...');

const read = name => fs.readFileSync(
    new URL(`../src/shared/services/parsers/${name}.js`, import.meta.url),
    'utf8'
);

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'chrome-extension://extension-id/src/pages/movie-details/movie-details.html'
});
const contextConsole = { ...console, warn: () => {} };
const context = vm.createContext({
    console: contextConsole,
    window: {},
    fetch: null,
    URL,
    URLSearchParams,
    AbortController,
    FormData,
    setTimeout,
    clearTimeout,
    DOMParser: dom.window.DOMParser,
    chrome: { storage: { local: { get: (_keys, callback) => callback?.({}), set: (_items, callback) => callback?.() } } }
});
for (const name of ['BaseParserService', 'ExFsParser']) {
    vm.runInContext(read(name), context);
}
const { ExFsParser } = context.window;

// The search page as Ex-FS serves it since late 2026: `.srx-item` cards.
const card = ({ url, title, year, orig = '' }) => `
<div class="srx-item">
 <a href="${url}"><span class="srx-poster"><img src="/thumbs.php" alt=""><span class="CardYear">${year}</span></span></a>
 <div class="srx-body">
  <div class="srx-title"><a href="${url}">${title}</a></div>
  <div class="srx-orig">${orig}</div>
  <div class="srx-meta"><a href="/year/${year}/" title="${year}">${year}</a><span class="srx-dot"></span><a href="/country/x/">США</a></div>
  <div class="srx-desc">Описание 2031 года</div>
  <a href="${url}"><span class="srx-btn">Смотреть</span></a>
 </div>
</div>`;
const page = ({ total, from, to, cards, next }) => `<!doctype html><html><body>
<div id="dle-content"><form name="fullsearch" id="fullsearch">
<div class="srx-top"><div class="searchmsg srx-count">По Вашему запросу найдено ${total} ответов (Результаты запроса ${from} - ${to}) :</div></div>
</form>
${cards.map(card).join('\n')}
<div class="navigation"><span class="nav-next">${next ? '<a name="nextlink" id="nextlink" href="#">Вперед</a>' : '<span>Вперед</span>'}</span></div>
</div></body></html>`;

const pages = {
    1: page({
        total: 95, from: 1, to: 30, next: true, cards: [
            { url: 'https://ex-fs.net/serials/127298-lyubov-nachalo-i-konec.html', title: 'Любовь - начало и конец', year: 2026 },
            { url: 'https://ex-fs.net/serials/120038-nachalo.html', title: 'Начало', year: 2022 },
            { url: 'https://ex-fs.net/film/124643-leprekon-nachalo.html', title: 'Лепрекон: Начало', year: 2025 }
        ]
    }),
    2: page({ total: 95, from: 31, to: 60, next: true, cards: [{ url: 'https://ex-fs.net/film/90000-nachalo-legendy.html', title: 'Начало легенды', year: 2018 }] }),
    3: page({ total: 95, from: 61, to: 90, next: true, cards: [{ url: 'https://ex-fs.net/film/50000-kings.html', title: 'King\'s Man: Начало', year: 2021 }] }),
    4: page({
        total: 95, from: 91, to: 95, next: false, cards: [
            { url: 'https://ex-fs.net/film/3056-nachalo-2010.html', title: 'Начало', year: 2010, orig: 'Inception' }
        ]
    })
};

const makeParser = (responder) => {
    const parser = new ExFsParser();
    parser.requests = [];
    parser.fetchWithTimeout = async (url, options = {}) => {
        const body = options.body;
        const searchStart = Number(body?.get?.('search_start') || 1);
        parser.requests.push({ url, page: searchStart, story: body?.get?.('story'), resultFrom: body?.get?.('result_from') });
        return responder(searchStart);
    };
    return parser;
};
const okHtml = html => ({ ok: true, status: 200, text: async () => html });

(async () => {
    const parser = new ExFsParser();

    // ─── New `.srx-item` markup ────────────────────────────────────────
    const page1 = parser.parseSearchPage(pages[1], 'Начало');
    assert.deepEqual(
        Array.from(page1.matches, match => [match.url, match.year]),
        [['https://ex-fs.net/serials/127298-lyubov-nachalo-i-konec.html', '2026'],
            ['https://ex-fs.net/serials/120038-nachalo.html', '2022'],
            ['https://ex-fs.net/film/124643-leprekon-nachalo.html', '2025']],
        'cards are read once each (title link, not poster or button), with the year from .srx-meta, not from the description'
    );
    assert.equal(page1.hasNextPage, true, 'the «Вперед» link announces another page');
    assert.equal(parser.parseSearchPage(pages[4], 'Начало').hasNextPage, false, 'the last page has no next one');
    const countOnly = pages[2].replace(/<div class="navigation">.*?<\/div>/s, '');
    assert.equal(parser.parseSearchPage(countOnly, 'Начало').hasNextPage, true, 'the result count alone also tells of a next page');

    assert.equal(parser.parseSearchResults(pages[1], 'Начало', '2010', 'movie'), null,
        'a 2022 series of the same name is not the 2010 film');
    assert.equal(parser.parseSearchResults(pages[1], 'Начало', '2022', 'movie'), null,
        'a /serials/ page is never offered for a film');
    assert.equal(parser.parseSearchResults(pages[1], 'Начало', '2022', 'tv-series')?.url,
        'https://ex-fs.net/serials/120038-nachalo.html', 'the series is found when a series is asked');
    assert.equal(parser.parseSearchResults(pages[4], 'Начало', '2010', 'tv-series'), null,
        'a /film/ page is never offered for a series');

    // ─── Paging until a strong match («Начало», 2010, page 4 of 4) ──────
    const paged = makeParser(pageNumber => okHtml(pages[pageNumber]));
    const found = await paged.search('Начало', 2010, { mediaType: 'movie' });
    assert.equal(found?.url, 'https://ex-fs.net/film/3056-nachalo-2010.html', 'the film on page 4 is found');
    assert.equal(found.year, '2010');
    assert.equal(found.parserId, 'exfs');
    assert.deepEqual(Array.from(paged.requests, request => request.page), [1, 2, 3, 4], 'pages are read in order and no further');
    assert.equal(paged.requests[0].resultFrom, null, 'the first request keeps the plain search form');
    assert.equal(paged.requests[3].resultFrom, '91', 'later pages carry DLE paging fields');
    assert.ok(paged.requests.every(request => request.story === 'Начало'));

    // A strong match on page 1 stops at once.
    const early = makeParser(pageNumber => okHtml(pageNumber === 1
        ? page({ total: 95, from: 1, to: 30, next: true, cards: [{ url: 'https://ex-fs.net/film/3056-nachalo-2010.html', title: 'Начало', year: 2010 }] })
        : pages[pageNumber]));
    assert.equal((await early.search('Начало', 2010, { mediaType: 'movie' }))?.url, 'https://ex-fs.net/film/3056-nachalo-2010.html');
    assert.deepEqual(Array.from(early.requests, request => request.page), [1], 'a strong first-page match reads no further pages');

    // The page count is bounded even when the site keeps offering pages.
    const endless = makeParser(() => okHtml(pages[2]));
    assert.equal(await endless.search('Начало', 2010, { mediaType: 'movie' }), null);
    assert.equal(endless.requests.length, ExFsParser.MAX_SEARCH_PAGES, 'paging stops at MAX_SEARCH_PAGES');

    // A weak match is kept while later pages are read, and a later page error keeps it.
    const weakThenError = makeParser(pageNumber => pageNumber === 1
        ? okHtml(page({ total: 95, from: 1, to: 30, next: true, cards: [{ url: 'https://ex-fs.net/film/7-nachalo.html', title: 'Начало', year: 2012 }] }))
        : { ok: false, status: 503, text: async () => '' });
    assert.equal((await weakThenError.search('Начало', 2010, { mediaType: 'movie' }))?.url, 'https://ex-fs.net/film/7-nachalo.html',
        'a failed later page keeps the earlier (±2 year) match');
    assert.deepEqual(Array.from(weakThenError.requests, request => request.page), [1, 2]);

    // A first-page failure still throws, so retry rules see a failed search.
    const firstFails = makeParser(() => ({ ok: false, status: 503, text: async () => '' }));
    const quietError = contextConsole.error;
    contextConsole.error = () => {};
    await assert.rejects(() => firstFails.search('Начало', 2010, { mediaType: 'movie' }), /Search failed: 503/);
    contextConsole.error = quietError;

    // ─── The legacy layout still parses ─────────────────────────────────
    const legacy = `<div id="dle-content">
        <div class="SeaRchresultPost"><div class="SeaRchresultPostTitle"><a href="/film/4-dom.html">Дом</a></div><div class="SeaRchresultPostInfo">2016</div></div>
    </div>`;
    assert.equal(parser.parseSearchResults(legacy, 'Дом', '2016')?.url, 'https://ex-fs.net/film/4-dom.html');

    console.log('✅ Ex-FS search markup and paging tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
