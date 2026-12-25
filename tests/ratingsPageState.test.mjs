// Behavioural tests for ratings page state handling: rater profile loading around
// auth restore, card signatures, saved filter restore, and filter reset.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import UtilsPkg from '../src/shared/utils/Utils.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// --- Minimal browser stubs (enough to import ratings.js and reach its class) ---
const domListeners = {};
const makeElement = () => ({
    value: '',
    innerHTML: '',
    textContent: '',
    style: {},
    children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(name, value) { this[`attr:${name}`] = String(value); },
    getAttribute(name) { return this[`attr:${name}`] ?? null; },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener() {},
    dispatchEvent() {},
    querySelector: () => null,
    querySelectorAll: () => []
});
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.document = {
    addEventListener: (type, callback) => { domListeners[type] = callback; },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => makeElement(),
    createDocumentFragment: () => makeElement()
};
const storage = new Map();
globalThis.localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value))
};
globalThis.chrome = { storage: { sync: { get: async () => ({}) }, local: { get: async () => ({}) } }, runtime: { getURL: p => p } };
globalThis.Utils = {
    normalizeGenres: UtilsPkg.normalizeGenres,
    genreName: UtilsPkg.genreName,
    genreNames: UtilsPkg.genreNames,
    normalizeRatingComment: value => (typeof value === 'string' ? value.trim() : ''),
    getDisplayName: profile => profile?.displayName || 'Unknown User',
    createPageStateManager: () => ({ showLoader() {}, showContent() {}, showError() {}, showSignIn() {} }),
    keepPlace: () => ({}),
    bindSpoilerReveal() {}
};

let signedIn = false;
const profileDocs = { alice: { id: 'alice', displayName: 'Alice', photoURL: 'a.png' } };
globalThis.firebaseManager = {
    getCurrentUser: () => (signedIn ? { uid: 'alice' } : null),
    getVisitor: async () => firebaseManager.getCurrentUser(),
    getUserService: () => ({
        // Mirrors UserService.getUserProfilesByIds: errors (signed out) resolve to []
        getUserProfilesByIds: async ids => (signedIn ? ids.map(id => profileDocs[id]).filter(Boolean) : [])
    })
};

process.on('unhandledRejection', () => {}); // init() runs against the stub DOM; ignore it
await import('../src/shared/components/RatingDialog.js');
await import('../src/pages/ratings/ratings.js');
// What the shared rating dialog hands to the page's save (tests/ratingDialog.test.cjs covers the dialog).
const dialogRequest = (rating, comment, existing = null) => ({
    rating, comment, review: '', existingId: existing?.id || null,
    ratingChanged: !existing?.id || rating !== existing.rating,
    commentChanged: comment !== (existing?.comment || ''),
    reviewChanged: false
});
domListeners.DOMContentLoaded();
const RatingsPageManager = window.ratingsPage.constructor;

function createPage() {
    const page = Object.create(RatingsPageManager.prototype);
    page.userProfilesMap = new Map();
    page.fetchedProfileIds = new Set();
    page.movies = [];
    page.filters = { search: '', genre: '', year: '', avgRatingFrom: 1.0, avgRatingTo: 10.0, user: '', sort: 'date-desc' };
    page.elements = {};
    page.dropdowns = {};
    page.filteredMovies = [];
    page.shownCount = RatingsPageManager.SHOWN_STEP;
    page.currentUser = { uid: 'alice' };
    page.allUsers = [];
    page.allFilms = { total: 0, years: [], genres: [] };
    page.updateResultsInfo = () => {}; // tests/ratingsFilters.test.cjs
    return page;
}

/** A grid that remembers the lines put over and under it, as Utils.retryBanner makes them. */
function listWithBanners() {
    const banners = [];
    const put = place => banner => { Object.assign(banner, { place, isConnected: true }); banners.push(banner); };
    globalThis.Utils.retryBanner = (key, onRetry, kind) => ({
        key, kind, isConnected: false,
        remove() { this.isConnected = false; },
        press() { this.remove(); onRetry(); }
    });
    return { banners, grid: { before: put('before'), after: put('after') } };
}

// 1. Profiles requested before auth is restored are retried, then shown.
{
    signedIn = false;
    const page = createPage();
    const card = { userId: 'alice', userName: 'Alice', userPhoto: 'a.png', movieId: 1, allRaters: [{ userId: 'alice' }] };
    page.movies = [card];

    await page.loadUserProfiles(page.movies);
    assert.equal(page.fetchedProfileIds.has('alice'), false, 'A failed (signed-out) lookup must not mark the profile as loaded');
    assert.equal(page.isUserInfoLoading(card), true, 'Card keeps its loading state while the profile is unknown');
    const loadingSignature = page.buildRenderSignature(card);

    signedIn = true;
    let repaints = 0;
    page.applyFilters = () => { repaints++; };
    await page.refreshMissingProfiles();
    assert.equal(page.userProfilesMap.get('alice')?.displayName, 'Alice', 'Missing profile is fetched once signed in');
    assert.equal(page.isUserInfoLoading(card), false);
    assert.equal(repaints, 1, 'Cards are repainted after missing profiles arrive');

    // Same name and photo as the fallback: the signature must still change, or the
    // diffing renderer would keep the skeleton markup.
    assert.notEqual(page.buildRenderSignature(card), loadingSignature, 'Signature reflects the loading state');

    repaints = 0;
    await page.refreshMissingProfiles();
    assert.equal(repaints, 0, 'Nothing to refresh means no repaint');
}

// 2. A signed-in lookup is conclusive: a user without a profile document is not a skeleton forever.
{
    signedIn = true;
    const page = createPage();
    const card = { userId: 'ghost', userName: 'Ghost', movieId: 2 };
    await page.loadUserProfiles([card]);
    assert.equal(page.fetchedProfileIds.has('ghost'), true);
    assert.equal(page.isUserInfoLoading(card), false, 'Profile-less user renders the fallback name, not a skeleton');
}

