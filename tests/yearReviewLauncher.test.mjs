// The year in review opened on any page: YearReviewLauncher with stubbed services and story.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { YearReviewLauncher, loadPageServices } from '../src/pages/profile/YearReviewLauncher.js';
import { buildTitleIndex, loadRatedLibrary, loadRatedMovies, safeImageUrl } from '../src/pages/profile/RatedLibrary.js';
import { loadYearReviewExtras } from '../src/pages/profile/YearReviewExtras.js';
import { MIN_YEAR_RATINGS } from '../src/pages/profile/YearReview.js';
import Utils from '../src/shared/utils/Utils.js';

globalThis.Utils = Utils;

const warn = console.warn;
console.warn = () => {};

const at = (year, month, day, hour = 12) => new Date(year, month - 1, day, hour);
const inWindow = at(2026, 12, 26);
const ratingsOf = count => Array.from({ length: count }, (_, index) => ({
    movieId: 10 + index, userId: 'me', rating: 6 + (index % 4), movieTitle: `Film ${index}`, createdAt: at(2026, 2, 1 + index, 21)
}));
const moviesOf = ratings => Object.fromEntries(ratings.map(rating => [String(rating.movieId), { name: `Movie ${rating.movieId}`, posterUrl: `https://img.test/${rating.movieId}.jpg`, year: 2020, movieLength: 100 }]));

const i18n = { currentLocale: 'ru', get: key => key };
/** Lets what the launcher started without waiting for it (the achievement's write) finish. */
const settled = () => new Promise(resolve => setTimeout(resolve));

/** A story that records what the launcher asks of it. */
function fakeStory({ pending = true } = {}) {
    const story = {
        dialog: null,
        calls: [],
        onFinal: null,
        onClose: null,
        open(review, context) { this.dialog = {}; this.calls.push(['open', review, context]); },
        close() { this.dialog = null; this.calls.push(['close']); this.onClose?.(); }
    };
    if (pending) story.openPending = function openPending(context) { this.dialog = {}; this.calls.push(['pending', context]); };
    return story;
}

class FakeProfileService {
    constructor(ratings, { failRatings = false } = {}) {
        this.reads = { ratings: 0, movies: 0, room: 0, movieOptions: null };
        this.movieCacheService = {
            getLibraryFilms: async (ids, options) => {
                this.reads.movies++;
                this.reads.movieOptions = options;
                return Object.fromEntries(Object.entries(moviesOf(ratings)).filter(([id]) => ids.includes(id)));
            }
        };
        this.ratingService = {
            fetchCurrentRatingsForMovies: async () => {
                this.reads.room++;
                return { currentRatings: [] };
            }
        };
        this.getSortedUniqueRatings = async () => {
            this.reads.ratings++;
            if (failRatings) throw new Error('offline');
            return ratings;
        };
    }
}

/** Firestore where every document is missing and the marathon cannot be read. */
const emptyDb = {
    collection(name) {
        if (name !== 'yearReviews') throw Object.assign(new Error('denied'), { code: 'permission-denied' });
        const doc = () => ({ get: async () => ({ exists: false }), collection: () => ({ doc }) });
        return { doc };
    }
};

function setup({ ratings = ratingsOf(8), story = fakeStory(), profile = { firstName: 'Ира', lastName: 'К', photoURL: 'https://img.test/me.jpg', achievements: {} }, failRatings = false, now = inWindow, extra = {} } = {}) {
    const profileService = new FakeProfileService(ratings, { failRatings });
    const counts = { services: 0, profile: 0, stories: 0 };
    const toasts = [];
    const cue = { availability: [], opened: [] };
    const earned = [];
    const announced = [];
    const launcher = new YearReviewLauncher({
        i18n,
        createStory: async () => { counts.stories++; return story; },
        loadServices: async () => {
            counts.services++;
            return { db: emptyDb, profileService, userService: { getUserProfile: async () => { counts.profile++; return profile; } } };
        },
        currentUser: () => ({ uid: 'me', name: 'Bar Name', firstName: 'Bar', photo: 'bar.png' }),
        toast: (text, type) => toasts.push([text, type]),
        now: () => now,
        cue: {
            recordAvailability: async (...args) => { cue.availability.push(args); },
            recordOpened: async (...args) => { cue.opened.push(args); }
        },
        earn: async (services, uid, stored, id) => {
            earned.push([Boolean(services.db), uid, stored, id]);
            return { stored: { ...stored, [id]: { tier: 1 } }, points: 15, earned: true };
        },
        announce: (result, options) => { announced.push([result, options]); },
        ...extra
    });
    return { launcher, story, profileService, counts, toasts, cue, earned, announced };
}

