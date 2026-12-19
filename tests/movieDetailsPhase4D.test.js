/**
 * tests/movieDetailsPhase4D.test.js
 * Episode states of the «Серии» list, drawn by the page's own code (SeasonsBrowser.js):
 * playing, in progress, watched, not out yet, and the progress of a season.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');
const { MovieDetailsSeasonsBrowserMethods } = require('../src/pages/movie-details/SeasonsBrowser.js');
const { MovieDetailsMetaRendererMethods } = require('../src/pages/movie-details/MetaRenderer.js');

const DAY = 86400000;
const PAST = '2023-01-01';
const FUTURE = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
const episode = (seasonNumber, episodeNumber, airDate = PAST) => ({ seasonNumber, episodeNumber, name: `Серия ${episodeNumber}`, airDate });

async function createPage(episodes, state = {}) {
    const { i18n } = await import('../src/shared/i18n/I18n.js');
    i18n.currentLocale = 'ru';
    const dom = new JSDOM('<div id="season-browser-panel"></div>');
    Object.assign(globalThis, { i18n, document: dom.window.document });
    class Page {}
    for (const source of [MovieDetailsMetaRendererMethods.prototype, MovieDetailsSeasonsBrowserMethods.prototype]) {
        for (const name of Object.getOwnPropertyNames(source)) {
            if (name !== 'constructor') Object.defineProperty(Page.prototype, name, Object.getOwnPropertyDescriptor(source, name));
        }
    }
    const page = Object.assign(new Page(), {
        escapeHtml: text => String(text ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`),
        formatMovieDetailsText: (key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), i18n.get(key)),
        formatResumeTime: seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
        getEpisodeReleaseHelpers: () => null,
        selectedMovie: { kinopoiskId: 444, isSeries: true, tmdbId: 9999 },
        seasonsBrowserSeasons: [{ number: 1 }, { number: 2 }],
        seasonsBrowserSeason: episodes[0].seasonNumber,
        seasonsBrowserCache: new Map(),
        seasonsBrowserPlayingSelection: null
    });
    const panel = dom.window.document.getElementById('season-browser-panel');
    panel.innerHTML = page.renderEpisodesList(episodes, PAST, { progress: null, watchTarget: null, history: {}, ...state });
    const row = number => panel.querySelector(`.episode-row[data-episode-number="${number}"]`);
    return { page, panel, row, tags: number => [...row(number).querySelectorAll('.tag')].map(tag => tag.textContent) };
}

test('an episode in progress offers to continue from its place, with its progress on the still', async () => {
    const { row, tags } = await createPage([episode(2, 3), episode(2, 4)], { progress: { season: 2, episode: 3, timestamp: 600, duration: 1200, completed: false } });
    assert.deepEqual(tags(3), ['Продолжить · 10:00']);
    assert(row(3).classList.contains('is-current'));
    assert.equal(row(3).querySelector('.episode-progress').getAttribute('aria-valuenow'), '50.0');
    const play = row(3).querySelector('.episode-play-btn');
    assert.equal(play.textContent.trim(), 'Продолжить');
    assert.equal(play.dataset.timestamp, '600');
    assert(play.classList.contains('btn-primary'));
    assert.deepEqual(tags(4), []);
    assert(!row(4).querySelector('.episode-play-btn').classList.contains('btn-primary'));
});

test('a rewatch keeps both states: marked as watched and in progress', async () => {
    const { row, tags } = await createPage([episode(3, 7)], {
        history: { '3:7': { cAt: 1 } }, progress: { season: 3, episode: 7, timestamp: 842, duration: 1800, completed: false }
    });
    const mark = row(7).querySelector('[data-action="toggle-episode-watched"]');
    assert.equal(mark.getAttribute('aria-pressed'), 'true');
    assert.equal(mark.getAttribute('aria-label'), 'Снять отметку «Просмотрено»');
    assert.deepEqual(tags(7), ['Продолжить · 14:02']);
});

test('an episode not out yet says when it comes and has nothing to press', async () => {
    const { row } = await createPage([episode(1, 9), episode(1, 10, FUTURE)]);
    assert(row(10).classList.contains('is-upcoming'));
    assert.match(row(10).querySelector('.tag--warning').textContent, /^Выйдет /);
    assert.equal(row(10).querySelector('button'), null);
});

test('the playing episode moves in place: only the changed rows are replaced', async () => {
    const { page, row, tags } = await createPage([episode(1, 1), episode(1, 2), episode(1, 3)]);
    const untouched = row(3);
    for (const [selection, playing] of [[2, 2], [1, 1], [null, null]]) {
        page.seasonsBrowserPlayingSelection = selection && { seasonNumber: 1, episodeNumber: selection };
        page.refreshEpisodeRows();
        for (const number of [1, 2, 3]) assert.deepEqual(tags(number), number === playing ? ['Смотрю'] : [], `${selection}: row ${number}`);
    }
    assert.equal(row(3), untouched);
});

test('the progress of a season counts the episodes that are out', async () => {
    const { page } = await createPage([episode(1, 1)]);
    const season = (number, dates) => ({ number, episodes: dates.map((date, index) => episode(number, index + 1, date)) });
    const history = { '1:1': { cAt: 1 }, '1:2': { cAt: 2 }, '0:1': { cAt: 3 } };
    for (const [item, label, full] of [
        [season(1, [PAST, PAST, PAST]), '2/3', false],
        [season(1, [PAST, PAST, FUTURE]), '2/2', true],
        [season(1, [PAST, PAST]), '2/2', true],
        [season(2, [PAST, PAST]), '0/2', false],
        [season(0, [PAST]), '1/1', true]
    ]) {
        const stats = page.getSeasonProgressLabel(item, history);
        assert.deepEqual([stats.label, stats.isFullyCompleted], [label, full]);
    }
});
