const assert = require('assert/strict');

global.RatingConfig = require('../src/shared/config/rating.config.js');
global.firebase = {
    firestore: {
        FieldValue: {
            serverTimestamp: () => ({ __serverTimestamp: true })
        }
    }
};

global.Utils = { getDisplayName: (profile, user) => profile?.displayName || user.displayName };

const RatingService = require('../src/shared/services/RatingService.js');

function createDocument(id, data, exists = true) {
    return {
        id,
        exists,
        data: () => data
    };
}

function createTransactionDb(document) {
    const updates = [];
    const ratingRef = {
        id: document.id,
        get: async () => document
    };
    const db = {
        updates,
        collection(name) {
            assert.equal(name, 'ratings');
            return {
                doc(id) {
                    assert.equal(String(id), document.id);
                    return ratingRef;
                }
            };
        },
        async runTransaction(callback) {
            const transaction = {
                get: async () => document,
                update: (ref, data) => updates.push({ ref, data })
            };
            return callback(transaction);
        }
    };
    return db;
}

async function testTextOnlyUpdatePreservesAggregateFields() {
    const document = createDocument('user-1_42', {
        userId: 'user-1',
        movieId: 42,
        rating: 8,
        comment: 'старый комментарий',
        review: 'старая рецензия',
        updatedAt: { seconds: 123 },
        createdAt: { seconds: 100 }
    });
    const db = createTransactionDb(document);
    const service = new RatingService({ db });
    service.invalidateRatingsCache = async () => {};

    const result = await service.updateRatingText('user-1', document.id, {
        comment: 'новый\r\nкомментарий',
        review: ''
    });

    assert.equal(db.updates.length, 1);
    assert.deepEqual(db.updates[0].data.comment, 'новый\nкомментарий');
    assert.equal(db.updates[0].data.review, '');
    assert.ok(db.updates[0].data.contentUpdatedAt);
    assert.equal(Object.hasOwn(db.updates[0].data, 'rating'), false);
    assert.equal(Object.hasOwn(db.updates[0].data, 'movieId'), false);
    assert.equal(Object.hasOwn(db.updates[0].data, 'updatedAt'), false);
    assert.equal(result.review, '');
    assert.equal(result.hasReview, false);
}

async function testTextOnlyUpdateRejectsInvalidOwnerAndLength() {
    const document = createDocument('user-1_42', {
        userId: 'user-1',
        movieId: 42,
        rating: 8
    });
    const service = new RatingService({ db: createTransactionDb(document) });

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
        await assert.rejects(
            service.updateRatingText('user-2', document.id, { review: 'текст' }),
            /Only the rating owner can edit its text/
        );
        await assert.rejects(
            service.updateRatingText('user-1', document.id, { review: 'x'.repeat(5001) }),
            /5000 characters or less/
        );
    } finally {
        console.error = originalConsoleError;
    }
}

async function testReadModelsAreCompactByDefault() {
    const docs = [
        createDocument('user-1_42', {
            userId: 'user-1', movieId: 42, rating: 9,
            review: 'полный текст', createdAt: new Date('2026-01-02')
        })
    ];
    const db = {
        collection() {
            return {
                where() {
                    return { get: async () => ({ forEach: callback => docs.forEach(callback) }) };
                }
            };
        }
    };
    const service = new RatingService({ db });
    const compact = await service.getMovieRatings(42);
    const full = await service.getMovieRatings(42, 20, { includeReview: true });

    assert.equal(compact[0].hasReview, true);
    assert.equal(compact[0].reviewLength, 12);
    assert.equal(Object.hasOwn(compact[0], 'review'), false);
    assert.equal(full[0].review, 'полный текст');
}

/** What the rating dialog asks for becomes one write, with only the texts that were edited. */
async function testDialogRequestWritesWhatChanged() {
    const profile = { displayName: 'Анна', photoURL: 'anna.png' };
    const service = new RatingService({ db: {}, getCurrentUser: () => null, getUserService: () => ({ getUserProfile: async () => profile }) });
    const writes = [];
    service.addOrUpdateRating = async (...args) => { writes.push(args); return { id: 'user-1_42' }; };
    service.updateRatingText = async (...args) => { writes.push(args); return { id: 'user-1_42' }; };
    const user = { uid: 'user-1', displayName: 'Anna', photoURL: 'google.png' };
    const movie = { kinopoiskId: 42 };
    const stored = {
        rating: 7, comment: 'старый', review: 'рецензия', existingId: 'user-1_42',
        ratingChanged: false, commentChanged: false, reviewChanged: false
    };
    const write = async changes => {
        await service.saveRequest(user, 42, movie, { ...stored, ...changes });
        return writes.pop();
    };

    assert.deepEqual(await write({ comment: 'новый', commentChanged: true }), ['user-1', 'user-1_42', { comment: 'новый' }],
        'a text edit does not touch the score');
    assert.deepEqual(await write({ review: '', reviewChanged: true }), ['user-1', 'user-1_42', { review: '' }],
        'a cleared review is written');
    assert.deepEqual(await write({ rating: 9, ratingChanged: true }), ['user-1', 'Анна', 'anna.png', 42, 9, null, movie, {}],
        'a new score sends no text the user left alone');
    assert.deepEqual(
        await write({ rating: 6, comment: '', review: 'мысль', existingId: null, ratingChanged: true, reviewChanged: true }),
        ['user-1', 'Анна', 'anna.png', 42, 6, null, movie, { review: 'мысль' }]
    );
    assert.equal(writes.length, 0, 'one write each');
}

