'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

// Load UrlPolicy into globalThis so AniLibertyParser & KodikStreamResolver use it
require('../src/shared/services/player/UrlPolicy.js');
const baseMod = require('../src/shared/services/parsers/BaseParserService.js');
globalThis.BaseParserService = baseMod.BaseParserService || baseMod;
globalThis.NativeStreamParser = require('../src/shared/services/parsers/NativeStreamParser.js').NativeStreamParser;

const { AniLibertyParser } = require('../src/shared/services/parsers/AniLibertyParser.js');
const { AnimeVostParser } = require('../src/shared/services/parsers/AnimeVostParser.js');
const { DreamCastParser } = require('../src/shared/services/parsers/DreamCastParser.js');
const { KodikParser, KodikTokenStore } = require('../src/shared/services/parsers/KodikParser.js');
const { TmdbEmbedParser } = require('../src/shared/services/parsers/TmdbEmbedParser.js');
const { BasePlaybackAdapter } = require('../src/shared/services/player/adapters/BasePlaybackAdapter.js');
globalThis.BasePlaybackAdapter = BasePlaybackAdapter;
const { AniLibertyAdapter } = require('../src/shared/services/player/adapters/AniLibertyAdapter.js');
const { AnimeVostAdapter } = require('../src/shared/services/player/adapters/AnimeVostAdapter.js');
const { DreamCastAdapter } = require('../src/shared/services/player/adapters/DreamCastAdapter.js');
const { KodikAdapter } = require('../src/shared/services/player/adapters/KodikAdapter.js');
const { TmdbEmbedAdapter } = require('../src/shared/services/player/adapters/TmdbEmbedAdapter.js');

function jsonResponse(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
    };
}

describe('UrlPolicy + AniLiberty', () => {
    it('approves AniLiberty libria.fun HLS manifests and rejects unapproved hosts', () => {
        assert.equal(
            globalThis.UrlPolicy.check('https://cache.libria.fun/videos/media/ts/413/1/1080/abc.m3u8', { kind: 'manifest', profile: 'remote' }).ok,
            true
        );
        assert.equal(
            globalThis.UrlPolicy.check('https://evil.example.com/stream.m3u8', { kind: 'manifest', profile: 'remote' }).ok,
            false
        );
    });
});

describe('AniLibertyParser', () => {
    it('matches anime movies/series and rejects non-anime', () => {
        const parser = new AniLibertyParser();
        assert.equal(parser.supportsMedia({ type: 'anime' }, 'anime'), true);
        assert.equal(parser.supportsMedia({ genres: [{ genre: 'аниме' }] }, 'series'), true);
        assert.equal(parser.supportsMedia({ type: 'movie', genres: [{ genre: 'драма' }] }, 'movie'), false);
    });

    it('searches, resolves season 2 via franchise, and extracts sorted HLS episodes', async () => {
        const parser = new AniLibertyParser();
        const calls = [];
        parser.fetchWithTimeout = async url => {
            calls.push(url);
            if (url.includes('/app/search/releases')) {
                return jsonResponse([
                    { id: 100, type: { value: 'MOVIE' }, year: 2021, name: { main: 'Нагаторо Фильм', english: 'Nagatoro Movie' } },
                    { id: 8952, type: { value: 'TV' }, year: 2021, name: { main: 'Не издевайся, Нагаторо!', english: 'Ijiranaide, Nagatoro-san' } }
                ]);
            }
            if (url.includes('/anime/franchises/release/8952')) {
                return jsonResponse([{
                    franchise_releases: [
                        { sort_order: 1, release: { id: 8952, type: { value: 'TV' }, year: 2021, name: { main: 'Не издевайся, Нагаторо!' } } },
                        { sort_order: 2, release: { id: 9329, type: { value: 'TV' }, year: 2023, name: { main: 'Не издевайся, Нагаторо: Вторая атака' } } }
                    ]
                }]);
            }
            if (url.includes('/anime/releases/9329')) {
                return jsonResponse({
                    id: 9329,
                    type: { value: 'TV' },
                    episodes: [
                        {
                            id: 'ep-2',
                            ordinal: 2,
                            duration: 1420,
                            hls_1080: 'https://cache.libria.fun/videos/media/ts/9329/2/1080/a.m3u8',
                            hls_720: 'https://cache.libria.fun/videos/media/ts/9329/2/720/b.m3u8',
                            hls_480: 'https://evil.example.com/bad.m3u8'
                        },
                        {
                            id: 'ep-1',
                            ordinal: 1,
                            duration: 1410,
                            hls_720: 'https://cache.libria.fun/videos/media/ts/9329/1/720/c.m3u8'
                        }
                    ]
                });
            }
            return jsonResponse({}, 404);
        };

        const found = await parser.search('Не издевайся, Нагаторо!', 2021, { mediaType: 'series', seasonNumber: 2 });
        assert.equal(found.releaseId, 9329);
        assert.equal(found.url, 'https://api.anilibria.app/api/v1/anime/releases/9329');

        const sources = await parser.getVideoSources(found);
        assert.equal(sources.length, 2);
        assert.equal(sources[0].episodeNumber, 1);
        assert.equal(sources[0].streams.length, 1);
        assert.equal(sources[1].episodeNumber, 2);
        // Unapproved host in hls_480 must be filtered out
        assert.deepEqual(sources[1].streams.map(s => s.height), [1080, 720]);

        const list = await parser.getSeasonEpisodeList(sources);
        assert.deepEqual(list, [{ episodeNumber: 1, filler: false }, { episodeNumber: 2, filler: false }]);
    });

    it('throws on HTTP failure instead of returning null', async () => {
        const parser = new AniLibertyParser();
        parser.fetchWithTimeout = async () => jsonResponse({}, 503);
        await assert.rejects(() => parser.search('Наруто', 2002), /503/);
    });
});

