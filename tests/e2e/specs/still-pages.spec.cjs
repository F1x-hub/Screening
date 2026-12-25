/**
 * Nothing moves by itself while a page loads: a part that comes with the data holds its place
 * from the first frame. Counts the browser's layout shifts from the opening of the page until
 * everything on it is still. The kept feed of «Новости» and another person's profile are checked
 * in their own specs, where their data is.
 */
const { test, expect, emulator, movedBy, waitForStillness } = require('../lib/fixtures.cjs');
const { SECTIONS } = require('../lib/catalog.cjs');
const config = require('../lib/config.cjs');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(config.PINNED_DATE).getTime();
const FILMS = [...SECTIONS.films.slice(0, 6), ...SECTIONS.series.slice(0, 6)];
// The rig's series have no episodes, and a calendar without dates has no list to hold still.
const SEASON = {
    episodes: [-7, 0, 7, 14].map((days, index) => ({
        season_number: 1, episode_number: index + 1, name: `Серия ${index + 1}`, air_date: new Date(NOW + days * DAY).toISOString().slice(0, 10)
    }))
};
const PAGES = {
    chess: ['src/pages/chess/chess.html', '#chessLobby'],
    battleship: ['src/pages/battleship/battleship.html', '#bsLobby'],
    catalogue: ['src/pages/catalog/catalog.html?category=films&keyword=207317', '#catalogGrid .movie-card-component'],
    calendar: ['src/pages/calendar/calendar.html', '#calendarContent .cal-thumb'],
    live: ['src/pages/live/live.html', '.live-screen'],
    bookmarks: ['src/pages/bookmarks/bookmarks.html', '#bmList'],
    achievements: ['src/pages/profile/profile.html?tab=achievements', '#achSections']
};

async function seedLibrary(uid) {
    for (const [index, film] of FILMS.entries()) {
        const title = film.title || film.name;
        const type = film.name ? 'tv-series' : 'movie';
        await emulator.putDocument(`ratings/${uid}_${film.id}`, {
            userId: uid, movieId: film.id, rating: 6 + index % 5, comment: '', movieTitle: title, createdAt: new Date(NOW - index * DAY)
        });
        await emulator.putDocument(`favorites/${uid}_${film.id}`, {
            userId: uid, movieId: film.id, tmdbId: film.id, movieTitle: title, type, status: index % 2 ? 'watching' : 'watched', createdAt: new Date(NOW - index * DAY)
        });
        await emulator.putDocument(`movies/${film.id}`, {
            kinopoiskId: film.id, name: title, type, year: 1960 + index, movieLength: 110, hasCommunityRating: true, genres: [{ name: 'драма' }]
        });
    }
}

for (const width of [1440, 390]) {
    test(`pages do not move while they load, ${width} px wide`, async ({ page, extension }) => {
        await seedLibrary(extension.user.uid);
        await page.route(/%2Fseason%2F1/, route => route.fulfill({ json: SEASON, headers: { 'access-control-allow-origin': '*' } }));
        await page.setViewportSize({ width, height: 900 });
        for (const [name, [path, ready]] of Object.entries(PAGES)) {
            await test.step(name, async () => {
                // The second opening has what the first one kept.
                for (const visit of ['first', 'second']) {
                    await page.goto(extension.url(path));
                    await expect(page.locator(ready).first()).toBeVisible({ timeout: 20000 });
                    await waitForStillness(page, 800);
                    const moved = await movedBy(page);
                    expect.soft(moved.score, `${name}, ${visit} opening: ${JSON.stringify(moved.jumps.slice(0, 4))}`).toBeLessThanOrEqual(0.02);
                }
            });
        }
    });
}
