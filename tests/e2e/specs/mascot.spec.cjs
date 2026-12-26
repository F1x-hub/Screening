/**
 * Popcorn, the mascot (src/shared/mascot/): off until switched on in Settings, so the other journeys run without
 * him. His life is made of chance: a test puts him somewhere (`mascotPlace` of the tab), does one thing and waits
 * for what follows. With reduced motion he stands in the bar and holds still: that is the picture compared here.
 */
const { test, expect, emulator, setTheme, waitForStillness } = require('../lib/fixtures.cjs');
const { SECTIONS } = require('../lib/catalog.cjs');

const HOME = 'src/pages/home/home.html';
const CARD = '#films-grid .movie-card-component';
const SPRITE = 'body > .mascot-sprite'; // Settings has one more, in its example
const HIT = 'body > .mascot-hit';

/** The engine's own state, read through the module the page already loaded (same URL, same instance). */
const mascotState = page => page.evaluate(async () => {
    const { mountMascot } = await import(chrome.runtime.getURL('src/shared/mascot/Mascot.js'));
    return mountMascot().state();
});

/** Home with him on it; floor: the x where he stands on the lower edge of the window. */
async function openHome(page, extension, { floor = null, friend = null, greeted = true } = {}) {
    await page.goto(extension.url(HOME));
    await page.evaluate(({ floor, friend, greeted }) => {
        localStorage.setItem('movieExtension.mascot', 'on');
        if (friend) localStorage.setItem('movieExtension.mascotFriend', JSON.stringify(friend));
        if (floor !== null) sessionStorage.setItem('mascotPlace', JSON.stringify({ floor: true, x: floor }));
        // The hello is once per browser session: marked said, it does not play.
        return greeted ? chrome.storage.session.set({ mascotHello: true }) : null;
    }, { floor, friend, greeted });
    await page.reload();
    await expect(page.locator(CARD)).toHaveCount(SECTIONS.films.length);
    await expect(page.locator(SPRITE)).toBeVisible();
}

const box = (page, selector) => page.locator(selector).first().evaluate(element => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return { left, right, top, bottom };
});

async function hitCentre(page) {
    const hit = await box(page, HIT);
    return { x: (hit.left + hit.right) / 2, y: (hit.top + hit.bottom) / 2 };
}

/** Takes him in the hand: he may walk while the pointer comes, so it is tried again. */
async function takeInHand(page) {
    await expect(async () => {
        const at = await hitCentre(page);
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await page.mouse.move(at.x + 4, at.y - 12, { steps: 3 });
        if ((await mascotState(page)).mode === 'held') return;
        await page.mouse.up();
        throw new Error('the press missed him');
    }).toPass({ timeout: 15_000 });
}

test('he stays away, unloaded, until he is switched on', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await expect(page.locator(CARD)).toHaveCount(SECTIONS.films.length);
    await page.waitForTimeout(500);
    await expect(page.locator('.mascot-sprite')).toHaveCount(0);
    const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name).filter(name => /mascot/i.test(name)));
    expect(loaded).toEqual([]);
});

for (const theme of ['dark', 'light']) {
    test(`with reduced motion he stands in the bar, ${theme} theme`, async ({ page, extension }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openHome(page, extension);
        await setTheme(page, theme);
        await expect(page.locator(CARD)).toHaveCount(SECTIONS.films.length);
        await expect(page.locator(SPRITE)).toBeVisible();
        await waitForStillness(page);

        const [hit, bar, logo, menu] = await Promise.all([HIT, '.nav-header', '#navLogo', '#navMenu'].map(selector => box(page, selector)));
        expect(hit.right - hit.left, 'he has a place').toBeGreaterThan(10);
        expect.soft(hit.left, 'right of the logo').toBeGreaterThanOrEqual(logo.right);
        expect.soft(hit.right, 'left of the sections').toBeLessThanOrEqual(menu.left);
        expect.soft(hit.top, 'inside the bar').toBeGreaterThanOrEqual(bar.top);
        expect.soft(hit.bottom, 'standing on the bar, not below it').toBeLessThanOrEqual(bar.bottom + 1);

        // He covers nothing in the bar: a real click reaches the logo and the first section.
        await page.locator('#navLogo').click({ trial: true });
        await page.locator('#navMenu .nav-link').first().click({ trial: true });

        await expect(page.locator('.nav-header')).toHaveScreenshot(`nav-mascot-${theme}.png`);

        // A saved score reaches him: one key picture for two seconds.
        await page.evaluate(() => document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'rated', score: 9 } })));
        await expect.poll(() => mascotState(page).then(s => s.base)).toBe('goodScore');
        await expect.poll(() => mascotState(page).then(s => s.base)).toBe(null);
    });
}

