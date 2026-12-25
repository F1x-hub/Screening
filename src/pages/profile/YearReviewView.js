/**
 * Entry points of the year in review on the user's own profile: the banner on «Обзор»
 * (24 December – 31 January, closable until next year), a link in «Статистика» (the same
 * window: the past year's story is not offered the rest of the year, it shows only as the
 * comparisons inside the next one) and `?yearReview=open|card` (honoured in the window only),
 * the address the card and the account menu item keep for a new tab. Building the review is recorded for that card
 * (yearReviewCue.js) with the few facts the banner names: the next visit draws it from them in its first frame.
 * Opening goes through the page's launcher (YearReviewLauncher.js), the same one the card and
 * the account menu item use on every page: this view hands over the ratings, movie documents
 * and titles the profile already loaded, so the story reads only its extra parts
 * (YearReviewExtras.js).
 */

import { buildYearReview } from './YearReview.js';
import { yearReviewLauncher } from './YearReviewLauncher.js';
import { reviewNow, windowYear } from '../../shared/utils/yearReviewWindow.js';
import { HIDDEN_KEY, keptReview, recordAvailability } from '../../shared/utils/yearReviewCue.js';
import { repaint } from '../../shared/utils/repaint.js';

export class YearReviewView {
    constructor({ i18n, escape, safeImageUrl, movieUrl, insights }) {
        this.i18n = i18n;
        this.escape = escape;
        this.insights = insights;
        // Made here before any click, so the story gets the page's own helpers.
        this.launcher = yearReviewLauncher({ escape, safeImageUrl, movieUrl });
        this.loadId = 0;
        // The facts (factsOf) both entry points are drawn from; null while neither is on the page.
        this.shown = null;
        this.elements = {
            banner: document.getElementById('yearReviewBanner'),
            link: document.getElementById('yearReviewLink')
        };
        for (const element of Object.values(this.elements)) {
            element.addEventListener('click', event => {
                const button = event.target.closest('button');
                if (!button) return;
                if (button.hasAttribute('data-year-hide')) this.hideBanner();
                else this.open({ atCard: button.hasAttribute('data-year-card'), opener: button });
            });
        }
    }

    t(key, params = {}) {
        return this.launcher.t(key, params);
    }

    tn(key, n, params = {}) {
        return this.launcher.tn(key, n, params);
    }

    hide() {
        this.shown = null;
        for (const element of Object.values(this.elements)) element.hidden = true;
    }

    show(facts, isHidden) {
        this.shown = facts;
        this.renderLink();
        this.renderBanner();
        this.elements.banner.hidden = isHidden;
    }

    /**
     * What the page has for the story. The ratings are still coming: its stage opens at once and waits for them.
     * @param {object} context - {isOwn, uid, profile, db, profileService, userService, onAchievements}
     * @returns {Promise<object|null>|null} the page's ratings, movies and titles; null on somebody else's profile
     */
    handOver({ isOwn, uid, profile, db, profileService, userService, onAchievements }) {
        const own = isOwn && uid ? uid : null;
        const data = own && this.insights.ready.promise.then(loaded => (loaded?.targetUid === own ? loaded : null));
        // The page's services always; what it loads only on one's own profile.
        this.launcher.handOver({ services: { db, profileService, userService }, uid: own, data, profile, onAchievements });
        return data;
    }

    /** Both entry points as this browser last knew them, so that nothing on the page moves when the review is ready. */
    async showKept(context) {
        const { loadId } = this;
        const kept = await keptReview(context.uid).catch(() => null);
        if (!kept || loadId !== this.loadId || this.shown?.uid === context.uid) return;
        this.handOver(context);
        this.show(kept.facts, kept.isHidden);
    }

    /** What the banner and the row name of a review. */
    factsOf(review, uid, titles) {
        return {
            uid,
            year: review.year,
            count: review.count,
            hours: review.watch.films ? review.hours : 0,
            guess: Boolean(review.guess),
            posters: review.top.slice(0, 3).map(movieId => titles.get(movieId)?.posterUrl).filter(Boolean)
        };
    }

