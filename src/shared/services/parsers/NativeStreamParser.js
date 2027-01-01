/**
 * NativeStreamParser - what the parsers share whose every quality is a stream of its own
 * (AniLiberty, AnimeGo, AnimeVost, Kodik). The stream plays in the extension's player and is
 * replaced there in place for another episode, dub or quality.
 *
 * On automatic quality an HLS stream follows the connection down and back up
 * (HlsPlaybackFactory.watchStalls). A dub or quality the viewer chose stays and is kept for the
 * title (WatchPreferences).
 *
 * A mount keeps its state in `container.__nativeStreamState`: `options`, `mountSources`,
 * `mountOptions`, `isSeries`, `streams` (best first), `stream` (the playing one) and `failures`
 * (HlsPlaybackFactory.lowerStream).
 *
 * @extends BaseParserService
 */
class NativeStreamParser extends BaseParserService {
    constructor(options) {
        super(options);
        /** @private The viewer's quality of this title; null: automatic. @type {number|null} */
        this._preferredHeight = null;
        /** @private The viewer's dub of this title. @type {string|null} */
        this._preferredTranslation = null;
        /** @private Grows with every choice: one made while the kept ones are read is newer. */
        this._preferenceRevision = 0;
        /** @private @type {string|null} */
        this._preferenceMovieId = null;
    }

    // ─── The viewer's choice ──────────────────────────────────────────

    /**
     * Takes over the dub and quality kept for a title; awaited before the first stream is picked.
     * @param {string|number|null} movieId
     * @param {() => boolean} [isCurrent]
     * @returns {Promise<{translationId?: string, qualityHeight?: number}|null>} what was kept, or
     *   null when nothing was read or a newer choice stands
     */
    async restoreTitleChoice(movieId, isCurrent = () => true) {
        const preferences = globalThis.WatchPreferences;
        if (!movieId || !preferences?.get) return null;
        const revision = this._preferenceRevision;
        let stored;
        try { stored = await preferences.get(movieId); } catch { return null; }
        if (!isCurrent() || revision !== this._preferenceRevision) return null;
        if (this._preferenceMovieId !== String(movieId)) {
            this._preferenceMovieId = String(movieId);
            this._preferredHeight = null;
            this._preferredTranslation = null;
        }
        const kept = stored?.providers?.[this.id] || {};
        if (Number.isInteger(kept.qualityHeight)) this._preferredHeight = kept.qualityHeight;
        if (kept.translationId != null) this._preferredTranslation = String(kept.translationId);
        return kept;
    }

    /** @param {{translationId?: string|null, qualityHeight?: number|null}} fields - null forgets */
    persistTitlePreferences(movieId, fields) {
        if (!movieId) return;
        void globalThis.WatchPreferences?.patch?.(movieId, { providers: { [this.id]: fields } })?.catch(() => {});
    }

    /** The stream of this height or the nearest below it; without a height the best one. */
    pickStream(streams, height = this._preferredHeight) {
        if (!streams?.length) return null;
        return height ? streams.find(stream => stream.height <= height) || streams.at(-1) : streams[0];
    }

    /**
     * Takes the streams of another episode or dub. On automatic quality a film that had to step
     * down goes on there, or in a better quality once the connection holds it.
     * @private
     */
    takeStreams(container, state, streams) {
        const { stream: playing, streams: before } = state;
        const steppedDown = !this._preferredHeight && playing && playing !== before[0];
        const hls = container.querySelector?.('video')?._movieExtensionHls;
        state.streams = streams;
        state.stream = steppedDown
            ? window.HlsPlaybackFactory?.betterStream?.(streams, playing, state.failures, hls)
                || this.pickStream(streams, playing.height)
            : this.pickStream(streams);
    }

