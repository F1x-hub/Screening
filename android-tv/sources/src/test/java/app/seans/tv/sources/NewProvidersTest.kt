package app.seans.tv.sources

import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.ProviderId
import app.seans.tv.model.SourceQuery
import app.seans.tv.model.StreamFormat
import app.seans.tv.model.TitleRef
import app.seans.tv.sources.aniliberty.AniLibertyProvider
import app.seans.tv.sources.animego.KodikResolver
import app.seans.tv.sources.animevost.AnimeVostProvider
import app.seans.tv.sources.dreamcast.DreamCastProvider
import app.seans.tv.sources.kodik.KodikProvider
import java.util.Base64
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NewProvidersTest {
    private val animeSeries = SourceQuery(
        ref = TitleRef(1236063, MediaType.SERIES),
        title = "Магическая битва",
        originalTitle = "Jujutsu Kaisen",
        year = 2020,
        episode = EpisodeKey(1, 2),
        isAnime = true,
    )

    @Test
    fun `aniliberty finds release, extracts HLS qualities and skip timings`() = runTest {
        val searchJson = """
            [
              {"id": 9101, "type": {"value": "TV"}, "year": 2020, "name": {"main": "Магическая битва", "english": "Jujutsu Kaisen"}}
            ]
        """.trimIndent()
        val releaseJson = """
            {
              "id": 9101,
              "type": {"value": "TV"},
              "episodes": [
                {
                  "ordinal": 1,
                  "duration": 1440,
                  "hls_1080": "https://cache.libria.fun/videos/media/ts/9101/1/1080/a.m3u8",
                  "hls_720": "https://cache.libria.fun/videos/media/ts/9101/1/720/a.m3u8",
                  "opening": {"start": 90, "stop": 180},
                  "ending": {"start": 1320, "stop": 1410}
                },
                {
                  "ordinal": 2,
                  "duration": 1440,
                  "hls_1080": "https://cache.libria.fun/videos/media/ts/9101/2/1080/b.m3u8",
                  "hls_720": "https://cache.libria.fun/videos/media/ts/9101/2/720/b.m3u8",
                  "hls_480": "https://cache.libria.fun/videos/media/ts/9101/2/480/b.m3u8",
                  "opening": {"start": 65, "stop": 155},
                  "ending": {"start": 1300, "stop": 1390}
                }
              ]
            }
        """.trimIndent()
        val fetcher = FakeFetcher(
            "${AniLibertyProvider.BASE_URL}/app/search/releases?query=*" to searchJson,
            "${AniLibertyProvider.BASE_URL}/anime/releases/9101" to releaseJson,
        )
        val provider = AniLibertyProvider(fetcher)
        val option = provider.find(animeSeries)!!
        assertEquals(ProviderId.ANILIBERTY, option.providerId)
        assertEquals("1080p", option.quality)
        assertEquals(listOf(1, 2), option.seasons.single().episodes.map { it.key.episode })
        assertNull(option.unavailableReason)

        val stream = provider.resolve(option, EpisodeKey(1, 2), null)
        assertEquals(StreamFormat.HLS, stream.format)
        assertEquals("https://cache.libria.fun/videos/media/ts/9101/2/1080/b.m3u8", stream.url)
        assertEquals(listOf(1080, 720, 480), stream.alternatives.map { it.first.height })
        assertEquals(EpisodeKey(1, 2), stream.episode)
        assertEquals(65.0, stream.skipSegments!!.intro!!.startSec, 0.1)
        assertEquals(155.0, stream.skipSegments!!.intro!!.endSec, 0.1)
        assertEquals(1300.0, stream.skipSegments!!.credits!!.startSec, 0.1)
    }

    @Test
    fun `aniliberty resolves season 2 through franchise releases`() = runTest {
        val searchJson = """[{"id": 9101, "type": {"value": "TV"}, "year": 2020, "name": {"main": "Магическая битва"}}]"""
        val franchiseJson = """
            [{"franchise_releases": [
              {"sort_order": 1, "release": {"id": 9101, "type": {"value": "TV"}}},
              {"sort_order": 2, "release": {"id": 9102, "type": {"value": "MOVIE"}}},
              {"sort_order": 3, "release": {"id": 9103, "type": {"value": "TV"}}}
            ]}]
        """.trimIndent()
        val season2Json = """
            {"id": 9103, "type": {"value": "TV"}, "episodes": [{"ordinal": 1, "duration": 1440, "hls_1080": "https://cache.libria.fun/videos/9103/1/1080.m3u8"}]}
        """.trimIndent()
        val fetcher = FakeFetcher(
            "${AniLibertyProvider.BASE_URL}/app/search/releases?query=*" to searchJson,
            "${AniLibertyProvider.BASE_URL}/anime/franchises/release/9101" to franchiseJson,
            "${AniLibertyProvider.BASE_URL}/anime/releases/9103" to season2Json,
        )
        val provider = AniLibertyProvider(fetcher)
        val q2 = animeSeries.copy(episode = EpisodeKey(2, 1))
        val option = provider.find(q2)!!
        val stream = provider.resolve(option, EpisodeKey(2, 1), null)
        assertEquals(EpisodeKey(2, 1), stream.episode)
        assertEquals("https://cache.libria.fun/videos/9103/1/1080.m3u8", stream.url)
    }

    @Test
    fun `kodik direct finds by kinopoisk id, parses translations and resolves HLS`() = runTest {
        val embedHtml = """
            <div class="serial-translations-box"><select>
              <option value="610" data-id="610" data-media-id="111" data-media-hash="aaa" data-media-type="serial" selected>AniLIBRIA</option>
              <option value="643" data-id="643" data-media-id="222" data-media-hash="bbb" data-media-type="serial">Studio Band</option>
            </select></div>
            <div class="serial-seasons-box"><select>
              <option value="1" data-serial-id="111" data-serial-hash="aaa" selected>1 сезон</option>
            </select></div>
            <div class="serial-series-box"><select>
              <option value="1" data-id="1001" data-hash="h1">1 серия</option>
              <option value="2" data-id="1002" data-hash="h2">2 серия</option>
            </select></div>
        """.trimIndent()
        val fetcher = FakeFetcher(
            "${KodikProvider.API_HOST}/get-player*" to """{"found": true, "link": "//kodikplayer.com/serial/111/aaa/720p"}""",
            "https://kodikplayer.com/serial/111/aaa/720p" to embedHtml,
            "https://kodikplayer.com/seria/1002/h2/720p" to fixture("kodik/embed.html"),
            "https://kodikplayer.com/ftor" to fixture("kodik/ftor.json"),
        )
        val provider = KodikProvider(fetcher, KodikResolver(fetcher))
        val option = provider.find(animeSeries)!!
        assertEquals(ProviderId.KODIK, option.providerId)
        assertEquals(listOf("AniLIBRIA", "Studio Band"), option.voices.map { it.name })
        assertEquals(listOf(1, 2), option.seasons.single().episodes.map { it.key.episode })

        val stream = provider.resolve(option, EpisodeKey(1, 2), "610")
        assertEquals(StreamFormat.HLS, stream.format)
        assertEquals(EpisodeKey(1, 2), stream.episode)
        assertEquals("610", stream.voiceId)
        assertTrue(stream.url.contains("solodcdn.com"))
    }

    @Test
    fun `dreamcast searches, decodes playerjs #2 payload and resolves adaptive HLS`() = runTest {
        val playlistJson = """{"file":[{"title":"Серия 1","file":"https://play.dreamerscast.com/hls/ep1/master.m3u8"},{"title":"Серия 2","file":"https://play.dreamerscast.com/hls/ep2/master.m3u8"}]}"""
        val b64 = Base64.getEncoder().encodeToString(playlistJson.toByteArray(Charsets.UTF_8))
        val obfuscated = "#2" + b64.substring(0, 10) + "//ZmFrZQ==" + b64.substring(10)
        val html = """<html><script>new Playerjs("$obfuscated");</script></html>"""
        val searchJson = """{"releases":[{"id":55,"url":"/home/release/55-jk","russian":"Магическая битва","original":"Jujutsu Kaisen","type":"TV","dateissue":2020}]}"""

        val fetcher = FakeFetcher(
            "${DreamCastProvider.BASE_URL}/" to searchJson,
            "${DreamCastProvider.BASE_URL}/home/release/55-jk" to html,
        )
        val provider = DreamCastProvider(fetcher)
        val option = provider.find(animeSeries)!!
        assertEquals(ProviderId.DREAMCAST, option.providerId)
        assertEquals("1080p", option.quality)
        val stream = provider.resolve(option, EpisodeKey(1, 2), null)
        assertEquals(StreamFormat.HLS, stream.format)
        assertEquals("https://play.dreamerscast.com/hls/ep2/master.m3u8", stream.url)
        assertEquals(EpisodeKey(1, 2), stream.episode)
    }

    @Test
    fun `animevost searches and resolves direct HTTPS MP4 with HD and SD alternatives`() = runTest {
        val searchJson = """{"data":[{"id":777,"title":"Магическая битва / Jujutsu Kaisen [1-24 из 24]","type":"ТВ","year":"2020"}]}"""
        val playlistJson = """
            [
              {"name":"1 серия","hd":"http://video.animetop.info/720/1.mp4","std":"http://video.animetop.info/480/1.mp4"},
              {"name":"2 серия","hd":"http://video.animetop.info/720/2.mp4","std":"http://video.animetop.info/480/2.mp4"}
            ]
        """.trimIndent()
        val fetcher = FakeFetcher(
            "${AnimeVostProvider.BASE_URL}/search" to searchJson,
            "${AnimeVostProvider.BASE_URL}/playlist" to playlistJson,
        )
        val provider = AnimeVostProvider(fetcher)
        val option = provider.find(animeSeries)!!
        assertEquals(ProviderId.ANIMEVOST, option.providerId)
        assertEquals("720p", option.quality)
        val stream = provider.resolve(option, EpisodeKey(1, 2), null)
        assertEquals(StreamFormat.MP4, stream.format)
        assertEquals("https://video.animetop.info/720/2.mp4", stream.url)
        assertEquals(listOf(720, 480), stream.alternatives.map { it.first.height })
        assertEquals(EpisodeKey(1, 2), stream.episode)
        assertNotNull(stream.voiceId)
    }
}
