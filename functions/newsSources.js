/**
 * The «Новости» source list: the only place that names outlets and feed addresses.
 *
 * A source is an outlet (what the user turns on or off); it has one or more feeds. Rubric
 * feeds (Screen Rant and Collider movie and TV news) widen coverage of the busiest outlets,
 * whose main feeds hold only the last 10 items. `perDay` is an approximate daily volume for
 * Settings, measured from the feeds on 2026-11-30.
 *
 * Groups: `film_tv` (кино и сериалы), `anime`, `trailers` (official YouTube channels).
 * `category` is the default when neither the item's rubric nor its linked title says more.
 * `lang` is the outlet's language (`en` unless set) and `kind` its default material kind
 * (`editorial`; DTF marks blogs and company posts per entry). Official trailers count as
 * editorial, so turning promo off never hides them.
 * `mixed` sources also publish games and deals; their items are kept only when they look
 * like film, TV or anime news. `imageWidth` asks WordPress VIP image hosts for a smaller copy.
 * The collector opens article pages for a trailer, a picture and, where the feed has no text, the
 * article's text (functions/newsPageMedia.js): `pageMedia: false` turns that off for a source,
 * `pageVideoFile` names its own video files, `pageText` the element that holds the article.
 */

const YOUTUBE_FEED = channelId => `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;

const NEWS_SOURCES = [
  // Кино и сериалы
  {
    id: "variety", name: "Variety", domain: "variety.com", group: "film_tv", category: "other",
    perDay: 40, imageWidth: 1000,
    feeds: [{ id: "variety", url: "https://variety.com/feed/" }],
    pageText: { container: /\bclass="[^"]*\bpmc-(?:not-a-)?paywall\b/, blocks: "p" },
  },
  {
    id: "deadline", name: "Deadline", domain: "deadline.com", group: "film_tv", category: "other",
    perDay: 30, imageWidth: 1000,
    feeds: [{ id: "deadline", url: "https://deadline.com/feed/" }],
    pageText: { container: /\bclass="[^"]*\bpmc-(?:not-a-)?paywall\b/, blocks: "p" },
  },
  {
    id: "thr", name: "The Hollywood Reporter", domain: "hollywoodreporter.com", group: "film_tv",
    category: "other", perDay: 15,
    feeds: [{ id: "thr", url: "https://www.hollywoodreporter.com/feed/" }],
    pageText: { container: /\bclass="[^"]*\bpmc-(?:not-a-)?paywall\b/, blocks: "p" },
  },
  {
    id: "indiewire", name: "IndieWire", domain: "indiewire.com", group: "film_tv", category: "other",
    perDay: 8,
    feeds: [{ id: "indiewire", url: "https://www.indiewire.com/feed/" }],
    pageText: { container: /\bclass="[^"]*\b_gutenbergContent_/, blocks: "p" },
  },
  {
    // Replaces Empire: empireonline.com has no working feed (every RSS address answers 404).
    id: "thewrap", name: "TheWrap", domain: "thewrap.com", group: "film_tv", category: "other",
    perDay: 30,
    feeds: [{ id: "thewrap", url: "https://www.thewrap.com/feed/" }],
  },
  {
    id: "screenrant", name: "Screen Rant", domain: "screenrant.com", group: "film_tv",
    category: "other", perDay: 200,
    feeds: [
      { id: "screenrant", url: "https://screenrant.com/feed/" },
      { id: "screenrant-movies", url: "https://screenrant.com/feed/movie-news/", category: "movie" },
      { id: "screenrant-tv", url: "https://screenrant.com/feed/tv-news/", category: "tv" },
    ],
    pageText: { container: /<section\b[^>]*\bclass="[^"]*\barticle-body\b/, blocks: "p" },
  },
  {
    id: "collider", name: "Collider", domain: "collider.com", group: "film_tv", category: "other",
    perDay: 110,
    feeds: [
      { id: "collider", url: "https://collider.com/feed/" },
      { id: "collider-movies", url: "https://collider.com/feed/category/movie-news/", category: "movie" },
      { id: "collider-tv", url: "https://collider.com/feed/category/tv-news/", category: "tv" },
    ],
  },
  {
    id: "slashfilm", name: "/Film", domain: "slashfilm.com", group: "film_tv", category: "other",
    perDay: 25,
    feeds: [{ id: "slashfilm", url: "https://www.slashfilm.com/feed/" }],
    pageText: { container: /\bclass="[^"]*\bcolumns-holder\b/, blocks: "p" },
  },
  {
    id: "denofgeek", name: "Den of Geek", domain: "denofgeek.com", group: "film_tv",
    category: "other", perDay: 5, mixed: true,
    feeds: [{ id: "denofgeek", url: "https://www.denofgeek.com/feed/" }],
  },
  {
    id: "ign", name: "IGN", domain: "ign.com", group: "film_tv", category: "other", perDay: 30,
    mixed: true,
    feeds: [{ id: "ign", url: "https://www.ign.com/rss/articles/feed" }],
  },

  // Аниме
  {
    id: "ann", name: "Anime News Network", domain: "animenewsnetwork.com", group: "anime",
    category: "anime", perDay: 15,
    feeds: [{ id: "ann", url: "https://www.animenewsnetwork.com/news/rss.xml?ann-edition=us" }],
    pageText: { container: /\bclass="[^"]*\bmeat\b/, blocks: "p" },
  },
  {
    // crunchyroll.com/news/rss answers with the HTML site; this is the feed the site itself uses.
    id: "crunchyroll", name: "Crunchyroll News", domain: "crunchyroll.com", group: "anime",
    category: "anime", perDay: 12, pageMedia: false,
    feeds: [{ id: "crunchyroll", url: "https://cr-news-api-service.prd.crunchyrollsvc.com/v1/en-US/rss" }],
  },
  {
    id: "myanimelist", name: "MyAnimeList", domain: "myanimelist.net", group: "anime",
    category: "anime", perDay: 6,
    feeds: [{ id: "myanimelist", url: "https://myanimelist.net/rss/news.xml" }],
  },
  {
    id: "animecorner", name: "Anime Corner", domain: "animecorner.me", group: "anime",
    category: "anime", perDay: 3,
    feeds: [{ id: "animecorner", url: "https://animecorner.me/feed/" }],
    pageText: { container: /\bclass="[^"]*\binner-post-entry\b/, blocks: "p" },
  },

  // Трейлеры: official channels, checked by the feed's own author name on 2026-11-30.
  ...[
    ["yt-warner", "Warner Bros.", "UCjmJDM5pRKbUlVIzDYYWb6g", "movie"],
    ["yt-universal", "Universal Pictures", "UCq0OueAsdxH6b8nyAspwViw", "movie"],
    ["yt-sony", "Sony Pictures", "UCz97F7dMxBNOfGYu3rx8aCw", "movie"],
    ["yt-paramount", "Paramount Pictures", "UCF9imwPMSGz4Vq1NiTWCC7g", "movie"],
    ["yt-20th", "20th Century Studios", "UC2-BeLxzUBSs0uSrmzWhJuQ", "movie"],
    ["yt-marvel", "Marvel Entertainment", "UCvC4D8onUfXzvjTOM-dBfEA", "movie"],
    ["yt-a24", "A24", "UCuPivVjnfNo4mb3Oog_frZg", "movie"],
    ["yt-lionsgate", "Lionsgate Movies", "UCJ6nMHaJPZvsJ-HmUmj1SeA", "movie"],
    ["yt-netflix", "Netflix", "UCWOA1ZGywLbqmigxE4Qlvuw", "other"],
    ["yt-prime", "Prime Video", "UCQJWtTnAHhEG5w4uN0udnUQ", "other"],
    ["yt-apple", "Apple TV", "UC1Myj674wRVXB9I4c6Hm5zA", "other"],
    ["yt-crunchyroll", "Crunchyroll", "UC6pGDc4bFGD1_36IKv3FnYg", "anime"],
  ].map(([id, name, channelId, category]) => ({
    id, name, domain: "youtube.com", group: "trailers", category, perDay: 1, youtube: true,
    channelId,
    feeds: [{ id, url: YOUTUBE_FEED(channelId) }],
  })),

  // Русскоязычные, checked with curl on 2026-11-30 (scratch/news-russian-sources.md).
  {
    // The section's RSS (/rss/subsite/64957) serves 2016 entries, so the site's own JSON API
    // is read instead. New entries: editorial only; blogs and company posts come only from
    // the day's popular list, with at least `blogMinLikes` likes, which keeps DTF to a few
    // dozen items a day.
    id: "dtf", name: "DTF · Кино и сериалы", domain: "dtf.ru", group: "film_tv", category: "other",
    lang: "ru", perDay: 15, blogMinLikes: 5,
    feeds: [
      { id: "dtf", url: "https://api.dtf.ru/v2.1/timeline?subsitesIds=64957&sorting=new", format: "dtf", kinds: ["editorial"] },
      { id: "dtf-popular", url: "https://api.dtf.ru/v2.1/timeline?subsitesIds=64957&sorting=day", format: "dtf", kinds: ["editorial", "blog", "promo"] },
    ],
  },
  {
    id: "kgportal", name: "KG-Portal", domain: "kg-portal.ru", group: "film_tv", category: "other",
    lang: "ru", perDay: 25,
    feeds: [{ id: "kgportal", url: "https://kg-portal.ru/rss/news.rss" }],
  },
  {
    id: "filmru", name: "Film.ru", domain: "film.ru", group: "film_tv", category: "other",
    lang: "ru", perDay: 12,
    feeds: [{ id: "filmru", url: "https://www.film.ru/rss.xml" }],
  },
  {
    id: "kinonews", name: "Kinonews.ru", domain: "kinonews.ru", group: "film_tv", category: "movie",
    lang: "ru", perDay: 25,
    feeds: [{ id: "kinonews", url: "https://www.kinonews.ru/rss/" }],
    pageText: { container: /\bclass="[^"]*\btextart\b/, blocks: "p" },
  },
  {
    id: "mirf", name: "Мир фантастики", domain: "mirf.ru", group: "film_tv", category: "other",
    lang: "ru", perDay: 8,
    // Its trailers are its own MP4 uploads, named in the page's data, not YouTube players.
    pageVideoFile: /https:\/\/www\.mirf\.ru\/backend\/wp-content\/uploads\/[\w/-]+\.mp4/,
    feeds: [{ id: "mirf", url: "https://www.mirf.ru/feed/" }],
    // Its text is server-rendered blocks of `<div class="news-html__content">`, not paragraphs.
    pageText: { container: /\bclass="news-html__content"/, blocks: "all" },
  },
  {
    id: "cinemaplex", name: "Cinemaplex", domain: "cinemaplex.ru", group: "film_tv", category: "movie",
    lang: "ru", perDay: 4,
    feeds: [{ id: "cinemaplex", url: "https://www.cinemaplex.ru/feed/" }],
    pageText: { container: /<div\b[^>]*\bclass="body entry"/, blocks: "p" },
  },
  {
    // windows-1251; the feed also carries theatre news, so only /kino/ addresses are kept.
    id: "kinoteatr", name: "Кино-Театр.ру", domain: "kino-teatr.ru", group: "film_tv",
    category: "other", lang: "ru", perDay: 15, urlIncludes: "/kino/",
    feeds: [{ id: "kinoteatr", url: "https://www.kino-teatr.ru/rss/news.xml" }],
    // Its own player: `data-video-src="/video/0/4/65840/video_65840_3a90.mp4"`; the article's
    // player comes before the playlist of the same film's other videos.
    pageVideoFile: /\/video\/\d\/\d\/\d+\/video_\d+_[0-9a-f]+\.mp4/,
  },
  {
    // shikimori.one redirects here.
    id: "shikimori", name: "Shikimori", domain: "shikimori.io", group: "anime", category: "anime",
    lang: "ru", perDay: 8,
    feeds: [{ id: "shikimori", url: "https://shikimori.io/forum/news.rss" }],
    // Written with `<br>`, not paragraphs.
    pageText: { container: /\bitemprop="articleBody"/, blocks: "all" },
  },
].map(source => ({ lang: "en", kind: "editorial", ...source }));

function getSourceById(id) {
  return NEWS_SOURCES.find(source => source.id === id) || null;
}

function listFeeds(sources = NEWS_SOURCES) {
  return sources.flatMap(source => source.feeds.map(feed => ({
    ...feed,
    sourceId: source.id,
    category: feed.category || source.category,
    lang: source.lang,
    kind: source.kind,
    imageWidth: source.imageWidth,
    blogMinLikes: source.blogMinLikes,
  })));
}

/** The public part of the list, stored in the feed's head document for the browser. */
function publicSourceList(sources = NEWS_SOURCES) {
  return sources.map(source => ({
    id: source.id,
    name: source.name,
    domain: source.domain,
    group: source.group,
    lang: source.lang,
    kind: source.kind,
    category: source.category,
    perDay: source.perDay,
    ...(source.channelId ? { channelId: source.channelId } : {}),
  }));
}

module.exports = {
  NEWS_SOURCES,
  getSourceById,
  listFeeds,
  publicSourceList,
};
