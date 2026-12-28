// «Прокат» page in jsdom, over its real texts: what each tab asks for, how failures stay apart, a
// repaint in place, the running year and January, the user's own marks, links into the page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { pageScript } = require('./helpers/i18n.cjs');
const BoxOfficeService = require('../src/shared/services/BoxOfficeService.js');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const fixture = name => read(`tests/fixtures/the-numbers/${name}`);
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
// jsdom starts its frame over with every repaint asked for, so all the answers have to be in first.
const frames = () => tick(300);

const WEEKEND = BoxOfficeService.parseWeekend(fixture('weekend.html'));
const WORLD = BoxOfficeService.parseWorldRecords(fixture('records-worldwide.html'));
const DOMESTIC = BoxOfficeService.parseDomesticRecords(fixture('records-domestic.html'));
const YEAR = BoxOfficeService.parseYear(fixture('year-2025.html'));
const FILM = BoxOfficeService.parseFilm(fixture('film.html'));
const TUESDAY = new Date(2026, 10, 24, 12).getTime();

/** The page with a fake service; `behaviour` decides what each chart answers. */
function openPage(hash, behaviour = {}) {
    const html = read('src/pages/box-office/box-office.html');
    const body = /<body>([\s\S]*?)<script/.exec(html)[1];
    const dom = new JSDOM(`<!doctype html><html lang="ru"><body>${body}</body></html>`, {
        url: `chrome-extension://audit/src/pages/box-office/box-office.html${hash}`,
        runScripts: 'outside-only',
        pretendToBeVisual: true
    });
    const { window } = dom;
    const calls = { asked: [], onMatch: null, scrolled: [] };
    const now = behaviour.now || TUESDAY;
    const RealDate = window.Date;
    window.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    };
    window.eval(pageScript);
    Object.assign(window.i18n, { currentLocale: 'ru', init: async () => {}, translatePage: () => {}, onLocaleChange: () => {} });
    window.eval(`${read('src/shared/data/countries.js').replace(/^export /gm, '')}\nwindow.countryCode = countryCode;`);
    const { Utils } = { Utils: require('../src/shared/utils/Utils.js') };
    window.Utils = {
        escapeHtml: value => (value === null || value === undefined ? '' : String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')),
        keepPlace: () => window.history.state?.place || {},
        posterHtml: Utils.posterHtml
    };
    window.Icons = {};
    window.matchMedia = query => ({ matches: query.includes('max-width') && Boolean(behaviour.isNarrow), addEventListener: () => {} });
    window.CSS = { escape: value => value.replace(/[^\w-]/g, '\\$&') };
    window.Element.prototype.scrollIntoView = function scrollIntoView() { calls.scrolled.push(this.dataset.key); };
    if (behaviour.library) {
        window.firebaseManager = { savedUserId: async () => 'reader' };
        window.FavoriteService = { readCopy: async () => ({ items: behaviour.library }) };
        window.RatingService = class {
            async readKeptRatings() { return { ratings: [] }; }
            scoresOf() { return new Map([['100', 9]]); }
        };
    }
    window.eval(read('src/shared/services/BoxOfficeService.js'));
    const Real = window.BoxOfficeService;
    const answer = async (name, data) => {
        calls.asked.push(name);
        await tick(5);
        if (behaviour.fail?.[name]) throw new Error(behaviour.fail[name]);
        return { data, fetchedAt: now, stale: false };
    };
    window.BoxOfficeService = class extends Real {
        getWeekend() { return answer('weekend', WEEKEND); }
        async keptWeekends() { return {}; }
        async getPastWeekend(date) {
            const films = WEEKEND.films.map(film => ({ ...film, gross: film.gross * 2, isNew: false, days: film.days && film.days - 7 }));
            return (await answer(date, { ...WEEKEND, date, total: WEEKEND.total * 2, films })).data;
        }
        getFilm(slug) { return answer(slug, FILM); }
        async keptWorldYear() { return null; }
        getRecords(scope) { return answer(scope, scope === 'world' ? WORLD : DOMESTIC); }
        getYear(year) { return answer(`us ${year}`, YEAR); }
        getWorldYear(year) { return answer(`world ${year}`, YEAR.map(film => ({ ...film, worldwide: film.gross * 2, domestic: film.gross }))); }
        async matchFilms(_films, { onMatch } = {}) { calls.onMatch = onMatch; return {}; }
    };
    // jsdom has no moveBefore; it differs from insertBefore only in what a browser keeps.
    window.Element.prototype.moveBefore = window.Node.prototype.insertBefore;
    const source = read('src/pages/box-office/box-office.js').replace(/^(?:import .*\r?\n)+/, '');
    const helpers = ['intl', 'repaint'].map(name => read(`src/shared/utils/${name}.js`).replace(/^export /gm, ''));
    window.eval(`(() => { const { i18n } = window;\n${[...helpers, source].join('\n')}\n})();`);
    const panel = name => window.document.getElementById(`boPanel${name}`);
    return { window, document: window.document, calls, panel };
}

