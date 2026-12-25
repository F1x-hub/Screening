/**
 * One thing stands in the place of a page's content: the loader, the content, or a card
 * that says what failed or asks a guest to sign in. The card never leaves the user
 * without a way on: it retries, goes back or home. What failed without the internet, a whole
 * page or a part of a list, loads by itself when the internet returns.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

/** @param {{ entries?: number }} [options] - pages in this tab's history */
function openPage(locales, { entries = 2 } = {}) {
    const { window } = new JSDOM(`
        <form id="filters"></form><div id="loader"></div><div id="content">content</div>`, {
        url: 'chrome-extension://test/page.html', runScripts: 'outside-only'
    });
    // jsdom has no layout: here only what display: none hides is invisible.
    window.Element.prototype.checkVisibility = function () { return !this.closest('[style*="display: none"]'); };
    for (let entry = 1; entry < entries; entry++) window.history.pushState(null, '', '#');
    window.i18n = { currentLocale: 'ru', get: key => key.split('.').reduce((node, part) => node?.[part], locales.ru) ?? key };
    window.chrome = { runtime: { getURL: file => `chrome-extension://test/${file}` } };
    let online = true;
    Object.defineProperty(window.navigator, 'onLine', { get: () => online });
    for (const file of ['AppError', 'ErrorRegistry', 'modules/ProviderErrorModules', 'ErrorNormalizer', 'ErrorPresentation']) {
        window.eval(read(`src/shared/errors/${file}.js`));
    }
    window.eval(read('src/shared/utils/Utils.js'));
    const $ = id => window.document.getElementById(id);
    let retries = 0;
    const signals = [];
    window.document.addEventListener('mascot:signal', event => signals.push(event.detail.type));
    const page = window.Utils.createPageStateManager({
        loader: $('loader'), contentContainer: $('content'), extras: [$('filters')], onRetry: () => { retries++; }
    });
    return {
        window, page, signals,
        retries: () => retries,
        setOnline: value => { online = value; },
        shown: () => ['loader', 'content', 'filters'].filter(id => $(id).style.display !== 'none'),
        cards: () => [...window.document.querySelectorAll('.error-state, .empty-state, .guest')],
        text: selector => window.document.querySelector(selector)?.textContent.trim(),
        signIn(user) { window.dispatchEvent(new window.CustomEvent('authStateChanged', { detail: { user } })); }
    };
}

const unanswered = () => Object.assign(new Error('no answer'), { code: 'unavailable' });

