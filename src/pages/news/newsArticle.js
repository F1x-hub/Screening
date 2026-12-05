/**
 * «Новости»: the whole article, read from the outlet's page in the user's browser when an item
 * is opened. Feeds cut texts short or carry a headline only, and the collector's server cannot
 * reach every outlet (Russian ones time out from it), so the page reads the article itself and
 * shows it when it is longer than what is stored.
 *
 * An outlet in `ARTICLE_LAYOUTS` names the element that holds its article; any other outlet is
 * read by `genericArticle` (the element with the most paragraph text). Every layout of the
 * collector's `pageText` (functions/newsSources.js) has one here: change both when an outlet
 * changes its markup. The hosts are in the manifest's `host_permissions`, which also lets the
 * page read them without CORS.
 *
 * A block of text is a string. Three kinds carry a mark at the start, which the page draws as
 * a heading, a list item or a quote (`splitBlock`): `## `, `• ` and `> `.
 */

const ARTICLE_LAYOUTS = {
    variety: { selector: '.pmc-paywall, .pmc-not-a-paywall', blocks: 'p' },
    deadline: { selector: '.pmc-paywall, .pmc-not-a-paywall', blocks: 'p' },
    thr: { selector: '.pmc-paywall, .pmc-not-a-paywall', blocks: 'p' },
    indiewire: { selector: '[class*="_gutenbergContent_"]', blocks: 'p' },
    thewrap: { selector: '.entry-content', blocks: 'p' },
    screenrant: { selector: 'section.article-body', blocks: 'p' },
    collider: { selector: 'section.article-body', blocks: 'p' },
    slashfilm: { selector: '.columns-holder', blocks: 'p' },
    denofgeek: { selector: '.entry__content', blocks: 'p' },
    ign: { selector: '.article-content', blocks: 'p' },
    ann: { selector: '.meat', blocks: 'p' },
    myanimelist: { selector: '.news-container .content', blocks: 'all' },
    animecorner: { selector: '.inner-post-entry', blocks: 'p' },
    filmru: { selector: '.wrapper_articles_text', blocks: 'p' },
    kinonews: { selector: '.textart', blocks: 'p' },
    mirf: { selector: '.news-html__content', blocks: 'all' },
    cinemaplex: { selector: 'div.body.entry', blocks: 'p' },
    shikimori: { selector: '[itemprop="articleBody"]', blocks: 'all' },
};

/**
 * Outlets whose pages give no article to a reader like this one: Crunchyroll's are drawn by a
 * script, Кино-Театр.ру asks every program for a captcha, KG-Portal refuses programs, the
 * trailer channels are YouTube. They have no host permission in the manifest either.
 */
const UNREADABLE = new Set(['crunchyroll', 'kinoteatr', 'kgportal']);

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 3_000_000;
const LIST_ITEM_MIN = 40;
// A generic read is trusted only when it finds this much text.
const GENERIC_MIN = 400;
// Not the article: media, share buttons, galleries, cast cards, related links, author boxes,
// embedded social posts. A plain <blockquote> stays: articles quote synopses in it.
const NOISE = [
    'script', 'style', 'noscript', 'template', 'figure', 'figcaption', 'aside', 'iframe', 'svg',
    'video', 'button', 'form', 'img', 'picture', 'nav', 'footer',
    '[class*="social"]', '[class*="share"]', '[class*="gallery"]', '[class*="display-card"]',
    '[class*="related"]', '[class*="m-a-box"]', '[class*="author-box"]', '[class*="newsletter"]',
    '[class*="comments"]', '[class*="sign-off"]', '[class*="emaki"]',
    'blockquote[class*="twitter"]', 'blockquote[class*="instagram"]', 'blockquote[class*="tiktok"]',
    'blockquote[class*="bluesky"]', 'blockquote[class*="threads"]',
].join(', ');
const BOILERPLATE = [
    /^(?:sign up|subscribe)\b.{0,160}(?:newsletter|inbox|updates)/i,
    // `\b` knows only Latin letters, so the end of a word is a space, a colon or the line's end.
    /^(?:related|read also|also read|read more|more from|see also|читайте также|смотрите также|подписывайтесь)(?=[\s:.,!]|$).{0,200}$/i,
    /\b(?:may (?:receive|earn) (?:a|an affiliate) commission|affiliate commission)\b/i,
    /^ad\s*[–-]\s*content continues below/i,
    /^(?:have a news story|interested in partnership)\b/i,
];
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'UL', 'OL', 'SECTION', 'ARTICLE', 'TABLE', 'TR']);
const MARKS = [['## ', 'heading'], ['• ', 'item'], ['> ', 'quote']];

