// The shared rating dialog (src/shared/components/RatingDialog.js), used by Movie
// Details, Ratings and the popup: it never waits for the network, never loses a typed text, and
// puts the page back when a write fails.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body><button id="opener">Rate</button></body></html>', {
    url: 'https://extension.test/', pretendToBeVisual: true, runScripts: 'outside-only'
});
const { window } = dom;
const { document, localStorage } = window;
// jsdom has no layout: treat every connected element as rendered.
Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', { get() { return this.isConnected ? document.body : null; } });
// One lock per name, granted in the order of the requests, as in the browser.
const locks = new Map();
window.navigator.locks = {
    request(name, run) {
        const turn = (locks.get(name) || Promise.resolve()).then(() => run());
        locks.set(name, turn.catch(() => {}));
        return turn;
    }
};

const toasts = [];
window.i18n = { get: key => key };
window.Utils = {
    formatGenres: require('../src/shared/utils/Utils.js').formatGenres,
    normalizeRatingComment: value => String(value || '').trim(),
    normalizeRatingReview: value => String(value || '').replace(/\r\n?/g, '\n').trim(),
    showToast: (message, type, duration, { actionLabel, onAction } = {}) => {
        const toast = { message, type, actionLabel, onAction, dismissed: false };
        toasts.push(toast);
        return { dismiss: () => { toast.dismissed = true; } };
    }
};
window.console = { ...console, error() {}, warn() {} };
// The pause before the dialog reads again lasts until `later()`.
const pauses = [];
const timer = window.setTimeout.bind(window);
window.setTimeout = (run, ms) => (ms === 2000 ? pauses.push(run) : timer(run, ms));
window.eval(fs.readFileSync('src/shared/components/RatingDialog.js', 'utf8'));
const { RatingDialog } = window;

const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const later = () => {
    pauses.splice(0).forEach(run => run());
    return flush();
};
// Objects built inside the jsdom window have that realm's prototypes.
const plain = value => JSON.parse(JSON.stringify(value));
const $ = selector => document.querySelector(selector);
const star = rating => $(`.star-rating-btn[data-rating="${rating}"]`);
const shown = () => $('#ratingModal').style.display !== 'none';
const pressed = () => [...document.querySelectorAll('.star-rating-btn')]
    .filter(button => button.getAttribute('aria-pressed') === 'true')
    .map(button => Number(button.dataset.rating));
const keydown = (target, key, options = {}) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
const type = (selector, text) => {
    $(selector).value = text;
    $(selector).dispatchEvent(new window.Event('input'));
};
const draftKey = 'draft_u1_101';
const draft = () => JSON.parse(localStorage.getItem(draftKey));
const movie = { kinopoiskId: 101, name: 'Film', year: 2020, genres: ['Драма'], posterUrl: 'https://image.test/p.jpg' };
const user = { uid: 'u1' };

const service = {
    draftKey: (uid, movieId) => `draft_${uid}_${movieId}`,
    getRating: async () => null,
    saveRequest: async () => ({ id: 'u1_101' })
};

