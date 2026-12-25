/**
 * The catalogue around its list: a page size that a resized window does not change, pages without
 * new titles, steps of «Back», the years' arrows, and the way back to an opened list.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { loadI18n } = require('./helpers/i18n.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * @param {Object} [options]
 * @param {(page: number, query: Object) => Object} [options.answer] - one page of the service
 */
async function openCatalog({ search = '?category=films', place, answer } = {}) {
    const { window } = new JSDOM(read('src/pages/catalog/catalog.html'), {
        url: `https://extension.test/src/pages/catalog/catalog.html${search}`, runScripts: 'outside-only', pretendToBeVisual: true
    });
    if (window.document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve));
    if (place) window.history.replaceState({ place }, '');
    window.scrollTo = () => {};
    window.ResizeObserver = class { observe() {} disconnect() {} };
    const ends = [];
    window.IntersectionObserver = class {
        constructor(callback) { ends.push(isIntersecting => callback([{ isIntersecting }])); }
        observe() {}
        unobserve() {}
    };
    window.i18n = Object.assign(loadI18n(), { init: async () => {}, translatePage() {}, onLocaleChange() {} });
    const asked = [];
    window.CatalogService = class {
        async getCategoryPage(category, query) {
            asked.push(structuredClone({ category, ...query }));
            return answer?.(query.page, query) ?? {
                page: query.page, totalPages: 9, totalResults: 9 * query.pageSize,
                items: Array.from({ length: query.pageSize }, (_, index) => ({ mediaType: 'movie', tmdbId: query.page * 1000 + index }))
            };
        }
    };
    window.HomeRenderer = class {
        createMovieCard(item) {
            const card = window.document.createElement('article');
            card.dataset.id = item.tmdbId;
            return card;
        }
        bindCardMenus() {}
        enterVisibleGrid() {}
    };
    for (const file of ['src/shared/utils/Utils.js', 'src/shared/config/catalogCategories.js', 'src/shared/components/FilterControls.js', 'src/shared/components/SortControl.js', 'src/shared/components/MovieCard.js', 'src/pages/catalog/catalog.js']) {
        window.eval(read(file));
    }
    const page = new window.CatalogPage();
    let columns = 6;
    page.getCatalogPageSize = () => columns * 4;
    await page.init();
    const $ = id => window.document.getElementById(id);
    return {
        window, page, asked, $,
        cards: () => $('catalogGrid').querySelectorAll('article').length,
        resizeTo(value) { columns = value; },
        reachEnd: async () => { ends.at(-1)(true); await settle(); },
        change(id, value) { $(id).value = value; $(id).dispatchEvent(new window.Event('change', { bubbles: true })); },
        address: () => window.location.search
    };
}

