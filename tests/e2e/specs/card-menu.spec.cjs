/**
 * The ⋮ menu of the poster card on Home, in the catalogue and on the studio page: the cards are drawn without
 * the viewer's bookmarks, so the menu reads the film's own when it opens.
 */
const { test, expect, emulator, setTheme, waitForStillness } = require('../lib/fixtures.cjs');
const { SECTIONS, kinopoiskIdFor } = require('../lib/catalog.cjs');

const film = SECTIONS.films[0];
const movieId = kinopoiskIdFor(film.id);

const bookmark = async id => (await emulator.listDocuments('favorites')).find(doc => Number(doc.movieId) === id);

for (const [name, url, grid] of [
    ['Home', 'src/pages/home/home.html', '#films-grid'],
    ['the catalogue', 'src/pages/catalog/catalog.html?category=films&keyword=207317', '#catalogGrid'],
    ['the studio page', 'src/pages/studio/studio.html?id=777', '#studioGrid']
]) {
    test(`the card menu on ${name} shows and changes the film's status`, async ({ page, extension }, testInfo) => {
        await emulator.putDocument(`favorites/${extension.user.uid}_${movieId}`, {
            userId: extension.user.uid, movieId, movieTitle: film.title, status: 'watching', isFavorite: true, notes: 'моя заметка'
        });
        await page.goto(extension.url(url));
        const card = page.locator(`${grid} .movie-card-component[data-tmdb-id="${film.id}"]`);
        const menu = card.locator('.mc-menu-dropdown');
        const item = action => menu.locator(`[data-action="${action}"]`);
        await expect(card).toBeVisible();
        await waitForStillness(page);

        await expect(card.locator('.mc-badge')).toHaveCount(1);
        await expect(card.locator('.mc-badge')).toContainText('КП');
        await expect(card.locator('.mc-menu-btn')).toBeVisible();

        await card.locator('.mc-menu-btn').click();
        await expect(menu).toBeVisible();
        await expect(item('toggle-favorite')).toBeFocused();
        await expect(item('toggle-watching')).toHaveAttribute('data-is-watching', 'true');
        await expect(item('toggle-favorite')).toHaveAttribute('data-is-favorite', 'true');
        for (const theme of ['dark', 'light']) {
            // Loads the page again, so the menu is closed after it.
            await setTheme(page, theme);
            await card.locator('.mc-menu-btn').click();
            await expect(item('toggle-watching')).toHaveAttribute('data-is-watching', 'true');
            await expect(menu).toBeVisible();
            await testInfo.attach(`menu-${theme}`, { body: await page.screenshot({ path: process.env.CARD_SHOTS ? `${process.env.CARD_SHOTS}/${grid.slice(1)}-${theme}.png` : undefined }), contentType: 'image/png' });
        }
        // No item is cut off by the row that scrolls sideways.
        const box = await menu.evaluate(node => [node.scrollHeight, node.clientHeight]);
        expect(box[0]).toBeLessThanOrEqual(box[1]);

        await item('toggle-watchlist').click();
        await expect(menu).toBeHidden();
        await expect.poll(async () => (await bookmark(movieId))?.status).toBe('plan_to_watch');
        const saved = await bookmark(movieId);
        expect([saved.isFavorite, saved.notes]).toEqual([true, 'моя заметка']);
        await expect(page).toHaveURL(new RegExp(url.split('?')[0]));

        // Taking the status off deletes the bookmark; one with a note is asked about.
        await card.locator('.mc-menu-btn').click();
        await expect(card.locator('.mc-menu-btn[aria-busy]')).toHaveCount(0);
        await item('toggle-watchlist').click();
        const dialog = page.getByRole('alertdialog', { name: 'Убрать из закладок?' });
        await dialog.locator('[data-confirm-dialog="cancel"]').click();
        await expect(dialog).toBeHidden();
        expect((await bookmark(movieId)).notes).toBe('моя заметка');

        // A film with no bookmark, from the keyboard.
        const other = SECTIONS.films[1];
        const second = page.locator(`${grid} .movie-card-component[data-tmdb-id="${other.id}"]`);
        await second.locator('.mc-menu-btn').focus();
        await page.keyboard.press('ArrowDown');
        await expect(second.locator('.mc-menu-dropdown [data-action="toggle-favorite"]')).toBeFocused();
        await second.locator('[data-action="toggle-watchlist"]').focus();
        await page.keyboard.press('Enter');
        const added = () => bookmark(kinopoiskIdFor(other.id));
        await expect.poll(async () => (await added())?.status).toBe('plan_to_watch');
        expect((await added()).movieTitle).toBe(other.title);
    });
}
