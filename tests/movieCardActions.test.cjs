// Film menu quick actions: one shared handler for every page that has them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { installPopovers } = require('./helpers/popover.cjs');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.CustomEvent = dom.window.CustomEvent;
installPopovers(window);
const kept = {};
global.chrome = {
    runtime: { getURL: p => `chrome-extension://test/${p}` },
    storage: { local: { get: async key => ({ [key]: structuredClone(kept[key]) }), set: async values => void Object.assign(kept, structuredClone(values)) } }
};
const { filmTitles, filmUrl, formatDecimal, genreNames, profileUrl } = require('../src/shared/utils/Utils.js');
const toasts = [];
// The last toast's button, as the user would press it.
let toastAction = null;
global.Utils = {
    filmTitles,
    filmUrl,
    formatDecimal,
    genreNames,
    profileUrl,
    extractKinopoiskId: value => value?.kinopoiskId || value?.movie?.kinopoiskId || null,
    normalizeRatingComment: value => value || '',
    showToast: (message, type, duration, { actionLabel = '', onAction = null } = {}) => {
        toasts.push([message, type, ...(actionLabel ? [actionLabel] : [])]);
        toastAction = onAction;
        return { dismiss() {} };
    }
};
window.i18n = { get: key => key };
window.navigation = {};

const { MovieCard } = require('../src/shared/components/MovieCard.js');
global.MovieCard = MovieCard;
global.TMDBService = require('../src/shared/services/TMDBService.js');
const { MovieCardActions } = require('../src/shared/components/MovieCardActions.js');
const FavoriteService = global.FavoriteService = require('../src/shared/services/FavoriteService.js');
global.localStorage = new JSDOM('', { url: 'https://extension.test' }).window.localStorage;

const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); };
const quietly = async work => {
    const { error, warn } = console;
    console.error = console.warn = () => {};
    try { return await work(); } finally { Object.assign(console, { error, warn }); }
};
const ACTIONS = ['toggle-favorite', 'toggle-watching', 'toggle-watched', 'toggle-watchlist'];
const UNDO = 'confirm_dialog.undo';

/** The account's collections, as the database has them; `gate` holds a read. */
const stored = { collections: [], reads: 0, gate: null, writes: [], fail: false };
global.CollectionService = class {
    async getCollections() {
        stored.reads += 1;
        const now = structuredClone(stored.collections);
        if (stored.gate) await stored.gate;
        if (stored.fail) throw new Error('offline');
        return now;
    }
    async addMovieToCollection(id, movieId) { await this.write('add', id, movieId); }
    async removeMovieFromCollection(id, movieId) { await this.write('remove', id, movieId); }
    async write(...args) {
        stored.writes.push(args);
        if (stored.fail) throw new Error('offline');
    }
};

/** A card with its menu open. */
function makeCard(status = null, { favorite = false } = {}) {
    document.body.innerHTML = '';
    const card = MovieCard.create({
        movie: { kinopoiskId: 101, name: 'Film' },
        isFavorite: favorite,
        isWatching: status === 'watching',
        isWatched: status === 'watched',
        isInWatchlist: status === 'plan_to_watch'
    });
    document.body.append(card);
    openMenu(card);
    return card;
}
const openMenu = card => card.querySelector('.mc-menu-btn').click();

/** FavoriteService with one stored record; `fail` and `limit` can change between presses. */
function makeService({ stored = null, fail = false, limit = false } = {}) {
    const service = Object.assign(new FavoriteService({ db: null, getVisitor: async () => service.visitor }),
        { visitor: user, calls: [], reads: [], stored, fail, limit, gate: null });
    const write = (name, change) => async (uid, film, ...args) => {
        service.calls.push([name, film?.movieId || film, ...args]);
        if (service.gate) await service.gate;
        if (service.fail) throw new Error('offline');
        const previous = service.stored;
        const next = change({ status: null, isFavorite: false, ...previous, ...(typeof film === 'object' ? { film } : {}) }, ...args);
        service.stored = next.status || next.isFavorite ? next : null;
        return { bookmark: service.stored, previous };
    };
    return Object.assign(service, {
        /** Holds the writes until the returned function is called. */
        hold() {
            let open;
            service.gate = new Promise(resolve => { open = resolve; });
            return () => { service.gate = null; open(); };
        },
        isFavoritesLimitReached: async () => service.limit,
        setStatus: write('status', (record, status) => ({ ...record, status })),
        clearStatus: write('clear', (record, status) => ({ ...record, status: record.status === status ? null : record.status })),
        setFavorite: write('heart', (record, isFavorite) => ({ ...record, isFavorite })),
        async restoreBookmark(uid, movieId, previous) {
            service.calls.push(['restore', movieId]);
            if (service.fail) throw new Error('offline');
            service.stored = previous;
            return { bookmark: previous };
        },
        async getBookmark(uid, movieId) {
            service.reads.push(movieId);
            if (service.fail) throw new Error('offline');
            return service.stored;
        }
    });
}

