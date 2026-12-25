'use strict';
// The player (content-scripts/player-cleaner.js) over a video in a jsdom page, alone or inside a frame of the film page.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
const source = read('content-scripts/player-cleaner.js');
const VOLUME_KEY = 'movieExtension_videoVolume';
/** `inPage`: the player sits in a frame of the film page, which hears it (`told`) and speaks to it (`say`). */
function boot(t, saved, { inPage = false } = {}) {
    const dom = new JSDOM('<div id="videoContainer"><video src="https://fixture.test/movie.mp4"></video></div>', {
        url: 'https://fixture.test/', runScripts: 'outside-only', pretendToBeVisual: true,
        virtualConsole: new VirtualConsole()
    });
    const w = dom.window;
    const told = [];
    const page = { postMessage: data => told.push(data) };
    if (inPage) Object.defineProperty(w, 'parent', { value: page });
    w.chrome = { runtime: { id: 'test', getURL: () => 'data:text/javascript,' } };
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.HTMLMediaElement.prototype.play = () => Promise.resolve();
    w.HTMLMediaElement.prototype.pause = () => {};
    w.HTMLMediaElement.prototype.load = () => {};
    if (saved !== undefined) w.localStorage.setItem(VOLUME_KEY, saved);
    w.eval(read('src/shared/services/player/PlayerSettingsMenu.js'));
    w.eval(read('src/shared/services/player/PlayerMediaControls.js'));
    w.eval(read('src/shared/services/player/PlayerGhostPreview.js'));
    w.eval(source);
    const api = w.MovieExtension_PlayerCleaner._test;
    api.replacePlayerForTest();
    t.after(() => { api.teardownActiveWrapper(); w.close(); });
    const video = w.document.querySelector('video');
    const volume = w.document.querySelector('.player-volume-control');
    const track = volume.querySelector('.player-volume-track');
    track.getBoundingClientRect = () => ({ left: 20, right: 100, width: 80, top: 0, bottom: 4, height: 4 });
    const mouse = (target, event, x) => target.dispatchEvent(new w.MouseEvent(event, { bubbles: true, clientX: x }));
    const say = data => w.dispatchEvent(new w.MessageEvent('message', { data, source: page, origin: 'chrome-extension://test' }));
    const levels = () => told.filter(message => message.type === 'PLAYER_LEVELS_SET').map(message => JSON.parse(JSON.stringify(message)));
    const press = key => w.document.body.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    return { w, api, video, volume, track, mouse, fill: track.firstElementChild, say, told, levels, press,
        badge: () => w.document.querySelector('.player-badge.is-shown')?.textContent };
}

module.exports = { boot, VOLUME_KEY };
