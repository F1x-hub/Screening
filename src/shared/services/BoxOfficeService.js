/**
 * BoxOfficeService - the «Прокат» page's data, read from The Numbers' public chart pages.
 *
 * Same policy as TheNumbersService: personal use, a few pages, no cookies, and a local
 * cache, so an open page costs at most one request per chart per cache period. Parsing is
 * plain text matching on the tables, so it also runs in Node tests.
 *
 * Pages read: the current domestic weekend chart (and the one before it, for the change),
 * the all-time worldwide and domestic records, and a year's top 100 domestic grosses, which
 * also carry each film's genre. The Numbers no longer publishes market-by-year or genre-share
 * pages, so the page counts those from the yearly top 100 and says so.
 *
 * Films are matched to TMDB by English title and year, for the Russian title, the poster and
 * the link to the film page. A film without a confident match keeps its English title and no link.
 */
class BoxOfficeService {
    static HOST = 'https://www.the-numbers.com';
    static PATHS = {
        weekend: '/weekend-box-office-chart',
        worldRecords: '/box-office-records/worldwide/all-movies/cumulative/all-time',
        domesticRecords: '/box-office-records/domestic/all-movies/cumulative/all-time',
        year: year => `/market/${year}/top-grossing-movies`,
        worldYear: year => `/box-office-records/worldwide/all-movies/cumulative/released-in-${year}`
    };
    static CACHE_PREFIX = 'box_office_v1_';
    // v3: matches carry TMDB genres (v2 changed the matching rules); older keys are dropped.
    static MATCH_KEY = 'box_office_tmdb_matches_v3';
    static OLD_MATCH_KEYS = ['box_office_tmdb_matches_v1', 'box_office_tmdb_matches_v2'];
    /** Matches kept: a world year needs up to 100 films, and twelve years are compared. */
    static MATCH_LIMIT = 2000;
    /** Films whose own page totals are kept: a few weekend charts' worth. */
    static FILM_TOTALS_LIMIT = 300;
    static HOUR = 60 * 60 * 1000;
    static TTL = {
        weekend: 6 * BoxOfficeService.HOUR,
        records: 24 * BoxOfficeService.HOUR,
        currentYear: 24 * BoxOfficeService.HOUR,
        pastYear: 30 * 24 * BoxOfficeService.HOUR,
        film: 12 * BoxOfficeService.HOUR,
        match: 30 * 24 * BoxOfficeService.HOUR,
        noMatch: 3 * 24 * BoxOfficeService.HOUR
    };
    /** The first year The Numbers' yearly tables are complete for. */
    static FIRST_YEAR = 1995;
    /** A page that has not answered by then counts as failed (the stale copy shows instead). */
    static FETCH_TIMEOUT_MS = 15000;
    /** TMDB searches at once for the whole page, however many tables ask. */
    static MATCH_CONCURRENCY = 4;

    constructor(options = {}) {
        this.storage = options.storage || (typeof chrome !== 'undefined' ? chrome.storage?.local : null);
        this.fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
        this.tmdbService = options.tmdbService || null;
        this.now = options.now || (() => Date.now());
        this.timeoutMs = options.timeoutMs || BoxOfficeService.FETCH_TIMEOUT_MS;
        this.inFlight = new Map();
        this.matchesPromise = null;
        // One queue of TMDB searches per service: visible rows go first, genre lookups after.
        this.matchQueue = [];
        this.matchJobs = new Map();
        this.activeMatches = 0;
    }

    // ----- text helpers -----

    static decodeEntities(value) {
        return String(value || '')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#0?39;|&apos;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&larr;/g, '←')
            .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
            .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
    }

    static text(html) {
        return this.decodeEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    }

    /** "$1,234,567" → 1234567; anything else → null. */
    static money(value) {
        const match = /-?\$?\s*([\d,]+(?:\.\d+)?)/.exec(this.text(value));
        if (!match) return null;
        const number = Number(match[1].replace(/,/g, ''));
        return Number.isFinite(number) ? number : null;
    }

    static integer(value) {
        const digits = this.text(value).replace(/[^\d-]/g, '');
        if (!digits || digits === '-') return null;
        const number = Number(digits);
        return Number.isFinite(number) ? number : null;
    }

    /** "+1,788%" → 1788, "-59%" → -59, empty → null. */
    static percent(value) {
        const match = /([+-]?[\d,]+(?:\.\d+)?)\s*%/.exec(this.text(value));
        return match ? Number(match[1].replace(/,/g, '')) : null;
    }

