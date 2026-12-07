package app.seans.tv.sources.veoveo

import app.seans.tv.model.EpisodeInfo
import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.PlayableStream
import app.seans.tv.model.ProviderId
import app.seans.tv.model.SeansError
import app.seans.tv.model.SeasonInfo
import app.seans.tv.model.SourceKind
import app.seans.tv.model.SourceOption
import app.seans.tv.model.SourceQuery
import app.seans.tv.model.StreamFormat
import app.seans.tv.model.VoiceOption
import app.seans.tv.sources.internal.Fetcher
import app.seans.tv.sources.internal.NO_EPISODE
import app.seans.tv.sources.internal.Provider
import app.seans.tv.sources.internal.SourcesJson
import app.seans.tv.sources.internal.normalizeWords
import app.seans.tv.sources.internal.requireUsable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Veoveo (`player.shortener2.link`) looked up directly by Kinopoisk ID — films and series, up to
 * 1080p adaptive HLS with multi-track audio and no ads (ExoPlayer plays the HLS master directly,
 * bypassing the web widget's ad rotator). Never contacts the linkpp network.
 *
 * Flow:
 * 1. `GET https://player.shortener2.link/balancer-api/iframe?kp=<id>&token=<jwt>` → `window.MOVIE_ID`,
 *    `window.ENV_BASE_URL`, `DLE-API-TOKEN`;
 * 2. `GET <ENV_BASE_URL>/catalog-api/episodes?content-id=<movieId>` → seasons, episodes, durations
 *    and signed master HLS URLs (`episodeVariants[0].filepath`);
 * 3. Read the master `.m3u8` once per episode to expose its `#EXT-X-MEDIA:TYPE=AUDIO` tracks as
 *    [VoiceOption]s; [PlayableStream.audioTrackLabel] selects the matching rendition cleanly even
 *    when the manifest repeats track names across `audio1080`/`audio720`/`audio480` groups.
 */
internal class VeoveoProvider(
    private val fetcher: Fetcher,
    private val clock: () -> Long = System::currentTimeMillis,
) : Provider {
    override val id = ProviderId.VEOVEO

    override fun accepts(query: SourceQuery): Boolean = query.ref.kinopoiskId > 0

    override fun cacheKey(query: SourceQuery): String =
        "veoveo:kp${query.ref.kinopoiskId}:${query.episode?.storageKey() ?: "-"}"

    private class CachedCatalog(val catalog: VeoveoCatalog, val at: Long)

    private val catalogs = object : LinkedHashMap<Long, CachedCatalog>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Long, CachedCatalog>?) = size > CACHE_SIZE
    }

    private val masterVoices = object : LinkedHashMap<String, List<VeoveoVoice>>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<VeoveoVoice>>?) = size > CACHE_SIZE * 4
    }

    override suspend fun find(query: SourceQuery): SourceOption? {
        val kp = query.ref.kinopoiskId
        val catalog = loadCatalog(kp, fresh = false) ?: return null
        val handle = handleOf(kp)

        if (!catalog.isSeries) {
            val film = catalog.film ?: return null
            val voices = voicesFor(film.filepath)
            return SourceOption(
                providerId = id,
                kind = SourceKind.DIRECT,
                handle = handle,
                quality = "1080p",
                voices = voices.map { VoiceOption(it.id, it.displayName) },
                unavailableReason = if (query.episode != null || query.ref.mediaType == MediaType.SERIES) NO_EPISODE else null,
            )
        }

        if (query.ref.mediaType == MediaType.MOVIE) return null
        val seasons = catalog.episodes.groupBy { it.key.season }.toSortedMap().map { (season, eps) ->
            SeasonInfo(
                number = season,
                episodes = eps.sortedBy { it.key.episode }.map {
                    EpisodeInfo(key = it.key, durationSec = it.durationSec)
                },
            )
        }
        val wanted = query.episode
        val match = wanted?.let { key -> catalog.episodes.firstOrNull { it.key == key } }
        val sample = match ?: catalog.episodes.firstOrNull() ?: return null
        val voices = voicesFor(sample.filepath)
        return SourceOption(
            providerId = id,
            kind = SourceKind.DIRECT,
            handle = handle,
            quality = "1080p",
            voices = voices.map { VoiceOption(it.id, it.displayName) },
            seasons = seasons,
            unavailableReason = if (wanted != null && match == null) NO_EPISODE else null,
        )
    }

    override suspend fun resolve(
        option: SourceOption,
        episode: EpisodeKey?,
        voiceId: String?,
        fresh: Boolean,
    ): PlayableStream {
        val kp = kpOf(option.handle)
        val catalog = loadCatalog(kp, fresh = fresh)
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "Veoveo has no such title")

        val (matchedKey, item) = if (catalog.isSeries) {
            val chosen = if (episode == null) {
                catalog.episodes.firstOrNull()
            } else {
                catalog.episodes.firstOrNull { it.key == episode }
                    ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            } ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            chosen.key to chosen
        } else {
            if (episode != null) throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            null to (catalog.film ?: throw SeansError(SeansError.Code.NOT_FOUND, "Veoveo has no film stream"))
        }

        val voices = voicesFor(item.filepath)
        val chosenIdx = voiceId?.let { id -> voices.indexOfFirst { it.id == id } }?.takeIf { it >= 0 }
            ?: if (voices.isNotEmpty()) 0 else null
        val chosenVoice = chosenIdx?.let { voices[it] }

        return PlayableStream(
            url = item.filepath,
            format = StreamFormat.HLS,
            headers = STREAM_HEADERS,
            episode = matchedKey,
            providerId = id,
            voiceId = chosenVoice?.id,
            audioTrackIndex = chosenIdx,
            audioTrackLabel = chosenVoice?.rawName,
            expiresAt = parseExpiryMillis(item.filepath),
        )
    }

    private suspend fun loadCatalog(kp: Long, fresh: Boolean): VeoveoCatalog? {
        if (!fresh) synchronized(catalogs) {
            catalogs[kp]?.takeIf { clock() - it.at < CATALOG_TTL_MS }?.let { return it.catalog }
        }
        val iframeUrl = "$ORIGIN/balancer-api/iframe?kp=$kp&token=$DEFAULT_TOKEN"
        val iframeRes = fetcher.get(iframeUrl, IFRAME_HEADERS).requireUsable("Veoveo") ?: return null
        val info = parseIframe(iframeRes.body) ?: return null

        val apiUrl = "${info.envBaseUrl.trimEnd('/')}/catalog-api/episodes?content-id=${info.movieId}"
        val apiHeaders = mapOf(
            "DLE-API-TOKEN" to info.apiToken,
            "Referer" to "$ORIGIN/",
            "Accept" to "application/json",
        )
        val epsRes = fetcher.get(apiUrl, apiHeaders).requireUsable("Veoveo") ?: return null
        val rawEpisodes = runCatching { SourcesJson.decodeFromString<List<ApiEpisode>>(epsRes.body) }.getOrNull()
            ?: throw SeansError(SeansError.Code.PROVIDER_CHANGED, "Veoveo invalid episodes JSON")
        val catalog = buildCatalog(rawEpisodes) ?: return null
        synchronized(catalogs) { catalogs[kp] = CachedCatalog(catalog, clock()) }
        return catalog
    }

    private suspend fun voicesFor(masterUrl: String): List<VeoveoVoice> {
        synchronized(masterVoices) { masterVoices[masterUrl]?.let { return it } }
        val res = try {
            withTimeoutOrNull(MASTER_TIMEOUT_MS) { fetcher.get(masterUrl, STREAM_HEADERS) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return emptyList()
        val voices = if (res.ok) parseMasterAudioTracks(res.body) else emptyList()
        synchronized(masterVoices) { masterVoices[masterUrl] = voices }
        return voices
    }

    @Serializable
    internal data class ApiEpisode(
        val id: Long = 0,
        val order: Int = 0,
        val season: ApiSeason? = null,
        @SerialName("episodeVariants") val variants: List<ApiVariant> = emptyList(),
    )

    @Serializable
    internal data class ApiSeason(
        val id: Long = 0,
        val order: Int = 0,
    )

    @Serializable
    internal data class ApiVariant(
        val id: Long = 0,
        val duration: Int? = null,
        val filepath: String? = null,
    )

    internal data class IframeInfo(
        val movieId: Long,
        val envBaseUrl: String,
        val apiToken: String,
    )

    internal data class VeoveoItem(
        val key: EpisodeKey,
        val filepath: String,
        val durationSec: Int?,
    )

    internal data class VeoveoCatalog(
        val isSeries: Boolean,
        val film: VeoveoItem? = null,
        val episodes: List<VeoveoItem> = emptyList(),
    )

    internal data class VeoveoVoice(
        val id: String,
        val displayName: String,
        val rawName: String,
    )

    companion object {
        private const val ORIGIN = "https://player.shortener2.link"
        private const val DEFAULT_ENV_BASE_URL = "$ORIGIN/balancer-api/proxy/playlists"
        /** Public DLE embed token matching `KpBalancerParser.js`; never touches linkpp. */
        private const val DEFAULT_TOKEN =
            "eyJhbGciOiJIUzI1NiJ9.eyJ3ZWJTaXRlIjoiODI0IiwiaXNzIjoiYXBpLXdlYm1hc3RlciIsInN1YiI6IjE3MSIsImlhdCI6MTc3ODkxNjIxNSwianRpIjoiNzYxZDk1MjItYjQwZC00ZjZlLWIwNzEtZjJkYTBlNDQyYWEzIiwic2NvcGUiOiJETEUifQ.bI8NVdjVwtlEi2ATHb_tbskI4lB8eU0knEy95GlTrO4"
        private const val CATALOG_TTL_MS = 15 * 60 * 1000L
        private const val CACHE_SIZE = 8
        private const val MASTER_TIMEOUT_MS = 5_000L

        private val IFRAME_HEADERS = mapOf(
            "Referer" to "https://ex-fs.net/",
            "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        private val STREAM_HEADERS = mapOf(
            "Referer" to "$ORIGIN/",
        )

        private val MOVIE_ID_RE = Regex("""window\.MOVIE_ID\s*=\s*(\d+)""")
        private val ENV_BASE_RE = Regex("""window\.ENV_BASE_URL\s*=\s*['"]([^'"]+)['"]""")
        private val DLE_TOKEN_RE = Regex(""""DLE-API-TOKEN"\s*:\s*"([^"]+)"""")
        private val AUDIO_LINE_RE = Regex("""^#EXT-X-MEDIA:.*TYPE=AUDIO.*""", RegexOption.MULTILINE)
        private val NAME_ATTR_RE = Regex("""NAME="([^"]+)"""")
        private val LEADING_NUM_RE = Regex("""^\d+\.\s*""")
        private val EXPIRY_RE = Regex("""/content-router/r/(\d{10})/""")

        fun handleOf(kp: Long): String = "kp:$kp"

        fun kpOf(handle: String): Long =
            handle.removePrefix("kp:").toLongOrNull()?.takeIf { it > 0 }
                ?: throw SeansError(SeansError.Code.PROVIDER_CHANGED, "Bad Veoveo handle")

        internal fun parseIframe(html: String): IframeInfo? {
            val movieId = MOVIE_ID_RE.find(html)?.groupValues?.get(1)?.toLongOrNull() ?: return null
            val envBase = ENV_BASE_RE.find(html)?.groupValues?.get(1)?.takeIf { it.startsWith("https://") }
                ?: DEFAULT_ENV_BASE_URL
            val token = DLE_TOKEN_RE.find(html)?.groupValues?.get(1)?.takeIf { it.isNotBlank() }
                ?: DEFAULT_TOKEN
            return IframeInfo(movieId = movieId, envBaseUrl = envBase, apiToken = token)
        }

        internal fun buildCatalog(raw: List<ApiEpisode>): VeoveoCatalog? {
            if (raw.isEmpty()) return null
            val valid = raw.mapNotNull { ep ->
                val variant = ep.variants.firstOrNull { !it.filepath.isNullOrBlank() } ?: return@mapNotNull null
                val filepath = variant.filepath!!.trim()
                if (!filepath.startsWith("https://") && !filepath.startsWith("http://")) return@mapNotNull null
                val s = ep.season?.order ?: 0
                val e = ep.order
                VeoveoItem(
                    key = EpisodeKey(s.coerceAtLeast(1), e.coerceAtLeast(1)),
                    filepath = filepath,
                    durationSec = variant.duration?.takeIf { it > 0 },
                ) to (s <= 0 && e <= 0)
            }
            if (valid.isEmpty()) return null

            val isFilm = valid.size == 1 && valid.first().second
            if (isFilm) {
                return VeoveoCatalog(isSeries = false, film = valid.first().first)
            }
            val episodes = valid.map { it.first }
                .distinctBy { it.key }
                .sortedWith(compareBy<VeoveoItem> { it.key.season }.thenBy { it.key.episode })
            return VeoveoCatalog(isSeries = true, episodes = episodes)
        }

        internal fun parseMasterAudioTracks(m3u8: String): List<VeoveoVoice> {
            val seenNames = LinkedHashSet<String>()
            val result = mutableListOf<VeoveoVoice>()
            val seenIds = HashMap<String, Int>()
            for (match in AUDIO_LINE_RE.findAll(m3u8)) {
                val rawName = NAME_ATTR_RE.find(match.value)?.groupValues?.get(1)?.trim().orEmpty()
                if (rawName.isEmpty() || !seenNames.add(rawName)) continue
                val display = rawName.replace(LEADING_NUM_RE, "").trim().ifEmpty { rawName }
                val baseId = normalizeWords(display).ifEmpty { "track${result.size + 1}" }
                val count = seenIds.merge(baseId, 1, Int::plus)!!
                val id = if (count == 1) baseId else "$baseId#$count"
                result += VeoveoVoice(id = id, displayName = display, rawName = rawName)
            }
            return result
        }

        internal fun parseExpiryMillis(url: String): Long? =
            EXPIRY_RE.find(url)?.groupValues?.get(1)?.toLongOrNull()?.times(1000L)
    }
}
