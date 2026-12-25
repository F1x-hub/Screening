'use strict';

/**
 * What Kodik, AniLiberty, AnimeVost and AnimeGo share (NativeStreamParser): the dub and quality
 * kept for a title, «Авто», the quality ladder and the change of a stream in place.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { describe, it } = require('node:test');
const { create: createPreferences } = require('../src/shared/services/player/WatchPreferences.js');

const read = name => fs.readFileSync(path.join(__dirname, '../src/shared/services', name), 'utf8');
const settle = async () => { for (let turn = 0; turn < 8; turn += 1) await new Promise(setImmediate); };

const MOVIE = 123;
const KODIK = 'https://kodikplayer.com';
const DUBS = [{ id: '10', name: 'AniDUB' }, { id: '20', name: 'Студийная' }, { id: '30', name: 'Старая' }];

/** A Kodik page: its dubs, seasons and the episodes of the open season. */
function kodikPage({ dub, seasons = [1], season = seasons[0], episodes = [1, 2] }) {
    const select = (box, options) => `<div class="${box}"><select>${options.join('')}</select></div>`;
    return select('serial-translations-box', DUBS.map(({ id, name }) => `<option value="${id}" data-id="${id}"
            data-media-id="${id}" data-media-hash="h" data-media-type="serial" data-title="${name}"
            ${id === dub ? 'selected' : ''}>${name}</option>`))
        + select('serial-seasons-box', seasons.map(number => `<option value="${number}" data-serial-id="${dub}0${number}"
            data-serial-hash="h" ${number === season ? 'selected' : ''}>${number} сезон</option>`))
        + select('serial-series-box', episodes.map(number => `<option value="${number}"
            data-id="${dub}${season}${number}" data-hash="h">${number} серия</option>`));
}

const dubUrl = id => `${KODIK}/serial/${id}/h/720p`;

