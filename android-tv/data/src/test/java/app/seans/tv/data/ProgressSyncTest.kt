package app.seans.tv.data

import app.seans.tv.data.progress.SeansProgressRepository
import app.seans.tv.data.progress.SyncedProgressRepository
import app.seans.tv.data.store.Clock
import app.seans.tv.data.store.ServerTimestamp
import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.PlaybackPosition
import app.seans.tv.model.TitleRef
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** `watchProgress` sync: one current-position document per title, shared with the extension. */
class ProgressSyncTest {
    @get:Rule val tmp = TemporaryFolder()

    private val series = TitleRef(412344, MediaType.SERIES)
    private val film = TitleRef(301, MediaType.MOVIE)
    private val store = FakeDocumentStore()

    private fun TestScope.repo(uid: String? = "u1") = SyncedProgressRepository(
        local = SeansProgressRepository(tmp.root),
        store = store,
        uid = { uid },
        scope = this,
        clock = Clock { 1_000_000 },
        log = {},
    )

    private fun pos(ref: TitleRef, episode: EpisodeKey?, seconds: Long, at: Long, completed: Boolean = false) =
        PlaybackPosition(ref, episode, seconds * 1000, 2_700_000, at, completed, "seasonvar")

    private fun cloud(kp: Long, season: Int?, episode: Int?, seconds: Long, updatedAt: Long, mediaType: String = "tv-series") = mapOf(
        "userId" to "u1", "movieId" to kp, "mediaType" to mediaType, "season" to season, "episode" to episode,
        "timestamp" to seconds, "duration" to 2700L, "completed" to false, "providerId" to "collaps",
        "updatedAt" to updatedAt, "schemaVersion" to 1,
    )

    @Test fun `a save overwrites the one cloud document with the current episode`() = runTest {
        val repo = repo()
        repo.save(pos(series, EpisodeKey(2, 3), 600, at = 10))
        advanceUntilIdle()
        repo.save(pos(series, EpisodeKey(2, 5), 170, at = 20))
        advanceUntilIdle()

        val doc = store["watchProgress/u1_412344"]!!
        assertEquals(2, doc["season"])
        assertEquals(5, doc["episode"])
        assertEquals(170L, doc["timestamp"])
        assertEquals("tv-series", doc["mediaType"])
        assertTrue(doc["updatedAt"] === ServerTimestamp)
        assertFalse("no per-episode history in the cloud", doc.containsKey("episodes"))
        assertEquals(1, store.docs.value.keys.count { it.startsWith("watchProgress/") })
    }

    @Test fun `an unchanged position is not sent again`() = runTest {
        val repo = repo()
        repo.save(pos(film, null, 1200, at = 10))
        advanceUntilIdle()
        repo.save(pos(film, null, 1200, at = 25))
        advanceUntilIdle()
        assertEquals(1, store.writes.size)
        assertEquals(null, store["watchProgress/u1_301"]!!["episode"])
    }

    @Test fun `a guest writes nothing to the cloud`() = runTest {
        val repo = repo(uid = null)
        repo.save(pos(film, null, 1200, at = 10))
        advanceUntilIdle()
        assertTrue(store.writes.isEmpty())
        assertEquals(1_200_000L, repo.latestFor(film)!!.positionMs)
    }

    @Test fun `a newer position from the extension wins when the title opens`() = runTest {
        val repo = repo()
        repo.save(pos(series, EpisodeKey(2, 3), 600, at = 10))
        advanceUntilIdle()
        store.put("watchProgress", "u1_412344", cloud(412344, 2, 7, 95, updatedAt = 50))

        val latest = repo.latestFor(series)!!
        assertEquals(EpisodeKey(2, 7), latest.episode)
        assertEquals(95_000L, latest.positionMs)
    }

    @Test fun `an older cloud position does not replace the TV's`() = runTest {
        val repo = repo()
        store.put("watchProgress", "u1_412344", cloud(412344, 2, 1, 95, updatedAt = 5))
        repo.save(pos(series, EpisodeKey(2, 5), 170, at = 20))
        advanceUntilIdle()
        store.put("watchProgress", "u1_412344", cloud(412344, 2, 1, 95, updatedAt = 5))

        assertEquals(EpisodeKey(2, 5), repo.latestFor(series)!!.episode)
    }

    @Test fun `a 0 from the cloud never replaces a real position of the same episode`() = runTest {
        val local = pos(series, EpisodeKey(1, 2), 400, at = 10)
        val zero = local.copy(positionMs = 0, updatedAt = 99)
        assertFalse(SyncedProgressRepository.isNewer(zero, local))
        assertTrue(SyncedProgressRepository.isNewer(zero.copy(episode = EpisodeKey(1, 3)), local))
    }

    @Test fun `recent takes every newer cloud title in`() = runTest {
        val repo = repo()
        store.put("watchProgress", "u1_412344", cloud(412344, 2, 5, 170, updatedAt = 50))
        store.put("watchProgress", "u1_301", cloud(301, null, null, 900, updatedAt = 60, mediaType = "movie"))
        store.put("watchProgress", "u2_999", cloud(999, null, null, 900, updatedAt = 60, mediaType = "movie") + ("userId" to "u2"))

        repo.pullAll(force = true)

        assertEquals(EpisodeKey(2, 5), repo.latestFor(series)!!.episode)
        assertEquals(900_000L, repo.latestFor(film)!!.positionMs)
        assertNull(repo.latestFor(TitleRef(999, MediaType.MOVIE)))
    }

    @Test fun `a malformed document is skipped`() {
        assertNull(SyncedProgressRepository.parse(mapOf("movieId" to 0L, "updatedAt" to 5L)))
        assertNull(SyncedProgressRepository.parse(cloud(412344, null, null, 10, updatedAt = 5)))
        assertNull(SyncedProgressRepository.parse(cloud(412344, 1, 1, 10, updatedAt = 5) - "updatedAt"))
    }
}
