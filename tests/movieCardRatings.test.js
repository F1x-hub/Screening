const assert = require('node:assert/strict');

class MockElement {
    constructor() {
        this.dataset = {};
        this.style = {};
        this.className = '';
        this.innerHTML = '';
    }

    querySelector() { return null; }
    querySelectorAll() { return []; }
    addEventListener() {}
}

global.document = {
    createElement: () => new MockElement()
};
global.window = {
    i18n: {
        currentLocale: 'ru',
        get: key => key
    }
};
global.chrome = {
    runtime: {
        getURL: path => `chrome-extension://test/${path}`
    }
};

const { MovieCard } = require('../src/shared/components/MovieCard.js');

function createSearchCard(movie) {
    return MovieCard.create({ movie }, {
        variant: 'search',
        showThreeDotMenu: false,
        showDescription: false,
        showUserRating: false
    });
}

const tmdbOnlyCard = createSearchCard({
    tmdbId: 100,
    isTmdbOnly: true,
    // The title must not contain "TMDB" itself, or the check below would
    // match the title instead of a leaked TMDB rating badge.
    name: 'Unmapped title',
    tmdbRating: 8.1
});
assert.doesNotMatch(tmdbOnlyCard.innerHTML, /TMDB/);
assert.doesNotMatch(tmdbOnlyCard.innerHTML, /8\.1/, 'TMDB score is never shown as a provider rating');
assert.doesNotMatch(tmdbOnlyCard.innerHTML, /mc-badge-kp/);

const providerCard = createSearchCard({
    kinopoiskId: 200,
    name: 'Mapped title',
    kpRating: 7.6,
    imdbRating: 8.2
});
assert.match(providerCard.innerHTML, />КП<\/span><span>7\.6<\/span>/);
assert.match(providerCard.innerHTML, />IMDb<\/span><span>8\.2<\/span>/);
assert.doesNotMatch(providerCard.innerHTML, /mc-badge-tmdb/);

assert.match(providerCard.className, /movie-card-component/, 'MovieCard must expose the canonical root class');

const originalEscapeHtml = MovieCard.escapeHtml;
MovieCard.escapeHtml = value => String(value ?? '');
try {
    const deferredPosterCard = MovieCard.create({ movie: {
        kinopoiskId: 201,
        name: 'Deferred poster',
        posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/abc/600x900'
    } }, {
        variant: 'search',
        showThreeDotMenu: false,
        lazyPoster: true,
        deferPoster: true
    });
    assert(deferredPosterCard.innerHTML.includes('data-deferred-poster-url="https://avatars.mds.yandex.net/get-kinopoisk-image/abc/600x900"'));
    // The deferred poster waits on a transparent placeholder over the muted
    // container, never the stretched app icon, and never an empty src.
    assert(deferredPosterCard.innerHTML.includes(`src="${MovieCard.DEFERRED_POSTER_PLACEHOLDER}"`));
    assert.match(MovieCard.DEFERRED_POSTER_PLACEHOLDER, /^data:image\/gif;base64,/);
    assert.doesNotMatch(deferredPosterCard.innerHTML, /icon48\.png/);
    assert.doesNotMatch(deferredPosterCard.innerHTML, /src=""/);
    assert.match(deferredPosterCard.innerHTML, /loading="lazy" decoding="async"/);
} finally {
    MovieCard.escapeHtml = originalEscapeHtml;
}

// A poster already decoded from the memory cache is shown at once; one still
// loading keeps the pending fade-in state.
{
    const cachedPoster = { complete: true, naturalWidth: 300, dataset: { motionImage: 'pending' } };
    const loadingPoster = { complete: false, naturalWidth: 0, dataset: { motionImage: 'pending' } };
    const originalCreateElement = document.createElement;
    document.createElement = () => {
        const element = new MockElement();
        element.querySelectorAll = selector => (selector.includes('.mc-poster') ? [cachedPoster, loadingPoster] : []);
        return element;
    };
    try {
        createSearchCard({ kinopoiskId: 202, name: 'Cached poster', posterUrl: 'https://example.com/p.jpg' });
    } finally {
        document.createElement = originalCreateElement;
    }
    assert.equal(cachedPoster.dataset.motionImage, 'ready');
    assert.equal(loadingPoster.dataset.motionImage, 'pending');
}

