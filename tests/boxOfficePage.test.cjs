// «Прокат» page in jsdom: records errors are per scope, a background repaint keeps the focus
// on the element it was on, and the running year shows no change and a partial bar.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { dates } = require('./helpers/i18n.cjs');
const BoxOfficeService = require('../src/shared/services/BoxOfficeService.js');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const fixture = name => read(`tests/fixtures/the-numbers/${name}`);
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const frames = async () => { for (let i = 0; i < 4; i += 1) await tick(20); };

const WEEKEND = BoxOfficeService.parseWeekend(fixture('weekend.html'));
const WORLD = BoxOfficeService.parseWorldRecords(fixture('records-worldwide.html'));
const DOMESTIC = BoxOfficeService.parseDomesticRecords(fixture('records-domestic.html'));
const YEAR = BoxOfficeService.parseYear(fixture('year-2025.html'));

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
    const calls = { records: { world: 0, domestic: 0 }, onMatch: null };
    const ru = (() => {
        const source = read('src/shared/i18n/locales.js');
        const start = source.lastIndexOf('box_office: {');
        // The Russian block: a small evaluator over the object literal is enough for the strings used here.
        let depth = 0;
        let end = start + 'box_office: '.length;
        for (; end < source.length; end += 1) {
            if (source[end] === '{') depth += 1;
            if (source[end] === '}') { depth -= 1; if (depth === 0) break; }
        }
        return Function(`return (${source.slice(start + 'box_office: '.length, end + 1)});`)();
    })();
    if (behaviour.now) {
        const RealDate = window.Date;
        window.Date = class extends RealDate {
            constructor(...args) { super(...(args.length ? args : [behaviour.now])); }
            static now() { return behaviour.now; }
        };
    }
    window.i18n = {
        ...dates(),
        currentLocale: 'ru',
        init: async () => {},
        translatePage: () => {},
        onLocaleChange: () => {},
        get: key => {
            const value = key.replace(/^box_office\./, '').split('.').reduce((node, part) => node?.[part], ru);
            return typeof value === 'string' ? value : key;
        }
    };
    window.Utils = { escapeHtml: value => (value === null || value === undefined ? '' : String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')), keepPlace: () => window.history.state?.place || {}, posterHtml: require('../src/shared/utils/Utils.js').posterHtml };
    window.Icons = { WARNING: '<svg></svg>', CHART_BARS: '<svg></svg>', CHEVRON_LEFT: '<svg></svg>', CHEVRON_RIGHT: '<svg></svg>', CLOSE: '<svg></svg>' };
    window.eval(read('src/shared/services/BoxOfficeService.js'));
    const Real = window.BoxOfficeService;
    window.BoxOfficeService = class extends Real {
        async getWeekend() { return { data: WEEKEND, fetchedAt: Date.now(), stale: false }; }
        async getWeekendAt() { throw new Error('no previous weekend in this test'); }
        async getRecords(scope) {
            calls.records[scope] += 1;
            await tick(5);
            if (behaviour.recordsFail?.includes(scope)) throw new Error('BOX_OFFICE_HTTP_503');
            return { data: scope === 'world' ? WORLD : DOMESTIC, fetchedAt: Date.now(), stale: false };
        }
        async getYear(year) {
            if (year === behaviour.emptyYear) throw new Error('BOX_OFFICE_PARSE_EMPTY');
            return { data: YEAR.map(film => ({ ...film, gross: Math.round(film.gross * (1 + (year % 7) / 10)) })), fetchedAt: Date.now(), stale: false };
        }
        async getWorldYear(year) {
            if (year === behaviour.emptyYear) throw new Error('BOX_OFFICE_PARSE_EMPTY');
            return { data: WORLD, fetchedAt: Date.now(), stale: false };
        }
        async matchFilms(_films, { onMatch } = {}) { calls.onMatch = onMatch; return {}; }
    };
    // jsdom has no moveBefore; it differs from insertBefore only in what a browser keeps.
    window.Element.prototype.moveBefore = window.Node.prototype.insertBefore;
    const source = read('src/pages/box-office/box-office.js').replace(/^(?:import .*\r?\n)+/, 'const i18n = window.i18n;\n');
    const helpers = ['intl', 'repaint'].map(name => read(`src/shared/utils/${name}.js`).replace(/^export /gm, ''));
    window.eval([...helpers, source].join('\n'));
    return { window, document: window.document, calls };
}

(async () => {
    // «Мир» failing leaves «США и Канада» to load on its own, and a failed scope is asked once.
    {
        const { document, calls } = openPage('#records', { recordsFail: ['world'] });
        await frames();
        const panel = document.getElementById('boPanelRecords');
        assert.ok(panel.querySelector('.error-state'), 'the world records show the shared error state');
        assert.ok(panel.querySelector('.error-state .btn.btn-primary[data-action="retry-records"]'), 'retry is the shared primary button');
        assert.equal(calls.records.world, 1, 'a failed scope is not asked again on every repaint');
        panel.querySelector('[data-scope="domestic"]').click();
        await frames();
        assert.equal(calls.records.domestic, 1);
        assert.ok(!panel.querySelector('.error-state'), 'the other scope is not shown as failed');
        assert.ok(panel.querySelectorAll('tbody tr').length > 0, 'the domestic records are listed');
        const region = panel.querySelector('.bo-table-wrap');
        assert.equal(region.getAttribute('role'), 'region');
        assert.equal(region.getAttribute('tabindex'), '0');
        assert.ok(document.getElementById(region.getAttribute('aria-labelledby')), 'the table region is named by its caption');
    }

    // A background answer (a TMDB match) repaints in place: the focused element keeps the focus.
    {
        const { window, document, calls } = openPage('#now');
        await frames();
        const panel = document.getElementById('boPanelNow');
        // The table region is the focusable element of this chart (no links before a match).
        const more = panel.querySelector('.bo-table-wrap');
        const row = panel.querySelector('tbody tr');
        more.focus();
        assert.equal(document.activeElement, more);
        calls.onMatch(WEEKEND.films[0].slug, { tmdbId: 1, title: 'Голодные игры: Рассвет', originalTitle: WEEKEND.films[0].title, posterPath: '/x.jpg', genreIds: [], year: 2026 });
        await frames();
        assert.match(panel.querySelector('tbody tr .bo-film__title').textContent, /Голодные игры/, 'the match is painted');
        assert.equal(panel.querySelector('tbody tr'), row, 'the row element is kept');
        assert.equal(document.activeElement, more, 'the focus stays where it was');
        assert.equal(window.document.querySelectorAll('.bo-panel:not([hidden])').length, 1);
    }

    // The running year: no change against a whole year, and a partial bar with its note.
    {
        const { document } = openPage('#years');
        await frames();
        document.querySelector('[data-market="us"]').click();
        for (let i = 0; i < 30 && document.querySelectorAll('#boPanelYears .bo-bar-group').length < 12; i += 1) await frames();
        const panel = document.getElementById('boPanelYears');
        const now = new Date().getFullYear();
        const firstKpiNote = panel.querySelector('.bo-kpi .bo-kpi__note');
        assert.ok(firstKpiNote, 'the year KPIs are shown');
        assert.ok(!/[▲▼]/.test(firstKpiNote.textContent), 'the running year shows no change');
        const current = panel.querySelector(`.bo-bar-group[data-year="${now}"]`);
        assert.ok(current?.classList.contains('is-partial'), 'the running year bar is marked partial');
        assert.ok(!panel.querySelector(`.bo-bar-group[data-year="${now - 1}"]`).classList.contains('is-partial'));
        assert.match(panel.querySelector('.bo-chart-note').textContent, new RegExp(String(now)));
        // The previous year compares with the one before it.
        panel.querySelector(`.bo-bar-group[data-year="${now - 1}"]`).dispatchEvent(new document.defaultView.MouseEvent('click', { bubbles: true }));
        await frames();
        assert.match(panel.querySelector('.bo-kpi .bo-kpi__note').textContent, /[▲▼]/, 'a finished year shows its change');
    }

    // The first days of January: no films of the new year yet, so the year tabs open on the last whole one.
    {
        const now = new Date(2027, 0, 2, 12).getTime();
        for (const [hash, id, action] of [['#genres', 'boPanelGenres', 'genre-year'], ['#years', 'boPanelYears', 'selected-year-step']]) {
            const { document } = openPage(hash, { now, emptyYear: 2027 });
            const panel = document.getElementById(id);
            const year = () => panel.querySelector('.bo-year-nav__value')?.textContent;
            for (let i = 0; i < 30 && year() !== '2026'; i += 1) await frames();
            assert.equal(year(), '2026', `${hash} opens on the last year that has films`);
            assert.ok(!panel.querySelector('.error-state'), 'and shows no failure');
            panel.querySelector(`[data-action="${action}"][data-step="1"]`).click();
            await frames();
            assert.ok(panel.querySelector('.empty-state') && !panel.querySelector('.error-state'), 'the new year itself says it has no films yet');
        }
    }

    console.log('Box office page tests passed');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
