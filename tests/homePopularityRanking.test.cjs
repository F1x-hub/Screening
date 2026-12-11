/**
 * Home ranking by real popularity: the pure ranker, the audience charts
 * (an online cinema's views, anime list members) and the way HomeCacheService
 * merges them with TMDB's lists - including what is left when a chart is down.
 */
const assert = require('node:assert/strict');

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = days => new Date(Date.now() - days * DAY_MS).toISOString().split('T')[0];

function createStorage(initial = {}) {
    const store = { ...initial };
    return {
        store,
        get(keys, callback) {
            const result = {};
            for (const key of Array.isArray(keys) ? keys : [keys]) {
                if (store[key] !== undefined) result[key] = store[key];
            }
            callback?.(result);
            return Promise.resolve(result);
        },
        set(values, callback) {
            Object.assign(store, values);
            callback?.();
            return Promise.resolve();
        },
        remove(keys, callback) {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete store[key];
            callback?.();
            return Promise.resolve();
        }
    };
}

// ---------------------------------------------------------------------------
// HomePopularityRanker
// ---------------------------------------------------------------------------
function testRanker() {
    const ranker = require('../src/shared/utils/HomePopularityRanker.js');

    assert.equal(ranker.normalizeTitle('Ёлки: «Новые» &amp; Co.'), 'елки новые co', 'accents, punctuation and entities do not matter');
    assert.equal(ranker.normalizeTitle('Amélie&#33;'), 'amelie');
    assert.deepEqual(ranker.titleVariants('Одиссея / The Odyssey'), ['одиссея', 'the odyssey'], '«A / B» is two titles');
    assert.deepEqual(ranker.titleVariants(['Флорист', 'флорист!', '']), ['флорист']);

    // Chart row -> a card that is already loaded.
    const row = { titles: ['Флорист'], originals: ['The Florist'], year: 2026 };
    const sameYear = { tmdbId: 1, name: 'Флорист', alternativeName: 'The Florist', year: 2026, voteCount: 40 };
    const remake = { tmdbId: 2, name: 'Флорист', alternativeName: 'Florist', year: 1999, voteCount: 9000 };
    assert.equal(ranker.matchChartRow(row, [remake, sameYear]), sameYear, 'the year decides between namesakes');
    assert.equal(ranker.matchChartRow(row, [remake]), null, 'a namesake of another year is not the title');
    assert.equal(ranker.matchChartRow(row, [{ ...sameYear, year: 0, releaseDate: '' }]), null, 'a name without a year never matches');
    assert.equal(ranker.matchChartRow({ ...row, year: 0 }, [sameYear]), null, 'a row without a year never matches');
    assert.equal(ranker.matchChartRow(row, [{ ...sameYear, year: 2027 }]).tmdbId, 1, 'release years differ by one between sites');
    assert.equal(ranker.matchChartRow(row, [{ ...sameYear, year: 2028 }]), null);
    const localizedOnly = { tmdbId: 3, name: 'Флорист', alternativeName: 'Kwiaciarz', year: 2026, voteCount: 9000 };
    assert.equal(ranker.matchChartRow(row, [localizedOnly, sameYear]), sameYear, 'both titles agreeing beats one title with more votes');
    assert.equal(ranker.matchChartRow(row, [{ tmdbId: 4, name: 'Флористы', year: 2026 }]), null, 'no partial title matches');

    // Chart row -> a TMDB search result.
    const raw = (id, extra = {}) => ({ id, title: 'Флорист', original_title: 'The Florist', release_date: '2026-03-01', poster_path: '/p.jpg', vote_count: 10, ...extra });
    assert.equal(ranker.pickSearchResult(row, [raw(10, { poster_path: null }), raw(11, { adult: true }), raw(12)]).id, 12, 'a result needs a poster and must not be adult');
    assert.equal(ranker.pickSearchResult(row, [raw(13, { title: 'Флорист 2', original_title: 'The Florist 2' })]), null);
    assert.equal(ranker.pickSearchResult(row, [raw(14, { release_date: '2019-03-01' })]), null);
    assert.equal(ranker.pickSearchResult(row, [raw(15, { release_date: '2027-01-01', vote_count: 900 }), raw(16)]).id, 16, 'the exact year wins over a neighbouring one');
    assert.equal(ranker.pickSearchResult({ titles: ['Укрытие'], originals: ['Silo'], year: 2023 }, [
        { id: 20, name: 'Укрытие', original_name: 'Silo', first_air_date: '2023-05-04', poster_path: '/s.jpg', vote_count: 3000 }
    ]).id, 20, 'series are read by name and first air date');

    // Freshness.
    const now = Date.UTC(2026, 11, 11);
    const film = days => ({ mediaType: 'movie', releaseDate: new Date(now - days * DAY_MS).toISOString().split('T')[0] });
    const show = (days, extra = {}) => ({ mediaType: 'tv', releaseDate: new Date(now - days * DAY_MS).toISOString().split('T')[0], ...extra });
    assert.equal(ranker.freshness(film(30), { now }), 1);
    assert.equal(ranker.freshness(film(200), { now }), 0.85);
    assert.equal(ranker.freshness(film(500), { now }), 0.6);
    assert.equal(ranker.freshness(film(2000), { now }), 0.4);
    assert.equal(ranker.freshness({ mediaType: 'movie', year: 2010 }, { now }), 0.4, 'the year stands in for a missing date');
    assert.equal(ranker.freshness({ mediaType: 'movie' }, { now }), 0.7, 'an unknown age is neither fresh nor old');
    assert.equal(ranker.freshness(show(200), { now }), 1);
    assert.equal(ranker.freshness(show(700), { now }), 0.85);
    assert.equal(ranker.freshness(show(3000), { now }), 0.7);
    assert.equal(ranker.freshness(show(3000), { now, viewed: true }), 1, 'a series people watch now is not old');
    assert.equal(ranker.freshness(show(3000, { airingStatus: 'airing' }), { now }), 1);
    assert.equal(ranker.freshness(film(2000), { now, viewed: true }), 0.4, 'an old film stays old even in a views chart');

    // Fusion.
    const fresh = id => ({ tmdbId: id, mediaType: 'movie', releaseDate: new Date(now - 10 * DAY_MS).toISOString().split('T')[0], voteCount: 100 });
    const candidates = new Map([1, 2, 3, 4, 5].map(id => [`movie:${id}`, fresh(id)]));
    const order = input => ranker.rank({ candidates, now, ...input }).map(entry => entry.key);

    assert.deepEqual(order({
        signals: [
            { name: 'views', weight: 1, keys: ['movie:1', 'movie:2'], audience: true },
            { name: 'week', weight: 0.7, keys: ['movie:3', 'movie:2'] }
        ]
    }), ['movie:2', 'movie:1', 'movie:3'], 'two charts agreeing beat the leader of one');

    const ranked = ranker.rank({
        candidates,
        now,
        signals: [
            { name: 'views', weight: 1, keys: [null, 'movie:1', 'movie:404'], audience: true },
            { name: 'theatres', weight: 0.3, keys: ['movie:4', 'movie:1'], filler: true },
            { name: 'week', weight: 0.7, keys: ['movie:5', 'movie:2', 'movie:3'], depth: 2 }
        ]
    });
    assert.deepEqual(ranked.map(entry => entry.key), ['movie:1', 'movie:5', 'movie:2', 'movie:3', 'movie:4']);
    const byKey = Object.fromEntries(ranked.map(entry => [entry.key, entry]));
    assert.ok(Math.abs(byKey['movie:1'].score - 10 / 11) < 1e-9, 'an unmatched row keeps its place: the next row is second, not first');
    assert.deepEqual(byKey['movie:1'].sources, ['views'], 'a filler list is not a source of a charted title');
    assert.equal(byKey['movie:4'].fillerOnly, true);
    assert.equal(byKey['movie:3'].fillerOnly, true, 'places below a chart\'s depth are its long tail');
    assert.deepEqual(order({
        signals: [
            { name: 'week', weight: 0.1, keys: ['movie:2'] },
            { name: 'catalogue', weight: 5, keys: ['movie:4'], filler: true }
        ]
    }), ['movie:2', 'movie:4'], 'a title from a real chart stands above every filler-only title, whatever the weights');

    const seen = [];
    const accepted = ranker.rank({
        candidates,
        now,
        limit: 1,
        signals: [
            { name: 'views', weight: 1, keys: ['movie:1'], audience: true },
            { name: 'week', weight: 0.7, keys: ['movie:2'] },
            { name: 'catalogue', weight: 0.3, keys: ['movie:3'], filler: true }
        ],
        accept: (item, info) => { seen.push([item.tmdbId, info.charted, info.fillerOnly]); return item.tmdbId !== 1; }
    });
    assert.deepEqual(seen, [[1, true, false], [2, false, false], [3, false, true]], '`charted` means an audience chart names the title');
    assert.deepEqual(accepted.map(entry => entry.key), ['movie:2']);

    const old = { tmdbId: 6, mediaType: 'movie', releaseDate: '2015-01-01', voteCount: 9000 };
    assert.deepEqual(ranker.rank({
        candidates: new Map([['movie:6', old], ['movie:1', fresh(1)]]),
        now,
        signals: [{ name: 'week', weight: 0.7, keys: ['movie:6', 'movie:1'] }]
    }).map(entry => entry.key), ['movie:1', 'movie:6'], 'a new film in second place outranks a classic in first');
    assert.deepEqual(ranker.rank({ candidates, signals: [{ name: 'week', weight: 1, keys: ['movie:1', 'movie:1'] }] }).length, 1, 'a chart votes for a title once');
}

