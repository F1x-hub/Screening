/**
 * Behavior regressions from the popup audit. The real PopupManager, HTML,
 * Utils and translations run in JSDOM; only platform/service boundaries are
 * mocked. This does not establish installed-extension or provider behavior.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { pageScript } = require('./helpers/i18n.cjs');

const projectRoot = path.resolve(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(projectRoot, relativePath), 'utf8');

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise, resolve, reject };
}

async function settle() {
    // Drain the real async handlers without using wall-clock sleeps.
    await new Promise(resolve => setImmediate(resolve));
}

function createClock(window) {
    let now = 1000;
    let nextId = 1;
    const tasks = new Map();
    window.setTimeout = (callback, delay = 0, ...args) => {
        const id = nextId++;
        tasks.set(id, { callback, args, at: now + Number(delay) });
        return id;
    };
    window.clearTimeout = id => tasks.delete(id);
    Object.defineProperty(window.performance, 'now', { value: () => now });
    return {
        tick(duration) {
            const end = now + duration;
            for (let count = 0; count < 1000; count++) {
                const due = [...tasks.entries()].filter(([, task]) => task.at <= end)
                    .sort((a, b) => a[1].at - b[1].at)[0];
                if (!due) {
                    now = end;
                    return;
                }
                const [id, task] = due;
                tasks.delete(id);
                now = task.at;
                task.callback(...task.args);
            }
            throw new Error('Timer loop did not settle');
        }
    };
}

function createStorage() {
    const store = {};
    return {
        store,
        get(keys, callback) {
            const result = {};
            for (const key of Array.isArray(keys) ? keys : [keys]) result[key] = store[key];
            callback?.(result);
            return Promise.resolve(result);
        },
        set(values, callback) {
            Object.assign(store, values);
            callback?.();
            return Promise.resolve();
        },
        remove(keys, callback) {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete store[key];
            callback?.();
            return Promise.resolve();
        }
    };
}

function rating(id, overrides = {}) {
    return {
        id: String(id), userId: 'viewer', userName: 'Viewer', userPhoto: '',
        movieId: Number(id), rating: 8, comment: '', createdAt: '2026-10-08T00:00:00Z',
        movie: { kinopoiskId: Number(id), name: `Film ${id}`, year: 2024, genres: ['Drama'], posterUrl: '' },
        ...overrides
    };
}

function page(ratings, overrides = {}) {
    return { ratings, lastDocId: ratings.at(-1)?.id || null, lastDoc: null, hasMore: false, ...overrides };
}

function createHarness({ locale = 'en', bindEvents = true } = {}) {
    const dom = new JSDOM(read('src/popup/popup.html'), {
        runScripts: 'outside-only', pretendToBeVisual: true,
        url: 'chrome-extension://popup-audit/src/popup/popup.html'
    });
    const { window } = dom;
    const { document } = window;
    const clock = createClock(window);
    const openedTabs = [];
    const errors = [];
    const toasts = [];
    const resets = [];
    const state = { user: { uid: 'viewer', displayName: 'Viewer', email: 'viewer@example.test', photoURL: '' } };
    const userService = {
        getUserProfile: async () => ({ displayName: 'Viewer', approvalStatus: 'approved' }),
        ensureUserProfile: async user => ({ profile: await userService.getUserProfile(user.uid, { throwOnError: true }), created: false }),
        createOrUpdateUserProfile: async () => { throw new Error('a sign-in must not rewrite a profile'); }
    };
    const cacheService = {
        getCachedRatingsWithBackgroundRefresh: async () => page([]),
        fetchAndCacheRatings: async () => page([]),
        clearCache: async () => {}
    };
    const ratingService = {
        draftKey: (uid, movieId) => `draft_${uid}_${movieId}`,
        getRating: async () => null
    };
    const kinopoiskService = { searchMovies: async () => ({ docs: [] }), withoutEmptyRecords: docs => docs };
    window.chrome = {
        runtime: {
            getURL: relativePath => `chrome-extension://popup-audit/${relativePath}`,
            sendMessage: (_message, callback) => { callback?.({ success: false }); return Promise.resolve({ success: false }); },
            onMessage: { addListener() {}, removeListener() {} }
        },
        storage: { local: createStorage(), sync: createStorage(), onChanged: { addListener() {} } },
        tabs: { create: options => { openedTabs.push(options); return Promise.resolve(options); } },
        i18n: { getUILanguage: () => locale }
    };
    window.firebaseManager = {
        getCurrentUser: () => state.user,
        getUserService: () => userService,
        getRatingService: () => ratingService,
        getRatingsCacheService: () => cacheService,
        getKinopoiskService: () => kinopoiskService,
        signOut: async () => { state.user = null; },
        sendPasswordResetEmail: async email => { resets.push(email); },
        auth: { sendPasswordResetEmail: async email => { resets.push(email); } }
    };
    window.AuthManager = { clearAuthData: async () => {}, getAuthData: async () => null };
    window.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
    };
    window.console = { log() {}, warn() {}, error() {}, debug() {}, table() {} };
    // jsdom has no layout: every connected element counts as rendered.
    Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', { get() { return this.isConnected ? document.body : null; } });
    window.navigator.locks = { request: async (_name, run) => run() };
    // It gives an extension's address no storage either.
    const kept = new Map();
    Object.defineProperty(window, 'localStorage', { value: {
        getItem: name => kept.get(name) ?? null, setItem: (name, value) => { kept.set(name, value); }, removeItem: name => { kept.delete(name); }
    } });
    const context = dom.getInternalVMContext();
    const evaluate = (relativePath, source = read(relativePath)) => vm.runInContext(source, context, { filename: relativePath });
    evaluate('src/shared/utils/Utils.js');
    evaluate('src/shared/utils/Icons.js');
    window.Utils.showToast = (message, type, _duration, options = {}) => { toasts.push({ message, type, ...options }); return { dismiss() {} }; };
    evaluate('src/shared/components/ConfirmDialog.js');
    evaluate('src/shared/components/RatingDialog.js');
    Object.assign(window, { getRatingTheme: () => '', getRatingIconMarkup: () => '<svg></svg>' });
    vm.runInContext(pageScript, context);
    window.i18n.currentLocale = locale;
    const popupSource = read('src/popup/popup.js');
    const bootstrapIndex = popupSource.indexOf("document.addEventListener('DOMContentLoaded'");
    assert.ok(bootstrapIndex > 0, 'test must omit the page bootstrap, not application methods');
    evaluate('src/popup/popup.js', popupSource.slice(0, bootstrapIndex).replace(/^import .*$/gm, '') + '\nwindow.PopupManager = PopupManager;');
    window.PopupManager.prototype.start = async () => {};
    const manager = new window.PopupManager();
    manager.elements = manager.initializeElements();
    manager.elements.mainContent.style.display = 'flex';
    manager.elements.headerActionsGroup.style.display = 'flex';
    manager.showError = message => { errors.push(message); };
    if (bindEvents) manager.setupEventListeners();
    manager.updateAuthUI(true, state.user, false);
    return { dom, window, document, clock, manager, state, errors, toasts, resets, openedTabs,
        userService, cacheService, ratingService, kinopoiskService,
        dispose() { manager.dispose(); dom.window.close(); } };
}

function key(harness, target, name, options = {}) {
    const event = new harness.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options });
    target.dispatchEvent(event);
    return event;
}

/** Puts ratings on the page as a list that has been read to its end. */
function list(harness, ratings) {
    Object.assign(harness.manager, { ratings, ratingsLoaded: true, hasMore: false });
    harness.manager.renderRatings();
}

