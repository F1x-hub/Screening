/**
 * Where an episode's opening (intro), recap and ending (credits) are, from public databases.
 *
 * Anime: AniLiberty (timings of its Russian releases) → AniSkip v2 → TheIntroDB → IntroDB.
 * Other series: TheIntroDB → IntroDB. The MyAnimeList id of the right season comes from ARM
 * (TMDB/IMDb → MAL per season), AniLiberty's own search or Shikimori, never from MAL's HTML.
 *
 * A release cut a minute longer moves the opening by that minute, and adverts cut into the
 * picture move the opening and the credits each by its own amount. AniLiberty and AniSkip say
 * how long their episode is, so an answer for another length (LENGTH_TOLERANCE) is ignored.
 * TheIntroDB and IntroDB do not: getEpisodeSegments judges their marks by where IntroDB has
 * the credits end and by what the player itself found in the picture, which always wins.
 * Segments are seconds:
 * { intro: {start, end} | null, recap, credits, sources: { intro, recap, credits } }.
 *
 * What the player finds in an episode (rememberEpisodeMarks: credits by their look, an opening
 * because another episode shows it too) is kept per episode and video length; the prints of
 * the first minutes the openings are compared by, per season (rememberOpeningPrints).
 *
 * Films (getFilmSegments): what the player itself found on an earlier viewing (the credits
 * the frame saw start, kept per title and video length: rememberDetectedCredits), then
 * TheIntroDB's movie entry (tmdb/imdb without season and episode). IntroDB has no films.
 */
