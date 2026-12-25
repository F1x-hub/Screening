/**
 * Bookmarks page model: statuses, counts, filters, sorting, collections, the picker,
 * «Продолжить» from progress and the calendar snapshot, and «Что посмотреть?».
 */
import assert from 'node:assert/strict';
import * as Model from '../src/pages/bookmarks/bookmarksModel.js';
import Utils from '../src/shared/utils/Utils.js';
import progressModule from '../src/shared/services/ProgressService.js';

globalThis.Utils = Utils;
globalThis.ProgressService = progressModule.ProgressService;

const item = (id, fields = {}) => Model.toItem(id, { status: 'watched', movieTitle: `Title ${id}`, ...fields }, null);

// Statuses and items.
{
    assert.deepEqual(Model.normalizeStatus({ status: 'favorite' }), { status: 'watched', isFavorite: true });
    assert.deepEqual(Model.normalizeStatus({ status: 'watching', isFavorite: true }), { status: 'watching', isFavorite: true });
    assert.deepEqual(Model.normalizeStatus({ status: 'odd' }), { status: null, isFavorite: false });
    assert.deepEqual(Model.normalizeStatus(null), { status: null, isFavorite: false });

    assert.equal(Model.kindOf({ type: 'tv-series' }), 'series');
    assert.equal(Model.kindOf({}, { isSeries: true }), 'series');
    assert.equal(Model.kindOf({ type: 'movie' }), 'movie');

    const one = Model.toItem(1, { status: 'favorite', movieTitle: 'Дюна', updatedAt: { seconds: 2 } }, { alternativeName: 'Dune', year: 2021, kpRating: 7.8 }, 9);
    assert.deepEqual(
        [one.id, one.title, one.original, one.year, one.status, one.isFavorite, one.kp, one.myRating, one.updatedAt, one.inBookmarks],
        ['1', 'Дюна', 'Dune', 2021, 'watched', true, 7.8, 9, 2000, true]
    );
    const outside = Model.toItem(2, null, { name: 'Бегущий по лезвию' });
    assert.deepEqual([outside.title, outside.status, outside.inBookmarks], ['Бегущий по лезвию', null, false]);
    assert.equal(Model.toItem(3, null).title, '', 'a film without a name is not named by its number');

    // A film card: the first usable address, names of genres, nothing empty; both sources give one.
    const safe = url => (String(url).startsWith('https://ok/') ? url : '');
    assert.deepEqual(Model.filmCard({
        name: 'Начало', alternativeName: 'Inception', year: 2010, type: 'movie', isSeries: false, genres: [{ name: 'фантастика' }, 'боевик', {}],
        posterUrl: 'https://bad/1.jpg', poster: { url: 'https://ok/2.jpg' }, backdrop: { url: null }, movieLength: 148, kpRating: 0, rating: { kp: 8.7, imdb: 8.8 }
    }, safe), {
        name: 'Начало', alternativeName: 'Inception', year: 2010, type: 'movie', genres: ['фантастика', 'боевик'],
        posterUrl: 'https://ok/2.jpg', movieLength: 148, kpRating: 8.7, imdbRating: 8.8
    });
    assert.deepEqual(Model.filmCard({ kinopoiskId: 5, name: 'Аркейн', genres: [], posterUrl: null, year: 2021, mediaType: 'tv', ratingKp: 8.9 }),
        { name: 'Аркейн', year: 2021, type: 'tv-series', kpRating: 8.9 });
    assert.deepEqual(Model.filmCard({}), {});
    const posters = [[{ posterPath: 'https://bad/a.jpg' }, 'https://ok/film.jpg'], [{ posterPath: 'https://ok/own.jpg' }, 'https://ok/own.jpg'], [{}, 'https://ok/film.jpg']];
    for (const [bookmark, poster] of posters) assert.equal(Model.toItem(1, bookmark, { posterUrl: 'https://ok/film.jpg' }, 0, safe).poster, poster);

    assert.equal(Model.toMillis(5), 5);
    assert.equal(Model.toMillis({ toMillis: () => 7 }), 7);
    assert.equal(Model.toMillis('nonsense'), 0);
}