/** A clicked control as the launcher touches it. */
function fakeOpener(inner = null) {
    const classOf = () => {
        const names = new Set();
        return { add: name => names.add(name), remove: name => names.delete(name), has: name => names.has(name) };
    };
    const opener = { classList: classOf(), attributes: {}, log: [] };
    opener.setAttribute = (name, value) => { opener.attributes[name] = value; opener.log.push(`set ${name}`); };
    opener.removeAttribute = name => { delete opener.attributes[name]; };
    if (inner) {
        const part = { classList: classOf() };
        opener.querySelector = selector => (selector === '[data-year-pending]' ? part : null);
        opener.part = part;
    }
    return opener;
}

// ---- The shared library: one implementation for the profile and for every other page ----
{
    const ratings = ratingsOf(3);
    const service = new FakeProfileService(ratings);
    assert.deepEqual(Object.keys(await loadRatedMovies(service, ratings)), ['10', '11', '12']);
    assert.deepEqual(service.reads.movieOptions, { withCommunity: true }, 'the room of the review is the community\'s figures');
    assert.deepEqual(await loadRatedMovies(service, []), {});
    assert.equal(service.reads.movies, 1, 'no ratings: no read');

    const titles = buildTitleIndex([...ratings, { movieId: 99, movieTitle: 'Own title', posterPath: 'javascript:alert(1)' }, { rating: 5 }], moviesOf(ratings), { unknownTitle: '?' });
    assert.deepEqual(titles.get('10'), { title: 'Movie 10', posterUrl: 'https://img.test/10.jpg', year: 2020 });
    assert.deepEqual(titles.get('99'), { title: 'Own title', posterUrl: '', year: null }, 'a rating without a movie document keeps its own copy');
    assert.equal(titles.size, 4);
    assert.equal(safeImageUrl(' https://a/b.jpg '), 'https://a/b.jpg');
    assert.equal(safeImageUrl('//evil/b.jpg'), '');

    // Movie documents that cannot be read leave the titles to the ratings.
    service.movieCacheService.getLibraryFilms = async () => { throw new Error('offline'); };
    const library = await loadRatedLibrary({ profileService: service, uid: 'me', unknownTitle: '?' });
    assert.equal(library.ratings, ratings);
    assert.deepEqual(library.movies, {});
    assert.equal(library.titles.get('11').title, 'Film 1');
    await assert.rejects(loadRatedLibrary({ profileService: new FakeProfileService(ratings, { failRatings: true }), uid: 'me' }), /offline/);
}

// ---- Extras: each one optional, none may keep the story closed ---------------------------
{
    const review = { year: 2026, hours: 10, watch: { films: 3 }, guess: { answer: { movieId: 10, score: 9 } } };
    const failing = { fetchCurrentRatingsForMovies: async () => { throw new Error('offline'); } };
    assert.deepEqual(
        await loadYearReviewExtras(review, { uid: 'me', ratings: [], db: emptyDb, ratingService: failing, userService: null }),
        { spread: null, marathon: null }
    );
    // A part that never answers is cut off.
    const hanging = { fetchCurrentRatingsForMovies: () => new Promise(() => {}) };
    const started = Date.now();
    const late = await loadYearReviewExtras(review, { uid: 'me', ratings: [], db: emptyDb, ratingService: hanging, userService: null }, { timeoutMs: 30 });
    assert.deepEqual(late, { spread: null, marathon: null });
    assert.ok(Date.now() - started < 2000);
    // A part that throws outright (no Firestore at all) is left out too.
    const broken = { collection() { throw new Error('no firestore'); } };
    assert.deepEqual(
        await loadYearReviewExtras(review, { uid: 'me', ratings: [], db: broken, ratingService: failing, userService: null }),
        { spread: null, marathon: null }
    );
}

