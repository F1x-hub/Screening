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
            // A search the provider broke on (`searchFail`, at most one per page and
            // ten minutes) counts as a failed attempt too.
            if (entry.type !== 'resolveOk' && entry.type !== 'resolveFail' && entry.type !== 'searchFail') continue;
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

    // How long a loaded frame may take to start its film before the source is given up:
    // the provider's own p95 start time from the 7-day report, with room to spare,
    // within these bounds; the default where the report has too little.
    const START_LIMIT_DEFAULT_MS = 15000;
    const START_LIMIT_MIN_MS = 12000;
    const START_LIMIT_MAX_MS = 20000;
    const START_LIMIT_FACTOR = 1.5;
    const START_LIMIT_MIN_SAMPLES = 3;

    /** { providerId: ms } for providers with enough measured starts (exact or approximate). */
    function startLimitsFromReport(report) {
        const p95 = new Map();
        for (const entry of report?.ttff || []) {
            if (!['exact', 'approximate'].includes(entry?.quality) || !Number.isFinite(entry.p95Ms)
                || !(Number(entry.measuredCount ?? entry.count) >= START_LIMIT_MIN_SAMPLES)) continue;
            p95.set(entry.providerId, Math.max(p95.get(entry.providerId) || 0, entry.p95Ms));
        }
        const limits = {};
        for (const [providerId, value] of p95) {
            limits[providerId] = Math.round(Math.min(START_LIMIT_MAX_MS, Math.max(START_LIMIT_MIN_MS, value * START_LIMIT_FACTOR)));
        }
        return limits;
    }
    function startLimitFor(providerId, limits) {
        const known = limits ? limits[providerOf(providerId)] : undefined;
        return Number.isFinite(known) ? known : START_LIMIT_DEFAULT_MS;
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
        film: Object.freeze(['alloha', 'collaps', 'kinogo', 'exfs', 'hdrezka', 'kodik', 'vidlink', 'vidfast', 'officialyt', 'seasonvar', 'animego', 'aniliberty', 'dreamcast', 'animevost', 'rutube', 'veoveo']),
        series: Object.freeze(['alloha', 'collaps', 'kodik', 'kinogo', 'exfs', 'hdrezka', 'vidlink', 'vidfast', 'seasonvar', 'animego', 'aniliberty', 'dreamcast', 'animevost', 'officialyt', 'rutube', 'veoveo']),
        anime: Object.freeze(['aniliberty', 'dreamcast', 'kodik', 'animevost', 'animego', 'alloha', 'kinogo', 'collaps', 'exfs', 'vidlink', 'vidfast', 'seasonvar', 'hdrezka', 'officialyt', 'rutube', 'veoveo'])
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

    // A picture this much better for the same title is worth a slower start: 1080p over
    // 720p, 720p over Seasonvar's 406p. Above 1080p nothing is gained that the start pays for.
    const QUALITY_CAP = 1080;
    const QUALITY_GAIN = 1.4;
    const QUALITY_FLOOR = 700;
    function heightFor(value, quality) {
        const height = Number(quality?.[providerOf(value)]);
        return Number.isFinite(height) && height > 0 ? Math.min(height, QUALITY_CAP) : 0;
    }
    /** `a` played a clearly better picture of this title than `b`; unknown is neutral. */
    function clearlyBetter(a, b, quality) {
        const high = heightFor(a, quality);
        const low = heightFor(b, quality);
        return Boolean(high && low) && high >= QUALITY_FLOOR && high >= low * QUALITY_GAIN;
    }

    function rank(values, { anime = false, film = false, health = null, quality = null } = {}) {
        const unique = [...new Set(values.filter(value => typeof value === 'string' && value && value !== TORRENT))];
        const score = value => {
            const known = health ? health[providerOf(value)] : undefined;
            return Number.isFinite(known) ? known : NEUTRAL_HEALTH;
        };
        // Veoveo stays last whatever its score. A source that keeps failing for this viewer
        // drops behind the working ones; among the rest the measured order decides, then this
        // viewer's own success rate.
        const sorted = unique.map((value, index) => ({ value, index, health: score(value),
            last: providerOf(value) === 'veoveo' ? 1 : 0,
            bad: isKnownBad(value, health) ? 1 : 0, order: orderIndex(providerOf(value), { anime, film })
        })).sort((a, b) => a.last - b.last || a.bad - b.bad || a.order - b.order || b.health - a.health || a.index - b.index);
        // A source that played a clearly better picture of this title moves just ahead of the
        // first worse one before it, within the same group: never past a known-bad source's
        // place or Veoveo's, and a source of unknown picture keeps its place.
        if (quality) {
            for (let i = 1; i < sorted.length; i += 1) {
                const entry = sorted[i];
                if (entry.last || entry.bad || !heightFor(entry.value, quality)) continue;
                const target = sorted.findIndex((other, j) => j < i && !other.last && !other.bad
                    && clearlyBetter(entry.value, other.value, quality));
                if (target >= 0) sorted.splice(target, 0, ...sorted.splice(i, 1));
            }
        }
        return sorted.map(entry => entry.value);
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
        // The automatic last source also gives way to one that played a clearly better
        // picture of this title; the viewer's own pick (`preference`) does not.
        const outclassed = value => ordered.some(other => other !== value && !isKnownBad(other, options.health)
            && clearlyBetter(other, value, options.quality));
        const remembered = [preference, last].filter(value => !isKnownBad(value, options.health)
            && (value !== last || value === preference || !outclassed(value)));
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
        // pendingFailure: a failure reported while the run was switching, handled once
        // the switch has settled.
        return { movieId: String(movieId), manual, attempted: new Set(), failed: new Set(), switching: false, pendingFailure: null };
    }
    global.WatchSourcePolicy = Object.freeze({ rank, select, clearlyBetter, read, save, createRun, healthFromReport, providerOf, isKnownBad, BAD_HEALTH, ORDER, kindOf, orderProviders,
        startLimitsFromReport, startLimitFor, START_LIMIT_DEFAULT_MS, START_LIMIT_MIN_MS, START_LIMIT_MAX_MS });
})(typeof window !== 'undefined' ? window : globalThis);