// Counts, filters, search and sort.
{
    const items = [
        item(1, { status: 'favorite', movieTitle: 'Ёлки', updatedAt: 1, releaseYear: 2010 }),
        item(2, { status: 'watching', movieTitle: 'Анора', type: 'tv-series', updatedAt: 3, releaseYear: 2024 }),
        item(3, { status: 'plan_to_watch', movieTitle: 'Бэтмен', movieTitleOriginal: 'The Batman', isFavorite: true, updatedAt: 2, releaseYear: 2022 }),
        Model.toItem(4, null, { name: 'Чужой' })
    ];
    assert.deepEqual(Model.countItems(items, 3), { all: 3, watching: 1, plan_to_watch: 1, watched: 1, favorite: 2, collections: 3 });
    const ids = list => list.map(entry => entry.id);
    assert.deepEqual(ids(Model.filterItems(items, { tab: 'favorite' })), ['1', '3']);
    assert.deepEqual(ids(Model.filterItems(items, { tab: 'watched' })), ['1']);
    assert.deepEqual(ids(Model.filterItems(items, { kind: 'series' })), ['2']);
    assert.deepEqual(ids(Model.filterItems(items, { query: 'batman' })), ['3'], 'the original title is searched');
    assert.deepEqual(ids(Model.filterItems(items, { query: 'елки' })), ['1'], '«ё» matches «е»');

    assert.deepEqual(ids(Model.sortItems(items.slice(0, 3), 'activity')), ['2', '3', '1']);
    assert.deepEqual(ids(Model.sortItems(items.slice(0, 3), 'title')), ['2', '3', '1']);
    assert.deepEqual(ids(Model.sortItems(items.slice(0, 3), 'year')), ['2', '3', '1']);
    const rated = [Model.toItem(5, { status: 'watched', movieTitle: 'Б' }, null, 6), Model.toItem(6, { status: 'watched', movieTitle: 'А' }, null, 9)];
    assert.deepEqual(ids(Model.sortItems(rated, 'mine')), ['6', '5']);

    const many = Array.from({ length: 60 }, (_, index) => index);
    assert.equal(Model.pageOf(many).length, Model.PAGE_SIZE);
    assert.equal(Model.pageOf(many, 96).length, 60);
}

// Collections and the picker.
{
    const collections = [
        { id: 'a', name: 'Аниме', movieIds: [1], updatedAt: 1 },
        { id: 'b', name: 'Боевики', movieIds: [2, 3, 4], updatedAt: { seconds: 5 } },
        { id: 'c', name: 'Вестерны', movieIds: [], createdAt: 3 },
        ...Array.from({ length: 4 }, (_, index) => ({ id: `x${index}`, name: `Список ${index}`, movieIds: [], updatedAt: 0 }))
    ];
    assert.deepEqual(Model.recentCollections(collections).map(entry => entry.id), ['b', 'c', 'a', 'x0', 'x1']);
    assert.equal(Model.recentCollections(collections).length, Model.RECENT_COLLECTIONS);
    assert.deepEqual(Model.sortCollections(collections, 'size').slice(0, 2).map(entry => entry.id), ['b', 'a']);
    assert.deepEqual(Model.sortCollections(collections, 'name', 'бо').map(entry => entry.id), ['b']);
    assert.equal(Model.inCollection(collections[1], '3'), true);
    assert.deepEqual(Model.collectionsOf(collections, 1).map(entry => entry.id), ['a']);

    const order = Model.pickerOrder(collections, 1);
    assert.deepEqual(order.slice(0, 2), ['a', 'b'], 'collections holding the film come first');
    assert.equal(Model.pickerOrder(collections)[0], 'b');
    const picker = changed => Model.pickerList(changed, '', order).list.map(entry => entry.id);
    assert.deepEqual(picker(collections), order);
    // A tick changes the collection, not its place under the pointer; a new collection comes first.
    assert.deepEqual(picker(collections.map(entry => (entry.id === 'c' ? { ...entry, movieIds: [1], updatedAt: 9000 } : entry))), order);
    assert.deepEqual(picker([...collections, { id: 'new', name: 'Новая', movieIds: [], updatedAt: 1 }]), ['new', ...order]);
    assert.equal(Model.pickerList(collections).canCreate, false);
    assert.equal(Model.pickerList(collections, 'Драмы').canCreate, true);
    assert.equal(Model.pickerList(collections, 'аниме').canCreate, false, 'an existing name is not offered again');
}