/** The dialog may save a score before it has read the comment: the stored one stays. */
async function testScoreKeepsTheStoredComment() {
    const document = createDocument('user-1_42', { userId: 'user-1', movieId: 42, rating: 8, comment: 'не трогать', review: 'тоже' });
    const db = createTransactionDb(document);
    const service = new RatingService({ db });
    Object.assign(service, {
        getRating: async () => null,
        resolveMovieDataForRating: async () => null,
        invalidateRatingsCache: async () => {}
    });

    const saved = await service.addOrUpdateRating('user-1', 'Анна', '', 42, 9, null);
    assert.equal(db.updates[0].data.rating, 9);
    assert.equal(db.updates[0].data.comment, 'не трогать');
    assert.equal(Object.hasOwn(db.updates[0].data, 'review'), false);
    assert.equal(saved.comment, 'не трогать');
}

/** A page closed in the middle of a save leaves the request in the draft; the next page ends it. */
async function testNextPageEndsInterruptedSaves() {
    const service = new RatingService({ db: {} });
    const key = service.draftKey('user-1', 42);
    const request = { rating: 9, existingId: null, ratingChanged: true };
    const draft = { rating: 9, comment: null, review: 'мысль' };
    const useStorage = items => {
        const text = Object.fromEntries(Object.entries(items).map(([name, value]) => [name, JSON.stringify(value)]));
        global.localStorage = Object.defineProperties(text, {
            getItem: { value(name) { return this[name] ?? null; } },
            setItem: { value(name, value) { this[name] = value; } },
            removeItem: { value(name) { delete this[name]; } }
        });
    };
    const kept = name => JSON.parse(localStorage.getItem(name));
    let saves = [];
    let answer = async () => {};
    service.saveRequest = async (user, movieId, _movie, asked) => { saves.push([user.uid, movieId, asked.rating]); return answer(); };

    const onlyText = service.draftKey('user-1', 43);
    const otherAccount = service.draftKey('user-2', 42);
    useStorage({ [key]: { ...draft, request }, [onlyText]: draft, [otherAccount]: { ...draft, request }, theme: 'dark' });
    await service.finishSaves({ uid: 'user-1' });
    assert.deepEqual(saves, [['user-1', 42, 9]], 'only the request of this account is sent');
    assert.equal(kept(key), null);
    assert.deepEqual(kept(onlyText), draft, 'a text that was never saved stays a draft');
    assert.ok(kept(otherAccount).request);

    // A save that still runs in another tab holds the lock and removes its request itself.
    saves = [];
    useStorage({ [key]: { ...draft, request } });
    let release;
    const running = navigator.locks.request(key, () => new Promise(resolve => { release = resolve; }));
    const finished = service.finishSaves({ uid: 'user-1' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(saves, []);
    localStorage.removeItem(key);
    release();
    await Promise.all([running, finished]);
    assert.deepEqual(saves, [], 'the same rating is not written twice');

    // No network: the next page tries again. Refused by the rules: only the draft is left.
    const failure = code => Object.assign(new Error('Failed to save rating'), { cause: { code } });
    useStorage({ [key]: { ...draft, request } });
    answer = async () => { throw failure('unavailable'); };
    await service.finishSaves({ uid: 'user-1' });
    assert.ok(kept(key).request);
    answer = async () => { throw failure('permission-denied'); };
    await service.finishSaves({ uid: 'user-1' });
    assert.deepEqual(kept(key), draft);

    // A text typed while the old request was on its way is not thrown away with it.
    const newer = { rating: null, comment: null, review: 'дописал' };
    useStorage({ [key]: { ...draft, request } });
    answer = async () => localStorage.setItem(key, JSON.stringify(newer));
    await service.finishSaves({ uid: 'user-1' });
    assert.deepEqual(kept(key), newer);
    delete global.localStorage;
}

Promise.resolve()
    .then(testTextOnlyUpdatePreservesAggregateFields)
    .then(testDialogRequestWritesWhatChanged)
    .then(testScoreKeepsTheStoredComment)
    .then(testNextPageEndsInterruptedSaves)
    .then(testTextOnlyUpdateRejectsInvalidOwnerAndLength)
    .then(testReadModelsAreCompactByDefault)
    .then(() => console.log('Rating review service tests passed'))
    .catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
