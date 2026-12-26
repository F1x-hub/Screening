// DragScrollService: a mouse drag inside any scroll container scrolls it, a plain click
// still clicks, the click ending a drag is swallowed, and surfaces with their own drag
// (fields, canvases, opt-outs, a press another handler took) are left alone.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const { install, THRESHOLD_PX, ACTIVE_CLASS } = require('../src/shared/services/DragScrollService.js');

function setup(markup) {
    const dom = new JSDOM(`<!DOCTYPE html><html><head></head><body>${markup}</body></html>`, { pretendToBeVisual: true });
    const { window } = dom;
    window.requestAnimationFrame = undefined; // no glide in the unit test
    const sheet = window.document.createElement('style');
    sheet.textContent = '.row { overflow-x: auto; overflow-y: hidden; } .list { overflow-y: auto; }';
    window.document.head.append(sheet);
    install(window);
    return window;
}

// jsdom has no layout: give a container a size and a scrollable content.
function sizeOf(element, { width = 300, height = 100, scrollWidth = width, scrollHeight = height }) {
    let left = 0;
    let top = 0;
    Object.defineProperties(element, {
        clientWidth: { configurable: true, get: () => width },
        clientHeight: { configurable: true, get: () => height },
        scrollWidth: { configurable: true, get: () => scrollWidth },
        scrollHeight: { configurable: true, get: () => scrollHeight },
        scrollLeft: { configurable: true, get: () => left, set: v => { left = Math.max(0, Math.min(scrollWidth - width, v)); } },
        scrollTop: { configurable: true, get: () => top, set: v => { top = Math.max(0, Math.min(scrollHeight - height, v)); } },
    });
}

function pointer(window, target, type, x, y, extra = {}) {
    const event = new window.MouseEvent(type, {
        bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y,
        button: 0, buttons: type === 'pointerup' ? 0 : 1, ...extra,
    });
    Object.defineProperty(event, 'pointerType', { value: extra.pointerType || 'mouse' });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
    return event;
}

function drag(window, target, dx, dy, extra) {
    pointer(window, target, 'pointerdown', 100, 50, extra);
    target.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 100, clientY: 50 }));
    pointer(window, target, 'pointermove', 100 + dx / 2, 50 + dy / 2, extra);
    pointer(window, target, 'pointermove', 100 + dx, 50 + dy, extra);
    pointer(window, target, 'pointerup', 100 + dx, 50 + dy, extra);
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    target.dispatchEvent(click);
    return click;
}

// A pressed tab that the edge of its row cuts comes into view; the click that ends a drag moves nothing.
{
    const window = setup('<div class="tabs row"><button>One</button><button><span>Two</span></button></div><p>Text</p>');
    sizeOf(window.document.querySelector('.tabs'), { width: 300, scrollWidth: 900 });
    const shown = [];
    window.Element.prototype.scrollIntoView = function scrollIntoView(options) { shown.push([this.textContent, options.inline, options.container]); };
    const label = window.document.querySelector('span');
    label.click();
    assert.deepStrictEqual(shown, [['Two', 'nearest', 'nearest']], 'the pressed tab is brought into view in its own row');
    window.document.querySelector('p').click();
    drag(window, label, -120, 4);
    assert.strictEqual(shown.length, 1, 'a click elsewhere and the end of a drag leave the row alone');
}

// A horizontal row of posters scrolls left when dragged left, and the poster is not opened.
{
    const window = setup('<div class="row"><a class="poster" href="#film"><img alt=""></a></div>');
    const row = window.document.querySelector('.row');
    sizeOf(row, { width: 300, scrollWidth: 1200 });
    const img = row.querySelector('img');
    let opened = 0;
    row.querySelector('.poster').addEventListener('click', () => { opened += 1; });
    const click = drag(window, img, -120, 4);
    assert.strictEqual(row.scrollLeft, 120, 'dragging the poster left scrolls the row right');
    assert.strictEqual(opened, 0, 'the click that ends a drag does not open the poster');
    assert.ok(click.defaultPrevented, 'the drag click is cancelled');
    assert.ok(!window.document.documentElement.classList.contains(ACTIVE_CLASS), 'the dragging state ends with the press');
    assert.strictEqual(row.style.scrollSnapType, '', 'snapping comes back after the drag');

    // A plain click (no movement past the threshold) still opens it.
    const plain = drag(window, img, THRESHOLD_PX - 2, 0);
    assert.strictEqual(opened, 1, 'a click without a drag still reaches the poster');
    assert.ok(!plain.defaultPrevented);
}

// A vertical list scrolls along y; a drag across it does not hijack the press.
{
    const window = setup('<div class="list"><p class="item">text</p></div>');
    const list = window.document.querySelector('.list');
    sizeOf(list, { height: 200, scrollHeight: 900 });
    const item = list.querySelector('.item');
    drag(window, item, 0, -150);
    assert.strictEqual(list.scrollTop, 150, 'dragging up scrolls the list down');
    drag(window, item, -150, 0);
    assert.strictEqual(list.scrollTop, 150, 'a sideways drag on a vertical list does nothing');
    assert.strictEqual(list.scrollLeft, 0);
}

// Nested: a row inside a vertical list takes horizontal drags, the list takes vertical ones.
{
    const window = setup('<div class="list"><div class="row"><span class="card">x</span></div></div>');
    const list = window.document.querySelector('.list');
    const row = window.document.querySelector('.row');
    sizeOf(list, { height: 200, scrollHeight: 900 });
    sizeOf(row, { width: 300, scrollWidth: 1200 });
    const card = row.querySelector('.card');
    drag(window, card, -80, 0);
    drag(window, card, 0, -60);
    assert.strictEqual(row.scrollLeft, 80);
    assert.strictEqual(list.scrollTop, 60);
}

