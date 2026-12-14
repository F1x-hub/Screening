// Updates come first and on their own: whatever else fails to load, the
// worker can still install the version that fixes it.
try {
    importScripts('../../hub/hub-client.js');
    importScripts('../shared/config/hubChannel.js');
    importScripts('../shared/services/HubUpdates.js');
    HubUpdates.start();
} catch (e) {
    console.error('[Update] Extension Hub client failed to start:', e);
}

try {
    importScripts('../shared/utils/IconUtils.js');
    importScripts('../shared/config/spotify.config.js');
    importScripts('../shared/config/theNumbersMappings.js');
    importScripts('../shared/services/TheNumbersService.js');
    importScripts('../shared/services/WhatsNewService.js');
    importScripts('../shared/services/WhatsNewPlaybackService.js');
    importScripts('../shared/services/KinopoiskGraphqlService.js');
    importScripts('../shared/services/ExternalRatingSync.js');
    importScripts('../shared/services/player/HdrezkaProtocol.js');
    importScripts('../shared/services/player/HdrezkaSessionService.js');
    importScripts('calendarReminders.js');
} catch (e) {
    console.error('Failed to import scripts:', e);
}

// Calendar reminders: one daily alarm and a notification on the release day.
if (typeof CalendarReminders !== 'undefined') {
    CalendarReminders.register(chrome);
}

// Capture uncaught service-worker errors into chrome.storage.local so any open
// extension page running TelemetryService drains and reports them to Firestore.
(function registerBackgroundTelemetry() {
    const BG_QUEUE_KEY = 'telemetryBgQueueV1';
    const MAX_ITEMS = 10;
    const EXT_RE = /chrome-extension:\/\/[a-z]{32}\//gi;
    const SECRET_RE = /([?&](?:api_key|token|auth|key|access_token|signature|sig|alt)=)[^&#]*/gi;
    const clean = (value, max) => String(value || '')
        .replace(SECRET_RE, '$1[redacted]')
        .replace(EXT_RE, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);

    function recordBgError(subType, message, stack, filename) {
        if (!chrome?.storage?.local) return;
        const entry = {
            target: clean(filename || 'background.js', 120) || 'background.js',
            reason: subType === 'unhandledrejection' ? 'unhandled-rejection' : 'uncaught-error',
            subType: 'background',
            detail: clean(message || 'Background error', 240),
            stack: clean(stack || '', 400)
        };
        chrome.storage.local.get(BG_QUEUE_KEY).then(stored => {
            const list = Array.isArray(stored?.[BG_QUEUE_KEY]) ? stored[BG_QUEUE_KEY] : [];
            if (list.length >= MAX_ITEMS) return;
            list.push(entry);
            return chrome.storage.local.set({ [BG_QUEUE_KEY]: list });
        }).catch(() => {});
    }

    self.addEventListener('error', (event) => {
        if (!event?.message) return;
        recordBgError('error', event.message, event.error?.stack, event.filename);
    });
    self.addEventListener('unhandledrejection', (event) => {
        const reason = event?.reason;
        if (reason?.name === 'AbortError') return;
        const msg = typeof reason === 'string' ? reason : (reason?.message || String(reason || 'Unhandled rejection'));
        recordBgError('unhandledrejection', msg, reason?.stack, 'background.js');
    });
})();

// Hidden HTML discovery is separate from the closed CDN resolver. Only the
// provider homepage, embedded by this extension, needs its X-Frame-Options
// removed; other pages, CSP, origins and playback policies are unchanged.
let _hdrezkaOffscreenInFlight = 0;

if (typeof HdrezkaSiteSessionCoordinator !== 'undefined') {
    let hdrezkaFrameRule;
    const hdrezkaSiteSession = new HdrezkaSiteSessionCoordinator(chrome, async (action, input) => {
        if (!hdrezkaFrameRule) {
            hdrezkaFrameRule = chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [5070], addRules: [{
                id: 5070, priority: 1,
                action: { type: 'modifyHeaders', responseHeaders: [{ header: 'x-frame-options', operation: 'remove' }] },
                condition: { regexFilter: '^https://hdrezka\\.co/(#movielist-hdrezka=[a-f0-9]+)?$', initiatorDomains: [chrome.runtime.id], resourceTypes: ['sub_frame'] }
            }] }).catch(error => { hdrezkaFrameRule = null; throw error; });
        }
        await hdrezkaFrameRule;
        cancelOffscreenIdleClose();
        _hdrezkaOffscreenInFlight += 1;
        try {
            await ensureOffscreen();
            return await chrome.runtime.sendMessage({ type: 'HDREZKA_OFFSCREEN_REQUEST', target: 'offscreen-hdrezka', action, input });
        } finally {
            _hdrezkaOffscreenInFlight = Math.max(0, _hdrezkaOffscreenInFlight - 1);
            if (_hdrezkaOffscreenInFlight === 0) scheduleOffscreenIdleClose();
        }
    });
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (!['HDREZKA_SITE_REQUEST', 'HDREZKA_OPEN_SITE'].includes(message?.type)) return false;
        hdrezkaSiteSession.handleMessage(message, sender).then(sendResponse);
        return true;
    });
}

// External rating sync (IMDb, Kinopoisk): settings toggles, session detection
// and per-provider retry queues.
const externalRatingSyncs = typeof ExternalRatingSync !== 'undefined'
    ? { imdb: new ImdbRatingSync(), kinopoisk: new KinopoiskRatingSync() }
    : null;

if (externalRatingSyncs) {
    const providers = Object.values(externalRatingSyncs);
    void KinopoiskRatingSync.installRequestRules().catch(error => console.warn('[Rating sync] Kinopoisk request rule failed:', error));
    const forProvider = (message) => {
        const provider = externalRatingSyncs[message?.provider];
        if (!provider) throw new Error('Unknown integration provider');
        return provider;
    };
    const handlers = {
        EXTERNAL_SYNC_RATING: async (message) => {
            const results = await Promise.all(providers.map(provider => provider.sync(message)
                .catch(error => ({ status: 'failed', reason: error.message }))));
            return Object.fromEntries(providers.map((provider, index) => [provider.keys.PROVIDER, results[index]]));
        },
        INTEGRATION_STATUS: async message => forProvider(message).getStatus(),
        INTEGRATION_CONNECT: async message => forProvider(message).connect(),
        INTEGRATION_DISCONNECT: async message => forProvider(message).disconnect()
    };

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        const handler = handlers[message?.type];
        if (!handler) return false;
        // Only extension pages may drive the integrations, never content scripts on sites.
        if (sender.id !== chrome.runtime.id || sender.tab?.url && !sender.tab.url.startsWith(chrome.runtime.getURL(''))) {
            sendResponse({ status: 'failed', reason: 'forbidden' });
            return false;
        }
        handler(message).then(sendResponse).catch(error => sendResponse({ status: 'failed', reason: error.message }));
        return true;
    });
    chrome.cookies?.onChanged.addListener(changeInfo => {
        for (const provider of providers) {
            void provider.handleCookieChange(changeInfo).catch(error => console.warn('[Rating sync] Session check failed:', error));
        }
    });
    chrome.alarms.onAlarm.addListener(alarm => {
        const provider = providers.find(item => item.keys.RETRY_ALARM === alarm.name);
        if (provider) void provider.flushQueue().catch(error => console.warn('[Rating sync] Retry failed:', error));
    });
}

