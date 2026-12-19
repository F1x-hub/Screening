/**
 * «Серии» on the page of a series: choosing a season, marking episodes, the offer to
 * mark the earlier ones, the rating scale, and a season too long to show whole.
 */
const { test, expect, stored, waitForStillness } = require('../lib/fixtures.cjs');
const { SECTIONS, respond, kinopoiskIdFor } = require('../lib/catalog.cjs');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-06-15T09:00:00Z');
const day = offset => new Date(NOW + offset * DAY).toISOString().slice(0, 10);
const series = SECTIONS.series[0];
const movieId = kinopoiskIdFor(series.id);
const row = number => `#season-browser-panel .episode-row[data-episode-number="${number}"]`;
const marked = page => stored(page, `episode_history_v1_${movieId}`)
    .then(history => Object.keys(history?.episodes || history || {}).filter(key => /^\d+:\d+$/.test(key)).sort());

/** Serves one series with the seasons given as [number of episodes, days from now of the first]. */
async function serveSeasons(context, seasons) {
    const episode = (season, index, start) => ({
        id: season * 1000 + index, season_number: season, episode_number: index + 1, name: `Серия ${index + 1}`,
        air_date: day(start + index), overview: '', runtime: 45, vote_average: 8, vote_count: 10, still_path: null
    });
    const list = number => Array.from({ length: seasons[number - 1][0] }, (_, index) => episode(number, index, seasons[number - 1][1]));
    const answer = target => {
        const path = new URL(target).pathname.replace(/^\/3/, '');
        const season = new RegExp(`^/tv/${series.id}/season/(\\d+)$`).exec(path);
        if (season) return { id: Number(season[1]), season_number: Number(season[1]), name: '', episodes: list(Number(season[1])) };
        if (path !== `/tv/${series.id}`) return null;
        return {
            ...respond(target), number_of_seasons: seasons.length,
            number_of_episodes: seasons.reduce((sum, [count]) => sum + count, 0),
            seasons: seasons.map(([count, start], index) => ({ id: index + 1, season_number: index + 1, episode_count: count, name: '', air_date: day(start), poster_path: null }))
        };
    };
    const handler = (route, target) => {
        const body = answer(target);
        return body ? route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } }) : route.fallback();
    };
    await context.route(/\/tmdbProxy/, route => handler(route, new URL(route.request().url()).searchParams.get('url')));
    await context.route(/^https:\/\/api\.themoviedb\.org\/3\//, route => handler(route, route.request().url()));
}

async function openSeries(page, extension) {
    await page.goto(extension.url(`src/pages/movie-details/movie-details.html?${new URLSearchParams({
        movieId: String(movieId), tmdbId: String(series.id), mediaType: 'tv', source: 'home-tmdb-only', title: series.name, year: '2026'
    })}`));
    await expect(page.locator('h1.movie-detail-page-title')).toHaveText(series.name);
    await expect(page.locator(row(1)).or(page.locator('.episode-gap')).first()).toBeVisible();
    await waitForStillness(page);
}

