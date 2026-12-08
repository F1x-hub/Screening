/**
 * Firestore rules for the achievement inputs, checked on the emulator:
 * - nobody reacts to their own review (create and update of commentReactions), while an
 *   older reaction to one's own review can still be deleted;
 * - a rating's `createdAt` is the server time of its first save and never moves; a legacy
 *   rating without one may gain it once, as the server time.
 *
 *   node tests/achievementRules.test.cjs
 *
 * Needs the Firebase CLI and Java 21+ (as tests/e2e/README.md). Started without an emulator,
 * the test runs itself inside `firebase emulators:exec` on its own ports and a "demo-" project,
 * which can never reach the real one, so it does not collide with the e2e rig.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PROJECT_ID = 'demo-movielist-rules';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'movielist-rules-'));
    const config = path.join(dir, 'firebase.json');
    fs.writeFileSync(config, JSON.stringify({
        firestore: { rules: path.join(ROOT, 'rules', 'firestore.rules') },
        emulators: {
            singleProjectMode: true,
            firestore: { host: '127.0.0.1', port: 8380, websocketPort: 9380 },
            hub: { host: '127.0.0.1', port: 4510 },
            logging: { host: '127.0.0.1', port: 4610 },
            ui: { enabled: false }
        }
    }));
    // The emulator's logs land in the temporary folder, not next to the e2e rig's.
    const script = __filename.replace(/\\/g, '/');
    const result = spawnSync(
        `firebase emulators:exec --project ${PROJECT_ID} --config "${config}" --only firestore "node ${script}"`,
        { cwd: dir, stdio: 'inherit', shell: true }
    );
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(result.status ?? 1);
}

const DOCUMENTS = `projects/${PROJECT_ID}/databases/(default)/documents`;
const ORIGIN = `http://${process.env.FIRESTORE_EMULATOR_HOST}`;

/** An unsigned ID token: the emulator accepts it for any uid. */
function tokenFor(uid) {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        iat: now,
        exp: now + 3600,
        auth_time: now,
        sub: uid,
        user_id: uid,
        firebase: { sign_in_provider: 'password', identities: {} }
    })}.`;
}

function toValue(value) {
    if (value === null) return { nullValue: null };
    if (value instanceof Date) return { timestampValue: value.toISOString() };
    if (typeof value === 'string') return { stringValue: value };
    if (typeof value === 'boolean') return { booleanValue: value };
    if (Number.isInteger(value)) return { integerValue: String(value) };
    if (Array.isArray(value)) return { arrayValue: { values: value.map(toValue) } };
    return { mapValue: { fields: toFields(value) } };
}

const toFields = data => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, toValue(value)]));
const serverTime = (...fieldPaths) => fieldPaths.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' }));

/** A create, as a transaction's set() of a missing document; `now` fields take the server time. */
const create = (docPath, data, now = []) => ({
    update: { name: `${DOCUMENTS}/${docPath}`, fields: toFields(data) },
    currentDocument: { exists: false },
    updateTransforms: serverTime(...now)
});

/** An update of the listed fields only, as update(); a listed field missing from `data` is removed. */
const update = (docPath, data, { mask = Object.keys(data), now = [] } = {}) => ({
    update: { name: `${DOCUMENTS}/${docPath}`, fields: toFields(data) },
    updateMask: { fieldPaths: mask },
    currentDocument: { exists: true },
    updateTransforms: serverTime(...now)
});

const remove = docPath => ({ delete: `${DOCUMENTS}/${docPath}` });

async function commit(token, write) {
    const response = await fetch(`${ORIGIN}/v1/${DOCUMENTS}:commit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ writes: [write] })
    });
    return { status: response.status, text: await response.text() };
}

async function seed(docPath, data) {
    const { status, text } = await commit('owner', { update: { name: `${DOCUMENTS}/${docPath}`, fields: toFields(data) } });
    assert.equal(status, 200, `seed ${docPath}: ${text}`);
}

async function allowed(label, uid, write) {
    const { status, text } = await commit(tokenFor(uid), write);
    assert.equal(status, 200, `${label} should be allowed: HTTP ${status} ${text}`);
}

async function denied(label, uid, write) {
    const { status, text } = await commit(tokenFor(uid), write);
    assert.equal(status, 403, `${label} should be denied: HTTP ${status} ${text}`);
}

const reaction = (ratingId, movieId, userId, types) => ({
    ratingId, movieId, userId, types, type: types[0], schemaVersion: 2
});

const RATED_AT = new Date('2026-11-01T10:00:00Z');

