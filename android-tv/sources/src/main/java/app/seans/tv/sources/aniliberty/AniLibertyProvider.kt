package app.seans.tv.sources.aniliberty

import app.seans.tv.model.EpisodeInfo
import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.PlayableStream
import app.seans.tv.model.ProviderId
import app.seans.tv.model.QualityOption
import app.seans.tv.model.SeansError
import app.seans.tv.model.SeasonInfo
import app.seans.tv.model.SkipSegment
import app.seans.tv.model.SkipSegments
import app.seans.tv.model.SourceKind
import app.seans.tv.model.SourceOption
import app.seans.tv.model.SourceQuery
import app.seans.tv.model.StreamFormat
import app.seans.tv.model.VoiceOption
import app.seans.tv.network.SeansHttp
import app.seans.tv.sources.internal.Fetcher
import app.seans.tv.sources.internal.NO_EPISODE
import app.seans.tv.sources.internal.Provider
import app.seans.tv.sources.internal.SourcesJson
import app.seans.tv.sources.internal.requireUsable
import java.net.URLEncoder
import kotlin.math.abs
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Port of `AniLibertyParser.js`: official AniLiberty API v1 (`https://api.anilibria.app/api/v1`),
 * no auth, no Cloudflare. Direct 1080p / 720p / 480p HLS streams (`*.libria.fun`) with franchise
 * season resolution and per-episode opening/ending skip timings.
 */