const isRatingOpen = harness => Boolean(harness.window.RatingDialog.instance?.isOpen());
const pressStar = (harness, score) => harness.document.querySelector(`.star-rating-btn[data-rating="${score}"]`).click();

function submit(harness, form) {
    form.dispatchEvent(new harness.window.Event('submit', { bubbles: true, cancelable: true }));
}

const cases = [];
function test(name, run) { cases.push({ name, run }); }

test('popup and side panel sizing modes stay synchronized on the document and body', async h => {
    h.manager.initializeSurface();
    assert.equal(h.document.documentElement.classList.contains('popup-document--sidepanel'), false);
    assert.equal(h.document.body.classList.contains('popup-page--sidepanel'), false);

    h.dom.reconfigure({ url: 'http://localhost/popup.html?view=sidepanel' });
    h.manager.initializeSurface();
    assert.equal(h.document.documentElement.classList.contains('popup-document--sidepanel'), true);
    assert.equal(h.document.body.classList.contains('popup-page--sidepanel'), true);

    h.dom.reconfigure({ url: 'chrome-extension://popup-audit/src/popup/popup.html' });
    h.manager.initializeSurface();
    assert.equal(h.document.documentElement.classList.contains('popup-document--sidepanel'), false);
    assert.equal(h.document.body.classList.contains('popup-page--sidepanel'), false);
});

test('untrusted rating and search fields remain text; failed images use CSP-safe fallback listeners', async h => {
    const payload = '\"><button id="injected-control">Injected</button><img alt="';
    const item = rating(1, { userId: 'other', userName: payload, userPhoto: payload,
        movie: { kinopoiskId: 1, name: payload, year: payload, genres: [payload], posterUrl: payload } });
    const card = h.manager.createRatingElementSync(item);
    h.manager.elements.feedContent.appendChild(card);
    assert.equal(h.document.getElementById('injected-control'), null, 'shared metadata must not create markup');
    assert.equal(card.querySelector('.rating-author-name').textContent, payload, 'author text is retained safely');
    assert.ok(card.querySelector('.rating-movie-title').textContent.includes(payload), 'movie title is retained safely');
    for (const image of card.querySelectorAll('img')) {
        assert.equal(image.hasAttribute('onerror'), false, 'MV3 cannot use an inline fallback handler');
        image.src = 'https://images.example.test/missing.jpg';
        image.dispatchEvent(new h.window.Event('error'));
        assert.ok(image.getAttribute('src').includes('/src/shared/assets/icons/app/'), 'error event applies a local fallback');
    }
    h.manager.elements.searchInput.value = 'Film';
    h.manager.displaySearchResults([{ kinopoiskId: 2, name: payload, year: payload, genres: [payload], posterUrl: payload }]);
    assert.equal(h.document.getElementById('injected-control'), null, 'search attributes must not create markup');
    const searchImage = h.manager.elements.searchResults.querySelector('img');
    assert.equal(searchImage.hasAttribute('onerror'), false);
    searchImage.src = 'https://images.example.test/missing.jpg';
    searchImage.dispatchEvent(new h.window.Event('error'));
    assert.ok(searchImage.getAttribute('src').includes('/src/shared/assets/icons/app/'));

    const unsafe = h.manager.createRatingElementSync(rating(3, {
        userId: 'other', userPhoto: 'javascript:alert(1)',
        movie: { kinopoiskId: 3, name: 'Film', posterUrl: 'javascript:alert(1)' }
    }));
    assert.ok([...unsafe.querySelectorAll('img')].every(image => !/^javascript:/i.test(image.getAttribute('src') || '')), 'non-image schemes are rejected');
});

test('film, author, search result and rating menu support native keyboard activation', async h => {
    const card = h.manager.createRatingElementSync(rating(4, {
        movie: { kinopoiskId: 4, name: 'Film', genres: [{ name: 'Drama' }, { name: 'Sci-Fi' }] }
    }));
    assert.equal(card.querySelector('.rating-genres-snippet').textContent, 'Drama, Sci-Fi', 'production renderer normalizes genre objects');
    h.manager.elements.feedContent.appendChild(card);
    const movieLink = card.querySelector('a[href*="movie-details.html"]');
    const authorLink = card.querySelector('a[href*="profile.html"]');
    assert.ok(movieLink && movieLink.href.includes('movieId=4'), 'film navigation is a native link');
    assert.ok(authorLink && authorLink.href.includes('userId=viewer'), 'author navigation is a native link');
    const button = card.querySelector('.rating-menu-btn');
    assert.equal(button.tagName, 'BUTTON');
    button.focus();
    // Browsers synthesize click for keyboard activation; JSDOM does not.
    button.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    const menu = h.document.getElementById('popup-menu-4');
    assert.ok(!menu.hidden && menu.style.display !== 'none', 'keyboard-generated click opens the menu');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    key(h, h.document.activeElement, 'Escape');
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(h.document.activeElement, button, 'Escape returns menu focus to its trigger');
    h.manager.displaySearchResults([{ kinopoiskId: 5, name: 'Film', genres: [] }]);
    const result = h.manager.elements.searchResults.querySelector('.search-result-item');
    assert.equal(result.tagName, 'A');
    assert.ok(result.href.includes('movieId=5'));
});

