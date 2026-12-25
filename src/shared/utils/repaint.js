/**
 * Draws markup over what a container already shows and changes only the differences, so an element
 * that stays keeps its focus, hover, typed text, scroll place and loaded picture.
 *
 * What can move, come or go carries `data-key`, unique among its siblings. Everything else is
 * matched in order by tag and first class, so a class of a state must not be the first one.
 */

// Picture → its markup when it was drawn: one that failed to load has another address by now.
const pictures = new WeakMap();
// Container of `repaint` → the markup it shows.
const shown = new WeakMap();
// List of `repaintRows` → { rows: markup of every row, drawn: markup → element of those on the page }.
const lists = new WeakMap();
const KEY = /\sdata-key="([^"]*)"/;

function parse(html) {
    const { content } = Object.assign(document.createElement('template'), { innerHTML: html });
    content.querySelectorAll('img').forEach(image => pictures.set(image, image.outerHTML));
    return content;
}

function isSame(old, next) {
    if (old.nodeName !== next.nodeName || old.dataset?.key) return false;
    return old.localName === 'img' ? pictures.get(old) === pictures.get(next) : old.classList?.[0] === next.classList?.[0];
}

function update(old, next) {
    if (old.nodeType !== Node.ELEMENT_NODE) {
        if (old.data !== next.data) old.data = next.data;
        return;
    }
    if (old.localName === 'img' && isSame(old, next)) return;
    for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name);
    for (const { name, value } of next.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
    if (old.localName === 'input' && old.value !== next.value) old.value = next.value;
    if (!next.hasAttribute('data-rows')) fill(old, [...next.childNodes]);
}

/** Resolves after the next picture, so that what follows holds no press up. A tab nobody sees waits for none. */
export const nextPicture = () => (document.hidden
    ? Promise.resolve()
    : new Promise(resolve => { requestAnimationFrame(() => setTimeout(resolve)); }));

/** Makes `nodes` the content of `parent`; an element already there, itself or its like, stays. */
function fill(parent, nodes) {
    const wanted = new Set(nodes.map(node => node.dataset?.key));
    const keyed = new Map();
    for (const child of [...parent.children]) {
        const { key } = child.dataset;
        if (!key) continue;
        if (wanted.has(key)) keyed.set(key, child);
        else child.remove();
    }
    let place = parent.firstChild;
    for (const next of nodes) {
        let old = place;
        if (next.dataset?.key) old = keyed.get(next.dataset.key);
        else while (old && !isSame(old, next)) old = old.nextSibling;
        if (!old) {
            parent.insertBefore(next, place);
            continue;
        }
        if (old === place) place = place.nextSibling;
        else parent.moveBefore(old, place);
        if (old !== next) update(old, next);
    }
    while (place) {
        const gone = place;
        place = place.nextSibling;
        gone.remove();
    }
}

/**
 * @param {Element} container
 * @param {string} html - an element with `data-rows` keeps its children: `repaintRows` draws them
 * @returns {boolean} false when the container shows this markup already and nothing was touched
 */
export function repaint(container, html) {
    if (shown.get(container) === html && container.hasChildNodes() === Boolean(html)) return false;
    fill(container, [...parse(html).childNodes]);
    shown.set(container, html);
    return true;
}

/**
 * The same for a long list: a row whose markup did not change is not even parsed, and of the rows
 * that are not on the page yet only the first ones are drawn at once, the rest right after that picture
 * (until then the container is `aria-busy`).
 * @param {Element} container
 * @param {string[]} rows - markup of every row, one element with a `data-key` each
 * @param {number} [atOnce] - how many rows fill the window
 * @returns {number} how many rows are new on the page now
 */
export function repaintRows(container, rows, atOnce = Infinity) {
    const before = lists.get(container)?.drawn || new Map();
    const present = new Set([...container.children].map(row => row.dataset.key));
    let added = 0;
    const now = rows.filter(row => before.has(row) || present.has(KEY.exec(row)?.[1]) || ++added <= atOnce);
    const fresh = [...parse(now.filter(row => !before.has(row)).join('')).children];
    fill(container, now.map(row => before.get(row) || fresh.shift()));
    const elements = [...container.children];
    lists.set(container, { rows, drawn: new Map(now.map((row, index) => [row, elements[index]])) });
    const isWhole = now.length === rows.length;
    container.ariaBusy = isWhole ? null : 'true';
    if (!isWhole) nextPicture().then(() => repaintRows(container, lists.get(container).rows));
    return Math.min(added, atOnce);
}

/** Draws one row of such a list anew, in its place. */
export function repaintRow(row, html) {
    const { rows, drawn } = lists.get(row.parentElement);
    const [before] = drawn.entries().find(([, element]) => element === row);
    update(row, parse(html).firstElementChild);
    drawn.delete(before);
    drawn.set(html, row);
    rows[rows.indexOf(before)] = html;
}
