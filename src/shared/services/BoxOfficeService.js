/**
 * Worldwide box office from TMDB, for «Прокат», Home's «Сейчас в кино» and a film's place on its
 * page. A chart is the films TMDB orders by gross, each with its sums from its own TMDB entry.
 *
 * TMDB keeps one sum per film, its whole worldwide run: nothing by weekend, day or country. Its
 * users write the sums, so a chart takes only films with a few votes: invented ones have none.
 * How new films' sums grew comes from our own server, which notes them (getHistory).
 */
class BoxOfficeService {
    static CACHE_PREFIX = 'box_office_v2_';
    static HOUR = 60 * 60 * 1000;
    static PAGE_SIZE = 20;
    /** «Сейчас в кино»: films released within this many days. */
    static NOW_DAYS = 60;
    static MIN_VOTES = 3;
    /** Everyone has seen a film of the all-time records, so an unknown one there is a mistake. */
    static RECORDS_MIN_VOTES = 50;
    /** The last of the hundred records took $859M in December 2026; below this no film is looked for there. */
    static RECORDS_FROM = 800e6;
    static FIRST_YEAR = 1995;
    /**
     * Worldwide grosses of the 100 top films released in each finished year, read from TMDB on
     * 29 December 2026. They hardly change any more, so the bars of the years need no requests.
     */
    static YEAR_TOTALS = {
        2015: 27565298461, 2016: 28741725206, 2017: 30090804605, 2018: 29723757037, 2019: 30539635416,
        2020: 6330644077, 2021: 17152123225, 2022: 21283513158, 2023: 23342220504, 2024: 22315767195,
        2025: 24764868206
    };

    constructor(options = {}) {
        this.storage = options.storage || (typeof chrome !== 'undefined' ? chrome.storage?.local : null);
        this.tmdbService = options.tmdbService || null;
        this.now = options.now || (() => Date.now());
        this.inFlight = new Map();
    }

    // ----- charts -----

    /**
     * What a chart asks TMDB for.
     * @param {'now'|'records'|number} key A number is a year: its films' whole runs.
     */
    chart(key) {
        const { HOUR, MIN_VOTES } = BoxOfficeService;
        const iso = time => new Date(time).toISOString().slice(0, 10);
        if (key === 'now') {
            const from = this.now() - BoxOfficeService.NOW_DAYS * 24 * HOUR;
            return { pages: 1, ttl: 12 * HOUR, params: { 'primary_release_date.gte': iso(from), 'primary_release_date.lte': iso(this.now()), 'vote_count.gte': MIN_VOTES } };
        }
        if (key === 'records') return { pages: 5, ttl: 24 * HOUR, params: { 'vote_count.gte': BoxOfficeService.RECORDS_MIN_VOTES } };
        const current = new Date(this.now()).getFullYear();
        if (!Number.isInteger(key) || key < BoxOfficeService.FIRST_YEAR || key > current) throw new Error('BOX_OFFICE_BAD_CHART');
        // Films keep earning for a while after their year ends.
        return { pages: 5, ttl: (key >= current - 1 ? 24 : 30 * 24) * HOUR, params: { primary_release_year: key, 'vote_count.gte': MIN_VOTES } };
    }

    /** The copy this browser has, however old: { data, fetchedAt } or null. */
    async kept(key) {
        const name = `${BoxOfficeService.CACHE_PREFIX}${key}`;
        const copy = (await this.storage?.get?.(name))?.[name];
        return copy?.data?.length ? copy : null;
    }