// ---------------------------------------------------------------------------
// HomeChartsService
// ---------------------------------------------------------------------------
const exFsCard = ({ path, title, original, year, views }) => ` <div class="MiniPostAllForm MiniPostAllFormDop">
  <div class="MiniPost">
   <a href="https://ex-fs.net${path}" class="MiniPostPoster">
    <img src="/thumbs.php?src=x.jpg" loading="lazy" title="<h4>Смотреть «${title}» онлайн</h4>"/>
    <div class="customInfo"><span style="float:left"><span class="glyphicon glyphicon-calendar"></span> Сегодня, 04:08</span>${views ? `<span class="glyphicon glyphicon-eye-open"></span> ${views}` : ''}</div>
    ${year ? `<span class="CardYear">${year}</span>` : ''}
   </a>
  </div>
  <div class="MiniPostName">
   <a href="https://ex-fs.net${path}" title="${title}">${title}</a>
  </div>
  <div class="MiniPostInfo">
   <span class="CardOrig" title="${original}">${original}</span>
  </div>
 </div>`;

const exFsBlock = (href, label, panes) => `<div class="mtabs">
<div class="TitleScrollBox mtabs-head"><a href="${href}" class="btn btn-inverse">${label}</a><div class="mtabs-nav" role="tablist" aria-label="${label}">${Object.keys(panes).map((tab, index) => `<button type="button" role="tab" aria-selected="${index === 0}">${tab}</button>`).join('')}</div></div>
${Object.values(panes).map(cards => `<div class="mtabs-pane" role="tabpanel">${cards.map(exFsCard).join('')}</div>`).join('\n')}
</div>`;