test('closed account/search layers leave the tab order and restore their trigger focus', async h => {
    const { manager, document, clock } = h;
    assert.equal(manager.elements.avatarDropdown.hidden, true, 'closed account menu is hidden');
    assert.equal(manager.elements.searchLayer.hidden, true, 'closed search layer is hidden');
    manager.elements.userAvatarBtn.focus();
    manager.toggleAvatarDropdown();
    assert.equal(manager.elements.avatarDropdown.hidden, false);
    assert.equal(manager.elements.userAvatarBtn.getAttribute('aria-expanded'), 'true');
    manager.elements.profileMenuBtn.focus();
    key(h, manager.elements.profileMenuBtn, 'Escape');
    assert.equal(manager.elements.avatarDropdown.hidden, true);
    assert.equal(manager.elements.userAvatarBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, manager.elements.userAvatarBtn);

    manager.elements.searchToggleBtn.focus();
    manager.openSearchLayer();
    clock.tick(60);
    assert.equal(manager.elements.searchLayer.hidden, false);
    assert.equal(manager.elements.chipsLayer.hidden, true);
    assert.equal(document.activeElement, manager.elements.searchInput);
    key(h, manager.elements.searchInput, 'Escape');
    assert.equal(manager.elements.searchLayer.hidden, true);
    assert.equal(manager.elements.chipsLayer.hidden, false);
    assert.equal(document.activeElement, manager.elements.searchToggleBtn);
});

test('average score is available by keyboard and its tooltip escapes the clipped card', async h => {
    const card = h.manager.createRatingElementSync(rating(24, { movie: { name: 'Film', avgRating: 8.4666, ratingsCount: 2 } }));
    h.manager.elements.feedContent.appendChild(card);
    const score = card.querySelector('.rating-score-badge');
    assert.equal(score.tagName, 'BUTTON', 'score disclosure has native activation');
    score.focus();
    score.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    const tooltip = h.document.getElementById('tooltip-24');
    assert.ok(tooltip);
    assert.equal(tooltip.closest('.rating-item'), null, 'tooltip is outside the clipped card');
    assert.equal(tooltip.hidden, false);
    assert.equal(score.getAttribute('aria-expanded'), 'true');
    assert.ok(tooltip.textContent.endsWith(': 8.5'));
    const fresh = h.manager.createRatingElementSync(rating(25, { rating: 7 }));
    assert.ok(fresh.querySelector('.average-score-tooltip').textContent.endsWith(': 7'), 'not counted yet: the one known rating');
    key(h, score, 'Escape');
    assert.equal(tooltip.hidden, true);
    assert.equal(score.getAttribute('aria-expanded'), 'false');
});

test('field errors expose validation and are cleared while typing', async h => {
    const { manager, window } = h;
    manager.elements.loginEmail.value = 'invalid-email';
    submit(h, manager.elements.loginEmailForm);
    assert.equal(manager.elements.loginEmail.getAttribute('aria-invalid'), 'true');
    assert.ok(manager.elements.loginEmail.getAttribute('aria-describedby')?.split(/\s+/).includes('loginEmailError'));
    assert.ok(manager.elements.loginEmailError.textContent);
    manager.elements.loginEmail.value = 'viewer@example.test';
    manager.elements.loginEmail.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.notEqual(manager.elements.loginEmail.getAttribute('aria-invalid'), 'true');
    assert.equal(manager.elements.loginEmailError.textContent, '');
});

test('the shared rating dialog opens at once, and a saved rating is on its card before the server answers', async h => {
    const write = deferred();
    const asked = [];
    let reads = 0;
    h.ratingService.getRating = () => new Promise(() => {}); // the database is silent
    h.ratingService.saveRequest = (...args) => { asked.push(args); return write.promise; };
    h.cacheService.fetchAndCacheRatings = async () => { reads++; return page([rating(6, { rating: 9, comment: 'Kept' }), rating(7)]); };
    list(h, [rating(6, { comment: 'Kept' }), rating(7)]);
    const card = h.document.getElementById('rating-6');
    const trigger = card.querySelector('.rating-menu-btn');
    trigger.click();
    h.document.querySelector('#popup-menu-6 [data-action="edit"]').click();
    assert.equal(isRatingOpen(h), true);
    assert.equal(h.document.querySelector('.star-rating-btn[aria-pressed="true"]').dataset.rating, '8');
    assert.equal(h.document.getElementById('ratingComment').value, 'Kept');
    assert.equal(h.document.getElementById('ratingReview').readOnly, true, 'the card does not know the review');

    pressStar(h, 9);
    h.document.getElementById('saveRatingBtn').click();
    assert.equal(isRatingOpen(h), false);
    assert.equal(card.querySelector('.score-value').textContent, '9');
    await settle();
    const [user, movieId, , request] = asked[0];
    assert.deepEqual([user.uid, movieId, request.rating, request.commentChanged], ['viewer', 6, 9, false]);
    assert.equal(reads, 0);

    write.resolve({ id: '6' });
    await settle();
    assert.equal(reads, 1, 'the next popup opens with the first page kept anew');
    assert.equal(h.document.getElementById('rating-6'), card);
    assert.equal(h.document.activeElement, trigger);
});

