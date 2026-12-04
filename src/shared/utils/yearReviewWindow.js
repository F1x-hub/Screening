/**
 * When the year in review («Сеанс года») can be seen. The period is the calendar year;
 * the review of a year opens on 24 December of that year, and the profile banner and the
 * account menu offer it until 31 January of the next one. Outside that window the
 * profile's «Статистика» still leads to the last finished year.
 *
 * Checking another date: `localStorage.setItem('movieExtensionYearReviewPreviewDate',
 * '2026-12-24')` and reload; remove the key to go back to the real clock.
 */

export const PREVIEW_DATE_KEY = 'movieExtensionYearReviewPreviewDate';
export const OPENS = Object.freeze({ month: 12, day: 24 });
export const CLOSES = Object.freeze({ month: 1, day: 31 });

/** The current time, or noon of the pinned preview date. */
export function reviewNow(storage = globalThis.localStorage) {
    let pinned;
    try {
        pinned = storage?.getItem?.(PREVIEW_DATE_KEY) ?? null;
    } catch {
        pinned = null;
    }
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(pinned || '').trim());
    if (match) {
        const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
        if (date.getMonth() === Number(match[2]) - 1) return date;
    }
    return new Date();
}

/** The year whose review the banner and the menu offer now, or null outside the window. */
export function windowYear(now = reviewNow()) {
    const date = new Date(now);
    const month = date.getMonth() + 1;
    const day = date.getDate();
    if (month === OPENS.month && day >= OPENS.day) return date.getFullYear();
    if (month === CLOSES.month && day <= CLOSES.day) return date.getFullYear() - 1;
    return null;
}

/** The newest year that can be reviewed: the current one from 24 December, otherwise the last one. */
export function latestReviewYear(now = reviewNow()) {
    const date = new Date(now);
    const opened = date.getMonth() + 1 === OPENS.month && date.getDate() >= OPENS.day;
    return opened ? date.getFullYear() : date.getFullYear() - 1;
}

/** Local-time bounds of a calendar year: from 1 January inclusive to the next 1 January. */
export function yearBounds(year) {
    return { from: new Date(year, 0, 1).getTime(), to: new Date(year + 1, 0, 1).getTime() };
}
