/**
 * The achievements tab as its owner sees it: the first recompute counts the history and says
 * so once, the filters and the tier dialog work from the keyboard, and a change made on another
 * page is counted there in the background and announced with a way to the tab.
 */
const { test, expect: baseExpect, emulator, setTheme, waitForStillness } = require('../lib/fixtures.cjs');
const { SECTIONS } = require('../lib/catalog.cjs');
const config = require('../lib/config.cjs');

// Soft, so one run reports everything that is wrong with the page.
const expect = baseExpect.configure({ soft: true, timeout: 8000 });
const PROFILE = 'src/pages/profile/profile.html';
const RATINGS = 'src/pages/ratings/ratings.html';
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(config.PINNED_DATE).getTime();
const FILMS = [...SECTIONS.films, ...SECTIONS.series, ...SECTIONS.cartoons];

async function seedRatings(uid, count) {
    for (let index = 0; index < count; index++) {
        const film = FILMS[index];
        await emulator.putDocument(`ratings/${uid}_${film.id}`, {
            userId: uid,
            movieId: film.id,
            rating: [9, 8, 7, 10, 6][index % 5],
            comment: '',
            movieTitle: film.title || film.name,
            createdAt: new Date(NOW - index * DAY)
        });
        await emulator.putDocument(`movies/${film.id}`, {
            kinopoiskId: film.id,
            name: film.title || film.name,
            year: 1960 + index,
            movieLength: 110,
            hasCommunityRating: true,
            genres: [{ name: 'драма' }]
        });
    }
}

async function prepare(page, extension, theme, { pending = false } = {}) {
    await page.evaluate(([uid, mark]) => {
        localStorage.removeItem(`achievementsSyncedAt_${uid}`);
        const writes = [chrome.storage.sync.set({ language: 'ru' })];
        if (mark) writes.push(chrome.storage.local.set({ [`achievementsPending_${uid}`]: Date.now() }));
        return Promise.all(writes);
    }, [extension.user.uid, pending]);
    await setTheme(page, theme);
}

const user = async uid => (await emulator.listDocuments('users')).find(item => item.id === uid);
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const theme of ['dark', 'light']) {
    test(`the achievements tab: first count, filters and the tier dialog (${theme})`, async ({ page, extension }, testInfo) => {
        const { uid } = extension.user;
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await seedRatings(uid, 24);
        await prepare(page, extension, theme);
        await page.goto(extension.url(`${PROFILE}?tab=achievements`));
        await baseExpect(page.locator('#profileContent')).toBeVisible();

        await test.step('the first recompute counts the history, stores it and says so once', async () => {
            await expect(page.locator('.utils-toast').filter({ hasText: 'Достижения подсчитаны по вашей истории' })).toHaveCount(1);
            await expect.poll(async () => Number((await user(uid))?.achievementPoints) || 0).toBeGreaterThan(0);
            expect((await user(uid)).achievements?.rater?.tier).toBe(2);
            await expect(page.locator('#achIntro')).toBeVisible();
            await expect(page.locator('[data-id="rater"] .ach-card__progress')).toHaveText('24 из 50');
            await expect(page.locator('[data-id="rater"] .ach-chip').first()).toHaveText('Новое');
            await expect(page.locator('#achRankNext')).toContainText(/до ранга «.+» осталось \d+ очк/);
            await waitForStillness(page);
            await page.screenshot({ path: testInfo.outputPath(`achievements-${theme}.png`), fullPage: true });
        });

        await test.step('a filter hides cards without drawing them again', async () => {
            const badge = await page.locator('[data-id="rater"] svg').first().elementHandle();
            await page.locator('[data-filter="locked"]').click();
            await expect(page.locator('[data-id="rater"]')).toBeHidden();
            await expect(page.locator('.ach-card[data-state="locked"]').first()).toBeVisible();
            await page.locator('[data-filter="earned"]').click();
            await expect(page.locator('[data-id="rater"]')).toBeVisible();
            await expect(page.locator('.ach-card[data-state="locked"]:visible')).toHaveCount(0);
            expect(await badge.evaluate(node => node.isConnected)).toBe(true);
            await page.locator('[data-filter="all"]').click();
        });

        await test.step('the tier dialog is modal, steps with the arrows and gives focus back', async () => {
            const card = page.locator('[data-id="rater"]');
            await card.click();
            const dialog = page.locator('#achModal');
            await expect(dialog).toHaveJSProperty('open', true);
            await expect(page.locator('#achDialogLevel')).toHaveText('Ступень II из VII');
            await expect(page.locator('#achClose')).toBeFocused();
            await page.keyboard.press('ArrowRight');
            await expect(page.locator('#achDialogLevel')).toHaveText('Ступень III из VII');
            await expect(page.locator('#achDialogCondition')).toHaveText('Оценок фильмов и сериалов: 50');
            await waitForStillness(page);
            await page.screenshot({ path: testInfo.outputPath(`achievements-dialog-${theme}.png`) });
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveJSProperty('open', false);
            await expect(card).toBeFocused();
        });

        await test.step('a narrow window keeps the tab inside it', async () => {
            await page.setViewportSize({ width: 390, height: 900 });
            await page.locator('#achIntro').scrollIntoViewIfNeeded();
            await waitForStillness(page);
            expect(await overflow(page)).toBeLessThanOrEqual(0);
            await page.screenshot({ path: testInfo.outputPath(`achievements-narrow-${theme}.png`) });
            await page.setViewportSize(config.VIEWPORT);
        });
        expect(errors).toEqual([]);
    });
}

test('a change on another page is counted there and announced with a way to the tab', async ({ page, extension }, testInfo) => {
    const { uid } = extension.user;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await seedRatings(uid, 6);
    await prepare(page, extension, 'dark', { pending: true });
    await page.goto(extension.url(RATINGS));

    const toast = page.locator('.utils-toast').filter({ hasText: 'Достижения подсчитаны по вашей истории' });
    // The background recompute waits for a quiet moment after the last change.
    await baseExpect(toast).toBeVisible({ timeout: 20000 });
    await expect.poll(async () => (await user(uid))?.achievements?.rater?.tier).toBe(1);
    expect(await page.evaluate(key => chrome.storage.local.get(key).then(stored => stored[key] ?? null), `achievementsPending_${uid}`)).toBeNull();
    await page.screenshot({ path: testInfo.outputPath('achievements-background-toast.png') });

    await toast.getByRole('button', { name: 'Открыть' }).click();
    await page.waitForURL(/profile\.html\?tab=achievements/);
    await expect(page.locator('#profileTabAchievements')).toBeVisible();
    await expect(page.locator('[data-id="rater"]')).toBeVisible();
    // Achievements live in the profile only: the account menu has no item of its own for them.
    await expect(page.locator('#navDropdownAchievements')).toHaveCount(0);
    expect(errors).toEqual([]);
});