const exFsRows = (prefix, section, count, extra = {}) => Array.from({ length: count }, (_, index) => ({
    path: `/${section}/${1000 + index}-${prefix}.html`,
    title: `${prefix} ${index + 1}`,
    original: `${prefix} original ${index + 1}`,
    year: 2026,
    views: (count - index) * 1000,
    ...extra
}));

function exFsHome() {
    const films = exFsRows('Фильм', 'film', 6);
    films[0] = { path: '/film/1-odisseya.html', title: 'Одиссея / Одиссей', original: 'The Odyssey &amp; Co', year: 2026, views: '181 284' };
    films.push({ ...films[1] }); // the same page twice
    films.push({ path: '/film/2-bez-goda.html', title: 'Без года', original: 'No year', year: 0, views: 5 });
    return [
        '<html><body><div class="mtabs"><div class="mtabs-head"><a href="/news/" class="btn btn-inverse">Новости</a></div></div>',
        exFsBlock('/film/', 'Фильмы', {
            'Последние': exFsRows('Новинка', 'film', 3),
            'Популярные': films,
            'По рейтингу': exFsRows('Классика', 'film', 3, { year: 1994 })
        }),
        exFsBlock('/serials/', 'Сериалы', { 'Последние': exFsRows('Серия', 'serials', 2), 'Популярные': exFsRows('Сериал', 'serials', 5, { views: 0 }) }),
        exFsBlock('/multfilm/', 'Мультфильмы', { 'Популярные': exFsRows('Мульт', 'multfilm', 2) }),
        '</body></html>'
    ].join('\n');
}

const response = (body, { status = 200 } = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
});

