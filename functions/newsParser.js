/**
 * RSS 2.0 and Atom (YouTube) parsing for «Новости», without dependencies.
 *
 * Only what the feed itself carries is used: article pages are never fetched (Variety,
 * Deadline, THR and IndieWire answer 402 to that). Output fields follow the page's news
 * item format; HTML, tracking pixels and «The post … appeared first on» lines are removed.
 */
const crypto = require("crypto");

const SUMMARY_LIMIT = 300;
const BODY_CHAR_LIMIT = 8000;
const BODY_PARAGRAPH_LIMIT = 40;

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ensp: " ", emsp: " ",
  thinsp: " ", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“",
  rdquo: "”", sbquo: "‚", bdquo: "„", laquo: "«", raquo: "»", middot: "·", bull: "•",
  copy: "©", reg: "®", trade: "™", deg: "°", eacute: "é", egrave: "è", ecirc: "ê",
  aacute: "á", agrave: "à", acirc: "â", auml: "ä", oacute: "ó", ouml: "ö", uuml: "ü",
  uacute: "ú", iacute: "í", ntilde: "ñ", ccedil: "ç", szlig: "ß", times: "×", minus: "−",
  prime: "′", Prime: "″", zwj: "", zwnj: "", shy: "",
};

function decodeEntities(text) {
  return String(text || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, code) => {
    if (code[0] === "#") {
      const value = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : match;
    }
    const named = NAMED_ENTITIES[code] ?? NAMED_ENTITIES[code.toLowerCase()];
    return named ?? match;
  });
}

/** Element text with CDATA sections kept verbatim and the rest XML-decoded. */
function xmlText(raw) {
  if (raw == null) return "";
  const parts = String(raw).split(/(<!\[CDATA\[[\s\S]*?\]\]>)/);
  return parts.map(part => part.startsWith("<![CDATA[")
    ? part.slice(9, -3)
    : decodeEntities(part)).join("");
}

