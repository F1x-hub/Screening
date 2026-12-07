package app.seans.tv.sources.kinogo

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
import app.seans.tv.model.SubtitleTrack
import app.seans.tv.model.VoiceOption
import app.seans.tv.sources.internal.Fetcher
import app.seans.tv.sources.internal.NO_EPISODE
import app.seans.tv.sources.internal.Provider
import app.seans.tv.sources.internal.SourcesJson
import app.seans.tv.sources.internal.normalizeWords
import app.seans.tv.sources.internal.requireUsable
import kotlin.math.abs
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.jsoup.Jsoup

/**
 * KinoGo (`kinogo.film`) backed by the native Cinemar/Vibix HLS player (`cinemar.cc`).
 *
 * Works for both films and series with adaptive HLS up to 1080p and multiple Russian/original
 * dubs, without a WebView or Cloudflare challenge.
 *
 * Flow:
 * 1. `POST https://kinogo.film/index.php?do=search` → match title, year and film/series kind;
 * 2. `GET <pageUrl>` → extract `https://cinemar.cc/embed/...`;
 * 3. `GET <cinemarUrl>` → decode `#2...` playlist JSON (seasons/episodes/voices with `data` tokens);
 * 4. `POST https://cinemar.cc/api/playlist/load` with JSON-encoded `data` string → signed HLS `.m3u8`.
 */
