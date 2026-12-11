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

test('watchlist shows the saved state and asks before deleting a note', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    const card = page.locator('#home-hero-stage > [data-hero-index="0"]');
    const button = card.locator('[data-hero-action="watchlist"]');
    const dialog = page.getByRole('alertdialog', { name: 'Убрать из закладок?' });

    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const movieId = Number(await card.getAttribute('data-movie-id'));

    // The button is drawn from the user's list, not from what was pressed on this page.
    await page.reload();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toHaveText('В списке');

    // A bookmark this page did not make, with a note and a heart: taking it out of the
    // list deletes it, so the page asks first.
    await page.evaluate(async ({ uid, movieId }) => {
        const service = globalThis.firebaseManager.getFavoriteService();
        await service.addToFavorites(uid, { movieId, name: 'Seeded', notes: 'keep me' }, 'plan_to_watch', { isFavorite: true });
    }, { uid: extension.user.uid, movieId });
    await page.reload();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await button.click();
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-confirm-dialog="cancel"]').click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(await emulator.listDocuments('favorites')).toEqual([
        expect.objectContaining({ status: 'plan_to_watch', notes: 'keep me', isFavorite: true })
    ]);
    await button.click();
    await dialog.locator('[data-confirm-dialog="confirm"]').click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => emulator.listDocuments('favorites')).toEqual([]);

    // The next account must not inherit a pressed button.
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => globalThis.firebaseManager.signOut());
    await expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('a failed load says so on every tab and hides the empty hero', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    await page.locator('#popular-tab-series').click();
    await page.evaluate(() => {
        const home = globalThis.homePage;
        home.renderer.renderDiscoveryError(home.heroStage, { ...home.categoryElements, topList: home.topList }, () => home.loadDiscovery());
    });
    await expect(page.locator('#series-grid .home-section-message')).toBeVisible();
    await expect(page.locator('#home-hero')).toBeHidden();
    await page.locator('#series-grid .home-section-retry').click();
    await expect(page.locator('#series-grid .movie-card-component').first()).toBeVisible();
    await expect(page.locator('#home-hero')).toBeVisible();
    await expect(page.locator('#home-hero-stage > .featured-card:not([hidden])')).toHaveCount(1);
});

test('back from a film returns to the same tab, hero film and scroll position', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    await page.locator('#popular-tab-series').click();
    await page.locator('[data-hero-select="2"]').click();
    await page.mouse.wheel(0, 320);
    await expect.poll(() => page.evaluate(() => history.state?.homeView?.scrollY || 0)).toBeGreaterThan(200);
    const scrollY = await page.evaluate(() => window.scrollY);

    await page.locator('#series-grid .movie-card-component .mc-poster-container').first().click();
    await page.waitForURL(/movie-details\.html/);
    await page.goBack();
    await page.waitForURL(/home\.html/);

    await expect(page.locator('#popular-tab-series')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#series-grid')).toBeVisible();
    await expect(page.locator('#popular-see-all')).toHaveAttribute('href', /category=series/);
    await expect(page.locator('[data-hero-select="2"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#home-hero-stage > [data-hero-index="2"]')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollY);
});

test('watch opens the film page with autoplay', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    await page.locator('#home-hero-stage > [data-hero-index="0"] [data-hero-action="watch"]').click();
    await page.waitForURL(/movie-details\.html\?movieId=\d+&autoplay=true/);
});

