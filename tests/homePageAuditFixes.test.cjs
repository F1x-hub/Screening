/**
 * Regression coverage for the Home page audit: card-sized posters, quality
 * gates, cache migration, shared Firestore reads, community ranking,
 * renderer escaping/lazy loading, and keyboard-reachable slider pages.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const rootDir = path.resolve(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(rootDir, relativePath), 'utf8');

function createStorage() {
    const store = {};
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

function loadClassicScript(relativePath, className, sandbox) {
    const context = vm.createContext(sandbox);
    vm.runInContext(`${read(relativePath)}\n;globalThis.__exported = ${className};`, context);
    return context.__exported;
}

async function run() {
    // TMDB list items use card-sized posters instead of ~1 MB originals.
    const TMDBService = require('../src/shared/services/TMDBService.js');
    const tmdb = new TMDBService();
    const normalized = tmdb.normalizeTmdbItem({ id: 1, title: 'A', poster_path: '/p.jpg', backdrop_path: '/b.jpg', release_date: '2026-01-01' });
    assert.equal(normalized.posterUrl, 'https://image.tmdb.org/t/p/w342/p.jpg');
    assert.equal(normalized.backdrop, 'https://image.tmdb.org/t/p/w780/b.jpg');

    // Animation and anime discovery queries never return unaired titles.
    const tmdbSource = read('src/shared/services/TMDBService.js');
    const animeSource = tmdbSource.slice(tmdbSource.indexOf('async getFreshAnime('), tmdbSource.indexOf('async getFreshAnime(') + 2500);
    assert.match(animeSource, /'primary_release_date\.lte': todayStr/);
    assert.match(animeSource, /'first_air_date\.lte': todayStr/);
    const animationSource = tmdbSource.slice(tmdbSource.indexOf('async getFreshAnimation('), tmdbSource.indexOf('async getFreshMovies('));
    assert.match(animationSource, /'first_air_date\.lte': todayStr/);

    global.chrome = { storage: { local: createStorage() } };
    const HomeCacheService = require('../src/shared/services/HomeCacheService.js');

    const makeItem = (id, overrides = {}) => ({
        tmdbId: id,
        name: `Title ${id}`,
        alternativeName: `Original ${id}`,
        year: 2026,
        releaseDate: '2026-01-01',
        voteCount: 500,
        posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
        section: 'films',
        ...overrides
    });
    const sectionItems = (start, section, count = 12) => Array.from({ length: count }, (_, index) => makeItem(start + index, { section }));
    let trendingTvPages = [];
    const fakeTmdb = {
        isConfigured: () => true,
        getTrendingMovies: async (window, page) => page === 1 ? sectionItems(100, 'featured') : [],
        getNowPlayingMovies: async page => page === 1 ? [
            makeItem(200, { voteCount: 20 }),
            makeItem(201, { name: '仙逆剧场版', alternativeName: '仙逆剧场版' }),
            makeItem(202, { posterUrl: '' }),
            ...sectionItems(210, 'films')
        ] : [],
        getTrendingTvShows: async page => {
            trendingTvPages.push(page);
            if (page === 1) return [...sectionItems(300, 'series', 5), makeItem(390, { section: 'series', voteCount: 3 })];
            if (page <= 2) return [];
            return sectionItems(300 + page * 20, 'series', 10);
        },
        getFreshAnimation: async page => page === 1 ? sectionItems(400, 'cartoons') : [],
        getFreshAnime: async page => page === 1 ? sectionItems(500, 'anime') : [],
        getFreshMovies: async () => []
    };

    // Legacy v12 cache is served immediately with resized posters while the
    // current quality-gated payload refreshes, then the legacy key is removed.
    chrome.storage.local.store.home_discovery_cache_v12 = {
        timestamp: Date.now(),
        data: {
            featured: sectionItems(900, 'featured', 5).map(item => ({ ...item, posterUrl: `https://image.tmdb.org/t/p/original/${item.tmdbId}.jpg` })),
            films: sectionItems(920, 'films', 5),
            series: sectionItems(940, 'series', 5),
            cartoons: [],
            anime: []
        }
    };
    const home = new HomeCacheService(null, {}, fakeTmdb);
    home.isCandidateForSection = (item, section) => section === 'featured' || item.section === section;
    const legacy = await home.getDiscoveryData(null, { tmdbOnly: true });
    assert.equal(legacy.isStale, true);
    assert.ok(legacy.refreshPromise, 'stale results expose the background refresh');
    assert.ok(legacy.data.featured.every(card => card.posterUrl.includes('/t/p/w342/')));

    const fresh = await legacy.refreshPromise;
    assert.equal(chrome.storage.local.store.home_discovery_cache_v12, undefined, 'legacy cache is removed');
    assert.ok(chrome.storage.local.store.home_discovery_cache_v16);

    const filmIds = fresh.films.map(card => card.tmdbId);
    assert.ok(!filmIds.includes(200), 'low-vote films are rejected');
    assert.ok(!filmIds.includes(201), 'unreadable CJK titles are rejected');
    assert.ok(!filmIds.includes(202), 'poster-less titles are rejected');
    assert.equal(fresh.films.length, 12);
    assert.ok(!fresh.series.some(card => card.tmdbId === 390), 'low-vote series are rejected');
    assert.equal(fresh.series.length, 12, 'series backfill from later trending pages up to the target');
    assert.deepEqual(trendingTvPages.filter(page => page > 2), [3]);
    assert.ok(fresh.films.every(card => !('backdrop' in card) && !('description' in card)), 'cache omits unused fields');

    // One list of bookmarks and one of ratings make the rows and the numbers; community picks are ranked by votes.
    let communityAsked = null;
    const fm = {
        getFavoriteService: () => ({}),
        getRatingService: () => new (require('../src/shared/services/RatingService.js'))({}),
        getMovieCacheService: () => ({
            getMoviesByAvgRating: async options => {
                communityAsked = options;
                return {
                    movies: [
                        { id: 'single', avgRating: 10, ratingsCount: 1 },
                        { id: 'popular', avgRating: 9, ratingsCount: 40 },
                        { id: 'good', avgRating: 8.5, ratingsCount: 20 },
                        { id: 'mid', avgRating: 7, ratingsCount: 15 },
                        { id: 'low', avgRating: 5, ratingsCount: 30 }
                    ]
                };
            },
            getMostRatedMovies: async () => [],
            getLocalCachedMovies: async () => ({})
        }),
        getHomeCacheService: () => ({}),
        getKinopoiskService: () => ({})
    };
    const controllerSandbox = { console, chrome: { storage: { local: createStorage() } }, window: {}, ProgressService: require('../src/shared/services/ProgressService.js').ProgressService };
    controllerSandbox.window = controllerSandbox;
    const HomeDataController = loadClassicScript('src/pages/home/HomeDataController.js', 'HomeDataController', controllerSandbox);
    const controller = new HomeDataController(fm);
    const bookmarks = ['watching', 'plan_to_watch', 'watched'].flatMap((status, list) => (
        Array.from({ length: [8, 3, 2][list] }, (_, index) => ({ movieId: list * 100 + index + 1, status, createdAt: index }))));
    const personal = await controller.getPersonalRows('user-1', bookmarks);
    assert.equal(personal.watching.length, 8, 'eight bookmarks fit in the fourteen-card preview');
    assert.deepEqual([personal.watchingTotal, personal.watchlistTotal, personal.hasContent], [8, 3, true]);
    assert.deepEqual(Array.from(personal.watchlist, item => item.movieId), [103, 102, 101], 'the last added first');
    // A film left in its credits is not offered for continuing; a finished episode still leads to the next one.
    await controllerSandbox.chrome.storage.local.set({
        watching_progress_1: { timestamp: 7000, duration: 7200 },
        watching_progress_2: { season: 1, episode: 3, timestamp: 2390, duration: 2400, completed: true }
    });
    const unfinished = (await controller.getPersonalRows('user-1', bookmarks)).watching;
    assert.deepEqual(Array.from(unfinished, item => item.movieId).sort(), [2, 3, 4, 5, 6, 7, 8]);
    const ratings = [
        { id: 'user-1_1', userId: 'user-1', movieId: 1, rating: '9' },
        { id: 'legacy', userId: 'user-1', movieId: 1, rating: 2 },
        { id: 'user-1_2', userId: 'user-1', movieId: 2, rating: 6 }
    ];
    assert.deepEqual({ ...controller.getOwnNumbers(ratings, bookmarks) }, { totalRatings: 2, averageRating: 7.5, watchingCount: 8 }, 'one score for a film');
    assert.deepEqual({ ...controller.getOwnNumbers(null, null) }, { totalRatings: '—', averageRating: '—', watchingCount: '—' });
    assert.deepEqual({ ...controller.getOwnNumbers([], []) }, { totalRatings: 0, averageRating: '—', watchingCount: 0 });
    assert.deepEqual(Array.from(await controller.getCommunityTop(), movie => movie.id), ['popular', 'good', 'single', 'mid', 'low']);
    assert.equal(communityAsked.limit, 24);
    const servicesBefore = controller.ratingService;
    controller.initServices();
    assert.equal(controller.ratingService, servicesBefore, 'services are not recreated per call');

    // Renderer escapes provider data, lazy-loads posters, and uses w500 heroes.
    let lastCardOptions = null;
    const rendererSandbox = {
        console,
        window: {},
        Utils: Object.assign(Object.create(require('../src/shared/utils/Utils.js')), { filmUrl: film => `film.html?year=${film.year}` }),
        TMDBService,
        MovieCard: { create: (data, options) => { lastCardOptions = options; return {}; }, featuredRatingBadge: () => '' }
    };
    rendererSandbox.window = rendererSandbox;
    const HomeRenderer = loadClassicScript('src/pages/home/HomeRenderer.js', 'HomeRenderer', rendererSandbox);
    const renderer = new HomeRenderer();
    const slide = renderer.renderHeroCard({
        tmdbId: 7,
        name: '<b>x</b>',
        year: '2026"><img>',
        mediaType: 'movie" onclick="x',
        posterUrl: 'https://image.tmdb.org/t/p/w342/a.jpg"x',
        description: '<script>x</script>'
    }, 4, 5);
    assert.ok(!slide.includes('<b>x</b>'));
    assert.ok(!slide.includes('2026"><img>'));
    assert.ok(!slide.includes('movie" onclick'));
    assert.ok(slide.includes('/t/p/w500/a.jpg&quot;x'));
    assert.ok(!slide.includes('<script>x</script>'), 'the overview is escaped');
    assert.match(slide, /home-hero__media--poster/, 'without a backdrop the poster fills the frame');
    assert.match(slide, /loading="lazy"/);
    const firstHero = renderer.renderHeroCard({ tmdbId: 8, name: 'n', backdrop: 'https://image.tmdb.org/t/p/w780/b.jpg' }, 0, 5);
    assert.match(firstHero, /fetchpriority="high"/);
    assert.match(firstHero, /src="https:\/\/image\.tmdb\.org\/t\/p\/w1280\/b\.jpg"/, 'the backdrop is the hero picture, at the hero\'s size');
    assert.match(firstHero, /data-hero-action="watch"/);
    assert.match(firstHero, /data-hero-action="watchlist" aria-pressed="false"/);
    assert.match(renderer.renderTopItem({ name: '<i>t</i>', posterUrl: 'https://image.tmdb.org/t/p/w342/p.jpg' }, 2),
        /data-hero-select="2"[\s\S]*\/t\/p\/w92\/p\.jpg[\s\S]*&lt;i&gt;t&lt;\/i&gt;/, 'top rows are buttons with small, escaped posters');
    renderer.createMovieCard({ name: 'n' });
    assert.equal(lastCardOptions.lazyPoster, true, 'grid posters load lazily');
    assert.equal(renderer.escapeHtml(0), '0', 'zero statistics stay visible');

    // Static page: connection hints target hosts Home uses; text is localized.
    const html = read('src/pages/home/home.html');
    assert.ok(!html.includes('firebaseio.com'));
    assert.ok(!html.includes('avatars.mds.yandex.net'));
    assert.ok(html.includes('cloudfunctions.net'));
    assert.ok(html.includes('data-i18n="home.sections.films"'));
    const css = read('src/pages/home/home.css');
    assert.match(css, /prefers-reduced-motion: reduce/);

    console.log('Home page audit fix tests passed');
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
