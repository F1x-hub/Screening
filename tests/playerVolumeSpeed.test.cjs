const assert = require('node:assert/strict');
const { test } = require('node:test');
const { boot, VOLUME_KEY } = require('./helpers/playerFrame.cjs');

test('saved volume, mute/unmute and clamped pointer range use actual player controls', t => {
    const h = boot(t, '0.35');
    assert.equal(h.video.volume, .35); assert.equal(h.video.muted, false);
    assert.equal(h.fill.style.width, '35%');
    const button = h.volume.querySelector('button');
    button.click();
    assert.equal(h.video.volume, 0); assert.equal(h.video.muted, true);
    assert.equal(h.w.localStorage.getItem(VOLUME_KEY), '0.35', 'a mute is not a volume to keep');
    assert.equal(h.fill.style.width, '0%');
    button.click();
    assert.equal(h.video.volume, .35); assert.equal(h.video.muted, false);
    assert.equal(h.w.localStorage.getItem(VOLUME_KEY), '0.35');
    h.mouse(h.track, 'mousedown', 60);
    assert.equal(h.video.volume, .5); assert.equal(h.fill.style.width, '50%');
    h.mouse(h.w.document, 'mousemove', 180);
    assert.equal(h.video.volume, 1); assert.equal(h.video.muted, false);
    h.mouse(h.w.document, 'mousemove', -30);
    assert.equal(h.video.volume, 0); assert.equal(h.video.muted, true);
    h.mouse(h.w.document, 'mouseup', -30);
    h.mouse(h.w.document, 'mousemove', 100);
    assert.equal(h.video.volume, 0, 'mouseup ends volume dragging');
    assert.equal(h.w.localStorage.getItem(VOLUME_KEY), '0.35', 'slid down to 0: the volume before the slide is kept');
    button.click();
    assert.equal(h.video.volume, .35, 'and comes back with the sound'); assert.equal(h.video.muted, false);
});

test('a zero kept by an earlier version, malformed and out-of-range values leave the media default', t => {
    for (const saved of ['0', 'not-a-number', '-0.5', '1.5']) {
        const h = boot(t, saved);
        assert.equal(h.video.volume, 1, saved);
        assert.equal(h.video.muted, false, saved);
    }
});

test('every source plays at the volume and speed the page keeps, and tells it what the viewer changes', t => {
    const h = boot(t, '0.9', { inPage: true });
    assert.equal(h.video.volume, .9, 'alone the frame has what its own site keeps');
    h.say({ type: 'PLAYER_LEVELS', volume: .4, muted: false, rate: 1.5 });
    assert.equal(h.video.volume, .4); assert.equal(h.video.playbackRate, 1.5);
    assert.deepEqual(h.levels(), [], 'what the page said is not told back');
    h.video.dispatchEvent(new h.w.Event('loadstart'));
    h.video.playbackRate = 1; h.video.dispatchEvent(new h.w.Event('ratechange'));
    assert.equal(h.video.playbackRate, 1.5, 'a new stream plays at the same speed');

    h.press('>');
    assert.equal(h.video.playbackRate, 1.75);
    assert.deepEqual(h.levels().at(-1), { type: 'PLAYER_LEVELS_SET', rate: 1.75 });
    assert.equal(h.badge(), 'Скорость 1,75×', 'the key answers on the picture');
    h.press('m');
    assert.equal(h.video.muted, true);
    assert.deepEqual(h.levels().at(-1), { type: 'PLAYER_LEVELS_SET', volume: .4, muted: true });
    assert.equal(h.badge(), 'Звук выключен');

    // The next episode in a frame of its own: the page's word, with the mute, is all it has.
    const next = boot(t, undefined, { inPage: true });
    next.say({ type: 'PLAYER_LEVELS', volume: .4, muted: true, rate: 1.75 });
    assert.equal(next.video.muted, true); assert.equal(next.video.playbackRate, 1.75);
    next.press('m');
    assert.equal(next.video.volume, .4, 'the sound comes back as loud as it was'); assert.equal(next.video.muted, false);
});

