/**
 * Whether the year-in-review card (YearReviewInvite.js, shown by Navigation.refreshYearReviewCue
 * over every page but the profile and admin) is offered. It is while the year in review is
 * offered (windowYear), to a signed-in user whose year has a review (MIN_YEAR_RATINGS ratings
 * first given in it), until that user opens the story or hides the card or the profile banner;
 * the account menu item stays the whole window.
 *
 * Whether the year has a review is kept in chrome.storage.local per account and year: a yes
 * for good, a no for RECHECK_MS. The profile records it whenever it builds the review, and
 * otherwise Navigation asks Firestore for at most MIN_YEAR_RATINGS rating documents. Every key
 * here starts with `yearReview`: Navigation follows changes to such keys from other tabs.
 */

import { reviewNow, windowYear } from './yearReviewWindow.js';

/** A year with fewer ratings has no review (YearReview.buildYearReview). */
export const MIN_YEAR_RATINGS = 5;
/** The year whose profile banner was hidden (YearReviewView); hides the bar entry too. */
export const HIDDEN_KEY = 'yearReviewBannerHiddenYear';
/** {uid, year}: that account opened that year's story. */
export const OPENED_KEY = 'yearReviewOpened';
/**
 * {uid, year, ok, at, facts}: whether that account's year has a review, and when that was learnt.
 * `facts` are what the profile's banner names (YearReviewView.factsOf), once the profile counted them.
 */
export const AVAILABLE_KEY = 'yearReviewAvailable';
export const RECHECK_MS = 6 * 60 * 60 * 1000;

const localStorageArea = () => globalThis.chrome?.storage?.local ?? null;
const sameEntry = (entry, uid, year) => entry?.uid === uid && Number(entry?.year) === year;
// A page can build the bar twice (Home): both ask at once, one count answers them.
const counting = new Map();

/**
 * The year the bar offers now, or null.
 * @param {object} options
 * @param {string|null} options.uid - the signed-in account
 * @param {function(string, number): Promise<number|null>} options.count - ratings of that
 *   account first given in the year, counted up to MIN_YEAR_RATINGS; null when unknown
 */
export async function cueYear({ uid, count, now = reviewNow(), clock = Date.now(), storage = localStorageArea() } = {}) {
    const year = windowYear(now);
    if (!uid || year === null || !storage) return null;
    const stored = await storage.get([HIDDEN_KEY, OPENED_KEY, AVAILABLE_KEY]);
    if (Number(stored[HIDDEN_KEY] ?? 0) === year || sameEntry(stored[OPENED_KEY], uid, year)) return null;
    const known = stored[AVAILABLE_KEY];
    if (sameEntry(known, uid, year) && (known.ok === true || clock - Number(known.at || 0) < RECHECK_MS)) {
        return known.ok === true ? year : null;
    }
    const key = `${uid}:${year}`;
    if (!counting.has(key)) {
        const answer = (async () => {
            const counted = await count?.(uid, year);
            if (!Number.isFinite(counted)) return null;
            const ok = counted >= MIN_YEAR_RATINGS;
            await storage.set({ [AVAILABLE_KEY]: { uid, year, ok, at: clock } });
            return ok;
        })();
        counting.set(key, answer);
        answer.finally(() => counting.delete(key)).catch(() => {});
    }
    return (await counting.get(key)) ? year : null;
}

/**
 * What this browser knows of the offered review before the profile has built it.
 * @returns {Promise<{facts: {uid: string, year: number}, isHidden: boolean}|null>}
 */
export async function keptReview(uid, { now = reviewNow(), storage = localStorageArea() } = {}) {
    const year = windowYear(now);
    if (!uid || year === null || !storage) return null;
    const stored = await storage.get([HIDDEN_KEY, AVAILABLE_KEY]);
    const known = stored[AVAILABLE_KEY];
    if (!sameEntry(known, uid, year) || known.ok !== true) return null;
    return { facts: { ...known.facts, uid, year }, isHidden: Number(stored[HIDDEN_KEY] ?? 0) === year };
}

/** The profile built (or could not build) the review of the offered year. */
export async function recordAvailability(uid, year, ok, { facts = null, clock = Date.now(), storage = localStorageArea() } = {}) {
    if (!uid || !storage) return;
    try {
        const stored = await storage.get([AVAILABLE_KEY]);
        const known = stored[AVAILABLE_KEY];
        // Chrome gives the fields back in another order, so they are compared one by one.
        const isKept = Object.entries(facts || {}).every(([name, value]) => String(known?.facts?.[name]) === String(value));
        if (sameEntry(known, uid, year) && known.ok === Boolean(ok) && isKept) return;
        await storage.set({ [AVAILABLE_KEY]: { uid, year, ok: Boolean(ok), at: clock, ...(facts && { facts }) } });
    } catch (error) {
        console.warn('YearReview: availability not kept', error);
    }
}

/** The story of the offered year was opened: the bar entry has done its job. */
export async function recordOpened(uid, year, { storage = localStorageArea() } = {}) {
    if (!uid || !storage) return;
    try {
        const stored = await storage.get([OPENED_KEY]);
        if (sameEntry(stored[OPENED_KEY], uid, year)) return;
        await storage.set({ [OPENED_KEY]: { uid, year } });
    } catch (error) {
        console.warn('YearReview: opening not kept', error);
    }
}