async function testCharts() {
    const HomeChartsService = require('../src/shared/services/HomeChartsService.js');

    const parsed = HomeChartsService.parseExFsHome(exFsHome());
    assert.equal(parsed.films.length, 6, 'only the «Популярные» tab, each page once, rows without a year dropped');
    assert.deepEqual(parsed.films[0], {
        id: '/film/1-odisseya.html',
        titles: ['Одиссея', 'Одиссей'],
        originals: ['The Odyssey & Co'],
        year: 2026,
        views: 181284
    });
    assert.equal(parsed.films[1].titles[0], 'Фильм 2');
    assert.ok(parsed.films.every(row => !/Новинка|Классика/.test(row.titles[0])));
    assert.deepEqual(parsed.series.map(row => row.titles[0]), ['Сериал 1', 'Сериал 2', 'Сериал 3', 'Сериал 4', 'Сериал 5']);
    assert.equal(parsed.series[0].views, 0, 'series cards carry no view counter; the order is the chart');
    assert.equal(parsed.cartoons.length, 2);
    assert.deepEqual(HomeChartsService.parseExFsHome('<html><body>Just a moment...</body></html>'), { films: [], series: [], cartoons: [] });
    assert.deepEqual(HomeChartsService.parseExFsHome(null), { films: [], series: [], cartoons: [] });

    // Cache, stale copy and back-off.
    let clock = Date.UTC(2026, 11, 11, 12);
    const storage = createStorage();
    const calls = [];
    let mode = 'ok';
    const fetchImpl = async (url, init) => {
        calls.push({ url, init });
        if (mode === 'down') throw new TypeError('Failed to fetch');
        if (mode === 'blocked') return response('<html>Just a moment...</html>', { status: 403 });
        if (mode === 'reshaped') return response('<html><body>new design</body></html>');
        return response(exFsHome());
    };
    const quiet = async action => {
        const warn = console.warn;
        console.warn = () => {};
        try { return await action(); } finally { console.warn = warn; }
    };
    const service = new HomeChartsService({ fetchImpl, storage, now: () => clock });

    const [first, concurrent] = await Promise.all([service.getViewCharts(), service.getViewCharts()]);
    assert.equal(first.films.length, 6);
    assert.equal(concurrent, first, 'concurrent callers share one request');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://ex-fs.net/');
    assert.equal(calls[0].init.credentials, 'omit', 'the chart request never carries the user\'s cookies');
    assert.ok(calls[0].init.signal instanceof AbortSignal, 'every request has a timeout');
    assert.ok(storage.store.home_charts_v1_views.data.films.length === 6);

    clock += 2 * 60 * 60 * 1000;
    await service.getViewCharts();
    assert.equal(calls.length, 1, 'a copy younger than three hours is used as is');

    clock += 2 * 60 * 60 * 1000;
    mode = 'down';
    const stale = await quiet(() => service.getViewCharts());
    assert.equal(calls.length, 2);
    assert.equal(stale.films.length, 6, 'a failed refresh returns the last good copy');
    assert.equal(storage.store.home_charts_v1_views.failedAt, clock);
    assert.equal(storage.store.home_charts_v1_views.data.films.length, 6, 'the failure mark keeps the copy');

    clock += 10 * 60 * 1000;
    await service.getViewCharts();
    assert.equal(calls.length, 2, 'a failed source is not asked again for twenty minutes');

    clock += 15 * 60 * 1000;
    mode = 'blocked';
    assert.equal((await quiet(() => service.getViewCharts())).films.length, 6, 'HTTP errors fall back the same way');
    assert.equal(calls.length, 3);

    clock += 30 * 60 * 1000;
    mode = 'reshaped';
    assert.equal((await quiet(() => service.getViewCharts())).films.length, 6, 'a page without the charts is a failure, not an empty chart');
    assert.equal(calls.length, 4);

    clock += 4 * 24 * 60 * 60 * 1000;
    assert.equal(await quiet(() => service.getViewCharts()), null, 'a copy older than three days is not a chart of now');

    mode = 'ok';
    clock += 30 * 60 * 1000;
    assert.equal((await service.getViewCharts()).films.length, 6, 'the source recovers by itself');

    const cold = new HomeChartsService({ fetchImpl: async () => { throw new Error('offline'); }, storage: createStorage(), now: () => clock });
    assert.equal(await quiet(() => cold.getViewCharts()), null, 'no copy and no answer: null, never a throw');
    const noStorage = new HomeChartsService({ fetchImpl: async () => response(exFsHome()), storage: { get: async () => { throw new Error('quota'); }, set: async () => { throw new Error('quota'); } }, now: () => clock });
    assert.equal((await noStorage.getViewCharts()).films.length, 6, 'a broken storage only costs the copy');

    // Anime charts -> TMDB TV ids.
    const animeCalls = [];
    let anilistDown = false;
    const animeFetch = async (url, init = {}) => {
        animeCalls.push({ url, init });
        if (url.startsWith('https://shikimori.io/')) {
            return response([
                { id: 101, kind: 'tv', aired_on: '2026-10-03' },
                { id: 21, kind: 'tv', aired_on: '1999-10-20' },      // airs all year round
                { id: 102, kind: 'movie', aired_on: '2026-11-01' },
                { id: 103, kind: 'ona', aired_on: '2025-01-10' },
                { id: 104, kind: 'tv', aired_on: '2026-10-01' },
                { id: 105, kind: 'tv', aired_on: '2026-10-05' }
            ]);
        }
        if (url === 'https://graphql.anilist.co') {
            if (anilistDown) return response({ errors: [] }, { status: 429 });
            return response({ data: { Page: { media: [
                { id: 9001, idMal: 104, startDate: { year: 2026 } },
                { id: 9002, idMal: null, startDate: { year: 2026 } },
                { id: 9003, idMal: 21, startDate: { year: 1999 } },
                { id: 99000000, idMal: null, startDate: { year: 2026 } },
                { id: 9004, idMal: 101, startDate: { year: 2026 } }
            ] } } });
        }
        if (url === 'https://arm.haglund.dev/api/v2/ids') {
            const asked = JSON.parse(init.body);
            const known = { 'myanimelist:101': { themoviedb: 5101, media: 'TV' }, 'myanimelist:103': { themoviedb: 5103 }, 'myanimelist:104': { themoviedb: 5104, media: 'MOVIE' }, 'anilist:9002': { themoviedb: 5101, media: 'TV' } };
            return response(asked.map(entry => {
                const [source, id] = Object.entries(entry)[0];
                return known[`${source}:${id}`] || null;
            }));
        }
        throw new Error(`unexpected ${url}`);
    };
    const animeService = new HomeChartsService({ fetchImpl: animeFetch, storage: createStorage(), now: () => clock });
    const anime = await animeService.getAnimeChart();
    assert.deepEqual(anime, { shikimori: [5101, 5103], anilist: [5101] }, 'chart order, series only, one place per TMDB title');
    const armCall = animeCalls.find(call => call.url.startsWith('https://arm.haglund.dev'));
    assert.equal(armCall.url, 'https://arm.haglund.dev/api/v2/ids', 'no `include` filter: it blanks rows of another source');
    assert.deepEqual(JSON.parse(armCall.init.body), [
        { myanimelist: 101 }, { myanimelist: 103 }, { myanimelist: 104 }, { myanimelist: 105 }, { anilist: 9002 }
    ], 'one batch, each id once, long-runners and oversized ids left out');
    assert.equal(animeCalls.filter(call => call.url.startsWith('https://arm.haglund.dev')).length, 1);
    assert.ok(/TRENDING_DESC/.test(JSON.parse(animeCalls.find(call => call.url === 'https://graphql.anilist.co').init.body).query));

    anilistDown = true;
    const oneSource = await new HomeChartsService({ fetchImpl: animeFetch, storage: createStorage(), now: () => clock }).getAnimeChart();
    assert.deepEqual(oneSource, { shikimori: [5101, 5103], anilist: [] }, 'one chart down leaves the other');
    const noAnime = new HomeChartsService({ fetchImpl: async () => response([], { status: 503 }), storage: createStorage(), now: () => clock });
    assert.equal(await quiet(() => noAnime.getAnimeChart()), null);
}

