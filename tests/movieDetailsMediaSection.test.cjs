'use strict';
// «Видео и кадры» on Movie Details: renderMediaSection (tabs, the mosaic of everything, the
// grids of videos and of stills), updateMediaFrames and renderTrailerBlock patches, tab keys,
// clicks, image fallbacks and the lightbox getting every still.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { loadI18n } = require('./helpers/i18n.cjs');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');

const source = readMovieDetailsFiles()
    .map(file => file.source.replace(/^import .*;\r?$/gm, ''))
    .join('\n');

function createHarness({ locale = 'ru' } = {}) {
    const dom = new JSDOM('<!doctype html><body><div id="details"><div class="movie-detail-description"><h3>Описание</h3><div id="userRatingsSection"></div></div></div></body>');
    const { document } = dom.window;
    // The page bootstraps on DOMContentLoaded; these tests build the manager by hand.
    document.addEventListener = () => {};
    const lightboxCalls = [];
    const windowStub = { document, ImageLightbox: { show: (urls, index) => lightboxCalls.push({ urls, index }) } };
    const context = vm.createContext({
        window: windowStub, document, console, Date, Number, String, Boolean, Array, Object, Map, Set, Math,
        setTimeout, clearTimeout, URLSearchParams,
        i18n: loadI18n(locale)
    });
    vm.runInContext(source, context);
    const manager = Object.create(context.window.MovieDetailsManager.prototype);
    manager.escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    manager.elements = { movieDetailsContainer: document.getElementById('details') };
    const videoCalls = [];
    manager.openVideoModal = (video, trigger) => videoCalls.push({ video, trigger });
    let railSyncs = 0;
    manager.scheduleRailNavSync = () => { railSyncs += 1; };
    return { manager, document, dom, lightboxCalls, videoCalls, railSyncs: () => railSyncs };
}

function mount(harness, html) {
    const description = harness.document.querySelector('.movie-detail-description');
    description.insertAdjacentHTML('afterbegin', html);
    harness.manager.bindMovieFrameInteractions();
    return harness.document.getElementById('movieMediaSection');
}

const youtube = (key, type, extra = {}) => ({ key, site: 'YouTube', type, name: `${type} ${key}`, ...extra });
const frames = count => Array.from({ length: count }, (_, i) => ({
    url: `https://kp.example/original-${i + 1}.jpg`,
    previewUrl: `https://kp.example/preview-${i + 1}.jpg`
}));

// 1. Nothing to show: no section.
{
    const { manager } = createHarness();
    assert.equal(manager.renderMediaSection({ kinopoiskId: 1 }), '');
    assert.equal(manager.renderMediaSection(null), '');
    assert.equal(manager.renderMediaSection({ kinopoiskId: 1, posterUrl: 'https://kp.example/poster.jpg' }), '',
        'the poster is never passed off as a still');
}

const titles = holder => [...holder.querySelectorAll('.md-media-video-title')].map(title => title.textContent);
const words = element => element.textContent.replace(/\s+/g, ' ').trim();

