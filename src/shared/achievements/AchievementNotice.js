/**
 * What a recompute or a one-off earned, said in one toast: the names of the new tiers (a
 * one-off without a tier), or their number when there are many or when a first recompute
 * turned a whole history into tiers at once. A toast without a button gives way to the next, so
 * the cat's line, when there is one, comes first and the achievements after it. «Открыть»
 * leads to the achievements tab; it is left out where that tab is already open.
 *
 * The page's recompute and the achievements tab share one recompute promise and so one
 * result object: it is announced once, whoever asks first.
 */
import { ACHIEVEMENTS_BY_ID, textKey, yearLabel } from './AchievementCatalog.js';
import { tellMascot } from '../mascot/mascotSignal.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
/** Up to this many achievements are named; more become a count. */
export const NAMED_MAX = 3;
const CAT_TOAST_MS = 4000;
const NEWS_TOAST_MS = 7000;
const announced = new WeakSet();

function text(i18n, key, params = {}) {
    let value = i18n.get(`achievements.${key}`);
    for (const [name, replacement] of Object.entries(params)) value = value.replaceAll(`{${name}}`, String(replacement));
    return value;
}

/** An achievement's name; a yearly one reads its series' name with its year. */
export function achievementName(i18n, id) {
    const def = ACHIEVEMENTS_BY_ID[id];
    return def ? text(i18n, `items.${textKey(def) ?? id}.name`, { year: yearLabel(def) }) : '';
}

/**
 * The toast's text for the tiers a recompute unlocked, or '' when there are none.
 * @param {Object} i18n
 * @param {Array<{id: string, tier: number}>} unlocked
 * @param {{firstRecord?: boolean}} [options] - a first recompute is summed up, never listed
 */
export function noticeText(i18n, unlocked, { firstRecord = false } = {}) {
    const items = (Array.isArray(unlocked) ? unlocked : []).filter(item => ACHIEVEMENTS_BY_ID[item?.id]);
    if (!items.length) return '';
    if (firstRecord) return text(i18n, 'unlocked_first', { n: items.length });
    // Two tiers of one achievement in one recompute read as its higher tier.
    const top = new Map();
    for (const { id, tier } of items) top.set(id, Math.max(top.get(id) || 0, Number(tier) || 1));
    if (top.size > NAMED_MAX) return text(i18n, 'unlocked_many', { n: items.length });
    const names = [...top].map(([id, tier]) => {
        const def = ACHIEVEMENTS_BY_ID[id];
        const name = achievementName(i18n, id);
        return def.oneOff || def.tiers.length === 1
            ? text(i18n, 'unlocked_name', { name })
            : text(i18n, 'unlocked_name_tier', { name, tier: ROMAN[tier - 1] ?? tier });
    });
    const locale = i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
    const list = new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
    return text(i18n, top.size === 1 ? 'unlocked_one' : 'unlocked_some', { list });
}

/**
 * Shows a recompute's news. Each result object is announced once.
 * @param {Object} result - {unlocked, firstRecord, trailStep} from AchievementService
 * @param {Object} options
 * @param {Object} options.i18n
 * @param {Function|null} [options.onOpen] - «Открыть»; null where the tab is already open
 * @param {Object} [options.toast] - stands in for Utils.showToast in tests
 */
export function announceAchievements(result, { i18n, onOpen = null, toast = globalThis.Utils?.showToast?.bind(globalThis.Utils) } = {}) {
    if (!result || typeof result !== 'object' || announced.has(result) || typeof toast !== 'function') return false;
    announced.add(result);
    const news = noticeText(i18n, result.unlocked, { firstRecord: result.firstRecord });
    const cat = result.trailStep ? text(i18n, `cat.toast_${result.trailStep}`) : '';
    if (news) tellMascot('achievement');
    const showNews = () => news && toast(news, 'success', NEWS_TOAST_MS, onOpen
        ? { actionLabel: text(i18n, 'open_tab'), onAction: onOpen }
        : {});
    if (!cat) {
        showNews();
        return Boolean(news);
    }
    toast(cat, 'info', CAT_TOAST_MS);
    if (news) setTimeout(showNews, CAT_TOAST_MS);
    return true;
}
