// The texts built into a page are what a reader sees until the language module runs (and what
// a Russian reader sees for good): they are the Russian table's, word for word.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const { locales } = await import('../src/shared/i18n/locales.js');
const src = new URL('../src/', import.meta.url);
const squash = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const lookup = (locale, key) => key.split('.').reduce((value, part) => value?.[part], locales[locale]);

let checked = 0;
for (const file of readdirSync(src, { recursive: true }).filter(name => name.endsWith('.html'))) {
    const { document } = new JSDOM(readFileSync(new URL(file.replaceAll('\\', '/'), src), 'utf8')).window;
    const nodes = document.querySelectorAll('[data-i18n]');
    if (nodes.length) assert.equal(document.documentElement.lang, 'ru', `${file}: <html lang> names the language of its texts`);
    for (const node of nodes) {
        const [, attributes, key] = /^(?:\[(.*?)\])?(.*)$/.exec(node.dataset.i18n);
        const names = attributes?.split(',') || [node.matches('input, textarea') ? 'placeholder' : null];
        const russian = lookup('ru', key);
        assert.equal(typeof russian, 'string', `${file}: ${key} has a Russian text`);
        assert.equal(typeof lookup('en', key), 'string', `${file}: ${key} has an English text`);
        for (const name of names) assert.equal(squash(name ? node.getAttribute(name) : node.textContent), squash(russian), `${file}: ${key}`);
        checked += 1;
    }
}
assert.ok(checked > 500, `only ${checked} texts were found`);

// One way to write an ellipsis, and none after a field's hint: nothing is going on there.
(function walk(node, path) {
    for (const [key, value] of Object.entries(node)) {
        if (typeof value === 'object') { walk(value, `${path}.${key}`); continue; }
        assert.ok(!value.includes('...'), `${path}.${key}: «…», not three dots`);
        if (key.endsWith('placeholder')) assert.ok(!value.endsWith('…'), `${path}.${key}: a hint without an ellipsis`);
    }
})(locales, 'locales');

// The module paints the saved language by itself and leaves alone what already reads right.
{
    const { window } = new JSDOM('<html lang="ru"><head><title data-i18n="app.titles.person">Персона — Сеанс</title></head><body><h1 data-i18n="bookmarks.title">Закладки</h1><b data-i18n="[title,aria-label]bookmarks.title" title="Закладки"></b></body></html>');
    let writes = 0;
    const heading = window.document.querySelector('h1');
    const text = Object.getOwnPropertyDescriptor(window.Node.prototype, 'textContent');
    Object.defineProperty(heading, 'textContent', { get: () => text.get.call(heading), set: value => { writes += 1; text.set.call(heading, value); } });
    const copy = { movieExtensionLanguage: 'ru' };
    Object.assign(globalThis, { document: window.document, localStorage: { getItem: key => copy[key] ?? null, setItem() {}, removeItem() {} } });
    const { i18n } = await import('../src/shared/i18n/I18n.js');
    assert.deepEqual([i18n.currentLocale, writes], ['ru', 0]);
    copy.movieExtensionLanguage = 'en';
    i18n.restoreLanguage();
    i18n.translatePage();
    i18n.translatePage();
    assert.deepEqual([heading.textContent, window.document.querySelector('b').title, window.document.querySelector('b').ariaLabel, window.document.documentElement.lang, writes], ['Bookmarks', 'Bookmarks', 'Bookmarks', 'en', 1]);
    assert.equal(window.document.title, 'Person — Screening');
    // Whoever adds markup later translates only that: the page may show another text by now.
    heading.textContent = 'Something the page put here';
    window.document.body.insertAdjacentHTML('afterbegin', '<header><i data-i18n="navbar.games">Мини-игры</i></header>');
    i18n.translatePage(window.document.querySelector('header'));
    assert.deepEqual([heading.textContent, window.document.querySelector('i').textContent], ['Something the page put here', i18n.get('navbar.games')]);
    window.document.title = 'Анна Вымышленная — Сеанс';
    i18n.translatePage();
    assert.equal(window.document.title, 'Анна Вымышленная — Сеанс', 'a tab named by its page keeps the name');
}