// Every MovieCard variant keeps the opacity fade: zoom rules set only the
// --mc-poster-zoom-transition variable, and the reveal rule outranks page rules.
{
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/shared/styles/movie-card.css'), 'utf8');
    const revealRule = css.match(/\.movie-card-component \.mc-poster\.motion-image\[data-motion-image\]\s*\{([^}]*)\}/);
    assert(revealRule, 'movie-card.css keeps the poster reveal rule');
    assert.match(revealRule[1], /transition:\s*opacity var\(--motion-duration-base\) var\(--motion-ease-out\), var\(--mc-poster-zoom-transition\)/);
    for (const selector of ['.anime-style .mc-poster', '.mc-variant-search .mc-poster']) {
        const start = css.indexOf(`\n${selector} {`);
        assert(start >= 0, `${selector} rule exists`);
        const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
        assert.match(body, /--mc-poster-zoom-transition:/, `${selector} sets only the zoom timing`);
        assert.doesNotMatch(body, /(^|[\s;])transition:/, `${selector} must not reset the poster fade`);
    }
}

const unavailableOverlay = { innerHTML: '', dataset: {} };
MovieCard.updateCompactRatings({
    dataset: {},
    querySelector: selector => selector === '.mc-badges-overlay' ? unavailableOverlay : null
}, { status: 'no-ratings', kpRating: 0, imdbRating: 0 });
assert.match(unavailableOverlay.innerHTML, /mc-badge-unavailable/);
assert.match(unavailableOverlay.innerHTML, />КП<\/span><span>—<\/span>/);
assert.match(unavailableOverlay.innerHTML, />IMDb<\/span><span>—<\/span>/);

