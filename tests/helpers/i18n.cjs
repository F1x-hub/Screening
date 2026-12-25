const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
const source = ['src/shared/i18n/locales.js', 'src/shared/data/countries.js', 'src/shared/utils/intl.js', 'src/shared/i18n/I18n.js']
    .map(file => read(file).replace(/^import .*$/gm, '').replace(/^export /gm, ''))
    .join('\n');

/** The page's own I18n over its real texts, for tests that run outside modules. */
function loadI18n(locale = 'ru') {
    const i18n = new Function('window', 'document', `${source}\nreturn i18n;`)();
    i18n.currentLocale = locale;
    return i18n;
}

/** Only its dates, for a stand-in of i18n that answers every text with its key. */
function dates(locale) {
    const i18n = loadI18n(locale);
    return { formatDate: i18n.formatDate.bind(i18n), formatRelativeTime: i18n.formatRelativeTime.bind(i18n) };
}

/** The same i18n as a classic script for a page of jsdom or of a browser: it leaves window.i18n there. */
const pageScript = `(() => {\n${source}\nwindow.i18n = i18n;\n})();`;

module.exports = { loadI18n, dates, pageScript };
