/**
 * What the page does around the write of a rating: «Сохранить» never waits for it, and
 * nothing typed is lost with it. The write itself is the real one; only its timing and
 * outcome are put in the test's hands, by gating the page's own rating service.
 */
const { test, expect: baseExpect, emulator, setTheme, waitForStillness } = require('../lib/fixtures.cjs');
const { SECTIONS, kinopoiskIdFor } = require('../lib/catalog.cjs');

// Soft, so one run reports everything that is wrong with the dialog.
const expect = baseExpect.configure({ soft: true });
const film = SECTIONS.films[0];
const movieId = kinopoiskIdFor(film.id);
const dialog = '#ratingModal';
const saveButton = '#saveRatingBtn';
const rateButton = '.rate-movie-btn';
const review = '#ratingReview';
const draftNote = '#ratingDraft';
const star = rating => `.star-rating-btn[data-rating="${rating}"]`;
const toast = text => `.utils-toast:has-text("${text}")`;
const toastButton = text => `.utils-toast__action:has-text("${text}")`;
const drafts = page => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('rating_draft_')));

async function openFilmPage(page, extension) {
    await page.goto(extension.url('src/pages/home/home.html'));
    const card = page.locator('#films-grid .movie-card-component [data-action="view-details"]').first();
    await baseExpect(card).toBeAttached();
    await card.click();
    await baseExpect(page.locator('h1.movie-detail-page-title')).toHaveText(film.title);
    await waitForStillness(page);
}

async function openDialog(page) {
    await page.locator(rateButton).click();
    await baseExpect(page.locator(dialog)).toBeVisible();
    await waitForStillness(page);
}

/** Holds every write until the test calls __e2eGate.release() or .fail(). */
async function gateRatingWrites(page) {
    await page.evaluate(() => {
        const service = globalThis.firebaseManager.getRatingService();
        const write = service.addOrUpdateRating.bind(service);
        const gate = { calls: 0 };
        gate.opened = new Promise((resolve, reject) => {
            gate.release = () => resolve();
            gate.fail = () => reject(new Error('Failed to save rating: simulated outage'));
        });
        gate.opened.catch(() => {});
        service.addOrUpdateRating = async (...args) => {
            gate.calls++;
            await gate.opened;
            return write(...args);
        };
        globalThis.__e2eGate = gate;
    });
}

const writeAttempts = page => page.evaluate(() => globalThis.__e2eGate.calls);

