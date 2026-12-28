/**
 * Linking news to TMDB titles and people.
 *
 * Candidates come from the item itself: quoted and italic phrases, title patterns
 * ("X Season 2", "X | Official Trailer") and RSS tags that also appear in the text. Each
 * candidate is one `/search/multi` request; only an exact (normalized) name match is
 * accepted, the most popular of them. A title then gets one `ru-RU` details request for its
 * Russian name and anime flag.
 *
 * Cache: one server-only document (`newsState/tmdbCache`, a JSON string so its entries are
 * not indexed). Matches are kept 30 days. An empty answer is kept with `retryAfter` 3 days,
 * never forever; a failed request (network, 5xx, rejected key) is not cached at all.
 * Each run spends at most `maxRequests` requests; what is left waits for the next run.
 */

const TMDB_API = "https://api.themoviedb.org/3";
const MATCH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISS_RETRY_MS = 3 * 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 2500;
const CANDIDATES_PER_ITEM = 4;
const REQUEST_TIMEOUT_MS = 8000;

// RSS tags that are rubrics, networks or genres, never a film or a person.
const GENERIC_TAGS = new Set([
  "news", "film", "films", "movie", "movies", "tv", "television", "series", "streaming", "features",
  "feature", "interviews", "interview", "reviews", "review", "exclusive", "exclusives", "breaking",
  "video", "videos", "trailer", "trailers", "awards", "anime", "manga", "netflix", "hulu", "disney",
  "disney+", "max", "hbo", "hbo max", "amazon", "prime video", "apple", "apple tv", "apple tv+",
  "paramount", "paramount+", "peacock", "crunchyroll", "box office", "opinion", "lists", "list",
  "action", "comedy", "drama", "horror", "thriller", "romance", "sci-fi", "fantasy", "animation",
  "documentary", "superhero", "marvel", "dc", "star wars", "games", "gaming", "music", "books",
  "celebrity", "celebrities", "business", "industry", "latest news", "top stories", "msn",
  "culture", "entertainment", "events", "festivals", "politics", "sports", "tech",
  "comedy movies", "drama movies", "romance movies", "superhero movies", "horror movies",
  "action movies", "anime news", "tv news", "movie news", "tv shows", "masked recs", "l a local",
  "plex", "youtube", "theaters",
  "кинопоиск", "иви", "ivi", "okko", "окко", "кион", "kion", "wink", "start", "премьер", "more tv",
  "кино", "сериал", "сериалы", "аниме", "трейлер", "новости", "нетфликс", "дисней",
]);

function normalizeName(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/ё/g, "е")
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function wordCount(text) {
  return String(text).trim().split(/\s+/).length;
}

function isPlausible(candidate) {
  const name = normalizeName(candidate);
  if (name.length < 2 || name.length > 80) return false;
  if (wordCount(candidate) > 7) return false;
  if (/^\d+$/.test(name)) return false;
  return !GENERIC_TAGS.has(name) && !GENERIC_TAGS.has(String(candidate).toLowerCase().trim());
}

