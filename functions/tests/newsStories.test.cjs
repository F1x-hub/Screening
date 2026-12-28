/**
 * «Новости»: stories (which film a cluster is about), dates named in headlines, and the Russian
 * digests with their limits (functions/newsStories.js, newsTagging.detectEvent, newsDigest.js).
 */
const assert = require("assert");
const { assignStories, describe } = require("../newsStories");
const { detectEvent } = require("../newsTagging");
const { createNewsDigester, parseDigests } = require("../newsDigest");
const { runNewsCollector } = require("../newsCollector");
const { createMemoryFirestore } = require("./helpers/memoryFirestore.cjs");

const NOW = Date.parse("2026-12-28T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const quiet = { warn() {}, log() {} };
let next = 0;
const cluster = (title, extra = {}) => ({
  id: `c${next += 1}`, title, summary: "", sourceId: `outlet${next}`, outletCount: 1, also: [], titles: [], types: ["other"],
  publishedAt: new Date(NOW - next * 60000).toISOString(), ...extra,
});
const title = (tmdbId, name, titleRu, mediaType = "movie") => ({ tmdbId, mediaType, title: name, titleRu, year: 2026 });

function testStories() {
  assert.equal(describe("Dune: Part Three").key, "dune");
  assert.equal(describe("Dune 3").key, "dune");
  assert.equal(describe("Harry Potter Season 2").key, describe("Harry Potter").key);
  assert.equal(describe("Дюны 3").key, describe("Дюна").key, "a case ending is not another film");

  const potter = title(1, "Harry Potter", "Гарри Поттер", "tv");
  const doomsday = title(2, "Avengers: Doomsday", "Мстители: Судный день");
  const news = [
    cluster("HBO’s ‘Harry Potter’ Debuts to Very Magical Streaming Numbers", { titles: [potter] }),
    cluster("Who Plays Severus Snape In HBO's Harry Potter TV Series?"),
    cluster("Критики посчитали сериал о Гарри Поттере эксплуатацией ностальгии"),
    cluster("‘Avengers: Doomsday’ Crosses $1.5 Billion Worldwide", { titles: [doomsday] }),
    cluster("Joe Russo Explains ‘Doomsday’ End Credits Scene"),
    cluster("\"Мстители: Доктор Дум\" заработали более 1,5 миллиарда долларов"),
    // Named by headlines alone: two outlets agree.
    cluster("‘Werwulf’ Isn’t Black-and-White"),
    cluster("‘Werwulf’ Ending Explained"),
    cluster("Robert Eggers’ Werwulf Slammed By Terrifier Star"),
    // One outlet's quote, and a phrase, are no story.
    cluster("‘Lonely Name’ Finds a Director"),
    cluster("Studio head on ‘very bad things’ this year"),
    cluster("Producer sees ‘very bad things’ ahead"),
    // A linked title that no headline mentions does not make the story.
    cluster("Zendaya Joins New Thriller", { titles: [title(9, "Challengers", "Претенденты")] }),
  ];
  const changed = [];
  const registry = assignStories(news, { now: NOW, onChange: item => changed.push(item.id) });
  const keys = news.map(item => item.story?.key || null);
  assert.deepEqual(keys, [
    "harry potter", "harry potter", "harry potter", "avenger doomsday", "avenger doomsday", "avenger doomsday",
    "werwulf", "werwulf", "werwulf", null, null, null, null,
  ]);
  assert.deepEqual(news[2].story, { key: "harry potter", name: "Harry Potter", nameRu: "Гарри Поттер" });
  assert.equal(news[2].titles[0].tmdbId, 1, "the story's film is linked to news that TMDB search missed");
  assert.equal(changed.length, 9);

  // The next run knows the names: nothing changes, and a lone headline finds its story.
  const again = [];
  assignStories(news, { registry, now: NOW + HOUR, onChange: item => again.push(item.id) });
  assert.deepEqual(again, [], "an unchanged story does not rewrite the day");
  const late = cluster("Гермиона из «Гарри Поттера» ответила фанатам");
  assignStories([late], { registry, now: NOW + HOUR });
  assert.equal(late.story.key, "harry potter");
  const forgotten = cluster("Гермиона из «Гарри Поттера» ответила фанатам");
  assignStories([forgotten], { registry, now: NOW + 8 * 24 * HOUR });
  assert.equal(forgotten.story, undefined, "names are kept for a week");

  // The digest names the subject: it wins over the first name in the headline.
  const roundup = cluster("Box Office: ‘Harry Potter’ and Others Rise", { digested: true, subject: { name: "Holiday Road" } });
  assignStories([roundup], { registry, now: NOW + HOUR });
  assert.equal(roundup.story.name, "Holiday Road");

  // Common words need quotes.
  const heat = [
    cluster("‘Obsession’ Gets a Trailer"), cluster("‘Obsession’ Finds a Date", { summary: "The studio's obsession with sequels goes on." }),
    cluster("Hollywood's Obsession With Reboots"),
  ];
  assignStories(heat, { now: NOW });
  assert.deepEqual(heat.map(item => item.story?.key || null), ["obsession", "obsession", null]);
}

function testEvents() {
  const date = (headline, types = ["release_date"]) => detectEvent({ title: headline, types }, NOW)?.date || null;
  assert.equal(date("Starfall Academy Season 2 Sets April 4 Premiere"), "2027-04-04");
  assert.equal(date("‘Dune’ Hits Digital on December 30"), "2026-12-30");
  assert.equal(date("Сериал «Свет» выйдет 14 января"), "2027-01-14");
  assert.equal(date("Film moves to 3 March 2028"), "2028-03-03");
  assert.equal(date("Anime Unveils April 2027 Debut", ["trailer"]), "2027-04", "a month with its year");
  assert.equal(date("Series arrives in May"), null, "a month alone is no date");
  assert.equal(date("Released on December 1, 2026"), null, "a past date is no event");
  assert.equal(date("Star turns 40 on January 5", ["other"]), null);
  assert.equal(date("Premieres February 30"), null);
}

function answer(items, { status = 200 } = {}) {
  return {
    ok: status === 200, status,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ items }) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }),
  };
}

