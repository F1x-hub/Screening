import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import Utils from '../src/shared/utils/Utils.js';
import {
    CHECK_INTERVAL_MS,
    getUnreadReactions,
    toMillis,
    ReactionNotificationCenter
} from '../src/shared/components/ReactionNotifications.js';

console.log('🧪 Running reaction notification center tests...');

globalThis.Utils = { avatarHtml: Utils.avatarHtml, removeAfterExit: node => node.remove() };

const timestamp = ms => ({ toMillis: () => ms });

function createDb(data) {
    const stats = { reads: 0, updates: [] };
    return {
        stats,
        collection: name => ({
            doc: id => ({
                async get() {
                    stats.reads += 1;
                    return { exists: Boolean(data), data: () => data };
                },
                async update(patch) {
                    stats.updates.push({ name, id, patch });
                }
            })
        })
    };
}

function createStorage() {
    const values = new Map();
    return {
        values,
        get: async key => values.get(key) ?? null,
        set: async (key, value) => { values.set(key, JSON.parse(JSON.stringify(value))); },
        remove: async key => { values.delete(key); }
    };
}

const inbox = {
    reactionsReadAt: timestamp(1000),
    reactions: [
        {
            key: 'r1_a', movieId: '662551', movieName: 'Хелтер-скелтер',
            reactorName: '<img src=x onerror=alert(1)>', reactorPhoto: 'javascript:alert(1)',
            reactions: [{ id: 'laugh', emoji: '😂', label: 'Funny' }], createdAt: timestamp(3000)
        },
        { key: 'r2_b', movieId: '1', movieName: 'Old', reactions: [], createdAt: timestamp(500) },
        { key: 'r3_c', movieId: '2', movieName: 'Newer', reactions: [], createdAt: { seconds: 4, nanoseconds: 0 } },
        { key: 'r4_d', movieId: '3', reactions: [], createdAt: timestamp(2000) },
        { key: 'r5_e', movieId: '4', reactions: [], createdAt: timestamp(2500) }
    ]
};

