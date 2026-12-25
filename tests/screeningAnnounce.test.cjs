// The announcement of a screening: only an administrator reaches the bot, its secret never leaves the function,
// and the extension puts every refusal into words.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createScreeningAnnounceHandler } = require('../functions/screeningAnnounce.js');
const { setAdminCors } = require('../functions/adminAuth.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const SECRET = 'made-up-secret';
const announcement = { movie: { name: 'Зелёная книга' }, scheduledAt: 1798000000000, rawDateStr: '26.12.2026, 20:00', stampImage: { data: '/9j/4A==', contentType: 'image/jpeg' } };

function createHandler({ answer = { status: 200, body: { success: true } }, secret = SECRET } = {}) {
    const asked = [], logs = [];
    const handler = createScreeningAnnounceHandler({
        getBotSecret: () => secret,
        setCors: setAdminCors,
        verifyAdminRequest: async req => {
            const token = req.headers.authorization;
            if (token !== 'Bearer admin') throw Object.assign(new Error('no'), { statusCode: token ? 403 : 401 });
        },
        fetchImpl: async (url, options) => {
            asked.push({ url, options });
            if (answer instanceof Error) throw answer;
            return { ok: answer.status < 300, status: answer.status, json: async () => answer.body };
        },
        logger: { error: (...line) => logs.push(line) }
    });
    const call = async (method, { body, authorization = 'Bearer admin', origin } = {}) => {
        const res = {
            statusCode: 200, headers: {}, body: null,
            status(code) { this.statusCode = code; return this; },
            set(name, value) { this.headers[name] = value; return this; },
            json(value) { this.body = value; return this; },
            send(value) { this.body = value; return this; }
        };
        await handler({ method, body, headers: { ...(authorization ? { authorization } : {}), ...(origin ? { origin } : {}) } }, res);
        return res;
    };
    return { call, asked, logs };
}

(async () => {
    // Nobody but an administrator of the extension gets as far as the bot.
    const guarded = createHandler();
    assert.equal((await guarded.call('POST', { body: announcement, authorization: null })).body.error.code, 'AUTH_REQUIRED');
    const stranger = await guarded.call('POST', { body: announcement, authorization: 'Bearer somebody' });
    assert.deepEqual([stranger.statusCode, stranger.body.error.code], [403, 'ADMIN_REQUIRED']);
    assert.equal((await guarded.call('POST', { body: announcement, origin: 'https://evil.example' })).statusCode, 403);
    assert.equal((await guarded.call('DELETE')).statusCode, 405);
    assert.equal((await guarded.call('OPTIONS')).statusCode, 204);
    for (const body of [undefined, {}, { movie: {}, scheduledAt: 1 }, { movie: { name: 'Имя' }, scheduledAt: 'завтра' }]) {
        assert.equal((await guarded.call('POST', { body })).body.error.code, 'INVALID_ANNOUNCEMENT');
    }
    assert.equal(guarded.asked.length, 0);

    // The bot gets the announcement and nothing else the page may have sent along.
    const sent = await guarded.call('POST', { body: { ...announcement, chatId: 'another' }, origin: 'chrome-extension://abc' });
    assert.deepEqual([sent.statusCode, sent.body], [200, { data: { ok: true } }]);
    assert.equal(guarded.asked[0].options.headers.Authorization, `Bearer ${SECRET}`);
    assert.deepEqual(JSON.parse(guarded.asked[0].options.body), announcement);

    // Asking whether it is there needs no secret.
    assert.equal((await guarded.call('GET')).statusCode, 200);
    assert.equal(guarded.asked[1].options.headers, undefined);

    const cases = [
        [{ secret: '' }, 'NOT_CONFIGURED'],
        [{ answer: { status: 401, body: { error: 'Unauthorized' } } }, 'BOT_SECRET_REJECTED'],
        [{ answer: { status: 500, body: { error: 'Не удалось отправить анонс в Telegram.' } } }, 'BOT_REFUSED'],
        [{ answer: new Error('fetch failed') }, 'BOT_UNAVAILABLE']
    ];
    for (const [options, code] of cases) {
        const { call, logs } = createHandler(options);
        const refused = await call('POST', { body: announcement });
        assert.equal(refused.body.error.code, code);
        assert.doesNotMatch(JSON.stringify([refused, logs]), new RegExp(SECRET), `${code} tells nothing of the secret`);
    }
    assert.equal((await createHandler({ answer: { status: 500, body: { error: 'Нет канала' } } }).call('POST', { body: announcement })).body.error.message, 'Нет канала');

    // The extension: the function is all it knows, and an answer of any kind becomes a line for the page.
    const background = read('src/background/background.js');
    assert.doesNotMatch(background, /movie-preview-bot|Bearer [A-Za-z0-9]/);
    const source = background.slice(background.indexOf('const SCREENING_ANNOUNCE_URL'), background.indexOf('// end of the announcement bot'));
    const ask = (answer, token = async () => 'token') => new Function('getIdToken', 'fetch', `${source}\nreturn askAnnounceBot;`)(token, async () => {
        if (answer instanceof Error) throw answer;
        return { ok: answer.status < 300, status: answer.status, json: async () => { if (!answer.body) throw new Error('html'); return answer.body; } };
    });
    assert.deepEqual(await ask({ status: 200, body: { data: { ok: true } } })(announcement), { success: true });
    assert.match((await ask({ status: 404 })()).error, /не развёрнута/);
    assert.match((await ask({ status: 502, body: { error: { code: 'BOT_SECRET_REJECTED' } } })()).error, /API_SECRET/);
    assert.equal((await ask({ status: 502, body: { error: { code: 'BOT_REFUSED', message: 'Нет канала' } } })()).error, 'Нет канала');
    assert.equal((await ask(new Error('offline'))()).error, 'Нет связи с сервером. Повторите попытку.');
    assert.equal((await ask({ status: 200 }, async () => { throw new Error('expired'); })()).error, 'Вход устарел. Войдите снова.');
    console.log('screeningAnnounce.test.cjs: all tests passed');
})().catch(error => { console.error(error); process.exit(1); });
