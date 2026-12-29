const assert = require('node:assert/strict');
const BoxOfficeService = require('../src/shared/services/BoxOfficeService.js');

const NOW = Date.UTC(2026, 11, 29, 12);
const HOUR = 60 * 60 * 1000;
const memory = store => ({ get: async key => ({ [key]: store[key] }), set: async values => { Object.assign(store, structuredClone(values)); } });

const listed = (id, title, values = {}) => ({
    id, title, original_title: title, original_language: 'en', release_date: '2026-12-16', poster_path: `/${id}.jpg`, backdrop_path: null, genre_ids: [28], ...values
});
/** TMDB with these films: the lists hold no sums, a film's own page does. */
function tmdb(films, pages) {
    const asked = [];
    return {
        asked,
        async getJson(path, params) {
            asked.push([path, params]);
            await null;
            if (path === '/discover/movie') return { results: params.page === 1 ? films : [] };
            const page = pages[Number(path.split('/').pop())];
            if (page instanceof Error) throw page;
            return page === undefined ? null : page;
        }
    };
}

(async () => {
    const films = [
        listed(1, 'Мстители: Доктор Дум', { original_title: 'Avengers: Doomsday', genre_ids: [878, 28, 12] }),
        listed(2, '飞驰人生3', { original_language: 'zh', genre_ids: [18, 35], release_date: '2026-11-17' }),
        listed(3, 'Прыгуны', { original_title: 'Hoppers', genre_ids: [12, 16] }),
        listed(4, 'No sum yet'),
        listed(5, 'Gone from TMDB')
    ];
    const pages = {
        1: { title: 'Avengers: Doomsday', revenue: 1545e6, budget: 400e6, runtime: 152 },
        2: { title: 'Pegasus 3', revenue: 656e6, budget: 0, runtime: 0 },
        3: { title: 'Hoppers', revenue: 700e6, budget: 150e6, runtime: 100 },
        4: { title: 'No sum yet', revenue: 0, budget: 0, runtime: 90 }
    };

    // A chart: the sums come from the films' pages, which also set the order.
    {
        const store = {};
        const service = tmdb(films, pages);
        const box = new BoxOfficeService({ tmdbService: service, storage: memory(store), now: () => NOW });
        const { data, stale } = await box.getChart('now');
        assert.equal(stale, false);
        assert.deepEqual(data.map(film => [film.rank, film.id, film.worldwide]), [[1, 1, 1545e6], [2, 3, 700e6], [3, 2, 656e6]], 'by gross; no sum or no page, no place');
        assert.deepEqual([data[0].title, data[0].titleRu, data[0].year, data[0].budget, data[0].minutes, data[0].genre], ['Avengers: Doomsday', 'Мстители: Доктор Дум', 2026, 400e6, 152, 'action']);
        assert.deepEqual([data[2].titleRu, data[2].budget, data[2].minutes], ['Pegasus 3', null, null], 'the English title stands in for an untranslated one');
        assert.equal(data[1].genre, 'animation', 'a cartoon is a cartoon whatever comes first');
        const [, params] = service.asked[0];
        assert.deepEqual([params['primary_release_date.gte'], params['primary_release_date.lte']], ['2026-10-30', '2026-12-29']);
        assert.equal(params['vote_count.gte'], 3, 'invented films have no votes');

        // Fresh, it costs nothing; asked for twice at once, it is read once.
        const before = service.asked.length;
        await box.getChart('now');
        assert.equal(service.asked.length, before);
        await Promise.all([box.getChart('now', { force: true }), box.getChart('now', { force: true })]);
        assert.equal(service.asked.length, before * 2);
    }

    // Years and records are a hundred films each; a year that has not come is no chart.
    {
        const service = tmdb(films, pages);
        const box = new BoxOfficeService({ tmdbService: service, storage: memory({}), now: () => NOW });
        await box.getChart(2025);
        assert.equal(service.asked.filter(([path]) => path === '/discover/movie').length, 5);
        assert.equal(service.asked[0][1].primary_release_year, 2025);
        assert.deepEqual([box.chart(2025).ttl, box.chart(2024).ttl], [24 * HOUR, 30 * 24 * HOUR]);
        await assert.rejects(box.getChart(2027), /BAD_CHART/);
        const finished = Object.keys(BoxOfficeService.YEAR_TOTALS).map(Number);
        assert.deepEqual([finished[0], finished.at(-1), finished.length], [2015, 2025, 11]);
    }

    // One failure is asked again; a real one gives the last copy marked stale, or fails without it.
    {
        const store = {};
        let failures = 1;
        const good = tmdb(films, pages);
        const service = { getJson: async (...args) => { if (failures > 0) { failures -= 1; throw new Error('TMDB HTTP error: 502'); } return good.getJson(...args); } };
        let now = NOW;
        const box = new BoxOfficeService({ tmdbService: service, storage: memory(store), now: () => now });
        assert.equal((await box.getChart('now')).data.length, 3);
        now += 13 * HOUR;
        failures = Infinity;
        const old = await box.getChart('now');
        assert.deepEqual([old.stale, old.fetchedAt, old.data.length], [true, NOW, 3]);
        await assert.rejects(box.getChart('records'), /502/);
        failures = 0;
        assert.equal((await box.getChart('now')).stale, false);

        // One film's page failing fails the chart: without it every rank below would be wrong.
        const broken = new BoxOfficeService({ tmdbService: tmdb(films, { ...pages, 3: new Error('TMDB HTTP error: 500') }), storage: memory({}), now: () => NOW });
        await assert.rejects(broken.getChart('now'), /500/);
        // Nothing found never replaces a good copy.
        const empty = new BoxOfficeService({ tmdbService: tmdb([], {}), storage: memory(store), now: () => now + 13 * HOUR });
        assert.equal((await empty.getChart('now')).stale, true);
        await assert.rejects(new BoxOfficeService({ tmdbService: tmdb([], {}), storage: memory({}), now: () => NOW }).getChart(2026), /BOX_OFFICE_EMPTY/);
    }

    // A film's place: the new films for a recent one, else the records, which only a big film reads.
    {
        const store = {};
        const service = tmdb(films, pages);
        const box = new BoxOfficeService({ tmdbService: service, storage: memory(store), now: () => NOW });
        assert.deepEqual(await box.findPlace({ titles: ['Pegasus 3'], year: 2026 }), { kind: 'now', rank: 3, id: 2 });
        assert.deepEqual(await box.findPlace({ tmdbId: '3', year: 2026 }), { kind: 'now', rank: 2, id: 3 });
        const asked = service.asked.length;
        assert.equal(await box.findPlace({ titles: ['Avengers: Doomsday'], year: 2012, worldwide: 50e6 }), null);
        assert.equal(service.asked.length, asked, 'a small old film asks for nothing');
        assert.equal(await box.findPlace({ titles: ['Avengers: Doomsday'], year: 2012, worldwide: { value: 900e6, currency: '$' } }), null, 'a namesake of another year has no place');
        assert.ok(service.asked.length > asked);
        const records = store.box_office_v2_records;
        records.data = [{ ...records.data[0], id: 9, title: 'Avatar', titleRu: 'Аватар', originalTitle: 'Avatar', year: 2009, rank: 2 }];
        assert.deepEqual(await box.findPlace({ titles: ['Аватар'], year: 2009 }), { kind: 'records', rank: 2, id: 9 }, 'a copy at hand serves any film');
        assert.equal(await new BoxOfficeService({ storage: memory({}), now: () => NOW }).findPlace({ titles: ['Avatar'], year: 2026, worldwide: 1e9 }), null, 'no TMDB, no place and no error');
    }

    // How a film's gross grew: TMDB's change log by fortnights, then only the days since the last reading.
    {
        const film = { id: 1, releaseDate: '2026-12-10', worldwide: 1000 };
        const item = (time, value) => ({ time, value, action: 'updated' });
        const log = { '2026-12-10': [item('2026-12-14 09:00:00 UTC', 500), item('2026-12-13 08:00:00 UTC', 300)], '2026-12-24': [item('2026-12-25 07:00:00 UTC', 900), item('2026-12-26 07:00:00 UTC', 0)] };
        const asked = [];
        let isDown = false;
        const tmdbService = { getJson: async (path, params) => {
            asked.push([path, params.start_date, params.end_date]);
            if (isDown) throw new Error('offline');
            return { changes: [{ key: 'title', items: [item('2026-12-12 00:00:00 UTC', 'x')] }, { key: 'revenue', items: log[params.start_date] || [] }] };
        } };
        const store = {};
        let clock = NOW;
        const box = new BoxOfficeService({ storage: memory(store), tmdbService, now: () => clock });
        const edits = [['2026-12-13 08:00:00 UTC', 300], ['2026-12-14 09:00:00 UTC', 500], ['2026-12-25 07:00:00 UTC', 900]];
        assert.deepEqual(await box.getEdits([film]), { 1: edits });
        assert.deepEqual(asked, [['/movie/1/changes', '2026-12-10', '2026-12-23'], ['/movie/1/changes', '2026-12-24', '2026-12-29']]);
        await box.getEdits([film]);
        assert.equal(asked.length, 2, 'fresh for six hours');
        clock += 7 * HOUR;
        isDown = true;
        assert.deepEqual(await box.getEdits([film]), { 1: edits }, 'what was read stands in for a failure');
        isDown = false;
        log['2026-12-29'] = [item('2026-12-29 18:00:00 UTC', 1000)];
        asked.length = 0;
        assert.deepEqual((await box.getEdits([film]))[1].at(-1), ['2026-12-29 18:00:00 UTC', 1000]);
        assert.deepEqual(asked, [['/movie/1/changes', '2026-12-29', '2026-12-29']], 'only the days since');
    }

    // Every day in release has a sum: written ones as they are, the days between them on the way.
    {
        const film = { id: 1, releaseDate: '2026-12-16', worldwide: 1000 };
        const growth = (edits, values = {}, fetchedAt = Date.UTC(2026, 11, 20)) => BoxOfficeService.growth({ ...film, ...values }, edits, fetchedAt)
            .map(({ gross, isKnown }) => (isKnown ? gross : -gross));
        const day = (date, gross) => [`2026-12-${date} 09:00:00 UTC`, gross];
        assert.deepEqual(growth([]), [-200, -400, -600, -800, 1000]);
        assert.deepEqual(growth(undefined, { worldwide: 100 }, Date.UTC(2026, 11, 16)), [100]);
        assert.deepEqual(growth([day(17, 400), day(17, 500), day(18, 700)]), [-250, 500, 700, -850, 1000], 'the last sum of a day stands for it');
        assert.deepEqual(growth([day(16, 300), day(17, 5), day(18, 700), day(19, 90000)]), [300, -500, 700, -850, 1000], 'slips of the pen are left out');
        assert.deepEqual(growth([day(16, 300), day(17, 600), day(17, 550), day(18, 700)]), [300, 550, 700, -850, 1000], 'a correction wins');
        assert.deepEqual(growth([day(16, 300), day(18, 1000)]), [300, -650, 1000], 'the line ends on the day the last sum was written');
        assert.deepEqual(growth([day(15, 50), day(16, 300), day(28, 1000)]).length, 5, 'nothing before the premiere or after the chart');
    }

    // Links and titles.
    assert.equal(BoxOfficeService.pageUrl('records', 9), 'src/pages/box-office/box-office.html?film=9#records');
    assert.match(BoxOfficeService.filmPageUrl({ id: 9, titleRu: 'Аватар', originalTitle: 'Avatar', year: 2009 }), /resolveTmdbId=9&source=home-tmdb-only&.*originalTitle=Avatar&year=2009&mediaType=movie/);
    const same = (left, right) => assert.equal(BoxOfficeService.normalizeTitle(left), BoxOfficeService.normalizeTitle(right), `${left} / ${right}`);
    same('The Fantastic Four', 'Fantastic 4');
    same('Dune: Part Two', 'Dune Part II');
    same("Pirates of the Caribbean: Dead Man's Chest", 'Pirates of the Caribbean: Dead Mans Chest');
    same('Amélie', 'Amelie');

    console.log('Box office service tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
