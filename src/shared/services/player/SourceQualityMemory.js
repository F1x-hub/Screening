/**
 * SourceQualityMemory - the picture each source really played for a title, kept on this
 * computer only (`chrome.storage.local`, key `sourceQualityV1`).
 *
 * One entry per title (Kinopoisk ID; a series is one title) and provider: the highest
 * height seen after at least SETTLE_MS of real playback. Wide films count by width, so
 * 1920x800 is 1080. Entries expire 30 days after their last write and at most 200 are
 * kept, newest first. `WatchSourcePolicy.rank()` reads `forMovie()` to put a source with
 * a clearly better picture for this title ahead of a worse one.
 */
(function(global) {
    'use strict';

    const STORAGE_KEY = 'sourceQualityV1';
    const MAX_ENTRIES = 200;
    const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
    // Rewriting the same height refreshes its age at most once a day.
    const REFRESH_MS = 24 * 60 * 60 * 1000;
    // Adaptive players start low; the height after a while of plain watching is the one kept.
    const SETTLE_MS = 20_000;
    const MIN_HEIGHT = 100;
    const MAX_HEIGHT = 4320;
    const STANDARD_HEIGHTS = [144, 240, 360, 480, 540, 720, 1080, 1440, 2160, 4320];
    const SNAP_TOLERANCE = 12;
    const PROVIDER_PATTERN = /^[a-z0-9_-]{2,32}$/;

    const storage = () => global.chrome?.storage?.local || null;
    const validMovie = movieId => /^[A-Za-z0-9_-]{1,40}$/.test(String(movieId ?? ''));
    const validProvider = providerId => typeof providerId === 'string' && PROVIDER_PATTERN.test(providerId) && providerId !== 'torrent';
    const entryKey = (movieId, providerId) => `${movieId}|${providerId}`;

    /** A plausible picture height snapped to standard video rungs (e.g. 2161 -> 2160, 1072 -> 1080), or 0. */
    function normalizeHeight(value) {
        const height = Math.round(Number(value));
        if (!Number.isFinite(height) || height < MIN_HEIGHT || height > MAX_HEIGHT) return 0;
        const snapped = STANDARD_HEIGHTS.find(rung => Math.abs(height - rung) <= SNAP_TOLERANCE);
        return snapped ?? height;
    }

    /** The rung a video plays, by height or, for a wide film, by width (3840x1606 is 2160). */
    function heightOf(video) {
        const height = Number(video?.videoHeight) || 0;
        const width = Number(video?.videoWidth) || 0;
        return normalizeHeight(Math.max(height, Math.round(width * 9 / 16)));
    }

    async function readAll() {
        try {
            const data = await storage()?.get([STORAGE_KEY]);
            const map = data?.[STORAGE_KEY];
            return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
        } catch { return {}; }
    }

    function prune(map, now) {
        const fresh = Object.entries(map)
            .filter(([, entry]) => normalizeHeight(entry?.h) && Number.isFinite(entry?.at) && now - entry.at <= MAX_AGE_MS)
            .sort((a, b) => b[1].at - a[1].at)
            .slice(0, MAX_ENTRIES);
        return Object.fromEntries(fresh);
    }

    // Writes of one page go one after another, so two reports never drop each other.
    let queue = Promise.resolve();

    /**
     * Remember a height that really played. Keeps the highest one seen while the entry is
     * fresh; resolves to the stored height, or 0 when the input was refused.
     */
    function record(movieId, providerId, value, now = Date.now()) {
        const height = normalizeHeight(value);
        if (!validMovie(movieId) || !validProvider(providerId) || !height || !storage()) return Promise.resolve(0);
        const run = queue.then(async () => {
            const map = await readAll();
            const key = entryKey(String(movieId), providerId);
            const previous = map[key];
            const fresh = normalizeHeight(previous?.h) && Number.isFinite(previous?.at) && now - previous.at <= MAX_AGE_MS;
            const kept = fresh ? Math.max(previous.h, height) : height;
            if (fresh && kept === previous.h && now - previous.at < REFRESH_MS) return kept;
            map[key] = { h: kept, at: now };
            try { await storage().set({ [STORAGE_KEY]: prune(map, now) }); } catch { /* The hint is optional. */ }
            return kept;
        });
        queue = run.catch(() => 0);
        return run;
    }

    /** Known heights for one title: `{ providerId: height }`. */
    async function forMovie(movieId, now = Date.now()) {
        if (!validMovie(movieId)) return {};
        const prefix = `${movieId}|`;
        const result = {};
        for (const [key, entry] of Object.entries(await readAll())) {
            if (!key.startsWith(prefix)) continue;
            const height = normalizeHeight(entry?.h);
            if (height && Number.isFinite(entry?.at) && now - entry.at <= MAX_AGE_MS) result[key.slice(prefix.length)] = height;
        }
        return result;
    }

    /**
     * Watch one extension-owned video and call `onHeight(height)` with each new highest
     * height after SETTLE_MS of real playback (paused, seeking and hidden time do not count).
     * @returns {() => void} stop watching
     */
    function watchVideo(video, onHeight, { isCurrent = () => true } = {}) {
        if (!video?.addEventListener || typeof onHeight !== 'function') return () => {};
        let played = 0;
        let lastTime = null;
        let best = 0;
        const onTime = () => {
            if (!isCurrent()) return;
            const time = Number(video.currentTime) || 0;
            const step = lastTime === null ? 0 : time - lastTime;
            lastTime = time;
            if (video.paused || video.seeking || global.document?.hidden || step <= 0 || step > 2) return;
            played += step * 1000;
            if (played < SETTLE_MS) return;
            const height = heightOf(video);
            if (height <= best) return;
            best = height;
            try { onHeight(height); } catch { /* The hint is optional. */ }
        };
        const onSeek = () => { lastTime = null; };
        video.addEventListener('timeupdate', onTime);
        video.addEventListener('seeking', onSeek);
        return () => {
            video.removeEventListener('timeupdate', onTime);
            video.removeEventListener('seeking', onSeek);
        };
    }

    global.SourceQualityMemory = Object.freeze({
        STORAGE_KEY, MAX_ENTRIES, MAX_AGE_MS, SETTLE_MS,
        normalizeHeight, heightOf, record, forMovie, watchVideo
    });
})(typeof window !== 'undefined' ? window : globalThis);
