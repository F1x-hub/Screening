// «Проверка ID»: the admin-only AI judge (functions/identityAiJudge.js), the DeepSeek
// balance adapter, and the page-side cascade in IdentityAiJudgeService for both kinds
// of task (Home: TMDB → Kinopoisk, ratings: Kinopoisk → TMDB/IMDb) and the one queue.
const assert = require('node:assert/strict');
const {
    SYSTEM_PROMPT,
    createIdentityAiJudge,
    createIdentityAiJudgeHandler,
    parseVerdict
} = require('../functions/identityAiJudge');
const { createDeepseekAdapter, normalizeDeepseekBalance } = require('../functions/providerQuotaAdapters');
const { SUPPORTED_PROVIDERS } = require('../functions/providerKeyManagement');
const IdentityAiJudgeService = require('../src/shared/services/IdentityAiJudgeService.js');

function createResponse() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        status(code) { this.statusCode = code; return this; },
        set(name, value) { this.headers[name] = value; return this; },
        json(body) { this.body = body; return this; },
        send(body) { this.body = body; return this; }
    };
}

function jsonResponse(status, body) {
    return { ok: status >= 200 && status < 300, status, json: async () => body };
}

const SOURCE = { title: 'Дюна', originalTitle: 'Dune', year: 2021, mediaType: 'movie' };
const CANDIDATES = [
    { id: 409424, name: 'Дюна', original: 'Dune', year: 2021, type: 'movie' },
    { id: 2981, name: 'Дюна', original: 'Dune', year: 1984, type: 'movie' }
];

function createPool(keys) {
    const outcomes = [];
    return {
        outcomes,
        getActiveKeys: async () => ({ keys }),
        reportOutcome: (outcome) => outcomes.push(outcome)
    };
}

