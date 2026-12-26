/**
 * RatingDialog - the one dialog for rating a film: on Movie Details, on Ratings and in the popup.
 *
 *   RatingDialog.shared().open({
 *       movie,                      // { kinopoiskId, name, posterUrl, year, genres }
 *       user, service,              // whose rating it is, and the RatingService that reads and stores it
 *       theme, iconMarkup,          // franchise rating theme and its button icon (stars by default)
 *       episodeLink,                // series: link to the episode scores on Movie Details
 *       known,                      // the rating the page has: null when there is none, undefined when
 *                                   // the page does not know; a text it does not know is left out
 *       onLoaded: rating => {},     // the stored rating, null without one
 *       show: request => undo,      // puts a new rating on the page; `undo()` puts the old one back
 *       onSaved: rating => {}       // the new rating as it is stored
 *   });
 *
 * `request` is { rating, comment, review, existingId, ratingChanged, commentChanged,
 * reviewChanged }; `RatingService.saveRequest()` turns it into a write. A text the user left
 * alone is not sent, so the stored one stays.
 *
 * Everything answers at once: the stars do not wait for the read, and «Сохранить» closes the
 * dialog while the write goes on behind it. What is not stored yet is never lost. The texts are
 * kept as a draft (localStorage, per account and film) from the first letter until their write
 * has ended; a dialog closed without saving, or a failed write, says so in a toast that opens
 * it again, and the next opening of the film shows the draft with a way to delete it. A page
 * closed in the middle of a write leaves it to the next one (`RatingService.finishSaves()`).
 * A rating given outside the dialog goes through `store()` with the same options, and
 * `remove()` deletes one.
 *
 * The dialog builds its own markup, keeps Tab inside itself, closes on Escape, the close
 * button, Cancel and a press on the backdrop, and returns focus to the element that opened it.
 * Styles: src/shared/styles/rating-dialog.css. Uses the global `i18n`, `Utils` and
 * `RatingConfig` when the page loads them; `remove()` needs `ConfirmDialog`, and voice input in
 * the two texts needs `DictationField`.
 */