test('a rating the server refuses leaves the card, and its text waits in the dialog', async h => {
    h.ratingService.getRating = async () => rating(8);
    h.ratingService.saveRequest = async () => { throw new Error('unavailable'); };
    list(h, [rating(8)]);
    const card = h.document.getElementById('rating-8');
    const comment = () => card.querySelector('.rating-comment-snippet');
    h.manager.editPopupRating('8');
    await settle();
    const field = h.document.getElementById('ratingComment');
    field.value = 'Keep this';
    field.dispatchEvent(new h.window.Event('input'));
    pressStar(h, 3);
    h.document.getElementById('saveRatingBtn').click();
    assert.equal(card.querySelector('.score-value').textContent, '3');
    assert.equal(comment().textContent, 'Keep this');
    await settle();
    assert.equal(card.querySelector('.score-value').textContent, '8');
    assert.equal(comment().hidden, true);
    assert.equal(h.toasts.at(-1).type, 'error');
    h.toasts.at(-1).onAction();
    assert.equal(isRatingOpen(h), true);
    assert.equal(field.value, 'Keep this');
});

test('a deleted rating leaves the list at once and comes back when the server refuses', async h => {
    const answers = [deferred(), deferred()];
    const asked = [];
    const shown = () => [...h.document.querySelectorAll('.rating-item')].map(card => card.id).join();
    h.window.ConfirmDialog.confirm = async () => true;
    h.ratingService.deleteRating = (...args) => { asked.push(args); return answers[asked.length - 1].promise; };
    list(h, [rating(1), rating(2), rating(3)]);
    void h.manager.deletePopupRating('2');
    await settle();
    assert.deepEqual(asked, [['viewer', '2']]);
    assert.equal(shown(), 'rating-1,rating-3');
    assert.equal(h.document.getElementById('popup-menu-2'), null, 'its menu goes with it');
    assert.equal(h.document.activeElement.closest('.rating-item').id, 'rating-3', 'the focus goes to the next card');
    answers[0].reject(new Error('unavailable'));
    await settle();
    assert.equal(shown(), 'rating-1,rating-2,rating-3');
    assert.equal(h.toasts.at(-1).type, 'error');

    h.cacheService.fetchAndCacheRatings = async () => page([rating(1), rating(3), rating(4)]);
    void h.manager.deletePopupRating('2');
    await settle();
    assert.equal(h.toasts.length, 1, 'nothing is called deleted before the server says so');
    answers[1].resolve(true);
    await settle();
    assert.equal(h.toasts.at(-1).type, 'success');
    assert.equal(shown(), 'rating-1,rating-3,rating-4', 'the next one of the list fills the page');
});

test('password recovery calls the Firebase-compatible reset API and prevents duplicate sends', async h => {
    const reset = deferred();
    h.window.firebaseManager.sendPasswordResetEmail = async email => { h.resets.push(email); return reset.promise; };
    h.state.user = null;
    h.manager.updateAuthUI(false, null, true);
    h.manager.elements.loginEmail.value = 'viewer@example.test';
    h.manager.elements.staticEmail.value = 'viewer@example.test';
    const control = h.document.querySelector('.forgot-password-link');
    assert.equal(control.tagName, 'BUTTON', 'recovery is an action, not a dead hash link');
    control.click();
    const form = h.document.getElementById('passwordResetFormPopup');
    const input = h.document.getElementById('passwordResetEmailPopup');
    const send = h.document.getElementById('passwordResetSubmitPopup');
    assert.ok(form?.closest('[role="dialog"]'), 'recovery opens a named dialog');
    assert.equal(input.value, 'viewer@example.test', 'current login email is prefilled');
    assert.ok(h.document.querySelector('label[for="passwordResetEmailPopup"]'));
    submit(h, form);
    submit(h, form);
    await settle();
    assert.deepEqual(h.resets, ['viewer@example.test']);
    assert.equal(send.disabled, true);
    reset.resolve();
    await settle();
    assert.equal(send.disabled, false);
    const status = h.document.getElementById('passwordResetStatusPopup');
    assert.ok(status?.textContent, 'recovery result is visible and available to assistive technology');
    assert.ok(status.getAttribute('role') || status.getAttribute('aria-live'));
});

test('password labels and tooltips follow the locale and current reveal state', async h => {
    h.window.i18n.currentLocale = 'ru';
    h.window.i18n.translatePage();
    h.manager.syncAccessibleLabels();
    const toggle = h.document.querySelector('.toggle-password');
    assert.equal(toggle.getAttribute('aria-label'), 'Показать пароль');
    assert.equal(toggle.title, 'Показать пароль');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-label'), 'Скрыть пароль');
    assert.equal(toggle.title, 'Скрыть пароль');
    assert.equal(h.manager.elements.loginPassword.type, 'text');
    assert.equal(h.manager.elements.refreshBtn.title, 'Обновить');
});

test('password reset validates inline and retains a retryable email after provider failure', async h => {
    h.manager.showPasswordResetDialog();
    const form = h.document.getElementById('passwordResetFormPopup');
    const input = h.document.getElementById('passwordResetEmailPopup');
    const send = h.document.getElementById('passwordResetSubmitPopup');
    const status = h.document.getElementById('passwordResetStatusPopup');
    input.value = 'bad-email';
    submit(h, form);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(status.getAttribute('role'), 'alert');
    assert.equal(h.resets.length, 0);
    input.value = 'retry@example.test';
    input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
    h.window.firebaseManager.sendPasswordResetEmail = async () => { throw new Error('unavailable'); };
    submit(h, form);
    await settle();
    assert.equal(form.isConnected, true);
    assert.equal(input.value, 'retry@example.test');
    assert.equal(send.disabled, false);
    assert.equal(status.hidden, false);
    assert.equal(status.getAttribute('role'), 'alert');
    assert.ok(!status.textContent.includes('unavailable'), 'raw provider failure is not user-facing copy');
});

test('password reset does not disclose whether an email account exists', async h => {
    h.window.firebaseManager.sendPasswordResetEmail = async () => {
        throw Object.assign(new Error('user missing'), { code: 'auth/user-not-found' });
    };
    h.manager.showPasswordResetDialog();
    h.document.getElementById('passwordResetEmailPopup').value = 'unknown@example.test';
    submit(h, h.document.getElementById('passwordResetFormPopup'));
    await settle();
    const status = h.document.getElementById('passwordResetStatusPopup');
    assert.equal(status.getAttribute('role'), 'status');
    assert.equal(status.textContent, h.window.i18n.get('popup.password_reset.success'));
    assert.equal(h.document.getElementById('passwordResetSubmitPopup').disabled, false);
});

