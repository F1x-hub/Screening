package app.seans.tv.sources

import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.ProviderId
import app.seans.tv.model.SourceQuery
import app.seans.tv.model.StreamFormat
import app.seans.tv.model.TitleRef
import app.seans.tv.sources.kinogo.KinogoProvider
import app.seans.tv.sources.veoveo.VeoveoProvider
import java.util.Base64
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class KinogoVeoveoTest {
    private fun encodeCinemar(json: String, sepCode: Int = 35, shift: Int = 3): String {
        val b64 = Base64.getEncoder().encodeToString(json.toByteArray(Charsets.UTF_8)).trimEnd('=')
        // Split into chunks > 32 chars and scramble each chunk inverse to decodeCinemarFile:
        // decode takes chunk.substring(2*e, len - e - 1) + chunk.substring(0, e) -> original!
        // So if original = A + B where |B| = e: encoded = B + pad(e) + A + pad(e) + e.
        val sep = sepCode.toChar().toString()
        val pad = "x".repeat(shift)
        val chunks = b64.chunked(40).map { part ->
            if (part.length > 32) {
                val tail = part.takeLast(shift)
                val head = part.dropLast(shift)
                "$tail$pad$head$pad$shift"
            } else {
                part
            }
        }
        return "#2%02d%s".format(sepCode, chunks.joinToString(sep))
    }

    @Test
    fun `kinogo searches series, rejects remake, decodes Cinemar playlist and resolves HLS`() = runTest {
        val searchHtml = """
            <html><body>
              <article class="shortStory">
                <h2><a href="https://kinogo.film/120714-mentalistka.html" title="Менталистка (2026)">Менталистка (1 сезон)</a></h2>
                <div class="lenta"><div class="cont">1 сезон 1-8 серия</div></div>
              </article>
              <article class="shortStory">
                <h2><a href="https://kinogo.film/5844-mentalist.html" title="Менталист (2008)">Менталист (1-7 сезон)</a></h2>
                <div class="lenta"><div class="cont">1-7 сезон 1-13 серия</div></div>
              </article>
            </body></html>
        """.trimIndent()
        val movieHtml = """<iframe src="https://cinemar.cc/embed/97804/+token123"></iframe>"""
        val playlistJson = """
            [
              {
                "id": "s01",
                "title": "Сезон 1",
                "folder": [
                  {
                    "id": "s01e01",
                    "title": "Серия 1",
                    "folder": [
                      {"id": "v1", "title": "Дубляж (ТВ3)", "data": "DATA_DUB_S1E1"},
                      {"id": "v2", "title": "<img src=\"/flags/us.png\" alt=\"\"> English (Original)", "data": "DATA_ENG_S1E1"}
                    ]
                  }
                ]
              }
            ]
        """.trimIndent()
        val embedHtml = """<script>Cinemar({"vid":97804,"file":"${encodeCinemar(playlistJson)}"})</script>"""
        val loadJson = """
            {
              "file": "https://host.cinemap.cc/tvseries/abc/hls.m3u8",
              "duration": 2709,
              "subtitle": "[Русские]https://cinemar.cc/sub/ru.vtt,[English]https://cinemar.cc/sub/en.vtt"
            }
        """.trimIndent()

        val fetcher = FakeFetcher(
            "https://kinogo.film/index.php?do=search" to searchHtml,
            "https://kinogo.film/5844-mentalist.html" to movieHtml,
            "https://cinemar.cc/embed/97804/+token123" to embedHtml,
            "https://cinemar.cc/api/playlist/load" to loadJson,
        )
        val provider = KinogoProvider(fetcher)
        val query = SourceQuery(TitleRef(412344, MediaType.SERIES), "Менталист", "The Mentalist", 2008, EpisodeKey(1, 1))
        val option = provider.find(query)!!
        assertEquals(ProviderId.KINOGO, option.providerId)
        assertEquals("1080p", option.quality)
        assertEquals(listOf("Дубляж (ТВ3)", "English (Original)"), option.voices.map { it.name })
        assertEquals(listOf(EpisodeKey(1, 1)), option.seasons.single().episodes.map { it.key })
        assertNull(option.unavailableReason)

        val stream = provider.resolve(option, EpisodeKey(1, 1), option.voices[1].id)
        assertEquals(StreamFormat.HLS, stream.format)
        assertEquals("https://host.cinemap.cc/tvseries/abc/hls.m3u8", stream.url)
        assertEquals(EpisodeKey(1, 1), stream.episode)
        assertEquals(option.voices[1].id, stream.voiceId)
        assertEquals(2, stream.subtitles.size)
        assertEquals("ru", stream.subtitles[0].language)
        assertEquals("\"DATA_ENG_S1E1\"", fetcher.requests.last().body)
    }

    @Test
    fun `kinogo handles 1-level film playlist and ignores series cards for movie query`() = runTest {
        val searchHtml = """
            <html><body>
              <article class="shortStory">
                <h2><a href="https://kinogo.film/999-interstellar-series.html" title="Интерстеллар (2014)">Интерстеллар (1 сезон)</a></h2>
                <div class="lenta"><div class="cont">1 сезон</div></div>
              </article>
              <article class="shortStory">
                <h2><a href="https://kinogo.film/104-interstellar.html" title="Интерстеллар (2014)">Интерстеллар</a></h2>
              </article>
            </body></html>
        """.trimIndent()
        val playlistJson = """
            [
              {"id": "v1", "title": "Дубляж", "data": "DATA_FILM_DUB"},
              {"id": "v2", "title": "Сербин Юрий", "data": "DATA_FILM_SERBIN"}
            ]
        """.trimIndent()
        val fetcher = FakeFetcher(
            "https://kinogo.film/index.php?do=search" to searchHtml,
            "https://kinogo.film/104-interstellar.html" to """<iframe src="https://cinemar.cc/embed/59535/+tok"></iframe>""",
            "https://cinemar.cc/embed/59535/+tok" to """<script>Cinemar({"vid":59535,"file":"${encodeCinemar(playlistJson)}"})</script>""",
            "https://cinemar.cc/api/playlist/load" to """{"file":"https://host.cinemap.cc/movies/1/hls.m3u8"}""",
        )
        val provider = KinogoProvider(fetcher)
        val query = SourceQuery(TitleRef(258687, MediaType.MOVIE), "Интерстеллар", "Interstellar", 2014)
        val option = provider.find(query)!!
        assertEquals(2, option.voices.size)
        assertTrue(option.seasons.isEmpty())
        val stream = provider.resolve(option, null, null)
        assertEquals("https://host.cinemap.cc/movies/1/hls.m3u8", stream.url)
        assertNull(stream.episode)
    }

    @Test
    fun `veoveo resolves series by KP ID, deduplicates audio groups and sets audioTrackLabel`() = runTest {
        val iframeHtml = """
            <script>
            window.MOVIE_ID=2368;
            window.REQUEST_HEADERS={"DLE-API-TOKEN":"tok-123"};
            window.ENV_BASE_URL='https://player.shortener2.link/balancer-api/proxy/playlists';
            </script>
        """.trimIndent()
        val episodesJson = """
            [
              {
                "id": 100,
                "order": 1,
                "season": {"id": 1, "order": 1},
                "episodeVariants": [
                  {"id": 11, "duration": 2705, "filepath": "https://player.shortener2.link/content-router/r/1796617475/sig/ep1.m3u8"}
                ]
              },
              {
                "id": 101,
                "order": 2,
                "season": {"id": 1, "order": 1},
                "episodeVariants": [
                  {"id": 12, "duration": 2610, "filepath": "https://player.shortener2.link/content-router/r/1796617475/sig/ep2.m3u8"}
                ]
              }
            ]
        """.trimIndent()
        val masterM3u8 = """
            #EXTM3U
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="01. Дубляж. ТВ-3 (RUS)",DEFAULT=YES,URI="/a1.m3u8"
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="02. Многоголосый. Universal Russia (RUS)",DEFAULT=NO,URI="/a2.m3u8"
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio720",NAME="01. Дубляж. ТВ-3 (RUS)",DEFAULT=YES,URI="/a1_720.m3u8"
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio720",NAME="02. Многоголосый. Universal Russia (RUS)",DEFAULT=NO,URI="/a2_720.m3u8"
            #EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080,AUDIO="audio1080"
            /v1080.m3u8
        """.trimIndent()

        val fetcher = FakeFetcher(
            "https://player.shortener2.link/balancer-api/iframe?kp=412344*" to iframeHtml,
            "https://player.shortener2.link/balancer-api/proxy/playlists/catalog-api/episodes?content-id=2368" to episodesJson,
            "https://player.shortener2.link/content-router/r/1796617475/sig/ep1.m3u8" to masterM3u8,
        )
        val provider = VeoveoProvider(fetcher)
        val query = SourceQuery(TitleRef(412344, MediaType.SERIES), "Менталист", year = 2008, episode = EpisodeKey(1, 1))
        val option = provider.find(query)!!
        assertEquals(ProviderId.VEOVEO, option.providerId)
        assertEquals(listOf("Дубляж. ТВ-3 (RUS)", "Многоголосый. Universal Russia (RUS)"), option.voices.map { it.name })
        assertEquals(listOf(1, 2), option.seasons.single().episodes.map { it.key.episode })

        val stream = provider.resolve(option, EpisodeKey(1, 1), option.voices[1].id)
        assertEquals(StreamFormat.HLS, stream.format)
        assertEquals(EpisodeKey(1, 1), stream.episode)
        assertEquals(1, stream.audioTrackIndex)
        assertEquals("02. Многоголосый. Universal Russia (RUS)", stream.audioTrackLabel)
        assertEquals(1796617475_000L, stream.expiresAt)
    }

    @Test
    fun `veoveo resolves film with season 0 order 0 and returns null on 404`() = runTest {
        val fetcher = FakeFetcher(
            "https://player.shortener2.link/balancer-api/iframe?kp=258687*" to "<script>window.MOVIE_ID=21797;</script>",
            "https://player.shortener2.link/balancer-api/proxy/playlists/catalog-api/episodes?content-id=21797" to """
                [{"id": 1, "order": 0, "season": {"id": 1, "order": 0}, "episodeVariants": [{"duration": 10144, "filepath": "https://player.shortener2.link/content-router/r/1796617477/sig/film.m3u8"}]}]
            """.trimIndent(),
            "https://player.shortener2.link/content-router/r/1796617477/sig/film.m3u8" to "#EXTM3U\n",
        )
        val provider = VeoveoProvider(fetcher)
        val filmOpt = provider.find(SourceQuery(TitleRef(258687, MediaType.MOVIE), "Интерстеллар", year = 2014))
        assertNotNull(filmOpt)
        assertTrue(filmOpt!!.seasons.isEmpty())
        val stream = provider.resolve(filmOpt, null, null)
        assertNull(stream.episode)

        val missing = provider.find(SourceQuery(TitleRef(999999, MediaType.MOVIE), "Нет такого"))
        assertNull(missing)
    }

    @Test
    fun `rank order puts KinoGo and Veoveo ahead of Seasonvar for films and series`() {
        val seriesRank = ProviderId.rankOrder(isAnime = false, isFilm = false)
        assertTrue(seriesRank.indexOf(ProviderId.KINOGO) < seriesRank.indexOf(ProviderId.SEASONVAR))
        assertTrue(seriesRank.indexOf(ProviderId.VEOVEO) < seriesRank.indexOf(ProviderId.SEASONVAR))

        val filmRank = ProviderId.rankOrder(isAnime = false, isFilm = true)
        assertTrue(filmRank.indexOf(ProviderId.KINOGO) < filmRank.indexOf(ProviderId.SEASONVAR))
        assertTrue(filmRank.indexOf(ProviderId.VEOVEO) < filmRank.indexOf(ProviderId.SEASONVAR))

        val animeRank = ProviderId.rankOrder(isAnime = true, isFilm = false)
        assertEquals(ProviderId.ANILIBERTY, animeRank.first())
    }
}
