// The viewer's scores on cards (MovieCard.showOwnScores), also on those whose Kinopoisk ID arrives after
// render, and the "Because you rated" row of Home (data and page wiring).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const quiet = { log() {}, info() {}, warn() {}, error() {} };

function homeContext() {
    const dom = new JSDOM(read('src/pages/home/home.html'), { url: 'https://home.test/' });
    const { window } = dom;
    const context = vm.createContext({
        window, document: window.document, MutationObserver: window.MutationObserver,
        setTimeout, clearTimeout, console: quiet, Utils: require('../src/shared/utils/Utils.js')
    });
    // The page bootstrap (DOMContentLoaded) is not part of the behaviour under test.
    vm.runInContext(read('src/shared/components/MovieCard.js'), context);
    const code = read('src/pages/home/home.js').split("document.addEventListener('DOMContentLoaded'")[0];
    vm.runInContext(`${code}\nglobalThis.HomePage = HomePage;`, context);
    return { dom, window, document: window.document, HomePage: context.HomePage, MovieCard: context.window.MovieCard };
}

function card(document, grid, movieId = null) {
    const element = document.createElement('div');
    element.className = 'movie-card-component';
    if (movieId) element.dataset.movieId = String(movieId);
    element.dataset.ratingBadges = 'single';
    element.innerHTML = '<div class="mc-badges-overlay"></div>';
    grid.append(element);
    return element;
}