(async () => {
    const { locales } = await import(pathToFileURL(path.join(root, 'src/shared/i18n/locales.js')).href);

    // The card takes the place of the content and of the parts that mean nothing without it.
    {
        const { window, page, shown, cards, text, signals, retries } = openPage(locales);
        page.showLoader();
        assert.deepEqual(shown(), ['loader', 'filters']);
        page.showError(unanswered());
        assert.deepEqual(shown(), []);
        assert.equal(cards()[0].getAttribute('role'), 'alert');
        assert.equal(text('.error-state-title'), 'Сервер не ответил');
        assert.equal(text('.error-state-btn'), 'Повторить');
        assert.equal(text('.error-state-details pre'), 'no answer');
        assert.ok(signals.includes('error'));

        page.showError(new Error('<img src=x onerror=alert(1)>'));
        assert.equal(cards().length, 1, 'A second failure replaces the first');
        assert.equal(window.document.querySelector('.error-state img'), null, 'The cause is text, not markup');
        page.showError(unanswered());

        window.document.querySelector('.error-state-btn').click();
        assert.equal(retries(), 1);
        assert.equal(window.document.querySelector('.error-state-btn').disabled, true, 'The pressed button waits for the answer');
        page.showContent();
        assert.deepEqual([cards().length, shown()], [0, ['content', 'filters']]);
        window.close();
    }

    // Without the internet: the page opens by itself when it is back, once, and only while the card is up.
    {
        const { window, page, text, retries, setOnline } = openPage(locales);
        setOnline(false);
        page.showError(unanswered());
        assert.equal(text('.error-state-title'), 'Нет интернета');
        setOnline(true);
        window.dispatchEvent(new window.Event('online'));
        window.dispatchEvent(new window.Event('online'));
        await new Promise(setImmediate);
        assert.equal(retries(), 1);
        page.showError(unanswered());
        page.showContent();
        window.dispatchEvent(new window.Event('online'));
        await new Promise(setImmediate);
        assert.equal(retries(), 1, 'A page that has opened does not load again');
        window.close();
    }

    // A list that was not continued says so beside itself; hidden with its list it waits for a press.
    {
        const { window, text } = openPage(locales);
        const list = window.document.getElementById('content');
        let loads = 0;
        const fail = () => list.after(window.Utils.retryBanner('errors.more_failed', () => { loads++; }));
        const banners = () => window.document.querySelectorAll('.banner--danger[role="alert"]').length;
        fail();
        assert.equal(text('.banner__body'), locales.ru.errors.more_failed);
        window.document.querySelector('[data-retry]').click();
        assert.deepEqual([loads, banners()], [1, 0], 'The line is gone while the list loads');
        fail();
        window.document.querySelector('.banner').style.display = 'none';
        window.dispatchEvent(new window.Event('online'));
        assert.equal(loads, 1);
        window.document.querySelector('.banner').style.display = '';
        window.dispatchEvent(new window.Event('online'));
        assert.deepEqual([loads, banners()], [2, 0]);
        window.close();
    }

    // A failure that time cannot change is not repeated: the way back, or Home from a new tab.
    {
        const final = window => new window.AppError('MOVIE_NOT_FOUND', { retryable: false });
        const opened = openPage(locales);
        let back = 0;
        opened.window.history.back = () => { back++; };
        opened.page.showError(final(opened.window));
        assert.equal(opened.text('.error-state-btn'), 'Вернуться назад');
        opened.window.document.querySelector('.error-state-btn').click();
        opened.window.dispatchEvent(new opened.window.Event('online'));
        assert.deepEqual([back, opened.retries()], [1, 0]);
        opened.window.close();

        const alone = openPage(locales, { entries: 1 });
        alone.page.showError(final(alone.window));
        assert.equal(alone.text('.error-state-btn'), 'На главную');
        alone.window.close();
    }

    // A guest: the card opens the sign-in window, and the page goes on when that window has closed.
    {
        const { window, page, shown, cards, text, signIn } = openPage(locales);
        const opened = [];
        window.navigation = { authModal: null, showAuthModal(mode) { opened.push(mode); this.authModal = {}; } };
        let goesOn = 0;
        page.showSignIn('profile.guest', () => { goesOn++; });
        assert.deepEqual(shown(), []);
        assert.equal(text('.guest__title'), locales.ru.profile.guest.title);
        assert.deepEqual([...cards()[0].querySelectorAll('[data-i18n]')].map(node => node.dataset.i18n),
            ['profile.guest.title', 'profile.guest.text', 'navbar.sign_in', 'navbar.create_account'], 'A change of the language translates the card');
        for (const button of window.document.querySelectorAll('[data-sign-in]')) button.click();
        assert.deepEqual(opened, ['login', 'register']);
        signIn({ uid: 'me' });
        assert.equal(goesOn, 0, 'The window still checks the account');
        window.navigation.authModal = null;
        signIn(null);
        assert.equal(goesOn, 0);
        signIn({ uid: 'me' });
        assert.equal(goesOn, 1);
        page.showContent();
        signIn({ uid: 'me' });
        assert.equal(goesOn, 1, 'The card is gone and listens no more');
        window.close();
    }

    // Every page that shows the card has its words in both languages.
    for (const [locale, texts] of Object.entries(locales)) {
        for (const key of ['ratings.guest', 'profile.guest', 'movie_details.guest', 'search.guest', 'search.guest_query', 'bookmarks.guest',
            'calendar.guest', 'news.guest', 'random.pool_marathon.guest', 'errors.offline', 'errors.server', 'errors.profile.not_found']) {
            const words = key.split('.').reduce((node, part) => node?.[part], texts);
            assert.ok(words?.title && (words.text || words.message), `${locale}: ${key}`);
        }
        for (const action of ['retry', 'back', 'home']) assert.ok(texts.errors.actions[action], `${locale}: errors.actions.${action}`);
        assert.ok(texts.errors.more_failed, `${locale}: errors.more_failed`);
    }

    console.log('Page states passed: one card in place of the content, a way on from every failure, a guest goes on after the sign-in.');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
