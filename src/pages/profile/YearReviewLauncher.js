/**
 * The year in review opened where the person is. One entry for every caller: the card over
 * the pages (YearReviewInvite.js) and the account menu item (both through
 * Navigation.openYearReviewHere), and the profile's banner, «Статистика» link and
 * `?yearReview=open|card` (YearReviewView.js).
 *
 * Nothing here reads on page load: a page imports this module on the first click (the
 * profile with its own scripts), and the story itself (YearReviewStory.js with its scenes)
 * on the first opening. The story then needs the signed-in user's ratings, the movie
 * documents and the title index (RatedLibrary.js: the profile's own caches), the user's
 * document and the extra parts (YearReviewExtras.js). The profile hands over what it already
 * loaded (`handOver`); any other page loads the services it lacks as classic scripts and
 * reads once, and a second opening on the same page reuses what the first one loaded.
 */

import { buildYearReview, MIN_YEAR_RATINGS } from './YearReview.js';
import { loadYearReviewExtras } from './YearReviewExtras.js';
import { loadRatedLibrary, safeImageUrl } from './RatedLibrary.js';
import { i18n } from '../../shared/i18n/I18n.js';
import { latestReviewYear, reviewNow, windowYear } from '../../shared/utils/yearReviewWindow.js';
import { recordAvailability, recordOpened } from '../../shared/utils/yearReviewCue.js';
import { AchievementService } from '../../shared/achievements/AchievementService.js';
import { ACHIEVEMENTS_BY_ID } from '../../shared/achievements/AchievementCatalog.js';
import { announceAchievements } from '../../shared/achievements/AchievementNotice.js';
import { migrateLegacy } from '../../shared/achievements/AchievementEngine.js';

// Classic scripts a page may not have loaded, by the global each one declares. ProfileService
// is built from the four services before it (its constructor asks firebaseManager for their
// instances), and MovieCacheService reads KINOPOISK_CONFIG when it checks a document's age.
const SERVICE_SCRIPTS = {
    KINOPOISK_CONFIG: new URL('../../shared/config/kinopoisk.config.js', import.meta.url),
    RatingService: new URL('../../shared/services/RatingService.js', import.meta.url),
    MovieCacheService: new URL('../../shared/services/MovieCacheService.js', import.meta.url),
    FavoriteService: new URL('../../shared/services/FavoriteService.js', import.meta.url),
    WatchlistService: new URL('../../shared/services/WatchlistService.js', import.meta.url),
    UserService: new URL('../../shared/services/UserService.js', import.meta.url),
    ProfileService: new URL('../../shared/services/ProfileService.js', import.meta.url)
};

const scriptLoads = new Map();

function loadClassicScript(url) {
    const href = String(url);
    if (!scriptLoads.has(href)) {
        const load = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = href;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`Could not load ${href}`));
            document.head.append(script);
        });
        scriptLoads.set(href, load);
        load.catch(() => scriptLoads.delete(href));
    }
    return scriptLoads.get(href);
}

/**
 * The services the story reads through, on a page that may load only some of them.
 * @returns {Promise<{db: object, profileService: object, userService: object}>}
 */
export async function loadPageServices({ manager = globalThis.firebaseManager, loadScript = loadClassicScript, scope = globalThis } = {}) {
    if (!manager?.db) throw new Error('Firestore is not available on this page');
    const missing = () => Object.keys(SERVICE_SCRIPTS).filter(name => typeof scope[name] === 'undefined');
    await Promise.all(missing().map(name => loadScript(SERVICE_SCRIPTS[name])));
    if (missing().length) throw new Error(`Services did not load: ${missing().join(', ')}`);
    return { db: manager.db, profileService: new scope.ProfileService(manager), userService: manager.getUserService() };
}

/** The signed-in account as the bar shows it, before its document is read. */
function signedInUser() {
    const user = globalThis.firebaseManager?.getCurrentUser?.();
    if (!user?.uid) return null;
    const shown = globalThis.navigation?.cachedUserDisplay;
    const known = shown?.uid === user.uid ? shown : null;
    const name = known?.displayName || user.displayName || '';
    return { uid: user.uid, name, firstName: name.split(/\s+/)[0] || '', photo: known?.photoURL || user.photoURL || '' };
}

function personOf(uid, profile, fallback = null) {
    if (!profile) return fallback || { uid, name: '', firstName: '', photo: '' };
    const name = globalThis.Utils?.getDisplayName?.(profile) || profile.displayName || '';
    return { uid, name, firstName: profile.firstName || name.split(/\s+/)[0] || '', photo: profile.photoURL || '' };
}