function createWorld({ kept = null, pages = {}, heights = [1080, 720, 480] } = {}) {
    const dom = new JSDOM('<!doctype html><body><div id="player"></div></body>', {
        runScripts: 'outside-only', url: 'https://extension.test/'
    });
    const { window } = dom;
    const data = kept ? { [`watchPrefs_${MOVIE}`]: { providers: kept } } : {};
    window.WatchPreferences = createPreferences({ locks: null, storage: {
        get: async () => structuredClone(data),
        set: async patch => { Object.assign(data, structuredClone(patch)); }
    } });
    const streams = [];
    const ladders = [];
    const connection = { holds: false };
    window.Hls = Object.assign(function Hls() {}, { isSupported: () => true });
    window.HlsPlaybackFactory = {
        create(video, url, options) {
            const hls = { url, options, destroyed: false, destroy() { this.destroyed = true; } };
            options.beforeLoad?.(hls);
            streams.push(hls);
            return hls;
        },
        watchStalls(video, onPersistent, options) {
            const ladder = { ...options, onPersistent, stopped: false };
            ladders.push(ladder);
            return () => { ladder.stopped = true; };
        },
        lowerStream(list, playing, failures) {
            failures.set(playing.height, (failures.get(playing.height) || 0) + 1);
            return list.find(stream => stream.height < playing.height) || null;
        },
        betterStream: (list, playing, failures) => (connection.holds
            && list.find(stream => stream.height > playing.height && !(failures.get(stream.height) >= 2))) || null,
        holdPicture(video) { video.dataset.held = String(Number(video.dataset.held || 0) + 1); }
    };
    const toasts = [];
    ['player/UrlPolicy.js', 'player/PlayerLocale.js'].forEach(name => window.eval(read(name)));
    ['BaseParserService', 'NativeStreamParser', 'KodikParser', 'AniLibertyParser', 'AnimeVostParser', 'DreamCastParser']
        .forEach(name => window.eval(read(`parsers/${name}.js`)));
    window.Utils = { ...window.Utils, showToast: message => toasts.push(message) };

    const container = window.document.getElementById('player');
    const world = {
        window, container, data, streams, ladders, connection, toasts,
        get video() { return container.querySelector('video'); },
        get state() { return container.__nativeStreamState; },
        /** Height and embed of the stream that plays now. */
        get playing() { return streams.at(-1).url.split('/').slice(-2).join('/'); },
        kept: id => data[`watchPrefs_${MOVIE}`]?.providers?.[id],
        /** The real card; loaded only where no film mounts after it, for its watchers keep timers. */
        showCards: () => window.eval(read('PlayerSourceLifecycle.js')),
        items: list => [...container.querySelectorAll(`[data-${list}-option]`)],
        press(list, id) { world.items(list).find(item => item.dataset[`${list}Option`] === id).click(); },
        active: list => world.items(list).filter(item => item.classList.contains('active')).map(item => item.textContent),
        /** The player's own place and state; jsdom plays nothing. */
        get ladder() { return ladders.at(-1); },
        plays(currentTime, paused = false) {
            const { video } = world;
            video.play = () => { video.dataset.plays = String(Number(video.dataset.plays || 0) + 1); return Promise.resolve(); };
            video.load = () => {};
            Object.defineProperty(video, 'currentTime', { value: currentTime, writable: true, configurable: true });
            Object.defineProperty(video, 'paused', { value: paused, configurable: true });
            Object.defineProperty(video, 'duration', { value: 1440, configurable: true });
        },
        loaded() { world.video.dispatchEvent(new window.Event('loadedmetadata')); },
        async kodik({ season = 1, episode = 1, entrySeason = season } = {}) {
            const parser = new window.KodikParser();
            parser.fetchWithTimeout = async url => (pages[url]
                ? { ok: true, status: 200, text: async () => pages[url] }
                : { ok: false, status: 404, text: async () => '' });
            parser._resolveStreams = async url => heights.map(height => ({
                height, url: `https://cloud.solodcdn.com/${url.split('/')[4]}/${height}`
            }));
            const sources = await parser.getVideoSources({ url: dubUrl('10'), kinopoiskId: String(MOVIE), seasonNumber: entrySeason });
            const mounted = await parser.renderPlayer(container, sources, { movieId: MOVIE, season, episode });
            return { parser, mounted };
        }
    };
    return world;
}

const threeDubs = {
    [dubUrl('10')]: kodikPage({ dub: '10', episodes: [1, 2, 3] }),
    [dubUrl('20')]: kodikPage({ dub: '20', episodes: [1, 2, 3] }),
    [dubUrl('30')]: kodikPage({ dub: '30', episodes: [1] })
};

