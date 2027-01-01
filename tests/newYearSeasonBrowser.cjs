/**
 * The New Year season in a real browser, on the built extension with a pinned clock.
 *
 *     npm run build && npm run test:new-year-browser
 *     SCREENSHOT_DIR=some/folder npm run test:new-year-browser    keeps screenshots
 *
 * Needs no emulators: the page runs as a guest, TMDB traffic is answered locally and
 * every other host stays blocked by the harness.
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { launchExtensionContext } = require('./helpers/extensionContext.cjs');
const { installInitScripts } = require('./e2e/lib/initScripts.cjs');
const { installTmdb } = require('./e2e/lib/externalWorld.cjs');
const config = require('./e2e/lib/config.cjs');

const SHOTS = process.env.SCREENSHOT_DIR || '';
const HOME = 'src/pages/home/home.html';

async function withExtension({ date, viewport = { width: 1920, height: 1080 } }, run) {
    const harness = await launchExtensionContext({
        extensionPath: config.EXTENSION_PATH,
        fixtureOrigin: config.AUTH_ORIGIN,
        additionalFixtureOrigins: [config.FIRESTORE_ORIGIN],
        contextOptions: { viewport, timezoneId: config.TIMEZONE, deviceScaleFactor: 1 }
    });
    try {
        await installInitScripts(harness.context, {
            pinnedDate: date,
            projectId: config.PROJECT_ID,
            authOrigin: config.AUTH_ORIGIN,
            firestoreHost: config.FIRESTORE_HOST,
            firestorePort: config.FIRESTORE_PORT,
            live: false
        });
        await installTmdb(harness.context);
        const page = await harness.context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        // Chrome's «ResizeObserver loop» is an event without an exception.
        await page.exposeFunction('noteLoop', message => errors.push(message));
        await page.addInitScript(() => addEventListener('error', event => {
            if (/^ResizeObserver loop/.test(event.message)) window.noteLoop(event.message);
        }, true));
        await run(page, url => `chrome-extension://${harness.extensionId}/${url}`, errors);
        await page.close();
    } finally {
        await harness.close();
    }
}

async function shot(page, name) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

/* Home starts with the strip; the sign opens from it and stays open on later visits. */
const waitForSign = async page => {
    await page.waitForSelector('.ny-strip, .ny-marquee', { timeout: 20000 });
    await page.evaluate(() => document.querySelector('.ny-strip')?.click());
    await page.waitForFunction(() => document.querySelector('.ny-marquee .ny-tree__body')?.complete
        && document.querySelector('.ny-marquee')?.dataset.layout && !document.querySelector('.ny-strip'), null, { timeout: 20000 });
};

/* Points a real pointer can click, from left to right along the pile. */
const giftPoints = page => page.evaluate(() => {
    document.querySelector('.ny-marquee').scrollIntoView({ block: 'center' });
    return [...document.querySelectorAll('.ny-gift')].map((gift, index) => {
        const box = gift.getBoundingClientRect();
        const x = box.left + parseFloat(gift.style.getPropertyValue('--ox'));
        const y = box.top + parseFloat(gift.style.getPropertyValue('--oy')) - gift.offsetHeight * 0.26;
        return { index, x, y, reachable: document.elementFromPoint(x, y)?.closest('.ny-gift') === gift };
    }).filter(point => point.reachable).sort((a, b) => a.x - b.x);
});

/* What the viewer really sees of the film card, not just its classes. */
const cardState = page => page.evaluate(() => {
    const reveal = document.querySelector('.ny-reveal');
    const style = getComputedStyle(reveal);
    const box = reveal.getBoundingClientRect();
    const poster = document.querySelector('.ny-reveal__poster');
    return {
        visible: style.visibility === 'visible' && Number(style.opacity) > 0.98,
        onTop: !!document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('.ny-reveal'),
        open: [...document.querySelectorAll('.ny-gift')].flatMap((gift, index) => (gift.getAttribute('aria-expanded') === 'true' ? [index] : [])),
        title: document.querySelector('.ny-reveal__title').textContent,
        href: document.querySelector('.ny-reveal__card').getAttribute('href') || '',
        posterShown: getComputedStyle(poster).display !== 'none' && poster.complete && poster.naturalWidth > 0
    };
});

function assertCardHolds(state, index, label) {
    assert.deepEqual(state.open, [index], `${label}: the gift must stay open`);
    assert.ok(state.visible, `${label}: the film card must be visible, not an empty gift`);
    assert.ok(state.onTop, `${label}: the film card must be on top`);
    assert.ok(state.title, `${label}: the film card must name a film`);
    assert.match(state.href, /resolveTmdbId=\d+/, `${label}: the film card must lead to the film`);
    assert.ok(state.posterShown, `${label}: the film card must show its poster`);
}

