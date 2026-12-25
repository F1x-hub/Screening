/**
 * The entry points of the year in review on one's own profile stand from its first frame, drawn from what this
 * browser kept; the counted review changes only what differs, and a button pressed before it opens the story too.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const { window } = new JSDOM(read('src/pages/profile/profile.html').replace(/<script[\s\S]*?<\/script>/g, ''), {
    url: 'https://extension.test/?yearReview=card', runScripts: 'outside-only', pretendToBeVisual: true
});
window.matchMedia = () => ({ matches: false, addEventListener() {} });
window.localStorage.setItem('movieExtensionYearReviewPreviewDate', '2026-12-26');
const kept = {};
const writes = [];
const chrome = {
    runtime: { getURL: path => `https://extension.test/${path}` },
    storage: { local: {
        // As in Chrome: a value comes back as a copy.
        get: async keys => structuredClone(Object.fromEntries([keys].flat().filter(key => key in kept).map(key => [key, kept[key]]))),
        set: async values => { writes.push(Object.keys(values)); Object.assign(kept, structuredClone(values)); },
        remove: async key => { delete kept[key]; }
    } }
};
Object.assign(window, { chrome, Icons: { CLOSE: '<svg></svg>', PLAY: '<svg></svg>', MOVIE_CLAPPER: '<svg></svg>' } });
window.eval(`${read('src/shared/utils/Utils.js')}\nwindow.Utils = Utils;`);
const { document, Utils, Icons } = window;
Object.assign(globalThis, { window, document, history: window.history, Node: window.Node, localStorage: window.localStorage, chrome, Utils, Icons });
const toasts = [];
Utils.showToast = (text, type, duration, options) => { toasts.push({ text, ...options }); };

const { i18n } = await import('../src/shared/i18n/I18n.js');
const { YearReviewView } = await import('../src/pages/profile/YearReviewView.js');
i18n.currentLocale = 'ru';

const ratings = [9, 9, 8, 8, 7, 6].map((rating, index) => ({ id: `r${index}`, movieId: index + 1, rating, createdAt: new Date(2026, 4, index + 1) }));
const movies = Object.fromEntries(ratings.map(({ movieId }) => [movieId, { name: `Фильм ${movieId}`, movieLength: 100, year: 2020 }]));
const titles = new Map(ratings.map(({ movieId }) => [String(movieId), { title: `Фильм ${movieId}`, posterUrl: `https://image.tmdb.org/t/p/w500/p${movieId}.jpg` }]));
const dataOf = (targetUid, list = ratings) => ({ targetUid, ratings: list, movies, titles });

const insights = { ready: Promise.withResolvers() };
const view = new YearReviewView({ i18n, escape: text => Utils.escapeHtml(text), safeImageUrl: url => url, movieUrl: id => `film/${id}`, insights });
const opened = [];
view.launcher.open = async options => { opened.push(options); return 'opened'; };
const banner = document.getElementById('yearReviewBanner');
const link = document.getElementById('yearReviewLink');
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const context = uid => ({ isOwn: true, uid, profile: {}, db: {}, profileService: {}, userService: {} });
/** A load of the profile, as profile.js starts one. */
const load = async (uid, data, isOwn = true) => {
    insights.ready = Promise.withResolvers();
    const loading = view.load({ ...context(uid), isOwn });
    insights.ready.resolve(data);
    await loading;
};

// Nothing is known of the account's year: nothing is promised.
await view.showKept(context('u1'));
assert.deepEqual([banner.hidden, link.hidden], [true, true]);

// The bar has learnt that the year has a review: the banner holds its place without numbers.
kept.yearReviewAvailable = { uid: 'u1', year: 2026, ok: true, at: 1 };
await view.showKept(context('u1'));
assert.deepEqual([banner.hidden, link.hidden], [false, false]);
assert.equal(banner.querySelector('.year-banner__year').textContent, '2026');
assert.equal(banner.querySelector('.year-banner__text').childNodes.length, 0, 'an :empty line keeps its height by the stylesheet');
const watch = banner.querySelector('[data-year-open]');

// Pressed before the page has loaded: the story opens and waits for the ratings itself.
watch.click();
assert.deepEqual([opened.length, opened[0].atCard, opened[0].opener === watch], [1, false, true]);
const { handed } = view.launcher;
assert.equal(handed.uid, 'u1');
insights.ready.resolve(dataOf('u1'));
assert.equal((await handed.data).ratings, ratings);

// The counted review fills the same banner and is kept for the next visit; the address asked for the card.
await load('u1', dataOf('u1'));
assert.equal(banner.querySelector('[data-year-open]'), watch, 'the banner is not built anew');
assert.equal(banner.querySelector('.year-banner__text').textContent, '10 часов, 6 оценок — ваш год в кино.');
assert.equal(banner.querySelectorAll('.year-banner__poster').length, 3);
assert.deepEqual(kept.yearReviewAvailable.facts, {
    uid: 'u1', year: 2026, count: 6, hours: 10, guess: false, posters: [2, 1, 4].map(id => `https://image.tmdb.org/t/p/w500/p${id}.jpg`)
});
assert.deepEqual([opened.length, opened[1].atCard], [2, true]);
assert.equal(window.location.search, '', 'a reload does not open it again');

// The next visit: everything in the first frame, and the same review writes and draws nothing.
view.hide();
await view.showKept(context('u1'));
const poster = banner.querySelector('.year-banner__poster');
assert.equal(banner.querySelector('.year-banner__text').textContent, '10 часов, 6 оценок — ваш год в кино.');
writes.length = 0;
kept.yearReviewAvailable = Object.fromEntries(Object.entries(kept.yearReviewAvailable).reverse());
await load('u1', dataOf('u1'));
assert.equal(banner.querySelector('.year-banner__poster'), poster, 'the pictures stay');
assert.deepEqual(writes, []);

// Ratings that could not be read leave the banner as it was.
await load('u1', null);
assert.equal(banner.hidden, false);

// Hidden until next year, with a way back; the row in «Статистика» stays.
banner.querySelector('[data-year-hide]').click();
await settle();
assert.deepEqual([banner.hidden, link.hidden, kept.yearReviewBannerHiddenYear], [true, false, 2026]);
await load('u1', dataOf('u1'));
assert.equal(banner.hidden, true, 'a reload keeps it hidden');
toasts.at(-1).onAction();
await settle();
assert.deepEqual([banner.hidden, 'yearReviewBannerHiddenYear' in kept, toasts.at(-1).actionLabel], [false, false, 'Отменить']);

// Another account's banner is not shown to this one, nor is any on somebody else's profile.
await view.showKept(context('u2'));
assert.equal(view.shown.uid, 'u1');
await load('u2', dataOf('u2', ratings.slice(0, 2)));
assert.deepEqual([banner.hidden, link.hidden], [true, true], 'two ratings are no year');
assert.equal(kept.yearReviewAvailable.ok, false);
await load('u1', dataOf('u1'));
assert.equal(banner.hidden, false);
await load('friend', dataOf('friend'), false);
assert.deepEqual([banner.hidden, link.hidden], [true, true]);

window.close();
console.log('yearReviewView tests passed');
