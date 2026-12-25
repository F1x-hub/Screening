import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { i18n } from '../src/shared/i18n/I18n.js';
import SeriesEpisodeRatingService from '../src/shared/services/SeriesEpisodeRatingService.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');
const { getReleasedSeasons } = require('../src/shared/services/player/PlaybackSelection.js');

console.log('🧪 Running MovieDetails Rating + Seasons UX Refinement Tests...\n');

i18n.currentLocale = 'ru';

// Mock DOM elements and browser environment
const windowStub = {
    location: { search: '' },
    history: { pushState: () => {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
};

class MockElement {
    constructor(tagName = 'div') {
        this.tagName = tagName.toUpperCase();
        this.innerHTML = '';
        this.textContent = '';
        this.style = {};
        this.dataset = {};
        this.attributes = {};
        this.children = [];
        this.parentElement = null;
        this.className = '';
        this.classList = {
            _classes: new Set(),
            add: (c) => { this.classList._classes.add(c); this.className = Array.from(this.classList._classes).join(' '); },
            remove: (c) => { this.classList._classes.delete(c); this.className = Array.from(this.classList._classes).join(' '); },
            contains: (c) => this.classList._classes.has(c),
            toggle: (c, force) => {
                const shouldAdd = force !== undefined ? Boolean(force) : !this.classList._classes.has(c);
                if (shouldAdd) {
                    this.classList._classes.add(c);
                } else {
                    this.classList._classes.delete(c);
                }
                this.className = Array.from(this.classList._classes).join(' ');
                return shouldAdd;
            }
        };
        this.listeners = {};
    }

    get firstElementChild() {
        if (this.children.length > 0) return this.children[0];
        return null;
    }

    scrollIntoView() {}

    querySelector(selector) {
        if (selector === '.season-episodes-panel') {
            let panel = this.children.find(c => c.classList && c.classList.contains('season-episodes-panel'));
            if (!panel) {
                panel = new MockElement('div');
                panel.className = 'season-episodes-panel';
                panel.classList.add('season-episodes-panel');
                this.appendChild(panel);
            }
            return panel;
        }
        if (selector === '.season-expand-icon') {
            const icon = new MockElement('span');
            icon.className = 'season-expand-icon';
            return icon;
        }
        return null;
    }

    closest(selector) {
        let curr = this;
        while (curr) {
            if (selector.startsWith('.') && curr.classList && curr.classList.contains(selector.slice(1))) {
                return curr;
            }
            curr = curr.parentElement;
        }
        return null;
    }

    querySelectorAll() { return []; }

    addEventListener(evt, fn) {
        if (!this.listeners[evt]) this.listeners[evt] = [];
        this.listeners[evt].push(fn);
    }

    dispatchEvent(evt) {
        const type = typeof evt === 'string' ? evt : evt.type;
        (this.listeners[type] || []).forEach(fn => fn(evt));
    }

    setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k.startsWith('data-')) {
            const prop = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
            this.dataset[prop] = String(v);
        }
    }

    getAttribute(k) { return this.attributes[k] !== undefined ? this.attributes[k] : ''; }

    appendChild(child) {
        this.children.push(child);
        child.parentElement = this;
        return child;
    }
}

const mockDocElements = new Map();

const documentStub = {
    activeButtons: [],
    querySelector: (sel) => mockDocElements.get(sel) || null,
    querySelectorAll: () => [],
    getElementById: (id) => mockDocElements.get(`#${id}`) || null,
    createElement: (tag) => new MockElement(tag),
    body: new MockElement('body'),
    addEventListener: () => {},
    removeEventListener: () => {}
};

class KinopoiskServiceStub {
    formatCurrency(val) { return val ? `$${val}` : ''; }
    formatDate(dateStr) {
        if (!dateStr) return '';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return `${d.getDate().toString().padStart(2, '0')}.${(d.getMonth() + 1).toString().padStart(2, '0')}.${d.getFullYear()}`;
    }
}

const escapeHtmlHelper = (t) => {
    if (t === null || t === undefined) return '';
    return String(t)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
};

const utilsContext = vm.createContext({ module: { exports: {} } });
vm.runInContext(fs.readFileSync(new URL('../src/shared/utils/Utils.js', import.meta.url), 'utf8'), utilsContext);
const utilsStub = {
    selectRussianPlural: utilsContext.module.exports.selectRussianPlural,
    formatCompactNumber: utilsContext.module.exports.formatCompactNumber,
    formatDecimal: utilsContext.module.exports.formatDecimal,
    filmTitles: utilsContext.module.exports.filmTitles,
    formatGenres: utilsContext.module.exports.formatGenres,
    formatMoney: utilsContext.module.exports.formatMoney,
    pictureAt: utilsContext.module.exports.pictureAt,
    resolveTmdbImageUrl: utilsContext.module.exports.resolveTmdbImageUrl,
    createPageStateManager: () => ({}),
    escapeHtml: escapeHtmlHelper,
    normalizeRatingComment: (v) => (typeof v === 'string' ? v.trim() : ''),
    getWatchStatusLabel: (s) => s,
    showConfirmModal: () => {},
    closeAllModals: () => {},
    openAuthModal: () => {}
};

const source = readMovieDetailsFiles()
    .map(file => file.source.replace(/^import .*;\r?$/gm, ''))
    .join('\n');

const context = vm.createContext({
    window: windowStub,
    document: documentStub,
    i18n,
    KinopoiskService: KinopoiskServiceStub,
    Utils: utilsStub,
    utils: utilsStub,
    console,
    Date,
    parseFloat,
    Math,
    Boolean,
    Number,
    Array,
    Object,
    Event: class {}
});

vm.runInContext(fs.readFileSync(new URL('../src/shared/components/MovieCard.js', import.meta.url), 'utf8'), context);
vm.runInContext(fs.readFileSync(new URL('../src/pages/movie-details/MetaRenderer.js', import.meta.url), 'utf8'), context);
vm.runInContext(fs.readFileSync(new URL('../src/pages/movie-details/UserRatingsPanel.js', import.meta.url), 'utf8'), context);
vm.runInContext(source, context);

const MovieDetailsManager = context.window.MovieDetailsManager;
context.SeriesEpisodeRatingService = SeriesEpisodeRatingService;
const manager = Object.create(MovieDetailsManager.prototype);
manager.isAdmin = false;
manager.escapeHtml = escapeHtmlHelper;

