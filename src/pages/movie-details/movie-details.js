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

// Installers read this when they run, so it is declared before them.
const MEDIA_PLAYER_TORRENT_SOURCE = 'mediaplayer:torrent';

// Services, configs, and parsers are loaded as deferred scripts in movie-details.html (classic global contract)
// SkipSegmentsService.js and SpotifyService.js are lazy-loaded via LazyLoader when needed

/**
 * MovieDetailsManager - Controller for the movie details page
 * Handles movie details display, rating, and video playback
 * Migrated from SearchManager in search.js
 */
class MovieDetailsManager {
    // Mirrors the shortcuts content-scripts/player-cleaner.js handles in the frame.
    static PLAYER_SHORTCUT_KEYS = new Set([' ', 'k', 'j', 'l', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'f', 'm', 'c', 'n', 's', 'e', '<', '>', '?']);
    /** A letter shortcut by its key on the keyboard, so it works in the Russian layout too. */
    static playerShortcutKey(event) {
        const letter = /^Key([A-Z])$/.exec(String(event?.code || ''))?.[1]?.toLowerCase();
        if (letter && MovieDetailsManager.PLAYER_SHORTCUT_KEYS.has(letter) && !event.shiftKey) return letter;
        return String(event?.key || '').toLowerCase();
    }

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
                        // Compatibility mirror for legacy scripts
                        this.currentEpisode = selection.episodeNumber;
                    }
                    this.notifySkipSegmentsEpisode(selection);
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
                this.hidePlayerRatingPrompt?.();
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
        // The viewer's marks for the history cards, read once per title.
        this.historyMarks = null;
        this.trailerService = new TrailerParsingService();
        this.seasonsService = new SeasonsParsingService();
        this.skipSegmentsService = null; // Lazy-loaded on the player's first request
        this.skipSegmentsEpisodeKey = null;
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
            watchRoomTogetherBtn: document.getElementById('watchRoomTogetherBtn'),
            torrentDownloadPillGroup: document.getElementById('torrentDownloadPillGroup'),
            torrentDownloadPill: document.getElementById('torrentDownloadPill'),
            torrentDownloadPillLabel: document.getElementById('torrentDownloadPillLabel'),
            torrentDownloadPopover: document.getElementById('torrentDownloadPopover'),
            torrentDownloadPopoverTitle: document.getElementById('torrentDownloadPopoverTitle'),
            torrentDownloadPopoverBar: document.getElementById('torrentDownloadPopoverBar'),
            torrentDownloadPopoverMeta: document.getElementById('torrentDownloadPopoverMeta'),
            torrentDownloadPopoverPause: document.getElementById('torrentDownloadPopoverPause'),
            torrentDownloadPopoverFilm: document.getElementById('torrentDownloadPopoverFilm'),
            torrentDownloadPillRing: document.getElementById('torrentDownloadPillRing'),
            torrentPrepCard: document.getElementById('torrentPrepCard'),
            torrentPrepSteps: document.getElementById('torrentPrepSteps'),
            torrentPrepNote: document.getElementById('torrentPrepNote'),
            watchRoomTogetherLabel: document.getElementById('watchRoomTogetherLabel'),
            watchRoomPanelHint: document.getElementById('watchRoomPanelHint'),
            watchRoomPanelTitle: document.getElementById('watchRoomPanelTitle'),
            playerStage: document.getElementById('playerStage'),
            watchRoomStatus: document.getElementById('watchRoomStatus'),

            // Auto-Next Prompt Overlay (Phase 3G)
            playerAutoNextPrompt: document.getElementById('playerAutoNextPrompt'),
            playerAutoNextCountdown: document.getElementById('playerAutoNextCountdown'),
            playerAutoNextTargetTitle: document.getElementById('playerAutoNextTargetTitle'),
            playerAutoNextPlayBtn: document.getElementById('playerAutoNextPlayBtn'),
            playerAutoNextCancelBtn: document.getElementById('playerAutoNextCancelBtn'),
            playerResumeHint: document.getElementById('playerResumeHint'),
            playerRatingPrompt: document.getElementById('playerRatingPrompt'),
            playerRatingEyebrow: document.getElementById('playerRatingEyebrow'),
            playerRatingSubject: document.getElementById('playerRatingSubject'),
            playerRatingScale: document.getElementById('playerRatingScale'),
            playerRatingHint: document.getElementById('playerRatingHint'),
            playerRatingReviewBtn: document.getElementById('playerRatingReviewBtn'),
            playerRatingCloseBtn: document.getElementById('playerRatingCloseBtn'),

            // Trailer Modal (Independent)
            trailerModal: document.getElementById('trailerModal'),
            trailerContainer: document.getElementById('trailerContainer'),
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
            this.elements.minimizeVideoBtn.addEventListener('click', () => this.toggleMiniPlayer());
        }
        if (this.elements.watchRoomControls) {
            // Capture the action before a stale page-level listener can handle
            // the same click as a different room action after an extension reload.
            this.elements.watchRoomControls.addEventListener('click', (event) => this.handleWatchRoomAction(event), true);
        }
        if (this.elements.watchRoomTogetherBtn) {
            this.elements.watchRoomTogetherBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                this.toggleWatchRoomPanel();
            });
            document.addEventListener('pointerdown', (event) => {
                const panel = this.elements.watchRoomControls;
                if (!panel || panel.hidden || panel.contains(event.target) || this.elements.watchRoomTogetherBtn.contains(event.target)) return;
                this.toggleWatchRoomPanel(false);
            });
            this.elements.watchRoomControls?.addEventListener('keydown', (event) => {
                if (event.key !== 'Escape') return;
                // The page's dialog stack listens further up and would close the player too.
                event.preventDefault();
                event.stopPropagation();
                if (!this.closeWatchRoomInvite({ restoreFocus: true })) {
                    this.toggleWatchRoomPanel(false);
                    this.elements.watchRoomTogetherBtn.focus();
                }
            });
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
                // A new source starts with the title bar shown; its player hides it again
                // (PLAYER_CONTROLS_VISIBILITY), a frame without our controls never does.
                if (this.elements.videoContainer.getAttribute('data-source-state') !== 'ready') {
                    this.elements.playerStage?.classList.remove('is-quiet');
                }
                // A ready player is the earliest moment a saved watch room
                // can be rejoined after a reload or an invite hand-off.
                if (this.elements.videoContainer.getAttribute('data-source-state') === 'ready') {
                    void this.resumeWatchRoomIfPending?.();
                }
            }).observe(this.elements.videoContainer, { attributes: true, attributeFilter: ['data-source-state'] });
        }
        if (this.elements.videoPlayerModal) {
            this.elements.videoPlayerModal.addEventListener('mousedown', (e) => {
                // A click beside the picture is «Свернуть»: the mini window in the corner keeps
                // playing (mockup); the old paused bar is left for picture-in-picture only.
                if (e.target === this.elements.videoPlayerModal && !this.getPlayerModal().isMinimized?.()) {
                    void this.minimizePlayer(false, { mini: true });
                }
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
        if (this.elements.torrentDownloadPill) {
            this.elements.torrentDownloadPill.addEventListener('click', (event) => {
                event.stopPropagation();
                this.syncTorrentDownloadPill();
                this.toggleTorrentDownloadPopover();
            });
            this.elements.torrentDownloadPopover?.addEventListener('click', (event) => {
                const action = event.target.closest('[data-torrent-pill-action]')?.dataset.torrentPillAction;
                if (action) void this.handleTorrentDownloadPillAction(action);
            });
            document.addEventListener('pointerdown', (event) => {
                const group = this.elements.torrentDownloadPillGroup;
                if (group && !group.contains(event.target)) this.toggleTorrentDownloadPopover(false);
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
                // «Кинозал»: the three releases or all of them; the preparation card steps aside.
                const view = event.target.closest('[data-torrent-view]');
                if (view) {
                    this.setTorrentPanelView(view.getAttribute('data-torrent-view'), { tab: view.getAttribute('data-torrent-view-tab') });
                    return;
                }
                if (event.target.closest('[data-torrent-prep-other]')) {
                    this.dismissTorrentPrep();
                    return;
                }
                const later = event.target.closest('[data-torrent-later]');
                if (later) {
                    void this.downloadTorrentForLater(later.getAttribute('data-torrent-later'));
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
        // A saved rating can move the film to «Просмотрено» (RatingService.applyBookmarkRule).
        window.addEventListener('bookmarks:changed', event => {
            const id = Number(event.detail?.movieId);
            if (id && id === Number(this.selectedMovie?.kinopoiskId)) void this.updateButtonStates();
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
            } else if (action === 'retry-similar') {
                this.retrySimilar();
            } else if (action === 'toggle-hide-watched-similar') {
                this.toggleHideWatchedSimilar();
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
            } else if (action === 'scroll-rail') {
                this.scrollRail(actionBtn);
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

            if (e.target.closest?.('.hero-download-btn')) {
                e.stopPropagation();
                if (this.selectedMovie) void this.openHeroTorrent();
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

        const cleanupOnLeave = () => {
            this.invalidatePageGeneration();
            try { this.destroyPlayer?.(); } catch { /* ignore */ }
            try { window.movieAmbientLight?.destroy?.(); } catch { /* ignore */ }
            try { this.railResizeObserver?.disconnect?.(); } catch { /* ignore */ }
            try { this.videoContainerObserver?.disconnect?.(); } catch { /* ignore */ }
            try {
                if (this.broadcastLock?.timer) clearInterval(this.broadcastLock.timer);
                this.broadcastLock?.observer?.disconnect?.();
            } catch { /* ignore */ }
            try { this.resetPlayerRegistry?.(); } catch { /* ignore */ }
        };
        window.addEventListener('beforeunload', () => this.invalidatePageGeneration());
        window.addEventListener('pagehide', cleanupOnLeave, { once: true });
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
            if (window.parent !== window && event.source === window.parent && event.origin === window.location.origin && type === 'BROADCAST_STATE') {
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

        if (!this.broadcastLock) this.loadCardRatingsSnapshot();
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
            if (!this.broadcastLock && await this.openSupersedingFilm(movieId, speculativeMovie)) return;
            // In «Эфир» broadcast mode the page behind the player is hidden: if we already
            // have cached movie metadata, start resolving and mounting the player immediately
            // instead of waiting for full page details, reviews and cast fetches.
            if (this.broadcastLock && cachedLoaded && speculativeMovie) {
                this.selectedMovie = speculativeMovie;
                if (this.broadcastEpisode) this.hydrateBroadcastSelection(speculativeMovie);
                this.initPlayerRegistry();
                this.preloadAllPlayers(movieId);
                void this.probeSourceAvailability(movieId);
                void this.loadMovieById(movieId, false, true, {
                    prefetchedCachedMovie: speculativeMovie,
                    prefetchedCacheResolved: true,
                    forceRefresh: clearMovieCache
                }).catch(() => {});
                if (autoplay) void this.handleWatchClick();
                this.perf?.complete();
                return;
            }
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
                // `&season=S&episode=E` opens that episode; without them (or with a wrong one) «Смотреть» resumes.
                const episodeRoute = this.episodeRouteFrom(urlParams, this.selectedMovie);
                if (this.broadcastLock) {
                    void (episodeRoute ? this.playEpisodeRoute(episodeRoute) : this.handleWatchClick());
                } else {
                    setTimeout(() => (episodeRoute ? this.playEpisodeRoute(episodeRoute) : this.handleWatchClick()), 500);
                }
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

    /**
     * The search found no single title: the person picks one from Kinopoisk's
     * results, and the choice is saved for this card.
     * @returns {Promise<boolean>} whether a title was chosen and opened
     */
    async resolveHomeRouteByChoice(item) {
        if (typeof HomeMatchPicker === 'undefined' || typeof HomeMovieNavigationService === 'undefined') return false;
        const navigation = new HomeMovieNavigationService({
            kinopoiskService: firebaseManager.getKinopoiskService()
        });
        const choice = await HomeMatchPicker.choose({
            title: item.name,
            originalTitle: item.alternativeName,
            year: item.year,
            loadCandidates: () => navigation.htmlSearchService?.searchMovieCandidates?.(item.searchTitle || item.name || item.alternativeName)
        });
        const kinopoiskId = choice ? await navigation.rememberChoice(item, choice) : null;
        if (!kinopoiskId) return false;
        this.replaceWithCanonicalHomeRoute(item, kinopoiskId);
        this.showHomeResolutionState(choice.title || item.name);
        await this.loadMovieById(kinopoiskId, false, false);
        this.initPlayerRegistry();
        if (this.selectedMovie) {
            this.preloadAllPlayers(kinopoiskId);
            this.perf?.complete();
            this.startPendingTorrentDownloadRoute?.();
        }
        return true;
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
            // A card that showed «КП —» before the title was found asks again next time.
            void resolver.forgetCardRatings?.(item);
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
            if (error?.code === 'KINOPOISK_NOT_FOUND' && await this.resolveHomeRouteByChoice(item)) return;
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
                this.patchHistorySection(movie);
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
     * Late frames reach the «Видео и кадры» block without a full re-render.
     */
    updateFramesSection(movie) {
        if (!movie) return;
        this.updateMediaFrames?.(movie);
        this.scheduleRailNavSync();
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
                ? await this.perf.trackRequest('FRAMES', { purpose: 'movie-images' }, () => kinopoiskService.getMovieImages(movieId, { limit: 60 }))
                : await kinopoiskService.getMovieImages(movieId, { limit: 60 });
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
        // Admin-only, so a quiet square beside «Оценить»; the words live in its name and tooltip.
        return `<button class="btn btn-secondary btn-lg announce-movie-btn" type="button" data-movie-id="${id}" aria-label="Анонсировать в Telegram" title="Анонсировать в Telegram"><span class="btn-icon"><svg data-icon="SEND" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 3L11.4 17L9 11L3 8.6Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M17 3L11.4 17L9 11Z"/></svg></span></button>`;
    }

    patchAdminControl(isAdmin, pageContext) {
        if (!this.isPageContextCurrent(pageContext) || !this.authVerified) return;
        const actions = this.elements.movieDetailsContainer?.querySelector('.hero-secondary-actions');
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
        this.setupRelatedRails(this.elements.movieDetailsContainer);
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
            // Kinopoisk counts votes before it shows a rating: with votes and no rating
            // the rating is still forming, which is not the same as «no rating».
            const forming = provider === 'kp' && rating <= 0 && votes > 0;
            body = `<span class="rating-label">${label}</span>
                ${rating > 0
                    ? `<span class="rating-value"${countUp}>${valueText}</span>`
                    : forming
                        ? `<span class="rating-value rating-value--forming" title="${this.escapeHtml(i18n.get('movie_details.kp_forming_hint') || 'Недостаточно оценок: Кинопоиск ещё не показывает рейтинг')}">${this.escapeHtml(i18n.get('movie_details.kp_forming') || 'Формируется')}</span>`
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
        const resolveImg = (url, tmdbOriginalSize = null) => {
            if (typeof url !== 'string' || !url) return '';
            let out = tmdbOriginalSize && url.includes('image.tmdb.org/t/p/original/')
                ? url.replace('/t/p/original/', `/t/p/${tmdbOriginalSize}/`)
                : url;
            if (typeof Utils !== 'undefined' && typeof Utils.resolveTmdbImageUrl === 'function') {
                out = Utils.resolveTmdbImageUrl(out);
            }
            return out;
        };
        const posterUrl = resolveImg(movie.posterUrl, 'w500') || '/src/shared/assets/icons/app/icon48.png';
        const posterFallbackUrl = movie.posterFallbackUrl && movie.posterFallbackUrl !== movie.posterUrl
            ? movie.posterFallbackUrl
            : '';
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

        const rawBackdropUrl = movie.backdropUrl || movie.backdrop || '';
        const backdropUrl = resolveImg(rawBackdropUrl, 'w1280');
        const backdropFallbackUrl = movie.backdropFallbackUrl && movie.backdropFallbackUrl !== rawBackdropUrl
            ? movie.backdropFallbackUrl
            : '';
        const hasBackdrop = Boolean(backdropUrl && typeof backdropUrl === 'string' && backdropUrl.startsWith('http'));
        // Without a backdrop the poster itself tints the hero, so the page keeps the title's colour.
        const ambientPosterUrl = !hasBackdrop && /^https?:/.test(String(posterUrl)) ? posterUrl : '';

        const hasShortDesc = this.shouldRenderShortDescription(movie.shortDescription, description);
        const shortDescToRender = hasShortDesc ? movie.shortDescription.trim() : '';
        
        const isEnglish = i18n.currentLocale === 'en';
        const movieName = (isEnglish && movie.alternativeName) ? movie.alternativeName : (movie.name || i18n.get('movie_card.unknown_movie'));
        const movieAltName = (isEnglish && movie.alternativeName) ? movie.name : (movie.alternativeName || '');
        
        const isFavorite = userRating?.isFavorite === true;
        const isWatching = bookmarkStatus === 'watching';
        const isWatched = bookmarkStatus === 'watched' || bookmarkStatus === 'favorite';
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

        const logoUrl = resolveImg(movie.logoUrl || '', 'w500');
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
                    <img src="${this.escapeHtml(backdropUrl)}" alt="" class="movie-detail-hero-backdrop-img" data-fallback="backdrop"${backdropFallbackUrl ? ` data-fallback-src="${this.escapeHtml(backdropFallbackUrl)}"` : ''} loading="eager" decoding="async">
                    <div class="movie-detail-hero-backdrop-overlay"></div>
                </div>` : ambientPosterUrl ? `
                <div class="movie-detail-hero-backdrop movie-detail-hero-backdrop--poster" aria-hidden="true">
                    <img src="${this.escapeHtml(ambientPosterUrl)}" alt="" class="movie-detail-hero-backdrop-img" loading="eager" decoding="async">
                    <div class="movie-detail-hero-backdrop-overlay"></div>
                </div>` : ''}
                <div class="movie-detail-header">
                    <div class="movie-detail-poster-container">
                        ${/^https?:/.test(String(posterUrl)) ? `<img src="${this.escapeHtml(posterUrl)}" alt="" class="movie-detail-poster-glow" data-fallback="poster-glow" aria-hidden="true" decoding="async">` : ''}
                        <img src="${this.escapeHtml(posterUrl)}" alt="${this.escapeHtml(movieName)}" class="movie-detail-page-poster" data-fallback="detail"${posterFallbackUrl ? ` data-fallback-src="${this.escapeHtml(posterFallbackUrl)}"` : ''} decoding="async" fetchpriority="high">
                        <div class="movie-poster-placeholder" style="display: none;"><svg data-icon="FILM" aria-hidden="true" width="40" height="40" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg></div>
                        

                        <div class="movie-detail-ratings-container" data-rendered-ratings="${this.escapeHtml(this.providerRatingsRenderKey(movie, knownRatings, ratingsPending))}">
                            ${initialProviderRatingsMarkup}
                        </div>
                        
                        <div class="movie-actions-container">
                            ${this.renderHeroWatchButtons(movie)}
                            <div class="hero-secondary-actions">
                            <button class="btn btn-secondary btn-lg rate-movie-btn" data-movie-id="${movie.kinopoiskId}"${typeof isSeriesMedia === 'function' && isSeriesMedia(movie) && !(Number(movie.kinopoiskId) > 0) ? ` disabled aria-disabled="true" title="${this.escapeHtml(i18n.get('movie_details.series_rating_disabled_hint'))}"` : ''}>
                                <span class="btn-icon"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg></span>
                                <span class="rate-movie-label">${i18n.get('movie_details.rate_title')}</span>
                            </button>
                            ${this.isAdmin && this.authVerified ? this.renderAnnounceButton(movie.kinopoiskId) : ''}
                            </div>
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
                                        <div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.year')}</span><span class="meta-value">${this.escapeHtml(year)}</span></div>
                                        ${statusLabel ? `<div class="meta-item meta-item-status"><span class="meta-label">${this.metaLabel('movie_details.meta.status')}</span><span class="meta-value status-badge status-badge--${statusBadgeClass}">${this.escapeHtml(statusLabel)}</span></div>` : ''}
                                        ${tmdbRating > 0 ? `
                                        <div class="meta-item meta-item--tmdb">
                                            <span class="meta-label">${this.metaLabel('movie_details.meta.tmdb_rating')}</span>
                                            <span class="meta-value meta-value--tmdb">
                                                <strong class="meta-tmdb-score">${parseFloat(tmdbRating.toFixed(1))}</strong>
                                                ${tmdbVotes > 0 ? `<span class="meta-tmdb-separator">·</span><span class="meta-tmdb-votes">${i18n.get('movie_details.votes_count').replace('{count}', this.formatVotes(tmdbVotes))}</span>` : ''}
                                            </span>
                                        </div>` : ''}
                                        ${localizedCountries ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.country')}</span><span class="meta-value">${this.escapeHtml(localizedCountries)}</span></div>` : ''}
                                        ${productionCompaniesHtml ? `<div class="meta-item meta-item--companies"><span class="meta-label">${this.metaLabel('movie_details.meta.studios')}</span><span class="meta-value">${productionCompaniesHtml}</span></div>` : ''}
                                        ${localizedGenres ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.genre')}</span><span class="meta-value">${this.escapeHtml(localizedGenres)}</span></div>` : ''}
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
                                        ${premiereRussiaStr ? `<div class="meta-item"><span class="meta-label">${this.metaLabel('movie_details.meta.premiere_russia')}</span><span class="meta-value">${this.escapeHtml(premiereRussiaStr)}</span></div>` : ''}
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
                    ${this.renderMediaSection?.(movie, primaryTrailerKey) ?? ''}
                    ${this.renderHistorySection(movie)}
                    ${this.renderRecommendationsSectionPlaceholder(movie)}
                    <hr class="md-section-divider" aria-hidden="true">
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
                                data-collection-id="${this.escapeHtml(col.id)}">
                            <span class="mc-menu-item-icon">${iconHtml}</span>
                            <span class="mc-menu-item-text" style="${isInCollection ? 'font-weight: 500;' : ''}">${this.escapeHtml(col.name)}</span>
                            ${isInCollection ? '<span class="mc-collection-check" style="margin-left: auto; font-weight: bold; color: var(--accent-color, #4CAF50);"><svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg></span>' : ''}
                        </button>
                    `;
                }).join('')}
            </div>
        `;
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
        this.historyMarks = null;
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
        stack.register('player-rating-prompt', {
            order: 75,
            stopPropagation: true,
            isOpen: () => this.isVideoPlayerShown() && this.elements?.playerRatingPrompt?.hidden === false,
            close: () => this.dismissPlayerRatingPrompt?.()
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
                    const isFavorite = bookmark?.isFavorite === true || bookmark?.status === 'favorite';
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

            // The heart is a mark on top of the status; a film without a bookmark becomes watched.
            const bookmark = await favoriteService.setFavorite(this.currentUser.uid, { ...movie, movieId }, !currentStatus);
            void this.updateButtonStates(bookmark || null);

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

    getDetailPosterFallbacks(movie, failedUrl) {
        const candidates = [];
        const failed = String(failedUrl || '').trim();
        const failedIsTmdb = /^https?:\/\/image\.tmdb\.org\//i.test(failed);

        const previewUrl = typeof movie?.posterPreviewUrl === 'string' ? movie.posterPreviewUrl.trim() : '';
        if (/^https?:\/\//i.test(previewUrl) && previewUrl !== failed && (!failedIsTmdb || !/^https?:\/\/image\.tmdb\.org\//i.test(previewUrl))) {
            candidates.push(previewUrl);
        }

        const kinopoiskId = Number(movie?.kinopoiskId || movie?.id);
        if (Number.isSafeInteger(kinopoiskId) && kinopoiskId > 0) {
            candidates.push(
                `https://st.kp.yandex.net/images/film_big/${kinopoiskId}.jpg`,
                `https://st.kp.yandex.net/images/film_iphone/iphone360_${kinopoiskId}.jpg`
            );
        }

        return candidates.filter((url, idx) => url && url !== failed && candidates.indexOf(url) === idx);
    }

    setupImageErrorHandlers() {
        document.addEventListener('error', (event) => {
            if (event.target.tagName === 'IMG' && event.target.hasAttribute('data-fallback')) {
                const img = event.target;
                if (typeof Utils !== 'undefined' && typeof Utils.tryRecoverImageError === 'function' && Utils.tryRecoverImageError(img)) {
                    return;
                }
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
                    
                } else if (type === 'franchise-poster') {
                    this.showSequelPlaceholder(img);
                } else if (type === 'detail') {
                    const failedUrl = img.currentSrc || img.getAttribute('src') || img.src || '';
                    const tried = img._triedPosterUrls || (img._triedPosterUrls = new Set());
                    if (failedUrl) tried.add(failedUrl);

                    const nextUrl = this.getDetailPosterFallbacks(this.selectedMovie, failedUrl)
                        .find(url => !tried.has(url));
                    const glow = img.parentElement?.querySelector?.('.movie-detail-poster-glow') || null;

                    if (nextUrl) {
                        tried.add(nextUrl);
                        img.referrerPolicy = 'no-referrer';
                        img.src = nextUrl;
                        if (glow) {
                            glow.referrerPolicy = 'no-referrer';
                            glow.style.display = '';
                            glow.src = nextUrl;
                        }
                        return;
                    }

                    img.style.display = 'none';
                    if (glow) glow.style.display = 'none';
                    const placeholder = img.nextElementSibling;
                    if (placeholder?.classList.contains('movie-poster-placeholder')) placeholder.style.display = 'flex';
                } else if (type === 'poster-glow') {
                    img.style.display = 'none';
                } else if (type === 'poster') {
                    img.style.display = 'none';
                    const placeholder = img.nextElementSibling;
                    if (placeholder?.classList.contains('movie-poster-placeholder')) placeholder.style.display = 'flex';
                } else if (type === 'backdrop') {
                    // Retry transient non-TMDB errors once; never re-hit blocked image.tmdb.org.
                    const isBlockedTmdb = img.src.includes('image.tmdb.org')
                        && typeof Utils !== 'undefined' && Utils.isTmdbImageDirectBlocked?.();
                    if (!img.dataset.backdropRetried && !img.dataset.tmdbProxied && !isBlockedTmdb && /^https?:/.test(img.src)) {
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

}

// A position under a minute is a start, not a place to come back to: the hero keeps
// «Смотреть» for a film and offers no «С начала»; the player's resume hint shows it as long.
MovieDetailsManager.HERO_RESUME_MIN_S = 60;
MovieDetailsManager.RESUME_HINT_MS = 6000;

// Method groups split out of this class (RelatedTitles.js and the rest, loaded before this
// module) install before the companions below, so those see them as class methods:
// WatchEntryPage.js wraps handleWatchClick, and the others refuse to redefine a name.
if (typeof installMovieDetailsRelatedTitles === 'function') {
    installMovieDetailsRelatedTitles(MovieDetailsManager);
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] RelatedTitles.js is not loaded; related titles cannot render');
}
if (typeof installMovieDetailsCreditsAndVideos === 'function') {
    installMovieDetailsCreditsAndVideos(MovieDetailsManager);
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] CreditsAndVideos.js is not loaded; credits, trailers and frames cannot render');
}
if (typeof installMovieDetailsSeasonsBrowser === 'function') {
    installMovieDetailsSeasonsBrowser(MovieDetailsManager);
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] SeasonsBrowser.js is not loaded; seasons are unavailable');
}
if (typeof installMovieDetailsEpisodeNavigation === 'function') {
    installMovieDetailsEpisodeNavigation(MovieDetailsManager);
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] EpisodeNavigation.js is not loaded; player episode navigation is unavailable');
}
if (typeof installMovieDetailsWatchActions === 'function') {
    installMovieDetailsWatchActions(MovieDetailsManager, () => ({ createAppError, MEDIA_PLAYER_TORRENT_SOURCE }));
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] WatchActions.js is not loaded; playback cannot start');
}
if (typeof installMovieDetailsPlayerSources === 'function') {
    installMovieDetailsPlayerSources(MovieDetailsManager, () => ({ MEDIA_PLAYER_TORRENT_SOURCE }));
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] PlayerSources.js is not loaded; player sources are unavailable');
}
if (typeof installMovieDetailsPlayerHost === 'function') {
    installMovieDetailsPlayerHost(MovieDetailsManager, () => ({ MEDIA_PLAYER_TORRENT_SOURCE }));
} else if (typeof window !== 'undefined' && window.document) {
    console.error('[MovieDetails] PlayerHost.js is not loaded; the player is unavailable');
}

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
