/**
 * SourceHealthReport — once a day, an anonymous summary of how the video sources
 * behaved yesterday goes to Firestore `sourceHealthReports`, so a broken provider
 * shows on the admin page before viewers write about it.
 *
 * What is sent: per provider, yesterday's counts of started sources (`ok`), failed
 * starts (`fail`), searches the provider broke on (`searchFail`), moves to another
 * source (`fallback`), the most frequent failure reasons, and the extension version.
 * Never sent: the user, films, titles, addresses, times of day. The document ID is
 * the day and a random value, so two days of one client cannot be linked.
 * The rules accept only this shape, from approved users, and let only admins read it.
 */
(function (global) {
    'use strict';
    const DAY_MS = 86400000;
    const COLLECTION = 'sourceHealthReports';
    const SENT_KEY = 'sourceHealthReportV1';
    const START_DELAY_MS = 20000;
    const MAX_COUNT = 10000;
    // The providers the rules accept, in the order of PlayerMetrics' vocabulary. HDRezka is no
    // longer a source; its name goes when the rules are next changed.
    const PROVIDERS = Object.freeze(['animego', 'aniliberty', 'dreamcast', 'animevost', 'vidlink', 'vidfast',
        'seasonvar', 'exfs', 'kinogo', 'rutube', 'officialyt', 'hdrezka',
        'collaps', 'alloha', 'veoveo', 'kodik', 'torrent']);
    const TYPES = Object.freeze({ resolveOk: 'ok', resolveFail: 'fail', searchFail: 'searchFail', fallback: 'fallback' });
    const REASON = /^[a-z][a-z-]{1,31}$/;

    const epochDay = (now = Date.now()) => Math.floor(now / DAY_MS);

    function topReason(reasons) {
        let best = null;
        for (const [reason, count] of reasons) if (!best || count > best[1]) best = [reason, count];
        return best?.[0] || null;
    }

    /**
     * Builds the `providers` map from one day's PlayerMetrics counters
     * (`{ 'provider:type:reason': count }`). Unknown providers, types and reasons are dropped.
     * @returns {Object<string, {ok:number, fail:number, searchFail:number, fallback:number,
     *   failReason?:string, searchReason?:string}>}
     */
    function summarize(counters) {
        const providers = {};
        const reasons = new Map();
        for (const [key, value] of Object.entries(counters || {})) {
            const [providerId, type, reason] = String(key).split(':');
            const field = Object.prototype.hasOwnProperty.call(TYPES, type) ? TYPES[type] : null;
            const count = Number.isInteger(value) && value > 0 ? value : 0;
            if (!PROVIDERS.includes(providerId) || !field || !count) continue;
            const entry = providers[providerId] ||= { ok: 0, fail: 0, searchFail: 0, fallback: 0 };
            entry[field] = Math.min(MAX_COUNT, entry[field] + count);
            if ((field === 'fail' || field === 'searchFail') && REASON.test(String(reason || ''))) {
                const bucket = `${providerId}:${field}`;
                const byReason = reasons.get(bucket) || new Map();
                byReason.set(reason, (byReason.get(reason) || 0) + count);
                reasons.set(bucket, byReason);
            }
        }
        for (const [providerId, entry] of Object.entries(providers)) {
            const failReason = topReason(reasons.get(`${providerId}:fail`) || new Map());
            const searchReason = topReason(reasons.get(`${providerId}:searchFail`) || new Map());
            if (failReason) entry.failReason = failReason;
            if (searchReason) entry.searchReason = searchReason;
        }
        return providers;
    }

    function randomId() {
        const bytes = new Uint8Array(8);
        global.crypto.getRandomValues(bytes);
        return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }

    function extensionVersion() {
        try {
            const version = String(global.chrome?.runtime?.getManifest?.()?.version || '');
            return /^[0-9]{1,4}([.][0-9]{1,6}){1,3}$/.test(version) ? version : null;
        } catch {
            return null;
        }
    }

    const withLock = task => global.navigator?.locks?.request
        ? global.navigator.locks.request(SENT_KEY, task) : task();

    /**
     * Sends yesterday's summary unless this browser already did. The day is marked before
     * the write, so tabs opened together send once; a failed write clears the mark.
     * @param {{db?: Object, storage?: Object, metrics?: Object, now?: number, version?: string}} [deps]
     * @returns {Promise<'sent'|'already'|'empty'|'unavailable'|'failed'>}
     */
    function sendIfDue(deps = {}) {
        const storage = deps.storage || global.chrome?.storage?.local;
        const metrics = deps.metrics || global.PlayerMetrics;
        const db = deps.db || global.firebaseManager?.db;
        const version = deps.version || extensionVersion();
        if (!storage || !metrics?.dayCounters || !db?.collection || !version) return Promise.resolve('unavailable');
        const day = epochDay(deps.now ?? Date.now()) - 1;
        return withLock(async () => {
            const previous = (await storage.get(SENT_KEY))?.[SENT_KEY];
            if (Number(previous?.day) >= day) return 'already';
            await storage.set({ [SENT_KEY]: { day } });
            const providers = summarize(await metrics.dayCounters(day));
            if (!Object.keys(providers).length) return 'empty';
            try {
                await db.collection(COLLECTION).doc(`${day}_${randomId()}`).set({ schema: 1, day, ver: version, providers });
                return 'sent';
            } catch (error) {
                await storage.set({ [SENT_KEY]: previous && typeof previous === 'object' ? previous : { day: 0 } });
                console.debug('[SourceHealthReport] Not sent:', error?.code || 'error');
                return 'failed';
            }
        });
    }

    /**
     * Admin view: the last `days` days of reports, summed per provider and day.
     * @returns {Promise<{days: number[], reports: number, providers: Object<string, Object>}>}
     */
    async function loadSummary(db, { days = 7, now = Date.now() } = {}) {
        const today = epochDay(now);
        const first = today - days;
        const snapshot = await db.collection(COLLECTION).where('day', '>=', first).get();
        const providers = {};
        let reports = 0;
        snapshot.forEach(doc => {
            const data = doc.data() || {};
            if (!Number.isInteger(data.day) || data.day < first || data.day > today) return;
            reports += 1;
            for (const [providerId, entry] of Object.entries(data.providers || {})) {
                if (!PROVIDERS.includes(providerId) || !entry || typeof entry !== 'object') continue;
                const total = providers[providerId] ||= { ok: 0, fail: 0, searchFail: 0, fallback: 0, clients: 0,
                    failReasons: {}, searchReasons: {}, versions: {} };
                for (const field of ['ok', 'fail', 'searchFail', 'fallback']) total[field] += Number(entry[field]) || 0;
                total.clients += 1;
                if (REASON.test(String(entry.failReason || ''))) total.failReasons[entry.failReason] = (total.failReasons[entry.failReason] || 0) + 1;
                if (REASON.test(String(entry.searchReason || ''))) total.searchReasons[entry.searchReason] = (total.searchReasons[entry.searchReason] || 0) + 1;
                if (typeof data.ver === 'string') total.versions[data.ver] = (total.versions[data.ver] || 0) + 1;
            }
        });
        return { firstDay: first, lastDay: today, reports, providers };
    }

    /** Starts after the page settles, once a user is signed in. */
    function start() {
        if (start.started || typeof global.document === 'undefined') return;
        const manager = global.firebaseManager;
        if (!manager?.auth?.onAuthStateChanged) {
            global.addEventListener?.('firebaseManagerReady', start, { once: true });
            return;
        }
        start.started = true;
        let scheduled = false;
        manager.auth.onAuthStateChanged(user => {
            if (!user || scheduled) return;
            scheduled = true;
            setTimeout(() => {
                const run = () => void sendIfDue().catch(() => {});
                if (typeof global.requestIdleCallback === 'function') global.requestIdleCallback(run, { timeout: 30000 });
                else run();
            }, START_DELAY_MS);
        });
    }

    global.SourceHealthReport = Object.freeze({ COLLECTION, SENT_KEY, PROVIDERS, epochDay, summarize, sendIfDue, loadSummary, start });
    if (global.document && global.chrome?.runtime?.id && !global.SOURCE_HEALTH_REPORT_MANUAL) start();
})(typeof window === 'undefined' ? globalThis : window);
