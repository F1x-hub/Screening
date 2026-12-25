'use strict';
// Related rails on Movie Details: still previews vs originals («Видео и кадры»), the shared rail
// buttons, the neutral poster placeholder and relation patches that ignore
// attributes changed after mount.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');

const source = readMovieDetailsFiles()
    .map(file => file.source.replace(/^import .*;\r?$/gm, ''))
    .join('\n');

function createHarness() {
    const dom = new JSDOM('<!doctype html><body><div class="movie-detail-description"><div id="userRatingsSection"></div></div></body>');
    const { document } = dom.window;
    document.addEventListener = () => {};
    const lightboxCalls = [];
    const windowStub = { document, ImageLightbox: { show: (urls, index) => lightboxCalls.push({ urls, index }) } };
    const context = vm.createContext({
        window: windowStub, document, console, Date, Number, String, Boolean, Array, Object, Map, Set, Math,
        setTimeout, clearTimeout, URLSearchParams,
        Utils: require('../src/shared/utils/Utils.js'),
        i18n: { currentLocale: 'ru', get: key => key }
    });
    vm.runInContext(source, context);
    const manager = Object.create(context.window.MovieDetailsManager.prototype);
    manager.escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    return { manager, document, lightboxCalls };
}

function mount(document, html) {
    const holder = document.createElement('div');
    holder.innerHTML = html;
    document.body.appendChild(holder);
    return holder;
}

// 1. Kinopoisk stills in «Видео и кадры»: the tile loads previewUrl, the lightbox gets the original.
{
    const { manager, document, lightboxCalls } = createHarness();
    const movie = {
        frames: [
            { url: 'https://kp.example/original-1.jpg', previewUrl: 'https://kp.example/preview-1.jpg' },
            { previewUrl: '' },
            { url: 'https://kp.example/original-2.jpg' }
        ]
    };
    const holder = mount(document, manager.renderMediaSection(movie));
    const tiles = holder.querySelectorAll('.md-media-frame');
    assert.equal(tiles.length, 2, 'frames without a URL are dropped');
    assert.equal(tiles[0].querySelector('img').getAttribute('src'), 'https://kp.example/preview-1.jpg');
    assert.equal(tiles[0].dataset.frameUrl, 'https://kp.example/original-1.jpg');
    assert.equal(tiles[1].querySelector('img').getAttribute('src'), 'https://kp.example/original-2.jpg', 'no preview falls back to url');
    assert.equal(tiles[1].dataset.frameIndex, '1', 'tile index matches displayFrames after filtering');
    assert.deepEqual(Array.from(movie.displayFrames, frame => frame.url), ['https://kp.example/original-1.jpg', 'https://kp.example/original-2.jpg']);
    assert.equal(holder.querySelector('h2.md-section-title').textContent, 'Видео и кадры');

    manager.selectedMovie = movie;
    manager.showFrameModal(tiles[1].dataset.frameUrl, 1);
    // The URLs come from the vm realm: copy them into this realm before comparing.
    assert.deepEqual({ urls: Array.from(lightboxCalls[0].urls), index: lightboxCalls[0].index }, { urls: ['https://kp.example/original-1.jpg', 'https://kp.example/original-2.jpg'], index: 1 });
}

// 2. A TMDB original backdrop is previewed at w780; the lightbox keeps /original/.
{
    const { manager, document } = createHarness();
    const movie = { backdrop: 'https://image.tmdb.org/t/p/original/backdrop.jpg' };
    const holder = mount(document, manager.renderMediaSection(movie));
    assert.equal(holder.querySelector('img').getAttribute('src'), 'https://image.tmdb.org/t/p/w780/backdrop.jpg');
    assert.equal(holder.querySelector('.md-media-frame').dataset.frameUrl, 'https://image.tmdb.org/t/p/original/backdrop.jpg');
    assert.equal(manager.getFramePreviewUrl('https://kp.example/original/x.jpg'), 'https://kp.example/original/x.jpg', 'only TMDB URLs are resized');
}

