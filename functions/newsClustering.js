/**
 * Merging one story from several outlets into a cluster: the first publication seen stays
 * the main one and the others go to `also`.
 *
 * Headlines are compared as weighted token sets: a token's weight is its inverse document
 * frequency over the headlines being compared, so "season", "trailer" or "Netflix" count
 * little and "Frieren" or "Doomsday" count a lot. A shared linked TMDB title, the same
 * YouTube video or the same non-generic type adds to the score. Two items of one outlet
 * are never merged (follow-ups are separate stories), and neither are items more than
 * `CLUSTER_WINDOW_MS` apart.
 *
 * Headlines are only compared within one language: Russian and English words never match.
 * Across languages an item joins a cluster when both are linked to the same TMDB title, share
 * a specific type (trailer, casting, …) and are at most `CROSS_LANGUAGE_WINDOW_MS` apart.
 * Russian tokens are cut to their first five letters, a crude stem that matches case endings
 * («Голлума», «Голлумом»).
 */

const CLUSTER_WINDOW_MS = 36 * 60 * 60 * 1000;
const MERGE_THRESHOLD = 0.5;
const ALSO_LIMIT = 24;
const CROSS_LANGUAGE_WINDOW_MS = 24 * 60 * 60 * 1000;
const CROSS_LANGUAGE_SCORE = 0.9;

const STOPWORDS = new Set(`a an and are as at be been being but by for from has have he her his how i if in into is it its
just me more most my new no not now of off on one only or our out over says say said she so than that the their them then
there these they this those to too up us was we were what when where which while who why will with would you your
after again all also any back before both can could did do does doing down during each even ever every get gets got
here him just like make makes many may might much must near need next other own same see seen set should since some
still such take takes very via way well yet about against among amid around because below between beyond despite
officially reveals revealed revealing reveal shares shared share announces announced announce confirms confirmed
report reports reported first look update updates latest watch exclusive video photos star stars
и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из
ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей
может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот
того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при
наконец два об другой хоть после над больше тот через эти нас про всего них какая много три эту моя свою этой перед
иногда лучше чуть том нельзя такой им более всегда между новый новые новая нового новом показали показал показала
представил представила представили рассказал рассказала рассказали стало известно также официально первый первые
первая`.split(/\s+/));

