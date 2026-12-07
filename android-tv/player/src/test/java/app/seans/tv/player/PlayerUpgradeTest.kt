package app.seans.tv.player

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import app.seans.tv.model.EpisodeInfo
import app.seans.tv.model.EpisodeKey
import app.seans.tv.model.MediaType
import app.seans.tv.model.PlaybackRequest
import app.seans.tv.model.ProviderId
import app.seans.tv.model.SeasonInfo
import app.seans.tv.model.SelectionReason
import app.seans.tv.model.SkipSegment
import app.seans.tv.model.SkipSegments
import app.seans.tv.model.SourceEvent
import app.seans.tv.model.SourceOption
import app.seans.tv.model.TitleRef
import app.seans.tv.model.TitleSummary
import app.seans.tv.player.engine.NightAudioProcessor
import app.seans.tv.player.progress.ProgressWriter
import app.seans.tv.player.session.CreditsSkipMode
import app.seans.tv.player.session.InMemoryPlayerPreferences
import app.seans.tv.player.session.IntroSkipMode
import app.seans.tv.player.session.PlayerSession
import app.seans.tv.player.session.SourcePicker
import app.seans.tv.player.session.StallAction
import app.seans.tv.player.session.StallWatch
import app.seans.tv.player.skip.SkipKind
import app.seans.tv.player.skip.SkipLookupRequest
import app.seans.tv.player.skip.SkipPolicy
import app.seans.tv.player.skip.SkipSegmentsProvider
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerUpgradeTest {
    @Test
    fun `source picker follows extension kind-aware priority order`() {
        val animePicker = SourcePicker(null, null, EpisodeKey(1, 1), isAnime = true, isFilm = false)
        listOf(ProviderId.SEASONVAR, ProviderId.COLLAPS, ProviderId.KODIK, ProviderId.DREAMCAST, ProviderId.ANILIBERTY, ProviderId.ANIMEVOST, ProviderId.ANIMEGO)
            .forEach { animePicker.onEvent(SourceEvent.Found(SourceOption(it, handle = it.key))) }
        animePicker.onEvent(SourceEvent.Done)
        assertEquals(
            listOf(
                ProviderId.ANILIBERTY,
                ProviderId.DREAMCAST,
                ProviderId.KODIK,
                ProviderId.ANIMEVOST,
                ProviderId.ANIMEGO,
                ProviderId.COLLAPS,
                ProviderId.SEASONVAR,
            ),
            animePicker.options.map { it.providerId },
        )

        val seriesPicker = SourcePicker(null, null, EpisodeKey(1, 1), isAnime = false, isFilm = false)
        listOf(ProviderId.SEASONVAR, ProviderId.KODIK, ProviderId.COLLAPS).forEach {
            seriesPicker.onEvent(SourceEvent.Found(SourceOption(it, handle = it.key)))
        }
        seriesPicker.onEvent(SourceEvent.Done)
        assertEquals(listOf(ProviderId.COLLAPS, ProviderId.KODIK, ProviderId.SEASONVAR), seriesPicker.options.map { it.providerId })
    }

    @Test
    fun `night audio processor passes PCM untouched when disabled, compresses peaks and lifts dialogue when enabled`() {
        val processor = NightAudioProcessor()
        processor.configure(AudioProcessor.AudioFormat(48_000, 2, C.ENCODING_PCM_16BIT))
        processor.flush()

        fun processTone(amplitude: Short, enabled: Boolean, frames: Int = 2048): Short {
            processor.enabled = enabled
            processor.flush()
            val input = ByteBuffer.allocateDirect(frames * 4).order(ByteOrder.nativeOrder())
            repeat(frames * 2) { input.putShort(amplitude) }
            input.flip()
            processor.queueInput(input)
            val output = processor.output
            // Read the settled sample near the end of the buffer.
            return output.getShort((frames - 1) * 4)
        }

        // Bypass leaves signal identical.
        assertEquals(1200.toShort(), processTone(1200, enabled = false))

        // Quiet dialogue (~-35 dB, amplitude 600) is lifted by ~1.55x.
        val quietOut = abs(processTone(600, enabled = true).toInt())
        assertTrue("expected quiet sample lifted above 850, got $quietOut", quietOut in 850..1000)

        // Loud peak (~-1 dB, amplitude 29000) is compressed and stays well within Short range without clipping.
        val loudOut = abs(processTone(29000, enabled = true).toInt())
        assertTrue("expected loud sample compressed below 18000, got $loudOut", loudOut in 4000..18000)
    }

    @Test
    fun `skip policy decides intro, credits countdown, near-end fallback and chapter cuts`() {
        val segs = SkipSegments(
            intro = SkipSegment(90.0, 180.0),
            credits = SkipSegment(1320.0, 1420.0),
        )
        assertNull(SkipPolicy.decide(50.0, 1440.0, segs, hasNext = true, IntroSkipMode.BUTTON, CreditsSkipMode.COUNTDOWN, emptySet()))
        val intro = SkipPolicy.decide(88.0, 1440.0, segs, hasNext = true, IntroSkipMode.BUTTON, CreditsSkipMode.COUNTDOWN, emptySet())
        assertEquals(SkipKind.INTRO, intro?.kind)
        assertEquals(180.0, intro?.targetSec)

        val credits = SkipPolicy.decide(1325.0, 1440.0, segs, hasNext = true, IntroSkipMode.BUTTON, CreditsSkipMode.COUNTDOWN, emptySet())
        assertEquals(SkipKind.CREDITS_NEXT, credits?.kind)

        val nearEnd = SkipPolicy.decide(1350.0, 1440.0, null, hasNext = true, IntroSkipMode.BUTTON, CreditsSkipMode.COUNTDOWN, emptySet())
        assertEquals(SkipKind.NEAR_END_NEXT, nearEnd?.kind)

        assertEquals("Опенинг", SkipPolicy.chapterLabelAt(100.0, segs, isAnime = true))
        assertEquals("Заставка", SkipPolicy.chapterLabelAt(100.0, segs, isAnime = false))
        assertEquals(4, SkipPolicy.chapterCuts(segs, 1440.0).size)
    }

    @Test
    fun `stall watch detects single 8 s stall for step-down and 20 s stall for stuck failover`() {
        var now = 0L
        val watch = StallWatch { now }
        watch.onLoad()
        watch.onPlaying()
        watch.onBuffering()
        now += 8_000
        assertEquals(StallAction.STEP_DOWN, watch.check(canStepDown = true))

        watch.onLoad()
        watch.onPlaying()
        watch.onBuffering()
        now += 19_000
        assertEquals(StallAction.NONE, watch.check(canStepDown = false))
        now += 1_000
        assertEquals(StallAction.STUCK, watch.check(canStepDown = false))
    }

    @Test
    fun `session offers skip intro, supports auto-skip, prewarms next episode and persists night audio`() = runTest {
        val ref = TitleRef(1236063, MediaType.SERIES)
        val seasons = listOf(SeasonInfo(1, (1..4).map { EpisodeInfo(EpisodeKey(1, it), "Ep $it") }))
        val al = SourceOption(ProviderId.ANILIBERTY, handle = "al", seasons = seasons)
        val resolver = FakeResolver(listOf(SourceEvent.Found(al), SourceEvent.Done))
        val engine = FakeEngine()
        val progress = FakeProgress()
        val prefs = InMemoryPlayerPreferences()
        val skipProvider = object : SkipSegmentsProvider {
            override suspend fun fetch(request: SkipLookupRequest) = SkipSegments(
                intro = SkipSegment(90.0, 180.0),
                credits = SkipSegment(1320.0, 1420.0),
            )
        }
        val request = PlaybackRequest(
            TitleSummary(ref, "Jujutsu Kaisen", genres = listOf("аниме")),
            EpisodeKey(1, 1),
            SelectionReason.EPISODE_PICK,
        )
        val session = PlayerSession(
            request = request,
            sources = resolver,
            progress = progress,
            catalog = null,
            engine = engine,
            scope = backgroundScope,
            writer = ProgressWriter(backgroundScope, { testScheduler.currentTime }) { progress.save(it) },
            elapsed = { testScheduler.currentTime },
            skipService = skipProvider,
            prefs = prefs,
        )
        session.onStart()
        runCurrent()
        engine.ready(1_440_000L)
        runCurrent()

        // Night audio and playback speed
        session.setNightAudio(true)
        assertTrue(engine.nightAudio)
        assertTrue(prefs.nightAudio)
        session.setSpeed(1.25f)
        assertEquals(1.25f, engine.speed, 0.001f)

        // Move into opening -> skip button appears, performSkip jumps to 180 s
        engine.positionMs = 95_000L
        advanceTimeBy(1_100)
        assertEquals(SkipKind.INTRO, session.state.value.skipPrompt?.kind)
        assertEquals("Опенинг", session.state.value.chapterLabel)
        assertTrue(session.performSkip())
        assertEquals(180_000L, engine.seeks.last())
        assertNull(session.state.value.skipPrompt)

        // Enter final 2.5 minutes -> next episode (1x02) gets prewarmed in background
        engine.positionMs = 1_300_000L
        advanceTimeBy(1_100)
        runCurrent()
        assertEquals("ep 1x01 + prewarmed 1x02", 2, resolver.resolves.size)
        assertEquals(EpisodeKey(1, 2), resolver.resolves.last().second)

        // Switching to next episode reuses the prewarmed stream without a third resolve call!
        session.nextEpisode()
        runCurrent()
        assertEquals("prewarmed stream reused with no extra resolve", 2, resolver.resolves.size)
        assertEquals(EpisodeKey(1, 2), engine.loads.last().episode)
        session.close()
    }
}