function escapeHtml(value) {
    if (globalThis.Utils?.escapeHtml) return globalThis.Utils.escapeHtml(value);
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char]);
}

function movieUrl(movieId) {
    return new URL(`../movie-details/movie-details.html?movieId=${encodeURIComponent(movieId)}`, import.meta.url).href;
}

/** The story with its scenes: loaded on the first opening, not with the page. */
async function createPageStory(texts, helpers = {}) {
    const { YearReviewStory } = await import('./YearReviewStory.js');
    return new YearReviewStory({
        i18n: texts,
        escape: helpers.escape || escapeHtml,
        safeImageUrl: helpers.safeImageUrl || safeImageUrl,
        movieUrl: helpers.movieUrl || movieUrl
    });
}

/**
 * The clicked control waits until the story's own waiting stage (`openPending`) is up, or,
 * for a story without one, until the story opens. A control may name the part that shows
 * it with `data-year-pending`.
 * @returns {function(): void} undo
 */
function markPending(opener) {
    if (!opener?.classList) return () => {};
    const target = opener.querySelector?.('[data-year-pending]') || opener;
    target.classList.add('btn--pending');
    opener.setAttribute('aria-busy', 'true');
    return () => {
        target.classList.remove('btn--pending');
        opener.removeAttribute('aria-busy');
    };
}

export class YearReviewLauncher {
    /**
     * Every option stands in for a default in tests and previews.
     * @param {object} [options]
     * @param {object} [options.i18n] - the page's I18n instance
     * @param {{escape?: Function, safeImageUrl?: Function, movieUrl?: Function}} [options.helpers] -
     *   the page's own HTML escaper, image URL filter and Movie Details address, when it has them
     * @param {function(object, object): Promise<object>} [options.createStory] - makes the page's
     *   one YearReviewStory (`open`, `close`, `dialog`, `toast`, `onFinal`, `onClose`, optional `openPending`)
     * @param {function(): Promise<{db, profileService, userService}>} [options.loadServices]
     * @param {function(): ({uid, name, firstName, photo}|null)} [options.currentUser]
     * @param {function(string, string): void} [options.toast]
     * @param {function(): Date} [options.now]
     * @param {{recordAvailability: Function, recordOpened: Function}} [options.cue]
     * @param {Function} [options.loadLibrary] - RatedLibrary.loadRatedLibrary
     * @param {Function} [options.loadExtras] - YearReviewExtras.loadYearReviewExtras
     * @param {function({db, profileService}, string, object, string): Promise<{stored, points, earned}>} [options.earn]
     * @param {Function} [options.announce] - AchievementNotice.announceAchievements
     */
    constructor({
        i18n: texts = i18n,
        helpers = {},
        createStory = createPageStory,
        loadServices = loadPageServices,
        currentUser = signedInUser,
        toast = (text, type) => globalThis.Utils?.showToast?.(text, type),
        now = reviewNow,
        cue = { recordAvailability, recordOpened },
        loadLibrary = loadRatedLibrary,
        loadExtras = loadYearReviewExtras,
        earn = ({ db, profileService }, uid, stored, id) => new AchievementService({ db, profileService }).earnOneOff(uid, stored, id),
        announce = announceAchievements
    } = {}) {
        this.i18n = texts;
        this.helpers = helpers || {};
        this.createStory = createStory;
        // The page's one story, once the first opening made it.
        this.story = null;
        this.storyLoading = null;
        this.loadServices = loadServices;
        this.currentUser = currentUser;
        this.toast = toast;
        this.now = now;
        this.cue = cue;
        this.loadLibrary = loadLibrary;
        this.loadExtras = loadExtras;
        this.earn = earn;
        this.announce = announce;
        // What the profile page loaded for the signed-in user, or null on any other page.
        this.handed = null;
        this.services = null;
        this.libraries = new Map();
        this.extras = new Map();
        this.opening = false;
        this.earning = false;
        // Whose story is open and of which year: the «Итоги года» achievement is theirs.
        this.shown = null;
        // The notice of an achievement earned by this opening, until it is told.
        this.news = null;
        this.newsDue = false;
    }

    get locale() {
        return this.i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
    }

    /** A `profile.year_review.*` text. */
    t(key, params = {}) {
        let text = this.i18n.get(`profile.year_review.${key}`);
        Object.entries(params).forEach(([name, value]) => { text = text.replaceAll(`{${name}}`, String(value)); });
        return text;
    }

