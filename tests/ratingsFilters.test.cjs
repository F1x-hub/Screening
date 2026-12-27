/**
 * Search, filters and sorting of the Ratings page: the real page script and markup over a database that
 * answers in parts. What is asked for, what the page says while the rest is on its way, and what is left
 * after a failure.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const load = file => import(pathToFileURL(path.join(root, file)));
const settle = async () => { for (let turn = 0; turn < 8; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

const TOTAL = 700;
/** Film 1 was rated last. Titles go against the dates, averages and years in circles of their own. */
const FILMS = Array.from({ length: TOTAL }, (_, index) => {
    const id = index + 1;
    return {
        id: String(id), kinopoiskId: id, name: `Фильм ${String(TOTAL - index).padStart(4, '0')}`, alternativeName: id === 690 ? 'Inception' : '',
        year: id === 650 ? 1933 : 2000 + (id % 20), genres: [id % 2 ? 'драма' : 'мелодрама'], posterUrl: `https://example.test/${id}.jpg`,
        avgRating: 1 + ((id * 37) % 91) / 10, ratingsCount: 1, hasCommunityRating: true,
        lastRatingUpdatedAt: new Date(Date.UTC(2026, 0, 1) - id * 60000).toISOString()
    };
});
const raterOf = id => (id === 640 ? 'late' : id % 3 ? 'friend' : 'me');

