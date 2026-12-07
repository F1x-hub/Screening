package app.seans.tv.player.session

/**
 * Port of `HlsPlaybackFactory.watchStalls`:
 * - When a separate-stream quality ladder can still step down:
 *   two 2.5 s stalls in 2 min, one 8 s stall, 15 s total stalled in 2 min, or initial start > 12 s
 *   triggers [StallAction.STEP_DOWN].
 * - Once no lower step is available (or on a single adaptive stream):
 *   one 20 s stall, 20 s total stalled in 2 min, or initial start > 20 s triggers [StallAction.STUCK],
 *   so the player can fail over to the next source instead of spinning forever.
 *
 * Viewer pauses and seeks never count.
 */
internal enum class StallAction { NONE, STEP_DOWN, STUCK }

internal class StallWatch(private val now: () -> Long) {
    private var started = false
    private var startAt: Long? = null
    private var stallAt: Long? = null
    private data class StallRecord(val endAt: Long, val durationMs: Long)
    private val stalls = ArrayDeque<StallRecord>()

    /** A new URL starts loading and should play. [alreadyStarted] is true when stepping down mid-playback. */
    fun onLoad(alreadyStarted: Boolean = false) {
        started = alreadyStarted
        startAt = if (alreadyStarted) null else now()
        stallAt = null
        stalls.clear()
    }

    fun onPlaying() {
        val t = now()
        stallAt?.let { began ->
            val dur = (t - began).coerceAtLeast(0L)
            if (dur >= STALL_MS) stalls.addLast(StallRecord(t, dur))
        }
        started = true
        startAt = null
        stallAt = null
    }

    /** The viewer paused or seeked: whatever was waiting is not the connection's fault. */
    fun onPauseOrSeek() {
        startAt = null
        stallAt = null
    }

    fun onBuffering() {
        if (started && stallAt == null) stallAt = now()
    }

    fun stop() {
        started = false
        startAt = null
        stallAt = null
        stalls.clear()
    }

    /** Polled about once a second; returns [StallAction.STEP_DOWN], [StallAction.STUCK], or [StallAction.NONE]. */
    fun check(canStepDown: Boolean = true): StallAction {
        val t = now()
        while (stalls.isNotEmpty() && t - stalls.first().endAt > STALL_WINDOW_MS) {
            stalls.removeFirst()
        }
        val activeStallMs = stallAt?.let { (t - it).coerceAtLeast(0L) } ?: 0L
        val totalWindowMs = stalls.sumOf { it.durationMs } + activeStallMs

        if (canStepDown) {
            startAt?.let { if (t - it >= START_LIMIT_MS) return reset(StallAction.STEP_DOWN) }
            if (activeStallMs >= SINGLE_STALL_STEP_MS || totalWindowMs >= WINDOW_STEP_MS) {
                return reset(StallAction.STEP_DOWN)
            }
            val qualified = stalls.size + if (activeStallMs >= STALL_MS) 1 else 0
            if (qualified >= 2) return reset(StallAction.STEP_DOWN)
            return StallAction.NONE
        }

        startAt?.let { if (t - it >= STUCK_LIMIT_MS) return reset(StallAction.STUCK) }
        if (activeStallMs >= STUCK_LIMIT_MS || totalWindowMs >= STUCK_WINDOW_MS) {
            return reset(StallAction.STUCK)
        }
        return StallAction.NONE
    }

    private fun reset(action: StallAction): StallAction {
        stop()
        return action
    }

    companion object {
        const val STALL_MS = 2_500L
        const val SINGLE_STALL_STEP_MS = 8_000L
        const val WINDOW_STEP_MS = 15_000L
        const val STALL_WINDOW_MS = 120_000L
        const val START_LIMIT_MS = 12_000L
        const val STUCK_LIMIT_MS = 20_000L
        const val STUCK_WINDOW_MS = 20_000L
    }
}