    /** A text whose noun form follows the number: `key_one`, `key_few`, `key_many`, `key_other`. */
    tn(key, n, params = {}) {
        let category;
        try { category = new Intl.PluralRules(this.locale).select(n); } catch { category = 'other'; }
        return this.t(`${key}_${category}`, { n: Number(n).toLocaleString(this.locale), ...params });
    }

    storyReady() {
        if (this.story) return Promise.resolve(this.story);
        if (!this.storyLoading) {
            const loading = Promise.resolve().then(() => this.createStory(this.i18n, this.helpers)).then(story => {
                story.onFinal = () => this.tellNews();
                story.onClose = () => this.tellNews();
                this.story = story;
                return story;
            });
            this.storyLoading = loading;
            loading.catch(() => { if (this.storyLoading === loading) this.storyLoading = null; });
        }
        return this.storyLoading;
    }

    /**
     * The profile page hands over its services and, on one's own profile, what it loads, so
     * opening the story there reads nothing twice. Called on every profile load; a profile of
     * somebody else passes no `uid`.
     * @param {object|null} source
     * @param {{db, profileService, userService}} [source.services]
     * @param {string|null} [source.uid] - the signed-in user, when the profile shown is theirs
     * @param {Promise<{ratings, movies, titles}|null>|object|null} [source.data] - null when the page could not load it
     * @param {object} [source.profile] - the user's document as the page holds it
     * @param {function(): void} [source.onAchievements] - the page repaints its achievements
     */
    handOver(source) {
        const { services = null, uid = null, data = null, profile = null, onAchievements = null } = source || {};
        if (services?.profileService) this.services = Promise.resolve(services);
        this.handed = uid ? { uid, data: Promise.resolve(data), profile, onAchievements } : null;
    }

    servicesReady() {
        if (!this.services) {
            const loading = Promise.resolve().then(() => this.loadServices());
            this.services = loading;
            loading.catch(() => { if (this.services === loading) this.services = null; });
        }
        return this.services;
    }

    /** Ratings, movies, titles and the user's document: handed over, or read once per page. */
    library(uid) {
        const handed = this.handed;
        if (handed?.uid === uid) {
            return handed.data.then(data => {
                if (!data) throw new Error('The profile could not load the ratings');
                return { ratings: data.ratings, movies: data.movies, titles: data.titles, profile: handed.profile, onAchievements: handed.onAchievements };
            });
        }
        if (!this.libraries.has(uid)) {
            const loading = (async () => {
                const { profileService, userService } = await this.servicesReady();
                const [library, profile] = await Promise.all([
                    this.loadLibrary({ profileService, uid, safeImageUrl: this.helpers.safeImageUrl || safeImageUrl, unknownTitle: this.i18n.get('profile.unknown_title') }),
                    Promise.resolve(userService?.getUserProfile(uid)).catch(() => null)
                ]);
                return { ...library, profile: profile || null, onAchievements: null };
            })();
            this.libraries.set(uid, loading);
            loading.catch(() => { if (this.libraries.get(uid) === loading) this.libraries.delete(uid); });
        }
        return this.libraries.get(uid);
    }

    extrasFor(uid, review, library) {
        const key = `${uid}:${review.year}`;
        if (!this.extras.has(key)) {
            const loading = this.servicesReady().then(({ db, profileService, userService }) => this.loadExtras(review, {
                uid,
                db,
                ratingService: profileService?.ratingService,
                userService,
                ratings: library.ratings
            }));
            this.extras.set(key, loading);
            loading.catch(() => { if (this.extras.get(key) === loading) this.extras.delete(key); });
        }
        return this.extras.get(key);
    }