(function (global) {
'use strict';

const COMMENT_MAX = 500;
const REVIEW_MAX = 5000;
const REREAD_MS = 2000;
const DEFAULT_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>';
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function t(key, values = {}) {
    const fullKey = `rating_dialog.${key}`;
    let text = fullKey;
    try {
        const value = global.i18n?.get?.(fullKey);
        if (typeof value === 'string' && value !== fullKey) text = value;
    } catch { /* keep the key */ }
    Object.entries(values).forEach(([name, value]) => {
        text = text.split(`{${name}}`).join(String(value));
    });
    return text;
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function getMovieId(movie) {
    return Number(movie?.kinopoiskId || movie?.movieId);
}

function textLength(value) {
    const config = global.RatingConfig;
    return config?.getLength ? config.getLength(value) : Array.from(String(value || '').replace(/\r\n?/g, '\n')).length;
}

function normalizeComment(value) {
    if (typeof global.Utils?.normalizeRatingComment === 'function') return global.Utils.normalizeRatingComment(value);
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeReview(value) {
    if (typeof global.Utils?.normalizeRatingReview === 'function') return global.Utils.normalizeRatingReview(value);
    return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
}

/** Shows a toast; `action` is { label, run } for its button. */
function showToast(message, type, action = null) {
    return global.Utils?.showToast?.(message, type, undefined, action ? { actionLabel: action.label, onAction: action.run } : {});
}

const CLOSE_ICON = '<svg data-icon="CLOSE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg>';
const PEN_ICON = '<svg data-icon="EDIT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16L4.8 12.2L12.6 4.4A1.7 1.7 0 0 1 15 4.4L15.6 5A1.7 1.7 0 0 1 15.6 7.4L7.8 15.2Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.4 6.6L12.6 4.4A1.7 1.7 0 0 1 15 4.4L15.6 5A1.7 1.7 0 0 1 15.6 7.4L13.4 9.6Z"/></svg>';
const EYE_ICON = '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>';

class RatingDialog {
    constructor() {
        this.root = null;
        this.elements = {};
        this.options = null;
        this.rating = 0;
        this.original = { id: null, rating: 0, comment: '', review: '' };
        // What the user changed in this opening: the fresh read leaves it alone.
        this.touched = { rating: false, comment: false, review: false };
        this.reading = null;
        this.writes = new Map(); // draft key → the film's latest write while it runs
        this.dictation = {}; // the microphone of each text
        this.trigger = null;
        this.spoilerPopup = null;
        this.spoilerTarget = null;
    }

    static shared() {
        if (!RatingDialog.instance) RatingDialog.instance = new RatingDialog();
        return RatingDialog.instance;
    }

    ensureElements() {
        if (this.root?.isConnected) return this.root;

        const root = document.createElement('div');
        root.id = 'ratingModal';
        root.className = 'modal-overlay rating-dialog-overlay';
        root.style.display = 'none';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-labelledby', 'ratingModalTitle');
        root.tabIndex = -1;
        root.innerHTML = `
            <div class="modal rating-modal-redesign">
                <div class="rating-modal-header">
                    <h2 class="modal-title" id="ratingModalTitle"></h2>
                    <button type="button" class="modal-close" id="ratingModalClose">${CLOSE_ICON}</button>
                </div>
                <div class="rating-modal-body">
                    <div class="rating-poster-container">
                        <img id="ratingMoviePoster" class="rating-modal-poster" alt="" hidden>
                        <div class="rating-movie-info-overlay">
                            <h3 id="ratingMovieTitle" class="rating-movie-title"></h3>
                            <p id="ratingMovieMeta" class="rating-movie-meta"></p>
                        </div>
                    </div>
                    <div class="rating-stars-container">
                        <p id="ratingStatus" class="rating-status" aria-live="polite"></p>
                        <div class="stars-wrapper" id="ratingStars" role="group" aria-describedby="ratingStatus"></div>
                        <a class="episode-rating-link" id="episodeRatingLink" hidden></a>
                    </div>
                    <div class="rating-review-section">
                        <div class="rating-draft" id="ratingDraft" role="status" hidden>
                            <span data-rating-dialog-text="draft_note"></span>
                            <button type="button" class="btn btn-ghost btn-sm" id="deleteRatingDraft" data-rating-dialog-text="draft_delete"></button>
                        </div>
                        <button type="button" id="writeReviewBtn" class="btn review-write-btn">
                            <span class="icon">${PEN_ICON}</span> <span data-rating-dialog-text="write_review"></span>
                        </button>
                        <div id="reviewContainer" class="review-container" inert>
                            <div class="review-content">
                                <div class="rating-text-field">
                                    <label for="ratingComment" class="rating-text-label" data-rating-dialog-text="comment_label"></label>
                                    <textarea id="ratingComment" class="review-textarea" rows="4" maxlength="${COMMENT_MAX}"></textarea>
                                    <div class="char-counter" aria-live="polite"><span id="charCount">0</span>/${COMMENT_MAX}</div>
                                </div>
                                <div class="rating-text-field rating-review-field">
                                    <label for="ratingReview" class="rating-text-label" data-rating-dialog-text="review_label"></label>
                                    <p class="rating-review-visibility" data-rating-dialog-text="review_visibility"></p>
                                    <textarea id="ratingReview" class="review-textarea review-textarea--long" rows="10" maxlength="${REVIEW_MAX}"></textarea>
                                    <div class="char-counter" aria-live="polite"><span id="reviewCharCount">0</span>/${REVIEW_MAX}</div>
                                    <div id="ratingReviewError" class="rating-review-error" role="alert" hidden></div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="rating-modal-footer">
                    <button type="button" id="cancelRatingBtn" class="btn btn-secondary" data-rating-dialog-text="cancel"></button>
                    <button type="button" id="saveRatingBtn" class="btn btn-primary" data-rating-dialog-text="save"></button>
                </div>
            </div>
        `;

        const $ = selector => root.querySelector(selector);
        this.elements = {
            root,
            title: $('#ratingModalTitle'),
            close: $('#ratingModalClose'),
            body: $('.rating-modal-body'),
            poster: $('#ratingMoviePoster'),
            movieTitle: $('#ratingMovieTitle'),
            movieMeta: $('#ratingMovieMeta'),
            status: $('#ratingStatus'),
            stars: $('#ratingStars'),
            episodeLink: $('#episodeRatingLink'),
            draft: $('#ratingDraft'),
            deleteDraft: $('#deleteRatingDraft'),
            writeReview: $('#writeReviewBtn'),
            reviewContainer: $('#reviewContainer'),
            comment: $('#ratingComment'),
            commentCount: $('#charCount'),
            review: $('#ratingReview'),
            reviewCount: $('#reviewCharCount'),
            reviewError: $('#ratingReviewError'),
            cancel: $('#cancelRatingBtn'),
            save: $('#saveRatingBtn')
        };
        this.bindEvents();
        if (global.DictationField) {
            const options = { getLength: textLength, getPageUrl: () => this.getPageUrl() };
            this.dictation = {
                comment: new global.DictationField(this.elements.comment, { max: COMMENT_MAX, ...options }),
                review: new global.DictationField(this.elements.review, { max: REVIEW_MAX, ...options })
            };
        }
        // The extension CSP blocks inline onerror.
        this.elements.poster.addEventListener('error', () => {
            this.elements.poster.hidden = true;
        });

        document.body.appendChild(root);
        this.root = root;
        return root;
    }

    bindEvents() {
        const { root, close, cancel, save, stars, deleteDraft, writeReview, comment, review } = this.elements;

        close.addEventListener('click', () => this.close());
        cancel.addEventListener('click', () => this.close());
        save.addEventListener('click', () => this.submit());
        root.addEventListener('mousedown', event => {
            if (event.target === root) this.close();
        });
        root.addEventListener('keydown', event => this.handleKeydown(event));
        root.addEventListener('scroll', () => this.hideSpoilerPopup(), true);

        stars.addEventListener('pointerover', event => {
            const button = event.target.closest('.star-rating-btn');
            if (button) this.paintStars(Number(button.dataset.rating), true);
        });
        stars.addEventListener('pointerleave', () => this.paintStars(this.rating, false));
        stars.addEventListener('focusin', event => {
            const button = event.target.closest('.star-rating-btn');
            if (button) this.paintStars(Number(button.dataset.rating), true);
        });
        stars.addEventListener('focusout', event => {
            if (event.target.closest('.star-rating-btn')) this.paintStars(this.rating, false);
        });
        stars.addEventListener('keydown', event => {
            const button = event.target.closest('.star-rating-btn');
            if (!button) return;
            const buttons = [...stars.querySelectorAll('.star-rating-btn')];
            const index = buttons.indexOf(button);
            const target = {
                ArrowLeft: Math.max(0, index - 1),
                ArrowDown: Math.max(0, index - 1),
                ArrowRight: Math.min(buttons.length - 1, index + 1),
                ArrowUp: Math.min(buttons.length - 1, index + 1),
                Home: 0,
                End: buttons.length - 1
            }[event.key];
            if (target === undefined) return;
            event.preventDefault();
            buttons[target].focus();
        });
        stars.addEventListener('click', event => {
            const button = event.target.closest('.star-rating-btn');
            if (!button) return;
            const before = this.rating;
            this.touched.rating = true;
            this.rating = Number(button.dataset.rating);
            this.paintStars(this.rating, false);
            if (event.detail) this.lightStars(before);
            this.keepDraft();
        });

        deleteDraft.addEventListener('click', () => this.deleteDraft());
        writeReview.addEventListener('click', () => {
            this.setReviewVisible(true);
            comment.focus();
        });
        comment.addEventListener('input', () => {
            this.touched.comment = true;
            this.elements.commentCount.textContent = textLength(comment.value);
            this.keepDraft();
        });
        review.addEventListener('input', () => {
            this.touched.review = true;
            this.elements.reviewCount.textContent = textLength(review.value);
            this.clearReviewError();
            this.keepDraft();
        });
        for (const field of [comment, review]) {
            field.addEventListener('mouseup', () => this.updateSpoilerPopup(field));
            field.addEventListener('keyup', () => this.updateSpoilerPopup(field));
            field.addEventListener('blur', () => setTimeout(() => this.hideSpoilerPopup(), 200));
        }
        window.addEventListener('resize', () => this.hideSpoilerPopup());
    }

    applyTexts() {
        const { root, title, close, stars, episodeLink } = this.elements;
        title.textContent = t('title');
        close.setAttribute('aria-label', t('close'));
        stars.setAttribute('aria-label', t('stars_label'));
        episodeLink.textContent = t('rate_episodes');
        root.querySelectorAll('[data-rating-dialog-text]').forEach(element => {
            element.textContent = t(element.dataset.ratingDialogText);
        });
        Object.values(this.dictation).forEach(dictation => dictation.applyTexts());
    }

    /** This film on its own page with the dialog open and the draft in it: there Chrome can ask for the microphone. */
    getPageUrl() {
        return chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${getMovieId(this.options.movie)}&rate=1`);
    }

    /** Ends voice input at once and keeps what it has heard. */
    endDictation() {
        Object.values(this.dictation).forEach(dictation => dictation.release());
    }

    /**
     * @param {Object} options - see the file comment
     */
    open(options) {
        const { movie, user, service } = options;
        if (this.isOpen()) this.hide();
        this.wayBack?.dismiss();
        this.ensureElements();
        this.applyTexts();
        this.options = options;
        this.key = service.draftKey(user.uid, getMovieId(movie));
        this.trigger = options.trigger || (document.activeElement instanceof HTMLElement ? document.activeElement : null);

        const { poster, movieTitle, movieMeta, episodeLink } = this.elements;
        const posterUrl = global.Utils?.safeImageUrl?.(movie.posterUrl) || '';
        poster.hidden = !posterUrl;
        if (posterUrl) poster.src = global.Utils.pictureAt(posterUrl, 520);
        movieTitle.textContent = global.Utils?.filmTitles?.(movie).title || movie.name || '';
        movieMeta.textContent = [movie.year, global.Utils?.formatGenres?.(movie.genres, 3)].filter(Boolean).join(' · ');

        this.renderStars(options.theme || '', options.iconMarkup || DEFAULT_ICON);
        episodeLink.hidden = !options.episodeLink;
        if (options.episodeLink) episodeLink.href = options.episodeLink;
        else episodeLink.removeAttribute('href');

        // Open at once with what the page already knows. The read below only
        // confirms it, so a press never waits for the network.
        this.reset();
        this.applyRating(options.known);
        // While a write is running, its choice is what the page shows, not a draft.
        const draft = this.writes.has(this.key) ? null : this.readDraft(this.key);
        if (draft) this.applyDraft(draft);
        this.show();
        void this.readStored();
    }

    reset() {
        this.reading = null;
        this.touched = { rating: false, comment: false, review: false };
        this.elements.draft.hidden = true;
        this.clearReviewError();
        this.setReviewVisible(false);
        this.setTextsWaiting(false);
    }

    /**
     * The stored rating, under what the user has already changed. Asked for until the database
     * answers: until then a text the page does not know cannot be told from an empty one.
     */
    async readStored() {
        const { key, options: { movie, user, service, known, onLoaded } } = this;
        const reading = {};
        this.reading = reading;
        this.setTextsWaiting(true, known);
        // A read that overtakes the film's own write would bring the old rating back.
        await this.writes.get(key);
        let rating;
        while (rating === undefined && this.reading === reading) {
            try {
                rating = await service.getRating(user.uid, getMovieId(movie));
            } catch (error) {
                console.warn('RatingDialog: could not read the stored rating', error);
                await new Promise(resolve => setTimeout(resolve, REREAD_MS));
            }
        }
        // Closed or opened again meanwhile: the answer belongs to a dialog that is gone.
        if (this.reading !== reading) return;
        this.reading = null;
        this.setTextsWaiting(false);
        this.applyRating(rating);
        onLoaded?.(rating);
    }

    /**
     * A text the page does not know waits for the read: an empty field would look like «ничего
     * не написано», and typing into it would replace the stored text unseen.
     */
    setTextsWaiting(waiting, known) {
        for (const name of ['comment', 'review']) {
            const field = this.elements[name];
            const wait = waiting && !this.touched[name] && known !== null && known?.[name] === undefined;
            field.readOnly = wait;
            this.dictation[name]?.setAvailable(!wait);
            field.setAttribute('aria-busy', String(wait));
            field.placeholder = t(wait ? 'text_loading' : `${name}_placeholder`);
        }
    }

    renderStars(theme, iconMarkup) {
        const { stars } = this.elements;
        stars.innerHTML = '';
        for (let score = 1; score <= 10; score++) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = theme ? `star-rating-btn ${theme}-rating-btn` : 'star-rating-btn';
            button.dataset.rating = String(score);
            button.setAttribute('aria-label', t('star_aria', { rating: score }));
            button.setAttribute('aria-pressed', 'false');
            button.dataset.press = 'lively';
            button.innerHTML = iconMarkup;
            stars.appendChild(button);
        }
    }

    /** The stored rating: becomes what a change is compared with, and fills the untouched fields. */
    applyRating(existing) {
        this.original = {
            id: existing?.id || null,
            rating: Number(existing?.rating) || 0,
            comment: normalizeComment(existing?.comment),
            review: normalizeReview(existing?.review)
        };
        if (!this.touched.rating) this.setRating(this.original.rating);
        if (!this.touched.comment) this.setText('comment', this.original.comment);
        if (!this.touched.review) this.setText('review', this.original.review);
        if (this.original.comment || this.original.review) this.setReviewVisible(true);
        // A draft whose write reached the server after all is not a draft any more.
        if (!this.elements.draft.hidden && !this.isChanged()) this.forgetDraft();
    }

    setRating(rating) {
        this.rating = rating;
        this.paintStars(rating, false);
    }

    setText(name, text) {
        this.elements[name].value = text;
        this.elements[`${name}Count`].textContent = textLength(text);
    }

    /** Whether the dialog holds something that is not stored. */
    isChanged() {
        const { comment, review } = this.elements;
        return this.rating !== this.original.rating
            || normalizeComment(comment.value) !== this.original.comment
            || normalizeReview(review.value) !== this.original.review;
    }

    // Drafts: what is not stored yet. While its write runs, a draft holds the request as well.

    readDraft(key) {
        try {
            return JSON.parse(localStorage.getItem(key));
        } catch {
            return null;
        }
    }

    writeDraft(key, draft) {
        try {
            if (draft) localStorage.setItem(key, JSON.stringify(draft));
            else localStorage.removeItem(key);
        } catch { /* storage is full or off: the text stays in the open dialog */ }
    }

    /** The user's own changes: a field left alone is null. */
    ownChanges() {
        const { comment, review } = this.elements;
        return {
            rating: this.touched.rating ? this.rating : null,
            comment: this.touched.comment ? comment.value : null,
            review: this.touched.review ? review.value : null
        };
    }

    /** Keeps the texts typed so far. A score alone is one press to repeat, so it makes no draft. */
    keepDraft() {
        const { comment, review } = this.elements;
        const typed = (this.touched.comment && normalizeComment(comment.value) !== this.original.comment)
            || (this.touched.review && normalizeReview(review.value) !== this.original.review);
        this.writeDraft(this.key, typed ? this.ownChanges() : null);
        return typed;
    }

    applyDraft(draft) {
        for (const name of ['rating', 'comment', 'review']) this.touched[name] = draft[name] !== null;
        if (this.touched.rating) this.setRating(draft.rating);
        if (this.touched.comment) this.setText('comment', draft.comment);
        if (this.touched.review) this.setText('review', draft.review);
        if (this.touched.comment || this.touched.review) this.setReviewVisible(true);
        this.elements.draft.hidden = false;
    }

    forgetDraft() {
        this.writeDraft(this.key, null);
        this.elements.draft.hidden = true;
    }

    /** «Удалить черновик»: back to the stored rating; the toast can bring the draft back. */
    deleteDraft() {
        const { key } = this;
        this.endDictation();
        const draft = this.ownChanges();
        this.forgetDraft();
        this.touched = { rating: false, comment: false, review: false };
        this.applyRating(this.original);
        this.clearReviewError();
        this.elements[this.elements.writeReview.hidden ? 'comment' : 'writeReview'].focus();
        showToast(t('draft_deleted'), 'success', { label: global.i18n?.get?.('confirm_dialog.undo') || 'confirm_dialog.undo', run: () => {
            this.writeDraft(key, draft);
            if (this.isOpen() && this.key === key) this.applyDraft(draft);
        } });
    }

    /** Shows the two texts in place of the button that opens them. */
    setReviewVisible(visible) {
        const { reviewContainer, writeReview } = this.elements;
        writeReview.hidden = visible;
        reviewContainer.classList.toggle('is-open', visible);
        reviewContainer.inert = !visible;
    }

    paintStars(rating, isHover) {
        this.elements.stars.querySelectorAll('.star-rating-btn').forEach(button => {
            const score = Number(button.dataset.rating);
            button.classList.toggle('active', score <= rating && !isHover);
            button.classList.toggle('hover', score <= rating && isHover);
            const selected = isHover ? this.rating : rating;
            button.setAttribute('aria-pressed', String(selected > 0 && score === selected));
        });
        const { status } = this.elements;
        const key = rating > 0 ? (isHover ? 'status_preview' : 'status_selected') : 'status_prompt';
        const word = RatingDialog.scoreWord(rating);
        status.textContent = word ? `${t(key, { rating })} — ${word}` : t(key, { rating });
        status.dataset.state = rating > 0 ? (isHover ? 'preview' : 'selected') : 'empty';
    }

    /** The stars a click has added jump one after another up to the chosen one. */
    lightStars(before) {
        const added = [...this.elements.stars.children].slice(Math.min(before, this.rating - 1), this.rating);
        added.forEach((button, index) => window.PressService?.pop(button.firstElementChild, { lively: true, delay: index * 32 }));
    }

    /** Word for a 1–10 score («Шедевр», «Плохо»...), or '' when there is none. */
    static scoreWord(value) {
        const score = Math.round(Number(value));
        if (!(score >= 1 && score <= 10)) return '';
        const key = `rating_dialog.words.${score}`;
        const word = t(`words.${score}`);
        return word === key ? '' : word;
    }

    /** @returns {Object|null} what to save, or null after telling the user what is missing */
    buildRequest() {
        if (!this.rating || this.rating < 1) {
            showToast(t('choose_rating'), 'warning');
            return null;
        }
        const comment = normalizeComment(this.elements.comment.value);
        const review = normalizeReview(this.elements.review.value);
        if (textLength(review) > REVIEW_MAX) {
            this.showReviewError(t('review_too_long', { max: REVIEW_MAX }));
            return null;
        }
        return {
            rating: this.rating,
            comment,
            review,
            existingId: this.original.id,
            ratingChanged: !this.original.id || this.rating !== this.original.rating,
            commentChanged: comment !== this.original.comment,
            reviewChanged: review !== this.original.review
        };
    }

    async submit() {
        if (!this.isOpen()) return;
        this.endDictation();
        const request = this.buildRequest();
        if (!request) return;
        const reopen = this.reopener();
        if (!this.isChanged()) {
            this.forgetDraft();
            this.hide();
            return;
        }

        const write = this.store(this.options, request);
        this.hide();
        // The mascot answers a new score: the higher, the happier (src/shared/mascot/Mascot.js).
        if (request.ratingChanged && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'rated', score: request.rating } }));

        try {
            const saved = await write;
            // «Добавлено в «Просмотрено»» with its undo says it already.
            if (!saved?.bookmarkChange) showToast(t(request.ratingChanged ? 'saved' : 'saved_text'), 'success');
        } catch (error) {
            console.error('Error saving rating:', error);
            this.wayBack = showToast(t('save_error'), 'error', { label: t('reopen'), run: reopen });
        }
    }

    /**
     * Puts a rating on the page at once and stores it behind the page's back; a failed write
     * leaves its choice as a draft.
     * @returns {Promise<Object>} the rating as it is stored
     */
    async store({ movie, user, service, show, onSaved }, request) {
        const movieId = getMovieId(movie);
        const key = service.draftKey(user.uid, movieId);
        const undo = show(request);
        const draft = {
            rating: request.ratingChanged ? request.rating : null,
            comment: request.commentChanged ? request.comment : null,
            review: request.reviewChanged ? request.review : null
        };
        this.writeDraft(key, { ...draft, request });
        // A draft without this request is newer: typed into the next opening of the dialog.
        const replaceDraft = next => {
            if (JSON.stringify(this.readDraft(key)?.request) === JSON.stringify(request)) this.writeDraft(key, next);
        };
        try {
            const { result, isLast } = await this.write(key, () => service.saveRequest(user, movieId, movie, request), undo);
            replaceDraft(null);
            if (isLast) onSaved?.(result);
            return result;
        } catch (error) {
            replaceDraft(draft);
            throw error;
        }
    }

    /**
     * Asks and deletes the viewer's rating. `hide()` takes it off the page before the server
     * answers and returns the way back, or nothing when the page does not show it any more.
     * @returns {Promise<boolean>} whether the rating is deleted
     */
    async remove({ user, service, movieId, ratingId, hide }) {
        const confirmed = await global.ConfirmDialog.confirm({
            title: t('delete_title'), message: t('delete_message'),
            confirmLabel: global.i18n.get('confirm_dialog.delete'), danger: true
        });
        const undo = confirmed && hide();
        if (!undo) return false;
        try {
            await this.write(service.draftKey(user.uid, movieId), () => service.deleteRating(user.uid, ratingId), undo);
        } catch {
            showToast(t('delete_error'), 'error');
            return false;
        }
        showToast(t('deleted'), 'success');
        return true;
    }

    /**
     * Writes of one film go one after another, in all tabs, and a read of the dialog waits for
     * them. A failed one takes its change off the page, unless a newer one is there by then:
     * the page shows the last choice.
     * @returns {Promise<{ result: *, isLast: boolean }>}
     */
    async write(key, run, undo) {
        const write = navigator.locks.request(key, run);
        const ended = write.then(() => {}, () => {});
        const isLast = () => this.writes.get(key) === ended;
        this.writes.set(key, ended);
        try {
            const result = await write;
            return { result, isLast: isLast() };
        } catch (error) {
            if (isLast()) undo();
            throw error;
        } finally {
            if (isLast()) this.writes.delete(key);
        }
    }

    /** Opens the same film again: the action of the toasts that follow a closed dialog. */
    reopener() {
        const options = { ...this.options, trigger: this.trigger };
        return () => this.open(options);
    }

    show() {
        const { root } = this;
        root.style.display = 'flex';
        // Priority order, not document order.
        const target = ['.modal-close', FOCUSABLE]
            .map(selector => root.querySelector(selector))
            .find(Boolean) || root;
        target.focus();
    }

    /** Closes without saving. A text stays as a draft, and the toast leads back to it. */
    close() {
        if (!this.isOpen()) return false;
        this.endDictation();
        const reopen = this.reopener();
        const kept = this.keepDraft();
        this.hide();
        if (kept) this.wayBack = showToast(t('draft_kept'), 'info', { label: t('draft_continue'), run: reopen });
        return true;
    }

    hide() {
        this.reading = null;
        this.endDictation();
        this.hideSpoilerPopup();
        this.root.style.display = 'none';
        const trigger = this.trigger;
        this.trigger = null;
        if (trigger?.isConnected && !trigger.disabled && trigger.offsetParent !== null) trigger.focus();
    }

    isOpen() {
        return Boolean(this.root?.isConnected && this.root.style.display !== 'none');
    }

    /** Whether a save or a deletion of this page is still on its way; `key` is the film's `RatingService.draftKey()`. */
    isWriting(key) {
        return this.writes.has(key);
    }

    getElement() {
        return this.root;
    }

    handleKeydown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            // The page's own dialog stack must not also treat this key.
            event.stopPropagation();
            // The first press ends the recording only.
            if (!Object.values(this.dictation).some(dictation => dictation.stop())) this.close();
            return;
        }
        if (event.key !== 'Tab') return;
        event.stopPropagation();
        const focusable = [...this.root.querySelectorAll(FOCUSABLE)]
            .filter(element => element.offsetParent !== null && !element.closest('[inert]'));
        if (focusable.length === 0) {
            event.preventDefault();
            this.root.focus();
            return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === this.root)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    showReviewError(message) {
        const { reviewError, review } = this.elements;
        reviewError.textContent = message;
        reviewError.hidden = false;
        review.setAttribute('aria-invalid', 'true');
    }

    clearReviewError() {
        const { reviewError, review } = this.elements;
        reviewError.textContent = '';
        reviewError.hidden = true;
        review.removeAttribute('aria-invalid');
    }

    // Spoiler action: selected text in the comment or review can be wrapped in ||…||.
    updateSpoilerPopup(field) {
        const selected = field.value.substring(field.selectionStart, field.selectionEnd).trim();
        if (!selected || document.activeElement !== field) {
            this.hideSpoilerPopup();
            return;
        }
        this.spoilerTarget = field;
        const popup = this.ensureSpoilerPopup();
        const coords = this.getSelectionCoords(field);
        popup.style.display = 'flex';
        const half = popup.offsetWidth / 2;
        const left = Math.max(half + 12, Math.min(window.innerWidth - half - 12, coords.left + coords.width / 2));
        popup.style.left = `${left}px`;
        popup.style.top = `${coords.top - 45}px`;
        popup.style.transform = 'translateX(-50%)';
    }

    ensureSpoilerPopup() {
        if (this.spoilerPopup?.isConnected) return this.spoilerPopup;
        const popup = document.createElement('div');
        popup.className = 'selection-popup';
        popup.innerHTML = `
            <button class="selection-popup-btn" type="button" title="${escapeHtml(t('spoiler_title'))}" aria-label="${escapeHtml(t('spoiler_aria'))}">
                ${EYE_ICON}
                <span>${escapeHtml(t('spoiler'))}</span>
            </button>
        `;
        popup.querySelector('button').addEventListener('mousedown', event => {
            event.preventDefault();
            event.stopPropagation();
            this.wrapSelectionWithSpoiler(this.spoilerTarget);
            this.hideSpoilerPopup();
        });
        document.body.appendChild(popup);
        this.spoilerPopup = popup;
        return popup;
    }

    hideSpoilerPopup() {
        if (this.spoilerPopup) this.spoilerPopup.style.display = 'none';
        this.spoilerTarget = null;
    }

    getSelectionCoords(field) {
        const { selectionStart, selectionEnd } = field;
        const style = window.getComputedStyle(field);
        const ghost = document.createElement('div');
        [
            'direction', 'boxSizing', 'width', 'height', 'overflowX', 'overflowY',
            'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
            'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
            'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize', 'lineHeight', 'fontFamily',
            'textAlign', 'textTransform', 'textIndent', 'textDecoration', 'letterSpacing', 'wordSpacing'
        ].forEach(property => { ghost.style[property] = style[property]; });

        const rect = field.getBoundingClientRect();
        Object.assign(ghost.style, {
            position: 'fixed',
            left: `${rect.left}px`,
            top: `${rect.top - field.scrollTop}px`,
            width: `${rect.width}px`,
            height: 'auto',
            visibility: 'hidden',
            pointerEvents: 'none',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word'
        });
        ghost.textContent = field.value.substring(0, selectionStart);
        const span = document.createElement('span');
        span.textContent = field.value.substring(selectionStart, selectionEnd);
        ghost.appendChild(span);
        document.body.appendChild(ghost);
        const spanRect = span.getBoundingClientRect();
        ghost.remove();
        return { top: spanRect.top, left: spanRect.left, width: spanRect.width, height: spanRect.height };
    }

    wrapSelectionWithSpoiler(field) {
        if (!field) return false;
        const start = field.selectionStart;
        const end = field.selectionEnd;
        const selected = field.value.substring(start, end);
        if (!selected) return false;

        const candidate = field.value.substring(0, start) + `||${selected}||` + field.value.substring(end);
        const isReview = field === this.elements.review;
        const max = isReview ? REVIEW_MAX : COMMENT_MAX;
        if (textLength(candidate) > max) {
            if (isReview) this.showReviewError(t('spoiler_too_long', { max }));
            else showToast(t('spoiler_too_long', { max }), 'warning');
            return false;
        }
        field.value = candidate;
        field.focus();
        field.setSelectionRange(start, end + 4);
        field.dispatchEvent(new Event('input'));
        return true;
    }
}

RatingDialog.instance = null;
global.RatingDialog = RatingDialog;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { RatingDialog };
}
})(globalThis);
