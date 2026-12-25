/**
 * «Сообщить об ошибке»: a message to the owner with the address of the page and, if there is one, a picture of
 * the screen. It opens from the account menu, from Settings (a guest has no account menu) and from a review,
 * always through Navigation.openReport(). What is written stays while the page lives: a closed window and a
 * message that did not arrive lose nothing.
 */
import { i18n } from '../i18n/I18n.js';

// The limits of rules/firestore.rules and rules/storage.rules.
const MAX_TEXT = 5000;
const MAX_PICTURE = 5 * 1024 * 1024;
const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
// Firestore waits for a lost connection without an end.
const MAX_WAIT_MS = 30000;

const t = key => i18n.get(`report.${key}`);

/** What is written about the page (the empty key) and about each review. */
const drafts = new Map();

/** The picture as the server takes it: one too large (a 4K screen in PNG) or of another type is saved anew. */
async function prepared(file) {
    const picture = await createImageBitmap(file);
    if (PICTURE_TYPES.includes(file.type) && file.size <= MAX_PICTURE) return file;
    const scale = Math.min(1, 2560 / Math.max(picture.width, picture.height));
    const canvas = new OffscreenCanvas(picture.width * scale, picture.height * scale);
    canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
    return new File([await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 })], 'screen.webp', { type: 'image/webp' });
}

/**
 * @param {{ targetType: 'rating-review', targetRatingId: string, targetMovieId: number, targetAuthorId: string }} [review]
 *   the review the message is about
 */
export function openReport(review = null) {
    // A second press while this file was loading.
    if (document.querySelector('.report-dialog[open]')) return;
    const key = review?.targetRatingId ?? '';
    const draft = drafts.get(key) ?? { text: '', picture: null };
    drafts.set(key, draft);

    const dialog = document.createElement('dialog');
    dialog.className = 'modal report-dialog';
    dialog.setAttribute('closedby', 'any');
    dialog.setAttribute('aria-labelledby', 'reportTitle');
    dialog.innerHTML = `
        <form method="dialog">
            <header class="modal-header">
                <h2 class="modal-title" id="reportTitle">${review ? i18n.get('movie_details.report_review') : t('title')}</h2>
                <button type="button" class="modal-close" data-close aria-label="${t('close')}">${window.Icons.CLOSE}</button>
            </header>
            <div class="modal-body modal-body--form">
                <p class="report-dialog__lead">${t(review ? 'review_lead' : 'lead')}</p>
                <div class="form-group">
                    <label class="form-label" for="reportText">${t('text')}</label>
                    <textarea class="form-input" id="reportText" maxlength="${MAX_TEXT}" autofocus></textarea>
                    <p class="form-hint" hidden></p>
                </div>
                <div class="report-dialog__picture">
                    <img alt="${t('picture')}" hidden>
                    <button type="button" class="btn btn-sm" data-pick>${window.Icons.PAPERCLIP}<span></span></button>
                    <button type="button" class="btn btn-sm" data-remove hidden>${t('remove')}</button>
                    <p class="form-hint">${t('picture_hint')}</p>
                    <input type="file" accept="image/*" hidden>
                </div>
                <p class="form-error" role="alert" hidden></p>
            </div>
            <footer class="modal-footer">
                <button type="button" class="btn" data-close>${i18n.get('confirm_dialog.cancel')}</button>
                <button type="submit" class="btn btn-primary">${t('send')}</button>
            </footer>
        </form>`;

    const [text, counter, image, pick, remove, input, error, send] = ['textarea', '.form-hint', 'img', '[data-pick]',
        '[data-remove]', 'input', '.form-error', '[type="submit"]'].map(selector => dialog.querySelector(selector));

    const say = problem => {
        error.textContent = problem ? t(problem) : '';
        error.hidden = !problem;
    };
    const showText = () => {
        counter.textContent = `${draft.text.length} / ${MAX_TEXT}`;
        counter.hidden = draft.text.length < MAX_TEXT - 500;
        send.disabled = !draft.text.trim() && !draft.picture;
    };
    const showPicture = () => {
        URL.revokeObjectURL(image.src);
        if (draft.picture) image.src = URL.createObjectURL(draft.picture);
        image.hidden = remove.hidden = !draft.picture;
        pick.lastElementChild.textContent = t(draft.picture ? 'replace' : 'attach');
        showText();
    };

    let latest = null;
    const take = async file => {
        latest = file;
        const picture = await prepared(file).catch(() => null);
        if (latest !== file) return;
        say(picture ? null : 'picture_error');
        if (picture) draft.picture = picture;
        showPicture();
    };

    text.addEventListener('input', () => {
        draft.text = text.value;
        showText();
    });
    pick.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
        if (input.files[0]) take(input.files[0]);
        input.value = '';
    });
    remove.addEventListener('click', () => {
        latest = draft.picture = null;
        showPicture();
        pick.focus();
    });
    dialog.addEventListener('paste', event => {
        const { files, types } = event.clipboardData;
        // Text copied from an office program brings a picture of itself along.
        if (!files.length || types.includes('text/plain')) return;
        event.preventDefault();
        take(files[0]);
    });
    dialog.addEventListener('dragover', event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dialog.classList.add('is-drop-target');
    });
    dialog.addEventListener('dragleave', event => {
        if (!dialog.contains(event.relatedTarget)) dialog.classList.remove('is-drop-target');
    });
    dialog.addEventListener('drop', event => {
        dialog.classList.remove('is-drop-target');
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        take(event.dataTransfer.files[0]);
    });

    dialog.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => dialog.close()));
    dialog.addEventListener('close', () => {
        URL.revokeObjectURL(image.src);
        Utils.removeAfterExit(dialog);
    });
    dialog.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        Utils.whilePending(send, async () => {
            say(null);
            text.readOnly = true;
            try {
                await Promise.race([
                    window.firebaseManager.addReport(draft.text.trim(), draft.picture, location.href.slice(0, 2048), review),
                    new Promise((_, reject) => { setTimeout(reject, MAX_WAIT_MS); })
                ]);
            } catch {
                text.readOnly = false;
                if (dialog.open) say('failed');
                else Utils.showToast(t('failed'), 'error', 5000, { actionLabel: t('open_again'), onAction: () => openReport(review) });
                return;
            }
            drafts.delete(key);
            dialog.close();
            Utils.showToast(t('sent'), 'success');
        });
    });

    text.value = draft.text;
    if (!review) text.placeholder = t('placeholder');
    document.body.append(dialog);
    showPicture();
    dialog.showModal();
}