test('clearing search cancels pending debounce and late provider responses', async h => {
    let calls = 0;
    h.kinopoiskService.searchMovies = async () => { calls++; return { docs: [{ kinopoiskId: 9, name: 'Old result' }] }; };
    h.manager.openSearchLayer();
    h.manager.elements.searchInput.value = 'Old';
    await h.manager.handleSearch({ target: h.manager.elements.searchInput });
    h.manager.elements.searchInput.value = '';
    await h.manager.handleSearch({ target: h.manager.elements.searchInput });
    h.clock.tick(350);
    await settle();
    assert.equal(calls, 0, 'clearing before debounce must cancel its provider request');
    assert.equal(h.manager.elements.searchResults.style.display, 'none');

    const pending = deferred();
    h.kinopoiskService.searchMovies = () => pending.promise;
    h.manager.elements.searchInput.value = 'Old';
    await h.manager.handleSearch({ target: h.manager.elements.searchInput });
    h.clock.tick(350);
    h.manager.elements.searchInput.value = '';
    await h.manager.handleSearch({ target: h.manager.elements.searchInput });
    pending.resolve({ docs: [{ kinopoiskId: 9, name: 'Old result' }] });
    await settle();
    assert.equal(h.manager.elements.searchResults.style.display, 'none', 'late response cannot reopen cleared search');
    assert.equal(h.manager.elements.searchResults.querySelector('[data-movie-id="9"]'), null);
});

test('found films say year, kind and score, stay while the next words are searched, and late answers are dropped', async h => {
    const oldQuery = deferred();
    const newQuery = deferred();
    h.kinopoiskService.searchMovies = query => query === 'Old' ? oldQuery.promise : newQuery.promise;
    h.manager.openSearchLayer();
    h.manager.elements.searchInput.value = 'Old';
    await h.manager.handleSearch({ target: h.manager.elements.searchInput });
    h.clock.tick(350);
    h.manager.elements.searchInput.value = 'New';
    await h.manager.handleSearch({ target: h.manager.elements.searchInput });
    h.clock.tick(350);
    newQuery.resolve({ docs: [
        { kinopoiskId: 11, name: 'New result', year: 2014, isSeries: true, kpRating: 8.26 },
        { kinopoiskId: 13, name: 'Unrated', year: 2026, isSeries: false, kpRating: 0 }
    ] });
    await settle();
    oldQuery.resolve({ docs: [{ kinopoiskId: 10, name: 'Old result' }] });
    await settle();
    assert.deepEqual([...h.manager.elements.searchResults.querySelectorAll('.search-result-meta')].map(line => line.textContent), ['2014 · series · KP 8.3', '2026']);
    assert.ok(h.manager.elements.searchResults.querySelector('[data-movie-id="11"]'));
    assert.equal(h.manager.elements.searchResults.querySelector('[data-movie-id="10"]'), null);

    const { searchResults } = h.manager.elements;
    const next = deferred();
    h.kinopoiskService.searchMovies = () => next.promise;
    h.manager.elements.searchInput.value = 'Newer';
    h.manager.handleSearch({ target: h.manager.elements.searchInput });
    h.clock.tick(350);
    assert.ok(searchResults.querySelector('[data-movie-id="11"]'), 'typing on does not blank the list');
    next.reject(new Error('offline'));
    await settle();
    assert.equal(searchResults.textContent, h.window.i18n.get('popup.content.search_error'));

    h.kinopoiskService.searchMovies = async () => ({ docs: [] });
    h.manager.elements.searchInput.value = 'Unknown';
    h.manager.handleSearch({ target: h.manager.elements.searchInput });
    assert.equal(searchResults.textContent, h.window.i18n.get('popup.content.search_loading'));
    h.clock.tick(350);
    await settle();
    assert.equal(searchResults.textContent, h.window.i18n.get('popup.content.search_empty'));
});

test('switching the filter during initial load fetches and retains the newest feed', async h => {
    const all = deferred();
    const mine = deferred();
    const filters = [];
    h.cacheService.getCachedRatingsWithBackgroundRefresh = (_limit, userId) => {
        filters.push(userId);
        return userId === 'viewer' ? mine.promise : all.promise;
    };
    const oldLoad = h.manager.loadRatings();
    await settle();
    const newLoad = h.manager.setFilter('my');
    await settle();
    assert.deepEqual(filters, [null, 'viewer'], 'new filter is not skipped by an older in-flight request');
    mine.resolve(page([rating(14)], { lastDocId: 'mine-cursor' }));
    await newLoad;
    all.resolve(page([rating(13)], { lastDocId: 'all-cursor', hasMore: true }));
    await oldLoad;
    assert.deepEqual(Array.from(h.manager.ratings, item => item.id), ['14']);
    assert.equal(h.manager.lastDocId, 'mine-cursor');
    assert.equal(h.manager.hasMore, false);
    assert.ok(h.document.getElementById('rating-14'));
    assert.equal(h.document.getElementById('rating-13'), null);
    assert.equal(h.manager.elements.filterMyRatings.getAttribute('aria-pressed'), 'true');
    assert.equal(h.manager.elements.filterAllRatings.getAttribute('aria-pressed'), 'false');
});

test('pagination from a previous filter cannot append to or change the new feed', async h => {
    h.manager.ratings = [rating(15)];
    h.manager.ratingsLoaded = true;
    h.manager.lastDocId = 'old-page';
    h.manager.hasMore = true;
    const oldPage = deferred();
    h.cacheService.fetchAndCacheRatings = () => oldPage.promise;
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () => page([rating(16)], { lastDocId: 'new-page' });
    const pagination = h.manager.loadMoreRatings();
    await settle();
    await h.manager.setFilter('my');
    oldPage.resolve(page([rating(17)], { lastDocId: 'stale-page', hasMore: true }));
    await pagination;
    assert.deepEqual(Array.from(h.manager.ratings, item => item.id), ['16']);
    assert.equal(h.manager.lastDocId, 'new-page');
    assert.equal(h.manager.hasMore, false);
    assert.equal(h.document.getElementById('rating-17'), null);
});