const QUOTE_PATTERNS = [/«([^«»]{2,80})»/g, /„([^„“”]{2,80})[“”]/g, /[‘']([^‘’']{2,80})[’']/g, /[“"]([^“”"]{2,80})[”"]/g];
const TITLE_PATTERNS = [
  /^(.{2,60}?)\s*(?:\||[-–—]\s*)?\s*(?:Official\s+)?(?:Final\s+)?(?:Teaser\s+)?(?:Trailer|Teaser)\b/i,
  /^(.{2,60}?)\s+Season\s+\d+\b/i,
  /^(.{2,60}?)\s+(?:Review|Box Office)\s*[:|–—-]/i,
  /^(?:Review|Box Office)\s*[:|–—-]\s*(.{2,60}?)(?:\s+(?:is|isn't|was|delivers?|offers?)\b|[,:;]|$)/i,
  /^(.{2,60}?)\s+(?:Anime|Movie|Film|TV Series|Series)\s+(?:Reveals?|Gets?|Announces?|Unveils?|Shares?|Sets?|Confirms?|Casts?|Adds?)\b/i,
];

function cleanCandidate(text) {
  return String(text || "")
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’:,.;!?]+$/g, "")
    .replace(/\s+(?:Season|Part)\s+\d+$/i, match => (/part/i.test(match) ? match : ""))
    .replace(/\s+/g, " ")
    .trim();
}

/** Names a headline itself points at: in quotes (weight 5) or in a title pattern (4). */
function headlineNames(headline) {
  const names = [];
  const add = (text, weight) => {
    const name = cleanCandidate(text);
    if (isPlausible(name)) names.push({ text: name, weight });
  };
  for (const pattern of QUOTE_PATTERNS) {
    for (const match of headline.matchAll(pattern)) {
      // A quote of five or more words is speech, not a title.
      if (wordCount(match[1]) <= 6) add(match[1], 5);
    }
  }
  for (const pattern of TITLE_PATTERNS) {
    const match = headline.match(pattern);
    if (match) add(match[1], 4);
  }
  return names;
}

/** Lookup phrases for an item, strongest first, at most `CANDIDATES_PER_ITEM`. */
function extractCandidates(item) {
  const found = [];
  const add = (text, weight) => {
    const candidate = cleanCandidate(text);
    if (!isPlausible(candidate)) return;
    const key = normalizeName(candidate);
    const existing = found.find(entry => entry.key === key);
    if (existing) existing.weight = Math.max(existing.weight, weight);
    else found.push({ key, text: candidate, weight });
  };
  const headline = item.title || "";
  for (const { text, weight } of headlineNames(headline)) add(text, weight);
  for (const phrase of item.emphasized || []) add(phrase, 3);
  const text = `${headline} ${item.summary || ""}`.toLowerCase();
  for (const tag of item.categories || []) {
    const lower = tag.toLowerCase();
    if (lower.length >= 3 && text.includes(lower)) add(tag, headline.toLowerCase().includes(lower) ? 3 : 2);
  }
  return found
    .sort((left, right) => right.weight - left.weight)
    .slice(0, CANDIDATES_PER_ITEM)
    .map(entry => ({ key: entry.key, text: entry.text, lang: item.lang === "ru" ? "ru" : "en" }));
}

function yearOf(date) {
  const year = Number(String(date || "").slice(0, 4));
  return Number.isInteger(year) && year > 1880 ? year : undefined;
}

/** Best exact match in a `/search/multi` answer, or null. */
function pickSearchResult(results, key) {
  const exact = (results || []).filter(result => {
    if (!["movie", "tv", "person"].includes(result.media_type)) return false;
    const names = [result.title, result.name, result.original_title, result.original_name].filter(Boolean);
    if (!names.some(name => normalizeName(name) === key)) return false;
    if (result.media_type === "person") {
      return (result.popularity || 0) >= 1 && Boolean(result.known_for_department);
    }
    return (result.popularity || 0) >= 0.5 || (result.vote_count || 0) >= 10;
  });
  if (!exact.length) return null;
  return exact.sort((left, right) => (right.popularity || 0) - (left.popularity || 0))[0];
}

function isAnime(details, result) {
  const genres = (details?.genres || []).map(genre => genre.id).concat(result.genre_ids || []);
  const japanese = (details?.original_language || result.original_language) === "ja"
    || (details?.origin_country || result.origin_country || []).includes("JP");
  return genres.includes(16) && japanese;
}

/** Compact cache value of an accepted result. */
/** Production countries (ISO 3166-1) from details or the search result; [] when unknown. */
function originCountries(details, result) {
  const fromOrigin = details?.origin_country || result?.origin_country;
  if (Array.isArray(fromOrigin) && fromOrigin.length) return fromOrigin.map(String).slice(0, 6);
  const production = (details?.production_countries || []).map(country => country?.iso_3166_1).filter(Boolean);
  return production.slice(0, 6);
}

/**
 * Compact cache value of an accepted result. `lang` is the search language: an English
 * search takes the Russian name from `details` (ru-RU), a Russian one the English name.
 */
function compactEntity(result, details, lang = "en") {
  if (result.media_type === "person") {
    return { k: "p", id: result.id, n: result.name };
  }
  const found = result.title || result.name;
  const other = details?.title || details?.name;
  const value = {
    k: result.media_type === "tv" ? "t" : "m",
    id: result.id,
    n: lang === "ru" ? other || result.original_title || result.original_name || found : found,
  };
  const ru = lang === "ru" ? found : other;
  if (ru && ru !== value.n) value.ru = ru;
  value.oc = originCountries(details, result);
  const year = yearOf(result.release_date || result.first_air_date);
  if (year) value.y = year;
  if (result.poster_path) value.p = result.poster_path;
  if (result.backdrop_path) value.b = result.backdrop_path;
  if (isAnime(details, result)) value.a = 1;
  return value;
}

/** Page shape of a cached entity: a `titles[]` or `people[]` entry. */
function expandEntity(value) {
  if (!value) return null;
  if (value.k === "p") return { kind: "person", entry: { tmdbId: value.id, name: value.n } };
  const entry = {
    tmdbId: value.id,
    mediaType: value.k === "t" ? "tv" : "movie",
    title: value.n,
  };
  if (value.ru) entry.titleRu = value.ru;
  if (value.y) entry.year = value.y;
  if (value.p) entry.posterPath = value.p;
  if (value.b) entry.backdropPath = value.b;
  if (value.a) entry.anime = true;
  if (Array.isArray(value.oc)) entry.originCountries = value.oc;
  return { kind: "title", entry };
}

function parseCache(raw) {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Keeps the cache under `CACHE_LIMIT` entries: expired ones first, then the oldest. */
function pruneCache(entries, now) {
  const kept = Object.entries(entries).filter(([, entry]) => {
    if (!entry || typeof entry.at !== "number") return false;
    if (entry.v) return now - entry.at < MATCH_TTL_MS;
    return (entry.retryAfter || 0) > now;
  });
  kept.sort((left, right) => right[1].at - left[1].at);
  return Object.fromEntries(kept.slice(0, CACHE_LIMIT));
}

/**
 * A TMDB client over the shared key pool, with the legacy secret only while no key is
 * registered (the same rule as tmdbProxy). Resolves to `{ ok, status, data }`; `ok` is
 * false for network errors, 5xx and rejected keys, which callers must not cache.
 */
function createTmdbClient({ keyPool, getLegacySecretValue = () => "", fetchImpl = fetch, logger = console }) {
  return async function request(path, params) {
    const state = await keyPool.getActiveKeys();
    const keys = Array.isArray(state?.keys) ? state.keys : [];
    const legacy = state?.registeredCount === 0 ? String(getLegacySecretValue() || "").trim() : "";
    const candidates = keys.length ? keys : legacy ? [{ keyId: null, value: legacy, legacy: true }] : [];
    if (!candidates.length) return { ok: false, status: 503, data: null };
    const url = new URL(`${TMDB_API}${path}`);
    for (const [name, value] of Object.entries(params || {})) url.searchParams.set(name, String(value));
    for (const key of candidates) {
      try {
        const response = await fetchImpl(url, {
          headers: { Accept: "application/json", Authorization: `Bearer ${key.value}` },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if ([401, 403, 429].includes(response.status) && !key.legacy) {
          keyPool.reportOutcome({ keyId: key.keyId, outcome: "rejected" });
          continue;
        }
        if (!key.legacy) keyPool.reportOutcome({ keyId: key.keyId, outcome: "success" });
        if (!response.ok) return { ok: false, status: response.status, data: null };
        return { ok: true, status: response.status, data: await response.json() };
      } catch (error) {
        logger.warn?.("[newsTmdb] Request failed", { code: error?.code || error?.name || null });
        return { ok: false, status: 0, data: null };
      }
    }
    return { ok: false, status: 429, data: null };
  };
}

/**
 * The linker for one run. `request(path, params)` is a TMDB client; `cacheEntries` is the
 * parsed cache document. `link(item)` returns `{ titles, people, pending }`, where
 * `pending` lists the candidates left for a later run.
 */
function createNewsLinker({ request, cacheEntries = {}, maxRequests = 60, now = Date.now() }) {
  const cache = { ...cacheEntries };
  let requestsUsed = 0;
  let changed = false;
  const stats = { hits: 0, matches: 0, misses: 0, errors: 0 };

  function cacheKey(candidate) {
    return candidate.lang === "ru" ? `ru:${candidate.key}` : candidate.key;
  }

  function cached(key) {
    const entry = cache[key];
    if (!entry) return undefined;
    // Titles cached before `originCountries` existed are looked up again once.
    if (entry.v && entry.v.k !== "p" && !Array.isArray(entry.v.oc)) return undefined;
    if (entry.v && now - entry.at < MATCH_TTL_MS) return entry.v;
    if (!entry.v && (entry.retryAfter || 0) > now) return null;
    return undefined;
  }

  async function resolve(candidate) {
    const key = cacheKey(candidate);
    const lang = candidate.lang === "ru" ? "ru" : "en";
    const hit = cached(key);
    if (hit !== undefined) {
      stats.hits += 1;
      return { done: true, value: hit };
    }
    if (requestsUsed >= maxRequests) return { done: false };
    requestsUsed += 1;
    const search = await request("/search/multi", {
      query: candidate.text, include_adult: "false", language: lang === "ru" ? "ru-RU" : "en-US", page: "1",
    });
    if (!search.ok) {
      stats.errors += 1;
      return { done: false, failed: true };
    }
    const result = pickSearchResult(search.data?.results, candidate.key);
    if (!result) {
      cache[key] = { at: now, retryAfter: now + MISS_RETRY_MS };
      changed = true;
      stats.misses += 1;
      return { done: true, value: null };
    }
    let details = null;
    if (result.media_type !== "person" && requestsUsed < maxRequests) {
      requestsUsed += 1;
      const answer = await request(`/${result.media_type}/${result.id}`, { language: lang === "ru" ? "en-US" : "ru-RU" });
      if (answer.ok) details = answer.data;
    }
    const value = compactEntity(result, details, lang);
    cache[key] = { at: now, v: value };
    changed = true;
    stats.matches += 1;
    return { done: true, value };
  }

  async function linkCandidates(candidates) {
    const titles = [];
    const people = [];
    const pending = [];
    for (const candidate of candidates) {
      const outcome = await resolve(candidate);
      if (!outcome.done) {
        pending.push(candidate);
        continue;
      }
      const expanded = expandEntity(outcome.value);
      if (!expanded) continue;
      if (expanded.kind === "title" && !titles.some(title => title.tmdbId === expanded.entry.tmdbId && title.mediaType === expanded.entry.mediaType)) {
        titles.push(expanded.entry);
      }
      if (expanded.kind === "person" && !people.some(person => person.tmdbId === expanded.entry.tmdbId)) {
        people.push(expanded.entry);
      }
    }
    return { titles: titles.slice(0, 3), people: people.slice(0, 5), pending };
  }

  return {
    link: item => linkCandidates(extractCandidates(item)),
    linkCandidates,
    get requestsUsed() { return requestsUsed; },
    get changed() { return changed; },
    stats,
    serialize: () => JSON.stringify(pruneCache(cache, now)),
  };
}

module.exports = {
  CACHE_LIMIT,
  MISS_RETRY_MS,
  createNewsLinker,
  createTmdbClient,
  extractCandidates,
  headlineNames,
  normalizeName,
  parseCache,
  originCountries,
  pickSearchResult,
};
