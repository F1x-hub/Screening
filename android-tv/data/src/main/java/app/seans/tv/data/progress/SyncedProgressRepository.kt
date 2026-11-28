package app.seans.tv.data.progress

import android.util.Log
import app.seans.tv.data.store.Clock
import app.seans.tv.data.store.DocumentStore
import app.seans.tv.data.store.ServerTimestamp
import app.seans.tv.data.store.Values
import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.PlaybackPosition
import app.seans.tv.model.ProgressRepository
import app.seans.tv.model.TitleRef
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

private const val TAG = "SeansProgressSync"

/**
 * Progress shared with the extension through `watchProgress/{uid}_{kpId}`: one small document per
 * title holding only the current position (season, episode, seconds), overwritten when the episode
 * changes. The TV keeps its fuller local store ([SeansProgressRepository], with per-episode marks
 * for Details); the cloud copy is the meeting point.
 *
 * - [save] writes locally, then sends the merged current position (the player's 15 s throttle and
 *   flushes decide how often); an unchanged position is not sent again.
 * - [latestFor] and [get] first take a newer cloud position of that title into the local store
 *   (at most [PULL_TIMEOUT_MS] of waiting), so «Смотреть» continues where the extension stopped.
 * - [recent] and [pullAll] take every newer cloud position of the user (at most every
 *   [FULL_PULL_GAP_MS]).
 * Newer means a later server `updatedAt` than the local write, and a 0 never replaces a real
 * position of the same episode. Without a signed-in user nothing leaves the TV.
 */
