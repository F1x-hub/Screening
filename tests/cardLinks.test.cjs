// Film cards are links with an address of their own, so the browser opens them in this tab or a new one.
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://extension.test/' });
global.window = dom.window;
global.document = dom.window.document;
global.chrome = { runtime: { getURL: path => `https://extension.test/${path}` } };
window.i18n = { currentLocale: 'ru', get: key => key };
global.Utils = require('../src/shared/utils/Utils.js');
const { MovieCard } = require('../src/shared/components/MovieCard.js');

const address = url => {
    const { pathname, searchParams } = new URL(url);
    return { page: pathname.split('/').at(-1), ...Object.fromEntries(searchParams) };
};
const links = card => [...card.querySelectorAll('a[data-action="view-details"]')].map(link => link.getAttribute('href'));

// A film Kinopoisk knows opens by its number alone.
assert.deepEqual(address(Utils.filmUrl({ movieId: 101, tmdbId: 7, title: 'Film', year: 2020 })), { page: 'movie-details.html', movieId: '101' });
assert.equal(Utils.filmUrl({ title: 'Film' }), '', 'a film without a number has no address');
assert.equal(Utils.profileUrl(''), '');
assert.deepEqual(address(Utils.profileUrl('a b')), { page: 'profile.html', userId: 'a b' });

const film = { tmdbId: 7, isTmdbOnly: true, name: 'Дюна & Ко', alternativeName: 'Dune', searchTitle: 'Дюна', year: 2021, mediaType: 'tv' };
const search = {
    page: 'movie-details.html', resolveTmdbId: '7', source: 'home-tmdb-only',
    title: 'Дюна & Ко', originalTitle: 'Dune', searchTitle: 'Дюна', year: '2021', mediaType: 'tv'
};
for (const variant of ['standard', 'search']) {
    const card = MovieCard.create({ movie: film }, { variant });
    assert.equal(links(card).length, 2);
    for (const href of links(card)) assert.deepEqual(address(href), search, 'a film known only from TMDB opens the page that looks for it');

    // Its number was learned later: the film opens at once, as the page itself would write the address.
    MovieCard.setMovieId(card, 101);
    assert.equal(card.dataset.movieId, '101');
    const { resolveTmdbId, ...about } = search;
    for (const href of links(card)) assert.deepEqual(address(href), { ...about, movieId: '101', tmdbId: resolveTmdbId });

    const known = MovieCard.create({ movie: { kinopoiskId: 101, name: 'Film' } }, { variant });
    assert.deepEqual(links(known).map(address), Array(2).fill({ page: 'movie-details.html', movieId: '101' }));
    const loading = MovieCard.create({ movie: { name: 'Loading...' } }, { variant });
    assert.deepEqual(links(loading), [null, null], 'a card that is still loading leads nowhere');
}

console.log('Card link tests passed');