// ---------------------------------------------------------------------------
// TMDBService: the lists the ranking added
// ---------------------------------------------------------------------------
async function testTmdbLists() {
    global.MediaClassifier = require('../src/shared/utils/MediaClassifier.js');
    const TMDBService = require('../src/shared/services/TMDBService.js');
    const isoDate = offsetDays => new Date(Date.now() + offsetDays * DAY_MS).toISOString().split('T')[0];
    const requested = [];
    const answers = {};
    const tmdb = new TMDBService();
    tmdb._fetchWithRotation = async url => {
        const parsed = new URL(url);
        requested.push(parsed.pathname.replace(/^\/3/, '') + parsed.search);
        const body = answers[parsed.pathname.replace(/^\/3/, '')];
        return body ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 404, json: async () => ({}) };
    };
    const film = (id, extra = {}) => ({ id, media_type: 'movie', title: `Film ${id}`, original_title: `Film ${id}`, release_date: isoDate(-20), poster_path: `/${id}.jpg`, vote_count: 300, genre_ids: [18], ...extra });
    const series = (id, extra = {}) => ({ id, media_type: 'tv', name: `Show ${id}`, original_name: `Show ${id}`, first_air_date: isoDate(-400), poster_path: `/${id}.jpg`, vote_count: 300, genre_ids: [18], ...extra });

    answers['/trending/all/day'] = { results: [
        film(1, { release_date: isoDate(40) }),          // the premiere everyone waits for
        { id: 2, media_type: 'person', name: 'An actor' },
        series(3),
        film(4, { adult: true }),
        film(5, { vote_count: 1 }),
        film(6, { release_date: '' }),
        film(7),
        series(8, { first_air_date: isoDate(15) })
    ] };
    const mixed = await tmdb.getTrendingAll('day');
    assert.deepEqual(mixed.map(card => [card.mediaType, card.tmdbId]), [['tv', 3], ['movie', 7]],
        'films and series in TMDB\'s order, without unreleased, adult, voteless titles and people');
    assert.equal(mixed[0].type, 'tv-series');
    assert.ok(requested[0].startsWith('/trending/all/day?'));
    await assert.rejects(() => tmdb.getTrendingAll('week'), /HTTP 404/, 'a failed list is an error for the caller to settle');
    assert.ok(requested[1].startsWith('/trending/all/week?'));
    await tmdb.getTrendingAll('month').catch(() => {});
    assert.ok(requested[2].startsWith('/trending/all/week?'), 'only day and week exist');

    answers['/trending/tv/day'] = { results: [series(20)] };
    answers['/trending/tv/week'] = { results: [series(21)] };
    assert.equal((await tmdb.getTrendingTvShows(1, null, 'day'))[0].tmdbId, 20);
    assert.equal((await tmdb.getTrendingTvShows())[0].tmdbId, 21, 'the week stays the default');

    const anime = (id, extra = {}) => ({ id, name: `Anime ${id}`, original_name: `Anime ${id}`, poster_path: `/${id}.jpg`, vote_count: 3, original_language: 'ja', origin_country: ['JP'], genres: [{ id: 16, name: 'Animation' }], first_air_date: isoDate(-30), seasons: [], ...extra });
    answers['/tv/30'] = anime(30);
    answers['/tv/31'] = anime(31, { first_air_date: isoDate(-900), seasons: [
        { season_number: 1, air_date: isoDate(-900), episode_count: 24 },
        { season_number: 2, air_date: isoDate(-60), episode_count: 12 },
        { season_number: 3, air_date: isoDate(200), episode_count: 12 }
    ] });
    answers['/tv/32'] = anime(32, { first_air_date: isoDate(-9000), seasons: [{ season_number: 1, air_date: isoDate(-9000), episode_count: 1200 }] });
    answers['/tv/33'] = anime(33, { poster_path: null });
    answers['/tv/34'] = anime(34, { first_air_date: isoDate(30) });
    answers['/tv/36'] = anime(36, { first_air_date: isoDate(-700), seasons: [{ season_number: 1, air_date: isoDate(-700), episode_count: 40 }] });
    const shows = await tmdb.getAnimeShowsByIds([30, 31, 32, 33, 34, 35, 36]);
    assert.deepEqual(shows.map(card => [card.tmdbId, card.airingStatus, card.seasonNumber]), [
        [30, 'new', null],
        [31, 'airing', 2],
        [36, 'airing', null]
    ], 'labels follow getAiringAnime; year-round broadcasts, unreleased, posterless and missing titles are dropped');
    assert.ok(shows.every(card => card.mediaType === 'tv' && card.type === 'anime'));
    assert.deepEqual(shows[0].genreIds, [16], 'genre objects from details become the IDs the classifier reads');
    assert.ok(MediaClassifier.isCandidateForSection(shows[0], 'anime'));
    assert.deepEqual(await tmdb.getAnimeShowsByIds([]), []);
}

// ---------------------------------------------------------------------------
// HomeCacheService: charts + TMDB lists -> sections
// ---------------------------------------------------------------------------
const item = (id, overrides = {}) => ({
    tmdbId: id,
    name: `Название ${id}`,
    alternativeName: `Original ${id}`,
    posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
    year: Number(daysAgo(30).slice(0, 4)),
    releaseDate: daysAgo(30),
    voteCount: 500,
    genreIds: [18],
    originalLanguage: 'en',
    originCountry: ['US'],
    mediaType: 'movie',
    type: 'movie',
    ...overrides
});
const range = (start, count, overrides = {}) => Array.from({ length: count }, (_, index) => item(start + index, overrides));
const tv = { mediaType: 'tv', type: 'tv-series' };
const animeShape = { genreIds: [16], originalLanguage: 'ja', originCountry: ['JP'], mediaType: 'tv', type: 'anime' };
const chartRow = (id, kind = 'film') => ({ id: `/${kind}/${id}.html`, titles: [`Название ${id}`], originals: [`Original ${id}`], year: Number(daysAgo(30).slice(0, 4)), views: 1000 });

