// Utils.showToast: a message with «Отменить» or an error is not wiped by the next one, waits while it is
// looked at, and gives the focus back.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'src/shared/utils/Utils.js'), 'utf8');

function open(markup = '') {
    const { window } = new JSDOM(`<!DOCTYPE html><body>${markup}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const { document } = window;
    const timers = [];
    window.setTimeout = (run, ms) => { timers.push({ run, ms }); return timers.length; };
    window.clearTimeout = id => { if (timers[id - 1]) timers[id - 1].run = null; };
    window.matchMedia = () => ({ matches: false });
    const shown = [];
    window.HTMLElement.prototype.togglePopover = function (force) { shown.push(force); };
    let isWatched = false;
    const matches = window.Element.prototype.matches;
    window.Element.prototype.matches = function (selector) {
        return selector === ':hover, :focus-within' ? isWatched : matches.call(this, selector);
    };
    window.eval(`${source}\nwindow.Utils = Utils;`);
    return {
        window, document, timers, shown,
        toast: (...args) => window.Utils.showToast(...args),
        texts: () => [...document.querySelectorAll('.utils-toast:not(.is-leaving) .utils-toast__text')].map(node => node.textContent),
        watch: value => { isWatched = value; },
        /** Runs the newest timer and returns how long it was. */
        next: () => { const { run, ms } = timers.pop(); run?.(); return ms; }
    };
}

const undo = { actionLabel: 'Отменить', onAction() {} };

// A confirmation gives way to the next message; one with a button and an error stay, three at most.
{
    const { document, toast, texts } = open();
    toast('Сохранено', 'success');
    toast('Скопировано', 'success');
    assert.deepEqual(texts(), ['Скопировано']);
    toast('Убрано из закладок', 'success', undefined, undo);
    toast('Сохранено', 'success');
    assert.deepEqual(texts(), ['Убрано из закладок', 'Сохранено'], 'the newest is below');
    toast('Нет соединения', 'error');
    toast('Добавлено', 'success', undefined, undo);
    toast('Готово', 'success');
    assert.deepEqual(texts(), ['Нет соединения', 'Добавлено', 'Готово']);
    assert.equal(document.querySelectorAll('.toast-stack').length, 1);
    assert.equal(document.querySelector('.utils-toast-error').getAttribute('role'), 'alert');
}

// Three seconds, more for a button and a long text; then the exit, and nothing is left of an empty stack.
{
    const { document, toast, texts, timers, next } = open();
    const { dismiss } = toast('Коротко');
    assert.equal(timers.at(-1).ms, 3000);
    assert.equal(next(), 3000);
    assert.deepEqual(texts(), []);
    assert.ok(document.querySelector('.utils-toast.is-leaving'));
    assert.equal(next(), 120);
    assert.equal(document.querySelector('.toast-stack'), null);
    dismiss();
    assert.equal(timers.length, 0, 'a toast that has left stays away');

    toast('Убрано', 'success', undefined, undo);
    assert.equal(timers.at(-1).ms, 6000);
    toast('Б'.repeat(100), 'error');
    assert.equal(timers.at(-1).ms, 7200);
    toast('Обновляем', 'info', 30000);
    assert.equal(timers.at(-1).ms, 30000);
}

// One on its way out leaves its place to the next at once; its exit cannot remove the new one.
{
    const { document, toast, texts, next, timers } = open();
    toast('Первое', 'success', undefined, undo).dismiss();
    const exit = timers.pop();
    toast('Второе', 'success', undefined, undo);
    assert.equal(document.querySelectorAll('.toast-stack > *').length, 1);
    exit.run();
    assert.deepEqual(texts(), ['Второе']);
    next();
    assert.deepEqual(texts(), []);
}

// Nobody loses «Отменить» while reaching for it: under the pointer, with the focus inside or in a hidden tab the toast waits.
{
    const { window, document, toast, texts, timers, next, watch } = open();
    toast('Убрано', 'success', undefined, undo);
    watch(true);
    next();
    assert.deepEqual([texts(), timers.at(-1).ms], [['Убрано'], 1000]);
    watch(false);
    let isHidden = true;
    Object.defineProperty(document, 'hidden', { get: () => isHidden });
    next();
    assert.deepEqual([texts(), timers.length], [['Убрано'], 0]);
    isHidden = false;
    document.dispatchEvent(new window.Event('visibilitychange'));
    assert.equal(timers.at(-1).ms, 6000, 'its whole time again');
    next();
    assert.deepEqual(texts(), []);
}

// The button acts once and gives the focus back to where it was.
{
    const { document, toast, texts } = open('<button id="heart"></button>');
    const heart = document.querySelector('#heart');
    const seen = [];
    heart.focus();
    toast('Убрано', 'success', undefined, { actionLabel: 'Отменить', onAction: () => seen.push(document.activeElement.id) });
    const button = document.querySelector('.utils-toast__action');
    button.focus();
    button.click();
    assert.deepEqual([seen, texts()], [['heart'], []]);
}

// In an open dialog the message is part of it, and shown over whatever has opened since the last one.
{
    const { document, toast, shown } = open('<dialog></dialog>');
    toast('На странице', 'error');
    assert.equal(document.querySelector('.toast-stack').parentNode, document.body);
    document.querySelector('dialog').setAttribute('open', '');
    toast('В окне', 'error');
    assert.equal(document.querySelector('.toast-stack').parentNode.localName, 'dialog');
    assert.equal(document.querySelectorAll('.utils-toast').length, 2);
    assert.deepEqual(shown, [false, true, false, true]);
}

console.log('toast: giving way, staying, waiting while watched, the focus and dialogs pass.');