    /**
     * Plays another quality from the same place; 'auto' gives the choice back to the connection.
     * @param {HTMLElement} container
     * @param {number|string} height
     * @returns {boolean}
     */
    switchNativeQuality(container, height) {
        const state = container?.__nativeStreamState;
        const chosen = height === 'auto' ? null : state?.streams.find(stream => stream.height === Number(height));
        if (!state || chosen === undefined) return false;
        this._preferredHeight = chosen?.height ?? null;
        this._preferenceRevision += 1;
        this.persistTitlePreferences(state.options.movieId, { qualityHeight: this._preferredHeight });
        const stream = this.pickStream(state.streams);
        if (stream === state.stream) this.mountNativeBridge(container, state);
        else this.changeStream(container, state, stream);
        return true;
    }

    // ─── The mounted stream ───────────────────────────────────────────

    /** @private */
    isMounted(container, state) {
        return container.__nativeStreamState === state
            && (!state.options.isRequestCurrent || state.options.isRequestCurrent());
    }

    /** Takes a freshly mounted video over: the menu's lists and, for HLS, the quality ladder. */
    adoptMount(container, state) {
        this.mountNativeBridge(container, state);
        const video = container.querySelector?.('video');
        if (video && state.mountSources[0].type === 'hls') {
            this.watchStreamQuality(container, state, video, () => this.isMounted(container, state)
                && container.querySelector('video') === video);
        }
    }

    /**
     * Hidden lists of dubs and qualities beside the video: the player's settings menu
     * (player-cleaner) reads them and presses the chosen entry.
     * @private
     */
    mountNativeBridge(container, state) {
        this.unmountNativeBridge(container);
        const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
        if (!doc) return;
        container.__nativeStreamState = state;

        const bridge = doc.createElement('div');
        bridge.className = 'player-surface__bridge';
        bridge.hidden = true;
        bridge.setAttribute('aria-hidden', 'true');
        bridge.dataset.streamBridge = this.id;
        const addList = (source, key, entries, choose) => {
            if (entries.length < 2) return;
            const list = doc.createElement('div');
            list.dataset[source] = this.id;
            this.fillMenuList(list, key, entries, choose);
            bridge.appendChild(list);
        };
        addList('playerVoiceoverSource', 'voiceoverOption', this.dubsOf(state), id => void this.switchNativeDub(container, id));
        addList('playerQualitySource', 'qualityOption', this.qualitiesOf(state), id => this.switchNativeQuality(container, id));
        if (bridge.childElementCount) container.appendChild(bridge);
    }

    /** @private */
    unmountNativeBridge(container) {
        if (!container) return;
        container.querySelectorAll?.('[data-stream-bridge]').forEach(node => node.remove());
        delete container.__nativeStreamState;
    }

    /**
     * Dubs of the mounted film or episode. A parser that has them also has `switchNativeDub`.
     * @returns {Array<{id: string, name: string, isActive: boolean}>}
     */
    dubsOf() {
        return [];
    }

    /** @private */
    qualitiesOf(state) {
        if (state.streams.length < 2) return [];
        // A plain file has no ladder, so nothing to leave to the connection.
        if (state.mountSources[0].type !== 'hls') return this.qualityEntries(state.streams, state.stream, false).slice(1);
        return this.qualityEntries(state.streams, state.stream, !this._preferredHeight);
    }

    /**
     * hls.js cannot change between separate streams, so the ladder does it here. A quality the
     * viewer chose stays.
     * @private
     */
    watchStreamQuality(container, state, video, isCurrent, { started = false } = {}) {
        const factory = window.HlsPlaybackFactory;
        const change = (pick, backTo = null) => {
            if (this._preferredHeight || !isCurrent()) return false;
            const stream = pick(state.streams, state.stream, state.failures, video._movieExtensionHls);
            if (stream) this.changeStream(container, state, stream, { backTo });
            return Boolean(stream);
        };
        // This ladder replaces the shared mount's plain watcher on the same element.
        video._movieExtensionStopStallWatch?.();
        video._movieExtensionStopStallWatch = factory?.watchStalls?.(video, () => change(factory.lowerStream), {
            started,
            onSmooth: () => change(factory.betterStream, state.stream),
            // The lowest quality still does not play: the next source (this parser's own embed,
            // else the page's next one at the same moment).
            onStuck: () => {
                if (!isCurrent()) return;
                this._handleStreamFailure({ container, video, failedSource: state.mountSources[0],
                    sources: state.mountSources, options: state.mountOptions, reason: 'playback-stalled' });
            }
        }) || null;
    }

