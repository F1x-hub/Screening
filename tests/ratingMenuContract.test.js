import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { readMovieDetailsSource } = createRequire(import.meta.url)('./helpers/movieDetailsSource.cjs');

console.log('🧪 Running rating menu contract & regression tests...');

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
// The ratings list and its menu live in UserRatingsPanel.js, installed onto MovieDetails.
const movieDetailsJs = [readMovieDetailsSource(), read('../src/pages/movie-details/UserRatingsPanel.js')].join('\n');
const movieDetailsCss = read('../src/pages/movie-details/movie-details.css');

// Obsolete methods and classes must not exist in movie-details.js
assert.doesNotMatch(movieDetailsJs, /setupRatingMenuListeners/, 'setupRatingMenuListeners must be completely removed');
assert.doesNotMatch(movieDetailsJs, /user-rating-menu-btn/, 'legacy user-rating-menu-btn must not exist in movie-details.js');
assert.doesNotMatch(movieDetailsJs, /user-rating-menu-dropdown/, 'legacy user-rating-menu-dropdown must not exist in movie-details.js');
assert.doesNotMatch(movieDetailsJs, /btn\.getBoundingClientRect\(\)/, 'manual getBoundingClientRect calculation must be removed');

// Unified helper _renderRatingMenu and mc-menu pattern
assert.match(movieDetailsJs, /_renderRatingMenu\s*\(/, '_renderRatingMenu helper method must exist');
assert.match(movieDetailsJs, /mc-menu-container user-rating-menu-container/, 'rating menu must use mc-menu-container');
assert.match(movieDetailsJs, /data-action="edit-user-rating"/, 'edit rating must use data-action="edit-user-rating"');
assert.match(movieDetailsJs, /data-action="delete-user-rating"/, 'delete rating must use data-action="delete-user-rating"');

// Action delegation must handle edit and delete actions
assert.match(movieDetailsJs, /action === 'edit-user-rating'/, 'setupEventListeners must handle edit-user-rating');
assert.match(movieDetailsJs, /action === 'delete-user-rating'/, 'setupEventListeners must handle delete-user-rating');

// Obsolete CSS classes must be removed and replaced with .user-rating-card .mc-menu-*
assert.doesNotMatch(movieDetailsCss, /\.user-rating-menu\s*\{/, 'legacy .user-rating-menu CSS rule must be removed');
assert.doesNotMatch(movieDetailsCss, /\.user-rating-menu-btn\s*\{/, 'legacy .user-rating-menu-btn CSS rule must be removed');
assert.doesNotMatch(movieDetailsCss, /\.user-rating-menu-dropdown\s*\{/, 'legacy .user-rating-menu-dropdown CSS rule must be removed');
assert.match(movieDetailsCss, /\.user-rating-card\s+\.mc-menu-container/, '.user-rating-card .mc-menu-container CSS rule must exist');
assert.match(movieDetailsCss, /\.user-rating-card\s+\.mc-menu-btn/, '.user-rating-card .mc-menu-btn CSS rule must exist');
assert.match(movieDetailsCss, /\.user-rating-card\s+\.mc-menu-dropdown/, '.user-rating-card .mc-menu-dropdown CSS rule must exist');

// The menu is a popover of the shared ⋮ (MovieCard.bindMenus): it opens, closes and moves the focus as every other one.
assert.match(movieDetailsJs, /<div class="mc-menu-dropdown" popover="auto"><div focusgroup="menu nomemory">\s*<button class="mc-menu-item" data-rating-id=/);

console.log('✅ Rating menu contract & regression tests passed successfully!');
