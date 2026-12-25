const made = new Map();

/**
 * A formatter of `Intl`, one for every language and options: making it takes longer than a hundred
 * uses, so a list of prices or times asks here for every line.
 * @param {'DateTimeFormat'|'NumberFormat'|'PluralRules'|'RelativeTimeFormat'} kind
 * @param {string} locale
 * @param {object} [options]
 */
export function intl(kind, locale, options) {
    const key = JSON.stringify([kind, locale, options]);
    if (!made.has(key)) made.set(key, new Intl[kind](locale, options));
    return made.get(key);
}
