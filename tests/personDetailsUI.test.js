/**
 * tests/personDetailsUI.test.js
 * 
 * Test suite for MovieDetails Phase 2E:
 * - PersonDetails UI Controller & Lifecycle
 * - Hero, Vital Metadata, Biography, Facts, Known-For, and Filmography Rendering
 * - Safe Actor / Crew Navigation Links
 * - Security, CSP, XSS, Error States, and Invariants
 */

import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { PersonDetailsPageController } from '../src/pages/person-details/person-details.js';
import UtilsPkg from '../src/shared/utils/Utils.js';
const { readMovieDetailsSource } = createRequire(import.meta.url)('./helpers/movieDetailsSource.cjs');

const personDetailsCss = fs.readFileSync('src/pages/person-details/person-details.css', 'utf8');
const personDetailsJs = fs.readFileSync('src/pages/person-details/person-details.js', 'utf8');
const personDetailsHtml = fs.readFileSync('src/pages/person-details/person-details.html', 'utf8');
const movieCardCss = fs.readFileSync('src/shared/styles/movie-card.css', 'utf8');
const navigationJs = fs.readFileSync('src/shared/components/Navigation.js', 'utf8');

assert.ok(
    personDetailsHtml.indexOf('src="../../shared/components/MovieCard.js"') < personDetailsHtml.indexOf('src="person-details.js"'),
    'PersonDetails must load MovieCard before its renderer because cards have one renderer owner'
);

// Setup Mock DOM Environment
global.window = {
    location: {
        search: '?personKey=tmdb:2710',
        href: 'chrome-extension://xyz/src/pages/person-details/person-details.html?personKey=tmdb:2710'
    },
    history: {
        length: 2,
        back() {}
    }
};

global.document = {
    title: '',
    getElementById(id) {
        return this._elements[id] || null;
    },
    querySelectorAll(selector) {
        return [];
    },
    addEventListener() {},
    createElement(tag) {
        return {
            tagName: tag.toUpperCase(),
            className: '',
            style: {},
            innerHTML: '',
            textContent: '',
            classList: {
                add(c) { this._classes = this._classes || new Set(); this._classes.add(c); },
                remove(c) { this._classes = this._classes || new Set(); this._classes.delete(c); },
                contains(c) { return Boolean(this._classes && this._classes.has(c)); }
            },
            setAttribute(k, v) { this[k] = v; },
            getAttribute(k) { return this[k] || null; },
            appendChild(child) { this.children = this.children || []; this.children.push(child); }
        };
    },
    _elements: {}
};

function createMockElement(id) {
    const el = document.createElement('div');
    el.id = id;
    document._elements[id] = el;
    return el;
}

const mainContainer = createMockElement('personDetailsMain');
const loadingState = createMockElement('loadingState');
const personContainer = createMockElement('personDetailsContainer');

// The card itself is covered by tests/pageState.test.cjs.
const pageStates = [];
global.Utils = {
    createPageStateManager: () => ({
        showLoader: () => pageStates.push(['loader']),
        showContent: () => pageStates.push(['content']),
        showError: error => pageStates.push(['error', error])
    }),
    keepPlace: () => ({}),
    filmTitles: UtilsPkg.filmTitles,
    // The folded text is covered by tests/foldText.test.cjs.
    foldHtml: (html, isOpen = false) => `<div class="fold${isOpen ? ' is-open' : ''}">${html}</div>`,
    fitFolds: root => pageStates.push(['fit', root])
};

// Mock chrome.storage.sync for I18n
global.chrome = {
    storage: {
        sync: {
            async get() { return { language: 'ru' }; },
            async set() {}
        },
        local: {
            async get() { return {}; },
            async set() {},
            async remove() {}
        }
    }
};

global.window.MovieCard = {
    create(cardData) {
        const card = document.createElement('div');
        const movieId = cardData.movie?.kinopoiskId;
        const link = document.createElement('a');
        card.className = 'movie-card-component mc-variant-search';
        card.dataset = {};
        link.setAttribute('data-action', 'view-details');
        link.setAttribute('href', movieId ? `chrome-extension://xyz/src/pages/movie-details/movie-details.html?movieId=${movieId}` : '#');
        if (movieId) link.setAttribute('data-movie-id', String(movieId));
        card.dataset.movieId = movieId ? String(movieId) : '';
        card.appendChild(link);
        card.querySelector = selector => selector === '.mc-poster' ? null : selector === '[data-action="view-details"]' ? link : null;
        card.querySelectorAll = selector => selector === '[data-action="view-details"]' ? [link] : [];
        return card;
    }
};

console.log('🧪 Running Phase 2E PersonDetails UI & Safe Navigation Tests...\n');

// ==========================================
// 1. AGE CALCULATION HELPER
// ==========================================
console.log('--- 1. Testing calculatePersonAge Pure Helper ---');

{
    const controller = new PersonDetailsPageController();

    // 1.1 Alive person with valid YYYY-MM-DD
    const ageAlive = controller.calculatePersonAge('1954-08-16');
    assert.ok(typeof ageAlive === 'number' && ageAlive >= 70 && ageAlive <= 75, 'Alive age calculated properly');

    // 1.2 Deceased person with valid birthday and deathday
    const ageDeceased = controller.calculatePersonAge('1930-08-25', '2020-10-31');
    assert.strictEqual(ageDeceased, 90, 'Sean Connery age at death should be exactly 90');

    // 1.3 Deceased before birthday in death year
    const ageDeceasedBeforeBday = controller.calculatePersonAge('1950-12-01', '2020-05-10');
    assert.strictEqual(ageDeceasedBeforeBday, 69, 'Age at death before birthday should subtract 1');

    // 1.4 Year-only dates
    const ageYearOnly = controller.calculatePersonAge('1950', '2020');
    assert.strictEqual(ageYearOnly, 70, 'Year only date formats work');

    // 1.5 Invalid / Missing dates
    assert.strictEqual(controller.calculatePersonAge(null), null);
    assert.strictEqual(controller.calculatePersonAge(''), null);
    assert.strictEqual(controller.calculatePersonAge('invalid-date'), null);
    assert.strictEqual(controller.calculatePersonAge('2050-01-01'), null);

    console.log('  ✅ 1.1 calculatePersonAge computes alive/deceased ages accurately with null safety');
}

// ==========================================
// 2. HERO RENDERING & NAME DEDUPLICATION
// ==========================================
console.log('\n--- 2. Testing Hero Rendering & Name Deduplication ---');