// «Продолжить»: progress, calendar labels, limits.
{
    const now = new Date(2026, 11, 2, 12);
    const events = [
        { kinoId: 10, season: 1, episode: 1, seasonEpisodes: 8, airDate: '2026-11-01' },
        { kinoId: 10, season: 1, episode: 8, seasonEpisodes: 8, airDate: '2026-12-04' },
        { kinoId: 11, season: 2, episode: 6, seasonEpisodes: 6, airDate: '2026-12-03' }
    ];
    const calendar = {
        events,
        missedEpisodes: (list, kinoId, progress) => ({ count: kinoId === 10 && progress.episode === 3 ? 2 : 0, events: [] }),
        nextEvent: (list, kinoId) => list.find(event => event.kinoId === kinoId && event.airDate > '2026-12-02') || null
    };
    const watching = (id, fields = {}) => Model.toItem(id, { status: 'watching', type: 'tv-series', movieTitle: `S${id}`, updatedAt: id, ...fields }, null);
    const items = [watching(10), watching(11), watching(12), watching(13, { type: 'movie' }), watching(14), item(15)];
    const progress = {
        10: { season: 1, episode: 3, timestamp: 600, duration: 2400, updatedAt: 50 },
        11: { season: 2, episode: 6, completed: true, updatedAt: 40 },
        13: { timestamp: 1800, duration: 7200, updatedAt: 30 }
    };
    const cards = Model.continueCards(items, progress, calendar, { now });
    assert.deepEqual(cards.map(card => [card.item.id, card.variant, card.play]), [
        ['10', 'episode', true],
        ['11', 'done', false],
        ['13', 'movie', true],
        ['14', 'fresh', true]
    ], 'last watched first, at most four');
    assert.equal(cards[0].newCount, 2);
    assert.equal(cards[0].next.airDate, '2026-12-04');
    assert.equal(cards[0].seasonEpisodes, 8);
    assert.deepEqual([cards[2].pct, cards[2].leftMin], [25, 90]);
    assert.equal(Model.totalNewEpisodes(items, progress, calendar, now), 2);

    // Without the calendar there are no labels, and a finished season stays as an episode card.
    const plain = Model.continueCards(items, progress, null, { now });
    assert.equal(plain.find(card => card.item.id === '11').variant, 'episode');
    assert.equal(Model.totalNewEpisodes(items, progress, null, now), 0);

    // A finished season with no next episode leaves the block.
    const quiet = { ...calendar, nextEvent: () => null };
    assert.equal(Model.continueCards(items, progress, quiet, { now }).some(card => card.item.id === '11'), false);

    // So does a film in its credits; one watched again is where it is, not finished.
    const film = (timestamp, fields = {}) => Model.continueCards([watching(13, { type: 'movie', releaseYear: 2020 })], { 13: { timestamp, duration: 7200, ...fields } }, null, { now })
        .map(card => [card.variant, card.pct, card.leftMin]);
    assert.deepEqual(film(7000), []);
    assert.deepEqual(film(1800, { completed: true }), [['movie', 25, 90]]);
    assert.deepEqual(film(0), [['fresh', 0, 0]]);

    // A throwing calendar helper does not break the block.
    const broken = { events, missedEpisodes: () => { throw new Error('x'); }, nextEvent: () => { throw new Error('x'); } };
    assert.equal(Model.continueCards(items, progress, broken, { now })[0].newCount, 0);

    // The episode the play button opens.
    const target = id => Model.playTarget(cards.find(card => card.item.id === id));
    assert.deepEqual(target('10'), { season: 1, episode: 3 }, 'in progress: the current episode');
    assert.deepEqual(target('14'), { season: 1, episode: 1 }, 'no progress: S1E1');
    assert.equal(target('13'), null, 'a film has none');
    const seriesItem = watching(20);
    assert.deepEqual(Model.playTarget({ item: seriesItem, progress: { season: 2, episode: 4, completed: true } }), { season: 2, episode: 5 }, 'finished: the next one');
    assert.deepEqual(Model.playTarget({ item: seriesItem, progress: { season: 2, episode: 6, completed: true }, seasonEpisodes: 6 }), { season: 3, episode: 1 }, 'last of the season: the next season');
    assert.deepEqual(Model.playTarget({ item: seriesItem, progress: { episode: 2 } }), { season: 1, episode: 2 });
    assert.deepEqual(Model.playTarget({ item: seriesItem, progress: { season: 2, episode: 4, timestamp: 2300, duration: 2400 } }), { season: 2, episode: 5 }, 'left in the credits: the next one, as on the film page');

    assert.deepEqual(Model.progressShare({ completed: true }), { pct: 100, leftMin: 0, finished: true });
    assert.deepEqual(Model.progressShare(null, { kind: 'movie', length: 120 }), { pct: 0, leftMin: 0, finished: false });
    assert.deepEqual(Model.progressShare({ timestamp: 1800 }, { kind: 'movie', length: 120 }), { pct: 25, leftMin: 90, finished: false }, 'the catalogue gives the length');
    assert.equal(Model.daysUntil('2026-12-02', now), 0);
    assert.equal(Model.daysUntil('2026-12-05T00:00:00Z', now), 3);
    assert.equal(Model.daysUntil('soon', now), null);
}

// Plurals and «Что посмотреть?».
{
    assert.deepEqual([1, 3, 5, 21].map(n => Model.pluralCategory(n, 'ru')), ['one', 'few', 'many', 'one']);
    assert.deepEqual([1, 2].map(n => Model.pluralCategory(n, 'en')), ['one', 'other']);

    const pool = [
        item(1, { status: 'plan_to_watch' }),
        item(2, { status: 'plan_to_watch', type: 'tv-series' }),
        item(3, { status: 'watched' })
    ];
    assert.equal(Model.pickRandom(pool, { random: () => 0.99 }).id, '2');
    assert.equal(Model.pickRandom(pool, { kind: 'movie', random: () => 0.99 }).id, '1');
    assert.equal(Model.pickRandom([pool[2]]), null);
    // The last pick is skipped while another title exists, never two in a row.
    for (const roll of [0, 0.5, 0.99]) assert.equal(Model.pickRandom(pool, { exclude: '2', random: () => roll }).id, '1');
    assert.equal(Model.pickRandom(pool, { kind: 'movie', exclude: '1' }).id, '1', 'a single title is still offered');
    assert.deepEqual(Model.randomPool(pool, 'series').map(entry => entry.id), ['2']);
}

console.log('bookmarksModel: statuses, counts, filters, sort, collections, picker, continue, plurals, random pick — ok');
