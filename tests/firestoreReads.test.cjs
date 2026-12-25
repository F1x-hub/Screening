// Firestore reads: a list is asked of the server, and a read refused for want of a connection is tried
// again over a new one.
// Named fields of many documents come from the REST API with the same patience.
// Who is here: a saved sign-in that was not restored in time is a failure, not a guest.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/shared/firestore.js'), 'utf8');
let now = 0;
const pauses = [];
const sandbox = {
    console, URL, AbortSignal,
    firebase: { app: () => ({ options: { projectId: 'demo' } }) },
    navigator: { onLine: true },
    window: { dispatchEvent() {}, firebaseManager: {} },
    CustomEvent: class {},
    Date: class extends Date { static now() { return now; } },
    // The clock moves only by the pauses between the attempts.
    setTimeout: (done, ms) => { pauses.push(ms); now += ms; queueMicrotask(done); }
};
vm.createContext(sandbox);
vm.runInContext(`${source}\nthis.FirebaseManager = FirebaseManager;`, sandbox);
const { FirebaseManager } = sandbox;

const refused = () => Object.assign(new Error('offline'), { code: 'unavailable' });

/** The SDK's two readable types; `answers` holds an error to refuse with or a result, one per attempt. */
function sdk(answers) {
    const asked = [];
    const network = [];
    const firestore = {
        disableNetwork: async () => { network.push('off'); },
        enableNetwork: async () => { network.push('on'); }
    };
    const get = async function (options) {
        asked.push(options?.source || 'default');
        const answer = answers.length > 1 ? answers.shift() : answers[0];
        if (answer instanceof Error) throw answer;
        return answer;
    };
    class Query { firestore = firestore; get(options) { return get.call(this, options); } }
    class CollectionReference extends Query {}
    class DocumentReference { firestore = firestore; get(options) { return get.call(this, options); } }
    FirebaseManager.askTheServer({ Query, DocumentReference });
    pauses.length = 0;
    return { asked, network, Query, CollectionReference, DocumentReference };
}

