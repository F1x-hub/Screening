/**
 * Popcorn, the mascot (src/shared/mascot/Mascot.js), lives in the navigation bar between
 * the logo and the sections. The other journeys run without it (lib/initScripts.cjs); here
 * it is on, with reduced motion so its picture holds still: one key frame, no blinks, no acts.
 */
const { test, expect, setTheme, waitForStillness } = require('../lib/fixtures.cjs');
const { SECTIONS } = require('../lib/catalog.cjs');

const THEMES = ['dark', 'light'];
const HOME = 'src/pages/home/home.html';

async function openHomeWithMascot(page, extension, theme) {
    await page.goto(extension.url(HOME));
    await page.evaluate(() => localStorage.setItem('movieExtension.mascot', 'on'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setTheme(page, theme);
    await expect(page.locator('#films-grid .movie-card-component')).toHaveCount(SECTIONS.films.length);
    await expect(page.locator('.mascot-sprite')).toHaveCount(1);
    // The hello of a new session plays for 2.4 s with reduced motion; then it stands still.
    await page.waitForTimeout(2800);
    await waitForStillness(page);
}

const box = (page, selector) => page.locator(selector).first().evaluate(element => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return { left, right, top, bottom };
});

for (const theme of THEMES) {
    test(`the mascot stands in the bar, ${theme} theme`, async ({ page, extension }) => {
        await openHomeWithMascot(page, extension, theme);

        const [hit, bar, logo, menu] = await Promise.all(['.mascot-hit', '.nav-header', '#navLogo', '#navMenu'].map(selector => box(page, selector)));
        expect(hit.right - hit.left, 'the mascot has a place').toBeGreaterThan(10);
        expect.soft(hit.left, 'right of the logo').toBeGreaterThanOrEqual(logo.right);
        expect.soft(hit.right, 'left of the sections').toBeLessThanOrEqual(menu.left);
        expect.soft(hit.top, 'inside the bar').toBeGreaterThanOrEqual(bar.top);
        expect.soft(hit.bottom, 'standing on the bar, not below it').toBeLessThanOrEqual(bar.bottom + 1);

        // It covers nothing in the bar: a real click reaches the logo and the first section.
        await page.locator('#navLogo').click({ trial: true });
        await page.locator('#navMenu .nav-link').first().click({ trial: true });

        await expect(page.locator('.nav-header')).toHaveScreenshot(`nav-mascot-${theme}.png`);

        // A saved score reaches it: the picture changes (the cheering key frame and a heart).
        const picture = () => page.locator('.mascot-sprite').evaluate(canvas => canvas.toDataURL());
        const before = await picture();
        await page.evaluate(() => document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'rated' } })));
        await expect.poll(picture, { message: 'the mascot reacted to a score' }).not.toBe(before);
    });
}

/** The engine's own state, read through the module the page already loaded (same URL, same instance). */
const mascotState = page => page.evaluate(async () => {
    const { mountMascot } = await import(chrome.runtime.getURL('src/shared/mascot/Mascot.js'));
    return mountMascot().state();
});

async function hitCentre(page) {
    const hit = await box(page, '.mascot-hit');
    return { x: (hit.left + hit.right) / 2, y: (hit.top + hit.bottom) / 2 };
}

