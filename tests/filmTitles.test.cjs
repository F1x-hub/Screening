'use strict';
// One rule for the title of a film: `Utils.filmTitles` picks it by the language of the interface, and lists that TMDB
// gives ask in that language, with the Russian names beside it for the search on Kinopoisk.
const assert = require('node:assert/strict');
const Utils = require('../src/shared/utils/Utils.js');

const inLanguage = (language, work) => {
    globalThis.i18n = { currentLocale: language, localeTag: language === 'en' ? 'en-US' : 'ru-RU' };
    return work();
};
const both = film => ['ru', 'en'].map(language => inLanguage(language, () => {
    const { title, other } = Utils.filmTitles(film);
    return [title, other];
}));

(async () => {
    // A film of Kinopoisk: Russian name, original name and, when it is known, the English one.
    assert.deepEqual(both({ name: 'Дюна', alternativeName: 'Dune' }), [['Дюна', 'Dune'], ['Dune', 'Дюна']]);
    assert.deepEqual(both({ name: 'Жизнь прекрасна', alternativeName: 'La vita è bella', enName: 'Life Is Beautiful' }),
        [['Жизнь прекрасна', 'La vita è bella'], ['Life Is Beautiful', 'Жизнь прекрасна']]);
    assert.deepEqual(both({ name: 'Паразиты', alternativeName: '기생충', enName: 'Parasite' }), [['Паразиты', '기생충'], ['Parasite', 'Паразиты']]);
    assert.deepEqual(both({ name: 'Паразиты', alternativeName: '기생충' }), [['Паразиты', '기생충'], ['Паразиты', '기생충']],
        'a name nobody here can read does not become the title');
    assert.deepEqual(both({ name: 'Брат 2' }), [['Брат 2', ''], ['Брат 2', '']]);
    assert.deepEqual(both({ name: 'Девять', alternativeName: '9' }), [['Девять', '9'], ['9', 'Девять']], 'digits are read in both languages');
    assert.deepEqual(both({ name: '', alternativeName: 'Dune' }), [['Dune', ''], ['Dune', '']]);
    assert.deepEqual(both(null), [['', ''], ['', '']]);
    assert.deepEqual(both({ name: ' ', alternativeName: null }), [['', ''], ['', '']]);

    // TMDB names its own film in the language it was asked in.
    const own = { name: 'The Boat', alternativeName: 'Das Boot', englishTitle: 'Das Boot', isTmdbOnly: true };
    assert.deepEqual(inLanguage('en', () => Utils.filmTitles(own)), { title: 'The Boat', other: 'Das Boot' });

    // A bookmark holds the title of the card it was made from: an English one, when the interface was English then.
    const bookmark = { movieTitle: 'The Island', movieTitleRu: 'Остров', movieTitleOriginal: '섬' };
    assert.deepEqual(both(bookmark), [['Остров', '섬'], ['The Island', 'Остров']]);
    assert.deepEqual(both({ movieTitle: 'The Island', name: 'Остров', alternativeName: '섬' }), [['Остров', '섬'], ['The Island', 'Остров']],
        'an older bookmark takes the Russian name from the film');

    // A new bookmark keeps both names of a film pressed in an English list.
    const FavoriteService = require('../src/shared/services/FavoriteService.js');
    const { filmFields } = FavoriteService.FavoriteService || FavoriteService;
    const fields = filmFields({ name: 'The Island', searchTitle: 'Остров', alternativeName: '섬' });
    assert.deepEqual([fields.movieTitle, fields.movieTitleRu, fields.movieTitleOriginal], ['The Island', 'Остров', '섬']);

    // TMDB's lists.
    globalThis.TMDB_CONFIG = { BASE_URL: 'https://tmdb.test/3', DEFAULT_LANGUAGE: 'ru-RU', API_KEYS: ['k'], API_KEY: 'k', rotateKey() {} };
    const TMDBService = require('../src/shared/services/TMDBService.js');
    const film = { id: 7, original_title: '섬', release_date: '2020-01-01', poster_path: '/p.jpg', original_language: 'ko' };
    let asked = [];
    let isRussianDown = false;
    const service = new TMDBService();
    service._fetchWithRotation = async url => {
        const language = new URL(url).searchParams.get('language');
        asked.push(language);
        if (isRussianDown && language === 'ru-RU') throw new Error('offline');
        return { ok: true, json: async () => ({ page: 1, total_pages: 1, total_results: 1, results: [{ ...film, title: language === 'ru-RU' ? 'Остров' : 'The Island' }] }) };
    };
    const names = items => items.map(({ name, alternativeName, searchTitle }) => [name, alternativeName, searchTitle]);
    const catalogue = async language => {
        asked = [];
        return names((await inLanguage(language, () => service.getCatalogPage({ category: 'films', pageSize: 12 }))).items);
    };
    const studio = async language => {
        asked = [];
        return names((await inLanguage(language, () => service.getCompanyTitlesPage({ companyId: 41 }))).items);
    };
    for (const list of [catalogue, studio]) {
        assert.deepEqual(await list('ru'), [['Остров', '섬', undefined]]);
        assert.deepEqual(asked, ['ru-RU'], 'the Russian interface needs one answer');
        assert.deepEqual(await list('en'), [['The Island', '섬', 'Остров']]);
        assert.deepEqual(asked, ['en-US', 'ru-RU']);
    }
    isRussianDown = true;
    assert.deepEqual(await studio('en'), [['The Island', '섬', undefined]], 'the list does not depend on the second answer');

    // The pages the catalogue keeps for twenty minutes are of one language.
    const CatalogService = require('../src/shared/services/CatalogService.js');
    const pages = new (CatalogService.CatalogService || CatalogService)({ tmdbService: service, storage: {} });
    const key = language => inLanguage(language, () => pages.buildPageKey('films', { page: 1, pageSize: 24, sort: 'popularity.desc' }));
    assert.equal(key('ru'), 'catalog_page_v4_films_1_24_popularity.desc_____');
    assert.notEqual(key('en'), key('ru'));
    console.log('Film titles tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