test('refresh replaces a feed without accepting its older in-flight pagination', async h => {
    h.manager.ratings = [rating(18)];
    h.manager.ratingsLoaded = true;
    h.manager.lastDocId = 'old-cursor';
    h.manager.hasMore = true;
    const paginationResult = deferred();
    h.cacheService.fetchAndCacheRatings = (_limit, cursor) => cursor ? paginationResult.promise : Promise.resolve(page([rating(19)], { lastDocId: 'fresh-cursor' }));
    const pagination = h.manager.loadMoreRatings();
    await settle();
    await h.manager.forceRefreshRatings();
    paginationResult.resolve(page([rating(20)], { lastDocId: 'stale-cursor', hasMore: true }));
    await pagination;
    assert.deepEqual(Array.from(h.manager.ratings, item => item.id), ['19']);
    assert.equal(h.manager.lastDocId, 'fresh-cursor');
    assert.equal(h.document.getElementById('rating-20'), null);
});

test('a retry left by a failed refresh does not stay between older and newer cards', async h => {
    h.manager.ratings = [rating(24)];
    h.manager.ratingsLoaded = true;
    h.manager.lastDocId = 'cursor';
    h.manager.hasMore = true;
    await h.manager.renderRatings();
    h.cacheService.fetchAndCacheRatings = async () => { throw new Error('unavailable'); };
    await h.manager.forceRefreshRatings();
    const feed = h.manager.elements.feedContent;
    assert.ok(feed.querySelector('#rating-24 + .feed-state-retry'), 'a failed refresh offers a retry after the cards');
    h.cacheService.fetchAndCacheRatings = async () => page([rating(25)]);
    await h.manager.loadMoreRatings();
    assert.ok(feed.querySelector('#rating-25'));
    assert.equal(feed.querySelector('.feed-state-retry'), null);
});

test('cold feed failures remain distinct from a genuine empty feed and offer retry', async h => {
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () => { throw new Error('unavailable'); };
    await h.manager.loadRatings();
    assert.equal(h.manager.elements.feedContent.querySelector('.empty-state'), null, 'outage must not masquerade as no ratings');
    assert.ok(h.manager.elements.feedContent.querySelector('button'), 'failed initial read offers a retry action');
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () => page([]);
    await h.manager.loadRatings();
    assert.ok(h.manager.elements.feedContent.querySelector('.empty-state'));
    assert.ok(h.manager.elements.feedContent.querySelector('a[href*="search.html"]'), 'genuine empty feed offers movie discovery');
});

test('superseded first-page data is discarded and leaves a usable retry action', async h => {
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () => page([rating(99)], { isSuperseded: true });
    await h.manager.loadRatings();
    assert.equal(h.manager.ratings.length, 0);
    assert.equal(h.document.getElementById('rating-99'), null);
    assert.ok(h.manager.elements.feedContent.querySelector('.feed-state-retry'));
    assert.equal(h.manager.isLoadingRatings, false);
});

test('switching accounts closes session surfaces and rejects a late search response', async h => {
    const search = deferred();
    h.kinopoiskService.searchMovies = () => search.promise;
    h.manager.openSearchLayer();
    h.manager.elements.searchInput.value = 'Old';
    h.manager.handleSearch({ target: h.manager.elements.searchInput });
    h.clock.tick(350);
    list(h, [rating(4)]);
    h.manager.editPopupRating('4');
    h.state.user = { uid: 'next-viewer', displayName: 'Next' };
    h.manager.updateAuthUI(true, h.state.user, false);
    search.resolve({ docs: [{ id: 99, name: 'Old' }] });
    await settle();
    assert.equal(isRatingOpen(h), false);
    assert.equal(h.manager.elements.searchLayer.hidden, true);
    assert.equal(h.manager.elements.searchResults.style.display, 'none');
    assert.equal(h.document.querySelector('[data-movie-id="99"]'), null);
    assert.equal(h.manager.activeUserId, 'next-viewer');
});

test('a new account hides the previous session while its approval is still pending', async h => {
    const oldRead = deferred();
    const approval = deferred();
    let reads = 0;
    h.cacheService.getCachedRatingsWithBackgroundRefresh = () => ++reads === 1
        ? oldRead.promise : Promise.resolve(page([rating(101, { userId: 'next-viewer' })]));
    h.userService.getUserProfile = uid => uid === 'next-viewer' ? approval.promise : Promise.resolve({ displayName: 'Viewer' });
    h.manager.setupAuthStateListener();
    const previousLoad = h.manager.loadRatings();
    h.state.user = { uid: 'next-viewer', displayName: 'Next' };
    h.window.dispatchEvent(new h.window.CustomEvent('authStateChanged', {
        detail: { user: h.state.user, isAuthenticated: true }
    }));
    assert.equal(h.manager.elements.mainContent.style.display, 'none');
    oldRead.resolve(page([rating(100)]));
    await previousLoad;
    assert.equal(h.document.getElementById('rating-100'), null);
    assert.equal(h.manager.elements.mainContent.style.display, 'none');
    approval.resolve({ approvalStatus: 'approved', displayName: 'Next' });
    await settle();
    assert.equal(h.manager.activeUserId, 'next-viewer');
    assert.ok(h.document.getElementById('rating-101'));
});

test('a late background cache refresh cannot replace a different filter', async h => {
    const background = deferred();
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async (_limit, userId) => userId
        ? page([rating(26)])
        : page([rating(25)], { refreshPromise: background.promise });
    await h.manager.loadRatings();
    assert.ok(h.document.getElementById('rating-25'));
    await h.manager.setFilter('my');
    background.resolve(page([rating(27)], { hasMore: true }));
    await settle();
    assert.deepEqual(Array.from(h.manager.ratings, item => item.id), ['26']);
    assert.equal(h.document.getElementById('rating-27'), null);
    assert.equal(h.manager.hasMore, false);
});