// Signing out or another account: nothing of the previous one's list stays, and the next one's loads.
{
    const page = createPage();
    const cards = [];
    let loads = 0;
    Object.assign(page, {
        page: { showSignIn: key => cards.push(key) },
        renderedMoviesState: new Map([['1', 'drawn']]),
        currentUser: { uid: 'alice' }, movies: [{ movieId: 1 }], currentRequestId: 4,
        isLoading: true, _moviesLoadTriggered: true,
        loadMovies: () => { loads++; }, learnAllFilms() {}, refreshMissingProfiles() {}, stopLiveUpdates() {}, hideEmptyState() {}
    });
    page.setVisitor({ uid: 'alice' });
    assert.equal(page.movies.length, 1, 'The same account keeps its list');
    page.setVisitor(null);
    assert.deepEqual(cards, ['ratings.guest']);
    assert.deepEqual([page.movies.length, page.renderedMoviesState.size, page.isLoading], [0, 0, false]);
    assert.equal(page.currentRequestId, 5, 'A load still on its way belongs to the previous account');
    assert.equal(loads, 0);
    page.setVisitor({ uid: 'bob' });
    page.setVisitor({ uid: 'bob' });
    assert.equal(loads, 1, 'The next account gets one load');
}

// A failed refresh leaves the shown list alone; without one the page says what failed.
{
    const page = createPage();
    const failures = [];
    const { banners, grid } = listWithBanners();
    let loads = 0;
    Object.assign(page, { elements: { moviesGrid: grid }, page: { showError: error => failures.push(error) }, loadMovies: () => { loads++; }, applyFilters() {} });
    const failure = Object.assign(new Error('no answer'), { code: 'unavailable' });
    page.showLoadFailure(failure);
    assert.deepEqual([failures, banners.length], [[failure], 0]);
    page.movies = [{ movieId: 1 }];
    page.showLoadFailure(failure);
    page.showLoadFailure(failure);
    assert.equal(failures.length, 1);
    assert.deepEqual(banners.map(({ key, kind, place, isConnected }) => [key, kind, place, isConnected]),
        [['errors.refresh_failed', 'warning', 'before', false], ['errors.refresh_failed', 'warning', 'before', true]]);
    banners[1].press();
    assert.equal(loads, 1, 'The line carries the retry');
}

// The next films did not load: the list says so once and asks again only by «Повторить».
{
    const page = createPage();
    const { banners, grid } = listWithBanners();
    let asked = 0;
    let answer = () => { throw Object.assign(new Error('no answer'), { code: 'unavailable' }); };
    Object.assign(page, { elements: { moviesGrid: grid }, hasMore: true, loadingMore: false, currentRequestId: 1, movies: [{ movieId: 1 }], lastMovieDoc: 'page-1', applyFilters() {} });
    firebaseManager.getMovieCacheService = () => ({ getMoviesByAvgRating: async () => { asked++; return answer(); } });
    firebaseManager.getRatingService = () => ({});
    // The end of the list is on the screen, so nothing but the failure stops the next request.
    document.hidden = true; // no picture is waited for
    document.getElementById = id => (id === 'scrollSentinel' ? { getBoundingClientRect: () => ({ top: 0 }) } : null);
    globalThis.innerHeight = 900;
    const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate); };

    page.checkToFillViewport();
    await settle();
    assert.equal(asked, 1, 'A failed page is not asked for again and again');
    assert.deepEqual(banners.map(banner => [banner.key, banner.kind, banner.place]), [['errors.more_failed', undefined, 'after']]);
    assert.equal(page.lastMovieDoc, 'page-1', 'The next try goes on from the same place');

    answer = () => ({ movies: [], lastDoc: 'page-2', hasMore: false });
    banners[0].press();
    await settle();
    assert.deepEqual([asked, page.hasMore, page.loadingMore, banners.length], [2, false, false, 1]);

    // A list loaded whole is drawn in portions, the next one as the scroll nears its end.
    const drawn = [];
    let scrolled = 0;
    Object.assign(page, { shownCount: 15, filteredMovies: Array.from({ length: 50 }, (_, index) => ({ movieId: index + 1 })), renderMovies: from => drawn.push([from, page.shownCount]) });
    document.getElementById = () => ({ getBoundingClientRect: () => ({ top: page.shownCount * 200 - scrolled }) });
    const fill = async () => { page.checkToFillViewport(); page.checkToFillViewport(); await settle(); };
    await fill();
    assert.deepEqual(drawn, [], 'The end is far: nothing is drawn ahead');
    scrolled = 1000;
    await fill();
    assert.deepEqual(drawn, [[15, 30]], 'Only the new cards are drawn');
    scrolled = 9000;
    await fill();
    assert.deepEqual(drawn, [[15, 30], [30, 45], [45, 60]]);
    // A new rating shown by a click may be further down than the drawn cards.
    page.shownCount = 15;
    page.drawUpTo(['50', '40']);
    page.drawUpTo(['3']);
    assert.deepEqual(drawn.at(-1), [undefined, 40]);
    assert.equal(drawn.length, 4);
    document.getElementById = () => null;
}

// The database sorts by date from the newest and by the community's average. It has no index of
// dates from the oldest, and the other sorts are the page's own: those read the whole list.
{
    const page = createPage();
    const server = sort => {
        page.filters.sort = sort;
        return page.getServerSortParams();
    };
    assert.deepEqual(server('date-desc'), { sortBy: 'date', sortDir: 'desc', clientOnly: false });
    assert.deepEqual(server('avg-rating-asc'), { sortBy: 'avg', sortDir: 'asc', clientOnly: false });
    for (const sort of ['date-asc', 'rating-desc', 'title-asc', 'year-desc']) {
        assert.deepEqual(server(sort), { sortBy: 'date', sortDir: 'desc', clientOnly: true }, sort);
    }
}

