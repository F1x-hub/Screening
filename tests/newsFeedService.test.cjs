/**
 * NewsFeedService: reading the feed by days within the read budget, the browser cache,
 * opened item texts, settings normalization and storage, and the pure filters.
 */
const assert = require('assert');
const NewsFeedService = require('../src/shared/services/NewsFeedService.js');

const {
    normalizeNewsSettings, buildMineContext, isMine, keywordState, isSpoilerHidden,
    filterNewsItems, countNewItems, groupItemsByDay, visibleAlso
} = NewsFeedService;
const DEFAULTS = NewsFeedService.DEFAULT_SETTINGS;

function createDb(docs) {
    const store = new Map(Object.entries(docs));
    const reads = [];
    const writes = [];
    const docRef = path => ({
        async get() {
            reads.push(path);
            const data = store.get(path);
            return { exists: data !== undefined, data: () => (data === undefined ? undefined : structuredClone(data)) };
        },
        async set(data) {
            writes.push(path);
            store.set(path, structuredClone(data));
        },
        collection: name => ({ doc: id => docRef(`${path}/${name}/${id}`) })
    });
    return { reads, writes, store, collection: name => ({ doc: id => docRef(`${name}/${id}`) }) };
}

function createStorage() {
    const values = new Map();
    return {
        values,
        async get(keys) { return Object.fromEntries(keys.filter(key => values.has(key)).map(key => [key, structuredClone(values.get(key))])); },
        async set(entries) { for (const [key, value] of Object.entries(entries)) values.set(key, structuredClone(value)); },
        async remove(keys) { for (const key of keys) values.delete(key); }
    };
}

const T0 = Date.parse('2026-11-30T10:00:00Z');
const item = (id, extra = {}) => ({
    id, url: `https://variety.com/${id}`, sourceId: 'variety', title: `Story ${id}`, summary: '', lang: 'en',
    image: null, publishedAt: new Date(T0 - 60_000).toISOString(), category: 'movie', types: ['other'],
    outletCount: 1, also: [], titles: [], people: [], video: null, spoiler: { flagged: false }, bodyRef: null, ...extra
});

function feedDocs({ rev = 1 } = {}) {
    return {
        'newsFeed/head': {
            schemaVersion: 1, updatedAtMs: T0, top: ['n2'],
            days: [
                { day: '2026-11-30', count: 3, parts: [{ id: '2026-11-30_0', rev, count: 2 }, { id: '2026-11-30_1', rev: 1, count: 1 }], bodyParts: [{ id: '2026-11-30_0', rev: 1 }] },
                { day: '2026-11-29', count: 1, parts: [{ id: '2026-11-29_0', rev: 4, count: 1 }], bodyParts: [] }
            ],
            sources: [{ id: 'variety', name: 'Variety', status: 'ok' }, { id: 'thr', name: 'The Hollywood Reporter', status: 'down' }]
        },
        'newsDays/2026-11-30_0': { rev, items: [item('n1', { bodyRef: '2026-11-30_0' }), item('n2', { publishedAt: new Date(T0 - 1000).toISOString(), outletCount: 2, also: [{ sourceId: 'thr', url: 'https://thr/2', publishedAt: new Date(T0).toISOString() }] })] },
        'newsDays/2026-11-30_1': { rev: 1, items: [item('n3', { publishedAt: new Date(T0 - 5000).toISOString() })] },
        'newsDays/2026-11-29_0': { rev: 4, items: [item('n4', { publishedAt: '2026-11-29T12:00:00Z' })] },
        'newsBodies/2026-11-30_0': { bodies: { n1: 'First paragraph.\n\nSecond paragraph.' } }
    };
}

