// The panels over the picture: the settings and the list of keys. One is open at a time; the keys, a press beside it and
// the film page close it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/playerFrame.cjs');

const settle = () => new Promise(resolve => setImmediate(resolve));
/** The player of a film or of a series on the film page, told what the page knows about it. */
function inFilmPage(t, { series = true, picker = series } = {}) {
    const h = boot(t, undefined, { inPage: true });
    const doc = h.w.document;
    h.say({ type: 'PLAYER_EPISODE_NAVIGATION_STATE', enabled: series, hasPrevious: false, hasNext: series, picker, ...(series ? {} : { film: true }) });
    const key = (init, target = doc.body) => target.dispatchEvent(new h.w.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    return Object.assign(h, {
        doc, key,
        menu: doc.querySelector('.player-settings-menu'), gear: doc.querySelector('.player-settings-button'), keys: doc.querySelector('.player-shortcut-help'),
        open: () => (doc.querySelector('.player-shortcut-help').hidden ? '' : 'keys') + (doc.querySelector('.player-settings-menu').style.display === 'none' ? '' : 'settings'),
        rows: () => [...doc.querySelectorAll('.player-shortcut-help dl > div')].map(row => [[...row.querySelectorAll('kbd')].map(cap => cap.textContent).join(' '), row.querySelector('dd').textContent]),
        sent: type => h.told.filter(message => message.type === type)
    });
}

test('the list of keys opens by «?» in any layout and from the settings, and names what each key does', t => {
    const h = inFilmPage(t);
    assert.equal(h.open(), '');
    h.key({ key: ',', code: 'Slash', shiftKey: true });
    assert.equal(h.open(), 'keys', 'Shift and the key of «?» type a comma in the Russian layout');
    assert.deepEqual(h.rows().slice(0, 3), [['Пробел K', 'Пауза'], ['← →', 'Перемотка на 5 секунд'], ['J L', 'Перемотка на 10 секунд']]);
    h.key({ key: '?', code: 'Slash', shiftKey: true });
    assert.equal(h.open(), '', 'the same key closes it');

    h.gear.click();
    h.menu.querySelector('[data-action="keys"]').click();
    assert.equal(h.open(), 'keys', 'the list takes the place of the settings');
    h.gear.click();
    assert.equal(h.open(), 'settings', 'and the other way round');
    h.key({ key: '?', code: 'Slash', shiftKey: true });
    h.keys.querySelector('button').click();
    assert.equal(h.open(), '');
});

test('the Russian layout has no < and >: the keys work by their place', t => {
    const h = inFilmPage(t);
    h.key({ key: 'Ю', code: 'Period', shiftKey: true });
    assert.equal(h.video.playbackRate, 1.25);
    h.key({ key: 'Б', code: 'Comma', shiftKey: true });
    assert.equal(h.video.playbackRate, 1);
    h.key({ key: 'ь', code: 'KeyM' });
    assert.equal(h.video.muted, true);
});

test('the list names only the keys that do something in what plays now', async t => {
    const names = h => { h.key({ key: '?' }); const rows = h.rows(); h.key({ key: '?' }); return rows; };
    const series = inFilmPage(t);
    const all = names(series).map(([cap]) => cap);
    assert.deepEqual(all.slice(-3), ['N', 'E', '?']);
    series.say({ type: 'PLAYER_LEVELS', volume: 1, muted: false, rate: 1, rateLocked: true });
    assert.equal(names(series).some(([cap]) => cap === '< >'), false, 'a watch room plays at one speed');

    const film = inFilmPage(t, { series: false });
    assert.equal(names(film).some(([cap]) => ['N', 'E'].includes(cap)), false, 'a film has no episodes');

    const live = inFilmPage(t);
    live.say({ type: 'BROADCAST_STATE', startMs: Date.now() - 60000, admin: false });
    await settle();
    const caps = names(live).map(([cap]) => cap);
    assert.equal(caps.some(cap => ['Пробел K', '← →', 'J L', 'N', 'E'].includes(cap)), false, 'a viewer of a broadcast neither pauses nor seeks');
    assert.equal(caps.includes('M'), true);
});

test('a press beside an open panel closes it and leaves the film alone; the next press pauses', t => {
    const h = inFilmPage(t);
    let paused = false;
    Object.defineProperty(h.video, 'paused', { get: () => paused });
    h.video.pause = () => { paused = true; };
    const press = target => {
        target.dispatchEvent(new h.w.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
        target.dispatchEvent(new h.w.MouseEvent('click', { bubbles: true, button: 0, detail: 1 }));
    };
    h.gear.click();
    press(h.menu.querySelector('.player-settings-menu__item'));
    assert.equal(h.open(), 'settings', 'a press inside is a choice');
    press(h.video);
    assert.deepEqual([h.open(), paused], ['', false]);
    h.key({ key: '?' });
    press(h.video);
    assert.deepEqual([h.open(), paused], ['', false]);
    press(h.video);
    assert.equal(paused, true);
});

test('Escape and the film page close the panel; with none open Escape belongs to the page', t => {
    const h = inFilmPage(t);
    h.gear.click();
    h.say({ type: 'PLAYER_MENU_CLOSE' });
    assert.equal(h.open(), '');
    h.key({ key: '?' });
    h.key({ key: 'Escape' });
    assert.equal(h.open(), '');
    assert.equal(h.sent('PLAYER_ESCAPE').length, 0);
    h.key({ key: 'Escape' });
    assert.equal(h.sent('PLAYER_ESCAPE').length, 1, 'the page never hears the keys of a source\'s frame');

    h.gear.click();
    h.key({ key: 'e' }, h.gear);
    assert.equal(h.open(), '', 'the list of episodes takes the place of the settings');
    assert.equal(h.sent('PLAYER_EPISODE_PICKER_TOGGLE').length, 1);
});

test('Escape gives the focus back only to a gear reached by Tab: Space must go on pausing after a mouse', t => {
    const h = inFilmPage(t);
    const matches = h.gear.matches.bind(h.gear);
    let byTab = false;
    h.gear.matches = selector => (selector === ':focus-visible' ? byTab : matches(selector));
    const back = () => { h.gear.click(); h.key({ key: 'Escape' }, h.doc.activeElement); return h.doc.activeElement; };
    h.gear.focus();
    assert.notEqual(back(), h.gear);
    byTab = true;
    assert.equal(back(), h.gear);
});

test('a key that cannot do its work says so', t => {
    const h = inFilmPage(t);
    h.press('c');
    assert.equal(h.badge(), 'Субтитры недоступны');
    const film = inFilmPage(t, { series: false });
    film.press('n');
    assert.equal(film.badge(), undefined, 'a film has no next episode to speak of');
});

test('redraws leave the focus in the settings menu, and Escape closes the menu before the page hears it', t => {
    const h = boot(t);
    const doc = h.w.document;
    const menu = doc.querySelector('.player-settings-menu');
    const gear = doc.querySelector('.player-settings-button');
    let heard = 0;
    doc.addEventListener('keydown', event => { if (event.key === 'Escape') heard += 1; });
    const escape = node => node.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const checked = () => menu.querySelector('.player-settings-menu__option[aria-checked="true"]');

    gear.click();
    menu.querySelector('[data-section="speed"]').click();
    const faster = [...menu.querySelectorAll('.player-settings-menu__option')].find(option => option.textContent.trim() === '1,5×');
    faster.focus(); faster.click();
    assert.equal(checked().textContent.trim(), '1,5×');
    assert.equal(doc.activeElement, checked(), 'a choice redraws its list');
    h.video.dispatchEvent(new h.w.Event('extension-player-tracks-ready'));
    assert.equal(doc.activeElement, checked(), 'a new stream redraws the whole menu');
    menu.querySelector('.is-current').focus();
    h.video.dispatchEvent(new h.w.Event('extension-player-tracks-ready'));
    assert.equal(doc.activeElement, menu.querySelector('.is-current'), 'the column of sections too');
    escape(doc.activeElement);
    assert.equal(menu.style.display, 'none');
    assert.equal(heard, 0);

    gear.click();
    doc.activeElement.blur();
    escape(doc.body);
    assert.equal(menu.style.display, 'none', 'and with the focus outside the menu');
    assert.equal(heard, 0);
    escape(doc.body);
    assert.equal(heard, 1, 'with the menu closed the key belongs to the page');

    gear.click();
    escape(doc.body.appendChild(doc.createElement('dialog')));
    assert.equal(heard, 2, 'a dialog above the player keeps its own Escape');
    assert.equal(menu.style.display, 'grid');
});

test('the page hears that the settings are open: it gives a small picture their room', async t => {
    const h = boot(t, undefined, { inPage: true });
    const gear = h.w.document.querySelector('.player-settings-button');
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const open = () => h.told.findLast(message => message.type === 'PLAYER_CONTROLS_VISIBILITY').menu;
    assert.equal(open(), false);
    gear.click(); await settle();
    assert.equal(open(), true);
    h.press('Escape'); await settle();
    assert.equal(open(), false, 'whichever way they close');
});