async function openRatings({ filters, kept = {}, visitor = { uid: 'me' }, scan = { ids: [], years: [...new Set(FILMS.map(film => String(film.year)))], genres: ['Драма', 'мелодрама', 'драма', 'аниме'], total: TOTAL } } = {}) {
    const { window } = new JSDOM(read('src/pages/ratings/ratings.html'), {
        url: 'https://extension.test/src/pages/ratings/ratings.html', runScripts: 'outside-only', pretendToBeVisual: true
    });
    if (window.document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve));
    if (filters) window.localStorage.setItem('ratingsPageFilters', JSON.stringify(filters));
    window.scrollTo = () => {};
    window.console.error = window.console.warn = () => {};
    window.matchMedia = () => ({ matches: true, addEventListener() {} });
    const storage = { user: visitor, ...kept };
    window.chrome = {
        runtime: { getURL: file => `https://extension.test/${file}`, onMessage: { addListener() {} } },
        storage: { local: {
            get: async keys => Object.fromEntries([keys].flat().filter(key => key in storage).map(key => [key, structuredClone(storage[key])])),
            set: async values => { Object.assign(storage, structuredClone(values)); }
        } }
    };
    window.IntersectionObserver = class { observe() {} disconnect() {} };

    // The list is as long as its cards: jsdom has no layout, 700 px of window hold a dozen of them.
    window.innerHeight = 700;
    const isShown = node => { for (; node; node = node.parentElement) if (node.style.display === 'none' || node.hidden) return false; return true; };
    window.document.getElementById('scrollSentinel').getBoundingClientRect = () => {
        const grid = window.document.getElementById('moviesGrid');
        return { top: isShown(grid) ? grid.children.length * 160 : 0 };
    };

    const { locales } = await load('src/shared/i18n/locales.js');
    const [dates, provider, search, themes] = await Promise.all(['src/shared/utils/dateUtils.js', 'src/shared/utils/providerRatings.js',
        'src/shared/utils/titleSearch.js', 'src/shared/config/franchiseRatingThemes.js'].map(load));
    Object.assign(window, dates, provider, search, themes, {
        getRatingIconMarkup: () => '<svg></svg>',
        nextPicture: () => new Promise(resolve => setTimeout(resolve)),
        i18n: {
            locales, currentLocale: 'ru', init: async () => {}, translatePage() {}, onLocaleChange() {}, formatRelativeTime: () => '',
            get: key => key.split('.').reduce((node, part) => node?.[part], locales.ru) ?? key,
            plural(key, count) { return this.get(`${key}.${new Intl.PluralRules('ru').select(count)}`).replace('{count}', count); }
        },
        MovieCardActions: class { bind() {} pending() {} }
    });

    const asked = [];
    const server = { hold: null, films: null, ratings: null, wholeReads: 0 };
    const raters = id => [{ id: `${raterOf(id)}_${id}`, userId: raterOf(id), userName: raterOf(id), movieId: id, rating: 1 + (id % 10), createdAt: '2026-01-01' }];
    const films = {
        getRatedScan: async () => scan ?? new Promise(() => {}),
        async getMoviesByAvgRating(query) {
            asked.push(query);
            await server.hold;
            server.films?.(query);
            const inRange = FILMS.filter(film => film.avgRating >= query.minAvgRating && film.avgRating <= query.maxAvgRating);
            if (query.sortBy === 'avg') inRange.sort((a, b) => (query.sortDir === 'asc' ? 1 : -1) * (a.avgRating - b.avgRating || Number(a.id > b.id) - 0.5));
            const from = query.lastDoc || 0;
            const next = from + query.limit;
            return { movies: structuredClone(inRange.slice(from, next)), lastDoc: next, hasMore: next < inRange.length };
        },
        watchNewestRatedMovies: () => () => {},
        mergeMovieMetadata: (fresh, known) => ({ ...known, ...fresh }),
        getLocalCachedMovies: async () => ({})
    };
    window.MovieCacheService = { keptRatedScan: async () => scan, mergeMovieMetadata: films.mergeMovieMetadata };
    window.firebaseManager = {
        getVisitor: async () => visitor, getCurrentUser: () => visitor, countDocuments: async () => (scan ? TOTAL : null),
        getMovieCacheService: () => films,
        getRatingService: () => ({
            async readEveryRating() {
                server.ratings?.();
                server.wholeReads += 1;
                return FILMS.flatMap(film => raters(film.kinopoiskId));
            },
            async getMovieRatingsBatch(ids, limit, { known }) {
                if (!known) server.ratings?.();
                return { averages: {}, ratersByMovie: new Map(ids.map(id => [id, known ? known.filter(rating => rating.movieId === id) : raters(id)])) };
            }
        }),
        getUserService: () => ({ getUserProfilesByIds: async ids => ids.map(id => ({ id, userId: id, displayName: `Имя ${id}` })) }),
        getKinopoiskService: () => ({})
    };
    for (const file of ['src/shared/errors/AppError.js', 'src/shared/errors/ErrorRegistry.js', 'src/shared/errors/modules/ProviderErrorModules.js',
        'src/shared/errors/ErrorNormalizer.js', 'src/shared/errors/ErrorPresentation.js', 'src/shared/utils/Utils.js', 'src/shared/components/MovieCard.js',
        'src/shared/components/SortControl.js', 'src/shared/components/FilterControls.js']) window.eval(read(file));
    window.eval(read('src/pages/ratings/ratings.js').replace(/^import .*$/gm, '') + '\nwindow.ratingsPage = new RatingsPageManager();');
    await settle();

    const $ = id => window.document.getElementById(id);
    return {
        window, page: window.ratingsPage, asked, server, storage, $,
        limits: () => asked.splice(0).map(query => query.limit),
        titles: () => [...$('moviesGrid').querySelectorAll('.mc-title')].map(node => Number(node.textContent.trim().split(' ').at(-1))),
        years: () => [...$('yearFilter').options].map(option => option.value).filter(Boolean),
        line: () => $('resultsCount').textContent,
        isShown: id => isShown($(id)),
        isBusy: () => $('moviesGrid').getAttribute('aria-busy') === 'true',
        banner: () => window.document.querySelector('[data-retry]'),
        choose: async (id, value) => {
            $(id).value = value;
            $(id).dispatchEvent(new window.Event('change', { bubbles: true }));
            await settle();
        },
        type: async text => {
            $('movieSearchInput').value = text;
            $('movieSearchInput').dispatchEvent(new window.Event('input', { bubbles: true }));
            await new Promise(resolve => setTimeout(resolve, 170));
            await settle();
        },
        chips: () => [...$('activeFiltersList').querySelectorAll('.chip__remove')]
    };
}

