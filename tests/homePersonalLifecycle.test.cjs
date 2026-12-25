/**
 * Home's personal parts: what this browser keeps of the saved account is on the page before Firebase
 * confirms the sign-in, the database completes it, and a change of the account, of another tab or of the
 * language is drawn in place. The renderer's own rules (keyed cards, focus, ratings kept on a card) follow.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const offline = () => Promise.reject(Object.assign(new Error('offline'), { code: 'unavailable' }));
const NUMBERS = { totalRatings: 2, averageRating: 8, watchingCount: 1 };
function movie(id, title = `Movie ${id}`) {
    return {
        id: `favorite-${id}`, movieId: id, createdAt: 100000 - id,
        movie: { kinopoiskId: id, name: title, year: 2026, type: 'movie',
            posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg` }
    };
}
const watching = (id, title) => ({ ...movie(id, title), status: 'watching' });
const planned = (id, title) => ({ ...movie(id, title), status: 'plan_to_watch' });
const rating = (uid, movieId, score, seconds = movieId) => ({
    id: `${uid}_${movieId}`, userId: uid, movieId, rating: score, createdAt: { __ts: [seconds, 0] }, updatedAt: { __ts: [seconds, 0] }
});
function personal(uid, watching = [movie(1), movie(2)], watchlist = [movie(3)]) {
    return {
        isAuthenticated: true, userId: uid, hasContent: watching.length + watchlist.length > 0,
        watching, watchlist, watchingTotal: watching.length, watchlistTotal: watchlist.length
    };
}

/**
 * Only the outside is controlled: the browser's storage, the database (`server`, with `hold` to delay or
 * fail one kind of read) and Firebase's answer about the sign-in. Cards, enrichment, services, renderer,
 * data controller and the page are the real source.
 */