// 2. Videos and stills: one mosaic of both, and everything of one kind on its own tab.
{
    const harness = createHarness();
    const { manager, document } = harness;
    const movie = {
        kinopoiskId: 2,
        videos: [
            youtube('clip1', 'Clip'),
            youtube('main', 'Trailer', { official: true, name: 'Официальный трейлер' }),
            youtube('teaser', 'Teaser', { official: true }),
            youtube('main', 'Trailer', { name: 'Дубль' }),
            youtube('bts', 'Behind the Scenes'),
            youtube('f1', 'Featurette'), youtube('f2', 'Featurette'), youtube('f3', 'Featurette'),
            youtube('', 'Trailer')
        ],
        frames: frames(18)
    };
    manager.selectedMovie = movie;
    const section = mount(harness, manager.renderMediaSection(movie));
    assert.equal(section.tagName, 'SECTION');
    assert.equal(section.querySelector('#movieMediaTitle').textContent, 'Видео и кадры');
    // The section sits inside .movie-detail-description, whose `p` rule adds a 32px margin.
    assert.equal(section.querySelector('p'), null, 'no <p> inside the section');

    const tabs = [...section.querySelectorAll('[role="tab"]')];
    assert.equal(section.querySelector('[role="tablist"]').getAttribute('aria-label'), 'Видео и кадры');
    assert.deepEqual(tabs.map(words), ['Всё', 'Видео 7', 'Кадры 18']);
    assert.deepEqual(tabs.map(tab => [tab.getAttribute('aria-selected'), tab.getAttribute('tabindex')]), [['true', '0'], ['false', '-1'], ['false', '-1']]);
    const [allPanel, videosPanel, framesPanel] = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
    for (const [index, panel] of [allPanel, videosPanel, framesPanel].entries()) {
        assert.equal(panel.getAttribute('role'), 'tabpanel');
        assert.equal(panel.getAttribute('aria-labelledby'), tabs[index].id);
        assert.equal(panel.hidden, index > 0, 'the mosaic is open by default');
    }

    // The mosaic: the main trailer first, two more videos, two stills; the last says how many more.
    const mosaic = allPanel.querySelector('.md-media-tiles--mosaic');
    assert.equal(mosaic.dataset.count, '5');
    assert.deepEqual([...mosaic.children].map(tile => tile.dataset.videoKey || tile.dataset.frameUrl),
        ['main', 'teaser', 'clip1', 'https://kp.example/original-1.jpg', 'https://kp.example/original-2.jpg'], 'rankVideos picks the official trailer');
    const main = mosaic.children[0];
    assert.equal(main.querySelector('.md-media-video-title').textContent, 'Официальный трейлер');
    assert.equal(main.getAttribute('aria-label'), 'Смотреть: Официальный трейлер');
    assert(main.querySelector('.md-media-play svg[data-icon="PLAY"]'));
    assert.equal(main.querySelector('img').getAttribute('src'), 'https://i.ytimg.com/vi/main/maxresdefault.jpg');
    assert.equal(main.querySelector('img').getAttribute('data-media-fallbacks'), 'https://i.ytimg.com/vi/main/hqdefault.jpg');
    assert.equal(mosaic.children[1].querySelector('img').getAttribute('src'), 'https://i.ytimg.com/vi/teaser/mqdefault.jpg');
    const last = mosaic.children[4];
    assert.equal(last.querySelector('img').getAttribute('src'), 'https://kp.example/preview-2.jpg');
    assert.equal(last.querySelector('.md-media-more-count').textContent, '+16');
    assert.equal(last.querySelector('.md-media-more-label').textContent, 'кадров');
    assert.equal(last.getAttribute('aria-label'), 'Все кадры, 18');
    assert.equal(mosaic.children[3].getAttribute('aria-label'), 'Открыть кадр 1');
    assert.equal(mosaic.querySelectorAll('.md-media-more').length, 1);

    // «Видео»: each once, best first, with what it is.
    const listed = [...videosPanel.querySelectorAll('.md-media-video')];
    assert.deepEqual(listed.map(tile => tile.dataset.videoKey), ['main', 'teaser', 'clip1', 'f1', 'f2', 'f3', 'bts']);
    assert.equal(listed[1].querySelector('.md-media-video-meta').textContent, 'Тизер · Официальный');
    assert.equal(videosPanel.querySelector('[data-media-show-all]'), null);

    // «Кадры»: three rows of four, the last tile opens the rest.
    const tiles = [...framesPanel.querySelectorAll('.md-media-frame')];
    assert.equal(tiles.length, 12);
    assert.equal(tiles[11].querySelector('.md-media-more-count').textContent, '+6');

    // Keyboard: the arrows walk the tabs in a ring and take the focus along.
    const press = (tab, key) => tab.dispatchEvent(new harness.dom.window.KeyboardEvent('keydown', { key, bubbles: true }));
    tabs[0].focus();
    press(tabs[0], 'ArrowRight');
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    assert.equal(tabs[1].getAttribute('tabindex'), '0');
    assert.equal(tabs[0].getAttribute('tabindex'), '-1');
    assert.equal(document.activeElement, tabs[1]);
    assert.deepEqual([allPanel.hidden, videosPanel.hidden, framesPanel.hidden], [true, false, true]);
    press(tabs[1], 'Home');
    press(tabs[0], 'ArrowLeft');
    assert.equal(document.activeElement, tabs[2]);
    tabs[0].click();
    assert.equal(allPanel.hidden, false, 'a click switches tabs too');

    // The lightbox gets every original, not only the tiles.
    last.click();
    assert.equal(harness.lightboxCalls.length, 1);
    assert.equal(harness.lightboxCalls[0].urls.length, 18);
    assert.equal(harness.lightboxCalls[0].urls[17], 'https://kp.example/original-18.jpg');
    assert.equal(harness.lightboxCalls[0].index, 1);

    // Videos open the trailer dialog with the clicked button as the trigger.
    main.click();
    listed[2].click();
    assert.deepEqual(harness.videoCalls.map(call => call.video.key), ['main', 'clip1']);
    assert.equal(harness.videoCalls[0].trigger, main);
    assert.equal(harness.videoCalls[0].video.name, 'Официальный трейлер');

    // A remembered tab survives a re-render of the same film.
    tabs[2].click();
    const holder = document.createElement('div');
    holder.innerHTML = manager.renderMediaSection(movie);
    assert.equal(holder.querySelector('[aria-selected="true"]').id, 'movieMediaTab-frames');
    assert.equal(holder.querySelector('#movieMediaPanel-frames').hidden, false);
}

