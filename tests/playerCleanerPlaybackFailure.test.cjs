/**
 * Runs the real cleaner in a real provider frame. After the film has started, a video
 * that fails for good or loses its stream is reported once per start as
 * PLAYER_PLAYBACK_FAILED with the position it reached; an element that recovers (Venom
 * rebuilds it after a decode error, a provider loads the next episode into it) is not.
 * Before the start, an advert playing in its own element is reported as progress
 * (PLAYER_START_PROGRESS), at most every few seconds, and so are the bytes of a film's
 * fragment still on its way, which provider-ad-guard sees in the player's requests. The frame's timers of 5 s and more
 * run ten times faster here.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const injected = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).content_scripts
    .find(entry => entry.js.includes('content-scripts/player-cleaner.js')).js
    .map(file => fs.readFileSync(path.join(root, file), 'utf8'));

const guard = fs.readFileSync(path.join(root, 'content-scripts', 'provider-ad-guard.js'), 'utf8');

async function openFrame(browser) {
    const page = await browser.newPage();
    await page.route('http://host.test/**', route => route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body><iframe id="frame" src="http://provider.test/embed/1?santabarbaranoads=1"></iframe></body>'
    }));
    await page.route('http://provider.test/stream/*', route => route.fulfill({
        status: Number(new URL(route.request().url()).pathname.split('/').pop()), contentType: 'video/mp4', body: 'x'.repeat(5000)
    }));
    await page.route('http://provider.test/embed/**', route => route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><head><meta charset="utf-8"><title></title></head><body><div id="player">Серия 1</div></body></html>'
    }));
    await page.goto('http://host.test/');
    await page.evaluate(() => {
        globalThis.reports = [];
        addEventListener('message', event => {
            if (/^PLAYER_(PLAYBACK_STARTED|PLAYBACK_FAILED|START_PROGRESS)$/.test(event.data?.type)) globalThis.reports.push(event.data);
        });
    });
    const frame = await (await page.$('#frame')).contentFrame();
    await frame.evaluate(() => {
        globalThis.chrome = { runtime: { getURL: () => 'data:text/javascript,' } };
        const native = globalThis.setTimeout;
        globalThis.setTimeout = (callback, delay = 0, ...rest) => native(callback, delay >= 5000 ? delay / 10 : delay, ...rest);
    });
    for (const content of injected) await frame.addScriptTag({ content });
    const reports = type => page.evaluate(wanted => globalThis.reports.filter(report => report.type === wanted), type);
    const start = () => page.evaluate(() => document.getElementById('frame').contentWindow.postMessage({ type: 'PLAYER_START' }, '*'));
    return { page, frame, reports, start };
}

// A stand-in video whose media state the test sets.
const fakeVideo = (frame, { id, duration }) => frame.evaluate(({ id, length }) => {
    const video = document.createElement('video');
    video.id = id;
    document.body.append(video);
    const state = { time: 0, paused: false, error: null, readyState: 4, currentSrc: 'blob:film', networkState: 1 };
    for (const key of ['paused', 'error', 'readyState', 'currentSrc', 'networkState']) {
        Object.defineProperty(video, key, { get: () => state[key] });
    }
    Object.defineProperty(video, 'duration', { get: () => length });
    Object.defineProperty(video, 'currentTime', { get: () => state.time, set: value => { state.time = value; } });
    (globalThis.videos ||= {})[id] = {
        tick(seconds) { state.time += seconds; video.dispatchEvent(new Event('timeupdate')); },
        set(patch) { Object.assign(state, patch); },
        fire(type) { video.dispatchEvent(new Event(type)); }
    };
}, { id, length: duration });

async function startFilm(frame) {
    await fakeVideo(frame, { id: 'film', duration: 2700 });
    await frame.evaluate(() => { for (let index = 0; index < 6; index++) videos.film.tick(0.5); });
}

(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const broken = await openFrame(browser);
        await startFilm(broken.frame);
        await broken.page.waitForTimeout(100);
        assert.equal((await broken.reports('PLAYER_PLAYBACK_STARTED')).length, 1);
        await broken.frame.evaluate(() => { videos.film.set({ error: { code: 3 }, readyState: 1 }); videos.film.fire('error'); });
        await broken.page.waitForTimeout(400);
        assert.equal((await broken.reports('PLAYER_PLAYBACK_FAILED')).length, 0, 'an error is looked at again before it is reported');
        await broken.page.waitForTimeout(800);
        const failed = await broken.reports('PLAYER_PLAYBACK_FAILED');
        assert.equal(failed.length, 1);
        assert.equal(failed[0].reason, 'media-error');
        assert.equal(failed[0].position, 3, 'where the film had got to');
        await broken.frame.evaluate(() => videos.film.fire('error'));
        await broken.page.waitForTimeout(1200);
        assert.equal((await broken.reports('PLAYER_PLAYBACK_FAILED')).length, 1, 'once per start');
        await broken.page.close();

        const recovered = await openFrame(browser);
        await startFilm(recovered.frame);
        await recovered.frame.evaluate(() => { videos.film.set({ error: { code: 3 }, readyState: 1 }); videos.film.fire('error'); });
        await recovered.page.waitForTimeout(300);
        await recovered.frame.evaluate(() => videos.film.set({ error: null, readyState: 4 }));
        await recovered.page.waitForTimeout(1200);
        assert.equal((await recovered.reports('PLAYER_PLAYBACK_FAILED')).length, 0, 'a video that plays again is left alone');
        await recovered.page.close();

        const emptied = await openFrame(browser);
        await startFilm(emptied.frame);
        await emptied.frame.evaluate(() => { videos.film.set({ readyState: 0, currentSrc: '', networkState: 0, paused: true }); videos.film.fire('emptied'); });
        await emptied.page.waitForTimeout(1900);
        const lost = await emptied.reports('PLAYER_PLAYBACK_FAILED');
        assert.equal(lost.length, 1, 'a stream that is gone for good is reported');
        assert.equal(lost[0].reason, 'source-emptied');
        // The host's next start (another episode) can be reported again.
        await emptied.start();
        await emptied.page.waitForTimeout(100);
        await emptied.frame.evaluate(() => { videos.film.set({ readyState: 4, currentSrc: 'blob:next', networkState: 1, paused: false }); for (let index = 0; index < 6; index++) videos.film.tick(0.5); });
        await emptied.frame.evaluate(() => { videos.film.set({ error: { code: 2 }, readyState: 0 }); videos.film.fire('error'); });
        await emptied.page.waitForTimeout(1200);
        assert.equal((await emptied.reports('PLAYER_PLAYBACK_FAILED')).length, 2, 'a new start is watched afresh');
        await emptied.page.close();

        const nextEpisode = await openFrame(browser);
        await startFilm(nextEpisode.frame);
        await nextEpisode.frame.evaluate(() => { videos.film.set({ readyState: 0, currentSrc: '', networkState: 0 }); videos.film.fire('emptied'); });
        await nextEpisode.page.waitForTimeout(300);
        await nextEpisode.frame.evaluate(() => videos.film.set({ readyState: 3, currentSrc: 'blob:episode-2', networkState: 2 }));
        await nextEpisode.page.waitForTimeout(1900);
        assert.equal((await nextEpisode.reports('PLAYER_PLAYBACK_FAILED')).length, 0, 'the provider loading the next episode is no failure');
        await nextEpisode.page.close();

        const advert = await openFrame(browser);
        await fakeVideo(advert.frame, { id: 'film', duration: 2700 });
        await advert.frame.evaluate(() => videos.film.set({ paused: true }));
        await fakeVideo(advert.frame, { id: 'ad', duration: 30 });
        await advert.frame.evaluate(() => { for (let index = 0; index < 8; index++) videos.ad.tick(0.25); });
        await advert.page.waitForTimeout(100);
        assert.equal((await advert.reports('PLAYER_START_PROGRESS')).length, 1, 'an advert before the film is progress, throttled');
        assert.equal((await advert.reports('PLAYER_PLAYBACK_STARTED')).length, 0, 'and never the start');
        await advert.page.close();

        const slow = await openFrame(browser);
        await slow.frame.addScriptTag({ content: guard });
        await fakeVideo(slow.frame, { id: 'film', duration: 2700 });
        const load = (status, type) => slow.frame.evaluate(([code, kind]) => new Promise(resolve => {
            const request = new XMLHttpRequest();
            request.open('GET', `/stream/${code}`);
            request.responseType = kind;
            request.onloadend = () => setTimeout(resolve, 100);
            request.send();
        }), [status, type]);
        const progress = async () => (await slow.reports('PLAYER_START_PROGRESS')).length;
        await slow.frame.evaluate(() => videos.film.set({ paused: true, readyState: 0, networkState: 2 }));
        await load(403, 'arraybuffer');
        await load(200, 'text');
        assert.equal(await progress(), 0, 'a refused fragment and another request are no progress');
        await load(200, 'arraybuffer');
        await load(200, 'arraybuffer');
        assert.equal(await progress(), 1, 'a fragment on its way is progress, throttled');
        await slow.page.close();

        console.log('Player cleaner playback failure: a started film that fails or loses its stream is reported once per start; adverts and loading fragments before it are progress.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