// Names and photos of the raters do not hold the cards back; they redraw them when they come.
{
    const page = createPage();
    const seen = [];
    let bring;
    Object.assign(page, {
        currentRequestId: 1, currentUser: { uid: 'bob' },
        loadUserProfiles: () => new Promise(resolve => { bring = resolve; }),
        mergeProviderRatingsForPage: async items => items,
        refreshFilterOptionsAndRender: () => seen.push('cards'),
        saveFirstPageToCache: () => seen.push('copy')
    });
    const raters = [{ userId: 'alice', rating: 8, comment: 'да', hasReview: true, createdAt: '2026-12-20T10:00:00Z' }];
    const service = { getMovieRatingsBatch: async () => ({ averages: {}, ratersByMovie: new Map([[1, raters]]) }) };
    const load = () => page.enrichMoviePage([{ id: '1', name: 'Film 1', avgRating: 8, ratingsCount: 1 }], service);
    const settle = () => new Promise(setImmediate);

    const [card] = await load();
    assert.deepEqual([card.movieId, card.rating, card.hasReview, card.averageRating], [1, 8, true, 8]);
    await settle();
    assert.deepEqual(seen, []);
    bring(true);
    await settle();
    assert.deepEqual(seen, ['cards', 'copy']);

    await load();
    bring(false);
    await settle();
    await load();
    page.currentRequestId = 2;
    bring(true);
    await settle();
    assert.equal(seen.length, 2, 'Nothing was asked for, or the list is another one: no repaint');

    // What the card shows is in its signature: an equal one is not drawn again.
    page.fetchedProfileIds.add('alice');
    const drawn = page.buildRenderSignature(card);
    assert.equal(page.buildRenderSignature({ ...card }), drawn);
    assert.notEqual(page.buildRenderSignature({ ...card, hasReview: false }), drawn, 'The mark of a review');
    assert.notEqual(page.buildRenderSignature({ ...card, myRating: 7 }), drawn, '«Изменить оценку» in the menu');
    assert.notEqual(page.buildRenderSignature({ ...card, allRaters: [{ ...raters[0], createdAt: '2026-12-21T10:00:00Z' }] }), drawn, 'The date in the list of raters');
}

// 3/4. Saved filters restore the average rating slider (clamped and ordered).
{
    const page = createPage();
    page.elements = { avgRatingFrom: makeElement(), avgRatingTo: makeElement() };
    page.filters.avgRatingFrom = 8;
    page.filters.avgRatingTo = 3.5;
    page.restoreFilterUI();
    assert.equal(page.filters.avgRatingFrom, 3.5);
    assert.equal(page.filters.avgRatingTo, 8);
    assert.equal(page.elements.avgRatingFrom.value, 3.5, 'Slider shows the saved lower bound');
    assert.equal(page.elements.avgRatingTo.value, 8, 'Slider shows the saved upper bound');

    page.filters.avgRatingFrom = 'bad';
    page.filters.avgRatingTo = 42;
    page.restoreFilterUI();
    assert.equal(page.filters.avgRatingFrom, 1);
    assert.equal(page.filters.avgRatingTo, 10);
}

// 5. Rebuilt genre/year lists keep the active selection visible, even before its films load.
{
    const page = createPage();
    const restored = [];
    page.updateDropdownValue = (id, value) => restored.push([id, value]);
    page.elements = { genreFilter: makeElement(), yearFilter: makeElement() };
    page.filters.genre = 'драма';
    page.filters.year = '1981';
    page.movies = [{ movie: { year: 2012, genres: ['ужасы'] } }];

    page.populateGenreFilter();
    page.populateYearFilter();
    assert.deepEqual(restored, [['genreFilter', 'драма'], ['yearFilter', '1981']]);
    assert.ok(page.elements.yearFilter.children.some(option => option.value === '1981'), 'Active year stays selectable');
    assert.ok(page.elements.genreFilter.children.some(option => option.value === 'драма'), 'Active genre stays selectable');
}

// 6. "Сбросить" also resets the sort dropdown label and persists the defaults; another order is asked for.
{
    const page = createPage();
    const updated = [];
    let reloadContext = null;
    page.updateDropdownValue = (id, value) => updated.push([id, value]);
    page.loadMovies = context => { reloadContext = context; };
    page.filters.sort = 'avg-rating-asc';
    page.loadedQuery = page.serverQuery();
    page.hasMore = true;
    page.clearFilters();
    assert.ok(updated.some(([id, value]) => id === 'sortFilter' && value === 'date-desc'), 'Sort label returns to the default');
    assert.equal(JSON.parse(localStorage.getItem('ratingsPageFilters')).sort, 'date-desc');
    assert.equal(reloadContext, 'filterChange');
}

// 7. While the average-rating range filter is active the client sorts like the server.
{
    const page = createPage();
    page.filters.sort = 'title-asc';
    assert.deepEqual(page.getServerSortParams(), { sortBy: 'date', sortDir: 'desc', clientOnly: true });

    page.filters.avgRatingFrom = 6;
    assert.equal(page.getEffectiveSortKey(), 'avg-rating-desc', 'Range filter fixes the sort to average rating');
    assert.deepEqual(page.getServerSortParams(), { sortBy: 'avg', sortDir: 'desc', clientOnly: false },
        'No "load every page" client sort while the server orders by avgRating');
    assert.equal(page.filters.sort, 'title-asc', "The user's own sort choice is kept for later");

    const movies = [
        { movieId: 1000, averageRating: 7, movie: { name: 'A' } },
        { movieId: 999, averageRating: 7, movie: { name: 'B' } },
        { movieId: 5, averageRating: 9, movie: { name: 'C' } }
    ];
    page.sortMovies(movies);
    // avgRating desc, then documentId desc as strings: '999' > '1000'
    assert.deepEqual(movies.map(m => m.movieId), [5, 999, 1000], 'Order matches orderBy(avgRating desc, documentId desc)');

    page.filters.avgRatingFrom = 1;
    assert.equal(page.getEffectiveSortKey(), 'title-asc', 'Clearing the filter restores the chosen sort');
}

