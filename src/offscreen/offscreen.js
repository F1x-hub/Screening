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

// A station may take the connection and send nothing, or fall silent on the way.
const RADIO_SILENCE_LIMIT_MS = 15_000;
let radioSilence = null;

const isRadioOn = () => !audio.paused && audio.hasAttribute('src');

/** Every open page shows the same player: each hears about the first sound, a stop and a failure. */
function tellPages(hasFailed = false) {
    chrome.runtime.sendMessage({ type: 'ANIME_RADIO_CHANGED', isPlaying: isRadioOn(), hasFailed }).catch(() => {});
}

function openStream(url) {
    audio.src = url;
    // Replaced or stopped before it started: nothing has failed.
    audio.play().catch(error => { if (error.name !== 'AbortError') failStream(); });
}

function closeStream(hasFailed = false) {
    clearTimeout(radioSilence);
    audio.pause();
    // Remove src before load() so Chrome disconnects the live stream instead of re-buffering it.
    audio.removeAttribute('src');
    audio.load();
    tellPages(hasFailed);
}

function failStream() {
    if (audio.hasAttribute('src')) closeStream(true);
}

function setSound({ volume, isMuted }) {
    // Out of range or not a number throws, and the sender would get no answer.
    audio.volume = Math.min(1, Math.max(0, Number(volume) || 0));
    audio.muted = Boolean(isMuted);
}

audio.addEventListener('waiting', () => {
    clearTimeout(radioSilence);
    radioSilence = setTimeout(failStream, RADIO_SILENCE_LIMIT_MS);
});
audio.addEventListener('playing', () => {
    clearTimeout(radioSilence);
    tellPages();
});
audio.addEventListener('error', failStream);
// Paused by a media key of the keyboard, or the station closed the stream.
audio.addEventListener('pause', () => { if (audio.hasAttribute('src')) closeStream(audio.ended); });

// A page that takes voice input (DictationService.js) stays connected while its microphone is open: the radio is silent until then.
chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'dictation' || !isRadioOn()) return;
    closeStream();
    port.onDisconnect.addListener(() => {
        // The worker knows the station, which may have been changed meanwhile.
        if (!isRadioOn()) chrome.runtime.sendMessage({ type: 'RADIO_PLAY', volume: audio.volume, isMuted: audio.muted }).catch(() => {});
    });
});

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
        case 'RADIO_PLAY':
            setSound(message);
            openStream(message.streamUrl);
            sendResponse({ success: true });
            return false;

        case 'RADIO_STOP':
            closeStream();
            sendResponse({ success: true });
            return false;

        // Another station: opened now only if the radio plays, otherwise by the next start.
        case 'RADIO_SET_SOURCE':
            if (isRadioOn()) openStream(message.streamUrl);
            sendResponse({ success: true });
            return false;

        case 'RADIO_SET_SOUND':
            setSound(message);
            sendResponse({ success: true });
            return false;

        case 'RADIO_GET_STATE':
            sendResponse({ isPlaying: isRadioOn() });
            return false;

        default:
            return false;
    }
});