describe('KodikParser', () => {
    it('queries get-player by Kinopoisk ID and refreshes token on 401', async () => {
        const parser = new KodikParser();
        KodikTokenStore.token = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        KodikTokenStore.refreshedAt = 0;
        KodikTokenStore.loading = Promise.resolve();

        let getPlayerCalls = 0;
        parser.fetchWithTimeout = async url => {
            if (url.includes('kodik-add.com/add-players.min.js')) {
                return jsonResponse('var x=1;token="447d179e875efe44217f20d1ee2146be";');
            }
            if (url.includes('v1.kod-api.com/get-player')) {
                getPlayerCalls += 1;
                if (url.includes('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')) {
                    return jsonResponse({ error: 'bad token' }, 401);
                }
                return jsonResponse({
                    found: true,
                    allowed: 1,
                    quality: 'WEB-DLRip 720p',
                    translation: 'SoftBox',
                    link: '//kodikplayer.com/serial/37378/37759596e9ba2c55fe6433ff45d05f29/720p'
                });
            }
            return jsonResponse({}, 404);
        };

        const found = await parser.search('Игра в кальмара', 2021, { kinopoiskId: 1301710 });
        assert.equal(getPlayerCalls, 2);
        assert.equal(KodikTokenStore.token, '447d179e875efe44217f20d1ee2146be');
        assert.equal(found.url, 'https://kodikplayer.com/serial/37378/37759596e9ba2c55fe6433ff45d05f29/720p');

        const sources = await parser.getVideoSources(found);
        assert.equal(sources.length, 1);
        assert.equal(sources[0].isSerial, true);
    });

    it('passes season parameter to get-player when searching a series season', async () => {
        const parser = new KodikParser();
        KodikTokenStore.token = '447d179e875efe44217f20d1ee2146be';
        KodikTokenStore.loading = Promise.resolve();

        const requestedUrls = [];
        parser.fetchWithTimeout = async url => {
            requestedUrls.push(url);
            return jsonResponse({
                found: true,
                allowed: 1,
                quality: 'HDTVRip 720p',
                translation: 'AniLibria.TV',
                link: '//kodikplayer.com/serial/3518/16f9da79c770e40175cf2b48aad60cbe/720p'
            });
        };

        const found = await parser.search('Атака титанов', 2013, { kinopoiskId: 749374, seasonNumber: 2 });
        assert.equal(requestedUrls.length, 1);
        assert.match(requestedUrls[0], /[?&]season=2(&|$)/);
        assert.equal(found.seasonNumber, 2);
        assert.equal(found.url, 'https://kodikplayer.com/serial/3518/16f9da79c770e40175cf2b48aad60cbe/720p');
    });

    it('parses translations, seasons, and episodes from Kodik serial HTML', () => {
        const html = `
            <div class="serial-translations-box"><select>
                <option value="2018" data-id="2018" data-media-id="40055" data-media-hash="abc123" data-media-type="serial" data-title="AniMovie" selected="selected">AniMovie</option>
                <option value="923" data-id="923" data-media-id="39968" data-media-hash="def456" data-media-type="serial" data-title="AnimeVost">AnimeVost</option>
            </select></div>
            <div class="serial-seasons-box"><select>
                <option value="1" data-serial-id="40001" data-serial-hash="s1hash">1 сезон</option>
                <option value="2" data-serial-id="40055" data-serial-hash="abc123" selected="selected">2 сезон</option>
            </select></div>
            <div class="serial-series-box"><select>
                <option value="1" data-id="945650" data-hash="ep1hash" data-title="1 серия">1 серия</option>
                <option value="2" data-id="948288" data-hash="ep2hash" data-title="2 серия">2 серия</option>
            </select></div>
        `;
        const meta = KodikParser.parseEmbedMetadata(html, 'https://kodikplayer.com/serial/40055/abc123/720p');
        assert.equal(meta.activeTranslationId, '2018');
        assert.equal(meta.translations.length, 2);
        assert.equal(meta.translations[1].url, 'https://kodikplayer.com/serial/39968/def456/720p');
        assert.equal(meta.activeSeason, 2);
        assert.equal(meta.seasons.length, 2);
        assert.equal(meta.episodes.length, 2);
        assert.equal(meta.episodes[0].url, 'https://kodikplayer.com/seria/945650/ep1hash/720p');
    });
});