// 3. One kind only: no tabs at all; a single TMDB backdrop counts as a still.
{
    const { manager, document } = createHarness();
    const holder = document.createElement('div');
    const show = (movie, excludeKey) => {
        holder.innerHTML = manager.renderMediaSection({ kinopoiskId: 3, ...movie }, excludeKey);
        assert.equal(holder.querySelector('[role="tablist"]'), null, 'one kind, no tabs');
        assert.equal(holder.querySelector('[role="tabpanel"]'), null);
        assert.equal(holder.querySelectorAll('.md-media-panel').length, 1);
        return holder.querySelector('.md-media-tiles');
    };
    let tiles = show({ backdrop: 'https://image.tmdb.org/t/p/original/b.jpg' });
    assert.equal(tiles.dataset.count, '1');
    assert.equal(tiles.querySelector('img').getAttribute('src'), 'https://image.tmdb.org/t/p/w780/b.jpg');
    assert.equal(tiles.querySelector('.md-media-frame').dataset.frameUrl, 'https://image.tmdb.org/t/p/original/b.jpg');
    assert.equal(tiles.querySelector('.md-media-more'), null);

    tiles = show({ videos: [youtube('solo', 'Trailer')] });
    assert.equal(tiles.dataset.count, '1');
    assert.equal(tiles.querySelector('.md-media-video-meta').textContent, 'Трейлер', 'with room to spare the tile says what it is');

    // Two videos are of one size, so both ask for the large picture.
    tiles = show({ videos: [youtube('one', 'Trailer'), youtube('two', 'Clip')] });
    assert.deepEqual([...tiles.querySelectorAll('img')].map(img => /[^/]+$/.exec(img.src)[0]), ['maxresdefault.jpg', 'maxresdefault.jpg']);

    // Exactly five stills: no «+N» tile. A sixth one adds it.
    assert.equal(show({ frames: frames(5) }).querySelector('.md-media-more'), null);
    assert.equal(show({ frames: frames(6) }).querySelector('.md-media-more-count').textContent, '+1');

    // Videos alone beyond the mosaic are a grid; past three rows the rest wait for a button.
    assert.equal(show({ videos: Array.from({ length: 5 }, (_, i) => youtube(`v${i}`, 'Clip')) }).classList.contains('md-media-tiles--mosaic'), true);
    tiles = show({ videos: Array.from({ length: 14 }, (_, i) => youtube(`v${i}`, 'Clip')) });
    assert.equal(tiles.classList.contains('md-media-tiles--mosaic'), false);
    assert.equal(tiles.querySelectorAll('.md-media-video').length, 14);
    assert.equal(tiles.querySelectorAll('.md-media-video:not([hidden])').length, 12);
    assert.equal(words(holder.querySelector('[data-media-show-all]')), 'Показать все видео');

    // excludeKey leaves a video out of the list.
    show({ videos: [youtube('a', 'Trailer', { official: true }), youtube('b', 'Clip'), youtube('c', 'Clip')] }, 'b');
    assert.deepEqual(titles(holder), ['Trailer a', 'Clip c']);
}