// ---- Opening on a page that is not the profile ---------------------------------------------
{
    const { launcher, story, profileService, counts, toasts, cue } = setup();
    const opener = fakeOpener();
    assert.equal(counts.services + counts.stories, 0, 'building the launcher loads and reads nothing');

    assert.equal(await launcher.open({ opener }), 'opened');
    // The waiting stage first, with what the bar knows; the story after it, with the user's document.
    assert.deepEqual(story.calls.map(call => call[0]), ['pending', 'open']);
    assert.deepEqual(story.calls[0][1], { year: 2026, user: { uid: 'me', name: 'Bar Name', firstName: 'Bar', photo: 'bar.png' }, opener });
    const [, review, context] = story.calls[1];
    assert.equal(review.year, 2026);
    assert.equal(review.count, 8);
    assert.equal(review.marathon, null, 'a failing extra leaves its page out');
    assert.equal(review.spread, null);
    assert.equal(context.titles.get('10').title, 'Movie 10');
    assert.equal(context.movies['10'].name, 'Movie 10');
    assert.equal(context.user.uid, 'me');
    assert.equal(context.user.firstName, 'Ира');
    assert.equal(context.user.photo, 'https://img.test/me.jpg');
    assert.equal(context.opener, opener);
    assert.equal(context.atCard, false);
    assert.equal(typeof story.onFinal, 'function');
    assert.equal(typeof story.onClose, 'function');
    assert.deepEqual(opener.log, ['set aria-busy'], 'the control waited until the stage came up');
    assert.deepEqual(opener.attributes, {});
    assert.equal(opener.classList.has('btn--pending'), false);
    // The opening is recorded for the card; the year is known to have a review.
    assert.deepEqual(cue.opened, [['me', 2026]]);
    assert.deepEqual(cue.availability, [['me', 2026, true]]);
    assert.deepEqual(toasts, []);
    assert.deepEqual({ ...counts, ratings: profileService.reads.ratings, movies: profileService.reads.movies }, { services: 1, profile: 1, stories: 1, ratings: 1, movies: 1 });

    // The second opening on the same page reads nothing again.
    story.close();
    const roomReads = profileService.reads.room;
    assert.equal(await launcher.open({ atCard: true }), 'opened');
    assert.equal(story.calls.at(-1)[2].atCard, true);
    assert.deepEqual({ ...counts, ratings: profileService.reads.ratings, movies: profileService.reads.movies, room: profileService.reads.room }, { services: 1, profile: 1, stories: 1, ratings: 1, movies: 1, room: roomReads });
    assert.deepEqual(cue.opened, [['me', 2026], ['me', 2026]]);
}

// A page can build the bar twice: both hear the click, one story opens.
{
    const { launcher, story, counts } = setup();
    const results = await Promise.all([launcher.open(), launcher.open()]);
    assert.deepEqual(results.sort(), ['busy', 'opened']);
    assert.equal(story.calls.filter(call => call[0] === 'open').length, 1);
    assert.equal(counts.services, 1);
}

// A story without the waiting stage: the clicked control waits instead.
{
    const story = fakeStory({ pending: false });
    const { launcher } = setup({ story });
    const opener = fakeOpener(true);
    let during = null;
    const open = story.open;
    story.open = function patched(...args) {
        during = { busy: opener.attributes['aria-busy'], part: opener.part.classList.has('btn--pending'), self: opener.classList.has('btn--pending') };
        return open.apply(this, args);
    };
    assert.equal(await launcher.open({ opener }), 'opened');
    assert.deepEqual(during, { busy: 'true', part: true, self: false }, 'the named part of the control shows the wait');
    assert.deepEqual(story.calls.map(call => call[0]), ['open']);
    assert.deepEqual(opener.attributes, {});
    assert.equal(opener.part.classList.has('btn--pending'), false);
}

