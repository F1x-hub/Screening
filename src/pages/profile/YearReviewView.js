/**
 * Entry points of the year in review on the user's own profile: the banner on «Обзор»
 * (24 December – 31 January, closable until next year), a link in «Статистика» (the last
 * reviewable year, all year round) and `?yearReview=open|card` from the account menu and
 * the bar's «Итоги YYYY» (yearReviewCue.js), which on this page open the story in place
 * through the `yearreview:open` event.
 * The story is built from the ratings and movie documents the profile already loaded;
 * opening it adds a few bounded reads: one `ratings` query for the title the user and the
 * room parted on most, the marathon items with their films' ratings, and the yearly
 * audience documents, which exist only once a server job writes them.
 */

import { buildYearReview, marathonYear, percentileOf, roomSpread, MIN_YEAR_RATINGS } from './YearReview.js';
import { YearReviewStory } from './YearReviewStory.js';
import { latestReviewYear, reviewNow, windowYear } from '../../shared/utils/yearReviewWindow.js';
import { HIDDEN_KEY, recordAvailability, recordOpened } from '../../shared/utils/yearReviewCue.js';
import { listRounds, loadMarathonItems } from '../../shared/utils/marathonHistory.js';
import { AchievementService } from '../../shared/achievements/AchievementService.js';
import { ACHIEVEMENTS_BY_ID } from '../../shared/achievements/AchievementCatalog.js';
import { announceAchievements } from '../../shared/achievements/AchievementNotice.js';
import { migrateLegacy } from '../../shared/achievements/AchievementEngine.js';

const EXTRA_TIMEOUT_MS = 5000;

function withTimeout(promise, ms = EXTRA_TIMEOUT_MS) {
    let timer;
    return Promise.race([promise, new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); })])
        .finally(() => clearTimeout(timer));
}

export class YearReviewView {
    constructor({ i18n, escape, safeImageUrl, movieUrl, insights }) {
        this.i18n = i18n;
        this.escape = escape;
        this.safeImageUrl = safeImageUrl;
        this.insights = insights;
        this.story = new YearReviewStory({ i18n, escape, safeImageUrl, movieUrl });
        this.story.onCardShared = () => this.earnAchievement();
        this.loadId = 0;
        this.extras = new Map();
        this.elements = {
            banner: document.getElementById('yearReviewBanner'),
            link: document.getElementById('yearReviewLink')
        };
        // The bar's entry and the account menu item: open here instead of reloading the page.
        window.addEventListener('yearreview:open', event => {
            if (!this.context?.isOwn || !this.review) return;
            event.preventDefault();
            this.open({ opener: event.detail?.opener || null });
        });
    }

    t(key, params = {}) {
        return this.story.t(key, params);
    }

