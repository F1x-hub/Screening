/** Media state independent of the settings DOM; each wrapper owns one instance. */
(function(global) {
    'use strict';
    // A provider player that starts without a click in its own frame mutes itself (Allplay,
    // Venom), although the page that embeds it was clicked and lets it play sound. The
    // viewer's volume comes back once the film plays; a mute that is not the viewer's is
    // never saved as their volume.
    const SOUND_TRIES = 6;
    const SOUND_REFUSED_MS = 1000;
    const VOLUME_KEY = 'movieExtension_videoVolume';
    // Presses and drag steps closer together than this are one change of the volume.
    const VOLUME_CHANGE_MS = 1000;
    // A provider's player may set its own speed this many times within the span before it is left alone.
    const RATE_TRIES = 6;
    const RATE_TRIES_MS = 5000;

    const isLevel = value => Number.isFinite(value) && value > 0 && value <= 1;
    const isRate = value => Number.isFinite(value) && value >= .25 && value <= 4;
    /** The kept volume: always one that can be heard, so a mute made once never silences the next visit. */
    const SavedVolume = Object.freeze({
        key: VOLUME_KEY,
        read(storage, key = VOLUME_KEY) {
            try {
                const value = Number.parseFloat(storage?.getItem(key));
                return isLevel(value) ? value : null;
            } catch { return null; }
        },
        write(storage, value, key = VOLUME_KEY) {
            if (!isLevel(value)) return;
            try { storage?.setItem(key, String(value)); } catch { /* Media remains usable without storage. */ }
        }
    });

    class PlayerVolumeController {
        constructor({ getVideo, storage, storageKey = VOLUME_KEY, onChange = () => {}, onChoice = () => {}, canRestoreSound = () => true }) {
            this.getVideo = getVideo; this.storage = storage; this.storageKey = storageKey; this.onChange = onChange;
            // What the viewer chose, for the page: every source plays at one volume.
            this.onChoice = onChoice;
            this.canRestoreSound = canRestoreSound;
            this.level = 1; this.kept = false;
            this.changedAt = 0; this.levelBefore = 1;
            this.writing = false; this.disposed = false;
            // Only the viewer mutes: set(0), the mute button, the page's word that they did.
            this.userMuted = false;
            this.sound = new WeakMap();
            this.gesture = null;
        }
        restore() {
            if (this.disposed) return;
            const saved = SavedVolume.read(this.storage, this.storageKey);
            if (saved !== null) {
                this.level = saved; this.kept = true;
                this.apply(this.getVideo());
            }
            this.onChange();
        }
        /** The page's word: the volume every source shares and whether the viewer muted this page's player. */
        follow({ volume, muted } = {}) {
            if (this.disposed) return;
            if (isLevel(volume)) this.level = volume;
            // The page has no volume yet: it takes the one this source kept.
            else if (this.kept) this.onChoice({ volume: this.level, muted: muted === true });
            this.userMuted = muted === true;
            this.adopt(this.getVideo());
        }
        /** The volume the viewer chose: 0 while they muted it, whatever the provider did. */
        current() { return this.userMuted ? 0 : this.level; }
        /** @private */
        apply(video) {
            if (!video) return;
            video.volume = this.current();
            if (this.userMuted) video.muted = true;
            else if (video.muted) this.keepSound(video);
        }
        /**
         * @private Holds enforce() back only between two of our own writes. The volumechange that comes
         * later finds the viewer's sound, or the mute Allplay adds a few milliseconds after us.
         */
        whileWriting(write) {
            this.writing = true;
            try { write(); } finally { this.writing = false; }
        }
        /** A new element (the next episode, a provider swap) takes the viewer's volume. */
        adopt(video) {
            if (this.disposed || !video) return;
            this.whileWriting(() => this.apply(video));
            this.onChange();
        }
        set(value, muted = value === 0) {
            if (this.disposed || !Number.isFinite(value)) return;
            const level = Math.max(0, Math.min(1, value));
            const now = Date.now();
            if (now - this.changedAt > VOLUME_CHANGE_MS) this.levelBefore = this.level;
            this.changedAt = now;
            // Slid down to 0: a mute, and the sound comes back as loud as it was before the slide.
            this.level = level > 0 ? level : this.levelBefore;
            this.userMuted = Boolean(muted) || level === 0;
            this.whileWriting(() => {
                const video = this.getVideo();
                if (video) { video.volume = this.current(); video.muted = this.userMuted; }
            });
            SavedVolume.write(this.storage, this.level, this.storageKey);
            this.kept = true;
            this.onChoice({ volume: this.level, muted: this.userMuted });
            this.onChange();
        }
        toggle() {
            const video = this.getVideo();
            if (!video || this.disposed) return;
            // Muted by the provider: the press asks for the sound the viewer had.
            const silent = this.userMuted || video.muted || video.volume === 0;
            this.set(this.level, !silent);
        }
        enforce(video, event) {
            if (this.disposed) return;
            if (!this.writing) {
                if (Math.abs(video.volume - this.current()) > .01) {
                    video.volume = this.current(); video.muted = this.userMuted;
                }
                if (video.muted) this.keepSound(video);
            }
            this.onChange(); event?.stopImmediatePropagation();
        }
        /** Unmutes a film the provider muted, once it plays; a refusal waits for a click or key. */
        keepSound(video) {
            if (this.disposed || typeof video?.addEventListener !== 'function' || this.userMuted) return;
            let state = this.sound.get(video);
            if (!state) { state = { tries: 0, waiting: false, refused: false }; this.sound.set(video, state); }
            if (state.waiting) return;
            const wanted = () => !this.disposed && !this.userMuted && video.muted
                && this.getVideo() === video && this.canRestoreSound();
            const unmute = () => {
                state.waiting = false;
                if (!wanted() || state.tries >= SOUND_TRIES) return;
                if (video.paused) {
                    state.waiting = true;
                    video.addEventListener('playing', unmute, { once: true });
                    return;
                }
                state.tries += 1;
                const startedAt = Date.now();
                // Chrome pauses a film unmuted where sound is not allowed: it plays on muted.
                const onPause = () => {
                    global.clearTimeout(forget);
                    if (Date.now() - startedAt > SOUND_REFUSED_MS || global.navigator?.userActivation?.isActive) return;
                    state.refused = true;
                    video.muted = true;
                    try { Promise.resolve(video.play()).catch(() => {}); } catch { /* The play button stays. */ }
                    this.waitForGesture(video);
                };
                const forget = global.setTimeout(() => video.removeEventListener?.('pause', onPause), SOUND_REFUSED_MS);
                video.addEventListener('pause', onPause, { once: true });
                video.muted = false;
                if (Math.abs(video.volume - this.level) > .01) video.volume = this.level;
            };
            state.unmute = unmute;
            if (state.refused) this.waitForGesture(video);
            else unmute();
        }
        waitForGesture(video) {
            if (this.gesture || this.disposed || typeof global.addEventListener !== 'function') return;
            // After the press's own handlers: the volume button may be giving the sound back itself.
            const onGesture = () => global.setTimeout(() => {
                this.stopGesture();
                const state = this.sound.get(video);
                if (!state || this.disposed) return;
                state.refused = false;
                state.tries = Math.min(state.tries, SOUND_TRIES - 1);
                state.unmute?.();
            }, 0);
            this.gesture = onGesture;
            global.addEventListener('click', onGesture, true);
            global.addEventListener('keydown', onGesture, true);
        }
        stopGesture() {
            if (!this.gesture) return;
            global.removeEventListener?.('click', this.gesture, true);
            global.removeEventListener?.('keydown', this.gesture, true);
            this.gesture = null;
        }
        destroy() { this.disposed = true; this.stopGesture(); }
    }
    /** The viewer's speed: every new element, stream, episode and source of the title plays at it. */
    class PlayerRateController {
        constructor({ getVideo, onChoice = () => {}, isLocked = () => false }) {
            this.getVideo = getVideo; this.onChoice = onChoice; this.isLocked = isLocked;
            this.rate = 1; this.disposed = false;
            this.resets = new WeakMap();
        }
        /** Locked (a broadcast, a watch room), a film plays at the speed of the clock, whatever is kept for the title. */
        current() { return this.isLocked() ? 1 : this.rate; }
        set(rate) {
            if (this.disposed || this.isLocked() || !isRate(rate)) return false;
            this.rate = rate;
            this.resets = new WeakMap();
            this.adopt(this.getVideo());
            this.onChoice(rate);
            return true;
        }
        step(direction) { return this.set(Math.max(.25, Math.min(4, this.rate + (direction > 0 ? .25 : -.25)))); }
        /** The page's word: the speed kept for this title. */
        follow(rate) {
            if (this.disposed || !isRate(rate)) return;
            this.rate = rate;
            this.adopt(this.getVideo());
        }
        /** Loading a new stream puts an element back to its default speed, so both are the viewer's. */
        adopt(video) {
            if (this.disposed || !video) return;
            const rate = this.current();
            video.defaultPlaybackRate = rate;
            // dash.js holds a stalled film at 0 and gives the speed back itself.
            if (video.playbackRate !== 0) video.playbackRate = rate;
        }
        /** ratechange: a provider's player that starts at its own speed gets the viewer's. */
        enforce(video) {
            if (this.disposed || !video || video.playbackRate === 0 || video.playbackRate === this.current()) return;
            const now = Date.now();
            let resets = this.resets.get(video);
            if (!resets || now - resets.since > RATE_TRIES_MS) { resets = { since: now, count: 0 }; this.resets.set(video, resets); }
            if (resets.count >= RATE_TRIES) return;
            resets.count += 1;
            this.adopt(video);
        }
        destroy() { this.disposed = true; }
    }
    PlayerRateController.rates = Object.freeze([.5, .75, 1, 1.25, 1.5, 1.75, 2]);
    const SubtitleAppearance = (() => {
    const DEFAULT_SUBTITLE_APPEARANCE = Object.freeze({
        version: 1,
        fontSizePercent: 100,
        color: '#ffffff',
        position: 'bottom',
        offsetPercent: 6,
        backgroundOpacity: 0.45,
        textShadow: 'strong'
    });

    const clampSubtitleAppearanceNumber = (value, min, max, fallback) => {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.min(max, Math.max(min, parsed));
    };

    const normalizeSubtitleAppearanceStep = (value, min, max, step, fallback) => {
        const bounded = clampSubtitleAppearanceNumber(value, min, max, fallback);
        return Number((Math.round((bounded - min) / step) * step + min).toFixed(2));
    };

    const normalizeSubtitleAppearance = rawValue => {
        const raw = rawValue && typeof rawValue === 'object' ? rawValue : {};
        const color = typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color)
            ? raw.color.toLowerCase()
            : DEFAULT_SUBTITLE_APPEARANCE.color;
        const position = raw.position === 'top' ? 'top' : 'bottom';
        const textShadow = ['none', 'soft', 'strong'].includes(raw.textShadow)
            ? raw.textShadow
            : DEFAULT_SUBTITLE_APPEARANCE.textShadow;

        return {
            version: 1,
            fontSizePercent: normalizeSubtitleAppearanceStep(
                raw.fontSizePercent, 75, 200, 5, DEFAULT_SUBTITLE_APPEARANCE.fontSizePercent
            ),
            color,
            position,
            offsetPercent: normalizeSubtitleAppearanceStep(
                raw.offsetPercent, 2, 20, 1, DEFAULT_SUBTITLE_APPEARANCE.offsetPercent
            ),
            backgroundOpacity: normalizeSubtitleAppearanceStep(
                raw.backgroundOpacity, 0, 0.9, 0.05, DEFAULT_SUBTITLE_APPEARANCE.backgroundOpacity
            ),
            textShadow
        };
    };

    const getSubtitleAppearanceTextShadow = appearance => {
        if (appearance.textShadow === 'none') return 'none';
        if (appearance.textShadow === 'soft') return '0 1px 3px rgba(0, 0, 0, .82)';
        return '0 2px 4px rgba(0, 0, 0, .96), 0 0 2px rgba(0, 0, 0, .9)';
    };

    const getSubtitleAppearanceRgb = color => {
        const value = Number.parseInt(color.slice(1), 16);
        return `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
    };
        return Object.freeze({ defaults: DEFAULT_SUBTITLE_APPEARANCE, normalize: normalizeSubtitleAppearance,
            shadow: getSubtitleAppearanceTextShadow, rgb: getSubtitleAppearanceRgb });
    })();
    const Timeline = Object.freeze({
        ratio(clientX, rect) {
            if (!Number.isFinite(clientX) || !Number.isFinite(rect?.left) || !Number.isFinite(rect?.width) || rect.width <= 0) return null;
            return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        },
        formatTime(seconds) {
            if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
            const h = Math.floor(seconds / 3600);
            const m = Math.floor((seconds % 3600) / 60);
            const s = Math.floor(seconds % 60);
            return (h > 0 ? h + ':' : '') + (m < 10 && h > 0 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
        },
        /**
         * What a progress track spans. A source still being prepared (a torrent that
         * downloads and converts) sets `video._mediaTimeline = { totalSeconds,
         * downloadedFraction, complete }`: the track then spans the whole film from the
         * start, `availableEnd` is what the element can already play (its own growing
         * duration) and `downloadedEnd` estimates the file on disk. Any other video
         * spans its own duration, entirely available.
         */
        describe(video) {
            const native = Number(video?.duration);
            const nativeDuration = Number.isFinite(native) && native > 0 ? native : 0;
            const plan = video?._mediaTimeline;
            const total = Number(plan?.totalSeconds);
            if (!plan || plan.complete === true || !Number.isFinite(total) || total <= nativeDuration) {
                return { duration: nativeDuration, availableEnd: nativeDuration, downloadedEnd: nativeDuration, partial: false };
            }
            const fraction = Number(plan.downloadedFraction);
            const downloaded = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) * total : 0;
            return { duration: total, availableEnd: nativeDuration, downloadedEnd: Math.max(nativeDuration, downloaded), partial: true };
        },
        /** Whether `time` can be played now; a prepared source refuses what is still missing. */
        isAvailable(span, time) {
            return Number.isFinite(time) && span?.duration > 0 && (!span.partial || time <= span.availableEnd);
        },
        /**
         * Whether the element already holds data at `time`: a range that starts at it
         * (a fragment may begin a moment later) and reaches `ahead` seconds past it or
         * the end of the film. A jump there only decodes; nothing has to be loaded.
         */
        isBuffered(video, time, ahead = 0.5) {
            const ranges = video?.buffered;
            if (!Number.isFinite(time) || !ranges) return false;
            const duration = Number(video.duration);
            for (let index = 0; index < ranges.length; index++) {
                const start = ranges.start(index);
                const end = ranges.end(index);
                if (start > time + 0.25 || end <= time) continue;
                if (end - time >= ahead || (Number.isFinite(duration) && end >= duration - 0.25)) return true;
            }
            return false;
        }
    });
    /**
     * «Ровная громкость»: quiet voices louder, explosions and music quieter. Voices are mixed into
     * the middle of the picture, so the middle is levelled up and the sides come after it, quieter.
     * Chrome hands Web Audio the sound after the element's volume; levelled as it comes, a film
     * played at 10% would only get louder. So the volume is undone before the levelling and put
     * back after it.
     */
    const EVEN_VOLUME_KEY = 'movieExtension_nightAudio'; // «Ночной звук» before 1.8.5: the choice stays.
    const evenVolumeGraphs = new WeakMap();

    function buildEvenVolume(ctx, source) {
        const gain = (value, options) => new GainNode(ctx, { gain: value, ...options });
        const compressor = options => new DynamicsCompressorNode(ctx, options);
        const input = gain(1);
        const output = gain(1);
        source.connect(input);

        // Middle and sides of the stereo picture; 5.1 is folded down first.
        const stereo = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
        input.connect(gain(1, { channelCount: 2, channelCountMode: 'explicit' })).connect(stereo);
        const middle = gain(.5);
        const sides = gain(.5);
        stereo.connect(middle, 0);
        stereo.connect(middle, 1);
        stereo.connect(sides, 0);
        stereo.connect(gain(-1), 1).connect(sides);
        // The voice channel of 5.1 once more; silent in stereo.
        const surround = new ChannelSplitterNode(ctx, { numberOfOutputs: 6 });
        input.connect(surround);
        surround.connect(gain(.6), 2).connect(middle);

        const level = { threshold: -32, knee: 14, ratio: 8, attack: .006, release: .8 };
        const voices = gain(.7);
        middle.connect(new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 170, gain: -9 }))
            .connect(new BiquadFilterNode(ctx, { type: 'peaking', frequency: 2600, Q: .7, gain: 2 }))
            .connect(compressor(level))
            .connect(voices);
        const around = gain(.18);
        sides.connect(compressor(level)).connect(around);

        const picture = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
        for (const channel of [0, 1]) voices.connect(picture, 0, channel);
        around.connect(picture, 0, 0);
        around.connect(gain(-1)).connect(picture, 0, 1);
        picture.connect(compressor({ threshold: -8, knee: 0, ratio: 20, attack: .002, release: .12 })).connect(output);
        return { input, output };
    }

    class PlayerEvenVolume {
        constructor({ getVideo, storage, onChoice = () => {} }) {
            this.getVideo = getVideo; this.storage = storage; this.onChoice = onChoice;
            this.enabled = PlayerEvenVolume.read(storage) === true;
        }
        /** The kept choice; null when there was none. */
        static read(storage) {
            try { return { 1: true, 0: false }[storage.getItem(EVEN_VOLUME_KEY)] ?? null; } catch { return null; }
        }
        static write(storage, enabled) {
            try { storage.setItem(EVEN_VOLUME_KEY, enabled ? '1' : '0'); } catch { /* Works until the page closes. */ }
        }
        set(enabled) {
            this.onChoice(enabled);
            return this.follow(enabled);
        }
        /** The page's word, one for every source; without one it takes the choice this source kept. */
        follow(enabled) {
            if (typeof enabled !== 'boolean') {
                if (this.enabled) this.onChoice(true);
                return undefined;
            }
            this.enabled = enabled;
            PlayerEvenVolume.write(this.storage, enabled);
            return this.apply();
        }
        /** Web Audio silences a stream of another site without CORS; YouTube's stand-in has no sound of its own. */
        get available() {
            const video = this.getVideo();
            const src = String(video?.currentSrc || video?.src || '');
            if (typeof global.AudioContext !== 'function' || !src || src.startsWith('blob:youtube/')) return false;
            return src.startsWith('blob:') || src.startsWith(global.location.origin) || Boolean(video.crossOrigin);
        }
        /** Brings the current video in line with the choice; safe to call at any time. */
        async apply() {
            const video = this.getVideo();
            const known = evenVolumeGraphs.get(video);
            if (known) {
                // Once taken, an element sounds only through its context: it runs with the switch off too.
                if (known.ctx?.state === 'suspended') known.ctx.resume().catch(() => {});
                known.route?.(this.enabled);
                return;
            }
            if (!video || video.paused || !this.enabled || !this.available) return;
            const graph = {};
            evenVolumeGraphs.set(video, graph);
            const ctx = new AudioContext();
            try {
                // A context that may not start yet would silence the film for good.
                if (ctx.state !== 'running') {
                    await Promise.race([ctx.resume(), new Promise(resolve => { setTimeout(resolve, 200); })]);
                }
                if (ctx.state !== 'running' || !this.enabled || this.getVideo() !== video) throw new Error('NOT_NOW');
                const source = ctx.createMediaElementSource(video);
                const levelled = new GainNode(ctx, { gain: 0 });
                const plain = new GainNode(ctx, { gain: 1 });
                source.connect(plain).connect(ctx.destination);
                graph.ctx = ctx;
                graph.route = on => {
                    levelled.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, .03);
                    plain.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, .03);
                };
                const { input, output } = buildEvenVolume(ctx, source);
                output.connect(levelled).connect(ctx.destination);
                const followVolume = () => {
                    if (video.muted || !video.volume) return;
                    input.gain.setTargetAtTime(1 / video.volume, ctx.currentTime, .01);
                    output.gain.setTargetAtTime(video.volume, ctx.currentTime, .01);
                };
                video.addEventListener('volumechange', followVolume);
                followVolume();
                graph.route(true);
            } catch (error) {
                if (!graph.ctx) {
                    evenVolumeGraphs.delete(video);
                    ctx.close().catch(() => {});
                }
                if (error?.message !== 'NOT_NOW') console.warn('[PlayerEvenVolume] Not applied:', error);
            }
        }
        /** The player let this video go. It may be taken again, so its context sleeps and is not closed. */
        static release(video) { evenVolumeGraphs.get(video)?.ctx?.suspend().catch(() => {}); }
    }

    global.PlayerMediaControls = Object.freeze({ PlayerEvenVolume, buildEvenVolume, PlayerVolumeController, PlayerRateController, SavedVolume, SubtitleAppearance, Timeline });
})(typeof window !== 'undefined' ? window : globalThis);