// Too few ratings: the stage closes, a toast says why, nothing is recorded as opened.
{
    const { launcher, story, toasts, cue } = setup({ ratings: ratingsOf(MIN_YEAR_RATINGS - 1) });
    assert.equal(await launcher.open(), 'too_few');
    assert.deepEqual(story.calls.map(call => call[0]), ['pending', 'close']);
    assert.equal(story.dialog, null);
    assert.deepEqual(toasts, [['profile.year_review.too_few_many', 'info']]);
    assert.deepEqual(cue.opened, []);
    assert.deepEqual(cue.availability, [['me', 2026, false]], 'the card learns that the year has no review');
}

// Ratings that cannot be read: the stage closes, a toast, and the next click reads again.
{
    const { launcher, story, toasts, cue, profileService } = setup({ failRatings: true });
    const opener = fakeOpener();
    assert.equal(await launcher.open({ opener }), 'failed');
    assert.deepEqual(story.calls.map(call => call[0]), ['pending', 'close']);
    assert.deepEqual(toasts, [['profile.year_review.open_failed', 'error']]);
    assert.deepEqual(cue.opened, []);
    assert.deepEqual(opener.attributes, {});
    assert.equal(await launcher.open(), 'failed');
    assert.equal(profileService.reads.ratings, 2, 'a failed read is not kept');
}

// Services or the story itself that cannot be loaded end in the same toast.
{
    const { launcher, toasts, story } = setup({ extra: { loadServices: async () => { throw new Error('no scripts'); } } });
    assert.equal(await launcher.open(), 'failed');
    assert.deepEqual(story.calls.map(call => call[0]), ['pending', 'close']);
    assert.deepEqual(toasts, [['profile.year_review.open_failed', 'error']]);

    const broken = setup({ extra: { createStory: async () => { throw new Error('no module'); } } });
    const opener = fakeOpener();
    assert.equal(await broken.launcher.open({ opener }), 'failed');
    assert.deepEqual(broken.toasts, [['profile.year_review.open_failed', 'error']]);
    assert.deepEqual(opener.attributes, {});
    assert.equal(broken.counts.services, 0);

    const guest = setup({ extra: { currentUser: () => null } });
    assert.equal(await guest.launcher.open(), 'failed');
    assert.equal(guest.counts.stories, 0, 'nobody signed in: nothing is loaded');
}

// The person closed the waiting stage: the story does not open behind their back.
{
    const story = fakeStory();
    const { launcher, cue } = setup({ story });
    const pending = story.openPending;
    story.openPending = function patched(context) { pending.call(this, context); this.dialog = null; };
    assert.equal(await launcher.open(), 'cancelled');
    assert.deepEqual(story.calls.map(call => call[0]), ['pending']);
    assert.deepEqual(cue.opened, []);
}

// Outside the window the last finished year opens and nothing is recorded for the card.
{
    const ratings = ratingsOf(6).map(rating => ({ ...rating, createdAt: at(2025, 3, 2 + rating.movieId - 10, 20) }));
    const { launcher, story, cue } = setup({ ratings, now: at(2026, 6, 10) });
    assert.equal(await launcher.open(), 'opened');
    assert.equal(story.calls.at(-1)[1].year, 2025);
    assert.deepEqual(cue.opened, []);
    assert.deepEqual(cue.availability, []);
}

