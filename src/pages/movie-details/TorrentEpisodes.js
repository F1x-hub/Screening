/**
 * What a torrent release of a series holds, read from its title. The search knows the series
 * only: whole seasons, single episodes and other seasons come back in one list.
 */
(function installTorrentEpisodes() {
    // A number that is neither a year nor a picture size.
    const N = String.raw`(?!(?:19|20)\d\d(?!\d))(\d{1,4})(?![\dp])`;
    const RANGE = String.raw`${N}(?:\s?-\s?(?:EP?)?${N})?`;
    const TOTAL = String.raw`(?:\s?(?:of|из)\s?(\d{1,4}))?`;
    const START = String.raw`(?<![\p{L}\d])`;
    const END = String.raw`(?![\p{L}\d])`;
    const pattern = source => new RegExp(source, 'iu');

    // «S01E03», «S01E01-E08», «S1E1-8 of 8», «S01E01-S02E10»: season, first, second season, last, total.
    const SEASON_EPISODE = pattern(String.raw`${START}S(\d{1,2})[\s._,/()[\]-]{0,3}EP?\.?\s?${N}(?:(?:\s?-\s?|(?=E))(?:S(\d{1,2})[\s._]?)?(?:EP?)?${N})?${TOTAL}`);
    // «1x03», «01x01-08 из 08»; a codec name (x264) is not an episode.
    const CROSS = pattern(String.raw`(?<![\p{L}\d.])(\d{1,2})[xх](?!26[45])(\d{1,3})(?:\s?-\s?(?:\d{1,2}[xх])?(\d{1,3}))?${END}`);
    // «Сезон: 1 / Серии: 1-8 из 8» as Jackett leaves it without the Russian letters: «/ : 1 / : 1-8 8».
    const STRIPPED = pattern(String.raw`\/\s*:\s*(\d{1,2})(?:\s?-\s?(\d{1,2}))?(?:\s*\/\s*:\s*${RANGE})?(?=[\s()[\]]|$)`);
    // «S01-S04», «S1-4», «S1-4E1-40». «S2 - 03» with spaces is an episode of season 2.
    const SEASONS = [
        pattern(String.raw`${START}S(\d{1,2})(?:\s?-\s?S|-)(\d{1,2})(?=E\d|[^\p{L}\d]|$)`),
        // Not «1 сезон: 1-8 серии»: there the season stands before the word.
        pattern(String.raw`(?<![\p{L}\d]|\d\s)(?:сезоны?|seasons?)\s*:\s*(\d{1,2})(?:\s?-\s?(\d{1,2}))?${END}`),
        pattern(String.raw`${START}(\d{1,2})(?:\s?(?:-|,|и)\s?(\d{1,2}))?(?:\s?-?(?:ый|ой|ий|й|st|nd|rd|th))?\s*(?:сезон\p{L}*|season)(?!\p{L})`),
        pattern(String.raw`${START}(?:сезоны?|seasons?)\s*№?\s*(\d{1,2})(?:\s?-\s?(\d{1,2}))?${END}`),
        pattern(String.raw`${START}S(\d{1,2})()${END}`),
        // «[TV-2]» of anime trackers is the second season.
        pattern(String.raw`${START}(?:TV|ТВ)[\s-]?([1-9])()${END}`)
    ];
    const EPISODE_WORD = String.raw`(?:сери\p{L}+|эпизод\p{L}*|выпуск\p{L}*|episodes?|eps?\.?|e)`;
    const EPISODES = [
        pattern(String.raw`${START}${N}\s?-\s?${N}\s*(?:сери\p{L}+|эпизод\p{L}*|выпуск\p{L}*)${TOTAL}`),
        pattern(String.raw`${START}${EPISODE_WORD}\s*[:№]?\s*${RANGE}${TOTAL}`),
        pattern(String.raw`${START}${RANGE}\s?(?:of|из)\s?(\d{1,4})${END}`),
        // «8 серий» counts them, «3 серия» names one.
        pattern(String.raw`${START}()${N}\s*(?:серий|эпизодов|выпусков)${END}`),
        pattern(String.raw`${START}${N}()(?:\s?-?я)?\s*(?:серия|эпизод|выпуск)${END}`),
        pattern(String.raw`[[(]\s?${N}\s?-\s?${N}\s?[\])]`),
        // «[Group] Show - 03 (1080p)», «Show - 01-12 [BD]».
        pattern(String.raw`\s-\s${RANGE}(?:v\d)?(?=\s*(?:\[|\(\d{3,4}p|END\b|$))`)
    ];
    const PICTURE = pattern(String.raw`${START}(?:(?:2160|1440|1080|720|576|480)[pi]|4K|UHD|WEB|HDTV|BD|Blu-?Ray|HDRip|DVD|REMUX)`);
    const SPECIALS = pattern(String.raw`${START}(?:specials?|sp|ova|oad|спец\p{L}*)${END}`);

    const span = (first, last, total) => {
        const from = Number(first) || 0;
        const to = Number(last) || 0;
        if (!first) return to ? [1, to] : null;
        if (to > from) return [from, to];
        // «8 из 8» is the whole season, «8 из 10» is one episode.
        return total && Number(total) === from ? [1, from] : [from, from];
    };

    const known = new Map();

    /**
     * @param {string} title
     * @returns {{seasons: number[]|null, episodes: number[]|null}} the first and the last season and
     *   episode the title names; null for what it does not say
     */
    function describe(title) {
        if (!known.has(title)) known.set(title, read(String(title || '')));
        return known.get(title);
    }

    const plain = title => title.replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ');

    function read(title) {
        const text = plain(title);
        let found = SEASON_EPISODE.exec(text);
        if (found) {
            const [, season, first, lastSeason, last, total] = found;
            const until = Number(lastSeason) || Number(season);
            if (until > Number(season)) return { seasons: [Number(season), until], episodes: null };
            return { seasons: [Number(season), Number(season)], episodes: span(first, last, total) };
        }
        found = CROSS.exec(text);
        if (found) return { seasons: [Number(found[1]), Number(found[1])], episodes: span(found[2], found[3]) };
        found = STRIPPED.exec(text);
        if (found) {
            const seasons = [Number(found[1]), Math.max(Number(found[1]), Number(found[2]) || 0)];
            return { seasons, episodes: seasons[1] > seasons[0] ? null : span(found[3], found[4]) };
        }
        let seasons = null;
        for (const one of SEASONS) {
            found = one.exec(text);
            if (!found) continue;
            seasons = [Number(found[1]), Math.max(Number(found[1]), Number(found[2]) || 0)];
            break;
        }
        if (seasons && seasons[1] > seasons[0]) return { seasons, episodes: null };
        for (const one of EPISODES) {
            found = one.exec(text);
            if (found) return { seasons, episodes: span(found[1], found[2], found[3]) };
        }
        return { seasons, episodes: null };
    }

    /**
     * May the release hold this episode?
     * @param {string} title
     * @param {number} season
     * @param {number} episode
     * @param {Array<{seasonNumber: number, episodeCount: number}>} [layout] seasons of the catalogue
     * @returns {boolean|null} null when the title does not tell
     */
    function holds(title, season, episode, layout = []) {
        const { seasons, episodes } = describe(title);
        const sizeOf = number => Number(layout.find(one => one.seasonNumber === number)?.episodeCount) || 0;
        if (season === 0 && seasons?.[0] !== 0) return seasons && !SPECIALS.test(title) ? false : null;
        if (seasons && (season < seasons[0] || season > seasons[1])) {
            // Jackett cuts «Сезон: 1-5 / Серии: 1-62» down to «S1E1-62»: more episodes than the
            // season has are several seasons.
            const size = sizeOf(seasons[0]);
            return season > seasons[1] && episodes && size && episodes[1] > size ? null : false;
        }
        if (!episodes) return seasons ? true : null;
        // Counted through the whole series: the number says nothing about this season's episode.
        const size = sizeOf(season);
        if ((!seasons && season !== 1) || (size && episodes[0] > size)) return null;
        return episode >= episodes[0] && episode <= episodes[1];
    }

    /**
     * How many episodes the release holds; 0 when it cannot be told.
     * @param {string} title
     * @param {Array<{seasonNumber: number, episodeCount: number}>} [layout]
     */
    function count(title, layout = []) {
        const { seasons, episodes } = describe(title);
        if (episodes) return episodes[1] - episodes[0] + 1;
        if (!seasons) return 0;
        const held = layout.filter(one => one.seasonNumber >= seasons[0] && one.seasonNumber <= seasons[1]);
        return held.every(one => one.episodeCount > 0) ? held.reduce((sum, one) => sum + one.episodeCount, 0) : 0;
    }

    /**
     * What the titles of one group's releases share from episode to episode: the show before the
     * numbers, the picture and the group after them. Empty when the title has no such parts.
     */
    function family(title) {
        const text = plain(String(title || '')).replace(/\[[\dA-F]{8}\]|\.(?:mkv|mp4|avi)$/giu, '');
        const starts = [SEASON_EPISODE, CROSS, STRIPPED, ...SEASONS, ...EPISODES].map(one => one.exec(text)?.index ?? Infinity);
        const show = text.slice(0, Math.min(...starts, text.length));
        const rest = text.slice(show.length);
        const picture = rest.search(PICTURE);
        const words = part => part.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
        return words(show) && picture >= 0 ? `${words(show)} | ${words(rest.slice(picture))}` : '';
    }

    /** The title is of this one episode: `S01E04`, not `S01` or `S01E01-08`. */
    function namesOnly(title, { seasonNumber, episodeNumber }) {
        const { seasons, episodes } = describe(title);
        return episodes?.[0] === episodeNumber && episodes[1] === episodeNumber
            && (seasons ? seasons[0] === seasonNumber && seasons[1] === seasonNumber : seasonNumber === 1);
    }

    /**
     * The file of an episode in a release; null when it is not there or the names do not tell.
     * Names without numbers: the only file of a release named after the episode, or the file named
     * like the one the viewer chose for the episode `played` before, with the number changed.
     * @param {Array<{name: string, path?: string, seasonNumber: number|null, episodeNumber: number|null}>} files
     * @param {{seasonNumber: number, episodeNumber: number}} wanted
     * @param {{title?: string, played?: {seasonNumber: number, episodeNumber: number, file: object}|null}} [known]
     */
    function findFile(files, wanted, { title = '', played = null } = {}) {
        const exact = files.filter(file => file.seasonNumber === wanted.seasonNumber && file.episodeNumber === wanted.episodeNumber);
        if (exact.length || files.some(file => file.episodeNumber != null)) return exact.length === 1 ? exact[0] : null;
        if (files.length === 1 && namesOnly(title, wanted)) return files[0];
        if (!played?.file || played.seasonNumber !== wanted.seasonNumber) return null;
        const nameOf = file => String(file.path || file.name || '');
        const name = nameOf(played.file);
        const next = new RegExp(`^0*${wanted.episodeNumber}(?!\\d)`);
        for (const { index } of name.matchAll(new RegExp(`(?<!\\d)0*${played.episodeNumber}(?!\\d)`, 'g'))) {
            const alike = files.filter(file => nameOf(file).startsWith(name.slice(0, index)) && next.test(nameOf(file).slice(index)));
            if (alike.length === 1) return alike[0];
        }
        return null;
    }

    const api = Object.freeze({ describe, holds, count, family, findFile });
    if (typeof window !== 'undefined') window.TorrentEpisodes = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
