/**
 * The card «Ваш сеанс года готов» covers a corner of the page, so it stands there whole only once
 * in a browser session and only until the person goes on with the page.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { JSDOM } from 'jsdom';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const { window } = new JSDOM('<!doctype html><body><button id="page">Оценить</button></body>', { url: 'https://extension.test/', runScripts: 'outside-only', pretendToBeVisual: true });
const area = () => {
    const kept = {};
    return {
        kept,
        get: async key => (key in kept ? { [key]: kept[key] } : {}),
        set: async values => { Object.assign(kept, values); },
        remove: async key => { delete kept[key]; }
    };
};
const storage = { local: area(), session: area() };
Object.assign(window, { chrome: { storage }, matchMedia: () => ({ matches: false, addEventListener() {} }) });
window.eval(`${read('src/shared/utils/Utils.js')}\nwindow.Utils = Utils;`);
const { document, Utils } = window;
const toasts = [];
Utils.showToast = (text, type, duration, options) => { toasts.push(options); };
Object.assign(globalThis, { window, document, chrome: { storage }, Utils, AbortController: window.AbortController });
performance.now = () => 60_000;
mock.timers.enable({ apis: ['setTimeout'] });

const { showYearReviewInvite, removeYearReviewInvite } = await import('../src/shared/components/YearReviewInvite.js');
const settle = async () => {
    for (let step = 0; step < 5; step++) {
        await new Promise(resolve => setImmediate(resolve));
        mock.timers.tick(0);
    }
};
const options = { year: 2026, href: 'profile.html?yearReview=open', t: key => key, open() {} };
const cards = () => [...document.querySelectorAll('.year-invite')];
const show = async () => { void showYearReviewInvite(options); await settle(); };
const press = target => target.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));

// The first page: whole. A press on the card itself is not a reason to fold it, one on the page is.
await show();
assert.equal(cards().length, 1);
assert.equal(cards()[0].classList.contains('is-folded'), false);
assert.equal(storage.session.kept.yearInviteShown, 2026);
press(cards()[0].querySelector('.year-invite__title'));
assert.equal(cards()[0].classList.contains('is-folded'), false);
press(document.getElementById('page'));
assert.equal(cards()[0].classList.contains('is-folded'), true, 'the button under it is free');

// The bar asks again on every change of the year's keys: the same card stays.
const [first] = cards();
await show();
assert.deepEqual(cards(), [first]);

// The next page of the session starts with the small frame.
removeYearReviewInvite();
assert.equal(cards().length, 0);
await show();
assert.equal(cards()[0].classList.contains('is-folded'), true);
assert.equal(cards()[0].querySelector('.year-invite__open').getAttribute('href'), options.href, 'it still opens the story');

// Left alone, the whole card folds by itself.
removeYearReviewInvite();
await storage.session.remove('yearInviteShown');
await show();
assert.equal(cards()[0].classList.contains('is-folded'), false);
mock.timers.tick(8000);
assert.equal(cards()[0].classList.contains('is-folded'), true);

// Taken away while it was on its way, it does not come.
removeYearReviewInvite();
void showYearReviewInvite(options);
removeYearReviewInvite();
await settle();
assert.equal(cards().length, 0);

// The cross hides it until next year, and «Отменить» takes that back.
await show();
cards()[0].querySelector('.year-invite__close').click();
assert.equal(cards().length, 0);
await settle();
assert.equal(storage.local.kept.yearReviewBannerHiddenYear, 2026);
await toasts[0].onAction();
assert.equal('yearReviewBannerHiddenYear' in storage.local.kept, false);

mock.timers.reset();
window.close();
console.log('yearReviewInvite tests passed');