const RETIRED_RATINGS_CACHE_NAME = 'ratings-sphere-posters-v2';

async function removeRetiredRatingsPosterCache() {
    if (typeof caches === 'undefined') return;

    try {
        const deleted = await caches.delete(RETIRED_RATINGS_CACHE_NAME);
        if (deleted) {
            console.info('[Ratings] Removed retired poster cache');
        }
    } catch (error) {
        console.warn('[Ratings] Failed to remove retired poster cache:', error);
    }
}

void removeRetiredRatingsPosterCache();

// Uploaded collection icons were removed; their local history (up to 50 data
// URLs of 128px pictures) has nothing left to read it. Since 1.2.8 the history
// was written under the key "undefined" because its key name was lost, so that
// key goes too, but only while it holds nothing except icon pictures.
const RETIRED_COLLECTION_ICON_HISTORY_KEY = 'savedCustomIcons';
const MISNAMED_COLLECTION_ICON_HISTORY_KEY = 'undefined';

async function removeRetiredCollectionIconHistory() {
    try {
        const stored = await chrome.storage.local.get(MISNAMED_COLLECTION_ICON_HISTORY_KEY);
        const misnamed = stored[MISNAMED_COLLECTION_ICON_HISTORY_KEY];
        const isIconHistory = Array.isArray(misnamed)
            && misnamed.every(icon => typeof icon === 'string' && /^(?:data:image\/|https:\/\/firebasestorage\.googleapis\.com\/)/.test(icon));
        await chrome.storage.local.remove(isIconHistory
            ? [RETIRED_COLLECTION_ICON_HISTORY_KEY, MISNAMED_COLLECTION_ICON_HISTORY_KEY]
            : RETIRED_COLLECTION_ICON_HISTORY_KEY);
    } catch (error) {
        console.warn('[Collections] Failed to remove retired icon history:', error);
    }
}

void removeRetiredCollectionIconHistory();

// Remove dead legacy cache versions and trim previously unbounded per-item caches once per schema sweep.
const STORAGE_GC_MARKER_KEY = 'storageGcSweepVersion';
const STORAGE_GC_VERSION = 1;
const LEGACY_STORAGE_KEY_RE = /^(?:catalog_page_v[1-3]_|catalog_page_index_v[1-3]$|home_kp_html_mapping_v[1-4]$|home_discovery_cache_v1[0-5](?:_|$)|movie_card_ratings_v[1-3]$|ratings_sphere_poster_cache_meta_v1$|person_details_v[1-2]_|kp_movie_poster_html_v[1-2]_|the_numbers_box_office_v1_|tmdb_kp_mapping_cache_v1$)/;

async function runStorageGarbageCollection() {
    const storage = chrome?.storage?.local;
    if (!storage?.get || !storage?.remove || typeof storage.getKeys !== 'function') return;
    try {
        const marker = await storage.get(STORAGE_GC_MARKER_KEY);
        if (marker?.[STORAGE_GC_MARKER_KEY] === STORAGE_GC_VERSION) return;

        const allKeys = await storage.getKeys();
        const legacyKeys = allKeys.filter(key => LEGACY_STORAGE_KEY_RE.test(key));
        if (legacyKeys.length > 0) {
            await storage.remove(legacyKeys);
        }

        const trimPrefix = async (prefix, maxEntries, indexKey, readTimestamp) => {
            const matching = allKeys.filter(key => key.startsWith(prefix));
            if (matching.length <= maxEntries) return;
            const stamped = [];
            for (let i = 0; i < matching.length; i += 100) {
                const slice = matching.slice(i, i + 100);
                const batch = await storage.get(slice);
                for (const key of slice) {
                    stamped.push({ key, ts: readTimestamp(batch?.[key]) });
                }
            }
            stamped.sort((a, b) => a.ts - b.ts);
            const drop = stamped.slice(0, stamped.length - maxEntries).map(item => item.key);
            const keep = stamped.slice(stamped.length - maxEntries).map(item => item.key);
            if (drop.length > 0) await storage.remove(drop);
            if (indexKey) await storage.set({ [indexKey]: keep });
        };

        await trimPrefix('local_movie_cache_', 120, 'local_movie_cache_index_v1',
            val => new Date(val?.lastUpdated || 0).getTime() || Number(val?.timestamp) || 0);
        await trimPrefix('slim_movie_', 400, 'slim_movie_index_v1',
            val => Number(val?.fetchedAt) || 0);
        await trimPrefix('kp_movie_poster_html_v3_', 250, 'kp_movie_poster_html_index_v3',
            val => Number(val?.timestamp) || 0);
        await trimPrefix('the_numbers_box_office_v2_', 80, 'the_numbers_cache_index_v1',
            val => Number(val?.fetchedAt || val?.timestamp) || 0);

        await storage.set({ [STORAGE_GC_MARKER_KEY]: STORAGE_GC_VERSION });
        console.info(`[StorageGC] Cleaned ${legacyKeys.length} legacy keys and enforced cache bounds.`);
    } catch (error) {
        console.warn('[StorageGC] Storage cleanup skipped:', error);
    }
}

void runStorageGarbageCollection();

chrome.runtime.onInstalled.addListener((details) => {
    // Capture the update baseline independently of native activation confirmation.
    if (typeof WhatsNewService !== 'undefined') {
        void new WhatsNewService().observeInstallation(details).catch(error => console.warn('[WhatsNew] Installation state failed:', error));
    }
    console.log('Movie Rating Extension installed');
    updateIconFromStorage();
    setupAuthCheckAlarm();
    setupTheNumbersRefreshAlarm();
});

chrome.runtime.onStartup.addListener(() => {
    updateIconFromStorage();
    setupAuthCheckAlarm();
    setupTheNumbersRefreshAlarm();
});

