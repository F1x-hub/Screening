/**
 * «Новости»: a trailer, a picture and the article's text from its own page, for items whose feed
 * gave none of them.
 *
 * The video is the first YouTube player on the page (players sit in the article body on every
 * outlet checked on 2026-12-04, sidebars carry none; Shikimori's click-to-play placeholder counts
 * too), or a video file of the outlet itself where its source names a `pageVideoFile` pattern
 * (Мир фантастики and Кино-Театр.ру play their own MP4s). The picture is the page's `og:image`
 * (`twitter:image` as a fallback) and fills only an item that has none. The text is taken where
 * the source names its `pageText` element and the feed sent no text of its own (owner's decision,
 * 2026-12-05); «Открыть на сайте» still leads to the outlet.
 */

const { decodeEntities, embeddedYoutubeId, htmlToParagraphs, limitBody, withImageWidth } = require("./newsParser");

const PAGE_TIMEOUT_MS = 6_000;
const PAGE_MAX_BYTES = 2_500_000;
const PAGE_CONCURRENCY = 8;
const PAGE_LIMIT = 40;
// Page text counts only when it says more than the teaser already shown (as for RSS bodies).
const TEXT_MIN_EXTRA = 40;
const USER_AGENT = "Mozilla/5.0 (compatible; NewsFeedReader/1.0)";
// A player drawn on click: Shikimori's `<a class="video-link" data-href=".../embed/ID">`.
const PLAYER_PLACEHOLDER = /\bdata-href\s*=\s*["']?(?:https?:)?\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/i;

/** Whether the collector may open this source's article pages at all. */
function pageMediaAllowed(source) {
  if (!source || source.youtube || source.pageMedia === false) return false;
  return (source.feeds || []).some(feed => feed.format !== "dtf");
}

function metaContent(html, names) {
  for (const name of names) {
    const tag = new RegExp(`<meta\\b[^>]*\\b(?:property|name)\\s*=\\s*["']${name.replace(/:/g, "\\:")}["'][^>]*>`, "i").exec(html);
    const content = tag && /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[0]);
    const value = content && decodeEntities(content[1] ?? content[2] ?? "").trim();
    if (value) return value;
  }
  return "";
}