test('background refresh updates the current first page but preserves subsequent pagination', async h => {
    const currentRefresh = deferred();
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () =>
        page([rating(28)], { refreshPromise: currentRefresh.promise });
    await h.manager.loadRatings();
    currentRefresh.resolve(page([rating(29)]));
    await settle();
    assert.deepEqual(Array.from(h.manager.ratings, item => item.id), ['29'], 'settled first page receives its fresh background result');

    const pendingRefresh = deferred();
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () =>
        page([rating(30)], { hasMore: true, refreshPromise: pendingRefresh.promise });
    h.cacheService.fetchAndCacheRatings = async () => page([rating(31)], { lastDocId: 'paged-cursor' });
    await h.manager.loadRatings();
    await h.manager.loadMoreRatings();
    pendingRefresh.resolve(page([rating(32)], { hasMore: true, lastDocId: 'background-cursor' }));
    await settle();
    assert.deepEqual(Array.from(h.manager.ratings, item => item.id), ['30', '31'], 'late first-page refresh must not truncate appended cards');
    assert.equal(h.manager.lastDocId, 'paged-cursor');
    assert.equal(h.manager.hasMore, false);
    assert.equal(h.document.getElementById('rating-32'), null);
});

test('late authenticated feed cannot reopen the popup after logout', async h => {
    const load = deferred();
    h.cacheService.getCachedRatingsWithBackgroundRefresh = () => load.promise;
    h.manager.setupAuthStateListener();
    const oldLoad = h.manager.loadRatings();
    await settle();
    h.state.user = null;
    h.window.dispatchEvent(new h.window.CustomEvent('authStateChanged', { detail: { user: null, isAuthenticated: false } }));
    await settle();
    load.resolve(page([rating(21)]));
    await oldLoad;
    assert.equal(h.manager.elements.mainContent.style.display, 'none');
    assert.notEqual(h.manager.elements.authSection.style.display, 'none');
    assert.equal(h.document.getElementById('rating-21'), null);
    assert.equal(h.manager.ratings.length, 0);
});

test('an account let in before sees its kept list during the check, a stranger and a blocked one do not', async h => {
    const approval = deferred();
    h.userService.getUserProfile = () => approval.promise;
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () => page([rating(41)]);
    h.state.user = null; // Firebase has not confirmed the sign-in yet
    h.window.AuthManager.getAuthData = async () => ({ user: { uid: 'viewer', displayName: 'Viewer' } });
    h.manager.updateAuthUI(false, null);

    delete h.window.chrome.storage.local.store.user_profile_viewer;
    void h.manager.initializeUI();
    await settle();
    assert.equal(h.document.getElementById('rating-41'), null);
    assert.equal(h.manager.elements.mainContent.style.display, 'none');

    h.window.chrome.storage.local.store.user_profile_viewer = { displayName: 'Viewer' };
    void h.manager.initializeUI();
    await settle();
    const card = h.document.getElementById('rating-41');
    assert.ok(card, 'the kept list is on screen');
    assert.ok(card.querySelector('.rating-menu-btn'), 'own ratings keep their menu');
    assert.equal(h.manager.elements.authSection.style.display, 'none');

    approval.resolve({ approvalStatus: 'rejected' });
    await settle();
    await settle();
    assert.equal(h.manager.elements.mainContent.style.display, 'none');
    assert.equal(h.document.getElementById('rating-41'), null);
    assert.equal(h.window.chrome.storage.local.store.user_profile_viewer, undefined, 'the next opening waits for the check');
});

test('a check without an answer leaves an account that is in where it is', async h => {
    h.userService.getUserProfile = async () => { throw Object.assign(new Error('offline'), { code: 'unavailable' }); };
    assert.equal(await h.manager.validateUserApproval('viewer'), true);
    h.manager.updateAuthUI(false, null);
    assert.equal(await h.manager.validateUserApproval('viewer'), false);
    assert.equal(h.manager.elements.approvalStatusTitle.textContent, h.window.i18n.get('popup.approval.unavailable_title'));
});

test('a refresh touches only the cards that say something else, and an open menu stays', async h => {
    const refresh = deferred();
    const poster = 'https://images.example.test/42.jpg';
    const film = { kinopoiskId: 42, name: 'Film 42', posterUrl: poster };
    h.cacheService.getCachedRatingsWithBackgroundRefresh = async () =>
        page([rating(42, { movie: film }), rating(43), rating(44)], { refreshPromise: refresh.promise });
    await h.manager.loadRatings();
    const cards = Object.fromEntries([42, 43].map(id => [id, h.document.getElementById(`rating-${id}`)]));
    cards[42].querySelector('.rating-menu-btn').click();
    const picture = cards[42].querySelector('.rating-poster');
    let drawn = 0;
    new h.window.MutationObserver(changes => { drawn += changes.length; }).observe(cards[43], { childList: true, subtree: true, attributes: true });
    picture.src = 'about:blank#loaded';
    refresh.resolve(page([rating(45), rating(42, { movie: film, rating: 5 }), rating(43)], { hasMore: true, lastDocId: 'fresh' }));
    await settle();
    assert.deepEqual([...h.document.querySelectorAll('.rating-item')].map(card => card.id), ['rating-45', 'rating-42', 'rating-43']);
    assert.equal(h.document.getElementById('rating-42'), cards[42]);
    assert.equal(cards[42].querySelector('.score-value').textContent, '5');
    assert.equal(picture.src, 'about:blank#loaded', 'a picture that is there is not asked for again');
    assert.equal(h.document.getElementById('rating-43'), cards[43]);
    assert.equal(drawn, 0);
    assert.equal(h.document.getElementById('popup-menu-42').hidden, false);
    assert.equal(h.document.getElementById('popup-menu-44'), null);
    assert.equal(h.manager.lastDocId, 'fresh');
    assert.equal(h.manager.hasMore, true);
});