    /** @private */
    changeStream(container, state, stream, { backTo = null } = {}) {
        state.stream = stream;
        state.mountSources = this.buildMountSources(state);
        if (this.swapNativeStream(container, state, { backTo })) this.mountNativeBridge(container, state);
    }

    /**
     * Replaces the stream of the mounted video in place, keeping the player around it. Another
     * quality or dub keeps the place and the play state; a new episode (`startAt`) has its own.
     * `backTo` is the stream that played well: a better quality that fails returns to it.
     * @private
     */
    swapNativeStream(container, state, { startAt = null, play = null, backTo = null } = {}) {
        const video = container.querySelector?.('video');
        if (!video || !state.stream || !this.isMounted(container, state)) return false;
        // A stream still on its way has no place of its own: it was given one.
        const pending = video._streamRestore;
        const resumeAt = Math.max(0, Number(startAt ?? pending?.resumeAt ?? video.currentTime) || 0);
        const wasPlaying = play ?? pending?.wasPlaying ?? (!video.paused && !video.ended);
        const { url } = state.stream;
        const token = {};
        video._streamSwapToken = token;
        if (pending) video.removeEventListener('loadedmetadata', pending);
        video._streamRestore = null;

        const factory = window.HlsPlaybackFactory;
        factory?.holdPicture?.(video);
        try { video._movieExtensionHls?.destroy?.(); } catch { /* ignore */ }
        video._movieExtensionHls = null;
        video._movieExtensionStreamFailed = false;

        const isCurrent = () => this.isMounted(container, state)
            && container.querySelector?.('video') === video
            && video._streamSwapToken === token
            && !video._movieExtensionStreamFailed;
        const restore = () => {
            if (video._streamRestore === restore) video._streamRestore = null;
            if (!isCurrent()) return;
            if (resumeAt > 0 || startAt != null) {
                const duration = Number(video.duration);
                video.currentTime = Number.isFinite(duration) && duration > 1 ? Math.min(resumeAt, duration - 1) : resumeAt;
            }
            if (wasPlaying) video.play?.()?.catch?.(() => {});
        };
        Object.assign(restore, { resumeAt, wasPlaying });
        video._streamRestore = restore;
        video.addEventListener('loadedmetadata', restore, { once: true });

        const fail = (reason, data) => this._handleStreamFailure({ container, video, failedSource: state.mountSources[0],
            sources: state.mountSources, options: state.mountOptions, reason, data });
        if (state.mountSources[0].type !== 'hls') {
            video.addEventListener('error', () => { if (isCurrent()) fail('media-error'); }, { once: true });
            video.src = url;
            video.load();
            return true;
        }

        const hls = factory?.create(video, url, {
            networkProfile: 'remote',
            // The first fragment loaded is the one shown.
            config: resumeAt > 0 ? { startPosition: resumeAt } : undefined,
            onSourceExpired: state.mountOptions?.onSourceExpired,
            isCurrent,
            beforeLoad: instance => {
                video._movieExtensionHls = instance;
                container._hlsInstance = instance;
            },
            onFatal: ({ reason, data }) => {
                if (!isCurrent()) return false;
                if (!backTo) return fail(reason, data);
                state.failures.set(state.stream.height, Infinity);
                this.changeStream(container, state, backTo);
                return true;
            }
        });
        if (!hls || !isCurrent()) {
            if (!hls && isCurrent()) fail('unsupported');
            return false;
        }
        video._movieExtensionHls = hls;
        container._hlsInstance = hls;
        this.watchStreamQuality(container, state, video, isCurrent, { started: startAt == null && resumeAt > 0 && wasPlaying });
        return true;
    }
}

if (typeof window !== 'undefined') {
    window.NativeStreamParser = NativeStreamParser;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { NativeStreamParser };
}
