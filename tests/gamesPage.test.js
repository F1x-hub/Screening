import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

// «Мини-игры» page: GamesModal in page mode, routed by the URL hash, and the bar's links to it.
const dom = new JSDOM('<!doctype html><html><head></head><body><nav class="nav-header"><input id="navSearch"></nav><main id="gamesPage"></main></body></html>',
    { url: 'chrome-extension://test/src/pages/games/games.html' });
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.location = window.location;
globalThis.history = window.history;
globalThis.HTMLElement = window.HTMLElement;
window.scrollTo = () => {};
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
globalThis.chrome = {
    runtime: { getURL: path => `chrome-extension://test/${path}` },
    storage: { local: { get: async () => ({ tetrisHighScore: 48920 }), set: async () => {} } }
};
window.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => {} });
window.HTMLElement.prototype.getClientRects = function getClientRects() {
    return this.style?.display === 'none' ? [] : [{ width: 1, height: 1 }];
};

const { ConfirmDialog } = createRequire(import.meta.url)('../src/shared/components/ConfirmDialog.js');
const { GamesModal } = await import('../src/shared/components/GamesModal.js');
const doc = window.document;
const answer = (button) => {
    ConfirmDialog.getElement().querySelector(`[data-confirm-dialog="${button}"]`).click();
    return settle();
};
const pressKey = (key, target = doc) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const page = new GamesModal({ mount: doc.getElementById('gamesPage') });
page.open();

// The catalogue renders inside the page, not as a dialog over it.
const overlay = doc.getElementById('gamesModalOverlay');
assert.equal(overlay.parentElement.id, 'gamesPage', 'the page renders inside its mount');
assert.ok(!doc.querySelector('[role="dialog"]'), 'the page has no dialog');
assert.ok(!doc.getElementById('gamesCloseBtn'), 'the page has nothing to close');
assert.equal(doc.getElementById('gamesMenu').hidden, false, 'the catalogue shows first');
assert.equal(doc.querySelectorAll('.games-page-card[data-game]').length, 6, 'six games run on the page');
assert.equal(doc.querySelectorAll('a.games-page-card').length, 3, 'Salvo, Battleship and chess link to their pages');
assert.match(doc.querySelector('a.games-page-card').href, /src\/pages\/zalp\/zalp\.html$/);
await settle();
assert.match(doc.querySelector('[data-meta="tetris"]').textContent, /48/, 'a stored record shows under its card');

// A card opens the game screen and puts the game in the address.
doc.querySelector('.games-page-card[data-game="tetris"]').click();
assert.equal(page.activeGame, 'tetris');
assert.equal(location.hash, '#tetris', 'the game is in the address');
assert.equal(doc.getElementById('gamesPlayView').hidden, false);
assert.equal(doc.getElementById('gamesPlayTitle').textContent, 'Тетрис');
assert.match(doc.title, /^Тетрис — /);

// Keys typed in the site's bar never steer the game.
const before = page.game.x;
pressKey('ArrowLeft', doc.getElementById('navSearch'));
assert.equal(page.game.x, before, 'typing in the bar must not move the piece');

// Tab is not trapped on the page.
const tab = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
doc.dispatchEvent(tab);
assert.equal(tab.defaultPrevented, false, 'the page leaves Tab to the browser');

// Escape on a fresh round goes back to the catalogue; with progress it asks first.
pressKey('Escape');
assert.equal(page.activeGame, null, 'Escape returns to the catalogue');
assert.equal(doc.getElementById('gamesMenu').hidden, false);
assert.equal(location.hash, '', 'the catalogue has no hash');
assert.equal(overlay.classList.contains('active'), true, 'the page stays open');

page.switchGame('snake');
page.game.score = 40;
doc.getElementById('gamesBackBtn').click();
assert.equal(ConfirmDialog.isOpen(), true, 'leaving a round with points asks first');
await answer('confirm');
assert.equal(page.activeGame, null, 'confirming returns to the catalogue');

// The other games in the rail drop the round as well, so they ask the same question.
page.switchGame('tetris');
page.game.score = 40;
const round = page.game;
doc.getElementById('tabSnake').click();
assert.equal(ConfirmDialog.isOpen(), true, 'another game in the rail asks before the round is dropped');
assert.equal(round.isPaused, true, 'the round waits for the answer');
await answer('cancel');
assert.equal(page.game, round, 'the round goes on after «Продолжить»');
assert.equal(round.isPaused, false);
doc.getElementById('tabTetris').click();
assert.equal(ConfirmDialog.isOpen(), false, 'the game that is already open has nothing to ask');
const chessLink = new window.MouseEvent('click', { bubbles: true, cancelable: true });
doc.querySelector('.games-rail-links a').dispatchEvent(chessLink);
assert.equal(chessLink.defaultPrevented, true, 'a game with a page of its own waits for the answer too');
await answer('cancel');
doc.getElementById('tabSnake').click();
await answer('confirm');
assert.equal(page.activeGame, 'snake', 'the other game opens after the answer');
doc.getElementById('tab2048').click();
assert.equal(page.activeGame, '2048', 'a fresh round has nothing to lose');

// Back in the browser leaves at once and takes an open question away.
page.game.score = 8;
doc.getElementById('gamesBackBtn').click();
assert.equal(ConfirmDialog.isOpen(), true);
location.hash = '';
page.openFromHash();
await settle();
assert.equal(ConfirmDialog.isOpen(), false);
assert.equal(page.activeGame, null);

// The address opens a game directly (games.html#2048), and an unknown hash shows the catalogue.
location.hash = '2048';
page.openFromHash();
assert.equal(page.activeGame, '2048');
location.hash = 'nope';
page.openFromHash();
assert.equal(page.activeGame, null);

// The bar links to the page instead of opening a dialog.
const navigation = readFileSync(new URL('../src/shared/components/Navigation.js', import.meta.url), 'utf8');
assert.match(navigation, /case 'games':\s*return chrome\.runtime\.getURL\('src\/pages\/games\/games\.html'\);/);
assert.match(navigation, /<a href="\$\{this\.getPageUrl\('games'\)\}" class="nav-icon-btn" data-page="games" id="navGamesBtn"/);
assert.match(navigation, /<a href="\$\{this\.getPageUrl\('games'\)\}" class="nav-link" data-page="games" id="navMenuGames"/);
assert.doesNotMatch(navigation, /GamesModal/, 'the bar no longer opens the games dialog');

const html = readFileSync(new URL('../src/pages/games/games.html', import.meta.url), 'utf8');
assert.match(html, /src="games\.js"/);
assert.match(html, /id="gamesModalStyles"/, 'the page links GamesModal.css itself');

console.log('✅ Games page tests passed!');
