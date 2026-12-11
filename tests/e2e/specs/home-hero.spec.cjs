/**
 * Home's hero and «Популярное»: the tabs, the week's top that picks the film, and the
 * hero's actions. «Буду смотреть» must leave an existing bookmark's notes and heart alone.
 */
const { test, expect, emulator, waitForStillness } = require('../lib/fixtures.cjs');

const HOME = 'src/pages/home/home.html';

test('popular tabs and the week top', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);

    const films = page.locator('#popular-tab-films');
    await expect(films).toHaveAttribute('aria-selected', 'true');
    await page.locator('#popular-tab-series').click();
    await expect(page.locator('#series-grid')).toBeVisible();
    await expect(page.locator('#films-grid')).toBeHidden();
    await expect(page.locator('#popular-see-all')).toHaveAttribute('href', /category=series/);
    await expect(page.locator('#series-grid .movie-card-component').first()).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#popular-tab-cartoons')).toBeFocused();
    await expect(page.locator('#cartoons-grid')).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.locator('#tvShows-grid')).toBeVisible();
    await expect(page.locator('#popular-see-all')).toHaveAttribute('href', /category=anime/);
    await page.keyboard.press('Home');
    await expect(page.locator('#films-grid')).toBeVisible();

    // An empty or failed category shows its message only in its own tab.
    await page.evaluate(() => {
        document.getElementById('series-grid').innerHTML = '<div class="home-section-message"><p class="home-section-empty">Нет данных</p></div>';
    });
    await expect(page.locator('#series-grid')).toBeHidden();
    await page.locator('#popular-tab-series').click();
    await expect(page.locator('#series-grid .home-section-message')).toBeVisible();
    await expect(page.locator('#films-grid')).toBeHidden();
    await page.locator('#popular-tab-films').click();

    const visibleCards = page.locator('#home-hero-stage > .featured-card:not([hidden])');
    await expect(visibleCards).toHaveCount(1);
    const third = page.locator('[data-hero-select="2"]');
    await third.click();
    await expect(third).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#home-hero-stage > [data-hero-index="2"]')).toBeVisible();
    await expect(visibleCards).toHaveCount(1);
    const name = (await third.locator('.home-top__name').textContent()).trim();
    await expect(page.locator('#home-hero-stage > [data-hero-index="2"] .home-hero__title')).toHaveText(name);
});

test('watchlist keeps an existing bookmark and adds a new one', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    const card = page.locator('#home-hero-stage > [data-hero-index="0"]');
    const button = card.locator('[data-hero-action="watchlist"]');

    // A new film: added, then taken out again.
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await emulator.listDocuments('favorites')).map(doc => doc.status)).toEqual(['plan_to_watch']);
    const movieId = Number(await card.getAttribute('data-movie-id'));
    expect(movieId).toBeGreaterThan(0);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => emulator.listDocuments('favorites')).toEqual([]);

    // An existing bookmark with notes and a heart: moved into the list, then back.
    await page.evaluate(async ({ uid, movieId }) => {
        const service = globalThis.firebaseManager.getFavoriteService();
        await service.addToFavorites(uid, { movieId, name: 'Seeded', notes: 'keep me' }, 'watched', { isFavorite: true });
    }, { uid: extension.user.uid, movieId });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => emulator.listDocuments('favorites')).toEqual([
        expect.objectContaining({ status: 'plan_to_watch', notes: 'keep me', isFavorite: true })
    ]);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => emulator.listDocuments('favorites')).toEqual([
        expect.objectContaining({ status: 'watched', notes: 'keep me', isFavorite: true })
    ]);
});

test('watch opens the film page with autoplay', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    await page.locator('#home-hero-stage > [data-hero-index="0"] [data-hero-action="watch"]').click();
    await page.waitForURL(/movie-details\.html\?movieId=\d+&autoplay=true/);
});

test.describe('guest', () => {
    test.use({ startSignedIn: false });
    test('watchlist asks a guest to sign in', async ({ page, extension }) => {
        await page.goto(extension.url(HOME));
        await waitForStillness(page);
        await page.locator('#home-hero-stage > [data-hero-index="0"] [data-hero-action="watchlist"]').click();
        await expect(page).toHaveURL(/home\.html/);
        await expect(page.getByRole('dialog', { name: 'Сеанс' })).toBeVisible();
    });
});
