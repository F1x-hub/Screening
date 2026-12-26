const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

// A provider frame (Venom's `/?kp=` address, as Ex-FS opens it) inside a host page:
// what the cleaner reports to the host on pause and seek, and how it applies the
// host's RESTORE_PROGRESS.
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const scripts = [
    'src/shared/services/player/PlayerSettingsMenu.js',
    'src/shared/services/player/PlayerMediaControls.js',
    'src/shared/services/player/PlayerGhostPreview.js',
    'content-scripts/player-cleaner.js'
].map(read);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            const body = url.pathname === '/host.html'
                ? '<iframe id="frame" src="/?kp=75871&token=site" style="width:640px;height:360px"></iframe>'
                : '<div id="videoContainer" class="video-container"></div>';
            return route.fulfill({ contentType: 'text/html', body });
        });

        const openFrame = async () => {
            await page.goto('http://localhost:9876/host.html');
            await page.evaluate(() => {
                window.reports = [];
                window.addEventListener('message', event => {
                    if (event.data?.type === 'UPDATE_WATCHING_PROGRESS') window.reports.push(event.data);
                });
            });
            const frame = await (await page.waitForSelector('#frame')).contentFrame();
            await frame.waitForLoadState();
            await frame.evaluate(() => {
                // No extension id: the cleaner then talks to its parent without an origin check.
                window.chrome = { runtime: { getURL: () => 'data:text/javascript,' } };
                localStorage.clear();
            });
            for (const content of scripts) await frame.addScriptTag({ content });
            return frame;
        };

        const mountVideo = (frame, { currentTime = 0, duration = 7000, readyState = 1 } = {}) => frame.evaluate(
            ({ currentTime, duration, readyState }) => {
                const container = document.getElementById('videoContainer');
                container.innerHTML = '';
                const video = document.createElement('video');
                let time = currentTime;
                let state = readyState;
                Object.defineProperty(video, 'duration', { configurable: true, get: () => duration });
                Object.defineProperty(video, 'readyState', { configurable: true, get: () => state });
                Object.defineProperty(video, 'currentTime', { configurable: true, get: () => time, set: value => { time = value; } });
                window.setReadyState = value => { state = value; };
                window.testVideo = video;
                container.appendChild(video);
                video.src = 'data:video/mp4;base64,AAAA';
                window.MovieExtension_PlayerCleaner._test.replacePlayerForTest();
            },
            { currentTime, duration, readyState }
        );
        const reports = () => page.evaluate(() => window.reports.map(report => report.timestamp));
        const restore = data => page.evaluate(message => {
            document.getElementById('frame').contentWindow.postMessage({ type: 'RESTORE_PROGRESS', ...message }, '*');
        }, data);

        // 1. Seek to 5:00 and pause: the host hears the new place at once, not the
        //    pre-seek time 30 s later (KinoGo Allplay kept 780, Alloha 1138).
        let frame = await openFrame();
        await mountVideo(frame, { currentTime: 0, readyState: 0 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await frame.evaluate(() => {
            testVideo.currentTime = 780;
            testVideo.dispatchEvent(new Event('timeupdate'));
        });
        await wait(50);
        assert.deepEqual(await reports(), [780], 'the first periodic report goes out');
        await frame.evaluate(() => {
            testVideo.currentTime = 300;
            testVideo.dispatchEvent(new Event('seeked'));
            testVideo.dispatchEvent(new Event('timeupdate'));
        });
        await wait(50);
        assert.deepEqual(await reports(), [780], 'a seek waits for the scrubbing to settle and the periodic report is still throttled');
        await wait(1200);
        assert.deepEqual(await reports(), [780, 300], 'the settled seek is reported');
        await frame.evaluate(() => {
            testVideo.currentTime = 302;
            testVideo.dispatchEvent(new Event('pause'));
        });
        await wait(50);
        assert.deepEqual(await reports(), [780, 300, 302], 'a pause reports the current time at once');

        await frame.evaluate(() => {
            testVideo.currentTime = 3;
            testVideo.dispatchEvent(new Event('pause'));
        });
        await wait(50);
        assert.deepEqual(await reports(), [780, 300, 302], 'a pause in the first seconds does not overwrite a saved position');

        // 2. A film's saved position (Олдбой, 1548 s) reaches a frame at "/" that keeps none itself.
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 0 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await restore({ timestamp: 1548, seasonNumber: null, episodeNumber: null });
        await frame.waitForFunction(() => testVideo.currentTime > 0);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 1538, 'the film resumes with the usual 10 s rewind');

        // A second request is applied once only, and never yanks a video already near.
        await frame.evaluate(() => { testVideo.currentTime = 1550; });
        await restore({ timestamp: 1548 });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 1550, 'a video within 20 s of the place is left alone');

        // 3. Metadata that arrives later still gets the position.
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 0, readyState: 0 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await restore({ timestamp: 900 });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 0, 'nothing is seeked before metadata');
        await frame.evaluate(() => {
            setReadyState(1);
            testVideo.dispatchEvent(new Event('loadedmetadata'));
        });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 890);

        // 4. An episode's position waits for the frame to show that episode (Allplay menus).
        frame = await openFrame();
        await frame.evaluate(() => {
            const menu = document.createElement('div');
            menu.innerHTML = `
                <div data-select="seasonType1"><div class="select__drop-item active" data-id="2">Сезон 2</div></div>
                <div data-select="episodeType1">
                    <div class="select__drop-item active" data-id="1">Серия 1</div>
                    <div class="select__drop-item" data-id="3">Серия 3</div>
                </div>`;
            document.body.appendChild(menu);
            window.markEpisode = number => document.querySelectorAll('[data-select="episodeType1"] .select__drop-item')
                .forEach(item => item.classList.toggle('active', item.dataset.id === String(number)));
        });
        await mountVideo(frame, { currentTime: 0, duration: 3000 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await restore({ timestamp: 640, seasonNumber: 2, episodeNumber: 3 });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 0, 'another episode is never seeked to this one\'s place');
        await frame.evaluate(() => {
            markEpisode(3);
            testVideo.dispatchEvent(new Event('loadedmetadata'));
        });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 630, 'the requested episode resumes once it loads');

        // 5. The provider's player remembers the film too (Collaps, VidFast): it starts from its own
        //    old place, with `played` from 0 to there, and the viewer's place still wins.
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 10105, duration: 10144, readyState: 0 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await frame.evaluate(() => Object.defineProperty(testVideo, 'played', {
            configurable: true, value: { length: 1, start: () => 0, end: () => 10105 }
        }));
        await restore({ timestamp: 142 });
        await frame.evaluate(() => {
            setReadyState(1);
            testVideo.dispatchEvent(new Event('loadedmetadata'));
        });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 132, 'the provider\'s own place is not the viewer\'s');

        // 6. Between the stored reports the host learns the time every 5 s, marked as not to be stored.
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 0 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        const tick = (time, clock) => frame.evaluate(({ time, clock }) => {
            window.startedAt ??= Date.now();
            Date.now = () => window.startedAt + clock * 1000;
            testVideo.currentTime = time;
            testVideo.dispatchEvent(new Event('timeupdate'));
        }, { time, clock });
        for (const second of [40, 42, 46, 60, 71]) await tick(second, second);
        await wait(50);
        assert.deepEqual(
            await page.evaluate(() => window.reports.map(report => [report.timestamp, report.live === true])),
            [[40, false], [46, true], [60, true], [71, false]]
        );

        console.log('✅ player host progress report tests passed');
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