(async () => {
    // Pages are cut by one size: a window resized between them used to skip titles.
    {
        const catalog = await openCatalog();
        catalog.resizeTo(3);
        await catalog.reachEnd();
        assert.deepEqual(catalog.asked.map(({ page, pageSize }) => [page, pageSize]), [[1, 24], [2, 24]]);
        assert.equal(catalog.cards(), 48);
        // Two pages come by themselves, then the button; a press starts the next two.
        await catalog.reachEnd();
        await catalog.reachEnd();
        assert.equal(catalog.page.currentPage, 3);
        catalog.$('catalogLoadMoreButton').click();
        await settle();
        await catalog.reachEnd();
        assert.equal(catalog.page.currentPage, 5);
        catalog.window.close();
    }

    // The end of the list in view while a page is loading does not use up a turn.
    {
        const first = Promise.withResolvers();
        const opening = openCatalog({ answer: page => (page === 1 ? first.promise : undefined) });
        await settle();
        first.resolve({ page: 1, totalPages: 9, totalResults: 200, items: [{ tmdbId: 1 }] });
        const catalog = await opening;
        catalog.page.isLoading = true;
        await catalog.reachEnd();
        await catalog.reachEnd();
        catalog.page.isLoading = false;
        await catalog.reachEnd();
        await catalog.reachEnd();
        assert.equal(catalog.page.currentPage, 3);
        catalog.window.close();
    }

    // A page of titles that are here already is passed over.
    {
        const catalog = await openCatalog({ answer: page => ({ page, totalPages: 9, totalResults: 90, items: [{ tmdbId: page < 4 ? 1 : page }] }) });
        await catalog.reachEnd();
        assert.deepEqual(catalog.asked.map(({ page }) => page), [1, 2, 3, 4]);
        assert.equal(catalog.cards(), 2);
        assert.equal(catalog.page.currentPage, 4);
        catalog.window.close();
    }

    // Filters: each is a step of «Back», the same one changed again is not; the years wait for the arrows to rest.
    {
        const catalog = await openCatalog();
        const { window } = catalog;
        const steps = window.history.length;
        for (const year of ['2001', '2002', '2003']) catalog.change('catalogYearFrom', year);
        assert.equal(window.history.length, steps + 1);
        assert.equal(catalog.address(), '?category=films&yearFrom=2003');
        assert.equal(catalog.asked.length, 1, 'no request while the arrows run');
        await new Promise(resolve => setTimeout(resolve, 300));
        assert.deepEqual(catalog.asked.slice(1).map(({ yearFrom }) => yearFrom), ['2003']);
        catalog.change('catalogGenre', '35');
        await settle();
        assert.equal(window.history.length, steps + 2);
        assert.equal(catalog.asked.at(-1).genre, '35');
        const back = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));
        window.history.back();
        await back;
        await settle();
        assert.equal(catalog.$('catalogGenre').value, '');
        assert.equal(catalog.asked.at(-1).yearFrom, '2003');
        // «Сбросить» leaves the heading of the section, not of the filter that is gone.
        catalog.$('catalogReset').click();
        await settle();
        assert.equal(catalog.address(), '?category=films');
        assert.equal(catalog.$('catalogTitle').textContent, window.i18n.get('catalog.categories.films.title'));
        window.close();
    }

    // Series have genres of their own; a genre a section does not have is dropped.
    {
        const series = await openCatalog({ search: '?category=series&genre=10765' });
        assert.equal(series.$('catalogGenre').value, '10765');
        assert.equal(series.asked[0].genre, '10765');
        series.window.close();
        const films = await openCatalog({ search: '?category=films&genre=10765' });
        assert.equal(films.$('catalogGenre').value, '');
        assert.equal(films.asked[0].genre, '');
        films.window.close();
    }

    // Countries by name; a link may bring one that is not in the list, or no country at all.
    {
        const catalog = await openCatalog({ search: '?category=films&country=mn' });
        const { $, window } = catalog;
        const options = () => [...$('catalogCountry').options].map(option => option.textContent);
        assert.equal($('catalogCountry').value, 'MN');
        assert.equal(catalog.asked[0].country, 'MN');
        assert.equal(options()[0], 'Все страны');
        assert.deepEqual(options().slice(1), options().slice(1).toSorted((a, b) => a.localeCompare(b)));
        for (const name of ['Монголия', 'СССР', 'Россия', 'США', 'Южная Корея', 'ЮАР']) assert.ok(options().includes(name), name);
        catalog.change('catalogCountry', 'SU');
        await settle();
        assert.equal(catalog.address(), '?category=films&country=SU');
        assert.equal(catalog.asked.at(-1).country, 'SU');
        catalog.$('catalogReset').click();
        await settle();
        assert.ok(!options().includes('Монголия') && $('catalogCountry').value === '');
        window.close();
        const wrong = await openCatalog({ search: '?category=films&country=Россия' });
        assert.equal(wrong.asked[0].country, '');
        wrong.window.close();
    }

    // «Back» from a film: the pages that were open come together, cut as they were, and are painted once.
    {
        const catalog = await openCatalog({ place: { pages: 3, size: 18, y: 2400 } });
        assert.deepEqual(catalog.asked.map(({ page, pageSize }) => [page, pageSize]), [[1, 18], [2, 18], [3, 18]]);
        assert.equal(catalog.cards(), 54);
        assert.equal(catalog.page.currentPage, 3);
        catalog.window.document.body.click();
        assert.deepEqual({ ...catalog.window.history.state.place }, { pages: 3, size: 18, y: 0 });
        catalog.window.close();
    }

    console.log('Catalogue page: page size, automatic pages, repeated titles, steps of «Back», years, genres, countries and the way back pass.');
})().catch(error => { console.error(error); process.exit(1); });
