/**
 * The «Новости» collector: one scheduled run fetches every feed, merges new items into
 * clusters, links them to TMDB and writes the read-budget layout below.
 *
 * Firestore layout (server writes only, signed-in users read):
 * - `newsFeed/head`: the one document a page opens with. Days (newest first) with their
 *   part ids and revisions, the «Главное» ids (`top`), the source list with feed health
 *   and `updatedAtMs`. A browser re-reads a part only when its `rev` changed.
 * - `newsDays/{YYYY-MM-DD}_{n}`: the clusters of one day (Asia/Tbilisi), newest first. A day
 *   usually fits one part; parts are cut at `PART_BYTE_LIMIT`, well under the 1 MiB limit.
 * - `newsBodies/{YYYY-MM-DD}_{n}`: full texts (from the feed, or from the article's page where
 *   the feed has none: the cluster's `bodySource` is then `"page"`), `bodies.{clusterId}` =
 *   paragraphs joined by a blank line. Append-only, written with merge and no read. A
 *   cluster's `bodyRef` names its part, so opening an item costs at most one read.
 * - `newsState/collector` and `newsState/tmdbCache`: server-only state (ETags, feed
 *   failures, the names of the week's stories, the digest's daily count, TMDB lookups).
 * Clusters of the 48-hour window also get `story` (newsStories.js), `event` (a date the news names)
 * and, when a digester is given, `ru`, `subject` and `noise` (newsDigest.js).
 * Days older than `RETENTION_DAYS` are deleted by the same run, by id from the head.
 */
const { NEWS_SOURCES, listFeeds, publicSourceList } = require("./newsSources");
const { parseFeed, hashId, decodeFeedBody } = require("./newsParser");
const { categorize, detectEvent, detectSpoiler, detectTypes, isRelevant } = require("./newsTagging");
const { addToCluster, buildIdf, findCluster, tokenize } = require("./newsClustering");
const { createNewsLinker, normalizeName, parseCache } = require("./newsTmdb");
const { assignStories } = require("./newsStories");
const { PAGE_LIMIT, addPageMedia } = require("./newsPageMedia");

const TIME_ZONE = "Asia/Tbilisi";
const RETENTION_DAYS = 7;
const HOUR_MS = 60 * 60 * 1000;
const FRESH_WINDOW_MS = 48 * HOUR_MS;
const BOOTSTRAP_WINDOW_MS = RETENTION_DAYS * 24 * HOUR_MS;
const FUTURE_TOLERANCE_MS = 15 * 60 * 1000;
const PART_BYTE_LIMIT = 750_000;
const BODY_PART_BYTE_LIMIT = 750_000;
const FEED_TIMEOUT_MS = 10_000;
const FEED_MAX_BYTES = 3_000_000;
const FEED_CONCURRENCY = 8;
const DOWN_AFTER_FAILURES = 3;
const TOP_LIMIT = 7;
const SCHEMA_VERSION = 1;
// One honest name for every feed. A site that refuses it (KG-Portal answers 403) is shown as
// «не отвечает»; never pick names per site to get past a refusal.
const USER_AGENT = "Mozilla/5.0 (compatible; NewsFeedReader/1.0)";

const PATHS = {
  head: ["newsFeed", "head"],
  days: "newsDays",
  bodies: "newsBodies",
  state: ["newsState", "collector"],
  tmdbCache: ["newsState", "tmdbCache"],
};

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

function dayKey(ms) {
  return dayFormatter.format(new Date(ms));
}

function partId(day, index) {
  return `${day}_${index}`;
}

function byteSize(value) {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** Firestore rejects `undefined`; drop it recursively. */
function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) result[key] = clean(entry);
    }
    return result;
  }
  return value;
}