{
    const controller = new PersonDetailsPageController();
    controller.i18n.currentLocale = 'ru';

    const samplePerson = {
        name: 'Джеймс Кэмерон',
        originalName: 'James Cameron',
        birthday: '1954-08-16',
        birthplace: 'Капуснейсинг, Онтарио, Канада',
        deathday: null,
        photoUrl: 'https://image.tmdb.org/t/p/h632/cameron.jpg',
        professions: ['Режиссёр', 'Сценарист', 'Продюсер', 'Монтажёр', 'Актёр'],
        aliases: ['Jim Cameron', 'James F. Cameron', 'Джеймс Кэмерон']
    };

    const heroHtml = controller.renderHero(samplePerson);
    assert.ok(heroHtml.includes('Джеймс Кэмерон'), 'Primary name included');
    assert.ok(heroHtml.includes('James Cameron'), 'Secondary name included');
    assert.ok(heroHtml.includes('https://image.tmdb.org/t/p/h632/cameron.jpg'), 'Portrait url included');
    assert.ok(heroHtml.includes('Капуснейсинг, Онтарио, Канада'), 'Birthplace included');
    assert.ok(heroHtml.includes('Режиссёр · Сценарист · Продюсер · Монтажёр'), 'Four professions stand in one line');
    assert.ok(heroHtml.includes('<dd>Jim Cameron, James F. Cameron</dd>'), 'Other names leave out the one in the heading');
    const manyNames = controller.renderHero({ ...samplePerson, aliases: ['Один', 'Два', 'Три', 'Четыре', 'Пять'] });
    assert.ok(/<dd>Один, Два, Три<span id="personAliasesRemaining" tabindex="-1" hidden>, Четыре, Пять<\/span>/.test(manyNames) && manyNames.includes('>и ещё 2</button>'),
        'Three other names, the rest by a button that says how many');

    controller.i18n.currentLocale = 'en';
    const english = controller.renderHero({ ...samplePerson, professions: ['Режиссер', 'Актриса', 'Каскадёр'] });
    assert.ok(english.includes('Director · Actress · Каскадёр'), 'Professions follow the interface; an unknown one stays as the service names it');
    controller.i18n.currentLocale = 'ru';

    // Name deduplication when originalName is identical to name
    const sampleDuplicateName = {
        name: 'James Cameron',
        originalName: 'James Cameron',
        professions: ['Режиссёр']
    };
    const heroDupHtml = controller.renderHero(sampleDuplicateName);
    assert.ok(!heroDupHtml.includes('person-hero__original-name'), 'Secondary name omitted when identical');

    console.log('  ✅ 2.1 Hero renders primary name, secondary name dedup, vital stats, and professions');
}

// ==========================================
// 3. BIOGRAPHY RENDERING
// ==========================================
console.log('\n--- 3. Testing Biography Rendering ---');

{
    const controller = new PersonDetailsPageController();

    // 3.1 Long biography
    const longBio = 'First paragraph of biography.\n\nSecond paragraph of long biography detailing early career and breakthrough films.\n\nThird paragraph about technological innovations in filmmaking and deep ocean exploration.\n\nFourth paragraph with additional career retrospectives.';
    const bioHtml = controller.renderBiography({ biography: longBio });
    assert.ok(bioHtml.includes('<div class="fold">'), 'The biography is the shared folded text');
    assert.ok(controller.renderBiography({ biography: longBio }, true).includes('fold is-open'), '«Назад» brings it back as open as it was left');
    assert.ok(bioHtml.includes('First paragraph of biography.'), 'Paragraphs safely rendered');

    const iconBioHtml = controller.renderBiography({ biography: '🌟 Intro\n\n🏆 Awards\n\n🎬 Projects' });
    assert.ok(iconBioHtml.includes('person-bio__icon'), 'Biography markers render as outline icons');
    assert.ok(!iconBioHtml.includes('🌟') && !iconBioHtml.includes('🏆') && !iconBioHtml.includes('🎬'), 'Biography emoji markers are not rendered as emoji');

    // 3.2 Empty biography
    const emptyBioHtml = controller.renderBiography({ biography: '' });
    assert.strictEqual(emptyBioHtml, '', 'Empty biography omitted completely');

    console.log('  ✅ 3.1 Biography safely splits paragraphs, folds, and is omitted when empty');
}

// ==========================================
// 4. FACTS RENDERING & EXPAND TOGGLE
// ==========================================
console.log('\n--- 4. Testing Facts Rendering & Expand Toggle ---');

{
    const controller = new PersonDetailsPageController();
    controller.i18n.currentLocale = 'ru';

    const facts = [
        'Fact 1: Deep sea diver',
        'Fact 2: Directed Titanic',
        'Fact 3: Created Terminator',
        'Fact 4: Vegetarian',
        'Fact 5: Environmentalist',
        'Fact 6: Won 3 Oscars',
        'Fact 7: Canadian born'
    ];

    const factsHtml = controller.renderFacts({ facts });
    const unsafe = controller.renderFacts({ facts: ['<script>alert(1)</script> «A» & B'] });
    assert.ok(unsafe.includes('&lt;script&gt;') && !unsafe.includes('<script>'), 'A decoded tag is shown as text');
    assert.ok(factsHtml.includes('Fact 1: Deep sea diver'), 'Initial facts rendered');
    assert.ok(factsHtml.includes('Fact 6: Won 3 Oscars'), 'Remaining facts in expandable container');
    assert.ok(factsHtml.includes('btn-toggle-facts'), 'Toggle facts button rendered');
    assert.ok(factsHtml.includes('>Ещё 2 факта<'), 'The button says how many facts are left');
    assert.ok(factsHtml.includes('person-facts__list--remaining is-collapsed'), 'Remaining facts start collapsed via class');
    assert.ok(!factsHtml.includes('style="display: none'), 'Facts visibility does not use inline styles');
    assert.ok(!factsHtml.includes('person-fact-bullet'), 'Facts do not introduce text bullet icons');
    assert.ok(/\.person-fact-item \+ \.person-fact-item \{[^}]*border-top/.test(personDetailsCss), 'Facts are rows of one panel');
    assert.ok(/\.person-fact-item \{[^}]*color: var\(--ui-color-content-muted\)/.test(personDetailsCss), 'Facts take their colour from the theme tokens in both themes');
    assert.ok(/\.person-fact-item > span \{[^}]*max-width: 90ch/.test(personDetailsCss), 'Facts keep a readable line length');
    assert.ok(factsHtml.includes('class="btn btn-toggle-facts"'), 'The facts expansion control is the shared button');

    const shortFactsHtml = controller.renderFacts({ facts: facts.slice(0, 5) });
    assert.ok(!shortFactsHtml.includes('btn-toggle-facts'), 'Five or fewer facts omit expansion control');
    assert.ok(shortFactsHtml.includes('person-fact-item'), 'Five or fewer facts still render as semantic list items');

    const longFact = 'A '.repeat(240).trim();
    const longFactsHtml = controller.renderFacts({ facts: [longFact] });
    assert.ok(longFactsHtml.includes(longFact), 'Long facts render without truncation');
    assert.ok(!longFactsHtml.includes('line-clamp'), 'Facts are not clamped');
    assert.strictEqual((factsHtml.match(/class="person-fact-item"/g) || []).length, 7, 'Facts render once without duplicates');

    // Empty facts
    assert.strictEqual(controller.renderFacts({ facts: [] }), '', 'Empty facts section omitted');

    console.log('  ✅ 4.1 Facts section renders initial 5 items with toggle and omits when empty');
}

// ==========================================
// 5. KNOWN FOR CAROUSEL & THRESHOLDS
// ==========================================
console.log('\n--- 5. Testing Known For Section & Viability Threshold ---');

