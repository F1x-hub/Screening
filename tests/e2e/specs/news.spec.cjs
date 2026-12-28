/**
 * «Новости»: a seeded `newsFeed/head` and one day part, in both themes and at phone width. Checks the
 * count in «Афиша», «Выпуск» (the main story, dates, what stayed out), the reading panel (the text,
 * how the story went, the AI digest and its original, outlets, trailers, keys), «Лента» with its type
 * chips, search and item menu, the settings panel (saved at once) and Settings → «Новости» with a
 * source that does not respond. Russian-language sources: the RU/EN mark, translation only for an item
 * in another language than the interface (both directions), `preferLang` choosing which copy of a
 * two-language story leads, blogs hidden until Settings turns them on (then marked «Блог»), and the
 * v2 blocks in Settings.
 */
const { test, expect, emulator, movedBy, setTheme, waitForStillness } = require('../lib/fixtures.cjs');
const config = require('../lib/config.cjs');

const NOW = new Date(config.PINNED_DATE).getTime();
const MINUTE = 60 * 1000;
const at = minutesAgo => new Date(NOW - minutesAgo * MINUTE).toISOString();
const day = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(NOW));

const film = (id, title, titleRu, extra = {}) => ({ tmdbId: id, mediaType: 'movie', title, titleRu, year: 2026, posterPath: `/e2e-poster-${id}.jpg`, backdropPath: `/e2e-backdrop-${id}.jpg`, ...extra });
const base = { lang: 'en', outletCount: 1, also: [], titles: [], people: [], video: null, spoiler: { flagged: false }, bodyRef: null, image: null, summary: '' };

const HARBOR = { key: 'movie:11', name: 'The Long Harbor 2', nameRu: 'Долгая гавань 2' };

