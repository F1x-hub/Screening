/**
 * DictationField - a microphone in the corner of a text field: press, speak, the text appears.
 *
 *   const dictation = new DictationField(textarea, {
 *       max: 500,                          // characters, as `getLength` counts them
 *       getLength: text => text.length,
 *       getPageUrl: () => url              // where the microphone can be allowed when here it cannot
 *   });
 *   dictation.applyTexts();                // in the language of the interface; again when it changes
 *   dictation.stop();                      // the last words still arrive; false when nothing was recorded
 *   dictation.release();                   // at once: before the text is stored or the field goes away
 *   dictation.setAvailable(false);         // while the field waits for its text
 *
 * The words go in at the cursor and leave the rest of the text alone. The phrase being spoken is
 * shown as it is heard; a finished one is cleaned by DictationText.js, and «Вернуть как было»
 * brings the heard text back. Every change is an `input` event of the field, so its owner sees it
 * as typing. Typing by hand ends the recording. The recording itself is DictationService.js, the
 * look `.dictation` in rating-dialog.css, the texts `dictation.*`.
 */
(function (global) {
'use strict';

const MICROPHONE_ICON = '<svg data-icon="MICROPHONE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 2.5H10A3 3 0 0 1 13 5.5V9.5A3 3 0 0 1 10 12.5H10A3 3 0 0 1 7 9.5V5.5A3 3 0 0 1 10 2.5Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2.5L10 12.5C11.66 12.5 13 11.16 13 9.5L13 5.5C13 3.84 11.66 2.5 10 2.5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4.5 9.5A5.5 5.5 0 0 0 15.5 9.5M10 15V17.5"/></svg>';
const STOP_ICON = '<svg data-icon="STOP" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.5 4H13.5A2.5 2.5 0 0 1 16 6.5V13.5A2.5 2.5 0 0 1 13.5 16H6.5A2.5 2.5 0 0 1 4 13.5V6.5A2.5 2.5 0 0 1 6.5 4Z"/></svg>';
const RECORDING = ['listening', 'quiet'];

const t = (key, max) => (global.i18n?.get?.(`dictation.${key}`) ?? key).replace('{max}', max);

class DictationField {
    constructor(field, { max, getLength, getPageUrl }) {
        Object.assign(this, { field, max, getLength, getPageUrl });
        this.session = null;
        this.build();
    }

    build() {
        const { field } = this;
        const box = document.createElement('div');
        box.className = 'dictation';
        box.innerHTML = `
            <div class="dictation__bar">
                <p class="dictation__note" id="${field.id}Dictation" role="status"></p>
                <button type="button" class="btn btn-ghost btn-sm dictation__action" hidden></button>
                <button type="button" class="icon-btn icon-btn--sm dictation__button" aria-pressed="false" aria-describedby="${field.id}Dictation">${MICROPHONE_ICON}</button>
            </div>`;
        field.replaceWith(box);
        box.prepend(field);
        this.bar = box.querySelector('.dictation__bar');
        this.note = box.querySelector('.dictation__note');
        this.action = box.querySelector('.dictation__action');
        this.button = box.querySelector('.dictation__button');

        this.button.addEventListener('click', () => {
            if (this.session) this.stop();
            else void this.record();
        });
        this.action.addEventListener('click', () => this.runAction());
        // The row under the text is a part of the field.
        this.bar.addEventListener('click', event => {
            if (!event.target.closest('button')) field.focus();
        });
        field.addEventListener('beforeinput', () => { if (this.heard) this.release(); });
        field.addEventListener('input', () => { if (!this.isWriting) this.say(''); });
    }

    applyTexts() {
        this.button.setAttribute('aria-label', t('label'));
        this.showButton();
    }

    setAvailable(isAvailable) {
        this.button.disabled = !isAvailable;
    }

    async record() {
        this.lang = global.i18n?.currentLocale || 'ru';
        this.heard = null;
        this.place = null;
        this.isFull = this.room() <= 0;
        if (this.isFull) return this.say('limit', { isProblem: true });
        const session = global.DictationService.start({
            lang: this.lang,
            onState: state => this.showState(state),
            onText: heard => { if (this.session === session) this.hear(heard); }
        });
        this.session = session;
        const reason = await session.finished;
        // Released meanwhile, or another recording has begun.
        if (this.session === session) this.finish(reason);
    }

    /** @returns {boolean} whether there was a recording to stop */
    stop() {
        if (!this.session || this.state === 'stopping') return false;
        this.session.stop();
        return true;
    }

    release() {
        const { session } = this;
        if (session) {
            this.finish(null);
            session.cancel();
        }
        this.say('');
    }

    finish(reason) {
        this.session = null;
        this.showState('idle');
        const isCleaned = this.heard && this.settle();
        this.heard = null;
        if (this.isFull) this.say('limit', { isProblem: true });
        else if (reason) this.explain(reason);
        else if (isCleaned) this.say('cleaned', { action: 'as_heard', run: () => this.showAsHeard() });
        else this.say('');
    }

    // The text

    hear(heard) {
        const { field } = this;
        if (!heard.phrases.length && !heard.interim && !this.place) return;
        // Changed by somebody else, such as a deleted draft: the place in the text is lost.
        if (this.place && field.value !== this.place.shown) return this.release();
        this.place ??= { before: field.value.slice(0, field.selectionEnd), after: field.value.slice(field.selectionEnd) };
        this.heard = heard;
        this.write([this.clean(heard.phrases), heard.interim].filter(Boolean).join(' '));
        if (this.isFull) this.stop();
    }

    clean(phrases) {
        const { DictationText } = global;
        return DictationText.clean(phrases.join(' '), this.lang, DictationText.startsSentence(this.place.before));
    }

    /** The last version of the text. @returns {boolean} whether the cleaning took words out */
    settle() {
        const { phrases, interim } = this.heard;
        if (this.field.value !== this.place.shown) return false;
        const { before, after } = this.place;
        const all = [...phrases, interim].filter(Boolean);
        const cleaned = global.DictationText.close(before, this.clean(all), after);
        this.write(cleaned);
        this.place.heard = global.DictationText.close(before, all.join(' '), after);
        return cleaned.toLowerCase() !== this.place.heard.toLowerCase() && this.getLength(this.place.heard) <= this.room();
    }

    showAsHeard() {
        if (this.field.value === this.place.shown) this.write(this.place.heard);
        this.say('');
        this.field.focus();
    }

    /** Characters left for the dictated text with a space on each side. */
    room() {
        const rest = this.place ? this.place.before + this.place.after : this.field.value;
        return this.max - this.getLength(rest) - 2;
    }

    write(text) {
        const { field, place } = this;
        const room = this.room();
        if (this.getLength(text) > room) {
            this.isFull = true;
            const start = [...text].slice(0, Math.max(0, room)).join('');
            text = start.slice(0, Math.max(0, start.lastIndexOf(' ')));
        }
        const piece = global.DictationText.fit(place.before, text, place.after);
        const value = place.before + piece + place.after;
        place.shown = value;
        if (field.value === value) return;
        field.value = value;
        const caret = place.before.length + piece.trimEnd().length;
        field.setSelectionRange(caret, caret);
        if (!place.after) field.scrollTop = field.scrollHeight;
        this.isWriting = true;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        this.isWriting = false;
        this.showBar();
    }

    // What is said about it

    showState(state) {
        this.state = state;
        this.showButton();
        this.say(['idle', 'preparing'].includes(state) ? '' : state);
    }

    showButton() {
        const { button, state = 'idle' } = this;
        const isRecording = RECORDING.includes(state);
        const isBusy = !isRecording && state !== 'idle';
        const title = t(state === 'idle' ? 'start' : 'stop');
        button.title = title;
        button.setAttribute('aria-pressed', String(isRecording));
        button.setAttribute('aria-busy', String(isBusy));
        button.classList.toggle('btn--pending', isBusy);
        button.innerHTML = isRecording ? STOP_ICON : MICROPHONE_ICON;
    }

    explain(reason) {
        const { needsPage, denied } = global.DictationService.REASONS;
        const url = { [needsPage]: this.getPageUrl, [denied]: DictationField.settingsUrl }[reason];
        this.say(reason, { isProblem: true, ...(url && { action: `${reason}_action`, run: () => chrome.tabs.create({ url: url() }) }) });
    }

    /** One line under the text, with one button at most. */
    say(key, { isProblem = false, action = '', run = null } = {}) {
        this.note.textContent = key && t(key, this.max);
        this.note.classList.toggle('is-problem', isProblem);
        const hadFocus = document.activeElement === this.action;
        this.action.hidden = !action;
        this.action.textContent = action && t(action);
        this.runAction = run ?? (() => {});
        if (hadFocus && !action) this.button.focus();
        if (key) this.showBar();
    }

    /** The field grows with its text and its notes: the row with the button stays in the window. */
    showBar() {
        this.bar.scrollIntoView({ block: 'nearest' });
    }

    /** Where Chrome keeps the microphone of this extension. */
    static settingsUrl() {
        return `chrome://settings/content/siteDetails?site=${encodeURIComponent(`chrome-extension://${chrome.runtime.id}/`)}`;
    }
}

global.DictationField = DictationField;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DictationField };
}
})(globalThis);
