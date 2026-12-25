// watchProgress sync in ProgressService: one current-position document per title,
// shared with the Android TV app.
const assert = require('assert');
const path = require('path');

const storage = {};
global.chrome = {
    runtime: {},
    storage: {
        local: {
            get(keys, callback) {
                const list = Array.isArray(keys) ? keys : [keys];
                const result = {};
                list.forEach(key => { if (key in storage) result[key] = storage[key]; });
                if (typeof callback === 'function') { callback(result); return undefined; }
                return Promise.resolve(result);
            },
            set(items, callback) {
                Object.assign(storage, JSON.parse(JSON.stringify(items)));
                if (typeof callback === 'function') { callback(); return undefined; }
                return Promise.resolve();
            },
            getKeys: async () => Object.keys(storage),
            remove(key, callback) {
                delete storage[key];
                if (typeof callback === 'function') callback();
                return Promise.resolve();
            }
        }
    }
};

const SERVER_TS = { serverTimestamp: true };
global.firebase = { firestore: { FieldValue: { serverTimestamp: () => SERVER_TS } } };

const cloud = new Map();
const writes = [];
let reads = 0;
let readFails = false;
const db = {
    collection(name) {
        assert.strictEqual(name, 'watchProgress');
        return {
            doc(id) {
                return {
                    async get() {
                        reads += 1;
                        if (readFails) throw new Error('offline');
                        const data = cloud.get(id);
                        return { exists: Boolean(data), data: () => data };
                    },
                    async set(data) { writes.push({ id, data }); cloud.set(id, { ...data, updatedAt: { toMillis: () => Date.now() + 100 } }); },
                    async delete() { cloud.delete(id); }
                };
            },
            where(field, op, value) {
                return {
                    async get() {
                        const docs = [...cloud.entries()]
                            .filter(([, data]) => data[field] === value)
                            .map(([id, data]) => ({ id, data: () => data }));
                        return { docs };
                    }
                };
            }
        };
    }
};
global.window = { firebaseManager: { db, getCurrentUser: () => ({ uid: 'u1' }) } };

const { ProgressService, isCloudProgressNewer } = require(path.join('..', 'src', 'shared', 'services', 'ProgressService.js'));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

