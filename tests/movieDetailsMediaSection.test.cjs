'use strict';
// «Видео и кадры» on Movie Details: renderMediaSection (tabs, main trailer, the video
// list, the stills mosaic), updateMediaFrames and renderTrailerBlock patches, tab keys,
// clicks, image fallbacks and the lightbox getting every still.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');

const source = readMovieDetailsFiles()
    .map(file => file.source.replace(/^import .*;\r?$/gm, ''))
    .join('\n');

const EN = {
    'movie_details.media.title': 'Videos and stills',
    'movie_details.media.tab_videos': 'Trailers',
    'movie_details.media.tab_frames': 'Stills',
    'movie_details.media.official': 'Official',
    'movie_details.media.type.trailer': 'Trailer'
};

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
        i18n: { currentLocale: locale, get: key => (locale === 'en' && EN[key]) || key }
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

// 2. Videos and stills: tabs, main trailer, list without the main one, monochrome meta.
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
    const html = manager.renderMediaSection(movie);
    assert(!/e50914|badge-official|trailer-block|movie-video-card|icon48/.test(html), 'no red, no green badge, no old classes');
    const section = mount(harness, html);
    assert.equal(section.tagName, 'SECTION');
    assert(section.classList.contains('md-media-section'));
    assert.equal(section.querySelector('#movieMediaTitle').textContent, 'Видео и кадры');

    const tabs = [...section.querySelectorAll('[role="tab"]')];
    assert.equal(section.querySelector('[role="tablist"]').getAttribute('aria-label'), 'Видео и кадры');
    assert.deepEqual(tabs.map(tab => tab.textContent.replace(/\s+/g, ' ').trim()), ['Трейлеры 7', 'Кадры 18']);
    assert.deepEqual(tabs.map(tab => [tab.getAttribute('aria-selected'), tab.getAttribute('tabindex')]), [['true', '0'], ['false', '-1']]);
    const videosPanel = section.querySelector('#movieMediaPanel-videos');
    const framesPanel = section.querySelector('#movieMediaPanel-frames');
    assert.equal(videosPanel.getAttribute('role'), 'tabpanel');
    assert.equal(videosPanel.getAttribute('aria-labelledby'), 'movieMediaTab-videos');
    assert.equal(videosPanel.hidden, false, 'trailers are open by default');
    assert.equal(framesPanel.hidden, true);

    const feature = section.querySelector('.md-media-feature');
    assert.equal(feature.dataset.videoKey, 'main', 'rankVideos picks the official trailer');
    assert.equal(feature.querySelector('.md-media-feature-title').textContent, 'Официальный трейлер');
    assert.equal(feature.querySelector('.md-media-feature-meta').textContent, 'Трейлер · Официальный');
    assert(feature.querySelector('.md-media-play svg[data-icon="PLAY"]'));
    const featureImg = feature.querySelector('img.md-media-img.md-rail-img');
    assert.equal(featureImg.getAttribute('src'), 'https://i.ytimg.com/vi/main/maxresdefault.jpg');
    assert.equal(featureImg.getAttribute('data-media-fallbacks'), 'https://i.ytimg.com/vi/main/hqdefault.jpg');

    const listed = [...section.querySelectorAll('.md-media-video')];
    assert.equal(listed.length, 6, 'every other video is listed beside the trailer');
    assert.deepEqual(listed.slice(0, 5).map(item => item.dataset.videoKey), ['teaser', 'clip1', 'f1', 'f2', 'f3']);
    assert.equal(section.querySelector('.md-media-side-head').textContent.replace(/\s+/g, ' ').trim(), 'Все видео 7', 'the list heading counts every video');
    assert.equal(section.querySelector('.md-media-list').getAttribute('aria-label'), 'Все видео: 7');
    // The section sits inside .movie-detail-description, whose `p` rule adds a 32px margin.
    assert.equal(section.querySelector('p'), null, 'no <p> inside the section');
    assert(!listed.some(item => item.dataset.videoKey === 'main'), 'the main trailer is not listed again');
    assert.equal(listed[0].querySelector('.md-media-video-meta').textContent, 'Тизер · Официальный');
    assert.equal(listed[0].querySelector('img').getAttribute('src'), 'https://i.ytimg.com/vi/teaser/mqdefault.jpg');

    // Mosaic: five tiles, the fifth carries «+13 все кадры», previews in tiles.
    const tiles = [...framesPanel.querySelectorAll('.md-media-frame')];
    assert.equal(framesPanel.querySelector('.md-media-mosaic').dataset.count, '5');
    assert.equal(tiles.length, 5);
    assert.equal(tiles[0].querySelector('img').getAttribute('src'), 'https://kp.example/preview-1.jpg');
    assert.equal(tiles[0].dataset.frameUrl, 'https://kp.example/original-1.jpg');
    assert.equal(tiles[0].getAttribute('aria-label'), 'Открыть кадр 1');
    assert.equal(tiles[4].querySelector('.md-media-more-count').textContent, '+13');
    assert.equal(tiles[4].querySelector('.md-media-more-label').textContent, 'все кадры');
    assert.equal(tiles[4].getAttribute('aria-label'), 'Все кадры, 18');
    assert.equal(tiles.filter(tile => tile.querySelector('.md-media-more')).length, 1);

    // Keyboard: → opens stills and moves focus; ← comes back.
    tabs[0].focus();
    tabs[0].dispatchEvent(new harness.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    assert.equal(tabs[1].getAttribute('tabindex'), '0');
    assert.equal(tabs[0].getAttribute('tabindex'), '-1');
    assert.equal(document.activeElement, tabs[1]);
    assert.equal(framesPanel.hidden, false);
    assert.equal(videosPanel.hidden, true);
    tabs[1].dispatchEvent(new harness.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    tabs[1].click();
    assert.equal(framesPanel.hidden, false, 'a click switches tabs too');

    // The lightbox gets every original, not only the five tiles.
    tiles[4].click();
    assert.equal(harness.lightboxCalls.length, 1);
    assert.equal(harness.lightboxCalls[0].urls.length, 18);
    assert.equal(harness.lightboxCalls[0].urls[17], 'https://kp.example/original-18.jpg');
    assert.equal(harness.lightboxCalls[0].index, 4);

    // Videos open the existing trailer dialog with the clicked button as the trigger.
    feature.click();
    listed[1].click();
    assert.deepEqual(harness.videoCalls.map(call => call.video.key), ['main', 'clip1']);
    assert.equal(harness.videoCalls[0].trigger, feature);
    assert.equal(harness.videoCalls[0].video.name, 'Официальный трейлер');

    // A remembered tab survives a re-render of the same film.
    const again = manager.renderMediaSection(movie);
    assert(again.includes('id="movieMediaTab-frames" data-media-tab="frames" aria-controls="movieMediaPanel-frames" aria-selected="true"'));
}

// 3. One kind only: no tabs at all; a single TMDB backdrop counts as a still.
{
    const { manager, document } = createHarness();
    const onlyFrames = manager.renderMediaSection({ kinopoiskId: 3, backdrop: 'https://image.tmdb.org/t/p/original/b.jpg' });
    const holder = document.createElement('div');
    holder.innerHTML = onlyFrames;
    assert.equal(holder.querySelector('[role="tablist"]'), null, 'one kind, no tabs');
    assert.equal(holder.querySelector('[role="tabpanel"]'), null);
    assert.equal(holder.querySelector('#movieMediaPanel-frames').hidden, false);
    assert.equal(holder.querySelector('.md-media-mosaic').dataset.count, '1');
    assert.equal(holder.querySelector('img').getAttribute('src'), 'https://image.tmdb.org/t/p/w780/b.jpg');
    assert.equal(holder.querySelector('.md-media-frame').dataset.frameUrl, 'https://image.tmdb.org/t/p/original/b.jpg');
    assert.equal(holder.querySelector('.md-media-more'), null);

    holder.innerHTML = manager.renderMediaSection({ kinopoiskId: 3, videos: [youtube('solo', 'Trailer')] });
    assert.equal(holder.querySelector('[role="tablist"]'), null);
    assert.equal(holder.querySelector('#movieMediaPanel-frames'), null);
    assert(holder.querySelector('.md-media-videos--single'), 'a lone trailer keeps the large column');
    assert.equal(holder.querySelector('.md-media-list'), null);

    // Exactly five stills: no «+N» tile.
    holder.innerHTML = manager.renderMediaSection({ kinopoiskId: 3, frames: frames(5) });
    assert.equal(holder.querySelectorAll('.md-media-frame').length, 5);
    assert.equal(holder.querySelector('.md-media-more'), null);

    // excludeKey leaves a video out of the list.
    holder.innerHTML = manager.renderMediaSection({ kinopoiskId: 3, videos: [youtube('a', 'Trailer', { official: true }), youtube('b', 'Clip'), youtube('c', 'Clip')] }, 'b');
    assert.deepEqual([...holder.querySelectorAll('.md-media-video')].map(item => item.dataset.videoKey), ['c']);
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
    const feature = section.querySelector('.md-media-feature');
    assert.equal(feature.dataset.videoUrl, scraped.videoUrl);
    assert.equal(feature.querySelector('.md-media-feature-title').textContent, 'Трейлер с Кинопоиска');
    assert.equal(feature.querySelector('.md-media-feature-meta').textContent, 'Видео · 2:10');
    assert.equal(feature.querySelector('img'), null, 'no picture: the neutral surface, no app icon');
    assert.equal(section.querySelectorAll('[role="tab"]').length, 2, 'tabs appear once both kinds exist');
    assert.equal(section.querySelector('#movieMediaPanel-videos').hidden, false);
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
    assert.equal(created.querySelector('.md-media-feature').dataset.videoKey, 'tmdb');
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
    const section = mount(harness, manager.renderMediaSection(movie));
    const img = section.querySelector('.md-media-feature img');
    img.dispatchEvent(new dom.window.Event('error'));
    assert.equal(img.getAttribute('src'), 'https://i.ytimg.com/vi/v1/hqdefault.jpg');
    assert.equal(img.hasAttribute('data-media-fallbacks'), false);
    img.dispatchEvent(new dom.window.Event('error'));
    assert.equal(section.querySelector('.md-media-feature img'), null, 'the broken picture goes');
    assert(section.querySelector('.md-media-feature .md-media-thumb'), 'the neutral surface stays');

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
    assert.deepEqual([...holder.querySelectorAll('[role="tab"]')].map(tab => tab.firstChild.textContent.trim()), ['Trailers', 'Stills']);
    assert.equal(holder.querySelector('.md-media-feature-meta').textContent, 'Trailer · Official');
}

// 8. Both locales define every media key.
{
    const localeSource = require('node:fs').readFileSync('src/shared/i18n/locales.js', 'utf8');
    const blocks = [...localeSource.matchAll(/^ {12}media: \{([\s\S]*?)^ {12}\},/gm)].map(match => match[1]);
    assert.equal(blocks.length, 2, 'movie_details.media exists in en and ru');
    const keys = block => [...block.matchAll(/^\s+(\w+):/gm)].map(match => match[1]).sort();
    assert.deepEqual(keys(blocks[0]), keys(blocks[1]));
    for (const key of ['title', 'tab_videos', 'tab_frames', 'play', 'official', 'open_frame', 'all_frames', 'all_frames_label', 'trailer', 'behind_the_scenes']) {
        assert(keys(blocks[0]).includes(key), `media.${key}`);
    }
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

// 11. Both panels share one cell, so switching tabs keeps the section's height.
{
    const { manager, document } = createHarness();
    const holder = document.getElementById('movieMediaHolder') || document.body;
    holder.innerHTML = manager.renderMediaSection({ kinopoiskId: 12, videos: [youtube('a1', 'Trailer')], frames: frames(6) });
    const stack = holder.querySelector('.md-media-stack');
    assert.ok(stack, 'the panels are wrapped in one stack');
    assert.deepEqual(Array.from(stack.children, panel => panel.id), ['movieMediaPanel-videos', 'movieMediaPanel-frames']);
    const css = require('node:fs').readFileSync('src/pages/movie-details/media-block.css', 'utf8');
    assert.match(css, /\.md-media-stack > \.md-media-panel\s*\{[^}]*grid-area:\s*1 \/ 1/);
    assert.match(css, /\.md-media-list\s*\{[^}]*overflow-y:\s*auto/, 'the video list scrolls inside the trailer height');
    assert.doesNotMatch(css, /scrollbar-(width|color)/, 'the shared scrollbar is not restyled');
    assert.match(css, /\.md-media-stack > \.md-media-panel\[hidden\]\s*\{[^}]*display:\s*block;[^}]*visibility:\s*hidden/, 'the closed panel keeps its size but cannot be seen or reached');
}

console.log('Movie Details «Видео и кадры»: tabs, trailer, list, mosaic, patches and fallbacks passed');