class SyncedProgressRepository internal constructor(
    private val local: SeansProgressRepository,
    private val store: DocumentStore,
    private val uid: () -> String?,
    private val scope: CoroutineScope,
    private val clock: Clock,
    /** Logcat in the app; a no-op in JVM tests, where `android.util.Log` is not available. */
    private val log: (String) -> Unit = { Log.i(TAG, it) },
) : ProgressRepository {
    private val lastPushed = ConcurrentHashMap<String, String>()
    private val pullLock = Mutex()
    @Volatile private var lastFullPullAt = 0L
    @Volatile private var lastFullPullUid: String? = null

    override suspend fun get(ref: TitleRef, episode: EpisodeKey?): PlaybackPosition? {
        pullOne(ref)
        return local.get(ref, episode)
    }

    override suspend fun latestFor(ref: TitleRef): PlaybackPosition? {
        pullOne(ref)
        return local.latestFor(ref)
    }

    override suspend fun episodesOf(ref: TitleRef): Map<EpisodeKey, PlaybackPosition> = local.episodesOf(ref)

    override suspend fun save(position: PlaybackPosition) {
        local.save(position)
        val user = uid() ?: return
        // The merged record: a 0 kept off a real position, completion kept for the episode.
        val merged = local.latestFor(position.ref) ?: return
        scope.launch { push(user, merged) }
    }

    override fun recent(limit: Int): Flow<List<PlaybackPosition>> =
        local.recent(limit).onStart { scope.launch { pullAll() } }

    /** Takes every newer cloud position of the signed-in user into the local store. */
    suspend fun pullAll(force: Boolean = false) {
        val user = uid() ?: return
        pullLock.withLock {
            val now = clock.nowMs()
            if (!force && user == lastFullPullUid && now - lastFullPullAt < FULL_PULL_GAP_MS) return
            val docs = withTimeoutOrNull(FULL_PULL_TIMEOUT_MS) {
                runCatching { store.whereEqual(COLLECTION, "userId", user) }
                    .onFailure { if (it is CancellationException) throw it; log("pull failed: ${it.message}") }
                    .getOrNull()
            } ?: return
            lastFullPullUid = user
            lastFullPullAt = now
            docs.forEach { doc -> parse(doc.data)?.let { applyIfNewer(it) } }
        }
    }

    private suspend fun pullOne(ref: TitleRef) {
        val user = uid() ?: return
        val data = withTimeoutOrNull(PULL_TIMEOUT_MS) {
            runCatching { store.get(COLLECTION, docId(user, ref.kinopoiskId)) }
                .onFailure { if (it is CancellationException) throw it; log("pull failed: ${it.message}") }
                .getOrNull()
        } ?: return
        parse(data, ref)?.let { applyIfNewer(it) }
    }

    private suspend fun applyIfNewer(cloud: PlaybackPosition) {
        if (!isNewer(cloud, local.latestFor(cloud.ref))) return
        local.save(cloud)
        log("took ${cloud.ref.kinopoiskId} ${cloud.episode?.storageKey() ?: "film"} at ${cloud.positionMs / 1000}s from the cloud")
    }

    private suspend fun push(user: String, position: PlaybackPosition) {
        val kp = position.ref.kinopoiskId
        val id = docId(user, kp)
        val seconds = position.positionMs / 1000
        val duration = (position.durationMs / 1000).takeIf { it > 0 }
        val provider = position.providerKey?.take(MAX_PROVIDER)
        val fingerprint = listOf(position.episode?.season, position.episode?.episode, seconds, duration, position.completed, provider).joinToString("|")
        if (lastPushed[id] == fingerprint) return
        lastPushed[id] = fingerprint
        val series = position.episode != null || position.ref.mediaType == MediaType.SERIES
        val data = mapOf(
            "userId" to user,
            "movieId" to kp,
            "mediaType" to if (series) SeansProgressRepository.SERIES_VALUE else "movie",
            "season" to position.episode?.season,
            "episode" to position.episode?.episode,
            "timestamp" to seconds.coerceAtLeast(0),
            "duration" to duration,
            "completed" to position.completed,
            "providerId" to provider,
            "updatedAt" to ServerTimestamp,
            "schemaVersion" to 1,
        )
        try {
            store.set(COLLECTION, id, data, merge = false)
            log("sent $kp ${position.episode?.storageKey() ?: "film"} at ${seconds}s")
        } catch (e: CancellationException) {
            lastPushed.remove(id)
            throw e
        } catch (e: Exception) {
            lastPushed.remove(id)
            log("push failed: ${e.message}")
        }
    }

    internal companion object {
        const val COLLECTION = "watchProgress"
        const val PULL_TIMEOUT_MS = 2_500L
        const val FULL_PULL_TIMEOUT_MS = 5_000L
        const val FULL_PULL_GAP_MS = 30_000L
        const val MAX_PROVIDER = 40

        fun docId(uid: String, kinopoiskId: Long) = "${uid}_$kinopoiskId"

        /** A `watchProgress` document as a position; null when it is malformed. */
        fun parse(data: Map<String, Any?>, known: TitleRef? = null): PlaybackPosition? {
            val kp = Values.long(data["movieId"]) ?: return null
            val mediaType = if (data["mediaType"] == SeansProgressRepository.SERIES_VALUE) MediaType.SERIES else MediaType.MOVIE
            val ref = known?.takeIf { it.kinopoiskId == kp } ?: TitleRef.ofOrNull(kp, mediaType) ?: return null
            val episode = EpisodeKey.ofOrNull(Values.int(data["season"]), Values.int(data["episode"]))
            if (mediaType == MediaType.SERIES && episode == null) return null
            val updatedAt = Values.millis(data["updatedAt"]) ?: return null
            return PlaybackPosition(
                ref = ref,
                episode = episode,
                positionMs = (Values.long(data["timestamp"]) ?: 0L).coerceAtLeast(0) * 1000,
                durationMs = (Values.long(data["duration"]) ?: 0L).coerceAtLeast(0) * 1000,
                updatedAt = updatedAt,
                completed = Values.bool(data["completed"]) ?: false,
                providerKey = Values.string(data["providerId"]),
            )
        }

        /** The extension's `isCloudProgressNewer`: later, different, and never a 0 over a real position. */
        fun isNewer(cloud: PlaybackPosition, local: PlaybackPosition?): Boolean {
            if (cloud.updatedAt <= 0) return false
            if (local == null) return true
            if (cloud.updatedAt <= local.updatedAt) return false
            val sameEpisode = cloud.episode == local.episode
            val cloudSec = cloud.positionMs / 1000
            val localSec = local.positionMs / 1000
            if (sameEpisode && cloudSec == localSec && cloud.completed == local.completed) return false
            if (sameEpisode && cloudSec <= 0 && localSec > 0 && !cloud.completed) return false
            return true
        }
    }
}
