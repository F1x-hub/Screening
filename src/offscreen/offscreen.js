/**
 * Offscreen Document — Persistent Anime Radio Player
 * This document lives outside the visible pages and survives navigation.
 * All control is done via chrome.runtime messages.
 */
// Scraper iframe traces: localStorage 'movielist:debug-ratings' = '1'.
function scraperTrace(...args) {
    try {
        if (globalThis.localStorage?.getItem('movielist:debug-ratings') === '1') console.info(...args);
    } catch {
        // Tracing is optional.
    }
}

const audio = document.getElementById('radio');
let pendingStreamUrl = '';
// Scraper frame slots: slot 0 is the frame in offscreen.html, further slots are
// created on demand so the background can load Kinopoisk pages in parallel.
const scraperSlots = new Map();

function getScraperSlot(slot = 0) {
    const index = Number.isInteger(slot) && slot >= 0 && slot < 4 ? slot : 0;
    if (scraperSlots.has(index)) return scraperSlots.get(index);
    let frame = index === 0 ? document.getElementById('scraperFrame') : null;
    if (!frame && index > 0) {
        frame = document.createElement('iframe');
        frame.id = `scraperFrame${index}`;
        frame.style.cssText = 'display:none; width:0; height:0; border:0;';
        document.body.appendChild(frame);
    }
    if (!frame) return null;
    const state = { frame, requestId: null, startedAt: 0 };
    frame.addEventListener('load', () => {
        scraperTrace('[KinopoiskOffscreenTrace]', {
            stage: 'iframe:load',
            slot: index,
            requestId: state.requestId,
            stageDurationMs: state.startedAt ? Date.now() - state.startedAt : null
        });
    });
    frame.addEventListener('error', (error) => {
        console.warn('[KinopoiskOffscreenTrace]', {
            stage: 'iframe:error',
            slot: index,
            requestId: state.requestId,
            stageDurationMs: state.startedAt ? Date.now() - state.startedAt : null,
            error: error?.message || 'iframe-load-error'
        });
    });
    scraperSlots.set(index, state);
    return state;
}

// Default volume
if (audio) {
    audio.volume = 0.8;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // --- Kinopoisk Scraper Iframe Control ---
    if (message.target === 'offscreen-scraper') {
        switch (message.type) {
            case 'LOAD_SEARCH_FRAME': {
                const state = getScraperSlot(message.slot);
                if (state) {
                    state.requestId = message.requestId || null;
                    state.startedAt = Date.now();
                    scraperTrace('[KinopoiskOffscreenTrace]', {
                        stage: 'iframe:load-start',
                        slot: message.slot ?? 0,
                        requestId: state.requestId,
                        searchUrl: message.searchUrl
                    });
                    state.frame.src = message.searchUrl || 'about:blank';
                    sendResponse({ success: true });
                } else {
                    sendResponse({ success: false, error: 'scraperFrame not found' });
                }
                return false;
            }

            case 'CLEANUP_SEARCH_FRAME': {
                const slotIndex = Number.isInteger(message.slot) && message.slot >= 0 && message.slot < 4 ? message.slot : 0;
                const state = scraperSlots.get(slotIndex) || (slotIndex === 0 ? getScraperSlot(0) : null);
                if (state) {
                    scraperTrace('[KinopoiskOffscreenTrace]', {
                        stage: 'iframe:cleanup',
                        slot: slotIndex,
                        requestId: state.requestId
                    });
                    state.frame.src = 'about:blank';
                    state.requestId = null;
                    state.startedAt = 0;
                    if (slotIndex > 0) {
                        state.frame.remove();
                        scraperSlots.delete(slotIndex);
                    }
                    sendResponse({ success: true });
                } else {
                    sendResponse({ success: false });
                }
                return false;
            }

            default:
                return false;
        }
    }

    if (message.target !== 'offscreen-radio') return false;

    switch (message.type) {
        case 'RADIO_PLAY': {
            if (typeof message.volume === 'number' && Number.isFinite(message.volume)) {
                audio.volume = Math.min(1, Math.max(0, message.volume));
            }
            if (typeof message.muted === 'boolean') {
                audio.muted = message.muted;
            }
            const nextUrl = message.streamUrl || pendingStreamUrl || audio.getAttribute('src') || '';
            if (!nextUrl) {
                sendResponse({ success: false, error: 'No stream source set' });
                return false;
            }
            pendingStreamUrl = nextUrl;
            const currentSrc = audio.getAttribute('src') || '';
            if (currentSrc !== nextUrl) {
                audio.src = nextUrl;
            }
            audio.play()
                .then(() => sendResponse({ success: true }))
                .catch(err => sendResponse({ success: false, error: err.message }));
            return true; // async
        }

        case 'RADIO_STOP':
            audio.pause();
            // Remove src before load() so Chrome disconnects the live stream instead of re-buffering it.
            audio.removeAttribute('src');
            audio.load();
            sendResponse({ success: true });
            return false;

        case 'RADIO_SET_SOURCE': {
            // Change stream URL. Only open the new stream immediately if radio is actively playing.
            const wasPlaying = !audio.paused && Boolean(audio.getAttribute('src'));
            pendingStreamUrl = message.streamUrl || '';
            audio.pause();
            if (wasPlaying && pendingStreamUrl) {
                audio.src = pendingStreamUrl;
                audio.load();
                audio.play()
                    .then(() => sendResponse({ success: true, resumed: true }))
                    .catch(err => sendResponse({ success: false, error: err.message }));
                return true; // async
            }
            audio.removeAttribute('src');
            audio.load();
            sendResponse({ success: true, resumed: false });
            return false;
        }

        case 'RADIO_SET_VOLUME':
            // Out of range or not a number throws, and the sender would get no answer.
            audio.volume = Math.min(1, Math.max(0, Number(message.volume) || 0));
            sendResponse({ success: true });
            return false;

        case 'RADIO_SET_MUTED':
            audio.muted = message.muted;
            sendResponse({ success: true });
            return false;

        case 'RADIO_GET_STATE':
            sendResponse({
                isPlaying: !audio.paused && Boolean(audio.getAttribute('src')),
                volume: audio.volume,
                isMuted: audio.muted,
                streamUrl: audio.getAttribute('src') || pendingStreamUrl || ''
            });
            return false;

        default:
            return false;
    }
});