    /**
     * A chart, the highest gross first: from the cache while it is fresh, otherwise from TMDB.
     * When TMDB fails, the last copy is returned marked stale; without one the call fails.
     */
    getChart(key, { force = false } = {}) {
        if (this.inFlight.has(key)) return this.inFlight.get(key);
        const promise = (async () => {
            const { pages, params, ttl } = this.chart(key);
            const kept = await this.kept(key);
            const age = this.now() - Number(kept?.fetchedAt || 0);
            if (!force && kept && age >= 0 && age < ttl) return { ...kept, stale: false };
            try {
                const data = await this.readFilms(pages, params);
                // Never overwrite a good copy with nothing.
                if (!data.length) throw new Error('BOX_OFFICE_EMPTY');
                const copy = { data, fetchedAt: this.now() };
                // A full storage costs the copy, not the chart.
                await this.storage?.set?.({ [`${BoxOfficeService.CACHE_PREFIX}${key}`]: copy })?.catch?.(() => {});
                return { ...copy, stale: false };
            } catch (error) {
                if (kept) return { ...kept, stale: true };
                throw error;
            }
        })().finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, promise);
        return promise;
    }

    /** One TMDB answer, asked for twice before it counts as failed; null when TMDB has no such page. */
    async read(path, params) {
        if (!this.tmdbService) throw new Error('BOX_OFFICE_NO_TMDB');
        return this.tmdbService.getJson(path, params).catch(() => this.tmdbService.getJson(path, params));
    }

    async readFilms(pages, params) {
        const lists = await Promise.all(Array.from({ length: pages }, (_, index) => this.read('/discover/movie', {
            ...params, language: 'ru-RU', sort_by: 'revenue.desc', include_adult: 'false', page: index + 1
        })));
        // The order can shift between two pages and bring a film twice.
        const found = new Map(lists.flatMap(list => list?.results || []).map(film => [film.id, film]));
        // The list is ordered by gross but does not hold it.
        const films = await Promise.all([...found.values()].map(async film => BoxOfficeService.film(film, await this.read(`/movie/${film.id}`, { language: 'en-US' }))));
        return films.filter(film => film?.worldwide).sort((left, right) => right.worldwide - left.worldwide)
            .map((film, index) => ({ ...film, rank: index + 1 }));
    }

    /** A film from its Russian entry in the list and its own English page. */
    static film(listed, page) {
        if (!page) return null;
        // Without a Russian title TMDB gives the original one, which may be in Chinese or Hindi.
        const isForeign = listed.title === listed.original_title && listed.original_language !== 'ru';
        return {
            id: listed.id,
            title: page.title || listed.title,
            titleRu: isForeign ? page.title || listed.title : listed.title,
            originalTitle: listed.original_title,
            releaseDate: listed.release_date || null,
            year: Number(String(listed.release_date || '').slice(0, 4)) || null,
            posterPath: listed.poster_path || page.poster_path || null,
            backdropPath: listed.backdrop_path || null,
            genre: BoxOfficeService.genre(listed.genre_ids),
            minutes: Number(page.runtime) || null,
            worldwide: Number(page.revenue) || 0,
            budget: Number(page.budget) || null
        };
    }

    /** TMDB's genres in fewer, broader ones, so that every film has one. */
    static GENRES = {
        28: 'action', 878: 'action', 12: 'adventure', 14: 'adventure', 16: 'animation', 10751: 'family',
        35: 'comedy', 80: 'thriller', 53: 'thriller', 9648: 'thriller', 27: 'horror', 18: 'drama', 36: 'drama',
        10752: 'drama', 10749: 'drama', 10402: 'music', 99: 'documentary', 37: 'western'
    };

    /** An animated film is one whatever else it is; otherwise TMDB's first genre speaks for it. */
    static genre(ids = []) {
        if (ids.includes(16)) return 'animation';
        return ids.map(id => this.GENRES[id]).find(Boolean) || 'other';
    }

    // ----- growth -----

    /**
     * What recordBoxOfficeHistory (functions/boxOfficeHistory.js) noted: { since, films }, or null
     * when there is nothing to show. `openDb` gives Firestore for a signed-in visitor, else null.
     */
    async getHistory(openDb) {
        const name = `${BoxOfficeService.CACHE_PREFIX}history`;
        const kept = (await this.storage?.get?.(name))?.[name];
        const age = this.now() - Number(kept?.fetchedAt || 0);
        // The server adds to it every six hours.
        if (kept && age >= 0 && age < 6 * BoxOfficeService.HOUR) return kept.data;
        try {
            const db = await openDb();
            const history = (await db?.collection('boxOffice').doc('history').get())?.data();
            if (!history) return kept?.data || null;
            const data = { since: history.since, films: history.films };
            await this.storage?.set?.({ [name]: { data, fetchedAt: this.now() } })?.catch?.(() => {});
            return data;
        } catch (error) {
            console.info('[BoxOffice] The growth of grosses was not read:', error.message);
            return kept?.data || null;
        }
    }

    /** A film's gross by day in release, the premiere being day 1; ends with the chart's own sum. */
    static growth(film, history, fetchedAt) {
        const dayOf = time => Math.floor((time - Date.parse(film.releaseDate)) / (24 * this.HOUR)) + 1;
        const { dates = [], sums = [] } = history?.films?.[film.id] || {};
        const today = dayOf(fetchedAt);
        const points = dates.map((date, index) => ({ day: dayOf(Date.parse(date)), gross: sums[index] }))
            // The notes may be newer than the chart: the two must not disagree on one page.
            .filter(point => point.day >= 1 && point.gross <= film.worldwide);
        if (points.at(-1)?.gross === film.worldwide) return points;
        return [...points.filter(point => point.day < today), { day: Math.max(today, 1), gross: film.worldwide }];
    }

    // ----- a film's place -----

    /**
     * Where a film stands: its rank among the films now in cinemas (asked for only when it is of
     * this or last year), otherwise its place in the all-time records, otherwise null. The records
     * are read for a film that took enough to be there; for others only a copy at hand is used.
     * `worldwide` is a number or a sum of Kinopoisk's, { value, currency }.
     */
    async findPlace({ tmdbId = null, titles = [], year = null, worldwide = 0 } = {}) {
        const wanted = new Set(titles.map(title => BoxOfficeService.normalizeTitle(title)).filter(Boolean));
        const isFilm = film => (tmdbId ? film.id === Number(tmdbId)
            : Boolean(film.year && year) && Math.abs(film.year - Number(year)) <= 1
                && [film.title, film.titleRu, film.originalTitle].some(title => wanted.has(BoxOfficeService.normalizeTitle(title))));
        const charts = [];
        if (Number(year) >= new Date(this.now()).getFullYear() - 1) charts.push(['now', () => this.getChart('now')]);
        charts.push(['records', () => (Number(worldwide?.value ?? worldwide) >= BoxOfficeService.RECORDS_FROM ? this.getChart('records') : this.kept('records'))]);
        for (const [kind, load] of charts) {
            const film = (await load().catch(() => null))?.data.find(isFilm);
            if (film) return { kind, rank: film.rank, id: film.id };
        }
        return null;
    }

    /** The «Прокат» page, open on a tab with one film marked. */
    static pageUrl(tab = 'now', id = null) {
        const path = `src/pages/box-office/box-office.html${id ? `?film=${id}` : ''}#${tab}`;
        return typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(path) : path;
    }

    /**
     * A film's page, opened the way Home's TMDB-only cards open it: the film page finds the
     * Kinopoisk entry itself.
     */
    static filmPageUrl(film) {
        const params = new URLSearchParams({
            resolveTmdbId: String(film.id),
            source: 'home-tmdb-only',
            title: film.titleRu,
            originalTitle: film.originalTitle,
            year: String(film.year || ''),
            mediaType: 'movie'
        });
        const path = `src/pages/movie-details/movie-details.html?${params}`;
        return typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(path) : path;
    }

    // ----- titles -----

    static NUMBER_WORDS = {
        one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
        i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10'
    };

    /**
     * A title reduced to what two sites agree on: no case, accents, apostrophes, articles or
     * "Episode I"; numbers as digits ("Part II" and "Fantastic Four" read as "part 2" and
     * "fantastic 4").
     */
    static normalizeTitle(value) {
        const tokens = String(value || '')
            .toLowerCase()
            .normalize('NFKD')
            .replace(/[\u0300-\u036F]/g, '')
            .replace(/['\u2019\u02BC`]/g, '')
            .replace(/&/g, ' and ')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .replace(/(\p{L})(\p{N})/gu, '$1 $2')
            .replace(/(\p{N})(\p{L})/gu, '$1 $2')
            .split(' ')
            .filter(token => token && !['the', 'a', 'an'].includes(token))
            .map(token => this.NUMBER_WORDS[token] || token);
        const episode = tokens.indexOf('episode');
        if (episode >= 0 && /^\d+$/.test(tokens[episode + 1] || '')) tokens.splice(episode, 2);
        return tokens.join(' ');
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = BoxOfficeService;
if (typeof globalThis !== 'undefined') globalThis.BoxOfficeService = BoxOfficeService;
