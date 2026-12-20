/**
 * «Заставка» and «Титры» of a series on a real source, as a viewer meets them. The first episode
 * leaves the prints of its beginning; in the next ones the opening is found because an earlier
 * one shows it too. A source that lets the hidden video read ahead has the mark before the
 * viewer gets there; one that refuses it (Alloha) within seconds of the opening's start.
 * Pictures from both sides of every edge are kept as screenshots: whether the marks stand where
 * they should is for a person to see.
 */
const { test, expect, wait } = require('./viewer.cjs');
const { NEW_SERIES } = require('./films.cjs');

// Where each episode's opening may begin: the databases' place and, with adverts cut in, later.
const WATCH = [[100, 215], [120, 215], [62, 170]];

const stored = (page, key) => page.evaluate(async name => (await chrome.storage.local.get(name))[name]?.value || [], `skipSegments:v1:${key}`);

const FILM = `[...document.querySelectorAll('video')].find(item => item.dataset.ghost !== 'true' && item.duration > 300)`;

/** The film's moment, length and the skip button on screen; null while there is no player. */
async function film(viewer, code = '') {
    const frame = await viewer.controlsFrame().catch(() => null);
    return frame && frame.evaluate(`(() => { const video = ${FILM}; if (!video) return null; ${code}
        return { time: video.currentTime, duration: video.duration, button: document.querySelector('.player-skip:not([hidden]) .player-skip__action')?.textContent?.trim() || '' }; })()`)
        .catch(() => null);
}

const seek = (viewer, time, rate = 1) => film(viewer, `video.currentTime = ${time}; video.playbackRate = ${rate}; void video.play().catch(() => {});`);

/** Plays from `from` to `to`; resolves to the first skip button seen there, `{ at, text }`. */
async function watch(viewer, [from, to], { rate = 1, shot = '', each = async () => {} } = {}) {
    await seek(viewer, from, rate);
    let button = null;
    for (const end = Date.now() + ((to - from) / rate + 60) * 1000; Date.now() < end; await wait(500)) {
        const now = await film(viewer);
        if (!now || now.time < from - 1) continue;
        if (now.time >= to) break;
        if (now.button && !button) {
            button = { at: now.time, text: now.button };
            if (shot) await viewer.shot(shot);
        }
        await each(now);
    }
    return button;
}

test(`${NEW_SERIES.name}: the opening and the credits are found in the picture`, async ({ viewer }) => {
    test.setTimeout(25 * 60 * 1000);
    const id = NEW_SERIES.id;
    await viewer.open(NEW_SERIES);
    // The next episode must not open by itself over the credits being looked at.
    await viewer.page.evaluate(() => chrome.storage.local.set({ movieExtensionSkipPrefsV1: { intro: 'button', credits: 'button' } }));
    const first = await viewer.checkSource(NEW_SERIES, { filmstrip: false, watchSeconds: 5 });
    expect(first.outcome).toBe('plays');
    let previous = (await film(viewer)).duration;
    await watch(viewer, WATCH[0], { rate: 2 });

    for (const episode of [2, 3]) {
        await viewer.videoArea.hover();
        await viewer.page.locator('#playerNextEpisodeBtn').click();
        let state = null;
        for (const end = Date.now() + 90000; Date.now() < end && !(state?.time > 3 && state.duration !== previous); await wait(1000)) state = await film(viewer);
        expect(state?.duration, `episode ${episode} plays`).not.toBe(previous);
        previous = state.duration;

        const key = `episode1:${id}:1:${episode}`;
        let known = null;
        const skip = await watch(viewer, WATCH[episode - 1], {
            shot: `episode-${episode}-button`,
            each: async now => {
                const intro = !known && (await stored(viewer.page, key))[0]?.intro;
                if (intro) known = { at: now.time, ...intro };
            }
        });
        const marks = (await stored(viewer.page, key))[0];
        const prints = await stored(viewer.page, `openings1:${id}:1`);
        console.log(`[marks] episode ${episode} on ${first.source}, ${Math.round(state.duration)} s: first known ${JSON.stringify(known)}, button ${JSON.stringify(skip)}, now ${JSON.stringify(marks)}`);
        console.log(`[marks] prints kept: ${prints.map(item => `E${item.episode} ${item.prints.length / 24} ${item.intro ? JSON.stringify(item.intro) : 'whole beginning'}`).join(', ')}`);
        expect(marks?.intro, `the opening of episode ${episode}`).toBeTruthy();
        expect.soft(known.at - known.start, 'known within seconds of its start').toBeLessThan(9);
        expect.soft(skip?.at, 'and offered to skip while it plays').toBeLessThan(marks.intro.end);

        const end = state.duration;
        const credits = await watch(viewer, [end - 75, end - 25], { shot: `episode-${episode}-credits-button` });
        console.log(`[marks] episode ${episode}: credits offered ${JSON.stringify(credits)} of ${Math.round(end)}`);
        expect.soft(credits, `credits of episode ${episode}`).toBeTruthy();

        for (const [name, time] of [['before-opening', marks.intro.start - 2], ['opening-starts', marks.intro.start + 1], ['opening-ends', marks.intro.end - 1.5],
            ['after-opening', marks.intro.end + 1.5], ...(credits ? [['before-credits', credits.at - 3], ['credits', credits.at + 2]] : [])]) {
            await seek(viewer, time);
            await film(viewer, 'video.pause();');
            await wait(2500);
            await viewer.shot(`episode-${episode}-${name}`);
        }
    }
});