// Creating an alarm under a name it already has restarts its period, so a browser that is
// restarted every day would never reach the daily one: create only what is missing.
async function ensureAlarm(name, periodInMinutes) {
    try {
        if (!(await chrome.alarms.get(name))) await chrome.alarms.create(name, { periodInMinutes });
    } catch (error) {
        console.warn(`[Background] Could not set the ${name} alarm:`, error);
    }
}

function setupAuthCheckAlarm() {
    return ensureAlarm('authCheck', 60);
}

function setupTheNumbersRefreshAlarm() {
    return ensureAlarm('theNumbersRefresh', 24 * 60);
}

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'authCheck') {
        checkAuthToken().catch(error => console.warn('[Background] Auth token check failed:', error));
    } else if (alarm.name === 'theNumbersRefresh') {
        refreshTrackedTheNumbersMovies();
    }
});

async function refreshTrackedTheNumbersMovies() {
    if (typeof TheNumbersService !== 'function') return;
    try {
        const service = new TheNumbersService();
        const results = await service.refreshTrackedMovies();
        console.info('[TheNumbers] Daily refresh completed', results);
    } catch (error) {
        console.warn('[TheNumbers] Daily refresh failed:', error);
    }
}

// Listen for storage changes from other parts of the extension
chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName === 'local') {
        if (changes.toolbarScheme && typeof IconUtils !== 'undefined') {
            IconUtils.updateExtensionIcon(changes.toolbarScheme.newValue);
        }
        if (changes.animeRadioSource) {
            const newSource = changes.animeRadioSource.newValue;
            const STREAM_URLS = {
                anison: 'https://pool.anison.fm/AniSonFM(320)?nocache=' + Date.now(),
                radionami: 'https://relay.radionami.com/any-anime.ru'
            };
            if (newSource && STREAM_URLS[newSource]) {
                try {
                    const hasDoc = await chrome.offscreen.hasDocument();
                    if (hasDoc) {
                        await chrome.runtime.sendMessage({
                            type: 'RADIO_SET_SOURCE', 
                            streamUrl: STREAM_URLS[newSource],
                            target: 'offscreen-radio' 
                        });
                    }
                } catch (e) {
                    console.error('[Background] Failed to update radio source:', e);
                }
            }
        }
    }
});

function updateIconFromStorage() {
    chrome.storage.local.get(['toolbarScheme', 'theme'], (result) => {
        if (typeof IconUtils !== 'undefined') {
            // `theme` is what older versions kept, until the first page reports the browser's mode.
            IconUtils.updateExtensionIcon(result.toolbarScheme || result.theme || 'dark');
        }
    });
}



async function getIdToken() {
    // Awaited, not a callback: a failed storage read must reject, or the page that asked for the
    // token waits until the worker dies.
    const result = await chrome.storage.local.get(['user', 'authToken', 'authTokenExpiry', 'tokenValidationTimestamp', 'refreshToken']);
    if (!result?.user?.uid) throw new Error('User not authenticated');

    // Check if token validation is still valid (less than 24 hours)
    const TOKEN_VALIDATION_TTL = 24 * 60 * 60 * 1000; // 24 hours
    const validationValid = result.tokenValidationTimestamp &&
                           (Date.now() - result.tokenValidationTimestamp) < TOKEN_VALIDATION_TTL;

    // A cached token that is still valid and recently validated is used as is.
    if (result.authToken && result.authTokenExpiry && validationValid && Date.now() < result.authTokenExpiry) {
        return result.authToken;
    }

    // If we have a refresh token, try to refresh it
    if (result.refreshToken) {
        console.log('[Background] Token expired or validation needed, attempting refresh...');
        try {
            return await refreshAuthToken(result.refreshToken);
        } catch (err) {
            console.error('[Background] Token refresh failed:', err);
            throw new Error('Token expired and refresh failed. Please open the extension popup.', { cause: err });
        }
    }

    // Token expired, validation expired, or doesn't exist: the popup has to sign in again.
    throw new Error('Token expired or validation expired. Please open the extension popup to refresh authentication.');
}

async function checkAuthToken() {
    console.log('[Background] Checking auth token status...');
    const result = await chrome.storage.local.get(['user', 'authToken', 'authTokenExpiry', 'tokenValidationTimestamp', 'refreshToken']);
    if (!result?.user || !result.refreshToken) {
        console.log('[Background] No user or refresh token found, skipping check');
        return;
    }

    const now = Date.now();

    // Check if token is expired or about to expire
    const isExpired = !result.authTokenExpiry || now >= result.authTokenExpiry;
    const isAboutToExpire = result.authTokenExpiry && (result.authTokenExpiry - now < 5 * 60 * 1000);

    // Also check validation timestamp (24h)
    const TOKEN_VALIDATION_TTL = 24 * 60 * 60 * 1000;
    const isValidationOld = !result.tokenValidationTimestamp || (now - result.tokenValidationTimestamp > TOKEN_VALIDATION_TTL - 60 * 60 * 1000); // Refresh 1h before validation expiry

    if (isExpired || isAboutToExpire || isValidationOld) {
        console.log('[Background] Token needs refresh. Expired:', isExpired, 'About to expire:', isAboutToExpire, 'Validation old:', isValidationOld);
        try {
            await refreshAuthToken(result.refreshToken);
        } catch (error) {
            console.error('[Background] Scheduled token refresh failed:', error);
        }
    } else {
        console.log('[Background] Token is valid and fresh');
    }
}

async function refreshAuthToken(refreshToken) {
    const API_KEY = 'AIzaSyC6PI4cBRzn6KLVJ6ikensKus6LaulabO4'; // From firestore.js
    const url = `https://securetoken.googleapis.com/v1/token?key=${API_KEY}`;
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: `grant_type=refresh_token&refresh_token=${refreshToken}`
    });

    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error ? error.error.message : 'Token refresh failed');
    }

    const data = await response.json();
    const now = Date.now();
    
    // Update storage
    const updates = {
        authToken: data.id_token,
        authTokenExpiry: now + (parseInt(data.expires_in) * 1000),
        tokenValidationTimestamp: now, // We just validated it with server
        refreshToken: data.refresh_token // Update refresh token if it changed
    };

    await chrome.storage.local.set(updates);
    console.log('[Background] Token successfully refreshed via REST API');
    
    return data.id_token;
}

chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    // A message that is not an object has no type: let it fall through every branch.
    const message = rawMessage && typeof rawMessage === 'object' ? rawMessage : {};
    if (message.type === 'WHATS_NEW_PLAYBACK_SAFE') {
        if (sender.id !== chrome.runtime.id || typeof WhatsNewPlaybackService === 'undefined') {
            sendResponse({ safe: false });
            return;
        }
        WhatsNewPlaybackService.inspect(chrome, sender.tab?.id).then(sendResponse).catch(() => sendResponse({ safe: false }));
        return true;
    }
    if (message.action === 'getWatchlistByStatus') {
        (async () => {
            try {
                const userRes = await chrome.storage.local.get(['user']);
                const userId = userRes.user?.uid;
                if (!userId) {
                    return { success: true, items: [] };
                }
                const cacheKey = `bookmarks_cache_${userId}`;
                const cached = await chrome.storage.local.get([cacheKey]);
                const bookmarkList = cached[cacheKey]?.bookmarks || cached[cacheKey];
                if (Array.isArray(bookmarkList)) {
                    const status = message.status || 'watching';
                    const items = bookmarkList.filter(item => item && (status === 'all' || item.status === status));
                    return { success: true, items };
                }
                return { success: true, items: [] };
            } catch (error) {
                console.warn('[Background] Error loading items by status:', error);
                return { success: false, error: error.message, items: [] };
            }
        })().then(sendResponse);
        return true;
    } else if (message.type === 'GET_ID_TOKEN') {
        getIdToken()
            .then(token => sendResponse({ success: true, token }))
            .catch(() => sendResponse({ success: false, error: 'AUTH_REQUIRED' }));
        return true;
    } else if (message.type === 'GET_SPOTIFY_TOKEN') {
        getSpotifyToken()
            .then(token => sendResponse({ success: true, token: token }))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    } else if (message.type === 'CHECK_BOT_STATUS') {
        fetch('https://movie-preview-bot.vercel.app/api/schedule')
            .then(res => sendResponse({ ok: res.ok }))
            .catch(() => sendResponse({ ok: false }));
        return true;
    } else if (message.type === 'SCHEDULE_ANNOUNCE') {
        // Only extension pages announce a screening, never a content script inside a site.
        if (sender.id !== chrome.runtime.id || sender.tab?.url && !sender.tab.url.startsWith(chrome.runtime.getURL(''))) {
            sendResponse({ success: false, error: 'forbidden' });
            return false;
        }
        fetch('https://movie-preview-bot.vercel.app/api/schedule', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': 'Bearer KJjiiuj132ag'
            },
            body: JSON.stringify({
                movie: message.movie,
                scheduledAt: message.scheduledAt,
                rawDateStr: message.rawDateStr,
                // Optional poster with the screening stamp: { data: base64, contentType }.
                ...(message.stampImage ? { stampImage: message.stampImage } : {})
            })
        })
        .then(async (res) => {
            const data = await res.json();
            sendResponse({ success: res.ok, error: data.error });
        })
        .catch(err => {
            sendResponse({ success: false, error: err.message });
        });
        return true;
    } else if (message.type === 'RADIO_GET_METADATA') {
        // Handle metadata fetch in background (not relay to offscreen)
        fetchAnisonMetadata()
            .then(meta => sendResponse(meta))
            .catch(err => {
                console.warn('[Background] Metadata fetch error:', err);
                sendResponse({ error: err.message });
            });
        return true;
    } else if (message.type === 'KINOPOISK_OFFSCREEN_SCRAPE') {
        // Coordinate browser-based search scraping via hidden offscreen iframe
        handleKinopoiskOffscreenScrape(message.query, message.timeoutMs || 8000, {
            requireRating: message.requireRating === true,
            requestKey: message.requestKey,
            traceId: message.traceId,
            priority: message.priority,
            sessionId: message.sessionId
        })
            .then(result => sendResponse(result))
            .catch(err => {
                console.warn('[Background] Offscreen scrape error:', err);
                sendResponse({ success: false, reason: err.message, items: [] });
        });
        return true;
    } else if (message.type === 'KINOPOISK_SIMILAR_OFFSCREEN') {
        // Parse the full Kinopoisk /like/ page in browser context without using API quota.
        handleKinopoiskSimilarOffscreen(message.kinopoiskId, message.timeoutMs || 8000, {
            mediaType: message.mediaType,
            queueDeadlineMs: message.queueDeadlineMs,
            requestKey: message.requestKey,
            traceId: message.traceId,
            priority: message.priority,
            sessionId: message.sessionId
        })
            .then(result => sendResponse(result))
            .catch(err => {
                console.warn('[Background] Similar movies offscreen scrape error:', err);
                sendResponse({ success: false, reason: err.message, items: [] });
            });
        return true;
    } else if (message.type === 'KINOPOISK_MOVIE_RATINGS_OFFSCREEN') {
        handleKinopoiskMoviePageRatingsOffscreen(message.kinopoiskId, message.timeoutMs || 8000, {
            mediaType: message.mediaType,
            requestKey: message.requestKey,
            priority: message.priority,
            sessionId: message.sessionId
        })
            .then(result => sendResponse(result))
            .catch(err => {
                console.warn('[Background] KP movie-page rating scrape error:', err);
                sendResponse({ success: false, reason: err.message, ratings: null });
            });
        return true;
    } else if (message.type === 'KINOPOISK_OFFSCREEN_CANCEL') {
        const cancelled = cancelSearchRequest({
            requestKey: message.requestKey || null,
            requestId: message.requestId || null
        });
        sendResponse({ success: cancelled });
        return false;
    } else if (message.type === 'KINOPOISK_OFFSCREEN_CANCEL_SESSION') {
        sendResponse({ success: true, cancelled: cancelSearchSession(message.sessionId) });
        return false;
    } else if (message.target === 'kinopoisk-search-coordinator') {
        // Message from content script running inside the scraper iframe
        const activeRequest = findActiveSearchRequest(message.requestId);
        debugTrace('[KinopoiskOffscreenTrace]', {
            traceId: activeRequest?.traceId || null,
            stage: 'content-script:result-received',
            requestId: message.requestId || null,
            type: message.type,
            itemCount: message.items?.length || 0
        });
        if (activeRequest && ['kinopoisk', 'kinopoisk-detail', 'kinopoisk-similar'].includes(activeRequest.provider)) {
            if (message.type === 'SCRAPE_RESULT_SUCCESS' || message.type === 'SCRAPE_SIMILAR_SUCCESS') {
                activeRequest.finish({ success: true, items: message.items || [] });
            } else if (message.type === 'SCRAPE_MOVIE_RATINGS_SUCCESS') {
                activeRequest.finish({ success: true, ratings: message.ratings || null });
            } else if (message.type === 'SCRAPE_RESULT_BLOCKED') {
                activeRequest.finish({ success: false, reason: message.reason || 'SCRAPE_BLOCKED_EVEN_WITH_SESSION', items: [] });
            } else {
                activeRequest.finish({ success: false, reason: message.reason || 'SCRAPE_TIMEOUT', items: [] });
            }
        } else if (message.requestId) {
            console.warn('[KinopoiskOffscreenTrace]', {
                stage: 'content-script:result-ignored',
                activeRequestIds: [..._activeSearchRequests.values()].map(item => item.requestId),
                receivedRequestId: message.requestId
            });
        }
        return false;
    } else if (message.target !== 'offscreen-radio' && message.type && message.type.startsWith('RADIO_')) {
        handleRadioCommand(message)
            .then(response => sendResponse(response))
            .catch(err => {
                console.warn('[Background] Radio relay error:', err);
                sendResponse({ error: err.message });
            });
        return true;
    }
});