test('episodes are marked, the earlier ones on request, and rated from the keyboard', async ({ page, extension }) => {
    await serveSeasons(extension.context, [[8, -200], [8, -4]]);
    await openSeries(page, extension);

    await test.step('a series opens on its episodes, and a season is one press away', async () => {
        await expect(page.locator('#tab-btn-seasons')).toHaveAttribute('aria-selected', 'true');
        await page.locator('.season-tab[data-season-number="2"]').click();
        await expect(page.locator(row(5))).toBeVisible();
        await expect(page.locator(row(6)), 'an episode still to come cannot be marked').toHaveClass(/is-upcoming/);
        await expect(page.locator(`${row(6)} .episode-watched-btn`)).toHaveCount(0);
        await page.locator('.season-tab[data-season-number="2"]').press('ArrowLeft');
        await expect(page.locator('.season-tab[data-season-number="1"]')).toBeFocused();
        await expect(page.locator(row(8))).toBeVisible();
    });

    await test.step('«Только эту» leaves the others alone', async () => {
        await page.locator(`${row(3)} .episode-watched-btn`).click();
        await expect(page.locator(`${row(3)} .episode-bulk`)).toBeVisible();
        await page.locator('[data-action="skip-earlier-episodes"]').click();
        await expect(page.locator('.episode-bulk')).toHaveCount(0);
        await expect(page.locator(`${row(3)} .episode-watched-btn`)).toBeFocused();
        expect(await marked(page)).toEqual(['1:3']);
    });

    await test.step('the other answer marks them in one go', async () => {
        await page.locator(`${row(5)} .episode-watched-btn`).click();
        await page.locator('[data-action="mark-earlier-episodes"]').click();
        await expect(page.locator('.episode-bulk')).toHaveCount(0);
        expect(await marked(page)).toEqual(['1:1', '1:2', '1:3', '1:4', '1:5']);
        await expect(page.locator('.season-tab[data-season-number="1"] .season-tab-progress')).toHaveText('5/8');
        await expect(page.locator('#seriesProgress')).toContainText('5 из 13');
    });

    await test.step('a score is chosen with the arrows and saved with Enter', async () => {
        await page.locator(`${row(2)} .episode-rate-btn`).click();
        await expect(page.locator('.episode-rating-choice[data-rating="1"]')).toBeFocused();
        for (let press = 0; press < 7; press += 1) await page.keyboard.press('ArrowRight');
        await expect(page.locator('.episode-rating-choice[data-rating="8"]')).toBeFocused();
        await expect(page.locator(`${row(2)} .is-rated`), 'moving along the scale saves nothing').toHaveCount(0);
        await page.keyboard.press('Enter');
        // The number shows at once; the scale closes when the score is saved.
        await expect(page.locator('.episode-rating-control')).toHaveCount(0);
        await expect(page.locator(`${row(2)} .episode-rate-btn`)).toHaveClass(/is-rated/);
        await expect(page.locator(`${row(2)} .episode-rate-btn`)).toContainText('8');
    });

    await test.step('the marks and the score are there after a reload', async () => {
        await openSeries(page, extension);
        await page.locator('.season-tab[data-season-number="1"]').click();
        await expect(page.locator(`${row(5)} .episode-watched-btn`)).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator(`${row(2)} .episode-rate-btn`)).toContainText('8');
    });
});

test('a long season opens in ranges, and many seasons in a menu', async ({ page, extension }) => {
    await serveSeasons(extension.context, [...Array.from({ length: 7 }, (_, index) => [10, -900 + index * 100]), [120, -110]]);
    await openSeries(page, extension);
    await expect(page.locator('.season-tab')).toHaveCount(0);

    await test.step('the menu leads to a season', async () => {
        await page.locator('.season-picker__button').click();
        await expect(page.locator('#seasonMenu')).toBeVisible();
        await page.locator('#seasonMenu [data-season-number="8"]').click();
        await expect(page.locator('#seasonMenu')).toBeHidden();
        await expect(page.locator('.season-picker__button')).toContainText('8');
        await expect(page.locator('[data-action="step-season"][data-direction="next"]')).toBeDisabled();
    });

    await test.step('only the rows around the current episode are drawn', async () => {
        await expect(page.locator('[data-action="select-episode-range"]')).toHaveCount(3);
        expect(await page.locator('#season-browser-panel .episode-row').count()).toBeLessThan(20);
        await page.locator('[data-action="expand-episodes"][data-expand="after"]').click();
        await expect(page.locator(row(50))).toBeVisible();
    });

    await test.step('a range and a number lead to their episodes', async () => {
        await page.locator('[data-action="select-episode-range"]').nth(1).click();
        await expect(page.locator(row(51))).toBeVisible();
        await page.locator('#episodeJump').fill('87');
        await page.locator('#episodeJump').press('Enter');
        await expect(page.locator(row(87))).toBeInViewport();
        await expect(page.locator(row(87))).toHaveClass(/is-hit/);
    });

    await test.step('the arrows step through the seasons', async () => {
        await page.locator('[data-action="step-season"][data-direction="prev"]').click();
        await expect(page.locator('.season-picker__button')).toContainText('7');
        await expect(page.locator(row(10))).toBeVisible();
        await expect(page.locator('#season-browser-ranges')).toBeHidden();
    });
});