const css = fs.readFileSync('src/pages/movie-details/movie-details.css', 'utf8');
// The narrow list keeps every control: only the overview and the word «Смотреть» go.
assert(/@container md-seasons \(width < 880px\)[\s\S]*?\.episode-row \.episode-overview,\s*\.episode-play-btn__label\s*\{\s*display: none/.test(css));

// =========================================================================
// PART 44: RATINGS TESTS (Tests 1 - 8)
// =========================================================================
console.log('--- Part 44: Testing Ratings UX Refinement & TMDB About Row ---');

const testMovieFullRatings = {
    kinopoiskId: 401515,
    name: "It's Always Sunny in Philadelphia",
    rating: { kp: 8.0, imdb: 8.8, tmdb: 8.3 },
    votes: { kp: 24000, imdb: 288000, tmdb: 1400 }
};

const htmlFull = manager.createDetailedMovieCard(testMovieFullRatings);

const htmlPendingProvider = manager.createDetailedMovieCard({
    kinopoiskId: 401514,
    name: 'IMDb enrichment pending',
    rating: { kp: 5.9, imdb: 0 },
    votes: { kp: 3663, imdb: 0 }
});
assert(!htmlPendingProvider.includes('rating-item-large kp rating-item-large--loading'), '0. A known KP rating does not wait for IMDb');
assert(htmlPendingProvider.includes('>5,9</span>'), '0. The known KP rating is on the tile');
assert(htmlPendingProvider.includes('rating-item-large imdb rating-item-large--loading'), '0. IMDb alone waits behind a skeleton');
// The third tile waits for the reviews of «Сеанс», which come on their own.
const waitingTiles = html => [...html.matchAll(/class="rating-item-large (\w+)(?:(?!rating-item-large ).)*?rating-value--skeleton/gs)].map(([, tile]) => tile);
assert.deepEqual(waitingTiles(htmlPendingProvider), ['imdb', 'viewers'], '0. Only the provider still being looked for has a skeleton');
const htmlNoProviderData = manager.createDetailedMovieCard({ kinopoiskId: 401513, name: 'Nothing known yet' });
assert.deepEqual(waitingTiles(htmlNoProviderData), ['kp', 'imdb', 'viewers'], '0. The tiles hold their place before anything is known');
console.log('  ✅ 0. Each provider tile shows its value as soon as it is known; the rail keeps its height');

const htmlProviderLinks = manager.createDetailedMovieCard({
    kinopoiskId: 662551,
    name: 'Хелтер-скелтер',
    externalId: { imdb: 'tt2125501' },
    rating: { kp: 6.4, imdb: 6.4 },
    votes: { kp: 5700, imdb: 3000 }
});
assert(htmlProviderLinks.includes('<a class="rating-item-large kp rating-item-large--link" href="https://www.kinopoisk.ru/film/662551/" target="_blank" rel="noopener noreferrer"'), '0b. KP tile links to the Kinopoisk film page');
assert(htmlProviderLinks.includes('<a class="rating-item-large imdb rating-item-large--link" href="https://www.imdb.com/title/tt2125501/" target="_blank" rel="noopener noreferrer"'), '0b. IMDb tile links to the IMDb title page');
const htmlNoImdbId = manager.createDetailedMovieCard({
    kinopoiskId: 662551,
    name: 'Без IMDb ID',
    imdbId: 'javascript:alert(1)',
    rating: { kp: 6.4, imdb: 6.4 },
    votes: { kp: 5700, imdb: 3000 }
});
assert(htmlNoImdbId.includes('<div class="rating-item-large imdb">'), '0b. IMDb tile stays a plain block without a valid tt ID');
assert(!htmlNoImdbId.includes('javascript:'), '0b. Invalid IMDb IDs never reach an href');
console.log('  ✅ 0b. Rating tiles open Kinopoisk / IMDb only for valid provider IDs');

{
    const page = new JSDOM('<div id="page"><div class="movie-detail-ratings-container"></div></div>').window.document;
    const rail = page.querySelector('.movie-detail-ratings-container');
    const details = Object.create(MovieDetailsManager.prototype);
    details.escapeHtml = escapeHtmlHelper;
    details.isAdmin = false;
    details.authVerified = true;
    details.isPageContextCurrent = () => true;
    details.elements = { movieDetailsContainer: page.getElementById('page') };
    details.renderEnrichmentSnapshot = { movieId: 9147477 };
    const movie = { kinopoiskId: 9147477, name: 'Мангуст', votes: { kp: 900 } };
    details.selectedMovie = movie;
    const tile = provider => rail.querySelector(`.rating-item-large.${provider}`);

    // What other pages found is on the tile from the first paint.
    details.cardRatingsSnapshot = { 'kp:9147477': { kpRating: 5.4, votes: { kp: 621 }, expiresAt: Date.now() + 60_000 } };
    details.updateProviderRatingsUI(movie);
    assert.equal(tile('kp').querySelector('.rating-value').textContent, '5,4', '0c. A cached rating shows at once');
    assert.ok(tile('imdb').classList.contains('rating-item-large--loading'), '0c. Only the missing provider waits');
    assert.match(tile('kp').textContent, /900/, '0c. An older cache does not lower the vote count');
    assert.ok(tile('kp').querySelector('[data-count-to]'), '0c. The number rolls up the first time');

    // An expired record is not a known rating.
    assert.equal(details.getKnownProviderRatings({ kinopoiskId: 1 }).kp, 0);
    details.cardRatingsSnapshot['kp:1'] = { kpRating: 7, expiresAt: Date.now() - 1 };
    assert.equal(details.getKnownProviderRatings({ kinopoiskId: 1 }).kp, 0);

    // Redrawing the same values leaves the tiles alone.
    const sameNode = tile('kp');
    details.updateProviderRatingsUI(movie);
    assert.equal(tile('kp'), sameNode, '0c. Identical values are not redrawn');

    // Progress keeps the known value and the skeleton for the other provider.
    const progress = details.showProviderRatings(movie, { kpRating: 5.4, votes: { kp: 621 } }, { pending: true });
    assert.equal(progress.votes.kp, 900);
    assert.ok(tile('imdb').classList.contains('rating-item-large--loading'));
    assert.equal(details.selectedMovie.kpRating, 5.4);

    // The search ended: an unknown provider says so.
    details.settleProviderRatingsUI(details.selectedMovie, {});
    assert.equal(rail.querySelector('.rating-item-large--loading'), null, '0c. No skeleton outlives the search');
    assert.equal(tile('imdb').querySelector('.rating-value').textContent, '—');

    // A later IMDb rating rolls up; the KP number on screen does not start over.
    details.showProviderRatings(details.selectedMovie, { imdbRating: 5, votes: { imdb: 2007 } }, { pending: false });
    assert.equal(tile('imdb').querySelector('.rating-value').textContent, '5,0', '0c. Ratings read one way');
    assert.ok(tile('imdb').querySelector('[data-count-to]'));
    assert.equal(tile('kp').querySelector('[data-count-to]'), null, '0c. A number rolls up once per title');

    // The full movie arriving meanwhile is not replaced by the older one the request began with.
    details.selectedMovie = { kinopoiskId: 9147477, name: 'Мангуст', persons: ['full'], votes: {} };
    details.showProviderRatings(movie, { kpRating: 5.4 }, { pending: false });
    assert.deepEqual(details.selectedMovie.persons, ['full']);

    // The whole flow: KP is on the tile while the hidden page is still looking for IMDb.
    let releasePage;
    let scrapeOptions = null;
    const persisted = [];
    context.RatingsRefreshService = class {
        async checkAndRefreshRatings() { return { kpRating: 5.4, imdbRating: 0, votes: { kp: 621 }, refreshed: true }; }
        async persistCardRatingPatch(id, ratings) { persisted.push(ratings); }
    };
    context.firebaseManager = {
        getKinopoiskService: () => ({
            scrapeMoviePageRatingsOffscreen: (id, options) => {
                scrapeOptions = options;
                return new Promise(resolve => { releasePage = resolve; });
            }
        })
    };
    rail.innerHTML = '';
    delete rail.dataset.renderedRatings;
    details.cardRatingsSnapshot = {};
    details.renderEnrichmentSnapshot = { movieId: 7001 };
    const fresh = { kinopoiskId: 7001, name: 'Новый фильм', externalId: { imdb: 'tt1234567' } };
    details.selectedMovie = fresh;
    const flow = details.loadProviderRatingsInBackground(fresh, {});
    while (typeof releasePage !== 'function') await new Promise(resolve => setImmediate(resolve));
    assert.equal(tile('kp').querySelector('.rating-value').textContent, '5,4', '0d. KP does not wait for the hidden page');
    assert.ok(tile('imdb').classList.contains('rating-item-large--loading'), '0d. IMDb waits for it');
    assert.equal(typeof scrapeOptions.onPartial, 'function', '0d. GraphQL can report before the page answers');
    assert.equal(persisted.length, 1, '0d. Found ratings reach the card cache at once');
    releasePage({ kpRating: 5.4, kpVotes: 621, imdbRating: 0, imdbVotes: 0, imdbAnswered: false });
    await flow;
    assert.equal(rail.querySelector('.rating-item-large--loading'), null, '0d. The tile settles when the page answers');
    assert.equal(persisted.at(-1).imdbChecked, false, '0d. A page that could not read IMDb is not a check');
    delete context.RatingsRefreshService;
    delete context.firebaseManager;
}
console.log('  ✅ 0c-0d. Rating tiles show what is known, redraw only on change and settle');

// 1. TMDB large left card absent
assert(!htmlFull.includes('rating-item-large tmdb'), '1. TMDB rating card must be absent from left rating rail');
console.log('  ✅ 1. TMDB large left card absent from left rating rail');

// 2. KP left card remains
assert(htmlFull.includes('rating-item-large kp'), '2. KP rating card must be present on left rail');
assert(htmlFull.includes('8,0'), '2. KP rating value must be present');
console.log('  ✅ 2. KP left card preserved with correct rating');

// 3. IMDb left card remains
assert(htmlFull.includes('rating-item-large imdb'), '3. IMDb rating card must be present on left rail');
assert(htmlFull.includes('8,8'), '3. IMDb rating value must be present');
console.log('  ✅ 3. IMDb left card preserved with correct rating');

// 4. TMDB About row renders
assert(htmlFull.includes('meta-item--tmdb'), '4. TMDB rating row must render in About tab meta grid');
assert.match(htmlFull, /meta-item--tmdb"[^>]*><span class="meta-label">TMDB</, '4. The row says whose rating it is');
console.log('  ✅ 4. TMDB About row renders with explicit provider label');

// 5. TMDB About row rating correct
assert(htmlFull.includes('8,3'), '5. TMDB rating score 8.3 must be rendered in About row');
console.log('  ✅ 5. TMDB About row rating correct (8.3)');

// 6. TMDB votes correct
assert(htmlFull.includes('1,4 тыс. оценок') || htmlFull.includes('1,4 тыс. оценок'), '6. TMDB votes must use locale compact formatting (1,4 тыс. оценок)');
console.log('  ✅ 6. TMDB votes correctly formatted and localized');

// 7. null / 0 TMDB omitted
const movieZeroTmdb = {
    kinopoiskId: 401516,
    name: 'Zero TMDB Title',
    rating: { kp: 7.2, imdb: 7.4, tmdb: 0 },
    votes: { kp: 1000, imdb: 2000, tmdb: 0 }
};
const htmlZero = manager.createDetailedMovieCard(movieZeroTmdb);
assert(!htmlZero.includes('meta-item--tmdb'), '7. 0/null TMDB must not render meta-item--tmdb');
assert(!htmlZero.includes('rating-item-large tmdb'), '7. 0/null TMDB must not render in left rail');

const movieMissingVotes = {
    kinopoiskId: 401517,
    name: 'Rating Without Votes',
    rating: { kp: 7.0, tmdb: 6.9 },
    votes: {}
};
const htmlMissingVotes = manager.createDetailedMovieCard(movieMissingVotes);
assert(htmlMissingVotes.includes('meta-item--tmdb'), '7b. TMDB row renders when rating > 0 without votes');
assert(htmlMissingVotes.includes('6,9'), '7b. TMDB rating score 6.9 present');
assert(!htmlMissingVotes.includes('0 оценок'), '7b. 0 votes text omitted cleanly');
console.log('  ✅ 7. 0/null TMDB omitted, rating without votes cleanly handled');

// 8. provider isolation preserved
const movieTmdbOnly = {
    kinopoiskId: 401518,
    name: 'TMDB Only',
    rating: { kp: 0, imdb: 0, tmdb: 8.5 },
    votes: { kp: 0, imdb: 0, tmdb: 5000 }
};
const htmlTmdbOnly = manager.createDetailedMovieCard(movieTmdbOnly);
const tmdbOnlyRail = htmlTmdbOnly.slice(htmlTmdbOnly.indexOf('movie-detail-ratings-container'), htmlTmdbOnly.indexOf('movie-actions-container'));
assert(tmdbOnlyRail.includes('rating-item-large kp rating-item-large--loading'), '8. KP waits behind a skeleton when 0');
assert(tmdbOnlyRail.includes('rating-item-large imdb rating-item-large--loading'), '8. IMDb waits behind a skeleton when 0');
assert(!tmdbOnlyRail.includes('8,5'), '8. The TMDB rating never fills a provider tile');
assert(!htmlTmdbOnly.includes('rating-item-large tmdb'), '8. TMDB not in left rail');
assert(htmlTmdbOnly.includes('meta-item--tmdb'), '8. TMDB in About tab only');
assert(htmlTmdbOnly.includes('8,5'), '8. TMDB rating 8.5 rendered');
console.log('  ✅ 8. Rating provider isolation preserved with 0 cross-contamination');


// =========================================================================
// IMDb-style seasons browser exercises the live production methods.
const eighteenSeasons = Array.from({ length: 18 }, (_, index) => ({ number: index + 1, episodeCount: 8, airDate: '2020-01-01' }));
eighteenSeasons.unshift({ number: 0, isSpecial: true, episodeCount: 2 });
const singleSeason = [eighteenSeasons[1]];
manager.selectedMovie = { kinopoiskId: 777, tmdbId: 888, type: 'TV_SERIES', seasons: eighteenSeasons };
const seasonsHtml18 = manager.renderSeasonsTab(eighteenSeasons, null, null, 888);
const seasonsDom = new JSDOM(seasonsHtml18).window.document;
const menuItems = [...seasonsDom.querySelectorAll('#seasonMenu .menu-item')];
assert.equal(seasonsDom.querySelector('[role="tab"]'), null, 'more than six seasons are a menu, not a row of tabs');
assert.equal(menuItems.length, 19, 'every normal season plus specials is in the menu');
assert.equal(menuItems.at(-1).dataset.seasonNumber, '0', 'specials sort last');
assert.equal(seasonsDom.querySelectorAll('[aria-current="true"]').length, 1);
assert(seasonsDom.querySelector('.season-picker__button').textContent.startsWith('Сезон 1'));
assert(seasonsHtml18.includes('из 18'), 'specials are not counted as a season');
assert(seasonsDom.querySelector('[data-direction="prev"]').disabled, 'nothing before the first season');
assert(!seasonsDom.querySelector('[data-direction="next"]').disabled);
const twoSeasonsDom = new JSDOM(Object.assign(Object.create(manager), { seasonsBrowserIdentity: null }).renderSeasonsTab(eighteenSeasons.slice(1, 3), null, null, 888)).window.document;
assert.equal(twoSeasonsDom.querySelectorAll('[role="tablist"] [role="tab"]').length, 2, 'up to six seasons are tabs');
assert.equal(twoSeasonsDom.querySelectorAll('[role="tab"][aria-selected="true"]').length, 1);
assert(!/role="tab"|season-picker/.test(manager.renderSeasonsTab(singleSeason, null, null, 888)), 'one season needs no picker');
const episodes = [
    { seasonNumber: 1, episodeNumber: 1, name: '<Pilot>', overview: '<script>bad()</script>', airDate: '2020-01-01', runtime: 24, voteAverage: 8, voteCount: 100 },
    { seasonNumber: 1, episodeNumber: 2, name: 'Second', airDate: '2020-01-02', voteAverage: 9, voteCount: 300 },
    { seasonNumber: 1, episodeNumber: 3, name: 'No votes', airDate: '2020-01-03', voteAverage: 7, voteCount: 0 },
    { seasonNumber: 1, episodeNumber: 4, name: 'Future', airDate: '2099-01-01', voteAverage: 10, voteCount: 900 }
];
manager.selectedMovie = { kinopoiskId: 777, tmdbId: 888, type: 'TV_SERIES' };
manager.publicEpisodeStats = { movieId: 777, episodes: {
    '1:1': { sum: 800, count: 100, avg: 8 }, '1:2': { sum: 2700, count: 300, avg: 9 }, '1:4': { sum: 9000, count: 900, avg: 10 }
} };
const stats = manager.getSeasonEpisodeChartStats(episodes, '2020-01-01');
assert.equal(stats.average, 8.5, 'mean counts released episodes with votes equally');
assert.equal(stats.votes, 400, 'future and zero-vote episodes do not contribute votes');
assert.equal(stats.minRating, 8);
assert.equal(stats.maxRating, 9);
assert.equal(manager.getEpisodeScoreShare(9, stats), 100, 'the best episode fills the bar');
assert.equal(manager.getEpisodeScoreShare(8, stats), 23, 'the worst one keeps a visible part of it');
assert.equal(manager.getEpisodeScoreShare(0, stats), 8, 'never an empty bar');
assert.equal(manager.getEpisodeScoreShare(8, { ...stats, minRating: 8, maxRating: 8 }), 100, 'equal scores have equal bars');
assert.equal(manager.getSeasonEpisodeChartStats([episodes[2]]).votes, 0);
const resumed = manager.getDefaultSeasonEpisode(eighteenSeasons, { season: 2, episode: 3, timestamp: 20 }, null, {});
assert.equal(resumed.seasonNumber, 2); assert.equal(resumed.episodeNumber, 3);
assert.equal(manager.getDefaultSeasonEpisode(eighteenSeasons, null, null, {}).seasonNumber, 1);
const targeted = manager.getDefaultSeasonEpisode(eighteenSeasons, null, { seasonNumber: 3, episodeNumber: 5 }, {});
assert.equal(targeted.seasonNumber, 3);
assert.equal(targeted.episodeNumber, 5);
const historyDefault = manager.getDefaultSeasonEpisode(eighteenSeasons, null, null, { '2:4': { completedAt: 100 } });
assert.equal(historyDefault.seasonNumber, 2, 'last watched season is used without a resume target');
assert.equal(historyDefault.episodeNumber, 4);
manager.seasonsBrowserSeason = 1;
manager.seasonsBrowserView = null;
const listHtml = manager.renderEpisodesList(episodes, '2020-01-01', { progress: null, watchTarget: null, history: { '1:2': { cAt: 1 } } });
const listDoc = new JSDOM(listHtml).window.document;
const listRow = number => listDoc.querySelector(`.episode-row[data-episode-number="${number}"]`);
assert.equal(listDoc.querySelectorAll('[role="list"] > [role="listitem"].episode-row').length, 4, 'every episode is a row of the list');
assert(listHtml.includes('&lt;Pilot&gt;'));
assert(!listDoc.querySelector('script'), 'TMDB descriptions are escaped');
assert(!listHtml.includes('TMDB'), 'the list never uses TMDB votes or labels');
assert(listRow(1).querySelector('.episode-community-score').textContent.includes('8,0'));
assert.equal(listRow(3).querySelector('.episode-community-score').textContent, 'Оценок нет');
assert.equal(listRow(3).querySelector('.episode-score-meter'), null, 'no votes, no bar');
assert.equal(listRow(2).querySelector('[data-action="toggle-episode-watched"]').getAttribute('aria-pressed'), 'true');
assert.equal(listRow(1).querySelector('[data-action="toggle-episode-watched"]').getAttribute('aria-pressed'), 'false');
assert(listRow(4).textContent.includes('Выйдет 1 января 2099'));
assert.equal(listRow(4).querySelector('button'), null, 'an episode not out yet has nothing to press');
assert(listRow(1).querySelector('.episode-row__frame').classList.contains('is-missing'), 'no still: the film icon');
assert.equal(listRow(1).querySelector('[data-action="toggle-episode-rating"]'), null, 'no rating without access');
const oldPublicStats = manager.publicEpisodeStats;
for (const [count, form, episodeForm, seasonForm] of [
    [1, 'оценка', 'серия', 'сезон'], [2, 'оценки', 'серии', 'сезона'],
    [5, 'оценок', 'серий', 'сезонов'], [11, 'оценок', 'серий', 'сезонов'],
    [21, 'оценка', 'серия', 'сезон'], [22, 'оценки', 'серии', 'сезона'],
    [25, 'оценок', 'серий', 'сезонов']
]) {
    assert(manager.getEpisodeSeasonSummary([], { average: 9, votes: count }, 1).includes(`${count} ${form}`));
    assert.equal(manager.countLabel(count, 'episode'), `${count} ${episodeForm}`);
    assert.equal(manager.countLabel(count, 'season'), `${count} ${seasonForm}`);
}
assert(manager.getEpisodeSeasonSummary([], { average: 9, votes: 1001 }, 1).includes('1 тыс. оценок'), 'compact thousands use the genitive plural');
manager.publicEpisodeStats = oldPublicStats;
manager.publicEpisodeStats = { movieId: 777, episodes: {} };
assert(!manager.renderEpisodesList(episodes).includes('episode-score-meter'));
assert.match(manager.getEpisodeSeasonSummary(episodes, manager.getSeasonEpisodeChartStats(episodes), 1), /^3 серии/, 'without ratings the summary counts the episodes that are out');
manager.publicEpisodeStats = oldPublicStats;
assert(css.includes(':focus-visible'));
console.log('  ✅ Season picker, community mean, score bars, defaults and safe rows');

// Real DOM tests exercise loading, keyboard selection and non-disruptive progress updates.
context.isSeriesMedia = movie => movie?.type === 'TV_SERIES';
const browser = Object.create(MovieDetailsManager.prototype);
browser.escapeHtml = escapeHtmlHelper;
browser.selectedMovie = { kinopoiskId: 777, tmdbId: 888, type: 'TV_SERIES' };
browser.publicEpisodeStats = oldPublicStats;
browser.currentEpisodeHistory = {};
browser.capturePageContext = () => ({});
browser.isPageContextCurrent = () => true;
browser.playbackController = { currentSelection: null };
const browserSeasons = [{ number: 1, episodeCount: 4, airDate: '2020-01-01' }, { number: 2, episodeCount: 2, airDate: '2020-01-01' }];
const browserDom = new JSDOM(`<div id="tab-seasons">${browser.renderSeasonsTab(browserSeasons, null, null, 888)}</div>`);
context.document = browserDom.window.document;
const detailCalls = [];
browser.tmdbService = { async getSeasonDetails(id, seasonNumber, options) {
    detailCalls.push({ id, seasonNumber, options });
    return { airDate: '2020-01-01', episodes: episodes.map(ep => ({ ...ep, seasonNumber })) };
} };
await browser.loadSelectedSeason();
assert.equal(detailCalls.length, 1, 'first selected season lazily loads once');
const liveDoc = browserDom.window.document;
const liveRow = number => liveDoc.querySelector(`.episode-row[data-episode-number="${number}"]`);
assert.equal(liveDoc.querySelectorAll('.episode-row').length, 4);
const publicBefore = browser.publicEpisodeStats;
browser.adjustPublicEpisodeScore(1, 1, 8, 10);
assert.equal(browser.publicEpisodeStats.episodes['1:1'].sum, 802);
assert.equal(browser.publicEpisodeStats.episodes['1:1'].count, 100);
browser.adjustPublicEpisodeScore(1, 3, null, 7);
assert.equal(browser.publicEpisodeStats.episodes['1:3'].avg, 7);
assert(liveDoc.querySelector('.season-browser-summary').textContent.includes('401'));
browser.adjustPublicEpisodeScore(1, 3, 7, null);
assert(!browser.publicEpisodeStats.episodes['1:3']);
browser.publicEpisodeStats = publicBefore;
browser.refreshEpisodeCommunityUI();
let statsReads = 0;
context.firebaseManager = { db: { collection(name) {
    assert.equal(name, 'seriesEpisodeStats');
    return { doc(id) { assert.equal(id, '777'); return { async get() { statsReads++; return { exists: true, data: () => publicBefore }; } }; } };
} } };
await browser.loadPublicEpisodeStats(browser.selectedMovie);
await browser.loadPublicEpisodeStats(browser.selectedMovie);
assert.equal(statsReads, 1, 'one public read per page, including guests');
assert.equal(browser.getPublicEpisodeScore(episodes[0]).avg, 8);
await browser.loadPublicEpisodeStats({ kinopoiskId: 778, type: 'movie' });
assert.equal(statsReads, 1, 'films do not read episode aggregates');
browser.pageGeneration = 2;
context.firebaseManager.db.collection = () => ({ doc: () => ({ async get() { throw new Error('permission-denied'); } }) });
await browser.loadPublicEpisodeStats(browser.selectedMovie);
assert.equal(browser.getPublicEpisodeScore(episodes[0]), null, 'failed public reads leave an empty usable catalog');
browser.pageGeneration = 3;
context.firebaseManager.db.collection = () => ({ doc: () => ({ async get() { return { exists: false }; } }) });
await browser.loadPublicEpisodeStats(browser.selectedMovie);
assert.equal(browser.getPublicEpisodeScore(episodes[0]), null, 'missing aggregate documents mean no ratings');
browser.publicEpisodeStats = publicBefore;
browser.refreshEpisodeCommunityUI();
browser.selectSeasonEpisode(2, { scroll: false });
assert(liveRow(2).classList.contains('is-hit'), 'an episode asked for by its number is marked');
await browser.handleSeasonPillSelect(2);
assert.equal(browser.seasonsBrowserSeason, 2);
assert.equal(liveDoc.querySelectorAll('.is-hit').length, 0, 'a new season starts clean');
browser.stepSeason('prev');
await new Promise(resolve => setImmediate(resolve));
assert.equal(browser.seasonsBrowserSeason, 1);
assert.equal(detailCalls.length, 2, 'returning to a loaded season uses in-memory cache');
await browser.handleSeasonPillSelect(1);
const untouchedRow = liveRow(3);
browser.currentProgressRecord = { season: 1, episode: 1, timestamp: 30, duration: 100, completed: false };
browser.currentWatchTarget = { reason: 'RESUME_IN_PROGRESS' };
browser.currentEpisodeHistory = { '1:1': { cAt: 100 } };
liveRow(1).querySelector('[data-action="toggle-episode-watched"]').focus();
browser.updateSeasonsBrowserState();
assert.equal(liveRow(3), untouchedRow, 'rows without news stay in place');
assert(liveRow(1).classList.contains('is-current'));
assert.equal(liveDoc.activeElement, liveRow(1).querySelector('[data-action="toggle-episode-watched"]'), 'focus survives a redrawn row');
assert.equal(liveDoc.activeElement.getAttribute('aria-pressed'), 'true', 'a rewatch is watched and in progress together');
assert.equal(liveRow(1).querySelector('[data-action="play-episode"]').dataset.timestamp, '30');
assert.equal(liveRow(1).querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '30.0');
browser.progressService = { async getProgress() { return { season: 1, episode: 1, timestamp: 40, duration: 100 }; } };
browser.episodeHistoryService = { async getHistory() { return { '1:1': { cAt: 100 } }; } };
browser.resolveWatchTarget = () => ({ reason: 'RESUME_IN_PROGRESS' });
await browser.refreshSeasonsProgress();
assert.equal(liveRow(3), untouchedRow, 'refresh keeps the list');
assert.equal(liveRow(1).querySelector('[data-action="play-episode"]').dataset.timestamp, '40');
browser.playbackController.currentSelection = { kinopoiskId: 777, seasonNumber: 1, episodeNumber: 2 };
browser.updateActiveEpisodePlayingState(browser.playbackController.currentSelection);
assert(liveRow(2).textContent.includes('Смотрю'), 'the episode in the player says so');
browser.updateActiveEpisodePlayingState({ kinopoiskId: 777, seasonNumber: 2, episodeNumber: 3 });
assert.equal(browser.seasonsBrowserSeason, 1, 'player switching another season does not replace browsing season');

// Marking an episode offers the earlier unseen ones; one answer, one write.
{
    let history = {};
    const writes = [];
    browser.playbackController.currentSelection = null;
    browser.updateActiveEpisodePlayingState(null);
    browser.progressService = { async getProgress() { return null; } };
    browser.episodeHistoryService = {
        async getHistory() { return history; },
        async markCompleted(id, season, episode, options) { return this.markManyCompleted(id, [{ seasonNumber: season, episodeNumber: episode }], options); },
        async markManyCompleted(id, list, options) {
            assert.equal(options.source, 'MANUAL');
            writes.push(list.map(item => item.episodeNumber));
            history = { ...history, ...Object.fromEntries(list.map(item => [`${item.seasonNumber}:${item.episodeNumber}`, { cAt: 1 }])) };
            return history;
        },
        async unmarkCompleted(id, season, episode) { history = { ...history }; delete history[`${season}:${episode}`]; return history; }
    };
    browser.currentEpisodeHistory = {};
    await browser.refreshSeasonsProgress();
    await browser.handleToggleEpisodeWatched(1, 3);
    const offer = () => liveDoc.querySelector('.episode-bulk');
    assert.deepEqual(writes, [[3]], 'the pressed episode is marked before any answer');
    assert.equal(offer().closest('.episode-row'), liveRow(3));
    assert(offer().textContent.includes('Отметить просмотренными и предыдущие: 1–2 (2 серии)?'));
    await browser.handleEarlierEpisodes(false);
    assert.equal(offer(), null);
    assert.equal(writes.length, 1, '«Только эту» writes nothing');
    assert.equal(liveDoc.activeElement, liveRow(3).querySelector('[data-action="toggle-episode-watched"]'));
    await browser.handleToggleEpisodeWatched(1, 3);
    assert.equal(offer(), null, 'taking a mark off asks nothing');
    await browser.handleToggleEpisodeWatched(1, 3);
    await browser.handleEarlierEpisodes(true);
    assert.deepEqual(writes.at(-1), [1, 2], 'the earlier ones go in one write');
    assert.equal(offer(), null);
    assert.equal(liveDoc.querySelectorAll('[data-action="toggle-episode-watched"][aria-pressed="true"]').length, 3);
    await browser.handleToggleEpisodeWatched(1, 1);
    await browser.handleToggleEpisodeWatched(1, 1);
    assert.equal(offer(), null, 'nothing earlier, no offer');

    // Two quick presses are one toggle.
    const before = writes.length;
    await browser.handleToggleEpisodeWatched(1, 2);
    await Promise.all([browser.handleToggleEpisodeWatched(1, 2), browser.handleToggleEpisodeWatched(1, 2)]);
    assert.equal(writes.length, before + 1);

    // A failed write keeps the offer, so the answer can be repeated.
    history = {};
    browser.currentEpisodeHistory = {};
    await browser.handleToggleEpisodeWatched(1, 2);
    const toasts = [];
    const showToast = context.Utils.showToast;
    context.Utils.showToast = (message, kind) => toasts.push(kind);
    const warn = console.warn;
    console.warn = () => {};
    browser.episodeHistoryService.markManyCompleted = async () => { throw new Error('storage offline'); };
    await browser.handleEarlierEpisodes(true, offer().querySelector('[data-action="mark-earlier-episodes"]'));
    console.warn = warn;
    context.Utils.showToast = showToast;
    assert.deepEqual(toasts, ['error']);
    assert(offer() && !offer().querySelector('button').disabled);
    history = {};
    browser.currentEpisodeHistory = {};
    browser.seasonsBrowserView.bulk = null;
}

// A long season: ranges of fifty, the rows around the next episode, and a jump by number.
{
    const long = Object.create(MovieDetailsManager.prototype);
    Object.assign(long, { escapeHtml: escapeHtmlHelper, capturePageContext: () => ({}), isPageContextCurrent: () => true, playbackController: { currentSelection: null } });
    long.selectedMovie = { kinopoiskId: 778, tmdbId: 889, type: 'TV_SERIES' };
    long.currentEpisodeHistory = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`1:${index + 1}`, { cAt: 1 }]));
    const longEpisodes = Array.from({ length: 120 }, (_, index) => ({ seasonNumber: 1, episodeNumber: index + 1, name: `E${index + 1}`, airDate: '2020-01-01' }));
    const longDom = new JSDOM('<div id="tab"></div>');
    context.document = longDom.window.document;
    const longDoc = longDom.window.document;
    longDoc.getElementById('tab').innerHTML = long.renderSeasonsTab([{ number: 1, episodeCount: 120, airDate: '2020-01-01', episodes: longEpisodes }], null, null, 889);
    await long.loadSelectedSeason();
    const numbers = () => [...longDoc.querySelectorAll('.episode-row')].map(row => Number(row.dataset.episodeNumber));
    const gaps = () => [...longDoc.querySelectorAll('.episode-gap > span')].map(gap => gap.textContent);
    const ranges = () => [...longDoc.querySelectorAll('[data-action="select-episode-range"]')];
    assert.deepEqual(ranges().map(button => button.textContent), ['1–50✓', '51–10010/50', '101–120']);
    assert.deepEqual(ranges().map(button => button.getAttribute('aria-pressed')), ['false', 'true', 'false']);
    assert.deepEqual([numbers()[0], numbers().at(-1)], [59, 68], 'two watched episodes and the next eight');
    assert.deepEqual(gaps(), ['Серии 51–58 просмотрены', 'Ещё 32 серии — до №100']);
    long.expandEpisodes('after');
    assert.equal(numbers().at(-1), 100);
    assert.equal(longDoc.activeElement.closest('.episode-row').dataset.episodeNumber, '69', 'focus goes on from the opened rows');
    long.expandEpisodes('before');
    assert.equal(numbers().length, 50);
    long.selectEpisodeRange(0);
    assert.deepEqual([numbers().length, gaps()], [0, ['Серии 1–50 просмотрены']], 'a watched range is one line');
    long.expandEpisodes('watched');
    assert.equal(numbers().length, 50);
    long.jumpToEpisode('117');
    assert(longDoc.querySelector('.episode-row.is-hit').dataset.episodeNumber === '117');
    assert.equal(ranges()[2].getAttribute('aria-pressed'), 'true');
    long.jumpToEpisode('999');
    assert.equal(longDoc.querySelector('.episode-row.is-hit').dataset.episodeNumber, '120', 'a number past the end goes to the last episode');
    long.jumpToEpisode('');
    assert.equal(longDoc.querySelector('.episode-row.is-hit').dataset.episodeNumber, '120');
    context.document = liveDoc;
}

// Twenty episodes, fourteen of them out: one line for all that is left, then the announced ones.
{
    const half = Object.create(MovieDetailsManager.prototype);
    Object.assign(half, { escapeHtml: escapeHtmlHelper, capturePageContext: () => ({}), isPageContextCurrent: () => true, playbackController: { currentSelection: null } });
    half.selectedMovie = { kinopoiskId: 779, tmdbId: 890, type: 'TV_SERIES' };
    half.currentEpisodeHistory = {};
    const halfEpisodes = Array.from({ length: 20 }, (_, index) => ({ seasonNumber: 1, episodeNumber: index + 1, name: `E${index + 1}`,
        airDate: index < 14 ? '2020-01-01' : `2099-01-${String(index - 12).padStart(2, '0')}` }));
    const halfDom = new JSDOM('<div id="tab"></div>');
    context.document = halfDom.window.document;
    const doc = halfDom.window.document;
    doc.getElementById('tab').innerHTML = half.renderSeasonsTab([{ number: 1, episodeCount: 20, airDate: '2020-01-01', episodes: halfEpisodes }], null, null, 890);
    await half.loadSelectedSeason();
    const gaps = () => [...doc.querySelectorAll('.episode-gap > span')].map(gap => gap.textContent);
    const last = () => Number([...doc.querySelectorAll('.episode-row')].at(-1).dataset.episodeNumber);
    assert.deepEqual([last(), gaps()], [8, ['Ещё 6 серий — до №14 · 6 серий выйдут до 7 января 2099']]);
    half.expandEpisodes('after');
    assert.deepEqual([last(), gaps()], [15, ['Ещё 5 серий выйдут до 7 января 2099']]);
    half.expandEpisodes('future');
    assert.deepEqual([last(), gaps()], [20, []]);
    assert.equal(doc.activeElement.dataset.episodeNumber, '16', 'a row without buttons takes the focus itself');
    // The season's own fields go with it.
    doc.getElementById('season-browser-ranges').innerHTML = '<span>51–100</span>';
    half.seasonsBrowserSeasons = [{ number: 1, episodes: halfEpisodes }, { number: 2, episodes: [] }];
    await half.handleSeasonPillSelect(2);
    assert.equal(doc.getElementById('season-browser-ranges').textContent, '');
    context.document = liveDoc;
}

// The code drops the season only while one season is out; an announced one keeps its number.
{
    const code = Object.create(MovieDetailsManager.prototype);
    code.getEpisodeReleaseHelpers = () => ({ getReleasedSeasons });
    code.seasonsBrowserSeasons = [{ number: 1 }];
    for (const [seasons, season, expected] of [
        [[{ number: 1 }], 1, 'E5'], [[], 1, 'E5'], [undefined, 1, 'E5'],
        [[{ number: 1, episodeCount: 8, airDate: '2020-01-01' }, { number: 2, episodeCount: 8, airDate: '2099-01-01' }], 1, 'E5'],
        [[{ number: 1, episodeCount: 8, airDate: '2020-01-01' }, { number: 2, episodeCount: 8, airDate: '2099-01-01' }], 2, 'S2E5'],
        [[{ number: 1 }, { number: 2 }], 1, 'S1E5']
    ]) {
        code.selectedMovie = { seasons };
        assert.equal(code.getEpisodeCode(season, 5), expected, JSON.stringify(seasons));
    }
}

// A series whose seasons came back empty keeps «Серии» hidden when the page is drawn again.
{
    const empty = Object.create(MovieDetailsManager.prototype);
    const shown = [];
    Object.assign(empty, { isPageContextCurrent: () => true, capturePageContext: () => ({}), resolvePrimaryTrailer: () => null,
        selectedMovie: { kinopoiskId: 5 }, renderEnrichmentSnapshot: { movieId: '5' }, setSeasonsTabVisible: visible => shown.push(visible) });
    empty.hideEmptySeasonsTab(5);
    empty.rehydrateRenderEnrichments(empty.selectedMovie);
    assert.deepEqual(shown, [false, false]);
}

// A list of seasons that comes after all brings the page back to «Серии», but not from under a reader.
{
    const outside = { document: context.document, window: context.window };
    const { window } = new JSDOM('<button class="tab-btn active" data-tab="seasons" data-open-tab="true"></button><button class="tab-btn" data-tab="about"></button>');
    window.document.addEventListener('click', ({ target }) => window.document.querySelectorAll('.tab-btn')
        .forEach(button => button.classList.toggle('active', button === target)));
    Object.assign(context, { window, document: window.document });
    const page = Object.create(MovieDetailsManager.prototype);
    const open = () => window.document.querySelector('.active').dataset.tab;
    const steps = [false, true].map(visible => { page.setSeasonsTabVisible(visible); return open(); });
    page.setSeasonsTabVisible(false);
    window.scrollY = 300;
    page.setSeasonsTabVisible(true);
    assert.deepEqual([...steps, open()], ['about', 'seasons', 'about']);
    Object.assign(context, outside);
}

// A failed load has a visible retry, with a forced fetch that can recover.
browser.tmdbService.getSeasonDetails = async () => { throw new Error('offline'); };
await browser.loadSelectedSeason(1, { forceRefresh: true });
assert(liveDoc.querySelector('[data-action="retry-season"]'));
let forced = false;
browser.tmdbService.getSeasonDetails = async (id, seasonNumber, options) => {
    forced = options.forceRefresh;
    return { episodes: episodes.map(ep => ({ ...ep, seasonNumber })) };
};
await browser.loadSelectedSeason(1, { forceRefresh: true });
assert(forced);
assert.equal(liveDoc.querySelectorAll('.episode-row').length, 4);

// A slower response for an old selection never paints over the current season.
let releaseOld;
browser.tmdbService.getSeasonDetails = (id, seasonNumber) => seasonNumber === 1
    ? new Promise(resolve => { releaseOld = resolve; })
    : Promise.resolve({ episodes: [{ ...episodes[0], seasonNumber: 2, name: 'Current season' }] });
const oldLoad = browser.loadSelectedSeason(1, { forceRefresh: true });
await browser.handleSeasonPillSelect(2, { forceRefresh: true });
releaseOld({ episodes: [{ ...episodes[0], name: 'Stale season' }] });
await oldLoad;
assert.equal(liveDoc.querySelector('.episode-title').textContent, 'Current season');
assert.equal(browser.seasonsBrowserSeason, 2);

// Returning to an in-flight season shares the fetch and still paints the latest request.
let releaseShared;
let sharedCalls = 0;
browser.seasonsBrowserCache.delete(1);
browser.tmdbService.getSeasonDetails = () => {
    sharedCalls += 1;
    return new Promise(resolve => { releaseShared = resolve; });
};
const firstShared = browser.handleSeasonPillSelect(1);
const secondShared = browser.handleSeasonPillSelect(1);
assert.equal(sharedCalls, 1);
releaseShared({ episodes: [{ ...episodes[0], name: 'Shared season' }] });
await Promise.all([firstShared, secondShared]);
assert.equal(liveDoc.querySelector('.episode-title').textContent, 'Shared season');
assert.equal(liveDoc.querySelector('#season-browser-panel').hasAttribute('aria-busy'), false);

// A forced replacement must remain cached even when the older fetch finishes last.
let releaseSuperseded, releaseReplacement;
browser.tmdbService.getSeasonDetails = () => new Promise(resolve => {
    if (!releaseSuperseded) releaseSuperseded = resolve;
    else releaseReplacement = resolve;
});
const superseded = browser.loadSelectedSeason(1, { forceRefresh: true });
const replacement = browser.loadSelectedSeason(1, { forceRefresh: true });
releaseReplacement({ episodes: [{ ...episodes[0], name: 'Replacement season' }] });
await replacement;
releaseSuperseded({ episodes: [{ ...episodes[0], name: 'Superseded season' }] });
await superseded;
assert.equal(liveDoc.querySelector('.episode-title').textContent, 'Replacement season');
assert.equal(browser.seasonsBrowserCache.get(1).episodes[0].name, 'Replacement season');

// The scale opens inside one row; arrows only move along it, a press saves.
browser.currentUser = { uid: 'user' };
browser.refreshEpisodeRows();
browser.toggleEpisodeRating(1);
const control1 = liveRow(1).querySelector('.episode-rating-control');
const radios = [...control1.querySelectorAll('[role="radio"]')];
assert.equal(radios.length, 10);
assert.equal(liveDoc.activeElement, radios[0]);
const chosen = [];
browser.changeEpisodeRating = async (button, score) => { chosen.push(score); };
browser.handleEpisodeRatingKeydown({ target: radios[0], key: 'ArrowRight', preventDefault() {} });
assert.equal(liveDoc.activeElement, radios[1]);
browser.handleEpisodeRatingKeydown({ target: radios[1], key: 'End', preventDefault() {} });
assert.equal(liveDoc.activeElement, radios[9]);
assert.deepEqual(chosen, [], 'a pass over the scale saves nothing');
browser.previewEpisodeRating(control1, 4);
assert.equal(radios.filter(button => button.classList.contains('is-preview')).length, 4, 'hover preview goes up to the hovered value');
browser.handleEpisodeRatingKeydown({ target: radios[9], key: 'Escape', preventDefault() {} });
assert.equal(liveDoc.querySelector('.episode-rating-control'), null);
assert.equal(liveDoc.activeElement.dataset.action, 'toggle-episode-rating', 'Escape returns to the button of the row');
const seasonKeys = [];
browser.handleSeasonPillSelect = async season => { seasonKeys.push(season); };
const seasonTabs = [...liveDoc.querySelectorAll('.season-tab')];
browser.handleSeasonsBrowserKeydown({ target: seasonTabs[0], key: 'ArrowRight', preventDefault() {} });
browser.handleSeasonsBrowserKeydown({ target: seasonTabs[1], key: 'Home', preventDefault() {} });
assert.deepEqual(seasonKeys, [2, 1], 'season arrows and Home load the targeted tab');
context.document = documentStub;
console.log('  ✅ Lazy cache, retry/race, navigation, keyboard and targeted progress state');

// Episode updates are independent, including before the private read completes.
context.isSeriesMedia = movie => movie?.type === 'TV_SERIES';
manager.currentUser = { uid: 'user' };
manager.selectedMovie = { kinopoiskId: 777, tmdbId: 888, type: 'TV_SERIES' };
manager.currentSeriesEpisodeRatings = null;
manager.currentPersonalRating = { rating: 8, ratingSource: 'episodes', episodeAverage: 8.4, episodesRatedCount: 12 };
const titleRating = manager.currentPersonalRating;
manager.currentRating = 8;
manager.applyOptimisticEpisodeRating(1, 1, 9);
assert.equal(manager.currentSeriesEpisodeRatings.episodes['1:1'].r, 9);
assert.equal(manager.currentPersonalRating, titleRating, 'episode writes leave the title rating untouched');
assert.equal(manager.currentRating, 8);
assert.equal(manager.getPersonalRatingDisplayValue(titleRating), 8, 'legacy average is ignored');
manager.applyOptimisticEpisodeRating(1, 1, null);
assert.equal(manager.currentSeriesEpisodeRatings.exists, false);
assert.equal(manager.currentPersonalRating, titleRating, 'last episode removal preserves the title rating');

const label = new MockElement();
const rateButton = new MockElement('button');
rateButton.querySelector = selector => selector === '.rate-movie-label' ? label : null;
manager.elements = { movieDetailsContainer: { querySelector: () => rateButton } };
manager.isPageContextCurrent = () => true;
manager.patchPersonalRating(titleRating, {});
assert.equal(label.textContent, 'Ваша оценка: 8');
manager.selectedMovie.type = 'movie';
manager.patchPersonalRating({ rating: 7 }, {});
assert.equal(label.textContent, 'Ваша оценка: 7', 'all media use the same title label');
manager.patchPersonalRating(null, {});
assert.equal(label.textContent, 'Оценить');
manager.selectedMovie.type = 'TV_SERIES';
assert(!manager.renderSeasonsTab(singleSeason, null, null, 888).includes('seriesEpisodeRatingSummary'));
assert(!manager.renderSeasonsTab(singleSeason, null, null, 888).includes('season-card__episode-average'));
manager.episodeRatingsPermissionDeniedMovieId = null;
manager.currentSeriesEpisodeRatings = { episodes: { '1:1': { r: 8 } }, exists: true };
manager.seasonsBrowserView = { season: 1, size: 0, start: 0, end: 1, from: 0, to: 1, rating: 1, bulk: null };
const ratedEpisodeHtml = manager.renderEpisodesList([{
    seasonNumber: 1, episodeNumber: 1, name: 'Pilot', airDate: '2020-01-01', runtime: 24
}]);
const ratedDoc = new JSDOM(ratedEpisodeHtml).window.document;
assert.equal(ratedDoc.querySelectorAll('[role="radiogroup"]').length, 1);
assert.equal(ratedDoc.querySelectorAll('[role="radio"]').length, 10);
assert.equal(ratedDoc.querySelector('.episode-user-rating-badge').textContent, 'Вы: 8');
assert.equal(ratedDoc.querySelector('[data-rating="8"]').getAttribute('aria-checked'), 'true');
assert(ratedDoc.querySelector('[data-action="episode-rating-remove"]'));
assert.equal(manager.getEpisodeRatingControlAccess(), 'ready');
manager.currentUser = null;
assert.equal(manager.getEpisodeRatingControlAccess(), 'guest');
manager.currentUser = { uid: 'user' };
manager.selectedMovie.kinopoiskId = null;
assert.equal(manager.getEpisodeRatingControlAccess(), 'unlinked', 'TMDB-only series cannot be rated');
assert(!manager.renderEpisodeRow({ seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-01' }).includes('toggle-episode-rating'));
manager.selectedMovie.kinopoiskId = 777;
assert(!manager.renderEpisodeRow(episodes[3]).includes('toggle-episode-rating'), 'a future episode cannot be rated');

// A denied private write rolls back only the episode state.
const beforeDeniedWrite = manager.currentSeriesEpisodeRatings;
const publicBeforeDeniedWrite = manager.publicEpisodeStats;
const beforeTitleRating = manager.currentPersonalRating;
const trigger = { setAttribute() {}, focus() {} };
const popover = {};
const control = {
    dataset: { seasonNumber: '1', episodeNumber: '1', released: 'true' },
    classList: { remove() {} },
    querySelector: selector => selector === '.episode-rating-popover' ? popover : trigger
};
manager.episodeRatingUiVersion = 0;
manager.capturePageContext = () => ({});
context.firebaseManager = { getSeriesEpisodeRatingService: () => ({
    async setEpisodeRating() { throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' }); }
}) };
let toastMessage = '';
context.Utils.showToast = message => { toastMessage = message; };
await manager.changeEpisodeRating({ closest: () => control }, 9);
assert.equal(manager.currentSeriesEpisodeRatings, beforeDeniedWrite);
assert.equal(manager.publicEpisodeStats, publicBeforeDeniedWrite, 'failed writes roll back the public optimistic contribution');
assert.equal(manager.currentPersonalRating, beforeTitleRating);
assert.equal(manager.isEpisodeRatingMutationPending, false);
assert.equal(toastMessage, i18n.get('movie_details.series_episode_rules_error'));
// Saved ratings mark watched once, and removing/changing a rating never toggles it off.
let markCalls = 0, ratingWrites = 0, refreshed = 0;
manager.currentEpisodeHistory = {};
manager.refreshSeasonsProgress = async () => { refreshed++; };
manager.episodeHistoryService = {
    async markCompleted(movieId, season, episode, options) {
        markCalls++;
        assert.equal(options.source, 'MANUAL');
        return { [`${season}:${episode}`]: { cAt: 123 } };
    },
    async unmarkCompleted() { throw new Error('rating must never unmark watched'); }
};
context.firebaseManager = { getSeriesEpisodeRatingService: () => ({
    async setEpisodeRating({ rating }) { ratingWrites++; return { state: { episodes: { '1:1': { r: rating } } } }; },
    async removeEpisodeRating() { return { state: { episodes: {} } }; }
}) };
await manager.changeEpisodeRating({ closest: () => control }, 9);
assert.equal(markCalls, 1);
assert.equal(refreshed, 1);
assert(manager.currentEpisodeHistory['1:1']);
await manager.changeEpisodeRating({ closest: () => control }, 7);
await manager.changeEpisodeRating({ closest: () => control }, null);
assert.equal(markCalls, 1);
assert(manager.currentEpisodeHistory['1:1'], 'removal preserves completion');

// Concurrent star clicks share one rating mutation and one watched write.
manager.currentEpisodeHistory = {};
let finishMark;
manager.episodeHistoryService.markCompleted = async () => {
    markCalls++;
    return new Promise(resolve => { finishMark = resolve; });
};
const rapid = manager.changeEpisodeRating({ closest: () => control }, 8);
await manager.changeEpisodeRating({ closest: () => control }, 10);
await Promise.resolve();
assert.equal(ratingWrites, 3, 'pending star clicks do not duplicate the transaction');
assert.equal(markCalls, 2);
finishMark({ '1:1': { cAt: 456 } });
await rapid;

manager.currentEpisodeHistory = {};
manager.episodeHistoryService.markCompleted = async () => { throw new Error('storage offline'); };
await manager.changeEpisodeRating({ closest: () => control }, 6);
assert.equal(manager.currentSeriesEpisodeRatings.episodes['1:1'].r, 6, 'watched failure does not roll back a saved score');
assert.equal(toastMessage, i18n.get('movie_details.series_episode_watched_error'));
const marksBeforeFuture = markCalls;
assert.equal((await manager.rateEpisodeByNumbers(1, 1, 9, { released: false })).error, 'unreleased');
assert.equal(markCalls, marksBeforeFuture);
assert.equal(manager.currentSeriesEpisodeRatings.episodes['1:1'].r, 6);
console.log('  ✅ Independent title ratings, personal badges and inline episode rating controls passed');

// The rating count-up never shows a number below zero. Chrome can hand the first frame a
// time from before the animation was set up when a long task ran in between.
{
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    const { window } = dom;
    const frames = [];
    let clock = 1000;
    window.requestAnimationFrame = callback => frames.push(callback);
    window.performance.now = () => clock;
    // Only the count-up block: the rest of the file starts the whole navigation.
    const navigationSource = fs.readFileSync(new URL('../src/shared/components/Navigation.js', import.meta.url), 'utf8');
    const countUpSource = navigationSource.slice(
        navigationSource.indexOf('// Count-up:'),
        navigationSource.lastIndexOf("if (typeof module !== 'undefined'")
    );
    assert.ok(countUpSource.includes('data-count-to'), 'the count-up block is found');
    window.Utils = utilsStub;
    window.eval(countUpSource);
    window.document.body.innerHTML = '<span class="value" data-count-to="7,4">7,4</span>';
    await new Promise(resolve => setTimeout(resolve, 0));
    // Added nodes are scanned in the next frame (batched); that scan starts the count-up.
    assert.equal(frames.length, 1, 'the scan of added nodes waits for a frame');
    frames.shift()(clock);
    const value = window.document.querySelector('.value');
    const shown = [];
    for (const frameTime of [clock - 107, clock + 100, clock + 400, clock + 700]) {
        frames.shift()?.(frameTime);
        shown.push(value.textContent);
    }
    assert.ok(shown.every(text => Number(text.replace(',', '.')) >= 0), `count-up showed ${shown.join(', ')}`);
    assert.equal(shown[0], '0,0');
    assert.equal(shown[shown.length - 1], '7,4');
    console.log('  ✅ The rating count-up starts at zero, never below it');
}

console.log('\n🎉 MovieDetails Rating + Seasons Refinement Tests Passed Successfully!\n');