    tn(key, n, params = {}) {
        return this.story.tn(key, n, params);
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
        if (!context?.isOwn || !context.uid) return;
        const data = await this.insights.ready.promise;
        if (loadId !== this.loadId || !data || data.targetUid !== context.uid) return;
        const now = reviewNow();
        const year = latestReviewYear(now);
        this.data = data;
        this.review = buildYearReview({ year, ratings: data.ratings, movies: data.movies });
        if (windowYear(now) === year) void recordAvailability(context.uid, year, Boolean(this.review));
        if (!this.review) return;
        this.renderLink();
        if (windowYear(now) === year && !(await this.isBannerHidden(year)) && loadId === this.loadId) this.renderBanner();
        const request = new URLSearchParams(window.location.search).get('yearReview');
        if (request && loadId === this.loadId) {
            const url = new URL(window.location.href);
            url.searchParams.delete('yearReview');
            history.replaceState(history.state, '', url);
            this.open({ atCard: request === 'card' });
        }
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
            <button class="year-banner__close" type="button" data-year-hide aria-label="${this.escape(this.t('banner_hide'))}" title="${this.escape(this.t('banner_hide'))}">${globalThis.Icons?.CLOSE || ''}</button>
            <div class="year-banner__copy">
                <div class="year-banner__year">${year}</div>
                <h2>${this.escape(this.t('banner_title'))}</h2>
                <p>${this.escape(this.summary())}</p>
                <div class="year-banner__actions">
                    <button class="year-banner__btn year-banner__btn--primary" type="button" data-year-open>${globalThis.Icons?.PLAY || ''}${this.escape(this.t('banner_watch'))}</button>
                    <button class="year-banner__btn" type="button" data-year-card>${this.escape(this.t('banner_card'))}</button>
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
            <div class="year-link__copy">
                <b>${this.escape(this.t('link_title', { year: this.review.year }))}</b>
                <span>${this.escape(this.summary())}</span>
            </div>
            <button class="btn btn-sm btn-outline" type="button" data-year-open>${this.escape(this.t('banner_watch'))}</button>`;
        link.hidden = false;
        if (!link.dataset.bound) {
            link.dataset.bound = 'true';
            link.addEventListener('click', event => {
                const button = event.target.closest('[data-year-open]');
                if (button) this.open({ opener: button });
            });
        }
    }

    /** Opens the story once its extra parts are read (each one capped, each one optional). */
    async open({ atCard = false, opener = null } = {}) {
        const review = this.review;
        if (!review) {
            globalThis.Utils?.showToast?.(this.tn('too_few', MIN_YEAR_RATINGS), 'info');
            return;
        }
        if (this.opening) return;
        this.opening = true;
        opener?.classList.add('btn--pending');
        opener?.setAttribute('aria-busy', 'true');
        try {
            const extras = await this.loadExtras(review);
            if (review !== this.review) return;
            const profile = this.context.profile || {};
            const name = globalThis.Utils?.getDisplayName?.(profile) || profile.displayName || '';
            this.story.open({ ...review, ...extras }, {
                titles: this.data.titles,
                movies: this.data.movies,
                user: { uid: this.context.uid, name, firstName: profile.firstName || name.split(/\s+/)[0], photo: profile.photoURL || '' },
                opener,
                atCard
            });
            if (windowYear(reviewNow()) === review.year) void recordOpened(this.context.uid, review.year);
        } finally {
            this.opening = false;
            opener?.classList.remove('btn--pending');
            opener?.removeAttribute('aria-busy');
        }
    }

    /**
     * «Итоги года 2026»: the first saved or copied card of one's own review of 2026 earns it
     * while that review is offered (24 December – 31 January, the window of windowYear).
     * Only that entry is written; the profile's next recompute keeps it and checks the points.
     */
    async earnAchievement() {
        const { isOwn, uid, db, profile, profileService, onAchievements } = this.context || {};
        const year = this.review?.year;
        const def = ACHIEVEMENTS_BY_ID[`year_review_${year}`];
        if (!isOwn || !uid || !db || !profile || !def || windowYear(reviewNow()) !== year || this.earning) return;
        const stored = profile.achievements && typeof profile.achievements === 'object' ? profile.achievements : {};
        if (Number(migrateLegacy(stored).stored[def.id]?.tier) > 0) return;
        this.earning = true;
        try {
            const result = await new AchievementService({ db, profileService }).earnOneOff(uid, stored, def.id);
            profile.achievements = result.stored;
            profile.achievementPoints = result.points;
            onAchievements?.();
            // The same notice as the achievements page gives a one-off.
            announceAchievements({ unlocked: [{ id: def.id, tier: 1 }] }, { i18n: this.i18n });
        } catch (error) {
            console.warn('YearReview: achievement not saved', error?.code || error);
        } finally {
            this.earning = false;
        }
    }

    loadExtras(review) {
        const key = `${this.context.uid}:${review.year}`;
        if (!this.extras.has(key)) {
            const promise = Promise.all([
                withTimeout(this.loadSpread(review)),
                withTimeout(this.loadMarathon(review)),
                withTimeout(this.loadAudience(review))
            ]).then(([spread, marathon, audience]) => ({ spread, marathon, ...(audience || {}) }));
            this.extras.set(key, promise);
        }
        return this.extras.get(key);
    }

    /** How the room scored the title of the guess: one query by movie ID. */
    async loadSpread(review) {
        const answer = review.guess?.answer;
        const ratingService = this.context.profileService?.ratingService;
        if (!answer || !ratingService) return null;
        try {
            const { currentRatings } = await ratingService.fetchCurrentRatingsForMovies([answer.movieId]);
            return roomSpread(currentRatings, this.context.uid, answer.score);
        } catch (error) {
            console.warn('YearReview: room spread unavailable', error?.code || error);
            return null;
        }
    }

    async displayPeople(userIds) {
        const people = new Map();
        await Promise.all(userIds.map(async userId => {
            try {
                const profile = await this.context.userService?.getUserProfile(userId);
                if (!profile) return;
                people.set(userId, { name: globalThis.Utils?.getDisplayName?.(profile) || profile.displayName || '', photo: profile.photoURL || '' });
            } catch {
                // A profile that cannot be read shows initials only.
            }
        }));
        return people;
    }

    async loadMarathon(review) {
        const { db, profileService, uid } = this.context;
        if (!db || !profileService?.ratingService) return null;
        try {
            const items = await loadMarathonItems(db);
            const rounds = listRounds(items);
            const films = rounds.flatMap(round => round.items.filter(item => item.state === 'watched').map(item => item.kpId));
            if (!films.length) return null;
            const { currentRatings } = await profileService.ratingService.fetchCurrentRatingsForMovies(films);
            const result = marathonYear(items, currentRatings, uid, this.data.ratings, review.year);
            if (!result.taken) return null;
            result.people = await this.displayPeople(result.podium.map(entry => entry.userId).filter(userId => userId !== uid));
            return result;
        } catch (error) {
            // Unapproved accounts cannot read the marathon: the page is left out.
            console.warn('YearReview: marathon unavailable', error?.code || error);
            return null;
        }
    }

    /**
     * Numbers across the whole audience: `yearReviews/{year}` (hours of everyone, as a
     * histogram) and `yearReviews/{year}/viewers/{uid}` (the closest viewer by taste).
     * Nothing writes them yet; until a server job does, both parts stay hidden.
     */
    async loadAudience(review) {
        const { db, uid } = this.context;
        if (!db) return null;
        const yearRef = db.collection('yearReviews').doc(String(review.year));
        const [audience, viewer] = await Promise.all([
            yearRef.get().then(doc => (doc.exists ? doc.data() : null), () => null),
            yearRef.collection('viewers').doc(uid).get().then(doc => (doc.exists ? doc.data() : null), () => null)
        ]);
        const result = {};
        const percentile = percentileOf(review.hours, audience);
        if (percentile && review.watch.films) result.percentile = percentile;
        const match = viewer?.match;
        if (match?.uid && Number.isFinite(Number(match.score))) {
            const runners = (Array.isArray(viewer.runners) ? viewer.runners : []).filter(entry => entry?.uid).slice(0, 2);
            const people = await this.displayPeople([match.uid, ...runners.map(entry => entry.uid)]);
            const person = people.get(match.uid);
            if (person?.name) {
                result.friend = {
                    ...person,
                    score: Math.round(Number(match.score)),
                    common: Number(match.common) || 0,
                    difference: Number(match.difference) || 0,
                    shared: Array.isArray(match.shared) ? match.shared.map(String) : [],
                    runners: runners.map(entry => ({ ...(people.get(entry.uid) || {}), score: Math.round(Number(entry.score) || 0) }))
                        .filter(entry => entry.name)
                };
            }
        }
        return result;
    }
}