function httpsUrl(value, base) {
  try {
    const url = base ? new URL(value, base) : new URL(value);
    if (url.protocol === "http:") url.protocol = "https:";
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Media from an article page's HTML: `{ video, image }`, each null when the page has none. */
function extractPageMedia(html, { pageUrl = "", videoFilePattern = null, imageWidth = 0 } = {}) {
  const text = String(html || "");
  let video = null;
  const youtubeId = embeddedYoutubeId(text) || PLAYER_PLACEHOLDER.exec(decodeEntities(text))?.[1] || null;
  if (youtubeId) {
    video = { youtubeId };
  } else if (videoFilePattern) {
    const match = new RegExp(videoFilePattern.source, videoFilePattern.flags.replace("g", "")).exec(text);
    const file = match && httpsUrl(decodeEntities(match[0]), pageUrl);
    if (file) video = { file };
  }
  let image = null;
  const imageUrl = httpsUrl(metaContent(text, ["og:image:secure_url", "og:image", "twitter:image"]), pageUrl);
  if (imageUrl) {
    const width = Number(metaContent(text, ["og:image:width"])) || null;
    const height = Number(metaContent(text, ["og:image:height"])) || null;
    image = withImageWidth({ url: imageUrl, width, height }, imageWidth);
  }
  return { video, image };
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const TEXT_BLOCK = /<(p|h2|h3|h4|li)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
// Widgets inside the article element: share buttons, galleries, cast cards, related links.
const WIDGET = /\bclass\s*=\s*["'][^"']*(?:social|share|gallery|display-card|related|m-a-box|author-box)/i;
// Social posts embedded as quotes; a plain <blockquote> is the article quoting a synopsis.
const EMBEDDED_POST = /<blockquote\b[^>]*\bclass\s*=\s*["'][^"']*(?:twitter|instagram|tiktok|bluesky|threads)[\s\S]*?<\/blockquote\s*>/gi;
const PAGE_BOILERPLATE = [
  /^(?:sign up|subscribe)\b.{0,160}(?:newsletter|inbox|updates)/i,
  // `\b` knows only Latin letters, so the end of a word is a space, a colon or the line's end.
  /^(?:related|read also|also read|read more|more from|see also|читайте также|смотрите также|подписывайтесь)(?=[\s:.,!]|$).{0,200}$/i,
  /\b(?:may (?:receive|earn) (?:a|an affiliate) commission|affiliate commission)\b/i,
];
const LIST_ITEM_MIN = 40;

/** A link or an emphasis ends right before a comma: `Lantern , a` reads `Lantern, a`. */
function tidySpaces(paragraph) {
  return paragraph
    .replace(/(^|[\s(])"\s+([^"]+?)\s+"(?=[\s,.;:!?)]|$)/g, "$1\"$2\"")
    .replace(/\s+([,.;:!?»)\]”’])/g, "$1")
    .replace(/([«([“„‘])\s+/g, "$1");
}

function withoutMarkupNoise(html) {
  return String(html || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, "");
}

/**
 * `[start, innerStart, innerEnd, end]` of every outermost element whose opening tag matches
 * `pattern`, in page order: a tag walk, so nested elements of the same name close correctly.
 */
function elementRanges(text, pattern) {
  const ranges = [];
  const stack = [];
  let open = null;
  const tag = /<(\/?)([a-zA-Z][\w-]*)\b[^>]*>/g;
  let match;
  while ((match = tag.exec(text))) {
    const [whole, closing, rawName] = match;
    const name = rawName.toLowerCase();
    if (VOID_TAGS.has(name) || whole.endsWith("/>")) continue;
    if (!closing) {
      stack.push(name);
      if (!open && pattern.test(whole)) open = { depth: stack.length, start: match.index, inner: tag.lastIndex };
      continue;
    }
    const index = stack.lastIndexOf(name);
    if (index < 0) continue;
    if (open && index < open.depth) {
      ranges.push([open.start, open.inner, match.index, tag.lastIndex]);
      open = null;
    }
    stack.length = index;
  }
  if (open) ranges.push([open.start, open.inner, text.length, text.length]);
  return ranges;
}

function dropElements(text, pattern) {
  let result = "";
  let last = 0;
  for (const [start, , , end] of elementRanges(text, pattern)) {
    result += `${text.slice(last, start)} `;
    last = end;
  }
  return result + text.slice(last);
}

/**
 * An article's paragraphs from its page, by the source's `pageText`: `container` matches the
 * opening tag of the element(s) that hold the article, `blocks: "p"` keeps only paragraphs,
 * headings and list items inside it (outlets whose ads sit in the same element), `blocks: "all"`
 * keeps all its text (outlets that write with `<br>` or `<div>`). Pictures, captions, embedded
 * posts and widgets are dropped; so are list items too short to be text (share buttons).
 */
function extractPageText(html, pageText) {
  if (!pageText?.container) return [];
  const text = withoutMarkupNoise(html);
  const paragraphs = [];
  for (const [, innerStart, innerEnd] of elementRanges(text, pageText.container)) {
    const region = dropElements(text.slice(innerStart, innerEnd), WIDGET)
      .replace(EMBEDDED_POST, " ")
      .replace(/<(figure|figcaption|aside|iframe|svg|button|form)\b[\s\S]*?<\/\1\s*>/gi, " ");
    if (pageText.blocks === "all") {
      paragraphs.push(...htmlToParagraphs(region));
      continue;
    }
    for (const block of region.matchAll(TEXT_BLOCK)) {
      const paragraph = htmlToParagraphs(block[2]).join(" ");
      if (!paragraph) continue;
      if (block[1].toLowerCase() !== "li") paragraphs.push(paragraph);
      else if (paragraph.length >= LIST_ITEM_MIN) paragraphs.push(`• ${paragraph}`);
    }
  }
  return paragraphs.map(tidySpaces).filter((paragraph, index, list) => list.indexOf(paragraph) === index && !PAGE_BOILERPLATE.some(pattern => pattern.test(paragraph)));
}

function pageCharset(bytes, contentType) {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType || "")?.[1];
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const fromMeta = /<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
  for (const name of [fromHeader, fromMeta]) {
    const charset = String(name || "").toLowerCase().replace(/^(?:x-)?cp1251$/, "windows-1251");
    if (!charset) continue;
    try {
      new TextDecoder(charset);
      return charset;
    } catch { /* Next candidate. */ }
  }
  return "utf-8";
}

async function readPage(response) {
  const declared = Number(response.headers?.get?.("content-length") || 0);
  if (declared > PAGE_MAX_BYTES) return null;
  const type = response.headers?.get?.("content-type") || "";
  if (type && !/html/i.test(type)) return null;
  if (typeof response.arrayBuffer !== "function") {
    const text = await response.text();
    return text.length > PAGE_MAX_BYTES ? text.slice(0, PAGE_MAX_BYTES) : text;
  }
  const bytes = new Uint8Array(await response.arrayBuffer()).subarray(0, PAGE_MAX_BYTES);
  // Кино-Театр.ру writes in windows-1251; its addresses are ASCII, its text is not.
  return new TextDecoder(pageCharset(bytes, type)).decode(bytes);
}

/**
 * Opens one page. Never throws. `checked` is false only when the page may answer later
 * (network failure, timeout, 5xx), so a later run tries again.
 */
async function fetchPageMedia(url, source, { fetchImpl = fetch, timeoutMs = PAGE_TIMEOUT_MS } = {}) {
  try {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const empty = { video: null, image: null, text: [] };
    if (!response.ok) return { checked: response.status < 500, ...empty };
    const html = await readPage(response);
    if (html === null) return { checked: true, ...empty };
    return {
      checked: true,
      ...extractPageMedia(html, { pageUrl: url, videoFilePattern: source.pageVideoFile || null, imageWidth: source.imageWidth || 0 }),
      text: extractPageText(html, source.pageText),
    };
  } catch {
    return { checked: false, video: null, image: null, text: [] };
  }
}

/** A fresh item carries its feed text in `body`, a stored cluster names its text in `bodyRef`. */
function hasText(target) {
  return Boolean(target.body?.length || target.bodyRef);
}

function wantsPage(target, source) {
  if (!pageMediaAllowed(source)) return false;
  const wantsMedia = !target.video && !target.pageChecked;
  const wantsText = Boolean(source.pageText) && !target.textChecked && !hasText(target);
  return wantsMedia || wantsText;
}

/**
 * Fills `video`, a missing `image` and missing text on the given targets (fresh items first,
 * then stored clusters), at most `limit` pages a run. Each target is `{ url, sourceId, summary,
 * video, image, body | bodyRef }` and is changed in place: page text lands in `body` with
 * `bodySource: "page"`. `pageChecked` marks a page opened for media, `textChecked` one opened
 * for text, so neither is opened twice for the same thing. `onChange(target)` runs for every
 * target opened, so the caller can store it. Returns the number of pages opened.
 */
async function addPageMedia(targets, sources, { fetchImpl = fetch, limit = PAGE_LIMIT, concurrency = PAGE_CONCURRENCY, onChange = () => {} } = {}) {
  const queue = targets
    .map(target => ({ target, source: sources.find(entry => entry.id === target.sourceId) }))
    .filter(({ target, source }) => wantsPage(target, source))
    .slice(0, limit);
  let next = 0;
  async function worker() {
    while (next < queue.length) {
      const { target, source } = queue[next++];
      const media = await fetchPageMedia(target.url, source, { fetchImpl });
      if (!media.checked) continue;
      target.pageChecked = true;
      if (media.video && !target.video) target.video = media.video;
      if (!target.image && media.image) target.image = media.image;
      if (!target.image && target.video?.youtubeId) {
        target.image = { url: `https://i.ytimg.com/vi/${target.video.youtubeId}/hqdefault.jpg`, width: 480, height: 360 };
      }
      if (source.pageText) {
        target.textChecked = true;
        const teaser = String(target.summary || "").replace(/…$/, "").length;
        if (!hasText(target) && media.text.join(" ").length > teaser + TEXT_MIN_EXTRA) {
          target.body = limitBody(media.text);
          target.bodySource = "page";
        }
      }
      onChange(target);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return queue.length;
}

module.exports = {
  PAGE_LIMIT,
  addPageMedia,
  extractPageMedia,
  extractPageText,
  fetchPageMedia,
  pageMediaAllowed,
};
