const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const clock = { ahead: 0 };
const context = { setTimeout, clearTimeout, Date: { now: () => Date.now() + clock.ahead } };
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../src/shared/services/player/PlayerMediaControls.js'), 'utf8'), context);
const { PlayerVolumeController, PlayerRateController, SavedVolume, SubtitleAppearance, Timeline } = context.PlayerMediaControls;
test('media stays controllable with blocked storage; replacement and disposal respect ownership', () => {
    let video = { volume: .4, muted: false };
    const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } };
    const control = new PlayerVolumeController({ getVideo: () => video, storage: blocked });
    control.restore(); assert.equal(video.volume, .4);
    control.set(.7); assert.equal(video.volume, .7);
    control.toggle(); assert.equal(video.muted, true);
    control.toggle(); assert.equal(video.volume, .7);
    const old = video; video = { volume: 1, muted: false };
    control.set(.2); assert.equal(video.volume, .2); assert.equal(old.volume, .7);
    control.destroy(); control.set(.8); assert.equal(video.volume, .2);
});
test('the viewer\'s speed outlives a new stream, a new element and a provider\'s own start, within reason', () => {
    let video = { playbackRate: 1, defaultPlaybackRate: 1 };
    let locked = false;
    const chosen = [];
    const control = new PlayerRateController({ getVideo: () => video, onChoice: rate => chosen.push(rate), isLocked: () => locked });
    assert.equal(control.set(Infinity), false); assert.equal(control.set(10), false);
    assert.equal(control.set(1.5), true);
    assert.deepEqual(video, { playbackRate: 1.5, defaultPlaybackRate: 1.5 }, 'a load puts an element back to its default speed');
    assert.deepEqual(chosen, [1.5]);
    // dash.js holds a stalled film at 0: neither the hold nor a press during it is undone.
    video.playbackRate = 0; control.enforce(video);
    assert.equal(video.playbackRate, 0);
    control.step(1);
    assert.equal(video.playbackRate, 0); assert.equal(control.current(), 1.75);
    video = { playbackRate: 1, defaultPlaybackRate: 1 };
    control.adopt(video);
    assert.equal(video.playbackRate, 1.75, 'the next episode');
    // A provider that insists on its own speed wins after six tries, not for ever.
    for (let press = 0; press < 6; press++) { video.playbackRate = 1; control.enforce(video); assert.equal(video.playbackRate, 1.75); }
    video.playbackRate = 1; control.enforce(video);
    assert.equal(video.playbackRate, 1);
    clock.ahead += 6000;
    control.enforce(video);
    assert.equal(video.playbackRate, 1.75);
    // The page's word is not the viewer's press; a shared clock is stronger than both.
    control.follow(1.25);
    assert.equal(video.playbackRate, 1.25); assert.deepEqual(chosen, [1.5, 1.75]);
    locked = true;
    control.adopt(video);
    assert.equal(video.playbackRate, 1); assert.equal(control.set(2), false);
    locked = false;
    control.adopt(video);
    assert.equal(video.playbackRate, 1.25);
    control.destroy(); control.follow(2);
    assert.equal(video.playbackRate, 1.25);
});
test('only a volume that can be heard is kept', () => {
    const kept = new Map();
    const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
    for (const value of [0, -1, 1.2, NaN, undefined]) SavedVolume.write(storage, value);
    assert.equal(kept.size, 0);
    SavedVolume.write(storage, .3);
    assert.equal(SavedVolume.read(storage), .3);
    kept.set(SavedVolume.key, '0');
    assert.equal(SavedVolume.read(storage), null, 'an earlier version kept a mute as 0');
    assert.equal(SavedVolume.read({ getItem() { throw Error('blocked'); } }), null);
});
/** A media element whose `muted`/`volume` writes fire volumechange, like the real one. */
function media(controlRef, { paused = true } = {}) {
    const listeners = new Map();
    const state = { volume: 1, muted: false, paused, plays: 0 };
    const video = {
        addEventListener(type, handler, options) {
            const list = listeners.get(type) || [];
            list.push({ handler, once: options?.once });
            listeners.set(type, list);
        },
        removeEventListener(type, handler) {
            listeners.set(type, (listeners.get(type) || []).filter(item => item.handler !== handler));
        },
        emit(type) {
            const list = listeners.get(type) || [];
            listeners.set(type, list.filter(item => !item.once));
            list.forEach(item => item.handler({ type, stopImmediatePropagation() {} }));
        },
        play() { state.plays += 1; state.paused = false; return Promise.resolve(); },
        get paused() { return state.paused; },
        get volume() { return state.volume; },
        set volume(value) { state.volume = value; controlRef.current?.enforce(video); },
        get muted() { return state.muted; },
        set muted(value) { const changed = state.muted !== value; state.muted = value; if (changed) controlRef.current?.enforce(video); }
    };
    return { video, state };
}
test('a provider\'s mute is undone once the film plays and never saved as the viewer\'s volume', async () => {
    const saved = new Map([['movieExtension_videoVolume', '0.2027']]);
    const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    const ref = {};
    const { video, state } = media(ref);
    const control = ref.current = new PlayerVolumeController({ getVideo: () => video, storage });
    control.restore();
    assert.equal(video.volume, .2027); assert.equal(video.muted, false);
    // Allplay mutes itself: its frame was never clicked.
    video.muted = true;
    assert.equal(video.muted, true, 'a paused film keeps the mute until it plays');
    state.paused = false; video.emit('playing');
    assert.equal(video.muted, false, 'sound comes back once it plays');
    assert.equal(saved.get('movieExtension_videoVolume'), '0.2027');
    assert.equal(control.current(), .2027);
    // Muted again while playing (the next episode's element, a provider reload).
    video.muted = true;
    assert.equal(video.muted, false);
    control.destroy();
    // Chrome refuses sound there: it pauses the film, which plays on muted until a click.
    const ref2 = {};
    const refused = media(ref2);
    const control2 = ref2.current = new PlayerVolumeController({ getVideo: () => refused.video, storage });
    control2.set(.5, false);
    await new Promise(resolve => setTimeout(resolve, 60));
    refused.state.paused = false;
    refused.video.muted = true; // provider mute while playing → unmuted at once
    assert.equal(refused.video.muted, false);
    refused.state.paused = true; refused.video.emit('pause'); // the browser's answer to the unmute
    assert.equal(refused.video.muted, true, 'muted again so the film keeps playing');
    assert.equal(refused.state.paused, false, 'and played on');
    assert.equal(saved.get('movieExtension_videoVolume'), '0.5', 'the refusal is not the viewer\'s volume');
    control2.destroy();
});
test('a provider that mutes the next episode right after the viewer\'s volume was set does not keep it silent', () => {
    const storage = { getItem: () => '0.15', setItem() {} };
    const ref = {};
    const { video, state } = media(ref);
    const control = ref.current = new PlayerVolumeController({ getVideo: () => video, storage });
    control.restore();
    control.adopt(video);
    video.muted = true; // Allplay, 5–20 ms later, before it plays
    state.paused = false; video.emit('playing');
    assert.equal(video.muted, false); assert.equal(video.volume, .15);
    control.destroy();
});
test('the viewer\'s mute stays, and the mute button gives back the volume a provider muted', async () => {
    const saved = new Map([['movieExtension_videoVolume', '0.35']]);
    const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    const ref = {};
    const { video, state } = media(ref, { paused: false });
    const control = ref.current = new PlayerVolumeController({ getVideo: () => video, storage });
    control.restore();
    control.toggle();
    assert.equal(video.muted, true); assert.equal(control.current(), 0);
    video.emit('playing');
    assert.equal(video.muted, true, 'a mute the viewer chose is kept');
    control.toggle();
    assert.equal(video.muted, false); assert.equal(video.volume, .35);
    await new Promise(resolve => setTimeout(resolve, 60));
    // A provider mute the browser refused to undo: one press of the button brings .35 back, not 100 %.
    state.paused = true;
    video.muted = true;
    control.toggle();
    assert.equal(video.muted, false); assert.equal(video.volume, .35);
    assert.equal(saved.get('movieExtension_videoVolume'), '0.35');
    // No sound restore while it is not wanted (a live broadcast's muted start).
    const quiet = {};
    const second = media(quiet, { paused: false });
    const off = quiet.current = new PlayerVolumeController({ getVideo: () => second.video, storage, canRestoreSound: () => false });
    off.restore();
    second.video.muted = true;
    assert.equal(second.video.muted, true);
    control.destroy(); off.destroy();
});
test('subtitle appearance rejects style injection and preserves bounded versioned values', () => {
    const normalized = SubtitleAppearance.normalize({ color: '#fff;url(SECRET)', fontSizePercent: 500, offsetPercent: -10, backgroundOpacity: 9, textShadow: 'url(SECRET)', position: 'fixed' });
    assert.equal(normalized.color, '#ffffff'); assert.equal(normalized.fontSizePercent, 200);
    assert.equal(normalized.offsetPercent, 2); assert.equal(normalized.backgroundOpacity, .9);
    assert.equal(normalized.textShadow, 'strong'); assert.equal(normalized.position, 'bottom');
    assert.equal(SubtitleAppearance.normalize({ color: '#AaBbCc' }).color, '#aabbcc');
});
test('timeline handles collapsed geometry and keeps hour formatting and clamped seeking ratios', () => {
    assert.equal(Timeline.ratio(50, { left: 0, width: 0 }), null);
    assert.equal(Timeline.ratio(Infinity, { left: 0, width: 100 }), null);
    assert.equal(Timeline.ratio(-20, { left: 0, width: 100 }), 0);
    assert.equal(Timeline.ratio(150, { left: 0, width: 100 }), 1);
    assert.equal(Timeline.ratio(60, { left: 10, width: 100 }), .5);
    assert.equal(Timeline.formatTime(3661), '1:01:01'); assert.equal(Timeline.formatTime(61), '1:01');
    assert.equal(Timeline.formatTime(NaN), '0:00');
});
test('a torrent being prepared spans the whole film and blocks what it cannot play yet', () => {
    const plain = (span) => JSON.parse(JSON.stringify(span));
    // Any other video spans its own duration, all of it available.
    assert.deepEqual(plain(Timeline.describe({ duration: 300 })), { duration: 300, availableEnd: 300, downloadedEnd: 300, partial: false });
    assert.deepEqual(plain(Timeline.describe({ duration: NaN })), { duration: 0, availableEnd: 0, downloadedEnd: 0, partial: false });
    assert.equal(Timeline.describe(null).duration, 0);
    const preparing = { duration: 600, _mediaTimeline: { totalSeconds: 3600, downloadedFraction: .4, complete: false } };
    const span = Timeline.describe(preparing);
    assert.deepEqual(plain(span), { duration: 3600, availableEnd: 600, downloadedEnd: 1440, partial: true });
    assert.equal(Timeline.isAvailable(span, 600), true);
    assert.equal(Timeline.isAvailable(span, 601), false);
    assert.equal(Timeline.isAvailable(span, NaN), false);
    // Before the stream starts, the film's length is still known.
    assert.deepEqual(plain(Timeline.describe({ duration: NaN, _mediaTimeline: { totalSeconds: 3600, downloadedFraction: 2 } })),
        { duration: 3600, availableEnd: 0, downloadedEnd: 3600, partial: true });
    // The downloaded estimate never trails what already plays.
    assert.equal(Timeline.describe({ duration: 900, _mediaTimeline: { totalSeconds: 3600, downloadedFraction: .1 } }).downloadedEnd, 900);
    // A complete conversion, an unknown length or one the stream already reached hand back to the element.
    for (const plan of [{ totalSeconds: 3600, complete: true }, { totalSeconds: null }, { totalSeconds: 590 }]) {
        assert.equal(Timeline.describe({ duration: 600, _mediaTimeline: plan }).partial, false);
    }
    assert.equal(Timeline.isAvailable(Timeline.describe({ duration: 300 }), 299), true);
});