function normalizeForTokens(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/['’‘`]s\b/g, "")
    .replace(/&/g, " and ");
}

function stem(token) {
  if (/[а-я]/.test(token)) return token.length >= 6 ? token.slice(0, 5) : token;
  if (token.length > 5 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

function tokenize(text) {
  const tokens = new Set();
  for (const raw of normalizeForTokens(text).split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || STOPWORDS.has(raw)) continue;
    if (raw.length < 2 && !/^\d$/.test(raw)) continue;
    tokens.add(stem(raw));
  }
  return tokens;
}

/** Inverse document frequency over a set of token sets, smoothed. */
function buildIdf(tokenSets) {
  const frequency = new Map();
  for (const tokens of tokenSets) {
    for (const token of tokens) frequency.set(token, (frequency.get(token) || 0) + 1);
  }
  const total = tokenSets.length || 1;
  return token => Math.log(1 + (total + 1) / ((frequency.get(token) || 0) + 0.5));
}

function weightedDice(left, right, idf) {
  let shared = 0;
  let sum = 0;
  for (const token of left) {
    const weight = idf(token);
    sum += weight;
    if (right.has(token)) shared += weight;
  }
  for (const token of right) sum += idf(token);
  return sum ? (2 * shared) / sum : 0;
}

/** Neighbouring token pairs in headline order (a token set keeps first-seen order). */
function bigrams(tokens) {
  const list = [...tokens];
  const pairs = new Set();
  for (let index = 1; index < list.length; index += 1) pairs.add(`${list[index - 1]} ${list[index]}`);
  return pairs;
}

function titleKeys(titles) {
  return new Set((titles || []).map(title => `${title.mediaType}:${title.tmdbId}`));
}

function sharesAny(left, right) {
  for (const value of left) if (right.has(value)) return true;
  return false;
}

function specificTypes(types) {
  return new Set((types || []).filter(type => type !== "other"));
}

/** Score in 0..1+ for merging item `a` (a candidate) into cluster member `b`. */
function similarity(a, b, idf) {
  if (a.video?.youtubeId && a.video.youtubeId === b.video?.youtubeId) return 1;
  let score = weightedDice(a.tokens, b.tokens, idf);
  // Shared word pairs ("judi dench", "james bond") are names: up to +0.15.
  const pairs = bigrams(b.tokens);
  let sharedPairs = 0;
  for (const pair of bigrams(a.tokens)) if (pairs.has(pair)) sharedPairs += 1;
  score += Math.min(0.15, sharedPairs * 0.06);
  if (sharesAny(titleKeys(a.titles), titleKeys(b.titles))) score += 0.15;
  if (sharesAny(specificTypes(a.types), specificTypes(b.types))) score += 0.05;
  return score;
}

function clusterMembers(cluster) {
  return [
    { sourceId: cluster.sourceId, title: cluster.title, lang: cluster.lang, publishedAt: Date.parse(cluster.publishedAt) },
    ...(cluster.also || []).map(entry => ({ ...entry, publishedAt: Date.parse(entry.publishedAt) })),
  ];
}

/** Same TMDB title and a shared specific type: one story told in another language. */
function crossLanguageMatch(item, cluster) {
  if (Math.abs(item.publishedAt - Date.parse(cluster.publishedAt)) > CROSS_LANGUAGE_WINDOW_MS) return false;
  return sharesAny(titleKeys(item.titles), titleKeys(cluster.titles))
    && sharesAny(specificTypes(item.types), specificTypes(cluster.types));
}

/**
 * Best cluster for `item` among `clusters`, or null. `item` and each cluster carry
 * `tokens`; clusters also carry `memberTokens` (one set per member headline) and
 * `memberLangs` (the language of each).
 */
function findCluster(item, clusters, idf) {
  let best = null;
  let bestScore = MERGE_THRESHOLD;
  for (const cluster of clusters) {
    const members = clusterMembers(cluster);
    if (members.some(member => member.sourceId === item.sourceId)) continue;
    const clusterTime = Date.parse(cluster.publishedAt);
    if (Math.abs(item.publishedAt - clusterTime) > CLUSTER_WINDOW_MS) continue;
    const memberTokens = cluster.memberTokens || [cluster.tokens];
    const memberLangs = cluster.memberLangs || memberTokens.map(() => cluster.lang || "en");
    const itemLang = item.lang || "en";
    let score = 0;
    memberTokens.forEach((tokens, index) => {
      if ((memberLangs[index] || "en") !== itemLang) return;
      score = Math.max(score, similarity(item, { ...cluster, tokens }, idf));
    });
    if (memberLangs.some(lang => (lang || "en") !== itemLang) && crossLanguageMatch(item, cluster)) {
      score = Math.max(score, CROSS_LANGUAGE_SCORE);
    }
    if (score > bestScore) {
      best = cluster;
      bestScore = score;
    }
  }
  return best;
}

function mergeUnique(list, extra, keyOf, limit) {
  const result = [...(list || [])];
  const keys = new Set(result.map(keyOf));
  for (const entry of extra || []) {
    const key = keyOf(entry);
    if (keys.has(key)) continue;
    keys.add(key);
    result.push(entry);
    if (result.length >= limit) break;
  }
  return result;
}

/** Adds `item` to `cluster` in place. */
function addToCluster(cluster, item) {
  cluster.also = cluster.also || [];
  if (cluster.also.length < ALSO_LIMIT) {
    const entry = {
      sourceId: item.sourceId,
      url: item.url,
      title: item.title,
      publishedAt: new Date(item.publishedAt).toISOString(),
      lang: item.lang || "en",
      kind: item.kind || "editorial",
    };
    // In another language than the main one the page may show it as the main publication,
    // so it keeps its own teaser and picture.
    if (entry.lang !== (cluster.lang || "en")) {
      if (item.summary) entry.summary = item.summary;
      if (item.image) entry.image = item.image;
    }
    cluster.also.push(entry);
  }
  cluster.outletCount = 1 + cluster.also.length;
  cluster.lastSeenAt = new Date(Math.max(Date.parse(cluster.lastSeenAt || cluster.publishedAt), item.publishedAt)).toISOString();
  if (!cluster.image && item.image) cluster.image = item.image;
  if (!cluster.video && item.video) cluster.video = item.video;
  if (!cluster.summary && item.summary) cluster.summary = item.summary;
  cluster.titles = mergeUnique(cluster.titles, item.titles, title => `${title.mediaType}:${title.tmdbId}`, 3);
  cluster.people = mergeUnique(cluster.people, item.people, person => person.tmdbId, 5);
  const types = new Set([...(cluster.types || []), ...(item.types || [])]);
  if (types.size > 1) types.delete("other");
  cluster.types = [...types];
  if (cluster.category === "other" && item.category && item.category !== "other") cluster.category = item.category;
  if (item.spoiler?.flagged && !cluster.spoiler?.flagged) cluster.spoiler = item.spoiler;
  if (cluster.memberTokens) cluster.memberTokens.push(item.tokens);
  if (cluster.memberLangs) cluster.memberLangs.push(item.lang || "en");
  return cluster;
}

module.exports = {
  ALSO_LIMIT,
  CLUSTER_WINDOW_MS,
  CROSS_LANGUAGE_WINDOW_MS,
  MERGE_THRESHOLD,
  addToCluster,
  buildIdf,
  findCluster,
  similarity,
  tokenize,
};