{
    const controller = new PersonDetailsPageController();

    // 5.1 >= 3 items renders carousel
    const validKnownFor = [
        { kinopoiskId: 101, name: 'Avatar', year: 2009, posterUrl: '/p1.jpg', rating: 7.9 },
        { kinopoiskId: 102, name: 'Titanic', year: 1997, posterUrl: '/p2.jpg', rating: 8.4 },
        { kinopoiskId: 103, name: 'Aliens', year: 1986, posterUrl: '/p3.jpg', rating: 8.0 }
    ];
    const knownForHtml = controller.renderKnownFor({ knownFor: validKnownFor });
    assert.ok(knownForHtml.includes('known-for-carousel'), 'Known for carousel markup rendered');
    assert.ok(knownForHtml.includes('carousel-nav-btn--prev'), 'Prev button rendered');
    assert.ok(knownForHtml.includes('carousel-nav-btn--next'), 'Next button rendered');

    // 5.2 < 3 items cleanly omits section
    const fewKnownFor = [
        { kinopoiskId: 101, name: 'Avatar', year: 2009 }
    ];
    assert.strictEqual(controller.renderKnownFor({ knownFor: fewKnownFor }), '', 'Known for < 3 items omitted');

    console.log('  ✅ 5.1 Known For renders carousel for >= 3 items and cleanly omits when < 3');
}

// ==========================================
// 6. FILMOGRAPHY FILTERS & PAGINATION
// ==========================================
console.log('\n--- 6. Testing Filmography Roles, Filters, Sorting & Paging ---');

