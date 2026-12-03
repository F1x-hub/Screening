// Calendar reminders: the list lives in the account (`users/{uid}/settings/calendarReminders`)
// and is mirrored to `chrome.storage.local`, where the background's daily check reads it.
import { addDays, toDateKey } from '../utils/CalendarProgress.js';

export const REMINDERS_LOCAL_KEY = 'calendar_reminders_v1';
export const REMINDERS_DOC_ID = 'calendarReminders';
export const MAX_REMINDERS = 300;

function chromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null;
}

function reminderDoc(db, uid) {
    return db.collection('users').doc(uid).collection('settings').doc(REMINDERS_DOC_ID);
}

/** Only reminders for today and later are kept, newest-first beyond the cap. */
export function pruneReminders(items, now = new Date()) {
    const yesterday = addDays(toDateKey(now), -1);
    const seen = new Set();
    return (Array.isArray(items) ? items : [])
        .filter(item => item && typeof item.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(item.airDate || '')) && item.airDate >= yesterday)
        .filter(item => !seen.has(item.id) && seen.add(item.id))
        .sort((a, b) => a.airDate.localeCompare(b.airDate))
        .slice(0, MAX_REMINDERS)
        .map(item => ({
            id: item.id,
            kinoId: String(item.kinoId || ''),
            airDate: item.airDate,
            title: String(item.title || '').slice(0, 200),
            text: String(item.text || '').slice(0, 300)
        }));
}

/** Local copy first; the account copy wins when it is newer. */
export async function loadReminders({ uid, db = globalThis.firebaseManager?.db || null, storage = chromeStorage(), now = new Date() } = {}) {
    if (!uid) return [];
    let local = null;
    try {
        local = (await storage?.get([REMINDERS_LOCAL_KEY]))?.[REMINDERS_LOCAL_KEY] ?? null;
    } catch { /* No local copy. */ }
    if (local?.userId !== uid) local = null;
    if (db) {
        try {
            const snapshot = await reminderDoc(db, uid).get();
            const remote = snapshot.exists ? snapshot.data() : null;
            if (remote && (Number(remote.updatedAtMs) || 0) >= (Number(local?.updatedAtMs) || 0)) {
                local = { userId: uid, items: pruneReminders(remote.items, now), updatedAtMs: Number(remote.updatedAtMs) || 0 };
                await storage?.set({ [REMINDERS_LOCAL_KEY]: local });
            }
        } catch (error) {
            console.warn('[Calendar] Reminders could not be read from the account:', error);
        }
    }
    return pruneReminders(local?.items, now);
}

/** Writes the list locally and to the account; throws when the account write fails. */
export async function saveReminders(items, { uid, db = globalThis.firebaseManager?.db || null, storage = chromeStorage(), now = new Date() } = {}) {
    if (!uid) throw new Error('Reminders need a signed-in account');
    const clean = pruneReminders(items, now);
    const updatedAtMs = Date.now();
    await storage?.set({ [REMINDERS_LOCAL_KEY]: { userId: uid, items: clean, updatedAtMs } });
    if (db) await reminderDoc(db, uid).set({ items: clean, updatedAtMs });
    return clean;
}