function createTmdb(overrides = {}) {
    const calls = { search: [], animeByIds: [] };
    const tmdb = {
        calls,
        defaultLanguage: 'ru-RU',
        isConfigured: () => true,
        // Week: 100..105. Day: its own order, with one film the week list lacks.
        getTrendingMovies: async (window, page) => {
            if (page !== 1) return [];
            return window === 'day' ? [item(103), item(100), item(150)] : range(100, 6);
        },
        getNowPlayingMovies: async page => (page === 1 ? [...range(200, 12), item(250, { year: 1994, releaseDate: '1994-06-01', voteCount: 9000 })] : []),
        getTrendingTvShows: async (page, signal, window) => {
            if (window === 'day') return [item(300, tv), item(350, { ...tv, genreIds: [10767] })];
            if (page === 1) {
                return [
                    ...range(300, 12, tv),
                    item(360, { ...tv, genreIds: [10764], name: 'Reality Show' }),
                    item(361, { ...animeShape, name: 'One Piece', releaseDate: '1999-10-20', year: 1999, voteCount: 5000 }),
                    item(362, { ...tv, genreIds: [16, 35], name: 'Animated Sitcom' })
                ];
            }
            return [];
        },
        getFreshAnimation: async page => (page === 1 ? range(400, 12, { genreIds: [16], type: 'cartoon' }) : []),
        getFreshAnime: async page => (page === 1 ? range(500, 12, animeShape) : []),
        getFreshMovies: async () => [],
        getAiringAnime: async () => [
            item(600, { ...animeShape, airingStatus: 'airing', seasonNumber: 2, voteCount: 900 }),
            item(601, { ...animeShape, airingStatus: 'new', voteCount: 4 })
        ],
        getAnimeShowsByIds: async ids => {
            calls.animeByIds.push(ids);
            return ids.map(id => item(id, { ...animeShape, voteCount: 0 }));
        },
        searchByTitleYearCandidates: async (title, year, mediaType, options) => {
            calls.search.push({ title, year, mediaType, language: options?.language });
            return [];
        },
        normalizeTmdbItem: (raw, type) => ({
            tmdbId: raw.id,
            name: raw.title || raw.name,
            alternativeName: raw.original_title || raw.original_name,
            posterUrl: `https://image.tmdb.org/t/p/w342${raw.poster_path}`,
            year: Number(String(raw.release_date || raw.first_air_date).slice(0, 4)),
            releaseDate: raw.release_date || raw.first_air_date,
            voteCount: raw.vote_count,
            genreIds: raw.genre_ids || [],
            originalLanguage: raw.original_language || 'en',
            originCountry: raw.origin_country || [],
            description: raw.overview || '',
            type
        }),
        ...overrides
    };
    return tmdb;
}

const ids = cards => cards.map(card => card.tmdbId);
const keysOf = cards => cards.map(card => `${card.mediaType}:${card.tmdbId}`);

