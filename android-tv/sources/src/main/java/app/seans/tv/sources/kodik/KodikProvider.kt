package app.seans.tv.sources.kodik

import app.seans.tv.model.EpisodeInfo
import app.seans.tv.model.EpisodeKey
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
import app.seans.tv.sources.animego.KodikResolver
import app.seans.tv.sources.internal.Fetcher
import app.seans.tv.sources.internal.NO_EPISODE
import app.seans.tv.sources.internal.Provider
import app.seans.tv.sources.internal.SourcesJson
import app.seans.tv.sources.internal.requireUsable
import java.io.File
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Port of `KodikParser.js`: direct Kodik lookup by Kinopoisk ID (`v1.kod-api.com/get-player`).
 *
 * Works for anime, doramas, Asian series, cartoons and films without scraping a third-party site.
 * Parses translations (dubs), seasons and episodes from the Kodik embed HTML and resolves direct
 * HLS manifests through [KodikResolver]. Public player token refreshes automatically from
 * `kodik-add.com/add-players.min.js` on 401/403 and is persisted in [tokenFile].
 */
internal class KodikProvider(
    private val fetcher: Fetcher,
    private val kodik: KodikResolver = KodikResolver(fetcher),
    private val tokenFile: File? = null,
    private val apiHost: String = API_HOST,
    private val clock: () -> Long = System::currentTimeMillis,
) : Provider {
    override val id = ProviderId.KODIK

    override fun accepts(query: SourceQuery): Boolean = query.ref.kinopoiskId > 0

    override fun cacheKey(query: SourceQuery): String =
        "kp${query.ref.kinopoiskId}:s${query.episode?.season ?: "-"}"

    @Serializable
    internal data class Handle(
        val embedUrl: String,
        val kinopoiskId: Long,
        val isSerial: Boolean,
        val season: Int? = null,
    )

    internal data class Translation(val id: String, val name: String, val url: String)
    internal data class SeasonLink(val number: Int, val url: String)
    internal data class EpisodeLink(val number: Int, val id: String, val hash: String, val title: String, val url: String)

    internal data class EmbedMetadata(
        val pageUrl: String,
        val translations: List<Translation>,
        val activeTranslationId: String?,
        val seasons: List<SeasonLink>,
        val activeSeason: Int?,
        val episodes: List<EpisodeLink>,
    )

    private class CachedPage(val page: EmbedMetadata, val at: Long)

    private val pageCache = object : LinkedHashMap<String, CachedPage>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedPage>?) = size > PAGE_CACHE_SIZE
    }

    private val tokenMutex = Mutex()
    private var token: String = DEFAULT_TOKEN
    private var tokenLoaded = tokenFile == null
    private var lastTokenRefreshAt = Long.MIN_VALUE / 2

    override suspend fun find(query: SourceQuery): SourceOption? {
        val kp = query.ref.kinopoiskId
        val requestedSeason = query.episode?.season?.takeIf { it > 0 }
        var link = queryGetPlayer(kp, requestedSeason)
        if (link == null && requestedSeason == 1) {
            link = queryGetPlayer(kp, null)
        }
        val embedUrl = normalizeEmbedUrl(link) ?: return null
        val isSerial = Regex("""/serial/\d+/""").containsMatchIn(embedUrl)

        val page = if (isSerial) {
            loadSerialPageForSeason(embedUrl, requestedSeason ?: 1, fresh = false)
        } else {
            fetchKodikPage(embedUrl, fresh = false)
        } ?: return null

        val voices = page.translations.map { VoiceOption(it.id, it.name) }.distinctBy { it.id }

        if (!isSerial) {
            val handle = SourcesJson.encodeToString(Handle.serializer(), Handle(page.pageUrl, kp, isSerial = false))
            return SourceOption(
                providerId = id,
                kind = SourceKind.DIRECT,
                handle = handle,
                quality = "720p",
                voices = voices,
                unavailableReason = if (query.episode != null) NO_EPISODE else null,
            )
        }

        val activeSeason = page.activeSeason ?: requestedSeason ?: 1
        val seasons = buildSeasons(page, activeSeason)
        val wanted = query.episode
        val hasEpisode = wanted == null || (activeSeason == wanted.season && page.episodes.any { it.number == wanted.episode })
        val handle = SourcesJson.encodeToString(
            Handle.serializer(),
            Handle(page.pageUrl, kp, isSerial = true, season = activeSeason),
        )
        return SourceOption(
            providerId = id,
            kind = SourceKind.DIRECT,
            handle = handle,
            quality = "720p",
            voices = voices,
            seasons = seasons,
            unavailableReason = if (!hasEpisode) NO_EPISODE else null,
        )
    }

    override suspend fun resolve(option: SourceOption, episode: EpisodeKey?, voiceId: String?, fresh: Boolean): PlayableStream {
        val handle = runCatching { SourcesJson.decodeFromString(Handle.serializer(), option.handle) }
            .getOrElse { throw SeansError(SeansError.Code.PROVIDER_CHANGED, "Bad Kodik handle") }

        val wantedSeason = episode?.season ?: handle.season ?: 1
        var page = if (handle.isSerial) {
            loadSerialPageForSeason(handle.embedUrl, wantedSeason, fresh = fresh, kinopoiskId = handle.kinopoiskId)
        } else {
            fetchKodikPage(handle.embedUrl, fresh = fresh)
        } ?: throw SeansError(SeansError.Code.NOT_FOUND, "Kodik page not found")

        var chosenVoiceId = page.activeTranslationId
        if (voiceId != null && page.translations.isNotEmpty()) {
            val preferred = page.translations.firstOrNull { it.id == voiceId }
            if (preferred != null && preferred.url != page.pageUrl) {
                val switched = runCatching {
                    if (handle.isSerial) {
                        loadSerialPageForSeason(preferred.url, wantedSeason, fresh = fresh, kinopoiskId = handle.kinopoiskId)
                    } else {
                        fetchKodikPage(preferred.url, fresh = fresh)
                    }
                }.getOrNull()
                if (switched != null) {
                    page = switched
                    chosenVoiceId = switched.activeTranslationId ?: preferred.id
                }
            }
        }

        val (key, targetUrl) = if (!handle.isSerial) {
            if (episode != null) throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            null to page.pageUrl
        } else {
            val wantedEp = episode?.episode ?: page.episodes.firstOrNull()?.number
                ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            val found = page.episodes.firstOrNull { it.number == wantedEp }
                ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            EpisodeKey(page.activeSeason ?: wantedSeason, found.number) to found.url
        }

        val streams = kodik.resolve(targetUrl, forceRefresh = fresh)
        return PlayableStream(
            url = streams.first().url,
            format = StreamFormat.HLS,
            headers = mapOf("User-Agent" to SeansHttp.USER_AGENT),
            episode = key,
            providerId = id,
            voiceId = chosenVoiceId,
            alternatives = streams.map { QualityOption(it.height, "${it.height}p") to it.url },
        )
    }

    private fun buildSeasons(page: EmbedMetadata, activeSeason: Int): List<SeasonInfo> {
        val currentEpisodes = page.episodes.map {
            EpisodeInfo(EpisodeKey(activeSeason, it.number), title = it.title.takeUnless { t -> t == "Серия ${it.number}" })
        }
        val seasonNums = (page.seasons.map { it.number } + activeSeason).distinct().sorted()
        return seasonNums.map { num ->
            SeasonInfo(num, if (num == activeSeason) currentEpisodes else emptyList())
        }
    }

    private suspend fun queryGetPlayer(kinopoiskId: Long, season: Int?): String? {
        for (attempt in 0..1) {
            val currentToken = currentToken()
            val seasonQuery = if (season != null && season > 0) "&season=$season" else ""
            val url = "$apiHost/get-player?token=${URLEncoder.encode(currentToken, "UTF-8")}&kinopoiskID=$kinopoiskId$seasonQuery"
            val result = fetcher.get(url, mapOf("Accept" to "application/json"))
            if (result.code == 401 || result.code == 403) {
                if (attempt == 0 && refreshToken()) continue
                throw SeansError(SeansError.Code.PROVIDER_BLOCKED, "Kodik rejected token (${result.code})")
            }
            if (result.code == 404) return null
            val usable = result.requireUsable("Kodik API") ?: return null
            val obj = runCatching { SourcesJson.parseToJsonElement(usable.body).jsonObject }.getOrNull() ?: return null
            if ((obj["found"] as? JsonPrimitive)?.booleanOrNull == false) return null
            if ((obj["allowed"] as? JsonPrimitive)?.intOrNull == 0) return null
            return (obj["link"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
        }
        return null
    }

    private suspend fun loadSerialPageForSeason(
        pageUrl: String,
        seasonNumber: Int,
        fresh: Boolean,
        kinopoiskId: Long? = null,
    ): EmbedMetadata? {
        val initial = fetchKodikPage(pageUrl, fresh) ?: return null
        if (seasonNumber <= 0 || initial.activeSeason == seasonNumber) return initial
        val inBox = initial.seasons.firstOrNull { it.number == seasonNumber }
        if (inBox != null && inBox.url != initial.pageUrl) {
            return fetchKodikPage(inBox.url, fresh) ?: initial
        }
        if (kinopoiskId != null) {
            val nextUrl = normalizeEmbedUrl(queryGetPlayer(kinopoiskId, seasonNumber))
            if (nextUrl != null && nextUrl != initial.pageUrl) {
                return fetchKodikPage(nextUrl, fresh) ?: initial
            }
        }
        return initial
    }

    private suspend fun fetchKodikPage(pageUrl: String, fresh: Boolean): EmbedMetadata? {
        val normalized = normalizeEmbedUrl(pageUrl) ?: return null
        if (!fresh) synchronized(pageCache) {
            pageCache[normalized]?.takeIf { clock() - it.at < PAGE_CACHE_TTL_MS }?.let { return it.page }
        }
        val response = fetcher.get(normalized, mapOf("Accept" to "text/html,application/xhtml+xml,*/*;q=0.8"))
            .requireUsable("Kodik page") ?: return null
        val parsed = parseEmbedMetadata(response.body, normalized)
        synchronized(pageCache) { pageCache[normalized] = CachedPage(parsed, clock()) }
        return parsed
    }

    private suspend fun currentToken(): String = tokenMutex.withLock {
        if (!tokenLoaded) {
            tokenLoaded = true
            val stored = withContext(Dispatchers.IO) {
                runCatching { tokenFile?.takeIf { it.isFile }?.readText()?.trim() }.getOrNull()
            }
            if (stored != null && TOKEN_REGEX.matches(stored)) token = stored
        }
        token
    }

    private suspend fun refreshToken(): Boolean = tokenMutex.withLock {
        val now = clock()
        if (now - lastTokenRefreshAt < TOKEN_REFRESH_GAP_MS) return false
        lastTokenRefreshAt = now
        val response = runCatching { fetcher.get(TOKEN_SCRIPT_URL) }.getOrNull()?.takeIf { it.ok } ?: return false
        val found = Regex("""token\s*=\s*["']([a-f0-9]{16,64})["']""", RegexOption.IGNORE_CASE)
            .find(response.body)?.groupValues?.get(1) ?: return false
        if (found == token) return false
        token = found
        tokenFile?.let { target ->
            withContext(Dispatchers.IO) {
                runCatching {
                    target.parentFile?.mkdirs()
                    target.writeText(found + "\n")
                }
            }
        }
        true
    }

    companion object {
        const val API_HOST = "https://v1.kod-api.com"
        const val TOKEN_SCRIPT_URL = "https://kodik-add.com/add-players.min.js"
        const val DEFAULT_TOKEN = "447d179e875efe44217f20d1ee2146be"
        private const val TOKEN_REFRESH_GAP_MS = 6 * 60 * 60 * 1000L
        private const val PAGE_CACHE_TTL_MS = 10 * 60 * 1000L
        private const val PAGE_CACHE_SIZE = 8
        private val TOKEN_REGEX = Regex("^[a-f0-9]{16,64}$", RegexOption.IGNORE_CASE)

        fun normalizeEmbedUrl(value: String?): String? {
            val raw = value?.trim().orEmpty()
            if (raw.isEmpty()) return null
            val url = (if (raw.startsWith("//")) "https:$raw" else raw).toHttpUrlOrNull() ?: return null
            val host = url.host.lowercase()
            if (host != "kodikplayer.com" && !host.endsWith(".kodikplayer.com")) return null
            return url.newBuilder().scheme("https").build().toString()
        }

        internal fun parseEmbedMetadata(html: String, pageUrl: String): EmbedMetadata {
            val parsedUrl = pageUrl.toHttpUrlOrNull()
            val origin = if (parsedUrl != null) "${parsedUrl.scheme}://${parsedUrl.host}" else "https://kodikplayer.com"

            data class RawOpt(
                val value: String?,
                val id: String?,
                val hash: String?,
                val mediaId: String?,
                val mediaHash: String?,
                val mediaType: String?,
                val serialId: String?,
                val serialHash: String?,
                val title: String?,
                val selected: Boolean,
                val text: String,
            )

            fun readOptions(boxClassRegex: String): List<RawOpt> {
                val boxMatch = Regex("""<div\s+class=["'][^"']*$boxClassRegex[^"']*["'][^>]*>[\s\S]*?</div>""", RegexOption.IGNORE_CASE)
                    .find(html) ?: return emptyList()
                val optRegex = Regex("""<option\b([^>]*)>([\s\S]*?)</option>""", RegexOption.IGNORE_CASE)
                return optRegex.findAll(boxMatch.value).map { m ->
                    val attrs = m.groupValues[1]
                    val text = m.groupValues[2].replace(Regex("<[^>]+>"), "").replace(Regex("\\s+"), " ").trim()
                    fun attr(name: String): String? =
                        Regex("""\b$name\s*=\s*["']([^"']*)["']""", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1)
                    RawOpt(
                        value = attr("value"),
                        id = attr("data-id"),
                        hash = attr("data-hash"),
                        mediaId = attr("data-media-id"),
                        mediaHash = attr("data-media-hash"),
                        mediaType = attr("data-media-type"),
                        serialId = attr("data-serial-id"),
                        serialHash = attr("data-serial-hash"),
                        title = attr("data-title") ?: text,
                        selected = Regex("""\bselected\b""", RegexOption.IGNORE_CASE).containsMatchIn(attrs),
                        text = text,
                    )
                }.toList()
            }

            var activeTranslationId: String? = null
            val translations = readOptions("(?:serial|movie)-translations-box")
                .filter { !it.mediaId.isNullOrBlank() && !it.mediaHash.isNullOrBlank() }
                .map { o ->
                    val tid = o.id?.takeIf { it.isNotBlank() } ?: o.value?.takeIf { it.isNotBlank() } ?: o.mediaId!!
                    if (o.selected) activeTranslationId = tid
                    val type = if (o.mediaType == "video") "video" else "serial"
                    Translation(
                        id = tid,
                        name = o.title?.takeIf { it.isNotBlank() } ?: o.text.ifBlank { tid },
                        url = "$origin/$type/${o.mediaId}/${o.mediaHash}/720p",
                    )
                }

            var activeSeason: Int? = null
            val seasons = readOptions("serial-seasons-box")
                .filter { !it.serialId.isNullOrBlank() && !it.serialHash.isNullOrBlank() }
                .mapNotNull { o ->
                    val number = o.value?.toIntOrNull()?.takeIf { it > 0 } ?: return@mapNotNull null
                    if (o.selected) activeSeason = number
                    SeasonLink(number, "$origin/serial/${o.serialId}/${o.serialHash}/720p")
                }

            val episodes = readOptions("serial-series-box")
                .filter { !it.id.isNullOrBlank() && !it.hash.isNullOrBlank() }
                .mapIndexed { index, o ->
                    val number = o.value?.toIntOrNull()?.takeIf { it > 0 } ?: (index + 1)
                    EpisodeLink(
                        number = number,
                        id = o.id!!,
                        hash = o.hash!!,
                        title = o.title?.takeIf { it.isNotBlank() } ?: "Серия $number",
                        url = "$origin/seria/${o.id}/${o.hash}/720p",
                    )
                }

            return EmbedMetadata(pageUrl, translations, activeTranslationId, seasons, activeSeason, episodes)
        }
    }
}
