/**
 * Keyword and rubric rules for «Новости»: relevance, category, types and the spoiler flag.
 * Pure functions over a normalized item (see newsParser.normalizeBlock).
 *
 * English rules use `\b`. Russian rules are built by `ru()`: JavaScript's `\b` knows only
 * ASCII letters, so a Cyrillic word boundary is `(?<![\p{L}\p{N}])` with the `u` flag, and
 * stems end in `\p{L}*` to take any ending («трейлер», «трейлера», «трейлеры»). Both rule sets
 * run on every item: Russian outlets quote English titles and the other way round.
 */

const NEWS_TYPES = [
  "trailer", "casting", "release_date", "renewal", "cancellation", "box_office", "review",
  "festival", "rumor", "digest",
];
const NEWS_CATEGORIES = ["movie", "tv", "anime", "other"];

/** A Cyrillic-safe pattern: alternatives start at a word boundary; `~` stands for `\p{L}*`. */
function ru(...alternatives) {
  const body = alternatives.map(alternative => alternative.replace(/~/g, "\\p{L}*")).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, "iu");
}

const TYPE_RULES = {
  trailer: [
    /\b(trailer|teaser|first look|sneak peek|promo video|pv)\b/i,
    ru("трейлер~", "тизер~", "промо-?ролик~", "ролик~", "первый взгляд", "превью"),
  ],
  casting: [
    /\b(casts|casting|cast as|cast in|recast(?:s|ing)?|joins?(?: the)? cast|joins|boards|to star|set to star|tapped to|lands? (?:the )?(?:lead|role)|in talks to (?:star|join|play|direct)|signs on|eyed (?:for|to))\b/i,
    /\b((?:additional|more|new|\d+ new|\d+ more) cast(?: members?)?|voice cast|cast members?)\b/i,
    ru("кастинг~", "сыгра~", "сыграет", "исполн~ роль", "получил~ роль", "утвердил~", "присоединил~", "пополнил~ (?:актёрский |актерский )?состав", "озвуч~", "сейю", "новые актёры", "новые актеры", "состав (?:озвучки|актёров|актеров)"),
  ],
  release_date: [
    /\b(release date|premiere date|sets? (?:a )?(?:\w+ )?(?:release |premiere |debut )?date|dated for|gets (?:a )?(?:release|premiere) date|moves? (?:up )?to (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*|delayed|postponed|pushed (?:back|to)|arrives? on|premieres? (?:on|in|this)|coming to (?:netflix|prime video|disney\+|hulu|max|hbo max|apple tv\+?|paramount\+|peacock|crunchyroll|theaters)|streaming (?:date|on))\b/i,
    ru("дата (?:выхода|премьеры|релиза|начала)", "дата и (?:трейлер~|постер~|тизер~)", "дату (?:выхода|премьеры|релиза)", "выйдет", "выходит", "стартует", "премьера состоится", "перенес~", "перенос~", "отложил~", "релиз намечен", "в прокат с", "в прокате с", "появится на"),
  ],
  renewal: [
    /\b(renew(?:s|ed|al)?|picked up for (?:a )?(?:second|third|fourth|fifth|new|\d+(?:st|nd|rd|th)) season|green-?lit|ordered to series|gets? (?:a )?season \d+|season \d+ (?:is )?confirmed)\b/i,
    ru("продлил~", "продлен~", "продлён~", "продлят", "получит (?:\\p{L}+ )?сезон", "новый сезон подтвержд~", "заказал~ (?:\\p{L}+ )?сезон"),
  ],
  cancellation: [
    /\b(cancel(?:l?ed|s|lation)?|axed|won't return|will not return|ends? after \d+ seasons?|not renewed)\b/i,
    ru("закрыл~", "закрыт~", "отменил~", "отменен~", "отменён~", "не продлил~", "не продлят", "не вернется", "не вернётся"),
  ],
  box_office: [
    /\bbox[- ]office\b/i,
    /\b(opening weekend|weekend (?:gross|haul|ticket)|ticket sales|grosse[sd]|global (?:debut|opening)|worldwide (?:total|haul|gross))\b/i,
    /\$\d+(?:\.\d+)?\s?(?:m|million|b|billion)\b.{0,40}\b(debut|opening|weekend|global|worldwide|domestic)\b/i,
    ru("кассов~", "бокс-?офис~", "сбор~", "собрал~", "кинопрокат~", "итоги (?:кино)?проката", "в прокате", "уик-?энд~", "уикенд~"),
  ],
  review: [
    /(^|\b)(review|reviewed|reviews)\b/i,
    /\bfirst reactions?\b/i,
    ru("рецензи~", "обзор~", "отзыв~ критик~", "первые отзывы", "впечатлени~", "посмотрел~"),
  ],
  festival: [
    /\b(festival|cannes|venice|berlinale|sundance|tiff|toronto film|telluride|sxsw|comic-con|anime expo|annecy|oscars|oscar (?:nominations?|nominees?|race|winners?|shortlist|contenders?|campaign)|academy awards?|golden globes?|emmys?|baftas?|sag awards|critics choice|crunchyroll anime awards|gotham awards|independent spirit|award nominations?|nominees)\b/i,
    ru("фестивал~", "кинофестивал~", "канн~", "венеци~", "берлинале", "кинотавр~", "оскар~", "золот~ глобус~", "эмми", "золот~ орл~", "преми[яиюей]", "номинац~", "номинант~", "лауреат~", "comic con", "комик-?кон~", "игромир~"),
  ],
  rumor: [
    /\b(rumou?rs?|rumou?red|reportedly|report:|leak(?:s|ed)?|insider|scoop|unconfirmed)\b/i,
    ru("слух~", "инсайд~", "по слухам", "якобы", "утечк~", "слил~"),
  ],
  digest: [
    /\b(top \d+|\d+ best|best (?:new )?(?:movies|films|shows|series|anime)|ranked|every .{2,40} ranked|\d+ (?:movies|films|shows|series|anime|things|actors|characters|moments|scenes|episodes)\b|what to watch|new (?:on|to) (?:netflix|prime video|disney\+|hulu|max|hbo max|apple tv\+?|paramount\+|peacock|crunchyroll)|everything coming to|coming to .{2,30} this (?:week|month)|streaming this week|this week in|roundup|weekly recap|guide to)\b/i,
    /^(?:the )?\d{1,2} (?:[\p{L}\d’'-]+ ){0,6}(?:movies|films|shows|sitcoms|thrillers|books|villains|heroes|performances|people share)\b/iu,
    ru("топ-?\\d+", "\\d+ (?:лучш~|главн~|фильм~|сериал~|аниме|мультфильм~|актер~|актёр~|момент~|сцен~)", "лучши~ (?:фильм~|сериал~|аниме)", "подборк~", "дайджест~", "итоги (?:недели|месяца|года)", "неделя кино", "что посмотреть", "(?:главные )?трейлеры (?:за неделю|недели)", "новинки (?:недели|месяца|стриминг~)", "все част~", "по порядку", "главные (?:фильмы|сериалы|премьеры)", "гид по", "новые (?:сериалы|фильмы|аниме) [—–-]"),
  ],
};

/** RSS rubrics that name a type directly. */
const RUBRIC_TYPES = [
  [/^(film |tv |movie |anime )?reviews?$/i, "review"],
  [/^(рецензии|обзоры)$/i, "review"],
  [/^(box office|бокс-офис|кассовые сборы|прокат)$/i, "box_office"],
  [/^(trailers?|трейлеры)$/i, "trailer"],
  [/^(casting|cast|кастинг)$/i, "casting"],
  [/^(festivals?|film festivals?|cannes|venice|sundance|tiff|berlinale|фестивали|премии)$/i, "festival"],
  [/^(rumou?rs?|слухи)$/i, "rumor"],
  [/^(lists?|подборки|топы|дайджест)$/i, "digest"],
];

const CATEGORY_RUBRICS = [
  [/^(anime|anime news|anime reviews|crunchyroll|аниме|новости аниме)$/i, "anime"],
  [/^(tv|television|tv news|tv reviews|tv shows?|series|streaming|tv features|сериалы|новости сериалов)$/i, "tv"],
  [/^(film|films|movies?|movie news|movie reviews|film news|film reviews|box office|кино|фильмы|бокс-офис)$/i, "movie"],
];

const URL_CATEGORY = [
  [/\/(anime)\//i, "anime"],
  [/\/(tv|television|tv-news|tv-reviews|tv-features|series|serials?)\//i, "tv"],
  [/\/(film|films|movies|movie-news|movie-reviews|box-office)\//i, "movie"],
];

const TV_WORDS = [
  /\b(season \d+|seasons?|episodes?|series premiere|series finale|showrunner|limited series|miniseries|sitcom|tv series|docuseries|renewed|spinoff series|pilot)\b/i,
  ru("сериал~", "сезон~", "эпизод~", "сери[яиюей]", "шоураннер~", "мини-?сериал~", "телешоу", "шоу"),
];
const MOVIE_WORDS = [
  /\b(movie|film|box office|sequel|prequel|in theaters|theatrical|director's cut|blockbuster)\b/i,
  ru("фильм~", "кино", "кинопрокат~", "прокат~", "сиквел~", "приквел~", "блокбастер~", "в кинотеатрах", "полнометраж~", "мультфильм~"),
];
const ANIME_WORDS = [
  /\b(anime|manga|crunchyroll|isekai|shonen|shōnen|seinen|light novel|studio ghibli|mappa|toei animation)\b/i,
  ru("аниме", "манг~", "ранобэ", "исэкай", "сейю", "гибли", "ova", "онгоинг~"),
];

const RELEVANT_WORDS = /\b(movie|movies|film|films|series|season|episode|trailer|teaser|tv show|tv series|box office|netflix|prime video|disney\+|hulu|hbo|max original|apple tv|paramount\+|peacock|anime|director|showrunner|cast|casting|actor|actress|marvel|dc studios|star wars|pixar|streaming|premiere|sequel|reboot|remake|adaptation|oscars?|emmys?)\b/i;
const DEAL_WORDS = /\b(deals?|sale|save (?:on|up to|\$)|\d+% off|\$\d+ off|lowest price|black friday|cyber monday|prime day|discount|coupon|bundle|preorder|pre-order)\b/i;
const GAME_WORDS = /\b(video game|gaming|gamer|playstation|ps5|xbox|nintendo|switch 2|steam|dlc|patch notes|esports|gameplay|speedrun)\b/i;
const NON_ANIME_RUBRICS = /^(games?|video games?|novels?|light novels?|игры)$/i;

const any = (patterns, text) => patterns.some(pattern => pattern.test(text));

function textOf(item) {
  return `${item.title || ""} ${item.summary || ""}`;
}

/**
 * Whether an item belongs in the feed at all. YouTube channels: trailers and teasers only,
 * never Shorts. Mixed outlets (IGN, Den of Geek): film, TV or anime news, no deals or games.
 * `urlIncludes` keeps one section of a feed (Кино-Театр's cinema news, not theatre).
 */
function isRelevant(item, source) {
  if (!source) return false;
  if (source.urlIncludes && !String(item.url || "").includes(source.urlIncludes)) return false;
  if (source.youtube) {
    if (/\/shorts\//.test(item.url)) return false;
    return /\b(trailer|teaser)\b/i.test(item.title);
  }
  const rubrics = item.categories || [];
  if (source.group === "anime" && rubrics.length && rubrics.every(rubric => NON_ANIME_RUBRICS.test(rubric))) {
    return false;
  }
  if (source.mixed) {
    const text = textOf(item);
    if (DEAL_WORDS.test(item.title)) return false;
    const rubricHit = rubrics.some(rubric => CATEGORY_RUBRICS.some(([pattern]) => pattern.test(rubric)));
    if (GAME_WORDS.test(text) && !any(MOVIE_WORDS, text) && !any(TV_WORDS, text) && !any(ANIME_WORDS, text)) return false;
    return rubricHit || RELEVANT_WORDS.test(text);
  }
  return true;
}

/**
 * Category, strongest signal first: the linked TMDB title, the item's rubric, the URL path,
 * the feed's own category, then keywords. Anime wins over tv and movie for anime titles.
 */
function categorize(item, titles = []) {
  const first = titles[0];
  if (first?.anime) return "anime";
  const text = textOf(item);
  const rubrics = item.categories || [];
  const rubricCategory = rubrics.map(rubric => CATEGORY_RUBRICS.find(([pattern]) => pattern.test(rubric))?.[1]).find(Boolean);
  if (rubricCategory === "anime" || any(ANIME_WORDS, item.title || "")) return "anime";
  if (first?.mediaType === "tv") return "tv";
  if (first?.mediaType === "movie") return "movie";
  if (rubricCategory) return rubricCategory;
  const urlCategory = URL_CATEGORY.find(([pattern]) => pattern.test(item.url || ""))?.[1];
  if (urlCategory) return urlCategory;
  if (item.feedCategory && item.feedCategory !== "other") return item.feedCategory;
  if (any(ANIME_WORDS, text)) return "anime";
  if (any(TV_WORDS, text)) return "tv";
  if (any(MOVIE_WORDS, text)) return "movie";
  return "other";
}

/** Types from the headline and teaser plus rubrics; `["other"]` when nothing matches. */
function detectTypes(item, { youtube = false } = {}) {
  const text = textOf(item);
  const headline = item.title || "";
  const types = new Set();
  if (youtube) types.add("trailer");
  for (const [type, patterns] of Object.entries(TYPE_RULES)) {
    // Teasers use these words loosely ("Oscar-winning", "box office hit", "joins"), so types
    // count in the headline only; a trailer also counts when the teaser announces one.
    const target = type === "trailer" ? text : headline;
    if (any(patterns, target)) types.add(type);
  }
  for (const rubric of item.categories || []) {
    const hit = RUBRIC_TYPES.find(([pattern]) => pattern.test(rubric));
    if (hit) types.add(hit[1]);
  }
  if (types.has("review") && /\b(review bomb|reviews? (?:are|is) in|critics)\b/i.test(headline)) types.delete("review");
  // A ranked list of trailers or reviews is a digest first.
  if (types.has("digest")) {
    types.delete("review");
    types.delete("rumor");
    // A digest teaser lists trailers among other things; only a headline makes it a trailer.
    if (!youtube && !any(TYPE_RULES.trailer, headline)) types.delete("trailer");
  }
  const ordered = NEWS_TYPES.filter(type => types.has(type));
  return ordered.length ? ordered : ["other"];
}

const SPOILER_WORDS = [
  /\b(spoilers?|ending explained|finale (?:recap|explained|twist|reveals?)|recap|post-credits|mid-credits|end-credits scene|twist|killed off|dies in|death of|who dies|kills off|shocking death|cliffhanger)\b/i,
  ru("спойлер~", "концовк~", "финал~ (?:сезона|сериала) объясн~", "объяснение (?:концовки|финала)", "сцен~ после титров", "неожиданн~ поворот~", "клиффхэнгер~", "разбор (?:финала|серии|эпизода|концовки)"),
];
const SPOILER_FREE = [
  /\bspoiler[- ]free\b|\bno spoilers\b|\bwithout spoilers\b/i,
  ru("без спойлеров"),
];

/** Possible spoiler from headline words; season and episode when the headline names them. */
function detectSpoiler(item) {
  const headline = item.title || "";
  const text = textOf(item);
  if (any(SPOILER_FREE, text)) return { flagged: false };
  const episodeMatch = headline.match(/\bseason (\d{1,2})[,\s]+episode (\d{1,3})\b/i)
    || headline.match(/\bS(\d{1,2})\s?E(\d{1,3})\b/i)
    || headline.match(/(\d{1,2})[-\s]?(?:й|го)?\s+сезон\p{L}*[,\s]+(\d{1,3})[-\s]?(?:я|й)?\s+сери/iu);
  const seasonMatch = headline.match(/\bseason (\d{1,2})\b/i)
    || headline.match(/(\d{1,2})[-\s]?(?:й|го)?\s+сезон/iu)
    || headline.match(/сезон\p{L}*\s+(\d{1,2})(?!\p{N})/iu);
  const recap = /\b(review|recap|ending|finale|reveals?|explained)\b/i.test(headline) || ru("обзор~", "разбор~", "концовк~", "финал~").test(headline);
  const flagged = any(SPOILER_WORDS, headline) || (Boolean(episodeMatch) && recap);
  if (!flagged) return { flagged: false };
  const spoiler = { flagged: true };
  if (episodeMatch) {
    spoiler.season = Number(episodeMatch[1]);
    spoiler.episode = Number(episodeMatch[2]);
  } else if (seasonMatch) {
    spoiler.season = Number(seasonMatch[1]);
  }
  return spoiler;
}

const MONTHS = [
  "jan(?:uary)?|январ\\p{L}*", "feb(?:ruary)?|феврал\\p{L}*", "mar(?:ch)?|март\\p{L}*", "apr(?:il)?|апрел\\p{L}*", "may|ма[йяе]", "june?|июн\\p{L}*",
  "july?|июл\\p{L}*", "aug(?:ust)?|август\\p{L}*", "sept?(?:ember)?|сентябр\\p{L}*", "oct(?:ober)?|октябр\\p{L}*", "nov(?:ember)?|ноябр\\p{L}*", "dec(?:ember)?|декабр\\p{L}*",
];
const MONTH = `(${MONTHS.join("|")})\\.?`;
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:%])";
const YEAR = "(?:,?\\s+(20\\d{2}))?";
const HEADLINE_DATES = [
  { pattern: new RegExp(`(?<!\\p{L})${MONTH}\\s+${DAY}${YEAR}`, "iu"), month: 1, day: 2 },
  { pattern: new RegExp(`(?<!\\d)${DAY}\\s+${MONTH}(?!\\p{L})${YEAR}`, "iu"), month: 2, day: 1 },
  // A month alone needs its year: "April 2027 Debut".
  { pattern: new RegExp(`(?<!\\p{L})${MONTH}\\s+(20\\d{2})(?!\\d)`, "iu"), month: 1, year: 2 },
];

/**
 * The upcoming date that a headline about a release, a trailer or a new season names ("Sets April 4
 * Premiere", «выйдет 14 января»), as `{ date: "YYYY-MM-DD" }`, or `"YYYY-MM"` when it names only a
 * month; null for none. Without a year it is the next such day; a past one is not an event.
 */
function detectEvent(item, now) {
  if (!(item.types || []).some(type => ["release_date", "trailer", "renewal"].includes(type))) return null;
  for (const { pattern, month, day, year = 3 } of HEADLINE_DATES) {
    const match = String(item.title || "").match(pattern);
    if (!match) continue;
    const at = MONTHS.findIndex(name => new RegExp(`^(?:${name})$`, "iu").test(match[month]));
    const start = new Date(now);
    const today = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
    if (!day) {
      const date = `${match[year]}-${String(at + 1).padStart(2, "0")}`;
      return date > start.toISOString().slice(0, 7) ? { date } : null;
    }
    let time = Date.UTC(Number(match[year]) || start.getUTCFullYear(), at, Number(match[day]));
    if (!match[year] && time < today - 24 * 60 * 60 * 1000) time = Date.UTC(start.getUTCFullYear() + 1, at, Number(match[day]));
    if (new Date(time).getUTCMonth() !== at || time < today) return null;
    return { date: new Date(time).toISOString().slice(0, 10) };
  }
  return null;
}

module.exports = {
  NEWS_CATEGORIES,
  NEWS_TYPES,
  categorize,
  detectEvent,
  detectSpoiler,
  detectTypes,
  isRelevant,
  ru,
};