describe('the dub and quality of a title', () => {
    it('are taken over at the next opening', async () => {
        const world = createWorld({ pages: threeDubs, kept: { kodik: { translationId: '20', qualityHeight: 720 } } });
        const { mounted } = await world.kodik({ episode: 2 });
        assert.equal(mounted, true);
        assert.equal(world.playing, '2012/720', 'dub 20, season 1, episode 2');
        assert.deepEqual(world.active('voiceover'), ['Студийная']);
        assert.deepEqual(world.active('quality'), ['720p']);
    });

    it('leave an episode the kept dub does not have yet to the default dub, and stay kept', async () => {
        const world = createWorld({ pages: threeDubs, kept: { kodik: { translationId: '30' } } });
        await world.kodik({ episode: 3 });
        assert.equal(world.playing, '1013/1080');
        assert.equal(world.kept('kodik').translationId, '30');
        assert.deepEqual(world.active('quality'), ['Авто · 1080p']);
    });

    it('are the best quality not above the chosen one where this very one is missing', async () => {
        const world = createWorld({ pages: threeDubs, heights: [1080, 480, 360], kept: { kodik: { qualityHeight: 720 } } });
        await world.kodik();
        assert.equal(world.playing, '1011/480');
    });

    it('are written under the source, and «Авто» forgets the quality', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik();
        world.plays(600);
        world.press('quality', '480');
        await settle();
        assert.equal(world.playing, '1011/480');
        assert.deepEqual(world.kept('kodik'), { qualityHeight: 480 });
        assert.deepEqual(world.active('quality'), ['480p']);

        world.press('quality', 'auto');
        await settle();
        assert.equal(world.playing, '1011/1080', 'nothing failed here: the best one plays again');
        assert.equal(world.kept('kodik'), undefined);
        assert.deepEqual(world.active('quality'), ['Авто · 1080p']);
    });

    it('work for AniLiberty and AnimeVost alike; a plain file has no «Авто»', async () => {
        for (const [name, id, host, options] of [
            ['AniLibertyParser', 'aniliberty', 'https://cache.libria.fun/videos', ['auto', '1080', '720', '480']],
            ['AnimeVostParser', 'animevost', 'https://video.animetop.info', ['720', '480']]
        ]) {
            const world = createWorld({ kept: { [id]: { qualityHeight: 480 } } });
            const pressed = [];
            const heights = options.filter(option => option !== 'auto').map(Number);
            const sources = [1, 2].map(episodeNumber => ({
                name: `${episodeNumber} серия`, type: `${id}-episode`, parserId: id, episodeNumber, episodeId: `e${episodeNumber}`,
                streams: heights.map(height => ({ height, url: `${host}/${episodeNumber}/${height}.${id === 'animevost' ? 'mp4' : 'm3u8'}` }))
            }));
            const parser = new world.window[name]();
            const states = [];
            assert.equal(await parser.renderPlayer(world.container, sources, {
                movieId: MOVIE, episode: 1, onLifecycleState: state => states.push(state)
            }), true, name);
            assert.equal(world.state.stream.height, 480, `${name}: the kept quality`);
            assert.deepEqual(world.items('quality').map(item => item.dataset.qualityOption), options);
            world.plays(100);
            world.press('quality', '720');
            await settle();
            assert.equal(world.kept(id).qualityHeight, 720);
            assert.equal(await parser.applyEpisodeSelection(world.container, { episodeNumber: 2 }), true);
            assert.equal(world.state.stream.height, 720, `${name}: the next episode keeps it`);
            if (id === 'animevost') {
                assert.equal(world.video.getAttribute('src'), `${host}/2/720.mp4`);
                world.video.dispatchEvent(new world.window.Event('error'));
                assert.deepEqual(states, ['error'], 'a file that is not there is reported, not left as a dead player');
            }
            states.length = 0;
            world.showCards();
            assert.equal(await parser.renderPlayer(world.container, sources, {
                movieId: MOVIE, season: 1, episode: 7, onLifecycleState: (state, { reason }) => states.push(reason),
                onRetry: () => pressed.push('retry'), onResearch: () => pressed.push('research'), onTryOther: () => pressed.push('other')
            }), false);
            assert.equal(world.container.querySelector('video'), null, 'no other episode in its place');
            assert.equal(world.container.dataset.sourceState, 'unavailable', 'the title bar comes back by this state');
            assert.match(world.container.textContent, new RegExp(`На «${parser.name}» нет серии S1E7\\.`));
            world.container.querySelectorAll('button').forEach(button => button.click());
            assert.deepEqual(pressed, ['research', 'other'], 'the same list again would say the same');
            assert.deepEqual(states, ['episode-unavailable'], 'the page knows it is no failure of the source');
        }
    });
});

