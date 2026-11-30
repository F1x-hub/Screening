import { i18n } from '../../shared/i18n/I18n.js';
import { getRatingTheme } from '../../shared/config/franchiseRatingThemes.js';
import { getRatingIconMarkup } from '../../shared/components/RatingIcons.js';
import { CustomDatePicker, CustomTimePicker } from '../../shared/components/CustomDateTimePicker.js';
import { playAnnounceStamp, blobToStampImage, announceStampLayer } from './announce-stamp/AnnounceStampScene.js';
import { runAnnounce } from './announce-stamp/announceFlow.js';

function createAppError(code, options = {}) {
    const ErrorCtor = globalThis.AppError;
    if (typeof ErrorCtor === 'function') return new ErrorCtor(code, options);
    const fallback = new Error(options.message || code);
    Object.assign(fallback, {
        name: 'AppError',
        code,
        category: options.category || 'unknown',
        retryable: options.retryable !== false,
        params: { ...(options.params || {}) },
        context: { ...(options.context || {}) },
        userMessage: options.userMessage || null,
        cause: options.cause || null
    });
    return fallback;
}

// Services, configs, and parsers are loaded as deferred scripts in movie-details.html (classic global contract)
// AniskipService.js and SpotifyService.js are lazy-loaded via LazyLoader when needed

/**
 * MovieDetailsManager - Controller for the movie details page
 * Handles movie details display, rating, and video playback
 * Migrated from SearchManager in search.js
 */
class MovieDetailsManager {
    // Mirrors the shortcuts content-scripts/player-cleaner.js handles in the frame.
    static PLAYER_SHORTCUT_KEYS = new Set([' ', 'k', 'j', 'l', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'f', 'm', 'c', '<', '>', '?']);

    constructor() {
        this.elements = this.initializeElements();
        this.selectedMovie = null;
        // Page generation is the lifecycle authority for asynchronous page enrichment.
        // It advances only when the page starts representing a different movie (or is
        // invalidated on unload). Same-movie renders, such as a locale refresh, keep
        // their generation so in-flight work may safely complete into the replacement DOM.
        this.pageGeneration = 0;
        this.activePageContext = null;
        this.currentUser = null;
        this.commentReactionSummaries = new Map();
        this.commentUserReactions = new Map();
        this.commentReactionPending = new Set();
        this.latestRatingsSnapshot = null;
        this.latestRatingsSnapshotMovieId = null;
        this.latestRatingsSnapshotUser = null;
        this.authVerified = false;
        this.authDecision = 'unresolved';
        this.speculativeMovie = null;
        this.speculativeCacheResolved = false;
        this.postRenderEnrichmentMovieId = null;
        this.renderEnrichmentSnapshot = null;
        // Provider ratings other pages already found, read once at page start.
        this.cardRatingsSnapshot = null;
        this.currentPersonalRating = null;
        this.currentSeriesEpisodeRatings = {
            exists: false,
            episodes: {},
        };
        this.episodeRatingsPermissionDeniedMovieId = null;
        this.episodeRatingUiVersion = 0;
        this.isEpisodeRatingMutationPending = false;
        this.activeReviewReaderRating = null;
        this.parserRegistry = window.parserRegistry || new ParserRegistry();
        this.progressService = new ProgressService();
        this.episodeHistoryService = typeof EpisodeHistoryService !== 'undefined' ? new EpisodeHistoryService() : null;
        this.currentEpisodeHistory = {};
        this.availableCollections = [];

        // Admin status — default false; will be overridden by cached value immediately
        // and then confirmed (and re-cached) once Firebase auth resolves.
        this.isAdmin = false;
        
        // UI State Manager
        this.page = Utils.createPageStateManager({
            loader: document.getElementById('loadingState'),
            errorScreen: document.getElementById('errorState'),
            errorMessage: document.getElementById('errorMessage'),
            contentContainer: document.getElementById('movieDetailsContainer'),
            onRetry: () => this.handleLoadRetry(),
            onBack: () => this.goBackToSearch()
        });
        
        // Video player state
        this.isPlaying = false;
        this.currentVideoUrl = '';
        this.currentSources = [];
        this.currentHls = null;
        this.hlsPlaybackState = '';
        this.mediaPlayerService = typeof MediaPlayerService !== 'undefined' ? new MediaPlayerService() : null;
        this.mediaPlayerReady = false;
        this.mediaPlayerSetupState = { enabled: false, status: 'disabled', installPath: '' };
        this.mediaPlayerReadinessRequestId = 0;
        this.torrentSources = [];
        this.torrentRequestId = 0;
        this.torrentSearchJobId = null;
        this.torrentSearchTmdbId = null;
        this.torrentPlaybackSession = null;
        this.latestTorrentPlaybackProgress = { state: 'starting' };
        this.torrentProgressTimer = null;
        this.torrentPlaybackVideo = null;
        this.torrentPlaybackVideoCleanup = null;
        this.torrentPlaybackStartTimer = null;
        this.torrentPlaybackAvailableDurationSeconds = null;
        this.torrentHasPlaybackSnapshot = false;
        this.torrentActiveContext = null;
        this.torrentPanelTab = 'sources';
        this.torrentDownloads = [];
        this.torrentDownloadTimer = null;
        this.torrentDownloadRequestActive = false;
        this.torrentDownloadRequestToken = 0;
        this.torrentDownloadAbortController = null;
        this.torrentDownloadMonitorToken = 0;
        this.torrentDownloadPollDelayMs = 2500;
        this.torrentServiceHealth = 'unknown';
        this.torrentProgressRequestActive = false;
        this.torrentProgressAbortController = null;
        this.torrentProgressMonitorToken = 0;
        this.torrentProgressPollDelayMs = 2500;
        this.torrentQualityFilter = 'all';
        this.torrentLanguageFilter = 'all';
        this.torrentSort = 'recommended';
        this.torrentSearchState = { status: 'idle', found: 0 };
        this.currentEpisodes = []; // Track episodes separately from sources/providers
        this.videoModalMovie = null;
        this.youtubeTitleCache = new Map();
        this.messageListenerSetup = false;
        this.playerEpisodeNavigationPending = false;
        // Single source of truth for parser players. Every entry belongs to one movieId;
        // switching movies disposes the whole registry before new entries are created.
        this.playerRegistry = {};  // { [parserId]: { movieId, container, video, initialized, ready, sources, renderOptions } }
        this.activePlayerId = null; // parserId currently mounted in the modal
        // Provider errors must not silently replace a canonical parser mount
        // with a raw iframe. Keep the failure state local to the current
        // provider request so navigation controls cannot dispatch into a dead
        // or foreign iframe.
        this.unavailableProviderIds = new Set();
        this.preloadTimeout = null;
        this.sourceSwitchRequestId = 0;
        this.sourceLifecycleWatcher = null;
        this.watchRoomStatusTimer = null;
        this.rutubeWatchRoomBridge = typeof RutubeWatchRoomBridge !== 'undefined'
            ? new RutubeWatchRoomBridge({
                getIframe: () => this.elements.videoContainer?.querySelector?.('iframe[data-player-source-active="true"]')
                    || this.elements.videoContainer?.querySelector?.('iframe'),
            })
            : null;
        this.watchRoomController = typeof WatchRoomStagingController !== 'undefined'
            ? new WatchRoomStagingController({
                getIframe: () => this.elements.videoContainer?.querySelector?.('iframe[data-player-source-active="true"]')
                    || this.elements.videoContainer?.querySelector?.('iframe'),
                getVideo: () => this.elements.videoContainer?.querySelector?.('video:not(.ghost-video)'),
                getMovie: () => this.selectedMovie,
                getProviderId: () => this.getWatchRoomProviderId(),
                getProviderSource: () => this.getWatchRoomProviderSource(),
                getPlayerBridge: () => this.getWatchRoomPlayerBridge(),
                getSelection: () => this.playbackController?.getSelection?.() || null,
                onProviderChange: (providerId, providerSource) => this.changeWatchRoomProvider(providerId, providerSource),
                onSelectionRequest: (selection) => this.changeWatchRoomSelection(selection),
                onStatus: (message, options) => this.setWatchRoomStatus(message, options),
                onPlaybackBlocked: (blocked) => this.setWatchRoomPlaybackBlocked(blocked),
                onExpiryWarning: (warning) => this.setWatchRoomExpiryWarning(warning),
                onRoomUpdate: (room) => this.renderWatchRoomMembers(room),
            })
            : null;
        this.watchRoomJoinCode = null;
        this.kinogoContentRecovery = {
            key: null,
            attempts: 0,
            inFlight: null
        };
        
        // Canonical Playback Controller
        this.playbackController = typeof PlaybackController !== 'undefined'
            ? new PlaybackController({
                container: this.elements.videoContainer,
                modal: this.elements.videoPlayerModal,
                lifecycle: window.PlayerSourceLifecycle,
                progressService: this.progressService,
                episodeHistoryService: this.episodeHistoryService,
                onTimestampResume: (timestamp) => this.showPlayerResumeHint(timestamp),
                onSelectionChange: (selection) => {
                    if (selection && selection.episodeNumber != null) {
                        // Compatibility mirror for Aniskip and legacy scripts
                        this.currentEpisode = selection.episodeNumber;
                    }
                    this.updateActiveEpisodePlayingState(selection);
                    // Episode changes are shared with an active watch room.
                    this.watchRoomController?.publishHostSelection?.(selection);
                },
                onProviderChange: (providerId) => {
                    this.activePlayerId = providerId;
                },
                onStateChange: (state) => {
                    if (state === 'closed') {
                        this.updateActiveEpisodePlayingState(null);
                    }
                    // A native mount reports ready only after the provider applied
                    // the scheduled episode; release the frame's broadcast clock.
                    if (state === 'ready' && this.broadcastEpisode) void this.confirmBroadcastNativeSelection();
                }
            })
            : null;

        // Auto-Next Coordinator (Phase 3G)
        this.autoNextCoordinator = typeof AutoNextCoordinator !== 'undefined'
            ? new AutoNextCoordinator({
                playbackController: this.playbackController,
                onPlayNext: (targetSelection) => {
                    this.playSelection(targetSelection);
                },
                resolveNextEpisode: (m, s, d, o) => this.resolveAdjacentEpisode(m, s, d, o),
                elements: {
                    promptEl: this.elements.playerAutoNextPrompt,
                    countdownTextEl: this.elements.playerAutoNextCountdown,
                    targetTitleEl: this.elements.playerAutoNextTargetTitle,
                    playNowBtn: this.elements.playerAutoNextPlayBtn,
                    cancelBtn: this.elements.playerAutoNextCancelBtn
                }
            })
            : null;

        if (this.playbackController && this.autoNextCoordinator) {
            this.playbackController.subscribeEnded((event) => {
                if (this.autoNextCoordinator && this.selectedMovie) {
                    const loadedEpisodes = this.currentEpisodes || null;
                    const loadedSeasonNumber = this.selectedSeasonNumber || null;
                    this.autoNextCoordinator.handlePlaybackEnded({
                        movie: this.selectedMovie,
                        selection: event.selection,
                        runtime: event.runtime,
                        adapter: this.playbackController.getAdapter(event.selection?.providerId),
                        mountToken: event.token,
                        options: {
                            loadedEpisodes,
                            loadedSeasonNumber,
                            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep)
                        }
                    });
                }
            });
            this.playbackController.subscribeCancelAutoNext(() => {
                this.autoNextCoordinator?.cancel();
                // Another episode, source or a closed player: the resume hint is stale.
                this.hidePlayerResumeHint?.();
            });
            this.playbackController.subscribeCompletion(() => {
                this.refreshSeasonsProgress();
            });
        }
        
        // Progress & Watch Target tracking (Phase 4A)
        this.currentProgressRecord = null;
        this.currentWatchTarget = null;

        this.sequelsService = new SequelsParsingService();
        this.recommendationService = null;
        this.recommendationsLoadedForMovieId = null;
        this.recommendationsState = { movieId: null, status: 'idle', data: null };
        this.recommendationsObserver = null;
        this.recommendationPosterObserver = null;
        this.franchiseService = null;
        this.franchiseLoadedForMovieId = null;
        this.franchiseState = { movieId: null, status: 'idle', data: null };
        this.franchiseObserver = null;
        this.trailerService = new TrailerParsingService();
        this.seasonsService = new SeasonsParsingService();
        this.aniskipService = null; // Lazy-loaded when video player opens
        this.currentSkipTimes = null; // Track current episode skip times
        this.currentEpisode = 1; // Track current episode for anime skip
        this.failedSequelImages = new Set(); // Track failures to avoid infinite loops
        this.failedYoutubeThumbs = new Set(); // Track failed YouTube thumbnails to fallback to mqdefault/poster
        
        // Spotify Service - lazy-loaded when Soundtrack tab opens
        this.spotifyService = null;

        // Dynamic SWR in-flight deduplication map
        this.dynamicRefreshRequests = new Map();

        // Embedded mode: when loaded inside a site's page via iframe
        const urlParams = new URLSearchParams(window.location.search);
        this.isEmbedded = urlParams.get('embedded') === 'true';
        this.pendingReviewRatingId = urlParams.get('reviewId');
        this.perf = window.MovieDetailsPerf || null;
        this.perf?.start({ movieId: urlParams.get('movieId') });

        this.setupEventListeners();
        this.setupCommentReactionListeners();
        this.init().catch(error => {
            console.error('[MovieDetails] Initialization failed:', error);
            this.page.showError(error, { context: { operation: 'movie-details-init' } });
        });
    }

    async init() {
        await i18n.init();
        this.perf?.mark('md:i18n-ready');
        i18n.translatePage();
        await window.PlayerLocale?.init();
        window.PlayerLocale?.setLocale(i18n.currentLocale);
        await this.initializeWatchEntry?.();
        await this.initializeUI();

        
        // Listen for language changes
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            if (message.type === 'UPDATE_QUERY_PLAYBACK') {
                const nativeMediaPlaying = Array.from(document.querySelectorAll('audio,video'))
                    .some(media => Boolean(media.currentSrc || media.src || media.srcObject)
                        && media.readyState >= HTMLMediaElement.HAVE_METADATA
                        && !media.paused && !media.ended && !media.error);
                const runtimePlaying = this.playbackController?.getRuntimeState?.().isPlaying === true;
                sendResponse({ isPlaying: nativeMediaPlaying || runtimePlaying || this.isPlaying === true });
                return false;
            }
            if (message.type === 'SETTINGS_UPDATED') {
                this.handleSettingsUpdate(message.settings);
            }
        });
    }

    async handleSettingsUpdate(settings) {
        if (settings.language && settings.language !== i18n.currentLocale) {
            await i18n.init();
            i18n.translatePage();
            if (this.selectedMovie) {
                await this.displayMovieDetails(this.selectedMovie);
            }
        }
        if (typeof settings.mediaPlayerEnabled === 'boolean' || settings.mediaPlayerSetup) {
            await this.refreshMediaPlayerReadiness();
            this.populateSourceSelector();
        }
    }

    initializeElements() {
        return {
            // Page containers
            movieDetailsContainer: document.getElementById('movieDetailsContainer'),
            loadingState: document.getElementById('loadingState'),
            errorState: document.getElementById('errorState'),
            errorMessage: document.getElementById('errorMessage'),
            retryLoadBtn: document.getElementById('retryLoadBtn'),
            backToSearchBtn: document.getElementById('backToSearchBtn'),
            
            // Review reader (the rating dialog is the shared RatingDialog)
            reviewReaderModal: document.getElementById('reviewReaderModal'),
            reviewReaderClose: document.getElementById('reviewReaderClose'),
            reviewReaderCloseAction: document.getElementById('reviewReaderCloseAction'),
            reviewReaderTitle: document.getElementById('reviewReaderTitle'),
            reviewReaderMeta: document.getElementById('reviewReaderMeta'),
            reviewReaderBody: document.getElementById('reviewReaderBody'),
            reviewReaderReport: document.getElementById('reviewReaderReport'),

            // Video Player Modal
            videoPlayerModal: document.getElementById('videoPlayerModal'),
            videoTitle: document.getElementById('videoTitle'),
            videoSubtitle: document.getElementById('videoSubtitle'),
            playerNavControls: document.getElementById('playerNavControls'),
            playerPrevEpisodeBtn: document.getElementById('playerPrevEpisodeBtn'),
            playerNextEpisodeBtn: document.getElementById('playerNextEpisodeBtn'),
            playerEpisodesListBtn: document.getElementById('playerEpisodesListBtn'),
            playerEpisodesListBtnLabel: document.getElementById('playerEpisodesListBtnLabel'),
            playerEpisodePickerPopover: document.getElementById('playerEpisodePickerPopover'),
            playerEpisodePickerCloseBtn: document.getElementById('playerEpisodePickerCloseBtn'),
            pickerSeasonsSection: document.getElementById('pickerSeasonsSection'),
            pickerSeasonsList: document.getElementById('pickerSeasonsList'),
            pickerEpisodesList: document.getElementById('pickerEpisodesList'),
            videoContainer: document.getElementById('videoContainer'),
            closeVideoBtn: document.getElementById('closeVideoBtn'),
            minimizeVideoBtn: document.getElementById('minimizeVideoBtn'),
            sourceButtonsContainer: document.getElementById('sourceButtonsContainer'),
            torrentSourcePanel: document.getElementById('torrentSourcePanel'),
            torrentSourceStatus: document.getElementById('torrentSourceStatus'),
            torrentSourceControls: document.getElementById('torrentSourceControls'),
            torrentSourceSort: document.getElementById('torrentSourceSort'),
            torrentSourceLanguageFilter: document.getElementById('torrentSourceLanguageFilter'),
            torrentSourceSearchBtn: document.getElementById('torrentSourceSearchBtn'),
            torrentSourceList: document.getElementById('torrentSourceList'),
            torrentSourceSkeleton: document.getElementById('torrentSourceSkeleton'),
            torrentSourcesPane: document.getElementById('torrentSourcesPane'),
            torrentTabSources: document.getElementById('torrentTabSources'),
            torrentTabDownloads: document.getElementById('torrentTabDownloads'),
            torrentPlayerHint: document.getElementById('torrentPlayerHint'),
            torrentCurrentDownload: document.getElementById('torrentCurrentDownload'),
            torrentDownloadLibrary: document.getElementById('torrentDownloadLibrary'),
            torrentDownloadList: document.getElementById('torrentDownloadList'),
            torrentSourceCloseBtn: document.getElementById('torrentSourceCloseBtn'),
            torrentPlaybackStatus: document.getElementById('torrentPlaybackStatus'),
            createWatchRoomBtn: document.getElementById('createWatchRoomBtn'),
            joinWatchRoomBtn: document.getElementById('joinWatchRoomBtn'),
            copyWatchRoomCodeBtn: document.getElementById('copyWatchRoomCodeBtn'),
            watchRoomMembersBtn: document.getElementById('watchRoomMembersBtn'),
            leaveWatchRoomBtn: document.getElementById('leaveWatchRoomBtn'),
            resumeWatchRoomPlaybackBtn: document.getElementById('resumeWatchRoomPlaybackBtn'),
            extendWatchRoomBtn: document.getElementById('extendWatchRoomBtn'),
            leaveWatchRoomLabel: document.getElementById('leaveWatchRoomLabel'),
            watchRoomParticipantCount: document.getElementById('watchRoomParticipantCount'),
            watchRoomMembersPopover: document.getElementById('watchRoomMembersPopover'),
            watchRoomMembersList: document.getElementById('watchRoomMembersList'),
            watchRoomInvitePopover: document.getElementById('watchRoomInvitePopover'),
            watchRoomInviteTitle: document.getElementById('watchRoomInviteTitle'),
            watchRoomInviteHint: document.getElementById('watchRoomInviteHint'),
            watchRoomInviteInput: document.getElementById('watchRoomInviteInput'),
            watchRoomInviteError: document.getElementById('watchRoomInviteError'),
            watchRoomInviteCancelBtn: document.getElementById('watchRoomInviteCancelBtn'),
            watchRoomInviteSubmitBtn: document.getElementById('watchRoomInviteSubmitBtn'),
            watchRoomControls: document.getElementById('watchRoomControls'),
            watchRoomStatus: document.getElementById('watchRoomStatus'),

            // Auto-Next Prompt Overlay (Phase 3G)
            playerAutoNextPrompt: document.getElementById('playerAutoNextPrompt'),
            playerAutoNextCountdown: document.getElementById('playerAutoNextCountdown'),
            playerAutoNextTargetTitle: document.getElementById('playerAutoNextTargetTitle'),
            playerAutoNextPlayBtn: document.getElementById('playerAutoNextPlayBtn'),
            playerAutoNextCancelBtn: document.getElementById('playerAutoNextCancelBtn'),
            playerResumeHint: document.getElementById('playerResumeHint'),

            // Trailer Modal (Independent)
            trailerModal: document.getElementById('trailerModal'),
            trailerContainer: document.getElementById('trailerContainer'),
            playerPreloadContainer: (() => {
                let el = document.getElementById('player-preload-container');
                if (!el) {
                    el = document.createElement('div');
                    el.id = 'player-preload-container';
                    el.style.display = 'none';
                    document.body.appendChild(el);
                }
                return el;
            })(),
            trailerTitle: document.getElementById('trailerTitle'),
            closeTrailerBtn: document.getElementById('closeTrailerBtn'),

        };
    }

    setupEventListeners() {
        this.bindPlayerShortcutForwarding();

        // Retry button
        if (this.elements.retryLoadBtn) {
            this.elements.retryLoadBtn.addEventListener('click', () => this.handleLoadRetry());
        }

        // Back button
        if (this.elements.backToSearchBtn) {
            this.elements.backToSearchBtn.addEventListener('click', () => this.goBackToSearch());
        }
        
        if (this.elements.reviewReaderClose) {
            this.elements.reviewReaderClose.addEventListener('click', () => this.closeReviewReader());
        }
        if (this.elements.reviewReaderCloseAction) {
            this.elements.reviewReaderCloseAction.addEventListener('click', () => this.closeReviewReader());
        }
        if (this.elements.reviewReaderModal) {
            this.elements.reviewReaderModal.addEventListener('mousedown', (event) => {
                if (event.target === this.elements.reviewReaderModal) this.closeReviewReader();
            });
        }
        if (this.elements.reviewReaderReport) {
            this.elements.reviewReaderReport.addEventListener('click', () => this.reportActiveReview());
        }
        this.elements.movieDetailsContainer?.addEventListener('keydown', event => this.handleEpisodeRatingKeydown(event));
        this.elements.movieDetailsContainer?.addEventListener('keydown', event => this.handleSeasonsBrowserKeydown(event));
        this.elements.movieDetailsContainer?.addEventListener('mouseover', event => this.handleEpisodeRatingPointer(event));
        this.elements.movieDetailsContainer?.addEventListener('mouseout', event => this.handleEpisodeRatingPointer(event));
        this.elements.movieDetailsContainer?.addEventListener('error', event => {
            const image = event.target;
            if (image?.matches?.('[data-episode-still]')) {
                const still = image.closest('.episode-detail-still');
                if (still) still.innerHTML = '<span aria-label="Кадр отсутствует">▶</span>';
            }
        }, true);
        window.addEventListener('resize', () => this.updateEpisodeChartScrollControls());

        // Video Player Modal
        if (this.elements.closeVideoBtn) {
            this.elements.closeVideoBtn.addEventListener('click', () => this.closeVideoModal());
        }
        if (this.elements.minimizeVideoBtn) {
            this.elements.minimizeVideoBtn.addEventListener('click', () => this.minimizePlayer());
        }
        if (this.elements.watchRoomControls) {
            // Capture the action before a stale page-level listener can handle
            // the same click as a different room action after an extension reload.
            this.elements.watchRoomControls.addEventListener('click', (event) => this.handleWatchRoomAction(event), true);
        }
        if (this.elements.watchRoomInvitePopover) {
            this.elements.watchRoomInvitePopover.addEventListener('submit', (event) => {
                event.preventDefault();
                void this.submitWatchRoomInvite();
            });
        }
        if (this.elements.videoContainer && typeof MutationObserver !== 'undefined') {
            // PlayerSourceLifecycle writes data-source-state for every source
            // path; mirror it onto the active source button.
            new MutationObserver(() => {
                this.refreshSourceButtonStates();
                // A ready player is the earliest moment a saved watch room
                // can be rejoined after a reload or an invite hand-off.
                if (this.elements.videoContainer.getAttribute('data-source-state') === 'ready') {
                    void this.resumeWatchRoomIfPending?.();
                }
            }).observe(this.elements.videoContainer, { attributes: true, attributeFilter: ['data-source-state'] });
        }
        if (this.elements.videoPlayerModal) {
            this.elements.videoPlayerModal.addEventListener('mousedown', (e) => {
                if (e.target === this.elements.videoPlayerModal) this.minimizePlayer();
            });
        }
        if (this.elements.playerEpisodesListBtn) {
            this.elements.playerEpisodesListBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleEpisodePicker();
            });
        }
        if (this.elements.playerEpisodePickerCloseBtn) {
            this.elements.playerEpisodePickerCloseBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.closeEpisodePicker();
            });
        }
        document.addEventListener('click', (event) => {
            if (!this.isEpisodePickerOpen) return;
            const path = event.composedPath ? event.composedPath() : [];
            const isInside = path.some(el => el instanceof HTMLElement && (
                el.id === 'playerEpisodesListBtn' ||
                el.id === 'playerEpisodePickerPopover' ||
                el.getAttribute?.('data-action') === 'toggle-episode-picker' ||
                el.closest?.('#playerEpisodesListBtn, [data-action="toggle-episode-picker"], #playerEpisodePickerPopover')
            )) || Boolean(event.target?.closest?.('#playerEpisodesListBtn, [data-action="toggle-episode-picker"], #playerEpisodePickerPopover'));
            
            if (isInside) {
                return;
            }
            this.closeEpisodePicker();
        });
        this.setupPlayerMessageListener();
        if (this.elements.sourceButtonsContainer) {
            this.elements.sourceButtonsContainer.addEventListener('click', async (e) => {
                const btn = e.target.closest('.source-btn');
                if (btn) {
                    const value = btn.getAttribute('data-value');
                    if (value === 'mediaplayer:torrent') {
                        e.preventDefault();
                        await this.toggleTorrentPanel();
                        return;
                    }
                    if (value && !btn.classList.contains('active')) {
                        await this.changeVideoSource(value, { userInitiated: true });
                    } else if (value && this.proPlayerEnabled) {
                        if (this.watchSourceRun) this.watchSourceRun.manual = true;
                        await window.WatchSourcePolicy.save(this.selectedMovie?.kinopoiskId, value);
                    }
                }
            });
        }
        if (this.elements.torrentSourceCloseBtn) {
            this.elements.torrentSourceCloseBtn.addEventListener('click', () => this.closeTorrentPicker());
        }
        if (this.elements.torrentSourceControls) {
            const qualityChoices = this.elements.torrentSourceControls.querySelector('.torrent-source-controls__filters');
            window.FilterChoice?.enhanceSingleGroup(qualityChoices, {
                selector: '[data-quality-filter]', label: 'Фильтр качества'
            });
            this.elements.torrentSourceControls.addEventListener('click', (event) => {
                const chip = event.target.closest('[data-quality-filter]');
                if (!chip) return;
                this.torrentQualityFilter = String(chip.getAttribute('data-quality-filter') || 'all');
                window.FilterChoice?.syncSingleGroup(qualityChoices, {
                    value: this.torrentQualityFilter, attribute: 'data-quality-filter', selector: '[data-quality-filter]'
                });
                this.renderTorrentSources(this.torrentSources);
            });
        }
        if (this.elements.torrentSourceSort) {
            this.torrentSortControl = window.SortControl?.enhance(this.elements.torrentSourceSort);
            this.elements.torrentSourceSort.addEventListener('change', (event) => {
                this.torrentSort = String(event.target.value || 'recommended');
                this.renderTorrentSources(this.torrentSources);
            });
        }
        if (this.elements.torrentSourceLanguageFilter) {
            this.torrentSourceLanguageControl = window.SortControl?.enhance(this.elements.torrentSourceLanguageFilter);
            this.elements.torrentSourceLanguageFilter.addEventListener('change', (event) => {
                this.torrentLanguageFilter = String(event.target.value || 'all');
                this.renderTorrentSources(this.torrentSources);
            });
        }
        if (this.elements.torrentSourceSearchBtn) {
            this.elements.torrentSourceSearchBtn.addEventListener('click', () => {
                void this.searchTorrentSources();
            });
        }
        if (this.elements.torrentSourcePanel) {
            this.elements.torrentSourcePanel.addEventListener('keydown', (event) => {
                if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || !event.target.closest('[data-torrent-tab]')) return;
                event.preventDefault();
                this.setTorrentPanelTab(this.torrentPanelTab === 'sources' ? 'downloads' : 'sources', { focus: true });
            });
            this.elements.torrentSourcePanel.addEventListener('click', (event) => {
                const tab = event.target.closest('[data-torrent-tab]');
                if (tab) {
                    this.setTorrentPanelTab(tab.getAttribute('data-torrent-tab'));
                    return;
                }
                if (event.target.closest('[data-torrent-retry]')) {
                    void this.searchTorrentSources();
                    return;
                }
                if (event.target.closest('[data-torrent-reset-filters]')) {
                    this.resetTorrentFilters();
                    return;
                }

                const action = event.target.closest('[data-download-action]');
                const downloadId = action?.getAttribute('data-download-id');
                if (action && downloadId) {
                    event.preventDefault();
                    const downloadAction = action.getAttribute('data-download-action');
                    if (downloadAction === 'play') void this.playSavedTorrent(downloadId);
                    if (downloadAction === 'pause') void this.pauseSavedTorrent(downloadId);
                    if (downloadAction === 'resume') void this.resumeSavedTorrent(downloadId);
                    if (downloadAction === 'delete') void this.deleteSavedTorrent(downloadId);
                    return;
                }

                const sourceButton = event.target.closest('.torrent-source-card__select');
                const sourceId = sourceButton?.getAttribute('data-source-id');
                if (sourceButton && sourceId) void this.startTorrentPlayback(sourceId);
                const fileButton = event.target.closest('[data-torrent-file-id]');
                if (fileButton && this.torrentPreparedSource) void this.chooseTorrentFile(fileButton.dataset.torrentFileId);
                if (event.target.closest('[data-torrent-files-cancel]')) this.clearTorrentFileSelection();
            });
        }
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && !this.elements?.torrentSourcePanel?.hidden) {
                void this.refreshTorrentDownloads();
            }
        });
        window.addEventListener('focus', () => {
            if (!this.elements?.torrentSourcePanel?.hidden) void this.refreshTorrentDownloads();
        });
        this.registerModalLayers();

        // Trailer Modal Listeners
        if (this.elements.closeTrailerBtn) {
            this.elements.closeTrailerBtn.addEventListener('click', () => this.closeTrailerModal());
        }
        if (this.elements.trailerModal) {
            this.elements.trailerModal.addEventListener('mousedown', (e) => {
                if (e.target === this.elements.trailerModal) this.closeTrailerModal();
            });
        }

        // Restore Player Button
        const restoreBtn = document.getElementById('restorePlayerBtn');
        if (restoreBtn) {
            restoreBtn.addEventListener('click', (e) => {
                if (e.target.closest('.restore-close')) return; // Let the close handler handle it
                this.restorePlayer();
            });
            
            const closeRestoreBtn = document.getElementById('closeRestoreBtn');
            if (closeRestoreBtn) {
                closeRestoreBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.closeVideoModal();
                });
            }
        }

        // Tab navigation & Menu delegation
        Utils.bindTabsAndMenus(document);

        // WAI-ARIA tabs: arrows/Home/End move between visible, enabled tabs.
        // Scoped to the content container; document-level keys belong to ModalStack.
        this.elements.movieDetailsContainer?.addEventListener('keydown', (e) => {
            const tab = e.target.closest?.('.movie-tabs [role="tab"]');
            if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
            const tabs = Array.from(tab.closest('[role="tablist"]').querySelectorAll('[role="tab"]'))
                .filter(item => !item.disabled && item.style.display !== 'none');
            const index = tabs.indexOf(tab);
            if (index < 0 || tabs.length < 2) return;
            e.preventDefault();
            const nextIndex = e.key === 'Home' ? 0
                : e.key === 'End' ? tabs.length - 1
                    : (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            tabs[nextIndex].focus();
            tabs[nextIndex].click();
        });

        // Action buttons delegation (click keeps Enter/Space activation working)
        document.addEventListener('click', (e) => {
            // If it's not a left click, let the browser handle it (e.g. middle click for new tab)
            if (e.button !== 0) return;

            const actionBtn = e.target.closest('[data-action]');
            if (!actionBtn) return;
            
            const action = actionBtn.getAttribute('data-action');
            const movieId = actionBtn.getAttribute('data-movie-id');
            const ratingId = actionBtn.getAttribute('data-rating-id');
            const currentStatus = actionBtn.getAttribute('data-is-favorite') === 'true';
            
            if (action === 'toggle-favorite' && movieId) {
                this.toggleFavorite(ratingId, currentStatus, actionBtn, movieId);
            } else if (action === 'toggle-watching' && movieId) {
                this.handleWatchingToggle(movieId, actionBtn);
            } else if (action === 'toggle-watched' && movieId) {
                this.handleWatchedToggle(movieId, actionBtn);
            } else if (action === 'toggle-watchlist' && movieId) {
                this.handleWatchlistToggle(movieId, actionBtn);
            } else if (action === 'add-to-random-pool' && movieId) {
                this.handleAddToRandomPool(movieId, actionBtn);
            } else if (action === 'force-refresh-movie' && movieId) {
                this.closeOpenMenus();
                this.handleForceRefreshMovie(movieId);
            } else if (action === 'toggle-collection' && movieId) {
                const collectionId = actionBtn.getAttribute('data-collection-id');
                if (collectionId) this.handleToggleCollection(movieId, collectionId, actionBtn);
            } else if (action === 'edit-user-rating' || (action === 'edit' && ratingId)) {
                this.closeOpenMenus();
                this.showRatingModal(this.selectedMovie);
            } else if (action === 'delete-user-rating' || (action === 'delete' && ratingId)) {
                this.closeOpenMenus();
                this.deleteUserRating(ratingId);
            } else if (action === 'read-rating-review' && ratingId) {
                this.openReviewReaderByRatingId(ratingId);
            } else if (action === 'toggle-production-companies') {
                this.toggleProductionCompanies(actionBtn);
            } else if (action === 'episode-rating-choice') {
                e.preventDefault();
                e.stopPropagation();
                void this.changeEpisodeRating(actionBtn, Number(actionBtn.getAttribute('data-rating')));
            } else if (action === 'episode-rating-remove') {
                e.preventDefault();
                e.stopPropagation();
                void this.changeEpisodeRating(actionBtn, null);
            } else if (action === 'retry-season') {
                void this.loadSelectedSeason(Number(actionBtn.dataset.seasonNumber), { forceRefresh: true });
            } else if (action === 'select-season-pill') {
                void this.handleSeasonPillSelect(Number(actionBtn.dataset.seasonNumber));
            } else if (action === 'select-browser-episode') {
                this.selectSeasonEpisode(Number(actionBtn.dataset.episodeNumber));
            } else if (action === 'navigate-browser-episode') {
                void this.navigateSeasonEpisode(actionBtn.dataset.direction);
            } else if (action === 'scroll-episode-chart') {
                const chart = document.querySelector('.episode-chart');
                chart?.scrollBy({ left: chart.clientWidth * (actionBtn.dataset.direction === 'prev' ? -0.8 : 0.8), behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            } else if (action === 'play-episode') {
                const seasonNumber = Number(actionBtn.getAttribute('data-season-number'));
                const episodeNumber = Number(actionBtn.getAttribute('data-episode-number'));
                const timestamp = Number(actionBtn.getAttribute('data-timestamp')) || 0;
                const parentCard = actionBtn.closest('.episode-detail');
                const episodeTitle = parentCard?.querySelector('.episode-title')?.textContent?.trim() || null;
                this.handleEpisodePlay(seasonNumber, episodeNumber, episodeTitle, timestamp);
            } else if (action === 'continue-watch-progress') {
                this.handleContinueWatching();
            } else if (action === 'watch-from-start') {
                this.handleWatchFromStart();
            } else if (action === 'player-resume-restart') {
                this.restartPlaybackFromBeginning();
            } else if (action === 'retry-franchise') {
                void this.loadFranchiseAsync(this.selectedMovie);
            } else if (action === 'toggle-episode-watched') {
                const seasonNumber = Number(actionBtn.getAttribute('data-season-number'));
                const episodeNumber = Number(actionBtn.getAttribute('data-episode-number'));
                this.handleToggleEpisodeWatched(seasonNumber, episodeNumber, actionBtn);
            } else if (action === 'play-next-episode') {
                if (this.selectedMovie?.nextEpisode) {
                    const nextEp = this.selectedMovie.nextEpisode;
                    this.handleNextEpisodePlay(nextEp.seasonNumber, nextEp.episodeNumber, nextEp.name);
                }
            } else if (action === 'player-prev-episode') {
                void this.requestPlayerEpisodeNavigation('previous');
            } else if (action === 'player-next-episode') {
                void this.requestPlayerEpisodeNavigation('next');
            } else if (action === 'scroll-recommendations-prev') {
                const carousel = document.getElementById('movieRecommendationsCarousel');
                if (carousel) {
                    carousel.scrollBy({ left: -carousel.clientWidth * 0.75, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
                }
            } else if (action === 'scroll-recommendations-next') {
                const carousel = document.getElementById('movieRecommendationsCarousel');
                if (carousel) {
                    carousel.scrollBy({ left: carousel.clientWidth * 0.75, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
                }
            } else if (action === 'scroll-franchise-prev') {
                const carousel = document.getElementById('movieFranchiseCarousel');
                if (carousel) {
                    carousel.scrollBy({ left: -carousel.clientWidth * 0.75, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
                }
            } else if (action === 'scroll-franchise-next') {
                const carousel = document.getElementById('movieFranchiseCarousel');
                if (carousel) {
                    carousel.scrollBy({ left: carousel.clientWidth * 0.75, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
                }
            }
        });

        // Tab click listener to refresh seasons progress when user clicks Seasons tab (Phase 4A)
        document.addEventListener('click', (e) => {
            const tabBtn = e.target.closest('.tab-btn[data-tab="seasons"]');
            if (tabBtn) {
                this.refreshSeasonsProgress();
            }
            if (e.target.closest('.tab-btn[data-tab="actors"]') && this.selectedMovie) {
                void this.hydrateActorAges(this.selectedMovie);
            }
        });

        // Click handler for toggle-crew to support keyboard / touch / click interactions with localStorage persistence
        document.addEventListener('click', (e) => {
            const crewBtn = e.target.closest('[data-action="toggle-crew"]');
            if (crewBtn) {
                e.preventDefault();
                const isExpanded = crewBtn.getAttribute('aria-expanded') === 'true';
                const targetId = crewBtn.getAttribute('aria-controls');
                const targetEl = targetId ? document.getElementById(targetId) : null;
                if (targetEl) {
                    const nextExpanded = !isExpanded;
                    crewBtn.setAttribute('aria-expanded', String(nextExpanded));
                    if (nextExpanded) {
                        targetEl.removeAttribute('hidden');
                    } else {
                        targetEl.setAttribute('hidden', '');
                    }
                    try {
                        localStorage.setItem('movie_details_crew_expanded', String(nextExpanded));
                    } catch (err) {
                        console.warn('[MovieDetails] Failed to save crew expanded state:', err);
                    }
                }
            }

            // Click handler for toggle-actors (Show More / Show Less)
            const actorsBtn = e.target.closest('[data-action="toggle-actors"]');
            if (actorsBtn) {
                e.preventDefault();
                const isExpanded = actorsBtn.getAttribute('aria-expanded') === 'true';
                const targetId = actorsBtn.getAttribute('aria-controls');
                const targetEl = targetId ? document.getElementById(targetId) : null;
                if (targetEl) {
                    const nextExpanded = !isExpanded;
                    this.applyActorsGridVisibility(targetEl, nextExpanded);
                    // The cards shown now get their ages too.
                    if (nextExpanded && this.selectedMovie) void this.hydrateActorAges(this.selectedMovie);
                }
            }
        });

        // Delegated image error handler for actor photos (CSP-safe, no inline onerror)
        document.addEventListener('error', (e) => {
            if (e.target && e.target.classList && e.target.classList.contains('actor-photo')) {
                const img = e.target;
                const container = img.closest('.actor-photo-container');
                if (container && !img.dataset.failed) {
                    img.dataset.failed = 'true';
                    img.style.display = 'none';
                    let placeholder = container.querySelector('.actor-placeholder');
                    if (!placeholder) {
                        placeholder = document.createElement('div');
                        placeholder.className = 'actor-placeholder';
                        placeholder.innerHTML = `<svg data-icon="USER" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2A4 4 0 1 0 10 10A4 4 0 1 0 10 2Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 12C13.6 12 16 13.8 16.6 16.2C16.7 16.7 16.4 17 15.9 17H4.1C3.6 17 3.3 16.7 3.4 16.2C4 13.8 6.4 12 10 12Z"/></svg>`;
                        container.appendChild(placeholder);
                    }
                    placeholder.style.display = 'flex';
                }
            }
        }, true);

        // Rate and Watch button handlers
        document.addEventListener('click', (e) => {
            if (e.target.classList.contains('rate-movie-btn') || e.target.closest('.rate-movie-btn')) {
                e.stopPropagation();
                if (this.selectedMovie) {
                    this.showRatingModal(this.selectedMovie);
                }
            }
            
            if (e.target.classList.contains('watch-movie-btn') || e.target.closest('.watch-movie-btn')) {
                e.stopPropagation();
                if (this.selectedMovie) {
                    this.handleWatchClick();
                }
            }

            if (e.target.classList.contains('announce-movie-btn') || e.target.closest('.announce-movie-btn')) {
                e.stopPropagation();
                if (this.selectedMovie) {
                    this.showAnnounceModal(this.selectedMovie);
                }
            }
        });

        // Preload player on hover over watch button
        document.addEventListener('mouseenter', (e) => {
            if (!e.target || typeof e.target.closest !== 'function') return;
            const watchBtn = e.target.closest('.watch-movie-btn');
            if (watchBtn && this.selectedMovie) {
                if (this.preloadTimeout) {
                    clearTimeout(this.preloadTimeout);
                }
                this.preloadTimeout = setTimeout(() => {
                    const movieId = String(this.selectedMovie.kinopoiskId);
                    const hasInitialized = Object.values(this.playerRegistry).some(entry =>
                        entry.movieId === movieId && entry.initialized
                    );
                    if (!hasInitialized) {
                        this.preloadAllPlayers(movieId);
                    }
                    void this.probeSourceAvailability(movieId);
                }, 300);
            }
        }, true);

        document.addEventListener('mouseleave', (e) => {
            if (!e.target || typeof e.target.closest !== 'function') return;
            const watchBtn = e.target.closest('.watch-movie-btn');
            if (watchBtn && this.preloadTimeout) {
                clearTimeout(this.preloadTimeout);
                this.preloadTimeout = null;
            }
        }, true);

        this.setupTheNumbersChartTooltip();
        this.setupImageErrorHandlers();

        // Global spoiler reveal logic
        if (typeof Utils !== 'undefined') {
            Utils.bindSpoilerReveal(document);
        }

        window.addEventListener('beforeunload', () => this.invalidatePageGeneration());
    }

    handleLoadRetry() {
        const params = new URLSearchParams(window.location.search);
        if (params.has('resolveTmdbId')) {
            params.set('retry', String(Date.now()));
            // Replace the failed attempt: Back then leaves for the page the card
            // was on, instead of returning to a search that runs again.
            window.location.replace(`?${params.toString()}`);
        } else {
            window.location.reload();
        }
    }

    /**
     * «Эфир» embed: this page hosts a player-only broadcast. player-cleaner (loaded
     * here and inside provider frames) enforces the channel clock on the media;
     * this page only relays messages between the live page and the player frames.
     */
    startBroadcastLock() {
        if (this.broadcastLock) return;
        if (this.playbackController) this.playbackController.broadcastMode = true;
        this.autoNextCoordinator?.cancel();
        document.documentElement.classList.add('broadcast-mode');
        // A broadcast is not personal viewing: keep it out of watch progress (and
        // Firestore writes per viewer), and don't let Esc close the only thing on screen.
        if (this.progressService) this.progressService.saveProgress = async () => {};
        window.addEventListener('keydown', event => {
            if (event.key === 'Escape') { event.stopImmediatePropagation(); event.preventDefault(); }
        }, true);

        let lastState = null;
        this.broadcastFrameLoads = new WeakMap();
        const toParent = message => {
            try { window.parent?.postMessage(message, window.location.origin); } catch { /* not embedded */ }
        };
        const forward = () => {
            if (!lastState) return;
            lastState = { ...lastState, selection: this.broadcastEpisode || null,
                selectionReady: this.broadcastNativeSelectionReady !== false };
            window.postMessage(lastState, window.location.origin);
            document.querySelectorAll('iframe').forEach(frame => {
                if (!this.broadcastFrameLoads.has(frame)) {
                    this.broadcastFrameLoads.set(frame, 0);
                    frame.addEventListener('load', () => {
                        this.broadcastFrameLoads.set(frame, this.broadcastFrameLoads.get(frame) + 1);
                        if (this.broadcastEpisode && this.elements.videoContainer?.contains(frame)
                            && this.playbackController?.getAdapter(this.activePlayerId)?.getSelectionMode?.() === 'NATIVE_BRIDGE') {
                            this.broadcastConfirmedSelection = null;
                            this.broadcastNativeSelectionReady = false;
                            void this.confirmBroadcastNativeSelection();
                        }
                        forward();
                    });
                }
                let origin;
                try { origin = new URL(frame.src, window.location.href).origin; } catch { return; }
                if (!/^(https?|chrome-extension):/.test(origin)) return;
                try { frame.contentWindow?.postMessage(lastState, origin); } catch { /* frame gone */ }
            });
        };

        window.addEventListener('message', (event) => {
            const type = event.data?.type;
            if (event.source === window.parent && event.origin === window.location.origin && type === 'BROADCAST_STATE') {
                lastState = { type, startMs: event.data.startMs, pausedAtSec: event.data.pausedAtSec ?? null, admin: event.data.admin === true,
                    selection: this.broadcastEpisode || null, selectionReady: this.broadcastNativeSelectionReady !== false };
                forward();
                return;
            }
            // Reports from the player (this page or provider frames) go up to the live page.
            if (type === 'BROADCAST_ENDED') {
                const sourceFrame = [...(document.getElementById('videoContainer')?.querySelectorAll('iframe') || [])]
                    .some(frame => frame.contentWindow === event.source);
                const fromSelf = event.source === window && event.origin === window.location.origin;
                if (lastState && (fromSelf || sourceFrame)) toParent({ type, atSec: Math.max(0, Number(event.data.atSec) || 0), startMs: Number(event.data.startMs) });
                return;
            }
            // The real length of the playing file: the live page keeps the show this long.
            if (type === 'BROADCAST_MEDIA_INFO') {
                const sourceFrame = [...(document.getElementById('videoContainer')?.querySelectorAll('iframe') || [])]
                    .some(frame => frame.contentWindow === event.source);
                const fromSelf = event.source === window && event.origin === window.location.origin;
                const durationSec = Number(event.data.durationSec);
                if (lastState && (fromSelf || sourceFrame) && Number.isFinite(durationSec) && durationSec > 0) {
                    toParent({ type, isLive: false, durationSec });
                }
                return;
            }
            if (event.source !== window.parent && ['BROADCAST_MUTED', 'BROADCAST_UNMUTED', 'BROADCAST_PLAYING', 'BROADCAST_ADMIN_ACTION'].includes(type)) {
                toParent(type === 'BROADCAST_ADMIN_ACTION' ? { type, action: event.data.action, atSec: Number(event.data.atSec) || 0 } : { type });
            }
        });

        // Provider frames load late and can reload, so keep re-sending the clock.
        const timer = setInterval(forward, 2000);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') forward(); });
        const observer = new MutationObserver(forward);
        observer.observe(this.elements.videoContainer, { childList: true, subtree: true });
        this.broadcastLock = { timer, observer, forward };
        toParent({ type: 'BROADCAST_READY' });
    }

    configureBroadcastEpisode(params, movieId) {
        if (params.get('mediaType') !== 'tv-series') return true;
        const seasonNumber = Number(params.get('seasonNumber'));
        const episodeNumber = Number(params.get('episodeNumber'));
        if (!Number.isSafeInteger(Number(movieId)) || Number(movieId) <= 0
            || !params.has('seasonNumber') || params.get('seasonNumber').trim() === ''
            || !params.has('episodeNumber') || params.get('episodeNumber') === ''
            || !Number.isSafeInteger(seasonNumber) || seasonNumber < 0
            || !Number.isSafeInteger(episodeNumber) || episodeNumber < 1) return false;
        this.broadcastEpisode = {
            kinopoiskId: Number(movieId), tmdbId: params.get('tmdbId') || null,
            mediaType: 'tv-series', seasonNumber, episodeNumber,
            episodeTitle: params.get('episodeTitle') || null, source: 'BROADCAST', initialTimestamp: 0
        };
        this.playbackController?.setBroadcastSelection(this.broadcastEpisode);
        // Broadcast time comes exclusively from the channel clock, never personal resume state.
        if (this.progressService) this.progressService.getProgress = async () => null;
        return true;
    }

    canUseBroadcastSource(providerId, { report = true } = {}) {
        if (!this.broadcastEpisode) return true;
        const adapter = this.playbackController?.getAdapter(providerId);
        const available = this.playbackController?.canPlayBroadcastProvider(adapter) === true;
        if (!available && report) this.setPlayerSourceState('unavailable', {
            message: `Источник не может подтвердить серию S${this.broadcastEpisode.seasonNumber}E${this.broadcastEpisode.episodeNumber} из программы эфира.`
        });
        return available;
    }

    hydrateBroadcastSelection(movie) {
        if (!this.broadcastEpisode || Number(movie?.kinopoiskId) !== this.broadcastEpisode.kinopoiskId) return;
        const selection = this.playbackController?.getSelection();
        this.playbackController?.setSelection({ ...selection, ...this.broadcastEpisode,
            tmdbId: this.broadcastEpisode.tmdbId || movie.tmdbId || null,
            title: movie.nameRu || movie.name || movie.alternativeName || '',
            imdbId: movie.externalId?.imdb || movie.imdbId || null, initialTimestamp: 0 });
    }

    async confirmBroadcastNativeSelection() {
        if (!this.broadcastEpisode) return true;
        const providerId = this.activePlayerId || this.playbackController?.getActiveProvider();
        const adapter = this.playbackController?.getAdapter(providerId);
        if (adapter?.getSelectionMode?.() !== 'NATIVE_BRIDGE') return true;
        const container = this.elements.videoContainer;
        const iframe = container.querySelector('iframe');
        const requestId = this.sourceSwitchRequestId;
        const loadGeneration = this.broadcastFrameLoads?.get(iframe) || 0;
        const selection = this.playbackController.getSelection();
        const identity = [selection?.kinopoiskId, selection?.seasonNumber, selection?.episodeNumber].join(':');
        const confirmed = this.broadcastConfirmedSelection;
        if (confirmed?.iframe === iframe && confirmed.requestId === requestId
            && confirmed.loadGeneration === loadGeneration
            && confirmed.providerId === providerId && confirmed.identity === identity
            && this.broadcastNativeSelectionReady === true) return true;
        if (this.broadcastSelectionConfirmation?.iframe === iframe
            && this.broadcastSelectionConfirmation?.loadGeneration === loadGeneration
            && this.broadcastSelectionConfirmation?.requestId === requestId) {
            const joined = await this.broadcastSelectionConfirmation.promise;
            return joined === 'RECONFIRM' ? this.confirmBroadcastNativeSelection() : joined;
        }
        this.broadcastNativeSelectionReady = false;
        this.broadcastLock?.forward();
        adapter.activeContainer = container;
        const confirmation = (async () => {
            let applied = false;
            try { applied = await adapter.applySelection(this.playbackController.getSelection(), { waitForBridge: true }); }
            catch { /* An unavailable bridge must never release the broadcast clock. */ }
            if (container.querySelector('iframe') !== iframe || this.sourceSwitchRequestId !== requestId) return false;
            // The same frame navigated meanwhile: its new document needs its own
            // confirmation, otherwise the clock would stay held.
            if ((this.broadcastFrameLoads?.get(iframe) || 0) !== loadGeneration) return 'RECONFIRM';
            this.broadcastNativeSelectionReady = applied === true;
            if (applied === true) this.broadcastConfirmedSelection = { iframe, requestId, providerId, identity, loadGeneration };
            if (applied !== true) {
                this.unmountActivePlayer();
                this.setPlayerSourceState('unavailable', { message: 'Источник не подтвердил серию из программы эфира.' });
            }
            this.broadcastLock?.forward();
            return applied === true;
        })();
        const pending = { iframe, requestId, loadGeneration, promise: confirmation };
        this.broadcastSelectionConfirmation = pending;
        let result;
        try { result = await confirmation; }
        finally { if (this.broadcastSelectionConfirmation === pending) this.broadcastSelectionConfirmation = null; }
        return result === 'RECONFIRM' ? this.confirmBroadcastNativeSelection() : result;
    }

    async initializeUI() {
        // Get movieId from URL
        const urlParams = new URLSearchParams(window.location.search);
        let movieId = urlParams.get('movieId');
        let resolveTmdbId = urlParams.get('resolveTmdbId');
        const autoplay = urlParams.get('autoplay') === 'true';
        // The Downloads page opens one saved torrent copy here.
        this.pendingTorrentDownloadRoute = this.takeTorrentDownloadRoute?.(urlParams) ?? null;
        // «Эфир» embeds this page as a locked, player-only broadcast tied to the channel clock.
        const broadcastStart = Number.parseInt(urlParams.get('broadcastStart') || '', 10);
        if (this.isEmbedded && Number.isSafeInteger(broadcastStart) && broadcastStart > 0) {
            this.startBroadcastLock();
            if (!this.configureBroadcastEpisode(urlParams, movieId)) {
                this.renderPlayerPlaceholder('В программе эфира указана некорректная серия.');
                return;
            }
        }
        const clearMovieCache = urlParams.get('clearMovieCache') === '1';

        if (resolveTmdbId) {
            // A card clicked before it learned its ID may still be known to this browser.
            // Such a film takes the ordinary route, which can paint from the local cache.
            const knownMovieId = await this.openKnownHomeMovieRoute(urlParams);
            if (knownMovieId) {
                movieId = String(knownMovieId);
                resolveTmdbId = null;
            } else {
                this.showHomeResolutionState(urlParams.get('title') || 'фильм');
            }
        }

        // Embedded mode adjustments
        if (this.isEmbedded) {
            // Hide back button in embedded mode
            if (this.elements.backToSearchBtn) {
                this.elements.backToSearchBtn.style.display = 'none';
            }
        }

        // 1. Read cached admin status BEFORE first paint so the announce button
        //    appears immediately without a second re-render.
        try {
            const stored = await chrome.storage.local.get('cached_is_admin');
            if (stored.cached_is_admin === true) {
                this.isAdmin = true;
                console.log('[admin] Loaded isAdmin=true from storage cache');
            }
        } catch (e) {
            console.warn('[admin] Could not read cached isAdmin:', e);
        }

        this.perf?.mark('md:admin-cache-ready');

        // Auth and browser-local cache lookup start together after the
        // FirebaseManager exists. The cache path never invokes provider APIs.
        if (!window.firebaseManager) {
            await this.waitForFirebaseManager();
        }

        // Clear all scoped movie caches only after FirebaseManager is ready.
        // This keeps the instant snapshot, local movie cache, and reverse
        // mapping cache cleanup in one reliable sequence.
        if (clearMovieCache && movieId) {
            await this.clearMovieCacheForMovie(movieId);
            const cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete('clearMovieCache');
            window.history.replaceState({}, document.title, cleanUrl.toString());
        }

        this.loadCardRatingsSnapshot();
        const authPromise = firebaseManager.waitForAuthReady(15000);
        const canSpeculate = !firebaseManager.isAuthReady || firebaseManager.isAuthenticated();
        const cachePromise = movieId && canSpeculate
            ? this.loadSpeculativeCachedMovie(movieId)
            : Promise.resolve(null);
        await authPromise;
        this.perf?.mark('md:auth-ready');
        if (!firebaseManager.isAuthReady && !firebaseManager.isAuthenticated()) {
            this.authDecision = 'unresolved';
            throw createAppError('GENERIC_LOAD_ERROR', {
                retryable: true,
                userMessage: 'Не удалось восстановить вход. Проверьте соединение и повторите загрузку.',
                context: { operation: 'movie-details-auth-timeout' }
            });
        }
        
        const isAuth = firebaseManager.isAuthenticated();
        if (!isAuth) {
            this.authDecision = 'guest';
            this.perf?.setScenarioHint('guest');
            this.page.showError(createAppError('AUTH_REQUIRED', {
                category: 'auth',
                retryable: false,
                context: { operation: 'movie-details-auth-gate' }
            }));
            this.perf?.complete();
            return;
        }
        
        this.authDecision = 'authenticated';
        this.authVerified = true;
        this.currentUser = firebaseManager.getCurrentUser();
        this.setProtectedControlsEnabled(true);

        if (resolveTmdbId) {
            await this.resolveHomeMovieRoute(urlParams);
            return;
        }

        if (movieId) {
            const speculativeMovie = await cachePromise;
            const cachedLoaded = Boolean(speculativeMovie);
            if (await this.openSupersedingFilm(movieId, speculativeMovie)) return;
            await this.loadMovieById(movieId, !cachedLoaded, cachedLoaded, {
                prefetchedCachedMovie: speculativeMovie,
                prefetchedCacheResolved: this.speculativeCacheResolved && Boolean(speculativeMovie),
                forceRefresh: clearMovieCache
            });
            this.initPlayerRegistry();
            if (this.selectedMovie) {
                this.preloadAllPlayers(movieId);
                void this.probeSourceAvailability(movieId);
                this.perf?.complete();
            }
            if (this.pendingTorrentDownloadRoute) {
                this.startPendingTorrentDownloadRoute();
            } else if (autoplay && this.selectedMovie) {
                setTimeout(() => this.handleWatchClick(), 500);
            }
        } else {
            this.page.showError(createAppError('MOVIE_NOT_FOUND', {
                category: 'not-found',
                retryable: false,
                context: { operation: 'movie-details-route' }
            }));
        }
    }

    async clearMovieCacheForMovie(movieId) {
        const normalizedId = String(Number(movieId));
        if (!normalizedId || normalizedId === 'NaN' || normalizedId === '0') return;

        try {
            localStorage.removeItem(`kp_movie_${normalizedId}`);
        } catch (error) {
            console.warn('[MovieDetails] Failed to clear instant movie cache:', error);
        }

        try {
            const movieCacheService = window.firebaseManager?.getMovieCacheService?.();
            await movieCacheService?.removeLocalMovieCache?.(normalizedId);
        } catch (error) {
            console.warn('[MovieDetails] Failed to clear local movie cache:', error);
        }

        try {
            const idMappingService = window.firebaseManager?.getIdMappingService?.();
            const removedMappings = await idMappingService?.clearMappingForKinopoiskId?.(normalizedId, 'movie');
            console.info('[MovieDetails] Cleared movie cache for KP ID:', normalizedId, {
                removedMappings: removedMappings || 0
            });
        } catch (error) {
            console.warn('[MovieDetails] Failed to clear reverse mapping cache:', error);
        }
    }

    /**
     * Leaves a record that only borrowed this film's external ID for the film itself,
     * where its ratings are.
     * @returns {Promise<boolean>} Whether the page is being replaced
     */
    async openSupersedingFilm(movieId, cachedMovie) {
        const idMapping = firebaseManager.getIdMappingService?.();
        if (!cachedMovie || typeof idMapping?.findSupersedingKinopoiskId !== 'function') return false;
        try {
            const canonicalId = await this.withMovieLoadDeadline(idMapping.findSupersedingKinopoiskId(cachedMovie, {
                kinopoiskService: firebaseManager.getKinopoiskService?.()
            }));
            const url = new URL(window.location.href);
            if (!canonicalId || url.searchParams.get('movieId') !== String(movieId)) return false;
            await this.clearMovieCacheForMovie(movieId);
            url.searchParams.set('movieId', String(canonicalId));
            window.location.replace(url.toString());
            return true;
        } catch (error) {
            console.warn('[MovieDetails] Could not check the film identity:', error);
            return false;
        }
    }

    showHomeResolutionState(title) {
        const titleElement = this.elements.loadingState?.querySelector('.loading-title');
        const textElement = this.elements.loadingState?.querySelector('.loading-text');
        if (titleElement) titleElement.textContent = `Ищем «${title}» в Kinopoisk`;
        if (textElement) textElement.textContent = 'Подбираем карточку фильма…';
        this.page.showLoader();
    }

    homeRouteItem(urlParams) {
        return {
            tmdbId: Number(urlParams.get('resolveTmdbId')),
            name: urlParams.get('title') || '',
            alternativeName: urlParams.get('originalTitle') || '',
            searchTitle: urlParams.get('searchTitle') || '',
            year: Number(urlParams.get('year')) || null,
            mediaType: urlParams.get('mediaType') || 'movie',
            isTmdbOnly: true
        };
    }

    replaceWithCanonicalHomeRoute({ tmdbId, name, year, mediaType }, kinopoiskId) {
        const nextParams = new URLSearchParams({
            movieId: String(kinopoiskId),
            tmdbId: String(tmdbId),
            source: 'home-tmdb-only',
            title: name,
            year: year ? String(year) : '',
            mediaType
        });
        window.history.replaceState({}, '', chrome.runtime.getURL(
            `src/pages/movie-details/movie-details.html?${nextParams.toString()}`
        ));
    }

    /** @returns {Promise<number|null>} The film's ID when this browser already knows it. */
    async openKnownHomeMovieRoute(urlParams) {
        if (urlParams.has('retry') || typeof HomeMovieNavigationService === 'undefined') return null;
        try {
            const item = this.homeRouteItem(urlParams);
            const kinopoiskId = await new HomeMovieNavigationService().findKnownMapping(item);
            if (kinopoiskId) this.replaceWithCanonicalHomeRoute(item, kinopoiskId);
            return kinopoiskId;
        } catch (error) {
            console.warn('[MovieDetails] Local Home route lookup failed:', error);
            return null;
        }
    }

    async resolveHomeMovieRoute(urlParams) {
        const item = this.homeRouteItem(urlParams);
        const { tmdbId, name: title, year, mediaType } = item;

        try {
            if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
                throw new Error('Некорректный TMDB ID');
            }
            if (typeof HomeMovieNavigationService === 'undefined') {
                throw new Error('Сервис сопоставления фильма не загружен');
            }

            console.log('[MovieDetails] Resolving Home TMDB-only route:', {
                tmdbId,
                title,
                year,
                mediaType
            });

            const resolver = new HomeMovieNavigationService({
                kinopoiskService: firebaseManager.getKinopoiskService()
            });
            // A search that did not finish may succeed on a retry; a finished
            // search without a card will only repeat itself, so the two are
            // reported apart.
            const resolved = await this.withMovieLoadDeadline(resolver.resolve(item, {
                forceRetry: urlParams.has('retry'),
                reportFailure: true
            }));
            if (resolved?.failed) {
                throw createAppError('KINOPOISK_UNAVAILABLE', {
                    category: 'provider',
                    retryable: true,
                    message: `Поиск в Kinopoisk не завершился (${resolved.reason || 'UNKNOWN'})`,
                    context: { operation: 'home-movie-resolution', reason: resolved.reason || null }
                });
            }
            const kinopoiskId = Number(resolved?.kinopoiskId || resolved?.movieId);
            if (!Number.isSafeInteger(kinopoiskId) || kinopoiskId <= 0) {
                throw createAppError('KINOPOISK_NOT_FOUND', {
                    category: 'not-found',
                    retryable: false,
                    message: `Точная карточка фильма в Kinopoisk не найдена (TMDB ${mediaType}:${tmdbId})`,
                    context: { operation: 'home-movie-resolution', tmdbId, mediaType }
                });
            }

            console.log('[MovieDetails] Home TMDB-only route resolved:', {
                tmdbId,
                kinopoiskId
            });
            // Keep the existing details controller and loader alive. A full
            // location.replace() would initialize MovieDetails a second time
            // and show a second generic loading screen.
            this.replaceWithCanonicalHomeRoute(item, kinopoiskId);
            await this.loadMovieById(kinopoiskId, false, false);
            this.initPlayerRegistry();
            if (this.selectedMovie) {
                this.preloadAllPlayers(kinopoiskId);
                this.perf?.complete();
                this.startPendingTorrentDownloadRoute?.();
            }
        } catch (error) {
            console.warn('[MovieDetails] Home TMDB-only route failed:', error);
            this.page.showError(error, {
                context: {
                    operation: 'home-movie-resolution',
                    title: title || null,
                    category: 'provider'
                }
            });
        }
    }

    async loadSpeculativeCachedMovie(movieId) {
        this.perf?.mark('md:speculative-cache-start');
        try {
            const currentUrlMovieId = new URLSearchParams(window.location.search).get('movieId');
            if (String(currentUrlMovieId) !== String(movieId)) return null;

            let localMovie = null;
            try {
                const localData = localStorage.getItem(`kp_movie_${movieId}`);
                if (localData) localMovie = JSON.parse(localData);
                // A record without a title would paint as an unknown film.
                if (!String(localMovie?.name || '').trim()) localMovie = null;
            } catch (error) {
                console.warn('MovieDetails: Failed reading speculative local cache:', error);
            }

            let movie = localMovie;
            if (localMovie) {
                // Paint immediately, then check browser-local metadata for a richer DTO.
                this.speculativeMovie = localMovie;
                await this.displayMovieDetails(localMovie);
            }

            const movieCacheService = firebaseManager.getMovieCacheService?.();
            const publicCachedMovie = movieCacheService
                ? await movieCacheService.getCachedMovie(movieId, { localOnly: true }) : null;
            if (!movie && publicCachedMovie) movie = publicCachedMovie;
            if (localMovie && publicCachedMovie && this.shouldUpgradeSpeculativeMovie(localMovie, publicCachedMovie)) {
                movie = publicCachedMovie;
                if (this.authDecision !== 'guest') {
                    this.speculativeMovie = publicCachedMovie;
                    await this.displayMovieDetails(publicCachedMovie);
                }
            }
            this.speculativeCacheResolved = true;

            if (!movie || this.authDecision === 'guest') {
                this.perf?.mark('md:speculative-cache-ready');
                return null;
            }
            if (String(new URLSearchParams(window.location.search).get('movieId')) !== String(movieId)) return null;

            this.speculativeMovie ||= movie;
            this.perf?.setScenarioHint(movie === localMovie ? 'instantLocalStorage' : 'movieCacheHit');
            // Stale metadata remains a usable visual fallback while providers refresh it.
            if (movieCacheService?.isMetadataCacheValid && !movieCacheService.isMetadataCacheValid(movie)) {
                movie = { ...movie, _cacheExpired: true };
            }
            if (!localMovie) await this.displayMovieDetails(movie);
            this.perf?.mark('md:speculative-cache-ready');
            this.perf?.mark('md:speculative-rendered');
            return movie;
        } catch (error) {
            console.warn('[MovieDetails] Speculative cache read failed:', error);
            this.speculativeCacheResolved = true;
            return null;
        }
    }

    shouldUpgradeSpeculativeMovie(localMovie, cachedMovie) {
        try {
            if (JSON.stringify(localMovie) === JSON.stringify(cachedMovie)) return false;
        } catch { /* Compare by freshness/schema below */ }
        const localTime = new Date(localMovie?.lastUpdated || 0).getTime();
        const cachedTime = new Date(cachedMovie?.lastUpdated || 0).getTime();
        if (cachedTime > localTime) return true;
        const score = (movie) => Number(Boolean(movie?.tmdbId || movie?.identity?.tmdbId || movie?.externalId?.tmdb))
            + Number(Boolean(movie?.logoUrl))
            + Number(Boolean(movie?._meta));
        return score(cachedMovie) > score(localMovie);
    }

    async waitForFirebaseManager() {
        await new Promise((resolve) => {
            if (window.firebaseManager && window.firebaseManager.isInitialized) {
                resolve();
                return;
            }
            
            const onReady = () => {
                clearInterval(checkInterval);
                window.removeEventListener('firebaseManagerReady', onReady);
                resolve();
            };
            window.addEventListener('firebaseManagerReady', onReady);
            
            let attempts = 0;
            const checkInterval = setInterval(() => {
                attempts++;
                if (window.firebaseManager && window.firebaseManager.isInitialized) {
                    clearInterval(checkInterval);
                    window.removeEventListener('firebaseManagerReady', onReady);
                    resolve();
                }
                if (attempts >= 50) {
                    clearInterval(checkInterval);
                    window.removeEventListener('firebaseManagerReady', onReady);
                    resolve();
                }
            }, 100);
        });
        if (!window.firebaseManager?.isInitialized) {
            throw new Error('Не удалось запустить сервис загрузки. Повторите попытку.');
        }
    }

    goBackToSearch() {
        if (this.isEmbedded && window.parent !== window) return;
        // Try to go back in history, otherwise go to search page
        if (window.history.length > 1) {
            window.history.back();
        } else {
            window.location.href = chrome.runtime.getURL('src/pages/search/search.html');
        }
    }

    async loadMovieById(movieId, shouldShowLoading = true, skipRender = false, options = {}) {
        const pageContext = this.beginPageGeneration(movieId);
        let loadActive = true;
        let personalStateStarted = false;
        const startPersonalState = () => {
            if (personalStateStarted || !this.authVerified || !this.currentUser
                || !this.isPageContextCurrent(pageContext)
                || String(this.selectedMovie?.kinopoiskId) !== String(movieId)) return;
            personalStateStarted = true;
            void this.loadPersonalState(movieId);
        };
        this.perf?.mark('md:aggregation-start');
        try {
            if (shouldShowLoading) {
                this.page.showLoader();
                if (this.elements.movieDetailsContainer) {
                    this.elements.movieDetailsContainer.innerHTML = '';
                }
            }
            
            const mediaAggregator = (typeof firebaseManager !== 'undefined' && firebaseManager.getMediaAggregatorService)
                ? firebaseManager.getMediaAggregatorService()
                : (typeof MediaAggregatorService !== 'undefined' ? new MediaAggregatorService({
                    kinopoiskService: firebaseManager?.getKinopoiskService?.(),
                    tmdbService: firebaseManager?.getTMDBService?.(),
                    idMappingService: firebaseManager?.getIdMappingService?.(),
                    movieCacheService: firebaseManager?.getMovieCacheService?.()
                }) : null);

            const kinopoiskService = firebaseManager.getKinopoiskService();
            const movieCacheService = firebaseManager.getMovieCacheService();
            const params = new URLSearchParams(window.location.search);

            let movie = options.prefetchedCacheResolved ? (options.prefetchedCachedMovie || null) : null;
            startPersonalState();
            if (mediaAggregator) {
                try {
                    movie = await this.withMovieLoadDeadline(mediaAggregator.getMovieDetails(movieId, {
                        title: params.get('title') || '',
                        year: params.get('year') || '',
                        candidateTmdbId: params.get('tmdbId') || '',
                        mediaType: params.get('mediaType') || 'movie',
                        skipKinopoiskApi: params.get('source') === 'home-tmdb-only',
                        prefetchedCachedMovie: options.prefetchedCachedMovie || null,
                        prefetchedCacheResolved: options.prefetchedCacheResolved === true,
                        forceRefresh: options.forceRefresh === true,
                        onBaseMovie: baseMovie => {
                            if (!loadActive || !this.isPageContextCurrent(pageContext) || this.selectedMovie) return;
                            skipRender = true;
                            void this.displayMovieDetails(baseMovie).then(startPersonalState).catch(error => {
                                console.warn('[MovieDetails] Base metadata render failed:', error);
                            });
                        }
                    }));

                    if (!this.isPageContextCurrent(pageContext)) return;

                    this.logFranchiseDebug('E_MOVIE_RECEIVED', {
                        kinopoiskId: movie?.kinopoiskId,
                        tmdbId: movie?.tmdbId || movie?.identity?.tmdbId || movie?.externalId?.tmdb || null,
                        collection: movie?.collection || null,
                        skipRender
                    });

                    // The instant localStorage paint can contain an older KP-only DTO.
                    // If aggregation recovers a verified TMDB identity, force one full
                    // rerender so the healed metadata is visible without a page reload.
                    const renderedTmdbId = Number(
                        this.selectedMovie?.tmdbId ||
                        this.selectedMovie?.identity?.tmdbId ||
                        this.selectedMovie?.externalId?.tmdb
                    ) || null;
                    const resolvedTmdbId = Number(
                        movie?.tmdbId ||
                        movie?.identity?.tmdbId ||
                        movie?.externalId?.tmdb
                    ) || null;
                    const renderedLogoUrl = this.selectedMovie?.logoUrl || null;
                    const resolvedLogoUrl = movie?.logoUrl || null;
                    if (
                        skipRender &&
                        (
                            (resolvedTmdbId && renderedTmdbId !== resolvedTmdbId) ||
                            (resolvedLogoUrl && renderedLogoUrl !== resolvedLogoUrl) ||
                            MovieDetailsManager.fillsRenderGaps(this.selectedMovie, movie)
                        )
                    ) {
                        skipRender = false;
                    }
                } catch (aggErr) {
                    if (!this.isPageContextCurrent(pageContext)) return;
                    console.warn('[MovieDetails] MediaAggregator failed, retaining cached metadata:', aggErr);
                    movie ||= options.prefetchedCachedMovie;
                    if (!movie && String(this.selectedMovie?.kinopoiskId) === String(movieId)) {
                        movie = this.selectedMovie;
                    }
                    // Aggregation already attempted the providers. Do not repeat the
                    // same failing request through the legacy compatibility path.
                    if (!movie) throw aggErr;
                }
            }

            if (!movie) {
                movie = await this.withMovieLoadDeadline(movieCacheService.getCachedMovie(movieId));
                if (!this.isPageContextCurrent(pageContext)) return;
                const hasDetailedInfo = Utils.hasDetailedMovieInfo(movie);
                
                if (!movie || !hasDetailedInfo) {
                    try {
                        const freshMovie = await this.withMovieLoadDeadline(kinopoiskService.getMovieById(movieId, {
                            cachedMovie: movie,
                            title: params.get('title') || '',
                            year: params.get('year') || ''
                        }));
                        if (!this.isPageContextCurrent(pageContext)) return;
                        if (freshMovie) {
                            movie = freshMovie;
                            void Promise.resolve().then(() => movieCacheService.cacheMovie(freshMovie))
                                .catch(error => console.warn('[MovieDetails] Cache write failed:', error));
                            skipRender = false;
                        }
                    } catch (apiError) {
                        console.warn('[MovieDetails] Could not fetch detailed movie from API:', apiError);
                        if (!movie) {
                            try {
                                const localKey = `kp_movie_${movieId}`;
                                const localData = localStorage.getItem(localKey);
                                if (localData) {
                                    movie = JSON.parse(localData);
                                }
                            } catch (storageErr) {
                                console.warn('[MovieDetails] Failed reading fallback cache:', storageErr);
                            }
                        }
                        if (!movie) {
                            throw apiError;
                        }
                    }
                }
            }
            
            if (!movie) {
                throw new Error('Movie not found');
            }

            this.perf?.mark('md:aggregation-ready');
            if (!this.isPageContextCurrent(pageContext)) return;
            
            // Parse awards in background; awards kept before every ceremony was read
            // (only the Oscar and the Golden Globe) are read again once.
            if (!movie.awards || movie.awards.length === 0 || MovieDetailsManager.awardsNeedRefresh(movie)) {
                this.loadAwardsInBackground(movieId, movie, pageContext);
            }
            
            if (!this.isPageContextCurrent(pageContext)) return;
            if (!movie.frames || movie.frames.length === 0) {
                this.loadFramesInBackground(movieId, movie, pageContext, kinopoiskService);
            }
            if (this.broadcastEpisode) this.hydrateBroadcastSelection(movie);
            this.preloadSources(movie);

            if (skipRender) {
                // Cached content is already displayed. Just silently update the internal state
                // so that user actions (rate, bookmark) use the freshest data.
                this.selectedMovie = movie;
                this.patchFranchiseSection(movie);
                this.patchRelatedRelations(movie);
                this.patchActorsTab?.(movie);

            } else {
                await this.displayMovieDetails(movie);
            }
            if (skipRender) this.startPostRenderEnrichment(movie, this.capturePageContext(movie));
            // Personal state is intentionally post-render. Keeping this at the end of
            // every movie load also covers explicit refreshes after rating/bookmark actions.
            if (!personalStateStarted && this.authVerified && this.currentUser && this.selectedMovie) this.loadPersonalState(movieId);
        } catch (error) {
            if (!this.isPageContextCurrent(pageContext)) return;
            console.error('Error loading movie:', error);
            this.page.showError(error, {
                context: {
                    operation: 'movie-details-load',
                    movieId,
                    category: 'provider'
                }
            });
        } finally {
            loadActive = false;
            if (this.isPageContextCurrent(pageContext)) {
                this.page.hideLoader();
            }

        }
    }

    /**
     * True when the complete movie has visible data the rendered (base or cached)
     * movie lacked: backdrop, series type/seasons or provider ratings. The first
     * paint after a cold start often comes from such a partial DTO, and without a
     * rerender those parts stayed empty until the page was reloaded.
     */
    static fillsRenderGaps(rendered, complete) {
        if (!rendered || !complete) return false;
        const hasBackdrop = movie => /^https?:/.test(String(movie?.backdropUrl || movie?.backdrop || ''));
        const isSeries = movie => Boolean(movie?.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie?.type));
        const seasonCount = movie => Math.max(movie?.seasons?.length || 0, movie?.seasonsInfo?.length || 0);
        const rating = (movie, key) => Number(movie?.rating?.[key] || movie?.[`${key}Rating`] || 0);
        return (hasBackdrop(complete) && !hasBackdrop(rendered))
            || (isSeries(complete) && !isSeries(rendered))
            || (seasonCount(complete) > 0 && seasonCount(rendered) === 0)
            || (rating(complete, 'kp') > 0 && rating(rendered, 'kp') <= 0)
            || (rating(complete, 'imdb') > 0 && rating(rendered, 'imdb') <= 0);
    }

    /**
     * True when the movie's awards were parsed by an older AwardsParsingService, which
     * kept only the Oscar and the Golden Globe and no people or films.
     */
    static awardsNeedRefresh(movie) {
        const current = typeof AwardsParsingService !== 'undefined' ? Number(AwardsParsingService.SCHEMA_VERSION) || 0 : 0;
        return Array.isArray(movie?.awards) && movie.awards.length > 0 && Number(movie.awardsSchema || 0) < current;
    }

    async withMovieLoadDeadline(work, timeoutMs = 25000) {
        let timer;
        try {
            return await Promise.race([
                work,
                new Promise((resolve, reject) => {
                    timer = setTimeout(() => reject(createAppError('GENERIC_LOAD_ERROR', {
                        retryable: true,
                        userMessage: 'Загрузка фильма заняла слишком много времени. Повторите попытку.',
                        context: { operation: 'movie-details-timeout' }
                    })), timeoutMs);
                })
            ]);
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * Update only the frames section without a full re-render
     */
    updateFramesSection(movie) {
        if (!movie) return;
        const framesHTML = this.createMovieFramesSection(movie);
        if (!framesHTML) return;

        const framesContainer = this.elements.movieDetailsContainer?.querySelector('.movie-frames-section');
        if (framesContainer) {
            const temp = document.createElement('div');
            temp.innerHTML = framesHTML;
            if (temp.firstElementChild) {
                framesContainer.replaceWith(temp.firstElementChild);
            }
        } else {
            const descriptionSection = this.elements.movieDetailsContainer?.querySelector('.movie-detail-description');
            if (descriptionSection) {
                const userRatingsSection = descriptionSection.querySelector('#userRatingsSection');
                const temp = document.createElement('div');
                temp.innerHTML = framesHTML;
                const newSection = temp.firstElementChild;
                if (newSection) {
                    if (userRatingsSection) {
                        descriptionSection.insertBefore(newSection, userRatingsSection);
                    } else {
                        descriptionSection.appendChild(newSection);
                    }
                }
            }
        }
        this.bindMovieFrameInteractions();
    }

    async loadAwardsInBackground(movieId, movie, pageContext = this.capturePageContext(movie)) {
        try {
            const awardsParser = new AwardsParsingService();
            const awards = this.perf
                ? await this.perf.trackRequest('AWARDS', { purpose: 'awards-fallback' }, () => awardsParser.getAwards(movieId))
                : await awardsParser.getAwards(movieId);

            if (!this.isPageContextCurrent(pageContext)) return;

            if (awards && awards.length > 0) {
                movie.awards = awards;
                movie.awardsSchema = AwardsParsingService.SCHEMA_VERSION;
                this.updateAwardsUI(awards, movie);

                // Update cache if available
                if (firebaseManager && firebaseManager.getMovieCacheService) {
                    const movieCacheService = firebaseManager.getMovieCacheService();
                    await movieCacheService.cacheMovie(movie);
                }
            }
        } catch (e) {
            console.warn('Background awards fetch failed', e);
        }
    }

    /**
     * Who won the categories this movie lost, from the Kinopoisk ceremony pages. A
     * ceremony page is large, so one is read only when its card scrolls into view on the
     * Awards tab (a hidden tab or a folded card never does). The same page also names the
     * person a category went to when the film's own page did not.
     */
    observeAwardGroups(movie, pageContext = this.capturePageContext(movie)) {
        this._awardGroupObserver?.disconnect();
        this._awardGroupObserver = null;
        const pane = typeof document !== 'undefined' && typeof document.getElementById === 'function'
            ? document.getElementById('tab-awards')
            : null;
        if (!pane?.querySelectorAll || !Array.isArray(movie?.awards) || typeof AwardsParsingService === 'undefined') return;

        const groups = [...pane.querySelectorAll('.award-group')]
            .filter(group => group.querySelector('.award-row[data-award-win="false"][data-award-nomination-url]'));
        if (!groups.length) return;
        if (typeof IntersectionObserver !== 'function') {
            groups.forEach(group => void this.hydrateAwardGroup(movie, group, pageContext));
            return;
        }
        const observer = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (!entry.isIntersecting) return;
                observer.unobserve(entry.target);
                void this.hydrateAwardGroup(movie, entry.target, pageContext);
            });
        }, { rootMargin: '200px 0px' });
        groups.forEach(group => observer.observe(group));
        this._awardGroupObserver = observer;
    }

    async hydrateAwardGroup(movie, group, pageContext) {
        try {
            const parser = this._awardsParser || (this._awardsParser = new AwardsParsingService());
            const movieId = String(movie.kinopoiskId || movie.id || '');
            const rows = [...group.querySelectorAll('.award-row[data-award-index][data-award-nomination-url]')];
            await Promise.all(rows.map(async row => {
                const index = Number(row.getAttribute('data-award-index'));
                const award = movie.awards[index];
                if (!award?.nominationUrl || award.categoryResolved) return;
                const category = await parser.getCategoryInfo(award.nominationUrl);
                if (!category || !this.isPageContextCurrent(pageContext)) return;

                if (!award.recipients?.length) {
                    const ownEntries = award.win === true
                        ? [category.winner].filter(entry => entry && entry.filmIds.includes(movieId))
                        : category.nominees.filter(entry => entry.filmIds.includes(movieId));
                    const people = ownEntries.map(entry => entry.person).filter(Boolean);
                    if (people.length) award.recipients = people.map(name => ({ name, kinopoiskId: null }));
                }
                if (award.win !== true && category.winner && !category.winner.filmIds.includes(movieId)) {
                    award.categoryWinner = category.winner.label;
                }
                award.categoryResolved = true;
                if (row.isConnected && typeof AwardsList !== 'undefined') {
                    row.outerHTML = AwardsList.renderRow(award, index, { mode: 'film', i18n });
                }
            }));
        } catch (error) {
            console.warn('Award category winners lookup failed', error);
        }
    }

    updateAwardsUI(awards, movie = this.selectedMovie) {
        // Update tab content
        const tabPane = document.getElementById('tab-awards');
        if (tabPane) {
            tabPane.innerHTML = this.renderAwardsTab(awards);
            if (movie) this.observeAwardGroups(movie);
        }

        // Update tab button state
        const tabBtn = document.querySelector('.tab-btn[data-tab="awards"]');
        if (tabBtn) {
            if (awards && awards.length > 0) {
                tabBtn.classList.remove('disabled');
                tabBtn.removeAttribute('disabled');
            } else {
                tabBtn.classList.add('disabled');
                tabBtn.setAttribute('disabled', 'true');
            }
        }
    }

    // ─── Announce Modal ────────────────────────────────────────────────────────

    showAnnounceModal(movie) {
        const modal = document.getElementById('announceModal');
        if (!modal) return;

        // Заполнить превью
        const poster = document.getElementById('announcePreviewPoster');
        if (poster) poster.src = movie.posterUrl || '';

        const title = movie.name || movie.alternativeName || '';
        const titleEl = document.getElementById('announcePreviewTitle');
        if (titleEl) titleEl.textContent = title;

        const yearEl = document.getElementById('announcePreviewYear');
        if (yearEl) yearEl.textContent = movie.year ? `${movie.year} г.` : '';

        const rawDesc = movie.description || '';
        const shortDesc = rawDesc.length > 200 ? rawDesc.slice(0, 200) + '...' : rawDesc;
        const descEl = document.getElementById('announcePreviewDesc');
        if (descEl) descEl.textContent = shortDesc;

        // Дефолтные дата/время — завтра в 12:00
        const now = new Date();
        now.setDate(now.getDate() + 1);
        now.setHours(12, 0, 0, 0);

        const defaultDateStr = now.toISOString().split('T')[0];
        const defaultTimeStr = '12:00';

        const dateInput = document.getElementById('announceDate');
        const timeInput = document.getElementById('announceTime');
        const dateContainer = document.getElementById('announceDateContainer');
        const timeContainer = document.getElementById('announceTimeContainer');

        if (dateContainer && !this._customDatePicker) {
            this._customDatePicker = new CustomDatePicker({
                container: dateContainer,
                targetInput: dateInput,
                initialValue: defaultDateStr
            });
        } else if (this._customDatePicker) {
            this._customDatePicker.setValue(defaultDateStr);
        }

        if (timeContainer && !this._customTimePicker) {
            this._customTimePicker = new CustomTimePicker({
                container: timeContainer,
                targetInput: timeInput,
                initialValue: defaultTimeStr
            });
        } else if (this._customTimePicker) {
            this._customTimePicker.setValue(defaultTimeStr);
        }

        // Привязать события формы (однократно через флаг)
        if (!this._announceEventsSetup) {
            this._announceEventsSetup = true;

            document.getElementById('closeAnnounceBtn')?.addEventListener('click', () => this.closeAnnounceModal());
            document.getElementById('cancelAnnounceBtn')?.addEventListener('click', () => this.closeAnnounceModal());
            document.getElementById('sendAnnounceBtn')?.addEventListener('click', () => this.sendAnnounce());
            document.getElementById('announceModal')?.addEventListener('mousedown', (e) => {
                if (e.target === document.getElementById('announceModal')) this.closeAnnounceModal();
            });
        }

        // Проверить доступность бота
        this.checkBotStatus();

        this.openAccessibleDialog(modal);
    }

    closeAnnounceModal() {
        this._customDatePicker?.close();
        this._customTimePicker?.close();
        const modal = document.getElementById('announceModal');
        if (modal) this.closeAccessibleDialog(modal);
    }

    async checkBotStatus() {
        const dot = document.getElementById('announceBotStatusDot');
        const text = document.getElementById('announceBotStatusText');
        if (!dot || !text) return;

        dot.className = 'announce-bot-status-dot';
        text.textContent = 'Проверка бота...';

        try {
            const response = await chrome.runtime.sendMessage({ type: 'CHECK_BOT_STATUS' });
            if (response?.ok) {
                dot.className = 'announce-bot-status-dot online';
                text.textContent = 'Бот онлайн';
            } else {
                dot.className = 'announce-bot-status-dot offline';
                text.textContent = 'Бот недоступен. Запустите telegram-bot/index.js';
            }
        } catch {
            dot.className = 'announce-bot-status-dot offline';
            text.textContent = 'Бот недоступен. Запустите telegram-bot/index.js';
        }
    }

    async sendAnnounce() {
        const movie = this.selectedMovie;
        if (!movie) return;

        const date = document.getElementById('announceDate')?.value;
        const time = document.getElementById('announceTime')?.value;

        if (!date || !time) {
            Utils.showToast('Укажите дату и время', 'warning');
            return;
        }

        const scheduledAt = new Date(`${date}T${time}`).getTime();
        if (isNaN(scheduledAt) || scheduledAt <= Date.now()) {
            Utils.showToast('Выберите дату и время в будущем', 'warning');
            return;
        }

        // Format exactly how it should be displayed, to prevent Vercel timezone shifts
        const [year, month, day] = date.split('-');
        const rawDateStr = `${day}.${month}.${year}, ${time}`;

        const button = document.getElementById('sendAnnounceBtn');
        if (button?.disabled) return;
        if (button) button.disabled = true;

        try {
            const outcome = await runAnnounce({
                movie: {
                    kinopoiskId: movie.kinopoiskId,
                    name: movie.name || movie.alternativeName || '',
                    year: movie.year || '',
                    posterUrl: movie.posterUrl || '',
                    description: movie.description || '',
                },
                date,
                time,
                scheduledAt,
                rawDateStr,
                settings: this.announceStampSettings,
                playScene: playAnnounceStamp,
                sendMessage: message => chrome.runtime.sendMessage(message),
                encodeImage: blobToStampImage,
                onHiddenResult: (result) => {
                    Utils.showToast(result.ok ? result.message : result.error, result.ok ? 'success' : 'error');
                    if (result.ok) this.closeAnnounceModal();
                }
            });
            if (outcome.status === 'sent') this.closeAnnounceModal();
        } catch (err) {
            console.error('[MovieDetails] Announce stamp scene error:', err);
            Utils.showToast('Не удалось показать анонс', 'error');
        } finally {
            if (button) button.disabled = false;
        }
    }

    // ──────────────────────────────────────────────────────────────────────────

    showContent() {
        this.page.showContent();
    }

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

    /** Load user-scoped state after base MovieDetails content is visible. */
    async loadPersonalState(movieId) {
        if (!this.currentUser || !this.selectedMovie || String(this.selectedMovie.kinopoiskId) !== String(movieId)) return;
        const pageContext = this.capturePageContext(this.selectedMovie);
        const uid = this.currentUser.uid;
        const hydrationVersion = (this.personalHydrationVersion || 0) + 1;
        this.personalHydrationVersion = hydrationVersion;
        const isCurrent = () => this.isPageContextCurrent(pageContext)
            && this.currentUser?.uid === uid
            && this.personalHydrationVersion === hydrationVersion;
        const snapshot = this.personalStateSnapshot;
        if (!snapshot || snapshot.uid !== uid || !this.isPageContextCurrent(snapshot.pageContext)) {
            this.personalStateSnapshot = { uid, pageContext };
        }
        const userService = firebaseManager.getUserService?.();
        const ratingService = firebaseManager.getRatingService?.();
        const canReadEpisodeRatings = typeof isSeriesMedia === 'function'
            && isSeriesMedia(this.selectedMovie)
            && Number.isInteger(Number(movieId))
            && Number(movieId) > 0;
        const seriesEpisodeRatingService = canReadEpisodeRatings
            ? firebaseManager.getSeriesEpisodeRatingService?.()
            : null;
        const favoriteService = firebaseManager.getFavoriteService?.();
        const read = async (category, purpose, loader) => {
            const request = this.perf?.requestStart(category, { purpose });
            try { return await loader(); } finally { this.perf?.requestEnd(request); }
        };
        const profilePromise = userService ? read('FIREBASE_PROFILE', 'post-render-profile', () => userService.getUserProfile(uid)) : Promise.resolve(null);
        const collectionsPromise = typeof CollectionService !== 'undefined'
            ? read('FIREBASE_COLLECTIONS', 'post-render-collections', async () => {
                this.collectionService ||= new CollectionService();
                return this.collectionService.getCollections();
            }) : Promise.resolve([]);
        const ratingPromise = ratingService ? read('FIREBASE_RATING', 'current-user-rating', () => ratingService.getRating(uid, movieId)) : Promise.resolve(null);
        const episodeRatingPromise = seriesEpisodeRatingService
            ? read('FIREBASE_RATING', 'series-episode-ratings', () => seriesEpisodeRatingService.getEpisodeRatings(uid, movieId))
            : Promise.resolve(null);
        const bookmarkPromise = favoriteService ? read('FIREBASE_BOOKMARK', 'current-user-bookmark', () => favoriteService.getBookmark(uid, movieId)) : Promise.resolve(null);
        // Each control owns its own completion. A slow collections/episode read
        // must not hold already available ratings or bookmarks behind a barrier.
        const apply = (promise, patch) => promise.then(value => {
            if (isCurrent()) patch(value);
        });
        const results = await Promise.allSettled([
            apply(profilePromise, profile => {
                const isAdmin = profile?.isAdmin === true;
                this.personalStateSnapshot.isAdmin = isAdmin;
                this.isAdmin = isAdmin;
                this.patchAdminControl(isAdmin, pageContext);
                this.perf?.mark('md:profile-ready');
                void Promise.resolve().then(() => chrome.storage.local.set({ cached_is_admin: isAdmin }))
                    .catch(() => { /* non-critical */ });
            }),
            apply(collectionsPromise, collections => {
                this.availableCollections = Array.isArray(collections) ? collections : [];
                this.personalStateSnapshot.collections = this.availableCollections;
                this.patchCollectionsMenu(this.selectedMovie, pageContext);
                this.perf?.mark('md:collections-ready');
            }),
            apply(ratingPromise, rating => {
                this.personalStateSnapshot.rating = rating;
                this.patchPersonalRating(rating, pageContext);
                this.perf?.mark('md:rating-state-ready');
            }),
            apply(bookmarkPromise, bookmark => {
                this.personalStateSnapshot.bookmark = bookmark;
                this.patchBookmarkState(bookmark, favoriteService, pageContext);
                this.perf?.mark('md:bookmark-state-ready');
            }),
            apply(episodeRatingPromise, episodeRatings => {
                this.personalStateSnapshot.episodeRatings = episodeRatings;
                delete this.personalStateSnapshot.episodePermissionDenied;
                if (episodeRatings) this.patchSeriesEpisodeRatings(episodeRatings, pageContext);
            }).catch(error => {
                if (isCurrent() && this.isEpisodeRatingsPermissionDenied(error)) {
                    this.personalStateSnapshot.episodePermissionDenied = true;
                    this.episodeRatingsPermissionDeniedMovieId = String(movieId);
                    this.updateSeriesEpisodeRatingUI();
                }
                throw error;
            })
        ]);
        results.filter(result => result.status === 'rejected').forEach(result => {
            console.warn('[MovieDetails] Personal state read failed:', result.reason);
        });
    }

    rehydratePersonalState(pageContext = this.capturePageContext()) {
        const snapshot = this.personalStateSnapshot;
        if (!snapshot || snapshot.uid !== this.currentUser?.uid
            || !this.authVerified || !this.isPageContextCurrent(snapshot.pageContext)
            || !this.isPageContextCurrent(pageContext)) return;
        if (Object.hasOwn(snapshot, 'isAdmin')) this.patchAdminControl(snapshot.isAdmin, pageContext);
        if (Object.hasOwn(snapshot, 'collections')) {
            this.availableCollections = snapshot.collections;
            this.patchCollectionsMenu(this.selectedMovie, pageContext);
        }
        if (Object.hasOwn(snapshot, 'rating')) this.patchPersonalRating(snapshot.rating, pageContext);
        if (Object.hasOwn(snapshot, 'bookmark')) {
            this.patchBookmarkState(snapshot.bookmark, null, pageContext);
        }
        if (snapshot.episodeRatings) this.patchSeriesEpisodeRatings(snapshot.episodeRatings, pageContext);
        if (snapshot.episodePermissionDenied) {
            this.episodeRatingsPermissionDeniedMovieId = pageContext.kinopoiskId;
            this.updateSeriesEpisodeRatingUI();
        }
    }

    async loadFramesInBackground(movieId, movie, pageContext, kinopoiskService) {
        try {
            const images = this.perf
                ? await this.perf.trackRequest('FRAMES', { purpose: 'movie-images' }, () => kinopoiskService.getMovieImages(movieId))
                : await kinopoiskService.getMovieImages(movieId);
            if (!this.isPageContextCurrent(pageContext)) return;
            if (images?.length) {
                movie.frames = images;
                this.updateFramesSection(movie);
            }
        } catch {
            // Frames are optional enrichment; base content remains usable.
        } finally {
            if (this.isPageContextCurrent(pageContext)) this.perf?.mark('md:frames-ready');
        }
    }

    renderAnnounceButton(movieId) {
        const id = this.escapeHtml ? this.escapeHtml(String(movieId ?? '')) : String(movieId ?? '');
        return `<button class="btn btn-lg announce-movie-btn" type="button" data-movie-id="${id}"><svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.562 8.248l-2.04 9.613c-.147.658-.537.818-1.084.508l-3-2.21-1.447 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12l-6.871 4.326-2.962-.924c-.643-.204-.657-.643.136-.953l11.566-4.46c.537-.194 1.006.131.907.607z"/></svg> Анонсировать</button>`;
    }

    patchAdminControl(isAdmin, pageContext) {
        if (!this.isPageContextCurrent(pageContext) || !this.authVerified) return;
        const actions = this.elements.movieDetailsContainer?.querySelector('.movie-actions-container');
        if (!actions) return;
        const existing = actions.querySelector('.announce-movie-btn');
        if (isAdmin && !existing) {
            actions.insertAdjacentHTML('beforeend', this.renderAnnounceButton(this.selectedMovie.kinopoiskId));
        } else if (!isAdmin && existing) existing.remove();
    }

    patchCollectionsMenu(movie, pageContext) {
        if (!this.isPageContextCurrent(pageContext)) return;
        const slot = this.elements.movieDetailsContainer?.querySelector('.mc-menu-collections-slot');
        if (slot) slot.innerHTML = this.renderCollectionsMenu(movie);
    }

    patchPersonalRating(rating, pageContext) {
        if (!this.isPageContextCurrent(pageContext)) return;
        const button = this.elements.movieDetailsContainer?.querySelector('.rate-movie-btn');
        this.currentPersonalRating = rating || null;
        if (button) {
            const score = this.getPersonalRatingDisplayValue(rating);
            if (score > 0) button.dataset.userRating = String(score);
            else delete button.dataset.userRating;
            const label = button.querySelector('.rate-movie-label');
            if (label) {
                label.textContent = score > 0
                    ? this.formatMovieDetailsText('movie_details.personal_rating', { rating: score })
                    : i18n.get('movie_details.rate_title');
            }
        }
        this.updateSeriesEpisodeRatingUI();
    }

    formatMovieDetailsText(key, values = {}) {
        let text = typeof i18n !== 'undefined' && i18n?.get ? i18n.get(key) : key;
        Object.entries(values).forEach(([name, value]) => {
            text = text.split('{' + name + '}').join(String(value));
        });
        return text;
    }

    getPersonalRatingDisplayValue(rating = this.currentPersonalRating) {
        return Number(rating?.rating) || 0;
    }

    hasEpisodeRatingAccess() {
        const movie = this.selectedMovie;
        return Boolean(this.currentUser
            && typeof isSeriesMedia === 'function'
            && isSeriesMedia(movie)
            && Number.isInteger(Number(movie?.kinopoiskId))
            && Number(movie.kinopoiskId) > 0
            && Number.isInteger(Number(movie?.tmdbId || movie?.externalId?.tmdb))
            && Number(movie.tmdbId || movie.externalId?.tmdb) > 0);
    }

    getEpisodeRatingKey(seasonNumber, episodeNumber) {
        if (typeof SeriesEpisodeRatingService === 'undefined') return null;
        try {
            return SeriesEpisodeRatingService.getEpisodeKey(seasonNumber, episodeNumber);
        } catch {
            return null;
        }
    }

    getEpisodeRatingFor(seasonNumber, episodeNumber) {
        const key = this.getEpisodeRatingKey(seasonNumber, episodeNumber);
        return key ? this.currentSeriesEpisodeRatings?.episodes?.[key] || null : null;
    }

    updateSeriesEpisodeRatingUI() {
        this.ensureEpisodeRatingControls();
        document.querySelectorAll('.episode-rating-control').forEach(control => {
            const score = Number(this.getEpisodeRatingFor(Number(control.dataset.seasonNumber), Number(control.dataset.episodeNumber))?.r) || 0;
            const choices = [...control.querySelectorAll('[data-action="episode-rating-choice"]')];
            choices.forEach(button => {
                const value = Number(button.dataset.rating);
                button.setAttribute('aria-checked', String(value === score));
                button.tabIndex = value === (score || 1) ? 0 : -1;
                button.classList.toggle('is-filled', value <= score);
                button.textContent = value <= score ? '★' : '☆';
                button.disabled = this.isEpisodeRatingMutationPending || control.dataset.released !== 'true';
            });
            const value = control.querySelector('.episode-rating-value');
            if (value) value.textContent = score ? `${score}/10` : '—';
            const remove = control.querySelector('[data-action="episode-rating-remove"]');
            if (remove) {
                remove.hidden = score === 0;
                remove.disabled = this.isEpisodeRatingMutationPending;
            }
        });
        document.querySelectorAll('.episode-column').forEach(column => {
            const mark = column.querySelector('[data-marker="rated"]');
            if (mark) mark.hidden = !this.getEpisodeRatingFor(Number(column.dataset.seasonNumber), Number(column.dataset.episodeNumber));
        });
        const card = document.querySelector('.episode-detail');
        const badge = card?.querySelector('.episode-user-rating-badge');
        if (badge) {
            const score = Number(this.getEpisodeRatingFor(Number(card.dataset.seasonNumber), Number(card.dataset.episodeNumber))?.r) || 0;
            badge.textContent = this.formatMovieDetailsText('movie_details.series_episode_user_badge', { rating: score });
            badge.hidden = !score;
        }
    }

    getEpisodeRatingControlAccess() {
        if (!this.currentUser) return 'guest';
        if (!this.hasEpisodeRatingAccess()) return 'unlinked';
        if (this.hasEpisodeRatingsPermissionDenied()) return 'unavailable';
        return 'ready';
    }

    ensureEpisodeRatingControls() {
        const slot = document.querySelector('.episode-rating-slot');
        const ep = this.seasonsBrowserEpisodes?.find(item => Number(item.episodeNumber) === this.seasonsBrowserEpisode);
        if (!slot || !ep) return;
        const existing = slot.querySelector('.episode-rating-control');
        if (existing?.dataset.access === this.getEpisodeRatingControlAccess()) return;
        slot.innerHTML = this.renderEpisodeRatingControl(ep, this.seasonsBrowserAirDate);
    }

    isEpisodeRatingsPermissionDenied(error) {
        return error?.code === 'permission-denied' || /permission-denied|insufficient permissions/i.test(String(error?.message || ''));
    }

    hasEpisodeRatingsPermissionDenied() {
        return Boolean(this.episodeRatingsPermissionDeniedMovieId)
            && String(this.episodeRatingsPermissionDeniedMovieId) === String(this.selectedMovie?.kinopoiskId);
    }

    patchSeriesEpisodeRatings(state, pageContext) {
        if (!this.isPageContextCurrent(pageContext)) return;
        this.episodeRatingsPermissionDeniedMovieId = null;
        this.currentSeriesEpisodeRatings = state || { exists: false, episodes: {} };
        this.updateSeriesEpisodeRatingUI();
    }

    isEpisodeReleasedForRating(episode, seasonAirDate = null) {
        const now = new Date();
        const episodeDate = episode?.airDate ? new Date(episode.airDate) : null;
        if (episodeDate && !Number.isNaN(episodeDate.getTime()) && episodeDate > now) return false;
        if (!episode?.airDate && seasonAirDate) {
            const seasonDate = new Date(seasonAirDate);
            if (!Number.isNaN(seasonDate.getTime()) && seasonDate > now) return false;
        }
        return true;
    }

    renderEpisodeRatingControl(episode, seasonAirDate = null) {
        const season = Number(episode.seasonNumber), number = Number(episode.episodeNumber);
        const access = this.getEpisodeRatingControlAccess();
        const opening = `<div class="episode-rating-control" data-access="${access}" data-season-number="${season}" data-episode-number="${number}" data-tmdb-episode-id="${Number(episode.tmdbEpisodeId) || 0}"`;
        if (access !== 'ready') {
            const message = i18n.get(`movie_details.${access === 'guest' ? 'series_episode_sign_in' : access === 'unlinked' ? 'series_episode_tmdb_only_hint' : 'series_episode_rules_error'}`);
            return `${opening}><span class="episode-rating-message">${this.escapeHtml(message)}</span></div>`;
        }
        const released = this.isEpisodeReleasedForRating(episode, seasonAirDate);
        const score = Number(this.getEpisodeRatingFor(season, number)?.r) || 0;
        return `${opening} data-released="${released}"><span class="episode-rating-label">${this.escapeHtml(i18n.get('movie_details.series_episode_your_rating'))}</span>
            <div class="episode-rating-scale" role="radiogroup" aria-label="${this.escapeHtml(this.formatMovieDetailsText('movie_details.series_episode_aria', { episode: `S${season}E${number}` }))}">${Array.from({ length: 10 }, (_, index) => {
                const value = index + 1;
                return `<button type="button" class="episode-rating-choice${value <= score ? ' is-filled' : ''}" data-action="episode-rating-choice" data-rating="${value}" role="radio" aria-label="${this.escapeHtml(this.formatMovieDetailsText('movie_details.series_episode_rate_value_aria', { rating: value }))}" aria-checked="${value === score}" tabindex="${value === (score || 1) ? 0 : -1}"${released ? '' : ' disabled'}>${value <= score ? '★' : '☆'}</button>`;
            }).join('')}</div><span class="episode-rating-value" aria-live="polite">${score ? `${score}/10` : '—'}</span>
            <span class="episode-rating-remove-slot"><button type="button" class="episode-rating-remove" data-action="episode-rating-remove" aria-label="${this.escapeHtml(i18n.get('movie_details.series_episode_remove_rating'))}"${score ? '' : ' hidden'}>×</button></span>
            ${released ? '' : `<span class="episode-rating-message">${this.escapeHtml(i18n.get('movie_details.series_episode_unreleased'))}</span>`}</div>`;
    }

    previewEpisodeStars(control, value) {
        control?.querySelectorAll('[data-action="episode-rating-choice"]').forEach(button => {
            const filled = Number(button.dataset.rating) <= value;
            button.classList.toggle('is-filled', filled);
            button.textContent = filled ? '★' : '☆';
        });
    }

    handleEpisodeRatingPointer(event) {
        const choice = event.target?.closest?.('[data-action="episode-rating-choice"]');
        const control = event.target?.closest?.('.episode-rating-control');
        if (!control) return;
        if (event.type === 'mouseover' && choice && !choice.disabled) this.previewEpisodeStars(control, Number(choice.dataset.rating));
        if (event.type === 'mouseout' && !control.contains(event.relatedTarget)) {
            this.previewEpisodeStars(control, Number(this.getEpisodeRatingFor(Number(control.dataset.seasonNumber), Number(control.dataset.episodeNumber))?.r) || 0);
        }
    }

    handleEpisodeRatingKeydown(event) {
        const control = event.target?.closest?.('.episode-rating-control');
        if (!control) return;
        const choices = [...control.querySelectorAll('[data-action="episode-rating-choice"]')];
        const index = choices.indexOf(event.target);
        if (index < 0 || event.target.disabled) return;
        const target = { ArrowLeft: Math.max(0, index - 1), ArrowDown: Math.max(0, index - 1), ArrowRight: Math.min(9, index + 1), ArrowUp: Math.min(9, index + 1), Home: 0, End: 9 }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        choices[target]?.focus();
        void this.changeEpisodeRating(choices[target], target + 1);
    }

    applyOptimisticEpisodeRating(seasonNumber, episodeNumber, rating) {
        const previousState = this.currentSeriesEpisodeRatings;
        const key = SeriesEpisodeRatingService.getEpisodeKey(seasonNumber, episodeNumber);
        const episodes = { ...(previousState?.episodes || {}) };
        if (rating === null) delete episodes[key];
        else episodes[key] = { r: rating, t: new Date() };
        this.currentSeriesEpisodeRatings = {
            ...(previousState || {}), exists: Object.keys(episodes).length > 0, episodes
        };
        return { previousState };
    }

    async changeEpisodeRating(button, rating) {
        if (!this.hasEpisodeRatingAccess() || this.isEpisodeRatingMutationPending) return;
        const pageContext = this.capturePageContext(this.selectedMovie);
        const control = button?.closest('.episode-rating-control');
        if (!control) return;
        if (rating !== null && control.dataset.released !== 'true') {
            Utils.showToast(i18n.get('movie_details.series_episode_unreleased'), 'warning');
            return;
        }
        const seasonNumber = Number(control.dataset.seasonNumber);
        const episodeNumber = Number(control.dataset.episodeNumber);
        const requestVersion = ++this.episodeRatingUiVersion;
        const previousPublicStats = this.publicEpisodeStats;
        const oldRating = Number(this.getEpisodeRatingFor(seasonNumber, episodeNumber)?.r) || null;
        const { previousState } = this.applyOptimisticEpisodeRating(seasonNumber, episodeNumber, rating);
        this.adjustPublicEpisodeScore(seasonNumber, episodeNumber, oldRating, rating);
        this.isEpisodeRatingMutationPending = true;
        this.updateSeriesEpisodeRatingUI();
        try {
            const service = firebaseManager.getSeriesEpisodeRatingService();
            const movieId = Number(this.selectedMovie.kinopoiskId);
            const common = {
                userId: this.currentUser.uid,
                movieId,
                tmdbId: Number(this.selectedMovie.tmdbId || this.selectedMovie.externalId?.tmdb) || null,
                tmdbEpisodeId: Number(control.dataset.tmdbEpisodeId) || null,
                seasonNumber,
                episodeNumber
            };
            const result = rating === null
                ? await service.removeEpisodeRating(common)
                : await service.setEpisodeRating({ ...common, rating });
            if (requestVersion !== this.episodeRatingUiVersion || !this.isPageContextCurrent(pageContext)) return;
            this.currentSeriesEpisodeRatings = result.state;
            Utils.showToast(i18n.get(rating === null ? 'movie_details.series_episode_removed' : 'movie_details.series_episode_saved'), 'success');
            if (rating !== null) await this.markRatedEpisodeWatched(movieId, seasonNumber, episodeNumber, pageContext);
        } catch (error) {
            if (requestVersion === this.episodeRatingUiVersion && this.isPageContextCurrent(pageContext)) {
                this.currentSeriesEpisodeRatings = previousState;
                this.publicEpisodeStats = previousPublicStats;
                this.refreshEpisodeCommunityUI();
            }
            if (this.isPageContextCurrent(pageContext)) {
                const permissionDenied = error?.code === 'permission-denied' || /permission|insufficient permissions/i.test(String(error?.message || ''));
                Utils.showToast(i18n.get(permissionDenied ? 'movie_details.series_episode_rules_error' : 'movie_details.series_episode_save_error'), 'error');
            }
        } finally {
            if (requestVersion === this.episodeRatingUiVersion && this.isPageContextCurrent(pageContext)) {
                this.isEpisodeRatingMutationPending = false;
                this.updateSeriesEpisodeRatingUI();
                control.querySelector(`[data-rating="${rating || 1}"]`)?.focus();
            }
        }
    }

    async markRatedEpisodeWatched(movieId, seasonNumber, episodeNumber, pageContext) {
        if (!this.currentUser || !this.isPageContextCurrent(pageContext)) return;
        const episodeKey = `${seasonNumber}:${episodeNumber}`;
        if (this.currentEpisodeHistory?.[episodeKey]) return;
        const key = `${this.pageGeneration || 0}:${movieId}:${episodeKey}`;
        this.ratedEpisodeWatchedLoads ||= new Map();
        if (this.ratedEpisodeWatchedLoads.has(key)) return this.ratedEpisodeWatchedLoads.get(key);
        const load = (async () => {
            try {
                if (!this.episodeHistoryService) throw new Error('Episode history service unavailable');
                const history = await this.episodeHistoryService.markCompleted(movieId, seasonNumber, episodeNumber, { source: 'MANUAL' });
                if (!this.isPageContextCurrent(pageContext)) return;
                this.currentEpisodeHistory = history;
                await this.refreshSeasonsProgress();
            } catch {
                if (this.isPageContextCurrent(pageContext)) Utils.showToast(i18n.get('movie_details.series_episode_watched_error'), 'warning');
            }
        })();
        this.ratedEpisodeWatchedLoads.set(key, load);
        try { await load; } finally {
            if (this.ratedEpisodeWatchedLoads.get(key) === load) this.ratedEpisodeWatchedLoads.delete(key);
        }
    }

    setProtectedControlsEnabled(enabled) {
        const container = this.elements.movieDetailsContainer;
        if (!container) return;
        container.querySelectorAll('.rate-movie-btn, [data-action="toggle-favorite"], [data-action="toggle-watching"], [data-action="toggle-watched"], [data-action="toggle-watchlist"], [data-action="toggle-collection"]').forEach(button => {
            button.disabled = !enabled;
            button.setAttribute('aria-disabled', String(!enabled));
        });
    }

    patchBookmarkState(bookmark, favoriteService, pageContext) {
        if (!this.isPageContextCurrent(pageContext)) return;
        this.updateButtonStates(bookmark);
        if (bookmark && favoriteService) {
            const hasPoster = !!(this.selectedMovie?.posterUrl || this.selectedMovie?.posterPath);
            if (hasPoster && (!bookmark.posterPath || bookmark.posterPath.trim() === '')) {
                favoriteService.addToFavorites(this.currentUser.uid, { ...this.selectedMovie, movieId: this.selectedMovie.kinopoiskId }, bookmark.status)
                    .catch(error => console.warn('[MovieDetails] Silent bookmark metadata enrichment failed:', error));
            }
        }
    }

    async displayMovieDetails(movie) {
        this.perf?.mark('md:render-start');
        if (this.recommendationsObserver) {
            this.recommendationsObserver.disconnect();
            this.recommendationsObserver = null;
        }
        if (this.franchiseObserver) {
            this.franchiseObserver.disconnect();
            this.franchiseObserver = null;
        }
        if (this.recommendationPosterObserver) {
            this.recommendationPosterObserver.disconnect();
            this.recommendationPosterObserver = null;
        }
        this.beginPageGeneration(movie?.kinopoiskId || movie?.id);
        const previousMovieKey = String(this.selectedMovie?.kinopoiskId || this.selectedMovie?.tmdbId || '');
        const nextMovieKey = String(movie?.kinopoiskId || movie?.tmdbId || '');
        const focusedControl = previousMovieKey === nextMovieKey
            && this.elements.movieDetailsContainer.contains?.(document.activeElement)
            ? document.activeElement : null;
        const focusedPrimaryClass = ['watch-movie-btn', 'rate-movie-btn', 'mc-menu-btn']
            .find(className => focusedControl?.classList?.contains(className));
        if (previousMovieKey && previousMovieKey !== nextMovieKey) {
            this.episodeRatingUiVersion += 1;
            this.isEpisodeRatingMutationPending = false;
            this.destroyPlayer();
            this.resetPlayerRegistry();
            this.currentSources = [];
            this.currentEpisodes = [];
            this.currentVideoUrl = '';
            this.videoModalMovie = null;
            this.isPlaying = false;
            this.currentPersonalRating = null;
            this.currentSeriesEpisodeRatings = {
                exists: false, episodes: {}
            };
            this.episodeRatingsPermissionDeniedMovieId = null;
        }

        this.selectedMovie = movie;
        this.updateDocumentMetadata(movie);
        if (this.broadcastEpisode) this.hydrateBroadcastSelection(movie);
        this.initPlayerRegistry(movie.kinopoiskId);
        void this.refreshMediaPlayerReadiness().then(() => {
            if (this.selectedMovie === movie) this.populateSourceSelector();
        });
        
        
        // Personal state starts after the base card is mounted. Neutral controls are
        // deterministic and are patched by loadPersonalState() when reads settle.
        const movieHTML = this.createDetailedMovieCard(movie, null, null);
        this.disconnectActorsGridObserver();
        const previousView = previousMovieKey === nextMovieKey ? this.captureRenderedView() : null;
        this.elements.movieDetailsContainer.innerHTML = movieHTML;
        this.bindMovieFrameInteractions();
        this.setupActorsGridVisibility();
        this.setupCharacterTranslation();
        this.setProtectedControlsEnabled(this.authVerified);
        void this.syncRandomPoolAction(movie);
        // «Показать остальные» on the Awards tab is handled by AwardsList itself.
        this.observeAwardGroups(movie);

        // Setup poster zoom listener
        const posterImg = this.elements.movieDetailsContainer.querySelector('.movie-detail-page-poster');
        if (posterImg && typeof window.ImageLightbox !== 'undefined') {
            posterImg.addEventListener('click', () => {
                window.ImageLightbox.show(posterImg.src);
            });
        }

        
        // Show content after everything is ready
        this.showContent();
        this.perf?.mark('md:first-content-rendered');
        this.rehydratePersonalState(this.capturePageContext(movie));
        if (focusedPrimaryClass) {
            this.elements.movieDetailsContainer.querySelector(`.${focusedPrimaryClass}`)?.focus({ preventScroll: true });
        }

        if (this.authVerified) this.startPostRenderEnrichment(movie, this.capturePageContext(movie));
        if (previousView) this.restoreRenderedView(previousView);
    }

    /**
     * What the viewer has on screen of this film, or null when nothing is painted yet.
     * Richer metadata of the same film replaces the markup, and the page must not look
     * as if it was opened again.
     */
    captureRenderedView() {
        const container = this.elements.movieDetailsContainer;
        if (!container?.querySelector?.('.movie-detail-page')) return null;
        return {
            tab: container.querySelector('.tab-btn.active[data-tab]')?.dataset?.tab || null,
            scrollY: window.scrollY
        };
    }

    /** Puts the open tab and the scroll position back, and skips the entry animations. */
    restoreRenderedView({ tab, scrollY }) {
        const container = this.elements.movieDetailsContainer;
        const button = tab && tab !== 'about'
            ? container.querySelector(`.tab-btn[data-tab="${tab}"]:not(.disabled)`) : null;
        const pane = button && container.querySelector(`#tab-${tab}`);
        if (pane) {
            container.querySelectorAll('.tab-btn[data-tab]').forEach(node => {
                const active = node === button;
                node.classList.toggle('active', active);
                node.setAttribute('aria-selected', String(active));
                node.tabIndex = active ? 0 : -1;
            });
            container.querySelectorAll('.tab-pane').forEach(node => node.classList.toggle('active', node === pane));
        }
        const entries = ['ui-fade-in', 'tabFadeIn'];
        container.getAnimations?.({ subtree: true })
            .filter(animation => entries.includes(animation.animationName))
            .forEach(animation => animation.finish());
        if (Number.isFinite(scrollY) && window.scrollY !== scrollY) window.scrollTo?.({ top: scrollY, behavior: 'instant' });
    }

    updateDocumentMetadata(movie) {
        const locale = i18n?.currentLocale || 'ru';
        document.documentElement.lang = locale;
        const title = (locale === 'en' && movie?.alternativeName) ? movie.alternativeName : (movie?.name || movie?.alternativeName || '');
        if (!title) return;
        const brand = (typeof i18n !== 'undefined' && i18n.get?.('app.name')) || 'Сеанс';
        document.title = movie?.year ? `${title} (${movie.year}) — ${brand}` : `${title} — ${brand}`;
    }

    startPostRenderEnrichment(movie, pageContext = this.capturePageContext(movie)) {
        if (!this.authVerified || !this.isPageContextCurrent(pageContext)) return;
        const movieId = String(movie?.kinopoiskId || '');
        if (movieId && this.postRenderEnrichmentMovieId === movieId) {
            // Same-movie renders replace the DOM while page generation deliberately
            // remains stable. Rebind visual owners to the replacement DOM without
            // duplicating their network subscriptions or provider work.
            this.rehydrateRatingsForCurrentRender(movieId);
            this.observeOrLoadRecommendations(movie);
            this.observeOrLoadFranchise(movie);
            this.rehydrateRenderEnrichments(movie, pageContext);
            this.startMissedEnrichments(movie, pageContext);
            return;
        }
        this.postRenderEnrichmentMovieId = movieId;
        this.renderEnrichmentSnapshot = { movieId };
        this.loadAndDisplayUserRatings(movie.kinopoiskId);

        // User/provider enrichments are intentionally unavailable to the
        // pre-auth speculative render and begin only after auth verification.
        this.loadSoundtrack(movie);

        // Provider ratings are independent from the user-rating listener and
        // must not block the initial MovieDetails render. Refresh them after
        // the base card is visible, then patch only the rating rail.
        this.loadProviderRatingsInBackground(movie, pageContext);

        // Phase 1I-B: Observe & load async recommendations (P2, non-blocking)
        this.observeOrLoadRecommendations(movie);

        // Observe & load async franchise collection (P2, non-blocking)
        this.observeOrLoadFranchise(movie);

        // Resolve & Render Trailer (TMDB Structured -> KP Structured -> Scraper Fallback)
        this.resolveAndRenderTrailer(movie);

        // The Numbers is a non-blocking personal-use enrichment. The cached
        // value renders immediately when available; a stale/missing snapshot
        // is refreshed without delaying the MovieDetails critical path.
        this.loadTheNumbersInBackground(movie, pageContext);
        
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        if (!isSeries) {
            void this.loadFilmResumeState(movie, pageContext);
        }
        if (isSeries) {
            this.renderEnrichmentSnapshot.seasonsRequested = true;
            this.resolveAndRenderSeasons(movie);

            // Phase 1G: Dynamic Freshness SWR for stale next episode
            if (this.isNextEpisodeStale(movie)) {
                this.revalidateDynamicData(movie);
            }
        }
    }

    /** Snapshot of render-bound enrichments for the current movie, or null after navigation. */
    getRenderEnrichmentSnapshot(movieId = this.selectedMovie?.kinopoiskId) {
        const snapshot = this.renderEnrichmentSnapshot;
        return snapshot && String(snapshot.movieId) === String(movieId || '') ? snapshot : null;
    }

    /**
     * Same-movie renders (language change, healed metadata) replace the DOM but keep the
     * page generation. Restore results that were patched into the previous DOM without
     * repeating their provider requests; in-flight loaders resolve into the new DOM.
     */
    /**
     * The first enrichment pass may run on a partial movie (not yet known to be a
     * series, no ratings). A later complete movie starts what that pass skipped.
     */
    startMissedEnrichments(movie, pageContext = this.capturePageContext(movie)) {
        const snapshot = this.getRenderEnrichmentSnapshot(movie?.kinopoiskId);
        if (!snapshot || !this.isPageContextCurrent(pageContext)) return;
        const isSeries = Boolean(movie.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type));
        if (isSeries && !snapshot.seasonsRequested) {
            snapshot.seasonsRequested = true;
            this.resolveAndRenderSeasons(this.selectedMovie || movie);
        }
        if (!snapshot.providerRatings && snapshot.providerRatingsSettled) {
            // The earlier refresh settled without data; the complete movie may carry
            // the IMDb ID or type the first request lacked.
            snapshot.providerRatingsSettled = false;
            this.loadProviderRatingsInBackground(this.selectedMovie || movie, pageContext);
        }
    }

    rehydrateRenderEnrichments(movie, pageContext = this.capturePageContext(movie)) {
        const snapshot = this.getRenderEnrichmentSnapshot(movie?.kinopoiskId);
        if (!snapshot || !this.isPageContextCurrent(pageContext)) return;
        const current = this.selectedMovie || movie;

        if (snapshot.providerRatings) {
            this.selectedMovie = { ...current, ...snapshot.providerRatings };
            this.updateProviderRatingsUI(this.selectedMovie);
        } else if (snapshot.providerRatingsSettled) {
            this.updateProviderRatingsUI(current);
        }

        if (snapshot.boxOffice || snapshot.boxOfficePlace) {
            this.selectedMovie = {
                ...this.selectedMovie,
                ...(snapshot.boxOffice ? { boxOffice: snapshot.boxOffice } : {}),
                ...(snapshot.boxOfficePlace ? { boxOfficePlace: snapshot.boxOfficePlace } : {})
            };
            this.updateFinanceSection(this.selectedMovie, pageContext);
        }

        if (snapshot.trailer) {
            this.renderTrailerBlock(snapshot.trailer.trailer, snapshot.trailer.source);
        } else {
            const primaryTrailer = this.resolvePrimaryTrailer(movie);
            if (primaryTrailer) this.renderTrailerBlock(primaryTrailer.trailer, primaryTrailer.source);
        }

        if (snapshot.soundtrack) this.renderSoundtrackState(snapshot.soundtrack);

        if (Array.isArray(snapshot.seasons) && snapshot.seasons.length > 0 && !(Array.isArray(this.selectedMovie.seasons) && this.selectedMovie.seasons.length > 0)) {
            this.selectedMovie.seasons = snapshot.seasons;
        }
        const hasSeasons = (Array.isArray(this.selectedMovie.seasons) && this.selectedMovie.seasons.length > 0)
            || (Array.isArray(this.selectedMovie.seasonsInfo) && this.selectedMovie.seasonsInfo.length > 0);
        if (hasSeasons) this.resolveAndRenderSeasons(this.selectedMovie);
    }

    updateFinanceSection(movie, pageContext = this.capturePageContext(movie)) {
        if (!movie || !this.isPageContextCurrent(pageContext)) return;
        const grid = this.elements.movieDetailsContainer?.querySelector('.movie-detail-meta-grid');
        if (!grid) return;

        const current = grid.querySelector('.meta-item--finance');
        const html = this.renderFinanceMetaItem(movie);
        if (current) {
            if (!html) {
                current.remove();
                return;
            }
            const temp = document.createElement('div');
            temp.innerHTML = html.trim();
            current.replaceWith(temp.firstElementChild);
            return;
        }
        if (html) grid.insertAdjacentHTML('beforeend', html);
    }

    async loadTheNumbersInBackground(movie, pageContext = this.capturePageContext(movie)) {
        if (!movie || !this.isPageContextCurrent(pageContext) || typeof TheNumbersService !== 'function') return;
        let sourceUrl = null;
        try {
            const service = new TheNumbersService();
            const boxOffice = await service.refreshMovie(movie);
            if (!boxOffice || !this.isPageContextCurrent(pageContext)) return;
            sourceUrl = boxOffice.sourceUrl || null;

            const updatedMovie = { ...this.selectedMovie, boxOffice };
            this.selectedMovie = updatedMovie;
            const snapshot = this.getRenderEnrichmentSnapshot(movie.kinopoiskId);
            if (snapshot) snapshot.boxOffice = boxOffice;
            this.updateFinanceSection(updatedMovie, pageContext);
        } catch (error) {
            console.info('[MovieDetails] The Numbers data unavailable:', error.message);
        } finally {
            // Without The Numbers' page for the film, its place is found by title and year.
            if (this.isPageContextCurrent(pageContext)) this.loadBoxOfficePlace(movie, sourceUrl, pageContext);
        }
    }

    /**
     * The film's place in the «Прокат» charts: this weekend's rank for a recent film, else
     * its place among the all-time worldwide records. Both charts are cached, so this costs
     * at most one request per chart per cache period. No place, no line.
     */
    async loadBoxOfficePlace(movie, sourceUrl, pageContext) {
        if (typeof BoxOfficeService !== 'function' || !movie || this.selectedMovie?.boxOfficePlace) return;
        try {
            const titles = [movie.enName, movie.alternativeName, movie.originalName, movie.name].filter(Boolean);
            const place = await new BoxOfficeService().findChartPlace(sourceUrl, { year: movie.year, titles });
            if (!place || !this.isPageContextCurrent(pageContext)) return;
            this.selectedMovie = { ...this.selectedMovie, boxOfficePlace: place };
            const snapshot = this.getRenderEnrichmentSnapshot(movie.kinopoiskId);
            if (snapshot) snapshot.boxOfficePlace = place;
            this.updateFinanceSection(this.selectedMovie, pageContext);
        } catch (error) {
            console.info('[MovieDetails] Box office place unavailable:', error.message);
        }
    }

    /**
     * Ratings the card pages already found for this title, so the tiles have them from the
     * first paint instead of waiting for the movie request.
     */
    loadCardRatingsSnapshot() {
        const storage = typeof chrome !== 'undefined' ? chrome.storage?.local : null;
        if (!storage?.get) return;
        Promise.resolve(storage.get('movie_card_ratings_v4')).then(stored => {
            this.cardRatingsSnapshot = stored?.movie_card_ratings_v4 || {};
            const container = this.elements?.movieDetailsContainer?.querySelector?.('.movie-detail-ratings-container');
            if (this.selectedMovie && container?.querySelector('.rating-item-large--loading')) {
                this.updateProviderRatingsUI(this.selectedMovie);
            }
        }).catch(error => {
            console.warn('[MovieDetails] Card ratings cache could not be read:', error?.message || error);
        });
    }

    /** An unexpired card-cache record for this title, or null. */
    getCardRatingRecord(kinopoiskId) {
        const record = this.cardRatingsSnapshot?.[`kp:${kinopoiskId}`];
        return record && Number(record.expiresAt) > Date.now() ? record : null;
    }

    /**
     * What the tiles can show right now: the movie's own values first, then the card cache.
     * Vote counts only grow, so the larger known count is the newer one.
     */
    getKnownProviderRatings(movie) {
        const record = this.getCardRatingRecord(movie?.kinopoiskId);
        return {
            kp: Number(movie?.rating?.kp || movie?.kpRating || record?.kpRating || 0) || 0,
            imdb: Number(movie?.rating?.imdb || movie?.imdbRating || record?.imdbRating || 0) || 0,
            kpVotes: Math.max(Number(movie?.votes?.kp) || 0, Number(record?.votes?.kp) || 0),
            imdbVotes: Math.max(Number(movie?.votes?.imdb) || 0, Number(record?.votes?.imdb) || 0)
        };
    }

    async loadProviderRatingsInBackground(movie, pageContext = this.capturePageContext(movie)) {
        if (!this.authVerified || !this.isPageContextCurrent(pageContext)) return;

        const kinopoiskId = Number(movie?.kinopoiskId);
        if (!Number.isInteger(kinopoiskId) || kinopoiskId <= 0) {
            this.settleProviderRatingsUI(movie, pageContext);
            return;
        }

        const kpRating = Number(movie?.rating?.kp || movie?.kpRating || 0);
        const imdbRating = Number(movie?.rating?.imdb || movie?.imdbRating || 0);
        const kpVotes = Number(movie?.votes?.kp || 0);
        const imdbVotes = Number(movie?.votes?.imdb || 0);
        if (kpRating > 0 && imdbRating > 0 && kpVotes > 0 && imdbVotes > 0) return;

        if (typeof RatingsRefreshService !== 'function') {
            console.warn('[MovieDetails] RatingsRefreshService is unavailable');
            this.settleProviderRatingsUI(movie, pageContext);
            return;
        }

        try {
            const imdbId = movie?.identity?.imdbId
                || movie?.imdbId
                || movie?.externalId?.imdb
                || null;
            const refreshService = new RatingsRefreshService(firebaseManager);
            let result = await refreshService.checkAndRefreshRatings(
                kinopoiskId,
                imdbId,
                () => console.info('[MovieDetails] Provider ratings refresh started', { kinopoiskId }),
                {
                    kpRating,
                    imdbRating,
                    votes: movie?.votes || {}
                }
            );

            if (!this.isPageContextCurrent(pageContext)) return;

            const cachedVotes = {
                ...(result?.votes || {})
            };
            const resultKpRating = Number(result?.kpRating) || kpRating;
            const resultImdbRating = Number(result?.imdbRating) || imdbRating;
            // The hidden Kinopoisk page also shows the IMDb rating. It is the
            // only working IMDb source when the ratings proxy is unavailable
            // (imdb.com answers extension fetches with a bot challenge), so a
            // missing rating needs it as much as missing vote counts do.
            const hasImdbId = [movie?.identity?.imdbId, movie?.imdbId, movie?.externalId?.imdb, result?.imdbId]
                .some(value => /^tt\d{7,10}$/i.test(String(value || '').trim()));
            // A title checked within 12 hours that still has no IMDb rating or
            // ID (no IMDb page) is not loaded again on every visit.
            const imdbRecentlyChecked = Date.now() - (Number(result?.imdbCheckedAt) || 0) < 12 * 60 * 60 * 1000;
            const needsVoteRepair = resultKpRating <= 0
                || ((resultImdbRating <= 0 || !hasImdbId) && !imdbRecentlyChecked)
                || (resultKpRating > 0 && Number(cachedVotes.kp) <= 0)
                || (resultImdbRating > 0 && Number(cachedVotes.imdb) <= 0);
            const kinopoiskService = needsVoteRepair
                ? firebaseManager?.getKinopoiskService?.()
                : null;
            const repairAvailable = typeof kinopoiskService?.scrapeMoviePageRatingsOffscreen === 'function';

            // What is known goes on the tiles now. Only a provider still being looked
            // for keeps its skeleton, and it does not hold the other one back.
            this.showProviderRatings(movie, result, { pending: repairAvailable });
            if (result?.refreshed || result?.imdbChecked) {
                void refreshService.persistCardRatingPatch(kinopoiskId, result).catch(error => {
                    console.warn('[MovieDetails] Provider ratings could not be stored:', error?.message || error);
                });
            }

            if (repairAvailable) {
                try {
                    // The first scrape on a cold start (new offscreen document, slow
                    // page) often returns ratings without vote counts, or nothing.
                    // One delayed retry uses its own request key: the background
                    // caches successful results per key, including vote-less ones.
                    const scrape = (requestKey, timeoutMs) => kinopoiskService.scrapeMoviePageRatingsOffscreen(kinopoiskId, {
                        mediaType: movie?.mediaType || movie?.type || null,
                        requestKey,
                        timeoutMs,
                        priority: 'visible-ratings',
                        // GraphQL answers while the hidden page is still loading.
                        onPartial: partial => {
                            if (!this.isPageContextCurrent(pageContext)) return;
                            this.showProviderRatings(movie, MovieDetailsManager.withPageRatings(result, partial), { pending: true });
                        }
                    });
                    let pageRatings = await scrape(`movie-details-votes:${kinopoiskId}`, 8000);
                    if (!this.isPageContextCurrent(pageContext)) return;
                    if (MovieDetailsManager.missingProviderVotes(pageRatings, {
                        kp: Number(result?.kpRating) || kpRating,
                        imdb: Number(result?.imdbRating) || imdbRating
                    }, cachedVotes)) {
                        await new Promise(resolve => setTimeout(resolve, 3000));
                        if (!this.isPageContextCurrent(pageContext)) return;
                        const retried = await scrape(`movie-details-votes-retry:${kinopoiskId}`, 15000);
                        if (!this.isPageContextCurrent(pageContext)) return;
                        if (retried) pageRatings = { ...(pageRatings || {}), ...Object.fromEntries(Object.entries(retried).filter(([, value]) => value !== null && value !== undefined && value !== 0)) };
                    }

                    result = {
                        ...MovieDetailsManager.withPageRatings(result, pageRatings),
                        // The Kinopoisk page links to the IMDb title; keep the ID.
                        imdbId: result?.imdbId || pageRatings?.imdbId || null,
                        imdbChecked: Boolean(pageRatings) && pageRatings.imdbAnswered !== false
                    };
                    await refreshService.persistCardRatingPatch(kinopoiskId, result);
                } catch (error) {
                    console.warn('[MovieDetails] Provider vote count repair failed:', error.message);
                }
                if (!this.isPageContextCurrent(pageContext)) return;
            }

            const shown = this.showProviderRatings(movie, result, { pending: false });
            if (!shown.kpRating && !shown.imdbRating) {
                console.info('[MovieDetails] Provider ratings unavailable', { kinopoiskId });
            } else {
                console.info('[MovieDetails] Provider ratings updated', {
                    kinopoiskId,
                    kpRating: shown.kpRating,
                    imdbRating: shown.imdbRating,
                    kpVotes: shown.votes.kp || 0,
                    imdbVotes: shown.votes.imdb || 0,
                    refreshed: Boolean(result?.refreshed),
                    cacheHit: Boolean(result?.cacheHit)
                });
            }
            this.settleProviderRatingsUI(this.selectedMovie || movie, pageContext);
        } catch (error) {
            console.warn('[MovieDetails] Provider ratings refresh failed:', error);
            this.settleProviderRatingsUI(movie, pageContext);
        }
    }

    /** A hidden-page or GraphQL answer laid over what the page already had. */
    static withPageRatings(result, page) {
        if (!page) return result;
        return {
            ...result,
            kpRating: Number(page.kpRating) > 0 ? Number(page.kpRating) : result?.kpRating,
            imdbRating: Number(page.imdbRating) > 0 ? Number(page.imdbRating) : result?.imdbRating,
            votes: {
                ...(result?.votes || {}),
                ...(Number(page.kpVotes) > 0 ? { kp: Number(page.kpVotes) } : {}),
                ...(Number(page.imdbVotes) > 0 ? { imdb: Number(page.imdbVotes) } : {})
            }
        };
    }

    /**
     * Puts provider ratings on the page and into the state a re-render restores from.
     * @param {Object} source - The movie the request was made for
     * @param {Object} result - Ratings found so far
     * @param {{pending: boolean}} options - pending: a provider is still being looked for
     * @returns {{kpRating:number, imdbRating:number, votes:Object}}
     */
    showProviderRatings(source, result, { pending = false } = {}) {
        // The full movie may have arrived while the request was running.
        const movie = String(this.selectedMovie?.kinopoiskId) === String(source?.kinopoiskId) ? this.selectedMovie : source;
        const nextKpRating = Number(result?.kpRating) > 0 ? Number(result.kpRating) : (Number(movie?.rating?.kp || movie?.kpRating) || 0);
        const nextImdbRating = Number(result?.imdbRating) > 0 ? Number(result.imdbRating) : (Number(movie?.rating?.imdb || movie?.imdbRating) || 0);
        // Vote counts only grow, so an older cache must not replace a newer count.
        const nextVotes = {
            ...(movie?.votes || {}),
            kp: Math.max(Number(movie?.votes?.kp) || 0, Number(result?.votes?.kp) || 0),
            imdb: Math.max(Number(movie?.votes?.imdb) || 0, Number(result?.votes?.imdb) || 0)
        };

        // An IMDb ID found while refreshing (Kinopoisk page or card cache)
        // makes the IMDb tile a link when the details had none.
        const validImdbId = value => (/^tt\d{7,10}$/i.test(String(value || '').trim()) ? String(value).trim() : null);
        const knownImdbId = validImdbId(movie?.identity?.imdbId)
            || validImdbId(movie?.imdbId)
            || validImdbId(movie?.externalId?.imdb)
            || validImdbId(result?.imdbId);
        const updatedMovie = {
            ...movie,
            rating: {
                ...(movie.rating || {}),
                kp: nextKpRating || null,
                imdb: nextImdbRating || null
            },
            votes: nextVotes,
            kpRating: nextKpRating,
            imdbRating: nextImdbRating,
            ...(knownImdbId ? {
                imdbId: knownImdbId,
                identity: { ...(movie.identity || {}), imdbId: knownImdbId },
                externalId: { ...(movie.externalId || {}), imdb: knownImdbId }
            } : {})
        };

        const snapshot = this.getRenderEnrichmentSnapshot(movie?.kinopoiskId);
        if (snapshot) snapshot.providerRatingsPending = pending;
        if (nextKpRating > 0 || nextImdbRating > 0 || nextVotes.kp > 0 || nextVotes.imdb > 0) {
            this.selectedMovie = updatedMovie;
            if (snapshot) {
                snapshot.providerRatings = {
                    rating: updatedMovie.rating,
                    votes: updatedMovie.votes,
                    kpRating: nextKpRating,
                    imdbRating: nextImdbRating
                };
            }
        }
        this.updateProviderRatingsUI(updatedMovie);
        return { kpRating: nextKpRating, imdbRating: nextImdbRating, votes: nextVotes };
    }

    /**
     * True when a provider has a rating but neither the scraped page nor the cache
     * supplies its vote count, so the vote line under the tile would stay empty.
     */
    static missingProviderVotes(pageRatings, ratings = {}, cachedVotes = {}) {
        const has = (rating, ...counts) => Number(rating) > 0 && !counts.some(count => Number(count) > 0);
        return has(Number(pageRatings?.kpRating) || ratings.kp, pageRatings?.kpVotes, cachedVotes.kp)
            || has(Number(pageRatings?.imdbRating) || ratings.imdb, pageRatings?.imdbVotes, cachedVotes.imdb);
    }

    /**
     * Replace loading skeletons with final values (or "—") once the refresh settles
     * without new data, so a single-provider rating never shows an endless skeleton.
     */
    settleProviderRatingsUI(movie, pageContext = this.capturePageContext(movie)) {
        if (!this.isPageContextCurrent(pageContext)) return;
        const snapshot = this.getRenderEnrichmentSnapshot(movie?.kinopoiskId);
        if (snapshot) {
            snapshot.providerRatingsSettled = true;
            snapshot.providerRatingsPending = false;
        }
        const container = this.elements.movieDetailsContainer?.querySelector('.movie-detail-ratings-container');
        if (!container?.querySelector('.rating-item-large--loading')) return;
        this.updateProviderRatingsUI(this.selectedMovie || movie);
    }

    /**
     * Skeletons last until the title's ratings have settled. This holds from the first
     * paint: a request may still be on its way, or may not have been able to start yet.
     */
    isProviderRatingPending(movie) {
        const snapshot = this.getRenderEnrichmentSnapshot?.(movie?.kinopoiskId);
        if (!snapshot) return true;
        return snapshot.providerRatingsPending === true || !snapshot.providerRatingsSettled;
    }

    /** Everything the rating tiles show. */
    providerRatingsRenderKey(movie, known, pending) {
        return JSON.stringify([
            known, pending,
            this.getProviderRatingUrl('kp', movie),
            this.getProviderRatingUrl('imdb', movie)
        ]);
    }

    /** Redraws the tiles only when what they show changed, so nothing restarts or blinks. */
    updateProviderRatingsUI(movie) {
        const container = this.elements.movieDetailsContainer?.querySelector('.movie-detail-ratings-container');
        if (!container) return;

        const known = this.getKnownProviderRatings(movie);
        const pending = this.isProviderRatingPending(movie);
        const key = this.providerRatingsRenderKey(movie, known, pending);
        if (container.dataset.renderedRatings === key) return;
        container.dataset.renderedRatings = key;
        container.innerHTML = [
            this.renderProviderRatingTile('kp', movie, { rating: known.kp, votes: known.kpVotes, loading: known.kp <= 0 && pending }),
            this.renderProviderRatingTile('imdb', movie, { rating: known.imdb, votes: known.imdbVotes, loading: known.imdb <= 0 && pending })
        ].join('');
    }

    /** Public provider page for a rating tile, or null when the ID is unknown. */
    getProviderRatingUrl(provider, movie) {
        if (provider === 'kp') {
            const kinopoiskId = Number(movie?.kinopoiskId);
            return Number.isInteger(kinopoiskId) && kinopoiskId > 0
                ? `https://www.kinopoisk.ru/film/${kinopoiskId}/`
                : null;
        }
        if (provider === 'imdb') {
            const imdbId = String(movie?.identity?.imdbId || movie?.imdbId || movie?.externalId?.imdb || '').trim();
            return /^tt\d+$/.test(imdbId) ? `https://www.imdb.com/title/${imdbId}/` : null;
        }
        return null;
    }

    /**
     * Kinopoisk/IMDb rating tile. With a known provider ID the tile is a link that
     * opens the title on that site in a new tab; otherwise it stays a plain block.
     */
    renderProviderRatingTile(provider, movie, { rating = 0, votes = 0, loading = false } = {}) {
        const label = provider === 'kp' ? i18n.get('movie_card.kinopoisk') : i18n.get('movie_card.imdb');
        const siteName = provider === 'kp' ? 'Кинопоиске' : 'IMDb';
        const url = this.getProviderRatingUrl(provider, movie);
        const classes = `rating-item-large ${provider}${loading ? ' rating-item-large--loading' : ''}${url ? ' rating-item-large--link' : ''}`;

        let body;
        if (loading) {
            body = `<span class="rating-label">${label}</span>
                <span class="rating-value rating-value--skeleton" aria-hidden="true"></span>
                <span class="rating-votes rating-votes--skeleton" aria-hidden="true"></span>`;
        } else {
            const valueText = rating > 0 ? rating.toFixed(1) : '—';
            // The number rolls up once per title. A later redraw of the same tile shows it as is.
            this.providerTilesCounted ||= new Set();
            const countKey = `${movie?.kinopoiskId}:${provider}`;
            const countUp = rating > 0 && !this.providerTilesCounted.has(countKey) ? ` data-count-to="${valueText}"` : '';
            if (rating > 0) this.providerTilesCounted.add(countKey);
            body = `<span class="rating-label">${label}</span>
                ${rating > 0
                    ? `<span class="rating-value"${countUp}>${valueText}</span>`
                    : '<span class="rating-value rating-value--unavailable">—</span>'}
                ${votes > 0
                    ? `<span class="rating-votes">${i18n.get('movie_details.votes_count').replace('{count}', this.formatVotes(votes))}</span>`
                    : '<span class="rating-votes rating-votes--placeholder" aria-hidden="true">&nbsp;</span>'}`;
        }

        if (!url) return `<div class="${classes}">${body}</div>`;

        const valueForLabel = !loading && rating > 0 ? `: ${rating.toFixed(1)}` : '';
        const ariaLabel = `${label}${valueForLabel}. Открыть на ${siteName} в новой вкладке`;
        return `<a class="${classes}" href="${this.escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="Открыть на ${siteName}" aria-label="${this.escapeHtml(ariaLabel)}">${body}</a>`;
    }

    closeOpenMenus() {
        document.querySelectorAll('.mc-menu-dropdown.active').forEach(menu => {
            menu.classList.remove('active');
            const button = menu.previousElementSibling;
            if (button?.classList.contains('mc-menu-btn')) button.setAttribute('aria-expanded', 'false');
        });
    }

    /** Runtime label without empty units: "45 мин", "2 ч", "1 ч 35 мин". */
    formatDurationLabel(totalMinutes) {
        const minutesTotal = Math.round(Number(totalMinutes));
        if (!Number.isFinite(minutesTotal) || minutesTotal <= 0) return '';
        const hours = Math.floor(minutesTotal / 60);
        const minutes = minutesTotal % 60;
        const parts = [];
        if (hours > 0) parts.push(`${hours} ${i18n.get('movie_details.meta.hours')}`);
        if (minutes > 0) parts.push(`${minutes} ${i18n.get('movie_details.meta.minutes')}`);
        return parts.join(' ');
    }

    /**
     * Determine whether shortDescription should be rendered separately from full description.
     * @param {string} shortDesc
     * @param {string} fullDesc
     * @returns {boolean}
     */
    shouldRenderShortDescription(shortDesc, fullDesc) {
        if (!shortDesc || typeof shortDesc !== 'string') return false;
        const cleanShort = shortDesc.trim();
        if (!cleanShort || cleanShort.length < 10) return false;
        if (!fullDesc || typeof fullDesc !== 'string') return true;

        const cleanFull = fullDesc.trim();
        const normShort = cleanShort.toLowerCase().replace(/\s+/g, ' ');
        const normFull = cleanFull.toLowerCase().replace(/\s+/g, ' ');

        if (normShort === normFull) return false;

        const shorter = normShort.length <= normFull.length ? normShort : normFull;
        const longer = normShort.length > normFull.length ? normShort : normFull;

        const lengthRatio = shorter.length / longer.length;
        const shorterStem = shorter.replace(/[.,!?;:]+$/, '').trim();
        if (lengthRatio >= 0.85 && (longer.includes(shorter) || (shorterStem.length >= 10 && longer.includes(shorterStem)))) {
            return false;
        }

        return true;
    }

    createDetailedMovieCard(movie, userRating = null, bookmarkStatus = null) {
        const posterUrl = movie.posterUrl || '/src/shared/assets/icons/app/icon48.png';
        const year = movie.year || '';

        const tmdbRating = (movie.rating?.tmdb !== undefined && movie.rating?.tmdb !== null && !isNaN(Number(movie.rating.tmdb)) && Number(movie.rating.tmdb) > 0)
            ? Number(movie.rating.tmdb)
            : (movie.ratingTmdb !== undefined && movie.ratingTmdb !== null && !isNaN(Number(movie.ratingTmdb)) && Number(movie.ratingTmdb) > 0)
                ? Number(movie.ratingTmdb)
                : 0;

        const duration = movie.duration || movie.movieLength || 0;
        const description = movie.description || i18n.get('movie_details.no_description') || 'Описание отсутствует';
        
        // Both tiles hold their place from the first paint. Each shows its value as soon as
        // it is known; only a provider still being looked for waits behind a skeleton.
        const knownRatings = this.getKnownProviderRatings(movie);
        const ratingsPending = this.isProviderRatingPending(movie);
        const initialProviderRatingsMarkup = this.renderProviderRatingTile('kp', movie, {
            rating: knownRatings.kp, votes: knownRatings.kpVotes, loading: knownRatings.kp <= 0 && ratingsPending
        }) + this.renderProviderRatingTile('imdb', movie, {
            rating: knownRatings.imdb, votes: knownRatings.imdbVotes, loading: knownRatings.imdb <= 0 && ratingsPending
        });

        const tmdbVotes = (movie.votes?.tmdb !== undefined && movie.votes?.tmdb !== null && !isNaN(Number(movie.votes.tmdb)) && Number(movie.votes.tmdb) > 0)
            ? Number(movie.votes.tmdb)
            : (movie.voteCount !== undefined && movie.voteCount !== null && !isNaN(Number(movie.voteCount)) && Number(movie.voteCount) > 0)
                ? Number(movie.voteCount)
                : 0;

        const backdropUrl = movie.backdropUrl || movie.backdrop || '';
        const hasBackdrop = Boolean(backdropUrl && typeof backdropUrl === 'string' && backdropUrl.startsWith('http'));
        // Without a backdrop the poster itself tints the hero, so the page keeps the title's colour.
        const ambientPosterUrl = !hasBackdrop && /^https?:/.test(String(posterUrl)) ? posterUrl : '';

        const hasShortDesc = this.shouldRenderShortDescription(movie.shortDescription, description);
        const shortDescToRender = hasShortDesc ? movie.shortDescription.trim() : '';
        
        const isEnglish = i18n.currentLocale === 'en';
        const movieName = (isEnglish && movie.alternativeName) ? movie.alternativeName : (movie.name || i18n.get('movie_card.unknown_movie'));
        const movieAltName = (isEnglish && movie.alternativeName) ? movie.name : (movie.alternativeName || '');
        
        const isFavorite = bookmarkStatus === 'favorite' || (userRating?.isFavorite === true);
        const isWatching = bookmarkStatus === 'watching';
        const isWatched = bookmarkStatus === 'watched';
        const isInWatchlist = bookmarkStatus === 'plan_to_watch';
        const ratingId = userRating?.id || null;
        
        const kinopoiskService = typeof window !== 'undefined' && window.kinopoiskService 
            ? window.kinopoiskService 
            : new KinopoiskService();
        
        const allCrew = this.getMovieCrew(movie);
        const directorsStr = this.formatCrewCategory(allCrew, 'DIRECTOR', 3);
        const writersStr = this.formatCrewCategory(allCrew, 'WRITER', 5);
        const producersStr = this.formatCrewCategory(allCrew, 'PRODUCER', 5);
        const operatorsStr = this.formatCrewCategory(allCrew, 'CINEMATOGRAPHY', 3);
        const composersStr = this.formatCrewCategory(allCrew, 'COMPOSER', 3);
        const designersStr = this.formatCrewCategory(allCrew, 'DESIGNER', 3);
        const editorsStr = this.formatCrewCategory(allCrew, 'EDITOR', 3);
        const cast = this.getMovieCast(movie);
        this.renderedCastSignature = MovieDetailsManager.castSignature(cast);

        let distributorStr = '';
        if (movie.distributors) {
            const distObj = Array.isArray(movie.distributors) ? movie.distributors[0] : movie.distributors;
            distributorStr = distObj?.distributor || distObj?.value || '';
        }

        const premiereRussiaStr = movie.premiere?.russia 
            ? kinopoiskService.formatDate(movie.premiere.russia) + (distributorStr ? `, «${distributorStr}»` : '')
            : '';
        const premiereWorldStr = movie.premiere?.world 
            ? kinopoiskService.formatDate(movie.premiere.world) 
            : '';

        const parseDateTs = (d) => {
            if (!d) return null;
            const ts = new Date(d).getTime();
            return isNaN(ts) ? null : ts;
        };

        const premiereDigitalRaw = movie.premiere?.digital;
        const digitalTs = parseDateTs(premiereDigitalRaw);
        const worldTs = parseDateTs(movie.premiere?.world);
        const russiaTs = parseDateTs(movie.premiere?.russia);

        let premiereDigitalStr = '';
        if (premiereDigitalRaw && digitalTs !== null) {
            if (digitalTs !== worldTs && digitalTs !== russiaTs) {
                premiereDigitalStr = kinopoiskService.formatDate(premiereDigitalRaw);
            }
        }

        let ageRatingStr = '';
        if (movie.ageRating !== undefined && movie.ageRating !== null && movie.ageRating !== '') {
            const numAge = Number(movie.ageRating);
            if (!isNaN(numAge) && numAge > 0) {
                ageRatingStr = `${numAge}+`;
            } else if (typeof movie.ageRating === 'string') {
                const trimmed = movie.ageRating.trim();
                const parsed = parseInt(trimmed, 10);
                if (!isNaN(parsed) && parsed > 0) {
                    ageRatingStr = `${parsed}+`;
                }
            }
        }

        let mpaaRatingStr = '';
        if (movie.ratingMpaa && typeof movie.ratingMpaa === 'string') {
            const trimmedMpaa = movie.ratingMpaa.trim();
            if (trimmedMpaa && trimmedMpaa.toLowerCase() !== 'null' && trimmedMpaa.toLowerCase() !== 'undefined') {
                mpaaRatingStr = trimmedMpaa.toUpperCase();
            }
        }

        let ageDisplayStr = '';
        if (ageRatingStr && mpaaRatingStr) {
            ageDisplayStr = `${ageRatingStr} • ${mpaaRatingStr}`;
        } else if (ageRatingStr) {
            ageDisplayStr = ageRatingStr;
        } else if (mpaaRatingStr) {
            ageDisplayStr = mpaaRatingStr;
        }

        // Localized labels for genres/countries inside card data
        const localizedGenres = Array.isArray(movie.genres) ? movie.genres.map(genre => {
            const genreName = typeof genre === 'string' ? genre : (genre?.name || genre?.genre || '');
            if (!genreName || typeof genreName !== 'string') return '';
            const entry = Object.entries(i18n.locales.ru.random.genres).find(([k, v]) => v.toLowerCase() === genreName.toLowerCase());
            return entry ? i18n.get(`random.genres.${entry[0]}`) : genreName;
        }).filter(Boolean).join(', ') : '';

        const localizedCountries = Array.isArray(movie.countries) ? movie.countries.map(country => {
            const countryName = typeof country === 'string' ? country : (country?.name || country?.country || '');
            if (!countryName || typeof countryName !== 'string') return '';
            const entry = Object.entries(i18n.locales.ru.random.countries).find(([k, v]) => v.toLowerCase() === countryName.toLowerCase());
            return entry ? i18n.get(`random.countries.${entry[0]}`) : this.localizeCountryName(countryName);
        }).filter(Boolean).join(', ') : '';

        const logoUrl = movie.logoUrl || '';
        const hasLogo = Boolean(logoUrl && typeof logoUrl === 'string' && logoUrl.startsWith('http'));

        const statusLabel = this.translateStatus(movie.status);
        const statusBadgeClass = this.getStatusBadgeClass(movie.status);

        const productionCompaniesHtml = this.renderProductionCompanies(movie.productionCompanies, {
            isSeries: Boolean(movie.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type))
        });
        const criticRatingsHtml = this.renderCriticRatings(movie.criticRatings);

        const facts = Array.isArray(movie.facts)
            ? movie.facts.filter(f => f && typeof f.value === 'string' && f.value.trim().length > 0)
            : [];

        const mediaTypeInfo = this.getMediaTypeBadge(movie);
        const hasSecondaryCrew = Boolean(operatorsStr || composersStr || designersStr || editorsStr);
        let isCrewExpanded = false;
        try {
            isCrewExpanded = localStorage.getItem('movie_details_crew_expanded') === 'true';
        } catch {
            // Safe fallback if localStorage is restricted
        }

        const primaryTrailerResult = this.resolvePrimaryTrailer(movie);
        const primaryTrailerKey = (primaryTrailerResult?.trailer?.key && String(primaryTrailerResult.trailer.key).trim())
            ? String(primaryTrailerResult.trailer.key).trim()
            : null;

        return `
            <div class="movie-detail-page">
                ${hasBackdrop ? `
                <div class="movie-detail-hero-backdrop" aria-hidden="true">
                    <img src="${this.escapeHtml(backdropUrl)}" alt="" class="movie-detail-hero-backdrop-img" data-fallback="backdrop" loading="eager" decoding="async">
                    <div class="movie-detail-hero-backdrop-overlay"></div>
                </div>` : ambientPosterUrl ? `
                <div class="movie-detail-hero-backdrop movie-detail-hero-backdrop--poster" aria-hidden="true">
                    <img src="${this.escapeHtml(ambientPosterUrl)}" alt="" class="movie-detail-hero-backdrop-img" loading="eager" decoding="async">
                    <div class="movie-detail-hero-backdrop-overlay"></div>
                </div>` : ''}
                <div class="movie-detail-header">
                    <div class="movie-detail-poster-container">
                        ${/^https?:/.test(String(posterUrl)) ? `<img src="${this.escapeHtml(posterUrl)}" alt="" class="movie-detail-poster-glow" aria-hidden="true" decoding="async">` : ''}
                        <img src="${this.escapeHtml(posterUrl)}" alt="${this.escapeHtml(movieName)}" class="movie-detail-page-poster" data-fallback="detail" decoding="async" fetchpriority="high">
                        <div class="movie-poster-placeholder" style="display: none;"><svg data-icon="FILM" aria-hidden="true" width="40" height="40" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg></div>
                        

                        <div class="movie-detail-ratings-container" data-rendered-ratings="${this.escapeHtml(this.providerRatingsRenderKey(movie, knownRatings, ratingsPending))}">
                            ${initialProviderRatingsMarkup}
                        </div>
                        
                        <div class="movie-actions-container">
                            ${this.renderHeroWatchButtons(movie)}
                            <button class="btn btn-secondary btn-lg rate-movie-btn" data-movie-id="${movie.kinopoiskId}"${typeof isSeriesMedia === 'function' && isSeriesMedia(movie) && !(Number(movie.kinopoiskId) > 0) ? ` disabled aria-disabled="true" title="${this.escapeHtml(i18n.get('movie_details.series_rating_disabled_hint'))}"` : ''}>
                                <span class="btn-icon"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg></span>
                                <span class="rate-movie-label">${i18n.get('movie_details.rate_title')}</span>
                            </button>
                            ${this.isAdmin && this.authVerified ? this.renderAnnounceButton(movie.kinopoiskId) : ''}
                        </div>
                    </div>
                    
                    <div class="movie-detail-info-container">
                        <div class="movie-detail-title-wrapper">
                            ${hasLogo ? `
                            <div class="movie-detail-logo-container">
                                <img src="${this.escapeHtml(logoUrl)}" alt="${this.escapeHtml(movieName)}" class="movie-detail-title-logo" data-fallback="title-logo" loading="eager" decoding="async">
                            </div>` : ''}
                            <div class="movie-detail-title-row">
                                <span class="hero-media-type-badge hero-media-type-badge--${mediaTypeInfo.class}">${this.escapeHtml(mediaTypeInfo.label)}</span>
                                <h1 class="movie-detail-page-title">${this.escapeHtml(movieName)}</h1>
                            </div>
                            
                            <div class="mc-menu-container" style="position: relative; z-index: 20;">
                                <button type="button" class="mc-menu-btn" title="Действия" aria-label="Действия с фильмом" aria-haspopup="true" aria-expanded="false"><span class="mc-menu-icon" aria-hidden="true">⋮</span></button>
                                <div class="mc-menu-dropdown">
                                    <button class="mc-menu-item ${isFavorite ? 'active' : ''}" data-action="toggle-favorite" 
                                            data-rating-id="${ratingId || 'null'}" 
                                            data-movie-id="${movie.kinopoiskId}"
                                            data-is-favorite="${isFavorite}">
                                        <span class="mc-menu-item-icon">${isFavorite ? '<svg data-icon="HEART_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/></svg>' : '<svg data-icon="HEART" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 5.6L10 16.6L15.8 10.8C17.13 9.25 17.04 6.94 15.6 5.5C14.16 4.06 11.85 3.97 10.3 5.3L10 5.6Z"/></svg>'}</span>
                                        <span class="mc-menu-item-text">${isFavorite ? i18n.get('movie_card.remove_favorite') : i18n.get('movie_card.add_favorite')}</span>
                                    </button>
                                    
                                    <button class="mc-menu-item ${isWatching ? 'active' : ''}" data-action="toggle-watching"
                                            data-movie-id="${movie.kinopoiskId}"
                                            data-is-watching="${isWatching}">
                                        <span class="mc-menu-item-icon">${isWatching ? '<svg data-icon="EYE_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10ZM10 7.6A2.4 2.4 0 1 0 10 12.4A2.4 2.4 0 1 0 10 7.6Z"/></svg>' : '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>'}</span>
                                        <span class="mc-menu-item-text">${isWatching ? i18n.get('movie_card.remove_watching') : i18n.get('movie_card.add_watching')}</span>
                                    </button>

                                    <button class="mc-menu-item ${isWatched ? 'active' : ''}" data-action="toggle-watched"
                                            data-movie-id="${movie.kinopoiskId}"
                                            data-is-watched="${isWatched}">
                                        <span class="mc-menu-item-icon">${isWatched ? '<svg data-icon="WATCHED_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6 2H14A4 4 0 0 1 18 6V14A4 4 0 0 1 14 18H6A4 4 0 0 1 2 14V6A4 4 0 0 1 6 2ZM5.2 10.2L6.6 8.8L9 11.2L12.6 6.9L14.1 8.3L9 14.1Z"/></svg>' : '<svg data-icon="WATCHED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6.6 10.2L9 12.6L13.4 7.6"/></svg>'}</span>
                                        <span class="mc-menu-item-text">${isWatched ? i18n.get('movie_card.remove_watched') : i18n.get('movie_card.add_watched')}</span>
                                    </button>
                                    
                                    <button class="mc-menu-item ${isInWatchlist ? 'active' : ''}" data-action="toggle-watchlist"
                                            data-movie-id="${movie.kinopoiskId}"
                                            data-is-in-watchlist="${isInWatchlist}">
                                        <span class="mc-menu-item-icon">${isInWatchlist ? '<svg data-icon="BOOKMARK_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/></svg>' : '<svg data-icon="BOOKMARK" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3L10 13.6L15 17L15 5C15 3.9 14.1 3 13 3L10 3Z"/></svg>'}</span>
                                        <span class="mc-menu-item-text">${isInWatchlist ? i18n.get('movie_card.remove_watchlist') : i18n.get('movie_card.add_watchlist')}</span>
                                    </button>

                                    <div class="mc-menu-divider"></div>
                                    <button class="mc-menu-item" data-action="add-to-random-pool"
                                            data-movie-id="${movie.kinopoiskId}" aria-pressed="false">
                                        <span class="mc-menu-item-icon"><svg data-icon="DICE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7 5.4A1.6 1.6 0 1 0 7 8.6A1.6 1.6 0 1 0 7 5.4ZM10 8.4A1.6 1.6 0 1 0 10 11.6A1.6 1.6 0 1 0 10 8.4ZM13 11.4A1.6 1.6 0 1 0 13 14.6A1.6 1.6 0 1 0 13 11.4Z"/></svg></span>
                                        <span class="mc-menu-item-text">${i18n.get('movie_card.add_random_pool')}</span>
                                    </button>
                                    
                                    <div class="mc-menu-collections-slot">${this.renderCollectionsMenu(movie)}</div>

                                    <div class="mc-menu-divider"></div>
                                    <button class="mc-menu-item" data-action="force-refresh-movie"
                                            data-movie-id="${movie.kinopoiskId}"
                                            title="${this.escapeHtml(i18n.get('movie_details.refresh_data') || 'Обновить данные')}">
                                        <span class="mc-menu-item-icon"><svg data-icon="REFRESH" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9A7 7 0 0 1 15.6 5.6L17 7M17 3V7H13M17 11A7 7 0 0 1 4.4 14.4L3 13M3 17V13H7"/></svg></span>
                                        <span class="mc-menu-item-text">${i18n.get('movie_details.refresh_data') || 'Обновить данные'}</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                        ${movieAltName && movieAltName !== movieName ? `<h2 class="movie-detail-alt-title">${this.escapeHtml(movieAltName)}</h2>` : ''}
                        ${this.renderHeroNextEpisode(movie)}
                        ${shortDescToRender ? `<p class="movie-detail-short-description">${this.escapeHtml(shortDescToRender)}</p>` : ''}
                        
                        <div class="movie-tabs tabs-container">
                            <div class="tab-buttons" role="tablist" aria-label="Информация о фильме">
                                <button type="button" class="tab-btn active" data-tab="about" role="tab" id="tab-btn-about" aria-controls="tab-about" aria-selected="true" tabindex="0">${i18n.get('movie_details.tabs.about')}</button>
                                <button type="button" class="tab-btn ${cast.length === 0 ? 'disabled' : ''}" data-tab="actors" role="tab" id="tab-btn-actors" aria-controls="tab-actors" aria-selected="false" tabindex="-1" ${cast.length === 0 ? 'disabled' : ''}>${i18n.get('movie_details.tabs.actors')}</button>
                                <button type="button" class="tab-btn ${!movie.awards || movie.awards.length === 0 ? 'disabled' : ''}" data-tab="awards" role="tab" id="tab-btn-awards" aria-controls="tab-awards" aria-selected="false" tabindex="-1" ${!movie.awards || movie.awards.length === 0 ? 'disabled' : ''}>${i18n.get('movie_details.tabs.awards')}</button>
                                ${facts.length > 0 ? `<button type="button" class="tab-btn" data-tab="facts" role="tab" id="tab-btn-facts" aria-controls="tab-facts" aria-selected="false" tabindex="-1">${i18n.get('movie_details.tabs.facts')} <span class="tab-count-badge">${facts.length}</span></button>` : ''}
                                <button type="button" class="tab-btn" data-tab="seasons" role="tab" id="tab-btn-seasons" aria-controls="tab-seasons" aria-selected="false" tabindex="-1" style="display: none;">${i18n.get('movie_details.tabs.seasons')}</button>
                                <button type="button" class="tab-btn" data-tab="soundtrack" role="tab" id="tab-btn-soundtrack" aria-controls="tab-soundtrack" aria-selected="false" tabindex="-1">${i18n.get('movie_details.tabs.soundtrack')}</button>
                            </div>
                            
                            <div class="tab-content">
                                <div class="tab-pane active" id="tab-about" role="tabpanel" aria-labelledby="tab-btn-about" tabindex="0">
                                    <div class="movie-detail-meta-grid">
                                        <div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.year')}</span><span class="meta-value">${year}</span></div>
                                        ${statusLabel ? `<div class="meta-item meta-item-status"><span class="meta-label">${this.metaLabel('movie_details.meta.status')}</span><span class="meta-value status-badge status-badge--${statusBadgeClass}">${this.escapeHtml(statusLabel)}</span></div>` : ''}
                                        ${tmdbRating > 0 ? `
                                        <div class="meta-item meta-item--tmdb">
                                            <span class="meta-label">${this.metaLabel('movie_details.meta.tmdb_rating')}</span>
                                            <span class="meta-value meta-value--tmdb">
                                                <strong class="meta-tmdb-score">${parseFloat(tmdbRating.toFixed(1))}</strong>
                                                ${tmdbVotes > 0 ? `<span class="meta-tmdb-separator">·</span><span class="meta-tmdb-votes">${i18n.get('movie_details.votes_count').replace('{count}', this.formatVotes(tmdbVotes))}</span>` : ''}
                                            </span>
                                        </div>` : ''}
                                        ${localizedCountries ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.country')}</span><span class="meta-value">${localizedCountries}</span></div>` : ''}
                                        ${productionCompaniesHtml ? `<div class="meta-item meta-item--companies"><span class="meta-label">${this.metaLabel('movie_details.meta.studios')}</span><span class="meta-value">${productionCompaniesHtml}</span></div>` : ''}
                                        ${localizedGenres ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.genre')}</span><span class="meta-value">${localizedGenres}</span></div>` : ''}
                                        ${movie.slogan ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.slogan')}</span><span class="meta-value">«${this.escapeHtml(movie.slogan)}»</span></div>` : ''}
                                        ${directorsStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.director')}</span><span class="meta-value">${directorsStr}</span></div>` : ''}
                                        ${writersStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.writer')}</span><span class="meta-value">${writersStr}</span></div>` : ''}
                                        ${producersStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.producer')}</span><span class="meta-value">${producersStr}</span></div>` : ''}
                                        ${hasSecondaryCrew ? `
                                        <div class="meta-item meta-item--secondary-crew">
                                            <button type="button" class="meta-toggle-btn meta-crew-toggle" data-action="toggle-crew" aria-expanded="${isCrewExpanded}" aria-controls="metaSecondaryCrew">
                                                <span class="meta-toggle-text">${this.metaLabel('movie_details.meta.crew')}</span>
                                                <svg data-icon="CHEVRON_DOWN" class="meta-toggle-icon" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 7.5L10 12.5L15 7.5"/></svg>
                                            </button>
                                            <div class="meta-secondary-crew" id="metaSecondaryCrew" ${isCrewExpanded ? '' : 'hidden'}>
                                                ${operatorsStr ? `<div class="meta-item meta-item--nested"><span class="meta-label">${this.metaLabel('movie_details.meta.operator')}</span><span class="meta-value">${operatorsStr}</span></div>` : ''}
                                                ${composersStr ? `<div class="meta-item meta-item--nested"><span class="meta-label">${this.metaLabel('movie_details.meta.composer')}</span><span class="meta-value">${composersStr}</span></div>` : ''}
                                                ${designersStr ? `<div class="meta-item meta-item--nested"><span class="meta-label">${this.metaLabel('movie_details.meta.designer')}</span><span class="meta-value">${designersStr}</span></div>` : ''}
                                                ${editorsStr ? `<div class="meta-item meta-item--nested"><span class="meta-label">${this.metaLabel('movie_details.meta.editor')}</span><span class="meta-value">${editorsStr}</span></div>` : ''}
                                            </div>
                                        </div>` : ''}
                                        ${this.renderFinanceMetaItem(movie, kinopoiskService)}
                                        ${premiereRussiaStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.premiere_russia')}</span><span class="meta-value">${premiereRussiaStr}</span></div>` : ''}
                                        ${premiereWorldStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.premiere_world')}</span><span class="meta-value">${premiereWorldStr}</span></div>` : ''}
                                        ${premiereDigitalStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.premiere_digital')}</span><span class="meta-value">${this.escapeHtml(premiereDigitalStr)}</span></div>` : ''}
                                        ${criticRatingsHtml ? `<div class="meta-item meta-item--critics"><span class="meta-label">${this.metaLabel('movie_details.meta.critics')}</span><span class="meta-value">${criticRatingsHtml}</span></div>` : ''}
                                        ${ageDisplayStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.age_rating')}</span><span class="meta-value">${this.escapeHtml(ageDisplayStr)}</span></div>` : ''}
                                        ${duration ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.duration')}</span><span class="meta-value">${this.escapeHtml(this.formatDurationLabel(duration))}</span></div>` : ''}
                                    </div>
                                </div>
                                
                                <div class="tab-pane" id="tab-actors" role="tabpanel" aria-labelledby="tab-btn-actors" tabindex="0">
                                    ${this.renderActorsTab(cast)}
                                </div>
                                
                                <div class="tab-pane" id="tab-awards" role="tabpanel" aria-labelledby="tab-btn-awards" tabindex="0">
                                    ${this.renderAwardsTab(movie.awards)}
                                </div>

                                ${facts.length > 0 ? `
                                <div class="tab-pane" id="tab-facts" role="tabpanel" aria-labelledby="tab-btn-facts" tabindex="0">
                                    ${this.renderFactsTab(facts)}
                                </div>` : ''}
                                
                                <div class="tab-pane" id="tab-seasons" role="tabpanel" aria-labelledby="tab-btn-seasons" tabindex="0">
                                    <div class="no-data-placeholder">Загрузка...</div>
                                </div>

                                <div class="tab-pane" id="tab-soundtrack" role="tabpanel" aria-labelledby="tab-btn-soundtrack" tabindex="0">
                                    <div id="soundtrackContainer" class="soundtrack-container">
                                        <div class="soundtrack-placeholder">Поиск саундтрека...</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                
                <div class="movie-detail-description">
                    <h3>${i18n.get('movie_details.description')}</h3>
                    <p>${this.escapeHtml(description)}</p>
                    ${this.renderFranchiseSectionPlaceholder(movie)}
                    ${this.renderVideosSection(movie.videos, primaryTrailerKey)}
                    ${this.renderSequelsAndPrequels(movie.sequelsAndPrequels, movie)}
                    ${this.renderRecommendationsSectionPlaceholder(movie)}
                    ${this.createMovieFramesSection(movie)}
                    <div id="userRatingsSection" class="user-ratings-section" data-movie-id="${movie.kinopoiskId}">
                        <div class="user-ratings-loading app-loader app-loader--inline app-loader--compact" style="display: none;" role="status" aria-live="polite">
                            <div class="app-loader__indicator" aria-hidden="true"></div>
                            <span class="app-loader__label">${i18n.get('movie_details.loading_reviews')}</span>
                        </div>
                        <div class="user-ratings-content"></div>
                    </div>
                </div>
            </div>
        `;
    }

    async loadSoundtrack(movie) {
        const movieId = movie?.kinopoiskId;
        const settle = (state) => {
            if (String(this.selectedMovie?.kinopoiskId || '') !== String(movieId || '')) return;
            const snapshot = this.getRenderEnrichmentSnapshot(movieId);
            if (snapshot) snapshot.soundtrack = state;
            this.renderSoundtrackState(state);
        };

        // Lazy-load SpotifyService if not yet loaded
        if (!this.spotifyService) {
            try {
                await LazyLoader.loadScript('../../shared/config/spotify.config.js');
                await LazyLoader.loadScript('../../shared/services/SpotifyService.js');
                if (typeof SpotifyService === 'undefined') throw new Error('SpotifyService is not defined');
                this.spotifyService = new SpotifyService();
            } catch (e) {
                console.warn('[MovieDetails] Failed to load SpotifyService:', e.message);
                settle({ status: 'error' });
                return;
            }
        }

        try {
            // Priority: originalName (native) > alternativeName (usually English) > enName > name (Russian)
            const searchTitle = movie.originalName || movie.alternativeName || movie.enName || movie.name;
            const uri = await this.spotifyService.searchSoundtrack(searchTitle, movie.year);
            if (!uri) {
                settle({ status: 'missing' });
                return;
            }
            const embedUrl = this.getSafeWebUrl(this.spotifyService.getEmbedUrl(uri));
            if (!embedUrl) throw new Error('Spotify returned an unsupported embed URL');
            settle({ status: 'found', embedUrl });
        } catch (error) {
            console.error('Error loading soundtrack:', error);
            settle({ status: 'error' });
        }
    }

    renderSoundtrackState(state) {
        const container = document.getElementById('soundtrackContainer');
        if (!container || !state) return;

        if (state.status === 'found' && state.embedUrl) {
            const frame = document.createElement('iframe');
            frame.src = state.embedUrl;
            frame.width = '100%';
            frame.height = '380';
            frame.setAttribute('frameborder', '0');
            frame.setAttribute('allow', 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture');
            frame.loading = 'lazy';
            frame.title = 'Spotify';
            container.replaceChildren(frame);
            return;
        }

        const placeholder = document.createElement('span');
        placeholder.className = 'soundtrack-placeholder';
        placeholder.textContent = state.status === 'missing' ? 'Саундтрек не найден' : 'Саундтрек недоступен';
        container.replaceChildren(placeholder);
    }

    renderCollectionsMenu(movie) {
        if (!this.availableCollections || this.availableCollections.length === 0) return '';
        
        return `
            <div class="mc-menu-divider"></div>
            <div class="mc-menu-collections">
                ${this.availableCollections.map(col => {
                    const isInCollection = col.movieIds && (col.movieIds.includes(Number(movie.kinopoiskId)) || col.movieIds.includes(String(movie.kinopoiskId)));
                    const iconHtml = CollectionService.renderIconHtml(col.icon, { size: 16 });
                    return `
                        <button class="mc-menu-item" data-action="toggle-collection"
                                data-movie-id="${movie.kinopoiskId}"
                                data-collection-id="${col.id}">
                            <span class="mc-menu-item-icon">${iconHtml}</span>
                            <span class="mc-menu-item-text" style="${isInCollection ? 'font-weight: 500;' : ''}">${col.name}</span>
                            ${isInCollection ? '<span class="mc-collection-check" style="margin-left: auto; font-weight: bold; color: var(--accent-color, #4CAF50);"><svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg></span>' : ''}
                        </button>
                    `;
                }).join('')}
            </div>
        `;
    }

    getRelatedContentIdentity(item, { allowGenericKinopoiskId = false } = {}) {
        if (typeof FranchiseService !== 'undefined' && typeof FranchiseService.getStableIdentity === 'function') {
            return FranchiseService.getStableIdentity(item, { allowGenericKinopoiskId });
        }

        const normalizeId = (value) => {
            const numericId = Number(value);
            return Number.isInteger(numericId) && numericId > 0 ? numericId : null;
        };
        const kpCandidates = [item?.kinopoiskId, item?.filmId, item?.movieId];
        if (allowGenericKinopoiskId) kpCandidates.push(item?.id);
        return {
            kinopoiskId: kpCandidates.map(normalizeId).find(Boolean) || null,
            tmdbId: normalizeId(item?.tmdbId ?? item?.externalId?.tmdb ?? item?.externalIds?.tmdb)
        };
    }

    beginPageGeneration(movieId) {
        const kinopoiskId = String(movieId || '');
        if (!kinopoiskId) return this.capturePageContext();

        if (this.activePageContext?.kinopoiskId !== kinopoiskId) {
            this.pageGeneration += 1;
            this.activePageContext = {
                generation: this.pageGeneration,
                kinopoiskId
            };
            this.resetMovieStateForNavigation(kinopoiskId);
        }

        return this.capturePageContext();
    }

    resetMovieStateForNavigation(kinopoiskId = null) {
        this.stopProgressUpdates();
        this.currentProgressRecord = null;
        this.currentWatchTarget = null;
        this.currentEpisodeHistory = {};
        this.selectedMovie = null;
        this.postRenderEnrichmentMovieId = null;
        this.renderEnrichmentSnapshot = null;
        this.personalStateSnapshot = null;
        this.franchiseState = null;
        if (this.franchiseObserver) {
            try { this.franchiseObserver.disconnect(); } catch { /* ignore */ }
            this.franchiseObserver = null;
        }
        if (this.preloadTimeout) {
            clearTimeout(this.preloadTimeout);
            this.preloadTimeout = null;
        }
        if (this.isVideoModalOpen) {
            try { this.closeVideoModal(); } catch { /* ignore */ }
        }
        // The dialog belongs to the film that is being left.
        this.closeRatingModal?.();
    }

    capturePageContext(movie = this.selectedMovie) {
        const kinopoiskId = String(movie?.kinopoiskId || movie?.id || this.activePageContext?.kinopoiskId || '');
        return {
            generation: this.activePageContext?.generation ?? this.pageGeneration,
            kinopoiskId
        };
    }

    isPageContextCurrent(context) {
        if (!context || !context.kinopoiskId) return false;
        // Keeps prototype-level legacy test harnesses usable; real managers always
        // initialize pageGeneration in the constructor and therefore never use it.
        const selectedMovieId = String(this.selectedMovie?.kinopoiskId || this.selectedMovie?.id || '');
        if (!this.activePageContext) {
            return this.pageGeneration === undefined && context.kinopoiskId === selectedMovieId;
        }
        return context.generation === this.activePageContext.generation
            && context.kinopoiskId === this.activePageContext.kinopoiskId
            && (!selectedMovieId || context.kinopoiskId === selectedMovieId);
    }

    invalidatePageGeneration() {
        this.stopProgressUpdates();
        this.pageGeneration += 1;
        this.activePageContext = null;
    }

    getModalStack() {
        if (!this.modalStack) {
            this.modalStack = new MovieDetailsModalStack({
                trapFocus: (event, dialog) => this.trapDialogFocus(event, dialog)
            });
            this.modalStack.attach(document);
        }
        return this.modalStack;
    }

    isDialogShown(dialog) {
        return Boolean(dialog) && dialog.style.display !== 'none';
    }

    getPlayerModal() {
        if (!this.playerModal) {
            this.playerModal = new MovieDetailsPlayerModal({
                getModal: () => this.elements?.videoPlayerModal,
                getRestoreDock: () => document.getElementById('restorePlayerBtn'),
                getCloseButton: () => this.elements?.closeVideoBtn,
                getRestoreTitle: () => {
                    if (!this.selectedMovie) return '';
                    const isEnglish = i18n.currentLocale === 'en';
                    return (isEnglish && this.selectedMovie.alternativeName)
                        ? this.selectedMovie.alternativeName
                        : (this.selectedMovie.name || 'Movie');
                },
                openDialog: (dialog) => this.openAccessibleDialog(dialog),
                closeDialog: (dialog) => this.closeAccessibleDialog(dialog),
                pausePlayback: () => this.tryPauseVideo()
            });
        }
        return this.playerModal;
    }

    isVideoPlayerShown() {
        return this.getPlayerModal().isShown();
    }

    // Escape/Tab precedence, topmost first. Player popovers sit above the
    // player dialog; trailer and rating dialogs open above the player.
    registerModalLayers() {
        const stack = this.getModalStack();
        const announceModal = () => document.getElementById('announceModal');
        // The shared ConfirmDialog handles its own Escape/Tab; this layer keeps the
        // page stack from treating the dialogs underneath it as topmost.
        stack.register('confirm', {
            order: 5,
            isOpen: () => Boolean(window.ConfirmDialog?.isOpen()),
            close: () => window.ConfirmDialog?.cancel(),
            getFocusContainer: () => window.ConfirmDialog?.getElement() || null,
            stopPropagation: true
        });
        // The stamp scene is a native modal <dialog> opened above the announce form.
        stack.register('announce-stamp', {
            order: 8,
            isOpen: () => announceStampLayer.isOpen(),
            close: () => announceStampLayer.close(),
            getFocusContainer: () => announceStampLayer.getElement()
        });
        stack.register('announce', {
            order: 10,
            isOpen: () => this.isDialogShown(announceModal()),
            close: () => this.closeAnnounceModal(),
            getFocusContainer: announceModal
        });
        stack.register('review-reader', {
            order: 20,
            isOpen: () => this.isDialogShown(this.elements.reviewReaderModal),
            close: () => this.closeReviewReader(),
            getFocusContainer: () => this.elements.reviewReaderModal
        });
        stack.register('torrent-panel', {
            order: 30,
            isOpen: () => this.isVideoPlayerShown() && this.elements.torrentSourcePanel?.hidden === false,
            close: () => {
                // The file choice is a step inside the panel, so Esc steps back first.
                const picker = this.elements.torrentSourcePanel.querySelector('#torrentFilePicker');
                if (picker && !picker.hidden) this.clearTorrentFileSelection();
                else this.closeTorrentPicker();
            }
        });
        stack.register('watch-room-invite', {
            order: 40,
            isOpen: () => this.isVideoPlayerShown() && this.elements.watchRoomInvitePopover?.hidden === false,
            close: () => this.closeWatchRoomInvite({ restoreFocus: true })
        });
        stack.register('episode-picker', {
            order: 50,
            stopPropagation: true,
            isOpen: () => this.isVideoPlayerShown() && Boolean(this.isEpisodePickerOpen),
            close: () => this.closeEpisodePicker()
        });
        stack.register('trailer', {
            order: 60,
            isOpen: () => this.isDialogShown(this.elements.trailerModal),
            close: () => this.closeTrailerModal(),
            getFocusContainer: () => this.elements.trailerModal
        });
        stack.register('rating', {
            order: 70,
            isOpen: () => this.isRatingDialogOpen(),
            close: () => this.closeRatingModal(),
            getFocusContainer: () => window.RatingDialog?.instance?.getElement() || null
        });
        stack.register('video-player', {
            order: 80,
            isOpen: () => this.isVideoPlayerShown(),
            close: () => this.closeVideoModal(),
            getFocusContainer: () => this.elements.videoPlayerModal
        });
    }

    openAccessibleDialog(dialog, trigger = document.activeElement) {
        if (!dialog) return;
        this._dialogTriggers ||= new WeakMap();
        this._dialogTriggers.set(dialog, trigger);
        dialog.style.display = 'flex';
        // Priority order, not document order: a selector list would pick the first match in the DOM.
        const target = ['[data-dialog-initial-focus]', '[autofocus]', '.modal-close', 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])']
            .map(selector => dialog.querySelector?.(selector))
            .find(Boolean) || dialog;
        target.focus?.();
    }

    closeAccessibleDialog(dialog) {
        if (!dialog) return;
        dialog.style.display = 'none';
        const trigger = this._dialogTriggers?.get(dialog);
        if (trigger?.isConnected && !trigger.disabled && trigger.offsetParent !== null) {
            trigger.focus?.();
        } else {
            this.elements.movieDetailsContainer?.focus?.();
        }
    }

    trapDialogFocus(event, dialog) {
        if (event.key !== 'Tab' || !dialog || dialog.style.display === 'none' || dialog.classList.contains('minimized-overlay')) return;
        const focusable = [...(dialog.querySelectorAll?.('button:not([disabled]), summary, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || [])]
            .filter(el => el.offsetParent !== null);
        if (focusable.length === 0) {
            event.preventDefault();
            dialog.focus?.();
            return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    relatedContentItemsMatch(left, right, leftOptions = {}, rightOptions = {}) {
        const leftIdentity = this.getRelatedContentIdentity(left, leftOptions);
        const rightIdentity = this.getRelatedContentIdentity(right, rightOptions);
        if (leftIdentity.kinopoiskId && rightIdentity.kinopoiskId) {
            return leftIdentity.kinopoiskId === rightIdentity.kinopoiskId;
        }
        return Boolean(
            leftIdentity.tmdbId &&
            rightIdentity.tmdbId &&
            leftIdentity.tmdbId === rightIdentity.tmdbId
        );
    }

    deduplicateRelatedContent(items, { allowGenericKinopoiskId = false } = {}) {
        if (!Array.isArray(items)) return [];
        const accepted = [];
        return items.filter(item => {
            const identity = this.getRelatedContentIdentity(item, { allowGenericKinopoiskId });
            if (!identity.kinopoiskId && !identity.tmdbId) return true;
            if (accepted.some(existing => this.relatedContentItemsMatch(
                existing,
                item,
                { allowGenericKinopoiskId },
                { allowGenericKinopoiskId }
            ))) return false;
            accepted.push(item);
            return true;
        });
    }

    renderSequelsAndPrequels(sequels, currentMovie = this.selectedMovie) {
        const uniqueSequels = this.deduplicateRelatedContent(sequels, { allowGenericKinopoiskId: true })
            .filter(item => !this.relatedContentItemsMatch(
                item,
                currentMovie,
                { allowGenericKinopoiskId: true },
                { allowGenericKinopoiskId: true }
            ));
        if (uniqueSequels.length === 0) return '';
        
        return `
            <div class="sequels-section" data-relation-count="${uniqueSequels.length}">
                <h3>${i18n.get('movie_details.sequels') || 'Сиквелы и приквелы'}</h3>
                <div class="sequels-container">
                    ${uniqueSequels.map(movie => {
                        const posterUrl = movie.poster?.previewUrl || movie.poster?.url || '/src/shared/assets/icons/app/icon48.png';
                        let name = (i18n.currentLocale === 'en' && movie.enName) ? movie.enName : (movie.name || movie.alternativeName || i18n.get('movie_card.unknown_movie'));
                        
                        // Fallback logic for name if it's missing (rare but possible)
                        if (!name && movie.alternativeName) name = movie.alternativeName;
                        if (!name && movie.enName) name = movie.enName;
                        
                        // Year handling - sometimes it's missing in the simplified object
                        const year = movie.year || (movie.releaseYears && movie.releaseYears.length > 0 ? movie.releaseYears[0].start : '') || '';
                        const identity = this.getRelatedContentIdentity(movie, { allowGenericKinopoiskId: true });
                        const movieId = identity.kinopoiskId;
                        const identityAttributes = `${movieId ? ` data-kinopoisk-id="${movieId}"` : ''}${identity.tmdbId ? ` data-tmdb-id="${identity.tmdbId}"` : ''}`;
                        const tagName = movieId ? 'a' : 'div';
                        const href = movieId ? ` href="movie-details.html?movieId=${movieId}"` : '';
                        const inertClass = movieId ? '' : ' sequel-card--inert';
                        
                        return `
                        <${tagName}${href} class="sequel-card${inertClass}"${identityAttributes}>
                            <div class="sequel-poster-container">
                                <img src="${this.escapeHtml(posterUrl)}"
                                     alt="${this.escapeHtml(name)}" 
                                     class="sequel-poster" 
                                     loading="lazy" 
                                     decoding="async"
                                     data-fallback="sequel-poster"
                                     data-sequel-id="${movieId || ''}"
                                     data-year="${this.escapeHtml(year)}">
                            </div>
                            <div class="sequel-info">
                                <span class="sequel-year">${year}</span>
                                <span class="sequel-title" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>
                            </div>
                        </${tagName}>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    }

    /**
     * Resolve localized recommendations section title based on media classification.
     * @param {Object} movie
     * @returns {string}
     */
    getRecommendationsSectionTitle(movie) {
        const classifier = (typeof MediaClassifier !== 'undefined')
            ? MediaClassifier
            : (typeof globalThis !== 'undefined' && globalThis.MediaClassifier ? globalThis.MediaClassifier : null);

        const section = classifier ? classifier.classifyHomeMedia(movie) : 'film';

        if (section === 'series') {
            return i18n.get('movie_details.similar_series') || 'Похожие сериалы';
        }
        if (section === 'cartoon') {
            return i18n.get('movie_details.similar_cartoons') || 'Похожие мультфильмы';
        }
        if (section === 'anime') {
            return i18n.get('movie_details.similar_anime') || 'Похожее';
        }
        return i18n.get('movie_details.similar_movies') || 'Похожие фильмы';
    }

    /**
     * Render lightweight placeholder with skeleton cards for recommendations.
     * @param {Object} movie
     * @returns {string}
     */
    renderRecommendationsSectionPlaceholder(movie) {
        if (!movie) return '';
        const sectionTitle = this.getRecommendationsSectionTitle(movie);

        return `
            <div class="movie-recommendations-section" id="movieRecommendationsSection" data-movie-id="${movie.kinopoiskId}">
                <div class="movie-recommendations-header">
                    <h3 class="movie-recommendations-title">${sectionTitle}</h3>
                    <div class="movie-recommendations-nav" id="movieRecommendationsNav" style="display: none;">
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--prev" data-action="scroll-recommendations-prev" aria-label="Предыдущие">
                            <svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>
                        </button>
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--next" data-action="scroll-recommendations-next" aria-label="Следующие">
                            <svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>
                        </button>
                    </div>
                </div>
                <div class="movie-recommendations-carousel" id="movieRecommendationsCarousel" tabindex="0" role="region" aria-label="${sectionTitle}">
                    ${this.renderRecommendationSkeletons(5)}
                </div>
            </div>
        `;
    }

    /**
     * Render compact skeleton cards.
     * @param {number} [count=5]
     * @returns {string}
     */
    renderRecommendationSkeletons(count = 5) {
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="movie-recommendations-skeleton-card" aria-hidden="true">
                    <div class="movie-recommendations-skeleton-poster"></div>
                    <div class="movie-recommendations-skeleton-title"></div>
                    <div class="movie-recommendations-skeleton-meta"></div>
                </div>
            `;
        }
        return html;
    }

    /**
     * Observe recommendation section or trigger deferred async load.
     * @param {Object} movie
     */
    observeOrLoadRecommendations(movie) {
        if (!movie) return;
        const sectionEl = document.getElementById('movieRecommendationsSection');
        if (!sectionEl) return;

        const scheduleLoad = () => {
            const load = () => {
                if (sectionEl.isConnected) this.loadRecommendationsAsync(movie);
            };

            // Let the first content frame and critical enrichment work settle
            // before starting the browser-context Kinopoisk scrape.
            if (typeof requestIdleCallback === 'function') {
                requestIdleCallback(load, { timeout: 1200 });
            } else {
                setTimeout(load, 120);
            }
        };

        if (typeof IntersectionObserver !== 'undefined') {
            if (this.recommendationsObserver) {
                this.recommendationsObserver.disconnect();
            }
            this.recommendationsObserver = new IntersectionObserver((entries) => {
                const entry = entries[0];
                if (entry && entry.isIntersecting) {
                    this.recommendationsObserver.disconnect();
                    this.recommendationsObserver = null;
                    scheduleLoad();
                }
            }, { rootMargin: '300px' });
            this.recommendationsObserver.observe(sectionEl);
        } else {
            scheduleLoad();
        }
    }

    /**
     * Asynchronously fetch, deduplicate, and render recommendations in MovieDetails.
     * @param {Object} movie
     */
    async loadRecommendationsAsync(movie) {
        if (!movie) return;
        const movieId = String(movie.kinopoiskId || movie.id);
        const pageContext = this.capturePageContext(movie);
        const state = this.recommendationsState || (this.recommendationsState = { movieId: null, status: 'idle', data: null });
        if (state.movieId === movieId && state.status === 'failed') {
            document.getElementById('movieRecommendationsSection')?.remove();
            return;
        }
        if (state.movieId === movieId && state.status === 'loading') return;

        let filteredRecs = state.movieId === movieId && state.status === 'ready' ? state.data : null;
        const recommendationUiTraceStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now();
        let recommendationLongTaskCount = 0;
        let recommendationLongTaskTotalMs = 0;
        let recommendationLongTaskObserver = null;
        try {
            if (typeof PerformanceObserver !== 'undefined') {
                recommendationLongTaskObserver = new PerformanceObserver((list) => {
                    list.getEntries().forEach(entry => {
                        recommendationLongTaskCount += 1;
                        recommendationLongTaskTotalMs += Number(entry.duration) || 0;
                    });
                });
                recommendationLongTaskObserver.observe({ type: 'longtask', buffered: false });
            }
        } catch {
            recommendationLongTaskObserver = null;
        }

        try {
            const fbMgr = (typeof firebaseManager !== 'undefined' && firebaseManager) ? firebaseManager : (typeof window !== 'undefined' && window.firebaseManager ? window.firebaseManager : null);
            if (!filteredRecs) {
                const recService = (fbMgr && typeof fbMgr.getRecommendationService === 'function')
                    ? fbMgr.getRecommendationService()
                    : (this.recommendationService || (typeof RecommendationService !== 'undefined' ? new RecommendationService({
                        tmdbService: fbMgr?.getTMDBService?.(),
                        idMappingService: fbMgr?.getIdMappingService?.()
                    }) : null));

                if (!recService) {
                    state.movieId = movieId;
                    state.status = 'failed';
                    document.getElementById('movieRecommendationsSection')?.remove();
                    return;
                }

                state.movieId = movieId;
                state.status = 'loading';
                this.perf?.mark('md:recommendations-start');
                const recommendationsRequest = this.perf?.requestStart('RECOMMENDATIONS', { purpose: 'recommendations' });
                const rawRecs = await recService.getRecommendationsForMovie(movie, {
                    targetCount: 10,
                    minFallbackThreshold: 6
                });
                this.perf?.requestEnd(recommendationsRequest);
                if (!this.isPageContextCurrent(pageContext)) {
                    if (state.movieId === movieId && state.status === 'loading') state.status = 'idle';
                    return;
                }

                const excludedKpIds = new Set([Number(movie.kinopoiskId), Number(movie.id)]);
                (movie.sequelsAndPrequels || []).forEach(seq => excludedKpIds.add(Number(seq.id || seq.filmId || seq.kinopoiskId)));
                filteredRecs = Array.isArray(rawRecs)
                    ? rawRecs.filter(r => Number(r.kinopoiskId) > 0 && !excludedKpIds.has(Number(r.kinopoiskId)))
                    : [];
                state.data = filteredRecs;
                state.status = 'ready';
            }

            if (!this.isPageContextCurrent(pageContext)) return;
            const sectionEl = document.getElementById('movieRecommendationsSection');
            const carouselEl = document.getElementById('movieRecommendationsCarousel');
            const navEl = document.getElementById('movieRecommendationsNav');

            // UI minimum viable count: 4
            if (filteredRecs.length < 4) {
                state.status = 'failed';
                if (sectionEl) sectionEl.remove();
                return;
            }

            if (carouselEl) {
                if (this.recommendationPosterObserver) {
                    this.recommendationPosterObserver.disconnect();
                    this.recommendationPosterObserver = null;
                }
                carouselEl.replaceChildren();
                const favService = (typeof FavoriteService !== 'undefined' && fbMgr?.getFavoriteService)
                    ? fbMgr.getFavoriteService()
                    : null;
                const currentUser = this.currentUser || fbMgr?.auth?.currentUser || null;

                let bookmarksMap = {};
                if (favService && currentUser?.uid) {
                    try {
                        const recKpIds = filteredRecs.map(r => Number(r.kinopoiskId)).filter(id => id > 0);
                        if (recKpIds.length > 0 && typeof favService.getBookmarksBatch === 'function') {
                            bookmarksMap = (await favService.getBookmarksBatch(currentUser.uid, recKpIds)) || {};
                            if (!this.isPageContextCurrent(pageContext)) return;
                        }
                    } catch (bErr) {
                        console.warn('[MovieDetails] Failed to load bookmarks batch for recommendations:', bErr);
                        bookmarksMap = {};
                    }
                }

                const renderStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now();
                const cardFragment = document.createDocumentFragment();
                const deferredPosterImages = [];
                const initialPosterCount = Math.min(4, filteredRecs.length);

                filteredRecs.forEach((rec, index) => {
                    const kpId = Number(rec.kinopoiskId);
                    const deferPoster = index >= initialPosterCount;
                    const bookmark = bookmarksMap ? bookmarksMap[kpId] : null;
                    const isFav = bookmark?.status === 'favorite';
                    const isWatch = bookmark?.status === 'watching';
                    const isPlan = bookmark?.status === 'plan_to_watch';
                    const isDone = bookmark?.status === 'watched';

                    const card = MovieCard.create({
                        movie: {
                            kinopoiskId: kpId,
                            tmdbId: rec.tmdbId,
                            name: rec.name,
                            alternativeName: rec.alternativeName,
                            posterUrl: rec.posterUrl,
                            year: rec.year,
                            genres: rec.genres || RecommendationService.genreNames(rec.genreIds),
                            mediaType: rec.mediaType,
                            kpRating: rec.kpRating || rec.ratingKp,
                            imdbRating: rec.imdbRating,
                            kpVotes: rec.kpVotes,
                            imdbVotes: rec.imdbVotes
                        },
                        isFavorite: isFav,
                        isWatching: isWatch,
                        isInWatchlist: isPlan,
                        isWatched: isDone
                    }, {
                        variant: 'search',
                        showThreeDotMenu: true,
                        showFavorite: true,
                        showWatching: true,
                        showWatched: true,
                        showWatchlist: true,
                        showAddToCollection: true,
                        availableCollections: this.availableCollections,
                        lazyPoster: true,
                        deferPoster
                    });

                    cardFragment.appendChild(card);

                    const posterImage = card.querySelector('.mc-poster');
                    if (posterImage) {
                        if (posterImage.dataset.deferredPosterUrl) {
                            deferredPosterImages.push(posterImage);
                        }
                        let posterMetricsLogged = false;
                        const logPosterMetrics = () => {
                            if (posterMetricsLogged) return;
                            // Deferred cards initially contain the tiny app icon;
                            // only measure the real poster after it is activated.
                            if (posterImage.dataset.deferredPosterUrl) return;
                            posterMetricsLogged = true;
                            const renderedWidth = posterImage.clientWidth || 0;
                            const renderedHeight = posterImage.clientHeight || 0;
                            const naturalWidth = posterImage.naturalWidth || 0;
                            const naturalHeight = posterImage.naturalHeight || 0;
                            const resourceEntry = typeof performance !== 'undefined'
                                && typeof performance.getEntriesByName === 'function'
                                ? performance.getEntriesByName(posterImage.currentSrc || posterImage.src).at(-1)
                                : null;
                            console.info('[RecommendationImageTrace]', {
                                kinopoiskId: kpId,
                                recommendationSource: rec.recommendationSource || 'unknown',
                                posterUrl: rec.posterUrl || null,
                                naturalWidth,
                                naturalHeight,
                                renderedWidth,
                                renderedHeight,
                                widthScale: renderedWidth > 0 ? Number((naturalWidth / renderedWidth).toFixed(2)) : null,
                                heightScale: renderedHeight > 0 ? Number((naturalHeight / renderedHeight).toFixed(2)) : null,
                                resourceDurationMs: resourceEntry?.duration ? Number(resourceEntry.duration.toFixed(2)) : null,
                                transferSize: resourceEntry?.transferSize || null,
                                encodedBodySize: resourceEntry?.encodedBodySize || null,
                                decodedBodySize: resourceEntry?.decodedBodySize || null
                            });
                        };

                        posterImage.addEventListener('load', logPosterMetrics, { once: true });
                        posterImage.addEventListener('error', () => {
                            console.warn('[RecommendationImageTrace] poster-load-failed', {
                                kinopoiskId: kpId,
                                posterUrl: rec.posterUrl || null
                            });
                        }, { once: true });
                        if (posterImage.complete) setTimeout(logPosterMetrics, 0);
                    }
                });

                const appendStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now();
                carouselEl.appendChild(cardFragment);
                const appendMs = (typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now()) - appendStartedAt;

                // This read intentionally happens once, after the batch append,
                // so layout is not forced for every individual recommendation.
                const layoutStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now();
                const hasOverflow = carouselEl.scrollWidth > carouselEl.clientWidth + 10;
                const layoutMs = (typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now()) - layoutStartedAt;

                console.info('[RecommendationRenderTrace]', {
                    stage: 'cards-mounted',
                    movieId,
                    cardCount: filteredRecs.length,
                    initialPosterCount,
                    deferredPosterCount: deferredPosterImages.length,
                    availableCollectionsCount: Array.isArray(this.availableCollections) ? this.availableCollections.length : 0,
                    buildMs: Number((appendStartedAt - renderStartedAt).toFixed(2)),
                    appendMs: Number(appendMs.toFixed(2)),
                    layoutMs: Number(layoutMs.toFixed(2)),
                    totalMs: Number(((typeof performance !== 'undefined' && typeof performance.now === 'function'
                        ? performance.now()
                        : Date.now()) - renderStartedAt).toFixed(2)),
                    domNodeCount: carouselEl.querySelectorAll('*').length,
                    hasOverflow
                });

                const activateDeferredPoster = (posterImage) => {
                    const sourceUrl = posterImage?.dataset?.deferredPosterUrl;
                    if (!sourceUrl || posterImage.dataset.posterLoading === 'true') return;

                    posterImage.dataset.posterLoading = 'true';
                    delete posterImage.dataset.deferredPosterUrl;
                    posterImage.src = sourceUrl;
                };

                if (deferredPosterImages.length > 0) {
                    if (typeof IntersectionObserver !== 'undefined') {
                        this.recommendationPosterObserver = new IntersectionObserver((entries) => {
                            entries.forEach(entry => {
                                if (!entry.isIntersecting) return;
                                activateDeferredPoster(entry.target);
                                this.recommendationPosterObserver?.unobserve(entry.target);
                            });
                        // Keep the preload window smaller than a card. A broad margin
                        // made every deferred large Kinopoisk poster decode during
                        // initial paint on short carousels.
                        }, { root: carouselEl, rootMargin: '0px 96px', threshold: 0.01 });
                        deferredPosterImages.forEach(posterImage => this.recommendationPosterObserver.observe(posterImage));
                    } else {
                        deferredPosterImages.forEach((posterImage, index) => {
                            setTimeout(() => activateDeferredPoster(posterImage), index * 80);
                        });
                    }
                }

                // Show navigation buttons if carousel has horizontal overflow
                if (navEl && hasOverflow) {
                    navEl.style.display = 'flex';
                }

            }
        } catch (err) {
            if (!this.isPageContextCurrent(pageContext)) return;
            state.movieId = movieId;
            state.status = 'failed';
            console.warn('[MovieDetails] Failed to load recommendations asynchronously:', err);
            document.getElementById('movieRecommendationsSection')?.remove();
        } finally {
            recommendationLongTaskObserver?.disconnect();
            const traceNow = typeof performance !== 'undefined' && typeof performance.now === 'function'
                ? performance.now()
                : Date.now();
            console.info('[RecommendationRenderTrace]', {
                stage: 'complete',
                movieId,
                totalMs: Number((traceNow - recommendationUiTraceStartedAt).toFixed(2)),
                longTaskCount: recommendationLongTaskCount,
                longTaskTotalMs: Number(recommendationLongTaskTotalMs.toFixed(2))
            });
        }
    }

    /**
     * Resolve cast credits with canonical preference and legacy fallback adapter.
     * @param {Object} movie 
     * @returns {Array<Object>}
     */
    getMovieCast(movie) {
        if (!movie || typeof movie !== 'object') return [];
        // The whole credited cast, as MediaAggregatorService.MAX_CAST keeps it: a cut
        // at 30 hid people whose own page lists this title.
        const castLimit = 150;

        // 1. Canonical credits.cast
        if (Array.isArray(movie.credits?.cast) && movie.credits.cast.length > 0) {
            return [...movie.credits.cast]
                .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
                .slice(0, castLimit);
        }

        // 2. Legacy movie.persons fallback
        if (Array.isArray(movie.persons) && movie.persons.length > 0) {
            const legacyActors = movie.persons
                .filter(p => p && (p.enProfession || '').toUpperCase() === 'ACTOR')
                .filter(p => p.name || p.enName)
                .slice(0, castLimit);

            if (legacyActors.length > 0) {
                return legacyActors.map((p, idx) => ({
                    id: p.id ? `kp:${p.id}` : `cast:${idx}`,
                    kpPersonId: p.id ? Number(p.id) : null,
                    tmdbPersonId: null,
                    name: (p.name || p.enName || '').trim(),
                    originalName: p.enName ? String(p.enName).trim() : null,
                    photoUrl: p.photo || null,
                    role: 'ACTOR',
                    character: p.description ? String(p.description).trim() : null,
                    job: 'Actor',
                    department: 'Acting',
                    order: idx,
                    providerSource: 'KP'
                }));
            }
        }

        // 3. Legacy movie.tmdbCredits fallback
        if (Array.isArray(movie.tmdbCredits?.cast) && movie.tmdbCredits.cast.length > 0) {
            const validTmdb = movie.tmdbCredits.cast
                .filter(p => p && (p.name || p.original_name || p.originalName))
                .slice(0, castLimit);

            if (validTmdb.length > 0) {
                return validTmdb.map((p, idx) => ({
                    id: p.id ? `tmdb:${p.id}` : `cast:${idx}`,
                    kpPersonId: null,
                    tmdbPersonId: p.id ? Number(p.id) : null,
                    name: p.name || p.original_name || '',
                    originalName: p.originalName || p.original_name || null,
                    photoUrl: p.photoUrl || (p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : (p.photo || null)),
                    role: 'ACTOR',
                    character: p.character || null,
                    job: 'Actor',
                    department: 'Acting',
                    order: typeof p.order === 'number' ? p.order : idx,
                    providerSource: 'TMDB'
                })).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
            }
        }

        return [];
    }

    /**
     * Resolve crew credits with canonical preference and legacy fallback adapter.
     * @param {Object} movie 
     * @returns {Array<Object>}
     */
    getMovieCrew(movie) {
        if (!movie || typeof movie !== 'object') return [];

        // 1. Canonical credits.crew
        if (Array.isArray(movie.credits?.crew) && movie.credits.crew.length > 0) {
            return movie.credits.crew.slice(0, 30);
        }

        // 2. Legacy movie.persons fallback
        if (Array.isArray(movie.persons) && movie.persons.length > 0) {
            const canonicalTaxonomyMap = {
                'DIRECTOR': 'DIRECTOR',
                'WRITER': 'WRITER',
                'PRODUCER': 'PRODUCER',
                'COMPOSER': 'COMPOSER',
                'OPERATOR': 'CINEMATOGRAPHY',
                'EDITOR': 'EDITOR',
                'DESIGNER': 'DESIGNER'
            };

            const legacyCrew = movie.persons
                .filter(p => p && (p.enProfession || '').toUpperCase() !== 'ACTOR')
                .filter(p => p.name || p.enName)
                .slice(0, 30);

            if (legacyCrew.length > 0) {
                return legacyCrew.map((p, idx) => {
                    const prof = (p.enProfession || '').toUpperCase();
                    const canonicalRole = canonicalTaxonomyMap[prof] || 'OTHER';
                    return {
                        id: p.id ? `kp:${p.id}` : `crew:${idx}`,
                        kpPersonId: p.id ? Number(p.id) : null,
                        tmdbPersonId: null,
                        name: (p.name || p.enName || '').trim(),
                        originalName: p.enName ? String(p.enName).trim() : null,
                        photoUrl: p.photo || null,
                        role: canonicalRole,
                        character: null,
                        job: p.profession || prof,
                        department: canonicalRole,
                        order: null,
                        providerSource: 'KP'
                    };
                });
            }
        }

        // 3. Legacy movie.tmdbCredits fallback
        if (Array.isArray(movie.tmdbCredits?.crew) && movie.tmdbCredits.crew.length > 0) {
            const mapTmdbRole = (member) => {
                const job = (member.job || '').toLowerCase();
                const dept = (member.department || '').toLowerCase();
                if (job === 'director' || dept === 'directing') return 'DIRECTOR';
                if (job.includes('writer') || job.includes('screenplay') || job.includes('story') || dept === 'writing') return 'WRITER';
                if (job.includes('producer') || job.includes('executive producer') || dept === 'production') return 'PRODUCER';
                if (job.includes('composer') || job.includes('original music') || job.includes('music') || dept === 'sound') return 'COMPOSER';
                if (job.includes('cinematograph') || job.includes('photography') || dept === 'camera') return 'CINEMATOGRAPHY';
                if (job.includes('editor') || dept === 'editing') return 'EDITOR';
                if (job.includes('production design') || job.includes('art direction') || dept === 'art') return 'DESIGNER';
                return 'OTHER';
            };

            const validTmdbCrew = movie.tmdbCredits.crew
                .filter(p => p && (p.name || p.original_name || p.originalName))
                .slice(0, 30);

            if (validTmdbCrew.length > 0) {
                return validTmdbCrew.map((p, idx) => ({
                    id: p.id ? `tmdb:${p.id}` : `crew:${idx}`,
                    kpPersonId: null,
                    tmdbPersonId: p.id ? Number(p.id) : null,
                    name: p.name || p.original_name || '',
                    originalName: p.originalName || p.original_name || null,
                    photoUrl: p.photoUrl || (p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : (p.photo || null)),
                    role: mapTmdbRole(p),
                    character: null,
                    job: p.job || 'Crew',
                    department: p.department || 'Crew',
                    order: null,
                    providerSource: 'TMDB'
                }));
            }
        }

        return [];
    }

    /**
     * Format crew names for a specific canonical role with deduplication and bounded count.
     * @param {Array<Object>} crew 
     * @param {string} role 
     * @param {number} maxCount 
     * @returns {string}
     */
    formatCrewCategory(crew, role, maxCount = 5) {
        if (!Array.isArray(crew) || crew.length === 0) return '';
        const members = crew.filter(c => c && c.role === role && c.name && typeof c.name === 'string' && c.name.trim().length > 0);
        if (members.length === 0) return '';

        const seenKeys = new Set();
        const uniqueMembers = [];

        for (const m of members) {
            const key = m.id || (m.kpPersonId ? `kp:${m.kpPersonId}` : (m.tmdbPersonId ? `tmdb:${m.tmdbPersonId}` : m.name.trim().toLowerCase()));
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                uniqueMembers.push(m);
            }
        }

        if (uniqueMembers.length === 0) return '';
        const visible = uniqueMembers.slice(0, maxCount);
        const remaining = uniqueMembers.length - visible.length;

        const renderedItems = visible.map(m => {
            const personKey = (typeof m.id === 'string' && /^(tmdb|kp):\d+$/i.test(m.id.trim()))
                ? m.id.trim()
                : (m.kpPersonId && Number(m.kpPersonId) > 0 ? `kp:${m.kpPersonId}` : (m.tmdbPersonId && Number(m.tmdbPersonId) > 0 ? `tmdb:${m.tmdbPersonId}` : null));
            
            const escapedName = this.escapeHtml(m.name.trim());
            if (personKey) {
                return `<a href="../person-details/person-details.html?personKey=${encodeURIComponent(personKey)}" class="crew-link">${escapedName}</a>`;
            }
            return escapedName;
        });

        return renderedItems.join(', ') + (remaining > 0 ? ` +${remaining}` : '');
    }

    /**
     * Render single actor card markup.
     * @param {Object} actor 
     * @returns {string}
     */
    /**
     * TMDB's notes after a character, «(voice)», «(uncredited)» and «(archive footage)»,
     * in the interface language, with the person page's words.
     * @param {string} text
     * @returns {string}
     */
    localizeCreditNotes(text) {
        if (!text) return '';
        return text.replace(/\((voice|uncredited|archive footage)\)/gi, (match, note) => {
            const key = `person_details.credit_notes.${note.toLowerCase().replace(' ', '_')}`;
            const label = i18n.get(key);
            return label && label !== key ? `(${label})` : match;
        });
    }

    renderActorCard(actor, options = null) {
        if (!actor) return '';
        const photoUrl = actor.photoUrl || actor.photo || '';
        const isEnglish = i18n.currentLocale === 'en';
        const name = (isEnglish && actor.originalName)
            ? actor.originalName
            : (actor.name || actor.originalName || actor.enName || i18n.get('movie_details.actors_tab.unknown'));
        // Kinopoisk's Cyrillic character where it has one, outside the English interface;
        // TMDB's notes such as «(voice)» in the interface language.
        const character = this.localizeCreditNotes(((!isEnglish && actor.characterLocal) || actor.character || actor.description || '').trim());
        // A series lists how many episodes each actor played in: the main cast and a
        // one-episode guest read differently.
        const episodes = Number(actor.episodeCount);
        let episodesLabel = '';
        if (Number.isInteger(episodes) && episodes > 0) {
            let plural = 'many';
            try {
                plural = new Intl.PluralRules(isEnglish ? 'en' : 'ru').select(episodes);
            } catch { /* The plural form only picks a word. */ }
            const unit = { one: 'episodes_one', few: 'episodes_few' }[plural] || 'episodes_many';
            episodesLabel = `${episodes} ${i18n.get(`movie_details.actors_tab.${unit}`)}`;
        }

        const personKey = (typeof actor.id === 'string' && /^(tmdb|kp):\d+$/i.test(actor.id.trim()))
            ? actor.id.trim()
            : (actor.kpPersonId && Number(actor.kpPersonId) > 0 ? `kp:${actor.kpPersonId}` : (actor.tmdbPersonId && Number(actor.tmdbPersonId) > 0 ? `tmdb:${actor.tmdbPersonId}` : null));

        const isClickable = Boolean(personKey);
        const cardTag = isClickable ? 'a' : 'div';
        const remainingClass = options?.remaining ? ' actor-card--remaining' : '';
        const hiddenAttr = options?.hidden ? ' hidden' : '';
        // Hybrid casts are keyed by TMDB id but usually carry the matched KP person id.
        const kpPersonId = Number(actor.kpPersonId) > 0
            ? Number(actor.kpPersonId)
            : Number(/^kp:(\d+)$/i.exec(personKey || '')?.[1]) || null;
        const kpAttr = kpPersonId ? ` data-kp-person-id="${kpPersonId}"` : '';
        const linkAttrs = isClickable
            ? `href="../person-details/person-details.html?personKey=${encodeURIComponent(personKey)}" class="actor-card actor-card--link${remainingClass}" aria-label="${this.escapeHtml(name)}"${hiddenAttr}${kpAttr}`
            : `class="actor-card${remainingClass}"${hiddenAttr}${kpAttr}`;

        return `
            <${cardTag} ${linkAttrs}>
                <div class="actor-photo-container">
                    ${photoUrl ? `
                    <img src="${this.escapeHtml(photoUrl)}" alt="${this.escapeHtml(name)}" class="actor-photo" loading="lazy" decoding="async">
                    ` : `
                    <div class="actor-placeholder">
                        <svg data-icon="USER" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2A4 4 0 1 0 10 10A4 4 0 1 0 10 2Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 12C13.6 12 16 13.8 16.6 16.2C16.7 16.7 16.4 17 15.9 17H4.1C3.6 17 3.3 16.7 3.4 16.2C4 13.8 6.4 12 10 12Z"/></svg>
                    </div>
                    `}
                </div>
                <div class="actor-info">
                    <div class="actor-name">${this.escapeHtml(name)}</div>
                    ${character ? `<div class="actor-character" title="${this.escapeHtml(character)}">${this.escapeHtml(character)}</div>` : ''}
                    ${episodesLabel ? `<div class="actor-episodes">${this.escapeHtml(episodesLabel)}</div>` : ''}
                </div>
            </${cardTag}>
        `;
    }

    /**
     * Show each actor's age at the film's release. Runs when the Actors tab is
     * opened, not on page load, and only for the cards on screen: the collapsed
     * grid shows three rows, and the rest are read when it expands. Each run costs
     * at most one batched Kinopoisk request for people whose birth date is not
     * cached yet (see ActorAgeService), even for a cast of 150.
     * @param {Object} movie
     */
    async hydrateActorAges(movie) {
        if (typeof ActorAgeService === 'undefined') return;
        const grid = document.getElementById('actorsGrid');
        if (!grid) return;
        const key = String(movie?.kinopoiskId || movie?.id || '');
        // The grid counted its columns while its tab was hidden; count them again now
        // that it shows, so the cards on screen are the ones asked for.
        const toggle = grid.closest('.actors-tab-wrapper')?.querySelector('[data-action="toggle-actors"]');
        this.applyActorsGridVisibility(grid, toggle?.getAttribute('aria-expanded') === 'true');
        const cards = Array.from(grid.querySelectorAll('.actor-card[data-kp-person-id]'))
            .filter(card => !card.hidden && card.dataset.ageFor !== key);
        if (cards.length === 0) return;
        cards.forEach(card => { card.dataset.ageFor = key; });

        const releaseDate = typeof movie?.premiere?.world === 'string' ? movie.premiere.world : null;
        const release = { date: releaseDate, year: movie?.year || null };
        if (!releaseDate && !release.year) return;

        try {
            this.actorAgeService ||= new ActorAgeService({
                kinopoiskService: window.kinopoiskService || (typeof KinopoiskService !== 'undefined' ? new KinopoiskService() : null)
            });
            const birthDates = await this.actorAgeService.getBirthDates(cards.map(card => card.dataset.kpPersonId));
            if (!grid.isConnected) return;
            const units = [i18n.get('movie_details.actors_tab.age_one'), i18n.get('movie_details.actors_tab.age_few'), i18n.get('movie_details.actors_tab.age_many')];
            const title = i18n.get('movie_details.actors_tab.age_title');
            for (const card of cards) {
                const age = ActorAgeService.computeAgeAtRelease(birthDates.get(Number(card.dataset.kpPersonId)), release);
                const info = card.querySelector('.actor-info');
                if (age === null || !info || info.querySelector('.actor-age')) continue;
                const label = document.createElement('div');
                label.className = 'actor-age';
                label.title = title;
                label.textContent = `${age} ${Utils.selectRussianPlural(age, units)}`;
                info.appendChild(label);
            }
        } catch (error) {
            // Ages are decoration: let the next tab open retry.
            cards.forEach(card => { delete card.dataset.ageFor; });
            console.warn('Actor ages unavailable:', error?.message);
        }
    }

    /**
     * Render entire actors tab content with 16-card initial view and expandable remaining cards.
     * @param {Array<Object>} cast 
     * @returns {string}
     */
    renderActorsTab(cast) {
        if (!Array.isArray(cast) || cast.length === 0) {
            return `<div class="no-data-placeholder"><p>${i18n.get('movie_details.actors_tab.no_data')}</p></div>`;
        }

        const boundedCast = cast.slice(0, 150);

        return `
            <div class="actors-tab-wrapper">
                <div class="actors-grid" id="actorsGrid">
                    ${boundedCast.map(actor => this.renderActorCard(actor)).join('')}
                </div>
                <div class="actors-expand-container">
                    <button type="button" class="btn-show-more-actors" data-action="toggle-actors" aria-expanded="false" aria-controls="actorsGrid">
                        Показать ещё
                    </button>
                </div>
            </div>
        `;
    }

    /**
     * Read the number of columns produced by the CSS grid.
     * CSS remains the responsive layout authority; this only adapts visibility.
     * @param {HTMLElement} grid
     * @returns {number}
     */
    getActorsGridColumnCount(grid) {
        if (!grid || typeof getComputedStyle !== 'function') return 1;
        const template = getComputedStyle(grid).gridTemplateColumns || '';
        const columnCount = template.split(/\s+/).filter(Boolean).length;
        return Math.max(1, columnCount);
    }

    /**
     * Apply three complete rows while collapsed, or reveal every card when expanded.
     * @param {HTMLElement} grid
     * @param {boolean} expanded
     */
    applyActorsGridVisibility(grid, expanded = false) {
        if (!grid) return;

        const cards = Array.from(grid.querySelectorAll(':scope > .actor-card'));
        const columnCount = this.getActorsGridColumnCount(grid);
        const initialVisibleCount = Math.min(cards.length, columnCount * 3);
        const hiddenCount = expanded ? 0 : Math.max(0, cards.length - initialVisibleCount);

        grid.dataset.initialVisibleCount = String(initialVisibleCount);
        grid.dataset.expanded = String(expanded);
        cards.forEach((card, index) => {
            card.hidden = !expanded && index >= initialVisibleCount;
        });

        const wrapper = grid.closest('.actors-tab-wrapper');
        const button = wrapper?.querySelector('[data-action="toggle-actors"]');
        const expandContainer = button?.closest('.actors-expand-container');
        if (button) {
            button.setAttribute('aria-expanded', String(expanded));
            button.removeAttribute('data-remaining-count');
            button.textContent = expanded ? 'Скрыть' : `Показать ещё ${hiddenCount}`;
        }
        if (expandContainer) {
            expandContainer.hidden = hiddenCount === 0;
        }
    }

    disconnectActorsGridObserver() {
        if (this.actorsGridResizeObserver) {
            this.actorsGridResizeObserver.disconnect();
            this.actorsGridResizeObserver = null;
        }
    }

    setupActorsGridVisibility() {
        this.disconnectActorsGridObserver();
        const grid = document.getElementById('actorsGrid');
        if (!grid) return;

        const button = grid.closest('.actors-tab-wrapper')?.querySelector('[data-action="toggle-actors"]');
        const applyCurrentState = () => {
            if (!grid.isConnected) return;
            const expanded = button?.getAttribute('aria-expanded') === 'true';
            this.applyActorsGridVisibility(grid, expanded);
        };

        applyCurrentState();

        if (typeof ResizeObserver === 'function') {
            this.actorsGridResizeObserver = new ResizeObserver(() => {
                if (button?.getAttribute('aria-expanded') !== 'true') {
                    applyCurrentState();
                }
            });
            this.actorsGridResizeObserver.observe(grid);
        }
    }

    renderAwardsTab(awards) {
        if (!awards || awards.length === 0 || typeof AwardsList === 'undefined') {
            return `<div class="no-data-placeholder"><p>${i18n.get('movie_details.awards_tab.no_data')}</p></div>`;
        }
        return AwardsList.render(awards, { mode: 'film', i18n, idPrefix: 'movieAwards' });
    }

    createMovieFramesSection(movie) {
        const frameSource = Array.isArray(movie.frames) ? movie.frames :
            (Array.isArray(movie.images) ? movie.images : []);
        // TMDB contributes one backdrop URL, while this UI expects a frame array.
        // Treat it as a single frame instead of calling Array.prototype.map on a string.
        let frames = frameSource.length > 0 ? frameSource :
            (typeof movie.backdrop === 'string' && movie.backdrop ? [{ url: movie.backdrop, type: 'backdrop' }] : []);
        if (!frames.length && movie.posterUrl) {
            frames = [{ url: movie.posterUrl, type: 'poster' }];
        }
        if (!frames.length) return '';

        const displayFrames = frames.slice(0, 6);
        movie.displayFrames = displayFrames;

        const framesHTML = displayFrames.map((frame, index) => {
            const frameUrl = typeof frame === 'string' ? frame : (frame.url || frame.previewUrl || '');
            if (!frameUrl) return '';
            return `<div class="movie-frame" data-frame-url="${this.escapeHtml(frameUrl)}" data-frame-index="${index}"><img src="${this.escapeHtml(frameUrl)}" alt="Кадр" class="movie-frame-image" loading="lazy" decoding="async" data-fallback="frame"></div>`;
        }).join('');

        return framesHTML ? `<div class="movie-frames-section"><h4>${i18n.get('movie_details.frames')}</h4><div class="movie-frames-grid">${framesHTML}</div></div>` : '';
    }

    translateVideoType(type) {
        if (!type || typeof type !== 'string') return 'Видео';
        const map = {
            'trailer': 'Трейлер',
            'teaser': 'Тизер',
            'clip': 'Клип',
            'featurette': 'Фрагмент',
            'behind the scenes': 'О съемках',
            'bloopers': 'Неудачные дубли'
        };
        return map[type.trim().toLowerCase()] || type;
    }

    /**
     * Pure sorting and ranking function for videos.
     * Tier 1: Official Trailer
     * Tier 2: Official Teaser
     * Tier 3: Non-official Trailer
     * Tier 4: Non-official Teaser
     * Tier 5: Other videos
     * Inside tiers: Preferred language (ru) -> English (en) -> recency.
     * @param {Array<Object>} videos 
     * @param {string} preferredLanguage 
     * @returns {Array<Object>}
     */
    rankVideos(videos, preferredLanguage = 'ru') {
        if (!Array.isArray(videos) || videos.length === 0) return [];
        const prefLang = (preferredLanguage || 'ru').toLowerCase();
        
        const getVideoScore = (v) => {
            if (!v) return -1;
            const type = (v.type || '').toLowerCase().trim();
            const isOfficial = Boolean(v.official);
            const lang = (v.language || v.iso_639_1 || '').toLowerCase().trim();
            
            let typeScore = 10;
            if (type === 'trailer') {
                typeScore = isOfficial ? 1000 : 600;
            } else if (type === 'teaser') {
                typeScore = isOfficial ? 800 : 400;
            } else if (type === 'clip') {
                typeScore = 200;
            } else if (type === 'featurette') {
                typeScore = 100;
            } else if (type === 'behind the scenes') {
                typeScore = 50;
            }
            
            let langScore = 0;
            if (lang === prefLang) {
                langScore = 50;
            } else if (lang === 'en') {
                langScore = 10;
            }
            
            return typeScore + langScore;
        };
        
        return [...videos]
            .filter(v => v && ((v.provider || v.site || '').toLowerCase() === 'youtube' ? Boolean(v.key && String(v.key).trim()) : Boolean(v.videoUrl)))
            .sort((a, b) => {
                const scoreDiff = getVideoScore(b) - getVideoScore(a);
                if (scoreDiff !== 0) return scoreDiff;
                const dateA = a.publishedAt || a.published_at ? new Date(a.publishedAt || a.published_at).getTime() : 0;
                const dateB = b.publishedAt || b.published_at ? new Date(b.publishedAt || b.published_at).getTime() : 0;
                return dateB - dateA;
            });
    }

    /**
     * Deterministic pure selector for primary trailer.
     * @param {Array<Object>} videos 
     * @param {string} preferredLanguage 
     * @returns {Object|null}
     */
    selectPrimaryTrailer(videos, preferredLanguage = 'ru') {
        if (!Array.isArray(videos) || videos.length === 0) return null;
        const ranked = this.rankVideos(videos, preferredLanguage);
        if (ranked.length === 0) return null;
        
        // Find best trailer or teaser first
        const candidate = ranked.find(v => {
            const type = (v.type || '').toLowerCase().trim();
            return type === 'trailer' || type === 'teaser';
        }) || ranked[0];
        
        if (!candidate) return null;
        
        return {
            provider: candidate.provider || candidate.site || 'YouTube',
            key: candidate.key ? String(candidate.key).trim() : null,
            name: String(candidate.name || candidate.title || 'Трейлер').trim(),
            type: String(candidate.type || 'Trailer').trim(),
            official: Boolean(candidate.official),
            language: candidate.language || candidate.iso_639_1 || null,
            posterUrl: candidate.posterUrl || null,
            duration: candidate.duration || '',
            videoUrl: candidate.videoUrl || null
        };
    }

    /**
     * Resolve primary trailer and its source synchronously from movie DTO following source hierarchy:
     * 1. TMDB Structured Videos (movie.videos) -> 'TMDB_STRUCTURED'
     * 2. KP / Legacy Structured Trailers (movie.trailers / movie.trailer) -> 'KP_STRUCTURED'
     * Returns { trailer: Object, source: string } or null if scraper fallback is needed.
     * @param {Object} movie 
     * @param {string} [preferredLanguage='ru']
     * @returns {{ trailer: Object, source: string }|null}
     */
    resolvePrimaryTrailer(movie, preferredLanguage = 'ru') {
        if (!movie) return null;
        
        // 1. TMDB Structured Videos Priority
        if (Array.isArray(movie.videos) && movie.videos.length > 0) {
            const primaryTrailer = this.selectPrimaryTrailer(movie.videos, preferredLanguage);
            if (primaryTrailer) {
                return { trailer: primaryTrailer, source: 'TMDB_STRUCTURED' };
            }
        }
        
        // 2. KP / Legacy Structured Trailers Priority
        if (Array.isArray(movie.trailers) && movie.trailers.length > 0) {
            const kpTrailer = this.selectPrimaryTrailer(movie.trailers, preferredLanguage);
            if (kpTrailer) {
                return { trailer: kpTrailer, source: 'KP_STRUCTURED' };
            }
        } else if (movie.trailer && (movie.trailer.videoUrl || movie.trailer.key)) {
            return { trailer: movie.trailer, source: 'KP_STRUCTURED' };
        }
        
        return null;
    }

    /**
     * Resolve and render primary trailer following source hierarchy:
     * 1. TMDB Structured Videos (movie.videos)
     * 2. KP / Legacy Structured Trailers (movie.trailers / movie.trailer)
     * 3. Scraper Fallback (TrailerParsingService)
     * @param {Object} movie 
     */
    resolveAndRenderTrailer(movie) {
        if (!movie) return;
        const pageContext = this.capturePageContext(movie);
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        
        const primaryTrailerResult = this.resolvePrimaryTrailer(movie);
        if (primaryTrailerResult) {
            console.log(`[MovieDetails] Trailer source: ${primaryTrailerResult.source}`);
            this.renderTrailerBlock(primaryTrailerResult.trailer, primaryTrailerResult.source);
            return;
        }
        
        // 3. Scraper Fallback
        this.loadTrailerFallback(movie.kinopoiskId, isSeries, pageContext);
    }

    renderVideosSection(videos, excludeKey = null) {
        if (!Array.isArray(videos) || videos.length === 0) return '';
        const rankedVideos = this.rankVideos(videos);
        const youtubeVideos = rankedVideos.filter(v => v && (v.provider || v.site || '').toLowerCase() === 'youtube' && v.key && String(v.key).trim().length > 0);
        if (youtubeVideos.length === 0) return '';
        
        // Deduplicate by key and filter out excludeKey if provided
        const seenKeys = new Set();
        const uniqueVideos = [];
        const normalizedExclude = excludeKey ? String(excludeKey).trim() : null;

        for (const v of youtubeVideos) {
            const key = String(v.key).trim();
            if (normalizedExclude && key === normalizedExclude) continue;
            if (!seenKeys.has(key)) {
                seenKeys.add(key);
                uniqueVideos.push(v);
            }
        }

        const displayVideos = uniqueVideos.slice(0, 6);
        if (displayVideos.length === 0) return '';

        return `
            <div class="movie-videos-section">
                <h4>Трейлеры и видео</h4>
                <div class="movie-videos-grid">
                    ${displayVideos.map(video => `
                        <div class="movie-video-card" data-video-key="${this.escapeHtml(video.key)}" data-video-name="${this.escapeHtml(video.name || 'Видео')}">
                            <div class="movie-video-thumb-container">
                                <img src="https://i.ytimg.com/vi/${encodeURIComponent(video.key)}/hqdefault.jpg" 
                                     alt="${this.escapeHtml(video.name || 'Видео')}" 
                                     class="movie-video-thumb" 
                                     loading="lazy" 
                                     decoding="async" 
                                     data-fallback="youtube-thumb" 
                                     data-key="${encodeURIComponent(video.key)}">
                                <div class="movie-video-play-badge" aria-hidden="true">
                                    <svg data-icon="PLAY" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                                </div>
                                <div class="movie-video-badges">
                                    ${video.official ? '<span class="movie-video-badge badge-official">Официальный</span>' : ''}
                                    <span class="movie-video-badge badge-type">${this.escapeHtml(this.translateVideoType(video.type))}</span>
                                </div>
                            </div>
                            <div class="movie-video-info">
                                <span class="movie-video-title" title="${this.escapeHtml(video.name || '')}">${this.escapeHtml(video.name || '')}</span>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    /**
     * Returns a display label and CSS class for the hero media-type badge.
     * @param {Object} movie - UnifiedMovieDTO
     * @returns {{ label: string, class: string }}
     */
    getMediaTypeBadge(movie) {
        const type = (movie && movie.type) ? String(movie.type).toLowerCase() : '';
        if (type === 'tv-series' || type === 'mini-series' || type === 'tv') {
            return { label: 'Сериал', class: 'series' };
        }
        if (type === 'animated-series' || type === 'cartoon-series') {
            return { label: 'Мультсериал', class: 'cartoon-series' };
        }
        if (type === 'anime') {
            return { label: 'Аниме', class: 'anime' };
        }
        if (type === 'cartoon') {
            return { label: 'Мультфильм', class: 'cartoon' };
        }
        if (type === 'documentary') {
            return { label: 'Документальный', class: 'documentary' };
        }
        // default: film
        return { label: 'Фильм', class: 'film' };
    }

    /**
     * Helper to clean franchise / collection name for display.
     * @param {string} rawName
     * @returns {string}
     */
    cleanFranchiseName(rawName) {
        if (!rawName || typeof rawName !== 'string') return '';
        if (typeof FranchiseService !== 'undefined' && FranchiseService.cleanCollectionName) {
            return FranchiseService.cleanCollectionName(rawName);
        }
        return rawName.replace(/\s*[([]?(?:Коллекция|коллекция|КОЛЛЕКЦИЯ|Collection|collection|COLLECTION)[)\]]?\s*$/i, '').trim();
    }

    /**
     * Render initial skeleton placeholder for Franchise section.
     * @param {Object} movie
     * @returns {string}
     */
    renderFranchiseSectionPlaceholder(movie) {
        if (!movie?.collection || !movie.collection.tmdbId) {
            this.logFranchiseDebug('F_PLACEHOLDER', {
                decision: 'skip-no-collection',
                kinopoiskId: movie?.kinopoiskId || movie?.id || null,
                tmdbId: movie?.tmdbId || movie?.identity?.tmdbId || movie?.externalId?.tmdb || null,
                collection: movie?.collection || null
            });
            return '';
        }
        const collection = movie.collection;
        const rawName = typeof collection.name === 'string' ? collection.name.trim() : '';
        if (!rawName) {
            this.logFranchiseDebug('F_PLACEHOLDER', {
                decision: 'skip-empty-collection-name',
                collection
            });
            return '';
        }

        const cleanTitle = this.cleanFranchiseName(rawName) || rawName;
        this.logFranchiseDebug('F_PLACEHOLDER', {
            decision: 'render',
            collectionId: collection.tmdbId,
            collectionName: rawName
        });

        return `
            <div class="movie-franchise-section" id="movieFranchiseSection" data-collection-id="${collection.tmdbId}">
                <div class="movie-franchise-header">
                    <div class="movie-franchise-title-group">
                        <span class="movie-franchise-label">Франшиза</span>
                        <h3 class="movie-franchise-title">${this.escapeHtml(cleanTitle)}</h3>
                    </div>
                    <div class="movie-franchise-nav" id="movieFranchiseNav" style="display: none;">
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--prev" data-action="scroll-franchise-prev" aria-label="Предыдущие">
                            <svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>
                        </button>
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--next" data-action="scroll-franchise-next" aria-label="Следующие">
                            <svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>
                        </button>
                    </div>
                </div>
                <div class="movie-franchise-carousel" id="movieFranchiseCarousel" tabindex="0" role="region" aria-label="Франшиза ${this.escapeHtml(cleanTitle)}">
                    ${this.renderFranchiseSkeletons(4)}
                </div>
            </div>
        `;
    }

    isFranchiseDebugEnabled() {
        if (typeof window === 'undefined' || !window.location || typeof URLSearchParams === 'undefined') return false;
        return new URLSearchParams(window.location.search).get('franchiseDebug') === '1';
    }

    logFranchiseDebug(marker, details) {
        if (this.isFranchiseDebugEnabled()) {
            console.log(`[FranchiseDiag:${marker}]`, details);
        }
    }

    /**
     * Render compact skeleton cards for franchise carousel.
     * @param {number} [count=4]
     * @returns {string}
     */
    renderFranchiseSkeletons(count = 4) {
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="franchise-skeleton-card" aria-hidden="true">
                    <div class="franchise-skeleton-poster"></div>
                    <div class="franchise-skeleton-title"></div>
                    <div class="franchise-skeleton-meta"></div>
                </div>
            `;
        }
        return html;
    }

    /**
     * Observe franchise section or trigger deferred async load.
     * @param {Object} movie
     */
    observeOrLoadFranchise(movie) {
        this.patchFranchiseSection(movie);
        if (!movie?.collection?.tmdbId) {
            this.logFranchiseDebug('G_OBSERVE', { decision: 'skip-no-collection' });
            return;
        }
        const sectionEl = document.getElementById('movieFranchiseSection');
        if (!sectionEl) {
            this.logFranchiseDebug('G_OBSERVE', {
                decision: 'skip-section-missing',
                collectionId: movie.collection.tmdbId
            });
            return;
        }

        this.logFranchiseDebug('G_OBSERVE', {
            decision: 'observe',
            collectionId: movie.collection.tmdbId
        });

        if (typeof IntersectionObserver !== 'undefined') {
            if (this.franchiseObserver) {
                this.franchiseObserver.disconnect();
            }
            const observer = new IntersectionObserver((entries) => {
                const entry = entries[0];
                if (entry && entry.isIntersecting) {
                    void this.loadFranchiseAsync(movie).then(() => {
                        if (this.franchiseState?.status !== 'failed') observer.disconnect();
                    });
                }
            }, { rootMargin: '300px' });
            this.franchiseObserver = observer;
            this.franchiseObserver.observe(sectionEl);
        } else {
            setTimeout(() => this.loadFranchiseAsync(movie), 50);
        }
    }

    /**
     * Asynchronously fetch and render franchise collection in MovieDetails.
     * @param {Object} movie
     */
    async loadFranchiseAsync(movie) {
        if (!movie?.collection?.tmdbId) {
            this.logFranchiseDebug('H_LOAD', { decision: 'skip-no-collection' });
            return;
        }
        const movieId = String(movie.kinopoiskId || movie.id);
        const collectionId = Number(movie.collection.tmdbId);
        if (!collectionId) {
            this.logFranchiseDebug('H_LOAD', { decision: 'skip-invalid-collection-id', collection: movie.collection });
            return;
        }
        this.logFranchiseDebug('H_LOAD', { decision: 'start', collectionId, kinopoiskId: movieId });
        const pageContext = this.capturePageContext(movie);
        if (!this.isPageContextCurrent(pageContext) || Number(this.selectedMovie?.collection?.tmdbId) !== collectionId) return;
        const state = this.franchiseState || (this.franchiseState = { movieId: null, status: 'idle', data: null });
        if (state.movieId !== movieId || state.collectionId !== collectionId) {
            Object.assign(state, { movieId, collectionId, status: 'idle', data: null, attempts: 0, retryAfter: 0 });
        }
        if (state.movieId === movieId && state.status === 'failed') {
            if (state.attempts >= 3 || Date.now() < state.retryAfter) return;
        }
        if (state.status === 'empty') return;
        if (state.movieId === movieId && state.status === 'loading') return;

        const retainedParts = state.movieId === movieId && state.status === 'ready'
            ? this.deduplicateRelatedContent(state.data)
            : null;
        const retainedDataIsComplete = Array.isArray(retainedParts)
            && retainedParts.length > 0
            && retainedParts.every(part => Number(part?.kinopoiskId) > 0);
        // A ready same-movie state may predate mapping self-healing. Do not
        // render that stale snapshot or let it bypass FranchiseService.
        let franchiseParts = retainedDataIsComplete ? retainedParts : null;
        if (!franchiseParts && state.movieId === movieId && state.status === 'ready') {
            state.status = 'idle';
            state.data = null;
        }

        try {
            const fbMgr = (typeof firebaseManager !== 'undefined' && firebaseManager) ? firebaseManager : (typeof window !== 'undefined' && window.firebaseManager ? window.firebaseManager : null);
            if (!franchiseParts) {
                const franchiseService = (fbMgr && typeof fbMgr.getFranchiseService === 'function')
                    ? fbMgr.getFranchiseService()
                    : (this.franchiseService || (typeof FranchiseService !== 'undefined' ? new FranchiseService({
                        tmdbService: fbMgr?.getTMDBService?.(),
                        idMappingService: fbMgr?.getIdMappingService?.(),
                        kinopoiskService: fbMgr?.getKinopoiskService?.()
                    }) : null));

                if (!franchiseService) throw new Error('Franchise service unavailable');

                state.movieId = movieId;
                state.status = 'loading';
                state.attempts = (state.attempts || 0) + 1;
                this.perf?.mark('md:franchise-start');
                const franchiseRequest = this.perf?.requestStart('FRANCHISE', { purpose: 'franchise' });
                const franchise = await franchiseService.getFranchise(collectionId);
                this.perf?.requestEnd(franchiseRequest);
                if (!this.isPageContextCurrent(pageContext) || Number(this.selectedMovie?.collection?.tmdbId) !== collectionId) {
                    if (state.collectionId === collectionId && state.status === 'loading') state.status = 'idle';
                    return;
                }
                franchiseParts = this.deduplicateRelatedContent(franchise?.parts);
                state.data = franchiseParts;
                state.status = 'ready';
            }

            if (!this.isPageContextCurrent(pageContext)) return;
            const sectionEl = document.getElementById('movieFranchiseSection');
            const carouselEl = document.getElementById('movieFranchiseCarousel');
            const navEl = document.getElementById('movieFranchiseNav');
            if (franchiseParts.length < 2) {
                state.status = 'empty';
                // Remove section if empty or only 1 single part
                if (sectionEl) sectionEl.remove();
                return;
            }

            if (carouselEl) {
                carouselEl.innerHTML = '';

                // Update section header movie count if available
                const titleGroup = sectionEl.querySelector('.movie-franchise-title-group');
                if (titleGroup && !titleGroup.querySelector('.movie-franchise-count')) {
                    const countSpan = document.createElement('span');
                    countSpan.className = 'movie-franchise-count';
                    countSpan.textContent = `· ${franchiseParts.length} фильмов`;
                    titleGroup.appendChild(countSpan);
                }

                franchiseParts.forEach(part => {
                    const isCurrentMovie = (movie.tmdbId && Number(part.tmdbId) === Number(movie.tmdbId)) ||
                        (movie.kinopoiskId && part.kinopoiskId && Number(part.kinopoiskId) === Number(movie.kinopoiskId));
                    const hasKpId = Boolean(part.kinopoiskId && Number(part.kinopoiskId) > 0);
                    const posterUrl = part.posterUrl || '/src/shared/assets/icons/app/icon48.png';
                    const yearDisplay = part.year || (part.releaseDate ? String(part.releaseDate).slice(0, 4) : '');
                    const isUpcoming = Boolean(part.releaseDate && new Date(part.releaseDate) > new Date()) || (!part.releaseDate && !yearDisplay);
                    const titleText = part.title || part.originalTitle || 'Фильм';

                    const cardEl = document.createElement(isCurrentMovie || !hasKpId ? 'div' : 'a');
                    cardEl.className = `franchise-card${isCurrentMovie ? ' franchise-card--current' : ''}${!hasKpId && !isCurrentMovie ? ' franchise-card--inert' : ''}${isUpcoming ? ' franchise-card--upcoming' : ''}`;
                    cardEl.dataset.tmdbId = String(part.tmdbId || '');
                    if (hasKpId) cardEl.dataset.kinopoiskId = String(part.kinopoiskId);
                    if (isCurrentMovie) {
                        cardEl.setAttribute('aria-current', 'true');
                    } else if (hasKpId) {
                        cardEl.href = `movie-details.html?movieId=${part.kinopoiskId}`;
                    }

                    const badgeHtml = isCurrentMovie
                        ? '<span class="franchise-card-badge franchise-card-badge--current">Сейчас</span>'
                        : (isUpcoming ? '<span class="franchise-card-badge franchise-card-badge--upcoming">Скоро</span>' : '');
                    cardEl.innerHTML = `
                        <div class="franchise-poster-wrap">
                            <img src="${this.escapeHtml(posterUrl)}"
                                 alt="${this.escapeHtml(titleText)}"
                                 class="franchise-poster"
                                 loading="lazy"
                                 decoding="async"
                                 data-fallback="franchise-poster"
                                 data-tmdb-id="${part.tmdbId}">
                            ${badgeHtml}
                        </div>
                        <div class="franchise-info">
                            ${yearDisplay ? `<span class="franchise-year">${yearDisplay}</span>` : ''}
                            <span class="franchise-title" title="${this.escapeHtml(titleText)}">${this.escapeHtml(titleText)}</span>
                        </div>
                    `;

                    carouselEl.appendChild(cardEl);
                });

                this.patchSequelsAgainstFranchise(franchiseParts, movieId);

                // Show navigation buttons if carousel has horizontal overflow
                if (navEl && carouselEl.scrollWidth > carouselEl.clientWidth + 10) {
                    navEl.style.display = 'flex';
                }
            }
        } catch (err) {
            if (!this.isPageContextCurrent(pageContext) || Number(this.selectedMovie?.collection?.tmdbId) !== collectionId || state.collectionId !== collectionId) return;
            state.movieId = movieId;
            state.status = 'failed';
            state.retryAfter = Date.now() + 30000;
            console.warn(`[MovieDetails] Failed to load franchise collection ${collectionId}:`, err);
            const carousel = document.getElementById('movieFranchiseCarousel');
            if (carousel) carousel.innerHTML = `<div role="status"><p>${this.escapeHtml(i18n.get('movie_details.franchise_retry_hint'))}</p>${state.attempts < 3 ? `<button type="button" class="btn btn-secondary" data-action="retry-franchise">${this.escapeHtml(i18n.get('movie_details.franchise_retry'))}</button>` : ''}</div>`;
        }
    }

    /**
     * Who the Actors tab lists, as a comparable key.
     * @param {Array<Object>} cast
     * @returns {string}
     */
    static castSignature(cast) {
        return (Array.isArray(cast) ? cast : [])
            .map(actor => `${actor?.id || actor?.kpPersonId || actor?.name || ''}:${actor?.episodeCount || ''}`)
            .join('|');
    }

    /**
     * Brings the Actors tab in line with the complete movie when the cached first
     * paint listed other actors. A record kept before every season's cast and
     * Kinopoisk's extra actors were read showed only the latest season until the
     * next visit, though the fresh cast was already saved.
     * @param {Object} movie
     */
    patchActorsTab(movie) {
        const pane = typeof document?.getElementById === 'function' ? document.getElementById('tab-actors') : null;
        if (!pane) return;
        const cast = this.getMovieCast(movie);
        const signature = MovieDetailsManager.castSignature(cast);
        if (cast.length === 0 || signature === this.renderedCastSignature) return;
        this.renderedCastSignature = signature;
        const expanded = pane.querySelector('[data-action="toggle-actors"]')?.getAttribute('aria-expanded') === 'true';
        pane.innerHTML = this.renderActorsTab(cast);
        const tabButton = document.getElementById('tab-btn-actors');
        if (tabButton) {
            tabButton.disabled = false;
            tabButton.classList.remove('disabled');
        }
        this.setupActorsGridVisibility();
        this.setupCharacterTranslation();
        const grid = document.getElementById('actorsGrid');
        if (expanded && grid) this.applyActorsGridVisibility(grid, true);
        if (pane.classList.contains('active')) void this.hydrateActorAges(movie);
    }

    /**
     * The Actors tab's character names in Russian by themselves in the Russian
     * interface: foreign characters keep their original spelling on TMDB and Kinopoisk,
     * and Chrome's on-device translator shows them in Russian (CharacterNameTranslator).
     */
    setupCharacterTranslation() {
        this.characterTranslation?.destroy();
        this.characterTranslation = null;
        const Translator = typeof window !== 'undefined' ? window.CharacterNameTranslator : null;
        if (typeof Translator?.shared !== 'function' || i18n.currentLocale !== 'ru') return;
        if (typeof document?.getElementById !== 'function' || !document.getElementById('actorsGrid')) return;
        this.characterTranslation = Translator.shared().autoTranslate({
            elements: () => document.querySelectorAll('#actorsGrid .actor-character'),
            originalLabel: name => i18n.get('character_names.original_title').replace('{name}', name)
        });
    }

    patchFranchiseSection(movie) {
        const current = document.getElementById('movieFranchiseSection');
        const collectionId = Number(movie?.collection?.tmdbId) || null;
        if (!current && !collectionId) return;
        const state = this.franchiseState;
        if (state?.movieId === String(movie?.kinopoiskId || movie?.id) && state.collectionId === collectionId && state.status === 'empty') return;
        const title = this.cleanFranchiseName(movie?.collection?.name || '');
        if (current && Number(current.dataset?.collectionId) === collectionId && current.querySelector('.movie-franchise-title')?.textContent === title) return;
        const parent = document.querySelector('.movie-detail-description');
        if (!parent) return;
        const html = this.renderFranchiseSectionPlaceholder(movie);
        const holder = document.createElement('div');
        holder.innerHTML = html;
        if (current) {
            if (holder.firstElementChild) current.replaceWith(holder.firstElementChild);
            else current.remove();
        } else if (holder.firstElementChild) {
            const anchor = parent.querySelector('.sequels-section, .movie-recommendations-section, #userRatingsSection');
            if (anchor) anchor.before(holder.firstElementChild);
            else parent.appendChild(holder.firstElementChild);
        }
        // A changed collection must restore relations removed against the old parts.
        const relations = parent.querySelector('.sequels-section');
        const relationsHolder = document.createElement('div');
        relationsHolder.innerHTML = this.renderSequelsAndPrequels(movie?.sequelsAndPrequels, movie);
        if (relations) {
            if (relationsHolder.firstElementChild) relations.replaceWith(relationsHolder.firstElementChild);
            else relations.remove();
        } else if (relationsHolder.firstElementChild) parent.appendChild(relationsHolder.firstElementChild);
        if (state?.collectionId !== collectionId) this.franchiseState = null;
    }

    patchRelatedRelations(movie) {
        const parent = document.querySelector?.('.movie-detail-description');
        if (!parent) return;
        const current = parent.querySelector('.sequels-section');
        const holder = document.createElement('div');
        holder.innerHTML = this.renderSequelsAndPrequels(movie?.sequelsAndPrequels, movie);
        if (current) {
            if (holder.firstElementChild && current.outerHTML !== holder.firstElementChild.outerHTML) current.replaceWith(holder.firstElementChild);
            else if (!holder.firstElementChild) current.remove();
        } else if (holder.firstElementChild) {
            const anchor = parent.querySelector('.movie-recommendations-section, #userRatingsSection');
            if (anchor) anchor.before(holder.firstElementChild);
            else parent.appendChild(holder.firstElementChild);
        }
        const state = this.franchiseState;
        if (state?.movieId === String(movie?.kinopoiskId) && state.status === 'ready') this.patchSequelsAgainstFranchise(state.data, state.movieId);
    }

    patchSequelsAgainstFranchise(franchiseParts, expectedMovieId) {
        const activeMovieId = String(this.selectedMovie?.kinopoiskId || this.selectedMovie?.id || '');
        if (!expectedMovieId || activeMovieId !== String(expectedMovieId)) {
            return { applied: false, removed: 0, remaining: null };
        }

        const uniqueFranchiseParts = this.deduplicateRelatedContent(franchiseParts);
        if (uniqueFranchiseParts.length < 2) {
            return { applied: false, removed: 0, remaining: null };
        }

        const sectionEl = document.querySelector('.sequels-section');
        if (!sectionEl) return { applied: true, removed: 0, remaining: 0 };

        const cards = Array.from(sectionEl.querySelectorAll('.sequel-card'));
        let removed = 0;
        cards.forEach(card => {
            const relationIdentity = {
                kinopoiskId: card.dataset.kinopoiskId || null,
                tmdbId: card.dataset.tmdbId || null
            };
            const overlaps = uniqueFranchiseParts.some(part => this.relatedContentItemsMatch(relationIdentity, part));
            if (overlaps) {
                card.remove();
                removed++;
            }
        });

        const remaining = sectionEl.querySelectorAll('.sequel-card').length;
        if (remaining === 0) {
            sectionEl.remove();
        } else {
            sectionEl.dataset.relationCount = String(remaining);
        }

        return { applied: true, removed, remaining };
    }

    renderFactsTab(facts) {
        if (!Array.isArray(facts) || facts.length === 0) return '';
        const validFacts = facts.filter(f => f && typeof f.value === 'string' && f.value.trim().length > 0);
        if (validFacts.length === 0) return '';

        const hasMoreThan5 = validFacts.length > 5;
        const initialFacts = hasMoreThan5 ? validFacts.slice(0, 5) : validFacts;
        const hiddenFacts = hasMoreThan5 ? validFacts.slice(5) : [];

        const renderFactCard = (fact) => {
            const isSpoiler = Boolean(fact.spoiler);
            if (isSpoiler) {
                return `
                    <div class="fact-item fact-item--spoiler">
                        <div class="fact-spoiler-guard">
                            <button class="btn-reveal-spoiler" type="button">
                                <svg data-icon="WARNING" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3.2L17.4 16H2.6Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3.2L17.4 16H2.6ZM10 7H10A1 1 0 0 1 11 8V10.6A1 1 0 0 1 10 11.6H10A1 1 0 0 1 9 10.6V8A1 1 0 0 1 10 7ZM10 12.45A1.15 1.15 0 1 0 10 14.75A1.15 1.15 0 1 0 10 12.45Z"/></svg>
                                <span>Факт содержит спойлер (показать)</span>
                            </button>
                        </div>
                        <p class="fact-text fact-text--concealed">${this.escapeHtml(fact.value)}</p>
                    </div>
                `;
            }
            return `
                <div class="fact-item">
                    <p class="fact-text">${this.escapeHtml(fact.value)}</p>
                </div>
            `;
        };

        return `
            <div class="facts-list">${initialFacts.map(renderFactCard).join('')}</div>
            ${hasMoreThan5 ? `
                <div class="facts-list facts-list-hidden" style="display: none;">${hiddenFacts.map(renderFactCard).join('')}</div>
                <button class="btn-show-all-facts">Показать ещё ${hiddenFacts.length} ${this.getPluralFacts(hiddenFacts.length)}</button>
            ` : ''}
        `;
    }

    getPluralFacts(count) {
        return Utils.selectRussianPlural(count, ['факт', 'факта', 'фактов']);
    }

    // Video Player Methods
    getCachedSources(movieId, mediaType = null) {
        try {
            const data = localStorage.getItem(`movie_sources_${movieId}`);
            if (!data) return null;
            const cached = JSON.parse(data);
            const requestedType = mediaType ? String(mediaType).toLowerCase().replace(/_/g, '-') : null;
            const cachedType = cached.mediaType ? String(cached.mediaType).toLowerCase().replace(/_/g, '-') : null;
            if (requestedType && (!cachedType || cachedType !== requestedType)) {
                console.info('[KinogoSearchTrace] Ignoring source cache with incompatible media type', {
                    movieId,
                    requestedMediaType: requestedType,
                    cachedMediaType: cachedType,
                    cacheHasMediaType: Boolean(cachedType)
                });
                return null;
            }
            const defaultTtl = 15 * 60 * 1000; // 15 minutes aligned with balancer token lifespan
            const ttl = typeof cached.ttl === 'number' ? cached.ttl : defaultTtl;
            if (Date.now() - cached.timestamp > ttl) {
                localStorage.removeItem(`movie_sources_${movieId}`);
                return null;
            }
            return this.normalizeVideoSources(cached.sources || []);
        } catch { return null; }
    }

    async preloadSources(movie) {
        if (!movie) return;
        const requestedMediaType = movie.type || (movie.isSeries ? 'tv-series' : null);
        const cached = this.getCachedSources(movie.kinopoiskId, requestedMediaType);
        if (cached) { 
            this.currentSources = cached; 
            return; 
        }
        
        try {
            const movieType = requestedMediaType;
            console.log('[KinogoSearchTrace] preloadSources searchAll dispatch', {
                title: movie.name,
                year: movie.year || null,
                requestedMediaType: movieType,
                cacheKeyIncludesMediaType: true
            });
            const allSources = [];
            const pendingSourceTasks = [];
            const collectSources = async (result, parser) => {
                if (!parser || parser.getPlayerType() === 'custom') return;
                if (!(parser.supportsMedia?.(movie, movieType) ?? (!movieType || parser.supportsType(movieType)))) return;
                try {
                    const sources = await parser.cachedVideoSources(result);
                    if (!sources?.length) return;
                    sources.forEach(s => s.parserId = s.parserId || result.parserId);
                    allSources.push(...sources);

                    // Make the first usable partial result available to an
                    // immediate Watch click while keeping final ordering and
                    // cache persistence below unchanged.
                    if (this.selectedMovie?.kinopoiskId === movie.kinopoiskId) {
                        this.currentSources = this.normalizeVideoSources([
                            ...(this.currentSources || []),
                            ...sources
                        ]);
                    }
                } catch (e) {
                    console.warn(`[Player] ${parser.name} source discovery failed:`, e);
                }
            };
            await this.parserRegistry.searchAll(movie.name || movie.alternativeName, movie.year, {
                mediaType: movieType,
                kinopoiskId: movie.kinopoiskId,
                fallbackTitle: movie.alternativeName,
                altName: movie.alternativeName || null,
                onResult: (result, parser) => {
                    pendingSourceTasks.push(collectSources(result, parser));
                }
            });
            await Promise.allSettled(pendingSourceTasks);
            const normalizedSources = this.normalizeVideoSources(allSources);
            if (normalizedSources.length > 0) {
                this.saveSourcesToCache(movie.kinopoiskId, normalizedSources, movieType);
                if (this.selectedMovie?.kinopoiskId === movie.kinopoiskId) {
                    this.currentSources = normalizedSources;
                }
            }
        } catch (e) { console.warn('[Player] Source discovery failed:', e); }
    }

    /**
     * Start source extraction as parser results arrive, but release the watch
     * path only when the highest-priority settled parser with usable sources
     * is known. This keeps provider priority deterministic without waiting for
     * unrelated slow parsers to finish their searches. After
     * `priorityDeadlineMs` a still-pending higher-priority parser no longer
     * blocks the watch path: the best already-ready parser is released instead.
     */
    startProgressiveSourceDiscovery(movie, { priorityDeadlineMs = 6000 } = {}) {
        const movieType = movie?.type || (movie?.isSeries ? 'tv-series' : null);
        const parsers = (this.parserRegistry?.getAll?.() || [])
            .filter(parser => parser?.getPlayerType?.() !== 'custom')
            .filter(parser => parser.supportsMedia?.(movie, movieType) ?? (!movieType || parser.supportsType?.(movieType)));
        const states = new Map(parsers.map(parser => [parser.id, {
            parser,
            searchSettled: false,
            sourceSettled: true,
            sources: []
        }]));
        const selectedParserId = this.activeSourceValue?.startsWith('parser:')
            ? this.activeSourceValue.slice(7) : null;
        const releaseOrder = [...parsers].sort((a, b) =>
            Number(b.id === selectedParserId) - Number(a.id === selectedParserId));
        const allSources = [];
        const sourceTasks = [];
        let firstResolved = false;
        let priorityDeadlinePassed = false;
        let priorityDeadlineTimer = null;
        let resolveFirstSources;
        const firstSources = new Promise(resolve => {
            resolveFirstSources = resolve;
        });
        const releaseFirstSources = (sources) => {
            firstResolved = true;
            if (priorityDeadlineTimer !== null) clearTimeout(priorityDeadlineTimer);
            priorityDeadlineTimer = null;
            resolveFirstSources(sources);
        };

        const resolveFirstIfReady = () => {
            if (firstResolved) return;
            for (const parser of releaseOrder) {
                const state = states.get(parser.id);
                if (!state.searchSettled || !state.sourceSettled) {
                    // A slow mirror must not hold the watch path indefinitely.
                    if (!priorityDeadlinePassed) return;
                    continue;
                }
                if (state.sources.length > 0) {
                    releaseFirstSources(this.normalizeVideoSources(state.sources));
                    return;
                }
            }
            if (parsers.every(stateParser => {
                const state = states.get(stateParser.id);
                return state.searchSettled && state.sourceSettled;
            })) {
                releaseFirstSources([]);
            }
        };
        if (typeof setTimeout === 'function' && priorityDeadlineMs > 0) {
            priorityDeadlineTimer = setTimeout(() => {
                priorityDeadlineTimer = null;
                priorityDeadlinePassed = true;
                resolveFirstIfReady();
            }, priorityDeadlineMs);
        }

        const collectSources = async (result, parser) => {
            const state = states.get(parser.id);
            if (!state) return;
            state.sourceSettled = false;
            try {
                const sources = await parser.cachedVideoSources(result);
                const normalized = Array.isArray(sources) ? sources : [];
                normalized.forEach(source => {
                    source.parserId = source.parserId || result.parserId || parser.id;
                });
                state.sources = normalized;
                allSources.push(...normalized);
            } catch (error) {
                console.warn(`[Player] ${parser.name} source discovery failed:`, error);
                state.sources = [];
            } finally {
                state.sourceSettled = true;
                resolveFirstIfReady();
            }
        };

        const searchPromise = this.parserRegistry.searchAll(movie.name || movie.alternativeName, movie.year, {
            mediaType: movieType,
            kinopoiskId: movie.kinopoiskId,
            fallbackTitle: movie.alternativeName,
            altName: movie.alternativeName || null,
            onResult: (result, parser) => {
                const state = states.get(parser.id);
                if (!state) return;
                state.sourceSettled = false;
                const sourceTask = collectSources(result, parser);
                sourceTasks.push(sourceTask);
            },
            onSettled: (result, parser) => {
                const state = states.get(parser.id);
                if (!state) return;
                state.searchSettled = true;
                if (!result) state.sourceSettled = true;
                resolveFirstIfReady();
            }
        }).catch(error => {
            console.warn('[Player] Progressive source search failed:', error);
            states.forEach(state => {
                state.searchSettled = true;
                state.sourceSettled = true;
            });
            resolveFirstIfReady();
            return [];
        });

        const finalize = searchPromise.then(async () => {
            await Promise.allSettled(sourceTasks);
            const normalizedSources = this.normalizeVideoSources(allSources);
            if (normalizedSources.length > 0) {
                this.saveSourcesToCache(movie.kinopoiskId, normalizedSources, movieType);
                if (this.selectedMovie?.kinopoiskId === movie.kinopoiskId) {
                    this.currentSources = normalizedSources;
                    this.populateSourceSelector();
                }
            }
            return normalizedSources;
        });

        resolveFirstIfReady();
        return { firstSources, finalize };
    }

    /**
     * Source lists expire after minutes but were only removed when the same
     * movie was opened again, so every visited title left a key behind. Drop
     * expired or unreadable entries and keep at most `maxEntries` newest ones.
     */
    pruneSourceCache({ maxEntries = 30, now = Date.now() } = {}) {
        try {
            const prefix = 'movie_sources_';
            const live = [];
            for (let index = localStorage.length - 1; index >= 0; index -= 1) {
                const key = localStorage.key(index);
                if (!key?.startsWith(prefix)) continue;
                let cached = null;
                try { cached = JSON.parse(localStorage.getItem(key)); } catch { /* unreadable */ }
                const timestamp = Number(cached?.timestamp);
                const ttl = typeof cached?.ttl === 'number' ? cached.ttl : 15 * 60 * 1000;
                if (!Number.isFinite(timestamp) || now - timestamp > ttl) {
                    localStorage.removeItem(key);
                } else {
                    live.push({ key, timestamp });
                }
            }
            live.sort((left, right) => right.timestamp - left.timestamp)
                .slice(maxEntries)
                .forEach(({ key }) => localStorage.removeItem(key));
        } catch { /* storage unavailable */ }
    }

    saveSourcesToCache(movieId, sources, mediaType = null) {
        try {
            const hasShortLivedTokens = Array.isArray(sources) && sources.some(s => {
                const u = s?.url || '';
                return u.includes('cinemar.cc') || u.includes('stravers.live') || u.includes('allarknow.online') || u.includes('stloadi.live');
            });
            const ttl = hasShortLivedTokens ? (5 * 60 * 1000) : (15 * 60 * 1000);
            this.pruneSourceCache();
            localStorage.setItem(`movie_sources_${movieId}`, JSON.stringify({
                timestamp: Date.now(),
                ttl,
                mediaType: mediaType || null,
                sources
            }));
        } catch { /* Ignore */ }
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
        } else {
            if (subtitleEl) {
                subtitleEl.textContent = '';
                subtitleEl.style.display = 'none';
            }
        }

        this.updatePlayerNavigationControls();
    }

    resolveAdjacentEpisode(movie, selection, direction, options = {}) {
        if (!movie || !selection || !direction) return null;
        if (selection.mediaType === 'movie') return null;
        if (selection.seasonNumber == null || selection.episodeNumber == null) return null;

        const currentSeasonNum = Number(selection.seasonNumber);
        const currentEpNum = Number(selection.episodeNumber);
        if (!Number.isInteger(currentSeasonNum) || currentSeasonNum < 0) return null;
        if (!Number.isInteger(currentEpNum) || currentEpNum <= 0) return null;

        // A native source numbers the seasons itself; its arrows must not ask it for an
        // episode it does not have (S1E25 of a 24-episode season).
        const providerLayout = this.getActiveProviderEpisodeLayout?.();
        if (providerLayout && typeof this.applyProviderEpisodeLayout === 'function') {
            movie = this.applyProviderEpisodeLayout(movie, {
                pickerSeasons: this.currentSeasonvarPlaybackState?.seasons || this.playerRegistry?.seasonvar?.renderOptions?.seasons || []
            });
            if (providerLayout.episodeCounts[currentSeasonNum] != null) options = { ...options, loadedEpisodes: null };
        }

        const playabilityCheck = options.isEpisodePlayableByDate || ((ep) => this.isEpisodePlayableByDate(ep));
        const seasons = Array.isArray(movie.seasons) ? movie.seasons : [];

        const getSeasonNum = (s) => Number(s.season_number ?? s.seasonNumber ?? s.number ?? -1);
        const getEpCount = (s) => Number(s.episode_count ?? s.episodeCount ?? s.episodesCount ?? s.episodes?.length ?? 0);

        // ==========================================
        // SPECIALS / SEASON 0 (PART 7: Isolated)
        // ==========================================
        if (currentSeasonNum === 0) {
            const season0 = seasons.find(s => getSeasonNum(s) === 0);
            let season0Count = season0 ? getEpCount(season0) : 0;
            if (options.loadedEpisodes && options.loadedSeasonNumber === 0) {
                season0Count = Math.max(season0Count, options.loadedEpisodes.length);
            }

            if (direction === 'previous') {
                if (currentEpNum > 1) {
                    const prevEpNum = currentEpNum - 1;
                    let epObj = null;
                    if (season0?.episodes) epObj = season0.episodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === prevEpNum);
                    else if (options.loadedEpisodes && options.loadedSeasonNumber === 0) epObj = options.loadedEpisodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === prevEpNum);
                    return {
                        seasonNumber: 0,
                        episodeNumber: prevEpNum,
                        episodeTitle: epObj?.name || epObj?.title || epObj?.nameRu || null,
                        airDate: epObj?.air_date || epObj?.airDate || null,
                        isReleased: true
                    };
                }
                return null;
            }

            if (direction === 'next') {
                if (season0Count > 0 && currentEpNum < season0Count) {
                    const nextEpNum = currentEpNum + 1;
                    let epObj = null;
                    if (season0?.episodes) epObj = season0.episodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === nextEpNum);
                    else if (options.loadedEpisodes && options.loadedSeasonNumber === 0) epObj = options.loadedEpisodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === nextEpNum);

                    if (epObj && !playabilityCheck(epObj)) return null;

                    return {
                        seasonNumber: 0,
                        episodeNumber: nextEpNum,
                        episodeTitle: epObj?.name || epObj?.title || epObj?.nameRu || null,
                        airDate: epObj?.air_date || epObj?.airDate || null,
                        isReleased: true
                    };
                }
                return null; // Specials do NOT jump to Season 1
            }
            return null;
        }

        // ==========================================
        // REGULAR SEASONS (SEASON >= 1)
        // ==========================================
        const regularSeasons = seasons
            .filter(s => getSeasonNum(s) > 0)
            .sort((a, b) => getSeasonNum(a) - getSeasonNum(b));

        const currentSeasonObj = regularSeasons.find(s => getSeasonNum(s) === currentSeasonNum);
        let currentSeasonEpCount = currentSeasonObj ? getEpCount(currentSeasonObj) : 0;
        if (options.loadedEpisodes && options.loadedSeasonNumber === currentSeasonNum) {
            currentSeasonEpCount = Math.max(currentSeasonEpCount, options.loadedEpisodes.length);
        }

        // ------------------------------------------
        // DIRECTION: PREVIOUS
        // ------------------------------------------
        if (direction === 'previous') {
            if (currentEpNum > 1) {
                // Same-season previous (Part 4)
                const targetEpNum = currentEpNum - 1;
                let epObj = null;
                if (currentSeasonObj?.episodes) {
                    epObj = currentSeasonObj.episodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === targetEpNum);
                } else if (options.loadedEpisodes && options.loadedSeasonNumber === currentSeasonNum) {
                    epObj = options.loadedEpisodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === targetEpNum);
                }

                return {
                    seasonNumber: currentSeasonNum,
                    episodeNumber: targetEpNum,
                    episodeTitle: epObj?.name || epObj?.title || epObj?.nameRu || null,
                    airDate: epObj?.air_date || epObj?.airDate || null,
                    isReleased: true
                };
            }

            // Cross-season previous (Part 6)
            if (currentEpNum === 1) {
                const prevSeasons = regularSeasons.filter(s => getSeasonNum(s) < currentSeasonNum);
                if (prevSeasons.length === 0) return null; // S1E1 has no previous

                const prevSeasonObj = prevSeasons[prevSeasons.length - 1];
                const prevSeasonNum = getSeasonNum(prevSeasonObj);
                const prevSeasonEpCount = getEpCount(prevSeasonObj);
                if (prevSeasonEpCount <= 0) return null;

                let epObj = null;
                if (prevSeasonObj.episodes) {
                    epObj = prevSeasonObj.episodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === prevSeasonEpCount);
                }

                return {
                    seasonNumber: prevSeasonNum,
                    episodeNumber: prevSeasonEpCount,
                    episodeTitle: epObj?.name || epObj?.title || epObj?.nameRu || null,
                    airDate: epObj?.air_date || epObj?.airDate || null,
                    isReleased: true
                };
            }

            return null;
        }

        // ------------------------------------------
        // DIRECTION: NEXT
        // ------------------------------------------
        if (direction === 'next') {
            // Same-season next (Part 3)
            if (currentSeasonEpCount > 0 && currentEpNum < currentSeasonEpCount) {
                const targetEpNum = currentEpNum + 1;
                let epObj = null;
                if (currentSeasonObj?.episodes) {
                    epObj = currentSeasonObj.episodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === targetEpNum);
                } else if (options.loadedEpisodes && options.loadedSeasonNumber === currentSeasonNum) {
                    epObj = options.loadedEpisodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === targetEpNum);
                }

                // Future episode check (Part 8 & 9)
                if (epObj && !playabilityCheck(epObj)) {
                    return null;
                }

                // Check against movie.nextEpisode if present
                if (movie.nextEpisode) {
                    const nextEpSeason = Number(movie.nextEpisode.season_number ?? movie.nextEpisode.seasonNumber);
                    const nextEpNum = Number(movie.nextEpisode.episode_number ?? movie.nextEpisode.episodeNumber);
                    if (nextEpSeason === currentSeasonNum && nextEpNum === targetEpNum) {
                        if (!playabilityCheck(movie.nextEpisode)) {
                            return null;
                        }
                    }
                }

                return {
                    seasonNumber: currentSeasonNum,
                    episodeNumber: targetEpNum,
                    episodeTitle: epObj?.name || epObj?.title || epObj?.nameRu || null,
                    airDate: epObj?.air_date || epObj?.airDate || null,
                    isReleased: true
                };
            }

            // Cross-season next (Part 5)
            if (currentSeasonEpCount > 0 && currentEpNum >= currentSeasonEpCount) {
                const nextSeasons = regularSeasons.filter(s => getSeasonNum(s) > currentSeasonNum);
                if (nextSeasons.length === 0) return null; // Last season of ended/current run

                const nextSeasonObj = nextSeasons[0];
                const nextSeasonNum = getSeasonNum(nextSeasonObj);
                const nextSeasonEpCount = getEpCount(nextSeasonObj);
                if (nextSeasonEpCount <= 0 && !nextSeasonObj.providerListed) return null;

                let epObj = null;
                if (nextSeasonObj.episodes) {
                    epObj = nextSeasonObj.episodes.find(e => Number(e.episode_number ?? e.episodeNumber ?? e.number) === 1);
                }

                if (epObj && !playabilityCheck(epObj)) {
                    return null;
                }

                if (movie.nextEpisode) {
                    const nextEpSeason = Number(movie.nextEpisode.season_number ?? movie.nextEpisode.seasonNumber);
                    const nextEpNum = Number(movie.nextEpisode.episode_number ?? movie.nextEpisode.episodeNumber);
                    if (nextEpSeason === nextSeasonNum && nextEpNum === 1) {
                        if (!playabilityCheck(movie.nextEpisode)) {
                            return null;
                        }
                    }
                }

                return {
                    seasonNumber: nextSeasonNum,
                    episodeNumber: 1,
                    episodeTitle: epObj?.name || epObj?.title || epObj?.nameRu || null,
                    airDate: epObj?.air_date || epObj?.airDate || null,
                    isReleased: true
                };
            }

            return null;
        }

        return null;
    }

    updatePlayerNavigationControls() {
        const navControls = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerNavControls')
            : (this.elements?.playerNavControls || null);
        const prevBtn = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerPrevEpisodeBtn')
            : (this.elements?.playerPrevEpisodeBtn || null);
        const nextBtn = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerNextEpisodeBtn')
            : (this.elements?.playerNextEpisodeBtn || null);
        const episodesListBtn = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);

        const hideEpisodePickerButton = () => {
            if (!episodesListBtn) return;
            episodesListBtn.style.display = 'none';
            episodesListBtn.setAttribute('aria-expanded', 'false');
            episodesListBtn.classList.remove('active');
        };

        if (!navControls) return;

        const movie = this.selectedMovie;
        if (!movie || this.broadcastLock) {
            navControls.style.display = 'none';
            hideEpisodePickerButton();
            this.publishPlayerEpisodeNavigation({ enabled: false });
            return;
        }

        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        const selection = this.playbackController?.getSelection();
        const navigationPending = Boolean(this.playerEpisodeNavigationPending);

        const activeProviderId = this.playbackController?.getActiveProvider() || this.activePlayerId;
        const activeAdapter = activeProviderId
            ? (this.playbackController?.getAdapter(activeProviderId) || this.providerAdapters?.[activeProviderId])
            : null;
        const activeIframe = this.elements.videoContainer?.querySelector?.('iframe[data-player-source-active="true"]')
            || this.elements.videoContainer?.querySelector?.('iframe');
        const activeIframeUrl = activeIframe?.src || activeIframe?.getAttribute?.('src') || null;
        const providerMarkedUnavailable = Boolean(activeProviderId && this.unavailableProviderIds?.has(activeProviderId));
        const nativeBridgeSourceAvailable = activeProviderId !== 'kinogo'
            || !activeAdapter
            || typeof activeAdapter.supportsNativeBridgeSource !== 'function'
            || activeAdapter.supportsNativeBridgeSource(activeIframeUrl);
        console.info('[ExFsBridgeTrace] navigation capability', {
            activeProviderId,
            activePlayerId: this.activePlayerId,
            adapterId: activeAdapter?.id || null,
            activeIframeUrl,
            providerMarkedUnavailable,
            nativeBridgeSourceAvailable,
            selection,
            selectionMode: typeof activeAdapter?.getSelectionMode === 'function'
                ? activeAdapter.getSelectionMode()
                : null,
            supportsEpisodePicker: typeof activeAdapter?.supportsEpisodePicker === 'function'
                ? activeAdapter.supportsEpisodePicker()
                : null,
            iframeCount: this.elements.videoContainer?.querySelectorAll?.('iframe')?.length || 0
        });
        this._canonicalPickerSyncTimers?.forEach(timer => clearTimeout(timer));
        this._canonicalPickerSyncTimers = [];
        // Canonical picker mode forces the provider's episode arrows on, so it
        // must stay off for films.
        if (isSeries && activeAdapter && ['exfs', 'kinogo', 'collaps', 'alloha'].includes(activeProviderId) && nativeBridgeSourceAvailable && !providerMarkedUnavailable) {

            const dispatchCanonicalPickerMode = () => {
                const iframes = Array.from(this.elements.videoContainer?.querySelectorAll?.('iframe') || []);
                const selectionContext = this.playbackController?.getSelectionContext?.() || {
                    selection,
                    selectionVersion: null
                };
                console.info('[ExFsBridgeTrace] canonical picker dispatch', {
                    provider: activeProviderId,
                    iframeCount: iframes.length,
                    frames: iframes.map((iframe, index) => ({
                        index,
                        src: iframe.src || iframe.getAttribute?.('src') || null,
                        readyState: iframe.contentDocument?.readyState || 'cross-origin',
                        hasContentWindow: Boolean(iframe.contentWindow)
                    }))
                });
                iframes.forEach((iframe, index) => {
                    const enableCanonicalPicker = () => {
                        try {
                            this.postToPlayerFrame(iframe, {
                                type: 'SET_CANONICAL_PICKER_MODE',
                                enabled: true,
                                providerId: activeProviderId,
                                seasonNumber: selectionContext.selection?.seasonNumber ?? null,
                                episodeNumber: selectionContext.selection?.episodeNumber ?? null,
                                selectionVersion: selectionContext.selectionVersion ?? null
                            });
                            console.info('[ExFsBridgeTrace] canonical picker message sent', {
                                provider: activeProviderId,
                                iframeIndex: index,
                                src: iframe.src || iframe.getAttribute?.('src') || null
                            });
                        } catch {
                            console.warn('[ExFsBridgeTrace] canonical picker message failed', {
                                provider: activeProviderId,
                                iframeIndex: index,
                                src: iframe.src || iframe.getAttribute?.('src') || null
                            });
                            // Cross-origin postMessage is intentionally best-effort.
                        }
                    };
                    enableCanonicalPicker();
                    iframe.addEventListener?.('load', enableCanonicalPicker, { once: true });
                });
            };

            // The provider iframe is often inserted after the first navigation
            // render. Query the container again on each retry instead of
            // capturing an empty iframe list from the initial render.
            dispatchCanonicalPickerMode();
            [250, 750, 1500, 3000].forEach(delay => {
                this._canonicalPickerSyncTimers.push(
                    setTimeout(dispatchCanonicalPickerMode, delay)
                );
            });
        }
        const supportsPrevNext = activeAdapter && typeof activeAdapter.supportsPrevNext === 'function'
            ? !providerMarkedUnavailable && nativeBridgeSourceAvailable && activeAdapter.supportsPrevNext() && (typeof activeAdapter.canHandle !== 'function' || activeAdapter.canHandle(selection))
            : false;
        const supportsPicker = (activeAdapter && typeof activeAdapter.supportsEpisodePicker === 'function')
            ? !providerMarkedUnavailable && nativeBridgeSourceAvailable && activeAdapter.supportsEpisodePicker() && (typeof activeAdapter.canHandle !== 'function' || activeAdapter.canHandle(selection))
            : ((activeAdapter && typeof activeAdapter.supportsDirectSeasonEpisode === 'function')
                ? !providerMarkedUnavailable && nativeBridgeSourceAvailable && activeAdapter.supportsDirectSeasonEpisode() && (typeof activeAdapter.canHandle !== 'function' || activeAdapter.canHandle(selection))
                : false);

        console.info('[ExFsBridgeTrace] navigation visibility decision', {
            provider: activeProviderId,
            isSeries,
            hasSelection: Boolean(selection),
            supportsPrevNext,
            supportsPicker,
            showNavigation: isSeries
                && Boolean(selection)
                && selection.seasonNumber != null
                && selection.episodeNumber != null
                && (supportsPrevNext || supportsPicker)
        });

        if (!isSeries || !selection || selection.seasonNumber == null || selection.episodeNumber == null
            || (!supportsPrevNext && !supportsPicker)) {
            navControls.style.display = 'none';
            hideEpisodePickerButton();
            // A film served in parts («Москва слезам не верит» as two episodes) is switched
            // inside its frame: the frame opens the first part and shows its own arrows.
            this.publishPlayerEpisodeNavigation(!isSeries && selection?.mediaType === 'movie' ? { enabled: false, film: true } : { enabled: false });
            return;
        }

        navControls.style.display = 'flex';
        if (prevBtn) prevBtn.style.display = supportsPrevNext ? '' : 'none';
        if (nextBtn) nextBtn.style.display = supportsPrevNext ? '' : 'none';

        const loadedEpisodes = this.currentEpisodes || null;
        const loadedSeasonNumber = this.selectedSeasonNumber || null;

        const prevAdjacent = this.resolveAdjacentEpisode(movie, selection, 'previous', {
            loadedEpisodes,
            loadedSeasonNumber,
            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep)
        });

        const nextAdjacent = this.resolveAdjacentEpisode(movie, selection, 'next', {
            loadedEpisodes,
            loadedSeasonNumber,
            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep)
        });

        if (prevBtn) {
            if (prevAdjacent) {
                prevBtn.disabled = navigationPending;
                const prevTitle = prevAdjacent.episodeTitle ? ` · ${prevAdjacent.episodeTitle}` : '';
                prevBtn.setAttribute('aria-label', `Смотреть предыдущую серию S${prevAdjacent.seasonNumber}E${prevAdjacent.episodeNumber}${prevTitle}`);
                prevBtn.title = `Предыдущая: S${prevAdjacent.seasonNumber}E${prevAdjacent.episodeNumber}`;
            } else {
                prevBtn.disabled = true;
                prevBtn.setAttribute('aria-label', 'Предыдущая серия недоступна');
                prevBtn.title = 'Предыдущая серия недоступна';
            }
        }

        if (nextBtn) {
            if (nextAdjacent) {
                nextBtn.disabled = navigationPending;
                const nextTitle = nextAdjacent.episodeTitle ? ` · ${nextAdjacent.episodeTitle}` : '';
                nextBtn.setAttribute('aria-label', `Смотреть следующую серию S${nextAdjacent.seasonNumber}E${nextAdjacent.episodeNumber}${nextTitle}`);
                nextBtn.title = `Следующая: S${nextAdjacent.seasonNumber}E${nextAdjacent.episodeNumber}`;
            } else {
                nextBtn.disabled = true;
                nextBtn.setAttribute('aria-label', 'Следующая серия недоступна');
                nextBtn.title = 'Следующая серия недоступна';
            }
        }

        this.publishPlayerEpisodeNavigation({
            enabled: supportsPrevNext,
            hasPrevious: Boolean(prevAdjacent) && !navigationPending,
            hasNext: Boolean(nextAdjacent) && !navigationPending
        });

        if (episodesListBtn) {
            if (isSeries && supportsPicker) {
                episodesListBtn.style.display = 'inline-flex';
                episodesListBtn.setAttribute('aria-expanded', String(Boolean(this.isEpisodePickerOpen)));
                if (this.isEpisodePickerOpen) {
                    episodesListBtn.classList.add('active');
                } else {
                    episodesListBtn.classList.remove('active');
                }
            } else {
                episodesListBtn.style.display = 'none';
            }
        }
    }

    /**
     * Gives the player's own controls the header arrows' state, so the arrows in its
     * bottom bar match them: hidden for a film or a source that cannot change the
     * episode, and the one with nothing behind it disabled. Parser videos play in this
     * page, where player-cleaner listens to the page itself; provider frames get it as
     * a message, and a frame that loads later asks for it (PLAYER_EPISODE_NAVIGATION_REQUEST).
     */
    publishPlayerEpisodeNavigation(state = this.playerEpisodeNavigation, { force = false } = {}) {
        if (!state) return;
        const message = {
            type: 'PLAYER_EPISODE_NAVIGATION_STATE',
            enabled: state.enabled === true,
            hasPrevious: state.enabled === true && state.hasPrevious === true,
            hasNext: state.enabled === true && state.hasNext === true
        };
        if (state.enabled !== true && state.film === true) message.film = true;
        const key = `${message.enabled}:${message.hasPrevious}:${message.hasNext}:${message.film === true}`;
        if (!force && key === this.playerEpisodeNavigationKey) return;
        this.playerEpisodeNavigation = message;
        this.playerEpisodeNavigationKey = key;
        const frames = this.elements?.videoContainer?.querySelectorAll?.('iframe') || [];
        Array.from(frames).forEach(frame => this.postToPlayerFrame(frame, message));
        if (typeof window !== 'undefined' && typeof window.postMessage === 'function' && window.location?.origin) {
            try { window.postMessage(message, window.location.origin); } catch { /* the page is closing */ }
        }
    }

    toggleEpisodePicker(forceState) {
        const targetState = typeof forceState === 'boolean' ? forceState : !this.isEpisodePickerOpen;
        if (targetState) {
            this.openEpisodePicker();
        } else {
            this.closeEpisodePicker();
        }
    }

    openEpisodePicker() {
        const popover = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodePickerPopover')
            : (this.elements?.playerEpisodePickerPopover || null);
        const listBtn = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);
        if (!popover) return;

        this.isEpisodePickerOpen = true;
        popover.style.display = 'flex';
        if (listBtn) {
            listBtn.setAttribute('aria-expanded', 'true');
            listBtn.classList.add('active');
        }

        const selection = this.playbackController?.getSelection();
        this.pickerBrowsingSeasonNumber = selection?.seasonNumber || this.selectedSeasonNumber || 1;
        this.renderEpisodePickerContent();
    }

    closeEpisodePicker() {
        const popover = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodePickerPopover')
            : (this.elements?.playerEpisodePickerPopover || null);
        const listBtn = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);
        if (popover) {
            popover.style.display = 'none';
        }
        if (listBtn) {
            listBtn.setAttribute('aria-expanded', 'false');
            listBtn.classList.remove('active');
        }
        this.isEpisodePickerOpen = false;
    }

    async renderEpisodePickerContent() {
        const seasonsSection = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('pickerSeasonsSection')
            : (this.elements?.pickerSeasonsSection || null);
        const seasonsList = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('pickerSeasonsList')
            : (this.elements?.pickerSeasonsList || null);
        const episodesList = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('pickerEpisodesList')
            : (this.elements?.pickerEpisodesList || null);
        if (!episodesList) return;

        const selection = this.playbackController?.getSelection();
        const activePlayingSeason = selection?.seasonNumber || 1;
        const activePlayingEpisode = selection?.episodeNumber || 1;
        const browsingSeason = Number(this.pickerBrowsingSeasonNumber || activePlayingSeason) || 1;
        const seasonvarEntry = this.playerRegistry?.seasonvar;
        const seasonvarRegistrySeasons = seasonvarEntry?.renderOptions?.seasons || [];
        const normalizePickerSeason = (season, index = 0) => {
            const seasonNumber = Number(
                season?.seasonNumber
                ?? season?.season_number
                ?? season?.number
                ?? index + 1
            );
            const episodeCount = Number(
                season?.episodeCount
                ?? season?.episode_count
                ?? season?.episodes_count
                ?? season?.episodesCount
                ?? season?.episodes?.length
                ?? 0
            );
            return {
                ...season,
                seasonNumber,
                episodeCount,
                name: season?.name || `${seasonNumber} сезон`,
                url: season?.url || null
            };
        };
        const rawSeasonvarSeasons = this.currentSeasonvarPlaybackState?.seasons?.length
            ? this.currentSeasonvarPlaybackState.seasons
            : seasonvarRegistrySeasons;
        const seasonvarSeasons = rawSeasonvarSeasons.map(normalizePickerSeason);
        const loadedSeasonNumber = Number(seasonvarEntry?.sourcesSeasonNumber);
        const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
        const useLoadedEpisodeSources = String(activeProvider || '').toLowerCase() === 'seasonvar';

        console.info('[SeasonPickerTrace] Picker season normalization', {
            activeProvider,
            browsingSeason,
            source: this.currentSeasonvarPlaybackState?.seasons?.length
                ? 'playback-state'
                : seasonvarRegistrySeasons.length
                    ? 'seasonvar-registry'
                    : 'movie-metadata',
            seasons: seasonvarSeasons.map(season => ({
                seasonNumber: season.seasonNumber,
                episodeCount: season.episodeCount,
                hasUrl: Boolean(season.url),
                name: season.name
            }))
        });

        // 1. Render Seasons
        // A native source that has shown its own seasons is listed as it numbers them.
        const providerLayout = this.getActiveProviderEpisodeLayout?.() || null;
        let seasons = [];
        if (providerLayout) {
            seasons = providerLayout.seasons.map(seasonNumber => ({ seasonNumber, name: `${seasonNumber} сезон`, url: null }));
        } else if (seasonvarSeasons.length) {
            seasons = seasonvarSeasons;
        } else if (
            this.selectedMovie?.seasons?.length
            && !seasonvarSeasons.some(s => Number(s.seasonNumber) === Number(browsingSeason) && s.url)
        ) {
            // `number || seasonNumber` turned Season 0 (specials) into «undefined сезон».
            // A provider moved through its own menus has no Season 0 to open.
            const nativeBridge = this.playbackController?.getAdapter?.(activeProvider)?.getSelectionMode?.() === 'NATIVE_BRIDGE';
            seasons = this.selectedMovie.seasons
                .map(s => Number(s.number ?? s.seasonNumber ?? s.season_number))
                .filter((seasonNumber, index, list) => Number.isInteger(seasonNumber) && seasonNumber >= 0
                    && list.indexOf(seasonNumber) === index && !(nativeBridge && seasonNumber === 0))
                .map(seasonNumber => ({
                    seasonNumber,
                    name: seasonNumber === 0 ? 'Спецвыпуски' : `${seasonNumber} сезон`,
                    url: null
                }));
        }

        if (seasonsList && seasonsSection) {
            if (seasons.length > 1) {
                seasonsSection.style.display = 'flex';
                seasonsList.innerHTML = seasons.map(s => {
                    const isSelected = Number(s.seasonNumber) === browsingSeason;
                    return `<button type="button" class="picker-season-btn ${isSelected ? 'active' : ''}" data-season-number="${s.seasonNumber}" data-season-url="${s.url || ''}" aria-pressed="${isSelected}">${s.name || `${s.seasonNumber} сезон`}</button>`;
                }).join('');

                const activeSeasonButton = seasonsList.querySelector('.picker-season-btn.active');
                if (activeSeasonButton) {
                    const listBounds = seasonsList.getBoundingClientRect();
                    const buttonBounds = activeSeasonButton.getBoundingClientRect();
                    if (buttonBounds.left < listBounds.left) {
                        seasonsList.scrollLeft -= listBounds.left - buttonBounds.left;
                    } else if (buttonBounds.right > listBounds.right) {
                        seasonsList.scrollLeft += buttonBounds.right - listBounds.right;
                    }
                }

                seasonsList.querySelectorAll('.picker-season-btn').forEach(btn => {
                    btn.addEventListener('click', async (e) => {
                        e.stopPropagation();
                        const sNum = Number(btn.getAttribute('data-season-number'));
                        const sUrl = btn.getAttribute('data-season-url');
                        await this.onPickerSeasonClick(sNum, sUrl);
                    });
                });
            } else {
                seasonsSection.style.display = 'none';
            }
        }

        // 2. Render Episodes for browsingSeason
        let episodes = [];
        const providerSeasonLength = Number(providerLayout?.episodeCounts?.[browsingSeason]) || 0;
        if (providerSeasonLength > 0) {
            const known = this.selectedMovie?.seasons?.find?.(s => Number(s.number ?? s.seasonNumber ?? s.season_number) === browsingSeason);
            const titled = known?.episodes?.length === providerSeasonLength ? known.episodes : null;
            episodes = Array.from({ length: providerSeasonLength }, (_, i) => ({
                episodeNumber: i + 1,
                name: titled?.[i]?.nameRu || titled?.[i]?.name || `${i + 1} серия`,
                url: null
            }));
        } else if (browsingSeason === (this.currentSeasonvarPlaybackState?.activeSeasonNumber || activePlayingSeason) && this.currentSeasonvarPlaybackState?.episodes?.length) {
            episodes = this.currentSeasonvarPlaybackState.episodes;
        } else if (useLoadedEpisodeSources
            && this.currentEpisodes?.length
            && loadedSeasonNumber === Number(browsingSeason)) {
            episodes = this.currentEpisodes.map((ep, i) => ({
                episodeNumber: ep.episodeNumber || i + 1,
                name: ep.nameRu || ep.name || `${ep.episodeNumber || i + 1} серия`,
                url: null
            }));
        } else if (
            this.selectedMovie?.seasons?.length
            && !seasonvarSeasons.some(s => Number(s.seasonNumber) === Number(browsingSeason) && s.url)
        ) {
            const matchedSeason = this.selectedMovie.seasons.find(s => Number(s.number ?? s.seasonNumber ?? s.season_number) === browsingSeason);
            if (matchedSeason) {
                if (matchedSeason.episodes?.length) {
                    episodes = matchedSeason.episodes.map((ep, i) => ({
                        episodeNumber: ep.episodeNumber || ep.number || i + 1,
                        name: ep.nameRu || ep.name || `${ep.episodeNumber || ep.number || i + 1} серия`,
                        url: null
                    }));
                } else if (matchedSeason.episodeCount > 0) {
                    episodes = Array.from({ length: matchedSeason.episodeCount }, (_, i) => ({
                        episodeNumber: i + 1,
                        name: `${i + 1} серия`,
                        url: null
                    }));
                }
            }
        }

        if (!episodes.length && !useLoadedEpisodeSources) {
            const providerSeason = seasonvarSeasons.find(
                season => season.seasonNumber === browsingSeason
            );
            if (providerSeason?.episodeCount > 0) {
                episodes = Array.from({ length: providerSeason.episodeCount }, (_, i) => ({
                    episodeNumber: i + 1,
                    name: `${i + 1} серия`,
                    url: null
                }));
                console.info('[SeasonPickerTrace] Provider-independent episode fallback', {
                    activeProvider,
                    browsingSeason,
                    episodeCount: providerSeason.episodeCount,
                    source: 'seasonvar-metadata'
                });
            }
        }

        // Providers that number episodes themselves (AnimeGo) supply the list
        // when the catalog has none, plus filler marks for the picker.
        const providerEpisodes = await this.loadProviderSeasonEpisodes?.(browsingSeason) || null;
        if ((Number(this.pickerBrowsingSeasonNumber || activePlayingSeason) || 1) !== browsingSeason) return;
        if (!episodes.length && providerEpisodes?.length) {
            episodes = providerEpisodes.map(ep => ({
                episodeNumber: ep.episodeNumber,
                name: `${ep.episodeNumber} серия`,
                url: null
            }));
        }

        if (episodes.length > 0) {
            console.groupCollapsed?.('[SeasonPickerTrace] Render episode list');
            console.log('[SeasonPickerTrace] Context', {
                browsingSeason,
                activePlayingSeason,
                activePlayingEpisode,
                pickerBrowsingSeasonNumber: this.pickerBrowsingSeasonNumber,
                canonicalSelection: this.playbackController?.getSelection(),
                stateSeason: this.currentSeasonvarPlaybackState?.activeSeasonNumber,
                stateEpisodeCount: this.currentSeasonvarPlaybackState?.episodes?.length || 0,
                registrySeason: seasonvarEntry?.sourcesSeasonNumber,
                registryEpisodeCount: seasonvarEntry?.sources?.length || 0,
                selectedSeasonNumber: this.selectedSeasonNumber,
                episodeCount: episodes.length,
                episodeNumbers: episodes.map(ep => ep.episodeNumber)
            });
            console.groupEnd?.();
            this.renderPickerEpisodeButtons(episodes, activePlayingSeason, activePlayingEpisode, browsingSeason);
        } else {
            // Need to fetch season playlist on demand
            const targetSeasonObj = seasonvarSeasons.find(s => Number(s.seasonNumber) === Number(browsingSeason));
            const seasonvarParser = this.parserRegistry?.get?.('seasonvar')
                || (typeof SeasonvarParser !== 'undefined' ? new SeasonvarParser() : null);
            if (targetSeasonObj?.url && seasonvarParser) {
                episodesList.innerHTML = '<div style="padding: 12px; font-size: 12px; color: var(--theme-text-muted); text-align: center;">Загрузка серий...</div>';
                try {
                    const seriesInfo = await seasonvarParser.getSeriesInfo(targetSeasonObj.url);
                    if (this.pickerBrowsingSeasonNumber === browsingSeason && seriesInfo?.episodes) {
                        const extractEp = (ep) => (seasonvarParser.extractEpisodeNumber
                            ? seasonvarParser.extractEpisodeNumber(ep)
                            : (typeof SeasonvarParser !== 'undefined' && SeasonvarParser.extractEpisodeNumber
                                ? SeasonvarParser.extractEpisodeNumber(ep)
                                : null));
                        const fetchedEps = seriesInfo.episodes.map(ep => ({
                            name: ep.title,
                            episodeNumber: extractEp(ep),
                            url: ep.url
                        }));
                        this.renderPickerEpisodeButtons(fetchedEps, activePlayingSeason, activePlayingEpisode, browsingSeason);
                    }
                } catch (err) {
                    console.error('[MovieDetails] Failed to load season episodes for picker:', err);
                    episodesList.innerHTML = '<div style="padding: 12px; font-size: 12px; color: #ef4444; text-align: center;">Не удалось загрузить серии</div>';
                }
            } else {
                episodesList.innerHTML = '<div style="padding: 12px; font-size: 12px; color: var(--theme-text-muted); text-align: center;">Нет данных о сериях</div>';
            }
        }
    }

    renderPickerEpisodeButtons(episodes, activePlayingSeason, activePlayingEpisode, browsingSeason, { focus = true } = {}) {
        const byId = id => ((typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById(id)
            : (this.elements?.[id] || null));
        const episodesList = byId('pickerEpisodesList');
        if (!episodesList) return;

        const list = Array.isArray(episodes) ? episodes : [];
        this.pickerEpisodeContext = { episodes: list, activePlayingSeason, activePlayingEpisode, browsingSeason };
        const isPlayingSeason = browsingSeason === activePlayingSeason;

        // Long seasons (AnimeGo's 500-episode titles) are browsed in ranges.
        const ranges = this.buildPickerEpisodeRanges(list);
        let rangeIndex = 0;
        if (ranges.length > 1) {
            const stored = this.pickerEpisodeRange;
            if (stored?.seasonNumber === browsingSeason && stored.index < ranges.length) {
                rangeIndex = stored.index;
            } else if (isPlayingSeason) {
                const playingRange = ranges.findIndex(range => range.episodes.some(ep => ep.episodeNumber === activePlayingEpisode));
                if (playingRange >= 0) rangeIndex = playingRange;
            }
            this.pickerEpisodeRange = { seasonNumber: browsingSeason, index: rangeIndex };
        }
        const visibleEpisodes = ranges.length > 1 ? ranges[rangeIndex].episodes : list;
        this.renderPickerEpisodeRanges(ranges, rangeIndex, byId('pickerEpisodeRanges'));
        this.updatePickerEpisodeHeader(list, isPlayingSeason ? activePlayingEpisode : null, byId);

        const escape = value => String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        const fillerEpisodes = this.getProviderFillerEpisodes?.(browsingSeason) || null;
        const history = this.currentEpisodeHistory || {};
        episodesList.innerHTML = visibleEpisodes.map(ep => {
            const isPlaying = isPlayingSeason && (ep.episodeNumber === activePlayingEpisode);
            const isFiller = Boolean(fillerEpisodes?.has(Number(ep.episodeNumber)));
            const isWatched = Boolean(history[`${browsingSeason}:${ep.episodeNumber}`]);
            const notes = [isFiller ? 'филлер' : null, isWatched ? 'просмотрена' : null].filter(Boolean);
            const title = `${ep.name || `${ep.episodeNumber} серия`}${notes.length ? ` · ${notes.join(', ')}` : ''}`;
            const labelAttr = notes.length ? ` aria-label="Серия ${escape(ep.episodeNumber)}, ${notes.join(', ')}"` : '';
            const classes = [
                'picker-episode-btn',
                isPlaying ? 'picker-episode-btn--active' : '',
                isFiller ? 'picker-episode-btn--filler' : '',
                isWatched ? 'picker-episode-btn--watched' : ''
            ].filter(Boolean).join(' ');
            const fillerBadge = isFiller ? '<span class="picker-episode-btn__filler" aria-hidden="true">F</span>' : '';
            const watchedBadge = isWatched
                ? '<span class="picker-episode-btn__watched" aria-hidden="true"><svg data-icon="CHECK" aria-hidden="true" width="12" height="12" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg></span>'
                : '';
            return `<button type="button" class="${classes}" data-season-number="${browsingSeason}" data-episode-number="${escape(ep.episodeNumber)}" aria-current="${isPlaying ? 'true' : 'false'}" title="${escape(title)}"${labelAttr}>${escape(ep.episodeNumber)}${fillerBadge}${watchedBadge}</button>`;
        }).join('');

        episodesList.querySelectorAll('.picker-episode-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const seasonNum = Number(btn.getAttribute('data-season-number'));
                const epNum = Number(btn.getAttribute('data-episode-number'));
                await this.onPickerEpisodeClick(epNum, seasonNum);
            });
        });

        if (!focus) return;
        // Focus currently playing or first episode
        const activeBtn = episodesList.querySelector('.picker-episode-btn--active') || episodesList.querySelector('.picker-episode-btn');
        if (activeBtn) {
            try { activeBtn.focus(); } catch { /* ignore */ }
        }
    }

    /**
     * Split a season into ranges of PICKER_EPISODE_RANGE_SIZE episodes.
     * @param {Array<{episodeNumber: number}>} episodes
     * @returns {Array<{label: string, episodes: Array}>}
     */
    buildPickerEpisodeRanges(episodes) {
        const list = Array.isArray(episodes) ? episodes : [];
        if (list.length <= PICKER_EPISODE_RANGE_SIZE) return [{ label: '', episodes: list }];
        const ranges = [];
        for (let start = 0; start < list.length; start += PICKER_EPISODE_RANGE_SIZE) {
            const chunk = list.slice(start, start + PICKER_EPISODE_RANGE_SIZE);
            ranges.push({ label: `${chunk[0].episodeNumber}–${chunk[chunk.length - 1].episodeNumber}`, episodes: chunk });
        }
        return ranges;
    }

    renderPickerEpisodeRanges(ranges, activeIndex, container) {
        if (!container) return;
        if (!Array.isArray(ranges) || ranges.length <= 1) {
            container.hidden = true;
            container.innerHTML = '';
            return;
        }
        container.hidden = false;
        container.innerHTML = ranges.map((range, index) => {
            const isActive = index === activeIndex;
            return `<button type="button" class="picker-range-btn${isActive ? ' picker-range-btn--active' : ''}" data-range-index="${index}" aria-pressed="${isActive}">${range.label}</button>`;
        }).join('');
        container.querySelectorAll('.picker-range-btn').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();
                const context = this.pickerEpisodeContext;
                if (!context) return;
                this.pickerEpisodeRange = { seasonNumber: context.browsingSeason, index: Number(button.dataset.rangeIndex) };
                this.renderPickerEpisodeButtons(
                    context.episodes,
                    context.activePlayingSeason,
                    context.activePlayingEpisode,
                    context.browsingSeason,
                    { focus: false }
                );
                container.querySelector(`[data-range-index="${button.dataset.rangeIndex}"]`)?.focus?.();
            });
        });
    }

    updatePickerEpisodeHeader(episodes, playingEpisode, byId) {
        const list = Array.isArray(episodes) ? episodes : [];
        const label = byId('pickerEpisodesLabel');
        if (label) {
            const isListed = playingEpisode != null && list.some(ep => ep.episodeNumber === playingEpisode);
            label.textContent = isListed
                ? `Серия ${playingEpisode} из ${list.length}`
                : (list.length ? `Серий: ${list.length}` : 'Серия');
        }

        const input = byId('pickerEpisodeSearch');
        if (!input) return;
        const searchWrapper = input.closest?.('.player-episode-picker__search') || input;
        searchWrapper.hidden = list.length <= PICKER_EPISODE_SEARCH_MIN_COUNT;
        const hint = byId('pickerEpisodeSearchHint');
        if (hint && searchWrapper.hidden) hint.hidden = true;
        if (input.dataset.pickerSearchBound) return;
        input.dataset.pickerSearchBound = 'true';
        input.addEventListener('input', () => this.onPickerEpisodeSearch(input.value, { submit: false }));
        input.addEventListener('keydown', event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            event.stopPropagation();
            void this.onPickerEpisodeSearch(input.value, { submit: true });
        });
    }

    /**
     * Search by episode number: typing reveals and marks the episode,
     * Enter plays it. A missing number shows a hint and does nothing else.
     */
    async onPickerEpisodeSearch(value, { submit = false } = {}) {
        const byId = id => ((typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById(id)
            : (this.elements?.[id] || null));
        const context = this.pickerEpisodeContext;
        const hint = byId('pickerEpisodeSearchHint');
        const episodesList = byId('pickerEpisodesList');
        episodesList?.querySelectorAll?.('.picker-episode-btn--match').forEach(btn => btn.classList.remove('picker-episode-btn--match'));

        const number = Number.parseInt(String(value || '').trim(), 10);
        if (!context || !Number.isFinite(number)) {
            if (hint) hint.hidden = true;
            return false;
        }
        const episode = context.episodes.find(ep => Number(ep.episodeNumber) === number);
        if (!episode) {
            if (hint) {
                hint.textContent = 'Такой серии нет';
                hint.hidden = false;
            }
            return false;
        }
        if (hint) hint.hidden = true;
        if (submit) {
            await this.onPickerEpisodeClick(number, context.browsingSeason);
            return true;
        }

        const ranges = this.buildPickerEpisodeRanges(context.episodes);
        const rangeIndex = ranges.findIndex(range => range.episodes.includes(episode));
        if (ranges.length > 1 && rangeIndex >= 0 && this.pickerEpisodeRange?.index !== rangeIndex) {
            this.pickerEpisodeRange = { seasonNumber: context.browsingSeason, index: rangeIndex };
            this.renderPickerEpisodeButtons(
                context.episodes,
                context.activePlayingSeason,
                context.activePlayingEpisode,
                context.browsingSeason,
                { focus: false }
            );
        }
        const button = byId('pickerEpisodesList')?.querySelector?.(`.picker-episode-btn[data-episode-number="${number}"]`);
        if (button) {
            button.classList.add('picker-episode-btn--match');
            try { button.scrollIntoView?.({ block: 'nearest' }); } catch { /* ignore */ }
        }
        return true;
    }

    async onPickerSeasonClick(seasonNumber, seasonUrl) {
        console.log('[SeasonPickerTrace] Season clicked', {
            requestedSeason: Number(seasonNumber),
            seasonUrl,
            previousBrowsingSeason: this.pickerBrowsingSeasonNumber,
            canonicalSelection: this.playbackController?.getSelection()
        });
        if (this.pickerBrowsingSeasonNumber === seasonNumber) return;
        this.pickerBrowsingSeasonNumber = seasonNumber;
        await this.renderEpisodePickerContent();
    }

    async onPickerEpisodeClick(episodeNumber, explicitSeasonNumber = null) {
        const movie = this.selectedMovie;
        const currentSel = this.playbackController?.getSelection();
        if (!movie || !currentSel) return;

        const targetSeason = Number(explicitSeasonNumber) > 0
            ? Number(explicitSeasonNumber)
            : (this.pickerBrowsingSeasonNumber || currentSel.seasonNumber || 1);

        console.log('[SeasonPickerTrace] Episode clicked', {
            requestedSeason: targetSeason,
            requestedEpisode: Number(episodeNumber),
            explicitSeasonNumber,
            pickerBrowsingSeasonNumber: this.pickerBrowsingSeasonNumber,
            canonicalBefore: currentSel
        });
        
        this.closeEpisodePicker();

        const newSelection = {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || currentSel.tmdbId,
            imdbId: movie.externalId?.imdb || movie.imdbId || currentSel.imdbId,
            title: movie.nameRu || movie.name || currentSel.title,
            mediaType: currentSel.mediaType || 'tv-series',
            seasonNumber: targetSeason,
            episodeNumber: episodeNumber,
            initialTimestamp: 0,
            source: 'PLAYER_PROVIDER_PICKER'
        };

        console.log('[SeasonPickerTrace] Selection dispatched', newSelection);

        try {
            await this.playSelection(newSelection);
        } catch (err) {
            console.error('[MovieDetails] onPickerEpisodeClick failed:', err);
        }

        const listBtn = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);
        if (listBtn) {
            try { listBtn.focus(); } catch { /* ignore */ }
        }
    }

    async requestPlayerEpisodeNavigation(direction) {
        if (direction !== 'previous' && direction !== 'next') return false;
        if (this.playerEpisodeNavigationPending) return false;

        this.playerEpisodeNavigationPending = true;
        this.updatePlayerNavigationControls();
        try {
            return await this.handlePlayerNavigate(direction);
        } catch (error) {
            console.error('[MovieDetails] Episode navigation failed:', error);
            return false;
        } finally {
            this.playerEpisodeNavigationPending = false;
            this.updatePlayerNavigationControls();
        }
    }

    async handlePlayerNavigate(direction) {
        if (this.broadcastLock) return false;
        if (direction !== 'previous' && direction !== 'next') return false;
        if (!this.selectedMovie) return false;
        const movie = this.selectedMovie;
        const selection = this.playbackController?.getSelection();
        if (!selection || selection.seasonNumber == null || selection.episodeNumber == null) return false;
        const selectionContext = typeof this.playbackController?.getSelectionContext === 'function'
            ? this.playbackController.getSelectionContext()
            : { selection, selectionVersion: null };
        const selectionVersion = selectionContext.selectionVersion;
        const selectionIdentity = `${selection.kinopoiskId || movie.kinopoiskId || ''}:`
            + `${selection.seasonNumber}:${selection.episodeNumber}:`
            + `${selection.providerId || this.playbackController?.getActiveProvider?.() || ''}`;

        const loadedEpisodes = this.currentEpisodes || null;
        const loadedSeasonNumber = this.selectedSeasonNumber || null;

        const adjacent = this.resolveAdjacentEpisode(movie, selection, direction, {
            loadedEpisodes,
            loadedSeasonNumber,
            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep)
        });

        if (!adjacent) return false;

        const selectionPayload = {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || selection.tmdbId,
            imdbId: movie.externalId?.imdb || movie.imdbId || selection.imdbId,
            title: movie.nameRu || movie.name || selection.title,
            mediaType: selection.mediaType || 'tv-series',
            seasonNumber: adjacent.seasonNumber,
            episodeNumber: adjacent.episodeNumber,
            episodeTitle: adjacent.episodeTitle || null,
            source: 'PLAYER_NAVIGATION',
            initialTimestamp: 0
        };

        // Flush departing episode's progress before switching to adjacent episode (Phase 3E Part 13)
        if (this.playbackController) {
            await this.playbackController.flushProgress({ force: true });
        }

        // The flush above is asynchronous. A user can select another episode
        // while it is pending; never let this older navigation request commit
        // its adjacent episode after that newer intent.
        const latestSelectionContext = typeof this.playbackController?.getSelectionContext === 'function'
            ? this.playbackController.getSelectionContext()
            : { selection: this.playbackController?.getSelection?.(), selectionVersion: null };
        const latestSelection = latestSelectionContext.selection;
        const latestIdentity = latestSelection
            ? `${latestSelection.kinopoiskId || movie.kinopoiskId || ''}:`
                + `${latestSelection.seasonNumber}:${latestSelection.episodeNumber}:`
                + `${latestSelection.providerId || this.playbackController?.getActiveProvider?.() || ''}`
            : null;
        if ((selectionVersion != null && latestSelectionContext.selectionVersion !== selectionVersion)
            || latestIdentity !== selectionIdentity) {
            console.info('[MovieDetails] Discarded stale episode navigation request', {
                direction,
                selectionVersion,
                latestSelectionVersion: latestSelectionContext.selectionVersion,
                selectionIdentity,
                latestIdentity
            });
            return false;
        }

        await this.playSelection(selectionPayload);
        return true;
    }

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

        // 4. Update episode context for Aniskip
        if (selectionPayload.episodeNumber != null) {
            this.currentEpisode = selectionPayload.episodeNumber;
            if (this.selectedMovie.type === 'anime') {
                const iframe = this.elements.videoContainer.querySelector('iframe');
                this.sendAnimeSkipTimes(iframe);
            }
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
                ...options
            });
        }

        return null;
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

        // Check if player is already active for this movie (minimized)
        if (this.videoModalMovie && this.videoModalMovie.kinopoiskId === this.selectedMovie.kinopoiskId) {
            const isMinimized = this.getPlayerModal().isMinimized();
            const hasContent = this.elements.videoContainer.innerHTML && !this.elements.videoContainer.innerHTML.includes('video-placeholder');
            
            if (isMinimized && hasContent) {
                this.restorePlayer();
                return;
            }
        }

        // Prefer custom (native video) players for preload mount; skip iframe-only parsers
        const initializedCustomParser = Object.keys(this.playerRegistry).find(parserId => {
            const entry = this.playerRegistry[parserId];
            if (!entry || entry.movieId !== String(this.selectedMovie.kinopoiskId) || !entry.initialized) return false;
            const parser = this.parserRegistry.get(parserId);
            return parser && parser.getPlayerType() !== 'iframe';
        });
        
        if (initializedCustomParser && !this.proPlayerEnabled) {
            this.showVideoModal(this.selectedMovie);
            this.videoModalMovie = this.selectedMovie;
            
            if (await this.changeVideoSource(`parser:${initializedCustomParser}`)) {
                this.populateSourceSelector();
                this.updateActiveSourceButton(`parser:${initializedCustomParser}`);
                return;
            }
        }
        
        // Full initialization logic
        this.showVideoModal(this.selectedMovie);
        this.videoModalMovie = this.selectedMovie;
        this.setPlayerSourceState('loading', { message: 'Поиск источников…' });
        const watchRequestId = this.sourceSwitchRequestId;

        try {
            // POPULATE SOURCES UI — dynamically from ParserRegistry
            this.populateSourceSelector();

            // Logical fetch of sources from ALL parsers
            if (!this.currentSources?.length) {
                if (this.selectedMovie.videoSources?.length) {
                    this.currentSources = this.selectedMovie.videoSources;
                } else {
                    const requestedMediaType = this.selectedMovie.type || (this.selectedMovie.isSeries ? 'tv-series' : null);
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
                     this.sendAnimeSkipTimes(iframe);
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
                    if (parserId === 'kinogo' && event.data.reason === 'provider-content-not-found') {
                        const recoveryScheduled = this.retryKinogoAfterContentError(url);
                        if (recoveryScheduled) return;
                        console.warn('[KinogoSearchTrace] fresh provider retry exhausted', {
                            reason: event.data.reason,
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
                    const reason = ['region-blocked', 'provider-empty-page', 'provider-content-not-found'].includes(event.data.reason)
                        ? event.data.reason : undefined;
                    const regionMessage = 'Этот источник не работает в вашем регионе.';
                    this.setPlayerSourceState(state, {
                        reason,
                        message: reason === 'region-blocked'
                            ? window.PlayerLocale?.t?.('source_region_blocked', {}, regionMessage) || regionMessage
                            : undefined,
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
                this.noteSourceQuality?.(this.playbackController?.getActiveProvider?.() || this.activePlayerId, event.data.height);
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
                const iframe = this.elements.videoContainer.querySelector('iframe');
                this.sendAnimeSkipTimes(iframe);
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
            const key = String(event.key || '').toLowerCase();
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
            'PLAYER_EPISODE_NAVIGATION_REQUEST',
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

    showVideoModal() {
        this.updatePlayerHeaderTitle();
        this.getPlayerModal().open();
    }

    /**
     * Fetch and send anime skip times to the iframe player
     * @param {HTMLIFrameElement} iframe - The video player iframe
     */
    async sendAnimeSkipTimes(iframe) {
        if (!this.selectedMovie) {
            console.warn('[SkipError] sendAnimeSkipTimes called but no selectedMovie');
            return;
        }

        // Only proceed if this is anime
        if (this.selectedMovie.type !== 'anime') {
            console.log(`[SkipError] Not anime type (type: ${this.selectedMovie.type}) — skip logic disabled`);
            return;
        }

        const activeParser = this.activeSource?.parserId || 'unknown';
        console.log(`[SkipError] sendAnimeSkipTimes called — parser: ${activeParser}, episode: ${this.currentEpisode}, iframe: ${!!iframe?.contentWindow}`);

        // Lazy-load AniskipService if not yet loaded
        if (!this.aniskipService) {
            try {
                await LazyLoader.loadScript('../../shared/services/AniskipService.js');
                if (typeof AniskipService !== 'undefined') {
                    this.aniskipService = new AniskipService();
                } else {
                    console.warn('[SkipError] AniskipService class not found after script load');
                    return;
                }
            } catch (e) {
                console.warn('[SkipError] Failed to load AniskipService:', e.message);
                return;
            }
        }

        // console.log(`[MovieDetails] Fetching anime skip times for episode ${this.currentEpisode}`);

        try {
            const skipTimes = await this.aniskipService.getOpeningTimestamps(
                this.selectedMovie,
                this.currentEpisode
            );

            if (skipTimes) {
                // console.log('[MovieDetails] Sending skip times to player:', skipTimes);
                
                this.currentSkipTimes = skipTimes;
                
                const skipMessage = {
                    type: 'ANIME_SKIP_DATA',
                    skipTimes: {
                        startTime: skipTimes.startTime,
                        endTime: skipTimes.endTime,
                        episodeLength: skipTimes.episodeLength
                    },
                    episodeNumber: this.currentEpisode,
                    malId: skipTimes.malId
                };
                
                if (iframe?.contentWindow) {
                    console.log(`[SkipError] Delivering skip data via iframe.postMessage (parser: ${activeParser}, ep: ${this.currentEpisode}, range: ${skipTimes.startTime}-${skipTimes.endTime}s)`);
                    this.postToPlayerFrame(iframe, skipMessage);
                } else {
                    console.log(`[SkipError] Delivering skip data via window.postMessage (parser: ${activeParser}, ep: ${this.currentEpisode}, range: ${skipTimes.startTime}-${skipTimes.endTime}s)`);
                    // Check if a <video> element exists in current DOM for Seasonvar first-load diagnostic
                    const videoEl = this.elements.videoContainer?.querySelector('video');
                    if (!videoEl) {
                        console.warn(`[SkipError] ${activeParser} first load — skip data ready but NO <video> element in videoContainer yet`);
                    } else if (videoEl.readyState < 2) {
                        console.warn(`[SkipError] ${activeParser} first load — skip data ready but video readyState=${videoEl.readyState} (not yet playing)`);
                        
                        const onPlay = () => {
                            console.log(`[SkipError] ${activeParser} video playing — resending skip data`);
                            window.postMessage(skipMessage, '*');
                            videoEl.removeEventListener('playing', onPlay);
                        };
                        videoEl.addEventListener('playing', onPlay);
                    }
                    window.postMessage(skipMessage, '*');
                }
            } else {
            console.warn(`[SkipError] No skip data for episode ${this.currentEpisode} (parser: ${activeParser}) — button will not appear`);
                // Send null to clear any previous skip data
                const nullMessage = {
                    type: 'ANIME_SKIP_DATA',
                    skipTimes: null,
                    episodeNumber: this.currentEpisode
                };
                
                if (iframe?.contentWindow) {
                    this.postToPlayerFrame(iframe, nullMessage);
                } else {
                    window.postMessage(nullMessage, '*');
                }
            }
        } catch (error) {
            console.error(`[SkipError] Exception in sendAnimeSkipTimes: ${error.message}`);
        }
    }

    // Video Player Methods
    closeVideoModal() {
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

    async minimizePlayer(shouldPause = true) {
        await this.getPlayerModal().minimize({ pause: shouldPause });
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
    }

    destroyPlayer() {
        this.beginSourceSwitchRequest();
        this.stopTorrentProgressMonitoring();
        void this.revokeTorrentPlaybackSession();
        this.closeTorrentPicker();
        this.resetHlsRecoveryState();
        this.torrentActiveContext = null;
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
        if (!this.activePlayerId) return;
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

    /**
     * Dynamically populate the source buttons from ParserRegistry + fetched sources.
     */
    normalizeVideoSources(sources = []) {
        const sourceList = Array.isArray(sources) ? sources : [];
        const priorityIds = this.parserRegistry?.getIds?.() || [];
        const priorityByParser = new Map(priorityIds.map((id, index) => [id, index]));
        const fallbackPriority = priorityIds.length;

        const sorted = sourceList
            .filter(source => source?.url)
            .map((source, index) => ({
                source: { ...source, url: String(source.url).trim() },
                index
            }))
            .filter(({ source }) => {
                const parser = source.parserId ? this.parserRegistry?.get?.(source.parserId) : null;
                return !parser || typeof parser.supportsSourceType !== 'function' || parser.supportsSourceType(source);
            })
            .sort((left, right) => {
                const leftParserId = left.source.parserId || '';
                const rightParserId = right.source.parserId || '';
                const priorityDifference = (priorityByParser.get(leftParserId) ?? fallbackPriority)
                    - (priorityByParser.get(rightParserId) ?? fallbackPriority);
                if (priorityDifference !== 0) return priorityDifference;
                if (leftParserId !== rightParserId) return leftParserId < rightParserId ? -1 : 1;
                return left.index - right.index;
            });

        const seenUrls = new Set();
        return sorted.reduce((uniqueSources, { source }) => {
            if (seenUrls.has(source.url)) return uniqueSources;
            seenUrls.add(source.url);
            uniqueSources.push(source);
            return uniqueSources;
        }, []);
    }

    formatSourceLabel(source, index) {
        const parserName = source.parserId ? this.parserRegistry.get(source.parserId)?.name : null;
        const label = String(source.name || `Источник ${index + 1}`).trim();
        if (!parserName || label.toLocaleLowerCase().includes(parserName.toLocaleLowerCase())) {
            return label;
        }
        return `${parserName}: ${label}`;
    }

    /**
     * Searches every source for the current title in the background and keeps a
     * per-source verdict, so the rail only offers sources that really have the
     * film. Uses the same search options as playback, so starting a source then
     * reuses the cached result instead of searching again.
     */
    probeSourceAvailability(movieId = this.selectedMovie?.kinopoiskId) {
        const key = String(movieId || '');
        if (!key || !this.selectedMovie || !this.parserRegistry) return Promise.resolve();
        if (this.sourceProbeMovieId === key && this.sourceProbePromise) return this.sourceProbePromise;
        const PROBE_TIMEOUT_MS = 20000;
        const movie = this.selectedMovie;
        this.sourceProbeMovieId = key;
        this.sourceProbeDone = false;
        this.sourceAvailability = new Map();
        const name = movie.name || movie.alternativeName;
        const altName = movie.alternativeName || null;
        const requestedMediaType = movie.type || (movie.isSeries ? 'tv-series' : null);
        const selection = this.playbackController?.getSelection?.();
        const isCurrent = () => String(this.selectedMovie?.kinopoiskId) === key && this.sourceProbeMovieId === key;
        let repaintQueued = false;
        const repaint = () => {
            if (repaintQueued) return;
            repaintQueued = true;
            setTimeout(() => {
                repaintQueued = false;
                if (isCurrent()) this.populateSourceSelector();
            }, 50);
        };

        const probeOne = async (parser) => {
            let result = null;
            if (parser.searchBestMatch) {
                result = await parser.searchBestMatch(name, altName, movie.year, { mediaType: requestedMediaType });
            } else {
                const titles = [...new Set([name, altName].map(value => (typeof value === 'string' ? value.trim() : '')).filter(Boolean))];
                // Both titles are asked at once; the first one's answer still wins.
                const searches = titles.map(title => Promise.resolve(parser.cachedSearch(title, movie.year, {
                    mediaType: requestedMediaType,
                    kinopoiskId: movie.kinopoiskId,
                    seasonNumber: selection?.seasonNumber ?? null,
                    altName
                })));
                searches.forEach(search => search.catch(() => {}));
                for (const search of searches) {
                    result = await search;
                    if (result) break;
                }
            }
            if (result && typeof parser.isSearchResultCompatible === 'function' && !parser.isSearchResultCompatible(result, movie.type)) result = null;
            return Boolean(result);
        };

        const ids = [...this.getParserSelectorIds(movie.type)];
        // Searches that threw or ran out of time: when every one did, the network (not
        // the catalogue) is the likely cause, and the empty screen says so.
        let failedProbes = 0;
        this.sourceProbeAllFailed = false;
        this.sourceProbePromise = Promise.allSettled(ids.map(async id => {
            const parser = this.parserRegistry.get(id);
            if (!parser) return;
            let found;
            try {
                found = await Promise.race([
                    probeOne(parser),
                    new Promise(resolve => setTimeout(() => resolve(null), PROBE_TIMEOUT_MS))
                ]);
            } catch { found = null; }
            if (found === null) failedProbes += 1;
            found = found === true;
            if (!isCurrent()) return;
            this.sourceAvailability.set(id, found ? 'found' : parser.id === 'hdrezka' && parser.accessRequired ? 'access-required' : 'missing');
            repaint();
        })).then(() => {
            if (!isCurrent()) return;
            this.sourceProbeAllFailed = ids.length > 0 && failedProbes >= ids.length;
            this.sourceProbeDone = true;
            repaint();
        });
        return this.sourceProbePromise;
    }

    /** A parser button is offered only once its source confirmed the title (or it is playing). */
    isParserSourceOffered(parserId) {
        if (this.activeSourceValue === `parser:${parserId}`) return true;
        return this.sourceAvailability?.get(parserId) === 'found';
    }

    getParserSelectorIds(movieType = this.selectedMovie?.type) {
        return new Set(
            this.parserRegistry.getAll()
                .filter(parser => parser.supportsMedia?.(this.selectedMovie, movieType) ?? (!movieType || parser.supportsType(movieType)))
                .map(parser => parser.id)
        );
    }

    async refreshMediaPlayerReadiness() {
        const requestId = ++this.mediaPlayerReadinessRequestId;
        const chromeApi = typeof chrome !== 'undefined' ? chrome : null;
        const setupKey = this.mediaPlayerService?.constructor?.SETUP_STORAGE_KEY || 'mediaplayer_setup_v1';
        if (!this.mediaPlayerService || !chromeApi?.storage?.local?.get) {
            this.mediaPlayerReady = false;
            this.mediaPlayerSetupState = { enabled: false, status: 'disabled', installPath: '' };
            return false;
        }

        let values;
        try {
            values = await new Promise((resolve, reject) => {
                chromeApi.storage.local.get(['mediaPlayerEnabled', setupKey], result => {
                    const runtimeError = chromeApi.runtime?.lastError;
                    if (runtimeError) reject(runtimeError);
                    else resolve(result || {});
                });
            });
        } catch {
            if (requestId !== this.mediaPlayerReadinessRequestId) return false;
            this.mediaPlayerReady = false;
            return false;
        }

        if (requestId !== this.mediaPlayerReadinessRequestId) return false;
        const enabled = values.mediaPlayerEnabled === true;
        const storedSetup = this.mediaPlayerService.normalizeSetupState(
            { ...(values[setupKey] || {}), enabled }
        );
        this.mediaPlayerSetupState = storedSetup;
        if (!enabled || storedSetup.status !== 'ready') {
            this.mediaPlayerReady = false;
            if (this.activeSourceValue === MEDIA_PLAYER_TORRENT_SOURCE) {
                this.activeSourceValue = '';
                this.elements?.torrentSourcePanel?.setAttribute('hidden', '');
            }
            return false;
        }

        try {
            const runtimeSetup = await this.mediaPlayerService.getRuntimeReadiness();
            if (requestId !== this.mediaPlayerReadinessRequestId) return false;
            this.mediaPlayerSetupState = runtimeSetup;
            this.mediaPlayerReady = runtimeSetup?.enabled === true && runtimeSetup?.status === 'ready';
        } catch {
            if (requestId !== this.mediaPlayerReadinessRequestId) return false;
            this.mediaPlayerReady = false;
        }
        return this.mediaPlayerReady;
    }

    shouldDisplaySourceButton(source, parserSelectorIds) {
        return !parserSelectorIds.has(source?.parserId);
    }

    isTorrentMovie(movie = this.selectedMovie) {
        if (!movie) return false;

        // Keep torrent eligibility aligned with the playback classifier. Movie
        // DTOs may contain empty seasons arrays; their presence alone must not
        // hide the torrent source from an otherwise valid film.
        if (typeof isSeriesMedia === 'function') return !isSeriesMedia(movie);

        const type = String(movie.type || '').toLowerCase().replace(/_/g, '-');
        const mediaType = String(movie.mediaType || '').toLowerCase().replace(/_/g, '-');
        const seriesTypes = new Set(['tv', 'tv-series', 'tv-show', 'series', 'mini-series', 'animated-series']);
        const hasSeasons = (Array.isArray(movie.seasons) && movie.seasons.length > 0)
            || (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0);
        return !movie.isSeries
            && !seriesTypes.has(type)
            && !seriesTypes.has(mediaType)
            && !hasSeasons
            && !(Number(movie.totalSeasons) > 0)
            && movie.first_air_date === undefined;
    }

    getMediaPlayerTmdbId(movie = this.selectedMovie) {
        const value = movie?.tmdbId ?? movie?.identity?.tmdbId ?? movie?.externalId?.tmdb ?? movie?.externalIds?.tmdb;
        const numericId = Number(value);
        return Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;
    }

    isTorrentAvailable(movie = this.selectedMovie) {
        if (this.isTorrentMovie(movie)) return true;
        const television = this.mediaPlayerService?.capabilities?.torrents?.television;
        return Boolean(movie && television?.supported === true && television.status === 'ready');
    }

    populateSourceSelector() {
        this.watchEntryController?.beforeRebuild();
        let savedValue = this.activeSourceValue;
        if (!savedValue && this.elements.sourceButtonsContainer) {
            savedValue = this.elements.sourceButtonsContainer.querySelector('.source-btn.active')?.getAttribute('data-value');
        }
        if (!this.elements.sourceButtonsContainer) return;
        this.elements.sourceButtonsContainer.innerHTML = '';

        this.currentSources = this.normalizeVideoSources(this.currentSources);

        // Non-iframe parsers need one canonical parser button so source.type is
        // resolved by renderPlayer instead of sending a direct-video URL to an iframe.
        const movieType = this.selectedMovie?.type;
        const parserSelectorIds = this.getParserSelectorIds(movieType);
        // Best source first for this kind of title (film, series, anime), as «Смотреть» ranks them.
        const rankOptions = typeof this.getWatchRankOptions === 'function' ? this.getWatchRankOptions() : {};
        const orderedParsers = window.WatchSourcePolicy?.orderProviders
            ? window.WatchSourcePolicy.orderProviders(this.parserRegistry.getAll(), rankOptions)
            : this.parserRegistry.getAll();
        orderedParsers.forEach(parser => {
            if (parserSelectorIds.has(parser.id) && this.isParserSourceOffered(parser.id)) {

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'source-btn';
                btn.setAttribute('data-value', `parser:${parser.id}`);
                btn.setAttribute('aria-pressed', 'false');
                btn.textContent = parser.name;
                this.elements.sourceButtonsContainer.appendChild(btn);
            }
        });

        // MediaPlayer is a local backend source, not an iframe parser. Keep it
        // in the same provider rail while opening a dedicated torrent picker.
        if (this.mediaPlayerReady && this.isTorrentAvailable() && !this.proPlayerEnabled) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'source-btn';
            btn.setAttribute('data-value', MEDIA_PLAYER_TORRENT_SOURCE);
            btn.setAttribute('aria-pressed', 'false');
            btn.setAttribute('aria-label', 'Торрент-раздачи через MediaPlayer');
            btn.textContent = 'Торрент';
            this.elements.sourceButtonsContainer.appendChild(btn);
        }

        // Add URL buttons only for parsers without a canonical parser button.
        // Ex-FS, for example, can expose video or iframe sources and must not appear twice.
        if (this.currentSources && this.currentSources.length > 0) {
            this.currentSources.forEach((source, index) => {
                if (!this.shouldDisplaySourceButton(source, parserSelectorIds)) return;

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'source-btn';
                btn.setAttribute('data-value', source.url);
                btn.setAttribute('aria-pressed', 'false');
                btn.textContent = this.formatSourceLabel(source, index);
                this.elements.sourceButtonsContainer.appendChild(btn);
            });
        }
        
        // Access is an action, not a claim that the provider has this film.
        const hdrezka = this.parserRegistry?.get?.('hdrezka');
        if (hdrezka?.accessRequired && hdrezka.supportsMedia(this.selectedMovie, this.selectedMovie?.type)) {
            const access = document.createElement('a');
            access.className = 'btn btn-secondary';
            access.href = `https://hdrezka.co/search/?do=search&subaction=search&q=${encodeURIComponent(this.selectedMovie.name || this.selectedMovie.alternativeName || '')}`;
            access.target = '_blank'; access.rel = 'noopener noreferrer';
            access.textContent = 'Открыть HDRezka';
            access.title = 'Откройте сайт и оставьте вкладку открытой, затем повторите поиск здесь';
            access.addEventListener('click', event => {
                if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !hdrezka.service?.openSite) return;
                event.preventDefault();
                const movieId = String(this.selectedMovie?.kinopoiskId);
                void hdrezka.service.openSite(this.selectedMovie.name || this.selectedMovie.alternativeName || '').catch(() => {
                    if (!access.isConnected || String(this.selectedMovie?.kinopoiskId) !== movieId) return;
                    access.title = 'Не удалось открыть сайт. Попробуйте ещё раз.';
                    access.textContent = 'Повторить открытие HDRezka';
                });
            });
            const retry = document.createElement('button');
            retry.type = 'button'; retry.className = 'btn btn-secondary';
            retry.textContent = 'Повторить поиск HDRezka';
            retry.addEventListener('click', () => { void this.retryHdrezkaSource(); });
            const actions = document.createElement('div');
            actions.className = 'hdrezka-access-actions';
            actions.append(access, retry);
            this.elements.sourceButtonsContainer.appendChild(actions);
        }

        // While sources are being checked, or when none has the title, say so instead of an empty rail.
        if (!this.elements.sourceButtonsContainer.querySelector('.source-btn')) {
            const note = document.createElement('span');
            note.className = 'source-rail-note';
            note.setAttribute('role', 'status');
            note.textContent = hdrezka?.accessRequired && hdrezka.supportsMedia(this.selectedMovie, this.selectedMovie?.type)
                ? 'Для HDRezka откройте сайт и оставьте вкладку открытой.' : this.sourceProbeDone
                ? 'Фильм не найден в источниках'
                : 'Ищем фильм в источниках…';
            this.elements.sourceButtonsContainer.appendChild(note);
        }

        const hasSavedValue = savedValue && [...this.elements.sourceButtonsContainer.querySelectorAll('.source-btn')].some(button => button.dataset.value === savedValue);
        if (hasSavedValue) {
            this.updateActiveSourceButton(savedValue);
        }
        this.refreshSourceButtonStates();
        this.syncWatchEntry?.();
    }

    /**
     * Show the dub selector for the mounted provider player. Parsers publish
     * `__providerDubState` on the video container after rendering (AnimeGo);
     * the selector stays hidden for providers without a host-side dub choice.
     * @param {string|null} providerId - Provider that just mounted, or null to hide
     */
    refreshProviderDubSelector(providerId = null) {
        this.bindProviderDubStateListener();
        const doc = typeof document !== 'undefined' ? document : null;
        const control = doc?.getElementById?.('sourceDubControl');
        const select = doc?.getElementById?.('sourceDubSelect');
        if (!control || !select) return;

        const state = providerId ? this.elements?.videoContainer?.__providerDubState : null;
        const translations = state?.providerId === providerId ? state.translations || [] : [];
        if (state?.controlsLocation === 'settings' || translations.length < 2) {
            control.hidden = true;
            select.replaceChildren();
            return;
        }

        select.replaceChildren(...translations.map(translation => {
            const option = doc.createElement('option');
            option.value = translation.id;
            option.textContent = translation.name;
            option.selected = translation.id === state.activeTranslationId;
            return option;
        }));
        if (!select.dataset.dubBound) {
            select.dataset.dubBound = 'true';
            select.addEventListener('change', () => {
                void this.onProviderDubChange(select.value);
            });
        }
        control.hidden = false;
    }

    async retryHdrezkaSource() {
        const movie = this.selectedMovie;
        const parser = this.parserRegistry?.get('hdrezka');
        if (!movie || !parser) return;
        const request = this.hdrezkaRetryGeneration = (this.hdrezkaRetryGeneration || 0) + 1;
        const resumePlayback = this.activeSourceValue === 'parser:hdrezka';
        const sourceRequestId = this.sourceSwitchRequestId;
        parser.clearCache();
        const id = String(movie.kinopoiskId);
        let found = false;
        for (const title of [...new Set([movie.name, movie.alternativeName].filter(Boolean))]) {
            const result = await parser.cachedSearch(title, movie.year, { mediaType: movie.type, altName: movie.alternativeName || null });
            if (String(this.selectedMovie?.kinopoiskId) !== id || request !== this.hdrezkaRetryGeneration) return;
            if (result) {
                try { found = Boolean((await parser.cachedVideoSources(result))?.length); }
                catch { found = false; }
                break;
            }
            if (found || parser.accessRequired) break;
        }
        if (String(this.selectedMovie?.kinopoiskId) !== id || request !== this.hdrezkaRetryGeneration) return;
        this.sourceAvailability?.set('hdrezka', found ? 'found' : parser.accessRequired ? 'access-required' : 'missing');
        if (found || parser.accessRequired) this.unavailableProviderIds?.delete?.('hdrezka');
        this.populateSourceSelector();
        if (found && resumePlayback && this.activeSourceValue === 'parser:hdrezka' && this.sourceSwitchRequestId === sourceRequestId) {
            await this.changeVideoSource('parser:hdrezka', { manualRetry: true });
        }
    }

    refreshHdrezkaAccessActions() {
        if (!this.parserRegistry?.get('hdrezka')?.accessRequired) return false;
        this.sourceAvailability?.set('hdrezka', 'access-required');
        this.unavailableProviderIds?.delete?.('hdrezka');
        this.populateSourceSelector();
        return true;
    }

    /**
     * A parser can change its dub state without a source switch: when the
     * native stream fails at runtime and its iframe takes over, the toolbar
     * selector must appear and progress tracking must stop. Bound once.
     */
    bindProviderDubStateListener() {
        const container = this.elements?.videoContainer;
        if (!container?.addEventListener || container.dataset?.providerDubStateBound) return;
        if (container.dataset) container.dataset.providerDubStateBound = 'true';
        container.addEventListener('providerdubstatechange', event => {
            const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            if (!activeProvider || event?.detail?.providerId !== activeProvider) return;
            this.refreshProviderDubSelector(activeProvider);
            this.bindProviderVideoTracking?.(activeProvider);
        });
    }

    /**
     * Attach PlaybackController progress/completion/ended tracking to the
     * native video of an opt-in parser mount (AnimeGo's Kodik stream). Other
     * sources, and AnimeGo's iframe fallback, are detached.
     * @param {string|null} providerId - Provider that just mounted, or null
     * @returns {boolean}
     */
    bindProviderVideoTracking(providerId = null) {
        const controller = this.playbackController;
        if (typeof controller?.attachExternalVideo !== 'function') return false;
        const adapter = providerId ? controller.getAdapter?.(providerId) : null;
        const video = this.elements?.videoContainer?.querySelector?.('video[data-progress-owner="canonical"]');
        const eligible = adapter?.supportsInPlaceSelection?.() === true
            && adapter.getProgressConfidence?.() === 'RELIABLE'
            && Boolean(video);
        if (!eligible) {
            controller.detachExternalVideo?.();
            return false;
        }
        return controller.attachExternalVideo(video, { providerId, selection: controller.getSelection?.() });
    }

    async onProviderDubChange(translationId) {
        const state = this.elements?.videoContainer?.__providerDubState;
        const parser = state ? this.parserRegistry?.get?.(state.providerId) : null;
        if (!parser?.setPreferredTranslation || !translationId || translationId === state.activeTranslationId) return;
        parser.setPreferredTranslation(state.contextId, translationId, this.selectedMovie?.kinopoiskId);
        if (state.providerId === 'hdrezka' && parser.changeTranslation) {
            const video = this.elements.videoContainer.querySelector('video[data-progress-owner="canonical"]');
            const selection = this.playbackController?.getSelection?.();
            if (selection && Number.isFinite(video?.currentTime)) {
                this.playbackController.setSelection({ ...selection, initialTimestamp: video.currentTime });
            }
            await parser.changeTranslation(this.elements.videoContainer, translationId);
            // The parser publishes the completed state through the mounted
            // player's event. Do not refresh a different provider after await.
            return;
        }
        await this.changeVideoSource(`parser:${state.providerId}`);
    }

    /**
     * Canonical (Kinopoisk/TMDB) seasons with their episode counts. Providers
     * that number episodes across a whole title (AnimeGo) map seasons with it.
     * @returns {Array<{seasonNumber: number, episodeCount: number}>}
     */
    getCanonicalSeasonLayout(movie = this.selectedMovie) {
        const seasons = Array.isArray(movie?.seasons) ? movie.seasons : [];
        return seasons
            .filter(season => !season?.isSpecial)
            .map(season => ({
                seasonNumber: Number(season?.number ?? season?.seasonNumber),
                episodeCount: Number(
                    season?.episodeCount
                    ?? season?.episodesCount
                    ?? season?.episodes?.length
                    ?? 0
                ) || 0,
                // Lets providers that name later seasons by subtitle (AnimeGo:
                // "ДжоДжо: Гонка «Стальной шар»") find a season by its year.
                airYear: Number(String(season?.airDate || season?.air_date || '').slice(0, 4)) || null
            }))
            .filter(season => Number.isInteger(season.seasonNumber) && season.seasonNumber > 0);
    }

    /**
     * Episodes of a season as the active provider numbers them (AnimeGo).
     * Cached for the picker's synchronous filler marks.
     * @param {number} seasonNumber
     * @returns {Promise<Array<{episodeNumber: number, filler: boolean}>|null>}
     */
    async loadProviderSeasonEpisodes(seasonNumber) {
        const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
        const parser = activeProvider ? this.parserRegistry?.get?.(activeProvider) : null;
        const sources = activeProvider ? this.playerRegistry?.[activeProvider]?.sources : null;
        if (typeof parser?.getSeasonEpisodeList !== 'function' || !Array.isArray(sources) || sources.length === 0) {
            this.providerSeasonEpisodes = null;
            return null;
        }
        const season = Number(seasonNumber) || 1;
        let episodes = null;
        try {
            episodes = await parser.getSeasonEpisodeList(sources, season, {
                canonicalSeasons: this.getCanonicalSeasonLayout()
            });
        } catch (error) {
            console.warn('[MovieDetails] Provider season episodes unavailable:', error);
        }
        this.providerSeasonEpisodes = { providerId: activeProvider, seasonNumber: season, episodes: episodes || [] };
        return episodes;
    }

    /**
     * Filler episode numbers of the season last loaded for the picker.
     * @param {number} seasonNumber
     * @returns {Set<number>|null}
     */
    getProviderFillerEpisodes(seasonNumber) {
        const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
        const cached = this.providerSeasonEpisodes;
        if (!cached || cached.providerId !== activeProvider || cached.seasonNumber !== Number(seasonNumber)) return null;
        const fillers = new Set(cached.episodes.filter(episode => episode.filler).map(episode => Number(episode.episodeNumber)));
        return fillers.size > 0 ? fillers : null;
    }

    getSourceButtonProviderKey(value) {
        const sourceValue = String(value || '');
        if (sourceValue.startsWith('parser:')) return sourceValue.slice('parser:'.length);
        return null;
    }

    // Status is carried by text (title + hidden label) and dot shape, not only color.
    refreshSourceButtonStates() {
        const container = this.elements?.sourceButtonsContainer;
        if (!container?.querySelectorAll) return;
        const lifecycleState = this.elements.videoContainer?.dataset?.sourceState || '';
        const labels = {
            loading: window?.PlayerLocale?.t('source_loading', {}, 'загружается') || 'загружается',
            ready: window?.PlayerLocale?.t('source_ready', {}, 'воспроизводится') || 'воспроизводится',
            unavailable: window?.PlayerLocale?.t('source_unavailable_hint', {}, 'недоступен — нажмите, чтобы повторить') || 'недоступен — нажмите, чтобы повторить',
            discovered: window?.PlayerLocale?.t('source_discovered', {}, 'обнаружен — воспроизведение ещё не проверено') || 'обнаружен — воспроизведение ещё не проверено',
            pending: window?.PlayerLocale?.t('source_pending', {}, 'проверится при запуске') || 'проверится при запуске'
        };
        container.querySelectorAll('.source-btn').forEach(btn => {
            const providerKey = this.getSourceButtonProviderKey(btn.getAttribute('data-value'));
            let state = '';
            if (btn.classList.contains('active')) {
                if (lifecycleState === 'loading') state = 'loading';
                else if (lifecycleState === 'ready') state = 'ready';
                else if (lifecycleState === 'error' || lifecycleState === 'unavailable') state = 'unavailable';
            } else if (providerKey && this.unavailableProviderIds?.has(providerKey)) {
                state = 'unavailable';
            }
            if (!state && this.proPlayerEnabled) {
                if (providerKey && this.currentSources?.some(source => source.parserId === providerKey)) state = 'discovered';
            }

            if (state) btn.dataset.sourceState = state;
            else delete btn.dataset.sourceState;

            let stateLabel = btn.querySelector('.source-btn__state');
            if (state && !stateLabel) {
                stateLabel = document.createElement('span');
                stateLabel.className = 'source-btn__state';
                btn.appendChild(stateLabel);
            }
            if (stateLabel) stateLabel.textContent = state ? `, ${labels[state]}` : '';
            const name = btn.firstChild?.nodeType === 3 ? btn.firstChild.textContent.trim() : btn.textContent.trim();
            btn.title = state ? `${name}: ${labels[state]}` : name;
        });
    }

    updateActiveSourceButton(value) {
        if (!this.elements.sourceButtonsContainer) return false;
        this.activeSourceValue = value;
        const buttons = this.elements.sourceButtonsContainer.querySelectorAll('.source-btn');
        let found = false;
        buttons.forEach(btn => {
            if (btn.getAttribute('data-value') === value) {
                btn.classList.add('active');
                btn.setAttribute('aria-pressed', 'true');
                found = true;
            } else {
                btn.classList.remove('active');
                btn.setAttribute('aria-pressed', 'false');
            }
        });
        this.refreshSourceButtonStates();
        this.syncWatchEntry?.();
        return found || Boolean(this.proPlayerEnabled && value === 'mediaplayer:torrent' && this.mediaPlayerReady && this.isTorrentAvailable());
    }

    resetHlsRecoveryState() {
        this.hlsPlaybackState = '';
    }

    beginSourceSwitchRequest() {
        this.sourceLifecycleWatcher?.cancel?.();
        this.sourceLifecycleWatcher = null;
        this.sourceSwitchRequestId += 1;
        return this.sourceSwitchRequestId;
    }

    isSourceSwitchRequestCurrent(requestId, movieId = this.selectedMovie?.kinopoiskId) {
        return requestId === this.sourceSwitchRequestId
            && String(this.selectedMovie?.kinopoiskId) === String(movieId);
    }

    setPlayerSourceState(state, options = {}) {
        const lifecycle = window.PlayerSourceLifecycle;
        if (!lifecycle || !this.elements.videoContainer) return;
        this.observePlayerMetrics?.(state, { requestId: this.sourceSwitchRequestId,
            parserId: this.getSourceButtonProviderKey(this.activeSourceValue), reason: options.reason || state });
        if (this.proPlayerEnabled && !this.watchRoomController?.room && options.reason !== 'access-required' && ['error', 'unavailable'].includes(state)) {
            options = { ...options, onTryOther: () => this.tryOtherWatchSource() };
            // A source without this one episode still plays the title: the viewer picks
            // another episode or presses «Другой источник», never a silent switch.
            if (options.reason !== 'episode-unavailable') {
                const requestId = this.sourceSwitchRequestId;
                void this.handleWatchSourceFailure(this.activeSourceValue, requestId, options.reason || state);
                // The run has moved on by itself (the next source is loading) or has ended
                // in its summary: this source's own card would cover either.
                if (this.sourceSwitchRequestId !== requestId || this.watchRunSummaryRequestId === requestId) return;
            }
        }
        lifecycle.setState(this.elements.videoContainer, state, options);
    }

    invalidateSourceCache(movieId = this.selectedMovie?.kinopoiskId) {
        if (!movieId) return;
        localStorage.removeItem(`movie_sources_${movieId}`);
    }

    createSourceLifecycleOptions({ url, parserId = null, movieId, requestId }) {
        const isRequestCurrent = () => requestId === null
            || this.isSourceSwitchRequestCurrent(requestId, movieId);
        return {
            requestId,
            movieId,
            isRequestCurrent,
            onRetry: () => this.changeVideoSource(url, { manualRetry: true }),
            onResearch: () => this.forceResearchSources(url, parserId),
            onSourceExpired: parserId && typeof this.refreshExpiredWatchSource === 'function'
                ? ({ status, resource }) => this.refreshExpiredWatchSource({ parserId, movieId, requestId, status, resource }) : undefined,
            onTryOther: this.proPlayerEnabled && !this.watchRoomController?.room ? () => this.tryOtherWatchSource() : undefined,
            onLifecycleState: (state, detail) => {
                if (!isRequestCurrent()) return;
                this.syncWatchEntry?.();
                this.observePlayerMetrics?.(state, { requestId, parserId, reason: detail?.reason || state });
                if (state === 'error' || state === 'unavailable') {
                    this.invalidateSourceCache(movieId);
                    if (parserId === 'hdrezka' && this.refreshHdrezkaAccessActions()) return;
                    void this.handleWatchSourceFailure?.(url, requestId, detail?.reason || state);
                }
            }
        };
    }

    retryKinogoAfterContentError(failedUrl = null) {
        const movieId = String(this.selectedMovie?.kinopoiskId || '');
        const selection = this.playbackController?.getSelection?.() || {};
        const recoveryKey = [
            movieId,
            selection.seasonNumber ?? 'na',
            selection.episodeNumber ?? 'na'
        ].join(':');
        const recovery = this.kinogoContentRecovery;

        if (!recovery || !movieId) return false;
        if (recovery.key !== recoveryKey) {
            recovery.key = recoveryKey;
            recovery.attempts = 0;
            recovery.inFlight = null;
        }
        if (recovery.inFlight || recovery.attempts >= 1) return false;

        recovery.attempts += 1;
        console.warn('[KinogoSearchTrace] provider content 404; refreshing embed token', {
            movieId,
            seasonNumber: selection.seasonNumber ?? null,
            episodeNumber: selection.episodeNumber ?? null,
            failedUrl: failedUrl || null,
            attempt: recovery.attempts,
            maxAttempts: 1
        });

        recovery.inFlight = this.forceResearchSources('parser:kinogo', 'kinogo')
            .then(result => {
                console.info('[KinogoSearchTrace] fresh embed recovery finished', {
                    movieId,
                    seasonNumber: selection.seasonNumber ?? null,
                    episodeNumber: selection.episodeNumber ?? null,
                    success: Boolean(result)
                });
                return result;
            })
            .catch(error => {
                console.warn('[KinogoSearchTrace] fresh embed recovery failed', {
                    movieId,
                    message: error?.message || String(error)
                });
                return false;
            })
            .finally(() => {
                recovery.inFlight = null;
            });

        return true;
    }

    async forceResearchSources(failedUrl, parserId = null) {
        const movie = this.selectedMovie;
        if (!movie) return false;
        const movieId = String(movie.kinopoiskId);
        const requestId = this.beginSourceSwitchRequest();
        const isRequestCurrent = () => this.isSourceSwitchRequestCurrent(requestId, movieId);

        this.invalidateSourceCache(movieId);
        this.setPlayerSourceState('loading', { message: 'Повторный поиск источников…' });

        if (parserId) {
            const parser = this.parserRegistry.get(parserId);
            parser?.clearCache?.();
            const entry = this.playerRegistry[parserId];
            if (entry?.movieId === movieId) {
                entry.initialized = false;
                entry.ready = false;
                entry.dataOnly = false;
                entry.sources = [];
                entry.container.innerHTML = '';
            }
            return this.loadParserSource(parserId, requestId, { forceRefresh: true });
        }

        this.parserRegistry.getAll().forEach(parser => parser.clearCache?.());
        this.currentSources = [];
        await this.preloadSources(movie);
        if (!isRequestCurrent()) return false;

        this.populateSourceSelector();
        const replacement = this.currentSources.find(source => source.url !== failedUrl);
        if (replacement) return this.changeVideoSource(replacement.url);

        this.setPlayerSourceState('unavailable', {
            message: 'Новые доступные источники не найдены.',
            onRetry: () => this.forceResearchSources(failedUrl)
        });
        return false;
    }

    async changeVideoSource(url, { fromWatchRoom = false, providerSource = null, userInitiated = false, manualRetry = false } = {}) {
        // VidSrc is no longer a source: a choice of it saved earlier starts nothing.
        if (!url || url.startsWith('vidsrc:')) return false;
        const broadcastProviderId = url.startsWith('parser:') ? url.slice(7) : null;
        if (this.broadcastEpisode && !this.canUseBroadcastSource(broadcastProviderId)) return false;
        if (this.broadcastEpisode) {
            this.broadcastConfirmedSelection = null;
            this.broadcastNativeSelectionReady = this.playbackController?.getAdapter(broadcastProviderId)?.getSelectionMode?.() !== 'NATIVE_BRIDGE';
        }
        if (this.proPlayerEnabled && userInitiated && !fromWatchRoom && this.watchRoomController?.room
            && !['owner', 'controller'].includes(this.watchRoomController.role)) return false;
        if (url === MEDIA_PLAYER_TORRENT_SOURCE) {
            if (!this.mediaPlayerReady && !(await this.refreshMediaPlayerReadiness())) return false;
            return this.openTorrentPicker();
        }
        this.closeEpisodePicker();

        const movieId = String(this.selectedMovie?.kinopoiskId || '');
        const requestId = this.beginSourceSwitchRequest();
        if (this.torrentPlaybackSession || this.torrentPlaybackVideo) {
            await this.revokeTorrentPlaybackSession();
            if (!this.isSourceSwitchRequestCurrent(requestId, movieId)) return false;
        }
        this.manualRefreshRequestId = manualRetry ? requestId : null;
        this.sourceRefreshGeneration = (this.sourceRefreshGeneration || 0) + 1;
        if (this.proPlayerEnabled) {
            if (userInitiated || !this.watchSourceRun || this.watchSourceRun.movieId !== movieId) {
                this.watchSourceRun = window.WatchSourcePolicy.createRun(movieId, userInitiated);
            }
            if (fromWatchRoom) this.watchSourceRun.manual = true;
            this.watchSourceRun.requestId = requestId;
            this.watchSourceRun.attempted.add(url);
            if (userInitiated && this.getWatchInnerValues().includes(url)) await window.WatchSourcePolicy.save(movieId, url);
        }
        if (!this.isSourceSwitchRequestCurrent(requestId, movieId)) return false;

        this.updateActiveSourceButton(url);
        // The dub selector belongs to the mounted player; hide it until the
        // new source publishes its own choices.
        this.refreshProviderDubSelector?.(null);
        this.playbackController?.detachExternalVideo?.();

        let providerKey = url;
        if (url.startsWith('parser:')) {
            providerKey = url.replace('parser:', '');
        }
        this.playerMetricsDispose?.();
        // value/movieId: what becomes lastSource once this attempt really starts.
        this.playerMetricsAttempt = { requestId, providerId: providerKey, startAt: globalThis.performance?.now?.() ?? Date.now(), complete: false, attached: false,
            awaitPlayback: Boolean(this.isPlaybackConfirmable?.(providerKey)), value: url, movieId };

        this.unavailableProviderIds?.delete?.(providerKey);

        // Keep the canonical controller provider aligned with legacy/manual source
        // mounting. Without this, a previous provider (for example Ex-FS) remains
        // active in PlaybackController and the next episode selection is routed
        // back to that stale provider instead of the source the user selected.
        if (this.playbackController && url.startsWith('parser:')) {
            this.playbackController.setActiveProvider(providerKey);
        }

        const currentSel = this.playbackController?.getSelection();
        if (this.playbackController && currentSel) {
            this.playbackController.updateSelection({
                providerId: providerKey,
                source: (currentSel.source && ['SEASONS_TAB', 'NEXT_EPISODE_HERO', 'RESUME', 'PLAYER_NAVIGATION', 'AUTO_NEXT', 'PLAYER_PROVIDER_PICKER'].includes(currentSel.source))
                    ? currentSel.source
                    : 'PROVIDER_SWITCH'
            });
        }
        if (url.startsWith('parser:')) this.holdNativeProviderReports?.(providerKey, requestId);

        this.updateSourceGuidance(providerKey);
        this.updatePlayerHeaderTitle();
        // Render provider-capability navigation immediately; it must not wait
        // for the iframe's native player to finish loading.
        this.updatePlayerNavigationControls();

        // An automatic attempt is remembered only once it starts (rememberStartedWatchSource):
        // one that fails, or is left half-way, must not be the next «Смотреть».
        if (movieId && userInitiated) {
            await this.saveLastSource(movieId, url);
        }

        if (!this.isSourceSwitchRequestCurrent(requestId, movieId)) return false;
        
        // Check if this is a parser-based source (e.g. "parser:seasonvar")
        if (url.startsWith('parser:')) {
            const parserId = url.replace('parser:', '');
            const entry = this.playerRegistry[parserId];
            let sourceChanged;
            if (!providerSource && entry && entry.movieId === String(this.selectedMovie?.kinopoiskId) && entry.initialized) {
                sourceChanged = await this.mountPlayer(parserId, movieId, requestId);
            } else {
                sourceChanged = await this.loadParserSource(parserId, requestId, {
                    forceRefresh: Boolean(providerSource),
                    providerSource,
                });
            }
            if (sourceChanged && !fromWatchRoom) {
                this.watchRoomController?.publishHostProvider(parserId, this.getWatchRoomProviderSource());
            }
            if (this.isSourceSwitchRequestCurrent(requestId, movieId)) {
                this.refreshProviderDubSelector?.(sourceChanged ? parserId : null);
                this.bindProviderVideoTracking?.(sourceChanged ? parserId : null);
                this.observePlayerMetrics?.('loading', { requestId, parserId });
                if (sourceChanged) void this.syncNativeProviderEpisode?.(parserId, requestId, movieId);
            }
            return sourceChanged;
        }

        this.currentVideoUrl = url;
        this.isPlaying = false;
        
        // Detach any active parser player before replacing container contents
        this.unmountActivePlayer();
        
        this.renderDefaultPlayer(url, { requestId, movieId });
        return this.isSourceSwitchRequestCurrent(requestId, movieId);
    }

    /**
     * Load video source via a registered parser.
     * Generalized replacement for the old loadSeasonvarSource().
     * @param {string} parserId - ID of the parser to use
     */
    async loadParserSource(parserId, sourceRequestId = null, { forceRefresh = false, providerSource = null } = {}) {
        if (this.broadcastEpisode && !this.canUseBroadcastSource(parserId)) return false;
        if (this.broadcastEpisode) {
            this.broadcastConfirmedSelection = null;
            this.broadcastNativeSelectionReady = this.playbackController?.getAdapter(parserId)?.getSelectionMode?.() !== 'NATIVE_BRIDGE';
        }
        if (!this.selectedMovie) return false;

        this.unavailableProviderIds?.delete?.(parserId);

        const targetMovie = this.selectedMovie;
        const movieId = String(targetMovie.kinopoiskId);
        const loadStartedAt = performance.now();
        const isRequestCurrent = () => sourceRequestId === null
            || this.isSourceSwitchRequestCurrent(sourceRequestId, movieId);
        
        const parser = this.parserRegistry.get(parserId);
        if (!parser) {
            console.error(`[Player] Parser "${parserId}" was not found`, { available: this.parserRegistry.getIds() });
            this.renderPlayerPlaceholder(`Парсер "${parserId}" не найден`);
            return false;
        }

        const entry = this.playerRegistry[parserId];
        if (!entry || entry.movieId !== movieId) {
            console.warn(`[MovieDetails] Ignoring ${parser.name} load for stale movie ${movieId}`);
            return false;
        }

        console.log('[SeasonPickerTrace] loadParserSource started', {
            parserId,
            sourceRequestId,
            forceRefresh,
            canonicalSelection: this.playbackController?.getSelection(),
            existingSeason: entry.sourcesSeasonNumber,
            existingEpisodeCount: entry.sources?.length || 0
        });

        this.setPlayerSourceState('loading', { message: `Загрузка ${parser.name}…` });
        
        try {
            const name = targetMovie.name || targetMovie.alternativeName;
            const selection = this.playbackController?.getSelection();
            const requestedMediaType = targetMovie.type || (targetMovie.isSeries ? 'tv-series' : null);
            const requiresSeasonSpecificSearch = parserId === 'kinogo'
                && parser.isSeriesMediaType?.(requestedMediaType)
                && selection?.seasonNumber != null;

            const usesBaseRenderer = parser.renderPlayer === BaseParserService.prototype.renderPlayer;
            const reusableSources = usesBaseRenderer && !forceRefresh && !requiresSeasonSpecificSearch
                ? (this.currentSources || []).filter(source => {
                    if (source.parserId !== parserId || !source.url) return false;
                    return true;
                })
                : [];
            const reusedDiscoveredSources = reusableSources.length > 0;
            let searchResult = null;
            let sources = reusableSources;

            console.info('[Player] Source load started', {
                parserId,
                movieId,
                requestId: sourceRequestId,
                reusedDiscoveredSources,
                requiresSeasonSpecificSearch,
                requestedSeason: selection?.seasonNumber ?? null
            });

            if (providerSource && parserId === 'rutube') {
                searchResult = parser.getRoomSearchResult?.(providerSource) || null;
            } else if (!reusedDiscoveredSources) {
                // Use enhanced search if available (e.g. SeasonvarParser.searchBestMatch)
                if (parser.searchBestMatch) {
                    searchResult = await parser.searchBestMatch(name, targetMovie.alternativeName, targetMovie.year, {
                        mediaType: requestedMediaType
                    });
                } else {
                    const searchTraceLabel = parserId === 'kinogo' ? '[KinogoSearchTrace]' : '[PlayerSearchTrace]';
                    console.log(`${searchTraceLabel} MovieDetails search dispatch`, {
                        parserId,
                        title: name,
                        year: targetMovie.year || null,
                        requestedMediaType,
                        requestedSeason: selection?.seasonNumber ?? null,
                        isSeries: Boolean(targetMovie.isSeries),
                        cacheKeyIncludesMediaType: true
                    });
                    // The original title is a fallback for providers that list
                    // a title only under it; it never replaces a primary match.
                    const searchTitles = [...new Set(
                        [name, targetMovie.alternativeName]
                            .map(value => (typeof value === 'string' ? value.trim() : ''))
                            .filter(Boolean)
                    )];
                    for (const searchTitle of searchTitles) {
                        // Same options as background discovery, so both share
                        // one cache entry for the title.
                        searchResult = await parser.cachedSearch(searchTitle, targetMovie.year, {
                            mediaType: requestedMediaType,
                            kinopoiskId: targetMovie.kinopoiskId,
                            seasonNumber: selection?.seasonNumber ?? null,
                            altName: targetMovie.alternativeName || null
                        });
                        if (searchResult || parserId === 'hdrezka' && parser.accessRequired) break;
                    }
                }

                if (searchResult && typeof parser.isSearchResultCompatible === 'function'
                    && !parser.isSearchResultCompatible(searchResult, targetMovie.type)) {
                    console.warn('[MovieDetails] Ignoring incompatible parser result', {
                        parserId,
                        mediaType: targetMovie.type,
                        result: searchResult
                    });
                    searchResult = null;
                }

                if (String(this.selectedMovie?.kinopoiskId) !== movieId || this.playerRegistry[parserId] !== entry || !isRequestCurrent()) return false;

                if (!searchResult) {
                    if (parserId === 'hdrezka' && this.refreshHdrezkaAccessActions()) {
                        this.setPlayerSourceState('error', {
                            reason: 'access-required',
                            message: 'Для HDRezka откройте сайт и оставьте вкладку открытой, затем повторите поиск.',
                            onRetry: () => this.retryHdrezkaSource()
                        });
                        return false;
                    }
                    this.setPlayerSourceState('unavailable', {
                        message: `Ничего не найдено на ${parser.name}.`,
                        onRetry: () => this.changeVideoSource(`parser:${parserId}`),
                        onResearch: () => this.forceResearchSources(`parser:${parserId}`, parserId)
                    });
                    return false;
                }
            }

            // Part 2 & Part 5: Fetch seasons first (if supported) and resolve target season URL
            let seriesInfo = null;
            let seasons = [];

            if (parser.getSeasons && searchResult?.url) {
                try {
                    seasons = await parser.getSeasons(searchResult.url);
                } catch (e) {
                    console.warn('[MovieDetails] Failed to load seasons:', e);
                }
            }

            let effectiveSeasonUrl = searchResult?.url;

            if (selection?.seasonNumber != null && seasons && seasons.length > 0) {
                const targetSeason = seasons.find(s => Number(s.season_number) === Number(selection.seasonNumber));
                if (targetSeason && targetSeason.url) {
                    effectiveSeasonUrl = targetSeason.url;
                    console.log(`[MovieDetails] Resolved target Season ${selection.seasonNumber} URL: ${effectiveSeasonUrl}`);
                } else {
                    console.warn(`[MovieDetails] Requested Season ${selection.seasonNumber} not found in provider seasons list (${seasons.length} seasons). Preserving canonical selection.`);
                }
            }

            if (parser.getSeriesInfo && effectiveSeasonUrl) {
                try {
                    seriesInfo = await parser.getSeriesInfo(effectiveSeasonUrl);
                } catch (e) {
                    console.warn('[MovieDetails] Failed to load series info:', e);
                }
            }

            if (!reusedDiscoveredSources) {
                if (effectiveSeasonUrl) {
                    const forceFreshSeasonSource = parserId === 'kinogo'
                        && parser.isSeriesMediaType?.(requestedMediaType)
                        && selection?.seasonNumber != null;
                    if (forceFreshSeasonSource) {
                        console.info(`[KinogoSearchTrace] source cache policy ${JSON.stringify({
                            requestedSeason: Number(selection.seasonNumber),
                            effectiveSeasonUrl,
                            forceRefresh: true
                        })}`);
                    }
                    sources = await parser.cachedVideoSources(
                        searchResult?.videoId ? searchResult : { url: effectiveSeasonUrl },
                        { forceRefresh: forceFreshSeasonSource }
                    );
                }
            }

            if (String(this.selectedMovie?.kinopoiskId) !== movieId || this.playerRegistry[parserId] !== entry || !isRequestCurrent()) return false;

            if (!sources || sources.length === 0) {
                this.setPlayerSourceState('unavailable', {
                    message: `Источники не найдены на ${parser.name}.`,
                    onRetry: () => this.changeVideoSource(`parser:${parserId}`),
                    onResearch: () => this.forceResearchSources(`parser:${parserId}`, parserId)
                });
                return false;
            }

            sources = this.orderParserSourcesForNativeBridge(parserId, sources, selection);

            // FIX: Save sources to state so PLAYER_READY can use them
            
            // CRITICAL FIX: Separate episodes from provider sources
            // DO NOT overwrite currentSources with episodes!
            this.currentEpisodes = sources;

            // Part 7, 8, 9: Episode resolution
            let resolvedEpisodeUrl = null;
            let resolvedEpisodeNumber = null;
            if (selection?.episodeNumber != null && sources && sources.length > 0) {
                const targetEpNum = Number(selection.episodeNumber);
                const extractEp = (s) => (parser.extractEpisodeNumber
                    ? parser.extractEpisodeNumber(s)
                    : (typeof SeasonvarParser !== 'undefined' && SeasonvarParser.extractEpisodeNumber
                        ? SeasonvarParser.extractEpisodeNumber(s)
                        : null));
                let targetSource = sources.find(s => extractEp(s) === targetEpNum);
                if (!targetSource) {
                    const idx = targetEpNum - 1;
                    if (idx >= 0 && idx < sources.length) {
                        targetSource = sources[idx];
                    }
                }
                if (targetSource) {
                    resolvedEpisodeUrl = targetSource.url;
                    resolvedEpisodeNumber = targetEpNum;
                }
            }

            console.log('[SeasonPickerTrace] Seasonvar resolution', {
                parserId,
                requestedSeason: selection?.seasonNumber,
                requestedEpisode: selection?.episodeNumber,
                effectiveSeasonUrl,
                loadedEpisodeCount: sources?.length || 0,
                resolvedEpisodeNumber,
                resolvedEpisodeUrl,
                firstEpisodeUrl: sources?.[0]?.url || null
            });
            if (parserId === 'kinogo') {
                console.info(`[KinogoSearchTrace] source resolution ${JSON.stringify({
                    requestedSeason: selection?.seasonNumber ?? null,
                    requestedEpisode: selection?.episodeNumber ?? null,
                    effectiveSeasonUrl,
                    loadedSourceCount: sources?.length || 0,
                    resolvedEpisodeNumber,
                    resolvedEpisodeUrl,
                    firstSourceUrl: sources?.[0]?.url || null
                })}`);
            }

            // Delegate rendering to the parser
            const renderOptions = {
                broadcastSelection: Boolean(this.broadcastEpisode),
                translations: seriesInfo?.translations || null,
                canonicalSeasons: this.getCanonicalSeasonLayout?.() || [],
                seasons: seasons || [],
                movieId,
                season: selection?.seasonNumber ?? null,
                episode: selection?.episodeNumber ?? null,
                resolvedSeasonNumber: selection?.seasonNumber ?? null,
                resolvedEpisodeNumber: resolvedEpisodeNumber,
                resolvedSeasonUrl: effectiveSeasonUrl,
                resolvedEpisodeUrl: resolvedEpisodeUrl,
                resolvedTimestamp: this.broadcastEpisode ? 0 : (selection?.initialTimestamp || 0),
                currentSourcesUrl: effectiveSeasonUrl,
                onPlayerReady: () => {
                     this.populateSourceSelector();
                },
                ...this.createSourceLifecycleOptions({
                    url: `parser:${parserId}`,
                    parserId,
                    movieId,
                    requestId: sourceRequestId
                })
            };

            if (String(this.selectedMovie?.kinopoiskId) !== movieId || this.playerRegistry[parserId] !== entry || !isRequestCurrent()) return false;

            if (parser.getPlayerType() === 'custom' || parser.renderPlayer !== BaseParserService.prototype.renderPlayer) {
                // Parser has custom rendering (like Seasonvar with episode selector)
                if (parserId === 'hdrezka') renderOptions.onProviderDubChange = id => this.onProviderDubChange(id);
                const rendered = await parser.renderPlayer(this.elements.videoContainer, sources, renderOptions);
                if (rendered === false) { this.populateSourceSelector(); return false; }
            } else {
                // Default source-aware rendering (iframe/video is selected from source.type)
                await parser.renderPlayer(this.elements.videoContainer, sources, renderOptions);
            }

            if (this.elements.videoContainer?.__seasonvarPlaybackState) {
                this.currentSeasonvarPlaybackState = this.elements.videoContainer.__seasonvarPlaybackState;
                this.updatePlayerNavigationControls();
            }

            if (!isRequestCurrent()) return false;

            // Cache the player for reuse
            const video = this.elements.videoContainer.querySelector('video');
            const videoState = video ? {
                currentTime: video.currentTime,
                paused: video.paused
            } : null;

            if (entry && entry.movieId === movieId) {
                entry.initialized = true;
                entry.ready = !!video && video.readyState >= 2;
                entry.video = video;
                entry.sources = sources;
                entry.renderOptions = renderOptions;
                entry.sourcesSeasonUrl = effectiveSeasonUrl;
                entry.sourcesSeasonNumber = selection?.seasonNumber != null ? Number(selection.seasonNumber) : (renderOptions.resolvedSeasonNumber || 1);
                entry.videoState = videoState;
                entry.timestamp = Date.now();
                entry.dataOnly = true;
                this.activePlayerId = parserId;
                window._playerMounted = true;
            }

            const preferredType = parser.getPlayerType();
            const mountedSource = sources.find(source => parser.getSourcePlayerType?.(source) === preferredType)
                || sources[0];
            console.info('[Player] Source ready', {
                parserId,
                movieId,
                playerType: parser.getSourcePlayerType?.(mountedSource) || preferredType,
                reusedDiscoveredSources,
                iframeCount: this.elements.videoContainer?.querySelectorAll?.('iframe')?.length || 0,
                iframeSources: Array.from(this.elements.videoContainer?.querySelectorAll?.('iframe') || [])
                    .map(iframe => iframe.src || iframe.getAttribute?.('src') || null),
                durationMs: Math.round(performance.now() - loadStartedAt)
            });
            return true;

        } catch (e) {
            console.error(`[MovieDetails] ${parser.name} load error:`, e);
            if (isRequestCurrent()) {
                const accessRequired = parserId === 'hdrezka' && this.refreshHdrezkaAccessActions();
                if (parserId === 'hdrezka' && !accessRequired) this.populateSourceSelector();
                if (!accessRequired) this.unavailableProviderIds?.add?.(parserId);
                this.invalidateSourceCache(movieId);
                this.setPlayerSourceState('error', {
                    reason: accessRequired ? 'access-required' : 'provider-unavailable',
                    message: accessRequired ? 'Для HDRezka откройте сайт и оставьте вкладку открытой, затем повторите поиск.' : `Ошибка загрузки ${parser.name}: ${e.message}`,
                    onRetry: () => accessRequired ? this.retryHdrezkaSource() : this.changeVideoSource(`parser:${parserId}`),
                    onResearch: () => this.forceResearchSources(`parser:${parserId}`, parserId)
                });
                this.updatePlayerNavigationControls();
            }
            return false;
        }
    }

    /** @deprecated Use loadParserSource('seasonvar') instead */
    async loadSeasonvarSource() {
        return this.loadParserSource('seasonvar');
    }

    /** @param {string} url What the frame loads; the source list knows the source by the same address. */
    renderDefaultPlayer(url, { requestId = null, movieId = this.selectedMovie?.kinopoiskId } = {}) {
        if (!this.getPlayerSurface().mountFrame(url, {
            allow: 'autoplay; fullscreen', sandbox: MovieDetailsPlayerSurface.getProviderSandbox(url)
        })) return;
        const iframe = this.elements.videoContainer.querySelector('iframe');
        if (iframe) {
            iframe.dataset.playerSourceActive = 'true';
            if (requestId !== null) iframe.dataset.playerRequestId = String(requestId);
        }
        const lifecycle = window.PlayerSourceLifecycle;
        if (!iframe || !lifecycle) return;
        const lifecycleOptions = this.createSourceLifecycleOptions({ url, movieId, requestId });
        this.sourceLifecycleWatcher = lifecycle.watchIframe(iframe, {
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
        // A site that cannot be reached at all still fires «load», with Chrome's own
        // error page in the frame, so the watcher above calls it ready and the viewer
        // gets a blank player (a provider whose domain does not open).
        void this.verifyFrameSiteReachable(url, lifecycleOptions);
    }

    /**
     * One request to the frame's site. A network failure there (refused, blocked, a
     * broken TLS handshake) means the source cannot open in this browser, whatever the
     * frame's load event said. A slow answer proves nothing and is left to the frame.
     */
    async verifyFrameSiteReachable(url, lifecycleOptions = {}) {
        let origin;
        try { origin = new URL(url).origin; } catch { return true; }
        if (!/^https?:\/\//.test(origin) || typeof fetch !== 'function') return true;
        try {
            await fetch(`${origin}/`, {
                mode: 'no-cors', cache: 'no-store', credentials: 'omit',
                signal: AbortSignal.timeout(FRAME_SITE_CHECK_MS)
            });
            return true;
        } catch (error) {
            if (error?.name !== 'TypeError' || lifecycleOptions.isRequestCurrent?.() === false) return true;
            const container = this.elements?.videoContainer;
            const frame = container?.querySelector?.('iframe[data-player-source-active="true"]');
            if (!frame || (lifecycleOptions.requestId != null
                && frame.dataset?.playerRequestId !== String(lifecycleOptions.requestId))) return true;
            console.warn('[MovieDetails] The source site does not open:', origin);
            this.sourceLifecycleWatcher?.cancel?.();
            this.sourceLifecycleWatcher = null;
            const fallback = 'Сайт источника не открывается в этом браузере.';
            window.PlayerSourceLifecycle?.setState(container, 'unavailable', {
                message: window.PlayerLocale?.t?.('source_unreachable', {}, fallback) || fallback,
                onRetry: lifecycleOptions.onRetry,
                onResearch: lifecycleOptions.onResearch,
                onTryOther: lifecycleOptions.onTryOther
            });
            lifecycleOptions.onLifecycleState?.('unavailable', { reason: 'provider-unreachable' });
            return false;
        }
    }

    async getLastSource(movieId) {
        if (!movieId) return null;
        try {
            const key = `lastSource_${movieId}`;
            const result = await chrome.storage.local.get([key]);
            const saved = result[key];
            if (saved && saved.sourceKey) {
                return saved.sourceKey;
            }
            const oldValue = localStorage.getItem(`last_source_${movieId}`);
            if (oldValue) {
                await this.saveLastSource(movieId, oldValue);
                return oldValue;
            }
            return null;
        } catch (e) {
            console.warn('[getLastSource] Error:', e);
            return null;
        }
    }

    async saveLastSource(movieId, sourceKey) {
        if (!movieId || !sourceKey) return;
        try {
            const key = `lastSource_${movieId}`;
            const data = {
                sourceKey: sourceKey,
                savedAt: Date.now()
            };
            await chrome.storage.local.set({ [key]: data });
            localStorage.removeItem(`last_source_${movieId}`);
        } catch (e) {
            console.warn('[saveLastSource] Error:', e);
            try {
                localStorage.setItem(`last_source_${movieId}`, sourceKey);
            } catch { /* Ignore */ }
        }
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

    // Button State Methods
    async updateButtonStates(existingBookmark = undefined) {
        if (!this.currentUser) return;
        const favoriteService = firebaseManager.getFavoriteService();
        
        const buttons = document.querySelectorAll('[data-action="toggle-favorite"], [data-action="toggle-watching"], [data-action="toggle-watched"], [data-action="toggle-watchlist"]');
        let bookmark = existingBookmark;
        if (bookmark === undefined) {
            try {
                bookmark = await favoriteService.getBookmark(this.currentUser.uid, Number(this.selectedMovie?.kinopoiskId));
            } catch (error) {
                console.warn('[MovieDetails] Failed to load bookmark state:', error);
                return;
            }
        }
        for (const button of buttons) {
            const movieId = button.getAttribute('data-movie-id');
            if (!movieId) continue;
            
            try {
                const action = button.getAttribute('data-action');
                
                if (action === 'toggle-favorite') {
                    const isFavorite = bookmark?.status === 'favorite';
                    Utils.toggleActionButton(button, isFavorite, {
                        active: i18n.get('movie_card.remove_favorite'),
                        inactive: i18n.get('movie_card.add_favorite')
                    }, {
                        active: '<svg data-icon="HEART_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/></svg>',
                        inactive: '<svg data-icon="HEART" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 5.6L10 16.6L15.8 10.8C17.13 9.25 17.04 6.94 15.6 5.5C14.16 4.06 11.85 3.97 10.3 5.3L10 5.6Z"/></svg>'
                    });
                } else if (action === 'toggle-watching') {
                    const isWatching = bookmark?.status === 'watching';
                    Utils.toggleActionButton(button, isWatching, {
                        active: i18n.get('movie_card.remove_watching'),
                        inactive: i18n.get('movie_card.add_watching')
                    }, {
                        active: '<svg data-icon="EYE_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10ZM10 7.6A2.4 2.4 0 1 0 10 12.4A2.4 2.4 0 1 0 10 7.6Z"/></svg>',
                        inactive: '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>'
                    });
                } else if (action === 'toggle-watched') {
                    const isWatched = bookmark?.status === 'watched';
                    Utils.toggleActionButton(button, isWatched, {
                        active: i18n.get('movie_card.remove_watched'),
                        inactive: i18n.get('movie_card.add_watched')
                    }, {
                        active: '<svg data-icon="WATCHED_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6 2H14A4 4 0 0 1 18 6V14A4 4 0 0 1 14 18H6A4 4 0 0 1 2 14V6A4 4 0 0 1 6 2ZM5.2 10.2L6.6 8.8L9 11.2L12.6 6.9L14.1 8.3L9 14.1Z"/></svg>',
                        inactive: '<svg data-icon="WATCHED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6.6 10.2L9 12.6L13.4 7.6"/></svg>'
                    });
                } else if (action === 'toggle-watchlist') {
                    const isInWatchlist = bookmark?.status === 'plan_to_watch';
                    Utils.toggleActionButton(button, isInWatchlist, {
                        active: i18n.get('movie_card.remove_watchlist'),
                        inactive: i18n.get('movie_card.add_watchlist')
                    }, {
                        active: '<svg data-icon="BOOKMARK_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/></svg>',
                        inactive: '<svg data-icon="BOOKMARK" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3L10 13.6L15 17L15 5C15 3.9 14.1 3 13 3L10 3Z"/></svg>'
                    });
                }
            } catch (e) { console.error('Error updating button:', e); }
        }
    }

    updateRandomPoolAction(buttonElement, isInPool) {
        if (!buttonElement) return;

        const icon = buttonElement.querySelector('.mc-menu-item-icon');
        const label = buttonElement.querySelector('.mc-menu-item-text');
        buttonElement.classList.toggle('active', isInPool);
        buttonElement.setAttribute('aria-pressed', String(isInPool));
        if (label) {
            label.textContent = i18n.get(isInPool ? 'movie_card.random_pool_added' : 'movie_card.add_random_pool');
        }
        if (icon) {
            icon.innerHTML = isInPool
                ? '<svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg>'
                : '<svg data-icon="DICE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7 5.4A1.6 1.6 0 1 0 7 8.6A1.6 1.6 0 1 0 7 5.4ZM10 8.4A1.6 1.6 0 1 0 10 11.6A1.6 1.6 0 1 0 10 8.4ZM13 11.4A1.6 1.6 0 1 0 13 14.6A1.6 1.6 0 1 0 13 11.4Z"/></svg>';
        }
    }

    async syncRandomPoolAction(movie = this.selectedMovie) {
        const actionButton = this.elements.movieDetailsContainer?.querySelector('[data-action="add-to-random-pool"]');
        if (!actionButton || !movie || typeof RandomPoolService === 'undefined') return;
        const pageContext = this.capturePageContext(movie);

        try {
            const pool = await RandomPoolService.getPool();
            if (!this.isPageContextCurrent(pageContext)) return;
            this.updateRandomPoolAction(actionButton, RandomPoolService.isInPool(pool, movie));
        } catch (error) {
            console.warn('[MovieDetails] Failed to read Random pool state:', error);
        }
    }

    async handleAddToRandomPool(movieId, buttonElement) {
        const movie = this.selectedMovie;
        if (!movie || String(movie.kinopoiskId) !== String(movieId) || typeof RandomPoolService === 'undefined') return;

        buttonElement.disabled = true;
        buttonElement.setAttribute('aria-busy', 'true');
        try {
            const result = await RandomPoolService.addMovie(movie);
            this.updateRandomPoolAction(buttonElement, true);
            this.closeOpenMenus();
            Utils.showToast(
                i18n.get(result.added ? 'movie_card.add_random_pool' : 'movie_card.random_pool_added'),
                'success'
            );
        } catch (error) {
            console.error('[MovieDetails] Failed to add movie to Random pool:', error);
            Utils.showToast(i18n.get('movie_card.random_pool_error'), 'error');
        } finally {
            buttonElement.disabled = false;
            buttonElement.removeAttribute('aria-busy');
        }
    }

    async toggleFavorite(ratingId, currentStatus, buttonElement, movieId) {
        if (!this.currentUser) { if (typeof Utils !== 'undefined') Utils.showToast(i18n.get('navbar.sign_in'), 'warning'); return; }
        try {
            const favoriteService = firebaseManager.getFavoriteService();
            const movie = this.selectedMovie;
            if (!movie) return;

            if (currentStatus) {
                await favoriteService.removeFromFavorites(this.currentUser.uid, movieId);
            } else {
                await favoriteService.addToFavorites(this.currentUser.uid, { ...movie, movieId }, 'favorite');
            }
            
            const newStatus = !currentStatus;
            Utils.toggleActionButton(buttonElement, newStatus, {
                active: i18n.get('movie_card.remove_favorite'),
                inactive: i18n.get('movie_card.add_favorite')
            }, {
                active: '<svg data-icon="HEART_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/></svg>',
                inactive: '<svg data-icon="HEART" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 5.6L10 16.6L15.8 10.8C17.13 9.25 17.04 6.94 15.6 5.5C14.16 4.06 11.85 3.97 10.3 5.3L10 5.6Z"/></svg>'
            });
            
            if (typeof Utils !== 'undefined') Utils.showToast(newStatus ? i18n.get('movie_card.add_favorite') : i18n.get('movie_card.remove_favorite'), 'success', 3000, { actionLabel: i18n.get('confirm_dialog.undo'), onAction: () => this.toggleFavorite(ratingId, newStatus, buttonElement, movieId) });
        } catch (error) { console.error('Error toggling favorite:', error); }
    }

    captureFavoriteToggleContext(movieId) {
        const userId = this.currentUser?.uid;
        const movie = this.selectedMovie;
        const selectedId = Number(movie?.kinopoiskId || movie?.movieId || movie?.id);
        const requestedId = Number(movieId);
        if (!userId || !Number.isSafeInteger(selectedId) || selectedId <= 0
            || selectedId !== requestedId) return null;
        return { userId, movieId: selectedId, movie };
    }

    isFavoriteToggleContextCurrent(context) {
        if (!context || this.currentUser?.uid !== context.userId) return false;
        const selectedId = Number(this.selectedMovie?.kinopoiskId
            || this.selectedMovie?.movieId || this.selectedMovie?.id);
        return selectedId === context.movieId;
    }

    async handleWatchingToggle(movieId, buttonElement) {
        const context = this.captureFavoriteToggleContext(movieId);
        if (!context) return;
        try {
            const favoriteService = firebaseManager.getFavoriteService();
            const bookmark = await favoriteService.getBookmark(context.userId, context.movieId);
            if (!this.isFavoriteToggleContextCurrent(context)) return;
            const isWatching = bookmark?.status === 'watching';
            
            if (isWatching) {
                await favoriteService.removeFromFavorites(context.userId, context.movieId);
            } else {
                await favoriteService.addToFavorites(context.userId, { ...context.movie, movieId: context.movieId }, 'watching');
            }
            
            const newState = !isWatching;
            Utils.toggleActionButton(buttonElement, newState, {
                active: i18n.get('movie_card.remove_watching'),
                inactive: i18n.get('movie_card.add_watching')
            }, {
                active: '<svg data-icon="EYE_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10ZM10 7.6A2.4 2.4 0 1 0 10 12.4A2.4 2.4 0 1 0 10 7.6Z"/></svg>',
                inactive: '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>'
            });
            if (typeof Utils !== 'undefined') Utils.showToast(newState ? i18n.get('movie_card.add_watching') : i18n.get('movie_card.remove_watching'), 'success');
        } catch (error) { console.error('Error toggling watching:', error); }
    }

    async handleWatchedToggle(movieId, buttonElement) {
        const context = this.captureFavoriteToggleContext(movieId);
        if (!context) return;
        try {
            const favoriteService = firebaseManager.getFavoriteService();
            const bookmark = await favoriteService.getBookmark(context.userId, context.movieId);
            if (!this.isFavoriteToggleContextCurrent(context)) return;
            const isWatched = bookmark?.status === 'watched';
            
            if (isWatched) {
                await favoriteService.removeFromFavorites(context.userId, context.movieId);
            } else {
                await favoriteService.addToFavorites(context.userId, { ...context.movie, movieId: context.movieId }, 'watched');
            }
            
            const newState = !isWatched;
            Utils.toggleActionButton(buttonElement, newState, {
                active: i18n.get('movie_card.remove_watched'),
                inactive: i18n.get('movie_card.add_watched')
            }, {
                active: '<svg data-icon="WATCHED_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6 2H14A4 4 0 0 1 18 6V14A4 4 0 0 1 14 18H6A4 4 0 0 1 2 14V6A4 4 0 0 1 6 2ZM5.2 10.2L6.6 8.8L9 11.2L12.6 6.9L14.1 8.3L9 14.1Z"/></svg>',
                inactive: '<svg data-icon="WATCHED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6.6 10.2L9 12.6L13.4 7.6"/></svg>'
            });
            if (typeof Utils !== 'undefined') Utils.showToast(newState ? i18n.get('movie_card.add_watched') : i18n.get('movie_card.remove_watched'), 'success');
        } catch (error) { console.error('Error toggling watched:', error); }
    }

    async handleWatchlistToggle(movieId, buttonElement) {
        const context = this.captureFavoriteToggleContext(movieId);
        if (!context) return;
        try {
            const favoriteService = firebaseManager.getFavoriteService();
            const bookmark = await favoriteService.getBookmark(context.userId, context.movieId);
            if (!this.isFavoriteToggleContextCurrent(context)) return;
            const isInWatchlist = bookmark?.status === 'plan_to_watch';
            
            if (isInWatchlist) {
                await favoriteService.removeFromFavorites(context.userId, context.movieId);
            } else {
                await favoriteService.addToFavorites(context.userId, { ...context.movie, movieId: context.movieId }, 'plan_to_watch');
            }
            
            const newState = !isInWatchlist;
            Utils.toggleActionButton(buttonElement, newState, {
                active: i18n.get('movie_card.remove_watchlist'),
                inactive: i18n.get('movie_card.add_watchlist')
            }, {
                active: '<svg data-icon="BOOKMARK_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/></svg>',
                inactive: '<svg data-icon="BOOKMARK" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3L10 13.6L15 17L15 5C15 3.9 14.1 3 13 3L10 3Z"/></svg>'
            });
            if (typeof Utils !== 'undefined') Utils.showToast(newState ? i18n.get('movie_card.add_watchlist') : i18n.get('movie_card.remove_watchlist'), 'success');
        } catch (error) { console.error('Error toggling watchlist:', error); }
    }

    async handleToggleCollection(movieId, collectionId, buttonElement) {
        if (!this.collectionService) return;
        try {
            await this.collectionService.toggleMovieInCollection(collectionId, parseInt(movieId));
            
            const col = this.availableCollections.find(c => c.id === collectionId);
            if (col) {
                const idx = col.movieIds.indexOf(parseInt(movieId));
                if (idx > -1) col.movieIds.splice(idx, 1);
                else col.movieIds.push(parseInt(movieId));
            }
            
            let checkSpan = Array.from(buttonElement.children).find(c => c.classList?.contains('mc-collection-check') || c.textContent.includes('✓') || c.querySelector('svg'));
            if (checkSpan) checkSpan.remove();
            else {
                const newCheck = document.createElement('span');
                newCheck.className = 'mc-collection-check';
                newCheck.innerHTML = '<svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg>';
                newCheck.style.cssText = 'margin-left: auto; font-weight: bold; color: var(--accent-color, #4CAF50);';
                buttonElement.appendChild(newCheck);
            }
            
            if (typeof Utils !== 'undefined') Utils.showToast(i18n.get('settings.saved'), 'success');
        } catch (error) { console.error('Error toggling collection:', error); }
    }

    async handleForceRefreshMovie(movieId) {
        const numId = Number(movieId);
        if (!numId || isNaN(numId)) return;
        try {
            this.page?.showLoader?.();
            await this.clearMovieCacheForMovie(numId);

            // Also clear collection cache if collection exists
            const collectionId = this.selectedMovie?.collection?.tmdbId;
            if (collectionId && typeof chrome !== 'undefined' && chrome.storage?.local) {
                try {
                    await new Promise(resolve => chrome.storage.local.remove([`tmdb_collection_cache_v2_${collectionId}`], resolve));
                } catch (e) {
                    console.debug('[MovieDetails] Could not remove collection cache:', e);
                }
            }

            await this.loadMovieById(numId, true, false, { forceRefresh: true });
            if (typeof Utils !== 'undefined' && Utils.showToast) {
                Utils.showToast(i18n.get('movie_details.data_refreshed') || 'Данные фильма обновлены', 'success');
            }
        } catch (error) {
            console.error('[MovieDetails] Failed to force refresh movie:', error);
            if (typeof Utils !== 'undefined' && Utils.showToast) {
                Utils.showToast(i18n.get('movie_details.error_loading_movie') || 'Ошибка обновления данных', 'error');
            }
        } finally {
            this.page?.hideLoader?.();
        }
    }

    // updateButtonState removed in favor of Utils.toggleActionButton

    escapeHtml(text) {
        if (text === null || text === undefined || text === false || text === '') return '';
        // Quotes are escaped too: the result is interpolated into attribute values.
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    setupImageErrorHandlers() {
        document.addEventListener('error', (event) => {
            if (event.target.tagName === 'IMG' && event.target.hasAttribute('data-fallback')) {
                const img = event.target;
                const type = img.getAttribute('data-fallback');
                
                if (type === 'sequel-poster') {
                    // Prevent infinite retries
                    if (this.failedSequelImages.has(img)) {
                        // If already failed logic, show placeholder
                        this.showSequelPlaceholder(img);
                        return;
                    }
                    
                    this.failedSequelImages.add(img);
                    this.handleSequelPosterError(img);
                    
                } else if (type === 'detail' || type === 'poster') {
                    img.style.display = 'none';
                    const placeholder = img.nextElementSibling;
                    if (placeholder?.classList.contains('movie-poster-placeholder')) placeholder.style.display = 'flex';
                } else if (type === 'backdrop') {
                    // A cold start often hits a transient image error: retry once
                    // before hiding the poster-colored background.
                    if (!img.dataset.backdropRetried && /^https?:/.test(img.src)) {
                        img.dataset.backdropRetried = 'true';
                        const retryUrl = new URL(img.src);
                        retryUrl.searchParams.set('mr_retry', '1');
                        setTimeout(() => { if (img.isConnected) img.src = retryUrl.toString(); }, 1500);
                        return;
                    }
                    const backdropContainer = img.closest('.movie-detail-hero-backdrop');
                    if (backdropContainer) {
                        backdropContainer.style.display = 'none';
                    }
                } else if (type === 'company-logo') {
                    img.style.display = 'none';
                } else if (type === 'title-logo') {
                    const logoContainer = img.closest('.movie-detail-logo-container');
                    if (logoContainer) {
                        logoContainer.remove();
                    } else {
                        img.style.display = 'none';
                    }
                } else if (type === 'youtube-thumb') {
                    const key = img.getAttribute('data-key');
                    if (key && !this.failedYoutubeThumbs.has(key)) {
                        this.failedYoutubeThumbs.add(key);
                        img.src = `https://i.ytimg.com/vi/${key}/mqdefault.jpg`;
                        return; // Allow new URL to attempt loading before removing attribute
                    } else {
                        img.src = this.selectedMovie?.backdropUrl || this.selectedMovie?.posterUrl || '/src/shared/assets/icons/app/icon48.png';
                    }
                } else if (type === 'avatar') {
                    img.src = '/src/shared/assets/icons/app/icon48.png';
                } else if (type === 'frame') {
                    img.closest('.movie-frame')?.style && (img.closest('.movie-frame').style.display = 'none');
                }
                
                // For other types, we remove attribute to stop handling, 
                // but for sequel-poster we might need it if we're retrying with a new URL
                if (type !== 'sequel-poster' && type !== 'youtube-thumb') {
                    img.removeAttribute('data-fallback');
                }
            }
        }, true);
        
        document.addEventListener('click', (e) => {
            const youtubeCommentLink = e.target.closest('.user-rating-comment a.chat-link--youtube');
            if (youtubeCommentLink) {
                e.preventDefault();
                e.stopPropagation();

                const key = youtubeCommentLink.getAttribute('data-youtube-id');
                const start = Number.parseInt(youtubeCommentLink.getAttribute('data-youtube-start') || '0', 10) || 0;
                if (key) {
                    this.openVideoModal({
                        provider: 'YouTube',
                        key,
                        start,
                        name: 'Загрузка названия…'
                    }, youtubeCommentLink);
                    this.loadYouTubeCommentTitle(youtubeCommentLink.getAttribute('href') || '', key);
                }
                return;
            }

            const videoCard = e.target.closest('.movie-video-card');
            if (videoCard) {
                const key = videoCard.getAttribute('data-video-key');
                const name = videoCard.getAttribute('data-video-name');
                if (key) {
                    this.openVideoModal({ provider: 'YouTube', key, name });
                }
                return;
            }

            const trailerBlock = e.target.closest('.trailer-block');
            if (trailerBlock) {
                const key = trailerBlock.getAttribute('data-video-key');
                const videoUrl = trailerBlock.getAttribute('data-video-url');
                const provider = trailerBlock.getAttribute('data-video-provider');
                const name = trailerBlock.getAttribute('data-video-name');
                this.openVideoModal({ key, videoUrl, provider, name });
                return;
            }

            const spoilerBtn = e.target.closest('.btn-reveal-spoiler');
            if (spoilerBtn) {
                const item = spoilerBtn.closest('.fact-item--spoiler');
                if (item) {
                    item.classList.add('revealed');
                    spoilerBtn.style.display = 'none';
                }
                return;
            }

            const showFactsBtn = e.target.closest('.btn-show-all-facts');
            if (showFactsBtn) {
                showFactsBtn.style.display = 'none';
                const hiddenContainer = showFactsBtn.previousElementSibling;
                if (hiddenContainer && hiddenContainer.classList.contains('facts-list-hidden')) {
                    hiddenContainer.style.display = 'flex';
                }
                return;
            }
        });
    }

    /**
     * Opens the clicked movie frame in the shared ImageLightbox gallery.
     * @param {string} frameUrl - URL of the clicked frame (used only for safety check)
     * @param {number} frameIndex - Index in displayFrames to start from
     */
    showFrameModal(frameUrl, frameIndex) {
        const movie = this.selectedMovie;
        if (!movie) return;

        const frames = movie.displayFrames || movie.frames || [];
        if (frames.length === 0) return;

        const urls = frames.map(f =>
            typeof f === 'string' ? f : (f.url || f.previewUrl || '')
        ).filter(Boolean);

        if (urls.length === 0) return;

        if (window.ImageLightbox) {
            window.ImageLightbox.show(urls, Math.max(0, frameIndex));
        }
    }

    bindMovieFrameInteractions() {
        const container = this.elements.movieDetailsContainer;
        if (!container || typeof container.querySelectorAll !== 'function') return;

        container.querySelectorAll('.movie-frame').forEach((frame) => {
            if (frame.dataset.frameInteractionBound === 'true') return;

            frame.dataset.frameInteractionBound = 'true';
            frame.setAttribute('role', 'button');
            frame.setAttribute('tabindex', '0');
            frame.setAttribute('aria-label', 'Открыть кадр фильма');

            const openFrame = () => {
                const url = frame.getAttribute('data-frame-url');
                const index = Number.parseInt(frame.getAttribute('data-frame-index') || '0', 10);
                if (url) this.showFrameModal(url, Number.isFinite(index) ? index : 0);
            };

            frame.addEventListener('click', (event) => {
                event.preventDefault();
                openFrame();
            });
            frame.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openFrame();
                }
            });
        });
    }

    showSequelPlaceholder(img) {
        img.style.display = 'none';
        const container = img.parentElement;
        if (container) {
            container.style.backgroundColor = '#2a2a2a';
            container.style.display = 'flex';
            container.style.alignItems = 'center';
            container.style.justifyContent = 'center';
            container.innerHTML = '<div style="color: #64748b;"><svg data-icon="FILM" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg></div>';
        }
    }

    async loadTrailerFallback(movieId, isSeries = false, pageContext = this.capturePageContext()) {
        if (!this.trailerService || !movieId) return;
        
        try {
            console.log('[MovieDetails] Trailer source: SCRAPER (invoking fallback)');
            const trailerRequest = this.perf?.requestStart('TRAILER_FALLBACK', { purpose: 'trailer-fallback' });
            const trailer = await this.trailerService.getTrailer(movieId, isSeries);
            this.perf?.requestEnd(trailerRequest);
            if (!this.isPageContextCurrent(pageContext)) return;
            if (trailer && (trailer.videoUrl || trailer.key)) {
                console.log('[MovieDetails] Trailer source: SCRAPER');
                this.renderTrailerBlock(trailer, 'SCRAPER');
            } else {
                console.log('[MovieDetails] Trailer source: NONE');
            }
        } catch (error) {
            console.warn('[MovieDetails] Scraper trailer fallback failed (continuing gracefully):', error);
            console.log('[MovieDetails] Trailer source: NONE');
        }
    }

    renderTrailerBlock(trailer, source = 'TMDB_STRUCTURED') {
        if (!trailer) return;
        const actionContainer = this.elements.movieDetailsContainer?.querySelector('.movie-actions-container');
        if (!actionContainer) return;
        
        // Check if already exists
        if (this.elements.movieDetailsContainer?.querySelector('.trailer-block-container')) return;

        const container = document.createElement('div');
        container.className = 'trailer-block-container';
        
        // Resolve poster: trailer poster, high-res YouTube thumb, or movie poster
        let posterUrl = trailer.posterUrl;
        if (!posterUrl && trailer.key) {
            posterUrl = `https://i.ytimg.com/vi/${encodeURIComponent(trailer.key)}/hqdefault.jpg`;
        }
        if (!posterUrl) {
            posterUrl = this.selectedMovie?.posterUrl || '/src/shared/assets/icons/app/icon48.png';
        }

        const title = trailer.name || trailer.title || 'Трейлер';
        const duration = trailer.duration || '';
        const keyAttr = trailer.key ? `data-fallback="youtube-thumb" data-key="${encodeURIComponent(trailer.key)}"` : '';
        const videoKeyAttr = trailer.key ? `data-video-key="${this.escapeHtml(trailer.key)}"` : '';
        const videoUrlAttr = trailer.videoUrl ? `data-video-url="${this.escapeHtml(trailer.videoUrl)}"` : '';
        const providerAttr = trailer.provider ? `data-video-provider="${this.escapeHtml(trailer.provider)}"` : '';

        container.innerHTML = `
            <div class="trailer-block" role="button" tabindex="0" data-source="${this.escapeHtml(source)}" ${videoKeyAttr} ${videoUrlAttr} ${providerAttr} data-video-name="${this.escapeHtml(title)}">
                <div class="trailer-poster-wrapper">
                    <img src="${this.escapeHtml(posterUrl)}" alt="${this.escapeHtml(title)}" class="trailer-poster" loading="lazy" decoding="async" ${keyAttr}>
                    <div class="trailer-play-icon" aria-hidden="true">
                        <svg data-icon="PLAY" aria-hidden="true" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                    </div>
                    ${duration ? `<span class="trailer-duration">${this.escapeHtml(duration)}</span>` : ''}
                </div>
                <div class="trailer-info">
                    <span class="trailer-title">${this.escapeHtml(title)}</span>
                </div>
            </div>
        `;
        
        // Insert AFTER the action container (Rate/Watch buttons)
        actionContainer.parentNode.insertBefore(container, actionContainer.nextSibling);
        const snapshot = this.getRenderEnrichmentSnapshot();
        if (snapshot) snapshot.trailer = { trailer, source };
    }

    openVideoModal(video, trigger = document.activeElement) {
        if (!video) return;
        this.youtubeTitleRequestToken = null;
        const modal = this.elements.trailerModal;
        const container = this.elements.trailerContainer;
        const titleEl = this.elements.trailerTitle;
        
        if (!modal || !container) {
            console.error('[MovieDetails] Trailer modal elements missing');
            return;
        }
        
        const title = video.name || video.title || 'Видео';
        if (titleEl) titleEl.textContent = title;
        
        let embedUrl = '';
        const isYouTube = (video.provider || '').toLowerCase() === 'youtube' || Boolean(video.key);
        const parsedYouTubeUrl = video.videoUrl
            && typeof Utils !== 'undefined'
            && typeof Utils.extractYouTubeVideoInfo === 'function'
            ? Utils.extractYouTubeVideoInfo(video.videoUrl)
            : null;
        
        if ((isYouTube && video.key) || parsedYouTubeUrl) {
            const key = video.key || parsedYouTubeUrl.id;
            const start = Number.isSafeInteger(video.start) && video.start > 0
                ? video.start
                : (parsedYouTubeUrl?.startSeconds || 0);
            // Our movie player over YouTube, not YouTube's own chrome.
            embedUrl = typeof PlayerConfig !== 'undefined' && PlayerConfig.buildYouTubePlayerUrl
                ? PlayerConfig.buildYouTubePlayerUrl(key, { start })
                : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1${start > 0 ? `&start=${start}` : ''}&rel=0`;
        } else if (video.videoUrl) {
            // If videoUrl is a YouTube URL, extract key for safe embed
            const ytMatch = video.videoUrl.match(/(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]+)/i);
            if (ytMatch && ytMatch[1]) {
                embedUrl = typeof PlayerConfig !== 'undefined' && PlayerConfig.buildYouTubePlayerUrl
                    ? PlayerConfig.buildYouTubePlayerUrl(ytMatch[1])
                    : `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytMatch[1])}?autoplay=1&rel=0`;
            } else {
                embedUrl = video.videoUrl;
            }
        }
        
        if (!embedUrl) {
            console.error('[MovieDetails] No video URL or key available for playback:', video);
            if (typeof Utils !== 'undefined') Utils.showToast('Ссылка на видео не найдена', 'error');
            return;
        }
        
        if (!this.renderFrameInto(container, embedUrl, {
            allow: 'autoplay; encrypted-media; picture-in-picture',
            title: title || 'Video player'
        })) {
            console.error('[MovieDetails] Rejected trailer URL with an unsupported scheme');
            if (typeof Utils !== 'undefined') Utils.showToast('Ссылка на видео не найдена', 'error');
            return;
        }
        
        this.openAccessibleDialog(modal, trigger);
    }

    /**
     * Resolve a YouTube title for a comment link without delaying video playback.
     * @param {string} videoUrl - Original YouTube URL from the comment
     * @param {string} videoId - Validated YouTube video ID
     * @returns {Promise<void>}
     */
    async loadYouTubeCommentTitle(videoUrl, videoId) {
        if (!videoUrl || !videoId) return;

        const requestToken = Symbol('youtube-title-request');
        this.youtubeTitleRequestToken = requestToken;
        this.youtubeTitleCache ||= new Map();

        const titleEl = this.elements?.trailerTitle;
        const fallbackTitle = () => {
            if (this.youtubeTitleRequestToken !== requestToken || !titleEl) return;
            titleEl.textContent = 'Видео';
            titleEl.removeAttribute?.('title');
            titleEl.setAttribute?.('aria-busy', 'false');
        };
        const renderTitle = (fullTitle) => {
            if (this.youtubeTitleRequestToken !== requestToken || !titleEl) return;

            const maxTitleLength = 96;
            const displayTitle = fullTitle.length > maxTitleLength
                ? `${fullTitle.slice(0, maxTitleLength - 1).trimEnd()}…`
                : fullTitle;

            titleEl.textContent = displayTitle;
            titleEl.setAttribute?.('aria-busy', 'false');
            if (displayTitle !== fullTitle) {
                titleEl.setAttribute?.('title', fullTitle);
            } else {
                titleEl.removeAttribute?.('title');
            }
        };

        titleEl?.setAttribute?.('aria-busy', 'true');

        const cachedTitle = this.youtubeTitleCache.get(videoId);
        if (cachedTitle) {
            renderTitle(cachedTitle);
            return;
        }

        try {
            const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
            const response = await fetch(endpoint);
            if (!response || !response.ok) {
                fallbackTitle();
                return;
            }

            const payload = await response.json();
            const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
            if (!title) {
                fallbackTitle();
                return;
            }

            if (this.youtubeTitleCache.size >= 100) {
                this.youtubeTitleCache.delete(this.youtubeTitleCache.keys().next().value);
            }
            this.youtubeTitleCache.set(videoId, title);
            renderTitle(title);
        } catch {
            // The video remains playable with the generic fallback title.
            fallbackTitle();
        }
    }

    closeTrailerModal() {
        this.youtubeTitleRequestToken = null;
        if (this.elements.trailerModal) {
            this.closeAccessibleDialog(this.elements.trailerModal);
        }
        if (this.elements.trailerContainer) {
            if (typeof this.elements.trailerContainer.querySelector === 'function') {
                const iframe = this.elements.trailerContainer.querySelector('iframe');
                if (iframe && iframe.contentWindow) {
                    try {
                        this.postToPlayerFrame(iframe, { action: 'DESTROY' });
                    } catch {
                        // Ignore cross-origin destroy error on unmount
                    }
                }
            }
            this.elements.trailerContainer.innerHTML = ''; // Stop playback
        }
    }

    async handleSequelPosterError(img) {
        if (!this.selectedMovie || !this.selectedMovie.kinopoiskId) {
            this.showSequelPlaceholder(img);
            return;
        }

        const sequelId = img.getAttribute('data-sequel-id');
        // console.log(`[MovieDetails] Sequel poster failed for ID ${sequelId}, attempting fallback scrape...`);

        try {
            // Fetch sequels from current movie page
            const sequels = await this.sequelsService.getSequels(this.selectedMovie.kinopoiskId);
            
            if (!sequels || sequels.length === 0) {
                console.warn('[MovieDetails] No sequels found in fallback scrape');
                this.showSequelPlaceholder(img);
                return;
            }

            // Find matching sequel
            // Try precise ID match
            let match = sequels.find(s => s.id == sequelId);
            
            // Try fuzzy match if ID mismatch (unlikely but possible with weird API data)
            if (!match) {
                const title = img.alt;
                const year = img.getAttribute('data-year');
                match = sequels.find(s => s.title === title || (year && s.year == year));
            }

            if (match && match.posterUrl) {
                console.log(`[MovieDetails] Found fallback poster for ${sequelId}: ${match.posterUrl}`);
                img.src = match.posterUrl;
                // Don't remove data-fallback immediately, let the new src load. 
                // If the new src fails, the error handler will catch it again, 
                // see that it's in failedSequelImages, and show placeholder.
            } else {
                console.warn(`[MovieDetails] Could not match sequel ${sequelId} in scraped data`);
                this.showSequelPlaceholder(img);
            }

        } catch (error) {
            console.error('[MovieDetails] Error in sequel fallback:', error);
            this.showSequelPlaceholder(img);
        }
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
     * What the hero's main button starts, from the stored progress: «Смотреть», or
     * «Продолжить · S2E3» for a series (the episode in progress, or the one after a
     * finished episode), or «Продолжить с 1:12:30» for a film. `restart` offers the
     * quieter «С начала» beside it when there is a position worth leaving
     * (MovieDetailsManager.HERO_RESUME_MIN_S); a series restarts that episode.
     */
    getHeroWatchState(movie = this.selectedMovie, progress = this.currentProgressRecord) {
        const watch = { kind: 'watch', label: i18n.get('movie_details.watch_movie'), restart: false, timestamp: 0 };
        if (!movie || !progress) return watch;
        const minimum = MovieDetailsManager.HERO_RESUME_MIN_S;
        const isSeries = typeof isSeriesMedia === 'function'
            ? isSeriesMedia(movie)
            : Boolean(movie.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type));
        if (isSeries) {
            const action = this.getContinueWatchingAction(movie, progress);
            if (!action) return watch;
            return {
                kind: action.kind === 'resume' ? 'resume-episode' : 'next-episode',
                label: `${i18n.get('movie_details.continue_action')} · S${action.seasonNumber}E${action.episodeNumber}`,
                restart: action.kind === 'resume' && action.timestamp >= minimum,
                seasonNumber: action.seasonNumber,
                episodeNumber: action.episodeNumber,
                episodeTitle: action.episodeTitle || null,
                timestamp: action.kind === 'resume' ? action.timestamp : 0
            };
        }
        if (progress.completed || progress.season != null || progress.episode != null) return watch;
        const timestamp = Math.floor(Number(progress.timestamp) || 0);
        const duration = Number(progress.duration) || 0;
        // Near the end is finished: the next «Смотреть» starts over.
        if (timestamp < minimum || (duration > 0 && timestamp >= duration - minimum)) return watch;
        return {
            kind: 'resume-film',
            label: i18n.get('movie_details.continue_from').replace('{time}', this.formatResumeTime(timestamp)),
            restart: true,
            timestamp
        };
    }

    /** The hero's main watch button and, with a position to leave, «С начала» under it. */
    renderHeroWatchButtons(movie) {
        const state = this.getHeroWatchState(movie);
        const title = movie?.nameRu || movie?.name || '';
        const mainAria = state.kind === 'resume-film'
            ? i18n.get('movie_details.continue_from_aria').replace('{title}', title).replace('{time}', this.formatResumeTime(state.timestamp))
            : state.kind === 'watch' ? '' : i18n.get('movie_details.continue_episode_aria').replace('{episode}', `S${state.seasonNumber}E${state.episodeNumber}`);
        const restartLabel = state.kind === 'resume-episode'
            ? i18n.get('movie_details.episode_from_start')
            : i18n.get('movie_details.watch_from_start');
        return `<button class="btn btn-primary btn-lg watch-movie-btn" data-movie-id="${movie?.kinopoiskId ?? ''}" data-watch-kind="${state.kind}"${mainAria ? ` aria-label="${this.escapeHtml(mainAria)}"` : ''}>
                                <span class="btn-icon"><svg data-icon="PLAY" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg></span>
                                <span class="watch-movie-label">${this.escapeHtml(state.label)}</span>
                            </button>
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
        const [nextMain, nextRestart] = template.querySelectorAll('button');
        const label = main.querySelector('.watch-movie-label');
        if (label) label.textContent = nextMain.querySelector('.watch-movie-label').textContent;
        main.dataset.watchKind = nextMain.dataset.watchKind;
        if (nextMain.hasAttribute('aria-label')) main.setAttribute('aria-label', nextMain.getAttribute('aria-label'));
        else main.removeAttribute('aria-label');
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
     * Render compact Hero Next Episode block for TV series.
     * @param {Object} movie 
     * @returns {string}
     */
    renderHeroNextEpisode(movie) {
        if (!movie) return '';
        // Resuming is the main watch button's job (renderHeroWatchButtons): this card
        // only announces an upcoming episode.
        const continueRow = '';
        const continueOnly = '';
        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        if (!isSeries) return '';

        const statusStr = String(movie.status || '').trim().toLowerCase();
        const isEndedOrCanceled = statusStr === 'ended' || statusStr === 'canceled' || statusStr === 'cancelled' || statusStr === 'completed';

        // Contradiction safety: if status says ended/canceled and nextEpisode exists, prefer safe omission
        if (isEndedOrCanceled) {
            if (movie.nextEpisode) {
                console.warn(`[MovieDetails] Next episode contradiction for ended/canceled series ${movie.kinopoiskId}: omitting Hero next-episode block`);
            }
            return continueOnly;
        }

        if (!movie.nextEpisode || typeof movie.nextEpisode !== 'object') {
            return continueOnly;
        }

        const seasonNum = movie.nextEpisode.seasonNumber;
        const episodeNum = movie.nextEpisode.episodeNumber;
        if (seasonNum == null || episodeNum == null) return continueOnly;

        const airDateStr = movie.nextEpisode.airDate ? this.formatDate(movie.nextEpisode.airDate) : '';
        const title = movie.nextEpisode.name ? String(movie.nextEpisode.name).trim() : '';
        const runtime = movie.nextEpisode.runtime ? i18n.get('movie_details.episode_runtime').replace('{minutes}', movie.nextEpisode.runtime) : '';
        const isPlayable = this.isEpisodePlayableByDate(movie.nextEpisode);

        return `
            <div class="hero-next-episode-card" id="heroNextEpisode">
                <div class="hero-next-episode-header">
                    <span class="hero-next-episode-badge">${this.escapeHtml(i18n.get('movie_details.next_episode'))}</span>
                    ${airDateStr ? `<span class="hero-next-episode-date">${this.escapeHtml(airDateStr)}</span>` : ''}
                </div>
                <div class="hero-next-episode-content">
                    <span class="hero-next-episode-code">S${seasonNum}E${episodeNum}</span>
                    ${title ? `<span class="hero-next-episode-title">${this.escapeHtml(title)}</span>` : ''}
                    ${runtime ? `<span class="hero-next-episode-runtime">· ${this.escapeHtml(runtime)}</span>` : ''}
                    ${isPlayable ? `
                        <button type="button" 
                                class="hero-next-episode__play-btn" 
                                data-action="play-next-episode" 
                                aria-label="${this.escapeHtml(i18n.get('movie_details.watch_episode_aria').replace('{episode}', `S${seasonNum}E${episodeNum}`))}${title ? ` — ${this.escapeHtml(title)}` : ''}">
                            <span class="play-icon" aria-hidden="true">▶</span> ${this.escapeHtml(i18n.get('movie_details.watch_action'))}
                        </button>
                    ` : ''}
                </div>
                ${continueRow}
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
     * Stale-While-Revalidate background revalidation for dynamic series metadata.
     * Uses in-flight Promise deduplication and does not block page rendering.
     * @param {Object} movie 
     * @returns {Promise<Object|null>}
     */
    revalidateDynamicData(movie) {
        if (!movie || !movie.kinopoiskId) return Promise.resolve(null);
        const movieId = String(movie.kinopoiskId);

        if (this.dynamicRefreshRequests.has(movieId)) {
            return this.dynamicRefreshRequests.get(movieId);
        }

        const refreshPromise = (async () => {
            try {
                const fbMgr = (typeof firebaseManager !== 'undefined' && firebaseManager) ? firebaseManager : (typeof window !== 'undefined' && window.firebaseManager ? window.firebaseManager : null);
                const mediaAggregator = (fbMgr && typeof fbMgr.getMediaAggregatorService === 'function')
                    ? fbMgr.getMediaAggregatorService()
                    : (typeof MediaAggregatorService !== 'undefined' ? new MediaAggregatorService({
                        kinopoiskService: fbMgr?.getKinopoiskService?.(),
                        tmdbService: fbMgr?.getTMDBService?.(),
                        idMappingService: fbMgr?.getIdMappingService?.(),
                        movieCacheService: fbMgr?.getMovieCacheService?.()
                    }) : null);

                if (!mediaAggregator) return null;

                const freshMovie = await mediaAggregator.getMovieDetails(movie.kinopoiskId, {
                    title: movie.name || movie.alternativeName || '',
                    year: movie.year || '',
                    forceRefresh: true
                });

                if (freshMovie && String(this.selectedMovie?.kinopoiskId) === movieId) {
                    this.selectedMovie = freshMovie;
                    this.patchDynamicSeriesUI(freshMovie);
                }
                return freshMovie;
            } catch (err) {
                console.warn('[MovieDetails] Dynamic SWR revalidation failed (continuing gracefully):', err);
                // If background refresh fails and cached next episode is strictly stale, remove stale hero block
                if (this.isNextEpisodeStale(movie)) {
                    const heroNextEpEl = document.getElementById('heroNextEpisode');
                    if (heroNextEpEl) {
                        heroNextEpEl.remove();
                    }
                }
                return null;
            } finally {
                this.dynamicRefreshRequests.delete(movieId);
            }
        })();

        this.dynamicRefreshRequests.set(movieId, refreshPromise);
        return refreshPromise;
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
        const isSeries = Boolean(freshMovie.isSeries || (freshMovie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(freshMovie.type)));
        if (isSeries) this.resolveAndRenderSeasons(freshMovie);
    }

    patchHeroEpisodeCard(movie = this.selectedMovie) {
        this.patchHeroWatchButtons(movie);
        // 1. Patch Hero next episode block
        const currentHeroEl = document.getElementById('heroNextEpisode');
        const newHeroHTML = this.renderHeroNextEpisode(movie);
        const temp = document.createElement('div');
        temp.innerHTML = newHeroHTML.trim();
        const next = temp.firstElementChild;
        const timestamp = next?.querySelector('[data-action="continue-watch-progress"]')?.dataset.timestamp;
        const currentButton = currentHeroEl?.querySelector('[data-action="continue-watch-progress"]');
        if (currentButton && timestamp != null) currentButton.dataset.timestamp = timestamp;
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
            const infoContainer = document.querySelector('.movie-detail-info-container');
            if (infoContainer) {
                const shortDesc = infoContainer.querySelector('.movie-detail-short-description');
                const tabs = infoContainer.querySelector('.movie-tabs');
                const target = shortDesc || tabs;
                const temp = document.createElement('div');
                temp.innerHTML = newHeroHTML.trim();
                const newEl = temp.firstElementChild || temp;
                if (target && typeof target.before === 'function') {
                    target.before(newEl);
                } else if (typeof infoContainer.appendChild === 'function') {
                    infoContainer.appendChild(newEl);
                }
            }
        }
        if (focusedAction) document.getElementById('heroNextEpisode')?.querySelector(`[data-action="${focusedAction}"]`)?.focus({ preventScroll: true });
    }

    async resolveAndRenderSeasons(movie) {
        if (!movie) return;
        this.bindProgressUpdates(movie);
        const pageContext = this.capturePageContext(movie);
        void this.loadPublicEpisodeStats(movie, pageContext);

        const tabBtn = document.querySelector('.tab-btn[data-tab="seasons"]');
        const tabPane = document.getElementById('tab-seasons');
        // Structured seasons win over a scraper fallback still running from a
        // first render of the partial movie (see loadSeasonsFallback).
        const snapshot = this.getRenderEnrichmentSnapshot(movie.kinopoiskId);
        const hasStructuredSeasons = (Array.isArray(movie.seasons) && movie.seasons.length > 0)
            || (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0);
        if (snapshot && hasStructuredSeasons) snapshot.seasonsStructured = true;

        // Tier 1: TMDB structured seasons
        if (Array.isArray(movie.seasons) && movie.seasons.length > 0) {
            console.log('[MovieDetails] Seasons source: TMDB_STRUCTURED');
            if (tabBtn) tabBtn.style.display = 'inline-block';
            if (tabPane) {
                tabPane.innerHTML = this.renderSeasonsTab(movie.seasons, movie.nextEpisode, movie.lastEpisode, movie.tmdbId, this.currentProgressRecord, this.currentWatchTarget, this.currentEpisodeHistory);
                void this.loadSelectedSeason();
            }
            await this._hydrateSeasonsProgressAndHistory(movie, movie.seasons, pageContext);
            return;
        }

        // Tier 2: KP structured seasonsInfo
        if (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0) {
            console.log('[MovieDetails] Seasons source: KP_STRUCTURED');
            const seasons = movie.seasonsInfo.map(s => ({
                number: s.number,
                name: `Сезон ${s.number}`,
                episodeCount: Number(s.episodesCount) || 0,
                airDate: null,
                overview: null,
                posterUrl: null,
                isSpecial: s.number === 0,
                source: 'kp'
            }));
            if (tabBtn) tabBtn.style.display = 'inline-block';
            if (tabPane) {
                tabPane.innerHTML = this.renderSeasonsTab(seasons, movie.nextEpisode, movie.lastEpisode, movie.tmdbId, this.currentProgressRecord, this.currentWatchTarget, this.currentEpisodeHistory);
                void this.loadSelectedSeason();
            }
            await this._hydrateSeasonsProgressAndHistory(movie, seasons, pageContext);
            return;
        }

        // Tier 3: Scraper Fallback
        console.log('[MovieDetails] Seasons source: SCRAPER (invoking fallback)');
        this.loadSeasonsFallback(movie.kinopoiskId, pageContext);
    }

    async _hydrateSeasonsProgressAndHistory(movie, seasons, pageContext = this.capturePageContext(movie)) {
        if (!movie || !movie.kinopoiskId) return;
        try {
            const [progRes, histRes] = await Promise.all([
                this.progressService ? this.progressService.getProgress(movie.kinopoiskId) : Promise.resolve(null),
                this.episodeHistoryService ? this.episodeHistoryService.getHistory(movie.kinopoiskId) : Promise.resolve({})
            ]);
            if (!this.isPageContextCurrent(pageContext)) return;
            let progress = progRes;
            let history = histRes || {};

            // Lazy migration: Seed single exact completed record if present in progress
            if (progress && progress.completed && this.episodeHistoryService) {
                await this.episodeHistoryService.seedFromProgress(movie.kinopoiskId, progress);
                history = await this.episodeHistoryService.getHistory(movie.kinopoiskId);
                if (!this.isPageContextCurrent(pageContext)) return;
            }

            this.currentProgressRecord = progress;
            this.currentEpisodeHistory = history;
            this.currentWatchTarget = this.resolveWatchTarget(movie, progress);
            this.patchHeroEpisodeCard(movie);

            const tabPane = document.getElementById('tab-seasons');
            if (tabPane && seasons) {
                if (this.seasonsBrowserTouched && tabPane.querySelector('.season-browser-tabs')) {
                    this.updateSeasonsBrowserState();
                    return;
                }
                tabPane.innerHTML = this.renderSeasonsTab(seasons, movie.nextEpisode, movie.lastEpisode, movie.tmdbId, progress, this.currentWatchTarget, history);
                void this.loadSelectedSeason();
            }
        } catch (e) {
            console.warn('[MovieDetails] Failed to hydrate seasons progress/history:', e);
        }
    }

    async loadSeasonsFallback(movieId, pageContext = this.capturePageContext()) {
        try {
            // Resume does not depend on the scraper finding a seasons list.
            if (this.selectedMovie) {
                this.bindProgressUpdates(this.selectedMovie);
                await this._hydrateSeasonsProgressAndHistory(this.selectedMovie, null, pageContext);
                if (!this.isPageContextCurrent(pageContext)) return;
            }
            const seasonsRequest = this.perf?.requestStart('SEASONS_FALLBACK', { purpose: 'seasons-fallback' });
            const seasons = await this.seasonsService.getSeasons(movieId);
            this.perf?.requestEnd(seasonsRequest);
            if (!this.isPageContextCurrent(pageContext)) return;
            // The complete movie already rendered structured seasons: a late
            // scraper answer (often empty on a cold start) must not hide the tab.
            if (this.getRenderEnrichmentSnapshot(movieId)?.seasonsStructured) return;
            const tabBtn = document.querySelector('.tab-btn[data-tab="seasons"]');
            const tabPane = document.getElementById('tab-seasons');

            if (seasons && seasons.length > 0) {
                let progress = null;
                let history = {};
                if (movieId) {
                    try {
                        const [progRes, histRes] = await Promise.all([
                            this.progressService ? this.progressService.getProgress(movieId) : Promise.resolve(null),
                            this.episodeHistoryService ? this.episodeHistoryService.getHistory(movieId) : Promise.resolve({})
                        ]);
                        if (!this.isPageContextCurrent(pageContext)) return;
                        progress = progRes;
                        history = histRes || {};

                        // Lazy migration
                        if (progress && progress.completed && this.episodeHistoryService) {
                            await this.episodeHistoryService.seedFromProgress(movieId, progress);
                            history = await this.episodeHistoryService.getHistory(movieId);
                            if (!this.isPageContextCurrent(pageContext)) return;
                        }
                    } catch (err) {
                        console.debug('[MovieDetails] Progress/history fallback fetch ignored:', err);
                    }
                }
                this.currentProgressRecord = progress;
                this.currentEpisodeHistory = history;
                this.currentWatchTarget = this.resolveWatchTarget(this.selectedMovie || { kinopoiskId: movieId, isSeries: true }, progress);
                this.patchHeroEpisodeCard();

                if (tabBtn) tabBtn.style.display = 'inline-block';
                if (tabPane) {
                    tabPane.innerHTML = this.renderSeasonsTab(seasons, this.selectedMovie?.nextEpisode, this.selectedMovie?.lastEpisode, this.selectedMovie?.tmdbId, progress, this.currentWatchTarget, history);
                    void this.loadSelectedSeason();
                }
                if (this.selectedMovie) {
                    this.selectedMovie.seasons = seasons;
                }
                const snapshot = this.getRenderEnrichmentSnapshot(movieId);
                if (snapshot) snapshot.seasons = seasons;
            } else {
                if (tabBtn) tabBtn.style.display = 'none';
            }
        } catch (e) {
            if (!this.isPageContextCurrent(pageContext)) return;
            if (this.getRenderEnrichmentSnapshot(movieId)?.seasonsStructured) return;
            console.warn('[MovieDetails] Scraper seasons fallback failed (continuing gracefully):', e);
            const tabBtn = document.querySelector('.tab-btn[data-tab="seasons"]');
            if (tabBtn) tabBtn.style.display = 'none';
        }
    }

    formatDate(dateStr) {
        if (!dateStr) return '';
        try {
            const d = new Date(dateStr);
            if (isNaN(d.getTime())) return String(dateStr);
            return `${d.getDate().toString().padStart(2, '0')}.${(d.getMonth() + 1).toString().padStart(2, '0')}.${d.getFullYear()}`;
        } catch {
            return String(dateStr);
        }
    }

    getPluralEpisodes(count) {
        return Utils.selectRussianPlural(count, ['серия', 'серии', 'серий']);
    }

    getPluralSeasons(count) {
        return Utils.selectRussianPlural(count, ['сезон', 'сезона', 'сезонов']);
    }

    getPluralRatings(count) {
        // Compact counts (e.g. "1 тыс.") always take the plural genitive.
        return count >= 1000 ? 'оценок' : Utils.selectRussianPlural(count, ['оценка', 'оценки', 'оценок']);
    }

    /**
     * Renders the Continue Watching banner at the top of Seasons tab.
     * @param {Object} movie
     * @param {Object|null} progress
     * @param {Object|null} watchTarget
     * @param {Array} seasons
     * @returns {string}
     */
    getContinueWatchingAction(movie = this.selectedMovie, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, seasons = movie?.seasons || this.seasonsBrowserSeasons || []) {
        if (!movie || !progress || !watchTarget) return null;
        const isSeries = Boolean(movie.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type));
        if (!isSeries) return null;
        const resume = watchTarget.reason === 'RESUME_IN_PROGRESS' || (!progress.completed && progress.season != null && progress.episode != null);
        if (!resume && watchTarget.reason !== 'NEXT_AFTER_COMPLETED') return null;
        if ((resume ? progress.season : watchTarget.seasonNumber) == null || (resume ? progress.episode : watchTarget.episodeNumber) == null) return null;
        const seasonNumber = Number(resume ? progress.season : watchTarget.seasonNumber);
        const episodeNumber = Number(resume ? progress.episode : watchTarget.episodeNumber);
        if (!Number.isInteger(seasonNumber) || seasonNumber < 0 || !Number.isInteger(episodeNumber) || episodeNumber < 1) return null;
        const season = (Array.isArray(seasons) ? seasons.find(item => Number(item.number ?? item.season_number) === seasonNumber && item.episodes) : null)
            || movie.seasons?.find(item => Number(item.number ?? item.season_number) === seasonNumber);
        const episode = season?.episodes?.find(item => Number(item.episodeNumber ?? item.episode_number ?? item.number) === episodeNumber);
        return {
            seasonNumber, episodeNumber,
            episodeTitle: resume ? (episode?.name || episode?.title || episode?.nameRu || progress.episodeLabel || null) : (watchTarget.episodeTitle || null),
            timestamp: resume && Number.isFinite(Number(progress.timestamp)) ? Math.max(0, Number(progress.timestamp)) : 0,
            kind: resume ? 'resume' : 'next'
        };
    }

    handleContinueWatching() {
        const action = this.getContinueWatchingAction();
        if (action) this.handleEpisodePlay(action.seasonNumber, action.episodeNumber, action.episodeTitle, action.timestamp);
    }

    stopProgressUpdates() {
        if (this.progressStorageListener) globalThis.chrome?.storage?.onChanged?.removeListener(this.progressStorageListener);
        if (this.progressUpdateTimer != null) clearTimeout(this.progressUpdateTimer);
        this.progressUpdateTimer = null;
        this.progressStorageListener = null;
        this.progressStorageMovieId = null;
    }

    bindProgressUpdates(movie) {
        const movieId = String(movie?.kinopoiskId || '');
        if (!movieId || this.progressStorageMovieId === movieId) return;
        this.stopProgressUpdates();
        const changesEvent = globalThis.chrome?.storage?.onChanged;
        if (!changesEvent) return;
        const context = this.capturePageContext(movie);
        this.progressStorageMovieId = movieId;
        this.progressStorageListener = (changes, area) => {
            if (area !== 'local' || !Object.hasOwn(changes, `watching_progress_${movieId}`) || !this.isPageContextCurrent(context)) return;
            clearTimeout(this.progressUpdateTimer);
            this.progressUpdateTimer = setTimeout(() => {
                this.progressUpdateTimer = null;
                if (this.isPageContextCurrent(context)) void this.refreshSeasonsProgress();
            }, 250);
        };
        changesEvent.addListener(this.progressStorageListener);
    }

    renderSeasonsContinueBanner(movie, progress, watchTarget, seasons = []) {
        const action = this.getContinueWatchingAction(movie, progress, watchTarget, seasons);
        if (!action) return '';
        if (!progress || !watchTarget) return '';

        const isSeries = Boolean(movie?.isSeries || (movie?.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        if (!isSeries) return '';

        // Case 1: Incomplete progress (RESUME_IN_PROGRESS)
        if (action.kind === 'resume') {
            const seasonNum = action.seasonNumber;
            const episodeNum = action.episodeNumber;
            
            const episodeTitle = action.episodeTitle;

            const timestamp = action.timestamp;
            const duration = progress.duration || null;
            const timeFormatter = (typeof formatPlaybackTime === 'function')
                ? formatPlaybackTime
                : (typeof window !== 'undefined' && window.formatPlaybackTime ? window.formatPlaybackTime : null);
            const formattedTime = timeFormatter ? timeFormatter(timestamp) : '00:00';
            
            let progressRowHtml = '';
            if (duration && duration > 0 && timestamp > 0) {
                const formattedDuration = timeFormatter ? timeFormatter(duration) : '00:00';
                const percent = Math.min(100, Math.max(0, (timestamp / duration) * 100)).toFixed(1);
                progressRowHtml = `
                    <div class="seasons-continue-banner__progress-row">
                        <div class="seasons-continue-banner__progress-track">
                            <div class="seasons-continue-banner__progress-bar" style="width: ${percent}%;" role="progressbar" aria-valuenow="${timestamp}" aria-valuemin="0" aria-valuemax="${duration}" aria-label="Прогресс серии"></div>
                        </div>
                        <span class="seasons-continue-banner__time">${formattedTime} / ${formattedDuration}</span>
                    </div>
                `;
            } else if (timestamp > 0) {
                progressRowHtml = `
                    <div class="seasons-continue-banner__time-only">
                        <span class="seasons-continue-banner__time">${formattedTime}</span>
                    </div>
                `;
            }

            return `
                <div class="seasons-continue-banner seasons-continue-banner--resume" id="seasonsContinueBanner">
                    <div class="seasons-continue-banner__content">
                        <div class="seasons-continue-banner__header">
                            <span class="seasons-continue-banner__badge">
                                <svg data-icon="PLAY" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                                <span>${this.escapeHtml(i18n.get('movie_details.continue_watching'))}</span>
                            </span>
                            <div class="seasons-continue-banner__target">
                                <span class="seasons-continue-banner__code">S${seasonNum}E${episodeNum}</span>
                                ${episodeTitle ? `<span class="seasons-continue-banner__title">${this.escapeHtml(episodeTitle)}</span>` : ''}
                            </div>
                        </div>
                        ${progressRowHtml}
                    </div>
                    <div class="seasons-continue-banner__actions">
                        <button type="button" 
                                class="btn btn-primary btn-sm seasons-continue-banner__btn" 
                                data-action="continue-watch-progress" 
                                data-season-number="${seasonNum}" 
                                data-episode-number="${episodeNum}" 
                                data-timestamp="${timestamp}"
                                aria-label="${this.escapeHtml(i18n.get('movie_details.continue_episode_aria').replace('{episode}', `S${seasonNum}E${episodeNum}`))}">
                            <span class="play-icon" aria-hidden="true">▶</span> ${this.escapeHtml(i18n.get('movie_details.continue_action'))}
                        </button>
                    </div>
                </div>
            `;
        }

        // Case 2: Completed progress targeting next episode (NEXT_AFTER_COMPLETED)
        if (action.kind === 'next') {
            const seasonNum = action.seasonNumber;
            const episodeNum = action.episodeNumber;
            const episodeTitle = action.episodeTitle;

            return `
                <div class="seasons-continue-banner seasons-continue-banner--next" id="seasonsContinueBanner">
                    <div class="seasons-continue-banner__content">
                        <div class="seasons-continue-banner__header">
                            <span class="seasons-continue-banner__badge seasons-continue-banner__badge--next">
                                <svg data-icon="CLOCK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>
                                <span>${this.escapeHtml(i18n.get('movie_details.continue_watching'))}</span>
                            </span>
                            <div class="seasons-continue-banner__target">
                                <span class="seasons-continue-banner__subtitle">${this.escapeHtml(i18n.get('movie_details.next_episode'))}:</span>
                                <span class="seasons-continue-banner__code">S${seasonNum}E${episodeNum}</span>
                                ${episodeTitle ? `<span class="seasons-continue-banner__title">${this.escapeHtml(episodeTitle)}</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="seasons-continue-banner__actions">
                        <button type="button" 
                                class="btn btn-primary btn-sm seasons-continue-banner__btn" 
                                data-action="continue-watch-progress" 
                                data-season-number="${seasonNum}" 
                                data-episode-number="${episodeNum}" 
                                data-timestamp="0"
                                aria-label="${this.escapeHtml(i18n.get('movie_details.watch_episode_aria').replace('{episode}', `S${seasonNum}E${episodeNum}`))}">
                            <span class="play-icon" aria-hidden="true">▶</span> ${this.escapeHtml(i18n.get('movie_details.watch_action'))}
                        </button>
                    </div>
                </div>
            `;
        }

        // Case 3: NEW_SERIES or FINAL_EPISODE_COMPLETED or no progress -> Omit banner
        return '';
    }

    /**
     * Calculates completion statistics for a single season (Phase 4C & 4D).
     * Excludes future unreleased episodes from denominator.
     * Specials (Season 0) are tracked independently.
     * @param {Object} season 
     * @param {Record<string, { cAt: number, src: string }>} history 
     * @returns {{ completedCount: number, totalReleasedCount: number, totalCount: number, hasFutureEpisodes: boolean, isFullyCompleted: boolean, isSpecial: boolean, badgeLabel: string, badgeType: string }}
     */
    getSeasonCompletionStats(season, history = this.currentEpisodeHistory) {
        if (!season) {
            return {
                completedCount: 0,
                totalReleasedCount: 0,
                totalCount: 0,
                hasFutureEpisodes: false,
                isFullyCompleted: false,
                isSpecial: false,
                badgeLabel: '',
                badgeType: 'none'
            };
        }

        const seasonNumber = Number(season.number);
        const isSpecial = Boolean(season.isSpecial || seasonNumber === 0);

        let totalReleasedCount;
        let totalCount;
        let completedCount = 0;

        if (Array.isArray(season.episodes) && season.episodes.length > 0) {
            totalCount = season.episodes.length;
            const released = season.episodes.filter(ep => this.isEpisodeReleasedForRating(ep, season.airDate));
            totalReleasedCount = released.length;
            completedCount = released.filter(ep => {
                const epKey = typeof buildEpisodeHistoryKey === 'function'
                    ? buildEpisodeHistoryKey(seasonNumber, ep.episodeNumber)
                    : `${seasonNumber}:${ep.episodeNumber}`;
                return Boolean(history && epKey && history[epKey]);
            }).length;
        } else {
            totalCount = Number(season.episodeCount) || 0;
            totalReleasedCount = totalCount;
            if (history && typeof history === 'object') {
                for (const key of Object.keys(history)) {
                    const parsed = typeof parseEpisodeHistoryKey === 'function'
                        ? parseEpisodeHistoryKey(key)
                        : (() => { const p = key.split(':'); return p.length === 2 ? { seasonNumber: Number(p[0]), episodeNumber: Number(p[1]) } : null; })();
                    if (parsed && parsed.seasonNumber === seasonNumber) {
                        completedCount++;
                    }
                }
            }
        }

        const isFullyCompleted = totalReleasedCount > 0 && completedCount >= totalReleasedCount;
        const hasFutureEpisodes = totalCount > totalReleasedCount;

        let badgeLabel = '';
        let badgeType = 'none';

        if (completedCount > 0) {
            if (isFullyCompleted) {
                if (hasFutureEpisodes) {
                    badgeLabel = 'Все вышедшие просмотрены';
                    badgeType = 'full_released';
                } else {
                    badgeLabel = 'Сезон просмотрен';
                    badgeType = 'full_season';
                }
            } else if (totalReleasedCount > 0) {
                badgeLabel = `${completedCount} / ${totalReleasedCount} просмотрено`;
                badgeType = 'partial';
            } else {
                badgeLabel = `${completedCount} просмотрено`;
                badgeType = 'unknown_total';
            }
        }

        return {
            completedCount,
            totalReleasedCount,
            totalCount,
            hasFutureEpisodes,
            isFullyCompleted,
            isSpecial,
            badgeLabel,
            badgeType
        };
    }

    /**
     * Handles manual toggle of an episode's watched status (Phase 4C).
     * @param {number} seasonNumber 
     * @param {number} episodeNumber 
     * @param {HTMLElement} btn 
     */
    async handleToggleEpisodeWatched(seasonNumber, episodeNumber, btn) {
        if (!this.selectedMovie || !this.episodeHistoryService) return;
        const movieId = this.selectedMovie.kinopoiskId;
        if (!movieId || isNaN(seasonNumber) || isNaN(episodeNumber)) return;

        const epKey = typeof buildEpisodeHistoryKey === 'function'
            ? buildEpisodeHistoryKey(seasonNumber, episodeNumber)
            : `${seasonNumber}:${episodeNumber}`;
        if (!epKey) return;
        if (btn?.disabled) return;
        const pageContext = this.capturePageContext(this.selectedMovie);
        if (btn) btn.disabled = true;

        const isCurrentlyWatched = Boolean(this.currentEpisodeHistory && this.currentEpisodeHistory[epKey]);

        try {
            const history = isCurrentlyWatched
                ? await this.episodeHistoryService.unmarkCompleted(movieId, seasonNumber, episodeNumber)
                : await this.episodeHistoryService.markCompleted(movieId, seasonNumber, episodeNumber, { source: 'MANUAL' });
            if (!this.isPageContextCurrent(pageContext)) return;
            this.currentEpisodeHistory = history;
            await this.refreshSeasonsProgress();
        } catch (err) {
            console.warn('[MovieDetails] Failed to toggle watched state:', err);
        } finally {
            if (btn && this.isPageContextCurrent(pageContext)) btn.disabled = false;
        }
    }

    getDefaultSeasonEpisode(seasons, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory) {
        const ordered = [...(seasons || [])].sort((a, b) => (Number(a.number) === 0 ? Infinity : Number(a.number)) - (Number(b.number) === 0 ? Infinity : Number(b.number)));
        const candidates = [watchTarget && { seasonNumber: Number(watchTarget.seasonNumber), episodeNumber: Number(watchTarget.episodeNumber) },
            progress && { seasonNumber: Number(progress.season), episodeNumber: Number(progress.episode) }];
        const lastWatched = Object.entries(history || {}).sort((a, b) => Number(b[1]?.cAt || b[1]?.completedAt || 0) - Number(a[1]?.cAt || a[1]?.completedAt || 0))[0];
        if (lastWatched) {
            const [seasonNumber, episodeNumber] = lastWatched[0].split(':').map(Number);
            candidates.push({ seasonNumber, episodeNumber });
        }
        const saved = candidates.find(item => item && item.episodeNumber > 0 && ordered.some(season => Number(season.number) === item.seasonNumber));
        if (saved) return saved;
        const season = ordered[0];
        const episode = season?.episodes?.find(ep => this.isEpisodeReleasedForRating(ep, season.airDate));
        return { seasonNumber: Number(season?.number) || 0, episodeNumber: Number(episode?.episodeNumber) || null };
    }

    renderSeasonsTab(seasons, nextEpisode = null, lastEpisode = null, tmdbId = null, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory) {
        if (!Array.isArray(seasons) || seasons.length === 0) return '';
        const identity = `${this.pageGeneration || 0}:${this.selectedMovie?.kinopoiskId || ''}:${tmdbId || this.selectedMovie?.externalId?.tmdb || ''}`;
        if (this.seasonsBrowserIdentity !== identity) {
            this.seasonsBrowserIdentity = identity;
            this.seasonsBrowserCache = new Map();
            this.seasonsBrowserLoads = new Map();
            this.seasonsBrowserLoadVersions = new Map();
            this.seasonsBrowserRequest = 0;
            this.seasonsBrowserTouched = false;
            this.seasonsBrowserEpisode = null;
            this.seasonsBrowserPlayingSelection = undefined;
        }
        this.seasonsBrowserSeasons = seasons.map(season => ({ ...season, number: Number(season.number), episodeCount: Number(season.episodeCount ?? season.episodesCount) || 0 }))
            .sort((a, b) => (a.number === 0 ? Infinity : a.number) - (b.number === 0 ? Infinity : b.number));
        this.seasonsBrowserTmdbId = Number(tmdbId || this.selectedMovie?.externalId?.tmdb) || null;
        const target = this.getDefaultSeasonEpisode(this.seasonsBrowserSeasons, progress, watchTarget, history);
        if (!this.seasonsBrowserTouched || !this.seasonsBrowserSeasons.some(season => season.number === this.seasonsBrowserSeason)) {
            this.seasonsBrowserSeason = target.seasonNumber;
            this.seasonsBrowserEpisode = target.episodeNumber;
        }
        this.seasonsBrowserSeasons.forEach(season => {
            if (Array.isArray(season.episodes) && season.episodes.length) this.seasonsBrowserCache.set(season.number, { ...season, episodes: this.normalizeBrowserEpisodes(season.episodes, season.number) });
        });
        const active = this.seasonsBrowserSeasons.find(season => season.number === this.seasonsBrowserSeason);
        const data = this.seasonsBrowserCache.get(this.seasonsBrowserSeason);
        const normalCount = this.seasonsBrowserSeasons.filter(season => season.number > 0).length;
        return `<section class="seasons-container">
            <div class="seasons-tab-header"><h3 class="seasons-tab-title">Сезоны</h3><span class="seasons-tab-count">${normalCount} ${this.getPluralSeasons(normalCount)}</span></div>
            <div class="season-browser-continue">${this.renderSeasonsContinueBanner(this.selectedMovie, progress, watchTarget, seasons)}</div>
            <div class="season-browser-nav"><span class="season-browser-label">Сезон</span><div class="season-browser-tabs" role="tablist" aria-label="Выбор сезона">
                ${this.seasonsBrowserSeasons.map(season => {
                    const selected = season.number === this.seasonsBrowserSeason;
                    const completion = this.getSeasonCompletionStats(season, history);
                    return `<button type="button" id="season-browser-tab-${season.number}" class="season-tab${selected ? ' is-selected' : ''}" data-action="select-season-pill" data-season-number="${season.number}" role="tab" aria-controls="season-browser-panel" aria-selected="${selected}" tabindex="${selected ? 0 : -1}">${season.number === 0 ? 'Спецвыпуски' : `S${season.number}`}<span class="season-tab-progress">${completion.completedCount ? ` · ${completion.completedCount}/${completion.totalReleasedCount}` : ''}</span></button>`;
                }).join('')}
            </div></div>
            <div id="season-browser-panel" class="season-browser-panel" role="tabpanel" aria-labelledby="season-browser-tab-${this.seasonsBrowserSeason}">${data ? this.renderEpisodesList(data.episodes, nextEpisode, progress, watchTarget, history, this.playbackController?.currentSelection, active?.airDate || data.airDate) : this.renderSeasonBrowserPlaceholder(active)}</div>
        </section>`;
    }

    normalizeBrowserEpisodes(episodes, seasonNumber) {
        return episodes.filter(ep => Number.isInteger(Number(ep.episodeNumber)) && Number(ep.episodeNumber) > 0)
            .map(ep => ({ ...ep, seasonNumber: Number(seasonNumber), episodeNumber: Number(ep.episodeNumber) }))
            .sort((a, b) => a.episodeNumber - b.episodeNumber);
    }

    renderSeasonBrowserPlaceholder(season) {
        if (!this.seasonsBrowserTmdbId) return '<p class="season-empty-notice">Подробный список серий доступен для сериалов с привязкой к TMDB</p>';
        if (!season || season.episodeCount === 0) return '<p class="season-empty-notice">Серии пока не опубликованы</p>';
        return '<div class="season-episodes-loader app-loader app-loader--inline" role="status" aria-live="polite"><div class="app-loader__indicator" aria-hidden="true"></div><span class="app-loader__label">Загрузка серий...</span></div>';
    }

    async loadSelectedSeason(seasonNumber = this.seasonsBrowserSeason, options = {}) {
        const season = this.seasonsBrowserSeasons?.find(item => item.number === Number(seasonNumber));
        if (!season) return;
        const panel = document.getElementById('season-browser-panel');
        if (!panel) return;
        const identity = this.seasonsBrowserIdentity;
        const pageContext = this.capturePageContext(this.selectedMovie);
        const request = ++this.seasonsBrowserRequest;
        const isCurrent = () => identity === this.seasonsBrowserIdentity && request === this.seasonsBrowserRequest
            && Number(seasonNumber) === this.seasonsBrowserSeason && this.isPageContextCurrent(pageContext)
            && document.getElementById('season-browser-panel') === panel;
        const paint = data => {
            if (!isCurrent()) return;
            this.seasonsBrowserEpisodes = data.episodes;
            this.seasonsBrowserAirDate = season.airDate || data.airDate || null;
            if (options.episodeNumber !== undefined) this.seasonsBrowserEpisode = options.episodeNumber;
            panel.innerHTML = this.renderEpisodesList(data.episodes, this.selectedMovie?.nextEpisode, this.currentProgressRecord,
                this.currentWatchTarget, this.currentEpisodeHistory, this.playbackController?.currentSelection, this.seasonsBrowserAirDate);
            this.updateSeasonsBrowserState();
            this.updateEpisodeChartScrollControls();
            const chart = panel.querySelector('.episode-chart');
            chart?.addEventListener('scroll', () => this.updateEpisodeChartScrollControls(), { passive: true });
            this.scrollBrowserSelectionIntoView('.episode-chart', '.episode-column.is-selected');
        };
        if (!options.forceRefresh && this.seasonsBrowserCache.has(season.number)) {
            paint(this.seasonsBrowserCache.get(season.number));
            return;
        }
        panel.innerHTML = this.renderSeasonBrowserPlaceholder(season);
        if (!this.seasonsBrowserTmdbId || season.episodeCount === 0) return;
        panel.setAttribute('aria-busy', 'true');
        let load = this.seasonsBrowserLoads.get(season.number);
        const versions = this.seasonsBrowserLoadVersions ||= new Map();
        let loadVersion = versions.get(season.number) || 0;
        try {
            if (!load || options.forceRefresh) {
                const tmdb = typeof firebaseManager !== 'undefined' && firebaseManager.getTMDBService
                    ? firebaseManager.getTMDBService() : (this.tmdbService || new TMDBService());
                load = tmdb.getSeasonDetails(this.seasonsBrowserTmdbId, season.number, { forceRefresh: Boolean(options.forceRefresh) });
                this.seasonsBrowserLoads.set(season.number, load);
                loadVersion += 1;
                versions.set(season.number, loadVersion);
            }
            const raw = await load;
            if (versions.get(season.number) !== loadVersion) return;
            const data = { ...(raw || {}), episodes: this.normalizeBrowserEpisodes(raw?.episodes || [], season.number) };
            if (identity !== this.seasonsBrowserIdentity || !this.isPageContextCurrent(pageContext)) return;
            this.seasonsBrowserCache.set(season.number, data);
            if (isCurrent()) {
                if (data.episodes.length) paint(data);
                else panel.innerHTML = '<p class="season-empty-notice">Информация о сериях отсутствует</p>';
            }
        } catch {
            if (isCurrent()) panel.innerHTML = `<div class="season-error-box" role="alert"><p>Не удалось загрузить серии этого сезона</p><button type="button" class="btn btn-secondary" data-action="retry-season" data-season-number="${season.number}">Повторить</button></div>`;
        } finally {
            if (identity === this.seasonsBrowserIdentity && this.seasonsBrowserLoads.get(season.number) === load) this.seasonsBrowserLoads.delete(season.number);
            if (isCurrent()) panel.removeAttribute('aria-busy');
        }
    }

    async handleSeasonPillSelect(seasonNumber, options = {}) {
        if (!this.seasonsBrowserSeasons?.some(season => season.number === Number(seasonNumber))) return;
        this.seasonsBrowserTouched = true;
        this.seasonsBrowserSeason = Number(seasonNumber);
        this.seasonsBrowserEpisode = options.episodeNumber ?? null;
        this.seasonsBrowserEpisodes = [];
        document.querySelectorAll('.season-tab').forEach(tab => {
            const selected = Number(tab.dataset.seasonNumber) === this.seasonsBrowserSeason;
            tab.classList.toggle('is-selected', selected);
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
        });
        const panel = document.getElementById('season-browser-panel');
        panel?.setAttribute('aria-labelledby', `season-browser-tab-${this.seasonsBrowserSeason}`);
        this.scrollBrowserSelectionIntoView('.season-browser-tabs', '.season-tab.is-selected');
        await this.loadSelectedSeason(this.seasonsBrowserSeason, options);
    }

    async loadPublicEpisodeStats(movie, pageContext = this.capturePageContext(movie)) {
        if (typeof isSeriesMedia !== 'function' || !isSeriesMedia(movie)) return;
        const movieId = Number(movie?.kinopoiskId);
        if (!Number.isInteger(movieId) || movieId <= 0) return;
        const identity = `${this.pageGeneration || 0}:${movieId}`;
        if (this.episodeStatsPageIdentity === identity) return this.episodeStatsLoad;
        this.episodeStatsPageIdentity = identity;
        this.publicEpisodeStats = { movieId, episodes: {} };
        this.publicEpisodeStatsRevision = 0;
        this.episodeStatsLoad = (async () => {
            try {
                const db = typeof firebaseManager !== 'undefined' ? firebaseManager.db : null;
                if (!db) return;
                const snapshot = await db.collection('seriesEpisodeStats').doc(String(movieId)).get();
                if (identity !== this.episodeStatsPageIdentity || !this.isPageContextCurrent(pageContext) || this.publicEpisodeStatsRevision > 0) return;
                this.publicEpisodeStats = { movieId, episodes: snapshot.exists ? snapshot.data()?.episodes || {} : {} };
            } catch {
                // Missing rules or a failed public read must not block the catalog.
            } finally {
                if (identity === this.episodeStatsPageIdentity && this.isPageContextCurrent(pageContext)) this.refreshEpisodeCommunityUI();
            }
        })();
        return this.episodeStatsLoad;
    }

    getPublicEpisodeScore(ep) {
        if (Number(this.publicEpisodeStats?.movieId) !== Number(this.selectedMovie?.kinopoiskId)) return null;
        const entry = this.publicEpisodeStats?.episodes?.[`${Number(ep.seasonNumber)}:${Number(ep.episodeNumber)}`];
        if (!Number.isInteger(entry?.count) || entry.count < 1 || !Number.isInteger(entry.sum)
            || entry.sum < entry.count || entry.sum > entry.count * 10) return null;
        return { ...entry, avg: Math.round(entry.sum / entry.count * 10) / 10 };
    }

    adjustPublicEpisodeScore(season, episode, oldRating, newRating) {
        const movieId = Number(this.selectedMovie?.kinopoiskId);
        const episodes = Number(this.publicEpisodeStats?.movieId) === movieId ? { ...this.publicEpisodeStats.episodes } : {};
        const key = `${season}:${episode}`;
        const previous = this.getPublicEpisodeScore({ seasonNumber: season, episodeNumber: episode });
        // An absent/stale projection may not yet contain the user's old vote.
        const removeOld = oldRating && previous && previous.sum >= oldRating;
        const sum = Math.max(0, (previous?.sum || 0) - (removeOld ? oldRating : 0) + (newRating || 0));
        const count = Math.max(0, (previous?.count || 0) - (removeOld ? 1 : 0) + (newRating ? 1 : 0));
        if (count && sum >= count && sum <= count * 10) episodes[key] = { sum, count, avg: Math.round(sum / count * 10) / 10 };
        else delete episodes[key];
        this.publicEpisodeStats = { movieId, episodes };
        this.publicEpisodeStatsRevision = (this.publicEpisodeStatsRevision || 0) + 1;
        this.refreshEpisodeCommunityUI();
    }

    getSeasonEpisodeChartStats(episodes, seasonAirDate = null) {
        const rated = episodes.filter(ep => this.isEpisodeReleasedForRating(ep, seasonAirDate)).map(ep => this.getPublicEpisodeScore(ep)).filter(Boolean);
        return { average: rated.length ? rated.reduce((sum, entry) => sum + entry.avg, 0) / rated.length : null,
            votes: rated.reduce((sum, entry) => sum + entry.count, 0),
            minRating: rated.length ? Math.min(...rated.map(entry => entry.avg)) : null,
            maxRating: rated.length ? Math.max(...rated.map(entry => entry.avg)) : null };
    }

    getEpisodeSeasonSummary(episodes, stats, seasonNumber) {
        const ratings = stats.average === null ? `${episodes.length} ${this.getPluralEpisodes(episodes.length)} · оценок пока нет`
            : `★ ${stats.average.toFixed(1)} среднее · ${this.formatVotes(stats.votes)} ${this.getPluralRatings(stats.votes)}`;
        return `Серии ${seasonNumber === 0 ? '· Спецвыпуски' : `S${seasonNumber}`} · ${ratings}`;
    }

    getCommunityEpisodeLabel(ep) {
        const score = this.getPublicEpisodeScore(ep);
        return score ? `★ ${score.avg.toFixed(1)} · ${this.formatVotes(score.count)} ${this.getPluralRatings(score.count)}` : 'Оценок пока нет';
    }

    refreshEpisodeCommunityUI() {
        const episodes = this.seasonsBrowserEpisodes || [];
        if (!episodes.length) return;
        const stats = this.getSeasonEpisodeChartStats(episodes, this.seasonsBrowserAirDate);
        const summary = document.querySelector('.season-browser-summary strong');
        if (summary) summary.textContent = this.getEpisodeSeasonSummary(episodes, stats, this.seasonsBrowserSeason);
        document.querySelectorAll('.episode-column').forEach(column => {
            const ep = episodes.find(item => Number(item.episodeNumber) === Number(column.dataset.episodeNumber));
            if (!ep) return;
            const score = this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate) ? this.getPublicEpisodeScore(ep) : null;
            column.classList.toggle('is-unrated', !score);
            column.setAttribute('aria-label', `Серия ${ep.episodeNumber}, ${score ? `средняя оценка ${score.avg.toFixed(1)}` : 'нет оценок'}`);
            const bar = column.querySelector('.episode-column-bar');
            bar?.style.setProperty('--episode-bar-position', ((this.getEpisodeChartHeight(ep, stats, this.seasonsBrowserAirDate) - 22) / 38).toFixed(6));
            const value = column.querySelector('.episode-column-score');
            if (value) value.textContent = score ? score.avg.toFixed(1) : '—';
        });
        const track = document.querySelector('.episode-chart-track');
        let line = track?.querySelector('.episode-chart-average');
        if (stats.average === null) line?.remove();
        else if (track) {
            if (!line) {
                line = document.createElement('span');
                line.className = 'episode-chart-average';
                line.setAttribute('aria-hidden', 'true');
                track.prepend(line);
            }
            line.style.setProperty('--episode-bar-position', ((this.getEpisodeChartRatingHeight(stats.average, stats) - 22) / 38).toFixed(6));
        }
        const ep = episodes.find(item => Number(item.episodeNumber) === this.seasonsBrowserEpisode);
        const label = document.querySelector('.episode-community-score');
        if (label && ep) label.textContent = this.getCommunityEpisodeLabel(ep);
    }

    getEpisodeChartRatingHeight(rating, stats) {
        const minHeight = 22, maxHeight = 60;
        if (stats.minRating === null || stats.maxRating === null) return minHeight;
        if (stats.minRating === stats.maxRating) return (minHeight + maxHeight) / 2;
        const lo = stats.minRating - 0.3, hi = stats.maxRating;
        const ratio = Math.max(0, Math.min(1, (rating - lo) / (hi - lo)));
        return minHeight + ratio * (maxHeight - minHeight);
    }

    getEpisodeChartHeight(ep, stats, seasonAirDate = null) {
        const score = this.getPublicEpisodeScore(ep);
        if (!this.isEpisodeReleasedForRating(ep, seasonAirDate) || !score) return 22;
        return this.getEpisodeChartRatingHeight(score.avg, stats);
    }

    renderEpisodesList(episodes, nextEpisode = null, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory, currentSelection = this.playbackController?.currentSelection, seasonAirDate = null) {
        if (!Array.isArray(episodes) || !episodes.length) return '';
        const seasonNumber = Number(episodes[0].seasonNumber);
        this.seasonsBrowserEpisodes = episodes;
        this.seasonsBrowserAirDate = seasonAirDate;
        const target = this.getDefaultSeasonEpisode([{ number: seasonNumber, episodes }], progress, watchTarget, history);
        const wanted = this.seasonsBrowserEpisode ?? target.episodeNumber;
        const selected = episodes.find(ep => Number(ep.episodeNumber) === Number(wanted))
            || episodes.find(ep => this.isEpisodeReleasedForRating(ep, seasonAirDate)) || episodes[0];
        this.seasonsBrowserEpisode = Number(selected.episodeNumber);
        const stats = this.getSeasonEpisodeChartStats(episodes, seasonAirDate);
        const season = this.seasonsBrowserSeasons?.find(item => item.number === seasonNumber);
        const summary = this.getEpisodeSeasonSummary(episodes, stats, seasonNumber);
        return `<div class="season-browser-summary"><strong>${this.escapeHtml(summary)}</strong>${season?.airDate ? `<span>Премьера: ${this.escapeHtml(this.formatDate(season.airDate))}</span>` : ''}</div>
            <div class="episode-chart-shell"><button type="button" class="episode-chart-scroll" data-action="scroll-episode-chart" data-direction="prev" aria-label="Прокрутить серии влево" hidden>‹</button>
            <div class="episode-chart" role="tablist" aria-label="Выбор серии"><div class="episode-chart-track" style="--episode-count:${episodes.length}">${stats.average === null ? '' : `<span class="episode-chart-average" aria-hidden="true" style="--episode-bar-position:${((this.getEpisodeChartRatingHeight(stats.average, stats) - 22) / 38).toFixed(6)}"></span>`}${episodes.map(ep => {
                const score = this.isEpisodeReleasedForRating(ep, seasonAirDate) ? this.getPublicEpisodeScore(ep) : null;
                const voted = Boolean(score);
                const isSelected = Number(ep.episodeNumber) === this.seasonsBrowserEpisode;
                const state = this.getBrowserEpisodeState(ep, progress, history, currentSelection);
                return `<button type="button" id="episode-browser-tab-${seasonNumber}-${Number(ep.episodeNumber)}" class="episode-column${isSelected ? ' is-selected' : ''}${voted ? '' : ' is-unrated'}" data-action="select-browser-episode" data-season-number="${seasonNumber}" data-episode-number="${Number(ep.episodeNumber)}" role="tab" aria-controls="episode-detail-panel" aria-selected="${isSelected}" aria-label="Серия ${Number(ep.episodeNumber)}, средняя оценка ${voted ? score.avg.toFixed(1) : 'нет оценок'}" tabindex="${isSelected ? 0 : -1}"><span class="episode-column-bar" style="--episode-bar-position:${((this.getEpisodeChartHeight(ep, stats, seasonAirDate) - 22) / 38).toFixed(6)}"><span class="episode-column-score">${voted ? score.avg.toFixed(1) : '—'}</span></span><span class="episode-column-label">E${Number(ep.episodeNumber)}<span class="episode-column-markers"><span data-marker="watched" title="Просмотрено"${state.watched ? '' : ' hidden'}>✓</span><span data-marker="resume" title="Продолжить"${state.resume ? '' : ' hidden'}>●</span><span data-marker="rated" title="Вы оценили"${state.rated ? '' : ' hidden'}>★</span><span data-marker="playing" title="Смотрю"${state.playing ? '' : ' hidden'}>▶</span></span></span></button>`;
            }).join('')}</div></div><button type="button" class="episode-chart-scroll" data-action="scroll-episode-chart" data-direction="next" aria-label="Прокрутить серии вправо" hidden>›</button></div>
            <div id="episode-detail-panel" role="tabpanel" aria-labelledby="episode-browser-tab-${seasonNumber}-${this.seasonsBrowserEpisode}">${this.renderSelectedEpisode(selected, progress, watchTarget, history, currentSelection, seasonAirDate)}</div>`;
    }

    getBrowserEpisodeState(ep, progress = this.currentProgressRecord, history = this.currentEpisodeHistory, selection = this.seasonsBrowserPlayingSelection !== undefined ? this.seasonsBrowserPlayingSelection : this.playbackController?.currentSelection) {
        const season = Number(ep.seasonNumber), episode = Number(ep.episodeNumber);
        const same = record => record && Number(record.seasonNumber ?? record.season) === season && Number(record.episodeNumber ?? record.episode) === episode;
        const playing = Boolean(same(selection) && (!selection.kinopoiskId || Number(selection.kinopoiskId) === Number(this.selectedMovie?.kinopoiskId)));
        return { watched: Boolean(history?.[`${season}:${episode}`]), resume: Boolean(progress && !progress.completed && same(progress)), playing,
            rated: Number(this.getEpisodeRatingFor(season, episode)?.r) || 0,
            released: this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate) };
    }

    renderBrowserEpisodeBadges(ep, state) {
        return `<span class="badge-playing-episode"${state.playing ? '' : ' hidden'}>Смотрю</span><span class="badge-watched-episode"${state.watched ? '' : ' hidden'}>✓ Просмотрено</span><span class="badge-resume-episode"${state.resume ? '' : ' hidden'}>Продолжить</span><span class="episode-user-rating-badge"${state.rated ? '' : ' hidden'}>Вы ★ ${state.rated}</span><span class="badge-upcoming"${state.released ? ' hidden' : ''}>Серия ещё не вышла</span>`;
    }

    renderSelectedEpisode(ep, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory, selection = this.seasonsBrowserPlayingSelection !== undefined ? this.seasonsBrowserPlayingSelection : this.playbackController?.currentSelection, seasonAirDate = this.seasonsBrowserAirDate) {
        const state = this.getBrowserEpisodeState(ep, progress, history, selection);
        const season = Number(ep.seasonNumber), episode = Number(ep.episodeNumber);
        const title = this.escapeHtml(ep.name || `Серия ${episode}`);
        const index = this.seasonsBrowserEpisodes?.findIndex(item => Number(item.episodeNumber) === episode) ?? 0;
        const seasonIndex = this.seasonsBrowserSeasons?.findIndex(item => item.number === season) ?? 0;
        const canPrevious = index > 0 || seasonIndex > 0;
        const canNext = index < (this.seasonsBrowserEpisodes?.length || 1) - 1 || seasonIndex < (this.seasonsBrowserSeasons?.length || 1) - 1;
        const fallbackStill = this.selectedMovie?.backdropUrl || this.selectedMovie?.backdrop || this.seasonsBrowserCache?.get(season)?.posterUrl
            || this.seasonsBrowserSeasons?.find(item => item.number === season)?.posterUrl || null;
        const still = ep.stillUrl || fallbackStill;
        const timestamp = state.resume ? Number(progress?.timestamp) || 0 : 0;
        const percent = state.resume && Number(progress?.duration) > 0 ? Math.min(100, Math.max(0, timestamp / Number(progress.duration) * 100)) : 0;
        return `<article class="episode-detail" data-season-number="${season}" data-episode-number="${episode}">
            <button type="button" class="episode-detail-nav episode-detail-nav--prev" data-action="navigate-browser-episode" data-direction="prev" aria-label="Предыдущая серия" aria-disabled="${!canPrevious}"${canPrevious ? '' : ' disabled'}>‹</button>
            <div class="episode-detail-main"><div class="episode-detail-still">${still ? `<img src="${this.escapeHtml(still)}" alt="${title}" loading="lazy" decoding="async" data-episode-still>${ep.stillUrl ? '' : '<span class="episode-still-placeholder-label">Кадр серии недоступен</span>'}` : '<span aria-label="Кадр отсутствует">▶</span>'}</div>
            <div class="episode-detail-content"><p class="episode-detail-meta">S${season}.E${episode}${ep.airDate ? ` · ${this.escapeHtml(this.formatDate(ep.airDate))}` : ''}${Number(ep.runtime) > 0 ? ` (${Number(ep.runtime)} мин)` : ''}</p>
            <h4 class="episode-title">${title}</h4><p class="episode-community-score">${this.escapeHtml(this.getCommunityEpisodeLabel(ep))}</p>
            <div class="episode-badges">${this.renderBrowserEpisodeBadges(ep, state)}</div><p class="episode-overview">${this.escapeHtml(ep.overview || '')}</p>
            <div class="episode-progress"${percent ? '' : ' hidden'} role="progressbar" aria-label="Прогресс серии" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent.toFixed(1)}"><span style="width:${percent.toFixed(1)}%"></span></div>
            <div class="episode-detail-actions"><button type="button" class="episode-watched-btn${state.watched ? ' is-watched' : ''}" data-action="toggle-episode-watched" data-season-number="${season}" data-episode-number="${episode}" aria-label="${state.watched ? 'Снять отметку просмотра' : 'Отметить просмотренной'}" aria-pressed="${state.watched}"${state.released ? '' : ' disabled'}>✓</button>
            <button type="button" class="episode-play-btn${state.resume || state.playing ? ' is-resume' : ''}" data-action="play-episode" data-season-number="${season}" data-episode-number="${episode}" data-timestamp="${timestamp}"${state.released ? '' : ' disabled'}>${state.playing ? '■ Смотрю' : state.resume ? '▶ Продолжить' : '▶ Смотреть'}</button></div></div></div>
            <button type="button" class="episode-detail-nav episode-detail-nav--next" data-action="navigate-browser-episode" data-direction="next" aria-label="Следующая серия" aria-disabled="${!canNext}"${canNext ? '' : ' disabled'}>›</button>
            <div class="episode-rating-slot">${this.renderEpisodeRatingControl(ep, seasonAirDate)}</div></article>`;
    }

    selectSeasonEpisode(episodeNumber, options = {}) {
        const ep = this.seasonsBrowserEpisodes?.find(item => Number(item.episodeNumber) === Number(episodeNumber));
        if (!ep) return;
        this.seasonsBrowserTouched = true;
        this.seasonsBrowserEpisode = Number(episodeNumber);
        const slot = document.getElementById('episode-detail-panel');
        if (slot) {
            slot.setAttribute('aria-labelledby', `episode-browser-tab-${Number(ep.seasonNumber)}-${Number(episodeNumber)}`);
            slot.innerHTML = this.renderSelectedEpisode(ep);
        }
        this.updateSeasonsBrowserState();
        if (options.scroll !== false) this.scrollBrowserSelectionIntoView('.episode-chart', '.episode-column.is-selected');
    }

    async navigateSeasonEpisode(direction) {
        const index = this.seasonsBrowserEpisodes?.findIndex(ep => Number(ep.episodeNumber) === this.seasonsBrowserEpisode) ?? -1;
        if (index < 0) return;
        const delta = direction === 'prev' ? -1 : 1;
        const ep = this.seasonsBrowserEpisodes[index + delta];
        if (ep) this.selectSeasonEpisode(ep.episodeNumber);
        else {
            const seasonIndex = this.seasonsBrowserSeasons.findIndex(season => season.number === this.seasonsBrowserSeason);
            const nextSeason = this.seasonsBrowserSeasons[seasonIndex + delta];
            if (!nextSeason) return;
            await this.handleSeasonPillSelect(nextSeason.number);
            if (this.seasonsBrowserEpisodes?.length && this.seasonsBrowserSeason === nextSeason.number) {
                const boundaryEpisode = delta < 0 ? this.seasonsBrowserEpisodes.at(-1) : this.seasonsBrowserEpisodes[0];
                this.selectSeasonEpisode(boundaryEpisode.episodeNumber);
            }
        }
        document.querySelector(`.episode-detail-nav[data-direction="${direction}"]`)?.focus();
    }

    scrollBrowserSelectionIntoView(containerSelector, itemSelector) {
        const container = document.querySelector(containerSelector), item = container?.querySelector(itemSelector);
        if (!container || !item) return;
        const left = item.offsetLeft - container.offsetLeft;
        if (left < container.scrollLeft || left + item.offsetWidth > container.scrollLeft + container.clientWidth) {
            container.scrollTo?.({ left: Math.max(0, left - container.clientWidth / 2 + item.offsetWidth / 2), behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
    }

    updateEpisodeChartScrollControls() {
        const chart = document.querySelector('.episode-chart');
        if (!chart) return;
        const overflows = chart.scrollWidth > chart.clientWidth + 1;
        document.querySelectorAll('.episode-chart-scroll').forEach(button => {
            button.hidden = !overflows || (button.dataset.direction === 'prev' ? chart.scrollLeft <= 1 : chart.scrollLeft + chart.clientWidth >= chart.scrollWidth - 1);
        });
    }

    handleSeasonsBrowserKeydown(event) {
        const tab = event.target?.closest?.('.season-tab, .episode-column');
        if (!tab) return;
        const parent = tab.parentElement;
        const tabs = [...parent.querySelectorAll('[role="tab"]')];
        const index = tabs.indexOf(tab);
        const next = { ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(tabs.length - 1, index + 1), Home: 0, End: tabs.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const target = tabs[next];
        target?.focus();
        if (target?.classList.contains('season-tab')) void this.handleSeasonPillSelect(Number(target.dataset.seasonNumber));
        else if (target) this.selectSeasonEpisode(Number(target.dataset.episodeNumber));
    }

    updateSeasonsBrowserState() {
        const season = this.seasonsBrowserSeasons?.find(item => item.number === this.seasonsBrowserSeason);
        const episodes = this.seasonsBrowserEpisodes || [];
        document.querySelectorAll('.episode-column').forEach(column => {
            const ep = episodes.find(item => Number(item.episodeNumber) === Number(column.dataset.episodeNumber));
            if (!ep) return;
            const state = this.getBrowserEpisodeState(ep);
            const selected = Number(ep.episodeNumber) === this.seasonsBrowserEpisode;
            column.classList.toggle('is-selected', selected);
            column.setAttribute('aria-selected', String(selected));
            column.tabIndex = selected ? 0 : -1;
            for (const marker of ['watched', 'resume', 'rated', 'playing']) {
                const mark = column.querySelector(`[data-marker="${marker}"]`);
                if (mark) mark.hidden = !state[marker];
            }
        });
        document.querySelectorAll('.season-tab').forEach(tab => {
            const metadata = this.seasonsBrowserSeasons?.find(item => item.number === Number(tab.dataset.seasonNumber));
            const data = this.seasonsBrowserCache?.get(Number(tab.dataset.seasonNumber));
            const stats = this.getSeasonCompletionStats({ ...metadata, ...(data?.episodes ? { episodes: data.episodes } : {}) });
            const label = tab.querySelector('.season-tab-progress');
            if (label) label.textContent = stats.completedCount ? ` · ${stats.completedCount}/${stats.totalReleasedCount}` : '';
        });
        const ep = episodes.find(item => Number(item.episodeNumber) === this.seasonsBrowserEpisode);
        const card = document.querySelector('.episode-detail');
        if (ep && card) {
            const state = this.getBrowserEpisodeState(ep);
            const badges = card.querySelector('.episode-badges');
            if (badges) badges.innerHTML = this.renderBrowserEpisodeBadges(ep, state);
            const play = card.querySelector('[data-action="play-episode"]');
            if (play) {
                play.textContent = state.playing ? '■ Смотрю' : state.resume ? '▶ Продолжить' : '▶ Смотреть';
                play.dataset.timestamp = String(state.resume ? Number(this.currentProgressRecord?.timestamp) || 0 : 0);
                play.classList.toggle('is-resume', state.resume || state.playing);
            }
            const watched = card.querySelector('[data-action="toggle-episode-watched"]');
            if (watched) {
                watched.classList.toggle('is-watched', state.watched);
                watched.setAttribute('aria-pressed', String(state.watched));
                watched.setAttribute('aria-label', state.watched ? 'Снять отметку просмотра' : 'Отметить просмотренной');
            }
            const bar = card.querySelector('.episode-progress');
            if (bar) {
                const percent = state.resume && Number(this.currentProgressRecord?.duration) > 0
                    ? Math.min(100, Math.max(0, Number(this.currentProgressRecord.timestamp) / Number(this.currentProgressRecord.duration) * 100)) : 0;
                bar.hidden = !percent;
                bar.setAttribute('aria-valuenow', percent.toFixed(1));
                const fill = bar.querySelector('span');
                if (fill) fill.style.width = `${percent.toFixed(1)}%`;
            }
        }
        const banner = document.querySelector('.season-browser-continue');
        if (banner && season) {
            const markup = this.renderSeasonsContinueBanner(this.selectedMovie, this.currentProgressRecord, this.currentWatchTarget, this.seasonsBrowserSeasons);
            if (banner.innerHTML !== markup) banner.innerHTML = markup;
        }
        this.updateSeriesEpisodeRatingUI();
    }

    updateActiveEpisodePlayingState(selection) {
        this.seasonsBrowserPlayingSelection = selection;
        const matchesPage = selection && (!selection.kinopoiskId || Number(selection.kinopoiskId) === Number(this.selectedMovie?.kinopoiskId));
        if (matchesPage && Number(selection.seasonNumber) === this.seasonsBrowserSeason
            && Number(selection.episodeNumber) !== this.seasonsBrowserEpisode) {
            this.selectSeasonEpisode(Number(selection.episodeNumber), { scroll: false });
        } else this.updateSeasonsBrowserState();
    }

    async refreshSeasonsProgress() {
        const movie = this.selectedMovie;
        if (movie && typeof isSeriesMedia === 'function' && !isSeriesMedia(movie)) {
            // A film has no seasons, only the hero's «Продолжить с …».
            return this.loadFilmResumeState(movie);
        }
        if (!movie || typeof isSeriesMedia !== 'function' || !isSeriesMedia(movie)) return;
        const pageContext = this.capturePageContext(movie);
        if (movie.kinopoiskId) {
            try {
                const [progress, history] = await Promise.all([
                    this.progressService ? this.progressService.getProgress(movie.kinopoiskId) : Promise.resolve(null),
                    this.episodeHistoryService ? this.episodeHistoryService.getHistory(movie.kinopoiskId) : Promise.resolve({})
                ]);
                if (!this.isPageContextCurrent(pageContext)) return;
                this.currentProgressRecord = progress;
                this.currentEpisodeHistory = history || {};
                this.currentWatchTarget = this.resolveWatchTarget(movie, progress);
            } catch (error) {
                if (!this.isPageContextCurrent(pageContext)) return;
                console.warn('[MovieDetails] Failed to refresh seasons progress and history:', error);
            }
        }
        this.updateSeasonsBrowserState();
        this.updateEpisodeChartScrollControls();
        this.patchHeroEpisodeCard(movie);
    }

}

// A position under a minute is a start, not a place to come back to: the hero keeps
// «Смотреть» for a film and offers no «С начала»; the player's resume hint shows it as long.
MovieDetailsManager.HERO_RESUME_MIN_S = 60;
MovieDetailsManager.RESUME_HINT_MS = 6000;

// Torrent workspace methods live in TorrentSourcePanel.js (loaded before
// this module); see that file for the ownership note.
if (typeof installMovieDetailsTorrentPanel === 'function') {
    installMovieDetailsTorrentPanel(MovieDetailsManager);
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] TorrentSourcePanel.js is not loaded; torrent sources are unavailable');
}
if (typeof installMovieDetailsWatchRoomPanel === 'function') {
    installMovieDetailsWatchRoomPanel(MovieDetailsManager);
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] WatchRoomPanel.js is not loaded; watch rooms are unavailable');
}
if (typeof window.installMovieDetailsWatchEntry === 'function') {
    window.installMovieDetailsWatchEntry(MovieDetailsManager);
}
if (typeof installMovieDetailsMetaRenderer === 'function') {
    installMovieDetailsMetaRenderer(MovieDetailsManager);
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] MetaRenderer.js is not loaded; movie metadata cannot render');
}
if (typeof installMovieDetailsUserRatings === 'function') {
    installMovieDetailsUserRatings(MovieDetailsManager, () => ({ getRatingIconMarkup, createAppError, getRatingTheme }));
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] UserRatingsPanel.js is not loaded; user ratings and reviews are unavailable');
}

// Initialize when DOM is loaded in browser
if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', () => {
        new MovieDetailsManager();
    });
}

// Alias for compatibility
if (typeof window !== 'undefined') {
    window.MovieDetailsManager = MovieDetailsManager;
}
const MEDIA_PLAYER_TORRENT_SOURCE = 'mediaplayer:torrent';
// How long verifyFrameSiteReachable waits before leaving a slow site to its frame.
const FRAME_SITE_CHECK_MS = 10000;
// Episode picker: long seasons are browsed in ranges and searchable by number.
const PICKER_EPISODE_RANGE_SIZE = 100;
const PICKER_EPISODE_SEARCH_MIN_COUNT = 24;
