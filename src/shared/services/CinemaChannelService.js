/**
 * CinemaChannelService - the shared «Эфир» channel.
 *
 * The channel is a single Firestore document (`settings/cinemaChannel`) that only
 * admins may write. It never carries video: it only says WHAT is on air and WHEN
 * the broadcast started. Every viewer computes the current position locally and
 * loads the media itself (YouTube embed or the regular movie player), so the
 * broadcast costs one document read per viewer and no video bandwidth.
 *
 *   {
 *     mode: 'off' | 'youtube' | 'movie',
 *     title: string,
 *     youtube: { videoId: string, live: boolean } | null,
 *     movie: { kinopoiskId: number, durationSec: number, durationMeasured?: boolean, posterUrl?: string,
 *              pausedAtSec?: number | null, mediaType?: 'tv-series',
 *              seasonNumber?: number, episodeNumber?: number, episodeTitle?: string,
 *              tmdbId?: number } | null,
 *     startedAt: Timestamp,          // broadcast start (server time)
 *     updatedAt: Timestamp,
 *     updatedBy: string              // admin uid
 *   }
 *
 * Scheduled documents additionally store a fixed `endsAt`; their `startedAt`
 * remains the grid start while optional `playbackStartedAt` carries seeks/resumes.
 * Occupancy changes commit with `settings/cinemaScheduleState.revision`.
 */
