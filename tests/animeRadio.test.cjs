// The anime radio from the press to the sound: the bars of two open pages, the worker's relay and the player in the
// offscreen page, joined by a stand-in of chrome.runtime. Only the <audio> itself is played by the test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const between = (text, from, to) => {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `not found: ${from}`);
    return text.slice(start, end);
};
const navigation = read('src/shared/utils/Utils.js') + read('src/shared/components/Navigation.js');
const offscreen = read('src/offscreen/offscreen.js');
const background = read('src/background/background.js');
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

function createRadio(store = {}) {
    const data = { showAnimeRadio: true, ...store };
    const contexts = [];
    const storageListeners = [];
    const sent = [];
    let player = null;

    // A message reaches every context but the sender's own; the first answer is the sender's.
    const runtime = name => {
        const context = { listeners: [], doors: [] };
        contexts.push(context);
        return {
            getURL: file => `chrome-extension://test/${file}`,
            onMessage: { addListener: listener => context.listeners.push(listener) },
            onConnect: { addListener: listener => context.doors.push(listener) },
            // The end of a connection is heard on its other side.
            connect: ({ name: port }) => {
                const ends = [];
                contexts.filter(other => other !== context).forEach(other => other.doors.forEach(open => open({ name: port, onDisconnect: { addListener: end => ends.push(end) } })));
                return { onDisconnect: { addListener() {} }, disconnect: () => ends.splice(0).forEach(end => end()) };
            },
            sendMessage: message => new Promise(resolve => {
                sent.push({ from: name, ...message });
                contexts.filter(other => other !== context).forEach(other => other.listeners.forEach(listener => listener(message, {}, resolve)));
            }),
        };
    };
    const area = {
        get: async keys => Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, data[key]])),
        set: async values => {
            const changes = {};
            // Stored values are copies, as in the browser.
            Object.entries(JSON.parse(JSON.stringify(values))).forEach(([key, newValue]) => { changes[key] = { oldValue: data[key], newValue }; data[key] = newValue; });
            storageListeners.forEach(listener => listener(changes, 'local'));
        },
        remove: async () => {},
    };
    const storage = { local: area, sync: area, session: area, onChanged: { addListener: listener => storageListeners.push(listener) } };

    function openPlayer() {
        const { window } = new JSDOM('<audio id="radio"></audio><iframe id="scraperFrame"></iframe>', { runScripts: 'outside-only' });
        const audio = window.document.getElementById('radio');
        const timers = [];
        let paused = true;
        Object.defineProperties(audio, {
            paused: { get: () => paused },
            ended: { value: false, writable: true },
            play: { value: () => { paused = false; return new Promise(() => {}); } },
            pause: { value: () => { paused = true; } },
            load: { value: () => { paused = true; } },
        });
        window.setTimeout = (run, ms) => timers.push({ run, ms });
        window.clearTimeout = id => { if (timers[id - 1]) timers[id - 1].run = null; };
        window.chrome = { runtime: runtime('player') };
        window.eval(offscreen);
        player = {
            audio,
            fire: type => { audio.dispatchEvent(new window.Event(type)); return settle(); },
            pauseByKey: ({ hasEnded = false } = {}) => { paused = true; audio.ended = hasEnded; return player.fire('pause'); },
            waitLimit: () => { timers.filter(timer => timer.run).forEach(timer => timer.run()); return settle(); },
        };
    }

    const chrome = { runtime: runtime('worker'), storage, offscreen: { hasDocument: async () => Boolean(player) } };
    const worker = new Function('chrome', 'ensureOffscreen', 'cancelOffscreenIdleClose', 'updateIconFromStorage', `
        ${between(background, 'const RADIO_STREAMS = {', '// Hidden Kinopoisk frames')}
        ${between(background, 'chrome.storage.onChanged.addListener(', 'function updateIconFromStorage()')}
        return handleRadioCommand;
    `)(chrome, async () => { if (!player) openPlayer(); }, () => {}, () => {});
    chrome.runtime.onMessage.addListener((message, sender, answer) => {
        if (message.type === 'RADIO_GET_METADATA') answer({ animeName: 'Триган', trackTitle: 'H.T.', duration: '2:40', posterUrl: 'poster.jpg' });
        else if (message.target !== 'offscreen-radio' && message.type.startsWith('RADIO_')) worker(message).then(answer);
    });

    async function openPage() {
        const { window } = new JSDOM('<!DOCTYPE html><body></body>', { url: 'chrome-extension://test/src/pages/home/home.html', runScripts: 'outside-only', pretendToBeVisual: true });
        window.chrome = { runtime: runtime('page'), storage };
        window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        window.console.warn = window.console.error = () => {};
        if (window.document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve));
        window.eval(navigation);
        const bar = new window.Navigation('home');
        for (let i = 0; i < 50 && !window.document.getElementById('radioPlayBtn')?.dataset.listenerAttached; i += 1) await settle();
        await settle();
        const part = id => window.document.getElementById(id);
        return {
            part, window, bar,
            press: async id => { part(id).focus(); part(id).click(); },
            slide: (value, type) => { part('volumeSlider').value = value; part('volumeSlider').dispatchEvent(new window.Event(type)); },
            choose: name => window.document.querySelector(`[data-radio-source="${name}"]`).click(),
            seen: () => ({
                button: part('radioPlayBtn').style.display === 'none' ? 'stop' : 'play',
                hasBars: part('navigationLeft').classList.contains('is-playing'),
                text: part('radioTrackName').textContent,
            }),
            close: () => { bar.destroy(); window.close(); },
        };
    }
    return { data, sent, area, openPage, player: () => player };
}