(function (global) {
    'use strict';

    const ANILIBERTY = 'https://api.anilibria.app/api/v1';
    const ANISKIP = 'https://api.aniskip.com/v2';
    const THEINTRODB = 'https://api.theintrodb.org/v4';
    const INTRODB = 'https://api.introdb.app';
    const ARM = 'https://arm.haglund.dev/api/v2';
    const SHIKIMORI = 'https://shikimori.io/api';

    const LENGTH_TOLERANCE = 20;
    const HIT_TTL = 7 * 24 * 3600 * 1000;
    const MISS_TTL = 12 * 3600 * 1000;
    const ID_TTL = 30 * 24 * 3600 * 1000;
    const REQUEST_TIMEOUT_MS = 7000;
    const CACHE_PREFIX = 'skipSegments:v1:';
    // Credits the player found itself: kept long, a film does not change.
    const DETECTED_TTL = 365 * 24 * 3600 * 1000;
    // v3: found by the search over the whole tail, which also keeps the scenes inside and after
    // the credits; v2 took bright film shots for text and started the credits minutes early
    // («Даун Хаус», «Алита», «Фантастическая четвёрка: Первые шаги»), so it is dropped.
    const DETECTED_KEY = 'detected3:';
    // The same for an episode, and the prints its season's openings are compared by.
    const EPISODE_KEY = 'episode1:';
    const PRINTS_KEY = 'openings1:';
    // Another dub of an episode has its adverts elsewhere: its marks are its own.
    const SAME_VIDEO_S = 2;
    // Databases that do not say how long their episode is, and how their marks are judged.
    const LENGTHLESS = ['theintrodb', 'introdb'];
    const SAME_CUT_S = 5;
    const MARKS_AGREE_S = 10;
    // Episodes whose prints a season keeps: with the opening's place known (its prints alone,
    // a season may change the opening once) and without (the whole beginning).
    const MAX_KNOWN_OPENINGS = 2;
    const MAX_UNKNOWN_OPENINGS = 2;
    const MAX_PRINTS_LENGTH = 60000;
    // Scenes kept per film length: a mid-credits and a post-credits scene, with room to spare.
    const MAX_CREDITS_SCENES = 4;
    // A film's closing credits run far longer than an episode's.
    const FILM_CREDITS_MAX = 1800;

    // «<kinopoisk id>:<season>:<episode>»: the season (1) and the episode's number (2).
    const EPISODE_PATTERN = /^(\d{1,12}:\d{1,4}):(\d{1,5})$/;

    const toNumber = value => (value === null || value === undefined || value === '' ? NaN : Number(value));

    /** A plausible segment in seconds, or null. `end` null means «until the end». */
    function segment(start, end, duration, { kind } = {}) {
        let from = toNumber(start);
        let to = end === null || end === undefined ? (duration > 0 ? duration : NaN) : toNumber(end);
        if (!Number.isFinite(from) && kind !== 'credits') from = 0;
        if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
        from = Math.max(0, from);
        if (duration > 0) to = Math.min(to, duration);
        const length = to - from;
        const longest = kind === 'film-credits' ? FILM_CREDITS_MAX : kind === 'credits' ? 600 : 240;
        if (length < 5 || length > longest) return null;
        if (kind === 'film-credits') kind = 'credits';
        if (duration > 0) {
            if (kind === 'credits' && from < duration * 0.5) return null;
            if (kind !== 'credits' && from > duration * 0.5) return null;
        }
        return { start: Math.round(from * 10) / 10, end: Math.round(to * 10) / 10 };
    }

    /** Scenes among the credits: sorted, apart, after `start`, within the film, ≥ 5 s each. */
    function creditsScenes(scenes, start, duration) {
        const from = toNumber(start);
        const total = toNumber(duration);
        if (!Array.isArray(scenes) || !Number.isFinite(from) || !(total > from)) return [];
        const kept = [];
        scenes
            .map(scene => ({ start: toNumber(scene?.start), end: toNumber(scene?.end) }))
            .filter(scene => Number.isFinite(scene.start) && Number.isFinite(scene.end))
            .map(scene => ({ start: Math.round(Math.max(from, scene.start)), end: Math.round(Math.min(total, scene.end)) }))
            .filter(scene => scene.start > from && scene.end - scene.start >= 5)
            .sort((a, b) => a.start - b.start)
            .forEach(scene => {
                if (kept.length < MAX_CREDITS_SCENES && (!kept.length || scene.start >= kept[kept.length - 1].end)) kept.push(scene);
            });
        return kept;
    }

    function lengthFits(reference, duration) {
        const ref = toNumber(reference);
        return !(ref > 0) || !(duration > 0) || Math.abs(ref - duration) <= LENGTH_TOLERANCE;
    }

    function normalizeTitle(value) {
        return String(value || '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
            .replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    }

    function titlesMatch(a, b) {
        const x = normalizeTitle(a);
        const y = normalizeTitle(b);
        return Boolean(x && y && (x === y || (x.length > 5 && y.startsWith(x)) || (y.length > 5 && x.startsWith(y))));
    }

    class SkipSegmentsService {
        constructor({ fetchImpl, storage, now } = {}) {
            this.fetchImpl = fetchImpl || ((...args) => global.fetch(...args));
            this.storage = storage === undefined ? (global.chrome?.storage?.local || null) : storage;
            this.now = now || (() => Date.now());
            this.memory = new Map();
        }

        async readCache(key) {
            if (this.memory.has(key)) return this.memory.get(key);
            if (!this.storage) return undefined;
            try {
                const stored = (await this.storage.get(CACHE_PREFIX + key))?.[CACHE_PREFIX + key];
                if (stored && stored.expires > this.now()) {
                    this.memory.set(key, stored);
                    return stored;
                }
            } catch { /* A cache that cannot be read is a miss. */ }
            return undefined;
        }

        async writeCache(key, value, ttl) {
            const entry = { value, expires: this.now() + ttl };
            this.memory.set(key, entry);
            if (!this.storage) return;
            try { await this.storage.set({ [CACHE_PREFIX + key]: entry }); } catch { /* Memory cache still holds it. */ }
        }

        /** JSON of a GET, `null` for «nothing there» (404 or an error code), throws on network trouble. */
        async getJson(url) {
            const response = await this.fetchImpl(url, {
                headers: { Accept: 'application/json' },
                credentials: 'omit',
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined
            });
            if (response.status === 404) return null;
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        }

        /** `load()` once per key and TTL; a failed request is not cached so the next episode retries. */
        async cached(key, ttl, load) {
            const hit = await this.readCache(key);
            if (hit) return hit.value;
            const value = await load();
            await this.writeCache(key, value, value === null ? MISS_TTL : ttl);
            return value;
        }

        // --- Ids ---------------------------------------------------------------------------

        /** ARM rows for a series: [{ mal, tvdb, tvdbSeason, tmdbSeason }]. */
        async armRows({ tmdb, imdb }) {
            const query = tmdb ? `themoviedb?id=${encodeURIComponent(tmdb)}` : imdb ? `imdb?id=${encodeURIComponent(imdb)}` : null;
            if (!query) return [];
            const rows = await this.cached(`arm:${query}`, ID_TTL, async () => {
                const data = await this.getJson(`${ARM}/${query}`);
                const list = (Array.isArray(data) ? data : data ? [data] : [])
                    .filter(row => Number(row?.myanimelist) > 0)
                    .map(row => ({
                        mal: Number(row.myanimelist),
                        tvdb: Number(row.thetvdb) || null,
                        tvdbSeason: Number(row['thetvdb-season']) || null,
                        tmdbSeason: Number(row['themoviedb-season']) || null
                    }));
                return list.length ? list : null;
            });
            return rows || [];
        }

        static pickArmRow(rows, season) {
            if (!rows.length) return null;
            const wanted = season || 1;
            return rows.find(row => row.tmdbSeason === wanted)
                || rows.find(row => row.tvdbSeason === wanted && row.tmdbSeason === null)
                || (rows.length === 1 && wanted === 1 ? rows[0] : null);
        }

        /** AniLiberty releases found by title: [{ id, year, names, mal }]. */
        async anilibertySearch(query) {
            if (!query) return [];
            const found = await this.cached(`al-search:${normalizeTitle(query)}`, ID_TTL, async () => {
                const data = await this.getJson(`${ANILIBERTY}/app/search/releases?query=${encodeURIComponent(query)}`);
                const list = (Array.isArray(data) ? data : data?.data || []).map(item => ({
                    id: Number(item?.id),
                    year: Number(item?.year) || null,
                    names: [item?.name?.main, item?.name?.english, item?.name?.alternative].filter(Boolean),
                    mal: Number(item?.mal?.id || item?.shikimori?.id) || null
                })).filter(item => item.id > 0);
                return list.length ? list : null;
            });
            return found || [];
        }

        async shikimoriSearch(query, year) {
            if (!query) return null;
            return this.cached(`shiki:${normalizeTitle(query)}:${year || ''}`, ID_TTL, async () => {
                const data = await this.getJson(`${SHIKIMORI}/animes?search=${encodeURIComponent(query)}&limit=8`);
                const match = (Array.isArray(data) ? data : []).find(item => {
                    const aired = Number(String(item?.aired_on || '').slice(0, 4));
                    return (!year || !aired || Math.abs(aired - year) <= 1)
                        && [item?.name, item?.russian, item?.english?.[0]].some(name => titlesMatch(name, query));
                });
                return match ? Number(match.id) : null;
            });
        }

        /** The AniLiberty release and MAL id of the season playing. */
        async resolveAnime(title, ids, season) {
            const armRow = SkipSegmentsService.pickArmRow(await this.safe(() => this.armRows(ids), []), season);
            let mal = armRow?.mal || null;
            let release = null;
            const queries = [...new Set([title.alternativeName, title.enName, title.name].filter(Boolean))];
            const firstSeason = !season || season === 1;
            for (const query of queries) {
                const results = await this.safe(() => this.anilibertySearch(query), []);
                release = mal
                    ? results.find(item => item.mal === mal)
                    : firstSeason ? results.find(item => (!title.year || !item.year || Math.abs(item.year - title.year) <= 1)
                        && item.names.some(name => queries.some(q => titlesMatch(name, q)))) : null;
                if (release) break;
            }
            if (!mal && release?.mal) mal = release.mal;
            if (!mal && firstSeason) {
                for (const query of queries) {
                    mal = await this.safe(() => this.shikimoriSearch(query, title.year), null);
                    if (mal) break;
                }
            }
            return { mal, release, armRow };
        }

        async safe(run, fallback) {
            try { return await run(); } catch { return fallback; }
        }

        // --- Sources -------------------------------------------------------------------------

        async fromAniliberty(releaseId, episode, duration) {
            const episodes = await this.cached(`al-release:${releaseId}`, HIT_TTL, async () => {
                const data = await this.getJson(`${ANILIBERTY}/anime/releases/${releaseId}`);
                const list = (data?.episodes || []).map(item => ({
                    ordinal: Number(item?.ordinal),
                    duration: Number(item?.duration) || null,
                    opening: item?.opening || null,
                    ending: item?.ending || null
                }));
                return list.length ? list : null;
            });
            const item = episodes?.find(entry => entry.ordinal === episode);
            if (!item || !lengthFits(item.duration, duration)) return null;
            return {
                intro: item.opening ? segment(item.opening.start, item.opening.stop, duration) : null,
                credits: item.ending && item.ending.start !== null ? segment(item.ending.start, item.ending.stop, duration, { kind: 'credits' }) : null
            };
        }

        async fromAniskip(mal, episode, duration) {
            const types = ['op', 'ed', 'mixed-op', 'mixed-ed', 'recap'].map(type => `types[]=${type}`).join('&');
            const read = length => this.cached(`aniskip:${mal}:${episode}:${length}`, HIT_TTL, async () => {
                const data = await this.getJson(`${ANISKIP}/skip-times/${mal}/${episode}?${types}&episodeLength=${length}`);
                const results = data?.found ? data.results || [] : [];
                return results.length ? results.map(item => ({
                    type: item.skipType, start: item.interval?.startTime, end: item.interval?.endTime, length: item.episodeLength
                })) : null;
            });
            const length = duration > 0 ? Math.round(duration) : 0;
            let results = await read(length);
            if (!results && length) results = await read(0);
            if (!results) return null;
            const usable = results.filter(item => lengthFits(item.length, duration));
            const pick = (...kinds) => usable.find(item => kinds.includes(item.type));
            const op = pick('op', 'mixed-op');
            const ed = pick('ed', 'mixed-ed');
            const recap = pick('recap');
            return {
                intro: op ? segment(op.start, op.end, duration) : null,
                recap: recap ? segment(recap.start, recap.end, duration) : null,
                credits: ed ? segment(ed.start, ed.end, duration, { kind: 'credits' }) : null
            };
        }

        async fromTheIntroDb({ tmdb, imdb, tvdb }, season, episode, duration) {
            const ids = [
                tvdb ? `tvdb_id=${tvdb}` : null,
                tmdb ? `tmdb_id=${tmdb}` : null,
                imdb ? `imdb_id=${imdb}` : null
            ].filter(Boolean);
            if (!ids.length) return null;
            let data = null;
            for (const id of ids) {
                data = await this.cached(`theintrodb:${id}:${season}:${episode}`, HIT_TTL, async () => {
                    const body = await this.getJson(`${THEINTRODB}/media?${id}&season=${season}&episode=${episode}`);
                    if (!body || body.code) return null;
                    const first = list => (Array.isArray(list) && list.length ? list[0] : null);
                    const intro = first(body.intro);
                    const recap = first(body.recap);
                    const credits = first(body.credits);
                    return intro || recap || credits ? { intro, recap, credits } : null;
                });
                if (data) break;
            }
            if (!data) return null;
            const ms = value => (value === null || value === undefined ? value : value / 1000);
            const read = (entry, kind) => (entry ? segment(ms(entry.start_ms), ms(entry.end_ms), duration, { kind }) : null);
            return { intro: read(data.intro), recap: read(data.recap), credits: read(data.credits, 'credits') };
        }

        /** IntroDB's raw entry of an episode: `{ intro, recap, outro }`, each `{ start, end }` or null. */
        async introDbEntry(imdb, season, episode) {
            if (!imdb) return null;
            return this.cached(`introdb:${imdb}:${season}:${episode}`, HIT_TTL, async () => {
                const body = await this.getJson(`${INTRODB}/segments?imdb_id=${encodeURIComponent(imdb)}&season=${season}&episode=${episode}`);
                const pick = entry => (entry ? { start: entry.start_sec, end: entry.end_sec } : null);
                const result = body ? { intro: pick(body.intro), recap: pick(body.recap), outro: pick(body.outro) } : null;
                return result && (result.intro || result.recap || result.outro) ? result : null;
            });
        }

        async fromIntroDb(imdb, season, episode, duration) {
            const data = await this.introDbEntry(imdb, season, episode);
            if (!data) return null;
            return {
                intro: data.intro ? segment(data.intro.start, data.intro.end, duration) : null,
                recap: data.recap ? segment(data.recap.start, data.recap.end, duration) : null,
                credits: data.outro ? segment(data.outro.start, data.outro.end, duration, { kind: 'credits' }) : null
            };
        }

        async fromTheIntroDbFilm({ tmdb, imdb }, duration) {
            const ids = [
                tmdb ? `tmdb_id=${tmdb}` : null,
                imdb ? `imdb_id=${imdb}` : null
            ].filter(Boolean);
            if (!ids.length) return null;
            let data = null;
            for (const id of ids) {
                const candidate = await this.cached(`theintrodb-film:${id}`, HIT_TTL, async () => {
                    const body = await this.getJson(`${THEINTRODB}/media?${id}`);
                    if (!body || body.code || (body.type && body.type !== 'movie')) return null;
                    const first = list => (Array.isArray(list) && list.length ? list[0] : null);
                    const intro = first(body.intro);
                    const credits = first(body.credits);
                    return intro || credits ? { intro, credits } : null;
                });
                if (!candidate) continue;
                data = candidate;
                if (candidate.credits) break;
            }
            if (!data) return null;
            const ms = value => (value === null || value === undefined ? value : value / 1000);
            return {
                intro: data.intro ? segment(ms(data.intro.start_ms), ms(data.intro.end_ms), duration) : null,
                credits: data.credits ? segment(ms(data.credits.start_ms), ms(data.credits.end_ms), duration, { kind: 'film-credits' }) : null
            };
        }

        /**
         * The credits the player saw for this film at this length, or null: `{start, end, scenes,
         * scanned}`, where `scenes` are the scenes inside or after them and `scanned` says the
         * whole tail was searched (the live probe only sees where the credits begin).
         */
        async detectedCredits(filmKey, duration) {
            if (!filmKey || !(duration > 0)) return null;
            const hit = await this.readCache(`${DETECTED_KEY}${filmKey}`);
            const found = (hit?.value || []).find(entry => lengthFits(entry.duration, duration));
            const credits = found ? segment(found.start, null, duration, { kind: 'film-credits' }) : null;
            if (!credits) return null;
            return { ...credits, scenes: creditsScenes(found.scenes, credits.start, duration), scanned: found.scanned === true };
        }

        /**
         * Keeps where the player saw this film's credits begin and the scenes among them, for its
         * next opening. One entry per video length (sources cut a film differently), at most four
         * per film.
         */
        async rememberDetectedCredits(filmKey, duration, start, { scenes = [], scanned = false } = {}) {
            const length = Number(duration);
            const from = Number(start);
            if (!/^film:\d{1,12}$/.test(String(filmKey || '')) || !(length > 600) || !Number.isFinite(from)) return false;
            if (!segment(from, null, length, { kind: 'film-credits' })) return false;
            const hit = await this.readCache(`${DETECTED_KEY}${filmKey}`);
            const list = (hit?.value || []).filter(entry => !lengthFits(entry.duration, length));
            list.unshift({
                duration: Math.round(length),
                start: Math.round(from),
                scenes: creditsScenes(scenes, from, length),
                scanned: scanned === true
            });
            await this.writeCache(`${DETECTED_KEY}${filmKey}`, list.slice(0, 4), DETECTED_TTL);
            return true;
        }

        /**
         * A film's closing credits.
         * @param {{ ids: {tmdb?, imdb?}, duration: number, filmKey: string }} request
         */
        async getFilmSegments({ ids = {}, duration = 0, filmKey = '' } = {}) {
            const length = Number(duration) > 0 ? Number(duration) : 0;
            const imdb = /^tt\d+$/.test(String(ids.imdb || '')) ? String(ids.imdb) : null;
            const tmdb = Number(ids.tmdb) > 0 ? Number(ids.tmdb) : null;
            const result = { intro: null, recap: null, credits: null, sources: {} };
            const detected = await this.safe(() => this.detectedCredits(filmKey, length), null);
            if (detected) { result.credits = detected; result.sources.credits = 'player'; }
            const found = await this.safe(() => this.fromTheIntroDbFilm({ tmdb, imdb }, length), null);
            // A film's chapters are «фильм / титры» (approved mockup): its opening logos are not one.
            if (!result.credits && found?.credits) { result.credits = found.credits; result.sources.credits = 'theintrodb'; }
            return result.credits ? result : null;
        }

        // --- Entry point ---------------------------------------------------------------------

        /**
         * @param {object} request
         * @param {{name?: string, alternativeName?: string, enName?: string, year?: number}} request.title
         * @param {{tmdb?: number|string, imdb?: string}} request.ids
         * @param {boolean} request.anime
         * @param {number} request.season
         * @param {number} request.episode
         * @param {number} request.duration seconds of the video playing
         */
        async getSegments({ title = {}, ids = {}, anime = false, season = 1, episode, duration = 0 } = {}) {
            const episodeNumber = Number(episode);
            if (!Number.isInteger(episodeNumber) || episodeNumber < 1) return null;
            const seasonNumber = Number(season) > 0 ? Number(season) : 1;
            const length = Number(duration) > 0 ? Number(duration) : 0;
            const imdb = /^tt\d+$/.test(String(ids.imdb || '')) ? String(ids.imdb) : null;
            const tmdb = Number(ids.tmdb) > 0 ? Number(ids.tmdb) : null;

            const steps = [];
            if (anime) {
                const { mal, release, armRow } = await this.safe(() => this.resolveAnime(title, { tmdb, imdb }, seasonNumber), {});
                if (release) steps.push(['aniliberty', () => this.fromAniliberty(release.id, episodeNumber, length)]);
                if (mal) steps.push(['aniskip', () => this.fromAniskip(mal, episodeNumber, length)]);
                if (armRow?.tvdb && armRow.tvdbSeason) {
                    steps.push(['theintrodb', () => this.fromTheIntroDb({ tvdb: armRow.tvdb }, armRow.tvdbSeason, episodeNumber, length)]);
                }
            }
            steps.push(['theintrodb', () => this.fromTheIntroDb({ tmdb, imdb }, seasonNumber, episodeNumber, length)]);
            steps.push(['introdb', () => this.fromIntroDb(imdb, seasonNumber, episodeNumber, length)]);

            const result = { intro: null, recap: null, credits: null, sources: {} };
            for (const [source, run] of steps) {
                const found = await this.safe(run, null);
                if (!found) continue;
                for (const kind of ['intro', 'recap', 'credits']) {
                    if (!result[kind] && found[kind]) {
                        result[kind] = found[kind];
                        result.sources[kind] = source;
                    }
                }
                if (result.intro && result.credits) break;
            }
            // A recap that overlaps the opening is the same stretch twice: keep the opening.
            if (result.recap && result.intro && result.recap.start < result.intro.end && result.intro.start < result.recap.end) {
                result.recap = null;
                delete result.sources.recap;
            }
            return result.intro || result.recap || result.credits ? result : null;
        }

        /**
         * The marks of the episode playing and what its player should still look for:
         * `{ segments, search: { credits, opening } }`. The databases answer first; a mark of one
         * that does not know its episode's length is kept, dropped or left to the player by
         * what is known of this video:
         * - it ends where IntroDB has the credits end: the same cut, the marks stand;
         * - it is longer (something is cut into it), much shorter, or the player found the credits
         *   elsewhere: the opening and recap are withheld, and the credits counted from the end
         *   until the player sees them. `search.expected` then says how long the opening is and
         *   between which moments it may begin;
         * - nothing to judge by: the marks stand until the player looked at the credits.
         * @param {object} request getSegments' request and `episodeKey`, `<kinopoisk id>:<season>:<episode>`
         */
        async getEpisodeSegments({ episodeKey = '', ...request } = {}) {
            const length = Number(request.duration) > 0 ? Number(request.duration) : 0;
            const segments = await this.getSegments(request) || { intro: null, recap: null, credits: null, sources: {} };
            const seen = await this.safe(() => this.episodeMarks(episodeKey, length), null);
            const sources = segments.sources;
            const lengthless = kind => LENGTHLESS.includes(sources[kind]);
            let checked = true;
            let expected = null;
            if (['intro', 'recap', 'credits'].some(lengthless)) {
                const imdb = /^tt\d+$/.test(String(request.ids?.imdb || '')) ? String(request.ids.imdb) : null;
                const outro = (await this.safe(() => this.introDbEntry(imdb, Number(request.season) > 0 ? Number(request.season) : 1,
                    Number(request.episode)), null))?.outro;
                // IntroDB's end may lie past the file's (8–13 s in KP 404900), never before it.
                const longer = length > 0 && toNumber(outro?.end) > 0 ? length - toNumber(outro.end) : null;
                const places = [toNumber(outro?.start), lengthless('credits') ? segments.credits.start : NaN].filter(Number.isFinite);
                checked = longer !== null && Math.abs(longer) <= SAME_CUT_S;
                let another = longer !== null && (longer > SAME_CUT_S || longer < -LENGTH_TOLERANCE);
                if (!checked && seen?.credits && places.length) {
                    checked = places.some(place => Math.abs(place - seen.credits.start) <= MARKS_AGREE_S);
                    another = !checked;
                }
                if (another) {
                    if (longer > 0 && segments.intro && lengthless('intro')) {
                        const { start, end } = segments.intro;
                        expected = { length: end - start, from: start - SAME_CUT_S, to: start + longer + SAME_CUT_S };
                    }
                    for (const kind of ['intro', 'recap']) if (lengthless(kind)) { segments[kind] = null; delete sources[kind]; }
                    if (lengthless('credits')) {
                        segments.credits = outro ? segment(length - (toNumber(outro.end) - toNumber(outro.start)), null, length, { kind: 'credits' }) : null;
                        if (!segments.credits) delete sources.credits;
                    }
                }
            }
            const opening = length > 600 && !seen?.introFinal && !(segments.intro && (checked || !lengthless('intro')));
            const search = {
                credits: length > 600 && !seen?.creditsSearched && !(segments.credits && (checked || !lengthless('credits'))),
                opening,
                ...(opening && expected && { expected })
            };
            for (const kind of ['intro', 'credits']) {
                if (seen?.[kind]) { segments[kind] = seen[kind]; sources[kind] = 'player'; }
            }
            if (segments.recap && segments.intro && segments.recap.start < segments.intro.end && segments.intro.start < segments.recap.end) {
                segments.recap = null;
                delete sources.recap;
            }
            return { segments: segments.intro || segments.recap || segments.credits ? segments : null, search };
        }

        // --- What the player found in an episode ---------------------------------------------

        /** One change of what is kept at a time: two messages of the player may arrive together. */
        queued(run) {
            const turn = (this.queue || Promise.resolve()).then(run);
            this.queue = turn.catch(() => {});
            return turn;
        }

        async episodeMarks(episodeKey, duration) {
            if (!EPISODE_PATTERN.test(episodeKey) || !(duration > 0)) return null;
            const list = (await this.readCache(`${EPISODE_KEY}${episodeKey}`))?.value || [];
            const entry = list.find(item => Math.abs(item.duration - duration) <= SAME_VIDEO_S);
            if (!entry) return null;
            const credits = entry.credits ? segment(entry.credits.start, null, duration, { kind: 'credits' }) : null;
            return {
                intro: entry.intro ? segment(entry.intro.start, entry.intro.end, duration) : null,
                introFinal: entry.introFinal === true,
                credits: credits && { ...credits, scenes: creditsScenes(entry.credits.scenes, credits.start, duration) },
                creditsSearched: entry.creditsSearched === true
            };
        }

        /**
         * Keeps what the player found in an episode of this length: `intro` {start, end} (with
         * `introFinal` once nothing can change it) or `credits` {start, scenes} or null (with
         * `creditsSearched` once the whole tail was read). Resolves to whether it was kept.
         */
        rememberEpisodeMarks(episodeKey, duration, found = {}) {
            return this.queued(async () => {
                const length = Number(duration);
                if (!EPISODE_PATTERN.test(String(episodeKey || '')) || !(length > 600)) return false;
                const marks = {};
                if (found.intro) {
                    const intro = segment(found.intro.start, found.intro.end, length);
                    if (!intro) return false;
                    Object.assign(marks, { intro, introFinal: found.introFinal === true });
                }
                if (found.credits !== undefined) {
                    const credits = found.credits && segment(found.credits.start, null, length, { kind: 'credits' });
                    if (found.credits && !credits) return false;
                    if (credits) marks.credits = { start: credits.start, scenes: creditsScenes(found.credits.scenes, credits.start, length) };
                    marks.creditsSearched = found.creditsSearched === true;
                }
                const key = `${EPISODE_KEY}${episodeKey}`;
                const list = (await this.readCache(key))?.value || [];
                const same = item => Math.abs(item.duration - length) <= SAME_VIDEO_S;
                await this.writeCache(key, [{ ...list.find(same), duration: length, ...marks }, ...list.filter(item => !same(item))].slice(0, 4), DETECTED_TTL);
                return true;
            });
        }

        /** Other episodes of the season to compare the beginning with: `[{ episode, intro, prints }]`. */
        async openingReferences(episodeKey) {
            const [, season, episode] = EPISODE_PATTERN.exec(String(episodeKey || '')) || [];
            if (!season) return [];
            return ((await this.readCache(`${PRINTS_KEY}${season}`))?.value || [])
                .filter(item => item.episode !== Number(episode))
                .map(({ episode: number, intro, prints }) => ({ episode: number, intro, prints }));
        }

        /** Keeps the prints of an episode's beginning (PlayerOpeningSearch) for the others of its season. */
        rememberOpeningPrints(episodeKey, duration, prints) {
            return this._updateOpenings(episodeKey, list => {
                if (!(Number(duration) > 600) || typeof prints !== 'string' || !prints || prints.length > MAX_PRINTS_LENGTH
                    || !/^[A-Za-z0-9+/]+=*$/.test(prints)) return null;
                const episode = Number(EPISODE_PATTERN.exec(episodeKey)[2]);
                // Once the opening is known here, its prints alone say more than the beginning again.
                if (list.some(item => item.episode === episode && item.intro)) return null;
                return [{ episode, duration: Number(duration), intro: null, prints }, ...list.filter(item => item.episode !== episode)];
            });
        }

        /**
         * Another episode showed where the opening of `episode` is: that is its own mark too, and
         * of its prints only the opening is kept.
         */
        async rememberOtherOpening(episodeKey, { episode, start, end } = {}) {
            let known = null;
            const kept = await this._updateOpenings(episodeKey, list => {
                const item = list.find(entry => entry.episode === episode && !entry.intro);
                const intro = item && segment(start, end, item.duration);
                const Openings = global.PlayerOpeningSearch;
                if (!intro || !Openings) return null;
                const samples = Openings.unpackPrints(item.prints).filter(sample => sample.time >= intro.start && sample.time <= intro.end);
                if (!samples.length) return null;
                known = { ...item, intro, prints: Openings.packPrints(samples) };
                return list.map(entry => (entry === item ? known : entry));
            });
            if (!kept || !known) return false;
            const [, season] = EPISODE_PATTERN.exec(episodeKey);
            return this.rememberEpisodeMarks(`${season}:${episode}`, known.duration, { intro: known.intro, introFinal: true });
        }

        _updateOpenings(episodeKey, change) {
            return this.queued(async () => {
                const [, season] = EPISODE_PATTERN.exec(String(episodeKey || '')) || [];
                if (!season) return false;
                const key = `${PRINTS_KEY}${season}`;
                const next = change((await this.readCache(key))?.value || []);
                if (!next) return false;
                await this.writeCache(key, [...next.filter(item => item.intro).slice(0, MAX_KNOWN_OPENINGS),
                    ...next.filter(item => !item.intro).slice(0, MAX_UNKNOWN_OPENINGS)], DETECTED_TTL);
                return true;
            });
        }
    }

    SkipSegmentsService.segment = segment;
    SkipSegmentsService.lengthFits = lengthFits;
    SkipSegmentsService.titlesMatch = titlesMatch;

    if (typeof module !== 'undefined' && module.exports) module.exports = SkipSegmentsService;
    global.SkipSegmentsService = SkipSegmentsService;
})(typeof window !== 'undefined' ? window : globalThis);
