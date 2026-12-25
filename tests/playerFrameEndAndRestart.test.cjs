const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

// A provider frame inside a host page: when the cleaner reports the end of the host's
// episode (PLAYER_EPISODE_ENDED / PLAYER_EPISODE_RESUMED), that it tells the host it
// resumed a saved position (PLAYER_RESUMED), the host's «С начала» (PLAYER_RESTART), and who
// goes full screen: the frame alone, or the page that told it about itself (PLAYER_PRESENTATION).
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const scripts = [
    'src/shared/services/player/PlayerSettingsMenu.js',
    'src/shared/services/player/PlayerMediaControls.js',
    'src/shared/services/player/PlayerGhostPreview.js',
    'content-scripts/player-cleaner.js'
].map(read);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const TRACKED = ['PLAYER_EPISODE_ENDED', 'PLAYER_EPISODE_RESUMED', 'PLAYER_RESUMED', 'UPDATE_WATCHING_PROGRESS', 'PLAYER_FULLSCREEN_TOGGLE'];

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

        const openFrame = async ({ episodeMenu = false, address = '' } = {}) => {
            await page.goto('http://localhost:9876/host.html');
            if (address) await page.evaluate(src => new Promise(resolve => {
                const node = document.getElementById('frame');
                node.onload = resolve;
                node.src = src;
            }), address);
            await page.evaluate(types => {
                window.messages = [];
                window.addEventListener('message', event => {
                    if (types.includes(event.data?.type)) window.messages.push(event.data);
                });
            }, TRACKED);
            const frame = await (await page.waitForSelector('#frame')).contentFrame();
            await frame.waitForLoadState();
            await frame.evaluate(withMenu => {
                window.chrome = { runtime: { getURL: () => 'data:text/javascript,' } };
                localStorage.clear();
                if (!withMenu) return;
                const menu = document.createElement('div');
                menu.innerHTML = `
                    <div data-select="seasonType1"><div class="select__drop-item active" data-id="2">Сезон 2</div></div>
                    <div data-select="episodeType1">
                        <div class="select__drop-item active" data-id="3">Серия 3</div>
                        <div class="select__drop-item" data-id="4">Серия 4</div>
                    </div>`;
                document.body.appendChild(menu);
                window.markEpisode = number => document.querySelectorAll('[data-select="episodeType1"] .select__drop-item')
                    .forEach(item => item.classList.toggle('active', item.dataset.id === String(number)));
            }, episodeMenu);
            for (const content of scripts) await frame.addScriptTag({ content });
            return frame;
        };

        const mountVideo = (frame, { currentTime = 0, duration = 2880, readyState = 1 } = {}) => frame.evaluate(
            ({ currentTime, duration, readyState }) => {
                const container = document.getElementById('videoContainer');
                container.innerHTML = '';
                const video = document.createElement('video');
                let time = currentTime;
                let state = readyState;
                let seeking = false;
                Object.defineProperty(video, 'duration', { configurable: true, get: () => duration });
                Object.defineProperty(video, 'readyState', { configurable: true, get: () => state });
                Object.defineProperty(video, 'seeking', { configurable: true, get: () => seeking });
                Object.defineProperty(video, 'currentTime', { configurable: true, get: () => time, set: value => { time = value; } });
                window.setReadyState = value => { state = value; };
                window.testVideo = video;
                container.appendChild(video);
                video.src = 'data:video/mp4;base64,AAAA';
                window.MovieExtension_PlayerCleaner._test.replacePlayerForTest();
            },
            { currentTime, duration, readyState }
        );
        const toFrame = message => page.evaluate(data => {
            document.getElementById('frame').contentWindow.postMessage(data, '*');
        }, message);
        const messages = type => page.evaluate(kind => window.messages.filter(message => message.type === kind), type);
        const at = (frame, time, event = 'timeupdate') => frame.evaluate(({ time, event }) => {
            testVideo.currentTime = time;
            testVideo.dispatchEvent(new Event(event));
        }, { time, event });

        // 0. A film's frame mounted before its metadata: the place kept by the site comes back with
        //    the same event as the host's, and the host's (the account's) has the last word.
        {
            const address = '/embed/movie-1';
            const first = await openFrame({ address });
            await mountVideo(first, { currentTime: 0, duration: 2880 });
            await at(first, 500, 'pause');
            const [key] = await first.evaluate(() => Object.keys(localStorage).filter(name => name.startsWith('movieExtension_progress_')));
            assert.ok(key, 'the frame keeps a place of its own');
            const again = await openFrame({ address });
            await again.evaluate(name => localStorage.setItem(name, '500'), key);
            await mountVideo(again, { currentTime: 0, duration: 2880, readyState: 0 });
            await toFrame({ type: 'RESTORE_PROGRESS', timestamp: 1548 });
            await wait(50);
            await again.evaluate(() => { setReadyState(1); testVideo.dispatchEvent(new Event('loadedmetadata')); });
            await wait(50);
            assert.equal(await again.evaluate(() => testVideo.currentTime), 1538, 'the host\'s place, not the site\'s');
            assert.equal((await messages('PLAYER_RESUMED')).at(-1).timestamp, 1538, 'and the notice names it');
        }

        // 1. The host's episode S2E3, confirmed by the frame's menu: the last 3 s report
        //    its end once; a seek back undoes it; a real `ended` reports it again.
        let frame = await openFrame({ episodeMenu: true });
        await toFrame({ type: 'SET_CANONICAL_PICKER_MODE', enabled: true, seasonNumber: 2, episodeNumber: 3, providerId: 'alloha' });
        await wait(50);
        await mountVideo(frame, { currentTime: 0, duration: 2880 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await frame.evaluate(() => testVideo.dispatchEvent(new Event('loadedmetadata')));
        await at(frame, 2860);
        await wait(50);
        assert.equal((await messages('PLAYER_EPISODE_ENDED')).length, 0, '20 s before the end is not the end');
        await at(frame, 2878);
        await at(frame, 2879);
        await wait(50);
        let ended = await messages('PLAYER_EPISODE_ENDED');
        assert.equal(ended.length, 1, 'reported once');
        assert.deepEqual(
            [ended[0].reason, ended[0].seasonNumber, ended[0].episodeNumber, ended[0].duration, ended[0].providerId],
            ['near-end', 2, 3, 2880, 'alloha']
        );
        await at(frame, 1200, 'seeked');
        await wait(50);
        assert.equal((await messages('PLAYER_EPISODE_RESUMED')).length, 1, 'a seek back takes the end back');
        await at(frame, 2880, 'ended');
        await wait(50);
        ended = await messages('PLAYER_EPISODE_ENDED');
        assert.equal(ended.length, 2);
        assert.equal(ended[1].reason, 'ended');

        // 2. The frame playing another episode than the host's never reports its end
        //    as the host's (the provider moved on, or has not reached the episode yet).
        frame = await openFrame({ episodeMenu: true });
        await toFrame({ type: 'SET_CANONICAL_PICKER_MODE', enabled: true, seasonNumber: 2, episodeNumber: 4, providerId: 'alloha' });
        await wait(50);
        await mountVideo(frame, { currentTime: 0, duration: 2880 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await frame.evaluate(() => testVideo.dispatchEvent(new Event('loadedmetadata')));
        await at(frame, 2880, 'ended');
        await wait(50);
        assert.equal((await messages('PLAYER_EPISODE_ENDED')).length, 0, 'another episode, no end');

        // 3. Outside canonical mode (no host episode) and for short media nothing is reported.
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 0, duration: 2880 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await at(frame, 2880, 'ended');
        await wait(50);
        assert.equal((await messages('PLAYER_EPISODE_ENDED')).length, 0, 'no host episode, no end');

        // 3b. VidLink and VidFast have no menus: the frame's address names the episode. The host's
        //     place is used only for that episode, reports carry it, and its end is told.
        frame = await openFrame({ address: '/tv/1399/1/2' });
        await mountVideo(frame, { currentTime: 0, duration: 2880 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await frame.evaluate(() => testVideo.dispatchEvent(new Event('loadedmetadata')));
        await toFrame({ type: 'RESTORE_PROGRESS', timestamp: 1548, seasonNumber: 1, episodeNumber: 3 });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 0, 'the place of another episode');
        await toFrame({ type: 'RESTORE_PROGRESS', timestamp: 1548, seasonNumber: 1, episodeNumber: 2 });
        await frame.waitForFunction(() => testVideo.currentTime > 0);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 1538);
        await at(frame, 1600, 'pause');
        await wait(50);
        const report = (await messages('UPDATE_WATCHING_PROGRESS')).at(-1);
        assert.deepEqual([report.season, report.episode, report.timestamp], [1, 2, 1600]);
        await at(frame, 2878);
        await wait(50);
        ended = await messages('PLAYER_EPISODE_ENDED');
        assert.deepEqual(ended.map(message => [message.seasonNumber, message.episodeNumber]), [[1, 2]], 'its end is told');

        // 4. A resumed saved position is told to the host for its «Продолжаем с …».
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 0, duration: 7000 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await toFrame({ type: 'RESTORE_PROGRESS', timestamp: 1548 });
        await frame.waitForFunction(() => testVideo.currentTime > 0);
        assert.deepEqual((await messages('PLAYER_RESUMED')).map(message => message.timestamp), [1538]);

        // 5. «С начала» on a playing film goes back to 0, and a later resume is skipped.
        await toFrame({ type: 'PLAYER_RESTART', seasonNumber: null, episodeNumber: null });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 0, 'started over');
        await toFrame({ type: 'RESTORE_PROGRESS', timestamp: 1548 });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 0, 'no resume while the restart lasts');

        // 6. «С начала» before the media loads: neither the saved place nor the host's
        //    position is used when it arrives.
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 0, duration: 7000, readyState: 0 });
        await frame.waitForSelector('.native-player-wrapper', { state: 'attached' });
        await toFrame({ type: 'PLAYER_RESTART' });
        await toFrame({ type: 'RESTORE_PROGRESS', timestamp: 900 });
        await wait(50);
        await frame.evaluate(() => {
            setReadyState(1);
            testVideo.dispatchEvent(new Event('loadedmetadata'));
        });
        await wait(50);
        assert.equal(await frame.evaluate(() => testVideo.currentTime), 0, 'the film starts at 0');
        assert.equal((await messages('PLAYER_RESUMED')).length, 0);

        // 7. Full screen. On a site of its own the frame takes it itself; the extension's page is
        //    asked instead, so its cards stay over the picture, and the button follows the page.
        frame = await openFrame();
        await mountVideo(frame, { currentTime: 0, duration: 7000 });
        await frame.waitForSelector('.mre-fullscreen-button', { state: 'attached' });
        await frame.evaluate(() => {
            window.asked = 0;
            Element.prototype.requestFullscreen = async () => { window.asked += 1; };
        });
        const button = () => frame.evaluate(() => {
            const node = document.querySelector('.mre-fullscreen-button');
            return [node.title, node.getAttribute('aria-label'), node.querySelector('svg').dataset.icon];
        });
        const press = () => frame.evaluate(() => document.querySelector('.mre-fullscreen-button').click());
        assert.deepEqual(await button(), ['Полный экран', 'Полный экран', 'FULLSCREEN']);
        await press();
        await wait(50);
        assert.deepEqual([await frame.evaluate(() => window.asked), (await messages('PLAYER_FULLSCREEN_TOGGLE')).length], [1, 0]);
        await toFrame({ type: 'PLAYER_PRESENTATION', mini: false, fullscreen: false });
        await wait(50);
        await press();
        await wait(50);
        assert.deepEqual([await frame.evaluate(() => window.asked), (await messages('PLAYER_FULLSCREEN_TOGGLE')).length], [1, 1]);
        await toFrame({ type: 'PLAYER_PRESENTATION', mini: false, fullscreen: true });
        await wait(50);
        assert.deepEqual(await button(), ['Выйти из полного экрана', 'Выйти из полного экрана', 'FULLSCREEN_EXIT']);

        console.log('✅ player frame end and restart tests passed');
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