async function testServer() {
    assert.ok(SUPPORTED_PROVIDERS.has('deepseek'), 'DeepSeek keys must be accepted by the vault');

    // A "match" must name a candidate that was sent.
    assert.equal(parseVerdict('{"verdict":"match","id":1,"confidence":0.9,"reasons":[]}', CANDIDATES).verdict, 'uncertain');
    assert.equal(parseVerdict('not json', CANDIDATES).verdict, 'uncertain');
    const parsed = parseVerdict('```json\n{"verdict":"match","id":409424,"confidence":1.7,"reasons":["a","b","c","d"]}\n```', CANDIDATES);
    assert.deepEqual(parsed, { verdict: 'match', id: 409424, confidence: 1, reasons: ['a', 'b', 'c'] });
    assert.equal(parseVerdict('{"verdict":"match","kpId":409424,"confidence":0.9}', CANDIDATES).id, 409424, 'The old kpId answer still reads');
    assert.equal(parseVerdict('{"verdict":"no_match","id":409424,"confidence":0.8}', CANDIDATES).id, null);

    // The request carries the fixed system prompt, JSON mode, both catalogs and sanitized data.
    let sent = null;
    const pool = createPool([{ keyId: 'k1', value: 'sk-test-1' }]);
    const judge = createIdentityAiJudge({
        keyPool: pool,
        fetchImpl: async (url, init) => {
            sent = { url, init, body: JSON.parse(init.body) };
            return jsonResponse(200, {
                model: 'deepseek-flash',
                choices: [{ message: { content: '{"verdict":"match","id":409424,"confidence":0.93,"reasons":["Совпали год и название"]}' } }],
                usage: { prompt_tokens: 900, completion_tokens: 40, prompt_cache_hit_tokens: 600 }
            });
        }
    });
    const verdict = await judge.judge({
        from: 'kinopoisk',
        to: 'bogus',
        source: { ...SOURCE, overview: 'x'.repeat(5000), injected: 'ignored' },
        // A page loaded before this version still sends kpId.
        candidates: [{ kpId: 409424, name: 'Дюна', year: 2021 }, CANDIDATES[1], { id: 'bad' }, CANDIDATES[0]]
    });
    assert.equal(sent.url, 'https://api.deepseek.com/chat/completions');
    assert.equal(sent.init.headers.Authorization, 'Bearer sk-test-1');
    assert.equal(sent.body.model, 'deepseek-flash');
    assert.deepEqual(sent.body.response_format, { type: 'json_object' });
    assert.equal(sent.body.messages[0].content, SYSTEM_PROMPT);
    const userData = JSON.parse(sent.body.messages[1].content);
    assert.equal(userData.from, 'kinopoisk');
    assert.equal(userData.to, 'tmdb', 'An unknown target falls back to the other catalog');
    assert.deepEqual(userData.candidates.map((candidate) => candidate.id), [409424, 2981], 'Invalid and duplicate candidates are dropped');
    assert.ok(userData.source.overview.length <= 600);
    assert.ok(!('injected' in userData.source));
    assert.equal(verdict.verdict, 'match');
    assert.equal(verdict.id, 409424);
    assert.equal(verdict.kpId, 409424, 'Older pages read kpId');
    assert.deepEqual(verdict.usage, { promptTokens: 900, completionTokens: 40, cacheHitTokens: 600 });
    assert.deepEqual(pool.outcomes, [{ keyId: 'k1', outcome: 'success' }]);

    // A rejected key is parked and the next one is tried.
    const calls = [];
    const rotating = createIdentityAiJudge({
        keyPool: createPool([{ keyId: 'k1', value: 'bad' }, { keyId: 'k2', value: 'good' }]),
        fetchImpl: async (url, init) => {
            calls.push(init.headers.Authorization);
            if (init.headers.Authorization === 'Bearer bad') return jsonResponse(401, {});
            return jsonResponse(200, { choices: [{ message: { content: '{"verdict":"uncertain","id":null,"confidence":0.4,"reasons":[]}' } }] });
        }
    });
    assert.equal((await rotating.judge({ source: SOURCE, candidates: CANDIDATES })).verdict, 'uncertain');
    assert.deepEqual(calls, ['Bearer bad', 'Bearer good']);

    await assert.rejects(
        createIdentityAiJudge({ keyPool: createPool([]), fetchImpl: async () => jsonResponse(200, {}) })
            .judge({ source: SOURCE, candidates: CANDIDATES }),
        (error) => error.code === 'AI_KEY_MISSING' && error.statusCode === 409
    );
    await assert.rejects(
        createIdentityAiJudge({ keyPool: createPool([{ keyId: 'k', value: 'v' }]), fetchImpl: async () => jsonResponse(429, {}) })
            .judge({ source: SOURCE, candidates: CANDIDATES }),
        (error) => error.code === 'AI_RATE_LIMITED'
    );
    await assert.rejects(judge.judge({ source: SOURCE, candidates: [] }), (error) => error.code === 'INVALID_INPUT');
    await assert.rejects(judge.judge({ model: 'bad model!', source: SOURCE, candidates: CANDIDATES }), (error) => error.code === 'INVALID_INPUT');

    // Handler: admin only, POST only, no key material in answers.
    let served = 0;
    const handler = createIdentityAiJudgeHandler({
        judgeService: { judge: async () => { served += 1; return { verdict: 'no_match' }; }, listModels: async () => ({ models: ['deepseek-flash'] }) },
        verifyAdminRequest: async () => ({ uid: 'admin' }),
        setCors: () => true
    });
    const ok = createResponse();
    await handler({ method: 'POST', headers: {}, body: { action: 'judge' } }, ok);
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.body, { data: { verdict: 'no_match' } });
    assert.equal(ok.headers['Cache-Control'], 'no-store');
    const getRequest = createResponse();
    await handler({ method: 'GET', headers: {} }, getRequest);
    assert.equal(getRequest.statusCode, 405);

    const denied = createIdentityAiJudgeHandler({
        judgeService: { judge: async () => { served += 1; }, listModels: async () => ({}) },
        verifyAdminRequest: async () => { const error = new Error('no'); error.statusCode = 403; throw error; },
        setCors: () => true
    });
    const deniedResponse = createResponse();
    await denied({ method: 'POST', headers: {}, body: { action: 'judge' } }, deniedResponse);
    assert.equal(deniedResponse.statusCode, 403);
    assert.equal(served, 1, 'A non-admin must not reach DeepSeek');

    const crashing = createIdentityAiJudgeHandler({
        judgeService: { judge: async () => { throw new Error('secret sk-123 leaked'); }, listModels: async () => ({}) },
        verifyAdminRequest: async () => ({ uid: 'admin' }),
        setCors: () => true
    });
    const crashResponse = createResponse();
    const originalError = console.error;
    console.error = () => {};
    await crashing({ method: 'POST', headers: {}, body: { action: 'judge' } }, crashResponse);
    console.error = originalError;
    assert.equal(crashResponse.statusCode, 500);
    assert.ok(!JSON.stringify(crashResponse.body).includes('sk-123'));

    // The vault probe reads the balance.
    const adapter = createDeepseekAdapter({
        fetchImpl: async (url, init) => {
            assert.equal(url, 'https://api.deepseek.com/user/balance');
            assert.equal(init.headers.Authorization, 'Bearer sk-x');
            return jsonResponse(200, { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '4.20' }] });
        }
    });
    const probe = await adapter.test({ secret: 'sk-x' });
    assert.equal(probe.quota.mode, 'balance');
    assert.equal(probe.quota.balance, 4.2);
    assert.equal(probe.quota.status, 'normal');
    await assert.rejects(
        createDeepseekAdapter({ fetchImpl: async () => jsonResponse(401, {}) }).test({ secret: 'x' }),
        (error) => error.code === 'INVALID_CREDENTIAL'
    );
    assert.equal(normalizeDeepseekBalance({ is_available: false, balance_infos: [] }).mode, 'unavailable');
}

