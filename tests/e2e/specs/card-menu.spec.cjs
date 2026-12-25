/**
 * The ⋮ menu of the poster card on Home, in the catalogue and on the studio page: the cards are drawn without
 * the viewer's bookmarks, so the menu reads the film's own, and the collections, when it opens.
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
        await expect(card.locator('.mc-menu-btn')).toBeFocused();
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

        // The heart does not depend on the status: without the status the film stays for its heart.
        const press = async action => {
            await card.locator('.mc-menu-btn').click();
            await expect(card.locator('.mc-menu-btn[aria-busy]')).toHaveCount(0);
            await item(action).click();
        };
        // Notices stand in a stack: the newest is the last.
        const undo = page.getByRole('button', { name: 'Отменить' }).last();
        await press('toggle-watchlist');
        await expect.poll(async () => (await bookmark(movieId))?.status).toBe(null);
        expect((await bookmark(movieId)).isFavorite).toBe(true);
        await undo.click();
        await expect.poll(async () => (await bookmark(movieId))?.status).toBe('plan_to_watch');

        // Without both the bookmark goes, and «Отменить» brings it back with its note.
        await press('toggle-watchlist');
        await press('toggle-favorite');
        await expect.poll(() => bookmark(movieId)).toBe(undefined);
        await undo.click();
        await expect.poll(async () => (await bookmark(movieId))?.isFavorite).toBe(true);
        expect((await bookmark(movieId)).notes).toBe('моя заметка');

        // A film with no bookmark, from the keyboard.
        const other = SECTIONS.films[1];
        const second = page.locator(`${grid} .movie-card-component[data-tmdb-id="${other.id}"]`);
        await second.locator('.mc-menu-btn').focus();
        await page.keyboard.press('ArrowDown');
        await expect(second.locator('.mc-menu-dropdown [data-action="toggle-favorite"]')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(second.locator('.mc-menu-btn')).toBeFocused();
        await page.keyboard.press('Enter');
        for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowDown');
        await expect(second.locator('[data-action="toggle-watchlist"]')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(second.locator('.mc-menu-btn')).toBeFocused();
        const added = () => bookmark(kinopoiskIdFor(other.id));
        await expect.poll(async () => (await added())?.status).toBe('plan_to_watch');
        expect((await added()).movieTitle).toBe(other.title);
    });
}

test('the menu puts the film into a collection, on a narrow page too', async ({ page, extension }) => {
    const list = `users/${extension.user.uid}/collections/evenings`;
    await emulator.putDocument(list, { id: 'evenings', name: 'Зимние вечера', icon: '❄️', movieIds: [], createdAt: new Date() });
    const inList = async () => ((await emulator.listDocuments(`users/${extension.user.uid}/collections`)).find(doc => doc.name === 'Зимние вечера')?.movieIds || []).map(Number);
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto(extension.url('src/pages/home/home.html'));
    const card = page.locator(`#films-grid .movie-card-component[data-tmdb-id="${film.id}"]`);
    const menu = card.locator('.mc-menu-dropdown');
    const collection = menu.getByRole('menuitemcheckbox', { name: 'Зимние вечера' });
    await expect(card).toBeVisible();
    await waitForStillness(page);

    // The second click of a double one neither closes the menu nor chooses what has opened under it.
    await card.locator('.mc-menu-btn').dblclick();
    await expect(menu).toBeVisible();
    await expect(collection).toHaveAttribute('aria-checked', 'false');
    const [box, view] = [await menu.boundingBox(), page.viewportSize()];
    expect([box.x >= 0, box.y >= 0, box.x + box.width <= view.width, box.y + box.height <= view.height]).toEqual([true, true, true, true]);

    // A double click on an item acts once and does not open the film under it.
    await collection.dblclick();
    await expect(menu).toBeHidden();
    await expect.poll(inList).toEqual([movieId]);
    await expect(page).toHaveURL(/home\.html/);
    expect((await emulator.listDocuments('favorites')).length).toBe(0);

    // Every other card knows the collection at once; the undo takes the film out again.
    await card.locator('.mc-menu-btn').click();
    await expect(collection).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Отменить' }).last().click();
    await expect.poll(inList).toEqual([]);

    // A press elsewhere closes the menu and presses nothing else.
    await card.locator('.mc-menu-btn').click();
    await page.mouse.click(2, 60);
    await expect(menu).toBeHidden();
});
