(function(global) {
    'use strict';
    const TORRENT = 'mediaplayer:torrent';
    const key = movieId => `watchPrefs_${String(movieId)}`;
    const NEUTRAL_HEALTH = 0.5;
    const MIN_ATTEMPTS = 3;
    const BAD_HEALTH = 0.3;

    function providerOf(value) {
        try {
            const safe = global.PlayerDiagnostics?.safeSourceId?.(value);
            if (safe && safe !== 'unknown') return safe;
        } catch { /* fall back to the value itself */ }
        return typeof value === 'string' && value.startsWith('parser:') ? value.slice(7) : String(value || '').split(':')[0];
    }

    /**
     * Turns the local 7-day PlayerMetrics report into a 0..1 score per provider:
     * how often a source actually started for this user, minus a small penalty for
     * a slow first frame. Providers with too few attempts stay neutral.
     */
    function healthFromReport(report) {
        const totals = new Map();
        for (const entry of report?.counters || []) {
            if (entry.type !== 'resolveOk' && entry.type !== 'resolveFail') continue;
            const total = totals.get(entry.providerId) || { ok: 0, fail: 0 };
            total[entry.type === 'resolveOk' ? 'ok' : 'fail'] += Number(entry.count) || 0;
            totals.set(entry.providerId, total);
        }
        const p50 = new Map((report?.ttff || []).filter(entry => entry.quality === 'exact' && Number.isFinite(entry.p50Ms))
            .map(entry => [entry.providerId, entry.p50Ms]));
        const health = {};
        for (const [providerId, { ok, fail }] of totals) {
            const attempts = ok + fail;
            if (attempts < MIN_ATTEMPTS) continue;
            const slowPenalty = Math.min(0.3, (p50.get(providerId) || 0) / 30000);
            health[providerId] = Math.max(0, Math.min(1, ok / attempts - slowPenalty));
        }
        return health;
    }

    /**
     * Best source first, per kind of title, from the live check of 2026-11-30/12-01
     * (picture, start and seek speed, kept settings, episodes). Allplay frames (Alloha,
     * KinoGo) give 1080p–4K; Collaps starts fastest and keeps every setting; AnimeGo follows
     * anime seasons and dubs; Seasonvar is reliable for episodes but low-resolution. Veoveo
     * plays its own adverts and needs a press in its frame, so it is always last.
     * Providers not named here keep their registry order after the named ones.
     */
    const ORDER = Object.freeze({
        film: Object.freeze(['alloha', 'collaps', 'kinogo', 'exfs', 'hdrezka', 'officialyt', 'seasonvar', 'animego', 'rutube', 'veoveo']),
        series: Object.freeze(['alloha', 'collaps', 'kinogo', 'exfs', 'hdrezka', 'seasonvar', 'animego', 'officialyt', 'rutube', 'veoveo']),
        anime: Object.freeze(['animego', 'alloha', 'kinogo', 'collaps', 'exfs', 'seasonvar', 'hdrezka', 'officialyt', 'rutube', 'veoveo'])
    });

    function kindOf({ anime = false, film = false } = {}) {
        return anime ? 'anime' : film ? 'film' : 'series';
    }

    /** Position of a provider in the order for this kind of title; unknown ones go after. */
    function orderIndex(providerId, options = {}) {
        const index = ORDER[kindOf(options)].indexOf(String(providerId || ''));
        return index < 0 ? ORDER.film.length : index;
    }

    /** Parser ids (or objects with `id`) in the best-first order for this kind of title. */
    function orderProviders(items, options = {}) {
        return items.map((item, index) => ({ item, index, order: orderIndex(typeof item === 'string' ? item : item?.id, options) }))
            .sort((a, b) => a.order - b.order || a.index - b.index).map(entry => entry.item);
    }

    function rank(values, { anime = false, film = false, health = null } = {}) {
        const unique = [...new Set(values.filter(value => typeof value === 'string' && value && value !== TORRENT))];
        const score = value => {
            const known = health ? health[providerOf(value)] : undefined;
            return Number.isFinite(known) ? known : NEUTRAL_HEALTH;
        };
        // Veoveo stays last whatever its score. A source that keeps failing for this viewer
        // drops behind the working ones; among the rest the measured order decides, then this
        // viewer's own success rate.
        return unique.map((value, index) => ({ value, index, health: score(value),
            last: providerOf(value) === 'veoveo' ? 1 : 0,
            bad: isKnownBad(value, health) ? 1 : 0, order: orderIndex(providerOf(value), { anime, film })
        })).sort((a, b) => a.last - b.last || a.bad - b.bad || a.order - b.order || b.health - a.health || a.index - b.index)
            .map(entry => entry.value);
    }
    /** Started for this viewer too rarely to be tried first again (enough attempts, low score). */
    function isKnownBad(value, health) {
        const known = health ? health[providerOf(value)] : undefined;
        return Number.isFinite(known) && known < BAD_HEALTH;
    }
    function select(values, { room, explicit, preference, last, ...options } = {}) {
        const ordered = rank(values, options);
        // A remembered choice is a convenience, not a command: one that no longer starts
        // here (a source blocked in the viewer's country) gives way to the healthiest one.
        const remembered = [preference, last].filter(value => !isKnownBad(value, options.health));
        return [room, explicit, ...remembered].find(value => ordered.includes(value)) || ordered[0] || null;
    }
    async function read(movieId) {
        if (!movieId) return null;
        if (global.WatchPreferences) return (await global.WatchPreferences.get(movieId)).innerId || null;
        try {
            const data = await global.chrome?.storage?.local?.get([key(movieId)]);
            return typeof data?.[key(movieId)]?.innerId === 'string' ? data[key(movieId)].innerId : null;
        } catch { return null; }
    }
    async function save(movieId, value) {
        if (!movieId || typeof value !== 'string' || !value || value === TORRENT) return;
        if (global.WatchPreferences) { await global.WatchPreferences.patch(movieId, { innerId: value }); return; }
        try { await global.chrome?.storage?.local?.set({ [key(movieId)]: { innerId: value } }); } catch { /* local preference is optional */ }
    }
    function createRun(movieId, manual = false) {
        return { movieId: String(movieId), manual, attempted: new Set(), failed: new Set(), switching: false };
    }
    global.WatchSourcePolicy = Object.freeze({ rank, select, read, save, createRun, healthFromReport, providerOf, isKnownBad, BAD_HEALTH, ORDER, kindOf, orderProviders });
})(typeof window !== 'undefined' ? window : globalThis);
