(function(global) {
    'use strict';
    const WATCH_SOURCE_WAIT_MS = 10000;
    const WATCH_SOURCE_POLL_MS = 120;
    // How long a newly chosen title-only frame's own episode reports wait for it to
    // be moved to the viewer's episode (holdNativeProviderReports).
    const NATIVE_REPORT_HOLD_MS = 20000;
    // How long a provider frame told to play may take before its film has to run
    // (PLAYER_PLAYBACK_STARTED): a blocked or dead stream loads the page and stops there.
    const PLAYBACK_CONFIRM_MS = 30000;
    // A viewer who is busy in the frame (a dub, an advert's skip button, its own play
    // button) gets at least this long after their click before the source is given up.
    const PLAYBACK_INTERACTION_GRACE_MS = 25000;
    const PLAYBACK_HIDDEN_RECHECK_MS = 5000;
    const methods = {
        async initializeWatchEntry() {
            this.proPlayerEnabled = await global.ProPlayerPreferences?.isEnabled() === true;
            const before = global.document?.getElementById('minimizeVideoBtn');
            const host = before?.parentElement;
            if (host && global.PlayerDiagnosticsPanel) this.playerDiagnosticsPanel ||= new global.PlayerDiagnosticsPanel({
                host, before, playerHost: this.elements?.videoContainer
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
                    await this.handleWatchClick();
                },
                onTorrent: () => this.toggleTorrentPanel()
            });
            this.watchEntryController.sync(this.activeSourceValue, {
                torrentEligible: Boolean(this.mediaPlayerReady && this.isTorrentMovie()), busy: Boolean(this.watchSearching),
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
                message: global.PlayerLocale?.t?.('episode_unavailable', {}, 'Источник не смог открыть эту серию.') || 'Источник не смог открыть эту серию.',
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
            if (previous?.requestId === requestId && (previous.confirmed || (!restart && previous.iframe === iframe))) return false;
            clearTimeout(previous?.timer);
            const watch = { requestId, providerId, iframe, confirmed: false, failed: false,
                interacted: previous?.requestId === requestId && previous.interacted, timer: null, deadline: 0 };
            this.playbackConfirmation = watch;
            this.schedulePlaybackConfirmation(watch, PLAYBACK_CONFIRM_MS);
            this.installPlaybackInteractionWatch();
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
                providerId: global.PlayerDiagnostics?.safeSourceId?.(watch.providerId) || 'unknown'
            });
            const fallback = 'Источник открылся, но видео так и не запустилось.';
            this.setPlayerSourceState('unavailable', {
                reason: 'no-playback',
                message: global.PlayerLocale?.t?.('source_no_playback', {}, fallback) || fallback,
                onRetry: () => this.changeVideoSource(`parser:${watch.providerId}`, { manualRetry: true }),
                onResearch: () => this.forceResearchSources(`parser:${watch.providerId}`, watch.providerId)
            });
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
            film: this.isTorrentMovie(), health: this.watchSourceHealth || null };
        },
        async loadWatchSourceHealth() {
            try {
                const report = await global.PlayerMetrics?.report?.();
                this.watchSourceHealth = report ? global.WatchSourcePolicy.healthFromReport(report) : null;
            } catch { this.watchSourceHealth = null; }
            return this.watchSourceHealth;
        },
        sourceLabel(value) {
            const button = [...(this.elements?.sourceButtonsContainer?.querySelectorAll('.source-btn') || [])]
                .find(candidate => candidate.dataset.value === value);
            // The button also holds its state («, воспроизводится»), which is not its name.
            const name = [...(button?.childNodes || [])]
                .filter(node => !node.classList?.contains('source-btn__state'))
                .map(node => node.textContent).join('');
            const text = name.replace(/\s+/g, ' ').split('—')[0].trim();
            return text || 'источник';
        },
        notifySourceSwitch(fromValue, toValue, attemptNumber, total) {
            if (typeof global.Utils?.showToast !== 'function') return;
            const message = `«${this.sourceLabel(fromValue)}» не запустился — пробуем «${this.sourceLabel(toValue)}» (${attemptNumber} из ${total})`;
            global.Utils.showToast(message, 'info', 4000);
        },
        async resolveWatchSource() {
            const movieId = this.selectedMovie?.kinopoiskId;
            const generation = this.sourceSwitchRequestId;
            const isCurrent = () => this.selectedMovie?.kinopoiskId === movieId && this.sourceSwitchRequestId === generation;
            const [preference, last] = await Promise.all([
                global.WatchSourcePolicy.read(movieId), this.getLastSource(movieId), this.loadWatchSourceHealth()
            ]);
            if (!isCurrent()) return null;
            const room = this.watchRoomController?.room && this.watchRoomController.activeProviderHint;
            const choose = values => global.WatchSourcePolicy.select(values, {
                room: room ? `parser:${room}` : null, explicit: this.activeSourceValue,
                preference, last, ...this.getWatchRankOptions()
            });
            await this.waitForWatchSource(choose);
            return isCurrent() ? choose(this.getWatchInnerValues()) : null;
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
            while (!finished && !isDecided() && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, WATCH_SOURCE_POLL_MS));
            }
            // Past the limit only a found source may start: with none found yet the viewer
            // waits for the verdict.
            if (!finished && !this.getWatchInnerValues().some(value => value.startsWith('parser:'))) await probe;
            // Answers of the last moment reach the list on its next repaint.
            if (finished) await new Promise(resolve => setTimeout(resolve, WATCH_SOURCE_POLL_MS));
        },
        showNoWatchSource() {
            this.setPlayerSourceState('unavailable', {
                message: global.PlayerLocale?.t?.('no_watch_source', {}, 'Этого фильма нет ни в одном источнике.') || 'Этого фильма нет ни в одном источнике.',
                onRetry: () => this.handleWatchClick()
            });
        },
        getPlayerCapabilitySnapshot() {
            const providerId = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            return global.ProviderCapabilities?.describe({ providerId,
                adapter: this.playbackController?.getAdapter?.(providerId), parser: this.parserRegistry?.get?.(providerId),
                selection: this.playbackController?.getSelection?.(), readiness: this.elements?.videoContainer?.dataset?.sourceState
            });
        },
        observePlayerMetrics(state, { requestId, parserId = null, reason = state } = {}) {
            const attempt = this.playerMetricsAttempt;
            if (!global.PlayerMetrics || !attempt || attempt.requestId !== requestId || !this.isSourceSwitchRequestCurrent(requestId)) return;
            const providerId = parserId || attempt.providerId;
            const video = this.elements?.videoContainer?.querySelector('video');
            if (video && !attempt.attached) {
                attempt.attached = true;
                const selection = this.playbackController?.getSelection?.();
                const identity = current => current ? `${current.kinopoiskId}:${current.seasonNumber ?? ''}:${current.episodeNumber ?? ''}` : '';
                const captured = identity(selection);
                this.playerMetricsDispose = global.PlayerMetrics.attach(video, {
                    providerId, startAt: attempt.startAt, isCurrent: () => this.isSourceSwitchRequestCurrent(requestId)
                        && captured === identity(this.playbackController?.getSelection?.())
                });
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
            void global.PlayerMetrics.record(['ready', 'confirmed'].includes(state) ? 'resolveOk' : 'resolveFail', { providerId, reason });
            if (!video) void global.PlayerMetrics.record('ttff', { providerId });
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
                    const runtime = this.playbackController?.getRuntimeState?.();
                    if (runtime?.progressConfidence === 'RELIABLE' && matches(runtime.mediaIdentity) && Number.isFinite(runtime.currentTime)) {
                        this.playbackController.updateSelection({ initialTimestamp: runtime.currentTime });
                    }
                    const pending = this.forceResearchSources(`parser:${parserId}`, parserId);
                    owned.requestId = this.sourceSwitchRequestId;
                    return pending;
                }
            });
            return result.recovered;
        },
        async handleWatchSourceFailure(value, requestId, reason = 'error') {
            const run = this.watchSourceRun;
            // A timeout may just be a slow source: give it a grace period, then move
            // on only if it still never came up.
            if (reason === 'timeout') {
                this.scheduleTimeoutFallback?.(value, requestId);
                return false;
            }
            if (!this.proPlayerEnabled || !run || run.switching || run.manual
                || this.watchRoomController?.room || run.movieId !== String(this.selectedMovie?.kinopoiskId)
                || !this.isSourceSwitchRequestCurrent(requestId) || this.activeSourceValue !== value
                || run.failed.has(requestId)) return false;
            run.failed.add(requestId);
            run.attempted.add(value);
            run.switching = true;
            try {
                let expectedRequest = requestId;
                while (this.watchSourceRun === run && !run.manual && !this.watchRoomController?.room
                    && this.isSourceSwitchRequestCurrent(expectedRequest)) {
                    const ordered = global.WatchSourcePolicy.rank(this.getWatchInnerValues(), this.getWatchRankOptions());
                    const next = ordered.find(candidate => !run.attempted.has(candidate));
                    if (!next) {
                        if (typeof global.Utils?.showToast === 'function' && ordered.length > 1) {
                            global.Utils.showToast('Ни один источник не запустился. Попробуйте «Торрент» или зайдите позже.', 'warning', 6000);
                        }
                        return false;
                    }
                    this.notifySourceSwitch(value, next, run.attempted.size + 1, ordered.length);
                    void global.PlayerMetrics?.record('fallback', { providerId: global.PlayerDiagnostics?.safeSourceId(value) || 'unknown', reason });
                    const selection = this.playbackController?.getSelection?.();
                    const runtime = this.playbackController?.getRuntimeState?.();
                    const identity = runtime?.mediaIdentity;
                    if (runtime?.progressConfidence === 'RELIABLE' && identity && selection
                        && String(identity.kinopoiskId) === String(selection.kinopoiskId)
                        && identity.seasonNumber === selection.seasonNumber && identity.episodeNumber === selection.episodeNumber
                        && Number.isFinite(runtime.currentTime) && runtime.currentTime > 0) {
                        this.playbackController.updateSelection({ initialTimestamp: runtime.currentTime });
                    }
                    const changed = await this.changeVideoSource(next);
                    expectedRequest = run.requestId;
                    if (changed) return true;
                }
                return false;
            } finally { run.switching = false; }
        },
        scheduleTimeoutFallback(value, requestId) {
            const GRACE_MS = 12000;
            clearTimeout(this.watchTimeoutFallbackTimer);
            this.watchTimeoutFallbackTimer = setTimeout(() => {
                const container = this.elements?.videoContainer;
                // Came up in the meantime, or the user/another request moved on.
                if (!container || container.dataset?.sourceState !== 'unavailable') return;
                if (!this.isSourceSwitchRequestCurrent?.(requestId) || this.activeSourceValue !== value) return;
                void this.handleWatchSourceFailure(value, requestId, 'stalled');
            }, GRACE_MS);
        },
        tryOtherWatchSource() {
            if (!this.proPlayerEnabled || this.watchRoomController?.room) return;
            const run = global.WatchSourcePolicy.createRun(this.selectedMovie?.kinopoiskId);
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
            this.watchActivationPending = true;
            try { return await watch.apply(this, args); }
            finally {
                this.watchActivationPending = false;
                this.watchSearching = false;
                this.syncWatchEntry();
            }
        };
    };
    global.MovieDetailsWatchEntryMethods = methods;
})(typeof window !== 'undefined' ? window : globalThis);