async function run() {
    const reset = await fetch(`${ORIGIN}/emulator/v1/${DOCUMENTS}`, { method: 'DELETE' });
    assert.equal(reset.status, 200, 'clear the emulator');

    await seed('users/alice', { approvalStatus: 'approved', isAdmin: false });
    await seed('users/bob', { approvalStatus: 'approved', isAdmin: false });
    await seed('ratings/alice_101', { userId: 'alice', movieId: 101, rating: 8, comment: 'Хорошо', createdAt: RATED_AT });
    await seed('ratings/bob_101', { userId: 'bob', movieId: 101, rating: 6, comment: '', createdAt: RATED_AT });
    // A random-ID legacy rating saved before createdAt existed.
    await seed('ratings/legacy-alice-202', { userId: 'alice', movieId: 202, rating: 7, comment: '' });
    // A reaction to one's own review left from before the rule.
    await seed('commentReactions/alice_101_alice', reaction('alice_101', 101, 'alice', ['like']));

    // Reactions: other people's reviews only.
    await allowed('a reaction to another user\'s review', 'alice',
        create('commentReactions/bob_101_alice', reaction('bob_101', 101, 'alice', ['like']), ['createdAt', 'updatedAt']));
    await allowed('changing a reaction to another user\'s review', 'alice',
        update('commentReactions/bob_101_alice', reaction('bob_101', 101, 'alice', ['like', 'fire']), { now: ['updatedAt'] }));
    await allowed('the other user reacting back', 'bob',
        create('commentReactions/alice_101_bob', reaction('alice_101', 101, 'bob', ['love']), ['createdAt', 'updatedAt']));
    await denied('a reaction to one\'s own review', 'bob',
        create('commentReactions/bob_101_bob', reaction('bob_101', 101, 'bob', ['like']), ['createdAt', 'updatedAt']));
    await denied('changing an older reaction to one\'s own review', 'alice',
        update('commentReactions/alice_101_alice', reaction('alice_101', 101, 'alice', ['like', 'love']), { now: ['updatedAt'] }));
    await allowed('deleting an older reaction to one\'s own review', 'alice', remove('commentReactions/alice_101_alice'));
    await denied('reacting to one\'s own review again', 'alice',
        create('commentReactions/alice_101_alice', reaction('alice_101', 101, 'alice', ['like']), ['createdAt', 'updatedAt']));

    // New ratings: createdAt is the server time of the save.
    const newRating = movieId => ({ userId: 'alice', movieId, rating: 9, comment: '', isFavorite: false, favoritedAt: null });
    await allowed('a new rating stamped with the server time', 'alice',
        create('ratings/alice_303', newRating(303), ['createdAt', 'updatedAt']));
    await denied('a new rating with a back-dated createdAt', 'alice',
        create('ratings/alice_304', { ...newRating(304), createdAt: new Date('2026-10-20T01:00:00Z') }, ['updatedAt']));
    await denied('a new rating with the client\'s clock as createdAt', 'alice',
        create('ratings/alice_305', { ...newRating(305), createdAt: new Date() }, ['updatedAt']));
    await denied('a new rating without createdAt', 'alice',
        create('ratings/alice_306', newRating(306), ['updatedAt']));

    // Updates keep createdAt: RatingService writes the stored value back unchanged.
    const rerated = { userId: 'alice', movieId: 101, rating: 9, comment: 'Даже лучше' };
    await allowed('a re-rating that writes the stored createdAt back', 'alice',
        update('ratings/alice_101', { ...rerated, createdAt: RATED_AT }, { mask: [...Object.keys(rerated), 'createdAt', 'updatedAt'], now: ['updatedAt'] }));
    await allowed('a text edit that leaves createdAt out', 'alice',
        update('ratings/alice_101', { comment: 'Пересмотрел' }, { now: ['contentUpdatedAt'], mask: ['comment', 'contentUpdatedAt'] }));
    await denied('moving createdAt back', 'alice',
        update('ratings/alice_101', { createdAt: new Date('2026-10-31T23:30:00Z') }));
    await denied('moving createdAt to the server time', 'alice',
        update('ratings/alice_101', {}, { mask: ['createdAt'], now: ['createdAt'] }));
    await denied('removing createdAt', 'alice',
        update('ratings/alice_101', {}, { mask: ['createdAt'] }));

    // A legacy rating without createdAt may gain it once, as the server time.
    await allowed('a legacy rating updated without createdAt', 'alice',
        update('ratings/legacy-alice-202', { comment: 'Старая оценка' }));
    await denied('a legacy rating given a back-dated createdAt', 'alice',
        update('ratings/legacy-alice-202', { createdAt: new Date('2025-12-31T22:00:00Z') }));
    await allowed('a legacy rating given the server time as createdAt', 'alice',
        update('ratings/legacy-alice-202', { rating: 8 }, { mask: ['rating', 'createdAt', 'updatedAt'], now: ['createdAt', 'updatedAt'] }));
    await denied('the same legacy rating moving its new createdAt', 'alice',
        update('ratings/legacy-alice-202', {}, { mask: ['createdAt'], now: ['createdAt'] }));
}

run()
    .then(() => console.log('Achievement rules tests passed'))
    .catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