(async () => {
    assert.equal(toMillis({ seconds: 2, nanoseconds: 500000000 }), 2500);
    assert.equal(toMillis(null), 0);

    const unread = getUnreadReactions(inbox);
    assert.deepEqual(unread.map(item => item.key), ['r3_c', 'r1_a', 'r5_e', 'r4_d'],
        'only entries newer than the read stamp, newest first');
    assert.equal(unread.find(item => item.key === 'r1_a').reactorPhoto, null, 'non-https photos are dropped');
    assert.deepEqual(getUnreadReactions(null), []);

    const dom = new JSDOM('<!doctype html><body></body>');
    const document = dom.window.document;
    const storage = createStorage();
    const db = createDb(inbox);
    let now = Date.UTC(2026, 11, 25);
    // The row is a link: the browser follows it by itself.
    const followed = [];
    document.addEventListener('click', event => {
        const link = event.target.closest('a[href]');
        if (link) followed.push(link.getAttribute('href'));
        event.preventDefault();
    });
    const options = {
        db,
        storage,
        document,
        now: () => now,
        serverTimestamp: () => 'SERVER_TIME',
        movieUrl: id => `movie:${id}`
    };

    const center = new ReactionNotificationCenter(options);
    const shown = await center.checkOnOpen('owner');
    assert.equal(shown.length, 4);
    assert.equal(db.stats.reads, 1, 'one document read on open');
    const card = document.getElementById('reactionInbox');
    assert(card, 'the card is rendered');
    assert.equal(card.querySelectorAll('.reaction-inbox__item').length, 3, 'at most three entries are listed');
    assert.equal(card.querySelector('.reaction-inbox__more').textContent, 'Ещё 1');
    card.querySelector('.reaction-inbox__more').click();
    assert.equal(card.querySelectorAll('.reaction-inbox__item').length, 4, '«Ещё 1» opens the rest in place');
    assert.equal(card.querySelector('.reaction-inbox__more').hidden, true);
    assert.equal(card.querySelectorAll('img[src="x"]').length, 0, 'provider text is never parsed as HTML');
    assert.match(card.textContent, /Хелтер-скелтер/);

    // The same page does not check twice.
    assert.equal((await center.checkOnOpen('owner')).length, 0);
    assert.equal(db.stats.reads, 1);

    // Another page within the interval reuses the shared result: no read.
    document.getElementById('reactionInbox').remove();
    const secondPage = new ReactionNotificationCenter(options);
    now += CHECK_INTERVAL_MS - 1;
    assert.equal((await secondPage.checkOnOpen('owner')).length, 4);
    assert.equal(db.stats.reads, 1, 'pages opened within the interval reuse the cached inbox');

    // An opened entry is read here; the others wait on the next pages. The database is not told yet.
    const settled = () => new Promise(resolve => setTimeout(resolve, 0));
    const keysOf = entries => entries.map(item => item.key);
    document.querySelector('.reaction-inbox__item').click();
    await settled();
    assert.deepEqual(followed, ['movie:2']);
    assert.deepEqual(db.stats.updates, []);
    document.getElementById('reactionInbox').remove();
    const thirdPage = new ReactionNotificationCenter(options);
    assert.deepEqual(keysOf(await thirdPage.checkOnOpen('owner')), ['r1_a', 'r5_e', 'r4_d'], 'the opened one is gone, the rest are kept');
    assert.equal(db.stats.reads, 1);

    // With the wheel the page stays, and so does the card.
    document.querySelector('.reaction-inbox__item').dispatchEvent(new dom.window.MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await settled();
    assert.deepEqual([...document.querySelectorAll('.reaction-inbox__item')].map(row => row.dataset.key), ['r5_e', 'r4_d']);
    document.getElementById('reactionInbox').remove();

    // After the interval the inbox is read again (one read): what was opened stays read.
    now += CHECK_INTERVAL_MS + 1;
    const later = new ReactionNotificationCenter(options);
    assert.deepEqual(keysOf(await later.checkOnOpen('owner')), ['r5_e', 'r4_d']);
    assert.equal(db.stats.reads, 2);

    // Closing the card marks the whole inbox read with one write.
    document.querySelector('.reaction-inbox button').click();
    await settled();
    assert.deepEqual(db.stats.updates, [{
        name: 'userNotifications', id: 'owner', patch: { reactionsReadAt: 'SERVER_TIME' }
    }]);
    assert.equal(document.getElementById('reactionInbox'), null, 'the card closes');
    assert.equal((await new ReactionNotificationCenter(options).checkOnOpen('owner')).length, 0, 'read entries are not shown again');
    assert.equal(db.stats.reads, 2);

    // Another account of this browser starts with nothing seen, and opening its last entry closes the card.
    const only = { reactions: [{ key: 'r9_z', movieId: '5', ratingId: 'mine', reactions: [], createdAt: timestamp(100) }] };
    const otherDb = createDb(only);
    const links = [];
    later.db = otherDb;
    later.movieUrl = (id, ratingId) => { links.push([id, ratingId]); return `movie:${id}`; };
    assert.deepEqual(keysOf(await later.checkOnOpen('other')), ['r9_z']);
    assert.deepEqual(links, [['5', 'mine']], 'the row leads to the rating that got the reaction');
    document.querySelector('.reaction-inbox__item').click();
    await settled();
    assert.equal(otherDb.stats.updates.length, 1, 'the last opened entry marks the inbox read');
    assert.equal(document.getElementById('reactionInbox'), null);

    // The page was left before its stamp was stored: what was seen stays seen,
    // the stamp is repeated, and only what came later is shown.
    {
        const cutStorage = createStorage();
        const cutDb = createDb(inbox);
        const cut = { ...options, storage: cutStorage, db: cutDb };
        await new ReactionNotificationCenter(cut).checkOnOpen('owner');
        cutDb.collection = name => ({ doc: id => ({
            get: async () => ({ exists: true, data: () => inbox }),
            update: () => { cutDb.stats.updates.push({ name, id }); return new Promise(() => {}); }
        }) });
        document.querySelector('.reaction-inbox button').click();
        await settled();
        assert.equal(cutDb.stats.updates.length, 1);
        now += CHECK_INTERVAL_MS + 1;
        assert.deepEqual(await new ReactionNotificationCenter(cut).checkOnOpen('owner'), []);
        assert.equal(cutDb.stats.updates.length, 2, 'the stamp is written again');
        now += CHECK_INTERVAL_MS + 1;
        cutDb.collection = () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({
            ...inbox, reactions: [...inbox.reactions, { key: 'new', movieId: '9', reactions: [], createdAt: timestamp(9000) }]
        }) }) }) });
        assert.deepEqual(keysOf(await new ReactionNotificationCenter(cut).checkOnOpen('owner')), ['new']);
        document.getElementById('reactionInbox').remove();
    }

    // A failed read shows nothing and does not throw.
    const failing = new ReactionNotificationCenter({
        ...options,
        storage: createStorage(),
        db: { collection: () => ({ doc: () => ({ get: async () => { throw new Error('offline'); } }) }) }
    });
    const originalWarn = console.warn;
    console.warn = () => {};
    assert.deepEqual(await failing.checkOnOpen('owner'), []);
    console.warn = originalWarn;

    console.log('✅ Reaction notification center tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