// --- Offscreen Document Coordinator (Radio & Search Scraper) ---
let _offscreenPromise = null;
let _offscreenIdleTimer = null;
let _radioVolume = 0.8;
let _radioMuted = false;
let _radioStreamUrl = '';
const OFFSCREEN_IDLE_CLOSE_MS = 90_000;

function cancelOffscreenIdleClose() {
    if (_offscreenIdleTimer) {
        clearTimeout(_offscreenIdleTimer);
        _offscreenIdleTimer = null;
    }
}

function scheduleOffscreenIdleClose(delayMs = OFFSCREEN_IDLE_CLOSE_MS) {
    cancelOffscreenIdleClose();
    _offscreenIdleTimer = setTimeout(async () => {
        _offscreenIdleTimer = null;
        if (_activeSearchRequests.size > 0 || _searchQueue.length > 0 || _hdrezkaOffscreenInFlight > 0) return;
        try {
            const hasDoc = await chrome.offscreen.hasDocument();
            if (!hasDoc) return;
            // Release any idle hidden HDRezka frame even if radio keeps the offscreen document open.
            await chrome.runtime.sendMessage({ type: 'HDREZKA_OFFSCREEN_CLOSE', target: 'offscreen-hdrezka' }).catch(() => {});
            const state = await chrome.runtime.sendMessage({ type: 'RADIO_GET_STATE', target: 'offscreen-radio' }).catch(() => null);
            if (state?.isPlaying) return;
            if (_activeSearchRequests.size > 0 || _searchQueue.length > 0 || _hdrezkaOffscreenInFlight > 0) return;
            await chrome.offscreen.closeDocument();
        } catch {
            // Offscreen already closed or unavailable.
        }
    }, delayMs);
    _offscreenIdleTimer?.unref?.();
}

async function handleRadioCommand(message) {
    const hasDoc = await chrome.offscreen.hasDocument();
    if (message.type === 'RADIO_GET_STATE') {
        if (!hasDoc) {
            return { isPlaying: false, volume: _radioVolume, isMuted: _radioMuted, streamUrl: _radioStreamUrl };
        }
        return chrome.runtime.sendMessage({ ...message, target: 'offscreen-radio' });
    }
    if (message.type === 'RADIO_STOP') {
        if (!hasDoc) return { success: true };
        const res = await chrome.runtime.sendMessage({ ...message, target: 'offscreen-radio' });
        scheduleOffscreenIdleClose(15_000);
        return res;
    }
    if (message.type === 'RADIO_SET_VOLUME') {
        _radioVolume = Math.min(1, Math.max(0, Number(message.volume) || 0));
        if (!hasDoc) return { success: true };
        return chrome.runtime.sendMessage({ ...message, target: 'offscreen-radio' });
    }
    if (message.type === 'RADIO_SET_MUTED') {
        _radioMuted = Boolean(message.muted);
        if (!hasDoc) return { success: true };
        return chrome.runtime.sendMessage({ ...message, target: 'offscreen-radio' });
    }
    if (message.type === 'RADIO_SET_SOURCE') {
        _radioStreamUrl = message.streamUrl || '';
        if (!hasDoc) return { success: true, resumed: false };
        return chrome.runtime.sendMessage({ ...message, target: 'offscreen-radio' });
    }
    if (message.type === 'RADIO_PLAY') {
        cancelOffscreenIdleClose();
        if (message.streamUrl) _radioStreamUrl = message.streamUrl;
        await ensureOffscreen();
        return chrome.runtime.sendMessage({
            ...message,
            streamUrl: message.streamUrl || _radioStreamUrl,
            volume: _radioVolume,
            muted: _radioMuted,
            target: 'offscreen-radio'
        });
    }
    if (!hasDoc) return { success: false, error: 'Offscreen not active' };
    return chrome.runtime.sendMessage({ ...message, target: 'offscreen-radio' });
}
// Hidden Kinopoisk frames work in parallel: one page load no longer waits for
// the previous card's load. Two slots keep the request rate modest.
const SEARCH_FRAME_SLOTS = 2;
const _activeSearchRequests = new Map(); // slot -> request entry

function isActiveSearchRequest(entry) {
    return Boolean(entry) && Number.isInteger(entry.slot) && _activeSearchRequests.get(entry.slot) === entry;
}

/** The running request a scraper message belongs to (by requestId). */
function findActiveSearchRequest(requestId) {
    const active = [..._activeSearchRequests.values()];
    if (requestId) return active.find(item => item.requestId === requestId) || null;
    // Legacy messages without an ID are only attributable to a single request.
    return active.length === 1 ? active[0] : null;
}

function findFreeSearchSlot() {
    for (let slot = 0; slot < SEARCH_FRAME_SLOTS; slot += 1) {
        if (!_activeSearchRequests.has(slot)) return slot;
    }
    return -1;
}

// Offscreen search traces are diagnostics, enabled with
// chrome.storage.local.set({ movielistDebugTraces: true }). Warnings always log.
let _debugTracesEnabled = false;
chrome.storage?.local?.get?.(['movielistDebugTraces'], result => {
    _debugTracesEnabled = result?.movielistDebugTraces === true;
});
chrome.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === 'local' && changes.movielistDebugTraces) {
        _debugTracesEnabled = changes.movielistDebugTraces.newValue === true;
    }
});
function debugTrace(...args) {
    if (_debugTracesEnabled) console.info(...args);
}
const _searchQueue = [];
const _searchInFlight = new Map();
const _recentSearchResults = new Map();
let _searchSequence = 0;
const SEARCH_RESULT_CACHE_TTL_MS = 30_000;

