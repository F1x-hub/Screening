/**
 * BasePlaybackAdapter Contract.
 * Wraps existing parsers and streaming mechanisms under a unified interface.
 */
class BasePlaybackAdapter {
    /**
     * @param {string} id Unique provider ID
     * @param {string} label User-friendly label
     */
    constructor(id, label) {
        if (!id) throw new Error('BasePlaybackAdapter requires a valid id');
        this.id = id;
        this.label = label || id;
    }

    /**
     * Whether this adapter supports standalone movies.
     * @returns {boolean}
     */
    supportsMovies() {
        return true;
    }

    /**
     * Whether this adapter supports episodic TV series.
     * @returns {boolean}
     */
    supportsSeries() {
        return true;
    }

    /**
     * Whether this adapter can deterministically play an exact Season + Episode.
     * True for Seasonvar; False for Title-only balancers like KinoGo & Ex-FS.
     * @returns {boolean}
     */
    supportsDirectSeasonEpisode() {
        return false;
    }

    /**
     * Describes how an exact season/episode selection can be applied.
     * DIRECT is handled by the adapter itself; OPAQUE means the provider
     * owns the selection UI and no host-side application is promised yet.
     * @returns {'DIRECT'|'NATIVE_BRIDGE'|'OPAQUE'|'UNAVAILABLE'}
     */
    getSelectionMode() {
        if (this.supportsDirectSeasonEpisode()) return 'DIRECT';
        if (this.supportsProviderInternalSelection()) return 'OPAQUE';
        return 'UNAVAILABLE';
    }

    /**
     * Whether this adapter can apply the exact selection through the host
     * contract without guessing or silently falling back to another source.
     * @param {Object} selection Canonical PlaybackSelection
     * @returns {boolean}
     */
    canApplySelection(selection) {
        const mode = this.getSelectionMode();
        if (mode === 'NATIVE_BRIDGE') {
            const iframe = this.activeContainer?.querySelector?.(
                'iframe[data-player-source-active="true"]'
            ) || this.activeContainer?.querySelector?.('iframe');
            const result = Boolean(
                selection
                && this.canHandle(selection)
                && iframe
            );
            console.info('[ExFsBridgeTrace] adapter canApplySelection', {
                adapterId: this.id,
                mode,
                selection,
                hasActiveContainer: Boolean(this.activeContainer),
                iframeCount: this.activeContainer?.querySelectorAll?.('iframe')?.length || 0,
                iframeSrc: iframe?.src || iframe?.getAttribute?.('src') || null,
                result
            });
            return result;
        }
        return Boolean(
            selection
            && this.canHandle(selection)
            && mode === 'DIRECT'
        );
    }

    /**
     * Whether this adapter supports the host compact episode picker popover.
     * @returns {boolean}
     */
    supportsEpisodePicker() {
        return this.supportsDirectSeasonEpisode();
    }

    /**
     * Whether this adapter discovers and exposes season lists from provider API/HTML.
     * @returns {boolean}
     */
    supportsSeasonDiscovery() {
        return false;
    }

    /**
     * Whether this adapter discovers and exposes episode lists from provider API/HTML.
     * @returns {boolean}
     */
    supportsEpisodeDiscovery() {
        return false;
    }

    /**
     * Whether the host can execute adjacent-episode navigation for this provider.
     * This is intentionally separate from season metadata availability.
     * @returns {boolean}
     */
    supportsPrevNext() {
        return this.supportsDirectSeasonEpisode();
    }

    /**
     * Whether the host may automatically advance after reliable completion.
     * @returns {boolean}
     */
    supportsAutoNext() {
        return this.supportsDirectSeasonEpisode()
            && this.supportsEnded()
            && this.getProgressConfidence() === 'RELIABLE';
    }

    /**
     * Whether season/episode is selected inside provider's own UI iframe (title-only balancers).
     * @returns {boolean}
     */
    supportsProviderInternalSelection() {
        return this.supportsTitleOnlyPlayback();
    }

    /**
     * Whether this adapter only searches by title without deterministic host S/E addressing.
     * @returns {boolean}
     */
    supportsTitleOnlyPlayback() {
        return !this.supportsDirectSeasonEpisode();
    }

