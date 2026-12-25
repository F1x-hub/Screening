// Calendar reminders in the service worker: one daily alarm reads the reminder list and
// shows a Chrome notification for each title out today. The list lives in the account
// (`users/{uid}/settings/calendarReminders`); the Calendar page mirrors it to
// `calendar_reminders_v1` in local storage, and this check refreshes the mirror from
// Firestore over REST while the stored ID token is valid.
(function (root) {
    const ALARM_NAME = 'calendarReminders';
    const LOCAL_KEY = 'calendar_reminders_v1';
    const NOTIFIED_KEY = 'calendar_reminders_notified_v1';
    const NOTIFICATION_PREFIX = 'calendar-reminder|';
    const CHECK_HOUR = 9;
    const PROJECT_ID = 'movielistdb-13208';

    function toDateKey(date = new Date()) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    /** Reminders for today that have not been shown yet. */
    function dueReminders(items, notifiedIds, today) {
        const notified = new Set(notifiedIds || []);
        return (Array.isArray(items) ? items : [])
            .filter(item => item && item.airDate === today && item.id && !notified.has(item.id));
    }

    /** The account's list with what this browser has not sent there yet (CalendarReminderService.js). */
    function withChanges(remote, copy) {
        const changes = copy?.userId === remote.userId ? copy.changes : null;
        if (!changes) return remote;
        return { ...remote, changes, items: [...remote.items.filter(item => !Object.hasOwn(changes, item.id)), ...Object.values(changes).filter(Boolean)] };
    }

    /** The next CHECK_HOUR:00 local time, as a timestamp. */
    function nextCheckTime(now = new Date()) {
        const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), CHECK_HOUR, 0, 0, 0);
        if (next <= now) next.setDate(next.getDate() + 1);
        return next.getTime();
    }

    function decodeValue(value) {
        if (!value || typeof value !== 'object') return null;
        if ('stringValue' in value) return value.stringValue;
        if ('integerValue' in value) return Number(value.integerValue);
        if ('doubleValue' in value) return Number(value.doubleValue);
        if ('booleanValue' in value) return Boolean(value.booleanValue);
        if ('nullValue' in value) return null;
        if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
        if ('mapValue' in value) return decodeFields(value.mapValue.fields || {});
        return null;
    }

    function decodeFields(fields) {
        return Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [key, decodeValue(value)]));
    }

    async function fetchAccountReminders(chromeApi, fetchImpl) {
        const stored = await chromeApi.storage.local.get(['user', 'authToken', 'authTokenExpiry']);
        const uid = stored.user?.uid;
        const token = stored.authToken;
        if (!uid || !token || !(Number(stored.authTokenExpiry) > Date.now())) return null;
        const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${encodeURIComponent(uid)}/settings/calendarReminders`;
        const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
        if (response.status === 404) return { userId: uid, items: [], updatedAtMs: 0 };
        if (!response.ok) return null;
        const data = decodeFields((await response.json())?.fields || {});
        return { userId: uid, items: Array.isArray(data.items) ? data.items : [], updatedAtMs: Number(data.updatedAtMs) || 0 };
    }

    async function runCheck({ chromeApi = root.chrome, fetchImpl = root.fetch?.bind(root), now = new Date() } = {}) {
        const stored = await chromeApi.storage.local.get([LOCAL_KEY, NOTIFIED_KEY, 'user']);
        const uid = stored.user?.uid || null;
        let list = stored[LOCAL_KEY] || null;
        try {
            const remote = fetchImpl ? await fetchAccountReminders(chromeApi, fetchImpl) : null;
            if (remote && (remote.userId !== list?.userId || remote.updatedAtMs >= (Number(list?.updatedAtMs) || 0))) {
                list = withChanges(remote, list);
                await chromeApi.storage.local.set({ [LOCAL_KEY]: list });
            }
        } catch (error) {
            console.warn('[Calendar] Reminders could not be read from the account:', error);
        }
        // Only the signed-in account's reminders are shown.
        if (!uid || list?.userId !== uid) return [];

        const today = toDateKey(now);
        const notifiedState = stored[NOTIFIED_KEY];
        const notified = notifiedState?.date === today ? notifiedState.ids || [] : [];
        const due = dueReminders(list.items, notified, today);
        for (const item of due) {
            await chromeApi.notifications.create(`${NOTIFICATION_PREFIX}${item.kinoId}|${item.id}`, {
                type: 'basic',
                iconUrl: chromeApi.runtime.getURL('src/shared/assets/icons/app/icon128-white.png'),
                title: String(item.title || ''),
                message: String(item.text || ''),
                priority: 1
            });
        }
        if (due.length || notifiedState?.date !== today) {
            await chromeApi.storage.local.set({ [NOTIFIED_KEY]: { date: today, ids: [...notified, ...due.map(item => item.id)] } });
        }
        return due;
    }

    function ensureAlarm(chromeApi = root.chrome) {
        chromeApi.alarms.get(ALARM_NAME, (alarm) => {
            if (!alarm) chromeApi.alarms.create(ALARM_NAME, { when: nextCheckTime(), periodInMinutes: 24 * 60 });
        });
    }

    function register(chromeApi = root.chrome) {
        chromeApi.alarms.onAlarm.addListener((alarm) => {
            if (alarm.name === ALARM_NAME) void runCheck({ chromeApi }).catch(error => console.warn('[Calendar] Reminder check failed:', error));
        });
        chromeApi.notifications.onClicked.addListener((notificationId) => {
            if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return;
            const kinoId = notificationId.slice(NOTIFICATION_PREFIX.length).split('|')[0];
            if (/^\d+$/.test(kinoId)) {
                chromeApi.tabs.create({ url: chromeApi.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${kinoId}`) });
            }
            chromeApi.notifications.clear(notificationId);
        });
        chromeApi.runtime.onStartup.addListener(() => {
            ensureAlarm(chromeApi);
            // A check missed while Chrome was closed runs now; shown reminders are not repeated.
            void runCheck({ chromeApi }).catch(error => console.warn('[Calendar] Reminder check failed:', error));
        });
        chromeApi.runtime.onInstalled.addListener(() => ensureAlarm(chromeApi));
        ensureAlarm(chromeApi);
    }

    const api = { ALARM_NAME, LOCAL_KEY, NOTIFIED_KEY, NOTIFICATION_PREFIX, toDateKey, dueReminders, nextCheckTime, decodeFields, runCheck, register };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.CalendarReminders = api;
})(typeof self !== 'undefined' ? self : globalThis);