    static MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

    /** "November 20, 2026" or "Apr 4, 2025" → "2026-11-20"; anything else → null. */
    static isoDate(value) {
        const match = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})/.exec(this.text(value));
        if (!match) return null;
        const month = this.MONTHS[match[1].toLowerCase()];
        if (month === undefined) return null;
        return `${match[3]}-${String(month + 1).padStart(2, '0')}-${String(match[2]).padStart(2, '0')}`;
    }

    /**
     * A film's identity from its link: "/movie/Cat-in-the-Hat-The-(2026)" → the slug, the
     * year and a readable title, used when the link text is cut short ("The Force �").
     */
    static film(cellHtml) {
        const link = /<a[^>]*href="(\/movie\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(cellHtml || '');
        if (!link) return null;
        const slug = link[1].replace(/^\/movie\//, '');
        const yearMatch = /\((\d{4})(?:-[^)]*)?\)\s*$/.exec(slug);
        let fromSlug = slug.replace(/-?\([^)]*\)\s*$/, '').replace(/-/g, ' ').trim();
        // The Numbers moves a leading article to the end: "Cat in the Hat The".
        const article = /^(.*)\s(The|A|An)$/.exec(fromSlug);
        if (article) fromSlug = `${article[2]} ${article[1]}`;
        const shown = this.text(link[2]);
        const truncated = !shown || /[\uFFFD\u2026]|\.\.\.$/.test(shown);
        const title = truncated ? fromSlug : shown;
        const bracketed = /\(([^)]+)\)\s*$/.exec(title);
        return {
            slug,
            url: `${this.HOST}${link[1]}`,
            title,
            // The Numbers numbers Star Wars episodes in the title and adds the original
            // title in brackets ("Ne Zha 2 (哪吒之魔童闹海)"); TMDB's search wants neither.
            searchTitle: title.replace(/\bEp\.?\s+[IVXLC]+:?\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || title,
            // The original title The Numbers adds in brackets ("Buratino (Буратино)"), a
            // second way to find a film TMDB knows under another English name.
            nativeTitle: bracketed && /[^\u0020-\u024F]/.test(bracketed[1]) ? bracketed[1].trim() : null,
            year: yearMatch ? Number(yearMatch[1]) : null
        };
    }

    static tableBody(html, tableClass = null) {
        const source = String(html || '');
        const start = tableClass ? source.indexOf(`<table class="${tableClass}">`) : source.indexOf('<table');
        if (start < 0) return { rows: [], foot: '' };
        const end = source.indexOf('</table>', start);
        const table = source.slice(start, end < 0 ? undefined : end);
        const bodyStart = table.indexOf('<tbody>');
        const bodyEnd = table.indexOf('</tbody>');
        const body = bodyStart >= 0 ? table.slice(bodyStart, bodyEnd < 0 ? undefined : bodyEnd) : table;
        const rows = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
            .map(row => [...row[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)].map(cell => ({ attrs: cell[1], html: cell[2] })))
            .filter(cells => cells.length > 0);
        const footStart = table.indexOf('<tfoot>');
        return { rows, foot: footStart >= 0 ? table.slice(footStart) : '' };
    }

    // The Numbers cuts long distributor names in its tables ("20th Century Stud\u2026").
    static DISTRIBUTOR_NAMES = {
        '20th Century Stud': '20th Century Studios',
        'Searchlight Pictu': 'Searchlight Pictures',
        'Entertainment Stu': 'Entertainment Studios',
        'Broad Green Pictu': 'Broad Green Pictures',
        'Roadside Attracti': 'Roadside Attractions',
        'Cloudburst Entert': 'Cloudburst Entertainment',
        'Freestyle Releasi': 'Freestyle Releasing',
        'Faith Media Distr': 'Faith Media Distribution',
        'Sony Pictures Cla': 'Sony Pictures Classics',
        'Trafalgar Releasi': 'Trafalgar Releasing',
        'Briarcliff Entert': 'Briarcliff Entertainment',
        'AMC Theatres Dist': 'AMC Theatres Distribution',
        'Fathom Entertainm': 'Fathom Entertainment',
        'Ketchup Entertain': 'Ketchup Entertainment',
        'Moviegoers Entert': 'Moviegoers Entertainment',
        'Black Bear Pictur': 'Black Bear Pictures',
        'Vertical Entertai': 'Vertical Entertainment'
    };

    static distributorName(cellHtml) {
        const name = this.text(cellHtml);
        const cut = /^(.*?)\s*(?:\u2026|\.\.\.)$/.exec(name);
        return cut ? (this.DISTRIBUTOR_NAMES[cut[1]] || name) : name;
    }

    static heading(html) {
        const match = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(String(html || ''));
        return match ? this.text(match[1]) : '';
    }

    // ----- parsers -----

    /** The domestic weekend chart: every film reported, the total and the weekend before. */
    static parseWeekend(html) {
        const heading = this.heading(html);
        const { rows, foot } = this.tableBody(html, 'chart-desktop');
        const films = rows.map(cells => {
            if (cells.length < 9) return null;
            const film = this.film(cells[2].html);
            if (!film) return null;
            const previous = this.text(cells[1].html).replace(/[()]/g, '');
            const rank = this.integer(cells[0].html);
            return {
                ...film,
                rank,
                previousRank: /^\d+$/.test(previous) ? Number(previous) : null,
                isNew: previous.toLowerCase() === 'new',
                gross: this.money(cells[3].html),
                estimate: /chart_estimate/.test(cells[3].attrs),
                change: this.percent(cells[4].html),
                theaters: this.integer(cells[5].html),
                average: this.money(cells[6].html),
                total: this.money(cells[7].html),
                days: this.integer(cells[8].html)
            };
        }).filter(film => film && film.gross !== null);
        const previous = /href='(\/box-office-chart\/weekend\/(\d{4})\/(\d{2})\/(\d{2}))'[^>]*>\s*(?:&larr;|←)/.exec(String(html || ''));
        const totalMatch = /<b>\s*(\$[\d,]+)\s*<\/b>\s*<\/td>\s*<td[^>]*>\s*<b>\s*total box office/i.exec(foot);
        const reporting = /Reporting movies:\s*(\d+)/i.exec(foot);
        return {
            date: this.isoDate(heading),
            heading,
            films,
            total: totalMatch ? this.money(totalMatch[1]) : films.reduce((sum, film) => sum + (film.gross || 0), 0),
            reporting: reporting ? Number(reporting[1]) : films.length,
            previousPath: previous ? previous[1] : null,
            previousDate: previous ? `${previous[2]}-${previous[3]}-${previous[4]}` : null
        };
    }

    /** All-time worldwide records: worldwide, domestic and international grosses. */
    static parseWorldRecords(html) {
        const { rows } = this.tableBody(html);
        return rows.map(cells => {
            if (cells.length < 6) return null;
            const film = this.film(cells[1].html);
            if (!film) return null;
            return {
                ...film,
                rank: this.integer(cells[0].html),
                worldwide: this.money(cells[2].html),
                domestic: this.money(cells[3].html),
                international: this.money(cells[4].html),
                domesticShare: this.percent(cells[5].html)
            };
        }).filter(row => row && row.worldwide !== null);
    }

    /** All-time domestic records: release date, distributor, genre and gross. */
    static parseDomesticRecords(html) {
        const { rows } = this.tableBody(html);
        return rows.map(cells => {
            if (cells.length < 6) return null;
            const film = this.film(cells[1].html);
            if (!film) return null;
            return {
                ...film,
                rank: this.integer(cells[0].html),
                releaseDate: this.isoDate(cells[2].html),
                distributor: this.distributorName(cells[3].html),
                genre: this.text(cells[4].html),
                domestic: this.money(cells[5].html),
                tickets: this.integer(cells[6]?.html)
            };
        }).filter(row => row && row.domestic !== null);
    }

    /** A year's top 100 domestic grosses, each with its genre. */
    static parseYear(html) {
        const { rows } = this.tableBody(html);
        return rows.map(cells => {
            if (cells.length < 6) return null;
            const film = this.film(cells[1].html);
            if (!film) return null;
            return {
                ...film,
                rank: this.integer(cells[0].html),
                distributor: this.distributorName(cells[2].html),
                genre: this.text(cells[3].html),
                releaseDate: this.isoDate(cells[4].html),
                gross: this.money(cells[5].html),
                tickets: this.integer(cells[6]?.html)
            };
        }).filter(row => row && row.gross !== null);
    }

    /**
     * A film page's theatrical totals ("Theatrical Performance"). A film released only in
     * North America has no international row; its worldwide total is then the domestic one.
     */
    static parseFilmTotals(html) {
        const table = /<table\b[^>]*\bid\s*=\s*["']movie_finances["'][^>]*>([\s\S]*?)<\/table>/i.exec(String(html || ''));
        if (!table) return null;
        const amounts = {};
        for (const row of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
            const cells = [...row[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)];
            const label = this.text(cells[0]?.[2]).toLowerCase();
            const data = cells.find(cell => /\bclass\s*=\s*["'][^"']*\bdata\b/i.test(cell[1]));
            if (!data) continue;
            if (label === 'domestic box office') amounts.domestic = this.money(data[2]);
            else if (label === 'international box office') amounts.international = this.money(data[2]);
            else if (label === 'worldwide box office') amounts.worldwide = this.money(data[2]);
        }
        const worldwide = amounts.worldwide ?? (amounts.international == null ? amounts.domestic : null);
        if (worldwide == null) return null;
        return { worldwide, domestic: amounts.domestic ?? null, international: amounts.international ?? null };
    }

    /** Genre totals and shares from a year's films, largest first. */
    static genreTotals(films) {
        const byGenre = new Map();
        for (const film of films || []) {
            const genre = film.genre || 'Other';
            const entry = byGenre.get(genre) || { genre, gross: 0, films: [] };
            entry.gross += film.gross || 0;
            entry.films.push(film);
            byGenre.set(genre, entry);
        }
        const total = [...byGenre.values()].reduce((sum, entry) => sum + entry.gross, 0);
        return [...byGenre.values()]
            .map(entry => ({ ...entry, share: total > 0 ? entry.gross / total : 0, films: entry.films.sort((a, b) => b.gross - a.gross) }))
            .sort((a, b) => b.gross - a.gross);
    }

    // ----- fetching and cache -----

    /**
     * The page's HTML, or an error after timeoutMs: a site that never answers must not keep
     * a skeleton up forever or hold the year queue behind it. The body read counts too.
     */
    async fetchHtml(path) {
        if (!this.fetchImpl) throw new Error('BOX_OFFICE_FETCH_UNAVAILABLE');
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        let timer = null;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                controller?.abort();
                reject(new Error('BOX_OFFICE_TIMEOUT'));
            }, this.timeoutMs);
        });
        const request = (async () => {
            const response = await this.fetchImpl(`${BoxOfficeService.HOST}${path}`, {
                method: 'GET',
                credentials: 'omit',
                cache: 'no-store',
                headers: { Accept: 'text/html,application/xhtml+xml' },
                signal: controller?.signal
            });
            if (!response.ok) throw new Error(`BOX_OFFICE_HTTP_${response.status}`);
            return response.text();
        })();
        try {
            return await Promise.race([request, timeout]);
        } finally {
            clearTimeout(timer);
            request.catch(() => {});
        }
    }

    /** A parse with no films: a challenge page or new markup, never a real chart. */
    static isEmpty(data) {
        return Array.isArray(data) ? data.length === 0 : !(data?.films?.length);
    }

    async readCache(key) {
        if (!this.storage?.get) return null;
        const fullKey = `${BoxOfficeService.CACHE_PREFIX}${key}`;
        const stored = await this.storage.get(fullKey);
        return stored?.[fullKey] || null;
    }

    async writeCache(key, data) {
        if (!this.storage?.set) return;
        await this.storage.set({ [`${BoxOfficeService.CACHE_PREFIX}${key}`]: { data, fetchedAt: this.now() } });
    }

    /**
     * A parsed page from the cache while it is fresh, otherwise from the site. When the site
     * fails, the last copy is returned marked stale, so the page still shows something.
     */
    async load(key, path, parse, ttl, { force = false, belongs = null } = {}) {
        if (this.inFlight.has(key)) return this.inFlight.get(key);
        const promise = (async () => {
            const stored = await this.readCache(key);
            // A copy that is empty (saved before empties were refused) or of another page is no copy.
            const cached = stored && !BoxOfficeService.isEmpty(stored.data) && (!belongs || belongs(stored.data)) ? stored : null;
            const age = this.now() - Number(cached?.fetchedAt || 0);
            if (!force && cached && age >= 0 && age < ttl) return { data: cached.data, fetchedAt: cached.fetchedAt, stale: false };
            try {
                const data = parse(await this.fetchHtml(path));
                // Never overwrite a good copy with nothing.
                if (BoxOfficeService.isEmpty(data)) throw new Error('BOX_OFFICE_PARSE_EMPTY');
                await this.writeCache(key, data);
                return { data, fetchedAt: this.now(), stale: false };
            } catch (error) {
                if (cached) return { data: cached.data, fetchedAt: cached.fetchedAt, stale: true, error: error.message };
                throw error;
            }
        })().finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, promise);
        return promise;
    }

    getWeekend(options) {
        return this.load('weekend', BoxOfficeService.PATHS.weekend, html => BoxOfficeService.parseWeekend(html), BoxOfficeService.TTL.weekend, options);
    }

    /**
     * A past weekend never changes once its actuals are in; it keeps for the year cache's time.
     * Only the latest one asked for is kept (one key, checked by its path), so the cache
     * does not grow by a weekend a week.
     */
    getWeekendAt(path, options) {
        if (!/^\/box-office-chart\/weekend\/\d{4}\/\d{2}\/\d{2}$/.test(String(path || ''))) {
            return Promise.reject(new Error('BOX_OFFICE_BAD_PATH'));
        }
        this.dropDatedWeekends();
        return this.load('weekend_previous', path, html => ({ ...BoxOfficeService.parseWeekend(html), path }),
            BoxOfficeService.TTL.pastYear, { ...options, belongs: data => data?.path === path });
    }

    /** Earlier versions kept every past weekend under its own dated key; drop those once. */
    dropDatedWeekends() {
        if (this.datedWeekendsDropped || typeof this.storage?.getKeys !== 'function') return;
        this.datedWeekendsDropped = true;
        Promise.resolve(this.storage.getKeys())
            .then(keys => {
                const old = (keys || []).filter(key => /^box_office_v1_weekend_\d{4}-\d{2}-\d{2}$/.test(key));
                return old.length ? this.storage.remove(old) : null;
            })
            .catch(() => {});
    }

    getRecords(scope = 'world', options) {
        return scope === 'domestic'
            ? this.load('records_domestic', BoxOfficeService.PATHS.domesticRecords, html => BoxOfficeService.parseDomesticRecords(html), BoxOfficeService.TTL.records, options)
            : this.load('records_world', BoxOfficeService.PATHS.worldRecords, html => BoxOfficeService.parseWorldRecords(html), BoxOfficeService.TTL.records, options);
    }

    getYear(year, options) {
        const current = new Date(this.now()).getFullYear();
        const value = Number(year);
        if (!Number.isInteger(value) || value < BoxOfficeService.FIRST_YEAR || value > current) {
            return Promise.reject(new Error('BOX_OFFICE_BAD_YEAR'));
        }
        const ttl = value >= current - 1 ? BoxOfficeService.TTL.currentYear : BoxOfficeService.TTL.pastYear;
        return this.load(`year_${value}`, BoxOfficeService.PATHS.year(value), html => BoxOfficeService.parseYear(html), ttl, options);
    }

    /**
     * The 100 films released in a year that took the most worldwide: their whole run's
     * worldwide, US and Canada and international grosses. No genres; see worldGenre.
     */
    getWorldYear(year, options) {
        const current = new Date(this.now()).getFullYear();
        const value = Number(year);
        if (!Number.isInteger(value) || value < BoxOfficeService.FIRST_YEAR || value > current) {
            return Promise.reject(new Error('BOX_OFFICE_BAD_YEAR'));
        }
        // Films keep earning for a year or two after release.
        const ttl = value >= current - 2 ? BoxOfficeService.TTL.currentYear : BoxOfficeService.TTL.pastYear;
        return this.load(`world_year_${value}`, BoxOfficeService.PATHS.worldYear(value), html => BoxOfficeService.parseWorldRecords(html), ttl, options);
    }

    /**
     * One film's totals from its own page, for a film outside the yearly worldwide top 100.
     * All films share one cache entry, kept to the newest FILM_TOTALS_LIMIT. When the site
     * fails, the last copy is returned marked stale; with no copy the call fails.
     */
    async getFilmTotals(slug, { force = false } = {}) {
        if (!/^[^/?#\s]+$/.test(String(slug || ''))) throw new Error('BOX_OFFICE_BAD_SLUG');
        const key = `film_${slug}`;
        if (this.inFlight.has(key)) return this.inFlight.get(key);
        const storageKey = `${BoxOfficeService.CACHE_PREFIX}film_totals`;
        const promise = (async () => {
            const stored = this.storage?.get ? (await this.storage.get(storageKey))?.[storageKey] || {} : {};
            const cached = stored[slug];
            const age = this.now() - Number(cached?.fetchedAt || 0);
            if (!force && cached && age >= 0 && age < BoxOfficeService.TTL.film) return { data: cached.data, fetchedAt: cached.fetchedAt, stale: false };
            try {
                const data = BoxOfficeService.parseFilmTotals(await this.fetchHtml(`/movie/${slug}`));
                if (!data) throw new Error('BOX_OFFICE_PARSE_EMPTY');
                if (this.storage?.set) {
                    // Read again: other films may have been saved while this page loaded.
                    const latest = (await this.storage.get(storageKey))?.[storageKey] || {};
                    latest[slug] = { data, fetchedAt: this.now() };
                    const kept = Object.entries(latest)
                        .sort((a, b) => (b[1].fetchedAt || 0) - (a[1].fetchedAt || 0))
                        .slice(0, BoxOfficeService.FILM_TOTALS_LIMIT);
                    await this.storage.set({ [storageKey]: Object.fromEntries(kept) });
                }
                return { data, fetchedAt: this.now(), stale: false };
            } catch (error) {
                if (cached) return { data: cached.data, fetchedAt: cached.fetchedAt, stale: true, error: error.message };
                throw error;
            }
        })().finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, promise);
        return promise;
    }

    // TMDB genres in The Numbers' broader ones (animation and family films are Adventure there).
    static TMDB_GENRES = {
        28: 'Action', 12: 'Adventure', 16: 'Adventure', 10751: 'Adventure', 14: 'Adventure',
        878: 'Action', 35: 'Comedy', 80: 'Thriller/Suspense', 53: 'Thriller/Suspense',
        9648: 'Thriller/Suspense', 27: 'Horror', 18: 'Drama', 36: 'Drama', 10752: 'Drama',
        10749: 'Drama', 10402: 'Musical', 99: 'Documentary', 37: 'Western'
    };

    /**
     * A world film's genre: The Numbers' own from a US year table (the release year or the
     * next, by slug), else its first TMDB genre in The Numbers' terms. undefined means not
     * known yet (no TMDB answer); 'Other' means TMDB has nothing to go on.
     */
    static worldGenre(film, usGenres, match) {
        if (usGenres?.has(film.slug)) return usGenres.get(film.slug);
        if (match === undefined) return undefined;
        const first = (match?.genreIds || []).map(id => this.TMDB_GENRES[id]).find(Boolean);
        return first || 'Other';
    }

    // ----- a film's place -----

    /** "https://www.the-numbers.com/movie/Avatar-(2009)#tab=summary" → "Avatar-(2009)". */
    static slugFromUrl(url) {
        const match = /^https:\/\/www\.the-numbers\.com\/movie\/([^?#/]+)/.exec(String(url || ''));
        if (!match) return null;
        try { return decodeURIComponent(match[1]); } catch { return match[1]; }
    }

    /** The «Прокат» page, open on a tab with one film marked. */
    static pageUrl(tab = 'now', slug = null) {
        const query = slug ? `?film=${encodeURIComponent(slug)}` : '';
        const path = `src/pages/box-office/box-office.html${query}#${tab}`;
        return typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(path) : path;
    }

    /**
     * The film page for a TMDB match, opened the way Home's TMDB-only cards open it: the
     * film page finds the Kinopoisk entry itself.
     */
    static filmPageUrl(film, match) {
        const params = new URLSearchParams({
            resolveTmdbId: String(match.tmdbId),
            source: 'home-tmdb-only',
            title: match.title || film.title,
            originalTitle: match.originalTitle || film.title,
            year: String(match.year || film.year || ''),
            mediaType: 'movie'
        });
        const path = `src/pages/movie-details/movie-details.html?${params}`;
        return typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(path) : path;
    }

    /**
     * Where a film stands, by its The Numbers page: its rank in the current weekend chart
     * (asked only for films of this or last year), otherwise its place in the all-time
     * worldwide records, otherwise null. Both charts come from the cache when fresh.
     */
    async findChartPlace(sourceUrl, { year = null, titles = [] } = {}) {
        const slug = BoxOfficeService.slugFromUrl(sourceUrl);
        const wanted = new Set((titles || []).map(title => BoxOfficeService.normalizeTitle(title)).filter(Boolean));
        if (!slug && (!wanted.size || !year)) return null;
        // The Numbers' own page when known; otherwise the same title within a year, since a
        // film without a found page (a new one, a moved article) can still be in the chart.
        const isFilm = entry => (slug
            ? entry.slug === slug
            : Boolean(entry.year) && Math.abs(entry.year - Number(year)) <= 1
                && (wanted.has(BoxOfficeService.normalizeTitle(entry.title)) || wanted.has(BoxOfficeService.normalizeTitle(entry.searchTitle))));
        const currentYear = new Date(this.now()).getFullYear();
        if (!year || Number(year) >= currentYear - 1) {
            try {
                const { data } = await this.getWeekend();
                const film = data.films.find(entry => entry.rank && isFilm(entry));
                if (film) return { kind: 'weekend', rank: film.rank, days: film.days, date: data.date, slug: film.slug };
            } catch { /* fall through to the records */ }
        }
        try {
            const { data } = await this.getRecords('world');
            const film = data.find(isFilm);
            if (film) return { kind: 'records', rank: film.rank, slug: film.slug };
        } catch { /* no place */ }
        return null;
    }

    // ----- TMDB matching -----

    static NUMBER_WORDS = {
        one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
        i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10'
    };

    /**
     * A title reduced to what both sites agree on: no case, accents, apostrophes (slugs drop
     * them: "Dead Mans Chest"), articles or "Episode I"; numbers as digits ("Part II",
     * "Fantastic Four", "Accountant\u00B2" read as "part 2", "fantastic 4", "accountant 2").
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

    /**
     * The TMDB result that is this film. The same title within a year of The Numbers' year
     * (or with no year to check) comes first. Without one, and only in the same year: a
     * TMDB title whose every word is in The Numbers' one ("Disney's Snow White" / "Snow
     * White", "F1: The Movie" / "F1"), or one sharing most words ("Sorcerer's" /
     * "Philosopher's Stone"). Nothing looser, so a film never gets a stranger's poster.
     */
    static pickMatch(film, candidates) {
        const wanted = this.normalizeTitle(film.searchTitle || film.title);
        if (!wanted) return null;
        const wantedWords = new Set(wanted.split(' '));
        const covers = (big, small) => [...small].every(word => big.has(word));
        const scored = (candidates || []).map(candidate => {
            const year = Number(String(candidate.release_date || '').slice(0, 4)) || null;
            const titles = [candidate.original_title, candidate.title, candidate.original_name, candidate.name]
                .map(title => this.normalizeTitle(title)).filter(Boolean);
            const exactYear = Boolean(film.year && year === film.year);
            const nearYear = Boolean(film.year && year && Math.abs(year - film.year) <= 1);
            if (titles.includes(wanted)) {
                // With The Numbers' year known, a TMDB entry without a date is a namesake, not this film.
                return (!film.year || nearYear) ? { candidate, rank: 2, exactYear } : null;
            }
            // Only The Numbers' title may hold extra words: "Superman & Lois" is not "Superman".
            const close = exactYear && titles.some(title => {
                const words = new Set(title.split(' '));
                if (covers(wantedWords, words)) return true;
                const shared = [...words].filter(word => wantedWords.has(word)).length;
                return shared / new Set([...words, ...wantedWords]).size >= 0.6;
            });
            return close ? { candidate, rank: 1, exactYear } : null;
        }).filter(Boolean);
        scored.sort((a, b) => b.rank - a.rank
            || Number(b.exactYear) - Number(a.exactYear)
            || (b.candidate.popularity || 0) - (a.candidate.popularity || 0));
        return scored[0]?.candidate || null;
    }

    /**
     * Find the film on TMDB. The Russian search gives Russian titles and posters, but for a
     * film made outside the English-speaking world it has only Russian and native-script
     * titles, none like The Numbers' English one, so the English search names it and the
     * Russian result with the same id is kept.
     */
    async findTmdbFilm(film) {
        const query = film.searchTitle || film.title;
        const search = (title, year, language) => this.tmdbService.searchByTitleYearCandidates(title, year, 'movie', { language });
        // A year The Numbers files under the North American release can be TMDB's year
        // before, so each search is tried with the year and then without it.
        for (const year of film.year ? [film.year, ''] : ['']) {
            const russian = await search(query, year, 'ru-RU');
            const picked = BoxOfficeService.pickMatch(film, russian);
            if (picked) return picked;
            const english = BoxOfficeService.pickMatch(film, await search(query, year, 'en-US'));
            if (english) {
                const sameFilm = russian.find(candidate => candidate.id === english.id)
                    || (await search(english.title || query, year, 'ru-RU').catch(() => [])).find(candidate => candidate.id === english.id);
                return sameFilm || english;
            }
        }
        // Last, the original title The Numbers gave in brackets, against TMDB's original title.
        if (film.nativeTitle) {
            const native = { ...film, title: film.nativeTitle, searchTitle: film.nativeTitle };
            for (const year of film.year ? [film.year, ''] : ['']) {
                const picked = BoxOfficeService.pickMatch(native, await search(film.nativeTitle, year, 'ru-RU'));
                if (picked) return picked;
            }
        }
        return null;
    }

    async readMatches() {
        if (!this.matchesPromise) {
            this.matchesPromise = (async () => {
                if (!this.storage?.get) return {};
                const stored = await this.storage.get(BoxOfficeService.MATCH_KEY);
                return stored?.[BoxOfficeService.MATCH_KEY] || {};
            })();
        }
        return this.matchesPromise;
    }

    async writeMatches(matches) {
        if (!this.storage?.set) return;
        // Keep the store bounded: the newest films only.
        const entries = Object.entries(matches).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, BoxOfficeService.MATCH_LIMIT);
        await this.storage.set({ [BoxOfficeService.MATCH_KEY]: Object.fromEntries(entries) });
        await this.storage.remove?.(BoxOfficeService.OLD_MATCH_KEYS)?.catch?.(() => {});
    }

    /**
     * TMDB details for each film, keyed by The Numbers slug: { tmdbId, title, originalTitle,
     * posterPath, genreIds, year } or null when no confident match. Known answers come from the cache;
     * the rest are searched a few at a time. onMatch is called as each answer arrives.
     */
    /**
     * One TMDB search for a film through the service's shared queue: at most
     * MATCH_CONCURRENCY at once for the whole page, a film asked twice is searched once,
     * and `first` puts it ahead of the waiting ones (rows on screen before genre lookups).
     */
    queueMatch(film, first = false) {
        const known = this.matchJobs.get(film.slug);
        if (known) {
            if (first) {
                const index = this.matchQueue.findIndex(job => job.film.slug === film.slug);
                if (index > 0) this.matchQueue.unshift(...this.matchQueue.splice(index, 1));
            }
            return known.promise;
        }
        const job = { film };
        job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
        this.matchJobs.set(film.slug, job);
        if (first) this.matchQueue.unshift(job);
        else this.matchQueue.push(job);
        this.pumpMatches();
        return job.promise;
    }

    pumpMatches() {
        while (this.activeMatches < BoxOfficeService.MATCH_CONCURRENCY && this.matchQueue.length) {
            const job = this.matchQueue.shift();
            this.activeMatches += 1;
            this.findTmdbFilm(job.film).then(job.resolve, job.reject).finally(() => {
                this.activeMatches -= 1;
                this.matchJobs.delete(job.film.slug);
                this.pumpMatches();
            });
        }
    }

    /**
     * `search: false` reads only the cache: no TMDB request, and `onKnown(slug, match)` hears
     * every cached answer, misses (null) included, so a page can use what it already knows.
     */
    async matchFilms(films, { onMatch = null, onKnown = null, first = false, search = true } = {}) {
        const matches = await this.readMatches();
        const now = this.now();
        const result = {};
        const pending = [];
        for (const film of films || []) {
            if (!film?.slug || result[film.slug] !== undefined) continue;
            const known = matches[film.slug];
            const ttl = known?.match ? BoxOfficeService.TTL.match : BoxOfficeService.TTL.noMatch;
            if (known && now - (known.at || 0) < ttl) {
                result[film.slug] = known.match || null;
                onKnown?.(film.slug, known.match || null);
            } else {
                result[film.slug] = null;
                pending.push(film);
            }
        }
        Object.entries(result).forEach(([slug, match]) => { if (match) onMatch?.(slug, match); });
        if (!search || !pending.length || !this.tmdbService?.searchByTitleYearCandidates) return result;

        let changed = false;
        await Promise.all(pending.map(film => this.queueMatch(film, first).then(picked => {
            const match = picked ? {
                tmdbId: picked.id,
                title: picked.title || picked.original_title || film.title,
                originalTitle: picked.original_title || film.title,
                posterPath: picked.poster_path || null,
                genreIds: Array.isArray(picked.genre_ids) ? picked.genre_ids : [],
                year: Number(String(picked.release_date || '').slice(0, 4)) || film.year || null
            } : null;
            matches[film.slug] = { match, at: this.now() };
            result[film.slug] = match;
            changed = true;
            if (match) onMatch?.(film.slug, match);
        }, () => {
            // TMDB is unavailable: leave the film unmatched without caching the miss.
        })));
        if (changed) await this.writeMatches(matches);
        return result;
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = BoxOfficeService;
if (typeof globalThis !== 'undefined') globalThis.BoxOfficeService = BoxOfficeService;
