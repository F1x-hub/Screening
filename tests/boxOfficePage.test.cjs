// «Прокат» page in jsdom, over its real texts: what each tab asks for, how failures stay apart, the
// copy of the last visit, the running year and January, the user's own marks, links into the page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { pageScript } = require('./helpers/i18n.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
// jsdom starts its frame over with every repaint asked for, so all the answers have to be in first.
// In short steps: after a stall of the process one long timer would fire before the page's own.
const frames = async () => { for (let step = 0; step < 30; step += 1) await tick(10); };
const DECEMBER = new Date(2026, 11, 29, 12).getTime();

const GENRES = ['action', 'animation', 'drama'];
const film = (index, values = {}) => ({
    id: 100 + index, rank: index + 1, title: `Film ${index + 1}`, titleRu: `Фильм ${index + 1}`, originalTitle: `Film ${index + 1}`,
    releaseDate: '2026-12-16', year: 2026, posterPath: `/${index}.jpg`, backdropPath: null, genre: GENRES[index % 3], minutes: 152,
    worldwide: (40 - index) * 40e6, budget: 400e6, ...values
});
const NEW_FILMS = Array.from({ length: 20 }, (_, index) => film(index));
NEW_FILMS[1].budget = null;
const YEAR = Array.from({ length: 30 }, (_, index) => film(index));
const RECORDS = [
    film(0, { id: 1, title: 'Avengers: Endgame', titleRu: 'Мстители: Финал', year: 2019, worldwide: 2943e6 }),
    film(1, { id: 2, title: 'Avatar', titleRu: 'Аватар', year: 2009, worldwide: 2924e6 }),
    film(2, { id: 3, title: 'Titanic', titleRu: 'Титаник', year: 1997, worldwide: 2264e6 }),
    ...Array.from({ length: 27 }, (_, index) => film(index + 3))
];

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
    const calls = { asked: [], scrolled: [] };
    const now = behaviour.now || DECEMBER;
    const RealDate = window.Date;
    window.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    };
    window.eval(pageScript);
    Object.assign(window.i18n, { currentLocale: 'ru', init: async () => {}, translatePage: () => {}, onLocaleChange: () => {} });
    window.Utils = {
        escapeHtml: value => (value === null || value === undefined ? '' : String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')),
        keepPlace: () => window.history.state?.place || {},
        posterHtml: require('../src/shared/utils/Utils.js').posterHtml
    };
    window.Icons = {};
    window.matchMedia = query => ({ matches: query.includes('max-width') && Boolean(behaviour.isNarrow), addEventListener: () => {} });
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
    window.BoxOfficeService = class extends window.BoxOfficeService {
        async kept(key) { return behaviour.kept?.[key] || null; }
        async getEdits() { return behaviour.edits || {}; }
        async getChart(key) {
            calls.asked.push(key);
            await tick(5);
            if (behaviour.fail?.[key]) throw new Error(behaviour.fail[key]);
            return { data: { now: NEW_FILMS, records: RECORDS }[key] || YEAR, fetchedAt: now, stale: Boolean(behaviour.stale) };
        }
    };
    // jsdom has no moveBefore; it differs from insertBefore only in what a browser keeps.
    window.Element.prototype.moveBefore = window.Node.prototype.insertBefore;
    const source = read('src/pages/box-office/box-office.js').replace(/^(?:import .*\r?\n)+/, '');
    const helpers = ['intl', 'repaint'].map(name => read(`src/shared/utils/${name}.js`).replace(/^export /gm, ''));
    window.eval(`(() => { const { i18n } = window;\n${[...helpers, source].join('\n')}\n})();`);
    return { window, document: window.document, calls, panel: name => window.document.getElementById(`boPanel${name}`) };
}