const activeStates = card => ACTIONS.map(action => {
    const button = card.querySelector(`[data-action="${action}"]`);
    return [...button.attributes].find(attr => attr.name.startsWith('data-is-')).value;
});
const button = (card, action) => card.querySelector(`[data-action="${action}"]`);
const user = { uid: 'user-a' };
const movie = { kinopoiskId: 101, name: 'Film' };
const handler = (service, options = {}) => {
    toasts.length = 0;
    toastAction = null;
    return new MovieCardActions({ getUser: () => user, getMovie: () => movie, favoriteService: service, ...options });
};

(async () => {
    // The rendered menu and the repaint agree, and the card reports its status.
    {
        const card = makeCard('watching');
        assert.deepEqual(MovieCard.bookmarkOf(card), { status: 'watching', isFavorite: false });
        assert.deepEqual(activeStates(card), ['false', 'true', 'false', 'false']);
        assert.equal(button(card, 'toggle-watching').getAttribute('style'), null, 'the look of a chosen item is in movie-card.css');
        MovieCard.setBookmark(card, { status: 'watched', isFavorite: true });
        assert.deepEqual(activeStates(card), ['true', 'false', 'true', 'false'], 'one status at a time, the heart beside it');
        assert.deepEqual(MovieCard.bookmarkOf(card), { status: 'watched', isFavorite: true });
        assert.equal(button(card, 'toggle-favorite').querySelector('.mc-menu-item-text').textContent, 'movie_card.remove_favorite');
        const iconNames = () => ['favorite', 'watching', 'watched', 'watchlist']
            .map(status => button(card, `toggle-${status}`).querySelector('svg').dataset.icon);
        assert.deepEqual(iconNames(), ['HEART_FILLED', 'EYE', 'WATCHED_FILLED', 'BOOKMARK'], 'the active status and the heart are drawn solid');
        MovieCard.setBookmark(card);
        assert.deepEqual(iconNames(), ['HEART', 'EYE', 'WATCHED', 'BOOKMARK'], 'no status, no solid icon');
        assert.deepEqual(MovieCard.bookmarkOf(card), { status: null, isFavorite: false });
    }

    // Bookmarks draws its own cards, knows the state of every film and loads no MovieCard.
    {
        const service = makeService({ stored: { status: 'watching', isFavorite: false } });
        const changes = [];
        const actions = handler(service, {
            getStatus: () => 'watching', getFavorite: () => false, onChange: (...change) => changes.push(change.slice(0, 2))
        });
        document.body.innerHTML = '';
        delete global.MovieCard;
        try {
            await actions.toggle(101, 'toggle-watched');
        } finally {
            global.MovieCard = MovieCard;
        }
        assert.deepEqual(changes, [[101, { status: 'watched', isFavorite: false }]]);
        assert.equal(service.stored.status, 'watched');
    }

    // Guests get a toast that opens the sign-in; nothing is written.
    {
        const card = makeCard();
        const service = makeService();
        const opened = [];
        window.navigation.showAuthModal = mode => opened.push(mode);
        const actions = handler(service, { getUser: () => null });
        assert.equal(actions.handle(button(card, 'toggle-favorite')), true);
        await settle();
        assert.deepEqual(service.calls, []);
        assert.deepEqual(activeStates(card), ['false', 'false', 'false', 'false']);
        assert.deepEqual(toasts, [['movie_card.toast.sign_in', 'warning', 'navbar.sign_in']]);
        toastAction();
        assert.deepEqual(opened, ['login']);
    }

    // Pressed before the saved sign-in was restored: the change waits for it. One that is not restored is
    // a failure, not a guest.
    {
        const card = makeCard();
        const service = makeService();
        let signedIn = null;
        let restore;
        global.firebaseManager = { getVisitor: () => new Promise((resolve, reject) => { restore = { resolve, reject }; }) };
        const actions = handler(service, { getUser: () => signedIn });
        const written = actions.toggle('101', 'toggle-watching', card);
        await settle();
        assert.deepEqual([toasts, service.calls], [[], []]);
        signedIn = user;
        restore.resolve(user);
        await written;
        assert.deepEqual(service.calls, [['status', 101, 'watching']]);
        assert.deepEqual(toasts, [['movie_card.toast.watching_added', 'success', UNDO]]);

        signedIn = null;
        toasts.length = 0;
        await quietly(() => {
            const refused = actions.toggle('101', 'toggle-favorite', card);
            restore.reject(new Error('The saved sign-in was not restored in time'));
            return refused;
        });
        assert.deepEqual(toasts, [['movie_card.toast.status_error', 'error']]);
        assert.equal(service.calls.length, 1);
        delete global.firebaseManager;
    }

    // Once the page knows whose sign-in the browser keeps, a press shows at once and only the write waits for Firebase.
    {
        const card = makeCard();
        const service = makeService();
        let confirm;
        service.visitor = new Promise(resolve => { confirm = resolve; });
        global.firebaseManager = { isAuthReady: false, getCurrentUser: () => null };
        MovieCardActions.savedUid = 'user-a';
        const actions = handler(service, { getUser: () => null });
        const written = actions.toggle('101', 'toggle-watching', card);
        await settle();
        assert.equal(MovieCard.bookmarkOf(card).status, 'watching');
        assert.deepEqual(toasts, [['movie_card.toast.watching_added', 'success', UNDO]]);
        assert.deepEqual([service.calls, FavoriteService.kept('user-a').length], [[], 1], 'kept for the next page, not written yet');
        confirm(user);
        await written;
        assert.deepEqual([service.calls, FavoriteService.kept('user-a')], [[['status', 101, 'watching']], []]);

        // The kept sign-in turns out to be gone: nothing is written, and the toast says so.
        toasts.length = 0;
        service.visitor = null;
        const refused = actions.toggle('101', 'toggle-favorite', card);
        await settle();
        Object.assign(global.firebaseManager, { isAuthReady: true });
        await refused;
        assert.deepEqual(toasts.at(-1), ['movie_card.toast.sign_in', 'warning', 'navbar.sign_in']);
        assert.deepEqual([service.calls.length, FavoriteService.kept('user-a'), actions.uid()], [1, [], null]);
        MovieCardActions.savedUid = null;
        delete global.firebaseManager;
    }

    // A film drawn before all its data has come: the press is answered at once, the bookmark is written with the rest.
    {
        const card = makeCard();
        const service = makeService();
        const film = Promise.withResolvers();
        const actions = handler(service, { wholeMovie: () => film.promise });
        const written = actions.toggle('101', 'toggle-watching', card);
        await settle();
        assert.deepEqual(activeStates(card), ['false', 'true', 'false', 'false']);
        assert.deepEqual(service.calls, []);
        film.resolve({ ...movie, genres: ['драма'] });
        await written;
        assert.deepEqual(service.stored.film.genres, ['драма']);
    }

    // A press is answered before the write ends, and its toast undoes it.
    {
        const card = makeCard();
        const service = makeService();
        const release = service.hold();
        const changes = [];
        const actions = handler(service, { onChange: (id, state) => changes.push([id, state.status, state.isFavorite]) });
        const written = actions.toggle('101', 'toggle-watching', card);
        assert.deepEqual(activeStates(card), ['false', 'true', 'false', 'false'], 'painted at the press');
        assert.deepEqual(toasts, [['movie_card.toast.watching_added', 'success', UNDO]]);
        assert.deepEqual(changes, [['101', 'watching', false]]);
        assert.ok(actions.pending('101'), 'the page can tell that a read of its own is older');
        release();
        await written;
        assert.deepEqual(service.calls, [['status', 101, 'watching']]);
        assert.deepEqual(service.stored.film, { kinopoiskId: 101, movieTitle: 'Film', movieId: 101 }, 'a new bookmark is made from the page\'s film data');
        assert.equal(actions.pending('101'), null);

        toastAction();
        assert.deepEqual(activeStates(card), ['false', 'false', 'false', 'false'], 'undone at once');
        await settle();
        assert.deepEqual(service.calls.at(-1), ['restore', 101]);
        assert.equal(service.stored, null);
        assert.deepEqual(toasts.at(-1), ['movie_card.toast.undone', 'success'], 'an undo offers no undo');
        assert.deepEqual(changes.at(-1), [101, null, false]);
    }

    // Until it is written, a change is kept in the browser for the next page. One undone before
    // that is not left there, and the undo puts back what the write then replaced.
    {
        const record = { movieId: 101, status: 'watching', notes: 'до 5 серии' };
        const card = makeCard('watching');
        const service = makeService({ stored: record });
        const release = service.hold();
        const actions = handler(service);
        const written = actions.toggle('101', 'toggle-watched', card);
        const kept = () => FavoriteService.kept('user-a').map(({ queue, movieId, method, value, undoes }) => [queue, movieId, method, value, Boolean(undoes)]);
        assert.deepEqual(kept(), [['bookmark:user-a:101', 101, 'setStatus', 'watched', false]], 'kept at the press');
        toastAction();
        assert.deepEqual(kept()[1], ['bookmark:user-a:101', 101, 'restoreBookmark', undefined, true]);
        release();
        await written;
        await settle();
        assert.deepEqual(service.calls.map(call => call[0]), ['status', 'restore']);
        assert.equal(service.stored, record);
        assert.deepEqual(kept(), [], 'nothing is left once it is written');

        // An undo of a change that was not written has nothing to put back.
        service.fail = true;
        await quietly(async () => {
            void actions.toggle('101', 'toggle-watched', card);
            toastAction();
            await settle();
        });
        assert.deepEqual(service.calls.map(call => call[0]), ['status', 'restore', 'status']);
        assert.deepEqual(activeStates(card), ['false', 'true', 'false', 'false']);
        assert.deepEqual(kept(), []);
    }

    // Another status replaces the shown one; the shown one goes off, and the undo brings the record back whole.
    {
        const record = { movieId: 101, status: 'watching', isFavorite: true, notes: 'до 5 серии' };
        const card = makeCard('watching', { favorite: true });
        const service = makeService({ stored: record });
        const actions = handler(service);
        await actions.toggle('101', 'toggle-watchlist', card);
        assert.deepEqual(service.calls, [['status', 101, 'plan_to_watch']]);
        assert.deepEqual(activeStates(card), ['true', 'false', 'false', 'true']);
        assert.deepEqual(toasts, [['movie_card.toast.watchlist_added', 'success', UNDO]]);
        await actions.toggle('101', 'toggle-watchlist', card);
        assert.deepEqual(service.calls.at(-1), ['clear', 101, 'plan_to_watch']);
        assert.deepEqual(activeStates(card), ['true', 'false', 'false', 'false'], 'the heart does not depend on the status');
        assert.equal(service.stored.isFavorite, true);
        toastAction();
        await settle();
        assert.deepEqual([service.stored.status, service.stored.notes], ['plan_to_watch', 'до 5 серии']);
        assert.deepEqual(activeStates(card), ['true', 'false', 'false', 'true']);
    }

    // The heart goes on and off by itself; a film without a status gets none.
    {
        const card = makeCard();
        const service = makeService();
        const changes = [];
        const actions = handler(service, { onChange: (id, state) => changes.push({ ...state }) });
        await actions.toggle('101', 'toggle-favorite', card);
        assert.deepEqual(service.calls, [['heart', 101, true]]);
        assert.deepEqual(activeStates(card), ['true', 'false', 'false', 'false']);
        assert.deepEqual(toasts, [['movie_card.toast.favorite_added', 'success', UNDO]]);
        await actions.toggle('101', 'toggle-favorite', card);
        assert.equal(service.stored, null);
        assert.deepEqual(changes, [{ status: null, isFavorite: true }, { status: null, isFavorite: false }]);
    }

    // The page's own record wins over a stale card.
    {
        const card = makeCard('watching');
        const service = makeService();
        const actions = handler(service, { getStatus: () => null, getFavorite: () => false });
        await actions.toggle('101', 'toggle-watching', card);
        assert.deepEqual(service.calls, [['status', 101, 'watching']], 'getStatus says there is no bookmark yet');
    }

    // Quick presses: every one shows at once, the writes of a film follow one another.
    {
        const card = makeCard();
        const service = makeService();
        const release = service.hold();
        const actions = handler(service);
        const first = actions.toggle('101', 'toggle-watching', card);
        const second = actions.toggle('101', 'toggle-watched', card);
        const third = actions.toggle('101', 'toggle-favorite', card);
        await settle();
        assert.deepEqual(activeStates(card), ['true', 'false', 'true', 'false']);
        assert.equal(service.calls.length, 1, 'the second write waits for the first');
        release();
        await Promise.all([first, second, third]);
        assert.deepEqual(service.calls.map(call => call[0]), ['status', 'status', 'heart']);
        assert.deepEqual([service.stored.status, service.stored.isFavorite], ['watched', true]);
    }

    // A failed write goes back to what is stored, keeps the change made after it, and says so.
    {
        const card = makeCard('watching');
        const service = makeService({ stored: { movieId: 101, status: 'watching', isFavorite: false } });
        const release = service.hold();
        const { gate } = service;
        service.setStatus = async () => { await gate; throw new Error('offline'); };
        const changes = [];
        const actions = handler(service, { onChange: (id, state) => changes.push([state.status, state.isFavorite]) });
        await quietly(async () => {
            const failed = actions.toggle('101', 'toggle-watched', card);
            await settle();
            const kept = actions.toggle('101', 'toggle-favorite', card);
            release();
            await Promise.all([failed, kept]);
        });
        assert.deepEqual(activeStates(card), ['true', 'true', 'false', 'false'], 'the status is back, the heart stays');
        assert.deepEqual(changes, [['watched', false], ['watched', true], ['watching', true]]);
        assert.deepEqual(toasts.at(-1), ['movie_card.toast.status_error', 'error']);
        assert.deepEqual([service.stored.status, service.stored.isFavorite], ['watching', true]);
    }

    // The account was left while a change was on its way: it is written, but the page has other buttons to show by then.
    {
        const card = makeCard();
        const service = makeService();
        const release = service.hold();
        let current = user;
        const changes = [];
        const actions = handler(service, { getUser: () => current, onChange: (id, state) => changes.push(state.status) });
        const written = actions.toggle('101', 'toggle-watchlist', card);
        await settle();
        assert.ok(actions.pending('101', card));
        const undo = toastAction;
        current = { uid: 'user-b' };
        assert.equal(actions.pending('101', card), null, 'the page may repaint the card for the new account');
        service.fail = true;
        release();
        await quietly(() => written);
        undo();
        await settle();
        assert.deepEqual(changes, ['plan_to_watch'], 'neither the failure nor the undo repaints it');
        assert.equal(service.calls.length, 1);
    }

    // Every card of the film on the page follows the press.
    {
        const card = makeCard();
        const twin = card.cloneNode(true);
        document.body.append(twin);
        await handler(makeService()).toggle('101', 'toggle-watched', card);
        assert.equal(MovieCard.bookmarkOf(twin).status, 'watched');
        openMenu(twin);
        assert.deepEqual(activeStates(twin), ['false', 'false', 'true', 'false']);
    }

    // Favorites keep their limit on every page.
    {
        const card = makeCard();
        const service = makeService({ limit: true });
        await handler(service).toggle('101', 'toggle-favorite', card);
        assert.deepEqual(service.calls, []);
        assert.equal(MovieCard.bookmarkOf(card).isFavorite, false, 'the heart is taken back');
        assert.deepEqual(toasts.at(-1), ['movie_card.toast.favorites_limit', 'warning']);
    }

    // Without film data the bookmark takes the title the card shows.
    {
        const card = makeCard();
        const service = makeService();
        await handler(service, { getMovie: () => null }).toggle('101', 'toggle-watching', card);
        assert.equal(service.stored.film.movieTitle, 'Film');
    }

    // A menu shows what is stored now: read as it opens and already under the pointer, asked for once.
    {
        const card = makeCard('watching');
        openMenu(card); // closes it
        MovieCardActions.known = null;
        stored.collections = [{ id: 'c1', name: 'Best', movieIds: [101] }, { id: 'c2', name: 'Later', movieIds: [] }];
        stored.reads = 0;
        const service = makeService({ stored: { movieId: 101, status: 'watched', isFavorite: true } });
        const shown = [];
        const page = document.createElement('main');
        page.append(card);
        document.body.append(page);
        handler(service, { onChange: (id, state) => shown.push([id, state.status]) }).bind(page);
        const inCollections = () => [...card.querySelectorAll('[data-action="toggle-collection"]')].map(item => item.getAttribute('aria-checked'));

        const point = () => card.querySelector('.mc-menu-icon').dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        point();
        await settle();
        assert.deepEqual([service.reads, stored.reads], [[101], 1], 'the pointer on ⋮ starts both reads');
        assert.deepEqual(MovieCard.bookmarkOf(card), { status: 'watched', isFavorite: true });
        assert.deepEqual(shown, [[101, 'watched']], 'the page hears of it');
        point();
        openMenu(card);
        assert.deepEqual(activeStates(card), ['true', 'false', 'true', 'false'], 'drawn with what was read');
        assert.deepEqual(inCollections(), ['true', 'false']);
        await settle();
        assert.deepEqual([service.reads.length, stored.reads], [1, 1], 'nothing is read twice in a row');

        // The next opening after a while reads again; a failed read leaves the menu as it is.
        openMenu(card);
        const { FRESH_MS } = MovieCardActions;
        MovieCardActions.FRESH_MS = -1;
        service.stored = null;
        stored.collections[1].movieIds.push(101);
        openMenu(card);
        assert.equal(card.querySelector('.mc-menu-btn').getAttribute('aria-busy'), 'true');
        await settle();
        assert.deepEqual(activeStates(card), ['false', 'false', 'false', 'false']);
        assert.deepEqual(inCollections(), ['true', 'true']);
        openMenu(card);
        service.fail = stored.fail = true;
        await quietly(async () => {
            openMenu(card);
            await settle();
        });
        assert.deepEqual(inCollections(), ['true', 'true']);
        assert.equal(card.querySelector('.mc-menu-btn').hasAttribute('aria-busy'), false);
        MovieCardActions.FRESH_MS = FRESH_MS;
        stored.fail = false;
    }

    // This browser's copy of the collections is in the menu before the database answers, and follows the answer.
    {
        const key = 'collections_cache_user-a';
        kept[key] = { collections: [{ id: 'c1', name: 'Best', movieIds: [101] }], timestamp: 1 };
        stored.collections = [{ id: 'c1', name: 'Best', movieIds: [101] }, { id: 'c2', name: 'Later', movieIds: [] }];
        MovieCardActions.known = null;
        let answer;
        stored.gate = new Promise(resolve => { answer = resolve; });
        const card = makeCard();
        openMenu(card); // closes it
        const page = document.createElement('main');
        page.append(card);
        document.body.append(page);
        handler(makeService()).bind(page);
        const names = () => [...card.querySelectorAll('[data-action="toggle-collection"] .mc-menu-item-text')].map(item => item.textContent);
        card.querySelector('.mc-menu-icon').dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        await settle();
        openMenu(card);
        assert.deepEqual(names(), ['Best'], 'the rows are there as the menu opens');
        stored.gate = null;
        answer();
        await settle();
        assert.deepEqual([names(), kept[key].collections.length], [['Best', 'Later'], 2]);
        delete kept[key];
        openMenu(card);
    }

    // Collections: shown at once, undone from the toast, rolled back on failure; one list for every menu of the page.
    {
        MovieCardActions.known = null;
        stored.collections = [{ id: 'c1', name: 'Подборка', movieIds: [] }];
        const page = document.createElement('main');
        const draw = () => {
            const card = makeCard();
            document.body.append(page);
            page.replaceChildren(card);
            return card;
        };
        const service = makeService();
        const actions = handler(service).bind(page);
        const card = draw();
        const checked = root => root.querySelector('[data-action="toggle-collection"]').getAttribute('aria-checked');
        const holdReads = () => {
            let open;
            stored.gate = new Promise(resolve => { open = resolve; });
            return () => { stored.gate = null; open(); };
        };
        openMenu(card);
        openMenu(card);
        await settle();
        assert.equal(checked(card), 'false');

        // A read that started before the press is older than it.
        MovieCardActions.known.readAt = 0;
        const answer = holdReads();
        void actions.readCollections();
        assert.equal(actions.handle(card.querySelector('[data-action="toggle-collection"]')), true);
        assert.equal(checked(card), 'true', 'checked at the press');
        answer();
        await settle();
        assert.equal(checked(card), 'true');
        assert.deepEqual(stored.writes, [['add', 'c1', 101]]);
        assert.deepEqual(toasts, [['movie_card.toast.collection_added', 'success', UNDO]]);

        const undo = toastAction;
        const other = draw();
        openMenu(other);
        openMenu(other);
        assert.equal(checked(other), 'true', 'the next menu knows it at once');
        undo();
        assert.equal(checked(other), 'false');
        await settle();
        assert.deepEqual(stored.writes.at(-1), ['remove', 'c1', 101]);
        assert.deepEqual(toasts.at(-1), ['movie_card.toast.undone', 'success']);
        assert.deepEqual(FavoriteService.kept('user-a'), [], 'nothing is left once it is written');

        stored.fail = true;
        await quietly(() => actions.toggleCollection(other, 'c1'));
        assert.equal(checked(other), 'false', 'rolled back');
        assert.deepEqual(toasts.at(-1), ['movie_card.toast.collection_error', 'error']);
        stored.fail = false;

        // A film drawn without a number: marked at once, looked up for the write.
        const unnumbered = draw();
        unnumbered.dataset.movieId = '';
        Object.assign(actions.options, { getItem: () => ({ tmdbId: 7 }), resolveMovie: async () => ({ kinopoiskId: 707 }) });
        openMenu(unnumbered);
        openMenu(unnumbered);
        const added = actions.toggleCollection(unnumbered, 'c1');
        assert.equal(checked(unnumbered), 'true');
        await added;
        assert.deepEqual([stored.writes.at(-1), unnumbered.dataset.movieId], [['add', 'c1', 707], '707']);

        // The next account does not see them.
        actions.options.getUser = () => ({ uid: 'user-b' });
        assert.deepEqual(actions.collections().list, []);
        MovieCardActions.known = null;
        stored.collections = [];
    }

    // bind(): clicks (mouse or Enter/Space on the item) run quick actions; other actions pass.
    {
        const card = makeCard();
        const service = makeService();
        handler(service).bind(document.body);
        const passed = [];
        document.addEventListener('click', event => passed.push(event.target.closest('[data-action]')?.getAttribute('data-action')));
        button(card, 'toggle-watched').click();
        await settle();
        assert.deepEqual(service.calls.map(call => call[0]), ['status']);
        assert.deepEqual(passed, [], 'a handled quick action stops there');
        assert.equal(MovieCardActions.handles('edit-rating'), false);
        assert.equal(MovieCardActions.handles('toggle-collection'), true);
    }

    // Home and the catalogue draw cards without bookmarks and Kinopoisk IDs: both are read when a menu opens.
    {
        window.MovieCardActions = MovieCardActions;
        new Function('window', 'document', 'Utils', read('src/pages/home/HomeRenderer.js'))(window, document, global.Utils);
        const { HomeRenderer } = window;
        const draw = (options = {}) => {
            const service = makeService({ stored: options.stored || null, fail: options.offline });
            window.firebaseManager = { getCurrentUser: () => (options.guest ? null : user) };
            const resolved = [];
            const renderer = new HomeRenderer({
                resolveMovie: async item => {
                    resolved.push(item.tmdbId);
                    if (options.searchFailed) return { failed: true };
                    return options.unknown ? null : { kinopoiskId: 101 };
                }
            });
            renderer.getCardActions().options.favoriteService = service;
            document.body.innerHTML = '<div id="grid"></div>';
            const grid = document.getElementById('grid');
            const card = renderer.createMovieCard({ tmdbId: 7, isTmdbOnly: true, name: 'Film', year: 2020, mediaType: 'tv', type: 'tv', kpRating: 7.1, imdbRating: 8.2 });
            grid.append(card);
            renderer.bindCardMenus(grid);
            toasts.length = 0;
            toastAction = null;
            return { card, service, resolved };
        };
        const fresh = draw();
        assert.equal(fresh.card.querySelectorAll('.mc-badge').length, 1, 'one score in the corner');
        assert.ok(fresh.card.querySelector('.mc-badge-kp'), 'Kinopoisk comes first');
        assert.deepEqual(fresh.service.reads, [], 'nothing is read for a closed menu');
        openMenu(fresh.card);
        assert.equal(fresh.card.querySelector('.mc-menu-btn').getAttribute('aria-busy'), 'true');
        await settle();
        assert.equal(fresh.card.querySelector('.mc-menu-btn').hasAttribute('aria-busy'), false);
        assert.deepEqual([fresh.resolved, fresh.service.reads, fresh.card.dataset.movieId], [[7], [101], '101']);
        button(fresh.card, 'toggle-watchlist').click();
        await settle();
        const { film, status } = fresh.service.stored;
        assert.deepEqual([film.movieId, film.movieTitle, film.type, film.kpRating, status], [101, 'Film', 'tv-series', 7.1, 'plan_to_watch']);
        assert.equal(fresh.service.reads.length, 1, 'the action uses what the open menu read');

        const known = draw({ stored: { status: 'watching', isFavorite: true } });
        openMenu(known.card);
        await settle();
        assert.deepEqual(activeStates(known.card), ['true', 'true', 'false', 'false'], 'the menu shows the stored bookmark');

        // Pressed before the film was looked up: shown at once, saved once it is known, and
        // the bookmark read by the opened menu does not paint over it.
        const early = draw();
        openMenu(early.card);
        button(early.card, 'toggle-watchlist').click();
        assert.deepEqual(activeStates(early.card), ['false', 'false', 'false', 'true']);
        await settle();
        assert.deepEqual(activeStates(early.card), ['false', 'false', 'false', 'true']);
        assert.deepEqual(early.service.calls, [['status', 101, 'plan_to_watch']]);

        for (const [options, toast] of [
            [{ guest: true }, ['movie_card.toast.sign_in', 'warning', 'navbar.sign_in']],
            [{ unknown: true }, ['movie_card.toast.not_found', 'error', 'movie_card.open_film']],
            [{ searchFailed: true }, ['movie_card.toast.search_failed', 'error']],
            [{ offline: true }, ['movie_card.toast.status_error', 'error']]
        ]) {
            const { card, service } = draw(options);
            await quietly(async () => {
                openMenu(card);
                await settle();
                button(card, 'toggle-watched').click();
                await settle();
            });
            assert.deepEqual(toasts.at(-1), toast);
            assert.deepEqual([activeStates(card), service.stored], [['false', 'false', 'false', 'false'], null], 'nothing stays marked');
        }

        // A film with no single match opens on the page that asks which one is meant.
        global.Utils.filmUrl = film => `#${film.tmdbId}-${film.title}-${film.mediaType}`;
        const { card } = draw({ unknown: true });
        openMenu(card);
        button(card, 'toggle-watched').click();
        await settle();
        toastAction();
        assert.equal(window.location.hash, '#7-Film-tv');
        global.Utils.filmUrl = filmUrl;

        // One score: IMDb stands in only when Kinopoisk has none, and nothing when neither has one.
        const badges = ratings => {
            const drawn = draw().card;
            delete drawn.dataset.kpRating;
            delete drawn.dataset.imdbRating;
            MovieCard.updateCompactRatings(drawn, ratings);
            return [...drawn.querySelectorAll('.mc-badge')].map(badge => badge.className.replace('mc-badge ', ''));
        };
        assert.deepEqual(badges({ imdbRating: 8, kpState: 'unavailable' }), ['mc-badge-imdb']);
        assert.deepEqual(badges({ kpState: 'pending', imdbState: 'pending', showUnavailable: false }), ['mc-badge-loading']);
        assert.deepEqual(badges({ status: 'no-ratings', kpState: 'unavailable', imdbState: 'unavailable' }), []);

        for (const page of ['home', 'catalog']) {
            const html = read(`src/pages/${page}/${page}.html`);
            const actions = html.indexOf('shared/components/MovieCardActions.js');
            assert.ok(actions > html.indexOf('shared/components/MovieCard.js') && actions < html.indexOf('HomeRenderer.js'), `${page}.html loads the handler before the renderer`);
        }
    }

    // A card given to the mascot goes to «Буду смотреть»; a film with a status, even one the card does not show, keeps it.
    {
        const drop = async (service, options) => {
            // A new body: the handlers bound to the old one would answer too.
            document.body.replaceWith(document.createElement('body'));
            const card = makeCard();
            handler(service, options).bind(document.body);
            card.dispatchEvent(new window.CustomEvent('mc-drop', { bubbles: true }));
            await settle();
        };
        const fresh = makeService();
        await drop(fresh);
        assert.deepEqual(fresh.calls, [['status', 101, 'plan_to_watch']]);
        assert.deepEqual(toasts, [['movie_card.toast.watchlist_added', 'success', UNDO]]);
        const seen = makeService({ stored: { status: 'watched', isFavorite: false } });
        await drop(seen);
        assert.deepEqual(seen.calls, []);
        assert.deepEqual(toasts, [['movie_card.toast.watched_already', 'info']]);
        const guest = makeService();
        await drop(guest, { getUser: () => null });
        assert.deepEqual([guest.calls, toasts[0][0]], [[], 'movie_card.toast.sign_in']);
    }

    // The pages use this handler and keep no copies of it.
    {
        for (const page of ['search', 'ratings', 'bookmarks', 'movie-details', 'person-details', 'home']) {
            const source = read(`src/pages/${page}/${page}.js`);
            const html = read(`src/pages/${page}/${page}.html`);
            assert.match(source, /new MovieCardActions\(/, `${page} uses the shared handler`);
            for (const copy of ['toggleFavorite(', 'handleWatchingToggle(', 'handleWatchedToggle(', 'handleWatchlistToggle(',
                'handleToggleCollection(', 'handleToggleAction(', 'handleStatusChange(', 'runStatusAction(', 'refreshCardButtons(']) {
                assert.ok(!source.includes(copy), `${page} keeps no copy: ${copy}`);
            }
            const shared = html.indexOf('shared/components/MovieCardActions.js');
            assert.ok(shared > 0, `${page}.html loads the handler`);
            // Bookmarks draws its own cards and loads no MovieCard.
            if (page !== 'bookmarks') assert.ok(shared > html.indexOf('shared/components/MovieCard.js'), `${page}.html loads the handler after MovieCard`);
            assert.ok(shared < html.indexOf(`src="${page}.js"`), `${page}.html loads the handler before the page`);
        }
        // Its menu reads the bookmark and the collections itself.
        for (const page of ['search', 'ratings', 'bookmarks', 'movie-details', 'person-details', 'home', 'catalog', 'studio']) {
            const html = read(`src/pages/${page}/${page}.html`);
            for (const service of ['FavoriteService', 'CollectionService']) {
                assert.ok(html.includes(`shared/services/${service}.js`), `${page}.html loads ${service}`);
            }
        }
    }

    // Toast texts exist in both languages.
    {
        const { locales } = await import('../src/shared/i18n/locales.js');
        const keys = Object.keys(locales.en.movie_card.toast).sort();
        assert.deepEqual(Object.keys(locales.ru.movie_card.toast).sort(), keys);
        const used = new Set(['sign_in', 'favorites_limit', 'status_error', 'not_found', 'search_failed', 'undone',
            'collection_added', 'collection_removed', 'collection_error']);
        for (const prefix of Object.values(MovieCardActions.TOAST_PREFIX)) {
            used.add(`${prefix}_added`);
            used.add(`${prefix}_removed`);
        }
        for (const status of Object.values(MovieCardActions.STATUS_BY_ACTION)) used.add(`${MovieCardActions.TOAST_PREFIX[status]}_already`);
        assert.deepEqual([...used].sort(), keys, 'every toast key is used and none is missing');
        for (const key of ['rated_to_watched', 'collection_error']) {
            assert.ok(locales.en.bookmarks.toast[key] && locales.ru.bookmarks.toast[key], `bookmarks.toast.${key}`);
        }
        assert.ok(locales.en.movie_card.open_film && locales.ru.movie_card.open_film);
    }

    console.log('Movie card quick actions passed: one shared handler on every page; the press shows at once and can be undone, writes of a film follow one another, a failed one goes back, the heart stands apart from the status, guests are led to the sign-in; favorites limit, collections and locales.');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
