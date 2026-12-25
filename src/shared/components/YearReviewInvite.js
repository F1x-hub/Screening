/**
 * «Ваш сеанс года готов»: a card over the page in the bottom-left corner, drawn as a frame of
 * film in the theme's reversed colours (the profile banner's), while yearReviewCue.js offers
 * the year. Navigation.refreshYearReviewCue shows and removes it on every page but the
 * profile, which has its own banner. The first page of a browser session shows it whole. It folds
 * to a small frame in the page's margin when the person goes on with the page, and opens again
 * under the pointer or with the focus: the card covers what stands in that corner. A plain click
 * opens the story on the page the person is on (`open`); its address, the profile with
 * `?yearReview=open`, is what a middle click, a modified click or «open in new tab» follows. The
 * cross hides the card, and that banner, until next year. Styles: navigation.css (.year-invite).
 */

import { HIDDEN_KEY } from '../utils/yearReviewCue.js';

const ID = 'yearReviewInvite';
// chrome.storage.session: the year whose card has been shown whole.
const SHOWN_KEY = 'yearInviteShown';
// Holes per edge of the frame: more than the widest card shows, so the film can run.
const HOLES = 24;
const SMALL_HOLES = 7;
// The whole card comes in after the page's own first paint, not with it, and stays this long.
const ENTRY_DELAY_MS = 700;
const STAYS_MS = 8000;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

// The last request: a card still on its way gives up when another one comes or it is taken away.
let turn = 0;

/**
 * @param {object} options
 * @param {number} options.year - the offered year
 * @param {string} options.href - the profile with `?yearReview=open`
 * @param {function(string, object=): string} options.t - `profile.year_review.*` texts
 * @param {function(Element): void} [options.open] - opens the story on this page; given the
 *   card's link, which waits meanwhile and gets the focus back. Without it the link is followed.
 */
export async function showYearReviewInvite(options) {
    const { year } = options;
    if (Number(document.getElementById(ID)?.dataset.year) === year) return;
    removeYearReviewInvite();
    const own = turn;
    const session = globalThis.chrome?.storage?.session;
    const kept = await session?.get(SHOWN_KEY).catch(() => null);
    const isFolded = kept?.[SHOWN_KEY] === year;
    if (!isFolded) await new Promise(resolve => setTimeout(resolve, Math.max(0, ENTRY_DELAY_MS - performance.now())));
    if (own !== turn) return;
    const card = insert(options);
    card.classList.toggle('is-folded', isFolded);
    if (isFolded) return;
    foldSoon(card);
    void session?.set({ [SHOWN_KEY]: year }).catch(() => {});
}

/** The whole card gives the corner back at the first thing done on the page, or by itself. */
function foldSoon(card) {
    const watch = new AbortController();
    const fold = () => {
        clearTimeout(timer);
        watch.abort();
        card.classList.add('is-folded');
    };
    const timer = setTimeout(fold, STAYS_MS);
    for (const type of ['pointerdown', 'wheel', 'keydown']) {
        window.addEventListener(type, event => { if (!card.contains(event.target)) fold(); }, { capture: true, passive: true, signal: watch.signal });
    }
}

function insert({ year, href, t, open }) {
    const strip = (position, holes = HOLES) => `<span class="year-invite__strip year-invite__strip--${position}" aria-hidden="true"><span>${'<i></i>'.repeat(holes)}</span></span>`;
    const hide = t('banner_hide');
    const card = document.createElement('aside');
    card.className = 'year-invite';
    card.id = ID;
    card.dataset.year = String(year);
    card.setAttribute('aria-label', t('dialog_label', { year }));
    card.innerHTML = `
        <span class="year-invite__small" aria-hidden="true">${strip('top', SMALL_HOLES)}<span>${escapeHtml(year)}</span>${strip('bottom', SMALL_HOLES)}</span>
        <div class="year-invite__card">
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
            <button type="button" class="year-invite__close" aria-label="${escapeHtml(hide)}" title="${escapeHtml(hide)}">${globalThis.Icons?.CLOSE || ''}</button>
        </div>`;
    const link = card.querySelector('.year-invite__open');
    link.addEventListener('click', event => {
        // Anything but a plain left click is the browser's: a new tab opens the address.
        if (!open || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        open(link);
    });
    card.querySelector('.year-invite__close').addEventListener('click', () => {
        // Navigation follows the stored choice: hidden, the card goes; taken back, it returns.
        const keep = async isHidden => {
            try {
                await (isHidden ? chrome.storage.local.set({ [HIDDEN_KEY]: year }) : chrome.storage.local.remove(HIDDEN_KEY));
            } catch (error) {
                console.warn('YearReview: invite choice not kept', error);
            }
        };
        removeYearReviewInvite();
        void keep(true);
        globalThis.Utils?.showToast?.(t('banner_hidden'), 'info', 3000, {
            actionLabel: globalThis.i18n?.get('confirm_dialog.undo') || 'Отменить',
            onAction: () => keep(false)
        });
    });
    document.body.append(card);
    return card;
}

/** Takes the card away (it fades out), or cancels one that has not come in yet. */
export function removeYearReviewInvite() {
    turn += 1;
    const card = document.getElementById(ID);
    if (!card) return;
    card.removeAttribute('id');
    Utils.removeAfterExit(card);
}