const SEARCH_PRIORITY_WEIGHT = {
    'visible-identity': 100,
    'visible-ratings': 90,
    'below-viewport': 40,
    retry: 10
};

async function ensureOffscreen() {
    cancelOffscreenIdleClose();
    if (_offscreenPromise) return _offscreenPromise;
    _offscreenPromise = (async () => {
        try {
            const existing = await chrome.offscreen.hasDocument();
            if (!existing) {
                await chrome.offscreen.createDocument({
                    url: 'src/offscreen/offscreen.html',
                    reasons: ['AUDIO_PLAYBACK', 'DOM_SCRAPING', 'IFRAME_SCRIPTING'],
                    justification: 'Background audio playback and browser-context search scraping'
                });
            }
        } finally {
            _offscreenPromise = null;
        }
    })();
    return _offscreenPromise;
}

async function handleKinopoiskOffscreenScrape(query, timeoutMs = 8000, options = {}) {
    if (!query) return { success: false, reason: 'EMPTY_QUERY', items: [] };
    return enqueueSearchRequest({
        provider: 'kinopoisk',
        query,
        timeoutMs,
        requireRating: options.requireRating === true,
        requestKey: options.requestKey,
        traceId: options.traceId || null,
        priority: options.priority || 'visible-identity',
        sessionId: options.sessionId || null
    });
}

async function handleKinopoiskSimilarOffscreen(kinopoiskId, timeoutMs = 8000, options = {}) {
    const numericId = Number(kinopoiskId);
    if (!Number.isInteger(numericId) || numericId <= 0) {
        return { success: false, reason: 'INVALID_KINOPOISK_ID', items: [] };
    }

    return enqueueSearchRequest({
        provider: 'kinopoisk-similar',
        query: String(numericId),
        mediaType: options.mediaType || null,
        timeoutMs,
        queueDeadlineMs: options.queueDeadlineMs,
        requestKey: options.requestKey || `kp-similar:${numericId}:${options.mediaType || 'movie'}`,
        traceId: options.traceId || null,
        priority: options.priority || 'below-viewport',
        sessionId: options.sessionId || null
    });
}

async function handleKinopoiskMoviePageRatingsOffscreen(kinopoiskId, timeoutMs = 8000, options = {}) {
    const numericId = Number(kinopoiskId);
    if (!Number.isInteger(numericId) || numericId <= 0) {
        return { success: false, reason: 'INVALID_KINOPOISK_ID', ratings: null };
    }

    return enqueueSearchRequest({
        provider: 'kinopoisk-detail',
        query: String(numericId),
        mediaType: options.mediaType || null,
        timeoutMs,
        requestKey: options.requestKey || `kp-detail:${numericId}:${options.mediaType || 'movie'}`,
        priority: options.priority || 'visible-ratings',
        sessionId: options.sessionId || null
    });
}

function getSearchRequestKey(item) {
    if (item.requestKey) return String(item.requestKey);
    return `${item.provider}:${String(item.query || '').trim().toLowerCase()}:${item.requireRating ? 'rating' : 'identity'}:${item.mediaType || ''}`;
}

function getSearchPriorityWeight(priority) {
    return SEARCH_PRIORITY_WEIGHT[priority] || SEARCH_PRIORITY_WEIGHT['below-viewport'];
}

function enqueueSearchRequest(item) {
    const requestKey = getSearchRequestKey(item);
    const recent = _recentSearchResults.get(requestKey);
    if (recent && recent.expiresAt > Date.now()) {
        return Promise.resolve({
            ...recent.result,
            metrics: {
                ...recent.result.metrics,
                cacheHit: true,
                inFlightHit: false,
                queueWaitMs: 0,
                serviceMs: 0
            }
        });
    }
    // Drop every expired answer, not only this key's: nothing else ever removes them.
    if (recent || _recentSearchResults.size > 200) {
        const now = Date.now();
        for (const [key, entry] of _recentSearchResults) {
            if (entry.expiresAt <= now) _recentSearchResults.delete(key);
        }
    }

    const existing = _searchInFlight.get(requestKey);
    if (existing) {
        existing.inFlightHits += 1;
        existing.consumerCount += 1;
        return existing.promise;
    }

    const entry = {
        ...item,
        requestKey,
        sequence: ++_searchSequence,
        enqueuedAt: Date.now(),
        queueDeadlineMs: Number(item.queueDeadlineMs) || null,
        queueDeadlineTimer: null,
        inFlightHits: 0,
        consumerCount: 1,
        resolve: null,
        promise: null,
        finish: null,
        requestId: null
    };
    entry.promise = new Promise(resolve => { entry.resolve = resolve; });
    _searchInFlight.set(requestKey, entry);
    _searchQueue.push(entry);
    if (entry.queueDeadlineMs && entry.queueDeadlineMs > 0) {
        entry.queueDeadlineTimer = setTimeout(() => expireSearchRequest(entry), entry.queueDeadlineMs);
    }
    processSearchQueue();
    return entry.promise;
}

function pickNextSearchIndex() {
    let bestIndex = 0;
    let bestScore = -Infinity;
    const now = Date.now();
    _searchQueue.forEach((item, index) => {
        const ageBoost = Math.min(30, Math.max(0, now - item.enqueuedAt) / 1000);
        const score = getSearchPriorityWeight(item.priority) + ageBoost;
        if (score > bestScore || (score === bestScore && item.sequence < _searchQueue[bestIndex].sequence)) {
            bestScore = score;
            bestIndex = index;
        }
    });
    return bestIndex;
}

function expireSearchRequest(entry) {
    if (!entry || _searchInFlight.get(entry.requestKey) !== entry) return;

    if (isActiveSearchRequest(entry) && typeof entry.finish === 'function') {
        entry.finish({ success: false, reason: 'QUEUE_DEADLINE_EXCEEDED', items: [] });
        return;
    }

    const index = _searchQueue.indexOf(entry);
    if (index >= 0) _searchQueue.splice(index, 1);
    if (entry.queueDeadlineTimer) clearTimeout(entry.queueDeadlineTimer);
    _searchInFlight.delete(entry.requestKey);
    entry.resolve({
        success: false,
        reason: 'QUEUE_DEADLINE_EXCEEDED',
        items: [],
        requestId: entry.requestId,
        metrics: {
            requestId: entry.requestId,
            requestKey: entry.requestKey,
            provider: entry.provider,
            queueWaitMs: Date.now() - entry.enqueuedAt,
            serviceMs: 0,
            totalMs: Date.now() - entry.enqueuedAt,
            cacheHit: false,
            inFlightHit: entry.inFlightHits > 0,
            timeoutReason: 'QUEUE_DEADLINE_EXCEEDED'
        }
    });
    setTimeout(processSearchQueue, 0);
}

