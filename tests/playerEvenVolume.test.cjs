// «Ровная громкость»: a quiet voice and an explosion come closer at any volume of the player.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const CONTROLS = path.resolve(__dirname, '../src/shared/services/player/PlayerMediaControls.js');

/** Four seconds of a voice (a tone in the middle), then two of an explosion (noise, wider and lower). */
const measure = async volume => {
    const rate = 48000;
    const film = new AudioBuffer({ numberOfChannels: 2, length: rate * 6, sampleRate: rate });
    let seed = 1;
    let rumble = 0;
    for (let index = 0; index < film.length; index++) {
        const time = index / rate;
        const voice = .025 * Math.sin(2 * Math.PI * 440 * time) * (.6 + .4 * Math.sin(2 * Math.PI * 4 * time));
        seed = (seed * 16807) % 2147483647;
        rumble += .1 * (seed / 1073741823.5 - 1 - rumble);
        const sample = (time < 4 ? voice : rumble * 2) * volume;
        film.getChannelData(0)[index] = sample;
        film.getChannelData(1)[index] = sample * (time < 4 ? 1 : .5);
    }
    const render = async even => {
        const ctx = new OfflineAudioContext(2, film.length, rate);
        const source = new AudioBufferSourceNode(ctx, { buffer: film });
        if (even) {
            const { input, output } = PlayerMediaControls.buildEvenVolume(ctx, source);
            input.gain.value = 1 / volume;
            output.gain.value = volume;
            output.connect(ctx.destination);
        } else source.connect(ctx.destination);
        source.start();
        const out = (await ctx.startRendering()).getChannelData(0);
        const level = (from, to) => {
            const part = out.slice(from * rate, to * rate);
            return 10 * Math.log10(part.reduce((sum, value) => sum + value * value, 0) / part.length) - 20 * Math.log10(volume);
        };
        return { voice: level(1, 4), explosion: level(4, 6), peak: out.reduce((top, value) => Math.max(top, Math.abs(value)), 0) / volume };
    };
    return { before: await render(false), after: await render(true) };
};

/** A real element: Chrome gives Web Audio its sound after its volume. */
const play = async () => {
    const rate = 8000;
    const samples = rate * 30;
    const view = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (at, value) => [...value].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples * 2, true);
    for (let index = 0; index < samples; index++) view.setInt16(44 + index * 2, 6000 * Math.sin(2 * Math.PI * 440 * index / rate), true);

    let context;
    const taps = [];
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...rest) {
        if (target === this.context.destination) {
            context = this.context;
            const tap = new AnalyserNode(context, { fftSize: 8192 });
            connect.call(this, tap);
            taps.push(tap);
        }
        return connect.call(this, target, ...rest);
    };
    const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
    const heard = async () => {
        await wait(900);
        return taps.map(tap => {
            const data = new Float32Array(tap.fftSize);
            tap.getFloatTimeDomainData(data);
            return 10 * Math.log10(data.reduce((sum, value) => sum + value * value, 0) / data.length + 1e-12);
        });
    };
    const saved = new Map([['movieExtension_nightAudio', '1']]);
    const video = document.createElement('video');
    video.src = URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }));
    const even = new PlayerMediaControls.PlayerEvenVolume({ getVideo: () => video,
        storage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) } });
    await even.apply();
    const beforePlay = Boolean(context);
    await video.play();
    await even.apply();
    const loud = await heard();
    video.volume = .1;
    const quiet = await heard();
    await even.set(false);
    const off = await heard();
    PlayerMediaControls.PlayerEvenVolume.release(video);
    await wait(200);
    const released = context.state;
    await even.apply();
    return { beforePlay, loud, quiet, off, released, again: await heard(), kept: saved.get('movieExtension_nightAudio') };
};

(async () => {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
    try {
        const page = await browser.newPage();
        await page.addScriptTag({ path: CONTROLS });

        for (const volume of [1, .1]) {
            const { before, after } = await page.evaluate(measure, volume);
            const gap = Math.round(after.explosion - after.voice);
            assert.ok(before.explosion - before.voice > 18, 'the scene itself has a wide gap');
            assert.ok(gap <= 10, `at volume ${volume} the explosion is ${gap} dB above the voice`);
            assert.ok(after.voice > before.voice + 8, `at volume ${volume} the quiet voice gets louder`);
            assert.ok(after.explosion < before.explosion, `at volume ${volume} the explosion gets quieter`);
            assert.ok(after.peak <= 1, `at volume ${volume} nothing is clipped`);
        }

        const film = await page.evaluate(play);
        assert.equal(film.beforePlay, false, 'a paused film is left alone');
        const [plain, levelled] = [0, 1];
        assert.ok(film.loud[levelled] > -40 && film.loud[plain] < -80, 'the levelled sound replaces the plain one');
        assert.ok(Math.abs(film.loud[levelled] - film.quiet[levelled] - 20) < 1.5,
            `the player's volume still works: ${film.loud[levelled]} and ${film.quiet[levelled]}`);
        assert.ok(film.off[plain] > -60 && film.off[levelled] < -80, 'switched off, the film sounds as it is');
        assert.equal(film.kept, '0');
        assert.equal(film.released, 'suspended');
        assert.ok(film.again[plain] > -60, 'a video the player takes again is not silent');
        console.log('Even volume checks passed.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