describe('the video of a page\'s own player', () => {
    // The player's script (a mutation observer in the page) takes it over before the parser goes
    // on after its mount: without the mark in the markup every episode began at the place of the last.
    it('is marked as the page\'s from its first moment', async () => {
        const list = id => [1, 2].map(episodeNumber => ({
            name: `${episodeNumber} серия`, type: `${id}-episode`, parserId: id, episodeNumber, episodeId: `e${episodeNumber}`,
            url: `https://play.dreamerscast.com/hls/a/${episodeNumber}/master.m3u8`,
            streams: [{ height: 720, url: `https://cache.libria.fun/videos/${episodeNumber}/720.m3u8` }]
        }));
        const mounts = {
            aniliberty: world => new world.window.AniLibertyParser().renderPlayer(world.container, list('aniliberty'), { movieId: MOVIE, episode: 2 }),
            animevost: world => new world.window.AnimeVostParser().renderPlayer(world.container, list('animevost'), { movieId: MOVIE, episode: 2 }),
            dreamcast: world => new world.window.DreamCastParser().renderPlayer(world.container, list('dreamcast'), { movieId: MOVIE, episode: 2 }),
            kodik: world => world.kodik({ episode: 2 })
        };
        for (const [id, mount] of Object.entries(mounts)) {
            const world = createWorld({ pages: threeDubs });
            const seen = [];
            new world.window.MutationObserver(() => {
                if (world.video) seen.push([world.video.dataset.progressOwner, world.video.dataset.canonicalEpisodeNav].join());
            }).observe(world.container, { childList: true });
            await mount(world);
            await settle();
            assert.equal(seen[0], 'canonical,true', id);
        }
        const film = createWorld({});
        await new film.window.AniLibertyParser().renderPlayer(film.container, list('aniliberty'), { movieId: MOVIE, mediaType: 'movie' });
        assert.equal(film.video.dataset.progressOwner, 'canonical');
        assert.equal(film.video.dataset.canonicalEpisodeNav, undefined, 'a film has no other episodes');
    });
});

describe('another dub of the playing episode', () => {
    it('goes on from the same place and is kept once it opened', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik({ episode: 2 });
        world.plays(700);
        world.press('voiceover', '20');
        assert.deepEqual(world.active('voiceover'), ['Студийная'], 'named at once');
        await settle();
        assert.equal(world.playing, '2012/1080');
        assert.equal(world.streams.at(-1).options.config.startPosition, 700);
        world.loaded();
        assert.equal(world.video.currentTime, 700);
        assert.equal(world.kept('kodik').translationId, '20');
        assert.deepEqual(world.toasts, []);
    });

    it('without this episode is refused in words: no other episode under its name, nothing kept', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik({ episode: 2 });
        const before = world.streams.length;
        world.press('voiceover', '30');
        await settle();
        assert.deepEqual(world.toasts, ['В озвучке «Старая» этой серии нет.']);
        assert.equal(world.streams.length, before, 'the film goes on as it was');
        assert.deepEqual(world.active('voiceover'), ['AniDUB']);
        assert.equal(world.kept('kodik'), undefined);
    });

    it('that does not open is refused in words', async () => {
        const world = createWorld({ pages: { [dubUrl('10')]: threeDubs[dubUrl('10')] } });
        await world.kodik({ episode: 2 });
        world.press('voiceover', '20');
        await settle();
        assert.deepEqual(world.toasts, ['Озвучка «Студийная» не открылась.']);
        assert.deepEqual(world.active('voiceover'), ['AniDUB']);
        assert.equal(world.kept('kodik'), undefined);
    });
});

describe('a season', () => {
    it('Kodik does not list is missing, not replaced by the one it opens with', async () => {
        const world = createWorld({ pages: { [dubUrl('10')]: kodikPage({ dub: '10', seasons: [1, 2] }) } });
        world.showCards();
        const { mounted } = await world.kodik({ season: 3, entrySeason: 1 });
        assert.equal(mounted, false);
        assert.equal(world.streams.length, 0);
        assert.match(world.container.textContent, /На «Kodik» нет серии S3E1\./);
    });

    it('that Kodik numbers its own way is played as given, dubs included', async () => {
        const sequel = dub => kodikPage({ dub, seasons: [2] });
        const world = createWorld({
            pages: { [dubUrl('10')]: sequel('10'), [dubUrl('20')]: sequel('20') },
            kept: { kodik: { translationId: '20' } }
        });
        const { parser } = await world.kodik({ season: 1, episode: 1 });
        assert.equal(world.playing, '2021/1080', 'the kept dub of what Kodik calls season 2');
        assert.equal(await parser.applyEpisodeSelection(world.container, { seasonNumber: 1, episodeNumber: 2 }), true);
        assert.equal(world.playing, '2022/1080', 'the next episode stays in place');
    });
});