function cancelSearchRequest({ requestKey = null, requestId = null } = {}) {
    const entry = requestKey ? _searchInFlight.get(requestKey) : findActiveSearchRequest(requestId);
    if (!entry || (requestId && entry.requestId && requestId !== entry.requestId)) return false;

    if (entry.consumerCount > 1) {
        entry.consumerCount -= 1;
        return true;
    }

    if (isActiveSearchRequest(entry) && typeof entry.finish === 'function') {
        entry.finish({ success: false, reason: 'REQUEST_CANCELLED', items: [] });
        return true;
    }

    const index = _searchQueue.indexOf(entry);
    if (index >= 0) _searchQueue.splice(index, 1);
    if (entry.queueDeadlineTimer) clearTimeout(entry.queueDeadlineTimer);
    _searchInFlight.delete(entry.requestKey);
    entry.resolve({
        success: false,
        reason: 'REQUEST_CANCELLED',
        items: [],
        requestId: entry.requestId,
        metrics: {
            requestId: entry.requestId,
            requestKey: entry.requestKey,
            provider: entry.provider,
            queueWaitMs: Date.now() - entry.enqueuedAt,
            serviceMs: 0,
            totalMs: Date.now() - entry.enqueuedAt,
            cacheHit: false,
            inFlightHit: entry.inFlightHits > 0,
            timeoutReason: 'REQUEST_CANCELLED'
        }
    });
    return true;
}

/**
 * A page that went away no longer waits for its frames, and they must not hold the two slots
 * against the page the user opened next. A frame another page also waits for keeps running.
 */
function cancelSearchSession(sessionId) {
    if (!sessionId) return 0;
    const entries = [..._searchQueue, ..._activeSearchRequests.values()]
        .filter(entry => entry.sessionId === sessionId);
    entries.forEach(entry => cancelSearchRequest({ requestKey: entry.requestKey }));
    return entries.length;
}

function processSearchQueue() {
    while (_searchQueue.length > 0) {
        const slot = findFreeSearchSlot();
        if (slot < 0) return;
        const item = _searchQueue.splice(pickNextSearchIndex(), 1)[0];
        item.slot = slot;
        _activeSearchRequests.set(slot, item);
        void startSearchRequest(item, slot);
    }
}

async function startSearchRequest(item, slot) {
    const { provider, query, timeoutMs, resolve, requireRating, mediaType, traceId } = item;
    const requestId = Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const queueWaitMs = Date.now() - item.enqueuedAt;
    const serviceStartedAt = Date.now();
    let timeoutId = null;
    let isDone = false;

    debugTrace('[KinopoiskOffscreenTrace]', {
        traceId,
        stage: 'queue:dequeued',
        requestId,
        provider,
        query,
        queueWaitMs,
        timeoutMs
    });

    const ratingFlag = requireRating ? '&agy_rating_1' : '';
    const searchUrl = provider === 'kinopoisk-detail'
            ? `https://www.kinopoisk.ru/${mediaType === 'tv' || mediaType === 'tv-series' || mediaType === 'series' ? 'series' : 'film'}/${encodeURIComponent(query)}/#agy_req_${requestId}`
        : provider === 'kinopoisk-similar'
            ? `https://www.kinopoisk.ru/${mediaType === 'tv' || mediaType === 'tv-series' || mediaType === 'series' ? 'series' : 'film'}/${encodeURIComponent(query)}/like/#agy_req_${requestId}`
        : `https://www.kinopoisk.ru/new-search/?text=${encodeURIComponent(query)}#agy_req_${requestId}${ratingFlag}`;

    const finish = (result) => {
        if (isDone) return;
        isDone = true;
        if (timeoutId) clearTimeout(timeoutId);
        if (item.queueDeadlineTimer) clearTimeout(item.queueDeadlineTimer);
        const metrics = {
            requestId,
            traceId,
            requestKey: item.requestKey,
            provider,
            queueWaitMs,
            serviceMs: Date.now() - serviceStartedAt,
            totalMs: Date.now() - item.enqueuedAt,
            cacheHit: false,
            inFlightHit: item.inFlightHits > 0,
            timeoutReason: result?.reason && /TIMEOUT|CANCELLED|DEADLINE/i.test(result.reason)
                ? result.reason
                : null
        };
        debugTrace('[KinopoiskOffscreenTrace]', {
            traceId,
            stage: 'request:finish',
            requestId,
            provider,
            query,
            reason: result?.reason || (result?.success ? 'SUCCESS' : null),
            itemCount: result?.items?.length || 0,
            queueWaitMs,
            serviceMs: metrics.serviceMs,
            totalMs: metrics.totalMs
        });
        const finalResult = { ...result, requestId, metrics };
        _searchInFlight.delete(item.requestKey);
        if (finalResult.success || finalResult.reason === 'SCRAPE_RESULT_SUCCESS') {
            _recentSearchResults.set(item.requestKey, {
                expiresAt: Date.now() + SEARCH_RESULT_CACHE_TTL_MS,
                result: finalResult
            });
        }

        // Each frame slot is a physical resource. Wait for cleanup to be
        // acknowledged before the slot loads its next URL.
        Promise.resolve(chrome.runtime.sendMessage({
            target: 'offscreen-scraper',
            type: 'CLEANUP_SEARCH_FRAME',
            slot
        })).catch(() => {}).finally(() => {
            if (_activeSearchRequests.get(slot) === item) _activeSearchRequests.delete(slot);
            resolve(finalResult);
            setTimeout(processSearchQueue, 50);
            if (_activeSearchRequests.size === 0 && _searchQueue.length === 0) {
                scheduleOffscreenIdleClose();
            }
        });
    };

    item.requestId = requestId;
    item.finish = finish;

    try {
        const offscreenInitStartedAt = Date.now();
        debugTrace('[KinopoiskOffscreenTrace]', {
            traceId,
            stage: 'offscreen:init:start',
            requestId
        });
        await ensureOffscreen();
        debugTrace('[KinopoiskOffscreenTrace]', {
            traceId,
            stage: 'offscreen:init:end',
            requestId,
            stageDurationMs: Date.now() - offscreenInitStartedAt
        });
    } catch (err) {
        console.warn('[Background] Offscreen creation error:', err);
        finish({ success: false, reason: 'OFFSCREEN_INIT_FAILED', items: [] });
        return;
    }

    if (isDone || _activeSearchRequests.get(slot) !== item) return;

    timeoutId = setTimeout(() => {
        console.warn('[KinopoiskOffscreenTrace]', {
            traceId,
            stage: 'request:timeout',
            requestId,
            timeoutMs,
            serviceMs: Date.now() - serviceStartedAt
        });
        finish({ success: false, reason: 'BACKGROUND_TIMEOUT', items: [] });
    }, timeoutMs);

    debugTrace('[KinopoiskOffscreenTrace]', {
        traceId,
        stage: 'iframe:load-dispatch',
        requestId,
        serviceMs: Date.now() - serviceStartedAt,
        searchUrl
    });
    chrome.runtime.sendMessage({
        target: 'offscreen-scraper',
        type: 'LOAD_SEARCH_FRAME',
        searchUrl,
        requestId,
        slot
    }).catch(err => {
        finish({ success: false, reason: 'OFFSCREEN_MESSAGE_FAILED', error: err.message, items: [] });
    });
}

