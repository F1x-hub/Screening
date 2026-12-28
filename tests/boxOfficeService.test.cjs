const assert = require('assert');
const fs = require('fs');
const path = require('path');
const BoxOfficeService = require('../src/shared/services/BoxOfficeService.js');

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', 'the-numbers', name), 'utf8');
const memory = store => ({ get: async key => ({ [key]: store[key] }), set: async values => Object.assign(store, values) });

(async () => {
    // Weekend chart: ranks, the previous rank or «new», money, percentages and the total.
    const weekend = BoxOfficeService.parseWeekend(fixture('weekend.html'));
    assert.equal(weekend.date, '2026-11-20');
    assert.equal(weekend.previousPath, '/box-office-chart/weekend/2026/11/13');
    assert.equal(weekend.previousDate, '2026-11-13');
    assert.equal(weekend.total, 166569465, 'the total comes from the table foot, not the shown rows');
    assert.equal(weekend.reporting, 64);
    assert.equal(weekend.films.length, 14);
    const [first, second, third] = weekend.films;
    assert.deepEqual(
        { rank: first.rank, isNew: first.isNew, previousRank: first.previousRank, gross: first.gross, change: first.change, theaters: first.theaters, average: first.average, total: first.total, days: first.days, year: first.year },
        { rank: 1, isNew: true, previousRank: null, gross: 119318775, change: null, theaters: 4018, average: 29696, total: 119318775, days: 3, year: 2026 }
    );
    assert.equal(first.title, 'The Hunger Games: Sunrise on the Reaping');
    assert.equal(second.previousRank, null, '«(-)» is a film back in the chart, not a new one');
    assert.equal(second.isNew, false);
    assert.equal(second.change, 1788);
    assert.equal(third.previousRank, 1);
    assert.equal(third.change, -59);
    assert.equal(weekend.films.find(film => film.slug === 'Godzilla-Minus-Zero-(2026-Japan)').year, 2026, 'a country in the slug keeps the year');
    assert.equal(weekend.films.some(film => film.estimate), true, 'estimated grosses are flagged');

    // Worldwide records, with a title the site cut short.
    const world = BoxOfficeService.parseWorldRecords(fixture('records-worldwide.html'));
    assert.equal(world.length, 8);
    assert.deepEqual(
        { rank: world[0].rank, title: world[0].title, worldwide: world[0].worldwide, domestic: world[0].domestic, international: world[0].international, share: world[0].domesticShare, year: world[0].year },
        { rank: 1, title: 'Avengers: Endgame', worldwide: 2942653044, domestic: 898471864, international: 2044181180, share: 30.5, year: 2019 }
    );
    const starWars = world.find(row => row.slug === 'Star-Wars-Ep-VII-The-Force-Awakens');
    assert.equal(starWars.title, 'Star Wars Ep VII The Force Awakens', 'a cut title falls back to the slug');
    assert.equal(starWars.year, null);
    assert.equal(starWars.searchTitle, 'Star Wars The Force Awakens', 'TMDB has no episode number in the title');

    // Domestic records and a year's top 100 carry the genre.
    const domestic = BoxOfficeService.parseDomesticRecords(fixture('records-domestic.html'));
    assert.equal(domestic[0].title, 'Spider-Man: Brand New Day');
    assert.equal(domestic[0].releaseDate, '2026-07-31');
    assert.equal(domestic[0].genre, 'Action');
    assert.equal(domestic[0].domestic, 959075158);

    const year = BoxOfficeService.parseYear(fixture('year-2025.html'));
    assert.equal(year.length, 12);
    assert.deepEqual(
        { title: year[0].title, genre: year[0].genre, distributor: year[0].distributor, releaseDate: year[0].releaseDate, gross: year[0].gross, tickets: year[0].tickets },
        { title: 'A Minecraft Movie', genre: 'Adventure', distributor: 'Warner Bros.', releaseDate: '2025-04-04', gross: 424087780, tickets: 35458844 }
    );
    assert.equal(year[1].title, 'Lilo & Stitch', 'entities are decoded');

    const genres = BoxOfficeService.genreTotals(year);
    const total = year.reduce((sum, film) => sum + film.gross, 0);
    assert.equal(genres.reduce((sum, genre) => sum + genre.gross, 0), total);
    assert.ok(Math.abs(genres.reduce((sum, genre) => sum + genre.share, 0) - 1) < 1e-9);
    assert.ok(genres.every((genre, i) => i === 0 || genres[i - 1].gross >= genre.gross), 'largest genre first');
    assert.ok(genres[0].films.every((film, i, list) => i === 0 || list[i - 1].gross >= film.gross));

    // Slug titles put the moved article back in front.
    assert.equal(BoxOfficeService.film('<a href="/movie/Cat-in-the-Hat-The-(2026)">The Cat in the Hat</a>').title, 'The Cat in the Hat');
    assert.equal(BoxOfficeService.film('<a href="/movie/Cat-in-the-Hat-The-(2026)">The Cat in …</a>').title, 'The Cat in the Hat');

    // Matching: same title and a near year, or nothing.
    const film = { title: 'Superman', searchTitle: 'Superman', year: 2025 };
    assert.equal(BoxOfficeService.pickMatch(film, [
        { id: 1, title: 'Супермен', original_title: 'Superman', release_date: '1978-12-14', popularity: 50 },
        { id: 2, title: 'Супермен', original_title: 'Superman', release_date: '2025-07-09', popularity: 90 }
    ]).id, 2);
    assert.equal(BoxOfficeService.pickMatch(film, [{ id: 3, title: 'Superman & Lois', original_title: 'Superman & Lois', release_date: '2025-01-01' }]), null);
    assert.equal(BoxOfficeService.pickMatch({ title: 'The Cat in the Hat', year: 2026 }, [{ id: 4, original_title: 'Cat in the Hat', release_date: '2026-11-06' }]).id, 4, 'articles do not decide');

    // Titles as both sites write them read the same.
    const same = (a, b) => assert.equal(BoxOfficeService.normalizeTitle(a), BoxOfficeService.normalizeTitle(b), `${a} / ${b}`);
    same('Pirates of the Caribbean Dead Mans Chest', "Pirates of the Caribbean: Dead Man's Chest");
    same('Harry Potter and the Deathly Hallows Part II', 'Harry Potter and the Deathly Hallows: Part 2');
    same('Fantastic Four The First Steps', 'The Fantastic 4: First Steps');
    same('The Accountant 2', 'The Accountant²');
    same('Star Wars The Phantom Menace', 'Star Wars: Episode I - The Phantom Menace');
    assert.equal(BoxOfficeService.film('<a href="/movie/Ne-Zha-2-(2025-China)">Ne Zha 2 (哪吒之魔童闹海)</a>').searchTitle, 'Ne Zha 2');
    assert.equal(BoxOfficeService.film('<a href="/movie/Buratino-(2026-Russia)">Buratino (Буратино)</a>').nativeTitle, 'Буратино', 'the bracketed original title is kept');
    assert.equal(BoxOfficeService.film('<a href="/movie/Evil-Unbound-(2025-China)">Evil Unbound (731)</a>').nativeTitle, null, 'a bracketed number is no title');

    // Looser matches only in the same year, and only when The Numbers' title holds the extra words.
    const pick = (title, year, candidate) => BoxOfficeService.pickMatch({ title, year }, [candidate])?.id ?? null;
    assert.equal(pick('Disney’s Snow White', 2025, { id: 5, original_title: 'Snow White', release_date: '2025-03-19' }), 5);
    assert.equal(pick('F1: The Movie', 2025, { id: 6, original_title: 'F1', release_date: '2025-06-25' }), 6);
    assert.equal(pick('Harry Potter and the Sorcerers Stone', 2001, { id: 7, original_title: "Harry Potter and the Philosopher's Stone", release_date: '2001-11-16' }), 7);
    assert.equal(pick('F1: The Movie', 2024, { id: 6, original_title: 'F1', release_date: '2025-06-25' }), null, 'a looser match needs the same year');
    assert.equal(pick('Wicked', 2025, { id: 8, original_title: 'Wicked: For Good', release_date: '2025-11-19' }), null, 'a longer TMDB title is another film');
    assert.equal(pick('Snow White', null, { id: 5, original_title: 'Snow White and the Huntsman', release_date: '2012-05-30' }), null);

    // A non-English film: ru-RU has no English title, so en-US names it and the Russian result is kept.
    const searched = [];
    const foreign = new BoxOfficeService({
        storage: null,
        tmdbService: {
            searchByTitleYearCandidates: async (title, year, _type, { language } = {}) => {
                searched.push(`${language}:${year}`);
                const ru = { id: 9, title: 'Годзилла: Минус ноль', original_title: 'ゴジラ-0.0', release_date: '2026-11-03', poster_path: '/g.jpg' };
                const en = { ...ru, title: 'Godzilla Minus Zero' };
                return [language === 'en-US' ? en : ru];
            }
        }
    });
    const godzilla = await foreign.findTmdbFilm({ title: 'Godzilla Minus Zero', year: 2026 });
    assert.equal(godzilla.title, 'Годзилла: Минус ноль', 'the Russian title is shown');
    assert.deepEqual(searched, ['ru-RU:2026', 'en-US:2026']);

    // Cache: a fresh copy is used, a stale one is refreshed, and a failed refresh falls back.
    const store = {};
    const storage = { get: async key => ({ [key]: store[key] }), set: async values => Object.assign(store, values) };
    let now = 1_000_000;
    let calls = 0;
    let fail = false;
    const service = new BoxOfficeService({
        storage,
        now: () => now,
        fetchImpl: async url => {
            calls += 1;
            if (fail) return { ok: false, status: 503 };
            assert.equal(url, 'https://www.the-numbers.com/weekend-box-office-chart');
            return { ok: true, text: async () => fixture('weekend.html') };
        }
    });
    assert.equal((await service.getWeekend()).data.total, 166569465);
    await service.getWeekend();
    assert.equal(calls, 1, 'a fresh copy is not fetched again');
    now += BoxOfficeService.TTL.weekend + 1;
    fail = true;
    const stale = await service.getWeekend();
    assert.equal(calls, 2);
    assert.equal(stale.stale, true);
    assert.equal(stale.data.total, 166569465, 'the last copy shows while the site fails');
    await assert.rejects(service.getYear(1990), /BOX_OFFICE_BAD_YEAR/);
    await assert.rejects(service.getPastWeekend('../movie/x'), /BOX_OFFICE_BAD_DATE/);

    // Matches are searched once and remembered, misses too.
    let searches = 0;
    const matcher = new BoxOfficeService({
        storage,
        now: () => now,
        tmdbService: {
            searchByTitleYearCandidates: async (title) => {
                searches += 1;
                return title === 'Ebenezer' ? [{ id: 77, title: 'Эбенезер', original_title: 'Ebenezer', release_date: '2026-11-11', poster_path: '/p.jpg', backdrop_path: '/b.jpg', genre_ids: [27, 53] }] : [];
            }
        }
    });
    const films = [{ slug: 'Ebenezer-(2026)', title: 'Ebenezer', year: 2026 }, { slug: 'Nope-(2026)', title: 'Nope Nope', year: 2026 }];
    const seen = [];
    const matched = await matcher.matchFilms(films, { onMatch: slug => seen.push(slug) });
    assert.deepEqual(matched['Ebenezer-(2026)'], { tmdbId: 77, title: 'Эбенезер', originalTitle: 'Ebenezer', posterPath: '/p.jpg', backdropPath: '/b.jpg', genreIds: [27, 53], year: 2026 });

    // A world film's genre: The Numbers' US one first, else TMDB's in The Numbers' terms.
    const usGenres = new Map([['Ne-Zha-2-(2025-China)', 'Adventure']]);
    assert.equal(BoxOfficeService.worldGenre({ slug: 'Ne-Zha-2-(2025-China)' }, usGenres, undefined), 'Adventure');
    assert.equal(BoxOfficeService.worldGenre({ slug: 'Dead-To-Rights' }, usGenres, undefined), undefined, 'not known before TMDB answers');
    assert.equal(BoxOfficeService.worldGenre({ slug: 'Dead-To-Rights' }, usGenres, { genreIds: [10770, 36] }), 'Drama', 'the first genre The Numbers has a name for');
    assert.equal(BoxOfficeService.worldGenre({ slug: 'Boonie' }, usGenres, { genreIds: [16, 10751] }), 'Adventure', 'animation is Adventure there');
    assert.equal(BoxOfficeService.worldGenre({ slug: 'X' }, usGenres, null), 'Other', 'no TMDB match');
    assert.equal(BoxOfficeService.PATHS.worldYear(2025), '/box-office-records/worldwide/all-movies/cumulative/released-in-2025');
    assert.equal(matched['Nope-(2026)'], null);
    assert.deepEqual(seen, ['Ebenezer-(2026)']);
    const searchesAfterFirst = searches;
    const again = new BoxOfficeService({ storage, now: () => now, tmdbService: matcher.tmdbService });
    await again.matchFilms(films);
    assert.equal(searches, searchesAfterFirst, 'known matches and misses are not searched again');

    // A film's place: the weekend chart for a recent film, the records otherwise.
    assert.equal(BoxOfficeService.slugFromUrl('https://www.the-numbers.com/movie/Ebenezer-(2026)#tab=summary'), 'Ebenezer-(2026)');
    assert.equal(BoxOfficeService.slugFromUrl('https://example.com/movie/Ebenezer-(2026)'), null);
    assert.equal(BoxOfficeService.pageUrl('records', 'Avatar-(2009)'), 'src/pages/box-office/box-office.html?film=Avatar-(2009)#records');
    const placeStore = {};
    const placeService = new BoxOfficeService({
        storage: { get: async key => ({ [key]: placeStore[key] }), set: async values => Object.assign(placeStore, values) },
        now: () => new Date('2026-11-28T12:00:00Z').getTime(),
        fetchImpl: async url => ({ ok: true, text: async () => fixture(url.includes('weekend') ? 'weekend.html' : 'records-worldwide.html') })
    });
    assert.deepEqual(await placeService.findChartPlace('https://www.the-numbers.com/movie/Ebenezer-(2026)', { year: 2026 }),
        { kind: 'weekend', rank: 3, days: 10, date: '2026-11-20', slug: 'Ebenezer-(2026)' });
    assert.deepEqual(await placeService.findChartPlace('https://www.the-numbers.com/movie/Avatar-(2009)', { year: 2009 }),
        { kind: 'records', rank: 2, slug: 'Avatar-(2009)' });
    assert.equal(await placeService.findChartPlace('https://www.the-numbers.com/movie/Nobody-(2001)', { year: 2001 }), null);
    assert.deepEqual(await placeService.findChartPlace(null, { year: 2026, titles: ['Голодные игры', 'The Hunger Games: Sunrise on the Reaping'] }),
        { kind: 'weekend', rank: 1, days: 3, date: '2026-11-20', slug: 'Hunger-Games-The-Sunrise-on-the-Reaping-(2026)' },
        'without The Numbers page the title and year find the film');
    assert.equal(await placeService.findChartPlace(null, { year: 2010, titles: ['The Hunger Games: Sunrise on the Reaping'] }), null, 'a far year is another film');
    assert.equal(await placeService.findChartPlace(null, { titles: ['Ebenezer'] }), null, 'no year, no title guess');

    // An empty parse (a challenge page, new markup) is a failure: the good copy stays and shows.
    {
        const emptyStore = {};
        let clock = 5_000_000;
        let page = fixture('weekend.html');
        const emptyService = new BoxOfficeService({
            storage: { get: async key => ({ [key]: emptyStore[key] }), set: async values => Object.assign(emptyStore, values) },
            now: () => clock,
            fetchImpl: async () => ({ ok: true, text: async () => page })
        });
        await emptyService.getWeekend();
        page = '<html><body><h1>Just a moment...</h1></body></html>';
        clock += BoxOfficeService.TTL.weekend + 1;
        const fallback = await emptyService.getWeekend();
        assert.equal(fallback.stale, true, 'an empty page is not a fresh chart');
        assert.equal(fallback.error, 'BOX_OFFICE_PARSE_EMPTY');
        assert.equal(emptyStore.box_office_v1_weekend.data.films.length, 14, 'the good copy is not overwritten');
        const bare = new BoxOfficeService({ storage: null, fetchImpl: async () => ({ ok: true, text: async () => page }) });
        await assert.rejects(bare.getRecords('world'), /BOX_OFFICE_PARSE_EMPTY/, 'without a copy an empty page is an error');
    }

    // A site that never answers times out instead of keeping the skeleton up.
    {
        const hangStore = {};
        let clock = 9_000_000;
        let hang = false;
        let aborted = false;
        const hangService = new BoxOfficeService({
            storage: { get: async key => ({ [key]: hangStore[key] }), set: async values => Object.assign(hangStore, values) },
            now: () => clock,
            timeoutMs: 30,
            fetchImpl: async (_url, init) => {
                if (!hang) return { ok: true, text: async () => fixture('records-worldwide.html') };
                init.signal?.addEventListener('abort', () => { aborted = true; });
                return new Promise(() => {});
            }
        });
        await hangService.getRecords('world');
        hang = true;
        clock += BoxOfficeService.TTL.records + 1;
        const late = await hangService.getRecords('world');
        assert.equal(late.stale, true);
        assert.equal(late.error, 'BOX_OFFICE_TIMEOUT');
        assert.equal(aborted, true, 'the hanging request is aborted');
        const noCopy = new BoxOfficeService({ storage: null, timeoutMs: 30, fetchImpl: () => new Promise(() => {}) });
        await assert.rejects(noCopy.getYear(2025), /BOX_OFFICE_TIMEOUT/);
    }

    // A past weekend is asked for once: its chart is final when it was read two weeks later.
    {
        const pastStore = {};
        const fetched = [];
        let clock = Date.parse('2026-12-28T12:00:00Z');
        const past = new BoxOfficeService({
            storage: memory(pastStore),
            now: () => clock,
            fetchImpl: async url => { fetched.push(url); return { ok: true, text: async () => fixture('weekend.html') }; }
        });
        assert.equal(BoxOfficeService.weekendBefore('2026-01-02', 1), '2025-12-26');
        const chart = await past.getPastWeekend('2026-11-20');
        assert.equal(chart.total, 166569465);
        assert.deepEqual(fetched, ['https://www.the-numbers.com/box-office-chart/weekend/2026/11/20']);
        clock += 60 * 24 * BoxOfficeService.HOUR;
        await past.getPastWeekend('2026-11-20');
        assert.equal(fetched.length, 1, 'a final chart is not asked for again, estimates in it or not');
        assert.deepEqual(Object.keys(await past.keptWeekends()), ['2026-11-20'], 'the kept ones are read without a request');
        await assert.rejects(past.getPastWeekend('2026-11-13'), /PARSE_EMPTY/, 'a page of another weekend is not taken for this one');
        assert.equal(fetched.length, 2);
    }

    // One read within days, with estimates in it, is asked for again a day later; the copy stands in.
    {
        const pastStore = {};
        let fetched = 0;
        let failing = false;
        let clock = Date.parse('2026-11-24T12:00:00Z');
        const past = new BoxOfficeService({
            storage: memory(pastStore),
            now: () => clock,
            fetchImpl: async () => { fetched += 1; return failing ? { ok: false, status: 503 } : { ok: true, text: async () => fixture('weekend.html') }; }
        });
        await past.getPastWeekend('2026-11-20');
        clock += 2 * BoxOfficeService.HOUR;
        await past.getPastWeekend('2026-11-20');
        assert.equal(fetched, 1);
        clock += 24 * BoxOfficeService.HOUR;
        failing = true;
        assert.equal((await past.getPastWeekend('2026-11-20')).total, 166569465);
        assert.equal(fetched, 2);
    }

    // The site is asked one page at a time, with a pause; a chosen film goes ahead of those waiting.
    {
        const order = [];
        const starts = [];
        let running = 0;
        const polite = new BoxOfficeService({
            storage: null,
            gapMs: 40,
            fetchImpl: async url => {
                order.push(url.replace(BoxOfficeService.HOST, ''));
                starts.push(Date.now());
                running += 1;
                assert.equal(running, 1, 'never two requests at once');
                await new Promise(resolve => setTimeout(resolve, 5));
                running -= 1;
                return { ok: true, text: async () => fixture(url.includes('/movie/') ? 'film.html' : 'weekend.html') };
            }
        });
        await Promise.allSettled([polite.getWeekend(), polite.getPastWeekend('2026-11-20'), polite.getPastWeekend('2026-11-13'), polite.getFilm('A-(2026)')]);
        assert.deepEqual(order, ['/weekend-box-office-chart', '/movie/A-(2026)', '/box-office-chart/weekend/2026/11/20', '/box-office-chart/weekend/2026/11/13']);
        assert.ok(starts.every((time, i) => i === 0 || time - starts[i - 1] >= 35), 'a pause before each of the next ones');
        await polite.getRecords('world').catch(() => {});
        assert.ok(starts[4] - starts[3] >= 35, 'and before one asked for after the queue emptied');
    }

    // A refusal closes the site for every page of the extension for BLOCK_MS; only «Повторить» asks it.
    {
        const blockStore = {};
        let clock = Date.parse('2026-12-28T12:00:00Z');
        let status = 403;
        let fetched = 0;
        const options = {
            storage: memory(blockStore),
            now: () => clock,
            fetchImpl: async () => { fetched += 1; return { ok: status === 200, status, text: async () => fixture('weekend.html') }; }
        };
        await assert.rejects(new BoxOfficeService(options).getWeekend(), /HTTP_403/);
        await assert.rejects(new BoxOfficeService(options).getRecords('world'), /BLOCKED/);
        assert.equal(fetched, 1, 'nothing is asked after a refusal');
        assert.equal(BoxOfficeService.BLOCK_KEY, require('../src/shared/services/TheNumbersService.js').BLOCK_KEY, 'the film page keeps to it too');
        status = 200;
        assert.equal((await new BoxOfficeService(options).getWeekend({ force: true })).data.total, 166569465);
        assert.equal(fetched, 2);
        clock += BoxOfficeService.BLOCK_MS + 1;
        await new BoxOfficeService(options).getPastWeekend('2026-11-20');
        assert.equal(fetched, 3, 'the time is over');
        blockStore[BoxOfficeService.BLOCK_KEY] = clock + 10 * BoxOfficeService.BLOCK_MS;
        assert.equal(await new BoxOfficeService(options).isBlocked(), false, 'a clock set back does not close the site for longer');
    }

    // With The Numbers' year known, a TMDB namesake without a date is no match.
    assert.equal(pick('Frankenstein', 2025, { id: 10, original_title: 'Frankenstein', release_date: '' }), null);
    assert.equal(pick('Frankenstein', null, { id: 10, original_title: 'Frankenstein', release_date: '' }), 10, 'without a year to check the title decides');

    // One TMDB queue for the page: at most MATCH_CONCURRENCY searches, a film asked twice searched once.
    {
        let running = 0;
        let peak = 0;
        const searched = new Map();
        const queued = new BoxOfficeService({
            storage: null,
            tmdbService: {
                searchByTitleYearCandidates: async title => {
                    searched.set(title, (searched.get(title) || 0) + 1);
                    running += 1;
                    peak = Math.max(peak, running);
                    await new Promise(resolve => setTimeout(resolve, 5));
                    running -= 1;
                    return [];
                }
            }
        });
        const batch = (from, to) => Array.from({ length: to - from }, (_, i) => ({ slug: `F${from + i}`, title: `Film ${from + i}`, year: 2025 }));
        await Promise.all([queued.matchFilms(batch(0, 8)), queued.matchFilms(batch(4, 12), { first: true })]);
        assert.ok(peak <= BoxOfficeService.MATCH_CONCURRENCY, `at most ${BoxOfficeService.MATCH_CONCURRENCY} searches at once, saw ${peak}`);
        assert.equal(searched.get('Film 5'), 4, 'a film in both batches is searched once (ru/en, with and without the year)');
    }

    // A film's own page: sums, budget, running time, grosses by day (without the previews, which
    // the first Friday holds as well) and by country, the largest first and without the total.
    {
        const page = fixture('film.html');
        const film = BoxOfficeService.parseFilm(page);
        assert.deepEqual({ ...film, days: null, countries: null },
            { worldwide: 1545183377, domestic: 637183377, international: 908000000, budget: 400000000, minutes: 165, days: null, countries: null });
        assert.deepEqual(film.days[0], { date: '2026-12-18', gross: 182294375 });
        assert.equal(film.days.length, 4);
        assert.deepEqual(film.countries.map(country => country.name), ['Australia', 'Argentina', 'Belgium', 'Austria']);
        const tile = (label, shown, title = '') => `<p class="profile-hero-label">${label}</p><div class="v"${title && ` title="${title}"`}>${shown}</div>`;
        assert.equal(BoxOfficeService.parseFilm(tile('Domestic', '$4.1 million', '$4,100,250')).worldwide, 4100250, 'a film shown only in North America');
        assert.equal(BoxOfficeService.parseFilm(tile('Domestic', '$950,000')).domestic, 950000, 'a small sum is written in full');
        assert.equal(BoxOfficeService.parseFilm('<html>challenge</html>'), null);

        const filmStore = {};
        let now = 1_000_000;
        let failing = false;
        const fetched = [];
        const films = new BoxOfficeService({
            storage: memory(filmStore),
            now: () => now,
            fetchImpl: async url => {
                fetched.push(url);
                return failing ? { ok: false, status: 503 } : { ok: true, text: async () => page };
            }
        });
        assert.equal((await films.getFilm('Avengers-Doomsday-(2026)')).data.worldwide, 1545183377);
        assert.deepEqual(fetched, ['https://www.the-numbers.com/movie/Avengers-Doomsday-(2026)']);
        await films.getFilm('Avengers-Doomsday-(2026)');
        assert.equal(fetched.length, 1, 'a fresh copy is read from the cache');
        now += BoxOfficeService.TTL.film + 1;
        failing = true;
        const stale = await films.getFilm('Avengers-Doomsday-(2026)');
        assert.equal(stale.stale, true);
        assert.equal(stale.data.worldwide, 1545183377);
        await assert.rejects(films.getFilm('Unknown-(2026)'), /HTTP_503/);
        await assert.rejects(films.getFilm('../etc'), /BAD_SLUG/);
    }

    console.log('Box office service tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
