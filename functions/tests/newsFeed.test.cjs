/**
 * «Новости» collector: parsing saved feeds (tests/fixtures/news, trimmed copies of the real
 * feeds from 2026-11-30), normalization, pictures, tagging, clustering, TMDB linking and its
 * cache, and the Firestore layout with conditional requests, feed health and retention.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { parseFeed, canonicalUrl, htmlToParagraphs } = require("../newsParser");
const { categorize, detectSpoiler, detectTypes, isRelevant } = require("../newsTagging");
const { buildIdf, findCluster, addToCluster, tokenize } = require("../newsClustering");
const { createNewsLinker, createTmdbClient, extractCandidates, MISS_RETRY_MS } = require("../newsTmdb");
const { runNewsCollector, dayKey, fetchFeed, sourceStatuses } = require("../newsCollector");
const { NEWS_SOURCES, getSourceById, listFeeds } = require("../newsSources");
const { extractPageMedia, extractPageText, fetchPageMedia, pageMediaAllowed } = require("../newsPageMedia");
const { createMemoryFirestore } = require("./helpers/memoryFirestore.cjs");

const FIXTURES = path.join(__dirname, "fixtures", "news");
const fixture = name => fs.readFileSync(path.join(FIXTURES, `${name}.xml`), "utf8");
const NOW = Date.parse("2026-11-30T06:00:00Z");
const HOUR = 60 * 60 * 1000;

function feedOf(sourceId, extra = {}) {
  const feed = listFeeds().find(entry => entry.id === sourceId) || listFeeds().find(entry => entry.sourceId === sourceId);
  return { ...feed, ...extra };
}

function parse(name, sourceId = name) {
  return parseFeed(fixture(name), feedOf(sourceId));
}

const YOUTUBE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <title>Warner Bros.</title>
 <entry>
  <id>yt:video:abc123XYZ_0</id>
  <yt:videoId>abc123XYZ_0</yt:videoId>
  <title>Dune: Part Three | Official Trailer</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=abc123XYZ_0"/>
  <published>2026-11-30T03:00:00+00:00</published>
  <media:group>
   <media:title>Dune: Part Three | Official Trailer</media:title>
   <media:thumbnail url="https://i4.ytimg.com/vi/abc123XYZ_0/hqdefault.jpg" width="480" height="360"/>
   <media:description>Dune: Part Three, only in theaters December 18.
#DuneMovie</media:description>
  </media:group>
 </entry>
 <entry>
  <id>yt:video:short000001</id>
  <yt:videoId>short000001</yt:videoId>
  <title>New trailer tomorrow.</title>
  <link rel="alternate" href="https://www.youtube.com/shorts/short000001"/>
  <published>2026-11-30T02:00:00+00:00</published>
 </entry>
 <entry>
  <id>yt:video:feature0001</id>
  <yt:videoId>feature0001</yt:videoId>
  <title>Real friends talk about Dune with you.</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=feature0001"/>
  <published>2026-11-30T01:00:00+00:00</published>
 </entry>
</feed>`;

async function testParsing() {
  // Variety: entities decoded, media:content picture, WordPress VIP width, no HTML.
  const variety = parse("variety");
  assert.equal(variety.length, 4);
  const bure = variety[0];
  assert.match(bure.title, /^Candace Cameron Bure Felt ‘Duped’ After Joining ‘The View’/);
  assert.equal(bure.url, "https://variety.com/2026/tv/news/candace-cameron-bure-the-view-politics-1236960587/");
  assert.equal(bure.image.url, "https://variety.com/wp-content/uploads/2026/11/GettyImages-2300114498.jpg?w=1000");
  assert.ok(bure.summary.length <= 300 && bure.summary.endsWith("…"), "the teaser is cut and keeps the ellipsis");
  assert.ok(!/[<>]|&#?\w+;/.test(bure.summary), "no HTML or entities in the teaser");
  assert.equal(bure.publishedAt, Date.parse("Mon, 30 Nov 2026 00:25:35 +0000"));
  assert.ok(bure.categories.includes("The View"));

  // THR has no pictures in RSS: image stays null, never an empty box.
  for (const item of parse("thr")) assert.equal(item.image, null);
  assert.match(parse("thr")[0].title, /^‘The Rookie’ Star Eric Winter/);

  // Screen Rant and Collider: enclosure pictures and content:encoded paragraphs.
  for (const item of [...parse("screenrant"), ...parse("collider")]) {
    assert.ok(item.image?.url.startsWith("https://static0."), `${item.title}: enclosure picture`);
    for (const paragraph of item.body || []) assert.ok(!/[<>]/.test(paragraph));
  }
  assert.ok(parse("collider")[0].emphasized.includes("Avengers: Doomsday"), "italic titles are kept for TMDB lookups");

  // /Film: content:encoded only repeats the teaser plus a picture, so there is no body.
  const slashfilm = parse("slashfilm");
  assert.equal(slashfilm[0].body, null);
  assert.match(slashfilm[0].image.url, /^https:\/\/www\.slashfilm\.com\/img\/gallery\//);

  // Den of Geek: «The post … appeared first on» is removed from teaser and body.
  for (const item of parse("denofgeek")) {
    assert.ok(!/appeared first on/i.test(item.summary));
    assert.ok(!(item.body || []).some(paragraph => /appeared first on/i.test(paragraph)));
    assert.ok(item.body.length > 3);
  }

  // ANN: <cite> in an escaped description becomes text and a lookup phrase.
  const ann = parse("ann");
  assert.equal(ann[0].summary, "Grand Theft Auto VI debuts at #1 with 200,759 copies sold");
  assert.deepEqual(ann[0].emphasized, ["Grand Theft Auto VI"]);
  assert.deepEqual(ann[0].categories, ["Games"]);

  // MyAnimeList: media:thumbnail as text, double-escaped &ensp;, tracking parameter dropped.
  const mal = parse("myanimelist");
  assert.ok(mal[0].image.url.startsWith("https://cdn.myanimelist.net/"));
  assert.ok(!mal[0].summary.includes("&ensp;") && !mal.some(item => item.url.includes("_location")));

  // Crunchyroll's news API feed: storyblok pictures and full text.
  const crunchyroll = parse("crunchyroll");
  assert.equal(crunchyroll.length, 3);
  assert.ok(crunchyroll.every(item => item.image && item.body?.length));
  assert.ok(crunchyroll[0].url.startsWith("https://crunchyroll.com/news/latest/2026/11/30/"));

  // YouTube: video id, a 4:3 thumbnail whose 16:9 crop is the video, description as text.
  const youtube = parseFeed(YOUTUBE_XML, feedOf("yt-warner"));
  assert.equal(youtube.length, 3);
  assert.deepEqual(youtube[0].video, { youtubeId: "abc123XYZ_0" });
  assert.equal(youtube[0].image.url, "https://i.ytimg.com/vi/abc123XYZ_0/hqdefault.jpg");
  assert.equal(youtube[0].url, "https://www.youtube.com/watch?v=abc123XYZ_0");

  // A trailer embedded in an article's HTML becomes the item's video; a plain YouTube link does not.
  const embedXml = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>T</title>
    <item><title>Teaser</title><link>https://example.com/teaser</link><pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>
      <content:encoded><![CDATA[<p>Watch it.</p><iframe width="560" src="https://www.youtube-nocookie.com/embed/AbCdEfGhI_1?rel=0"></iframe>]]></content:encoded></item>
    <item><title>Link only</title><link>https://example.com/link</link><pubDate>Mon, 30 Nov 2026 09:00:00 GMT</pubDate>
      <description><![CDATA[<p>See <a href="https://www.youtube.com/watch?v=ZZZZZZZZZZZ">here</a>.</p>]]></description></item>
  </channel></rss>`;
  const embedded = parseFeed(embedXml, feedOf("ign"));
  assert.deepEqual(embedded[0].video, { youtubeId: "AbCdEfGhI_1" });
  assert.equal(embedded[0].image.url, "https://i.ytimg.com/vi/AbCdEfGhI_1/hqdefault.jpg");
  assert.equal(embedded[1].video, null);

  // Not a feed: Crunchyroll's old address answers with the HTML site.
  assert.throws(() => parseFeed("<!doctype html><html><body>News</body></html>", feedOf("crunchyroll")), { code: "NEWS_NOT_A_FEED" });

  // Helpers.
  assert.equal(canonicalUrl("http://Example.com/a?utm_source=rss&id=2#top"), "https://example.com/a?id=2");
  assert.deepEqual(htmlToParagraphs("<p>One &amp; two</p><script>x()</script><p>Read more: elsewhere</p><img src=x width=1 height=1><p>Three</p>"), ["One & two", "Three"]);
}

function testTagging() {
  const ign = getSourceById("ign");
  const ignItems = parse("ign");
  const kept = ignItems.filter(item => isRelevant(item, ign)).map(item => item.title);
  assert.deepEqual(kept, ["Disney's Hexed Bombs in Theaters With $57 Million Box Office Debut"], "deals and games are dropped from IGN");

  const ann = getSourceById("ann");
  assert.equal(isRelevant(parse("ann")[0], ann), false, "ANN's games rankings are not anime news");
  assert.equal(isRelevant(parse("ann")[1], ann), true);

  const youtube = parseFeed(YOUTUBE_XML, feedOf("yt-warner"));
  const warner = getSourceById("yt-warner");
  assert.deepEqual(youtube.map(item => isRelevant(item, warner)), [true, false, false], "trailers only, no Shorts or featurettes");
  assert.deepEqual(detectTypes(youtube[0], { youtube: true }), ["trailer"]);

  const types = title => detectTypes({ title, summary: "", categories: [] });
  assert.deepEqual(types("Box Office: ‘Hexed’ Bombs with $32 Million"), ["box_office"]);
  assert.deepEqual(types("‘The Hunting Wives’ Review: Season 2 Reloads Without Slowing Down"), ["review"]);
  assert.deepEqual(types("‘The Bear’ Renewed for Season 5 at FX"), ["renewal"]);
  assert.deepEqual(types("Netflix Cancels ‘Dead Boy Detectives’ After One Season"), ["cancellation"]);
  assert.deepEqual(types("Zendaya Joins ‘Dune: Part Three’"), ["casting"]);
  assert.deepEqual(types("‘The Batman Part II’ Release Date Moves to October 2027"), ["release_date"]);
  assert.deepEqual(types("Marvel Reportedly Eyeing a New Blade Director"), ["rumor"]);
  assert.deepEqual(types("Cannes Film Festival Unveils 2027 Jury"), ["festival"]);
  assert.deepEqual(types("Rob Lowe Claims Director Encouraged Cast to “Have Sex With Each Other”"), ["other"], "the noun «cast» is not casting news");
  assert.deepEqual(types("David Fincher Says ‘Cliff Booth’ Could Be His Last Movie"), ["other"], "«could be» is not a rumour");
  assert.deepEqual(detectTypes({ title: "Oscar Isaac on His New Role", summary: "The Oscar-winning director…", categories: ["Reviews"] }), ["review"], "a review rubric counts, a teaser's award word does not");

  assert.equal(categorize({ title: "x", categories: ["TV"], url: "https://a/" }), "tv");
  assert.equal(categorize({ title: "x", categories: [], url: "https://www.hollywoodreporter.com/movies/movie-news/x/" }), "movie");
  assert.equal(categorize({ title: "x", categories: [], url: "https://a/", feedCategory: "anime" }), "anime");
  assert.equal(categorize({ title: "x", categories: ["TV"], url: "https://a/" }, [{ mediaType: "tv", anime: true }]), "anime");
  assert.equal(categorize({ title: "x", categories: ["Movies"], url: "https://a/" }, [{ mediaType: "tv" }]), "tv", "a linked title beats the rubric");
  assert.equal(categorize({ title: "John Wayne’s Name May Be Removed From an Airport", categories: ["News"], url: "https://deadline.com/2026/11/x/" }), "other");

  assert.deepEqual(detectSpoiler({ title: "‘Severance’ Season 2, Episode 5 Recap: The Twist" }), { flagged: true, season: 2, episode: 5 });
  assert.deepEqual(detectSpoiler({ title: "‘Stranger Things’ Season 5 Ending Explained" }), { flagged: true, season: 5 });
  assert.deepEqual(detectSpoiler({ title: "‘Stranger Things’ Season 5 Review", summary: "A spoiler-free look" }), { flagged: false });
  assert.deepEqual(detectSpoiler({ title: "Zendaya Joins ‘Dune: Part Three’" }), { flagged: false });
}

function prepared(items) {
  return items.map(item => ({ ...item, tokens: tokenize(item.title), types: detectTypes(item), titles: [] }));
}

function testClustering() {
  const items = prepared([
    ...parse("thr"), ...parse("thewrap"), ...parse("deadline"), ...parse("variety"),
    ...parse("ann"), ...parse("crunchyroll"), ...parse("animecorner"), ...parse("myanimelist"),
    ...parse("indiewire"), ...parse("ign"),
  ]);
  const idf = buildIdf(items.map(item => item.tokens));
  const clusters = [];
  for (const item of items.slice().sort((left, right) => left.publishedAt - right.publishedAt)) {
    const target = findCluster(item, clusters, idf);
    if (target) addToCluster(target, item);
    else clusters.push({ ...item, publishedAt: new Date(item.publishedAt).toISOString(), also: [], outletCount: 1, memberTokens: [item.tokens] });
  }
  const find = text => clusters.find(cluster => [cluster.title, ...cluster.also.map(entry => entry.title)].some(title => title.includes(text)));
  const sources = cluster => [cluster.sourceId, ...cluster.also.map(entry => entry.sourceId)].sort();

  assert.deepEqual(sources(find("Rob Lowe")), ["thewrap", "thr"]);
  assert.deepEqual(sources(find("Eric Winter")), ["deadline", "thr"]);
  assert.deepEqual(sources(find("Free Fire: Daybreak")), ["ann", "crunchyroll"]);
  assert.deepEqual(sources(find("Dengeki Daisy")), ["animecorner", "ann"]);
  assert.deepEqual(sources(find("Umineko")), ["ann", "myanimelist"]);
  assert.deepEqual(sources(find("Hexed")), ["ign", "indiewire"]);
  assert.equal(find("Umineko").outletCount, 2);
  assert.equal(find("Judi Dench").outletCount, 2, "Deadline and Variety on Judi Dench and M are one story");
  assert.equal(find("John Wayne").outletCount, 1);
  assert.equal(find("Candace Cameron Bure").outletCount, 1);
  assert.equal(find("Medaka Kuroiwa").outletCount, 1, "a story only one outlet wrote stays alone");
  // The earliest publication is the main one.
  const hexed = find("Hexed");
  assert.ok(Date.parse(hexed.also[0].publishedAt) >= Date.parse(hexed.publishedAt));
  // One outlet's two items are never merged, even with the same words.
  const sameSource = prepared([
    { sourceId: "variety", url: "https://a/1", title: "‘Dune: Part Three’ Trailer Arrives", publishedAt: NOW, categories: [] },
    { sourceId: "variety", url: "https://a/2", title: "‘Dune: Part Three’ Trailer Breakdown", publishedAt: NOW + HOUR, categories: [] },
  ]);
  const sameIdf = buildIdf(sameSource.map(item => item.tokens));
  const first = { ...sameSource[0], publishedAt: new Date(NOW).toISOString(), also: [], memberTokens: [sameSource[0].tokens] };
  assert.equal(findCluster(sameSource[1], [first], sameIdf), null);
}

async function testTmdb() {
  const candidates = extractCandidates({ title: "Zendaya Joins ‘Dune: Part Three’ as Alia", summary: "", categories: ["News", "Zendaya", "Dune: Part Three"] });
  assert.deepEqual(candidates.map(candidate => candidate.text), ["Dune: Part Three", "Zendaya"]);
  const collider = parse("collider")[0];
  const colliderCandidates = extractCandidates(collider).map(candidate => candidate.text);
  assert.ok(colliderCandidates.includes("Avengers: Doomsday"));
  assert.ok(!colliderCandidates.some(text => /^(movie news|action|plex)$/i.test(text)), "rubric and genre tags are not looked up");
  assert.deepEqual(extractCandidates({ title: "Dune: Part Three | Official Trailer" }).map(candidate => candidate.text), ["Dune: Part Three"]);
  assert.deepEqual(extractCandidates({ title: "Medaka Kuroiwa Is Impervious to My Charms Season 2 Unveils New Visual" }).map(candidate => candidate.text), ["Medaka Kuroiwa Is Impervious to My Charms"]);

  const calls = [];
  const answers = {
    "Dune: Part Three": { ok: true, data: { results: [
      { media_type: "movie", id: 2, title: "Dune: Part Three", popularity: 80, release_date: "2026-12-18", poster_path: "/p.jpg", backdrop_path: "/b.jpg", genre_ids: [878] },
      { media_type: "movie", id: 3, title: "Dune: Part Three", popularity: 1, release_date: "1999-01-01" },
    ] } },
    Zendaya: { ok: true, data: { results: [{ media_type: "person", id: 505710, name: "Zendaya", popularity: 40, known_for_department: "Acting" }] } },
    Frieren: { ok: true, data: { results: [{ media_type: "tv", id: 209867, name: "Frieren: Beyond Journey's End", original_name: "Frieren", popularity: 90, genre_ids: [16], origin_country: ["JP"], first_air_date: "2023-09-29" }] } },
    Nothing: { ok: true, data: { results: [] } },
    Broken: { ok: false, status: 500, data: null },
  };
  const request = async (pathName, params) => {
    calls.push(`${pathName}?${params.query || params.language}`);
    if (pathName === "/search/multi") return answers[params.query] || { ok: true, data: { results: [] } };
    if (pathName === "/movie/2") return { ok: true, data: { title: "Дюна: Часть третья", genres: [{ id: 878 }] } };
    if (pathName === "/tv/209867") return { ok: true, data: { name: "Фрирен", genres: [{ id: 16 }], original_language: "ja", origin_country: ["JP"] } };
    return { ok: false, data: null };
  };
  const linker = createNewsLinker({ request, maxRequests: 10, now: NOW });
  const linked = await linker.linkCandidates([
    { key: "dune part three", text: "Dune: Part Three" },
    { key: "zendaya", text: "Zendaya" },
    { key: "frieren", text: "Frieren" },
    { key: "nothing", text: "Nothing" },
    { key: "broken", text: "Broken" },
  ]);
  assert.deepEqual(linked.titles, [
    { tmdbId: 2, mediaType: "movie", title: "Dune: Part Three", titleRu: "Дюна: Часть третья", year: 2026, posterPath: "/p.jpg", backdropPath: "/b.jpg", originCountries: [] },
    { tmdbId: 209867, mediaType: "tv", title: "Frieren: Beyond Journey's End", titleRu: "Фрирен", year: 2023, anime: true, originCountries: ["JP"] },
  ], "the most popular exact match, with the Russian title and the anime flag");
  assert.deepEqual(linked.people, [{ tmdbId: 505710, name: "Zendaya" }]);
  assert.deepEqual(linked.pending.map(candidate => candidate.key), ["broken"], "a failed request waits for the next run");
  const cache = JSON.parse(linker.serialize());
  assert.equal(cache.nothing.retryAfter, NOW + MISS_RETRY_MS, "an empty answer is retried after three days, not kept forever");
  assert.equal(cache.broken, undefined, "a failed request is never cached");

  // Cached: no requests. An expired miss is asked again.
  const before = calls.length;
  const again = createNewsLinker({ request, cacheEntries: cache, now: NOW + HOUR });
  await again.linkCandidates([{ key: "dune part three", text: "Dune: Part Three" }, { key: "nothing", text: "Nothing" }]);
  assert.equal(calls.length, before);
  const later = createNewsLinker({ request, cacheEntries: cache, now: NOW + MISS_RETRY_MS + 1 });
  await later.linkCandidates([{ key: "nothing", text: "Nothing" }]);
  assert.equal(calls.length, before + 1);

  // Budget: what does not fit waits.
  const tight = createNewsLinker({ request, maxRequests: 1, now: NOW });
  const partial = await tight.linkCandidates([{ key: "zendaya", text: "Zendaya" }, { key: "frieren", text: "Frieren" }]);
  assert.deepEqual(partial.pending.map(candidate => candidate.key), ["frieren"]);
  assert.equal(tight.requestsUsed, 1);

  // Client: a rejected pool key moves on; the legacy secret only while no key is registered.
  const seen = [];
  const outcomes = [];
  const client = createTmdbClient({
    keyPool: {
      getActiveKeys: async () => ({ keys: [{ keyId: "a", value: "A" }, { keyId: "b", value: "B" }], registeredCount: 2 }),
      reportOutcome: outcome => outcomes.push(outcome),
    },
    getLegacySecretValue: () => "LEGACY",
    fetchImpl: async (url, options) => {
      seen.push(options.headers.Authorization);
      return seen.length === 1 ? { ok: false, status: 429 } : { ok: true, status: 200, json: async () => ({ results: [] }) };
    },
    logger: { warn() {} },
  });
  const answer = await client("/search/multi", { query: "x" });
  assert.equal(answer.ok, true);
  assert.deepEqual(seen, ["Bearer A", "Bearer B"]);
  assert.deepEqual(outcomes, [{ keyId: "a", outcome: "rejected" }, { keyId: "b", outcome: "success" }]);
  const legacyClient = createTmdbClient({
    keyPool: { getActiveKeys: async () => ({ keys: [], registeredCount: 1 }), reportOutcome() {} },
    getLegacySecretValue: () => "LEGACY",
    fetchImpl: async () => { throw new Error("must not be called"); },
  });
  assert.deepEqual(await legacyClient("/search/multi", {}), { ok: false, status: 503, data: null }, "a registered but unavailable pool never falls back to the legacy secret");
}

function fixtureServer({ fail = new Set(), html = new Set(), pages = new Map() } = {}) {
  const byUrl = new Map();
  const files = { variety: "variety", deadline: "deadline", thr: "thr", indiewire: "indiewire", thewrap: "thewrap", screenrant: "screenrant", collider: "collider", slashfilm: "slashfilm", denofgeek: "denofgeek", ign: "ign", ann: "ann", crunchyroll: "crunchyroll", myanimelist: "myanimelist", animecorner: "animecorner" };
  const russian = {
    dtf: ["dtf-new.json", "application/json; charset=utf-8"],
    "dtf-popular": ["dtf-popular.json", "application/json; charset=utf-8"],
    kgportal: ["kgportal.xml", "application/rss+xml"],
    filmru: ["filmru.xml", "application/rss+xml; charset=utf-8"],
    kinonews: ["kinonews.xml", "application/rss+xml; charset=UTF-8"],
    mirf: ["mirf.xml", "application/xml;charset=UTF-8"],
    shikimori: ["shikimori.xml", "application/rss+xml; charset=utf-8"],
    cinemaplex: ["cinemaplex.xml", "application/xml"],
    kinoteatr: ["kinoteatr.xml", "text/xml; charset=windows-1251"],
  };
  for (const feed of listFeeds()) {
    if (russian[feed.id]) {
      const [name, contentType] = russian[feed.id];
      byUrl.set(feed.url, { bytes: fs.readFileSync(path.join(FIXTURES, name)), contentType, etag: null });
    } else if (files[feed.id]) byUrl.set(feed.url, { body: fixture(files[feed.id]), etag: `"${feed.id}-1"` });
    else if (feed.id === "yt-warner") byUrl.set(feed.url, { body: YOUTUBE_XML, etag: null });
    else byUrl.set(feed.url, { body: '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>', etag: null });
  }
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    const entry = byUrl.get(String(url));
    const feedId = listFeeds().find(feed => feed.url === String(url))?.id;
    requests.push({ feedId, url: String(url), ifNoneMatch: options.headers?.["If-None-Match"] || null });
    const headers = new Map();
    if (!entry) {
      // An article page: the given HTML, otherwise «not found».
      const page = pages.get(String(url));
      const get = name => (name.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null);
      return { ok: Boolean(page), status: page ? 200 : 404, headers: { get }, text: async () => page || "" };
    }
    if (fail.has(feedId)) return { ok: false, status: 500, headers, text: async () => "" };
    if (html.has(feedId)) return { ok: true, status: 200, headers, text: async () => "<!doctype html><html></html>" };
    if (entry.etag && options.headers?.["If-None-Match"] === entry.etag) return { ok: false, status: 304, headers, text: async () => "" };
    if (entry.etag) headers.set("etag", entry.etag);
    if (entry.contentType) headers.set("content-type", entry.contentType);
    const get = name => headers.get(name.toLowerCase()) || null;
    if (entry.bytes) return { ok: true, status: 200, headers: { get }, arrayBuffer: async () => entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.length) };
    return { ok: true, status: 200, headers: { get }, text: async () => entry.body };
  };
  return { fetchImpl, requests };
}

const quiet = { warn() {}, log() {} };

async function testCollector() {
  const db = createMemoryFirestore();
  const server = fixtureServer({ fail: new Set(["indiewire"]), html: new Set(["crunchyroll"]) });
  const tmdbCalls = [];
  const request = async (pathName, params) => {
    tmdbCalls.push(pathName);
    if (pathName === "/search/multi" && params.query === "The Rookie") {
      return { ok: true, data: { results: [{ media_type: "tv", id: 79744, name: "The Rookie", popularity: 60, first_air_date: "2018-10-16" }] } };
    }
    if (pathName === "/tv/79744") return { ok: true, data: { name: "Новичок" } };
    return { ok: true, data: { results: [] } };
  };
  const first = await runNewsCollector({ db, fetchImpl: server.fetchImpl, request, now: () => NOW, logger: quiet, maxTmdbRequests: 200, maxPageRequests: 1000 });
  assert.equal(first.feedErrors, 2, "one failing and one HTML feed, each on its own");
  assert.ok(first.created > 20);

  const head = db.read("newsFeed/head");
  assert.equal(head.schemaVersion, 1);
  assert.equal(head.days[0].day, "2026-11-30");
  assert.ok(head.days.every((day, index, list) => index === 0 || list[index - 1].day > day.day), "days newest first");
  const items = head.days.flatMap(day => day.parts.flatMap(part => db.read(`newsDays/${part.id}`).items));
  assert.equal(items.length, head.days.reduce((total, day) => total + day.count, 0));
  const json = JSON.stringify(items);
  assert.ok(!json.includes("tokens") && !json.includes("_body") && !json.includes("_part"), "run-only fields are not stored");
  for (const item of items) {
    for (const field of ["id", "url", "sourceId", "title", "summary", "lang", "publishedAt", "category", "types", "outletCount", "also", "titles", "people", "spoiler"]) {
      assert.ok(field in item, `${item.title}: ${field}`);
    }
    assert.ok(item.summary.length <= 300);
    assert.equal(dayKey(Date.parse(item.publishedAt)) <= "2026-11-30", true);
  }
  const rookie = items.find(item => item.title.includes("Eric Winter"));
  assert.deepEqual(rookie.titles, [{ tmdbId: 79744, mediaType: "tv", title: "The Rookie", titleRu: "Новичок", year: 2018, originCountries: [] }]);
  assert.equal(rookie.category, "tv");
  assert.equal(rookie.outletCount, 2);
  const trailer = items.find(item => item.video?.youtubeId === "abc123XYZ_0");
  assert.deepEqual(trailer.types, ["trailer"]);
  assert.equal(trailer.category, "movie");
  assert.ok(!items.some(item => item.url.includes("/shorts/")));
  assert.ok(head.top.includes(rookie.id), "a story from two outlets is in «Главное»");

  // Bodies: one read per opened item, by bodyRef.
  const withBody = items.find(item => item.bodyRef);
  const body = db.read(`newsBodies/${withBody.bodyRef}`).bodies[withBody.id];
  assert.ok(body.split("\n\n").length >= 1 && !/[<>]/.test(body));
  assert.ok(items.filter(item => !item.bodyRef).length > 0, "items without RSS text have no bodyRef");

  // Health: failing feeds counted; «down» only after three failures in a row.
  const state = db.read("newsState/collector");
  assert.equal(state.feeds.indiewire.failures, 1);
  assert.equal(state.feeds.crunchyroll.lastError, "NEWS_NOT_A_FEED");
  assert.equal(head.sources.find(source => source.id === "indiewire").status, "down", "a feed that never answered is down at once");
  assert.equal(head.sources.find(source => source.id === "variety").status, "ok");

  // Second run: conditional requests answered 304, nothing new, no content writes.
  db.counters.writes = 0;
  db.counters.reads = 0;
  const second = await runNewsCollector({ db, fetchImpl: server.fetchImpl, request, now: () => NOW + 10 * 60 * 1000, logger: quiet });
  const conditional = server.requests.filter(entry => entry.feedId === "variety");
  assert.equal(conditional[1].ifNoneMatch, '"variety-1"');
  assert.equal(second.fresh, 0);
  assert.equal(second.created, 0);
  assert.equal(db.counters.writes, 2, "only the head and the collector state are written");
  assert.ok(db.counters.reads <= 6, `a quiet run reads at most the head, state and the last days (${db.counters.reads})`);

  // Third and fourth failures: the source is «down», with the error for Settings.
  await runNewsCollector({ db, fetchImpl: server.fetchImpl, request, now: () => NOW + 20 * 60 * 1000, logger: quiet });
  const statuses = db.read("newsFeed/head").sources;
  assert.equal(statuses.find(source => source.id === "indiewire").status, "down");
  assert.equal(statuses.find(source => source.id === "indiewire").lastError, "HTTP_500");
  assert.equal(statuses.find(source => source.id === "variety").status, "ok");
  assert.equal(statuses.find(source => source.id === "screenrant").status, "ok");
}

async function testFreshnessAndPending() {
  // After the first success a feed only adds items from the last 48 hours.
  const db = createMemoryFirestore({
    "newsState/collector": { feeds: Object.fromEntries(listFeeds().map(feed => [feed.id, { lastSuccessAt: NOW - HOUR, failures: 0 }])) },
  });
  const server = fixtureServer();
  const result = await runNewsCollector({ db, fetchImpl: server.fetchImpl, request: null, now: () => NOW, logger: quiet });
  const head = db.read("newsFeed/head");
  assert.ok(head.days.every(day => day.day >= dayKey(NOW - 48 * HOUR)));
  assert.ok(result.created > 0);

  // Lookups that did not fit the budget are retried by the next run.
  const pendingDb = createMemoryFirestore();
  let budgetCalls = 0;
  const request = async (pathName, params) => {
    budgetCalls += 1;
    if (pathName === "/search/multi" && params.query === "The Rookie") {
      return { ok: true, data: { results: [{ media_type: "tv", id: 79744, name: "The Rookie", popularity: 60 }] } };
    }
    return { ok: true, data: { results: [] } };
  };
  const failingThenOk = { calls: 0 };
  const flaky = async (pathName, params) => {
    failingThenOk.calls += 1;
    if (failingThenOk.calls <= 1000 && params.query === "The Rookie" && !flaky.healthy) return { ok: false, status: 503, data: null };
    return request(pathName, params);
  };
  await runNewsCollector({ db: pendingDb, fetchImpl: fixtureServer().fetchImpl, request: flaky, now: () => NOW, logger: quiet, maxTmdbRequests: 500 });
  const pendingItems = db => db.read("newsFeed/head").days.flatMap(day => day.parts.flatMap(part => db.read(`newsDays/${part.id}`).items));
  const before = pendingItems(pendingDb).find(item => item.title.includes("Eric Winter"));
  assert.deepEqual(before.titles, []);
  assert.ok(before.pendingLookups.some(candidate => candidate.text === "The Rookie"));
  flaky.healthy = true;
  await runNewsCollector({ db: pendingDb, fetchImpl: fixtureServer().fetchImpl, request: flaky, now: () => NOW + 10 * 60 * 1000, logger: quiet, maxTmdbRequests: 500 });
  const after = pendingItems(pendingDb).find(item => item.title.includes("Eric Winter"));
  assert.equal(after.titles[0]?.tmdbId, 79744);
  assert.ok(!after.pendingLookups?.some(candidate => candidate.text === "The Rookie"));
  assert.ok(budgetCalls > 0);
}

async function testRetentionAndParts() {
  const oldDay = dayKey(NOW - 9 * 24 * HOUR);
  const keptDay = dayKey(NOW - 6 * 24 * HOUR);
  const db = createMemoryFirestore({
    "newsFeed/head": {
      schemaVersion: 1,
      days: [
        { day: keptDay, count: 1, parts: [{ id: `${keptDay}_0`, rev: 1, count: 1, bytes: 100 }], bodyParts: [] },
        { day: oldDay, count: 1, parts: [{ id: `${oldDay}_0`, rev: 3, count: 1, bytes: 100 }], bodyParts: [{ id: `${oldDay}_0`, rev: 1, count: 1, bytes: 50 }] },
      ],
      top: [],
    },
    [`newsDays/${oldDay}_0`]: { day: oldDay, items: [{ id: "nold", url: "https://old/", title: "Old", publishedAt: new Date(NOW - 9 * 24 * HOUR).toISOString(), also: [] }] },
    [`newsBodies/${oldDay}_0`]: { bodies: { nold: "Old text" } },
    [`newsDays/${keptDay}_0`]: { day: keptDay, items: [{ id: "nkept", url: "https://kept/", title: "Kept", publishedAt: new Date(NOW - 6 * 24 * HOUR).toISOString(), also: [] }] },
  });
  const result = await runNewsCollector({
    db, fetchImpl: fixtureServer().fetchImpl, request: null, now: () => NOW, logger: quiet,
    partByteLimit: 6000, bodyPartByteLimit: 4000,
  });
  assert.equal(result.deletedDays, 1);
  assert.equal(db.read(`newsDays/${oldDay}_0`), undefined);
  assert.equal(db.read(`newsBodies/${oldDay}_0`), undefined);
  assert.ok(db.read(`newsDays/${keptDay}_0`), "the seventh day is kept");
  const head = db.read("newsFeed/head");
  assert.ok(!head.days.some(day => day.day === oldDay));
  // Small limits split a day into several parts; every part stays under its limit.
  const busy = head.days.find(day => day.parts.length > 1);
  assert.ok(busy, "a day is split into parts");
  for (const day of head.days) {
    for (const part of day.parts) assert.ok(part.bytes <= 6000 || part.count === 1, `${part.id}: ${part.bytes}`);
    for (const part of day.bodyParts) assert.ok(part.bytes <= 4000 || part.count === 1);
    for (const part of day.parts) assert.equal(db.read(`newsDays/${part.id}`).items.length, part.count);
  }
}

async function testFetchFeed() {
  const timeout = await fetchFeed({ id: "x", url: "https://x/" }, {}, {
    fetchImpl: async () => { const error = new Error("timeout"); error.name = "TimeoutError"; throw error; },
  });
  assert.deepEqual(timeout, { status: "error", error: "TIMEOUT", items: [] });
  const statuses = sourceStatuses({ variety: { failures: 0, lastSuccessAt: NOW }, "screenrant-tv": { failures: 5, lastSuccessAt: null, lastError: "HTTP_403" } });
  assert.equal(statuses.find(source => source.id === "variety").status, "ok");
  assert.equal(statuses.find(source => source.id === "screenrant").status, "down", "the only attempted feed of a source is down");
  assert.equal(statuses.find(source => source.id === "deadline").status, "unknown");
  assert.equal(NEWS_SOURCES.filter(source => source.group === "trailers").length, 12);
  assert.deepEqual(NEWS_SOURCES.filter(source => source.lang === "ru").map(source => source.id), ["dtf", "kgportal", "filmru", "kinonews", "mirf", "cinemaplex", "kinoteatr", "shikimori"]);
  assert.ok(NEWS_SOURCES.every(source => ["en", "ru"].includes(source.lang) && source.kind === "editorial"));
  assert.equal(new Set(listFeeds().map(feed => feed.id)).size, listFeeds().length, "feed ids are unique");
}

async function testRussian() {
  const { decodeFeedBody, parseDtfTimeline, dtfKind } = require("../newsParser");
  const { ru } = require("../newsTagging");
  const raw = name => fs.readFileSync(path.join(FIXTURES, name));

  // windows-1251: by the header, by the XML declaration alone, and not as UTF-8 garbage.
  const kinoteatrBytes = raw("kinoteatr.xml");
  const byHeader = decodeFeedBody(kinoteatrBytes, "text/xml; charset=windows-1251");
  assert.equal(decodeFeedBody(kinoteatrBytes, "text/xml"), byHeader, "the XML declaration names the charset");
  assert.ok(byHeader.includes("Кино-Театр.РУ"));
  assert.ok(!new TextDecoder().decode(kinoteatrBytes).includes("Кино-Театр.РУ"), "the fixture really is windows-1251");
  const kinoteatr = parseFeed(byHeader, feedOf("kinoteatr"));
  assert.equal(kinoteatr[2].title, "Равшана Куркова станет женой князя в исторической драме «Даниил Московский»");
  assert.ok(kinoteatr.every(item => item.lang === "ru" && item.image), "Кино-Театр pictures are 196 px wide and kept");
  const kinoteatrSource = getSourceById("kinoteatr");
  assert.deepEqual(kinoteatr.map(item => isRelevant(item, kinoteatrSource)), kinoteatr.map(item => item.url.includes("/kino/")), "only cinema news is kept");
  assert.equal(kinoteatr.filter(item => isRelevant(item, kinoteatrSource)).length, 3, "theatre, lifestyle and the columns are dropped");
  assert.equal(decodeFeedBody(new TextEncoder().encode("\ufeff<?xml version=\"1.0\"?><rss/>")), "<?xml version=\"1.0\"?><rss/>");

  // DTF: editorial from new entries; blogs and company posts only from the popular list with likes.
  const fresh = parseDtfTimeline(raw("dtf-new.json").toString("utf8"), feedOf("dtf"));
  assert.deepEqual(fresh.map(item => item.kind), ["editorial", "editorial"]);
  assert.match(fresh[0].title, /Звёздные войны: Звёздный истребитель/);
  assert.match(fresh[0].image.url, /^https:\/\/leonardo\.osnova\.io\/[0-9a-f-]+\/-\/preview\/1200\//);
  assert.equal(fresh[0].summary, "Лента выйдет в зарубежный прокат 28 мая 2027 года.");
  assert.ok(fresh[0].body.some(paragraph => paragraph.includes("Райан Гослинг")) && !fresh[0].body.join(" ").includes("<"));
  assert.ok(fresh[0].emphasized.includes("Звёздные войны: Звёздный истребитель"));
  const everything = parseDtfTimeline(raw("dtf-new.json").toString("utf8"), { ...feedOf("dtf"), kinds: ["editorial", "blog", "promo"], blogMinLikes: 0 });
  assert.deepEqual(everything.map(item => item.kind), ["editorial", "blog", "promo", "editorial"], "START, a Pro company account, is promo");
  const popular = parseDtfTimeline(raw("dtf-popular.json").toString("utf8"), feedOf("dtf-popular"));
  assert.deepEqual(popular.map(item => `${item.kind}:${item.rating}`), ["editorial:28", "blog:41", "blog:21"], "a blog post with fewer than 5 likes is left out");
  assert.equal(dtfKind({ isNews: true }), "editorial");
  assert.equal(dtfKind({ author: { subtype: "company" } }), "promo");
  assert.equal(dtfKind({ author: { subtype: "personal_blog" } }), "blog");
  assert.throws(() => parseDtfTimeline("<html></html>", feedOf("dtf")), { code: "NEWS_NOT_A_FEED" });

  // Other feeds: «ёлочки» become lookup phrases; Atom with only <updated>; Shikimori's linked names.
  const filmru = parseFeed(fixture("filmru"), feedOf("filmru"));
  assert.ok(filmru[0].emphasized.includes("Триггер") && filmru[0].body);
  const mirf = parseFeed(fixture("mirf"), feedOf("mirf"));
  assert.equal(mirf[0].publishedAt, Date.parse("2026-11-30T20:16:35+03:00"));
  const shikimori = parseFeed(fixture("shikimori"), feedOf("shikimori"));
  assert.ok(shikimori[1].emphasized.includes("Kuroiwa Medaka ni Watashi no Kawaii ga Tsuujinai"));

  // Russian rules: Cyrillic word boundaries, every type, digests in both languages.
  assert.equal(/\bтрейлер\b/i.test("новый трейлер"), false, "why ru() exists: \\b ignores Cyrillic");
  assert.equal(ru("трейлер~").test("новый трейлер"), true);
  assert.equal(ru("трейлер~").test("мегатрейлер"), false);
  const types = title => detectTypes({ title, summary: "", categories: [] });
  assert.deepEqual(types("Дата и трейлер четвертого сезона Триггера"), ["trailer", "release_date"]);
  assert.deepEqual(types("«Голодные игры: Рассвет жатвы» собрали 524 миллиона рублей в дебютный уикенд в России"), ["box_office"]);
  assert.deepEqual(types("Сериал «Медведь» продлили на пятый сезон"), ["renewal"]);
  assert.deepEqual(types("Netflix закрыл сериал «Уэнсдей» после трёх сезонов"), ["cancellation"]);
  assert.deepEqual(types("Сэм Хьюэн сыграет Беррика в «Охоте за Голлумом»"), ["casting"]);
  assert.deepEqual(types("Рецензия на фильм «Фьорд»"), ["review"]);
  assert.deepEqual(types("Канны объявили жюри"), ["festival"]);
  assert.deepEqual(types("Слухи: Marvel ищет нового Блэйда"), ["rumor"]);
  assert.deepEqual(types("Неделя кино на КГ — главные новости 23–29 ноября"), ["digest"]);
  assert.deepEqual(types("«Голодные игры» все части: 6 фильмов по порядку"), ["digest"]);
  assert.deepEqual(types("10 Best Crime Thriller Series That Perfected the Antihero"), ["digest"]);
  assert.deepEqual(types("Everything Coming to Paramount+ in December"), ["digest"]);
  assert.deepEqual(types("Ник Фьюри вернётся"), ["other"]);
  assert.deepEqual(detectSpoiler({ title: "Объяснение концовки 2 сезона «Разделения»" }), { flagged: true, season: 2 });
  assert.deepEqual(detectSpoiler({ title: "Обзор 2 сезона, 5 серии «Разделения»" }), { flagged: true, season: 2, episode: 5 });
  assert.deepEqual(detectSpoiler({ title: "Рецензия на «Разделение» без спойлеров" }), { flagged: false });
  assert.equal(categorize({ title: "Сериал «Медведь» продлили", categories: [], url: "https://x/" }), "tv");
  assert.equal(categorize({ title: "Новый трейлер аниме «Фрирен»", categories: [], url: "https://x/" }), "anime");

  // TMDB in Russian: «ёлочки», a ru-RU search, the English name from en-US details, countries.
  const candidates = extractCandidates({ title: "Авторы фильма «Властелин колец: Охота на Голлума» показали Беррика", lang: "ru", categories: [] });
  assert.deepEqual(candidates, [{ key: "властелин колец охота на голлума", text: "Властелин колец: Охота на Голлума", lang: "ru" }]);
  const calls = [];
  const request = async (pathName, params) => {
    calls.push(`${pathName} ${params.language}`);
    if (pathName === "/search/multi") {
      return { ok: true, data: { results: [{ media_type: "movie", id: 1022, title: "Властелин колец: Охота на Голлума", original_title: "The Lord of the Rings: The Hunt for Gollum", popularity: 50, release_date: "2027-12-17", production_countries: [] }] } };
    }
    return { ok: true, data: { title: "The Lord of the Rings: The Hunt for Gollum", production_countries: [{ iso_3166_1: "US" }, { iso_3166_1: "NZ" }] } };
  };
  const linker = createNewsLinker({ request, now: NOW });
  const linked = await linker.linkCandidates(candidates);
  assert.deepEqual(calls, ["/search/multi ru-RU", "/movie/1022 en-US"]);
  assert.deepEqual(linked.titles, [{ tmdbId: 1022, mediaType: "movie", title: "The Lord of the Rings: The Hunt for Gollum", titleRu: "Властелин колец: Охота на Голлума", year: 2027, originCountries: ["US", "NZ"] }]);
  assert.ok(JSON.parse(linker.serialize())["ru:властелин колец охота на голлума"], "Russian lookups are cached apart from English ones");
  // A title cached before originCountries existed is looked up again.
  const stale = createNewsLinker({ request, cacheEntries: { "the batman": { at: NOW, v: { k: "m", id: 1, n: "The Batman" } } }, now: NOW });
  calls.length = 0;
  await stale.linkCandidates([{ key: "the batman", text: "The Batman", lang: "en" }]);
  assert.equal(calls.length > 0, true);

  // Clustering: Russian tokens and stems; across languages only by title, type and time.
  const gollum = { tmdbId: 1022, mediaType: "movie", title: "The Lord of the Rings: The Hunt for Gollum" };
  const make = (sourceId, lang, title, offsetHours, titles = [gollum], typesList = ["casting"]) => ({
    sourceId, lang, kind: "editorial", url: `https://${sourceId}/${offsetHours}`, title, summary: "", publishedAt: NOW + offsetHours * HOUR,
    tokens: tokenize(title), titles, types: typesList, category: "movie", categories: [],
  });
  const dtf = make("dtf", "ru", "Авторы фильма «Властелин колец: Охота на Голлума» показали Беррика", 0);
  const kg = make("kgportal", "ru", "Последний из Лесников: \"Властелин колец: Охота за Голлумом\" раскрыл ещё одного персонажа", 1, []);
  const variety = make("variety", "en", "‘The Hunt for Gollum’ Casts Sam Heughan as Berrick", 2);
  const varietyTrailer = make("deadline", "en", "‘The Hunt for Gollum’ Trailer", 3, [gollum], ["trailer"]);
  const lateEnglish = make("thr", "en", "Sam Heughan Joins ‘The Hunt for Gollum’", 40);
  const pool = [{ ...dtf, publishedAt: new Date(dtf.publishedAt).toISOString(), lang: "ru", also: [], outletCount: 1, memberTokens: [dtf.tokens], memberLangs: ["ru"] }];
  const idf = buildIdf([dtf, kg, variety, varietyTrailer, lateEnglish].map(item => item.tokens));
  assert.equal(findCluster(kg, pool, idf), pool[0], "two Russian outlets match by words, with no TMDB link");
  addToCluster(pool[0], kg);
  assert.equal(findCluster(varietyTrailer, pool, idf), null, "another type is another story");
  assert.equal(findCluster(lateEnglish, pool, idf), null, "more than 24 hours apart across languages");
  assert.equal(findCluster(variety, pool, idf), pool[0], "an English item joins by title, type and time");
  addToCluster(pool[0], variety);
  assert.deepEqual(pool[0].also.map(entry => `${entry.sourceId}:${entry.lang}:${entry.kind}`), ["kgportal:ru:editorial", "variety:en:editorial"]);
  assert.equal(pool[0].also[1].summary, undefined, "no teaser to keep");
  const withTeaser = addToCluster({ ...pool[0], also: [] }, { ...variety, summary: "Sam Heughan plays Berrick.", image: { url: "https://v/i.jpg" } });
  assert.equal(withTeaser.also[0].summary, "Sam Heughan plays Berrick.", "an entry in another language keeps its teaser for the page");
  assert.deepEqual(withTeaser.also[0].image, { url: "https://v/i.jpg" });

  // The collector over the Russian fixtures: lang and kind on items and sources.
  const db = createMemoryFirestore();
  const at = Date.parse("2026-11-30T18:00:00Z");
  const result = await runNewsCollector({ db, fetchImpl: fixtureServer().fetchImpl, request: null, now: () => at, logger: quiet });
  assert.equal(result.feedErrors, 0);
  const head = db.read("newsFeed/head");
  const sources = Object.fromEntries(head.sources.map(source => [source.id, source]));
  assert.deepEqual([sources.dtf.lang, sources.dtf.kind, sources.dtf.group], ["ru", "editorial", "film_tv"]);
  assert.deepEqual([sources.variety.lang, sources.shikimori.group], ["en", "anime"]);
  const items = head.days.flatMap(day => day.parts.flatMap(part => db.read(`newsDays/${part.id}`).items));
  const russianItems = items.filter(item => item.lang === "ru");
  assert.ok(russianItems.length >= 20, `Russian items stored (${russianItems.length})`);
  assert.ok(items.every(item => ["editorial", "blog", "promo"].includes(item.kind)));
  assert.ok(items.some(item => item.sourceId === "dtf" && item.kind === "blog"));
  assert.ok(!items.some(item => item.url.includes("/teatr/")), "Кино-Театр theatre news is not stored");
  const kinoteatrItem = items.find(item => item.sourceId === "kinoteatr");
  assert.match(kinoteatrItem.title, /[А-Яа-я]/, "windows-1251 text is stored as Cyrillic");
  const hunger = items.find(item => [item.title, ...item.also.map(entry => entry.title)].some(title => title.includes("524 миллиона")));
  assert.deepEqual([hunger.sourceId, ...hunger.also.map(entry => entry.sourceId)], ["mirf", "dtf"], "Мир фантастики and DTF on the same box office story are one item; DTF once, though it is in both timelines");
  assert.ok(hunger.types.includes("box_office"));
  assert.equal(hunger.also[0].lang, "ru");
  const starfighter = items.find(item => item.sourceId === "dtf" && item.title.includes("Звёздный истребитель"));
  assert.deepEqual(starfighter.types.includes("trailer"), true);
  assert.equal(starfighter.kind, "editorial");
  const week = items.find(item => item.title.startsWith("Неделя кино"));
  assert.deepEqual(week.types, ["digest"]);
}

async function testPageMedia() {
  // Extraction: the first real player (lazy data-src too), og:image in either attribute order.
  const page = `<html><head><meta content="https://cdn.example.com/a&amp;b.jpg" property="og:image">
    <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"></head>
    <body><a href="https://www.youtube.com/watch?v=LINKLINKLIN">link</a>
    <iframe data-src="https://www.youtube.com/embed/FirstVid_01?feature=oembed"></iframe>
    <iframe src="https://www.youtube.com/embed/SecondVid02"></iframe></body></html>`;
  assert.deepEqual(extractPageMedia(page, { pageUrl: "https://example.com/a" }), {
    video: { youtubeId: "FirstVid_01" },
    image: { url: "https://cdn.example.com/a&b.jpg", width: 1200, height: 630 },
  });
  assert.deepEqual(extractPageMedia('<a href="https://youtu.be/LINKLINKLIN">x</a><meta name="twitter:image" content="/i.png">', { pageUrl: "http://example.com/n/1" }), {
    video: null,
    image: { url: "https://example.com/i.png", width: null, height: null },
  }, "a link is not a player; a relative picture resolves against the page");
  const mirf = getSourceById("mirf");
  const mirfPage = '{"file":"https://www.mirf.ru/backend/wp-content/uploads/2026/12/TPUqHqpTxO6eTSP1.mp4","label":"x"}';
  assert.deepEqual(extractPageMedia(mirfPage, { videoFilePattern: mirf.pageVideoFile }).video, { file: "https://www.mirf.ru/backend/wp-content/uploads/2026/12/TPUqHqpTxO6eTSP1.mp4" });
  assert.equal(extractPageMedia(mirfPage).video, null, "video files count only where the source names them");
  const kinoteatrPage = '<videotronic-player data-video-src = "/video/0/4/65840/video_65840_3a90.mp4"></videotronic-player>'
    + '<div class="kt_player_vtr_playlist_file" data-src="/video/4/2/62524/video_62524_0569.mp4"></div>';
  assert.deepEqual(
    extractPageMedia(kinoteatrPage, { pageUrl: "https://www.kino-teatr.ru/kino/news/y2026/12-4/43606/", videoFilePattern: getSourceById("kinoteatr").pageVideoFile }).video,
    { file: "https://www.kino-teatr.ru/video/0/4/65840/video_65840_3a90.mp4" },
    "Кино-Театр.ру: the article's own player, a relative address made absolute, not the playlist after it",
  );
  const shikimoriPage = '<div class="b-video youtube"><a class="video-link" data-href="https://youtube.com/embed/13wjnh_3gx8" href="https://youtu.be/13wjnh_3gx8"></a></div>';
  assert.deepEqual(extractPageMedia(shikimoriPage).video, { youtubeId: "13wjnh_3gx8" }, "Shikimori's click-to-play player");

  // Text: only the article element; widgets, captions, embedded posts and affiliate lines dropped.
  const articlePage = `<p>Outside the article.</p>
    <div class="a-content"><div class="pmc-paywall">
      <div class="social-share"><ul><li><a>Share on Facebook</a></li><li><a>Comments</a></li></ul></div>
      <p>If you purchase a product through a link on our website, Variety may receive an affiliate commission.</p>
      <p>The <a href="/x">first</a> paragraph , with a <em>link</em> .</p>
      <figure><img src="a.jpg"><figcaption>A caption</figcaption></figure>
      <div class="ad"><p>The second paragraph.</p></div>
      <blockquote class="twitter-tweet"><p>A tweet</p></blockquote>
      <blockquote><p>A quoted synopsis.</p></blockquote>
      <h2>A heading</h2>
      <ul><li>A list item long enough to be part of the article text itself.</li><li>Short</li></ul>
      <script>document.write("<p>script</p>")</script>
    </div></div><p>After the article.</p>`;
  assert.deepEqual(extractPageText(articlePage, getSourceById("thr").pageText), [
    "The first paragraph, with a link.",
    "The second paragraph.",
    "A quoted synopsis.",
    "A heading",
    "• A list item long enough to be part of the article text itself.",
  ]);
  assert.deepEqual(extractPageText('<div itemprop="articleBody">Первая строка «<a>Ван-Пис</a>».<br><br>Вторая строка.</div>', getSourceById("shikimori").pageText), ["Первая строка «Ван-Пис».", "Вторая строка."], "Shikimori writes with <br>");
  assert.deepEqual(extractPageText('<div class="news-html__content">Раз</div><p>реклама</p><div class="news-html__content">Два</div>', mirf.pageText), ["Раз", "Два"], "Мир фантастики: every text block of the article, in order");
  assert.deepEqual(extractPageText('<p>фильму " 13-й район ", встретился</p>', { container: /<p/, blocks: "all" }), ['фильму "13-й район", встретился']);
  assert.deepEqual(extractPageText(articlePage, null), [], "no `pageText`, no text");
  assert.deepEqual(extractPageText('<div class="textart"><p>Новость.</p><p>Читайте также: другая новость</p></div>', getSourceById("kinonews").pageText), ["Новость."], "Cyrillic «read also» lines are dropped too");
  const cp1251 = Buffer.from([0x3c, 0x70, 0x20, 0x63, 0x6c, 0x61, 0x73, 0x73, 0x3d, 0x22, 0x74, 0x22, 0x3e, 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x3c, 0x2f, 0x70, 0x3e]);
  const decoded = await fetchPageMedia("https://example.com/1251", { pageText: { container: /class="t"/, blocks: "all" } }, {
    fetchImpl: async () => ({ ok: true, status: 200, headers: { get: name => (name === "content-type" ? "text/html; charset=windows-1251" : null) }, arrayBuffer: async () => cp1251 }),
  });
  assert.deepEqual(decoded.text, ["Привет"], "a windows-1251 page is decoded by its charset");

  // Which sources' pages are opened.
  assert.equal(pageMediaAllowed(mirf), true);
  assert.equal(pageMediaAllowed(getSourceById("crunchyroll")), false);
  assert.equal(pageMediaAllowed(getSourceById("dtf")), false);
  assert.equal(pageMediaAllowed(NEWS_SOURCES.find(source => source.youtube)), false);

  // Collector: a new item gets the page's trailer and picture, and its page is never opened again.
  const db = createMemoryFirestore();
  const thrText = "The article's own text, long enough to say more than any teaser in the THR feed does. ".repeat(6).trim();
  const thrPage = `<meta property="og:image" content="https://cdn.example.com/thr.jpg"><iframe src="https://www.youtube-nocookie.com/embed/ThrTrailer1"></iframe><div class="pmc-paywall"><p>${thrText}</p></div>`;
  const pages = new Map(parse("thr").filter(entry => !entry.image && !entry.video).map(entry => [entry.url, thrPage]));
  assert.ok(pages.size, "the THR fixture has items without a picture");
  const server = fixtureServer({ pages });
  const first = await runNewsCollector({ db, fetchImpl: server.fetchImpl, request: null, now: () => NOW, logger: quiet, maxPageRequests: 1000 });
  assert.ok(first.pages > 0);
  const stored = db.read("newsFeed/head").days.flatMap(day => day.parts.flatMap(part => db.read(`newsDays/${part.id}`).items));
  const item = stored.find(entry => pages.has(entry.url));
  assert.deepEqual(item.video, { youtubeId: "ThrTrailer1" });
  assert.equal(item.image.url, "https://cdn.example.com/thr.jpg");
  assert.equal(item.pageChecked, true);
  assert.equal(item.textChecked, true);
  assert.equal(item.bodySource, "page", "THR sends no text in RSS: the article's text comes from its page");
  assert.equal(db.read(`newsBodies/${item.bodyRef}`).bodies[item.id], thrText);
  assert.ok(stored.filter(entry => entry.sourceId === "crunchyroll").every(entry => !entry.pageChecked), "pages of an excluded source are not opened");
  assert.ok(stored.filter(entry => entry.bodyRef && entry.bodySource !== "page").length, "items with RSS text keep it");
  assert.ok(stored.every(entry => entry.bodySource !== "page" || entry.bodyRef), "a page text is always stored");
  const pageRequests = () => server.requests.filter(entry => !entry.feedId).length;
  const before = pageRequests();
  await runNewsCollector({ db, fetchImpl: server.fetchImpl, request: null, now: () => NOW + 10 * 60 * 1000, logger: quiet, maxPageRequests: 1000 });
  assert.equal(pageRequests(), before, "checked pages, «not found» ones included, are not opened again");

  // A cluster stored before page texts (checked for media only, no text) is read again for text,
  // and its text joins the day's body part without a read.
  const partId = db.read("newsFeed/head").days.flatMap(day => day.parts).find(part => db.read(`newsDays/${part.id}`).items.some(entry => entry.id === item.id)).id;
  const dayDoc = db.read(`newsDays/${partId}`);
  const old = dayDoc.items.find(entry => entry.id === item.id);
  const oldBodyRef = old.bodyRef;
  delete old.textChecked; delete old.bodySource; old.bodyRef = null;
  await db.collection("newsDays").doc(partId).set(dayDoc);
  const bodiesBefore = db.read(`newsBodies/${oldBodyRef}`);
  delete bodiesBefore.bodies[item.id];
  await db.collection("newsBodies").doc(oldBodyRef).set(bodiesBefore);
  const backfill = await runNewsCollector({ db, fetchImpl: server.fetchImpl, request: null, now: () => NOW + 20 * 60 * 1000, logger: quiet, maxPageRequests: 1000 });
  assert.equal(backfill.pages, 1, "only the cluster without text is opened");
  const refreshed = db.read(`newsDays/${partId}`).items.find(entry => entry.id === item.id);
  assert.equal(refreshed.bodySource, "page");
  assert.equal(refreshed.textChecked, true);
  assert.equal(db.read(`newsBodies/${refreshed.bodyRef}`).bodies[item.id], thrText);
  assert.ok(Object.keys(db.read(`newsBodies/${refreshed.bodyRef}`).bodies).length > 1, "appended with merge: the part's other texts stay");

  // The page budget: at most `maxPageRequests` pages a run, the rest on later runs.
  const limitedDb = createMemoryFirestore();
  const limited = fixtureServer();
  const run = await runNewsCollector({ db: limitedDb, fetchImpl: limited.fetchImpl, request: null, now: () => NOW, logger: quiet, maxPageRequests: 3 });
  assert.equal(run.pages, 3);
  assert.equal(limited.requests.filter(entry => !entry.feedId).length, 3);
}

(async () => {
  await testParsing();
  testTagging();
  testClustering();
  await testTmdb();
  await testCollector();
  await testFreshnessAndPending();
  await testRetentionAndParts();
  await testFetchFeed();
  await testRussian();
  await testPageMedia();
  console.log("newsFeed tests passed");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
