/**
 * The player host on Movie Details: the player modal and surface, the frame message
 * channel and skip segments, the player registry, preloading, mounting and the custom player.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsPlayerHost(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

// The page class, for its static members; set by the installer.
let MovieDetailsManager = null;
// Module-scoped value of movie-details.js, handed over through the installer's getter.
let MEDIA_PLAYER_TORRENT_SOURCE = null; // a value, copied from the getter by the installer

class MovieDetailsPlayerHostMethods {
    resetPlayerRegistry() {
        this.unmountActivePlayer();

        Object.values(this.playerRegistry).forEach(entry => {
            const video = entry.container?.querySelector('video');
            if (video) {
                try { video.pause(); } catch { /* Ignore */ }
                video.removeAttribute('src');
                try { video.load(); } catch { /* Ignore */ }
            }

            entry.container?.querySelectorAll('iframe').forEach(iframe => {
                iframe.src = 'about:blank';
            });
            entry.container?.remove();
        });

        this.playerRegistry = {};
        this.activePlayerId = null;
        this.unavailableProviderIds?.clear?.();
        window._playerMounted = false;
    }

    updatePlayerHeaderTitle() {
        if (!this.elements?.videoTitle || !this.selectedMovie) return;
        const baseTitle = this.selectedMovie.nameRu || this.selectedMovie.name || 'Фильм';
        const selection = this.playbackController?.getSelection();
        const subtitleEl = this.elements?.videoSubtitle || (typeof document !== 'undefined' ? document.getElementById('videoSubtitle') : null);

        this.elements.videoTitle.textContent = baseTitle;

        if (selection && selection.seasonNumber != null && selection.episodeNumber != null) {
            let epText = `S${selection.seasonNumber}E${selection.episodeNumber}`;
            if (selection.episodeTitle) {
                epText += ` · ${selection.episodeTitle}`;
            }
            if (subtitleEl) {
                subtitleEl.textContent = epText;
                subtitleEl.style.display = 'block';
            }
        } else if (subtitleEl) {
            // «Кинозал»: a film names its year and length under the title («2014 · 2 ч 49 мин»).
            const minutes = Math.round(Number(this.selectedMovie.duration || this.selectedMovie.movieLength) || 0);
            const length = minutes > 0
                ? [Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} ч` : '', minutes % 60 ? `${minutes % 60} мин` : ''].filter(Boolean).join(' ')
                : '';
            const meta = [this.selectedMovie.year, length].filter(Boolean).join(' · ');
            subtitleEl.textContent = meta;
            subtitleEl.style.display = meta ? 'block' : 'none';
        }
        // «Кинозал»: the episode switch names the episode; a press opens the episode list.
        const episodeLabel = this.elements?.playerEpisodesListBtnLabel;
        if (episodeLabel) {
            const season = Number(selection?.seasonNumber);
            const episode = Number(selection?.episodeNumber);
            episodeLabel.textContent = selection?.seasonNumber != null && selection?.episodeNumber != null
                ? (season === 0 ? `Спецвыпуск ${episode}` : `Сезон ${season}, серия ${episode}`)
                : 'Серии';
        }

        this.updatePlayerNavigationControls();
    }

    restoreProgressForReadyIframe(iframe) {
        if (this.broadcastLock) return;
        const movieId = this.selectedMovie?.kinopoiskId;
        if (!iframe?.contentWindow || movieId == null) return;
        // «С начала»: the frame starts at 0 and skips its own saved position, before
        // PLAYER_START lets it load anything.
        if (this.takePendingPlaybackRestart()) {
            const selection = this.playbackController?.getSelection?.();
            this.postToPlayerFrame(iframe, {
                type: 'PLAYER_RESTART',
                seasonNumber: selection?.seasonNumber ?? null,
                episodeNumber: selection?.episodeNumber ?? null
            });
            return;
        }
        if (!this.progressService) return;

        const selectionContext = this.getPlaybackSelectionContext();
        if (this.isExplicitPlaybackSelection(selectionContext.selection)) {
            // An explicit choice brings its own start (a resume, or the position a
            // provider switch carries); the frame seeks once its media shows that episode.
            const selection = selectionContext.selection;
            const timestamp = Math.floor(Number(selection?.initialTimestamp) || 0);
            if (timestamp > 0) {
                this.postToPlayerFrame(iframe, {
                    type: 'RESTORE_PROGRESS',
                    seasonNumber: selection.seasonNumber ?? null,
                    episodeNumber: selection.episodeNumber ?? null,
                    timestamp
                });
            }
            return;
        }

        const restoreContext = {
            movieId: String(movieId),
            iframe,
            sourceSwitchRequestId: this.sourceSwitchRequestId,
            pageGeneration: this.pageGeneration,
            selectionVersion: selectionContext.selectionVersion,
            selectionSignature: selectionContext.signature
        };
        const previousAttempt = this.progressRestoreAttempt;
        if (previousAttempt
            && previousAttempt.iframe === restoreContext.iframe
            && previousAttempt.movieId === restoreContext.movieId
            && previousAttempt.sourceSwitchRequestId === restoreContext.sourceSwitchRequestId
            && previousAttempt.selectionVersion === restoreContext.selectionVersion
            && previousAttempt.selectionSignature === restoreContext.selectionSignature) {
            return;
        }
        this.progressRestoreAttempt = restoreContext;

        this.progressService.getProgress(movieId).then(progress => {
            const activeIframe = this.elements?.videoContainer?.querySelector?.('iframe[data-player-source-active="true"]')
                || this.elements?.videoContainer?.querySelector?.('iframe');
            const currentSelectionContext = this.getPlaybackSelectionContext();
            const isCurrent = String(this.selectedMovie?.kinopoiskId) === restoreContext.movieId
                && activeIframe === restoreContext.iframe
                && this.sourceSwitchRequestId === restoreContext.sourceSwitchRequestId
                && this.pageGeneration === restoreContext.pageGeneration
                && currentSelectionContext.selectionVersion === restoreContext.selectionVersion
                && currentSelectionContext.signature === restoreContext.selectionSignature
                && !this.isExplicitPlaybackSelection(currentSelectionContext.selection);
            if (!isCurrent || !progress) return;
            const hasEpisode = Boolean(progress.season && progress.episode);
            // The canonical position (cloud-synced, flushed on pause) is the frame's
            // resume point: frames whose address names no title (Venom's `/?kp=`) keep
            // no local position, and a cleared frame storage forgets it. A finished
            // title starts over.
            const timestamp = progress.completed ? 0 : Math.floor(Number(progress.timestamp) || 0);
            if (!hasEpisode && timestamp <= 0) return;

            this.postToPlayerFrame(restoreContext.iframe, {
                type: 'RESTORE_PROGRESS',
                season: progress.season,
                episode: progress.episode,
                seasonNumber: hasEpisode ? progress.season : null,
                episodeNumber: hasEpisode ? progress.episode : null,
                timestamp
            });

            const episodeNumber = this.parsePlaybackNumber(progress.episodeNumber ?? progress.episode);
            if (episodeNumber != null && episodeNumber > 0) {
                this.currentEpisode = episodeNumber;
            }
        }).catch(e => console.error('Error loading progress:', e));
    }

    setupPlayerMessageListener() {
        if (this.messageListenerSetup) return;
        window.addEventListener('message', async (event) => {
            const providerMessage = this.watchRoomController?.handleProviderPlayerMessage(event);
            if (providerMessage?.handled) {
                if (providerMessage.ready) this.watchRoomController?.refreshPlayerBridge();
                return;
            }
            if (!this.isTrustedPlayerMessage(event)) return;

            if (['ROOM_SYNC_PROBE_RESULT', 'ROOM_SYNC_COMMAND_RESULT', 'ROOM_SYNC_TELEMETRY'].includes(event.data.type)) {
                this.watchRoomController?.handlePlayerMessage(event.data);
                return;
            }

            if (event.data.type === 'PLAYER_READY') {
                 if (this.broadcastEpisode && !await this.confirmBroadcastNativeSelection()) return;
                 this.sourceLifecycleWatcher?.cancel?.();
                 this.sourceLifecycleWatcher = null;
                 this.setPlayerSourceState('ready');
                 this.watchRoomController?.refreshPlayerBridge();
                 const iframe = this.elements.videoContainer.querySelector('iframe');
                 if (iframe && iframe.contentWindow) {
                     
                     this.postToPlayerFrame(iframe, {
                         type: 'SET_SOURCES',
                         sources: this.currentSources,
                         currentUrl: this.currentVideoUrl
                     });
                     
                     this.restoreProgressForReadyIframe(iframe);
                     this.startReadyPlayerFrame?.(iframe);
                 } else if (this.elements.videoContainer.querySelector('video') && this.takePendingPlaybackRestart()) {
                     // «С начала» for an extension video: the cleaner on this page skips its resume.
                     this.restartPlaybackFromBeginning();
                 }
            } else if (event.data.type === 'PLAYER_RESUMED') {
                this.showPlayerResumeHint(event.data.timestamp);
            } else if (event.data.type === 'PLAYER_SOURCE_STATE') {
                const { state, url } = event.data;
                if (this.broadcastEpisode && state === 'ready' && !await this.confirmBroadcastNativeSelection()) return;
                const parserId = this.activePlayerId;
                const isActiveSource = url === this.currentVideoUrl || !!parserId;
                if ((state === 'error' || state === 'unavailable') && isActiveSource) {
                    const rawReason = event.data.reason;
                    const httpStatus = Number.isInteger(event.data.status) && event.data.status >= 400 && event.data.status < 600
                        ? event.data.status : null;
                    if (rawReason === 'cdn-forbidden' || (rawReason === 'provider-http-error' && (!httpStatus || httpStatus >= 500))) {
                        window.BaseParserService?.noteFailedEmbedHost?.(url);
                    }
                    if (parserId === 'kinogo' && ['provider-content-not-found', 'provider-http-error', 'provider-empty-page', 'cdn-forbidden'].includes(rawReason)) {
                        const recoveryScheduled = this.retryKinogoAfterContentError(url, { reason: rawReason });
                        if (recoveryScheduled) return;
                        console.warn('[KinogoSearchTrace] fresh provider retry exhausted', {
                            reason: rawReason,
                            providerId: parserId,
                            iframeUrl: url || null,
                            activePlayerId: this.activePlayerId,
                            activeProviderId: this.playbackController?.getActiveProvider?.() || null
                        });
                    }
                    if (parserId) {
                        this.unavailableProviderIds?.add?.(parserId);
                    }
                    const movieId = String(this.selectedMovie?.kinopoiskId || '');
                    this.invalidateSourceCache(movieId);
                    // Only reasons the page knows travel on; a frame's text never does.
                    const reason = ['region-blocked', 'provider-empty-page', 'provider-content-not-found', 'cdn-forbidden', 'provider-http-error'].includes(rawReason)
                        ? rawReason : undefined;
                    const regionMessage = 'Этот источник не работает в вашем регионе.';
                    const cdnForbiddenMessage = 'Сервер источника отклонил загрузку видео. Попробуйте другой источник.';
                    const httpErrorMessage = httpStatus
                        ? `Сервер источника временно недоступен (${httpStatus}). Попробуйте другой источник.`
                        : 'Сервер источника временно недоступен. Попробуйте другой источник.';
                    const stateMessage = reason === 'region-blocked'
                        ? window.PlayerLocale?.t?.('source_region_blocked', {}, regionMessage) || regionMessage
                        : reason === 'cdn-forbidden'
                            ? window.PlayerLocale?.t?.('source_cdn_forbidden', {}, cdnForbiddenMessage) || cdnForbiddenMessage
                            : reason === 'provider-http-error'
                                ? (httpStatus
                                    ? window.PlayerLocale?.t?.('source_http_error_status', { status: httpStatus }, httpErrorMessage) || httpErrorMessage
                                    : window.PlayerLocale?.t?.('source_http_error', {}, httpErrorMessage) || httpErrorMessage)
                                : undefined;
                    this.setPlayerSourceState(state, {
                        reason,
                        message: stateMessage,
                        onRetry: () => this.changeVideoSource(parserId ? `parser:${parserId}` : url),
                        onResearch: () => this.forceResearchSources(
                            parserId ? `parser:${parserId}` : url,
                            parserId
                        )
                    });
                    this.updatePlayerNavigationControls();
                }
            } else if (event.data.type === 'PLAYER_PLAYBACK_STARTED') {
                this.confirmFramePlayback?.();
            } else if (event.data.type === 'PLAYER_PLAYBACK_FAILED') {
                // Only a frame whose film this request confirmed (handleFramePlaybackFailure);
                // its reason and position are checked there, never shown.
                this.handleFramePlaybackFailure?.({ reason: event.data.reason, position: event.data.position });
            } else if (event.data.type === 'PLAYER_START_PROGRESS') {
                this.notePlaybackStartProgress?.();
            } else if (event.data.type === 'PLAYER_PLAYBACK_QUALITY') {
                // The height the active frame's film settled on: SourceQualityMemory.
                const qualityProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
                this.noteSourceQuality?.(qualityProvider, event.data.height);
                this.markSourceQuality?.(qualityProvider, event.data.height);
            } else if (event.data.type === 'PLAYER_EPISODE_ENDED') {
                // A native-bridge frame saw the confirmed episode end: the same countdown
                // as a reliable source's `ended` (subscribeEnded → AutoNextCoordinator).
                // Never in a broadcast or a watch room, never for a report the frame
                // makes while it is being moved to another episode.
                if (this.broadcastEpisode || this.broadcastLock || this.watchRoomController?.room) return;
                const endedSeason = this.parsePlaybackNumber(event.data.seasonNumber);
                const endedEpisode = this.parsePlaybackNumber(event.data.episodeNumber);
                if (this.isStaleNativeProviderReport?.(endedSeason, endedEpisode)) return;
                this.playbackController?.handleFrameEpisodeEnded?.({
                    ...event.data,
                    seasonNumber: endedSeason,
                    episodeNumber: endedEpisode
                });
            } else if (event.data.type === 'PLAYER_EPISODE_RESUMED') {
                this.playbackController?.handleFrameEpisodeResumed?.();
            } else if (event.data.type === 'PLAYER_EPISODE_NAVIGATION_REQUEST') {
                // The frame has just built its player. The canonical picker mode is sent
                // only for 3 s after a navigation update, and a source that took longer to
                // mount (KinoGo's search) never got it, so the provider's own move to the
                // next episode never reached the header. The recompute sends it again.
                this.updatePlayerNavigationControls();
                if (this.playerEpisodeNavigation) this.publishPlayerEpisodeNavigation(this.playerEpisodeNavigation, { force: true });
            } else if (event.data.type === 'PROVIDER_EPISODE_LAYOUT') {
                if (!this.broadcastEpisode && this.noteProviderEpisodeLayout?.(event.data)) {
                    this.updatePlayerNavigationControls();
                    if (this.isEpisodePickerOpen) void this.renderEpisodePickerContent?.();
                }
            } else if (event.data.type === 'PLAYER_EPISODE_NAVIGATE') {
                await this.requestPlayerEpisodeNavigation(event.data.direction);
            } else if (event.data.type === 'PLAYER_CONTROLS_VISIBILITY') {
                // «Кинозал»: the title bar fades with the player's own controls.
                this.elements?.playerStage?.classList.toggle('is-quiet', event.data.visible === false);
                if (this.getPlayerModal?.().isMini?.()) this.publishPlayerPresentation(true);
            } else if (event.data.type === 'PLAYER_EPISODE_PICKER_TOGGLE') {
                // The player's «Серии» button and its E key: the list in the header.
                if (!this.broadcastEpisode && this.playerEpisodeNavigation?.picker === true) this.toggleEpisodePicker();
            } else if (event.data.type === 'PLAYER_SOURCE_LIST_REQUEST') {
                // The player's settings opened: its «Источник» section lists the source pill's choices.
                this.publishPlayerSourceList();
                void this.publishPlayerRememberState();
            } else if (event.data.type === 'PLAYER_REMEMBER_SET') {
                // «Запомнить выбор для этого сериала»: keep or stop keeping the title's dub and quality.
                const id = this.selectedMovie?.kinopoiskId;
                if (!id || typeof event.data.enabled !== 'boolean' || !globalThis.WatchPreferences) return;
                await globalThis.WatchPreferences.patch(id, { remember: event.data.enabled });
                await this.publishPlayerRememberState();
            } else if (event.data.type === 'PLAYER_SOURCE_SELECT') {
                // A choice in that section is a press on the pill's button: the same switch path.
                if (typeof event.data.value !== 'string') return;
                if (this.broadcastEpisode && event.data.value.startsWith('parser:')) {
                    const providerId = event.data.value.slice('parser:'.length);
                    if (!this.canUseBroadcastSource?.(providerId, { report: false })) return;
                }
                const button = [...(this.elements.sourceButtonsContainer?.querySelectorAll('.source-btn') || [])]
                    .find(node => node.dataset.value === event.data.value && !node.hidden && !node.disabled);
                button?.click();
            } else if (event.data.type === 'PLAYER_SKIP_SEGMENTS_REQUEST') {
                await this.answerSkipSegmentsRequest(event);
            } else if (event.data.type === 'PLAYER_CREDITS_DETECTED') {
                // The player saw this film's credits begin: kept for its next opening.
                await this.rememberDetectedCredits(event.data);
            } else if (event.data.type === 'PLAYER_EPISODE_MARKS') {
                // The player found the opening or the credits of this episode in the picture.
                await this.rememberEpisodeMarks(event);
            } else if (event.data.type === 'PLAYER_OPENING_PRINTS') {
                await this.rememberOpeningPrints(event.data);
            } else if (event.data.type === 'PLAYER_RATING_PROMPT') {
                this.handlePlayerRatingPrompt(event.data, event);
            } else if (event.data.type === 'PLAYER_RATE_SUBMIT') {
                await this.submitInPlayerRating(event.data.rating, { mediaKey: event.data.mediaKey, sourceEvent: event });
            } else if (event.data.type === 'PLAYER_RATE_OPEN_DIALOG') {
                this.openInPlayerRatingDialog();
            } else if (event.data.type === 'PLAYER_RATE_DISMISS') {
                this.dismissPlayerRatingPrompt(event.data.mediaKey);
            } else if (event.data.type === 'UPDATE_WATCHING_PROGRESS') {
                if (this.broadcastEpisode && this.broadcastNativeSelectionReady === false) return;
                const {
                    season,
                    episode,
                    seasonNumber,
                    episodeNumber,
                    timestamp,
                    selectionVersion,
                    providerId,
                    origin
                } = event.data;
                const currentSelection = this.playbackController?.getSelection?.();
                const activeAdapter = this.playbackController?.getAdapter?.(
                    this.playbackController?.getActiveProvider?.()
                );
                const canonicalNativeBridge = activeAdapter?.getSelectionMode?.() === 'NATIVE_BRIDGE'
                    && activeAdapter?.supportsEpisodePicker?.();
                if (canonicalNativeBridge
                    && origin === 'USER_PROVIDER_SELECTION'
                    && event.data.providerState !== 'NATIVE_DOM') {
                    console.info('[MovieDetails] Ignored legacy provider progress in canonical native bridge mode:', event.data);
                    return;
                }
                const incomingSeasonNumber = this.parsePlaybackNumber(seasonNumber ?? season);
                const incomingEpisodeNumber = this.parsePlaybackNumber(episodeNumber ?? episode);
                if (this.isStaleNativeProviderReport?.(incomingSeasonNumber, incomingEpisodeNumber)) return;
                if (this.broadcastEpisode && ((incomingSeasonNumber != null
                    && incomingSeasonNumber !== this.broadcastEpisode.seasonNumber)
                    || (incomingEpisodeNumber != null && incomingEpisodeNumber !== this.broadcastEpisode.episodeNumber))) {
                    this.unmountActivePlayer();
                    this.setPlayerSourceState('unavailable', { message: 'Источник попытался переключить серию эфира.' });
                    return;
                }
                if (this.isExplicitPlaybackSelection(currentSelection)
                    && origin !== 'USER_PROVIDER_SELECTION'
                    && ((incomingSeasonNumber != null
                        && currentSelection.seasonNumber != null
                        && incomingSeasonNumber !== Number(currentSelection.seasonNumber))
                        || (incomingEpisodeNumber != null
                            && currentSelection.episodeNumber != null
                            && incomingEpisodeNumber !== Number(currentSelection.episodeNumber)))) {
                    return;
                }
                if (this.playbackController) {
                    this.playbackController.handleProgressUpdate({
                        season,
                        episode,
                        seasonNumber,
                        episodeNumber,
                        timestamp,
                        selectionVersion,
                        providerId,
                        origin,
                        movieId: this.selectedMovie?.kinopoiskId
                    });
                }
            } else if (event.data.type === 'EPISODE_CHANGED') {
                if (this.broadcastLock) {
                    if (this.broadcastNativeSelectionReady === false) return;
                    const actualSeason = this.parsePlaybackNumber(event.data.seasonNumber ?? event.data.season);
                    const actualEpisode = this.parsePlaybackNumber(event.data.episodeNumber ?? event.data.episode);
                    if (this.broadcastEpisode && (actualSeason !== this.broadcastEpisode.seasonNumber
                        || actualEpisode !== this.broadcastEpisode.episodeNumber)) {
                        this.unmountActivePlayer();
                        this.setPlayerSourceState('unavailable', { message: 'Источник попытался переключить серию эфира.' });
                    }
                    return;
                }
                const {
                    episode,
                    season,
                    seasonNumber,
                    origin,
                    providerId,
                    providerState
                } = event.data;
                if (this.isStaleNativeProviderReport?.(
                    this.parsePlaybackNumber(seasonNumber ?? season),
                    this.parsePlaybackNumber(event.data.episodeNumber ?? episode)
                )) return;
                const currentSel = this.playbackController?.getSelection();
                const activeAdapter = this.playbackController?.getAdapter?.(
                    this.playbackController?.getActiveProvider?.()
                );
                const canonicalNativeBridge = activeAdapter?.getSelectionMode?.() === 'NATIVE_BRIDGE'
                    && activeAdapter?.supportsEpisodePicker?.();
                if (canonicalNativeBridge
                    && origin === 'USER_PROVIDER_SELECTION'
                    && providerState !== 'NATIVE_DOM') {
                    console.info('[MovieDetails] Ignored legacy provider episode event in canonical native bridge mode:', event.data);
                    return;
                }
                const isExplicitSelection = currentSel && [
                    'SEASONS_TAB',
                    'PLAYER_NAVIGATION',
                    'AUTO_NEXT',
                    'RESUME',
                    'NEXT_EPISODE_HERO',
                    'PROVIDER_SWITCH',
                    'PLAYER_PROVIDER_PICKER'
                ].includes(currentSel.source);

                // Guard: ignore messages that do not come from genuine user action inside the provider (Part 18 & 19)
                if (isExplicitSelection && origin !== 'USER_PROVIDER_SELECTION') {
                    console.log('[MovieDetails] Ignored non-user EPISODE_CHANGED event during explicit selection:', event.data);
                } else {
                    const epNum = typeof episode === 'number' ? episode : parseInt(String(episode).replace(/\D+/g, ''), 10);
                    if (!Number.isNaN(epNum) && epNum > 0) {
                        this.currentEpisode = epNum;
                        if (this.playbackController && currentSel) {
                            const updatePayload = { episodeNumber: epNum };
                            const sNum = typeof seasonNumber === 'number'
                                ? seasonNumber
                                : (typeof season === 'number' ? season : parseInt(String(season || '').replace(/\D+/g, ''), 10));
                            if (!Number.isNaN(sNum) && sNum > 0) {
                                updatePayload.seasonNumber = sNum;
                            }
                            if (providerId && providerState === 'NATIVE_DOM') {
                                updatePayload.providerId = providerId;
                            }
                            this.playbackController.updateSelection(updatePayload);
                            this.updatePlayerHeaderTitle();
                            // The arrows and the player's own bar describe the episode
                            // around this one now, not the one the provider left.
                            this.updatePlayerNavigationControls();
                        }
                    }
                }
            } else if (event.data.type === 'SEASONVAR_PLAYBACK_STATE') {
                if (this.broadcastEpisode && (Number(event.data.activeSeasonNumber) !== this.broadcastEpisode.seasonNumber
                    || Number(event.data.activeEpisodeNumber) !== this.broadcastEpisode.episodeNumber)) {
                    this.unmountActivePlayer();
                    this.setPlayerSourceState('unavailable', { message: 'Источник не подтвердил серию из программы эфира.' });
                    return;
                }
                this.currentSeasonvarPlaybackState = event.data;
                this.updatePlayerNavigationControls();
                if (this.isEpisodePickerOpen) {
                    this.renderEpisodePickerContent();
                }
            } else if (event.data.type === 'PIP_ENTER') {
                this.minimizePlayer(false);
            } else if (event.data.type === 'PIP_EXIT') {
                this.restorePlayer();
            }
        });
        this.messageListenerSetup = true;
    }

    getPlayerSurface() {
        if (!this.playerSurface) {
            this.playerSurface = new MovieDetailsPlayerSurface({
                getContainer: () => this.elements?.videoContainer
            });
        }
        return this.playerSurface;
    }

    getSafeWebUrl(url) {
        return MovieDetailsPlayerSurface.getSafeWebUrl(url);
    }

    renderFrameInto(container, url, options = {}) {
        return MovieDetailsPlayerSurface.renderFrameInto(container, url, options);
    }

    renderPlayerPlaceholder(message) {
        this.getPlayerSurface().showPlaceholder(message);
    }

    getPlayerFrameOrigin(iframe) {
        try {
            const url = new URL(iframe?.src || iframe?.getAttribute?.('src') || '', window.location?.href);
            if (url.origin !== 'null') return url.origin;
            return url.protocol === 'chrome-extension:' && url.host ? `${url.protocol}//${url.host}` : null;
        } catch {
            return null;
        }
    }

    // Commands are addressed to the frame's expected origin. If a provider
    // frame navigates elsewhere, the browser drops them instead of leaking
    // playback state to the new document.
    /**
     * Player shortcuts pressed while focus sits on the player stage outside the
     * provider frame (after clicking around the iframe) are forwarded to the
     * frame's player, so Space and the arrows work without clicking the video.
     */
    bindPlayerShortcutForwarding() {
        const stage = document.getElementById('playerStage');
        if (!stage || stage.dataset.shortcutForwarding === 'true') return;
        stage.dataset.shortcutForwarding = 'true';
        stage.addEventListener('keydown', (event) => {
            if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
            const key = MovieDetailsManager.playerShortcutKey(event);
            if (!MovieDetailsManager.PLAYER_SHORTCUT_KEYS.has(key)) return;
            const target = event.target;
            if (target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),dialog,[role="menu"]')) return;
            if (key === ' ' && target?.closest?.('button,[role="button"]')) return;
            const iframe = this.elements.videoContainer?.querySelector('iframe');
            if (!iframe || !this.postToPlayerFrame(iframe, { type: 'PLAYER_SHORTCUT', key })) return;
            event.preventDefault();
        });
    }

    postToPlayerFrame(iframe, message) {
        const targetOrigin = this.getPlayerFrameOrigin(iframe);
        if (!targetOrigin || !iframe?.contentWindow) return false;
        try {
            iframe.contentWindow.postMessage(message, targetOrigin);
            return true;
        } catch {
            return false;
        }
    }

    isTrustedPlayerMessage(event) {
        const playerMessageTypes = new Set([
            'PLAYER_READY',
            'PLAYER_SOURCE_STATE',
            'PLAYER_PLAYBACK_STARTED',
            'PLAYER_PLAYBACK_FAILED',
            'PLAYER_START_PROGRESS',
            'PLAYER_PLAYBACK_QUALITY',
            'PLAYER_EPISODE_ENDED',
            'PLAYER_EPISODE_RESUMED',
            'PLAYER_RESUMED',
            'PLAYER_EPISODE_NAVIGATE',
            'PLAYER_EPISODE_PICKER_TOGGLE',
            'PLAYER_SOURCE_LIST_REQUEST',
            'PLAYER_SOURCE_SELECT',
            'PLAYER_REMEMBER_SET',
            'PLAYER_CONTROLS_VISIBILITY',
            'PLAYER_EPISODE_NAVIGATION_REQUEST',
            'PLAYER_SKIP_SEGMENTS_REQUEST',
            'PLAYER_CREDITS_DETECTED',
            'PLAYER_EPISODE_MARKS',
            'PLAYER_OPENING_PRINTS',
            'PLAYER_RATING_PROMPT',
            'PLAYER_RATE_SUBMIT',
            'PLAYER_RATE_OPEN_DIALOG',
            'PLAYER_RATE_DISMISS',
            'UPDATE_WATCHING_PROGRESS',
            'EPISODE_CHANGED',
            'PIP_ENTER',
            'PIP_EXIT',
            'SEASONVAR_PLAYBACK_STATE',
            'ROOM_SYNC_PROBE_RESULT',
            'ROOM_SYNC_COMMAND_RESULT',
            'ROOM_SYNC_TELEMETRY'
        ]);
        if (!playerMessageTypes.has(event?.data?.type)) return false;

        const iframe = this.elements.videoContainer?.querySelector?.('iframe[data-player-source-active="true"]')
            || this.elements.videoContainer?.querySelector?.('iframe');
        if (iframe?.contentWindow) {
            if (event.source !== iframe.contentWindow) return false;

            const iframeRequestId = iframe.dataset?.playerRequestId;
            if (iframeRequestId && Number(iframeRequestId) !== this.sourceSwitchRequestId) return false;

            try {
                const expectedUrl = new URL(iframe.src, window.location.href);
                const expectedOrigin = expectedUrl.origin === 'null'
                    && expectedUrl.protocol === 'chrome-extension:'
                    && expectedUrl.host
                    ? `${expectedUrl.protocol}//${expectedUrl.host}`
                    : expectedUrl.origin;
                return event.origin === expectedOrigin;
            } catch (error) {
                console.warn('[MovieDetails] Rejecting player message with invalid iframe origin:', error);
                return false;
            }
        }

        const video = this.elements.videoContainer?.querySelector?.('video');
        return !!video
            && event.source === window
            && event.origin === window.location.origin;
    }

    /**
     * The title's sources for the player's «Источник» settings section, read from the source
     * pill's buttons (name without the state mark, the playing one marked). A broadcast sends
     * none: its source is not the viewer's to change.
     */
    publishPlayerSourceList() {
        const buttons = [...(this.elements?.sourceButtonsContainer?.querySelectorAll?.('.source-btn') || [])]
            .filter(node => !node.hidden && !node.disabled && node.dataset.value)
            .filter(node => {
                if (!this.broadcastEpisode) return true;
                if (!node.dataset.value.startsWith('parser:')) return false;
                return this.canUseBroadcastSource?.(node.dataset.value.slice('parser:'.length), { report: false }) === true;
            });
        const sources = buttons.map(node => ({
            value: node.dataset.value,
            active: node.classList.contains('active'),
            label: [...node.childNodes].filter(child => !child.classList?.contains('source-btn__state'))
                .map(child => child.textContent).join('').trim(),
            // The same «до 1080p» / «WEB-DL» and bars as the pill's list (PlayerSources.refreshSourceButtonStates).
            quality: /^\d{3,4}p$/.test(node.dataset.quality || '') ? node.dataset.quality : null,
            qualityText: typeof node.dataset.qualityText === 'string' && node.dataset.qualityText.trim()
                ? node.dataset.qualityText.trim().slice(0, 32) : null,
            signal: /^[0-4]$/.test(node.dataset.signal || '') ? Number(node.dataset.signal) : null
        })).filter(source => source.label);
        const message = { type: 'PLAYER_SOURCE_LIST', sources };
        const frames = this.elements?.videoContainer?.querySelectorAll?.('iframe') || [];
        Array.from(frames).forEach(frame => this.postToPlayerFrame(frame, message));
        if (typeof window !== 'undefined' && typeof window.postMessage === 'function' && window.location?.origin) {
            try { window.postMessage(message, window.location.origin); } catch { /* the page is closing */ }
        }
    }

    /** Whether this title keeps the viewer's choice, for the switch under the player's settings. */
    async publishPlayerRememberState() {
        const movie = this.selectedMovie;
        const id = movie?.kinopoiskId;
        const prefs = globalThis.WatchPreferences;
        const series = Boolean(movie?.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie?.type));
        const message = !id || !prefs
            ? { type: 'PLAYER_REMEMBER_STATE', enabled: null }
            : { type: 'PLAYER_REMEMBER_STATE', enabled: await prefs.remembers(id), series };
        const frames = this.elements?.videoContainer?.querySelectorAll?.('iframe') || [];
        Array.from(frames).forEach(frame => this.postToPlayerFrame(frame, message));
        if (typeof window !== 'undefined' && typeof window.postMessage === 'function' && window.location?.origin) {
            try { window.postMessage(message, window.location.origin); } catch { /* the page is closing */ }
        }
    }

    showVideoModal() {
        this.updatePlayerHeaderTitle();
        this.getPlayerModal().open();
    }

    /** The episode the player is showing, as the skip controls know it. */
    getSkipSegmentsEpisode() {
        const selection = this.playbackController?.getSelection?.();
        const episode = Number(selection?.episodeNumber);
        if (!this.selectedMovie || !Number.isInteger(episode) || episode < 1) return null;
        const season = Number(selection.seasonNumber) > 0 ? Number(selection.seasonNumber) : 1;
        return { season, episode, key: `${this.selectedMovie.kinopoiskId}:${season}:${episode}` };
    }

    /**
     * A film (not a series) on screen: its chapters are «фильм / титры», keyed `film:<id>`.
     * Null for a series, whose chapters are per episode (getSkipSegmentsEpisode).
     */
    getSkipSegmentsFilm() {
        const movie = this.selectedMovie;
        if (!movie?.kinopoiskId || !/^\d{1,12}$/.test(String(movie.kinopoiskId))) return null;
        if (typeof isSeriesMedia !== 'function' || isSeriesMedia(movie)) return null;
        return { film: true, key: `film:${movie.kinopoiskId}` };
    }

    async getSkipSegmentsServiceInstance() {
        if (this.skipSegmentsService) return this.skipSegmentsService;
        if (typeof SkipSegmentsService === 'undefined') {
            await LazyLoader.loadScript('../../shared/services/player/SkipSegmentsService.js');
        }
        this.skipSegmentsService = new SkipSegmentsService();
        return this.skipSegmentsService;
    }

    /** PLAYER_CREDITS_DETECTED from the player of the film on screen: stored by title and length. */
    async rememberDetectedCredits(data) {
        const film = this.getSkipSegmentsFilm();
        if (!film || data?.filmKey !== film.key || this.broadcastEpisode) return;
        const duration = Number(data.duration);
        const start = Number(data.start);
        if (!(duration > 600) || !Number.isFinite(start) || start < duration * 0.5 || start > duration - 5) return;
        try {
            const service = await this.getSkipSegmentsServiceInstance();
            await service.rememberDetectedCredits(film.key, duration, start, {
                scenes: Array.isArray(data.scenes) ? data.scenes : [],
                scanned: data.scanned === true
            });
        } catch (error) {
            console.warn('[SkipSegments] Could not keep detected credits:', error?.message || error);
        }
    }

    /**
     * PLAYER_EPISODE_MARKS: what the player found in the episode on screen is kept, and its marks
     * are told again: the service weighs what the databases say against what was seen.
     */
    async rememberEpisodeMarks(event) {
        const { episodeKey, duration, intro, introFinal, other, credits, creditsSearched } = event.data;
        if (this.broadcastEpisode || !episodeKey || this.getSkipSegmentsEpisode()?.key !== episodeKey) return;
        try {
            const service = await this.getSkipSegmentsServiceInstance();
            const kept = await service.rememberEpisodeMarks(episodeKey, duration, intro
                ? { intro, introFinal: introFinal === true }
                : { credits: credits || null, creditsSearched: creditsSearched === true });
            if (!kept) return;
            if (intro && introFinal === true && other) await service.rememberOtherOpening(episodeKey, other);
        } catch (error) {
            console.warn('[SkipSegments] Could not keep the marks found:', error?.message || error);
            return;
        }
        await this.answerSkipSegmentsRequest(event, { again: true });
    }

    /** PLAYER_OPENING_PRINTS: the beginning of this episode, for finding the opening of the next ones. */
    async rememberOpeningPrints({ episodeKey, duration, prints }) {
        if (this.broadcastEpisode || !episodeKey || this.getSkipSegmentsEpisode()?.key !== episodeKey) return;
        try {
            const service = await this.getSkipSegmentsServiceInstance();
            await service.rememberOpeningPrints(episodeKey, duration, prints);
        } catch (error) {
            console.warn('[SkipSegments] Could not keep the opening prints:', error?.message || error);
        }
    }

    /**
     * Another episode was selected: the player drops the previous one's segments and asks
     * again once its new video knows its length (PLAYER_SKIP_SEGMENTS_REQUEST).
     */
    notifySkipSegmentsEpisode(selection) {
        const episode = Number(selection?.episodeNumber);
        const key = Number.isInteger(episode) && episode > 0
            ? `${this.selectedMovie?.kinopoiskId}:${Number(selection.seasonNumber) || 1}:${episode}` : null;
        if (key === this.skipSegmentsEpisodeKey) return;
        this.skipSegmentsEpisodeKey = key;
        this.hidePlayerRatingPrompt?.();
        const message = { type: 'PLAYER_SKIP_SEGMENTS_RESET' };
        const iframe = this.elements?.videoContainer?.querySelector?.('iframe');
        if (iframe?.contentWindow) this.postToPlayerFrame(iframe, message);
        else if (this.elements?.videoContainer?.querySelector?.('video')) window.postMessage(message, window.location.origin);
    }

    /**
     * Answers the player's request for the opening, recap and credits of the episode playing.
     * The first answer comes at once (is this an episode at all), the segments follow when found,
     * with what the player should still look for in the picture (`search`). `again`: the same
     * request answered once more, after the player found something.
     */
    async answerSkipSegmentsRequest(event, { again = false } = {}) {
        const requestId = event.data?.requestId;
        const duration = Number(event.data?.duration);
        const reply = payload => {
            const message = { type: 'PLAYER_SKIP_SEGMENTS', requestId, ...payload };
            try {
                if (event.source === window) window.postMessage(message, window.location.origin);
                else event.source?.postMessage(message, event.origin);
            } catch { /* The player is gone. */ }
        };
        const target = this.getSkipSegmentsEpisode();
        const movie = this.selectedMovie;
        const anime = Boolean(this.getWatchRankOptions?.().anime);
        // Nothing automatic where others watch along: a broadcast or a watch room.
        const automatic = !this.watchRoomController?.room && !this.broadcastEpisode;
        // A source that finds videos by the title alone (Rutube, OPAQUE) may play another
        // episode or a cut of another length; a database without a reference length would then
        // put the opening and the chapters in the wrong place.
        const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
        const opaque = this.playbackController?.getAdapter?.(activeProvider)?.getProgressConfidence?.() === 'OPAQUE';
        const film = !target && !opaque ? this.getSkipSegmentsFilm() : null;
        if (film) {
            await this.answerFilmSkipSegments({ reply, film, movie, automatic, duration });
            return;
        }
        if (!target || opaque) {
            reply({ episodic: false, film: Boolean(!target && this.getSkipSegmentsFilm()), segments: null });
            return;
        }
        if (!again) reply({ episodic: true, anime, automatic, episodeKey: target.key, segments: null, pending: true });
        let segments = null;
        let search = null;
        try {
            const service = await this.getSkipSegmentsServiceInstance();
            const found = await service.getEpisodeSegments({
                episodeKey: target.key,
                title: {
                    name: movie?.name || movie?.nameRu || '',
                    alternativeName: movie?.alternativeName || movie?.nameOriginal || '',
                    enName: movie?.enName || movie?.nameEn || '',
                    year: Number(movie?.year) || null
                },
                ids: {
                    tmdb: movie?.tmdbId || movie?.identity?.tmdbId || movie?.externalId?.tmdb || null,
                    imdb: movie?.identity?.imdbId || movie?.externalId?.imdb || movie?.imdbId || null
                },
                anime,
                season: target.season,
                episode: target.episode,
                duration: Number.isFinite(duration) && duration > 0 ? duration : 0
            });
            segments = found.segments;
            if (!this.broadcastEpisode) {
                search = {
                    credits: found.search.credits,
                    opening: found.search.opening ? { references: await service.openingReferences(target.key), expected: found.search.expected || null } : null
                };
            }
        } catch (error) {
            console.warn('[SkipSegments] Lookup failed:', error?.message || error);
        }
        // The viewer may have moved on while the databases answered.
        if (this.getSkipSegmentsEpisode()?.key !== target.key) return;
        reply({ episodic: true, anime, automatic, episodeKey: target.key, segments, search, pending: false });
    }

    /**
     * A film's chapters: what the player found on an earlier viewing, else TheIntroDB's movie
     * entry. `film: true` also lets the player look for the credits itself when none are known.
     */
    async answerFilmSkipSegments({ reply, film, movie, automatic, duration }) {
        const base = { episodic: true, film: true, anime: false, automatic, episodeKey: film.key };
        reply({ ...base, segments: null, pending: true });
        let segments = null;
        try {
            const service = await this.getSkipSegmentsServiceInstance();
            segments = await service.getFilmSegments({
                ids: {
                    tmdb: movie?.tmdbId || movie?.identity?.tmdbId || movie?.externalId?.tmdb || null,
                    imdb: movie?.identity?.imdbId || movie?.externalId?.imdb || movie?.imdbId || null
                },
                duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
                filmKey: film.key
            });
        } catch (error) {
            console.warn('[SkipSegments] Film lookup failed:', error?.message || error);
        }
        if (this.getSkipSegmentsFilm()?.key !== film.key) return;
        reply({ ...base, segments, pending: false });
    }

    /**
     * Eligibility & metadata for the in-player rating card («Оценить произведение» for a film,
     * «Оценить серию» for a series episode). Returns null when the user cannot rate here
     * (guest, broadcast, unreleased episode, or series without TMDB episode-rating access).
     */
    getPlayerRatingContext() {
        const movie = this.selectedMovie;
        if (!movie || !this.currentUser || this.broadcastEpisode || this.broadcastLock) return null;
        const movieId = String(movie.kinopoiskId || '');
        if (!movieId) return null;
        const isSeries = typeof isSeriesMedia === 'function' && isSeriesMedia(movie);
        if (isSeries) {
            if (!this.hasEpisodeRatingAccess?.() || this.hasEpisodeRatingsPermissionDenied?.()) return null;
            const selection = this.playbackController?.getSelection?.();
            const episodeNumber = Number(selection?.episodeNumber);
            if (!Number.isInteger(episodeNumber) || episodeNumber < 1) return null;
            const seasonNumber = Number(selection?.seasonNumber) > 0 ? Number(selection.seasonNumber) : 1;
            const meta = this.findEpisodeMetaForRating?.(seasonNumber, episodeNumber) || null;
            if (meta && typeof this.isEpisodeReleasedForRating === 'function'
                && !this.isEpisodeReleasedForRating(meta.episode, meta.seasonAirDate)) {
                return null;
            }
            const existingScore = Number(this.getEpisodeRatingFor?.(seasonNumber, episodeNumber)?.r) || 0;
            const subject = meta?.name
                ? `S${seasonNumber}E${episodeNumber} · ${meta.name}`
                : `Сезон ${seasonNumber}, Серия ${episodeNumber}`;
            return {
                kind: 'episode',
                mediaKey: `ep:${movieId}:${seasonNumber}:${episodeNumber}`,
                movieId,
                seasonNumber,
                episodeNumber,
                tmdbEpisodeId: meta?.tmdbEpisodeId || null,
                eyebrow: window.PlayerLocale?.t?.('rate_episode', {}, 'Оценить серию') || 'Оценить серию',
                subject,
                existingScore
            };
        }
        const existingScore = Number(this.currentPersonalRating?.rating) || 0;
        return {
            kind: 'film',
            mediaKey: `film:${movieId}`,
            movieId,
            eyebrow: window.PlayerLocale?.t?.('rate_title', {}, 'Оценить произведение') || 'Оценить произведение',
            subject: movie.name || movie.alternativeName || '',
            existingScore
        };
    }

    publishPlayerRatingState(payload, sourceEvent = null) {
        const message = { type: 'PLAYER_RATING_STATE', ...payload };
        if (sourceEvent?.source) {
            try {
                if (sourceEvent.source === window) window.postMessage(message, window.location.origin);
                else sourceEvent.source.postMessage(message, sourceEvent.origin);
                return;
            } catch { /* fall through to active surface */ }
        }
        const frames = this.elements?.videoContainer?.querySelectorAll?.('iframe') || [];
        Array.from(frames).forEach(frame => this.postToPlayerFrame(frame, message));
        if (typeof window !== 'undefined' && typeof window.postMessage === 'function' && window.location?.origin) {
            try { window.postMessage(message, window.location.origin); } catch { /* ignore */ }
        }
    }

    handlePlayerRatingPrompt(data = {}, sourceEvent = null) {
        const active = data?.active === true;
        if (!active) {
            if (this.playerRatingPromptState?.saving) return;
            if (!this.playerRatingPromptState?.saved) {
                this.hidePlayerRatingPrompt();
                this.publishPlayerRatingState({ eligible: false, active: false }, sourceEvent);
            }
            return;
        }
        const ctx = this.getPlayerRatingContext();
        this.playerRatingDismissedKeys ||= new Set();
        if (!ctx || ctx.existingScore > 0 || this.playerRatingDismissedKeys.has(ctx.mediaKey)) {
            this.hidePlayerRatingPrompt();
            this.publishPlayerRatingState({ eligible: false, active: false, mediaKey: ctx?.mediaKey || null }, sourceEvent);
            return;
        }
        if (this.playerRatingPromptState?.saving && this.playerRatingPromptState.mediaKey === ctx.mediaKey) {
            return;
        }
        this.renderPlayerRatingPrompt(ctx);
        this.publishPlayerRatingState({
            eligible: true,
            active: true,
            kind: ctx.kind,
            mediaKey: ctx.mediaKey,
            eyebrow: ctx.eyebrow,
            subject: ctx.subject,
            score: 0,
            saving: false,
            saved: false,
            error: false
        }, sourceEvent);
    }

    ensurePlayerRatingPromptBound() {
        const root = this.elements?.playerRatingPrompt;
        const scale = this.elements?.playerRatingScale;
        if (!root || !scale || root.dataset.bound === 'true') return;
        root.dataset.bound = 'true';

        scale.replaceChildren();
        for (let value = 1; value <= 10; value += 1) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'player-rating-prompt__btn';
            btn.dataset.rating = String(value);
            btn.setAttribute('role', 'radio');
            btn.setAttribute('aria-checked', 'false');
            btn.setAttribute('aria-label', `Оценка ${value} из 10`);
            btn.textContent = String(value);
            scale.appendChild(btn);
        }

        const setPreview = preview => {
            const isSaving = Boolean(this.playerRatingPromptState?.saving);
            const selected = Number(this.playerRatingPromptState?.score) || 0;
            const activeScore = !isSaving && preview > 0 ? preview : selected;
            scale.querySelectorAll('.player-rating-prompt__btn').forEach(btn => {
                const n = Number(btn.dataset.rating);
                btn.classList.toggle('is-preview', !isSaving && preview > 0 && n <= preview);
                btn.classList.toggle('is-selected', selected > 0 && n <= selected);
                btn.classList.toggle('is-pending', isSaving && selected > 0 && n === selected);
                btn.setAttribute('aria-checked', String(selected > 0 && n === selected));
            });
            if (this.elements.playerRatingHint) {
                if (isSaving) {
                    this.elements.playerRatingHint.textContent = window.PlayerLocale?.t?.('rate_saving', {}, 'Сохраняем…') || 'Сохраняем…';
                } else if (this.playerRatingPromptState?.error && preview <= 0) {
                    this.elements.playerRatingHint.textContent = window.PlayerLocale?.t?.('rate_save_error', {}, 'Не удалось сохранить оценку') || 'Не удалось сохранить оценку';
                } else if (this.playerRatingPromptState?.saved && preview <= 0) {
                    const kind = this.playerRatingPromptState.kind;
                    this.elements.playerRatingHint.textContent = kind === 'episode'
                        ? `Оценка серии: ${selected}/10`
                        : `Ваша оценка: ${selected}/10`;
                } else {
                    this.elements.playerRatingHint.textContent = activeScore > 0
                        ? `${activeScore} / 10`
                        : (window.PlayerLocale?.t?.('rate_choose', {}, 'Выберите оценку') || 'Выберите оценку');
                }
            }
        };
        this._syncPlayerRatingPreview = setPreview;

        scale.addEventListener('mouseover', event => {
            if (this.playerRatingPromptState?.saving) return;
            const btn = event.target?.closest?.('.player-rating-prompt__btn');
            if (!btn || btn.disabled) return;
            setPreview(Number(btn.dataset.rating) || 0);
        });
        scale.addEventListener('mouseout', event => {
            if (!scale.contains(event.relatedTarget)) setPreview(0);
        });
        scale.addEventListener('click', event => {
            const btn = event.target?.closest?.('.player-rating-prompt__btn');
            if (!btn || btn.disabled) return;
            const rating = Number(btn.dataset.rating);
            void this.submitInPlayerRating(rating, { mediaKey: this.playerRatingPromptState?.mediaKey });
        });
        scale.addEventListener('keydown', event => {
            if (this.playerRatingPromptState?.saving) return;
            const buttons = [...scale.querySelectorAll('.player-rating-prompt__btn')];
            const index = buttons.indexOf(event.target);
            if (index < 0) return;
            const next = { ArrowLeft: Math.max(0, index - 1), ArrowDown: Math.max(0, index - 1),
                ArrowRight: Math.min(9, index + 1), ArrowUp: Math.min(9, index + 1), Home: 0, End: 9 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            buttons[next]?.focus();
            setPreview(next + 1);
        });
        this.elements.playerRatingCloseBtn?.addEventListener('click', () => {
            this.dismissPlayerRatingPrompt();
        });
        this.elements.playerRatingReviewBtn?.addEventListener('click', () => {
            this.openInPlayerRatingDialog();
        });
        root.addEventListener('mouseenter', () => {
            clearTimeout(this.playerRatingAutoHideTimer);
            this.playerRatingAutoHideTimer = null;
        });
        root.addEventListener('mouseleave', () => {
            if (this.playerRatingPromptState?.saved) this.schedulePlayerRatingAutoHide();
        });
    }

    renderPlayerRatingPrompt(ctx) {
        const root = this.elements?.playerRatingPrompt;
        if (!root) return;
        this.ensurePlayerRatingPromptBound();
        clearTimeout(this.playerRatingAutoHideTimer);
        this.playerRatingAutoHideTimer = null;
        this.playerRatingPromptState = { ...ctx, score: 0, saving: false, saved: false, error: false };
        root.dataset.saved = 'false';
        root.dataset.saving = 'false';
        root.removeAttribute?.('aria-busy');
        root.dataset.kind = ctx.kind;
        if (this.elements.playerRatingEyebrow) this.elements.playerRatingEyebrow.textContent = ctx.eyebrow;
        if (this.elements.playerRatingSubject) this.elements.playerRatingSubject.textContent = ctx.subject;
        if (this.elements.playerRatingReviewBtn) {
            this.elements.playerRatingReviewBtn.hidden = ctx.kind !== 'film';
            this.elements.playerRatingReviewBtn.disabled = false;
            this.elements.playerRatingReviewBtn.textContent = window.PlayerLocale?.t?.('rate_add_review', {}, 'Написать отзыв') || 'Написать отзыв';
        }
        this.elements.playerRatingScale?.querySelectorAll('.player-rating-prompt__btn').forEach(btn => {
            btn.disabled = false;
            btn.classList?.remove('is-pending');
        });
        this._syncPlayerRatingPreview?.(0);
        root.hidden = false;
    }

    schedulePlayerRatingAutoHide(delayMs = 5500) {
        clearTimeout(this.playerRatingAutoHideTimer);
        this.playerRatingAutoHideTimer = setTimeout(() => {
            this.hidePlayerRatingPrompt();
        }, delayMs);
    }

    async submitInPlayerRating(rawRating, { mediaKey = null, sourceEvent = null } = {}) {
        const rating = Number(rawRating);
        if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
            if (sourceEvent && !this.playerRatingPromptState?.saving) {
                this.publishPlayerRatingState({ eligible: false, active: false, saving: false }, sourceEvent);
            }
            return false;
        }
        const ctx = this.getPlayerRatingContext();
        if (!ctx || (mediaKey && mediaKey !== ctx.mediaKey)) {
            if (sourceEvent && !this.playerRatingPromptState?.saving) {
                this.publishPlayerRatingState({ eligible: false, active: false, saving: false, mediaKey: ctx?.mediaKey || null }, sourceEvent);
            }
            return false;
        }
        if (this.playerRatingPromptState?.saving) return false;

        this.ensurePlayerRatingPromptBound();
        const root = this.elements?.playerRatingPrompt;
        if (!this.playerRatingPromptState || this.playerRatingPromptState.mediaKey !== ctx.mediaKey) {
            this.renderPlayerRatingPrompt(ctx);
        }
        this.playerRatingPromptState.saving = true;
        this.playerRatingPromptState.error = false;
        this.playerRatingPromptState.score = rating;
        if (root) {
            root.dataset.saving = 'true';
            root.setAttribute?.('aria-busy', 'true');
        }
        this.elements?.playerRatingScale?.querySelectorAll('.player-rating-prompt__btn').forEach(btn => {
            btn.disabled = true;
        });
        if (this.elements?.playerRatingReviewBtn) {
            this.elements.playerRatingReviewBtn.disabled = true;
        }
        this._syncPlayerRatingPreview?.(0);
        if (this.elements?.playerRatingHint) {
            this.elements.playerRatingHint.textContent = window.PlayerLocale?.t?.('rate_saving', {}, 'Сохраняем…') || 'Сохраняем…';
        }
        this.publishPlayerRatingState({
            eligible: true,
            active: true,
            kind: ctx.kind,
            mediaKey: ctx.mediaKey,
            eyebrow: ctx.eyebrow,
            subject: ctx.subject,
            score: rating,
            saving: true,
            saved: false,
            error: false
        }, sourceEvent);

        let savedOk = false;
        try {
            if (ctx.kind === 'episode') {
                const res = await this.rateEpisodeByNumbers(ctx.seasonNumber, ctx.episodeNumber, rating, {
                    tmdbEpisodeId: ctx.tmdbEpisodeId,
                    released: true
                });
                savedOk = Boolean(res?.ok);
            } else {
                await this.saveRating(this.selectedMovie, {
                    rating,
                    comment: this.currentPersonalRating?.comment || '',
                    review: '',
                    existingId: this.currentPersonalRating?.id || null,
                    ratingChanged: true,
                    commentChanged: false,
                    reviewChanged: false
                });
                await this.refreshAfterRatingSave(this.selectedMovie);
                savedOk = true;
            }
        } catch (error) {
            console.error('[MovieDetails] Failed to save in-player rating:', error);
            if (typeof Utils !== 'undefined') Utils.showToast('Не удалось сохранить оценку', 'error');
        }

        if (!this.playerRatingPromptState || this.playerRatingPromptState.mediaKey !== ctx.mediaKey) return savedOk;
        this.playerRatingPromptState.saving = false;
        if (root) {
            root.dataset.saving = 'false';
            root.removeAttribute?.('aria-busy');
        }
        this.elements?.playerRatingScale?.querySelectorAll('.player-rating-prompt__btn').forEach(btn => {
            btn.disabled = false;
        });
        if (this.elements?.playerRatingReviewBtn) {
            this.elements.playerRatingReviewBtn.disabled = false;
        }

        if (savedOk) {
            this.playerRatingPromptState.saved = true;
            this.playerRatingPromptState.error = false;
            this.playerRatingPromptState.score = rating;
            if (root) root.dataset.saved = 'true';
            if (this.elements?.playerRatingReviewBtn && ctx.kind === 'film') {
                this.elements.playerRatingReviewBtn.hidden = false;
                this.elements.playerRatingReviewBtn.textContent = window.PlayerLocale?.t?.('rate_add_comment', {}, 'Добавить комментарий') || 'Добавить комментарий';
            }
            this._syncPlayerRatingPreview?.(0);
            this.publishPlayerRatingState({
                eligible: true,
                active: true,
                kind: ctx.kind,
                mediaKey: ctx.mediaKey,
                eyebrow: ctx.eyebrow,
                subject: ctx.subject,
                score: rating,
                saving: false,
                saved: true,
                error: false
            }, sourceEvent);
            this.schedulePlayerRatingAutoHide(ctx.kind === 'film' ? 6500 : 4500);
        } else {
            this.playerRatingPromptState.score = 0;
            this.playerRatingPromptState.error = true;
            this._syncPlayerRatingPreview?.(0);
            this.publishPlayerRatingState({
                eligible: true,
                active: true,
                kind: ctx.kind,
                mediaKey: ctx.mediaKey,
                eyebrow: ctx.eyebrow,
                subject: ctx.subject,
                score: 0,
                saving: false,
                saved: false,
                error: true
            }, sourceEvent);
        }
        return savedOk;
    }

    openInPlayerRatingDialog() {
        if (!this.selectedMovie || !this.currentUser) return;
        if (typeof document !== 'undefined' && document.fullscreenElement) {
            void document.exitFullscreen?.().catch(() => {});
        }
        this.hidePlayerRatingPrompt();
        void this.showRatingModal?.(this.selectedMovie);
    }

    dismissPlayerRatingPrompt(mediaKey = null) {
        const key = mediaKey || this.playerRatingPromptState?.mediaKey || this.getPlayerRatingContext()?.mediaKey;
        if (key) {
            this.playerRatingDismissedKeys ||= new Set();
            this.playerRatingDismissedKeys.add(key);
        }
        this.hidePlayerRatingPrompt();
        this.publishPlayerRatingState({ eligible: false, active: false, dismissed: true, mediaKey: key || null });
    }

    hidePlayerRatingPrompt() {
        clearTimeout(this.playerRatingAutoHideTimer);
        this.playerRatingAutoHideTimer = null;
        this.playerRatingPromptState = null;
        if (this.elements?.playerRatingPrompt) {
            this.elements.playerRatingPrompt.hidden = true;
            this.elements.playerRatingPrompt.dataset.saved = 'false';
            this.elements.playerRatingPrompt.dataset.saving = 'false';
            this.elements.playerRatingPrompt.removeAttribute?.('aria-busy');
        }
    }

    // Video Player Methods
    closeVideoModal() {
        this.hidePlayerRatingPrompt?.();
        this.closeEpisodePicker();
        if (this.isEmbedded && window.parent !== window) {
            this.unmountActivePlayer();
            this.destroyPlayer();
            return;
        }
        // Closing must stop playback. A provider frame cannot confirm a pause
        // reliably, so its cached frame is released instead of kept hidden.
        const activePlayerId = this.activePlayerId;
        this.destroyPlayer();
        if (activePlayerId) this.releasePlayerRegistryEntry(activePlayerId);
        this.closeAccessibleDialog?.(this.elements?.videoPlayerModal);
    }

    releasePlayerRegistryEntry(parserId) {
        const entry = this.playerRegistry?.[parserId];
        if (!entry || entry.dataOnly) return false;
        const iframes = entry.container?.querySelectorAll?.('iframe') || [];
        if (iframes.length === 0) return false;

        iframes.forEach(iframe => { iframe.src = 'about:blank'; });
        entry.container?.remove?.();
        delete this.playerRegistry[parserId];
        this.initPlayerRegistry(entry.movieId);
        return true;
    }

    async minimizePlayer(shouldPause = true, { mini = false } = {}) {
        this.closeEpisodePicker?.();
        await this.getPlayerModal().minimize({ pause: shouldPause, mini });
        this.syncMiniPlayerButton();
    }

    /** «Свернуть» shrinks the player to the corner without pausing; the same button brings it back. */
    toggleMiniPlayer() {
        if (this.getPlayerModal().isMini?.()) this.restorePlayer();
        else void this.minimizePlayer(false, { mini: true });
    }

    /** The playing source's button learns the height its film reached; the pill shows it at once. */
    markSourceQuality(providerId, height) {
        const value = window.SourceQualityMemory?.normalizeHeight?.(height) || 0;
        if (!value || typeof providerId !== 'string' || !providerId) return;
        const button = [...(this.elements?.sourceButtonsContainer?.querySelectorAll?.('.source-btn') || [])]
            .find(node => node.dataset.value === `parser:${providerId}`);
        if (!button || parseInt(button.dataset.quality, 10) >= value) return;
        button.dataset.quality = `${value}p`;
        const entry = this.watchEntryController;
        if (entry?.lastOptions) entry.sync(entry.lastValue, entry.lastOptions);
    }

    syncMiniPlayerButton() {
        const button = this.elements?.minimizeVideoBtn;
        if (!button) return;
        const mini = Boolean(this.getPlayerModal().isMini?.());
        const label = mini ? 'Развернуть плеер' : 'Свернуть плеер';
        button.setAttribute('aria-label', label);
        button.title = label;
        this.syncCinemaMiniBar(mini);
        this.publishPlayerPresentation(mini);
    }

    /**
     * Tells the player whether it sits in the mini window: there its own controls, centre
     * button, skip button and settings stay hidden even on pause (the row under the picture
     * has pause, expand and close). Sent again whenever a frame reports its controls, so a
     * frame loaded while mini learns it too.
     */
    publishPlayerPresentation(mini) {
        const inCorner = typeof mini === 'boolean' ? mini : Boolean(this.getPlayerModal?.().isMini?.());
        const message = { type: 'PLAYER_PRESENTATION', mini: inCorner };
        const frames = this.elements?.videoContainer?.querySelectorAll?.('iframe') || [];
        Array.from(frames).forEach(frame => this.postToPlayerFrame(frame, message));
        if (typeof window !== 'undefined' && typeof window.postMessage === 'function' && window.location?.origin) {
            try { window.postMessage(message, window.location.origin); } catch { /* the page is closing */ }
        }
    }

    /**
     * The mini window's row under the picture (mockup): the title, the episode or the year,
     * pause or play, «Развернуть», «Закрыть». The picture itself takes no clicks there, so
     * the player's own controls stay asleep.
     */
    syncCinemaMiniBar(mini = Boolean(this.getPlayerModal().isMini?.())) {
        const doc = typeof document !== 'undefined' ? document : null;
        const bar = doc?.getElementById('cinemaMiniBar');
        if (!bar) return;
        bar.hidden = !mini;
        if (!bar.dataset.bound) {
            bar.dataset.bound = 'true';
            doc.getElementById('cinemaMiniExpandBtn')?.addEventListener('click', () => this.restorePlayer());
            doc.getElementById('cinemaMiniCloseBtn')?.addEventListener('click', () => this.closeVideoModal());
            doc.getElementById('cinemaMiniPlayBtn')?.addEventListener('click', () => this.toggleCinemaMiniPlayback());
        }
        if (!mini) return;
        this.cinemaMiniPaused = false;
        const title = doc.getElementById('cinemaMiniTitle');
        if (title) title.textContent = this.elements?.videoTitle?.textContent || '';
        const meta = doc.getElementById('cinemaMiniMeta');
        if (meta) {
            const episodes = this.elements?.playerNavControls?.style?.display === 'flex';
            meta.textContent = (episodes ? this.elements?.playerEpisodesListBtnLabel?.textContent
                : this.elements?.videoSubtitle?.textContent) || '';
        }
        this.syncCinemaMiniPlayButton();
    }

    syncCinemaMiniPlayButton() {
        const button = typeof document !== 'undefined' ? document.getElementById('cinemaMiniPlayBtn') : null;
        if (!button) return;
        const video = this.elements?.videoContainer?.querySelector('video:not(.ghost-video)');
        const paused = video ? video.paused : Boolean(this.cinemaMiniPaused);
        button.dataset.paused = String(paused);
        const label = paused ? 'Смотреть' : 'Пауза';
        button.setAttribute('aria-label', label);
        button.title = label;
    }

    /** A video of this page is asked directly; a provider's frame gets PAUSE or PLAYER_START. */
    async toggleCinemaMiniPlayback() {
        const video = this.elements?.videoContainer?.querySelector('video:not(.ghost-video)');
        if (video) {
            if (video.paused) await video.play().catch(() => {});
            else video.pause();
        } else {
            const iframe = this.elements?.videoContainer?.querySelector('iframe[data-player-source-active="true"]')
                || this.elements?.videoContainer?.querySelector('iframe');
            if (!iframe) return;
            if (this.cinemaMiniPaused) this.postToPlayerFrame(iframe, { type: 'PLAYER_START' });
            else await this.tryPauseVideo();
            this.cinemaMiniPaused = !this.cinemaMiniPaused;
        }
        this.syncCinemaMiniPlayButton();
    }

    async tryPauseVideo() {
        const startTime = performance.now();
        const video = this.elements.videoContainer.querySelector('video');
        const iframe = this.elements.videoContainer.querySelector('iframe');
        
        if (video) {
            // console.log('[INFO] Видео воспроизводится, установка паузы (Native Video)...');
            
            if (video.paused) {
                return { success: false, reason: 'already_paused', currentTime: video.currentTime, duration: 0 };
            }
            
            try {
                video.pause();
                
                // Wait for pause confirmation
                return new Promise((resolve) => {
                    const checkInterval = setInterval(() => {
                        if (video.paused) {
                            clearInterval(checkInterval);
                            resolve({ 
                                success: true, 
                                currentTime: video.currentTime, 
                                duration: Math.round(performance.now() - startTime),
                                readyState: video.readyState
                            });
                        } else if (performance.now() - startTime > 1000) {
                            clearInterval(checkInterval);
                            resolve({ 
                                success: false, 
                                reason: 'timeout', 
                                readyState: video.readyState, 
                                paused: video.paused, 
                                error: video.error 
                            });
                        }
                    }, 50);
                });
            } catch (e) {
                return { success: false, reason: 'api_error', error: e.message };
            }
        } else if (iframe) {
            // console.log('[INFO] Видео воспроизводится, установка паузы (Iframe)...');
            try {
                return new Promise((resolve) => {
                    let resolved = false;
                    const startTime = performance.now();
                    
                    const msgHandler = (e) => {
                        if (e.source === iframe.contentWindow && e.data?.type === 'PAUSED_CONFIRMATION') {
                            window.removeEventListener('message', msgHandler);
                            if (!resolved) {
                                resolved = true;
                                resolve({ success: true, reason: 'iframe_confirmed', duration: Math.round(performance.now() - startTime) });
                            }
                        }
                    };
                    
                    window.addEventListener('message', msgHandler);
                    this.postToPlayerFrame(iframe, { type: 'PAUSE' });
                    
                    // Timeout after 800ms
                    setTimeout(() => {
                        if (!resolved) {
                            window.removeEventListener('message', msgHandler);
                            resolved = true;
                            console.warn('[WARNING] Нет подтверждения паузы от iframe (таймаут)');
                            // We still return true because we can't be sure it FAILED, and we want to minimize anyway
                            resolve({ success: true, reason: 'iframe_blind_pause', duration: Math.round(performance.now() - startTime) });
                        }
                    }, 800);
                });
            } catch (e) {
                return { success: false, reason: 'iframe_error', error: e.message };
            }
        }
        
        return { success: false, reason: 'no_player_found' };
    }

    formatTime(seconds) {
        if (!seconds) return '00:00';
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }

    restorePlayer() {
        this.getPlayerModal().restore();
        this.syncMiniPlayerButton?.();
    }

    destroyPlayer() {
        this.beginSourceSwitchRequest();
        this.stopTorrentProgressMonitoring();
        void this.revokeTorrentPlaybackSession();
        this.closeTorrentPicker();
        this.resetHlsRecoveryState();
        this.torrentActiveContext = null;
        this.syncTorrentDownloadPill?.();
        this.torrentHasPlaybackSnapshot = false;
        this.latestTorrentPlaybackProgress = { state: 'starting' };
        this.torrentPlaybackAvailableDurationSeconds = null;
        if (this.elements?.torrentPlaybackStatus) {
            this.elements.torrentPlaybackStatus.hidden = true;
            this.elements.torrentPlaybackStatus.innerHTML = '';
            this.elements.torrentPlaybackStatus.dataset.view = '';
            this.elements.torrentPlaybackStatus.removeAttribute('data-state');
        }
        // unmountActivePlayer pauses and returns player DOM to its hidden registry container
        this.unmountActivePlayer();

        this.getPlayerModal().hide();

        if (this.isPlaying) {
            this.isPlaying = false;
        }
        
        if (this.currentHls) {
            this.currentHls.destroy();
            this.currentHls = null;
        }

        if (this.playbackController) {
            this.playbackController.unmountActive();
        }

        // Clear any remaining content that wasn't part of the registry (e.g. error placeholders)
        this.getPlayerSurface().clear();

        if (this.playbackController) {
            this.playbackController.cleanupOrphanPreloadContainers(this.selectedMovie?.kinopoiskId);
        }
    }

    initPlayerRegistry(movieId = this.selectedMovie?.kinopoiskId) {
        if (!movieId) return;
        const registryMovieId = String(movieId);
        // player-cleaner scopes its local resume position to this title; the
        // page URL can lag behind in-page navigation.
        if (document.documentElement?.dataset) {
            document.documentElement.dataset.playerProgressScope = `movie-${registryMovieId}`;
        }

        const entries = Object.values(this.playerRegistry);
        if (entries.some(entry => entry.movieId !== registryMovieId)) {
            this.resetPlayerRegistry();
        }

        const parsers = this.parserRegistry.getAll();
        for (const parser of parsers) {
            const existingEntry = this.playerRegistry[parser.id];
            if (existingEntry?.movieId === registryMovieId) continue;

            const container = document.createElement('div');
            container.id = `player-preload-${registryMovieId}-${parser.id}`;
            container.style.cssText = 'display:none; position:absolute; width:0; height:0; overflow:hidden; pointer-events:none;';
            document.body.appendChild(container);

            this.playerRegistry[parser.id] = {
                movieId: registryMovieId,
                container,
                video: null,
                initialized: false,
                ready: false,
                parserId: parser.id,
                sources: null,
                renderOptions: null
            };
        }
    }

    orderParserSourcesForNativeBridge(parserId, sources, selection = null) {
        if (parserId !== 'kinogo' || !Array.isArray(sources)) return sources;

        const adapter = this.playbackController?.getAdapter?.(parserId);
        if (typeof adapter?.orderSourcesForNativeBridge !== 'function') return sources;

        const movie = this.selectedMovie;
        const mediaType = selection?.mediaType
            || movie?.type
            || (typeof isSeriesMedia === 'function' && isSeriesMedia(movie) ? 'tv-series' : null);
        const normalizedSelection = { ...(selection || {}), mediaType };
        const orderedSources = adapter.orderSourcesForNativeBridge(sources, normalizedSelection);

        console.info('[KinogoSearchTrace] legacy source order', {
            mediaType,
            nativeBridgePreferred: orderedSources?.[0]?.url || null,
            sources: orderedSources.map(source => source?.url || null)
        });

        return orderedSources;
    }

    async preloadAllPlayers(movieId) {
        const registryMovieId = String(movieId);
        if (!this.selectedMovie || String(this.selectedMovie.kinopoiskId) !== registryMovieId) return;

        this.perf?.mark('md:player-preload-start');
        this.initPlayerRegistry(registryMovieId);
        
        const parsers = this.parserRegistry.getAll();
        const movieType = this.selectedMovie?.type;
        
        const preloadWork = Promise.allSettled(parsers.map(async (parser) => {
            if (this.broadcastEpisode && !this.canUseBroadcastSource(parser.id, { report: false })) return;
            if (!(parser.supportsMedia?.(this.selectedMovie, movieType) ?? (!movieType || parser.supportsType(movieType)))) return;

            // Default iframe/video renderers are intentionally not preloaded: mounting them
            // in hidden containers duplicates third-party network/player initialization.
            // Custom parsers keep their data-only preload path for fast season/episode setup.
            const usesCustomRenderer = parser.getPlayerType() === 'custom'
                || parser.renderPlayer !== BaseParserService.prototype.renderPlayer;
            if (!usesCustomRenderer) return;
            
            const entry = this.playerRegistry[parser.id];
            if (!entry || entry.movieId !== registryMovieId || entry.initialized) return;
            
            try {
                const name = this.selectedMovie.name || this.selectedMovie.alternativeName;
                const requestedMediaType = this.selectedMovie.type || (this.selectedMovie.isSeries ? 'tv-series' : null);
                // The same options as probeSourceAvailability() and the source click, so
                // all of them share one cache entry and the provider is searched once.
                const selection = this.playbackController?.getSelection?.();
                const altName = this.selectedMovie.alternativeName || null;
                const searchResult = parser.searchBestMatch
                    ? await parser.searchBestMatch(name, altName, this.selectedMovie.year, { mediaType: requestedMediaType })
                    : await parser.cachedSearch(name, this.selectedMovie.year, {
                        mediaType: requestedMediaType,
                        kinopoiskId: this.selectedMovie.kinopoiskId,
                        seasonNumber: selection?.seasonNumber ?? null,
                        altName
                    });
                
                if (!searchResult) return;
                
                const sources = await parser.cachedVideoSources(searchResult);
                if (!sources?.length) return;
                
                let seriesInfo = null, seasons = [];
                if (parser.getSeriesInfo) {
                    try { seriesInfo = await parser.getSeriesInfo(searchResult.url); } catch { /* Ignore */ }
                }
                if (parser.getSeasons) {
                    try { seasons = await parser.getSeasons(searchResult.url); } catch { /* Ignore */ }
                }

                if (String(this.selectedMovie?.kinopoiskId) !== registryMovieId || this.playerRegistry[parser.id] !== entry) {
                    return;
                }
                
                entry.container.innerHTML = '';
                const renderOptions = {
                    broadcastSelection: Boolean(this.broadcastEpisode),
                    translations: seriesInfo?.translations || null,
                    canonicalSeasons: this.getCanonicalSeasonLayout?.() || [],
                    seasons: seasons || [],
                    movieId: registryMovieId,
                    lifecycle: false
                };
                
                if (parser.getPlayerType() === 'custom' || parser.renderPlayer !== BaseParserService.prototype.renderPlayer) {
                    // Data-only preload: store sources/options, create DOM on mount
                    entry.dataOnly = true;
                    
                    // Pre-resolve selection (top priority) or progress so mountPlayer doesn't redo auto-select
                    const selection = this.playbackController?.getSelection();
                    const movie = this.selectedMovie;
                    const isSeries = (typeof isSeriesMedia === 'function'
                        ? isSeriesMedia(movie)
                        : Boolean(movie?.isSeries || movie?.seasons?.length > 0 || movie?.seasonsInfo?.length > 0));
                    
                    let targetSeasonNum = selection?.seasonNumber != null ? Number(selection.seasonNumber) : null;
                    let targetEpNum = selection?.episodeNumber != null ? Number(selection.episodeNumber) : null;
                    let targetTimestamp = selection?.initialTimestamp || 0;

                    if (targetSeasonNum == null || targetEpNum == null) {
                        let progress = null;
                        const key = `watching_progress_${registryMovieId}`;
                        const result = await new Promise(resolve => chrome.storage.local.get([key], resolve));
                        progress = result[key];
                        
                        if (isSeries) {
                            const target = this.resolveWatchTarget(movie, progress);
                            if (target && target.seasonNumber != null && target.episodeNumber != null) {
                                targetSeasonNum = target.seasonNumber;
                                targetEpNum = target.episodeNumber;
                                targetTimestamp = target.initialTimestamp || 0;
                            }
                        } else if (progress) {
                            if (targetSeasonNum == null && progress.season) {
                                const pSeasonNum = parseInt(progress.season, 10);
                                if (!isNaN(pSeasonNum)) targetSeasonNum = pSeasonNum;
                            }
                            if (targetEpNum == null && progress.episode) {
                                const pEpNum = parseInt(progress.episode, 10);
                                if (!isNaN(pEpNum)) targetEpNum = pEpNum;
                            }
                            if (!targetTimestamp && progress.timestamp > 5 && progress.timestamp <= 100000) {
                                targetTimestamp = progress.timestamp;
                            }
                        }
                    }

                    if (targetSeasonNum != null && seasons && seasons.length > 0) {
                        const targetSeason = seasons.find(s => Number(s.season_number) === targetSeasonNum);
                        if (targetSeason) {
                            renderOptions.resolvedSeasonUrl = targetSeason.url;
                            renderOptions.resolvedSeasonNumber = targetSeasonNum;
                        }
                    }

                    if (targetEpNum != null && sources && sources.length > 0) {
                        const extractEp = (s) => (parser.extractEpisodeNumber
                            ? parser.extractEpisodeNumber(s)
                            : (typeof SeasonvarParser !== 'undefined' && SeasonvarParser.extractEpisodeNumber
                                ? SeasonvarParser.extractEpisodeNumber(s)
                                : null));
                        let targetSource = sources.find(s => extractEp(s) === targetEpNum);
                        if (!targetSource) {
                            const idx = targetEpNum - 1;
                            if (idx >= 0 && idx < sources.length) targetSource = sources[idx];
                        }
                        if (targetSource) {
                            renderOptions.resolvedEpisodeUrl = targetSource.url;
                            renderOptions.resolvedEpisodeNumber = targetEpNum;
                        }
                    }

                    if (targetTimestamp > 0) {
                        renderOptions.resolvedTimestamp = targetTimestamp;
                    }
                } else {
                    await parser.renderPlayer(entry.container, sources, renderOptions);
                    
                    const video = entry.container.querySelector('video');
                    if (video) {
                        video.setAttribute('preload', 'auto');
                        video.removeAttribute('autoplay');
                        const pauseOnReady = () => {
                            video.pause();
                            video.removeEventListener('canplay', pauseOnReady);
                            video.removeEventListener('loadeddata', pauseOnReady);
                            entry.ready = true;
                        };
                        video.addEventListener('canplay', pauseOnReady);
                        video.addEventListener('loadeddata', pauseOnReady);
                        entry.video = video;
                    }
                }
                
                if (String(this.selectedMovie?.kinopoiskId) !== registryMovieId || this.playerRegistry[parser.id] !== entry) {
                    return;
                }

                entry.initialized = true;
                entry.sources = sources;
                entry.renderOptions = renderOptions;
                entry.sourcesSeasonUrl = searchResult.url;
                entry.sourcesSeasonNumber = (seasons.find(s => s.url === searchResult.url)?.season_number)
                    ? Number(seasons.find(s => s.url === searchResult.url).season_number)
                    : (renderOptions.resolvedSeasonNumber || 1);
                
            } catch (e) {
                console.warn(`[PlayerRegistry] Preload failed for ${parser.id}:`, e);
            }
        }));
        this.perf?.mark('md:player-preload-dispatched');
        await preloadWork;
        this.perf?.mark('md:player-preload-settled');
        this.perf?.completePlayerPreload();
    }

    async mountPlayer(parserId, movieId = this.selectedMovie?.kinopoiskId, sourceRequestId = null) {
        if (this.broadcastEpisode && !this.canUseBroadcastSource(parserId)) return false;
        if (this.broadcastEpisode) {
            this.broadcastConfirmedSelection = null;
            this.broadcastNativeSelectionReady = this.playbackController?.getAdapter(parserId)?.getSelectionMode?.() !== 'NATIVE_BRIDGE';
        }
        const entry = this.playerRegistry[parserId];
        if (!entry || entry.movieId !== String(movieId) || !entry.initialized) return false;

        if (sourceRequestId !== null && !this.isSourceSwitchRequestCurrent(sourceRequestId, movieId)) {
            return false;
        }

        this.unmountActivePlayer();
        
        const parser = this.parserRegistry.get(parserId);
        const selection = this.playbackController?.getSelection();
        if (entry.sources?.length) {
            entry.sources = this.orderParserSourcesForNativeBridge(parserId, entry.sources, selection);
        }
        
        // Data-only entries: render fresh DOM now
        if (entry.dataOnly) {
            this.getPlayerSurface().clear();
            
            // Pass the pre-resolved auto-select data to renderPlayer, ground-truthed against current selection
            const renderOptions = {
                ...(entry.renderOptions || {}),
                broadcastSelection: Boolean(this.broadcastEpisode),
                ...(this.broadcastEpisode ? { resolvedTimestamp: 0 } : {}),
                canonicalSeasons: this.getCanonicalSeasonLayout?.() || entry.renderOptions?.canonicalSeasons || [],
                ...this.createSourceLifecycleOptions({
                    url: `parser:${parserId}`,
                    parserId,
                    movieId,
                    requestId: sourceRequestId
                }),
                currentSourcesUrl: entry.sourcesSeasonUrl || null,
                sourcesSeasonUrl: entry.sourcesSeasonUrl || null,
                sourcesSeasonNumber: entry.sourcesSeasonNumber || null
            };

            if (selection) {
                if (selection.seasonNumber != null) {
                    renderOptions.season = selection.seasonNumber;
                    renderOptions.resolvedSeasonNumber = selection.seasonNumber;
                    if (renderOptions.seasons && renderOptions.seasons.length > 0) {
                        const targetSeason = renderOptions.seasons.find(s => Number(s.season_number) === Number(selection.seasonNumber));
                        if (targetSeason?.url) {
                            renderOptions.resolvedSeasonUrl = targetSeason.url;
                        } else {
                            renderOptions.resolvedSeasonUrl = null;
                        }
                    } else {
                        renderOptions.resolvedSeasonUrl = null;
                    }
                }
                if (selection.episodeNumber != null) {
                    renderOptions.episode = selection.episodeNumber;
                    renderOptions.resolvedEpisodeNumber = selection.episodeNumber;
                    const isSourcesMatchingSeason = !entry.sourcesSeasonNumber || Number(entry.sourcesSeasonNumber) === Number(selection.seasonNumber);
                    if (isSourcesMatchingSeason && entry.sources && entry.sources.length > 0) {
                        const targetEpNum = Number(selection.episodeNumber);
                        const extractEp = (s) => (parser.extractEpisodeNumber
                            ? parser.extractEpisodeNumber(s)
                            : (typeof SeasonvarParser !== 'undefined' && SeasonvarParser.extractEpisodeNumber
                                ? SeasonvarParser.extractEpisodeNumber(s)
                                : null));
                        let targetSource = entry.sources.find(s => extractEp(s) === targetEpNum);
                        if (!targetSource) {
                            const idx = targetEpNum - 1;
                            if (idx >= 0 && idx < entry.sources.length) targetSource = entry.sources[idx];
                        }
                        if (targetSource) {
                            renderOptions.resolvedEpisodeUrl = targetSource.url;
                        }
                    } else {
                        renderOptions.resolvedEpisodeUrl = null;
                    }
                }
                if (!this.broadcastEpisode && selection.initialTimestamp > 0) {
                    renderOptions.resolvedTimestamp = selection.initialTimestamp;
                } else if (Number(entry.renderOptions?.resolvedEpisodeNumber) !== Number(selection.episodeNumber)
                    || Number(entry.renderOptions?.resolvedSeasonNumber) !== Number(selection.seasonNumber)) {
                    // A position read while preloading belongs to the episode it was read for.
                    renderOptions.resolvedTimestamp = 0;
                }
            }

            console.log('[SeasonPickerTrace] mountPlayer render request', {
                parserId,
                canonicalSelection: selection,
                entrySeason: entry.sourcesSeasonNumber,
                entryEpisodeCount: entry.sources?.length || 0,
                renderSeason: renderOptions.season,
                renderEpisode: renderOptions.episode,
                resolvedSeasonUrl: renderOptions.resolvedSeasonUrl,
                resolvedEpisodeNumber: renderOptions.resolvedEpisodeNumber,
                resolvedEpisodeUrl: renderOptions.resolvedEpisodeUrl,
                sourceCount: entry.sources?.length || 0
            });

            if (parserId === 'hdrezka') renderOptions.onProviderDubChange = id => this.onProviderDubChange(id);
            const rendered = await parser.renderPlayer(this.elements.videoContainer, entry.sources, renderOptions);
            if (rendered === false) { this.populateSourceSelector(); return false; }

            if (this.elements.videoContainer?.__seasonvarPlaybackState) {
                this.currentSeasonvarPlaybackState = this.elements.videoContainer.__seasonvarPlaybackState;
                console.log('[SeasonPickerTrace] mountPlayer result', {
                    activeSeasonNumber: this.currentSeasonvarPlaybackState.activeSeasonNumber,
                    activeEpisodeNumber: this.currentSeasonvarPlaybackState.activeEpisodeNumber,
                    activeSeasonUrl: this.currentSeasonvarPlaybackState.activeSeasonUrl,
                    activeEpisodeUrl: this.currentSeasonvarPlaybackState.activeEpisodeUrl,
                    episodeCount: this.currentSeasonvarPlaybackState.episodes?.length || 0
                });
                this.updatePlayerNavigationControls();
                if (this.currentSeasonvarPlaybackState.activeSeasonNumber != null) {
                    entry.sourcesSeasonNumber = this.currentSeasonvarPlaybackState.activeSeasonNumber;
                    entry.sourcesSeasonUrl = this.currentSeasonvarPlaybackState.activeSeasonUrl;
                    if (this.currentSeasonvarPlaybackState.episodes?.length > 0) {
                        entry.sources = this.currentSeasonvarPlaybackState.episodes;
                    }
                }
            }

            if (sourceRequestId !== null && !this.isSourceSwitchRequestCurrent(sourceRequestId, movieId)) {
                return false;
            }
            
            this.activePlayerId = parserId;
            window._playerMounted = true;
            
            // We still need to _attachListeners manually if required, though renderPlayer often does it
            if (parser?.getPlayerType() === 'custom' && parser._attachListeners) {
                // Not calling here directly if renderPlayer already does it, 
                // but kept for compatibility if needed. (Seasonvar's renderPlayer calls it internally).
            }
        } else {
            this.getPlayerSurface().clear();
            const playerElement = entry.container.querySelector('.player-clean') 
                || entry.container.querySelector('.video-wrapper')
                || entry.container.firstElementChild;
            
            if (!playerElement) return false;
            
            this.getPlayerSurface().mountElement(playerElement);
            this.activePlayerId = parserId;
            window._playerMounted = true;

            const mountedVideo = this.elements.videoContainer.querySelector('video');
            const lifecycle = window.PlayerSourceLifecycle;
            if (mountedVideo && lifecycle) {
                const lifecycleOptions = this.createSourceLifecycleOptions({
                    url: `parser:${parserId}`,
                    parserId,
                    movieId,
                    requestId: sourceRequestId
                });
                this.sourceLifecycleWatcher = lifecycle.watchVideo(mountedVideo, {
                    timeoutMs: 5000,
                    isRequestCurrent: lifecycleOptions.isRequestCurrent,
                    onState: (state, detail) => {
                        if (!lifecycleOptions.isRequestCurrent()) return;
                        lifecycle.setState(this.elements.videoContainer, state, {
                            onRetry: lifecycleOptions.onRetry,
                            onResearch: lifecycleOptions.onResearch,
                            onTryOther: lifecycleOptions.onTryOther
                        });
                        lifecycleOptions.onLifecycleState(state, detail);
                    }
                });
            }
            
            if (parser?.getPlayerType() === 'custom' && parser._attachListeners) {
                parser._attachListeners(this.elements.videoContainer, entry.renderOptions || {});
            }
        }
        
        const videoAfter = this.elements.videoContainer.querySelector('video');
        if (videoAfter) {
            try {
                const playPromise = videoAfter.play();
                if (playPromise) {
                    playPromise.catch((err) => {
                        console.warn(`[Player] Playback did not start after mounting ${parserId}: ${err.name}: ${err.message}`);
                    });
                }
            } catch (playErr) {
                console.warn(`[Player] Playback failed after mounting ${parserId}: ${playErr.name}: ${playErr.message}`);
            }
        }
        
        return true;
    }

    unmountActivePlayer() {
        this.detachTorrentPlaybackVideo();
        if (!this.activePlayerId) {
            // Direct URL / torrent playback still mounts a video in videoContainer:
            // reset player-cleaner wrapper so GhostPlayer/AudioContext/listeners dispose cleanly.
            if (this.elements?.videoContainer?.querySelector?.('video, iframe')) {
                window._playerMounted = false;
                try { window.postMessage({ type: 'RESET_PERMANENT_VIDEO' }, '*'); } catch { /* ignore */ }
            }
            return;
        }
        window._playerMounted = false;
        
        const entry = this.playerRegistry[this.activePlayerId];
        if (!entry) { 
            this.activePlayerId = null; 
            return; 
        }
        
        const video = this.elements.videoContainer.querySelector('video');
        if (video && !video.paused) video.pause();
        
        const iframe = this.elements.videoContainer.querySelector('iframe');
        if (iframe?.contentWindow) {
            try { 
                this.postToPlayerFrame(iframe, { type: 'PAUSE' });
            } catch { /* Ignore */ }
        }
        
        const playerElement = this.elements.videoContainer.querySelector('.player-clean')
            || this.elements.videoContainer.querySelector('.video-wrapper')
            || this.elements.videoContainer.firstElementChild;
        
        if (playerElement && !entry.dataOnly) {
            entry.container.appendChild(playerElement);
        } else if (entry.dataOnly) {
            // BUG 1 FIX: Clear the entire container so Seasonvar DOM
            // (horizontal-episodes, episode labels) doesn't bleed through
            this.getPlayerSurface().clear();
        }
        
        // BUG 3 FIX: Reset permanentVideo so PlayerCleaner starts fresh
        // for the new source. KinoGo provides its own video element which
        // PlayerCleaner will re-capture via the normal flow.
        // Send reset to current window (player-cleaner runs here too)
        window.postMessage({ type: 'RESET_PERMANENT_VIDEO' }, '*');
        // Also send reset to all iframes
        try {
            const iframes = document.querySelectorAll('iframe');
            iframes.forEach(f => {
                try {
                    if (f.contentWindow) {
                        this.postToPlayerFrame(f, { type: 'RESET_PERMANENT_VIDEO' });
                    }
                } catch { /* Ignore */ }
            });
        } catch { /* Ignore */ }
        
        entry.container.style.display = 'none';
        this.activePlayerId = null;
    }

    togglePlayPause(sourceKey = this.currentVideoUrl) {
        if (sourceKey === MEDIA_PLAYER_TORRENT_SOURCE) {
            return this.changeVideoSource(sourceKey);
        }
        if (this.torrentPlaybackSession) {
            const video = this.elements.videoContainer?.querySelector('video');
            if (!video) return false;
            if (video.paused) {
                void video.play().catch(error => console.warn('[Torrent] Playback could not start', error));
            } else {
                video.pause();
            }
            return true;
        }
        // Parser sources already own and mount their player DOM in changeVideoSource().
        // Re-rendering from currentVideoUrl here would replace that DOM; parser sources
        // intentionally do not populate currentVideoUrl.
        if (typeof sourceKey === 'string' && sourceKey.startsWith('parser:')) {
            return false;
        }

        // Never allow an empty relative iframe src: "?autoplay=1" resolves back to
        // movie-details.html and recursively mounts the extension page inside the player.
        if (!this.currentVideoUrl) {
            console.warn('[togglePlayPause] No direct video URL available; skipping playback toggle');
            return false;
        }

        this.isPlaying = !this.isPlaying;
        
        if (this.isPlaying) {
            const isMp4 = this.currentVideoUrl?.includes('.mp4');
            const isHls = this.currentVideoUrl?.includes('.m3u8');
            
            if (isMp4 || isHls) {
                // Use Custom Player Wrapper
                this.renderCustomPlayer(this.currentVideoUrl, isHls);
            } else {
                let url = this.currentVideoUrl;
                try { const u = new URL(url); u.searchParams.set('autoplay', '1'); url = u.toString(); } catch { url += url.includes('?') ? '&autoplay=1' : '?autoplay=1'; }
                this.getPlayerSurface().mountFrame(url, {
                    allow: 'autoplay; encrypted-media; picture-in-picture',
                    sandbox: MovieDetailsPlayerSurface.getProviderSandbox(url)
                });
            }
        } else {
            if (this.currentHls) { 
                this.currentHls.destroy(); 
                this.currentHls = null; 
            }
            this.renderSimplePlayer();
        }
    }

    async renderCustomPlayer(url, isHls) {
        const torrentSession = this.torrentPlaybackSession;
        const torrentSessionId = torrentSession?.sessionId;
        const torrentRequestId = this.torrentRequestId;
        const sourceRequestId = this.sourceSwitchRequestId;
        const isTorrentStream = Boolean(isHls && torrentSession?.preferHls
            && typeof torrentSessionId === 'string' && torrentSessionId
            && torrentSession.hlsUrl === url);
        const isMountCurrent = () => this.currentVideoUrl === url
            && this.sourceSwitchRequestId === sourceRequestId
            && this.torrentPlaybackSession === torrentSession
            && (!isTorrentStream || (this.torrentRequestId === torrentRequestId
                && torrentSession.sessionId === torrentSessionId && torrentSession.hlsUrl === url));
        
        // Create wrapper and logic for custom controls
        const wrapper = document.createElement('div');
        wrapper.className = 'video-wrapper player-surface__content';
        
        const video = document.createElement('video');
        video.id = 'nativeVideoPlayer';
        video.className = 'player-surface__media';
        video.autoplay = !this.torrentPlaybackSession;
        video.controls = true; // Native fallback until the shared cleaner UI mounts.
        video.dataset.playerProvider = this.torrentPlaybackSession ? 'torrent' : 'native';
        
        if (!isHls) {
            video.src = url;
            video.type = 'video/mp4';
        }

        wrapper.appendChild(video);
        
        this.getPlayerSurface().mountElement(wrapper);
        this.playerMetricsDispose?.();
        this.playerMetricsAttempt = { requestId: this.sourceSwitchRequestId,
            providerId: isTorrentStream ? 'torrent' : 'unknown', startAt: globalThis.performance?.now?.() ?? Date.now(), complete: false, attached: false,
            value: isTorrentStream ? null : url, movieId: String(this.selectedMovie?.kinopoiskId ?? '') };
        this.observePlayerMetrics?.('loading', { requestId: this.sourceSwitchRequestId, parserId: isTorrentStream ? 'torrent' : 'unknown' });
        if (this.torrentPlaybackSession) {
            this.attachTorrentPlaybackVideo(video);
        }

        // Initialize HLS if needed - lazy-load the library
        if (isHls) {
            try {
                await LazyLoader.loadScript('../../shared/lib/hls.min.js');
                if (!wrapper.isConnected || !isMountCurrent()) return;
                let hls = null;
                const isCurrentPlayer = () => Boolean(hls)
                    && this.currentHls === hls
                    && wrapper.isConnected
                    && isMountCurrent();
                // Torrent sessions answer 5xx while buffering, so they retry
                // indefinitely; other direct streams use bounded recovery.
                hls = window.HlsPlaybackFactory?.create(video, url, {
                    policy: isTorrentStream ? 'persistent' : 'bounded',
                    networkProfile: isTorrentStream ? 'local' : 'remote',
                    localManifestUrl: isTorrentStream ? url : undefined,
                    // While a torrent downloads, MediaPlayer's playlist grows (EVENT, no
                    // ENDLIST) and hls.js would start at its live edge: where the file is
                    // prepared up to, often mid-film. A saved position is applied later.
                    config: isTorrentStream ? { startPosition: 0 } : undefined,
                    attachFirst: true,
                    isCurrent: isCurrentPlayer,
                    beforeLoad: (instance) => {
                        hls = instance;
                        this.currentHls = instance;
                        video._movieExtensionHls = instance;
                        instance.on(Hls.Events.MANIFEST_PARSED, () => {
                            if (!isCurrentPlayer()) return;
                            this.hlsPlaybackState = '';
                            this.renderTorrentPlaybackStatus();
                            this.waitForTorrentPlaybackStart(video, isCurrentPlayer);
                        });
                        instance.on(Hls.Events.MEDIA_ATTACHED, () => {
                            if (isCurrentPlayer()) video.dispatchEvent(new Event('extension-player-source-ready', { bubbles: true }));
                        });
                    },
                    onRetryScheduled: ({ delaySeconds }) => {
                        if (!isCurrentPlayer()) return;
                        this.hlsPlaybackState = `Поток ждёт данные · повтор через ${delaySeconds} с`;
                        this.renderTorrentPlaybackStatus();
                    },
                    onRecovered: () => {
                        this.hlsPlaybackState = '';
                        this.renderTorrentPlaybackStatus();
                    },
                    onFatal: () => {
                        this.hlsPlaybackState = 'Поток не удалось запустить';
                        this.renderTorrentPlaybackStatus();
                    }
                }) || null;
                if (hls) {
                    // Retry timers live in the factory; only the status text is ours.
                    video.addEventListener('playing', () => this.resetHlsRecoveryState());
                } else {
                    this.hlsPlaybackState = 'HLS не поддерживается в этом браузере';
                    this.renderTorrentPlaybackStatus();
                }
            } catch (e) {
                if (!wrapper.isConnected || !isMountCurrent()) return;
                console.error('Failed to load HLS library:', e);
                this.hlsPlaybackState = 'Ошибка запуска потока';
                this.renderTorrentPlaybackStatus();
            }
        }

        // player-cleaner is the single owner of native player controls.
        if (video.isConnected) video.dispatchEvent(new Event('extension-player-source-ready', { bubbles: true }));
    }

    renderSimplePlayer() {
        this.getPlayerSurface().showPoster(this.selectedMovie?.posterUrl)
            ?.addEventListener('click', () => this.togglePlayPause());
    }
}

function installMovieDetailsPlayerHost(targetClass, getDeps = () => ({})) {
    MovieDetailsManager = targetClass;
    MEDIA_PLAYER_TORRENT_SOURCE = getDeps().MEDIA_PLAYER_TORRENT_SOURCE;
    const source = MovieDetailsPlayerHostMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsPlayerHostMethods = MovieDetailsPlayerHostMethods;
global.installMovieDetailsPlayerHost = installMovieDetailsPlayerHost;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsPlayerHostMethods, installMovieDetailsPlayerHost };
}
})(globalThis);
