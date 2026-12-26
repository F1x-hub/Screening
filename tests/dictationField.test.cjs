// Voice input in the texts of the rating dialog: the recording (DictationService.js), the button
// and what is written (DictationField.js), and what the dialog does around them (RatingDialog.js).
// The microphone and the recogniser are stand-ins; the rules of the text are dictationText.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body><button id="opener">Rate</button></body></html>', {
    url: 'https://extension.test/', pretendToBeVisual: true, runScripts: 'outside-only'
});
const { window } = dom;
const { document } = window;
Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', { get() { return this.isConnected ? document.body : null; } });
window.Element.prototype.scrollIntoView = () => {};
window.navigator.locks = { request: async (name, run) => run() };
window.i18n = { currentLocale: 'ru', get: key => key };
const toasts = [];
window.Utils = {
    normalizeRatingComment: value => String(value || '').trim(),
    normalizeRatingReview: value => String(value || '').trim(),
    showToast: message => { toasts.push(message); return { dismiss() {} }; }
};
window.console = { ...console, error() {}, warn() {} };
// The pauses of the service: they last until `later(ms)`.
const pauses = new Map();
const timer = window.setTimeout.bind(window);
window.setTimeout = (run, ms) => {
    if (![10_000, 60_000, 5000, 700].includes(ms)) return timer(run, ms);
    const id = { ms };
    pauses.set(id, run);
    return id;
};
const clear = window.clearTimeout.bind(window);
window.clearTimeout = id => (pauses.delete(id) ? undefined : clear(id));

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const later = ms => {
    for (const [id, run] of [...pauses]) if (id.ms === ms) { pauses.delete(id); run(); }
    return flush();
};

// The computer: what each run may change.
const computer = {};
const opened = [];
window.chrome = {
    runtime: { id: 'ext', getURL: path => `chrome-extension://ext/${path}`,
        connect({ name }) {
            computer.log.push(`connect ${name}`);
            return { onDisconnect: { addListener() {} }, disconnect: () => computer.log.push('disconnect') };
        }
    },
    tabs: { getCurrent: async () => (computer.isTab ? { id: 1 } : undefined), create: ({ url }) => opened.push(url) }
};
Object.defineProperty(window.navigator, 'onLine', { get: () => computer.isOnline });
window.navigator.permissions = { query: async () => ({ state: computer.permission }) };
window.navigator.mediaDevices = {
    async getUserMedia(constraints) {
        computer.log.push('microphone');
        assert.deepEqual(JSON.parse(JSON.stringify(constraints)), { audio: true });
        if (computer.question) await computer.question;
        if (computer.microphoneError) throw Object.assign(new Error(computer.microphoneError[1]), { name: computer.microphoneError[0] });
        const track = new window.EventTarget();
        Object.assign(track, { readyState: 'live', stop() { track.readyState = 'ended'; } });
        computer.tracks.push(track);
        return { getAudioTracks: () => [track] };
    }
};
for (const file of ['services/DictationText.js', 'services/DictationService.js', 'components/DictationField.js', 'components/RatingDialog.js']) {
    window.eval(fs.readFileSync(`src/shared/${file}`, 'utf8'));
}
const { DictationService, RatingDialog } = window;
const chromeEngine = DictationService.engine;

const engine = {
    check: async lang => { computer.log.push(`check ${lang}`); return computer.status; },
    install: async lang => { computer.log.push(`install ${lang}`); return computer.isInstalled; },
    listen(track, lang, { onText, onEnd }) {
        computer.log.push('listen');
        engine.says = onText;
        engine.ends = onEnd;
        return () => { computer.log.push('stop'); if (computer.endsAtOnce) onEnd(null); };
    }
};
const reset = changes => {
    Object.assign(computer, {
        status: 'ready', isInstalled: true, permission: 'granted', isTab: true, isOnline: true,
        microphoneError: null, question: null, endsAtOnce: true, log: [], tracks: []
    }, changes);
    pauses.clear();
};
const silence = [];
document.addEventListener('dictation', event => silence.push(event.detail.on));