function harness({ saved = null, visitor = Promise.resolve(saved && { uid: saved }) } = {}) {
    const dom = new JSDOM(read('src/pages/home/home.html'), { url: 'https://home.test/' });
    const { window } = dom;
    const { document } = window;
    const store = {};
    const observers = [];
    const storageListeners = new Set();
    const timers = new Map();
    let timerId = 0;
    const announce = changes => storageListeners.forEach(listener => listener(changes, 'local'));
    const storage = {
        // The rating enrichment asks with a callback.
        async get(keys, callback) {
            const found = structuredClone(Object.fromEntries([].concat(keys).filter(key => key in store).map(key => [key, store[key]])));
            callback?.(found);
            return found;
        },
        getKeys: async () => Object.keys(store),
        async set(values, callback) {
            const plain = JSON.parse(JSON.stringify(values));
            Object.assign(store, plain);
            callback?.();
            announce(Object.fromEntries(Object.entries(plain).map(([key, newValue]) => [key, { newValue: structuredClone(newValue) }])));
        },
        async remove(keys, callback) {
            for (const key of [].concat(keys)) delete store[key];
            callback?.();
            announce(Object.fromEntries([].concat(keys).map(key => [key, {}])));
        }
    };
    const server = { bookmarks: {}, ratings: {}, community: [], hold: {}, asked: [] };
    const answer = async (kind, uid, value) => {
        server.asked.push(`${kind} ${uid}`);
        await server.hold[kind]?.(uid);
        return structuredClone(value());
    };
    class ControlledIntersectionObserver {
        constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this); }
        observe(target) { this.targets.add(target); }
        unobserve(target) { this.targets.delete(target); }
        disconnect() { this.targets.clear(); }
        emit(target, isIntersecting) { this.callback([{ target, isIntersecting }]); }
    }
    const firebaseManager = {
        savedUserId: async () => saved,
        getVisitor: () => visitor,
        getCurrentUser: () => null,
        // A database behind the light reads and the SDK's one.
        db: { collection: () => {
            let uid;
            const query = {
                where(field, operator, value) { uid ??= value; return query; },
                async get() {
                    const list = await answer('bookmarks', uid, () => server.bookmarks[uid] || []);
                    return { forEach: draw => list.forEach(({ id, ...data }) => draw({ id, data: () => data })) };
                }
            };
            return query;
        } },
        countDocuments(collection, where) {
            const [{ value: uid }, { value: status } = {}] = [].concat(where);
            return answer('counts', uid, () => (status
                ? (server.bookmarks[uid] || []).filter(item => item.status === status)
                : server.ratings[uid] || []).length).catch(() => null);
        },
        async queryFields(collection, { where: [[, , uid], since] }) {
            const rows = await answer('ratings', uid, () => server.ratings[uid] || []);
            const text = value => new Date(value.__ts[0] * 1000).toISOString();
            return { next: null, rows: rows.map(row => ({ ...row, createdAt: text(row.createdAt), updatedAt: text(row.updatedAt) }))
                .filter(row => !since || (since[0] === 'updatedAt' && new Date(row.updatedAt) >= since[2])) };
        },
        getFavoriteService: () => (firebaseManager.favorites ||= new context.FavoriteService(firebaseManager)),
        getRatingService: () => (firebaseManager.ratings ||= new context.RatingService(firebaseManager)),
        getKinopoiskService: () => ({}),
        getHomeCacheService: () => ({ getDiscoveryData: async () => ({ data: {} }) }),
        getMovieCacheService: () => ({
            getMoviesByAvgRating: async () => ({ movies: await answer('community', '', () => server.community) }),
            getMostRatedMovies: async () => answer('community', '', () => []),
            getLocalCachedMovies: async () => ({})
        })
    };
    window.i18n = { get: key => key, currentLocale: 'ru' };
    window.firebaseManager = firebaseManager;
    const context = vm.createContext({
        ProgressService: require('../src/shared/services/ProgressService.js').ProgressService,
        window, document, HTMLElement: window.HTMLElement, MutationObserver: window.MutationObserver, localStorage: window.localStorage,
        navigator: { locks: navigator.locks }, structuredClone,
        console: { log() {}, info() {}, warn() {}, error() {} },
        firebase: { firestore: { Timestamp: class Timestamp {
            constructor(seconds, nanoseconds) { Object.assign(this, { seconds, nanoseconds }); }
            static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), 0); }
            toMillis() { return this.seconds * 1000; }
        } } },
        chrome: {
            storage: { local: storage, onChanged: { addListener: listener => storageListeners.add(listener) } },
            runtime: { getURL: value => `https://home.test/${value}` }
        },
        IntersectionObserver: ControlledIntersectionObserver,
        setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
        clearTimeout: id => timers.delete(id),
        Utils: {
            createPageStateManager: () => ({ showContent() {}, showError(error) { throw error; } }),
            keepPlace: () => ({}),
            filmUrl: film => `https://home.test/film?movieId=${film.movieId}`,
            extractKinopoiskId: item => Number(item?.kinopoiskId || item?.movieId) || null,
            posterHtml: require('../src/shared/utils/Utils.js').posterHtml,
            genreNames: require('../src/shared/utils/Utils.js').genreNames,
            filmTitles: require('../src/shared/utils/Utils.js').filmTitles,
            formatDecimal: require('../src/shared/utils/Utils.js').formatDecimal
        },
        TMDBService: require('../src/shared/services/TMDBService.js')
    });
    for (const [file, name] of [
        ['src/shared/components/MovieCard.js', 'MovieCard'],
        ['src/shared/services/FavoriteService.js', 'FavoriteService'],
        ['src/shared/services/RatingService.js', 'RatingService'],
        ['src/shared/services/MovieRatingsEnrichmentService.js', 'MovieRatingsEnrichmentService'],
        ['src/pages/home/HomeDataController.js', 'HomeDataController'],
        ['src/pages/home/HomeRenderer.js', 'HomeRenderer']
    ]) vm.runInContext(`${read(file)}\nglobalThis.${name} = ${name};`, context, { filename: file });
    const homeCode = read('src/pages/home/home.js');
    const bootstrap = homeCode.lastIndexOf("document.addEventListener('DOMContentLoaded'");
    assert.ok(bootstrap >= 0, 'Home bootstrap must remain separately identifiable');
    vm.runInContext(`${homeCode.slice(0, bootstrap)}\nglobalThis.HomePage = HomePage;`, context, { filename: 'home.js' });
    const page = new context.HomePage();
    const element = id => document.getElementById(id);
    const cards = (id = 'personal-tier') => Array.from(element(id)?.querySelectorAll('.movie-card-component') || []);
    const card = id => element('personal-tier').querySelector(`.movie-card-component[data-movie-id="${id}"]`);
    const mutations = (container, callback) => {
        const observer = new window.MutationObserver(() => {});
        observer.observe(container, { subtree: true, childList: true, attributes: true, characterData: true });
        callback();
        const records = observer.takeRecords();
        observer.disconnect();
        return records;
    };
    return {
        dom, document, context, page, element, cards, card, mutations, store, storage, observers, server,
        /** The film IDs of a row, «watching» or «watchlist»; null when the row is not there. */
        row: name => element(`home-${name}-grid`) && cards(`home-${name}-grid`).map(node => Number(node.dataset.movieId)),
        numbers: () => Array.from(document.querySelectorAll('.home-stats-line strong'), node => node.textContent.trim()),
        community: () => Array.from(document.querySelectorAll('#home-community-grid .home-list__item'), node => Number(new URL(node.href).searchParams.get('movieId'))),
        reads: kind => server.asked.filter(line => line.startsWith(kind)).length,
        /** What the browser keeps of an account after a visit: the server's lists as they are now. */
        keep(uid, timestamp = Date.now()) {
            const { bookmarks, ratings } = structuredClone({ bookmarks: server.bookmarks, ratings: server.ratings });
            store[`bookmarks_cache_${uid}`] = { bookmarks: bookmarks[uid] || [], timestamp };
            const syncedAt = 1000 * Math.max(1, ...(ratings[uid] || []).map(item => item.updatedAt.__ts[0]));
            store[`profile_cache_ratings_${uid}`] = { v: 1, syncedAt, savedAt: timestamp, ratings: ratings[uid] || [] };
        },
        /** Lets everything that can go on do so: storage, locks, answers and the page's short timers. */
        async settle() {
            for (let turn = 0; turn < 24; turn += 1) {
                await flush();
                for (const [id, { fn, delay }] of [...timers]) if (delay <= 16 && timers.delete(id)) fn();
            }
        },
        locale(value) {
            window.i18n.currentLocale = value;
            window.i18n.get = key => `${value}:${key}`;
        },
        signIn(uid) {
            visitor = Promise.resolve(uid && { uid });
            window.dispatchEvent(new window.CustomEvent('authStateChanged', { detail: { isAuthenticated: Boolean(uid), user: uid && { uid } } }));
        },
        dispose() { page.ratingEnricher?.dispose(); window.close(); }
    };
}