// 8. Toasts and menu labels come from the locale files.
{
    const { locales } = await import('../src/shared/i18n/locales.js');
    assert.ok(locales.ru.ratings.sort.locked_by_avg_filter && locales.en.ratings.sort.locked_by_avg_filter);

    const active = fs.readFileSync(path.join(projectRoot, 'src/pages/ratings/ratings.js'), 'utf8');
    assert.doesNotMatch(active, /Utils\.showToast\('[^']*'/, 'No hard-coded toast text in active handlers');
    assert.doesNotMatch(active, /\balert\(/, 'Rating errors use toasts, not alert()');
    assert.doesNotMatch(active, /(?:in)?active: '(?:Remove from|Add to) /, 'Menu labels are not hard-coded English');
}

// Dead code stays removed and remaining page texts are localized.
{
    const { locales } = await import('../src/shared/i18n/locales.js');
    const source = fs.readFileSync(path.join(projectRoot, 'src/pages/ratings/ratings.js'), 'utf8');
    const html = fs.readFileSync(path.join(projectRoot, 'src/pages/ratings/ratings.html'), 'utf8');

    for (const dead of ['enrichRatingsWithMovieData', 'toggleWatchlist(', 'showMovieDetails', 'closeModal(',
        'allRawRatings', 'currentMode', 'CACHE_LIFETIME', 'console.trace', 'some_suspicious_id', 'this.debug']) {
        assert.ok(!source.includes(dead), `Dead code stays removed: ${dead}`);
    }

    // Every ratings.* key the page and its HTML use exists in both locales
    const lookup = (locale, key) => key.split('.').reduce((node, part) => node?.[part], locales[locale].ratings);
    const usedKeys = new Set([
        ...[...source.matchAll(/this\.text\('([\w.]+)'/g)].map(m => m[1]),
        ...[...html.matchAll(/data-i18n="(?:\[[\w-]+\])?ratings\.([\w.]+)"/g)].map(m => m[1])
    ]);
    assert.ok(usedKeys.size > 20, 'Page texts go through the locale files');
    for (const key of usedKeys) {
        for (const locale of ['en', 'ru']) {
            assert.equal(typeof lookup(locale, key), 'string', `${locale}.ratings.${key} exists`);
        }
    }

    // No hard-coded UI sentences left in the page script
    for (const pattern of [/'Please sign in/, /Edit Rating:/, /'No comment'/, /`Search: /, /`Showing /, /'Все оценки'/,
        /`Firebase setup failed/, /'Loading timed out/, /'Unknown User'/]) {
        assert.doesNotMatch(source, pattern, `Hard-coded text removed: ${pattern}`);
    }

    // Placeholders are filled in
    const page = createPage();
    assert.equal(page.text('results.count', { count: 3, total: 8 }), 'Showing 3 of 8 movies');
    assert.equal(page.text('active_filters.rating', { from: '5.0', to: '9.0' }), 'Rating: 5.0 – 9.0');
}

// --- New ratings arriving while the page is open ---

// L1. A rating write keeps the Ratings page cache (only the popup cache is dropped).
{
    const removed = [];
    const previousChrome = globalThis.chrome;
    globalThis.chrome = { ...previousChrome, storage: { ...previousChrome.storage, local: {
        get: async () => { throw new Error('must not read all of chrome.storage.local'); },
        getKeys: async () => ['recent_ratings_cache', 'ratings_cache_alice', 'theme'],
        remove: async keys => { removed.push(...[keys].flat()); }
    } } };
    const { default: RatingService } = await import('../src/shared/services/RatingService.js');
    await new RatingService({ db: null }).invalidateRatingsCache('alice');
    assert.deepEqual(removed, ['recent_ratings_cache'], 'ratings_cache_{uid} survives a rating write');
    globalThis.chrome = previousChrome;
}

function createLivePage() {
    const page = createPage();
    page.BATCH_SIZE = 8;
    page.currentRequestId = 1;
    page.pendingLiveMovies = new Map();
    page.recentLocalEdits = new Map();
    page.liveSeenTimestamps = null;
    page.liveBaselineMinTs = 0;
    page.elements = { livePill: makeElement(), livePillText: makeElement() };
    page.elements.livePill.hidden = true;
    return page;
}
const doc = (id, seconds, extra = {}) => ({ id: String(id), kinopoiskId: id, lastRatingUpdatedAt: { seconds }, ...extra });

// L2. Listener: baseline ignored, fresh ratings queued, slide-ins and own edits skipped.
{
    const page = createLivePage();
    let processed = 0;
    page.processPendingLiveMovies = () => { processed++; };

    page.handleLiveSnapshot([doc(1, 300), doc(2, 200), doc(3, 100)]);
    assert.equal(page.pendingLiveMovies.size, 0, 'The first snapshot is the state already on screen');

    page.recentLocalEdits.set('5', Date.now());
    page.handleLiveSnapshot([doc(4, 400), doc(5, 390), doc(1, 300), doc(2, 200), doc(6, 50)]);
    assert.deepEqual([...page.pendingLiveMovies.keys()], ['4'], 'Only the genuinely new rating is queued');
    assert.equal(processed, 1);

    page.handleLiveSnapshot([doc(4, 400), doc(1, 300)]);
    assert.equal(processed, 1, 'An unchanged snapshot queues nothing');
    page.handleLiveSnapshot([doc(2, 500), doc(4, 400)]);
    assert.ok(page.pendingLiveMovies.has('2'), 'A re-rated loaded film is queued again');
}

// L3. Insert directly at the top of the default list, otherwise show the pill.
{
    const page = createLivePage();
    let applied = 0;
    page.applyPendingLiveMovies = () => { applied++; };
    page.pendingLiveMovies.set('7', doc(7, 700));

    globalThis.scrollY = 0;
    document.hidden = false;
    page.processPendingLiveMovies();
    assert.equal(applied, 1, 'At the top of "newest first" the film is inserted directly');

    globalThis.scrollY = 900;
    page.processPendingLiveMovies();
    assert.equal(applied, 1, 'Scrolled down: no grid shift');
    assert.equal(page.elements.livePill.hidden, false, 'The pill appears instead');
    assert.equal(page.elements.livePillText.textContent, 'New ratings: 1 · Show');

    globalThis.scrollY = 0;
    page.filters.sort = 'title-asc';
    page.processPendingLiveMovies();
    assert.equal(applied, 1, 'Other sorts never reorder on their own');
    page.filters.sort = 'date-desc';

    document.hidden = true;
    page.processPendingLiveMovies();
    assert.equal(applied, 1, 'A hidden tab waits for the user to come back');
    document.hidden = false;
}

// L4. Applying live films merges them by ID, marks them, and keeps the cache current.
{
    const page = createLivePage();
    page.movies = [{ movieId: 1, movie: { kinopoiskId: 1, name: 'Old' } }];
    page.pendingLiveMovies.set('1', doc(1, 900));
    page.pendingLiveMovies.set('9', doc(9, 950));
    page.liveSeenTimestamps = new Map();
    const marked = [];
    let saved = null;
    globalThis.firebaseManager.getMovieCacheService = () => ({ mergeMovieMetadata: (primary, fallback) => ({ ...fallback, ...primary }) });
    globalThis.firebaseManager.getRatingService = () => ({});
    page.enrichMoviePage = async movies => movies.map(m => ({
        movieId: Number(m.kinopoiskId), movie: { ...m, name: `Film ${m.kinopoiskId}` }, allRaters: []
    }));
    page.extractAndPopulateUsers = () => {};
    page.populateYearFilter = () => {};
    page.populateGenreFilter = () => {};
    page.applyFilters = () => { page.filteredMovies = [...page.movies]; };
    page.saveRatingsToCache = items => { saved = items; };
    page.highlightMovies = keys => marked.push(...keys);
    page.hydrateMissingMetadata = () => {}; // covered separately below

    await page.applyPendingLiveMovies();
    assert.deepEqual(page.movies.map(m => m.movieId).sort(), [1, 9], 'Existing film replaced, new film added once');
    assert.equal(page.movies.find(m => m.movieId === 1).movie.name, 'Film 1');
    assert.deepEqual(marked.sort(), ['1', '9'], 'Both films get the "new" mark');
    assert.ok(saved, 'Default first screen cache is refreshed');
    assert.equal(page.pendingLiveMovies.size, 0);
    assert.equal(page.elements.livePill.hidden, true);

    // A server page that returns a live-inserted film again does not duplicate it
    page.mergeMoviesById([{ movieId: 9, movie: { kinopoiskId: 9 } }]);
    assert.equal(page.movies.filter(m => m.movieId === 9).length, 1);
}

// L5. Returning to the page re-reads the first page and queues only real changes.
{
    const page = createLivePage();
    page.movies = [
        { movieId: 1, ratingsCount: 2, movie: { kinopoiskId: 1, lastRatingUpdatedAt: { seconds: 100 } } },
        { movieId: 2, ratingsCount: 1, movie: { kinopoiskId: 2, lastRatingUpdatedAt: { seconds: 100 } } },
        { movieId: 3, ratingsCount: 1, movie: { kinopoiskId: 3, lastRatingUpdatedAt: { seconds: 100 } } }
    ];
    page.recentLocalEdits.set('3', Date.now());
    page.processPendingLiveMovies = () => {};
    globalThis.firebaseManager.getMovieCacheService = () => ({
        getMoviesByAvgRating: async () => ({ movies: [
            doc(8, 400, { ratingsCount: 1 }), // new film
            doc(1, 100, { ratingsCount: 2 }), // unchanged
            doc(2, 300, { ratingsCount: 2 }), // re-rated by someone
            doc(3, 350, { ratingsCount: 1 }) // the user's own edit from this page
        ] })
    });
    await page.revalidateFirstPage();
    assert.deepEqual([...page.pendingLiveMovies.keys()].sort(), ['2', '8']);
}

// L6. A comment-only edit keeps the card's position; a new score moves it.
{
    const makeSavePage = () => {
        const page = createLivePage();
        page.currentUser = { uid: 'alice' };
        const createdAt = new Date('2026-01-01T00:00:00Z');
        page.movies = [{
            movieId: 5, rating: 7, myRating: 7, myComment: 'ok', createdAt,
            allRaters: [{ userId: 'alice', rating: 7, comment: 'ok' }],
            movie: { kinopoiskId: 5, name: 'Film', lastRatingUpdatedAt: createdAt }
        }];
        page.filteredMovies = page.movies;
        page.applyFilters = () => {};
        return { page, createdAt };
    };
    const existing = { id: 'alice_5', rating: 7, comment: 'ok' };
    const commentOnly = makeSavePage();
    commentOnly.page.showRating(commentOnly.page.movies[0].movie, dialogRequest(7, 'better words', existing));
    const item = commentOnly.page.movies[0];
    assert.equal(item.myComment, 'better words');
    assert.equal(item.createdAt, commentOnly.createdAt, 'Comment-only edit keeps the sort date');
    assert.equal(item.movie.lastRatingUpdatedAt, commentOnly.createdAt);
    assert.equal(commentOnly.page.recentLocalEdits.has('5'), false, 'The server will not report a comment-only edit');

    const newScore = makeSavePage();
    newScore.page.showRating(newScore.page.movies[0].movie, dialogRequest(9, 'better words', existing));
    assert.notEqual(newScore.page.movies[0].createdAt, newScore.createdAt, 'A new score moves the card to the top');
    assert.equal(newScore.page.recentLocalEdits.has('5'), true, 'Its listener echo will not be marked as new');

    // The mark of a review belongs to the rating the card shows: from now on, the one just saved.
    const review = makeSavePage();
    const [card] = review.page.movies;
    card.hasReview = true;
    card.allRaters.unshift({ userId: 'bob', rating: 5, hasReview: true });
    const save = fields => review.page.showRating(card.movie, { ...dialogRequest(7, 'ok', existing), ...fields });
    save({});
    assert.equal(card.hasReview, false, 'Someone else wrote that review');
    save({ review: 'Long text', reviewChanged: true });
    assert.deepEqual([card.hasReview, card.allRaters.at(-1).hasReview], [true, true]);
    save({});
    assert.equal(card.hasReview, true, 'A change of the score keeps the review');
    save({ review: '', reviewChanged: true });
    assert.equal(card.hasReview, false);
}

// L7. Legacy aggregate metadata is ignored: title score and text edits change the
// title's card without touching private episode ratings.
{
    const makeEpisodeSavePage = () => {
        const page = createLivePage();
        page.currentUser = { uid: 'alice' };
        page.userProfilesMap.set('alice', { displayName: 'Alice', photoURL: 'a.png' });
        page.movies = [{
            id: 'alice_77', movieId: 77, rating: 8, myRating: 8, myComment: 'old comment',
            myRatingSource: 'episodes', myEpisodeAverage: 8.4, myEpisodesRatedCount: 12,
            allRaters: [{
                id: 'alice_77', userId: 'alice', rating: 8, comment: 'old comment',
                ratingSource: 'episodes', episodeAverage: 8.4, episodesRatedCount: 12
            }],
            movie: { kinopoiskId: 77, name: 'Series', type: 'TV_SERIES' }
        }];
        page.filteredMovies = page.movies;
        page.applyFilters = () => {};
        page.recentLocalEdits = new Map();
        return page;
    };
    globalThis.firebaseManager.getSeriesEpisodeRatingService = () => {
        throw new Error('Title editing must not access episode ratings');
    };

    const stored = { id: 'alice_77', rating: 8, comment: 'old comment' };
    const commentEdit = makeEpisodeSavePage();
    commentEdit.showRating(commentEdit.movies[0].movie, dialogRequest(8, 'new comment', stored));
    assert.deepEqual(commentEdit.getMyRating(commentEdit.movies[0]), { rating: 8, comment: 'new comment' });

    const scoreEdit = makeEpisodeSavePage();
    scoreEdit.showRating(scoreEdit.movies[0].movie, dialogRequest(9, 'new comment', stored));
    assert.deepEqual(scoreEdit.getMyRating(scoreEdit.movies[0]), { rating: 9, comment: 'new comment' });
}

// --- Films whose movie document has no title/poster ---

// M1. A first rating stores the film metadata in Firestore even before the
// aggregate trigger has marked the document as community-rated.
{
    const { default: MovieCacheService } = await import('../src/shared/services/MovieCacheService.js');
    const writes = [];
    const localWrites = [];
    const fakeDb = {
        collection: () => ({
            doc: id => ({
                get: async () => ({ exists: false, data: () => ({}) }),
                set: async (data, options) => writes.push({ id, data, options })
            })
        })
    };
    globalThis.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
    const service = new MovieCacheService({ db: fakeDb });
    service.setLocalMovieCache = async (id, data) => localWrites.push({ id, data });
    service.saveToLocalStorage = () => {};

    await service.cacheMovie({ kinopoiskId: 77, name: 'Вавилон', posterUrl: 'p.jpg', avgRating: 9 }, true);
    assert.equal(writes.length, 1, 'isRated writes to Firestore before hasCommunityRating exists');
    assert.equal(writes[0].id, '77');
    assert.equal(writes[0].data.name, 'Вавилон');
    assert.equal('avgRating' in writes[0].data, false, 'Aggregate fields are never written by the client');
    assert.deepEqual(writes[0].options, { merge: true });
    assert.equal(localWrites[0].id, '77', 'Rated metadata also retains its complete browser-local DTO');
    assert.equal(localWrites[0].data.name, 'Вавилон');

    await service.cacheMovie({ kinopoiskId: 78, name: 'Unrated', posterUrl: 'p.jpg' });
    assert.equal(writes.length, 1, 'Unrated films still stay out of Firestore');
    assert.equal(localWrites[1].id, '78');
    globalThis.MovieCacheService = MovieCacheService;
}

// M2. The ratings page fills such cards from local caches, then the Kinopoisk API,
// stores the metadata (isRated), and tries each film only once.
{
    const page = createLivePage();
    page.movies = [
        { movieId: 1, movie: { kinopoiskId: 1, avgRating: 6, ratingsCount: 1 } },
        { movieId: 2, movie: { kinopoiskId: 2, avgRating: 5, ratingsCount: 1 } },
        { movieId: 3, movie: { kinopoiskId: 3, name: 'Complete', posterUrl: 'c.jpg' } }
    ];
    const stored = [];
    const apiCalls = [];
    let repaints = 0;
    globalThis.firebaseManager.getMovieCacheService = () => ({
        // The Firestore documents are the incomplete ones: only local caches are read
        getLocalCachedMovies: async ids => {
            assert.deepEqual(ids, ['1', '2'], 'Only incomplete films are looked up');
            return { 1: { kinopoiskId: 1, name: 'Local film', posterUrl: 'l.jpg' } };
        },
        cacheMovie: async (movie, isRated) => { stored.push({ id: movie.kinopoiskId, name: movie.name, isRated }); }
    });
    globalThis.firebaseManager.getKinopoiskService = () => ({
        getMovieById: async id => { apiCalls.push(id); return { kinopoiskId: id, name: 'API film', posterUrl: 'a.jpg', genres: ['драма'] }; }
    });
    page.populateYearFilter = () => {};
    page.populateGenreFilter = () => {};
    page.applyFilters = () => { repaints++; page.filteredMovies = [...page.movies]; };
    page.saveRatingsToCache = () => {};

    await page.hydrateMissingMetadata();
    assert.deepEqual(apiCalls, [2], 'The API is used only for films missing from local caches');
    assert.equal(page.movies[0].movie.name, 'Local film');
    assert.equal(page.movies[1].movie.name, 'API film');
    assert.equal(page.movies[1].movie.avgRating, 5, 'Aggregates on the card are kept');
    assert.deepEqual(stored.sort((a, b) => a.id - b.id), [
        { id: 1, name: 'Local film', isRated: true },
        { id: 2, name: 'API film', isRated: true }
    ], 'Both films are repaired in Firestore');
    assert.equal(repaints, 1, 'Cards are repainted once');

    page.movies[1].movie.name = '';
    await page.hydrateMissingMetadata();
    assert.deepEqual(apiCalls, [2], 'A film is tried at most once per page session');

    const source = fs.readFileSync(path.join(projectRoot, 'src/pages/ratings/ratings.js'), 'utf8');
    assert.match(source, /card\.classList\.contains\('mc-is-loading'\) && !newCardHTML\.classList\.contains\('mc-is-loading'\)[\s\S]{0,400}card\.replaceWith\(newCardHTML\)/,
        'A placeholder card is replaced as a whole once metadata arrives');
    for (const call of ['this.hydrateMissingMetadata(enrichedMovies)', 'this.hydrateMissingMetadata(enrichedBatch)', 'this.hydrateMissingMetadata(enriched)']) {
        assert.ok(source.includes(call), `Hydration runs after: ${call}`);
    }
}

// 3. Init restores saved filters before the cached render, which persists filters.
{
    const source = fs.readFileSync(path.join(projectRoot, 'src/pages/ratings/ratings.js'), 'utf8');
    const initBody = source.slice(source.indexOf('async init() {'), source.indexOf('initializeElements() {'));
    assert.ok(
        initBody.indexOf('this.loadFiltersFromStorage()') < initBody.indexOf('await this.loadCachedRatings()'),
        'Saved filters load before the cached render'
    );
    assert.ok(
        initBody.indexOf('this.initializeCustomDropdowns()') < initBody.indexOf('this.loadFiltersFromStorage()'),
        'Dropdowns exist before saved filters update their labels'
    );
}

// H1. A rating shows on its card at once; after a failed write only that card goes back.
// (When the dialog calls these is in tests/ratingDialog.test.cjs.)
{
    const page = createPage();
    page.currentUser = { uid: 'alice' };
    page.recentLocalEdits = new Map();
    page.renderedMoviesState = new Map();
    page.userProfilesMap.set('alice', { id: 'alice', displayName: 'Alice', photoURL: 'a.png' });
    page.applyFilters = () => {};
    const original = { movieId: 1, movie: { kinopoiskId: 1, name: 'A' }, rating: 5, myRating: 5, allRaters: [{ userId: 'alice', rating: 5 }] };
    page.movies = [original, { movieId: 2, movie: { kinopoiskId: 2, name: 'B' } }];
    page.filteredMovies = page.movies;

    let profileReads = 0;
    globalThis.firebaseManager.getUserService = () => ({ getUserProfile: async () => { profileReads++; return null; } });

    const undo = page.showRating(original.movie, dialogRequest(9, 'Great'));
    assert.equal(profileReads, 0, 'The already loaded profile is reused instead of re-read on every save');
    assert.equal(page.movies[0].myRating, 9, 'The card updates optimistically');

    // A page arriving while the write is in flight must survive the rollback
    page.movies.push({ movieId: 3, movie: { kinopoiskId: 3, name: 'C' } });
    undo();
    assert.deepEqual(page.movies.map(item => item.movieId), [1, 2, 3], 'Other cards and later pages are kept');
    assert.equal(page.movies[0].myRating, 5, 'The failed card returns to its previous rating');
    assert.equal(page.movies[0].allRaters[0].rating, 5);
    assert.equal(page.recentLocalEdits.has('1'), false);

    // A film without a card gets one, with a temporary ID until its rating is stored.
    const film = { kinopoiskId: 7, name: 'New' };
    const takeOff = page.showRating(film, dialogRequest(8, ''));
    page.adoptRatingId(film, 'alice_7');
    assert.equal(page.movies[0].id, 'alice_7');
    takeOff();
    assert.deepEqual(page.movies.map(item => item.movieId), [1, 2, 3]);
}

// H2. Filter option lists are rebuilt only when their values change.
{
    const page = createPage();
    const list = makeElement();
    page.dropdowns = { yearFilter: { list, hiddenSelect: makeElement(), trigger: makeElement(), optionsKey: null } };
    const select = makeElement();
    const items = [{ value: '2001', label: '2001' }];
    assert.equal(page.setDropdownOptions('yearFilter', select, 'All', items), true);
    assert.equal(page.setDropdownOptions('yearFilter', select, 'All', items), false, 'Unchanged options are not rebuilt');
    assert.equal(page.setDropdownOptions('yearFilter', select, 'All', [...items, { value: '1999', label: '1999' }]), true);
}

// Provider ratings: a value found at any moment reaches its card, and a person's score never stands in for it.
{
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    globalThis.ProviderRatingsBackfill = require('../src/shared/services/ProviderRatingsBackfill.js');
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const previousGetService = globalThis.firebaseManager.getKinopoiskService;
    const film = (id, name = `Film ${id}`) => ({ kinopoiskId: id, name });

    // Cards are drawn with what this browser knows; an answer reaches them however late it is.
    {
        let release;
        let asked = 0;
        globalThis.firebaseManager.getKinopoiskService = () => ({
            scrapeMoviePageRatingsOffscreen: (id, options) => {
                asked++;
                options.onPartial?.({ kpRating: 5.4, kpVotes: 621, imdbRating: 0, imdbVotes: 0, imdbAnswered: false });
                return new Promise(resolve => { release = resolve; });
            }
        });
        const page = createPage();
        let renders = 0;
        page.applyFilters = () => { renders += 1; };
        const merged = await page.mergeProviderRatingsForPage([film(9147477)]);
        assert.equal(merged[0].kpRating, undefined);
        assert.equal(asked, 0, 'Only drawn cards are looked up');

        const looking = page.backfillProviderRatings(merged);
        await sleep(0);
        await sleep(60);
        assert.equal(renders, 0, 'A film that is not in the list yet has nothing to redraw');
        assert.equal((await page.mergeProviderRatingsForPage([film(9147477)]))[0].kpRating, 5.4, 'The Kinopoisk rating does not wait for the hidden page');
        page.movies = merged.map(movie => ({ movieId: movie.kinopoiskId, movie }));
        release({ kpRating: 5.4, kpVotes: 621, imdbRating: 5.1, imdbVotes: 2007, imdbAnswered: true });
        await looking;
        await sleep(60);
        assert.equal(renders, 1, 'A late answer redraws the list');
        assert.equal(page.foundProviderRatings['kp:9147477'].imdbRating, 5.1);

        let reads = 0;
        page.loadSharedProviderRatings = async () => { reads++; return {}; };
        await page.backfillProviderRatings(merged);
        assert.deepEqual([asked, reads], [1, 0], 'A repaint asks nothing about a film already looked up');
    }

    // The answer came before the batch: the next render still applies it.
    {
        const page = createPage();
        page.publishProviderRatings(2950, { kpRating: 8.4, imdbRating: 7.8, votes: {} });
        page.movies = [{ movieId: 2950, movie: film(2950, 'Пробуждение') }];
        page.sortMovies = () => {};
        page.renderMovies = () => {};
        page.updateResultsInfo = () => {};
        page.renderActiveTags = () => {};
        page.saveFiltersToStorage = () => {};
        page.parseMyRatingRange = () => null;
        page.applyFilters();
        assert.equal(page.movies[0].movie.kpRating, 8.4);
        assert.equal(page.movies[0].movie.imdbRating, 7.8);
        assert.equal(page.filteredMovies[0].movie.imdbRating, 7.8);
    }

    // A failed hidden page does not record IMDb as checked.
    {
        const persisted = [];
        globalThis.RatingsRefreshService = class { async persistCardRatingPatch(id, record) { persisted.push(record); } };
        globalThis.firebaseManager.getKinopoiskService = () => ({
            scrapeMoviePageRatingsOffscreen: async () => ({ kpRating: 7, kpVotes: 1, imdbRating: 0, imdbVotes: 0, imdbAnswered: false })
        });
        const page = createPage();
        await page.backfillProviderRatings([film(1)]);
        assert.equal(persisted[0].imdbChecked, false);
        delete globalThis.RatingsRefreshService;
    }
    globalThis.firebaseManager.getKinopoiskService = previousGetService;
}

// «Back» from a film: this tab kept the whole list, other visits start with the copy's first page.
{
    const kept = new Map();
    globalThis.sessionStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
    const local = chrome.storage.local;
    const read = [];
    const film = id => ({ movieId: id, rating: 7, allRaters: [], movie: { kinopoiskId: id, name: `Film ${id}`, persons: ['heavy'] } });
    chrome.storage.local = { get: async keys => {
        read.push(...[].concat(keys));
        return keys[0] === 'user' ? { user: { uid: 'alice' } } : { ratings_cache_alice: { ratings: [film(1)], timestamp: 5 } };
    } };
    const open = async count => {
        const page = createPage();
        Object.assign(page, { BATCH_SIZE: 12, firstBatchSize: count, page: { showContent() {} }, loadSharedProviderRatings: async () => ({}), applyFilters() {}, populateYearFilter() {}, populateGenreFilter() {} });
        await page.loadCachedRatings();
        return page;
    };

    const left = createPage();
    Object.assign(left, { BATCH_SIZE: 12, currentUser: { uid: 'alice' }, movies: Array.from({ length: 30 }, (_, index) => film(index + 1)) });
    left.keepLeftList();
    assert.equal(kept.get('ratings_left').includes('heavy'), false, 'without what only the film\'s own page shows');

    const back = await open(24);
    assert.equal(back.movies.length, 24, 'as many as the place needs, at once');
    assert.equal(read.includes('ratings_cache_alice'), false);
    assert.equal((await open(12)).movies.length, 1, 'a visit of its own: the first page');

    kept.set('ratings_left', kept.get('ratings_left').replace('"uid":"alice"', '"uid":"bob"'));
    assert.equal((await open(24)).movies.length, 1, 'the list of another account is not shown');

    left.movies = left.movies.slice(0, 12);
    kept.clear();
    left.keepLeftList();
    assert.equal(kept.size, 0, 'the first page alone is in the copy already');
    chrome.storage.local = local;
}

console.log('Ratings page state tests passed');
process.exit(0);
