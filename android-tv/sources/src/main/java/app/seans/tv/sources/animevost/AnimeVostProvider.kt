package app.seans.tv.sources.animevost

import app.seans.tv.model.EpisodeInfo
import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.PlayableStream
import app.seans.tv.model.ProviderId
import app.seans.tv.model.QualityOption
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
import kotlin.math.abs
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Port of `AnimeVostParser.js`: public AnimeVost API v1 (`https://api.animevost.org/v1`)
 * returning direct 720p / 480p HTTPS MP4 streams (`*.animetop.info`).
 */
internal class AnimeVostProvider(
    private val fetcher: Fetcher,
    private val baseUrl: String = BASE_URL,
    private val clock: () -> Long = System::currentTimeMillis,
) : Provider {
    override val id = ProviderId.ANIMEVOST

    override fun accepts(query: SourceQuery): Boolean = query.isAnime && query.title.isNotBlank()

    override fun cacheKey(query: SourceQuery): String =
        "kp${query.ref.kinopoiskId}:${query.ref.mediaType}:s${query.episode?.season ?: "-"}"

    @Serializable
    internal data class Handle(
        val animeId: Long,
        val season: Int? = null,
        val isMovie: Boolean = false,
    )

    internal data class Mp4Variant(val height: Int, val url: String)
    internal data class AvEpisode(val number: Int, val streams: List<Mp4Variant>, val isMovie: Boolean)

    private class CachedPlaylist(val episodes: List<AvEpisode>, val at: Long)

    private val playlistCache = object : LinkedHashMap<Long, CachedPlaylist>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Long, CachedPlaylist>?) = size > CACHE_SIZE
    }

    override suspend fun find(query: SourceQuery): SourceOption? {
        val season = query.episode?.season ?: 1
        if (season < 1) return null
        val isMovie = query.ref.mediaType == MediaType.MOVIE && query.episode == null
        val variants = AniLibertyProvider.buildTitleVariants(query.title, query.originalTitle)
        if (variants.isEmpty()) return null

        var animeId: Long? = null
        for (q in variants) {
            val response = fetcher.postForm("$baseUrl/search", listOf("name" to q), JSON_HEADERS)
                .requireUsable("AnimeVost search") ?: continue
            val items = parseSearchItems(response.body)
            if (items.isEmpty()) continue
            val match = pickBestRelease(items, variants, query.year, isMovie, season)
            if (match != null) {
                animeId = match.id
                break
            }
        }
        val targetId = animeId ?: return null
        val episodes = fetchPlaylist(targetId) ?: return null
        if (episodes.isEmpty()) return null

        val bestQuality = episodes.first().streams.firstOrNull()?.height?.let { "${it}p" }
        val voices = listOf(VoiceOption("animevost", "AnimeVost"))
        val filmLike = isMovie || episodes.first().isMovie
        if (filmLike) {
            val handle = SourcesJson.encodeToString(Handle.serializer(), Handle(targetId, season = null, isMovie = true))
            return SourceOption(
                providerId = id,
                kind = SourceKind.DIRECT,
                handle = handle,
                quality = bestQuality,
                voices = voices,
                unavailableReason = if (query.episode != null) NO_EPISODE else null,
            )
        }

        val handle = SourcesJson.encodeToString(Handle.serializer(), Handle(targetId, season = season, isMovie = false))
        val wanted = query.episode
        val hasEp = wanted == null || episodes.any { it.number == wanted.episode }
        return SourceOption(
            providerId = id,
            kind = SourceKind.DIRECT,
            handle = handle,
            quality = bestQuality,
            voices = voices,
            seasons = listOf(SeasonInfo(season, episodes.map { EpisodeInfo(EpisodeKey(season, it.number)) })),
            unavailableReason = if (!hasEp) NO_EPISODE else null,
        )
    }

    override suspend fun resolve(option: SourceOption, episode: EpisodeKey?, voiceId: String?, fresh: Boolean): PlayableStream {
        val handle = runCatching { SourcesJson.decodeFromString(Handle.serializer(), option.handle) }
            .getOrElse { throw SeansError(SeansError.Code.PROVIDER_CHANGED, "Bad AnimeVost handle") }
        val episodes = fetchPlaylist(handle.animeId, fresh)
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "AnimeVost playlist not found")
        if (episodes.isEmpty()) throw SeansError(SeansError.Code.NOT_FOUND, "No AnimeVost stream")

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

        val primary = target.streams.firstOrNull()
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "AnimeVost episode has no MP4 stream")
        return PlayableStream(
            url = primary.url,
            format = StreamFormat.MP4,
            headers = mapOf("User-Agent" to SeansHttp.USER_AGENT),
            episode = key,
            providerId = id,
            voiceId = "animevost",
            alternatives = target.streams.map { QualityOption(it.height, "${it.height}p") to it.url },
        )
    }

    private suspend fun fetchPlaylist(animeId: Long, fresh: Boolean = false): List<AvEpisode>? {
        if (!fresh) synchronized(playlistCache) {
            playlistCache[animeId]?.takeIf { clock() - it.at < CACHE_TTL_MS }?.let { return it.episodes }
        }
        val response = fetcher.postForm("$baseUrl/playlist", listOf("id" to animeId.toString()), JSON_HEADERS)
            .requireUsable("AnimeVost playlist") ?: return null
        val parsed = parsePlaylist(response.body)
        if (parsed.isNotEmpty()) {
            synchronized(playlistCache) { playlistCache[animeId] = CachedPlaylist(parsed, clock()) }
        }
        return parsed
    }

    internal data class SearchRelease(
        val id: Long,
        val title: String,
        val typeText: String,
        val year: Int?,
    )

    companion object {
        const val BASE_URL = "https://api.animevost.org/v1"
        private const val CACHE_TTL_MS = 10 * 60 * 1000L
        private const val CACHE_SIZE = 8
        private val JSON_HEADERS = mapOf("Accept" to "application/json")

        fun cleanTitle(raw: String?): String = (raw ?: "")
            .replace(Regex("""\s*\[[^\]]*]\s*"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()

        fun normalizeStreamUrl(raw: String?): String? {
            val text = raw?.trim().orEmpty()
            if (text.isEmpty()) return null
            val upgraded = text.replace(Regex("^http://", RegexOption.IGNORE_CASE), "https://")
            val url = upgraded.toHttpUrlOrNull() ?: return null
            if (url.scheme != "https") return null
            val host = url.host.lowercase()
            return if (host == "animetop.info" || host.endsWith(".animetop.info")) url.toString() else null
        }

        internal fun parseSearchItems(body: String): List<SearchRelease> {
            val root = runCatching { SourcesJson.parseToJsonElement(body).jsonObject }.getOrNull() ?: return emptyList()
            val items = root["data"] as? JsonArray ?: return emptyList()
            return items.mapNotNull { elem ->
                val obj = elem as? JsonObject ?: return@mapNotNull null
                val id = obj.long("id")?.takeIf { it > 0 } ?: return@mapNotNull null
                val title = obj.str("title")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                SearchRelease(id, title, obj.str("type").orEmpty(), obj.int("year"))
            }
        }

        internal fun pickBestRelease(
            items: List<SearchRelease>,
            queries: List<String>,
            year: Int?,
            isMovie: Boolean,
            seasonNumber: Int,
        ): SearchRelease? {
            val normalizedQueries = queries.map { AniLibertyProvider.normalizeTitle(cleanTitle(it)) }.filter { it.isNotEmpty() }
            var best: SearchRelease? = null
            var bestScore = -1

            for (item in items) {
                val itemIsMovie = Regex("фильм|movie|полнометраж", RegexOption.IGNORE_CASE).containsMatchIn(item.typeText)
                if (isMovie && !itemIsMovie) continue
                if (!isMovie && itemIsMovie) continue

                val parts = cleanTitle(item.title)
                    .split(Regex("""\s*/\s*"""))
                    .map { AniLibertyProvider.normalizeTitle(it) }
                    .filter { it.isNotEmpty() }
                if (parts.isEmpty()) continue

                var titleScore = 0
                for (q in normalizedQueries) {
                    for (name in parts) {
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
                    if (parts.any { marker.containsMatchIn(it) }) score += 25
                } else if (Regex("""(?:^|\s)(?:2|3|4|season\s*[2-9]|[2-9]\s*сезон)(?:$|\s)""", RegexOption.IGNORE_CASE).containsMatchIn(parts[0])) {
                    score -= 15
                }

                if (score > bestScore) {
                    bestScore = score
                    best = item
                }
            }
            return if (bestScore >= 50) best else null
        }

        internal fun parsePlaylist(body: String): List<AvEpisode> {
            val array = runCatching { SourcesJson.parseToJsonElement(body).jsonArray }.getOrNull() ?: return emptyList()
            if (array.isEmpty()) return emptyList()
            val firstName = ((array.firstOrNull() as? JsonObject)?.str("name")).orEmpty()
            val isMovie = array.size == 1 && !Regex("""\d+\s*сери""", RegexOption.IGNORE_CASE).containsMatchIn(firstName)

            return array.mapIndexedNotNull { index, elem ->
                val obj = elem as? JsonObject ?: return@mapIndexedNotNull null
                val seen = HashSet<String>()
                val streams = listOf(720 to obj.str("hd"), 480 to obj.str("std")).mapNotNull { (h, raw) ->
                    val url = normalizeStreamUrl(raw) ?: return@mapNotNull null
                    if (seen.add(url)) Mp4Variant(h, url) else null
                }
                if (streams.isEmpty()) return@mapIndexedNotNull null
                val number = Regex("""(\d+)""").find(obj.str("name").orEmpty())?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it > 0 }
                    ?: (index + 1)
                AvEpisode(number, streams, isMovie)
            }.sortedBy { it.number }
        }

        private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
        private fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.let { it.intOrNull ?: it.contentOrNull?.toIntOrNull() }
        private fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.let { it.longOrNull ?: it.contentOrNull?.toLongOrNull() }
    }
}
