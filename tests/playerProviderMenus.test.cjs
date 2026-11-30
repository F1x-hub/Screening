/**
 * The extension's settings menu over provider frames: Allplay films keep their dubs in
 * `translationMovie` and their cuts in `translationMovieType`, Allplay's qualities are
 * hidden `data-allplay="quality"` buttons, PlayerJS (Cinemar) lists dubs as buttons and
 * adds a token to its address that changes on every load, Venom names rungs by habit
 * rather than height, and the viewer's dub comes back on the next load of the title.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { JSDOM, VirtualConsole } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const cleaner = read('content-scripts/player-cleaner.js');

const ALLPLAY_FILM = `
    <div data-select="translationMovieType">
        <div class="select__item">Театральная версия</div>
        <div class="select__drop-item active">Театральная версия</div>
        <div class="select__drop-item">Режиссерская версия</div>
    </div>
    <div data-select="translationMovie">
        <div class="select__item">Дублированный
                        4K</div>
        <div class="select__drop-item active">Дублированный
                                            4K</div>
        <div class="select__drop-item">Профессиональный многоголосый
                                        </div>
        <div class="select__drop-item">Сербин
                                            4K</div>
    </div>
    <div class="allplay__menu" hidden>
        <button data-allplay="quality" value="2160" role="menuitemradio" aria-checked="false" class="allplay__control">2160p<span>4K</span></button>
        <button data-allplay="quality" value="1080" role="menuitemradio" aria-checked="true" class="allplay__control">1080p<span>HD</span></button>
        <button data-allplay="quality" value="720" role="menuitemradio" aria-checked="false" class="allplay__control">720p<span>HD</span></button>
    </div>`;

function boot(t, { url, body, storage: initial = {}, playing = false }) {
    const dom = new JSDOM(`${body}<div id="videoContainer" class="video-container"><video class="allplay__video" src="https://fixture.test/film.mp4"></video></div>`, {
        url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
    });
    const w = dom.window;
    const storage = new Map(Object.entries(initial));
    Object.defineProperty(w, 'localStorage', { value: {
        getItem: key => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key)
    } });
    w.chrome = { runtime: { id: 'fixture', getURL: () => 'data:text/javascript,' } };
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.HTMLMediaElement.prototype.play = () => Promise.resolve();
    w.HTMLMediaElement.prototype.pause = () => {};
    w.HTMLMediaElement.prototype.load = () => {};
    for (const name of ['PlayerSettingsMenu', 'PlayerMediaControls', 'PlayerGhostPreview']) {
        w.eval(read(`src/shared/services/player/${name}.js`));
    }
    const video = w.document.querySelector('video');
    const media = { readyState: playing ? 4 : 0, duration: playing ? 5000 : NaN, currentTime: 0, paused: !playing };
    for (const key of Object.keys(media)) {
        Object.defineProperty(video, key, { configurable: true, get: () => media[key], set: value => { media[key] = value; } });
    }
    const clicks = [];
    w.document.addEventListener('click', event => {
        const target = event.target;
        if (target?.closest?.('[data-select], [data-allplay], .pl, .q')) clicks.push(target.textContent.replace(/\s+/g, ' ').trim());
    }, true);
    w.eval(cleaner);
    const api = w.MovieExtension_PlayerCleaner._test;
    api.replacePlayerForTest();
    t.after(() => { api.teardownActiveWrapper(); w.close(); });

    const openSettings = () => {
        const menu = w.document.querySelector('.player-settings-menu');
        if (!menu || menu.style.display === 'none') w.document.querySelector('.player-settings-button').click();
        return [...w.document.querySelectorAll('.player-settings-menu__item')].map(item => ({
            item,
            label: item.querySelector('.player-settings-menu__label')?.textContent,
            value: item.querySelector('.player-settings-menu__value')?.textContent
        }));
    };
    const openItem = label => {
        const entry = openSettings().find(row => row.label === label);
        assert.ok(entry, `menu has «${label}»`);
        entry.item.click();
        return [...w.document.querySelectorAll('.player-settings-menu__option')].map(option => ({
            option,
            label: option.querySelector('.player-settings-menu__option-label')?.textContent ?? option.textContent.trim(),
            checked: option.getAttribute('aria-checked') === 'true'
        }));
    };
    return { w, video, media, storage, clicks, openSettings, openItem };
}

test('an Allplay film lists its dubs, its cuts and its real qualities', t => {
    const h = boot(t, { url: 'https://kinogomy.stravers.live/?token_movie=fe6ebc&santabarbaranoads=1', body: ALLPLAY_FILM });
    const main = h.openSettings();
    const value = label => main.find(row => row.label === label)?.value;
    assert.equal(value('Озвучка'), 'Дублированный 4K', 'whitespace of the provider layout is collapsed');
    assert.equal(value('Версия'), 'Театральная версия');
    assert.equal(value('Качество'), '1080p');

    const qualities = h.openItem('Качество');
    assert.deepEqual(qualities.map(item => item.label), ['2160p', '1080p', '720p']);
    assert.deepEqual(qualities.filter(item => item.checked).map(item => item.label), ['1080p']);
    qualities.find(item => item.label === '2160p').option.click();
    assert.deepEqual(h.clicks, ['2160p4K'], 'the press reaches Allplay\'s own quality control');

    const dubs = h.openItem('Озвучка');
    assert.deepEqual(dubs.map(item => item.label), ['Дублированный 4K', 'Профессиональный многоголосый', 'Сербин 4K']);
    dubs.find(item => item.label === 'Сербин 4K').option.click();
    assert.equal(h.clicks.at(-1), 'Сербин 4K');
    assert.equal(h.storage.get('movieExtension_voiceover__fe6ebc'), 'Сербин 4K', 'the viewer\'s dub is kept for this title');

    const cuts = h.openItem('Версия');
    assert.deepEqual(cuts.map(item => item.label), ['Театральная версия', 'Режиссерская версия']);
    cuts[1].option.click();
    assert.equal(h.clicks.at(-1), 'Режиссерская версия');
    assert.equal(h.storage.get('movieExtension_voiceover__fe6ebc'), 'Сербин 4K', 'a cut is not a dub');
});

test('the next load presses the remembered dub once the film plays, and only when it exists', async t => {
    const remembered = { movieExtension_voiceover__fe6ebc: 'Сербин' };
    const h = boot(t, { url: 'https://kinogomy.stravers.live/?token_movie=fe6ebc', body: ALLPLAY_FILM, storage: remembered });
    assert.deepEqual(h.clicks, [], 'nothing is pressed before the film plays');
    Object.assign(h.media, { readyState: 4, duration: 5000, paused: false });
    h.video.dispatchEvent(new h.w.Event('playing'));
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.deepEqual(h.clicks, ['Сербин 4K'], 'the same dub without its quality badge is found');
    h.video.dispatchEvent(new h.w.Event('playing'));
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.deepEqual(h.clicks, ['Сербин 4K'], 'pressed once: a later choice of the viewer stays');

    const other = boot(t, { url: 'https://kinogomy.stravers.live/?token_movie=other', body: ALLPLAY_FILM,
        storage: { movieExtension_voiceover__other: 'LostFilm' }, playing: true });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(other.clicks, [], 'a dub this title does not have is left alone');
});

test('Cinemar: dubs from its playlist buttons and a resume key without the per-load token', t => {
    const body = `<div class="pl"><button class="playlist-title">Дубляж</button>
        <div class="list"><button class="is-active">Дубляж</button><button>Омикрон (Проф. многоголосый)</button><button>Сербин Юрий (одноголосый)</button></div></div>`;
    const h = boot(t, { url: 'https://cinemar.cc/embed/28717/+Njc0ODE0YTkxMjY3NWNl?santabarbaranoads=1', body,
        storage: { movieExtension_progress__embed_28717: '300' } });
    Object.assign(h.media, { readyState: 1, duration: 5723 });
    h.video.dispatchEvent(new h.w.Event('loadedmetadata'));
    assert.equal(h.media.currentTime, 290, 'resumes from the position kept under /embed/28717');

    const dubs = h.openItem('Озвучка');
    assert.deepEqual(dubs.map(item => item.label), ['Дубляж', 'Омикрон (Проф. многоголосый)', 'Сербин Юрий (одноголосый)']);
    assert.deepEqual(dubs.filter(item => item.checked).map(item => item.label), ['Дубляж']);
});

test('Venom rungs are named by the stream\'s real height when the frame publishes it', t => {
    const body = '<div class="q"><div>720p</div><div>480p<sup>720</sup></div></div>';
    const plain = boot(t, { url: 'https://api.nextembed.ws/embed/kp/452838', body });
    assert.deepEqual(plain.openItem('Качество').map(item => item.label), ['720p', '480p'], 'a trailing number is not glued to the rung');

    const h = boot(t, { url: 'https://api.nextembed.ws/embed/kp/452838', body });
    h.w.document.documentElement.dataset.movieExtensionQualityHeights = JSON.stringify({ 720: 720, 480: 414 });
    assert.deepEqual(h.openItem('Качество').map(item => item.label), ['720p', '414p']);
});
