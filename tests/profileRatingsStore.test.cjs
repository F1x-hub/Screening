/**
 * RatingService keeps a person's ratings in chrome.storage and asks the database only for changes. The
 * marks on cards are drawn from the kept ones first and again only when the database or another tab
 * has other scores.
 */
const assert = require('node:assert/strict');

class Timestamp {
    constructor(seconds, nanoseconds) { this.seconds = seconds; this.nanoseconds = nanoseconds; }
    static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6); }
    toMillis() { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
}
global.firebase = { firestore: { Timestamp } };

const store = {};
const listeners = [];
global.chrome = {
    storage: {
        local: {
            async get(keys) {
                assert.notEqual(keys, null, 'the whole storage is never read');
                return Object.fromEntries([].concat(keys).filter(key => key in store).map(key => [key, structuredClone(store[key])]));
            },
            async getKeys() { return Object.keys(store); },
            async set(values) {
                const saved = JSON.parse(JSON.stringify(values));
                Object.assign(store, saved);
                listeners.forEach(listener => listener(Object.fromEntries(Object.entries(saved).map(([key, newValue]) => [key, { newValue }])), 'local'));
            },
            async remove(keys) { for (const key of [].concat(keys)) delete store[key]; }
        },
        onChanged: { addListener: listener => listeners.push(listener) }
    }
};

const RatingService = require('../src/shared/services/RatingService.js');

const at = ms => new Date(ms).toISOString();
const settle = () => new Promise(setImmediate);
let docs = [];
let read = 0;
let queries = 0;
let countValue = userId => docs.filter(doc => doc.userId === userId).length;
let silent = false;
const firebaseManager = {
    db: null,
    getCurrentUser: () => ({ uid: 'u1' }),
    countDocuments: async (collection, { value }) => (silent ? null : countValue(value)),
    async queryFields(collection, { where }) {
        queries++;
        if (silent) throw Object.assign(new Error('no answer'), { code: 'unavailable' });
        const rows = docs.filter(doc => where.every(([field, operator, value]) => (operator === '=='
            ? doc[field] === value
            : Date.parse(doc[field]) >= value.getTime())));
        read += rows.length;
        return { rows: rows.map(row => ({ ...row })), next: null };
    }
};
const makeService = () => new RatingService(firebaseManager);
const key = RatingService.storeKey('u1');
const find = (ratings, id) => ratings.find(rating => rating.id === id);