async function testHomeSections() {
    global.MediaClassifier = require('../src/shared/utils/MediaClassifier.js');
    const HomeCacheService = require('../src/shared/services/HomeCacheService.js');
    const freshHome = (tmdb, charts) => {
        global.chrome = { storage: { local: createStorage() } };
        return new HomeCacheService(null, {}, tmdb, charts);
    };
    const quiet = async action => {
        const { warn, log } = console;
        console.warn = () => {};
        console.log = () => {};
        try { return await action(); } finally { Object.assign(console, { warn, log }); }
    };
    const refresh = (home, language = 'ru-RU') => quiet(() => home.refreshTmdbOnlyDiscoveryData({ language }));

    // 1. No audience charts: TMDB's week and day lists rank the tabs.
    const plainTmdb = createTmdb();
    const plain = await refresh(freshHome(plainTmdb, false));
    assert.deepEqual(ids(plain.films), [100, 103, 101, 102, 104, 105, 150, 200, 201, 202, 203, 204],
        'week and day agreeing lead, one list alone follows, the cinema listing fills the rest');
    assert.deepEqual(plain.films[0].chartSources, ['week', 'day']);
    assert.equal(plain.films[7].chartSources, undefined, 'a filler card names no chart');
    assert.ok(!ids(plain.films).includes(250), 'a re-release in cinemas does not bring a 1994 film in');
    assert.deepEqual(ids(plain.featured).slice(0, 3), [300, 100, 103], 'without a mixed list the film and the series lists both vote');
    assert.equal(plain.featured[0].mediaType, 'tv');
    assert.equal(plain.featured[0].type, 'tv-series');
    assert.equal(plain.featured.length, 10);
    assert.equal(keysOf(plain.series)[0], keysOf(plain.featured)[0], 'the hero repeats the leaders of a tab instead of taking them away');
    assert.equal(keysOf(plain.films)[0], keysOf(plain.featured)[1]);
    assert.ok(!ids(plain.series).includes(360) && !ids(plain.series).includes(350), 'reality and talk shows are not series');
    assert.ok(!ids(plain.featured).includes(360) && !ids(plain.featured).includes(350));
    assert.ok(!ids(plain.series).includes(361) && !ids(plain.series).includes(362), 'animation stays out of Series');
    assert.ok(ids(plain.cartoons).includes(362), 'an animated series trending on TV is a cartoon');
    assert.equal(ids(plain.cartoons)[0], 362, 'a charted cartoon stands above the catalogue');
    assert.deepEqual(ids(plain.anime).slice(0, 2), [600, 601], 'airing anime leads when no audience chart answers');
    assert.ok(!ids(plain.anime).includes(361), 'a year-round long-runner does not come in from trending TV');
    const tabKeys = ['films', 'series', 'cartoons', 'anime'].flatMap(section => keysOf(plain[section]));
    assert.equal(new Set(tabKeys).size, tabKeys.length, 'the four tabs never share a title');
    assert.equal(plainTmdb.calls.search.length, 0, 'no chart, no lookups');
    assert.ok(plain.featured.every(card => 'backdrop' in card && 'description' in card));
    assert.ok(plain.films.every(card => !('backdrop' in card)));

    // 2. TMDB's mixed list decides how films and series stand in the hero.
    const mixed = await refresh(freshHome(createTmdb({
        getTrendingAll: async window => (window === 'week' ? [item(305, tv), item(100), item(101)] : [item(305, tv)])
    }), false));
    assert.deepEqual(ids(mixed.featured).slice(0, 3), [305, 100, 101]);
    assert.deepEqual(mixed.featured[0].chartSources, ['week', 'day']);
    assert.equal(mixed.featured.length, 10, 'a short mixed list is topped up from the film and series lists');
    assert.equal(mixed.featured[3].chartSources, undefined);

    // 3. The views chart: what people watch leads, whatever TMDB's order says.
    const hit = { id: 9001, title: 'Чартовый хит', original_title: 'Chart Hit', release_date: daysAgo(40), poster_path: '/hit.jpg', vote_count: 15, genre_ids: [18], overview: 'x'.repeat(900) };
    const unreleased = { ...hit, id: 9002, title: 'Скоро в кино', original_title: 'Coming Soon', release_date: new Date(Date.now() + 60 * DAY_MS).toISOString().split('T')[0] };
    const viewRows = {
        films: [
            { id: '/film/hit.html', titles: ['Чартовый хит'], originals: ['Chart Hit'], year: Number(hit.release_date.slice(0, 4)), views: 90000 },
            chartRow(205),                                    // in cinemas, outside TMDB's trending
            { id: '/film/soon.html', titles: ['Скоро в кино'], originals: ['Coming Soon'], year: Number(unreleased.release_date.slice(0, 4)), views: 70000 },
            { id: '/film/unknown.html', titles: ['Нет в TMDB'], originals: ['Not in TMDB'], year: 2026, views: 60000 },
            chartRow(105)
        ],
        series: [chartRow(308, 'serials'), chartRow(360, 'serials')],
        cartoons: [chartRow(405, 'multfilm')]
    };
    let viewChartCalls = 0;
    const charts = {
        getViewCharts: async () => { viewChartCalls += 1; return viewRows; },
        getAnimeChart: async () => ({ shikimori: [700, 601, 361], anilist: [601, 701] })
    };
    const searchResults = { 'Chart Hit': [hit], 'Чартовый хит': [hit], 'Coming Soon': [unreleased], 'Скоро в кино': [unreleased] };
    const chartedTmdb = createTmdb();
    chartedTmdb.searchByTitleYearCandidates = async (title, year, mediaType, options) => {
        chartedTmdb.calls.search.push({ title, year, mediaType, language: options?.language });
        return searchResults[title] || [];
    };
    const chartedHome = freshHome(chartedTmdb, charts);
    const charted = await refresh(chartedHome);

    // 105: views #5 + week #6. 100, 103: week + day. 9001, 205: views alone. 101: week alone.
    assert.deepEqual(ids(charted.films).slice(0, 6), [105, 100, 103, 9001, 205, 101],
        'charts that agree lead; a film only the cinema counts still stands above one only TMDB lists');
    assert.deepEqual(charted.films[0].chartSources, ['views', 'week']);
    assert.equal(charted.films[0].chartScore, 1.181, 'the fifth row keeps fifth place behind unmatched rows');
    assert.deepEqual(charted.films[3].chartSources, ['views']);
    assert.equal(charted.films[3].voteCount, 15, 'a title with viewers passes with few TMDB votes');
    assert.ok(!ids(plain.films).includes(205), 'without the chart the same film did not reach the tab');
    assert.ok(!ids(charted.films).includes(9002), 'a film that is not out yet is not what people watch');
    assert.deepEqual(ids(charted.featured).slice(0, 4), [308, 300, 105, 100], '«Топ недели» is the head of the same charts, films and series together');
    assert.deepEqual(charted.featured[0].chartSources, ['views-tv', 'week-tv']);
    assert.equal(charted.featured.find(card => card.tmdbId === 9001).description.length, 600);
    assert.equal(ids(charted.series)[0], 308);
    assert.ok(!ids(charted.series).includes(360), 'a reality show stays out even when the cinema lists it');
    assert.equal(ids(charted.cartoons)[0], 405);
    assert.deepEqual(charted.cartoons[0].chartSources, ['views']);
    assert.deepEqual(chartedTmdb.calls.search.map(call => call.title), ['Chart Hit', 'Coming Soon', 'Not in TMDB', 'Скоро в кино', 'Нет в TMDB'],
        'rows found among loaded cards are not searched; the original title is asked first, rows in parallel');
    assert.ok(chartedTmdb.calls.search.every(call => call.mediaType === 'movie' && call.language === 'ru-RU'));

    // Anime: list members first, TMDB's airing list as a third voice.
    assert.deepEqual(ids(charted.anime).slice(0, 5), [601, 700, 361, 701, 600]);
    assert.deepEqual(charted.anime[0].chartSources, ['shikimori', 'anilist', 'airing']);
    assert.equal(charted.anime[0].airingStatus, 'new', 'TMDB\'s own label is kept');
    assert.equal(charted.anime[1].airingStatus, 'airing', 'a series the charts name is airing by definition');
    assert.equal(charted.anime[1].voteCount, 0, 'and needs no TMDB votes');
    assert.deepEqual(chartedTmdb.calls.animeByIds, [[700, 701]], 'only chart titles no list returned are fetched, in one call');
    assert.ok(!ids(plain.anime).includes(361) && ids(charted.anime).includes(361), 'a long-runner comes in only when an audience chart names it');
    const chartedTabs = ['films', 'series', 'cartoons', 'anime'].flatMap(section => keysOf(charted[section]));
    assert.equal(new Set(chartedTabs).size, chartedTabs.length);

    // Lookups are remembered per language: the next refresh asks TMDB nothing.
    const matches = chrome.storage.local.store['home_chart_matches_v1_ru-RU'].data;
    assert.equal(matches['/film/hit.html'].item.tmdbId, 9001);
    assert.equal(matches['/film/soon.html'].item, null, 'a miss is remembered too');
    assert.equal(matches['/film/205.html'], undefined, 'local matches need no memory');
    const searchesBefore = chartedTmdb.calls.search.length;
    const again = await refresh(chartedHome);
    assert.equal(chartedTmdb.calls.search.length, searchesBefore);
    assert.deepEqual(ids(again.films), ids(charted.films));
    assert.equal(viewChartCalls, 2);
    const english = await refresh(chartedHome, 'en-US');
    assert.ok(chartedTmdb.calls.search.length > searchesBefore, 'titles are localized, so each language keeps its own answers');
    assert.ok(chartedTmdb.calls.search.slice(searchesBefore).every(call => call.language === 'en-US'));
    assert.ok(chrome.storage.local.store['home_chart_matches_v1_en-US']);
    assert.equal(english.films.length, 12);

    await quiet(() => chartedHome.clearCache());
    assert.equal(chrome.storage.local.store['home_chart_matches_v1_ru-RU'], undefined, 'clearing the Home cache clears the lookups');

    // 4. A failed lookup is not remembered as a miss, and a search budget holds.
    const flakyTmdb = createTmdb();
    flakyTmdb.searchByTitleYearCandidates = async title => {
        flakyTmdb.calls.search.push({ title });
        throw new Error('TMDB proxy 503');
    };
    const manyRows = Array.from({ length: 40 }, (_, index) => ({ id: `/film/x${index}.html`, titles: [`Неизвестный ${index}`], originals: [], year: 2026, views: 1 }));
    const flaky = await refresh(freshHome(flakyTmdb, { getViewCharts: async () => ({ films: manyRows, series: [], cartoons: [] }), getAnimeChart: async () => null }));
    assert.equal(flaky.films.length, 12, 'the tab is filled from TMDB when no chart row resolves');
    assert.equal(flakyTmdb.calls.search.length, 24, 'at most 24 rows are looked up per refresh');
    assert.equal(chrome.storage.local.store['home_chart_matches_v1_ru-RU'], undefined);

    // 5. Charts that are down, empty or throwing leave the same page as no charts.
    const comparable = payload => ['featured', 'films', 'series', 'cartoons', 'anime'].map(section => keysOf(payload[section]));
    for (const [label, broken] of Object.entries({
        'null answers': { getViewCharts: async () => null, getAnimeChart: async () => null },
        'rejections': { getViewCharts: async () => { throw new Error('boom'); }, getAnimeChart: () => { throw new Error('sync boom'); } },
        'empty charts': { getViewCharts: async () => ({ films: [], series: [], cartoons: [] }), getAnimeChart: async () => ({ shikimori: [], anilist: [] }) },
        'malformed answers': { getViewCharts: async () => ({ films: 'oops' }), getAnimeChart: async () => ({ shikimori: null }) }
    })) {
        const payload = await refresh(freshHome(createTmdb(), broken));
        assert.deepEqual(comparable(payload), comparable(plain), `${label}: Home is ranked from TMDB alone`);
    }

    // A chart that hangs is left out after the wait instead of holding the page.
    const hangingHome = freshHome(createTmdb(), { getViewCharts: () => new Promise(() => {}), getAnimeChart: () => new Promise(() => {}) });
    hangingHome.chartWaitMs = 30;
    const startedAt = Date.now();
    assert.deepEqual(comparable(await refresh(hangingHome)), comparable(plain), 'a hanging chart: Home is ranked from TMDB alone');
    assert.ok(Date.now() - startedAt < 2000);

    // 6. A TMDB client without the new methods (older page bundle, tests) still works.
    const minimal = createTmdb();
    delete minimal.searchByTitleYearCandidates;
    delete minimal.getAnimeShowsByIds;
    const minimalPayload = await refresh(freshHome(minimal, charts));
    assert.deepEqual(ids(minimalPayload.films).slice(0, 4), [105, 100, 103, 205], 'rows are still matched with loaded cards');
    assert.ok(!ids(minimalPayload.films).includes(9001));
    assert.ok(!ids(minimalPayload.anime).includes(700));
    assert.equal(ids(minimalPayload.anime)[0], 601);
}

async function run() {
    testRanker();
    await testCharts();
    await testTmdbLists();
    await testHomeSections();
    console.log('homePopularityRanking.test.cjs: all assertions passed');
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