// ---- The profile hands over what it loaded -----------------------------------------------
{
    const ratings = ratingsOf(7);
    const movies = moviesOf(ratings);
    const { launcher, story, counts, profileService, cue, earned, announced } = setup({ extra: { loadServices: async () => { throw new Error('the page gave its services'); } } });
    const profile = { firstName: 'Иракли', lastName: 'Л', photoURL: 'https://img.test/own.jpg', achievements: {} };
    let repainted = 0;
    launcher.handOver({
        services: { db: emptyDb, profileService, userService: { getUserProfile: async () => null } },
        uid: 'me',
        data: Promise.resolve({ targetUid: 'me', ratings, movies, titles: buildTitleIndex(ratings, movies) }),
        profile,
        onAchievements: () => { repainted++; }
    });
    assert.equal(await launcher.open(), 'opened');
    assert.equal(story.calls[0][1].user.firstName, 'Иракли', 'the waiting stage already knows the profile');
    assert.equal(story.calls.at(-1)[1].count, 7);
    assert.deepEqual({ ...counts, ratings: profileService.reads.ratings, movies: profileService.reads.movies }, { services: 0, profile: 0, stories: 1, ratings: 0, movies: 0 }, 'nothing is read twice on the profile');
    assert.deepEqual(cue.availability, [], 'the profile records availability itself');
    assert.deepEqual(cue.opened, [['me', 2026]]);

    // «Итоги года»: opening the review while it is offered earns it once.
    await settled();
    assert.deepEqual(earned, [[true, 'me', {}, 'year_review_2026']]);
    assert.equal(profile.achievementPoints, 15);
    assert.equal(profile.achievements.year_review_2026.tier, 1);
    assert.equal(repainted, 1);
    assert.deepEqual(announced, [], 'the notice does not cover the opening');
    story.onFinal();
    assert.equal(announced.length, 1, 'the last page tells it');
    assert.deepEqual(announced[0][0], { unlocked: [{ id: 'year_review_2026', tier: 1 }] });
    assert.equal(announced[0][1].onOpen, null, 'on the profile the notice has nowhere to lead');
    story.close();
    assert.equal(announced.length, 1, 'told once');
    assert.equal(await launcher.open(), 'opened');
    await settled();
    story.close();
    assert.equal(earned.length, 1, 'already earned: no second write');
    assert.equal(announced.length, 1);

    // A profile the page could not load: a toast, not a story.
    const failed = setup();
    failed.launcher.handOver({ uid: 'me', data: Promise.resolve(null), profile });
    assert.equal(await failed.launcher.open(), 'failed');
    assert.deepEqual(failed.toasts, [['profile.year_review.open_failed', 'error']]);

    // Somebody else's profile hands over the services only: the signed-in user's own year opens.
    const other = setup();
    other.launcher.handOver({ services: { db: emptyDb, profileService: other.profileService, userService: { getUserProfile: async () => null } }, uid: null });
    assert.equal(await other.launcher.open(), 'opened');
    assert.equal(other.counts.services, 0);
    assert.equal(other.profileService.reads.ratings, 1);
    assert.equal(other.story.calls.at(-1)[2].user.name, 'Bar Name', 'without the document the name the bar shows stays');
}

