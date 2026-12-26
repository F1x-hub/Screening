/**
 * DictationService - speech from the microphone into text, on this computer only.
 *
 *   const session = DictationService.start({
 *       lang: 'ru',
 *       onState: state => {},                 // 'preparing', 'installing', 'asking', 'listening', 'quiet', 'stopping'
 *       onText: ({ phrases, interim }) => {}  // the finished phrases so far and the one being spoken
 *   });
 *   session.stop();                           // the last words still arrive
 *   session.cancel();                         // nothing arrives any more
 *   const reason = await session.finished;    // null after stop() and cancel(), or why it ended (REASONS)
 *
 * `start()` belongs in the handler of a press: Chrome installs a language only then. One session
 * runs at a time. While the microphone is open the radio is stopped, and `document` hears
 * `dictation` with `detail.on`: the film (PlayerHost.js) stands for that time.
 *
 * What recognises is `DictationService.engine`; to replace it, give an object with the same three
 * methods as `chromeEngine` below. The cleaning of the text is DictationText.js, the button in a
 * field DictationField.js.
 */
(function (global) {
'use strict';

const QUIET_MS = 10_000;
const SILENCE_MS = 60_000;
const LAST_WORDS_MS = 5000;
const SETTLE_MS = 700;

/** Why a session ended by itself. */
const REASONS = Object.freeze({
    unsupported: 'unsupported',         // no recognition of this language on this computer
    offline: 'offline',                 // the language is not installed and there is no internet
    installFailed: 'install_failed',
    needsPage: 'needs_page',            // Chrome asks for the microphone in a tab only
    denied: 'denied',
    deniedBySystem: 'denied_by_system',
    dismissed: 'dismissed',             // the question was closed without an answer
    noMicrophone: 'no_microphone',
    busy: 'microphone_busy',
    lost: 'microphone_lost',
    silence: 'silence',
    failed: 'failed'
});

const bare = word => word?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** What of the words on the screen a finished phrase has left out: «фильм. Актёры стараются» after «Фильм.» → «Актёры стараются». */
function wordsAfter(shown, finished) {
    const words = shown.trim().split(/\s+/);
    const count = finished.trim().split(/\s+/).length;
    const last = bare(finished.trim().split(/\s+/).at(-1));
    const at = [count - 1, count - 2, count].find(index => words[index] && bare(words[index]) === last);
    return at === undefined ? '' : words.slice(at + 1).join(' ');
}

/** Chrome's own recognition. `processLocally` is what keeps the voice here: without it Chrome may send it to Google. */
const chromeEngine = {
    locales: { ru: 'ru-RU', en: 'en-US' },

    /** @returns {Promise<'ready'|'install'|'unsupported'>} */
    async check(lang) {
        const langs = [this.locales[lang]];
        const state = langs[0] ? await global.SpeechRecognition?.available?.({ langs, processLocally: true }) : null;
        if (state === 'available') return 'ready';
        return state === 'downloadable' || state === 'downloading' ? 'install' : 'unsupported';
    },

    /** Fetches the language once for the whole browser. @returns {Promise<boolean>} */
    install(lang) {
        return global.SpeechRecognition.install({ langs: [this.locales[lang]], processLocally: true });
    },

    /**
     * @param {MediaStreamTrack} track
     * @param {{ onText: (text: string, isFinal: boolean) => void, onEnd: (error: string|null) => void }} handlers
     * @returns {(atOnce: boolean) => void} stop: the last words still arrive before `onEnd`, unless `atOnce`
     */
    listen(track, lang, { onText, onEnd }) {
        const recognition = new global.SpeechRecognition();
        Object.assign(recognition, {
            lang: this.locales[lang], processLocally: true, unspokenPunctuation: true, continuous: true, interimResults: true
        });
        let isWanted = true;
        let error = null;
        let startedAt = 0;
        let interim = '';
        let settling = 0;
        // Chrome is some words behind the voice: it is stopped when they no longer change.
        const settle = () => {
            clearTimeout(settling);
            settling = setTimeout(() => recognition.stop(), SETTLE_MS);
        };
        const start = () => {
            startedAt = performance.now();
            recognition.start(track);
        };
        recognition.addEventListener('result', event => {
            const results = [...event.results];
            const finished = results.slice(event.resultIndex).filter(result => result.isFinal).map(result => result[0].transcript);
            finished.forEach(text => onText(text, true));
            let spoken = results.filter(result => !result.isFinal).map(result => result[0].transcript).join('');
            if (!isWanted) {
                // Stopped, it finishes the first sentence and forgets the rest of the words it has shown.
                if (finished.length && !spoken) spoken = wordsAfter(interim, finished.join(' '));
                if (spoken !== interim) settle();
            }
            interim = spoken;
            onText(interim, false);
        });
        recognition.addEventListener('error', event => {
            if (event.error !== 'no-speech' && event.error !== 'aborted') error = event.error;
        });
        recognition.addEventListener('end', () => {
            clearTimeout(settling);
            // Words it did not get to finish are words all the same.
            if (interim) onText(interim, true);
            interim = '';
            if (!isWanted || error || track.readyState !== 'live') return onEnd(error);
            // It also ends by itself after a pause and goes on; one that ends at once would go round for ever.
            if (performance.now() - startedAt < 300) return onEnd('ended');
            start();
        });
        start();
        return atOnce => {
            isWanted = false;
            clearTimeout(settling);
            if (atOnce) return recognition.abort();
            track.enabled = false;
            settle();
        };
    }
};

/** @returns {Promise<'granted'|'prompt'|'denied'>} */
async function microphonePermission() {
    const status = await navigator.permissions.query({ name: 'microphone' });
    return status.state;
}

/** The popup, the side panel and a frame in somebody's page get no question about the microphone. */
async function canAsk() {
    return global.top === global && Boolean(await chrome.tabs.getCurrent());
}

async function microphoneReason(error) {
    if (error.name === 'NotFoundError') return REASONS.noMicrophone;
    if (error.name === 'NotReadableError') return REASONS.busy;
    if (error.name !== 'NotAllowedError') return REASONS.failed;
    if (/system/i.test(error.message)) return REASONS.deniedBySystem;
    return await microphonePermission() === 'prompt' ? REASONS.dismissed : REASONS.denied;
}

const tellPage = on => document.dispatchEvent(new CustomEvent('dictation', { detail: { on } }));

class DictationSession {
    constructor({ lang, onState, onText }) {
        this.lang = lang;
        this.onState = onState;
        this.onText = onText;
        this.isOver = false;
        this.track = null;
        this.stopListening = null;
        const stopped = new Promise(resolve => { this.end = resolve; });
        this.finished = Promise.race([stopped, this.run()])
            .catch(error => {
                console.error('Dictation failed:', error);
                return REASONS.failed;
            })
            .finally(() => this.release());
    }

    async run() {
        const { engine } = DictationService;
        this.show('preparing');
        const [status, permission, isAskable] = await Promise.all([engine.check(this.lang), microphonePermission(), canAsk()]);
        if (this.isOver) return null;
        if (status === 'unsupported') return REASONS.unsupported;
        if (permission === 'prompt' && !isAskable) return REASONS.needsPage;
        // A frame is refused by the page around it, whatever the user has chosen.
        if (permission === 'denied') return global.top === global ? REASONS.denied : REASONS.needsPage;
        // Before the question about the microphone: Chrome installs only right after the press.
        if (status === 'install') {
            this.show('installing');
            const isInstalled = await engine.install(this.lang).catch(() => false);
            if (this.isOver) return null;
            if (!isInstalled) return navigator.onLine ? REASONS.installFailed : REASONS.offline;
        }
        this.show(permission === 'prompt' ? 'asking' : 'preparing');
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (error) {
            return microphoneReason(error);
        }
        const [track] = stream.getAudioTracks();
        if (this.isOver) {
            track.stop();
            return null;
        }
        this.track = track;
        tellPage(true);
        // The radio is silent while this connection lasts (offscreen.js), however it ends: a popup is closed by a press anywhere.
        this.radio = chrome.runtime.connect({ name: 'dictation' });
        // Nobody answers when no radio has played.
        this.radio.onDisconnect.addListener(() => void chrome.runtime.lastError);
        return this.listen(engine);
    }

    /** @returns {Promise<string|null>} settles when the recognition is over */
    listen(engine) {
        return new Promise(resolve => {
            const phrases = [];
            this.track.addEventListener('ended', () => resolve(REASONS.lost));
            const heard = () => {
                clearTimeout(this.quiet);
                clearTimeout(this.silence);
                this.quiet = setTimeout(() => this.show('quiet'), QUIET_MS);
                // A microphone nobody speaks into is not left open.
                this.silence = setTimeout(() => resolve(REASONS.silence), SILENCE_MS);
                if (this.state === 'quiet') this.show('listening');
            };
            const stop = engine.listen(this.track, this.lang, {
                onText: (text, isFinal) => {
                    if (this.isOver) return;
                    const words = text.trim();
                    if (words && this.state !== 'stopping') heard();
                    if (words && isFinal) phrases.push(words);
                    this.onText({ phrases: [...phrases], interim: isFinal ? '' : words });
                },
                onEnd: error => {
                    if (error) console.warn('Dictation: the recognition ended:', error);
                    resolve(error ? REASONS.failed : null);
                }
            });
            this.show('listening');
            heard();
            this.stopListening = () => {
                clearTimeout(this.quiet);
                clearTimeout(this.silence);
                this.show('stopping');
                stop(false);
                this.lastWords = setTimeout(() => resolve(null), LAST_WORDS_MS);
            };
            this.abort = () => stop(true);
        });
    }

    show(state) {
        if (this.isOver || this.state === state) return;
        this.state = state;
        this.onState(state);
    }

    /** The end the user asks for: what has been said is still recognised. */
    stop() {
        if (this.state === 'stopping') return;
        if (this.stopListening) this.stopListening();
        else this.cancel();
    }

    /** The end at once. */
    cancel() {
        this.isOver = true;
        this.abort?.();
        this.end(null);
    }

    release() {
        this.isOver = true;
        clearTimeout(this.quiet);
        clearTimeout(this.silence);
        clearTimeout(this.lastWords);
        if (DictationService.current === this) DictationService.current = null;
        if (!this.track) return;
        this.abort?.();
        this.track.stop();
        tellPage(false);
        this.radio.disconnect();
    }
}

const DictationService = {
    REASONS,
    engine: chromeEngine,
    /** @type {DictationSession|null} */
    current: null,

    start(options) {
        this.current?.cancel();
        this.current = new DictationSession(options);
        return this.current;
    }
};

global.DictationService = DictationService;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DictationService };
}
})(globalThis);