test('late approval of a previous sign-in cannot reopen content after a sign-out event', async h => {
    h.manager.updateAuthUI(false, null);
    h.state.user = { uid: 'newcomer', displayName: 'Newcomer' };
    const approval = deferred();
    h.userService.getUserProfile = () => approval.promise;
    let loads = 0;
    h.manager.loadRatings = async () => { loads++; };
    h.manager.setupAuthStateListener();
    h.window.dispatchEvent(new h.window.CustomEvent('authStateChanged', {
        detail: { user: h.state.user, isAuthenticated: true }
    }));
    await settle();
    h.state.user = null;
    h.window.dispatchEvent(new h.window.CustomEvent('authStateChanged', {
        detail: { user: null, isAuthenticated: false }
    }));
    approval.resolve({ approvalStatus: 'approved' });
    await settle();
    assert.equal(loads, 0);
    assert.equal(h.manager.elements.mainContent.style.display, 'none');
    assert.equal(h.manager.elements.headerActionsGroup.style.display, 'none');
});

test('failed approval lookup leaves content blocked while approved and legacy profiles remain usable', async h => {
    let options;
    h.userService.getUserProfile = async (_userId, requestOptions) => { options = requestOptions; throw new Error('unavailable'); };
    const approved = await h.manager.validateUserApproval('viewer');
    assert.equal(approved, false, 'network failure must not grant UI approval');
    assert.equal(options?.throwOnError, true, 'the lookup must distinguish outages from absent profiles');
    assert.equal(h.manager.elements.mainContent.style.display, 'none');
    h.userService.getUserProfile = async () => ({ approvalStatus: 'approved' });
    assert.equal(await h.manager.validateUserApproval('viewer'), true);
    h.userService.getUserProfile = async () => ({ displayName: 'Legacy profile' });
    assert.equal(await h.manager.validateUserApproval('viewer'), true, 'supported legacy profiles remain usable');
});

/** A signed-out popup whose Firebase announces a sign-in before the call answers, as the real one does. */
function signInWith(h, signIn) {
    h.manager.setupAuthStateListener();
    h.state.user = null;
    h.manager.updateAuthUI(false, null);
    const enter = async () => {
        h.state.user = await signIn();
        h.window.dispatchEvent(new h.window.CustomEvent('authStateChanged', { detail: { user: h.state.user, isAuthenticated: true } }));
        await settle();
        return h.state.user;
    };
    h.window.firebaseManager.signInWithGoogle = enter;
    h.window.firebaseManager.signInWithEmail = enter;
    let loads = 0;
    h.manager.loadRatings = async () => { loads++; };
    return () => loads;
}

test('a Google sign-in opens the list once and leaves the profile as it is', async h => {
    const loads = signInWith(h, async () => ({ uid: 'viewer', displayName: 'Google Name', email: 'viewer@example.test' }));
    await h.manager.handleGoogleLogin();
    assert.equal(loads(), 1);
    assert.equal(h.manager.activeUserId, 'viewer');
    assert.equal(h.manager.elements.authSection.style.display, 'none');
    assert.equal(h.manager.elements.googleLoginBtn.disabled, false);
});

test('a newcomer from Google sees that the request is waiting, not a failed check', async h => {
    const loads = signInWith(h, async () => ({ uid: 'newcomer', displayName: 'New Viewer', email: 'new@example.test' }));
    h.userService.getUserProfile = async () => null;
    h.userService.ensureUserProfile = async () => ({ profile: { approvalStatus: 'pending' }, created: true });
    await h.manager.handleGoogleLogin();
    assert.equal(loads(), 0);
    assert.equal(h.manager.elements.approvalStatusTitle.textContent, h.window.i18n.get('popup.approval.pending_registered_title'));
    assert.equal(h.state.user, null, 'a waiting account is signed out');
});

test('a sign-in that failed speaks in the language of the popup, and a closed Google window says nothing', async h => {
    const message = h.manager.elements.authErrorMessage;
    signInWith(h, async () => { throw Object.assign(new Error('The user did not approve access.'), { code: 'auth/popup-closed-by-user' }); });
    await h.manager.handleGoogleLogin();
    assert.equal(message.textContent, '');

    signInWith(h, async () => { throw new Error('Email sign-in failed: Firebase', { cause: { code: 'auth/invalid-credential' } }); });
    h.manager.elements.loginEmail.value = 'viewer@example.test';
    h.manager.elements.loginPassword.value = 'wrong';
    await h.manager.handleEmailLogin({ preventDefault() {} });
    assert.equal(h.manager.elements.loginPasswordError.textContent, h.window.i18n.get('popup.auth.invalid_credentials'));

    signInWith(h, async () => { throw Object.assign(new Error('Email sign-in failed'), { cause: { code: 'auth/network-request-failed' } }); });
    await h.manager.handleEmailLogin({ preventDefault() {} });
    assert.equal(h.manager.elements.loginPasswordError.textContent, '', 'the password is not to blame');
    assert.equal(message.textContent, h.window.i18n.get('popup.auth.network_error'));
});

test('an account without a profile gets one when its owner presses the check again', async h => {
    let created = 0;
    h.userService.getUserProfile = async () => null;
    h.userService.ensureUserProfile = async () => { created++; return { profile: { approvalStatus: 'pending' }, created: true }; };
    assert.equal(await h.manager.validateUserApproval('viewer'), false);
    assert.equal(created, 0, 'opening the popup creates nothing');
    h.manager.elements.approvalBackToLoginBtn.click();
    await settle();
    await settle();
    assert.equal(created, 1);
    assert.equal(h.manager.elements.approvalStatusTitle.textContent, h.window.i18n.get('popup.approval.pending_registered_title'));
});

async function main() {
    let failed = 0;
    for (const { name, run } of cases) {
        const harness = createHarness();
        try {
            await run(harness);
            console.log(`PASS ${name}`);
        } catch (error) {
            failed++;
            console.error(`FAIL ${name}`);
            console.error(error);
        } finally {
            harness.dispose();
        }
    }
    assert.equal(failed, 0, `${failed} popup audit regression(s) failed`);
    console.log(`Popup audit behavior regressions passed (${cases.length} scenarios).`);
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
