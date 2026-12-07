const WHEEL_AUDIO_PATHS = {
    spin: 'src/shared/assets/audio/random-wheel-spin.mp3',
    winner: 'src/shared/assets/audio/random-wheel-winner.mp3'
};
// A season with its own wheel music replaces both tracks while its decor is on.
const SEASONAL_WHEEL_AUDIO_PATHS = {
    newyear: {
        spin: 'src/shared/assets/audio/random-wheel-spin-newyear.ogg',
        winner: 'src/shared/assets/audio/random-wheel-winner-newyear.ogg'
    }
};
const SPIN_FADE_SECONDS = 1.2;

/** Page-local audio: one looping spin or one result cue, tied to the wheel lifecycle. */
export class RandomWheelAudio {
    constructor(volume = 1) {
        this.context = null;
        this.gain = null;
        this.volume = 1;
        this.setVolume(volume);
        this.source = null;
        this.envelope = null;
        this.spinActive = false;
        this.spinDeadline = Infinity;
        this.spinFadeSeconds = SPIN_FADE_SECONDS;
        this.generation = 0;
        this.buffers = new Map();
        this._lastTickMs = 0;
        this._tickNoiseBuffer = null;
    }

    setVolume(volume) {
        if (!Number.isFinite(volume)) return;
        this.volume = Math.max(0, Math.min(1, volume));
        if (this.gain) {
            this.gain.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.015);
        }
    }

    startSpin(durationMs = null) {
        if (!this.spinActive) {
            this.stop();
            this.spinActive = true;
            this.spinDeadline = durationMs === null ? Infinity : performance.now() + durationMs;
            this.spinFadeSeconds = durationMs === null ? SPIN_FADE_SECONDS : Math.min(SPIN_FADE_SECONDS, durationMs / 2000);
            void this._play('spin', this.generation);
        } else if (durationMs !== null) {
            // Keep the music continuous after the marathon server confirms its winner.
            this.spinDeadline = performance.now() + durationMs;
            this.spinFadeSeconds = Math.min(SPIN_FADE_SECONDS, durationMs / 2000);
            if (this.source) this._scheduleSpinEnd(durationMs);
        }
    }

    finish() {
        this.stop();
        void this._play('winner', this.generation);
    }

    /** Ensure AudioContext is ready inside a user gesture (e.g. grabbing the wheel before first spin). */
    unlock() {
        if (this.volume <= 0) return;
        try {
            if (!this.context) {
                if (typeof AudioContext !== 'function') return;
                this.context = new AudioContext();
                this.gain = this.context.createGain();
                this.gain.gain.value = this.volume;
                this.gain.connect(this.context.destination);
            }
            if (this.context.state === 'suspended' && typeof this.context.resume === 'function') {
                this.context.resume().catch(() => {});
            }
        } catch {
            // Audio unlock is optional and must never block wheel interaction.
        }
    }

    /** Synthesize a mechanical peg click that grows deeper and weightier during final suspense. */
    playTick(intensity = 1, suspense = 0) {
        if (this.volume <= 0 || !this.context || !this.gain) return;
        if (this.context.state && this.context.state !== 'running') return;
        const nowMs = performance.now();
        if (nowMs - this._lastTickMs < 28) return;
        this._lastTickMs = nowMs;
        try {
            const ctx = this.context;
            if (typeof ctx.createOscillator !== 'function') return;
            const now = ctx.currentTime;
            const clamped = Math.max(0.25, Math.min(1, Number(intensity) || 0.7));
            const s = Math.max(0, Math.min(1, Number(suspense) || 0));

            const osc = ctx.createOscillator();
            const env = ctx.createGain();
            osc.type = 'triangle';
            // Fast spin: crisp high ratchet; slow finale: heavy, lower-pitched dramatic "thock"
            // loud enough to cut cleanly through the background spin music.
            const startFreq = (780 + clamped * 440) * (1 - s * 0.42);
            const endFreq = 210 * (1 - s * 0.45);
            const decaySec = 0.02 + s * 0.02;
            const peakGain = (0.42 * clamped) * (1 - s * 0.15) + 0.28 * s;

            osc.frequency.setValueAtTime(startFreq, now);
            osc.frequency.exponentialRampToValueAtTime(Math.max(70, endFreq), now + decaySec);
            env.gain.setValueAtTime(0.0001, now);
            env.gain.linearRampToValueAtTime(peakGain, now + 0.0018);
            env.gain.exponentialRampToValueAtTime(0.0001, now + decaySec + 0.006);
            osc.connect(env);
            env.connect(this.gain);
            osc.onended = () => {
                osc.disconnect();
                env.disconnect();
            };
            osc.start(now);
            osc.stop(now + decaySec + 0.01);

            // Crisp wooden/plastic strike transient so every peg click reads clearly over music.
            if (typeof ctx.createBuffer === 'function' && typeof ctx.createBiquadFilter === 'function') {
                if (!this._tickNoiseBuffer) {
                    const sampleRate = ctx.sampleRate || 44100;
                    const len = Math.max(256, Math.round(sampleRate * 0.014));
                    const buf = ctx.createBuffer(1, len, sampleRate);
                    const ch = buf.getChannelData(0);
                    for (let i = 0; i < len; i++) {
                        ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
                    }
                    this._tickNoiseBuffer = buf;
                }
                const noise = ctx.createBufferSource();
                const filter = ctx.createBiquadFilter();
                const noiseEnv = ctx.createGain();
                noise.buffer = this._tickNoiseBuffer;
                filter.type = 'bandpass';
                filter.frequency.setValueAtTime(2100 - s * 650, now);
                filter.Q.setValueAtTime(1.8, now);
                noiseEnv.gain.setValueAtTime(0.32 + s * 0.24, now);
                noiseEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);
                noise.connect(filter);
                filter.connect(noiseEnv);
                noiseEnv.connect(this.gain);
                noise.onended = () => {
                    noise.disconnect();
                    filter.disconnect();
                    noiseEnv.disconnect();
                };
                noise.start(now);
            }

            // Add a warm low-end body resonance on slow final-second pegs.
            if (s > 0.35) {
                const body = ctx.createOscillator();
                const bodyEnv = ctx.createGain();
                body.type = 'sine';
                body.frequency.setValueAtTime(Math.max(110, startFreq * 0.46), now);
                body.frequency.exponentialRampToValueAtTime(68, now + decaySec + 0.016);
                bodyEnv.gain.setValueAtTime(0.0001, now);
                bodyEnv.gain.linearRampToValueAtTime(0.28 * s, now + 0.003);
                bodyEnv.gain.exponentialRampToValueAtTime(0.0001, now + decaySec + 0.02);
                body.connect(bodyEnv);
                bodyEnv.connect(this.gain);
                body.onended = () => {
                    body.disconnect();
                    bodyEnv.disconnect();
                };
                body.start(now);
                body.stop(now + decaySec + 0.025);
            }
        } catch {
            // Tick audio is purely decorative and must never interrupt a spin.
        }
    }

    stop() {
        this.generation++;
        this.spinActive = false;
        if (this.source) {
            this.source.stop();
            this.source.disconnect();
            this.source = null;
        }
        if (this.envelope) {
            this.envelope.disconnect();
            this.envelope = null;
        }
    }

    async _play(kind, generation) {
        try {
            // Create and resume in the spin click before any asynchronous server work.
            if (!this.context) {
                this.context = new AudioContext();
                this.gain = this.context.createGain();
                this.gain.gain.value = this.volume;
                this.gain.connect(this.context.destination);
            }
            const resumed = this.context.resume();
            const bufferPromise = this._getBuffer(kind);
            // Decode the result cue during the spin so the first winner has no loading gap.
            if (kind === 'spin') this._getBuffer('winner');
            const [, buffer] = await Promise.all([resumed, bufferPromise]);
            if (generation !== this.generation) return;

            const remaining = kind === 'spin' ? this.spinDeadline - performance.now() : Infinity;
            if (remaining <= 0) return;
            const source = this.context.createBufferSource();
            // Fade each spin separately so the volume slider and winner cue keep their level.
            const envelope = this.context.createGain();
            source.buffer = buffer;
            source.loop = kind === 'spin';
            source.connect(envelope);
            envelope.connect(this.gain);
            source.onended = () => {
                source.disconnect();
                envelope.disconnect();
                if (this.source === source) this.source = null;
                if (this.envelope === envelope) this.envelope = null;
            };
            source.start();
            this.source = source;
            this.envelope = envelope;
            // The audio clock stops short spins even when animation frames are throttled.
            if (Number.isFinite(remaining)) this._scheduleSpinEnd(remaining);
        } catch {
            // Unsupported or blocked audio must never prevent selecting a movie.
        }
    }

    _scheduleSpinEnd(remainingMs) {
        const now = this.context.currentTime;
        const remainingSeconds = remainingMs / 1000;
        const end = now + remainingSeconds;
        const fadeSeconds = this.spinFadeSeconds;
        const level = fadeSeconds > 0 ? Math.min(1, remainingSeconds / fadeSeconds) : 1;
        const fade = this.envelope.gain;
        fade.cancelScheduledValues(now);
        // Late decoding starts at the current fade level instead of briefly playing loudly.
        fade.setValueAtTime(level, now);
        if (remainingSeconds > fadeSeconds) fade.setValueAtTime(1, end - fadeSeconds);
        fade.linearRampToValueAtTime(0, end);
        this.source.stop(end);
    }

    _getBuffer(kind) {
        // Read on every play, so a page left open across a season boundary follows it.
        const season = globalThis.SeasonalThemeService?.getActiveDecor?.()?.id;
        const path = (SEASONAL_WHEEL_AUDIO_PATHS[season] || WHEEL_AUDIO_PATHS)[kind];
        let promise = this.buffers.get(path);
        if (!promise) {
            promise = this._loadBuffer(path);
            this.buffers.set(path, promise);
            promise.catch(() => this.buffers.delete(path));
        }
        return promise;
    }

    async _loadBuffer(path) {
        const response = await fetch(chrome.runtime.getURL(path));
        if (!response.ok) throw new Error('Wheel audio unavailable');
        return this.context.decodeAudioData(await response.arrayBuffer());
    }
}
