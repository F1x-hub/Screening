/**
 * «Ваш сеанс года готов»: a card over the page in the bottom-left corner, drawn as a frame of
 * film in the theme's reversed colours (the profile banner's), while yearReviewCue.js offers
 * the year. Navigation.refreshYearReviewCue shows and removes it on every page but the
 * profile, which has its own banner. A plain click on the card opens the story on the page
 * the person is on (`open`); its address, the profile with `?yearReview=open`, is what a
 * middle click, a modified click or «open in new tab» follows. The cross hides the card, and
 * that banner, until next year. Styles: navigation.css (.year-invite).
 */

import { HIDDEN_KEY } from '../utils/yearReviewCue.js';

const ID = 'yearReviewInvite';
// Holes per edge of the frame: more than the widest card shows, so the film can run.
const HOLES = 24;
// It comes in after the page's own first paint, not with it.
const ENTRY_DELAY_MS = 700;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

let pending = 0;

/**
 * @param {object} options
 * @param {number} options.year - the offered year
 * @param {string} options.href - the profile with `?yearReview=open`
 * @param {function(string, object=): string} options.t - `profile.year_review.*` texts
 * @param {function(Element): void} [options.open] - opens the story on this page; given the
 *   card's link, which waits meanwhile and gets the focus back. Without it the link is followed.
 */
export function showYearReviewInvite({ year, href, t, open = null }) {
    const current = document.getElementById(ID);
    if (current && Number(current.dataset.year) === year && !current.classList.contains('is-leaving')) return;
    current?.remove();
    clearTimeout(pending);
    const delay = Math.max(0, ENTRY_DELAY_MS - performance.now());
    pending = setTimeout(() => insert({ year, href, t, open }), delay);
}

function insert({ year, href, t, open }) {
    if (document.getElementById(ID)) return;
    const strip = position => `<span class="year-invite__strip year-invite__strip--${position}" aria-hidden="true"><span>${'<i></i>'.repeat(HOLES)}</span></span>`;
    const hide = t('banner_hide');
    const card = document.createElement('aside');
    card.className = 'year-invite';
    card.id = ID;
    card.dataset.year = String(year);
    card.setAttribute('aria-label', t('dialog_label', { year }));
    card.innerHTML = `
        <a class="year-invite__open" href="${escapeHtml(href)}">
            ${strip('top')}
            <span class="year-invite__body">
                <span class="year-invite__year">${escapeHtml(year)}</span>
                <span class="year-invite__title">${escapeHtml(t('banner_title'))}</span>
                <span class="year-invite__text">${escapeHtml(t('invite_text'))}</span>
                <span class="year-invite__action" data-year-pending>${globalThis.Icons?.PLAY || ''}<span>${escapeHtml(t('banner_watch'))}</span></span>
            </span>
            ${strip('bottom')}
        </a>
        <button type="button" class="year-invite__close" aria-label="${escapeHtml(hide)}" title="${escapeHtml(hide)}">${globalThis.Icons?.CLOSE || ''}</button>`;
    const link = card.querySelector('.year-invite__open');
    link.addEventListener('click', event => {
        // Anything but a plain left click is the browser's: a new tab opens the address.
        if (!open || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        open(link);
    });
    card.querySelector('.year-invite__close').addEventListener('click', async () => {
        removeYearReviewInvite();
        try {
            await chrome.storage.local.set({ [HIDDEN_KEY]: year });
            globalThis.Utils?.showToast?.(t('banner_hidden'), 'info');
        } catch (error) {
            console.warn('YearReview: invite choice not kept', error);
        }
    });
    document.body.append(card);
}

/** Takes the card away (it fades out), or cancels one that has not come in yet. */
export function removeYearReviewInvite() {
    clearTimeout(pending);
    const card = document.getElementById(ID);
    if (!card || card.classList.contains('is-leaving')) return;
    card.classList.add('is-leaving');
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
        card.remove();
        return;
    }
    card.addEventListener('transitionend', () => card.remove(), { once: true });
    setTimeout(() => card.remove(), 600);
}