test('a search that did not finish is not «not found»', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    const card = page.locator('#home-hero-stage > [data-hero-index="0"]');
    // The film's Kinopoisk ID is unknown and the search fails, as with no network.
    await page.evaluate(() => {
        const home = globalThis.homePage;
        home.heroStage.querySelector('[data-hero-index="0"]').dataset.movieId = '';
        home.dataController.homeMovieNavigationService.resolve = async (item, options = {}) => (
            options.reportFailure ? { failed: true, reason: 'REQUEST_CANCELLED' } : null);
    });
    await card.locator('[data-hero-action="watchlist"]').click();
    await expect(page.locator('.toast, [class*="toast"]').filter({ hasText: 'Не удалось найти фильм на Кинопоиске' }).first()).toBeVisible();
    await expect(card.locator('[data-hero-action="watchlist"]')).toHaveAttribute('aria-pressed', 'false');
    expect(await emulator.listDocuments('favorites')).toEqual([]);

    // «Смотреть» goes where a click on the card goes: the page that repeats the search.
    await card.locator('[data-hero-action="watch"]').click();
    await page.waitForURL(/movie-details\.html\?resolveTmdbId=\d+/);
});

test('a cold load shows the hero and the first tabs before «Аниме» is ready', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    // A load with no saved selections whose anime lists do not answer yet.
    await page.evaluate(async () => {
        const home = globalThis.homePage;
        const tmdb = home.dataController.homeCacheService.tmdbService;
        const held = new Promise(resolve => { globalThis.releaseAnime = resolve; });
        for (const method of ['getFreshAnime', 'getAiringAnime']) {
            const original = tmdb[method];
            tmdb[method] = async function (...args) {
                await held;
                return original.apply(this, args);
            };
        }
        const saved = Object.keys(await chrome.storage.local.get(null)).filter(key => key.startsWith('home_discovery_cache_'));
        await chrome.storage.local.remove(saved);
        home.renderer.renderDiscoverySkeletons(home.heroStage, { ...home.categoryElements, topList: home.topList });
        void home.loadDiscovery();
    });
    await expect(page.locator('#home-hero-stage > .featured-card:not(.featured-card--skeleton)').first()).toBeVisible();
    await expect(page.locator('#films-grid .movie-card-component').first()).toBeVisible();
    await page.locator('#popular-tab-anime').click();
    await expect(page.locator('#tvShows-grid .home-skeleton-card').first()).toBeVisible();
    await expect(page.locator('#tvShows-grid .movie-card-component')).toHaveCount(0);

    // The rest arrives: «Аниме» fills in, and the cards already shown are not drawn again.
    await page.evaluate(() => {
        document.querySelector('#films-grid .movie-card-component').dataset.keptFromFirstStep = 'true';
        document.querySelector('#home-hero-stage > .featured-card').dataset.keptFromFirstStep = 'true';
        globalThis.releaseAnime();
    });
    await expect(page.locator('#tvShows-grid .movie-card-component').first()).toBeVisible();
    await expect(page.locator('#tvShows-grid .home-skeleton-card')).toHaveCount(0);
    await expect(page.locator('#films-grid .movie-card-component').first()).toHaveAttribute('data-kept-from-first-step', 'true');
    await expect(page.locator('#home-hero-stage > .featured-card').first()).toHaveAttribute('data-kept-from-first-step', 'true');
});

test('no single Kinopoisk match offers the film page from «Буду смотреть»', async ({ page, extension }) => {
    await page.goto(extension.url(HOME));
    await waitForStillness(page);
    const card = page.locator('#home-hero-stage > [data-hero-index="0"]');
    // The search finished without one answer: no such film, or two of the same name.
    await page.evaluate(() => {
        const home = globalThis.homePage;
        home.heroStage.querySelector('[data-hero-index="0"]').dataset.movieId = '';
        home.dataController.homeMovieNavigationService.resolve = async () => null;
    });
    await card.locator('[data-hero-action="watchlist"]').click();
    const toast = page.locator('.utils-toast').filter({ hasText: 'Не нашли этот фильм на Кинопоиске' });
    await expect(toast).toBeVisible();
    expect(await emulator.listDocuments('favorites')).toEqual([]);
    await toast.getByRole('button', { name: 'Открыть фильм' }).click();
    await page.waitForURL(/movie-details\.html\?resolveTmdbId=\d+/);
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
