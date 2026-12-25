/**
 * repaint(): a page is drawn over what it already shows. Elements that stay are the same elements
 * (focus, typed text, loaded pictures), rows move by their key, an unchanged row of a long list is
 * not touched at all, and a long new list is drawn by the window first.
 */
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { nextPicture, repaint, repaintRow, repaintRows } from '../src/shared/utils/repaint.js';

const { window } = new JSDOM('<main></main>', { pretendToBeVisual: true });
const { document } = window;
Object.assign(globalThis, { document, Node: window.Node, requestAnimationFrame: callback => setTimeout(callback) });
const moves = [];
// jsdom has no moveBefore; it differs from insertBefore only in what a browser keeps.
window.Element.prototype.moveBefore = function (node, place) {
    moves.push(node);
    this.insertBefore(node, place);
};

const box = () => document.querySelector('main').appendChild(document.createElement('div'));
const keys = parent => [...parent.children].map(child => child.dataset.key);

// Attributes and texts change in place; an element between others comes and goes without them.
{
    const root = box();
    const card = (title, mark = '', state = '') => `<a class="card ${state}" href="#1">${title}</a> ${mark}<button type="button">Ещё</button>`;
    repaint(root, card('Дюна'));
    const [link, button] = root.children;
    button.focus();
    repaint(root, card('Дюна: Часть вторая', '<span class="mark">8</span>', 'is-on'));
    assert.equal(root.innerHTML, card('Дюна: Часть вторая', '<span class="mark">8</span>', 'is-on'));
    assert.equal(root.children[0], link);
    assert.equal(root.children[2], button);
    assert.equal(document.activeElement, button);
    const mark = root.children[1];
    repaint(root, card('Дюна', '<span class="other">8</span>'));
    assert.notEqual(root.children[1], mark, 'another first class is another element');
    repaint(root, card('Дюна'));
    assert.equal(root.innerHTML, card('Дюна'));
    assert.deepEqual([...root.children], [link, button]);
    repaint(root, '');
    assert.equal(root.childNodes.length, 0);
}

// A field keeps what is being typed; markup that names another text wins.
{
    const root = box();
    repaint(root, '<input value="ду"><b>1</b>');
    const input = root.firstChild;
    input.value = 'дюна';
    repaint(root, '<input value="дюна"><b>2</b>');
    assert.equal(root.firstChild, input);
    assert.equal(input.value, 'дюна');
    repaint(root, '<input value=""><b>2</b>');
    assert.equal(input.value, '');
}

// Rows with a key move with everything in them; one that is gone moves nothing.
{
    const root = box();
    const draw = list => repaint(root, list.map(key => `<div data-key="${key}">${key}</div>`).join(''));
    draw(['a', 'b', 'c', 'd']);
    const before = Object.fromEntries([...root.children].map(child => [child.dataset.key, child]));
    moves.length = 0;
    draw(['b', 'c', 'd']);
    assert.deepEqual(moves, []);
    draw(['d', 'b', 'x', 'c']);
    assert.deepEqual(keys(root), ['d', 'b', 'x', 'c']);
    assert.deepEqual(moves, [before.d]);
    for (const key of ['b', 'c', 'd']) assert.equal(root.querySelector(`[data-key="${key}"]`), before[key]);
}

// A picture with the same markup is left alone, even when a fallback address was put into it.
{
    const root = box();
    repaint(root, '<span class="thumb"><img src="https://a.test/1.jpg" alt=""></span>');
    const image = root.querySelector('img');
    image.src = 'https://proxy.test/1.jpg';
    image.dataset.tmdbProxied = '1';
    repaint(root, '<span class="thumb is-new"><img src="https://a.test/1.jpg" alt=""></span>');
    assert.equal(root.querySelector('img'), image);
    assert.equal(image.src, 'https://proxy.test/1.jpg');
    repaint(root, '<span class="thumb"><img src="https://a.test/2.jpg" alt=""></span>');
    assert.notEqual(root.querySelector('img'), image, 'another picture is loaded from scratch');
    assert.equal(root.querySelectorAll('img').length, 1);
}