for (const theme of ['dark', 'light']) {
    test(`a save closes the dialog and shows the rating before the server answers (${theme})`, async ({ page, extension }) => {
        await setTheme(page, theme);
        await openFilmPage(page, extension);
        await openDialog(page);
        await page.locator(star(8)).click();
        await gateRatingWrites(page);

        await test.step('one press, one write, no waiting', async () => {
            await page.locator(saveButton).dblclick();
            await expect(page.locator(dialog)).toBeHidden({ timeout: 1000 });
            await expect(page.locator(rateButton)).toHaveAttribute('data-user-rating', '8');
            expect(await writeAttempts(page)).toBe(1);
            // The second half of the double click must not press what is under the dialog.
            await expect(page).toHaveURL(new RegExp(`movieId=${movieId}`));
        });

        await test.step('success is announced once it is one', async () => {
            await expect(page.locator('.utils-toast')).toHaveCount(0);
            expect(await emulator.listDocuments('ratings')).toEqual([]);
            await page.evaluate(() => globalThis.__e2eGate.release());
            await expect(page.locator(toast('Добавлено в «Просмотрено»'))).toBeVisible();
            await expect.poll(() => emulator.listDocuments('ratings')).toEqual([
                baseExpect.objectContaining({ rating: 8, userId: extension.user.uid, movieId })
            ]);
            await expect.poll(() => drafts(page)).toEqual([]);
        });

        await test.step('a second rating goes after the first', async () => {
            await gateRatingWrites(page);
            await openDialog(page);
            await page.locator(star(5)).click();
            await page.locator(saveButton).click();
            await expect(page.locator(rateButton)).toBeFocused();
            await openDialog(page);
            await expect(page.locator(star(5))).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator(draftNote)).toBeHidden();
            await page.locator(star(9)).click();
            await page.locator(saveButton).click();
            await expect(page.locator(rateButton)).toHaveAttribute('data-user-rating', '9');
            expect(await writeAttempts(page)).toBe(1);
            await page.evaluate(() => globalThis.__e2eGate.release());
            await expect.poll(() => writeAttempts(page)).toBe(2);
            await expect.poll(async () => (await emulator.listDocuments('ratings'))[0].rating).toBe(9);
            await expect(page.locator(toast('Оценка сохранена'))).toBeVisible();
        });
    });

    test(`a text closed without saving is there the next time (${theme})`, async ({ page, extension }) => {
        await setTheme(page, theme);
        await openFilmPage(page, extension);
        await openDialog(page);
        await page.locator(star(7)).click();
        await page.locator('#writeReviewBtn').click();
        await page.locator(review).fill('Мысль, которую я писал десять минут');
        await page.keyboard.press('Escape');
        await expect(page.locator(dialog)).toBeHidden();

        await page.locator(toastButton('Дописать')).click();
        await expect(page.locator(dialog)).toBeVisible();
        await expect(page.locator(review)).toHaveValue('Мысль, которую я писал десять минут');

        // The page is closed and opened again.
        await openFilmPage(page, extension);
        await openDialog(page);
        await expect(page.locator(draftNote)).toBeVisible();
        await expect(page.locator(review)).toHaveValue('Мысль, которую я писал десять минут');
        await expect(page.locator(star(7))).toHaveAttribute('aria-pressed', 'true');
        await page.screenshot({ path: test.info().outputPath(`draft-${theme}.png`) });

        await page.locator(saveButton).click();
        await expect.poll(() => emulator.listDocuments('ratings')).toEqual([
            baseExpect.objectContaining({ rating: 7, review: 'Мысль, которую я писал десять минут' })
        ]);
        await expect.poll(() => drafts(page)).toEqual([]);
        await openDialog(page);
        await expect(page.locator(draftNote)).toBeHidden();
    });
}

test('a failed write takes the rating back and gives the choice back', async ({ page, extension }) => {
    await openFilmPage(page, extension);
    await openDialog(page);
    await page.locator(star(6)).click();
    await gateRatingWrites(page);
    await page.locator(saveButton).click();
    await expect(page.locator(rateButton)).toHaveAttribute('data-user-rating', '6');
    await page.evaluate(() => globalThis.__e2eGate.fail());

    await expect(page.locator(toast('Не удалось сохранить оценку'))).toBeVisible();
    await expect(page.locator(rateButton)).not.toHaveAttribute('data-user-rating', '6');
    await page.screenshot({ path: test.info().outputPath('failed-save.png') });
    expect(await emulator.listDocuments('ratings')).toEqual([]);

    await page.locator(toastButton('Открыть снова')).click();
    await expect(page.locator(dialog)).toBeVisible();
    await expect(page.locator(star(6))).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(draftNote)).toBeVisible();
    await page.evaluate(() => { globalThis.__e2eGate.opened = Promise.resolve(); });
    await page.locator(saveButton).click();
    await expect.poll(() => emulator.listDocuments('ratings')).toEqual([baseExpect.objectContaining({ rating: 6 })]);
});

test('a page left in the middle of a save leaves it to the next one', async ({ page, extension }) => {
    await openFilmPage(page, extension);
    await openDialog(page);
    await page.locator(star(10)).click();
    await page.locator('#writeReviewBtn').click();
    await page.locator(review).fill('Уже ухожу');
    // The gate never opens: this page's write does not get out.
    await gateRatingWrites(page);
    await page.locator(saveButton).click();
    await page.goto(extension.url('src/pages/home/home.html'));

    await expect.poll(() => emulator.listDocuments('ratings')).toEqual([
        baseExpect.objectContaining({ rating: 10, review: 'Уже ухожу', movieId })
    ]);
    await expect.poll(() => drafts(page)).toEqual([]);
});
