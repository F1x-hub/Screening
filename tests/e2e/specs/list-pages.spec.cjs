/**
 * Favorites, Watchlist, Watching and custom collections live in Bookmarks, so an
 * old link to one must land on its tab or collection there. The card's quick actions
 * and the collection menu run through the shared handlers.
 */
const { test, expect, emulator, storeTheme, waitForStillness } = require('../lib/fixtures.cjs');

const OLD_LINKS = [
    { name: 'Favorites', path: 'src/pages/favorites/favorites.html', filter: 'favorite', other: 'watching' },
    { name: 'Watchlist', path: 'src/pages/watchlist/watchlist.html', filter: 'plan_to_watch', other: 'favorite' },
    { name: 'Watching', path: 'src/pages/watching/watching.html', filter: 'watching', other: 'plan_to_watch' }
];

function seedBookmark(extension, movieId, status) {
    return emulator.putDocument(`favorites/${extension.user.uid}_${movieId}`, {
        userId: extension.user.uid,
        movieId,
        movieTitle: `Фильм ${movieId}`,
        status
    });
}

for (const { name, path, filter, other } of OLD_LINKS) {
    test(`an old ${name} link opens that Bookmarks tab, and Back does not return to it`, async ({ page, extension }) => {
        await seedBookmark(extension, 101, filter);
        await seedBookmark(extension, 102, other);
        const before = page.url();

        await page.goto(extension.url(path));

        await expect(page).toHaveURL(new RegExp(`/bookmarks/bookmarks\\.html\\?filter=${filter}$`));
        await expect(page.locator(`#bmTabs [data-tab="${filter}"]`)).toHaveAttribute('aria-selected', 'true');
        // «Продолжить» can show the same title, so only the library grid is checked, and there only the
        // card's title link: a card without a poster also writes the title on its placeholder.
        const title = name => page.locator('#bmList .bm-card__title', { hasText: name });
        await expect(title('Фильм 101')).toBeVisible();
        await expect(title('Фильм 102')).toHaveCount(0);

        await page.goBack();
        await expect(page).toHaveURL(before);
    });
}

const OLD_COLLECTION_LINKS = [
    { name: 'collection page', path: 'src/pages/collection/collection.html?id=list-1' },
    { name: 'Ratings ?collection=', path: 'src/pages/ratings/ratings.html?collection=list-1' }
];

for (const { name, path } of OLD_COLLECTION_LINKS) {
    test(`an old ${name} link opens the collection in Bookmarks, and Back does not return to it`, async ({ page, extension }) => {
        await emulator.putDocument(`users/${extension.user.uid}/collections/list-1`, { id: 'list-1', name: 'Подборка', icon: 'L' });
        const before = page.url();

        await page.goto(extension.url(path));

        await expect(page).toHaveURL(/\/bookmarks\/bookmarks\.html\?filter=collection:list-1$/);
        await expect(page.locator('#bmCollection')).toBeVisible();
        await expect(page.locator('#bmCollTitle')).toHaveText('Подборка');
        await expect(page.locator('#bmCollMenuBtn')).toBeVisible();
        await expect(page.locator('#bmCollList')).toContainText('Коллекция пуста');

        await page.goBack();
        await expect(page).toHaveURL(before);
    });
}

test('an open collection asks to sign in after signing out', async ({ page, extension }) => {
    await emulator.putDocument(`users/${extension.user.uid}/collections/list-1`, { id: 'list-1', name: 'Подборка', icon: 'L' });

    await page.goto(extension.url('src/pages/bookmarks/bookmarks.html?filter=collection:list-1'));
    await expect(page.locator('#bmCollection')).toBeVisible();

    await page.evaluate(() => globalThis.firebaseManager.signOut());

    await expect(page.locator('#bmBlank')).toContainText('Войдите, чтобы видеть закладки');
    await expect(page.locator('#bmCollection')).toBeHidden();
    await expect(page.locator('#bmShelves [data-bm-action="open-collection"]')).toHaveCount(0);
});

