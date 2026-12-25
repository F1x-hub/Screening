import { countryName } from '../data/countries.js';
import { intl } from '../utils/intl.js';
import { locales } from './locales.js';

// chrome.storage answers only after a page could already have painted, so the saved
// language is copied where a page can read it at once. chrome.storage stays the source.
const LANGUAGE_COPY_KEY = 'movieExtensionLanguage';

function readLanguageCopy() {
    try {
        return localStorage.getItem(LANGUAGE_COPY_KEY);
    } catch {
        return null;
    }
}

function writeLanguageCopy(language) {
    try {
        if (language) localStorage.setItem(LANGUAGE_COPY_KEY, language);
        else localStorage.removeItem(LANGUAGE_COPY_KEY);
    } catch {
        // Without the copy a page still gets its language, only after painting.
    }
}

const DAY_MS = 86400000;

/** A date out of a Firestore Timestamp, its kept copy ({seconds}), a text or a number; null for anything else. */
function toDate(value) {
    if (!value) return null;
    const date = value.toDate ? value.toDate() : new Date(value.seconds ? value.seconds * 1000 : value);
    return Number.isNaN(date.getTime()) ? null : date;
}

class I18n {
    constructor() {
        this.currentLocale = 'en'; // Default
        this.locales = locales;
        this.localeListeners = new Set();
        this.languageCopyWatched = false;
    }

    /** The language of the last visit: init() needs an answer of chrome.storage, and a page paints before it. */
    restoreLanguage() {
        const copy = readLanguageCopy();
        this.currentLocale = this.locales[copy] ? copy : this.detectBrowserLocale();
    }

    async init() {
        try {
            const result = await chrome.storage.sync.get(['language']);
            if (result.language && this.locales[result.language]) {
                this.currentLocale = result.language;
                writeLanguageCopy(result.language);
            } else {
                // No saved choice yet: follow the browser language instead of
                // silently switching Russian-speaking users to English.
                this.currentLocale = this.detectBrowserLocale();
                writeLanguageCopy(null);
            }
            this.watchSavedLanguage();
        } catch (error) {
            console.error('Failed to load language settings:', error);
        }
    }

    // Settings saves the language itself and another window can too, so the copy
    // follows the storage rather than the code paths that write to it.
    watchSavedLanguage() {
        if (this.languageCopyWatched) return;
        this.languageCopyWatched = true;
        chrome.storage.onChanged?.addListener?.((changes, area) => {
            if (area !== 'sync' || !changes.language) return;
            const language = changes.language.newValue;
            writeLanguageCopy(this.locales[language] ? language : null);
        });
    }

    detectBrowserLocale() {
        let language;
        try {
            language = (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage?.())
                || (typeof navigator !== 'undefined' ? navigator.language : '')
                || '';
        } catch {
            language = '';
        }
        const base = String(language).toLowerCase().split('-')[0];
        return this.locales[base] ? base : 'en';
    }

    /** @param {Record<string, string | number>} [values] - for the {names} in the text */
    get(key, values) {
        // English stands in for a text the current language lacks.
        const text = this.read(this.currentLocale, key) || this.read('en', key) || key;
        return values ? text.replace(/\{(\w+)\}/g, (name, field) => values[field] ?? name) : text;
    }

    read(locale, key) {
        return key.split('.').reduce((value, part) => value?.[part], this.locales[locale]);
    }

    /**
     * «93 результата»: the text of `key` in the form its number asks for, {count} written in.
     * @param {string} key - an object of forms: one, few, many, other
     * @param {number} count
     * @param {boolean} [compact] - «12,3 тыс. оценок» instead of «12 345 оценок»
     */
    plural(key, count, compact = false) {
        const isShort = compact && count >= 1000;
        // «12,3 тыс.» takes the form of a thousand, whatever the last digit of the number is.
        const form = intl('PluralRules', this.currentLocale).select(isShort ? 1000 : count);
        const options = isShort ? { notation: 'compact', maximumFractionDigits: 1 } : {};
        return this.get(`${key}.${form}`).replace('{count}', intl('NumberFormat', this.localeTag, options).format(count));
    }

