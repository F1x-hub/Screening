const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { dates } = require('./helpers/i18n.cjs');
const { installPopovers, isOpen } = require('./helpers/popover.cjs');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.CustomEvent = dom.window.CustomEvent;
installPopovers(window);
global.chrome = {
    runtime: {
        getURL: path => `chrome-extension://test/${path}`
    }
};
const { avatarHtml, filmTitles, filmUrl, genreNames, profileUrl } = require('../src/shared/utils/Utils.js');
global.Utils = {
    avatarHtml,
    filmTitles,
    filmUrl,
    genreNames,
    profileUrl,
    extractKinopoiskId: value => value?.kinopoiskId || value?.movie?.kinopoiskId || null
};
global.i18n = window.i18n = {
    currentLocale: 'ru',
    get: key => key,
    ...dates()
};

const { MovieCard } = require('../src/shared/components/MovieCard.js');

const makeCard = (movieId, data = {}, options = {}) => {
    const card = MovieCard.create({ movie: { kinopoiskId: movieId, name: `Film ${movieId}` }, ...data }, options);
    document.body.append(card);
    return card;
};
const buttonOf = card => card.querySelector('.mc-menu-btn');
const menuOf = card => card.querySelector('.mc-menu-dropdown');
const itemsOf = card => [...menuOf(card).querySelectorAll('.mc-menu-item')];
const press = (target, key) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
/** A press of the mouse, which unlike Enter counts its clicks. */
const mouseClick = (target, detail = 1) => target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));

const cardOne = makeCard(101, { isWatched: true });
const cardTwo = makeCard(102);
const [buttonOne, buttonTwo] = [cardOne, cardTwo].map(buttonOf);

// A closed card carries only the button: a list of a hundred films has no hundred hidden menus.
for (const card of [cardOne, cardTwo]) {
    assert.equal(menuOf(card), null);
    assert.equal(buttonOf(card).getAttribute('aria-haspopup'), 'menu');
    assert.equal(buttonOf(card).getAttribute('aria-expanded'), 'false');
}

