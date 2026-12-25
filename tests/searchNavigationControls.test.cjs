const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
    constructor() {
        this.listeners = {};
        this.attributes = {};
        this.dataset = {};
        this.style = {};
        this.value = '';
        this.children = [];
        const classes = new Set();
        this.classList = {
            add: (...names) => names.forEach(name => classes.add(name)),
            remove: (...names) => names.forEach(name => classes.delete(name)),
            contains: name => classes.has(name),
            toggle(name) { if (classes.has(name)) { classes.delete(name); return false; } classes.add(name); return true; }
        };
    }
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
    emit(type, options = {}) {
        for (const handler of this.listeners[type] || []) handler({ target: this, button: 0, preventDefault() {}, stopPropagation() {}, ...options });
    }
    setAttribute(name, value) {
        this.attributes[name] = String(value);
        if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value);
    }
    getAttribute(name) { return this.attributes[name]; }
    contains(target) { return target === this; }
    focus() { this.focused = true; }
    appendChild(child) { this.children.push(child); }
    replaceChildren(...children) { this.children = children; }
    querySelector(selector) {
        if (selector.includes('data-i18n')) return this.label;
        return this.children.find(child => selector.includes(child.getAttribute('data-filter-id')));
    }
    querySelectorAll() { return this.children; }
    set innerHTML(value) { this.children = []; this.html = value; }
}

const elements = {};
const document = new Element();
document.getElementById = id => elements[id] || null;
document.querySelectorAll = () => [];
const savedFilters = JSON.stringify({ yearFrom: '1995', yearTo: '2010', genres: [{ id: 'genre-drama', state: 'exclude' }], countries: [{ id: 'country-us', state: 'include' }] });
const context = vm.createContext({
    console, URLSearchParams, Date,
    document,
    window: {
        addEventListener() {},
        location: { pathname: '/src/pages/search/search.html', search: '', replace(url) { this.redirect = url; } },
        history: { replaceState(state, title, url) { this.url = url; } }
    },
    chrome: { runtime: { getURL: value => value } },
    firebaseManager: { savedUserId: async () => null, getVisitor: async () => ({ uid: 'test' }), isAuthenticated: () => true, getCurrentUser: () => ({ uid: 'test' }) },
    localStorage: { getItem: () => savedFilters },
    i18n: { get: key => ({ 'search.filters_btn': 'Фильтры', 'random.genres.drama': 'Драма', 'random.countries.us': 'США' })[key] || key, locales: { ru: { random: { genres: { drama: 'Драма' }, countries: { us: 'США' } } } } },
    Utils: { showToast() {} }
});
context.DiscoveryFilters = { getOptions: () => ({
    genres: [{ labelKey: 'random.genres.drama', value: 'Драма', label: 'Драма' }],
    countries: [{ labelKey: 'random.countries.us', value: 'США', label: 'США' }]
}) };
context.FilterChoice = {
    setState(item, state) { item.setAttribute('data-filter-state', state); },
    enhanceGroup() {},
    enhanceSummary() {}
};
context.RangeControl = { enhance: () => ({ syncFromNative() {} }) };
context.MovieCardActions = class { bind() {} };
context.window.firebaseManager = context.firebaseManager;
const searchSource = fs.readFileSync('src/pages/search/search.js', 'utf8');
vm.runInContext(searchSource.replace(/^import .*;\r?\n/gm, '') + '\nthis.SearchManager = SearchManager;', context);
vm.runInContext(fs.readFileSync('src/shared/components/Navigation.js', 'utf8') + '\nthis.Navigation = Navigation;', context);

async function checkRoutes() {
    for (const route of ['?q=Alien', '?query=Alien', '', '?movieId=42&autoplay=true', '?type=series',
        '?sourceUrl=https%3A%2F%2Fexample.test', '?sourceUrl=https%3A%2F%2Fexample.test&q=Alien']) {
        context.window.location.search = route;
        context.window.location.redirect = null;
        context.window.history.url = null;
        const manager = Object.create(context.SearchManager.prototype);
        manager.elements = { searchInput: new Element(), yearFromFilter: new Element(), yearToFilter: new Element(), genreCheckboxes: new Element(), countryCheckboxes: new Element() };
        Object.assign(manager, { searchGeneration: 0, shownMovies: [] });
        const shown = [];
        manager.showSearchLoading = () => shown.push('loading');
        manager.showStart = () => shown.push('start');
        manager.createCheckboxItem = (id, value) => {
            const item = new Element();
            item.setAttribute('data-filter-id', id);
            item.setAttribute('data-filter-value', value);
            return item;
        };
        let searched = false;
        manager.searchMovies = async () => {
            searched = true;
            assert.equal(manager.elements.searchInput.value, 'Alien');
            assert.equal(manager.elements.yearFromFilter.value, '1995');
            assert.equal(manager.elements.yearToFilter.value, '2010');
            assert.equal(manager.elements.genreCheckboxes.children[0].getAttribute('data-filter-state'), 'exclude');
            assert.equal(manager.elements.countryCheckboxes.children[0].getAttribute('data-filter-state'), 'include');
        };
        await manager.initializeUI();
        assert.equal(searched, /[?&]q(uery)?=/.test(route));
        assert.deepEqual(shown, searched ? ['loading'] : context.window.location.redirect ? [] : ['start']);
        if (!route) assert.equal(manager.elements.yearToFilter.value, '2010');
        // Search has no film view of its own: a legacy ?sourceUrl= link drops the
        // parameter and lands on the plain search page (or runs the query it carried).
        if (route.startsWith('?sourceUrl')) {
            const expected = route.includes('&q=') ? '/src/pages/search/search.html?q=Alien' : '/src/pages/search/search.html';
            assert.equal(context.window.history.url, expected);
            assert.equal(context.window.location.redirect, null);
            assert.equal(manager.elements.genreCheckboxes.children.length, 1, 'plain search page shows its filters');
        } else assert.equal(context.window.history.url, null);
        if (route.startsWith('?movieId')) assert.equal(context.window.location.redirect, 'src/pages/movie-details/movie-details.html?movieId=42&autoplay=true');
        if (route.startsWith('?type')) assert.equal(context.window.location.redirect, 'src/pages/catalog/catalog.html?category=films');
        if (route.startsWith('?movieId') || route.startsWith('?type')) assert.equal(manager.elements.genreCheckboxes.children.length, 0);
    }
}

