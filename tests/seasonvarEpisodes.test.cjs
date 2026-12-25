'use strict';

/**
 * Which episode Seasonvar plays: the asked one or none. Its playlists name episodes only in
 * their labels, and a season is a page of its own.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { describe, it } = require('node:test');

const read = name => fs.readFileSync(path.join(__dirname, '../src/shared/services', name), 'utf8');
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });
const items = (...labels) => labels.map(name => ({ name, title: name, url: `https://cdn.test/${encodeURIComponent(name)}.mp4` }));
const seasons = (...numbers) => numbers.map(number => ({ season_number: number, url: `https://seasonvar.test/s${number}.html` }));

function createWorld({ list, series = {}, playlists = {} } = {}) {
    const dom = new JSDOM('<!doctype html><body><div id="player"></div></body>', { runScripts: 'outside-only', url: 'https://extension.test/' });
    const { window } = dom;
    window.console = { ...console, warn() {}, error() {} };
    const toasts = [];
    const states = [];
    window.Utils = { showToast: message => toasts.push(message) };
    window.eval(['PlayerSourceLifecycle.js', 'player/PlayerLocale.js', 'parsers/BaseParserService.js', 'parsers/SeasonvarParser.js',
        'player/adapters/BasePlaybackAdapter.js', 'player/adapters/SeasonvarAdapter.js'].map(read).join('\n'));
    const parser = new window.SeasonvarParser();
    parser.getSeriesInfo = async url => { if (series[url] instanceof Error) throw series[url]; return series[url]; };
    parser.fetchAndParsePlaylist = async url => playlists[url] || [];
    const container = window.document.getElementById('player');
    Object.assign(window.HTMLMediaElement.prototype, { play: async () => {}, pause() {}, load() {} });
    return {
        window, container, toasts, states, parser,
        get text() { return container.textContent.replace(/\s+/g, ' ').trim(); },
        get playing() { return decodeURIComponent((container.querySelector('video')?.src || container.querySelector('source')?.src || '').split('/').pop().replace('.mp4', '')); },
        open: options => parser.renderPlayer(container, list, { onLifecycleState: (state, detail) => states.push(`${state}: ${detail.reason}`), onTryOther() {}, ...options })
    };
}

describe('an episode', () => {
    it('Seasonvar does not have is said to be missing, not replaced by the first one', async () => {
        const world = createWorld({ list: items('1 серия', '2 серия', '4 серия', '5 серия') });
        for (const episode of [3, 9]) {
            assert.equal(await world.open({ season: 1, episode }), false);
            assert.equal(world.container.querySelector('video'), null);
            assert.match(world.text, new RegExp(`^На «Seasonvar» нет серии S1E${episode}\\. .*Попробовать другой источник$`));
        }
        assert.deepEqual(world.states, Array(2).fill('unavailable: episode-unavailable'), 'the page knows it is no failure of the source');
    });

    it('is found by its number, as a part of a double one, or by its place when the list has no numbers', async () => {
        for (const [list, episode, expected] of [
            [items('2 серия', '1 серия'), 1, '1 серия'],
            [items('1-2 серия', '3 серия', '4 серия'), 1, '1-2 серия'],
            [items('1-2 серия', '3 серия', '4 серия'), 3, '3 серия'],
            [items('Пилот', 'Финал'), 2, 'Финал']
        ]) {
            const world = createWorld({ list });
            assert.equal(await world.open({ season: 1, episode }), true);
            assert.equal(world.playing, expected);
        }
    });

    it('asked for in place is left to a new opening when the season at hand does not have it', async () => {
        const world = createWorld({ list: items('1 серия', '2 серия', '4 серия') });
        await world.open({ season: 1, episode: 1 });
        const adapter = new world.window.SeasonvarAdapter(world.parser);
        adapter.activeContainer = world.container;
        assert.equal(await adapter.applySelection({ seasonNumber: 1, episodeNumber: 2 }), true);
        assert.equal(world.playing, '2 серия');
        assert.equal(await adapter.applySelection({ seasonNumber: 1, episodeNumber: 3 }), false);
        assert.equal(world.playing, '2 серия', 'the fourth episode does not play as the third');
    });
});

describe('a season', () => {
    it('Seasonvar does not list is said to be missing', async () => {
        const world = createWorld({ list: items('1 серия') });
        assert.equal(await world.open({ season: 5, episode: 1, seasons: seasons(1, 2) }), false);
        assert.match(world.text, /^На «Seasonvar» нет серии S5E1\./);
        assert.equal(await world.open({ season: 2, episode: 1, seasons: [] }), false, 'a page without a list is the only season');
        assert.equal(await world.open({ season: 1, episode: 1, seasons: [] }), true);
    });

    it('whose list does not load is a failed start, not an episode of the season loaded before', async () => {
        const world = createWorld({ list: items('1 серия', '2 серия'), series: { 'https://seasonvar.test/s2.html': new Error('offline') } });
        const options = { season: 2, episode: 1, seasons: seasons(1, 2), sourcesSeasonNumber: 1 };
        assert.equal(await world.open(options), false);
        assert.equal(world.container.querySelector('video'), null);
        assert.match(world.text, /^Не удалось получить видео с «Seasonvar»\./);
        assert.deepEqual(world.states, ['error: provider-unavailable'], 'an automatic run moves on');
    });
});

describe('another dub of the playing episode', () => {
    const translations = [{ id: '0', name: 'LostFilm', url: 'https://cdn.test/lost', active: true },
        { id: '1', name: 'Кубик', url: 'https://cdn.test/cube' }];
    const press = world => { [...world.container.querySelectorAll('.seasonvar-voiceover-item')][1].click(); };

    it('that lacks it, or does not open, leaves the film as it is and says why', async () => {
        for (const [playlist, message] of [
            [items('1 серия'), 'В озвучке «Кубик» этой серии нет.'],
            [[], 'Озвучка «Кубик» не открылась.']
        ]) {
            const world = createWorld({ list: items('1 серия', '2 серия'), playlists: { 'https://cdn.test/cube': playlist } });
            await world.open({ season: 1, episode: 2, translations });
            press(world);
            await settle();
            assert.deepEqual(world.toasts, [message]);
            assert.equal(world.playing, '2 серия');
            assert.equal(world.container.querySelector('.player-source-lifecycle'), null, 'no card over the film');
            assert.equal(world.container.querySelector('.seasonvar-voiceover-item.active').textContent.trim(), 'LostFilm');
        }
    });

    it('goes on from the same place', async () => {
        const world = createWorld({ list: items('1 серия', '2 серия'),
            playlists: { 'https://cdn.test/cube': [{ name: '2 серия', url: 'https://cdn.test/cube2.mp4' }] } });
        await world.open({ season: 1, episode: 2, translations });
        const video = world.container.querySelector('video');
        video.currentTime = 100;
        press(world);
        video.currentTime = 104;
        await settle();
        assert.equal(video.src, 'https://cdn.test/cube2.mp4');
        assert.equal(world.parser._voiceoverSavedTime, 104, 'the film played on while the dub was looked for');
        assert.deepEqual(world.toasts, []);
    });
});
