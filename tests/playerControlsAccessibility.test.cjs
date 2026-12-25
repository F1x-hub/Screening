const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM, VirtualConsole } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '../content-scripts/player-cleaner.js'), 'utf8');
function harness() {
    const dom = new JSDOM('<div id="root"><video></video><div id="slider"></div><input><div contenteditable="true"><span id="edit"></span></div><div class="player-settings-menu"><button>A</button><button>B</button></div><button id="control" type="button">Volume</button></div>', { url: 'https://fixture.test/', runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
    const { window } = dom;
    window.chrome = { runtime: { id: 'test', getURL: () => 'data:text/javascript,' } };
    window.ResizeObserver = class { observe() {} disconnect() {} };
    const actions = {};
    Object.defineProperty(window.navigator, 'mediaSession', { value: { setActionHandler: (name, handler) => { actions[name] = handler; } } });
    window.MediaMetadata = class { constructor(value) { Object.assign(this, value); } };
    window.eval(fs.readFileSync(path.join(__dirname, '../src/shared/services/player/PlayerMediaControls.js'), 'utf8'));
    window.eval(fs.readFileSync(path.join(__dirname, '../src/shared/services/player/PlayerGhostPreview.js'), 'utf8'));
    window.eval(source);
    const hooks = window.MovieExtension_PlayerCleaner._test;
    const scope = hooks.createListenerScope();
    const video = window.document.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 120 }); video.currentTime = 40;
    let plays = 0;
    const rates = [];
    video.play = () => { plays++; return Promise.resolve(); }; video.pause = () => {};
    hooks.bindPlayerAccessibility({ container: window.document.getElementById('root'), getVideo: () => video, scope, slider: window.document.getElementById('slider'), changeRate: direction => rates.push(direction) });
    const key = (value, target = window.document.body) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
    return { dom, window, video, scope, key, actions, rates, plays: () => plays };
}
test('one shortcut authority uses exact deltas and respects editable/menu focus', () => {
    const h = harness();
    h.key('ArrowRight'); assert.equal(h.video.currentTime, 45);
    h.key('j'); assert.equal(h.video.currentTime, 35);
    for (const selector of ['input', '#edit', '.player-settings-menu button']) h.key('l', h.window.document.querySelector(selector));
    assert.equal(h.video.currentTime, 35);
    h.key('k'); assert.equal(h.plays(), 1);
    h.key('m'); assert.equal(h.video.muted, true);
    h.key('>'); h.key('<'); assert.deepEqual(h.rates, [1, -1]);
    h.scope.dispose(); h.key('l'); assert.equal(h.video.currentTime, 35);
    h.dom.window.close();
});
test('a mouse-focused player button does not swallow Space or the arrows', () => {
    const h = harness();
    const control = h.window.document.getElementById('control');
    control.focus();
    h.key('ArrowRight', control); assert.equal(h.video.currentTime, 45, 'arrows seek while a control has focus');
    h.key('ArrowLeft', control); assert.equal(h.video.currentTime, 40);
    // A mouse click (detail > 0) hands focus back, so Space reaches play/pause.
    control.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, detail: 1 }));
    assert.notEqual(h.window.document.activeElement, control, 'mouse click releases focus');
    h.key(' ', h.window.document.activeElement); assert.equal(h.plays(), 1, 'Space toggles playback after clicking a control');
    // A provider player's own Space handler must not toggle the same video again.
    let providerToggles = 0;
    h.window.document.addEventListener('keydown', event => { if (event.key === ' ') providerToggles++; });
    h.window.document.addEventListener('keyup', event => { if (event.key === ' ') providerToggles++; });
    h.key(' ');
    h.window.document.body.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }));
    assert.equal(h.plays(), 2);
    assert.equal(providerToggles, 0, 'provider handlers never see player shortcuts');
    h.scope.dispose();
    h.dom.window.close();
});
test('slider supports keyboard bounds and ARIA time text; menu uses arrows', () => {
    const h = harness(); const slider = h.window.document.getElementById('slider');
    assert.equal(slider.getAttribute('role'), 'slider');
    h.key('End', slider); assert.equal(h.video.currentTime, 120);
    h.key('PageDown', slider); assert.equal(h.video.currentTime, 60);
    assert.equal(slider.getAttribute('aria-valuetext'), '1:00 / 2:00');
    h.key('Home', slider); assert.equal(h.video.currentTime, 0);
    const buttons = h.window.document.querySelectorAll('.player-settings-menu button');
    buttons[0].focus(); h.key('ArrowDown', buttons[0]); assert.equal(h.window.document.activeElement, buttons[1]);
    h.scope.dispose(); h.dom.window.close();
});
test('Media Session addresses primary video and tears down owned handlers', () => {
    const h = harness();
    h.actions.play(); assert.equal(h.plays(), 1);
    h.actions.seekto({ seekTime: 999 }); assert.equal(h.video.currentTime, 120);
    assert.equal(h.window.navigator.mediaSession.metadata.title, 'MovieList');
    h.scope.dispose();
    for (const handler of Object.values(h.actions)) assert.equal(handler, null);
    h.dom.window.close();
});
test('arrow keys keep changing the volume through the volume controller, not just once', () => {
    const h = harness();
    h.scope.dispose();
    const scope = h.window.MovieExtension_PlayerCleaner._test.createListenerScope();
    const storage = new Map();
    const controller = new h.window.PlayerMediaControls.PlayerVolumeController({
        getVideo: () => h.video,
        storage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
    });
    // The real player re-applies the intended volume on every volumechange.
    h.video.addEventListener('volumechange', event => controller.enforce(h.video, event));
    h.video.volume = 1; controller.set(1, false);
    h.window.MovieExtension_PlayerCleaner._test.bindPlayerAccessibility({
        container: h.window.document.getElementById('root'), getVideo: () => h.video, scope,
        setVolume: (value, muted) => controller.set(value, muted), toggleMute: () => controller.toggle()
    });
    for (let i = 0; i < 6; i += 1) h.key('ArrowDown');
    assert.equal(h.video.volume, 0.7, 'six presses down from 100 %');
    for (let i = 0; i < 4; i += 1) h.key('ArrowUp');
    assert.equal(h.video.volume, 0.9, 'four presses back up');
    assert.equal(storage.get('movieExtension_videoVolume'), '0.9', 'remembered like the slider');
    h.key('m'); assert.equal(h.video.muted, true);
    h.key('m'); assert.equal(h.video.muted, false);
    assert.equal(h.video.volume, 0.9, 'unmute restores the previous level');
    scope.dispose();
    h.dom.window.close();
});
test('arrow keys start from the viewer\'s volume while a provider keeps the film muted', () => {
    const h = harness();
    h.scope.dispose();
    const scope = h.window.MovieExtension_PlayerCleaner._test.createListenerScope();
    const storage = new Map([['movieExtension_videoVolume', '0.2']]);
    const controller = new h.window.PlayerMediaControls.PlayerVolumeController({
        getVideo: () => h.video,
        storage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
    });
    h.video.addEventListener('volumechange', event => controller.enforce(h.video, event));
    controller.restore();
    h.video.muted = true; // Allplay without a click in its frame; the film is paused, so it stays muted.
    h.window.MovieExtension_PlayerCleaner._test.bindPlayerAccessibility({
        container: h.window.document.getElementById('root'), getVideo: () => h.video, scope,
        setVolume: (value, muted) => controller.set(value, muted), getVolume: () => controller.current(),
        toggleMute: () => controller.toggle()
    });
    h.key('ArrowDown');
    assert.equal(storage.get('movieExtension_videoVolume'), '0.15', 'one step below 20 %, not the provider\'s 0');
    assert.equal(h.video.muted, false);
    scope.dispose();
    h.dom.window.close();
});