// --- Auto-stop radio when all extension pages are closed ---
let _checkExtensionPagesTimer = null;

function scheduleCheckExtensionPagesOpen() {
    if (_checkExtensionPagesTimer) clearTimeout(_checkExtensionPagesTimer);
    _checkExtensionPagesTimer = setTimeout(() => {
        _checkExtensionPagesTimer = null;
        void checkExtensionPagesOpen();
    }, 500);
}

async function checkExtensionPagesOpen() {
    try {
        const hasDoc = await chrome.offscreen.hasDocument();
        if (!hasDoc) return;
        const extUrl = chrome.runtime.getURL('');
        // The popup and the side panel carry the radio too: a closed tab must not stop it under them.
        const views = await chrome.runtime.getContexts({ contextTypes: ['TAB', 'POPUP', 'SIDE_PANEL'] });
        const extPages = views.filter(v => v.documentUrl && v.documentUrl.startsWith(extUrl));
        if (extPages.length === 0) {
            // No extension pages open — stop radio and close offscreen
            cancelOffscreenIdleClose();
            await chrome.runtime.sendMessage({ type: 'RADIO_STOP', target: 'offscreen-radio' }).catch(() => {});
            await chrome.offscreen.closeDocument();
        }
    } catch {
        // Offscreen already closed or error, ignore
    }
}

chrome.tabs.onRemoved.addListener(() => {
    scheduleCheckExtensionPagesOpen();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
        scheduleCheckExtensionPagesOpen();
    }
});

// --- Anison.FM Metadata Parser (regex, no DOMParser in service workers) ---
async function fetchAnisonMetadata() {
    const res = await fetch('https://anison.fm/', { cache: 'no-store' });
    if (!res.ok) throw new Error(`anison.fm returned ${res.status}`);
    const html = await res.text();

    const extract = (regex) => {
        const m = html.match(regex);
        return m ? m[1].trim() : '';
    };

    // #on_air .anime a  →  <div id="on_air">...<span class="anime"><a ...>NAME</a></span>
    const animeName = extract(/<span[^>]*class="anime"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i);
    // #on_air .title  →  <span class="title">TRACK</span>
    const trackTitle = extract(/<span[^>]*class="title"[^>]*>([^<]+)<\/span>/i);
    // #current_poster_img  →  <img id="current_poster_img" src="URL"
    const posterUrl = extract(/<img[^>]*id="current_poster_img"[^>]*src="([^"]+)"/i);
    // #curent_poster  →  <a id="curent_poster" href="URL"
    const animeLink = extract(/<a[^>]*id="curent_poster"[^>]*href="([^"]+)"/i);
    // #duration  →  <span id="duration">2:40</span>
    const duration = extract(/<span[^>]*id="duration"[^>]*>([^<]*)<\/span>/i);

    return { animeName, trackTitle, posterUrl, animeLink, duration };
}

// --- Display Mode Logic ---

// Initialize display mode on startup
chrome.runtime.onStartup.addListener(() => {
    initializeDisplayMode();
});

chrome.runtime.onInstalled.addListener(() => {
    initializeDisplayMode();
});

function initializeDisplayMode() {
    chrome.storage.local.get(['displayMode'], (result) => {
        const mode = result.displayMode || 'popup';
        updateExtensionAction(mode);
    });
}

function updateExtensionAction(mode) {
    console.log('[Background] Updating extension action for mode:', mode);
    if (mode === 'popup') {
        // Enable popup mode
        chrome.action.setPopup({ popup: 'src/popup/popup.html' });
        // Disable side panel opening on click
        chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false })
            .catch(error => console.error('[Background] Error disabling side panel:', error));
    } else if (mode === 'sidepanel') {
        // Disable popup so side panel can open
        chrome.action.setPopup({ popup: '' });
        // Enable side panel opening on click
        chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
            .catch(error => console.error('[Background] Error enabling side panel:', error));
    }
}

// Listen for settings updates from settings page
chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== 'SETTINGS_UPDATED' || !message.settings?.displayMode) return;
    // Only extension pages change the display mode, never content scripts on sites.
    if (sender.id !== chrome.runtime.id || (sender.tab?.url && !sender.tab.url.startsWith(chrome.runtime.getURL('')))) return;
    updateExtensionAction(message.settings.displayMode);
});

// --- Spotify Integration ---
let spotifyAccessToken = null;
let spotifyTokenExpiration = 0;

async function getSpotifyToken() {
    // Return valid cached token
    if (spotifyAccessToken && Date.now() < spotifyTokenExpiration) {
        return spotifyAccessToken;
    }

    if (typeof SPOTIFY_CONFIG === 'undefined') {
        throw new Error('Spotify config not loaded');
    }

    try {
        // The client secret stays server-side: the spotifyToken function needs a Firebase ID token.
        const idToken = await getIdToken();
        const response = await fetch(SPOTIFY_CONFIG.TOKEN_PROXY_URL, {
            headers: { 'Authorization': `Bearer ${idToken}` }
        });

        if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw new Error(error?.error?.message || `Failed to get token (HTTP ${response.status})`);
        }

        const data = await response.json();
        spotifyAccessToken = data.token;
        // Set expiration slightly before actual expiry (usually 3600s)
        spotifyTokenExpiration = Date.now() + (data.expiresInSec * 1000) - 60000;
        
        return spotifyAccessToken;
    } catch (error) {
        console.error('[Background] Spotify token error:', error);
        throw error;
    }
}