// Search needs an account: a guest's words stay in the field and the search goes on after the sign-in.
async function checkGuestAndFailures() {
    const { getVisitor } = context.firebaseManager;
    context.window.location.search = '?query=Alien';
    const manager = Object.create(context.SearchManager.prototype);
    Object.assign(manager, { searchGeneration: 0, shownMovies: [], showSearchLoading() {}, showStart() {}, initializeFilters() {}, loadFilterState() {}, updateFiltersCount() {} });
    manager.elements = { searchInput: new Element() };
    const cards = [];
    manager.page = { showSignIn: (key, onSignedIn) => cards.push({ key, onSignedIn }), showError: error => cards.push({ error }) };
    const searched = [];
    manager.searchMovies = async () => { searched.push(manager.currentQuery); };

    context.firebaseManager.getVisitor = async () => null;
    await manager.initializeUI();
    assert.equal(cards.at(-1).key, 'search.guest_query');
    assert.equal(manager.elements.searchInput.value, 'Alien');
    assert.deepEqual(searched, []);

    // Enter in a guest's field asks to sign in at once, and the changed words are the ones searched for.
    let windows = 0;
    context.window.navigation = { showAuthModal: () => { windows++; } };
    manager.hideSearchHistory = () => {};
    manager.elements.searchInput.value = 'Blade Runner';
    await manager.performSearch();
    assert.equal(windows, 1);
    context.firebaseManager.getVisitor = async () => ({ uid: 'test' });
    await cards.at(-1).onSignedIn();
    assert.deepEqual(searched, ['Blade Runner']);
    delete context.window.navigation;

    // A sign-in that did not come back in time is a failure, not a guest.
    const unavailable = Object.assign(new Error('late'), { code: 'unavailable' });
    context.firebaseManager.getVisitor = async () => { throw unavailable; };
    const { error } = console;
    console.error = () => {};
    await manager.initializeUI();
    console.error = error;
    assert.equal(cards.at(-1).error, unavailable);

    context.firebaseManager.getVisitor = async () => null;
    context.window.location.search = '';
    await manager.initializeUI();
    assert.equal(cards.at(-1).key, 'search.guest');
    context.firebaseManager.getVisitor = getVisitor;
}

function checkSearchControls() {
    const manager = Object.create(context.SearchManager.prototype);
    manager.elements = {};
    for (const name of ['toggleFiltersBtn', 'clearFiltersBtn', 'applyFiltersBtn', 'clearHistoryBtn']) manager.elements[name] = new Element();
    manager.elements.filters = new Element();
    manager.elements.resultsGrid = new Element();
    manager.elements.filters.style.display = 'none';
    const toggle = manager.elements.toggleFiltersBtn;
    const icon = new Element();
    toggle.label = new Element();
    toggle.children = [icon, toggle.label];
    let reset = 0; let apply = 0; let history = 0;
    manager.clearFilters = () => reset++;
    manager.applyFilters = () => apply++;
    manager.clearSearchHistory = () => history++;
    manager.setupIntersectionObserver = () => {};
    manager.setupEventListeners();
    for (const detail of [1, 0]) {
        toggle.emit('click', { detail });
        assert.equal(toggle.getAttribute('aria-expanded'), String(detail === 1));
        assert.equal(toggle.getAttribute('aria-controls'), 'filters');
        assert.equal(toggle.label.textContent, 'Фильтры');
        assert.equal(toggle.children[0], icon);
        manager.elements.clearFiltersBtn.emit('click', { detail });
        manager.elements.applyFiltersBtn.emit('click', { detail });
        manager.elements.clearHistoryBtn.emit('click', { detail });
    }
    assert.equal(reset, 2); assert.equal(apply, 2); assert.equal(history, 2);
    for (const name of ['toggleFiltersBtn', 'clearFiltersBtn', 'applyFiltersBtn', 'clearHistoryBtn']) assert.equal(manager.elements[name].listeners.mousedown, undefined);
}

