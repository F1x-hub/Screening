/**
 * The Allplay player's data-select menus, moved by the host's APPLY_PLAYBACK_SELECTION.
 * In the owner's Chrome on 2026-11-30 KinoGo's picker «4 сезон» → «3» opened S4E1: after a
 * season click Allplay rebuilds the episode menu and marks its first episode some time
 * later, which undid the episode pressed before it. The fixture provider does the same.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM, VirtualConsole } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const cleaner = read('content-scripts/player-cleaner.js');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function boot(t, { seasons = { 1: 13, 2: 10, 3: 8 }, season = 1, episode = 1, lateResetMs = 700 } = {}) {
    const dom = new JSDOM(`<div data-select="seasonType1"></div><div data-select="episodeType1"></div>
        <button class="allplay__controls__item allplay__control" type="button">play</button>
        <div id="videoContainer" class="video-container"><video src="https://fixture.test/episode.mp4"></video></div>`, {
        url: 'chrome-extension://fixture/src/pages/movie-details/movie-details.html',
        runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
    });
    const w = dom.window;
    const storage = new Map();
    Object.defineProperty(w, 'localStorage', { value: {
        getItem: key => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key)
    } });
    w.chrome = { runtime: { id: 'fixture', getURL: () => 'data:text/javascript,' } };
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.HTMLMediaElement.prototype.play = () => Promise.resolve();
    w.HTMLMediaElement.prototype.pause = () => {};
    w.HTMLMediaElement.prototype.load = () => {};
    w.PlayerLocale = { init: async () => true, t: (key, params, fallback) => fallback, localize() {}, subscribe: () => () => {} };
    for (const name of ['PlayerSettingsMenu', 'PlayerMediaControls', 'PlayerGhostPreview']) {
        w.eval(read(`src/shared/services/player/${name}.js`));
    }

    // The provider: its menus and the late drop to a new season's first episode.
    const state = { season, episode, episodeClicks: [], seasonClicks: [] };
    const timers = new Set();
    const later = (ms, fn) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };
    const renderSeasons = () => {
        w.document.querySelector('[data-select="seasonType1"]').innerHTML = Object.keys(seasons).map(Number)
            .map(n => `<div class="select__drop-item${n === state.season ? ' active' : ''}" data-id="${n}">Сезон ${n}</div>`).join('');
    };
    const renderEpisodes = () => {
        // Allplay builds a new menu element for every season.
        const old = w.document.querySelector('[data-select="episodeType1"]');
        const menu = w.document.createElement('div');
        menu.setAttribute('data-select', 'episodeType1');
        menu.innerHTML = Array.from({ length: seasons[state.season] }, (_, i) => i + 1)
            .map(n => `<div class="select__drop-item${n === state.episode ? ' active' : ''}" data-id="${n}">Серия ${n}</div>`).join('');
        old.replaceWith(menu);
    };
    renderSeasons();
    renderEpisodes();
    w.document.addEventListener('click', event => {
        const item = event.target.closest?.('.select__drop-item');
        if (!item) return;
        const number = Number(item.getAttribute('data-id'));
        if (item.closest('[data-select="seasonType1"]')) {
            state.seasonClicks.push(number);
            state.season = number;
            renderSeasons();
            later(200, () => { state.episode = 1; renderEpisodes(); });
            if (lateResetMs) later(lateResetMs, () => { state.episode = 1; renderEpisodes(); });
        } else if (item.closest('[data-select="episodeType1"]')) {
            state.episodeClicks.push(number);
            state.episode = number;
            renderEpisodes();
        }
    });

    const video = w.document.querySelector('video');
    const media = { readyState: 0, duration: NaN, currentTime: 0, paused: true };
    for (const key of Object.keys(media)) {
        Object.defineProperty(video, key, { configurable: true, get: () => media[key], set: value => { media[key] = value; } });
    }
    w.eval(cleaner);
    const posted = [];
    w.postMessage = data => posted.push(data);
    const fromHost = data => w.dispatchEvent(new w.MessageEvent('message', { data, source: w, origin: w.location.origin }));
    const api = w.MovieExtension_PlayerCleaner._test;
    api.replacePlayerForTest();
    t.after(() => { timers.forEach(clearTimeout); api.teardownActiveWrapper(); w.close(); });
    const load = () => {
        Object.assign(media, { readyState: 1, duration: 2600, currentTime: 0 });
        video.dispatchEvent(new w.Event('loadedmetadata'));
    };
    // jsdom gives an extension page the origin "null", so the frame's answer has no
    // reply target here; what the provider shows is checked instead.
    const until = async (predicate, timeoutMs = 9000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            if (predicate()) return true;
            await sleep(50);
        }
        return false;
    };
    const layouts = () => posted.filter(message => message.type === 'PROVIDER_EPISODE_LAYOUT');
    const apply = (requestId, seasonNumber, episodeNumber) => fromHost({
        type: 'APPLY_PLAYBACK_SELECTION', requestId, providerId: 'kinogo', seasonNumber, episodeNumber
    });
    return { w, state, posted, fromHost, load, apply, until, layouts };
}

test('an episode in another season is applied after the new menu settles, and only reported once it holds', async t => {
    const h = boot(t);
    h.fromHost({ type: 'SET_CANONICAL_PICKER_MODE', enabled: true, providerId: 'kinogo', seasonNumber: 1, episodeNumber: 1, selectionVersion: 1 });
    h.apply('r1', 2, 3);
    // The layout is sent once the frame has applied the request.
    assert.equal(await h.until(() => h.layouts().some(layout => layout.seasonNumber === 2)), true, 'the request is applied');
    // The late drop to episode 1 came after the episode was first pressed.
    await sleep(900);
    assert.deepEqual([h.state.season, h.state.episode], [2, 3], 'the provider is left on S2E3, not on its first episode');
    assert.ok(h.state.episodeClicks.every(number => number === 3), 'only the requested episode is pressed');
    const layout = h.layouts().at(-1);
    assert.deepEqual(layout && { seasons: [...layout.seasons], seasonNumber: layout.seasonNumber, episodeCount: layout.episodeCount },
        { seasons: [1, 2, 3], seasonNumber: 2, episodeCount: 10 }, 'the host learns the provider\'s own seasons');
});

test('the episode already open is confirmed without pressing it again', async t => {
    const h = boot(t, { season: 1, episode: 4 });
    h.apply('r1', 1, 4);
    await sleep(1500);
    assert.deepEqual(h.state.episodeClicks, [], 'pressing it would restart its stream');
    assert.deepEqual(h.state.seasonClicks, []);
});

test('an episode the provider does not have is refused, not replaced by another', async t => {
    const h = boot(t, { seasons: { 1: 24, 2: 23, 3: 12 }, season: 1, episode: 24, lateResetMs: 0 });
    h.apply('r1', 1, 25);
    await sleep(4000);
    assert.deepEqual([h.state.season, h.state.episode], [1, 24]);
    assert.deepEqual(h.state.episodeClicks, [], 'no other episode is pressed in its place');
});

test('a load of another episode right after the host\'s one was applied puts the host\'s one back', async t => {
    const h = boot(t, { season: 1, episode: 1, lateResetMs: 0 });
    h.fromHost({ type: 'SET_CANONICAL_PICKER_MODE', enabled: true, providerId: 'kinogo', seasonNumber: 1, episodeNumber: 1, selectionVersion: 1 });
    h.apply('r1', 1, 2);
    assert.equal(await h.until(() => h.state.episode === 2), true);
    // Applied once the menu has held the episode for a moment.
    await sleep(1200);
    // The provider falls back to episode 1 by itself and loads it.
    h.state.episode = 1;
    h.w.document.querySelector('[data-select="episodeType1"] .select__drop-item.active')?.classList.remove('active');
    h.w.document.querySelector('[data-select="episodeType1"] .select__drop-item[data-id="1"]').classList.add('active');
    h.load();
    await sleep(1500);
    assert.equal(h.state.episode, 2, 'episode 1 must not play under episode 2\'s name');
    assert.deepEqual(h.posted.filter(message => message.type === 'EPISODE_CHANGED'), [], 'nor is it reported as the viewer\'s move');
});

test('a film served in parts opens on its first part, and its arrows move between the parts', async t => {
    const h = boot(t, { seasons: { 1: 2 }, season: 1, episode: 2, lateResetMs: 0 });
    h.fromHost({ type: 'PLAYER_EPISODE_NAVIGATION_STATE', enabled: false, hasPrevious: false, hasNext: false, film: true });
    h.load();
    await sleep(1200);
    assert.equal(h.state.episode, 1, '«Москва слезам не верит» opened on its second part');
    const [previous, next] = ['previous', 'next'].map(action => h.w.document.querySelector(`[data-player-episode-action="${action}"]`));
    assert.notEqual(next.style.getPropertyValue('display'), 'none', 'the parts can be switched');
    assert.equal(previous.disabled, true);
    assert.equal(next.disabled, false);
    next.click();
    await sleep(1200);
    assert.equal(h.state.episode, 2);
    assert.deepEqual(h.posted.filter(message => message.type === 'PLAYER_EPISODE_NAVIGATE'), [], 'a film\'s parts are not the host\'s episodes');
});

test('a series the host owns keeps the host\'s arrows', async t => {
    const h = boot(t, { seasons: { 1: 2 }, season: 1, episode: 2, lateResetMs: 0 });
    h.fromHost({ type: 'PLAYER_EPISODE_NAVIGATION_STATE', enabled: false, hasPrevious: false, hasNext: false });
    h.load();
    await sleep(600);
    assert.equal(h.state.episode, 2, 'without the film mark nothing is moved');
    const next = h.w.document.querySelector('[data-player-episode-action="next"]');
    assert.equal(next.style.getPropertyValue('display'), 'none');
});