async function testReading() {
    let now = T0 + 60_000;
    const db = createDb(feedDocs());
    const storage = createStorage();
    const service = new NewsFeedService({ db, storage, now: () => now });

    // Opening the page: the head and the first day's two parts.
    const today = await service.getDay(0);
    assert.deepEqual(today.items.map(entry => entry.id), ['n2', 'n3', 'n1'], 'newest first across parts');
    assert.equal(today.done, false);
    assert.equal(db.reads.length, 3);

    // The next day: one more read. The same day again: none.
    const yesterday = await service.getDay(1);
    assert.deepEqual(yesterday.items.map(entry => entry.id), ['n4']);
    assert.equal(yesterday.done, true);
    await service.getDay(0);
    assert.equal(db.reads.length, 4);

    // Opening an item: one read for its text part, none the second time.
    assert.deepEqual(await service.getBody(today.items.find(entry => entry.id === 'n1')), ['First paragraph.', 'Second paragraph.']);
    assert.deepEqual(await service.getBody(today.items.find(entry => entry.id === 'n1')), ['First paragraph.', 'Second paragraph.']);
    assert.equal(await service.getBody(today.items.find(entry => entry.id === 'n2')), null, 'no bodyRef, no read');
    assert.equal(db.reads.length, 5);

    // A reopened page within the same server run reads nothing: head and parts are cached.
    now = T0 + 5 * 60_000;
    const reopened = new NewsFeedService({ db, storage, now: () => now });
    await reopened.getDay(0);
    await reopened.getBody(today.items.find(entry => entry.id === 'n1'));
    assert.equal(db.reads.length, 5, 'nothing is read before the next server run');

    // What the browser keeps goes on screen before anything is read, up to the first day it lacks.
    const { head, days } = await new NewsFeedService({ db: null, storage }).getKept(5);
    assert.deepEqual(days.map(day => [day.day, day.items.map(entry => entry.id)]), [['2026-11-30', ['n2', 'n3', 'n1']], ['2026-11-29', ['n4']]]);
    assert.equal(head.days.length, 2);
    const partial = createStorage();
    partial.values = new Map([...storage.values].filter(([key]) => !key.endsWith('2026-11-30_1')));
    assert.deepEqual((await new NewsFeedService({ db: null, storage: partial }).getKept()).days, [], 'half of a day is not shown');
    assert.deepEqual(await new NewsFeedService({ db: null, storage: createStorage() }).getKept(), { head: null, days: [] });

    // After the next run: the head again, and only the part whose revision changed.
    now = T0 + 11 * 60_000;
    const changed = feedDocs({ rev: 2 });
    changed['newsFeed/head'].updatedAtMs = T0 + 10 * 60_000;
    changed['newsDays/2026-11-30_0'].items.push(item('n5', { publishedAt: new Date(T0 + 9 * 60_000).toISOString() }));
    for (const [path, data] of Object.entries(changed)) db.store.set(path, data);
    const later = new NewsFeedService({ db, storage, now: () => now });
    const fresh = await later.getDay(0);
    assert.equal(fresh.items[0].id, 'n5');
    assert.deepEqual(db.reads.slice(5), ['newsFeed/head', 'newsDays/2026-11-30_0'], 'one head read and one changed part');

    assert.deepEqual((await later.getSources()).map(source => `${source.id}:${source.status}`), ['variety:ok', 'thr:down']);

    // Parts the head stops listing (older than 7 days) leave the browser cache.
    db.store.get('newsFeed/head').days.pop();
    db.store.get('newsFeed/head').updatedAtMs = T0 + 20 * 60_000;
    now = T0 + 21 * 60_000;
    await new NewsFeedService({ db, storage, now: () => now }).getHead();
    assert.equal(storage.values.has(`${NewsFeedService.STORAGE_KEYS.partPrefix}2026-11-29_0`), false);
    assert.equal(storage.values.has(`${NewsFeedService.STORAGE_KEYS.partPrefix}2026-11-30_0`), true);

    // An empty feed is a clear error, not an empty page that looks loaded.
    const empty = new NewsFeedService({ db: createDb({}), storage: createStorage(), now: () => now });
    await assert.rejects(() => empty.getHead(), { code: 'news/empty' });
}