// 3a. «Показать все видео» opens the rest, goes away and puts the focus on the first of them.
{
    const harness = createHarness();
    const { manager, document } = harness;
    const movie = { kinopoiskId: 31, videos: Array.from({ length: 14 }, (_, i) => youtube(`v${i}`, 'Clip')) };
    manager.selectedMovie = movie;
    const section = mount(harness, manager.renderMediaSection(movie));
    section.querySelector('[data-media-show-all]').click();
    assert.equal(section.querySelectorAll('.md-media-video[hidden]').length, 0);
    assert.equal(section.querySelector('[data-media-show-all]'), null);
    assert.equal(document.activeElement.dataset.videoKey, section.querySelectorAll('.md-media-video')[12].dataset.videoKey);
    assert.equal(harness.videoCalls.length, 0);
}

// 4. updateMediaFrames: inserts before the reviews, then patches in place.
{
    const harness = createHarness();
    const { manager, document } = harness;
    const movie = { kinopoiskId: 4 };
    manager.selectedMovie = movie;
    manager.updateMediaFrames(movie);
    assert.equal(document.getElementById('movieMediaSection'), null, 'still nothing to show');

    movie.frames = frames(3);
    manager.updateMediaFrames(movie);
    const section = document.getElementById('movieMediaSection');
    assert(section, 'inserted when the page had no section');
    assert.equal(section.nextElementSibling.id, 'userRatingsSection', 'right before the reviews');
    assert.equal(section.querySelectorAll('.md-media-frame').length, 3);
    assert.equal(section.dataset.mediaBound, 'true', 'bound after insertion');
    assert.equal(harness.railSyncs(), 1);

    manager.updateMediaFrames(movie);
    assert.equal(document.getElementById('movieMediaSection'), section, 'the same stills leave the section alone');

    movie.frames = frames(9);
    manager.updateMediaFrames(movie);
    const patched = document.getElementById('movieMediaSection');
    assert.notEqual(patched, section);
    assert.equal(document.querySelectorAll('#movieMediaSection').length, 1);
    assert.equal(patched.querySelector('.md-media-more-count').textContent, '+4');
    patched.querySelector('.md-media-frame').click();
    assert.equal(harness.lightboxCalls.at(-1).urls.length, 9, 'the patched section is bound too');
}

