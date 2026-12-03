/**
 * Bookmark rules: the «Избранное» heart on top of a status, the one-time moves of legacy
 * favourites and of rated titles, and «оценка → Просмотрено» after a saved rating
 * (with its undo toast). FavoriteService runs against an in-memory Firestore.
 */
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const FavoriteService = require(path.join(root, 'src/shared/services/FavoriteService.js'));
const RatingService = require(path.join(root, 'src/shared/services/RatingService.js'));

const STAMP = 'STAMP';
globalThis.firebase = { firestore: { FieldValue: { serverTimestamp: () => STAMP } } };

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

/** Enough of Firestore for FavoriteService: docs, `==`/`in` queries and batches. */
function makeDb(seed = {}) {
    const collections = {};
    for (const [name, docs] of Object.entries(seed)) collections[name] = new Map(Object.entries(docs).map(([id, data]) => [id, { ...data }]));
    const table = name => (collections[name] ||= new Map());
    let commits = 0;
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
                table(name).set(id, { ...table(name).get(id), ...values });
            },
            async delete() { table(name).delete(id); }
        };
    }
    function query(name, filters = []) {
        return {
            where(field, op, value) { return query(name, [...filters, [field, op, value]]); },
            async get() {
                const docs = [...table(name).keys()]
                    .filter(id => filters.every(([field, op, value]) => {
                        const actual = table(name).get(id)[field];
                        return op === 'in' ? value.includes(actual) : actual === value;
                    }))
                    .map(id => snapshotOf(name, id));
                return { forEach: callback => docs.forEach(callback), size: docs.length, docs };
            }
        };
    }
    function collectionApi(name) {
        return { doc: id => docRef(name, id), where: (...args) => query(name).where(...args) };
    }
    return {
        collections,
        get commits() { return commits; },
        collection: name => collectionApi(name),
        batch() {
            const ops = [];
            return {
                update(ref, values) { ops.push(() => ref.update(values)); },
                set(ref, values, options) { ops.push(() => ref.set(values, options)); },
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

    // The heart: on a film without a bookmark it creates «Просмотрено»; on a bookmark it keeps the status.
    {
        const storage = makeStorage();
        useStorage(storage);
        const db = makeDb({ favorites: { 'u_2': { userId: 'u', movieId: 2, status: 'plan_to_watch' }, 'u_3': { userId: 'u', movieId: 3, status: 'favorite' } } });
        const service = new FavoriteService({ db });
        const error = console.error;
        console.error = () => {};

        const created = await service.setFavorite('u', { movieId: 1, name: 'Дюна' }, true);
        assert.equal(created.status, 'watched');
        assert.equal(created.isFavorite, true);
        assert.equal(db.collections.favorites.get('u_1').isFavorite, true);
        assert.equal(await service.setFavorite('u', { movieId: 7 }, false), null, 'taking a heart off nothing writes nothing');
        assert.equal(db.collections.favorites.has('u_7'), false);

        const kept = await service.setFavorite('u', { movieId: 2 }, true);
        assert.equal(kept.status, 'plan_to_watch', 'the status stays');
        assert.equal(db.collections.favorites.get('u_2').isFavorite, true);

        const legacy = await service.setFavorite('u', { movieId: 3 }, false);
        assert.equal(db.collections.favorites.get('u_3').status, 'watched', 'a legacy favourite turns into «Просмотрено»');
        assert.equal(legacy.isFavorite, false);

        // A status change of a legacy favourite keeps its heart.
        db.collections.favorites.set('u_4', { userId: 'u', movieId: 4, status: 'favorite' });
        await service.updateStatus('u', 4, 'watching');
        assert.deepEqual([db.collections.favorites.get('u_4').status, db.collections.favorites.get('u_4').isFavorite], ['watching', true]);

        // getFavorites('favorite') reads hearts, the legacy status included.
        db.collections.favorites.set('u_5', { userId: 'u', movieId: 5, status: 'favorite' });
        const hearts = (await service.getFavorites('u', 'favorite')).map(entry => entry.movieId).sort();
        assert.deepEqual(hearts, [1, 2, 4, 5]);
        const watched = (await service.getFavorites('u', 'watched')).map(entry => entry.movieId).sort();
        assert.deepEqual(watched, [1, 3, 5]);
        console.error = error;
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
        assert.equal(await service.migrateLegacyFavorites('u'), 2);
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
        await assert.rejects(new FavoriteService({ db: failing }).migrateLegacyFavorites('w'));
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
        assert.deepEqual(moved, { status: 'watched', previousStatus: 'plan_to_watch' });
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
        assert.deepEqual(created, { status: 'watched', previousStatus: null });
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

    console.log('bookmarkRules: heart on a status, legacy and rating moves once per account (not per computer), a refused move not retried this browser session, rating rule with undo — ok');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