// Real hands on it, at full motion. An uncaught error anywhere in the engine fails the test (lib/fixtures.cjs),
// which is how a missing import in the refill at home went unseen: nothing here threw it before.
test('thrown, shaken and clicked, the mascot loses popcorn, flies home and refills', async ({ page, extension }) => {
    test.setTimeout(90_000);
    await page.goto(extension.url(HOME));
    // The hello is once per browser session, kept in chrome.storage.session: marked said, it does not play.
    await page.evaluate(() => { localStorage.setItem('movieExtension.mascot', 'on'); return chrome.storage.session.set({ mascotHello: true }); });
    await page.reload();
    await expect(page.locator('#films-grid .movie-card-component')).toHaveCount(SECTIONS.films.length);
    await expect(page.locator('.mascot-sprite')).toHaveCount(1);
    await expect.poll(() => mascotState(page).then(s => s.lv)).toBe(13);

    const homeBefore = await mascotState(page);
    const viewport = page.viewportSize();

    await test.step('dropped from high up, it is knocked out and spills popcorn', async () => {
        const from = await hitCentre(page);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(viewport.width / 2, 160, { steps: 12 });
        await page.waitForTimeout(400); // held still, so it falls without a throw
        await page.mouse.up();
        await expect.poll(() => mascotState(page).then(s => s.tier), { timeout: 5000 }).toBe('hard');
        const hit = await mascotState(page);
        expect(hit.lost, 'popcorn spilled').toBeGreaterThan(0);
        expect(hit.lv, 'the bucket is not full').toBeLessThan(13);
    });

    await test.step('it flies home and refills the bucket', async () => {
        await expect.poll(async () => {
            const s = await mascotState(page);
            return s.mode !== 'jet' && s.mode !== 'ignite' && Math.abs(s.y - s.navFloor) < 1 && s.lv === 13;
        }, { timeout: 30_000, message: 'home with a full bucket' }).toBe(true);
        const s = await mascotState(page);
        expect(Math.abs(s.navFloor - homeBefore.navFloor)).toBeLessThan(1);
    });

    await test.step('shaken in the hand, it loses popcorn and refills again at home', async () => {
        await expect.poll(() => mascotState(page).then(s => ['idle', 'walk'].includes(s.mode))).toBe(true);
        const from = await hitCentre(page);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        for (let i = 0; i < 16; i++) await page.mouse.move(from.x + (i % 2 ? 70 : -70), from.y + 4, { steps: 2 });
        await expect.poll(() => mascotState(page).then(s => s.lv), { timeout: 3000 }).toBeLessThan(13);
        await page.mouse.move(from.x, from.y, { steps: 4 });
        await page.waitForTimeout(300);
        await page.mouse.up();
        await expect.poll(async () => {
            const s = await mascotState(page);
            return Math.abs(s.y - s.navFloor) < 1 && s.lv === 13;
        }, { timeout: 30_000, message: 'home with a full bucket after the shake' }).toBe(true);
    });

    await test.step('a click says hello', async () => {
        await expect.poll(() => mascotState(page).then(s => ['idle', 'walk'].includes(s.mode))).toBe(true);
        const at = await hitCentre(page);
        await page.mouse.click(at.x, at.y);
        await expect.poll(() => mascotState(page).then(s => s.mode)).toBe('event');
    });
});

// The switch in Settings: Settings itself hears the signal, another open tab the storage event; no reload.
test('the Settings switch hides and brings back the mascot in every open tab', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await page.evaluate(() => localStorage.setItem('movieExtension.mascot', 'on'));
    await page.reload();
    await expect(page.locator('.mascot-sprite')).toBeVisible();

    const settings = await page.context().newPage();
    await settings.goto(extension.url('src/pages/settings/settings.html'));
    const toggle = settings.locator('#mascotEnabledToggle');
    await expect(toggle).toBeChecked();
    await expect(settings.locator('.mascot-sprite')).toBeVisible();

    await settings.locator('.mascot-settings .toggle-switch').click();
    await expect(toggle).not.toBeChecked();
    expect(await settings.evaluate(() => localStorage.getItem('movieExtension.mascot'))).toBe('off');
    await expect(settings.locator('.mascot-sprite')).toBeHidden();
    await expect(settings.locator('.mascot-hit')).toBeHidden();
    await expect(page.locator('.mascot-sprite')).toBeHidden();

    await settings.locator('.mascot-settings .toggle-switch').click();
    await expect(toggle).toBeChecked();
    await expect(settings.locator('.mascot-sprite')).toBeVisible();
    await expect(page.locator('.mascot-sprite')).toBeVisible();
    // Back at home with a full bucket, standing on the bar.
    await expect.poll(async () => {
        const s = await mascotState(page);
        return s.lv === 13 && Math.abs(s.y - s.navFloor) < 1 && Math.abs(s.x - s.home) < 2;
    }).toBe(true);
    await settings.close();
});

test('the mascot sits and watches while a film plays', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await page.evaluate(() => { localStorage.setItem('movieExtension.mascot', 'on'); return chrome.storage.session.set({ mascotHello: true }); });
    await page.reload();
    await expect(page.locator('.mascot-sprite')).toBeVisible();
    const picture = () => page.locator('.mascot-sprite').evaluate(canvas => canvas.toDataURL());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForTimeout(1200);
    const standing = await picture();
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'player', on: true } })));
    await expect.poll(picture, { message: 'the watching pose' }).not.toBe(standing);
    const watching = await picture();
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'player', on: false } })));
    await expect.poll(picture, { message: 'standing again after the film' }).not.toBe(watching);
});

