/**
 * Bookmark rules: the status and the «Избранное» heart as two independent marks, going back to
 * the record a change replaced, the one-time moves (legacy favourites, rated titles, IDs saved
 * as text), the changes a closed page left unwritten, many films changed at once, this browser's
 * copies of the lists and «оценка → Просмотрено» after a saved rating (with its undo toast).
 * FavoriteService runs against an in-memory Firestore.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const FavoriteService = require(path.join(root, 'src/shared/services/FavoriteService.js'));
const RatingService = require(path.join(root, 'src/shared/services/RatingService.js'));
const CollectionService = require(path.join(root, 'src/shared/services/CollectionService.js'));

const STAMP = 'STAMP';
const DOCUMENT_ID = '__name__';
class Timestamp {
    constructor(seconds, nanoseconds) { Object.assign(this, { seconds, nanoseconds }); }
}
globalThis.firebase = { firestore: {
    FieldValue: {
        serverTimestamp: () => STAMP,
        arrayUnion: (...ids) => (list = []) => [...new Set([...list, ...ids])],
        arrayRemove: (...ids) => (list = []) => list.filter(id => !ids.includes(id))
    },
    FieldPath: { documentId: () => DOCUMENT_ID },
    Timestamp
} };
globalThis.localStorage = new JSDOM('', { url: 'https://extension.test' }).window.localStorage;

function makeArea(data = {}) {
    return {
        async get(keys) {
            const result = {};
            for (const key of [].concat(keys)) if (key in data) result[key] = data[key];
            return result;
        },
        async set(values) { Object.assign(data, values); },
        async remove(keys) { for (const key of [].concat(keys)) delete data[key]; }
    };
}

/** chrome.storage with `local` (one computer) and `session` (until the browser restarts). */
function makeStorage() {
    const data = {};
    const sessionData = {};
    return { data, sessionData, local: makeArea(data), session: makeArea(sessionData) };
}

const useStorage = storage => { globalThis.chrome = { storage: { local: storage.local, session: storage.session } }; };

/** FavoriteService of a page where `uid` is signed in. */
const serviceOf = (db, uid) => new FavoriteService({ db, getVisitor: async () => uid && { uid } });

/** Enough of Firestore for FavoriteService: docs, `==`/`in` queries (by document ID too), `limit` and batches. */
function makeDb(seed = {}) {
    const collections = {};
    for (const [name, docs] of Object.entries(seed)) collections[name] = new Map(Object.entries(docs).map(([id, data]) => [id, { ...data }]));
    const table = name => (collections[name] ||= new Map());
    let commits = 0;
    let offline = false;
    const snapshotOf = (name, id) => {
        const data = table(name).get(id);
        return { id, exists: Boolean(data), data: () => (data ? { ...data } : undefined), ref: docRef(name, id) };
    };
    function docRef(name, id) {
        return {
            id,
            collection: sub => collectionApi(`${name}/${id}/${sub}`),
            async get() { return snapshotOf(name, id); },
            async set(values, options) { table(name).set(id, options?.merge ? { ...(table(name).get(id) || {}), ...values } : { ...values }); },
            async update(values) {
                if (!table(name).has(id)) throw new Error(`no document ${id}`);
                const stored = table(name).get(id);
                const written = Object.entries(values).map(([key, value]) => [key, typeof value === 'function' ? value(stored[key]) : value]);
                table(name).set(id, { ...stored, ...Object.fromEntries(written) });
            },
            async delete() { table(name).delete(id); }
        };
    }
    function query(name, filters = [], max = Infinity) {
        return {
            where(field, op, value) { return query(name, [...filters, [field, op, value]], max); },
            limit(count) { return query(name, filters, count); },
            async get() {
                if (offline) throw Object.assign(new Error('offline'), { code: 'unavailable' });
                const docs = [...table(name).keys()]
                    .filter(id => filters.every(([field, op, value]) => {
                        const actual = field === DOCUMENT_ID ? id : table(name).get(id)[field];
                        return op === 'in' ? value.includes(actual) : actual === value;
                    }))
                    .slice(0, max)
                    .map(id => snapshotOf(name, id));
                return { forEach: callback => docs.forEach(callback), size: docs.length, docs };
            }
        };
    }
    function collectionApi(name) {
        return { doc: id => docRef(name, id), where: (...args) => query(name).where(...args), get: () => query(name).get() };
    }
    return {
        collections,
        goOffline() { offline = true; },
        get commits() { return commits; },
        collection: name => collectionApi(name),
        batch() {
            const ops = [];
            return {
                update(ref, values) { ops.push(() => ref.update(values)); },
                set(ref, values, options) { ops.push(() => ref.set(values, options)); },
                delete(ref) { ops.push(() => ref.delete()); },
                async commit() { commits++; for (const op of ops) await op(); }
            };
        }
    };
}