const pool = (keys = [{ keyId: "k", value: "sk-test" }]) => ({ getActiveKeys: async () => ({ keys }), reportOutcome() {} });

async function testDigests() {
  const parsed = parseDigests(JSON.stringify({ items: [
    { id: "a", title: "«Дюна 3» собрала 400 миллионов.", text: "Фильм идёт третью неделю.", subject: { name: "Dune: Part Three", ru: "Дюна 3" }, event: { date: "2027-02-01", what: "цифровой релиз" }, noise: null },
    { id: "b", title: "Still in English", text: "x".repeat(700), subject: { name: "" }, event: { date: "2020-01-01", what: "премьера" }, noise: "whatever" },
    { title: "без id" },
  ] }), NOW);
  assert.deepEqual(parsed.get("a"), {
    ru: { title: "«Дюна 3» собрала 400 миллионов", text: "Фильм идёт третью неделю." },
    subject: { name: "Dune: Part Three", nameRu: "Дюна 3" }, event: { date: "2027-02-01", what: "цифровой релиз" },
  });
  assert.deepEqual(parsed.get("b"), {}, "a field that breaks its rule is dropped");
  assert.equal(parsed.size, 2);
  assert.equal(parseDigests("no json", NOW).size, 0);

  const sent = [];
  const digester = createNewsDigester({
    keyPool: pool(), itemsPerRun: 12, itemsPerDay: 15, logger: quiet,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.thinking.type, "disabled");
      const { items } = JSON.parse(body.messages[1].content);
      sent.push(items);
      return answer(items.map(item => ({ id: item.id, title: `Новость ${item.id}`, text: "Коротко.", subject: null, event: null, noise: null })));
    },
  });
  const news = Array.from({ length: 20 }, (_, index) => cluster(`Story ${index}`, { outletCount: index === 19 ? 4 : 1 }));
  const old = cluster("Old story", { publishedAt: new Date(NOW - 30 * HOUR).toISOString() });
  const first = await digester.digest([...news, old], { state: {}, now: NOW });
  assert.deepEqual(first.stats, { asked: 12, digested: 12, error: null });
  assert.equal(sent.length, 2, "in batches");
  assert.equal(sent[0][0].id, news[19].id, "the most told story first");
  assert.equal(news[19].ru.title, `Новость ${news[19].id}`);
  assert.equal(old.digested, undefined, "yesterday's news is not paid for");
  const second = await digester.digest(news, { state: first.state, now: NOW + HOUR });
  assert.equal(second.stats.asked, 3, "the day's limit holds");
  assert.equal((await digester.digest(news, { state: second.state, now: NOW + HOUR })).stats.asked, 0);
  assert.equal(second.state.tokensIn, 300);

  // No balance: the news stays as it is, and the next runs do not ask again for hours.
  let calls = 0;
  const broke = createNewsDigester({ keyPool: pool(), logger: quiet, fetchImpl: async () => { calls += 1; return answer([], { status: 402 }); } });
  const item = cluster("Untouched story");
  const failed = await broke.digest([item], { state: {}, now: NOW });
  assert.equal(failed.stats.error, "AI_BALANCE_EMPTY");
  assert.equal(item.digested, undefined);
  await broke.digest([item], { state: failed.state, now: NOW + HOUR });
  assert.equal(calls, 1);
  await broke.digest([item], { state: failed.state, now: NOW + 7 * HOUR });
  assert.equal(calls, 2);
}