// Left alone: touch, modifier keys, fields, opt-outs, presses another handler took, the page itself.
{
    const window = setup(`
        <div class="row" id="row">
            <span class="card">x</span>
            <input class="field">
            <div data-drag-scroll="off"><span class="inside">y</span></div>
            <span class="taken">z</span>
        </div>
        <div class="plain"><span class="static">no scroll</span></div>`);
    const row = window.document.getElementById('row');
    sizeOf(row, { width: 300, scrollWidth: 1200 });
    const card = row.querySelector('.card');
    row.querySelector('.taken').addEventListener('mousedown', event => event.preventDefault());

    drag(window, card, -100, 0, { pointerType: 'touch' });
    drag(window, card, -100, 0, { shiftKey: true });
    drag(window, row.querySelector('.field'), -100, 0);
    drag(window, row.querySelector('.inside'), -100, 0);
    drag(window, row.querySelector('.taken'), -100, 0);
    assert.strictEqual(row.scrollLeft, 0, 'touch, Shift, a field, an opt-out and a taken press do not drag-scroll');

    const click = drag(window, window.document.querySelector('.static'), -100, 0);
    assert.ok(!click.defaultPrevented, 'outside any scroll container nothing changes');
}

// A native image or link drag inside a container is replaced by the scroll.
{
    const window = setup('<div class="row"><img class="pic" alt=""></div>');
    const row = window.document.querySelector('.row');
    sizeOf(row, { width: 300, scrollWidth: 1200 });
    const img = row.querySelector('.pic');
    pointer(window, img, 'pointerdown', 10, 10);
    const dragStart = new window.Event('dragstart', { bubbles: true, cancelable: true });
    img.dispatchEvent(dragStart);
    assert.ok(dragStart.defaultPrevented, 'dragstart inside a scroll container is cancelled');
    pointer(window, img, 'pointerup', 10, 10);

    // A few pixels before the threshold the browser asks whether a drag starts: along the row no, across it yes.
    for (const [x, y, isScroll] of [[14, 11, true], [11, 14, false]]) {
        pointer(window, img, 'pointerdown', 10, 10);
        pointer(window, img, 'pointermove', x, y);
        const start = new window.Event('dragstart', { bubbles: true, cancelable: true });
        img.dispatchEvent(start);
        assert.strictEqual(start.defaultPrevented, isScroll, isScroll ? 'along the row it scrolls' : 'pulled out of the row it is dragged');
        pointer(window, img, 'pointerup', x, y);
    }
}

// Snapping: which axes snap, and the snap point the release eases to. Layout offsets are
// used, so a pressed card's transform does not move the target.
{
    const { snapAxes, nearestSnap } = require('../src/shared/services/DragScrollService.js');
    assert.deepStrictEqual(snapAxes('x proximity'), { x: true, y: false });
    assert.deepStrictEqual(snapAxes('both mandatory'), { x: true, y: true });
    assert.deepStrictEqual(snapAxes('none'), { x: false, y: false });

    const window = setup('<div class="row snap"><i></i><i></i><i></i><i></i><i></i></div>');
    const extra = window.document.createElement('style');
    extra.textContent = '.snap { scroll-snap-type: x proximity; } .snap > i { scroll-snap-align: start; } .snap > i.c { scroll-snap-align: center; }';
    window.document.head.append(extra);
    const row = window.document.querySelector('.snap');
    sizeOf(row, { width: 300, scrollWidth: 1000 });
    [...row.children].forEach((card, index) => {
        Object.defineProperties(card, {
            offsetParent: { get: () => row },
            offsetLeft: { get: () => index * 200 },
            offsetWidth: { get: () => 180 },
        });
    });
    assert.strictEqual(nearestSnap(row, 'x', 290, window), 200, 'eases to the nearest card start');
    assert.strictEqual(nearestSnap(row, 'x', 310, window), 400);
    assert.strictEqual(nearestSnap(row, 'x', 690, window), 700, 'the far end is a resting point too');
    row.children[2].classList.add('c');
    assert.strictEqual(nearestSnap(row, 'x', 340, window), 340, 'a centred card snaps its middle to the middle');
}

// A pointer that rested before letting go is not thrown on.
{
    const window = setup('<div class="row"><span class="card">x</span></div>');
    const row = window.document.querySelector('.row');
    sizeOf(row, { width: 300, scrollWidth: 1200 });
    let thrown = null;
    row.scrollTo = (options) => { thrown = options; };
    const card = row.querySelector('.card');
    pointer(window, card, 'pointerdown', 200, 50);
    for (let step = 1; step <= 5; step++) pointer(window, card, 'pointermove', 200 - step * 20, 50);
    const restUntil = Date.now() + 120;
    while (Date.now() < restUntil) { /* the hand rests on the row */ }
    pointer(window, card, 'pointerup', 100, 50);
    assert.strictEqual(row.scrollLeft, 100);
    assert.strictEqual(thrown, null, 'no throw after the pointer rested');
}

// Every page that loads CursorService loads DragScrollService right after it.
{
    const pages = [];
    const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.html')) pages.push(full);
        }
    };
    walk(path.join(root, 'src'));
    let checked = 0;
    for (const page of pages) {
        const html = fs.readFileSync(page, 'utf8');
        if (!html.includes('CursorService.js')) continue;
        checked += 1;
        assert.match(html, /CursorService\.js"><\/script>\r?\n\s*<script src="[^"]*\/DragScrollService\.js"><\/script>/,
            `${path.relative(root, page)} must load DragScrollService.js right after CursorService.js`);
    }
    assert.ok(checked >= 20, `expected the extension pages, found ${checked}`);
}

console.log('dragScroll tests passed');