async function mapLimit(list, limit, task) {
  const results = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const index = next++;
      results[index] = await task(list[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return results;
}

async function readLimited(response, maxBytes) {
  const declared = Number(response.headers?.get?.("content-length") || 0);
  if (declared > maxBytes) {
    const error = new Error("Feed is too large");
    error.code = "NEWS_FEED_TOO_LARGE";
    throw error;
  }
  const bytes = typeof response.arrayBuffer === "function"
    ? new Uint8Array(await response.arrayBuffer())
    : new TextEncoder().encode(await response.text());
  if (bytes.length > maxBytes) {
    const error = new Error("Feed is too large");
    error.code = "NEWS_FEED_TOO_LARGE";
    throw error;
  }
  return decodeFeedBody(bytes, response.headers?.get?.("content-type") || "");
}

/** One conditional request. Never throws: errors come back as `{ status: "error" }`. */
async function fetchFeed(feed, previous = {}, { fetchImpl = fetch, timeoutMs = FEED_TIMEOUT_MS } = {}) {
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: feed.format === "dtf"
      ? "application/json"
      : "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5",
  };
  if (previous.etag) headers["If-None-Match"] = previous.etag;
  if (previous.lastModified) headers["If-Modified-Since"] = previous.lastModified;
  try {
    const response = await fetchImpl(feed.url, {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 304) {
      return { status: "not_modified", items: [], etag: previous.etag || null, lastModified: previous.lastModified || null };
    }
    if (!response.ok) return { status: "error", error: `HTTP_${response.status}`, items: [] };
    const text = await readLimited(response, FEED_MAX_BYTES);
    const items = parseFeed(text, feed);
    return {
      status: "ok",
      items,
      etag: response.headers.get("etag") || null,
      lastModified: response.headers.get("last-modified") || null,
    };
  } catch (error) {
    const code = error?.code || (error?.name === "TimeoutError" || error?.name === "AbortError" ? "TIMEOUT" : "FETCH_FAILED");
    return { status: "error", error: String(code).slice(0, 60), items: [] };
  }
}

function nextFeedState(previous = {}, result, now) {
  const state = {
    etag: previous.etag || null,
    lastModified: previous.lastModified || null,
    lastAttemptAt: now,
    lastSuccessAt: previous.lastSuccessAt || null,
    failures: previous.failures || 0,
    lastError: previous.lastError || null,
    lastStatus: result.status,
    lastItemCount: previous.lastItemCount || 0,
  };
  if (result.status === "error") {
    state.failures += 1;
    state.lastError = result.error;
    return state;
  }
  state.failures = 0;
  state.lastError = null;
  state.lastSuccessAt = now;
  state.etag = result.etag;
  state.lastModified = result.lastModified;
  if (result.status === "ok") state.lastItemCount = result.items.length;
  return state;
}

/** Feed health per source, for the «не отвечает» mark in Settings. */
function sourceStatuses(feedStates, sources = NEWS_SOURCES) {
  return publicSourceList(sources).map(source => {
    const feeds = sources.find(entry => entry.id === source.id).feeds.map(feed => feedStates[feed.id] || null);
    const attempted = feeds.filter(Boolean);
    const healthy = attempted.filter(state => state.failures < DOWN_AFTER_FAILURES && state.lastSuccessAt);
    const status = !attempted.length ? "unknown" : healthy.length ? "ok" : "down";
    const lastSuccessAt = Math.max(0, ...attempted.map(state => state.lastSuccessAt || 0)) || null;
    const failures = attempted.length ? Math.min(...attempted.map(state => state.failures || 0)) : 0;
    const lastError = status === "down" ? attempted.map(state => state.lastError).find(Boolean) || null : null;
    return { ...source, status, lastSuccessAt, failures, lastError };
  });
}

function emptyHead() {
  return { schemaVersion: SCHEMA_VERSION, days: [], top: [] };
}

/** Fields of a stored cluster (`tokens`, `memberTokens` and `_body` are run-only). */
function storedCluster(cluster) {
  const { tokens, memberTokens, memberLangs, _body, _part, body, ...stored } = cluster;
  void tokens; void memberTokens; void memberLangs; void _body; void _part; void body;
  return clean(stored);
}

function newCluster(item) {
  const publishedAt = new Date(item.publishedAt).toISOString();
  const cluster = {
    id: `n${hashId(item.url, 15)}`,
    url: item.url,
    sourceId: item.sourceId,
    title: item.title,
    summary: item.summary || "",
    lang: item.lang || "en",
    kind: item.kind || "editorial",
    image: item.image || null,
    publishedAt,
    lastSeenAt: publishedAt,
    category: item.category,
    types: item.types,
    outletCount: 1,
    also: [],
    titles: item.titles || [],
    people: item.people || [],
    video: item.video || null,
    pageChecked: item.pageChecked || undefined,
    textChecked: item.textChecked || undefined,
    bodySource: item.body?.length ? item.bodySource : undefined,
    spoiler: item.spoiler || { flagged: false },
    event: item.event || undefined,
    bodyRef: null,
    tokens: item.tokens,
    memberTokens: [item.tokens],
    memberLangs: [item.lang || "en"],
    _body: item.body || null,
  };
  if (item.pending?.length) cluster.pendingLookups = item.pending;
  return cluster;
}

function memberTokensOf(cluster) {
  return [cluster.title, ...(cluster.also || []).map(entry => entry.title || "")].map(tokenize);
}

/**
 * One collector run. `request` is a TMDB client (see newsTmdb.createTmdbClient) or null;
 * `digester` writes Russian headlines and retellings (newsDigest.createNewsDigester) or is null.
 * Returns a summary for the log.
 */
async function runNewsCollector({
  db,
  fetchImpl = fetch,
  request = null,
  digester = null,
  now = () => Date.now(),
  logger = console,
  sources = NEWS_SOURCES,
  maxTmdbRequests = 60,
  maxPageRequests = PAGE_LIMIT,
  toTimestamp = null,
  partByteLimit = PART_BYTE_LIMIT,
  bodyPartByteLimit = BODY_PART_BYTE_LIMIT,
} = {}) {
  const runAt = now();
  const headRef = db.collection(PATHS.head[0]).doc(PATHS.head[1]);
  const stateRef = db.collection(PATHS.state[0]).doc(PATHS.state[1]);
  const cacheRef = db.collection(PATHS.tmdbCache[0]).doc(PATHS.tmdbCache[1]);
  const [headSnap, stateSnap] = await Promise.all([headRef.get(), stateRef.get()]);
  const head = headSnap.exists ? { ...emptyHead(), ...headSnap.data() } : emptyHead();
  const previousState = stateSnap.exists ? stateSnap.data() || {} : {};
  const feedStates = { ...(previousState.feeds || {}) };
  const summary = { feeds: 0, feedErrors: 0, notModified: 0, fetched: 0, fresh: 0, created: 0, merged: 0, linked: 0, deletedDays: 0, reads: 2, writes: 0, deletes: 0, tmdbRequests: 0, pages: 0 };

  // 1. Feeds, each on its own: one failing feed never stops the others.
  const feeds = listFeeds(sources);
  const results = await mapLimit(feeds, FEED_CONCURRENCY, feed => fetchFeed(feed, feedStates[feed.id] || {}, { fetchImpl }));
  const retentionCutoffDay = dayKey(runAt - (RETENTION_DAYS - 1) * 24 * HOUR_MS);
  const candidates = new Map();
  feeds.forEach((feed, index) => {
    const result = results[index];
    const previous = feedStates[feed.id] || {};
    summary.feeds += 1;
    if (result.status === "error") {
      summary.feedErrors += 1;
      logger.warn?.(`[news] Feed failed: ${feed.id} ${result.error}`);
    }
    if (result.status === "not_modified") summary.notModified += 1;
    const windowMs = previous.lastSuccessAt ? FRESH_WINDOW_MS : BOOTSTRAP_WINDOW_MS;
    feedStates[feed.id] = nextFeedState(previous, result, runAt);
    const source = sources.find(entry => entry.id === feed.sourceId);
    for (const item of result.items) {
      summary.fetched += 1;
      if (item.publishedAt > runAt + FUTURE_TOLERANCE_MS) continue;
      if (runAt - item.publishedAt > windowMs) continue;
      if (dayKey(item.publishedAt) < retentionCutoffDay) continue;
      if (!isRelevant(item, source)) continue;
      // The same article in the main and a rubric feed: the rubric feed's category wins.
      const existing = candidates.get(item.url);
      if (existing && existing.feedCategory !== "other") continue;
      candidates.set(item.url, { ...item, youtube: Boolean(source.youtube) });
    }
  });

  // 2. Load the days that new items or the clustering window touch.
  const neededDays = new Set();
  for (let time = runAt - FRESH_WINDOW_MS; time <= runAt; time += 6 * HOUR_MS) neededDays.add(dayKey(time));
  neededDays.add(dayKey(runAt));
  for (const item of candidates.values()) neededDays.add(dayKey(item.publishedAt));
  const days = new Map();
  for (const entry of head.days || []) {
    days.set(entry.day, {
      day: entry.day,
      parts: (entry.parts || []).map(part => ({ ...part, items: null, dirty: false })),
      bodyParts: (entry.bodyParts || []).map(part => ({ ...part })),
      loaded: false,
    });
  }
  const loadRefs = [];
  for (const day of neededDays) {
    const state = days.get(day);
    if (!state) continue;
    state.loaded = true;
    for (const part of state.parts) loadRefs.push({ part, ref: db.collection(PATHS.days).doc(part.id) });
  }
  const snaps = await Promise.all(loadRefs.map(entry => entry.ref.get()));
  summary.reads += snaps.length;
  const pool = [];
  const urlIndex = new Set();
  snaps.forEach((snap, index) => {
    const { part } = loadRefs[index];
    const items = snap.exists ? (snap.data()?.items || []) : [];
    part.items = items;
    for (const cluster of items) {
      cluster._part = part;
      cluster.memberTokens = memberTokensOf(cluster);
      cluster.memberLangs = [cluster.lang || "en", ...(cluster.also || []).map(entry => entry.lang || "en")];
      cluster.tokens = cluster.memberTokens[0];
      pool.push(cluster);
      urlIndex.add(cluster.url);
      for (const entry of cluster.also || []) urlIndex.add(entry.url);
    }
  });

  const fresh = [...candidates.values()].filter(item => !urlIndex.has(item.url));
  summary.fresh = fresh.length;
  fresh.sort((left, right) => right.publishedAt - left.publishedAt);

  // 2b. A trailer, a picture and missing text from article pages: new items first, then stored
  // clusters of the last 48 hours, within the run's page budget (newsPageMedia picks which).
  const recent = pool
    .filter(cluster => runAt - Date.parse(cluster.publishedAt) <= FRESH_WINDOW_MS)
    .sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
  const pageTexts = [];
  summary.pages = await addPageMedia([...fresh, ...recent], sources, {
    fetchImpl,
    limit: maxPageRequests,
    onChange: target => {
      if (!target._part) return;
      target._part.dirty = true;
      if (target.body?.length) {
        target._body = target.body;
        delete target.body;
        pageTexts.push(target);
      }
    },
  });
  const pendingClusters = pool.filter(cluster => cluster.pendingLookups?.length);

  // 3. TMDB links, newest first, within the run's request budget.
  let linker = null;
  const undigested = Boolean(digester) && pool.some(cluster => !cluster.digested);
  if (request && (fresh.length || pendingClusters.length || undigested)) {
    const cacheSnap = await cacheRef.get();
    summary.reads += 1;
    linker = createNewsLinker({
      request,
      cacheEntries: parseCache(cacheSnap.exists ? cacheSnap.data()?.entries : "{}"),
      maxRequests: maxTmdbRequests,
      now: runAt,
    });
  }
  for (const item of fresh) {
    const link = linker ? await linker.link(item) : { titles: [], people: [], pending: [] };
    item.titles = link.titles;
    item.people = link.people;
    item.pending = link.pending;
    if (link.titles.length || link.people.length) summary.linked += 1;
    item.types = detectTypes(item, { youtube: item.youtube });
    item.spoiler = detectSpoiler(item);
    item.event = detectEvent(item, runAt);
    item.category = categorize(item, item.titles);
    item.tokens = tokenize(item.title);
  }
  if (linker) {
    for (const cluster of pendingClusters) {
      const link = await linker.linkCandidates(cluster.pendingLookups);
      if (link.pending.length === cluster.pendingLookups.length) continue;
      cluster.titles = [...(cluster.titles || []), ...link.titles.filter(title => !(cluster.titles || []).some(known => known.tmdbId === title.tmdbId && known.mediaType === title.mediaType))].slice(0, 3);
      cluster.people = [...(cluster.people || []), ...link.people.filter(person => !(cluster.people || []).some(known => known.tmdbId === person.tmdbId))].slice(0, 5);
      if (link.pending.length) cluster.pendingLookups = link.pending;
      else delete cluster.pendingLookups;
      if (cluster.category === "other" && cluster.titles.length) {
        cluster.category = categorize({ title: cluster.title, summary: cluster.summary, url: cluster.url, categories: [] }, cluster.titles);
      }
      cluster._part.dirty = true;
    }
  }

  // 4. Clusters: oldest first, so the first outlet to publish stays the main publication.
  const idf = buildIdf([...pool.flatMap(cluster => cluster.memberTokens), ...fresh.map(item => item.tokens)]);
  const created = [];
  for (const item of fresh.slice().sort((left, right) => left.publishedAt - right.publishedAt)) {
    const target = findCluster(item, pool, idf);
    if (target) {
      addToCluster(target, item);
      if (target._part) target._part.dirty = true;
      summary.merged += 1;
      continue;
    }
    const cluster = newCluster(item);
    pool.push(cluster);
    created.push(cluster);
  }
  summary.created = created.length;

  // 4b. Russian headlines and retellings; the film the digest names is linked like any other.
  const touch = cluster => { if (cluster._part) cluster._part.dirty = true; };
  let digestState = previousState.digest || {};
  if (digester) {
    const named = [];
    const digested = await digester.digest(pool, {
      state: digestState,
      now: runAt,
      textOf: cluster => cluster._body?.join(" "),
      onChange: cluster => {
        touch(cluster);
        if (cluster.subject) named.push(cluster);
      },
    });
    digestState = digested.state;
    summary.digest = digested.stats;
    for (const cluster of linker ? named : []) {
      const { name } = cluster.subject;
      const link = await linker.linkCandidates([{ key: normalizeName(name), text: name, lang: "en" }]);
      if (link.pending.length) cluster.pendingLookups = [...link.pending, ...(cluster.pendingLookups || [])].slice(0, 4);
      const [title] = link.titles;
      if (!title) continue;
      cluster.titles = [title, ...(cluster.titles || []).filter(known => known.tmdbId !== title.tmdbId || known.mediaType !== title.mediaType)].slice(0, 3);
      if (cluster.category === "other") cluster.category = title.anime ? "anime" : title.mediaType;
    }
  }

  // 4c. Which film or series each cluster is about.
  const stories = assignStories(pool, { registry: previousState.stories, now: runAt, onChange: touch });
  summary.stories = new Set(pool.map(cluster => cluster.story?.key).filter(Boolean)).size;

  // 5. Place new clusters into day parts, and texts (of new clusters, and page texts of stored
  // ones) into body parts.
  const bodyWrites = new Map();
  function dayState(day) {
    let state = days.get(day);
    if (!state) {
      state = { day, parts: [], bodyParts: [], loaded: true };
      days.set(day, state);
    }
    return state;
  }
  function placeBody(cluster, state) {
    if (!cluster._body?.length || cluster.bodyRef) return;
    const text = cluster._body.join("\n\n");
    const size = Buffer.byteLength(text, "utf8") + cluster.id.length + 8;
    let bodyPart = state.bodyParts[state.bodyParts.length - 1];
    if (!bodyPart || bodyPart.bytes + size > bodyPartByteLimit) {
      bodyPart = { id: partId(state.day, state.bodyParts.length), rev: 0, bytes: 0, count: 0 };
      state.bodyParts.push(bodyPart);
    }
    bodyPart.bytes += size;
    bodyPart.count += 1;
    bodyPart.rev += 1;
    cluster.bodyRef = bodyPart.id;
    if (!bodyWrites.has(bodyPart.id)) bodyWrites.set(bodyPart.id, { day: state.day, bodies: {} });
    bodyWrites.get(bodyPart.id).bodies[cluster.id] = text;
  }
  for (const cluster of pageTexts) placeBody(cluster, dayState(dayKey(Date.parse(cluster.publishedAt))));
  for (const cluster of created) {
    const day = dayKey(Date.parse(cluster.publishedAt));
    const state = dayState(day);
    placeBody(cluster, state);
    const size = byteSize(storedCluster(cluster));
    let part = state.parts[state.parts.length - 1];
    if (part && part.items === null) {
      // A part of a day outside the loaded window: never append to unread content.
      part = null;
    }
    if (!part || part.bytes + size > partByteLimit) {
      part = { id: partId(day, state.parts.length), rev: 0, count: 0, bytes: 0, items: [], dirty: true };
      state.parts.push(part);
    }
    part.items.push(cluster);
    part.bytes += size;
    cluster._part = part;
    part.dirty = true;
  }

  // 6. Retention: whole days, by id from the head, with no query reads.
  const deletions = [];
  for (const [day, state] of days) {
    if (day >= retentionCutoffDay) continue;
    for (const part of state.parts) deletions.push(db.collection(PATHS.days).doc(part.id));
    for (const part of state.bodyParts) deletions.push(db.collection(PATHS.bodies).doc(part.id));
    days.delete(day);
    summary.deletedDays += 1;
  }

  // 7. Writes: texts first, so a cluster never points at a missing body.
  for (const [id, entry] of bodyWrites) {
    const [day, index] = [entry.day, Number(id.split("_").pop())];
    await db.collection(PATHS.bodies).doc(id).set({ day, part: index, updatedAtMs: runAt, bodies: entry.bodies }, { merge: true });
    summary.writes += 1;
  }
  for (const state of days.values()) {
    for (const [index, part] of state.parts.entries()) {
      if (!part.dirty || !part.items) continue;
      part.items.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
      const items = part.items.map(storedCluster);
      part.rev = (part.rev || 0) + 1;
      part.count = items.length;
      part.bytes = byteSize(items);
      await db.collection(PATHS.days).doc(part.id).set({ day: state.day, part: index, rev: part.rev, updatedAtMs: runAt, items });
      summary.writes += 1;
    }
  }
  await Promise.all(deletions.map(ref => ref.delete()));
  summary.deletes = deletions.length;

  const top = pool
    .filter(cluster => cluster.outletCount >= 2 && runAt - Date.parse(cluster.publishedAt) <= 24 * HOUR_MS)
    .sort((left, right) => right.outletCount - left.outletCount || Date.parse(right.lastSeenAt) - Date.parse(left.lastSeenAt))
    .slice(0, TOP_LIMIT)
    .map(cluster => cluster.id);
  const contentChanged = bodyWrites.size > 0 || [...days.values()].some(state => state.parts.some(part => part.dirty)) || deletions.length > 0;
  const nextHead = clean({
    schemaVersion: SCHEMA_VERSION,
    timeZone: TIME_ZONE,
    retentionDays: RETENTION_DAYS,
    updatedAtMs: runAt,
    ...(toTimestamp ? { updatedAt: toTimestamp(runAt) } : {}),
    contentUpdatedAtMs: contentChanged ? runAt : head.contentUpdatedAtMs || runAt,
    days: [...days.values()]
      .sort((left, right) => (left.day < right.day ? 1 : -1))
      .map(state => ({
        day: state.day,
        count: state.parts.reduce((total, part) => total + (part.count || 0), 0),
        parts: state.parts.map(part => ({ id: part.id, rev: part.rev || 0, count: part.count || 0, bytes: part.bytes || 0 })),
        bodyParts: state.bodyParts.map(part => ({ id: part.id, rev: part.rev || 0, count: part.count || 0, bytes: part.bytes || 0 })),
      })),
    top,
    sources: sourceStatuses(feedStates, sources),
  });
  await headRef.set(nextHead);
  summary.writes += 1;
  if (linker?.changed) {
    await cacheRef.set({ entries: linker.serialize(), updatedAtMs: runAt });
    summary.writes += 1;
  }
  summary.tmdbRequests = linker?.requestsUsed || 0;
  await stateRef.set(clean({ feeds: feedStates, stories, digest: digestState, lastRun: { at: runAt, ...summary, durationMs: now() - runAt } }));
  summary.writes += 1;
  summary.durationMs = now() - runAt;
  return { ...summary, tmdb: linker?.stats || null, head: nextHead };
}

module.exports = {
  PATHS,
  dayKey,
  fetchFeed,
  runNewsCollector,
  sourceStatuses,
};