internal class AniLibertyProvider(
    private val fetcher: Fetcher,
    private val baseUrl: String = BASE_URL,
    private val clock: () -> Long = System::currentTimeMillis,
) : Provider {
    override val id = ProviderId.ANILIBERTY

    override fun accepts(query: SourceQuery): Boolean = query.isAnime && query.title.isNotBlank()

    override fun cacheKey(query: SourceQuery): String =
        "kp${query.ref.kinopoiskId}:${query.ref.mediaType}:s${query.episode?.season ?: "-"}"

    @Serializable
    internal data class Handle(
        val releaseId: Long,
        val season: Int? = null,
        val isMovie: Boolean = false,
    )

    internal data class StreamVariant(val height: Int, val url: String)

    internal data class ParsedEpisode(
        val number: Int,
        val durationSec: Int?,
        val streams: List<StreamVariant>,
        val skipSegments: SkipSegments?,
    )

    internal data class ParsedRelease(
        val id: Long,
        val isMovie: Boolean,
        val episodes: List<ParsedEpisode>,
    )

    private class CachedRelease(val release: ParsedRelease, val at: Long)

    private val releaseCache = object : LinkedHashMap<Long, CachedRelease>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Long, CachedRelease>?) = size > CACHE_SIZE
    }

    override suspend fun find(query: SourceQuery): SourceOption? {
        val season = query.episode?.season ?: 1
        if (season < 1) return null
        val isMovie = query.ref.mediaType == MediaType.MOVIE && query.episode == null
        val variants = buildTitleVariants(query.title, query.originalTitle)
        if (variants.isEmpty()) return null

        var best: SearchRelease? = null
        for (q in variants) {
            val encoded = URLEncoder.encode(q, "UTF-8").replace("+", "%20")
            val response = fetcher.get("$baseUrl/app/search/releases?query=$encoded", JSON_HEADERS)
                .requireUsable("AniLiberty search") ?: continue
            val items = parseSearchItems(response.body)
            if (items.isEmpty()) continue
            val candidate = pickBestRelease(items, variants, query.year, isMovie, season)
            if (candidate != null) {
                best = candidate
                break
            }
        }
        val matched = best ?: return null

        var targetId = matched.id
        if (!isMovie && season > 1) {
            val franchiseId = resolveFranchiseSeason(matched.id, season)
            if (franchiseId != null) targetId = franchiseId
        }

        val release = fetchRelease(targetId) ?: return null
        if (release.episodes.isEmpty()) return null
        val bestQuality = release.episodes.first().streams.firstOrNull()?.height?.let { "${it}p" }
        val voices = listOf(VoiceOption("aniliberty", "AniLiberty"))

        if (release.isMovie || isMovie) {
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
        val episodes = release.episodes.map { EpisodeInfo(EpisodeKey(season, it.number), durationSec = it.durationSec) }
        val wanted = query.episode
        val hasEpisode = wanted == null || release.episodes.any { it.number == wanted.episode }
        return SourceOption(
            providerId = id,
            kind = SourceKind.DIRECT,
            handle = handle,
            quality = bestQuality,
            voices = voices,
            seasons = listOf(SeasonInfo(season, episodes)),
            unavailableReason = if (!hasEpisode) NO_EPISODE else null,
        )
    }

    override suspend fun resolve(option: SourceOption, episode: EpisodeKey?, voiceId: String?, fresh: Boolean): PlayableStream {
        val handle = runCatching { SourcesJson.decodeFromString(Handle.serializer(), option.handle) }
            .getOrElse { throw SeansError(SeansError.Code.PROVIDER_CHANGED, "Bad AniLiberty handle") }
        val release = fetchRelease(handle.releaseId, fresh)
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "AniLiberty release not found")

        val (key, target) = if (handle.isMovie || release.isMovie) {
            if (episode != null) throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            null to (release.episodes.firstOrNull() ?: throw SeansError(SeansError.Code.NOT_FOUND, "No AniLiberty stream"))
        } else {
            val epNum = episode?.episode ?: release.episodes.firstOrNull()?.number
                ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            if (episode != null && handle.season != null && episode.season != handle.season) {
                throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            }
            val found = release.episodes.firstOrNull { it.number == epNum }
                ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            EpisodeKey(handle.season ?: 1, found.number) to found
        }

        val primary = target.streams.firstOrNull()
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "AniLiberty episode has no HLS stream")
        return PlayableStream(
            url = primary.url,
            format = StreamFormat.HLS,
            headers = mapOf("User-Agent" to SeansHttp.USER_AGENT),
            episode = key,
            providerId = id,
            voiceId = "aniliberty",
            alternatives = target.streams.map { QualityOption(it.height, "${it.height}p") to it.url },
            skipSegments = target.skipSegments,
        )
    }

    private suspend fun fetchRelease(releaseId: Long, fresh: Boolean = false): ParsedRelease? {
        if (!fresh) synchronized(releaseCache) {
            releaseCache[releaseId]?.takeIf { clock() - it.at < CACHE_TTL_MS }?.let { return it.release }
        }
        val response = fetcher.get("$baseUrl/anime/releases/$releaseId", JSON_HEADERS)
            .requireUsable("AniLiberty release") ?: return null
        val parsed = parseRelease(response.body, releaseId) ?: return null
        if (parsed.episodes.isNotEmpty()) {
            synchronized(releaseCache) { releaseCache[releaseId] = CachedRelease(parsed, clock()) }
        }
        return parsed
    }

    private suspend fun resolveFranchiseSeason(releaseId: Long, seasonNumber: Int): Long? {
        val response = runCatching {
            fetcher.get("$baseUrl/anime/franchises/release/$releaseId", JSON_HEADERS)
        }.getOrNull()?.takeIf { it.ok } ?: return null
        return parseFranchiseSeasonId(response.body, seasonNumber)
    }

    internal data class SearchRelease(
        val id: Long,
        val typeValue: String,
        val names: List<String>,
        val year: Int?,
    )

    companion object {
        const val BASE_URL = "https://api.anilibria.app/api/v1"
        private const val CACHE_TTL_MS = 10 * 60 * 1000L
        private const val CACHE_SIZE = 8
        private val JSON_HEADERS = mapOf("Accept" to "application/json")

        fun normalizeTitle(value: String?): String = (value ?: "")
            .lowercase()
            .replace('ё', 'е')
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()

        fun buildTitleVariants(title: String?, originalTitle: String?): List<String> {
            val seen = HashSet<String>()
            val out = mutableListOf<String>()
            fun add(raw: String?) {
                val cleaned = raw?.trim().orEmpty()
                if (cleaned.isEmpty()) return
                if (seen.add(cleaned.lowercase())) out += cleaned
            }
            for (raw in listOf(title, originalTitle)) {
                if (raw.isNullOrBlank()) continue
                add(raw)
                raw.split(Regex("\\s*[:/]\\s*")).forEach { part ->
                    if (part.trim().length >= 3) add(part)
                }
            }
            return out
        }

        internal fun parseSearchItems(body: String): List<SearchRelease> {
            val root = runCatching { SourcesJson.parseToJsonElement(body) }.getOrNull() ?: return emptyList()
            val array = (root as? JsonArray) ?: ((root as? JsonObject)?.get("data") as? JsonArray) ?: return emptyList()
            return array.mapNotNull { elem ->
                val obj = elem as? JsonObject ?: return@mapNotNull null
                val id = obj.long("id")?.takeIf { it > 0 } ?: return@mapNotNull null
                val typeValue = ((obj["type"] as? JsonObject)?.str("value") ?: "").uppercase()
                val nameObj = obj["name"] as? JsonObject
                val names = listOfNotNull(
                    nameObj?.str("main"),
                    nameObj?.str("english"),
                    nameObj?.str("alternative"),
                ).filter { it.isNotBlank() }
                if (names.isEmpty()) return@mapNotNull null
                SearchRelease(id, typeValue, names, obj.int("year"))
            }
        }

        internal fun pickBestRelease(
            items: List<SearchRelease>,
            queries: List<String>,
            year: Int?,
            isMovie: Boolean,
            seasonNumber: Int,
        ): SearchRelease? {
            val normalizedQueries = queries.map(::normalizeTitle).filter { it.isNotEmpty() }
            var best: SearchRelease? = null
            var bestScore = -1

            for (item in items) {
                val itemIsMovie = item.typeValue == "MOVIE"
                if (isMovie && !itemIsMovie) continue
                if (!isMovie && itemIsMovie) continue

                val names = item.names.map(::normalizeTitle).filter { it.isNotEmpty() }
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

        internal fun parseFranchiseSeasonId(body: String, seasonNumber: Int): Long? {
            val array = runCatching { SourcesJson.parseToJsonElement(body).jsonArray }.getOrNull() ?: return null
            val first = array.firstOrNull() as? JsonObject ?: return null
            val releases = first["franchise_releases"] as? JsonArray ?: return null
            val tvReleases = releases.mapNotNull { entry ->
                val obj = entry as? JsonObject ?: return@mapNotNull null
                val rel = obj["release"] as? JsonObject ?: return@mapNotNull null
                val type = ((rel["type"] as? JsonObject)?.str("value") ?: "").uppercase()
                if (type == "MOVIE" || type == "SPECIAL") return@mapNotNull null
                val id = rel.long("id")?.takeIf { it > 0 } ?: return@mapNotNull null
                val order = obj.int("sort_order") ?: Int.MAX_VALUE
                order to id
            }.sortedBy { it.first }
            return tvReleases.getOrNull(seasonNumber - 1)?.second
        }

        fun isApprovedHlsUrl(value: String?): Boolean {
            val raw = value?.trim().orEmpty()
            if (raw.isEmpty()) return false
            val url = raw.toHttpUrlOrNull() ?: return false
            if (url.scheme != "https" || !url.encodedPath.endsWith(".m3u8", ignoreCase = true)) return false
            val host = url.host.lowercase()
            return host == "libria.fun" || host.endsWith(".libria.fun")
        }

        internal fun parseRelease(body: String, fallbackId: Long): ParsedRelease? {
            val root = runCatching { SourcesJson.parseToJsonElement(body).jsonObject }.getOrNull() ?: return null
            val id = root.long("id") ?: fallbackId
            val episodesArray = root["episodes"] as? JsonArray ?: return null
            val sorted = episodesArray.mapNotNull { it as? JsonObject }
                .sortedBy { it.double("ordinal") ?: it.double("sort_order") ?: Double.MAX_VALUE }
            val isMovie = ((root["type"] as? JsonObject)?.str("value") ?: "").equals("MOVIE", ignoreCase = true) && sorted.size == 1

            val parsedEpisodes = sorted.mapIndexedNotNull { index, ep ->
                val streams = listOf(
                    1080 to ep.str("hls_1080"),
                    720 to ep.str("hls_720"),
                    480 to ep.str("hls_480"),
                ).mapNotNull { (h, u) -> u?.trim()?.takeIf(::isApprovedHlsUrl)?.let { StreamVariant(h, it) } }
                if (streams.isEmpty()) return@mapIndexedNotNull null
                val ordinal = ep.int("ordinal")?.takeIf { it > 0 } ?: (index + 1)
                val duration = ep.int("duration")?.takeIf { it > 0 }
                val skip = parseEpisodeSkips(ep, duration)
                ParsedEpisode(ordinal, duration, streams, skip)
            }
            return ParsedRelease(id, isMovie, parsedEpisodes)
        }

        private fun parseEpisodeSkips(ep: JsonObject, durationSec: Int?): SkipSegments? {
            val dur = durationSec?.toDouble() ?: 0.0
            val opening = (ep["opening"] as? JsonObject)?.let { validSegment(it.double("start"), it.double("stop"), dur, isCredits = false) }
            val ending = (ep["ending"] as? JsonObject)?.let { validSegment(it.double("start"), it.double("stop"), dur, isCredits = true) }
            return if (opening != null || ending != null) SkipSegments(intro = opening, credits = ending) else null
        }

        private fun validSegment(start: Double?, stop: Double?, duration: Double, isCredits: Boolean): SkipSegment? {
            if (start == null || !start.isFinite()) return null
            val from = start.coerceAtLeast(0.0)
            val toRaw = stop ?: if (duration > 0.0) duration else return null
            val to = if (duration > 0.0) toRaw.coerceAtMost(duration) else toRaw
            val len = to - from
            val maxLen = if (isCredits) 600.0 else 240.0
            if (len < 5.0 || len > maxLen) return null
            if (duration > 0) {
                if (isCredits && from < duration * 0.5) return null
                if (!isCredits && from > duration * 0.5) return null
            }
            return SkipSegment(from, to)
        }

        private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
        private fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.let { it.intOrNull ?: it.contentOrNull?.toIntOrNull() }
        private fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.let { it.longOrNull ?: it.contentOrNull?.toLongOrNull() }
        private fun JsonObject.double(key: String): Double? = (this[key] as? JsonPrimitive)?.let { it.doubleOrNull ?: it.contentOrNull?.toDoubleOrNull() }
    }
}