describe('automatic quality', () => {
    it('steps down when the film stops and back up once the connection holds more', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik();
        world.plays(300);
        const first = world.ladder;
        assert.equal(world.ladders.filter(ladder => !ladder.stopped).length, 1, 'the shared mount\'s own watcher is replaced');
        assert.equal(first.onPersistent(), true);
        assert.equal(world.playing, '1011/720');
        assert.equal(first.stopped, true, 'the new stream has a ladder of its own');
        assert.equal(world.ladder.started, true, 'a film that plays on has no start to wait for');
        assert.deepEqual(world.active('quality'), ['Авто · 720p']);
        assert.equal(world.kept('kodik'), undefined, 'the film stepped down by itself: nothing to keep');
        world.loaded();

        assert.equal(world.ladder.onSmooth(), false, 'the connection does not hold more');
        world.connection.holds = true;
        assert.equal(world.ladder.onSmooth(), true);
        assert.equal(world.playing, '1011/1080');
        assert.deepEqual(world.active('quality'), ['Авто · 1080p']);
        assert.equal(world.video.dataset.held, '2', 'both changes hold the last frame');
    });

    it('returns to the stream that played when the better one fails, and does not ask for it again', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik();
        world.plays(300);
        world.ladder.onPersistent();
        world.loaded();
        world.connection.holds = true;
        world.ladder.onSmooth();
        assert.equal(world.streams.at(-1).options.onFatal({ reason: 'network' }), true, 'handled: no other source');
        assert.equal(world.playing, '1011/720');
        assert.equal(world.streams.at(-1).options.config.startPosition, 300);
        world.loaded();
        assert.equal(world.video.currentTime, 300);
        assert.equal(world.ladder.onSmooth(), false);
        assert.equal(world.playing, '1011/720');
    });

    it('goes on in the next episode where the last one ended', async () => {
        const world = createWorld({ pages: threeDubs });
        const { parser } = await world.kodik({ episode: 1 });
        world.plays(300);
        world.ladder.onPersistent();
        world.loaded();
        assert.equal(await parser.applyEpisodeSelection(world.container, { episodeNumber: 2 }), true);
        assert.equal(world.playing, '1012/720', 'the connection did not get better by itself');
        world.connection.holds = true;
        assert.equal(await parser.applyEpisodeSelection(world.container, { episodeNumber: 3 }), true);
        assert.equal(world.playing, '1013/1080');
    });

    it('leaves a quality the viewer chose alone', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik();
        world.plays(300);
        world.press('quality', '1080');
        assert.equal(world.streams.length, 1, 'it already plays: only the choice is new');
        assert.deepEqual(world.active('quality'), ['1080p']);
        assert.equal(world.ladder.onPersistent(), false);
        assert.equal(world.playing, '1011/1080');
    });
});

describe('a stream changed in place', () => {
    it('keeps the place through a second choice made before the first one opened', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik();
        world.plays(900);
        world.press('quality', '720');
        world.plays(0, true); // the element is reset: no place, not playing
        world.press('quality', '480');
        assert.equal(world.playing, '1011/480');
        assert.equal(world.streams.at(-1).options.config.startPosition, 900);
        world.loaded();
        assert.equal(world.video.currentTime, 900);
        assert.equal(world.video.dataset.plays, '1', 'and goes on playing, once');
    });

    it('is dropped when the viewer goes back to the playing dub before the other one opened', async () => {
        const world = createWorld({ pages: threeDubs });
        await world.kodik({ episode: 2 });
        world.plays(100);
        world.press('voiceover', '20');
        world.press('voiceover', '10');
        await settle();
        assert.equal(world.streams.length, 1, 'the film was never touched');
        assert.deepEqual(world.active('voiceover'), ['AniDUB']);
        assert.equal(world.kept('kodik').translationId, '10');
    });
});