// A long list: only changed rows are drawn, and the frame around it does not touch them.
{
    const root = box();
    const frame = head => repaint(root, `<table class="t"><thead><tr><th>${head}</th></tr></thead><tbody data-rows></tbody></table>`);
    const row = (key, text) => `<tr data-key="${key}"><td>${text}</td></tr>`;
    frame('Название');
    const list = root.querySelector('tbody');
    assert.equal(repaintRows(list, [row(1, 'Дюна'), row(2, 'Начало'), row(3, 'Довод')]), 3);
    const [dune, inception, tenet] = list.children;
    inception.classList.add('anchor');
    frame('Title');
    assert.equal(root.querySelector('tbody'), list);
    repaintRows(list, [row(3, 'Довод'), row(1, 'Dune'), row(2, 'Начало')]);
    assert.deepEqual([...list.children], [tenet, dune, inception]);
    assert.equal(dune.textContent, 'Dune');
    assert.ok(inception.classList.contains('anchor'), 'an unchanged row keeps what others put on it');
    repaintRows(list, [row(1, 'Dune'), row(4, 'Аркейн')]);
    assert.deepEqual(keys(list), ['1', '4']);
    assert.equal(list.children[0], dune);
    repaintRows(list, []);
    assert.equal(list.children.length, 0);
    repaintRows(list, [row(1, 'Dune')]);
    assert.deepEqual(keys(list), ['1']);
}

// The same markup again touches nothing, unless the container was emptied since.
{
    const root = box();
    assert.equal(repaint(root, '<b>1</b>'), true);
    root.firstChild.className = 'anchor';
    assert.equal(repaint(root, '<b>1</b>'), false);
    assert.equal(root.firstChild.className, 'anchor');
    root.replaceChildren();
    assert.equal(repaint(root, '<b>1</b>'), true);
    assert.equal(root.innerHTML, '<b>1</b>');
}

// Of the rows that are not on the page only the first ones come at once; those on it never wait.
{
    const list = box();
    const rest = () => new Promise(resolve => setTimeout(resolve, 20));
    const row = (key, text = key) => `<li data-key="${key}">${text}</li>`;
    const rows = (...names) => names.map(name => row(name));
    assert.equal(repaintRows(list, rows('a', 'b', 'c', 'd', 'e'), 2), 2);
    assert.deepEqual(keys(list), ['a', 'b']);
    assert.equal(list.getAttribute('aria-busy'), 'true');
    await rest();
    assert.deepEqual(keys(list), ['a', 'b', 'c', 'd', 'e']);
    assert.equal(list.hasAttribute('aria-busy'), false);

    const [, , , , last] = list.children;
    assert.equal(repaintRows(list, [...rows('v', 'w', 'x', 'a'), row('e', 'changed')], 2), 2);
    assert.deepEqual(keys(list), ['v', 'w', 'a', 'e'], 'a changed row stays in its place too');
    assert.equal(list.lastChild, last);
    assert.equal(last.textContent, 'changed');

    // A newer list that comes before the rest does not get the rows of the older one.
    assert.equal(repaintRows(list, rows('v', 'q'), 2), 1);
    await rest();
    assert.deepEqual(keys(list), ['v', 'q']);

    // A tab in the background gets no pictures: the rest does not wait for one.
    globalThis.requestAnimationFrame = () => {};
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    repaintRows(list, rows('v', 'q', 'r', 's'), 1);
    assert.deepEqual(keys(list), ['v', 'q', 'r']);
    await nextPicture();
    assert.deepEqual(keys(list), ['v', 'q', 'r', 's']);
    delete document.hidden;
    globalThis.requestAnimationFrame = callback => setTimeout(callback);
}

// One row drawn by itself: a later drawing of the whole list knows its markup, and so does the rest on its way.
{
    const list = box();
    const row = (key, text = key) => `<li data-key="${key}">${text}</li>`;
    repaintRows(list, [row('a'), row('b'), row('c')], 2);
    const [first, second] = list.children;
    repaintRow(first, row('a', 'open'));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual([...list.children].map(child => child.textContent), ['open', 'b', 'c']);
    second.className = 'anchor';
    repaintRow(second, row('b'));
    assert.equal(second.className, '', 'a row asked for is drawn even when its markup is the same');
    repaintRows(list, [row('a'), row('b'), row('c')]);
    assert.equal(list.firstChild, first);
    assert.equal(first.textContent, 'a');
}

console.log('repaint: elements in place, typed text, keyed rows, pictures, long lists, the window first, one row — ok');
