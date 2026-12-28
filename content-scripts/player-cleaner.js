// player-cleaner.js - Replaces third-party player UI with native video player
(function() {
    'use strict';
    // The locale module arrives a moment after the first texts are drawn.
    const pt = (key, fallback, params = {}) => window.PlayerLocale?.t(key, params, fallback)
        || fallback.replace(/\{(\w+)\}/g, (hole, name) => params[name] ?? hole);
    const playerLocaleReady = window.PlayerLocale
        ? window.PlayerLocale.init()
        : (typeof chrome !== 'undefined' && chrome.runtime?.getURL
            ? import(chrome.runtime.getURL('src/shared/services/player/PlayerLocale.js')).then(() => window.PlayerLocale?.init()).catch(() => false)
            : Promise.resolve(false));
    // hls.js (≈0.5 MB) serves only the hover preview: it is no longer injected into
    // every provider frame but loaded once, the first time a preview needs it.
    let frameHlsLoad = null;
    const loadFrameHls = () => {
        if (typeof Hls !== 'undefined') return Promise.resolve(Hls);
        frameHlsLoad ||= typeof chrome !== 'undefined' && chrome.runtime?.getURL
            ? import(chrome.runtime.getURL('src/shared/lib/hls.min.js'))
                .then(() => (typeof Hls !== 'undefined' ? Hls : null))
                .catch(() => null)
            : Promise.resolve(null);
        return frameHlsLoad;
    };

    // The product's icon set, 20px = 1:1. Drawings are written here by
    // scripts/icon-set/build.cjs; sizes come from the styles below.
    const PLAYER_ICONS = {
        play: '<svg data-icon="PLAY" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>',
        pause: '<svg data-icon="PAUSE" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.2 3H6.8A1.2 1.2 0 0 1 8 4.2V15.8A1.2 1.2 0 0 1 6.8 17H5.2A1.2 1.2 0 0 1 4 15.8V4.2A1.2 1.2 0 0 1 5.2 3ZM13.2 3H14.8A1.2 1.2 0 0 1 16 4.2V15.8A1.2 1.2 0 0 1 14.8 17H13.2A1.2 1.2 0 0 1 12 15.8V4.2A1.2 1.2 0 0 1 13.2 3Z"/></svg>',
        prev: '<svg data-icon="CHEVRON_LEFT" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>',
        next: '<svg data-icon="CHEVRON_RIGHT" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>',
        // «Следующая серия» in the row: a play triangle against a bar.
        nextEpisode: '<svg data-icon="SKIP" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M3 4.3C3 3.3 3.9 2.7 4.7 3.3L12.2 8.9C13 9.5 13 10.5 12.2 11.1L4.7 16.7C3.9 17.3 3 16.7 3 15.7ZM14.8 3H15.2A0.8 0.8 0 0 1 16 3.8V16.2A0.8 0.8 0 0 1 15.2 17H14.8A0.8 0.8 0 0 1 14 16.2V3.8A0.8 0.8 0 0 1 14.8 3Z"/></svg>',
        volumeHigh: '<svg data-icon="VOLUME_HIGH" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.4A3.8 3.8 0 0 1 13.6 12.6M15.8 4.6A7.6 7.6 0 0 1 15.8 15.4"/></svg>',
        volumeLow: '<svg data-icon="VOLUME_LOW" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.4A3.8 3.8 0 0 1 13.6 12.6"/></svg>',
        volumeMute: '<svg data-icon="VOLUME_MUTE" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.8L18 12.2M18 7.8L13.6 12.2"/></svg>',
        subtitles: '<svg data-icon="SUBTITLES" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5.5 4H14.5A2.5 2.5 0 0 1 17 6.5V13.5A2.5 2.5 0 0 1 14.5 16H5.5A2.5 2.5 0 0 1 3 13.5V6.5A2.5 2.5 0 0 1 5.5 4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 8H7M10 8H14M6 12H10M13 12H14"/></svg>',
        subtitlesOn: '<svg data-icon="SUBTITLES_FILLED" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5.5 4H14.5A2.5 2.5 0 0 1 17 6.5V13.5A2.5 2.5 0 0 1 14.5 16H5.5A2.5 2.5 0 0 1 3 13.5V6.5A2.5 2.5 0 0 1 5.5 4Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.5 4H14.5A2.5 2.5 0 0 1 17 6.5V13.5A2.5 2.5 0 0 1 14.5 16H5.5A2.5 2.5 0 0 1 3 13.5V6.5A2.5 2.5 0 0 1 5.5 4ZM6 7H7A1 1 0 0 1 8 8V8A1 1 0 0 1 7 9H6A1 1 0 0 1 5 8V8A1 1 0 0 1 6 7ZM10 7H14A1 1 0 0 1 15 8V8A1 1 0 0 1 14 9H10A1 1 0 0 1 9 8V8A1 1 0 0 1 10 7ZM6 11H10A1 1 0 0 1 11 12V12A1 1 0 0 1 10 13H6A1 1 0 0 1 5 12V12A1 1 0 0 1 6 11ZM13 11H14A1 1 0 0 1 15 12V12A1 1 0 0 1 14 13H13A1 1 0 0 1 12 12V12A1 1 0 0 1 13 11Z"/></svg>',
        pip:'<svg data-icon="PIP" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H5A2 2 0 0 1 3 14V6A2 2 0 0 1 5 4H15A2 2 0 0 1 17 6V8"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M12 10H16A2 2 0 0 1 18 12V15A2 2 0 0 1 16 17H12A2 2 0 0 1 10 15V12A2 2 0 0 1 12 10Z"/></svg>',
        pipActive: '<svg data-icon="PIP_EXIT" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5.5 4H14.5A2.5 2.5 0 0 1 17 6.5V13.5A2.5 2.5 0 0 1 14.5 16H5.5A2.5 2.5 0 0 1 3 13.5V6.5A2.5 2.5 0 0 1 5.5 4Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7 7H13A1 1 0 0 1 14 8V12A1 1 0 0 1 13 13H7A1 1 0 0 1 6 12V8A1 1 0 0 1 7 7Z"/></svg>',
        settings: '<svg data-icon="TUNE" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 6H11M15 6H17M13 4V8M3 14H5M9 14H17M7 12V16"/></svg>',
        fullscreen: '<svg data-icon="FULLSCREEN" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7V5A2 2 0 0 1 5 3H7M13 3H15A2 2 0 0 1 17 5V7M17 13V15A2 2 0 0 1 15 17H13M7 17H5A2 2 0 0 1 3 15V13"/></svg>',
        episodes: '<svg data-icon="LIST" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4 3.5A1.5 1.5 0 1 0 4 6.5A1.5 1.5 0 1 0 4 3.5ZM4 8.5A1.5 1.5 0 1 0 4 11.5A1.5 1.5 0 1 0 4 8.5ZM4 13.5A1.5 1.5 0 1 0 4 16.5A1.5 1.5 0 1 0 4 13.5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H17M9 10H17M9 15H17"/></svg>',
        close: '<svg data-icon="CLOSE" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg>',
        // Sections of the settings panel.
        sectionQuality: '<svg data-icon="QUALITY" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.5 4.5H15.5A2 2 0 0 1 17.5 6.5V13.5A2 2 0 0 1 15.5 15.5H4.5A2 2 0 0 1 2.5 13.5V6.5A2 2 0 0 1 4.5 4.5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 8V12M6 10H8.5M8.5 8V12M11.5 8V12H13A2 2 0 0 0 13 8Z"/></svg>',
        sectionVoiceover: '<svg data-icon="MICROPHONE" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 2.5H10A3 3 0 0 1 13 5.5V9.5A3 3 0 0 1 10 12.5H10A3 3 0 0 1 7 9.5V5.5A3 3 0 0 1 10 2.5Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2.5L10 12.5C11.66 12.5 13 11.16 13 9.5L13 5.5C13 3.84 11.66 2.5 10 2.5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.5 9.5A5.5 5.5 0 0 0 15.5 9.5M10 15V17.5"/></svg>',
        sectionEdition: '<svg data-icon="LIST" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4 3.5A1.5 1.5 0 1 0 4 6.5A1.5 1.5 0 1 0 4 3.5ZM4 8.5A1.5 1.5 0 1 0 4 11.5A1.5 1.5 0 1 0 4 8.5ZM4 13.5A1.5 1.5 0 1 0 4 16.5A1.5 1.5 0 1 0 4 13.5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H17M9 10H17M9 15H17"/></svg>',
        sectionSpeed: '<svg data-icon="SPEED" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3.5 13.5A6.5 6.5 0 1 1 16.5 13.5M10 13.5L13 9"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 11.9A1.6 1.6 0 1 0 10 15.1A1.6 1.6 0 1 0 10 11.9Z"/></svg>',
        sectionSubtitles: '<svg data-icon="SUBTITLES" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5.5 4H14.5A2.5 2.5 0 0 1 17 6.5V13.5A2.5 2.5 0 0 1 14.5 16H5.5A2.5 2.5 0 0 1 3 13.5V6.5A2.5 2.5 0 0 1 5.5 4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 8H7M10 8H14M6 12H10M13 12H14"/></svg>',
        sectionIntro: '<svg data-icon="SKIP_INTRO" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3.5 5.5L9.5 10L3.5 14.5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.5 5.5L16.5 10L10.5 14.5Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.5 5.5L16.5 10L10.5 14.5Z"/></svg>',
        sectionCredits: '<svg data-icon="TIMER" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 5A6 6 0 1 0 10 17A6 6 0 1 0 10 5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 8V11M10 2V4M15.6 4.6L16.4 5.4"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8 1H12A1 1 0 0 1 13 2V2A1 1 0 0 1 12 3H8A1 1 0 0 1 7 2V2A1 1 0 0 1 8 1Z"/></svg>',
        sectionSource: '<svg data-icon="SIGNAL" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 15.5V13.5M8 15.5V10.5M12 15.5V7.5M16 15.5V4.5"/></svg>',
        sectionAmbient: '<svg data-icon="AMBIENT" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 6H12A2 2 0 0 1 14 8V12A2 2 0 0 1 12 14H8A2 2 0 0 1 6 12V8A2 2 0 0 1 8 6Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 6L10 14L12 14C13.1 14 14 13.1 14 12L14 8C14 6.9 13.1 6 12 6L10 6Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 2.5V4M10 16V17.5M2.5 10H4M16 10H17.5"/></svg>',
        fullscreenExit: '<svg data-icon="FULLSCREEN_EXIT" width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 3V5A2 2 0 0 1 5 7H3M13 3V5A2 2 0 0 0 15 7H17M17 13H15A2 2 0 0 0 13 15V17M7 17V15A2 2 0 0 0 5 13H3"/></svg>'
    };

    // Subtitles on and off are two drawings of the set, not a recoloured path.
    const setSubtitlesButtonState = (button, isEnabled) => {
        const enabled = Boolean(isEnabled);
        if (button.dataset.subtitlesOn !== String(enabled)) {
            button.innerHTML = enabled ? PLAYER_ICONS.subtitlesOn : PLAYER_ICONS.subtitles;
            button.dataset.subtitlesOn = String(enabled);
        }
        button.setAttribute('aria-pressed', String(enabled));
        button.style.opacity = enabled ? '1' : '0.7';
    };


    // Only run if we are in an iframe (optional, but good practice since we expect to be embedded)
    if (window.self === window.top) {
        // Top level window
    } else {
        // Inside iframe
    }

    let observer = null;
    let attempts = 0;
    const MAX_ATTEMPTS = 100; // Increased attempts
    let currentVoiceoverOptions = []; // Shared state for voiceovers
    let currentEditionOptions = []; // Allplay's cuts of a film (translationMovieType)
    let permanentVideo = null; // Our single persistent video element
    let activePlaybackRetry = null;
    let activeRequestGuard = () => true;
    let activeWrapperListenerScope = null;
    let activeWrapper = null;
    let activeSubtitleAppearanceStyle = null;
    let activeSubtitleAppearanceWrapper = null;
    let activeSubtitleControlsDock = null;
    let activeSubtitleResizeObserver = null;
    let observerRoot = null;
    let pendingActiveEpisodeLabel = null; // Track clicked episode label
    let structuredPlaybackState = null; // Structured provider playback state (Phase 5B)
    let canonicalPickerRequested = false;
    // The host page's word on episode navigation for what is on screen:
    // { enabled, hasPrevious, hasNext }, the same state as its header arrows. Null
    // until it says anything (a provider page opened outside the extension never
    // does); from then on it decides the player's own arrows.
    let hostEpisodeNavigation = null;
    let refreshEpisodeNavigation = () => {};
    // The title's sources as the film page lists them ({ value, label, active }), for the
    // settings' «Источник» section. Only the film page sends it (PLAYER_SOURCE_LIST), so a
    // frame anywhere else has no such section.
    let hostSourceList = null;
    let refreshSourceSection = () => {};
    // «Запомнить выбор для этого сериала»: { enabled, series } from the film page
    // (PLAYER_REMEMBER_STATE). Null elsewhere: no switch, and the frame keeps dubs as before.
    let hostRememberChoice = null;
    let refreshRememberSwitch = () => {};
    // The player's own «next episode» arrow, for the skip controls' «Следующая серия».
    let nextEpisodeControl = () => null;
    // Shows or hides the row's «Серии» once the host says whether this series has a list.
    let syncEpisodesButton = () => {};
    // The film page's word on full screen (PLAYER_PRESENTATION): it goes there itself with the
    // whole stage, so its cards and lists stay over the picture and the next episode opens
    // without leaving it. Null until it says anything: a frame elsewhere has only its own.
    let hostFullscreen = null;
    let refreshFullscreen = () => {};
    const isFullscreen = () => hostFullscreen ?? Boolean(document.fullscreenElement);
    // The film page's word on the viewer's volume, one for every source, and on this title's speed
    // (PLAYER_LEVELS). Null until it says anything: a frame elsewhere keeps the volume in its own storage.
    let hostLevels = null;
    let applyHostLevels = () => {};
    const tellHostLevels = change => {
        if (hostLevels) Object.assign(hostLevels, change);
        postToHost({ type: 'PLAYER_LEVELS_SET', ...change });
    };
    /** The host page's episode list (E, «Серии»). */
    function openHostEpisodes() {
        if (hostEpisodeNavigation?.picker !== true || broadcastState) return false;
        closePanel(activeWrapper);
        postToHost({ type: 'PLAYER_EPISODE_PICKER_TOGGLE' });
        return true;
    }
    let providerContentErrorReported = false;
    let selectionOperationGeneration = 0;
    let nativeSelectionReportTimer = null;
    let nativeSelectionListenerInstalled = false;
    let nativeSelectionOperation = null;
    // «С начала» from the host page (PLAYER_RESTART): { seasonNumber, episodeNumber,
    // expiresAt, applied }. While it lasts no saved position is restored.
    let hostRestartRequest = null;
    // The place the host asked for (RESTORE_PROGRESS), and the address of the media that got it:
    // the place this frame kept itself is not used then.
    let hostResumeRequest = null;
    let hostPlacedSrc = null;
    const hostPlacePending = () => Boolean(hostResumeRequest) && Date.now() <= hostResumeRequest.expiresAt;
    let canonicalSelectionContext = null;
    let canonicalSelectionReady = false;
    let canonicalSelectionStabilizingUntil = 0;
    // The provider has been on the host's episode since the host last named one: it
    // applied the host's request or loaded that episode (noticeLoadedMenuEpisode).
    let canonicalSelectionConfirmed = false;
    // When the provider last applied the host's episode, and how many times since then a
    // load of another episode has been undone (noticeLoadedMenuEpisode).
    let canonicalSelectionAppliedAt = 0;
    let canonicalSelectionReapplies = 0;
    let lastNativeSelectionKey = null;
    let roomSyncSubscriptionId = null;
    let roomSyncTelemetryVideo = null;
    let roomSyncTelemetryDisposers = [];
    let lastRoomSyncTimeupdateAt = 0;
    // The room bridge is deliberately timeline-only. Do not add player
    // preferences (audio, subtitles, quality, volume, speed) to this protocol.
    const ROOM_SYNC_TIMELINE_ACTIONS = new Set(['play', 'pause', 'seek']);

    // Host commands come only from the extension page that embeds this
    // player. Provider pages and their ad frames share this window and must
    // not be able to drive the cleaner through postMessage.
    function isExtensionPageContext() {
        return window.location.protocol === 'chrome-extension:';
    }

    // The player's faces (approved mockup): Inter for text, Onest for titles. player.css declares
    // them on our pages; a provider frame gets the same files here. They are read as bytes, so a
    // provider's font-src policy cannot block them, and a failure leaves the system fallback.
    let playerFontsRequested = false;
    const PLAYER_FONTS = [
        ['Inter', 'inter/Inter-Regular.woff2', { weight: '400' }],
        ['Inter', 'inter/Inter-Medium.woff2', { weight: '500' }],
        ['Inter', 'inter/Inter-SemiBold.woff2', { weight: '600 700' }],
        ['Onest', 'onest/Onest-cyrillic-600.woff2', { weight: '600 700', unicodeRange: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116' }],
        ['Onest', 'onest/Onest-latin-600.woff2', { weight: '600 700', unicodeRange: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }]
    ];
    function loadPlayerFonts() {
        if (playerFontsRequested || isExtensionPageContext() || typeof FontFace !== 'function' || !document.fonts) return;
        playerFontsRequested = true;
        for (const [family, file, descriptors] of PLAYER_FONTS) {
            let url;
            try { url = chrome.runtime.getURL(`src/shared/assets/fonts/${file}`); } catch { return; }
            fetch(url)
                .then(response => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
                .then(bytes => new FontFace(family, bytes, { style: 'normal', display: 'swap', ...descriptors }).load())
                .then(face => document.fonts.add(face))
                .catch(() => { /* The system font stands in. */ });
        }
    }

    function getHostWindow() {
        return isExtensionPageContext() || window.parent === window ? window : window.parent;
    }

    function getHostOrigin() {
        if (isExtensionPageContext()) return window.location.origin;
        try {
            const id = typeof chrome !== 'undefined' ? chrome.runtime?.id : null;
            return id ? `chrome-extension://${id}` : null;
        } catch {
            return null;
        }
    }

    function isTrustedHostMessage(event) {
        if (!event?.data || event.source !== getHostWindow()) return false;
        const hostOrigin = getHostOrigin();
        return !hostOrigin || event.origin === hostOrigin;
    }

    function postToHost(payload) {
        if (payload.type === 'PLAYER_SOURCE_STATE' && payload.state !== 'ready') releaseProviderCover();
        const host = getHostWindow();
        if (host === window && !isExtensionPageContext()) return;
        try {
            host.postMessage(payload, getHostOrigin() || '*');
        } catch (error) {
            console.warn('[PlayerCleaner] Could not notify host:', error.message);
        }
    }

    const readNativeSelectionNumber = value => {
        const match = String(value || '').match(/\d+/);
        return match ? Number(match[0]) : null;
    };

    const readNativeProviderSelection = () => {
        if (structuredPlaybackState) {
            const seasonNumber = Number(structuredPlaybackState.activeSeasonNumber);
            const episodeNumber = Number(structuredPlaybackState.activeEpisodeNumber);
            return Number.isInteger(seasonNumber) && seasonNumber > 0
                && Number.isInteger(episodeNumber) && episodeNumber > 0
                ? { seasonNumber, episodeNumber }
                : null;
        }

        const listContainer = document.querySelector('div[class*="list_"]');
        const dropdowns = Array.from(
            listContainer?.querySelectorAll?.('div[class*="dropdown_"]') || []
        );
        if (dropdowns.length < 2) return null;

        const readDropdown = (dropdown, marker) => {
            const items = Array.from(dropdown.querySelectorAll('div[class*="item_"]'));
            const active = items.find(item => {
                const className = String(item.className || '');
                return className.includes('active')
                    || item.classList?.contains?.('active')
                    || item.getAttribute?.('aria-selected') === 'true';
            });
            const label = String(active?.textContent || '').trim();
            return label.toLowerCase().includes(marker)
                ? readNativeSelectionNumber(label)
                : null;
        };

        const seasonNumber = readDropdown(dropdowns[0], 'сезон');
        const episodeNumber = readDropdown(dropdowns[1], 'серия');
        return Number.isInteger(seasonNumber) && seasonNumber > 0
            && Number.isInteger(episodeNumber) && episodeNumber > 0
            ? { seasonNumber, episodeNumber }
            : null;
    };

    const selectionKey = selection => selection
        ? `${selection.seasonNumber}:${selection.episodeNumber}`
        : null;

    /** VidLink and VidFast have no episode menus: the frame's address names the episode, /tv/<id>/<season>/<episode>. */
    const readAddressEpisode = () => {
        const [, season, episode] = /^\/tv\/[^/]+\/(\d+)\/(\d+)\/?$/.exec(window.location.pathname) || [];
        return Number(episode) > 0 ? { seasonNumber: Number(season), episodeNumber: Number(episode) } : null;
    };

    const reportNativeProviderSelection = (reason = 'native-dom') => {
        if (nativeSelectionOperation) return;
        const selection = readNativeProviderSelection();
        if (!selection) return;

        const key = selectionKey(selection);
        const expectedKey = selectionKey(canonicalSelectionContext);
        if (broadcastState?.selection && broadcastState.selectionReady !== false && key !== selectionKey(broadcastState.selection)) {
            getRoomSyncVideo()?.pause();
            postToHost({ type: 'EPISODE_CHANGED', ...selection, episode: selection.episodeNumber });
            return;
        }
        if (canonicalPickerRequested && canonicalSelectionContext && !canonicalSelectionReady) {
            if (key === expectedKey) {
                canonicalSelectionReady = true;
                canonicalSelectionStabilizingUntil = 0;
                return;
            }
            // A SET_CANONICAL_PICKER_MODE message can carry stale host state
            // after the provider has already moved on (for example host S4E18,
            // provider DOM S6E2). Reconcile that initial mismatch from the
            // provider DOM unless an explicit APPLY_PLAYBACK_SELECTION command
            // is currently in flight. The active operation remains protected
            // from transient DOM states while it is applying the requested S/E.
            if (nativeSelectionOperation) return;
        }
        if (canonicalPickerRequested
            && canonicalSelectionContext
            && canonicalSelectionStabilizingUntil > Date.now()) {
            if (key === expectedKey) canonicalSelectionStabilizingUntil = 0;
            return;
        }
        if (key === lastNativeSelectionKey) return;
        lastNativeSelectionKey = key;
        if (canonicalPickerRequested) {
            canonicalSelectionContext = {
                ...canonicalSelectionContext,
                ...selection
            };
            canonicalSelectionReady = true;
        }

        console.info('[ExFsBridgeTrace] native provider selection observed', {
            seasonNumber: selection.seasonNumber,
            episodeNumber: selection.episodeNumber,
            reason
        });
        postToHost({
            type: 'EPISODE_CHANGED',
            seasonNumber: selection.seasonNumber,
            episode: selection.episodeNumber,
            episodeNumber: selection.episodeNumber,
            season: `${selection.seasonNumber} сезон`,
            origin: 'USER_PROVIDER_SELECTION',
            providerId: canonicalSelectionContext?.providerId || null,
            selectionVersion: canonicalSelectionContext?.selectionVersion ?? null,
            providerState: 'NATIVE_DOM'
        });
    };

    const scheduleNativeProviderSelectionReport = (reason = 'native-dom') => {
        if (nativeSelectionReportTimer !== null) clearTimeout(nativeSelectionReportTimer);
        nativeSelectionReportTimer = setTimeout(() => {
            nativeSelectionReportTimer = null;
            reportNativeProviderSelection(reason);
        }, 0);
    };

    const installNativeSelectionObserver = () => {
        if (nativeSelectionListenerInstalled) return;
        nativeSelectionListenerInstalled = true;
        document.addEventListener('click', event => {
            const item = event.target?.closest?.('div[class*="item_"]');
            const label = String(item?.textContent || '').trim().toLowerCase();
            if (label.includes('сезон') || label.includes('серия')) {
                scheduleNativeProviderSelectionReport('native-click');
            }
        }, true);
    };
    
    let episodeDropdown = null;

    console.info('[KinoGoBridgeTrace] cleaner initialized', {
        location: window.location.href.split('?')[0],
        hostname: window.location.hostname,
        isTopLevel: window.self === window.top,
        readyState: document.readyState
    });

    const reportProviderContentError = () => {
        if (providerContentErrorReported || !document.body) return false;
        const bodyText = String(document.body.innerText || document.body.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
        const normalized = bodyText.toLowerCase();
        const notFound = normalized.includes('запрашиваемый контент не найден')
            || normalized.includes('requested content was not found')
            || normalized.includes('content not found')
            || normalized.includes("couldn't find this content")
            || normalized.includes('could not find this content');
        if (!notFound) return false;

        providerContentErrorReported = true;
        console.warn('[KinoGoBridgeTrace] provider content error detected', {
            location: window.location.href,
            hostname: window.location.hostname,
            message: bodyText.slice(0, 240)
        });
        postToHost({
            type: 'PLAYER_SOURCE_STATE',
            state: 'error',
            reason: 'provider-content-not-found',
            providerId: 'kinogo',
            url: window.location.href
        });
        return true;
    };

    // A provider that refuses an embed can answer with an HTTP error and an empty
    // page. The frame's load event still fires, so the host would call it ready and
    // the viewer would get a black player with no error. Only this frame can tell:
    // the host cannot read a cross-origin frame's status. A page with anything in it
    // is left alone, since a challenge or an error page can still recover by itself.
    const reportEmptyProviderPage = (isFinalCheck = false) => {
        if (providerContentErrorReported || !document.body || window.self === window.top
            || !/^https?:$/.test(window.location.protocol)) return false;
        const isDecoration = node => ['SCRIPT', 'STYLE', 'LINK', 'NOSCRIPT', 'TEMPLATE'].includes(node.tagName);
        const hasContent = Array.from(document.body.childNodes).some(node => (node.nodeType === Node.TEXT_NODE
            ? Boolean(node.textContent.trim())
            : node.nodeType === Node.ELEMENT_NODE && !isDecoration(node)));
        if (hasContent) return false;
        const status = Number(performance.getEntriesByType?.('navigation')?.[0]?.responseStatus) || 0;
        // Without a status to go by, a slow page gets time to build itself.
        if (status < 400 && !isFinalCheck) return false;

        providerContentErrorReported = true;
        console.warn('[PlayerCleaner] Provider returned an empty page', { hostname: window.location.hostname, status });
        postToHost({
            type: 'PLAYER_SOURCE_STATE',
            state: 'unavailable',
            reason: 'provider-empty-page',
            url: window.location.href
        });
        return true;
    };

    // A balancer or reverse proxy (Angie, nginx, Cloudflare) that fails with 502/503/504
    // or a static 404/410/422 stub renders a short error page whose load event still fires.
    // Leaving it to the 15 s no-playback timer wastes time and hides the real cause.
    // Challenge pages (Cloudflare / DDoS-Guard) and pages that already mounted a player
    // are left alone so they can resolve on their own.
    const CHALLENGE_PAGE_PATTERN = /(?:just\s+a\s+moment|checking\s+your\s+browser|checking\s+if\s+the\s+site\s+connection\s+is\s+secure|verify\s+you\s+are\s+human|ddos-?guard|cf-browser-verification|challenge-platform|ray\s+id[\s\S]{0,120}attention\s+required|\bпроверка\b)/iu;
    const HTTP_GATEWAY_ERROR_PATTERN = /\b(?:500\s+internal\s+server\s+error|502\s+bad\s+gateway|503\s+service\s+(?:temporarily\s+)?unavailable|504\s+gateway\s+time-?out|52[0-6]\s+(?:web\s+server|origin|connection\s+timed\s+out|a\s+timeout|ssl))\b/i;
    const HTTP_NOT_FOUND_STUB_PATTERN = /\b(?:404\s+not\s+found|410\s+gone|422\s+unprocessable)\b/i;
    const isChallengePage = (combinedText) => Boolean(
        document.querySelector('#challenge-form, #challenge-running, script[src*="challenge-platform"]')
        || CHALLENGE_PAGE_PATTERN.test(combinedText)
    );
    const reportProviderHttpError = () => {
        if (providerContentErrorReported || playbackStartReported || !document.body || !isProviderFrame()) return false;
        if (document.querySelector('video, iframe')) return false;
        const bodyText = String(document.body.innerText || document.body.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
        // Empty error pages stay with reportEmptyProviderPage (provider-empty-page).
        if (!bodyText) return false;
        const title = String(document.title || '').replace(/\s+/g, ' ').trim();
        const combined = `${title} ${bodyText}`.trim();
        if (isChallengePage(combined)) return false;

        const status = Number(performance.getEntriesByType?.('navigation')?.[0]?.responseStatus) || 0;
        const isServerError = status >= 500 && bodyText.length <= 2000;
        const isClientErrorStub = (status === 404 || status === 410 || status === 422)
            && bodyText.length <= 1200
            && (HTTP_NOT_FOUND_STUB_PATTERN.test(combined) || /\b(?:404|410|422)\b/.test(title));
        const isTextGatewayError = status === 0
            && bodyText.length <= 800
            && HTTP_GATEWAY_ERROR_PATTERN.test(combined);
        if (!isServerError && !isClientErrorStub && !isTextGatewayError) return false;

        const inferredStatus = status || Number(/\b(50[0234]|52[0-6])\b/.exec(combined)?.[1]) || 0;
        providerContentErrorReported = true;
        console.warn('[PlayerCleaner] Provider returned an HTTP error page', {
            hostname: window.location.hostname,
            status: inferredStatus || status,
            snippet: bodyText.slice(0, 120)
        });
        postToHost({
            type: 'PLAYER_SOURCE_STATE',
            state: 'unavailable',
            reason: 'provider-http-error',
            ...(inferredStatus ? { status: inferredStatus } : {}),
            url: window.location.href
        });
        return true;
    };

    const isProviderFrame = () => window.self !== window.top && /^https?:$/.test(window.location.protocol);

    function isEmbeddedByExtension() {
        try {
            const origins = window.location.ancestorOrigins;
            const topOrigin = origins?.[origins.length - 1];
            return Boolean(topOrigin?.startsWith('chrome-extension://' + chrome.runtime.id));
        } catch (error) {
            console.warn('[PlayerCleaner] Unable to verify iframe ancestry:', error.message);
            return false;
        }
    }

    // ─── The provider's own player stays out of sight ─────────────────────
    // A balancer's page shows its own buttons, menus and «Продолжить просмотр» until our player
    // takes its video over, and that can wait for a stream (Allplay). The host drops its loading
    // cover as soon as the page loads, so from the first paint the frame holds its own: the
    // loader, then our play button if nothing has started. It goes when our player mounts, when
    // the host shows an error, while an advert plays in its own element, and for a page our
    // player cannot take over (a challenge, a notice without a video, a start that mounted nothing).
    // It sits on <html>: the checks above read what the provider put into <body>.
    const PLAYER_LOADER_SVG = `
                <svg width="50" height="50" viewBox="0 0 50 50" xmlns="http://www.w3.org/2000/svg">
                    <circle cx="25" cy="25" r="20" fill="none" stroke="white" stroke-width="4" stroke-linecap="round" stroke-dasharray="80 200">
                        <animateTransform attributeName="transform" attributeType="XML" type="rotate" from="0 25 25" to="360 25 25" dur="1s" repeatCount="indefinite"/>
                    </circle>
                </svg>
            `;
    const PROVIDER_COVER_IDLE_MS = 8000;
    const PROVIDER_COVER_START_MS = 6000;
    let providerCover = null;
    let providerCoverTimers = [];
    let providerCoverReleased = false;

    function scheduleProviderCover(steps) {
        providerCoverTimers.forEach(clearTimeout);
        providerCoverTimers = steps.map(([delay, step]) => setTimeout(() => { if (providerCover) step(); }, delay));
    }

    function hideProviderCover() {
        scheduleProviderCover([]);
        providerCover?.remove();
        providerCover = null;
    }

    function releaseProviderCover() {
        providerCoverReleased = true;
        hideProviderCover();
    }

    function setProviderCoverState(state) {
        if (!providerCover || providerCover.dataset.state === state) return;
        providerCover.dataset.state = state;
        if (state === 'loading') {
            providerCover.innerHTML = PLAYER_LOADER_SVG;
            return;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', pt('play_pause', 'Воспроизвести или поставить на паузу'));
        button.innerHTML = PLAYER_ICONS.play;
        button.style.cssText = 'all: unset; display: flex; align-items: center; justify-content: center; width: 64px; height: 64px;'
            + ' border-radius: 16px; background: rgba(255, 255, 255, 0.14); color: #fff; cursor: var(--cursor-pointer, pointer);';
        const icon = button.querySelector('svg');
        icon.style.cssText = 'width: 26px; height: 26px; transform: translateX(1px);';
        providerCover.replaceChildren(button);
    }

    // What the page turned out to be: a check for a person, or a page whose player is a frame further in.
    function reviewProviderCover() {
        if (document.querySelector('video')) return;
        const text = `${document.title || ''} ${document.body?.innerText || ''}`;
        const innerPlayer = Array.from(document.querySelectorAll('iframe'))
            .some(frame => frame.clientWidth >= window.innerWidth / 2 && frame.clientHeight >= window.innerHeight / 2);
        if (innerPlayer || isChallengePage(text)) releaseProviderCover();
    }

    function armProviderCover() {
        scheduleProviderCover([
            [0, reviewProviderCover], [1500, reviewProviderCover], [4000, reviewProviderCover],
            [PROVIDER_COVER_IDLE_MS, () => {
                if (document.querySelector('video')) setProviderCoverState('idle');
                else releaseProviderCover();
            }]
        ]);
    }

    function showProviderCover() {
        // Kinopoisk's trailer widget is not a film source: its player is left as it is.
        if (providerCover || providerCoverReleased || window.location.hostname === 'widgets.kinopoisk.ru'
            || (activeWrapper && document.contains(activeWrapper))
            || !isProviderFrame() || window.parent !== window.top || !isEmbeddedByExtension()) return;
        providerCover = document.createElement('div');
        providerCover.className = 'mre-provider-cover';
        providerCover.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; display: flex;'
            + ' align-items: center; justify-content: center; background: #000;';
        providerCover.addEventListener('click', () => {
            if (providerCover?.dataset.state !== 'idle') return;
            setProviderCoverState('loading');
            startProviderVideo();
            scheduleProviderCover([[PROVIDER_COVER_START_MS, releaseProviderCover]]);
        });
        setProviderCoverState('loading');
        document.documentElement.appendChild(providerCover);
        armProviderCover();
    }

    // An advert in an element of its own may have a «skip» to press.
    const setProviderCoverBehindAdvert = event => {
        const video = event.target;
        if (!providerCover || video?.tagName !== 'VIDEO' || video.dataset.ghost === 'true' || video === findContentVideo()) return;
        providerCover.hidden = event.type === 'playing';
        providerCover.style.display = providerCover.hidden ? 'none' : 'flex';
    };
    ['playing', 'pause', 'ended', 'emptied'].forEach(type => document.addEventListener(type, setProviderCoverBehindAdvert, true));

    // A provider that does not serve the viewer's country still loads its page and
    // often its own player, then shows a notice instead of the film. The host would
    // take the page for a working source; only this frame can read the notice.
    const REGION_BLOCK_PATTERNS = [
        // `\w` is Latin only: Russian endings need `\p{L}` and the `u` flag.
        /(?:не\s?доступ\p{L}*|заблокирова\p{L}*|запрещ\p{L}*|ограничен\p{L}*)(?:\s+для\s+просмотра)?\s+в\s+ваш(?:ем|ей)\s+(?:регионе|стране)/iu,
        /не\s+может\s+быть\s+(?:воспроизвед\p{L}*|показан\p{L}*)\s+в\s+ваш(?:ем|ей)\s+(?:регионе|стране)/iu,
        /(?:not\s+available|unavailable|blocked|restricted)\s+in\s+your\s+(?:country|region|location)/i,
        /geo-?block/i
    ];
    let playbackStartReported = false;
    const reportProviderRegionBlock = () => {
        if (providerContentErrorReported || playbackStartReported || !document.body || !isProviderFrame()) return false;
        const text = String(document.body.innerText || '').replace(/\s+/g, ' ').trim();
        // A player frame holds a few words; a long page is a site, not a notice.
        if (!text || text.length > 4000 || !REGION_BLOCK_PATTERNS.some(pattern => pattern.test(text))) return false;
        providerContentErrorReported = true;
        console.warn('[PlayerCleaner] The provider does not serve this region', { hostname: window.location.hostname });
        postToHost({
            type: 'PLAYER_SOURCE_STATE',
            state: 'unavailable',
            reason: 'region-blocked',
            url: window.location.href
        });
        return true;
    };
    const scheduleRegionBlockCheck = delays => delays.forEach(delay => setTimeout(reportProviderRegionBlock, delay));

    // The host counts a source as working only once the film itself plays: a frame
    // that loads and then never starts (a blocked stream, a dead balancer) is a failed
    // source for this viewer. Adverts run in their own elements (Venom's VAST player,
    // see findContentVideo) and are short, so neither counts.
    const PLAYBACK_START_ADVANCE_S = 1;
    const MIN_CONTENT_DURATION_S = 90;
    let playbackStartBaseline = null;
    const isContentVideo = video => video === permanentVideo || video === findContentVideo();
    const onPlaybackProgress = event => {
        const video = event.target;
        if (playbackStartReported || video?.tagName !== 'VIDEO' || video.dataset?.ghost === 'true'
            || video.classList?.contains('ghost-video') || !isProviderFrame()) return;
        if (video.paused || video.seeking || !isContentVideo(video)) return;
        const duration = Number(video.duration);
        if (Number.isFinite(duration) && duration > 0 && duration < MIN_CONTENT_DURATION_S) return;
        const time = Number(video.currentTime) || 0;
        if (playbackStartBaseline?.video !== video) {
            playbackStartBaseline = { video, time };
            return;
        }
        if (time - playbackStartBaseline.time < PLAYBACK_START_ADVANCE_S) return;
        playbackStartReported = true;
        postToHost({ type: 'PLAYER_PLAYBACK_STARTED' });
    };
    document.addEventListener('timeupdate', onPlaybackProgress, true);
    // After the film has started, a frame whose video fails for good or loses its stream
    // tells the host (PLAYER_PLAYBACK_FAILED), which moves to the next source at the same
    // moment. A stall with the stream still there is provider-ad-guard's to judge (it steps
    // the quality down first) and goes out through reportPlaybackStalled. Each failure is
    // looked at again after a while: Venom rebuilds its element after a decode error, and a
    // provider moving to the next episode empties the element before it loads the next.
    // Reported once per start; the host's PLAYER_START begins a new one.
    const PLAYBACK_ERROR_RECHECK_MS = 8000;
    const PLAYBACK_EMPTIED_RECHECK_MS = 15000;
    let playbackFailureReported = false;
    let playbackFailureCheck = null;
    let lastPlaybackPosition = 0;
    const reportPlaybackFailure = reason => {
        if (playbackFailureReported || !playbackStartReported || !isProviderFrame()) return false;
        playbackFailureReported = true;
        postToHost({ type: 'PLAYER_PLAYBACK_FAILED', reason, position: Math.max(0, Math.floor(lastPlaybackPosition)) });
        return true;
    };
    const contentVideoNow = () => permanentVideo || findContentVideo();
    const schedulePlaybackFailureCheck = (reason, delayMs, stillFailed) => {
        if (playbackFailureReported || !playbackStartReported || playbackFailureCheck) return;
        playbackFailureCheck = setTimeout(() => {
            playbackFailureCheck = null;
            // Hidden: Chrome holds media back, nothing can be judged until it is seen again.
            if (document.hidden) { schedulePlaybackFailureCheck(reason, delayMs, stillFailed); return; }
            if (stillFailed(contentVideoNow())) reportPlaybackFailure(reason);
        }, delayMs);
    };
    document.addEventListener('timeupdate', event => {
        const video = event.target;
        if (!playbackStartReported || video?.tagName !== 'VIDEO' || !isContentVideo(video) || video.seeking) return;
        lastPlaybackPosition = Number(video.currentTime) || lastPlaybackPosition;
    }, true);
    document.addEventListener('error', event => {
        if (event.target?.tagName !== 'VIDEO' || !isContentVideo(event.target)) return;
        schedulePlaybackFailureCheck('media-error', PLAYBACK_ERROR_RECHECK_MS,
            video => !video || (Boolean(video.error) && video.error.code !== 1 && !(video.readyState > 2 && !video.paused)));
    }, true);
    document.addEventListener('emptied', event => {
        if (event.target?.tagName !== 'VIDEO' || !isContentVideo(event.target)) return;
        // Still nothing to load: no address, or the element gave up finding one
        // (NETWORK_NO_SOURCE). A stream that loads slowly is a stall, not this.
        schedulePlaybackFailureCheck('source-emptied', PLAYBACK_EMPTIED_RECHECK_MS,
            video => !video || (video.readyState === 0 && (!video.currentSrc || video.networkState === 3)));
    }, true);
    // provider-ad-guard (MAIN world) gives a stalled film up on the shared document once its
    // quality is the lowest (its watchStalls: 20 s stopped in one go or in two minutes).
    const reportPlaybackStalled = () => reportPlaybackFailure('playback-stalled');
    document.addEventListener('movie-extension-playback-stalled', reportPlaybackStalled);
    let sourceBlockedReported = false;
    document.addEventListener('movie-extension-source-blocked', () => {
        if (sourceBlockedReported || !isProviderFrame()) return;
        sourceBlockedReported = true;
        clearTimeout(playbackFailureCheck);
        playbackFailureCheck = null;
        console.warn('[PlayerCleaner] All CDN mirrors returned 403; stopping reload loop', {
            hostname: window.location.hostname
        });
        postToHost({
            type: 'PLAYER_SOURCE_STATE',
            state: 'unavailable',
            reason: 'cdn-forbidden',
            url: window.location.href
        });
    });
    window.addEventListener('message', event => {
        if (event.data?.type !== 'PLAYER_START' || !isTrustedHostMessage(event)) return;
        clearTimeout(playbackFailureCheck);
        playbackFailureCheck = null;
        playbackFailureReported = false;
        sourceBlockedReported = false;
        lastPlaybackPosition = 0;
        playbackStartProgressAt = 0;
        playbackStartBuffered = 0;
        try { document.dispatchEvent(new Event('movie-extension-reset-blocked')); } catch { /* ignore */ }
    });
    // Until the film starts, the host's limit is short. An advert playing in its own
    // element, or the film's own stream still loading while it tries to play, is
    // progress (PLAYER_START_PROGRESS) and moves that limit on, at most every few seconds.
    const PLAYBACK_START_PROGRESS_GAP_MS = 3000;
    let playbackStartProgressAt = 0;
    let playbackStartBuffered = 0;
    const reportPlaybackStartProgress = () => {
        const now = Date.now();
        if (playbackStartReported || !isProviderFrame() || now - playbackStartProgressAt < PLAYBACK_START_PROGRESS_GAP_MS) return;
        playbackStartProgressAt = now;
        postToHost({ type: 'PLAYER_START_PROGRESS' });
    };
    const isGhostVideo = video => video.dataset?.ghost === 'true' || video.classList?.contains('ghost-video');
    document.addEventListener('timeupdate', event => {
        const video = event.target;
        if (playbackStartReported || video?.tagName !== 'VIDEO' || isGhostVideo(video) || video.paused) return;
        const duration = Number(video.duration);
        const shortClip = Number.isFinite(duration) && duration > 0 && duration < MIN_CONTENT_DURATION_S;
        if (!isContentVideo(video) || shortClip) reportPlaybackStartProgress();
    }, true);
    document.addEventListener('progress', event => {
        const video = event.target;
        if (playbackStartReported || video?.tagName !== 'VIDEO' || video.paused || !isContentVideo(video)) return;
        let end = 0;
        try { if (video.buffered.length) end = video.buffered.end(video.buffered.length - 1); } catch { /* Nothing buffered yet. */ }
        if (!(end > playbackStartBuffered)) return;
        playbackStartBuffered = end;
        reportPlaybackStartProgress();
    }, true);
    // The picture the film really plays, for the host's choice of the best source for this
    // title (SourceQualityMemory): the content video's height after 20 s of plain watching
    // (adaptive players start low), and again whenever it plays higher. Numbers only.
    const PLAYBACK_QUALITY_SETTLE_S = 20;
    const STANDARD_PLAYBACK_HEIGHTS = [144, 240, 360, 480, 540, 720, 1080, 1440, 2160, 4320];
    const snapPlaybackHeight = raw => {
        const rounded = Math.round(Number(raw) || 0);
        if (!(rounded >= 100 && rounded <= 4320)) return 0;
        for (const rung of STANDARD_PLAYBACK_HEIGHTS) {
            if (Math.abs(rounded - rung) <= 12) return rung;
        }
        return rounded;
    };
    const freshPlaybackQuality = () => ({ video: null, played: 0, lastTime: null, best: 0 });
    let playbackQuality = freshPlaybackQuality();
    const onPlaybackQualityProgress = event => {
        const video = event.target;
        if (!playbackStartReported || video?.tagName !== 'VIDEO' || video.dataset?.ghost === 'true'
            || !isProviderFrame() || !isContentVideo(video)) return;
        // Venom's engine switch builds a new element: the watching time carries over.
        if (playbackQuality.video !== video) Object.assign(playbackQuality, { video, lastTime: null });
        const time = Number(video.currentTime) || 0;
        const step = playbackQuality.lastTime === null ? 0 : time - playbackQuality.lastTime;
        playbackQuality.lastTime = time;
        if (video.paused || video.seeking || document.hidden || step <= 0 || step > 2) return;
        playbackQuality.played += step;
        if (playbackQuality.played < PLAYBACK_QUALITY_SETTLE_S) return;
        // Wide films are shorter than their rung (3840×1606 is 2160p): compare widths too,
        // and snap odd-pixel encodes like 3841×1608 (2161) to their standard rung (2160).
        const height = snapPlaybackHeight(
            Math.max(Number(video.videoHeight) || 0, Math.round((Number(video.videoWidth) || 0) * 9 / 16))
        );
        if (!height || height <= playbackQuality.best) return;
        playbackQuality.best = height;
        postToHost({ type: 'PLAYER_PLAYBACK_QUALITY', height });
    };
    document.addEventListener('timeupdate', onPlaybackQualityProgress, true);
    document.addEventListener('seeking', event => {
        if (event.target === playbackQuality.video) playbackQuality.lastTime = null;
    }, true);
    // Every start the host asks for is confirmed afresh by its own progress.
    const resetPlaybackStartReport = () => {
        playbackStartReported = false;
        playbackStartBaseline = null;
        playbackQuality = freshPlaybackQuality();
        scheduleRegionBlockCheck([3000, 8000, 15000]);
    };

    const scheduleProviderContentErrorCheck = () => {
        [0, 250, 750, 1500].forEach(delay => {
            setTimeout(reportProviderContentError, delay);
        });
        // After the host has handled the frame's load event, which would overwrite this.
        setTimeout(() => reportEmptyProviderPage(), 750);
        setTimeout(() => reportProviderHttpError(), 750);
        setTimeout(() => reportProviderHttpError(), 1800);
        setTimeout(() => reportEmptyProviderPage(true), 8000);
        scheduleRegionBlockCheck([1500, 4000, 9000]);
    };

    // An extension-page parser video (AnimeGo) whose episodes the host owns:
    // the player's arrows request navigation from the host page itself.
    const isHostEpisodeNavigation = () => permanentVideo?.dataset?.canonicalEpisodeNav === 'true'
        && isExtensionPageContext();

    // Arrows request host navigation whenever the host owns the episodes: it
    // said so, the frame is in canonical picker mode, or an extension-page video
    // is host-owned. Otherwise they use the provider list.
    const usesHostEpisodeNavigation = () => hostEpisodeNavigation?.enabled === true
        || (canonicalPickerRequested && window.parent && window.parent !== window)
        || isHostEpisodeNavigation();

    // The dock's stylesheet gives every control `display: grid !important`, so an
    // inline `display: none` never hid an arrow: they showed on films and on sources
    // without episodes. Only an inline !important value hides one; removing it shows it.
    const setEpisodeArrowVisible = (button, visible) => {
        if (visible) button.style.removeProperty('display');
        else button.style.setProperty('display', 'none', 'important');
    };

    // A film the provider serves in parts (Allplay lists «Москва слезам не верит» as
    // Сезон 1, Серии 1-2 and opens the last one). The host has no episodes for a film,
    // so the frame opens the first part once and its arrows move between the parts.
    let filmFirstPartOpened = false;
    const readFilmParts = () => {
        if (broadcastState || hostEpisodeNavigation?.film !== true) return null;
        const layout = readAllplayLayout();
        if (!layout || layout.seasons.length !== 1 || layout.episodeCount < 2) return null;
        const active = document.querySelector('[data-select="episodeType1"] .select__drop-item.active');
        const current = Number(active?.getAttribute('data-id')) || readNativeSelectionNumber(active?.textContent);
        return current ? { seasonNumber: layout.seasonNumber, current, count: layout.episodeCount } : null;
    };
    const moveFilmPart = targetPart => {
        const parts = readFilmParts();
        const apply = window.movieExtension_applySelection;
        if (!parts || typeof apply !== 'function' || targetPart < 1 || targetPart > parts.count || targetPart === parts.current) return false;
        const generation = ++selectionOperationGeneration;
        void Promise.resolve(apply(parts.seasonNumber, targetPart, null, () => generation === selectionOperationGeneration))
            .catch(() => false)
            .finally(() => refreshEpisodeNavigation());
        return true;
    };
    const openFirstFilmPart = () => {
        if (filmFirstPartOpened) return;
        const parts = readFilmParts();
        if (!parts) return;
        if (parts.current === 1) {
            filmFirstPartOpened = true;
            return;
        }
        // Before the player's bridge exists this waits for the next load.
        if (moveFilmPart(1)) {
            filmFirstPartOpened = true;
            console.info('[ExFsBridgeTrace] film opened on a later part; opening part 1', { part: parts.current, parts: parts.count });
        }
    };

    const applyCanonicalPickerVisibility = () => {
        const legacyButtons = document.querySelectorAll('.episode-list-btn');
        const nativeNavigationButtons = document.querySelectorAll('.provider-native-episode-nav');
        legacyButtons.forEach(button => {
            if (!button.dataset.canonicalPickerDisplay) {
                button.dataset.canonicalPickerDisplay = button.style.display || '';
            }
            button.style.display = canonicalPickerRequested
                ? 'none'
                : button.dataset.canonicalPickerDisplay;
        });
        nativeNavigationButtons.forEach(button => {
            if (!button.dataset.canonicalPickerDisplay) {
                button.dataset.canonicalPickerDisplay = button.style.display || '';
            }
            // A broadcast keeps them hidden itself; showing one here would undo it.
            if (broadcastState) return;
            // The host's own word wins: hidden for a film or a source it cannot
            // move between episodes, shown where its header arrows are.
            if (hostEpisodeNavigation) {
                setEpisodeArrowVisible(button, hostEpisodeNavigation.enabled || Boolean(readFilmParts()));
                return;
            }
            // The host picker owns episode selection, but these arrows are still
            // useful controls: they now request navigation from that same owner.
            const canonicalPickerOnly = button.dataset.canonicalPickerOnly === 'true';
            setEpisodeArrowVisible(button, canonicalPickerRequested || isHostEpisodeNavigation()
                || (!canonicalPickerOnly && button.dataset.canonicalPickerDisplay !== 'none'));
        });
        return {
            legacyButtonCount: legacyButtons.length,
            nativeNavigationButtonCount: nativeNavigationButtons.length
        };
    };

    const scheduleCanonicalPickerVisibility = () => {
        const visibility = applyCanonicalPickerVisibility();
        if (!canonicalPickerRequested) return visibility;
        [100, 300, 750, 1500].forEach(delay => {
            setTimeout(applyCanonicalPickerVisibility, delay);
        });
        return visibility;
    };

    function isExtensionNativeVideo(video) {
        if (!video) return false;
        if (video.classList?.contains('player-surface__media')) return true;
        if (video.dataset?.playerSourceActive === 'true') return true;
        if (video.closest?.('.video-container') || video.closest?.('.player-surface')) return true;
        if (typeof video.src === 'string' && video.src.startsWith('blob:chrome-extension:')) return true;
        return false;
    }

    function getRoomSyncVideo() {
        return permanentVideo || document.querySelector('video:not(.ghost-video)');
    }

    // «Эфир» broadcast lock. The live page sends the channel clock
    // ({ startMs, pausedAtSec, admin }). Viewers cannot pause or seek: the media
    // follows the shared timeline like a TV channel. The admin uses the normal
    // controls; their pause/play/seek is reported up and becomes the new timeline
    // for everyone. Audio, quality and subtitles stay personal for each viewer.
    let broadcastState = null;
    let broadcastMutedReported = false;
    let broadcastUnmutedReported = false;
    let broadcastPlayingReported = false;
    const broadcastVideos = new WeakSet();
    const broadcastAlignedVideos = new WeakSet();
    const broadcastPendingSeeks = new WeakMap();
    const broadcastPlayingVideos = new WeakSet();
    const broadcastPendingPhases = new WeakMap();
    const broadcastGestureSeeks = new WeakSet();
    const broadcastIdleStarts = new WeakMap();
    const broadcastShortEnds = new WeakMap();
    const broadcastReportedLengths = new WeakMap();
    const broadcastViewerResumes = new WeakMap();
    let broadcastMediaSessionViewer = null;
    const BROADCAST_DRIFT_SEC = 3;
    const BROADCAST_ADMIN_DRIFT_SEC = 8;

    function broadcastTargetSec() {
        if (!broadcastState) return null;
        if (Number.isFinite(broadcastState.pausedAtSec)) return broadcastState.pausedAtSec;
        return (Date.now() - broadcastState.startMs) / 1000;
    }

    function confirmBroadcastAlignment(video) {
        if (!broadcastState || broadcastState.selectionReady === false || broadcastPendingSeeks.has(video)
            || video.seeking || !Number.isFinite(video.duration) || video.duration <= 0) return;
        const paused = Number.isFinite(broadcastState.pausedAtSec);
        if (!(paused ? video.paused : broadcastPlayingVideos.has(video))) return;
        const tolerance = paused ? 1 : (broadcastState.admin ? BROADCAST_ADMIN_DRIFT_SEC : BROADCAST_DRIFT_SEC);
        if (Math.abs(video.currentTime - broadcastTargetSec()) <= tolerance) broadcastAlignedVideos.add(video);
        else enforceBroadcast(video, { force: true }); // Catch up after a slow initial seek before accepting user controls.
    }

    function tryPlay(video) {
        try { return Promise.resolve(video.play()); } catch (error) { return Promise.reject(error); }
    }

    const PROVIDER_START_LIMIT_MS = 8000;
    const PROVIDER_START_RETRY_MS = 600;

    function broadcastPlay(video) {
        tryPlay(video).catch(error => {
            // A refused play() fires no «play»: don't let the marker swallow a later real one.
            if (broadcastPendingPhases.get(video) === 'play') broadcastPendingPhases.delete(video);
            // Interrupted (our pause, seek, a source reload) or an empty source:
            // the lock retries. Only an autoplay block is answered with mute.
            if (error?.name !== 'NotAllowedError' || video.muted) return;
            broadcastPendingPhases.set(video, 'play');
            // Autoplay with sound is blocked: play muted (the viewer turns the
            // sound on with the player's volume button) and tell the live page.
            video.muted = true;
            tryPlay(video).catch(() => {});
            if (!broadcastMutedReported) {
                broadcastMutedReported = true;
                postToHost({ type: 'BROADCAST_MUTED' });
            }
        });
    }

    // Admin commands come only from the player's own play/pause buttons, progress
    // track, skip button, playback keys and the browser's media controls: one
    // press, one command of its kind (play/pause or seek). Autoplay, idle starts,
    // provider scripts (including their reply to the same click, such as a jump
    // to a saved position) and source reloads also pause, play or move the media;
    // those are pulled back to the channel instead of being published to everyone.
    const BROADCAST_INTENT_MS = 2000;
    const BROADCAST_SCRUB_MAX_MS = 15000;
    const BROADCAST_CONTROLS = [
        ['.player-control-button--primary, .player-center-action', 'toggle'],
        ['.player-progress-track', 'scrub'],
        ['.player-skip__action', 'seek']
    ];
    // Player shortcuts that change play/pause or position: they belong to the admin.
    const BROADCAST_PLAYBACK_SHORTCUTS = { ' ': 'toggle', k: 'toggle', j: 'seek', l: 'seek', arrowleft: 'seek', arrowright: 'seek' };
    let broadcastIntent = null;
    let broadcastScrubUntil = 0;

    function markAdminIntent(kind) {
        if (broadcastState?.admin) broadcastIntent = { kind, at: Date.now() };
    }

    function installAdminIntentListeners() {
        const controlKind = event => {
            const match = BROADCAST_CONTROLS.find(([selector]) => event.target?.closest?.(selector));
            return match ? match[1] : null;
        };
        document.addEventListener('pointerdown', event => {
            const kind = controlKind(event);
            if (!kind || !broadcastState?.admin) return;
            markAdminIntent(kind === 'scrub' ? 'seek' : kind);
            if (kind === 'scrub') broadcastScrubUntil = Date.now() + BROADCAST_SCRUB_MAX_MS;
        }, true);
        // Keyboard activation of a focused button arrives as a click only.
        document.addEventListener('click', event => {
            const kind = controlKind(event);
            if (kind) markAdminIntent(kind === 'scrub' ? 'seek' : kind);
        }, true);
        const endScrub = () => {
            if (!broadcastScrubUntil) return;
            broadcastScrubUntil = 0;
            markAdminIntent('seek');
        };
        window.addEventListener('pointerup', endScrub, true);
        window.addEventListener('pointercancel', endScrub, true);
    }

    /** Uses up the press for this kind of command; seeks during a drag share it. */
    function takeAdminIntent(kind) {
        if (kind === 'seek' && Date.now() < broadcastScrubUntil) return true;
        const intent = broadcastIntent;
        if (!intent || intent.kind !== kind) return false;
        broadcastIntent = null;
        return Date.now() - intent.at <= BROADCAST_INTENT_MS;
    }

    /**
     * Player shortcut hook (keyboard and keys forwarded by the host page).
     * Returns true when the key must do nothing: viewers cannot pause or seek.
     */
    function broadcastShortcutBlocked(key) {
        const kind = BROADCAST_PLAYBACK_SHORTCUTS[key];
        if (!kind || !broadcastState) return false;
        if (!broadcastState.admin) return true;
        markAdminIntent(kind);
        return false;
    }

    function broadcastMediaAtEnd(video) {
        const duration = Number(video.duration);
        return Number.isFinite(duration) && duration > 5 && Number(video.currentTime) >= duration - 1;
    }

    // Tells the live page the real length of the media once per timeline. The
    // catalogue length of a film often differs from the file this source plays;
    // the admin's page stores the real one so the show does not end too early.
    function reportBroadcastLength(video, duration) {
        if (!broadcastState || broadcastState.selectionReady === false || video !== getRoomSyncVideo()) return;
        const key = `${broadcastState.startMs}|${Math.round(duration)}`;
        if (broadcastReportedLengths.get(video) === key) return;
        broadcastReportedLengths.set(video, key);
        postToHost({ type: 'BROADCAST_MEDIA_INFO', isLive: false, durationSec: duration });
    }

    // The source is shorter than its slot: stop it instead of replaying it from
    // the start, and tell the live page once so it shows the standby screen.
    function finishShortBroadcast(video, duration) {
        if (!video.paused && video.currentTime < duration - 1) {
            broadcastPendingPhases.set(video, 'pause');
            video.pause();
        }
        if (broadcastShortEnds.get(video) === broadcastState.startMs || video !== getRoomSyncVideo()) return;
        broadcastShortEnds.set(video, broadcastState.startMs);
        postToHost({ type: 'BROADCAST_ENDED', atSec: duration, startMs: broadcastState.startMs });
    }

    // Moves the media to the broadcast moment. Changes made here are ours, so the
    // admin listeners ignore the events they cause.
    function enforceBroadcast(video = getRoomSyncVideo(), { force = false } = {}) {
        if (!broadcastState || !video || !video.isConnected) return;
        if (broadcastState.selectionReady === false) {
            if (!video.paused) video.pause();
            return;
        }
        const pendingSeek = broadcastPendingSeeks.get(video);
        const waitingForSeek = video.seeking && pendingSeek?.startMs === broadcastState.startMs
            && Object.is(pendingSeek.pausedAtSec, broadcastState.pausedAtSec);
        const duration = Number(video.duration);
        const paused = Number.isFinite(broadcastState.pausedAtSec);
        // A few seconds is a provider placeholder (allplay), not the show.
        if (!Number.isFinite(duration) || duration <= 5) {
            // An idle source (preload=none, a provider that loads on play) never
            // reports a length until something plays it: start it here, the seek
            // to the broadcast moment follows on loadedmetadata.
            const lastStart = broadcastIdleStarts.get(video) || 0;
            if (!paused && video.paused && !video.ended && !(video.readyState >= 1) && Date.now() - lastStart >= 3000) {
                broadcastIdleStarts.set(video, Date.now());
                // Ask to start at the broadcast moment rather than at zero (the
                // default start position); loadedmetadata still aligns it exactly.
                const startAt = Math.max(0, broadcastTargetSec());
                if (startAt > 1) {
                    try { video.currentTime = startAt; } catch { /* not seekable yet */ }
                }
                broadcastPendingPhases.set(video, 'play');
                broadcastPlay(video);
            }
            return;
        }
        reportBroadcastLength(video, duration);
        const target = broadcastTargetSec();
        if (target >= duration - 1) {
            if (!paused && !video.ended) finishShortBroadcast(video, duration);
            return;
        }
        const tolerance = paused ? 1 : (broadcastState.admin ? BROADCAST_ADMIN_DRIFT_SEC : BROADCAST_DRIFT_SEC);
        const needsSeek = !waitingForSeek && Math.abs(video.currentTime - target) > (force ? 1 : tolerance);
        const needsPause = paused && !video.paused;
        const needsPlay = !paused && video.paused && !video.ended;
        if (!needsSeek) confirmBroadcastAlignment(video);
        if (!needsSeek && !needsPause && !needsPlay) return;
        if (needsSeek) {
            broadcastAlignedVideos.delete(video);
            broadcastPendingSeeks.set(video, { target: Math.max(0, target), startMs: broadcastState.startMs, pausedAtSec: broadcastState.pausedAtSec });
            try { video.currentTime = Math.max(0, target); } catch { broadcastPendingSeeks.delete(video); /* not seekable yet */ }
        }
        if (needsPause) {
            broadcastPendingPhases.set(video, 'pause');
            video.pause();
        } else if (needsPlay) {
            broadcastPendingPhases.set(video, 'play');
            broadcastPlay(video);
        }
    }

    function reportAdminAction(action, video, intent = null) {
        if (broadcastState?.selectionReady === false) { enforceBroadcast(video); return; }
        // A second admin may join while metadata or the initial seek is still
        // loading. Autoplay at zero is local startup, never a channel command.
        if (broadcastState?.admin && !broadcastAlignedVideos.has(video)) {
            // A paused channel has one position. A play press resumes it there even
            // when this player drifted while paused (a reload, an imprecise seek):
            // otherwise the press is pulled back and the admin can never resume.
            if (action === 'resume' && Number.isFinite(broadcastState.pausedAtSec) && (intent ?? takeAdminIntent('toggle'))) {
                postToHost({ type: 'BROADCAST_ADMIN_ACTION', action: 'resume', atSec: broadcastState.pausedAtSec });
                return;
            }
            broadcastIntent = null; // A press before alignment must not authorise a later event.
            enforceBroadcast(video, { force: true });
            return;
        }
        if (!broadcastState?.admin) return;
        if (!(intent ?? takeAdminIntent(action === 'seek' ? 'seek' : 'toggle'))) { setTimeout(() => enforceBroadcast(video), 120); return; }
        postToHost({ type: 'BROADCAST_ADMIN_ACTION', action, atSec: Math.max(0, Number(video.currentTime) || 0) });
    }

    // Providers often nest the real <video> one frame deeper: pass the clock down.
    function relayBroadcastState(state) {
        const message = {
            type: 'BROADCAST_STATE',
            startMs: state.startMs,
            pausedAtSec: Number.isFinite(state.pausedAtSec) ? state.pausedAtSec : null,
            admin: state.admin,
            selection: state.selection,
            selectionReady: state.selectionReady,
            relayed: true
        };
        document.querySelectorAll('iframe').forEach(frame => {
            let origin;
            try { origin = new URL(frame.src, window.location.href).origin; } catch { return; }
            if (!/^https?:/.test(origin)) return;
            try { frame.contentWindow?.postMessage(message, origin); } catch { /* frame gone */ }
        });
    }

    function watchBroadcastVideo(video) {
        if (!video || broadcastVideos.has(video)) return;
        bridgeProviderPlayStart(video);
        broadcastVideos.add(video);
        if (!video.paused && video.readyState >= 3) broadcastPlayingVideos.add(video);
        if (broadcastState?.selectionReady === false) enforceBroadcast(video);
        const settle = () => setTimeout(() => {
            // Viewers are pulled back; the admin is only aligned on join.
            if (!broadcastState?.admin || broadcastState?.selectionReady === false || !broadcastAlignedVideos.has(video)) enforceBroadcast(video);
        }, 120);
        const resetAlignment = () => {
            broadcastAlignedVideos.delete(video);
            broadcastPendingSeeks.delete(video);
            broadcastPlayingVideos.delete(video);
            broadcastPendingPhases.delete(video);
        };
        video.addEventListener('emptied', resetAlignment);
        video.addEventListener('loadstart', resetAlignment);
        video.addEventListener('loadedmetadata', () => {
            broadcastAlignedVideos.delete(video);
            setTimeout(() => enforceBroadcast(video, { force: true }), 120);
        });
        video.addEventListener('canplay', settle);
        video.addEventListener('playing', () => {
            broadcastPlayingVideos.add(video);
            confirmBroadcastAlignment(video);
            if (!broadcastPlayingReported) {
                broadcastPlayingReported = true;
                postToHost({ type: 'BROADCAST_PLAYING' });
            }
        });
        video.addEventListener('ended', () => {
            if (!broadcastState || broadcastState.selectionReady === false || !video.isConnected || video !== getRoomSyncVideo()) return;
            postToHost({ type: 'BROADCAST_ENDED', atSec: Math.max(0, Number(video.currentTime) || 0), startMs: broadcastState.startMs });
        });
        video.addEventListener('pause', () => {
            if (broadcastPendingPhases.get(video) === 'pause') {
                broadcastPendingPhases.delete(video);
                confirmBroadcastAlignment(video);
                return;
            }
            // Only the admin pauses the channel; a viewer's media resumes at once.
            // A hidden tab resumes on return (the browser may keep pausing muted
            // background media), and repeated pauses fall back to the short delay.
            // Media that runs out pauses itself (YouTube may report the pause just
            // before «ended»): that is the end of the show, never an admin pause.
            if (broadcastState?.admin) { if (!video.ended && !broadcastMediaAtEnd(video)) reportAdminAction('pause', video); return; }
            if (document.hidden) return;
            if (Date.now() - (broadcastViewerResumes.get(video) || 0) < 500) { settle(); return; }
            broadcastViewerResumes.set(video, Date.now());
            enforceBroadcast(video);
        });
        video.addEventListener('play', () => {
            if (broadcastPendingPhases.get(video) === 'play') {
                broadcastPendingPhases.delete(video);
                return;
            }
            if (broadcastState?.admin) reportAdminAction('resume', video); else settle();
        });
        // A seek can finish long after the press that started it.
        video.addEventListener('seeking', () => {
            if (broadcastPendingSeeks.has(video) || !broadcastState?.admin) return;
            if (takeAdminIntent('seek')) broadcastGestureSeeks.add(video);
        });
        video.addEventListener('seeked', () => {
            const gesture = broadcastGestureSeeks.has(video) || null;
            broadcastGestureSeeks.delete(video);
            const commanded = broadcastPendingSeeks.get(video);
            if (Number.isFinite(commanded?.target) && Math.abs(video.currentTime - commanded.target) <= 2) {
                broadcastPendingSeeks.delete(video);
                confirmBroadcastAlignment(video);
                return; // A slow programmatic seek can finish after the time-based suppression window.
            }
            if (broadcastState?.admin) reportAdminAction('seek', video, gesture); else settle();
        });
        enforceBroadcast(video, { force: true });
    }

    function blockBroadcastKeys(event) {
        if (!broadcastState || broadcastState.admin) return;
        const keys = [' ', 'k', 'K', 'j', 'J', 'l', 'L', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'MediaPlayPause', 'MediaPause', 'MediaPlay', 'MediaStop'];
        if (keys.includes(event.key) || /^[0-9]$/.test(event.key)) {
            event.stopImmediatePropagation();
            event.preventDefault();
        }
    }

    // Inline display rules set by the player win over stylesheets, so hide in place.
    function applyBroadcastChrome() {
        if (!broadcastState) return;
        const viewer = !broadcastState.admin;
        document.documentElement.classList.toggle('mre-broadcast-viewer', viewer);
        // The programme owns the episode for viewers and administrators alike.
        document.querySelectorAll('[data-player-episode-action], .provider-native-episode-nav').forEach(button => {
            button.style.setProperty('display', 'none', 'important');
        });
        // Play/pause belongs to the admin: viewers get neither the dock nor the centre button.
        document.querySelectorAll('.player-control-button--primary, .player-center-action').forEach(button => {
            if (viewer) {
                if (!button.dataset.mrePrevDisplay && button.style.display && button.style.display !== 'none') {
                    button.dataset.mrePrevDisplay = button.style.display;
                }
                button.style.setProperty('display', 'none', 'important');
            } else if (button.style.getPropertyValue('display') === 'none') {
                if (button.dataset.mrePrevDisplay) {
                    button.style.display = button.dataset.mrePrevDisplay;
                } else {
                    button.style.removeProperty('display');
                }
            }
        });
        // Hardware media keys and the browser's media controls pause without a key event.
        // For the admin they (and the picture-in-picture buttons) are real commands.
        if (broadcastMediaSessionViewer !== viewer && navigator.mediaSession?.setActionHandler) {
            broadcastMediaSessionViewer = viewer;
            const adminHandlers = {
                play: () => { markAdminIntent('toggle'); const media = getRoomSyncVideo(); if (media) tryPlay(media).catch(() => {}); },
                pause: () => { markAdminIntent('toggle'); getRoomSyncVideo()?.pause(); }
            };
            ['play', 'pause', 'stop', 'seekbackward', 'seekforward', 'seekto'].forEach(action => {
                try { navigator.mediaSession.setActionHandler(action, viewer ? () => {} : (adminHandlers[action] || null)); } catch { /* unsupported action */ }
            });
        }
    }

    function applyBroadcastState(data) {
        const startMs = Number(data.startMs);
        if (!Number.isFinite(startMs) || startMs <= 0) return;
        const pausedAtSec = data.pausedAtSec === null || data.pausedAtSec === undefined ? NaN : Number(data.pausedAtSec);
        const next = {
            startMs,
            pausedAtSec: Number.isFinite(pausedAtSec) && pausedAtSec >= 0 ? pausedAtSec : NaN,
            admin: data.admin === true,
            selection: data.selection || broadcastState?.selection || null,
            selectionReady: data.selectionReady ?? broadcastState?.selectionReady ?? true
        };
        const first = !broadcastState;
        const changed = first || next.admin !== broadcastState.admin
            || next.selectionReady !== broadcastState.selectionReady
            || Math.abs(next.startMs - broadcastState.startMs) > 1500
            || (Number.isFinite(next.pausedAtSec) !== Number.isFinite(broadcastState.pausedAtSec))
            || (Number.isFinite(next.pausedAtSec) && Math.abs(next.pausedAtSec - broadcastState.pausedAtSec) > 1);
        broadcastState = next;
        if (first) {
            const style = document.createElement('style');
            style.textContent = '.mre-broadcast-viewer .player-progress-track { pointer-events: none !important; }'
                + ' .mre-broadcast-viewer .player-center-action, .mre-broadcast-viewer .player-control-button--primary { display: none !important; }';
            (document.head || document.documentElement).appendChild(style);
            window.addEventListener('keydown', blockBroadcastKeys, true);
            installAdminIntentListeners();
            const onBroadcastVolumeChange = event => {
                const media = event.target;
                if (!broadcastMutedReported || broadcastUnmutedReported || !broadcastVideos.has(media)) return;
                if (media.muted || !(media.volume > 0)) return;
                broadcastUnmutedReported = true;
                postToHost({ type: 'BROADCAST_UNMUTED' });
            };
            const onBroadcastVideoClick = event => {
                if (!broadcastState || broadcastState.admin || event.detail === 2) return;
                if (event.target?.closest?.('video')) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
            };
            const onBroadcastEpisodeClick = event => {
                if (!broadcastState || nativeSelectionOperation) return;
                const target = event.target?.closest?.('[data-player-episode-action], .provider-native-episode-nav, [data-select="seasonType1"], [data-select="episodeType1"], div[class*="item_"]');
                if (!target) return;
                const label = String(target.textContent || '').toLowerCase();
                if (target.matches('[data-player-episode-action], .provider-native-episode-nav, [data-select]')
                    || label.includes('сезон') || label.includes('серия')) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
            };
            const onBroadcastVisibility = () => {
                if (document.visibilityState === 'visible') enforceBroadcast(undefined, { force: !broadcastState?.admin });
            };
            document.addEventListener('volumechange', onBroadcastVolumeChange, true);
            document.addEventListener('click', onBroadcastVideoClick, true);
            document.addEventListener('click', onBroadcastEpisodeClick, true);
            document.addEventListener('visibilitychange', onBroadcastVisibility);
            const broadcastInterval = setInterval(() => {
                if (!broadcastState) return;
                document.querySelectorAll('video:not(.ghost-video):not(.rmp-ad-vast-video-player)').forEach(watchBroadcastVideo);
                applyBroadcastChrome();
                if (!broadcastState.admin || broadcastState.selectionReady === false || !broadcastAlignedVideos.has(getRoomSyncVideo())) enforceBroadcast();
            }, 1000);
            window.addEventListener('pagehide', () => {
                clearInterval(broadcastInterval);
                window.removeEventListener('keydown', blockBroadcastKeys, true);
                document.removeEventListener('volumechange', onBroadcastVolumeChange, true);
                document.removeEventListener('click', onBroadcastVideoClick, true);
                document.removeEventListener('click', onBroadcastEpisodeClick, true);
                document.removeEventListener('visibilitychange', onBroadcastVisibility);
            }, { once: true });
        }
        document.querySelectorAll('video:not(.ghost-video):not(.rmp-ad-vast-video-player)').forEach(watchBroadcastVideo);
        applyBroadcastChrome();
        // A new timeline (admin action, clock fix) is applied to everyone, admin included.
        if (changed) enforceBroadcast(undefined, { force: true });
        relayBroadcastState(broadcastState);
    }

    function clearRoomSyncTelemetry() {
        roomSyncTelemetryDisposers.forEach(dispose => dispose());
        roomSyncTelemetryDisposers = [];
        roomSyncTelemetryVideo = null;
    }

    // KinoGo can replace its media element while the iframe itself stays alive.
    // Keep the room subscription attached to the current media element instead
    // of silently observing the detached one.
    // Allplay (KinoGo balancers) attaches the episode stream only from its own
    // play control; before that the element holds a one-second placeholder and a
    // direct play() never loads the episode. Our controls call play() from this
    // isolated world, so redirect only those calls to the provider control.
    function bridgeProviderPlayStart(video) {
        if (!video?.classList?.contains('allplay__video') || video.mreProviderPlayBridge) return;
        video.mreProviderPlayBridge = true;
        video.play = function play() {
            const notStarted = this.readyState < 2 || !(Number(this.duration) > 1);
            const nativePlay = notStarted
                ? document.querySelector('.allplay__controls__item.allplay__control')
                : null;
            if (nativePlay) {
                nativePlay.click();
                return Promise.resolve();
            }
            return HTMLMediaElement.prototype.play.call(this);
        };
    }

    function setPermanentVideo(video) {
        bridgeProviderPlayStart(video);
        permanentVideo = video || null;
        if (!roomSyncSubscriptionId) return;
        if (!permanentVideo) {
            clearRoomSyncTelemetry();
            return;
        }
        attachRoomSyncTelemetry();
    }

    function postRoomSyncMessage(target, origin, payload) {
        if (!target || target !== window.parent) return;
        try {
            target.postMessage(payload, origin && origin !== 'null' ? origin : '*');
        } catch (error) {
            console.warn('[RoomSyncProbe] Could not notify parent:', error.message);
        }
    }

    function roomSyncSnapshot(video = getRoomSyncVideo()) {
        const duration = Number(video?.duration);
        const currentTime = Number(video?.currentTime);
        return {
            available: Boolean(video),
            currentTimeMs: Number.isFinite(currentTime) ? Math.max(0, Math.round(currentTime * 1000)) : null,
            durationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : null,
            paused: video ? Boolean(video.paused) : null,
            readyState: video ? Number(video.readyState || 0) : 0,
        };
    }

    function emitRoomSyncTelemetry(kind) {
        if (!roomSyncSubscriptionId) return;
        const now = Date.now();
        if (kind === 'timeupdate' && now - lastRoomSyncTimeupdateAt < 750) return;
        if (kind === 'timeupdate') lastRoomSyncTimeupdateAt = now;
        if (kind !== 'timeupdate') {
            console.info('[RoomSyncTrace] telemetry-emitted', { kind, subscriptionActive: true });
        }
        postToHost({
            type: 'ROOM_SYNC_TELEMETRY',
            subscriptionId: roomSyncSubscriptionId,
            kind,
            observedAtMs: now,
            ...roomSyncSnapshot(),
        });
    }

    function attachRoomSyncTelemetry() {
        const video = getRoomSyncVideo();
        if (!video || roomSyncTelemetryVideo === video) return;
        clearRoomSyncTelemetry();
        roomSyncTelemetryVideo = video;
        // waiting/playing/canplay let the room pause everyone while one
        // member is still loading.
        ['loadedmetadata', 'play', 'pause', 'seeking', 'seeked', 'ended', 'timeupdate', 'waiting', 'playing', 'canplay'].forEach(kind => {
            const listener = () => emitRoomSyncTelemetry(kind);
            video.addEventListener(kind, listener);
            roomSyncTelemetryDisposers.push(() => video.removeEventListener(kind, listener));
        });
    }

    async function executeRoomSyncCommand(command) {
        const action = String(command?.action || '');
        if (!ROOM_SYNC_TIMELINE_ACTIONS.has(action)) {
            return { ok: false, code: 'INVALID_COMMAND' };
        }
        const video = getRoomSyncVideo();
        if (!video) return { ok: false, code: 'VIDEO_UNAVAILABLE' };
        if (action === 'play') {
            await video.play();
        } else if (action === 'pause') {
            video.pause();
        } else if (action === 'seek') {
            const targetMs = Number(command.positionMs);
            const durationMs = Number(video.duration) * 1000;
            if (!Number.isFinite(targetMs) || targetMs < 0
                || (Number.isFinite(durationMs) && durationMs > 0 && targetMs > durationMs)) {
                return { ok: false, code: 'INVALID_POSITION' };
            }
            video.currentTime = targetMs / 1000;
        }
        attachRoomSyncTelemetry();
        return { ok: true, code: 'APPLIED' };
    }

    // Ambient light (src/pages/movie-details/PlayerAmbientLight.js). While the film page keeps
    // asking (PLAYER_AMBIENT_START), a provider frame sends it a 48x27 copy of its picture.
    // A picture from another site without CORS cannot be read here; the page then captures
    // its own tab instead. On the extension page the host draws its videos itself.
    const AMBIENT_WIDTH = 48;
    const AMBIENT_HEIGHT = 27;
    const AMBIENT_SAMPLE_MS = 200;
    const AMBIENT_SLOW_MS = 1000;
    const AMBIENT_LEASE_MS = 6000;
    const AMBIENT_STATUSES = new Set(['on', 'off', 'needs-access']);
    let ambientRequestId = null;
    let ambientStatus = null;
    let ambientSampling = false;
    let ambientLeaseUntil = 0;
    let ambientTimer = null;
    let ambientContext = null;

    function readAmbientStatus() {
        if (isExtensionPageContext()) return window.movieAmbientLight?.status || null;
        return ambientRequestId === null ? null : ambientStatus;
    }

    function setAmbientLight(enabled) {
        // Sent inside the menu click: the page may need it to ask Chrome for capture access.
        if (isExtensionPageContext()) {
            window.dispatchEvent(new CustomEvent('movie-player-ambient-set', { detail: { enabled } }));
        } else if (ambientRequestId !== null) {
            postToHost({ type: 'PLAYER_AMBIENT_SET', requestId: ambientRequestId, enabled });
        }
    }

    function sampleAmbientFrame() {
        ambientTimer = null;
        if (!ambientSampling || ambientRequestId === null || Date.now() > ambientLeaseUntil) return;
        const video = permanentVideo || document.querySelector('video:not(.ghost-video)');
        let delay = AMBIENT_SAMPLE_MS;
        if (!video || !video.videoWidth || !video.videoHeight) {
            postToHost({ type: 'PLAYER_AMBIENT_UNAVAILABLE', requestId: ambientRequestId, reason: 'no-video' });
            delay = AMBIENT_SLOW_MS;
        } else {
            try {
                if (!ambientContext) {
                    const canvas = document.createElement('canvas');
                    canvas.width = AMBIENT_WIDTH;
                    canvas.height = AMBIENT_HEIGHT;
                    ambientContext = canvas.getContext('2d', { willReadFrequently: true });
                }
                ambientContext.drawImage(video, 0, 0, AMBIENT_WIDTH, AMBIENT_HEIGHT);
                const { data } = ambientContext.getImageData(0, 0, AMBIENT_WIDTH, AMBIENT_HEIGHT);
                postToHost({
                    type: 'PLAYER_AMBIENT_FRAME', requestId: ambientRequestId,
                    width: AMBIENT_WIDTH, height: AMBIENT_HEIGHT, pixels: data
                });
                // A paused picture changes only on a seek.
                if (video.paused) delay = AMBIENT_SLOW_MS;
            } catch {
                postToHost({ type: 'PLAYER_AMBIENT_UNAVAILABLE', requestId: ambientRequestId, reason: 'protected' });
                delay = AMBIENT_SLOW_MS * 2;
            }
        }
        ambientTimer = setTimeout(sampleAmbientFrame, delay);
    }

    window.addEventListener('message', (event) => {
        if (isExtensionPageContext() || !isTrustedHostMessage(event)) return;
        if (event.data?.type !== 'PLAYER_AMBIENT_START' || !Number.isSafeInteger(event.data.requestId)) return;
        ambientRequestId = event.data.requestId;
        ambientStatus = AMBIENT_STATUSES.has(event.data.status) ? event.data.status : 'off';
        ambientSampling = event.data.sampling === true && ambientStatus !== 'off';
        ambientLeaseUntil = Date.now() + AMBIENT_LEASE_MS;
        if (!ambientSampling) {
            clearTimeout(ambientTimer);
            ambientTimer = null;
        } else if (ambientTimer === null) {
            sampleAmbientFrame();
        }
    });

    // «Кинозал»'s mini window: the picture sits in the page's corner with its own row under
    // it (pause, expand, close), so the player's dock, centre button, skip button, settings and
    // prompts stay hidden even on pause. Subtitles stay. Sent by the host (PLAYER_PRESENTATION).
    let miniPresentationStyle = null;
    window.addEventListener('message', (event) => {
        if (!isTrustedHostMessage(event)) return;
        if (event.data?.type !== 'PLAYER_PRESENTATION') return;
        const mini = event.data.mini === true;
        if (mini && !miniPresentationStyle) {
            miniPresentationStyle = document.createElement('style');
            miniPresentationStyle.textContent = '.mre-mini .player-control-dock, .mre-mini .player-center-action,'
                + ' .mre-mini .player-skip, .mre-mini .player-settings-menu, .mre-mini .player-shortcut-help'
                + ' { display: none !important; }';
            (document.head || document.documentElement).appendChild(miniPresentationStyle);
        }
        if (mini) closePanel(activeWrapper);
        document.documentElement.classList.toggle('mre-mini', mini);
        if (typeof event.data.fullscreen !== 'boolean' || event.data.fullscreen === hostFullscreen) return;
        hostFullscreen = event.data.fullscreen;
        refreshFullscreen();
    });

    /**
     * Takes the player down and forgets its video. A frame is asked by RESET_PERMANENT_VIDEO; the page
     * calls it for its own player, because a message would arrive after the next player was built and
     * leave that one without its listeners.
     */
    function resetPlayer() {
        teardownActiveWrapper();
        setPermanentVideo(null);
        selectionOperationGeneration += 1;
        if (nativeSelectionReportTimer !== null) {
            clearTimeout(nativeSelectionReportTimer);
            nativeSelectionReportTimer = null;
        }
        pendingActiveEpisodeLabel = null;
        structuredPlaybackState = null;
        canonicalPickerRequested = false;
        nativeSelectionOperation = null;
        canonicalSelectionContext = null;
        canonicalSelectionReady = false;
        canonicalSelectionStabilizingUntil = 0;
        canonicalSelectionConfirmed = false;
        canonicalSelectionAppliedAt = 0;
        canonicalSelectionReapplies = 0;
        lastNativeSelectionKey = null;
    }

    window.addEventListener('message', (event) => {
        if (!isTrustedHostMessage(event)) return;
        if (event.data?.type === 'RESET_PERMANENT_VIDEO') {
            resetPlayer();
        } else if (event.data?.type === 'PLAYER_SOURCE_LIST') {
            hostSourceList = Array.isArray(event.data.sources)
                ? event.data.sources
                    .filter(source => source && typeof source.value === 'string' && typeof source.label === 'string')
                    .slice(0, 40)
                    .map(source => ({
                        value: source.value, label: source.label.slice(0, 80), active: source.active === true,
                        quality: typeof source.quality === 'string' && /^[\w.+-]{1,12}$/.test(source.quality) ? source.quality : null,
                        qualityText: typeof source.qualityText === 'string' && /^[\p{L}\p{N}\s.,+-]{1,32}$/u.test(source.qualityText.trim())
                            ? source.qualityText.trim() : null,
                        signal: Number.isInteger(source.signal) && source.signal >= 0 && source.signal <= 4 ? source.signal : null
                    }))
                : null;
            refreshSourceSection();
        } else if (event.data?.type === 'PLAYER_REMEMBER_STATE') {
            hostRememberChoice = typeof event.data.enabled === 'boolean'
                ? { enabled: event.data.enabled, series: event.data.series === true }
                : null;
            refreshRememberSwitch();
        } else if (event.data?.type === 'PLAYER_LEVELS') {
            hostLevels = {
                volume: event.data.volume, muted: event.data.muted === true,
                rate: event.data.rate, rateLocked: event.data.rateLocked === true
            };
            applyHostLevels();
        } else if (event.data?.type === 'SEASONVAR_PLAYBACK_STATE') {
            structuredPlaybackState = event.data;
        } else if (event.data?.type === 'PLAYER_EPISODE_NAVIGATION_STATE') {
            hostEpisodeNavigation = {
                enabled: event.data.enabled === true,
                hasPrevious: event.data.hasPrevious === true,
                hasNext: event.data.hasNext === true,
                picker: event.data.picker === true
            };
            if (event.data.enabled !== true && event.data.film === true) hostEpisodeNavigation.film = true;
            syncEpisodesButton();
            applyCanonicalPickerVisibility();
            refreshEpisodeNavigation();
            openFirstFilmPart();
        } else if (event.data?.type === 'SET_CANONICAL_PICKER_MODE') {
            const activeStabilizationUntil = canonicalSelectionStabilizingUntil > Date.now()
                ? canonicalSelectionStabilizingUntil
                : 0;
            const previousHostKey = selectionKey(canonicalSelectionContext);
            canonicalPickerRequested = Boolean(event.data.enabled);
            canonicalSelectionContext = canonicalPickerRequested
                && Number.isInteger(Number(event.data.seasonNumber))
                && Number(event.data.seasonNumber) > 0
                && Number.isInteger(Number(event.data.episodeNumber))
                && Number(event.data.episodeNumber) > 0
                ? {
                    seasonNumber: Number(event.data.seasonNumber),
                    episodeNumber: Number(event.data.episodeNumber),
                    providerId: event.data.providerId || null,
                    selectionVersion: Number.isInteger(event.data.selectionVersion)
                        ? event.data.selectionVersion
                        : null
                }
                : null;
            canonicalSelectionReady = !canonicalPickerRequested || !canonicalSelectionContext;
            // The host repeats its episode often; only another one needs confirming again.
            if (selectionKey(canonicalSelectionContext) !== previousHostKey) {
                canonicalSelectionConfirmed = false;
                canonicalSelectionAppliedAt = 0;
                canonicalSelectionReapplies = 0;
            }
            // Initial canonical-mode messages describe host intent; they do
            // not prove that the provider DOM has applied it yet. Only an
            // acknowledged APPLY_PLAYBACK_SELECTION starts the short
            // stabilization window below.
            canonicalSelectionStabilizingUntil = activeStabilizationUntil;
            if (canonicalSelectionContext) {
                lastNativeSelectionKey = selectionKey(canonicalSelectionContext);
            }
            const visibility = scheduleCanonicalPickerVisibility();
            console.info('[ExFsBridgeTrace] cleaner picker mode received', {
                enabled: canonicalPickerRequested,
                location: window.location.href.split('?')[0],
                hostname: window.location.hostname,
                ...visibility
            });
            if (canonicalPickerRequested) {
                scheduleNativeProviderSelectionReport('canonical-mode');
            }
        } else if (event.data?.type === 'APPLY_PLAYBACK_SELECTION') {
            const request = event.data;
            const expectedParent = window.parent && window.parent !== window
                ? window.parent
                : window;
            const requestedSeason = Number(request.seasonNumber);
            const requestedEpisode = Number(request.episodeNumber);
            if (event.source !== expectedParent
                || !Number.isInteger(requestedSeason)
                || requestedSeason < 1
                || !Number.isInteger(requestedEpisode)
                || requestedEpisode < 1
                || (request.providerId != null && typeof request.providerId !== 'string')) {
                console.warn('[ExFsBridgeTrace] cleaner rejected invalid selection request', {
                    requestId: request.requestId || null,
                    hasExpectedParent: event.source === expectedParent,
                    seasonNumber: request.seasonNumber,
                    episodeNumber: request.episodeNumber,
                    providerId: request.providerId || null
                });
                return;
            }
            const operationGeneration = ++selectionOperationGeneration;
            const isCurrentOperation = () => operationGeneration === selectionOperationGeneration;
            nativeSelectionOperation = {
                seasonNumber: requestedSeason,
                episodeNumber: requestedEpisode,
                requestId: request.requestId || null
            };
            canonicalSelectionContext = {
                ...(canonicalSelectionContext || {}),
                seasonNumber: requestedSeason,
                episodeNumber: requestedEpisode,
                providerId: request.providerId || canonicalSelectionContext?.providerId || null
            };
            canonicalSelectionReady = false;
            canonicalSelectionStabilizingUntil = 0;
            canonicalSelectionConfirmed = false;
            console.info('[ExFsBridgeTrace] cleaner selection message received', {
                requestId: request.requestId,
                providerId: request.providerId || null,
                seasonNumber: request.seasonNumber,
                episodeNumber: request.episodeNumber,
                location: window.location.href.split('?')[0],
                hostname: window.location.hostname
            });
            const dispatchResult = async () => {
                if (!isCurrentOperation()) return false;
                const applySelection = window.movieExtension_applySelection;
                console.info('[ExFsBridgeTrace] cleaner selection handler lookup', {
                    requestId: request.requestId,
                    handler: typeof window.movieExtension_applySelection === 'function'
                        ? 'movieExtension_applySelection'
                        : 'none'
                });
                if (typeof applySelection !== 'function') return false;
                try {
                    return await Promise.resolve(applySelection(
                        request.seasonNumber,
                        request.episodeNumber,
                        request.providerId || null,
                        isCurrentOperation
                    )) === true;
                } catch (error) {
                    console.warn('[PlayerCleaner] Native selection dispatch failed:', error);
                    return false;
                }
            };
            const acknowledge = (status, reason) => {
                const ownsOperation = nativeSelectionOperation?.requestId === (request.requestId || null);
                if (ownsOperation && status === 'APPLIED') {
                    lastNativeSelectionKey = selectionKey(nativeSelectionOperation);
                    canonicalSelectionReady = true;
                    canonicalSelectionStabilizingUntil = Date.now() + 2500;
                    canonicalSelectionConfirmed = true;
                    canonicalSelectionAppliedAt = Date.now();
                    canonicalSelectionReapplies = 0;
                }
                if (ownsOperation) {
                    nativeSelectionOperation = null;
                }
                const response = {
                    type: 'PLAYBACK_SELECTION_RESULT',
                    requestId: request.requestId,
                    providerId: request.providerId || null,
                    status,
                    reason,
                    seasonNumber: request.seasonNumber,
                    episodeNumber: request.episodeNumber
                };
                const responseOrigin = event.origin && event.origin !== 'null'
                    ? event.origin
                    : null;
                if (!responseOrigin || !event.source?.postMessage) {
                    console.warn('[ExFsBridgeTrace] cleaner skipped selection result without a trusted reply target', {
                        requestId: request.requestId,
                        responseOrigin
                    });
                    return;
                }
                try {
                    event.source.postMessage(response, responseOrigin);
                } catch {
                    console.warn('[ExFsBridgeTrace] cleaner failed to send selection result', {
                        requestId: request.requestId,
                        responseOrigin
                    });
                }
                console.info('[ExFsBridgeTrace] cleaner selection result sent', {
                    requestId: request.requestId,
                    status,
                    reason
                });
            };
            // Tell the host the request arrived so it stops resending while the
            // provider selector works; a resend would cancel this operation.
            if (event.origin && event.origin !== 'null' && event.source?.postMessage) {
                try {
                    event.source.postMessage({
                        type: 'PLAYBACK_SELECTION_RESULT',
                        requestId: request.requestId,
                        providerId: request.providerId || null,
                        status: 'PENDING',
                        seasonNumber: request.seasonNumber,
                        episodeNumber: request.episodeNumber
                    }, event.origin);
                } catch { /* host gone */ }
            }
            let attemptsLeft = 8;
            const tryDispatch = async () => {
                if (!isCurrentOperation()) {
                    acknowledge('CANCELLED', 'stale-selection');
                    return;
                }
                // Pressing the episode already open would only restart its stream.
                const openEpisode = readNativeProviderSelection();
                if (openEpisode?.seasonNumber === requestedSeason && openEpisode?.episodeNumber === requestedEpisode) {
                    acknowledge('APPLIED', 'provider-already-on-selection');
                    return;
                }
                if (await dispatchResult()) {
                    if (!isCurrentOperation()) {
                        acknowledge('CANCELLED', 'stale-selection');
                        return;
                    }
                    console.log('[PlayerCleaner] Native selection dispatched', {
                        requestId: request.requestId,
                        seasonNumber: request.seasonNumber,
                        episodeNumber: request.episodeNumber
                    });
                    // The provider bridge waits for the selected season/episode
                    // to be reflected in its DOM before resolving. This is an
                    // applied selection, not merely a click dispatch.
                    acknowledge('APPLIED', 'provider-native-selector');
                    reportProviderEpisodeLayout();
                    return;
                }
                if (!isCurrentOperation()) {
                    acknowledge('CANCELLED', 'stale-selection');
                    return;
                }
                if (attemptsLeft-- > 0) {
                    setTimeout(() => { void tryDispatch(); }, 200);
                    return;
                }
                acknowledge('UNAVAILABLE', 'provider-native-selector-not-ready');
            };
            void tryDispatch();
        } else if (event.data?.type === 'BROADCAST_STATE'
            // An embedded extension page (the «Эфир» YouTube player) hands the
            // live page's clock to its own player as a message to itself.
            && (event.source === window.parent || (isExtensionPageContext() && event.source === window))
            && (isTrustedHostMessage(event) || event.data.relayed === true
                || (isExtensionPageContext() && event.origin === window.location.origin))) {
            applyBroadcastState(event.data);
        } else if (event.source === window.parent && event.data?.type === 'ROOM_SYNC_PROBE') {
            const video = getRoomSyncVideo();
            postRoomSyncMessage(event.source, event.origin, {
                type: 'ROOM_SYNC_PROBE_RESULT',
                requestId: event.data.requestId,
                capabilities: {
                    observeTime: Boolean(video),
                    play: Boolean(video && typeof video.play === 'function'),
                    pause: Boolean(video && typeof video.pause === 'function'),
                    seek: Boolean(video && Number.isFinite(Number(video.duration)) && Number(video.duration) > 0),
                    duration: Boolean(video && Number.isFinite(Number(video.duration)) && Number(video.duration) > 0),
                    lockGuestTimeline: false,
                },
                ...roomSyncSnapshot(video),
            });
        } else if (event.source === window.parent && event.data?.type === 'ROOM_SYNC_SUBSCRIBE') {
            roomSyncSubscriptionId = String(event.data.subscriptionId || '');
            if (!/^[A-Za-z0-9_-]{16,128}$/.test(roomSyncSubscriptionId)) {
                roomSyncSubscriptionId = null;
                return;
            }
            console.info('[RoomSyncTrace] subscription-received', { subscriptionActive: true });
            attachRoomSyncTelemetry();
            emitRoomSyncTelemetry('snapshot');
        } else if (event.source === window.parent && event.data?.type === 'ROOM_SYNC_COMMAND') {
            const requestId = String(event.data.requestId || '');
            if (!/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) return;
            void executeRoomSyncCommand(event.data).then(result => {
                postRoomSyncMessage(event.source, event.origin, {
                    type: 'ROOM_SYNC_COMMAND_RESULT',
                    requestId,
                    ...result,
                    ...roomSyncSnapshot(),
                });
            }).catch(error => {
                postRoomSyncMessage(event.source, event.origin, {
                    type: 'ROOM_SYNC_COMMAND_RESULT',
                    requestId,
                    ok: false,
                    code: error?.name === 'NotAllowedError' ? 'PLAYBACK_BLOCKED' : 'COMMAND_FAILED',
                    ...roomSyncSnapshot(),
                });
            });
        }
    });

    function createListenerScope() {
        const disposers = [];
        let disposed = false;

        return {
            listen(target, type, handler, options) {
                if (disposed || !target?.addEventListener) return () => {};
                target.addEventListener(type, handler, options);
                let active = true;
                const remove = () => {
                    if (!active) return;
                    active = false;
                    target.removeEventListener(type, handler, options);
                    const index = disposers.indexOf(remove);
                    if (index >= 0) disposers.splice(index, 1);
                };
                disposers.push(remove);
                return remove;
            },
            addDisposer(disposer) {
                if (typeof disposer !== 'function') return;
                if (disposed) disposer();
                else disposers.push(disposer);
            },
            dispose() {
                if (disposed) return;
                disposed = true;
                while (disposers.length) {
                    try { disposers.pop()(); } catch (error) {
                        console.warn('[PlayerCleaner] Listener teardown failed:', error);
                    }
                }
            },
            get size() { return disposers.length; }
        };
    }

    function closeNightAudio(vid) {
        const graph = vid?._mreNightAudio;
        if (!graph) return;
        try { graph.source?.disconnect?.(); } catch { /* ignore */ }
        try { graph.compressor?.disconnect?.(); } catch { /* ignore */ }
        try { graph.gain?.disconnect?.(); } catch { /* ignore */ }
        try { graph.ctx?.close?.().catch?.(() => {}); } catch { /* ignore */ }
        try { delete vid._mreNightAudio; } catch { vid._mreNightAudio = null; }
    }

    function teardownActiveWrapper() {
        closeNightAudio(permanentVideo);
        window._iframeGhostPlayer?.destroy?.();
        window._iframeGhostPlayer = null;
        activePlaybackRetry?.cancel?.();
        activePlaybackRetry = null;
        activeWrapperListenerScope?.dispose?.();
        activeWrapperListenerScope = null;
        activeSubtitleResizeObserver?.disconnect?.();
        activeSubtitleResizeObserver = null;
        activeSubtitleAppearanceStyle?.remove?.();
        activeSubtitleAppearanceStyle = null;
        activeSubtitleAppearanceWrapper?.classList?.remove('movie-extension-subtitle-host');
        activeSubtitleAppearanceWrapper = null;
        activeSubtitleControlsDock = null;
        syncEpisodesButton = () => {};
        if (subtitleAppearanceSaveTimer) {
            clearTimeout(subtitleAppearanceSaveTimer);
            subtitleAppearanceSaveTimer = null;
            saveSubtitleAppearance();
        }
        activeWrapper = null;
    }

    function activateWrapperListenerScope(scope, wrapper) {
        teardownActiveWrapper();
        activeWrapperListenerScope = scope;
        activeWrapper = wrapper;
    }

    function getPlayerObservationRoot(doc = document) {
        const explicitContainer = doc.getElementById?.('videoContainer')
            || doc.querySelector?.('#videoPlayerModal .video-container')
            || doc.getElementById?.('videoPlayerModal')
            // Third-party embeds such as Venom mount <video> asynchronously inside
            // a stable #player node. Observe it immediately instead of timing out
            // while waiting for the video element itself to exist.
            || doc.getElementById?.('player')
            || doc.querySelector?.('.player-container, .player-clean, .video-wrapper, .native-player-wrapper');
        if (explicitContainer) return explicitContainer;

        const videoParent = doc.querySelector?.('video')?.parentElement;
        return videoParent && videoParent !== doc.body && videoParent !== doc.documentElement
            ? videoParent
            : null;
    }

    function mutationsWithinRoot(mutations, root) {
        if (!root) return false;
        return Array.from(mutations || []).some(mutation =>
            mutation?.target === root || root.contains?.(mutation?.target)
        );
    }

    function needsPlayerReconciliation(mutation) {
        const target = mutation?.target;
        // Timeline, loader and menu rendering belongs to this cleaner. It must
        // not repeatedly scan the provider DOM just because its controls change.
        if (!target?.closest?.('.native-player-wrapper')) return true;
        const isMediaNode = node => node?.nodeType === 1
            && (node.matches?.('video:not(.ghost-video), source')
                || node.querySelector?.('video:not(.ghost-video), source'));
        if (mutation.type === 'attributes') {
            return mutation.attributeName === 'src' && isMediaNode(target);
        }
        return [...(mutation.addedNodes || []), ...(mutation.removedNodes || [])].some(isMediaNode);
    }

    function cleanupCleanerOwnedIframes(root) {
        if (!root?.querySelectorAll) return 0;
        let removed = 0;
        root.querySelectorAll('iframe[data-player-cleaner-owned="true"][data-player-cleaner-stale="true"]')
            .forEach(iframe => {
                if (iframe.dataset.playerSourceActive === 'true') return;
                iframe.remove();
                removed += 1;
            });
        return removed;
    }

    const PLAYER_SHORTCUT_KEYS = new Set([' ', 'k', 'j', 'l', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'f', 'm', 'c', 'n', 's', 'e', '<', '>', '?']);
    /** By the key's place on the keyboard (event.code), so the Russian layout works too: it has no < and > at all. */
    const SHIFTED_SHORTCUTS = { Comma: '<', Period: '>', Slash: '?' };
    const shortcutKeyOf = event => {
        const code = String(event?.code || '');
        const letter = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
        if (letter && PLAYER_SHORTCUT_KEYS.has(letter) && !event.shiftKey) return letter;
        return (event?.shiftKey && SHIFTED_SHORTCUTS[code]) || String(event?.key || '').toLowerCase();
    };

    // The panels inside the picture, one open at a time: the settings and the list of keys.
    const PANEL_PARTS = '.player-settings-menu, .player-settings-button, .player-shortcut-help';
    function openPanelOf(container) {
        const keys = container?.querySelector?.('.player-shortcut-help');
        if (keys && !keys.hidden) return keys;
        const settings = container?.querySelector?.('.player-settings-menu');
        return settings && settings.style.display !== 'none' ? settings : null;
    }
    /** Escape (`refocus`: a gear reached by Tab gets the focus back), a press beside the panel and the film page's word close it. */
    function closePanel(container, { refocus = false } = {}) {
        const panel = openPanelOf(container);
        if (!panel) return false;
        if (panel.matches('.player-shortcut-help')) panel.hidden = true;
        else {
            panel.style.display = 'none';
            if (refocus) container.tabbedGear?.focus();
        }
        return true;
    }

    // Clicks that belong to a control rather than to the picture.
    const PICTURE_CLICK_EXCLUDED = 'button, a, input, select, textarea, [role="button"], [role="slider"], [role="menu"], '
        + '[role="menuitem"], [role="dialog"], .player-control-dock, .top-controls-bar, .player-settings-menu, '
        + '.player-shortcut-help, #skipOpeningBtn';

    /**
     * A click on the picture pauses or resumes, as in any player. A provider player
     * that does it itself (Ex-FS listens on its own video) has already toggled by the
     * time the click reaches the wrapper, so the state at the press decides whether
     * anything is left to do: one click is always one toggle, never two. A press beside
     * an open panel closes it, and on the picture that is all it does.
     */
    function bindPictureToggle({ container, getVideo, scope }) {
        let pausedAtPress = null;
        let besideAtPress = false;
        const besidePanel = event => !event.target?.closest?.(PANEL_PARTS);
        // Only controls inside the player count: in the extension page the whole
        // player modal is a [role="dialog"] above the video.
        const onPicture = event => {
            if (event.button !== 0) return false;
            const control = event.target?.closest?.(PICTURE_CLICK_EXCLUDED);
            return !control || control === container || !container.contains(control);
        };
        scope.listen(container, 'pointerdown', event => {
            pausedAtPress = onPicture(event) ? (getVideo()?.paused ?? null) : null;
            besideAtPress = besidePanel(event);
        }, true);
        // Capture single-clicks on the picture before they reach the provider's own
        // <video> or document listeners (VidLink/Vidstack has a delayed click-to-pause
        // handler that otherwise undoes our play() a moment later).
        scope.listen(container, 'click', event => {
            const pressed = pausedAtPress;
            pausedAtPress = null;
            const closed = besideAtPress && besidePanel(event) && closePanel(container);
            besideAtPress = false;
            if (event.detail !== 1 || pressed === null || !onPicture(event)) return;
            event.stopPropagation();
            if (closed) return;
            // In a broadcast, viewers cannot toggle play/pause; the admin can.
            if (broadcastState) {
                if (!broadcastState.admin) return;
                markAdminIntent('toggle');
            }
            const media = getVideo();
            if (!media || !container.isConnected || media.paused !== pressed) return;
            if (media.paused) tryPlay(media).catch(() => {});
            else media.pause();
        }, true);
    }

    function bindPlayerAccessibility({ container, getVideo, scope, slider, toggleFullscreen, toggleSubtitles, onSeek, onVolume, setVolume, getVolume, toggleMute, changeRate, nextEpisode, skipNow, toggleEpisodes, hasKey = () => true, isFilm = () => false }) {
        // Text fields, menus and dialogs keep their own keys. Player buttons do not
        // swallow shortcuts: arrows and letters always reach the player, and only a
        // keyboard-focused (Tab) control keeps Space/Enter as its own activation.
        const ignored = target => Boolean(target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="menu"],.player-settings-menu,dialog'));
        const keyboardFocusedControl = target => {
            const control = target?.closest?.('button,[role="button"]');
            try { return Boolean(control?.matches(':focus-visible')); } catch { return false; }
        };
        const SEEK_KEYS = { j: -10, l: 10, arrowleft: -5, arrowright: 5 };
        // A torrent still being prepared spans the whole film, but keys stop where it can play.
        const seek = value => {
            if (!container.isConnected) return;
            const media = getVideo();
            const span = window.PlayerMediaControls.Timeline.describe(media);
            if (media && span.availableEnd > 0) media.currentTime = Math.max(0, Math.min(span.availableEnd, value));
        };
        // The list of keys: «?» and the settings open it. Drawn anew each time, in the language of the moment and
        // without the keys that do nothing in what plays now.
        const help = document.createElement('div');
        help.className = 'popover-surface player-shortcut-help'; help.hidden = true;
        help.setAttribute('role', 'status');
        container.appendChild(help);
        const openKeys = () => {
            closePanel(container);
            const rows = [
                ['k', [pt('key_space', 'Пробел'), 'K'], pt('key_pause', 'Пауза')],
                ['arrowleft', ['←', '→'], pt('key_seek', 'Перемотка на 5 секунд')],
                ['j', ['J', 'L'], pt('key_seek_far', 'Перемотка на 10 секунд')],
                ['arrowup', ['↑', '↓'], pt('key_volume', 'Громче и тише')],
                ['m', ['M'], pt('key_mute', 'Выключить звук')],
                ['f', ['F'], pt('fullscreen', 'Полный экран')],
                ['c', ['C'], pt('subtitles', 'Субтитры')],
                ['<', ['&lt;', '&gt;'], pt('key_speed', 'Медленнее и быстрее')],
                ['s', ['S'], isFilm() ? pt('skip_credits', 'Пропустить титры') : pt('skip_intro', 'Пропустить заставку')],
                ['n', ['N'], isFilm() ? pt('next_part', 'Следующая часть') : pt('next_episode', 'Следующая серия')],
                ['e', ['E'], pt('key_episodes', 'Список серий')],
                ['?', ['?'], pt('key_help', 'Этот список')]
            ].filter(([key]) => hasKey(key));
            help.hidden = false;
            help.innerHTML = `<div class="player-shortcut-help__head"><b>${pt('keys_title', 'Горячие клавиши')}</b><button type="button" class="player-shortcut-help__close" aria-label="${pt('close', 'Закрыть')}">${PLAYER_ICONS.close}</button></div>
                <div class="player-shortcut-help__body"><dl>${rows.map(([, names, text]) => `<div><dt>${names.map(name => `<kbd>${name}</kbd>`).join('')}</dt><dd>${text}</dd></div>`).join('')}</dl></div>`;
            help.querySelector('dl').style.setProperty('--rows', Math.ceil(rows.length / 2));
            help.querySelector('button').onclick = () => closePanel(container);
        };
        /** Runs one shortcut; returns false when the key is not a player shortcut. */
        const runShortcut = rawKey => {
            const media = getVideo();
            const key = String(rawKey || '').toLowerCase();
            if (!media || !container.isConnected || !PLAYER_SHORTCUT_KEYS.has(key)) return false;
            if (broadcastShortcutBlocked(key)) return true;
            if (key === ' ' || key === 'k') { if (media.paused) media.play().catch(() => {}); else media.pause(); }
            else if (Object.hasOwn(SEEK_KEYS, key)) { seek(media.currentTime + SEEK_KEYS[key]); onSeek?.(SEEK_KEYS[key]); }
            else if (key === 'arrowup' || key === 'arrowdown') {
                // Through the volume controller: it re-applies its own intended volume
                // on every volumechange, so a direct write would be reverted.
                // The viewer's level, not the provider's mute: a press must not save its 0.
                const base = getVolume ? getVolume() : (media.muted ? 0 : media.volume);
                const next = Math.round(Math.max(0, Math.min(1, base + (key === 'arrowup' ? .05 : -.05))) * 100) / 100;
                if (setVolume) setVolume(next, next === 0); else media.volume = next;
                onVolume?.(next * 100);
            }
            else if (key === 'f') toggleFullscreen?.();
            else if (key === 'm') { if (toggleMute) toggleMute(); else media.muted = !media.muted; }
            else if (key === 'c') toggleSubtitles?.();
            else if (key === 'n') nextEpisode?.();
            else if (key === 's') skipNow?.();
            else if (key === 'e') toggleEpisodes?.();
            else if (key === '<' || key === '>') changeRate?.(key === '>' ? 1 : -1);
            else if (key === '?') { if (help.hidden) openKeys(); else closePanel(container); }
            return true;
        };
        // Escape belongs to the open panel wherever the focus is: passed on, it would close the page's whole player
        // instead. A dialog above the player keeps its own. With no panel here the film page decides what it closes:
        // the keys of a source's frame never reach it.
        const takeEscape = target => {
            if (!container.contains(target) && !target?.contains?.(container)) return false;
            if (closePanel(container, { refocus: true })) return true;
            if (!isExtensionPageContext()) postToHost({ type: 'PLAYER_ESCAPE' });
            return false;
        };
        // Capture on window, before the provider page sees the key: provider players
        // bind their own Space/arrow handlers to the same video, and both toggling
        // play/pause would cancel each other out.
        scope.listen(window, 'keydown', event => {
            if (!container.isConnected || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
            if (event.key === 'Escape' && takeEscape(event.target)) {
                event.preventDefault(); event.stopImmediatePropagation();
                return;
            }
            if (ignored(event.target)) return;
            const key = shortcutKeyOf(event);
            if ((key === ' ' || key === 'enter') && keyboardFocusedControl(event.target)) return;
            if (!PLAYER_SHORTCUT_KEYS.has(key) || !getVideo()) return;
            event.preventDefault(); event.stopImmediatePropagation();
            runShortcut(key);
        }, true);
        // Swallow the matching keyup too: some providers toggle on keyup instead.
        scope.listen(window, 'keyup', event => {
            if (!container.isConnected || event.ctrlKey || event.altKey || event.metaKey || ignored(event.target)) return;
            const key = shortcutKeyOf(event);
            if ((key === ' ' || key === 'enter') && keyboardFocusedControl(event.target)) return;
            if (!PLAYER_SHORTCUT_KEYS.has(key) || !getVideo()) return;
            event.preventDefault(); event.stopImmediatePropagation();
        }, true);
        // The host page forwards shortcuts pressed while its focus is outside this frame.
        scope.listen(window, 'message', event => {
            if (!isTrustedHostMessage(event)) return;
            if (event.data.type === 'PLAYER_SHORTCUT') runShortcut(event.data.key);
            else if (event.data.type === 'PLAYER_MENU_CLOSE') closePanel(container);
        });
        // A mouse click leaves focus on the clicked control, and Space would then
        // re-click it instead of pausing. Mouse clicks hand focus back to the page;
        // the settings menu keeps focus for its own keyboard navigation.
        scope.listen(container, 'click', event => {
            if (event.detail === 0) return;
            const control = event.target?.closest?.('button,[role="button"],[role="slider"]');
            if (!control || control.closest('.player-settings-menu') || control.matches('.player-settings-button')) return;
            if (document.activeElement === control) control.blur();
        });
        if (slider) {
            slider.tabIndex = 0; slider.classList.add('player-keyboard-action'); slider.setAttribute('role', 'slider'); slider.setAttribute('aria-label', pt('seek', 'Перемотка'));
            slider.setAttribute('aria-valuemin', '0');
            const update = () => {
                const media = getVideo();
                const duration = window.PlayerMediaControls.Timeline.describe(media).duration;
                const time = Number.isFinite(media?.currentTime) ? media.currentTime : 0;
                slider.setAttribute('aria-valuemax', String(Math.floor(duration)));
                slider.setAttribute('aria-valuenow', String(Math.floor(time)));
                const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
                slider.setAttribute('aria-valuetext', `${clock(time)} / ${clock(duration)}`);
            };
            scope.listen(slider, 'keydown', event => {
                const media = getVideo();
                if (!media || !Number.isFinite(media.duration)) return;
                const targets = { Home: 0, End: window.PlayerMediaControls.Timeline.describe(media).availableEnd, PageUp: media.currentTime + 60, PageDown: media.currentTime - 60, ArrowLeft: media.currentTime - 5, ArrowRight: media.currentTime + 5 };
                if (!Object.hasOwn(targets, event.key)) return;
                event.preventDefault(); event.stopPropagation();
                if (broadcastState && !broadcastState.admin) return; // The channel owns the position.
                markAdminIntent('seek');
                seek(targets[event.key]); update();
            });
            const media = getVideo();
            if (media) for (const event of ['timeupdate', 'durationchange', 'loadedmetadata', 'extension-timeline-change']) scope.listen(media, event, update);
            update();
        }
        scope.listen(container, 'keydown', event => {
            const menu = event.target.closest?.('.player-settings-menu');
            if (!menu || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            // Two columns: ↑/↓/Home/End move within the focused column; → goes from the
            // sections to the open section's choices, ← back to its section.
            const cats = menu.querySelector(':scope > .player-settings-menu__cats');
            const pane = menu.querySelector(':scope > .player-settings-menu__pane');
            const usable = root => [...root.querySelectorAll('button,[role="button"],input,select')].filter(item => !item.disabled && !item.hidden);
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                if (!cats || !pane || event.target.matches?.('input,select')) return;
                const target = event.key === 'ArrowRight' && cats.contains(event.target)
                    ? (pane.querySelector('[aria-checked="true"]') || usable(pane)[0])
                    : event.key === 'ArrowLeft' && pane.contains(event.target) ? cats.querySelector('.is-current') : null;
                target?.focus();
                event.preventDefault(); event.stopPropagation();
                return;
            }
            const column = (cats && cats.contains(event.target) && cats) || (pane && pane.contains(event.target) && pane) || menu;
            const items = usable(column);
            if (items.length) {
                const index = items.indexOf(document.activeElement);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                items[next].focus();
            }
            event.preventDefault(); event.stopPropagation();
        });
        const session = window.navigator?.mediaSession;
        if (session) {
            const current = () => container.isConnected ? getVideo() : null;
            const actions = {
                play: () => current()?.play().catch(() => {}), pause: () => current()?.pause(),
                seekto: detail => { if (Number.isFinite(detail.seekTime)) seek(detail.seekTime); },
                previoustrack: () => container.querySelector('[data-player-episode-action="previous"]:not(:disabled)')?.click(),
                nexttrack: () => container.querySelector('[data-player-episode-action="next"]:not(:disabled)')?.click()
            };
            const owned = [];
            for (const [action, handler] of Object.entries(actions)) {
                try { session.setActionHandler(action, handler); owned.push(action); } catch { /* Platform capability varies. */ }
            }
            try { if (typeof window.MediaMetadata === 'function') session.metadata = new window.MediaMetadata({ title: document.title || 'MovieList' }); } catch { /* Optional API. */ }
            scope.addDisposer(() => {
                for (const action of owned) { try { session.setActionHandler(action, null); } catch { /* Optional API. */ } }
                try { session.metadata = null; } catch { /* Optional API. */ }
            });
        }
        scope.addDisposer(() => help.remove());
        return { openKeys };
    }

    function makeKeyboardActivatable(element, label) {
        if (!element) return;
        element.setAttribute('role', 'button');
        element.tabIndex = 0;
        if (label) element.setAttribute('aria-label', label);
        element.classList.add('player-keyboard-action');
        element.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            // Focus left by a mouse click: Space belongs to play/pause, not this control.
            let keyboardFocus = true;
            try { keyboardFocus = element.matches(':focus-visible'); } catch { /* Older engines. */ }
            if (event.key === ' ' && !keyboardFocus) return;
            event.preventDefault();
            element.click();
        });
    }
    
    // Opening and credits skip (PlayerSkipControls). The host answers
    // PLAYER_SKIP_SEGMENTS_REQUEST with the episode's segments; only its latest answer counts.
    let skipControls = null;
    let skipSegmentsRequest = { id: 0, video: null, src: '' };
    let skipAutomaticBlocked = false;
    // A film's chapters come with `film: true` ({ key: 'film:<id>', pending }); null for a series.
    let skipFilm = null;
    // What the host still wants found in an episode of a series: { key, credits }; null for a film.
    let skipEpisode = null;
    const requestSkipSegments = (videoEl, { force = false } = {}) => {
        if (!videoEl || !skipControls || (permanentVideo && videoEl !== permanentVideo)) return;
        const duration = Number(videoEl.duration);
        if (!Number.isFinite(duration) || duration < 60) return;
        const src = videoEl.currentSrc || videoEl.src || '';
        if (!force && skipSegmentsRequest.video === videoEl && skipSegmentsRequest.src === src) return;
        skipSegmentsRequest = { id: skipSegmentsRequest.id + 1, video: videoEl, src };
        postToHost({ type: 'PLAYER_SKIP_SEGMENTS_REQUEST', requestId: skipSegmentsRequest.id, duration });
    };
    
    // Subtitle Persistence Keys (Shared)
    const SUB_ENABLED_KEY = 'movieExtension_subs_enabled';
    const SUB_TRACK_KEY = 'movieExtension_subs_track';
    const SUBTITLE_APPEARANCE_STORAGE_KEY = 'movieExtensionSubtitleAppearanceV1';
    const DEFAULT_SUBTITLE_APPEARANCE = window.PlayerMediaControls.SubtitleAppearance.defaults;
    let subtitleAppearance = { ...DEFAULT_SUBTITLE_APPEARANCE };
    const normalizeSubtitleAppearance = window.PlayerMediaControls.SubtitleAppearance.normalize;
    const getSubtitleAppearanceTextShadow = window.PlayerMediaControls.SubtitleAppearance.shadow;
    const getSubtitleAppearanceRgb = window.PlayerMediaControls.SubtitleAppearance.rgb;

    const updateActiveSubtitleAppearance = () => {
        const wrapper = activeSubtitleAppearanceWrapper;
        const style = activeSubtitleAppearanceStyle;
        if (!wrapper || !style || !document.contains(wrapper)) return;

        const video = wrapper.querySelector('video');
        const playerHeight = wrapper.clientHeight || video?.clientHeight || window.innerHeight || 0;
        const userOffset = Math.round(playerHeight * (subtitleAppearance.offsetPercent / 100));
        const dockHeight = activeSubtitleControlsDock?.offsetHeight || 0;
        const dockBottom = Number.parseFloat(activeSubtitleControlsDock?.style.bottom || '14') || 14;
        const controlsSafetyOffset = dockBottom + dockHeight + 12;
        const bottomOffset = wrapper.classList.contains('controls-visible')
            ? Math.max(userOffset, controlsSafetyOffset)
            : userOffset;
        const captionReserve = Math.min(140, Math.max(64, Math.round(playerHeight * 0.16)));
        const translateY = subtitleAppearance.position === 'top'
            ? -Math.max(0, playerHeight - userOffset - captionReserve)
            : -bottomOffset;
        const rgb = getSubtitleAppearanceRgb(subtitleAppearance.color);

        style.textContent = `
            .native-player-wrapper.movie-extension-subtitle-host video::cue {
                color: ${subtitleAppearance.color} !important;
                background-color: rgba(0, 0, 0, ${subtitleAppearance.backgroundOpacity}) !important;
                font-size: ${(subtitleAppearance.fontSizePercent / 100).toFixed(2)}em !important;
                text-shadow: ${getSubtitleAppearanceTextShadow(subtitleAppearance)} !important;
            }
            .native-player-wrapper.movie-extension-subtitle-host video::-webkit-media-text-track-display {
                color: ${subtitleAppearance.color} !important;
                background-color: rgba(0, 0, 0, ${subtitleAppearance.backgroundOpacity}) !important;
                transform: translateY(${translateY}px) !important;
                transition: transform 180ms ease !important;
                text-shadow: ${getSubtitleAppearanceTextShadow(subtitleAppearance)} !important;
            }
            .native-player-wrapper.movie-extension-subtitle-host video::-webkit-media-text-track-container {
                color: rgb(${rgb}) !important;
            }
        `;
    };

    const activateSubtitleAppearance = (wrapper, controlsDock) => {
        activeSubtitleResizeObserver?.disconnect?.();
        activeSubtitleAppearanceStyle?.remove?.();
        activeSubtitleAppearanceWrapper = wrapper;
        activeSubtitleControlsDock = controlsDock;
        wrapper.classList.add('movie-extension-subtitle-host');
        activeSubtitleAppearanceStyle = document.createElement('style');
        activeSubtitleAppearanceStyle.dataset.movieExtensionSubtitleAppearance = 'true';
        document.head.appendChild(activeSubtitleAppearanceStyle);
        updateActiveSubtitleAppearance();

        if (typeof ResizeObserver === 'function') {
            activeSubtitleResizeObserver = new ResizeObserver(updateActiveSubtitleAppearance);
            activeSubtitleResizeObserver.observe(wrapper);
            if (controlsDock) activeSubtitleResizeObserver.observe(controlsDock);
        }
    };

    const setSubtitleAppearance = rawValue => {
        subtitleAppearance = normalizeSubtitleAppearance(rawValue);
        updateActiveSubtitleAppearance();
    };

    let subtitleAppearanceSaveTimer = null;
    const saveSubtitleAppearance = () => {
        if (typeof chrome === 'undefined' || !chrome.storage?.local?.set) return;
        try {
            const result = chrome.storage.local.set({
                [SUBTITLE_APPEARANCE_STORAGE_KEY]: { ...subtitleAppearance }
            });
            result?.catch?.(() => {});
        } catch {
            // Keep the in-memory value when extension storage is unavailable.
        }
    };

    const persistSubtitleAppearance = rawValue => {
        setSubtitleAppearance(rawValue);
        if (subtitleAppearanceSaveTimer) clearTimeout(subtitleAppearanceSaveTimer);
        subtitleAppearanceSaveTimer = setTimeout(() => {
            subtitleAppearanceSaveTimer = null;
            saveSubtitleAppearance();
        }, 120);
    };

    const loadSubtitleAppearance = () => {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
        try {
            chrome.storage.local.get(SUBTITLE_APPEARANCE_STORAGE_KEY, stored => {
                if (chrome.runtime?.lastError) return;
                setSubtitleAppearance(stored?.[SUBTITLE_APPEARANCE_STORAGE_KEY]);
            });
        } catch {
            // The player still has a safe local default when extension storage is unavailable.
        }
    };

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
        chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName !== 'local' || !changes[SUBTITLE_APPEARANCE_STORAGE_KEY]) return;
            setSubtitleAppearance(changes[SUBTITLE_APPEARANCE_STORAGE_KEY].newValue);
        });
    }
    loadSubtitleAppearance();

    const checkSkipButtonVisibility = (currentTime) => {
        skipControls?.update(currentTime);
    };

    // Populate native VTTCues when a JS-rendered embed (VidFast, VidLink) fetches
    // VTT/SRT subtitles via fetch() into its own hidden UI while leaving <video>.textTracks empty.
    const parseSubtitleTimestamp = raw => {
        const parts = String(raw || '').trim().replace(',', '.').split(':');
        if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
        if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
        return NaN;
    };
    const parseSubtitleCues = rawText => {
        if (typeof rawText !== 'string' || !rawText.trim()) return [];
        const blocks = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
        const cues = [];
        for (const block of blocks) {
            const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
            if (!lines.length || /^(?:WEBVTT|NOTE|STYLE|REGION)\b/i.test(lines[0])) continue;
            const timeIdx = lines.findIndex(l => l.includes('-->'));
            if (timeIdx < 0) continue;
            const match = lines[timeIdx].match(/(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3})/);
            if (!match) continue;
            const start = parseSubtitleTimestamp(match[1]);
            const end = parseSubtitleTimestamp(match[2]);
            if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
            const text = lines.slice(timeIdx + 1).join('\n')
                .replace(/<[^>]+>/g, '')
                .replace(/\{\\[^}]+\}/g, '')
                .trim();
            if (text) cues.push({ start, end, text });
        }
        return cues;
    };
    let pendingSubtitleTrack = null;
    let providerSubtitleCatalog = [];
    let wyzieCatalogPromise = null;
    const isOverlaySubTrack = track => Boolean(track?._movieExtOverlayTrack);
    const getOrCreateOverlaySubTrack = video => {
        if (!video || typeof video.addTextTrack !== 'function') return null;
        if (video._movieExtCustomSubTrack) return video._movieExtCustomSubTrack;
        try {
            const track = video.addTextTrack('subtitles', '', '');
            track._movieExtOverlayTrack = true;
            track.mode = 'disabled';
            video._movieExtCustomSubTrack = track;
            return track;
        } catch {
            return null;
        }
    };
    const disableOverlaySubTrack = video => {
        if (!video) return;
        video._movieExtActiveSubLabel = null;
        pendingSubtitleTrack = null;
        const overlay = video._movieExtCustomSubTrack;
        if (overlay) {
            try { overlay.mode = 'disabled'; } catch { /* ignore */ }
        }
    };
    const populateTrackFromText = (track, rawText) => {
        if (!track || typeof VTTCue === 'undefined') return false;
        const cues = parseSubtitleCues(rawText);
        if (!cues.length) return false;
        const video = permanentVideo || document.querySelector('.native-player-wrapper video');
        const overlay = getOrCreateOverlaySubTrack(video);
        const dest = overlay || track;
        try {
            dest.mode = 'showing';
            if (dest === overlay && dest.cues) {
                for (let i = dest.cues.length - 1; i >= 0; i--) {
                    dest.removeCue(dest.cues[i]);
                }
            }
            for (const cue of cues) {
                dest.addCue(new VTTCue(cue.start, cue.end, cue.text));
            }
            if (video) video._movieExtActiveSubLabel = track.label || track.language || '';
            return true;
        } catch {
            return false;
        }
    };
    const matchCaptionEntry = (list, track) => {
        const wantLabel = String(track?.label || '').trim().toLowerCase();
        const wantLang = String(track?.language || '').trim().toLowerCase();
        const isRu = /рус|russian|^ru$/i.test(wantLabel) || /рус|russian|^ru$/i.test(wantLang);
        return list.find(s => String(s?.language || s?.display || '').trim().toLowerCase() === wantLabel)
            || list.find(s => wantLang && String(s?.language || '').trim().toLowerCase() === wantLang)
            || (isRu ? list.find(s => /рус|russian|^ru$/i.test(String(s?.language || s?.display || ''))) : null)
            || list.find(s => wantLabel && String(s?.language || s?.display || '').toLowerCase().includes(wantLabel))
            || null;
    };
    const tryHydrateFromCatalog = async (track, list) => {
        if (!Array.isArray(list) || !list.length) return false;
        const item = matchCaptionEntry(list, track);
        if (!item?.url) return false;
        try {
            const res = await fetch(item.url);
            if (!res.ok) return false;
            const text = await res.text();
            return populateTrackFromText(track, text);
        } catch {
            return false;
        }
    };
    const loadWyzieCatalog = () => {
        if (wyzieCatalogPromise) return wyzieCatalogPromise;
        const entry = (performance.getEntriesByType?.('resource') || [])
            .find(r => /\/wyzie\?/i.test(r.name || ''));
        if (!entry?.name) return Promise.resolve(null);
        wyzieCatalogPromise = fetch(entry.name)
            .then(res => (res.ok ? res.json() : null))
            .then(list => (Array.isArray(list) ? list : null))
            .catch(() => { wyzieCatalogPromise = null; return null; });
        return wyzieCatalogPromise;
    };
    const tryHydrateFromWyzie = async (track) => {
        const list = await loadWyzieCatalog();
        return tryHydrateFromCatalog(track, list);
    };
    window.addEventListener('movie-ext-provider-subtitle-catalog', event => {
        const captions = event?.detail?.captions;
        if (!Array.isArray(captions) || !captions.length) return;
        providerSubtitleCatalog = captions;
        if (pendingSubtitleTrack && (!pendingSubtitleTrack.cues || pendingSubtitleTrack.cues.length === 0)) {
            const track = pendingSubtitleTrack;
            void tryHydrateFromCatalog(track, providerSubtitleCatalog).then(ok => {
                if (ok && pendingSubtitleTrack === track) pendingSubtitleTrack = null;
            });
        }
    });
    window.addEventListener('movie-ext-provider-subtitles', event => {
        const text = event?.detail?.text;
        if (typeof text !== 'string' || !text.trim()) return;
        const video = permanentVideo || document.querySelector('.native-player-wrapper video');
        const target = pendingSubtitleTrack
            || Array.from(video?.textTracks || []).find(t => t.mode === 'showing' && (!t.cues || t.cues.length === 0));
        if (target) {
            if (populateTrackFromText(target, text) && pendingSubtitleTrack === target) {
                pendingSubtitleTrack = null;
            }
        }
    });
    const clickHiddenProviderSubtitle = label => {
        const targetLabel = String(label || '').trim().toLowerCase();
        if (!targetLabel) return false;
        const leaf = Array.from(document.querySelectorAll('div, span, li, p'))
            .find(el => !el.closest('.native-player-wrapper')
                && el.children.length === 0
                && (el.textContent || '').trim().toLowerCase() === targetLabel);
        if (!leaf) return false;
        const clickEl = leaf.closest('[role="menuitemradio"], [role="menuitem"], [role="option"]')
            || leaf.parentElement
            || leaf;
        try {
            clickEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            clickEl.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
            clickEl.click();
            return true;
        } catch {
            return false;
        }
    };
    const hydrateEmptySubtitleTrack = track => {
        if (!track || (track.cues && track.cues.length > 0)) return;
        pendingSubtitleTrack = track;
        if (providerSubtitleCatalog.length === 0) {
            const rawCatalog = document.documentElement?.dataset?.movieExtSubtitleCatalog;
            if (rawCatalog) {
                try {
                    const parsed = JSON.parse(rawCatalog);
                    if (Array.isArray(parsed) && parsed.length) providerSubtitleCatalog = parsed;
                } catch { /* ignore */ }
            }
        }
        // 1. Captured provider caption catalog (VidLink API captions array).
        if (providerSubtitleCatalog.length > 0) {
            void tryHydrateFromCatalog(track, providerSubtitleCatalog).then(ok => {
                if (ok && pendingSubtitleTrack === track) pendingSubtitleTrack = null;
            });
            return;
        }
        // 2. VidFast: fetch VTT/SRT directly from its same-origin Wyzie subtitle catalog.
        if (/vidfast\./i.test(window.location.hostname)) {
            void tryHydrateFromWyzie(track).then(ok => {
                if (ok && pendingSubtitleTrack === track) pendingSubtitleTrack = null;
            });
            return;
        }
        // 3. Fallback: click hidden provider option so it fetches the subtitle file.
        const triggered = clickHiddenProviderSubtitle(track.label || track.language);
        if (triggered) {
            setTimeout(() => {
                if (pendingSubtitleTrack === track && track.mode !== 'showing') {
                    track.mode = 'showing';
                }
            }, 150);
        }
    };

    // Shared Subtitle Restoration Logic
    const restoreSubtitlesLogic = (videoEl, wrapperEl) => {
        const isEnabled = localStorage.getItem(SUB_ENABLED_KEY) === 'true';
        if (!isEnabled) return;

        // Helper to update button (searched in wrapper)
        const updateBtn = (active) => {
            if (!wrapperEl) return;
            const btn = wrapperEl.querySelector('.subtitles-toggle-btn');
            if (btn) setSubtitlesButtonState(btn, active);
        };

        // Wait for tracks to load
        let attempts = 0;
        const checkTracks = setInterval(() => {
            attempts++;
            if (!videoEl || !videoEl.isConnected) {
                clearInterval(checkTracks);
                return;
            }
            const tracks = Array.from(videoEl.textTracks || []).filter(t => !isOverlaySubTrack(t));
            
            if (tracks.length > 0) {
                clearInterval(checkTracks);
                
                const savedLabel = localStorage.getItem(SUB_TRACK_KEY);
                let targetTrack = null;

                if (savedLabel) {
                    targetTrack = tracks.find(t => t.label === savedLabel);
                }

                if (!targetTrack) {
                     targetTrack = tracks.find(t => {
                        const l = (t.label || '').toLowerCase();
                        const lang = (t.language || '').toLowerCase();
                        return l.includes('rus') || l.includes('рус') || lang === 'ru';
                    });
                }
                
                if (!targetTrack && tracks.length > 0) targetTrack = tracks[0];

                if (targetTrack) {
                    tracks.forEach(t => t.mode = 'disabled');
                    targetTrack.mode = 'showing';
                    hydrateEmptySubtitleTrack(targetTrack);
                    updateBtn(true);
                }
            }

            if (attempts > 20) clearInterval(checkTracks);
        }, 500);
    };
    
    // Inject preventative script to suppress AbortErrors from the site's own code
    // This runs efficiently once at startup
    try {
        const script = document.createElement('script');
        script.src = chrome.runtime.getURL('content-scripts/suppress-errors.js');
        (document.head || document.documentElement).appendChild(script);
        script.onload = () => script.remove();
    } catch {
        // Silent catch
    }

    /**
     * Проверяет, является ли src настоящим медиа-источником,
     * а не HTML-страницей или пустышкой.
     */
    function findContentVideo() {
        // Venom has separate content and VAST/VPAID video containers. DOM order
        // is not media identity: a pre-roll can be inserted before the movie.
        const venomPlayer = document.querySelector('.player_1JR');
        const candidates = document.querySelectorAll(
            'video:not(.native-player-wrapper video):not(.ghost-video):not([data-ghost="true"])'
        );
        return Array.from(candidates).find(video =>
            !venomPlayer || (venomPlayer.contains(video) && video.closest('.video_9Xh'))
        ) || null;
    }

    function isValidMediaSrc(src) {
        if (!src || src === '' || src === 'about:blank') return false;
        
        // blob: URL — всегда валидный медиа-источник
        if (src.startsWith('blob:')) return true;
        
        // Прямые медиа-форматы
        if (/\.(mp4|webm|ogg|m3u8|mpd|ts|mkv)(\?|#|$)/i.test(src)) return true;
        
        // HLS/DASH манифесты через API-пути
        if (/\/(manifest|playlist|stream|hls|dash|video)\//i.test(src)) return true;
        
        // data: URI (poster/thumbnail как video — редко, но допустимо)
        if (src.startsWith('data:video/')) return true;
        
        // Всё остальное (embed-страницы, html-страницы) — не медиа
        return false;
    }

    function getPreviewMediaUrl(video, doc = document) {
        const hlsUrl = video?._movieExtensionHls?.url;
        if (hlsUrl && !hlsUrl.startsWith('blob:')) return hlsUrl;
        const source = video?.currentSrc || video?.src || video?.querySelector?.('source')?.src;
        if (source && !source.startsWith('blob:') && isValidMediaSrc(source)) return source;
        const preview = video?.dataset;
        if (preview?.playerPreviewUrl && preview.playerPreviewMedia === (source || '')) {
            try {
                const url = new URL(preview.playerPreviewUrl);
                if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
            } catch { /* Invalid provider metadata leaves the time label available. */ }
        }

        // Provider HLS/DASH instances live in MAIN, outside this content script's
        // world. For Venom's blob-backed movie, read the literal HLS alternative
        // from its own constructor config, without executing provider JavaScript.
        if (doc.querySelector?.('.player_1JR')) {
            for (const script of doc.querySelectorAll('script:not([src])')) {
                const config = script.textContent || '';
                if (!config.includes('makePlayer(')) continue;
                // A literal source in a playlist can belong to another episode.
                // The MAIN bridge tracks the active item instead.
                if (/\bplaylist\s*:/.test(config)) continue;
                const match = config.match(/\bsource\s*:\s*\{[\s\S]*?\bhls\s*:\s*(['"])(.*?)\1/);
                if (!match) continue;
                try {
                    const url = new URL(match[2].replace(/\\\//g, '/'), window.location.href);
                    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
                } catch {
                    // Malformed or unavailable preview sources leave a time-only tooltip.
                }
            }
        }
        return null; // Never reuse an MSE blob or an unrelated/ad performance entry.
    }

    function setCleanerSourceState(video, state, options = {}) {
        const lifecycle = window.PlayerSourceLifecycle;
        const container = video?.closest?.('.player-clean, .native-player-wrapper, .video-wrapper')
            || video?.parentElement;
        if (lifecycle && container) lifecycle.setState(container, state, options);
    }

    function playAdoptedVideo(video) {
        activePlaybackRetry?.cancel?.();
        activePlaybackRetry = tryPlayWithLimit(video, {
            isRequestCurrent: () => activeRequestGuard(),
            isSourceCurrent: () => permanentVideo === video && document.contains(video),
            onState: state => {
                if (!activeRequestGuard() || permanentVideo !== video) return;
                setCleanerSourceState(video, state, {
                    onRetry: state === 'error' || state === 'unavailable'
                        ? () => playAdoptedVideo(video)
                        : null
                });
            }
        });
    }

    function tryPlayWithLimit(video, options = {}) {
        const lifecycle = window.PlayerSourceLifecycle;
        const states = lifecycle?.STATES || {
            LOADING: 'loading', READY: 'ready', ERROR: 'error',
            UNAVAILABLE: 'unavailable', CANCELLED: 'cancelled'
        };
        const maxAttempts = options.maxAttempts ?? 40;
        const intervalMs = options.intervalMs ?? 100;
        const isRequestCurrent = options.isRequestCurrent || (() => true);
        const isSourceCurrent = options.isSourceCurrent || (() => true);
        let attempts = 0;
        let active = true;
        let timer = null;
        let resolveResult;
        const promise = new Promise(resolve => { resolveResult = resolve; });

        const emit = (state, detail = {}) => {
            options.onState?.(state, detail);
        };
        const cleanup = () => {
            if (timer) clearTimeout(timer);
            video?.removeEventListener?.('error', onVideoError);
            video?.removeEventListener?.('loadeddata', onMediaReady);
            video?.removeEventListener?.('canplay', onMediaReady);
        };
        const finish = (state, detail = {}) => {
            if (!active) return;
            active = false;
            cleanup();
            emit(state, detail);
            resolveResult({ state, attempts, ...detail });
        };
        const onVideoError = () => finish(states.ERROR, {
            reason: 'media-error',
            error: video?.error || null
        });
        const onMediaReady = () => {
            if (!active || video?.readyState < 2) return;
            if (timer) clearTimeout(timer);
            attemptPlay();
        };
        const attemptPlay = () => {
            if (!active) return;
            if (!isRequestCurrent() || !isSourceCurrent()) {
                finish(states.CANCELLED, { reason: 'stale-request' });
                return;
            }
            if (video?.error) {
                onVideoError();
                return;
            }

            attempts += 1;
            if (video?.readyState >= 2) {
                try {
                    const playPromise = video.play();
                    Promise.resolve(playPromise).catch(error => {
                        if (error?.name !== 'AbortError') {
                            console.log('[MovieExtension] Auto-play prevented:', error?.message);
                        }
                    });
                } catch (error) {
                    console.log('[MovieExtension] Auto-play failed:', error?.message);
                }
                finish(states.READY, { reason: 'ready' });
                return;
            }

            if (attempts >= maxAttempts) {
                finish(states.UNAVAILABLE, { reason: 'retry-limit' });
                return;
            }
            timer = setTimeout(attemptPlay, intervalMs);
        };

        video?.addEventListener?.('error', onVideoError);
        video?.addEventListener?.('loadeddata', onMediaReady);
        video?.addEventListener?.('canplay', onMediaReady);
        emit(states.LOADING, { reason: 'start' });
        attemptPlay();

        return {
            promise,
            cancel() {
                finish(states.CANCELLED, { reason: 'cancelled' });
            }
        };
    }

    // Expose for internal use
    window.MovieExtension_PlayerCleaner = {
        init: replacePlayer,
        reset: resetPlayer,
        setRequestGuard(guard) {
            activeRequestGuard = typeof guard === 'function' ? guard : (() => true);
            if (!activeRequestGuard()) activePlaybackRetry?.cancel?.();
        },
        _test: {
            getPreviewMediaUrl,
            findContentVideo,
            setPermanentVideo,
            observePlayerContainer,
            replacePlayerForTest: () => replacePlayer({ allowTestContext: true }),
            tryPlayWithLimit,
            createListenerScope,
            bindPlayerAccessibility,
            bindPictureToggle,
            getHostEpisodeNavigation: () => hostEpisodeNavigation,
            activateWrapperListenerScope,
            teardownActiveWrapper,
            getPlayerObservationRoot,
            mutationsWithinRoot,
            needsPlayerReconciliation,
            cleanupCleanerOwnedIframes
        }
    };

    function replacePlayer(lifecycleOptions = {}) {
        if (typeof lifecycleOptions.isRequestCurrent === 'function') {
            activeRequestGuard = lifecycleOptions.isRequestCurrent;
        }
        if (!activeRequestGuard()) {
            // Request IDs only grow, so this guard will never pass again. Kept, it would also
            // refuse the next source's video, leaving that paused with the browser's controls.
            activePlaybackRetry?.cancel?.();
            activeRequestGuard = () => true;
            return;
        }
        // Isolation: Strict check to ensure we are running inside OUR Extension
        let isInsideExtension = false;
        
        // 1. Check if we are the extension page itself
        if (window.location.protocol === 'chrome-extension:') {
            isInsideExtension = true;
            if (!document.querySelector('video') && !document.querySelector('iframe')) {
                return;
            }
        }
        
        // 2. Check if embedded in iframe by extension (original logic)
        if (isEmbeddedByExtension()) isInsideExtension = true;

        if (!isInsideExtension && !lifecycleOptions.allowTestContext) {
            return;
        }

        // Count all players in the entire document
        // EARLY EXIT: If we already have a permanentVideo and it's inside our wrapper, we're done
        // BUG 2 FIX: Also verify the element is actually in the document (not detached)
        if (permanentVideo 
            && document.contains(permanentVideo) 
            && permanentVideo.closest('.native-player-wrapper')) {
            // Before exiting, check if the site spawned a NEW video outside our wrapper
            const outsideVideo = findContentVideo();
            if (!outsideVideo || (!outsideVideo.src && !outsideVideo.currentSrc)) {
                return;
            }
            
            // Validate: don't proceed to swap if the outside video has a non-media src
            const outsideSrc = outsideVideo.src || outsideVideo.currentSrc || '';
            if (outsideSrc && !isValidMediaSrc(outsideSrc)) {
                return;
            }
            
        }

        // Check if player already exists
        const existingWrapper = document.querySelector('.native-player-wrapper');
        if (existingWrapper && permanentVideo) {
            // Player already initialized, check for new video from site
            const siteVideo = findContentVideo();
            if (siteVideo && (siteVideo.src || siteVideo.currentSrc)) {
                const newSrc = siteVideo.src || siteVideo.currentSrc || '';
                
                // Validate: skip swap if new video has non-media src (e.g. embed page URL)
                if (!isValidMediaSrc(newSrc)) {
                    return;
                }
                
                
                // FIX: Verify and clear buffer visual state immediately to prevent "ghost" segments
                const bufferContainer = existingWrapper.querySelector('.native-buffer-container');
                if (bufferContainer) bufferContainer.innerHTML = ''; // Clear old buffer segments
                
                const progressFilled = existingWrapper.querySelector('.native-progress-filled');
                if (progressFilled) progressFilled.style.width = '0%'; // Reset progress bar
                
                // Save current settings from old video
                const savedSettings = {
                    volume: permanentVideo.volume,
                    playbackRate: permanentVideo.playbackRate,
                    muted: permanentVideo.muted,
                    currentTime: 0 // Start from beginning for new episode
                };
                
                // Note: activeSubtitle was previously used here, but we now use restoreSubtitlesLogic which relies on localStorage
                
                // Remove old video
                const oldVideo = permanentVideo;
                if (oldVideo) {
                    oldVideo.pause();
                    oldVideo.removeAttribute('src'); // Detach source
                    try { oldVideo.load(); } catch {
                        // Force release of media resources
                    }
                    oldVideo.remove(); // Remove from DOM
                }
                setPermanentVideo(null); // Clear reference strictly before reassigning
                
                // Configure new video from site
                siteVideo.removeAttribute('controls');
                siteVideo.autoplay = true;
                siteVideo.playsInline = true;
                siteVideo.style.width = '100%';
                siteVideo.style.height = '100%';
                siteVideo.style.objectFit = 'contain';
                siteVideo.style.position = 'relative';
                siteVideo.style.zIndex = 'auto';
                
                // Apply saved settings
                siteVideo.volume = savedSettings.volume;
                siteVideo.playbackRate = savedSettings.playbackRate;
                siteVideo.muted = savedSettings.muted;
                
                // Insert new video in the same position (before controls overlay)
                const controlsOverlay = existingWrapper.querySelector('div[style*="pointer-events: none"]');
                existingWrapper.insertBefore(siteVideo, controlsOverlay);
                
                // Update permanent video reference
                setPermanentVideo(siteVideo);
                
                // Re-attach event listeners to new video
                if (typeof window._movieExtension_setupListeners === 'function') {
                    window._movieExtension_setupListeners(permanentVideo);
                    // Trigger volume update to sync UI (icon/slider) which depends on valid video reference
                    permanentVideo.dispatchEvent(new Event('volumechange'));
                }

                // Sync Episode Selector Logic
                // Try to determine new episode label. The clicked item sent us here, 
                // but we need to update the UI on the new persistent player.
                // We'll trust that the user just clicked something that matches currently loading video.
                // However, without parsing the number from src (which is blob), we rely on 
                // re-scanning series data OR using the last clicked item if we tracked it.
                // Since we don't track it globally easily here, we will trigger a re-scan.
                
                // Ideally, we find the horizontal selector and update it.
                // Ideally, we find the horizontal selector and update it.
                if (episodeDropdown && episodeDropdown.setVideoActive && pendingActiveEpisodeLabel) {
                    episodeDropdown.setVideoActive(pendingActiveEpisodeLabel);
                    pendingActiveEpisodeLabel = null; // Reset
                }

                
                // Re-apply correct initial state for subtitles
                // Disable all by default first to ensure clean state
                Array.from(permanentVideo.textTracks || []).forEach(t => t.mode = 'disabled');
                
                // Then try to restore user preference
                if (typeof restoreSubtitlesLogic === 'function') {
                    // Delay slightly to let metadata load or rely on its internal interval
                    restoreSubtitlesLogic(permanentVideo, existingWrapper);
                    // Also hook metadata for faster reaction
                    permanentVideo.addEventListener('loadedmetadata', () => restoreSubtitlesLogic(permanentVideo, existingWrapper), {once:true});
                }
                
                // Auto-play if flag is set
                if (localStorage.getItem('movieExtension_autoplay_next') === 'true') {
                    localStorage.removeItem('movieExtension_autoplay_next');
                    localStorage.removeItem('movieExtension_autoplay_start_time');
                    playAdoptedVideo(permanentVideo);
                }
                
                // Re-scan for voiceovers/qualities (Site likely re-rendered them)
                // Re-scan for voiceovers/qualities (Site likely re-rendered them)
                // We reuse the controlsOverlay reference from above to exclude it
                console.log('[MovieExtension] Re-scanning voiceovers for new episode...');
                if (typeof findAndRenderVoiceovers === 'function') {
                    // Delay slightly to ensure site has rendered the new lists
                    setTimeout(() => {
                        findAndRenderVoiceovers(controlsOverlay, existingWrapper);
                        console.log('[MovieExtension] Voiceover scan complete. Count:', currentVoiceoverOptions.length);
                    }, 1500); // Increased delay slightly to be safe
                }
                
                console.info('[PlayerCleaner] Native source swapped', {
                    sourceType: newSrc.startsWith('blob:') ? 'blob' : 'url'
                });
            }
            
            // Cleaner only owns nodes it explicitly created and marked. UI-owned iframes may be
            // the newly selected source while this wrapper still belongs to the previous request.
            const modalContainer = document.getElementById('videoPlayerModal') 
                                || document.querySelector('.video-container')
                                || document;
            cleanupCleanerOwnedIframes(modalContainer);
            
            // Final DOM state (scoped to modalContainer)
            const finalVideos = modalContainer.querySelectorAll('video').length;
            const finalIframes = modalContainer.querySelectorAll('iframe').length;
            const finalWrappers = modalContainer.querySelectorAll('.native-player-wrapper').length;
            console.log(`[PlayerCleaner] DOM after cleanup (scoped): videos: ${finalVideos} iframes: ${finalIframes} wrappers: ${finalWrappers}`);
            
            return; // Player exists, nothing more to do
        }
        
        // Find site's video element to extract source
        const siteVideo = findContentVideo();
        
        // Scan for potential translator/season lists BEFORE we hide them
        // Common selectors in these players: .season-list, .episode-list, .translate-list, .box-list
        if (!window.extractedSources) {
            const potentialLists = document.querySelectorAll('ul, .dropdown, select, .list');
            
            potentialLists.forEach(el => {
                // Check content for keywords
                const text = el.textContent || '';
                if (text.includes('Original') || text.includes('Dubbing') || text.includes('Дубляж') || text.includes('TVShows')) {
                    // List detected
                }
            });
        }
        
        if (!siteVideo) {
            return; // No video found yet
        }
        
        if (!siteVideo.src && !siteVideo.currentSrc && siteVideo.querySelectorAll('source').length === 0
            && !siteVideo._movieExtensionHls) {
            return; // Video has no source
        }
        
        // Filter out video elements with non-media src (e.g. embed page URLs)
        const candidateSrc = siteVideo.src || siteVideo.currentSrc || '';
        if (candidateSrc && !isValidMediaSrc(candidateSrc)) {
            return;
        }
        
        // Extract source from site's video
        const initialSrc = siteVideo.src || siteVideo.currentSrc || (siteVideo.querySelector('source') ? siteVideo.querySelector('source').src : '');
        
        if (!initialSrc && !siteVideo._movieExtensionHls) {
            return; // No valid source
        }
        
        // IMPORTANT: Use site's original video element as our permanent element
        // This is critical for blob: URLs which are tied to the specific element
        setPermanentVideo(siteVideo);
        
        // Configure the existing video element
        permanentVideo.removeAttribute('controls'); // Remove native controls
        permanentVideo.autoplay = permanentVideo.dataset.playerProvider !== 'torrent';
        permanentVideo.playsInline = true;
        permanentVideo.style.width = '100%';
        permanentVideo.style.height = '100%';
        permanentVideo.style.objectFit = 'contain';
        permanentVideo.style.position = 'relative';
        permanentVideo.style.zIndex = 'auto';
        
        // DON'T remove site's video - we're using it!
        // siteVideo.remove(); // REMOVED
        
        // Use permanentVideo as 'video' reference for the rest of the function
        const video = permanentVideo;

                       
            
            // Create container to hold our new player
            const listenerScope = createListenerScope();
            const newContainer = document.createElement('div');
            // script.remove(); removed from here
            
            newContainer.className = 'native-player-wrapper player-surface__content';
            activateWrapperListenerScope(listenerScope, newContainer);

            // Global left-click enforcer for the custom player UI
            const clickEnforcer = (e) => {
                if ('button' in e && e.button !== 0) {
                    e.stopPropagation();
                    if (e.button === 1) e.preventDefault(); // Block middle click
                }
            };
            newContainer.addEventListener('mousedown', clickEnforcer, true);
            newContainer.addEventListener('mouseup', clickEnforcer, true);
            newContainer.addEventListener('click', clickEnforcer, true);
            
            // Check if we are running in the extension modal context
            // If so, we want to respect the parent container's layout
            const isEmbedded = window.location.protocol === 'chrome-extension:' || document.querySelector('.video-container');

            if (isEmbedded) {
                 newContainer.style.position = 'relative'; // Keep in flow
                 newContainer.style.width = '100%';
                 newContainer.style.height = '100%'; // Or 'auto' if flex handles it, but 100% is safe usually
                 newContainer.style.flex = '1'; // Occupy remaining space
                 newContainer.style.backgroundColor = '#000';
                 newContainer.style.display = 'flex';
                 newContainer.style.alignItems = 'center';
                 newContainer.style.justifyContent = 'center';
                 newContainer.style.zIndex = '1'; // Standard z-index
            } else {
                 // Standalone / Fullscreen overlay mode (Original behavior)
                 newContainer.style.position = 'fixed';
                 newContainer.style.top = '0';
                 newContainer.style.left = '0';
                 newContainer.style.width = '100%';
                 newContainer.style.height = '100%';
                 newContainer.style.backgroundColor = '#000';
                 newContainer.style.zIndex = '2147483647'; // Max z-index
                 newContainer.style.display = 'flex';
                 newContainer.style.alignItems = 'center';
                 newContainer.style.justifyContent = 'center';
            }

            // Controls Overlay for Center Button
            const controlsOverlay = document.createElement('div');
            controlsOverlay.style.position = 'absolute';
            controlsOverlay.style.top = '0';
            controlsOverlay.style.left = '0';
            controlsOverlay.style.width = '100%';
            controlsOverlay.style.height = '100%';
            controlsOverlay.style.pointerEvents = 'none'; // Click-through mostly
            controlsOverlay.style.zIndex = '2147483620';

            // Center Play/Pause Button
            const centerPlayBtn = document.createElement('button');
            centerPlayBtn.type = 'button';
            centerPlayBtn.setAttribute('aria-label', pt('play_pause', 'Воспроизвести или поставить на паузу'));
            centerPlayBtn.className = 'player-center-action player-keyboard-action';
            centerPlayBtn.style.position = 'absolute';
            centerPlayBtn.style.top = '50%';
            centerPlayBtn.style.left = '50%';
            centerPlayBtn.style.transform = 'translate(-50%, -50%)';
            centerPlayBtn.style.background = 'rgba(255, 255, 255, 0.14)';
            centerPlayBtn.style.border = '0';
            centerPlayBtn.style.borderRadius = '16px';
            centerPlayBtn.style.width = '64px';
            centerPlayBtn.style.height = '64px';
            centerPlayBtn.style.cursor = 'pointer';
            centerPlayBtn.style.pointerEvents = 'auto';
            centerPlayBtn.style.display = 'flex';
            centerPlayBtn.style.alignItems = 'center';
            centerPlayBtn.style.justifyContent = 'center';
            centerPlayBtn.style.transition = 'opacity 220ms ease, transform 140ms cubic-bezier(0.23, 1, 0.32, 1), scale 320ms cubic-bezier(0.16, 1, 0.3, 1)';
            centerPlayBtn.style.backdropFilter = 'blur(12px) saturate(120%)';
            centerPlayBtn.style.boxShadow = 'none';
            makeKeyboardActivatable(centerPlayBtn, pt('play_pause', 'Воспроизвести или поставить на паузу'));

            // Hover effect for center button
            centerPlayBtn.addEventListener('mouseenter', () => centerPlayBtn.style.transform = 'translate(-50%, -50%) scale(1.04)');
            centerPlayBtn.addEventListener('mouseleave', () => centerPlayBtn.style.transform = 'translate(-50%, -50%) scale(1.0)');

            centerPlayBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const currentVid = permanentVideo || video;
                if (currentVid) currentVid.focus(); // Fix focus
                console.log('[MovieExtension] Center Play clicked');
                if (currentVid.paused) {
                     currentVid.play().catch(e => {
                        if (e.name !== 'AbortError') console.log('[MovieExtension] Play failed:', e);
                     });
                } else {
                     currentVid.pause();
                }
            });

            controlsOverlay.appendChild(centerPlayBtn);

            // What a key just did, on the picture: the seconds on their side, the volume and the speed on top.
            const badges = {};
            for (const place of ['left', 'right', 'top']) {
                const element = document.createElement('div');
                element.className = `player-badge player-badge--${place}`;
                controlsOverlay.appendChild(element);
                badges[place] = { element, timer: null, seconds: 0 };
            }
            const hideBadge = badge => {
                clearTimeout(badge.timer);
                badge.timer = null;
                badge.element.classList.remove('is-shown');
            };
            // Every press and every step of a drag keeps the badge lit and starts its time again.
            const showBadge = (place, text, stay = 1500) => {
                const badge = badges[place];
                clearTimeout(badge.timer);
                badge.element.textContent = text;
                badge.element.classList.add('is-shown');
                badge.timer = setTimeout(() => hideBadge(badge), stay);
            };
            // Presses that follow each other are one run: three of → say «+15 с».
            const showSeek = seconds => {
                const place = seconds < 0 ? 'left' : 'right';
                const badge = badges[place];
                hideBadge(badges[seconds < 0 ? 'right' : 'left']);
                badge.seconds = (badge.timer ? badge.seconds : 0) + Math.abs(seconds);
                showBadge(place, pt('seek_by', '{seconds} с', { seconds: `${seconds < 0 ? '−' : '+'}${badge.seconds}` }), 900);
            };
            const showVolumeIndicator = (volumePercent) => {
                const rounded = Math.round(volumePercent);
                showBadge('top', rounded === 0 ? pt('volume_off', 'Звук выключен') : `${pt('volume', 'Громкость')} ${rounded}%`);
            };
            const rateLabel = rate => `${rate.toLocaleString(window.PlayerLocale?.locale || 'ru', { maximumFractionDigits: 2 })}×`;


            // Video element is now permanently created, no need for injection logic




            // Move the video into our container
            const originalParent = video.parentElement;
            newContainer.appendChild(video);
            newContainer.appendChild(controlsOverlay); // Append controls


            if (isEmbedded && originalParent) {
                 // Embedded mode: specific injection
                 originalParent.appendChild(newContainer);
                 // Do NOT hide other elements
            } else {
                // Standalone mode: fullscreen body injection
                document.body.appendChild(newContainer);
                hideProviderCover();

                // Hide everything else in body except our container
                Array.from(document.body.children).forEach(child => {
                    if (child !== newContainer) {
                        child.style.display = 'none';
                        // Optional: remove if you want to be aggressive, but hiding is safer for scripts
                    }
                });
            }

            // The provider's own player is hidden from here on. If anything below fails, the viewer
            // keeps the browser's controls instead of a picture that answers nothing.
            queueMicrotask(() => {
                if (newContainer.querySelector('.player-control-dock')) return;
                controlsOverlay.remove();
                video.controls = true;
            });

            // Force focus
            video.focus();
            
            // State for Voiceovers (Removed local decl, using global)
            
            // Inject cleaner-owned styles. Subtitle appearance itself is kept in
            // a separate dynamic style so it can react to local user settings.
            const subParams = document.createElement('style');
            subParams.textContent = `
                /* Consistent keyboard focus for cleaner-owned controls */
                .native-player-wrapper button:focus-visible {
                    outline: 2px solid #f4f4f5 !important;
                    outline-offset: 2px !important;
                }

                .native-player-wrapper .player-keyboard-action:focus-visible {
                    outline: 2px solid #f4f4f5 !important;
                    outline-offset: 2px !important;
                }

                /* Cleaner controls (iframe-safe visual contract). «Тишина»'s centre ▶ on pause: the light glass of «Вместе» and the skip button,
                   no frame and no shadow, a rounded square. */
                .native-player-wrapper .player-center-action {
                    width: 64px !important;
                    height: 64px !important;
                    color: #fafafa;
                    background: rgba(255, 255, 255, .14) !important;
                    border: 0 !important;
                    border-radius: 16px !important;
                    box-shadow: none !important;
                    backdrop-filter: blur(12px) saturate(120%) !important;
                    -webkit-backdrop-filter: blur(12px) saturate(120%) !important;
                }
                .native-player-wrapper .player-center-action:hover {
                    background: rgba(255, 255, 255, .22) !important;
                }
                .native-player-wrapper .player-center-action svg {
                    width: 26px !important;
                    height: 26px !important;
                    transform: none !important;
                }
                .native-player-wrapper .player-center-action[data-icon="play"] svg {
                    transform: translateX(1px) !important;
                }
                /* «Тишина»: no card. A shade rises from the bottom edge; the bar runs the whole
                   width over one row of plain buttons; all of it fades out while the film plays. */
                .native-player-wrapper .player-control-dock {
                    left: 0 !important;
                    right: 0 !important;
                    bottom: 0 !important;
                    width: 100% !important;
                    min-height: 0;
                    padding: 30px 14px 10px !important;
                    display: flex !important;
                    flex-wrap: wrap !important;
                    align-items: center;
                    gap: 6px 2px !important;
                    background: linear-gradient(transparent, rgba(0, 0, 0, .42) 40%, rgba(0, 0, 0, .78)) !important;
                    font-family: Inter, system-ui, "Segoe UI", sans-serif !important;
                    border: 0 !important;
                    border-radius: 0 !important;
                    box-shadow: none !important;
                    backdrop-filter: none !important;
                    -webkit-backdrop-filter: none !important;
                    /* The shade never takes a click (a click pauses the film); its controls do. */
                    pointer-events: none !important;
                    transition: opacity 260ms cubic-bezier(.4, 0, .2, 1), transform 300ms cubic-bezier(.4, 0, .2, 1) !important;
                    will-change: opacity, transform;
                }
                .native-player-wrapper .player-control-dock.is-shown > * {
                    pointer-events: auto;
                }
                .native-player-wrapper.controls-visible .player-control-dock {
                    transition: opacity 180ms ease-out, transform 260ms cubic-bezier(.16, 1, .3, 1) !important;
                }
                .native-player-wrapper .player-controls-group--left {
                    flex: 1 1 auto;
                    min-width: 0;
                }
                .native-player-wrapper .player-controls-group--right {
                    flex: none;
                    margin-left: auto;
                }
                /* What a key just did: there at once, gone softly. */
                .native-player-wrapper .player-badge {
                    position: absolute !important;
                    z-index: 2147483647 !important;
                    padding: 8px 14px !important;
                    border-radius: 8px !important;
                    background: rgba(24, 24, 27, .72) !important;
                    backdrop-filter: blur(12px);
                    color: #fff !important;
                    font: 600 14px/1.3 Inter, system-ui, "Segoe UI", sans-serif !important;
                    font-variant-numeric: tabular-nums !important;
                    white-space: nowrap;
                    pointer-events: none !important;
                    opacity: 0;
                    transition: opacity 180ms ease-out;
                }
                .native-player-wrapper .player-badge.is-shown {
                    opacity: 1;
                    transition: none;
                }
                /* Under the page's row of the title and the source. */
                .native-player-wrapper .player-badge--top {
                    top: max(16px, 14%);
                    left: 50%;
                    translate: -50% 0;
                }
                .native-player-wrapper .player-badge--left,
                .native-player-wrapper .player-badge--right {
                    top: 50%;
                    translate: 0 -50%;
                    font-size: 20px !important;
                }
                .native-player-wrapper .player-badge--left { left: 12%; }
                .native-player-wrapper .player-badge--right { right: 12%; }
                @keyframes mre-icon-swap {
                    from { opacity: 0; scale: .72; }
                    to { opacity: 1; scale: 1; }
                }
                /* Icons that change state (play/pause, fullscreen, PiP) pop in when swapped. */
                .native-player-wrapper .player-control-dock .player-control-button--primary svg,
                .native-player-wrapper .player-control-dock .pip-toggle-btn svg,
                .native-player-wrapper .player-control-dock .mre-fullscreen-button svg,
                .native-player-wrapper .player-center-action svg {
                    animation: mre-icon-swap 200ms cubic-bezier(.16, 1, .3, 1);
                }
                .native-player-wrapper .player-progress-track {
                    position: relative !important;
                    bottom: auto !important;
                    left: auto !important;
                    right: auto !important;
                    flex: 1 0 100% !important;
                    margin: 0 2px;
                    height: 4px !important;
                    /* Provider resets (Allplay) force border-box, which lets the
                       transparent hit-area borders swallow the 3px bar. */
                    box-sizing: content-box !important;
                    border-top-width: 10px !important;
                    border-bottom-width: 6px !important;
                    background-color: rgba(255, 255, 255, .18) !important;
                    border-radius: 999px !important;
                    transition: height 120ms cubic-bezier(.2, .8, .2, 1), border-width 120ms cubic-bezier(.2, .8, .2, 1);
                }
                /* The bar thickens under the pointer; the borders give the 2px back, so the row stays put. */
                .native-player-wrapper .player-progress-track:hover {
                    height: 6px !important;
                    border-top-width: 9px !important;
                    border-bottom-width: 5px !important;
                }
                .native-player-wrapper .native-buffer-container > div {
                    background-color: rgba(255, 255, 255, .32) !important;
                }
                .native-player-wrapper .player-progress-fill {
                    background-color: #f4f4f5 !important;
                    border-radius: 999px !important;
                }
                /* Chapter cuts are a mask over the whole track, its hit-area borders too, so the
                   knob shows on a cut bar as well; only inside a 3px cut is it trimmed. */
                .native-player-wrapper .player-progress-track--chapters .player-progress-fill {
                    border-radius: 0 !important;
                }
                .native-player-wrapper .player-progress-fill::after {
                    content: '';
                    position: absolute;
                    top: 50%;
                    right: -6px;
                    width: 12px;
                    height: 12px;
                    border-radius: 2px;
                    background: #fff;
                    box-shadow: 0 0 0 3px rgba(0, 0, 0, .25);
                    opacity: 0;
                    transform: translateY(-50%) scale(.8);
                    transition: opacity 140ms ease, transform 140ms cubic-bezier(.23, 1, .32, 1);
                }
                .native-player-wrapper .player-progress-track:hover .player-progress-fill::after {
                    opacity: 1;
                    transform: translateY(-50%) scale(1);
                }
                /* A torrent being prepared spans the whole film. Shape, not colour, tells the
                   parts apart and keeps them apart from a stream's solid buffer: solid can be
                   watched, bright dashes are on disk and being prepared, dim dashes are still
                   to be downloaded. */
                .native-player-wrapper .player-progress-track.player-progress-track--partial {
                    background-color: transparent !important;
                }
                .native-player-wrapper .player-progress-track--partial .player-progress-ready,
                .native-player-wrapper .player-progress-track--partial .player-progress-downloaded,
                .native-player-wrapper .player-progress-track--partial .player-progress-missing {
                    position: absolute;
                    top: 0;
                    height: 100%;
                    pointer-events: none;
                }
                .native-player-wrapper .player-progress-track--partial .player-progress-ready {
                    left: 0;
                    background-color: rgba(255, 255, 255, .38);
                    border-radius: 999px;
                }
                .native-player-wrapper .player-progress-track--partial .player-progress-downloaded {
                    background-image: repeating-linear-gradient(90deg, rgba(255, 255, 255, .55) 0 3px, transparent 3px 6px);
                }
                .native-player-wrapper .player-progress-track--partial .player-progress-missing {
                    background-image: repeating-linear-gradient(90deg, rgba(255, 255, 255, .22) 0 3px, transparent 3px 6px);
                }
                .native-player-wrapper .player-progress-track.player-progress-track--blocked {
                    cursor: not-allowed !important;
                }
                .native-player-wrapper .player-controls-group {
                    gap: 2px !important;
                }
                .native-player-wrapper .player-control-dock .player-control-button {
                    width: 36px !important;
                    height: 36px !important;
                    display: grid !important;
                    place-items: center;
                    padding: 6px !important;
                    color: #f4f4f5 !important;
                    background: transparent !important;
                    border: 1px solid transparent !important;
                    border-radius: 8px !important;
                    opacity: 1 !important;
                    transition: color 120ms cubic-bezier(.2, .8, .2, 1), background-color 120ms cubic-bezier(.2, .8, .2, 1),
                        border-color 120ms ease, transform 80ms ease !important;
                }
                .native-player-wrapper .player-control-dock .player-control-button--primary svg {
                    display: block;
                    transform: none;
                }
                .native-player-wrapper .player-control-dock .player-control-button--primary[data-icon="play"] svg {
                    /* The triangle's box sits 1px right of the grid's centre. */
                    transform: translateX(-1px);
                }
                .native-player-wrapper .player-control-dock .player-control-button--primary {
                    line-height: 0 !important;
                }
                /* Buttons have a fixed size; padding would shrink the content box below the 20px
                   glyph (at the 32px mobile size) and push it off-center. */
                .native-player-wrapper .player-control-dock button.player-control-button {
                    padding: 0 !important;
                }
                .native-player-wrapper .player-control-dock .player-control-button:hover {
                    color: #fff !important;
                    background: rgba(255, 255, 255, .08) !important;
                    border-color: transparent !important;
                }
                /* The button whose panel is open stays lit. */
                .native-player-wrapper .player-control-dock .player-control-button[aria-expanded="true"],
                .native-player-wrapper:has(> .player-settings-menu[style*="display: grid"]) .player-settings-button {
                    background: rgba(255, 255, 255, .12) !important;
                }
                .native-player-wrapper .player-control-dock .player-control-button[hidden] {
                    display: none !important;
                }
                .native-player-wrapper .player-control-dock .player-control-button:active {
                    transform: scale(.96);
                }
                /* In «Кинозал» the previous episode is the arrow beside the title; the row keeps «next». */
                .native-player-wrapper .player-control-dock [data-player-episode-action="previous"][data-in-title="true"] {
                    display: none !important;
                }
                /* The rules above are !important, so without this a disabled control (an
                   episode arrow with nothing behind it) looked and hovered like a live one.
                   Same cue as the header's disabled arrows: a flat dashed frame. */
                .native-player-wrapper .player-control-dock .player-control-button:disabled,
                .native-player-wrapper .player-control-dock .player-control-button:disabled:hover {
                    color: rgba(255, 255, 255, .42) !important;
                    background: transparent !important;
                    border-color: rgba(255, 255, 255, .2) !important;
                    border-style: dashed !important;
                    cursor: not-allowed !important;
                    transform: none !important;
                }
                .native-player-wrapper .player-control-dock .player-control-button svg {
                    width: 20px !important;
                    height: 20px !important;
                }
                /* «1:02 / 45:12 · заставка»: the moment bright, the rest grey. */
                .native-player-wrapper .player-timecode {
                    margin-left: 6px;
                    overflow: hidden;
                    min-width: 0;
                    color: #a1a1aa !important;
                    white-space: nowrap;
                    text-overflow: ellipsis;
                    font: 400 13px/1.2 Inter, system-ui, "Segoe UI", sans-serif !important;
                    font-variant-numeric: tabular-nums;
                }
                .native-player-wrapper .player-timecode__now {
                    color: #f4f4f5;
                    font-weight: 500;
                }
                /* Providers style bare spans and buttons (Alloha: Verdana; VidFast: button { all: unset });
                   keep one font face and border-box sizing across our controls and menus. */
                .native-player-wrapper,
                .native-player-wrapper *,
                .native-player-wrapper *::before,
                .native-player-wrapper *::after {
                    box-sizing: border-box !important;
                }
                .native-player-wrapper .player-timecode *,
                .native-player-wrapper .player-settings-menu *,
                .native-player-wrapper .player-volume-value {
                    font-family: inherit !important;
                }
                .native-player-wrapper .popover-surface {
                    --popover-surface-bg: rgba(24, 24, 27, .94);
                    --popover-surface-border: rgba(255, 255, 255, .1);
                    --popover-surface-radius: 14px;
                    --popover-surface-shadow: 0 20px 50px rgba(0, 0, 0, .48);
                    --popover-surface-backdrop: blur(18px) saturate(130%);
                    background: var(--popover-surface-bg) !important;
                    border: 1px solid var(--popover-surface-border) !important;
                    border-radius: var(--popover-surface-radius) !important;
                    box-shadow: var(--popover-surface-shadow) !important;
                    backdrop-filter: var(--popover-surface-backdrop) !important;
                    -webkit-backdrop-filter: var(--popover-surface-backdrop) !important;
                }
                .native-player-wrapper .player-settings-menu {
                    box-sizing: border-box;
                    width: 268px;
                    min-width: 268px !important;
                    max-width: calc(100vw - 24px);
                    max-height: min(360px, calc(100vh - 110px), max(46px, calc(100% - 82px)));
                    padding: 6px !important;
                    overflow-x: hidden;
                    overflow-y: auto;
                    color: #f4f4f5;
                    color-scheme: dark;
                    font: 500 14px/1.3 system-ui, sans-serif !important;
                }
                /* «Тишина»: one panel, sections left, the open section's choices right. */
                .native-player-wrapper .player-settings-menu.player-settings-menu--split {
                    width: min(470px, calc(100% - 24px));
                    min-width: 0 !important;
                    max-height: calc(100% - 128px); /* Between the row of buttons and the film page's title bar. */
                    padding: 0 !important;
                    overflow: hidden;
                    grid-template-columns: minmax(150px, 200px) minmax(0, 1fr);
                    font: 400 14px/1.45 Inter, system-ui, "Segoe UI", sans-serif !important;
                    --popover-surface-bg: rgba(18, 18, 21, .82);
                    --popover-surface-radius: 12px;
                    --popover-surface-shadow: 0 18px 44px rgba(0, 0, 0, .5);
                }
                /* The skip button would show through the open panel. */
                .native-player-wrapper:has(> .player-settings-menu[style*="display: grid"], > .player-shortcut-help:not([hidden])) > .player-skip {
                    visibility: hidden;
                }
                /* The list of keys, over the middle of the picture. */
                .native-player-wrapper .player-shortcut-help.popover-surface {
                    position: absolute;
                    z-index: 2147483645;
                    inset: 0;
                    display: grid;
                    grid-template-rows: auto minmax(0, 1fr);
                    box-sizing: border-box;
                    width: fit-content;
                    max-width: calc(100% - 24px);
                    height: fit-content;
                    max-height: calc(100% - 128px); /* As the settings: between the title bar and the row of buttons. */
                    margin: auto;
                    overflow: hidden;
                    color: #f4f4f5;
                    font: 400 14px/1.45 Inter, system-ui, "Segoe UI", sans-serif;
                    text-align: left;
                    --popover-surface-bg: rgba(18, 18, 21, .9);
                    --popover-surface-radius: 12px;
                }
                .native-player-wrapper .player-shortcut-help.popover-surface[hidden] {
                    display: none;
                }
                .native-player-wrapper .player-shortcut-help__head {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    padding: 8px 8px 8px 16px;
                    border-bottom: 1px solid rgba(255, 255, 255, .1);
                }
                .native-player-wrapper .player-shortcut-help__close {
                    display: grid;
                    place-items: center;
                    width: 32px;
                    height: 32px;
                    padding: 0;
                    border: 0;
                    border-radius: 8px;
                    background: transparent;
                    color: #a1a1aa;
                    cursor: pointer;
                }
                .native-player-wrapper .player-shortcut-help__close:hover {
                    background: rgba(255, 255, 255, .1);
                    color: #fff;
                }
                .native-player-wrapper .player-shortcut-help__body {
                    padding: 8px 16px 12px;
                    overflow-y: auto;
                    overscroll-behavior: contain;
                }
                .native-player-wrapper .player-shortcut-help dl {
                    display: grid;
                    grid-template: repeat(var(--rows), minmax(34px, auto)) / repeat(2, max-content auto);
                    grid-auto-flow: column;
                    column-gap: 12px;
                    margin: 0;
                    padding: 0;
                }
                .native-player-wrapper .player-shortcut-help dl > div {
                    display: grid;
                    grid-column: span 2;
                    grid-template-columns: subgrid;
                    align-items: center;
                }
                .native-player-wrapper .player-shortcut-help dt {
                    display: flex;
                    gap: 4px;
                    margin: 0;
                }
                .native-player-wrapper .player-shortcut-help dd {
                    margin: 0 12px 0 0;
                }
                .native-player-wrapper .player-shortcut-help kbd {
                    display: inline-grid;
                    place-items: center;
                    box-sizing: border-box;
                    min-width: 26px;
                    height: 26px;
                    padding: 0 7px;
                    border: 1px solid rgba(255, 255, 255, .14);
                    border-radius: 6px;
                    background: rgba(255, 255, 255, .1);
                    color: #f4f4f5;
                    font: 600 12px/1 Inter, system-ui, "Segoe UI", sans-serif;
                }
                .native-player-wrapper .player-settings-menu__cats {
                    display: grid;
                    grid-auto-rows: max-content; /* A low picture scrolls the sections, it does not press them together. */
                    align-content: start;
                    gap: 2px;
                    min-width: 0;
                    min-height: 0;
                    padding: 6px;
                    overflow-x: hidden;
                    overflow-y: auto;
                    overscroll-behavior: contain;
                    border-right: 1px solid rgba(255, 255, 255, .1);
                }
                .native-player-wrapper .player-settings-menu__pane {
                    display: grid;
                    align-content: start;
                    min-width: 0;
                    min-height: 0;
                    padding: 6px;
                    overflow-x: hidden;
                    overflow-y: auto;
                    overscroll-behavior: contain;
                }
                .native-player-wrapper .player-settings-menu__heading {
                    margin: 6px 10px;
                    color: #8f8f98;
                    font-size: 12px;
                    font-weight: 600;
                    letter-spacing: .04em;
                    text-transform: uppercase;
                }
                .native-player-wrapper .player-settings-menu__pane .player-settings-menu__list {
                    max-height: none;
                    margin-top: 0;
                    overflow: visible;
                    scrollbar-gutter: auto;
                }
                .native-player-wrapper .player-settings-menu__item.player-settings-menu__item--section {
                    min-height: 0;
                    grid-template-columns: 20px minmax(0, 1fr);
                    gap: 0 10px;
                    padding: 8px 10px;
                    border-radius: 8px;
                }
                .native-player-wrapper .player-settings-menu__item--section .player-settings-menu__icon {
                    grid-row: span 2;
                    display: grid;
                    color: #a1a1aa;
                }
                .native-player-wrapper .player-settings-menu__item--section .player-settings-menu__icon svg {
                    width: 20px;
                    height: 20px;
                }
                .native-player-wrapper .player-settings-menu__item--section .player-settings-menu__label {
                    font-size: 13px;
                    font-weight: 500;
                    line-height: 1.2;
                }
                .native-player-wrapper .player-settings-menu__item--section .player-settings-menu__value {
                    text-align: left;
                    line-height: 1.3;
                }
                .native-player-wrapper .player-settings-menu__item--section.is-current {
                    background: rgba(255, 255, 255, .12) !important;
                }
                .native-player-wrapper .player-settings-menu__cats .player-settings-menu__action {
                    min-height: 36px;
                    margin-top: 4px;
                    padding: 8px 10px;
                    grid-template-columns: minmax(0, 1fr);
                    color: #a1a1aa;
                    font-size: 12px;
                }
                .native-player-wrapper .player-settings-menu__cats .player-settings-menu__action .player-settings-menu__value {
                    display: none;
                }
                /* A small picture: the same two columns take all of it above the buttons. The film
                   page hides its title bar meanwhile and gives the picture 320px (player.css). */
                @media (width < 760px) {
                    .native-player-wrapper .player-settings-menu.player-settings-menu--split {
                        right: 8px !important;
                        bottom: 56px !important;
                        width: min(470px, calc(100% - 16px));
                        max-height: calc(100% - 64px);
                        grid-template-columns: minmax(112px, 36%) minmax(0, 1fr);
                    }
                    .native-player-wrapper .player-shortcut-help.popover-surface {
                        max-width: calc(100% - 16px);
                        max-height: calc(100% - 16px);
                    }
                }
                @media (width < 600px) {
                    .native-player-wrapper .player-shortcut-help dl {
                        grid-template: none / max-content auto;
                        grid-auto-flow: row;
                        grid-auto-rows: minmax(34px, auto);
                    }
                }
                @media (max-width: 420px) {
                    .native-player-wrapper .player-settings-menu__item.player-settings-menu__item--section {
                        grid-template-columns: minmax(0, 1fr);
                    }
                    .native-player-wrapper .player-settings-menu__item--section .player-settings-menu__icon {
                        display: none;
                    }
                }
                .native-player-wrapper .player-settings-menu__item,
                .native-player-wrapper .player-settings-menu__back,
                .native-player-wrapper .player-settings-menu__option {
                    width: 100%;
                    min-width: 0;
                    appearance: none;
                    border: 0;
                    color: inherit;
                    font: inherit;
                    text-align: left;
                    cursor: pointer;
                }
                .native-player-wrapper .player-settings-menu__item {
                    min-height: 46px;
                    display: grid;
                    grid-template-columns: minmax(72px, auto) minmax(0, 1fr) 14px;
                    align-items: center;
                    gap: 10px;
                    padding: 8px 10px;
                    background: transparent;
                    border-radius: 10px;
                    transition: background-color 160ms ease;
                }
                .native-player-wrapper .player-settings-menu__action {
                    margin-top: 6px;
                    border-top: 1px solid var(--ui-color-border, var(--popover-surface-border));
                    border-radius: 0;
                }
                .native-player-wrapper .player-settings-menu__cats .player-settings-menu__action + .player-settings-menu__action {
                    margin-top: 0;
                    border-top: 0;
                }
                .native-player-wrapper .player-settings-menu__item:hover,
                .native-player-wrapper .player-settings-menu__option:hover,
                .native-player-wrapper .player-settings-menu__back:hover {
                    background: rgba(255, 255, 255, .08) !important;
                }
                .native-player-wrapper .player-settings-menu__label {
                    color: #a1a1aa;
                }
                .native-player-wrapper .player-settings-menu__value {
                    min-width: 0;
                    overflow: hidden;
                    color: #f4f4f5;
                    font-weight: 600;
                    text-align: right;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .native-player-wrapper .player-settings-menu__chevron {
                    width: 14px;
                    height: 14px;
                    color: #8f8f98;
                }
                .native-player-wrapper .player-settings-menu__back {
                    min-height: 44px;
                    display: flex;
                    align-items: center;
                    gap: 10px;
                    padding: 8px 10px;
                    background: transparent;
                    border-bottom: 1px solid rgba(255, 255, 255, .08);
                    border-radius: 10px 10px 6px 6px;
                    font-weight: 650;
                }
                .native-player-wrapper .player-settings-menu__back svg {
                    width: 16px;
                    height: 16px;
                    color: #a1a1aa;
                }
                .native-player-wrapper .player-settings-menu__list {
                    max-height: 246px;
                    margin-top: 4px;
                    padding-right: 2px;
                    overflow-x: hidden;
                    overflow-y: auto;
                    overscroll-behavior: contain;
                    scrollbar-gutter: stable;
                }
                .native-player-wrapper .player-subtitle-appearance__body {
                    display: flex;
                    flex-direction: column;
                    gap: 10px;
                    max-height: 292px;
                    padding: 10px 8px 8px;
                    overflow-x: hidden;
                    overflow-y: auto;
                    overscroll-behavior: contain;
                }
                /* A copy of src/shared/styles/scrollbars.css: none of our stylesheets load in a provider frame. */
                .native-player-wrapper ::-webkit-scrollbar {
                    width: 8px;
                    height: 8px;
                }
                .native-player-wrapper ::-webkit-scrollbar-track,
                .native-player-wrapper ::-webkit-scrollbar-corner {
                    background: transparent;
                }
                .native-player-wrapper ::-webkit-scrollbar-button {
                    display: none;
                }
                .native-player-wrapper ::-webkit-scrollbar-thumb {
                    border: 2px solid transparent;
                    border-radius: 999px;
                    background: color-mix(in srgb, var(--scrollbar-ink, var(--ui-color-content, #f4f4f5)) 28%, transparent) padding-box;
                }
                .native-player-wrapper ::-webkit-scrollbar-thumb:hover,
                .native-player-wrapper ::-webkit-scrollbar-thumb:active {
                    background: color-mix(in srgb, var(--scrollbar-ink, var(--ui-color-content, #f4f4f5)) 52%, transparent) padding-box;
                }
                .native-player-wrapper .player-subtitle-appearance__preview {
                    min-height: 62px;
                    display: flex;
                    align-items: flex-end;
                    justify-content: center;
                    padding: 10px;
                    overflow: hidden;
                    background: linear-gradient(145deg, rgba(63, 63, 70, .9), rgba(9, 9, 11, .98));
                    border: 1px solid rgba(255, 255, 255, .1);
                    border-radius: 10px;
                }
                .native-player-wrapper .player-subtitle-appearance__preview[data-position="top"] {
                    align-items: flex-start;
                }
                .native-player-wrapper .player-subtitle-appearance__caption {
                    max-width: 100%;
                    padding: 3px 6px;
                    overflow-wrap: anywhere;
                    color: var(--player-subtitle-preview-color, #fff);
                    background: rgba(0, 0, 0, var(--player-subtitle-preview-bg, .45));
                    border-radius: 4px;
                    font-size: var(--player-subtitle-preview-size, 1em);
                    line-height: 1.2;
                    text-align: center;
                    text-shadow: var(--player-subtitle-preview-shadow, 0 2px 4px rgba(0, 0, 0, .96));
                }
                .native-player-wrapper .player-subtitle-appearance__control {
                    display: grid;
                    gap: 5px;
                }
                .native-player-wrapper .player-subtitle-appearance__control > label {
                    display: flex;
                    align-items: baseline;
                    justify-content: space-between;
                    gap: 8px;
                    color: #d4d4d8;
                    font-size: 12px;
                    font-weight: 600;
                }
                .native-player-wrapper .player-subtitle-appearance__control output {
                    color: #a1a1aa;
                    font-variant-numeric: tabular-nums;
                    font-weight: 500;
                }
                .native-player-wrapper .player-subtitle-appearance__control input[type="range"] {
                    width: 100%;
                    margin: 0;
                    accent-color: #f4f4f5;
                }
                .native-player-wrapper .player-subtitle-appearance__control input[type="color"],
                .native-player-wrapper .player-subtitle-appearance__control select {
                    box-sizing: border-box;
                    width: 100%;
                    min-height: 32px;
                    color: #f4f4f5;
                    color-scheme: dark;
                    background: rgba(39, 39, 42, .86);
                    border: 1px solid rgba(255, 255, 255, .12);
                    border-radius: 8px;
                }
                .native-player-wrapper .player-subtitle-appearance__control input[type="color"] {
                    padding: 2px;
                    cursor: pointer;
                }
                .native-player-wrapper .player-subtitle-appearance__control select {
                    padding: 0 8px;
                }
                .native-player-wrapper .player-subtitle-appearance__note {
                    color: #a1a1aa;
                    font-size: 11px;
                    line-height: 1.35;
                }
                .native-player-wrapper .player-subtitle-appearance__reset {
                    min-height: 34px;
                    padding: 7px 10px;
                    color: #d4d4d8;
                    background: rgba(255, 255, 255, .07);
                    border: 1px solid rgba(255, 255, 255, .1);
                    border-radius: 8px;
                    cursor: pointer;
                    font: 600 12px/1.2 system-ui, sans-serif;
                }
                .native-player-wrapper .player-subtitle-appearance__reset:hover {
                    color: #fff;
                    background: rgba(255, 255, 255, .12);
                }
                /* A choice: the check before its name, the chosen one bold, no plate. */
                .native-player-wrapper .player-settings-menu__option {
                    min-height: 0;
                    display: grid;
                    grid-template-columns: 16px minmax(0, 1fr);
                    align-items: center;
                    gap: 10px;
                    padding: 9px 10px;
                    background: transparent;
                    border-radius: 8px;
                    transition: background-color 120ms cubic-bezier(.2, .8, .2, 1);
                }
                .native-player-wrapper .player-settings-menu__option-label {
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .native-player-wrapper .player-settings-menu__check {
                    order: -1;
                    width: 16px;
                    height: 16px;
                    display: grid;
                    place-items: center;
                    color: transparent;
                }
                .native-player-wrapper .player-settings-menu__check svg {
                    width: 16px;
                    height: 16px;
                }
                .native-player-wrapper .player-settings-menu__option.is-active {
                    color: #f4f4f5;
                    font-weight: 600;
                }
                .native-player-wrapper .player-settings-menu__option.is-active .player-settings-menu__check {
                    color: #f4f4f5;
                }
                /* A source's «до 1080p» and its signal, right of the name. */
                .native-player-wrapper .player-settings-menu__option:has(.player-settings-menu__meta) {
                    grid-template-columns: 16px minmax(0, 1fr) auto;
                }
                .native-player-wrapper .player-settings-menu__meta {
                    display: inline-flex;
                    align-items: center;
                    gap: 8px;
                    color: #8f8f98;
                    font-size: 12px;
                    font-weight: 400;
                    font-variant-numeric: tabular-nums;
                    white-space: nowrap;
                }
                .native-player-wrapper .player-settings-menu__signal {
                    display: inline-flex;
                    align-items: flex-end;
                    gap: 2px;
                    height: 12px;
                }
                .native-player-wrapper .player-settings-menu__signal i {
                    display: block;
                    box-sizing: border-box !important;
                    width: 3px;
                    border-radius: 1px;
                    background: rgba(255, 255, 255, .2);
                }
                .native-player-wrapper .player-settings-menu__signal i:nth-child(1) { height: 4px; }
                .native-player-wrapper .player-settings-menu__signal i:nth-child(2) { height: 7px; }
                .native-player-wrapper .player-settings-menu__signal i:nth-child(3) { height: 10px; }
                .native-player-wrapper .player-settings-menu__signal i:nth-child(4) { height: 12px; }
                .native-player-wrapper .player-settings-menu__signal i.is-on {
                    background: #f4f4f5;
                }
                /* «Запомнить выбор для этого сериала» along the bottom of both columns. */
                .native-player-wrapper .player-settings-menu--split.player-settings-menu--with-foot {
                    grid-template-rows: minmax(0, 1fr) auto;
                }
                .native-player-wrapper .player-settings-menu__foot {
                    grid-column: 1 / -1;
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 12px;
                    width: 100%;
                    margin: 0;
                    padding: 10px 14px;
                    color: #a1a1aa;
                    background: transparent;
                    border: 0;
                    border-top: 1px solid rgba(255, 255, 255, .1);
                    border-radius: 0;
                    font: inherit;
                    font-size: 13px;
                    text-align: left;
                    cursor: var(--cursor-pointer, pointer);
                }
                .native-player-wrapper .player-settings-menu__foot:hover {
                    color: #f4f4f5;
                }
                .native-player-wrapper .player-settings-menu__switch {
                    position: relative;
                    flex: none;
                    box-sizing: border-box !important;
                    width: 36px;
                    height: 22px;
                    border-radius: 6px;
                    background: rgba(255, 255, 255, .16);
                    transition: background-color 150ms ease;
                }
                .native-player-wrapper .player-settings-menu__switch::after {
                    content: '';
                    position: absolute;
                    top: 3px;
                    left: 3px;
                    width: 16px;
                    height: 16px;
                    border-radius: 4px;
                    background: #f4f4f5;
                    transition: transform 180ms cubic-bezier(.2, .8, .2, 1), background-color 150ms ease;
                }
                .native-player-wrapper .player-settings-menu__foot[aria-checked="true"] .player-settings-menu__switch {
                    background: #f4f4f5;
                }
                .native-player-wrapper .player-settings-menu__foot[aria-checked="true"] .player-settings-menu__switch::after {
                    transform: translateX(14px);
                    background: #0b0b0d;
                }
                .native-player-wrapper { --mre-control-foreground: #f4f4f5; --mre-control-track: rgba(255,255,255,.22); }
                .native-player-wrapper .mre-volume-control { position: relative; display: flex; align-items: center; }
                .native-player-wrapper .mre-volume-button { background: none; border: none; cursor: var(--cursor-pointer, pointer); color: var(--mre-control-foreground); padding: 5px; display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; }
                .native-player-wrapper .player-volume-slider {
                    display: flex; align-items: center; gap: 8px; overflow: hidden;
                    width: 0; opacity: 0; margin: 0;
                    transition: width 160ms cubic-bezier(.2, .8, .2, 1), opacity 160ms cubic-bezier(.2, .8, .2, 1), margin 160ms cubic-bezier(.2, .8, .2, 1);
                }
                .native-player-wrapper .mre-volume-control:hover .player-volume-slider,
                .native-player-wrapper .mre-volume-control:focus-within .player-volume-slider,
                .native-player-wrapper .mre-volume-control.is-dragging .player-volume-slider {
                    width: 134px; opacity: 1; margin: 0 2px 0 4px;
                }
                .native-player-wrapper .mre-volume-track {
                    /* Provider resets (Allplay) force border-box, which would swallow the 4px track. */
                    flex: none; width: 88px !important; height: 4px !important; box-sizing: content-box !important;
                    border-block: 8px solid transparent; background: var(--mre-control-track) padding-box;
                    border-radius: 999px; position: relative; cursor: var(--cursor-pointer, pointer);
                }
                .native-player-wrapper .mre-volume-track:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
                .native-player-wrapper .mre-volume-fill { position: absolute; top: 0; bottom: 0; left: 0; height: 100%; background: var(--mre-control-foreground); border-radius: 999px; }
                .native-player-wrapper .mre-volume-knob { width: 12px; height: 12px; background: var(--mre-control-foreground); border-radius: 4px; position: absolute; top: 50%; right: 0; transform: translate(50%, -50%); box-shadow: 0 0 0 3px rgba(0, 0, 0, .25); }
                .native-player-wrapper .player-volume-value { flex: none; width: 38px; color: #a1a1aa; font: 400 12px/1 Inter, system-ui, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums; white-space: nowrap; }
                @media (max-width: 600px) {
                    .native-player-wrapper .player-center-action {
                        width: 56px !important;
                        height: 56px !important;
                        border-radius: 14px !important;
                    }
                    .native-player-wrapper .player-control-dock {
                        padding: 26px 8px 6px !important;
                        gap: 4px 0 !important;
                    }
                    .native-player-wrapper .player-control-dock .player-control-button {
                        width: 32px !important;
                        height: 32px !important;
                        padding: 5px !important;
                    }
                    .native-player-wrapper .player-controls-group {
                        gap: 2px !important;
                    }
                    .native-player-wrapper .player-timecode {
                        font-size: 11px !important;
                    }
                    .native-player-wrapper .player-timecode {
                        margin-left: 2px;
                    }
                }
                @media (prefers-reduced-motion: reduce) {
                    .native-player-wrapper,
                    .native-player-wrapper *,
                    .native-player-wrapper *::before,
                    .native-player-wrapper *::after {
                        animation: none !important;
                        transition: none !important;
                        scroll-behavior: auto !important;
                    }
                    .native-player-wrapper .player-control-button:hover,
                    .native-player-wrapper .player-control-button:active {
                        transform: none !important;
                    }
                    .native-player-wrapper .player-center-action,
                    .native-player-wrapper .player-control-dock,
                    .native-player-wrapper .player-control-button,
                    .native-player-wrapper .player-progress-fill::after {
                        transition-duration: 0ms !important;
                    }
                }

                /* Ghost Player Tooltip */
                .ghost-tooltip {
                    display:         none;
                    position:        absolute;
                    z-index:         2147483642;
                    pointer-events:  none;
                    flex-direction:  column;
                    align-items:     center;
                    gap:             4px;
                    filter:          drop-shadow(0 4px 16px rgba(0,0,0,.7));
                    opacity:         0;
                    transform:       translateY(6px);
                    transition:      opacity .15s ease, transform .15s ease;
                }
                .ghost-tooltip--visible {
                    opacity:   1;
                    transform: translateY(0);
                }
                .native-player-wrapper .ghost-tooltip > .ghost-video {
                    position:      static;
                    inset:         auto;
                    flex:          none;
                    box-sizing:    border-box;
                    width:         200px;
                    height:        112px;
                    min-width:     200px;
                    min-height:    112px;
                    max-width:     none;
                    max-height:    none;
                    object-fit:    cover;
                    border-radius: 6px;
                    border:        1.5px solid rgba(255,255,255,.15);
                    background:    #111;
                    display:       block;
                }
                /* A frame prepared in advance for this point, shown in the video's place. */
                .native-player-wrapper .ghost-tooltip > .ghost-frame {
                    position:      absolute;
                    top:           0;
                    left:          50%;
                    transform:     translateX(-50%);
                    box-sizing:    border-box;
                    width:         200px;
                    height:        112px;
                    border-radius: 6px;
                    border:        1.5px solid rgba(255,255,255,.15);
                    background:    #111;
                    object-fit:    cover;
                    display:       block;
                }
                .native-player-wrapper .ghost-tooltip.ghost-tooltip--unavailable > .ghost-frame {
                    display: none !important;
                }
                .native-player-wrapper .provider-native-episode-nav {
                    position: relative;
                    align-items: center;
                    justify-content: center;
                    padding: 5px;
                    color: #fafafa;
                    background: none;
                    border: none;
                    border-radius: 8px;
                    cursor: pointer;
                    transition: color .2s, background-color .2s;
                }

                .native-player-wrapper .provider-native-episode-nav:hover:not(:disabled) {
                    background: rgba(255, 255, 255, .12);
                }

                .native-player-wrapper .provider-native-episode-nav:disabled {
                    color: #8a8a93;
                    cursor: default;
                }

                .native-player-wrapper .provider-native-episode-nav__tooltip {
                    position: absolute;
                    bottom: 100%;
                    left: 50%;
                    transform: translate(-50%, -10px);
                    padding: 4px 8px;
                    color: #fafafa;
                    font-size: 12px;
                    white-space: nowrap;
                    background: rgba(9, 9, 11, .88);
                    border-radius: 4px;
                    pointer-events: none;
                    opacity: 0;
                    transition: opacity .2s;
                }

                .native-player-wrapper .provider-native-episode-nav__tooltip:empty {
                    display: none;
                }

                .native-player-wrapper .provider-native-episode-nav:hover:not(:disabled) .provider-native-episode-nav__tooltip,
                .native-player-wrapper .provider-native-episode-nav:focus-visible .provider-native-episode-nav__tooltip {
                    opacity: 1;
                }

                .ghost-chapter-label {
                    font-size:      12px;
                    font-weight:    600;
                    color:          #f4f4f5;
                    background:     rgba(0,0,0,.72);
                    padding:        2px 8px;
                    border-radius:  4px;
                    margin-top:     4px;
                    white-space:    nowrap;
                    line-height:    1.3;
                }
                .ghost-chapter-label[hidden] {
                    display: none;
                }
                .ghost-time-label {
                    font-size:      12px;
                    font-weight:    600;
                    color:          #fff;
                    background:     rgba(0,0,0,.65);
                    padding:        2px 8px;
                    border-radius:  4px;
                    letter-spacing: .03em;
                }
                /* A moment a torrent cannot play yet: no frame, the time and why. */
                .native-player-wrapper .ghost-tooltip.ghost-tooltip--unavailable > .ghost-video {
                    display: none !important;
                }
                .ghost-status-label {
                    font-size:      12px;
                    font-weight:    500;
                    color:          #e4e4e7;
                    background:     rgba(0,0,0,.65);
                    padding:        2px 8px;
                    border-radius:  4px;
                    white-space:    nowrap;
                }
                .ghost-status-label[hidden] {
                    display: none;
                }
            `;
            document.head.appendChild(subParams);
            loadPlayerFonts();

            // Custom Bottom Controls
            // «Тишина»: no card. A shade rises from the bottom edge; the bar runs the whole
            // width over one row of plain buttons, and all of it fades away while the film plays.
            const bottomControls = document.createElement('div');
            bottomControls.className = 'player-control-dock';
            bottomControls.style.position = 'absolute';
            bottomControls.style.bottom = '0';
            bottomControls.style.left = '0';
            bottomControls.style.width = '100%';
            bottomControls.style.boxSizing = 'border-box'; // Fix overflow due to padding
            bottomControls.style.padding = '48px 14px 10px';
            bottomControls.style.background = 'linear-gradient(to bottom, transparent, rgba(0, 0, 0, 0.45) 45%, rgba(0, 0, 0, 0.74))';
            bottomControls.style.display = 'flex';
            bottomControls.style.flexWrap = 'wrap';
            bottomControls.style.alignItems = 'center';
            bottomControls.style.gap = '6px 2px';
            bottomControls.style.opacity = '0';
            bottomControls.style.transform = 'translateY(8px)';
            bottomControls.style.transition = 'opacity 260ms cubic-bezier(0.4, 0, 0.2, 1), transform 300ms cubic-bezier(0.4, 0, 0.2, 1)';
            bottomControls.style.zIndex = '2147483625';

            // --- PROGRESS BAR WITH THUMBNAIL PREVIEW START ---
            const progressContainer = document.createElement('div');
            progressContainer.className = 'player-progress-track';
            // A full row of the dock, above its buttons.
            progressContainer.style.position = 'relative';
            progressContainer.style.flex = '1 0 100%';
            progressContainer.style.height = '4px';
            progressContainer.style.backgroundColor = 'rgba(255, 255, 255, 0.18)';
            progressContainer.style.cursor = 'pointer';
            progressContainer.style.borderRadius = '999px';
            progressContainer.style.zIndex = '2147483640';
            // Increase hit area
            progressContainer.style.borderTop = '10px solid transparent';
            progressContainer.style.borderBottom = '10px solid transparent';
            progressContainer.style.backgroundClip = 'padding-box';
            progressContainer.style.boxSizing = 'content-box'; // FIX: Prevent height collapse on sites with border-box reset

            // Buffer Indicator Container
            const bufferContainer = document.createElement('div');
            bufferContainer.style.position = 'absolute';
            bufferContainer.style.top = '0';
            bufferContainer.style.left = '0';
            bufferContainer.style.width = '100%';
            bufferContainer.style.height = '100%';
            bufferContainer.style.borderRadius = '2px';
            bufferContainer.style.zIndex = '1'; // Behind progressFilled
            bufferContainer.style.pointerEvents = 'none';
            bufferContainer.className = 'native-buffer-container'; // ADDED CLASS for selection
            progressContainer.appendChild(bufferContainer);

            const progressFilled = document.createElement('div');
            progressFilled.style.height = '100%';
            progressFilled.style.width = '0%';
            progressFilled.style.backgroundColor = '#f4f4f5';
            progressFilled.style.borderRadius = '999px';
            progressFilled.style.position = 'relative';
            progressFilled.style.zIndex = '2'; // Above buffer
            progressFilled.className = 'native-progress-filled player-progress-fill';
            progressContainer.appendChild(progressFilled);

            // Chapters («Тишина»): the bar of the episode now playing is cut where its opening,
            // recap and credits start and end (PlayerSkipControls' segments). With none known it
            // stays one piece. Cuts are a mask, so fill, buffer and torrent parts all follow them.
            let chapterSegments = null;
            let ratingFilmMode = false;
            const isFilm = () => ratingFilmMode || Boolean(skipFilm);
            let ratingCreditsSeen = false;
            let ratingCreditsFrom = null;
            const chapterList = () => {
                const media = permanentVideo || video;
                const duration = window.PlayerMediaControls.Timeline.describe(media).duration;
                if (!chapterSegments || !(duration > 0)) return null;
                const at = value => Math.max(0, Math.min(duration, Number(value)));
                // A film's credits are cut by the scenes inside or after them.
                const creditsParts = chapterSegments.credits && Number.isFinite(Number(chapterSegments.credits.start))
                    ? (window.PlayerSkipControls?.creditsParts?.(chapterSegments.credits, duration) || []) : [];
                const parts = ['intro', 'recap']
                    .map(kind => ({ kind, part: chapterSegments[kind] }))
                    .filter(({ part }) => part && Number.isFinite(Number(part.start)))
                    .map(({ kind, part }) => ({ kind, start: at(part.start),
                        end: at(Number.isFinite(Number(part.end)) ? part.end : duration) }))
                    .concat(creditsParts.map(part => ({ kind: part.kind, start: at(part.start), end: at(part.end) })))
                    .filter(part => part.end - part.start >= 1)
                    .sort((left, right) => left.start - right.start);
                const list = [];
                let cursor = 0;
                for (const part of parts) {
                    if (part.start < cursor) continue;
                    if (part.start - cursor >= 1) list.push({ kind: 'episode', start: cursor, end: part.start });
                    list.push(part);
                    cursor = part.end;
                }
                if (duration - cursor >= 1) list.push({ kind: 'episode', start: cursor, end: duration });
                return list.length > 1 ? { list, duration } : null;
            };
            const chapterName = kind => {
                const anime = skipControls?.isAnime?.() === true;
                if (kind === 'intro') return anime ? pt('chapter_opening', 'Опенинг') : pt('chapter_intro', 'Заставка');
                if (kind === 'recap') return pt('chapter_recap', 'Пересказ');
                if (kind === 'credits') return anime ? pt('chapter_ending', 'Эндинг') : pt('chapter_credits', 'Титры');
                if (kind === 'scene') return pt('chapter_credits_scene', 'Сцена после титров');
                return isFilm()
                    ? pt('chapter_film', 'Фильм')
                    : pt('chapter_episode', 'Серия');
            };
            // Chapter name at an arbitrary timeline hover position («Заставка», «Пересказ», «Серия» / «Фильм», «Титры»).
            const chapterAtTime = time => {
                const chapters = chapterList();
                if (!chapters) {
                    if (isFilm() && ratingCreditsSeen
                        && ratingCreditsFrom !== null && time >= ratingCreditsFrom) {
                        return pt('chapter_credits', 'Титры');
                    }
                    return '';
                }
                const found = chapters.list.find(part => time >= part.start && time < part.end) || chapters.list.at(-1);
                return found ? chapterName(found.kind) : '';
            };
            // What the time display says after the length: «заставка», «до титров 21:10», «титры».
            const chapterStatus = time => {
                const chapters = chapterList();
                if (!chapters) {
                    if (isFilm() && ratingCreditsSeen) {
                        return pt('chapter_credits', 'Титры').toLocaleLowerCase();
                    }
                    return '';
                }
                const index = chapters.list.findIndex(part => time >= part.start && time < part.end);
                const found = chapters.list[index] || chapters.list.at(-1);
                if (found.kind !== 'episode') return chapterName(found.kind).toLocaleLowerCase();
                const credits = chapters.list.slice(index + 1).find(part => part.kind === 'credits');
                if (!credits) return '';
                const left = window.PlayerMediaControls.Timeline.formatTime(Math.max(0, credits.start - time));
                return skipControls?.isAnime?.() === true
                    ? pt('chapter_until_ending', `до эндинга ${left}`, { time: left })
                    : pt('chapter_until_credits', `до титров ${left}`, { time: left });
            };
            const renderChapters = () => {
                const chapters = chapterList();
                progressContainer.classList.toggle('player-progress-track--chapters', Boolean(chapters));
                if (!chapters) {
                    progressContainer.style.removeProperty('mask-image');
                    progressContainer.style.removeProperty('-webkit-mask-image');
                    return;
                }
                const stops = chapters.list.slice(1).map(part => {
                    const percent = ((part.start / chapters.duration) * 100).toFixed(3);
                    return `#000 calc(${percent}% - 1.5px), transparent calc(${percent}% - 1.5px), transparent calc(${percent}% + 1.5px), #000 calc(${percent}% + 1.5px)`;
                });
                const mask = `linear-gradient(90deg, #000 0%, ${stops.join(', ')}, #000 100%)`;
                progressContainer.style.setProperty('mask-image', mask);
                progressContainer.style.setProperty('-webkit-mask-image', mask);
            };
            // Set where the time display is built: writes «0:42 / 47:12 · Заставка».
            let renderTimecode = null;
            const setChapterSegments = segments => {
                chapterSegments = segments || null;
                renderChapters();
                const media = permanentVideo || video;
                if (media && renderTimecode) renderTimecode(media.currentTime || 0, window.PlayerMediaControls.Timeline.describe(media).duration);
            };
            video.addEventListener('durationchange', renderChapters);
            video.addEventListener('loadedmetadata', renderChapters);

            // Progress Bar Logic
            // A torrent being prepared shows what can be watched and what is on disk
            // instead of the element's buffer, both measured against the whole film.
            // The three parts never overlap, so the solid one stays solid over the video.
            let preparedLayers = null;
            const renderPreparedSpan = (span) => {
                if (!preparedLayers || preparedLayers.ready.parentNode !== bufferContainer) {
                    bufferContainer.innerHTML = '';
                    preparedLayers = Object.fromEntries(['ready', 'downloaded', 'missing'].map(name => {
                        const layer = document.createElement('div');
                        layer.className = `player-progress-${name}`;
                        bufferContainer.appendChild(layer);
                        return [name, layer];
                    }));
                }
                const percent = seconds => Math.max(0, Math.min(100, (seconds / span.duration) * 100));
                const ready = percent(span.availableEnd);
                const downloaded = Math.max(ready, percent(span.downloadedEnd));
                preparedLayers.ready.style.width = `${ready}%`;
                preparedLayers.downloaded.style.left = `${ready}%`;
                preparedLayers.downloaded.style.width = `${downloaded - ready}%`;
                preparedLayers.missing.style.left = `${downloaded}%`;
                preparedLayers.missing.style.width = `${100 - downloaded}%`;
            };

            const updateBuffer = () => {
                const currentVid = permanentVideo || video;
                if (!currentVid) return;

                const span = window.PlayerMediaControls.Timeline.describe(currentVid);
                progressContainer.classList.toggle('player-progress-track--partial', span.partial);
                if (span.partial) {
                    renderPreparedSpan(span);
                    return;
                }
                const duration = span.duration;
                if (duration <= 0) return;

                const buffered = currentVid.buffered;

                // Clear existing segments
                bufferContainer.innerHTML = '';
                preparedLayers = null;

                // Render segments
                // Render segments
                for (let i = 0; i < buffered.length; i++) {
                    let start = buffered.start(i);
                    const end = buffered.end(i);
                    
                    // Visual fix: If buffer starts slightly ahead of current time (< 2s),
                    // snap it to current time to avoid visual gap
                    if (start > currentVid.currentTime && (start - currentVid.currentTime) < 2) {
                        start = currentVid.currentTime;
                    }
                    
                    const widthPercent = ((end - start) / duration) * 100;
                    const leftPercent = (start / duration) * 100;

                    const segment = document.createElement('div');
                    segment.style.position = 'absolute';
                    segment.style.top = '0';
                    segment.style.left = `${leftPercent}%`;
                    segment.style.width = `${widthPercent}%`;
                    segment.style.height = '100%';
                    segment.style.backgroundColor = 'rgba(255, 255, 255, 0.4)'; // Gray/White transparent
                    segment.style.borderRadius = '2px';
                    bufferContainer.appendChild(segment);
                }
            };

            video.addEventListener('timeupdate', () => {
                const span = window.PlayerMediaControls.Timeline.describe(video);
                if (span.duration <= 0) return;
                progressFilled.style.width = `${(video.currentTime / span.duration) * 100}%`;
            });

            video.addEventListener('progress', updateBuffer);
            video.addEventListener('timeupdate', updateBuffer); // Also update on time as buffer might change
            video.addEventListener('loadedmetadata', updateBuffer);

            // --- PERSISTENT PROGRESS START ---
            
            // Helper to scan for series data with robust wildcard selectors
            // Moved here to be accessible by progress logic
            const scanForSeriesData = () => {
                const data = {
                    seasons: [],
                    episodes: [],
                    hasSeries: false
                };

                // Phase 5B: Prioritize structured playback state (0 DOM scraping)
                if (structuredPlaybackState) {
                    data.hasSeries = true;
                    data.seasons = (structuredPlaybackState.seasons || []).map((s, index) => ({
                        label: s.name || `${s.seasonNumber} сезон`,
                        seasonNumber: s.seasonNumber,
                        isActive: s.seasonNumber === structuredPlaybackState.activeSeasonNumber,
                        url: s.url,
                        index
                    }));
                    data.episodes = (structuredPlaybackState.episodes || []).map((ep, index) => ({
                        label: ep.name || ep.title || `${ep.episodeNumber} серия`,
                        episodeNumber: ep.episodeNumber,
                        isActive: ep.episodeNumber === structuredPlaybackState.activeEpisodeNumber,
                        url: ep.url,
                        index
                    }));
                    return data;
                }

                // Fallback for third-party native players without structured bridge
                const listContainer = document.querySelector('div[class*="list_"]');
                if (!listContainer) return data;

                const dropdowns = listContainer.querySelectorAll('div[class*="dropdown_"]');
                
                dropdowns.forEach(dropdown => {
                    let headerText;
                    const headerSpan = dropdown.querySelector('span[class*="headText_"]');
                    if (headerSpan) {
                        headerText = headerSpan.textContent || '';
                    } else {
                        headerText = dropdown.textContent || ''; 
                    }
                    
                    const items = Array.from(dropdown.querySelectorAll('div[class*="item_"]'));
                    if (items.length === 0) return;

                    const listData = items.map((item, index) => ({
                        label: item.textContent.trim(),
                        isActive: item.className.includes('active') || item.classList.contains('active_1RhfH'),
                        element: item,
                        index: index
                    }));

                    const firstItemText = listData[0]?.label.toLowerCase() || '';
                    const lowerHeader = headerText.toLowerCase();
                    
                    if (firstItemText.includes('сезон') || lowerHeader.includes('сезон')) {
                        data.seasons = listData;
                    } else if (firstItemText.includes('серия') || lowerHeader.includes('серия')) {
                        data.episodes = listData;
                    }
                });

                if (data.seasons.length > 0 || data.episodes.length > 0) {
                    data.hasSeries = true;
                }

                return data;
            };

            const getActiveSeriesInfo = () => {
                if (structuredPlaybackState) {
                    return {
                        season: structuredPlaybackState.activeSeasonNumber ? `${structuredPlaybackState.activeSeasonNumber} сезон` : null,
                        episode: structuredPlaybackState.activeEpisodeNumber ? `${structuredPlaybackState.activeEpisodeNumber} серия` : null,
                        seasonNumber: structuredPlaybackState.activeSeasonNumber,
                        episodeNumber: structuredPlaybackState.activeEpisodeNumber
                    };
                }
                const data = scanForSeriesData();
                let season = null;
                let episode = null;

                if (data.seasons.length > 0) {
                     const activeS = data.seasons.find(s => s.isActive);
                     if (activeS) season = activeS.label;
                }
                
                if (data.episodes.length > 0) {
                     const activeE = data.episodes.find(e => e.isActive);
                     if (activeE) episode = activeE.label;
                }
                
                return { season, episode };
            };

            // Inside provider frames the embed path identifies the title, except in
            // Allplay frames: they all sit at "/" and name the title in token_movie.
            // On the extension page every title shares movie-details.html, so the key
            // uses the movie MovieDetails stamps on <html>. Without any of these there
            // is no safe key. Videos whose position the canonical ProgressService
            // restores (Seasonvar) opt out so they are not seeked twice.
            const isExtensionPage = window.location.protocol === 'chrome-extension:'
                || document.documentElement?.dataset?.playerProgressScope !== undefined;
            const readProgressScope = () => {
                if (isExtensionPage) return String(document.documentElement?.dataset?.playerProgressScope || '');
                return readFrameTitleScope();
            };
            const progressScope = readProgressScope();
            const localProgressEnabled = Boolean(progressScope)
                && video.dataset?.progressOwner !== 'canonical';
            const isProgressScopeCurrent = () => localProgressEnabled && readProgressScope() === progressScope;

            // Allplay's season and episode are in data-select menus, which the scan above does not read.
            const allplayMenuLabel = type => document
                .querySelector(`[data-select="${type}"] .select__drop-item.active`)?.textContent?.trim() || null;

            const getProgressKey = () => {
                let key = 'movieExtension_progress_' + progressScope.replace(/\W/g, '_');
                const info = getActiveSeriesInfo();
                const season = info.season || allplayMenuLabel('seasonType1');
                const episode = info.episode || allplayMenuLabel('episodeType1');
                if (season) key += '_' + season.replace(/\s+/g, '');
                if (episode) key += '_' + episode.replace(/\s+/g, '');
                return key;
            };

            // The key of the media now loaded. A provider marks the next episode in its menu
            // while the old one still plays, and a save in that moment must not land on the new one.
            let loadedProgressKey = null;
            let stopTrackingProgress = null;

            // A provider's next episode can arrive as a new video element (the swap in
            // replacePlayer), so the position follows the element in use.
            const trackLocalProgress = (media) => {
                stopTrackingProgress?.();
                stopTrackingProgress = null;
                loadedProgressKey = null;
                if (!localProgressEnabled || media.dataset?.progressOwner === 'canonical') return;

                const saveProgress = () => {
                    if (broadcastState) return;
                    if (!isProgressScopeCurrent()) return;
                    if (media.currentTime > 5 && media.duration > 0) {
                        const key = loadedProgressKey || getProgressKey();
                        // Don't save if near the end (e.g. < 30s remaining) to avoid stuck at credits
                        if (media.duration - media.currentTime > 30) {
                            localStorage.setItem(key, media.currentTime);
                        } else {
                            localStorage.removeItem(key);
                        }
                    }
                };

                const restoreProgress = () => {
                    if (broadcastState) return;
                    if (!isProgressScopeCurrent()) return;
                    const key = getProgressKey();
                    loadedProgressKey = key;
                    // The viewer asked to start over: the saved place is dropped, not used.
                    if (hostRestartRequest && Date.now() <= hostRestartRequest.expiresAt) {
                        localStorage.removeItem(key);
                        return;
                    }
                    if (hostPlacePending()
                        || (hostPlacedSrc && hostPlacedSrc === media.currentSrc)) return;
                    const savedTime = parseFloat(localStorage.getItem(key));
                    if (savedTime && !isNaN(savedTime) && media.duration) {
                        // Sanity check
                        if (savedTime < media.duration - 5) {
                            // Restore with -10 seconds rewind for context
                            const target = Math.max(0, savedTime - 10);
                            media.currentTime = target;
                            // The page shows «Продолжаем с … · С начала» for a film's own media.
                            if (media.duration >= MIN_CONTENT_DURATION_S) postToHost({ type: 'PLAYER_RESUMED', timestamp: Math.floor(target) });
                        }
                    }
                };

                const forgetProgress = () => {
                    if (isProgressScopeCurrent()) localStorage.removeItem(loadedProgressKey || getProgressKey());
                };

                // Save periodically
                const progressInterval = setInterval(saveProgress, 5000);
                media.addEventListener('pause', saveProgress);
                window.addEventListener('beforeunload', saveProgress);
                media.addEventListener('loadedmetadata', restoreProgress);
                media.addEventListener('ended', forgetProgress);
                stopTrackingProgress = () => {
                    clearInterval(progressInterval);
                    media.removeEventListener('pause', saveProgress);
                    window.removeEventListener('beforeunload', saveProgress);
                    media.removeEventListener('loadedmetadata', restoreProgress);
                    media.removeEventListener('ended', forgetProgress);
                };

                // Try immediately if ready
                if (media.readyState >= 1) restoreProgress();
            };
            trackLocalProgress(video);
            listenerScope.addDisposer(() => stopTrackingProgress?.());
            // --- PERSISTENT PROGRESS END ---

            progressContainer.addEventListener('click', (e) => {
                e.stopPropagation();
                if (permanentVideo) permanentVideo.focus(); // Fix focus
                const rect = progressContainer.getBoundingClientRect();
                const percent = window.PlayerMediaControls.Timeline.ratio(e.clientX, rect);
                if (percent === null) return;
                
                // Use current video
                const currentVid = permanentVideo || video;
                const span = window.PlayerMediaControls.Timeline.describe(currentVid);

                console.log('[MovieExtension] Progress click. Percent:', percent, 'Duration:', span.duration);

                if (span.duration > 0) {
                     const newTime = span.duration * percent;
                     // A torrent's part that is not prepared yet cannot be chosen.
                     if (!window.PlayerMediaControls.Timeline.isAvailable(span, newTime)) return;

                     // Update progress bar IMMEDIATELY (visual feedback)
                     progressFilled.style.width = `${percent * 100}%`;

                     currentVid.currentTime = newTime;
                     console.log('[MovieExtension] Seeked to:', newTime);

                     // Update time display immediately (don't wait for timeupdate event)
                     if (timeDisplay) {
                         renderTimecode?.(newTime, span.duration);
                     }
                } else {
                    console.warn('[MovieExtension] Cannot seek - invalid duration:', currentVid.duration);
                }
            });

            // The crossed-circle cursor marks the part of a torrent that cannot be chosen yet.
            progressContainer.addEventListener('mousemove', (e) => {
                const timeline = window.PlayerMediaControls.Timeline;
                const span = timeline.describe(permanentVideo || video);
                const ratio = timeline.ratio(e.clientX, progressContainer.getBoundingClientRect());
                const blocked = span.partial && ratio !== null && !timeline.isAvailable(span, ratio * span.duration);
                progressContainer.classList.toggle('player-progress-track--blocked', blocked);
            });
            progressContainer.addEventListener('mouseleave', () => {
                progressContainer.classList.remove('player-progress-track--blocked');
            });

            // Hover preview and target time are owned by GhostPlayer below.
            // Keep one tooltip source for this progress track to avoid duplicate times.
            // --- PROGRESS BAR END ---

            bottomControls.appendChild(progressContainer);
            
            // Loader
            const loader = document.createElement('div');
            loader.innerHTML = PLAYER_LOADER_SVG;
            loader.style.position = 'absolute';
            loader.style.top = '50%';
            loader.style.left = '50%';
            loader.style.transform = 'translate(-50%, -50%)';
            loader.style.zIndex = '2147483647';
            loader.style.pointerEvents = 'none';
            loader.style.display = 'none'; 
            controlsOverlay.appendChild(loader);

            // Visibility Logic
            let isHovering = false;
            let isLoading = false;
            let loaderDelayId = null;
            let loaderDueAt = 0;
            let isUserInactive = false;
            let lastReportedControls = null;
            let inactivityTimeout;
            
            const updateVisibility = () => {
                const currentVid = permanentVideo || video;
                const paused = currentVid ? currentVid.paused : true;
                const shouldShow = (isHovering && !isUserInactive) || paused;
                const opacity = shouldShow ? '1' : '0';
                
                // Hide cursor when controls are hidden (and inactive)
                newContainer.style.cursor = shouldShow ? 'default' : 'none';
                
                // Update bottom controls
                bottomControls.style.opacity = opacity;
                bottomControls.style.transform = shouldShow ? 'translateY(0)' : 'translateY(8px)';
                // The shade itself never takes clicks (they pause the film); its controls do while shown.
                bottomControls.style.pointerEvents = 'none';
                bottomControls.classList.toggle('is-shown', shouldShow);
                // «Кинозал»: the host's title bar over the picture fades with this row; its small
                // window has a pause button of its own; a small picture grows for an open panel.
                const menu = Boolean(openPanelOf(newContainer));
                const controls = `${shouldShow} ${paused} ${menu}`;
                if (controls !== lastReportedControls) {
                    lastReportedControls = controls;
                    postToHost({ type: 'PLAYER_CONTROLS_VISIBILITY', visible: shouldShow, paused, menu });
                }
                
                // Toggle class for CSS-based subtitle movement
                if (shouldShow) {
                    newContainer.classList.add('controls-visible');
                } else {
                    newContainer.classList.remove('controls-visible');
                }
                updateActiveSubtitleAppearance();
                
                // The centre ▶ marks a paused film; while it plays, «Тишина» keeps the picture
                // clear and the row below has the pause.
                const showCenter = shouldShow && !isLoading && Boolean(currentVid?.paused);
                centerPlayBtn.style.opacity = showCenter ? '1' : '0';
                centerPlayBtn.style.scale = showCenter ? '1' : '0.9';
                centerPlayBtn.style.pointerEvents = showCenter ? 'auto' : 'none';

                // Also update top-left selector if needed (wrapper)
                const voiceoverSelect = newContainer.querySelector('#nativeVoiceoverSelect')?.parentElement;
                if (voiceoverSelect) {
                    voiceoverSelect.style.opacity = opacity;
                    voiceoverSelect.style.transition = 'opacity 0.3s';
                }
            };

            // A jump into data the element already holds only decodes from the nearest
            // keyframe, which can outlast a short delay without anything loading; the
            // loader waits longer there. A short `waiting` while playing is common too.
            const loaderDelayFor = (media) => {
                if (media && window.PlayerMediaControls.Timeline.isBuffered(media, media.currentTime)) return 800;
                return media?.seeking ? 150 : 400;
            };

            const showLoader = (media = permanentVideo || video) => {
                isLoading = true;
                // A later jump out of loaded data shows the loader sooner, never later.
                const delay = loaderDelayFor(media);
                const dueAt = performance.now() + delay;
                if (loaderDelayId === null || dueAt < loaderDueAt) {
                    clearTimeout(loaderDelayId);
                    loaderDueAt = dueAt;
                    loaderDelayId = setTimeout(() => {
                        if (isLoading) loader.style.display = 'block';
                        loaderDelayId = null;
                    }, delay);
                }
                // Force update visibility to hide play button immediately
                updateVisibility();
            };

            const hideLoader = () => {
                isLoading = false;
                if (loaderDelayId !== null) {
                    clearTimeout(loaderDelayId);
                    loaderDelayId = null;
                }
                loader.style.display = 'none';
                updateVisibility();
            };

            // Loading Events
            // Handled in setupVideoListeners now
            /*
            video.addEventListener('waiting', showLoader);
            video.addEventListener('seeking', showLoader);
            
            video.addEventListener('playing', hideLoader);
            video.addEventListener('seeked', hideLoader);
            video.addEventListener('canplay', hideLoader);
            video.addEventListener('canplaythrough', hideLoader);
            
            video.addEventListener('playing', hideLoader);
            video.addEventListener('canplay', hideLoader);
            video.addEventListener('pause', hideLoader);
            video.addEventListener('error', hideLoader);
            */

            newContainer.addEventListener('mouseenter', () => {
                isHovering = true;
                isUserInactive = false;
                updateVisibility();
                resetInactivityTimer();
            });
            
            newContainer.addEventListener('mouseleave', () => {
                isHovering = false;
                updateVisibility();
                clearTimeout(inactivityTimeout);
            });

            // Activity / Inactivity Logic
            const resetInactivityTimer = () => {
                clearTimeout(inactivityTimeout);
                // In fullscreen Chrome can emit mouseleave (or skip mouseenter) on entry;
                // any pointer movement/press inside the wrapper means the pointer is over it.
                isHovering = true;
                isUserInactive = false;
                updateVisibility(); // Show immediately on movement
                
                const currentVid = permanentVideo || video;
                
                if (isHovering && currentVid && !currentVid.paused) {
                    inactivityTimeout = setTimeout(() => {
                        isUserInactive = true;
                        updateVisibility();
                    }, 3000);
                }
            };
            
            newContainer.addEventListener('mousemove', resetInactivityTimer);
            newContainer.addEventListener('pointermove', resetInactivityTimer);
            newContainer.addEventListener('pointerdown', resetInactivityTimer);
            newContainer.addEventListener('click', resetInactivityTimer);
            // Call updateVisibility immediately so controls are visible on initial load when paused
            updateVisibility();

            // Play/Pause Button
            const playPauseBtn = document.createElement('button');
            playPauseBtn.className = 'player-control-button player-control-button--primary';
            playPauseBtn.style.background = 'none';
            playPauseBtn.style.border = 'none';
            playPauseBtn.style.cursor = 'pointer';
            playPauseBtn.style.color = 'white';
            playPauseBtn.style.padding = '5px';
            
            const updatePlayBtnIcon = () => {
                // Use current video always
                const currentVid = permanentVideo || video;
                playPauseBtn.dataset.icon = currentVid.paused ? 'play' : 'pause';
                centerPlayBtn.dataset.icon = currentVid.paused ? 'play' : 'pause';
                
                if (currentVid.paused) {
                    // Bottom Btn: Play
                    playPauseBtn.innerHTML = PLAYER_ICONS.play;
                    // Center Btn: Play (Large)
                    centerPlayBtn.innerHTML = PLAYER_ICONS.play;
                } else {
                    // Bottom Btn: Pause
                    playPauseBtn.innerHTML = PLAYER_ICONS.pause;
                    // Center Btn: Pause (Large)
                    centerPlayBtn.innerHTML = PLAYER_ICONS.pause;
                }
            };
            
            updatePlayBtnIcon();
            playPauseBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const currentVid = permanentVideo || video;
                if (currentVid) currentVid.focus(); // Fix focus
                console.log('[MovieExtension] Play/Pause clicked. Current state:', currentVid.paused ? 'paused' : 'playing');
                if (currentVid.paused) {
                     currentVid.play().catch(err => console.error('[MovieExtension] Play error:', err));
                } else {
                     currentVid.pause();
                }
            });

            // --- SERIES / SEASON SELECTORS START ---




            // --- Watched Episodes Persistence ---
            const getWatchedKey = () => `movieExtension_watched_${window.location.pathname}`;
            
            const getWatchedEpisodes = () => {
                try {
                    const key = getWatchedKey();
                    return JSON.parse(localStorage.getItem(key) || '[]');
                } catch { return []; }
            };

            const markEpisodeAsWatched = (label) => {
                try {
                    const key = getWatchedKey();
                    const watched = getWatchedEpisodes();
                    if (!watched.includes(label)) {
                        watched.push(label);
                        localStorage.setItem(key, JSON.stringify(watched));
                    }
                } catch {
                    // Ignore error
                }
            };

            const createEpisodeNavigationState = (items, seasons, placeholder, onSelect) => {
                let activeItem = items.find(i => i.isActive) || items[0];
                let activeIndex = items.indexOf(activeItem);
                if (activeItem) markEpisodeAsWatched(activeItem.label);

                // --- PROGRESS UPDATE HELPER (Structured Phase 5B) ---
                const sendProgressUpdate = (episodeLabel, previousTimestamp) => {
                    try {
                        const parsedEpisodeNumber = episodeLabel
                            ? parseInt(String(episodeLabel).replace(/\D+/g, ''), 10)
                            : null;
                        const seasonNum = structuredPlaybackState?.activeSeasonNumber ?? null;
                        const epNum = Number.isFinite(parsedEpisodeNumber) && parsedEpisodeNumber > 0
                            ? parsedEpisodeNumber
                            : (structuredPlaybackState?.activeEpisodeNumber ?? null);
                        const currentSeasonLabel = seasonNum ? `${seasonNum} сезон` : '';
                        const epLabel = episodeLabel || (epNum ? `${epNum} серия` : '');
                        
                        const ts = (typeof previousTimestamp === 'number' && previousTimestamp > 0) 
                            ? Math.floor(previousTimestamp) 
                            : 0;
                        
                        console.log('[MovieExtension] Sending progress update:', currentSeasonLabel, epLabel, 'timestamp:', ts);
                        
                        postToHost({
                            type: 'UPDATE_WATCHING_PROGRESS',
                            season: currentSeasonLabel,
                            seasonNumber: seasonNum,
                            episode: epLabel,
                            episodeNumber: epNum,
                            timestamp: ts,
                            origin: 'USER_PROVIDER_SELECTION'
                        });
                        
                        postToHost({
                            type: 'EPISODE_CHANGED',
                            episode: epNum || 1,
                            episodeLabel: epLabel,
                            season: currentSeasonLabel,
                            seasonNumber: seasonNum,
                            origin: 'USER_PROVIDER_SELECTION'
                        });
                        
                        skipControls?.reset();
                    } catch (err) {
                        console.error('[MovieExtension] Failed to send progress update:', err);
                    }
                };

                const returnedInterface = {
                    updateItems: (newItems) => {
                        items = newItems;
                        activeItem = items.find(i => i.isActive) || items[0];
                        activeIndex = items.indexOf(activeItem);
                    },
                    setVideoActive: (label) => {
                        const idx = items.findIndex(i => i.label === label);
                        if (idx !== -1) {
                            items.forEach(i => i.isActive = false);
                            items[idx].isActive = true;
                            activeIndex = idx;
                            activeItem = items[idx];
                            if (typeof callbacks.triggerUpdate === 'function') {
                                callbacks.triggerUpdate();
                            }
                        }
                    },
                    getNavState: () => {
                        return {
                            hasPrev: activeIndex > 0,
                            hasNext: activeIndex < items.length - 1,
                            prevItem: activeIndex > 0 ? items[activeIndex - 1] : null,
                            nextItem: activeIndex < items.length - 1 ? items[activeIndex + 1] : null,
                            currentItem: activeItem
                        };
                    },
                    navigate: (direction) => {
                        if (broadcastState) return false;
                        if (canonicalPickerRequested && window.parent && window.parent !== window) {
                            postToHost({
                                type: 'PLAYER_EPISODE_NAVIGATE',
                                direction: direction < 0 ? 'previous' : 'next'
                            });
                            return true;
                        }
                        const newIndex = activeIndex + direction;
                        if (newIndex >= 0 && newIndex < items.length) {
                            const targetItem = items[newIndex];
                            markEpisodeAsWatched(targetItem.label);
                            items.forEach(i => i.isActive = false);
                            targetItem.isActive = true;
                            activeIndex = newIndex;
                            activeItem = targetItem;
                            sendProgressUpdate(targetItem.label);
                            if (onSelect) onSelect(targetItem);
                            return true;
                        }
                        return false;
                    },
                    toggle: () => {},
                    // Self-reference placeholder
                    triggerUpdate: null
                };
                return returnedInterface;
            };

            // Helper for triggerUpdate
            const callbacks = { triggerUpdate: null }; // Shared object to simulate container.triggerUpdate

            const seriesData = scanForSeriesData();

            // Top Controls Bar
            let topControls = controlsOverlay.querySelector('.top-controls-bar');
            if (!topControls) {
                topControls = document.createElement('div');
                topControls.style.position = 'absolute';
                topControls.style.top = '20px';
                topControls.style.left = '20px';
                topControls.style.display = 'flex';
                topControls.style.gap = '10px';
                topControls.style.zIndex = '2147483625';
                topControls.style.pointerEvents = 'auto'; // Enable clicks
                topControls.className = 'top-controls-bar';
                controlsOverlay.appendChild(topControls);
            }

            /* 
            // Bottom Controls Bar (Already exists in scope)
            let bottomControls = controlsOverlay.querySelector('.bottom-controls-bar');
            if (!bottomControls) { ... }
            */

            if (seriesData.hasSeries) {
                // Episode Selector
                if (seriesData.episodes.length > 0) {
                    episodeDropdown = createEpisodeNavigationState(seriesData.episodes, seriesData.seasons || [], pt('episode', 'Серия'), (selectedItem) => {

                         if (selectedItem.element) {
                             selectedItem.element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, view: window}));
                         }
                         // navigate() calls onSelect.
                         // If we use navigate(), we update UI.
                         // If user clicks item manually, onSelect is called.
                         
                         // We need to ensure updateNavButtons is called.
                         // We will rely on the monkey-patch we added later:
                         // if (episodeDropdown) { ... episodeDropdown.updateItems = ... }
                         
                         // Wait, if I click manually, onSelect runs.
                         // Does generic `navigate` run? No.
                         // So we need to call updateNavButtons.
                         
                         // Since updateNavButtons is not yet defined, we can defer it or call it via a property we set later.
                         if (episodeDropdown && typeof episodeDropdown.triggerUpdate === 'function') {
                             episodeDropdown.triggerUpdate();
                         }
                    });
                    
                    // Expose updateActive method to sync with video changes (Stub or mapped to existing if needed)
                    // episodeDropdown.updateActive = ... (REMOVED: handled via setVideoActive in interface)
                    
                    // DO NOT append episodeDropdown to topControls as it is an interface object now
                    // topControls.appendChild(episodeDropdown);
                    
                    // Listen for episode restoration from SeasonvarParser
                    listenerScope.listen(document, 'episodeRestored', (e) => {
                        const { label } = e.detail || {};
                        console.log('[MovieExtension] episodeRestored event received:', label);
                        if (label && episodeDropdown && typeof episodeDropdown.setVideoActive === 'function') {
                            episodeDropdown.setVideoActive(label);
                            // Also trigger nav button update
                            if (typeof episodeDropdown.triggerUpdate === 'function') {
                                episodeDropdown.triggerUpdate();
                            }
                        }
                    });
                }
            }

            // Time Display
            const timeDisplay = document.createElement('span');
            timeDisplay.className = 'player-timecode';
            // «1:02 / 45:12 · заставка»: the moment is the bright part.
            const timeNow = document.createElement('span');
            timeNow.className = 'player-timecode__now';
            timeNow.textContent = '0:00';
            const timeRest = document.createElement('span');
            timeRest.className = 'player-timecode__rest';
            timeRest.textContent = ' / 0:00';
            timeDisplay.append(timeNow, timeRest);
            // Hidden until the media reports a duration, so a loading source
            // does not look like an empty 0:00 video.
            timeDisplay.style.visibility = 'hidden';
            timeDisplay.style.zIndex = '2'; // Ensure visibility
            timeDisplay.style.position = 'relative';

            const formatTime = window.PlayerMediaControls.Timeline.formatTime;
            renderTimecode = (current, total) => {
                const chapter = total > 0 ? chapterStatus(current) : '';
                const now = formatTime(current);
                const rest = ` / ${formatTime(total)}${chapter ? ` · ${chapter}` : ''}`;
                if (timeNow.textContent !== now) timeNow.textContent = now;
                if (timeRest.textContent !== rest) timeRest.textContent = rest;
            };
            // --- Auto-Play Logic ---
            const checkAutoPlay = () => {
                const autoPlayFlag = localStorage.getItem('movieExtension_autoplay_next');
                if (autoPlayFlag === 'true') {
                    localStorage.removeItem('movieExtension_autoplay_next');
                    localStorage.removeItem('movieExtension_autoplay_start_time');
                    
                    playAdoptedVideo(video);
                }
            };
            // Check immediately on new player init
            checkAutoPlay();

            const updateTime = () => {
                const current = video.currentTime || 0;
                const total = window.PlayerMediaControls.Timeline.describe(video).duration;
                renderTimecode(current, total);
                if (total > 0) timeDisplay.style.visibility = 'visible';
            };

            // Video Events
            video.addEventListener('play', () => {
                updatePlayBtnIcon();
                updateVisibility();
            });
            video.addEventListener('pause', () => {
                updatePlayBtnIcon();
                updateVisibility();
            });
            video.addEventListener('timeupdate', updateTime);
            video.addEventListener('loadedmetadata', updateTime);

            // Track progress for movies (send timestamp to parent)
            let lastProgressUpdate = 0;
            let lastProgressSave = 0;
            const PROGRESS_UPDATE_INTERVAL = 30000; // 30 seconds
            // Between those the host only learns the time: a change of the source starts from it.
            const PROGRESS_LIVE_INTERVAL = 5000;

            // At the end of an episode Allplay plays the next one by itself. The host owns
            // the episode in canonical mode and never heard of it: its header kept the old
            // episode, and the new one's reports were set aside as another episode's, so
            // «Смотреть» went back to the finished one. A media that loads with another
            // episode than the host's, once the frame has been on the host's episode and
            // with no host request in flight, is the provider's own move, reported as one
            // made there. A frame still opening on its own episode is not.
            const noticeLoadedMenuEpisode = (labels) => {
                const seasonNumber = readNativeSelectionNumber(labels.season);
                const episodeNumber = readNativeSelectionNumber(labels.episode);
                if (!seasonNumber || !episodeNumber) return;
                if (broadcastState || !canonicalPickerRequested || !canonicalSelectionContext) return;
                const key = selectionKey({ seasonNumber, episodeNumber });
                const hostKey = selectionKey(canonicalSelectionContext);
                if (key === hostKey) {
                    canonicalSelectionConfirmed = true;
                    return;
                }
                if (nativeSelectionOperation) return;
                if (Date.now() - canonicalSelectionAppliedAt < 10000) {
                    // Just after the host's episode was applied the provider loaded another
                    // one by itself (Allplay drops to a season's first episode late). That is
                    // not the viewer's move: put the host's episode back, a bounded number of
                    // times, rather than play this one under the host's name.
                    if (canonicalSelectionReapplies >= 2 || typeof window.movieExtension_applySelection !== 'function') return;
                    canonicalSelectionReapplies += 1;
                    const target = { ...canonicalSelectionContext };
                    const generation = selectionOperationGeneration;
                    console.info('[ExFsBridgeTrace] provider left the applied episode; applying it again', { loaded: key, host: hostKey });
                    void Promise.resolve(window.movieExtension_applySelection(target.seasonNumber, target.episodeNumber,
                        target.providerId || null,
                        () => generation === selectionOperationGeneration
                            && selectionKey(canonicalSelectionContext) === selectionKey(target))).catch(() => false);
                    return;
                }
                if (!canonicalSelectionConfirmed || canonicalSelectionStabilizingUntil > Date.now()) return;
                lastNativeSelectionKey = key;
                canonicalSelectionContext = { ...canonicalSelectionContext, seasonNumber, episodeNumber };
                console.info('[ExFsBridgeTrace] provider moved to another episode', { seasonNumber, episodeNumber, from: hostKey });
                postToHost({
                    type: 'EPISODE_CHANGED',
                    seasonNumber,
                    episode: episodeNumber,
                    episodeNumber,
                    season: `${seasonNumber} сезон`,
                    origin: 'USER_PROVIDER_SELECTION',
                    providerId: canonicalSelectionContext.providerId || null,
                    selectionVersion: canonicalSelectionContext.selectionVersion ?? null,
                    providerState: 'NATIVE_DOM'
                });
            };

            const reportProgressToHost = (media) => {
                // Allplay names the episode only in its menus, and marks the next one there
                // while the old one still plays. Read when the media's metadata loads, as the
                // local position key is, the episode is the one playing, so a report from
                // that moment names the old episode and the host sets it aside instead of
                // giving the old episode's time to the new one.
                let loadedMenuEpisode = null;
                let loadedAddressEpisode = null;
                const rememberMenuEpisode = () => {
                    loadedAddressEpisode = readAddressEpisode();
                    loadedMenuEpisode = { season: allplayMenuLabel('seasonType1'), episode: allplayMenuLabel('episodeType1') };
                    // startProviderVideo tells the episode being left by this key.
                    media.mreLoadedMenuKey = readAllplayMenuKey();
                    noticeLoadedMenuEpisode(loadedMenuEpisode);
                    reportProviderEpisodeLayout();
                    openFirstFilmPart();
                    refreshEpisodeNavigation();
                    applyCanonicalPickerVisibility();
                };
                media.addEventListener('loadedmetadata', rememberMenuEpisode);
                if (media.readyState >= 1) rememberMenuEpisode();

                const episodeTiming = () => {
                    const described = Number(window.PlayerMediaControls?.Timeline?.describe?.(media)?.duration);
                    const duration = Number.isFinite(described) && described > 0 ? described : Number(media.duration);
                    return { duration, time: Number(media.currentTime) || 0 };
                };

                const sendProgress = ({ live = false } = {}) => {
                    const { duration } = episodeTiming();
                    // An advert in the same element: its time is not the film's place.
                    if (duration > 0 && duration < MIN_CONTENT_DURATION_S) return;
                    lastProgressUpdate = Date.now();
                    if (!live) lastProgressSave = lastProgressUpdate;
                    const timestamp = Math.floor(media.currentTime);
                    const info = getActiveSeriesInfo();

                    // Send progress to parent window
                    if (window.parent && media.currentTime > 0 && !isNaN(media.duration)) {
                        const progressData = {
                            type: 'UPDATE_WATCHING_PROGRESS',
                            timestamp: timestamp,
                            duration: Number.isFinite(duration) ? Math.floor(duration) : null,
                            season: info.season || loadedMenuEpisode?.season || loadedAddressEpisode?.seasonNumber || null,
                            episode: info.episode || loadedMenuEpisode?.episode || loadedAddressEpisode?.episodeNumber || null
                        };
                        if (live) progressData.live = true;

                        postToHost(progressData);
                    }
                };

                media.addEventListener('timeupdate', () => {
                    if (Date.now() - lastProgressUpdate < PROGRESS_LIVE_INTERVAL) return;
                    sendProgress({ live: Date.now() - lastProgressSave < PROGRESS_UPDATE_INTERVAL });
                });

                // The periodic report is 30 s apart, so a pause or a seek must report at
                // once: after «seek to 5:00 + pause» the host kept the time from before the
                // seek (Allplay 780 instead of 300), and «Продолжить» and the TV app got it.
                // The first seconds of a start are left to the periodic report: a pause
                // there must not replace a saved position the host is still restoring.
                let seekReportTimer = null;
                const reportNow = () => {
                    clearTimeout(seekReportTimer);
                    seekReportTimer = null;
                    if (media.currentTime > 5) sendProgress();
                };
                media.addEventListener('pause', reportNow);
                // Scrubbing fires several seeks; the place it settles on is reported.
                media.addEventListener('seeked', () => {
                    clearTimeout(seekReportTimer);
                    seekReportTimer = setTimeout(reportNow, 1000);
                });
                window.addEventListener('pagehide', reportNow);
                listenerScope.addDisposer(() => {
                    clearTimeout(seekReportTimer);
                    window.removeEventListener('pagehide', reportNow);
                });

                // The end of the host's episode, for its «Следующая серия через 10 сек»: a
                // real `ended` of the content video, or its position in the last
                // EPISODE_END_MARGIN_S of more than two minutes (Venom and Allplay do not
                // always fire `ended`). Only for the episode the frame's address names, or
                // in canonical mode for the one the host asked for and this frame confirmed
                // playing; never during a host request or a broadcast. Reported once per loaded
                // episode; a seek back undoes it.
                const EPISODE_END_MARGIN_S = 3;
                let episodeEndReported = false;
                const playingEpisodeKey = () => {
                    const seasonNumber = readNativeSelectionNumber(loadedMenuEpisode?.season);
                    const episodeNumber = readNativeSelectionNumber(loadedMenuEpisode?.episode);
                    if (seasonNumber && episodeNumber) return selectionKey({ seasonNumber, episodeNumber });
                    return selectionKey(readNativeProviderSelection());
                };
                const endingEpisode = () => {
                    if (loadedAddressEpisode) return loadedAddressEpisode;
                    if (!canonicalPickerRequested || !canonicalSelectionContext || nativeSelectionOperation
                        || (!canonicalSelectionConfirmed && !canonicalSelectionReady)) return null;
                    return playingEpisodeKey() === selectionKey(canonicalSelectionContext) ? canonicalSelectionContext : null;
                };
                const reportEpisodeEnd = (reason) => {
                    if (episodeEndReported || broadcastState || !isProviderFrame() || !isContentVideo(media)) return;
                    const episode = endingEpisode();
                    if (!episode) return;
                    const { duration, time } = episodeTiming();
                    if (!Number.isFinite(duration) || duration <= 0) return;
                    if (reason === 'ended'
                        ? duration < MIN_CONTENT_DURATION_S
                        : duration <= 120 || time < duration - EPISODE_END_MARGIN_S) return;
                    episodeEndReported = true;
                    postToHost({
                        type: 'PLAYER_EPISODE_ENDED',
                        reason,
                        seasonNumber: episode.seasonNumber,
                        episodeNumber: episode.episodeNumber,
                        providerId: episode.providerId || null,
                        currentTime: reason === 'ended' ? duration : time,
                        duration
                    });
                    skipControls?.yieldNext();
                };
                media.addEventListener('ended', () => reportEpisodeEnd('ended'));
                media.addEventListener('timeupdate', () => {
                    if (!media.seeking) reportEpisodeEnd('near-end');
                });
                media.addEventListener('seeked', () => {
                    if (!episodeEndReported) return;
                    const { duration, time } = episodeTiming();
                    if (!Number.isFinite(duration) || time >= duration - EPISODE_END_MARGIN_S - 2) return;
                    episodeEndReported = false;
                    postToHost({ type: 'PLAYER_EPISODE_RESUMED' });
                });
                // Another episode in the same element (Allplay swaps the stream) ends anew.
                media.addEventListener('loadedmetadata', () => { episodeEndReported = false; });
            };
            reportProgressToHost(video);

            // Left Controls Group
            const leftControls = document.createElement('div');
            leftControls.className = 'player-controls-group player-controls-group--left';
            leftControls.style.display = 'flex';
            leftControls.style.alignItems = 'center';
            leftControls.style.gap = '10px'; // Slightly reduced gap for tighter controls
            leftControls.appendChild(playPauseBtn);

            // --- Navigation Buttons (Prev/Next) ---
            let updateNavButtons = () => {}; // Default no-op
            
            // Provision the arrows even when the first provider DOM scan is
            // empty. Ex-FS/KinoGo can enable canonical picker mode after this
            // player has initialized, so waiting for seriesData.hasSeries
            // would permanently lose the bottom navigation controls.
            {
                const prevEpisodeBtn = document.createElement('button');
                const nextEpisodeBtn = document.createElement('button');
                
                // Common styles
                // Visuals live in the injected cleaner stylesheet; only
                // display stays inline because picker visibility owns it.
                [prevEpisodeBtn, nextEpisodeBtn].forEach(btn => {
                    btn.type = 'button';
                    btn.classList.add('provider-native-episode-nav');
                    btn.style.display = 'flex';
                });
                prevEpisodeBtn.dataset.playerEpisodeAction = 'previous';
                prevEpisodeBtn.setAttribute('aria-label', pt('previous_episode', 'Предыдущая серия'));
                nextEpisodeBtn.dataset.playerEpisodeAction = 'next';
                nextEpisodeBtn.setAttribute('aria-label', pt('next_episode', 'Следующая серия'));
                [prevEpisodeBtn, nextEpisodeBtn].forEach(btn => {
                    btn.dataset.canonicalPickerOnly = seriesData.hasSeries ? 'false' : 'true';
                    if (!seriesData.hasSeries) setEpisodeArrowVisible(btn, false);
                });
    
                // Icons
                prevEpisodeBtn.innerHTML = PLAYER_ICONS.prev;
                nextEpisodeBtn.innerHTML = PLAYER_ICONS.nextEpisode;
    
                // Tooltips
                const createTooltip = (text) => {
                    const el = document.createElement('div');
                    el.className = 'provider-native-episode-nav__tooltip';
                    el.setAttribute('aria-hidden', 'true');
                    el.textContent = text;
                    return el;
                };
    
                const prevTooltip = createTooltip('');
                const nextTooltip = createTooltip('');
                prevEpisodeBtn.appendChild(prevTooltip);
                nextEpisodeBtn.appendChild(nextTooltip);
    
    
                // Logic to update buttons
                updateNavButtons = () => {
                    // The host knows the episode list and its ends; the arrows mirror
                    // its header arrows, so «back» on the first episode is disabled.
                    const filmParts = readFilmParts();
                    // The host's header («Кинозал») has its own previous/next arrows beside the
                    // title; the row then keeps only «next». Film parts have no header arrows.
                    prevEpisodeBtn.dataset.inTitle = String(Boolean(hostEpisodeNavigation?.enabled) && !filmParts);
                    if (filmParts) {
                        setEpisodeArrowVisible(prevEpisodeBtn, true);
                        setEpisodeArrowVisible(nextEpisodeBtn, true);
                        prevEpisodeBtn.disabled = filmParts.current <= 1;
                        nextEpisodeBtn.disabled = filmParts.current >= filmParts.count;
                        prevTooltip.textContent = prevEpisodeBtn.disabled ? '' : pt('part', `Часть ${filmParts.current - 1}`, { number: filmParts.current - 1 });
                        nextTooltip.textContent = nextEpisodeBtn.disabled ? '' : pt('part', `Часть ${filmParts.current + 1}`, { number: filmParts.current + 1 });
                        return;
                    }
                    if (hostEpisodeNavigation) {
                        const { enabled, hasPrevious, hasNext } = hostEpisodeNavigation;
                        if (!broadcastState) {
                            setEpisodeArrowVisible(prevEpisodeBtn, enabled);
                            setEpisodeArrowVisible(nextEpisodeBtn, enabled);
                        }
                        prevEpisodeBtn.disabled = !hasPrevious;
                        nextEpisodeBtn.disabled = !hasNext;
                        prevTooltip.textContent = hasPrevious ? pt('previous_episode', 'Предыдущая серия') : '';
                        nextTooltip.textContent = hasNext ? pt('next_episode', 'Следующая серия') : '';
                        return;
                    }
                    if (canonicalPickerRequested || isHostEpisodeNavigation()) {
                        if (!broadcastState) {
                            setEpisodeArrowVisible(prevEpisodeBtn, true);
                            setEpisodeArrowVisible(nextEpisodeBtn, true);
                        }
                        // In canonical mode the host owns the episode list and
                        // boundary checks. Never disable these request controls
                        // from a stale provider-local dropdown snapshot.
                        [prevEpisodeBtn, nextEpisodeBtn].forEach(button => {
                            button.disabled = false;
                        });
                        prevTooltip.textContent = pt('previous_episode', 'Предыдущая серия');
                        nextTooltip.textContent = pt('next_episode', 'Следующая серия');
                        return;
                    }
                    // Standalone provider mode can use its own episode list.
                    if (episodeDropdown && typeof episodeDropdown.getNavState === 'function') {
                        const state = episodeDropdown.getNavState();
                        
                        // Prev Button State
                        if (state.hasPrev) {
                            prevEpisodeBtn.disabled = false;
                            prevTooltip.textContent = pt('back', `Назад: ${state.prevItem.label}`, { title: state.prevItem.label });
                        } else {
                            prevEpisodeBtn.disabled = true;
                            prevTooltip.textContent = '';
                        }
    
                        // Next Button State
                        if (state.hasNext) {
                            nextEpisodeBtn.disabled = false;
                            nextTooltip.textContent = pt('forward', `Вперёд: ${state.nextItem.label}`, { title: state.nextItem.label });
                        } else {
                            nextEpisodeBtn.disabled = true;
                            nextTooltip.textContent = '';
                        }
                    }
                };
    
                // Actions
                prevEpisodeBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (broadcastState) return;
                    const filmParts = readFilmParts();
                    if (filmParts) {
                        moveFilmPart(filmParts.current - 1);
                        return;
                    }
                    if (usesHostEpisodeNavigation()) {
                        postToHost({
                            type: 'PLAYER_EPISODE_NAVIGATE',
                            direction: 'previous'
                        });
                        return;
                    }
                    if (permanentVideo) permanentVideo.focus(); // Fix focus
                    if (episodeDropdown && typeof episodeDropdown.navigate === 'function') {
                        episodeDropdown.navigate(-1);
                        updateNavButtons();
                    }
                };
                nextEpisodeBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (broadcastState) return;
                    const filmParts = readFilmParts();
                    if (filmParts) {
                        moveFilmPart(filmParts.current + 1);
                        return;
                    }
                    if (usesHostEpisodeNavigation()) {
                        postToHost({
                            type: 'PLAYER_EPISODE_NAVIGATE',
                            direction: 'next'
                        });
                        return;
                    }
                    if (permanentVideo) permanentVideo.focus(); // Fix focus
                     if (episodeDropdown && typeof episodeDropdown.navigate === 'function') {
                        episodeDropdown.navigate(1);
                        updateNavButtons();
                    }
                };
    
                leftControls.appendChild(prevEpisodeBtn);
                leftControls.appendChild(nextEpisodeBtn);
                refreshEpisodeNavigation = updateNavButtons;
                nextEpisodeControl = () => (nextEpisodeBtn.isConnected && getComputedStyle(nextEpisodeBtn).display !== 'none' ? {
                    available: !nextEpisodeBtn.disabled && !broadcastState,
                    open: () => nextEpisodeBtn.click()
                } : null);
                applyCanonicalPickerVisibility();
                updateNavButtons();
                // A frame that loads after the host last spoke asks for its word;
                // postToHost drops it where no extension page embeds this player.
                postToHost({ type: 'PLAYER_EPISODE_NAVIGATION_REQUEST' });

                // Initial check
                setTimeout(updateNavButtons, 500); // Wait for episodeDropdown to potentially init
            } // End if (seriesData.hasSeries)

            if (episodeDropdown) {
                // Patch the navigate/update methods or add a listener
                const originalUpdate = episodeDropdown.updateItems;
                episodeDropdown.updateItems = (newItems) => {
                    if (originalUpdate) originalUpdate(newItems);
                    updateNavButtons();
                };
                
                // Allow callback to trigger update
                episodeDropdown.triggerUpdate = updateNavButtons;
                callbacks.triggerUpdate = updateNavButtons;
                
                // Let's also attach this function to the container so we can call it from outside if needed
                leftControls.updateNavButtons = updateNavButtons;
            }

            // --- KINOGO NATIVE SEASON/EPISODE BRIDGE ---
            const applyKinogoProviderSelection = async (
                targetSeason,
                targetEpisode,
                isCurrentOperation = () => true
            ) => {
                const seasonNumber = Number(targetSeason);
                const episodeNumber = Number(targetEpisode);
                if (!Number.isInteger(seasonNumber) || seasonNumber < 1
                    || !Number.isInteger(episodeNumber) || episodeNumber < 1) {
                    console.warn('[KinoGoBridgeTrace] invalid selection', {
                        targetSeason,
                        targetEpisode,
                        seasonNumber,
                        episodeNumber
                    });
                    return false;
                }
                const itemSelector = (number) =>
                    `.select__drop-item[data-id="${Number(number)}"]`;
                const getSelect = type => document.querySelector(`[data-select="${type}"]`);
                const getItem = (root, number) => root?.querySelector?.(itemSelector(number)) || null;
                const getActiveId = root => root?.querySelector?.('.select__drop-item.active')?.getAttribute('data-id') || null;
                const describeItems = root => Array.from(root?.querySelectorAll?.('.select__drop-item') || [])
                    .map(item => ({
                        id: item.getAttribute('data-id'),
                        label: String(item.textContent || '').trim(),
                        active: item.classList.contains('active')
                    }));

                const waitFor = async (predicate, attempts = 20, delayMs = 150) => {
                    for (let attempt = 0; attempt < attempts; attempt += 1) {
                        if (!isCurrentOperation()) return null;
                        const value = predicate();
                        if (value) return value;
                        await new Promise(resolve => setTimeout(resolve, delayMs));
                    }
                    return null;
                };

                const seasonSelect = getSelect('seasonType1');
                const episodeSelect = getSelect('episodeType1');
                console.info('[KinoGoBridgeTrace] selection scan', {
                    seasonNumber,
                    episodeNumber,
                    hasSeasonSelect: Boolean(seasonSelect),
                    hasEpisodeSelect: Boolean(episodeSelect),
                    currentSeason: getActiveId(seasonSelect),
                    currentEpisode: getActiveId(episodeSelect),
                    seasonItems: describeItems(seasonSelect),
                    episodeItems: describeItems(episodeSelect)
                });
                if (!seasonSelect || !episodeSelect) return false;

                let seasonItem = getItem(seasonSelect, seasonNumber);
                if (!seasonItem) {
                    console.warn('[KinoGoBridgeTrace] season item not found', {
                        seasonNumber,
                        available: describeItems(seasonSelect)
                    });
                    return false;
                }

                const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
                const episodeMenuSignature = () => describeItems(getSelect('episodeType1'))
                    .map(item => `${item.id}${item.active ? '*' : ''}`).join(',');
                const holdsTarget = () => Number(getActiveId(getSelect('seasonType1'))) === seasonNumber
                    && Number(getActiveId(getSelect('episodeType1'))) === episodeNumber;
                // The menu has to keep the episode for a while: Allplay marks the first
                // episode of a new season some time after the season itself, and that undoes
                // an episode pressed before it.
                const holdsTargetFor = async durationMs => {
                    const until = Date.now() + durationMs;
                    while (Date.now() < until) {
                        if (!isCurrentOperation() || !holdsTarget()) return false;
                        await sleep(100);
                    }
                    return isCurrentOperation() && holdsTarget();
                };

                const seasonChanged = Number(getActiveId(seasonSelect)) !== seasonNumber;
                // Pressing the episode already open would only restart its stream.
                if (!seasonChanged && Number(getActiveId(episodeSelect)) === episodeNumber) {
                    console.info('[KinoGoBridgeTrace] provider already on the selection', { seasonNumber, episodeNumber });
                    return true;
                }
                if (seasonChanged) {
                    if (!isCurrentOperation()) return false;
                    const menuBefore = episodeMenuSignature();
                    const menuNodeBefore = getSelect('episodeType1');
                    seasonItem.click();
                    console.info('[KinoGoBridgeTrace] season item clicked', {
                        seasonNumber,
                        label: String(seasonItem.textContent || '').trim()
                    });

                    const seasonApplied = await waitFor(
                        () => Number(getActiveId(getSelect('seasonType1'))) === seasonNumber,
                        20,
                        100
                    );
                    if (!seasonApplied) {
                        console.warn('[KinoGoBridgeTrace] season selection not confirmed', {
                            seasonNumber,
                            activeSeason: getActiveId(getSelect('seasonType1')),
                            seasonItems: describeItems(getSelect('seasonType1'))
                        });
                        return false;
                    }
                    // The old season's menu still lists an episode with the same number: an
                    // episode pressed there is the old season's, and the rebuilt menu drops
                    // back to the first episode. Wait for the new menu, then for it to settle.
                    await waitFor(() => getSelect('episodeType1') !== menuNodeBefore
                        || episodeMenuSignature() !== menuBefore, 20, 100);
                    let lastSignature = episodeMenuSignature();
                    let stableSince = Date.now();
                    const settleUntil = Date.now() + 3000;
                    while (Date.now() < settleUntil && Date.now() - stableSince < 400) {
                        if (!isCurrentOperation()) return false;
                        await sleep(100);
                        const signature = episodeMenuSignature();
                        if (signature !== lastSignature) {
                            lastSignature = signature;
                            stableSince = Date.now();
                        }
                    }
                }

                // KinoGo rebuilds the episode menu after a season click. Poll
                // for the exact data-id instead of reusing the old episode list.
                for (let attempt = 1; attempt <= 3; attempt += 1) {
                    const episodeItem = await waitFor(() => {
                        const currentEpisodeSelect = getSelect('episodeType1');
                        return getItem(currentEpisodeSelect, episodeNumber);
                    }, 24, 150);
                    if (!episodeItem) {
                        console.warn('[KinoGoBridgeTrace] episode item not found after season update', {
                            seasonNumber,
                            episodeNumber,
                            episodeItems: describeItems(document.querySelector('[data-select="episodeType1"]'))
                        });
                        return false;
                    }
                    if (!isCurrentOperation()) return false;
                    if (Number(getActiveId(getSelect('episodeType1'))) !== episodeNumber) {
                        episodeItem.click();
                        console.info('[KinoGoBridgeTrace] episode item clicked', {
                            seasonNumber,
                            episodeNumber,
                            label: String(episodeItem.textContent || '').trim(),
                            seasonChanged,
                            attempt
                        });
                    }

                    const episodeApplied = await waitFor(holdsTarget, 20, 100);
                    const held = Boolean(episodeApplied) && await holdsTargetFor(seasonChanged ? 1500 : 600);
                    console.info('[KinoGoBridgeTrace] selection confirmation', {
                        seasonNumber,
                        episodeNumber,
                        activeSeason: getActiveId(getSelect('seasonType1')),
                        activeEpisode: getActiveId(getSelect('episodeType1')),
                        confirmed: held,
                        attempt
                    });
                    if (held) return true;
                    if (!isCurrentOperation()) return false;
                }
                return false;
            };

            // --- RESTORE PROGRESS IMPLEMENTATION ---
            const applyNativeProviderSelection = async (
                targetSeason,
                targetEpisode,
                isCurrentOperation = () => true
            ) => {
                const listContainer = document.querySelector('div[class*="controls_"] div[class*="list_"]')
                    || document.querySelector('div[class*="list_"]');
                const getDropdowns = () => Array.from(
                    listContainer?.querySelectorAll?.('div[class*="dropdown_"]') || []
                );
                const getItems = dropdown => Array.from(
                    dropdown?.querySelectorAll?.('div[class*="item_"]') || []
                );
                const isActiveItem = item => Boolean(
                    item?.classList?.contains('active')
                    || String(item?.className || '').includes('active_')
                    || item?.getAttribute?.('aria-selected') === 'true'
                );
                const numberFromLabel = value => {
                    const match = String(value || '').match(/\d+/);
                    return match ? Number(match[0]) : null;
                };
                const clickExactItem = (dropdown, number, suffix) => {
                    if (!isCurrentOperation()) return null;
                    const items = getItems(dropdown);
                    const item = items.find(candidate =>
                        numberFromLabel(candidate.textContent) === Number(number)
                        && String(candidate.textContent || '').toLowerCase().includes(suffix)
                    );
                    console.info('[ExFsBridgeTrace] cleaner dropdown lookup', {
                        targetNumber: Number(number),
                        suffix,
                        itemCount: items.length,
                        itemLabels: items.map(candidate => String(candidate.textContent || '').trim()).slice(0, 20),
                        matchedLabel: item ? String(item.textContent || '').trim() : null
                    });
                    if (!item) return null;
                    item.click();
                    console.info('[ExFsBridgeTrace] cleaner provider item clicked', {
                        targetNumber: Number(number),
                        suffix,
                        label: String(item.textContent || '').trim()
                    });
                    return item;
                };
                const waitFor = async (predicate, attempts = 24, delayMs = 150) => {
                    for (let attempt = 0; attempt < attempts; attempt += 1) {
                        if (!isCurrentOperation()) return false;
                        const value = predicate();
                        if (value) return value;
                        await new Promise(resolve => setTimeout(resolve, delayMs));
                    }
                    return false;
                };

                const dropdowns = getDropdowns();
                console.info('[ExFsBridgeTrace] cleaner provider DOM scan', {
                    targetSeason: Number(targetSeason),
                    targetEpisode: Number(targetEpisode),
                    hasListContainer: Boolean(listContainer),
                    controlsCount: document.querySelectorAll('div[class*="controls_"]').length,
                    listCount: document.querySelectorAll('div[class*="list_"]').length,
                    dropdownCount: dropdowns.length,
                    dropdownLabels: dropdowns.map(dropdown => String(dropdown.textContent || '').trim()).slice(0, 5)
                });
                if (!listContainer) return false;
                const seasonDropdown = dropdowns[0];
                const episodeDropdownElement = dropdowns[1];
                if (!seasonDropdown || !episodeDropdownElement) return false;

                const activeSeason = getItems(seasonDropdown).find(isActiveItem);
                const seasonAlreadySelected = Number(activeSeason
                    && numberFromLabel(activeSeason.textContent)) === Number(targetSeason);
                const seasonChanged = seasonAlreadySelected
                    ? activeSeason
                    : clickExactItem(seasonDropdown, targetSeason, 'сезон');
                if (!seasonChanged) return false;
                if (!seasonAlreadySelected) {
                    const seasonApplied = await waitFor(() => {
                        const currentSeasonDropdown = getDropdowns()[0] || seasonDropdown;
                        const currentActiveSeason = getItems(currentSeasonDropdown).find(isActiveItem);
                        return Number(currentActiveSeason
                            && numberFromLabel(currentActiveSeason.textContent)) === Number(targetSeason)
                            ? currentActiveSeason
                            : false;
                    }, 12, 100);
                    if (!seasonApplied) {
                        console.warn('[KinoGoBridgeTrace] class bridge season confirmation failed', {
                            targetSeason: Number(targetSeason)
                        });
                        return false;
                    }
                }
                const selectEpisode = () => clickExactItem(
                    getDropdowns()[1] || episodeDropdownElement,
                    targetEpisode,
                    'серия'
                );

                const currentEpisodeDropdown = () => getDropdowns()[1] || episodeDropdownElement;
                const activeEpisode = getItems(currentEpisodeDropdown()).find(isActiveItem);
                const episodeAlreadySelected = Number(activeEpisode
                    && numberFromLabel(activeEpisode.textContent)) === Number(targetEpisode);
                // React/Vue providers rebuild the episode menu after a season
                // click; resolve the new menu before selecting the episode.
                const episodeClicked = episodeAlreadySelected
                    ? activeEpisode
                    : await waitFor(selectEpisode);
                if (!episodeClicked) return false;
                const episodeApplied = await waitFor(() => {
                    const activeItem = getItems(currentEpisodeDropdown()).find(isActiveItem);
                    return activeItem
                        && numberFromLabel(activeItem.textContent) === Number(targetEpisode)
                        ? activeItem
                        : false;
                }, 12, 100);
                console.info('[KinoGoBridgeTrace] class bridge episode confirmation', {
                    targetSeason: Number(targetSeason),
                    targetEpisode: Number(targetEpisode),
                    clicked: Boolean(episodeClicked),
                    confirmed: Boolean(episodeApplied),
                    seasonConfirmed: seasonAlreadySelected || Boolean(
                        getItems(getDropdowns()[0] || seasonDropdown).find(item =>
                            isActiveItem(item)
                            && numberFromLabel(item.textContent) === Number(targetSeason)
                        )
                    )
                });
                return Boolean(episodeApplied && (
                    seasonAlreadySelected
                    || getItems(getDropdowns()[0] || seasonDropdown).some(item =>
                        isActiveItem(item)
                        && numberFromLabel(item.textContent) === Number(targetSeason)
                    )
                ));
            };

            window.movieExtension_applySelection = async (
                targetSeason,
                targetEpisode,
                providerId = null,
                isCurrentOperation = () => true
            ) => {
                if (!isCurrentOperation()) return false;
                const hasKinogoDataSelect = Boolean(
                    document.querySelector('[data-select="seasonType1"]')
                        && document.querySelector('[data-select="episodeType1"]')
                );
                console.info('[KinoGoBridgeTrace] applySelection dispatch', {
                    providerId,
                    targetSeason: Number(targetSeason),
                    targetEpisode: Number(targetEpisode),
                    hasKinogoDataSelect,
                    hasClassBasedDropdowns: Boolean(
                        document.querySelector('div[class*="controls_"] div[class*="dropdown_"]')
                    )
                });

                if (hasKinogoDataSelect) {
                    const kinogoApplied = await applyKinogoProviderSelection(
                        targetSeason,
                        targetEpisode,
                        isCurrentOperation
                    );
                    if (kinogoApplied) return true;
                    console.warn('[KinoGoBridgeTrace] data-select bridge did not apply; trying class bridge', {
                        targetSeason: Number(targetSeason),
                        targetEpisode: Number(targetEpisode)
                    });
                }

                // Stravers mirrors use a separate React/Vue DOM contract even
                // though the parent provider is still KinoGo. Do not let the
                // provider id force the wrong bridge; try the actual DOM.
                console.info('[KinoGoBridgeTrace] trying class-based provider bridge', {
                    targetSeason: Number(targetSeason),
                    targetEpisode: Number(targetEpisode),
                    providerId
                });
                const dispatched = await applyNativeProviderSelection(
                    targetSeason,
                    targetEpisode,
                    isCurrentOperation
                );
                if (dispatched) {
                    console.log('[MovieExtension] Native provider selection clicked:', {
                        season: targetSeason,
                        episode: targetEpisode
                    });
                    return true;
                }
                return false;
            };

            window.movieExtension_restoreProgress = (targetSeason, targetEpisode) => {
                 console.log('[MovieExtension] Executing restore logic:', targetSeason, targetEpisode);
                 if (!targetSeason && !targetEpisode) return;

                 // 1. Switch Season if needed
                 if (targetSeason && seriesData.seasons && seriesData.seasons.length > 0) {
                     // Check current season (native check or our UI check)
                     // We need to trigger the CLICK on the season tab.
                     // We can find the tab by text content.
                     const allDivs = document.querySelectorAll('div');
                     let seasonTab = null;
                     for (let div of allDivs) {
                         if (div.textContent.trim() === targetSeason) {
                             // Check if it looks like a season tab (background style)
                             if (div.style.background.includes('255, 255, 255, 0.1') || div.style.background === 'rgb(77, 166, 255)' || div.style.background === '#4da6ff') {
                                 seasonTab = div;
                                 break;
                             }
                         }
                     }
                     
                     if (seasonTab) {
                          console.log('[MovieExtension] Clicking season tab:', seasonTab);
                          seasonTab.click();
                     } else {
                          console.warn('[MovieExtension] Season tab not found:', targetSeason);
                     }
                 }
                 
                 // 2. Select Episode
                 setTimeout(() => {
                     if (targetEpisode && episodeDropdown) {
                         // Use interface method
                         if (typeof episodeDropdown.setVideoActive === 'function') {
                             console.log('[MovieExtension] Setting active video:', targetEpisode);
                             episodeDropdown.setVideoActive(targetEpisode);
                             
                             // Also ensure we "click" it to trigger side-effects (video load)?
                             // setVideoActive updates UI. Does it load video?
                             // No, setVideoActive only updates UI state.
                             // toggleModal/navigate logic handled clicks.
                             
                             // We need to find the item and execute the click handler to actually load the video.
                             // But we don't have direct access to the `item` objects array to trigger their onclick easily 
                             // unless we expose it.
                             
                             // Alternative: Trigger a matching provider-native episode card in DOM.
                             const allDivs = document.querySelectorAll('div');
                             let episodeCard = null;
                             for (let div of allDivs) {
                                  // Episode cards have minWidth 60px/100px and text content
                                  if (div.textContent.trim() === targetEpisode) {
                                      // Check style props unique to cards
                                      if (div.style.minWidth === '60px' || div.style.minWidth === '100px') {
                                          episodeCard = div;
                                          break;
                                      }
                                  }
                             }
                             
                             if (episodeCard) {
                                 console.log('[MovieExtension] Clicking episode card:', episodeCard);
                                 episodeCard.click();
                             } else {
                                 console.warn('[MovieExtension] Episode card not found:', targetEpisode);
                             }
                         }
                     }
                 }, 800); // Wait for season switch to populate episodes
            };
            // ---------------------------------------

            leftControls.appendChild(timeDisplay);

            // Right Controls Group
            const rightControls = document.createElement('div');
            rightControls.className = 'player-controls-group player-controls-group--right';
            rightControls.style.display = 'flex';
            rightControls.style.alignItems = 'center';
            rightControls.style.gap = '15px';
            rightControls.style.marginLeft = 'auto'; // Push to right

            // Volume Control
            const volumeContainer = document.createElement('div');
            volumeContainer.className = 'player-volume-control mre-volume-control';

            const volumeBtn = document.createElement('button');
            volumeBtn.className = 'player-control-button mre-volume-button';

            const volHighIcon = PLAYER_ICONS.volumeHigh;
            const volLowIcon = PLAYER_ICONS.volumeLow;
            const volMuteIcon = PLAYER_ICONS.volumeMute;

            const updateVolumeIcon = () => {
                const currentVid = permanentVideo || video;
                if (!currentVid) return; // Safety
                
                if (currentVid.muted || currentVid.volume === 0) {
                    volumeBtn.innerHTML = volMuteIcon;
                } else if (currentVid.volume < 0.5) {
                    volumeBtn.innerHTML = volLowIcon;
                } else {
                     volumeBtn.innerHTML = volHighIcon;
                }
            };
            updateVolumeIcon();
            volumeContainer.appendChild(volumeBtn);

            // «Тишина»: a click mutes and gives the sound back; hovering opens a level slider
            // beside the button with its percentage; the wheel and ↑/↓ move it by 5%.
            const sliderContainer = document.createElement('div');
            sliderContainer.className = 'player-volume-slider';

            const volTrack = document.createElement('div');
            volTrack.className = 'player-volume-track mre-volume-track';
            volTrack.setAttribute('role', 'slider');
            volTrack.setAttribute('aria-label', pt('volume', 'Громкость'));
            volTrack.setAttribute('aria-valuemin', '0');
            volTrack.setAttribute('aria-valuemax', '100');
            volTrack.tabIndex = 0;

            const volFill = document.createElement('div');
            volFill.className = 'mre-volume-fill';
            volFill.style.width = (video.volume * 100) + '%';

            const volKnob = document.createElement('div');
            volKnob.className = 'mre-volume-knob';

            volFill.appendChild(volKnob);
            volTrack.appendChild(volFill);
            sliderContainer.appendChild(volTrack);
            const volValue = document.createElement('span');
            volValue.className = 'player-volume-value';
            volValue.setAttribute('aria-hidden', 'true');
            sliderContainer.appendChild(volValue);
            volumeContainer.appendChild(sliderContainer);

            // Volume Interactions
            const volumeController = new window.PlayerMediaControls.PlayerVolumeController({
                getVideo: () => permanentVideo,
                storage: localStorage,
                onChange: () => updateVolumeUI(),
                onChoice: tellHostLevels,
                // A live broadcast keeps its own muted start (BROADCAST_MUTED).
                canRestoreSound: () => !broadcastState
            });
            // A broadcast and a watch room play at the speed of their clock.
            const rateController = new window.PlayerMediaControls.PlayerRateController({
                getVideo: () => permanentVideo || video,
                onChoice: rate => tellHostLevels({ rate }),
                isLocked: () => Boolean(broadcastState || hostLevels?.rateLocked)
            });
            applyHostLevels = () => {
                if (!hostLevels) return;
                volumeController.follow(hostLevels);
                rateController.follow(hostLevels.rate);
            };
            listenerScope.addDisposer(() => {
                applyHostLevels = () => {};
                volumeController.destroy();
                rateController.destroy();
            });
            const setVolumeSafe = (vol, isMuted) => volumeController.set(vol, isMuted);

            const updateVolumeUI = () => {
                if (!permanentVideo) return;
                const percent = permanentVideo.muted ? 0 : permanentVideo.volume;
                const rounded = Math.round(percent * 100);
                volFill.style.width = rounded + '%';
                volValue.textContent = rounded + '%';
                volTrack.setAttribute('aria-valuenow', String(rounded));
                volTrack.setAttribute('aria-valuetext', rounded + '%');
                updateVolumeIcon();
            };
            
            // Helper to attach listeners to ANY video element
            const setupVideoListeners = (videoEl) => {
                if (!videoEl || videoEl.dataset.ghost === 'true' || videoEl.classList.contains('ghost-video')) return;
                if (videoEl.__meListenerScope === listenerScope) return;
                videoEl.__meListenerScope = listenerScope;
                const isActiveVideo = () => !permanentVideo || videoEl === permanentVideo;

                const updateTime = () => {
                    if (!isActiveVideo()) return;
                    const current = videoEl.currentTime || 0;
                    // A torrent being prepared shows the whole film's length from the start.
                    const total = window.PlayerMediaControls.Timeline.describe(videoEl).duration;
                    renderTimecode(current, total);
                    timeDisplay.style.visibility = total > 0 ? 'visible' : 'hidden';

                    // Update Progress Bar
                    if (progressFilled && total > 0) {
                        const percent = (current / total) * 100;
                        progressFilled.style.width = `${percent}%`;
                    }

                    // Opening / credits skip offer for this moment.
                    checkSkipButtonVisibility(current);
                };

                listenerScope.listen(videoEl, 'play', () => {
                    if (!isActiveVideo()) return;
                    updatePlayBtnIcon();
                    updateVisibility();
                    hideLoader();
                });

                listenerScope.listen(videoEl, 'ended', () => {
                    if (!isActiveVideo() || broadcastState) return;
                    hideLoader();
                });

                listenerScope.listen(videoEl, 'pause', () => {
                    if (!isActiveVideo()) return;
                    updatePlayBtnIcon();
                    updateVisibility();
                    hideLoader();
                });

                // A new source (Allplay attaches the episode's stream to the element it
                // started with a placeholder) pauses the media without a pause event, and
                // the buttons went on showing «pause» over a stopped video.
                ['emptied', 'loadstart'].forEach(kind => listenerScope.listen(videoEl, kind, () => {
                    if (!isActiveVideo()) return;
                    updatePlayBtnIcon();
                    updateVisibility();
                }));

                listenerScope.listen(videoEl, 'timeupdate', updateTime);
                listenerScope.listen(videoEl, 'loadedmetadata', () => {
                    if (!isActiveVideo()) return;
                    updateTime();
                    requestSkipSegments(videoEl);
                });
                listenerScope.listen(videoEl, 'durationchange', () => {
                    if (!isActiveVideo()) return;
                    requestSkipSegments(videoEl);
                });
                // The torrent panel reports the film's length and download progress.
                listenerScope.listen(videoEl, 'extension-timeline-change', () => {
                    if (!isActiveVideo()) return;
                    updateTime();
                    updateBuffer();
                });

                // Loader Events
                listenerScope.listen(videoEl, 'waiting', () => {
                    if (!isActiveVideo()) return;
                    showLoader(videoEl);
                });
                listenerScope.listen(videoEl, 'seeking', () => {
                    if (!isActiveVideo()) return;
                    showLoader(videoEl);
                });
                listenerScope.listen(videoEl, 'seeked', () => {
                    if (!isActiveVideo()) return;
                    hideLoader();
                    skipControls?.seeked(videoEl.currentTime);
                });
                listenerScope.listen(videoEl, 'playing', () => {
                    if (!isActiveVideo()) return;
                    hideLoader();
                });
                listenerScope.listen(videoEl, 'canplay', () => {
                    if (!isActiveVideo()) return;
                    hideLoader();
                });
                listenerScope.listen(videoEl, 'canplaythrough', () => {
                    if (!isActiveVideo()) return;
                    hideLoader();
                });
                listenerScope.listen(videoEl, 'error', (e) => {
                    if (!isActiveVideo()) return;
                    console.error('[MovieExtension] Video Event: error', e);
                    hideLoader();

                    const src = videoEl.src || videoEl.currentSrc || '';
                    if (src && !isValidMediaSrc(src)) {
                        console.warn('[MovieExtension] Error on video with non-media src — likely bad swap occurred. src:', src);
                    }
                });

                // Volume Enforcement
                listenerScope.listen(videoEl, 'volumechange', (e) => {
                    if (!isActiveVideo()) return;
                    volumeController.enforce(videoEl, e);
                }, true);
                // Loading a stream drops the volumechange of a mute made just before it (VidLink).
                ['loadedmetadata', 'playing'].forEach(kind => listenerScope.listen(videoEl, kind, () => {
                    if (isActiveVideo()) volumeController.enforce(videoEl);
                }));
                listenerScope.listen(videoEl, 'ratechange', () => {
                    if (isActiveVideo()) rateController.enforce(videoEl);
                });
            };

            // INITIAL SETUP
            
            // 1. The viewer's volume and speed
            volumeController.restore();
            applyHostLevels();
            
            // A source that is still fetching shows the loader instead of an
            // idle play button. Idle sources (preload=none, blocked autoplay)
            // keep the play button so the user can start them.
            let pendingMediaTimeoutId = null;
            const syncPendingMediaState = (videoEl) => {
                clearTimeout(pendingMediaTimeoutId);
                if (!videoEl) return;
                const duration = Number(videoEl.duration);
                const hasMetadata = videoEl.readyState >= 1 && Number.isFinite(duration) && duration > 0;
                timeDisplay.style.visibility = hasMetadata ? 'visible' : 'hidden';
                const isFetching = !hasMetadata
                    && !videoEl.error
                    && (videoEl.networkState === 2 || (Boolean(videoEl.currentSrc) && !videoEl.paused));
                if (!isFetching) return;
                showLoader();
                pendingMediaTimeoutId = setTimeout(() => {
                    if (videoEl.readyState < 1) hideLoader();
                }, 20000);
            };

            // 2. Attach listeners to initial video
            setupVideoListeners(permanentVideo);
            syncPendingMediaState(permanentVideo);
            
            // Expose for swap logic
            window._movieExtension_setupListeners = (videoEl) => {
                setupVideoListeners(videoEl);
                volumeController.adopt(videoEl);
                rateController.adopt(videoEl);
                syncPendingMediaState(videoEl);
                trackLocalProgress(videoEl);
                reportProgressToHost(videoEl);
                // The provider's next episode is often playing before it is swapped in, so
                // no play event follows, and the buttons kept the ended episode's «play».
                updatePlayBtnIcon();
                updateVisibility();
            };

            volumeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (permanentVideo) permanentVideo.focus(); // Fix focus
                volumeController.toggle();
            });

            // The slider opens on hover and keyboard focus (CSS); it stays open while dragged.
            // Drag Logic
            const updateVolumeFromEvent = (e) => {
                const rect = volTrack.getBoundingClientRect();
                if (!(rect.width > 0)) return;
                let percent = (e.clientX - rect.left) / rect.width;
                percent = Math.max(0, Math.min(1, percent));
                percent = Math.round(percent * 100) / 100;

                setVolumeSafe(percent, percent === 0);
                showVolumeIndicator(percent * 100);
            };
            const stepVolume = (delta) => {
                const next = Math.round(Math.max(0, Math.min(1, volumeController.current() + delta)) * 100) / 100;
                setVolumeSafe(next, next === 0);
                showVolumeIndicator(next * 100);
            };

            let isDraggingVol = false;
            volTrack.addEventListener('mousedown', (e) => {
                isDraggingVol = true;
                volumeContainer.classList.add('is-dragging');
                e.stopPropagation(); // prevent player click
                updateVolumeFromEvent(e);
            });
            volTrack.addEventListener('click', (e) => e.stopPropagation());
            volTrack.addEventListener('keydown', (e) => {
                const step = { ArrowRight: .05, ArrowUp: .05, ArrowLeft: -.05, ArrowDown: -.05 }[e.key];
                if (step === undefined) return;
                e.preventDefault(); e.stopPropagation();
                stepVolume(step);
            });
            volumeContainer.addEventListener('wheel', (e) => {
                e.preventDefault(); e.stopPropagation();
                stepVolume(e.deltaY < 0 ? .05 : -.05);
            }, { passive: false });

            listenerScope.listen(document, 'mousemove', (e) => {
                if (isDraggingVol) {
                    e.preventDefault();
                    updateVolumeFromEvent(e);
                }
            });

            listenerScope.listen(document, 'mouseup', () => {
                isDraggingVol = false;
                volumeContainer.classList.remove('is-dragging');
            });
            
            
            // Replaced by Capture Phase listener above
            /*
            video.addEventListener('volumechange', () => {
                const percent = video.muted ? 0 : video.volume;
                volFill.style.height = (percent * 100) + '%';
                updateVolumeIcon();
                console.log('[MovieExtension] Volume changed event. Muted:', video.muted, 'Volume:', video.volume);
            });
            */

            // --- SUBTITLES BUTTON START ---
            const subtitlesBtn = document.createElement('button');
            subtitlesBtn.className = 'subtitles-toggle-btn player-control-button';
            subtitlesBtn.innerHTML = PLAYER_ICONS.subtitles;
            subtitlesBtn.style.background = 'none';
            subtitlesBtn.style.border = 'none';
            subtitlesBtn.style.cursor = 'pointer';
            subtitlesBtn.style.padding = '5px';
            subtitlesBtn.style.width = '40px'; 
            subtitlesBtn.style.height = '40px';
            subtitlesBtn.style.opacity = '0.7'; 
            subtitlesBtn.style.display = 'flex';
            subtitlesBtn.style.alignItems = 'center';
            subtitlesBtn.style.justifyContent = 'center';
            subtitlesBtn.title = pt('subtitles', 'Субтитры');
            
            // Subtitle Persistence Keys (Moved to shared scope)
            // const SUB_ENABLED_KEY = 'movieExtension_subs_enabled';
            // const SUB_TRACK_KEY = 'movieExtension_subs_track';

            const updateSubBtnState = (isEnabled) => setSubtitlesButtonState(subtitlesBtn, isEnabled);

            /** True and false: subtitles are on or off now; null: there are none. */
            const toggleSubtitles = () => {
                // Use current video
                const currentVid = permanentVideo || video;
                const tracks = Array.from(currentVid.textTracks || []).filter(t => !isOverlaySubTrack(t));
                if (tracks.length === 0) return null;

                // Check if currently enabled (any track showing or custom overlay active)
                const activeTrack = tracks.find(t => t.mode === 'showing')
                    || (currentVid._movieExtActiveSubLabel ? tracks.find(t => (t.label || t.language) === currentVid._movieExtActiveSubLabel) : null);
                if (activeTrack) {
                    // Turn OFF
                    tracks.forEach(t => t.mode = 'disabled');
                    disableOverlaySubTrack(currentVid);
                    localStorage.setItem(SUB_ENABLED_KEY, 'false');
                    updateSubBtnState(false);
                    return false;
                } else {
                    // Turn ON
                    // 1. Try saved specific track
                    const savedLabel = localStorage.getItem(SUB_TRACK_KEY);
                    let targetTrack = null;

                    if (savedLabel) {
                        targetTrack = tracks.find(t => t.label === savedLabel);
                    }

                    // 2. If no saved or not found, try "Rus" defaults
                    if (!targetTrack) {
                        targetTrack = tracks.find(t => {
                            const l = (t.label || '').toLowerCase();
                            const lang = (t.language || '').toLowerCase();
                            return l.includes('rus') || l.includes('рус') || lang === 'ru';
                        });
                    }

                    // 3. Fallback to first available
                    if (!targetTrack) targetTrack = tracks[0];

                    if (targetTrack) {
                        tracks.forEach(t => t.mode = 'disabled');
                        targetTrack.mode = 'showing';
                        hydrateEmptySubtitleTrack(targetTrack);
                        localStorage.setItem(SUB_ENABLED_KEY, 'true');
                        // Also save this as the current preference if none existed
                        if (!savedLabel) {
                            localStorage.setItem(SUB_TRACK_KEY, targetTrack.label);
                        }
                        updateSubBtnState(true);
                    }
                    return true;
                }
            };

            subtitlesBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (permanentVideo) permanentVideo.focus(); // Fix focus
                toggleSubtitles();
            });

            // «Тишина» keeps subtitles in the settings panel and on C: the button is not in the
            // row, but it still carries the on/off state the rest of the player reads.

            // Restore Subtitles State on Load
            const restoreSubtitles = () => {
                restoreSubtitlesLogic(video, newContainer);
            };

            video.addEventListener('loadeddata', restoreSubtitles);
            // Also try immediately
            setTimeout(restoreSubtitles, 1000);

            // --- SUBTITLES BUTTON END ---

            // --- PIP BUTTON START ---
            if (document.pictureInPictureEnabled) {
                const pipBtn = document.createElement('button');
                pipBtn.className = 'pip-toggle-btn player-control-button';
                pipBtn.innerHTML = PLAYER_ICONS.pip;
                pipBtn.style.background = 'none';
                pipBtn.style.border = 'none';
                pipBtn.style.cursor = 'pointer';
                pipBtn.style.padding = '5px';
                pipBtn.style.width = '40px'; 
                pipBtn.style.height = '40px';
                pipBtn.style.opacity = '0.7'; 
                pipBtn.style.display = 'flex';
                pipBtn.style.alignItems = 'center';
                pipBtn.style.justifyContent = 'center';
                pipBtn.style.color = 'white'; 
                pipBtn.title = pt('pip', 'Картинка в картинке');

                pipBtn.addEventListener('mouseenter', () => {
                    if (!document.pictureInPictureElement) {
                        pipBtn.style.opacity = '1';
                        pipBtn.style.color = '#f4f4f5';
                    }
                });
                pipBtn.addEventListener('mouseleave', () => {
                    if (!document.pictureInPictureElement) {
                        pipBtn.style.opacity = '0.7';
                        pipBtn.style.color = 'white';
                    }
                });

                pipBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const currentVid = permanentVideo || video;
                    if (currentVid) currentVid.focus(); 

                    if (document.pictureInPictureElement) {
                        document.exitPictureInPicture().catch(console.error);
                    } else if (currentVid) {
                        currentVid.requestPictureInPicture().catch(console.error);
                    }
                });

                const updatePipState = () => {
                    if (document.pictureInPictureElement) {
                        pipBtn.style.color = '#f4f4f5';
                        pipBtn.style.opacity = '1';
                        // Ensure button stays visible/highlighted
                        pipBtn.innerHTML = PLAYER_ICONS.pipActive;
                        postToHost({ type: 'PIP_ENTER' });
                    } else {
                        pipBtn.style.color = 'white';
                        pipBtn.style.opacity = '0.7';
                        pipBtn.innerHTML = PLAYER_ICONS.pip;
                        postToHost({ type: 'PIP_EXIT' });
                    }
                };

                // Add to setupVideoListeners to ensure events are attached to current video
                const originalSetup = window._movieExtension_setupListeners;
                window._movieExtension_setupListeners = (v) => {
                    if (originalSetup) originalSetup(v);
                    listenerScope.listen(v, 'enterpictureinpicture', updatePipState);
                    listenerScope.listen(v, 'leavepictureinpicture', updatePipState);
                };
                
                const scopedPipSetup = window._movieExtension_setupListeners;
                listenerScope.addDisposer(() => { if (window._movieExtension_setupListeners === scopedPipSetup) window._movieExtension_setupListeners = originalSetup; });

                // Also attach to current immediately
                if (permanentVideo) {
                    listenerScope.listen(permanentVideo, 'enterpictureinpicture', updatePipState);
                    listenerScope.listen(permanentVideo, 'leavepictureinpicture', updatePipState);
                }

                rightControls.appendChild(pipBtn);
            }
            // --- PIP BUTTON END ---

            // Sound sits with play and the episode arrows, before the time.
            leftControls.insertBefore(volumeContainer, timeDisplay);

            // Settings Button (User Provided)
            const settingsBtn = document.createElement('button');
            settingsBtn.className = 'player-control-button player-settings-button';
            settingsBtn.innerHTML = PLAYER_ICONS.settings;
            settingsBtn.style.background = 'none';
            settingsBtn.style.border = 'none';
            settingsBtn.style.cursor = 'pointer';
            settingsBtn.style.padding = '5px';
            settingsBtn.title = pt('settings', 'Настройки');
            
            // Settings Menu Container
            const settingsMenu = document.createElement('div');
            settingsMenu.className = 'popover-surface player-settings-menu';
            settingsMenu.style.position = 'absolute';
            // Just above the bar, as in the approved mockup.
            settingsMenu.style.bottom = '64px';
            settingsMenu.style.right = '12px';
            settingsMenu.style.display = 'none';
            settingsMenu.style.zIndex = '2147483645';
            settingsMenu.setAttribute('role', 'dialog');
            settingsMenu.setAttribute('aria-label', pt('settings', 'Настройки'));

            if (!window.PlayerSettingsMenu) throw new Error('PLAYER_SETTINGS_MENU_DEPENDENCY_MISSING');
            // «Тишина»: sections on the left, the open section's choices on the right.
            const settingsLayout = window.PlayerSettingsMenu.layout(settingsMenu);
            const settingsPane = settingsLayout.pane;
            const createMenuItem = (label, value, icon) => window.PlayerSettingsMenu.createItem(document, label, value, icon);
            const renderSubMenuView = (title, items, activeCondition, onBack = renderMainView) => {
                window.PlayerSettingsMenu.renderSubmenu({ menu: settingsMenu, title, items, onBack,
                    backLabel: pt('back', `Назад: ${title}`, { title }) });
            };
            const refreshCurrentSettingsView = render => {
                const view = settingsPane.firstElementChild;
                setTimeout(() => {
                    if (settingsMenu.isConnected && settingsMenu.style.display !== 'none'
                        && settingsPane.firstElementChild === view) { render(); renderMainView(false); }
                }, 200);
            };

            // Speed View
            const renderSpeedView = () => {
                const items = window.PlayerMediaControls.PlayerRateController.rates.map(rate => ({
                    label: rateLabel(rate),
                    isActive: rateController.current() === rate,
                    action: () => rateController.set(rate),
                    refreshFn: renderSpeedView
                }));
                renderSubMenuView(pt('speed', 'Скорость'), items);
            }

            const ambientStatusLabel = status => status === 'off'
                ? pt('off', 'Выкл')
                : status === 'needs-access' ? pt('ambient_needs_access', 'Нужен доступ') : pt('ambient_on', 'Вкл');

            // «Вкл» while access is missing asks Chrome for it again.
            // Opening and credits preferences, shared by every player (PlayerSkipControls).
            const skipIntroLabels = () => ({ button: pt('skip_mode_button', 'Кнопка'),
                auto: pt('skip_mode_auto', 'Автоматически'), off: pt('off', 'Выкл') });
            const skipCreditsLabels = () => ({ countdown: pt('skip_mode_countdown', 'Отсчёт и переход'),
                button: pt('skip_mode_button', 'Кнопка'), off: pt('off', 'Выкл') });
            const renderSkipView = (part) => {
                const prefs = skipControls?.getPrefs() || window.PlayerSkipControls.DEFAULT_PREFS;
                const labels = part === 'intro' ? skipIntroLabels() : skipCreditsLabels();
                const refreshFn = () => refreshCurrentSettingsView(() => renderSkipView(part));
                renderSubMenuView(part === 'intro' ? pt('skip_intro_setting', 'Заставка') : pt('skip_credits_setting', 'Титры'),
                    Object.entries(labels).map(([mode, label]) => ({
                        label, isActive: prefs[part] === mode, refreshFn,
                        action: () => skipControls?.setPrefs(window.PlayerSkipControls.savePrefs({ ...prefs, [part]: mode }))
                    })));
            };

            const renderAmbientView = () => {
                const status = readAmbientStatus();
                const refreshFn = () => refreshCurrentSettingsView(renderAmbientView);
                renderSubMenuView(pt('ambient_light', 'Подсветка'), [
                    { label: pt('ambient_on', 'Вкл'), isActive: status !== 'off', action: () => setAmbientLight(true), refreshFn },
                    { label: pt('off', 'Выкл'), isActive: status === 'off', action: () => setAmbientLight(false), refreshFn }
                ]);
            };

            const NIGHT_AUDIO_KEY = 'movieExtension_nightAudio';
            const canUseNightAudio = () => {
                if (typeof (window.AudioContext || window.webkitAudioContext) !== 'function') return false;
                const vid = permanentVideo || video;
                const src = String(vid?.currentSrc || vid?.src || '');
                // YouTubeMediaElement is a source-less stand-in whose audio plays inside a cross-origin iframe.
                if (!src || src.startsWith('blob:youtube/')) return false;
                // Only attach Web Audio when CORS will not silence the media element:
                // MSE/hls.js blob:, same-origin URLs, or CORS-enabled streams.
                return src.startsWith('blob:') || src.startsWith(location.origin) || Boolean(vid?.crossOrigin);
            };
            const isNightAudioEnabled = () => {
                try { return localStorage.getItem(NIGHT_AUDIO_KEY) === '1'; } catch { return false; }
            };
            const applyNightAudioToVideo = async (vid, enabled) => {
                if (!vid || !canUseNightAudio()) return false;
                try {
                    let graph = vid._mreNightAudio;
                    if (!graph) {
                        if (!enabled) return true;
                        if (vid._mreNightAudioPending) return false;
                        vid._mreNightAudioPending = true;
                        const AudioCtx = window.AudioContext || window.webkitAudioContext;
                        const ctx = new AudioCtx();
                        try {
                            // Never detach <video> into a suspended AudioContext (autoplay in cross-origin
                            // iframes leaves ctx suspended and would permanently mute the film).
                            if (ctx.state === 'suspended') {
                                await Promise.race([
                                    ctx.resume().catch(() => {}),
                                    new Promise(resolve => setTimeout(resolve, 200))
                                ]);
                            }
                            if (ctx.state !== 'running') {
                                ctx.close().catch(() => {});
                                return false;
                            }
                            if (!vid.isConnected || !isNightAudioEnabled()) {
                                ctx.close().catch(() => {});
                                return false;
                            }
                            const source = ctx.createMediaElementSource(vid);
                            const compressor = ctx.createDynamicsCompressor();
                            compressor.threshold.value = -26;
                            compressor.knee.value = 18;
                            compressor.ratio.value = 6;
                            compressor.attack.value = 0.005;
                            compressor.release.value = 0.25;
                            const gain = ctx.createGain();
                            gain.gain.value = 1.55;
                            graph = { ctx, source, compressor, gain, mode: null };
                            vid._mreNightAudio = graph;
                        } finally {
                            vid._mreNightAudioPending = false;
                        }
                    }
                    const nextMode = enabled ? 'compressor' : 'bypass';
                    if (graph.mode !== nextMode) {
                        try { graph.source.disconnect(); } catch { /* ignore */ }
                        try { graph.compressor.disconnect(); } catch { /* ignore */ }
                        try { graph.gain.disconnect(); } catch { /* ignore */ }
                        if (enabled) {
                            graph.source.connect(graph.compressor);
                            graph.compressor.connect(graph.gain);
                            graph.gain.connect(graph.ctx.destination);
                        } else {
                            graph.source.connect(graph.ctx.destination);
                        }
                        graph.mode = nextMode;
                    }
                    if (graph.ctx.state === 'suspended') {
                        Promise.resolve(graph.ctx.resume()).catch(() => {});
                    }
                    return true;
                } catch (err) {
                    console.warn('[PlayerCleaner] Night audio setup failed:', err);
                    return false;
                }
            };
            const setNightAudio = (enabled) => {
                const next = Boolean(enabled);
                try { localStorage.setItem(NIGHT_AUDIO_KEY, next ? '1' : '0'); } catch { /* ignore */ }
                void applyNightAudioToVideo(permanentVideo || video, next);
            };
            const resumeOrArmNightAudio = () => {
                const vid = permanentVideo || video;
                if (!vid) return;
                if (vid._mreNightAudio?.ctx?.state === 'suspended') {
                    vid._mreNightAudio.ctx.resume().catch(() => {});
                } else if (!vid._mreNightAudio && isNightAudioEnabled() && canUseNightAudio()) {
                    void applyNightAudioToVideo(vid, true);
                }
            };
            // Arm or resume Night Audio only after a real gesture (or when AudioContext can already run).
            newContainer.addEventListener('pointerdown', resumeOrArmNightAudio, true);
            newContainer.addEventListener('keydown', resumeOrArmNightAudio, true);
            if (isNightAudioEnabled()) {
                const initVid = permanentVideo || video;
                if (initVid) {
                    if (!initVid.paused && canUseNightAudio()) void applyNightAudioToVideo(initVid, true);
                    else listenerScope.listen(initVid, 'playing', () => {
                        if (isNightAudioEnabled() && canUseNightAudio()) void applyNightAudioToVideo(permanentVideo || video, true);
                    }, { once: true });
                }
            }

            const renderNightAudioView = () => {
                const enabled = isNightAudioEnabled();
                const refreshFn = () => refreshCurrentSettingsView(renderNightAudioView);
                renderSubMenuView(pt('night_audio', 'Ночной звук'), [
                    { label: pt('on', 'Вкл'), isActive: enabled, action: () => setNightAudio(true), refreshFn },
                    { label: pt('off', 'Выкл'), isActive: !enabled, action: () => setNightAudio(false), refreshFn }
                ]);
            };

            const appendSubtitleAppearanceItem = () => {
                const list = settingsMenu.querySelector('.player-settings-menu__list');
                if (!list) return;
                const appearanceItem = createMenuItem(
                    pt('subtitle_settings', 'Настройки субтитров'), `${subtitleAppearance.fontSizePercent}%`
                );
                appearanceItem.setAttribute('aria-label', pt('subtitle_appearance', 'Настройки оформления субтитров'));
                appearanceItem.onclick = (e) => {
                    e.stopPropagation();
                    renderSubtitleAppearanceView();
                };
                list.appendChild(appearanceItem);
            };

            const renderSubtitleAppearanceView = () => {
                const held = settingsPane.contains(document.activeElement);
                settingsPane.replaceChildren();

                const header = document.createElement('button');
                header.type = 'button';
                header.className = 'player-settings-menu__back';
                header.setAttribute('aria-label', pt('back_subtitles', 'Назад к дорожкам субтитров'));
                header.innerHTML = '<svg data-icon="CHEVRON_LEFT" width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg><span>Настройки субтитров</span>';
                header.querySelector('span').textContent = pt('subtitle_settings', 'Настройки субтитров');
                header.onclick = (e) => { e.stopPropagation(); renderSubsView(); };
                settingsPane.appendChild(header);
                if (held) header.focus();

                const body = document.createElement('div');
                body.className = 'player-subtitle-appearance__body';
                body.setAttribute('role', 'group');
                body.setAttribute('aria-label', pt('subtitle_appearance', 'Настройки оформления субтитров'));

                const preview = document.createElement('div');
                preview.className = 'player-subtitle-appearance__preview';
                preview.setAttribute('aria-label', pt('subtitle_preview', 'Предпросмотр субтитров'));
                const caption = document.createElement('span');
                caption.className = 'player-subtitle-appearance__caption';
                caption.textContent = pt('subtitle_sample', 'Пример субтитров');
                preview.appendChild(caption);
                body.appendChild(preview);

                const updatePreview = () => {
                    preview.dataset.position = subtitleAppearance.position;
                    preview.style.setProperty(
                        '--player-subtitle-preview-size',
                        `${(subtitleAppearance.fontSizePercent / 100).toFixed(2)}em`
                    );
                    preview.style.setProperty('--player-subtitle-preview-color', subtitleAppearance.color);
                    preview.style.setProperty(
                        '--player-subtitle-preview-bg', String(subtitleAppearance.backgroundOpacity)
                    );
                    preview.style.setProperty(
                        '--player-subtitle-preview-shadow',
                        getSubtitleAppearanceTextShadow(subtitleAppearance)
                    );
                };

                const appendControl = ({ id, label, key, type = 'range', min, max, step, suffix, format }) => {
                    const control = document.createElement('div');
                    control.className = 'player-subtitle-appearance__control';
                    const labelEl = document.createElement('label');
                    labelEl.htmlFor = id;
                    const labelText = document.createElement('span');
                    labelText.textContent = label;
                    labelEl.appendChild(labelText);
                    const output = document.createElement('output');
                    output.htmlFor = id;
                    output.setAttribute('aria-live', 'polite');
                    labelEl.appendChild(output);
                    control.appendChild(labelEl);

                    const input = document.createElement(type === 'select' ? 'select' : 'input');
                    input.id = id;
                    input.name = id;
                    if (type !== 'select') input.type = type;
                    if (type === 'range') {
                        input.min = String(min);
                        input.max = String(max);
                        input.step = String(step);
                    }
                    if (type === 'color') input.title = label;
                    input.value = String(subtitleAppearance[key]);
                    if (type === 'select') {
                        const options = key === 'position'
                            ? [['bottom', pt('bottom', 'Снизу')], ['top', pt('top', 'Сверху')]]
                            : [['none', pt('none', 'Нет')], ['soft', pt('soft', 'Мягкая')], ['strong', pt('strong', 'Сильная')]];
                        options.forEach(([value, text]) => {
                            const option = document.createElement('option');
                            option.value = value;
                            option.textContent = text;
                            input.appendChild(option);
                        });
                        input.value = subtitleAppearance[key];
                    }
                    control.appendChild(input);

                    const formatValue = value => {
                        if (format) return format(value);
                        return `${value}${suffix || ''}`;
                    };
                    const syncOutput = () => {
                        output.textContent = type === 'color' || type === 'select'
                            ? ''
                            : formatValue(subtitleAppearance[key]);
                    };
                    const apply = () => {
                        persistSubtitleAppearance({ ...subtitleAppearance, [key]: input.value });
                        syncOutput();
                        updatePreview();
                    };
                    input.addEventListener('input', apply);
                    input.addEventListener('change', apply);
                    syncOutput();
                    body.appendChild(control);
                };

                appendControl({
                    id: 'playerSubtitleFontSize',
                    label: pt('size', 'Размер'),
                    key: 'fontSizePercent',
                    min: 75,
                    max: 200,
                    step: 5,
                    suffix: '%'
                });
                appendControl({
                    id: 'playerSubtitleColor',
                    label: pt('text_color', 'Цвет текста'),
                    key: 'color',
                    type: 'color'
                });
                appendControl({
                    id: 'playerSubtitlePosition',
                    label: pt('position', 'Расположение'),
                    key: 'position',
                    type: 'select'
                });
                appendControl({
                    id: 'playerSubtitleOffset',
                    label: pt('edge_offset', 'Отступ от края'),
                    key: 'offsetPercent',
                    min: 2,
                    max: 20,
                    step: 1,
                    suffix: '%'
                });
                appendControl({
                    id: 'playerSubtitleBackgroundOpacity',
                    label: pt('text_background', 'Фон под текстом'),
                    key: 'backgroundOpacity',
                    min: 0,
                    max: 0.9,
                    step: 0.05,
                    format: value => `${Math.round(Number(value) * 100)}%`
                });
                appendControl({
                    id: 'playerSubtitleTextShadow',
                    label: pt('text_shadow', 'Тень текста'),
                    key: 'textShadow',
                    type: 'select'
                });

                const note = document.createElement('div');
                note.className = 'player-subtitle-appearance__note';
                note.textContent = pt('subtitle_note', 'Изменения применяются сразу и сохраняются для следующих видео.');
                body.appendChild(note);

                const reset = document.createElement('button');
                reset.type = 'button';
                reset.className = 'player-subtitle-appearance__reset';
                reset.textContent = pt('reset_settings', 'Сбросить настройки');
                reset.addEventListener('click', (e) => {
                    e.stopPropagation();
                    persistSubtitleAppearance(DEFAULT_SUBTITLE_APPEARANCE);
                    renderSubtitleAppearanceView();
                });
                body.appendChild(reset);
                settingsPane.appendChild(body);
                updatePreview();
            };

            // Subtitles View
            const renderSubsView = () => {
                const currentVid = permanentVideo || video;
                const hls = currentVid._movieExtensionHls;
                if (hls?.subtitleTracks?.length) {
                    const select = index => {
                        hls.subtitleTrack = index;
                        hls.subtitleDisplay = index >= 0;
                        updateSubBtnState(index >= 0);
                    };
                    renderSubMenuView(pt('subtitles', 'Субтитры'), [
                        { label: pt('off', 'Выкл'), isActive: hls.subtitleTrack < 0 || !hls.subtitleDisplay,
                            action: () => select(-1), refreshFn: renderSubsView },
                        ...hls.subtitleTracks.map((track, index) => ({
                            label: track.name || track.lang || pt('track', `Дорожка ${index + 1}`, { number: index + 1 }),
                            isActive: hls.subtitleDisplay && hls.subtitleTrack === index,
                            action: () => select(index), refreshFn: renderSubsView
                        }))
                    ]);
                    appendSubtitleAppearanceItem();
                    return;
                }
                const tracks = Array.from(currentVid.textTracks || []).filter(t => !isOverlaySubTrack(t));
                const overlayActiveLabel = currentVid._movieExtCustomSubTrack?.mode === 'showing'
                    ? (currentVid._movieExtActiveSubLabel || '') : '';
                // Add "Off" option
                const items = [{
                    label: pt('off', 'Выкл'),
                    isActive: !overlayActiveLabel && tracks.every(t => t.mode === 'disabled' || t.mode === 'hidden'),
                    action: () => {
                         tracks.forEach(t => t.mode = 'disabled'); // Or hidden
                         disableOverlaySubTrack(currentVid);
                         localStorage.setItem(SUB_ENABLED_KEY, 'false');
                         updateSubBtnState(false);
                         updateSubBtnState(false);
                    },
                    refreshFn: renderSubsView
                }];

                const pendingSubtitles = currentVid._movieExtensionMediaTracks?.subtitles?.filter(track => !track.url) || [];

                if (tracks.length > 0) {
                    tracks.forEach((track, index) => {
                        // Skip if no label (often metadata tracks)
                        if (!track.label && !track.language) return; 
                        
                        const trackKey = track.label || track.language || '';
                        items.push({
                            label: track.label || track.language || `Track ${index + 1}`,
                            isActive: overlayActiveLabel ? overlayActiveLabel === trackKey : track.mode === 'showing',
                            action: () => {
                                // Disable others
                                tracks.forEach(t => t.mode = 'disabled');
                                disableOverlaySubTrack(currentVid);
                                track.mode = 'showing';
                                hydrateEmptySubtitleTrack(track);
                                
                                // Save Preference
                                localStorage.setItem(SUB_ENABLED_KEY, 'true');
                                if (track.label) {
                                    localStorage.setItem(SUB_TRACK_KEY, track.label);
                                }
                                updateSubBtnState(true);
                                
                                updateSubBtnState(true);
                            },
                            refreshFn: renderSubsView
                        });
                    });
                } else {
                    // No tracks
                }
                
                renderSubMenuView(pt('subtitles', 'Субтитры'), items);
                for (const track of pendingSubtitles) {
                    const option = document.createElement('button');
                    option.type = 'button';
                    option.disabled = true;
                    option.className = 'player-settings-menu__option';
                    option.textContent = `${track.title || track.language || pt('subtitles', 'Субтитры')} · ${track.supported
                        ? pt('subtitles_pending', 'после загрузки файла') : pt('subtitles_unsupported', 'формат не поддерживается')}`;
                    settingsMenu.querySelector('.player-settings-menu__list')?.appendChild(option);
                }
                appendSubtitleAppearanceItem();
            };

            // Quality View
            // Generic scanner for controls
            const findControlOptions = (keywords) => {
                 const candidates = [];
                 const hasKeyword = (text) => keywords.some(k => text.includes(k));
                 
                 // Scan all divs/lis/spans
                 document.querySelectorAll('li, div, span, a').forEach(el => {
                    // Avoid our own UI
                    if (newContainer.contains(el)) return;
                    // Check text
                    const txt = el.textContent.trim();
                    if (txt.length < 20 && hasKeyword(txt)) {
                        candidates.push(el);
                    }
                 });
                 
                 // Group by parent
                 const parentMap = new Map();
                 candidates.forEach(el => {
                     const p = el.parentElement;
                     if (p) parentMap.set(p, (parentMap.get(p) || 0) + 1);
                 });
                 
                 // Find best parent
                 let bestParent = null;
                 let maxCount = 0;
                 parentMap.forEach((count, parent) => {
                     // Check if this parent looks like a list
                     if (count > maxCount) {
                         maxCount = count;
                         bestParent = parent;
                     }
                 });
                 
                 if (!bestParent || maxCount < 2) return [];
                 
                 // Extract items from best parent
                 const results = [];
                 Array.from(bestParent.children).forEach(child => {
                     const txt = child.textContent.trim();
                     if (txt) {
                         // Robust active check: partial class match or specific data attribute
                         const isActive = Array.from(child.classList).some(c => c.toLowerCase().includes('active') || c.toLowerCase().includes('selected'));
                         
                         results.push({
                             label: txt,
                             element: child,
                             isActive: isActive
                         });
                     }
                 });
                 return results;
            }

            const cleanQualityLabel = (rawText) => {
                if (!rawText) return 'Auto';
                let text = rawText.trim();
                text = text.replace(/^(?:Качество|Quality|Разрешение|Resolution|Video Quality)\s*:?\s*/gi, '').trim();

                // A number after «p» is a frame rate (1080p60), never a second height (Venom's «480p720»).
                const tokenRegex = /((?:2160|1440|1080|720|480|360|240)p(?:24|25|30|48|50|60)?(?!\d)|4k|ultra\s*hd|full\s*hd|auto|авто)/gi;
                const allMatches = [...text.matchAll(tokenRegex)];
                if (allMatches.length > 0) {
                    const lastToken = allMatches[allMatches.length - 1][0];
                    if (lastToken.toLowerCase() === 'auto') return 'Auto';
                    if (lastToken.toLowerCase() === 'авто') return pt('auto', 'Авто');
                    if (lastToken.toLowerCase() === '4k') return '4K';
                    if (lastToken.toLowerCase() === 'full hd') return '1080p (Full HD)';
                    if (lastToken.toLowerCase() === 'ultra hd') return '4K (Ultra HD)';
                    return lastToken.toLowerCase();
                }

                const numMatch = text.match(/(2160|1440|1080|720|480|360|240)/);
                if (numMatch) {
                    return numMatch[0] + 'p';
                }

                return text || 'Auto';
            };

            const getNativeHlsQualityOptions = () => {
                const hls = permanentVideo?._movieExtensionHls;
                const levels = Array.isArray(hls?.levels) ? hls.levels : [];
                if (!hls || levels.length < 2) return [];

                const variantsByHeight = new Map();
                levels.forEach((level, index) => {
                    const height = Number(level?.height);
                    if (!Number.isFinite(height) || height <= 0) return;
                    const current = variantsByHeight.get(height);
                    if (!current || Number(level?.bitrate || 0) > Number(current.level?.bitrate || 0)) {
                        variantsByHeight.set(height, { index, level });
                    }
                });
                const variants = [...variantsByHeight.values()]
                    .sort((left, right) => right.level.height - left.level.height);
                if (variants.length < 2) return [];

                const selectLevel = levelIndex => {
                    hls.currentLevel = levelIndex;
                    hls.nextLevel = levelIndex;
                };

                // In auto mode, name the rendition currently playing (from the
                // manifest height, like the manual entries).
                const playingHeight = Math.round(Number(levels[hls.currentLevel]?.height));
                const autoLabel = hls.autoLevelEnabled && Number.isFinite(playingHeight) && playingHeight > 0
                    ? `${pt('auto', 'Авто')} · ${playingHeight}p`
                    : pt('automatic', 'Автоматически');

                return [
                    {
                        label: autoLabel,
                        isActive: hls.autoLevelEnabled,
                        action: () => { hls.currentLevel = -1; }
                    },
                    ...variants.map(({ index, level }) => ({
                        // Keep the label tied to the manifest metadata. A provider's
                        // visual ladder must not turn an internal height into a false
                        // 1080p/720p claim.
                        label: `${Math.round(level.height)}p`,
                        isActive: !hls.autoLevelEnabled && hls.currentLevel === index,
                        action: () => selectLevel(index)
                    }))
                ];
            };

            // Parsers whose qualities are separate streams (AnimeGo's Kodik
            // manifests carry one level each) list them in a hidden bridge.
            const getBridgeQualityOptions = () => {
                const bridge = document.querySelector('[data-player-quality-source]');
                const items = bridge ? Array.from(bridge.querySelectorAll('[data-quality-option]')) : [];
                if (items.length < 2) return [];
                return items.map(item => ({
                    label: item.textContent.trim(),
                    isActive: item.classList.contains('active'),
                    action: () => item.click()
                }));
            };

            // Allplay keeps its qualities as hidden buttons (`data-allplay="quality"`, value
            // 2160…360) and has no automatic mode. Their press is the viewer's choice, which
            // provider-ad-guard keeps (`movieExtension_qualityChosen`).
            const getAllplayQualityOptions = () => {
                const seen = new Set();
                const buttons = Array.from(document.querySelectorAll('[data-allplay="quality"][value]'))
                    .filter(button => !newContainer.contains(button))
                    .map(button => ({ button, height: Number.parseInt(button.getAttribute('value'), 10) }))
                    .filter(({ height }) => height > 0 && !seen.has(height) && seen.add(height))
                    .sort((left, right) => right.height - left.height);
                if (buttons.length < 2) return [];
                const isPressed = button => button.getAttribute('aria-checked') === 'true'
                    || button.classList.contains('allplay__control--pressed');
                let active = buttons.find(({ button }) => isPressed(button));
                if (!active) {
                    // Wide films are shorter than their rung (3840×1606 is 2160p): compare widths too.
                    const media = permanentVideo || video;
                    const playing = Math.max(Number(media?.videoHeight) || 0, Math.round((Number(media?.videoWidth) || 0) * 9 / 16));
                    if (playing > 0) active = buttons.reduce((best, item) => (Math.abs(item.height - playing) < Math.abs(best.height - playing) ? item : best));
                }
                return buttons.map(item => ({
                    label: `${item.height}p`,
                    isActive: item === active,
                    action: () => item.button.click()
                }));
            };

            // Venom names its rungs (720, 480) whatever the stream's real height is (414);
            // provider-ad-guard publishes the real height of each rung.
            const readProviderQualityHeights = () => {
                try {
                    const map = JSON.parse(document.documentElement?.dataset?.movieExtensionQualityHeights || 'null');
                    return map && typeof map === 'object' ? map : null;
                } catch { return null; }
            };
            const providerQualityLabel = (raw, fallback) => {
                const heights = readProviderQualityHeights();
                const rung = String(raw || '').match(/(\d{3,4})\s*p/i)?.[1];
                const height = rung && Number(heights?.[rung]);
                return height > 0 ? `${Math.round(height)}p` : fallback;
            };

            const getQualityOptions = () => {
                const bridgeOptions = getBridgeQualityOptions();
                if (bridgeOptions.length > 0) return bridgeOptions;
                const nativeHlsOptions = getNativeHlsQualityOptions();
                if (nativeHlsOptions.length > 0) return nativeHlsOptions;
                if (permanentVideo?.dataset?.playerProvider === 'torrent') return [];
                const allplayOptions = getAllplayQualityOptions();
                if (allplayOptions.length > 0) return allplayOptions;
                const keywords = ['2160p', '1440p', '1080p', '720p', '480p', '360p', 'Auto', '4k', 'Ultra'];
                const rawOptions = findControlOptions(keywords);
                return rawOptions.map(opt => ({
                    ...opt,
                    label: providerQualityLabel(opt.label, cleanQualityLabel(opt.label))
                }));
            };

            // A stream with one picture (Allplay's single-level films, a plain file) has nothing
            // to choose: the menu names that picture instead of «Авто», which reads as a choice.
            // Of the height and the width-based height (wide films), the one on a standard rung.
            const playingQualityLabel = () => {
                const media = permanentVideo || video;
                const height = Number(media?.videoHeight) || 0;
                if (!(height > 0)) return '';
                const byWidth = Math.round((Number(media?.videoWidth) || 0) * 9 / 16);
                const onRung = value => STANDARD_PLAYBACK_HEIGHTS.includes(snapPlaybackHeight(value));
                const shown = onRung(byWidth) && byWidth > height ? snapPlaybackHeight(byWidth)
                    : onRung(height) ? snapPlaybackHeight(height) : height;
                return `${shown}p`;
            };

            const renderQualityView = () => {
                const options = getQualityOptions();

                if (options.length === 0) {
                    const only = playingQualityLabel();
                    renderSubMenuView(pt('quality', 'Качество'), [{
                        label: only || pt('automatic', 'Автоматически'),
                        meta: only ? pt('quality_only', 'единственное') : '',
                        isActive: true, action: () => {}
                    }]);
                    return;
                }

                const items = options.map(opt => ({
                    label: opt.label,
                    isActive: opt.isActive, 
                    action: () => {
                        // Native HLS variants provide their own action; provider DOM
                        // options retain the legacy element-click behaviour.
                        if (typeof opt.action === 'function') {
                            opt.action();
                        } else {
                            opt.element?.click?.();
                        }
                    },
                    refreshFn: () => {
                        refreshCurrentSettingsView(renderQualityView);
                    }
                }));
                
                renderSubMenuView(pt('quality', 'Качество'), items);
            }

            // Voiceover View
            const hasVoiceoverBridge = () => Boolean(document.querySelector('[data-player-voiceover-source] [data-voiceover-option], #seasonvar-voiceover-source .seasonvar-voiceover-item'));
            const renderVoiceoverView = () => {
                const currentVid = permanentVideo || video;
                const mediaTracks = currentVid._movieExtensionMediaTracks;
                if (mediaTracks?.audio?.length) {
                    renderSubMenuView(pt('voiceover', 'Озвучка'), mediaTracks.audio.map(track => ({
                        label: track.label,
                        isActive: track.streamIndex === mediaTracks.selectedAudioStreamIndex,
                        action: () => mediaTracks.selectAudio(track.streamIndex),
                        refreshFn: renderVoiceoverView
                    })));
                    return;
                }
                const hls = currentVid._movieExtensionHls;
                if (hls?.audioTracks?.length && !hasVoiceoverBridge()) {
                    renderSubMenuView(pt('voiceover', 'Озвучка'), hls.audioTracks.map((track, index) => ({
                        label: track.name || track.lang || pt('track', `Дорожка ${index + 1}`, { number: index + 1 }),
                        isActive: hls.audioTrack === index,
                        action: () => { hls.audioTrack = index; },
                        refreshFn: renderVoiceoverView
                    })));
                    return;
                }
                const items = currentVoiceoverOptions.map(opt => ({
                    label: opt.name,
                    isActive: opt.isActive || false,
                    action: () => {
                        // The viewer's own choice is what the next load of this title presses again.
                        if (activateVoiceoverOption(opt, newContainer)) rememberVoiceover(opt.name);
                    },
                    refreshFn: () => {
                        renderVoiceoverView();
                        refreshCurrentSettingsView(() => {
                            findAndRenderVoiceovers(controlsOverlay, newContainer);
                            renderVoiceoverView();
                        });
                    }
                }));
                renderSubMenuView(pt('voiceover', 'Озвучка'), items);
            };

            // Allplay's cuts of a film («Театральная версия», «Режиссерская версия»).
            const renderEditionView = () => {
                renderSubMenuView(pt('edition', 'Версия'), currentEditionOptions.map(opt => ({
                    label: opt.name,
                    isActive: opt.isActive || false,
                    action: () => { activateVoiceoverOption(opt, newContainer, currentEditionOptions); },
                    refreshFn: () => {
                        renderEditionView();
                        refreshCurrentSettingsView(() => {
                            findAndRenderVoiceovers(controlsOverlay, newContainer);
                            renderEditionView();
                        });
                    }
                })));
            };


            // The host opts framed players into diagnostics; standalone provider
            // pages and Search must not display a dead menu action.
            let diagnosticsRequestId = null;
            listenerScope.addDisposer(() => {
                if (diagnosticsRequestId !== null) postToHost({ type: 'PLAYER_DIAGNOSTICS_AVAILABLE',
                    requestId: diagnosticsRequestId, available: false });
            });
            // Main View: the sections column. Each section shows its current value; the open
            // one (the last chosen, else the first) fills the right side with its choices.
            let openSettingsSection = null;
            const renderSourceView = () => {
                const items = (hostSourceList || []).map(source => ({
                    label: source.label,
                    // «до 1080p» / «WEB-DL» and the source's signal, when the page knows them.
                    meta: source.quality
                        ? pt('source_quality_up_to', `до ${source.quality}`, { quality: source.quality })
                        : (source.qualityText || ''),
                    signal: source.signal,
                    isActive: source.active,
                    action: () => {
                        if (source.active) return;
                        settingsMenu.style.display = 'none';
                        postToHost({ type: 'PLAYER_SOURCE_SELECT', value: source.value });
                    }
                }));
                renderSubMenuView(pt('source', 'Источник'), items);
            };
            refreshSourceSection = () => {
                if (!settingsMenu.isConnected || settingsMenu.style.display === 'none') return;
                renderMainView(openSettingsSection === 'source');
            };
            listenerScope.addDisposer(() => { refreshSourceSection = () => {}; });
            // The switch along the panel's bottom: whether this title keeps the viewer's dub
            // and quality. The page stores it (watchPrefs); a broadcast has none.
            refreshRememberSwitch = () => {
                window.PlayerSettingsMenu.setFooterSwitch?.(settingsMenu, hostRememberChoice && !broadcastState ? {
                    label: hostRememberChoice.series
                        ? pt('remember_choice_series', 'Запомнить выбор для этого сериала')
                        : pt('remember_choice_film', 'Запомнить выбор для этого фильма'),
                    checked: hostRememberChoice.enabled,
                    onToggle: enabled => {
                        hostRememberChoice = { ...hostRememberChoice, enabled };
                        postToHost({ type: 'PLAYER_REMEMBER_SET', enabled });
                    }
                } : null);
            };
            listenerScope.addDisposer(() => { refreshRememberSwitch = () => {}; });
            const renderMainView = (openPane = true) => {
                const { cats } = settingsLayout;
                const held = cats.contains(document.activeElement);
                cats.replaceChildren();
                const currentVid = permanentVideo || video;
                const sections = [];
                const addSection = (key, label, value, icon, open) => {
                    const item = createMenuItem(label, value, icon);
                    item.dataset.section = key;
                    item.onclick = (e) => {
                        e.stopPropagation();
                        openSettingsSection = key;
                        window.PlayerSettingsMenu.select(settingsMenu, item);
                        open();
                    };
                    cats.appendChild(item);
                    sections.push({ key, item, open });
                };

                // Get current quality label
                const qualityOpts = getQualityOptions();
                const activeQuality = qualityOpts.find(o => o.isActive);
                const qualityLabel = activeQuality ? activeQuality.label
                    : (!qualityOpts.length && playingQualityLabel()) || pt('auto', 'Авто');
                if (qualityOpts.length || currentVid.dataset?.playerProvider !== 'torrent') {
                    addSection('quality', pt('quality', 'Качество'), qualityLabel, PLAYER_ICONS.sectionQuality, renderQualityView);
                }

                // Voiceover
                const hlsAudio = currentVid._movieExtensionHls?.audioTracks || [];
                const mediaAudio = currentVid._movieExtensionMediaTracks?.audio || [];
                if (mediaAudio.length) {
                    const selected = mediaAudio.find(track => track.streamIndex === currentVid._movieExtensionMediaTracks.selectedAudioStreamIndex);
                    addSection('voiceover', pt('voiceover', 'Озвучка'), selected?.label || pt('main_track', 'Основная'), PLAYER_ICONS.sectionVoiceover, renderVoiceoverView);
                } else if (hlsAudio.length && !hasVoiceoverBridge()) {
                    const selected = hlsAudio[currentVid._movieExtensionHls.audioTrack];
                    addSection('voiceover', pt('voiceover', 'Озвучка'), selected?.name || selected?.lang || pt('main_track', 'Основная'), PLAYER_ICONS.sectionVoiceover, renderVoiceoverView);
                } else if (currentVoiceoverOptions.length > 0 && currentVid.dataset?.playerProvider !== 'torrent') {
                    const activeVoiceover = currentVoiceoverOptions.find(o => o.isActive) || currentVoiceoverOptions[0];
                    addSection('voiceover', pt('voiceover', 'Озвучка'), activeVoiceover ? activeVoiceover.name : 'Unknown', PLAYER_ICONS.sectionVoiceover, renderVoiceoverView);
                }
                if (currentEditionOptions.length > 1 && currentVid.dataset?.playerProvider !== 'torrent') {
                    const edition = currentEditionOptions.find(o => o.isActive) || currentEditionOptions[0];
                    addSection('edition', pt('edition', 'Версия'), edition.name, PLAYER_ICONS.sectionEdition, renderEditionView);
                }

                // Subtitles
                const tracks = Array.from(currentVid.textTracks || []).filter(t => !isOverlaySubTrack(t));
                const activeTrack = tracks.find(t => t.mode === 'showing')
                    || (currentVid._movieExtCustomSubTrack?.mode === 'showing' && currentVid._movieExtActiveSubLabel
                        ? { label: currentVid._movieExtActiveSubLabel } : null);
                const hlsSubtitleTracks = currentVid._movieExtensionHls?.subtitleTracks || [];
                const hlsSubtitleState = currentVid._movieExtensionHls;
                const activeHlsSubtitle = hlsSubtitleState?.subtitleDisplay
                    ? hlsSubtitleTracks[hlsSubtitleState.subtitleTrack]
                    : null;
                // Clean up label (remove " - 1", " - 2" suffixes if present)
                let subLabel = activeHlsSubtitle
                    ? (activeHlsSubtitle.name || activeHlsSubtitle.lang)
                    : activeTrack
                        ? (activeTrack.label || activeTrack.language)
                        : pt('off', 'Выкл');
                subLabel = subLabel || pt('off', 'Выкл');
                subLabel = subLabel.replace(/\s*-\s*\d+$/, '');
                addSection('subtitles', pt('subtitles', 'Субтитры'), subLabel, PLAYER_ICONS.sectionSubtitles, renderSubsView);

                // Speed
                if (!rateController.isLocked()) addSection('speed', pt('speed', 'Скорость'), rateLabel(rateController.current()), PLAYER_ICONS.sectionSpeed, renderSpeedView);

                if (skipControls?.isEpisodic() && window.PlayerSkipControls) {
                    const prefs = skipControls.getPrefs();
                    addSection('intro', pt('skip_intro_setting', 'Заставка'), skipIntroLabels()[prefs.intro], PLAYER_ICONS.sectionIntro, () => renderSkipView('intro'));
                    addSection('credits', pt('skip_credits_setting', 'Титры'), skipCreditsLabels()[prefs.credits], PLAYER_ICONS.sectionCredits, () => renderSkipView('credits'));
                }

                const ambient = readAmbientStatus();
                if (ambient) {
                    addSection('ambient', pt('ambient_light', 'Подсветка'), ambientStatusLabel(ambient), PLAYER_ICONS.sectionAmbient, renderAmbientView);
                }
                if (canUseNightAudio()) {
                    addSection('nightAudio', pt('night_audio', 'Ночной звук'), isNightAudioEnabled() ? pt('on', 'Вкл') : pt('off', 'Выкл'), PLAYER_ICONS.volumeHigh, renderNightAudioView);
                }
                refreshRememberSwitch();
                // «Источник»: the film page's sources; choosing one asks the page to switch.
                if (hostSourceList?.length && !broadcastState) {
                    const playing = hostSourceList.find(source => source.active);
                    addSection('source', pt('source', 'Источник'), playing?.label || '—', PLAYER_ICONS.sectionSource, renderSourceView);
                }
                window.PlayerSettingsMenu.appendAction(settingsMenu, 'keys', { label: pt('keys_title', 'Горячие клавиши'), onOpen: () => openKeys() });
                if ((isExtensionPageContext() && window.PlayerDiagnosticsPanel) || diagnosticsRequestId !== null) {
                    window.PlayerSettingsMenu.appendAction(settingsMenu, 'diagnostics', {
                        label: pt('diagnostics', 'Диагностика'),
                        onOpen: () => {
                            if (isExtensionPageContext()) window.dispatchEvent(new Event('movie-player-diagnostics'));
                            else postToHost({ type: 'PLAYER_DIAGNOSTICS_OPEN', requestId: diagnosticsRequestId });
                        }
                    });
                }
                const open = sections.find(section => section.key === openSettingsSection) || sections[0];
                if (!open) { settingsPane.replaceChildren(); return; }
                window.PlayerSettingsMenu.select(settingsMenu, open.item);
                if (held) open.item.focus();
                // A redraw of the values alone leaves the open choices as they are.
                if (openPane) open.open();
            };
            // A choice changes the value its section shows: the column is redrawn and the
            // section stays open.
            settingsMenu.addEventListener('player-settings-change', () => renderMainView(false));

            renderMainView();
            newContainer.appendChild(settingsMenu);
            const menuWatch = new MutationObserver(updateVisibility);
            menuWatch.observe(settingsMenu, { attributes: true, attributeFilter: ['style'] });
            let openKeys = () => {};
            listenerScope.addDisposer(() => menuWatch.disconnect());
            listenerScope.listen(permanentVideo || video, 'extension-player-tracks-ready', () => {
                if (settingsMenu.style.display !== 'none') renderMainView();
            });

            settingsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                newContainer.tabbedGear = settingsBtn.matches(':focus-visible') ? settingsBtn : null;
                // Focusing the video here might close the menu if we had a blur listener, 
                // but since we don't, it might just move keyboard focus.
                // However, if we want to navigate the menu with keys, we might NOT want to focus video?
                // But the user issue is about arrow keys affecting the video.
                // If the menu is open, maybe we WANT arrow keys to navigate the menu?
                // The current menu implementation uses DOM elements. 
                // If I focus video, the arrow keys will seek.
                // If the user wants to seek while menu is open, this is good.
                // If the user wants to navigate menu with arrows, this breaks it.
                // But currently, the menu doesn't seem to support keyboard nav (only click).
                // So focusing video is probably safer for the user's request.
                if (permanentVideo) permanentVideo.focus(); 
                
                if (settingsMenu.style.display === 'none') {
                    closePanel(newContainer);
                    // The film page answers with its sources for «Источник».
                    postToHost({ type: 'PLAYER_SOURCE_LIST_REQUEST' });
                    // Re-scan voiceovers to ensure freshness before showing
                    findAndRenderVoiceovers(controlsOverlay, newContainer);
                    renderMainView();
                    settingsMenu.style.display = 'grid';
                    (settingsMenu.querySelector('.player-settings-menu__item.is-current') || settingsMenu.querySelector('button'))?.focus();
                } else {
                    settingsMenu.style.display = 'none';
                    settingsBtn.focus();
                }
            });

            // A press on the page around the player; one beside the panel inside it is bindPictureToggle's.
            listenerScope.listen(document, 'click', (e) => {
                if (!newContainer.contains(e.target)) closePanel(newContainer);
            });

            // Fullscreen Button
            const fullscreenBtn = document.createElement('button');
            fullscreenBtn.className = 'player-control-button mre-fullscreen-button';
            fullscreenBtn.style.background = 'none';
            fullscreenBtn.style.border = 'none';
            fullscreenBtn.style.cursor = 'pointer';
            fullscreenBtn.style.color = 'white';
            fullscreenBtn.style.padding = '5px';
            
            const updateFullIcon = () => {
                const full = isFullscreen();
                fullscreenBtn.innerHTML = full ? PLAYER_ICONS.fullscreenExit : PLAYER_ICONS.fullscreen;
                fullscreenBtn.title = full ? pt('exit_fullscreen', 'Выйти из полного экрана') : pt('fullscreen', 'Полный экран');
                fullscreenBtn.setAttribute('aria-label', fullscreenBtn.title);
            };
            updateFullIcon();
            refreshFullscreen = () => {
                updateFullIcon();
                if (isFullscreen()) resetInactivityTimer();
                else updateVisibility();
            };
            listenerScope.listen(document, 'fullscreenchange', refreshFullscreen);
            listenerScope.addDisposer(() => { refreshFullscreen = () => {}; });

            const toggleFullscreen = () => {
                if (hostFullscreen !== null) {
                    postToHost({ type: 'PLAYER_FULLSCREEN_TOGGLE' });
                } else if (!document.fullscreenElement) {
                    newContainer.requestFullscreen().catch(err => {
                        console.error(`Error attempting to enable full-screen mode: ${err.message}`);
                    });
                } else {
                    document.exitFullscreen();
                }
            };

            fullscreenBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (permanentVideo) permanentVideo.focus(); // Fix focus
                toggleFullscreen();
            });

            // Prevent native double-click fullscreen on video from breaking UI
            // Use 'click' with detail === 2 to ensure we are in a valid user gesture context for requestFullscreen
            newContainer.addEventListener('click', (e) => {
                if (e.detail === 2) {
                    e.stopPropagation();
                    e.preventDefault();
                    toggleFullscreen();
                }
            });
            
            settingsBtn.classList.add('player-settings-button');
            const relabelPlayer = () => window.PlayerLocale?.localize?.(newContainer);
            let unsubscribeLocale = null;
            let localeDisposed = false;
            playerLocaleReady.then(() => {
                if (localeDisposed || !newContainer.isConnected) return;
                relabelPlayer();
                unsubscribeLocale = window.PlayerLocale?.subscribe(relabelPlayer);
            });
            listenerScope.addDisposer(() => { localeDisposed = true; unsubscribeLocale?.(); });
            playPauseBtn.setAttribute('aria-label', pt('play_pause', 'Воспроизвести или поставить на паузу'));
            settingsBtn.setAttribute('aria-label', pt('player_settings', 'Настройки плеера'));
            subtitlesBtn.setAttribute('aria-label', pt('toggle_subtitles', 'Включить или выключить субтитры'));
            bindPictureToggle({ container: newContainer, getVideo: () => permanentVideo || video, scope: listenerScope });
            openKeys = bindPlayerAccessibility({ container: newContainer, getVideo: () => permanentVideo || video,
                scope: listenerScope, slider: progressContainer, toggleFullscreen,
                toggleSubtitles: () => {
                    const on = toggleSubtitles();
                    showBadge('top', on === null ? pt('subtitles_none', 'Субтитры недоступны')
                        : on ? pt('subtitles_on', 'Субтитры включены') : pt('subtitles_off', 'Субтитры выключены'));
                },
                onSeek: showSeek,
                onVolume: showVolumeIndicator,
                setVolume: (value, muted) => volumeController.set(value, muted),
                getVolume: () => volumeController.current(),
                toggleMute: () => { volumeController.toggle(); showVolumeIndicator(volumeController.current() * 100); },
                changeRate: direction => { if (rateController.step(direction)) showBadge('top', `${pt('speed', 'Скорость')} ${rateLabel(rateController.current())}`); },
                nextEpisode: () => {
                    const control = nextEpisodeControl();
                    if (control?.available) control.open();
                    else if (control && !broadcastState && !isFilm()) showBadge('top', pt('no_next_episode', 'Следующая серия недоступна'));
                },
                skipNow: () => skipControls?.performCurrent?.(),
                toggleEpisodes: openHostEpisodes,
                isFilm,
                hasKey: key => {
                    if (broadcastState && !broadcastState.admin && BROADCAST_PLAYBACK_SHORTCUTS[key]) return false;
                    if (key === '<') return !rateController.isLocked();
                    if (key === 's') return Boolean(skipControls?.isEpisodic());
                    if (key === 'n') return Boolean(nextEpisodeControl()) && !broadcastState;
                    return key !== 'e' || (hostEpisodeNavigation?.picker === true && !broadcastState);
                } }).openKeys;
            menuWatch.observe(newContainer.querySelector('.player-shortcut-help'), { attributes: true, attributeFilter: ['hidden'] });

            // === Opening / credits skip (PlayerSkipControls) ===
            skipControls?.dispose();
            skipControls = window.PlayerSkipControls?.create({
                container: newContainer,
                getVideo: () => permanentVideo || video,
                hasNext: () => Boolean(nextEpisodeControl()?.available),
                goNext: () => nextEpisodeControl()?.open(),
                isBlocked: () => Boolean(broadcastState) || roomSyncSubscriptionId !== null || skipAutomaticBlocked,
                t: (key, fallback) => pt(key, fallback),
                onSegments: setChapterSegments
            }) || null;
            skipSegmentsRequest = { id: skipSegmentsRequest.id + 1, video: null, src: '' };
            skipFilm = null;
            skipEpisode = null;
            listenerScope.addDisposer(() => { skipControls?.dispose(); skipControls = null; });

            // Closing credits seen in the picture: of a film when no database knows them (the host
            // asked with `film: true`), of an episode when the host asks for them (skipEpisode). In the last 15% the frame is drawn once a second into a
            // 128×72 canvas; a dark or one-colour frame with almost no colour and thin light text,
            // or white text over a picture, CREDITS_STREAK seconds in a row (one second between two
            // blocks of text may miss) is the credits (a dark last scene breaks the run within
            // seconds; a film's black end card holds it). A canvas the browser marks as foreign
            // (a cross-origin video without CORS) turns the search off quietly. What is found
            // becomes the «титры» chapter now and is sent to the page, which keeps it per title
            // and video length (PLAYER_CREDITS_DETECTED). What is found in an episode only goes to
            // the page, which weighs it against the databases and answers with the marks
            // (PLAYER_EPISODE_MARKS). Nothing is guessed from the length.
            const creditsTarget = () => {
                if (skipFilm) return skipFilm.pending ? null : { key: skipFilm.key, episode: false };
                return skipEpisode?.credits ? { key: skipEpisode.key, episode: true } : null;
            };
            const postEpisodeMarks = (episodeKey, duration, found) => postToHost({
                type: 'PLAYER_EPISODE_MARKS', requestId: skipSegmentsRequest.id, episodeKey, duration, ...found
            });
            const CREDITS_TAIL_SHARE = 0.15;
            const CREDITS_STREAK = 12;
            const CREDITS_SEEK_STREAK = 6;
            let creditsProbe = null;
            let ratingLastActive = false;

            const evaluateRatingPrompt = ({ forceEmit = false } = {}) => {
                const media = permanentVideo || video;
                if (!media || typeof window.PlayerSkipControls?.shouldOfferRating !== 'function') return;
                // On its way to a place: the one it leaves (a provider's own, in the credits) offers nothing.
                if (!media.ended && (media.seeking || hostPlacePending())) return;
                const decision = window.PlayerSkipControls.shouldOfferRating({
                    time: media.currentTime,
                    duration: media.duration,
                    segments: skipControls?.getSegments?.() || null,
                    isFilm: ratingFilmMode,
                    creditsSeen: ratingCreditsSeen,
                    ended: Boolean(media.ended)
                });
                const active = Boolean(decision?.active);
                if (active !== ratingLastActive || (forceEmit && active)) {
                    ratingLastActive = active;
                    postToHost({
                        type: 'PLAYER_RATING_PROMPT',
                        active,
                        reason: decision?.reason || null,
                        time: Number.isFinite(media.currentTime) ? Math.floor(media.currentTime) : 0,
                        duration: Number.isFinite(media.duration) ? Math.floor(media.duration) : 0
                    });
                }
            };

            const classifyCreditsFrame = (data, width) => window.PlayerSkipControls?.classifyCreditsFrame?.(data, width) || 'film';
            const CREDITS_FRAME_WIDTH = window.PlayerSkipControls?.CREDITS_FRAME_WIDTH || 64;
            const CREDITS_FRAME_HEIGHT = window.PlayerSkipControls?.CREDITS_FRAME_HEIGHT || 36;
            const lastSubtitleEnd = media => {
                let end = 0;
                try {
                    for (const track of Array.from(media.textTracks || [])) {
                        const cues = track.cues;
                        if (cues?.length) end = Math.max(end, cues[cues.length - 1].endTime || 0);
                    }
                } catch { /* No subtitles to read. */ }
                return end;
            };
            const probeCredits = () => {
                const media = permanentVideo || video;
                const target = creditsTarget();
                if (!target || !skipControls || !media || media.paused || media.seeking || media.readyState < 2) return;
                if (skipControls.getSegments?.()?.credits) return;
                const duration = Number(media.duration);
                const time = Number(media.currentTime);
                if (!(duration > 600) || time < duration * (1 - CREDITS_TAIL_SHARE) || time > duration - 3) return;
                if (!creditsProbe || creditsProbe.key !== target.key) {
                    const canvas = document.createElement('canvas');
                    canvas.width = CREDITS_FRAME_WIDTH;
                    canvas.height = CREDITS_FRAME_HEIGHT;
                    creditsProbe = { key: target.key, canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }),
                        last: 0, start: null, streak: 0, seekStreak: 0, sawFilm: false, missed: 0, off: false };
                }
                const probe = creditsProbe;
                if (probe.off || !probe.ctx || Math.abs(time - probe.last) < 1) return;
                // A seek starts the count again.
                if (probe.last && Math.abs(time - probe.last) > 3) {
                    probe.start = null;
                    probe.streak = 0;
                    probe.seekStreak = 0;
                    probe.sawFilm = false;
                    probe.missed = 0;
                }
                probe.last = time;
                let pixels;
                try {
                    probe.ctx.drawImage(media, 0, 0, CREDITS_FRAME_WIDTH, CREDITS_FRAME_HEIGHT);
                    pixels = probe.ctx.getImageData(0, 0, CREDITS_FRAME_WIDTH, CREDITS_FRAME_HEIGHT).data;
                } catch {
                    probe.off = true;
                    return;
                }
                // Only a run that follows a frame of the film counts for saving the start time;
                // landing directly inside credits after a seek still triggers the rating prompt
                // after CREDITS_SEEK_STREAK consecutive seconds without saving a late start time.
                // A blank second (a fade, the black before a card) neither counts nor breaks.
                const kind = classifyCreditsFrame(pixels, CREDITS_FRAME_WIDTH);
                if (kind === 'blank') return;
                const credit = kind === 'credits';
                // Credits over a picture have a second without a line between two blocks of
                // text: one such second inside a run neither counts nor ends it.
                if (!credit && probe.streak > 0 && probe.missed === 0) {
                    probe.missed = 1;
                    return;
                }
                if (credit && probe.sawFilm) {
                    if (probe.start === null) probe.start = time;
                    probe.streak += 1;
                    probe.seekStreak = 0;
                    probe.missed = 0;
                } else if (credit && !probe.sawFilm) {
                    probe.start = null;
                    probe.streak = 0;
                    probe.seekStreak += 1;
                    if (probe.seekStreak >= CREDITS_SEEK_STREAK && !ratingCreditsSeen) {
                        ratingCreditsSeen = true;
                        ratingCreditsFrom = Math.max(0, Math.floor(time - probe.seekStreak));
                        if (renderTimecode) renderTimecode(time, duration);
                        evaluateRatingPrompt();
                    }
                } else {
                    probe.start = null;
                    probe.streak = 0;
                    probe.seekStreak = 0;
                    probe.sawFilm = true;
                    probe.missed = 0;
                    if (ratingCreditsSeen) {
                        ratingCreditsSeen = false;
                        ratingCreditsFrom = null;
                        if (renderTimecode) renderTimecode(time, duration);
                        evaluateRatingPrompt();
                    }
                }
                if (probe.streak < CREDITS_STREAK) return;
                // Subtitles whose final cue sits before the last 10% (real dialogue, not translator
                // credits or post-credits lines) rule out an early dark scene.
                const lastLine = lastSubtitleEnd(media);
                if (lastLine && lastLine < duration * 0.90 && probe.start < lastLine - 30) {
                    probe.start = null;
                    probe.streak = 0;
                    return;
                }
                probe.off = true;
                if (target.episode) {
                    postEpisodeMarks(target.key, duration, { credits: { start: Math.round(probe.start) } });
                    return;
                }
                ratingCreditsSeen = true;
                ratingCreditsFrom = Math.round(probe.start);
                const start = Math.round(probe.start);
                // The background search still looks for scenes inside or after these credits.
                const segments = { ...(skipControls.getSegments?.() || {}), credits: { start, end: Math.round(duration), scanned: false } };
                skipControls.setSegments(segments, { isAnime: false, isEpisodic: true });
                console.info('[MovieExtension] credits seen in the picture', { start, duration: Math.round(duration) });
                postToHost({ type: 'PLAYER_CREDITS_DETECTED', filmKey: skipFilm.key, start, duration });
                evaluateRatingPrompt({ forceEmit: true });
            };
            // The opening of an episode, found because other episodes of the season show it too
            // (PlayerOpeningSearch). The host sends the prints of their beginnings; frames of this
            // one are read twice a second while it plays and, ahead of it, by GhostPlayer's hidden
            // video. What is found goes to the host, and so do this episode's own prints, for the
            // episodes after it.
            const OPENING_PRINTS_EVERY_MS = 20000;
            const OPENING_MAX_FAILURES = 6;
            let openingSearch = null;
            const setOpeningSearch = (key, opening) => {
                const duration = Number((permanentVideo || video)?.duration);
                const Openings = window.PlayerOpeningSearch;
                if (!opening || !Openings || !(duration > 600)) { openingSearch = null; return; }
                if (openingSearch?.key === key && Math.abs(openingSearch.duration - duration) < 1) return;
                const references = (Array.isArray(opening.references) ? opening.references : [])
                    .map(({ episode, intro, prints }) => ({ episode, intro, samples: Openings.unpackPrints(prints) }));
                openingSearch = { key, duration, search: new Openings.OpeningSearch({ duration, references, expected: opening.expected }),
                    canvas: null, failures: 0, sentAt: Date.now() };
            };
            const addOpeningFrame = (opening, time, pixels, width) => {
                if (opening !== openingSearch) return;
                opening.search.add(time, pixels ? window.PlayerOpeningSearch.framePrint(pixels, width) : null);
                const found = opening.search.evaluate(Number((permanentVideo || video)?.currentTime) || 0);
                if (found) {
                    const { start, end, final, other } = found;
                    console.info('[MovieExtension] opening found', { start, end, final, like: other?.episode ?? null });
                    postEpisodeMarks(opening.key, opening.duration, { intro: { start, end }, introFinal: final, other });
                }
                if (Date.now() - opening.sentAt < OPENING_PRINTS_EVERY_MS) return;
                opening.sentAt = Date.now();
                postToHost({ type: 'PLAYER_OPENING_PRINTS', episodeKey: opening.key, duration: opening.duration,
                    prints: window.PlayerOpeningSearch.packPrints(opening.search.samples) });
            };
            const readOpening = () => {
                const opening = openingSearch;
                const media = permanentVideo || video;
                if (!opening || opening.unreadable || !media || media.paused || media.seeking || media.readyState < 2) return;
                const time = Number(media.currentTime);
                if (time > opening.search.window || opening.search.has(time)) return;
                let pixels;
                try {
                    if (!opening.canvas) {
                        opening.canvas = document.createElement('canvas');
                        opening.canvas.width = CREDITS_FRAME_WIDTH;
                        opening.canvas.height = CREDITS_FRAME_HEIGHT;
                    }
                    const context = opening.canvas.getContext('2d', { willReadFrequently: true });
                    context.drawImage(media, 0, 0, CREDITS_FRAME_WIDTH, CREDITS_FRAME_HEIGHT);
                    pixels = context.getImageData(0, 0, CREDITS_FRAME_WIDTH, CREDITS_FRAME_HEIGHT).data;
                } catch {
                    // A cross-origin video without CORS: its pictures cannot be read.
                    opening.unreadable = true;
                    return;
                }
                addOpeningFrame(opening, time, pixels, CREDITS_FRAME_WIDTH);
            };
            const openingReader = () => {
                const opening = openingSearch;
                if (!opening || opening.unreadable || opening.failures >= OPENING_MAX_FAILURES) return null;
                const position = Number((permanentVideo || video)?.currentTime) || 0;
                return {
                    // With other episodes to compare with, the opening ahead is wanted before the credits.
                    urgent: opening.search.references.length > 0 && position < opening.search.window,
                    next: from => opening.search.next(from),
                    report: (time, pixels, width) => {
                        if (pixels) addOpeningFrame(opening, time, pixels, width);
                        else opening.failures = OPENING_MAX_FAILURES;
                    },
                    fail: time => { opening.failures += 1; addOpeningFrame(opening, time, null); }
                };
            };
            listenerScope.listen(newContainer, 'timeupdate', () => {
                readOpening();
                probeCredits();
                evaluateRatingPrompt();
            }, true);
            listenerScope.listen(newContainer, 'ended', () => {
                evaluateRatingPrompt({ forceEmit: true });
            }, true);
            listenerScope.listen(newContainer, 'seeked', () => {
                const media = permanentVideo || video;
                const duration = Number(media?.duration) || 0;
                if (ratingCreditsSeen && duration > 0 && Number(media?.currentTime) < duration * (1 - CREDITS_TAIL_SHARE)) {
                    ratingCreditsSeen = false;
                    ratingCreditsFrom = null;
                }
                evaluateRatingPrompt();
            }, true);
            if ((permanentVideo || video)?.readyState >= 1) requestSkipSegments(permanentVideo || video, { force: true });
            // «Серии»: the host page's episode list, for a series whose source can switch
            // episodes (the host says so in PLAYER_EPISODE_NAVIGATION_STATE `picker`). E opens it too.
            const episodesBtn = document.createElement('button');
            episodesBtn.type = 'button';
            episodesBtn.className = 'player-control-button player-episodes-button';
            episodesBtn.innerHTML = PLAYER_ICONS.episodes;
            episodesBtn.title = pt('episodes', 'Серии');
            episodesBtn.setAttribute('aria-label', pt('episodes', 'Серии'));
            episodesBtn.hidden = true;
            episodesBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openHostEpisodes();
            });
            syncEpisodesButton = () => { episodesBtn.hidden = hostEpisodeNavigation?.picker !== true || Boolean(broadcastState); };
            syncEpisodesButton();

            const pipControl = rightControls.querySelector('.pip-toggle-btn');
            rightControls.appendChild(episodesBtn);
            rightControls.appendChild(settingsBtn);
            if (pipControl) rightControls.appendChild(pipControl);
            rightControls.appendChild(fullscreenBtn);

            bottomControls.appendChild(leftControls);
            bottomControls.appendChild(rightControls);
            // The skip button stands in the row, just left of these buttons (PlayerSkipControls
            // reads the offset), and stays there when the row fades.
            if (typeof ResizeObserver === 'function') {
                const placeSkip = () => newContainer.style.setProperty('--player-skip-right', `${Math.round(rightControls.offsetWidth) + 22}px`);
                const skipPlacement = new ResizeObserver(placeSkip);
                skipPlacement.observe(rightControls);
                listenerScope.addDisposer(() => skipPlacement.disconnect());
            }

            bottomControls.querySelectorAll('button').forEach(button => {
                button.classList.add('player-control-button');
                button.style.width = '36px';
                button.style.height = '36px';
                // The episode arrows keep their own visibility: a plain assignment
                // here would replace their inline !important hiding; «Серии» uses `hidden`.
                if (!button.classList.contains('provider-native-episode-nav') && button !== episodesBtn) button.style.display = 'grid';
                button.style.placeItems = 'center';
                button.style.padding = '6px';
                button.style.color = 'rgba(255, 255, 255, 0.82)';
                button.style.background = 'transparent';
                button.style.border = '1px solid transparent';
                button.style.borderRadius = '10px';
                button.style.opacity = '1';
                button.style.transition = 'color 160ms ease, background-color 160ms ease, border-color 160ms ease, transform 120ms cubic-bezier(0.23, 1, 0.32, 1)';
                button.addEventListener('mouseenter', () => {
                    if (button.disabled) return;
                    button.style.color = '#fff';
                    button.style.background = 'rgba(255, 255, 255, 0.1)';
                    button.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                });
                button.addEventListener('mouseleave', () => {
                    button.style.color = 'rgba(255, 255, 255, 0.82)';
                    button.style.background = 'transparent';
                    button.style.borderColor = 'transparent';
                });
            });

            newContainer.appendChild(bottomControls);
            activateSubtitleAppearance(newContainer, bottomControls);

            console.info('[PlayerCleaner] Native player ready', {
                origin: window.location.origin,
                sourceType: initialSrc.startsWith('blob:') ? 'blob' : 'url',
                uiVersion: 'obsidian-3'
            });

            // INITIALIZE GHOST PLAYER FOR IFRAME
            if (typeof GhostPlayer !== 'undefined') {
                window._iframeGhostPlayer = new GhostPlayer({
                    progressContainer: progressContainer,
                    getActiveVideo: () => permanentVideo || document.querySelector('video'),
                    getCurrentUrl: () => getPreviewMediaUrl(permanentVideo),
                    getCurrentType: () => permanentVideo?._movieExtensionHls ? 'hls'
                        : permanentVideo?.dataset?.playerPreviewType,
                    getCurrentHls: () => permanentVideo?._movieExtensionHls || window.hls || null,
                    // A parser may offer a lighter stream of the same film for previews.
                    getPreviewSource: () => permanentVideo?._movieExtensionPreview || null,
                    getChapterLabel: (time) => chapterAtTime(time),
                    getOpeningReader: openingReader,
                    // A film's tail is read when nothing knows the credits, or only the live
                    // probe does (`scanned: false`: no scenes looked for yet).
                    shouldProbeCredits: () => {
                        const media = permanentVideo || video;
                        const duration = Number(media?.duration);
                        const target = creditsTarget();
                        if (!target || !skipControls || !(duration > 600)) return null;
                        const known = skipControls.getSegments?.()?.credits;
                        if (!target.episode && known && known.scanned !== false) return null;
                        return { ...target, duration };
                    },
                    classifyCreditsFrame: (data, width) => window.PlayerSkipControls?.classifyCreditsFrame?.(data, width) || 'film',
                    CreditsSearch: window.PlayerSkipControls?.CreditsTailSearch || null,
                    onCreditsFound: (found, duration, filmKey) => {
                        if (skipEpisode && skipEpisode.key === filmKey) {
                            console.info('[MovieExtension] credits search of the episode', { start: found?.start ?? null, duration: Math.round(duration) });
                            postEpisodeMarks(filmKey, duration, { credits: found, creditsSearched: true });
                            return;
                        }
                        if (!skipFilm || skipFilm.key !== filmKey || !skipControls) return;
                        const known = skipControls.getSegments?.()?.credits;
                        if (known && known.scanned !== false) return;
                        if (!found) {
                            // Nothing in the tail: what the live probe saw stays, now searched.
                            if (known) {
                                postToHost({ type: 'PLAYER_CREDITS_DETECTED', filmKey, start: known.start, duration, scanned: true });
                            }
                            return;
                        }
                        if (creditsProbe) creditsProbe.off = true;
                        const credits = { start: found.start, end: Math.round(duration), scenes: found.scenes, scanned: true };
                        skipControls.setSegments({ ...(skipControls.getSegments?.() || {}), credits }, { isAnime: false, isEpisodic: true });
                        console.info('[MovieExtension] credits found in film tail', { start: found.start, scenes: found.scenes, duration: Math.round(duration) });
                        postToHost({ type: 'PLAYER_CREDITS_DETECTED', filmKey, start: found.start, duration, scenes: found.scenes, scanned: true });
                        evaluateRatingPrompt({ forceEmit: true });
                    },
                    HlsClass: (typeof Hls !== 'undefined') ? Hls : null,
                    loadHls: loadFrameHls,
                });
            }

            // Communication with parent (Extension)
            // Notify parent that player is ready
            postToHost({ type: 'PLAYER_READY' });

            // Listen for messages from parent
            listenerScope.listen(window, 'message', (event) => {
                if (!isTrustedHostMessage(event)) return;
                if (event.data.type === 'PLAYER_DIAGNOSTICS_QUERY' && Number.isSafeInteger(event.data.requestId)) {
                    const firstOptIn = diagnosticsRequestId === null;
                    diagnosticsRequestId = event.data.requestId;
                    if (firstOptIn) renderMainView();
                    postToHost({ type: 'PLAYER_DIAGNOSTICS_AVAILABLE', requestId: diagnosticsRequestId, available: true });
                } else if (event.data.type === 'SET_SOURCES') {
                    // Sources received, no action needed here currently
                } else if (event.data.type === 'PLAYER_SKIP_SEGMENTS') {
                    if (event.data.requestId !== skipSegmentsRequest.id || !skipControls) return;
                    skipAutomaticBlocked = event.data.automatic === false;
                    ratingFilmMode = event.data.film === true;
                    skipFilm = event.data.episodic === true && event.data.film === true && typeof event.data.episodeKey === 'string'
                        ? { key: event.data.episodeKey, pending: event.data.pending === true } : null;
                    if (event.data.pending !== true) {
                        const search = event.data.episodic === true && event.data.film !== true ? event.data.search : null;
                        skipEpisode = search ? { key: event.data.episodeKey, credits: search.credits === true } : null;
                        setOpeningSearch(event.data.episodeKey, search?.opening);
                    }
                    skipControls.setSegments(event.data.segments || null, {
                        isAnime: event.data.anime === true, isEpisodic: event.data.episodic === true
                    });
                    evaluateRatingPrompt({ forceEmit: true });
                } else if (event.data.type === 'PLAYER_SKIP_SEGMENTS_RESET') {
                    // Another episode: drop the old segments, ask again for whatever plays now.
                    skipControls?.reset();
                    skipFilm = null;
                    skipEpisode = null;
                    openingSearch = null;
                    ratingFilmMode = false;
                    ratingCreditsSeen = false;
                    ratingCreditsFrom = null;
                    ratingLastActive = false;
                    skipSegmentsRequest = { id: skipSegmentsRequest.id + 1, video: null, src: '' };
                    const requestedFor = skipSegmentsRequest.id;
                    setTimeout(() => {
                        if (skipSegmentsRequest.id === requestedFor) requestSkipSegments(permanentVideo || video, { force: true });
                    }, 1500);
                }
            });
            
            // 3. Find and Render Internal Voiceovers (This is the real top-left dropdown)
            findAndRenderVoiceovers(controlsOverlay, newContainer);

            // if (observer) observer.disconnect(); // KEEP OBSERVER ALIVE
            
            if (attempts > MAX_ATTEMPTS) {
                attempts = 0; // Infinite retry effectively, looking for video appearing later
            }
    }


    // Dub names carry the provider's layout whitespace (Venom, Allplay: "LostFilm\n\t\t\t4K").
    function cleanVoiceoverName(text) {
        return String(text || '').replace(/\s+/g, ' ').trim()
            .replace(/^(?:Озвучка|Перевод|Аудиодорожка|Voiceover)\s*:?\s*/i, '').trim();
    }
    // The same dub on another episode, with or without the stream's quality badge.
    function voiceoverIdentity(name) {
        return cleanVoiceoverName(name).replace(/\s+(?:4K|2K|UHD|FHD|HD|SD)$/i, '').toLowerCase();
    }
    // Words that name a dub rather than a subtitle, quality or speed entry.
    const VOICEOVER_WORDS = /дубл|многоголос|двухголос|одноголос|закадров|авторск|оригинал|original|dubbing|lostfilm|newstudio|hdrezka|tvshows|red head|кубик в кубе|студия|studio/i;

    function findAndRenderVoiceovers(container, exclusionContainer) {
        const outside = el => !exclusionContainer || !exclusionContainer.contains(el);

        // Allplay films can come in several cuts (театральная / режиссёрская версия).
        const editions = document.querySelectorAll('[data-select="translationMovieType"] .select__drop-item');
        currentEditionOptions = editions.length > 1 ? collectVoiceoverOptions(editions) : [];

        // Strategy 0: Explicit parser bridge (Seasonvar, AnimeGo native Kodik)
        const bridgeContainer = document.querySelector('[data-player-voiceover-source], #seasonvar-voiceover-source');
        if (bridgeContainer) {
            extractAndRender(bridgeContainer.querySelectorAll('[data-voiceover-option], .seasonvar-voiceover-item'), exclusionContainer);
            return;
        }
        // Extension pages list their dubs through the bridge above; the guesses below read
        // a provider frame's own menus and would take a film page's text for dubs.
        if (isExtensionPageContext()) return;

        // Strategy 0b: Allplay balancers (Ex-FS, KinoGo, Alloha) keep hidden data-select
        // menus, the same contract as their season/episode selects: `translationType1` for
        // a series, `translationMovie` for a film.
        const allplayTranslations = document.querySelectorAll('[data-select^="translationType"] .select__drop-item, [data-select="translationMovie"] .select__drop-item');
        if (allplayTranslations.length > 0) {
            extractAndRender(allplayTranslations, exclusionContainer);
            return;
        }

        // Strategy 1: Venom's menus, <div class="menu_…"><div class="item_…">Name</div></div>
        const items = document.querySelectorAll('[class*="item_"]');
        if (items.length > 0) {
            const parentMap = new Map();
            items.forEach(el => {
                if (!outside(el)) return;
                const text = cleanVoiceoverName(el.textContent);
                // Filter out irrelevant items (too short/long or empty)
                if (text.length > 2 && text.length < 50) {
                    const parent = el.parentElement;
                    if (parent) {
                        if (!parentMap.has(parent)) parentMap.set(parent, []);
                        parentMap.get(parent).push(el);
                    }
                }
            });

            let bestParent = null;
            let maxCount = 0;
            for (const [parent, children] of parentMap.entries()) {
                const hasKeywords = children.some(child => VOICEOVER_WORDS.test(child.textContent));
                if (hasKeywords && children.length > maxCount) {
                    maxCount = children.length;
                    bestParent = parent;
                }
            }

            if (bestParent) {
                extractAndRender(bestParent.children, exclusionContainer);
                return;
            }
        }

        // Strategy 2: elements named like dubs, grouped by their list. PlayerJS (Cinemar)
        // keeps its dubs as buttons in its playlist; its `playlist-title` repeats the active one.
        const textCandidates = [];
        document.querySelectorAll('div, span, li, button').forEach(el => {
            if (!outside(el) || el.classList.contains('playlist-title')) return;
            if (el.textContent && el.textContent.length < 50 && VOICEOVER_WORDS.test(el.textContent)) {
                textCandidates.push(el);
            }
        });

        const textParentMap = new Map();
        textCandidates.forEach(el => {
            const parent = el.parentElement;
            if (parent) textParentMap.set(parent, (textParentMap.get(parent) || 0) + 1);
        });

        let bestTextParent = null;
        let maxTextCount = 0;
        textParentMap.forEach((count, parent) => {
            if (count > maxTextCount) {
                maxTextCount = count;
                bestTextParent = parent;
            }
        });

        if (bestTextParent && maxTextCount >= 2) {
            extractAndRender(Array.from(bestTextParent.children)
                .filter(child => !child.classList.contains('playlist-title')), exclusionContainer);
        }
    }

    function collectVoiceoverOptions(childrenCollection) {
        const options = [];
        Array.from(childrenCollection).forEach(child => {
            const name = cleanVoiceoverName(child.textContent);
            if (!name) return;
            const className = String(child.className || '');
            options.push({
                name,
                element: child,
                // An "active"/"selected" class: Allplay, Venom, PlayerJS's is-active.
                isActive: child.classList.contains('active') || child.classList.contains('selected')
                    || className.includes('active')
            });
        });
        if (options.length && !options.some(option => option.isActive)) options[0].isActive = true;
        return options;
    }

    function extractAndRender(childrenCollection, exclusionContainer) {
        const voiceoverOptions = collectVoiceoverOptions(childrenCollection);
        if (voiceoverOptions.length === 0) return;
        currentVoiceoverOptions = voiceoverOptions;
        restoreRememberedVoiceover(exclusionContainer);
    }

    /** Presses a provider's dub (or cut) entry and keeps Allplay playing where it was. */
    function activateVoiceoverOption(opt, exclusionContainer, options = currentVoiceoverOptions) {
        let targetEl = opt.element;
        // The provider may have rebuilt its list: find the entry by its name again.
        if (!targetEl || !document.body.contains(targetEl)) {
            const match = Array.from(document.querySelectorAll('div, span, li, a, button, b, i'))
                .find(el => cleanVoiceoverName(el.textContent) === opt.name
                    && (!exclusionContainer || !exclusionContainer.contains(el)));
            if (match) {
                targetEl = match;
                opt.element = match;
            }
        }
        if (!targetEl || !document.body.contains(targetEl)) return false;
        const resumeVideo = getRoomSyncVideo();
        const wasPlaying = Boolean(resumeVideo && !resumeVideo.paused);
        targetEl.click();
        // Allplay reloads the stream for another voiceover and stops; continue only what
        // the viewer was watching.
        if (wasPlaying && resumeVideo.classList.contains('allplay__video')) {
            let attempts = 0;
            const resumeAt = resumeVideo.currentTime;
            const resume = () => {
                // The provider may replace the media element.
                const current = document.querySelector('video.allplay__video');
                if (!current || ++attempts > 8) return;
                if (!current.paused) {
                    // The new voiceover starts from zero; keep the viewer's place.
                    if (resumeAt > 5 && current.duration > resumeAt
                        && Math.abs(current.currentTime - resumeAt) > 5) current.currentTime = resumeAt;
                    return;
                }
                bridgeProviderPlayStart(current);
                current.play().catch(() => {});
                setTimeout(resume, 1500);
            };
            setTimeout(resume, 1500);
        }
        options.forEach(o => { o.isActive = false; });
        opt.isActive = true;
        return true;
    }

    // ─── The viewer's dub, kept per title in the frame ─────────────────────
    // Providers start every load on their default dub. The frame's own storage keeps the
    // viewer's choice by the title its address names (as the local resume does; Venom's
    // `/?kp=` frames by the KP ID), and the next load presses it again once the film plays
    // and when that dub exists. Never during a live broadcast.
    const VOICEOVER_MEMORY_PREFIX = 'movieExtension_voiceover_';
    const voiceoverRestoreAttempts = new Set();
    let voiceoverRestoreTimer = null;
    let voiceoverRestoreMedia = null;

    function voiceoverMemoryKey() {
        if (isExtensionPageContext()) return null;
        let scope = readFrameTitleScope();
        if (!scope) {
            const kp = new URLSearchParams(window.location.search).get('kp');
            scope = /^\d{1,12}$/.test(kp || '') ? `${window.location.pathname}kp${kp}` : '';
        }
        return scope ? VOICEOVER_MEMORY_PREFIX + scope.replace(/\W/g, '_') : null;
    }

    function readRememberedVoiceover() {
        // «Запомнить выбор» turned off for this title on the film page.
        if (hostRememberChoice?.enabled === false) return null;
        const key = voiceoverMemoryKey();
        if (!key) return null;
        try { return localStorage.getItem(key) || null; } catch { return null; }
    }

    function rememberVoiceover(name) {
        const key = voiceoverMemoryKey();
        const clean = cleanVoiceoverName(name);
        if (!key || !clean || hostRememberChoice?.enabled === false) return;
        try { localStorage.setItem(key, clean); } catch { /* The choice is not kept. */ }
    }

    function restoreRememberedVoiceover(exclusionContainer) {
        if (currentVoiceoverOptions.length < 2) return;
        const saved = readRememberedVoiceover();
        if (!saved) return;
        const wanted = voiceoverIdentity(saved);
        const find = () => currentVoiceoverOptions.find(opt => voiceoverIdentity(opt.name) === wanted);
        const option = find();
        if (!option || option.isActive) return;
        // Once per title and episode in this frame: a viewer who picks another dub afterwards keeps it.
        const attempt = `${voiceoverMemoryKey()}|${readAllplayMenuKey() || ''}`;
        if (voiceoverRestoreAttempts.has(attempt)) return;
        const media = permanentVideo || findContentVideo();
        if (!media) return;
        const apply = () => {
            clearTimeout(voiceoverRestoreTimer);
            voiceoverRestoreTimer = null;
            if (voiceoverRestoreAttempts.has(attempt)) return;
            // The host is still moving the frame to its episode: press the dub after that.
            if (nativeSelectionOperation || broadcastState?.selectionReady === false) {
                voiceoverRestoreTimer = setTimeout(apply, 2000);
                return;
            }
            const current = find();
            if (!current || current.isActive) return;
            voiceoverRestoreAttempts.add(attempt);
            if (activateVoiceoverOption(current, exclusionContainer)) {
                console.info('[MovieExtension] Restored the chosen voiceover', { name: current.name });
            }
        };
        if (!media.paused && media.readyState >= 2) {
            apply();
            return;
        }
        if (voiceoverRestoreMedia === media) return;
        voiceoverRestoreMedia = media;
        media.addEventListener('playing', () => {
            if (voiceoverRestoreMedia === media) voiceoverRestoreMedia = null;
            // The provider may have rebuilt its list by now.
            findAndRenderVoiceovers(null, exclusionContainer);
        }, { once: true });
    }

    // A provider can build its dub menu after the film starts.
    document.addEventListener('playing', event => {
        const media = permanentVideo || findContentVideo();
        if (!media || event.target !== media || !readRememberedVoiceover()) return;
        setTimeout(() => findAndRenderVoiceovers(null, activeWrapper), 500);
    }, true);

    // Inside provider frames the embed path names the title, except in Allplay frames: they
    // all sit at "/" and name it in token_movie. Cinemar (PlayerJS) adds a token that
    // changes on every load (/embed/28717/+Njc0…), which is left out. Empty: no safe key.
    function readFrameTitleScope() {
        const { pathname, search } = window.location;
        const token = new URLSearchParams(search).get('token_movie');
        if (token) return `${pathname}${token}`;
        const path = pathname.replace(/\/\+[^/]*/g, '');
        return !path || path === '/' ? '' : path;
    }

    // REMOVED renderInternalVoiceoverSelector

    function observePlayerContainer() {
        const nextRoot = getPlayerObservationRoot();
        if (!nextRoot) return false;
        if (observerRoot === nextRoot) return true;
        observer?.disconnect?.();
        observerRoot = nextRoot;
        observer.observe(observerRoot, {
            attributes: true,
            attributeFilter: ['class', 'aria-selected', 'src'],
            childList: true,
            subtree: true
        });
        return true;
    }

    function startPlayerObservation(attempt = 0) {
        installNativeSelectionObserver();
        reportProviderContentError();
        if (observePlayerContainer()) {
            replacePlayer();
            return;
        }
        if (attempt < MAX_ATTEMPTS) {
            setTimeout(() => startPlayerObservation(attempt + 1), 100);
        }
    }

    // Observe only the concrete player subtree. Mutations elsewhere in the page
    // cannot trigger a player replacement.
    observer = new MutationObserver((mutations) => {
        if (!mutationsWithinRoot(mutations, observerRoot)) return;
        const nativePickerMutation = mutations.some(mutation => {
            const target = mutation.target?.closest?.('div[class*="dropdown_"], div[class*="list_"]');
            return Boolean(target);
        });
        if (nativePickerMutation) {
            scheduleNativeProviderSelectionReport('native-mutation');
        }
        if (activeWrapper && !document.contains(activeWrapper)) {
            teardownActiveWrapper();
            showProviderCover();
        }
        if (permanentVideo && !document.contains(permanentVideo)) {
            closeNightAudio(permanentVideo);
            setPermanentVideo(null);
            activeWrapper = null;
        }
        if (permanentVideo && !mutations.some(needsPlayerReconciliation)) return;
        // One adoption path owns initial mounts and provider source changes.
        // Never copy an arbitrary added video's URL into the current movie:
        // it may be an advert, and a blob's MSE owner must stay with its element.
        replacePlayer();
    });

    // HLS attaches a source after insertion. Mount controls without relying on a
    // later unrelated DOM mutation; retain the same video/primary HLS owner.
    const mountReadyVideo = event => {
        if (event.target?.tagName !== 'VIDEO' || event.target.dataset.ghost === 'true') return;
        if (!isExtensionNativeVideo(event.target) && event.target !== findContentVideo()) return;
        replacePlayer();
    };
    document.addEventListener('extension-player-source-ready', mountReadyVideo);
    document.addEventListener('loadedmetadata', mountReadyVideo, true);
    // Allplay builds its stream in a new <video> that replaces the one under observation, and
    // loads no metadata before a start, which only our player asks for. Its first `loadstart`
    // is the sign; a later element (the next episode) is adopted at its metadata as before.
    document.addEventListener('loadstart', event => {
        if (!isProviderFrame() || (permanentVideo && document.contains(permanentVideo))) return;
        mountReadyVideo(event);
        if (!observerRoot?.isConnected) observePlayerContainer();
    }, true);
    
    showProviderCover();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            scheduleProviderContentErrorCheck();
            startPlayerObservation();
        }, { once: true });
    } else {
        scheduleProviderContentErrorCheck();
        // Let the owned classic dependencies and document-end bootstrap settle
        // before mounting a video that already has a source.
        Promise.resolve().then(() => startPlayerObservation());
    }



    // Listen for messages from parent extension
    window.addEventListener('message', (event) => {
        if (!isTrustedHostMessage(event)) return;
        
        if (event.data.type === 'PAUSE') {
            console.log('[MovieExtension] Received PAUSE command from parent');
            const video = permanentVideo || document.querySelector('video');
            if (video) {
                if (!video.paused) {
                    video.pause();
                    console.log('[MovieExtension] Video paused by command');
                } else {
                    console.log('[MovieExtension] Video already paused');
                }
                
                // Send confirmation back to parent
                if (event.source) {
                    event.source.postMessage({ type: 'PAUSED_CONFIRMATION' }, event.origin);
                }
            } else {
                 console.warn('[MovieExtension] No video element found to pause');
            }
        } else if (event.data.type === 'PLAYER_START') {
            resetPlaybackStartReport();
            if (providerCover) armProviderCover();
            startProviderVideo();
        } else if (event.data.type === 'RESTORE_PROGRESS') {
            requestHostResume(event.data);
        } else if (event.data.type === 'PLAYER_RESTART') {
            requestHostRestart(event.data);
        }
    });

    // ─── Canonical resume (RESTORE_PROGRESS) ──────────────────────────────
    // The host's position (ProgressService, cloud-synced) for this title. Frames whose
    // address names no title (Venom's `/?kp=` for Ex-FS) keep no local position, so this
    // is their only resume. It seeks the content video once, only while its media shows
    // the requested episode, before the viewer has watched 20 s of it, and when the local
    // resume has not already put it within 20 s of the place.
    const HOST_RESUME_WINDOW_MS = 180000; // the adverts before the film come out of it
    const HOST_RESUME_REWIND_S = 10;

    const readFrameEpisode = () => {
        const native = readNativeProviderSelection();
        if (native) return native;
        const [seasonNumber, episodeNumber] = String(readAllplayMenuKey() || '').split(':').map(Number);
        return seasonNumber > 0 && episodeNumber > 0 ? { seasonNumber, episodeNumber } : readAddressEpisode();
    };
    // A player that starts from a place of its own has `played` reach from 0 to that place at once,
    // so no more counts than the time since the media loaded.
    const mediaLoadedAt = new WeakMap();
    document.addEventListener('loadedmetadata', event => mediaLoadedAt.set(event.target, performance.now()), true);
    const playedSeconds = media => {
        let total = 0;
        try {
            for (let index = 0; index < media.played.length; index += 1) {
                total += media.played.end(index) - media.played.start(index);
            }
        } catch { /* no played ranges yet */ }
        const sinceLoaded = (performance.now() - (mediaLoadedAt.get(media) || 0)) / 1000;
        return Math.min(total, sinceLoaded * Math.max(1, media.playbackRate || 1));
    };

    function applyHostResume(media = permanentVideo || findContentVideo()) {
        const request = hostResumeRequest;
        if (!request || !media || broadcastState) return false;
        if (Date.now() > request.expiresAt) {
            hostResumeRequest = null;
            return false;
        }
        const duration = Number(media.duration);
        // Adverts are short; the content video's metadata is awaited.
        if (media.readyState < 1 || !Number.isFinite(duration) || duration < 90) return false;
        if (request.seasonNumber != null && request.episodeNumber != null) {
            const shown = readFrameEpisode();
            if (!shown || shown.seasonNumber !== request.seasonNumber
                || shown.episodeNumber !== request.episodeNumber) return false;
        }
        hostResumeRequest = null;
        hostPlacedSrc = media.currentSrc || null;
        const target = Math.max(0, request.timestamp - HOST_RESUME_REWIND_S);
        if (target >= duration - 30 || playedSeconds(media) > 20
            || Math.abs((Number(media.currentTime) || 0) - target) <= 20) return false;
        try {
            media.currentTime = target;
        } catch {
            return false;
        }
        console.info('[MovieExtension] Resumed at the saved position', { target: Math.floor(target) });
        postToHost({ type: 'PLAYER_RESUMED', timestamp: Math.floor(target) });
        return true;
    }

    function requestHostResume(data) {
        const timestamp = Math.floor(Number(data?.timestamp) || 0);
        if (timestamp <= 0) return;
        if (hostRestartRequest && Date.now() <= hostRestartRequest.expiresAt) return;
        const number = value => {
            const parsed = readNativeSelectionNumber(value);
            return parsed > 0 ? parsed : null;
        };
        hostResumeRequest = {
            timestamp,
            seasonNumber: number(data.seasonNumber ?? data.season),
            episodeNumber: number(data.episodeNumber ?? data.episode),
            expiresAt: Date.now() + HOST_RESUME_WINDOW_MS
        };
        applyHostResume();
    }

    // ─── «С начала» (PLAYER_RESTART) ──────────────────────────────────────
    // The host's «С начала» (the hero button, or the resume hint over the player): the
    // content video goes to 0 once its media shows the named episode, its local saved
    // position is dropped, and no resume (local or RESTORE_PROGRESS) runs while the
    // request lasts. Sent before PLAYER_START, or to a player already playing.
    const HOST_RESTART_WINDOW_MS = HOST_RESUME_WINDOW_MS;

    function applyHostRestart(media = permanentVideo || findContentVideo()) {
        const request = hostRestartRequest;
        if (!request || request.applied || !media || broadcastState) return false;
        if (Date.now() > request.expiresAt) {
            hostRestartRequest = null;
            return false;
        }
        const duration = Number(media.duration);
        if (media.readyState < 1 || !Number.isFinite(duration) || duration < MIN_CONTENT_DURATION_S) return false;
        if (request.seasonNumber != null && request.episodeNumber != null) {
            const shown = readFrameEpisode();
            if (shown && (shown.seasonNumber !== request.seasonNumber
                || shown.episodeNumber !== request.episodeNumber)) return false;
        }
        request.applied = true;
        if ((Number(media.currentTime) || 0) > 1) {
            try {
                media.currentTime = 0;
            } catch {
                request.applied = false;
                return false;
            }
        }
        console.info('[MovieExtension] Started over at the host page request');
        return true;
    }

    function requestHostRestart(data) {
        if (broadcastState) return;
        const number = value => {
            const parsed = readNativeSelectionNumber(value);
            return parsed > 0 ? parsed : null;
        };
        hostResumeRequest = null;
        hostRestartRequest = {
            seasonNumber: number(data?.seasonNumber),
            episodeNumber: number(data?.episodeNumber),
            expiresAt: Date.now() + HOST_RESTART_WINDOW_MS,
            applied: false
        };
        applyHostRestart();
    }

    // A provider (Venom, Allplay) can build the content media after the request
    // arrived, or load the requested episode's media only after the host moved it.
    const onHostResumeMedia = event => {
        if ((!hostResumeRequest && !hostRestartRequest) || event.target?.tagName !== 'VIDEO') return;
        const media = permanentVideo || findContentVideo();
        if (event.target !== media) return;
        // After the video's own listeners: the place this frame kept (trackLocalProgress) is put
        // back by the same event, and the host's has the last word.
        setTimeout(() => {
            if (media !== (permanentVideo || findContentVideo())) return;
            if (hostRestartRequest) applyHostRestart(media);
            else applyHostResume(media);
        });
    };
    ['loadedmetadata', 'durationchange', 'playing'].forEach(type => {
        document.addEventListener(type, onHostResumeMedia, true);
    });

    // Tells the host page that the extension's player is in this frame (BaseParserService).
    if (!isExtensionPageContext()) postToHost({ type: 'PLAYER_FRAME_HELLO' });

    let cancelProviderStart = null;

    /**
     * The seasons Allplay's menus list, with the active one and its episodes, or null
     * outside Allplay. Its numbering is its own: «Магическая битва» has 3 seasons here
     * while the catalogue puts 59 episodes in one.
     */
    function readAllplayLayout() {
        const numbers = type => Array.from(document.querySelectorAll(`[data-select="${type}"] .select__drop-item`))
            .map(item => Number(item.getAttribute('data-id')) || readNativeSelectionNumber(item.textContent))
            .filter((number, index, list) => Number.isInteger(number) && number > 0 && list.indexOf(number) === index);
        const seasons = numbers('seasonType1');
        const episodes = numbers('episodeType1');
        const active = document.querySelector('[data-select="seasonType1"] .select__drop-item.active');
        const seasonNumber = Number(active?.getAttribute('data-id')) || readNativeSelectionNumber(active?.textContent);
        if (!seasons.length || !episodes.length || !seasons.includes(seasonNumber)) return null;
        return { seasons: seasons.sort((a, b) => a - b), seasonNumber, episodeCount: Math.max(...episodes) };
    }

    let lastProviderLayoutSignature = null;
    /** Tells the host the provider's own season list and the loaded season's length. */
    function reportProviderEpisodeLayout() {
        if (broadcastState) return;
        const layout = readAllplayLayout();
        const signature = layout ? JSON.stringify(layout) : null;
        if (!layout || signature === lastProviderLayoutSignature) return;
        lastProviderLayoutSignature = signature;
        postToHost({ type: 'PROVIDER_EPISODE_LAYOUT', ...layout });
    }

    /** The episode Allplay's menus mark now, as `season:episode`, or null outside Allplay. */
    function readAllplayMenuKey() {
        const label = type => document.querySelector(`[data-select="${type}"] .select__drop-item.active`)?.textContent;
        const seasonNumber = readNativeSelectionNumber(label('seasonType1'));
        const episodeNumber = readNativeSelectionNumber(label('episodeType1'));
        return seasonNumber && episodeNumber ? selectionKey({ seasonNumber, episodeNumber }) : null;
    }

    // On another episode Allplay pauses the element it leaves and builds a new one, which
    // waits for its own play control. Played again, the old element resumed the episode
    // being left and counted as started, and the new one stayed on its 0:00 / 0:01
    // placeholder. The old element is known by the episode it was loaded with.
    const isLeavingAllplayEpisode = video => {
        const loaded = video?.mreLoadedMenuKey;
        const current = loaded ? readAllplayMenuKey() : null;
        return Boolean(current && loaded !== current);
    };
    const findNextAllplayVideo = () => Array.from(document.querySelectorAll('video.allplay__video'))
        .find(item => item !== permanentVideo && !item.closest('.native-player-wrapper')
            && (item.src || item.currentSrc)) || null;

    /**
     * A provider's player fetches nothing until its video is told to play, and a source
     * it is still swapping cancels a play() in flight, so this asks until the video runs.
     * It stops at a refusal, which leaves the play button as any blocked autoplay does,
     * and when the viewer touches the player.
     */
    function startProviderVideo() {
        cancelProviderStart?.();
        const deadline = Date.now() + PROVIDER_START_LIMIT_MS;
        let timer = null;
        const cancel = () => {
            clearTimeout(timer);
            window.removeEventListener('pointerdown', cancel, true);
            window.removeEventListener('keydown', cancel, true);
            if (cancelProviderStart === cancel) cancelProviderStart = null;
        };
        cancelProviderStart = cancel;
        window.addEventListener('pointerdown', cancel, true);
        window.addEventListener('keydown', cancel, true);
        const attempt = () => {
            const video = findNextAllplayVideo() || permanentVideo || document.querySelector('video');
            const leaving = isLeavingAllplayEpisode(video);
            if ((video && !leaving && !video.paused && video.readyState >= 2) || Date.now() >= deadline) {
                cancel();
                return;
            }
            timer = setTimeout(attempt, PROVIDER_START_RETRY_MS);
            if (!video?.paused || leaving) return;
            // A new Allplay element is not adopted yet, so its play() is not routed to the
            // provider's control until it is bridged here.
            bridgeProviderPlayStart(video);
            tryPlay(video).catch(error => { if (error?.name === 'NotAllowedError') cancel(); });
        };
        attempt();
    }

})();


// ─── GHOST PLAYER CLASS ───
