/**
 * The provider's own player is never in front: the real cleaner, in a real frame, covers the
 * provider's page at once, takes its film over even when the provider replaces the <video>
 * element, and steps aside for a page our player cannot take over.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
// The manifest's own files and order. A test page cannot sit on chrome-extension://, so only the
// question «does the extension embed this frame» is answered here.
const injected = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).content_scripts
    .find(entry => entry.js.includes('content-scripts/player-cleaner.js')).js
    .map(file => fs.readFileSync(path.join(root, file), 'utf8')
        .replace('function isEmbeddedByExtension() {', 'function isEmbeddedByExtension() { return true;'));
assert.ok(injected.at(-1).includes('isEmbeddedByExtension() { return true;'), 'the stand-in answer is in place');

// Allplay's page: buttons of its own, and a <video id="player"> with no stream.
const ALLPLAY = `<div class="allplay__video-wrapper"><video id="player" class="allplay__video" preload="none"></video></div>
    <button class="allplay__controls__item allplay__control" data-allplay="play" type="button">▶</button>
    <div class="resume">Вы остановились на 1-й серии</div>`;

async function openFrame(browser, body, { title = '', storage = {}, change = content => content } = {}) {
    const page = await browser.newPage();
    await page.clock.install();
    await page.route('http://host.test/**', route => route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body><iframe id="frame" style="width:900px;height:500px" src="http://provider.test/embed/1"></iframe></body>'
    }));
    await page.route('http://provider.test/**', route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`
    }));
    await page.goto('http://host.test/');
    await page.evaluate(() => {
        globalThis.reports = [];
        addEventListener('message', event => { if (event.data?.type) globalThis.reports.push(event.data); });
    });
    const frame = await (await page.$('#frame')).contentFrame();
    await frame.evaluate(values => Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, value)), storage);
    await frame.evaluate(() => {
        globalThis.chrome = { runtime: { getURL: () => 'data:text/javascript,' } };
        globalThis.presses = 0;
        document.querySelector('.allplay__control')?.addEventListener('click', () => { globalThis.presses += 1; });
    });
    for (const content of injected) await frame.addScriptTag({ content: change(content) });
    return {
        page, frame,
        cover: () => frame.evaluate(() => {
            const cover = document.querySelector('.mre-provider-cover');
            if (!cover || cover.hidden) return null;
            const box = cover.getBoundingClientRect();
            const front = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
            return { state: cover.dataset.state, full: box.width === innerWidth && box.height === innerHeight, inFront: cover.contains(front) };
        }),
        controls: () => frame.evaluate(() => ({
            dock: Boolean(document.querySelector('.native-player-wrapper > .player-control-dock button')),
            browser: document.querySelector('.native-player-wrapper video').controls
        })),
        mounted: () => frame.evaluate(() => Boolean(document.querySelector('.native-player-wrapper video'))),
        reports: type => page.evaluate(wanted => globalThis.reports.filter(report => report.type === wanted), type)
    };
}

// What Allplay does a second after its page loads: another element, with the stream.
const replaceVideo = frame => frame.evaluate(() => {
    const old = document.getElementById('player');
    const wrapper = old.parentElement.cloneNode(false);
    const next = document.createElement('video');
    next.id = 'player';
    next.className = 'allplay__video';
    wrapper.append(next);
    old.parentElement.replaceWith(wrapper);
    next.src = URL.createObjectURL(new MediaSource());
});

const LOADING = { state: 'loading', full: true, inFront: true };
const IDLE = { state: 'idle', full: true, inFront: true };

(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const replaced = await openFrame(browser, ALLPLAY);
        assert.deepEqual(await replaced.cover(), LOADING, 'the page is covered from the start');
        assert.equal(await replaced.frame.evaluate(() => document.body.contains(document.querySelector('.mre-provider-cover'))), false,
            'outside <body>, which the checks of the provider\'s page read');
        await replaceVideo(replaced.frame);
        await replaced.frame.waitForFunction(() => document.querySelector('.native-player-wrapper video'), null, { timeout: 5000 });
        assert.equal(await replaced.cover(), null, 'our player takes the cover\'s place');
        assert.equal((await replaced.reports('PLAYER_READY')).length, 1, 'the page hears that the player is ready and can start it');
        assert.equal(await replaced.frame.evaluate(() => typeof window.movieExtension_applySelection), 'function', 'and can choose an episode');
        assert.deepEqual(await replaced.controls(), { dock: true, browser: false }, 'with all of its controls');
        await replaced.page.close();

        // «Ровная громкость» is kept at the provider's site too, and the film is still paused when our player mounts.
        const night = await openFrame(browser, ALLPLAY, { storage: { movieExtension_nightAudio: '1' } });
        await replaceVideo(night.frame);
        await night.frame.waitForFunction(() => document.querySelector('.native-player-wrapper video'), null, { timeout: 5000 });
        assert.deepEqual(await night.controls(), { dock: true, browser: false }, 'even volume on a paused film does not stop the player half-built');
        await night.page.close();

        const broken = await openFrame(browser, ALLPLAY, {
            change: content => content.replace('const applyEvenVolume =', "throw new Error('a failure while the player is built'); const applyEvenVolume =")
        });
        await replaceVideo(broken.frame);
        await broken.frame.waitForFunction(() => document.querySelector('.native-player-wrapper video'), null, { timeout: 5000 });
        assert.deepEqual(await broken.controls(), { dock: false, browser: true }, 'a failed build leaves the browser\'s controls, never a bare picture');
        await broken.page.close();

        const idle = await openFrame(browser, ALLPLAY);
        await idle.page.clock.runFor(8100);
        assert.deepEqual(await idle.cover(), IDLE, 'nothing started: our play button, not the provider\'s');
        await idle.frame.click('.mre-provider-cover button');
        assert.equal(await idle.frame.evaluate(() => globalThis.presses), 1, 'one press starts the film through the provider\'s control');
        assert.deepEqual(await idle.cover(), LOADING);
        await idle.page.clock.runFor(6100);
        assert.equal(await idle.cover(), null, 'a start that gave our player nothing leaves the provider\'s page usable');
        await idle.page.close();

        const advert = await openFrame(browser, ALLPLAY);
        const advertEvent = type => advert.frame.evaluate(kind => {
            const video = document.querySelector('.advert') || document.body.appendChild(Object.assign(document.createElement('video'), { className: 'advert' }));
            video.dispatchEvent(new Event(kind));
        }, type);
        await advertEvent('playing');
        assert.equal(await advert.cover(), null, 'an advert in its own element can be skipped');
        await advertEvent('ended');
        assert.deepEqual(await advert.cover(), LOADING, 'the cover is back after it');
        await advert.page.close();

        const challenge = await openFrame(browser, '<div id="challenge-form">Checking your browser</div>', { title: 'Just a moment...' });
        await challenge.page.clock.runFor(50);
        assert.equal(await challenge.cover(), null, 'a check for a person stays usable');
        await challenge.page.close();

        const refused = await openFrame(browser, '<p>Запрашиваемый контент не найден</p>');
        await refused.page.clock.runFor(300);
        assert.equal((await refused.reports('PLAYER_SOURCE_STATE'))[0]?.reason, 'provider-content-not-found', 'the provider\'s error is still read');
        assert.equal(await refused.cover(), null, 'and the cover goes: the page shows the error');
        await refused.page.close();

        console.log('Provider cover: the provider\'s player is covered until ours mounts, also when its video element is replaced, and pages we cannot take over stay usable.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
