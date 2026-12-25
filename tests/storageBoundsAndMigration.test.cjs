'use strict';

const assert = require('node:assert/strict');
const ImageCacheService = require('../src/shared/services/ImageCacheService.js');
const MovieCacheService = require('../src/shared/services/MovieCacheService.js');
const IdMappingService = require('../src/shared/services/IdMappingService.js');
const Utils = require('../src/shared/utils/Utils.js');

function createMockChromeStorage(initial = {}) {
    const store = { ...initial };
    const reads = [];
    return {
        store,
        reads,
        async get(keys) {
            reads.push(keys);
            if (keys === null || keys === undefined) return { ...store };
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const key of list) {
                if (Object.prototype.hasOwnProperty.call(store, key)) out[key] = store[key];
            }
            return out;
        },
        async getKeys() {
            return Object.keys(store);
        },
        async set(values) {
            Object.assign(store, values);
        },
        async remove(keys) {
            const list = Array.isArray(keys) ? keys : [keys];
            for (const key of list) delete store[key];
        }
    };
}

function createMockLocalStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        get length() { return map.size; },
        key(index) { return Array.from(map.keys())[index] ?? null; },
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); },
        removeItem(k) { map.delete(k); },
        keys() { return Array.from(map.keys()); }
    };
}

async function run() {
    const prevChrome = globalThis.chrome;
    const prevLocalStorage = globalThis.localStorage;

    try {
        // 1. ImageCacheService: migrates monolithic profile_cache to per-item keys, reads single key, evicts oldest
        const now = Date.now();
        const imgA = 'data:image/png;base64,' + 'A'.repeat(60);
        const imgB = 'data:image/png;base64,' + 'B'.repeat(60);
        const imgExpired = 'data:image/png;base64,' + 'E'.repeat(60);
        const storage = createMockChromeStorage({
            profile_cache: {
                u1: { avatar: { data: imgA, url: 'https://cdn/a.png', timestamp: now - 1000 } },
                u2: { avatar: { data: imgExpired, url: 'https://cdn/old.png', timestamp: now - 10 * 86400000 } }
            }
        });
        globalThis.chrome = { storage: { local: storage } };

        const imgCache = new ImageCacheService();
        imgCache.MAX_CACHE_SIZE = 100; // Fits one 82-char data URL, evicts oldest when second arrives
        const gotA = await imgCache.getCachedImage('u1', 'avatar', 'https://cdn/a.png');
        assert.equal(gotA, imgA, 'migrated entry is returned');
        assert.equal(storage.store.profile_cache, undefined, 'legacy monolithic profile_cache is removed');
        assert.equal(storage.store.profile_cache_img_u2_avatar, undefined, 'expired legacy entry is dropped');

        storage.reads.length = 0;
        assert.equal(await imgCache.getCachedImage('u1', 'avatar', 'https://cdn/a.png'), imgA);
        assert.deepEqual(storage.reads, ['profile_cache_img_u1_avatar'], 'reads only the single requested image key');

        await imgCache.cacheImage('u3', 'avatar', imgB, 'https://cdn/b.png');
        assert.equal(storage.store.profile_cache_img_u1_avatar, undefined, 'oldest entry evicted once MAX_CACHE_SIZE exceeded');
        assert.equal(storage.store.profile_cache_img_u3_avatar.data, imgB, 'newest entry kept');

        // 2. MovieCacheService: compactForLocalCache + saveToLocalStorage purges legacy localStorage
        const compacted = MovieCacheService.compactForLocalCache({
            id: '42',
            name: 'Film',
            credits: { cast: [{ name: 'A' }], crew: [] },
            tmdbCredits: { cast: [{ name: 'A' }], crew: [] },
            displayFrames: [{ url: 'https://x/1.jpg' }],
            frames: Array.from({ length: 50 }, (_, i) => ({ url: `https://x/${i}.jpg` })),
            facts: Array.from({ length: 40 }, (_, i) => `Fact ${i}`),
            persons: [
                { id: 1, name: 'Actor', enProfession: 'actor', extraHugeBlob: 'x'.repeat(100) },
                { id: 2, name: 'Stunt', enProfession: 'stunt' }
            ]
        });
        assert.equal(compacted.displayFrames, undefined, 'ephemeral displayFrames stripped');
        assert.equal(compacted.tmdbCredits, undefined, 'redundant tmdbCredits stripped when credits exist');
        assert.equal(compacted.frames.length, 30, 'frames capped at 30');
        assert.equal(compacted.facts.length, 30, 'facts capped at 30');
        assert.equal(compacted.persons.length, 1, 'persons slimmed to actors/directors when credits exist');
        assert.equal(compacted.persons[0].extraHugeBlob, undefined);

        const mockLS = createMockLocalStorage({
            kp_movie_1: '{"name":"Old"}',
            kp_movie_2: '{"name":"Old2"}',
            movieExtensionLanguage: 'ru'
        });
        globalThis.localStorage = mockLS;
        const movieCache = new MovieCacheService({ db: null });
        movieCache.saveToLocalStorage(99, { name: 'Fresh' });
        assert.equal(mockLS.getItem('kp_movie_1'), null, 'legacy kp_movie_* purged from localStorage');
        assert.equal(mockLS.getItem('kp_movie_99'), null, 'new movies are not written to synchronous localStorage');
        assert.equal(mockLS.getItem('movieExtensionLanguage'), 'ru', 'non-cache localStorage keys preserved');

        // Cards of a list: only the fields a card shows, in one read; a film without a title in the
        // database is taken from this browser. Nothing is added to the film cache.
        globalThis.KINOPOISK_CONFIG = { CACHE_DURATION: 86400000 };
        const films = createMockChromeStorage({ local_movie_cache_2: { name: 'Из памяти', lastUpdated: new Date().toISOString() } });
        globalThis.chrome = { storage: { local: films } };
        const asked = [];
        const read = new Map([['1', { name: 'Дюна', year: 2021 }], ['2', { ratingsCount: 3 }], ['3', null]]);
        const lists = new MovieCacheService({ db: null, async readFields(...args) { asked.push(args); return read; } });
        const cards = await lists.getFilmCards([1, '2', 3, 1], ['avgRating']);
        assert.deepEqual([Object.keys(cards), cards[1], cards[2].name], [['1', '2'], { name: 'Дюна', year: 2021 }, 'Из памяти']);
        assert.deepEqual(asked, [['movies', ['1', '2', '3'], [...MovieCacheService.CARD_FIELDS, 'avgRating']]]);
        assert.equal(films.store.local_movie_cache_1, undefined);
        lists.firebaseManager = { async readFields() { throw Object.assign(new Error('offline'), { code: 'unavailable' }); } };
        await assert.rejects(lists.getFilmCards([1]), { code: 'unavailable' }, 'no answer is not «no such films»');

        // The films of a whole rating history: a compact copy serves for a month, the community's figures for
        // 12 hours, and every part read is kept.
        {
            const DAY = 24 * 60 * 60 * 1000;
            const person = (id, enProfession) => ({ id, name: `Имя ${id}`, enName: '', photo: `https://x/${id}.jpg`, profession: 'роль', enProfession });
            const film = (id, more = {}) => ({ name: `Фильм ${id}`, year: 2000 + id, ratingsSum: 8, ratingsCount: 1, ...more });
            const shared = {
                1: film(1, { persons: [person(90, 'director'), ...Array.from({ length: 12 }, (_, index) => person(index + 1, 'ACTOR')), person(91, 'writer'), null] }),
                2: film(2), 3: film(3, { ratingsSum: 27, ratingsCount: 3 }), 4: { ratingsSum: 8, ratingsCount: 1 }, 6: film(6)
            };
            const kept = (id, days, more) => ({ fetchedAt: Date.now() - days * DAY, movie: { ...film(id), name: `Копия ${id}` }, ...more });
            const local = createMockChromeStorage({
                slim_movie_2: kept(2, 31),
                slim_movie_3: kept(3, 29),
                slim_movie_6: kept(6, 29, { communityAt: Date.now() - 1000 }),
                local_movie_cache_5: { name: 'Из памяти', lastUpdated: new Date().toISOString() }
            });
            globalThis.chrome = { storage: { local } };
            const reads = [];
            const library = new MovieCacheService({
                db: null,
                async readFields(collection, ids, fields) {
                    if (ids.length) reads.push([ids.join(), fields.includes('persons')]);
                    return new Map(ids.map(id => [id, shared[id] ? Object.fromEntries(Object.entries(shared[id]).filter(([name]) => fields.includes(name))) : null]));
                }
            });
            const found = await library.getLibraryFilms([1, 2, 3, 4, 5, 6, '1'], { withCommunity: true });
            assert.deepEqual(reads, [['1,2,4,5', true], ['3', false]]);
            assert.deepEqual(Object.values(found).map(({ id, name }) => [id, name]), [
                ['1', 'Фильм 1'], ['2', 'Фильм 2'], ['3', 'Копия 3'], [undefined, 'Из памяти'], ['6', 'Копия 6']
            ], 'a film without a title is left out');
            assert.deepEqual([found[3].ratingsSum, found[3].ratingsCount, found[6].ratingsCount], [27, 3, 1]);
            const { persons } = found[1];
            assert.deepEqual([persons.length, persons[0].name, persons[10].name, persons[11]], [13, 'Имя 90', 'Имя 10', { id: 11, enProfession: 'actor' }]);
            await new Promise(resolve => setTimeout(resolve));
            assert.deepEqual(local.store.slim_movie_index_v1.toSorted(), ['slim_movie_1', 'slim_movie_2', 'slim_movie_3']);
            assert.equal(local.store.slim_movie_4, undefined, 'a film without a title is not kept as if it were known');

            reads.length = 0;
            await library.getLibraryFilms([1, 2, 3], { withCommunity: true });
            assert.deepEqual(reads, [], 'the next visit asks for nothing');
            local.store.slim_movie_2.fetchedAt = 0;
            assert.deepEqual(Object.keys(await library.getLibraryFilms([1, 2, 7], { onlyKept: true })), ['1', '2']);
            assert.deepEqual(reads, [], 'what this browser keeps, whatever its age');
            library.firebaseManager = { async readFields() { throw Object.assign(new Error('offline'), { code: 'unavailable' }); } };
            local.store.slim_movie_2.fetchedAt = 0;
            const warn = console.warn;
            console.warn = () => {};
            assert.deepEqual(Object.keys(await library.getLibraryFilms([1, 2, 7])), ['1', '2'], 'a silent database leaves the old copies');
            console.warn = warn;
            globalThis.chrome = { storage: { local: films } };
        }

        // A rated film stays in this browser when the shared database refuses it or does not answer.
        globalThis.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'now' } } };
        const refused = Object.assign(new Error('refused'), { code: 'permission-denied' });
        const shared = (get, set) => ({ collection: () => ({ doc: () => ({ get, set }) }) });
        const rated = async () => ({ exists: true, data: () => ({ hasCommunityRating: true, posterUrl: 'https://x/p.jpg' }) });
        const warn = console.warn;
        console.warn = () => {};
        await new MovieCacheService({ db: shared(rated, async () => { throw refused; }) }).cacheMovie({ kinopoiskId: 7, name: 'Оценённый' });
        await new MovieCacheService({ db: shared(async () => { throw refused; }, () => assert.fail('nothing is known of the shared copy')) }).cacheMovie({ kinopoiskId: 8, name: 'Без базы' }, true);
        console.warn = warn;
        assert.deepEqual([films.store.local_movie_cache_7.name, films.store.local_movie_cache_7.posterUrl], ['Оценённый', 'https://x/p.jpg']);
        assert.equal(films.store.local_movie_cache_8.name, 'Без базы');

        // A film rated from a list comes without its cast and must not replace a full copy.
        const open = shared(rated, async () => {});
        const full = { name: 'Полный', persons: [{ name: 'Актёр' }], lastRatingsParsedAt: 5, votes: { kp: 900 } };
        films.store.local_movie_cache_9 = full;
        await new MovieCacheService({ db: open }).cacheMovie({ kinopoiskId: 9, name: 'С карточки' }, true);
        assert.deepEqual(films.store.local_movie_cache_9, full);
        await new MovieCacheService({ db: open }).cacheMovie({ kinopoiskId: 9, name: 'Свежий', persons: [{ name: 'Актёр' }] }, true);
        const { name, lastRatingsParsedAt, votes } = films.store.local_movie_cache_9;
        assert.deepEqual([name, lastRatingsParsedAt, votes], ['Свежий', 5, { kp: 900 }], 'a full film replaces it, the parsed scores stay');
        delete globalThis.firebase;
        delete globalThis.KINOPOISK_CONFIG;

        // 3. IdMappingService.pruneMappingCache protects manual/verified entries while capping automatic ones
        const rawMap = {
            'movie:1': { kpId: 10, source: 'manual_verified_override', updatedAt: 1 },
            'movie:2': { kpId: 20, userChosen: true, updatedAt: 2 },
            'movie:3': { kpId: 30, updatedAt: 100 },
            'movie:4': { kpId: 40, updatedAt: 200 },
            'movie:5': { kpId: 50, updatedAt: 300 }
        };
        const pruned = IdMappingService.pruneMappingCache(rawMap, 3, now);
        assert.ok(pruned['movie:1'], 'manual_verified_override must never be evicted');
        assert.ok(pruned['movie:2'], 'userChosen must never be evicted');
        assert.ok(pruned['movie:5'], 'newest automatic entry kept');
        assert.equal(pruned['movie:3'], undefined, 'oldest automatic entry evicted');
        assert.equal(pruned['movie:4'], undefined, 'second oldest automatic entry evicted');

        // 4. Utils.writeTtlCache bounds entries per prefix in localStorage
        const lsForTtl = createMockLocalStorage();
        globalThis.localStorage = lsForTtl;
        for (let i = 1; i <= 8; i++) {
            Utils.writeTtlCache(`kp_trailer_cache_${i}`, { id: i }, { maxEntriesPerPrefix: 5 });
        }
        const trailerKeys = lsForTtl.keys().filter(k => k.startsWith('kp_trailer_cache_'));
        assert.equal(trailerKeys.length, 5, 'TTL cache prefix bounded at maxEntriesPerPrefix');
        assert.ok(lsForTtl.getItem('kp_trailer_cache_8'), 'most recently written entry preserved');

        console.log('Storage bounds and migration tests passed');
    } finally {
        globalThis.chrome = prevChrome;
        globalThis.localStorage = prevLocalStorage;
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
