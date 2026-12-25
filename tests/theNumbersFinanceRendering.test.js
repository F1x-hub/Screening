const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { readMovieDetailsFiles } = require('./helpers/movieDetailsSource.cjs');
const { loadI18n } = require('./helpers/i18n.cjs');
const Utils = require('../src/shared/utils/Utils.js');

const stripImports = text => text.replace(/^import .*;\r?$/gm, '');

const context = vm.createContext({
    window: {},
    document: {},
    i18n: loadI18n(),
    Utils,
    console,
    Date,
    Number,
    Math,
    Array,
    Object,
    Boolean,
    Event: class {}
});

vm.runInContext(fs.readFileSync('src/pages/movie-details/MetaRenderer.js', 'utf8'), context);
for (const file of readMovieDetailsFiles()) vm.runInContext(stripImports(file.source), context);

const MovieDetailsManager = context.window.MovieDetailsManager;
const manager = Object.create(MovieDetailsManager.prototype);
manager.escapeHtml = value => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const financeMovie = {
    budget: 100,
    fees: { usa: 90, world: 190, russia: 10 },
    boxOffice: {
        theatrical: { domestic: 100, international: 100, worldwide: 200 },
        physicalMedia: {
            dvdSales: { amount: 0, estimated: true },
            bluRaySales: { amount: 0, estimated: true },
            total: { amount: 0, estimated: false }
        },
        sourceUrl: 'https://www.the-numbers.com/movie/Spider-Man-3',
        fetchedAt: Date.now()
    }
};

// The plate has the main sums in short; «Подробнее о деньгах» opens the rest under it.
const parts = html => {
    const at = html.indexOf('id="metaFinanceMore"');
    return at < 0 ? [html, ''] : [html.slice(0, at), html.slice(at)];
};
const html = manager.renderFinanceGroup(financeMovie);
const [plate, more] = parts(html);
assert.deepEqual([...plate.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, sum]) => `${name}: ${sum}`),
    ['Бюджет: $100', 'Сборы в мире: $200', 'В США и Канаде: $100', 'В России: $10']);
assert.match(plate, /aria-expanded="false"[^>]*aria-controls="metaFinanceMore"|aria-controls="metaFinanceMore"[^>]*aria-expanded="false"/);
assert.match(more, /^id="metaFinanceMore" hidden>/, 'the rest is closed until asked for');
assert.doesNotMatch(parts(manager.renderFinanceGroup(financeMovie, { isOpen: true }))[1], /^id="metaFinanceMore" hidden/, 'and stays open over a redraw');
assert(html.includes('$100'), 'The Numbers domestic/international values should render');
assert(html.includes('$200'), 'The Numbers worldwide value should render');
assert(!html.includes('$90'), 'Duplicate Kinopoisk domestic value should be suppressed');
assert(!html.includes('$190'), 'Duplicate Kinopoisk worldwide value should be suppressed');
assert(html.includes('<span class="meta-finance-tag">Бюджет</span>'), 'Unique Kinopoisk budget should remain');
assert(html.includes('<span class="meta-finance-tag">В России</span>'), 'Unique Kinopoisk Russia fees should remain');
assert(html.includes('Обновлено только что'), 'The age of the figures reads as words');
assert(!html.includes('Продажи на дисках'), 'Zero physical sales should hide the group');
assert(!html.includes('$0'), 'Zero physical sales should not render fake zero values');

const sums = { ...financeMovie, budget: { value: 200000000, currency: '$' }, fees: { russia: { value: 1234567, currency: 'RUB' } } };
const inWords = manager.renderFinanceGroup({
    ...sums,
    boxOffice: {
        ...financeMovie.boxOffice,
        status: 'stale',
        physicalMedia: { dvdSales: { amount: 5000000, estimated: true }, bluRaySales: { amount: 0 }, total: { amount: 5000000 } }
    }
}).replaceAll('\u00a0', ' ');
assert.match(inWords, /title="\$200 000 000"><dt>Бюджет<\/dt><dd>\$200 млн</, 'the short sum keeps the whole one in its hint');
assert.match(inWords, />1 234 567 ₽</, 'roubles stand after the number');
assert.match(inWords, /Продажи на дисках[\s\S]*DVD[\s\S]*\$5 000 000 <span class="meta-finance-estimated">/);
assert(!inWords.includes('Blu-ray'), 'a disc without sales has no row');
assert(inWords.includes('Цифры могли устареть') && !inWords.includes('Обновлено'), 'old figures say so instead of their age');