// The achievement away from the profile: stored achievements come from the user's document.
{
    const profile = { firstName: 'Ира', achievements: { ratings_total: { tier: 2 } } };
    const { launcher, story, earned, announced, toasts } = setup({ profile });
    assert.equal(await launcher.open(), 'opened');
    await settled();
    assert.deepEqual(earned, [[true, 'me', { ratings_total: { tier: 2 } }, 'year_review_2026']]);
    assert.equal(profile.achievementPoints, 15);
    // Closed before the last page: the notice comes with the closing, on the page.
    story.close();
    assert.equal(announced.length, 1);
    assert.equal(typeof announced[0][1].onOpen, 'function', 'the notice leads to the achievements on the profile');
    announced[0][1].toast('news', 'success');
    assert.deepEqual(toasts, [['news', 'success']], 'a story without its own toast: the page says it');

    // While the story is open the notice is shown inside it: the page's toasts lie under the dialog.
    const inside = fakeStory();
    const shown = [];
    inside.toast = (...args) => shown.push(args);
    const staged = setup({ story: inside });
    assert.equal(await staged.launcher.open(), 'opened');
    await settled();
    inside.onFinal();
    staged.announced[0][1].toast('news', 'success', 7000, {});
    assert.deepEqual(shown, [['news', 'success', 7000, {}]]);
    assert.deepEqual(staged.toasts, []);

    // The write that answers after the story closed is told when it answers.
    let answer = null;
    const slow = setup({ extra: { earn: (services, uid, stored, id) => new Promise(resolve => { answer = () => resolve({ stored: { ...stored, [id]: { tier: 1 } }, points: 15, earned: true }); }) } });
    assert.equal(await slow.launcher.open(), 'opened');
    await settled();
    slow.story.close();
    assert.deepEqual(slow.announced, []);
    answer();
    await settled();
    assert.equal(slow.announced.length, 1);

    // Earned before, with the user's document not at hand: the transaction says so, and nothing is told.
    const again = setup({ profile: null, extra: { earn: async (services, uid, stored, id) => ({ stored: { [id]: { tier: 1 } }, points: 15, earned: false }) } });
    assert.equal(await again.launcher.open(), 'opened');
    await settled();
    again.story.close();
    assert.deepEqual(again.announced, []);

    // Outside the window of that year nothing is earned.
    const late = setup({ now: at(2027, 3, 1), ratings: ratingsOf(6) });
    assert.equal(await late.launcher.open(), 'opened');
    await settled();
    late.story.close();
    assert.deepEqual(late.earned, []);
    assert.deepEqual(late.announced, []);
}

// ---- The services of a page that loads only some of them -----------------------------------
{
    const manager = { db: {}, getUserService: () => 'users' };
    const scope = { RatingService: class {}, UserService: class {} };
    const loaded = [];
    const loadScript = async url => {
        const file = /([A-Za-z.]+)\.js$/.exec(String(url))[1];
        const name = file === 'kinopoisk.config' ? 'KINOPOISK_CONFIG' : file;
        loaded.push(name);
        scope[name] = class { constructor(owner) { this.owner = owner; } };
    };
    const services = await loadPageServices({ manager, loadScript, scope });
    assert.deepEqual(loaded.sort(), ['FavoriteService', 'KINOPOISK_CONFIG', 'MovieCacheService', 'ProfileService'], 'only what the page lacks');
    assert.equal(services.db, manager.db);
    assert.equal(services.profileService.owner, manager);
    assert.equal(services.userService, 'users');
    await assert.rejects(loadPageServices({ manager: { db: null }, loadScript, scope }), /Firestore/);
    await assert.rejects(loadPageServices({ manager, loadScript: async () => {}, scope: {} }), /did not load/);
}

// ---- Wiring: what loads when -----------------------------------------------------------------
{
    const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    const navigation = read('src/shared/components/Navigation.js');
    // A literal relative specifier: the page bundler then keeps Navigation.js out of a bundle.
    assert.equal(navigation.split("import('../../pages/profile/YearReviewLauncher.js')").length, 2, 'the bar imports the launcher in one place, on the click');
    assert.doesNotMatch(navigation, /yearreview:open/, 'the menu item opens through the launcher on every page');
    assert.match(navigation, /open: opener => \{ void this\.openYearReviewHere\(opener\); \}/, 'the card opens through the same entry');
    // The story and its scenes come with the first opening, not with the profile page or the launcher.
    const launcher = read('src/pages/profile/YearReviewLauncher.js');
    assert.doesNotMatch(launcher, /^import .*YearReviewStory/m);
    assert.match(launcher, /await import\('\.\/YearReviewStory\.js'\)/);
    assert.doesNotMatch(read('src/pages/profile/YearReviewView.js'), /YearReviewStory\.js/);
    // The card keeps its address for a new tab and takes only a plain left click.
    const invite = read('src/shared/components/YearReviewInvite.js');
    assert.match(invite, /<a class="year-invite__open" href="\$\{escapeHtml\(href\)\}">/);
    assert.match(invite, /event\.button !== 0 \|\| event\.metaKey \|\| event\.ctrlKey \|\| event\.shiftKey \|\| event\.altKey/);
}

console.warn = warn;
console.log('yearReviewLauncher tests passed');