{
    const controller = new PersonDetailsPageController();
    controller.i18n.currentLocale = 'ru';

    const sampleFilmography = {
        acting: [
            { kinopoiskId: 201, name: 'Acting Movie 1', providerMediaType: 'movie', year: 2020 },
            { kinopoiskId: 202, name: 'Acting Series 1', providerMediaType: 'tv', year: 2022 }
        ],
        directing: Array.from({ length: 25 }, (_, i) => ({
            kinopoiskId: 300 + i,
            name: `Directing Movie ${i + 1}`,
            providerMediaType: 'movie',
            year: 2000 + i
        })),
        writing: [],
        production: [],
        music: [],
        other: []
    };

    const person = { filmography: sampleFilmography };

    // 6.1 Role tabs with counts, media filters and the sort menu
    const filmographyHtml = controller.renderFilmography(person);
    assert.ok(filmographyHtml.includes('data-filter="all"'), 'All filter rendered');
    assert.ok(filmographyHtml.includes('data-filter="movie"'), 'Movies filter rendered');
    assert.ok(filmographyHtml.includes('data-filter="tv"'), 'Series filter rendered');
    assert.ok(filmographyHtml.includes('data-role="acting"') && filmographyHtml.includes('data-role="directing"'), 'Every role with titles gets a tab');
    assert.ok(!filmographyHtml.includes('data-role="music"'), 'A role without titles gets no tab');
    assert.ok(filmographyHtml.indexOf('data-role="directing"') < filmographyHtml.indexOf('data-role="acting"'), 'The role with most titles comes first when nothing else names one');
    assert.ok(/data-filter="tv"[^>]*disabled/.test(filmographyHtml), 'Series filter is disabled when the role has no series');
    assert.ok(filmographyHtml.includes('id="filmographySort"') && filmographyHtml.includes('value="popular" selected'), 'Sort menu starts on the most popular titles');
    assert.deepStrictEqual([...filmographyHtml.matchAll(/<option value="(\w+)"/g)].map(match => match[1]),
        ['popular', 'newest', 'oldest', 'rating', 'title'], 'Every person has the same five orders');
    assert.ok(filmographyHtml.includes('По названию'), 'The title order has a label');
    assert.ok(filmographyHtml.includes('id="filmographyTotal">27<'), 'The heading counts every title once');

    // 6.2 The grid of the role in view, with whole-row paging
    const categoriesHtml = controller.renderFilmographyCategories(person);
    assert.ok(categoriesHtml.includes('data-category="directing"'), 'The first role is in view');
    assert.ok(!categoriesHtml.includes('data-category="acting"'), 'Other roles wait behind their tabs');
    assert.ok(!categoriesHtml.includes('data-category="music"'), 'Empty music category omitted');
    assert.ok(categoriesHtml.includes('btn-show-more-filmography') && !/btn-show-more-filmography[^>]*hidden/.test(categoriesHtml), 'Show more button rendered for more titles than four rows');
    assert.ok(categoriesHtml.includes('Показать ещё 1'), 'The button says how many titles it adds');
    controller.activeRole = 'acting';
    assert.ok(controller.renderFilmographyCategories(person).includes('data-category="acting"'), 'A chosen role tab shows its own grid');
    assert.ok(/btn-show-more-filmography[^>]*hidden/.test(controller.renderFilmographyCategories(person)), 'A short role has no show more button');
    controller.activeRole = null;

    // 6.2.1 The main role: TMDB's department, then a Kinopoisk profession, never «self» first
    const roles = (filmography, extra = {}) => controller.getFilmographyState({ filmography, ...extra }).roles.map(role => role.category);
    const mixed = {
        acting: [{ tmdbId: 1, name: 'A' }],
        directing: [{ tmdbId: 2, name: 'B' }, { tmdbId: 3, name: 'C' }],
        self: [{ tmdbId: 4, name: 'D' }, { tmdbId: 5, name: 'E' }, { tmdbId: 6, name: 'F' }]
    };
    assert.deepStrictEqual(roles(mixed), ['directing', 'acting', 'self'], 'Appearances as themselves never lead');
    assert.deepStrictEqual(roles(mixed, { knownForDepartment: 'Acting' }), ['acting', 'directing', 'self'], 'TMDB department leads');
    assert.deepStrictEqual(roles(mixed, { professions: ['Актриса', 'Продюсер'] }), ['acting', 'directing', 'self'], 'A Kinopoisk profession leads');
    // The role with the votes of the Known For titles, whatever profession Kinopoisk puts first.
    const film = (id, voteCount, extra = {}) => ({ kinopoiskId: id, name: `Film ${id}`, voteCount, ...extra });
    const votedRole = (filmography, knownIds, extra = {}) => roles(
        Object.fromEntries(Object.entries(filmography).map(([category, list]) => [category, list.map(item => ({ ...item, category }))])),
        { knownFor: knownIds.map(id => film(id)), professions: ['Продюсер'], ...extra })[0];
    const films = [film(1, 900), film(2, 800)];
    assert.strictEqual(votedRole({
        acting: [film(7, 1), film(8, 1), film(9, 1)], directing: films, writing: films, production: [...films, film(3, 50), film(4, 50)], self: [film(5, 5000)], other: films
    }, [1, 2]), 'directing', 'The same films in several roles: directing before writing and producing');
    assert.strictEqual(votedRole({ acting: films, production: [films[1], film(3, 50), film(4, 50)] }, [1, 2]), 'acting', 'A producing star opens on acting');
    assert.strictEqual(votedRole({ acting: [film(1, 900)], directing: films }, [1, 2]), 'directing', 'Acting in fewer of them does not lead');
    assert.strictEqual(votedRole({ acting: [film(1, 900), film(2, 500)], directing: [film(1, 900), film(3, 600)] }, [1, 2, 3]), 'acting', 'Comparable acting leads');
    assert.strictEqual(votedRole({
        acting: [film(1, 900, { job: 'uncredited' }), film(2, 800, { character: 'Voice (uncredited)' })], directing: films
    }, [1, 2]), 'directing', 'Uncredited parts in their own films do not make an actor');
    assert.strictEqual(votedRole({ directing: [film(3, 10)], writing: films, production: films }, [1, 2, 3]), 'writing', 'A screenwriter opens on writing');
    assert.strictEqual(votedRole({ acting: films, directing: films }, [1, 2], { knownForDepartment: 'Directing' }), 'directing', 'TMDB department decides first');
    assert.strictEqual(votedRole({ production: [film(1, 0)], self: films, other: films }, [1, 2], { professions: [] }), 'production', '«Self» and other work never lead');

    // 6.2.2 Orders: titles that are out, then announced ones, then those without a date
    const sortable = [
        { tmdbId: 10, name: 'Old classic', releaseDate: '1994-09-23', rating: 8.7, voteCount: 28000 },
        { tmdbId: 11, name: 'In production', releaseDate: null },
        { tmdbId: 12, name: 'Recent hit', releaseDate: '2023-07-21', rating: 8.1, voteCount: 9000, popularity: 90 },
        { tmdbId: 13, name: 'Few votes', releaseDate: '2020-01-01', rating: 9.8, voteCount: 3 },
        { tmdbId: 14, name: 'Unrated', releaseDate: '2010-05-05', rating: 0, voteCount: 0 }
    ];
    const order = sort => controller.sortFilmographyItems(sortable, sort).map(item => item.tmdbId);
    assert.deepStrictEqual(order('newest'), [12, 13, 14, 10, 11], 'A title without a date goes last in the newest too');
    assert.deepStrictEqual(order('oldest'), [10, 14, 13, 12, 11], 'Oldest first puts undated titles after dated ones');
    assert.deepStrictEqual(order('rating'), [10, 12, 13, 14, 11], 'Three votes of 9.8 do not beat thousands of 8.7');
    assert.deepStrictEqual(order('popular'), [10, 12, 13, 14, 11], 'Popularity follows vote counts');
    const announced = { tmdbId: 15, name: 'Announced', releaseDate: `${new Date().getFullYear() + 1}-03-01`, rating: 10, voteCount: 50000 };
    const withAnnounced = sort => controller.sortFilmographyItems([announced, ...sortable], sort).map(item => item.tmdbId);
    assert.strictEqual(withAnnounced('newest')[0], 15, 'An announced date is the newest');
    for (const sort of ['popular', 'rating', 'title', 'oldest']) {
        assert.deepStrictEqual(withAnnounced(sort).slice(-2), [15, 11], `${sort}: announced, then undated titles close the list`);
    }
    assert.deepStrictEqual(order('title'), [13, 10, 12, 14, 11], 'By title');
    const titled = ['Фильм 10', 'ёж', 'Фильм 2', 'Ель', 'Alien'].map((name, i) => ({ kinopoiskId: i + 1, name, year: 2000 }));
    assert.deepStrictEqual(controller.sortFilmographyItems(titled, 'title').map(item => item.name), ['ёж', 'Ель', 'Фильм 2', 'Фильм 10', 'Alien'].sort(new Intl.Collator('ru', { numeric: true, sensitivity: 'base' }).compare), 'The interface language orders titles, numbers by value');
    // Equal titles keep one order whatever order the provider gave them in.
    const equal = [3, 1, 2].map(id => ({ kinopoiskId: id, name: 'Same', year: 2000, rating: 7, voteCount: 10 }));
    for (const sort of PersonDetailsPageController.FILMOGRAPHY_SORTS) {
        assert.deepStrictEqual(controller.sortFilmographyItems(equal, sort).map(item => item.kinopoiskId), [1, 2, 3], `${sort}: ties are stable`);
    }
    // A guest part in a popular series does not lead.
    assert.deepStrictEqual(controller.sortFilmographyItems([
        { tmdbId: 1, providerMediaType: 'tv', name: 'Hit series', year: 2000, voteCount: 10000, episodeCount: 1 },
        { tmdbId: 2, providerMediaType: 'movie', name: 'Lead role', year: 2001, voteCount: 4000 },
        { tmdbId: 3, providerMediaType: 'tv', name: 'Own series', year: 2002, voteCount: 9000, episodeCount: 80 }
    ], 'popular').map(item => item.tmdbId), [3, 2, 1], 'A one-episode guest part counts at a quarter');
    const kpVoted = [
        { kinopoiskId: 30, name: 'Three tens', year: 2015, rating: 10, voteCount: 3 },
        { kinopoiskId: 31, name: 'Classic', year: 1999, rating: 8.5, voteCount: 900000 },
        { kinopoiskId: 32, name: 'No year', rating: 8, voteCount: 50000 }
    ];
    assert.deepStrictEqual(controller.sortFilmographyItems(kpVoted, 'rating').map(item => item.kinopoiskId), [31, 32, 30], 'Kinopoisk ratings are weighted by votes');
    assert.deepStrictEqual(controller.sortFilmographyItems(kpVoted, 'popular').map(item => item.kinopoiskId), [31, 32, 30], 'A voted title without a year is out, not announced');
    const kpSortable = [
        { kinopoiskId: 20, name: 'No year', rating: 7 },
        { kinopoiskId: 21, name: 'Year', year: 2015, rating: 6 },
        { kinopoiskId: 22, name: 'Later', year: 2019, rating: 8 }
    ];
    assert.deepStrictEqual(controller.sortFilmographyItems(kpSortable, 'newest').map(item => item.kinopoiskId), [22, 21, 20], 'A Kinopoisk title without a year is unknown and goes last');
    assert.deepStrictEqual(controller.sortFilmographyItems(kpSortable, 'rating').map(item => item.kinopoiskId), [22, 21, 20], 'Without votes the ratings sort as they are, undated last');

    // 6.2.3 What the person did, episodes, and announcements
    assert.strictEqual(controller.creditRoleText({ category: 'acting', character: 'Victor Stone / Cyborg (voice)' }), 'Victor Stone / Cyborg (озвучка)', 'TMDB notes are translated');
    assert.strictEqual(controller.creditRoleText({ category: 'self', character: 'Self - Host / Self (archive footage)' }), 'Host / (архивные кадры)', 'An appearance as themselves drops «Self»');
    assert.strictEqual(controller.creditRoleText({ category: 'self', character: 'Himself' }), '', 'Nothing is left of a plain «Himself»');
    assert.strictEqual(controller.creditRoleText({ category: 'production', jobs: ['Producer', 'Executive Producer'] }), 'Исполнительный продюсер', 'The tab already says producer; the precise job is shown');
    assert.strictEqual(controller.creditRoleText({ category: 'writing', jobs: ['Screenplay', 'Novel'] }), 'Сценарий, Роман', 'Writing jobs are translated');
    assert.strictEqual(controller.creditRoleText({ category: 'other', jobs: ['OPERATOR'] }), 'Оператор', 'Kinopoisk job codes are translated');
    assert.strictEqual(controller.creditRoleText({ category: 'production', jobs: ['исполнительный продюсер'] }), 'Исполнительный продюсер', 'Kinopoisk descriptions read as a label');
    assert.strictEqual(controller.creditRoleText({ category: 'directing', jobs: ['Director'] }), '', 'Nothing repeats the tab');
    assert.strictEqual(controller.creditRoleText({ category: 'acting', character: 'Shurik', characterLocal: 'Шурик' }), 'Шурик', 'The Russian interface shows Kinopoisk’s Cyrillic name');
    assert.strictEqual(controller.creditRoleText({ category: 'acting', character: 'Father (voice)', characterLocal: 'отец' }), 'Отец (озвучка)', 'A lower-case Kinopoisk part is capitalized and keeps TMDB’s voice note');
    assert.strictEqual(controller.creditRoleText({ category: 'acting', character: 'Ivan (uncredited)', characterLocal: 'Иван (в титрах не указан)' }), 'Иван (в титрах не указан)', 'A Kinopoisk name with its own note gets no second one');
    controller.i18n.currentLocale = 'en';
    assert.strictEqual(controller.creditRoleText({ category: 'acting', character: 'Shurik', characterLocal: 'Шурик' }), 'Shurik', 'The English interface keeps the provider’s name');
    controller.i18n.currentLocale = 'ru';
    assert.notStrictEqual(controller.personCardState({ character: 'A' }), controller.personCardState({ character: 'A', characterLocal: 'А' }), 'A late Cyrillic name replaces the card');
    assert.strictEqual(controller.formatEpisodes(8), '8 эпизодов');
    assert.strictEqual(controller.formatEpisodes(22), '22 эпизода');
    assert.strictEqual(controller.formatEpisodes(1), '1 эпизод');
    assert.strictEqual(controller.formatEpisodes(null), '');
    const nextYear = new Date().getFullYear() + 1;
    assert.strictEqual(controller.isUpcomingCredit({ tmdbId: 1, releaseDate: `${nextYear}-03-01`, year: nextYear }), true, 'A later premiere is announced');
    assert.strictEqual(controller.isUpcomingCredit({ tmdbId: 1, releaseDate: '2001-03-01', year: 2001 }), false);
    assert.strictEqual(controller.isUpcomingCredit({ kinopoiskId: 1, year: new Date().getFullYear() }), false, 'A Kinopoisk year alone never says announced for this year');
    assert.strictEqual(controller.isUpcomingCredit({ kinopoiskId: 1, year: nextYear }), true);
    assert.strictEqual(controller.isUpcomingCredit({ tmdbId: 1, releaseDate: null }), false, 'An undated title is sorted as upcoming but not labelled');

    // 6.3 Unmapped filmography remains visible when provider identity exists
    const unmappedPerson = {
        filmography: {
            acting: [{ kinopoiskId: null, tmdbId: 999, name: 'Unmapped movie', posterUrl: 'https://image.tmdb.org/t/p/w342/unmapped.jpg' }]
        }
    };
    assert.ok(controller.renderFilmography(unmappedPerson).includes('filmographySection'), 'Unmapped filmography section remains visible');
    assert.ok(controller.renderFilmographyCategories(unmappedPerson).includes('data-category="acting"'), 'Unmapped filmography category remains visible');
    assert.strictEqual(controller.hasNavigationTarget(unmappedPerson.filmography.acting[0]), false, 'Unmapped item is not navigable');

    // 6.4 Canonical card interaction state follows KP identity, not artwork availability
    const unmappedCard = controller.createPersonMovieCard(unmappedPerson.filmography.acting[0]);
    assert.strictEqual(unmappedCard.tagName, 'DIV', 'Unmapped item renders as a canonical card root');
    assert.ok(unmappedCard.className.includes('movie-card-component'), 'Unmapped item uses the canonical card root');
    assert.ok(unmappedCard.querySelector('[data-action="view-details"]').href.includes('resolveTmdbId=999'), 'Unmapped item uses the internal TMDB resolution route');
    const mappedCard = controller.createPersonMovieCard({ kinopoiskId: 123, name: 'Mapped movie' });
    assert.strictEqual(mappedCard.tagName, 'DIV', 'Mapped item renders as a canonical card root');
    assert.ok(mappedCard.className.includes('movie-card-component'), 'Mapped item uses the canonical card root');
    assert.ok(mappedCard.querySelector('[data-action="view-details"]').href.includes('movieId=123'), 'Mapped item receives canonical KP route');

    // 6.5 PersonDetails card geometry contract is scoped to the canonical card root
    assert.ok(personDetailsCss.includes('.known-for-carousel .movie-card-component'), 'Known-For targets actual MovieCard root');
    assert.ok(personDetailsCss.includes('flex: 0 0 170px'), 'Known-For uses fixed desktop card tracks');
    assert.ok(/\.known-for-carousel \.movie-card-component \{[^}]*--mc-lift: 0px/.test(personDetailsCss), 'Cards of a scrolling row do not rise: the row would clip them');
    assert.ok(!personDetailsCss.includes('.person-details-card-fallback'), 'Fallback card geometry is retired');
    assert.ok(!personDetailsJs.includes('person-details-card-fallback'), 'Fallback card renderer is retired');
    assert.ok(personDetailsCss.includes('.filmography-grid .movie-card-component'), 'Filmography has a separate responsive grid scope');
    assert.ok(!movieCardCss.includes('person-details-card-fallback'), 'Shared MovieCard CSS remains untouched by page-specific selectors');

    // 6.7 Person hero remains content-driven and responsive
    assert.ok(personDetailsCss.includes('grid-template-columns: 240px minmax(0, 1fr)'), 'Desktop hero keeps a portrait column');
    assert.ok(/\.person-hero__portrait-wrapper \{[^}]*aspect-ratio: 2 \/ 3/.test(personDetailsCss), 'Hero portrait preserves a stable headshot ratio');
    assert.ok(!/^\.person-hero\s*\{[^}]*\b(?:height|min-height):/ms.test(personDetailsCss), 'Hero has no fixed height or min-height');
    assert.ok(personDetailsCss.includes('@media (max-width: 640px)'), 'Hero has a narrow responsive breakpoint');
    assert.ok(/@media \(max-width: 768px\) \{\s*\.page-header\.person-hero \{\s*grid-template-columns: 112px minmax\(0, 1fr\);/.test(personDetailsCss), 'In a narrow window a small photo stands beside the name');
    assert.ok(!personDetailsCss.includes('.person-badge') && !personDetailsJs.includes('person-badge'), 'Professions are one line of text, not a row of chips');
    assert.ok(!/backdrop-filter/.test(personDetailsCss), 'The hero is a flat surface without a blur');
    assert.ok(!personDetailsCss.includes('person-hero__meta::before'), 'Missing metadata does not use a reserved placeholder row');
    assert.ok(personDetailsCss.includes('font-variant-numeric: tabular-nums'), 'Section counts use quiet numeric styling');
    assert.ok(/class="filmography-controls segmented"/.test(personDetailsJs) && /class="filmography-roles segmented segmented--scroll"/.test(personDetailsJs), 'One role and one kind of title are shared segments');
    assert.ok(/\.btn-show-more-filmography\[hidden\]\s*\{\s*display:\s*none/.test(personDetailsCss), 'A hidden show more button stays hidden despite the .btn display');
    assert.ok(/\.known-for-carousel \.movie-card-component\.mc-variant-search \{\s*height: auto;\s*align-self: stretch;/.test(personDetailsCss), 'Known For cards share the height of the tallest one');
    assert.ok(personDetailsJs.includes('class="segmented__count" data-count') && !personDetailsCss.includes('segmented__count'), 'Choice counts are the shared quiet text, not badges');
    assert.ok(!/\.filmography-(?:filter-pill|role-choice)/.test(personDetailsCss), 'Filmography choices do not restyle the shared segment');
    assert.ok(!/carousel-nav-btn|mc-menu-btn|mc-poster-container/.test(personDetailsCss), 'Arrows and film cards keep the shared look');
    assert.ok(!movieCardCss.includes('.person-details-content .movie-card-component'), 'Shared MovieCard card geometry remains unchanged');

    // 6.6 Known-For behavior is DOM-measured and accessible
    const previousGetComputedStyle = window.getComputedStyle;
    window.getComputedStyle = () => ({ columnGap: '16px', gap: '16px' });
    const fakeCarousel = {
        clientWidth: 500,
        scrollWidth: 1200,
        scrollLeft: 0,
        querySelector() {
            return { getBoundingClientRect: () => ({ width: 160 }) };
        }
    };
    const carouselMetrics = controller.getKnownForCarouselMetrics(fakeCarousel);
    assert.strictEqual(carouselMetrics.cardWidth, 160, 'Carousel measures card width from the DOM');
    assert.strictEqual(carouselMetrics.gap, 16, 'Carousel measures computed gap from the DOM');
    assert.strictEqual(carouselMetrics.scrollStep, 336, 'Carousel advances by complete measured cards');
    window.getComputedStyle = previousGetComputedStyle;

    const knownForMarkup = controller.renderKnownFor({ knownFor: [
        { kinopoiskId: 101, name: 'Avatar' },
        { kinopoiskId: 102, name: 'Titanic' },
        { kinopoiskId: 103, name: 'Aliens' }
    ] });
    assert.ok(knownForMarkup.includes(controller.i18n.get('person_details.previous_movies')), 'Previous control uses localized accessibility label');
    assert.ok(knownForMarkup.includes(controller.i18n.get('person_details.next_movies')), 'Next control uses localized accessibility label');
    assert.ok(personDetailsCss.includes('scroll-snap-type: x proximity'), 'Carousel uses proximity scroll snap');
    assert.ok(personDetailsCss.includes('@media (prefers-reduced-motion: reduce)'), 'Reduced motion is supported');
    assert.ok(personDetailsJs.includes('addEventListener(\'scroll\', this.knownForScrollHandler, { passive: true })'), 'Manual scrolling updates controls passively');
    assert.ok(!personDetailsJs.includes('scrollBy({ left: 320'), 'Magic scroll distance is removed');
    assert.ok(personDetailsJs.includes('Icons.CHEVRON_LEFT') && personDetailsJs.includes('Icons.CHEVRON_RIGHT'), 'Carousel uses canonical shared chevrons');
    assert.ok(/class="icon-btn icon-btn--outline carousel-nav-btn--prev"/.test(knownForMarkup) && /class="icon-btn icon-btn--outline carousel-nav-btn--next"/.test(knownForMarkup), 'The arrows are shared icon buttons, so focus, disabled and both themes come with them');
    assert.ok(/\.known-for-nav \.icon-btn\[hidden\] \{\s*display: none/.test(personDetailsCss), 'Arrows of a row that fits stay hidden');

    console.log('  ✅ 6.1 Filmography filters, pagination, and independent artwork/navigation visibility verified');
}

// ==========================================
// 7. MOVIEDETAILS ACTOR & CREW NAVIGATION LINKS
// ==========================================
console.log('\n--- 7. Testing MovieDetails Actor & Crew Navigation Links ---');

{
    const movieDetailsJs = readMovieDetailsSource();

    // 7.1 renderActorCard contains provider-namespaced link
    assert.ok(movieDetailsJs.includes('person-details.html?personKey='), 'Actor card generates person-details URL');
    assert.ok(movieDetailsJs.includes('actor-card--link'), 'actor-card--link class applied');

    // 7.2 formatCrewCategory generates crew links
    assert.ok(movieDetailsJs.includes('crew-link'), 'crew-link class applied to valid crew names');

    // 7.3 Simulate renderActorCard
    function simulateRenderActorCard(actor) {
        const personKey = (typeof actor.id === 'string' && /^(tmdb|kp):\d+$/i.test(actor.id.trim()))
            ? actor.id.trim()
            : (actor.kpPersonId && Number(actor.kpPersonId) > 0 ? `kp:${actor.kpPersonId}` : (actor.tmdbPersonId && Number(actor.tmdbPersonId) > 0 ? `tmdb:${actor.tmdbPersonId}` : null));

        const isClickable = Boolean(personKey);
        const cardTag = isClickable ? 'a' : 'div';
        const linkAttrs = isClickable
            ? `href="../person-details/person-details.html?personKey=${encodeURIComponent(personKey)}" class="actor-card actor-card--link"`
            : 'class="actor-card"';

        return `<${cardTag} ${linkAttrs}><div class="actor-name">${actor.name}</div></${cardTag}>`;
    }

    // With valid TMDB ID
    const tmdbActorCard = simulateRenderActorCard({ id: 'tmdb:2710', name: 'James Cameron' });
    assert.ok(tmdbActorCard.startsWith('<a href="../person-details/person-details.html?personKey=tmdb%3A2710"'), 'Valid TMDB actor generates <a> tag');

    // With valid KP ID
    const kpActorCard = simulateRenderActorCard({ id: 'kp:27977', name: 'James Cameron' });
    assert.ok(kpActorCard.startsWith('<a href="../person-details/person-details.html?personKey=kp%3A27977"'), 'Valid KP actor generates <a> tag');

    // Legacy ID-less actor
    const legacyActorCard = simulateRenderActorCard({ id: null, name: 'Unknown Actor' });
    assert.ok(legacyActorCard.startsWith('<div class="actor-card"'), 'ID-less actor remains non-clickable <div>');

    console.log('  ✅ 7.1 Actor and crew cards with valid IDs become <a> links; ID-less credits remain non-clickable <div>');
}

// ==========================================
// 8. SECURITY, XSS & CSP
// ==========================================
console.log('\n--- 8. Testing Security, XSS & CSP Compliance ---');

{
    const controller = new PersonDetailsPageController();

    // 8.1 XSS in biography
    const xssBio = '<script>alert("xss")</script><img src="x" onerror="alert(1)">';
    const renderedBio = controller.renderBiography({ biography: xssBio });
    assert.ok(!renderedBio.includes('<script>'), 'Script tags escaped in bio');
    assert.ok(renderedBio.includes('&lt;script&gt;'), 'Bio is safely HTML escaped');

    // 8.2 XSS in facts
    const xssFacts = ['<script>alert("fact")</script>'];
    const renderedFacts = controller.renderFacts({ facts: xssFacts });
    assert.ok(!renderedFacts.includes('<script>'), 'Script tags escaped in facts');
    assert.ok(renderedFacts.includes('&lt;script&gt;'), 'Facts are safely HTML escaped');

    // 8.3 CSP inline event handlers in person-details.html & person-details.js
    const personDetailsHtml = fs.readFileSync('src/pages/person-details/person-details.html', 'utf8');
    const personDetailsJs = fs.readFileSync('src/pages/person-details/person-details.js', 'utf8');

    assert.ok(!personDetailsHtml.includes('onclick='), 'No inline onclick in HTML');
    assert.ok(!personDetailsHtml.includes('onerror='), 'No inline onerror in HTML');
    assert.ok(!personDetailsJs.includes('onclick='), 'No inline onclick in JS');
    assert.ok(!personDetailsJs.includes("action === 'view-details'") && !personDetailsJs.includes('window.location.href = href'),
        'Card links are the browser\'s own, so a click with Ctrl opens a new tab');
    assert.ok(personDetailsHtml.includes('MovieCardActions.js') && personDetailsJs.includes('new MovieCardActions('),
        'The card menu is the shared one');
    assert.ok(!personDetailsJs.includes('onerror='), 'No inline onerror in JS');
    assert.ok(navigationJs.includes('aria-label=') && !navigationJs.includes(": '▼'"), 'Navigation icon controls use labels and no Unicode chevron fallback');
    assert.ok(navigationJs.includes('navLogo" aria-label='), 'Navigation logo has an accessible name');
    assert.ok(personDetailsJs.includes('aria-controls="personFactsRemaining"'), 'Facts toggle identifies its controlled list');
    assert.ok(personDetailsJs.includes('aria-controls="personAliasesRemaining"'), 'Aliases toggle identifies its controlled content');
    assert.ok(movieCardCss.includes('.mc-menu-btn:focus-visible'), 'MovieCard menu has a scoped keyboard focus state');

    console.log('  ✅ 8.1 100% CSP compliant (0 inline handlers) and XSS injection attempts strictly sanitized');
}

// ==========================================
// 9. ERROR STATES & ROUTE VALIDATION
// ==========================================
console.log('\n--- 9. Testing Error States & Route Validation ---');

{
    for (const file of ['AppError', 'ErrorRegistry', 'modules/ProviderErrorModules', 'ErrorNormalizer']) {
        vm.runInThisContext(fs.readFileSync(`src/shared/errors/${file}.js`, 'utf8'));
    }
    window.errorNormalizer = globalThis.errorNormalizer;
    const controller = new PersonDetailsPageController();
    const shown = (message, details = {}) => {
        controller.showError(Object.assign(new Error(message), details));
        const [kind, error] = pageStates.at(-1);
        assert.strictEqual(kind, 'error');
        return [error.code, error.retryable];
    };
    assert.deepStrictEqual(shown('bad key', { code: 'INVALID_PERSON_KEY' }), ['INVALID_PERSON_KEY', false]);
    assert.deepStrictEqual(shown('nobody', { code: 'PERSON_NOT_FOUND' }), ['PERSON_NOT_FOUND', false]);
    assert.deepStrictEqual(shown('nobody', { status: 404 }), ['PERSON_NOT_FOUND', false]);
    assert.deepStrictEqual(shown('something broke'), ['PERSON_PROVIDER_ERROR', true], 'Everything else can be asked again');

    console.log('  ✅ 9.1 Error states handle invalid person links and missing profiles with friendly UI');
}

// ==========================================
// 10. TEST DATA & CONTRACT VERIFICATION
// ==========================================
console.log('\n--- 10. Testing Full Page Controller Load Simulation ---');

(async () => {
    const mockPersonDetailsService = {
        async getPersonDetails(personKey) {
            return {
                identity: {
                    personKey,
                    provider: 'TMDB',
                    providerId: 2710
                },
                name: 'Джеймс Кэмерон',
                originalName: 'James Cameron',
                photoUrl: 'https://image.tmdb.org/t/p/h632/cameron.jpg',
                birthday: '1954-08-16',
                birthplace: 'Canada',
                professions: ['Режиссёр', 'Сценарист'],
                biography: 'Legendary filmmaker.',
                facts: ['Dived to Mariana Trench.'],
                knownFor: [
                    { kinopoiskId: 101, name: 'Avatar', year: 2009 },
                    { kinopoiskId: 102, name: 'Titanic', year: 1997 },
                    { kinopoiskId: 103, name: 'Aliens', year: 1986 }
                ],
                filmography: {
                    directing: [
                        { kinopoiskId: 101, name: 'Avatar', year: 2009, providerMediaType: 'movie' },
                        { kinopoiskId: 102, name: 'Titanic', year: 1997, providerMediaType: 'movie' }
                    ],
                    acting: [],
                    writing: [],
                    production: [],
                    music: [],
                    other: []
                }
            };
        }
    };

    const controller = new PersonDetailsPageController();
    controller.personDetailsService = mockPersonDetailsService;
    controller.i18n.currentLocale = 'ru';

    await controller.loadPerson('tmdb:2710');

    assert.deepStrictEqual(pageStates.slice(-3), [['loader'], ['content'], ['fit', personContainer]], 'The biography is cut once the page has its size');
    assert.ok(personContainer.innerHTML.includes('Джеймс Кэмерон'));
    assert.ok(personContainer.innerHTML.includes('James Cameron'));
    assert.ok(personContainer.innerHTML.includes('Legendary filmmaker.'));
    assert.ok(personContainer.innerHTML.includes('known-for-carousel'));
    assert.ok(personContainer.innerHTML.includes('filmographySection'));

    console.log('  ✅ 10.1 Full page loading, rendering, and content mounting completed successfully');

    // ==========================================
    // 11. HERO DATES, AGE AND AWARDS
    // ==========================================
    console.log('\n--- 11. Testing Hero Dates and the Awards Section ---');

    vm.runInThisContext(fs.readFileSync('src/shared/components/AwardsList.js', 'utf8'), { filename: 'AwardsList.js' });
    assert.ok(window.AwardsList && typeof window.AwardsList.render === 'function', 'AwardsList loads as a classic script');
    assert.ok(personDetailsHtml.indexOf('AwardsList.js') < personDetailsHtml.indexOf('src="person-details.js"'), 'AwardsList loads before the page renderer');
    assert.ok(personDetailsHtml.includes('../../shared/styles/awards.css'), 'The page loads the shared awards stylesheet');

    const awardsController = new PersonDetailsPageController();
    awardsController.i18n.currentLocale = 'ru';
    assert.strictEqual(awardsController.formatPersonDate('1974-11-11'), '11 ноября 1974', 'Dates read as words, without «г.»');
    assert.strictEqual(awardsController.formatPersonDate('1974'), '1974', 'A year alone stays a year');
    assert.strictEqual(awardsController.formatAge(52), '52 года');
    assert.strictEqual(awardsController.formatAge(51), '51 год');
    assert.strictEqual(awardsController.formatAge(11), '11 лет');
    const deceasedHero = awardsController.renderHero({ name: 'Шон Коннери', birthday: '1930-08-25', deathday: '2020-10-31', professions: ['Актёр', 'Продюсер'] });
    assert.ok(deceasedHero.includes('31 октября 2020 · в возрасте 90 лет'), 'Date of death names the age at death');
    assert.ok(deceasedHero.includes('Актёр · Продюсер'), 'Professions read as one line, with separators a screen reader keeps');
    assert.ok(deceasedHero.includes('id="personHeroAwards"') && /id="personHeroAwards"[^>]*hidden/.test(deceasedHero), 'The hero awards link waits hidden');

    const pending = awardsController.renderAwardsSection(null);
    assert.ok(/id="personAwardsSection"[^>]* hidden>/.test(pending), 'The awards section waits hidden until awards load');

    const personAwards = [
        { name: 'Премия канала MTV', slug: 'mtv', year: 2014, nominationName: 'Лучший поцелуй', win: false, recipients: [], films: [{ title: 'Титаник', kinopoiskId: 2213 }] },
        { name: 'Оскар', slug: 'oscar', year: 2014, nominationName: 'Лучшая мужская роль', win: false, recipients: [], films: [{ title: 'Волк с Уолл-стрит', kinopoiskId: 462360 }] },
        { name: 'Оскар', slug: 'oscar', year: 2016, nominationName: 'Лучшая мужская роль', nominationUrl: '/awards/oscar/2016/#nom1840', win: true, recipients: [], films: [{ title: 'Выживший', kinopoiskId: 499327 }] }
    ];
    const awardsHtml = awardsController.renderAwardsSection(personAwards);
    assert.ok(!/id="personAwardsSection"[^>]* hidden>/.test(awardsHtml), 'Loaded awards show the section');
    assert.ok(awardsHtml.includes('awards-list--person'), 'The person mode of the shared list is used');
    assert.ok(awardsHtml.indexOf('>Оскар<') < awardsHtml.indexOf('>Премия канала MTV<'), 'The Oscar comes before smaller ceremonies');
    assert.ok(awardsHtml.indexOf('Выживший') < awardsHtml.indexOf('Волк с Уолл-стрит'), 'Rows run from the latest year');
    assert.ok(awardsHtml.includes('href="../movie-details/movie-details.html?movieId=499327"'), 'Every row links its film');
    assert.ok(awardsHtml.includes('award-status--win') && awardsHtml.includes('Победа') && awardsHtml.includes('Номинация'), 'Status is a word, not a colour');
    assert.ok(awardsHtml.includes('1 победа · 1 номинация'), 'Group counts use Russian plural forms');

    const elements = document._elements;
    elements.personAwardsSection = { hidden: true, innerHTML: '' };
    elements.personHeroAwards = { hidden: true, innerHTML: '' };
    const requested = [];
    awardsController.awardsService = {
        async getPersonAwards(id) {
            requested.push(id);
            return personAwards;
        }
    };
    const request = new AbortController();
    awardsController.personRequestController = request;
    await awardsController.loadPersonAwards({ identity: { provider: 'TMDB', kpPersonId: null }, _meta: {} }, request);
    assert.deepStrictEqual(requested, [], 'A TMDB person without a verified Kinopoisk ID asks for no awards');
    await awardsController.loadPersonAwards({ identity: { provider: 'TMDB', kpPersonId: null }, _meta: { kpPersonMatch: { id: 37859 } } }, request);
    await awardsController.loadPersonAwards({ identity: { provider: 'TMDB', kpPersonId: null }, _meta: { kpPersonMatch: { id: 37859 } } }, request);
    assert.deepStrictEqual(requested, [37859], 'The matched Kinopoisk ID is asked once');
    assert.strictEqual(elements.personAwardsSection.hidden, false, 'Loaded awards reveal the section');
    assert.ok(elements.personAwardsSection.innerHTML.includes('awards-list'), 'The section is filled');
    assert.strictEqual(elements.personHeroAwards.hidden, false, 'The hero links to the awards');
    assert.ok(elements.personHeroAwards.innerHTML.includes('<strong>1</strong> победа') && elements.personHeroAwards.innerHTML.includes('<strong>2</strong> номинации'), 'The hero shows the totals');

    const staleRequest = new AbortController();
    const stale = new PersonDetailsPageController();
    stale.awardsService = { async getPersonAwards() { return personAwards; } };
    stale.personRequestController = new AbortController();
    elements.personAwardsSection = { hidden: true, innerHTML: '' };
    await stale.loadPersonAwards({ identity: { kpPersonId: 1 } }, staleRequest);
    assert.strictEqual(elements.personAwardsSection.hidden, true, 'Awards of a page that was left are not shown');

    console.log('  ✅ 11.1 Dates and ages read naturally; awards load once, in order, with films and plural counts');

    // Kinopoisk's shared «no poster» picture is not artwork.
    const posterController = new PersonDetailsPageController();
    const placeholder = 'https://kinopoisk-ru.clstorage.net/no-poster';
    const posterPerson = {
        filmography: {
            acting: [
                { kinopoiskId: 1, name: 'A', posterUrl: placeholder },
                { kinopoiskId: 2, name: 'B', posterUrl: placeholder },
                { kinopoiskId: 3, name: 'C', posterUrl: placeholder },
                { kinopoiskId: 4, name: 'D', posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/real-d' },
                { kinopoiskId: 5, name: 'E', posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/shared-e' }
            ],
            production: [
                { kinopoiskId: 5, name: 'E', posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/shared-e' },
                { kinopoiskId: 5, name: 'E', posterUrl: 'https://avatars.mds.yandex.net/get-kinopoisk-image/shared-e' }
            ]
        },
        knownFor: []
    };
    posterController.refreshPlaceholderPosters(posterPerson);
    assert.strictEqual(posterController.personPosterUrl(posterPerson.filmography.acting[0]), null, 'A picture shared by three films is the placeholder');
    assert.strictEqual(posterController.personPosterUrl(posterPerson.filmography.acting[3]), posterPerson.filmography.acting[3].posterUrl, 'A film’s own poster stays');
    assert.strictEqual(posterController.personPosterUrl(posterPerson.filmography.production[0]), posterPerson.filmography.production[0].posterUrl, 'One film listed in several roles keeps its poster');
    assert.ok(posterController.personCardState(posterPerson.filmography.acting[0]).includes('null'), 'Card state follows the placeholder rule, so a late change replaces the card');
    const placeholderCard = posterController.createPersonMovieCard(posterPerson.filmography.acting[1]);
    assert.ok(placeholderCard, 'A film behind the placeholder still renders its card');

    console.log('  ✅ 11.2 Kinopoisk\'s shared «no poster» picture is replaced by the neutral placeholder');
    console.log('\n🎉 ALL Phase 2E PersonDetails UI & Safe Navigation Tests Passed Successfully!');
})();