globalThis.i18n = context.i18n = loadI18n('en');
const inEnglish = manager.renderFinanceGroup(sums);
assert.match(inEnglish, /title="\$200,000,000"><dt>Budget<\/dt><dd>\$200M</);
assert.doesNotMatch(inEnglish, /[а-яё]/i, 'the English page has no Russian words in the money block');
delete globalThis.i18n;
context.i18n = loadI18n();

const inlineFinanceHtml = manager.renderFinanceGroup({
    ...financeMovie,
    boxOffice: {
        ...financeMovie.boxOffice,
        chart: {
            type: 'domestic-cumulative',
            points: [
                { date: '2007-05-04', cumulative: 10, band: null },
                { date: '2007-05-05', cumulative: 20, band: null }
            ]
        }
    }
});
assert(inlineFinanceHtml.includes('the-numbers-chart--inline'), 'Chart should be nested inside Finance');

const chartHtml = manager.renderTheNumbersChart({
    boxOffice: {
        sourceUrl: 'https://www.the-numbers.com/movie/Spider-Man-3',
        chart: {
            type: 'domestic-cumulative',
            points: [
                { date: '2007-05-04', cumulative: 10, band: null },
                { date: '2007-05-05', cumulative: 20, band: { bottom10: 12, median: 22, top10: 32 } },
                { date: '2007-05-06', cumulative: 30, band: { bottom10: 18, median: 28, top10: 38 } }
            ]
        }
    }
});
assert(chartHtml.includes('<details class="the-numbers-chart">'), 'Chart should be collapsible');
assert(chartHtml.includes('Как росли сборы'), 'Chart should render the extension-local title');
assert(chartHtml.includes('the-numbers-chart__cume'), 'Chart should render the cumulative line');
assert(chartHtml.includes('the-numbers-chart__band'), 'Chart should render the comparison band');
assert(chartHtml.includes('the-numbers-chart__data-point'), 'Chart should render visible points on the cumulative line');
assert(chartHtml.includes('the-numbers-chart__median-point'), 'Chart should render visible points on the median line');
assert(chartHtml.includes('the-numbers-chart__active-points'), 'Chart should render the x-selected hover markers');
assert(chartHtml.includes('data-chart-point-count="3"'), 'Chart should expose point count for x-axis selection');
assert(chartHtml.includes('the-numbers-chart__tooltip'), 'Chart should include the custom extension tooltip');
assert(chartHtml.includes('data-chart-median="28"'), 'Chart points should carry comparison values for the tooltip');
assert(chartHtml.includes('data-chart-date="4 мая 2007"'), 'Days read as words');
assert(chartHtml.includes('8 фильмов из 10'), 'The band says how many films it covers');
assert.equal(manager.renderTheNumbersChart({ boxOffice: { chart: null } }), '', 'Missing chart data should render nothing');

// The film's place in «Прокат»: a line under the plate with a link to the chart.
assert.equal(manager.renderBoxOfficePlace({ kind: 'weekend', rank: 2, slug: 'X-(2026)' }), '', 'no place line without BoxOfficeService');
context.BoxOfficeService = require('../src/shared/services/BoxOfficeService.js');
context.Intl = Intl;
const weekendPlace = manager.renderBoxOfficePlace({ kind: 'weekend', rank: 2, date: '2026-11-20', slug: 'I-Play-Rocky-(2026)' });
assert.match(weekendPlace, /№2 в прокате США и Канады · уикенд 20 ноября/);
assert.match(weekendPlace, /href="src\/pages\/box-office\/box-office.html\?film=I-Play-Rocky-\(2026\)#now"/);
assert.match(weekendPlace, />Весь прокат</);
const recordsPlace = manager.renderBoxOfficePlace({ kind: 'records', rank: 12, slug: 'Avatar-(2009)' });
assert.match(recordsPlace, /№12 среди самых кассовых фильмов мира/);
assert.match(recordsPlace, /#records"/);
const placedHtml = manager.renderFinanceGroup({ ...financeMovie, boxOfficePlace: { kind: 'records', rank: 12, slug: 'Avatar-(2009)' } });
assert.match(parts(placedHtml)[0], /<\/dl>[\s\S]*meta-finance-place/, 'the place is seen without opening anything');
const placeOnly = manager.renderFinanceGroup({ boxOfficePlace: { kind: 'weekend', rank: 1, slug: 'X-(2026)' } });
assert.match(placeOnly, /meta-finance-place/, 'a place alone shows the block');
assert.doesNotMatch(placeOnly, /meta-money|toggle-finance/, 'with no empty plate and nothing to open');
assert.doesNotMatch(manager.renderFinanceGroup({ budget: 100 }), /toggle-finance/);

console.log('TheNumbers finance rendering tests passed');