(async () => {
    // The scores come with the cards, and reach the cards drawn or identified later.
    {
        const { document, window, MovieCard, dom } = homeContext();
        const films = document.getElementById('films-grid');
        const series = document.getElementById('series-grid');
        const follows = [];
        window.firebaseManager = {
            savedUserId: async () => 'alice',
            getRatingService: () => ({ async followScores(uid, draw) { follows.push({ uid, draw }); } })
        };
        const signIn = uid => window.dispatchEvent(new window.CustomEvent('authStateChanged', { detail: { user: uid && { uid } } }));
        const scoreOf = node => node.querySelector('.mc-badge-user')?.textContent.trim() || null;
        const known = card(document, series, 20);
        const tmdbOnly = card(document, films);
        await MovieCard.showOwnScores(films, series);
        assert.deepEqual(follows.map(({ uid }) => uid), ['alice'], 'the saved account is followed before Firebase confirms it');
        const { draw } = follows[0];
        draw(new Map([['10', 9], ['20', 6]]));
        assert.deepEqual([scoreOf(known), scoreOf(tmdbOnly)], ['6', null]);

        tmdbOnly.dataset.movieId = '10';
        const later = document.createElement('div');
        card(document, later, 20);
        films.append(later);
        await settle();
        assert.equal(scoreOf(tmdbOnly), '9', 'the enrichment identified the card later');
        assert.equal(scoreOf(later), '6', 'a card drawn later');
        draw(new Map([['10', 7]]));
        assert.deepEqual([scoreOf(tmdbOnly), scoreOf(known), scoreOf(later)], ['7', null, null], 'other scores replace all the marks');

        signIn('alice');
        assert.equal(follows.length, 1, 'the confirmed account is the saved one');
        signIn(null);
        assert.equal(document.querySelectorAll('.mc-badge-user').length, 0, 'a sign-out removes every mark');
        draw(new Map([['10', 9]]));
        assert.equal(scoreOf(tmdbOnly), null, 'and late scores of that account change nothing');
        signIn('bob');
        follows[1].draw(new Map([['20', 3]]));
        assert.deepEqual([follows[1].uid, scoreOf(known)], ['bob', '3']);
        dom.window.close();
    }

    // The page: a held place while the first row is looked up, the kept row at once later, nothing for a guest.
    {
        const { document, HomePage, window, dom } = homeContext();
        window.i18n = { currentLocale: 'ru', get: key => key };
        const asked = [];
        const drawn = [];
        let kept = null;
        let answer = Promise.withResolvers();
        const page = Object.create(HomePage.prototype);
        Object.assign(page, {
            person: { uid: 'alice', ratings: ['ratings'] },
            because: { section: document.getElementById('because-section'), title: document.getElementById('because-title'), grid: document.getElementById('because-grid'), key: '' },
            renderer: {
                t: (key, fallback, { title } = {}) => fallback.replace('{title}', title),
                renderGridSkeleton: () => drawn.push('held'),
                renderCategoryGrid: items => drawn.push(items.map(item => item.kinopoiskId))
            },
            dataController: {
                ratingService: { scoresOf: () => new Map([['12', 8]]) },
                becauseSeeds: ratings => (ratings?.length ? [3, 2] : []),
                readBecause: async () => kept,
                getBecauseYouRated(uid, { seeds, locale }) {
                    asked.push(`${uid}|${seeds}|${locale}`);
                    return answer.promise;
                }
            }
        });
        const { section, title } = page.because;
        const row = { source: { kinopoiskId: 3, name: 'Дюна' }, items: [{ kinopoiskId: 11 }, { kinopoiskId: 12 }] };
        await page.drawBecause();
        await page.drawBecause();
        assert.deepEqual([asked, drawn, section.hidden], [['alice|3,2|ru'], ['held'], false], 'the place is held, the row is asked for once');
        answer.resolve(row);
        await settle();
        assert.equal(title.textContent, 'Потому что вы оценили «Дюна»');
        assert.deepEqual(drawn.at(-1), [11], 'a film rated since then is left out');

        // Another language draws the row kept for it and does not look for it again.
        window.i18n.currentLocale = 'en';
        kept = { row: { ...row, items: [{ kinopoiskId: 21 }] }, isFresh: true };
        await page.drawBecause();
        assert.deepEqual([drawn.at(-1), asked.length], [[21], 1]);

        // An old row stays while another one is looked up, and when that fails.
        page.person = { uid: 'bob', ratings: ['ratings'] };
        kept = { row: { ...row, items: [{ kinopoiskId: 31 }] }, isFresh: false };
        answer = Promise.withResolvers();
        await page.drawBecause();
        assert.deepEqual([drawn.at(-1), asked.length], [[31], 2]);
        answer.reject(new Error('offline'));
        await settle();
        assert.deepEqual([drawn.at(-1), section.hidden], [[31], false]);

        // Nothing usable, or nobody to find it for, hides the row; an answer for the account before changes nothing.
        page.person = { uid: 'carol', ratings: ['ratings'] };
        kept = null;
        answer = Promise.withResolvers();
        section.hidden = true;
        await page.drawBecause();
        const late = answer;
        assert.equal(section.hidden, false);
        page.person = { uid: null, ratings: null };
        await page.drawBecause();
        assert.equal(section.hidden, true);
        late.resolve(row);
        await settle();
        assert.equal(section.hidden, true);
        dom.window.close();
    }

    // Data: the row starts from the newest high scores, passes over a film without a TMDB ID and is kept for a day.
    {
        const calls = { mapping: [], recs: [] };
        const store = {};
        const RatingService = require('../src/shared/services/RatingService.js');
        let recommend = async () => [{ kinopoiskId: 10 }, { kinopoiskId: 11 }, { kinopoiskId: 0 }];
        const context = vm.createContext({
            window: {}, console: quiet,
            chrome: { storage: { local: {
                get: async ([key]) => ({ [key]: store[key] }),
                set: async values => Object.assign(store, values)
            } } },
            RecommendationService: class {
                async getRecommendationsForMovie(source, options) {
                    calls.recs.push({ tmdbId: source.tmdbId, kinopoiskId: source.kinopoiskId, language: options.language });
                    return recommend();
                }
            }
        });
        vm.runInContext(`${read('src/pages/home/HomeDataController.js')}\nglobalThis.HomeDataController = HomeDataController;`, context);
        const visitor = Promise.withResolvers();
        const controller = new context.HomeDataController({
            getVisitor: () => visitor.promise,
            getRatingService: () => new RatingService({}),
            getTMDBService: () => ({}),
            getMovieCacheService: () => ({ async getCachedMovie(id) { return id === 3 ? { name: 'Дюна', type: 'movie' } : null; } }),
            getIdMappingService: () => ({
                async resolveTmdbIdByKinopoiskId(id, mediaType) {
                    calls.mapping.push([id, mediaType]);
                    return id === 3 && mediaType === 'movie' ? { tmdbId: 438631, mediaType: 'movie' } : null;
                }
            })
        });
        const rating = (movieId, score, seconds) => ({ id: `alice_${movieId}`, userId: 'alice', movieId, rating: score, createdAt: { toMillis: () => seconds * 1000 } });
        const old = Array.from({ length: 20 }, (_, index) => rating(100 + index, 5, 50 - index));
        const seeds = controller.becauseSeeds([rating(7, 10, 1), ...old, rating(3, 10, 90), rating(1, 6, 100), rating(2, '9', 95)]);
        assert.deepEqual([...seeds], [2, 3], 'the newest first; a high score of long ago does not count');
        assert.deepEqual([...controller.becauseSeeds(null)], []);

        assert.equal(await controller.readBecause('alice', seeds, 'en'), null);
        const found = controller.getBecauseYouRated('alice', { seeds, scores: new Map([['10', 7]]), locale: 'en' });
        await settle();
        assert.equal(calls.mapping.length, 0, 'the shared table of IDs answers only a signed-in reader');
        visitor.resolve({ uid: 'alice' });
        const row = await found;
        assert.deepEqual(calls.mapping, [[2, 'movie'], [2, 'tv'], [3, 'movie']], 'An unmapped seed falls through to the next one');
        assert.deepEqual(calls.recs, [{ tmdbId: 438631, kinopoiskId: 3, language: 'en-US' }]);
        assert.equal(row.source.name, 'Дюна');
        assert.deepEqual(row.items.map(item => item.kinopoiskId), [11], 'what the person has rated is no news');

        const keptRow = async (...args) => { const kept = await controller.readBecause('alice', ...args); return kept && [Boolean(kept.row), kept.isFresh]; };
        assert.deepEqual(await keptRow(seeds, 'en'), [true, true]);
        assert.deepEqual(await keptRow([5], 'en'), [true, false], 'a row that began from other films is looked up again');
        assert.equal(await keptRow(seeds, 'ru'), null, 'its titles are in the other language');
        store.profile_cache_because_alice.at = 0;
        assert.deepEqual(await keptRow(seeds, 'en'), [true, false]);

        // Nothing found is kept but not trusted; a source that failed is an error, not «nothing».
        recommend = async () => [];
        assert.equal(await controller.getBecauseYouRated('alice', { seeds, scores: new Map(), locale: 'en' }), null);
        assert.deepEqual(await keptRow(seeds, 'en'), [false, false]);
        recommend = async () => { throw new Error('offline'); };
        await assert.rejects(controller.getBecauseYouRated('alice', { seeds, scores: new Map(), locale: 'en' }), /offline/);
    }

    // The row is one line that scrolls sideways, so no card is ever hidden to even it out.
    {
        const html = read('src/pages/home/home.html');
        assert.match(html, /class="grid-container home-row" id="because-grid"/);
        assert.doesNotMatch(read('src/pages/home/home.js'), /trimToFullRows/);
        assert.match(read('src/pages/home/home.css'), /\.grid-container\.home-row \{[^}]*grid-auto-flow: column;[^}]*overflow-x: auto;/);
    }

    // Styles: the mark stays clear of the source's score and the menu button; hidden wins over .btn.
    const css = read('src/pages/home/home.css');
    assert.match(read('src/shared/styles/movie-card.css'),
        /\[data-rating-badges="single"\] \.mc-badge-user \{[^}]*position: absolute;[^}]*top: 36px;[^}]*right: 0;/);
    assert.match(css, /\.season-banner__cta\[hidden\]\s*\{\s*display:\s*none;/);

    console.log('Home rated marks and because-you-rated row passed.');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
