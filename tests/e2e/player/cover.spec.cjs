/**
 * The provider's own player must never be seen: from the moment the page drops its loading
 * cover, the frame shows either our cover or our player. Every frame notes, 20 times a
 * second, what stands in front; the page notes when its own cover is gone. The two together
 * say for how long a viewer saw the provider's buttons.
 */
const { test, expect, wait } = require('./viewer.cjs');
const { FILM, SERIES, NEW_SERIES } = require('./films.cjs');

const soft = expect.soft;
// One sample: a change seen between two of them is not an exposure.
const TOLERATED_MS = 120;
const SOURCES = ['parser:alloha', 'parser:collaps', 'parser:kinogo', 'parser:exfs'];

/** Runs in the page and in every frame, before their own scripts. */
function watchFront() {
    const log = globalThis.__front = [];
    const read = () => {
        if (location.protocol === 'chrome-extension:') {
            const container = document.querySelector('#videoContainer');
            const frame = container?.querySelector('iframe');
            if (!frame) return 'none';
            return container.querySelector('.player-source-lifecycle') ? 'page-cover' : `frame:${new URL(frame.src).host}`;
        }
        if (!document.body) return 'none';
        if (document.querySelector('.native-player-wrapper')) return 'player';
        return document.querySelector('.mre-provider-cover:not([hidden])') ? 'cover' : 'provider';
    };
    setInterval(() => {
        const front = read();
        if (log.at(-1)?.front !== front) log.push({ at: Date.now(), front });
    }, 50);
}

const frontAt = (log, time) => log.findLast(entry => entry.at <= time)?.front;

/** How long, in all, the provider's page stood open in front of the viewer since `from`. */
async function exposure(page, from) {
    const until = Date.now();
    const host = await page.evaluate(() => globalThis.__front);
    const frames = [];
    for (const frame of page.frames()) {
        if (!/^https?:/.test(frame.url()) || frame.parentFrame() !== page.mainFrame()) continue;
        const log = await frame.evaluate(() => globalThis.__front).catch(() => null);
        if (log) frames.push({ host: new URL(frame.url()).host, log });
    }
    let total = 0;
    for (let time = from; time < until; time += 50) {
        const shown = /^frame:(.+)$/.exec(frontAt(host, time) || '')?.[1];
        const frame = shown && frames.find(candidate => candidate.host === shown);
        if (frame && frontAt(frame.log, time) === 'provider') total += 50;
    }
    const since = log => log.filter(entry => entry.at >= from).map(entry => `${((entry.at - from) / 1000).toFixed(1)} ${entry.front}`).join(', ');
    return { total, page: since(host), frames: frames.map(frame => `${frame.host}: ${since(frame.log)}`) };
}

for (const film of [NEW_SERIES, SERIES, FILM]) {
    test(`${film.name}: the provider's own player is never seen`, async ({ viewer }) => {
        await viewer.page.context().addInitScript(watchFront);
        await viewer.open(film);
        const report = async (label, from, outcome) => {
            const seen = await exposure(viewer.page, from);
            console.log(`[cover] ${film.name} / ${label}: ${outcome}, provider seen ${seen.total} ms\n    page: ${seen.page}\n    ${seen.frames.join('\n    ')}`);
            soft(seen.total, `${label}: the provider's player stays covered`).toBeLessThanOrEqual(TOLERATED_MS);
        };
        let from = Date.now();
        const first = await viewer.checkSource(film, { filmstrip: false, watchSeconds: 2 });
        await report(`«Смотреть» (${first.source})`, from, first.outcome);
        for (const value of SOURCES) {
            const source = (await viewer.sources()).find(candidate => candidate.value === value);
            if (!source) continue;
            if (!source.active) {
                from = Date.now();
                const row = await viewer.checkSource(film, { source, filmstrip: false, watchSeconds: 2 });
                await report(source.name, from, row.outcome);
                if (row.outcome !== 'plays') continue;
            }
            const next = viewer.page.locator('#playerNextEpisodeBtn');
            if (film === FILM || !await next.isVisible()) continue;
            from = Date.now();
            await viewer.videoArea.hover();
            await next.click();
            await wait(9000);
            await viewer.shot(`${source.name}-next`);
            await report(`${source.name}, the next episode`, from, (await viewer.mainVideo())?.paused === false ? 'plays' : 'not playing');
        }
    });
}