// An uncaught error anywhere in the engine fails a test (lib/fixtures.cjs).
test('thrown, shaken and clicked, he loses popcorn and gathers it again', async ({ page, extension }) => {
    test.setTimeout(120_000);
    await openHome(page, extension, { floor: 52 }); // the margin beside the page: no card there to land on
    expect(await mascotState(page)).toMatchObject({ on: 'floor', lv: 13, cell: 2 });

    await test.step('dropped from high up, he is knocked out and spills popcorn', async () => {
        await takeInHand(page);
        await page.mouse.move(52, 160, { steps: 12 });
        await page.waitForTimeout(400); // held still, so he falls without a throw
        await page.mouse.up();
        await expect.poll(() => mascotState(page).then(s => s.tier), { timeout: 5000 }).toBe('hard');
        expect((await mascotState(page)).lv, 'the bucket is not full').toBeLessThan(13);
        await expect.poll(() => mascotState(page).then(s => s.lv), { timeout: 40_000, message: 'full again' }).toBe(13);
    });

    await test.step('shaken in the hand, he spills it too', async () => {
        await takeInHand(page);
        const at = await hitCentre(page);
        for (let i = 0; i < 16; i++) await page.mouse.move(at.x + 80 + (i % 2 ? 70 : -70), at.y - 40, { steps: 2 });
        await expect.poll(() => mascotState(page).then(s => s.lv), { timeout: 3000 }).toBeLessThan(13);
        await page.mouse.move(at.x, at.y, { steps: 4 });
        await page.waitForTimeout(300);
        await page.mouse.up();
        await expect.poll(() => mascotState(page).then(s => s.lv), { timeout: 40_000 }).toBe(13);
    });

    await test.step('a click is answered', async () => {
        await expect(async () => {
            const at = await hitCentre(page);
            await page.mouse.click(at.x, at.y);
            expect((await mascotState(page)).script).toBe('poke');
        }).toPass({ timeout: 15_000 });
    });
});

test('his menu starts a game, and Escape ends it', async ({ page, extension }) => {
    test.setTimeout(90_000);
    await openHome(page, extension, { floor: 52, friend: { points: 170 } });
    const at = await hitCentre(page);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    const menu = page.locator('.mascot-menu');
    await expect(menu).toBeVisible();
    await expect(menu.locator('.mascot-menu__name')).toContainText('6 из 10');
    await expect(menu.locator('.mascot-menu__hat:enabled')).toHaveCount(3);
    await menu.getByRole('button', { name: 'Лови зёрна' }).click();
    await expect(menu).toBeHidden();

    const panel = page.locator('.mascot-hud');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Лови зёрна');
    await expect.poll(async () => {
        await page.mouse.move(400, 620);
        await page.mouse.down();
        await page.mouse.move(430, 480, { steps: 4 });
        await page.mouse.up();
        return Number(await panel.locator('dd').nth(1).innerText());
    }, { timeout: 20_000, intervals: [700], message: 'he catches a kernel' }).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect.poll(() => mascotState(page).then(s => s.game)).toBe(null);
    // The page takes presses again.
    await expect(page.locator('.mascot-arena')).toBeHidden();
});

test('a film card dropped on him goes to «Plan to watch»', async ({ page, extension }) => {
    await openHome(page, extension, { floor: 700 });
    const card = page.locator(CARD).nth(2);
    await card.scrollIntoViewIfNeeded();
    await waitForStillness(page);
    const poster = await box(page, `${CARD} >> nth=2 >> .mc-poster-container`);
    const from = { x: (poster.left + poster.right) / 2, y: (poster.top + poster.bottom) / 2 };
    const { world } = await mascotState(page);

    // Sideways the press scrolls the row, and he does not wait for a card.
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 60, from.y, { steps: 6 });
    await page.waitForTimeout(300);
    expect((await mascotState(page)).script).not.toBe('card');
    await page.mouse.move(from.x, from.y, { steps: 6 });
    await page.waitForTimeout(200); // no flick: the row stays
    await page.mouse.up();

    await page.mouse.down();
    await page.mouse.move(from.x + 5, from.y + 60, { steps: 6 });
    await expect.poll(async () => {
        await page.mouse.move(700, world.floor - 30);
        await page.mouse.move(701, world.floor - 30);
        const s = await mascotState(page);
        return s.script === 'card' && s.on === 'floor' && Math.abs(s.x - 700) < 30;
    }, { timeout: 15_000, message: 'he runs under the card' }).toBe(true);
    await page.mouse.up();

    await expect.poll(() => mascotState(page).then(s => s.move)).toBe('gulp');
    await expect(page.locator('.utils-toast')).toContainText('Буду смотреть');
    await expect.poll(async () => (await emulator.listDocuments('favorites')).map(({ movieTitle, status }) => [movieTitle, status]))
        .toEqual([[SECTIONS.films[2].title, 'plan_to_watch']]);
});