// One tab's walk through the extension is one Popcorn. The state is planted on a page where he is off (nothing
// saves over it), then a page with him restores it and hands it on to the next.
test('the bucket and sleep carry over to the next page in the tab', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await page.evaluate(() => {
        localStorage.setItem('movieExtension.mascot', 'on');
        sessionStorage.setItem('mascotState', JSON.stringify({ at: Date.now(), lv: 3, dx: 0, sleep: true, quiet: 0 }));
        return chrome.storage.session.set({ mascotHello: true });
    });
    await page.reload();
    await expect(page.locator('.mascot-sprite')).toBeVisible();
    const first = await mascotState(page);
    expect(first.mode, 'still asleep').toBe('sleep');
    expect(first.lv, 'popcorn still missing').toBeLessThan(13);

    await page.goto(extension.url('src/pages/search/search.html'));
    await expect(page.locator('.mascot-sprite')).toBeVisible();
    expect((await mascotState(page)).mode, 'asleep on the next page too').toBe('sleep');

    // A hand near him wakes him, and at home he fills the bucket again.
    const at = await hitCentre(page);
    await page.mouse.move(at.x + 40, at.y + 30, { steps: 4 });
    await expect.poll(() => mascotState(page).then(s => s.mode)).not.toBe('sleep');
    await expect.poll(() => mascotState(page).then(s => s.lv), { timeout: 20_000 }).toBe(13);

    // A state older than half an hour is dropped (planted again on a page where he is off).
    await page.evaluate(() => localStorage.setItem('movieExtension.mascot', 'off'));
    await page.reload();
    await page.evaluate(() => localStorage.setItem('movieExtension.mascot', 'on'));
    await page.evaluate(() => sessionStorage.setItem('mascotState', JSON.stringify({ at: Date.now() - 31 * 60 * 1000, lv: 2, dx: 0, sleep: true, quiet: 0 })));
    await page.reload();
    await expect(page.locator('.mascot-sprite')).toBeVisible();
    const fresh = await mascotState(page);
    expect(fresh.mode).not.toBe('sleep');
    expect(fresh.lv).toBe(13);
});

test('an empty list makes the mascot sad, and a full one does not', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await page.evaluate(() => { localStorage.setItem('movieExtension.mascot', 'on'); return chrome.storage.session.set({ mascotHello: true }); });
    await page.goto(extension.url('src/pages/bookmarks/bookmarks.html'));
    await expect(page.locator('[data-mascot-empty]').first()).toBeVisible();
    await expect.poll(() => mascotState(page).then(s => s.flags.empty), { message: 'sad over empty Bookmarks' }).toBe(true);

    await page.goto(extension.url(HOME));
    await expect(page.locator('.mascot-sprite')).toBeVisible();
    await expect.poll(() => mascotState(page).then(s => s.flags.empty)).toBe(false);

    // A marked empty state that appears and goes away later on the page.
    await page.evaluate(() => { const e = document.createElement('div'); e.id = 'probeEmpty'; e.dataset.mascotEmpty = ''; e.textContent = 'empty'; document.querySelector('main, body').appendChild(e); });
    await expect.poll(() => mascotState(page).then(s => s.flags.empty)).toBe(true);
    await page.evaluate(() => { document.getElementById('probeEmpty').hidden = true; });
    await expect.poll(() => mascotState(page).then(s => s.flags.empty)).toBe(false);
});

test('a full bar leaves the mascot no place, and he comes back with it', async ({ page, extension }) => {
    await openHomeWithMascot(page, extension, 'dark');
    const logoWidth = width => page.evaluate(value => {
        document.getElementById('navLogo').style.width = value;
        dispatchEvent(new Event('resize'));
    }, width);
    const menu = await box(page, '#navMenu'), logo = await box(page, '#navLogo');
    await logoWidth(`${menu.left - logo.left - 20}px`);
    await expect(page.locator('.mascot-sprite')).toBeHidden();
    await expect(page.locator('.mascot-hit')).toBeHidden();
    await logoWidth('');
    await expect(page.locator('.mascot-sprite')).toBeVisible();
});

test('the mascot stays away while the switch is off', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await expect(page.locator('#films-grid .movie-card-component')).toHaveCount(SECTIONS.films.length);
    await expect(page.locator('.nav-header')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.locator('.mascot-sprite')).toHaveCount(0);
});
