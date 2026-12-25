/**
 * «Back» opens a page where it was left: Utils.keepPlace writes the scroll position and what the
 * page describes into its history entry, Utils.returnToPlace holds the page there while its lists
 * fill. The user's own input always wins.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { mock } = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const SCREEN = 900;

/** @param {{ place?: Object }} [options] - what the history entry holds on the way back */
function openPage({ place } = {}) {
    const { window } = new JSDOM('<main></main>', { url: 'https://extension.test/list.html', runScripts: 'outside-only' });
    window.history.replaceState({ own: 1, ...(place && { place }) }, '');
    let height = SCREEN;
    let grow = () => {};
    let observed = 0;
    Object.defineProperty(window.document.documentElement, 'scrollHeight', { get: () => height });
    Object.defineProperty(window, 'innerHeight', { value: SCREEN });
    Object.defineProperty(window, 'scrollY', { value: 0, writable: true });
    window.scrollTo = (first, second) => {
        const top = typeof first === 'object' ? first.top : second;
        window.scrollY = Math.max(0, Math.min(top, height - SCREEN));
    };
    window.ResizeObserver = class {
        constructor(callback) { this.callback = callback; }
        observe() { observed += 1; grow = () => this.callback(); this.callback(); }
        disconnect() { observed -= 1; grow = () => {}; }
    };
    window.setTimeout = setTimeout;
    window.clearTimeout = clearTimeout;
    window.eval(`${fs.readFileSync(path.join(root, 'src/shared/utils/Utils.js'), 'utf8')}\nwindow.Utils = Utils;`);
    return {
        window,
        Utils: window.Utils,
        state: () => structuredClone(window.history.state),
        fill(value) { height = value; grow(); },
        isHeld: () => observed > 0
    };
}

mock.timers.enable({ apis: ['setTimeout'] });

// A fresh visit starts at the top and holds nothing.
{
    const page = openPage();
    assert.deepEqual({ ...page.Utils.keepPlace() }, {});
    page.fill(3000);
    assert.equal(page.window.scrollY, 0);
    assert.equal(page.isHeld(), false);
    assert.equal(page.Utils.isReturning, false, 'long lists are drawn window first');
    assert.equal(page.window.history.scrollRestoration, 'manual', 'the browser does not scroll on its own as well');
}

// Leaving: the end of a scroll and a click write the place next to the page's own state.
{
    const page = openPage();
    let count = 12;
    page.Utils.keepPlace(() => ({ count }));
    page.fill(5000);
    page.window.scrollTo(0, 700.4);
    page.window.dispatchEvent(new page.window.Event('scrollend'));
    assert.deepEqual(page.state(), { own: 1, place: { count: 12, y: 700 } });
    count = 24;
    const list = page.window.document.querySelector('main');
    list.addEventListener('click', () => {
        assert.deepEqual(page.state().place, { count: 24, y: 700 }, 'saved before a link leaves the page');
        count = 36;
    });
    list.click();
    mock.timers.tick(1);
    assert.equal(page.state().place.count, 36, 'and after what the click changed');
    count = 48;
    page.Utils.savePlace();
    assert.equal(page.state().place.count, 48, 'a page can save by itself');
}

// Coming back: the page waits for the list, goes to the place and stays there while it still grows.
{
    const page = openPage({ place: { count: 48, y: 3000 } });
    assert.equal(page.Utils.keepPlace().count, 48);
    assert.equal(page.Utils.isReturning, true, 'long lists are drawn whole');
    page.fill(1800);
    assert.equal(page.window.scrollY, 0, 'far from the place the page does not jump about');
    page.fill(3500);
    assert.equal(page.window.scrollY, 2600, 'within half a screen the same cards are in view already');
    page.fill(4400);
    assert.equal(page.window.scrollY, 3000);
    mock.timers.tick(1500);
    assert.equal(page.isHeld(), false, 'a page that rests is let go');
    assert.equal(page.Utils.isReturning, false);
}

// A list that has become shorter is shown at its end.
{
    const page = openPage({ place: { y: 3000 } });
    page.Utils.keepPlace();
    page.fill(1500);
    assert.equal(page.window.scrollY, 0);
    mock.timers.tick(1500);
    assert.equal(page.window.scrollY, 600);
}

// The user's hand wins at once.
for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    const page = openPage({ place: { y: 3000 } });
    page.Utils.keepPlace();
    page.window.dispatchEvent(new page.window.Event(type));
    assert.equal(page.Utils.isReturning, false);
    page.fill(5000);
    mock.timers.tick(5000);
    assert.equal(page.window.scrollY, 0, `${type} ends the return`);
}

// A page that moves between its own entries asks again: the earlier hold gives way.
{
    const page = openPage({ place: { y: 3000 } });
    page.Utils.keepPlace();
    page.window.history.pushState({}, '', '?q=next');
    assert.deepEqual({ ...page.Utils.returnToPlace() }, {});
    assert.equal(page.Utils.isReturning, false, 'an entry without a place ends the earlier return');
    page.fill(5000);
    assert.equal(page.window.scrollY, 0);
    page.window.history.replaceState({ place: { y: 400 } }, '');
    page.Utils.returnToPlace();
    assert.equal(page.window.scrollY, 400);
}

// A place named by the page itself (a rating in the middle of a film page) is read again as the page changes.
{
    const page = openPage();
    page.Utils.keepPlace();
    let top = 1200;
    page.fill(4000);
    page.Utils.holdPlace(() => top);
    assert.equal(page.window.scrollY, 1200);
    top = 2100;
    page.fill(4900);
    assert.equal(page.window.scrollY, 2100, 'what grew above it does not push it out of view');
    page.window.dispatchEvent(new page.window.Event('wheel'));
    top = 3000;
    page.fill(5800);
    assert.equal(page.window.scrollY, 2100, 'the user scrolls away freely');
}

mock.timers.reset();
console.log('keepPlace: saving, returning, shorter lists, the user\'s input and moves inside a page pass.');