test('a mute whose volumechange was lost while the next episode loaded is undone when it plays', t => {
    const h = boot(t, undefined, { inPage: true });
    h.say({ type: 'PLAYER_LEVELS', volume: .15, muted: false, rate: 1 });
    // VidLink: muted and at full volume just before load(), which drops the queued volumechange.
    const state = { muted: true, volume: 1 };
    for (const key of ['muted', 'volume']) {
        Object.defineProperty(h.video, key, { configurable: true, get: () => state[key], set: value => { state[key] = value; } });
    }
    Object.defineProperty(h.video, 'paused', { configurable: true, get: () => false });
    h.video.dispatchEvent(new h.w.Event('playing'));
    assert.deepEqual(state, { muted: false, volume: .15 });
    assert.equal(h.fill.style.width, '15%');
    // The viewer's own mute is put back the same way.
    h.press('m');
    Object.assign(state, { muted: false, volume: 1 });
    h.video.dispatchEvent(new h.w.Event('playing'));
    assert.deepEqual(state, { muted: true, volume: 0 });
});

test('the picture says how far the keys went, one run of presses as one sum', t => {
    const h = boot(t);
    Object.defineProperty(h.video, 'duration', { value: 6000 });
    h.video.currentTime = 100;
    const shown = () => [...h.w.document.querySelectorAll('.player-badge.is-shown')].map(badge => badge.textContent);
    h.press('ArrowRight');
    assert.deepEqual(shown(), ['+5 с'], 'an arrow is 5 seconds, not 10');
    h.press('ArrowRight'); h.press('l');
    assert.deepEqual(shown(), ['+20 с']); assert.equal(h.video.currentTime, 120);
    h.press('ArrowLeft');
    assert.deepEqual(shown(), ['−5 с'], 'the other way is a new run');
});

test('a page without a volume of its own takes the one the source kept', t => {
    const h = boot(t, '0.3', { inPage: true });
    h.say({ type: 'PLAYER_LEVELS', volume: null, muted: false, rate: 1 });
    assert.equal(h.video.volume, .3);
    assert.deepEqual(h.levels(), [{ type: 'PLAYER_LEVELS_SET', volume: .3, muted: false }]);
    h.say({ type: 'PLAYER_LEVELS', volume: .3, muted: false, rate: 1 });
    assert.equal(h.levels().length, 1);
    const fresh = boot(t, undefined, { inPage: true });
    fresh.say({ type: 'PLAYER_LEVELS', volume: null, muted: false, rate: 1 });
    assert.equal(fresh.video.volume, 1);
    assert.deepEqual(fresh.levels(), [], 'nothing kept anywhere: nothing to tell');
});

test('«Ровная громкость» is one choice for every source', t => {
    const KEY = 'movieExtension_nightAudio';
    const levels = { type: 'PLAYER_LEVELS', volume: .5, muted: false, rate: 1 };
    const h = boot(t, undefined, { inPage: true });
    h.say({ ...levels, evenVolume: true });
    assert.equal(h.w.localStorage.getItem(KEY), '1', 'a source takes the choice made at another');
    assert.deepEqual(h.levels(), [], 'what the page said is not told back');
    h.say({ ...levels, evenVolume: false });
    assert.equal(h.w.localStorage.getItem(KEY), '0');
    h.say({ ...levels, evenVolume: null });
    assert.deepEqual(h.levels(), [], 'switched off is nothing to tell a page without a choice');
});