    /**
     * Opens the signed-in user's newest year in review on this page.
     * @param {object} [options]
     * @param {Element|null} [options.opener] - the clicked control: it waits while the story
     *   loads and gets the focus back when the story closes
     * @param {boolean} [options.atCard] - start at the share card
     * @returns {Promise<'opened'|'too_few'|'failed'|'cancelled'|'busy'>}
     */
    async open({ opener = null, atCard = false } = {}) {
        // A page can build the bar twice, and both hear the same click.
        if (this.opening) return 'busy';
        this.opening = true;
        const now = this.now();
        const year = latestReviewYear(now);
        const offered = windowYear(now) === year;
        const handed = this.handed;
        const person = handed ? personOf(handed.uid, handed.profile) : this.currentUser();
        const restore = markPending(opener);
        let story = null;
        try {
            if (!person?.uid) throw new Error('Nobody is signed in');
            const { uid } = person;
            story = await this.storyReady();
            const staged = typeof story.openPending === 'function';
            if (staged) {
                story.openPending({ year, user: person, opener });
                restore();
            }
            // The person closed the waiting stage: nothing opens behind their back.
            const cancelled = () => staged && !story.dialog;
            const library = await this.library(uid);
            if (cancelled()) return 'cancelled';
            const review = buildYearReview({ year, ratings: library.ratings, movies: library.movies });
            if (offered && !handed) void this.cue.recordAvailability(uid, year, Boolean(review));
            if (!review) {
                story.close();
                this.toast(this.tn('too_few', MIN_YEAR_RATINGS), 'info');
                return 'too_few';
            }
            const extras = await this.extrasFor(uid, review, library);
            if (cancelled()) return 'cancelled';
            this.shown = { uid, year, profile: library.profile, onAchievements: library.onAchievements, onProfile: Boolean(handed) };
            this.news = null;
            this.newsDue = false;
            story.open({ ...review, ...extras }, {
                titles: library.titles,
                movies: library.movies,
                user: personOf(uid, library.profile, person),
                opener,
                atCard
            });
            if (offered) {
                void this.cue.recordOpened(uid, year);
                void this.earnAchievement();
            }
            return 'opened';
        } catch (error) {
            console.warn('YearReview: the story could not open', error?.code || error);
            story?.close();
            this.toast(this.t('open_failed'), 'error');
            return 'failed';
        } finally {
            this.opening = false;
            restore();
        }
    }

    /**
     * «Итоги года <year>»: opening one's own review earns it while that review is offered
     * (24 December – 31 January, the window of windowYear). Only that entry is written, in a
     * transaction that reads the stored achievements itself; the profile's next recompute
     * keeps it and checks the points. The notice waits for tellNews().
     */
    async earnAchievement() {
        const shown = this.shown;
        const def = ACHIEVEMENTS_BY_ID[`year_review_${shown?.year}`];
        if (!shown?.uid || !def || windowYear(this.now()) !== shown.year || this.earning) return;
        const { uid, profile } = shown;
        const stored = profile?.achievements && typeof profile.achievements === 'object' ? profile.achievements : {};
        if (Number(migrateLegacy(stored).stored[def.id]?.tier) > 0) return;
        this.earning = true;
        try {
            const result = await this.earn(await this.servicesReady(), uid, stored, def.id);
            if (profile) {
                profile.achievements = result.stored;
                profile.achievementPoints = result.points;
            }
            shown.onAchievements?.();
            // The transaction found it earned already (the document was not at hand): no news.
            if (!result.earned || this.shown !== shown) return;
            this.news = { result: { unlocked: [{ id: def.id, tier: 1 }] }, onProfile: shown.onProfile };
            if (this.newsDue) this.tellNews();
        } catch (error) {
            console.warn('YearReview: achievement not saved', error?.code || error);
        } finally {
            this.earning = false;
        }
    }

    /**
     * Tells the achievement this opening earned, once: when the last page comes up or the
     * story closes, never over the opening countdown. The same notice as the achievements
     * page gives a one-off, shown inside the story while it is open (the page's own toast
     * layer lies under the dialog); away from the profile it leads there.
     */
    tellNews() {
        this.newsDue = true;
        const news = this.news;
        if (!news) return;
        this.news = null;
        const story = this.story;
        this.announce(news.result, {
            i18n: this.i18n,
            onOpen: news.onProfile ? null : () => window.location.assign(`${new URL('./profile.html', import.meta.url).href}?tab=achievements`),
            toast: typeof story?.toast === 'function' ? (...args) => story.toast(...args) : this.toast
        });
    }
}

let shared = null;

/**
 * The page's one launcher: every entry point shares its story and what it loaded.
 * @param {{escape?: Function, safeImageUrl?: Function, movieUrl?: Function}} [helpers] - the
 *   page's own helpers for the story; they count only for whoever makes the launcher
 */
export function yearReviewLauncher(helpers = {}) {
    shared ??= new YearReviewLauncher({ helpers });
    return shared;
}

/**
 * Opens the year in review on the page the person is on.
 * @param {{opener?: Element|null, atCard?: boolean}} [options]
 * @returns {Promise<'opened'|'too_few'|'failed'|'cancelled'|'busy'>}
 */
export function openYearReview(options) {
    return yearReviewLauncher().open(options);
}