    async setLanguage(lang, { persist = true } = {}) {
        if (this.locales[lang]) {
            this.currentLocale = lang;
            if (persist) {
                await chrome.storage.sync.set({ language: lang });
            }
            this.translatePage();
            this.localeListeners.forEach((listener) => {
                try {
                    listener(lang);
                } catch (error) {
                    console.warn('[I18n] Locale listener failed:', error);
                }
            });
            return true;
        }
        return false;
    }

    onLocaleChange(listener) {
        if (typeof listener !== 'function') return () => {};
        this.localeListeners.add(listener);
        return () => this.localeListeners.delete(listener);
    }

    /**
     * Runs more than once on every page, so it writes only what differs. `data-i18n` names the
     * text; `[title,aria-label]key` puts it into those attributes instead of the element.
     * @param {ParentNode} [root] - markup added later is translated alone: elsewhere the page may
     *   already show another text than the one its markup names
     */
    translatePage(root = document) {
        if (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang !== this.currentLocale) {
            document.documentElement.lang = this.currentLocale;
        }
        const elements = root.querySelectorAll('[data-i18n]');
        elements.forEach(element => {
            const [, attributes, key] = /^(?:\[(.*?)\])?(.*)/.exec(element.getAttribute('data-i18n'));

            // A page names its tab after the film or the person it shows: that title is not ours.
            if (element.tagName === 'TITLE' && !Object.keys(this.locales).some(locale => this.read(locale, key) === element.textContent)) return;

            const translation = this.get(key);

            if (attributes) {
                for (const name of attributes.split(',')) {
                    if (element.getAttribute(name) !== translation) element.setAttribute(name, translation);
                }
            } else if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') {
                if (element.hasAttribute('placeholder')) {
                    element.placeholder = translation;
                } else {
                    element.value = translation;
                }
            } else if (element.textContent !== translation) {
                element.textContent = translation;
            }
        });
    }

    get localeTag() {
        return this.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
    }

    /** «США» for US; nothing for what is not a code. */
    countryName(code) {
        return /^[A-Z]{2}$/.test(code || '') ? countryName(code, this.currentLocale) : '';
    }

    /**
     * A day in words: «13 декабря 2026», “December 13, 2026”.
     * @param {Date|{seconds: number}|string|number} value
     * @param {{year?: 'always'|'other'|'never', month?: 'long'|'short'}} [options] - year 'other': only when it is not this one
     */
    formatDate(value, { year = 'always', month = 'long' } = {}) {
        const date = toDate(value);
        if (!date) return '';
        // A day without a time is midnight in UTC: west of Greenwich it would become the day before.
        const isDay = /^\d{4}-\d\d-\d\d(T00:00(:00(\.0+)?)?Z)?$/.test(value);
        const number = isDay ? date.getUTCFullYear() : date.getFullYear();
        const withYear = year === 'always' || (year === 'other' && number !== new Date().getFullYear());
        return intl('DateTimeFormat', this.localeTag, {
            day: 'numeric', month, ...(withYear && { year: 'numeric' }), ...(isDay && { timeZone: 'UTC' })
        }).format(date).replace(/\s*г\.$/, '');
    }

    /** How long ago: «только что», «5 мин назад», «3 ч назад», «вчера», «4 дня назад»; after a week the day itself. */
    formatRelativeTime(value) {
        const date = toDate(value);
        if (!date) return '';
        const now = new Date();
        const minutes = Math.floor((now - date) / 60000);
        if (minutes < 1) return this.get('time.now');
        if (minutes < 60) return this.get('time.minutes_ago').replace('{n}', minutes);
        if (minutes < 24 * 60) return this.get('time.hours_ago').replace('{n}', Math.floor(minutes / 60));
        const midnight = day => new Date(day.getFullYear(), day.getMonth(), day.getDate());
        const days = Math.round((midnight(now) - midnight(date)) / DAY_MS);
        if (days < 7) return intl('RelativeTimeFormat', this.localeTag, { numeric: 'auto' }).format(-days, 'day');
        return this.formatDate(date, { year: 'other' });
    }
}

export const i18n = new I18n();
export { I18n };

// The markup carries the Russian texts. Anyone else reads their own as soon as this module
// runs, not after the page's first answer from storage.
if (typeof document !== 'undefined') {
    i18n.restoreLanguage();
    i18n.translatePage();
}

// Expose to window for non-module scripts
if (typeof window !== 'undefined') {
    window.i18n = i18n;
    window.I18n = I18n;
}
