/**
 * Stories («сюжеты»): which film or series a cluster is about, so that the page can put every
 * piece of news about it together. A cluster gets `story: { key, name, nameRu }`.
 *
 * Names come from the AI digest (`cluster.subject`), from linked TMDB titles that a headline
 * really mentions, and from names in quotes or title patterns («‘Werwulf’», "X Season 2"). A name
 * nobody confirmed counts only when several headlines use it. A headline then belongs to the
 * earliest known name in it, so ‘Harry Potter’, "Harry Potter Season 2" and «сериал о Гарри
 * Поттере» meet under one key.
 *
 * One key covers numbered parts ("Dune: Part Three", "Dune 3", "Dune"); a named part keeps its
 * own and is also known by the part's name alone ("Avengers: Doomsday", "Doomsday"). Names of the
 * last week stay in the registry (`newsState/collector.stories`), so keys do not change between
 * runs. Pure functions over clusters and that registry.
 */
const { stem } = require("./newsClustering");
const { headlineNames } = require("./newsTmdb");

const REGISTRY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REGISTRY_LIMIT = 250;
// "Part Three", "Season 2", «часть третья», "3", "IV": the same story as the name before it.
const NUMBERED = /^(?:(?:part|chapter|volume|vol|season|book|часть|глава|том|сезон)(?:\s|$).*|\d{1,2}|[ivx]{1,4})$/iu;
const NUMBERED_TAIL = /[\s:,–—-]+(?:(?:part|chapter|volume|vol\.?|season|book|часть|глава|том|сезон)\s+[\p{L}\d]+|\d{1,2}|[ivx]{2,4})$/iu;
const RU_ENDING = /[аяыиуюеой]$/u;