// 5. renderTrailerBlock: the parser's late trailer becomes the main one.
{
    const harness = createHarness();
    const { manager, document } = harness;
    const movie = { kinopoiskId: 5, frames: frames(2) };
    manager.selectedMovie = movie;
    mount(harness, manager.renderMediaSection(movie));
    assert.equal(document.querySelector('[role="tablist"]'), null);

    const scraped = { videoUrl: 'https://widgets.kinopoisk.ru/discovery/trailer/1', title: 'Трейлер с Кинопоиска', duration: '2:10' };
    manager.renderTrailerBlock(scraped, 'SCRAPER');
    const section = document.getElementById('movieMediaSection');
    const feature = section.querySelector('.md-media-video');
    assert.equal(feature.dataset.videoUrl, scraped.videoUrl);
    assert.equal(feature.querySelector('.md-media-video-title').textContent, 'Трейлер с Кинопоиска');
    assert.equal(section.querySelector('#movieMediaPanel-videos .md-media-video-meta').textContent, 'Видео · 2:10');
    assert.equal(feature.querySelector('img'), null, 'no picture: the neutral surface, no app icon');
    assert.equal(section.querySelectorAll('[role="tab"]').length, 3, 'tabs appear once both kinds exist');
    assert.equal(section.querySelector('#movieMediaPanel-all').hidden, false);
    feature.click();
    assert.equal(harness.videoCalls.at(-1).video.videoUrl, scraped.videoUrl);

    // The same trailer again (rehydration) changes nothing.
    manager.renderTrailerBlock(scraped, 'SCRAPER');
    assert.equal(document.getElementById('movieMediaSection'), section);

    // A film with a structured trailer keeps it; the call only records the snapshot.
    const other = createHarness();
    const structured = { kinopoiskId: 6, videos: [youtube('tmdb', 'Trailer', { official: true })] };
    other.manager.selectedMovie = structured;
    other.manager.renderTrailerBlock(other.manager.resolvePrimaryTrailer(structured).trailer, 'TMDB_STRUCTURED');
    const created = other.document.getElementById('movieMediaSection');
    assert(created, 'created when the page had no section');
    assert.equal(created.querySelector('.md-media-video').dataset.videoKey, 'tmdb');
    other.manager.renderTrailerBlock({ videoUrl: 'https://example.com/late.mp4' }, 'SCRAPER');
    assert.equal(other.document.getElementById('movieMediaSection'), created, 'structured trailer wins over a late one');

    // Without the page container nothing throws.
    const bare = createHarness();
    bare.manager.elements = {};
    bare.manager.selectedMovie = { kinopoiskId: 7 };
    bare.manager.renderTrailerBlock(scraped, 'SCRAPER');
    bare.manager.updateMediaFrames({ kinopoiskId: 7, frames: frames(1) });
}

// 6. Image fallbacks: YouTube sizes in turn, then the neutral surface; stills get the film icon.
{
    const harness = createHarness();
    const { manager, document, dom } = harness;
    const movie = { kinopoiskId: 8, videos: [youtube('v1', 'Trailer')], frames: frames(1) };
    manager.selectedMovie = movie;
    const section = mount(harness, manager.renderMediaSection(movie)).querySelector('#movieMediaPanel-all');
    const img = section.querySelector('.md-media-video img');
    img.dispatchEvent(new dom.window.Event('error'));
    assert.equal(img.getAttribute('src'), 'https://i.ytimg.com/vi/v1/hqdefault.jpg');
    assert.equal(img.hasAttribute('data-media-fallbacks'), false);
    img.dispatchEvent(new dom.window.Event('error'));
    assert.equal(section.querySelector('.md-media-video img'), null, 'the broken picture goes');
    assert(section.querySelector('.md-media-video .md-media-thumb'), 'the neutral surface stays');

    const still = section.querySelector('.md-media-frame img');
    still.dispatchEvent(new dom.window.Event('error'));
    assert.equal(still.getAttribute('src'), 'https://kp.example/original-1.jpg', 'a failed preview tries the original');
    still.dispatchEvent(new dom.window.Event('error'));
    assert(section.querySelector('.md-media-frame .md-rail-placeholder svg[data-icon="FILM"]'), 'a still without a picture shows the film icon');
    assert(!section.innerHTML.includes('icon48'));
    assert.equal(document.querySelectorAll('#movieMediaSection').length, 1);
}

// 7. English interface.
{
    const { manager, document } = createHarness({ locale: 'en' });
    const holder = document.createElement('div');
    holder.innerHTML = manager.renderMediaSection({ kinopoiskId: 9, videos: [youtube('e', 'Trailer', { official: true })], frames: frames(1) });
    assert.equal(holder.querySelector('#movieMediaTitle').textContent, 'Videos and stills');
    assert.deepEqual([...holder.querySelectorAll('[role="tab"]')].map(tab => tab.firstChild.textContent.trim()), ['All', 'Videos', 'Stills']);
    assert.equal(holder.querySelector('.md-media-video-meta').textContent, 'Trailer · Official');
}

