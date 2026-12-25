/**
 * The reviews on the film page. An empty answer out of the browser's memory does not say that
 * nobody rated the film; a failed load offers «Повторить»; the reviews on screen outlive a visit
 * to another tab; new ones take their place by date; the viewer's own one leaves at once when it
 * is deleted. What somebody wrote is a card, a bare score a short row under the cards, and the
 * summary beside them counts both.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { loadI18n } = require('./helpers/i18n.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve));

const review = (id, day) => ({ id, userId: `user-${id}`, movieId: 101, rating: 8, comment: `Отзыв ${id}`, createdAt: `2026-01-0${day}` });

function openFilm() {
    const { window } = new JSDOM(`
        <section id="userRatingsSection" data-movie-id="101">
            <div class="user-ratings-loading" style="display: none;"></div>
            <div class="user-ratings-content"></div>
        </section>`, { url: 'chrome-extension://test/film.html', runScripts: 'outside-only' });
    const { document } = window;
    let visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => visibility });
    window.console = { ...console, error() {}, warn() {} };
    window.i18n = loadI18n();
    window.chrome = { runtime: { getURL: path => `chrome-extension://test/${path}` } };

    const listeners = [];
    const reads = [];
    const query = {
        where: () => query, orderBy: () => query, limit: () => query,
        onSnapshot(options, next, error) {
            const listener = { next, error, stopped: false };
            listeners.push(listener);
            return () => { listener.stopped = true; };
        },
        get: () => new Promise((resolve, reject) => reads.push({ resolve, reject }))
    };
    window.firebaseManager = {
        auth: { onAuthStateChanged(done) { queueMicrotask(() => done({ uid: 'viewer' })); return () => {}; } },
        db: { collection: () => query },
        getUserService: () => ({
            getUserProfilesByIds: async ids => ids.map(id => ({ id, displayName: id })), getUserProfile: async () => null
        }),
        getCommentReactionService: () => null
    };
    window.eval(read('src/shared/utils/Utils.js'));
    window.eval(read('src/pages/movie-details/UserRatingsPanel.js'));

    class Manager {
        episodeRatingUiVersion = 0;
        currentUser = { uid: 'viewer' };
        selectedMovie = { kinopoiskId: 101 };
        personalStateSnapshot = { rating: null };
        getViewer() { return this.currentUser; }
        isPageFilm(movieId) { return movieId === 101; }
        isSavingRating() { return false; }
        async loadPersonalState() {}
        escapeHtml(text) { return window.Utils.escapeHtml(text); }
        capturePageContext() {}
        patchPersonalRating() {}
        updateSeriesEpisodeRatingUI() {}
    }
    const { isSavingRating } = Manager.prototype;
    delete Manager.prototype.isSavingRating;
    window.installMovieDetailsUserRatings(Manager);
    Manager.prototype.isSavingRating = isSavingRating;
    const manager = new Manager();

    const $ = selector => document.querySelector(selector);
    return {
        manager, listeners, reads, window, $,
        ids: () => [...document.querySelectorAll('.user-rating-card')].map(card => card.dataset.ratingId),
        loading: () => $('.user-ratings-loading').style.display !== 'none',
        /** What the listener hears: the whole list and, after the first answer, what changed in it. */
        async tell(reviews, { fromCache = false, added = reviews, removed = [] } = {}) {
            const toDoc = ({ id, ...data }) => ({ id, data: () => data });
            const docs = reviews.map(toDoc);
            listeners.at(-1).next({
                empty: docs.length === 0, docs, metadata: { fromCache },
                docChanges: () => [
                    ...removed.map(one => ({ type: 'removed', doc: toDoc(one) })),
                    ...added.map(({ id }) => ({ type: 'added', doc: docs.find(doc => doc.id === id) }))
                ]
            });
            await settle();
        },
        async lookAway() {
            visibility = 'hidden';
            document.dispatchEvent(new window.Event('visibilitychange'));
            await settle();
        },
        async comeBack() {
            visibility = 'visible';
            document.dispatchEvent(new window.Event('visibilitychange'));
            await settle();
        }
    };
}