// The switch in Settings: Settings itself hears the signal, another open tab the storage event; no reload.
test('Settings switch him on and off in every open tab and keep his options', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await expect(page.locator(CARD)).toHaveCount(SECTIONS.films.length);
    const settings = await page.context().newPage();
    await settings.goto(extension.url('src/pages/settings/settings.html'));
    const toggle = settings.locator('#mascotEnabledToggle');
    const kept = () => settings.evaluate(() => [localStorage.getItem('movieExtension.mascot'), JSON.parse(localStorage.getItem('movieExtension.mascotOptions'))]);
    await expect(toggle).not.toBeChecked();

    // The example lives in Settings while he is off everywhere.
    const example = settings.locator('#mascotScene > .mascot-sprite');
    await settings.locator('#mascotScene').scrollIntoViewIfNeeded();
    await expect(example).toBeVisible();
    await expect(settings.locator(SPRITE)).toHaveCount(0);
    const width = () => example.evaluate(canvas => canvas.getBoundingClientRect().width);
    const usual = await width();
    await settings.locator('#mascotSize label').last().click();
    await expect.poll(width, { message: 'the example shows the chosen size' }).toBeGreaterThan(usual * 1.4);
    await settings.locator('#mascotCalmToggle').click();
    await settings.locator('#mascotSoundToggle').click();
    expect(await kept()).toEqual([null, { size: 3, calm: true, sound: true }]);

    await toggle.click();
    await expect(settings.locator(SPRITE)).toBeVisible();
    await expect(page.locator(SPRITE)).toHaveCount(1);

    await toggle.click();
    await expect(settings.locator(SPRITE)).toHaveCount(0);
    await expect(page.locator(SPRITE)).toHaveCount(0);

    // «Reset settings» leaves him off, whatever was chosen.
    await toggle.click();
    await settings.locator('.sidebar-link[data-target="extras"]').click();
    await settings.locator('#resetBtn').click();
    await settings.getByRole('dialog').or(settings.getByRole('alertdialog')).getByRole('button', { name: 'Сбросить' }).click();
    await expect(settings.locator(SPRITE)).toHaveCount(0);
    expect(await kept()).toEqual(['off', { size: 2, calm: false, sound: false }]);
    await settings.close();
});

test('he watches the film in his glasses and leaves the full screen', async ({ page, extension }) => {
    await openHome(page, extension, { floor: 52 });
    const player = on => page.evaluate(on => document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'player', on } })), on);
    await player(true);
    await expect.poll(() => mascotState(page).then(s => s.base), { timeout: 15_000 }).toBe('cinema');
    await page.evaluate(() => document.documentElement.requestFullscreen());
    await expect(page.locator(SPRITE)).toBeHidden();
    await expect(page.locator(HIT)).toBeHidden();
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.locator(SPRITE)).toBeVisible();
    await player(false);
    await expect.poll(() => mascotState(page).then(s => s.base)).toBe(null);
});

test('on the next page of the tab he is where he was left', async ({ page, extension }) => {
    await openHome(page, extension, { floor: 900 });
    await page.goto(extension.url('src/pages/search/search.html'));
    await expect(page.locator(SPRITE)).toBeVisible();
    expect((await mascotState(page)).on).toBe('floor');
});

test('an empty list makes him sad, and a full one does not', async ({ page, extension }) => {
    await openHome(page, extension);
    const empty = () => mascotState(page).then(s => s.flags.empty);
    expect(await empty()).toBe(false);

    // A marked empty state that appears and goes away later on the page.
    await page.evaluate(() => { const e = document.createElement('div'); e.id = 'probeEmpty'; e.dataset.mascotEmpty = ''; e.textContent = 'empty'; document.querySelector('main, body').appendChild(e); });
    await expect.poll(empty).toBe(true);
    await page.evaluate(() => { document.getElementById('probeEmpty').hidden = true; });
    await expect.poll(empty).toBe(false);

    await page.goto(extension.url('src/pages/bookmarks/bookmarks.html'));
    await expect(page.locator('[data-mascot-empty]').first()).toBeVisible();
    await expect.poll(empty, { message: 'sad over empty Bookmarks' }).toBe(true);
});

test('a full bar leaves him no place, and he comes back with it', async ({ page, extension }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openHome(page, extension);
    const logoWidth = width => page.evaluate(value => {
        document.getElementById('navLogo').style.width = value;
        dispatchEvent(new Event('resize'));
    }, width);
    const menu = await box(page, '#navMenu'), logo = await box(page, '#navLogo');
    await logoWidth(`${menu.left - logo.left - 20}px`);
    await expect(page.locator(SPRITE)).toBeHidden();
    await expect(page.locator(HIT)).toBeHidden();
    await logoWidth('');
    await expect(page.locator(SPRITE)).toBeVisible();
});