// 3. History from Kinopoisk relations: neutral placeholder instead of the app icon, shared rail buttons.
{
    const { manager, document } = createHarness();
    const html = manager.renderHistorySection({
        kinopoiskId: 1,
        name: 'Текущий',
        year: 2005,
        sequelsAndPrequels: [
            { id: 11, name: 'Без постера', year: 2001 },
            { id: 12, name: 'С постером', year: 2003, poster: { previewUrl: 'https://kp.example/p.jpg' } }
        ]
    });
    assert(!html.includes('icon48'), 'no app-icon poster fallback');
    const holder = mount(document, html);
    const cards = holder.querySelectorAll('.md-history-card');
    assert.equal(cards.length, 3, 'two relations and the current title');
    assert(cards[0].querySelector('.md-rail-placeholder svg[data-icon="FILM"]'), 'missing poster shows the film icon');
    assert.equal(cards[0].querySelector('img'), null);
    assert(cards[1].querySelector('img.md-rail-img'));

    const rail = holder.querySelector('#movieHistoryRail');
    const nav = holder.querySelector('[data-rail-nav="movieHistoryRail"]');
    const buttons = nav.querySelectorAll('[data-action="scroll-rail"]');
    assert.deepEqual([...buttons].map(button => [button.dataset.direction, button.getAttribute('aria-controls')]), [['prev', 'movieHistoryRail'], ['next', 'movieHistoryRail']]);

    Object.defineProperty(rail, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(rail, 'scrollWidth', { configurable: true, value: 300 });
    manager.syncRailNavs();
    assert.equal(nav.hidden, true, 'no overflow keeps the buttons hidden');
    Object.defineProperty(rail, 'scrollWidth', { configurable: true, value: 900 });
    manager.syncRailNavs();
    assert.equal(nav.hidden, false, 'overflow shows the buttons');

    const scrolls = [];
    rail.scrollBy = options => scrolls.push(options);
    manager.scrollRail(buttons[0]);
    manager.scrollRail(buttons[1]);
    assert.deepEqual(JSON.parse(JSON.stringify(scrolls)), [{ left: -225, behavior: 'smooth' }, { left: 225, behavior: 'smooth' }]);

    // A failed poster becomes the same placeholder, styled by classes only.
    const img = cards[1].querySelector('img');
    manager.showSequelPlaceholder(img);
    assert.equal(cards[1].querySelector('img'), null);
    const container = cards[1].querySelector('.md-rail-thumb');
    assert(container.querySelector('.md-rail-placeholder'));
    assert.equal(container.getAttribute('style'), null, 'no inline colours');
}

// 4. History patches compare the rendered key, not live attributes.
{
    const { manager, document } = createHarness();
    const movie = { kinopoiskId: 1, name: 'Часть 1', year: 2008, sequelsAndPrequels: [{ id: 21, name: 'Часть 2', year: 2010, poster: { url: 'https://kp.example/a.jpg' } }] };
    manager.selectedMovie = movie;
    manager.patchHistorySection(movie);
    const section = document.getElementById('movieHistorySection');
    assert(section, 'late relations create the section');
    assert(section.nextElementSibling?.id === 'userRatingsSection', 'the history goes before the reviews');
    section.querySelector('img').dataset.motionImage = 'ready';
    section.querySelector('[data-rail-nav]').hidden = false;
    manager.patchHistorySection(movie);
    assert.equal(document.getElementById('movieHistorySection'), section, 'same relations keep the mounted section');
    manager.patchHistorySection({ ...movie, sequelsAndPrequels: [...movie.sequelsAndPrequels, { id: 22, name: 'Часть 3', year: 2012 }] });
    assert.notEqual(document.getElementById('movieHistorySection'), section, 'changed relations replace it');
    assert.equal(document.querySelectorAll('.md-history-card').length, 3);
    manager.patchHistorySection({ ...movie, sequelsAndPrequels: [] });
    const folded = document.getElementById('movieHistorySection');
    assert.equal(folded.dataset.collapsed, 'true', 'no story folds the section instead of removing it');
    assert.equal(folded.getAttribute('aria-hidden'), 'true');
}

console.log('Movie Details related rails: still previews, rail buttons, placeholders and history keys passed');