async function main() {
    // In season, before midnight: sign, countdown, tree, gifts, snow, sky, Santa.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        await page.waitForTimeout(4500);
        const state = await page.evaluate(() => ({
            season: document.documentElement.dataset.season,
            layout: document.querySelector('.ny-marquee').dataset.layout,
            oldBanner: document.getElementById('season-banner').hidden,
            title: document.querySelector('.ny-marquee__title').textContent,
            days: document.querySelector('.ny-leader__num').textContent,
            daysUnit: document.querySelector('.ny-leader__unit').textContent,
            digits: document.querySelectorAll('.ny-flip').length,
            gifts: document.querySelectorAll('.ny-gift').length,
            loadedGifts: [...document.querySelectorAll('.ny-gift img')].filter(img => img.complete && img.naturalWidth > 0).length,
            sky: !!document.querySelector('.ny-sky'),
            snow: !!document.querySelector('#seasonalDecor .ny-fx'),
            piles: !!document.querySelector('.ny-piles canvas'),
            wings: document.querySelectorAll('.ny-wing__layer').length,
            logo: !!document.querySelector('.nav-logo .season-logo__heap'),
            font: document.fonts.check('58px "Poiret One"', 'Новогодний'),
            docOverflow: document.documentElement.scrollWidth - innerWidth
        }));
        assert.equal(state.season, 'newyear');
        assert.equal(state.layout, 'wide');
        assert.equal(state.oldBanner, true);
        assert.equal(state.title, 'Новогодний сеанс');
        assert.equal(state.days, '11');
        assert.equal(state.daysUnit, 'дней');
        assert.equal(state.digits, 6);
        assert.equal(state.gifts, 12);
        assert.equal(state.loadedGifts, 24);
        assert.ok(state.sky && state.snow && state.piles && state.logo);
        assert.equal(state.wings, 4);
        assert.ok(state.font, 'the bundled title font must load');
        assert.ok(state.docOverflow <= 0, `the page must not scroll sideways (${state.docOverflow}px)`);
        await shot(page, 'dark-1920');

        // A digit really flips: one second later the seconds run a flip animation.
        const flipped = await page.evaluate(async () => {
            const flips = [...document.querySelectorAll('.ny-flip')];
            const last = flips[flips.length - 1];
            await new Promise(resolve => {
                const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
                observer.observe(last, { attributes: true, attributeFilter: ['class'] });
            });
            return last.querySelector('.ny-flip__flap--top').getAnimations().map(a => a.animationName);
        });
        assert.match(flipped[0], /^ny-flip-top-/);

        // A gift opens with a film from the catalogue, and closes again.
        const opened = await page.evaluate(async () => {
            const gift = document.querySelectorAll('.ny-gift')[4];
            const box = gift.getBoundingClientRect();
            const el = document.elementFromPoint(box.left + +gift.style.getPropertyValue('--ox').replace('px', ''), box.top + +gift.style.getPropertyValue('--oy').replace('px', '') - gift.offsetHeight * 0.26);
            const hit = !!el?.closest('.ny-gift');
            gift.click();
            await new Promise(resolve => setTimeout(resolve, 1800));
            return {
                hit,
                expanded: gift.getAttribute('aria-expanded'),
                shown: document.querySelector('.ny-reveal').classList.contains('is-shown'),
                title: document.querySelector('.ny-reveal__title').textContent,
                href: document.querySelector('.ny-reveal__card').getAttribute('href') || ''
            };
        });
        assert.ok(opened.hit, 'the gift must be reachable under the pointer');
        assert.equal(opened.expanded, 'true');
        assert.ok(opened.shown);
        assert.ok(opened.title);
        assert.notEqual(opened.title, 'Выбрать случайный фильм', 'the gift must hold a film when the catalogue answers');
        assert.match(opened.href, /movie-details\.html\?resolveTmdbId=\d+/);
        await shot(page, 'gift-open');
        await page.evaluate(() => document.querySelector('.ny-reveal__close').click());
        await page.waitForTimeout(1200);
        assert.equal(await page.evaluate(() => document.querySelector('.ny-reveal').classList.contains('is-shown')), false);

        // Every gift shares one card, and a gift that is still closing must not take it
        // from the next one: that left an open gift with nothing inside.
        const points = await giftPoints(page);
        const first = points[0], last = points[points.length - 1];
        assert.ok(last.x - first.x > 300, 'the two gifts must be far enough apart for the card not to cover them');
        const closeCard = () => page.evaluate(() => document.querySelector('.ny-reveal__close').click());

        await page.mouse.click(first.x, first.y);
        await page.waitForTimeout(500);
        await page.mouse.click(last.x, last.y);
        await page.waitForTimeout(1600);
        assertCardHolds(await cardState(page), last.index, 'another gift opened while one was open');
        await shot(page, 'gift-switched');

        await closeCard();
        await page.waitForTimeout(250);
        await page.mouse.click(last.x, last.y);
        await page.waitForTimeout(1600);
        assertCardHolds(await cardState(page), last.index, 'the same gift opened again while closing');

        const titleBox = await page.evaluate(() => {
            const box = document.querySelector('.ny-marquee__title').getBoundingClientRect();
            return { x: box.left + 40, y: box.top + box.height / 2 };
        });
        await page.mouse.click(titleBox.x, titleBox.y);
        await page.waitForTimeout(200);
        await page.mouse.click(first.x, first.y);
        await page.waitForTimeout(1600);
        assertCardHolds(await cardState(page), first.index, 'a gift opened right after a click outside');

        await page.mouse.click(last.x, last.y);
        await page.waitForTimeout(200);
        await closeCard();
        await page.waitForTimeout(1600);
        const closedCard = await cardState(page);
        assert.deepEqual(closedCard.open, []);
        assert.equal(closedCard.visible, false, 'the card must go away once every gift has closed');

        // A card in flight catches no clicks, so a double click stays on the page,
        // and a card that has arrived still leads to its film.
        const homeUrl = page.url();
        await page.mouse.dblclick(first.x, first.y);
        await page.waitForTimeout(1600);
        assert.equal(page.url(), homeUrl, 'a double click on a gift must not open the film');
        await page.mouse.click(first.x, first.y);
        await page.waitForTimeout(1600);
        const arrived = await cardState(page);
        assertCardHolds(arrived, first.index, 'a gift opened after a double click');
        const cardBox = await page.evaluate(() => {
            const box = document.querySelector('.ny-reveal__card').getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        });
        await Promise.all([page.waitForURL(/movie-details\.html\?resolveTmdbId=\d+/), page.mouse.click(cardBox.x, cardBox.y)]);
        await page.goto(homeUrl);
        await waitForSign(page);
        assert.deepEqual(errors, []);

        // Scrolling does not grow the page: the snow layer stays within it.
        const growth = await page.evaluate(async () => {
            const before = document.documentElement.scrollHeight;
            scrollTo(0, 1e6);
            await new Promise(resolve => setTimeout(resolve, 500));
            const after = document.documentElement.scrollHeight;
            scrollTo(0, 0);
            return after - before;
        });
        assert.ok(growth <= 0, `scrolling must not extend the page (${growth}px)`);

        // The opt-out removes everything the season added.
        const off = await page.evaluate(async () => {
            await chrome.storage.local.set({ seasonalDecorEnabled: false });
            await new Promise(resolve => setTimeout(resolve, 100));
            const state = {
                cls: document.documentElement.classList.contains('season-newyear'),
                sky: !!document.querySelector('.ny-sky'),
                piles: !!document.querySelector('.ny-piles'),
                decor: !!document.getElementById('seasonalDecor'),
                sign: !document.getElementById('season-marquee').hidden
            };
            await chrome.storage.local.set({ seasonalDecorEnabled: true });
            return state;
        });
        assert.deepEqual(off, { cls: false, sky: false, piles: false, decor: false, sign: false });
        await page.waitForFunction(() => document.querySelector('.ny-sky'), null, { timeout: 8000 });

        // Behind the open player the snow does not produce a single frame.
        const frozen = await page.evaluate(async () => {
            const canvas = document.querySelector('#seasonalDecor .ny-fx');
            document.body.classList.add('player-modal-open');
            await new Promise(resolve => setTimeout(resolve, 200));
            const first = canvas.toDataURL();
            await new Promise(resolve => setTimeout(resolve, 700));
            const same = first === canvas.toDataURL();
            document.body.classList.remove('player-modal-open');
            await new Promise(resolve => setTimeout(resolve, 400));
            return { same, resumed: first !== canvas.toDataURL() };
        });
        assert.deepEqual(frozen, { same: true, resumed: true });

        // A theme switch gives the sky and the snow new colors and leaves the layers where they are.
        const themed = await page.evaluate(async () => {
            const sky = document.querySelector('.ny-sky'), snow = document.querySelector('.ny-fx'), pile = document.querySelector('.ny-piles canvas');
            const [skyBefore, pileBefore] = [sky.firstChild.toDataURL(), pile.toDataURL()];
            document.documentElement.classList.add('light-theme');
            await new Promise(resolve => setTimeout(resolve, 600));
            return {
                kept: sky.isConnected && snow.isConnected && document.querySelectorAll('.ny-sky, .ny-piles').length === 2,
                sky: sky.firstChild.toDataURL() !== skyBefore,
                pile: pile.toDataURL() !== pileBefore
            };
        });
        assert.deepEqual(themed, { kept: true, sky: true, pile: true });
        const signColors = await page.evaluate(() => ({
            title: getComputedStyle(document.querySelector('.ny-marquee__title')).color,
            message: getComputedStyle(document.querySelector('.ny-marquee__message')).color
        }));
        assert.equal(signColors.title, 'rgb(255, 243, 210)', 'the sign stays a night scene in the light theme');
        assert.equal(signColors.message, 'rgba(240, 244, 255, 0.82)');
        await page.waitForTimeout(1200);
        await shot(page, 'light-1920');
        assert.deepEqual(errors, []);
    });

    // The open sign follows the window's width without changing sizes inside its observer.
    await withExtension({ date: '2026-12-31T12:00:00+03:00', viewport: { width: 1600, height: 900 } }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        const seen = new Set();
        for (const width of [1200, 800, 500, 1600]) {
            await page.setViewportSize({ width, height: 900 });
            await page.waitForTimeout(700);
            const sign = await page.evaluate(() => ({ layout: document.querySelector('.ny-marquee').dataset.layout,
                frame: document.querySelector('.ny-marquee__frame').getAttribute('viewBox').split(' ')[2],
                width: String(Math.round(document.querySelector('.ny-marquee__frame').closest('.ny-view').clientWidth)) }));
            assert.equal(sign.frame, sign.width, `the frame is drawn for ${width} px`);
            seen.add(sign.layout);
        }
        assert.ok(seen.size > 1, 'the widths need more than one layout');
        assert.deepEqual(errors, []);
    });

    // The sign's link opens the catalogue on the season's keyword.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        const requests = [];
        page.on('request', request => {
            const decoded = decodeURIComponent(request.url());
            if (decoded.includes('/discover/')) requests.push(decoded);
        });
        await page.goto(url('src/pages/catalog/catalog.html?category=films&keyword=207317'));
        await page.waitForFunction(() => document.querySelectorAll('.movie-card-component').length > 0, null, { timeout: 20000 });
        await page.waitForTimeout(3000);
        assert.ok(requests.some(item => item.includes('with_keywords=207317')), 'the catalogue must ask for the keyword');
        assert.match(page.url(), /keyword=207317/);
        assert.equal(await page.textContent('#catalogTitle'), 'Новогодние фильмы');
        const skyShows = await page.evaluate(() => getComputedStyle(document.querySelector('.catalog-page')).backgroundColor);
        assert.equal(skyShows, 'rgba(0, 0, 0, 0)', 'the sky must show through the page root');
        await shot(page, 'catalog-1920');

        // A pressed card is scaled down (dragging its row takes away the hover that hides
        // the press). Its snow is not rebuilt for that width, or the frame never ends.
        const frozen = new Promise(resolve => setTimeout(() => resolve('frozen'), 8000));
        const pressed = page.evaluate(async () => {
            const card = document.querySelector('.movie-card-component');
            card.scrollIntoView({ block: 'center' });
            await new Promise(resolve => setTimeout(resolve, 500));
            card.style.transition = 'none';
            card.style.transform = 'scale(0.98)';
            let frames = 0;
            const started = performance.now();
            await new Promise(resolve => {
                const tick = () => (++frames >= 30 ? resolve() : requestAnimationFrame(tick));
                requestAnimationFrame(tick);
            });
            card.style.transform = '';
            return Math.round(performance.now() - started);
        });
        const pressedMs = await Promise.race([pressed, frozen]);
        if (pressedMs === 'frozen') {
            // Closing a frozen page never returns: fail now instead of hanging the run.
            console.error('A scaled card froze the page: its snow pile is rebuilt in an endless loop');
            process.exit(1);
        }
        assert.ok(pressedMs < 3000, `30 frames with a pressed card took ${pressedMs} ms`);
        assert.deepEqual(errors, []);
    });

    // A page open at midnight on 14 December turns into the season by itself, the bar's logo included.
    await withExtension({ date: '2026-12-14T23:59:52+03:00' }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await page.waitForSelector('#navLogo .season-logo', { state: 'attached', timeout: 20000 });
        const before = await page.evaluate(() => ({
            season: document.documentElement.classList.contains('season-newyear'),
            logo: getComputedStyle(document.querySelector('#navLogo .nav-logo-image--default')).display
        }));
        assert.deepEqual(before, { season: false, logo: 'block' }, 'no season before midnight');
        await page.waitForFunction(() => document.documentElement.classList.contains('season-newyear'), null, { timeout: 15000 });
        await waitForSign(page);
        const after = await page.evaluate(() => {
            const marks = document.querySelectorAll('#navLogo .season-logo');
            return {
                marks: marks.length,
                newYearMark: !!marks[0]?.querySelector('.season-logo__snow'),
                shown: getComputedStyle(marks[0]).display,
                defaultLogo: getComputedStyle(document.querySelector('#navLogo .nav-logo-image--default')).display,
                days: document.querySelector('.ny-leader__num')?.textContent
            };
        });
        assert.deepEqual(after, { marks: 1, newYearMark: true, shown: 'block', defaultLogo: 'none', days: '16' });
        await shot(page, 'midnight-15dec');
        assert.deepEqual(errors, []);
    });

    // Reduced motion: one still picture, the tree already lit, gifts still open.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(url(HOME));
        await waitForSign(page);
        await page.waitForTimeout(2500);
        // The neon title and the flip board stand still: their rules must not outrank the reduced-motion block.
        const motion = await page.evaluate(() => ({
            title: getComputedStyle(document.querySelector('.ny-marquee__title')).animationName,
            flaps: [...document.querySelectorAll('.ny-flip__flap')].map(el => getComputedStyle(el).animationName).filter(name => name !== 'none'),
            shades: [...document.querySelectorAll('.ny-flip__half')].map(el => getComputedStyle(el, '::after').animationName).filter(name => name !== 'none')
        }));
        assert.deepEqual(motion, { title: 'none', flaps: [], shades: [] });
        const state = await page.evaluate(async () => {
            const picture = () => ['.ny-tree__live', '.ny-sky__aurora', '.ny-marquee__aurora canvas', '.ny-piles canvas']
                .map(selector => document.querySelector(selector).toDataURL()).join();
            const first = picture();
            await new Promise(resolve => setTimeout(resolve, 900));
            const gift = document.querySelector('.ny-gift');
            // A click without a pointer (detail 0) is what Enter and Space produce.
            gift.click();
            await new Promise(resolve => setTimeout(resolve, 300));
            return {
                still: first === picture(),
                falling: !!document.querySelector('.ny-fx, .ny-flight'),
                opened: document.querySelector('.ny-reveal').classList.contains('is-shown'),
                focusInCard: document.activeElement === document.querySelector('.ny-reveal__card')
            };
        });
        assert.deepEqual(state, { still: true, falling: false, opened: true, focusInCard: true });
        await shot(page, 'reduced-motion');
        await page.keyboard.press('Escape');
        const closed = await page.evaluate(() => ({
            shown: document.querySelector('.ny-reveal').classList.contains('is-shown'),
            focusOnGift: document.activeElement === document.querySelector('.ny-gift')
        }));
        assert.deepEqual(closed, { shown: false, focusOnGift: true }, 'Escape closes the gift and gives the focus back');
        await page.evaluate(() => document.querySelector('.ny-gift').click());
        const swapped = await page.evaluate(() => {
            document.querySelector('.ny-marquee__collapse').click();
            return {
                sign: !!document.querySelector('.ny-marquee'),
                strip: !!document.querySelector('.ny-strip'),
                lamps: getComputedStyle(document.querySelector('.ny-strip__lamps'), '::before').animationName,
                title: getComputedStyle(document.querySelector('.ny-strip__title')).animationName
            };
        });
        assert.deepEqual(swapped, { sign: false, strip: true, lamps: 'none', title: 'none' });
        assert.deepEqual(errors, []);
    });

    // 1 January: the greeting, no countdown.
    await withExtension({ date: '2027-01-01T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        await page.waitForTimeout(3000);
        const state = await page.evaluate(() => ({
            title: document.querySelector('.ny-marquee__title').textContent,
            count: getComputedStyle(document.querySelector('.ny-count')).display
        }));
        assert.equal(state.title, 'С Новым годом!');
        assert.equal(state.count, 'none');
        await shot(page, 'first-of-january');
        await page.click('.ny-marquee__collapse');
        await page.waitForSelector('.ny-marquee', { state: 'detached', timeout: 3000 });
        assert.equal(await page.textContent('.ny-strip__title'), 'С Новым годом!');
        assert.equal(await page.textContent('.ny-strip__left'), 'В каждом подарке спрятан фильм');
        assert.deepEqual(errors, []);
    });

    // After the window: nothing of the season is loaded.
    await withExtension({ date: '2027-01-15T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await page.waitForTimeout(2500);
        const state = await page.evaluate(() => ({
            season: document.documentElement.dataset.season || '',
            scripts: [...document.scripts].filter(s => s.src.includes('/seasonal/')).length,
            sky: !!document.querySelector('.ny-sky')
        }));
        assert.deepEqual(state, { season: '', scripts: 0, sky: false });
        assert.deepEqual(errors, []);
    });

    // A card is never blank: it says so while the film is on its way, and an answer that
    // failed is asked for again by the next gift.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        let answerMode = 'fail';
        let release;
        const released = new Promise(resolve => { release = resolve; });
        await page.route(/with_keywords/, async route => {
            if (answerMode === 'fail') return route.abort();
            await released;
            return route.fallback();
        });
        await page.goto(url(HOME));
        await waitForSign(page);
        const points = await giftPoints(page);
        const first = points[0], last = points[points.length - 1];

        await page.mouse.click(first.x, first.y);
        await page.waitForTimeout(1600);
        const failed = await cardState(page);
        assert.ok(failed.visible);
        assert.equal(failed.title, 'Выбрать случайный фильм');
        assert.match(failed.href, /random\.html/);
        assert.equal(failed.posterShown, false);

        answerMode = 'hold';
        await page.mouse.click(last.x, last.y);
        await page.waitForTimeout(1600);
        const waiting = await cardState(page);
        assert.ok(waiting.visible);
        assert.equal(waiting.title, 'Ищем фильм…');
        assert.equal(waiting.href, '');
        assert.equal(waiting.posterShown, false);

        release();
        await page.waitForFunction(() => document.querySelector('.ny-reveal__card').getAttribute('href'), null, { timeout: 10000 });
        await page.waitForFunction(() => document.querySelector('.ny-reveal__poster').naturalWidth > 0, null, { timeout: 10000 });
        assertCardHolds(await cardState(page), last.index, 'the film that arrived late');
        assert.deepEqual(errors, []);
    });

    // Links on the sign keep their own colors under the pointer, in both themes: the page's
    // general link color cannot be read on the gold button or over a poster.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        const color = selector => page.evaluate(target => getComputedStyle(document.querySelector(target)).color, selector);
        for (const light of [false, true]) {
            const theme = light ? 'light' : 'dark';
            await page.evaluate(on => document.documentElement.classList.toggle('light-theme', on), light);
            await page.waitForTimeout(800);
            await page.mouse.move(5, 5);
            await page.hover('.ny-marquee__cta');
            await page.waitForTimeout(300);
            assert.equal(await color('.ny-marquee__cta'), 'rgb(27, 18, 5)', `the button's label must stay dark under the pointer (${theme})`);
            await shot(page, `cta-hover-${theme}`);

            const points = await giftPoints(page);
            await page.mouse.click(points[0].x, points[0].y);
            await page.waitForTimeout(1500);
            await page.hover('.ny-reveal__card');
            await page.waitForTimeout(300);
            assert.equal(await color('.ny-reveal__title'), 'rgb(250, 250, 250)', `the film's name must stay light under the pointer (${theme})`);
            await shot(page, `card-hover-${theme}`);
            await page.evaluate(() => document.querySelector('.ny-reveal__close').click());
            await page.waitForTimeout(1200);
        }
        assert.deepEqual(errors, []);
    });

    // The tree carries many kinds of ornament, angels among them, and none melts into its
    // warm light. The share of yellow is measured on the painted ornament itself.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        const tree = await page.evaluate(() => {
            const { NyOrnaments, NyTree } = window;
            const yellowShare = ornament => {
                const { canvas } = NyOrnaments.sprite(ornament, 2);
                const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
                let solid = 0, yellow = 0;
                for (let i = 0; i < data.length; i += 4) {
                    if (data[i + 3] < 200) continue;
                    solid += 1;
                    const r = data[i], g = data[i + 1], b = data[i + 2];
                    const max = Math.max(r, g, b), min = Math.min(r, g, b);
                    if (max < 110 || (max - min) / max < 0.35 || b === max) continue;
                    const hue = r === max ? 60 * (g - b) / (max - min) : 60 * (2 + (b - r) / (max - min));
                    if (hue >= 28 && hue <= 72) yellow += 1;
                }
                return solid ? yellow / solid : -1;
            };
            const width = document.querySelector('.ny-tree__live').clientWidth;
            const dressed = NyOrnaments.dress(NyTree.treeLayout(width).ornaments);
            const shares = dressed.map(ornament => ({ name: `${ornament.type}:${ornament.tone || ''}`, share: yellowShare(ornament) }));
            NyOrnaments.GLASS.gold = [228, 168, 54];
            const control = yellowShare({ type: 'ball', tone: 'gold', deco: 'plain', R: 12, len: 5, seed: 1 });
            delete NyOrnaments.GLASS.gold;
            return {
                total: dressed.length,
                kinds: new Set(dressed.map(ornament => ornament.type)).size,
                angels: dressed.filter(ornament => ornament.type === 'angel').length,
                blank: shares.filter(item => item.share < 0).map(item => item.name),
                yellow: shares.filter(item => item.share > 0.15).map(item => `${item.name} ${item.share.toFixed(2)}`),
                control
            };
        });
        assert.ok(tree.control > 0.5, `the measure must catch a gold ball (${tree.control})`);
        assert.ok(tree.kinds >= 12, `the tree needs variety, it has ${tree.kinds} kinds of ornament`);
        assert.ok(tree.angels >= 2, 'the tree needs its angels');
        assert.deepEqual(tree.blank, []);
        assert.deepEqual(tree.yellow, [], 'no ornament may melt into the warm light');
        await page.evaluate(() => document.querySelector('.ny-marquee').scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(4200);
        await shot(page, 'tree-lit');
        assert.deepEqual(errors, []);
    });

    // On every page the sky shows through: nothing in the page's flow paints over it.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        const pages = ['home/home.html', 'random/random.html', 'catalog/catalog.html', 'search/search.html', 'ratings/ratings.html',
            'bookmarks/bookmarks.html', 'calendar/calendar.html', 'profile/profile.html',
            'settings/settings.html', 'person-details/person-details.html?id=1', 'movie-details/movie-details.html?movieId=656',
            'admin/admin.html', 'live/live.html'];
        const visits = ['light', 'dark'].flatMap(theme => pages.map(target => [theme, target]));
        for (const [theme, target] of visits) {
            if (target === pages[0]) {
                await page.goto(url(HOME));
                await page.evaluate(id => localStorage.setItem('movieExtensionTheme', id), theme);
            }
            await page.goto(url(`src/pages/${target}`));
            await page.waitForTimeout(1800);
            const state = await page.evaluate(() => {
                const opaque = color => {
                    const parts = (color.match(/rgba?\(([^)]+)\)/)?.[1] || '').split(/[ ,/]+/).filter(Boolean).map(Number);
                    return parts.length > 0 && (parts.length < 4 || parts[3] > 0.5);
                };
                const covers = [...document.body.querySelectorAll('*')].filter(el => {
                    if (el.closest('.ny-sky, .ny-piles, #seasonalDecor')) return false;
                    const style = getComputedStyle(el);
                    if (style.position === 'fixed' || style.display === 'none' || style.visibility === 'hidden') return false;
                    const box = el.getBoundingClientRect();
                    return box.width >= innerWidth * 0.8 && box.height >= 240 && opaque(style.backgroundColor);
                }).map(el => `${el.tagName.toLowerCase()}.${el.className}`);
                const isLight = document.documentElement.classList.contains('light-theme');
                return { theme: isLight ? 'light' : 'dark', sky: !!document.querySelector('.ny-sky'), wings: document.querySelectorAll('.ny-wing').length, covers };
            });
            assert.deepEqual(state, { theme, sky: true, wings: 2, covers: [] }, `the sky must show through on ${target} (${theme})`);
        }

        // Text never lies on the aurora itself: surfaces are solid, and the sky calms down as
        // the page scrolls. The theme class on <body> must not bring the glass back.
        for (const theme of ['light', 'dark']) {
            const alphaOf = (target, selector) => page.evaluate(([path, query]) => {
                const el = document.querySelector(query);
                if (!el) return `no ${query} on ${path}`;
                const parts = getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number);
                return parts.length > 3 ? parts[3] : 1;
            }, [target, selector]);
            await page.evaluate(id => localStorage.setItem('movieExtensionTheme', id), theme);
            for (const [target, selectors] of [
                ['search/search.html', ['.search-input', '.empty-state']],
                ['bookmarks/bookmarks.html', ['.bm-search input']],
                // In the light theme the guest card is an opaque gradient of its own.
                ['home/home.html', theme === 'dark' ? ['.home-cta-card'] : []],
                ['catalog/catalog.html', []]
            ]) {
                await page.goto(url(`src/pages/${target}`));
                for (const selector of selectors) {
                    await page.waitForSelector(selector, { state: 'attached', timeout: 8000 });
                    assert.equal(await alphaOf(target, selector), 1, `${selector} must be solid (${theme})`);
                }
                assert.equal(await page.evaluate(() => {
                    const style = getComputedStyle(document.body);
                    return style.getPropertyValue('--theme-bg-card') === style.getPropertyValue('--theme-bg-secondary');
                }), true, `cards must be solid on ${target} (${theme})`);
            }
        }
        // A guest's Home is a few rows tall: a lower window leaves it something to scroll.
        await page.setViewportSize({ width: 1920, height: 700 });
        await page.goto(url(HOME));
        await page.waitForSelector('.ny-sky__aurora');
        const auroraOpacity = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('.ny-sky__aurora')).opacity));
        await page.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 400);
        assert.equal(await auroraOpacity(), 1, 'the aurora is bright at the top of a page');
        // The theme left by the loop above is dark: there the column is calm from the first frame.
        assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('.ny-sky__aurora')).maskComposite), /^intersect, add/,
            'in the dark theme the aurora is calm under the content column');
        await page.evaluate(() => scrollTo({ top: 400, behavior: 'instant' }));
        await page.waitForTimeout(300);
        assert.equal(await auroraOpacity(), 0.25, 'the aurora calms down past the first screen');
        await page.setViewportSize({ width: 1920, height: 1080 });
        await page.goto(url('src/pages/live/live.html'));
        await page.waitForTimeout(1800);
        assert.deepEqual(errors, []);

        // The broadcast page keeps a sky that holds still, with nothing falling across the video.
        const live = await page.evaluate(async () => {
            const aurora = document.querySelector('.ny-sky__aurora');
            const first = aurora.toDataURL();
            const blank = document.createElement('canvas');
            blank.width = aurora.width;
            blank.height = aurora.height;
            await new Promise(resolve => setTimeout(resolve, 900));
            return {
                painted: first !== blank.toDataURL(),
                still: first === aurora.toDataURL(),
                snow: !!document.querySelector('.ny-fx'),
                piles: !!document.querySelector('.ny-piles')
            };
        });
        assert.deepEqual(live, { painted: true, still: true, snow: false, piles: false });
        await shot(page, 'page-live');

        // The sky is a worker's: snow falls on a page that draws no frames of its own.
        await page.goto(url('src/pages/search/search.html'));
        await page.waitForSelector('.ny-fx');
        await page.waitForTimeout(2000);
        const rest = await page.evaluate(async () => {
            const snow = document.querySelector('.ny-fx');
            const first = snow.toDataURL();
            const native = window.requestAnimationFrame;
            let frames = 0;
            window.requestAnimationFrame = callback => { frames += 1; return native(callback); };
            await new Promise(resolve => setTimeout(resolve, 1000));
            window.requestAnimationFrame = native;
            return { falling: first !== snow.toDataURL(), frames };
        });
        assert.ok(rest.falling, 'the snow falls');
        assert.ok(rest.frames <= 3, `the season must not run a loop on the page (${rest.frames} frames in a second)`);

        // Random's big icon is the season's logo, at the size of the icon, and claps too.
        await page.goto(url('src/pages/random/random.html'));
        await page.waitForSelector('.placeholder-icon-animated .season-logo__heap', { timeout: 8000 });
        const logo = await page.evaluate(() => ({
            icon: getComputedStyle(document.querySelector('.placeholder-icon-animated .theme-icon')).display,
            width: document.querySelector('.placeholder-icon-animated .season-logo').getBoundingClientRect().width
        }));
        assert.deepEqual(logo, { icon: 'none', width: 96 });
        await page.waitForSelector('.placeholder-icon-animated.is-clap', { timeout: 20000 });
        await shot(page, 'page-random');
        assert.deepEqual(errors, []);
    });

    // The same place shows Halloween's logo in its season, and the plain icon out of season.
    await withExtension({ date: '2026-10-20T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url('src/pages/random/random.html'));
        await page.waitForSelector('.placeholder-icon-animated .season-logo__hat', { timeout: 8000 });
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.placeholder-icon-animated .theme-icon')).display), 'none');
        assert.equal(await page.evaluate(() => document.querySelector('.placeholder-icon-animated .season-logo').getBoundingClientRect().width), 96);
        await page.waitForTimeout(600);
        await shot(page, 'page-random-halloween');
        assert.deepEqual(errors, []);
    });
    await withExtension({ date: '2026-06-15T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url('src/pages/random/random.html'));
        await page.waitForTimeout(1500);
        const plain = await page.evaluate(() => ({
            icon: document.querySelector('.placeholder-icon-animated .theme-icon').getBoundingClientRect().width,
            logo: document.querySelector('.placeholder-icon-animated .season-logo')?.getBoundingClientRect().width || 0
        }));
        assert.deepEqual(plain, { icon: 96, logo: 0 });
        assert.deepEqual(errors, []);
    });

    // The sign collapses into a strip that brings it back, and stays as it was left.
    await withExtension({ date: '2026-12-20T12:00:00+03:00' }, async (page, url, errors) => {
        const scene = () => page.evaluate(() => ({
            sign: !!document.querySelector('.ny-marquee'),
            strip: !!document.querySelector('.ny-strip'),
            saved: localStorage.getItem('movieExtensionSeasonSceneOpen')
        }));
        const hostHeight = () => page.evaluate(() => document.getElementById('season-marquee').offsetHeight);
        await page.goto(url(HOME));
        await page.waitForSelector('.ny-strip', { timeout: 20000 });
        assert.deepEqual(await scene(), { sign: false, strip: true, saved: null }, 'the first visit shows the strip');
        await waitForSign(page);
        await page.waitForTimeout(1500);
        const signHeight = await hostHeight();
        assert.equal(await page.textContent('.ny-marquee__collapse'), 'Свернуть');
        await shot(page, 'sign-with-collapse');

        // An open gift goes away with the sign, and the page eases instead of jumping.
        const points = await giftPoints(page);
        await page.mouse.click(points[0].x, points[0].y);
        await page.waitForTimeout(400);
        await page.evaluate(() => {
            const host = document.getElementById('season-marquee');
            const heights = window.__heights = [];
            const read = () => {
                heights.push(host.offsetHeight);
                if (document.querySelector('.ny-marquee')) requestAnimationFrame(read);
            };
            requestAnimationFrame(read);
        });
        await page.click('.ny-marquee__collapse');
        await page.waitForSelector('.ny-marquee', { state: 'detached', timeout: 3000 });
        const heights = await page.evaluate(() => window.__heights);
        const settled = await hostHeight();
        assert.ok(heights.some(height => height > settled + 5 && height < signHeight - 5), `the box must ease between the heights (${[...new Set(heights)]})`);
        await page.waitForTimeout(1400);
        assert.deepEqual(await scene(), { sign: false, strip: true, saved: null });
        const strip = await page.evaluate(() => {
            const button = document.querySelector('.ny-strip');
            const box = button.getBoundingClientRect();
            return {
                title: document.querySelector('.ny-strip__title').textContent,
                left: document.querySelector('.ny-strip__left').textContent,
                action: document.querySelector('.ny-strip__action').textContent,
                expanded: button.getAttribute('aria-expanded'),
                focused: document.activeElement === button,
                giftsLoaded: [...button.querySelectorAll('img')].every(img => img.complete && img.naturalWidth > 0),
                onTop: !!document.elementFromPoint(box.right - 60, box.top + box.height / 2)?.closest('.ny-strip'),
                height: document.getElementById('season-marquee').offsetHeight,
                overflow: document.documentElement.scrollWidth - innerWidth
            };
        });
        assert.deepEqual(strip, {
            title: 'Новогодний сеанс',
            left: 'До Нового года 11 дней',
            action: 'Развернуть',
            expanded: 'false',
            focused: true,
            giftsLoaded: true,
            onTop: true,
            height: strip.height,
            overflow: strip.overflow
        });
        assert.ok(strip.height < 140, `the strip must be slim (${strip.height})`);
        assert.ok(strip.overflow <= 0);
        await shot(page, 'strip-1920');

        await page.evaluate(() => document.documentElement.classList.add('light-theme'));
        await page.waitForTimeout(1800);
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.ny-strip__title')).color), 'rgb(255, 243, 210)');
        await shot(page, 'strip-light');
        await page.evaluate(() => document.documentElement.classList.remove('light-theme'));
        await page.waitForTimeout(800);

        // A collapsed sign stays collapsed on the next page view and costs nothing of the scene.
        await page.reload();
        await page.waitForSelector('.ny-strip', { timeout: 20000 });
        await page.waitForTimeout(1200);
        assert.deepEqual(await scene(), { sign: false, strip: true, saved: null });
        assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(item => item.name.includes('tree-body'))), false);

        // The opt-out takes the strip away too, and turning decor on brings back the strip.
        const optedOut = await page.evaluate(async () => {
            await chrome.storage.local.set({ seasonalDecorEnabled: false });
            await new Promise(resolve => setTimeout(resolve, 100));
            const state = { strip: !!document.querySelector('.ny-strip'), host: !document.getElementById('season-marquee').hidden };
            await chrome.storage.local.set({ seasonalDecorEnabled: true });
            return state;
        });
        assert.deepEqual(optedOut, { strip: false, host: false });
        await page.waitForSelector('.ny-strip', { timeout: 8000 });
        assert.equal((await scene()).sign, false);

        // One click brings everything back, and the choice is remembered.
        await page.click('.ny-strip');
        await page.waitForSelector('.ny-strip', { state: 'detached', timeout: 3000 });
        await page.waitForTimeout(600);
        assert.deepEqual(await scene(), { sign: true, strip: false, saved: 'newyear-2026' });
        assert.equal(await hostHeight(), signHeight);
        assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('.ny-marquee__collapse')), true);
        assert.equal(await page.evaluate(() => document.querySelectorAll('.ny-gift').length), 12);

        // A double click does no harm: the second click lands on the sign that is arriving.
        await page.click('.ny-marquee__collapse');
        await page.waitForSelector('.ny-marquee', { state: 'detached', timeout: 3000 });
        const before = page.url();
        await page.dblclick('.ny-strip');
        await page.waitForSelector('.ny-strip', { state: 'detached', timeout: 3000 });
        await page.waitForTimeout(600);
        assert.equal(page.url(), before);
        assert.deepEqual(await scene(), { sign: true, strip: false, saved: 'newyear-2026' });

        const backPoints = await giftPoints(page);
        await page.mouse.click(backPoints[0].x, backPoints[0].y);
        await page.waitForTimeout(1600);
        assertCardHolds(await cardState(page), backPoints[0].index, 'a gift of the sign that came back');
        await page.reload();
        await waitForSign(page);
        assert.deepEqual(await scene(), { sign: true, strip: false, saved: 'newyear-2026' });

        // A mark left by last season does not open this one.
        await page.evaluate(() => localStorage.setItem('movieExtensionSeasonSceneOpen', 'newyear-2025'));
        await page.reload();
        await page.waitForSelector('.ny-strip', { timeout: 20000 });
        assert.equal((await scene()).sign, false);
        assert.deepEqual(errors, []);
    });

    // The preview date shows a season out of its dates, on every page, until it is removed.
    await withExtension({ date: '2026-06-15T12:00:00+03:00' }, async (page, url, errors) => {
        await page.goto(url(HOME));
        await page.waitForTimeout(800);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.season || ''), '');
        await page.evaluate(() => localStorage.setItem('movieExtensionSeasonPreviewDate', '2026-12-20'));
        await page.reload();
        await waitForSign(page);
        assert.equal(await page.evaluate(() => document.querySelector('.ny-leader__num').textContent), '11');
        await page.evaluate(() => localStorage.setItem('movieExtensionSeasonPreviewDate', '2027-01-01'));
        await page.reload();
        await waitForSign(page);
        assert.equal(await page.evaluate(() => document.querySelector('.ny-marquee__title').textContent), 'С Новым годом!');
        await page.evaluate(() => localStorage.removeItem('movieExtensionSeasonPreviewDate'));
        await page.reload();
        await page.waitForTimeout(800);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.season || ''), '');
        assert.deepEqual(errors, []);
    });

    // A laptop, then a phone-sized window.
    await withExtension({ date: '2026-12-20T12:00:00+03:00', viewport: { width: 1280, height: 800 } }, async (page, url) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        await page.waitForTimeout(3500);
        assert.equal(await page.evaluate(() => document.querySelector('.ny-marquee').dataset.layout), 'wide');
        await shot(page, 'dark-1280');
    });
    await withExtension({ date: '2026-12-20T12:00:00+03:00', viewport: { width: 1100, height: 800 } }, async (page, url) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        await page.waitForTimeout(3500);
        assert.equal(await page.evaluate(() => document.querySelector('.ny-marquee').dataset.layout), 'compact');
        await shot(page, 'dark-1100');
        await page.click('.ny-marquee__collapse');
        await page.waitForSelector('.ny-marquee', { state: 'detached', timeout: 3000 });
        await page.waitForTimeout(1400);
        await shot(page, 'strip-1100');
    });
    await withExtension({ date: '2026-12-20T12:00:00+03:00', viewport: { width: 420, height: 900 } }, async (page, url) => {
        await page.goto(url(HOME));
        await waitForSign(page);
        await page.waitForTimeout(3500);
        assert.equal(await page.evaluate(() => document.querySelector('.ny-marquee').dataset.layout), 'stacked');
        const sign = await page.$('.ny-marquee');
        await sign.scrollIntoViewIfNeeded();
        await page.waitForTimeout(800);
        await shot(page, 'stacked-420');
        await page.click('.ny-marquee__collapse');
        await page.waitForSelector('.ny-marquee', { state: 'detached', timeout: 3000 });
        await page.waitForTimeout(1400);
        const narrow = await page.evaluate(() => {
            const title = document.querySelector('.ny-strip__title').getBoundingClientRect();
            const action = document.querySelector('.ny-strip__action').getBoundingClientRect();
            return {
                labelHidden: getComputedStyle(document.querySelector('.ny-strip__action-label')).display === 'none',
                clear: title.right <= action.left,
                overflow: document.documentElement.scrollWidth - innerWidth
            };
        });
        assert.deepEqual(narrow, { labelHidden: true, clear: true, overflow: narrow.overflow });
        assert.ok(narrow.overflow <= 0, `the strip must not scroll the page sideways (${narrow.overflow}px)`);
        await shot(page, 'strip-420');
    });

    console.log('New Year season browser tests passed');
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