async function testSettings() {
    const normalized = normalizeNewsSettings({
        categories: { anime: false, bogus: false },
        types: { rumor: false },
        sources: { ign: false, variety: true, 'Bad Id!': false },
        keywords: { show: ['  Dune ', 'dune', ''], hide: ['Kardashian'] },
        spoilers: { scope: 'everything' },
        view: { density: 'compact' },
        translation: { mode: 'auto_titles' }
    });
    assert.equal(normalized.categories.anime, false);
    assert.equal(normalized.categories.movie, true);
    assert.equal('bogus' in normalized.categories, false);
    assert.equal(normalized.types.rumor, false);
    assert.deepEqual(normalized.sources, { ign: false }, 'only switched-off, well-formed ids are kept');
    assert.deepEqual(normalized.keywords, { show: ['Dune'], hide: ['Kardashian'] });
    assert.equal(normalized.spoilers.scope, 'watching', 'unknown values fall back to the default');
    assert.deepEqual(
        { spacing: normalized.view.spacing, images: normalized.view.images, textSize: normalized.view.textSize, summary: normalized.view.summary },
        { spacing: 'dense', images: 'none', textSize: 'm', summary: true },
        'the old «Компактно» becomes tight rows without pictures'
    );
    assert.equal('density' in normalized.view, false);
    const chosen = normalizeNewsSettings({ view: { density: 'compact', textSize: 'l', spacing: 'roomy', images: 'top', summary: false } }).view;
    assert.deepEqual([chosen.textSize, chosen.spacing, chosen.images, chosen.summary], ['l', 'roomy', 'top', false], 'new choices win over the old switch');
    assert.equal(normalizeNewsSettings({ view: { textSize: 'xl', images: 'some' } }).view.textSize, 'm');
    assert.equal(normalizeNewsSettings(null).view.layout, 'issue', '«Выпуск» opens first');
    assert.equal(normalizeNewsSettings({ view: { layout: 'feed' } }).view.layout, 'feed');
    assert.equal(normalized.translation.mode, 'auto_titles');
    assert.deepEqual(normalizeNewsSettings(null), JSON.parse(JSON.stringify(DEFAULTS)));
    assert.ok(Object.isFrozen(DEFAULTS));

    // Saving writes the local copy and the profile mirror; loading prefers the newer one.
    const storage = createStorage();
    const db = createDb({});
    await NewsFeedService.saveSettings({ types: { rumor: false } }, { storage, db, uid: 'u1', now: 1000 });
    assert.deepEqual(db.writes, ['users/u1/settings/news']);
    assert.equal(storage.values.get('newsSettings').types.rumor, false);
    db.store.set('users/u1/settings/news', { settings: { types: { review: false } }, updatedAtMs: 5000 });
    const recent = await NewsFeedService.loadSettings({ storage, db, uid: 'u1', now: 2000 });
    assert.equal(recent.types.rumor, false, 'the profile is not read again within six hours');
    const synced = await NewsFeedService.loadSettings({ storage, db, uid: 'u1', now: 1000 + 7 * 60 * 60 * 1000 });
    assert.equal(synced.types.review, false, 'a newer profile copy wins');
    assert.equal(synced.types.rumor, true);
    const signedOut = await NewsFeedService.loadSettings({ storage: createStorage(), db: null });
    assert.deepEqual(signedOut, normalizeNewsSettings({}));
}