function escapeTag(name) {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseAttributes(source) {
  const attrs = {};
  for (const match of String(source || "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

/** Every `<name …>` in a block: `{ attrs, inner }` (inner is null for self-closing tags). */
function findElements(block, name) {
  const tag = escapeTag(name);
  const pattern = new RegExp(`<${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`, "g");
  const result = [];
  for (const match of block.matchAll(pattern)) {
    result.push({ attrs: parseAttributes(match[1]), inner: match[2] ?? null });
  }
  return result;
}

function firstText(block, ...names) {
  for (const name of names) {
    const element = findElements(block, name)[0];
    if (element && element.inner != null) {
      const text = xmlText(element.inner).trim();
      if (text) return text;
    }
  }
  return "";
}

function collapseSpaces(text) {
  return String(text || "").replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000\ufeff]/g, " ").replace(/\s+/g, " ").trim();
}

const BOILERPLATE = [
  /^the post .{1,400} appeared first on .{1,120}\.?$/i,
  /^(related|read more|read next|continue reading|click here|subscribe|sign up|follow us|watch|more|see also|recommended)\b[:\s]*[^.]{0,120}$/i,
  /^advertisement$/i,
  /^(image|photo|photos|credit|source)\s*:\s*.{0,160}$/i,
  /^\[?(?:…|\.\.\.)\]?$/,
];

function isBoilerplate(paragraph) {
  return BOILERPLATE.some(pattern => pattern.test(paragraph));
}

function trimEllipsis(text) {
  return text.replace(/\s*\[(?:…|\.\.\.|&#8230;)\]\s*$/, "…").replace(/\s*(?:…|\.\.\.)\s*$/, "…");
}

const YOUTUBE_EMBED = /<(?:iframe|embed)\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/i;

/**
 * A YouTube player the outlet embedded in the item's HTML (a trailer in the article). Only real
 * players count, not links to YouTube, so a story that merely mentions a video gets none.
 */
function embeddedYoutubeId(...htmls) {
  for (const html of htmls) {
    const match = YOUTUBE_EMBED.exec(decodeEntities(String(html || "")));
    if (match) return match[1];
  }
  return null;
}

/** HTML to plain paragraphs: no tags, no scripts, figures, ads or «appeared first on». */
function htmlToParagraphs(html) {
  if (!html) return [];
  let text = String(html)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|iframe|svg|figcaption|button|form|template)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<section\b[^>]*data-transform[^>]*>[\s\S]*?<\/section>/gi, " ")
    .replace(/<li\b[^>]*>/gi, "\n\n• ")
    .replace(/<br\s*\/?>/gi, "\n\n")
    .replace(/<\/(p|div|h[1-6]|li|blockquote|ul|ol|section|article|figure|table|tr)\s*>/gi, "\n\n")
    .replace(/<(p|div|h[1-6]|blockquote|figure|table|tr)\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");
  text = decodeEntities(text);
  const paragraphs = [];
  for (const chunk of text.split(/\n\s*\n/)) {
    const paragraph = collapseSpaces(chunk);
    if (paragraph.length < 2 || paragraph === "•" || isBoilerplate(paragraph)) continue;
    paragraphs.push(paragraph);
  }
  return paragraphs;
}

function htmlToText(html) {
  return htmlToParagraphs(html).join(" ");
}

function cutText(text, limit) {
  const clean = collapseSpaces(text);
  if (clean.length <= limit) return clean;
  const slice = clean.slice(0, limit - 1);
  const space = slice.lastIndexOf(" ");
  return `${(space > limit * 0.6 ? slice.slice(0, space) : slice).replace(/[\s,.;:–—-]+$/, "")}…`;
}

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|_location|ref|ref_src|cmpid|sr_share|taid|smid|ito)$/i;

/** Absolute http(s) URL without tracking parameters or fragments, else null. */
function canonicalUrl(value, base) {
  try {
    const url = new URL(String(value || "").trim(), base);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    if (url.protocol === "http:") url.protocol = "https:";
    return url.toString();
  } catch {
    return null;
  }
}

function hashId(value, length = 16) {
  return crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, length);
}

const IMAGE_EXTENSION = /\.(jpe?g|png|webp|gif|avif)(\?|$)/i;
const BAD_IMAGE = /(pixel|tracking|feedburner|doubleclick|gravatar|emoji|\/wp-includes\/|spacer|blank\.gif|1x1|beacon|stats\.)/i;

function imageCandidate(url, width, height, base) {
  const clean = canonicalUrl(url, base);
  if (!clean || BAD_IMAGE.test(clean)) return null;
  const w = Number(width) || null;
  const h = Number(height) || null;
  if ((w && w < 150) || (h && h < 100)) return null;
  return { url: clean, ...(w ? { width: w } : {}), ...(h ? { height: h } : {}) };
}

function withImageWidth(image, width) {
  if (!image || !width) return image;
  try {
    const url = new URL(image.url);
    if (!url.pathname.includes("/wp-content/uploads/")) return image;
    url.searchParams.set("w", String(width));
    return { url: url.toString() };
  } catch {
    return image;
  }
}

/** The item's own picture: media:content, media:thumbnail, enclosure, then the first img. */
function pickImage(block, htmlSources, base) {
  const candidates = [];
  for (const element of findElements(block, "media:content")) {
    const { url, medium, type, width, height } = element.attrs;
    const isImage = medium === "image" || /^image\//i.test(type || "") || (!medium && !type && IMAGE_EXTENSION.test(url || ""));
    if (isImage) candidates.push(imageCandidate(url, width, height, base));
  }
  for (const element of findElements(block, "media:thumbnail")) {
    const url = element.attrs.url || xmlText(element.inner || "").trim();
    candidates.push(imageCandidate(url, element.attrs.width, element.attrs.height, base));
  }
  for (const element of findElements(block, "enclosure")) {
    const { url, type } = element.attrs;
    if (/^image\//i.test(type || "") || (!type && IMAGE_EXTENSION.test(url || ""))) {
      candidates.push(imageCandidate(url, null, null, base));
    }
  }
  const valid = candidates.filter(Boolean);
  if (valid.length) {
    // The widest known picture first; unknown widths keep feed order after known ones.
    return valid.slice().sort((left, right) => (right.width || 0) - (left.width || 0))[0];
  }
  for (const html of htmlSources) {
    for (const match of String(html || "").matchAll(/<img\b([^>]*)>/gi)) {
      const attrs = parseAttributes(match[1]);
      const image = imageCandidate(attrs.src || attrs["data-src"], attrs.width, attrs.height, base);
      if (image) return image;
    }
  }
  return null;
}

/** Italic, cited and «quoted» phrases: outlets mark film and series titles this way. */
function emphasizedPhrases(htmlSources, limit = 6) {
  const phrases = [];
  const add = phrase => {
    const clean = collapseSpaces(phrase);
    if (clean.length >= 2 && clean.split(" ").length <= 8 && !phrases.includes(clean)) phrases.push(clean);
  };
  for (const html of htmlSources) {
    // Shikimori links an anime with its romanized name in `title`.
    for (const match of String(html || "").matchAll(/<a\b[^>]*class="[^"]*bubbled[^"]*"[^>]*>/gi)) {
      const attrs = parseAttributes(match[0]);
      if (attrs.title) add(attrs.title.replace(/\s+Season\s+\d+$/i, ""));
    }
    for (const match of htmlToText(html).matchAll(/«([^«»]{2,80})»/g)) add(match[1]);
    if (phrases.length >= limit) return phrases.slice(0, limit);
  }
  for (const html of htmlSources) {
    for (const match of String(html || "").matchAll(/<(em|i|cite)\b[^>]*>([\s\S]{1,160}?)<\/\1>/gi)) {
      const phrase = collapseSpaces(decodeEntities(match[2].replace(/<[^>]+>/g, " ")));
      if (phrase.length >= 2 && phrase.split(" ").length <= 8 && !phrases.includes(phrase)) phrases.push(phrase);
      if (phrases.length >= limit) return phrases;
    }
  }
  return phrases;
}

function limitBody(paragraphs) {
  const body = [];
  let total = 0;
  for (const paragraph of paragraphs) {
    if (body.length >= BODY_PARAGRAPH_LIMIT || total >= BODY_CHAR_LIMIT) break;
    const piece = paragraph.length + total > BODY_CHAR_LIMIT ? cutText(paragraph, BODY_CHAR_LIMIT - total) : paragraph;
    body.push(piece);
    total += piece.length;
  }
  return body;
}

function parseDate(value) {
  const time = Date.parse(String(value || "").trim());
  return Number.isFinite(time) ? time : null;
}

function itemBlocks(xml) {
  const blocks = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)].map(match => match[1]);
  if (blocks.length) return { kind: "rss", blocks };
  return { kind: "atom", blocks: [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi)].map(match => match[1]) };
}

