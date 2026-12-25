// Calendar reminders: the list lives in the account (`users/{uid}/settings/calendarReminders`)
// and is mirrored to `chrome.storage.local`, where the background's daily check reads it.
// A bell changes one reminder. This browser has the change at once, among the `changes` of its copy
// (id → reminder, null for one that was put out) until the account's list has it too.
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

const withChanges = (items, changes = {}) => [...items.filter(item => !Object.hasOwn(changes, item.id)), ...Object.values(changes).filter(Boolean)];

/** Changes this browser's copy: one change at a time, whatever tab it comes from. */
const changeCopy = (storage, uid, change) => navigator.locks.request(REMINDERS_LOCAL_KEY, async () => {
    const stored = (await storage?.get([REMINDERS_LOCAL_KEY]))?.[REMINDERS_LOCAL_KEY];
    const copy = change(stored?.userId === uid ? stored : { userId: uid, items: [], updatedAtMs: 0 });
    await storage?.set({ [REMINDERS_LOCAL_KEY]: copy });
    return copy;
});

/** Adds this browser's changes to the account's list as it is now: another device may have changed it. */
async function sendChanges(changes, { uid, db, storage, now }) {
    try {
        const doc = reminderDoc(db, uid);
        const list = await db.runTransaction(async (transaction) => {
            const remote = (await transaction.get(doc)).data();
            // A later list has a greater number whatever the clocks of the devices say.
            const updatedAtMs = Math.max(Date.now(), (Number(remote?.updatedAtMs) || 0) + 1);
            const next = { items: pruneReminders(withChanges(remote?.items || [], changes), now), updatedAtMs };
            transaction.set(doc, next);
            return next;
        });
        await changeCopy(storage, uid, (copy) => {
            const left = Object.entries(copy.changes || {}).filter(([id, item]) => JSON.stringify(item) !== JSON.stringify(changes[id]));
            return { userId: uid, ...list, items: withChanges(list.items, Object.fromEntries(left)), ...(left.length && { changes: Object.fromEntries(left) }) };
        });
    } catch (error) {
        console.warn('[Calendar] Reminders have not reached the account yet:', error);
    }
}

/** The account's list with what this browser has not sent yet; without `db` or an answer, this browser's copy. */
export async function loadReminders({ uid, db = globalThis.firebaseManager?.db || null, storage = chromeStorage(), now = new Date() } = {}) {
    if (!uid) return [];
    let remote = null;
    try {
        if (db) remote = (await reminderDoc(db, uid).get()).data() || {};
    } catch (error) {
        console.warn('[Calendar] Reminders could not be read from the account:', error);
    }
    try {
        const updatedAtMs = Number(remote?.updatedAtMs) || 0;
        // An answer older than a change sent meanwhile is of no use.
        const { items, changes } = await changeCopy(storage, uid, copy => (remote && updatedAtMs >= (copy.updatedAtMs || 0)
            ? { ...copy, items: withChanges(remote.items || [], copy.changes), updatedAtMs }
            : copy));
        if (remote && changes) void sendChanges(changes, { uid, db, storage, now });
        return pruneReminders(items, now);
    } catch {
        return pruneReminders(remote?.items, now); // no storage in this browser
    }
}

/**
 * Sets a reminder, or puts it out with `null`. Resolves with the new list once this browser has it.
 * @throws when it cannot be kept
 */
export async function changeReminder(id, reminder, { uid, db = globalThis.firebaseManager?.db || null, storage = chromeStorage(), now = new Date() } = {}) {
    if (!uid) throw new Error('Reminders need a signed-in account');
    const { items, changes } = await changeCopy(storage, uid, copy => ({
        ...copy, items: withChanges(copy.items, { [id]: reminder }), changes: { ...copy.changes, [id]: reminder }
    }));
    if (db) void sendChanges(changes, { uid, db, storage, now });
    return pruneReminders(items, now);
}