// A person's score is never shown as the Kinopoisk rating.
const ratedWithoutProviders = createSearchCard({ kinopoiskId: 400, name: 'Rated title' });
assert.doesNotMatch(ratedWithoutProviders.innerHTML, /mc-badge-kp/);
const standardRatedCard = MovieCard.create({
    rating: 2,
    averageRating: 2,
    ratingsCount: 1,
    movie: { kinopoiskId: 401, name: 'Rated title', rating: { kp: 0, imdb: 0 } }
});
assert.match(standardRatedCard.innerHTML, /mc-rating-kp mc-rating-none">—</, 'A rater\'s 2 stays out of the Kinopoisk cell');
assert.equal(standardRatedCard.dataset.kpRating, undefined);

// Provider ratings read one way everywhere.
const wholeNumbers = createSearchCard({ kinopoiskId: 402, name: 'Whole numbers', kpRating: 6, imdbRating: 7 });
assert.match(wholeNumbers.innerHTML, />КП<\/span><span>6\.0<\/span>/);
assert.match(wholeNumbers.innerHTML, />IMDb<\/span><span>7\.0<\/span>/);

// Each provider keeps its place whatever its state.
const order = html => [...html.matchAll(/(?:mc-badge-source|mc-rating-skeleton-label)">(КП|IMDb)</g)].map(match => match[1]);
for (const ratings of [
    { kpRating: 0, kpUnavailable: true, imdbRating: 6.7 },
    { kpRating: 7.2, imdbRating: 0, imdbUnavailable: true },
    { kpRating: 0, kpPending: true, imdbRating: 6.7 },
    { kpRating: 0, kpUnavailable: true, imdbRating: 0, imdbPending: true }
]) {
    assert.deepEqual(order(MovieCard.renderCompactRatingBadges(ratings)), ['КП', 'IMDb'], JSON.stringify(ratings));
}
assert.equal(order(MovieCard.renderCompactRatingBadges({ showSkeleton: true, kpUnavailable: true })).length, 2, 'One badge per provider');

// A title not out yet shows one «Скоро» badge instead of two empty ratings.
const now = new Date(2026, 10, 30);
assert.deepEqual(MovieCard.upcomingRelease({ year: 2027 }, now).detail, '2027');
assert.equal(MovieCard.upcomingRelease({ year: 2026 }, now).detail, '', 'The current year is upcoming, without a detail');
assert.equal(MovieCard.upcomingRelease({ year: 2025 }, now), null);
assert.equal(MovieCard.upcomingRelease({ year: 2027, date: '2026-11-01' }, now), null, 'A past date wins over the year');
assert.ok(MovieCard.upcomingRelease({ year: 2026, date: '2026-12-18' }, now).detail);
assert.equal(MovieCard.earliestReleaseDate({ releaseDate: '2027-01-01' }), '', 'A date built from a bare year is no date');
assert.equal(MovieCard.earliestReleaseDate({ premiere: { world: '2027-06-18T00:00:00Z', russia: '2027-06-01' } }), '2027-06-01');
const upcoming = { detail: '2027', title: 'Not released yet' };
const upcomingHtml = MovieCard.renderCompactRatingBadges({ kpUnavailable: true, imdbUnavailable: true, upcoming, userRating: 8 });
assert.match(upcomingHtml, /mc-badge-upcoming/);
assert.match(upcomingHtml, /mc-badge-user/, 'The user\'s own score stays');
assert.equal(order(upcomingHtml).length, 0);
assert.equal(order(MovieCard.renderCompactRatingBadges({ showSkeleton: true, upcoming })).length, 2, 'Loading ratings still show the skeletons');
assert.doesNotMatch(MovieCard.renderCompactRatingBadges({ kpRating: 7, imdbUnavailable: true, upcoming }), /mc-badge-upcoming/, 'A real rating wins');
const upcomingOverlay = { innerHTML: '', dataset: {} };
MovieCard.updateCompactRatings({
    dataset: { movieYear: String(new Date().getFullYear() + 1) },
    querySelector: selector => selector === '.mc-badges-overlay' ? upcomingOverlay : null
}, { status: 'no-ratings', kpRating: 0, imdbRating: 0 });
assert.match(upcomingOverlay.innerHTML, /mc-badge-upcoming/);
assert.doesNotMatch(upcomingOverlay.innerHTML, /mc-badge-unavailable/);

// Kinopoisk knows the title but has too few votes: «КП» with a clock, not «КП —».
const formingHtml = MovieCard.renderCompactRatingBadges({ kpForming: true, kpVotes: 39, imdbRating: 8.2, kpUnavailable: true });
assert.match(formingHtml, /mc-badge-forming/);
assert.match(formingHtml, /формируется: 39 оценок/);
assert.doesNotMatch(formingHtml, />КП<\/span><span>—/);
assert.deepEqual(order(formingHtml), ['КП', 'IMDb'], 'The forming badge keeps the KP place');
assert.match(MovieCard.formingRatingTitle(22), /22 оценки$/);
assert.match(MovieCard.formingRatingTitle(21), /21 оценка$/);
const formingOverlay = { innerHTML: '', dataset: {} };
MovieCard.updateCompactRatings({
    dataset: { movieYear: String(new Date().getFullYear() + 1) },
    querySelector: selector => selector === '.mc-badges-overlay' ? formingOverlay : null
}, { status: 'no-ratings', kpRating: 0, imdbRating: 0, kpState: 'forming', votes: { kp: 39 } });
assert.match(formingOverlay.innerHTML, /mc-badge-forming/, 'Votes mean the title is out: no «Скоро»');
assert.doesNotMatch(formingOverlay.innerHTML, /mc-badge-upcoming/);

console.log('✅ Movie card KP/IMDb labels and TMDB suppression passed');

// Keep compact renderer regressions in the existing shared MovieCard test gate.
require('./movieCardCompactSafety.test.cjs');