    /** Shows the entry points for a loaded profile; `context` is that of handOver(). */
    async load(context) {
        const loadId = ++this.loadId;
        const { uid } = context;
        const loaded = this.handOver(context);
        if (!loaded || this.shown?.uid !== uid) this.hide();
        const data = await loaded;
        // Ratings that could not be read say nothing about the year: what is shown stays.
        if (loadId !== this.loadId || !data) return;
        const request = this.takeRequest();
        // Only the year of the window is offered; the rest of the year the past one is not.
        const year = windowYear(reviewNow());
        const review = year === null ? null : buildYearReview({ year, ratings: data.ratings, movies: data.movies });
        const facts = review && this.factsOf(review, uid, data.titles);
        if (year !== null) void recordAvailability(uid, year, Boolean(review), { facts });
        if (!review) {
            this.hide();
            return;
        }
        const isHidden = await this.isBannerHidden(year);
        if (loadId !== this.loadId) return;
        this.show(facts, isHidden);
        if (request) this.open({ atCard: request === 'card' });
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

    /** Empty until the year is counted. */
    summary({ count, hours, guess }) {
        if (!count) return '';
        const parts = [hours && this.tn('banner_hours', hours), this.tn('banner_ratings', count)].filter(Boolean).join(', ');
        return this.t(guess ? 'banner_summary_room' : 'banner_summary', { parts });
    }

    renderBanner() {
        const { banner } = this.elements;
        const { year, posters = [] } = this.shown;
        const hide = this.escape(this.t('banner_hide'));
        banner.setAttribute('aria-label', this.t('dialog_label', { year }));
        repaint(banner, `
            <button class="icon-btn year-banner__close" type="button" data-year-hide aria-label="${hide}" title="${hide}">${Icons.CLOSE}</button>
            <div class="year-banner__copy">
                <div class="year-banner__year">${year}</div>
                <h2>${this.escape(this.t('banner_title'))}</h2>
                <p class="year-banner__text">${this.escape(this.summary(this.shown))}</p>
                <div class="year-banner__actions">
                    <button class="btn btn-primary" type="button" data-year-open>${Icons.PLAY}${this.escape(this.t('banner_watch'))}</button>
                    <button class="btn" type="button" data-year-card>${this.escape(this.t('banner_card'))}</button>
                </div>
            </div>
            <div class="year-banner__fan" aria-hidden="true">${posters.map(poster => Utils.posterHtml(poster, 104, 'year-banner__poster')).join('')}</div>`);
    }

    hideBanner() {
        const { banner } = this.elements;
        const { year } = this.shown;
        const keep = async isHidden => {
            banner.hidden = isHidden;
            try {
                await (isHidden ? chrome.storage.local.set({ [HIDDEN_KEY]: year }) : chrome.storage.local.remove(HIDDEN_KEY));
            } catch (error) {
                console.warn('YearReview: banner choice not kept', error);
            }
        };
        void keep(true);
        Utils.showToast(this.t('banner_hidden'), 'info', 3000, {
            actionLabel: this.i18n.get('confirm_dialog.undo'),
            onAction: () => keep(false)
        });
    }

    renderLink() {
        const { link } = this.elements;
        repaint(link, `
            <span class="icon-well">${Icons.MOVIE_CLAPPER}</span>
            <div class="banner__body">
                <p class="banner__title">${this.escape(this.t('link_title', { year: this.shown.year }))}</p>
                <p class="banner__text">${this.escape(this.summary(this.shown))}</p>
            </div>
            <button class="btn btn-sm" type="button" data-year-open>${this.escape(this.t('banner_watch'))}</button>`);
        link.hidden = false;
    }

    /** Opens the story here, from what the page handed over to the launcher. */
    open({ atCard = false, opener = null } = {}) {
        return this.launcher.open({ atCard, opener });
    }
}
