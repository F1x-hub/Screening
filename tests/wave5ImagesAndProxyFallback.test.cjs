const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const Utils = require('../src/shared/utils/Utils.js');
const { PosterUrl } = require('../src/shared/utils/PosterUrl.js');

test('Utils image helpers normalize Yandex CDN, build bounded TMDB proxy URLs, and manage direct-block circuit breaker', () => {
    Utils.noteTmdbImageDirectSuccess();

    assert.equal(
        Utils.normalizeYandexCdnUrl('https://cdnrrviubnyuntopbez5.svc.cdn.yandex.net/get-kinopoisk-image/4483445/abc/600x900'),
        'https://avatars.mds.yandex.net/get-kinopoisk-image/4483445/abc/600x900'
    );
    assert.equal(
        Utils.normalizeYandexCdnUrl('https://image.tmdb.org/t/p/w500/poster123.jpg'),
        'https://image.tmdb.org/t/p/w500/poster123.jpg'
    );

    assert.equal(
        Utils.toTmdbImageProxyUrl('https://image.tmdb.org/t/p/original/heroBg1234.jpg?mr_retry=1'),
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Fw1280%2FheroBg1234.jpg'
    );
    assert.equal(
        Utils.toTmdbImageProxyUrl('https://image.tmdb.org/t/p/w185/studioLogo99.png'),
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Fw185%2FstudioLogo99.png'
    );
    const portrait = Utils.toTmdbImageProxyUrl('https://image.tmdb.org/t/p/h632/person123.jpg');
    assert.match(portrait, /\?path=%2Fh632%2Fperson123\.jpg$/, 'portraits of people');
    assert.equal(PosterUrl.safe(portrait), portrait);
    assert.equal(Utils.toTmdbImageProxyUrl('https://evil.example/t/p/w500/a.jpg'), '');
    assert.equal(Utils.toTmdbImageProxyUrl('https://image.tmdb.org/t/p/w500/bad.svg'), '');

    // Direct URL preserved until 2 direct failures trip circuit breaker
    assert.equal(Utils.isTmdbImageDirectBlocked(), false);
    assert.equal(
        Utils.resolveTmdbImageUrl('https://image.tmdb.org/t/p/w500/poster123.jpg'),
        'https://image.tmdb.org/t/p/w500/poster123.jpg'
    );
    Utils.noteTmdbImageDirectFailure();
    assert.equal(Utils.isTmdbImageDirectBlocked(), false, 'single transient error does not trip circuit breaker');
    Utils.noteTmdbImageDirectFailure();
    assert.equal(Utils.isTmdbImageDirectBlocked(), true, 'two direct failures trip circuit breaker');
    assert.equal(
        Utils.resolveTmdbImageUrl('https://image.tmdb.org/t/p/w500/poster123.jpg'),
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Fw500%2Fposter123.jpg'
    );

    Utils.noteTmdbImageDirectSuccess();
    assert.equal(Utils.isTmdbImageDirectBlocked(), false);
});

test('Utils.pictureAt asks for a picture as wide as its place, never for a larger one', () => {
    Utils.noteTmdbImageDirectSuccess();
    const kinopoisk = size => `https://avatars.mds.yandex.net/get-kinopoisk-image/1629390/abc/${size}`;
    const tmdb = size => `https://image.tmdb.org/t/p/${size}/poster1.jpg`;
    const at = (density, url, width) => {
        globalThis.devicePixelRatio = density;
        try { return Utils.pictureAt(url, width); } finally { delete globalThis.devicePixelRatio; }
    };

    for (const saved of ['orig', 'x1000', '1000x1500', '600x900', '400x600']) assert.equal(at(1, kinopoisk(saved), 240), kinopoisk('300x450'), saved);
    assert.equal(at(1, 'https://cdnrrviubnyuntopbez5.svc.cdn.yandex.net/get-kinopoisk-image/1629390/abc/600x900', 48), kinopoisk('60x90'));
    assert.equal(at(1.25, kinopoisk('600x900'), 240), kinopoisk('300x450'));
    assert.equal(at(1.5, kinopoisk('600x900'), 240), kinopoisk('400x600'));
    assert.equal(at(3, kinopoisk('600x900'), 240), kinopoisk('600x900'), 'sharp enough at twice the width');
    assert.equal(at(1, kinopoisk('300x450'), 520), kinopoisk('300x450'), 'nothing larger than saved');
    assert.equal(at(1, kinopoisk('1344x756'), 240), kinopoisk('1344x756'), 'a frame is not a poster');

    assert.equal(at(1, tmdb('original'), 240), tmdb('w342'));
    assert.equal(at(1, tmdb('w500'), 44), tmdb('w92'));
    assert.equal(at(1.5, tmdb('w500'), 240), tmdb('w342'));
    assert.equal(at(1, tmdb('w185'), 240), tmdb('w185'));
    assert.equal(at(1, tmdb('h632'), 240), tmdb('h632'), 'portraits are sized by height');
    assert.equal(at(1, 'https://example.test/p.jpg', 44), 'https://example.test/p.jpg');
    assert.equal(at(1, undefined, 44), '');

    // While TMDB is out of reach the smaller picture comes through the proxy.
    Utils.noteTmdbImageDirectFailure();
    Utils.noteTmdbImageDirectFailure();
    assert.match(at(1, tmdb('w500'), 44), /tmdbImageProxy\?path=%2Fw92%2Fposter1\.jpg$/);
    Utils.noteTmdbImageDirectSuccess();
});