(async () => {
    // Without a server the SDK would answer a plain query with an empty list.
    {
        const { asked, network, Query, CollectionReference, DocumentReference } = sdk(['answer']);
        assert.equal(await new Query().get(), 'answer');
        await new CollectionReference().get();
        await new DocumentReference().get();
        await new Query().get({ source: 'cache' });
        assert.deepEqual(asked, ['server', 'server', 'default', 'cache']);
        assert.deepEqual(pauses, []);
        assert.deepEqual(network, [], 'a working connection is left alone');
    }

    // A connection that comes back within a few seconds is not a failure. The SDK's own pauses between its
    // attempts grow up to a minute, so every attempt opens the connection anew.
    {
        const { asked, network, Query } = sdk([refused(), refused(), 'answer']);
        assert.equal(await new Query().get(), 'answer');
        assert.equal(asked.length, 3);
        assert.deepEqual(pauses, [500, 1000]);
        assert.deepEqual(network, ['off', 'on', 'off', 'on']);
    }

    // Reads that failed together open one connection: a second one would break the reads of the first.
    {
        const { network, Query, DocumentReference } = sdk([refused(), refused(), refused(), 'answer']);
        assert.deepEqual(await Promise.all([new Query().get(), new Query().get(), new DocumentReference().get()]),
            ['answer', 'answer', 'answer']);
        assert.deepEqual(network, ['off', 'on']);
    }

    // One that does not is reported, within the time a page can wait.
    {
        const { DocumentReference } = sdk([refused()]);
        await assert.rejects(new DocumentReference().get(), { code: 'unavailable' });
        assert.ok(pauses.reduce((sum, ms) => sum + ms, 0) <= FirebaseManager.READ_RETRY_MS);
    }

    // The SDK gives up on a silent server after ten seconds by itself: no more waiting on top of that.
    {
        const { asked, Query } = sdk([refused()]);
        const { get } = Query.prototype;
        const slow = new Query();
        const reading = get.call(slow);
        now += 10000;
        await assert.rejects(reading, { code: 'unavailable' });
        assert.equal(asked.length, 1);
    }

    // No network at all, and refusals of another kind, are answered at once.
    {
        sandbox.navigator.onLine = false;
        const offline = sdk([refused()]);
        await assert.rejects(new offline.Query().get(), { code: 'unavailable' });
        assert.equal(offline.asked.length, 1);
        sandbox.navigator.onLine = true;
        const denied = sdk([Object.assign(new Error('denied'), { code: 'permission-denied' })]);
        await assert.rejects(new denied.Query().get(), { code: 'permission-denied' });
        assert.equal(denied.asked.length, 1);
    }

    // Named fields: one request for up to 300 documents, plain values, null for a document that is not there.
    {
        const manager = Object.create(FirebaseManager.prototype);
        const base = 'projects/demo/databases/(default)/documents/movies/';
        const requests = [];
        const answers = [];
        sandbox.fetch = async (url, { body }) => {
            requests.push({ url, body: JSON.parse(body) });
            const answer = answers.length > 1 ? answers.shift() : answers[0];
            if (answer instanceof Error) throw answer;
            return typeof answer === 'number' ? { ok: false, status: answer } : { ok: true, json: async () => answer };
        };
        const film = [
            { found: { name: `${base}1`, fields: {
                name: { stringValue: 'Дюна' }, year: { integerValue: '2021' }, isSeries: { booleanValue: false }, kpRating: { doubleValue: 7.9 },
                genres: { arrayValue: { values: [{ stringValue: 'фантастика' }] } }, empty: { arrayValue: {} }, backdrop: { nullValue: null },
                rating: { mapValue: { fields: { kp: { doubleValue: 7.9 } } } }
            } } },
            { missing: `${base}2` }, { readTime: '2026-12-23T00:00:00Z' }
        ];
        answers.push(film);
        const found = await manager.readFields('movies', ['1', '2'], ['name', 'year']);
        assert.deepEqual(JSON.parse(JSON.stringify([...found])), [
            ['1', { name: 'Дюна', year: 2021, isSeries: false, kpRating: 7.9, genres: ['фантастика'], empty: [], backdrop: null, rating: { kp: 7.9 } }],
            ['2', null]
        ]);
        assert.match(requests[0].url, /\/v1\/projects\/demo\/databases\/\(default\)\/documents:batchGet$/);
        assert.deepEqual(requests[0].body, { documents: [`${base}1`, `${base}2`], mask: { fieldPaths: ['name', 'year'] } });

        requests.length = 0;
        await manager.readFields('movies', Array.from({ length: 700 }, (_, index) => String(index)), ['name']);
        assert.deepEqual(requests.map(request => request.body.documents.length), [300, 300, 100]);
        requests.length = 0;
        assert.equal((await manager.readFields('movies', [], ['name'])).size, 0);
        assert.equal(requests.length, 0, 'nothing to ask');

        // A server in trouble is asked again; a refusal is not.
        answers.splice(0, 1, 503, new TypeError('Failed to fetch'), film);
        assert.equal((await manager.readFields('movies', ['1'], ['name'])).get('1').year, 2021);
        assert.equal(requests.length, 3);
        requests.length = 0;
        answers.splice(0, answers.length, 403);
        await assert.rejects(manager.readFields('movies', ['1'], ['name']), /403/);
        assert.equal(requests.length, 1);
        answers.splice(0, answers.length, 503);
        await assert.rejects(manager.readFields('movies', ['1'], ['name']), { code: 'unavailable' });

        // A query: named fields, one document more than asked for to know that there is a next part, and
        // the exact place to go on from: a time keeps its microseconds.
        const rated = (id, time) => ({ document: { name: `${base}${id}`, fields: { avgRating: { doubleValue: 8.5 }, lastRatingUpdatedAt: { timestampValue: time } } } });
        const page = [rated('7', '2026-12-20T10:00:00.123456Z'), rated('5', '2026-12-19T10:00:00Z'), rated('3', '2026-12-18T10:00:00Z')];
        requests.length = 0;
        answers.splice(0, answers.length, page);
        const query = {
            where: [['hasCommunityRating', '==', true], ['avgRating', '>=', 5.5], ['avgRating', '<=', 9], ['movieId', 'in', [7, '7']],
                ['lastRatingUpdatedAt', '>=', new sandbox.Date('2026-12-01T00:00:00Z')]],
            orderBy: [['lastRatingUpdatedAt', 'desc'], ['__name__', 'desc']], limit: 2
        };
        const first = JSON.parse(JSON.stringify(await manager.queryFields('movies', query, ['avgRating', 'lastRatingUpdatedAt'])));
        assert.deepEqual(first.rows, [
            { id: '7', avgRating: 8.5, lastRatingUpdatedAt: '2026-12-20T10:00:00.123456Z' },
            { id: '5', avgRating: 8.5, lastRatingUpdatedAt: '2026-12-19T10:00:00Z' }
        ]);
        assert.deepEqual(first.next, [{ timestampValue: '2026-12-19T10:00:00Z' }, { referenceValue: `${base}5` }]);
        assert.match(requests[0].url, /documents:runQuery$/);
        assert.deepEqual(requests[0].body.structuredQuery, {
            from: [{ collectionId: 'movies' }],
            select: { fields: [{ fieldPath: 'avgRating' }, { fieldPath: 'lastRatingUpdatedAt' }] },
            where: { compositeFilter: { op: 'AND', filters: [
                ['hasCommunityRating', 'EQUAL', { booleanValue: true }],
                ['avgRating', 'GREATER_THAN_OR_EQUAL', { doubleValue: 5.5 }],
                ['avgRating', 'LESS_THAN_OR_EQUAL', { integerValue: '9' }],
                ['movieId', 'IN', { arrayValue: { values: [{ integerValue: '7' }, { stringValue: '7' }] } }],
                ['lastRatingUpdatedAt', 'GREATER_THAN_OR_EQUAL', { timestampValue: '2026-12-01T00:00:00.000Z' }]
            ].map(([fieldPath, op, value]) => ({ fieldFilter: { field: { fieldPath }, op, value } })) } },
            orderBy: [
                { field: { fieldPath: 'lastRatingUpdatedAt' }, direction: 'DESCENDING' },
                { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }
            ],
            limit: 3
        });

        answers.splice(0, answers.length, page.slice(2));
        const second = await manager.queryFields('movies', { ...query, after: first.next }, ['avgRating', 'lastRatingUpdatedAt']);
        assert.deepEqual(requests[1].body.structuredQuery.startAt, { values: first.next, before: false });
        assert.equal(second.rows.length, 1);
        assert.equal(second.next, null, 'the end');

        // Nothing found, and a query without conditions, order or a list of fields.
        answers.splice(0, answers.length, [{ readTime: '2026-12-23T00:00:00Z' }]);
        assert.deepEqual(JSON.parse(JSON.stringify(await manager.queryFields('ratings', {}))), { rows: [], next: null });
        assert.deepEqual(requests[2].body.structuredQuery, { from: [{ collectionId: 'ratings' }], orderBy: [] });
    }

    {
        const manager = Object.create(FirebaseManager.prototype);
        const visit = (isAuthReady, user, saved) => {
            Object.assign(manager, { isAuthReady, waitForAuthReady: async () => user, savedUserId: async () => (saved ? 'me' : null) });
            return manager.getVisitor();
        };
        assert.deepEqual(await visit(true, { uid: 'me' }, true), { uid: 'me' });
        assert.equal(await visit(true, null, false), null);
        assert.equal(await visit(true, null, true), null, 'Firebase has answered: that sign-in is over');
        assert.equal(await visit(false, null, false), null, 'nothing is saved: no need to wait for Firebase');
        await assert.rejects(visit(false, null, true), { code: 'unavailable' });
    }

    assert.match(source, /this\.db = firebase\.firestore\(\);\s*FirebaseManager\.askTheServer\(firebase\.firestore\);/, 'set up with the connection');
    console.log('Firestore reads passed: lists come from the server, a short break is tried again, everything else is reported at once.');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