    /**
     * The season and episode the active frame's address names (an Allplay frame opened
     * on one episode), or null for a frame without them.
     * @returns {{seasonNumber: number, episodeNumber: number}|null}
     */
    _frameAddressEpisode() {
        const iframe = this.activeContainer?.querySelector?.('iframe[data-player-source-active="true"]')
            || this.activeContainer?.querySelector?.('iframe');
        try {
            const params = new URL(iframe.src || iframe.getAttribute('src')).searchParams;
            const seasonNumber = Number(params.get('season'));
            const episodeNumber = Number(params.get('episode'));
            return params.has('season') && params.has('episode')
                && Number.isInteger(seasonNumber) && seasonNumber > 0
                && Number.isInteger(episodeNumber) && episodeNumber > 0
                ? { seasonNumber, episodeNumber }
                : null;
        } catch {
            return null;
        }
    }

    /** Whether the active frame was opened on another episode than this selection's. */
    _frameAddressNamesOtherEpisode(selection) {
        const opened = this._frameAddressEpisode();
        return Boolean(opened && (opened.seasonNumber !== Number(selection?.seasonNumber)
            || opened.episodeNumber !== Number(selection?.episodeNumber)));
    }

    /**
     * Best-effort background pre-warm of the next episode's iframe URL (DNS/TLS/HTTP cache)
     * for iframe-based providers (Alloha, Ex-FS, KinoGo, VidLink, VidFast).
     * Native-stream adapters (Kodik, AnimeGo) override this to pre-resolve HLS manifests.
     * @param {{seasonNumber?: number, episodeNumber?: number}} selection
     * @param {{container?: HTMLElement, parser?: Object}} [context]
     * @returns {Promise<boolean>}
     */
    async prewarmNextEpisode(selection, context = {}) {
        const container = context?.container || this.activeContainer;
        const iframe = container?.querySelector?.('iframe[data-player-source-active="true"]')
            || container?.querySelector?.('iframe');
        const currentSrc = iframe?.src || iframe?.getAttribute?.('src');
        if (!currentSrc || selection?.episodeNumber == null) return false;
        const parser = context?.parser || this.parserService || (typeof window !== 'undefined' ? window.parserRegistry?.get?.(this.id) : null);
        if (typeof parser?.getFrameUrl !== 'function') return false;
        const nextUrl = parser.getFrameUrl({ url: currentSrc, type: 'iframe' }, {
            season: selection.seasonNumber ?? 1,
            episode: selection.episodeNumber
        });
        if (!nextUrl || nextUrl === currentSrc || typeof fetch !== 'function') return false;
        try {
            const response = await fetch(nextUrl, {
                credentials: 'omit',
                cache: 'force-cache',
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined
            });
            try { await response.body?.cancel?.(); } catch { /* ignore */ }
            return response.ok;
        } catch {
            return false;
        }
    }