async function testCollector() {
  const at = minutes => new Date(NOW - minutes * 60000).toUTCString();
  const feed = entries => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${entries.map(([headline, minutes], index) =>
    `<item><title>${headline}</title><link>https://example.com/${encodeURIComponent(headline)}/${index}</link><pubDate>${at(minutes)}</pubDate><description>Text of it.</description></item>`).join("")}</channel></rss>`;
  const sources = [
    { id: "one", name: "One", domain: "example.com", group: "film_tv", category: "other", perDay: 1, pageMedia: false, feeds: [{ id: "one", url: "https://one.test/feed" }] },
    { id: "two", name: "Two", domain: "example.org", group: "film_tv", category: "other", perDay: 1, pageMedia: false, feeds: [{ id: "two", url: "https://two.test/feed" }] },
  ];
  const bodies = {
    "https://one.test/feed": feed([["‘Werwulf’ Sets January 9 Streaming Date", 30]]),
    "https://two.test/feed": feed([["Robert Eggers on Making ‘Werwulf’ in the Cold", 50]]),
  };
  const fetchImpl = async url => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => bodies[String(url)] });
  const digester = createNewsDigester({
    keyPool: pool(), logger: quiet,
    fetchImpl: async (url, init) => answer(JSON.parse(JSON.parse(init.body).messages[1].content).items.map(item => ({
      id: item.id, title: "Заголовок по-русски", text: "Пересказ.", subject: { name: "Werwulf", ru: "Вервольф" }, event: null, noise: null,
    }))),
  });
  const request = async path => (path === "/search/multi"
    ? { ok: true, status: 200, data: { results: [{ media_type: "movie", id: 77, title: "Werwulf", release_date: "2026-12-25", popularity: 90, poster_path: "/w.jpg" }] } }
    : { ok: true, status: 200, data: { title: "Вервольф", genres: [], origin_country: ["US"] } });
  const db = createMemoryFirestore();
  const run = await runNewsCollector({ db, fetchImpl, request, digester, sources, now: () => NOW, logger: quiet });
  assert.deepEqual(run.digest, { asked: 2, digested: 2, error: null });
  const items = db.read("newsDays/2026-12-28_0").items;
  assert.equal(items.length, 2);
  for (const item of items) {
    assert.deepEqual(item.ru, { title: "Заголовок по-русски", text: "Пересказ." });
    assert.deepEqual(item.story, { key: "werwulf", name: "Werwulf", nameRu: "Вервольф" });
    assert.equal(item.titles[0].tmdbId, 77);
    assert.equal(item.category, "movie");
  }
  assert.deepEqual(items[0].event, { date: "2027-01-09" });
  const { rev } = db.read("newsDays/2026-12-28_0");
  await runNewsCollector({ db, fetchImpl, request, digester, sources, now: () => NOW + 10 * 60000, logger: quiet });
  assert.equal(db.read("newsDays/2026-12-28_0").rev, rev, "a quiet run rewrites nothing");
  assert.equal(db.read("newsState/collector").digest.items, 2, "and asks about nothing twice");

  // Without a digester the news is grouped all the same.
  const plain = createMemoryFirestore();
  await runNewsCollector({ db: plain, fetchImpl, sources, now: () => NOW, logger: quiet });
  const bare = plain.read("newsDays/2026-12-28_0").items;
  assert.ok(bare.every(item => item.story.key === "werwulf" && !item.ru && !item.digested));
}

(async () => {
  testStories();
  testEvents();
  await testDigests();
  await testCollector();
  console.log("newsStories tests passed");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
