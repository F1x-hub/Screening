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