(async () => {
    docs = [
        { id: 'r1', userId: 'u1', movieId: 1, rating: 7, createdAt: at(1000), updatedAt: at(1000) },
        { id: 'r2', userId: 'u1', movieId: 2, rating: 9, createdAt: at(2000), updatedAt: at(2000) },
        { id: 'r3', userId: 'u1', movieId: 3, rating: 5, createdAt: at(3000) }, // legacy: no updatedAt
        { id: 'x1', userId: 'u2', movieId: 1, rating: 4, createdAt: at(500), updatedAt: at(500) }
    ];

    // First visit: a full read, kept with the newest server time seen.
    let ratings = await makeService().readUserRatings('u1');
    assert.equal(ratings.length, 3);
    assert.equal(read, 3);
    assert.ok(key.startsWith('profile_cache_'), 'sign-out clears profile_cache_* keys');
    assert.equal(store[key].syncedAt, 3000);
    assert.ok(find(ratings, 'r1').createdAt instanceof Timestamp, 'a light read brings text, the pages expect Timestamps');

    // Nothing changed: only the newest document comes back, not all of them.
    read = 0;
    ratings = await makeService().readUserRatings('u1');
    assert.equal(ratings.length, 3);
    assert.ok(read < 3, `unchanged ratings are not read again (${read} documents)`);
    assert.ok(find(ratings, 'r1').createdAt instanceof Timestamp, 'timestamps come back as Timestamps');

    // A new rating and a changed score arrive as the difference.
    docs.push({ id: 'r4', userId: 'u1', movieId: 4, rating: 8, createdAt: at(5000), updatedAt: at(5000) });
    Object.assign(find(docs, 'r1'), { rating: 10, updatedAt: at(6000) });
    ratings = await makeService().readUserRatings('u1');
    assert.equal(ratings.length, 4);
    assert.equal(find(ratings, 'r1').rating, 10);
    assert.equal(store[key].syncedAt, 6000);

    // A review text edit sets only contentUpdatedAt; it is picked up too.
    Object.assign(find(docs, 'r3'), { comment: 'new text', contentUpdatedAt: at(7000) });
    ratings = await makeService().readUserRatings('u1');
    assert.equal(find(ratings, 'r3').comment, 'new text');

    // A deletion: the count no longer matches, so everything is read again.
    docs = docs.filter(doc => doc.id !== 'r2');
    read = 0;
    ratings = await makeService().readUserRatings('u1');
    assert.deepEqual(ratings.map(rating => rating.id).sort(), ['r1', 'r3', 'r4']);
    assert.ok(read >= 3, 'a deletion falls back to the full read');

    // No count: the full read, never a guess.
    const counted = countValue;
    countValue = () => null;
    read = 0;
    ratings = await makeService().readUserRatings('u1');
    assert.equal(ratings.length, 3);
    assert.ok(read >= 3);
    countValue = counted;

    // A silent database is not asked for everything after it did not give the difference.
    silent = true;
    queries = 0;
    await assert.rejects(makeService().readUserRatings('u1'), { code: 'unavailable' });
    assert.equal(queries, 2);

    // Whoever asks within a minute shares the read; a failed one is not kept, a change starts a new one.
    {
        const service = makeService();
        await assert.rejects(service.loadUserRatings('u1'));
        silent = false;
        const first = service.loadUserRatings('u1');
        assert.equal(service.loadUserRatings('u1'), first);
        await first;
        await service.invalidateRatingsCache('u1');
        assert.notEqual(service.loadUserRatings('u1'), first);
        await service.loadUserRatings('u1');
    }

    // The kept ratings follow a write of this browser before the database is asked.
    {
        const service = makeService();
        await service.invalidateRatingsCache('u1', { id: 'r1', movieId: 1, rating: 6 });
        await service.invalidateRatingsCache('u1', { id: 'u1_9', movieId: 9, rating: 8 });
        await service.invalidateRatingsCache('u1', { id: 'r3' });
        const kept = await service.readKeptRatings('u1');
        assert.deepEqual([...service.scoresOf(kept.ratings)].sort(), [['1', 6], ['4', 8], ['9', 8]]);
        assert.equal(service.newestFirst(kept.ratings)[0].movieId, 9, 'the rating just given is the newest');
        assert.equal(kept.syncedAt, 7000, 'the next read still asks for everything the database changed since');
        await makeService().readUserRatings('u1');
    }

    // The marks on cards: the kept scores at once, the database's only when they differ, another tab's when they come.
    {
        const service = makeService();
        const drawn = [];
        const draw = scores => drawn.push(Object.fromEntries(scores));
        await service.followScores('u1', draw);
        assert.deepEqual(drawn, [{ 1: 10, 3: 5, 4: 8 }], 'the same scores are not drawn twice');
        Object.assign(find(docs, 'r4'), { rating: 3, updatedAt: at(8000) });
        service.forgetUserRatings('u1');
        drawn.length = 0;
        const following = service.followScores('u1', draw);
        await settle();
        assert.deepEqual(drawn[0], { 1: 10, 3: 5, 4: 8 }, 'the kept ones do not wait for the database');
        await following;
        assert.deepEqual(drawn.at(-1), { 1: 10, 3: 5, 4: 3 });
        drawn.length = 0;
        await makeService().invalidateRatingsCache('u1', { id: 'r3', movieId: 3, rating: 7 });
        assert.deepEqual(drawn.at(-1), { 1: 10, 3: 7, 4: 3 });

        // A page that shows these scores already hears only of other ones.
        drawn.length = 0;
        await service.followScores('u1', draw, new Map([['1', 10], ['3', 7], ['4', 3]]));
        assert.equal(drawn.length > 0, true, 'the database still has 5 for the third film');
        silent = true;
        await assert.rejects(makeService().followScores('u1', draw), { code: 'unavailable' });
    }

    // A choice made once takes the kept scores without waiting; with none kept it waits for the database.
    {
        const { warn } = console;
        console.warn = () => {};
        assert.equal((await makeService().getScores('u1')).get('1'), 10, 'a silent database does not matter');
        await settle();
        console.warn = warn;
        await assert.rejects(makeService().getScores('u2'), { code: 'unavailable' });
        silent = false;
        assert.deepEqual([...await makeService().getScores('u2')], [['1', 4]]);
    }

    // One score for a film, whichever way its ID was written; the record of the person and the film wins over an older kind.
    {
        const service = makeService();
        const scores = service.scoresOf([
            { id: 'legacy', userId: 'u1', movieId: '101', rating: 2 }, { id: 'u1_101', userId: 'u1', movieId: 101, rating: 4 },
            { id: 'old', userId: 'u1', movieId: '102', rating: '5' }, { id: 'broken', userId: 'u1', rating: 8 }, { id: 'u1_103', userId: 'u1', movieId: 103, rating: 0 }
        ]);
        assert.deepEqual([...scores], [['101', 4], ['102', 5]]);
    }

    // The film page's first frame: the kept score of one film. Its texts may be older than the database's, so they stay unknown.
    {
        const service = makeService();
        const now = firebase.firestore.Timestamp.fromMillis(9000);
        await service.keepRatings('u9', [
            { id: 'legacy', userId: 'u9', movieId: '7', rating: 2, comment: 'old', createdAt: now },
            { id: 'u9_7', userId: 'u9', movieId: 7, rating: 6, comment: 'text', createdAt: now }
        ]);
        assert.deepEqual(await service.readKeptRating('u9', '7'), { id: 'u9_7', rating: 6, comment: undefined, review: undefined });
        assert.equal(await service.readKeptRating('u9', 8), null);
        assert.equal(await service.readKeptRating('nobody', 7), null);
        delete store[RatingService.storeKey('u9')];
    }

    // One's own ratings stay whoever's profile is opened; of the others only the last few.
    {
        for (let person = 10; person < 20; person++) {
            docs.push({ id: `p${person}`, userId: `u${person}`, movieId: 1, rating: 5, createdAt: at(person), updatedAt: at(person) });
            await makeService().readUserRatings(`u${person}`);
            const own = RatingService.storeKey(`u${person}`);
            store[own].savedAt = person;
        }
        const kept = Object.keys(store).filter(name => name.startsWith(RatingService.STORE_PREFIX));
        assert.ok(kept.includes(key));
        assert.equal(kept.length <= RatingService.STORE_LIMIT + 1, true, `${kept.length} people are kept`);
        assert.ok(kept.includes(RatingService.storeKey('u19')) && !kept.includes(RatingService.storeKey('u10')));
    }

    console.log('profileRatingsStore.test.cjs: all tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
