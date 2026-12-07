package app.seans.tv.player.skip

import app.seans.tv.model.SkipSegment
import app.seans.tv.model.SkipSegments
import app.seans.tv.player.session.CreditsSkipMode
import app.seans.tv.player.session.IntroSkipMode
import kotlin.math.min

internal enum class SkipKind {
    INTRO,
    RECAP,
    CREDITS_NEXT,
    CREDITS_SKIP,
    NEAR_END_NEXT;

    /** Dismissal bucket: matches `segmentKey` in `PlayerSkipControls.js`. */
    val bucket: String
        get() = when (this) {
            INTRO -> "intro"
            RECAP -> "recap"
            CREDITS_NEXT, CREDITS_SKIP -> "credits"
            NEAR_END_NEXT -> "near-end"
        }
}

internal data class SkipDecision(
    val kind: SkipKind,
    /** Target time in seconds to seek to, or null when the action opens the next episode. */
    val targetSec: Double?,
)

/**
 * Pure policy port of `PlayerSkipControls.js`: decides what skip or next-episode action to offer
 * at a given moment of playback, and what chapter label the progress bar should show.
 */
internal object SkipPolicy {
    const val PRE_SHOW_SEC = 3.0
    const val COUNTDOWN_SECONDS = 8
    const val FALLBACK_MIN_DURATION_SEC = 600.0
    const val FALLBACK_MAX_SEC = 120.0
    const val FALLBACK_SHARE = 0.08
    const val CREDITS_TAIL_SEC = 45.0

    fun decide(
        timeSec: Double,
        durationSec: Double,
        segments: SkipSegments?,
        hasNext: Boolean,
        introMode: IntroSkipMode,
        creditsMode: CreditsSkipMode,
        dismissed: Set<String>,
    ): SkipDecision? {
        if (!timeSec.isFinite() || timeSec < 0.0) return null
        val total = if (durationSec > 0.0) durationSec else 0.0

        if (introMode != IntroSkipMode.OFF && segments != null) {
            segments.recap?.let { part ->
                if ("recap" !in dismissed && timeSec >= part.startSec - PRE_SHOW_SEC && timeSec < part.endSec - 1.0) {
                    return SkipDecision(SkipKind.RECAP, part.endSec)
                }
            }
            segments.intro?.let { part ->
                if ("intro" !in dismissed && timeSec >= part.startSec - PRE_SHOW_SEC && timeSec < part.endSec - 1.0) {
                    return SkipDecision(SkipKind.INTRO, part.endSec)
                }
            }
        }

        if (creditsMode == CreditsSkipMode.OFF) return null

        val credits = segments?.credits
        if (credits != null && "credits" !in dismissed) {
            val end = if (total > 0.0) min(credits.endSec, total) else credits.endSec
            if (timeSec >= credits.startSec && timeSec < end - 1.0) {
                if (hasNext && (total <= 0.0 || end >= total - CREDITS_TAIL_SEC)) {
                    return SkipDecision(SkipKind.CREDITS_NEXT, null)
                }
                if (total > 0.0 && end < total - 5.0) {
                    return SkipDecision(SkipKind.CREDITS_SKIP, end)
                }
            }
            return null
        }

        if (credits == null && hasNext && total >= FALLBACK_MIN_DURATION_SEC && "near-end" !in dismissed) {
            val from = total - min(FALLBACK_MAX_SEC, total * FALLBACK_SHARE)
            if (timeSec >= from && timeSec < total - 1.0) {
                return SkipDecision(SkipKind.NEAR_END_NEXT, null)
            }
        }
        return null
    }

    fun labelFor(kind: SkipKind, isAnime: Boolean): String = when (kind) {
        SkipKind.INTRO -> if (isAnime) "Пропустить опенинг" else "Пропустить заставку"
        SkipKind.RECAP -> "Пропустить пересказ"
        SkipKind.CREDITS_SKIP -> if (isAnime) "Пропустить эндинг" else "Пропустить титры"
        SkipKind.CREDITS_NEXT, SkipKind.NEAR_END_NEXT -> "Следующая серия"
    }

    /** Chapter name shown next to the elapsed time on the progress bar. */
    fun chapterLabelAt(timeSec: Double, segments: SkipSegments?, isAnime: Boolean): String? {
        if (segments == null || !timeSec.isFinite() || timeSec < 0.0) return null
        if (segments.recap.contains(timeSec)) return "Пересказ"
        if (segments.intro.contains(timeSec)) return if (isAnime) "Опенинг" else "Заставка"
        if (segments.credits.contains(timeSec)) return if (isAnime) "Эндинг" else "Титры"
        return null
    }

    /** Chapter cut fractions in `0f..1f` for drawing segment gaps on the progress bar. */
    fun chapterCuts(segments: SkipSegments?, durationSec: Double): List<Float> {
        if (segments == null || durationSec <= 0.0) return emptyList()
        val points = mutableListOf<Double>()
        fun add(seg: SkipSegment?) {
            if (seg == null) return
            if (seg.startSec > 2.0 && seg.startSec < durationSec - 2.0) points += seg.startSec
            if (seg.endSec > 2.0 && seg.endSec < durationSec - 2.0) points += seg.endSec
        }
        add(segments.recap)
        add(segments.intro)
        add(segments.credits)
        return points.distinct().sorted().map { (it / durationSec).toFloat().coerceIn(0.01f, 0.99f) }
    }

    private fun SkipSegment?.contains(timeSec: Double): Boolean =
        this != null && timeSec >= startSec && timeSec < endSec
}