describe('AnimeVostParser', () => {
    it('searches via POST and extracts HTTPS MP4 episodes sorted by number', async () => {
        const parser = new AnimeVostParser();
        parser.fetchWithTimeout = async url => {
            if (url.endsWith('/search')) {
                return jsonResponse({
                    data: [
                        { id: 4000, title: 'Токийские мстители / Tokyo Revengers [1-12 из 12]', year: '2021', type: 'ТВ' }
                    ]
                });
            }
            if (url.endsWith('/playlist')) {
                return jsonResponse([
                    { name: '2 серия', hd: 'http://video.animetop.info/720/222.mp4', std: 'http://video.animetop.info/222.mp4' },
                    { name: '1 серия', hd: 'http://video.animetop.info/720/111.mp4', std: 'http://evil.example.com/bad.mp4' }
                ]);
            }
            return jsonResponse({}, 404);
        };

        const found = await parser.search('Токийские мстители', 2021, { mediaType: 'series' });
        assert.equal(found.animeId, 4000);
        const sources = await parser.getVideoSources(found);
        assert.equal(sources.length, 2);
        assert.equal(sources[0].episodeNumber, 1);
        assert.deepEqual(sources[0].streams, [{ height: 720, url: 'https://video.animetop.info/720/111.mp4' }]);
        assert.deepEqual(sources[1].streams.map(s => s.height), [720, 480]);
    });
});

describe('DreamCastParser', () => {
    it('decodes PlayerJS #2 payload and extracts adaptive HLS episodes', async () => {
        const parser = new DreamCastParser();
        const payload = JSON.stringify({
            id: 'player',
            file: [
                {
                    title: 'Серия 1',
                    file: 'https://play.dreamerscast.com/dash/a/b/manifest.mpd or https://play.dreamerscast.com/hls/a/b/master.m3u8'
                },
                {
                    title: 'Серия 2',
                    file: 'https://play.dreamerscast.com/hls/a/c/master.m3u8'
                }
            ]
        });
        const b64 = Buffer.from(payload, 'utf8').toString('base64');
        const obfuscated = `#2${b64.slice(0, 20)}//dHJhc2hjaHVuaw==${b64.slice(20)}`;
        const html = `<script>var pjs = new Playerjs("${obfuscated}");</script>`;

        const episodes = DreamCastParser.parseReleaseEpisodes(html);
        assert.equal(episodes.length, 2);
        assert.equal(episodes[0].episodeNumber, 1);
        assert.equal(episodes[0].url, 'https://play.dreamerscast.com/hls/a/b/master.m3u8');
        assert.equal(episodes[1].episodeNumber, 2);

        parser.fetchWithTimeout = async () => jsonResponse({
            releases: [{ id: 151, russian: 'Нагаторо 2', original: 'Nagatoro 2', type: 'TV', dateissue: 2023, url: '/home/release/151-nagatoro-2' }]
        });
        const found = await parser.search('Нагаторо 2', 2023, { mediaType: 'series', seasonNumber: 2 });
        assert.equal(found.url, 'https://dreamerscast.com/home/release/151-nagatoro-2');
    });
});