const idMappingService = {
    isCompatibleType(mediaType, kpType) {
        if (!kpType) return true;
        return mediaType === 'tv' ? /series/.test(kpType) : !/series/.test(kpType);
    }
};

function createClient({ docsByQuery = {}, answer = null, onCall = null, resolver = null, facts = null, tmdb = {} } = {}) {
    const searches = [];
    const tmdbCalls = [];
    const service = new IdentityAiJudgeService({
        idMappingService: resolver ? { ...idMappingService, resolveBatch: resolver } : idMappingService,
        kinopoiskService: {
            async searchMovies(query) {
                searches.push(query);
                return { docs: docsByQuery[query] || [] };
            },
            async getIdentityFacts() { return facts; }
        },
        tmdbService: {
            buildImageUrl: (path) => `https://img${path}`,
            async searchByTitleYearCandidates(query, year, mediaType) {
                tmdbCalls.push(['search', query, year, mediaType]);
                return (tmdb.search || {})[`${query}|${year || ''}`] || [];
            },
            async getExternalIds(id, mediaType) {
                tmdbCalls.push(['external', id, mediaType]);
                return tmdb.external ? tmdb.external(id, mediaType) : null;
            }
        },
        firebaseManager: { getCurrentUser: () => ({ getIdToken: async () => 'token' }) },
        fetchImpl: async (url, init) => {
            const body = JSON.parse(init.body);
            onCall?.(body, init);
            return jsonResponse(200, { data: answer });
        },
        storage: null
    });
    return { service, searches, tmdbCalls };
}