for (const theme of ['dark', 'light']) {
    test(`card quick actions switch the status, the heart and a collection (${theme})`, async ({ page, extension }, testInfo) => {
        await seedBookmark(extension, 101, 'watching');
        await emulator.putDocument(`users/${extension.user.uid}/collections/list-1`, { id: 'list-1', name: 'Подборка', icon: 'L', movieIds: [] });
        await storeTheme(page, theme);

        await page.goto(extension.url('src/pages/bookmarks/bookmarks.html'));
        await expect(page.locator('html')).toHaveClass(new RegExp(`${theme}-theme`));
        const card = page.locator('#bmList .bm-card[data-key="card-101"]');
        await expect(card).toBeVisible();
        const quick = action => card.locator(`.bm-quick [data-action="${action}"]`);

        // Another status moves the bookmark; one status at a time.
        await card.hover();
        await expect(quick('toggle-watching')).toHaveAttribute('aria-pressed', 'true');
        await quick('toggle-watched').click();
        await expect(quick('toggle-watched')).toHaveAttribute('aria-pressed', 'true');
        await expect(quick('toggle-watching')).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(async () => (await emulator.listDocuments('favorites')).find(doc => doc.movieId === 101)?.status)
            .toBe('watched');
        await expect(page.locator('#bmTabs [data-tab="watched"] [data-count]')).toHaveText('1');
        await expect(page.locator('#bmTabs [data-tab="watching"] [data-count]')).toHaveText('0');

        // The heart is a mark on top of the status.
        await card.hover();
        await quick('toggle-favorite').click();
        await expect(card.locator('.bm-card__fav')).toBeVisible();
        await expect.poll(async () => (await emulator.listDocuments('favorites')).find(doc => doc.movieId === 101)?.isFavorite)
            .toBe(true);
        await expect(page.locator('#bmTabs [data-tab="favorite"] [data-count]')).toHaveText('1');

        // «В коллекцию» ticks at once and is saved.
        await card.hover();
        await card.locator('.bm-quick [data-bm-action="pick"]').click();
        const popover = page.locator('#bmPopover');
        await expect(popover).toBeVisible();
        const row = popover.locator('[data-bm-action="pick-toggle"][data-id="list-1"]');
        await row.click();
        await expect(row).toHaveAttribute('aria-checked', 'true');
        await expect.poll(async () => (await emulator.listDocuments(`users/${extension.user.uid}/collections`))[0]?.movieIds)
            .toEqual([101]);
        await waitForStillness(page);
        const file = testInfo.outputPath(`card-picker-${theme}.png`);
        await page.screenshot({ path: file, fullPage: true });
        await testInfo.attach(`card-picker-${theme}`, { path: file, contentType: 'image/png' });
        await page.keyboard.press('Escape');
        await expect(popover).toBeHidden();

        // Without its status the film stays for its heart.
        const stored = async () => (await emulator.listDocuments('favorites')).find(doc => doc.movieId === 101);
        await card.hover();
        await quick('toggle-watched').click();
        await expect(quick('toggle-watched')).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(async () => (await stored())?.status).toBe(null);
        // Without both the library drops it, at once and without a question; «Отменить» brings it back.
        await card.hover();
        await quick('toggle-favorite').click();
        await expect(card).toHaveCount(0);
        await expect.poll(stored).toBe(undefined);
        await page.getByRole('button', { name: 'Отменить' }).last().click();
        await expect(card.locator('.bm-card__fav')).toBeVisible();
        await expect.poll(async () => (await stored())?.isFavorite).toBe(true);
    });

    test(`deleting an open collection asks through the shared dialog (${theme})`, async ({ page, extension }, testInfo) => {
        await emulator.putDocument(`users/${extension.user.uid}/collections/list-1`, { id: 'list-1', name: 'Подборка', icon: 'L' });
        await storeTheme(page, theme);

        await page.goto(extension.url('src/pages/bookmarks/bookmarks.html?filter=collection:list-1'));
        await expect(page.locator('html')).toHaveClass(new RegExp(`${theme}-theme`));
        await expect(page.locator('#bmCollList')).toContainText('Коллекция пуста');

        const shoot = async name => {
            await waitForStillness(page);
            const file = testInfo.outputPath(`${name}-${theme}.png`);
            await page.screenshot({ path: file, fullPage: true });
            await testInfo.attach(`${name}-${theme}`, { path: file, contentType: 'image/png' });
        };
        await shoot('collection-empty');

        const askToDelete = async () => {
            await page.locator('#bmCollMenuBtn').click();
            await page.locator('#bmPopover [data-bm-action="collection-delete"]').click();
            await expect(page.locator('.confirm-dialog__title')).toHaveText('Удалить коллекцию «Подборка»?');
        };

        await askToDelete();
        await shoot('collection-delete-dialog');
        await page.keyboard.press('Escape');
        await expect(page.locator('.confirm-dialog')).toBeHidden();
        await expect(page.locator('#bmCollection')).toBeVisible();

        await askToDelete();
        await page.locator('[data-confirm-dialog="confirm"]').click();
        await expect(page.locator('#bmCollection')).toBeHidden();
        await expect(page).toHaveURL(/\/bookmarks\/bookmarks\.html$/);
        // No bookmarks and no collections left: the empty screen.
        await expect(page.locator('#bmBlank')).toContainText('Здесь будут ваши фильмы и сериалы');
        await expect.poll(async () => (await emulator.listDocuments(`users/${extension.user.uid}/collections`)).length).toBe(0);
    });
}
