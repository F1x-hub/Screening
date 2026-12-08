/**
 * Achievements recomputed where they are earned. A rating, a bookmark, a film added to a
 * collection or a finished game marks the user's achievements as pending
 * (`FirebaseManager.markAchievementsPending`); Navigation then recomputes them in the
 * background a few seconds after the last change and announces new tiers on the page the
 * person is on. The profile does its own recompute and is left out here.
 *
 * It runs only on pages that load the rating services (the films' pages, search, ratings,
 * the wheel, Home); elsewhere the mark waits for one of them or for the profile. Tabs share
 * one clock in chrome.storage.local, so a burst of ratings across tabs is one recompute
 * every MIN_GAP_MS at most, and a recompute that fails (offline, refused by the rules)
 * waits FAILED_GAP_MS before the next try instead of repeating every read on each page.
 */
import { AchievementService } from './AchievementService.js';
import { announceAchievements } from './AchievementNotice.js';
import { frameLevel, rankFor } from './AchievementEngine.js';
import { catFrameUnlocked } from './catTrail.js';

/** Quiet time after the last change, so several ratings in a row make one recompute. */
export const QUIET_MS = 4000;
export const MIN_GAP_MS = 3 * 60 * 1000;
export const FAILED_GAP_MS = 30 * 60 * 1000;
const nextRunKey = uid => `achievementsNextRunAt_${uid}`;

function loadScript(url) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = String(url);
        script.onload = resolve;
        script.onerror = () => reject(new Error(`Could not load ${url}`));
        document.head.append(script);
    });
}

/** The services a recompute needs, or null on a page that does not load them. */
async function createService(manager) {
    // Classic scripts declare these globally; ProfileService itself is small enough to load here.
    if (typeof RatingService === 'undefined' || typeof MovieCacheService === 'undefined'
        || typeof WatchlistService === 'undefined' || typeof FavoriteService === 'undefined') return null;
    if (typeof ProfileService === 'undefined') await loadScript(new URL('../services/ProfileService.js', import.meta.url));
    if (typeof ProfileService === 'undefined') return null;
    return new AchievementService({ db: manager.db, profileService: new ProfileService(manager) });
}

/** The navbar frame after a recompute that may have raised the rank. */
function publishFrame(uid, result) {
    const level = result.frame?.show === false ? 0
        : frameLevel(rankFor(result.points).level, result.frame?.chosen, catFrameUnlocked(result.stored));
    chrome.storage.local.set({ navRankFrame: { uid, level } }).catch?.(() => {});
}

/**
 * Watches the user's pending mark on this page.
 * @param {Object} options
 * @param {string} options.uid
 * @param {Object} options.i18n
 * @param {string} options.profileUrl - the profile page's URL; its achievements tab opens from the toast
 * @returns {Function} stop
 */
export function watchPendingAchievements({ uid, i18n, profileUrl }) {
    const manager = globalThis.firebaseManager;
    if (!uid || !manager?.db || !i18n || typeof chrome === 'undefined' || !chrome.storage?.local || !chrome.storage.onChanged) return () => {};
    const pendingKey = manager.constructor.achievementsPendingKey(uid);
    let timer = null;
    let stopped = false;
    let running = false;

    const nextRunAt = async () => Number((await chrome.storage.local.get(nextRunKey(uid)))?.[nextRunKey(uid)]) || 0;

    async function check() {
        if (stopped || running) return;
        const since = await manager.achievementsPendingSince(uid);
        if (!since || stopped) return;
        const wait = Math.max(since + QUIET_MS - Date.now(), (await nextRunAt()) - Date.now(), 0);
        clearTimeout(timer);
        timer = setTimeout(run, wait);
    }

    async function run() {
        if (stopped || running) return;
        const since = await manager.achievementsPendingSince(uid);
        // Another tab took the slot meanwhile: wait for it.
        if (!since || (await nextRunAt()) > Date.now()) return check();
        running = true;
        await chrome.storage.local.set({ [nextRunKey(uid)]: Date.now() + MIN_GAP_MS });
        try {
            const service = await createService(manager);
            if (!service || stopped) return;
            const result = await service.sync(uid);
            await manager.clearAchievementsPending(uid, since);
            if (stopped) return;
            publishFrame(uid, result);
            announceAchievements(result, {
                i18n,
                onOpen: () => window.location.assign(`${profileUrl}?tab=achievements`)
            });
        } catch (error) {
            console.warn('[Achievements] Background recompute failed:', error?.code || error?.message || error);
            await chrome.storage.local.set({ [nextRunKey(uid)]: Date.now() + FAILED_GAP_MS }).catch(() => {});
        } finally {
            running = false;
        }
        // A change made during the recompute is still pending.
        check();
    }

    const onChanged = (changes, area) => {
        if (area === 'local' && changes[pendingKey]?.newValue) check();
    };
    chrome.storage.onChanged.addListener(onChanged);
    check();
    return () => {
        stopped = true;
        clearTimeout(timer);
        chrome.storage.onChanged.removeListener(onChanged);
    };
}