async function testHome() {
    assert.equal(IdentityAiJudgeService.normalizeTitle('Amélie: Ёлка & Co.'), 'amelie елка and co');
    let calls = 0;

    // The app's own resolver answers first; nothing else is asked.
    const cascade = createClient({
        resolver: async (items) => new Map([[items[0].key, { status: 'resolved', kinopoiskId: 777 }]]),
        onCall: () => { calls += 1; }
    });
    const viaCascade = await cascade.service.resolveTask({ kind: 'home', key: 'movie:1', tmdbId: 1, mediaType: 'movie', title: 'X', year: 2020 });
    assert.equal(viaCascade.verdict, 'match');
    assert.equal(viaCascade.id, 777);
    assert.equal(viaCascade.by, 'cascade');
    assert.equal(cascade.searches.length, 0);
    assert.equal(IdentityAiJudgeService.decideAction(viaCascade, 0.9), 'save');

    // Nothing found: "not on Kinopoisk" without spending an AI call.
    const empty = createClient({ onCall: () => { calls += 1; } });
    const none = await empty.service.resolveTask({ kind: 'home', key: 'movie:2', title: 'Нет', originalTitle: 'Nothing', year: 2024, mediaType: 'movie' });
    assert.equal(none.verdict, 'no_match');
    assert.equal(none.by, 'rules');
    assert.deepEqual(empty.searches, ['Nothing', 'Нет'], 'Both titles are searched when the first finds little');
    assert.equal(IdentityAiJudgeService.decideAction(none, 0.9), 'defer');

    // Same name, a remake years apart: the year picks the film without the AI.
    const exact = createClient({
        docsByQuery: {
            Dune: [
                { id: 409424, name: 'Дюна', alternativeName: 'Dune', year: 2021, type: 'movie' },
                { id: 2981, name: 'Дюна', alternativeName: 'Dune', year: 1984, type: 'movie' },
                { id: 5, name: 'Дюна: Пророчество', alternativeName: 'Dune: Prophecy', year: 2024, type: 'tv-series' }
            ]
        },
        onCall: () => { calls += 1; }
    });
    const ruled = await exact.service.resolveTask({ kind: 'home', key: 'movie:3', title: 'Дюна', originalTitle: 'Dune', year: 2021, mediaType: 'movie' });
    assert.equal(ruled.id, 409424);
    assert.equal(ruled.by, 'rules');
    assert.deepEqual(exact.searches, ['Dune'], 'A close-year hit skips the second search');
    assert.equal(calls, 0);

    // Two series with the same name and year: the AI decides, and the gates can overrule it.
    let sentBody = null;
    const ambiguous = createClient({
        docsByQuery: {
            'Аварийная посадка любви': [
                { id: 200, name: 'Аварийная посадка любви', alternativeName: 'Crash Landing on You', year: 2019, type: 'tv-series' },
                { id: 203, name: 'Аварийная посадка любви', alternativeName: 'Crash Landing on You: Special', year: 2019, type: 'tv-series' },
                { id: 201, name: 'Аварийная посадка любви', alternativeName: 'Crash Landing on You', year: 2019, type: 'movie' },
                { id: 202, name: 'Посадка', alternativeName: 'Landing', year: 2020, type: 'tv-series' }
            ]
        },
        answer: { verdict: 'match', id: 201, confidence: 0.97, reasons: ['Совпал год'], model: 'deepseek-flash', usage: { promptTokens: 1000, completionTokens: 50, cacheHitTokens: 800 } },
        onCall: (body, init) => { sentBody = body; assert.equal(init.headers.Authorization, 'Bearer token'); }
    });
    const gated = await ambiguous.service.resolveTask({ kind: 'home', key: 'tv:4', title: 'Аварийная посадка любви', originalTitle: '사랑의 불시착', year: 2019, mediaType: 'tv' });
    assert.equal(sentBody.action, 'judge');
    assert.equal(sentBody.from, 'tmdb');
    assert.equal(sentBody.to, 'kinopoisk');
    assert.ok(sentBody.candidates.every((candidate) => candidate.id && !('poster' in candidate) && !('kpId' in candidate)));
    assert.equal(gated.verdict, 'uncertain', 'A film card cannot be linked to a TMDB series');
    assert.match(gated.reasons[0], /Тип не совпадает/);
    assert.equal(IdentityAiJudgeService.decideAction(gated, 0.5), 'keep');
    const usage = await ambiguous.service.getUsage();
    assert.equal(usage.requests, 1);
    assert.equal(usage.promptTokens, 1000);
}