internal class KinogoProvider(
    private val fetcher: Fetcher,
    private val clock: () -> Long = System::currentTimeMillis,
) : Provider {
    override val id = ProviderId.KINOGO

    override fun accepts(query: SourceQuery): Boolean = query.title.isNotBlank()

    override fun cacheKey(query: SourceQuery): String =
        "kinogo:kp${query.ref.kinopoiskId}:${query.ref.mediaType}:${query.episode?.storageKey() ?: "-"}"

    private class CachedPlaylist(val playlist: CinemarPlaylist, val at: Long)

    private val playlists = object : LinkedHashMap<String, CachedPlaylist>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedPlaylist>?) = size > CACHE_SIZE
    }

    override suspend fun find(query: SourceQuery): SourceOption? {
        val pageUrl = search(query) ?: return null
        val playlist = loadPlaylist(pageUrl, fresh = false) ?: return null

        if (!playlist.isSeries) {
            if (query.ref.mediaType == MediaType.SERIES && query.episode != null) return null
            return SourceOption(
                providerId = id,
                kind = SourceKind.DIRECT,
                handle = pageUrl,
                quality = "1080p",
                voices = playlist.filmVoices.map { VoiceOption(it.id, it.name) },
                unavailableReason = if (query.episode != null) NO_EPISODE else null,
            )
        }

        if (query.ref.mediaType == MediaType.MOVIE) return null
        val seasons = playlist.episodes.groupBy { it.key.season }.toSortedMap().map { (season, eps) ->
            SeasonInfo(
                number = season,
                episodes = eps.sortedBy { it.key.episode }.map { EpisodeInfo(key = it.key) },
            )
        }
        val wanted = query.episode
        val matched = wanted?.let { key -> playlist.episodes.firstOrNull { it.key == key } }
        val voicesSource = matched ?: playlist.episodes.firstOrNull() ?: return null
        return SourceOption(
            providerId = id,
            kind = SourceKind.DIRECT,
            handle = pageUrl,
            quality = "1080p",
            voices = voicesSource.voices.map { VoiceOption(it.id, it.name) },
            seasons = seasons,
            unavailableReason = if (wanted != null && matched == null) NO_EPISODE else null,
        )
    }

    override suspend fun resolve(
        option: SourceOption,
        episode: EpisodeKey?,
        voiceId: String?,
        fresh: Boolean,
    ): PlayableStream {
        val pageUrl = option.handle.takeIf { it.startsWith("https://") }
            ?: throw SeansError(SeansError.Code.PROVIDER_CHANGED, "Bad KinoGo handle")
        val playlist = loadPlaylist(pageUrl, fresh = fresh)
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "KinoGo player missing")

        val (matchedKey, voices) = if (playlist.isSeries) {
            val chosen = if (episode == null) {
                playlist.episodes.firstOrNull()
            } else {
                playlist.episodes.firstOrNull { it.key == episode }
                    ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            } ?: throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            chosen.key to chosen.voices
        } else {
            if (episode != null) throw SeansError(SeansError.Code.NOT_FOUND, NO_EPISODE)
            null to playlist.filmVoices
        }

        if (voices.isEmpty()) throw SeansError(SeansError.Code.NOT_FOUND, "KinoGo has no streams")
        val chosenVoice = voiceId?.let { id -> voices.firstOrNull { it.id == id } } ?: voices.first()

        val response = fetcher.postJson(
            url = CINEMAR_LOAD_URL,
            json = SourcesJson.encodeToString(chosenVoice.data),
            headers = CINEMAR_API_HEADERS,
        ).requireUsable("KinoGo")
            ?: throw SeansError(SeansError.Code.NOT_FOUND, "KinoGo stream unavailable")

        val obj = runCatching { SourcesJson.parseToJsonElement(response.body).jsonObject }.getOrNull()
            ?: throw SeansError(SeansError.Code.PROVIDER_CHANGED, "KinoGo invalid JSON")
        val payload = obj["data"] as? JsonObject ?: obj
        val fileUrl = payload["file"]?.jsonPrimitive?.contentOrNull
            ?.trim()
            ?.takeIf { it.startsWith("https://") || it.startsWith("http://") }
            ?: throw SeansError(SeansError.Code.PROVIDER_CHANGED, "KinoGo stream missing file")
        val subtitles = parseSubtitles(payload["subtitle"]?.jsonPrimitive?.contentOrNull)

        return PlayableStream(
            url = fileUrl,
            format = if (fileUrl.contains(".m3u8", ignoreCase = true)) StreamFormat.HLS else StreamFormat.MP4,
            headers = STREAM_HEADERS,
            episode = matchedKey,
            providerId = id,
            voiceId = chosenVoice.id,
            subtitles = subtitles,
            expiresAt = parseCinemapExpiry(fileUrl),
        )
    }

    private suspend fun search(query: SourceQuery): String? {
        val terms = listOfNotNull(
            query.title.trim().takeIf { it.length >= 2 },
            query.originalTitle?.trim()?.takeIf { it.length >= 2 && !it.equals(query.title.trim(), ignoreCase = true) },
        )
        val wantSeries = query.ref.mediaType == MediaType.SERIES
        for (term in terms) {
            val res = fetcher.postForm(
                url = SEARCH_URL,
                form = listOf(
                    "do" to "search",
                    "subaction" to "search",
                    "story" to term,
                ),
                headers = SITE_HEADERS,
            ).requireUsable("KinoGo") ?: continue
            val candidates = parseSearchCards(res.body)
            val best = pickBestCard(candidates, query.title, query.originalTitle, query.year, wantSeries)
            if (best != null) return best.url
        }
        return null
    }

    private suspend fun loadPlaylist(pageUrl: String, fresh: Boolean): CinemarPlaylist? {
        if (!fresh) synchronized(playlists) {
            playlists[pageUrl]?.takeIf { clock() - it.at < CACHE_TTL_MS }?.let { return it.playlist }
        }
        val page = fetcher.get(pageUrl, SITE_HEADERS).requireUsable("KinoGo") ?: return null
        val cinemarUrl = CINEMAR_EMBED_RE.find(page.body)?.value ?: return null
        val embed = fetcher.get(cinemarUrl, mapOf("Referer" to "$SITE_BASE/")).requireUsable("KinoGo") ?: return null
        val rawFile = CINEMAR_FILE_RE.find(embed.body)?.groupValues?.get(1) ?: return null
        val decoded = decodeCinemarFile(rawFile) ?: return null
        val parsed = parseCinemarPlaylist(decoded) ?: return null
        synchronized(playlists) { playlists[pageUrl] = CachedPlaylist(parsed, clock()) }
        return parsed
    }

    companion object {
        private const val SITE_BASE = "https://kinogo.film"
        private const val SEARCH_URL = "$SITE_BASE/index.php?do=search"
        private const val CINEMAR_ORIGIN = "https://cinemar.cc"
        private const val CINEMAR_LOAD_URL = "$CINEMAR_ORIGIN/api/playlist/load"
        private const val CACHE_TTL_MS = 20 * 60 * 1000L
        private const val CACHE_SIZE = 8

        private val SITE_HEADERS = mapOf(
            "Referer" to "$SITE_BASE/",
            "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language" to "ru-RU,ru;q=0.9,en;q=0.8",
        )
        private val CINEMAR_API_HEADERS = mapOf(
            "Referer" to "$CINEMAR_ORIGIN/",
            "Origin" to CINEMAR_ORIGIN,
            "Accept" to "application/json,text/plain,*/*",
        )
        private val STREAM_HEADERS = mapOf(
            "Referer" to "$CINEMAR_ORIGIN/",
            "Origin" to CINEMAR_ORIGIN,
        )

        private val CINEMAR_EMBED_RE = Regex("""https://cinemar\.cc/embed/[^"'\s<>]+""")
        private val CINEMAR_FILE_RE = Regex(""""file"\s*:\s*"(#2[^"]+)"""")
        private val YEAR_RE = Regex("""\b(19|20)\d{2}\b""")
        private val SEASON_SUFFIX_RE = Regex("""\s*\(\s*\d+(?:\s*-\s*\d+)?\s*сезон[^)]*\)\s*$""", RegexOption.IGNORE_CASE)
        private val YEAR_SUFFIX_RE = Regex("""\s*\(\s*(?:19|20)\d{2}[^)]*\)\s*$""")
        private val SERIES_HINT_RE = Regex("""сезон|сери[яий]""", RegexOption.IGNORE_CASE)
        private val SUBTITLE_RE = Regex("""\[([^\]]+)\](https?://[^,\s\[]+)""")
        private val CINEMAP_EXPIRY_RE = Regex(""":(\d{10})/""")

        internal data class SearchCard(
            val url: String,
            val title: String,
            val year: Int?,
            val isSeries: Boolean,
        )

        internal data class CinemarVoice(
            val id: String,
            val name: String,
            val data: String,
        )

        internal data class CinemarEpisode(
            val key: EpisodeKey,
            val voices: List<CinemarVoice>,
        )

        internal data class CinemarPlaylist(
            val isSeries: Boolean,
            val filmVoices: List<CinemarVoice> = emptyList(),
            val episodes: List<CinemarEpisode> = emptyList(),
        )

        internal fun parseSearchCards(html: String): List<SearchCard> {
            val doc = Jsoup.parse(html, SITE_BASE)
            val cards = mutableListOf<SearchCard>()
            val seen = HashSet<String>()
            for (article in doc.select("article.shortStory")) {
                val link = article.selectFirst("h2 a[href]") ?: continue
                val url = link.absUrl("href").takeIf { it.startsWith("https://") } ?: continue
                if (!seen.add(url)) continue
                val titleAttr = link.attr("title").trim()
                val text = link.text().trim()
                val lenta = article.selectFirst(".lenta .cont")?.text()?.trim().orEmpty()
                val rawTitle = titleAttr.ifEmpty { text }
                val year = YEAR_RE.find(titleAttr)?.value?.toIntOrNull()
                    ?: YEAR_RE.find(text)?.value?.toIntOrNull()
                    ?: YEAR_RE.find(article.text())?.value?.toIntOrNull()
                val cleanTitle = cleanCardTitle(rawTitle)
                val isSeries = SERIES_HINT_RE.containsMatchIn(lenta) || SERIES_HINT_RE.containsMatchIn(text)
                if (cleanTitle.isNotEmpty()) {
                    cards += SearchCard(url = url, title = cleanTitle, year = year, isSeries = isSeries)
                }
            }
            return cards
        }

        internal fun pickBestCard(
            cards: List<SearchCard>,
            title: String,
            originalTitle: String?,
            year: Int?,
            wantSeries: Boolean,
        ): SearchCard? {
            val targets = listOfNotNull(
                normalizeWords(title).takeIf { it.isNotEmpty() },
                normalizeWords(originalTitle).takeIf { it.isNotEmpty() },
            )
            if (targets.isEmpty()) return null

            val compatible = cards.filter { it.isSeries == wantSeries }
            var bestCard: SearchCard? = null
            var bestScore = Int.MIN_VALUE

            for (card in compatible) {
                val cardParts = card.title.split('/').map { normalizeWords(it) }.filter { it.isNotEmpty() }
                val cardNorm = normalizeWords(card.title)
                val exact = targets.any { t -> cardNorm == t || cardParts.any { it == t } }
                if (!exact) continue

                if (year != null && card.year != null && abs(card.year - year) > 1) continue

                var score = 100
                if (year != null && card.year != null) {
                    score += if (card.year == year) 20 else 10
                }
                if (score > bestScore) {
                    bestScore = score
                    bestCard = card
                }
            }
            return bestCard
        }

        private fun cleanCardTitle(raw: String): String =
            raw.replace(YEAR_SUFFIX_RE, "").replace(SEASON_SUFFIX_RE, "").trim()

        /**
         * Decodes Cinemar's `#2` salted Base64 playlist string (matching `loadFromString` in
         * `cinemar.cc`'s player script):
         * - Strip `#2`;
         * - First two digits are ASCII code of chunk separator;
         * - For each chunk longer than 32 chars, last digit `e` shifts the prefix back:
         *   `chunk.substring(2 * e, len - e - 1) + chunk.substring(0, e)`;
         * - Join chunks and Base64-decode as UTF-8.
         */
        internal fun decodeCinemarFile(raw: String): String? {
            if (!raw.startsWith("#2") || raw.length < 6) return null
            val body = raw.substring(2)
            val sepCode = body.substring(0, 2).toIntOrNull() ?: return null
            val sep = sepCode.toChar()
            val joined = buildString(body.length) {
                for (chunk in body.substring(2).split(sep)) {
                    if (chunk.length > 32) {
                        val e = chunk.last().digitToIntOrNull() ?: return null
                        val start = 2 * e
                        val end = chunk.length - e - 1
                        if (start > end || e > chunk.length) return null
                        append(chunk, start, end)
                        append(chunk, 0, e)
                    } else {
                        append(chunk)
                    }
                }
            }
            return decodeBase64Utf8(joined)
        }

        internal fun parseCinemarPlaylist(jsonText: String): CinemarPlaylist? {
            val root = runCatching { SourcesJson.parseToJsonElement(jsonText).jsonArray }.getOrNull() ?: return null
            if (root.isEmpty()) return null
            val first = root[0] as? JsonObject ?: return null

            // Depth 1: film — array of voice entries directly carrying `data`.
            if (first["folder"] == null && first["data"] != null) {
                val voices = parseVoices(root)
                return if (voices.isEmpty()) null else CinemarPlaylist(isSeries = false, filmVoices = voices)
            }

            // Depth 2 or 3: series.
            val episodes = mutableListOf<CinemarEpisode>()
            val firstFolder = (first["folder"] as? JsonArray)?.firstOrNull() as? JsonObject
            val isThreeLevel = firstFolder?.get("folder") is JsonArray

            if (isThreeLevel) {
                root.forEachIndexed { sIdx, sEl ->
                    val sObj = sEl as? JsonObject ?: return@forEachIndexed
                    val seasonNum = parseNumber(sObj["id"]?.jsonPrimitive?.contentOrNull, sObj["title"]?.jsonPrimitive?.contentOrNull)
                        ?: (sIdx + 1)
                    val eps = sObj["folder"] as? JsonArray ?: return@forEachIndexed
                    eps.forEachIndexed { eIdx, eEl ->
                        val eObj = eEl as? JsonObject ?: return@forEachIndexed
                        val epNum = parseEpisodeNumber(eObj["id"]?.jsonPrimitive?.contentOrNull, eObj["title"]?.jsonPrimitive?.contentOrNull)
                            ?: (eIdx + 1)
                        val voiceArr = eObj["folder"] as? JsonArray ?: return@forEachIndexed
                        val voices = parseVoices(voiceArr)
                        if (voices.isNotEmpty()) {
                            episodes += CinemarEpisode(EpisodeKey(seasonNum, epNum), voices)
                        }
                    }
                }
            } else {
                root.forEachIndexed { eIdx, eEl ->
                    val eObj = eEl as? JsonObject ?: return@forEachIndexed
                    val epNum = parseEpisodeNumber(eObj["id"]?.jsonPrimitive?.contentOrNull, eObj["title"]?.jsonPrimitive?.contentOrNull)
                        ?: (eIdx + 1)
                    val voiceArr = eObj["folder"] as? JsonArray ?: return@forEachIndexed
                    val voices = parseVoices(voiceArr)
                    if (voices.isNotEmpty()) {
                        episodes += CinemarEpisode(EpisodeKey(1, epNum), voices)
                    }
                }
            }

            return if (episodes.isEmpty()) null else CinemarPlaylist(isSeries = true, episodes = episodes)
        }

        private fun parseVoices(array: JsonArray): List<CinemarVoice> {
            val result = mutableListOf<CinemarVoice>()
            val seenIds = HashMap<String, Int>()
            for (el in array) {
                val obj = el as? JsonObject ?: continue
                val data = obj["data"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: continue
                val rawTitle = obj["title"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val cleanName = Jsoup.parse(rawTitle).text().replace(Regex("\\s+"), " ").trim()
                    .ifEmpty { "Озвучка ${result.size + 1}" }
                val baseId = normalizeWords(cleanName).ifEmpty { "voice${result.size + 1}" }
                val count = seenIds.merge(baseId, 1, Int::plus)!!
                val id = if (count == 1) baseId else "$baseId#$count"
                result += CinemarVoice(id = id, name = cleanName, data = data)
            }
            return result
        }

        private fun parseNumber(id: String?, title: String?): Int? {
            if (!id.isNullOrBlank()) {
                Regex("""s(\d+)""", RegexOption.IGNORE_CASE).find(id)?.groupValues?.get(1)?.toIntOrNull()?.let { return it }
            }
            if (!title.isNullOrBlank()) {
                Regex("""(\d+)""").find(title)?.groupValues?.get(1)?.toIntOrNull()?.let { return it }
            }
            return null
        }

        private fun parseEpisodeNumber(id: String?, title: String?): Int? {
            if (!id.isNullOrBlank()) {
                Regex("""e(\d+)""", RegexOption.IGNORE_CASE).find(id)?.groupValues?.get(1)?.toIntOrNull()?.let { return it }
            }
            if (!title.isNullOrBlank()) {
                Regex("""(\d+)""").find(title)?.groupValues?.get(1)?.toIntOrNull()?.let { return it }
            }
            return null
        }

        internal fun parseSubtitles(raw: String?): List<SubtitleTrack> {
            if (raw.isNullOrBlank()) return emptyList()
            return SUBTITLE_RE.findAll(raw).map { m ->
                val label = Jsoup.parse(m.groupValues[1]).text().trim().ifEmpty { "Субтитры" }
                val url = m.groupValues[2].trim()
                val lang = when {
                    label.contains("рус", ignoreCase = true) || label.contains("rus", ignoreCase = true) -> "ru"
                    label.contains("eng", ignoreCase = true) || label.contains("англ", ignoreCase = true) -> "en"
                    label.contains("укр", ignoreCase = true) || label.contains("ukr", ignoreCase = true) -> "uk"
                    else -> "und"
                }
                SubtitleTrack(url = url, language = lang, label = label)
            }.toList()
        }

        private fun parseCinemapExpiry(url: String): Long? {
            // Pattern like `...:2026120705/hls.m3u8` (YYYYMMDDHH UTC) — skip rigid calendar math, rely on ExoEngine 401/403/410 refresh.
            return null
        }

        /** Pure-Kotlin RFC-4648 Base64 decoder (works identically on JVM tests and all Android API levels). */
        internal fun decodeBase64Utf8(input: String): String? {
            val clean = input.filter { !it.isWhitespace() }
            if (clean.isEmpty()) return ""
            val out = ByteArray((clean.length * 3) / 4 + 3)
            var outIdx = 0
            var buffer = 0
            var bits = 0
            for (ch in clean) {
                if (ch == '=') break
                val v = when (ch) {
                    in 'A'..'Z' -> ch - 'A'
                    in 'a'..'z' -> ch - 'a' + 26
                    in '0'..'9' -> ch - '0' + 52
                    '+', '-' -> 62
                    '/', '_' -> 63
                    else -> return null
                }
                buffer = (buffer shl 6) or v
                bits += 6
                if (bits >= 8) {
                    bits -= 8
                    out[outIdx++] = ((buffer shr bits) and 0xFF).toByte()
                }
            }
            return String(out, 0, outIdx, Charsets.UTF_8)
        }
    }
}