async function run() {
    // What this browser keeps is the page's first frame, before Firebase answers; the same lists from the database change nothing.
    {
        const visitor = Promise.withResolvers();
        const h = harness({ saved: 'a', visitor: visitor.promise });
        h.server.bookmarks.a = [watching(1), watching(2), planned(3)];
        h.server.ratings.a = [rating('a', 1, 7), rating('a', 5, 9)];
        h.keep('a');
        h.store.home_community_top_v2 = { timestamp: Date.now(), movies: [movie(9)] };
        let shown = null;
        h.page.page.showContent = () => { shown = [h.row('watching'), h.row('watchlist'), h.numbers(), h.community()]; };
        const started = h.page.init();
        await h.settle();
        assert.deepEqual(shown, [[1, 2], [3], ['2', '8,0', '2'], [9]], 'the page is revealed complete');
        assert.equal(h.reads('bookmarks'), 0, 'private lists wait for the sign-in');
        const nodes = h.cards();
        const records = h.mutations(h.element('personal-tier'), () => {});
        visitor.resolve({ uid: 'a' });
        await started;
        await h.settle();
        assert.equal(h.reads('counts a') > 1, true, 'the database confirms the copy by its numbers');
        assert.equal(h.reads('bookmarks'), 0);
        assert.deepEqual(h.cards(), nodes);
        assert.equal(records.length, 0);
        h.dispose();
    }

    // Changed on another computer: the numbers disagree, the lists are read, and only what changed is drawn.
    {
        const h = harness({ saved: 'a' });
        h.server.bookmarks.a = [watching(1), planned(3)];
        h.keep('a');
        h.server.bookmarks.a = [watching(1), watching(4), planned(3)];
        h.server.ratings.a = [rating('a', 8, 6)];
        await h.page.init();
        const first = h.card(1);
        await h.settle();
        assert.deepEqual([h.row('watching'), h.row('watchlist'), h.numbers()], [[1, 4], [3], ['1', '6,0', '2']]);
        assert.equal(h.card(1), first);
        h.dispose();
    }

    // The first visit: every part holds its place and fills it when its own answer comes.
    {
        const held = { bookmarks: Promise.withResolvers(), community: Promise.withResolvers() };
        const h = harness({ saved: 'a' });
        h.server.hold = { bookmarks: () => held.bookmarks.promise, community: () => held.community.promise };
        h.server.bookmarks.a = [watching(4)];
        h.server.ratings.a = [rating('a', 8, 6)];
        h.server.community = [{ ...movie(9), avgRating: 9, ratingsCount: 3 }];
        void h.page.init();
        await h.settle();
        assert.equal(h.element('personal-tier').getAttribute('aria-busy'), 'true');
        assert.ok(h.element('home-watching-grid').querySelector('.home-skeleton-card') && h.element('home-watchlist-grid').querySelector('.home-skeleton-card'));
        assert.equal(h.element('homeSignInBtn'), null);
        assert.equal(h.document.querySelectorAll('.home-list__skeleton').length, 5);
        assert.equal(h.element('home-community-grid').getAttribute('aria-busy'), 'true');
        assert.deepEqual(h.numbers(), ['1', '6,0', '—'], 'a number that is not known is not a zero');
        held.bookmarks.resolve();
        await h.settle();
        assert.deepEqual([h.row('watching'), h.row('watchlist'), h.numbers()], [[4], null, ['1', '6,0', '1']]);
        assert.equal(h.document.querySelectorAll('.home-list__skeleton').length, 5, 'one answer does not end the wait for another');
        held.community.resolve();
        await h.settle();
        assert.deepEqual([h.community(), h.element('home-community-grid').getAttribute('aria-busy')], [[9], 'false']);
        assert.deepEqual(Object.keys(h.store.bookmarks_cache_a), ['bookmarks', 'timestamp'], 'the next visit has them');
        h.dispose();
    }

    // Nothing in the lists yet: a way to begin, and the community keeps its place while it loads.
    {
        const community = Promise.withResolvers();
        const h = harness({ saved: 'a' });
        h.server.hold.community = () => community.promise;
        void h.page.init();
        await h.settle();
        assert.ok(h.element('personal-tier').querySelector('.home-cta-card a[href*="catalog"]'));
        assert.equal(h.element('dashboard-section').hidden, false);
        assert.equal(h.document.querySelectorAll('.home-list__skeleton').length, 5);
        community.resolve();
        await h.settle();
        assert.equal(h.document.querySelector('.home-community-empty').textContent.trim(), 'Пока нет оцененных фильмов');
        h.dispose();
    }

    // The saved sign-in turns out to be over: what the browser kept leaves the page, the place stays.
    {
        const visitor = Promise.withResolvers();
        const h = harness({ saved: 'a', visitor: visitor.promise });
        h.server.bookmarks.a = [watching(40, 'Private A')];
        h.server.ratings.a = [rating('a', 1, 7)];
        h.keep('a');
        const started = h.page.init();
        await h.settle();
        assert.deepEqual(h.row('watching'), [40]);
        visitor.resolve(null);
        await started;
        await h.settle();
        assert.equal(h.cards().length, 0);
        assert.ok(h.element('homeSignInBtn'));
        assert.equal(h.element('dashboard-section').hidden, true, 'a guest has no numbers');
        assert.equal(h.reads('bookmarks'), 0);
        h.dispose();
    }

    // No answer about the sign-in, or a silent database: the kept lists stay; with none kept the row says so.
    {
        const h = harness({ saved: 'a', visitor: offline() });
        h.server.bookmarks.a = [watching(40)];
        h.keep('a');
        await h.page.init();
        await h.settle();
        assert.deepEqual(h.row('watching'), [40]);
        assert.equal(h.document.querySelector('[role="alert"]'), null);
        h.dispose();

        const empty = harness({ saved: 'a' });
        empty.server.hold = { bookmarks: offline, ratings: offline, community: offline };
        await empty.page.init();
        await empty.settle();
        const banner = () => empty.element('personal-tier').querySelector('[role="alert"]');
        assert.ok(banner());
        assert.equal(empty.document.querySelector('.home-community-empty span').textContent, 'Не удалось загрузить выбор сообщества');
        assert.deepEqual(empty.numbers(), ['—', '—', '—']);
        empty.server.hold = {};
        empty.server.bookmarks.a = [watching(6)];
        empty.server.community = [{ ...movie(9), avgRating: 9, ratingsCount: 3 }];
        empty.element('home-community-grid').querySelector('[data-retry]').click();
        await empty.settle();
        assert.deepEqual([empty.row('watching'), empty.community(), empty.numbers()[2], banner()], [[6], [9], '1', null], 'one press asks for all of it');
        empty.dispose();
    }

    // A sign-in confirmed late, after its deadline: what failed without it is asked again.
    {
        const h = harness({ saved: 'a', visitor: offline() });
        h.server.bookmarks.a = [watching(6)];
        await h.page.init();
        await h.settle();
        assert.ok(h.element('personal-tier').querySelector('[role="alert"]'));
        h.signIn('a');
        await h.settle();
        assert.deepEqual(h.row('watching'), [6]);
        h.dispose();
    }

    // Nobody saved: the invitation holds its place unseen until Firebase says who is there, so Films cannot move.
    {
        const visitor = Promise.withResolvers();
        const h = harness({ visitor: visitor.promise });
        const started = h.page.init();
        await h.settle();
        const held = h.element('personal-tier').querySelector('.home-cta-card');
        assert.ok(held?.classList.contains('home-cta-card--reserved'), 'the place is taken before the page is revealed');
        assert.equal(h.element('homeSignInBtn'), null, 'nobody is offered to sign in yet');
        visitor.resolve(null);
        await started;
        const card = h.element('personal-tier').querySelector('.home-cta-card');
        assert.equal(card.classList.contains('home-cta-card--reserved'), false);
        let opened = 0;
        h.page.handleAuthModal = () => { opened += 1; };
        h.element('homeSignInBtn').click();
        assert.equal(opened, 1, 'the revealed invitation works');

        // A sign-in replaces it, whichever tab it happened in.
        h.server.bookmarks.b = [watching(90)];
        h.signIn('b');
        await h.settle();
        assert.equal(h.element('personal-tier').querySelector('.home-cta-card'), null);
        assert.deepEqual(h.row('watching'), [90]);
        h.dispose();
    }

    // Another account: nothing of the first one stays, and its late answers are dropped.
    {
        const late = Promise.withResolvers();
        const h = harness({ saved: 'a' });
        h.server.hold.bookmarks = uid => uid === 'a' && late.promise;
        h.server.bookmarks = { a: [watching(10, 'Private A'), watching(11)], b: [watching(20)] };
        h.server.ratings = { a: [rating('a', 1, 9), rating('a', 2, 9)], b: [rating('b', 1, 4)] };
        h.keep('a');
        h.store.bookmarks_cache_a.bookmarks.pop();
        void h.page.init();
        await h.settle();
        assert.deepEqual([h.row('watching'), h.numbers()], [[10], ['2', '9,0', '1']]);
        h.signIn('b');
        await h.settle();
        assert.deepEqual([h.row('watching'), h.numbers()], [[20], ['1', '4,0', '1']]);
        late.resolve();
        await h.settle();
        assert.deepEqual([h.row('watching'), h.numbers()], [[20], ['1', '4,0', '1']]);
        assert.ok(!h.element('personal-tier').textContent.includes('Private A'));
        h.signIn(null);
        await h.settle();
        assert.equal(h.cards().length, 0);
        assert.ok(h.element('homeSignInBtn'));
        h.dispose();
    }

    // A bookmark, a score or a position changed on another page is drawn here without reading the database.
    {
        const h = harness({ saved: 'a' });
        h.server.bookmarks.a = [watching(1), watching(2), planned(3)];
        h.server.ratings.a = [rating('a', 1, 7)];
        h.keep('a');
        await h.page.init();
        await h.settle();
        const asked = h.server.asked.length;
        const first = h.card(1);
        const { FavoriteService } = h.context;
        await FavoriteService.changeCopy('bookmarks', 'a', list => [planned(7), ...list.filter(item => item.movieId !== 3)]);
        await h.context.window.firebaseManager.getRatingService().changeKeptRating('a', { id: 'a_7', movieId: 7, rating: 9 });
        await h.storage.set({ watching_progress_2: { timestamp: 3725, updatedAt: Date.now() } });
        await h.settle();
        assert.deepEqual([h.row('watching'), h.row('watchlist'), h.numbers()], [[2, 1], [7], ['2', '8,0', '2']]);
        assert.equal(h.card(1), first);
        assert.equal(h.card(2).querySelector('.mc-meta-subtitle').textContent, 'Остановились на 1:02:05');
        assert.equal(h.server.asked.length, asked);

        // Nobody can say what changed: the copy is emptied and the list is read.
        h.server.bookmarks.a = [watching(8)];
        await FavoriteService.changeCopy('bookmarks', 'a', () => null);
        await h.settle();
        assert.deepEqual([h.row('watching'), h.row('watchlist')], [[8], null]);
        assert.ok(h.reads('bookmarks') > 0);
        h.dispose();
    }

    // «Продолжить просмотр» holds fourteen films, the last played first; its number counts all of them.
    {
        const h = harness({ saved: 'a' });
        h.server.bookmarks.a = [...Array.from({ length: 17 }, (_, index) => watching(index + 100)), ...Array.from({ length: 16 }, (_, index) => planned(index + 200))];
        h.keep('a');
        h.store.watching_progress_116 = { season: 1, episode: 2, updatedAt: Date.now() };
        await h.page.init();
        assert.equal(h.row('watching').length, 14);
        assert.equal(h.row('watching')[0], 116);
        assert.equal(h.row('watchlist').length, 14);
        assert.deepEqual(Array.from(h.document.querySelectorAll('#personal-tier .section-header__count'), node => node.textContent), ['17', '16']);
        h.dispose();
    }

    // Another language: the headers change in place, held or filled, and no card is lost.
    {
        const bookmarks = Promise.withResolvers();
        const h = harness({ saved: 'a' });
        h.server.hold.bookmarks = () => bookmarks.promise;
        h.server.bookmarks.a = [watching(1), planned(3)];
        void h.page.init();
        await h.settle();
        const nodesOf = selector => Array.from(h.element('personal-tier').querySelectorAll(selector));
        const held = ['.home-section', '.home-skeleton-card', '.section-header__count'].map(selector => [selector, nodesOf(selector)]);
        h.locale('en');
        h.page.handleLocaleChange('en');
        await h.settle();
        for (const [selector, nodes] of held) assert.deepEqual(nodesOf(selector), nodes, selector);
        assert.deepEqual(nodesOf('h2').map(node => node.textContent), ['en:home.continue_watching', 'en:home.watchlist']);
        assert.equal(h.element('community-title').textContent, 'en:home.dashboard.community');
        bookmarks.resolve();
        await h.settle();
        assert.deepEqual([h.row('watching'), h.row('watchlist')], [[1], [3]]);
        assert.equal(h.document.documentElement.lang, 'en');
        h.dispose();
    }

    // The bookmark's own film ID wins over an older one inside it, and no rating of the other film is shown.
    {
        const h = harness();
        const bookmark = {
            id: 'user_412366', movieId: 412366, kinopoiskId: 178720,
            kpRating: 7.5, imdbRating: 7.6, movieTitle: 'Хранилище 13',
            posterPath: 'https://avatars.mds.yandex.net/get-kinopoisk-image/warehouse.jpg',
            releaseYear: 2009,
            movie: {
                movieId: 178720, kinopoiskId: 178720, tmdbId: 550,
                name: 'Хранилище 13', year: 2009, type: 'tv-series',
                posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/warehouse.jpg',
                kpRating: 8.7, imdbRating: 8.9, isTmdbOnly: true
            }
        };
        h.page.renderer.renderPersonalTier(personal('a', [bookmark], []), h.element('personal-tier'));
        const card = h.card(412366);
        assert.ok(card, 'The personal card is keyed by the bookmark ID');
        assert.equal(card.dataset.movieId, '412366');
        assert.equal(card.dataset.isTmdbOnly, undefined, 'A saved bookmark ID bypasses TMDB remapping');
        assert.equal(card.dataset.kpRating, '7.5', 'Conflicting nested provider ratings are not shown');
        assert.equal(card.dataset.imdbRating, '7.6');
        const detailsLink = card.querySelector('[data-action="view-details"]');
        assert.match(detailsLink.href, /movieId=412366/);
        assert.doesNotMatch(detailsLink.href, /movieId=178720/);

        const enricher = h.page.ratingEnricher;
        h.store.movie_card_ratings_v4 = {
            'kp:412366': {
                kpId: 178720, kpRating: 8.7, imdbRating: 8.9,
                status: 'resolved', kpState: 'available', imdbState: 'available',
                expiresAt: Date.now() + 60_000, updatedAt: Date.now() - 1_000
            }
        };
        enricher.resolveIdentityDedup = async candidate => ({ ...candidate, searchFailed: true });
        enricher.enqueueCards([card]);
        await enricher.flushPendingCards();
        assert.equal(card.dataset.movieId, '412366', 'Rating enrichment cannot replace the bookmark identity');
        assert.notEqual(card.dataset.kpRating, '8.7');
        assert.notEqual(card.dataset.imdbRating, '8.9');
        assert.notEqual(h.store.movie_card_ratings_v4['kp:412366']?.kpId, 178720,
            'A mismatched per-card rating record is discarded from storage');
        h.dispose();
    }

    // Skeleton mirrors the two actual sections, including real headers/count placeholders.
    {
        const h = harness();
        h.page.renderer.renderPersonalSkeleton(h.element('personal-tier'));
        assert.equal(h.element('personal-tier').getAttribute('aria-busy'), 'true');
        assert.equal(h.element('personal-tier').querySelectorAll('.section-header h2').length, 2);
        const counts = h.element('personal-tier').querySelectorAll('.section-header__count');
        assert.equal(counts.length, 2, 'Both headers reserve their count-badge space');
        for (const count of counts) assert.notEqual(count.textContent.trim(), '0', 'Loading must not claim a zero total');
        assert.ok(h.element('home-watching-grid').querySelector('.home-skeleton-card'));
        assert.ok(h.element('home-watchlist-grid').querySelector('.home-skeleton-card'));
        h.dispose();
    }

    // The dashboard is one frame that fills: rows hold the height of the community's picks, and equal answers write nothing.
    {
        const h = harness();
        const { renderer } = h.page;
        const section = h.element('dashboard-section');
        const draw = data => renderer.renderDashboard({ isAuthenticated: true, stats: { totalRatings: '—', averageRating: '—', watchingCount: '—' }, communityTop: null, ...data }, section);
        draw();
        assert.equal(section.hidden, false);
        assert.equal(section.querySelectorAll('.home-stats-line__part').length, 3);
        assert.equal(section.querySelectorAll('.home-list__skeleton').length, 5);
        assert.deepEqual(h.numbers(), ['—', '—', '—'], 'nothing is claimed while it loads');
        const list = h.element('home-community-grid');
        draw({ stats: NUMBERS, communityTop: [movie(9)] });
        assert.equal(h.element('home-community-grid'), list);
        assert.deepEqual([h.community(), h.numbers()], [[9], ['2', '8,0', '1']]);
        const link = list.querySelector('a');
        const records = h.mutations(section, () => draw({ stats: { ...NUMBERS }, communityTop: [movie(9)] }));
        assert.equal(records.length, 0);
        draw({ stats: { ...NUMBERS, totalRatings: 3 }, communityTop: [movie(9)] });
        assert.equal(list.querySelector('a'), link, 'a new number leaves the list alone');
        renderer.renderDashboard({ isAuthenticated: false }, section);
        assert.equal(section.hidden, true);
        h.dispose();
    }

    // The real observer sees both lists after all sections are attached; Community rows open the film.
    {
        const h = harness();
        h.page.renderer.renderPersonalTier(personal('a'), h.element('personal-tier'));
        assert.equal(h.cards().length, 3);
        for (const card of h.cards()) {
            assert.equal(card.isConnected, true);
            assert.equal(h.page.ratingEnricher.trackedCards.has(card), true, 'Rendering the second list must not release cards in the first');
            assert.equal(h.observers.some(observer => observer.targets.has(card)), true);
        }
        h.page.renderer.renderDashboard({ isAuthenticated: true, stats: NUMBERS, communityTop: [movie(9)] }, h.element('dashboard-section'));
        const rows = h.element('dashboard-section').querySelectorAll('#home-community-grid .home-list__item');
        assert.equal(rows.length, 1);
        assert.equal(rows[0].href, 'https://home.test/film?movieId=9', 'a community row is a link to its film');
        h.dispose();
    }

    // Guest, empty and error states refresh their localized copy while equal locale renders stay unchanged.
    for (const { data, selector, key } of [
        { data: { isAuthenticated: false }, selector: '.home-cta-text h2', key: 'home.cta.title' },
        { data: personal('a', [], []), selector: '.home-cta-text p', key: 'home.empty_personal' },
        { data: personal('a', [], []), selector: '.home-cta-text h2', key: 'home.empty_personal_title' },
        { data: { isAuthenticated: true, userId: 'a', loadFailed: true }, selector: '.banner--danger p', key: 'home.personal_error' }
    ]) {
        const h = harness();
        h.page.renderer.renderPersonalTier(data, h.element('personal-tier'));
        const oldText = h.element('personal-tier').querySelector(selector).textContent;
        h.locale('en');
        h.page.renderer.renderPersonalTier(data, h.element('personal-tier'));
        assert.equal(h.element('personal-tier').querySelector(selector).textContent, `en:${key}`);
        assert.notEqual(h.element('personal-tier').querySelector(selector).textContent, oldText);
        const records = h.mutations(h.element('personal-tier'), () => {
            h.page.renderer.renderPersonalTier(structuredClone(data), h.element('personal-tier'));
        });
        assert.equal(records.length, 0, 'Localized non-content state avoids writes when text is unchanged');
        h.dispose();
    }

    // Identical keyed data performs no DOM writes; totals change only their badge.
    {
        const h = harness();
        const data = personal('a');
        h.page.renderer.renderPersonalTier(data, h.element('personal-tier'));
        const initial = h.cards();
        const records = h.mutations(h.element('personal-tier'), () => {
            h.page.renderer.renderPersonalTier(structuredClone(data), h.element('personal-tier'));
        });
        assert.equal(records.length, 0, 'Unchanged payload must not rewrite even attributes or text');
        assert.deepEqual(h.cards(), initial);
        const count = h.element('home-watching-grid').closest('.home-section').querySelector('.section-header__count');
        const countRecords = h.mutations(h.element('personal-tier'), () => {
            h.page.renderer.renderPersonalTier({ ...data, watchingTotal: 21 }, h.element('personal-tier'));
        });
        assert.equal(count.textContent, '21');
        assert.ok(countRecords.length > 0);
        assert.ok(countRecords.every(record => record.target === count || count.contains(record.target)), 'Changing totals must only mutate their badge');
        assert.deepEqual(h.cards(), initial);
        h.dispose();
    }

    // Reordering preserves focused nodes and a settled provider rating; a changed peer is isolated.
    {
        const h = harness();
        const data = personal('a');
        h.page.renderer.renderPersonalTier(data, h.element('personal-tier'));
        const first = h.card(1);
        const second = h.card(2);
        const watchlist = h.card(3);
        h.page.ratingEnricher.applyRatings(first, { kpId: 1, kpRating: 8.7, imdbRating: 8.1, status: 'resolved' });
        const ratings = first.querySelector('.mc-badges-overlay');
        assert.ok(ratings, 'Real MovieCard has a provider rating overlay');
        const ratingMarkup = ratings.innerHTML;
        const focused = first.querySelector('a[href]');
        focused.focus();
        h.page.renderer.renderPersonalTier({ ...data, watching: [data.watching[1], data.watching[0]] }, h.element('personal-tier'));
        assert.deepEqual(Array.from(h.element('home-watching-grid').children), [second, first]);
        assert.equal(h.document.activeElement, focused, 'Moving a keyed card must retain keyboard focus');
        assert.equal(h.card(3), watchlist);
        assert.equal(ratings.innerHTML, ratingMarkup);
        const updated = { ...data, watching: [movie(2, 'Changed peer'), data.watching[0]] };
        h.page.renderer.renderPersonalTier(updated, h.element('personal-tier'));
        assert.equal(h.card(1), first);
        assert.equal(h.card(3), watchlist);
        assert.ok(h.card(2).textContent.includes('Changed peer'));
        assert.equal(ratings.innerHTML, ratingMarkup, 'Peer updates must not erase enriched provider ratings');
        assert.equal(first.dataset.ratingsState, 'ready');
        h.dispose();
    }

    // Identity, not matching seed ratings, controls whether an enriched overlay
    // and its parent KP ID can move to a replacement personal card.
    {
        const h = harness();
        const renderer = h.page.renderer;
        const previousItem = { movie: {
            kinopoiskId: 178720, tmdbId: 3000, name: 'Warehouse 13', year: 2009,
            mediaType: 'tv-series', kpRating: 0, imdbRating: 0
        } };
        const previousNode = renderer.createMovieCard(previousItem);
        previousNode.dataset.ratingsState = 'ready';
        previousNode.dataset.movieId = '178720';
        const previousOverlay = previousNode.querySelector('.mc-badges-overlay');
        const entry = { node: previousNode, data: renderer.getMovieCardData(previousItem) };
        const conflictingItem = { movie: {
            ...previousItem.movie, kinopoiskId: 178721
        } };
        const conflictingNode = renderer.createMovieCard(conflictingItem);
        renderer.preservePersonalEnrichment(entry, conflictingNode, renderer.getMovieCardData(conflictingItem));
        assert.notEqual(conflictingNode.querySelector('.mc-badges-overlay'), previousOverlay,
            'A different KP identity must not inherit old ratings or parent ID');
        assert.notEqual(conflictingNode.dataset.movieId, '178720');

        const matchingItem = { movie: { ...previousItem.movie, name: 'Хранилище 13' } };
        const matchingNode = renderer.createMovieCard(matchingItem);
        renderer.preservePersonalEnrichment(entry, matchingNode, renderer.getMovieCardData(matchingItem));
        assert.equal(matchingNode.querySelector('.mc-badges-overlay'), previousOverlay,
            'The same canonical KP identity can retain its already-rendered badges');
        h.dispose();
    }

    // A background refresh keeps every card that did not change, with its ratings and poster.
    {
        const h = harness();
        const renderer = h.page.renderer;
        const item = (tmdbId, title = `Title ${tmdbId}`) => ({
            tmdbId, isTmdbOnly: true, name: title, year: 2026, type: 'movie', mediaType: 'movie',
            posterUrl: `https://image.tmdb.org/t/p/w342/${tmdbId}.jpg`
        });
        const grid = h.element('films-grid');
        const cardsOf = container => Array.from(container.children);
        const films = [item(1), item(2), { ...item(3), airingStatus: 'new' }];
        renderer.renderCategoryGrid(films, grid);
        const [first, second, third] = cardsOf(grid);
        h.page.ratingEnricher.applyRatings(first, {
            kpId: 1001, tmdbId: 1, name: 'Title 1', year: 2026, mediaType: 'movie', identityVerified: true,
            kpRating: 7.3, imdbRating: 7.6, status: 'resolved', kpState: 'available', imdbState: 'available'
        });
        assert.ok(first.querySelector('.mc-badge-kp'));

        renderer.renderCategoryGrid([item(1), item(2), { ...item(3), airingStatus: 'new' }], grid);
        assert.deepEqual(cardsOf(grid), [first, second, third], 'an unchanged refresh keeps the same nodes');
        assert.ok(first.querySelector('.mc-badge-kp'), 'and what they show');
        assert.equal(third.querySelectorAll('.home-airing-badge').length, 1, 'a kept card does not gain a second badge');

        renderer.renderCategoryGrid([item(2), item(9), item(1)], grid);
        assert.equal(cardsOf(grid)[0], second, 'a moved card is the same node');
        assert.equal(cardsOf(grid)[2], first);
        assert.notEqual(cardsOf(grid)[1], third, 'a new title gets its own card');
        assert.equal(third.isConnected, false, 'a title that left is gone');
        assert.equal(cardsOf(grid).length, 3);

        renderer.renderCategoryGrid([item(2, 'New title'), item(9), item(1)], grid);
        assert.notEqual(cardsOf(grid)[0], second, 'a card whose content changed is drawn again');

        h.locale('en');
        renderer.renderCategoryGrid([item(2, 'New title'), item(9), item(1)], grid);
        assert.notEqual(cardsOf(grid)[2], first, 'another language draws the cards again');
        h.locale('ru');

        const stage = h.element('home-hero-stage');
        const topList = h.element('home-top-list');
        const heroCards = () => Array.from(stage.querySelectorAll(':scope > .featured-card'));
        const hero = [item(21), item(22), item(23), item(24), item(25), item(26)];
        assert.equal(renderer.renderHero(hero, stage, topList, 0), true);
        assert.equal(heroCards().length, 5, 'the hero offers the top five');
        assert.equal(topList.querySelectorAll('[data-hero-select]').length, 5);
        assert.deepEqual(heroCards().map(node => node.hidden), [false, true, true, true, true], 'one film at a time');
        const [heroFirst, , heroThird] = heroCards();
        assert.equal(renderer.renderHero(hero, stage, topList, 2), false, 'an unchanged hero is not touched');
        assert.deepEqual(heroCards().map(node => node.hidden), [true, true, false, true, true]);
        assert.equal(topList.querySelector('[data-hero-select="2"]').getAttribute('aria-pressed'), 'true');

        assert.equal(renderer.renderHero([item(23), item(21), item(30)], stage, topList, 0), true);
        assert.equal(heroCards()[0], heroThird);
        assert.equal(heroCards()[1], heroFirst);
        assert.equal(heroThird.dataset.heroIndex, '0', 'a moved card knows its new place');
        assert.equal(heroThird.querySelector('.home-hero__eyebrow').textContent, renderer.heroEyebrow(0, 3));
        assert.equal(heroCards()[2].dataset.tmdbId, '30');
        h.dispose();
    }

    // Leaving the page frees the hidden Kinopoisk pages queued for its cards.
    {
        const h = harness();
        const messages = [];
        h.context.chrome.runtime.sendMessage = message => { messages.push(message); return Promise.resolve({}); };
        const previous = globalThis.chrome;
        globalThis.chrome = h.context.chrome;
        h.dom.window.dispatchEvent(new h.dom.window.PageTransitionEvent('pagehide', { persisted: false }));
        assert.equal(messages.filter(message => message.type === 'KINOPOISK_OFFSCREEN_CANCEL_SESSION').length, 1);
        globalThis.chrome = previous;
        h.dom.window.close();
    }

    console.log('Home personal parts: kept first, confirmed or replaced, failures, other tabs, language and keyed cards passed');
}

const completion = run();
module.exports = completion;
if (require.main === module) {
    // An answer that never comes would end the process quietly, as if everything had passed.
    process.exitCode = 1;
    completion.then(() => { process.exitCode = 0; }, error => console.error(error));
}