function testFilters() {
    const dune = { tmdbId: 693134, mediaType: 'movie', title: 'Dune: Part Three', titleRu: 'Дюна: Часть третья', year: 2026 };
    const severance = { tmdbId: 95396, mediaType: 'tv', title: 'Severance', titleRu: 'Разделение', year: 2022 };
    const items = [
        item('a', { titles: [dune], types: ['trailer'], category: 'movie', outletCount: 3, also: [{ sourceId: 'thr', url: 'https://thr/a' }, { sourceId: 'ign', url: 'https://ign/a' }] }),
        item('b', { titles: [severance], types: ['review'], category: 'tv', spoiler: { flagged: true, season: 2, episode: 5 } }),
        item('c', { sourceId: 'ign', url: 'https://ign/c', types: ['rumor'], category: 'other', title: 'Kardashian rumour' }),
        item('d', { category: 'anime', types: ['casting'], people: [{ tmdbId: 1190668, name: 'Kana Hanazawa' }] }),
        item('e', { sourceId: 'ign', url: 'https://ign/e', also: [{ sourceId: 'deadline', url: 'https://deadline/e' }], category: 'movie' })
    ];
    const favorites = [
        { movieId: 1, status: 'plan_to_watch', movieTitle: 'Dune: Part Three', releaseYear: 2026 },
        { movieId: 2, status: 'watching', movieTitle: 'Severance', movieTitleRu: 'Разделение', releaseYear: 2022 },
        { movieId: 3, status: 'watched', movieTitle: 'Old Film', releaseYear: 1990 }
    ];
    const context = buildMineContext({ favorites, followedPeople: [{ tmdbId: 1190668 }], progress: {} });
    assert.equal(isMine(items[0], context), true, 'a bookmark matches by name and year');
    assert.equal(isMine(items[1], context), true);
    assert.equal(isMine(items[3], context), true, 'a followed person counts');
    assert.equal(isMine(items[2], context), false);
    const withTmdb = buildMineContext({ favorites: [{ movieId: 9, tmdbId: 95396, mediaType: 'tv', status: 'favorite', movieTitle: 'Разделение' }] });
    assert.equal(isMine(items[1], withTmdb), true, 'a known TMDB id matches without names');
    assert.equal(isMine(items[0], buildMineContext({ favorites, settings: { mine: { lists: { plan_to_watch: false } } } })), false, 'lists can be left out of «моё»');
    assert.equal(isMine({ titles: [{ tmdbId: 1, mediaType: 'movie', title: 'Old Film', year: 1990 }] }, buildMineContext({ ratings: [{ movieId: 3, rating: 9, movieTitle: 'Old Film', releaseYear: 1990 }], settings: { mine: { highRated: true } } })), true);

    // Settings: categories, types, sources, words. The rest is counted, not lost.
    const settings = normalizeNewsSettings({ categories: { anime: false }, types: { rumor: false }, sources: { ign: false }, keywords: { hide: ['kardashian'] } });
    const result = filterNewsItems(items, settings, context);
    assert.deepEqual(result.items.map(entry => entry.id), ['a', 'b', 'e']);
    assert.equal(result.hidden.total, 2);
    assert.equal(result.hidden.category, 1);
    assert.equal(result.hidden.source, 1, 'c is from a switched-off source with no other outlet');
    const moved = result.items.find(entry => entry.id === 'e');
    assert.equal(moved.displaySourceId, 'deadline', 'a cluster of a switched-off source shows under its next outlet');
    assert.equal(moved.displayUrl, 'https://deadline/e');
    assert.equal(moved.visibleOutletCount, 1);
    const first = result.items.find(entry => entry.id === 'a');
    assert.deepEqual(first.visibleAlso.map(entry => entry.sourceId), ['thr']);
    assert.equal(first.visibleOutletCount, 2);
    assert.deepEqual(visibleAlso(items[0], settings).map(entry => entry.sourceId), ['thr']);

    // Show words: only matching items stay; hide words still win.
    const showDune = normalizeNewsSettings({ keywords: { show: ['дюна'], hide: ['trailer'] } });
    assert.equal(keywordState(items[0], showDune), 'show', 'a show word matches the linked title in Russian');
    assert.equal(keywordState(item('x', { title: 'Dune trailer' }), normalizeNewsSettings({ keywords: { show: ['dune'], hide: ['trailer'] } })), 'hide');
    assert.deepEqual(filterNewsItems(items, showDune, context).items.map(entry => entry.id), ['a']);
    assert.equal(keywordState(item('y', { title: 'Superdune' }), normalizeNewsSettings({ keywords: { hide: ['dune'] } })), 'none', 'whole words only');

    // Quick filters: one category, chosen types, «Только моё».
    assert.deepEqual(filterNewsItems(items, DEFAULTS, context, { category: 'tv' }).items.map(entry => entry.id), ['b']);
    assert.deepEqual(filterNewsItems(items, DEFAULTS, context, { types: ['trailer', 'casting'] }).items.map(entry => entry.id), ['a', 'd']);
    assert.deepEqual(filterNewsItems(items, DEFAULTS, context, { mineOnly: true }).items.map(entry => entry.id), ['a', 'b', 'd']);

    // Spoilers: blurred for «Смотрю» titles, unless the user is past that episode.
    assert.equal(isSpoilerHidden(items[1], DEFAULTS, context), true);
    const ahead = buildMineContext({ favorites, progress: { 'tmdb:tv:95396': { season: 2, episode: 6 } } });
    assert.equal(isSpoilerHidden(items[1], DEFAULTS, ahead), false);
    const behind = buildMineContext({ favorites, progress: { 'tmdb:tv:95396': { season: 2, episode: 4 } } });
    assert.equal(isSpoilerHidden(items[1], DEFAULTS, behind), true);
    assert.equal(isSpoilerHidden(items[1], normalizeNewsSettings({ spoilers: { hide: false } }), context), false);
    const notWatching = buildMineContext({ favorites: [] });
    assert.equal(isSpoilerHidden(items[1], DEFAULTS, notWatching), false, 'a title the user does not watch is not blurred by default');
    assert.equal(isSpoilerHidden(items[1], normalizeNewsSettings({ spoilers: { scope: 'all' } }), notWatching), true);
    assert.equal(filterNewsItems(items, DEFAULTS, context).items.find(entry => entry.id === 'b').spoilerHidden, true, 'spoilers are marked, not removed');

    // «Главное», new counts and day groups.
    const visible = filterNewsItems(items, DEFAULTS, context).items;
    assert.equal(countNewItems(items, T0 - 120_000), 5);
    assert.equal(countNewItems(items, T0), 0);
    const groups = groupItemsByDay([item('p', { publishedAt: '2026-11-29T21:30:00Z' }), item('q', { publishedAt: '2026-11-29T19:00:00Z' })], 'Asia/Tbilisi');
    assert.deepEqual(groups.map(group => group.day), ['2026-11-30', '2026-11-29'], 'days follow the viewer\'s time zone');
}

