// «Проверка ID» AI judge: the admin-only function (functions/identityAiJudge.js), the
// DeepSeek balance adapter, and the page-side rules in IdentityAiJudgeService.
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
    { kpId: 409424, name: 'Дюна', original: 'Dune', year: 2021, type: 'movie' },
    { kpId: 2981, name: 'Дюна', original: 'Dune', year: 1984, type: 'movie' }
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
    assert.equal(parseVerdict('{"verdict":"match","kpId":1,"confidence":0.9,"reasons":[]}', CANDIDATES).verdict, 'uncertain');
    assert.equal(parseVerdict('not json', CANDIDATES).verdict, 'uncertain');
    const parsed = parseVerdict('```json\n{"verdict":"match","kpId":409424,"confidence":1.7,"reasons":["a","b","c","d"]}\n```', CANDIDATES);
    assert.deepEqual(parsed, { verdict: 'match', kpId: 409424, confidence: 1, reasons: ['a', 'b', 'c'] });
    assert.equal(parseVerdict('{"verdict":"no_match","kpId":409424,"confidence":0.8}', CANDIDATES).kpId, null);

    // The request carries the fixed system prompt, JSON mode and only sanitized data.
    let sent = null;
    const pool = createPool([{ keyId: 'k1', value: 'sk-test-1' }]);
    const judge = createIdentityAiJudge({
        keyPool: pool,
        fetchImpl: async (url, init) => {
            sent = { url, init, body: JSON.parse(init.body) };
            return jsonResponse(200, {
                model: 'deepseek-flash',
                choices: [{ message: { content: '{"verdict":"match","kpId":409424,"confidence":0.93,"reasons":["Совпали год и название"]}' } }],
                usage: { prompt_tokens: 900, completion_tokens: 40, prompt_cache_hit_tokens: 600 }
            });
        }
    });
    const verdict = await judge.judge({
        source: { ...SOURCE, overview: 'x'.repeat(5000), injected: 'ignored' },
        candidates: [...CANDIDATES, { kpId: 'bad' }, CANDIDATES[0]]
    });
    assert.equal(sent.url, 'https://api.deepseek.com/chat/completions');
    assert.equal(sent.init.headers.Authorization, 'Bearer sk-test-1');
    assert.equal(sent.body.model, 'deepseek-flash');
    assert.deepEqual(sent.body.response_format, { type: 'json_object' });
    assert.equal(sent.body.messages[0].content, SYSTEM_PROMPT);
    const userData = JSON.parse(sent.body.messages[1].content);
    assert.equal(userData.candidates.length, 2, 'Invalid and duplicate candidates are dropped');
    assert.ok(userData.source.overview.length <= 600);
    assert.ok(!('injected' in userData.source));
    assert.equal(verdict.verdict, 'match');
    assert.equal(verdict.kpId, 409424);
    assert.deepEqual(verdict.usage, { promptTokens: 900, completionTokens: 40, cacheHitTokens: 600 });
    assert.deepEqual(pool.outcomes, [{ keyId: 'k1', outcome: 'success' }]);

    // A rejected key is parked and the next one is tried.
    const calls = [];
    const rotating = createIdentityAiJudge({
        keyPool: createPool([{ keyId: 'k1', value: 'bad' }, { keyId: 'k2', value: 'good' }]),
        fetchImpl: async (url, init) => {
            calls.push(init.headers.Authorization);
            if (init.headers.Authorization === 'Bearer bad') return jsonResponse(401, {});
            return jsonResponse(200, { choices: [{ message: { content: '{"verdict":"uncertain","kpId":null,"confidence":0.4,"reasons":[]}' } }] });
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

function createClient({ docsByQuery = {}, answer = null, onCall = null } = {}) {
    const searches = [];
    const idMappingService = {
        isCompatibleType(mediaType, kpType) {
            if (!kpType) return true;
            return mediaType === 'tv' ? /series/.test(kpType) : !/series/.test(kpType);
        }
    };
    const service = new IdentityAiJudgeService({
        idMappingService,
        kinopoiskService: {
            async searchMovies(query) {
                searches.push(query);
                return { docs: docsByQuery[query] || [] };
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
    return { service, searches };
}

async function testClient() {
    assert.equal(IdentityAiJudgeService.normalizeTitle('Amélie: Ёлка & Co.'), 'amelie елка and co');

    // Nothing found: "not on Kinopoisk" without spending an AI call.
    let calls = 0;
    const empty = createClient({ onCall: () => { calls += 1; } });
    const none = await empty.service.judge({ title: 'Нет', originalTitle: 'Nothing', year: 2024, mediaType: 'movie' });
    assert.equal(none.verdict, 'no_match');
    assert.equal(none.by, 'rules');
    assert.equal(calls, 0);
    assert.deepEqual(empty.searches, ['Nothing', 'Нет'], 'Both titles are searched when the first finds little');

    // One exact original title + year + type: settled by the rules.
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
    const ruled = await exact.service.judge({ title: 'Дюна', originalTitle: 'Dune', year: 2021, mediaType: 'movie' });
    assert.equal(ruled.verdict, 'match');
    assert.equal(ruled.kpId, 409424);
    assert.equal(ruled.by, 'rules');
    assert.equal(calls, 0);
    assert.deepEqual(exact.searches, ['Dune'], 'A close-year hit skips the second search');

    // Same name and year, but only one card is a series: the type settles it.
    const shogun = createClient({
        docsByQuery: {
            Shogun: [
                { id: 100, name: 'Сёгун', alternativeName: 'Shōgun', year: 2024, type: 'tv-series' },
                { id: 101, name: 'Сёгун', alternativeName: 'Shogun', year: 1980, type: 'tv-series' },
                { id: 102, name: 'Сёгун', alternativeName: 'Shogun', year: 2024, type: 'movie' }
            ]
        },
        onCall: () => { calls += 1; }
    });
    const series = await shogun.service.judge({ title: 'Сёгун', originalTitle: 'Shogun', year: 2024, mediaType: 'tv' });
    assert.equal(series.kpId, 100);
    assert.equal(series.by, 'rules');
    assert.equal(calls, 0);

    // Names that do not line up: the AI decides, and the gates can overrule it.
    let sentBody = null;
    const ambiguous = createClient({
        docsByQuery: {
            'Аварийная посадка любви': [
                { id: 200, name: 'Аварийная посадка любви', alternativeName: 'Crash Landing on You', year: 2019, type: 'tv-series' },
                { id: 201, name: 'Аварийная посадка любви', alternativeName: 'Crash Landing on You', year: 2019, type: 'movie' },
                { id: 202, name: 'Посадка', alternativeName: 'Landing', year: 2020, type: 'tv-series' }
            ]
        },
        answer: { verdict: 'match', kpId: 201, confidence: 0.97, reasons: ['Совпал год'], model: 'deepseek-flash', usage: { promptTokens: 1000, completionTokens: 50, cacheHitTokens: 800 } },
        onCall: (body, init) => { sentBody = body; assert.equal(init.headers.Authorization, 'Bearer token'); }
    });
    const gated = await ambiguous.service.judge({ title: 'Аварийная посадка любви', originalTitle: '사랑의 불시착', year: 2019, mediaType: 'tv' });
    assert.deepEqual(ambiguous.searches, ['사랑의 불시착', 'Аварийная посадка любви']);
    assert.equal(sentBody.action, 'judge');
    assert.equal(sentBody.model, 'deepseek-flash');
    assert.ok(sentBody.candidates.every((candidate) => !('poster' in candidate)), 'Posters are not sent to the AI');
    assert.equal(gated.verdict, 'uncertain', 'A film card cannot be linked to a TMDB series');
    assert.match(gated.reasons[0], /Тип не совпадает/);
    const usage = await ambiguous.service.getUsage();
    assert.equal(usage.requests, 1);
    assert.equal(usage.promptTokens, 1000);

    const service = ambiguous.service;
    const item = { mediaType: 'movie', year: 2010 };
    const candidates = [{ kpId: 1, year: 2014, type: 'movie' }, { kpId: 2, year: 2011, type: 'movie' }];
    assert.equal(service.applyGates(item, candidates, { verdict: 'match', kpId: 1, confidence: 1, reasons: [] }).verdict, 'uncertain');
    assert.equal(service.applyGates(item, candidates, { verdict: 'match', kpId: 2, confidence: 1, reasons: [] }).verdict, 'match');
    assert.equal(service.applyGates(item, candidates, { verdict: 'match', kpId: 3, confidence: 1, reasons: [] }).verdict, 'uncertain');

    assert.equal(IdentityAiJudgeService.decideAction({ verdict: 'match', kpId: 2, confidence: 0.95 }, 0.9), 'save');
    assert.equal(IdentityAiJudgeService.decideAction({ verdict: 'match', kpId: 2, confidence: 0.85 }, 0.9), 'keep');
    assert.equal(IdentityAiJudgeService.decideAction({ verdict: 'no_match', kpId: null, confidence: 0.95 }, 0.9), 'snooze');
    assert.equal(IdentityAiJudgeService.decideAction({ verdict: 'match', kpId: 2, confidence: 0.99 }, 1), 'keep', '«Никогда» never saves');
    assert.equal(IdentityAiJudgeService.decideAction({ verdict: 'uncertain', confidence: 1 }, 0.5), 'keep');

    assert.deepEqual(IdentityAiJudgeService.normalizeSettings({ model: 'x y', threshold: 7, autoAsk: 'yes' }), { model: 'deepseek-flash', threshold: 1, autoAsk: false });
    assert.ok(IdentityAiJudgeService.estimateCostUsd({ promptTokens: 1_000_000, cacheHitTokens: 0, completionTokens: 0 }) - 0.3 < 1e-9);

    // Server errors arrive as readable Russian messages with their code.
    const failing = new IdentityAiJudgeService({
        idMappingService: {},
        kinopoiskService: { searchMovies: async () => ({ docs: [{ id: 1, name: 'A', year: 2000 }, { id: 2, name: 'B', year: 2001 }] }) },
        firebaseManager: { getCurrentUser: () => ({ getIdToken: async () => 'token' }) },
        fetchImpl: async () => jsonResponse(409, { error: { code: 'AI_KEY_MISSING', message: 'No active DeepSeek key' } }),
        storage: null
    });
    await assert.rejects(
        failing.judge({ title: 'C', originalTitle: 'C', year: 2000, mediaType: 'movie' }),
        (error) => error.code === 'AI_KEY_MISSING' && /Ключи провайдеров/.test(error.message)
    );
}

(async () => {
    await testServer();
    await testClient();
    console.log('identityAiJudge tests passed');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
