import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const i18n = createRequire(import.meta.url)('./helpers/i18n.cjs').loadI18n('ru');
const sandbox = {
    console,
    Date,
    window: {},
    globalThis: {},
    kinopoiskQuota: {
        getQuotaStatus: () => ({ exhausted: true, until: Date.now() + 3600000, remainingMs: 3600000 })
    },
    i18n
};
sandbox.window = sandbox.globalThis;
sandbox.globalThis.kinopoiskQuota = sandbox.kinopoiskQuota;
sandbox.globalThis.i18n = sandbox.i18n;
const context = vm.createContext(sandbox);
const runtime = sandbox.globalThis;

function load(relativePath) {
    const filename = path.join(rootDir, relativePath);
    const source = fs.readFileSync(filename, 'utf8');
    new vm.Script(source, { filename }).runInContext(context);
}

load('src/shared/errors/AppError.js');
load('src/shared/errors/ErrorRegistry.js');
load('src/shared/errors/modules/ProviderErrorModules.js');
load('src/shared/errors/ErrorNormalizer.js');
load('src/shared/errors/ErrorPresentation.js');

const quotaError = runtime.errorNormalizer.normalize(new Error('Kinopoisk daily quota exhausted'), {
    operation: 'movie-details-load'
});
assert.equal(quotaError.code, 'KINOPOISK_DAILY_LIMIT');
assert.equal(quotaError.retryable, false);
assert.equal(quotaError.params.remainingMs, 3600000);

const statusQuotaError = runtime.errorNormalizer.normalize(new Error('HTTP error! status: 402'), {
    operation: 'movie-details-load',
    category: 'provider'
});
assert.equal(statusQuotaError.code, 'KINOPOISK_ACCESS_DENIED');

const explicitStatusQuotaError = runtime.errorNormalizer.normalize(new Error('HTTP 402: daily quota reached'), {
    operation: 'movie-details-load',
    category: 'provider'
});
assert.equal(explicitStatusQuotaError.code, 'KINOPOISK_DAILY_LIMIT');

assert.equal(runtime.errorNormalizer.normalize(new Error('HTTP error! status: 401'), {
    category: 'provider'
}).code, 'KINOPOISK_AUTH');
assert.equal(runtime.errorNormalizer.normalize(new Error('HTTP error! status: 403'), {
    category: 'provider'
}).code, 'KINOPOISK_ACCESS_DENIED');
assert.equal(runtime.errorNormalizer.normalize(new Error('HTTP error! status: 429'), {
    category: 'provider'
}).code, 'KINOPOISK_RATE_LIMITED');
assert.equal(runtime.errorNormalizer.normalize(new Error('HTTP error! status: 503'), {
    category: 'provider'
}).code, 'KINOPOISK_SERVER');
assert.equal(runtime.errorNormalizer.normalize({
    name: 'KinopoiskNetworkError',
    code: 'KINOPOISK_NETWORK',
    message: 'Failed to fetch'
}, { category: 'provider' }).code, 'KINOPOISK_NETWORK');

const quotaPresentation = runtime.ErrorPresentation.getPresentation(quotaError);
assert.equal(quotaPresentation.primary, 'retry');
assert.equal(quotaPresentation.message, 'Данные появятся, когда лимит обновится. Попробуйте через 1\u00a0ч.');
assert.doesNotMatch(quotaPresentation.message, /daily quota|Failed to get movie details/i);

const untimed = runtime.ErrorPresentation.getPresentation(new runtime.AppError('KINOPOISK_DAILY_LIMIT'));
assert.equal(untimed.message, 'Данные появятся, когда лимит обновится. Попробуйте позже.', 'without a known time it names none');

i18n.currentLocale = 'en';
const englishPresentation = runtime.ErrorPresentation.getPresentation(quotaError);
assert.equal(englishPresentation.title, 'No more Kinopoisk requests for today');
assert.equal(englishPresentation.primaryLabel, 'Try again');

const userMessage = runtime.errorNormalizer.normalize('Пожалуйста, войдите в систему');
assert.equal(userMessage.code, 'USER_MESSAGE');
assert.equal(runtime.ErrorPresentation.getPresentation(userMessage).message, 'Пожалуйста, войдите в систему');

// A read that never reached the database is about the server, whatever its text says.
i18n.currentLocale = 'ru';
const shown = error => {
    const { title, primary, primaryLabel } = runtime.ErrorPresentation.getPresentation(error);
    return [title, primary, primaryLabel];
};
const unanswered = Object.assign(new Error('Failed to fetch: network'), { code: 'unavailable' });
assert.equal(runtime.errorNormalizer.normalize(unanswered, { category: 'provider' }).code, 'SERVER_UNAVAILABLE');
assert.deepEqual(shown(unanswered), ['Сервер не ответил', 'retry', 'Повторить']);
runtime.navigator = { onLine: false };
assert.deepEqual(shown(unanswered), ['Нет интернета', 'retry', 'Повторить'], 'without the internet the page says so');

// What time cannot change offers the way back, and Home in a tab that has nowhere to go back to.
const final = new runtime.AppError('PROFILE_NOT_FOUND', { retryable: false });
assert.deepEqual(shown(final).slice(1), ['home', 'На главную']);
runtime.history = { length: 2 };
assert.deepEqual(shown(final).slice(1), ['back', 'Вернуться назад']);

const customRegistry = new runtime.ErrorRegistry();
customRegistry.register({
    id: 'custom',
    priority: 200,
    matches: (error) => error?.code === 'CUSTOM_FAILURE',
    normalize: () => new runtime.AppError('CUSTOM_NORMALIZED', { retryable: false })
});
assert.equal(customRegistry.resolve({ code: 'CUSTOM_FAILURE' }).code, 'CUSTOM_NORMALIZED');

console.log('✅ Modular error system normalization and localization contract passed');
