/**
 * Entry points of the year in review on the user's own profile: the banner on «Обзор»
 * (24 December – 31 January, closable until next year), a link in «Статистика» (the same
 * window: the past year's story is not offered the rest of the year, it shows only as the
 * comparisons inside the next one) and `?yearReview=open|card` (honoured in the window only),
 * the address the card and the account menu item keep for a new tab. Building the review is recorded for that card
 * (yearReviewCue.js).
 * Opening goes through the page's launcher (YearReviewLauncher.js), the same one the card and
 * the account menu item use on every page: this view hands over the ratings, movie documents
 * and titles the profile already loaded, so the story reads only its extra parts
 * (YearReviewExtras.js).
 */

import { buildYearReview } from './YearReview.js';
import { yearReviewLauncher } from './YearReviewLauncher.js';
import { reviewNow, windowYear } from '../../shared/utils/yearReviewWindow.js';
import { HIDDEN_KEY, recordAvailability } from '../../shared/utils/yearReviewCue.js';

export class YearReviewView {
    constructor({ i18n, escape, safeImageUrl, movieUrl, insights }) {
        this.i18n = i18n;
        this.escape = escape;
        this.safeImageUrl = safeImageUrl;
        this.insights = insights;
        // Made here before any click, so the story gets the page's own helpers.
        this.launcher = yearReviewLauncher({ escape, safeImageUrl, movieUrl });
        this.loadId = 0;
        this.elements = {
            banner: document.getElementById('yearReviewBanner'),
            link: document.getElementById('yearReviewLink')
        };
    }

    t(key, params = {}) {
        return this.launcher.t(key, params);
    }

    tn(key, n, params = {}) {
        return this.launcher.tn(key, n, params);
    }

    hide() {
        const { banner, link } = this.elements;
        if (banner) { banner.hidden = true; banner.replaceChildren(); }
        if (link) { link.hidden = true; link.replaceChildren(); }
    }

    /**
     * Shows the entry points for a loaded profile.
     * @param {object} context - {isOwn, uid, profile, db, profileService, userService}
     */
    async load(context) {
        const loadId = ++this.loadId;
        this.hide();
        this.review = null;
        this.context = context;
        const own = Boolean(context?.isOwn && context.uid);
        const loaded = own ? this.insights.ready.promise.then(data => (data?.targetUid === context.uid ? data : null)) : null;
        // The page's services always; what it loads only on one's own profile.
        this.launcher.handOver({
            services: { db: context?.db, profileService: context?.profileService, userService: context?.userService },
            uid: own ? context.uid : null,
            data: loaded,
            profile: context?.profile,
            onAchievements: context?.onAchievements
        });
        if (!own) return;
        const data = await loaded;
        if (loadId !== this.loadId || !data) return;
        const now = reviewNow();
        // Only the year of the window is offered; the rest of the year the past one is not.
        const year = windowYear(now);
        this.data = data;
        const request = this.takeRequest();
        if (year === null) return;
        this.review = buildYearReview({ year, ratings: data.ratings, movies: data.movies });
        void recordAvailability(context.uid, year, Boolean(this.review));
        if (!this.review) return;
        this.renderLink();
        if (!(await this.isBannerHidden(year)) && loadId === this.loadId) this.renderBanner();
        if (request && loadId === this.loadId) this.open({ atCard: request === 'card' });
    }

    /** `?yearReview=open|card`, taken off the address so a reload does not open it again. */
    takeRequest() {
        const request = new URLSearchParams(window.location.search).get('yearReview');
        if (!request) return null;
        const url = new URL(window.location.href);
        url.searchParams.delete('yearReview');
        history.replaceState(history.state, '', url);
        return request;
    }

    async isBannerHidden(year) {
        try {
            const stored = await chrome.storage.local.get([HIDDEN_KEY]);
            return Number(stored[HIDDEN_KEY] ?? 0) === year;
        } catch {
            return false;
        }
    }

    summary() {
        const review = this.review;
        const parts = [];
        if (review.watch.films) parts.push(this.tn('banner_hours', review.hours));
        parts.push(this.tn('banner_ratings', review.count));
        const text = parts.join(', ');
        return review.guess ? this.t('banner_summary_room', { parts: text }) : this.t('banner_summary', { parts: text });
    }

    poster(movieId) {
        const { posterUrl } = this.insights.data?.titles?.get(movieId) || {};
        return posterUrl ? `<img class="year-banner__poster" src="${this.escape(posterUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
    }

    renderBanner() {
        const { banner } = this.elements;
        if (!banner) return;
        const year = this.review.year;
        banner.setAttribute('aria-label', this.t('dialog_label', { year }));
        banner.innerHTML = `
            <button class="icon-btn year-banner__close" type="button" data-year-hide aria-label="${this.escape(this.t('banner_hide'))}" title="${this.escape(this.t('banner_hide'))}">${globalThis.Icons?.CLOSE || ''}</button>
            <div class="year-banner__copy">
                <div class="year-banner__year">${year}</div>
                <h2>${this.escape(this.t('banner_title'))}</h2>
                <p class="year-banner__text">${this.escape(this.summary())}</p>
                <div class="year-banner__actions">
                    <button class="btn btn-primary" type="button" data-year-open>${globalThis.Icons?.PLAY || ''}${this.escape(this.t('banner_watch'))}</button>
                    <button class="btn" type="button" data-year-card>${this.escape(this.t('banner_card'))}</button>
                </div>
            </div>
            <div class="year-banner__fan" aria-hidden="true">${this.review.top.slice(0, 3).map(movieId => this.poster(movieId)).join('')}</div>`;
        banner.hidden = false;
        if (!banner.dataset.bound) {
            banner.dataset.bound = 'true';
            banner.addEventListener('click', event => {
                if (event.target.closest('[data-year-hide]')) this.hideBanner();
                else if (event.target.closest('[data-year-open]')) this.open({ opener: event.target.closest('button') });
                else if (event.target.closest('[data-year-card]')) this.open({ atCard: true, opener: event.target.closest('button') });
            });
        }
    }

    async hideBanner() {
        const { banner } = this.elements;
        if (banner) banner.hidden = true;
        try {
            await chrome.storage.local.set({ [HIDDEN_KEY]: this.review?.year });
        } catch (error) {
            console.warn('YearReview: banner choice not kept', error);
        }
        globalThis.Utils?.showToast?.(this.t('banner_hidden'), 'info');
    }

    renderLink() {
        const { link } = this.elements;
        if (!link) return;
        link.innerHTML = `
            <span class="icon-well">${globalThis.Icons?.MOVIE_CLAPPER || ''}</span>
            <div class="banner__body">
                <p class="banner__title">${this.escape(this.t('link_title', { year: this.review.year }))}</p>
                <p class="banner__text">${this.escape(this.summary())}</p>
            </div>
            <button class="btn btn-sm" type="button" data-year-open>${this.escape(this.t('banner_watch'))}</button>`;
        link.hidden = false;
        if (!link.dataset.bound) {
            link.dataset.bound = 'true';
            link.addEventListener('click', event => {
                const button = event.target.closest('[data-year-open]');
                if (button) this.open({ opener: button });
            });
        }
    }

    /** Opens the story here, from what the page handed over to the launcher. */
    open({ atCard = false, opener = null } = {}) {
        return this.launcher.open({ atCard, opener });
    }
}
