package app.seans.tv.sources.dreamcast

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
import app.seans.tv.network.SeansHttp
import app.seans.tv.sources.aniliberty.AniLibertyProvider
import app.seans.tv.sources.internal.Fetcher
import app.seans.tv.sources.internal.NO_EPISODE
import app.seans.tv.sources.internal.Provider
import app.seans.tv.sources.internal.SourcesJson
import app.seans.tv.sources.internal.requireUsable
import java.util.Base64
import kotlin.math.abs
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Port of `DreamCastParser.js`: direct 1080p/720p adaptive HLS anime parser for `dreamerscast.com`.
 *
 * Searches via `POST https://dreamerscast.com/` (form XHR), decodes the PlayerJS `#2...` playlist
 * on the release page and returns adaptive HLS (`*.dreamerscast.com`).
 */
internal class DreamCastProvider(
    private val fetcher: Fetcher,
    private val baseUrl: String = BASE_URL,
    private val clock: () -> Long = System::currentTimeMillis,
) : Provider {
    override val id = ProviderId.DREAMCAST

    override fun accepts(query: SourceQuery): Boolean = query.isAnime && query.title.isNotBlank()

    override fun cacheKey(query: SourceQuery): String =
        "kp${query.ref.kinopoiskId}:${query.ref.mediaType}:s${query.episode?.season ?: "-"}"

    @Serializable
    internal data class Handle(
        val pageUrl: String,
        val season: Int? = null,
        val isMovie: Boolean = false,
    )

    internal data class DcEpisode(val number: Int, val url: String, val isMovie: Boolean)

    private class CachedEpisodes(val episodes: List<DcEpisode>, val at: Long)

    private val pageCache = object : LinkedHashMap<String, CachedEpisodes>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedEpisodes>?) = size > CACHE_SIZE
    }

    override suspend fun find(query: SourceQuery): SourceOption? {
        val season = query.episode?.season ?: 1
        if (season < 1) return null
        val isMovie = query.ref.mediaType == MediaType.MOVIE && query.episode == null
        val variants = AniLibertyProvider.buildTitleVariants(query.title, query.originalTitle)
        if (variants.isEmpty()) return null

        var pageUrl: String? = null
        for (q in variants) {
            val response = fetcher.postForm(
                "$baseUrl/",
                listOf("search" to q, "pageNumber" to "1", "pageSize" to "16"),
                XHR_HEADERS,
            ).requireUsable("Dream Cast search") ?: continue
            val items = parseSearchItems(response.body)
            if (items.isEmpty()) continue
            val best = pickBestRelease(items, variants, query.year, isMovie, season)
            if (best != null) {
                pageUrl = if (best.url.startsWith("http")) best.url else "$baseUrl${if (best.url.startsWith("/")) "" else "/"}${best.url}"
                break
            }
        }
        val targetUrl = pageUrl?.takeIf(::isReleasePageUrl) ?: return null
        val episodes = fetchEpisodes(targetUrl) ?: return null
        if (episodes.isEmpty()) return null

        val voices = listOf(VoiceOption("dreamcast", "Dream Cast"))
        val filmLike = isMovie || episodes.first().isMovie
        if (filmLike) {
            val handle = SourcesJson.encodeToString(Handle.serializer(), Handle(targetUrl, season = null, isMovie = true))
            return SourceOption(
                providerId = id,
                kind = SourceKind.DIRECT,
                handle = handle,
                quality = "1080p",
                voices = voices,
                unavailableReason = if (query.episode != null) NO_EPISODE else null,
            )
        }

        val handle = SourcesJson.encodeToString(Handle.serializer(), Handle(targetUrl, season = season, isMovie = false))
        val wanted = query.episode
        val hasEp = wanted == null || episodes.any { it.number == wanted.episode }
        return SourceOption(
            providerId = id,
            kind = SourceKind.DIRECT,
            handle = handle,
            quality = "1080p",
            voices = voices,
            seasons = listOf(SeasonInfo(season, episodes.map { EpisodeInfo(EpisodeKey(season, it.number)) })),
            unavailableReason = if (!hasEp) NO_EPISODE else null,
        )
    }

    override suspend fun resolve(option: SourceOption, episode: EpisodeKey?, voiceId: String?, fresh: Boolean): PlayableStream {
        val handle = runCatching { SourcesJson.decodeFromString(Handle.serializer(), option.handle) }
            .getOrElse { throw SeansError(SeansError.Code.PROVIDER_CHANGED, "Bad Dream Cast handle") }
        val episodes = fetchEpisodes(handle.pageUrl, fresh)
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "Dream Cast release not found")
        if (episodes.isEmpty()) throw SeansError(SeansError.Code.NOT_FOUND, "No Dream Cast stream")

        val (key, target) = if (handle.isMovie || episodes.first().isMovie) {
            if (episode != null) throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            null to episodes.first()
        } else {
            val epNum = episode?.episode ?: episodes.first().number
            if (episode != null && handle.season != null && episode.season != handle.season) {
                throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            }
            val found = episodes.firstOrNull { it.number == epNum }
                ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            EpisodeKey(handle.season ?: 1, found.number) to found
        }

        return PlayableStream(
            url = target.url,
            format = StreamFormat.HLS,
            headers = mapOf("User-Agent" to SeansHttp.USER_AGENT),
            episode = key,
            providerId = id,
            voiceId = "dreamcast",
        )
    }

    private suspend fun fetchEpisodes(pageUrl: String, fresh: Boolean = false): List<DcEpisode>? {
        if (!fresh) synchronized(pageCache) {
            pageCache[pageUrl]?.takeIf { clock() - it.at < CACHE_TTL_MS }?.let { return it.episodes }
        }
        val response = fetcher.get(pageUrl, HTML_HEADERS).requireUsable("Dream Cast page") ?: return null
        val parsed = parseReleaseEpisodes(response.body)
        if (parsed.isNotEmpty()) {
            synchronized(pageCache) { pageCache[pageUrl] = CachedEpisodes(parsed, clock()) }
        }
        return parsed
    }

    internal data class SearchRelease(
        val url: String,
        val typeValue: String,
        val names: List<String>,
        val year: Int?,
    )

    companion object {
        const val BASE_URL = "https://dreamerscast.com"
        private const val CACHE_TTL_MS = 10 * 60 * 1000L
        private const val CACHE_SIZE = 8
        private val XHR_HEADERS = mapOf(
            "X-Requested-With" to "XMLHttpRequest",
            "Accept" to "application/json, text/plain, */*",
        )
        private val HTML_HEADERS = mapOf("Accept" to "text/html,application/xhtml+xml,*/*;q=0.8")

        fun isReleasePageUrl(value: String): Boolean {
            val url = value.trim().toHttpUrlOrNull() ?: return false
            val host = url.host.lowercase()
            return url.scheme == "https" && (host == "dreamerscast.com" || host.endsWith(".dreamerscast.com"))
        }

        fun isApprovedHlsUrl(value: String?): Boolean {
            val raw = value?.trim().orEmpty()
            if (raw.isEmpty()) return false
            val url = raw.toHttpUrlOrNull() ?: return false
            if (url.scheme != "https" || !url.encodedPath.endsWith(".m3u8", ignoreCase = true)) return false
            val host = url.host.lowercase()
            return host == "dreamerscast.com" || host.endsWith(".dreamerscast.com")
        }

        internal fun parseSearchItems(body: String): List<SearchRelease> {
            val root = runCatching { SourcesJson.parseToJsonElement(body).jsonObject }.getOrNull() ?: return emptyList()
            val releases = root["releases"] as? JsonArray ?: return emptyList()
            return releases.mapNotNull { elem ->
                val obj = elem as? JsonObject ?: return@mapNotNull null
                val url = obj.str("url")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val names = listOfNotNull(obj.str("russian"), obj.str("original")).filter { it.isNotBlank() }
                if (names.isEmpty()) return@mapNotNull null
                SearchRelease(url, (obj.str("type") ?: "").uppercase(), names, obj.int("dateissue"))
            }
        }

        internal fun pickBestRelease(
            items: List<SearchRelease>,
            queries: List<String>,
            year: Int?,
            isMovie: Boolean,
            seasonNumber: Int,
        ): SearchRelease? {
            val normalizedQueries = queries.map(AniLibertyProvider::normalizeTitle).filter { it.isNotEmpty() }
            var best: SearchRelease? = null
            var bestScore = -1

            for (item in items) {
                val itemIsMovie = item.typeValue == "MOVIE" || item.typeValue.contains("ФИЛЬМ", ignoreCase = true)
                if (isMovie && !itemIsMovie) continue
                if (!isMovie && itemIsMovie) continue

                val names = item.names.map(AniLibertyProvider::normalizeTitle).filter { it.isNotEmpty() }
                if (names.isEmpty()) continue

                var titleScore = 0
                for (q in normalizedQueries) {
                    for (name in names) {
                        titleScore = when {
                            name == q -> maxOf(titleScore, 100)
                            name.startsWith("$q ") || q.startsWith("$name ") -> maxOf(titleScore, 75)
                            q.length >= 5 && name.contains(q) -> maxOf(titleScore, 50)
                            else -> titleScore
                        }
                    }
                }
                if (titleScore == 0) continue

                var score = titleScore
                if (year != null && item.year != null) {
                    val diff = abs(item.year - year)
                    when {
                        diff == 0 -> score += 30
                        diff == 1 -> score += 15
                        seasonNumber <= 1 && diff > 2 -> score -= 40
                    }
                }
                if (seasonNumber > 1) {
                    val marker = Regex("""(?:^|\s)(?:$seasonNumber|season\s*$seasonNumber|$seasonNumber\s*сезон)(?:$|\s)""", RegexOption.IGNORE_CASE)
                    if (names.any { marker.containsMatchIn(it) }) score += 25
                } else if (Regex("""(?:^|\s)(?:2|3|4|season\s*[2-9]|[2-9]\s*сезон)(?:$|\s)""", RegexOption.IGNORE_CASE).containsMatchIn(names[0])) {
                    score -= 15
                }

                if (score > bestScore) {
                    bestScore = score
                    best = item
                }
            }
            return if (bestScore >= 50) best else null
        }

        internal fun decodePlayerJsPayload(encoded: String): JsonObject? {
            val raw = encoded.trim()
            if (!raw.startsWith("#2")) return null
            val b64 = raw.drop(2).replace(Regex("""//[A-Za-z0-9+/]+={1,2}"""), "")
            val padded = b64 + "=".repeat((4 - b64.length % 4) % 4)
            return runCatching {
                val utf8 = String(Base64.getDecoder().decode(padded), Charsets.UTF_8)
                SourcesJson.parseToJsonElement(utf8).jsonObject
            }.getOrNull()
        }

        internal fun parseReleaseEpisodes(html: String): List<DcEpisode> {
            val match = Regex("""new\s+Playerjs\(\s*["'](#2[^"']+)["']\s*\)""").find(html) ?: return emptyList()
            val config = decodePlayerJsPayload(match.groupValues[1]) ?: return emptyList()
            val list = config["file"] as? JsonArray ?: return emptyList()
            if (list.isEmpty()) return emptyList()

            val firstTitle = ((list.firstOrNull() as? JsonObject)?.str("title")).orEmpty()
            val isMovie = list.size == 1 && !Regex("""\d+\s*сери|серия\s*\d+""", RegexOption.IGNORE_CASE).containsMatchIn(firstTitle)
            return list.mapIndexedNotNull { index, elem ->
                val obj = elem as? JsonObject ?: return@mapIndexedNotNull null
                val candidates = obj.str("file").orEmpty().split(Regex("""\s+or\s+""", RegexOption.IGNORE_CASE)).map { it.trim() }
                val hlsUrl = candidates.firstOrNull(::isApprovedHlsUrl) ?: return@mapIndexedNotNull null
                val epNum = Regex("""(\d+)""").find(obj.str("title").orEmpty())?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it > 0 }
                    ?: (index + 1)
                DcEpisode(epNum, hlsUrl, isMovie)
            }.sortedBy { it.number }
        }

        private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
        private fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.let { it.intOrNull ?: it.contentOrNull?.toIntOrNull() }
    }
}
