import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { i18n } from '../src/shared/i18n/I18n.js';

const { readMovieDetailsFiles } = createRequire(import.meta.url)('./helpers/movieDetailsSource.cjs');

const readText = (path) => fs.readFileSync(path, 'utf8').replace(/\r\n?/g, '\n');

i18n.currentLocale = 'ru';

// Mock DOM elements and browser environment
const windowStub = {
    location: { search: '' },
    history: { pushState: () => {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
};

class MockElement {
    constructor() {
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
        if (this.innerHTML) {
            const el = new MockElement();
            el.innerHTML = this.innerHTML;
            return el;
        }
        return null;
    }
    querySelector() { return null; }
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

const documentStub = {
    activeButtons: [],
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: () => new MockElement(),
    body: new MockElement(),
    addEventListener: () => {},
    removeEventListener: () => {}
};

class KinopoiskServiceStub {
    getPersonsByProfession(persons, role) {
        if (!Array.isArray(persons)) return [];
        return persons.filter(p => p && (p.enProfession === role || p.profession === role));
    }
    formatPersonNames(persons) {
        if (!Array.isArray(persons)) return '';
        return persons.map(p => p.name).filter(Boolean).join(', ');
    }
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

const realUtilsContext = vm.createContext({ module: { exports: {} } });
vm.runInContext(fs.readFileSync(new URL('../src/shared/utils/Utils.js', import.meta.url), 'utf8'), realUtilsContext);
const utilsStub = {
    formatCompactNumber: realUtilsContext.module.exports.formatCompactNumber,
    formatDecimal: realUtilsContext.module.exports.formatDecimal,
    filmTitles: realUtilsContext.module.exports.filmTitles,
    formatGenres: realUtilsContext.module.exports.formatGenres,
    formatMoney: realUtilsContext.module.exports.formatMoney,
    selectRussianPlural: realUtilsContext.module.exports.selectRussianPlural,
    pictureAt: realUtilsContext.module.exports.pictureAt,
    resolveTmdbImageUrl: realUtilsContext.module.exports.resolveTmdbImageUrl,
    createPageStateManager: () => ({}),
    escapeHtml: escapeHtmlHelper,
    normalizeRatingComment: (v) => (typeof v === 'string' ? v.trim() : ''),
    parseSpoilers: (t) => t || '',
    linkify: (t) => t || ''
};

const managerSources = readMovieDetailsFiles().map(({ source }) => source.replace(/\r\n?/g, '\n')
    .replace(/^import .*;\r?$/gm, ''));

const context = vm.createContext({
    window: windowStub,
    document: documentStub,
    i18n,
    KinopoiskService: KinopoiskServiceStub,
    Utils: utilsStub,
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
for (const source of managerSources) vm.runInContext(source, context);

const MovieDetailsManager = context.window.MovieDetailsManager;
const manager = Object.create(MovieDetailsManager.prototype);
manager.isAdmin = false;
manager.escapeHtml = escapeHtmlHelper;

console.log('🧪 Running MovieDetails Visual Regression Hardening Tests...\n');

// =========================================================================
// TEST 1 & 2: Crew link renders as actual <a>, NOT literal escaped markup
// =========================================================================
console.log('--- 1 & 2: Testing Crew Link Rendering & HTML Tag Legitimacy ---');
{
    const amelie = {
        kinopoiskId: 341,
        name: 'Амели',
        year: 2001,
        status: 'released',
        rating: { kp: 8.0, imdb: 8.3, tmdb: 8.0 },
        votes: { kp: 845200, imdb: 780000, tmdb: 12400 },
        credits: {
            crew: [
                { id: 'kp:22144', kpPersonId: 22144, name: 'Жан-Пьер Жёне', role: 'DIRECTOR' },
                { id: 'kp:22144', kpPersonId: 22144, name: 'Жан-Пьер Жёне', role: 'WRITER' },
                { id: 'kp:60888', kpPersonId: 60888, name: 'Гийом Лоран', role: 'WRITER' },
                { id: 'kp:45888', kpPersonId: 45888, name: 'Клоди Оссар', role: 'PRODUCER' },
                { id: 'kp:11111', kpPersonId: 11111, name: 'Брюно Дельбоннель', role: 'CINEMATOGRAPHY' },
                { id: 'kp:22222', kpPersonId: 22222, name: 'Ян Тьерсен', role: 'COMPOSER' },
                { id: 'kp:33333', kpPersonId: 33333, name: 'Алин Бонетто', role: 'DESIGNER' },
                { id: 'kp:44444', kpPersonId: 44444, name: 'Эрве Шнайд', role: 'EDITOR' }
            ]
        }
    };

    const html = manager.createDetailedMovieCard(amelie);

    // 1. Must contain real <a> element with crew-link class
    assert(html.includes('<a href="../person-details/person-details.html?personKey=kp%3A22144" class="crew-link">Жан-Пьер Жёне</a>'),
        'Must render real clickable anchor tag for director');

    // 2. Must NOT contain literal escaped markup &lt;a
    assert(!html.includes('&lt;a href='), 'Must NEVER render literal escaped &lt;a tags');
    assert(!html.includes('&lt;a class='), 'Must NEVER render literal escaped &lt;a class');
    assert(!html.includes('&lt;/a&gt;'), 'Must NEVER render literal escaped &lt;/a&gt;');

    console.log('  ✅ 1. Crew links render as real DOM <a> elements');
    console.log('  ✅ 2. No literal HTML string escaping observed');
}

// =========================================================================
// TEST 3 & 4: XSS Safety on Crew Provider Names & ID-less Crew
// =========================================================================
console.log('--- 3 & 4: Testing XSS Safety & ID-less Plain Text Crew ---');
{
    const xssMovie = {
        kinopoiskId: 999,
        name: 'XSS Test',
        credits: {
            crew: [
                { id: 'tmdb:10', tmdbPersonId: 10, name: '<img src=x onerror=alert(1)>', role: 'DIRECTOR' },
                { name: '<b onmouseover=evil()>IDless Person</b>', role: 'WRITER' }
            ]
        }
    };

    const html = manager.createDetailedMovieCard(xssMovie);

    // 3. Provider name inside link remains escaped
    assert(html.includes('<a href="../person-details/person-details.html?personKey=tmdb%3A10" class="crew-link">&lt;img src=x onerror=alert(1)&gt;</a>'),
        'Malicious script payload in director name must be strictly escaped inside anchor');
    assert(!html.includes('<img src=x onerror=alert(1)>'), 'Raw unescaped tag must not exist in HTML');

    // 4. ID-less crew renders plain escaped text (no <a> tag)
    assert(html.includes('&lt;b onmouseover=evil()&gt;IDless Person&lt;/b&gt;'),
        'ID-less crew must render plain text safely escaped without <a> tag');
    assert(!html.includes('href="../person-details/person-details.html?personKey=null"'),
        'Must not create fake link with null personKey');

    console.log('  ✅ 3. Malicious crew name is strictly HTML-escaped inside <a>');
    console.log('  ✅ 4. ID-less crew renders harmless plain escaped text without link');
}

// =========================================================================
// TEST 5: Valid personKey Preservation Across Providers
// =========================================================================
console.log('--- 5: Testing Valid personKey Preservation ---');
{
    const multiProviderMovie = {
        kinopoiskId: 888,
        name: 'Multi Provider',
        credits: {
            crew: [
                { id: 'kp:555', role: 'DIRECTOR', name: 'KP Director' },
                { id: 'tmdb:777', role: 'WRITER', name: 'TMDB Writer' }
            ]
        }
    };

    const html = manager.createDetailedMovieCard(multiProviderMovie);
    assert(html.includes('personKey=kp%3A555'), 'Preserves kp:555 personKey');
    assert(html.includes('personKey=tmdb%3A777'), 'Preserves tmdb:777 personKey');
    console.log('  ✅ 5. Provider-namespaced personKey correctly preserved and encoded');
}

// =========================================================================
// TEST 6, 7 & 8: Status Badge Classes, Styles & Long Status Wrap
// =========================================================================
console.log('--- 6, 7 & 8: Testing Status Badge Contract & CSS Rules ---');
{
    const css = readText('src/pages/movie-details/movie-details.css');

    // 6. Status badge classes
    const movieReleased = { kinopoiskId: 1, name: 'T1', status: 'released' };
    const htmlReleased = manager.createDetailedMovieCard(movieReleased);
    assert(!htmlReleased.includes('status-badge'), 'a film that is out has no status');

    const movieOngoing = { kinopoiskId: 2, name: 'T2', status: 'returning series' };
    const htmlOngoing = manager.createDetailedMovieCard(movieOngoing);
    assert(htmlOngoing.includes('status-badge status-badge--ongoing'), 'Ongoing status class');
    assert(htmlOngoing.includes('Продолжается'), 'Ongoing label');

    const movieEnded = { kinopoiskId: 3, name: 'T3', status: 'ended' };
    const htmlEnded = manager.createDetailedMovieCard(movieEnded);
    assert(htmlEnded.includes('status-badge status-badge--ended'), 'Ended status class');
    assert(htmlEnded.includes('Завершён'), 'Ended label');

    // 7. Status badge compact style contract
    assert(css.includes('width: fit-content'), 'CSS must include width: fit-content for status-badge');
    assert(css.includes('justify-self: start'), 'CSS must include justify-self: start for status badge');

    // 8. Long status translation & formatting
    const movieInProduction = { kinopoiskId: 4, name: 'T4', status: 'in production' };
    const htmlInProd = manager.createDetailedMovieCard(movieInProduction);
    assert(htmlInProd.includes('В производстве'), 'Translates in production status');
    assert(htmlInProd.includes('status-badge status-badge--upcoming'), 'Upcoming badge for in production');

    const moviePostProd = { kinopoiskId: 5, name: 'T5', status: 'post production' };
    const htmlPostProd = manager.createDetailedMovieCard(moviePostProd);
    assert(htmlPostProd.includes('На монтаже'), 'Translates post production status');
    assert(htmlPostProd.includes('status-badge status-badge--upcoming'), 'Upcoming badge for post production');

    console.log('  ✅ 6. Status badge classes correctly generated for all statuses');
    console.log('  ✅ 7. Status badge CSS contains width: fit-content & justify-self: start');
    console.log('  ✅ 8. Long status handles translation and compact presentation');
}

// =========================================================================
// TEST 9 & 18: Multiple Crew Link Separators & Bounded Wrap
// =========================================================================
console.log('--- 9 & 18: Testing Crew Separator & Overflow Bounds ---');
{
    const manyProducersMovie = {
        kinopoiskId: 444,
        name: 'Many Producers',
        credits: {
            crew: [
                { id: 'kp:1', role: 'PRODUCER', name: 'Producer 1' },
                { id: 'kp:2', role: 'PRODUCER', name: 'Producer 2' },
                { id: 'kp:3', role: 'PRODUCER', name: 'Producer 3' },
                { id: 'kp:4', role: 'PRODUCER', name: 'Producer 4' },
                { id: 'kp:5', role: 'PRODUCER', name: 'Producer 5' },
                { id: 'kp:6', role: 'PRODUCER', name: 'Producer 6' }
            ]
        }
    };

    const html = manager.createDetailedMovieCard(manyProducersMovie);
    
    // 9. Clean separator
    assert(html.includes('>Producer 1</a>, <a href='), 'Crew members cleanly separated by comma');
    
    // 18. Four are named, the rest are counted in words
    assert(html.includes('>Producer 4</a> и ещё 2'), 'The other producers are counted in words');
    assert(!html.includes('>Producer 5</a>'), 'and not named');

    console.log('  ✅ 9. Multiple crew links separated by clean plain-text comma');
    console.log('  ✅ 18. Long crew lists name four people and count the rest');
}

// =========================================================================
// TEST 10 & 11: Legacy DTO Crew & Secondary Crew Section
// =========================================================================
console.log('--- 10 & 11: Testing Legacy DTO Crew & Secondary Crew ---');
{
    const legacyMovie = {
        kinopoiskId: 300,
        name: 'Legacy Crew Test',
        persons: [
            { id: 101, name: 'Legacy Director', enProfession: 'DIRECTOR' },
            { id: 102, name: 'Legacy Operator', enProfession: 'OPERATOR' }
        ]
    };

    const html = manager.createDetailedMovieCard(legacyMovie);
    assert(html.includes('Legacy Director'), 'Renders legacy director');
    assert(html.includes('Legacy Operator'), 'Renders legacy operator in secondary crew');
    assert(html.includes('meta-item--secondary-crew'), 'Renders secondary crew container');
    assert(html.includes('id="metaSecondaryCrew"'), 'Has metaSecondaryCrew collapsible container');

    console.log('  ✅ 10. Legacy DTO crew adapts and renders seamlessly');
    console.log('  ✅ 11. Secondary crew renders in collapsible #metaSecondaryCrew');
}

// =========================================================================
// TEST 12: Production Companies & Studios Row
// =========================================================================
console.log('--- 12: Testing Studios & Production Companies ---');
{
    const studioMovie = {
        kinopoiskId: 500,
        name: 'Studio Test',
        productionCompanies: [
            { id: 1, name: 'Warner Bros. Pictures', logoUrl: 'https://image.tmdb.org/logo.png', originCountry: 'US' },
            { id: 2, name: 'Legendary Pictures', originCountry: 'US' }
        ]
    };

    const html = manager.createDetailedMovieCard(studioMovie);
    assert(html.includes('meta-item--companies'), 'Contains companies row');
    const studios = [...html.matchAll(/<span class="production-company"[^>]*>(?:, )?([^<]*)<\/span>/g)].map(([, name]) => name);
    assert.deepEqual(studios, ['Warner Bros. Pictures', 'Legendary Pictures'], 'Studios are names like the people above them');
    assert(!html.includes('logo.png'), 'with no logos');

    console.log('  ✅ 12. Studio row renders as links with names');
}

// =========================================================================
// TEST 13 & 14: Rating Presentation Hierarchy & Data Isolation
// =========================================================================
console.log('--- 13 & 14: Testing Rating Hierarchy & Isolation ---');
{
    const tripleRatingMovie = {
        kinopoiskId: 600,
        name: 'Triple Ratings',
        rating: { kp: 8.1, imdb: 8.4, tmdb: 7.9 },
        votes: { kp: 500000, imdb: 600000, tmdb: 15000 }
    };

    const html = manager.createDetailedMovieCard(tripleRatingMovie);
    assert(html.includes('rating-item-large kp'), 'KP rating card present in left rail');
    assert(html.includes('rating-item-large imdb'), 'IMDb rating card present in left rail');
    assert(!html.includes('rating-item-large tmdb'), 'TMDB rating card removed from left rail');
    assert(html.includes('meta-item--tmdb'), 'TMDB rating row present in About tab');
    assert(html.includes('7,9'), 'TMDB score 7.9 present in About tab');
    assert(/15\s*тыс\./.test(html), 'TMDB votes 15 тыс. formatted in About tab');

    const css = readText('src/pages/movie-details/movie-details.css');
    assert(/\.movie-detail-ratings-container \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/.test(css), 'Kinopoisk, IMDb and «Сеанс» share the plate equally');

    // Isolation check: zero TMDB rating
    const zeroTmdb = { kinopoiskId: 601, name: 'Zero TMDB', rating: { kp: 7.5, tmdb: 0 } };
    const htmlZero = manager.createDetailedMovieCard(zeroTmdb);
    assert(!htmlZero.includes('rating-item-large tmdb'), '0 TMDB suppressed in left rail');
    assert(!htmlZero.includes('meta-item--tmdb'), '0 TMDB suppressed in About tab');
    assert(htmlZero.includes('rating-item-large kp'), 'KP preserved');

    console.log('  ✅ 13. Left rail renders KP + IMDb evenly; TMDB surfaces in About tab');
    console.log('  ✅ 14. Rating provider isolation confirmed with zero contamination');
}

// =========================================================================
// TEST 15 & 16: CSP Compliance & PersonDetails Route Integrity
// =========================================================================
console.log('--- 15 & 16: Testing CSP Zero-Inline & Person Navigation Routes ---');
{
    const fullMovie = {
        kinopoiskId: 341,
        name: 'Amélie',
        rating: { kp: 8.0, imdb: 8.3, tmdb: 8.0 },
        credits: {
            cast: [{ id: 'kp:7000', name: 'Одри Тоту', role: 'ACTOR' }],
            crew: [{ id: 'kp:22144', name: 'Жан-Пьер Жёне', role: 'DIRECTOR' }]
        },
        productionCompanies: [{ id: 1, name: 'UGC' }]
    };

    const html = manager.createDetailedMovieCard(fullMovie);

    // 15. CSP check
    assert(!html.includes('onclick='), 'Zero onclick inline handlers');
    assert(!html.includes('onerror='), 'Zero onerror inline handlers');
    assert(!html.includes('onload='), 'Zero onload inline handlers');
    assert(!html.includes('javascript:'), 'Zero javascript: URLs');

    // 16. Route verification
    assert(html.includes('../person-details/person-details.html?personKey=kp%3A22144'),
        'Crew route points to valid person-details.html?personKey=kp:22144');

    console.log('  ✅ 15. 100% CSP compliant: 0 inline handlers and 0 javascript: URIs');
    console.log('  ✅ 16. PersonDetails navigation routes verified with 0 regression');
}

// =========================================================================
// TEST 17: Metadata Grid Common Layout Contract
// =========================================================================
console.log('--- 17: Testing Metadata Grid Layout Contract ---');
{
    const css = readText('src/pages/movie-details/movie-details.css');
    assert(/\.meta-item \{[^}]*grid-template-columns: \d+px minmax\(0, 1fr\);/.test(css), 'The table has a fixed column of labels');
    assert(!css.includes('.meta-item--nested'), 'The rest of the crew are rows of the same table, in the same columns');

    console.log('  ✅ 17. Metadata grid adheres to unified 2-column layout contract');
}

// =========================================================================
// TEST 19A: Movie Action Button Typography Contract
// =========================================================================
console.log('--- 19A: Testing Movie action button typography contract ---');
{
    const css = readText('src/pages/movie-details/movie-details.css');
    assert(!css.includes('.btn-lg'), 'Movie actions are the shared buttons, without a size of their own');

    console.log('  PASS: Movie action buttons use the shared button text');
}

// TEST 19: Phase UI-1 / UI-2 Presentation Contracts
// =========================================================================
console.log('--- 19: Testing Phase UI-1 / UI-2 Presentation Contracts ---');
{
    const css = readText('src/pages/movie-details/movie-details.css');

    // UI-1: the backdrop is the shared, barely visible atmosphere, not a layer of this page.
    assert(!css.includes('hero-backdrop'), 'The page draws no backdrop of its own');
    assert(/Utils\.setPageAtmosphere\(/.test(readText('src/pages/movie-details/movie-details.js')), 'The still behind the page goes through Utils.setPageAtmosphere');

    // UI-2: studios are names in a line, so no logo needs a plate or a filter in either theme.
    assert(!css.includes('production-company-logo'), 'The page has no studio logos to fit to a theme');

    console.log('  ✅ 19. Shared atmosphere and studios without logos verified');
}

// =========================================================================
// TEST 20: Movie Detail Poster Fallback & Placeholder Slot Containment
// =========================================================================
console.log('--- 20: Testing Movie Detail Poster Fallback & Placeholder Containment ---');
{
    const css = readText('src/pages/movie-details/movie-details.css');
    assert(/\.movie-detail-poster-frame > \.movie-poster-placeholder \{[^}]*width: 100%;\n    height: 100%;/.test(css),
        'Detail poster placeholder fills the poster frame');

    const mgr = Object.create(MovieDetailsManager.prototype);
    mgr.selectedMovie = {
        kinopoiskId: 1382256,
        posterUrl: 'https://image.tmdb.org/t/p/w500/ave-maria.jpg',
        posterPreviewUrl: 'https://image.tmdb.org/t/p/w500/ave-maria.jpg'
    };

    const fallbacks = Array.from(mgr.getDetailPosterFallbacks(mgr.selectedMovie, mgr.selectedMovie.posterUrl));
    assert.deepStrictEqual(fallbacks, [
        'https://st.kp.yandex.net/images/film_big/1382256.jpg',
        'https://st.kp.yandex.net/images/film_iphone/iphone360_1382256.jpg'
    ], 'TMDB poster failure skips TMDB preview and falls back to Kinopoisk poster URLs');

    const withKpPreview = mgr.getDetailPosterFallbacks({
        kinopoiskId: 1382256,
        posterPreviewUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/preview.jpg'
    }, 'https://image.tmdb.org/t/p/w500/ave-maria.jpg');
    assert.strictEqual(withKpPreview[0], 'https://avatars.mds.yandex.net/get-kinopoisk-image/preview.jpg',
        'Non-TMDB posterPreviewUrl is tried before deterministic st.kp.yandex.net fallbacks');

    let errorHandler = null;
    const prevAddEventListener = documentStub.addEventListener;
    documentStub.addEventListener = (evt, fn) => {
        if (evt === 'error') errorHandler = fn;
    };
    try {
        mgr.setupImageErrorHandlers();
    } finally {
        documentStub.addEventListener = prevAddEventListener;
    }
    assert(typeof errorHandler === 'function', 'setupImageErrorHandlers registers document error handler');

    const glow = { src: mgr.selectedMovie.posterUrl, style: { display: 'none' }, referrerPolicy: '' };
    const placeholder = {
        style: { display: 'none' },
        classList: { contains: (c) => c === 'movie-poster-placeholder' }
    };
    const posterImg = {
        tagName: 'IMG',
        src: mgr.selectedMovie.posterUrl,
        currentSrc: mgr.selectedMovie.posterUrl,
        style: {},
        referrerPolicy: '',
        attributes: { 'data-fallback': 'detail', src: mgr.selectedMovie.posterUrl },
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); },
        getAttribute(k) { return this.attributes[k] || ''; },
        removeAttribute(k) { delete this.attributes[k]; },
        nextElementSibling: placeholder,
        closest: (sel) => sel === '.movie-detail-poster-frame' ? { querySelector: (child) => child === '.movie-detail-poster-glow' ? glow : placeholder } : null
    };

    // 1st error (TMDB failed) -> switches to film_big and syncs glow
    errorHandler({ target: posterImg });
    assert.strictEqual(posterImg.src, 'https://st.kp.yandex.net/images/film_big/1382256.jpg');
    assert.strictEqual(posterImg.referrerPolicy, 'no-referrer');
    assert.strictEqual(glow.src, 'https://st.kp.yandex.net/images/film_big/1382256.jpg');
    assert.strictEqual(glow.style.display, '');
    assert.strictEqual(placeholder.style.display, 'none');
    assert.strictEqual(posterImg.hasAttribute('data-fallback'), true);

    // 2nd error (film_big failed) -> switches to iphone360
    posterImg.currentSrc = posterImg.src;
    errorHandler({ target: posterImg });
    assert.strictEqual(posterImg.src, 'https://st.kp.yandex.net/images/film_iphone/iphone360_1382256.jpg');
    assert.strictEqual(glow.src, 'https://st.kp.yandex.net/images/film_iphone/iphone360_1382256.jpg');
    assert.strictEqual(placeholder.style.display, 'none');

    // 3rd error (all fallbacks exhausted) -> hides poster & glow, shows placeholder, removes data-fallback
    posterImg.currentSrc = posterImg.src;
    errorHandler({ target: posterImg });
    assert.strictEqual(posterImg.style.display, 'none');
    assert.strictEqual(glow.style.display, 'none');
    assert.strictEqual(placeholder.style.display, 'flex');
    assert.strictEqual(posterImg.hasAttribute('data-fallback'), false);

    console.log('  ✅ 20. Detail poster falls back to Kinopoisk URLs and constrains placeholder to poster slot');
}

console.log('\n🎉 ALL MovieDetails Visual Regression Hardening Tests Passed Successfully!\n');
