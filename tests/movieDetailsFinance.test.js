const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { loadI18n } = require('./helpers/i18n.cjs');
const Utils = require('../src/shared/utils/Utils.js');

const context = vm.createContext({ window: {}, document: {}, i18n: loadI18n(), Utils, console, Intl });
vm.runInContext(fs.readFileSync('src/pages/movie-details/MetaRenderer.js', 'utf8'), context);

const manager = Object.create(context.window.MovieDetailsMetaRendererMethods.prototype);
manager.escapeHtml = value => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
const sumsOf = html => [...html.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, sum]) => `${name}: ${sum}`);

// «Деньги»: the sums Kinopoisk knows, short, with the whole sum in the hint.
const movie = { budget: 100, fees: { usa: 90, world: 190, russia: 10 } };
assert.deepEqual(sumsOf(manager.renderFinanceGroup(movie)), ['Бюджет: $100', 'Сборы в мире: $190', 'В США: $90', 'В России: $10']);
assert.deepEqual(sumsOf(manager.renderFinanceGroup({ budget: 100, fees: { world: 0 } })), ['Бюджет: $100'], 'an unknown sum has no cell');
assert.equal(manager.renderFinanceGroup({}), '', 'nothing known, no block');

const sums = { budget: { value: 200000000, currency: '$' }, fees: { russia: { value: 1234567, currency: 'RUB' } } };
const inWords = manager.renderFinanceGroup(sums).replaceAll('\u00a0', ' ');
assert.match(inWords, /title="\$200 000 000"><dt>Бюджет<\/dt><dd>\$200 млн</, 'the short sum keeps the whole one in its hint');
assert.match(inWords, /title="1 234 567 ₽"/, 'roubles stand after the number');

globalThis.i18n = context.i18n = loadI18n('en');
const inEnglish = manager.renderFinanceGroup(sums);
assert.match(inEnglish, /title="\$200,000,000"><dt>Budget<\/dt><dd>\$200M</);
assert.doesNotMatch(inEnglish, /[а-яё]/i, 'the English page has no Russian words in the money block');
delete globalThis.i18n;
context.i18n = loadI18n();

// The film's place in «Прокат»: a line under the plate with a link to the chart.
assert.equal(manager.renderBoxOfficePlace({ kind: 'now', rank: 2, id: 7 }), '', 'no place line without BoxOfficeService');
context.BoxOfficeService = require('../src/shared/services/BoxOfficeService.js');
const nowPlace = manager.renderBoxOfficePlace({ kind: 'now', rank: 2, id: 7 });
assert.match(nowPlace, /№2 в мире среди новинок проката/);
assert.match(nowPlace, /href="src\/pages\/box-office\/box-office.html\?film=7#now"/);
assert.match(nowPlace, />Весь прокат</);
const recordsPlace = manager.renderBoxOfficePlace({ kind: 'records', rank: 12, id: 19995 });
assert.match(recordsPlace, /№12 среди самых кассовых фильмов мира/);
assert.match(recordsPlace, /#records"/);
assert.match(manager.renderFinanceGroup({ ...movie, boxOfficePlace: { kind: 'records', rank: 12, id: 19995 } }), /<\/dl>[\s\S]*meta-finance-place/);
const placeOnly = manager.renderFinanceGroup({ boxOfficePlace: { kind: 'now', rank: 1, id: 7 } });
assert.match(placeOnly, /meta-finance-place/, 'a place alone shows the block');
assert.doesNotMatch(placeOnly, /meta-money/, 'with no empty plate');

console.log('Movie details finance tests passed');