(async () => {
    // From the top: a dozen films, the number of all, and every year at once.
    {
        const ratings = await openRatings();
        assert.deepEqual(ratings.limits(), [12]);
        assert.equal(ratings.line(), '700 фильмов', 'the number of all films, not of the loaded part');
        assert.equal(ratings.years().length, 21, 'years of films that are not loaded are offered too');
        assert.equal(ratings.years().at(-1), '1933');

        // A film from the end of the list is found in few large parts, and nobody says «not found» before the end.
        const answer = Promise.withResolvers();
        ratings.server.hold = answer.promise;
        await ratings.choose('yearFilter', '1933');
        assert.equal(ratings.line(), 'Найдено: 0, ищем дальше…');
        assert.deepEqual([ratings.isShown('loadingSection'), ratings.isShown('emptyState')], [true, false]);
        answer.resolve();
        ratings.server.hold = null;
        await settle();
        assert.deepEqual(ratings.titles(), [51]);
        assert.deepEqual(ratings.limits(), [100, 500, 500]);
        assert.equal(ratings.server.wholeReads, 1, 'the ratings of the large parts come in one read');
        assert.equal(ratings.line(), 'Найдено: 1 из 700');
        assert.deepEqual([ratings.isShown('loadingSection'), ratings.isShown('moviesGrid'), ratings.isBusy()], [false, true, false]);

        // Everything is here now: another choice asks for nothing.
        await ratings.choose('yearFilter', '');
        const genres = [...ratings.window.document.getElementById('genreFilter').options].map(option => option.textContent);
        assert.deepEqual(genres, ['Все жанры', 'Аниме', 'Драма', 'Мелодрама'], 'one genre in two spellings is one choice');
        await ratings.choose('genreFilter', 'Драма');
        assert.equal(ratings.line(), 'Найдено: 350 из 700', 'dramas alone, without the melodramas');
        await ratings.choose('sortFilter', 'avg-rating-desc');
        await ratings.choose('sortFilter', 'title-asc');
        assert.equal(ratings.titles()[0], 2);
        await ratings.choose('userFilter', 'late');
        assert.equal(ratings.titles().length, 0);
        await ratings.choose('genreFilter', '');
        assert.deepEqual(ratings.titles(), [61], 'a person met in a later part is in the list of people');
        assert.deepEqual(ratings.limits(), []);
        ratings.window.close();
    }

    // The window is full before the whole list is looked through: the number is not final, and the line says so.
    {
        const ratings = await openRatings();
        await ratings.choose('genreFilter', 'Драма');
        assert.equal(ratings.line(), `Пока найдено: ${ratings.page.filteredMovies.length}`);
        assert.ok(ratings.page.movies.length < TOTAL);
        ratings.window.close();
    }

    // Nothing found, and the way back: the list is there again.
    {
        const ratings = await openRatings();
        await ratings.type('нет такого');
        assert.deepEqual([ratings.isShown('emptyState'), ratings.isShown('loadingSection'), ratings.titles().length], [true, false, 0]);
        assert.equal(ratings.line(), 'Найдено: 0 из 700');
        ratings.chips()[0].click();
        await settle();
        assert.deepEqual([ratings.isShown('emptyState'), ratings.isShown('moviesGrid'), ratings.titles().length > 0], [false, true, true]);
        assert.equal(ratings.window.document.activeElement.id, 'clearFiltersBtn', 'the focus does not fall out of the page with the chip');

        // By the original title, and by words in any order.
        await ratings.type('inception');
        assert.deepEqual(ratings.titles(), [11]);
        await ratings.type('0011 ФИЛЬМ');
        assert.deepEqual(ratings.titles(), [11]);
        ratings.window.close();
    }

    // A sort of the page's own is drawn once, from the whole list; until then the old cards say that they are old.
    {
        const ratings = await openRatings();
        ratings.limits();
        const answer = Promise.withResolvers();
        ratings.server.hold = answer.promise;
        const before = ratings.titles();
        await ratings.choose('sortFilter', 'title-asc');
        assert.deepEqual([ratings.titles(), ratings.isBusy()], [before, true]);
        assert.equal(ratings.line(), 'Загружаем все фильмы: 12…');
        const draws = [];
        const { renderMovies } = ratings.page;
        ratings.page.renderMovies = function () { draws.push(this.filteredMovies.length); return renderMovies.call(this); };
        answer.resolve();
        ratings.server.hold = null;
        await settle();
        assert.deepEqual(ratings.titles().slice(0, 3), [1, 2, 3]);
        assert.deepEqual([draws[0], new Set(draws).size, ratings.isBusy()], [700, 1, false]);
        assert.deepEqual(ratings.limits(), [500, 500]);
        assert.equal(ratings.line(), '700 фильмов');
        assert.equal(ratings.storage.ratings_cache_me.ratings[0].movie.name, 'Фильм 0001', 'the next visit starts in this order');
        ratings.window.close();
    }

    // Another order of the database: the cards wait for it, a slower answer to the choice before is not drawn.
    {
        const ratings = await openRatings();
        const [slow, quick] = [Promise.withResolvers(), Promise.withResolvers()];
        ratings.server.hold = slow.promise;
        await ratings.choose('sortFilter', 'avg-rating-asc');
        assert.ok(ratings.isBusy());
        ratings.server.hold = quick.promise;
        await ratings.choose('sortFilter', 'avg-rating-desc');
        quick.resolve();
        await settle();
        const best = ratings.titles();
        assert.equal(ratings.isBusy(), false);
        slow.resolve();
        await settle();
        assert.deepEqual(ratings.titles(), best);
        assert.equal(ratings.page.movies[0].averageRating, 10);

        // It fails: the films that are here come in the chosen order, and the line carries the retry.
        ratings.server.hold = null;
        ratings.server.films = () => { throw Object.assign(new Error('no answer'), { code: 'unavailable' }); };
        await ratings.choose('sortFilter', 'date-desc');
        assert.equal(ratings.isBusy(), false);
        assert.deepEqual([...ratings.titles()].sort(), [...best].sort());
        assert.notDeepEqual(ratings.titles(), best);
        ratings.server.films = null;
        ratings.banner().click();
        await settle();
        assert.equal(ratings.titles()[0], TOTAL);
        assert.equal(ratings.banner(), null);
        ratings.window.close();
    }

    // The ratings of a part did not come: the part is asked for again, and no film is lost.
    for (const answered of [0, 1]) {
        const ratings = await openRatings();
        let asked = 0;
        ratings.server.ratings = () => { if (asked++ === answered) throw Object.assign(new Error('no answer'), { code: 'unavailable' }); };
        await ratings.choose('yearFilter', '1933');
        assert.equal(ratings.isShown('emptyState'), false, 'the films of the failed part may hold it');
        assert.equal(ratings.isShown('loadingSection'), false);
        assert.equal(ratings.line(), 'Пока найдено: 0');
        ratings.banner().click();
        await settle();
        assert.deepEqual(ratings.titles(), [51]);
        assert.equal(ratings.page.movies.length, TOTAL);
        ratings.window.close();
    }

    // A range of averages is the database's work, unless every film of it is here.
    {
        const ratings = await openRatings();
        const range = async (from, to) => {
            Object.assign(ratings.page.filters, { avgRatingFrom: from, avgRatingTo: to });
            ratings.page.applyChoice();
            await settle();
        };
        ratings.limits();
        const answer = Promise.withResolvers();
        ratings.server.hold = answer.promise;
        await range(9.5, 10);
        assert.equal(ratings.line(), 'Загрузка…', 'the cards of the list before are not called found');
        answer.resolve();
        ratings.server.hold = null;
        await settle();
        const [asked] = ratings.asked;
        assert.deepEqual([asked.minAvgRating, asked.sortBy, asked.limit], [9.5, 'avg', 12]);
        await ratings.choose('genreFilter', 'Драма');
        ratings.limits();
        const count = ratings.titles().length;
        await range(9.8, 10);
        assert.ok(ratings.titles().length < count && ratings.titles().length > 0);
        assert.deepEqual(ratings.limits(), [], 'a part of a whole range is here');
        assert.equal(ratings.line(), `Найдено: ${ratings.titles().length} из 700`);
        await range(1, 10);
        assert.equal(ratings.limits().length > 0, true, 'a wider one is asked for');
        ratings.window.close();
    }

    // This browser's copy is drawn first; a filter saved from the last visit is looked for through the whole list.
    {
        const copy = { ratings: [{ movieId: 1, rating: 5, allRaters: [], movie: FILMS[0] }], profiles: [], users: [{ id: 'late', displayName: 'Имя late' }], timestamp: 1 };
        const ratings = await openRatings({ kept: { ratings_cache_me: copy }, filters: { user: 'late' } });
        assert.equal(ratings.$('userFilter').selectedOptions[0].textContent, 'Имя late');
        assert.match(ratings.chips()[0].getAttribute('aria-label'), /Имя late/);
        assert.deepEqual(ratings.titles(), [61]);
        assert.deepEqual(ratings.limits(), [100, 500, 500]);
        ratings.window.close();
    }

    // The number and the years of all films are not known: the page says what it has.
    {
        const ratings = await openRatings({ scan: null });
        assert.equal(ratings.line(), 'Показано: 12');
        assert.equal(ratings.years().length, 12);
        await ratings.choose('sortFilter', 'year-asc');
        assert.equal(ratings.line(), '700 фильмов');
        assert.equal(ratings.titles()[0], 51);
        ratings.window.close();
    }

    // A guest has the card and no list.
    {
        const ratings = await openRatings({ visitor: null });
        assert.deepEqual(ratings.limits(), []);
        assert.ok(ratings.window.document.querySelector('.empty-state-title').textContent);
        ratings.window.close();
    }

    console.log('Ratings filters tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