(async () => {
    const service = new ProgressService();

    // A save sends the current episode and overwrites the same document on an episode change.
    await service.saveProgress(412344, { season: 2, episode: 3, timestamp: 600, duration: 2700, movieTitle: 'Менталист', providerId: 'seasonvar' });
    await flush();
    await service.saveProgress(412344, { season: 2, episode: 5, timestamp: 170, duration: 2700, movieTitle: 'Менталист', providerId: 'seasonvar' });
    await flush();
    const doc = cloud.get('u1_412344');
    assert.strictEqual(doc.season, 2);
    assert.strictEqual(doc.episode, 5);
    assert.strictEqual(doc.timestamp, 170);
    assert.strictEqual(doc.mediaType, 'tv-series');
    assert.strictEqual(doc.userId, 'u1');
    assert.strictEqual(doc.movieId, 412344);
    assert.strictEqual(doc.schemaVersion, 1);
    assert.ok(!('episodes' in doc), 'no per-episode history in the cloud');
    assert.strictEqual(writes[1].data.updatedAt, SERVER_TS);
    assert.strictEqual(cloud.size, 1);

    // An unchanged position is not sent again.
    const before = writes.length;
    await service.saveProgress(412344, { season: 2, episode: 5, timestamp: 170, duration: 2700, providerId: 'seasonvar' });
    await flush();
    assert.strictEqual(writes.length, before);

    // A film has null season and episode.
    await service.saveProgress(301, { timestamp: 1200, duration: 7000 });
    await flush();
    assert.strictEqual(cloud.get('u1_301').mediaType, 'movie');
    assert.strictEqual(cloud.get('u1_301').season, null);

    // The TV moved on: a newer cloud position wins when the title opens, and is kept locally.
    cloud.set('u1_412344', { ...doc, episode: 7, timestamp: 95, updatedAt: { toMillis: () => Date.now() + 60_000 } });
    const opened = await service.getProgress(412344);
    assert.strictEqual(opened.episode, 7);
    assert.strictEqual(opened.timestamp, 95);
    assert.strictEqual(storage.watching_progress_412344.episode, 7);
    assert.strictEqual(storage.watching_progress_412344.movieTitle, 'Менталист');

    // The title's page, «Смотреть» and the frame's resume ask in a row: one read serves them, and a newer
    // local position still wins.
    const asked = reads;
    await Promise.all([service.getProgress(412344), service.getProgress(412344)]);
    assert.strictEqual(reads, asked);
    storage.watching_progress_412344 = { ...storage.watching_progress_412344, episode: 8, timestamp: 30, updatedAt: Date.now() + 120_000 };
    assert.strictEqual((await service.getProgress(412344)).episode, 8);
    assert.strictEqual(reads, asked);
    // Later the cloud is asked again: the TV may have moved on.
    const now = Date.now;
    cloud.set('u1_412344', { ...doc, episode: 9, timestamp: 15, updatedAt: { toMillis: () => now() + 180_000 } });
    Date.now = () => now() + 21_000;
    try {
        assert.strictEqual((await service.getProgress(412344)).episode, 9);
    } finally {
        Date.now = now;
    }
    assert.strictEqual(reads, asked + 1);

    // An older cloud position does not replace a newer local one.
    cloud.set('u1_412344', { ...doc, episode: 1, timestamp: 10, updatedAt: { toMillis: () => 5 } });
    assert.strictEqual((await new ProgressService().getProgress(412344)).episode, 9);

    // A failed read answers with the local position and is asked again.
    const page = new ProgressService();
    readFails = true;
    assert.strictEqual((await page.getProgress(412344)).episode, 9);
    readFails = false;
    cloud.set('u1_412344', { ...doc, episode: 10, timestamp: 5, updatedAt: { toMillis: () => now() + 240_000 } });
    assert.strictEqual((await page.getProgress(412344)).episode, 10);

    // getAllProgress takes in titles only the TV has watched; other users' documents are not listed.
    cloud.set('u1_555', { userId: 'u1', movieId: 555, mediaType: 'movie', season: null, episode: null, timestamp: 40, duration: 100, completed: false, updatedAt: { toMillis: () => Date.now() } });
    cloud.set('u2_777', { userId: 'u2', movieId: 777, mediaType: 'movie', timestamp: 40, completed: false, updatedAt: { toMillis: () => Date.now() } });
    const all = await service.getAllProgress();
    assert.strictEqual(all['555'].timestamp, 40);
    assert.ok(!('777' in all));
    assert.strictEqual(storage.watching_progress_555.timestamp, 40);

    // A 0 never replaces a real position of the same episode.
    const local = { season: 1, episode: 2, timestamp: 400, completed: false, updatedAt: 10 };
    assert.strictEqual(isCloudProgressNewer({ ...local, timestamp: 0, updatedAt: 99 }, local), false);
    assert.strictEqual(isCloudProgressNewer({ ...local, episode: 3, timestamp: 0, updatedAt: 99 }, local), true);

    // Signed out: nothing leaves the browser.
    global.window.firebaseManager.getCurrentUser = () => null;
    const signedOutWrites = writes.length;
    await service.saveProgress(9001, { timestamp: 50, duration: 100 });
    await flush();
    assert.strictEqual(writes.length, signedOutWrites);

    // Three writes queued in one tick: the middle one (the episode's end) is dropped as stale,
    // and its completion still reaches the write that replaced it.
    const first = service.saveProgress(9002, { season: 1, episode: 4, timestamp: 590, duration: 600 });
    const ended = service.saveProgress(9002, { season: 1, episode: 4, timestamp: 600, duration: 600, completed: true });
    const trailing = service.saveProgress(9002, { season: 1, episode: 4, timestamp: 600, duration: 600, completed: false });
    await Promise.all([first, ended, trailing]);
    assert.strictEqual(storage.watching_progress_9002.completed, true);
    // A dropped completion belongs to its own episode only.
    const endedOld = service.saveProgress(9002, { season: 1, episode: 4, timestamp: 600, duration: 600, completed: true });
    const nextEpisode = service.saveProgress(9002, { season: 1, episode: 5, timestamp: 3, duration: 600, completed: false });
    await Promise.all([endedOld, nextEpisode]);
    assert.strictEqual(storage.watching_progress_9002.episode, 5);
    assert.strictEqual(storage.watching_progress_9002.completed, false);

    // The rules keep the document to the owner and to the current position only.
    const rules = require('fs').readFileSync(path.join(__dirname, '..', 'rules', 'firestore.rules'), 'utf8');
    assert.match(rules, /match \/watchProgress\/\{progressId\}/);
    assert.match(rules, /allow list: if isAuthenticated\(\) && resource\.data\.userId == request\.auth\.uid;/);
    assert.match(rules, /allow create, update: if isApprovedUser\(\)[\s\S]*isValidWatchProgress\(progressId, request\.resource\.data\)/);
    assert.match(rules, /'userId', 'movieId', 'mediaType', 'season', 'episode', 'timestamp',\s*'duration', 'completed', 'providerId', 'movieTitle', 'updatedAt', 'schemaVersion'/);
    assert.match(rules, /data\.updatedAt == request\.time/);

    console.log('progressCloudSync: all checks passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
