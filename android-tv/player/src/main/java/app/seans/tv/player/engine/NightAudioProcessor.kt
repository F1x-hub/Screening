package app.seans.tv.player.engine

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.tanh

/**
 * In-process PCM dynamics compressor for «Ночной звук» (Night audio), matching the extension's
 * Web Audio API `DynamicsCompressorNode` (`threshold = -26 dB`, `knee = 18 dB`, `ratio = 6:1`,
 * `attack = 5 ms`, `release = 250 ms`, `makeupGain = 1.55x`).
 *
 * Runs directly on Media3's decoded 16-bit PCM stream inside `DefaultAudioSink`: works reliably on
 * every Android TV SoC (including MediaTek HALs where system `DynamicsProcessing` can be ignored),
 * uses negligible memory (< 4 KB), and can be toggled live without interrupting playback.
 */
@UnstableApi
internal class NightAudioProcessor : BaseAudioProcessor() {
    @Volatile
    var enabled: Boolean = false

    private var envelopeDb: Double = FLOOR_DB
    private var attackCoeff: Double = 0.0
    private var releaseCoeff: Double = 0.0

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT || inputAudioFormat.sampleRate <= 0 || inputAudioFormat.channelCount <= 0) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        val sr = inputAudioFormat.sampleRate.toDouble()
        attackCoeff = exp(-1.0 / (ATTACK_SEC * sr))
        releaseCoeff = exp(-1.0 / (RELEASE_SEC * sr))
        return inputAudioFormat
    }

    override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
        envelopeDb = FLOOR_DB
    }

    override fun onReset() {
        envelopeDb = FLOOR_DB
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return

        val out = replaceOutputBuffer(remaining)
        if (!enabled) {
            out.put(inputBuffer)
            out.flip()
            return
        }

        val channels = inputAudioFormat.channelCount
        val bytesPerFrame = channels * 2
        val frames = remaining / bytesPerFrame
        var env = envelopeDb
        val att = attackCoeff
        val rel = releaseCoeff

        for (frame in 0 until frames) {
            val basePos = inputBuffer.position()
            var peak = 0f
            for (ch in 0 until channels) {
                val sample = inputBuffer.getShort(basePos + ch * 2).toFloat() / 32768f
                val absSample = abs(sample)
                if (absSample > peak) peak = absSample
            }

            val inputDb = if (peak > 1e-6f) 20.0 * log10(peak.toDouble()) else FLOOR_DB
            env = if (inputDb > env) {
                att * env + (1.0 - att) * inputDb
            } else {
                rel * env + (1.0 - rel) * inputDb
            }

            val gainLinear = gainForDb(env) * MAKEUP_GAIN
            for (ch in 0 until channels) {
                val sample = inputBuffer.getShort().toDouble() / 32768.0
                val boosted = sample * gainLinear
                // Soft limiter near full scale so sudden transients never hard-clip.
                val limited = if (abs(boosted) > 0.92) tanh(boosted) else boosted
                val pcm = (limited * 32767.0).toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
                out.putShort(pcm.toShort())
            }
        }

        // Copy any trailing partial-frame bytes untouched (should never happen for PCM16).
        while (inputBuffer.hasRemaining()) {
            out.put(inputBuffer.get())
        }
        envelopeDb = env
        out.flip()
    }

    companion object {
        const val THRESHOLD_DB = -26.0
        const val KNEE_DB = 18.0
        const val RATIO = 6.0
        const val ATTACK_SEC = 0.005
        const val RELEASE_SEC = 0.250
        const val MAKEUP_GAIN = 1.55
        private const val FLOOR_DB = -96.0

        /** Soft-knee gain reduction converted to linear multiplier. */
        internal fun gainForDb(levelDb: Double): Double {
            val halfKnee = KNEE_DB * 0.5
            val over = levelDb - THRESHOLD_DB
            val reductionDb = when {
                over <= -halfKnee -> 0.0
                over >= halfKnee -> over * (1.0 - 1.0 / RATIO)
                else -> {
                    val x = over + halfKnee
                    (1.0 - 1.0 / RATIO) * (x * x) / (2.0 * KNEE_DB)
                }
            }
            return 10.0.pow(-reductionDb / 20.0)
        }
    }
}
