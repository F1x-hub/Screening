/**
 * chrome.storage answers only after a page could already have painted. Settings that
 * corrected themselves then would show the wrong language and the wrong switches first
 * and move what stands below them, so the texts, the section and its switches have to be
 * final from the first frame. The frames below rule out hiding the page instead: a title
 * that is not there, or not visible, fails as well.
 */
const { test, expect, storeTheme, waitForStillness } = require('../lib/fixtures.cjs');

const THEMES = ['dark', 'light'];
const SETTINGS = 'src/pages/settings/settings.html';
const SECTIONS = ['appearance', 'language', 'extras', 'news', 'integrations', 'tv', 'updates', 'mediaplayer'];
const RUSSIAN = 'Настройки | visible | pane-appearance | Основные';
const ENGLISH = 'Settings | visible | pane-appearance | General';

test.use({ startSignedIn: false });

/** Runs before the page's scripts and keeps what each frame is about to paint. */
function recordFrames() {
    const frames = globalThis.__e2eFrames = [];
    const describe = () => {
        const title = document.querySelector('h1');
        const pane = document.querySelector('.settings-pane.active');
        const isOn = [...pane.querySelectorAll('input:checked')].map(input => input.id || input.value);
        return [title.textContent, getComputedStyle(title).visibility, pane.id, pane.querySelector('h2')?.textContent, ...isOn].join(' | ');
    };
    const onFrame = () => {
        // A frame with a body but without the last section would paint a page still being parsed.
        if (document.body) frames.push(document.getElementById('pane-mediaplayer') ? describe() : 'a page still being parsed');
        requestAnimationFrame(onFrame);
    };
    requestAnimationFrame(onFrame);
}

/** Loads Settings and expects what it shows, `start` first, to be final from the first frame. Returns that frame. */
async function expectFinalFromFirstFrame(page, { url }, motion, start, label, theme = 'dark') {
    const report = await motion.pageLoad(label, theme, async () => {
        await page.goto(url(SETTINGS));
        await page.locator('.nav-header').waitFor();
        await waitForStillness(page);
    });
    const frames = await page.evaluate(() => globalThis.__e2eFrames);
    expect.soft(report.shifts.jumps, 'anything moved while the page loaded').toEqual([]);
    expect.soft(frames.length, 'no frames were recorded').toBeGreaterThan(0);
    expect.soft([...new Set(frames)], 'the page changed between frames').toHaveLength(1);
    expect.soft(frames[0]).toContain(start);
    return frames[0];
}

async function chooseLanguage(page, nativeName) {
    await page.locator('#languageDropdown .dropdown-trigger').click();
    await page.locator('#languageDropdown .dropdown-option', { hasText: nativeName }).click();
    await expect(page.locator('#languageDropdown .selected-name')).toHaveText(nativeName);
}

test.beforeEach(async ({ page }) => {
    await page.addInitScript(recordFrames);
});

// As on a new profile: nothing is saved and there is no copy of it yet.
test('with no language saved, following the browser language', async ({ page, extension, motion }) => {
    await page.goto(extension.url(SETTINGS));
    await waitForStillness(page);
    await page.evaluate(() => localStorage.removeItem('movieExtensionLanguage'));

    await expectFinalFromFirstFrame(page, extension, motion, RUSSIAN, 'settings-new-profile');
});

for (const theme of THEMES) {
    test(`a returning visit, ${theme} theme`, async ({ page, extension, motion }) => {
        await page.goto(extension.url(SETTINGS));
        await storeTheme(page, theme);
        await page.reload();
        await waitForStillness(page);

        await expectFinalFromFirstFrame(page, extension, motion, RUSSIAN, 'settings-return', theme);
    });

    test.describe('signed in', () => {
        test.use({ startSignedIn: true });

        test(`a returning visit, ${theme} theme`, async ({ page, extension, motion }) => {
            await page.goto(extension.url(SETTINGS));
            await storeTheme(page, theme);
            await page.reload();
            await waitForStillness(page);

            await expectFinalFromFirstFrame(page, extension, motion, RUSSIAN, 'settings-return-signed-in', theme);
        });
    });
}

for (const section of SECTIONS) {
    test(`a returning visit to the ${section} section`, async ({ page, extension, motion }) => {
        await page.goto(extension.url(SETTINGS));
        await waitForStillness(page);
        await page.locator(`.sidebar-link[data-target="${section}"]`).click();
        await waitForStillness(page);

        await expectFinalFromFirstFrame(page, extension, motion, `Настройки | visible | pane-${section} | `, `settings-return-to-${section}`);
    });
}

test('a switch turned here holds from the first frame of the next load', async ({ page, extension, motion }) => {
    await page.goto(extension.url(SETTINGS));
    await page.locator('.sidebar-link[data-target="extras"]').click();
    for (const id of ['gamesToggle', 'animeRadioToggle']) await page.locator(`.toggle-switch:has(#${id})`).click();
    await expect(page.locator('#radioSourceGroup')).toBeVisible();

    const frame = await expectFinalFromFirstFrame(page, extension, motion, 'pane-extras', 'settings-after-switching');
    expect(frame).toContain('gamesToggle');
    expect(frame).toContain('animeRadioToggle');
});

test('a language chosen here applies at once and holds from the next load, in both directions', async ({ page, extension, motion }) => {
    await page.goto(extension.url(SETTINGS));
    await waitForStillness(page);

    await chooseLanguage(page, 'English');
    await expect(page.locator('h1')).toHaveText('Settings');
    await expectFinalFromFirstFrame(page, extension, motion, ENGLISH, 'settings-after-choosing-english');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await chooseLanguage(page, 'Русский');
    await expect(page.locator('h1')).toHaveText('Настройки');
    await expectFinalFromFirstFrame(page, extension, motion, RUSSIAN, 'settings-after-choosing-russian');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
});

// With no page open, nothing can tell this browser before its next load: that one
// load may correct itself, and the point is that it does and the next is settled.
test('a language changed elsewhere corrects itself and then holds', async ({ page, extension, motion }) => {
    await page.goto(extension.url(SETTINGS));
    await waitForStillness(page);
    await page.goto('about:blank');
    await extension.context.serviceWorkers()[0].evaluate(() => chrome.storage.sync.set({ language: 'en' }));

    await page.goto(extension.url(SETTINGS));
    await expect(page.locator('h1')).toHaveText('Settings');
    await waitForStillness(page);

    await expectFinalFromFirstFrame(page, extension, motion, ENGLISH, 'settings-after-outside-change');
});