const $ = selector => document.querySelector(selector);
const comment = () => $('#ratingComment');
const part = (name, field = 'comment') => (field === 'comment' ? comment() : $('#ratingReview')).closest('.dictation').querySelector(`.dictation__${name}`);
const note = field => part('note', field).textContent;
const press = async field => { part('button', field).click(); await flush(); };
const write = (field, text) => {
    field.dispatchEvent(new window.Event('beforeinput'));
    field.value = text;
    field.dispatchEvent(new window.Event('input'));
};
const escape = () => part('button').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

let saved = [];
const service = {
    draftKey: (uid, movieId) => `draft_${uid}_${movieId}`,
    getRating: async () => null,
    saveRequest: async (_user, _id, _movie, request) => { saved.push(request); return { id: 'u1_101' }; }
};
const open = async (known = null, options = {}) => {
    window.localStorage.clear();
    saved = [];
    RatingDialog.shared().open({ movie: { kinopoiskId: 101, name: 'Film' }, user: { uid: 'u1' }, service, known, show: () => () => {}, ...options });
    await flush();
    RatingDialog.shared().setReviewVisible(true);
};

(async () => {
    DictationService.engine = engine;

    // A whole recording: the spoken phrase is shown as heard, a finished one cleaned, the rest of the text stays.
    reset();
    await open();
    assert.equal(part('button').getAttribute('aria-pressed'), 'false');
    await press();
    assert.deepEqual(computer.log, ['check ru', 'microphone', 'connect dictation', 'listen']);
    assert.equal(part('button').getAttribute('aria-pressed'), 'true');
    assert.equal(part('button').title, 'dictation.stop');
    assert.equal(note(), 'dictation.listening');
    assert.deepEqual(silence, [true], 'the page is told to be quiet');
    engine.says('ну это типа', false);
    assert.equal(comment().value, 'ну это типа');
    engine.says('Ну это типа неплохой фильм,', true);
    assert.equal(comment().value, 'Это неплохой фильм,');
    engine.says('Но я я', false);
    assert.equal(comment().value, 'Это неплохой фильм, Но я я');
    assert.equal($('#charCount').textContent, String(comment().value.length), 'the counter follows');
    assert.ok(JSON.parse(window.localStorage.getItem('draft_u1_101')).comment, 'the draft is kept while speaking');
    computer.endsAtOnce = false;
    await press();
    assert.equal(note(), 'dictation.stopping');
    assert.equal(part('button').getAttribute('aria-busy'), 'true');
    engine.says('Но я я ждал большего.', true);
    engine.ends(null);
    await flush();
    assert.equal(comment().value, 'Это неплохой фильм, но я ждал большего.');
    assert.equal(computer.tracks[0].readyState, 'ended', 'the microphone is closed');
    assert.deepEqual(silence, [true, false]);
    assert.equal(part('button').getAttribute('aria-pressed'), 'false');

    // «Вернуть как было»
    assert.equal(note(), 'dictation.cleaned');
    assert.equal(part('action').textContent, 'dictation.as_heard');
    part('action').click();
    assert.equal(comment().value, 'Ну это типа неплохой фильм, Но я я ждал большего.');
    assert.equal(part('action').hidden, true);
    assert.equal(document.activeElement, comment());

    // Nothing was taken out: nothing to bring back. After typing the offer is gone too.
    reset();
    await press();
    engine.says('Музыка отличная.', true);
    await press();
    assert.equal(part('action').hidden, true);
    assert.equal(note(), '');
    await press();
    engine.says('Ну конец слабый.', true);
    await press();
    assert.equal(part('action').hidden, false);
    write(comment(), 'Переписал');
    assert.equal(part('action').hidden, true);
    assert.equal(note(), '');

    // At the cursor, with the spaces and the capital the place needs.
    comment().value = 'Хорошо снято. Советую';
    comment().setSelectionRange(13, 13);
    await press();
    engine.says('ну музыка отличная.', true);
    assert.equal(comment().value, 'Хорошо снято. Музыка отличная. Советую');
    assert.equal(comment().selectionStart, 'Хорошо снято. Музыка отличная.'.length);
    await press();

    // Typing by hand ends the recording and keeps what was heard; the letter is not lost.
    comment().value = '';
    await press();
    engine.says('ну красиво', false);
    write(comment(), `${comment().value}!`);
    await flush();
    assert.equal(comment().value, 'ну красиво!');
    assert.equal(computer.tracks.at(-1).readyState, 'ended');
    engine.says('поздно', true);
    assert.equal(comment().value, 'ну красиво!', 'nothing arrives after that');

    // Esc ends the recording first and the dialog after.
    await press();
    escape();
    await flush();
    assert.equal(RatingDialog.shared().isOpen(), true);
    assert.equal(part('button').getAttribute('aria-pressed'), 'false');

    // One microphone: the other field takes it over, and the first keeps its text.
    comment().value = '';
    await press();
    engine.says('короткое мнение', false);
    await press('review');
    assert.equal(comment().value, 'Короткое мнение');
    assert.equal(part('button').getAttribute('aria-pressed'), 'false');
    assert.equal(part('button', 'review').getAttribute('aria-pressed'), 'true');
    assert.equal(computer.tracks.at(-2).readyState, 'ended');
    engine.says('Длинный отзыв.', true);
    assert.equal($('#ratingReview').value, 'Длинный отзыв.');

    // «Сохранить» in the middle of a phrase stores what was said.
    engine.says('ну вот', false);
    $('.star-rating-btn[data-rating="8"]').click();
    $('#saveRatingBtn').click();
    await flush();
    assert.equal(saved[0].review, 'Длинный отзыв. Вот');
    assert.equal(saved[0].comment, 'Короткое мнение');
    assert.equal(computer.tracks.at(-1).readyState, 'ended', 'a closed dialog has no open microphone');
    assert.equal(silence.at(-1), false);

    // A closed dialog keeps the spoken text as a draft.
    await open();
    await press();
    engine.says('Не досмотрел', false);
    $('#cancelRatingBtn').click();
    assert.equal(JSON.parse(window.localStorage.getItem('draft_u1_101')).comment, 'Не досмотрел');
    assert.equal(toasts.at(-1), 'rating_dialog.draft_kept');

    // A deleted draft is not brought back by the recording.
    await open();
    await press();
    engine.says('Лишнее', false);
    $('#deleteRatingDraft').click();
    engine.says('Лишнее слово', true);
    assert.equal(comment().value, '');

    // The text the dialog is still reading: no microphone.
    let answer;
    await open(null, { known: undefined, service: { ...service, getRating: () => new Promise(resolve => { answer = resolve; }) } });
    assert.equal(part('button').disabled, true);
    answer({ id: 'u1_101', rating: 7, comment: 'Старое', review: '' });
    await flush();
    assert.equal(part('button').disabled, false);
    assert.equal(comment().value, 'Старое');

    // The limit: whole words up to it, and the recording ends with the reason.
    write(comment(), 'а'.repeat(480));
    await press();
    engine.says('один два три четыре пять шесть', false);
    await flush();
    assert.equal(comment().value.length <= 500, true);
    assert.match(comment().value, / один два три$/);
    assert.equal(note(), 'dictation.limit');
    write(comment(), 'а'.repeat(499));
    computer.log.length = 0;
    await press();
    assert.deepEqual(computer.log, [], 'no room: nothing is recorded');
    assert.equal(note(), 'dictation.limit');
    write(comment(), '');

    // Chrome installs a language right after the press only: before the question about the microphone.
    reset({ status: 'install', permission: 'prompt' });
    await press();
    assert.deepEqual(computer.log, ['check ru', 'install ru', 'microphone', 'connect dictation', 'listen']);
    await press();

    // Stopped before the answer about the microphone: the answer opens nothing.
    let allow;
    reset({ permission: 'prompt', question: new Promise(resolve => { allow = resolve; }) });
    await press();
    assert.equal(note(), 'dictation.asking');
    await press();
    assert.equal(note(), '');
    allow();
    await flush();
    assert.equal(computer.tracks[0].readyState, 'ended');
    assert.equal(computer.log.includes('listen'), false);

    // Why it did not start, in words, with a way out where there is one.
    for (const [changes, reason, address] of [
        [{ status: 'unsupported' }, 'unsupported'],
        [{ status: 'install', isInstalled: false }, 'install_failed'],
        [{ status: 'install', isInstalled: false, isOnline: false }, 'offline'],
        [{ permission: 'prompt', isTab: false }, 'needs_page', 'chrome-extension://ext/src/pages/movie-details/movie-details.html?movieId=101&rate=1'],
        [{ permission: 'denied' }, 'denied', 'chrome://settings/content/siteDetails?site=chrome-extension%3A%2F%2Fext%2F'],
        [{ permission: 'prompt', microphoneError: ['NotAllowedError', 'Permission dismissed'] }, 'dismissed'],
        [{ microphoneError: ['NotAllowedError', 'Permission denied by system'] }, 'denied_by_system'],
        [{ microphoneError: ['NotFoundError', ''] }, 'no_microphone'],
        [{ microphoneError: ['NotReadableError', ''] }, 'microphone_busy']
    ]) {
        reset(changes);
        const quietBefore = silence.length;
        await press();
        assert.equal(note(), `dictation.${reason}`);
        assert.equal(part('note').classList.contains('is-problem'), true);
        assert.equal(part('button').getAttribute('aria-pressed'), 'false');
        assert.equal(silence.length, quietBefore, 'a recording that never began does not stop the film');
        assert.equal(part('action').hidden, !address);
        if (!address) continue;
        assert.equal(part('action').textContent, `dictation.${reason}_action`);
        part('action').click();
        assert.equal(opened.at(-1), address);
    }
    // Allowed once in a tab, it works in the popup.
    reset({ isTab: false });
    await press();
    assert.equal(note(), 'dictation.listening');

    // Nobody speaks: a hint, then the end. A word brings «Слушаю…» back.
    await later(10_000);
    assert.equal(note(), 'dictation.quiet');
    assert.equal(part('button').getAttribute('aria-pressed'), 'true');
    engine.says('слышно', false);
    assert.equal(note(), 'dictation.listening');
    await later(60_000);
    assert.equal(note(), 'dictation.silence');
    assert.equal(comment().value, 'Слышно', 'what was heard stays');
    assert.equal(computer.tracks[0].readyState, 'ended');

    // The microphone is pulled out; the recogniser fails; it never says it has ended.
    await press();
    computer.tracks.at(-1).dispatchEvent(new window.Event('ended'));
    await flush();
    assert.equal(note(), 'dictation.microphone_lost');
    await press();
    engine.ends('network');
    await flush();
    assert.equal(note(), 'dictation.failed');
    computer.endsAtOnce = false;
    await press();
    await press();
    assert.equal(note(), 'dictation.stopping');
    await later(5000);
    assert.equal(note(), '');
    assert.equal(DictationService.current, null);
    RatingDialog.shared().hide();

    // Chrome's engine: always on this computer, and it goes on after the ends of its own.
    const made = [];
    const asked = [];
    window.SpeechRecognition = class extends window.EventTarget {
        static async available(options) { asked.push(options); return computer.answer; }
        static async install(options) { asked.push(options); return true; }
        constructor() { super(); this.starts = []; made.push(this); }
        start(track) { this.starts.push(track); }
        stop() {
            this.isStopped = true;
            if (this.last) this.hears(...this.last);
            this.dispatchEvent(new window.Event('end'));
        }
        abort() { this.isAborted = true; }
        hears(...results) {
            const event = new window.Event('result');
            event.results = results.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal }));
            event.resultIndex = this.from ?? 0;
            this.dispatchEvent(event);
        }
    };
    for (const [answer, status] of [['available', 'ready'], ['downloadable', 'install'], ['downloading', 'install'], ['unavailable', 'unsupported']]) {
        computer.answer = answer;
        assert.equal(await chromeEngine.check('ru'), status);
    }
    assert.equal(await chromeEngine.check('ka'), 'unsupported', 'a language without a pack');
    await chromeEngine.install('en');
    for (const options of asked) assert.equal(options.processLocally, true);
    assert.deepEqual(asked.at(-1).langs[0], 'en-US');

    const heard = [];
    const ends = [];
    const track = { readyState: 'live' };
    let now = 0;
    window.performance.now = () => now;
    const stop = chromeEngine.listen(track, 'ru', { onText: (...words) => heard.push(words), onEnd: error => ends.push(error) });
    const [recognition] = made;
    assert.equal(recognition.processLocally, true, 'without it Chrome may send the voice to Google');
    assert.equal(recognition.lang, 'ru-RU');
    assert.deepEqual(recognition.starts, [track]);
    recognition.hears(['Раз', false], [' два', false]);
    assert.deepEqual(heard.at(-1), ['Раз два', false]);
    recognition.hears(['Раз два.', true]);
    assert.deepEqual(heard.slice(-2), [['Раз два.', true], ['', false]]);
    recognition.from = 1;
    recognition.hears(['Раз два.', true], [' Три', false]);
    now = 5000;
    recognition.dispatchEvent(new window.Event('end'));
    assert.deepEqual(heard.at(-1), [' Три', true], 'a phrase cut off by the end is not lost');
    assert.equal(recognition.starts.length, 2, 'it goes on after a pause');
    now = 5100;
    recognition.dispatchEvent(new window.Event('end'));
    assert.deepEqual(ends, ['ended'], 'one that ends at once is not started for ever');

    // The stop: the microphone hears nothing more, the words still on their way arrive, and only then Chrome is stopped.
    const begin = async () => {
        heard.length = ends.length = 0;
        const own = { readyState: 'live', enabled: true };
        const end = chromeEngine.listen(own, 'ru', { onText: (...words) => heard.push(words), onEnd: error => ends.push(error) });
        return { track: own, stop: end, recognition: made.at(-1) };
    };
    const cut = await begin();
    cut.recognition.hears(['Ждал большего. Актёры', false]);
    cut.stop(false);
    assert.equal(cut.track.enabled, false);
    assert.equal(cut.recognition.isStopped, undefined);
    cut.recognition.hears(['Ждал большего. Актёры как бы стараются', false]);
    assert.equal([...pauses.keys()].filter(({ ms }) => ms === 700).length, 1, 'new words put the stop off');
    cut.recognition.last = [['Ждал большего.', true]];
    await later(700);
    assert.equal(cut.recognition.isStopped, true);
    assert.deepEqual(heard.filter(([, isFinal]) => isFinal), [['Ждал большего.', true], ['Актёры как бы стараются', true]],
        'Chrome finishes the first sentence only; the words after it were on the screen');
    assert.deepEqual(ends, [null]);

    const whole = await begin();
    whole.recognition.hears(['ждал большего актёры', false]);
    whole.stop(false);
    whole.recognition.last = [['Ждал большего актёры.', true]];
    await later(700);
    assert.deepEqual(heard.filter(([, isFinal]) => isFinal), [['Ждал большего актёры.', true]], 'nothing is written twice');

    const dropped = await begin();
    dropped.stop(true);
    assert.equal(dropped.recognition.isAborted, true);
    assert.equal([...pauses.keys()].filter(({ ms }) => ms === 700).length, 0);

    console.log('dictationField: ok');
    process.exit(0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
