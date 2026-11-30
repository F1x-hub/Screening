const assert = require('node:assert/strict');

// Same-name Kinopoisk titles: «Надежда» (Korea, 2026, 156 min) against «Надежда»
// (Turkey, 2025, 114 min) for TMDB's 호프. The search page facts settle it, and a
// person's own choice is saved and kept.

const { parseSearchResultFacts } = require('../content-scripts/kinopoisk-search-scraper.js');
const KinopoiskPersonHtmlService = require('../src/shared/services/KinopoiskPersonHtmlService.js');
const HomeMovieNavigationService = require('../src/pages/home/HomeMovieNavigationService.js');
const HomeMatchPicker = require('../src/pages/movie-details/HomeMatchPicker.js');

(async () => {
    // The search result line, as Kinopoisk renders it.
    const fakeRoot = (secondary, info) => ({
        querySelectorAll: selector => selector.includes('secondaryText')
            ? [{ textContent: secondary }]
            : [{ textContent: info }, { textContent: 'В ролях: Хван Джон-мин, Чо Ин-сон' }]
    });
    assert.deepEqual(parseSearchResultFacts(fakeRoot(', 2026, 2 ч 36 мин', 'Корея Южная • фантастика  Режиссёр: На Хон-джин')), {
        countries: ['Корея Южная'],
        director: 'На Хон-джин',
        runtimeMinutes: 156
    });
    assert.deepEqual(parseSearchResultFacts(fakeRoot('2020', 'Россия, Франция • драма  Режиссёр: Елена Хазанова')), {
        countries: ['Россия', 'Франция'],
        director: 'Елена Хазанова'
    });
    assert.equal(parseSearchResultFacts(fakeRoot(', 2025, 13 мин', 'Бельгия • короткометражка')).runtimeMinutes, 13);

    const korean = { id: 5230825, type: 'film', title: 'Надежда', originalTitle: 'Hopeu', year: 2026, countries: ['Корея Южная'], runtimeMinutes: 156 };
    const turkish = { id: 10058320, type: 'film', title: 'Надежда', originalTitle: 'Bi Umut', year: 2025, countries: ['Турция'], runtimeMinutes: 114 };
    const russianSeries = { id: 1259190, type: 'series', title: 'Надежда', year: 2020, countries: ['Россия'] };
    const strip = ({ countries, runtimeMinutes, ...rest }) => rest;

    const html = new KinopoiskPersonHtmlService({ kinopoiskService: {} });
    assert.equal(html.pickByIdentityFacts([korean, turkish], { countries: ['KR'], runtime: 156 }).id, korean.id);
    assert.equal(html.pickByIdentityFacts([korean, turkish], { countries: ['KR'] }).id, korean.id, 'The country alone settles it');
    assert.equal(html.pickByIdentityFacts([korean, turkish], { runtime: 115 }).id, turkish.id, 'The running time alone settles it');
    assert.equal(html.pickByIdentityFacts([korean, turkish], { countries: ['KR'], runtime: 100 }), null, 'A fact that disagrees rules the title out');
    assert.equal(html.pickByIdentityFacts([korean, { ...korean, id: 1 }], { countries: ['KR'] }), null, 'Two that agree are still a guess');
    assert.equal(html.pickByIdentityFacts([korean, turkish], { countries: [] }), null);
    assert.ok(KinopoiskPersonHtmlService.countryNames('US').includes('сша'));
    assert.ok(KinopoiskPersonHtmlService.countryNames('KR').includes('корея южная'));

    // The quick search has no facts: one detailed page load settles the tie.
    const calls = [];
    const kinopoiskService = {
        async scrapeSearchResultsOffscreen(query, options) {
            calls.push(options);
            const items = options.skipGraphql ? [korean, russianSeries, turkish] : [korean, russianSeries, turkish].map(strip);
            return options.returnDiagnostics ? { items, failureReason: null } : items;
        }
    };
    const search = new KinopoiskPersonHtmlService({ kinopoiskService });
    const base = { allowYearTolerance: true, maxYearDelta: 1, mediaType: 'movie', requireVerifiedIdentity: true, reportFailure: true };
    assert.equal(await search.findMovieByTitle(['Надежда', '호프'], 2026, base), null, 'Without facts nothing is guessed');
    assert.equal(calls.length, 1);

    let factsAsked = 0;
    const resolved = await search.findMovieByTitle(['Надежда', '호프'], 2026, {
        ...base,
        factsKey: 'movie:1058424',
        identityFacts: async () => {
            factsAsked += 1;
            return { countries: ['KR'], runtime: 156 };
        }
    });
    assert.equal(resolved.kinopoiskId, korean.id);
    assert.equal(factsAsked, 1);
    assert.equal(calls.at(-1).skipGraphql, true, 'The detailed page is read without GraphQL');

    // A single match needs no facts and no second page.
    const single = new KinopoiskPersonHtmlService({ kinopoiskService: {
        async scrapeSearchResultsOffscreen() { return { items: [strip(korean)], failureReason: null }; }
    } });
    const singleResult = await single.findMovieByTitle(['Надежда'], 2026, {
        ...base,
        identityFacts: async () => { throw new Error('not needed'); }
    });
    assert.equal(singleResult.kinopoiskId, korean.id);

    // Navigation passes TMDB's facts and resolves the card.
    const store = {};
    globalThis.chrome = {
        storage: {
            local: {
                get(keys, callback) { callback(Object.fromEntries(keys.map(key => [key, store[key]]))); },
                set(values, callback) { Object.assign(store, values); callback?.(); }
            }
        }
    };
    const navigation = new HomeMovieNavigationService({
        htmlSearchService: new KinopoiskPersonHtmlService({ kinopoiskService }),
        tmdbService: { getIdentityFacts: async () => ({ countries: ['KR'], runtime: 156 }) }
    });
    const card = { tmdbId: 1058424, name: 'Надежда', alternativeName: '호프', year: 2026, mediaType: 'movie' };
    assert.equal((await navigation.resolve(card)).kinopoiskId, korean.id);

    // A person's choice is saved, opens without a title check and outlives searches.
    const otherCard = { tmdbId: 77, name: 'Другое имя', year: 1999, mediaType: 'movie' };
    assert.equal(await navigation.rememberChoice(otherCard, turkish), turkish.id);
    assert.equal(await navigation.findKnownMapping(otherCard), turkish.id);
    await navigation._writeNegative({}, 'movie:77');
    assert.equal(await navigation.findKnownMapping(otherCard), turkish.id, 'A negative never replaces a choice');

    // A choice resets the card's old «no rating» record; a found rating is kept otherwise.
    store.movie_card_ratings_v4 = {
        'tmdb:movie:77': { kpRating: 0, status: 'no-ratings' },
        'tmdb:tv:60761': { kpRating: 7.4, status: 'resolved' },
        'tmdb:tv:5': { kpRating: 0, status: 'no-ratings' }
    };
    await navigation.rememberChoice(otherCard, turkish);
    assert.equal(store.movie_card_ratings_v4['tmdb:movie:77'], undefined);
    assert.equal(await navigation.forgetCardRatings({ tmdbId: 60761, mediaType: 'tv' }), false, 'A rated card keeps its record');
    assert.ok(store.movie_card_ratings_v4['tmdb:tv:60761']);
    assert.equal(await navigation.forgetCardRatings({ tmdbId: 5, mediaType: 'tv' }), true);
    // The chosen title reaches the enrichment as the person's own answer.
    const chosen = await navigation.resolve(otherCard);
    assert.equal(chosen.userChosen, true);
    assert.equal(chosen.kinopoiskId, turkish.id);

    // A Kinopoisk title with votes and no rating is «forming»; without votes it has no rating.
    const MovieRatingsEnrichmentService = require('../src/shared/services/MovieRatingsEnrichmentService.js');
    const enrichment = new MovieRatingsEnrichmentService({ storage: null });
    const candidateFor = votes => ({ kpId: 15398783, kpVotes: votes, item: { tmdbId: 326247, name: 'Ночь дурака', year: 2026, mediaType: 'tv' } });
    assert.equal(enrichment.createRecord(candidateFor(39), { kpId: 15398783, kpRating: 0, imdbRating: 8.2, kpState: 'unavailable' }).kpState, 'forming');
    assert.equal(enrichment.createRecord(candidateFor(0), { kpId: 15398783, kpRating: 0, kpState: 'unavailable' }).kpState, 'unavailable');
    assert.equal(enrichment.createRecord(candidateFor(39), { kpId: 15398783, kpRating: 0, kpState: 'pending' }).kpState, 'pending');
    assert.equal(enrichment.createRecord(candidateFor(900), { kpId: 15398783, kpRating: 7.1 }).kpState, 'available');

    // Search result posters: the page's own; the picker falls back to Kinopoisk's by ID.
    const { searchResultPosterUrl } = require('../content-scripts/kinopoisk-search-scraper.js');
    const withImage = { querySelector: () => ({ getAttribute: name => (name === 'srcset'
        ? '//cdn.example/get-kinopoisk-image/1/a/72x108 1x, //cdn.example/get-kinopoisk-image/1/a/136x204 2x'
        : null) }) };
    assert.equal(searchResultPosterUrl(withImage), 'https://cdn.example/get-kinopoisk-image/1/a/136x204');
    assert.equal(searchResultPosterUrl({ querySelector: () => null }), '', 'No picture yet: the reader falls back by ID');
    const placeholder = { querySelector: () => ({ getAttribute: name => (name === 'src' ? 'data:image/gif;base64,R0lGOD' : null) }) };
    assert.equal(searchResultPosterUrl(placeholder), '', 'A placeholder is no poster');
    assert.deepEqual(HomeMatchPicker.posterFallbacks(840074), [
        'https://st.kp.yandex.net/images/film_iphone/iphone360_840074.jpg',
        'https://st.kp.yandex.net/images/film_big/840074.jpg'
    ]);

    // The picker lists the same name and the nearest year first.
    const ordered = HomeMatchPicker.orderCandidates([
        { id: 333, type: 'film', title: 'Звёздные войны: Эпизод 4 – Новая надежда', year: 1977 },
        turkish,
        korean
    ], { title: 'Надежда', year: 2026 });
    assert.deepEqual(ordered.map(item => item.id), [korean.id, turkish.id, 333]);
    assert.equal(HomeMatchPicker.formatRuntime(156), '2 ч 36 мин');
    assert.equal(HomeMatchPicker.formatRuntime(45), '45 мин');
    assert.equal(HomeMatchPicker.formatRuntime(120), '2 ч');

    console.log('Home same-name Kinopoisk matching and manual choice tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
