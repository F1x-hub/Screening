// «Оценки каталога»: one row per rating; search, user and «Показать» filters run over every
// loaded rating, the user list is filled from the ratings, and pages are cut after filtering.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const adminJs = read('src/pages/admin/admin.js');
const adminHtml = read('src/pages/admin/admin.html');

const paneStart = adminHtml.indexOf('<div class="settings-pane" id="pane-ratings">');
const paneEnd = adminHtml.indexOf('<!-- TMDB fallback', paneStart);
const pane = adminHtml.slice(paneStart, paneEnd);

const dom = new JSDOM(`<!doctype html><body>${pane}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
const { window } = dom;
window.eval(read('src/shared/utils/Utils.js'));
window.IconUtils = { getCurrentThemeIconPath: () => 'icon.png' };
const classSource = adminJs.slice(0, adminJs.lastIndexOf('// Initialize when DOM is loaded'));
window.eval(`${classSource}\nwindow.__AdminPanelManager = AdminPanelManager;`);

const panel = Object.create(window.__AdminPanelManager.prototype);
const ts = (day) => ({ seconds: Date.UTC(2026, 10, day) / 1000 });
Object.assign(panel, {
    isOnline: true,
    pagination: { currentPage: 1, itemsPerPage: 2 },
    ratingsFilters: { movieTitle: '', userId: '', ratingStatus: 'all' },
    selectedRatings: new Set(),
    filteredRatings: [],
    displayedRatings: [],
    usersMap: new Map([
        ['u1', { displayName: 'Penis Archer', email: 'archer@example.com' }],
        ['u2', { displayName: 'Иракли', email: 'irakli@example.com' }]
    ]),
    ratings: [
        { id: 'a', userId: 'u1', movieId: 843649, rating: 6, comment: '', createdAt: ts(29), movie: { name: 'Мстители: Война бесконечности', year: 2018 } },
        { id: 'b', userId: 'u2', movieId: 597687, rating: 7, comment: 'Хорошо', createdAt: ts(28), movie: { name: 'Люди Икс: Дни минувшего будущего', year: 2014 } },
        { id: 'c', userId: 'u2', movieId: 843649, rating: 9, comment: '', hasReview: true, reviewLength: 300, createdAt: ts(27), movie: { name: 'Мстители: Война бесконечности', year: 2018 } },
        { id: 'd', userId: 'u1', movieId: 1381125, rating: 8, comment: '', createdAt: ts(20), movieTitle: 'Магическая битва' }
    ]
});

const rowIds = () => [...window.document.querySelectorAll('#ratingsTableBody tr[data-rating-id]')].map((row) => row.dataset.ratingId);
const filter = (changes) => {
    Object.assign(panel.ratingsFilters, changes);
    panel.applyMoviesFilters();
};

panel.populateRatingsUserFilter();
const options = [...window.document.getElementById('userFilter').options].map((option) => [option.value, option.textContent]);
assert.deepEqual(options, [
    ['', 'Все пользователи (4)'],
    ['u2', 'Иракли · irakli@example.com (2)'],
    ['u1', 'Penis Archer · archer@example.com (2)']
], 'the user list is filled from the ratings with counts, in Russian order');

filter({});
assert.deepEqual(rowIds(), ['a', 'b'], 'newest first, cut to one page');
assert.equal(window.document.getElementById('page-numbers').textContent, 'Страница 1 из 2');
panel.changePage('next');
assert.deepEqual(rowIds(), ['c', 'd'], 'next page holds the rest');

filter({ movieTitle: 'мстители' });
assert.deepEqual(rowIds(), ['a', 'c'], 'title search keeps every rating of the film, from any page');
assert.equal(panel.pagination.currentPage, 1, 'a new filter starts from page one');
assert.equal(window.document.getElementById('ratingsCount').textContent, '2 из 4 оценок');

filter({ movieTitle: 'мстители', userId: 'u2' });
assert.deepEqual(rowIds(), ['c'], 'search and user filter combine');

filter({ movieTitle: '', userId: '', ratingStatus: 'reviewed' });
assert.deepEqual(rowIds(), ['c']);
filter({ ratingStatus: 'commented' });
assert.deepEqual(rowIds(), ['b', 'c']);
filter({ ratingStatus: 'plain' });
assert.deepEqual(rowIds(), ['a', 'd']);

filter({ ratingStatus: 'all', movieTitle: 'archer@example' });
assert.deepEqual(rowIds(), ['a', 'd'], 'search also finds the user by email');
filter({ movieTitle: '1381125' });
assert.deepEqual(rowIds(), ['d'], 'search finds a movie ID; a rating without a movie doc uses its own title');
assert.match(window.document.querySelector('#ratingsTableBody .movie-title').textContent, /Магическая битва/);

filter({ movieTitle: 'нет такого' });
assert.equal(rowIds().length, 0);
assert.match(window.document.getElementById('ratingsTableBody').textContent, /Под эти фильтры оценок нет/);

// Every row carries its own edit and delete actions.
filter({ movieTitle: '' });
const firstRow = window.document.querySelector('#ratingsTableBody tr[data-rating-id]');
assert.ok(firstRow.querySelector('[data-rating-action="edit"]'));
assert.ok(firstRow.querySelector('[data-rating-action="delete"]'));
assert.equal(window.document.querySelectorAll('#pane-ratings thead th').length, firstRow.children.length);

// Selection is by rating and drops ratings the filter hides.
panel.handleSelectAll(true);
assert.deepEqual([...panel.selectedRatings].sort(), ['a', 'b']);
filter({ userId: 'u2' });
assert.deepEqual([...panel.selectedRatings], ['b']);

console.log('adminRatingsFilters.test.cjs: all tests passed');