async function run() {
    // A radio that is switched off costs an open page nothing.
    {
        const radio = createRadio({ showAnimeRadio: false });
        const page = await radio.openPage();
        assert.deepEqual(radio.sent.filter(message => message.type.startsWith('RADIO_')), [], 'nobody wakes the worker for a radio that is not in the bar');
        page.close();
    }

    const radio = createRadio({ animeRadioSound: { volume: 0.6, isMuted: false } });
    const page = await radio.openPage();
    const other = await radio.openPage();
    assert.deepEqual(page.seen(), { button: 'play', hasBars: false, text: 'Anison.FM' });
    assert.equal(page.part('volumeSlider').value, '0.6', 'the volume of the last time');

    // A press answers at once; the bars move when there is something to hear, on every page.
    page.press('radioPlayBtn');
    assert.deepEqual(page.seen(), { button: 'stop', hasBars: false, text: 'Подключаемся…' });
    assert.equal(page.window.document.activeElement, page.part('radioStopBtn'), 'the keyboard stays on the button that took its place');
    await settle();
    const { audio } = radio.player();
    assert.match(audio.src, /^https:\/\/pool\.anison\.fm\//);
    assert.equal(audio.volume, 0.6, 'it starts as loud as the slider says');
    await radio.player().fire('playing');
    for (const one of [page, other]) assert.deepEqual(one.seen(), { button: 'stop', hasBars: true, text: 'Триган — H.T.' });
    assert.equal(page.part('radioDuration').textContent, '2:40');

    // A drag is heard while it lasts and remembered when it ends; the other page follows.
    page.slide(0.3, 'input');
    await settle();
    assert.equal(audio.volume, 0.3);
    assert.equal(radio.data.animeRadioSound.volume, 0.6, 'nothing is written while the knob moves');
    page.slide(0.3, 'change');
    await settle();
    assert.deepEqual(radio.data.animeRadioSound, { volume: 0.3, isMuted: false });
    assert.equal(other.part('volumeSlider').value, '0.3');

    // Slid down to nothing it is muted, and the speaker brings the sound back. It used to mute once more.
    [0.1, 0].forEach(value => page.slide(value, 'input'));
    page.slide(0, 'change');
    await settle();
    assert.equal(audio.muted, true);
    assert.equal(page.part('volumeIcon').getAttribute('aria-label'), 'Включить звук');
    page.press('volumeIcon');
    assert.equal(page.part('volumeSlider').value, '0.3', 'the volume from before the drag, in the same instant');
    assert.equal(page.part('volumeIcon').getAttribute('aria-label'), 'Выключить звук');
    await settle();
    assert.deepEqual([audio.muted, audio.volume], [false, 0.3]);

    // Another station: connected to at once if the radio plays.
    page.choose('radionami');
    await settle();
    assert.equal(audio.src, 'https://relay.radionami.com/any-anime.ru');
    assert.deepEqual(page.seen(), { button: 'stop', hasBars: false, text: 'Подключаемся…' });
    await radio.player().fire('playing');
    assert.deepEqual(other.seen(), { button: 'stop', hasBars: true, text: 'Radio Nami' });

    // The stream breaks: every page says so and offers to start again.
    await radio.player().fire('error');
    for (const one of [page, other]) {
        assert.deepEqual(one.seen(), { button: 'play', hasBars: false, text: 'Станция не отвечает' });
        assert.equal(one.part('radioTrackName').getAttribute('role'), 'alert');
    }
    assert.equal(audio.hasAttribute('src'), false, 'a dead stream is not kept open');

    // A station that takes the connection and sends nothing.
    page.press('radioPlayBtn');
    await settle();
    assert.equal(page.part('radioTrackName').hasAttribute('role'), false);
    await radio.player().fire('waiting');
    await radio.player().waitLimit();
    assert.equal(page.seen().text, 'Станция не отвечает');

    // A media key of the keyboard stops it; a stream closed by the station is a failure.
    page.press('radioPlayBtn');
    await settle();
    await radio.player().fire('playing');
    await radio.player().pauseByKey();
    assert.deepEqual(page.seen(), { button: 'play', hasBars: false, text: 'Radio Nami' });
    page.press('radioPlayBtn');
    await settle();
    await radio.player().fire('playing');
    await radio.player().pauseByKey({ hasEnded: true });
    assert.equal(other.seen().text, 'Станция не отвечает');
    audio.ended = false;

    // Voice input (DictationService.js) opens the microphone on any page, the popup too: the radio stands meanwhile.
    {
        const { window } = page;
        Object.assign(window.navigator, {
            permissions: { query: async () => ({ state: 'granted' }) },
            mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [Object.assign(new window.EventTarget(), { stop() {} })] }) }
        });
        window.chrome.tabs = { getCurrent: async () => ({ id: 1 }) };
        window.eval(read('src/shared/services/DictationService.js'));
        window.DictationService.engine = { check: async () => 'ready', install: async () => true, listen: (track, lang, { onEnd }) => () => onEnd(null) };
        const record = async () => {
            const session = window.DictationService.start({ lang: 'ru', onState() {}, onText() {} });
            await settle();
            return session;
        };
        await (await record()).stop();
        await settle();
        assert.equal(audio.hasAttribute('src'), false, 'a radio that is off stays off');

        other.press('radioPlayBtn');
        await settle();
        await radio.player().fire('playing');
        const session = await record();
        assert.equal(audio.hasAttribute('src'), false);
        for (const one of [page, other]) assert.equal(one.seen().button, 'play');
        session.stop();
        await settle();
        assert.equal(audio.hasAttribute('src'), true, 'and goes on after it');
        assert.equal(audio.volume, radio.data.animeRadioSound.volume);

        // Started by hand during a recording, it is not started once more.
        const next = await record();
        other.press('radioPlayBtn');
        await settle();
        const plays = radio.sent.filter(message => message.type === 'RADIO_PLAY').length;
        next.stop();
        await settle();
        assert.equal(radio.sent.filter(message => message.type === 'RADIO_PLAY').length, plays);
    }
    audio.ended = false;

    // Stopped, it is stopped everywhere. A page opened meanwhile shows what is true.
    page.press('radioPlayBtn');
    await settle();
    await radio.player().fire('playing');
    const late = await radio.openPage();
    assert.equal(late.seen().button, 'stop', 'a page opened while it plays has the button to stop it');
    late.press('radioStopBtn');
    assert.deepEqual(late.seen(), { button: 'play', hasBars: false, text: 'Radio Nami' });
    await settle();
    assert.equal(page.seen().button, 'play');
    assert.equal(audio.hasAttribute('src'), false);

    // Taken off the bar in Settings it goes quiet: there is no button left to stop it with.
    page.press('radioPlayBtn');
    await settle();
    await radio.player().fire('playing');
    await radio.area.set({ showAnimeRadio: false });
    await settle();
    assert.equal(audio.hasAttribute('src'), false);
    [page, other, late].forEach(one => one.close());
    console.log('Anime radio tests passed: an instant press, one state on every page, a remembered volume, honest failures and silence once it is hidden.');
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