(function () {
    const COLLECTION = 'settings';
    const SCHEDULE_COLLECTION = 'cinemaSchedule';
    const DOC_ID = 'cinemaChannel';
    const SCHEDULE_STATE_ID = 'cinemaScheduleState';
    const SCHEDULE_LIMIT = 500;
    const SCHEDULE_FALLBACK_SEC = 4 * 3600;
    const MODES = ['off', 'youtube', 'movie'];
    const MAX_TITLE = 120;
    const MAX_EPISODE_TITLE = 200;
    // A player-reported movie length is trusted only near the catalogue length.
    const MEASURED_MIN_RATIO = 0.6;
    const MEASURED_MAX_RATIO = 1.5;
    const MEASURED_MAX_SEC = 6 * 3600;

    function readPause(value) {
        const sec = Number(value);
        return value !== null && value !== undefined && Number.isFinite(sec) && sec >= 0 ? sec : null;
    }

    // ---- Shared clock ---------------------------------------------------------
    // Viewers' computer clocks can be minutes apart; positions are computed against
    // Google's server time (HTTP Date of a tiny request) so everyone sees one moment.
    let clockOffsetMs = 0;
    let clockPromise = null;

    function now() {
        return Date.now() + clockOffsetMs;
    }

    async function sampleServerClock(url) {
        const sentAt = Date.now();
        const response = await fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit' });
        const receivedAt = Date.now();
        const serverMs = Date.parse(response.headers.get('date') || '');
        if (!Number.isFinite(serverMs)) throw new Error('NO_DATE_HEADER');
        const rtt = receivedAt - sentAt;
        // The Date header has 1s resolution: aim at the middle of that second.
        return { offset: serverMs + 500 - (sentAt + rtt / 2), rtt };
    }

    function syncClock() {
        if (clockPromise) return clockPromise;
        clockPromise = (async () => {
            const samples = [];
            for (let i = 0; i < 3; i += 1) {
                try { samples.push(await sampleServerClock('https://firestore.googleapis.com/')); } catch { /* offline */ }
            }
            if (!samples.length) return clockOffsetMs;
            samples.sort((a, b) => a.rtt - b.rtt);
            const best = samples[0].offset;
            // Ignore sub-second noise; only correct clocks that are really off.
            clockOffsetMs = Math.abs(best) > 1000 ? Math.round(best) : 0;
            return clockOffsetMs;
        })();
        return clockPromise;
    }

    /** Converts a server-time instant to this computer's clock (for players that use Date.now()). */
    function toLocalMs(serverMs) {
        return serverMs - clockOffsetMs;
    }

    function safeImageUrl(value) {
        const url = String(value || '').trim();
        return /^https:\/\/[^\s"'<>]{1,500}$/.test(url) ? url : '';
    }

    function toMillis(value) {
        if (!value) return NaN;
        if (typeof value.toMillis === 'function') return value.toMillis();
        if (value instanceof Date) return value.getTime();
        if (typeof value === 'number') return value;
        if (typeof value.seconds === 'number') return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : NaN;
    }

    function readDuration(value) {
        const sec = Number(value);
        return Number.isFinite(sec) && sec > 0 ? Math.round(sec) : 0;
    }

    /** Episode metadata is optional, but a declared episode is always complete. */
    function readEpisodeFields(source, { input = false } = {}) {
        const fields = {};
        const integer = (value, minimum) => {
            if (input && typeof value === 'string' && /^\d+$/.test(value.trim())) value = Number(value.trim());
            return Number.isSafeInteger(value) && value >= minimum ? value : null;
        };
        if (source.tmdbId !== undefined) {
            const tmdbId = integer(source.tmdbId, 1);
            if (tmdbId === null) throw cinemaError('episode', 'Укажите корректный TMDB ID');
            fields.tmdbId = tmdbId;
        }
        const hasEpisode = ['seasonNumber', 'episodeNumber', 'episodeTitle'].some(key => source[key] !== undefined);
        if (source.mediaType === undefined) {
            if (hasEpisode) throw cinemaError('episode', 'Для серии укажите тип сериала, сезон и номер серии');
            return fields;
        }
        if (source.mediaType !== 'tv-series') throw cinemaError('episode', 'Неизвестный тип передачи');
        const seasonNumber = integer(source.seasonNumber, 0);
        const episodeNumber = integer(source.episodeNumber, 1);
        if (seasonNumber === null || episodeNumber === null) throw cinemaError('episode', 'Укажите корректные сезон и номер серии');
        Object.assign(fields, { mediaType: 'tv-series', seasonNumber, episodeNumber });
        if (source.episodeTitle !== undefined) {
            if (typeof source.episodeTitle !== 'string' || source.episodeTitle.length > MAX_EPISODE_TITLE) {
                throw cinemaError('episode', 'Название серии должно содержать не больше 200 символов');
            }
            fields.episodeTitle = source.episodeTitle.trim();
        }
        return fields;
    }

    /**
     * Normalizes a raw document into a safe channel object (or an «off» channel).
     * `meta.docPath` says where the item lives: the manual channel or a schedule entry.
     */
    function normalizeChannel(raw, meta = {}) {
        const docPath = meta.docPath || `${COLLECTION}/${DOC_ID}`;
        const startedAtMs = toMillis(raw?.startedAt);
        const endsAtMs = toMillis(raw?.endsAt);
        const scheduled = meta.scheduled === true;
        const base = {
            id: meta.id || DOC_ID, docPath, scheduled,
            endsAtMs: scheduled ? endsAtMs : NaN,
            playbackStartedAtMs: scheduled ? toMillis(raw?.playbackStartedAt) : NaN,
            explicitEnd: scheduled && Number.isFinite(endsAtMs) && endsAtMs > startedAtMs,
            updatedAtMs: toMillis(raw?.updatedAt),
            // Keep nanoseconds for optimistic edits made within the same millisecond.
            updatedAtVersion: timestampVersion(raw?.updatedAt)
        };
        // «Off» keeps its timestamp: stopping is itself an event on the timeline.
        const off = { ...base, mode: 'off', title: '', youtube: null, movie: null, startedAtMs: raw?.mode === 'off' ? toMillis(raw.startedAt) : NaN };
        if (!raw || typeof raw !== 'object' || !MODES.includes(raw.mode)) return off;
        const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, MAX_TITLE) : '';

        if (raw.mode === 'youtube') {
            const videoId = String(raw.youtube?.videoId || '');
            if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return off;
            const live = raw.youtube?.live === true;
            return {
                ...base,
                mode: 'youtube',
                title,
                youtube: { videoId, live, durationSec: readDuration(raw.youtube?.durationSec), pausedAtSec: live ? null : readPause(raw.youtube?.pausedAtSec) },
                movie: null,
                startedAtMs
            };
        }
        if (raw.mode === 'movie') {
            const kinopoiskId = Number(raw.movie?.kinopoiskId);
            if (!Number.isSafeInteger(kinopoiskId) || kinopoiskId <= 0) return off;
            const durationSec = Number(raw.movie?.durationSec);
            let episodeFields;
            try { episodeFields = readEpisodeFields(raw.movie); } catch { return off; }
            return {
                ...base,
                mode: 'movie',
                title,
                youtube: null,
                movie: {
                    kinopoiskId,
                    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0,
                    // The player's real length was already checked for this show.
                    ...(raw.movie?.durationMeasured === true ? { durationMeasured: true } : {}),
                    posterUrl: safeImageUrl(raw.movie?.posterUrl),
                    pausedAtSec: readPause(raw.movie?.pausedAtSec),
                    ...episodeFields
                },
                startedAtMs
            };
        }
        return off;
    }

    /**
     * Where the broadcast is right now.
     * @returns {{ state: 'off'|'live'|'paused'|'upcoming'|'ended', offsetSec: number }}
     */
    function computePosition(channel, nowMs = now()) {
        if (!channel || channel.mode === 'off') return { state: 'off', offsetSec: 0 };
        const media = channel[channel.mode];
        if (channel.scheduled && channel.explicitEnd) {
            if (nowMs < channel.startedAtMs) return { state: 'upcoming', offsetSec: Math.ceil((channel.startedAtMs - nowMs) / 1000) };
            // A paused show holds its slot: resuming extends the end by the pause.
            if (nowMs >= channel.endsAtMs && !Number.isFinite(media?.pausedAtSec)) return { state: 'ended', offsetSec: media?.durationSec || 0 };
        }
        const anchorMs = channel.scheduled && Number.isFinite(channel.playbackStartedAtMs)
            ? channel.playbackStartedAtMs : channel.startedAtMs;
        // A live YouTube stream is always «now»: there is nothing to seek to.
        if (channel.mode === 'youtube' && channel.youtube?.live) {
            // A scheduled stream still has a start (and an optional end) on the timeline.
            if (Number.isFinite(channel.startedAtMs) && nowMs < channel.startedAtMs) {
                return { state: 'upcoming', offsetSec: Math.ceil((channel.startedAtMs - nowMs) / 1000) };
            }
            const runFor = media?.durationSec || 0;
            if (runFor > 0 && Number.isFinite(channel.startedAtMs) && nowMs - channel.startedAtMs >= runFor * 1000) {
                return { state: 'ended', offsetSec: 0 };
            }
            return { state: 'live', offsetSec: 0 };
        }
        if (Number.isFinite(media?.pausedAtSec)) {
            return { state: 'paused', offsetSec: Math.floor(media.pausedAtSec) };
        }
        if (!Number.isFinite(anchorMs)) return { state: 'live', offsetSec: 0 };

        const elapsed = Math.floor((nowMs - anchorMs) / 1000);
        if (elapsed < 0) return { state: 'upcoming', offsetSec: -elapsed };
        const duration = media?.durationSec || 0;
        if (duration > 0 && elapsed >= duration && lengthIsExact(channel)) return { state: 'ended', offsetSec: duration };
        return { state: 'live', offsetSec: elapsed };
    }

    /**
     * Whether the stored source length is the real file length. A catalogue
     * runtime (a film or an episode no player has measured) often differs from
     * the file, so inside a fixed slot it never ends the show early: the slot
     * end does, or the player's own end of media (BROADCAST_ENDED).
     */
    function lengthIsExact(channel) {
        return channel?.mode !== 'movie' || channel.movie?.durationMeasured === true
            || !(channel.scheduled && channel.explicitEnd);
    }

    /** The furthest position the timeline accepts (pause/seek are kept 5 s before it). */
    function playableSec(channel) {
        const duration = channel?.[channel?.mode]?.durationSec || 0;
        if (lengthIsExact(channel)) return duration;
        const anchorMs = Number.isFinite(channel.playbackStartedAtMs) ? channel.playbackStartedAtMs : channel.startedAtMs;
        // The slot length from the playback clock; resume and seek keep it constant.
        const slotSec = Number.isFinite(channel.endsAtMs) && Number.isFinite(anchorMs) ? Math.floor((channel.endsAtMs - anchorMs) / 1000) : 0;
        return Math.max(duration, slotSec);
    }

    /**
     * Where a scheduled show sits on the programme while it is on air: from the
     * moment its playback clock started (moved by seeks; a paused show waits)
     * to its end. The now-line then marks the film's own position. Not on air,
     * a live stream, or a manual show: its fixed slot.
     */
    function playbackBounds(item, nowMs = now()) {
        const bounds = getScheduleBounds(item);
        if (!item?.scheduled || (item.mode === 'youtube' && item.youtube?.live) || !(nowMs >= item.startedAtMs)) return bounds;
        const position = computePosition(item, nowMs);
        if (!['live', 'paused'].includes(position.state)) return bounds;
        const pausedAt = item[item.mode]?.pausedAtSec;
        const anchorMs = Number.isFinite(pausedAt) ? nowMs - pausedAt * 1000
            : Number.isFinite(item.playbackStartedAtMs) ? item.playbackStartedAtMs : item.startedAtMs;
        if (Number.isFinite(pausedAt)) return { ...bounds, startMs: anchorMs, endMs: shiftedEnd(item, anchorMs) };
        const duration = item[item.mode]?.durationSec || 0;
        return { ...bounds, startMs: anchorMs, endMs: item.explicitEnd ? item.endsAtMs : duration ? anchorMs + duration * 1000 : bounds.endMs };
    }

    /** Builds the Firestore payload an admin writes. Throws a readable error on bad input. */
    function buildChannelPayload({ mode, title = '', youtubeUrl = '', youtubeLive = false, kinopoiskId = '', durationMin = '', posterUrl = '',
        mediaType, seasonNumber, episodeNumber, episodeTitle, tmdbId } = {}) {
        if (!MODES.includes(mode)) throw new Error('Неизвестный режим эфира');
        const cleanTitle = String(title || '').trim().slice(0, MAX_TITLE);
        if (mode === 'off') return { mode: 'off', title: cleanTitle, youtube: null, movie: null };

        if (mode === 'youtube') {
            const info = typeof Utils !== 'undefined' && Utils.extractYouTubeVideoInfo
                ? Utils.extractYouTubeVideoInfo(String(youtubeUrl || '').trim())
                : null;
            if (!info?.id) throw new Error('Укажите ссылку на видео или трансляцию YouTube');
            const ytMinutes = Number(String(durationMin || '').replace(',', '.'));
            if (ytMinutes * 60 > 2147483647) throw cinemaError('bounds', 'Укажите допустимую длительность видео');
            return {
                mode: 'youtube',
                title: cleanTitle,
                youtube: {
                    videoId: info.id,
                    live: youtubeLive === true,
                    durationSec: Number.isFinite(ytMinutes) && ytMinutes > 0 ? Math.round(ytMinutes * 60) : 0,
                    pausedAtSec: null
                },
                movie: null
            };
        }

        const id = Number(String(kinopoiskId || '').trim());
        if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Укажите Kinopoisk ID фильма');
        const minutes = Number(String(durationMin || '').replace(',', '.'));
        if (minutes * 60 > 2147483647) throw cinemaError('bounds', 'Укажите допустимую длительность фильма');
        const episodeFields = readEpisodeFields({ mediaType, seasonNumber, episodeNumber, episodeTitle, tmdbId }, { input: true });
        return {
            mode: 'movie',
            title: cleanTitle,
            youtube: null,
            movie: {
                kinopoiskId: id,
                durationSec: Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes * 60) : 0,
                posterUrl: safeImageUrl(posterUrl),
                // A new broadcast must not inherit the previous one's pause (writes merge).
                pausedAtSec: null,
                ...episodeFields
            }
        };
    }

    /** Cover image for a channel: YouTube thumbnail or the stored movie poster. */
    function coverUrl(channel) {
        if (channel?.mode === 'youtube') return `https://i.ytimg.com/vi/${encodeURIComponent(channel.youtube.videoId)}/hqdefault.jpg`;
        if (channel?.mode === 'movie') return channel.movie.posterUrl || '';
        return '';
    }

    function timestampVersion(value) {
        if (value && typeof value.seconds === 'number') return `${value.seconds}:${value.nanoseconds || 0}`;
        const ms = toMillis(value);
        return Number.isFinite(ms) ? String(ms) : '';
    }

    /** Fixed slot bounds. Legacy lengths are display/overlap estimates, not new playback limits. */
    function getScheduleBounds(item) {
        const startMs = item?.startedAtMs;
        const explicitEnd = item?.scheduled === true && item.explicitEnd === true
            && Number.isFinite(item.endsAtMs) && item.endsAtMs > startMs;
        const duration = item?.[item?.mode]?.durationSec || (item?.scheduled ? SCHEDULE_FALLBACK_SEC : 0);
        return { startMs, endMs: explicitEnd ? item.endsAtMs : (duration ? startMs + duration * 1000 : Infinity), explicitEnd };
    }

    /**
     * New fixed end after a scheduled show's playback clock moves to `anchorMs`:
     * the slot keeps the same margin after the media and never ends before it
     * starts. Later shows move together when this end would overlap them.
     */
    function shiftedEnd(item, anchorMs) {
        const previousAnchor = Number.isFinite(item.playbackStartedAtMs) ? item.playbackStartedAtMs : item.startedAtMs;
        const previousEnd = item.explicitEnd ? item.endsAtMs
            : previousAnchor + (item[item.mode]?.durationSec || SCHEDULE_FALLBACK_SEC) * 1000;
        const endMs = previousEnd + (anchorMs - previousAnchor);
        const duration = item[item.mode]?.durationSec || 0;
        // Old capped reservations may already be shorter than the source.
        return Math.round(Math.max(endMs, item.startedAtMs + 1000, duration > 0 ? anchorMs + duration * 1000 : 0));
    }

    function followingShifts(item, endMs, items) {
        const shifts = [];
        let occupiedUntil = endMs;
        const following = items.filter(other => other.id !== item.id && other.mode !== 'off'
            && other.startedAtMs > item.startedAtMs).sort((a, b) => a.startedAtMs - b.startedAtMs);
        for (const other of following) {
            const bounds = getScheduleBounds(other);
            if (bounds.startMs >= occupiedUntil) break;
            const delta = occupiedUntil - bounds.startMs;
            shifts.push({ item: other, delta });
            occupiedUntil = bounds.endMs + delta;
        }
        return shifts;
    }

    /** Read-only preview until resume commits the postponed programme. */
    function projectPausedSchedule(items, channel, nowMs = now()) {
        const pausedAt = channel?.[channel?.mode]?.pausedAtSec;
        if (!channel?.scheduled || !Number.isFinite(pausedAt) || nowMs < channel.startedAtMs) return items;
        const endMs = shiftedEnd(channel, nowMs - pausedAt * 1000);
        const shifts = new Map(followingShifts(channel, endMs, items).map(shift => [shift.item.id, shift.delta]));
        return items.map(item => {
            // The preview also carries the playback clock resume would set.
            if (item.docPath === channel.docPath) return { ...item, endsAtMs: endMs, explicitEnd: true, playbackStartedAtMs: nowMs - pausedAt * 1000 };
            const delta = shifts.get(item.id);
            if (!delta) return item;
            return { ...item, startedAtMs: item.startedAtMs + delta,
                endsAtMs: item.endsAtMs + delta,
                playbackStartedAtMs: (Number.isFinite(item.playbackStartedAtMs) ? item.playbackStartedAtMs : item.startedAtMs) + delta };
        });
    }

    /**
     * The movie length a show should use after its player reported `reportedSec`,
     * or null when the report must be ignored: the show was already checked, or
     * the number does not look like this film (a short advert, a wrong file).
     * The catalogue length is only ever extended, never shortened.
     */
    function measuredMovieDuration(media, reportedSec) {
        const sec = readDuration(reportedSec);
        if (!media || media.durationMeasured === true || !sec) return null;
        const planned = media.durationSec || 0;
        const plausible = planned > 0
            ? sec >= Math.max(60, planned * MEASURED_MIN_RATIO) && sec <= planned * MEASURED_MAX_RATIO
            : sec >= 60 && sec <= MEASURED_MAX_SEC;
        return plausible ? Math.max(planned, sec) : null;
    }

    function nextScheduled(items = [], nowMs = now()) {
        return items.filter(item => item && item.mode !== 'off' && Number.isFinite(item.startedAtMs) && item.startedAtMs > nowMs)
            .sort((a, b) => a.startedAtMs - b.startedAtMs || String(a.id).localeCompare(String(b.id)))[0] || null;
    }

    function cinemaError(code, message) {
        return Object.assign(new Error(message), { code: `cinema/${code}` });
    }

    function validateBounds(startDate, endDate) {
        const startMs = startDate instanceof Date ? startDate.getTime() : NaN;
        const endMs = endDate instanceof Date ? endDate.getTime() : NaN;
        if (!Number.isFinite(startMs)) throw cinemaError('bounds', 'Укажите дату и время начала');
        if (!Number.isFinite(endMs) || endMs <= startMs) throw cinemaError('bounds', 'Время окончания должно быть позже начала');
        return { startMs, endMs };
    }

    function sameMedia(a, b) {
        return a.mode === b.mode && (a.mode === 'movie'
            ? a.movie?.kinopoiskId === b.movie?.kinopoiskId
                && a.movie?.mediaType === b.movie?.mediaType
                && a.movie?.seasonNumber === b.movie?.seasonNumber
                && a.movie?.episodeNumber === b.movie?.episodeNumber
            : a.youtube?.videoId === b.youtube?.videoId && a.youtube?.live === b.youtube?.live);
    }

    function checkOverlap(candidate, items, excludeId) {
        const { startMs, endMs } = getScheduleBounds(candidate);
        if (items.some(item => {
            if (item.id === excludeId || item.mode === 'off') return false;
            const other = getScheduleBounds(item);
            return startMs < other.endMs && endMs > other.startMs;
        })) throw cinemaError('overlap', 'Это время пересекается с другим показом. Выберите свободный промежуток.');
    }

    /**
     * Picks what the live page shows from the manual channel plus the schedule.
     * The most recently started item wins (a later start supersedes earlier ones,
     * a manual «stop» is an item too). With nothing on air, the next upcoming
     * scheduled item is returned so viewers see its countdown.
     */
    function resolveChannel(manual, scheduleItems = [], nowMs = now()) {
        const items = [manual, ...scheduleItems].filter(item => item && Number.isFinite(item.startedAtMs));
        // A pause postpones the programme until resume can move its boundaries
        // atomically. A later manual start/stop still deliberately overrides it.
        const manualStart = Number.isFinite(manual?.startedAtMs) && manual.startedAtMs <= nowMs ? manual.startedAtMs : -Infinity;
        const held = scheduleItems.filter(item => item.mode !== 'off' && item.startedAtMs <= nowMs
            && item.startedAtMs > manualStart && Number.isFinite(item[item.mode]?.pausedAtSec))
            .sort((a, b) => a.startedAtMs - b.startedAtMs)[0];
        if (held) return held;
        const started = items.filter(item => item.startedAtMs <= nowMs).sort((a, b) => b.startedAtMs - a.startedAtMs);
        const latest = started[0];
        if (latest && latest.mode !== 'off') {
            // Media may finish before the allotted slot. Keep its reservation until
            // the fixed end; the live page shows standby instead of advancing early.
            if (latest.scheduled && latest.explicitEnd && nowMs < latest.endsAtMs) return latest;
            const position = computePosition(latest, nowMs);
            const media = latest[latest.mode];
            const capped = latest.scheduled && !media?.durationSec && !Number.isFinite(media?.pausedAtSec)
                && nowMs - latest.startedAtMs > SCHEDULE_FALLBACK_SEC * 1000;
            if (position.state !== 'ended' && !capped) return latest;
        }
        const upcoming = nextScheduled(scheduleItems, nowMs);
        if (upcoming) return upcoming;
        if (latest && latest.mode !== 'off') return latest; // shows «Показ завершился»
        return normalizeChannel(null);
    }

    function formatClock(totalSec) {
        const sec = Math.max(0, Math.floor(totalSec || 0));
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        const pad = n => String(n).padStart(2, '0');
        return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
    }

    class CinemaChannelService {
        constructor(firebaseManager) {
            this.firebaseManager = firebaseManager;
        }

        get ref() {
            return this.firebaseManager.db.collection(COLLECTION).doc(DOC_ID);
        }

        get scheduleRef() {
            return this.firebaseManager.db.collection(SCHEDULE_COLLECTION);
        }

        get scheduleStateRef() {
            return this.firebaseManager.db.collection(COLLECTION).doc(SCHEDULE_STATE_ID);
        }

        writeStamp() {
            return { updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: this.firebaseManager.getCurrentUser?.()?.uid || '' };
        }

        normalizeSchedule(snapshot) {
            return normalizeChannel(snapshot.data(), { id: snapshot.id, docPath: `${SCHEDULE_COLLECTION}/${snapshot.id}`, scheduled: true });
        }

        /**
         * Every occupancy writer reads and advances the same revision. The bounded
         * server query is deliberately outside the transaction read set (web SDK
         * transactions read document references only). A changed guard retries the
         * whole callback, including this fresh query, before either write commits.
         */
        async mutateSchedule(ref, prepare, { scan = true } = {}) {
            return this.firebaseManager.db.runTransaction(async transaction => {
                const state = await transaction.get(this.scheduleStateRef);
                const revision = state.exists ? state.data().revision : 0;
                if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
                    throw cinemaError('state', 'Не удалось проверить версию расписания. Обновите страницу.');
                }
                let items = [];
                if (scan) {
                    const snapshot = await this.scheduleRef.limit(SCHEDULE_LIMIT + 1).get({ source: 'server' });
                    if (snapshot.docs.length > SCHEDULE_LIMIT) throw cinemaError('limit', 'В расписании больше 500 показов. Удалите старые записи перед изменением.');
                    items = snapshot.docs.map(doc => this.normalizeSchedule(doc));
                }
                const snapshot = await transaction.get(ref);
                const mutation = prepare(snapshot, items);
                if (!mutation) return false;
                const shiftedWrites = [];
                for (const { item, delta } of mutation.shifts || []) {
                    const shiftedRef = this.refFor(item);
                    const shiftedSnapshot = await transaction.get(shiftedRef);
                    const current = shiftedSnapshot.exists ? this.normalizeSchedule(shiftedSnapshot) : null;
                    const sameEnd = current && (current.endsAtMs === item.endsAtMs
                        || (!Number.isFinite(current.endsAtMs) && !Number.isFinite(item.endsAtMs)));
                    if (!current || current.startedAtMs !== item.startedAtMs || !sameEnd || !sameMedia(current, item)) {
                        throw cinemaError('stale', 'Расписание уже изменено. Повторите действие.');
                    }
                    const anchor = Number.isFinite(current.playbackStartedAtMs) ? current.playbackStartedAtMs : current.startedAtMs;
                    const data = { startedAt: new Date(current.startedAtMs + delta),
                        playbackStartedAt: new Date(anchor + delta), ...this.writeStamp() };
                    if (current.explicitEnd) data.endsAt = new Date(current.endsAtMs + delta);
                    shiftedWrites.push({ ref: shiftedRef, data });
                }
                if (mutation.type === 'delete') transaction.delete(ref);
                else if (mutation.type === 'create') transaction.set(ref, mutation.data);
                else transaction.update(ref, mutation.data);
                for (const write of shiftedWrites) transaction.update(write.ref, write.data);
                transaction.set(this.scheduleStateRef, { revision: revision + 1, ...this.writeStamp() });
                return mutation.result;
            });
        }

        refFor(channel) {
            const path = channel?.docPath || `${COLLECTION}/${DOC_ID}`;
            const [collection, id] = path.split('/');
            return this.firebaseManager.db.collection(collection).doc(id);
        }

        /** Everyone: the planned shows, as normalized channels. */
        subscribeSchedule(onItems, onError) {
            return this.scheduleRef.onSnapshot(
                snapshot => onItems(snapshot.docs
                    .map(doc => normalizeChannel(doc.data(), { id: doc.id, docPath: `${SCHEDULE_COLLECTION}/${doc.id}`, scheduled: true }))
                    .filter(item => item.mode !== 'off')
                    .sort((a, b) => a.startedAtMs - b.startedAtMs)),
                error => { if (typeof onError === 'function') onError(error); }
            );
        }

        /** Admin only: plans a show for `startDate` (a Date in the admin's local time). */
        async schedule(input, startDate, endDate) {
            const payload = buildChannelPayload(input);
            if (payload.mode === 'off') throw new Error('Выберите, что показывать');
            const startMs = startDate instanceof Date ? startDate.getTime() : NaN;
            if (!Number.isFinite(startMs)) throw new Error('Укажите дату и время начала');
            if (startMs < now() - 60_000) throw new Error('Это время уже прошло');
            const end = endDate === undefined ? new Date(startMs + (payload[payload.mode].durationSec || SCHEDULE_FALLBACK_SEC) * 1000) : endDate;
            const { endMs } = validateBounds(startDate, end);
            const ref = this.scheduleRef.doc();
            return this.mutateSchedule(ref, (snapshot, items) => {
                if (snapshot.exists) throw cinemaError('stale', 'Этот показ уже изменён. Обновите расписание.');
                if (items.length >= SCHEDULE_LIMIT) throw cinemaError('limit', 'В расписании уже 500 показов. Удалите старые записи перед добавлением.');
                const data = { ...payload, startedAt: new Date(startMs), endsAt: new Date(endMs), ...this.writeStamp() };
                const result = normalizeChannel(data, { id: ref.id, docPath: `${SCHEDULE_COLLECTION}/${ref.id}`, scheduled: true });
                checkOverlap(result, items);
                return { type: 'create', data, result };
            });
        }

        /**
         * Retimes a planned show. A move carries its playback clock along; with
         * keepPlayback (a running show whose grid start is aligned to where the
         * film began) the playback clock stays where it is.
         */
        async updateSchedule(item, startDate, endDate, { keepPlayback = false } = {}) {
            const { startMs, endMs } = validateBounds(startDate, endDate);
            if (!item?.scheduled || !/^[A-Za-z0-9_-]{1,64}$/.test(String(item.id || ''))) throw cinemaError('stale', 'Показ больше не найден. Обновите расписание.');
            const ref = this.scheduleRef.doc(item.id);
            return this.mutateSchedule(ref, (snapshot, items) => {
                const current = snapshot.exists ? this.normalizeSchedule(snapshot) : null;
                const sameEnd = current && (current.endsAtMs === item.endsAtMs || (!Number.isFinite(current.endsAtMs) && !Number.isFinite(item.endsAtMs)));
                if (!current || !sameEnd || current.startedAtMs !== item.startedAtMs || !sameMedia(current, item)
                    || current.updatedAtVersion !== item.updatedAtVersion) {
                    throw cinemaError('stale', 'Показ уже изменён в другом окне. Обновите расписание и повторите.');
                }
                const data = { startedAt: new Date(startMs), endsAt: new Date(endMs), ...this.writeStamp() };
                const delta = startMs - current.startedAtMs;
                const anchorMs = Number.isFinite(current.playbackStartedAtMs) ? current.playbackStartedAtMs : current.startedAtMs;
                if (delta !== 0) data.playbackStartedAt = new Date(keepPlayback ? anchorMs : anchorMs + delta);
                const result = normalizeChannel({ ...snapshot.data(), ...data }, { id: item.id, docPath: `cinemaSchedule/${item.id}`, scheduled: true });
                checkOverlap(result, items, item.id);
                return { type: 'update', data, result };
            });
        }

        async unschedule(itemId) {
            if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(itemId || ''))) return;
            return this.mutateSchedule(this.scheduleRef.doc(itemId), snapshot => snapshot.exists
                ? { type: 'delete', result: true } : null, { scan: false });
        }

        /** Admin housekeeping: drops shows that finished more than a week ago (so viewers can browse 7 days back). */
        async sweepFinished(items, nowMs = now(), manual = null) {
            const RETENTION_MS = 7 * 24 * 3600 * 1000;
            const manualStart = Number.isFinite(manual?.startedAtMs) && manual.startedAtMs <= nowMs ? manual.startedAtMs : -Infinity;
            const heldStart = Math.min(...items.filter(item => item.startedAtMs <= nowMs && item.startedAtMs > manualStart
                && Number.isFinite(item[item.mode]?.pausedAtSec)).map(item => item.startedAtMs));
            const stale = items.filter(item => {
                if (item.startedAtMs >= heldStart) return false;
                if (item.explicitEnd) return nowMs - item.endsAtMs > RETENTION_MS;
                const position = computePosition(item, nowMs);
                const ageMs = nowMs - item.startedAtMs;
                return Number.isFinite(item.startedAtMs) && ageMs > RETENTION_MS
                    && (position.state === 'ended' || ageMs > (SCHEDULE_FALLBACK_SEC * 1000 + RETENTION_MS));
            });
            // All deletions advance the same guard; serial housekeeping avoids
            // exhausting transaction retries by contending with itself.
            let removed = 0;
            for (const item of stale) {
                if (await this.unschedule(item.id).catch(() => false)) removed += 1;
            }
            return removed;
        }

        /** Live subscription; returns an unsubscribe function. */
        subscribe(onChannel, onError) {
            return this.ref.onSnapshot(
                snapshot => onChannel(normalizeChannel(snapshot.exists ? snapshot.data() : null)),
                error => { if (typeof onError === 'function') onError(error); }
            );
        }

        async read() {
            const snapshot = await this.ref.get();
            return normalizeChannel(snapshot.exists ? snapshot.data() : null);
        }

        /**
         * Admin timeline control for a running broadcast (movie and non-live YouTube
         * video: pause/resume/seek). Scheduled slots move their `playbackStartedAt`
         * clock; once on air, the fixed end moves by the same amount (paused or
         * rewound time is added back, skipped time is removed). Overlapping later
         * shows shift atomically, preserving their lengths and playback clocks.
         * Manual broadcasts use `startedAt` and have no fixed end.
         * @param {'pause'|'resume'|'seek'} action
         */
        async control(channel, action, { offsetSec = null } = {}) {
            if (!channel || channel.mode === 'off') throw new Error('Эфир не запущен');
            if (channel.mode === 'youtube' && channel.youtube.live) throw new Error('Прямую трансляцию нельзя перематывать');
            const patchFor = current => {
                const key = current.mode;
                const media = current[key];
                const position = computePosition(current);
                // A catalogue length must not stop a seek into a longer file.
                const duration = playableSec(current);
                const clamp = sec => Math.max(0, duration > 0 ? Math.min(sec, Math.max(0, duration - 5)) : sec);
                const data = this.writeStamp();
                const setPause = value => {
                    data[`${key}.pausedAtSec`] = value;
                };
                const anchorKey = current.scheduled ? 'playbackStartedAt' : 'startedAt';
                const hasAt = Number.isFinite(offsetSec);
                if (action === 'pause') {
                    setPause(clamp(hasAt ? offsetSec : position.offsetSec));
                } else if (action === 'resume') {
                    const at = hasAt ? offsetSec : (Number.isFinite(media.pausedAtSec) ? media.pausedAtSec : position.offsetSec);
                    setPause(null);
                    data[anchorKey] = new Date(now() - clamp(at) * 1000);
                } else if (action === 'seek') {
                    const next = clamp(hasAt ? offsetSec : 0);
                    if (Number.isFinite(media.pausedAtSec)) setPause(next);
                    else {
                        setPause(null);
                        data[anchorKey] = new Date(now() - next * 1000);
                    }
                } else {
                    throw new Error('Неизвестное действие');
                }
                return data;
            };
            const ref = this.refFor(channel);
            const fresh = snapshot => {
                const current = snapshot.exists ? (channel.scheduled ? this.normalizeSchedule(snapshot) : normalizeChannel(snapshot.data())) : null;
                if (!current || !sameMedia(current, channel)
                    || (channel.scheduled && current.startedAtMs !== channel.startedAtMs)) throw cinemaError('stale', 'Показ уже изменён. Обновите расписание.');
                return current;
            };
            // A seek's pause state must come from the transactional read, since
            // another window may have resumed before this snapshot arrived.
            const movesClock = action === 'resume' || action === 'seek';
            if (channel.scheduled && movesClock && now() >= channel.startedAtMs) {
                // The end is occupancy, so it commits with the schedule revision.
                await this.mutateSchedule(ref, (snapshot, items) => {
                    const current = fresh(snapshot);
                    const data = patchFor(current);
                    const anchorMs = data.playbackStartedAt instanceof Date ? data.playbackStartedAt.getTime() : NaN;
                    if (Number.isFinite(anchorMs)) {
                        const endMs = shiftedEnd(current, anchorMs);
                        if (!current.explicitEnd || endMs !== current.endsAtMs) data.endsAt = new Date(endMs);
                        return { type: 'update', data, result: true, shifts: followingShifts(current, endMs, items) };
                    }
                    return { type: 'update', data, result: true };
                });
                return;
            }
            await this.firebaseManager.db.runTransaction(async transaction => {
                const snapshot = await transaction.get(ref);
                transaction.update(ref, patchFor(fresh(snapshot)));
            });
        }

        /**
         * Admin only: stores the real length of a YouTube video that was published
         * without one, so the broadcast ends by itself like a movie does.
         */
        async setYoutubeDuration(channel, durationSec) {
            const sec = readDuration(durationSec);
            if (channel?.mode !== 'youtube' || channel.youtube.live || channel.youtube.durationSec || !sec) return false;
            if (channel.scheduled) {
                // A legacy inferred end changes with duration, so it participates in
                // occupancy serialization. Explicit slots keep their fixed boundary.
                if (!channel.explicitEnd) {
                    return this.mutateSchedule(this.refFor(channel), (snapshot, items) => {
                        const current = snapshot.exists ? this.normalizeSchedule(snapshot) : null;
                        if (!current || !sameMedia(current, channel) || current.youtube.durationSec) return null;
                        const candidate = { ...current, youtube: { ...current.youtube, durationSec: sec } };
                        checkOverlap(candidate, items, current.id);
                        return { type: 'update', data: { 'youtube.durationSec': sec, ...this.writeStamp() }, result: true };
                    });
                }
                return this.firebaseManager.db.runTransaction(async transaction => {
                    const ref = this.refFor(channel);
                    const snapshot = await transaction.get(ref);
                    const current = snapshot.exists ? this.normalizeSchedule(snapshot) : null;
                    if (!current || !sameMedia(current, channel) || current.youtube.durationSec) return false;
                    // If another admin removed the explicit end, a fresh guarded
                    // duration mutation is needed instead of bypassing its revision.
                    if (!current.explicitEnd) throw cinemaError('stale', 'Показ уже изменён. Обновите расписание.');
                    transaction.update(ref, { 'youtube.durationSec': sec, ...this.writeStamp() });
                    return true;
                });
            }
            return this.firebaseManager.db.runTransaction(async transaction => {
                const ref = this.refFor(channel);
                const snapshot = await transaction.get(ref);
                const current = snapshot.exists ? normalizeChannel(snapshot.data()) : null;
                // A delayed probe must belong to this exact manual playback, not
                // another video or a restarted broadcast of the same video.
                if (!current || !sameMedia(current, channel) || current.startedAtMs !== channel.startedAtMs
                    || current.youtube.durationSec) return false;
                transaction.update(ref, { 'youtube.durationSec': sec, ...this.writeStamp() });
                return true;
            });
        }

        /**
         * Admin only: the first admin player that plays a file longer than the
         * catalogue length stores that length once per show, extending the show
         * (and its slot, moving overlapping later shows). A shorter or equal file
         * writes nothing, so switching to a longer source later still counts.
         * The flag is read inside the transaction, so a second admin's report that
         * races the first one finds it set and writes nothing.
         */
        async setMovieDuration(channel, reportedSec) {
            const longer = media => {
                const next = measuredMovieDuration(media, reportedSec);
                return next !== null && next > (media.durationSec || 0) ? next : null;
            };
            if (channel?.mode !== 'movie' || longer(channel.movie) === null) return false;
            const ref = this.refFor(channel);
            const patchFor = (current, next) => ({ 'movie.durationMeasured': true, 'movie.durationSec': next, ...this.writeStamp() });
            if (channel.scheduled) {
                return this.mutateSchedule(ref, (snapshot, items) => {
                    const current = snapshot.exists ? this.normalizeSchedule(snapshot) : null;
                    if (!current || !sameMedia(current, channel) || current.startedAtMs !== channel.startedAtMs) return null;
                    const next = longer(current.movie);
                    if (next === null) return null;
                    const data = patchFor(current, next);
                    let endMs = getScheduleBounds({ ...current, movie: { ...current.movie, durationSec: next } }).endMs;
                    if (current.explicitEnd) {
                        // A slot that already leaves room for the longer file keeps its end.
                        const anchorMs = Number.isFinite(current.playbackStartedAtMs) ? current.playbackStartedAtMs : current.startedAtMs;
                        endMs = Math.max(current.endsAtMs, anchorMs + next * 1000);
                        if (endMs !== current.endsAtMs) data.endsAt = new Date(endMs);
                    }
                    return { type: 'update', data, result: true, shifts: followingShifts(current, endMs, items) };
                });
            }
            return this.firebaseManager.db.runTransaction(async transaction => {
                const snapshot = await transaction.get(ref);
                const current = snapshot.exists ? normalizeChannel(snapshot.data()) : null;
                // Only this exact manual playback, not a restarted or replaced one.
                if (!current || !sameMedia(current, channel) || current.startedAtMs !== channel.startedAtMs) return false;
                const next = longer(current.movie);
                if (next === null) return false;
                transaction.update(ref, patchFor(current, next));
                return true;
            });
        }

        /** Admin only (enforced by Firestore rules). `restart` resets the broadcast clock to now. */
        async save(input, { restart = true } = {}) {
            const payload = buildChannelPayload(input);
            const FieldValue = firebase.firestore.FieldValue;
            const user = this.firebaseManager.getCurrentUser?.();
            const data = {
                ...payload,
                updatedAt: FieldValue.serverTimestamp(),
                updatedBy: user?.uid || ''
            };
            if (restart || payload.mode === 'off') data.startedAt = FieldValue.serverTimestamp();
            // Replace complete media maps, rather than recursively retaining an
            // old episode selection when another film or episode is published.
            await this.ref.set(data, { mergeFields: Object.keys(data) });
            return payload;
        }
    }

    const api = { CinemaChannelService, normalizeChannel, computePosition, resolveChannel, getScheduleBounds, playbackBounds, playableSec, lengthIsExact, nextScheduled, projectPausedSchedule, measuredMovieDuration, buildChannelPayload, formatClock, coverUrl, now, syncClock, toLocalMs, DOC_ID };
    if (typeof window !== 'undefined') Object.assign(window, { CinemaChannelService, CinemaChannel: api });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