(async () => {
    // «Уикенд»: the chart, one film's page and the weekends before it, nothing of the other tabs.
    {
        const { document, calls, panel } = openPage('');
        await frames();
        await frames();
        const now = panel('Now');
        const [leader, second] = WEEKEND.films;
        assert.equal(calls.asked[0], 'weekend');
        assert.equal(calls.asked.filter(name => name === leader.slug).length, 1);
        assert.deepEqual(calls.asked.slice(1).filter(name => name !== leader.slug), Array.from({ length: 7 }, (_, i) => BoxOfficeService.weekendBefore(WEEKEND.date, i + 1)));
        assert.equal(now.querySelector('.bo-top h2').textContent, '20–22 ноября');
        assert.match(now.querySelector('.bo-say').textContent, /\$167\s.*на 50% меньше/, 'the sum against the weekend before');
        assert.equal(now.querySelectorAll('.bo-list li').length, 10);
        assert.equal(now.querySelectorAll('.bo-bar').length, 8);
        assert.match(now.querySelector('.bo-film').textContent, /\$1,55\sмлрд/, "the film's own page is in its card");
        assert.match(now.querySelector('.bo-film').textContent, /Австралия/);

        // Another film, all films, another weekend.
        now.querySelector(`[data-action="film"][data-film="${second.slug}"]`).click();
        await frames();
        assert.equal(calls.asked.at(-1), second.slug, 'a film is asked for once it is chosen');
        assert.equal(now.querySelector('.bo-film h3').textContent, second.title);
        now.querySelector('[data-action="toggle-all"]').click();
        assert.equal(now.querySelectorAll('.bo-list li').length, WEEKEND.films.length);
        now.querySelectorAll('.bo-bar')[6].click();
        assert.equal(now.querySelector('.bo-top h2').textContent, '13–15 ноября');
        assert.equal(now.querySelectorAll('.bo-bar')[6].getAttribute('aria-pressed'), 'true');
        assert.equal(document.querySelectorAll('.bo-panel:not([hidden])').length, 1);
    }

    // A background answer (a TMDB match) repaints in place: the focused row keeps the focus.
    {
        const { document, calls, panel } = openPage('#now');
        await frames();
        const [film] = WEEKEND.films;
        const row = panel('Now').querySelector(`[data-film="${film.slug}"]`);
        row.focus();
        calls.onMatch(film.slug, { tmdbId: 1, title: 'Голодные игры: Рассвет', originalTitle: film.title, posterPath: '/x.jpg', genreIds: [], year: 2026 });
        await frames();
        assert.equal(row.querySelector('.bo-name').textContent, 'Голодные игры: Рассвет', 'the match is painted into the same row');
        assert.equal(document.activeElement, row, 'the focus stays where it was');
        assert.match(panel('Now').querySelector('.bo-film__actions a').getAttribute('href'), /resolveTmdbId=1/);
    }

    // On a narrow window the card opens under its row, and no film is asked for before that.
    {
        const { calls, panel } = openPage('#now', { isNarrow: true });
        await frames();
        assert.ok(!panel('Now').querySelector('.bo-film') && !calls.asked.includes(WEEKEND.films[0].slug));
        const row = () => panel('Now').querySelector(`[data-film="${WEEKEND.films[0].slug}"]`);
        row().click();
        assert.ok(row().parentElement.querySelector('.bo-film--inline'));
        row().click();
        assert.ok(!panel('Now').querySelector('.bo-film--inline'), 'the second press closes it');
    }

    // A failed film leaves its figures from the chart and its own «Повторить».
    {
        const { slug } = WEEKEND.films[0];
        const { calls, panel } = openPage('#now', { fail: { [slug]: 'BOX_OFFICE_HTTP_503' } });
        await frames();
        assert.match(panel('Now').querySelector('.bo-figures').textContent, /\$119\sмлн/);
        const asked = () => calls.asked.filter(name => name === slug).length;
        assert.equal(asked(), 1, 'a failure is not asked again on every repaint');
        panel('Now').querySelector('[data-action="retry-film"]').click();
        await frames();
        assert.equal(asked(), 2);
    }

    // «Мир» failing leaves «США и Канада» to load on its own; a refusal says what it is.
    {
        const { calls, panel } = openPage('#records', { fail: { world: 'BOX_OFFICE_HTTP_403' } });
        await frames();
        const records = panel('Records');
        assert.match(records.querySelector('.error-state').textContent, /несколько часов/);
        assert.deepEqual(calls.asked, ['world']);
        records.querySelector('[data-value="domestic"]').click();
        await frames();
        assert.deepEqual(calls.asked, ['world', 'domestic']);
        assert.ok(!records.querySelector('.error-state'), 'the other market is not shown as failed');
        assert.equal(records.querySelectorAll('.bo-list li').length, DOMESTIC.length);
        records.querySelector('[data-value="world"]').click();
        records.querySelector('[data-action="retry"]').click();
        await frames();
        assert.deepEqual(calls.asked, ['world', 'domestic', 'world'], 'only «Повторить» asks again');
    }

    // The user's own films: a mark on the row and the filter; a guest has neither.
    {
        const library = [
            { movieId: 100, movieTitle: 'Мстители: Финал', movieTitleOriginal: 'Avengers: Endgame', releaseYear: 2019, status: 'watched' },
            { movieId: 200, movieTitle: 'Аватар', movieTitleOriginal: 'Avatar', releaseYear: 2009, status: 'plan_to_watch' },
            { movieId: 300, movieTitle: 'Титаник', movieTitleOriginal: 'Titanic', releaseYear: 1953, status: 'watched' }
        ];
        const { panel } = openPage('#records', { library });
        await frames();
        const rows = () => [...panel('Records').querySelectorAll('.bo-list li')];
        assert.equal(rows().length, WORLD.length);
        assert.match(rows()[0].querySelector('.bo-mark').textContent, /9/);
        assert.equal(rows().filter(row => row.querySelector('.bo-mark')).length, 2, 'a namesake of another year gets no mark');
        panel('Records').querySelector('[data-value="yes"]').click();
        assert.deepEqual(rows().map(row => row.dataset.key), [WORLD[0].slug], 'a planned film is not a seen one');
        panel('Records').querySelector('[data-value="no"]').click();
        assert.equal(rows().length, WORLD.length - 1);

        const guest = openPage('#records');
        await frames();
        assert.ok(!guest.panel('Records').querySelector('.bo-mark, [data-action="seen"]'));
    }

    // «Год»: the running year is not compared with whole ones; a chosen genre lists its films.
    {
        const { calls, panel } = openPage('#genres');
        await frames();
        const years = panel('Years');
        assert.ok(!years.hidden, 'the old tab of genres opens «Год»');
        assert.deepEqual(calls.asked, ['world 2026', 'us 2026'], 'the other years are known by heart');
        assert.equal(years.querySelectorAll('.bo-bar').length, 12);
        assert.doesNotMatch(years.querySelector('.bo-say').textContent, /меньше|больше, чем/);
        assert.equal(years.querySelectorAll('.bo-tile').length, YEAR.length);
        const share = [...years.querySelectorAll('.bo-tile')].reduce((total, tile) => total + parseFloat(tile.style.getPropertyValue('--w')) * parseFloat(tile.style.getPropertyValue('--h')), 0);
        assert.ok(Math.abs(share - 10000) < 5, 'the tiles fill the whole map');
        const adventure = YEAR.filter(film => film.genre === 'Adventure').length;
        years.querySelector('[data-genre="Adventure"]').click();
        assert.equal(years.querySelectorAll('.bo-tile:not(.is-off)').length, adventure);
        assert.equal(years.querySelectorAll('.bo-list li').length, adventure);
        years.querySelector('.bo-bar[data-value="2025"]').click();
        await frames();
        assert.match(years.querySelector('.bo-say').textContent, /меньше|больше/, 'a finished year is compared');
        assert.ok(!years.querySelector('.is-off'), 'the genre is left with its year');
    }

    // The first days of January: no films of the new year yet, so the last whole one opens.
    {
        const now = new Date(2027, 0, 2, 12).getTime();
        const { panel } = openPage('#years', { now, fail: { 'world 2027': 'BOX_OFFICE_PARSE_EMPTY' } });
        await frames();
        await frames();
        const years = panel('Years');
        assert.equal(years.querySelector('.bo-top h2').textContent, '2026 год');
        assert.ok(!years.querySelector('.error-state'));
        years.querySelector('.bo-bar[data-value="2027"]').click();
        await frames();
        assert.ok(years.querySelector('.empty-state') && !years.querySelector('.error-state'), 'the new year itself says it has no films yet');
    }

    // ?film= from Home or a film's page: the film is chosen (or marked) and brought into view once.
    {
        const film = WEEKEND.films[12];
        const now = openPage(`?film=${encodeURIComponent(film.slug)}#now`);
        await frames();
        assert.equal(now.panel('Now').querySelector('.bo-film h3').textContent, film.title);
        assert.deepEqual(now.calls.scrolled, [film.slug], 'even below the first ten');
        const record = WORLD[5];
        const records = openPage(`?film=${encodeURIComponent(record.slug)}#records`);
        await frames();
        assert.equal(records.panel('Records').querySelector('.is-marked').dataset.key, record.slug);
        assert.deepEqual(records.calls.scrolled, [record.slug]);
    }

    console.log('Box office page tests passed');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
