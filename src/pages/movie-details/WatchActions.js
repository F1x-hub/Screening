/**
 * Starting playback on Movie Details: «Смотреть» and episode play, selection and resume,
 * the hero watch buttons and next-episode card, and source guidance.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsWatchActions(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

// The page class, for its static members; set by the installer.
let MovieDetailsManager = null;
// Module-scoped helpers of movie-details.js. The installer hands over a getter; helpers
// read it when they run, as when these methods still lived inside that module.
let readDeps = () => ({});
const createAppError = (...args) => readDeps().createAppError(...args);
let MEDIA_PLAYER_TORRENT_SOURCE = null; // a value, copied from the getter by the installer

class MovieDetailsWatchActionsMethods {
    updateSourceGuidance(providerId = this.playbackController?.getActiveProvider()) {
        const guidanceEl = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerSourceGuidance')
            : (this.elements?.playerSourceGuidance || null);
        if (!guidanceEl) return;
        const selection = this.playbackController?.getSelection();
        if (!selection || selection.seasonNumber == null || selection.episodeNumber == null) {
            guidanceEl.style.display = 'none';
            return;
        }

        let provKey = providerId;
        if (typeof provKey === 'string') {
            if (provKey.startsWith('parser:')) provKey = provKey.replace('parser:', '');
        }

        const activeAdapter = this.playbackController?.getAdapter(provKey)
            || this.providerAdapters?.[provKey];
        const supportsProviderInternalSelection = activeAdapter
            && typeof activeAdapter.supportsProviderInternalSelection === 'function'
            && activeAdapter.supportsProviderInternalSelection();
        const selectionMode = typeof activeAdapter?.getSelectionMode === 'function'
            ? activeAdapter.getSelectionMode()
            : null;
        const hasCanonicalNativeBridge = selectionMode === 'NATIVE_BRIDGE'
            && typeof activeAdapter?.supportsEpisodePicker === 'function'
            && activeAdapter.supportsEpisodePicker();
        const shouldShowGuidance = Boolean(supportsProviderInternalSelection && !hasCanonicalNativeBridge);
        console.info('[ExFsBridgeTrace] source guidance decision', {
            provider: provKey || null,
            selection: {
                seasonNumber: selection.seasonNumber,
                episodeNumber: selection.episodeNumber
            },
            selectionMode,
            supportsProviderInternalSelection: Boolean(supportsProviderInternalSelection),
            supportsEpisodePicker: typeof activeAdapter?.supportsEpisodePicker === 'function'
                ? activeAdapter.supportsEpisodePicker()
                : null,
            hasCanonicalNativeBridge,
            visible: shouldShowGuidance
        });
        if (shouldShowGuidance) {
            const textEl = guidanceEl.querySelector?.('.player-source-guidance__text') || guidanceEl;
            // A provider with its own episode list can be steered there by hand. A
            // title-only one (Rutube) plays the one video its search found and has no
            // list to choose from, so sending the viewer there would be a dead end.
            const hasOwnEpisodeList = typeof activeAdapter?.hasOwnEpisodeList === 'function'
                ? activeAdapter.hasOwnEpisodeList()
                : typeof activeAdapter?.supportsEpisodePicker === 'function' && activeAdapter.supportsEpisodePicker();
            const season = selection.seasonNumber;
            const episode = selection.episodeNumber;
            const titleOnly = `${activeAdapter?.label || 'Источник'} ищет видео по названию и не выбирает серию: это может быть не S${season}E${episode}.`;
            textEl.textContent = hasOwnEpisodeList
                ? `Выберите S${season}E${episode} в плеере источника`
                : ((typeof window !== 'undefined' && window.PlayerLocale?.t?.('title_only_episode',
                    { source: activeAdapter?.label || 'Источник', season, episode }, titleOnly)) || titleOnly);
            guidanceEl.style.display = 'flex';
        } else {
            guidanceEl.style.display = 'none';
        }
    }

    handleEpisodePlay(seasonNumber, episodeNumber, episodeTitle = null, initialTimestamp = 0) {
        if (!this.selectedMovie) return;
        const movie = this.selectedMovie;
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));

        const isResume = Number(initialTimestamp) > 0;

        const selectionPayload = {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || null,
            imdbId: movie.externalId?.imdb || movie.imdbId || null,
            title: movie.nameRu || movie.name || '',
            mediaType: isSeries ? (movie.type || 'tv-series') : 'movie',
            seasonNumber: Number(seasonNumber),
            episodeNumber: Number(episodeNumber),
            episodeTitle: episodeTitle || null,
            source: isResume ? 'RESUME' : 'SEASONS_TAB',
            initialTimestamp: Number(initialTimestamp) || 0
        };

        this.playSelection(selectionPayload);
    }

    /**
     * The episode an address asks for with `autoplay=true&season=S&episode=E` (Bookmarks
     * «Продолжить», the Calendar), or null: not a series, a malformed number, or a season or
     * episode the loaded catalogue does not have. Null opens the page as without them.
     */
    episodeRouteFrom(params, movie) {
        const read = name => {
            const raw = String(params?.get?.(name) ?? '').trim();
            return /^\d+$/.test(raw) ? Number(raw) : null;
        };
        const seasonNumber = read('season');
        const episodeNumber = read('episode');
        if (seasonNumber == null || episodeNumber == null || episodeNumber < 1) return null;
        if (!movie || !(typeof isSeriesMedia === 'function' ? isSeriesMedia(movie)
            : Boolean(movie.isSeries || movie.seasons?.length || movie.seasonsInfo?.length))) return null;
        const seasons = [
            ...(Array.isArray(movie.seasons) ? movie.seasons : []),
            ...(Array.isArray(movie.seasonsInfo) ? movie.seasonsInfo : [])
        ];
        if (seasons.length) {
            const numberOf = season => Number(season?.number ?? season?.seasonNumber ?? season?.season_number);
            const known = seasons.filter(season => numberOf(season) === seasonNumber);
            if (!known.length) return null;
            const count = Math.max(...known.map(season => Number(season.episodeCount ?? season.episode_count
                ?? season.episodesCount ?? (Array.isArray(season.episodes) ? season.episodes.length : 0)) || 0));
            if (count > 0 && episodeNumber > count) return null;
        }
        return { seasonNumber, episodeNumber };
    }

    /** Plays a linked episode: from the saved position when it is that episode, unfinished; else from 0. */
    async playEpisodeRoute(route) {
        if (!this.selectedMovie || !route) return;
        let timestamp = 0;
        try {
            const progress = this.progressService ? await this.progressService.getProgress(this.selectedMovie.kinopoiskId) : null;
            const number = value => Number(String(value ?? '').match(/\d+/)?.[0]);
            if (progress && !progress.completed
                && number(progress.season) === route.seasonNumber && number(progress.episode) === route.episodeNumber) {
                timestamp = Math.max(0, Number(progress.timestamp) || 0);
            }
        } catch (error) {
            console.warn('[MovieDetails] Progress for the linked episode not read; it starts from the beginning', error);
        }
        this.handleEpisodePlay(route.seasonNumber, route.episodeNumber, null, timestamp);
    }

    handleNextEpisodePlay(seasonNumber, episodeNumber, episodeTitle = null) {
        if (!this.selectedMovie) return;
        const movie = this.selectedMovie;
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));

        const selectionPayload = {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || null,
            imdbId: movie.externalId?.imdb || movie.imdbId || null,
            title: movie.nameRu || movie.name || '',
            mediaType: isSeries ? (movie.type || 'tv-series') : 'movie',
            seasonNumber: Number(seasonNumber),
            episodeNumber: Number(episodeNumber),
            episodeTitle: episodeTitle || null,
            source: 'NEXT_EPISODE_HERO',
            initialTimestamp: 0
        };

        this.playSelection(selectionPayload);
    }

    async playSelection(selectionPayload) {
        if (this.broadcastLock) return false;
        if (!this.selectedMovie) return;

        console.log('[SeasonPickerTrace] playSelection received', {
            selectionPayload,
            canonicalBefore: this.playbackController?.getSelection(),
            activeProvider: this.playbackController?.getActiveProvider(),
            activePlayerId: this.activePlayerId
        });

        // Cancel any active auto-next countdown before starting new playback (Phase 3G)
        if (this.autoNextCoordinator) {
            this.autoNextCoordinator.cancel();
        }

        // 1. Set container and selection in PlaybackController
        if (this.playbackController) {
            this.playbackController.setContainer(this.elements.videoContainer, this.elements.videoPlayerModal);
            this.playbackController.setSelection(selectionPayload);
            this.playbackController.cleanupOrphanPreloadContainers(this.selectedMovie.kinopoiskId);
        }

        // 2. Update player modal title & navigation controls
        this.updatePlayerHeaderTitle();
        this.updatePlayerNavigationControls();

        // 3. Open or restore modal
        const isMinimized = this.getPlayerModal().isMinimized();
        if (isMinimized) {
            this.restorePlayer();
        } else if (this.elements.videoPlayerModal.style.display === 'none' || !this.elements.videoPlayerModal.style.display) {
            this.showVideoModal(this.selectedMovie);
        }

        // 4. Legacy episode mirror. Skip segments follow the selection (notifySkipSegmentsEpisode).
        if (selectionPayload.episodeNumber != null) {
            this.currentEpisode = selectionPayload.episodeNumber;
        }

        // 5. If player has active source / provider, reload direct provider or preserve title-only
        if (this.activeSourceValue === MEDIA_PLAYER_TORRENT_SOURCE || this.torrentPlaybackSession) {
            // Episode intent stays canonical: opening another episode must never
            // keep the previous episode's torrent silently playing.
            await this.revokeTorrentPlaybackSession();
            await this.openTorrentPicker();
            return;
        }
        const activeProvider = this.playbackController?.getActiveProvider() || this.activeSource?.parserId || null;

        if (activeProvider) {
            const adapter = this.playbackController?.getAdapter(activeProvider);
            const manuallyMountedParser = Boolean(
                this.activePlayerId === activeProvider
                && this.playerRegistry?.[activeProvider]?.initialized
                && !this.playbackController?.activeMount
            );
            console.info('[ExFsBridgeTrace] playSelection provider boundary', {
                provider: activeProvider,
                adapterId: adapter?.id || null,
                selection: selectionPayload,
                selectionMode: typeof adapter?.getSelectionMode === 'function'
                    ? adapter.getSelectionMode()
                    : null,
                manuallyMountedParser,
                hasActiveMount: Boolean(this.playbackController?.activeMount),
                activeContainerMatches: Boolean(adapter?.activeContainer === this.elements.videoContainer),
                iframes: Array.from(this.elements.videoContainer?.querySelectorAll?.('iframe') || [])
                    .map(iframe => iframe.src || iframe.getAttribute?.('src') || null)
            });

            if (manuallyMountedParser) {
                const selectionMode = typeof adapter?.getSelectionMode === 'function'
                    ? adapter.getSelectionMode()
                    : 'OPAQUE';
                let nativeSelectionApplied = false;
                if (selectionMode === 'NATIVE_BRIDGE' && adapter) {
                    // Legacy parser mounts do not populate adapter.activeContainer;
                    // point the bridge at the already-mounted provider iframe.
                    adapter.activeContainer = this.elements.videoContainer;
                    const applyResult = typeof this.playbackController.applySelection === 'function'
                        ? await this.playbackController.applySelection(selectionPayload)
                        : { status: 'UNAVAILABLE' };
                    nativeSelectionApplied = applyResult.status === 'PENDING_NATIVE_UI';
                    if (nativeSelectionApplied) this.startPlayerFrame?.();
                    console.log('[SeasonPickerTrace] native bridge apply result', {
                        provider: activeProvider,
                        requestedSeason: selectionPayload.seasonNumber,
                        requestedEpisode: selectionPayload.episodeNumber,
                        result: applyResult
                    });
                } else if (adapter?.supportsInPlaceSelection?.() === true
                    && typeof this.playbackController?.applySelection === 'function') {
                    // Opt-in DIRECT adapters (AnimeGo) swap the episode into the
                    // mounted player; a declined apply falls back to a remount.
                    adapter.activeContainer = this.elements.videoContainer;
                    const applyResult = await this.playbackController.applySelection(selectionPayload);
                    nativeSelectionApplied = applyResult.status === 'APPLIED';
                    // Progress and auto-next must report the new episode.
                    if (nativeSelectionApplied) this.bindProviderVideoTracking?.(activeProvider);
                    console.log('[SeasonPickerTrace] in-place apply result', {
                        provider: activeProvider,
                        requestedSeason: selectionPayload.seasonNumber,
                        requestedEpisode: selectionPayload.episodeNumber,
                        result: applyResult
                    });
                }
                if (!nativeSelectionApplied) {
                    // Parser players mounted by the legacy source lifecycle already own
                    // their discovered sources. Re-enter that lifecycle instead of
                    // asking an adapter to mount without its parser source context.
                    await this.changeVideoSource(`parser:${activeProvider}`);
                }
            } else if (adapter) {
                const applyResult = typeof this.playbackController.applySelection === 'function'
                    ? await this.playbackController.applySelection(selectionPayload)
                    : { status: 'UNAVAILABLE' };
                console.log('[SeasonPickerTrace] canonical selection apply result', {
                    provider: activeProvider,
                    requestedSeason: selectionPayload.seasonNumber,
                    requestedEpisode: selectionPayload.episodeNumber,
                    result: applyResult
                });
                if (!['APPLIED', 'PENDING_NATIVE_UI'].includes(applyResult.status)
                    && adapter.supportsDirectSeasonEpisode()) {
                    await this.playbackController.switchProvider(activeProvider, { isSwitch: true });
                } else if (applyResult.status === 'UNAVAILABLE' && adapter.getSelectionMode?.() === 'NATIVE_BRIDGE') {
                    // The frame declined in place (it was opened on another episode by its
                    // address, or a failed episode left no frame): open the source again on
                    // this one instead of leaving the last notice over a choice that did nothing.
                    await this.changeVideoSource(`parser:${activeProvider}`);
                }
            }
            this.updateSourceGuidance(activeProvider);
        } else {
            // Player not yet mounted: trigger full initialization
            await this.handleWatchClick();
        }
    }

    resolveWatchTarget(movie, progress = null, options = {}) {
        const resolver = (typeof resolveWatchTarget === 'function')
            ? resolveWatchTarget
            : (typeof window !== 'undefined' && window.resolveWatchTarget);

        if (typeof resolver === 'function') {
            return resolver(movie, progress, {
                loadedEpisodes: this.currentEpisodes || null,
                loadedSeasonNumber: this.selectedSeasonNumber || null,
                isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep),
                resolveAdjacentEpisode: (m, s, d, o) => this.resolveAdjacentEpisode(m, s, d, o),
                episodeDurationSeconds: this.getEpisodeRuntimeSeconds(movie, progress?.season, progress?.episode),
                ...options
            });
        }

        return null;
    }

    /**
     * An episode's catalogue length in seconds (TMDB `runtime`, minutes), from the loaded
     * season lists or the title's last/next episode; null when no catalogue names it.
     * Only for the «watched through» rule when the stored progress has no duration.
     */
    getEpisodeRuntimeSeconds(movie, seasonNumber, episodeNumber) {
        const season = Number(String(seasonNumber ?? '').match(/\d+/)?.[0]);
        const episode = Number(String(episodeNumber ?? '').match(/\d+/)?.[0]);
        if (!Number.isInteger(season) || !Number.isInteger(episode) || episode < 1) return null;
        const same = item => item && Number(item.seasonNumber ?? item.season_number ?? season) === season
            && Number(item.episodeNumber ?? item.episode_number ?? item.number) === episode;
        const lists = [
            this.seasonsBrowserCache?.get?.(season)?.episodes,
            movie?.seasons?.find?.(item => Number(item?.number ?? item?.seasonNumber ?? item?.season_number) === season)?.episodes
        ];
        const candidates = [...lists.flatMap(list => (Array.isArray(list) ? list : []).map(item => ({ seasonNumber: season, ...item }))),
            movie?.lastEpisode, movie?.nextEpisode];
        const runtime = Number(candidates.find(item => same(item) && Number(item.runtime) > 0)?.runtime);
        return runtime > 0 ? Math.round(runtime * 60) : null;
    }

    async handleWatchClick() {
        if (!this.selectedMovie) return;
        if (this.proPlayerEnabled) {
            this.watchSourceRun = window.WatchSourcePolicy.createRun(this.selectedMovie.kinopoiskId);
            this.watchSearching = true;
            this.syncWatchEntry();
        }
        
        // Construct canonical PlaybackSelection
        const movie = this.selectedMovie;
        const isSeries = (typeof isSeriesMedia === 'function'
            ? isSeriesMedia(movie)
            : Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv', 'series', 'tv_series', 'tv-show'].includes(String(movie.type).toLowerCase().replace(/_/g, '-'))) || (Array.isArray(movie.seasons) && movie.seasons.length > 0) || (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0)));
        
        const existingSelection = this.playbackController?.getSelection();
        const hasExplicitSelection = Boolean(existingSelection && (
            existingSelection.seasonNumber != null ||
            existingSelection.episodeNumber != null ||
            (existingSelection.source && existingSelection.source !== 'HERO_WATCH')
        ));

        // Check if player is already active for this movie (minimized) before any async lookup
        if (this.videoModalMovie && this.videoModalMovie.kinopoiskId === movie.kinopoiskId) {
            const isMinimized = this.getPlayerModal().isMinimized();
            const hasContent = this.elements.videoContainer.innerHTML && !this.elements.videoContainer.innerHTML.includes('video-placeholder');
            if (isMinimized && hasContent) {
                this.restorePlayer();
                return;
            }
        }

        // Open the modal immediately so clicking «Смотреть» never feels frozen
        // while cloud progress lookup (up to 2.5s) or source discovery runs.
        this.showVideoModal(movie);
        this.videoModalMovie = movie;
        this.setPlayerSourceState('loading', { message: 'Поиск источников…' });

        let target = null;
        if (!hasExplicitSelection && isSeries) {
            let progress = null;
            if (this.progressService) {
                try {
                    progress = await this.progressService.getProgress(movie.kinopoiskId);
                } catch (e) {
                    console.warn('[MovieDetails] Failed to load progress for watch target:', e);
                }
            }
            if (this.selectedMovie?.kinopoiskId !== movie.kinopoiskId) return;
            target = this.resolveWatchTarget(movie, progress);
        }

        const selectionPayload = hasExplicitSelection ? existingSelection : {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || null,
            imdbId: movie.externalId?.imdb || movie.imdbId || null,
            title: movie.name || movie.nameRu || '',
            mediaType: isSeries ? (movie.type || 'tv-series') : 'movie',
            seasonNumber: target?.seasonNumber != null ? target.seasonNumber : null,
            episodeNumber: target?.episodeNumber != null ? target.episodeNumber : null,
            source: 'HERO_WATCH',
            initialTimestamp: target?.initialTimestamp || 0
        };

        if (this.playbackController) {
            this.playbackController.setContainer(this.elements.videoContainer, this.elements.videoPlayerModal);
            this.playbackController.setSelection(selectionPayload);
            this.playbackController.cleanupOrphanPreloadContainers(movie.kinopoiskId);
        }

        this.updatePlayerHeaderTitle();

        // Prefer custom (native video) players for preload mount; skip iframe-only parsers
        const initializedCustomParser = Object.keys(this.playerRegistry).find(parserId => {
            const entry = this.playerRegistry[parserId];
            if (!entry || entry.movieId !== String(this.selectedMovie.kinopoiskId) || !entry.initialized) return false;
            const parser = this.parserRegistry.get(parserId);
            return parser && parser.getPlayerType() !== 'iframe';
        });
        
        if (initializedCustomParser && !this.proPlayerEnabled) {
            if (await this.changeVideoSource(`parser:${initializedCustomParser}`)) {
                this.populateSourceSelector();
                this.updateActiveSourceButton(`parser:${initializedCustomParser}`);
                return;
            }
        }
        
        // Full initialization logic
        const watchRequestId = this.sourceSwitchRequestId;

        try {
            // POPULATE SOURCES UI — dynamically from ParserRegistry
            this.populateSourceSelector();

            // Logical fetch of sources from ALL parsers
            if (!this.currentSources?.length) {
                if (this.selectedMovie.videoSources?.length) {
                    this.currentSources = this.selectedMovie.videoSources;
                } else {
                    const requestedMediaType = this.selectedMovie.type || (this.selectedMovie.isSeries ? 'tv-series' : 'movie');
                    const cached = this.getCachedSources(this.selectedMovie.kinopoiskId, requestedMediaType);
                    if (cached) {
                        this.currentSources = cached;
                    } else {
                        // Release the first priority-safe source as soon as it is
                        // known; slower parsers continue enriching the selector in
                        // the background and are finalized into the cache.
                        const discovery = this.startProgressiveSourceDiscovery(this.selectedMovie);
                        const probeMovieId = String(this.selectedMovie.kinopoiskId);
                        if (this.proPlayerEnabled && this.sourceProbePromise && this.sourceProbeMovieId === probeMovieId) {
                            // The availability check already searches every source and
                            // resolveWatchSource follows it: its answers fill the list as they come.
                            void discovery.firstSources.then(firstSources => {
                                if (!firstSources.length || String(this.selectedMovie?.kinopoiskId) !== probeMovieId || this.currentSources?.length) return;
                                this.currentSources = this.normalizeVideoSources(firstSources);
                                this.populateSourceSelector();
                            }).catch(() => {});
                            void discovery.finalize?.catch?.(error => {
                                console.warn('[MovieDetails] Progressive source finalization failed:', error);
                            });
                        } else try {
                            const firstSources = await discovery.firstSources;
                            if (firstSources.length > 0) {
                                this.currentSources = this.normalizeVideoSources(firstSources);
                                this.populateSourceSelector();
                                void discovery.finalize.catch(error => {
                                    console.warn('[MovieDetails] Progressive source finalization failed:', error);
                                });
                            } else {
                                await discovery.finalize;
                            }
                        } catch (e) {
                            console.warn('[MovieDetails] Progressive source discovery failed:', e);
                        }
                    }
                }
            }
            
            // Re-populate source selector with fetched sources
            this.populateSourceSelector();
            
            // Playback Logic
            if (this.currentSources && this.currentSources.length > 0) {
                const lastSaved = await this.getLastSource(this.selectedMovie.kinopoiskId);
                let targetSource = this.proPlayerEnabled ? await this.resolveWatchSource() : null;
                this.watchSearching = false;
                this.syncWatchEntry?.();
                if (this.proPlayerEnabled && !targetSource) {
                    if (this.sourceSwitchRequestId === watchRequestId) this.showNoWatchSource();
                    return;
                }

                // A source button click is an explicit user intent. Preserve it
                // across the async watch flow instead of allowing stale storage or
                // the first URL in currentSources to select another source again.
                const explicitSource = this.activeSourceValue
                    && [...this.elements.sourceButtonsContainer.querySelectorAll('.source-btn')]
                        .some(button => button.dataset.value === this.activeSourceValue)
                    ? this.activeSourceValue
                    : null;

                if (explicitSource && !this.proPlayerEnabled) {
                    targetSource = explicitSource;
                }
                
                if (!targetSource && lastSaved) {
                    if (lastSaved.startsWith('parser:')) {
                        const parserId = lastSaved.replace('parser:', '');
                        const parserOption = this.elements.sourceButtonsContainer.querySelector(`[data-value="parser:${parserId}"]`);
                        if (parserOption) {
                            targetSource = `parser:${parserId}`;
                        }
                    } else {
                        const matchByUrl = this.currentSources?.find(s => s.url === lastSaved);
                        if (matchByUrl) {
                            targetSource = matchByUrl.url;
                        }
                    }
                }
                
                if (!targetSource) {
                    const firstOption = this.elements.sourceButtonsContainer.querySelector('.source-btn');
                    if (firstOption) {
                        targetSource = firstOption.getAttribute('data-value');
                    } else if (this.currentSources?.length > 0) {
                        targetSource = this.currentSources[0].url;
                    }
                // Validate selection — if still -1, force first available option
                }
                
                this.updateActiveSourceButton(targetSource);
                
                if (!this.elements.sourceButtonsContainer.querySelector('.source-btn.active')) {
                    console.error('[handleWatchClick] No button active after setting value:', targetSource);
                    const firstOption = this.elements.sourceButtonsContainer.querySelector('.source-btn');
                    if (firstOption) {
                        targetSource = firstOption.getAttribute('data-value');
                        this.updateActiveSourceButton(targetSource);
                    }
                }
                
                // Mount immediately. A stale cached embed is reported by the
                // player lifecycle (and KinoGo's balancer 404 state), which
                // offers or triggers forceResearchSources(); a HEAD preflight
                // only delayed every start and missed expired tokens served as 200.
                const sourceChanged = await this.changeVideoSource(targetSource);
                if (sourceChanged) this.togglePlayPause(targetSource);
            } else {
                // No direct sources — try first non-primary parser that supports this movie type
                if (this.proPlayerEnabled) {
                    const target = await this.resolveWatchSource();
                    this.watchSearching = false;
                    this.syncWatchEntry();
                    if (target) await this.changeVideoSource(target);
                    else if (this.sourceSwitchRequestId === watchRequestId) this.showNoWatchSource();
                    return;
                }
                const currentType = this.selectedMovie?.type;
                const allParsers = this.parserRegistry.getAll();
                
                const lastSaved = await this.getLastSource(this.selectedMovie.kinopoiskId);
                let targetParser = null;
                if (lastSaved && lastSaved.startsWith('parser:')) {
                    const savedParserId = lastSaved.replace('parser:', '');
                    const savedParser = this.parserRegistry.get(savedParserId);
                    if (savedParser && (savedParser.supportsMedia?.(this.selectedMovie, currentType) ?? (!currentType || savedParser.supportsType(currentType)))) {
                        targetParser = savedParser;
                    }
                }
                
                if (!targetParser) {
                    targetParser = allParsers.find(p => 
                        p.getPlayerType() !== 'iframe' && (p.supportsMedia?.(this.selectedMovie, currentType) ?? (!currentType || p.supportsType(currentType)))
                    ) || allParsers.find(p => 
                        p !== allParsers[0] && (p.supportsMedia?.(this.selectedMovie, currentType) ?? (!currentType || p.supportsType(currentType)))
                    );
                }
                
                if (targetParser) {
                    this.updateActiveSourceButton(`parser:${targetParser.id}`);
                    await this.changeVideoSource(`parser:${targetParser.id}`);
                }
            }    
    
            // Setup message listener for iframe communication
            this.setupPlayerMessageListener();

        } catch (error) {
            console.error('Error in handleWatchClick:', error);
            const playbackError = createAppError('PLAYBACK_UNAVAILABLE', {
                category: 'playback',
                retryable: false,
                cause: error
            });
            const presentation = window.ErrorPresentation?.getPresentation?.(playbackError);
            this.renderPlayerPlaceholder(presentation?.message || 'Playback unavailable');
        } finally {
            this.watchSearching = false;
            this.syncWatchEntry?.();
        }
    }

    parsePlaybackNumber(value) {
        if (typeof value === 'number') {
            return Number.isFinite(value) ? value : null;
        }
        const match = String(value ?? '').match(/\d+/);
        return match ? Number(match[0]) : null;
    }

    isExplicitPlaybackSelection(selection) {
        return Boolean(selection && (
            selection.seasonNumber != null
            || selection.episodeNumber != null
            || [
                'SEASONS_TAB',
                'PLAYER_NAVIGATION',
                'AUTO_NEXT',
                'RESUME',
                'NEXT_EPISODE_HERO',
                'PROVIDER_SWITCH',
                'PLAYER_PROVIDER_PICKER'
            ].includes(selection.source)
        ));
    }

    getPlaybackSelectionContext() {
        const context = this.playbackController?.getSelectionContext?.();
        const selection = context?.selection || this.playbackController?.getSelection?.() || null;
        return {
            selection,
            selectionVersion: Number.isInteger(context?.selectionVersion) ? context.selectionVersion : null,
            signature: selection
                ? [
                    selection.kinopoiskId,
                    selection.mediaType,
                    selection.seasonNumber,
                    selection.episodeNumber,
                    selection.providerId,
                    selection.source
                ].map(value => String(value ?? '')).join('|')
                : 'none'
        };
    }

    /**
     * Determine if an episode is playable based on its airDate.
     * Rules:
     * - Null / non-object episode -> false
     * - Missing / empty airDate -> true (policy-based fallback when air date is unannounced/unknown)
     * - Date-only (YYYY-MM-DD) or ISO timestamp:
     *   - airDate <= todayStr (local calendar day) -> true
     *   - airDate > todayStr (future) -> false
     * @param {Object} episode
     * @returns {boolean}
     */
    isEpisodePlayableByDate(episode) {
        if (!episode || typeof episode !== 'object') return false;
        if (!episode.airDate) return true;

        const rawAirDate = String(episode.airDate).trim();
        if (!rawAirDate) return true;

        const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(rawAirDate);
        const now = new Date();

        if (isDateOnly) {
            const year = now.getFullYear();
            const month = String(now.getMonth() + 1).padStart(2, '0');
            const day = String(now.getDate()).padStart(2, '0');
            const todayStr = `${year}-${month}-${day}`;
            return rawAirDate <= todayStr;
        }

        const airTimestamp = new Date(rawAirDate).getTime();
        if (isNaN(airTimestamp)) return true;
        return airTimestamp <= now.getTime();
    }

    /** «1:12:30» or «12:30»: the watch button's and the player's resume time. */
    formatResumeTime(seconds) {
        const total = Math.max(0, Math.floor(Number(seconds) || 0));
        const hours = Math.floor(total / 3600);
        const minutes = Math.floor((total % 3600) / 60);
        const pad = value => String(value).padStart(2, '0');
        return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
    }

    /**
     * What the hero's main button starts, from the stored progress: «Смотреть»,
     * «Продолжить» or «Пересмотреть». `note` is the line under it: «S2E5 «Лист» ·
     * осталось 20 мин» for a series (the episode in progress, or the one after a finished
     * episode), «Остановились на 1:12:30» for a film. `restart` offers the
     * quieter «С начала» beside it when there is a position worth leaving
     * (MovieDetailsManager.HERO_RESUME_MIN_S); a series restarts that episode.
     */
    getHeroWatchState(movie = this.selectedMovie, progress = this.currentProgressRecord) {
        const watch = { kind: 'watch', label: i18n.get('movie_details.watch_movie'), note: '', restart: false, timestamp: 0 };
        if (!movie || !progress) return watch;
        const minimum = MovieDetailsManager.HERO_RESUME_MIN_S;
        const isSeries = typeof isSeriesMedia === 'function'
            ? isSeriesMedia(movie)
            : Boolean(movie.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type));
        if (isSeries) {
            const action = this.getContinueWatchingAction(movie, progress);
            if (!action) return watch;
            const verb = action.kind === 'rewatch' ? 'rewatch_action' : 'continue_action';
            const timestamp = action.kind === 'resume' ? action.timestamp : 0;
            const left = Math.round((Number(progress.duration) - timestamp) / 60);
            const place = timestamp <= 0 ? '' : Number(progress.duration) > 0 && left > 0
                ? i18n.get('movie_details.episode_left').replace('{time}', this.formatDurationLabel(left))
                : timestamp >= minimum ? i18n.get('movie_details.stopped_at').replace('{time}', this.formatResumeTime(timestamp)).toLowerCase() : '';
            const title = action.episodeTitle ? ` «${action.episodeTitle}»` : '';
            return {
                note: `${this.getEpisodeCode(action.seasonNumber, action.episodeNumber)}${title}${place ? ` · ${place}` : ''}`,
                kind: action.kind === 'resume' ? 'resume-episode' : action.kind === 'rewatch' ? 'rewatch-episode' : 'next-episode',
                label: i18n.get(`movie_details.${verb}`),
                restart: action.kind === 'resume' && action.timestamp >= minimum,
                seasonNumber: action.seasonNumber,
                episodeNumber: action.episodeNumber,
                episodeTitle: action.episodeTitle || null,
                upcoming: action.upcoming || null,
                timestamp: action.kind === 'resume' ? action.timestamp : 0,
                fraction: action.kind === 'resume' && Number(progress.duration) > 0
                    ? Math.min(1, action.timestamp / Number(progress.duration)) : 0
            };
        }
        if (progress.completed || progress.season != null || progress.episode != null) return watch;
        const timestamp = Math.floor(Number(progress.timestamp) || 0);
        const duration = Number(progress.duration) || 0;
        // Near the end is finished: the next «Смотреть» starts over.
        if (timestamp < minimum || (duration > 0 && timestamp >= duration - minimum)) return watch;
        return {
            kind: 'resume-film',
            label: i18n.get('movie_details.continue_action'),
            note: i18n.get('movie_details.stopped_at').replace('{time}', this.formatResumeTime(timestamp)),
            restart: true,
            timestamp,
            fraction: duration > 0 ? Math.min(1, timestamp / duration) : 0
        };
    }

    /**
     * The hero's main watch button with «Скачать» joined to its right edge (one split control,
     * the square names the best quality: «4K»), the line with the place it starts from, and, with
     * a position to leave, «С начала».
     * A started title shows how far it got as a thin line along the button's bottom.
     */
    renderHeroWatchButtons(movie) {
        const state = this.getHeroWatchState(movie);
        const title = movie?.nameRu || movie?.name || '';
        const mainAria = state.kind === 'resume-film'
            ? i18n.get('movie_details.continue_from_aria').replace('{title}', title).replace('{time}', this.formatResumeTime(state.timestamp))
            : state.kind === 'watch' ? ''
                : i18n.get(state.kind === 'rewatch-episode' ? 'movie_details.rewatch_episode_aria' : 'movie_details.continue_episode_aria').replace('{episode}', this.getEpisodeCode(state.seasonNumber, state.episodeNumber));
        const restartLabel = state.kind === 'resume-episode'
            ? i18n.get('movie_details.episode_from_start')
            : i18n.get('movie_details.watch_from_start');
        const percent = Math.round((state.fraction || 0) * 1000) / 10;
        return `<div class="hero-watch-split">
                            <button class="btn btn-primary watch-movie-btn" data-movie-id="${movie?.kinopoiskId ?? ''}" data-watch-kind="${state.kind}"${mainAria ? ` aria-label="${this.escapeHtml(mainAria)}"` : ''}>
                                <span class="btn-icon"><svg data-icon="PLAY" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg></span>
                                <span class="watch-movie-label">${this.escapeHtml(state.label)}</span>
                                <span class="watch-movie-progress" style="--watch-progress: ${percent}%" aria-hidden="true"${percent > 0 ? '' : ' hidden'}></span>
                            </button>
                            <button type="button" class="btn btn-primary hero-download-btn" data-action="hero-torrent" aria-label="Скачать: выбрать торрент-раздачу" title="Скачать" hidden>
                                <span class="btn-icon"><svg data-icon="DOWNLOADS" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 13V15A2 2 0 0 0 5 17H15A2 2 0 0 0 17 15V13"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M9 2H11V7H13.6C14.4 7 14.8 7.9 14.2 8.5L10.7 12.2C10.3 12.6 9.7 12.6 9.3 12.2L5.8 8.5C5.2 7.9 5.6 7 6.4 7H9Z"/></svg></span>
                                <span class="hero-download-label"></span>
                            </button>
                        </div>
                            <p class="hero-watch-note"${state.note ? '' : ' hidden'}>${this.escapeHtml(state.note)}</p>
                            <button type="button" class="btn btn-ghost watch-restart-btn" data-action="watch-from-start" aria-label="${this.escapeHtml(i18n.get('movie_details.watch_from_start_aria').replace('{title}', title))}"${state.restart ? '' : ' hidden'}>
                                <span class="btn-icon"><svg data-icon="RESET" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3.2 11.6A7 7 0 1 0 5 5.1L3 7M3 3V7H7"/></svg></span>
                                <span class="watch-restart-label">${this.escapeHtml(restartLabel)}</span>
                            </button>`;
    }

    /** Puts the stored progress into the rendered watch buttons without rebuilding them (focus stays). */
    patchHeroWatchButtons(movie = this.selectedMovie) {
        const root = this.elements?.movieDetailsContainer || document;
        const main = root.querySelector?.('.watch-movie-btn');
        if (!main || !movie) return;
        const template = document.createElement('div');
        template.innerHTML = this.renderHeroWatchButtons(movie);
        const nextMain = template.querySelector('.watch-movie-btn');
        const nextRestart = template.querySelector('.watch-restart-btn');
        const label = main.querySelector('.watch-movie-label');
        if (label) label.textContent = nextMain.querySelector('.watch-movie-label').textContent;
        main.dataset.watchKind = nextMain.dataset.watchKind;
        if (nextMain.hasAttribute('aria-label')) main.setAttribute('aria-label', nextMain.getAttribute('aria-label'));
        else main.removeAttribute('aria-label');
        const bar = main.querySelector('.watch-movie-progress');
        const nextBar = nextMain.querySelector('.watch-movie-progress');
        if (bar && nextBar) {
            bar.hidden = nextBar.hidden;
            bar.style.setProperty('--watch-progress', nextBar.style.getPropertyValue('--watch-progress'));
        }
        const note = root.querySelector?.('.hero-watch-note');
        if (note) {
            const nextNote = template.querySelector('.hero-watch-note');
            note.textContent = nextNote.textContent;
            note.hidden = nextNote.hidden;
        }
        const restart = root.querySelector?.('.watch-restart-btn');
        if (restart) {
            restart.hidden = nextRestart.hidden;
            restart.setAttribute('aria-label', nextRestart.getAttribute('aria-label'));
            restart.querySelector('.watch-restart-label').textContent = nextRestart.querySelector('.watch-restart-label').textContent;
        }
    }

    /** A film's resume position for the hero button (series read theirs with the seasons). */
    async loadFilmResumeState(movie, pageContext = this.capturePageContext(movie)) {
        if (!movie?.kinopoiskId || !this.progressService) return;
        this.bindProgressUpdates(movie);
        try {
            const progress = await this.progressService.getProgress(movie.kinopoiskId);
            if (!this.isPageContextCurrent(pageContext)) return;
            this.currentProgressRecord = progress || null;
            this.patchHeroWatchButtons(this.selectedMovie || movie);
        } catch (error) {
            console.warn('[MovieDetails] Failed to load the film position:', error);
        }
    }

    /**
     * «С начала» beside the watch button: the series episode in progress, or the film,
     * from 0. The frame is told to skip its own resume as well (PLAYER_RESTART); a
     * player already showing this title starts over in place.
     */
    handleWatchFromStart() {
        const movie = this.selectedMovie;
        if (!movie) return;
        const state = this.getHeroWatchState(movie);
        this.pendingPlaybackRestart = {
            kinopoiskId: String(movie.kinopoiskId),
            seasonNumber: state.seasonNumber ?? null,
            episodeNumber: state.episodeNumber ?? null,
            expiresAt: Date.now() + 60000
        };
        if (state.kind === 'resume-episode') {
            this.handleEpisodePlay(state.seasonNumber, state.episodeNumber, state.episodeTitle, 0);
            if (this.hasMountedPlayerFor(movie)) this.restartPlaybackFromBeginning();
            return;
        }
        const wasMounted = this.hasMountedPlayerFor(movie);
        void this.handleWatchClick();
        if (wasMounted) this.restartPlaybackFromBeginning();
    }

    hasMountedPlayerFor(movie) {
        const container = this.elements?.videoContainer;
        return Boolean(movie && this.videoModalMovie
            && String(this.videoModalMovie.kinopoiskId) === String(movie.kinopoiskId)
            && container?.querySelector?.('iframe, video'));
    }

    /** The «С начала» request still waiting for this selection's player, consumed once. */
    takePendingPlaybackRestart() {
        const pending = this.pendingPlaybackRestart;
        if (!pending) return null;
        const selection = this.playbackController?.getSelection?.();
        if (Date.now() > pending.expiresAt || String(this.selectedMovie?.kinopoiskId) !== pending.kinopoiskId) {
            this.pendingPlaybackRestart = null;
            return null;
        }
        if (pending.episodeNumber != null && (Number(selection?.seasonNumber) !== Number(pending.seasonNumber)
            || Number(selection?.episodeNumber) !== Number(pending.episodeNumber))) return null;
        this.pendingPlaybackRestart = null;
        return pending;
    }

    /**
     * Starts what plays now from 0: the frame (or the cleaner on this page) seeks its
     * content video there, forgets its own saved position and skips a resume still to
     * come; an extension-owned video is seeked here too.
     */
    restartPlaybackFromBeginning() {
        this.hidePlayerResumeHint();
        const container = this.elements?.videoContainer;
        const iframe = container?.querySelector?.('iframe[data-player-source-active="true"]') || container?.querySelector?.('iframe');
        const selection = this.playbackController?.getSelection?.();
        const message = {
            type: 'PLAYER_RESTART',
            seasonNumber: selection?.seasonNumber ?? null,
            episodeNumber: selection?.episodeNumber ?? null
        };
        if (iframe?.contentWindow) {
            this.postToPlayerFrame(iframe, message);
        } else {
            const video = container?.querySelector?.('video');
            if (video) {
                window.postMessage(message, window.location.origin);
                try { if ((Number(video.currentTime) || 0) > 1) video.currentTime = 0; } catch { /* not seekable yet */ }
            }
        }
        // The position the frame reports next is the new one; until then nothing
        // carries the old start into a provider switch.
        if (this.playbackController?.currentSelection) {
            this.playbackController.currentSelection.initialTimestamp = 0;
            this.playbackController.currentTimestamp = 0;
        }
    }

    /**
     * «Продолжаем с 1:12:30 · [С начала]» over the player for a few seconds after the
     * player resumed a saved position (PLAYER_RESUMED from player-cleaner, or the
     * controller's own resume of an extension video). Never in a broadcast or a room.
     */
    showPlayerResumeHint(timestamp) {
        const hint = this.elements?.playerResumeHint;
        const seconds = Math.floor(Number(timestamp) || 0);
        if (!hint || seconds < MovieDetailsManager.HERO_RESUME_MIN_S || this.broadcastLock || this.watchRoomController?.room) return;
        const text = hint.querySelector('.player-resume-hint__text');
        if (text) text.textContent = i18n.get('movie_details.resuming_from').replace('{time}', this.formatResumeTime(seconds));
        hint.hidden = false;
        clearTimeout(this.playerResumeHintTimer);
        this.playerResumeHintTimer = setTimeout(() => this.hidePlayerResumeHint(), MovieDetailsManager.RESUME_HINT_MS);
    }

    hidePlayerResumeHint() {
        clearTimeout(this.playerResumeHintTimer);
        this.playerResumeHintTimer = null;
        const hint = this.elements?.playerResumeHint;
        if (hint) hint.hidden = true;
    }

    /**
     * The line under a series' title about the announced episode: «Следующая серия S2E7
     * «Клятва» · 24 декабря», with «Смотреть» once it is out.
     * @param {Object} movie 
     * @returns {string}
     */
    renderHeroNextEpisode(movie) {
        if (!movie) return '';
        // Resuming is the main watch button's job (renderHeroWatchButtons): this card
        // only announces an upcoming episode.
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        if (!isSeries) return '';

        const statusStr = String(movie.status || '').trim().toLowerCase();
        const isEndedOrCanceled = statusStr === 'ended' || statusStr === 'canceled' || statusStr === 'cancelled' || statusStr === 'completed';

        // Contradiction safety: if status says ended/canceled and nextEpisode exists, prefer safe omission
        if (isEndedOrCanceled) {
            if (movie.nextEpisode) {
                console.warn(`[MovieDetails] Next episode contradiction for ended/canceled series ${movie.kinopoiskId}: omitting Hero next-episode block`);
            }
            return '';
        }

        if (!movie.nextEpisode || typeof movie.nextEpisode !== 'object') {
            return '';
        }

        const seasonNum = movie.nextEpisode.seasonNumber;
        const episodeNum = movie.nextEpisode.episodeNumber;
        if (seasonNum == null || episodeNum == null) return '';

        const airDateStr = movie.nextEpisode.airDate ? this.formatEpisodeDate(movie.nextEpisode.airDate) : '';
        const title = movie.nextEpisode.name ? String(movie.nextEpisode.name).trim() : '';
        const runtime = movie.nextEpisode.runtime ? i18n.get('movie_details.episode_runtime').replace('{minutes}', movie.nextEpisode.runtime) : '';
        const isPlayable = this.isEpisodePlayableByDate(movie.nextEpisode);
        const code = this.getEpisodeCode(seasonNum, episodeNum);

        return `
            <div class="hero-next-episode" id="heroNextEpisode">
                <svg data-icon="CALENDAR" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V8H2V6A3 3 0 0 1 5 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 1H7V4H5ZM13 1H15V4H13Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8V15A2 2 0 0 0 5 17H15A2 2 0 0 0 17 15V8"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M11.75 11H13.25A0.75 0.75 0 0 1 14 11.75V13.25A0.75 0.75 0 0 1 13.25 14H11.75A0.75 0.75 0 0 1 11 13.25V11.75A0.75 0.75 0 0 1 11.75 11Z"/></svg>
                <span class="hero-next-episode-badge">${this.escapeHtml(i18n.get('movie_details.next_episode'))}</span>
                <span class="hero-next-episode-content">
                    <b class="hero-next-episode-code">${code}</b>
                    ${title ? `<span class="hero-next-episode-title">«${this.escapeHtml(title)}»</span>` : ''}
                    ${airDateStr ? `<span class="hero-next-episode-date">${this.escapeHtml(airDateStr)}</span>` : ''}
                    ${runtime ? `<span class="hero-next-episode-runtime">${this.escapeHtml(runtime)}</span>` : ''}
                </span>
                ${isPlayable ? `
                    <button type="button" class="btn btn-sm hero-next-episode__play-btn" data-action="play-next-episode"
                            aria-label="${this.escapeHtml(i18n.get('movie_details.watch_episode_aria').replace('{episode}', code))}${title ? ` — ${this.escapeHtml(title)}` : ''}">
                        <svg data-icon="PLAY" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>${this.escapeHtml(i18n.get('movie_details.watch_action'))}
                    </button>` : ''}
            </div>
        `;
    }

    /**
     * Client-side dynamic expiration evaluation for next episode.
     * For date-only (YYYY-MM-DD): expires only once current local calendar date is strictly after airDate.
     * For full timestamp: expires when current timestamp >= airDate.
     * @param {Object} movie 
     * @returns {boolean}
     */
    isNextEpisodeStale(movie) {
        if (!movie) return false;
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        if (!isSeries) return false;

        if (!movie.nextEpisode || !movie.nextEpisode.airDate) return false;

        const rawAirDate = String(movie.nextEpisode.airDate).trim();
        if (!rawAirDate) return false;

        const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(rawAirDate);
        const now = new Date();

        if (isDateOnly) {
            const year = now.getFullYear();
            const month = String(now.getMonth() + 1).padStart(2, '0');
            const day = String(now.getDate()).padStart(2, '0');
            const todayStr = `${year}-${month}-${day}`;
            return todayStr > rawAirDate;
        }

        const airTimestamp = new Date(rawAirDate).getTime();
        if (isNaN(airTimestamp)) return false;
        return now.getTime() >= airTimestamp;
    }

    /**
     * Non-destructive DOM patching after dynamic SWR background revalidation.
     * @param {Object} freshMovie 
     */
    patchDynamicSeriesUI(freshMovie) {
        if (!freshMovie) return;

        this.patchHeroEpisodeCard(freshMovie);

        // Patch metadata independently of the progress-owned hero card.
        if (freshMovie.status) {
            const statusValEl = document.querySelector('.meta-item-status .meta-value');
            if (statusValEl) {
                statusValEl.textContent = this.translateStatus(freshMovie.status);
                statusValEl.className = `meta-value status-badge status-badge--${this.getStatusBadgeClass(freshMovie.status)}`;
            }
        }
        const isSeries = this.isSeriesMovie(freshMovie);
        if (isSeries) {
            this.patchSeriesFacts(freshMovie);
            this.resolveAndRenderSeasons(freshMovie);
        }
    }

    /** Season counts and episode dates of a series that arrived after the first paint. */
    patchSeriesFacts(movie) {
        const root = this.elements?.movieDetailsContainer;
        if (!root?.querySelector) return;
        const set = (selector, value) => {
            const node = root.querySelector(selector);
            if (node && value) node.textContent = value;
        };
        set('.hero-media-type-badge', this.getSeriesTypeLabel(movie, this.getMediaTypeBadge(movie).label));
        set('.meta-item--seasons .meta-value', this.getSeriesCountLabel(movie));
        const release = root.querySelector('[data-meta-group="release"]');
        if (!release) return;
        for (const [kind, key, episode] of [['last-episode', 'last_episode', movie.lastEpisode], ['next-episode', 'next_episode', movie.nextEpisode]]) {
            const value = this.renderEpisodeDateValue(episode, movie);
            const row = release.querySelector(`.meta-item--${kind}`);
            if (!value) row?.remove();
            else if (row) row.querySelector('.meta-value').innerHTML = value;
            else {
                const html = `<div class="meta-item meta-item--${kind}"><span class="meta-label">${this.metaLabel(`movie_details.meta.${key}`)}</span><span class="meta-value">${value}</span></div>`;
                const finance = release.querySelector('.meta-item--finance');
                if (finance) finance.insertAdjacentHTML('beforebegin', html);
                else release.insertAdjacentHTML('beforeend', html);
                release.hidden = false;
            }
        }
    }

    patchHeroEpisodeCard(movie = this.selectedMovie) {
        this.patchHeroWatchButtons(movie);
        // 1. Patch Hero next episode block
        const currentHeroEl = document.getElementById('heroNextEpisode');
        const newHeroHTML = this.renderHeroNextEpisode(movie);
        const temp = document.createElement('div');
        temp.innerHTML = newHeroHTML.trim();
        const next = temp.firstElementChild;
        if (currentHeroEl && next && typeof currentHeroEl.outerHTML === 'string' && currentHeroEl.outerHTML === next.outerHTML) return;
        const focusedAction = currentHeroEl?.contains?.(document.activeElement) ? document.activeElement?.dataset.action : null;

        if (currentHeroEl) {
            if (newHeroHTML) {
                const temp = document.createElement('div');
                temp.innerHTML = newHeroHTML.trim();
                const newEl = temp.firstElementChild || temp;
                if (typeof currentHeroEl.replaceWith === 'function') {
                    currentHeroEl.replaceWith(newEl);
                    // The card was on screen already; only its text changed.
                    newEl.getAnimations?.().forEach(animation => animation.finish());
                } else if (typeof currentHeroEl.outerHTML !== 'undefined') {
                    currentHeroEl.outerHTML = newHeroHTML;
                }
            } else {
                currentHeroEl.remove();
            }
        } else if (newHeroHTML) {
            const infoContainer = document.querySelector('.movie-detail-title-body');
            if (infoContainer) {
                const temp = document.createElement('div');
                temp.innerHTML = newHeroHTML.trim();
                const newEl = temp.firstElementChild || temp;
                infoContainer.appendChild(newEl);
            }
        }
        if (focusedAction) document.getElementById('heroNextEpisode')?.querySelector(`[data-action="${focusedAction}"]`)?.focus({ preventScroll: true });
    }
}

function installMovieDetailsWatchActions(targetClass, getDeps = () => ({})) {
    MovieDetailsManager = targetClass;
    readDeps = getDeps;
    MEDIA_PLAYER_TORRENT_SOURCE = getDeps().MEDIA_PLAYER_TORRENT_SOURCE;
    const source = MovieDetailsWatchActionsMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsWatchActionsMethods = MovieDetailsWatchActionsMethods;
global.installMovieDetailsWatchActions = installMovieDetailsWatchActions;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsWatchActionsMethods, installMovieDetailsWatchActions };
}
})(globalThis);