function checkNavigationControls() {
    for (const id of ['navMobileToggle', 'navMenu', 'navUserTrigger', 'navUserDropdown', 'navSearchToggle', 'navSearchInputWrapper', 'navSearchInput', 'navBookmarksBtn']) elements[id] = new Element();
    // The bar binds its controls once, marked on `.nav-header`.
    const header = new Element();
    const ownQuery = document.querySelector;
    document.querySelector = selector => (selector === '.nav-header' ? header : ownQuery.call(document, selector));
    const nav = Object.create(context.Navigation.prototype);
    nav.setupRadioPlayer = () => {};
    nav.navigateToSearchWithQuery = value => { nav.query = value; };
    nav.setupEventListeners();
    for (const detail of [1, 0]) {
        elements.navMobileToggle.emit('click', { detail });
        assert.equal(elements.navMobileToggle.getAttribute('aria-expanded'), 'true');
        document.emit('keydown', { key: 'Escape' });
        assert.equal(elements.navMobileToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(elements.navMobileToggle.focused, true);
        elements.navUserTrigger.emit('click', { detail });
        assert.equal(elements.navUserTrigger.getAttribute('aria-expanded'), 'true');
        assert.equal(elements.navUserDropdown.inert, false);
        document.emit('keydown', { key: 'Escape' });
        assert.equal(elements.navUserTrigger.getAttribute('aria-expanded'), 'false');
        assert.equal(elements.navUserDropdown.inert, true);
        elements.navSearchToggle.emit('click', { detail });
        assert.equal(elements.navSearchToggle.getAttribute('aria-expanded'), 'true');
        assert.equal(elements.navSearchInput.focused, true);
        document.emit('keydown', { key: 'Escape' });
        assert.equal(elements.navSearchToggle.getAttribute('aria-expanded'), 'false');
    }
    elements.navSearchToggle.emit('click');
    elements.navSearchInput.value = 'Alien';
    elements.navSearchInput.emit('keydown', { key: 'Enter' });
    assert.equal(nav.query, 'Alien');
    assert.equal(elements.navSearchToggle.getAttribute('aria-expanded'), 'false');
    for (const id of ['navMobileToggle', 'navUserTrigger', 'navSearchToggle']) assert.equal(elements[id].listeners.mousedown, undefined);
}

// Results open on Movie Details. Search's own film card, film dialog and player were
// unreachable and were removed; keep them from coming back.
function checkFilmViewRemoved(html) {
    for (const id of ['movieModal', 'modalBody', 'movieDetailBtn', 'closeModalBtn', 'videoPlayerModal', 'videoContainer', 'sourceSelect']) {
        assert.doesNotMatch(html, new RegExp(`id="${id}"`), `search.html must not carry #${id}`);
    }
    for (const script of ['parsers/ParserRegistry.js', 'parsers/parser-init.js', 'player/HlsPlaybackFactory.js', 'movie-details/PlayerSurface.js',
        'services/ProgressService.js', 'components/CommentReactionBar.js', 'components/ImageLightbox.js', 'styles/player.css']) {
        assert.ok(!html.includes(script), `search.html must not load ${script}`);
    }
    for (const name of ['loadMovieFromSource', 'displaySingleMovieResult', 'createDetailedMovieCard', 'showMovieModal',
        'handleWatchClick', 'showVideoModal', 'changeVideoSource', 'togglePlayPause', 'watch-movie-btn']) {
        assert.ok(!searchSource.includes(name), `search.js must not bring back ${name}`);
    }
    const locales = fs.readFileSync('src/shared/i18n/locales.js', 'utf8');
    for (const key of ['movie_details_modal', 'movie_detail_btn', 'fees_world', 'show_all: "']) {
        assert.ok(!locales.includes(key), `unused locale key ${key} stays removed`);
    }
    const css = fs.readFileSync('src/shared/styles/search.css', 'utf8');
    for (const selector of ['.search-detail-modal', '.movie-detail-page', '.user-rating-card', '.award-card', '.movie-frame']) {
        assert.ok(!css.includes(selector), `search.css must not keep ${selector}`);
    }
}

(async () => {
    await checkRoutes();
    await checkGuestAndFailures();
    checkSearchControls();
    checkNavigationControls();
    const html = fs.readFileSync('src/pages/search/search.html', 'utf8');
    for (const id of ['toggleFiltersBtn', 'searchBtn']) assert.doesNotMatch(html.match(new RegExp(`<button[^>]+id="${id}"[^>]*>`))[0], /data-i18n=/);
    assert.match(html, /id="clearHistoryBtn"[^>]*data-i18n="\[title\]search.clear_history"/);
    checkFilmViewRemoved(html);
    console.log('Search route/filter state, removed film view and Search/Navigation click disclosure regressions passed (VM fixtures).');
})().catch(error => { console.error(error); process.exitCode = 1; });