(async () => {
    // «Сейчас в кино»: one chart, nothing of the other tabs; the budget in words, on the bar and as a ratio.
    {
        const { document, calls, panel } = openPage('');
        await frames();
        const now = panel('Now');
        assert.deepEqual(calls.asked, ['now']);
        assert.match(now.querySelector('.bo-say').textContent, /\$24,40\sмлрд.*«Фильм 1»: \$1,60\sмлрд, это 7%/);
        assert.equal(now.querySelectorAll('.bo-list li').length, 10);
        assert.doesNotMatch(document.body.textContent, /box_office\.|\{\w+\}|undefined|NaN/, 'every text is there and filled in');
        const rows = now.querySelectorAll('.bo-list li');
        assert.equal(rows[0].querySelector('.bo-payback').textContent, '×4,0');
        assert.equal(rows[0].querySelector('.bo-track b').style.left, '25%');
        assert.equal(rows[1].querySelector('.bo-payback').textContent, '—');
        assert.ok(!rows[1].querySelector('.bo-track b'), 'an unknown budget is not drawn');
        assert.match(now.querySelector('.bo-film').textContent, /Касса в 4 раза больше бюджета\..*13 дней/s);
        assert.equal(document.querySelectorAll('.bo-panel:not([hidden])').length, 1);

        const second = now.querySelector('[data-film="101"]');
        second.focus();
        second.click();
        assert.equal(now.querySelector('.bo-film h3').textContent, 'Фильм 2');
        assert.equal(document.activeElement, second, 'the focus stays where it was');
        assert.match(now.querySelector('.bo-film__actions a').getAttribute('href'), /resolveTmdbId=101/);
        now.querySelector('[data-action="toggle-all"]').click();
        assert.equal(now.querySelectorAll('.bo-list li').length, 20);
    }

    // «Кто идёт быстрее»: five leaders; the chosen one has a dot for every day, read out under the pointer.
    {
        const { panel } = openPage('#now');
        await frames();
        const race = () => panel('Now').querySelector('[data-key="race"]');
        assert.deepEqual([...race().querySelectorAll('.chip')].map(chip => chip.textContent), ['Фильм 1', 'Фильм 2', 'Фильм 3', 'Фильм 4', 'Фильм 5']);
        assert.match(race().textContent, /В среднем \$114\sмлн в день, 14 дней в прокате\./);
        assert.equal(race().querySelectorAll('.bo-line path').length, 5);
        race().querySelector('[data-film="102"]').click();
        assert.equal(race().querySelector('.chip[aria-pressed="true"]').textContent, 'Фильм 3');
        assert.equal(panel('Now').querySelector('.bo-film h3').textContent, 'Фильм 1', 'the card stays on its film');
        panel('Now').querySelector('.bo-list [data-film="101"]').click();
        assert.equal(race().querySelector('.chip[aria-pressed="true"]').textContent, 'Фильм 2', 'a film chosen in the list is chosen here');

        const { panel: written, window } = openPage('#now', { edits: { 100: [['2026-12-19 09:00:00 UTC', 700e6], ['2026-12-20 09:00:00 UTC', 900e6]] } });
        await frames();
        await frames();
        const chart = written('Now').querySelector('[data-race]');
        const tip = chart.querySelector('.bo-race__tip');
        const text = () => tip.textContent.replace(/\s/g, ' ');
        const sizes = [...chart.querySelectorAll('.is-chosen rect')].map(rect => Number(rect.getAttribute('width')));
        assert.deepEqual(sizes, [5, 5, 5, 8, 8, ...Array(8).fill(5), 8], 'a dot a day, a large one where the sum is written');
        assert.equal(tip.hidden, true);
        const send = (type, values) => chart.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), values));
        // Unmeasured, the chart is 1200 wide with room for the names on the right.
        const dayX = day => 4 + day / 14 * (1200 - 4 - 230);
        send('pointermove', { clientX: dayX(5) + 9 });
        assert.match(text(), /^5-й день, 20 декабря\$900 млн \+\$200 млн за день/);
        assert.match(text(), /Фильм 2/, 'the others stand beside it');
        send('pointermove', { clientX: dayX(2) });
        assert.match(text(), /^2-й день, 17 декабря≈ \$350 млн ≈ \+\$175 млн за день/, 'a day between two sums is an estimate');
        written('Now').querySelector('[data-action="toggle-all"]').click();
        assert.match(text(), /^2-й день/, 'a repaint keeps the day pointed at');
        send('pointerout', { relatedTarget: null });
        assert.equal(tip.hidden, true);
        send('keydown', { key: 'Home' });
        assert.equal(chart.getAttribute('aria-valuenow'), '1');
        assert.doesNotMatch(text(), /за день/, 'the first day has no day before');
        send('keydown', { key: 'ArrowRight' });
        assert.match(chart.getAttribute('aria-valuetext').replace(/\s/g, ' '), /^2-й день: ≈ \$350 млн, ≈ \+\$175 млн за день$/);
        send('pointermove', { clientX: 5000 });
        assert.equal(chart.getAttribute('aria-valuenow'), '14', 'past the end it stays on the last day');
    }

    // The last visit's copy shows at once and names the film's place in the other charts.
    {
        const copy = data => ({ data, fetchedAt: DECEMBER - 1 });
        const { panel, document } = openPage('#now', { fail: { now: 'TMDB HTTP error: 502' }, kept: { now: copy(NEW_FILMS), 2026: copy(YEAR), records: copy(RECORDS) } });
        await frames();
        await frames();
        const record = RECORDS[5];
        panel('Now').querySelector(`[data-film="${record.id}"]`).click();
        assert.match(panel('Now').querySelector('.bo-film__say').textContent, /6-е место среди фильмов 2026 года\. 6-е место за всё время/);
        assert.equal(document.getElementById('boStale').hidden, true);

        const stale = openPage('#now', { stale: true });
        await frames();
        assert.equal(stale.document.getElementById('boStale').hidden, false, 'an old copy instead of an answer is said');
    }

    // On a narrow window the card opens under its row.
    {
        const { panel } = openPage('#now', { isNarrow: true });
        await frames();
        const row = () => panel('Now').querySelector('[data-film="100"]');
        assert.ok(!panel('Now').querySelector('.bo-film'));
        row().click();
        assert.ok(row().parentElement.querySelector('.bo-film--inline'));
        row().click();
        assert.ok(!panel('Now').querySelector('.bo-film--inline'), 'the second press closes it');
    }

    // A failed tab leaves the others alone, and only «Повторить» asks again.
    {
        const { calls, panel, document } = openPage('#records', { fail: { records: 'TMDB HTTP error: 502' } });
        await frames();
        assert.match(panel('Records').querySelector('.error-state').textContent, /TMDB не ответил/);
        assert.deepEqual(calls.asked, ['records'], 'a failure is not asked again on every repaint');
        document.getElementById('boTabNow').click();
        await frames();
        assert.ok(panel('Now').querySelector('.bo-list'));
        document.getElementById('boTabRecords').click();
        panel('Records').querySelector('[data-action="retry"]').click();
        await frames();
        assert.deepEqual(calls.asked, ['records', 'now', 'records']);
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
        assert.equal(rows().length, 25);
        assert.match(panel('Records').querySelector('.bo-near').textContent, /4-е место за всё время\. До 3\u2011го, «Титаник», не хватает \$784\sмлн/);
        assert.match(rows()[0].querySelector('.bo-mark').textContent, /9/);
        assert.equal(rows().filter(row => row.querySelector('.bo-mark')).length, 2, 'a namesake of another year gets no mark');
        panel('Records').querySelector('[data-value="yes"]').click();
        assert.deepEqual(rows().map(row => row.dataset.key), ['1'], 'a planned film is not a seen one');
        panel('Records').querySelector('[data-value="no"]').click();
        panel('Records').querySelector('[data-action="more-records"]').click();
        assert.equal(rows().length, RECORDS.length - 1);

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
        assert.deepEqual(calls.asked, [2026], 'the other years are known by heart');
        assert.equal(years.querySelectorAll('.bo-bar').length, 12);
        assert.doesNotMatch(years.querySelector('.bo-say').textContent, /меньше|больше, чем/);
        const tiles = [...years.querySelectorAll('.bo-tile')];
        assert.equal(tiles.length, 20);
        const share = tiles.reduce((total, tile) => total + parseFloat(tile.style.getPropertyValue('--w')) * parseFloat(tile.style.getPropertyValue('--h')), 0);
        assert.ok(Math.abs(share - 10000) < 5, 'the tiles fill the whole map');
        years.querySelector('[data-genre="animation"]').click();
        assert.equal(years.querySelectorAll('.bo-tile:not(.is-off)').length, 7);
        assert.equal(years.querySelectorAll('.bo-list li').length, 10);
        years.querySelector('.bo-bar[data-value="2025"]').click();
        await frames();
        assert.match(years.querySelector('.bo-say').textContent, /меньше|больше/, 'a finished year is compared');
        assert.ok(!years.querySelector('.is-off'), 'the genre is left with its year');
    }

    // The first days of January: no sums of the new year yet, so the last whole one opens.
    {
        const now = new Date(2027, 0, 2, 12).getTime();
        const { panel } = openPage('#years', { now, fail: { 2027: 'BOX_OFFICE_EMPTY' } });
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
        const now = openPage('?film=112#now');
        await frames();
        assert.equal(now.panel('Now').querySelector('.bo-film h3').textContent, 'Фильм 13');
        assert.deepEqual(now.calls.scrolled, ['112'], 'even below the first ten');
        const records = openPage(`?film=${RECORDS[27].id}#records`);
        await frames();
        assert.equal(records.panel('Records').querySelector('.is-marked').dataset.key, String(RECORDS[27].id));
        assert.equal(records.calls.scrolled.length, 1);
        const old = openPage('?film=Avatar-(2009)#records');
        await frames();
        assert.ok(old.panel('Records').querySelector('.bo-list') && !old.panel('Records').querySelector('.is-marked'), 'an old link just opens the page');
    }

    console.log('Box office page tests passed');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