const ITEMS = [
    {
        ...base, id: 'n-cast', url: 'https://deadline.com/cast', sourceId: 'deadline', category: 'movie', types: ['casting'],
        title: 'The Long Harbor adds two leads as production moves to Iceland', summary: 'The sequel keeps its director and starts shooting in March.',
        publishedAt: at(40), image: { url: 'https://deadline.com/cast.jpg' }, outletCount: 3, bodyRef: `${day}_0`,
        also: [{ sourceId: 'variety', url: 'https://variety.com/cast', publishedAt: at(50) }, { sourceId: 'thr', url: 'https://thr.com/cast', publishedAt: at(70) }],
        titles: [film(11, 'The Long Harbor 2', 'Долгая гавань 2')], story: HARBOR
    },
    {
        // The collector's digester wrote the Russian headline and text.
        ...base, id: 'n-harbor', url: 'https://indiewire.com/harbor', sourceId: 'indiewire', category: 'movie', types: ['other'],
        title: 'The Long Harbor 2 finds its composer', summary: 'Recording starts in May.', publishedAt: at(500),
        titles: [film(11, 'The Long Harbor 2', 'Долгая гавань 2')], story: HARBOR,
        ru: { title: '«Долгая гавань 2» нашла композитора', text: 'Запись музыки начнётся в мае.' }, digested: true
    },
    {
        ...base, id: 'n-trailer', url: 'https://youtube.com/watch?v=abcdefghijk', sourceId: 'yt-studio', category: 'movie', types: ['trailer'],
        title: 'Glass Orchard — Official Teaser', summary: 'First footage from the winter thriller.', publishedAt: at(120),
        image: { url: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg' }, video: { youtubeId: 'abcdefghijk' }, outletCount: 2,
        also: [{ sourceId: 'variety', url: 'https://variety.com/teaser', publishedAt: at(100) }],
        titles: [film(12, 'Glass Orchard', 'Стеклянный сад')]
    },
    {
        ...base, id: 'n-review', url: 'https://indiewire.com/review', sourceId: 'indiewire', category: 'movie', types: ['review'],
        title: 'Review: a quiet drama that earns every one of its long silences', summary: 'The most assured debut of the year.', publishedAt: at(300),
        titles: [film(13, 'White Clocks', 'Белые часы')], outletCount: 2,
        // The same story in Russian, later: it leads with «Русскую версию», not with «Самую раннюю».
        also: [{ sourceId: 'kinonews', url: 'https://kinonews.ru/review', title: 'Рецензия: тихая драма, которой веришь', summary: 'Лучший дебют года.', publishedAt: at(290), lang: 'ru', kind: 'editorial' }]
    },
    {
        ...base, id: 'n-festival', url: 'https://thr.com/festival', sourceId: 'thr', category: 'movie', types: ['festival'],
        title: 'Winter film festival unveils its competition lineup: 18 titles, six debuts', summary: 'The jury will be chaired by a two-time winner.', publishedAt: at(420), outletCount: 2,
        also: [{ sourceId: 'indiewire', url: 'https://indiewire.com/festival', publishedAt: at(430) }]
    },
    {
        ...base, id: 'n-anime', url: 'https://animenewsnetwork.com/x', sourceId: 'ann', category: 'anime', types: ['release_date'],
        title: 'Starfall Academy season 2 sets April premiere', summary: 'The studio confirmed the returning cast.', publishedAt: at(600),
        event: { date: `${new Date(NOW).getUTCFullYear() + 1}-04-09` },
        // A video file of the outlet itself (the collector takes these from Мир фантастики's pages).
        video: { file: 'https://animenewsnetwork.com/e2e/starfall-teaser.mp4' },
        titles: [{ tmdbId: 14, mediaType: 'tv', title: 'Starfall Academy', titleRu: 'Академия звездопада', year: 2025, posterPath: '/e2e-poster-14.jpg', backdropPath: '/e2e-backdrop-14.jpg' }]
    },
    {
        ...base, id: 'n-ru', url: 'https://dtf.ru/cinema/1', sourceId: 'dtf', lang: 'ru', kind: 'editorial', category: 'movie', types: ['digest'],
        title: 'Пять фильмов недели: что посмотреть в выходные', summary: 'Подборка премьер и одна неожиданная находка.', publishedAt: at(700), outletCount: 2,
        also: [{ sourceId: 'variety', url: 'https://variety.com/week', title: 'Five films to watch this weekend', publishedAt: at(720), lang: 'en', kind: 'editorial' }]
    },
    {
        ...base, id: 'n-blog', url: 'https://dtf.ru/u/1', sourceId: 'dtf', lang: 'ru', kind: 'blog', category: 'tv', types: ['review'],
        title: 'Почему третий сезон лучше первых двух', summary: 'Колонка зрителя.', publishedAt: at(800)
    },
    {
        // Russian film, told by a Russian outlet with no linked title: «Чьё кино» reads the text.
        ...base, id: 'n-rufilm', url: 'https://kinonews.ru/rufilm', sourceId: 'kinonews', lang: 'ru', kind: 'editorial', category: 'movie', types: ['other'],
        title: 'В Карелии начались съёмки российского фильма «Северный ветер»', summary: 'Картину поддержал Фонд кино.', publishedAt: at(900)
    }
];
// Off by default: blogs, and Russian film («Чьё кино» is «Зарубежное»).
const HIDDEN = ['n-blog', 'n-rufilm'];
const VISIBLE = ITEMS.filter(item => !HIDDEN.includes(item.id)).length;

const SOURCES = [
    { id: 'variety', name: 'Variety', domain: 'variety.com', group: 'film_tv', perDay: 40, status: 'ok' },
    { id: 'deadline', name: 'Deadline', domain: 'deadline.com', group: 'film_tv', perDay: 30, status: 'ok' },
    { id: 'thr', name: 'The Hollywood Reporter', domain: 'hollywoodreporter.com', group: 'film_tv', perDay: 15, status: 'ok' },
    { id: 'indiewire', name: 'IndieWire', domain: 'indiewire.com', group: 'film_tv', perDay: 8, status: 'ok' },
    { id: 'ann', name: 'Anime News Network', domain: 'animenewsnetwork.com', group: 'anime', perDay: 40, status: 'down', lastSuccessAt: null, lastError: 'HTTP_403' },
    { id: 'yt-studio', name: 'Northlight Pictures', domain: 'youtube.com', group: 'trailers', perDay: 1, status: 'ok' },
    { id: 'dtf', name: 'DTF', domain: 'dtf.ru', group: 'film_tv', lang: 'ru', kind: 'editorial', perDay: 12, status: 'ok' },
    { id: 'kinonews', name: 'Kinonews', domain: 'kinonews.ru', group: 'film_tv', lang: 'ru', kind: 'editorial', perDay: 30, status: 'ok' }
];
const RU_SOURCES = SOURCES.filter(source => source.lang === 'ru');

async function seedFeed() {
    await emulator.putDocument('newsFeed/head', {
        schemaVersion: 1, updatedAtMs: NOW - 5 * MINUTE, top: ['n-cast', 'n-trailer', 'n-festival'],
        days: [{ day, count: ITEMS.length, parts: [{ id: `${day}_0`, rev: 1, count: ITEMS.length }], bodyParts: [{ id: `${day}_0`, rev: 1 }] }],
        sources: SOURCES
    });
    await emulator.putDocument(`newsDays/${day}_0`, { rev: 1, items: ITEMS });
    await emulator.putDocument(`newsBodies/${day}_0`, { bodies: { 'n-cast': 'Both actors join the returning cast.\n\nInteriors will be shot on stages.' } });
}

/** «Лента»: a page opened for the first time shows «Выпуск». */
async function showFeed(page) {
    await expect(page.locator('.news-front, .news-item').first()).toBeVisible({ timeout: 20000 });
    await page.locator('#newsView [data-view="feed"]').click();
}

async function openNews(page, extension) {
    await page.goto(extension.url('src/pages/news/news.html'));
    await showFeed(page);
    await expect(page.locator('.news-item')).toHaveCount(VISIBLE);
}

for (const theme of ['dark', 'light']) {
    test(`news: the issue, the feed, the reading panel, types and keys (${theme})`, async ({ page, extension }, testInfo) => {
        await seedFeed();
        const item = id => page.locator(`.news-item[data-key="${id}"]`);
        const reader = page.locator('#newsReader');
        const read = async id => {
            await item(id).locator('.news-hit').click();
            await expect(reader).toBeVisible();
            await expect(reader.locator('.news-reader__body')).toHaveAttribute('data-key', id);
        };

        await test.step('«Афиша» counts the news before the first visit', async () => {
            await page.goto(extension.url('src/pages/box-office/box-office.html'));
            await expect(page.locator('#navAfishaDot')).toBeVisible({ timeout: 20000 });
            await page.locator('#navMoreBtn').click();
            await expect(page.locator('#navMoreMenu [data-page="news"] [data-news-count]')).toHaveText(String(VISIBLE));
        });

        await page.goto(extension.url('src/pages/news/news.html'));
        await expect(page.locator('.news-front__card--lead')).toBeVisible({ timeout: 20000 });
        await setTheme(page, theme);

        await test.step('«Выпуск» opens first: the main story, trailers, dates, what stayed out', async () => {
            await expect(page).toHaveTitle('Новости — Сеанс');
            await expect(page.locator('#newsSubtitle')).toContainText(`${VISIBLE} новых`);
            await expect(page.locator('#newsCategories [data-category="anime"] .tabs__count')).toHaveText('1');
            await expect(page.locator('#newsView [data-view="issue"]')).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('#newsTypes button')).toHaveCount(0);
            const lead = page.locator('.news-front__card--lead');
            await expect(lead).toHaveAttribute('data-card', 'n-cast');
            await expect(lead.locator('.news-front__meta')).toContainText('4 публикации из 4 изданий');
            await expect(lead.locator('.news-thumb__label')).toHaveText('Кадр TMDB');
            // One dated story is no list of dates: it stands where it would without a date, here with the anime.
            await expect(page.locator('.news-dates')).toHaveCount(0);
            await expect(page.locator('[data-card="n-anime"]')).toBeVisible();
            await page.locator('.news-aside > summary').click();
            await expect(page.locator('.news-aside [data-card="n-ru"]')).toBeVisible();
        });

        await waitForStillness(page);
        await testInfo.attach(`news-issue-${theme}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

        await test.step('the reading panel: how the story went, the AI digest names itself, the arrows go on', async () => {
            await page.locator('.news-front__card--lead .news-front__title .news-hit').click();
            await expect(reader).toBeVisible();
            await expect(reader.locator('.news-reader__text p')).toHaveCount(2);
            await expect(reader.locator('.news-reader__story li')).toHaveCount(2);
            await expect(reader.locator('.news-reader__place')).toContainText('1 из');
            await reader.locator('.news-reader__story .news-hit').click();
            await expect(reader.locator('.news-reader__title')).toHaveText('«Долгая гавань 2» нашла композитора');
            await expect(reader.locator('.news-reader__src').first()).toContainText('составил ИИ по тексту IndieWire');
            await expect(reader.locator('.news-reader__src').first()).toContainText('The Long Harbor 2 finds its composer');
            // Nothing of it is left in English, so the button offers the original.
            await reader.locator('[data-action="translate"]').click();
            await expect(reader.locator('.news-reader__title')).toHaveText('The Long Harbor 2 finds its composer');
            const before = await reader.locator('.news-reader__body').getAttribute('data-key');
            await page.keyboard.press('ArrowRight');
            await expect(reader.locator('.news-reader__body')).not.toHaveAttribute('data-key', before);
            await page.keyboard.press('Escape');
            await expect(reader).toBeHidden();
            await expect(page.locator('.news-front__card--lead')).toHaveAttribute('data-read', 'true');
        });

        await test.step('«Лента» is saved as the view to open with', async () => {
            await page.locator('#newsView [data-view="feed"]').click();
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE);
            await expect.poll(async () => (await page.evaluate(() => chrome.storage.local.get('newsSettings'))).newsSettings?.view.layout).toBe('feed');
            await page.reload();
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE, { timeout: 20000 });
            await expect(page.locator('.news-keys')).toBeVisible();
        });

        await test.step('pictures: the blocked own picture falls back to the TMDB still; no title means no picture', async () => {
            await expect(item('n-cast').locator('.news-thumb img')).toHaveAttribute('src', /image\.tmdb\.org/);
            await expect(item('n-festival').locator('.news-thumb')).toHaveCount(0);
        });

        await test.step('languages: RU/EN beside the source, lang on the text, the Russian copy leads by default', async () => {
            await expect(item('n-cast').locator('.news-lang')).toHaveText('EN');
            await expect(item('n-blog')).toHaveCount(0);
            await expect(item('n-rufilm')).toHaveCount(0);
            await expect(page.locator('#newsActive')).toContainText('Скрыто настройками: 2');
            await expect(item('n-review').locator('.news-source')).toContainText('Kinonews');
            // The interface's own language is not named: only the other one gets its mark.
            await expect(item('n-review').locator('.news-lang')).toHaveCount(0);
            await expect(item('n-review').locator('.news-hit')).toHaveText('Рецензия: тихая драма, которой веришь');
            await expect(item('n-ru').locator('.news-tag--kind')).toHaveCount(0);
            await expect(item('n-ru').locator('.news-hit > span')).toHaveAttribute('lang', 'ru');
            await expect(item('n-ru').locator('.news-item__summary')).toHaveAttribute('lang', 'ru');
            await expect(item('n-cast').locator('.news-hit > span')).toHaveAttribute('lang', 'en');
            await expect(item('n-harbor').locator('.news-hit > span')).toHaveAttribute('lang', 'ru');
        });

        await waitForStillness(page);
        await testInfo.attach(`news-${theme}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

        await test.step('opening an item shows its RSS text and every outlet, and marks it read', async () => {
            await read('n-cast');
            await expect(reader.locator('.news-reader__text p')).toHaveCount(2);
            await expect(reader.locator('.news-outlets a')).toHaveCount(2);
            // Read in the middle of the window, and the wheel turns the page from beside the text too.
            const place = () => reader.evaluate(node => {
                const page = node.querySelector('.news-reader__page').getBoundingClientRect();
                return { shift: Math.abs(page.left + page.right - node.clientWidth), top: node.scrollTop };
            });
            expect((await place()).shift).toBeLessThanOrEqual(2);
            await page.mouse.move(20, 400);
            await page.mouse.wheel(0, 300);
            await expect.poll(async () => (await place()).top).toBeGreaterThan(0);
            await reader.locator('.news-next').click();
            await expect(reader.locator('.news-reader__body')).not.toHaveAttribute('data-key', 'n-cast');
            expect((await place()).top).toBe(0);
            await page.keyboard.press('ArrowLeft');
            await expect(reader.locator('.news-reader__body')).toHaveAttribute('data-key', 'n-cast');
            await expect(reader.locator('.news-reader__tools a')).toHaveAttribute('href', 'https://deadline.com/cast');
            await expect(reader.locator('.news-outlets a .news-lang')).toHaveText(['EN', 'EN']);
            await expect(reader.locator('[data-action="translate"]')).toBeVisible();
            // The article text is read in the full text colour, not the grey of secondary text.
            const colours = await reader.evaluate(node => [getComputedStyle(node.querySelector('.news-reader__text p')).color, getComputedStyle(node.querySelector('.news-reader__title')).color]);
            expect(colours[0]).toBe(colours[1]);
            await waitForStillness(page);
            await testInfo.attach(`news-open-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
        });

        await test.step('Esc closes the menu first, then the panel; so does a press outside; focus returns to the news', async () => {
            await reader.locator('[data-action="menu"]').click();
            await expect(reader.locator('.news-menu__list')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(reader.locator('.news-menu__list')).toBeHidden();
            await expect(reader).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(reader).toBeHidden();
            await expect(item('n-cast').locator('.news-hit')).toBeFocused();
            await expect(item('n-cast')).toHaveAttribute('data-read', 'true');
            await read('n-cast');
            await page.mouse.click(40, 400);
            await expect(reader).toBeHidden();
        });

        await test.step('a Russian item in the Russian interface has no «Перевести»; its outlets carry their language', async () => {
            await read('n-ru');
            await expect(reader.locator('.news-reader__text')).toHaveAttribute('lang', 'ru');
            await expect(reader.locator('[data-action="translate"]')).toHaveCount(0);
            await expect(reader.locator('.news-outlets a .news-lang')).toHaveText(['EN']);
            await reader.locator('[data-action="reader-close"]').click();
            await expect(reader).toBeHidden();
        });

        await test.step('type chips: one type, then «Все темы» again', async () => {
            await page.locator('#newsTypes [data-type="trailer"]').click();
            await expect(page.locator('#newsTypes [data-type="trailer"]')).toHaveAttribute('aria-pressed', 'true');
            await expect(page.locator('.news-item')).toHaveCount(1);
            await page.locator('#newsTypes [data-action="types-clear"]').click();
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE);
        });

        await test.step('search: headlines, outlets and titles, in any case; the feed answers it from the issue too', async () => {
            await page.locator('#newsView [data-view="issue"]').click();
            await expect(page.locator('.news-front')).toBeVisible();
            await page.locator('#newsSearch').fill('ГАВАНЬ');
            await expect(page.locator('.news-item')).toHaveCount(2);
            await expect(page.locator('.news-item').first()).toHaveAttribute('data-key', 'n-cast');
            await expect(page.locator('#newsActive')).toContainText('Найдено 2');
            await page.locator('#newsSearch').fill('no such story');
            await expect(page.locator('.news-item')).toHaveCount(0);
            await expect(page.locator('.empty-state-title')).toHaveText('Ничего не нашлось');
            await page.locator('.empty-state-actions [data-action="reset"]').click();
            await expect(page.locator('#newsSearch')).toHaveValue('');
            await expect(page.locator('.news-front')).toBeVisible();
            await page.locator('#newsView [data-view="feed"]').click();
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE);
        });

        await test.step('«Настроить»: size, pictures, spacing and teaser apply at once and are saved', async () => {
            const panel = page.locator('#newsSettingsPanel');
            const savedView = async () => (await page.evaluate(() => chrome.storage.local.get('newsSettings'))).newsSettings?.view;
            await page.locator('#newsOpenSettings').click();
            await expect(panel).toBeVisible();
            await panel.locator('[data-news-seg="textSize"][data-value="l"]').click();
            await expect(page.locator('#newsPage')).toHaveAttribute('data-size', 'l');
            await panel.locator('[data-news-seg="images"][data-value="none"]').click();
            await expect(page.locator('.news-thumb')).toHaveCount(0);
            await panel.locator('[data-news-fold="more"] > summary').click();
            await panel.locator('[data-news-seg="spacing"][data-value="dense"]').click();
            await expect(page.locator('#newsPage')).toHaveAttribute('data-spacing', 'dense');
            // The fold stays open across the repaint a change makes.
            await expect(panel.locator('[data-news-fold="more"]')).toHaveAttribute('open', '');
            await panel.locator('.toggle-switch:has([data-news-check="summary"])').click();
            await expect(page.locator('.news-item__summary')).toHaveCount(0);
            await expect.poll(savedView).toMatchObject({ textSize: 'l', spacing: 'dense', images: 'none', summary: false });
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
            await page.reload();
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE, { timeout: 20000 });
            await expect(page.locator('#newsPage')).toHaveAttribute('data-size', 'l');
            await expect(page.locator('.news-thumb')).toHaveCount(0);
            await page.locator('#newsOpenSettings').click();
            await panel.locator('[data-news-seg="images"][data-value="top"]').click();
            // «У главных»: only stories several outlets told keep a picture (n-anime has one outlet).
            await expect(page.locator('.news-item[data-key="n-anime"] .news-thumb')).toHaveCount(0);
            await expect(page.locator('.news-item[data-key="n-cast"] .news-thumb')).toHaveCount(1);
            await panel.locator('[data-news-seg="textSize"][data-value="m"]').click();
            await panel.locator('[data-news-seg="images"][data-value="all"]').click();
            await panel.locator('[data-news-fold="more"] > summary').click();
            await panel.locator('[data-news-seg="spacing"][data-value="normal"]').click();
            await panel.locator('.toggle-switch:has([data-news-check="summary"])').click();
            await expect.poll(savedView).toMatchObject({ textSize: 'm', spacing: 'normal', images: 'all', summary: true });
        });

        await test.step('«Чьё кино»: Russian film comes with «Любое» and stays alone with «Россия и СНГ»', async () => {
            const panel = page.locator('#newsSettingsPanel');
            await expect(panel.locator('[data-news-seg="origin"][data-value="foreign"]')).toHaveAttribute('aria-pressed', 'true');
            await panel.locator('[data-news-seg="origin"][data-value="all"]').click();
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE + 1);
            await expect(page.locator('.news-item[data-key="n-rufilm"]')).toHaveCount(1);
            await panel.locator('[data-news-seg="origin"][data-value="ru_cis"]').click();
            await expect(page.locator('.news-item')).toHaveCount(1);
            await expect(page.locator('.news-item')).toHaveAttribute('data-key', 'n-rufilm');
            await panel.locator('[data-news-seg="origin"][data-value="foreign"]').click();
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE);
        });

        await test.step('an outlet switched off in the panel leaves the feed and is saved', async () => {
            const panel = page.locator('#newsSettingsPanel');
            await panel.locator('[data-news-fold="sources-en"] > summary').click();
            const source = panel.locator('[data-news-source="ann"]');
            await source.evaluate(input => input.click());
            await expect(page.locator('.news-item[data-key="n-anime"]')).toHaveCount(0);
            await expect.poll(async () => (await page.evaluate(() => chrome.storage.local.get('newsSettings'))).newsSettings?.sources).toEqual({ ann: false });
            await source.evaluate(input => input.click());
            await expect(page.locator('.news-item')).toHaveCount(VISIBLE);
            await waitForStillness(page);
            await testInfo.attach(`news-view-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
            await expect.poll(async () => (await page.evaluate(() => chrome.storage.local.get('newsSettings'))).newsSettings?.sources).toEqual({});
        });

        await test.step('J moves to an item, O opens it', async () => {
            await page.locator('#newsPage h1').click();
            // The same key in the Russian layout.
            await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'о', code: 'KeyJ', bubbles: true })));
            await expect(page.locator('.news-item[data-current="true"]')).toHaveAttribute('data-key', 'n-cast');
            await page.keyboard.press('j');
            await page.keyboard.press('o');
            await expect(reader.locator('.news-reader__body')).toHaveAttribute('data-key', 'n-trailer');
            await expect(reader.locator('button.news-play')).toBeVisible();
        });

        await test.step('a running trailer plays on while the panel is drawn again, and stops with it', async () => {
            await reader.locator('button.news-play').click();
            const player = reader.locator('.news-hero iframe');
            await expect(player).toBeVisible();
            const frame = await (await player.elementHandle()).contentFrame();
            await frame.waitForLoadState();
            await frame.evaluate(() => { globalThis.e2eSameFrame = true; });
            // The menu repaints the panel.
            await reader.locator('[data-action="menu"]').click();
            await expect(reader.locator('.news-menu__list')).toBeVisible();
            await reader.locator('[data-action="toggle-read"]').click();
            await expect(item('n-trailer')).toHaveAttribute('data-read', 'false');
            expect(await frame.evaluate(() => globalThis.e2eSameFrame)).toBe(true);
            await reader.locator('[data-action="reader-close"]').click();
            await expect(reader.locator('iframe')).toHaveCount(0);
        });

        await test.step("an outlet's own video file plays in place", async () => {
            await read('n-anime');
            await expect(reader.locator('.news-hero__caption').first()).toHaveText('Видео');
            await reader.locator('button.news-play').click();
            const video = reader.locator('.news-hero video');
            await expect(video).toHaveAttribute('src', 'https://animenewsnetwork.com/e2e/starfall-teaser.mp4');
            await expect(video).toHaveAttribute('controls', '');
            await reader.locator('[data-action="reader-close"]').click();
            await expect(reader).toBeHidden();
        });

        await test.step('the item menu: arrows, and it closes by itself', async () => {
            const button = item('n-cast').locator('[data-action="menu"]');
            await button.click();
            await page.keyboard.press('ArrowDown');
            await expect(item('n-cast').locator('[role="menuitem"]').nth(1)).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(button).toHaveAttribute('aria-expanded', 'false');
            await expect(item('n-trailer').locator('.news-hit')).toBeFocused();
            await button.click();
            await page.locator('.nav-header').click({ position: { x: 3, y: 3 } });
            await expect(button).toHaveAttribute('aria-expanded', 'false');
        });

        await test.step('«Не показывать про…» in the item menu hides the title by its names', async () => {
            await item('n-cast').locator('[data-action="menu"]').click();
            await item('n-cast').locator('[data-action="hide-title"]').click();
            await expect(item('n-cast')).toHaveCount(0);
            const saved = await page.evaluate(() => chrome.storage.local.get('newsSettings'));
            expect(saved.newsSettings.keywords.hide).toEqual(expect.arrayContaining(['The Long Harbor 2', 'Долгая гавань 2']));
            await page.locator('.utils-toast__action').click();
            await expect(item('n-cast')).toHaveCount(1);
            await expect.poll(async () => (await page.evaluate(() => chrome.storage.local.get('newsSettings'))).newsSettings.keywords.hide).toEqual([]);
        });
    });

    test(`news: Settings → «Новости» (${theme})`, async ({ page, extension }, testInfo) => {
        await seedFeed();
        await page.goto(extension.url('src/pages/settings/settings.html?pane=news'));
        await setTheme(page, theme);
        const pane = page.locator('#pane-news');
        await expect(pane.locator('.ns-src')).toHaveCount(SOURCES.length, { timeout: 20000 });
        await expect(pane.locator('.ns-src:has-text("Anime News Network") .ns-src__status--warn')).toContainText('Не отвечает');
        await expect(pane.locator('[data-news-fold^="sources-"] .ns-fold__title')).toHaveText(['Англоязычные', 'Русскоязычные']);
        await expect(pane.locator('[data-news-fold="sources-ru"] .ns-fold__note')).toHaveText(`${RU_SOURCES.length} из ${RU_SOURCES.length}`);
        await expect(pane.locator('[data-news-hide="type:digest"]')).toContainText('Дайджесты и подборки');
        // «Не показывать»: pressed means hidden. Blogs and Russian film are hidden from the start.
        await expect(pane.locator('[data-news-hide="kind:blog"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(pane.locator('[data-news-hide="type:digest"]')).toHaveAttribute('aria-pressed', 'false');
        await expect(pane.locator('[data-news-seg="origin"][data-value="foreign"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(pane.locator('[data-news-seg="lang"][data-value="all"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(pane.locator('[data-news-seg="preferLang"][data-value="ru"]')).toHaveAttribute('aria-pressed', 'true');

        await test.step('one language only: «which first» goes away, the other language\'s outlets say so', async () => {
            await pane.locator('[data-news-seg="lang"][data-value="ru"]').click();
            await expect(pane.locator('[data-news-seg="preferLang"]')).toHaveCount(0);
            await expect(pane.locator('[data-news-fold="sources-en"] .ns-fold__note')).toHaveText('Язык выключен');
            await pane.locator('[data-news-seg="lang"][data-value="all"]').click();
            await expect(pane.locator('[data-news-seg="preferLang"]')).toHaveCount(3);
        });

        await test.step('the group switch turns a whole language of outlets off and on', async () => {
            await pane.locator('[data-news-fold="sources-ru"] > summary').click();
            const group = pane.locator('[data-news-source-group="ru"]');
            await group.evaluate(input => input.click());
            await expect(pane.locator('[data-news-fold="sources-ru"] .ns-fold__note')).toHaveText(`0 из ${RU_SOURCES.length}`);
            await expect(pane.locator('.ns-src[data-off="true"]')).toHaveCount(RU_SOURCES.length);
            await expect(pane.locator('[data-news-fold="sources-ru"]')).toHaveAttribute('open', '');
            await group.evaluate(input => input.click());
            await expect(pane.locator('[data-news-fold="sources-ru"] .ns-fold__note')).toHaveText(`${RU_SOURCES.length} из ${RU_SOURCES.length}`);
        });

        await test.step('words to hide: typed with Enter, removed by its cross', async () => {
            const input = pane.locator('[data-news-word-input="hide"]');
            await input.fill('Marvel');
            await input.press('Enter');
            await expect(pane.locator('.ns-token')).toHaveText(['Marvel']);
            await pane.locator('[data-news-word-remove="hide"]').click();
            await expect(pane.locator('.ns-token')).toHaveCount(0);
        });

        await pane.locator('[data-news-hide="kind:blog"]').click();
        await pane.locator('[data-news-seg="preferLang"][data-value="earliest"]').click();
        await pane.locator('[data-news-hide="type:rumor"]').click();
        await expect(pane.locator('[data-news-hide="type:rumor"]')).toHaveAttribute('aria-pressed', 'true');
        // Saved by itself, soon after the last press.
        const kept = () => page.evaluate(async () => (await chrome.storage.local.get('newsSettings')).newsSettings);
        await expect.poll(async () => (await kept())?.types.rumor).toBe(false);
        const saved = await kept();
        expect(saved.kinds.blog).toBe(true);
        expect(saved.preferLang).toBe('earliest');
        expect(saved.sources).toEqual({});
        await waitForStillness(page);
        await testInfo.attach(`news-settings-${theme}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

        await test.step('the feed follows: the blog shows up marked «Блог», the earlier English copy leads', async () => {
            await page.goto(extension.url('src/pages/news/news.html'));
            await showFeed(page);
            await expect(page.locator('.news-item')).toHaveCount(ITEMS.length - 1);
            await expect(page.locator('.news-item[data-key="n-blog"] .news-tag--kind')).toHaveText('Блог');
            const review = page.locator('.news-item[data-key="n-review"]');
            await expect(review.locator('.news-source')).toContainText('IndieWire');
            await expect(review.locator('.news-lang')).toHaveText('EN');
            await expect(review.locator('.news-hit > span')).toHaveAttribute('lang', 'en');
            await review.locator('.news-hit').click();
            const reader = page.locator('#newsReader');
            await expect(reader.locator('.news-outlets a')).toHaveCount(1);
            await expect(reader.locator('.news-outlets a .news-lang')).toHaveText('RU');
            await expect(reader.locator('.news-reader__tools a')).toHaveAttribute('href', 'https://indiewire.com/review');
        });
    });
}

test('news in the English interface: «Translate» on the Russian item, ru → en, not on the English one', async ({ page, extension }) => {
    await seedFeed();
    await extension.context.serviceWorkers()[0].evaluate(() => chrome.storage.sync.set({ language: 'en' }));
    await openNews(page, extension);
    await expect(page).toHaveTitle('News — Screening');
    const ru = page.locator('.news-item[data-key="n-ru"]');
    await expect(ru.locator('.news-lang')).toHaveAttribute('title', 'In Russian');
    await ru.locator('.news-hit').click();
    const reader = page.locator('#newsReader');
    await expect(reader.locator('[data-action="translate"]')).toHaveText('Translate');
    await page.keyboard.press('Escape');
    await expect(reader).toBeHidden();
    const cast = page.locator('.news-item[data-key="n-cast"]');
    await cast.locator('.news-hit').click();
    await expect(reader.locator('.news-reader__body')).toHaveAttribute('data-key', 'n-cast');
    await expect(reader.locator('[data-action="translate"]')).toHaveCount(0);
});

// Items with a Russian copy: the only ones left with «Русскоязычные» alone.
const WITH_RUSSIAN = ['n-review', 'n-ru'];

test('only Russian in Settings: an open «Новости» tab drops English news and its menu keeps that', async ({ page, extension }) => {
    await seedFeed();
    await openNews(page, extension);

    const settings = await extension.context.newPage();
    await settings.goto(extension.url('src/pages/settings/settings.html?pane=news'));
    const pane = settings.locator('#pane-news');
    await expect(pane.locator('[data-news-seg="lang"][data-value="all"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 });
    await pane.locator('[data-news-seg="lang"][data-value="ru"]').click();

    // The open tab follows without a reload.
    await page.bringToFront();
    await expect(page.locator('.news-item')).toHaveCount(WITH_RUSSIAN.length);
    await expect(page.locator('.news-item .news-source')).toContainText(['Kinonews', 'DTF']);

    // A change from this tab's item menu starts from the saved settings, not from its old copy.
    await page.locator('.news-item[data-key="n-ru"] [data-action="menu"]').click();
    await page.locator('.news-item[data-key="n-ru"] [data-action="hide-type"]').click();
    await expect(page.locator('.news-item')).toHaveCount(1);
    const stored = await page.evaluate(() => chrome.storage.local.get('newsSettings'));
    expect(stored.newsSettings.languages).toEqual({ en: false, ru: true });
    expect(stored.newsSettings.types.digest).toBe(false);

    // And Settings, still open and unchanged, shows the change made on the page.
    await expect(pane.locator('[data-news-hide="type:digest"]')).toHaveAttribute('aria-pressed', 'true');
    await settings.close();
});

for (const theme of ['dark', 'light']) {
    test(`news: the settings panel on the page (${theme})`, async ({ page, extension }, testInfo) => {
        await seedFeed();
        await page.setViewportSize({ width: 1366, height: 768 });
        await openNews(page, extension);
        await setTheme(page, theme);
        await expect(page.locator('.news-item')).toHaveCount(VISIBLE, { timeout: 20000 });
        await page.evaluate(() => window.scrollTo(0, 240));
        const scrolled = await page.evaluate(() => window.scrollY);

        const opener = page.locator('#newsOpenSettings');
        const panel = page.locator('#newsSettingsPanel');
        // A script click: Playwright's own click would scroll the button into view first.
        await opener.evaluate(button => button.click());
        await expect(panel).toBeVisible();
        await expect(page.locator('#newsPanelClose')).toBeFocused();
        await expect(panel.locator('.ns-src')).toHaveCount(SOURCES.length, { timeout: 20000 });
        await expect(panel.locator('.pane-header')).toHaveCount(0);
        await waitForStillness(page);
        const box = await panel.boundingBox();
        // The page's width: the scrollbar keeps its room, and headless Chrome leaves it out of clientWidth.
        const pageWidth = await page.evaluate(() => document.body.getBoundingClientRect().width);
        expect(Math.round(box.x + box.width)).toBe(pageWidth);
        expect(box.width).toBeLessThanOrEqual(560);
        expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);

        await test.step('a change reaches the feed and storage at once', async () => {
            await panel.locator('[data-news-seg="lang"][data-value="ru"]').click();
            await expect(page.locator('.news-item')).toHaveCount(WITH_RUSSIAN.length);
            // The panel's frame does not scroll with its controls: the head stays in place.
            expect(await panel.evaluate(node => node.scrollTop)).toBe(0);
            await expect(page.locator('#newsPanelTitle')).toBeInViewport();
            await expect.poll(async () => (await page.evaluate(() => chrome.storage.local.get('newsSettings'))).newsSettings?.languages?.en).toBe(false);
            await waitForStillness(page);
            await testInfo.attach(`news-panel-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
        });

        await test.step('Esc closes it and focus returns to the button', async () => {
            await page.keyboard.press('Escape');
            await expect(panel).toBeHidden();
            await expect(opener).toBeFocused();
        });

        await test.step('a press outside closes it', async () => {
            await opener.click();
            await expect(panel).toBeVisible();
            await page.mouse.click(40, 400);
            await expect(panel).toBeHidden();
            await expect(opener).toBeFocused();
        });

        await test.step('Settings shows what the panel saved', async () => {
            await page.goto(extension.url('src/pages/settings/settings.html?pane=news'));
            await expect(page.locator('#pane-news [data-news-seg="lang"][data-value="ru"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 20000 });
        });
    });
}

test('news: the settings panel takes the whole narrow screen', async ({ page, extension }, testInfo) => {
    await seedFeed();
    await page.setViewportSize({ width: 390, height: 844 });
    await openNews(page, extension);
    await page.locator('#newsOpenSettings').click();
    const panel = page.locator('#newsSettingsPanel');
    await expect(panel.locator('.ns-src')).toHaveCount(SOURCES.length, { timeout: 20000 });
    await waitForStillness(page);
    const box = await panel.boundingBox();
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.width)).toBe(await page.evaluate(() => document.body.getBoundingClientRect().width));
    const overflow = await panel.locator('.news-panel__body').evaluate(node => node.scrollWidth - node.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await waitForStillness(page);
    await testInfo.attach('news-panel-390', { body: await page.screenshot(), contentType: 'image/png' });
    await page.locator('#newsPanelClose').click();
    await expect(panel).toBeHidden();
});

async function openIssue(page, extension) {
    await page.goto(extension.url('src/pages/news/news.html'));
    await expect(page.locator('.news-front__card--lead')).toBeVisible({ timeout: 20000 });
}

for (const [name, open, width] of [['feed', openNews, 1440], ['feed', openNews, 390], ['issue', openIssue, 1440], ['issue', openIssue, 390]]) {
    test(`the kept ${name} opens again without moving, ${width} px wide`, async ({ page, extension }) => {
        await seedFeed();
        await page.setViewportSize({ width, height: 900 });
        await open(page, extension);
        await waitForStillness(page);
        await open(page, extension);
        await waitForStillness(page, 800);
        const moved = await movedBy(page);
        expect(moved.score, JSON.stringify(moved.jumps.slice(0, 4))).toBeLessThanOrEqual(0.02);
    });
}

test('news fits a phone-width window', async ({ page, extension }, testInfo) => {
    await seedFeed();
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [name, open] of [['issue', openIssue], ['feed', openNews]]) {
        await open(page, extension);
        await waitForStillness(page);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, name).toBeLessThanOrEqual(0);
        await testInfo.attach(`news-${name}-390`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    }
    // The open news: the arrows stay at the bottom of the window wherever the text is.
    await page.locator('.news-item[data-key="n-cast"] .news-hit').click();
    const reader = page.locator('#newsReader');
    await expect(reader.locator('.news-reader__text p')).toHaveCount(2);
    await waitForStillness(page);
    for (const top of [0, 200]) {
        const place = await reader.evaluate((node, scrollTop) => {
            node.scrollTop = scrollTop;
            return { scrolled: node.scrollTop, bottom: node.querySelector('.news-reader__step').getBoundingClientRect().bottom, overflow: node.scrollWidth - node.clientWidth };
        }, top);
        expect(place).toEqual({ scrolled: top, bottom: 844, overflow: 0 });
    }
});

test('news before the first collection says the feed is being collected', async ({ page, extension }) => {
    await page.goto(extension.url('src/pages/news/news.html'));
    await expect(page.locator('.empty-state-title')).toHaveText('Лента ещё собирается', { timeout: 20000 });
});