    /**
     * Applies a new canonical selection to the active player without full unmount when supported.
     * @param {Object} selection Canonical PlaybackSelection
     * @param {Object} context
     * @returns {Promise<boolean>} True if applied in-place, false if full remount is required
     */
    async applySelection(selection, context = {}) {
        if (this.getSelectionMode() !== 'NATIVE_BRIDGE') return false;
        if (context.waitForBridge) return this._applySelectionWhenBridgeReady(selection, context);
        const iframe = this.activeContainer?.querySelector?.(
            'iframe[data-player-source-active="true"]'
        ) || this.activeContainer?.querySelector?.('iframe');
        if (!iframe?.contentWindow || !selection) {
            console.warn('[ExFsBridgeTrace] adapter bridge unavailable', {
                adapterId: this.id,
                hasIframe: Boolean(iframe),
                hasContentWindow: Boolean(iframe?.contentWindow),
                selection
            });
            return false;
        }

        const requestId = `selection-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const requestSequence = (this._selectionRequestSequence || 0) + 1;
        this._selectionRequestSequence = requestSequence;
        const timeoutMs = context.timeoutMs || 5000;
        let expectedOrigin = null;
        try {
            expectedOrigin = new URL(iframe.src || iframe.getAttribute?.('src') || '', window.location.href).origin;
        } catch {
            expectedOrigin = null;
        }
        if (!expectedOrigin || expectedOrigin === 'null') {
            console.warn('[ExFsBridgeTrace] adapter bridge rejected invalid iframe origin', {
                adapterId: this.id,
                requestId,
                iframeSrc: iframe.src || iframe.getAttribute?.('src') || null
            });
            return false;
        }
        console.info('[ExFsBridgeTrace] adapter bridge request', {
            adapterId: this.id,
            requestId,
            iframeSrc: iframe.src || iframe.getAttribute?.('src') || null,
            seasonNumber: selection.seasonNumber,
            episodeNumber: selection.episodeNumber,
            timeoutMs
        });
        return new Promise(resolve => {
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                window.removeEventListener('message', onMessage);
                clearTimeout(timeout);
                resolve(value);
            };
            const onMessage = event => {
                const data = event?.data;
                if (!data || data.type !== 'PLAYBACK_SELECTION_RESULT' || data.requestId !== requestId) return;
                if (requestSequence !== this._selectionRequestSequence) {
                    finish(false);
                    return;
                }
                if (event.source !== iframe.contentWindow || event.origin !== expectedOrigin) {
                    console.warn('[ExFsBridgeTrace] adapter bridge ignored untrusted result', {
                        adapterId: this.id,
                        requestId,
                        sourceMatches: event.source === iframe.contentWindow,
                        originMatches: event.origin === expectedOrigin
                    });
                    return;
                }
                const responseSeason = Number(data.seasonNumber);
                const responseEpisode = Number(data.episodeNumber);
                if (data.providerId && data.providerId !== this.id
                    || responseSeason !== Number(selection.seasonNumber)
                    || responseEpisode !== Number(selection.episodeNumber)) {
                    console.warn('[ExFsBridgeTrace] adapter bridge ignored mismatched result', {
                        adapterId: this.id,
                        requestId,
                        responseProviderId: data.providerId || null,
                        responseSeason,
                        responseEpisode
                    });
                    return;
                }
                console.info('[ExFsBridgeTrace] adapter bridge result received', {
                    adapterId: this.id,
                    requestId,
                    status: data.status,
                    reason: data.reason || null,
                    seasonNumber: data.seasonNumber,
                    episodeNumber: data.episodeNumber,
                    messageOrigin: event.origin || null
                });
                if (data.status === 'PENDING') return;
                finish(data.status === 'APPLIED');
            };
            const timeout = setTimeout(() => {
                console.warn('[ExFsBridgeTrace] adapter bridge timeout', {
                    adapterId: this.id,
                    requestId,
                    seasonNumber: selection.seasonNumber,
                    episodeNumber: selection.episodeNumber
                });
                finish(false);
            }, timeoutMs);
            window.addEventListener('message', onMessage);
            iframe.contentWindow.postMessage({
                type: 'APPLY_PLAYBACK_SELECTION',
                requestId,
                providerId: this.id,
                seasonNumber: selection.seasonNumber,
                episodeNumber: selection.episodeNumber
            }, expectedOrigin);
            console.info('[ExFsBridgeTrace] adapter bridge postMessage sent', {
                adapterId: this.id,
                requestId
            });
        });
    }

    /**
     * Broadcast variant of applySelection: the provider frame may still be
     * loading, so a lost request or a not-yet-ready provider selector is
     * retried until the deadline. Concurrent callers for the same frame and
     * episode share one request so they never cancel each other in the frame.
     * @param {Object} selection Canonical PlaybackSelection
     * @param {Object} context
     * @returns {Promise<boolean>} True only after a trusted APPLIED result
     */
    _applySelectionWhenBridgeReady(selection, context = {}) {
        const iframe = this.activeContainer?.querySelector?.(
            'iframe[data-player-source-active="true"]'
        ) || this.activeContainer?.querySelector?.('iframe');
        if (!iframe || !selection) return Promise.resolve(false);
        const key = `${selection.seasonNumber}:${selection.episodeNumber}`;
        const pending = this._bridgeReadyApply;
        if (pending && pending.iframe === iframe && pending.key === key) return pending.promise;

        const deadline = Date.now() + (context.timeoutMs || 20000);
        const resendMs = context.resendMs || 1000;
        const requestSequence = (this._selectionRequestSequence || 0) + 1;
        this._selectionRequestSequence = requestSequence;
        const promise = new Promise(resolve => {
            const requestIds = new Set();
            let received = false;
            let settled = false;
            let resendTimer = null;
            const finish = value => {
                if (settled) return;
                settled = true;
                clearTimeout(resendTimer);
                clearTimeout(deadlineTimer);
                window.removeEventListener('message', onMessage);
                if (this._bridgeReadyApply?.promise === promise) this._bridgeReadyApply = null;
                resolve(value);
            };
            const frameOrigin = () => {
                try {
                    const origin = new URL(iframe.src || iframe.getAttribute?.('src') || '', window.location.href).origin;
                    return origin && origin !== 'null' ? origin : null;
                } catch {
                    return null;
                }
            };
            const send = () => {
                if (settled) return;
                if (requestSequence !== this._selectionRequestSequence || !iframe.isConnected) {
                    finish(false);
                    return;
                }
                const origin = frameOrigin();
                if (origin && iframe.contentWindow) {
                    const requestId = `selection-${Date.now()}-${Math.random().toString(36).slice(2)}`;
                    requestIds.add(requestId);
                    try {
                        iframe.contentWindow.postMessage({
                            type: 'APPLY_PLAYBACK_SELECTION',
                            requestId,
                            providerId: this.id,
                            seasonNumber: selection.seasonNumber,
                            episodeNumber: selection.episodeNumber
                        }, origin);
                    } catch { /* the frame is navigating; retry below */ }
                }
                // Until the frame acknowledges, the request may have reached a
                // document that had no listener yet.
                resendTimer = setTimeout(() => { if (!received) send(); }, resendMs);
            };
            const onMessage = event => {
                const data = event?.data;
                if (!data || data.type !== 'PLAYBACK_SELECTION_RESULT' || !requestIds.has(data.requestId)) return;
                if (event.source !== iframe.contentWindow || event.origin !== frameOrigin()) return;
                if (data.providerId && data.providerId !== this.id
                    || Number(data.seasonNumber) !== Number(selection.seasonNumber)
                    || Number(data.episodeNumber) !== Number(selection.episodeNumber)) return;
                if (data.status === 'APPLIED') {
                    finish(true);
                } else if (data.status === 'PENDING') {
                    received = true;
                } else {
                    // The provider selector was not ready yet; ask again.
                    received = false;
                    clearTimeout(resendTimer);
                    resendTimer = setTimeout(send, resendMs);
                }
            };
            const deadlineTimer = setTimeout(() => {
                console.warn('[ExFsBridgeTrace] adapter bridge did not confirm before the deadline', {
                    adapterId: this.id,
                    seasonNumber: selection.seasonNumber,
                    episodeNumber: selection.episodeNumber
                });
                finish(false);
            }, Math.max(0, deadline - Date.now()));
            window.addEventListener('message', onMessage);
            send();
        });
        this._bridgeReadyApply = { iframe, key, promise };
        return promise;
    }

    /**
     * Whether this adapter provides reliable continuous progress tracking.
     * @returns {boolean}
     */
    supportsProgressTracking() {
        return false;
    }

    /**
     * Whether this adapter provides total media duration.
     * @returns {boolean}
     */
    supportsDuration() {
        return false;
    }

    /**
     * Whether this adapter reliably receives media playback completion / ended events.
     * @returns {boolean}
     */
    supportsEnded() {
        return false;
    }

    /**
     * Whether this adapter can seek to and resume from an exact timestamp.
     * @returns {boolean}
     */
    supportsTimestampResume() {
        return false;
    }

    /**
     * Returns progress tracking confidence level for this provider:
     * 'RELIABLE' | 'PARTIAL' | 'OPAQUE'
     * @returns {string}
     */
    getProgressConfidence() {
        return 'OPAQUE';
    }

    /**
     * Declares whether this provider has completed the stricter watch-room
     * verification. Providers are deliberately opt-in: ordinary playback
     * capability, an iframe mount, or a matching duration is not enough to
     * synchronize a room timeline.
     *
     * @returns {{observeTime: boolean, play: boolean, pause: boolean, seek: boolean, duration: boolean, lockGuestTimeline: boolean}}
     */
    getRoomSyncCapabilities() {
        return {
            observeTime: false,
            play: false,
            pause: false,
            seek: false,
            duration: false,
            lockGuestTimeline: false
        };
    }

    /**
     * Checks if this adapter can fulfill the requested selection.
     * @param {Object} selection Canonical PlaybackSelection
     * @returns {boolean}
     */
    canHandle(selection) {
        if (!selection) return false;
        const isSeries = selection.mediaType !== 'movie';
        if (isSeries && !this.supportsSeries()) return false;
        if (!isSeries && !this.supportsMovies()) return false;
        return true;
    }

    /**
     * Mounts the player inside the container element.
     * @param {HTMLElement} container
     * @param {Object} selection Canonical PlaybackSelection
     * @param {Object} context Lifecycle & execution context
     * @returns {Promise<Object>} Object containing mounted element details
     */
    async mount(container, selection, context = {}) {
        throw new Error(`mount() not implemented on adapter ${this.id}`);
    }

    /**
     * Throws STALE_PLAYBACK_REQUEST when a newer switchProvider() request has
     * already superseded this mount, preventing an older async mount from
     * overwriting the newer player in the shared container.
     * @param {Object} [context]
     */
    _throwIfStale(context = {}) {
        if (typeof context?.isRequestCurrent === 'function' && !context.isRequestCurrent()) {
            const staleError = new Error('Playback request was superseded');
            staleError.code = 'STALE_PLAYBACK_REQUEST';
            throw staleError;
        }
    }

    /**
     * Resolves the mounted DOM element without letting a boolean `true` from
     * parser.renderPlayer() mask the actual <video> or <iframe> element.
     * @param {*} renderResult
     * @param {HTMLElement} container
     * @param {string} [selector]
     * @returns {HTMLElement|null}
     */
    _resolveMountedElement(renderResult, container, selector = 'iframe, video') {
        if (renderResult && typeof renderResult === 'object') return renderResult;
        return container?.querySelector?.(selector) || null;
    }

    /**
     * Releases media resources for a single element (video or iframe).
     * @param {HTMLElement|null} element
     * @param {Function|null} [onBeforeRelease]
     * @private
     */
    _releaseMediaElement(element, onBeforeRelease = null) {
        if (!element || typeof element !== 'object') return;
        const tag = String(element.tagName || '').toUpperCase();
        if (tag === 'VIDEO' || typeof element.pause === 'function') {
            try {
                if (typeof onBeforeRelease === 'function') onBeforeRelease(element);
                element._movieExtensionHls?.destroy?.();
                element._movieExtensionHls = null;
                element.pause?.();
                element.removeAttribute?.('src');
                if ('src' in element && element.src) element.src = '';
                element.load?.();
            } catch (error) {
                console.warn(`[${this.id}] Error releasing video:`, error);
            }
        } else if (tag === 'IFRAME' || 'src' in element) {
            try {
                element.src = 'about:blank';
            } catch (error) {
                console.warn(`[${this.id}] Error releasing iframe:`, error);
            }
        }
    }

    /**
     * Unmounts media safely. When `context.stale === true`, only the superseded
     * `context.element` is released and detached so a newer player already
     * mounted in the shared container is never wiped.
     * @param {Object} [context]
     * @param {Function|null} [onBeforeRelease]
     */
    _safeUnmountMedia(context = {}, onBeforeRelease = null) {
        if (context?.stale === true) {
            const el = context.element;
            if (el && typeof el === 'object') {
                this._releaseMediaElement(el, onBeforeRelease);
                try { el.remove?.(); } catch { /* ignore */ }
            }
            return;
        }
        const container = this.activeContainer || context?.container || null;
        if (!container) return;
        const videos = typeof container.querySelectorAll === 'function'
            ? container.querySelectorAll('video')
            : (container.querySelector?.('video') ? [container.querySelector('video')] : []);
        videos.forEach(video => this._releaseMediaElement(video, onBeforeRelease));
        const iframes = typeof container.querySelectorAll === 'function'
            ? container.querySelectorAll('iframe')
            : (container.querySelector?.('iframe') ? [container.querySelector('iframe')] : []);
        iframes.forEach(iframe => this._releaseMediaElement(iframe));
        container.innerHTML = '';
        if (this.activeContainer === container) this.activeContainer = null;
    }

    /**
     * Unmounts and detaches active player resources.
     * @param {Object} context
     */
    unmount(context = {}) {
        // Default no-op
    }

    /**
     * Disposes of any persistent background resources or caches.
     */
    dispose() {
        // Default no-op
    }
}

if (typeof window !== 'undefined') {
    window.BasePlaybackAdapter = BasePlaybackAdapter;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BasePlaybackAdapter };
}