function clean(text) {
    return String(text || '').replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** `{ kind, text }` of a block: 'heading', 'item', 'quote' or 'text'. */
export function splitBlock(block) {
    const value = String(block || '');
    for (const [mark, kind] of MARKS) {
        if (value.startsWith(mark)) return { kind, text: value.slice(mark.length) };
    }
    return { kind: 'text', text: value };
}

/** A block of `kind` with `text`: the reverse of `splitBlock`. */
export function joinBlock(kind, text) {
    const mark = MARKS.find(([, name]) => name === kind)?.[0] || '';
    return `${mark}${text}`;
}

/** Whether the page can read this item's article from its outlet. */
export function articleSupported(sourceId, url = '') {
    if (UNREADABLE.has(sourceId) || String(sourceId || '').startsWith('yt-')) return false;
    return !/^https:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//.test(String(url));
}

/** Text of an element with `<br>` and block elements as paragraph breaks. */
function paragraphsOf(element) {
    const parts = [];
    let current = '';
    const flush = () => {
        const text = clean(current);
        if (text) parts.push(text);
        current = '';
    };
    const walk = node => {
        for (const child of node.childNodes) {
            if (child.nodeType === 3) current += child.nodeValue;
            else if (child.nodeType === 1) {
                if (child.tagName === 'BR') { flush(); continue; }
                const block = BLOCK_TAGS.has(child.tagName);
                if (block) flush();
                walk(child);
                if (block) flush();
            }
        }
    };
    walk(element);
    flush();
    return parts;
}

function withoutNoise(container) {
    for (const noise of container.querySelectorAll(NOISE)) noise.remove();
}

/** Paragraphs, headings, quotes and long list items of an element, in page order. */
function blocksOf(container) {
    const result = [];
    const blocks = [...container.querySelectorAll('p, h2, h3, h4, li, blockquote')];
    // A paragraph inside a list item or a quote (or the reverse) is read once, as the outer one.
    for (const block of blocks.filter(element => !blocks.some(other => other !== element && other.contains(element)))) {
        const text = clean(block.textContent);
        if (!text) continue;
        if (block.tagName === 'LI') {
            if (text.length >= LIST_ITEM_MIN) result.push(`• ${text}`);
        } else if (block.tagName === 'BLOCKQUOTE') {
            result.push(`> ${text}`);
        } else if (block.tagName === 'P') {
            result.push(text);
        } else if (text.length <= 160) {
            result.push(`## ${text}`);
        }
    }
    return result;
}

/**
 * The article of a page whose outlet has no layout: the element whose own paragraphs hold the
 * most text, when that is at least `GENERIC_MIN` characters.
 */
function genericArticle(doc) {
    const root = doc.querySelector('[itemprop="articleBody"]') || doc.querySelector('article') || doc.querySelector('main') || doc.body;
    if (!root) return [];
    const score = new Map();
    for (const paragraph of root.querySelectorAll('p')) {
        const length = clean(paragraph.textContent).length;
        if (length < 60 || !paragraph.parentElement) continue;
        score.set(paragraph.parentElement, (score.get(paragraph.parentElement) || 0) + length);
    }
    const best = [...score.entries()].sort((left, right) => right[1] - left[1])[0];
    if (!best || best[1] < GENERIC_MIN) return [];
    withoutNoise(best[0]);
    return blocksOf(best[0]);
}

/**
 * The article's blocks from a page's HTML, or [] when the page has no article. `parse` turns
 * HTML into a Document (DOMParser in the page, jsdom in tests).
 */
export function extractArticle(html, sourceId, parse = text => new DOMParser().parseFromString(text, 'text/html')) {
    if (!html || UNREADABLE.has(sourceId)) return [];
    const doc = parse(html);
    const layout = ARTICLE_LAYOUTS[sourceId];
    const blocks = [];
    if (layout) {
        const containers = [...doc.querySelectorAll(layout.selector)].filter((element, index, list) => !list.some(other => other !== element && other.contains(element)));
        for (const container of containers) {
            withoutNoise(container);
            blocks.push(...(layout.blocks === 'all' ? paragraphsOf(container) : blocksOf(container)));
        }
    }
    if (!blocks.length) blocks.push(...genericArticle(doc));
    const unique = blocks.filter((block, index) => blocks.indexOf(block) === index && !BOILERPLATE.some(pattern => pattern.test(splitBlock(block).text)));
    // A heading with nothing under it is the start of a widget that was dropped.
    while (unique.length && splitBlock(unique.at(-1)).kind === 'heading') unique.pop();
    return unique;
}

function charsetOf(bytes, contentType) {
    const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType || '')?.[1];
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
    const fromMeta = /<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
    for (const name of [fromHeader, fromMeta]) {
        if (!name) continue;
        try {
            new TextDecoder(name);
            return name;
        } catch { /* Next candidate. */ }
    }
    return 'utf-8';
}

/** Reads an article page and returns its blocks, or [] when that fails. Never throws. */
export async function fetchArticle(url, sourceId, { fetchImpl = fetch, parse } = {}) {
    if (!/^https:\/\//.test(String(url || '')) || !articleSupported(sourceId, url)) return [];
    try {
        const response = await fetchImpl(url, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!response.ok) return [];
        const type = response.headers.get('content-type') || '';
        if (type && !/html/i.test(type)) return [];
        const bytes = new Uint8Array(await response.arrayBuffer()).subarray(0, MAX_BYTES);
        return extractArticle(new TextDecoder(charsetOf(bytes, type)).decode(bytes), sourceId, parse);
    } catch {
        return [];
    }
}

export const ARTICLE_SOURCES = Object.freeze(Object.keys(ARTICLE_LAYOUTS));
