(function(global) {
    'use strict';
    const WATCH_SOURCE_WAIT_MS = 10000;
    // Once a source is found, a better-ranked one still being checked holds the start
    // back only this long.
    const WATCH_SOURCE_BETTER_WAIT_MS = 2500;
    const WATCH_SOURCE_POLL_MS = 120;
    // How long a newly chosen title-only frame's own episode reports wait for it to
    // be moved to the viewer's episode (holdNativeProviderReports).
    const NATIVE_REPORT_HOLD_MS = 20000;
    // How long a provider frame told to play may take before its film has to run
    // (PLAYER_PLAYBACK_STARTED) is the provider's own limit (WatchSourcePolicy
    // startLimitFor: its p95 start ×1.5 within 12–20 s, 15 s without data): a blocked or
    // dead stream loads the page and stops there.
    // A viewer who is busy in the frame (a dub, an advert's skip button, its own play
    // button) gets at least this long after their click before the source is given up.
    const PLAYBACK_INTERACTION_GRACE_MS = 15000;
    // While the frame reports an advert playing or its film loading (PLAYER_START_PROGRESS),
    // at least this long is left, up to PLAYBACK_PROGRESS_CAP_MS after the start.
    const PLAYBACK_PROGRESS_GRACE_MS = 10000;
    const PLAYBACK_PROGRESS_CAP_MS = 120000;
    const PLAYBACK_HIDDEN_RECHECK_MS = 5000;
    // A frame that missed its load timeout (5 s) gets this much longer before the next
    // source takes over; a late load still reports ready and cancels the switch.
    const TIMEOUT_FALLBACK_GRACE_MS = 5000;
    // Why a frame that started says it stopped (PLAYER_PLAYBACK_FAILED).
    const FRAME_FAILURE_REASONS = new Set(['playback-stalled', 'media-error', 'source-emptied']);
    const text = (key, params, fallback) => {
        const value = global.PlayerLocale?.t?.(key, params || {}, fallback);
        return value && value !== key ? value : String(fallback).replace(/\{(\w+)\}/g, (match, name) => (params && name in params ? String(params[name]) : match));
    };
    const methods = {
        async initializeWatchEntry() {
            this.proPlayerEnabled = await global.ProPlayerPreferences?.isEnabled() === true;
            const before = global.document?.getElementById('minimizeVideoBtn');
            const host = before?.parentElement;
            if (host && global.PlayerDiagnosticsPanel) this.playerDiagnosticsPanel ||= new global.PlayerDiagnosticsPanel({
                host, before, playerHost: this.elements?.videoContainer, sourceName: id => this.parserRegistry?.get?.(id)?.name
            });
            const playerModal = global.document?.getElementById('videoPlayerModal');
            const playerStage = global.document?.getElementById('playerStage');
            if (playerModal && playerStage && this.elements?.videoContainer && global.PlayerAmbientLight && !this.playerAmbientLight) {
                this.playerAmbientLight = new global.PlayerAmbientLight({
                    modal: playerModal, stage: playerStage, container: this.elements.videoContainer
                });
                // The player menu on this page reads the light's state from here.
                global.movieAmbientLight = this.playerAmbientLight;
            }
            this.watchLocaleUnsubscribe?.();
            this.watchLocaleUnsubscribe = global.PlayerLocale?.subscribe(() => {
                this.syncWatchEntry();
                this.refreshSourceButtonStates?.();
                global.PlayerSourceLifecycle?.localize?.(this.elements?.videoContainer);
            });
            this.watchFlagUnsubscribe?.();
            this.watchFlagUnsubscribe = global.ProPlayerPreferences?.subscribe(enabled => {
                this.proPlayerEnabled = enabled;
                if (!enabled) this.watchSourceRun = null;
                this.populateSourceSelector();
            });
            if (!this.watchEntryPageCleanup) {
                this.watchEntryPageCleanup = () => {
                    this.watchFlagUnsubscribe?.();
                    this.watchLocaleUnsubscribe?.();
                    this.watchEntryController?.destroy();
                    this.watchEntryController = null;
                    this.watchSourceRun = null;
                    clearTimeout(this.playbackConfirmation?.timer);
                    this.playbackConfirmation = null;
                    if (this.playbackInteractionListener) global.removeEventListener('blur', this.playbackInteractionListener);
                    this.playbackInteractionListener = null;
                    this.playerMetricsDispose?.();
                    this.playerDiagnosticsPanel?.destroy();
                    this.playerDiagnosticsPanel = null;
                    this.playerAmbientLight?.destroy();
                    this.playerAmbientLight = null;
                    this.sourceRefreshCoordinator?.invalidate();
                };
                global.addEventListener('pagehide', this.watchEntryPageCleanup);
                global.addEventListener('pageshow', event => { if (event.persisted) void this.initializeWatchEntry().then(() => this.populateSourceSelector()); });
            }
        },
        syncWatchEntry() {
            const container = this.elements?.sourceButtonsContainer;
            if (!container) return;
            if (this.watchRoomController?.room) this.elements?.videoContainer?.querySelector('[data-action="try-other"]')?.remove();
            if (!this.proPlayerEnabled) {
                this.watchEntryController?.destroy();
                this.watchEntryController = null;
                return;
            }
            this.watchEntryController ||= new global.WatchEntryController({
                container,
                onWatch: async value => {
                    if (value && this.getWatchInnerValues().includes(value)) this.activeSourceValue = value;
                    await this.handleWatchClick({ keepSelection: true });
                },
                onTorrent: () => this.toggleTorrentPanel()
            });
            this.syncHeroDownloadButton?.();
            this.watchEntryController.sync(this.activeSourceValue, {
                torrentEligible: Boolean(this.mediaPlayerReady && (typeof this.isTorrentAvailable === 'function' ? this.isTorrentAvailable() : this.isTorrentMovie())),
                busy: Boolean(this.watchSearching),
                sourceLocked: Boolean(this.watchRoomController?.room && !['owner', 'controller'].includes(this.watchRoomController.role))
            });
        },
        getWatchInnerValues() {
            return [...(this.elements?.sourceButtonsContainer?.querySelectorAll('.source-btn') || [])]
                .map(button => button.dataset.value).filter(value => value && value !== 'mediaplayer:torrent');
        },
        /**
         * From the moment a title-only provider is chosen until its frame has been
         * moved to the viewer's episode, the frame's reports of another episode are its
         * own memory (Ex-FS reopens where this browser last stopped on its site), not
         * the viewer's choice. Without the hold such a report could arrive before the
         * frame is told anything and move the viewer to that episode.
         */
        holdNativeProviderReports(parserId, requestId) {
            if (this.broadcastEpisode || this.watchRoomController?.room) return false;
            const selection = this.playbackController?.getSelection?.();
            if (selection?.seasonNumber == null || selection?.episodeNumber == null) return false;
            if (this.playbackController?.getAdapter?.(parserId)?.getSelectionMode?.() !== 'NATIVE_BRIDGE') return false;
            this.nativeEpisodeSync = {
                requestId,
                seasonNumber: Number(selection.seasonNumber),
                episodeNumber: Number(selection.episodeNumber),
                // A frame that never mounts must not silence the next one for good.
                heldUntil: Date.now() + NATIVE_REPORT_HOLD_MS
            };
            return true;
        },
        /**
         * After a source change a title-only provider's frame has to be told which
         * episode the viewer is on. It usually opens on its first episode, but one that
         * remembers where this browser stopped opens there instead; either way the
         * header and the stream would disagree, or the frame's report would move the
         * viewer to its episode. The frame leaves an episode that is already open
         * alone, so asking for S1E1 does not restart it.
         */
        async syncNativeProviderEpisode(parserId, requestId, movieId) {
            if (this.broadcastEpisode || this.watchRoomController?.room) return false;
            const selection = this.playbackController?.getSelection?.();
            if (selection?.seasonNumber == null || selection?.episodeNumber == null) return false;
            const adapter = this.playbackController?.getAdapter?.(parserId);
            if (adapter?.getSelectionMode?.() !== 'NATIVE_BRIDGE') return false;
            const container = this.elements?.videoContainer;
            const frame = container?.querySelector?.('iframe[data-player-source-active="true"]') || container?.querySelector?.('iframe');
            if (!frame) {
                if (this.nativeEpisodeSync?.requestId === requestId) this.nativeEpisodeSync = null;
                return false;
            }
            // Where a frame usually opens by itself: one that cannot be moved there
            // plays what it opened and reports it, as before, instead of failing. An
            // Allplay frame does not: it opens on the series' last episode and never
            // reports it (its episode is only in its menus), so it would play that one
            // under S1E1's name.
            const opensThereUsually = Number(selection.seasonNumber) === 1 && Number(selection.episodeNumber) === 1
                && ['HERO_WATCH', 'PROVIDER_SWITCH'].includes(selection.source)
                && !global.AllplayFrames?.isFrameUrl?.(frame.src || frame.getAttribute?.('src'));

            const sync = { requestId, seasonNumber: Number(selection.seasonNumber), episodeNumber: Number(selection.episodeNumber) };
            this.nativeEpisodeSync = sync;
            adapter.activeContainer = container;
            let applied = false;
            if (adapter.supportsNativeBridgeSource?.(frame.src) !== false) {
                try { applied = await adapter.applySelection(selection, { waitForBridge: true }); }
                catch (error) { console.warn('[MovieDetails] Provider episode sync failed:', error); }
            }
            if (this.nativeEpisodeSync === sync) this.nativeEpisodeSync = null;
            if (applied === true) {
                this.startPlayerFrame?.(frame);
                return true;
            }
            if (opensThereUsually) {
                // Its report was held while it was being moved: ask for it again
                // (canonical picker mode re-reports), so the header follows what plays.
                if (this.isSourceSwitchRequestCurrent(requestId, movieId)) this.updatePlayerNavigationControls?.();
                return false;
            }

            // Only this attempt's own failure: the viewer may have moved on, or the
            // source may already have reported that it cannot play at all.
            const current = this.playbackController?.getSelection?.();
            if (!this.isSourceSwitchRequestCurrent(requestId, movieId)
                || Number(current?.seasonNumber) !== sync.seasonNumber
                || Number(current?.episodeNumber) !== sync.episodeNumber
                || !frame.isConnected
                || ['error', 'unavailable'].includes(container.dataset?.sourceState)) return false;
            // Better an honest error than another episode under this one's name.
            this.unmountActivePlayer?.();
            this.setPlayerSourceState('unavailable', {
                // The source plays, only not this episode: no automatic move to another source.
                reason: 'episode-unavailable',
                message: text('episode_unavailable', null, 'Источник не смог открыть эту серию.'),
                onRetry: () => this.changeVideoSource(`parser:${parserId}`)
            });
            return false;
        },
        /**
         * Opening a source or an episode is already the viewer's press, but a provider
         * frame's player fetches nothing until its video is told to play. A broadcast and
         * a watch room start the media by their own rules.
         */
        startPlayerFrame(iframe = this.elements?.videoContainer?.querySelector?.('iframe')) {
            if (!iframe || this.broadcastLock || this.broadcastEpisode || this.watchRoomController?.room) return;
            this.postToPlayerFrame(iframe, { type: 'PLAYER_START' });
            this.armPlaybackConfirmation(iframe);
        },
        /**
         * Frames with the extension's scripts (KinoGo, Ex-FS, Collaps, Alloha: `PARTIAL`)
         * say when their film really plays. Their load event proves nothing: a provider
         * that does not serve this viewer's country loads its page all the same.
         */
        isPlaybackConfirmable(providerId) {
            return Boolean(providerId)
                && this.playbackController?.getAdapter?.(providerId)?.getProgressConfidence?.() === 'PARTIAL';
        },
        /**
         * Armed when the frame loads (`restart: false`) and again by PLAYER_START, which
         * restarts the clock. The load matters: a provider that shows only a notice builds
         * no video, so its frame never sends PLAYER_READY and the page never sends a start.
         */
        armPlaybackConfirmation(iframe, { restart = true } = {}) {
            const requestId = this.sourceSwitchRequestId;
            const providerId = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            if (!this.proPlayerEnabled || !iframe || !this.isPlaybackConfirmable(providerId)
                || this.broadcastLock || this.broadcastEpisode || this.watchRoomController?.room) return false;
            const previous = this.playbackConfirmation;
            // Another episode in the same frame (arrows, the picker, the next episode) has
            // to start by itself: the first one's start proves nothing about it.
            const episodeKey = this.getPlaybackEpisodeKey();
            const sameRequest = previous?.requestId === requestId;
            const sameEpisode = sameRequest && previous.episodeKey === episodeKey;
            if (sameEpisode && (previous.confirmed || (!restart && previous.iframe === iframe))) return false;
            clearTimeout(previous?.timer);
            const limitMs = this.getPlaybackConfirmLimit(providerId);
            const watch = { requestId, providerId, iframe, episodeKey, episodeChange: sameRequest && !sameEpisode,
                confirmed: false, failed: false, interacted: sameEpisode && previous.interacted,
                timer: null, deadline: 0, armedAt: Date.now(), limitMs };
            this.playbackConfirmation = watch;
            this.schedulePlaybackConfirmation(watch, limitMs);
            this.installPlaybackInteractionWatch();
            return true;
        },
        /** `season:episode` of the selection; a film's is `:`. */
        getPlaybackEpisodeKey() {
            const selection = this.playbackController?.getSelection?.();
            return `${selection?.seasonNumber ?? ''}:${selection?.episodeNumber ?? ''}`;
        },
        /** The provider's own start limit from this viewer's report (loadWatchSourceHealth). */
        getPlaybackConfirmLimit(providerId) {
            return global.WatchSourcePolicy?.startLimitFor?.(providerId, this.watchStartLimits)
                ?? global.WatchSourcePolicy?.START_LIMIT_DEFAULT_MS ?? 15000;
        },
        /**
         * PLAYER_START_PROGRESS: the frame plays an advert or its film is still loading.
         * A long advert must not push away a source that works, so the limit moves on
         * while it lasts, within PLAYBACK_PROGRESS_CAP_MS of the start.
         */
        notePlaybackStartProgress() {
            const watch = this.playbackConfirmation;
            if (!watch || watch.confirmed || watch.failed || watch.requestId !== this.sourceSwitchRequestId) return false;
            const now = Date.now();
            const wanted = Math.min(watch.armedAt + PLAYBACK_PROGRESS_CAP_MS, now + PLAYBACK_PROGRESS_GRACE_MS);
            if (wanted <= watch.deadline) return false;
            this.schedulePlaybackConfirmation(watch, wanted - now);
            return true;
        },
        /**
         * PLAYER_PLAYBACK_FAILED: a frame whose film had started stopped for good (its
         * video failed, stalled for a while in plain view, or lost its stream). The next
         * source continues at the same moment; a source the viewer chose shows the card.
         */
        handleFramePlaybackFailure(data = {}) {
            const watch = this.playbackConfirmation;
            const requestId = this.sourceSwitchRequestId;
            const providerId = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            const container = this.elements?.videoContainer;
            if (!this.proPlayerEnabled || this.broadcastLock || this.broadcastEpisode || this.watchRoomController?.room
                || !this.isPlaybackConfirmable(providerId) || !container
                || watch?.requestId !== requestId || !watch.confirmed || watch.failureHandled
                || ['error', 'unavailable'].includes(container.dataset?.sourceState)) return false;
            // Once per start: the frame's next PLAYER_START (another episode) arms a new watch.
            // An episode the provider moved to by itself shares the confirmed watch.
            watch.failureHandled = true;
            const reason = FRAME_FAILURE_REASONS.has(data.reason) ? data.reason : 'playback-stalled';
            const position = Number(data.position);
            if (Number.isFinite(position) && position > 0 && position < 86400) {
                this.playbackController?.updateSelection?.({ initialTimestamp: Math.floor(position) });
            }
            console.warn('[MovieDetails] The source stopped playing', {
                providerId: global.PlayerDiagnostics?.safeSourceId?.(providerId) || 'unknown', reason
            });
            this.setPlayerSourceState('unavailable', {
                reason,
                message: text('source_stopped', null, 'Видео остановилось и не продолжается.'),
                onRetry: () => this.changeVideoSource(`parser:${providerId}`, { manualRetry: true })
            });
            return true;
        },
        schedulePlaybackConfirmation(watch, delayMs) {
            clearTimeout(watch.timer);
            watch.deadline = Date.now() + delayMs;
            watch.timer = setTimeout(() => this.expirePlaybackConfirmation(watch), delayMs);
        },
        /** Focus moving into the player frame is the viewer's click there. */
        installPlaybackInteractionWatch() {
            if (this.playbackInteractionListener || typeof global.addEventListener !== 'function') return;
            this.playbackInteractionListener = () => setTimeout(() => {
                const watch = this.playbackConfirmation;
                if (!watch || watch.confirmed || watch.failed || watch.interacted) return;
                if (global.document?.activeElement !== watch.iframe) return;
                watch.interacted = true;
                const remaining = watch.deadline - Date.now();
                if (remaining < PLAYBACK_INTERACTION_GRACE_MS) this.schedulePlaybackConfirmation(watch, PLAYBACK_INTERACTION_GRACE_MS);
            }, 0);
            global.addEventListener('blur', this.playbackInteractionListener);
        },
        expirePlaybackConfirmation(watch) {
            if (this.playbackConfirmation !== watch || watch.confirmed) return;
            const container = this.elements?.videoContainer;
            const frame = container?.querySelector?.('iframe[data-player-source-active="true"]');
            if (!this.isSourceSwitchRequestCurrent(watch.requestId) || frame !== watch.iframe || !frame?.isConnected
                || this.watchRoomController?.room || this.broadcastEpisode) {
                this.playbackConfirmation = null;
                return;
            }
            // Another check has already given the source up.
            if (['error', 'unavailable'].includes(container.dataset?.sourceState)) {
                this.playbackConfirmation = null;
                return;
            }
            // Chrome holds back a hidden page's media: the time does not count.
            if (global.document?.hidden) {
                this.schedulePlaybackConfirmation(watch, PLAYBACK_HIDDEN_RECHECK_MS);
                return;
            }
            watch.failed = true;
            console.warn('[MovieDetails] The source opened but its film never started', {
                providerId: global.PlayerDiagnostics?.safeSourceId?.(watch.providerId) || 'unknown',
                episodeChange: watch.episodeChange
            });
            // The run moves on with the same season and episode, from the selection's start.
            this.setPlayerSourceState('unavailable', {
                reason: 'no-playback',
                message: this.describeSourceNoPlayback(watch.providerId),
                onRetry: () => this.changeVideoSource(`parser:${watch.providerId}`, { manualRetry: true }),
                onResearch: () => this.forceResearchSources(`parser:${watch.providerId}`, watch.providerId)
            });
        },
        /**
         * The card for a source that opened but never sent its video: which source, and for a
         * series which episode, so the viewer sees that this source lacks it (a fresh episode
         * a balancer does not serve yet) and that another source may have it.
         */
        describeSourceNoPlayback(providerId) {
            const source = this.sourceLabel(`parser:${providerId}`);
            const selection = this.playbackController?.getSelection?.() || {};
            const season = Number(selection.seasonNumber);
            const episode = Number(selection.episodeNumber);
            if (Number.isInteger(episode) && episode > 0) {
                return text('episode_not_on_source', { source, season: Number.isInteger(season) && season > 0 ? season : 1, episode },
                    '«{source}» не отдаёт серию S{season}E{episode}: плеер открылся, а видео так и не пришло. На другом источнике она может быть.');
            }
            return text('title_not_on_source', { source },
                '«{source}» не отдаёт это видео: плеер открылся, а видео так и не пришло. Попробуйте другой источник.');
        },
        /** PLAYER_PLAYBACK_STARTED from the active frame: its film plays for this viewer. */
        confirmFramePlayback() {
            const requestId = this.sourceSwitchRequestId;
            const watch = this.playbackConfirmation;
            const providerId = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            if (watch?.requestId === requestId) {
                clearTimeout(watch.timer);
                watch.confirmed = true;
                // Given up too early (a long advert, a viewer who pressed play late): it plays.
                if (watch.failed && this.elements?.videoContainer?.dataset?.sourceState === 'unavailable') {
                    this.setPlayerSourceState('ready');
                }
            }
            this.observePlayerMetrics?.('confirmed', { requestId, parserId: providerId, reason: 'confirmed' });
        },
        /** Once per source request, so a player rebuilt later cannot undo a pause. */
        startReadyPlayerFrame(iframe) {
            if (this.playerStartRequestId === this.sourceSwitchRequestId) return;
            this.playerStartRequestId = this.sourceSwitchRequestId;
            this.startPlayerFrame(iframe);
        },
        /**
         * A native frame's own season list and the length of the season it loaded
         * (PROVIDER_EPISODE_LAYOUT). Its numbering can differ from the catalogue's:
         * Alloha has «Магическая битва» as 24/23/12 while the catalogue says 59 in one
         * season, so arrows and the picker follow the source that plays.
         */
        noteProviderEpisodeLayout(data) {
            const providerId = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            const movieId = String(this.selectedMovie?.kinopoiskId || '');
            const seasons = Array.isArray(data?.seasons)
                ? [...new Set(data.seasons.map(Number).filter(n => Number.isInteger(n) && n > 0 && n < 1000))].sort((a, b) => a - b)
                : [];
            const seasonNumber = Number(data?.seasonNumber);
            const episodeCount = Number(data?.episodeCount);
            if (!providerId || !movieId || !seasons.length || !seasons.includes(seasonNumber)
                || !Number.isInteger(episodeCount) || episodeCount < 1 || episodeCount > 5000) return false;
            if (this.playbackController?.getAdapter?.(providerId)?.getSelectionMode?.() !== 'NATIVE_BRIDGE') return false;
            const previous = this.providerEpisodeLayout;
            const sameSource = previous?.providerId === providerId && previous.movieId === movieId;
            this.providerEpisodeLayout = {
                providerId, movieId, seasons,
                episodeCounts: { ...(sameSource ? previous.episodeCounts : {}), [seasonNumber]: episodeCount }
            };
            return true;
        },
        /** The active native source's layout for this film, or null. */
        getActiveProviderEpisodeLayout() {
            const layout = this.providerEpisodeLayout;
            const providerId = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            if (!layout || layout.providerId !== providerId || layout.movieId !== String(this.selectedMovie?.kinopoiskId || '')) return null;
            return layout;
        },
        /**
         * The film's seasons as the active source numbers them: its own seasons, with
         * the lengths it has shown, else the catalogue's, else the picker's.
         */
        applyProviderEpisodeLayout(movie, { pickerSeasons = [] } = {}) {
            const layout = this.getActiveProviderEpisodeLayout();
            if (!layout || !movie) return movie;
            const catalogue = Array.isArray(movie.seasons) ? movie.seasons : [];
            const numberOf = season => Number(season?.season_number ?? season?.seasonNumber ?? season?.number);
            const countOf = season => Number(season?.episode_count ?? season?.episodeCount ?? season?.episodesCount ?? season?.episodes?.length ?? 0);
            const seasons = layout.seasons.map(number => {
                const known = catalogue.find(season => numberOf(season) === number);
                const picker = pickerSeasons.find(season => numberOf(season) === number);
                const count = layout.episodeCounts[number] ?? (countOf(picker) || countOf(known) || 0);
                // Catalogue episodes (titles, air dates) hold only where the lengths agree.
                const episodes = known?.episodes?.length === count ? known.episodes : undefined;
                // A season the source lists has at least its first episode, even before its length is known.
                return { number, episodeCount: count, providerListed: true, ...(episodes ? { episodes } : {}) };
            });
            // Specials stay the catalogue's own.
            const specials = catalogue.filter(season => numberOf(season) === 0);
            return { ...movie, seasons: [...specials, ...seasons] };
        },
        /** While a frame is being moved to an episode, its reports of another one are stale. */
        isStaleNativeProviderReport(seasonNumber, episodeNumber) {
            const sync = this.nativeEpisodeSync;
            if (!sync || sync.requestId !== this.sourceSwitchRequestId) return false;
            if (sync.heldUntil && Date.now() > sync.heldUntil) return false;
            return Number(seasonNumber) !== sync.seasonNumber || Number(episodeNumber) !== sync.episodeNumber;
        },
        getWatchRankOptions() {
            const movie = this.selectedMovie;
            return { anime: Boolean(global.MediaClassifier?.isAnime?.(movie)
                || /^anime/.test(movie?.type || '')
                || movie?.genres?.some(genre => /^(аниме|anime)$/i.test(typeof genre === 'string' ? genre : genre?.name || genre?.genre || ''))),
            film: this.isTorrentMovie(), health: this.watchSourceHealth || null, quality: this.getWatchSourceQuality() };
        },
        /** Heights each source really played for the selected title (SourceQualityMemory), or null. */
        getWatchSourceQuality() {
            const known = this.watchSourceQuality;
            return known && known.movieId === String(this.selectedMovie?.kinopoiskId || '') ? known.byProvider : null;
        },
        async loadWatchSourceQuality(movieId) {
            const byProvider = await global.SourceQualityMemory?.forMovie?.(String(movieId || '')).catch(() => null);
            this.watchSourceQuality = byProvider ? { movieId: String(movieId), byProvider: { ...byProvider } } : null;
            return this.watchSourceQuality;
        },
        /** A height the active source really played for the selected title; kept for this title's next choices. */
        noteSourceQuality(providerId, height) {
            const movieId = String(this.selectedMovie?.kinopoiskId || '');
            const memory = global.SourceQualityMemory;
            const value = memory?.normalizeHeight?.(height);
            if (!memory || !value || !movieId || typeof providerId !== 'string') return;
            void memory.record(movieId, providerId, value).then(kept => {
                if (!kept || String(this.selectedMovie?.kinopoiskId || '') !== movieId) return;
                const known = this.watchSourceQuality?.movieId === movieId ? this.watchSourceQuality.byProvider : {};
                this.watchSourceQuality = { movieId, byProvider: { ...known, [providerId]: kept } };
            }).catch(() => {});
        },
        async loadWatchSourceHealth() {
            try {
                const report = await global.PlayerMetrics?.report?.();
                this.watchSourceHealth = report ? global.WatchSourcePolicy.healthFromReport(report) : null;
                this.watchStartLimits = report ? global.WatchSourcePolicy.startLimitsFromReport?.(report) || null : null;
            } catch { this.watchSourceHealth = null; this.watchStartLimits = null; }
            return this.watchSourceHealth;
        },
        sourceLabel(value) {
            const button = [...(this.elements?.sourceButtonsContainer?.querySelectorAll('.source-btn') || [])]
                .find(candidate => candidate.dataset.value === value);
            // The button also holds its state («, воспроизводится»), which is not its name.
            const name = [...(button?.childNodes || [])]
                .filter(node => !node.classList?.contains('source-btn__state'))
                .map(node => node.textContent).join('');
            return name.replace(/\s+/g, ' ').split('—')[0].trim() || text('source', null, 'Источник');
        },
        notifySourceSwitch(fromValue, toValue, attemptNumber, total, reason = null) {
            if (typeof global.Utils?.showToast !== 'function') return;
            // A film that played and then stopped continues on the next source.
            const names = { from: this.sourceLabel(fromValue), to: this.sourceLabel(toValue), number: attemptNumber, total };
            const message = FRAME_FAILURE_REASONS.has(reason)
                ? text('source_switched', names, '«{from}» остановился. Продолжаем на «{to}» с того же места.')
                : this.lacksEpisode(fromValue)
                    ? text('source_next_episode', names, 'На «{from}» этой серии нет. Пробуем «{to}» ({number} из {total}).')
                    : text('source_next', names, '«{from}» не запустился. Пробуем «{to}» ({number} из {total}).');
            // Dead sources follow each other within seconds: only the newest notice stays.
            this.watchSwitchToast?.dismiss();
            this.watchSwitchToast = global.Utils.showToast(message, 'info', 4000);
        },
        async resolveWatchSource() {
            const movieId = this.selectedMovie?.kinopoiskId;
            const generation = this.sourceSwitchRequestId;
            const isCurrent = () => this.selectedMovie?.kinopoiskId === movieId && this.sourceSwitchRequestId === generation;
            const [preference, last] = await Promise.all([
                global.WatchSourcePolicy.read(movieId), this.getLastSource(movieId), this.loadWatchSourceHealth(),
                this.loadWatchSourceQuality(movieId)
            ]);
            if (!isCurrent()) return null;
            const room = this.watchRoomController?.room && this.watchRoomController.activeProviderHint;
            const choose = values => global.WatchSourcePolicy.select(values, {
                room: room ? `parser:${room}` : null, explicit: this.activeSourceValue,
                preference, last, ...this.getWatchRankOptions()
            });
            await this.waitForWatchSource(choose);
            if (!isCurrent()) return null;
            const chosen = choose(this.getWatchInnerValues());
            // A source that cannot say whether it plays starts only when nothing better was
            // found, and the viewer is told what it needs.
            if (chosen && chosen !== this.activeSourceValue && !room && !this.isReportingWatchSource(chosen)) this.showSilentSourceHint(chosen);
            return chosen;
        },
        /**
         * Sources whose start the page sees: frames with the extension's scripts
         * (`PARTIAL`) and the extension's own video (`RELIABLE`). Veoveo, Rutube, YouTube and
         * plain address sources load their page whether or not the film plays there.
         */
        isReportingWatchSource(value) {
            if (typeof value !== 'string' || !value.startsWith('parser:')) return false;
            // Without the controller's adapters nothing is known either way: as before.
            if (typeof this.playbackController?.getAdapter !== 'function') return true;
            const confidence = this.playbackController.getAdapter(value.slice(7))?.getProgressConfidence?.();
            return confidence === 'PARTIAL' || confidence === 'RELIABLE';
        },
        showSilentSourceHint(value) {
            if (typeof global.Utils?.showToast !== 'function') return;
            global.Utils.showToast(text('silent_source_hint', { source: this.sourceLabel(value) },
                '«{source}»: если видео не началось, нажмите ▶ в плеере источника.'), 'info', 6000);
        },
        /**
         * «Смотреть» pressed before the availability check has finished. It starts as soon
         * as the winner is known, which is when no source still being checked could outrank
         * the best one found. A slow source holds it back for a limited time only, and the
         * check itself is bounded, so this always ends.
         */
        async waitForWatchSource(choose) {
            const probe = this.probeSourceAvailability?.();
            if (!probe) return;
            let finished = false;
            void Promise.resolve(probe).then(() => { finished = true; });
            const isDecided = () => {
                const offered = this.getWatchInnerValues();
                // In the list's own order, so a source still being checked keeps its place.
                const contenders = [...(this.getParserSelectorIds?.() || [])].map(id => `parser:${id}`)
                    .filter(value => offered.includes(value) || !this.sourceAvailability?.has(value.slice(7)));
                return offered.includes(choose([...new Set([...contenders, ...offered])]));
            };
            const deadline = Date.now() + WATCH_SOURCE_WAIT_MS;
            // From the first source found, a better-ranked one gets only a short while more.
            let foundAt = 0;
            while (!finished && !isDecided()) {
                if (!foundAt && this.getWatchInnerValues().some(value => value.startsWith('parser:'))) foundAt = Date.now();
                if (Date.now() >= (foundAt ? Math.min(deadline, foundAt + WATCH_SOURCE_BETTER_WAIT_MS) : deadline)) break;
                // An answer wakes the wait at once and goes into the list; the timer keeps the deadlines.
                const isAnswered = await new Promise(resolve => {
                    this.onSourceAnswer = () => resolve(true);
                    setTimeout(resolve, WATCH_SOURCE_POLL_MS);
                });
                if (isAnswered) this.populateSourceSelector?.();
            }
            this.onSourceAnswer = null;
            // Past the limit only a found source may start: with none found yet the viewer
            // waits for the verdict.
            if (!finished && !this.getWatchInnerValues().some(value => value.startsWith('parser:'))) await probe;
            // The list is repainted with a delay: the answers of the last moment go into it now.
            if (finished) this.populateSourceSelector?.();
        },
        /**
         * Nothing found. Without a network (or with every search failed) that says nothing
         * about the title, so the viewer is told to check the connection; «Повторить»
         * searches every source again. There is no other source to try from here.
         */
        showNoWatchSource() {
            const container = this.elements?.videoContainer;
            if (!container || !global.PlayerSourceLifecycle) return;
            const special = this.playbackController?.getSelection?.()?.seasonNumber === 0;
            const offline = !special && this.isWatchNetworkDown();
            const series = !this.isTorrentMovie?.();
            const message = special
                ? text('no_special_source', null, 'Спецвыпусков в онлайн-источниках нет.')
                : offline
                ? text('sources_offline', null, 'Источники не ответили. Проверьте интернет и нажмите «Повторить».')
                : series
                    ? text('no_watch_source_series', null, 'Этого сериала нет ни в одном источнике.')
                    : text('no_watch_source', null, 'Этого фильма нет ни в одном источнике.');
            global.PlayerSourceLifecycle.setState(container, 'unavailable', {
                message, actions: this.getWatchTorrentAction(),
                ...(special ? {} : { onRetry: () => this.restartWatchSearch() })
            });
        },
        /** No network, or every source's search failed or timed out. */
        isWatchNetworkDown() {
            return global.navigator?.onLine === false || this.sourceProbeAllFailed === true;
        },
        getWatchTorrentAction() {
            const torrentOk = typeof this.isTorrentAvailable === 'function' ? this.isTorrentAvailable() : this.isTorrentMovie?.();
            if (!(this.mediaPlayerReady && torrentOk) || typeof this.toggleTorrentPanel !== 'function') return [];
            return [{ label: text('torrent', null, 'Торрент'), action: 'torrent', onClick: () => this.toggleTorrentPanel() }];
        },
        /**
         * Every source of the run failed. One summary instead of the last source's own
         * reason: sources that cannot report their start are offered by name, the
         * torrent where it plays, and a fresh search of every source.
         */
        showWatchRunExhausted(silent = []) {
            const container = this.elements?.videoContainer;
            this.watchRunSummaryRequestId = this.sourceSwitchRequestId;
            this.watchSwitchToast?.dismiss();
            if (!container || !global.PlayerSourceLifecycle) return;
            this.silenceDeadPlayerFrame?.();
            const offline = this.isWatchNetworkDown();
            const tried = [...(this.watchSourceRun?.attempted || [])];
            const lacking = tried.filter(value => this.lacksEpisode(value)).length;
            const message = offline
                ? text('no_source_started_offline', null, 'Ни один источник не запустился: нет подключения к интернету.')
                : !lacking ? text('no_source_started', null, 'Ни один источник не запустился.')
                    : lacking === tried.length
                        ? text('no_source_has_episode', null, 'Этой серии нет ни в одном проверенном источнике.')
                        : text('some_sources_lack_episode', null, 'Часть источников не запустилась, а на других этой серии нет.');
            const actions = silent.map(value => ({
                label: text('open_source', { source: this.sourceLabel(value) }, 'Открыть «{source}»'), action: 'open-source',
                onClick: () => {
                    this.showSilentSourceHint(value);
                    void this.changeVideoSource(value, { userInitiated: true });
                }
            }));
            global.PlayerSourceLifecycle.setState(container, 'unavailable', {
                message, actions: [...actions, ...this.getWatchTorrentAction()],
                ...(offline ? { onRetry: () => this.restartWatchSearch() } : { onResearch: () => this.restartWatchSearch() })
            });
        },
        /** «Повторить» / «Искать источники заново» on a final screen: every source is searched again. */
        async restartWatchSearch() {
            const movieId = String(this.selectedMovie?.kinopoiskId ?? '');
            if (!movieId) return false;
            this.watchFailedSources?.delete(movieId);
            this.watchMissingEpisodes = null;
            global.BaseParserService?.clearFailedEmbedHosts?.();
            this.parserRegistry?.getAll?.().forEach(parser => {
                parser.clearCache?.();
                parser.resetDemotedMirrors?.();
            });
            this.invalidateSourceCache?.(movieId);
            this.currentSources = [];
            this.sourceProbePromise = null;
            this.sourceProbeMovieId = null;
            this.sourceProbeDone = false;
            this.sourceProbeAllFailed = false;
            this.sourceAvailability = new Map();
            // The source that failed last is no choice of the viewer's.
            this.activeSourceValue = null;
            this.populateSourceSelector?.();
            return this.handleWatchClick({ keepSelection: true });
        },
        /** What is known of a failed source for the diagnostics; with no address given, its frame's. */
        sourceFailureFacts(failure = {}) {
            const url = failure.url || this.elements?.videoContainer?.querySelector?.('iframe')?.src;
            return global.PlayerDiagnostics?.failureFacts?.({ ...failure, url }) || {};
        },
        observePlayerMetrics(state, { requestId, parserId = null, reason = state, facts = {} } = {}) {
            const attempt = this.playerMetricsAttempt;
            if (!attempt || attempt.requestId !== requestId || !this.isSourceSwitchRequestCurrent(requestId)) return;
            const providerId = parserId || attempt.providerId;
            const video = this.elements?.videoContainer?.querySelector('video');
            if (video && !attempt.attached) {
                attempt.attached = true;
                const selection = this.playbackController?.getSelection?.();
                const identity = current => current ? `${current.kinopoiskId}:${current.seasonNumber ?? ''}:${current.episodeNumber ?? ''}` : '';
                const captured = identity(selection);
                const isCurrent = () => this.isSourceSwitchRequestCurrent(requestId)
                    && captured === identity(this.playbackController?.getSelection?.());
                this.playerMetricsDispose = global.PlayerMetrics?.attach?.(video, {
                    providerId, startAt: attempt.startAt, isCurrent
                });
                // An extension-owned video (Seasonvar, AnimeGo): its settled height.
                this.sourceQualityDispose?.();
                this.sourceQualityDispose = global.SourceQualityMemory?.watchVideo?.(video,
                    height => this.noteSourceQuality(providerId, height), { isCurrent }) || null;
            }
            if (state === 'ready' && attempt.awaitPlayback && !attempt.complete) {
                this.armPlaybackConfirmation(this.elements?.videoContainer?.querySelector?.('iframe[data-player-source-active="true"]'),
                    { restart: false });
            }
            if (!['ready', 'confirmed', 'error', 'unavailable'].includes(state) || attempt.complete) return;
            // A frame that only loaded, or only loaded slowly, has not shown that its film
            // plays here: PLAYER_PLAYBACK_STARTED or the no-playback check decides.
            if (attempt.awaitPlayback && (state === 'ready' || reason === 'timeout')) return;
            attempt.complete = true;
            const started = ['ready', 'confirmed'].includes(state);
            if (started) this.rememberStartedWatchSource(attempt);
            void global.PlayerMetrics?.record(started ? 'resolveOk' : 'resolveFail', { ...facts, providerId, reason });
            // A frame's start is timed from the source request to its own report, so it is
            // approximate; it still sets this provider's start limit (getPlaybackConfirmLimit).
            const now = globalThis.performance?.now?.() ?? Date.now();
            if (!video) void global.PlayerMetrics?.record('ttff', state === 'confirmed' && Number.isFinite(attempt.startAt)
                ? { providerId, durationMs: Math.max(0, now - attempt.startAt), approximate: true } : { providerId });
        },
        /**
         * The remembered source (lastSource, WatchSourcePolicy's last) is one that really
         * started here: an attempt that failed or was left half-way is never the next start.
         */
        rememberStartedWatchSource(attempt) {
            const movieId = String(this.selectedMovie?.kinopoiskId ?? '');
            if (!attempt?.value || !movieId || attempt.movieId !== movieId) return;
            this.watchFailedSources?.get(movieId)?.delete(attempt.value);
            void this.saveLastSource?.(movieId, attempt.value);
        },
        async refreshExpiredWatchSource({ parserId, movieId, requestId, status, resource }) {
            const selection = this.playbackController?.getSelection?.();
            const generation = this.sourceRefreshGeneration;
            const owned = { requestId };
            const captured = selection && { kinopoiskId: String(selection.kinopoiskId),
                season: selection.seasonNumber ?? null, episode: selection.episodeNumber ?? null };
            const matches = current => current && captured && String(current.kinopoiskId) === captured.kinopoiskId
                && (current.seasonNumber ?? null) === captured.season && (current.episodeNumber ?? null) === captured.episode;
            const isCurrent = () => generation === this.sourceRefreshGeneration
                && !this.watchRoomController?.room
                && this.isSourceSwitchRequestCurrent(owned.requestId, movieId)
                && matches(this.playbackController?.getSelection?.());
            if (!selection || !isCurrent() || this.watchRoomController?.room || !global.SourceRefreshCoordinator) return false;
            this.sourceRefreshCoordinator ||= new global.SourceRefreshCoordinator();
            const result = await this.sourceRefreshCoordinator.run({
                identity: { titleId: String(movieId), providerId: parserId,
                    season: captured.season, episode: captured.episode, requestId, attemptId: generation ?? requestId },
                status, resource, isCurrent, manual: this.manualRefreshRequestId === requestId,
                refresh: async ({ isCurrent: tokenCurrent }) => {
                    if (!tokenCurrent()) return false;
                    const pending = this.forceResearchSources(`parser:${parserId}`, parserId);
                    owned.requestId = this.sourceSwitchRequestId;
                    return pending;
                }
            });
            return result.recovered;
        },
        async handleWatchSourceFailure(value, requestId, reason = 'error', facts = {}) {
            const run = this.watchSourceRun;
            const movieId = String(this.selectedMovie?.kinopoiskId ?? '');
            // A timeout may just be a slow source: give it a grace period, then move
            // on only if it still never came up.
            if (reason === 'timeout') {
                this.scheduleTimeoutFallback?.(value, requestId);
                return false;
            }
            const current = this.isSourceSwitchRequestCurrent(requestId) && this.activeSourceValue === value;
            // What failed for this title in this page session: «Попробовать другой
            // источник» does not try it again.
            if (current && reason !== 'explicit-alternative' && !this.watchRoomController?.room) this.noteWatchSourceFailed(movieId, value);
            if (!this.proPlayerEnabled || !run || run.manual
                || this.watchRoomController?.room || run.movieId !== movieId
                || !current || run.failed.has(requestId)) return false;
            // A source that fails while the run is still switching to it (a renderer that
            // reports while it mounts) is handled once the switch has settled.
            if (run.switching) {
                run.pendingFailure = { value, requestId, reason, facts };
                return false;
            }
            run.switching = true;
            let failed = { value, requestId, reason, facts };
            try {
                for (;;) {
                    run.failed.add(failed.requestId);
                    run.attempted.add(failed.value);
                    if (this.watchSourceRun !== run || run.manual || this.watchRoomController?.room
                        || !this.isSourceSwitchRequestCurrent(failed.requestId)) return false;
                    const ordered = global.WatchSourcePolicy.rank(this.getWatchInnerValues(), this.getWatchRankOptions());
                    const remaining = ordered.filter(candidate => !run.attempted.has(candidate));
                    // Only a source that reports its start is switched to by itself: one that
                    // cannot (Veoveo, Rutube, YouTube) would end the run on a silent frame.
                    const next = remaining.find(candidate => this.isReportingWatchSource(candidate));
                    if (!next) {
                        this.showWatchRunExhausted(remaining);
                        return false;
                    }
                    this.notifySourceSwitch(failed.value, next, run.attempted.size + 1, ordered.length, failed.reason);
                    if (!this.lacksEpisode(failed.value)) void global.PlayerMetrics?.record('fallback',
                        { ...failed.facts, providerId: global.PlayerDiagnostics?.safeSourceId(failed.value) || 'unknown', reason: failed.reason });
                    this.showWatchSourceSwitching(next);
                    run.pendingFailure = null;
                    const changed = await this.changeVideoSource(next);
                    const pending = run.pendingFailure;
                    run.pendingFailure = null;
                    if (pending && this.isSourceSwitchRequestCurrent(pending.requestId) && !run.failed.has(pending.requestId)) {
                        failed = pending;
                        continue;
                    }
                    if (changed) return true;
                    // It did not mount (nothing found, a load error, no such episode): the next
                    // one, if the run is still the viewer's.
                    failed = { value: next, requestId: run.requestId, reason: 'unavailable' };
                }
            } finally {
                run.switching = false;
                run.pendingFailure = null;
            }
        },
        /** Next source an automatic switch would take, or null (a manual pick, a room, nothing left). */
        peekNextWatchSource(currentValue) {
            const run = this.watchSourceRun;
            if (!this.proPlayerEnabled || !run || run.manual || this.watchRoomController?.room
                || run.movieId !== String(this.selectedMovie?.kinopoiskId ?? '')) return null;
            const ordered = global.WatchSourcePolicy.rank(this.getWatchInnerValues(), this.getWatchRankOptions());
            return ordered.find(candidate => candidate !== currentValue && !run.attempted.has(candidate)
                && this.isReportingWatchSource(candidate)) || null;
        },
        /** The switch is under way: no error card with buttons, only where it goes. */
        showWatchSourceSwitching(next) {
            const container = this.elements?.videoContainer;
            if (!container || !global.PlayerSourceLifecycle) return;
            global.PlayerSourceLifecycle.setState(container, 'loading', {
                message: text('trying_source', { source: this.sourceLabel(next) }, 'Пробуем «{source}»…')
            });
        },
        noteWatchSourceFailed(movieId, value) {
            if (!movieId || typeof value !== 'string' || !value) return;
            this.watchFailedSources ||= new Map();
            if (!this.watchFailedSources.has(movieId)) this.watchFailedSources.set(movieId, new Set());
            this.watchFailedSources.get(movieId).add(value);
        },
        /**
         * Sources that play the title, only not the chosen episode, in this page session: no
         * failure of theirs, but a run says so and «Попробовать другой источник» passes them by.
         */
        noteEpisodeMissing(value) {
            (this.watchMissingEpisodes ||= new Set()).add(this.episodeAt(value));
        },
        lacksEpisode(value) {
            return Boolean(this.watchMissingEpisodes?.has(this.episodeAt(value)));
        },
        episodeAt(value) {
            const selection = this.playbackController?.getSelection?.();
            return [value, selection?.kinopoiskId, selection?.seasonNumber, selection?.episodeNumber].join();
        },
        scheduleTimeoutFallback(value, requestId) {
            clearTimeout(this.watchTimeoutFallbackTimer);
            const next = this.peekNextWatchSource(value);
            const container = this.elements?.videoContainer;
            // The switch is already decided: say so instead of an error with three buttons.
            // The state stays «unavailable», so a late load still clears it.
            if (next && container && container.dataset?.sourceState === 'unavailable' && global.PlayerSourceLifecycle) {
                global.PlayerSourceLifecycle.setState(container, 'unavailable', {
                    busy: true,
                    message: text('source_not_responding', { source: this.sourceLabel(next) }, 'Источник не отвечает. Пробуем «{source}»…')
                });
            }
            this.watchTimeoutFallbackTimer = setTimeout(() => {
                const current = this.elements?.videoContainer;
                // Came up in the meantime, or the user/another request moved on.
                if (!current || current.dataset?.sourceState !== 'unavailable') return;
                if (!this.isSourceSwitchRequestCurrent?.(requestId) || this.activeSourceValue !== value) return;
                // A frame that never loaded is a failed start for its health too.
                const facts = this.sourceFailureFacts();
                this.observePlayerMetrics?.('unavailable', { requestId, reason: 'stalled', facts });
                void this.handleWatchSourceFailure(value, requestId, 'stalled', facts);
            }, TIMEOUT_FALLBACK_GRACE_MS);
        },
        /** A new run without the sources that already failed, or lack the episode, in this page session. */
        tryOtherWatchSource() {
            if (!this.proPlayerEnabled || this.watchRoomController?.room) return;
            const movieId = String(this.selectedMovie?.kinopoiskId ?? '');
            const run = global.WatchSourcePolicy.createRun(movieId);
            for (const failed of this.watchFailedSources?.get(movieId) || []) run.attempted.add(failed);
            for (const value of this.getWatchInnerValues()) if (this.lacksEpisode(value)) run.attempted.add(value);
            this.watchSourceRun = run;
            void this.handleWatchSourceFailure(this.activeSourceValue, this.sourceSwitchRequestId, 'explicit-alternative');
        }
    };
    global.installMovieDetailsWatchEntry = Manager => {
        const watch = Manager.prototype.handleWatchClick;
        Object.assign(Manager.prototype, methods);
        Manager.prototype.handleWatchClick = async function(...args) {
            if (!this.proPlayerEnabled) return watch.apply(this, args);
            if (this.watchActivationPending) return false;
            const press = this.watchActivationPending = {};
            try { return await watch.apply(this, args); }
            finally {
                // A press whose window was closed (closeVideoModal) leaves the state to the next one.
                if (this.watchActivationPending === press || !this.watchActivationPending) {
                    this.watchActivationPending = false;
                    this.watchSearching = false;
                    this.syncWatchEntry();
                }
            }
        };
    };
    global.MovieDetailsWatchEntryMethods = methods;
})(typeof window !== 'undefined' ? window : globalThis);
