/**
 * Regression coverage for the second Home page audit: TMDB timeouts,
 * bookmark read failures, Continue watching order/progress, community pools,
 * poster sizes, TMDB id namespaces, trending anime, browser-locale default,
 * modifier clicks, single tab stop per card, and detached-card cleanup.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const rootDir = path.resolve(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(rootDir, relativePath), 'utf8');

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

function loadClassicScript(relativePath, className, sandbox) {
    const context = vm.createContext(sandbox);
    vm.runInContext(`${read(relativePath)}\n;globalThis.__exported = ${className};`, context);
    return context.__exported;
}

async function run() {
    // TMDB requests time out and still honour the caller's abort signal.
    const TMDBService = require('../src/shared/services/TMDBService.js');
    const tmdb = new TMDBService();
    tmdb.requestTimeoutMs = 20;
    const timed = tmdb._withRequestTimeout({});
    assert.equal(timed.signal.aborted, false);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(timed.signal.aborted, true, 'stalled TMDB requests are aborted');
    tmdb.requestTimeoutMs = 10000;
    const external = new AbortController();
    const linked = tmdb._withRequestTimeout({ signal: external.signal });
    external.abort();
    assert.equal(linked.signal.aborted, true, 'caller aborts propagate');

    // Movie and TV ids are separate namespaces; trending TV no longer feeds
    // Anime (it surfaced year-round long-runners such as One Piece).
    global.chrome = { storage: { local: createStorage() } };
    const HomeCacheService = require('../src/shared/services/HomeCacheService.js');
    const item = (id, section, overrides = {}) => ({
        tmdbId: id,
        name: `Title ${section} ${id}`,
        year: 2026,
        releaseDate: '2026-01-01',
        voteCount: 500,
        posterUrl: `https://image.tmdb.org/t/p/w342/${section}${id}.jpg`,
        section,
        ...overrides
    });
    const range = (start, section, count, overrides) => Array.from({ length: count }, (_, index) => item(start + index, section, overrides));
    const fakeTmdb = {
        isConfigured: () => true,
        getTrendingMovies: async (window, page) => page === 1 ? range(100, 'featured', 10, { mediaType: 'movie' }) : [],
        getNowPlayingMovies: async page => page === 1 ? range(200, 'films', 12, { mediaType: 'movie' }) : [],
        getTrendingTvShows: async page => page === 1
            ? [item(9001, 'anime', { name: 'One Piece', mediaType: 'tv', year: 1999 }), ...range(200, 'series', 12, { mediaType: 'tv' })]
            : [],
        getFreshAnimation: async page => page === 1 ? range(400, 'cartoons', 12, { mediaType: 'movie' }) : [],
        getFreshAnime: async page => page === 1 ? range(500, 'anime', 12, { mediaType: 'tv' }) : [],
        getFreshMovies: async () => []
    };
    const home = new HomeCacheService(null, {}, fakeTmdb);
    home.isCandidateForSection = (candidate, section) => section === 'featured' || candidate.section === section;
    const discovery = await home.refreshTmdbOnlyDiscoveryData();
    assert.equal(discovery.series.length, 12, 'TV ids equal to film ids are not treated as duplicates');
    assert.ok(discovery.series.some(card => card.tmdbId === 200));
    assert.ok(discovery.films.some(card => card.tmdbId === 200));
    assert.ok(!discovery.anime.some(card => card.tmdbId === 9001), 'trending TV does not feed Anime');

    // «Продолжить просмотр»: the last playback first, then the last change of the bookmark.
    const sandbox = {
        console,
        chrome: { storage: { local: createStorage({ watching_progress_2: { season: 2, episode: 5, updatedAt: Date.now() } }) } },
        window: {},
        ProgressService: require('../src/shared/services/ProgressService.js').ProgressService
    };
    sandbox.window = sandbox;
    const HomeDataController = loadClassicScript('src/pages/home/HomeDataController.js', 'HomeDataController', sandbox);
    const frames = [];
    const controller = new HomeDataController({
        getFavoriteService: () => ({}),
        getMovieCacheService: () => ({
            getMoviesByAvgRating: async () => ({ movies: [{ id: 'single', avgRating: 10, ratingsCount: 1 }] }),
            getMostRatedMovies: async () => [{ id: 'crowd', avgRating: 9.1, ratingsCount: 80 }],
            async getLocalCachedMovies(ids) {
                frames.push([...ids]);
                return { 1: { backdropUrl: 'https://image.tmdb.org/t/p/w1280/a.jpg', movieLength: 120 } };
            }
        }),
        getHomeCacheService: () => ({}),
        getKinopoiskService: () => ({})
    });
    const bookmarks = [
        { movieId: 1, status: 'watching', type: 'movie', createdAt: 3000 },
        { movieId: 2, status: 'watching', type: 'tv-series', createdAt: 1000 },
        { movieId: 3, status: 'watching', type: 'movie', createdAt: 2000 }
    ];
    const personal = await controller.getPersonalRows('user-1', bookmarks);
    assert.deepEqual(Array.from(personal.watching, entry => entry.movieId), [2, 1, 3], 'latest playback first');
    assert.equal(personal.watching[0].watchProgress.episode, 5);
    assert.deepEqual(frames, [], 'the row does not wait for the whole films');
    assert.equal(await controller.findArtwork('user-1', personal.watching), true, 'a frame was found: the row is drawn again');
    const framed = await controller.getPersonalRows('user-1', bookmarks);
    assert.equal(framed.watching[1].movieLength, 120, 'the frame and the length come from the kept film');
    assert.equal(await controller.findArtwork('user-1', framed.watching), false);
    assert.deepEqual(frames, [['2', '1', '3']], 'every film is looked up once for the page');
    // The next visit has the frame at once and looks only for the films that have none.
    const nextVisit = new HomeDataController(controller.firebaseManager);
    sandbox.FavoriteService = { readCopy: async () => null };
    nextVisit.ratingService = { readKeptRatings: async () => null };
    await nextVisit.readPerson('user-1');
    const returned = await nextVisit.getPersonalRows('user-1', bookmarks);
    assert.equal(returned.watching[1].backdropUrl, 'https://image.tmdb.org/t/p/w1280/a.jpg');
    assert.equal(await nextVisit.findArtwork('user-1', returned.watching), false);
    assert.deepEqual(frames.at(-1), ['2', '3']);
    // A day later the kept frames are read once more.
    nextVisit.artwork = { ...nextVisit.artwork, readAt: Date.now() - 25 * 60 * 60 * 1000, asked: new Set() };
    assert.equal(await nextVisit.findArtwork('user-1', returned.watching), false, 'the same frame draws nothing');
    assert.deepEqual(frames.at(-1), ['2', '1', '3']);
    assert.equal((await controller.getCommunityTop())[0].id, 'crowd', 'most-rated pool reaches Community picks');

    // Renderer: progress labels format by type.
    const rendererSandbox = {
        console,
        window: {},
        chrome: { runtime: { getURL: value => value } },
        MovieCard: { create: () => ({}) }
    };
    rendererSandbox.window = rendererSandbox;
    const HomeRenderer = loadClassicScript('src/pages/home/HomeRenderer.js', 'HomeRenderer', rendererSandbox);
    const renderer = new HomeRenderer();
    assert.equal(renderer.formatWatchProgress({ season: 2, episode: 5 }, 'tv-series'), '2 сезон, 5 серия');
    assert.equal(renderer.formatWatchProgress({ timestamp: 3725 }, 'movie'), 'Остановились на 1:02:05');
    assert.equal(renderer.formatWatchProgress({ timestamp: 0 }, 'movie'), '');
    // A frame that does not load gives way to the poster, also when the row is drawn again.
    const { JSDOM } = require('jsdom');
    const { document } = new JSDOM('<div id="card"><div class="mc-poster-container"><img class="mc-poster" src="https://posters.test/1.jpg"></div></div>').window;
    rendererSandbox.document = document;
    const wide = document.getElementById('card');
    const shown = () => wide.querySelector('.home-watch-art').getAttribute('src');
    renderer.patchWatchArtwork(wide, { backdropUrl: 'https://image.tmdb.org/t/p/original/frame.jpg' });
    assert.equal(shown(), 'https://image.tmdb.org/t/p/w780/frame.jpg');
    wide.querySelector('.home-watch-art').dispatchEvent(new document.defaultView.Event('error'));
    assert.equal(shown(), 'https://posters.test/1.jpg');
    renderer.patchWatchArtwork(wide, { backdropUrl: 'https://image.tmdb.org/t/p/original/frame.jpg' });
    assert.equal(shown(), 'https://posters.test/1.jpg');
    assert.ok(wide.querySelector('.home-watch-frame--poster'));
    renderer.patchWatchArtwork(wide, { backdropUrl: 'https://image.tmdb.org/t/p/original/another.jpg' });
    assert.equal(shown(), 'https://image.tmdb.org/t/p/w780/another.jpg', 'another frame is tried');

    // Locale defaults to the browser language when nothing is saved.
    global.chrome = {
        storage: { sync: { get: async () => ({}) } },
        i18n: { getUILanguage: () => 'ru-RU' }
    };
    const { I18n } = await import(pathToFileURL(path.join(rootDir, 'src/shared/i18n/I18n.js')).href);
    const ruI18n = new I18n();
    await ruI18n.init();
    assert.equal(ruI18n.currentLocale, 'ru');
    global.chrome.i18n.getUILanguage = () => 'de-DE';
    const deI18n = new I18n();
    await deI18n.init();
    assert.equal(deI18n.currentLocale, 'en');
    global.chrome.storage.sync.get = async () => ({ language: 'en' });
    global.chrome.i18n.getUILanguage = () => 'ru';
    const savedI18n = new I18n();
    await savedI18n.init();
    assert.equal(savedI18n.currentLocale, 'en', 'a saved choice wins');

    // The language a page paints with before storage can answer.
    const stored = new Map();
    global.localStorage = {
        getItem: key => (stored.has(key) ? stored.get(key) : null),
        setItem: (key, value) => stored.set(key, value),
        removeItem: key => stored.delete(key)
    };
    const storageListeners = [];
    global.chrome.storage.onChanged = { addListener: listener => storageListeners.push(listener) };
    const languageChange = (newValue, area = 'sync') => storageListeners.forEach(listener => listener({ language: { newValue } }, area));
    const restored = () => {
        const page = new I18n();
        page.restoreLanguage();
        return page.currentLocale;
    };
    assert.equal(restored(), 'ru', 'without a copy it follows the browser');
    const copying = new I18n();
    await copying.init();
    await copying.init();
    assert.equal(storageListeners.length, 1, 'init can run more than once');
    assert.equal(restored(), 'en', 'init keeps the saved language');
    languageChange('ru', 'local');
    assert.equal(restored(), 'en', 'only the synced setting counts');
    languageChange('ru');
    global.chrome.i18n.getUILanguage = () => 'en';
    assert.equal(restored(), 'ru', 'a language saved anywhere is the next one painted');
    languageChange('xx');
    assert.equal(restored(), 'en', 'an unknown language is not kept');
    languageChange('ru');
    languageChange(undefined);
    assert.equal(restored(), 'en', 'a removed setting removes the copy');
    global.chrome.storage.sync.get = async () => ({});
    languageChange('ru');
    await new I18n().init();
    assert.equal(restored(), 'en', 'no saved language leaves no copy to outlive it');
    global.localStorage = {
        getItem: () => { throw new Error('blocked'); },
        setItem: () => { throw new Error('blocked'); },
        removeItem: () => { throw new Error('blocked'); }
    };
    assert.equal(restored(), 'en', 'blocked storage falls back to the browser');
    const blocked = new I18n();
    global.chrome.storage.sync.get = async () => ({ language: 'ru' });
    await blocked.init();
    assert.equal(blocked.currentLocale, 'ru', 'blocked storage does not cost the saved language');
    delete global.localStorage;
    delete global.chrome.storage.onChanged;

    // Detached cards are released from the ratings observer.
    const MovieRatingsEnrichmentService = require('../src/shared/services/MovieRatingsEnrichmentService.js');
    const enricher = new MovieRatingsEnrichmentService({ trace: false });
    const unobserved = [];
    enricher.observer = { unobserve: card => unobserved.push(card) };
    const detached = { isConnected: false };
    const attached = { isConnected: true };
    enricher.trackedCards.add(detached);
    enricher.trackedCards.add(attached);
    enricher.pendingCards.add(detached);
    enricher.releaseDetachedCards();
    assert.equal(enricher.trackedCards.has(detached), false);
    assert.equal(enricher.pendingCards.has(detached), false);
    assert.equal(enricher.trackedCards.has(attached), true);
    assert.deepEqual(unobserved, [detached]);

    // Source contracts for DOM-bound behaviour.
    const movieCard = read('src/shared/components/MovieCard.js');
    assert.match(movieCard, /class="mc-poster-container \$\{isLoading \? 'mc-skeleton' : ''\}" tabindex="-1"/);
    assert.ok(!movieCard.includes('aria-label="Рейтинги"'));
    assert.equal(new MovieRatingsEnrichmentService().traceEnabled, false, 'traces of every card are only for whoever asks');
    const cardCss = read('src/shared/styles/movie-card.css');
    const searchPoster = cardCss.slice(cardCss.indexOf('.mc-variant-search .mc-poster-container {'));
    assert.ok(!searchPoster.slice(0, 400).includes('#121214'), 'poster placeholder follows the theme');

    console.log('Home page audit round 2 tests passed');
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