// 9. A click opens the still it was made from, even when selectedMovie carries another
// list (the page renders a patch from a different movie object).
{
    const harness = createHarness();
    const { manager, lightboxCalls } = harness;
    manager.selectedMovie = { kinopoiskId: 10, backdrop: 'https://image.tmdb.org/t/p/original/poster-art.jpg', displayFrames: [{ url: 'https://image.tmdb.org/t/p/original/poster-art.jpg' }] };
    const section = mount(harness, manager.renderMediaSection({ kinopoiskId: 10, frames: frames(7) }));
    section.querySelectorAll('.md-media-frame')[0].click();
    assert.equal(lightboxCalls.at(-1).urls[lightboxCalls.at(-1).index], 'https://kp.example/original-1.jpg', 'the first tile opens its own still');
    assert.equal(lightboxCalls.at(-1).urls.length, 7, 'the lightbox walks every still');
    section.querySelectorAll('.md-media-frame')[2].click();
    assert.equal(lightboxCalls.at(-1).urls[lightboxCalls.at(-1).index], 'https://kp.example/original-3.jpg');
}

// 10. Kinopoisk stills come first, then TMDB's stills without lettering; TMDB's and
// Kinopoisk's trailers share the list without repeats.
{
    const { manager } = createHarness();
    const movie = {
        kinopoiskId: 11,
        frames: frames(2),
        stills: [{ url: 'https://image.tmdb.org/t/p/original/s1.jpg', previewUrl: 'https://image.tmdb.org/t/p/w780/s1.jpg' }, { url: 'https://kp.example/original-1.jpg' }],
        videos: [youtube('t1', 'Trailer', { official: true, iso_639_1: 'en' }), youtube('t2', 'Teaser')],
        trailers: [{ provider: 'YouTube', key: 'k1', name: 'Трейлер (дубляж)', type: 'Trailer', language: 'ru' }, { provider: 'YouTube', key: 't2', name: 'dup', type: 'Trailer' }]
    };
    assert.deepEqual(Array.from(manager.getMovieFrames(movie), frame => frame.url), [
        'https://kp.example/original-1.jpg', 'https://kp.example/original-2.jpg', 'https://image.tmdb.org/t/p/original/s1.jpg'
    ]);
    const primary = manager.getMediaPrimaryTrailer(movie);
    const ids = Array.from([primary, ...manager.getMediaVideos(movie, primary)], video => manager.getMediaVideoId(video)).sort();
    assert.deepEqual(ids, ['k1', 't1', 't2'], 'every video once, both sources');
}

// 11. The mosaic keeps its place while another tab is open, so switching never makes the section shorter.
{
    const { manager, document } = createHarness();
    document.body.innerHTML = manager.renderMediaSection({ kinopoiskId: 12, videos: [youtube('a1', 'Trailer')], frames: frames(6) });
    assert.deepEqual(Array.from(document.querySelector('.md-media-stack').children, panel => panel.id),
        ['movieMediaPanel-all', 'movieMediaPanel-videos', 'movieMediaPanel-frames'], 'the panels are wrapped in one stack');
    const css = require('node:fs').readFileSync('src/pages/movie-details/media-block.css', 'utf8');
    assert.match(css, /\.md-media-stack > \.md-media-panel\s*\{[^}]*grid-area:\s*1 \/ 1/);
    assert.match(css, /\.md-media-stack > \.md-media-panel--all\[hidden\]\s*\{[^}]*display:\s*block !important;[^}]*visibility:\s*hidden/, 'the closed mosaic keeps its size but cannot be seen or reached');
}

console.log('Movie Details «Видео и кадры»: tabs, mosaic, grids, patches and fallbacks passed');
