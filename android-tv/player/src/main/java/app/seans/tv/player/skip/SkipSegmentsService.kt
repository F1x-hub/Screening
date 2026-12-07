package app.seans.tv.player.skip

import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.SkipSegment
import app.seans.tv.model.SkipSegments
import app.seans.tv.network.SeansHttp
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

/**
 * Port of `SkipSegmentsService.js` for Android TV.
 *
 * Queries public opening/recap/credits databases through `SeansHttp.client` (DoH, Chrome UA,
 * denylist), bounded by a 7 s timeout and a small in-memory LRU cache:
 * - Anime episodes: AniLiberty -> ARM -> AniSkip v2 -> TheIntroDB -> IntroDB
 * - Other series: TheIntroDB -> IntroDB
 * - Films: TheIntroDB (credits only)
 *
 * Every timed source is checked against the playing video's duration (±20 s tolerance).
 */
internal interface SkipSegmentsProvider {
    suspend fun fetch(request: SkipLookupRequest): SkipSegments?
}

internal data class SkipLookupRequest(
    val title: String,
    val originalTitle: String?,
    val year: Int?,
    val tmdbId: Long?,
    val imdbId: String?,
    val isAnime: Boolean,
    val episode: EpisodeKey?,
    val durationSec: Double,
)

internal class SkipSegmentsService(
    http: SeansHttp,
) : SkipSegmentsProvider {
    private val client: OkHttpClient = http.client.newBuilder()
        .callTimeout(REQUEST_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .build()

    private class CacheEntry<T>(val value: T?, val expiresAt: Long)

    private val cache = object : LinkedHashMap<String, CacheEntry<Any>>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CacheEntry<Any>>?) = size > CACHE_SIZE
    }

    override suspend fun fetch(request: SkipLookupRequest): SkipSegments? {
        val duration = if (request.durationSec > 0.0) request.durationSec else 0.0
        val imdb = request.imdbId?.trim()?.takeIf { Regex("^tt\\d+$").matches(it) }
        val tmdb = request.tmdbId?.takeIf { it > 0 }

        // Films: closing credits only from TheIntroDB.
        if (request.episode == null) {
            val found = safe { fromTheIntroDbFilm(tmdb, imdb, duration) }
            return found?.takeUnless { it.isEmpty }
        }

        val season = request.episode.season.coerceAtLeast(1)
        val ep = request.episode.episode
        if (ep < 1) return null

        var intro: SkipSegment? = null
        var recap: SkipSegment? = null
        var credits: SkipSegment? = null

        fun merge(part: SkipSegments?) {
            if (part == null) return
            if (intro == null && part.intro != null) intro = part.intro
            if (recap == null && part.recap != null) recap = part.recap
            if (credits == null && part.credits != null) credits = part.credits
        }

        if (request.isAnime) {
            val anime = safe { resolveAnime(request.title, request.originalTitle, request.year, tmdb, imdb, season) }
            anime?.releaseId?.let { id -> merge(safe { fromAniliberty(id, ep, duration) }) }
            if (intro == null || credits == null) {
                anime?.malId?.let { mal -> merge(safe { fromAniskip(mal, ep, duration) }) }
            }
            if ((intro == null || credits == null) && anime?.tvdbId != null && anime.tvdbSeason != null) {
                merge(safe { fromTheIntroDb(anime.tvdbId, null, null, anime.tvdbSeason, ep, duration) })
            }
        }
        if (intro == null || credits == null) {
            merge(safe { fromTheIntroDb(null, tmdb, imdb, season, ep, duration) })
        }
        if (intro == null || credits == null) {
            merge(safe { fromIntroDb(imdb, season, ep, duration) })
        }

        // Overlapping recap and opening is the same stretch twice: keep the opening.
        if (recap != null && intro != null && recap!!.startSec < intro!!.endSec && intro!!.startSec < recap!!.endSec) {
            recap = null
        }
        val combined = SkipSegments(intro = intro, recap = recap, credits = credits)
        return combined.takeUnless { it.isEmpty }
    }

    private data class ArmRow(val mal: Int, val tvdb: Int?, val tvdbSeason: Int?, val tmdbSeason: Int?)
    private data class AnimeMatch(val malId: Int?, val releaseId: Long?, val tvdbId: Int?, val tvdbSeason: Int?)

    private suspend fun resolveAnime(
        title: String,
        originalTitle: String?,
        year: Int?,
        tmdb: Long?,
        imdb: String?,
        season: Int,
    ): AnimeMatch {
        val armRows = safe { armRows(tmdb, imdb) }.orEmpty()
        val arm = pickArmRow(armRows, season)
        var mal = arm?.mal
        var releaseId: Long? = null
        val queries = listOfNotNull(originalTitle, title).map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        val firstSeason = season <= 1

        for (q in queries) {
            val results = safe { anilibertySearch(q) }.orEmpty()
            val match = if (mal != null) {
                results.firstOrNull { it.mal == mal }
            } else if (firstSeason) {
                results.firstOrNull { item ->
                    (year == null || item.year == null || abs(item.year - year) <= 1) &&
                        item.names.any { name -> queries.any { titlesMatch(name, it) } }
                }
            } else null
            if (match != null) {
                releaseId = match.id
                if (mal == null && match.mal != null) mal = match.mal
                break
            }
        }
        if (mal == null && firstSeason) {
            for (q in queries) {
                mal = safe { shikimoriSearch(q, year) }
                if (mal != null) break
            }
        }
        return AnimeMatch(mal, releaseId, arm?.tvdb, arm?.tvdbSeason)
    }

    private suspend fun armRows(tmdb: Long?, imdb: String?): List<ArmRow> {
        val query = when {
            tmdb != null -> "themoviedb?id=$tmdb"
            imdb != null -> "imdb?id=${encode(imdb)}"
            else -> return emptyList()
        }
        return cached("arm:$query", ID_TTL_MS) {
            val text = getText("$ARM/$query") ?: return@cached null
            val array = if (text.trimStart().startsWith("[")) JSONArray(text) else JSONArray().put(JSONObject(text))
            val out = mutableListOf<ArmRow>()
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i) ?: continue
                val mal = obj.optInt("myanimelist", 0)
                if (mal <= 0) continue
                out += ArmRow(
                    mal = mal,
                    tvdb = obj.optInt("thetvdb", 0).takeIf { it > 0 },
                    tvdbSeason = obj.optInt("thetvdb-season", 0).takeIf { it > 0 },
                    tmdbSeason = obj.optInt("themoviedb-season", 0).takeIf { it > 0 },
                )
            }
            out.takeIf { it.isNotEmpty() }
        }.orEmpty()
    }

    private fun pickArmRow(rows: List<ArmRow>, season: Int): ArmRow? {
        if (rows.isEmpty()) return null
        val wanted = season.coerceAtLeast(1)
        return rows.firstOrNull { it.tmdbSeason == wanted }
            ?: rows.firstOrNull { it.tvdbSeason == wanted && it.tmdbSeason == null }
            ?: if (rows.size == 1 && wanted == 1) rows.first() else null
    }

    private data class AlItem(val id: Long, val year: Int?, val names: List<String>, val mal: Int?)

    private suspend fun anilibertySearch(query: String): List<AlItem> = cached("al-s:${normalizeTitle(query)}", ID_TTL_MS) {
        val text = getText("$ANILIBERTY/app/search/releases?query=${encode(query)}") ?: return@cached null
        val array = if (text.trimStart().startsWith("[")) JSONArray(text) else JSONObject(text).optJSONArray("data") ?: return@cached null
        val out = mutableListOf<AlItem>()
        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            val id = obj.optLong("id", 0L)
            if (id <= 0) continue
            val nameObj = obj.optJSONObject("name")
            val names = listOfNotNull(
                nameObj?.optString("main")?.takeIf { it.isNotBlank() },
                nameObj?.optString("english")?.takeIf { it.isNotBlank() },
                nameObj?.optString("alternative")?.takeIf { it.isNotBlank() },
            )
            val mal = obj.optJSONObject("mal")?.optInt("id", 0)?.takeIf { it > 0 }
                ?: obj.optJSONObject("shikimori")?.optInt("id", 0)?.takeIf { it > 0 }
            out += AlItem(id, obj.optInt("year", 0).takeIf { it > 0 }, names, mal)
        }
        out.takeIf { it.isNotEmpty() }
    }.orEmpty()

    private suspend fun shikimoriSearch(query: String, year: Int?): Int? = cached("shiki:${normalizeTitle(query)}:${year ?: ""}", ID_TTL_MS) {
        val text = getText("$SHIKIMORI/animes?search=${encode(query)}&limit=8") ?: return@cached null
        val array = JSONArray(text)
        for (i in 0 until array.length()) {
            val obj = array.optJSONObject(i) ?: continue
            val airedYear = obj.optString("aired_on", "").take(4).toIntOrNull()
            if (year != null && airedYear != null && abs(airedYear - year) > 1) continue
            val names = listOfNotNull(
                obj.optString("name").takeIf { it.isNotBlank() },
                obj.optString("russian").takeIf { it.isNotBlank() },
                obj.optJSONArray("english")?.optString(0)?.takeIf { it.isNotBlank() },
            )
            if (names.any { titlesMatch(it, query) }) {
                return@cached obj.optInt("id", 0).takeIf { it > 0 }
            }
        }
        null
    }

    private data class AlEpisodeTiming(val ordinal: Int, val duration: Double?, val opStart: Double?, val opStop: Double?, val edStart: Double?, val edStop: Double?)

    private suspend fun fromAniliberty(releaseId: Long, episode: Int, duration: Double): SkipSegments? {
        val list = cached("al-rel:$releaseId", HIT_TTL_MS) {
            val text = getText("$ANILIBERTY/anime/releases/$releaseId") ?: return@cached null
            val eps = JSONObject(text).optJSONArray("episodes") ?: return@cached null
            val out = mutableListOf<AlEpisodeTiming>()
            for (i in 0 until eps.length()) {
                val obj = eps.optJSONObject(i) ?: continue
                val op = obj.optJSONObject("opening")
                val ed = obj.optJSONObject("ending")
                out += AlEpisodeTiming(
                    ordinal = obj.optInt("ordinal", -1),
                    duration = obj.optDouble("duration").takeIf { !it.isNaN() && it > 0 },
                    opStart = op?.optNullableDouble("start"),
                    opStop = op?.optNullableDouble("stop"),
                    edStart = ed?.optNullableDouble("start"),
                    edStop = ed?.optNullableDouble("stop"),
                )
            }
            out.takeIf { it.isNotEmpty() }
        } ?: return null
        val item = list.firstOrNull { it.ordinal == episode } ?: return null
        if (!lengthFits(item.duration, duration)) return null
        return SkipSegments(
            intro = segment(item.opStart, item.opStop, duration, Kind.INTRO),
            credits = if (item.edStart != null) segment(item.edStart, item.edStop, duration, Kind.CREDITS) else null,
        )
    }

    private data class AniSkipEntry(val type: String, val start: Double?, val end: Double?, val length: Double?)

    private suspend fun fromAniskip(mal: Int, episode: Int, duration: Double): SkipSegments? {
        suspend fun read(length: Int): List<AniSkipEntry>? = cached("aniskip:$mal:$episode:$length", HIT_TTL_MS) {
            val types = listOf("op", "ed", "mixed-op", "mixed-ed", "recap").joinToString("&") { "types[]=$it" }
            val text = getText("$ANISKIP/skip-times/$mal/$episode?$types&episodeLength=$length") ?: return@cached null
            val root = JSONObject(text)
            if (!root.optBoolean("found", false)) return@cached null
            val results = root.optJSONArray("results") ?: return@cached null
            val out = mutableListOf<AniSkipEntry>()
            for (i in 0 until results.length()) {
                val obj = results.optJSONObject(i) ?: continue
                val interval = obj.optJSONObject("interval") ?: continue
                out += AniSkipEntry(
                    type = obj.optString("skipType", ""),
                    start = interval.optNullableDouble("startTime"),
                    end = interval.optNullableDouble("endTime"),
                    length = obj.optNullableDouble("episodeLength"),
                )
            }
            out.takeIf { it.isNotEmpty() }
        }
        val rounded = if (duration > 0.0) duration.roundToInt() else 0
        var results = read(rounded)
        if (results == null && rounded > 0) results = read(0)
        if (results == null) return null
        val usable = results.filter { lengthFits(it.length, duration) }
        fun pick(vararg kinds: String) = usable.firstOrNull { it.type in kinds }
        val op = pick("op", "mixed-op")
        val ed = pick("ed", "mixed-ed")
        val recap = pick("recap")
        return SkipSegments(
            intro = op?.let { segment(it.start, it.end, duration, Kind.INTRO) },
            recap = recap?.let { segment(it.start, it.end, duration, Kind.RECAP) },
            credits = ed?.let { segment(it.start, it.end, duration, Kind.CREDITS) },
        )
    }

    private data class RawPair(val start: Double?, val end: Double?)
    private data class TidEntry(val intro: RawPair?, val recap: RawPair?, val credits: RawPair?)

    private suspend fun fromTheIntroDb(tvdb: Int?, tmdb: Long?, imdb: String?, season: Int, episode: Int, duration: Double): SkipSegments? {
        val ids = listOfNotNull(
            tvdb?.let { "tvdb_id=$it" },
            tmdb?.let { "tmdb_id=$it" },
            imdb?.let { "imdb_id=${encode(it)}" },
        )
        if (ids.isEmpty()) return null
        var data: TidEntry? = null
        for (id in ids) {
            data = cached("tid:$id:$season:$episode", HIT_TTL_MS) {
                val text = getText("$THEINTRODB/media?$id&season=$season&episode=$episode") ?: return@cached null
                val body = JSONObject(text)
                if (body.has("code") && !body.isNull("code")) return@cached null
                fun firstPair(key: String): RawPair? {
                    val arr = body.optJSONArray(key) ?: return null
                    if (arr.length() == 0) return null
                    val obj = arr.optJSONObject(0) ?: return null
                    return RawPair(obj.optNullableDouble("start_ms")?.div(1000.0), obj.optNullableDouble("end_ms")?.div(1000.0))
                }
                val entry = TidEntry(firstPair("intro"), firstPair("recap"), firstPair("credits"))
                if (entry.intro != null || entry.recap != null || entry.credits != null) entry else null
            }
            if (data != null) break
        }
        val d = data ?: return null
        return SkipSegments(
            intro = d.intro?.let { segment(it.start, it.end, duration, Kind.INTRO) },
            recap = d.recap?.let { segment(it.start, it.end, duration, Kind.RECAP) },
            credits = d.credits?.let { segment(it.start, it.end, duration, Kind.CREDITS) },
        )
    }

    private suspend fun fromTheIntroDbFilm(tmdb: Long?, imdb: String?, duration: Double): SkipSegments? {
        val ids = listOfNotNull(tmdb?.let { "tmdb_id=$it" }, imdb?.let { "imdb_id=${encode(it)}" })
        if (ids.isEmpty()) return null
        for (id in ids) {
            val credits = cached("tid-film:$id", HIT_TTL_MS) {
                val text = getText("$THEINTRODB/media?$id") ?: return@cached null
                val body = JSONObject(text)
                if (body.has("code") && !body.isNull("code")) return@cached null
                val type = body.optString("type", "")
                if (type.isNotEmpty() && type != "movie") return@cached null
                val arr = body.optJSONArray("credits") ?: return@cached null
                if (arr.length() == 0) return@cached null
                val obj = arr.optJSONObject(0) ?: return@cached null
                RawPair(obj.optNullableDouble("start_ms")?.div(1000.0), obj.optNullableDouble("end_ms")?.div(1000.0))
            }
            if (credits != null) {
                val seg = segment(credits.start, credits.end, duration, Kind.FILM_CREDITS)
                if (seg != null) return SkipSegments(credits = seg)
            }
        }
        return null
    }

    private suspend fun fromIntroDb(imdb: String?, season: Int, episode: Int, duration: Double): SkipSegments? {
        if (imdb == null) return null
        val d = cached("introdb:$imdb:$season:$episode", HIT_TTL_MS) {
            val text = getText("$INTRODB/segments?imdb_id=${encode(imdb)}&season=$season&episode=$episode") ?: return@cached null
            val body = JSONObject(text)
            fun pick(key: String): RawPair? {
                val obj = body.optJSONObject(key) ?: return null
                return RawPair(obj.optNullableDouble("start_sec"), obj.optNullableDouble("end_sec"))
            }
            val entry = TidEntry(pick("intro"), pick("recap"), pick("outro"))
            if (entry.intro != null || entry.recap != null || entry.credits != null) entry else null
        } ?: return null
        return SkipSegments(
            intro = d.intro?.let { segment(it.start, it.end, duration, Kind.INTRO) },
            recap = d.recap?.let { segment(it.start, it.end, duration, Kind.RECAP) },
            credits = d.credits?.let { segment(it.start, it.end, duration, Kind.CREDITS) },
        )
    }

    @Suppress("UNCHECKED_CAST")
    private suspend fun <T : Any> cached(key: String, ttlMs: Long, load: suspend () -> T?): T? {
        val now = System.currentTimeMillis()
        synchronized(cache) {
            val hit = cache[key]
            if (hit != null && hit.expiresAt > now) return hit.value as T?
        }
        val value = load()
        synchronized(cache) {
            cache[key] = CacheEntry(value, now + if (value == null) MISS_TTL_MS else ttlMs)
        }
        return value
    }

    private suspend fun getText(url: String): String? = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url).header("Accept", "application/json").build()
        client.newCall(req).execute().use { resp ->
            if (resp.code == 404) return@withContext null
            if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code}")
            resp.body.string()
        }
    }

    private suspend inline fun <T> safe(block: () -> T): T? = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        null
    }

    private fun encode(v: String): String = URLEncoder.encode(v, "UTF-8").replace("+", "%20")

    private fun JSONObject.optNullableDouble(key: String): Double? {
        if (!has(key) || isNull(key)) return null
        return optDouble(key).takeIf { !it.isNaN() && it.isFinite() }
    }

    private enum class Kind { INTRO, RECAP, CREDITS, FILM_CREDITS }

    companion object {
        private const val ANILIBERTY = "https://api.anilibria.app/api/v1"
        private const val ANISKIP = "https://api.aniskip.com/v2"
        private const val THEINTRODB = "https://api.theintrodb.org/v4"
        private const val INTRODB = "https://api.introdb.app"
        private const val ARM = "https://arm.haglund.dev/api/v2"
        private const val SHIKIMORI = "https://shikimori.io/api"

        private const val LENGTH_TOLERANCE_SEC = 20.0
        private const val FILM_CREDITS_MAX_SEC = 1800.0
        private const val REQUEST_TIMEOUT_MS = 7_000L
        private const val HIT_TTL_MS = 60 * 60 * 1000L
        private const val MISS_TTL_MS = 10 * 60 * 1000L
        private const val ID_TTL_MS = 6 * 60 * 60 * 1000L
        private const val CACHE_SIZE = 64

        internal fun lengthFits(reference: Double?, duration: Double): Boolean {
            if (reference == null || reference <= 0.0 || duration <= 0.0) return true
            return abs(reference - duration) <= LENGTH_TOLERANCE_SEC
        }

        internal fun normalizeTitle(value: String?): String = (value ?: "")
            .lowercase()
            .replace('ё', 'е')
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()

        internal fun titlesMatch(a: String?, b: String?): Boolean {
            val x = normalizeTitle(a)
            val y = normalizeTitle(b)
            return x.isNotEmpty() && y.isNotEmpty() && (x == y || (x.length > 5 && y.startsWith(x)) || (y.length > 5 && x.startsWith(y)))
        }

        private fun segment(start: Double?, end: Double?, duration: Double, kind: Kind): SkipSegment? {
            val fromRaw = when {
                start != null && start.isFinite() -> start
                kind == Kind.INTRO || kind == Kind.RECAP -> 0.0
                else -> return null
            }
            val toRaw = when {
                end != null && end.isFinite() -> end
                duration > 0.0 -> duration
                else -> return null
            }
            val from = fromRaw.coerceAtLeast(0.0)
            val to = if (duration > 0.0) min(toRaw, duration) else toRaw
            val length = to - from
            val maxLen = when (kind) {
                Kind.FILM_CREDITS -> FILM_CREDITS_MAX_SEC
                Kind.CREDITS -> 600.0
                Kind.INTRO, Kind.RECAP -> 240.0
            }
            if (length < 5.0 || length > maxLen) return null
            val isCredits = kind == Kind.CREDITS || kind == Kind.FILM_CREDITS
            if (duration > 0.0) {
                if (isCredits && from < duration * 0.5) return null
                if (!isCredits && from > duration * 0.5) return null
            }
            return SkipSegment(kotlin.math.round(from * 10.0) / 10.0, kotlin.math.round(to * 10.0) / 10.0)
        }
    }
}
