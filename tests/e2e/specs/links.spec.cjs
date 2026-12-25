/**
 * Films and people are real links: the browser opens them, so the middle button and «Открыть
 * в новой вкладке» work wherever a card or a name is shown.
 */
const { test, expect, emulator } = require('../lib/fixtures.cjs');
const { SECTIONS } = require('../lib/catalog.cjs');

const film = SECTIONS.films[0];

async function openedByMiddleButton(page, target, options = {}) {
    const [opened] = await Promise.all([page.context().waitForEvent('page'), target.click({ button: 'middle', ...options })]);
    await opened.waitForURL(/\.html/);
    const address = new URL(opened.url());
    await opened.close();
    return address;
}

test('the hero and a card of Home open the film in a new tab', async ({ page, extension }) => {
    await page.goto(extension.url('src/pages/home/home.html'));
    const hero = page.locator('.featured-card:not([hidden])').first();
    await expect(page.locator('#films-grid .movie-card-component').first()).toBeVisible();
    const { width } = await hero.boundingBox();

    // An empty place of the hero: the link of its title lies over the whole card.
    const fromHero = await openedByMiddleButton(page, hero, { position: { x: width - 60, y: 60 } });
    expect(fromHero.pathname).toContain('/movie-details/');
    expect(fromHero.searchParams.get('title')).toBeTruthy();

    const fromCard = await openedByMiddleButton(page, page.locator('#films-grid .mc-poster').first());
    expect(fromCard.searchParams.get('title')).toBe(film.title);
    await expect(page).toHaveURL(/\/home\/home\.html/);
});

test('who rated a film stands on one line, and every name leads to a profile', async ({ page, extension }) => {
    const { uid } = extension.user;
    await emulator.putDocument(`movies/${film.id}`, { kinopoiskId: film.id, name: film.title, year: 2024, hasCommunityRating: true });
    for (const [userId, userName, day] of [[uid, 'E2E', 10], ['friend-1', 'Аня Сергеева', 3]]) {
        await emulator.putDocument(`users/${userId}`, { displayName: userName, approvalStatus: 'approved' });
        await emulator.putDocument(`ratings/${userId}_${film.id}`, {
            userId, userName, userDisplayName: userName, movieId: film.id, movieTitle: film.title, rating: 8, createdAt: new Date(2026, 5, day)
        });
    }
    await page.goto(extension.url('src/pages/ratings/ratings.html'));
    const row = page.locator('.mc-user-info').first();
    await expect(row.locator('.mc-raters-count')).toBeVisible();

    /** How far apart the middles of these parts lie, in pixels. */
    const spread = (place, parts) => place.evaluate((element, selectors) => {
        const middles = selectors.map(selector => element.querySelector(selector).getBoundingClientRect()).map(box => box.top + box.height / 2);
        return Math.max(...middles) - Math.min(...middles);
    }, parts);
    expect(await spread(row, ['.mc-user-avatar', '.mc-user-name', '.mc-user-rating', '.mc-raters-count'])).toBeLessThan(3);

    await row.locator('.mc-raters-count').click();
    const friend = row.locator('.mc-rater-row', { hasText: 'Аня Сергеева' });
    await expect(friend).toBeVisible();
    expect(await spread(friend, ['.mc-rater-avatar', '.mc-rater-details', '.mc-rater-score'])).toBeLessThan(3);

    expect((await openedByMiddleButton(page, friend)).searchParams.get('userId')).toBe('friend-1');
    await row.locator('.mc-user-link').click();
    await expect(page).toHaveURL(new RegExp(`/profile/profile\\.html\\?userId=${uid}$`));
});
