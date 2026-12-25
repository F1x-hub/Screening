/**
 * A list under a field (Utils.closeOnLeave) closes by a press or the focus elsewhere and by Esc, and by nothing else.
 * A window made for one opening (Utils.removeAfterExit) is gone for the code at once and leaves the page after its motion.
 * A button whose action runs (Utils.whilePending) shows it, takes no second press and gives the focus back.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const { window } = new JSDOM(`
    <button id="elsewhere"></button>
    <div id="wrap"><input id="field"><button id="found"></button></div>
    <div id="shared-image-lightbox-overlay"><button id="picture"></button></div>
    <div class="toast-stack"><button id="undo"></button></div>
`, { runScripts: 'outside-only' });
const { document } = window;
window.eval(`${fs.readFileSync(path.resolve(__dirname, '../src/shared/utils/Utils.js'), 'utf8')}\nwindow.Utils = Utils;`);
const at = id => document.getElementById(id);

let closed = 0;
window.Utils.closeOnLeave(at('wrap'), () => { closed += 1; });
const closes = (message, times, act) => {
    closed = 0;
    act();
    assert.equal(closed, times, message);
};
const press = id => at(id).dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
const type = key => at('field').dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));

at('field').focus();
closes('a press inside keeps it', 0, () => { press('field'); press('found'); });
closes('typing keeps it', 0, () => type('a'));
closes('Tab to a found film keeps it', 0, () => at('found').focus());
for (const id of ['picture', 'undo']) {
    closes('what lies over the page is not a way out', 0, () => { press(id); at(id).focus(); });
    at('field').focus();
}
closes('another window is not a way out', 0, () => at('field').blur());
at('field').focus();
closes('Tab out of it closes it', 1, () => at('elsewhere').focus());
closes('a press elsewhere closes it', 1, () => press('elsewhere'));
at('field').focus();
closes('Esc closes it', 1, () => type('Escape'));

const addWindow = () => {
    document.body.insertAdjacentHTML('beforeend', `<div class="modal-overlay"><section><h2 id="title"></h2>
        <svg><linearGradient id="shine"></linearGradient></svg></section></div>`);
    return document.body.lastElementChild;
};
(async () => {
    const still = addWindow();
    window.Utils.removeAfterExit(still);
    assert.equal(still.isConnected, false, 'without a motion the window is off the page at once');

    const moving = addWindow();
    let ended;
    moving.getAnimations = () => [{ finished: new Promise(resolve => { ended = resolve; }) }, { finished: Promise.reject(new Error('cancelled')) }];
    window.Utils.removeAfterExit(moving);
    assert.ok(moving.isConnected && moving.hidden && moving.firstElementChild.inert, 'the leaving window is closed for the code and the keyboard');
    assert.equal(at('title'), null, 'its IDs are free for the next window');
    assert.ok(at('shine'), 'a drawing keeps the IDs it refers to');
    ended();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(moving.isConnected, false, 'its motion over, the window is off the page');

    const button = at('elsewhere');
    let runs = 0;
    let settle;
    const work = () => { runs += 1; return new Promise((resolve, reject) => { settle = { resolve, reject }; }); };
    const state = () => [button.disabled, button.classList.contains('btn--pending'), button.getAttribute('aria-busy')];
    button.focus();
    const first = window.Utils.whilePending(button, work);
    assert.deepEqual(state(), [true, true, 'true'], 'the press is answered before the action is');
    assert.equal(await window.Utils.whilePending(button, work), undefined);
    assert.equal(runs, 1, 'a second press meanwhile starts nothing');
    button.blur(); // Chrome takes the focus from a disabled button
    settle.resolve('done');
    assert.equal(await first, 'done');
    assert.deepEqual(state(), [false, false, null]);
    assert.equal(document.activeElement, button, 'the keyboard is where it was');

    const second = window.Utils.whilePending(button, work);
    at('field').focus();
    settle.reject(new Error('offline'));
    await assert.rejects(second, /offline/);
    assert.deepEqual(state(), [false, false, null], 'a failure frees the button too');
    assert.equal(document.activeElement, at('field'), 'a focus that moved on stays there');
    console.log('closeOnLeave: ok');
})();