describe('Adapters contract', () => {
    it('declares DIRECT / RELIABLE / in-place capabilities for AniLiberty, AnimeVost, DreamCast and Kodik', () => {
        for (const adapter of [new AniLibertyAdapter(), new AnimeVostAdapter(), new DreamCastAdapter(), new KodikAdapter()]) {
            assert.equal(adapter.getSelectionMode(), 'DIRECT');
            assert.equal(adapter.getProgressConfidence(), 'RELIABLE');
            assert.equal(adapter.supportsInPlaceSelection(), true);
            assert.equal(adapter.supportsEpisodePicker(), true);
            assert.equal(adapter.supportsProgressTracking(), true);
        }
    });

    it('pre-warms the next episode once in the final 2.5 minutes via KodikParser', async () => {
        const parser = new KodikParser();
        const resolved = [];
        parser._resolveStreams = async url => {
            resolved.push(url);
            return [{ height: 720, url: 'https://cloud.solodcdn.com/ep2.m3u8' }];
        };
        const container = {
            __nativeStreamState: {
                isSeries: true,
                targetEmbedUrl: 'https://kodikplayer.com/seria/1/h1/720p',
                page: {
                    episodes: [
                        { number: 1, url: 'https://kodikplayer.com/seria/1/h1/720p' },
                        { number: 2, url: 'https://kodikplayer.com/seria/2/h2/720p' }
                    ]
                }
            }
        };
        const ok = await parser.prewarmEpisode(container, { seasonNumber: 1, episodeNumber: 2 });
        assert.equal(ok, true);
        assert.deepEqual(resolved, ['https://kodikplayer.com/seria/2/h2/720p']);
    });
});

describe('TmdbEmbedParser + TmdbEmbedAdapter (VidLink & VidFast)', () => {
    it('builds movie and per-episode TV URLs by TMDB ID and skips when TMDB ID is missing', async () => {
        const vidlink = new TmdbEmbedParser('vidlink');
        const vidfast = new TmdbEmbedParser('vidfast');

        assert.equal(await vidlink.search('Interstellar', 2014, { mediaType: 'movie' }), null);

        const film = await vidlink.search('Interstellar', 2014, { mediaType: 'movie', tmdbId: 157336 });
        assert.equal(film.url, 'https://vidlink.pro/movie/157336?autoplay=true&nextbutton=false&title=false');

        const tv = await vidfast.search('The Mentalist', 2008, { mediaType: 'tv-series', tmdbId: 5920, seasonNumber: 2 });
        assert.equal(tv.url, 'https://vidfast.vc/tv/5920/2/1?autoPlay=true&nextButton=false&title=false');
        const ep5 = vidfast.getFrameUrl(tv, { season: 2, episode: 5 });
        assert.equal(ep5, 'https://vidfast.vc/tv/5920/2/5?autoPlay=true&nextButton=false&title=false');
        assert.equal(
            vidfast.getFrameUrl({ url: 'https://vidfast.pro/movie/157336?autoPlay=true' }),
            'https://vidfast.vc/movie/157336?autoPlay=true&nextButton=false&title=false'
        );

        for (const id of TmdbEmbedAdapter.IDS) {
            const adapter = new TmdbEmbedAdapter(id);
            assert.equal(adapter.getSelectionMode(), 'DIRECT');
            assert.equal(adapter.getProgressConfidence(), 'PARTIAL');
            assert.equal(adapter.supportsDirectSeasonEpisode(), true);
        }
    });
});