function testLanguagesAndKinds() {
    const { selectMainEntry, titleOrigin, originAllowed, RU_CIS_COUNTRIES } = NewsFeedService;

    // Version 1 settings gain languages, the preferred language, origin and kinds.
    const migrated = normalizeNewsSettings({ version: 1, types: { rumor: false }, sources: { ign: false } });
    assert.equal(migrated.version, 2);
    assert.deepEqual(migrated.languages, { en: true, ru: true });
    assert.equal(migrated.preferLang, 'ru');
    assert.deepEqual(migrated.origin, { foreign: true, ru_cis: false });
    assert.deepEqual(migrated.kinds, { editorial: true, blog: false, promo: false });
    assert.equal(migrated.types.digest, true);
    assert.equal(migrated.types.rumor, false, 'old choices survive');
    assert.equal(normalizeNewsSettings({ preferLang: 'de' }).preferLang, 'ru');
    assert.equal(DEFAULTS.version, 2);
    assert.ok(RU_CIS_COUNTRIES.includes('RU') && RU_CIS_COUNTRIES.includes('SU') && !RU_CIS_COUNTRIES.includes('US'));

    // One story in two languages: English first, then two Russian outlets.
    const story = item('s', {
        sourceId: 'variety', lang: 'en', kind: 'editorial', title: 'Starfighter Teaser', summary: 'English teaser',
        image: { url: 'https://v/en.jpg' }, publishedAt: '2026-11-30T10:00:00Z', bodyRef: '2026-11-30_0',
        also: [
            { sourceId: 'dtf', lang: 'ru', kind: 'blog', url: 'https://dtf/1', title: 'Тизер блогера', summary: 'Блог', publishedAt: '2026-11-30T10:30:00Z' },
            { sourceId: 'kgportal', lang: 'ru', kind: 'editorial', url: 'https://kg/1', title: 'Тизер «Звёздного истребителя»', summary: 'Русский анонс', image: { url: 'https://kg/ru.jpg' }, publishedAt: '2026-11-30T11:00:00Z' },
            { sourceId: 'thr', lang: 'en', kind: 'editorial', url: 'https://thr/1', title: 'Starfighter teaser (THR)', publishedAt: '2026-11-30T09:00:00Z' }
        ]
    });
    const lead = settings => selectMainEntry(story, settings).main;
    assert.equal(lead(DEFAULTS).sourceId, 'kgportal', "'ru' leads with a Russian publication; the DTF blog is off by default");
    assert.equal(lead({ kinds: { blog: true } }).sourceId, 'dtf', 'with blogs on, the earliest Russian one');
    assert.equal(lead({ preferLang: 'original' }).sourceId, 'thr', "'original': the earliest English one");
    assert.equal(lead({ preferLang: 'earliest' }).sourceId, 'thr');
    assert.equal(lead({ languages: { ru: false } }).sourceId, 'variety', 'Russian off: the stored main publication leads');
    assert.equal(lead({ languages: { en: false }, preferLang: 'original' }).sourceId, 'kgportal', 'no English one allowed: the stored main is off too, so the earliest allowed');
    assert.equal(lead({ sources: { kgportal: false } }).sourceId, 'variety', 'no allowed Russian one: the stored main leads');
    const none = selectMainEntry(story, { languages: { en: false, ru: false } });
    assert.equal(none.main, null);
    assert.equal(none.reason, 'language');
    assert.deepEqual(selectMainEntry(story, DEFAULTS).others.map(entry => entry.sourceId), ['variety', 'thr']);

    const shown = filterNewsItems([story], DEFAULTS).items[0];
    assert.equal(shown.displayTitle, 'Тизер «Звёздного истребителя»');
    assert.equal(shown.displaySummary, 'Русский анонс');
    assert.deepEqual(shown.displayImage, { url: 'https://kg/ru.jpg' });
    assert.equal(shown.displayLang, 'ru');
    assert.equal(shown.displayIsStoredMain, false, 'the stored text belongs to Variety, not to KG');
    assert.equal(shown.visibleOutletCount, 3);
    const original = filterNewsItems([story], { preferLang: 'original', sources: { thr: false } }).items[0];
    assert.equal(original.displaySourceId, 'variety');
    assert.equal(original.displayIsStoredMain, true);
    assert.equal(original.displaySummary, 'English teaser');

    // Kinds and languages hide whole clusters when no publication is left.
    const blogOnly = item('b', { sourceId: 'dtf', lang: 'ru', kind: 'blog' });
    const promo = item('p', { sourceId: 'dtf', lang: 'ru', kind: 'promo' });
    const english = item('e', { lang: 'en' });
    const result = filterNewsItems([blogOnly, promo, english], { languages: { en: false } });
    assert.deepEqual(result.items.map(entry => entry.id), []);
    assert.deepEqual([result.hidden.kind, result.hidden.language], [2, 1]);
    assert.deepEqual(filterNewsItems([blogOnly, promo], { kinds: { blog: true } }).items.map(entry => entry.id), ['b']);

    // Origin: Russian and CIS titles off by default; unknown countries and no title always pass.
    const russianFilm = { tmdbId: 1, mediaType: 'movie', title: 'Bremya', originCountries: ['RU'] };
    const soviet = { tmdbId: 2, mediaType: 'movie', title: 'Old', originCountries: ['SU'] };
    const coProduction = { tmdbId: 3, mediaType: 'movie', title: 'Co', originCountries: ['RU', 'FR'] };
    const american = { tmdbId: 4, mediaType: 'movie', title: 'US', originCountries: ['US'] };
    assert.equal(titleOrigin(russianFilm), 'ru_cis');
    assert.equal(titleOrigin(soviet), 'ru_cis');
    assert.equal(titleOrigin(coProduction), 'foreign', 'a co-production with a non-CIS country is foreign');
    assert.equal(titleOrigin({ originCountries: [] }), null);
    assert.equal(originAllowed(item('r', { titles: [russianFilm] }), DEFAULTS), false);
    assert.equal(originAllowed(item('r2', { titles: [russianFilm, american] }), DEFAULTS), true, 'one allowed title is enough');
    assert.equal(originAllowed(item('n', { titles: [] }), DEFAULTS), true);
    assert.equal(originAllowed(item('u', { titles: [{ tmdbId: 9, mediaType: 'tv', title: 'Unknown' }] }), DEFAULTS), true);
    assert.equal(originAllowed(item('r', { titles: [russianFilm] }), { origin: { ru_cis: true } }), true);
    const originResult = filterNewsItems([item('r', { titles: [russianFilm] }), item('n')], DEFAULTS);
    assert.deepEqual(originResult.items.map(entry => entry.id), ['n']);
    assert.equal(originResult.hidden.origin, 1);

    // Without a linked title the origin is read from the text and the outlet, so a Russian
    // outlet keeps its news about foreign films and loses the ones about Russian film.
    const { textOrigin, itemOrigins } = NewsFeedService;
    const ruItem = (title, extra = {}) => item('t', { sourceId: 'kinonews', lang: 'ru', title, summary: '', titles: [], ...extra });
    assert.equal(textOrigin(item('en', { lang: 'en', title: 'Russian film wins in Moscow' })), 'foreign', 'an English story is never guessed as Russian');
    assert.equal(textOrigin(ruItem('Вышел трейлер российского фильма «Бремя»')), 'ru_cis');
    assert.equal(textOrigin(ruItem('Минкультуры отказало фильму в прокатном удостоверении')), 'ru_cis');
    assert.equal(textOrigin(ruItem('Сергей Безруков сыграет в новой драме')), 'ru_cis', 'a Russian name');
    assert.equal(textOrigin(ruItem('Райан Гослинг снимется в продолжении «Драйва»')), 'foreign');
    assert.equal(textOrigin(ruItem('Marvel показала трейлер «Мстителей»')), 'foreign');
    assert.equal(textOrigin(ruItem('Кассовые сборы выходных: итоги проката', { sourceId: 'kinoteatr' })), 'ru_cis', 'an outlet about Russian film, nobody foreign named');
    assert.equal(textOrigin(ruItem('Райан Гослинг снимется в продолжении «Драйва»', { sourceId: 'kinoteatr' })), 'foreign', 'the same outlet about a foreign actor');
    assert.deepEqual(itemOrigins(ruItem('Вышел трейлер российского фильма', { titles: [american] })), ['foreign'], 'a linked title with known countries decides, not the text');
    const guessed = [ruItem('Вышел трейлер российского фильма «Бремя»'), { ...ruItem('Райан Гослинг снимется в продолжении «Драйва»'), id: 'f' }];
    assert.deepEqual(filterNewsItems(guessed, DEFAULTS).items.map(entry => entry.id), ['f'], '«Зарубежное»: the Russian outlet keeps its foreign news');
    assert.deepEqual(filterNewsItems(guessed, { origin: { foreign: false, ru_cis: true } }).items.map(entry => entry.id), ['t'], '«Россия и СНГ» alone');
    assert.deepEqual(filterNewsItems(guessed, { origin: { foreign: true, ru_cis: true } }).items.length, 2);
    assert.deepEqual(normalizeNewsSettings({ origin: { foreign: false, ru_cis: false } }).origin, { foreign: true, ru_cis: false }, 'both off would empty the feed: foreign comes back');

    // Digests are a type like the others.
    assert.deepEqual(filterNewsItems([item('d', { types: ['digest'] })], { types: { digest: false } }).items, []);
    // Keywords also see the other publications of a cluster.
    assert.equal(keywordState(story, normalizeNewsSettings({ keywords: { show: ['истребителя'] } })), 'show');
}

(async () => {
    await testReading();
    await testSettings();
    testFilters();
    testLanguagesAndKinds();
    console.log('newsFeedService tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