(async () => {
    const dialog = RatingDialog.shared();
    assert.equal(RatingDialog.shared(), dialog, 'one dialog per page');
    const open = (options = {}) => dialog.open({ movie, user, service, known: null, show: () => () => {}, ...options });

    // A press opens the dialog before its read answers, and nothing in it waits for that read.
    {
        let read = deferred();
        const loaded = [];
        const reading = { service: { ...service, getRating: () => read.promise }, onLoaded: rating => loaded.push(rating) };
        $('#opener').focus();
        open({ ...reading, known: { id: 'known', rating: 7, comment: 'Known comment', review: '' } });
        assert.equal(shown(), true, 'the dialog shows before the read answers');
        assert.equal($('#ratingModal').getAttribute('role'), 'dialog');
        assert.equal($('#ratingModal').getAttribute('aria-modal'), 'true');
        assert.equal(document.activeElement, $('#ratingModalClose'), 'focus moves into the dialog');
        assert.equal(document.querySelectorAll('.star-rating-btn').length, 10);
        assert.deepEqual(pressed(), [7], 'with the rating the page already knows');
        assert.equal($('#ratingComment').value, 'Known comment');
        assert.equal($('#ratingComment').readOnly, false, 'a text the page knows can be edited at once');
        assert.equal($('#ratingMovieTitle').textContent, 'Film');
        assert.equal($('#ratingMovieMeta').textContent, '2020 · Драма');

        await flush();
        const failed = read;
        read = deferred();
        failed.reject(new Error('unavailable'));
        await flush();
        assert.deepEqual(pressed(), [7], 'a failed read keeps the known rating');
        assert.equal($('#ratingComment').value, 'Known comment');
        assert.deepEqual(loaded, [], 'and is not an answer');
        await later();
        read.resolve(null);
        await flush();
        assert.deepEqual(pressed(), [], 'the next read answers: the rating was deleted in another tab');
        assert.equal($('#ratingComment').value, '');
        assert.deepEqual(plain(loaded), [null]);

        // The stars under the pointer are a preview; a click fills them, one after another, and they stay full.
        const pops = [];
        window.PressService = { pop: (icon, { delay }) => pops.push([Number(icon.closest('button').dataset.rating), delay]) };
        const mouse = (kind, rating, detail = 0) => star(rating).dispatchEvent(new window.MouseEvent(kind, { bubbles: kind !== 'pointerleave', detail }));
        const lit = name => document.querySelectorAll(`.star-rating-btn.${name}`).length;
        mouse('pointerover', 4);
        assert.deepEqual([lit('hover'), lit('active')], [4, 0]);
        mouse('click', 4, 1);
        assert.deepEqual([lit('hover'), lit('active')], [0, 4]);
        assert.deepEqual(pops.splice(0), [[1, 0], [2, 32], [3, 64], [4, 96]]);
        mouse('pointerover', 6);
        $('#ratingStars').dispatchEvent(new window.MouseEvent('pointerleave'));
        assert.deepEqual([lit('hover'), lit('active')], [0, 4], 'nothing of the preview is left');
        mouse('click', 6, 1);
        mouse('click', 3, 1);
        mouse('click', 5);
        assert.deepEqual(pops, [[5, 0], [6, 32], [3, 0]], 'only the added ones, and none for the keyboard');
        dialog.touched.rating = false;
        delete window.PressService;

        keydown($('#ratingStars'), 'Escape');
        assert.equal(shown(), false, 'Escape closes the dialog');
        assert.equal(document.activeElement, $('#opener'), 'and returns focus to the opener');

        read = deferred();
        loaded.length = 0;
        open(reading);
        dialog.close();
        read.resolve({ id: 'late', rating: 3, comment: 'Late reply' });
        await flush();
        assert.equal(shown(), false, 'a late reply does not reopen a closed dialog');
        assert.deepEqual(loaded, [], 'and is not reported to the page');

        read = deferred();
        const stale = read;
        open(reading);
        read = deferred();
        open({ ...reading, known: undefined });
        stale.resolve({ id: 'stale', rating: 2, comment: 'Stale reply' });
        await flush();
        assert.deepEqual(pressed(), [], 'a stale reply does not reach the newer opening');
        assert.equal($('#ratingComment').readOnly, true, 'a text the page does not know waits for the read');
        assert.equal($('#ratingReview').getAttribute('aria-busy'), 'true');
        assert.equal($('#ratingReview').placeholder, 'rating_dialog.text_loading');

        star(9).click();
        read.resolve({ id: 'fresh', rating: 6, comment: 'Fresh reply', review: 'Long text' });
        await flush();
        assert.deepEqual(pressed(), [9], 'the read leaves alone what the user has already chosen');
        assert.equal($('#ratingComment').value, 'Fresh reply', 'and fills the rest');
        assert.equal($('#ratingReview').value, 'Long text');
        assert.equal($('#ratingReview').readOnly, false);
        assert.equal($('#ratingReview').getAttribute('aria-busy'), 'false');
        assert.equal($('#ratingReview').placeholder, 'rating_dialog.review_placeholder');
        assert.equal($('#reviewContainer').inert, false, 'stored texts open the text section');
        assert.equal($('#writeReviewBtn').hidden, true, 'in place of the button that opens it');
        dialog.close();
        assert.equal(draft(), null, 'a score alone makes no draft');
    }

    // Stars: hover previews, a click chooses, the keyboard moves between them.
    {
        open({ theme: 'dune', iconMarkup: '<span class="franchise-rating-icon dune-rating-icon"></span>' });
        assert.equal(star(1).className, 'star-rating-btn dune-rating-btn', 'franchise films get their own icons');
        assert.ok(star(1).querySelector('.dune-rating-icon'));
        assert.equal($('#ratingStatus').textContent, 'rating_dialog.status_prompt');
        star(4).dispatchEvent(new window.Event('pointerover', { bubbles: true }));
        assert.equal($('#ratingStatus').dataset.state, 'preview');
        assert.equal(star(4).classList.contains('hover'), true);
        star(8).click();
        assert.deepEqual(pressed(), [8]);
        assert.equal($('#ratingStatus').dataset.state, 'selected');
        star(8).focus();
        keydown(star(8), 'ArrowRight');
        assert.equal(document.activeElement, star(9));
        keydown(star(9), 'Home');
        assert.equal(document.activeElement, star(1));

        // Tab stays inside the dialog.
        $('#saveRatingBtn').focus();
        keydown($('#saveRatingBtn'), 'Tab');
        assert.equal(document.activeElement, $('#ratingModalClose'), 'Tab from the last control wraps to the first');
        keydown($('#ratingModalClose'), 'Tab', { shiftKey: true });
        assert.equal(document.activeElement, $('#saveRatingBtn'), 'Shift+Tab from the first wraps to the last');

        // The counters follow the text.
        $('#writeReviewBtn').click();
        assert.equal(document.activeElement, $('#ratingComment'), 'opening the text section focuses the comment');
        type('#ratingComment', 'Хорошо');
        assert.equal($('#charCount').textContent, '6');
        type('#ratingReview', 'x'.repeat(12));
        assert.equal($('#reviewCharCount').textContent, '12');
        dialog.close();
        localStorage.clear();
    }

    // A save without a rating says so; one over the review limit points at the field.
    {
        toasts.length = 0;
        let saves = 0;
        open({ service: { ...service, saveRequest: async () => { saves++; } } });
        $('#saveRatingBtn').click();
        await flush();
        assert.deepEqual(toasts.map(({ message, type: kind }) => [message, kind]), [['rating_dialog.choose_rating', 'warning']]);
        assert.equal(shown(), true);
        star(5).click();
        $('#ratingReview').removeAttribute('maxlength');
        $('#ratingReview').value = 'x'.repeat(5001);
        $('#saveRatingBtn').click();
        await flush();
        assert.equal(saves, 0);
        assert.equal($('#ratingReviewError').hidden, false);
        assert.equal($('#ratingReview').getAttribute('aria-invalid'), 'true');
        type('#ratingReview', '');
        assert.equal($('#ratingReviewError').hidden, true, 'typing clears the error');
        $('#ratingReview').setAttribute('maxlength', '5000');
        dialog.close();
    }

    // «Сохранить» closes the dialog at once; the page shows the rating while it is written.
    {
        toasts.length = 0;
        const events = [];
        const write = deferred();
        const saving = { ...service, saveRequest: (...args) => { events.push(['write', args[1], args[3].rating]); return write.promise; } };
        open({
            service: saving,
            show: request => { events.push(['show', request.rating]); return () => events.push(['undo']); },
            onSaved: saved => events.push(['saved', saved.id])
        });
        star(8).click();
        type('#ratingReview', 'Отличный фильм');
        $('#saveRatingBtn').click();
        assert.equal(shown(), false, 'the dialog does not wait for the write');
        assert.deepEqual(events, [['show', 8]], 'the page shows the rating in the same moment');
        $('#saveRatingBtn').click();
        await flush();
        assert.deepEqual(events, [['show', 8], ['write', 101, 8]], 'a double click writes once');
        assert.deepEqual(toasts, [], 'nothing is announced before the server has answered');
        assert.equal(dialog.isWriting(draftKey), true);
        assert.equal(draft().review, 'Отличный фильм', 'the text is kept until the write has ended');
        assert.equal(draft().request.rating, 8, 'with the request, for the page that opens if this one is closed');

        write.resolve({ id: 'u1_101' });
        await flush();
        assert.deepEqual(events.at(-1), ['saved', 'u1_101']);
        assert.deepEqual(toasts.map(toast => toast.message), ['rating_dialog.saved']);
        assert.equal(draft(), null);
        assert.equal(dialog.isWriting(draftKey), false);

        // The toast of «Оценка → Просмотрено» has its own words and an undo: it is not replaced.
        toasts.length = 0;
        open({ service: { ...service, saveRequest: async () => ({ id: 'u1_101', bookmarkChange: {} }) } });
        star(8).click();
        $('#saveRatingBtn').click();
        await flush();
        assert.deepEqual(toasts, []);

        // Nothing changed: nothing is written, and the dialog just closes.
        events.length = 0;
        open({ service: saving, known: { id: 'u1_101', rating: 8, comment: '', review: '' }, show: () => events.push(['show']) });
        $('#saveRatingBtn').click();
        await flush();
        assert.equal(shown(), false);
        assert.deepEqual(events, []);
    }

    // A failed write puts the page back and gives the choice back through one button.
    {
        toasts.length = 0;
        const events = [];
        const failing = {
            service: { ...service, saveRequest: async () => { throw new Error('Failed to save rating: offline'); } },
            show: () => { events.push('show'); return () => events.push('undo'); }
        };
        $('#opener').focus();
        open(failing);
        star(6).click();
        type('#ratingComment', 'Моё мнение');
        $('#saveRatingBtn').click();
        await flush();
        assert.deepEqual(events, ['show', 'undo']);
        assert.equal(toasts.length, 1);
        assert.deepEqual([toasts[0].message, toasts[0].type, toasts[0].actionLabel], ['rating_dialog.save_error', 'error', 'rating_dialog.reopen'],
            'the failure is announced without technical text');
        assert.equal(draft().request, undefined, 'no other page repeats a write that was refused here');

        toasts[0].onAction();
        assert.equal(shown(), true);
        assert.equal(toasts[0].dismissed, true, 'the way back is gone once it is taken');
        assert.deepEqual(pressed(), [6], 'the choice is there again');
        assert.equal($('#ratingComment').value, 'Моё мнение');
        assert.equal($('#ratingDraft').hidden, false, 'and it is said to be a draft');
        dialog.hide();
        assert.equal(document.activeElement, $('#opener'), 'focus still returns to the control that opened the film');
        localStorage.clear();
    }

    // Two saves in a row are written in order; the first one's failure does not undo the second.
    {
        toasts.length = 0;
        const page = { rating: 5 };
        const writes = [];
        const slow = {
            service: { ...service, saveRequest: (_user, _id, _movie, request) => { const write = deferred(); writes.push({ rating: request.rating, ...write }); return write.promise; } },
            show: request => { const before = page.rating; page.rating = request.rating; return () => { page.rating = before; }; }
        };
        open(slow);
        star(6).click();
        $('#saveRatingBtn').click();
        await flush();
        open({ ...slow, known: { id: null, rating: 6, comment: '', review: '' } });
        assert.equal($('#ratingDraft').hidden, true, 'a rating on its way is not a draft');
        star(9).click();
        $('#saveRatingBtn').click();
        await flush();
        assert.deepEqual(writes.map(write => write.rating), [6], 'the second write waits for the first');
        assert.equal(page.rating, 9);
        writes[0].reject(new Error('offline'));
        await flush();
        assert.equal(page.rating, 9, 'the newer choice stays on the page');
        assert.equal(draft().request.rating, 9, 'and keeps its draft');
        assert.deepEqual(writes.map(write => write.rating), [6, 9]);
        writes[1].resolve({ id: 'u1_101' });
        await flush();
        assert.equal(page.rating, 9);
        assert.equal(draft(), null);
    }

    // A deletion leaves the page at once; it goes after the save of the same film, and the page shows what came last.
    {
        toasts.length = 0;
        const page = { rating: 5 };
        const save = deferred();
        const deletion = deferred();
        const asked = [];
        let answer = false;
        window.ConfirmDialog = { confirm: async () => answer };
        const removing = {
            ...service, saveRequest: () => { asked.push('save'); return save.promise; },
            deleteRating: (...args) => { asked.push(args.join()); return deletion.promise; }
        };
        const change = rating => { const before = page.rating; page.rating = rating; return () => { page.rating = before; }; };
        const remove = (hide = () => change(null)) => dialog.remove({ user, service: removing, movieId: 101, ratingId: 'u1_101', hide });

        assert.equal(await remove(), false);
        answer = true;
        assert.equal(await remove(() => null), false, 'the page does not show it any more');
        assert.deepEqual([page.rating, asked, toasts], [5, [], []]);

        const saved = [];
        const saving = dialog.store({ movie, user, service: removing, show: () => change(7), onSaved: rating => saved.push(rating) },
            { rating: 7, ratingChanged: true });
        const isDeleted = remove();
        await flush();
        assert.equal(page.rating, null, 'the rating is gone before the server has answered');
        assert.deepEqual(asked, ['save'], 'the save goes first');
        assert.equal(dialog.isWriting(draftKey), true);
        save.resolve({ id: 'u1_101', rating: 7 });
        await saving;
        await flush();
        assert.deepEqual([page.rating, saved], [null, []], 'the end of the save does not bring it back');
        assert.deepEqual(asked, ['save', 'u1,u1_101']);
        assert.deepEqual(toasts, [], 'nothing is announced before the server has answered');
        deletion.resolve(true);
        assert.equal(await isDeleted, true);
        assert.deepEqual(toasts.map(toast => toast.message), ['rating_dialog.deleted']);
        assert.equal(dialog.isWriting(draftKey), false);

        page.rating = 6;
        removing.deleteRating = async () => { throw new Error('permission-denied'); };
        assert.equal(await remove(), false);
        assert.equal(page.rating, 6, 'a refused deletion brings the rating back');
        assert.deepEqual([toasts.at(-1).message, toasts.at(-1).type], ['rating_dialog.delete_error', 'error']);
    }

    // A read never overtakes the write of the same film.
    {
        const write = deferred();
        let reads = 0;
        const both = { service: { ...service, saveRequest: () => write.promise, getRating: async () => { reads++; return { id: 'u1_101', rating: 8, comment: '' }; } } };
        open(both);
        await flush();
        assert.equal(reads, 1);
        star(9).click();
        $('#saveRatingBtn').click();
        open({ ...both, known: { id: null, rating: 9, comment: '', review: '' } });
        await flush();
        assert.equal(reads, 1, 'the read waits');
        write.resolve({ id: 'u1_101' });
        await flush();
        assert.equal(reads, 2);
        dialog.close();
    }

    // Typed and closed: the text stays a draft, on the way out and in the next opening.
    for (const [way, leave] of [
        ['Escape', () => keydown($('#ratingReview'), 'Escape')],
        ['the backdrop', () => $('#ratingModal').dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }))],
        ['the cross', () => $('#ratingModalClose').click()],
        ['Cancel', () => $('#cancelRatingBtn').click()]
    ]) {
        toasts.length = 0;
        open({ known: { id: 'u1_101', rating: 7, comment: 'Старое', review: '' } });
        type('#ratingReview', 'Мысль, которую я писал десять минут');
        leave();
        assert.equal(shown(), false);
        assert.deepEqual([toasts[0]?.message, toasts[0]?.actionLabel], ['rating_dialog.draft_kept', 'rating_dialog.draft_continue'], `${way} keeps the text`);
        toasts[0].onAction();
        assert.equal($('#ratingReview').value, 'Мысль, которую я писал десять минут');
        assert.deepEqual(pressed(), [7]);
        assert.equal($('#ratingComment').value, 'Старое', 'what was not edited still comes from the stored rating');
        assert.equal($('#ratingDraft').hidden, false);

        // «Удалить черновик» goes back to the stored rating and can be undone.
        toasts.length = 0;
        $('#deleteRatingDraft').click();
        assert.equal($('#ratingReview').value, '');
        assert.equal($('#ratingDraft').hidden, true);
        assert.equal(draft(), null);
        assert.deepEqual([toasts[0].message, toasts[0].actionLabel], ['rating_dialog.draft_deleted', 'confirm_dialog.undo']);
        toasts[0].onAction();
        assert.equal($('#ratingReview').value, 'Мысль, которую я писал десять минут');
        assert.equal($('#ratingDraft').hidden, false);
        $('#deleteRatingDraft').click();
        dialog.close();
        assert.equal(draft(), null);
    }

    // A draft that turns out to be stored already is not a draft.
    {
        localStorage.setItem(draftKey, JSON.stringify({ rating: null, comment: null, review: 'Дошло' }));
        open({ known: undefined, service: { ...service, getRating: async () => ({ id: 'u1_101', rating: 7, comment: '', review: 'Дошло' }) } });
        assert.equal($('#ratingDraft').hidden, false);
        await flush();
        assert.equal($('#ratingDraft').hidden, true);
        assert.equal(draft(), null);
        dialog.close();
    }

    // Drafts belong to an account.
    {
        localStorage.setItem(draftKey, JSON.stringify({ rating: null, comment: 'Чужое', review: null }));
        open({ user: { uid: 'u2' } });
        assert.equal($('#ratingComment').value, '');
        assert.equal($('#ratingDraft').hidden, true);
        dialog.close();
        localStorage.clear();
    }

    // Series on Ratings link to the episode scores on Movie Details.
    {
        open({ episodeLink: 'chrome-extension://id/src/pages/movie-details/movie-details.html?movieId=101' });
        assert.equal($('#episodeRatingLink').hidden, false);
        assert.match($('#episodeRatingLink').href, /movie-details\.html\?movieId=101$/);
        dialog.close();
        open();
        assert.equal($('#episodeRatingLink').hidden, true);
        assert.equal($('#episodeRatingLink').hasAttribute('href'), false);
        dialog.close();
    }

    // The request says what changed (tests/ratingReviewService.test.cjs covers the write).
    {
        const requestFor = async (known, edit) => {
            let request = null;
            open({ known, service: { ...service, saveRequest: async (...args) => { request = args[3]; return { id: 'u1_101' }; } } });
            edit();
            $('#saveRatingBtn').click();
            await flush();
            return plain(request);
        };
        const existing = { id: 'u1_101', rating: 7, comment: 'Old', review: 'Stored review' };

        assert.deepEqual(await requestFor(existing, () => type('#ratingComment', 'New')), {
            rating: 7, comment: 'New', review: 'Stored review', existingId: 'u1_101',
            ratingChanged: false, commentChanged: true, reviewChanged: false
        });
        assert.deepEqual(await requestFor(existing, () => star(9).click()), {
            rating: 9, comment: 'Old', review: 'Stored review', existingId: 'u1_101',
            ratingChanged: true, commentChanged: false, reviewChanged: false
        });
        assert.equal((await requestFor(existing, () => type('#ratingReview', ''))).reviewChanged, true, 'clearing the review is a change');
        assert.deepEqual(await requestFor(null, () => star(6).click()), {
            rating: 6, comment: '', review: '', existingId: null,
            ratingChanged: true, commentChanged: false, reviewChanged: false
        });
    }

    console.log('Rating dialog tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