test('Utils.tryRecoverImageError prefers Yandex normalization and KP fallback before TMDB proxy and avoids loops', () => {
    Utils.noteTmdbImageDirectSuccess();
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const doc = dom.window.document;

    // 1. Ephemeral Yandex CDN -> avatars.mds.yandex.net
    const yandexImg = doc.createElement('img');
    yandexImg.src = 'https://cdnrrviubnyuntopbez5.svc.cdn.yandex.net/get-kinopoisk-image/1/id/600x900';
    assert.equal(Utils.tryRecoverImageError(yandexImg), true);
    assert.equal(yandexImg.src, 'https://avatars.mds.yandex.net/get-kinopoisk-image/1/id/600x900');
    assert.equal(Utils.tryRecoverImageError(yandexImg), false, 'does not loop on second error');

    // 2. TMDB with KP data-fallback-src uses KP first (zero proxy load)
    const kpBacked = doc.createElement('img');
    kpBacked.src = 'https://image.tmdb.org/t/p/w1280/backdrop999.jpg';
    kpBacked.dataset.fallbackSrc = 'https://avatars.mds.yandex.net/get-kinopoisk-image/2/kpbg/orig';
    assert.equal(Utils.tryRecoverImageError(kpBacked), true);
    assert.equal(kpBacked.src, 'https://avatars.mds.yandex.net/get-kinopoisk-image/2/kpbg/orig');
    assert.equal(Utils.tryRecoverImageError(kpBacked), false);

    // 3. TMDB without KP fallback switches to tmdbImageProxy once
    const tmdbOnly = doc.createElement('img');
    tmdbOnly.src = 'https://image.tmdb.org/t/p/w500/poster7777.jpg';
    assert.equal(Utils.tryRecoverImageError(tmdbOnly), true);
    assert.equal(
        tmdbOnly.src,
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Fw500%2Fposter7777.jpg'
    );
    assert.equal(Utils.tryRecoverImageError(tmdbOnly), false, 'does not retry after proxy already failed');

    // 4. The next picture in the same element (the photo viewer) has its own way to the proxy
    tmdbOnly.src = 'https://image.tmdb.org/t/p/original/photo8888.jpg';
    assert.equal(Utils.tryRecoverImageError(tmdbOnly), true);
    assert.match(tmdbOnly.src, /tmdbImageProxy\?path=%2Fw1280%2Fphoto8888\.jpg$/);
    tmdbOnly.src = 'https://image.tmdb.org/t/p/original/photo8888.jpg';
    assert.equal(Utils.tryRecoverImageError(tmdbOnly), false, 'the same picture is not sent round again');

    Utils.noteTmdbImageDirectSuccess();
    dom.window.close();
});

test('PosterUrl.safe accepts strictly validated tmdbImageProxy URLs and rejects unsafe proxy paths', () => {
    const ok = 'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Fw500%2Fposter1234.jpg';
    assert.equal(PosterUrl.safe(ok), ok);

    for (const bad of [
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbProxy?url=https://api.themoviedb.org/3/movie/1',
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Foriginal%2Fposter1234.jpg',
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Fw500%2Fbad.svg',
        'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2F..%2Fsecret.jpg'
    ]) {
        assert.equal(PosterUrl.safe(bad), '', `PosterUrl must reject: ${bad}`);
    }
});

test('MovieCard emits decoding="async", data-fallback-src, and resolves blocked TMDB posters via proxy', () => {
    Utils.noteTmdbImageDirectSuccess();
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const prevDoc = global.document;
    const prevWin = global.window;
    const prevUtils = global.Utils;
    const prevChrome = global.chrome;
    try {
        global.document = dom.window.document;
        global.window = { i18n: { currentLocale: 'ru', get: k => k }, location: { href: '' } };
        global.Utils = Utils;
        global.chrome = { runtime: { getURL: p => `chrome-extension://test/${p}` } };
        const { MovieCard } = require('../src/shared/components/MovieCard.js');

        const card = MovieCard.create({
            movie: {
                kinopoiskId: 123,
                name: 'Test Film',
                posterUrl: 'https://image.tmdb.org/t/p/w500/poster1234.jpg',
                posterFallbackUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/1/kp/600x900'
            }
        });
        const img = card.querySelector('.mc-poster');
        assert.equal(img.getAttribute('decoding'), 'async', 'decoding="async" must always be set');
        assert.equal(img.getAttribute('data-fallback-src'), 'https://avatars.mds.yandex.net/get-kinopoisk-image/1/kp/300x450');

        // Trip direct block and verify next card renders proxy URL directly
        Utils.noteTmdbImageDirectFailure();
        Utils.noteTmdbImageDirectFailure();
        const blockedCard = MovieCard.create({
            movie: { kinopoiskId: 124, name: 'Blocked', posterUrl: 'https://image.tmdb.org/t/p/w500/poster5678.jpg' }
        });
        assert.equal(
            blockedCard.querySelector('.mc-poster').getAttribute('src'),
            'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy?path=%2Fw342%2Fposter5678.jpg'
        );
    } finally {
        Utils.noteTmdbImageDirectSuccess();
        global.document = prevDoc;
        global.window = prevWin;
        global.Utils = prevUtils;
        global.chrome = prevChrome;
        dom.window.close();
    }
});

test('No empty <img src=""> attributes remain in src/', () => {
    const violations = [];
    const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.(html|js)$/.test(entry.name)) {
                const text = fs.readFileSync(full, 'utf8');
                if (/<img[^>]*\bsrc=""/i.test(text)) {
                    violations.push(path.relative(root, full));
                }
            }
        }
    };
    walk(path.join(root, 'src'));
    assert.deepEqual(violations, [], `Found empty <img src=""> in: ${violations.join(', ')}`);
});