(async () => {
    const [oldest, middle, newest] = [review('a', 1), review('b', 2), review('c', 3)];

    // The server is not reached: the list is asked for once more, then «Повторить» stands there.
    {
        const { manager, listeners, reads, tell, loading, ids, $ } = openFilm();
        await manager.setupRatingsListener(101);
        await settle();
        await tell([], { fromCache: true });
        await tell([], { fromCache: true });
        assert.equal(loading(), true, 'the loader stays while the server is asked again');
        assert.equal($('.user-ratings-empty'), null, 'an unanswered question does not mean «nobody rated it»');
        assert.equal(reads.length, 1);
        reads[0].reject(Object.assign(new Error('offline'), { code: 'unavailable' }));
        await settle();
        assert.equal(loading(), false);
        assert.ok($('.user-ratings-content .banner [data-retry]'), 'the failure offers «Повторить»');

        $('[data-retry]').click();
        await settle();
        assert.equal(listeners.length, 2);
        assert.equal(listeners[0].stopped, true);
        assert.equal(loading(), true);
        assert.equal($('.banner'), null);
        await tell([newest, oldest]);
        assert.deepEqual(ids(), ['c', 'a']);
        assert.equal(loading(), false);
    }

    // The connection comes back by itself: the server's list replaces the failure, in its own order.
    {
        const { manager, reads, tell, ids, $ } = openFilm();
        await manager.setupRatingsListener(101);
        await settle();
        await tell([], { fromCache: true });
        reads[0].reject(new Error('offline'));
        await settle();
        await tell([newest, middle, oldest]);
        assert.equal($('.banner'), null);
        assert.deepEqual(ids(), ['c', 'b', 'a']);
    }

    // The server itself says that there are none.
    {
        const { manager, tell, $ } = openFilm();
        await manager.setupRatingsListener(101);
        await settle();
        await tell([]);
        assert.ok($('.user-ratings-empty'));
        await tell([newest]);
        assert.equal($('.user-ratings-empty'), null, 'the first review takes the place of the empty state');
    }

    // Several reviews that come at once stand by date, not in the order they were heard of.
    {
        const { manager, tell, ids } = openFilm();
        await manager.setupRatingsListener(101);
        await settle();
        await tell([oldest]);
        await tell([newest, middle, oldest], { added: [newest, middle] });
        assert.deepEqual(ids(), ['c', 'b', 'a']);
    }

    // Another tab and back: the same reviews are not drawn again, and without the server they stay.
    {
        const { manager, reads, tell, lookAway, comeBack, loading, ids, $ } = openFilm();
        await manager.setupRatingsListener(101);
        await settle();
        await tell([middle, oldest]);
        const card = $('.user-rating-card');

        await lookAway();
        await comeBack();
        assert.equal(loading(), false);
        assert.equal($('.user-rating-card'), card, 'the reviews stay on screen while they are read again');
        await tell([middle, oldest]);
        assert.equal($('.user-rating-card'), card);

        await lookAway();
        await comeBack();
        await tell([], { fromCache: true });
        reads[0].reject(new Error('offline'));
        await settle();
        assert.equal($('.user-rating-card'), card);
        assert.equal($('.banner'), null);

        await tell([newest, middle, oldest]);
        assert.deepEqual(ids(), ['c', 'b', 'a'], 'what is new since then appears');
    }

    // The viewer's own review: deleted here it leaves before the server answers and comes back when
    // the server refuses; deleted in another tab it takes the score of the page with it.
    {
        const { manager, window, tell, ids, $ } = openFilm();
        const own = { ...review('own', 3), userId: 'viewer' };
        const score = () => manager.personalStateSnapshot.rating?.rating ?? null;
        const asked = [];
        window.RatingDialog = { shared: () => ({ remove: async options => { asked.push(options); options.undo = options.hide(); } }) };
        window.firebaseManager.getRatingService = () => 'ratings';
        await manager.setupRatingsListener(101);
        await settle();
        await tell([own, oldest]);
        manager.personalStateSnapshot.rating = own;
        assert.equal($('.user-rating-card [data-action="delete-user-rating"]').dataset.ratingId, 'own');

        await manager.deleteUserRating('own');
        const [{ user, service, movieId, ratingId, undo }] = asked;
        assert.deepEqual([user.uid, service, movieId, ratingId], ['viewer', 'ratings', 101, 'own']);
        assert.deepEqual([ids(), score()], [['a'], null]);
        undo();
        assert.deepEqual([ids(), score()], [['own', 'a'], 8]);

        await tell([own], { added: [], removed: [oldest] });
        assert.deepEqual([ids(), score()], [['own'], 8], 'a review of somebody else says nothing about the own score');
        await tell([], { added: [], removed: [own] });
        assert.deepEqual([ids(), score()], [[], null]);
        assert.ok($('.user-ratings-empty'), 'the last review leaves the empty state');
        await tell([own]);
        assert.deepEqual([ids(), score()], [['own'], 8], 'a deletion the server refused later is taken back by the listener');
    }

    // Out of a full list the own review is only pushed out by newer ones: the score stays.
    {
        const { manager, tell } = openFilm();
        const own = { ...review('own', 1), userId: 'viewer' };
        const others = Array.from({ length: 50 }, (_, index) => review(`n${index}`, 2));
        await manager.setupRatingsListener(101);
        await settle();
        await tell([...others.slice(1), own]);
        manager.personalStateSnapshot.rating = own;
        await tell(others, { added: [others[0]], removed: [own] });
        assert.equal(manager.personalStateSnapshot.rating, own);
    }

    // Bare scores stand in short rows with the viewer's own one first; the summary counts everybody.
    {
        const { manager, tell, ids, $, window } = openFilm();
        const { document } = window;
        const bare = (id, day, rating, userId = `user-${id}`) => ({ ...review(id, day), userId, rating, comment: '' });
        const silent = () => [...document.querySelectorAll('.user-rating-card--silent')].map(card => card.dataset.ratingId);
        const words = () => $('.user-ratings-average').textContent.replace(/\s+/g, ' ').trim();
        const bars = () => [...document.querySelectorAll('.user-ratings-spread li')].map(bar => bar.style.getPropertyValue('--share'));

        await manager.setupRatingsListener(101);
        await settle();
        await tell([bare('d', 9, 10), newest, bare('own', 2, 5, 'viewer'), bare('e', 1, 8)]);
        assert.deepEqual(ids(), ['c', 'own', 'd', 'e'], 'words first, then the own score, then the others by date');
        assert.deepEqual(silent(), ['own', 'd', 'e']);
        assert.equal(words(), '7,84 оценки, 1 с отзывом');
        assert.deepEqual(bars(), ['0%', '0%', '0%', '0%', '50%', '0%', '0%', '100%', '0%', '50%']);
        assert.equal($('.user-ratings-spread .is-own').getAttribute('aria-label'), '5: 1 оценка');
        assert.equal($('[data-rating-id="own"] .user-rating-name').textContent, 'Вы');
        assert.equal($('.user-ratings-silent h3').textContent, 'Без отзыва');

        // Somebody adds words to a score: the row becomes a card, the others stay the elements they were.
        const row = $('[data-rating-id="d"]');
        const card = $('[data-rating-id="c"]');
        const written = { ...bare('e', 1, 8), review: 'Длинная рецензия' };
        await tell([bare('d', 9, 10), newest, bare('own', 2, 5, 'viewer'), written], { added: [written] });
        assert.deepEqual([ids(), silent()], [['c', 'e', 'own', 'd'], ['own', 'd']]);
        assert.equal($('[data-rating-id="d"]'), row);
        assert.equal($('[data-rating-id="c"]'), card);
        assert.equal(words(), '7,84 оценки, 2 с отзывом');

        // The menu that had the focus is there again after its rating was drawn anew.
        $('[data-rating-id="own"] .mc-menu-btn').focus();
        const better = bare('own', 2, 9, 'viewer');
        await tell([bare('d', 9, 10), newest, better, written], { added: [better] });
        assert.equal($('[data-rating-id="own"] .user-rating-score').textContent, '9');
        assert.equal(document.activeElement, $('[data-rating-id="own"] .mc-menu-btn'));
        assert.equal($('.user-ratings-spread .is-own').getAttribute('aria-label'), '9: 1 оценка');
    }

    // Only the newest ones are read: the average and the number come from the film's totals, and the bars say what they show.
    {
        const { manager, window, tell, $ } = openFilm();
        window.firebaseManager.getMovieCacheService = () => ({ getFilmCards: async () => ({ 101: { avgRating: 7.25, ratingsCount: 212 } }) });
        await manager.setupRatingsListener(101);
        await settle();
        await tell(Array.from({ length: 50 }, (_, index) => review(`n${index}`, 2)));
        await settle();
        assert.equal($('.user-ratings-average').textContent, '7,3212 оценок', 'how many of all of them wrote something is not known');
        assert.equal($('.user-ratings-part').hidden, false);
        assert.match($('.user-ratings-part').textContent, /последние 50 оценок/);
    }

    console.log('Reviews on the film page passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
