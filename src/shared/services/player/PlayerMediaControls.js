/** Media state independent of the settings DOM; each wrapper owns one instance. */
(function(global) {
    'use strict';
    // A provider player that starts without a click in its own frame mutes itself (Allplay,
    // Venom), although the page that embeds it was clicked and lets it play sound. The
    // viewer's volume comes back once the film plays; a mute that is not the viewer's is
    // never saved as their volume.
    const SOUND_TRIES = 6;
    const SOUND_REFUSED_MS = 1000;
    class PlayerVolumeController {
        constructor({ getVideo, storage, storageKey = 'movieExtension_videoVolume', onChange = () => {}, canRestoreSound = () => true }) {
            this.getVideo = getVideo; this.storage = storage; this.storageKey = storageKey; this.onChange = onChange;
            this.canRestoreSound = canRestoreSound;
            this.intended = 1; this.last = 1; this.enforcing = false; this.timer = null; this.disposed = false;
            // Only the viewer mutes: set(…, true), the mute button, a saved 0.
            this.userMuted = false;
            this.sound = new WeakMap();
            this.gesture = null;
        }
        restore() {
            if (this.disposed) return;
            let saved;
            try { saved = this.storage?.getItem(this.storageKey); } catch { /* Media remains usable without storage. */ }
            const value = saved == null ? NaN : Number.parseFloat(saved);
            const video = this.getVideo();
            if (video && Number.isFinite(value) && value >= 0 && value <= 1) {
                video.volume = this.intended = value;
                this.userMuted = value === 0;
                if (value > 0) this.last = value;
                if (this.userMuted) video.muted = true;
                else if (video.muted) this.keepSound(video);
            }
            this.onChange();
        }
        /** The volume the viewer chose: 0 while they muted it, whatever the provider did. */
        current() { return this.userMuted ? 0 : this.intended; }
        /** A new element (the next episode, a provider swap) takes the viewer's volume. */
        adopt(video) {
            if (this.disposed || !video) return;
            this.enforcing = true;
            video.volume = this.intended;
            if (this.userMuted || this.intended === 0) video.muted = true;
            global.clearTimeout(this.timer);
            this.timer = global.setTimeout(() => { this.enforcing = false; this.timer = null; }, 50);
            if (video.muted) this.keepSound(video);
            this.onChange();
        }
        set(value, muted = value === 0) {
            if (this.disposed || !Number.isFinite(value)) return;
            this.enforcing = true; this.intended = Math.max(0, Math.min(1, value));
            this.userMuted = Boolean(muted);
            if (!this.userMuted && this.intended > 0) this.last = this.intended;
            const video = this.getVideo();
            if (video) { video.volume = this.intended; video.muted = Boolean(muted); }
            try { this.storage?.setItem(this.storageKey, String(this.intended)); } catch { /* Optional local preference. */ }
            this.onChange();
            global.clearTimeout(this.timer);
            this.timer = global.setTimeout(() => { this.enforcing = false; this.timer = null; }, 50);
        }
        toggle() {
            const video = this.getVideo();
            if (!video || this.disposed) return;
            if (this.userMuted || this.intended === 0) this.set(this.last || 1, false);
            // Muted by the provider: the press asks for the sound the viewer had.
            else if (video.muted || video.volume === 0) this.set(this.intended, false);
            else { this.last = this.intended; this.set(0, true); }
        }
        enforce(video, event) {
            if (this.disposed) return;
            if (!this.enforcing) {
                if (Math.abs(video.volume - this.intended) > .01) {
                    video.volume = this.intended; video.muted = this.intended === 0;
                }
                if (video.muted && !this.userMuted && this.intended > 0) this.keepSound(video);
            }
            this.onChange(); event?.stopImmediatePropagation();
        }
        /** Unmutes a film the provider muted, once it plays; a refusal waits for a click or key. */
        keepSound(video) {
            if (this.disposed || typeof video?.addEventListener !== 'function' || this.userMuted || !(this.intended > 0)) return;
            let state = this.sound.get(video);
            if (!state) { state = { tries: 0, waiting: false, refused: false }; this.sound.set(video, state); }
            if (state.waiting) return;
            const wanted = () => !this.disposed && !this.userMuted && this.intended > 0 && video.muted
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
                if (Math.abs(video.volume - this.intended) > .01) video.volume = this.intended;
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
        destroy() { this.disposed = true; global.clearTimeout(this.timer); this.timer = null; this.stopGesture(); }
    }
    const PlaybackRate = Object.freeze({
        rates: Object.freeze([.5, .75, 1, 1.25, 1.5, 2]),
        set(video, rate) {
            if (!video || !Number.isFinite(rate) || rate < .25 || rate > 4) return false;
            video.playbackRate = rate; return true;
        },
        step(video, direction) { return video ? this.set(video, Math.max(.25, Math.min(4, video.playbackRate + (direction > 0 ? .25 : -.25)))) : false; }
    });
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
    global.PlayerMediaControls = Object.freeze({ PlayerVolumeController, PlaybackRate, SubtitleAppearance, Timeline });
})(typeof window !== 'undefined' ? window : globalThis);
