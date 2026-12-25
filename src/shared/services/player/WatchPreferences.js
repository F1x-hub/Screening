(function (global) {
    'use strict';
    const PROVIDERS = new Set(['animego', 'aniliberty', 'dreamcast', 'animevost', 'vidlink', 'vidfast', 'seasonvar', 'exfs', 'kinogo', 'rutube', 'officialyt', 'collaps', 'alloha', 'veoveo', 'kodik']);
    const queues = new Map();

    function storageKey(movieId) {
        if (typeof movieId !== 'string' && !Number.isSafeInteger(movieId)) return null;
        const id = String(movieId);
        return /^[1-9]\d{0,15}$/.test(id) ? `watchPrefs_${id}` : null;
    }

    function providerFields(value) {
        const clean = {};
        if (!value || typeof value !== 'object') return clean;
        if ((typeof value.translationId === 'string' || Number.isSafeInteger(value.translationId))
            && /^[a-zA-Z0-9_-]{1,80}$/.test(String(value.translationId))) clean.translationId = String(value.translationId);
        if (Number.isInteger(value.qualityHeight) && value.qualityHeight >= 0 && value.qualityHeight <= 8640) clean.qualityHeight = value.qualityHeight;
        // Set only by the viewer's own choice, never by what a source started with.
        if (value.qualityChosen === true) clean.qualityChosen = true;
        return clean;
    }

    /** 1× is what a title plays at anyway: only another speed is kept. */
    const isKeptRate = value => Number.isFinite(value) && value >= .25 && value <= 4 && value !== 1;

    function normalize(value) {
        const clean = {};
        if (!value || typeof value !== 'object') return clean;
        // Legacy source IDs may be URLs. They are retained only in their existing field.
        if (typeof value.innerId === 'string' && value.innerId.length > 0 && value.innerId.length <= 4096) clean.innerId = value.innerId;
        // «Запомнить выбор» turned off for the title: stored only when off.
        if (value.rememberOff === true) clean.rememberOff = true;
        if (isKeptRate(value.rate)) clean.rate = value.rate;
        if (value.providers && typeof value.providers === 'object') {
            for (const id of PROVIDERS) {
                if (!Object.hasOwn(value.providers, id)) continue;
                const fields = providerFields(value.providers[id]);
                if (Object.keys(fields).length) (clean.providers ||= {})[id] = fields;
            }
        }
        return clean;
    }

    function create({ storage = global.chrome?.storage?.local, locks = global.navigator?.locks } = {}) {
        const memory = new Map();
        const dirty = new Set();
        const copy = value => JSON.parse(JSON.stringify(value));
        function remember(key, value) {
            memory.delete(key);
            memory.set(key, value);
            while (memory.size > 128) {
                const oldest = memory.keys().next().value;
                memory.delete(oldest);
                dirty.delete(oldest);
            }
        }
        async function read(key) {
            if (dirty.has(key)) return copy(memory.get(key) || {});
            try {
                const data = await storage?.get([key]);
                if (data && Object.hasOwn(data, key)) {
                    const clean = normalize(data[key]);
                    remember(key, clean);
                    return clean;
                }
            } catch { /* Optional storage degrades to the local in-memory copy. */ }
            return copy(memory.get(key) || {});
        }
        function serial(key, task) {
            const previous = queues.get(key) || Promise.resolve();
            const next = previous.catch(() => {}).then(() => locks?.request
                ? locks.request(`movie-watch-preferences:${key}`, task) : task());
            queues.set(key, next);
            next.finally(() => { if (queues.get(key) === next) queues.delete(key); }).catch(() => {});
            return next;
        }
        /**
         * The title's preferences. With «Запомнить выбор» off for the title, the source, the speed
         * and the per-provider choices (dub, quality) are left out, so nothing presses them again;
         * they stay stored and come back when it is turned on.
         */
        async function get(movieId) {
            const key = storageKey(movieId);
            if (!key) return {};
            const value = await serial(key, () => read(key));
            return value.rememberOff ? { rememberOff: true } : value;
        }
        async function patch(movieId, delta) {
            const key = storageKey(movieId);
            if (!key || !delta || typeof delta !== 'object') return {};
            return serial(key, async () => {
                const current = await read(key);
                if (delta.remember === false) current.rememberOff = true;
                else if (delta.remember === true) delete current.rememberOff;
                // While off, a new choice is not written (removing an old one still is).
                if (Object.hasOwn(delta, 'innerId')) {
                    if (delta.innerId === null) delete current.innerId;
                    else if (!current.rememberOff && typeof delta.innerId === 'string'
                        && delta.innerId.length > 0 && delta.innerId.length <= 4096) current.innerId = delta.innerId;
                }
                if (Object.hasOwn(delta, 'rate')) {
                    if (delta.rate === 1 || delta.rate === null) delete current.rate;
                    else if (!current.rememberOff && isKeptRate(delta.rate)) current.rate = delta.rate;
                }
                if (delta.providers && typeof delta.providers === 'object') {
                    for (const id of PROVIDERS) {
                        if (!Object.hasOwn(delta.providers, id)) continue;
                        const value = delta.providers[id];
                        if (value === null) { if (current.providers) delete current.providers[id]; continue; }
                        if (current.rememberOff) continue;
                        const merged = { ...(current.providers?.[id] || {}), ...providerFields(value) };
                        if (value && typeof value === 'object') {
                            if (value.translationId === null) delete merged.translationId;
                            if (value.qualityHeight === null) delete merged.qualityHeight;
                            if (value.qualityChosen === null) delete merged.qualityChosen;
                        }
                        if (Object.keys(merged).length) (current.providers ||= {})[id] = merged;
                        else if (current.providers) delete current.providers[id];
                    }
                }
                if (current.providers && Object.keys(current.providers).length === 0) delete current.providers;
                remember(key, current);
                try {
                    await storage?.set({ [key]: current });
                    dirty.delete(key);
                } catch { dirty.add(key); }
                return copy(current);
            });
        }
        /** Whether the title keeps the viewer's source, speed, dub and quality (true unless turned off). */
        async function remembers(movieId) {
            const key = storageKey(movieId);
            return key ? !(await serial(key, () => read(key))).rememberOff : true;
        }
        return Object.freeze({ get, patch, remembers });
    }
    const api = Object.freeze({ ...create(), create });
    global.WatchPreferences = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