async function testRatings() {
    const filmFacts = (patch = {}) => ({
        kpId: 5080635, name: 'Аллен', alternativeName: 'Allen', enName: '', year: 2026, type: 'movie', isSeries: false,
        countries: ['Россия'], genres: ['драма'], movieLength: 110, seriesLength: null, description: 'Сюжет',
        posterUrl: '', externalId: { imdb: null, tmdb: null }, ...patch
    });
    const task = { kind: 'ratings', key: 'kp:5080635', kinopoiskId: 5080635, name: 'Unknown Title', year: null };

    // Kinopoisk now carries the IMDb ID: saved without any search.
    const known = createClient({ facts: filmFacts({ externalId: { imdb: 'tt1234567', tmdb: null } }) });
    const fromKp = await known.service.resolveTask(task);
    assert.equal(fromKp.imdbId, 'tt1234567');
    assert.equal(fromKp.by, 'kp');
    assert.equal(known.tmdbCalls.length, 0);
    assert.equal(IdentityAiJudgeService.decideAction(fromKp, 0.9), 'save');

    // Kinopoisk knows the TMDB ID: TMDB gives the IMDb ID.
    const viaTmdb = createClient({
        facts: filmFacts({ externalId: { imdb: null, tmdb: 99 } }),
        tmdb: { external: (id) => (id === 99 ? { imdb_id: 'tt7654321' } : null) }
    });
    const fromTmdbId = await viaTmdb.service.resolveTask(task);
    assert.equal(fromTmdbId.imdbId, 'tt7654321');
    assert.equal(fromTmdbId.tmdbId, 99);

    // Search by the original name and year; one exact fit is settled by the rules.
    const searched = createClient({
        facts: filmFacts(),
        tmdb: {
            search: {
                'Allen|2026': [
                    { id: 10, title: 'Аллен', original_title: 'Allen', release_date: '2026-03-01', poster_path: '/a.jpg' },
                    { id: 11, title: 'Аллен', original_title: 'Allen', release_date: '1999-01-01' }
                ]
            },
            external: (id) => (id === 10 ? { imdb_id: 'tt0000010' } : { imdb_id: null })
        }
    });
    const bySearch = await searched.service.resolveTask(task);
    assert.equal(bySearch.by, 'rules');
    assert.equal(bySearch.tmdbId, 10);
    assert.equal(bySearch.imdbId, 'tt0000010');
    assert.equal(bySearch.facts.name, 'Аллен', 'The answer carries the facts that replace «Unknown Title»');
    assert.equal(bySearch.candidates[0].poster, 'https://img/a.jpg');

    // On TMDB but without an IMDb ID: deferred, not saved.
    const noImdb = createClient({
        facts: filmFacts(),
        tmdb: { search: { 'Allen|2026': [{ id: 10, title: 'Аллен', original_title: 'Allen', release_date: '2026-03-01' }] }, external: () => ({ imdb_id: null }) }
    });
    const withoutImdb = await noImdb.service.resolveTask(task);
    assert.equal(withoutImdb.verdict, 'no_imdb');
    assert.equal(IdentityAiJudgeService.decideAction(withoutImdb, 0.9), 'defer');

    // A failed TMDB request is an error, never "no IMDb".
    const flaky = createClient({
        facts: filmFacts(),
        tmdb: { search: { 'Allen|2026': [{ id: 10, title: 'Аллен', original_title: 'Allen', release_date: '2026-03-01' }] }, external: () => null }
    });
    await assert.rejects(flaky.service.resolveTask(task), (error) => error.code === 'TMDB_UNAVAILABLE');

    // Nothing with the year: search again without it, then the AI picks.
    let sentBody = null;
    const ai = createClient({
        facts: filmFacts({ alternativeName: 'The Lord of the Rings: The Two Towers', name: 'Властелин колец: Две крепости', year: 2021 }),
        tmdb: {
            search: {
                'The Lord of the Rings: The Two Towers|': [
                    { id: 121, title: 'Властелин колец: Две крепости', original_title: 'The Lord of the Rings: The Two Towers', release_date: '2002-12-18' },
                    { id: 500, title: 'Две крепости: расширенная', original_title: 'The Two Towers Extended', release_date: '2021-01-01' }
                ]
            },
            external: (id) => ({ imdb_id: id === 500 ? 'tt9999999' : 'tt0167261' })
        },
        answer: { verdict: 'match', id: 500, confidence: 0.92, reasons: ['Переиздание 2021 года'], model: 'deepseek-flash', usage: {} },
        onCall: (body) => { sentBody = body; }
    });
    const byAi = await ai.service.resolveTask(task);
    assert.ok(ai.tmdbCalls.some(([kind, , year]) => kind === 'search' && year === null), 'The search is repeated without the year');
    assert.equal(sentBody.from, 'kinopoisk');
    assert.equal(sentBody.to, 'tmdb');
    assert.equal(sentBody.source.originalTitle, 'The Lord of the Rings: The Two Towers');
    assert.equal(byAi.by, 'ai');
    assert.equal(byAi.imdbId, 'tt9999999');
    assert.equal(IdentityAiJudgeService.decideAction(byAi, 0.9), 'save');
    assert.equal(IdentityAiJudgeService.decideAction(byAi, 0.95), 'keep', 'Below the threshold it stays with the admin');

    // The card is gone from Kinopoisk.
    const gone = createClient({ facts: null });
    assert.equal((await gone.service.resolveTask(task)).verdict, 'no_match');
}