// The menu is drawn as it opens, from what the card knows at that moment.
{
    mouseClick(buttonOne);
    assert.ok(isOpen(menuOf(cardOne)));
    assert.equal(menuOf(cardOne).getAttribute('popover'), 'auto', 'the browser keeps it over the page and closes it');
    assert.match(menuOf(cardOne).firstElementChild.getAttribute('focusgroup'), /^menu\b/, 'a menu for assistive technology, with arrow keys');
    assert.equal(buttonOne.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(itemsOf(cardOne).map(item => item.dataset.action), ['toggle-favorite', 'toggle-watching', 'toggle-watched', 'toggle-watchlist']);
    assert.equal(menuOf(cardOne).querySelector('[data-action="toggle-watched"]').dataset.isWatched, 'true');
    assert.equal(document.activeElement, document.body, 'a mouse press leaves the focus alone');

    mouseClick(buttonOne);
    assert.equal(isOpen(menuOf(cardOne)), false, 'the button closes it again');
    MovieCard.setBookmark(cardOne, { status: 'watching', isFavorite: true });
    mouseClick(buttonOne);
    assert.equal(menuOf(cardOne).querySelector('[data-action="toggle-watching"]').dataset.isWatching, 'true');
    assert.equal(menuOf(cardOne).querySelector('[data-action="toggle-watched"]').dataset.isWatched, 'false');
    assert.equal(menuOf(cardOne).querySelector('[data-action="toggle-favorite"]').dataset.isFavorite, 'true');
    assert.equal(cardOne.querySelectorAll('.mc-menu-dropdown').length, 1, 'opened again, not added again');
}

// One menu at a time; a press or the focus elsewhere closes it.
{
    mouseClick(buttonTwo);
    assert.equal(isOpen(menuOf(cardOne)), false, 'opening one menu closes another');
    assert.equal(buttonOne.getAttribute('aria-expanded'), 'false');
    assert.ok(isOpen(menuOf(cardTwo)));

    document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    assert.equal(isOpen(menuOf(cardTwo)), false, 'a press elsewhere closes the menu');
    assert.equal(buttonTwo.getAttribute('aria-expanded'), 'false');

    mouseClick(buttonTwo);
    itemsOf(cardTwo)[0].focus();
    assert.ok(isOpen(menuOf(cardTwo)), 'the focus may go into the menu');
    buttonTwo.focus();
    assert.ok(isOpen(menuOf(cardTwo)), 'and stay on its button');
    buttonOne.focus();
    assert.equal(isOpen(menuOf(cardTwo)), false, 'Tab past the menu closes it');
}

// The keyboard: Enter and the arrow open the menu on its first item, Escape gives the focus back.
{
    buttonOne.focus();
    press(buttonOne, 'ArrowDown');
    assert.ok(isOpen(menuOf(cardOne)), 'ArrowDown opens the menu');
    assert.equal(document.activeElement, itemsOf(cardOne)[0]);
    press(document.activeElement, 'Escape');
    assert.equal(isOpen(menuOf(cardOne)), false, 'Escape closes the menu');
    assert.equal(document.activeElement, buttonOne);

    buttonOne.click(); // Enter: a click without a count
    assert.equal(document.activeElement, itemsOf(cardOne)[0]);
    press(document.activeElement, 'Escape');

    mouseClick(buttonOne);
    assert.equal(document.activeElement, buttonOne);
    press(buttonOne, 'ArrowDown');
    assert.ok(isOpen(menuOf(cardOne)));
    assert.equal(document.activeElement, itemsOf(cardOne)[0], 'in an open menu ArrowDown goes to its first item');
    press(document.activeElement, 'Escape');
}

// A status shows its answer for a moment before the menu leaves; any other choice, and the keyboard's,
// closes it before the page acts. A double click acts once.
{
    const timers = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
    const waiting = new Map();
    globalThis.setTimeout = run => { waiting.set(waiting.size + 1, run); return waiting.size; };
    globalThis.clearTimeout = id => waiting.delete(id);
    const later = () => { [...waiting.values()].forEach(run => run()); waiting.clear(); };
    const acted = [];
    const act = event => {
        const item = event.target.closest('.mc-menu-item');
        acted.push(item ? [item.dataset.action, isOpen(menuOf(cardOne))] : 'the film under the menu');
    };
    document.body.addEventListener('click', act);
    mouseClick(buttonOne);
    acted.length = 0;
    mouseClick(itemsOf(cardOne)[1]);
    mouseClick(itemsOf(cardOne)[1], 2);
    mouseClick(cardOne.querySelector('.mc-title-link'), 2);
    assert.deepEqual(acted, [['toggle-watching', true]]);
    later();
    assert.equal(isOpen(menuOf(cardOne)), false, 'then the menu leaves');

    mouseClick(buttonOne);
    mouseClick(itemsOf(cardOne)[0]);
    mouseClick(buttonOne);
    later();
    assert.ok(isOpen(menuOf(cardOne)), 'the button pressed meanwhile opens it again');
    acted.length = 0;
    itemsOf(cardOne)[1].click();
    assert.deepEqual(acted, [['toggle-watching', false]], 'no waiting for the keyboard');
    // The second click would close the menu at once, or choose an item where the menu covers its button.
    for (const second of [() => buttonOne, () => itemsOf(cardOne)[0]]) {
        mouseClick(buttonOne);
        acted.length = 0;
        mouseClick(second(), 2);
        assert.deepEqual([acted, isOpen(menuOf(cardOne))], [[], true]);
        mouseClick(buttonOne);
        assert.ok(!isOpen(menuOf(cardOne)), 'a press of its own closes it');
    }
    document.body.removeEventListener('click', act);
    Object.assign(globalThis, timers);
}

// A page may draw a menu of its own beside its ⋮ button: the film page's header, the reviews.
{
    const header = document.createElement('div');
    header.innerHTML = `${MovieCard.menuButtonHtml()}<div class="mc-menu-dropdown" popover="auto"><div focusgroup="menu nomemory">
        <button class="mc-menu-item" disabled>Off</button><button class="mc-menu-item" data-action="own">Own</button></div></div>`;
    document.body.append(header);
    const opened = [];
    document.addEventListener('mc-menu-open', event => opened.push(event.target));
    buttonOf(header).click();
    assert.ok(isOpen(menuOf(header)));
    assert.deepEqual(itemsOf(header).map(item => item.textContent), ['Off', 'Own'], 'its items stay');
    assert.equal(document.activeElement, itemsOf(header)[1], 'the first item that can be pressed');
    assert.deepEqual(opened, [menuOf(header)], 'the page may complete it');
    header.remove();
}

// What a page adds to the menu: the review of a rating is a link, editing a button.
{
    const card = makeCard(103, { id: 'rating 1', review: 'Long text' }, { showEditRating: true });
    mouseClick(buttonOf(card));
    const [review, edit] = itemsOf(card).slice(4);
    assert.equal(review.tagName, 'A');
    assert.equal(review.href, `${filmUrl({ movieId: 103 })}&reviewId=rating%201`);
    assert.ok(review.querySelector('svg[data-icon="DOCUMENT"]'));
    assert.equal(edit.dataset.action, 'edit-rating');
    assert.doesNotMatch(card.innerHTML, /▤/);
    card.remove();
}

// Collections: filled in when they are known, and redrawn only when something changed.
{
    const list = [{ id: 'c1', name: 'Best <b>', icon: '🎬' }, { id: 'c2', name: 'Later', icon: '' }];
    const inside = new Set(['c1']);
    const show = (collections = list) => MovieCard.showCollections(menuOf(cardTwo), collections, collection => inside.has(collection.id));
    mouseClick(buttonTwo);
    show([]);
    assert.equal(menuOf(cardTwo).querySelector('.mc-menu-divider'), null, 'no line above nothing');
    show();
    const drawn = () => [...menuOf(cardTwo).querySelectorAll('[data-action="toggle-collection"]')];
    assert.deepEqual(drawn().map(item => [item.dataset.collectionId, item.getAttribute('role'), item.getAttribute('aria-checked'), Boolean(item.querySelector('.mc-collection-check'))]),
        [['c1', 'menuitemcheckbox', 'true', true], ['c2', 'menuitemcheckbox', 'false', false]]);
    assert.equal(drawn()[0].querySelector('b'), null, 'names are escaped');
    const first = drawn()[0];
    show();
    assert.equal(drawn()[0], first);
    drawn()[1].focus();
    inside.add('c2');
    show();
    assert.equal(drawn()[1].getAttribute('aria-checked'), 'true');
    assert.equal(document.activeElement, drawn()[1], 'the focus stays on the item');
    press(document.activeElement, 'Escape');
}

// The person who rated the film is a link; «+N ещё» is a button over it that opens the list of raters.
{
    const raters = ['u1', 'u2', 'u3'].map(userId => ({ userId, userDisplayName: userId, rating: 8, createdAt: '2026-01-02' }));
    const card = makeCard(104, { userId: 'u1', userDisplayName: 'u1', rating: 8, allRaters: raters }, { showUserInfo: true });
    const profile = userId => `chrome-extension://test/src/pages/profile/profile.html?userId=${userId}`;
    const person = card.querySelector('.mc-user-info > a.mc-user-link');
    assert.equal(person.href, profile('u1'));
    assert.equal(person.querySelector('button, a'), null, 'nothing pressable is nested in the link');

    const button = card.querySelector('button.mc-raters-count');
    const state = () => button.getAttribute('aria-expanded');
    assert.match(button.getAttribute('aria-label'), /^Everyone who rated it, \+2/);
    assert.equal(state(), 'false');
    button.focus();
    button.click();
    assert.equal(state(), 'true');
    const row = card.querySelectorAll('a.mc-rater-row')[1];
    assert.equal(row.href, profile('u2'));
    row.focus();
    assert.equal(state(), 'true', 'focus moves into the list');
    press(row, 'Escape');
    assert.equal(state(), 'false');
    assert.equal(document.activeElement, button, 'Escape gives focus back to the button');

    button.click();
    buttonOf(card).focus();
    assert.equal(state(), 'false', 'leaving the list closes it');
    card.remove();
}

console.log('✅ MovieCard menu accessibility and lifecycle passed');
