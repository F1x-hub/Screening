'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const TelemetryService = require('../src/shared/services/TelemetryService.js');
const AdminDiagnostics = require('../src/pages/admin/AdminDiagnostics.js');

async function run() {
    // 1. Deduplication, batching, userId + movieId, and secret redaction
    const written = [];
    const fakeDb = {
        collection(name) {
            assert.equal(name, 'clientDiagnostics');
            return {
                async add(payload) {
                    written.push(payload);
                    return { id: `doc_${written.length}` };
                }
            };
        }
    };

    const collector = TelemetryService.createCollector({
        db: fakeDb,
        getUserId: () => 'user_abc123',
        serverTimestamp: () => 'SERVER_TS',
        now: () => Date.UTC(2026, 11, 10, 12, 0, 0),
        version: '1.6.0',
        page: 'movie-details',
        flushIntervalMs: 60000
    });

    // Ignored image URLs (data:, blob:, chrome-extension://)
    assert.equal(collector.recordImageError({ url: 'data:image/png;base64,AAA' }), false);
    assert.equal(collector.recordImageError({ url: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/icon.png' }), false);
    assert.equal(collector.pendingCount(), 0);

    // Duplicate image errors merge into one event with incremented count
    assert.equal(collector.recordImageError({
        url: 'https://image.tmdb.org/t/p/w500/poster.jpg?api_key=SECRET123',
        role: 'poster',
        movieId: 4242
    }), true);
    assert.equal(collector.recordImageError({
        url: 'https://image.tmdb.org/t/p/w500/poster.jpg?api_key=SECRET123',
        role: 'poster',
        movieId: 4242
    }), true);
    assert.equal(collector.pendingCount(), 1);

    // Source error + API error + runtime error
    collector.recordSourceError({ providerId: 'parser:collaps', type: 'resolveFail', reason: 'timeout', movieId: 4242 });
    collector.recordApiError({
        provider: 'tmdb-proxy',
        endpoint: 'https://api.themoviedb.org/3/movie/4242?api_key=TOPSECRET',
        httpStatus: 503,
        reason: 'http',
        message: 'Service unavailable',
        movieId: 4242
    });
    collector.recordRuntimeError({
        message: 'Cannot read properties of null',
        stack: 'TypeError: x\n  at chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/src/pages/home/home.js:42:10',
        filename: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/src/pages/home/home.js',
        subType: 'error'
    });

    assert.equal(collector.pendingCount(), 4);
    const result = await collector.flush();
    assert.equal(result, 'sent');
    assert.equal(collector.pendingCount(), 0);
    assert.deepEqual(written.map(report => report.events.length), [3, 1], 'the rules refuse a report of more than three events');

    const doc = { ...written[0], events: written.flatMap(report => report.events) };
    assert.equal(doc.schema, 1);
    assert.equal(doc.userId, 'user_abc123');
    assert.equal(doc.createdAt, 'SERVER_TS');
    assert.equal(doc.ver, '1.6.0');
    assert.equal(doc.page, 'movie-details');
    const imgEvent = doc.events.find(e => e.category === 'image');
    assert.equal(imgEvent.target, 'image.tmdb.org');
    assert.equal(imgEvent.count, 2);
    assert.equal(imgEvent.movieId, 4242);
    assert.equal(imgEvent.subType, 'poster');
    assert.ok(!imgEvent.detail.includes('SECRET123'), 'query secrets must not leak into detail');

    const srcEvent = doc.events.find(e => e.category === 'source');
    assert.equal(srcEvent.target, 'collaps');
    assert.equal(srcEvent.reason, 'timeout');
    assert.equal(srcEvent.movieId, 4242);

    const apiEvent = doc.events.find(e => e.category === 'api');
    assert.equal(apiEvent.httpStatus, 503);
    assert.ok(!apiEvent.detail.includes('TOPSECRET'), 'API secrets must not leak');

    const runtimeEvent = doc.events.find(e => e.category === 'runtime');
    assert.ok(!runtimeEvent.stack.includes('chrome-extension://'), 'extension ID must be stripped from stack');
    assert.equal(runtimeEvent.target, 'src/pages/home/home.js', 'extension ID must be stripped from runtime target');
    assert.equal(TelemetryService._internal.sanitizeUrlPath('/v1.4/image?token=abc'), '/v1.4/image', 'relative API paths must not inherit extension ID');
    assert.equal(TelemetryService._internal.inferImageRole({ className: 'production-company-logo' }, 'https://image.tmdb.org/t/p/w185/x.png'), 'company-logo');
    assert.equal(TelemetryService._internal.inferImageRole({ className: 'movie-detail-title-logo' }, 'https://image.tmdb.org/t/p/w500/x.png'), 'title-logo');

    collector.clear();

    // 2. Unauthenticated flush stays buffered and returns unavailable
    const unauthCollector = TelemetryService.createCollector({
        db: fakeDb,
        getUserId: () => null,
        flushIntervalMs: 60000
    });
    unauthCollector.recordApiError({ provider: 'kinopoisk', reason: 'network' });
    assert.equal(await unauthCollector.flush(), 'unavailable');
    assert.equal(unauthCollector.pendingCount(), 1);
    unauthCollector.clear();

    // A report refused by the rules is dropped, one that met a broken connection waits; both let the next ones through.
    let clock = 0, refusal = 'permission-denied';
    const sent = [];
    const strict = TelemetryService.createCollector({
        db: { collection: () => ({ async add(report) { if (refusal) throw Object.assign(new Error(refusal), { code: refusal }); sent.push(report); } }) },
        getUserId: () => 'user', serverTimestamp: () => 'SERVER_TS', now: () => clock += 61000, flushIntervalMs: 60000
    });
    strict.recordApiError({ provider: 'refused', reason: 'network' });
    assert.equal(await strict.flush(), 'failed');
    assert.equal(strict.pendingCount(), 0);
    refusal = 'unavailable';
    strict.recordApiError({ provider: 'waiting', reason: 'network' });
    assert.equal(await strict.flush(), 'failed');
    assert.equal(strict.pendingCount(), 1);
    refusal = null;
    assert.equal(await strict.flush(), 'sent');
    assert.deepEqual(sent.map(report => report.events.map(event => event.target)), [['waiting']]);
    strict.clear();

    // 3. AdminDiagnostics helpers: flatten, summarize, filter
    const rows = AdminDiagnostics.flattenDiagnosticDocs([
        { id: 'd1', data: () => ({ ...doc, createdAt: { toMillis: () => 2000 } }) },
        {
            id: 'd2',
            data: () => ({
                schema: 1,
                userId: 'user_xyz789',
                day: doc.day,
                createdAt: { toMillis: () => 5000 },
                ver: '1.6.0',
                page: 'catalog',
                online: false,
                events: [
                    { category: 'image', target: 'st.kp.yandex.net', reason: 'offline', count: 5, movieId: 777 }
                ]
            })
        }
    ]);
    assert.equal(rows.length, 5);
    assert.equal(rows[0].userId, 'user_xyz789', 'rows should be sorted newest first');

    const summary = AdminDiagnostics.summarizeDiagnosticRows(rows);
    assert.equal(summary.totalEvents, 10);
    assert.equal(summary.byCategory.image, 7);
    assert.equal(summary.byCategory.source, 1);
    assert.equal(summary.byCategory.api, 1);
    assert.equal(summary.byCategory.runtime, 1);
    assert.equal(summary.uniqueUsers, 2);
    assert.equal(summary.topTargets[0].target, 'st.kp.yandex.net');

    const userLookup = new Map([['user_abc123', 'Irakli']]);
    assert.equal(AdminDiagnostics.filterDiagnosticRows(rows, { category: 'image' }).length, 2);
    assert.equal(AdminDiagnostics.filterDiagnosticRows(rows, { query: '777' }).length, 1);
    assert.equal(AdminDiagnostics.filterDiagnosticRows(rows, { query: 'irakli', userLookup }).length, 4);

    // 4. Audit regressions: movieId URL scoping, background queue drain, and contracts
    const { detectMovieIdFromUrl } = TelemetryService._internal;
    assert.equal(detectMovieIdFromUrl(new URL('https://ext/person-details.html?id=999')), null, 'non-movie page ?id must not map to movieId');
    assert.equal(detectMovieIdFromUrl(new URL('https://ext/studio.html?id=42')), null, 'studio ?id must not map to movieId');
    assert.equal(detectMovieIdFromUrl(new URL('https://ext/movie-details.html?movieId=4242')), 4242);
    assert.equal(detectMovieIdFromUrl(new URL('https://ext/movie-details.html?resolveTmdbId=555')), null, 'TMDB-only ID must not be stored as Kinopoisk movieId');
    assert.equal(detectMovieIdFromUrl(new URL('https://ext/movie-details.html?id=4242')), 4242);

    // Missing serverTimestamp returns unavailable instead of sending a rule-rejected Date
    const noTsCollector = TelemetryService.createCollector({
        db: fakeDb,
        getUserId: () => 'user_no_ts',
        flushIntervalMs: 60000
    });
    noTsCollector.recordApiError({ provider: 'tmdb', reason: 'network' });
    assert.equal(await noTsCollector.flush(), 'unavailable');
    noTsCollector.clear();

    // Background queue drain
    const bgStore = {
        telemetryBgQueueV1: [
            { target: 'background.js', reason: 'uncaught-error', subType: 'background', detail: 'SW boom', stack: 'at background.js:10' }
        ]
    };
    const bgCollector = TelemetryService.createCollector({
        db: fakeDb,
        getUserId: () => 'user_bg',
        serverTimestamp: () => 'SERVER_TS',
        storage: {
            async get(key) { return { [key]: bgStore[key] }; },
            async remove(key) { delete bgStore[key]; }
        },
        flushIntervalMs: 60000
    });
    assert.equal(await bgCollector.drainBackgroundQueue(), 1);
    assert.equal(bgStore.telemetryBgQueueV1, undefined, 'background queue must be cleared after draining');
    bgCollector.clear();

    // Chrome's note about sizes it delivers a frame later is not a failure; a real error is.
    const listeners = {};
    global.addEventListener = (type, listener) => { listeners[type] = listener; };
    const listening = TelemetryService.createCollector({ db: fakeDb, getUserId: () => null, flushIntervalMs: 60000 });
    listening.start();
    delete global.addEventListener;
    listeners.error({ message: 'ResizeObserver loop completed with undelivered notifications.', filename: 'home.html' });
    assert.equal(listening.pendingCount(), 0);
    listeners.error({ message: 'Uncaught TypeError: x is not a function', filename: 'home.js' });
    assert.equal(listening.pendingCount(), 1);
    listening.clear();

    // 5. Wiring & rules contract checks
    const adminHtml = fs.readFileSync(path.join(root, 'src/pages/admin/admin.html'), 'utf8');
    const adminDiagJs = fs.readFileSync(path.join(root, 'src/pages/admin/AdminDiagnostics.js'), 'utf8');
    const adminWorkspaceJs = fs.readFileSync(path.join(root, 'src/pages/admin/AdminWorkspace.js'), 'utf8');
    const rules = fs.readFileSync(path.join(root, 'rules/firestore.rules'), 'utf8');
    const movieHtml = fs.readFileSync(path.join(root, 'src/pages/movie-details/movie-details.html'), 'utf8');
    const homeHtml = fs.readFileSync(path.join(root, 'src/pages/home/home.html'), 'utf8');
    const popupHtml = fs.readFileSync(path.join(root, 'src/popup/popup.html'), 'utf8');
    const backgroundJs = fs.readFileSync(path.join(root, 'src/background/background.js'), 'utf8');

    assert.ok(adminHtml.includes('id="pane-diagnostics"'), 'admin.html must contain diagnostics pane');
    assert.ok(adminHtml.includes('data-target="diagnostics"'), 'admin.html must contain diagnostics sidebar button');
    assert.ok(adminHtml.includes('AdminDiagnostics.js'), 'admin.html must load AdminDiagnostics.js');
    assert.ok(adminDiagJs.includes('movie-details.html?movieId='), 'movie links must use ?movieId=');
    assert.ok(!adminDiagJs.includes('this.allUsers'), 'user lookup must use this.users, not this.allUsers');
    assert.ok(adminDiagJs.includes(".orderBy('day', 'desc')") && adminDiagJs.includes('.limit(MAX_QUERY_BATCHES)'), 'diagnostics query must order newest first and be bounded');
    assert.ok(adminWorkspaceJs.includes('this.diagnosticsLoaded = false'), 'reloadWorkspace must reset diagnosticsLoaded');
    assert.ok(movieHtml.includes('TelemetryService.js'), 'movie-details.html must load TelemetryService.js');
    assert.ok(homeHtml.includes('TelemetryService.js'), 'home.html must load TelemetryService.js');
    assert.ok(popupHtml.includes('TelemetryService.js'), 'popup.html must load TelemetryService.js');
    assert.ok(backgroundJs.includes('telemetryBgQueueV1'), 'background.js must capture SW errors into telemetryBgQueueV1');
    assert.ok(rules.includes('match /clientDiagnostics/{reportId}'), 'firestore.rules must define clientDiagnostics rules');
    assert.ok(rules.includes('data.events.size() <= 10') && rules.includes('data.events[9]'), 'firestore.rules must validate all 10 events');

    console.log('TelemetryService and AdminDiagnostics tests passed');
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