function testQueue() {
    const now = Date.UTC(2026, 10, 30);
    const tasks = IdentityAiJudgeService.buildQueueTasks(
        [
            { key: 'movie:1', tmdbId: 1, mediaType: 'movie', title: 'A', priority: 'LOW' },
            { key: 'movie:2', tmdbId: 2, mediaType: 'movie', title: 'B', priority: 'CRITICAL', productRank: 3 },
            { key: 'movie:3', tmdbId: 3, mediaType: 'movie', title: 'C', snoozedUntil: now + 1000, manualStatus: 'no-kp-page' }
        ],
        [
            { id: '5453481', kinopoiskId: 5453481, name: 'Unknown Title', alternativeName: '', year: null },
            { id: '14113945', kinopoiskId: 14113945, name: 'Сопутствующий ущерб', year: 2026, deferredUntil: now + 1000 },
            { id: 'bad', kinopoiskId: 0 }
        ],
        now
    );
    assert.equal(tasks.length, 5, 'Items without a Kinopoisk ID are dropped');
    const ratings = tasks.find((task) => task.key === 'kp:5453481');
    assert.equal(ratings.kind, 'ratings');
    assert.equal(ratings.title, '', '«Unknown Title» is not shown as a title');
    assert.deepEqual(IdentityAiJudgeService.countQueueTasks(tasks), { all: 3, critical: 1, home: 2, ratings: 1, snoozed: 2 });
    assert.deepEqual(IdentityAiJudgeService.sortQueueTasks(tasks.filter((task) => !task.deferred)).map((task) => task.key), ['movie:2', 'kp:5453481', 'movie:1']);

    assert.equal(IdentityAiJudgeService.isDue({}, now), true);
    assert.equal(IdentityAiJudgeService.isDue({ aiNote: { at: now - 1000 } }, now), false);
    assert.equal(IdentityAiJudgeService.isDue({ aiNote: { at: now - IdentityAiJudgeService.RECHECK_MS } }, now), true);

    assert.equal(IdentityAiJudgeService.decideAction({ kind: 'home', verdict: 'match', id: 2, confidence: 0.99 }, 1), 'keep', '«Никогда» never saves');
    assert.equal(IdentityAiJudgeService.decideAction({ kind: 'ratings', verdict: 'match', id: 2, confidence: 1 }, 0.9), 'keep', 'A ratings match needs its IMDb ID');
    assert.deepEqual(IdentityAiJudgeService.normalizeSettings({ model: 'x y', threshold: 7 }), { model: 'deepseek-flash', threshold: 1, autoRun: true });
    assert.equal(IdentityAiJudgeService.normalizeSettings({ autoRun: false }).autoRun, false);
    assert.ok(Math.abs(IdentityAiJudgeService.estimateCostUsd({ promptTokens: 1_000_000, cacheHitTokens: 0, completionTokens: 0 }) - 0.3) < 1e-9);
}

async function testErrors() {
    const failing = new IdentityAiJudgeService({
        idMappingService,
        kinopoiskService: { searchMovies: async () => ({ docs: [{ id: 1, name: 'A', year: 2000 }, { id: 2, name: 'B', year: 2001 }] }) },
        firebaseManager: { getCurrentUser: () => ({ getIdToken: async () => 'token' }) },
        fetchImpl: async () => jsonResponse(409, { error: { code: 'AI_KEY_MISSING', message: 'No active DeepSeek key' } }),
        storage: null
    });
    const task = { kind: 'home', key: 'movie:9', title: 'C', originalTitle: 'C', year: 2000, mediaType: 'movie' };
    await assert.rejects(failing.resolveTask(task), (error) => error.code === 'AI_KEY_MISSING' && /API-ключи/.test(error.message));
    // Without the AI the rules still answer.
    assert.equal((await failing.resolveTask(task, { useAi: false })).verdict, 'uncertain');
}

(async () => {
    await testServer();
    await testHome();
    await testRatings();
    testQueue();
    await testErrors();
    console.log('identityAiJudge tests passed');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