// A film's genres read the same whatever case, shape or service they came from.
{
    const require = createRequire(import.meta.url);
    const Utils = require('../src/shared/utils/Utils.js');
    const { GENRE_NAMES } = require('../src/shared/services/TMDBService.js');
    const { i18n } = await import('../src/shared/i18n/I18n.js');
    globalThis.i18n = i18n;
    const genres = [{ name: 'фантастика' }, 'Драма', 'НФ и Фэнтези', { genre: 'реальное ТВ' }, 'кулинария', null];
    i18n.currentLocale = 'ru';
    assert.deepEqual(Utils.genreNames(genres), ['фантастика', 'драма', 'реальное ТВ', 'кулинария']);
    i18n.currentLocale = 'en';
    assert.equal(Utils.formatGenres(genres, 3), 'Sci-Fi, Drama, Reality');
    assert.equal(Utils.formatGenres(null), '');
    // So do fractions: a comma in Russian, a dot in English.
    assert.deepEqual([8.44, '6.5', 7].map(value => Utils.formatDecimal(value)), ['8.4', '6.5', '7.0']);
    i18n.currentLocale = 'ru';
    assert.deepEqual([8.44, '6.5', 7].map(value => Utils.formatDecimal(value)), ['8,4', '6,5', '7,0']);
    assert.deepEqual([Utils.formatDecimal(7, { least: 0 }), Utils.formatDecimal(7.25, { most: 2 }), Utils.formatCompactNumber(12345)], ['7', '7,25', '12,3\u00a0тыс.']);
    for (const name of Object.values(GENRE_NAMES)) assert.ok(Object.values(locales.ru.genres).includes(name), `${name} has a name in every language`);
}

// A number with its word: the form the language asks for, thousands shortened where asked.
{
    const { I18n } = await import('../src/shared/i18n/I18n.js');
    const [ru, en] = ['ru', 'en'].map(locale => Object.assign(new I18n(), { currentLocale: locale }));
    assert.deepEqual([1, 22, 39, 1234].map(count => ru.plural('movie_card.votes', count)), ['1 оценка', '22 оценки', '39 оценок', '1\u00a0234 оценки']);
    assert.deepEqual([999, 1201, 12345].map(count => ru.plural('movie_card.votes', count, true)), ['999 оценок', '1,2\u00a0тыс. оценок', '12,3\u00a0тыс. оценок']);
    assert.deepEqual([1, 22, 12345].map(count => en.plural('movie_card.votes', count, true)), ['1 vote', '22 votes', '12.3K votes']);
}

// A date is written one way on every page: a day in words, a recent moment by its age.
{
    process.env.TZ = 'America/New_York';
    const { I18n } = await import('../src/shared/i18n/I18n.js');
    const [ru, en] = ['ru', 'en'].map(locale => Object.assign(new I18n(), { currentLocale: locale }));
    const now = new Date();
    const minutesAgo = minutes => new Date(now - minutes * 60000);
    const daysAgo = days => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);

    assert.equal(ru.formatDate('2025-12-13'), '13 декабря 2025', 'a day without a time stays that day west of Greenwich');
    assert.equal(ru.formatDate('2025-12-13T00:00:00.000Z'), '13 декабря 2025');
    assert.equal(ru.formatDate({ seconds: Date.UTC(2025, 11, 13, 18) / 1000 }), '13 декабря 2025');
    assert.equal(en.formatDate('2025-12-13'), 'December 13, 2025');
    assert.equal(ru.formatDate('2025-12-13', { year: 'never' }), '13 декабря');
    assert.equal(ru.formatDate('2019-12-13', { year: 'other' }), '13 декабря 2019');
    assert.equal(ru.formatDate(`${now.getFullYear()}-06-05`, { year: 'other' }), '5 июня');
    assert.deepEqual([null, '', 'unknown', undefined].map(value => ru.formatDate(value) + ru.formatRelativeTime(value)), ['', '', '', '']);

    assert.deepEqual([minutesAgo(0), minutesAgo(5), minutesAgo(3 * 60 + 5), daysAgo(1), daysAgo(3)].map(date => ru.formatRelativeTime(date)),
        ['только что', '5 мин назад', '3 ч назад', 'вчера', '3 дня назад']);
    assert.deepEqual([minutesAgo(0), minutesAgo(5), minutesAgo(3 * 60 + 5), daysAgo(1), daysAgo(3)].map(date => en.formatRelativeTime(date)),
        ['just now', '5 min ago', '3 h ago', 'yesterday', '3 days ago']);
    assert.equal(ru.formatRelativeTime('2019-12-13T12:00:00Z'), '13 декабря 2019', 'older than a week: the day itself');
}

console.log(`Page texts: ${checked} built-in texts are the Russian table's`);
