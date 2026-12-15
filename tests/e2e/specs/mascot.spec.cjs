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

test('the mascot stays away while the switch is off', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await expect(page.locator('#films-grid .movie-card-component')).toHaveCount(SECTIONS.films.length);
    await expect(page.locator('.nav-header')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.locator('.mascot-sprite')).toHaveCount(0);
});
