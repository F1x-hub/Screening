'use strict';
// Sources of «Видео и кадры»: TMDB asks for videos in every useful language and keeps
// backdrops without lettering as stills; Kinopoisk keeps its YouTube trailers and asks
// for a larger page of stills.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function load(file, extra = {}) {
    const context = vm.createContext({ console, URL, URLSearchParams, Date, Math, JSON, Promise, setTimeout, clearTimeout, ...extra });
    context.window = context;
    context.self = context;
    vm.runInContext(fs.readFileSync(file, 'utf8'), context);
    return context;
}

// 1. TMDB: include_video_language and stills.
{
    const { TMDBService } = load('src/shared/services/TMDBService.js');
    assert.equal(TMDBService.videoLanguages('ru-RU'), 'ru,en,null');
    assert.equal(TMDBService.videoLanguages('en-US'), 'en,null');
    const service = Object.create(TMDBService.prototype);
    const stills = service.normalizeStills({
        backdrops: [
            { file_path: '/titled.jpg', iso_639_1: 'en', vote_average: 9 },
            { file_path: '/low.jpg', iso_639_1: null, vote_average: 4 },
            { file_path: '/high.jpg', iso_639_1: null, vote_average: 6 },
            { iso_639_1: null }
        ]
    });
    assert.deepEqual(JSON.parse(JSON.stringify(stills)), [
        { url: 'https://image.tmdb.org/t/p/original/high.jpg', previewUrl: 'https://image.tmdb.org/t/p/w780/high.jpg', source: 'tmdb' },
        { url: 'https://image.tmdb.org/t/p/original/low.jpg', previewUrl: 'https://image.tmdb.org/t/p/w780/low.jpg', source: 'tmdb' }
    ], 'only backdrops without lettering, best rated first');
    const source = fs.readFileSync('src/shared/services/TMDBService.js', 'utf8');
    assert.equal((source.match(/params\.set\('include_video_language', TMDBService\.videoLanguages\(language\)\)/g) || []).length, 2, 'movie and TV details ask for every language');
    assert.equal((source.match(/stills: this\.normalizeStills\((movie|tv)\.images\)/g) || []).length, 2);
}

// 2. Kinopoisk: YouTube trailers only, deduplicated; stills page size.
{
    const { KinopoiskService } = load('src/shared/services/KinopoiskService.js', { KINOPOISK_CONFIG: { BASE_URL: 'https://kp.example' } });
    const trailers = KinopoiskService.normalizeTrailers([
        { url: 'https://www.youtube.com/embed/aBcDeFgHiJk', name: 'Трейлер (дубляж)' },
        { url: 'https://youtu.be/aBcDeFgHiJk', name: 'dup' },
        { url: 'https://widgets.kinopoisk.ru/discovery/trailer/1', name: 'not YouTube' },
        { url: 'https://www.youtube.com/watch?v=ZyXwVuTsRqP' }
    ]);
    assert.deepEqual(Array.from(trailers, t => [t.key, t.name, t.provider]), [
        ['aBcDeFgHiJk', 'Трейлер (дубляж)', 'YouTube'],
        ['ZyXwVuTsRqP', '', 'YouTube']
    ], 'a trailer without a name is named by the page, in its language');
    assert.equal(KinopoiskService.normalizeTrailers(undefined).length, 0);

    const service = Object.create(KinopoiskService.prototype);
    service.baseUrl = 'https://kp.example';
    const urls = [];
    service._fetchWithRotation = async url => { urls.push(url); return { ok: true, json: async () => ({ docs: [] }) }; };
    (async () => {
        await service.getMovieImages(1);
        await service.getMovieImages(1, { limit: 60 });
        await service.getMovieImages(1, { limit: 9999 });
        assert.deepEqual(urls, [
            'https://kp.example/image?movieId=1&type=still&limit=10',
            'https://kp.example/image?movieId=1&type=still&limit=60',
            'https://kp.example/image?movieId=1&type=still&limit=250'
        ]);
        console.log('Movie media sources: TMDB videos and stills, Kinopoisk trailers and stills passed');
    })().catch(error => { console.error(error); process.exitCode = 1; });
}