(async () => {
    // Pure rules.
    {
        assert.equal(FavoriteService.statusAfterRating(null), 'watched', 'no bookmark → «Просмотрено»');
        assert.equal(FavoriteService.statusAfterRating({ status: 'plan_to_watch' }), 'watched');
        assert.equal(FavoriteService.statusAfterRating({ status: 'watching' }), null, '«Смотрю» stays');
        assert.equal(FavoriteService.statusAfterRating({ status: 'watched' }), null);
        assert.equal(FavoriteService.statusAfterRating({ status: 'favorite' }), null, 'the legacy favourite is watched already');

        assert.deepEqual(
            FavoriteService.planRatingMigration([1, '2', 3, 4, 1, 'x', -5], {
                2: { status: 'plan_to_watch' }, 3: { status: 'watching' }, 4: { status: 'favorite' }
            }),
            { create: [1], toWatched: [2] }
        );

        assert.deepEqual(FavoriteService.normalizeBookmark({ status: 'favorite' }), { status: 'watched', isFavorite: true });
        assert.deepEqual(FavoriteService.normalizeBookmark({ status: 'watching' }), { status: 'watching', isFavorite: false });
        assert.equal(FavoriteService.matchesList({ status: 'favorite' }, 'watched'), true);
        assert.equal(FavoriteService.matchesList({ status: 'favorite' }, 'favorite'), true);
        assert.equal(FavoriteService.matchesList({ status: 'plan_to_watch', isFavorite: true }, 'favorite'), true);
        assert.equal(FavoriteService.matchesList({ status: 'watched' }, 'favorite'), false);
    }

    // The heart and the status do not depend on each other.
    {
        useStorage(makeStorage());
        const db = makeDb({ favorites: {
            'u_2': { userId: 'u', movieId: 2, status: 'plan_to_watch', notes: 'с Леной' },
            'u_3': { userId: 'u', movieId: 3, status: 'favorite' }
        } });
        const records = db.collections.favorites;
        const service = new FavoriteService({ db });

        // On a film without a bookmark the heart makes a record without a status…
        const created = await service.setFavorite('u', { movieId: '1', name: 'Дюна', year: 2021 }, true);
        assert.equal(created.previous, null);
        assert.deepEqual([created.bookmark.status, created.bookmark.isFavorite], [null, true]);
        assert.deepEqual(
            [records.get('u_1').movieId, records.get('u_1').movieTitle, records.get('u_1').releaseYear, records.get('u_1').status],
            [1, 'Дюна', 2021, null], 'the card\'s text ID is stored as a number'
        );
        // …and takes it away again when it goes.
        const gone = await service.setFavorite('u', { movieId: 1 }, false);
        assert.equal(gone.bookmark, null);
        assert.equal(records.has('u_1'), false);
        assert.deepEqual(await service.setFavorite('u', { movieId: 7 }, false), { bookmark: null, previous: null }, 'taking a heart off nothing writes nothing');
        assert.equal(records.has('u_7'), false);
        // «Отменить» puts the record back whole.
        await service.restoreBookmark('u', 1, gone.previous);
        assert.deepEqual([records.get('u_1').movieTitle, records.get('u_1').isFavorite], ['Дюна', true]);

        // On a bookmark it keeps the status and the notes.
        const kept = await service.setFavorite('u', { movieId: 2 }, true);
        assert.deepEqual([kept.bookmark.status, kept.previous.isFavorite], ['plan_to_watch', undefined]);
        assert.deepEqual([records.get('u_2').isFavorite, records.get('u_2').notes], [true, 'с Леной']);

        // Taking the status off a film with a heart keeps the record…
        const cleared = await service.clearStatus('u', 2, 'plan_to_watch');
        assert.deepEqual([cleared.bookmark.status, cleared.bookmark.isFavorite], [null, true]);
        assert.deepEqual([records.get('u_2').status, records.get('u_2').isFavorite, records.get('u_2').notes], [null, true, 'с Леной']);
        await service.restoreBookmark('u', 2, cleared.previous);
        assert.equal(records.get('u_2').status, 'plan_to_watch');
        // …a film that got another status meanwhile keeps that one…
        assert.equal((await service.clearStatus('u', 2, 'watching')).bookmark.status, 'plan_to_watch');
        assert.equal(records.get('u_2').status, 'plan_to_watch');
        // …and a film with nothing else loses the record.
        await service.setFavorite('u', { movieId: 2 }, false);
        assert.equal((await service.clearStatus('u', 2, 'plan_to_watch')).bookmark, null);
        assert.equal(records.has('u_2'), false);
        assert.deepEqual(await service.clearStatus('u', 2, 'plan_to_watch'), { bookmark: null, previous: null });

        // A legacy favourite is «Просмотрено» with a heart: a change of one keeps the other.
        const legacy = await service.setFavorite('u', { movieId: 3 }, false);
        assert.deepEqual([records.get('u_3').status, legacy.bookmark.isFavorite], ['watched', false]);
        records.set('u_4', { userId: 'u', movieId: 4, status: 'favorite' });
        await service.setStatus('u', { movieId: 4 }, 'watching');
        assert.deepEqual([records.get('u_4').status, records.get('u_4').isFavorite], ['watching', true]);
        await assert.rejects(service.setStatus('u', { movieId: 4 }, 'favorite'), /Invalid status/);

        // The lists: hearts with the legacy status included, «Просмотрено» without a bare heart.
        records.set('u_5', { userId: 'u', movieId: 5, status: 'favorite' });
        const listed = async list => (await service.getFavorites('u', list)).map(entry => entry.movieId).sort();
        assert.deepEqual(await listed('favorite'), [1, 4, 5]);
        assert.deepEqual(await listed('watched'), [3, 5]);

        // Film data a record lacks is added without moving the film to the top of the lists.
        records.set('u_6', { userId: 'u', movieId: 6, movieTitle: 'Довод', status: 'watched', updatedAt: 'earlier' });
        await service.completeBookmark('u', { ...records.get('u_6') }, { name: 'Tenet', posterUrl: 'p.jpg' });
        assert.deepEqual(records.get('u_6'), { userId: 'u', movieId: 6, movieTitle: 'Довод', status: 'watched', updatedAt: 'earlier', posterPath: 'p.jpg' });
    }

    // A page closed in the middle of a change leaves it to the next one, which writes it before its first read.
    {
        const storage = makeStorage();
        useStorage(storage);
        storage.data.bookmarks_cache_k = { timestamp: Date.now(), bookmarks: [
            { userId: 'k', movieId: 2, status: 'watching' }, { userId: 'k', movieId: 5, status: 'watched', isFavorite: true }
        ] };
        const shown = async () => (await FavoriteService.readCopy('bookmarks', 'k')).items
            .map(film => [film.movieId, film.status, film.isFavorite === true]).sort(([a], [b]) => a - b);
        const kept = () => FavoriteService.kept('k').map(change => change.id);
        const change = (id, movieId, method, value, more = {}) => ({ id, queue: `bookmark:k:${movieId}`, movieId, method, value, ...more });
        const left = [
            change('a', 1, 'setStatus', 'plan_to_watch', { movie: { movieTitle: 'Дюна', releaseYear: 2021 } }),
            change('b', 1, 'setFavorite', true, { movie: { movieTitle: 'Дюна' } }),
            change('c', 2, 'restoreBookmark', { userId: 'k', movieId: 2, status: 'watched', notes: 'с Леной', createdAt: new Timestamp(5, 6) }),
            // Pressed and taken back before either was written.
            change('d', 3, 'setStatus', 'watching', { movie: {} }),
            change('e', 3, 'restoreBookmark', undefined, { undoes: 'd' }),
            // Still open in another tab, which writes it itself.
            change('f', 4, 'setStatus', 'watching', { movie: {} })
        ];
        FavoriteService.keep('k', left);
        const db = makeDb({ favorites: {} });
        const records = db.collections.favorites;
        let closeTab;
        const tab = navigator.locks.request('bookmark:k:4', () => new Promise(resolve => { closeTab = resolve; }));
        await new Promise(resolve => setTimeout(resolve, 20));
        const atOnce = [[1, 'plan_to_watch', true], [2, 'watched', false], [4, 'watching', false], [5, 'watched', true]];
        assert.deepEqual(await shown(), atOnce, 'the next page shows them before they are written');
        assert.equal((await FavoriteService.readCopy('bookmarks', 'k')).items.find(film => film.movieId === 1).movieTitle, 'Дюна');
        for (const nobody of [serviceOf(db, null), serviceOf(db, 'other'), new FavoriteService({ db, getVisitor: async () => { throw new Error('offline'); } })]) {
            await nobody.finishKept('k');
        }
        assert.deepEqual([kept().length, records.size], [6, 0], 'written only as their author');
        const list = await serviceOf(db, 'k').getFavorites('k');
        assert.deepEqual(list.map(entry => entry.movieId).sort(), [1, 2], 'the first read has them');
        assert.deepEqual([records.get('k_1').status, records.get('k_1').isFavorite, records.get('k_1').releaseYear], ['plan_to_watch', true, 2021]);
        assert.deepEqual(records.get('k_2').createdAt, new Timestamp(5, 6), 'a timestamp comes back as one');
        assert.ok(records.get('k_2').createdAt instanceof Timestamp);
        assert.deepEqual(kept(), ['f']);
        assert.deepEqual(await shown(), atOnce, 'and the same after that');
        closeTab();
        await tab;

        // Offline it waits for the next page; what the rules refuse is given up.
        const { warn } = console;
        console.warn = () => {};
        const refuse = error => {
            const service = serviceOf(db, 'k');
            service.setStatus = async () => { throw error; };
            return service.finishKept('k');
        };
        await refuse(new Error('offline'));
        assert.deepEqual(kept(), ['f']);
        await refuse(Object.assign(new Error('refused'), { code: 'permission-denied' }));
        assert.deepEqual(kept(), []);

        // Pressed on a card whose film had yet to be found on Kinopoisk: a page that can search ends it.
        const lost = change('g', 0, 'setStatus', 'watching', { queue: 'bookmark:k:new', movie: { movieTitle: 'Довод' }, item: { tmdbId: 77, title: 'Довод' } });
        FavoriteService.keep('k', [lost]);
        const settle = () => new Promise(resolve => setTimeout(resolve, 20));
        await serviceOf(db, 'k').finishKept('k');
        await settle();
        assert.deepEqual(kept(), ['g'], 'this page has no search');
        console.warn = warn;
        const answers = [{ failed: true }, { kinopoiskId: 9 }, null];
        globalThis.firebaseManager = { getKinopoiskService: () => null };
        globalThis.HomeMovieNavigationService = class { async resolve() { return answers.shift(); } };
        console.warn = () => {};
        await serviceOf(db, 'k').finishKept('k');
        await settle();
        console.warn = warn;
        assert.deepEqual(kept(), ['g'], 'a search that did not finish is repeated by the next page');
        await serviceOf(db, 'k').finishKept('k');
        await settle();
        assert.deepEqual([records.get('k_9').movieTitle, records.get('k_9').status, kept()], ['Довод', 'watching', []]);
        const reports = [];
        globalThis.MovieCardActions = { refusal: toast => new Error(toast), report: (error, item) => reports.push([error.message, item.title]) };
        FavoriteService.keep('k', [lost]);
        await serviceOf(db, 'k').finishKept('k');
        await settle();
        assert.deepEqual([reports, kept()], [[['not_found', 'Довод']], []], 'a film that is not there is told about');
        for (const name of ['firebaseManager', 'HomeMovieNavigationService', 'MovieCardActions']) delete globalThis[name];

        // Made before the saved sign-in is confirmed, a change is kept at once and written after that; without the account it is not made.
        let confirm;
        const early = new FavoriteService({ db, getVisitor: () => new Promise(resolve => { confirm = resolve; }) });
        const press = () => early.write('k', { queue: 'bookmark:k:12', movieId: 12, method: 'setStatus', value: 'watching', movie: { movieTitle: 'Рассвет' } });
        const written = press();
        await settle();
        assert.deepEqual([kept().length, records.has('k_12')], [1, false]);
        confirm({ uid: 'k' });
        assert.equal((await written).bookmark.status, 'watching');
        assert.deepEqual(kept(), []);
        const refused = press();
        await settle();
        confirm(null);
        await assert.rejects(refused, { code: 'unauthenticated' });
        assert.deepEqual(kept(), []);
    }

    // Every kind of change shows in the copies while it waits.
    {
        const bookmarks = [{ movieId: 1, status: 'watched', isFavorite: true }, { movieId: 2, status: 'watched' }, { movieId: 3, isFavorite: true }, { movieId: 4, status: 'watching' }];
        const collections = [{ id: 'x', movieIds: [1, 2] }, { id: 'y' }];
        const after = (list, items, ...changes) => {
            FavoriteService.keep('w', changes.map((change, id) => ({ id: String(id), ...change })));
            return FavoriteService.withKept(list, 'w', items).map(item => (list === 'collections' ? item.movieIds : [item.movieId, item.status || null, item.isFavorite === true]));
        };
        const [first, second, third, fourth] = after('bookmarks', bookmarks);
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'clearStatus', movieId: 1, value: 'watched' }), [[1, null, true], second, third, fourth]);
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'clearStatus', movieId: 2, value: 'watched' }), [first, third, fourth], 'nothing is left of it');
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'clearStatus', movieId: 4, value: 'watched' }), [first, second, third, fourth], 'another status meanwhile');
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'setFavorite', movieId: 3, value: false }), [first, second, fourth]);
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'changeMany', movieIds: [1, 4], value: null }), [second, third]);
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'changeMany', movieIds: [1, 4], value: { status: 'plan_to_watch' } }),
            [[1, 'plan_to_watch', true], second, third, [4, 'plan_to_watch', false]]);
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'restoreMany', movieIds: [1, 6], value: [{ movieId: 1, previous: { status: 'watching' } }, { movieId: 6, previous: { status: 'watched' } }] }),
            [[1, 'watching', true], second, third, fourth, [6, 'watched', false]]);
        assert.deepEqual(after('bookmarks', bookmarks, { method: 'setStatus', movieId: 0, value: 'watching', item: { tmdbId: 7 } }), [first, second, third, fourth], 'still to be found');
        assert.deepEqual(after('collections', collections, { method: 'setInCollection', movieId: 3, value: { collectionId: 'x', inCollection: true } },
            { method: 'setInCollection', movieIds: [2, 4], value: { collectionId: 'y', inCollection: true } },
            { method: 'setInCollection', movieId: 1, value: { collectionId: 'x', inCollection: false } }), [[2, 3], [2, 4]]);
        FavoriteService.keep('w', []);
    }

    // Many films change in one write, and go back in one; a film without a record is left out.
    {
        const storage = makeStorage();
        useStorage(storage);
        const before = {
            'm_1': { userId: 'm', movieId: 1, status: 'plan_to_watch', notes: 'с Леной', updatedAt: 'earlier' },
            'm_2': { userId: 'm', movieId: 2, status: 'favorite' },
            'm_3': { userId: 'm', movieId: 3, status: 'watching', isFavorite: true }
        };
        const db = makeDb({ favorites: before });
        const records = db.collections.favorites;
        const service = new FavoriteService({ db });
        const states = () => [...records.values()].map(record => [record.movieId, record.status, record.isFavorite]);
        const changed = await service.changeMany('m', [1, '2', 3, 9], { status: 'watched' });
        assert.deepEqual(states(), [[1, 'watched', false], [2, 'watched', true], [3, 'watched', true]], 'the hearts stay, the legacy one too');
        assert.deepEqual([changed.map(film => film.movieId), records.get('m_1').notes, db.commits], [[1, 2, 3], 'с Леной', 1]);
        await service.restoreMany('m', [1, 2, 3], changed);
        assert.deepEqual([Object.fromEntries(records), db.commits], [before, 2]);
        const removed = await service.changeMany('m', [1, 2], null);
        assert.deepEqual([[...records.keys()], removed.map(film => film.bookmark)], [['m_3'], [null, null]]);
        await service.restoreMany('m', [1, 2], removed);
        assert.deepEqual(records.get('m_1'), before.m_1);
        await assert.rejects(service.changeMany('m', [1], { status: 'favorite' }), /Invalid status/);

        // Several films in a collection are one write too.
        db.collection('users').doc('m').collection('collections').doc('evening').set({ id: 'evening', name: 'Вечер', movieIds: [3] });
        globalThis.window = { firebaseManager: { db, getCurrentUser: () => ({ uid: 'm' }) } };
        Object.assign(globalThis, { CollectionService, FavoriteService });
        const films = () => db.collections['users/m/collections'].get('evening').movieIds;
        await service.setInCollection('m', [1, 2, 3], { collectionId: 'evening', inCollection: true });
        assert.deepEqual(films(), [3, 1, 2]);
        await service.setInCollection('m', [1, 3], { collectionId: 'evening', inCollection: false });
        assert.deepEqual(films(), [2]);

        // The change of many films and those of one never mix: it waits for them, they for it.
        const order = [];
        const turn = (name, change, pause) => FavoriteService.inTurn('m', change, async () => {
            order.push(`${name} begins`);
            await new Promise(resolve => setTimeout(resolve, pause));
            order.push(`${name} ends`);
        });
        await Promise.all([
            turn('one', { queue: 'bookmark:m:1' }, 20), turn('many', { queue: 'many', movieIds: [1, 2] }, 5), turn('another', { queue: 'bookmark:m:2' }, 0)
        ]);
        assert.deepEqual(order, ['one begins', 'one ends', 'many begins', 'many ends', 'another begins', 'another ends']);

        // The page was left in the middle of it: the next one ends it before its first read.
        const many = { id: 'many', queue: 'many', movieIds: [1, 2], method: 'changeMany', value: { status: 'watching' } };
        FavoriteService.keep('m', [many, { ...many, id: 'undo', method: 'restoreMany', value: undefined, undoes: 'many' }]);
        assert.equal((await serviceOf(db, 'm').getFavorites('m')).find(film => film.movieId === 1).status, 'plan_to_watch', 'undone before it was written');
        FavoriteService.keep('m', [many]);
        const read = await serviceOf(db, 'm').getFavorites('m');
        assert.deepEqual([read.map(film => [film.movieId, film.status]).sort(), FavoriteService.kept('m')], [[[1, 'watching'], [2, 'watching'], [3, 'watching']], []]);
        delete globalThis.window;
    }

    // This browser's copies of the lists: every write changes them, a read begun before it does not.
    {
        const storage = makeStorage();
        useStorage(storage);
        const db = makeDb({ favorites: { 'c_1': { userId: 'c', movieId: 1, status: 'plan_to_watch' }, 'c_2': { userId: 'c', movieId: '2', status: 'watching', isFavorite: true } } });
        const service = new FavoriteService({ db });
        const copy = () => storage.data.bookmarks_cache_c;
        const copied = () => copy().bookmarks.map(film => [Number(film.movieId), film.status, film.isFavorite]);
        await service.setStatus('c', { movieId: 1 }, 'watched');
        assert.deepEqual(Object.keys(copy()), ['changedAt'], 'no list was read yet');
        const readAt = Date.now() + 1;
        assert.equal(await FavoriteService.keepCopy('bookmarks', 'c', await service.getFavorites('c'), readAt), true);
        assert.deepEqual([copied(), copy().timestamp], [[[1, 'watched', false], [2, 'watching', true]], readAt]);

        await new Promise(resolve => setTimeout(resolve, 3));
        await service.setStatus('c', { movieId: 3, name: 'Дюна' }, 'plan_to_watch');
        assert.deepEqual(copied(), [[3, 'plan_to_watch', false], [1, 'watched', false], [2, 'watching', true]]);
        assert.deepEqual([copy().bookmarks[0].movieTitle, typeof copy().bookmarks[0].updatedAt], ['Дюна', 'number'], 'the server\'s time is replaced by this moment');
        assert.equal(copy().timestamp, readAt, 'the list is as old as its last whole read');
        assert.equal(await FavoriteService.keepCopy('bookmarks', 'c', [], readAt), false);
        assert.equal(copied().length, 3);

        await service.clearStatus('c', 2, 'watching');
        await service.setFavorite('c', { movieId: 3 }, true);
        assert.deepEqual(copied(), [[3, 'plan_to_watch', true], [2, null, true], [1, 'watched', false]]);
        const changed = await service.changeMany('c', [1, 2], null);
        assert.deepEqual(copied(), [[3, 'plan_to_watch', true]]);
        await service.restoreMany('c', [1, 2], changed);
        assert.deepEqual(copied(), [[1, 'watched', false], [2, null, true], [3, 'plan_to_watch', true]]);
        await service.invalidateBookmarksCache('c');
        assert.equal(copy().bookmarks, undefined, 'a move of many records at once empties it');

        // Collections in the same way.
        globalThis.window = { firebaseManager: { db, getCurrentUser: () => ({ uid: 'c' }), getVisitor: async () => ({ uid: 'c' }) } };
        const collections = new CollectionService();
        await FavoriteService.keepCopy('collections', 'c', [], 1);
        const evening = await collections.createCollection('Вечер', '🎬');
        await collections.addMovieToCollection(evening.id, 1, 2);
        await collections.removeMovieFromCollection(evening.id, 1);
        await collections.updateCollection(evening.id, { name: 'Утро' });
        const lists = () => storage.data.collections_cache_c.collections.map(list => [list.name, list.movieIds]);
        assert.deepEqual(lists(), [['Утро', [2]]]);
        await collections.deleteCollection(evening.id);
        assert.deepEqual(lists(), []);
        delete globalThis.window;

        // A copy that could not follow is removed: no copy is better than a wrong one.
        const { warn } = console;
        console.warn = () => {};
        await FavoriteService.keepCopy('bookmarks', 'c', [], Date.now() + 1);
        const set = storage.local.set;
        storage.local.set = async () => { throw new Error('full'); };
        await FavoriteService.changeCopy('bookmarks', 'c', list => list);
        Object.assign(storage.local, { set });
        console.warn = warn;
        assert.equal(copy(), undefined);
    }

    // A visit asks for two numbers and reads the whole list only when the copy cannot hold.
    {
        const storage = makeStorage();
        useStorage(storage);
        const db = makeDb({ favorites: {
            'c_1': { userId: 'c', movieId: 1, status: 'plan_to_watch' }, 'c_2': { userId: 'c', movieId: 2, status: 'watching', isFavorite: true },
            'd_1': { userId: 'd', movieId: 1, status: 'watching' }
        } });
        let reads = 0;
        const collection = db.collection;
        const counts = { answered: true };
        const manager = {
            db: { ...db, collection: name => { reads += 1; return collection(name); } },
            getVisitor: async () => ({ uid: 'c' }),
            countDocuments: async (name, where) => (counts.answered
                ? [...db.collections[name].values()].filter(data => where.every(({ field, value }) => data[field] === value)).length
                : null)
        };
        const open = () => { reads = 0; return new FavoriteService(manager); };
        const copy = () => storage.data.bookmarks_cache_c;
        const ids = list => list.map(film => film.movieId).sort();

        assert.equal(await open().getFavoritesCount('c', 'watching'), 1);
        assert.deepEqual(ids(await open().refreshCopy('c')), [1, 2], 'nothing kept: the list is read');
        assert.deepEqual(ids(copy().bookmarks), [1, 2]);
        assert.deepEqual([await open().refreshCopy('c'), reads], [null, 0], 'the numbers agree: the copy holds');
        assert.equal(await open().refreshCopy('d'), null, 'nobody else is read for');

        db.collections.favorites.set('c_3', { userId: 'c', movieId: 3, status: 'watching' });
        assert.deepEqual(ids(await open().refreshCopy('c')), [1, 2, 3], 'one was added on another computer');
        counts.answered = false;
        db.collections.favorites.delete('c_3');
        assert.equal(await open().refreshCopy('c'), null, 'no answer says nothing against the copy');
        await assert.rejects(open().getFavoritesCount('c', 'watching'), { code: 'unavailable' });
        storage.data.bookmarks_cache_c.timestamp = Date.now() - FavoriteService.COPY_LIFETIME;
        assert.deepEqual(ids(await open().refreshCopy('c')), [1, 2], 'an old one is read again whatever the numbers');

        // The bookmarks of a few films: from the copy while it is fresh, by their records after that.
        assert.deepEqual([Object.keys(await open().getBookmarksBatch('c', [2, 7])), reads], [['2'], 0]);
        storage.data.bookmarks_cache_c.timestamp = 0;
        assert.deepEqual([Object.keys(await open().getBookmarksBatch('c', [2, 7])), reads], [['2'], 1]);

        // A page that can draw twice takes the copy at any age and hears what the records say.
        const heard = [];
        const onRead = bookmarks => heard.push(Object.keys(bookmarks));
        const settle = () => new Promise(setImmediate);
        db.collections.favorites.set('c_7', { userId: 'c', movieId: 7, status: 'watched' });
        assert.deepEqual(Object.keys(await open().getBookmarksBatch('c', [2, 7], { onRead })), ['2']);
        await settle();
        assert.deepEqual(heard, [['2', '7']]);
        storage.data.bookmarks_cache_c.timestamp = Date.now();
        await open().getBookmarksBatch('c', [2, 7], { onRead });
        await settle();
        assert.equal(heard.length, 1, 'a fresh copy is not checked');
        assert.deepEqual(Object.keys(await open().getBookmarksBatch('d', [1], { onRead })), ['1'], 'nothing kept: the records answer');
        db.collections.favorites.delete('c_7');

        // A browser that cannot keep the list still shows it.
        delete storage.data.bookmarks_cache_c;
        storage.local.set = async () => { throw new Error('full'); };
        assert.deepEqual(ids(await open().refreshCopy('c')), [1, 2]);
    }

    // IDs saved as text: read as they are, then turned into numbers once.
    {
        useStorage(makeStorage());
        const db = makeDb({ favorites: {
            'u_1': { userId: 'u', movieId: '1', status: 'watching' },
            'u_2': { userId: 'u', movieId: 2, status: 'watched' },
            'v_1': { userId: 'v', movieId: 1, status: 'watched' }
        } });
        const service = new FavoriteService({ db });
        const found = await service.getBookmarksBatch('u', ['1', 2, 2, 3]);
        assert.deepEqual([found[1].status, found[2].status, Object.keys(found).length], ['watching', 'watched', 2]);
        assert.equal(await service.migrateNumericIds('u'), 1);
        assert.equal(db.collections.favorites.get('u_1').movieId, 1);
        assert.equal(await service.migrateNumericIds('u'), 0, 'runs once');
    }

    // An unreachable server is not an empty list, for a page that must tell them apart.
    {
        const db = makeDb();
        const service = new FavoriteService({ db });
        db.goOffline();
        await assert.rejects(service.getFavorites('u', 'all', 'updatedAt', 'desc', { throwOnError: true }), { code: 'unavailable' });
    }

    // One-time move of legacy favourites: runs once per user, then the flag stops it.
    {
        const storage = makeStorage();
        useStorage(storage);
        const db = makeDb({ favorites: {
            'u_1': { userId: 'u', movieId: 1, status: 'favorite' },
            'u_2': { userId: 'u', movieId: 2, status: 'favorite', isFavorite: false },
            'u_3': { userId: 'u', movieId: 3, status: 'watching' },
            'v_1': { userId: 'v', movieId: 1, status: 'favorite' }
        } });
        const service = new FavoriteService({ db });
        storage.data.bookmarks_cache_u = { bookmarks: [{ movieId: 1, status: 'favorite' }], timestamp: 5 };
        assert.equal(await service.migrateLegacyFavorites('u'), 2);
        assert.deepEqual(Object.keys(storage.data.bookmarks_cache_u), ['changedAt'], 'the next page reads the list whole');
        assert.deepEqual(db.collections.favorites.get('u_2'), { userId: 'u', movieId: 2, status: 'watched', isFavorite: true, updatedAt: STAMP });
        assert.equal(db.collections.favorites.get('u_3').status, 'watching');
        assert.equal(db.collections.favorites.get('v_1').status, 'favorite', 'another user is untouched');
        assert.ok(db.collections['users/u/settings'].get('migrations').favoriteMark, 'done is saved in the account');
        assert.ok(storage.data[`${FavoriteService.FAVORITE_MIGRATION_KEY_PREFIX}u`], 'and cached locally');
        db.collections.favorites.set('u_9', { userId: 'u', movieId: 9, status: 'favorite' });
        assert.equal(await service.migrateLegacyFavorites('u'), 0, 'the flag stops a second run');

        // Another computer: no local cache, the account says done → nothing runs, the cache is filled.
        const other = makeStorage();
        useStorage(other);
        assert.equal(await service.migrateLegacyFavorites('u'), 0, 'the account flag stops the move on another computer');
        assert.equal(db.collections.favorites.get('u_9').status, 'favorite');
        assert.ok(other.data[`${FavoriteService.FAVORITE_MIGRATION_KEY_PREFIX}u`], 'the account flag is cached');
        useStorage(storage);

        // A failed batch saves no flag, so the move runs again next time.
        const failing = makeDb({ favorites: { 'w_1': { userId: 'w', movieId: 1, status: 'favorite' } } });
        failing.batch = () => ({ update() {}, set() {}, async commit() { throw new Error('offline'); } });
        storage.data.bookmarks_cache_w = { bookmarks: [{ movieId: 1, status: 'favorite' }], timestamp: 5 };
        await assert.rejects(new FavoriteService({ db: failing }).migrateLegacyFavorites('w'));
        const { bookmarks, timestamp } = storage.data.bookmarks_cache_w;
        assert.deepEqual([bookmarks.length, timestamp], [1, 0], 'a move that was cut leaves an old copy, not a wrong one');
        assert.equal(storage.data[`${FavoriteService.FAVORITE_MIGRATION_KEY_PREFIX}w`], undefined);
        assert.equal(failing.collections['users/w/settings']?.has('migrations') ?? false, false, 'nor in the account');

        // An unreadable account document: the move waits instead of running on a guess.
        const blind = makeDb({ favorites: { 'x_1': { userId: 'x', movieId: 1, status: 'favorite' } } });
        const blindService = new FavoriteService({ db: blind });
        blindService.migrationsRef = () => ({ get: async () => { throw new Error('offline'); } });
        const warn = console.warn;
        console.warn = () => {};
        assert.equal(await blindService.migrateLegacyFavorites('x'), 0);
        console.warn = warn;
        assert.equal(blind.collections.favorites.get('x_1').status, 'favorite');
    }

    // One-time move of rated titles: new bookmarks are named from loadMovies.
    {
        const storage = makeStorage();
        useStorage(storage);
        const db = makeDb({
            ratings: {
                r1: { userId: 'u', movieId: 1, rating: 8 },
                r2: { userId: 'u', movieId: 2, rating: 7 },
                r3: { userId: 'u', movieId: 3, rating: 9 },
                r4: { userId: 'u', movieId: 4, rating: 0 },
                r5: { userId: 'v', movieId: 5, rating: 6 }
            },
            favorites: {
                'u_2': { userId: 'u', movieId: 2, status: 'plan_to_watch' },
                'u_3': { userId: 'u', movieId: 3, status: 'watching' }
            }
        });
        const service = new FavoriteService({ db });
        const asked = [];
        const result = await service.migrateRatedToWatched('u', {
            loadMovies: async ids => { asked.push(ids); return { 1: { name: 'Дюна', alternativeName: 'Dune', year: 2021, posterUrl: 'p.jpg' } }; }
        });
        assert.deepEqual(result, { created: 1, moved: 1 });
        assert.deepEqual(asked, [[1]]);
        const created = db.collections.favorites.get('u_1');
        assert.deepEqual([created.status, created.isFavorite, created.movieTitle, created.movieTitleOriginal, created.releaseYear], ['watched', false, 'Дюна', 'Dune', 2021]);
        assert.equal(db.collections.favorites.get('u_2').status, 'watched');
        assert.equal(db.collections.favorites.get('u_3').status, 'watching', '«Смотрю» stays');
        assert.equal(db.collections.favorites.has('u_4'), false, 'a zero score is not a rating');
        assert.deepEqual(await service.migrateRatedToWatched('u'), { created: 0, moved: 0 }, 'runs once');
        assert.ok(db.collections['users/u/settings'].get('migrations').ratedToWatched);

        // The user removes a moved film; another computer must not bring it back.
        db.collections.favorites.delete('u_1');
        const other = makeStorage();
        useStorage(other);
        assert.deepEqual(await service.migrateRatedToWatched('u'), { created: 0, moved: 0 });
        assert.equal(db.collections.favorites.has('u_1'), false, 'a removed film stays removed');
    }

    // An unapproved account: the rules refuse the writes; no retry until the browser restarts.
    {
        const storage = makeStorage();
        useStorage(storage);
        const db = makeDb({
            ratings: { r1: { userId: 'p', movieId: 1, rating: 8 } },
            favorites: { 'p_2': { userId: 'p', movieId: 2, status: 'favorite' } }
        });
        let attempts = 0;
        db.batch = () => ({
            update() {}, set() {},
            async commit() {
                attempts++;
                throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
            }
        });
        const service = new FavoriteService({ db });
        await assert.rejects(service.migrateRatedToWatched('p'), /permissions/);
        await assert.rejects(service.migrateLegacyFavorites('p'), /permissions/);
        assert.equal(attempts, 2);
        assert.ok(storage.sessionData[FavoriteService.MIGRATION_DENIED_KEY]['p:ratedToWatched']);
        assert.deepEqual(await service.migrateRatedToWatched('p'), { created: 0, moved: 0 }, 'not tried again');
        assert.equal(await service.migrateLegacyFavorites('p'), 0);
        // A new page of the same browser session: only chrome.storage.session remembers.
        FavoriteService.deniedMigrations.clear();
        assert.deepEqual(await new FavoriteService({ db }).migrateRatedToWatched('p'), { created: 0, moved: 0 });
        assert.equal(attempts, 2, 'no write was tried after the refusal');
        assert.equal(storage.data[`${FavoriteService.RATING_MIGRATION_KEY_PREFIX}p`], undefined, 'never marked done');
        // After a browser restart (session cleared) it is tried again.
        storage.session = makeArea();
        useStorage(storage);
        FavoriteService.deniedMigrations.clear();
        await assert.rejects(service.migrateRatedToWatched('p'));
        assert.equal(attempts, 3);
    }

    // «Оценка → Просмотрено» after a rating, the toast and its undo.
    {
        const storage = makeStorage();
        const events = [];
        const toasts = [];
        const db = makeDb({ favorites: { 'u_2': { userId: 'u', movieId: 2, status: 'plan_to_watch' }, 'u_3': { userId: 'u', movieId: 3, status: 'watching' } } });
        const favoriteService = new FavoriteService({ db });
        useStorage(storage);
        globalThis.FavoriteService = FavoriteService;
        globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
        globalThis.window = {
            firebaseManager: { getFavoriteService: () => favoriteService },
            dispatchEvent: event => events.push([event.type, event.detail]),
            i18n: { get: key => key }
        };
        globalThis.Utils = { showToast: (...args) => toasts.push(args) };
        const rating = Object.create(RatingService.prototype);

        const moved = await rating.applyBookmarkRule('u', 2, { name: 'Начало' });
        assert.deepEqual([moved.status, moved.previousStatus], ['watched', 'plan_to_watch']);
        assert.equal(db.collections.favorites.get('u_2').status, 'watched');
        assert.deepEqual(events.at(-1), ['bookmarks:changed', { movieId: 2, status: 'watched', previousStatus: 'plan_to_watch', source: 'rating' }]);
        assert.equal(toasts[0][0], 'bookmarks.toast.rated_to_watched');
        assert.equal(toasts[0][3].actionLabel, 'confirm_dialog.undo');

        toasts[0][3].onAction();
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(db.collections.favorites.get('u_2').status, 'plan_to_watch', 'undo puts the old status back');

        assert.equal(await rating.applyBookmarkRule('u', 3), null, '«Смотрю» stays without a toast');
        assert.equal(toasts.length, 1);

        const created = await rating.applyBookmarkRule('u', 8, { name: 'Довод' });
        assert.deepEqual(created, { status: 'watched', previousStatus: null, previous: null });
        assert.equal(db.collections.favorites.get('u_8').movieTitle, 'Довод');
        toasts[1][3].onAction();
        await new Promise(resolve => setTimeout(resolve, 0));
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(db.collections.favorites.has('u_8'), false, 'undo removes the new bookmark');

        // A failure never breaks the saved rating.
        globalThis.window.firebaseManager = { getFavoriteService: () => ({ applyRatingRule: async () => { throw new Error('offline'); } }) };
        const warn = console.warn;
        console.warn = () => {};
        assert.equal(await rating.applyBookmarkRule('u', 9), null);
        console.warn = warn;
    }

    console.log('bookmarkRules: heart and status apart, undo of a change, IDs saved as text, legacy and rating moves once per account (not per computer), a refused move not retried this browser session, rating rule with undo — ok');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