function fold(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u0305\u0307-\u036f]/g, "")
    .normalize("NFC")
    .replace(/['’‘`]s(?![\p{L}\p{N}])/gu, "")
    .replace(/['’‘`]/g, "")
    .replace(/&/g, " and ");
}

/** A word without its case ending: «Дюна», «Дюны» and «Поттер», «Поттера» are one. */
function nameStem(word) {
  const lower = word.toLowerCase().replace(/ё/g, "е");
  if (/[а-я]/.test(lower) && lower.length >= 4 && lower.length <= 5) return lower.replace(RU_ENDING, "");
  return stem(lower);
}

function words(text) {
  return fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function nameTokens(name) {
  const list = words(name).map(nameStem);
  return list.length > 1 && /^(?:the|a|an)$/.test(list[0]) ? list.slice(1) : list;
}

/** Key and aliases (token lists) of a name. `base` is the part before the colon when it may stand for all. */
function describe(name) {
  const clean = String(name || "").replace(/\s+/g, " ").trim();
  const [head, ...rest] = clean.split(/\s*:\s+|\s+[–—-]\s+/);
  const tail = rest.join(" ");
  let main = clean;
  const aliases = [];
  if (tail && NUMBERED.test(tail)) main = head;
  else if (tail) {
    const tokens = nameTokens(tail);
    // «Doomsday», «The Hunt for Gollum»: a part's name alone, when it is a name and not a common word.
    if (tokens.some(token => token.length >= 6) || tokens.length >= 2) aliases.push(tokens);
  }
  main = main.replace(NUMBERED_TAIL, "") || main;
  const tokens = nameTokens(main);
  const headTokens = tail ? nameTokens(head) : [];
  return {
    key: tokens.join(" "),
    aliases: [tokens, ...aliases],
    base: tail && !NUMBERED.test(tail) && headTokens.length === 1 ? headTokens[0] : null,
  };
}

const headlinesOf = cluster => [cluster.title, ...(cluster.also || []).map(entry => entry.title)].filter(Boolean);

/** Words that the week's texts use without a capital letter: a one-word title like that proves nothing. */
function commonWords(clusters) {
  const common = new Set();
  for (const cluster of clusters) {
    for (const word of words([cluster.summary, ...headlinesOf(cluster)].join(" "))) {
      if (/^\p{Ll}/u.test(word)) common.add(nameStem(word));
    }
  }
  return common;
}

/**
 * Where `alias` stands in a headline, or -1. A one-word name needs a capital letter and, when the
 * word is a common one, quotes around it.
 */
function mentionAt(headline, alias, common) {
  const { tokens, raw, quoted } = headline;
  for (let index = 0; index + alias.length <= tokens.length; index += 1) {
    if (!alias.every((token, offset) => tokens[index + offset] === token)) continue;
    if (alias.length > 1) return index;
    if (!/^[\p{Lu}\d]/u.test(raw[index])) continue;
    if (alias[0].length < 3 || (common.has(alias[0]) && !quoted.has(alias[0]))) continue;
    return index;
  }
  return -1;
}

function readHeadline(text) {
  const raw = words(text);
  const names = headlineNames(text).map(entry => entry.text);
  return { raw, tokens: raw.map(nameStem), names, quoted: new Set(names.map(name => describe(name).key)) };
}

function restore(registry, now) {
  const stories = new Map();
  for (const [key, entry] of Object.entries(registry || {})) {
    if (!entry || now - (entry.at || 0) > REGISTRY_TTL_MS) continue;
    stories.set(key, { ...entry, key, aliases: new Set(entry.aliases || []), bases: new Set(entry.bases || []), votes: new Map() });
  }
  return stories;
}

/**
 * Gives every cluster its story, in place, and calls `onChange(cluster)` for each that changed.
 * Returns the registry to store.
 */
function assignStories(clusters, { registry = {}, now = Date.now(), onChange = () => {} } = {}) {
  const stories = restore(registry, now);
  const common = commonWords(clusters);
  const headlines = new Map(clusters.map(cluster => [cluster, headlinesOf(cluster).map(readHeadline)]));

  const byAlias = alias => {
    for (const story of stories.values()) if (story.aliases.has(alias)) return story;
    return null;
  };
  function learn(names, { title = null } = {}) {
    const described = names.filter(Boolean).map(describe).filter(entry => entry.key);
    if (!described.length) return null;
    let story = described.map(entry => stories.get(entry.key) || byAlias(entry.key)).find(Boolean);
    if (!story) {
      story = { key: described[0].key, name: names[0], aliases: new Set(), bases: new Set(), votes: new Map() };
      stories.set(story.key, story);
    }
    for (const entry of described) {
      for (const alias of entry.aliases) if (alias.length) story.aliases.add(alias.join(" "));
      if (entry.base) story.bases.add(entry.base);
    }
    story.at = now;
    if (title) {
      const id = `${title.mediaType}:${title.tmdbId}`;
      const vote = story.votes.get(id) || { title, count: 0 };
      vote.count += 1;
      story.votes.set(id, vote);
    }
    return story;
  }

  // 1. Confirmed names: the digest's subject, then linked titles a headline mentions.
  const bySubject = new Map();
  for (const cluster of clusters) {
    if (!cluster.subject?.name) continue;
    const linked = (cluster.titles || [])[0];
    const isLinked = linked && [linked.title, linked.titleRu].some(name => name && describe(name).key === describe(cluster.subject.name).key);
    const story = learn([cluster.subject.name, cluster.subject.nameRu, ...(isLinked ? [linked.title, linked.titleRu] : [])], { title: isLinked ? linked : null });
    if (!story) continue;
    if (cluster.subject.nameRu) story.nameRu = cluster.subject.nameRu;
    bySubject.set(cluster, story);
  }
  for (const cluster of clusters) {
    for (const title of cluster.titles || []) {
      const names = [title.title, title.titleRu].filter(Boolean);
      const mentioned = names.some(name => describe(name).aliases.some(alias =>
        headlines.get(cluster).some(headline => mentionAt(headline, alias, common) >= 0)));
      if (mentioned) learn(names, { title });
    }
  }

  // 2. Names only headlines give: two of them must agree, in two outlets.
  const guesses = new Map();
  for (const cluster of clusters) {
    for (const name of new Set(headlines.get(cluster).flatMap(headline => headline.names))) {
      const { key } = describe(name);
      // A name keeps its capitals; a quoted phrase does not.
      if (!key || !words(name).filter(word => word.length > 3).every(word => /^[\p{Lu}\d]/u.test(word))) {
        if (!key || !/[а-яё]/i.test(name) || !/^[А-ЯЁ]/.test(name)) continue;
      }
      const guess = guesses.get(key) || { names: new Map(), outlets: new Set(), clusters: 0 };
      guess.names.set(name, (guess.names.get(name) || 0) + 1);
      guess.outlets.add(cluster.sourceId);
      guess.clusters += 1;
      guesses.set(key, guess);
    }
  }
  const agreed = [...guesses.values()].filter(guess => guess.clusters >= 2 && guess.outlets.size >= 2);
  // The full name first: ‘Doomsday’ then finds "Avengers: Doomsday".
  const fullest = guess => Math.max(...[...guess.names.keys()].map(name => name.length));
  for (const guess of agreed.sort((left, right) => fullest(right) - fullest(left))) {
    // Said equally often: the fuller English name, the shorter Russian one (its nominative).
    const order = ([name]) => (/[а-яё]/i.test(name) ? name.length : -name.length);
    learn([...guess.names].sort((left, right) => right[1] - left[1] || order(left) - order(right)).map(([name]) => name));
  }

  // 3. The part before a colon stands for the whole name while only one story has it.
  const bases = new Map();
  for (const story of stories.values()) for (const base of story.bases) bases.set(base, [...(bases.get(base) || []), story]);
  for (const [base, owners] of bases) {
    if (owners.length !== 1) continue;
    const own = stories.get(base);
    if (own && own !== owners[0]) {
      for (const alias of own.aliases) owners[0].aliases.add(alias);
      for (const [cluster, story] of bySubject) if (story === own) bySubject.set(cluster, owners[0]);
      stories.delete(base);
    }
    owners[0].aliases.add(base);
  }

  // 4. Every cluster: its subject, else the earliest (then the longest) known name in a headline.
  const known = [...stories.values()].flatMap(story => [...story.aliases].map(alias => ({ story, alias: alias.split(" ") })));
  for (const story of stories.values()) {
    const best = [...story.votes.values()].sort((left, right) => right.count - left.count || (right.title.year || 0) - (left.title.year || 0))[0];
    if (best) story.title = best.title;
    if (story.title?.titleRu) story.nameRu = story.title.titleRu;
    if (story.title?.title) story.name = story.title.title;
  }
  for (const cluster of clusters) {
    let found = bySubject.get(cluster) || null;
    if (!found && !cluster.subject) {
      let best = null;
      for (const headline of headlines.get(cluster)) {
        for (const { story, alias } of known) {
          const at = mentionAt(headline, alias, common);
          if (at < 0) continue;
          if (!best || at < best.at || (at === best.at && alias.length > best.length)) best = { story, at, length: alias.length };
        }
        if (best) break;
      }
      found = best?.story || null;
    }
    const story = found ? { key: found.key, name: found.name, ...(found.nameRu ? { nameRu: found.nameRu } : {}) } : null;
    const before = JSON.stringify([cluster.story || null, cluster.titles || []]);
    if (story) cluster.story = story; else delete cluster.story;
    if (found) {
      found.at = now;
      if (found.title && !(cluster.titles || []).some(title => title.tmdbId === found.title.tmdbId && title.mediaType === found.title.mediaType)) {
        cluster.titles = [found.title, ...(cluster.titles || [])].slice(0, 3);
      }
    }
    if (JSON.stringify([cluster.story || null, cluster.titles || []]) !== before) onChange(cluster);
  }

  return Object.fromEntries([...stories.values()]
    .sort((left, right) => right.at - left.at)
    .slice(0, REGISTRY_LIMIT)
    .map(({ key, name, nameRu, aliases, bases, title, at }) => [key, { name, nameRu, aliases: [...aliases], bases: [...bases], title, at }]));
}

module.exports = { assignStories, describe };