function looksLikeFeed(xml) {
  const head = String(xml || "").slice(0, 2000).trimStart();
  return /^(\ufeff)?(<\?xml|<rss\b|<feed\b|<rdf:RDF\b)/i.test(head) && !/^<!doctype html/i.test(head);
}

function linkOf(block, kind, base) {
  if (kind === "atom") {
    const links = findElements(block, "link");
    const alternate = links.find(link => !link.attrs.rel || link.attrs.rel === "alternate") || links[0];
    return canonicalUrl(alternate?.attrs.href, base);
  }
  const link = firstText(block, "link");
  const fromLink = canonicalUrl(link, base);
  if (fromLink) return fromLink;
  const guid = findElements(block, "guid")[0];
  if (guid && guid.attrs.isPermaLink !== "false") return canonicalUrl(xmlText(guid.inner || ""), base);
  return null;
}

/**
 * One raw feed item, normalized. Returns null for items without a link, title or date.
 * `body` is a list of paragraphs or null when the feed has no more text than the summary.
 */
function normalizeBlock(block, kind, feed, base) {
  const url = linkOf(block, kind, base);
  const title = collapseSpaces(htmlToText(firstText(block, "title", "media:title")));
  const publishedAt = parseDate(firstText(block, "pubDate", "published", "dc:date", "updated"));
  if (!url || !title || !publishedAt) return null;

  const descriptionHtml = firstText(block, "description", "summary", "media:description");
  const contentHtml = firstText(block, "content:encoded", "content");
  const youtubeId = firstText(block, "yt:videoId");
  const categories = [
    ...findElements(block, "category").map(element => collapseSpaces(xmlText(element.inner || element.attrs.term || ""))),
  ].filter(Boolean);

  const descriptionParagraphs = htmlToParagraphs(descriptionHtml).map(trimEllipsis);
  const contentParagraphs = htmlToParagraphs(contentHtml);
  const summarySource = descriptionParagraphs.join(" ") || contentParagraphs[0] || "";
  let summary = cutText(summarySource, SUMMARY_LIMIT);
  if (summary.toLowerCase() === title.toLowerCase()) summary = "";

  let paragraphs = contentParagraphs.length ? contentParagraphs : descriptionParagraphs;
  if (youtubeId) paragraphs = descriptionParagraphs;
  const bodyText = paragraphs.join(" ");
  let body = null;
  // A body that only repeats the teaser says nothing new: the page shows the summary instead.
  if (paragraphs.length && collapseSpaces(bodyText).length > summary.replace(/…$/, "").length + 40) {
    body = limitBody(paragraphs);
  }

  let image = pickImage(block, [contentHtml, descriptionHtml], base);
  if (youtubeId) image = { url: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`, width: 480, height: 360 };
  image = withImageWidth(image, feed.imageWidth);
  // A trailer embedded in the article plays in place too; the article's own picture stays its cover.
  const videoId = youtubeId || embeddedYoutubeId(contentHtml, descriptionHtml);
  if (!image && videoId) image = { url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, width: 480, height: 360 };

  return {
    url,
    title,
    summary,
    body,
    publishedAt,
    categories,
    image: image || null,
    video: videoId ? { youtubeId: videoId } : null,
    emphasized: emphasizedPhrases([descriptionHtml, contentHtml]),
    sourceId: feed.sourceId,
    feedId: feed.id,
    feedCategory: feed.category || "other",
    lang: feed.lang || "en",
    kind: feed.kind || "editorial",
  };
}

const CHARSET_ALIASES = { cp1251: "windows-1251", "win-1251": "windows-1251", "x-cp1251": "windows-1251" };

function normalizeCharset(name) {
  const value = String(name || "").trim().toLowerCase().replace(/^["']|["']$/g, "");
  if (!value) return null;
  const charset = CHARSET_ALIASES[value] || value;
  try {
    new TextDecoder(charset);
    return charset;
  } catch {
    return null;
  }
}

/**
 * Feed bytes to text: the charset of `Content-Type` wins, then `<?xml encoding?>`, then a
 * UTF-8 byte order mark, else UTF-8 (Кино-Театр sends windows-1251).
 */
function decodeFeedBody(bytes, contentType = "") {
  const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const fromHeader = normalizeCharset(/charset\s*=\s*([^;\s]+)/i.exec(contentType || "")?.[1]);
  const head = new TextDecoder("latin1").decode(buffer.subarray(0, 200));
  const fromDeclaration = normalizeCharset(/<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1]);
  const charset = fromHeader || fromDeclaration || "utf-8";
  return new TextDecoder(charset).decode(buffer).replace(/^\ufeff/, "");
}

const DTF_IMAGE = uuid => `https://leonardo.osnova.io/${uuid}/-/preview/1200/-/format/jpeg/`;

/** editorial (DTF's own news and articles), promo (company and service blogs) or blog. */
function dtfKind(entry) {
  if (entry.isEditorial || entry.isNews) return "editorial";
  const author = entry.author || {};
  if (author.isPro || author.isUnverifiedBlogForCompanyWithoutPro || (author.subtype && author.subtype !== "personal_blog")) {
    return "promo";
  }
  return "blog";
}

function dtfBlockHtml(block) {
  const data = block?.data || {};
  if (block?.type === "text" || block?.type === "header" || block?.type === "quote") return `<p>${data.text || ""}</p>`;
  if (block?.type === "list") return (data.items || []).map(item => `<p>${item}</p>`).join("");
  return "";
}

function dtfImage(blocks) {
  for (const block of blocks || []) {
    const items = block?.type === "media" ? block.data?.items || [] : [];
    for (const item of items) {
      const image = item?.image?.data;
      if (image?.uuid) return { url: DTF_IMAGE(image.uuid), ...(image.width ? { width: image.width } : {}), ...(image.height ? { height: image.height } : {}) };
    }
  }
  return null;
}

/**
 * DTF's JSON timeline (`api.dtf.ru/v2.1/timeline`) as normalized items. `feed.kinds` lists
 * the material kinds this feed keeps; blogs and company posts also need
 * `feed.blogMinLikes` likes. Each item carries `kind` and `rating` (likes when read).
 */
function parseDtfTimeline(text, feed) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    const error = new Error("The response is not DTF JSON");
    error.code = "NEWS_NOT_A_FEED";
    throw error;
  }
  const entries = json?.result?.items;
  if (!Array.isArray(entries)) {
    const error = new Error("The DTF answer has no items");
    error.code = "NEWS_NOT_A_FEED";
    throw error;
  }
  const kinds = feed.kinds || ["editorial"];
  const items = [];
  for (const wrapper of entries) {
    const entry = wrapper?.data;
    if (!entry || wrapper.type !== "entry" || entry.isRemovedByUserRequest || entry.isPublished === false) continue;
    const kind = dtfKind(entry);
    if (!kinds.includes(kind)) continue;
    const rating = Number(entry.likes?.counterLikes) || 0;
    if (kind !== "editorial" && rating < (feed.blogMinLikes || 0)) continue;
    const url = canonicalUrl(entry.url);
    const title = collapseSpaces(htmlToText(entry.title || ""));
    const publishedAt = Number(entry.date) * 1000;
    if (!url || !title || !Number.isFinite(publishedAt) || publishedAt <= 0) continue;
    const html = (entry.blocks || []).filter(block => !block.hidden).map(dtfBlockHtml).join("");
    const coverHtml = (entry.blocks || []).filter(block => block.cover && !block.hidden).map(dtfBlockHtml).join("");
    const paragraphs = htmlToParagraphs(html);
    const summary = cutText(htmlToParagraphs(coverHtml).join(" ") || paragraphs[0] || "", SUMMARY_LIMIT);
    const body = paragraphs.length && paragraphs.join(" ").length > summary.replace(/…$/, "").length + 40
      ? limitBody(paragraphs)
      : null;
    items.push({
      url,
      title,
      summary: summary.toLowerCase() === title.toLowerCase() ? "" : summary,
      body,
      publishedAt,
      categories: [],
      image: dtfImage(entry.blocks),
      video: null,
      emphasized: emphasizedPhrases([`<p>${entry.title || ""}</p>`, html]),
      sourceId: feed.sourceId,
      feedId: feed.id,
      feedCategory: feed.category || "other",
      lang: feed.lang || "ru",
      kind,
      rating,
    });
  }
  return items;
}

/** All items of a feed document; throws `NEWS_NOT_A_FEED` for HTML and other non-feeds. */
function parseFeed(xml, feed) {
  if (feed.format === "dtf") return parseDtfTimeline(xml, feed);
  if (!looksLikeFeed(xml)) {
    const error = new Error("The response is not an RSS or Atom feed");
    error.code = "NEWS_NOT_A_FEED";
    throw error;
  }
  const { kind, blocks } = itemBlocks(String(xml));
  const base = feed.url;
  const items = [];
  for (const block of blocks) {
    const item = normalizeBlock(block, kind, feed, base);
    if (item) items.push(item);
  }
  return items;
}

module.exports = {
  canonicalUrl,
  embeddedYoutubeId,
  withImageWidth,
  decodeFeedBody,
  dtfKind,
  parseDtfTimeline,
  decodeEntities,
  hashId,
  htmlToParagraphs,
  parseFeed,
};