test('a watch room plays at one speed: neither the kept one, nor the keys, nor the menu change it', t => {
    const h = boot(t, undefined, { inPage: true });
    const sections = () => {
        const gear = h.w.document.querySelector('.player-settings-button');
        gear.click();
        const labels = [...h.w.document.querySelectorAll('.player-settings-menu__item .player-settings-menu__label')].map(label => label.textContent);
        gear.click();
        return labels;
    };
    h.say({ type: 'PLAYER_LEVELS', volume: .5, muted: false, rate: 1.5 });
    assert.ok(sections().includes('Скорость'));
    h.say({ type: 'PLAYER_LEVELS', volume: .5, muted: false, rate: 1.5, rateLocked: true });
    assert.equal(h.video.playbackRate, 1);
    h.press('>');
    assert.equal(h.video.playbackRate, 1); assert.deepEqual(h.levels(), []);
    assert.equal(sections().includes('Скорость'), false);
    h.say({ type: 'PLAYER_LEVELS', volume: .5, muted: false, rate: 1.5, rateLocked: false });
    assert.equal(h.video.playbackRate, 1.5, 'the title has its speed again after the room');
});

test('speed menu invokes actual playbackRate handlers and updates selected state', t => {
    const h = boot(t);
    const speedItem = [...h.w.document.querySelectorAll('.player-settings-menu__item')]
        .find(item => item.querySelector('.player-settings-menu__label')?.textContent === 'Скорость');
    assert.ok(speedItem); speedItem.click();
    const options = () => [...h.w.document.querySelectorAll('.player-settings-menu__option')];
    assert.deepEqual(options().map(option => option.querySelector('.player-settings-menu__option-label').textContent),
        ['0,5×', '0,75×', '1×', '1,25×', '1,5×', '1,75×', '2×']);
    options().find(option => option.textContent.trim() === '1,5×').click();
    assert.equal(h.video.playbackRate, 1.5);
    assert.equal(options().find(option => option.getAttribute('aria-checked') === 'true').textContent.trim(), '1,5×');
    options().find(option => option.textContent.trim() === '0,5×').click();
    assert.equal(h.video.playbackRate, .5);
    assert.equal(h.w.localStorage.getItem(VOLUME_KEY), null, 'speed selection does not change the volume preference');
});

test('wrapper teardown removes document drag handlers; rebuilt controls restore persisted volume', t => {
    const h = boot(t, '.4');
    h.mouse(h.track, 'mousedown', 80);
    assert.equal(h.video.volume, .75);
    h.api.teardownActiveWrapper();
    h.mouse(h.w.document, 'mousemove', 100);
    assert.equal(h.video.volume, .75, 'disposed wrapper no longer responds to document dragging');
    const fresh = boot(t, h.w.localStorage.getItem(VOLUME_KEY));
    assert.equal(fresh.video.volume, .75);
    fresh.mouse(fresh.track, 'mousedown', 40);
    assert.equal(fresh.video.volume, .25, 'new wrapper has a functioning single drag path');
    assert.equal(h.video.volume, .75, 'new wrapper actions leave the disposed video untouched');
});

test('existing wrapper rebind preserves rate and volume on a replacement episode video', t => {
    const h = boot(t, '.4');
    const speedItem = [...h.w.document.querySelectorAll('.player-settings-menu__item')]
        .find(item => item.querySelector('.player-settings-menu__label')?.textContent === 'Скорость');
    speedItem.click();
    [...h.w.document.querySelectorAll('.player-settings-menu__option')]
        .find(option => option.textContent.trim() === '1,5×').click();
    const replacement = h.w.document.createElement('video');
    replacement.src = 'https://fixture.test/episode-two.mp4';
    h.w.document.getElementById('videoContainer').append(replacement);
    h.api.replacePlayerForTest();
    assert.equal(h.w.document.querySelectorAll('.native-player-wrapper').length, 1);
    assert.ok(replacement.closest('.native-player-wrapper'));
    assert.equal(replacement.playbackRate, 1.5);
    assert.equal(replacement.volume, .4);
    assert.equal(h.video.isConnected, false);
    h.mouse(h.track, 'mousedown', 40);
    assert.equal(replacement.volume, .25, 'existing controls target the replacement media');
    assert.equal(h.video.volume, .4, 'detached media does not receive new control changes');
});
