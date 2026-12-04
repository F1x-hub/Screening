/**
 * «Новости»: a trailer and a picture from the article's own page, for items whose feed gave no
 * video. Only these two are taken: the page's text is never kept or shown, so the full article
 * stays on the outlet's site.
 *
 * The video is the first YouTube player on the page (players sit in the article body on every
 * outlet checked on 2026-12-04, sidebars carry none; Shikimori's click-to-play placeholder counts
 * too), or a video file of the outlet itself where
 * its source names a `pageVideoFile` pattern (Мир фантастики plays its own MP4s). The picture is
 * the page's `og:image` (`twitter:image` as a fallback) and fills only an item that has none.
 */

const { decodeEntities, embeddedYoutubeId, withImageWidth } = require("./newsParser");

const PAGE_TIMEOUT_MS = 6_000;
const PAGE_MAX_BYTES = 2_500_000;
const PAGE_CONCURRENCY = 6;
const PAGE_LIMIT = 30;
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

async function readPage(response) {
  const declared = Number(response.headers?.get?.("content-length") || 0);
  if (declared > PAGE_MAX_BYTES) return null;
  const type = response.headers?.get?.("content-type") || "";
  if (type && !/html/i.test(type)) return null;
  const text = await response.text();
  return text.length > PAGE_MAX_BYTES ? text.slice(0, PAGE_MAX_BYTES) : text;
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
    if (!response.ok) return { checked: response.status < 500, video: null, image: null };
    const html = await readPage(response);
    if (html === null) return { checked: true, video: null, image: null };
    return {
      checked: true,
      ...extractPageMedia(html, { pageUrl: url, videoFilePattern: source.pageVideoFile || null, imageWidth: source.imageWidth || 0 }),
    };
  } catch {
    return { checked: false, video: null, image: null };
  }
}

/**
 * Fills `video` and a missing `image` on the given targets (fresh items first, then stored
 * clusters not yet checked), at most `limit` pages a run. Each target is `{ url, sourceId,
 * video, image }` and is changed in place; `onChange(target)` runs for every one that was
 * opened, so the caller can mark its storage dirty. Returns the number of pages opened.
 */
async function addPageMedia(targets, sources, { fetchImpl = fetch, limit = PAGE_LIMIT, concurrency = PAGE_CONCURRENCY, onChange = () => {} } = {}) {
  const queue = targets
    .map(target => ({ target, source: sources.find(entry => entry.id === target.sourceId) }))
    .filter(({ target, source }) => !target.video && !target.pageChecked && pageMediaAllowed(source))
    .slice(0, limit);
  let next = 0;
  async function worker() {
    while (next < queue.length) {
      const { target, source } = queue[next++];
      const media = await fetchPageMedia(target.url, source, { fetchImpl });
      if (!media.checked) continue;
      target.pageChecked = true;
      if (media.video) target.video = media.video;
      if (!target.image && media.image) target.image = media.image;
      if (!target.image && media.video?.youtubeId) {
        target.image = { url: `https://i.ytimg.com/vi/${media.video.youtubeId}/hqdefault.jpg`, width: 480, height: 360 };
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
  fetchPageMedia,
  pageMediaAllowed,
};
