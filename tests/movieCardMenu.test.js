const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.chrome = {
    runtime: {
        getURL: path => `chrome-extension://test/${path}`
    }
};
global.Utils = {
    extractKinopoiskId: value => value?.kinopoiskId || value?.movie?.kinopoiskId || null
};
window.i18n = {
    currentLocale: 'ru',
    get: key => key
};

const { MovieCard } = require('../src/shared/components/MovieCard.js');
MovieCard._documentMenuListenerBound = false;

let documentMenuListenerCount = 0;
const originalAddEventListener = document.addEventListener.bind(document);
document.addEventListener = (type, listener, options) => {
    if (type === 'mousedown' || type === 'keydown') {
        documentMenuListenerCount += 1;
    }
    return originalAddEventListener(type, listener, options);
};

const cardOne = MovieCard.create({ movie: { kinopoiskId: 101, name: 'First movie' } }, {
    showRemoveFromWatchlist: true
});
const cardTwo = MovieCard.create({ movie: { kinopoiskId: 102, name: 'Second movie' } }, {
    showRemoveFromWatchlist: true
});
document.body.append(cardOne, cardTwo);

assert.equal(documentMenuListenerCount, 2, 'MovieCard must bind one outside-click and one Escape listener');

for (const card of [cardOne, cardTwo]) {
    const menuButton = card.querySelector('.mc-menu-btn');
    const menu = card.querySelector('.mc-menu-dropdown');

    assert.equal(menuButton.getAttribute('aria-haspopup'), 'menu');
    assert.equal(menuButton.getAttribute('aria-expanded'), 'false');
    assert.equal(menu.getAttribute('role'), 'menu');
    assert.ok(card.querySelector('[data-action="remove-from-watchlist"]'));
}

const menuButtonOne = cardOne.querySelector('.mc-menu-btn');
const menuOne = cardOne.querySelector('.mc-menu-dropdown');
const menuButtonTwo = cardTwo.querySelector('.mc-menu-btn');
const menuTwo = cardTwo.querySelector('.mc-menu-dropdown');

menuButtonOne.click();
assert.equal(menuOne.classList.contains('active'), true);
assert.equal(menuButtonOne.getAttribute('aria-expanded'), 'true');
assert.equal(document.activeElement, menuOne.querySelector('.mc-menu-item'));

menuButtonTwo.click();
assert.equal(menuOne.classList.contains('active'), false, 'Opening one menu must close another');
assert.equal(menuButtonOne.getAttribute('aria-expanded'), 'false');
assert.equal(menuTwo.classList.contains('active'), true);

document.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
assert.equal(menuTwo.classList.contains('active'), false, 'Outside click must close the menu');
assert.equal(menuButtonTwo.getAttribute('aria-expanded'), 'false');

menuButtonOne.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
    key: 'ArrowDown',
    bubbles: true
}));
assert.equal(menuOne.classList.contains('active'), true, 'ArrowDown must open the menu');
assert.equal(document.activeElement, menuOne.querySelector('.mc-menu-item'));

menuOne.querySelector('.mc-menu-item').dispatchEvent(new dom.window.KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true
}));
assert.equal(menuOne.classList.contains('active'), false, 'Escape must close the menu');
assert.equal(document.activeElement, menuButtonOne);

// Carousel clipping: the right-anchored menu must flip to the start edge and
// cap its height when the scroll container would cut it off.
{
    const carousel = document.createElement('div');
    carousel.style.overflowX = 'auto';
    carousel.style.overflowY = 'hidden';
    const card = MovieCard.create({ movie: { kinopoiskId: 103, name: 'Carousel movie' } }, {
        showRemoveFromWatchlist: true
    });
    carousel.append(card);
    document.body.append(carousel);
    const menu = card.querySelector('.mc-menu-dropdown');
    const rect = (left, top, width, height) => () => ({ left, top, width, height, right: left + width, bottom: top + height });
    carousel.getBoundingClientRect = rect(100, 0, 600, 300);
    menu.getBoundingClientRect = () => (menu.classList.contains('mc-menu-dropdown--align-start')
        ? rect(110, 50, 200, 400)()
        : rect(45, 50, 200, 400)());

    card.querySelector('.mc-menu-btn').click();
    assert.equal(menu.classList.contains('mc-menu-dropdown--align-start'), true, 'Clipped menu must flip to the start edge');
    assert.equal(menu.style.maxHeight, '242px', 'Menu height must fit the clip container');
    assert.equal(menu.style.overflowY, 'auto');
    MovieCard.closeOpenMenus();
    carousel.remove();
}

const removalIcon = cardOne.querySelector('svg[data-icon="TRASH"]');
assert.ok(removalIcon, 'the removal item has the bin icon');
assert.equal(removalIcon.querySelectorAll('path').length, 2, 'the bin is drawn whole: its lid and its body');

// «+N ещё» is a button: it opens the list of raters and does not act as the row around it.
{
    const raters = ['u1', 'u2', 'u3'].map(userId => ({ userId, userDisplayName: userId, rating: 8, createdAt: '2026-01-02' }));
    const card = MovieCard.create({
        movie: { kinopoiskId: 104, name: 'Rated movie' }, userId: 'u1', userDisplayName: 'u1', rating: 8, review: 'Long text', allRaters: raters
    }, { showUserInfo: true, showFavorite: true });
    document.body.append(card);
    let reachedPage = 0;
    const onClick = () => { reachedPage += 1; };
    document.body.addEventListener('click', onClick);

    const button = card.querySelector('button.mc-raters-count');
    const state = () => button.getAttribute('aria-expanded');
    assert.match(button.getAttribute('aria-label'), /^Everyone who rated it, \+2/);
    assert.equal(state(), 'false');
    button.focus();
    button.click();
    assert.equal(state(), 'true');
    card.querySelector('.mc-raters-popup').click();
    assert.equal(reachedPage, 0, 'the button and the empty part of the list never open the profile of the row');

    const row = card.querySelector('button.mc-rater-row');
    row.focus();
    assert.equal(state(), 'true', 'focus moves into the list');
    row.click();
    assert.equal(reachedPage, 1, 'a rater is left to the page, which opens the profile');
    row.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(state(), 'false');
    assert.equal(document.activeElement, button, 'Escape gives focus back to the button');

    button.click();
    card.querySelector('.mc-menu-btn').focus();
    assert.equal(state(), 'false', 'leaving the list closes it');

    const review = card.querySelector('[data-action="open-review"]');
    assert.ok(review.querySelector('svg[data-icon="DOCUMENT"]'));
    assert.doesNotMatch(card.innerHTML, /▤/);
    document.body.removeEventListener('click', onClick);
    card.remove();
}

document.addEventListener = originalAddEventListener;
console.log('✅ MovieCard menu accessibility and lifecycle passed');
