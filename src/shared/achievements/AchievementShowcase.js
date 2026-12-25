/**
 * Profile showcase: the highest-tier badges, linking to
 * the profile's «Достижения» tab. It reads the stored snapshot on the user
 * document; the owner's profile refreshes that snapshot in the background at
 * most once per SYNC_INTERVAL_MS.
 */
import { ACHIEVEMENTS_BY_ID, clampTier, pointsFor, textKey, yearLabel } from './AchievementCatalog.js';
import { migrateLegacy } from './AchievementEngine.js';
import { renderBadge } from './AchievementBadge.js';
import { setMarkup } from '../utils/setMarkup.js';

const SHOWCASE_SIZE = 6;
export const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function topAchievements(stored = {}, limit = SHOWCASE_SIZE) {
    return Object.entries(migrateLegacy(stored).stored)
        .map(([id, entry]) => ({ def: ACHIEVEMENTS_BY_ID[id], tier: clampTier(ACHIEVEMENTS_BY_ID[id], entry?.tier) }))
        .filter(item => item.def && item.tier > 0)
        .sort((a, b) => b.tier - a.tier || pointsFor(b.def, b.tier) - pointsFor(a.def, a.tier)
            // Ties keep one order however the stored map is ordered.
            || (a.def.id < b.def.id ? -1 : 1))
        .slice(0, limit);
}

export function renderShowcase(container, stored, { isOwn, uid, i18n }) {
    if (!container) return;
    const t = (key, params = {}) => {
        let text = i18n.get(`achievements.${key}`);
        Object.entries(params).forEach(([name, value]) => { text = text.replaceAll(`{${name}}`, String(value)); });
        return text;
    };
    const items = topAchievements(stored);
    const href = `../profile/profile.html?${isOwn ? '' : `userId=${encodeURIComponent(uid)}&`}tab=achievements`;
    container.hidden = false;
    const html = `
        <div class="section-header">
            <h2>${escape(t('showcase_title'))}</h2>
            <a class="section-header__link" href="${href}">${escape(t('view_all'))}<svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg></a>
        </div>
        ${items.length ? `<div class="profile-achievements__list">${items.map(({ def, tier }) => {
            const name = t(`items.${textKey(def)}.name`, { year: yearLabel(def) });
            // The name may wrap or shorten; the tier keeps a line of its own. The badge is decorative.
            const level = def.oneOff ? '' : `<span class="profile-achievements__tier">${escape(t('tier_of', { n: ROMAN[tier - 1], m: ROMAN[def.tiers.length - 1] }))}</span>`;
            return `<a class="profile-achievements__item" data-press="lively" href="${href}">${renderBadge(def, tier, { label: false })}<span class="profile-achievements__name">${escape(name)}</span>${level}</a>`;
        }).join('')}</div>` : `<p class="taste-empty">${escape(t(isOwn ? 'showcase_empty_own' : 'showcase_empty_other'))}</p>`}`;
    // Every badge drawing numbers its clip paths anew.
    setMarkup(container, html, html.replace(/\bach\d+/g, 'ach'));
}
