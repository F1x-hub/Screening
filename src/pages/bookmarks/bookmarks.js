import { i18n } from '../../shared/i18n/I18n.js';
import * as Model from './bookmarksModel.js';
import { openCollectionModal } from './collectionModal.js';
import { repaint, repaintRows } from '../../shared/utils/repaint.js';
import { readCalendarEvents, readRatedEpisodes, missedEpisodes, nextEvent, withRatedEpisodes } from '../../shared/utils/CalendarProgress.js';

/**
 * «Закладки»: header with a summary and search, «Продолжить» (the last of «Смотрю»), recent
 * collections, and the library (status tabs, film/series chips, sort, posters or a table,
 * portions of 48, selection with bulk actions). An open collection is its own screen.
 *
 * The lists on screen are this browser's copies (`bookmarks_cache_{uid}`, `collections_cache_{uid}`,
 * see FavoriteService.changeCopy), drawn at once however old they are. A list read from the
 * database becomes the copy, and every write changes the copy, whichever page or tab makes it: this
 * page follows the copies and reads nothing again. A press is shown before it is written, and the
 * copies wait for that write (`whenIdle`).
 *
 * A film's name and poster come from its bookmark, from the film's document or, without one, from
 * Kinopoisk; the cards of the films on the lists are kept in `bookmarks_films_v1_{uid}`. Watching
 * progress comes from ProgressService, the user's scores from RatingService, new episodes and the
 * next air date from the Calendar's saved snapshot (CalendarProgress.js, no TMDB requests of its
 * own). Rules live in bookmarksModel.js.
 */

const DETAILS_URL = '../movie-details/movie-details.html';
const LISTS = ['bookmarks', 'collections'];
const copyKey = (list, uid) => `${list}_cache_${uid}`;
const filmsKey = uid => `bookmarks_films_v1_${uid}`;
const HOUR = 60 * 60 * 1000;
const FILM_LIFETIME = 7 * 24 * HOUR;
const NAMELESS_FILM_LIFETIME = 24 * HOUR;
// Films in one request to Kinopoisk.
const KINOPOISK_PART = 250;
const VIEW_KEY = 'bookmarks_view_v1';
// The last «Что посмотреть?» pick survives the trip to the film and Back (same tab).
const RANDOM_LAST_KEY = 'bookmarks_random_last_v1';
const STATUS_ICON = { watching: 'EYE', plan_to_watch: 'BOOKMARK', watched: 'WATCHED' };
const STATUS_ACTION = { watching: 'toggle-watching', plan_to_watch: 'toggle-watchlist', watched: 'toggle-watched' };
const STATUS_FALLBACK = { watching: 'Смотрю', plan_to_watch: 'Буду смотреть', watched: 'Просмотрено' };
// The actions that write: they need the sign-in, and a copy is on screen before it is known.
const WRITES = new Set(['new-collection', 'pick-toggle', 'pick-create', 'coll-add', 'collection-edit', 'collection-delete',
    'bulk-set-status', 'bulk-add', 'bulk-remove']);

function t(key, fallback = '', params = null) {
    const value = i18n.get(key);
    let text = value && value !== key && typeof value === 'string' ? value : fallback;
    if (params) for (const [name, replacement] of Object.entries(params)) text = text.split(`{${name}}`).join(String(replacement));
    return text;
}

/** «{n} тайтл/тайтла/тайтлов»: `forms` are the Russian fallbacks by plural category. */
function plural(base, count, forms) {
    const category = Model.pluralCategory(count, i18n.currentLocale || 'ru');
    const fallback = forms[category] || forms.many || forms.other || '';
    return t(`${base}.${category}`, fallback, { n: count });
}

const escapeHtml = text => Utils.escapeHtml(String(text ?? ''));
const icon = (name, size = 16) => `<span class="bm-i bm-i--${size}" aria-hidden="true">${window.Icons?.[name] || ''}</span>`;
/** «7 тайтлов» */
const titlesCount = count => plural('bookmarks.summary.titles', count, { one: '{n} тайтл', few: '{n} тайтла', many: '{n} тайтлов', other: '{n} тайтла' });
const detailsUrl = id => `${DETAILS_URL}?movieId=${encodeURIComponent(id)}`;

/** The width MovieCard asks its posters at, so both show the same cached picture. */
const POSTER_WIDTH = 240;

const pictures = new Map();
/** PosterUrl.safe, once for an address: every redraw asks about every poster. */
function safePicture(url) {
    if (!pictures.has(url)) pictures.set(url, PosterUrl.safe(url));
    return pictures.get(url);
}

/** Ratings backfill for the table rows of this page (the shared one looks for MovieCard). */
class BookmarksRatingsBackfill extends ProviderRatingsBackfill {
    cards() {
        return Array.from(this.root?.querySelectorAll?.('[data-kp-card][data-movie-id]') || []);
    }
}

class BookmarksPage {
    /** Choices saved nowhere else: «Back» from a film returns to them. */
    static KEPT = ['kind', 'sort', 'query', 'limit', 'collQuery', 'collSort', 'collLimit'];

    constructor() {
        this.user = null;
        this.uid = null;
        this.isGuest = false;
        this.collectionService = new CollectionService();
        this.progressService = new ProgressService();

        this.movies = new Map();     // id -> film card; `at`: when it was read, no name: nobody knows the film
        this.asked = new Map();      // id -> the request for its card, one a visit
        this.playerProgress = {};    // player positions as saved (this device and the cloud)
        this.calendar = null;
        this.writing = 0;            // this page's changes on their way, besides those of cardActions
        this.timers = {};
        this.renderQueued = false;

        this.state = {
            tab: 'all', kind: 'all', sort: 'activity', view: 'grid', query: '', limit: Model.PAGE_SIZE,
            collQuery: '', collSort: 'recent', collectionId: null, collLimit: Model.PAGE_SIZE,
            selecting: false, selected: new Set()
        };
        this.popover = { mode: null };
        this.forget();
    }

    /** Drops everything that belongs to an account. */
    forget() {
        this.cachedUid = null;       // whose copies are on screen until the sign-in is known
        this.bookmarks = new Map();  // id -> normalized bookmark
        this.replaced = new Map();   // id -> its bookmark before the last change here (for «Отменить»)
        this.collections = [];
        this.ratings = new Map();    // id -> the user's score
        this.scoresOwner = null;     // the account whose scores the page follows
        this.ratedEpisodes = {};     // id -> rated "season:episode" keys of «Смотрю» series
        this.progress = {};          // player positions moved on to the last rated episode
        this.items = [];
        this.itemById = new Map();
        this.places = new Map();     // id -> the time that orders it while its list is open (see rebuild)
        this.loaded = { bookmarks: false, collections: false };
        this.failed = { bookmarks: false, collections: false };
        this.readAt = { bookmarks: 0, collections: 0 };
        this.endSelection();
    }

    // ---------- start ----------

    async init() {
        this.el = {
            page: document.getElementById('bookmarksPage'),
            loader: document.getElementById('bmLoader'),
            blank: document.getElementById('bmBlank'),
            shelf: document.getElementById('bmShelf'),
            summary: document.getElementById('bmSummary'),
            search: document.getElementById('bmSearch'),
            random: document.getElementById('bmRandomBtn'),
            continueSection: document.getElementById('bmContinue'),
            continueList: document.getElementById('bmContinueList'),
            continueAll: document.getElementById('bmContinueAll'),
            collectionsSection: document.getElementById('bmCollections'),
            shelves: document.getElementById('bmShelves'),
            collectionsAll: document.getElementById('bmCollectionsAll'),
            tabs: document.getElementById('bmTabs'),
            libBar: document.getElementById('bmLibBar'),
            collBar: document.getElementById('bmCollBar'),
            collCount: document.getElementById('bmCollCount'),
            sort: document.getElementById('bmSort'),
            collSearch: document.getElementById('bmCollSearch'),
            collSort: document.getElementById('bmCollSort'),
            selectBtn: document.getElementById('bmSelectBtn'),
            list: document.getElementById('bmList'),
            more: document.getElementById('bmMore'),
            collection: document.getElementById('bmCollection'),
            collFan: document.getElementById('bmCollFan'),
            collTitle: document.getElementById('bmCollTitle'),
            collSummary: document.getElementById('bmCollSummary'),
            collList: document.getElementById('bmCollList'),
            collMore: document.getElementById('bmCollMore'),
            bulk: document.getElementById('bmBulk'),
            bulkCount: document.getElementById('bmBulkCount'),
            popover: document.getElementById('bmPopover')
        };

        const left = Utils.keepPlace(() => ({
            view: Object.fromEntries(BookmarksPage.KEPT.map(name => [name, this.state[name]]))
        }));
        Object.assign(this.state, left.view);
        for (const name of ['search', 'sort', 'collSearch', 'collSort']) {
            this.el[name].value = this.state[{ search: 'query', collSearch: 'collQuery' }[name] || name];
        }
        await i18n.init();
        i18n.translatePage();
        this.paintStaticIcons();
        this.labelControls();
        this.readView();
        this.readAddress();
        this.bindEvents();
        this.cardActions = new MovieCardActions({
            getUser: () => this.user,
            getMovie: id => this.movieData(id),
            getStatus: id => this.bookmarks.get(String(id))?.status ?? null,
            getFavorite: id => this.bookmarks.get(String(id))?.isFavorite === true,
            onChange: (id, state) => this.applyState(id, state)
        }).bind(document.body);
        this.watchStorage();
        await this.readCopies();
        window.addEventListener('authStateChanged', event => void this.enter(event.detail?.user || null));
        await this.connect();
    }

    /** Learns who is here. When a saved sign-in is not restored in time, a copy stays on screen. */
    async connect() {
        try {
            await this.enter(await firebaseManager.getVisitor());
        } catch (error) {
            console.error('Bookmarks: the sign-in is not known', error);
            this.failed.bookmarks = !this.loaded.bookmarks;
            this.render();
        }
    }

    paintStaticIcons(root = document) {
        root.querySelectorAll('[data-bm-icon]').forEach(slot => {
            slot.innerHTML = window.Icons?.[slot.dataset.bmIcon] || '';
            slot.setAttribute('aria-hidden', 'true');
        });
    }

    /** Labels translatePage cannot set (it takes one attribute per element). */
    labelControls() {
        this.el.search.setAttribute('aria-label', t('bookmarks.search.label', 'Найти в закладках'));
        this.el.collSearch.setAttribute('aria-label', t('bookmarks.collections.search', 'Найти коллекцию'));
        this.el.libBar.querySelectorAll('[data-view]').forEach(button => button.setAttribute('title', button.getAttribute('aria-label') || ''));
        if (typeof SortControl !== 'undefined') {
            SortControl.enhance(this.el.sort);
            SortControl.enhance(this.el.collSort);
        }
    }

    readView() {
        try {
            const view = localStorage.getItem(VIEW_KEY);
            if (view === 'list' || view === 'grid') this.state.view = view;
        } catch { /* default view */ }
    }

    /** `?filter=` from the old pages: watchlist, favorites, a status or `collection:<id>`. */
    readAddress() {
        const filter = new URLSearchParams(window.location.search).get('filter');
        if (!filter) return;
        if (filter.startsWith('collection:')) {
            this.state.collectionId = filter.slice('collection:'.length) || null;
            return;
        }
        const tab = { watchlist: 'plan_to_watch', favorites: 'favorite', collections: 'collections' }[filter] || filter;
        if ([...Model.TABS, 'collections'].includes(tab)) this.state.tab = tab;
    }

    /** @param {boolean} [step] - a step of «Back»: an opened collection */
    writeAddress(step = false) {
        const url = new URL(window.location.href);
        const filter = this.state.collectionId ? `collection:${this.state.collectionId}` : (this.state.tab === 'all' ? null : this.state.tab);
        if (filter) url.searchParams.set('filter', filter); else url.searchParams.delete('filter');
        if (url.href === window.location.href) return;
        if (step) history.pushState({ fromShelf: true }, '', url);
        else history.replaceState(history.state, '', url);
    }

    get favoriteService() {
        return firebaseManager.getFavoriteService();
    }

    /** Whose lists are on screen. */
    get account() {
        return this.uid || this.cachedUid;
    }

    /** Shows the page to whoever is signed in now. */
    async enter(user) {
        const uid = user?.uid || null;
        if (uid && uid === this.uid) return;
        const isCopyOurs = uid === this.cachedUid;
        if (!isCopyOurs) this.forget();
        this.user = user;
        this.uid = uid;
        this.isGuest = !user;
        if (this.isGuest) {
            this.renderGuest();
            return;
        }
        if (!isCopyOurs) {
            this.render();
            await this.readCopies(uid);
        }
        if (uid === this.uid) await this.start();
    }

    /** Reads what the copies cannot answer: on a visit, after a sign-in and by «Повторить». */
    async start() {
        this.completeFilms();
        this.followRatings();
        // A newer position of another computer is written into this browser, and `watchStorage` shows it.
        this.progressService.syncAllFromCloud().catch(error => console.warn('Bookmarks: could not read progress of other computers', error));
        await Promise.all(LISTS.map(name => {
            // Collections are few and are read on every visit.
            if (name === 'bookmarks' && Date.now() - this.readAt[name] < FavoriteService.COPY_LIFETIME) {
                // Another computer may have changed them; `watchStorage` shows what comes.
                this.favoriteService.refreshCopy(this.uid).catch(error => console.warn('Bookmarks: the copy was not checked', error));
                return null;
            }
            // Only a first visit waits: otherwise a copy is on screen already.
            const isShown = this.loaded[name];
            const read = this.load(name);
            return isShown ? null : read;
        }));
        void this.runMigrations();
        this.backfill ||= new BookmarksRatingsBackfill({
            root: this.el.page, updateCard: (row, ratings) => this.applyProviderRatings(row, ratings)
        }).start();
    }

    // ---------- the lists ----------

    /** Draws what this browser keeps: the lists, their films, progress and the calendar. */
    async readCopies(uid = null) {
        try {
            uid ||= (await chrome.storage.local.get('user')).user?.uid;
            if (!uid) return;
            this.cachedUid = uid;
            const ratingService = firebaseManager.getRatingService();
            const [stored, kept] = await Promise.all([
                chrome.storage.local.get([...LISTS.map(name => copyKey(name, uid)), filmsKey(uid)]),
                ratingService.readKeptRatings(uid),
                this.loadProgress(),
                this.loadCalendar()
            ]);
            if (uid !== this.account) return;
            if (kept) this.ratings = ratingService.scoresOf(kept.ratings);
            for (const [id, card] of Object.entries(stored[filmsKey(uid)] || {})) this.movies.set(id, card);
            for (const name of LISTS) this.takeCopy(name, stored[copyKey(name, uid)]);
        } catch (error) {
            console.warn('Bookmarks: could not read this browser\'s copies', error);
        }
        this.rebuild();
        this.render();
    }

    /** False for a copy without its list: the list has to be read (see FavoriteService.changeCopy). */
    takeCopy(name, copy) {
        if (!Array.isArray(copy?.[name])) return false;
        this.setList(name, FavoriteService.withKept(name, this.account, copy[name]), copy.timestamp || 0);
        return true;
    }

    setList(name, list, readAt) {
        this[name] = name === 'collections' ? list : new Map(list.filter(entry => entry?.movieId)
            .map(entry => [String(entry.movieId), FavoriteService.normalizeBookmark(entry)]));
        this.loaded[name] = true;
        this.failed[name] = false;
        this.readAt[name] = readAt;
    }

    /** True while the screen is ahead of what is stored. */
    busy() {
        return this.cardActions.films.size > 0 || this.writing > 0;
    }

    /** Runs `work` a moment later, when no change of this page is on its way; asked for twice, it runs once. */
    whenIdle(name, work) {
        clearTimeout(this.timers[name]);
        this.timers[name] = setTimeout(() => (this.busy() ? this.whenIdle(name, work) : void work()), 250);
    }

    followLater() {
        this.whenIdle('copies', () => this.followCopies());
    }

    /** Shows the lists as they are stored now. */
    async followCopies() {
        const uid = this.account;
        const stored = await chrome.storage.local.get(LISTS.map(name => copyKey(name, uid)));
        if (uid !== this.account) return;
        // Pressed meanwhile: these copies do not have it.
        if (this.busy()) {
            this.followLater();
            return;
        }
        for (const name of LISTS) {
            if (this.takeCopy(name, stored[copyKey(name, uid)])) continue;
            this.readAt[name] = 0;
            void this.load(name);
        }
        this.queueRender();
        this.completeFilms();
    }

    /** Reads a list from the database and makes it the copy. */
    async load(name) {
        const { uid } = this;
        if (!uid) return;
        try {
            // Written before the read, the changes a closed page left do not make it out of date.
            await this.favoriteService.finishKept(uid);
            const readAt = Date.now();
            const list = await (name === 'collections'
                ? this.collectionService.getCollections({ throwOnError: true })
                : this.favoriteService.getFavorites(uid, 'all', 'createdAt', 'desc', { throwOnError: true }));
            const isWhole = await FavoriteService.keepCopy(name, uid, list, readAt).catch(() => true);
            if (uid !== this.uid) return;
            this.places.clear();
            if (!this.loaded[name] || (isWhole && !this.busy())) this.setList(name, list, readAt);
            else if (isWhole) this.followLater();
            // Changed while it was read.
            if (!isWhole) this.whenIdle(name, () => this.load(name));
        } catch (error) {
            if (uid !== this.uid) return;
            console.error(`Bookmarks: could not load ${name}`, error);
            // A copy stays on screen without «Повторить», so the read is repeated for it.
            if (this.loaded[name] && !this.failed[name]) window.addEventListener('online', () => this.load(name), { once: true });
            this.failed[name] = true;
        }
        this.queueRender();
        this.completeFilms();
    }

    watchStorage() {
        chrome.storage.onChanged.addListener((changes, area) => {
            const uid = this.account;
            if (area !== 'local' || !uid) return;
            if (LISTS.some(name => copyKey(name, uid) in changes)) this.followLater();
            if (Object.keys(changes).some(key => key.startsWith('watching_progress_'))) void this.loadProgress().then(() => this.queueRender());
            if ('calendar_snapshot_v2' in changes) void this.loadCalendar().then(() => this.queueRender());
        });
    }

    /** One-time moves: text IDs to numbers, legacy «Избранное» to a heart, rated titles to «Просмотрено». */
    async runMigrations() {
        const { favoriteService: service, uid } = this;
        const moves = {
            'text IDs': () => service.migrateNumericIds(uid),
            favourites: () => service.migrateLegacyFavorites(uid),
            'rated titles': () => service.migrateRatedToWatched(uid, { loadMovies: ids => this.loadMovies(ids) })
        };
        // A move empties the copy, and the page reads the list whole again.
        for (const [name, move] of Object.entries(moves)) {
            try {
                await move();
            } catch (error) {
                console.warn(`Bookmarks: the move of ${name} did not finish; it runs again next time`, error);
            }
        }
    }

    // ---------- films ----------

    wantedIds() {
        return [...this.bookmarks.keys(), ...this.collections.flatMap(collection => (collection.movieIds || []).map(String))];
    }

    /** Asks for what the films of the lists still lack. */
    completeFilms() {
        void this.loadMovies(this.wantedIds()).then(() => this.loadRatedEpisodes());
    }

    /**
     * Film cards. One this browser keeps is asked for again only when it is old, once a visit.
     * @returns {Promise<Object>} id -> card of every film with a name
     */
    async loadMovies(ids) {
        const wanted = [...new Set(ids.map(String))];
        const missing = wanted.filter(id => {
            const card = this.movies.get(id);
            const isFresh = card?.at > Date.now() - (card?.name ? FILM_LIFETIME : NAMELESS_FILM_LIFETIME);
            return !isFresh && !this.asked.has(id);
        });
        if (missing.length) {
            const request = this.readFilms(missing);
            missing.forEach(id => this.asked.set(id, request));
        }
        await Promise.all(new Set(wanted.map(id => this.asked.get(id))));
        return Object.fromEntries(wanted.map(id => [id, this.movies.get(id)]).filter(([, card]) => card?.name));
    }

    async readFilms(ids) {
        const put = (id, film) => this.movies.set(String(id), {
            ...this.movies.get(String(id)), ...Model.filmCard(film, safePicture), at: Date.now()
        });
        try {
            const films = await firebaseManager.getMovieCacheService().getFilmCards(ids);
            ids.forEach(id => put(id, films[id] || {}));
            this.queueRender();
            // A film without a document: Kinopoisk names it, unless its bookmark does.
            const unknown = ids.filter(id => {
                const bookmark = this.bookmarks.get(id);
                return !films[id] && !(Model.titleOf(bookmark) && (bookmark.posterPath || bookmark.posterUrl));
            });
            if (unknown.length) await import('../../shared/services/KinopoiskService.js');
            for (let start = 0; start < unknown.length; start += KINOPOISK_PART) {
                const found = await firebaseManager.getKinopoiskService().getFilmCardsByIds(unknown.slice(start, start + KINOPOISK_PART));
                found.forEach(film => put(film.kinopoiskId, film));
            }
        } catch (error) {
            console.warn('Bookmarks: could not load films', error);
            // Without a name in the bookmark they are called by their number until the next try.
            ids.filter(id => !this.movies.get(id)?.name).forEach(id => {
                this.asked.delete(id);
                this.movies.set(id, { ...this.movies.get(id), at: 0 });
            });
            window.addEventListener('online', () => this.completeFilms(), { once: true });
        }
        this.queueRender();
        void this.keepFilms();
    }

    /** Keeps the cards for the next visit: those of the films on the lists. */
    async keepFilms() {
        const uid = this.account;
        if (!uid) return;
        // Until both lists are known, every card.
        const wanted = this.loaded.bookmarks && this.loaded.collections ? new Set(this.wantedIds()) : this.movies;
        try {
            await chrome.storage.local.set({ [filmsKey(uid)]: Object.fromEntries([...this.movies].filter(([id]) => wanted.has(id))) });
        } catch (error) {
            console.warn('Bookmarks: could not keep the films', error);
        }
    }

    applyProviderRatings(row, { kpRating, imdbRating }) {
        const id = row.dataset.movieId;
        const found = Object.fromEntries(Object.entries({ kpRating, imdbRating }).filter(([, score]) => score > 0));
        this.movies.set(id, { ...this.movies.get(id), ...found });
        // The backfill looks at the row again before it is redrawn.
        Object.assign(row.dataset, found);
        this.queueRender();
        clearTimeout(this.timers.films);
        this.timers.films = setTimeout(() => this.keepFilms(), 1000);
    }

    /** Film data for a new bookmark, from the item and the film's card. */
    movieData(id) {
        const key = String(id);
        const item = this.itemById.get(key);
        const film = this.movies.get(key);
        const bookmark = this.bookmarks.get(key);
        // Not the item's names: they are those of the interface's language, and a film nobody could name has its number there.
        const title = Model.titleOf(bookmark) || film?.name || '';
        if (!item && !title) return null;
        return {
            ...film,
            movieId: Number(id),
            name: title,
            movieTitle: title,
            alternativeName: film?.alternativeName || bookmark?.movieTitleOriginal || '',
            posterUrl: item?.poster || film?.posterUrl || '',
            year: item?.year || film?.year || null,
            genres: film?.genres || (item?.genre ? [item.genre] : []),
            type: film?.type || (item?.kind === 'series' ? 'tv-series' : 'movie')
        };
    }

    // ---------- progress, scores, the calendar ----------

    async loadProgress() {
        try {
            this.playerProgress = await this.progressService.getLocalProgress();
        } catch (error) {
            console.warn('Bookmarks: could not read watching progress', error);
        }
    }

    /** The Calendar's saved snapshot: new episodes and the next air date, nothing else. */
    async loadCalendar() {
        const userId = this.account;
        const events = await readCalendarEvents({ userId });
        if (userId === this.account) this.calendar = events.length ? { events, missedEpisodes, nextEvent } : null;
    }

    /**
     * Episode scores of the «Смотрю» series: a rated episode counts as watched, so «Продолжить»
     * and the new-episode counts start after it even when it was watched elsewhere. The service
     * asks for a series once.
     */
    async loadRatedEpisodes() {
        const { uid } = this;
        const series = [...this.bookmarks].filter(([id, bookmark]) => bookmark.status === 'watching'
            && Model.kindOf(bookmark, this.movies.get(id)) === 'series').map(([id]) => id);
        if (!uid || !series.length) return;
        const rated = await readRatedEpisodes(firebaseManager.getSeriesEpisodeRatingService(), uid, series);
        if (uid !== this.uid) return;
        this.ratedEpisodes = rated;
        this.queueRender();
    }

    /** The user's scores: `readCopies` draws the kept ones, and what the database or another tab has later comes here. */
    followRatings() {
        const { uid } = this;
        if (uid === this.scoresOwner) return;
        this.scoresOwner = uid;
        firebaseManager.getRatingService().followScores(uid, scores => {
            if (uid !== this.account) return;
            this.ratings = scores;
            this.queueRender();
        }, this.ratings).catch(error => {
            console.warn('Bookmarks: could not refresh the scores', error);
            if (uid === this.scoresOwner) this.scoresOwner = null; // «Повторить» asks again
        });
    }

    // ---------- items ----------

    /**
     * Items for every bookmark and every film of a collection, from the data as it is now. Only the
     * places wait: a card changed here stays under the cursor until a tab or an order is chosen.
     */
    rebuild() {
        const films = new Map(this.bookmarks);
        for (const id of this.wantedIds()) if (!films.has(id)) films.set(id, null);
        this.items = [...films].map(([id, bookmark]) => {
            const card = this.movies.get(id);
            const item = Model.toItem(id, bookmark, card, this.ratings.get(id), safePicture);
            // Until somebody answers, the place of a missing name is a grey line (bookmarks.css).
            if (!item.title && card) item.title = t('bookmarks.card.unknown', 'Фильм {id}', { id });
            if (bookmark) {
                if (!this.places.has(id)) this.places.set(id, item.updatedAt);
                item.updatedAt = this.places.get(id);
            }
            return item;
        });
        this.itemById = new Map(this.items.map(item => [item.id, item]));
        this.progress = withRatedEpisodes(this.playerProgress, this.ratedEpisodes);
        for (const id of this.state.selected) if (!this.bookmarks.has(id)) this.state.selected.delete(id);
    }

    bookmarkedItems() {
        return this.items.filter(item => item.inBookmarks);
    }

    // ---------- changes from actions ----------

    /**
     * The film's new status and heart. A film left with neither leaves the list; going back to
     * the state before the last change («Отменить», a failed write) brings that record back whole.
     */
    applyState(id, { status, isFavorite }) {
        const key = String(id);
        const current = this.bookmarks.get(key);
        const replaced = this.replaced.get(key);
        if (current) this.replaced.set(key, current);
        if (replaced && (replaced.status || null) === status && replaced.isFavorite === isFavorite) {
            this.bookmarks.set(key, replaced);
        } else if (status || isFavorite) {
            this.bookmarks.set(key, { ...(current || replaced || this.newBookmark(key)), status, isFavorite, updatedAt: Date.now() });
        } else {
            this.bookmarks.delete(key);
        }
        this.queueRender();
    }

    /** A bookmark for a film of a collection that has none yet. */
    newBookmark(id) {
        const data = this.movieData(id) || {};
        return {
            movieId: Number(id), movieTitle: data.movieTitle || '', posterPath: data.posterUrl || '',
            releaseYear: data.year || null, genres: data.genres || [], type: data.type || null, createdAt: Date.now()
        };
    }

    /** Waits for a change the screen already shows; when it was not saved, the screen goes back to what is stored. */
    async written(write) {
        this.writing += 1;
        try {
            await write;
            return true;
        } catch (error) {
            console.error('Bookmarks: the change was not saved', error);
            this.followLater();
            return false;
        } finally {
            this.writing -= 1;
        }
    }

    async confirmRemove(ids) {
        const title = ids.length === 1
            ? t('bookmarks.remove.one_title', 'Удалить «{title}» из закладок?', { title: this.itemById.get(String(ids[0]))?.title || '' })
            : plural('bookmarks.remove.many_title', ids.length, { one: 'Удалить {n} тайтл из закладок?', few: 'Удалить {n} тайтла из закладок?', many: 'Удалить {n} тайтлов из закладок?', other: 'Удалить {n} тайтла из закладок?' });
        return ConfirmDialog.confirm({
            title,
            message: t('bookmarks.remove.message', 'Оценки и коллекции останутся.'),
            confirmLabel: t('confirm_dialog.delete', 'Удалить'),
            danger: true
        });
    }

    // ---------- events ----------

    bindEvents() {
        this.el.search.addEventListener('input', () => {
            this.state.query = this.el.search.value;
            this.state.limit = Model.PAGE_SIZE;
            if (this.state.tab === 'collections') this.state.tab = 'all';
            this.render();
        });
        this.el.collSearch.addEventListener('input', () => {
            this.state.collQuery = this.el.collSearch.value;
            this.render();
        });
        this.el.sort.addEventListener('change', () => {
            this.state.sort = this.el.sort.value;
            this.openList();
        });
        this.el.collSort.addEventListener('change', () => {
            this.state.collSort = this.el.collSort.value;
            this.render();
        });
        this.el.random.addEventListener('click', () => this.openRandom());

        this.el.tabs.addEventListener('click', event => {
            const tab = event.target.closest('[data-tab]')?.dataset.tab;
            if (tab) this.setTab(tab);
        });
        this.el.tabs.addEventListener('keydown', event => this.onTabsKey(event));

        this.el.libBar.addEventListener('click', event => {
            const kind = event.target.closest('[data-kind]')?.dataset.kind;
            if (kind) {
                this.state.kind = kind;
                this.state.limit = Model.PAGE_SIZE;
                this.render();
                return;
            }
            const view = event.target.closest('[data-view]')?.dataset.view;
            if (view) {
                this.state.view = view;
                try { localStorage.setItem(VIEW_KEY, view); } catch { /* per-visit only */ }
                this.render();
            }
        });
        this.el.selectBtn.addEventListener('click', () => (this.state.selecting ? this.endSelection() : this.startSelection()));

        // Every other control carries data-bm-action.
        document.addEventListener('click', event => this.onAction(event));
        // In selection mode a click anywhere on a card selects it.
        this.el.page.addEventListener('click', event => {
            if (!this.state.selecting) return;
            const card = event.target.closest('[data-select-id]');
            if (!card || event.target.closest('[data-bm-action="menu"]')) return;
            event.preventDefault();
            event.stopPropagation();
            this.toggleSelected(card.dataset.selectId);
        }, true);
        this.el.page.addEventListener('keydown', event => {
            if (!this.state.selecting || (event.key !== ' ' && event.key !== 'Enter')) return;
            const card = event.target.closest('[data-select-id]');
            if (!card || event.target !== card) return;
            event.preventDefault();
            this.toggleSelected(card.dataset.selectId);
        });

        this.el.popover.addEventListener('toggle', event => {
            if (event.newState === 'closed') this.onPopoverClosed();
        });
        this.el.popover.addEventListener('input', event => {
            if (!event.target.matches('[data-popover-search]')) return;
            this.popover.query = event.target.value;
            this.renderPopover();
        });
        this.el.popover.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target.matches('[data-popover-search]')) {
                event.preventDefault();
                this.el.popover.querySelector('.bm-pick, .bm-pick-create')?.click();
            }
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && this.state.selecting && !this.popover.mode && !document.querySelector('dialog[open]')) {
                this.endSelection();
            }
        });
        // Between the shelf and an opened collection.
        window.addEventListener('popstate', () => {
            this.endSelection();
            Object.assign(this.state, { tab: 'all', collectionId: null }, Utils.returnToPlace().view);
            this.readAddress();
            this.render();
        });

        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) this.showMore();
        }, { rootMargin: '400px' });
        observer.observe(this.el.more);
        observer.observe(this.el.collMore);
    }

    onTabsKey(event) {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        const tabs = [...this.el.tabs.querySelectorAll('[role="tab"]')];
        const index = tabs.indexOf(document.activeElement);
        if (index < 0) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        tabs[next].focus();
        this.setTab(tabs[next].dataset.tab);
    }

    setTab(tab) {
        // A selection belongs to the list it was made in.
        if (tab !== this.state.tab) this.state.selected.clear();
        this.state.tab = tab;
        if (tab === 'collections') this.endSelection();
        this.writeAddress();
        this.openList();
    }

    /** Shows the chosen list from its beginning, the last changed first. */
    openList() {
        this.state.limit = Model.PAGE_SIZE;
        this.places.clear();
        this.rebuild();
        this.render();
    }

    /** The next portion of the list on screen. */
    showMore() {
        this.state[this.state.collectionId ? 'collLimit' : 'limit'] += Model.PAGE_SIZE;
        this.render();
    }

    async onAction(event) {
        const button = event.target.closest('[data-bm-action]');
        if (!button) return;
        const action = button.dataset.bmAction;
        const id = button.dataset.id || null;
        // A button opens its popover here, not by itself (see setAnchor).
        event.preventDefault();
        if (WRITES.has(action) && !this.uid && !await firebaseManager.getVisitor().catch(() => null)) {
            this.writeError();
            return;
        }
        switch (action) {
            case 'retry':
                this.failed = { bookmarks: false, collections: false };
                this.render();
                await (this.uid ? this.start() : this.connect());
                break;
            case 'new-collection': await this.createCollection(); break;
            case 'open-collection': this.openCollection(id); break;
            case 'close-collection': this.closeCollection(); break;
            case 'tab': this.setTab(button.dataset.tab); break;
            case 'more': this.showMore(); break;
            case 'menu': this.openPopover('item', button, id); break;
            case 'pick': this.openPopover('item', button, id, { focusSearch: true }); break;
            case 'pick-toggle': await this.toggleInCollection(id, this.popover.id); break;
            case 'pick-create': await this.createAndAdd(this.popover.id ? [this.popover.id] : [...this.state.selected], this.popover.query); break;
            case 'popover-close': this.el.popover.hidePopover(); break;
            case 'collection-menu': this.openPopover('collection', button, this.state.collectionId); break;
            case 'collection-edit': this.el.popover.hidePopover(); await this.editCollection(); break;
            case 'collection-delete': this.el.popover.hidePopover(); await this.deleteCollection(); break;
            case 'add-to-collection': this.openPopover('add', button, this.state.collectionId, { focusSearch: true }); break;
            case 'coll-add': await this.toggleInCollection(this.state.collectionId, id); break;
            case 'play': this.play(id, button.dataset.season, button.dataset.episode); break;
            case 'bulk-all': this.selectAll(); break;
            case 'bulk-status': this.openPopover('bulk-status', button); break;
            case 'bulk-set-status': this.el.popover.hidePopover(); await this.bulkStatus(button.dataset.status); break;
            case 'bulk-collection': this.openPopover('bulk-collection', button, null, { focusSearch: true }); break;
            case 'bulk-add': await this.bulkAddToCollection(id); break;
            case 'bulk-remove': await this.bulkRemove(); break;
            case 'bulk-done': this.endSelection(); break;
            default: break;
        }
    }

    // ---------- render ----------

    /** Draws the data as it is by the next frame, however many times it changes before that. */
    queueRender() {
        if (this.renderQueued) return;
        this.renderQueued = true;
        requestAnimationFrame(() => {
            this.renderQueued = false;
            this.rebuild();
            this.render();
        });
    }

    /** One of the page's screens: `loader`, `blank` (an explanation and an action), `shelf` or `collection`. */
    showScreen(name) {
        for (const screen of ['loader', 'blank', 'shelf', 'collection']) this.el[screen].hidden = screen !== name;
        if (name !== 'shelf') this.el.bulk.hidden = true;
    }

    render() {
        if (this.isGuest) return;
        this.renderScreen();
        this.syncPopover();
    }

    renderScreen() {
        if (!this.loaded.bookmarks) {
            if (this.failed.bookmarks) this.renderFailed();
            else this.showScreen('loader');
            return;
        }
        if (this.state.collectionId) {
            const collection = this.collections.find(entry => entry.id === this.state.collectionId);
            if (collection) {
                this.renderCollection(collection);
                return;
            }
            if (!this.loaded.collections && !this.failed.collections) {
                this.showScreen('loader');
                return;
            }
            if (this.loaded.collections) {
                this.state.collectionId = null;
                this.writeAddress();
            }
        }
        document.title = t('app.titles.bookmarks', 'Закладки — Сеанс');
        const bookmarked = this.bookmarkedItems();
        if (!bookmarked.length && !this.collections.length && this.loaded.collections) {
            this.renderEmpty();
            return;
        }
        this.showScreen('shelf');
        this.renderHeader(bookmarked);
        this.renderContinue();
        this.renderShelves();
        this.renderTabs(bookmarked);
        this.renderLibrary();
        this.renderBulk();
    }

    renderGuest() {
        this.showBlank(Utils.guestHtml('bookmarks.guest'));
        this.syncPopover();
    }

    /** The list was not read and this browser has no copy: never «пусто», it would look like lost data. */
    renderFailed() {
        this.renderBlank('WARNING',
            t('bookmarks.failed.title', 'Закладки не загрузились'),
            t('bookmarks.failed.text', 'Они на месте, но сервер не ответил. Проверьте интернет и попробуйте ещё раз.'),
            this.retryHtml('btn-primary'), 'error', 'role="alert"');
    }

    retryHtml(look = '') {
        return `<button type="button" class="btn ${look}" data-bm-action="retry" data-retry>${escapeHtml(t('bookmarks.failed.retry', 'Повторить'))}</button>`;
    }

    /** The mascot in the bar looks sad while an empty list is on screen (src/shared/mascot/Mascot.js). */
    renderEmpty() {
        this.renderBlank('BOOKMARK',
            t('bookmarks.empty.title', 'Здесь будут ваши фильмы и сериалы'),
            t('bookmarks.empty.text', 'Нажмите закладку на странице фильма: «Смотрю», «Буду смотреть» или «Просмотрено». Сериалы из «Смотрю» появятся наверху с кнопкой «Продолжить».'),
            `<a class="btn" href="../catalog/catalog.html">${escapeHtml(t('bookmarks.empty.catalog', 'Открыть каталог'))}</a>
             <button type="button" class="btn" data-bm-action="new-collection">${icon('PLUS')}${escapeHtml(t('bookmarks.collections.create', 'Создать коллекцию'))}</button>`,
            'empty', 'data-mascot-empty');
    }

    renderBlank(iconName, title, text, actions, kind = 'empty', attributes = '') {
        this.showBlank(`<div class="${kind}-state" ${attributes}>
                <span class="${kind}-state-icon">${window.Icons?.[iconName] || ''}</span>
                <h2 class="${kind}-state-title">${escapeHtml(title)}</h2>
                <p class="${kind}-state-text">${escapeHtml(text)}</p>
                <div class="empty-state-actions">${actions}</div>
            </div>`);
    }

    /** One card under the page's heading, in place of everything else. */
    showBlank(card) {
        this.showScreen('blank');
        repaint(this.el.blank, `<header class="page-header"><div class="page-header__body"><h1>${escapeHtml(t('bookmarks.title', 'Закладки'))}</h1></div></header>
            ${card}`);
    }

    renderHeader(bookmarked) {
        const counts = Model.countItems(bookmarked);
        this.el.random.hidden = counts.plan_to_watch === 0;
        // With the Фильмы/Сериалы chip on, the pick follows it; nothing of that kind disables it.
        const empty = counts.plan_to_watch > 0 && Model.randomPool(bookmarked, this.state.kind).length === 0;
        this.el.random.disabled = empty;
        if (empty) {
            this.el.random.title = this.state.kind === 'series'
                ? t('bookmarks.random_empty_series', 'В «Буду смотреть» нет сериалов')
                : t('bookmarks.random_empty_movie', 'В «Буду смотреть» нет фильмов');
        } else {
            this.el.random.removeAttribute('title');
        }
    }

    /** «15 тайтлов · 4 в процессе …» over the list: how much the tab and its filters found. */
    renderSummary(bookmarked, found) {
        const parts = [`<b>${escapeHtml(titlesCount(found))}</b>`];
        if (this.state.tab === 'all' && this.state.kind === 'all' && !this.state.query.trim()) {
            parts.push(escapeHtml(t('bookmarks.summary.watching', '{n} в процессе', { n: Model.countItems(bookmarked).watching })));
            const fresh = Model.totalNewEpisodes(bookmarked, this.progress, this.calendar);
            if (fresh > 0) parts.push(escapeHtml(plural('bookmarks.summary.new_episodes', fresh, { one: '{n} новая серия ждёт вас', few: '{n} новые серии ждут вас', many: '{n} новых серий ждут вас', other: '{n} новой серии ждут вас' })));
        }
        repaint(this.el.summary, parts.join(' · '));
    }

    renderContinue() {
        const cards = Model.continueCards(this.items, this.progress, this.calendar);
        const watchingCount = this.items.filter(item => item.inBookmarks && item.status === 'watching').length;
        this.el.continueSection.hidden = cards.length === 0;
        repaint(this.el.continueAll, watchingCount > cards.length
            ? `<button type="button" class="section-header__link" data-bm-action="tab" data-tab="watching">${escapeHtml(t('bookmarks.continue.all', 'Все «Смотрю» · {n}', { n: watchingCount }))}${icon('CHEVRON_RIGHT')}</button>`
            : '');
        repaint(this.el.continueList, cards.map(card => this.continueCardHtml(card)).join(''));
    }

    continueCardHtml(card) {
        const { item, progress, variant } = card;
        let where;
        let left;
        if (variant === 'movie' || (item.kind === 'movie')) {
            where = t('bookmarks.continue.movie', 'Фильм');
            left = card.leftMin > 0
                ? t('bookmarks.continue.left_min', 'осталось {n} мин', { n: card.leftMin })
                : (variant === 'fresh' ? t('bookmarks.continue.not_started', 'Не начато') : '');
        } else if (variant === 'fresh') {
            where = t('bookmarks.continue.not_started', 'Не начато');
            left = card.seasonEpisodes
                ? plural('bookmarks.continue.season_episodes', card.seasonEpisodes, { one: '{n} серия в сезоне', few: '{n} серии в сезоне', many: '{n} серий в сезоне', other: '{n} серии в сезоне' })
                : '';
        } else {
            where = t('bookmarks.continue.position', '{season} сезон · {episode} серия', { season: progress.season || 1, episode: progress.episode });
            left = variant === 'done'
                ? t('bookmarks.continue.season_done', 'Сезон досмотрен')
                : (card.leftMin > 0 ? t('bookmarks.continue.left_min', 'осталось {n} мин', { n: card.leftMin }) : '');
        }
        const next = item.kind === 'series' && card.next ? this.untilText(card.next.airDate) : '';
        const right = next ? t('bookmarks.continue.next', 'серия {when}', { when: next }) : '';
        const badge = card.newCount > 0
            ? `<span class="bm-mark">${escapeHtml(plural('bookmarks.continue.new', card.newCount, { one: '{n} новая серия', few: '{n} новые серии', many: '{n} новых серий', other: '{n} новой серии' }))}</span>`
            : '';
        const fresh = variant === 'fresh';
        const playLabel = fresh
            ? t('bookmarks.continue.start_aria', 'Начать «{title}»', { title: item.title })
            : t('bookmarks.continue.resume_aria', 'Продолжить «{title}»', { title: item.title });
        const target = Model.playTarget(card);
        const play = card.play
            ? `<button type="button" class="${fresh && item.kind === 'series' ? 'btn btn-sm btn-primary' : 'icon-btn'} on-media bm-play" data-bm-action="play" data-id="${escapeHtml(item.id)}"${target ? ` data-season="${target.season}" data-episode="${target.episode}"` : ''} aria-label="${escapeHtml(playLabel)}">${icon('PLAY')}${fresh && item.kind === 'series' ? `<span>${escapeHtml(t('bookmarks.continue.from_first', 'С 1 серии'))}</span>` : ''}</button>`
            : '';
        const art = item.backdrop || item.poster;
        return `<article class="bm-cont" data-key="cont-${escapeHtml(item.id)}">
            <div class="bm-cont__art card-media">
                ${art ? `<img src="${escapeHtml(Utils.pictureAt(art, 300))}" alt="" loading="lazy" decoding="async">` : `<span class="bm-cont__none">${icon('FILM', 28)}</span>`}
                ${badge}
                ${play}
            </div>
            <div class="bm-cont__body">
                <a class="bm-cont__title card-link" href="${detailsUrl(item.id)}" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</a>
                <span class="bm-cont__where">${escapeHtml(where)}</span>
                <div class="bm-bar" role="presentation"><i style="width:${Math.max(0, Math.min(100, card.pct))}%"></i></div>
                <div class="bm-cont__row">${[left, right].filter(Boolean).map(text => `<span>${escapeHtml(text)}</span>`).join('')}</div>
            </div>
        </article>`;
    }

    untilText(airDate) {
        const days = Model.daysUntil(airDate);
        if (days === null) return '';
        if (days <= 0) return t('bookmarks.until.today', 'сегодня');
        if (days === 1) return t('bookmarks.until.tomorrow', 'завтра');
        return plural('bookmarks.until.days', days, { one: 'через {n} день', few: 'через {n} дня', many: 'через {n} дней', other: 'через {n} дня' });
    }

    /** Opens the film page and its player; a series on the episode «Продолжить» names. */
    play(id, season, episode) {
        if (!id) return;
        const whole = value => /^\d+$/.test(String(value ?? ''));
        const episodePart = whole(season) && whole(episode) ? `&season=${season}&episode=${episode}` : '';
        window.location.href = `${detailsUrl(id)}&autoplay=true${episodePart}`;
    }

    renderShelves() {
        const show = this.state.tab !== 'collections';
        this.el.collectionsSection.hidden = !show;
        if (!show) return;
        const isFailed = !this.loaded.collections && this.failed.collections;
        const recent = Model.recentCollections(this.collections);
        const extra = this.collections.length - recent.length;
        repaint(this.el.collectionsAll, extra > 0
            ? `<button type="button" class="section-header__link" data-bm-action="tab" data-tab="collections">${escapeHtml(t('bookmarks.collections.all', 'Все коллекции · {n}', { n: this.collections.length }))}${icon('CHEVRON_RIGHT')}</button>`
            : '');
        repaint(this.el.shelves, isFailed ? this.collectionsFailedHtml() : recent.map(collection => this.shelfHtml(collection)).join('')
            + (extra > 0 ? `<button type="button" class="bm-shelf bm-shelf--all" data-key="all" data-bm-action="tab" data-tab="collections"><b>${escapeHtml(t('bookmarks.collections.more', 'ещё {n}', { n: extra }))}</b><span>${escapeHtml(t('bookmarks.collections.all_short', 'Все коллекции'))}</span></button>` : '')
            + `<button type="button" class="bm-shelf bm-shelf--add" data-key="new" data-bm-action="new-collection">${icon('PLUS')}<span>${escapeHtml(t('bookmarks.collections.new', 'Новая коллекция'))}</span></button>`);
    }

    collectionsFailedHtml() {
        return this.emptyListHtml('WARNING', t('bookmarks.failed.collections', 'Коллекции не загрузились'), this.retryHtml());
    }

    fanHtml(collection, limit = 3) {
        const posters = (collection.movieIds || [])
            .map(id => this.itemById.get(String(id)))
            .filter(Boolean)
            .slice(0, limit);
        if (!posters.length) return `<div class="bm-fan bm-fan--n0"><span class="bm-thumb bm-thumb--empty">${CollectionService.renderIconHtml(collection.icon, { size: 18 })}</span></div>`;
        return `<div class="bm-fan bm-fan--n${posters.length}">${posters.map(item => this.thumbHtml(item)).join('')}</div>`;
    }

    thumbHtml(item) {
        return item.poster
            ? `<span class="bm-thumb"><img src="${escapeHtml(Utils.pictureAt(item.poster, 56))}" alt="" loading="lazy" decoding="async"></span>`
            : `<span class="bm-thumb bm-thumb--none">${icon('FILM')}</span>`;
    }

    shelfHtml(collection) {
        const count = collection.movieIds?.length || 0;
        const size = count
            ? titlesCount(count)
            : t('bookmarks.collections.empty', 'пусто');
        return `<button type="button" class="bm-shelf" data-bm-action="open-collection" data-id="${escapeHtml(collection.id)}" data-key="shelf-${escapeHtml(collection.id)}" title="${escapeHtml(collection.name)}">
            ${this.fanHtml(collection)}
            <span class="bm-shelf__text"><b class="bm-clamp2">${escapeHtml(collection.name)}</b><span>${escapeHtml(size)}</span></span>
        </button>`;
    }

    renderTabs(bookmarked) {
        const counts = Model.countItems(bookmarked, this.collections.length);
        this.el.tabs.querySelectorAll('[data-tab]').forEach(tab => {
            const selected = tab.dataset.tab === this.state.tab;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            const count = tab.querySelector('[data-count]');
            if (count) count.textContent = String(counts[tab.dataset.tab] ?? 0);
        });
    }

    renderLibrary() {
        const collectionsTab = this.state.tab === 'collections';
        this.el.libBar.hidden = collectionsTab;
        this.el.collBar.hidden = !collectionsTab;
        if (collectionsTab) {
            this.el.more.hidden = true;
            this.renderAllCollections();
            return;
        }
        this.el.libBar.querySelectorAll('[data-kind]').forEach(chip => chip.setAttribute('aria-pressed', String(chip.dataset.kind === this.state.kind)));
        this.el.libBar.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === this.state.view)));
        this.el.selectBtn.setAttribute('aria-pressed', String(this.state.selecting));

        const items = this.libraryItems();
        const shown = items.slice(0, this.state.limit);
        this.renderSummary(this.bookmarkedItems(), items.length);
        const query = this.state.query.trim();
        if (!items.length) {
            repaint(this.el.list, query
                ? this.emptyListHtml('SEARCH', t('bookmarks.library.no_results', 'По запросу «{query}» ничего нет.', { query }))
                : this.emptyListHtml('BOOKMARK', t('bookmarks.library.empty_tab', 'В этой вкладке пока пусто.')));
        } else if (this.state.view === 'list') {
            this.renderList(this.el.list, this.tableHtml(), shown.map(item => this.rowHtml(item)), Math.ceil(window.innerHeight / 60));
        } else {
            this.renderCards(this.el.list, shown);
        }
        this.renderMore(this.el.more, shown.length, items.length);
    }

    /**
     * A long list: `frame` is what stands around its rows, with `data-rows` on their parent; `atOnce`
     * of new rows fill the window.
     */
    renderList(container, frame, rows, atOnce) {
        repaint(container, frame);
        repaintRows(container.querySelector('[data-rows]'), rows, Utils.isReturning ? Infinity : atOnce);
    }

    renderCards(container, items) {
        // A card with the gaps around it takes 170×330 or more.
        const atOnce = Math.ceil(window.innerWidth * window.innerHeight / 56_000);
        this.renderList(container, '<div class="bm-grid" data-rows></div>', items.map(item => this.cardHtml(item)), atOnce);
    }

    /** An empty tab or a search with no match: the shared empty state, one line. */
    emptyListHtml(iconName, title, actions = '') {
        return `<div class="empty-state empty-state--sm"><span class="empty-state-icon">${window.Icons?.[iconName] || ''}</span><h3 class="empty-state-title">${escapeHtml(title)}</h3>${actions ? `<div class="empty-state-actions">${actions}</div>` : ''}</div>`;
    }

    libraryItems() {
        const filtered = Model.filterItems(this.bookmarkedItems(), { tab: this.state.tab, kind: this.state.kind, query: this.state.query });
        return Model.sortItems(filtered, this.state.sort, i18n.currentLocale || 'ru');
    }

    renderMore(holder, shown, total) {
        holder.hidden = shown >= total;
        if (holder.hidden) return;
        repaint(holder, `<span>${escapeHtml(t('bookmarks.library.shown', 'Показано {shown} из {total}', { shown, total }))}</span>
            <button type="button" class="btn btn-sm" data-bm-action="more">${escapeHtml(t('bookmarks.library.show_more', 'Показать ещё'))}</button>`);
    }

    renderAllCollections() {
        const list = Model.sortCollections(this.collections, this.state.collSort, this.state.collQuery, i18n.currentLocale || 'ru');
        repaint(this.el.collCount, `<b>${escapeHtml(plural('bookmarks.collections.count', list.length, { one: '{n} коллекция', few: '{n} коллекции', many: '{n} коллекций', other: '{n} коллекции' }))}</b>`);
        const query = this.state.collQuery.trim();
        if (list.length) this.renderList(this.el.list, '<div class="bm-shelves" data-rows></div>', list.map(collection => this.shelfHtml(collection)));
        else if (!this.loaded.collections && this.failed.collections) repaint(this.el.list, this.collectionsFailedHtml());
        else {
            repaint(this.el.list, this.emptyListHtml('FOLDER', this.collections.length && query
                ? t('bookmarks.collections.not_found', 'Коллекции «{query}» нет.', { query })
                : t('bookmarks.collections.none', 'Коллекций пока нет.')));
        }
    }

    kindLabel(item) {
        return item.kind === 'series' ? t('bookmarks.kind.one_series', 'сериал') : t('bookmarks.kind.one_movie', 'фильм');
    }

    statusLabel(status) {
        return t(`bookmarks.tabs.${status}`, STATUS_FALLBACK[status] || '');
    }

    /** The line under a card: a known release for «Буду смотреть», else year, kind, genre. */
    subLine(item) {
        if (item.status === 'plan_to_watch' && this.calendar) {
            let next;
            try { next = this.calendar.nextEvent(this.calendar.events, item.movieId); } catch { next = null; }
            const when = next ? this.untilText(next.airDate) : '';
            if (when) {
                return item.kind === 'movie'
                    ? t('bookmarks.card.release', 'выходит {when}', { when })
                    : t('bookmarks.card.new_season', 'новый сезон {when}', { when });
            }
        }
        return [item.year, this.kindLabel(item), Utils.genreName(item.genre)].filter(Boolean).join(' · ');
    }

    progressText(item) {
        const progress = this.progress[item.id] || this.progress[item.movieId];
        if (item.kind === 'movie') {
            const { leftMin, finished } = Model.progressShare(progress, item);
            if (finished) return t('bookmarks.card.finished', 'досмотрено');
            return leftMin > 0 ? t('bookmarks.continue.left_min', 'осталось {n} мин', { n: leftMin }) : t('bookmarks.card.not_started', 'не начато');
        }
        if (!progress?.episode) return t('bookmarks.card.not_started', 'не начато');
        return t('bookmarks.continue.position', '{season} сезон · {episode} серия', { season: progress.season || 1, episode: progress.episode });
    }

    cardHtml(item) {
        const id = escapeHtml(item.id);
        const title = escapeHtml(item.title);
        const selected = this.state.selected.has(item.id);
        const progress = this.progress[item.id] || this.progress[item.movieId];
        let overlay = '';
        if (item.status === 'watching') {
            const { pct } = Model.progressShare(progress, item);
            overlay = `<div class="bm-card__prog"><span>${escapeHtml(this.progressText(item))}</span><div class="bm-bar bm-bar--light"><i style="width:${pct}%"></i></div></div>`;
        } else if (item.myRating) {
            overlay = `<span class="bm-mark bm-card__mine" title="${escapeHtml(t('bookmarks.card.my_rating', 'Моя оценка'))}">${icon('STAR', 12)}${escapeHtml(t('bookmarks.card.my_rating_short', 'Вы {n}', { n: item.myRating }))}</span>`;
        }
        const label = item.status ? this.statusLabel(item.status) : '';
        const fav = item.isFavorite
            ? `<span class="bm-card__fav" title="${escapeHtml(t('bookmarks.tabs.favorite', 'Избранное'))}">${icon('HEART_FILLED', 12)}</span>`
            : '';
        const notBookmarked = escapeHtml(t('bookmarks.card.not_bookmarked', 'не в закладках'));
        const status = item.status
            ? `<span class="bm-card__status" title="${escapeHtml(label)}">${icon(STATUS_ICON[item.status], 12)}<span class="sr-only">${escapeHtml(label)}</span></span>`
            : '';
        const badge = item.inBookmarks
            ? `<span class="bm-mark">${status}${fav}</span>`
            : `<span class="bm-mark bm-card__nobm"><span title="${notBookmarked}">${notBookmarked}</span></span>`;
        const inCollections = Model.collectionsOf(this.collections, item.id).length > 0;
        const poster = item.poster
            ? `<img src="${escapeHtml(Utils.pictureAt(item.poster, POSTER_WIDTH))}" alt="" loading="lazy" decoding="async">`
            : `<span class="bm-poster__none">${icon('FILM', 20)}<span>${title}</span></span>`;
        const selectAttrs = this.state.selecting
            ? ` data-select-id="${id}" tabindex="0" role="checkbox" aria-checked="${selected}" aria-label="${title}"`
            : '';
        return `<article class="bm-card${selected ? ' is-selected' : ''}" data-key="card-${id}"${selectAttrs}>
            <div class="bm-card__media card-media">
                <div class="bm-poster" aria-hidden="true">${poster}</div>
                ${badge}${overlay}
                <div class="bm-quick bm-actions" role="group" aria-label="${escapeHtml(t('bookmarks.card.quick', 'Быстрые действия'))}">
                    ${this.quickButtonsHtml(item, inCollections)}
                </div>
                ${this.state.selecting
                    ? `<span class="bm-card__check" aria-hidden="true">${selected ? icon('CHECK') : ''}</span>`
                    : `<button type="button" class="icon-btn icon-btn--sm on-media bm-card__more" data-bm-action="menu" data-id="${id}" aria-haspopup="dialog" aria-label="${escapeHtml(t('bookmarks.card.actions', 'Действия: {title}', { title: item.title }))}">${icon('MORE_VERTICAL')}</button>`}
            </div>
            <a class="bm-card__title card-link" href="${detailsUrl(item.id)}" title="${title}">${title}</a>
            <span class="bm-card__sub">${escapeHtml(this.subLine(item))}</span>
        </article>`;
    }

    quickButtonsHtml(item, inCollections, { picker = true } = {}) {
        const id = escapeHtml(item.id);
        const statuses = Model.STATUSES.map(status => {
            const on = item.status === status;
            const label = this.statusLabel(status);
            return `<button type="button" data-action="${STATUS_ACTION[status]}" data-movie-id="${id}" aria-pressed="${on}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(STATUS_ICON[status])}</button>`;
        }).join('');
        const favLabel = t('bookmarks.tabs.favorite', 'Избранное');
        const pickLabel = escapeHtml(t('bookmarks.card.to_collection', 'В коллекцию'));
        const pick = picker
            ? `<button type="button" data-key="pick"${inCollections ? ' class="is-on"' : ''} data-bm-action="pick" data-id="${id}" aria-haspopup="dialog" title="${pickLabel}" aria-label="${pickLabel}">${icon('FOLDER')}</button>`
            : '';
        return `${statuses}
            <button type="button" data-press="lively" data-action="toggle-favorite" data-movie-id="${id}" aria-pressed="${item.isFavorite}" title="${escapeHtml(favLabel)}" aria-label="${escapeHtml(favLabel)}">${icon(item.isFavorite ? 'HEART_FILLED' : 'HEART')}</button>
            ${pick}`;
    }

    tableHtml() {
        const head = [
            t('bookmarks.table.title', 'Название'), t('bookmarks.table.status', 'Статус'), t('bookmarks.table.progress', 'Прогресс / оценка'),
            t('bookmarks.table.kp', 'Кинопоиск'), t('bookmarks.table.length', 'Длительность'), t('bookmarks.table.collections', 'Коллекции')
        ].map(label => `<th scope="col">${escapeHtml(label)}</th>`).join('');
        return `<div class="bm-table-wrap"><table class="bm-table"><thead><tr>${head}<th scope="col"><span class="sr-only">${escapeHtml(t('bookmarks.table.actions', 'Действия'))}</span></th></tr></thead><tbody data-rows></tbody></table></div>`;
    }

    rowHtml(item) {
        const id = escapeHtml(item.id);
        const selected = this.state.selected.has(item.id);
        const collections = Model.collectionsOf(this.collections, item.id);
        const status = item.status
            ? `${icon(STATUS_ICON[item.status])}${escapeHtml(this.statusLabel(item.status))}`
            : '';
        const fav = item.isFavorite ? `${icon('HEART_FILLED')}<span class="sr-only">${escapeHtml(t('bookmarks.tabs.favorite', 'Избранное'))}</span>` : '';
        let progress = '—';
        if (item.status === 'watching') {
            const record = this.progress[item.id] || this.progress[item.movieId];
            const { pct } = Model.progressShare(record, item);
            progress = item.kind === 'movie'
                ? `${pct}%`
                : (record?.episode ? `${record.season || 1}×${String(record.episode).padStart(2, '0')} · ${pct}%` : t('bookmarks.card.not_started', 'не начато'));
        } else if (item.myRating) {
            progress = t('bookmarks.table.my_rating', 'Моя оценка {n}', { n: item.myRating });
        }
        const length = item.kind === 'movie' && item.length ? t('bookmarks.table.minutes', '{n} мин', { n: item.length }) : '—';
        const collectionText = collections.length
            ? (collections.length > 1
                ? t('bookmarks.table.collections_more', '{name} и ещё {n}', { name: collections[0].name, n: collections.length - 1 })
                : collections[0].name)
            : '—';
        const selectAttrs = this.state.selecting ? ` data-select-id="${id}" tabindex="0" role="checkbox" aria-checked="${selected}" aria-label="${escapeHtml(item.title)}"` : '';
        return `<tr class="${selected ? 'is-selected' : ''}" data-key="row-${id}" data-kp-card data-movie-id="${id}" data-kp-rating="${item.kp || ''}" data-imdb-rating="${item.imdb || ''}" data-media-type="${item.kind === 'series' ? 'tv' : 'movie'}"${selectAttrs}>
            <td><div class="bm-tt">${this.thumbHtml(item)}<div><a href="${detailsUrl(item.id)}"><b>${escapeHtml(item.title)}</b></a><span>${escapeHtml([item.original, item.year, this.kindLabel(item)].filter(Boolean).join(' · '))}</span></div></div></td>
            <td><span class="bm-status">${[status, fav].filter(Boolean).join(' · ') || '—'}</span></td>
            <td class="bm-num">${escapeHtml(progress)}</td>
            <td class="bm-num">${item.kp ? Utils.formatDecimal(item.kp) : '—'}</td>
            <td class="bm-num">${escapeHtml(length)}</td>
            <td class="bm-muted">${escapeHtml(collectionText)}</td>
            <td><button type="button" class="icon-btn icon-btn--sm" data-bm-action="menu" data-id="${id}" aria-haspopup="dialog" aria-label="${escapeHtml(t('bookmarks.card.actions', 'Действия: {title}', { title: item.title }))}">${icon('MORE')}</button></td>
        </tr>`;
    }

    // ---------- open collection ----------

    openCollection(id) {
        if (!id) return;
        this.endSelection();
        this.state.collectionId = id;
        this.state.collLimit = Model.PAGE_SIZE;
        this.writeAddress(true);
        this.render();
        window.scrollTo({ top: 0 });
        this.el.collTitle.focus();
    }

    closeCollection() {
        // Opened from the shelf: back to where it was.
        if (history.state?.fromShelf) {
            history.back();
            return;
        }
        this.state.collectionId = null;
        this.writeAddress();
        this.render();
        window.scrollTo({ top: 0 });
    }

    renderCollection(collection) {
        this.showScreen('collection');
        const items = (collection.movieIds || []).map(id => this.itemById.get(String(id))).filter(Boolean);
        const watched = items.filter(item => item.status === 'watched').length;
        const outside = items.filter(item => !item.inBookmarks).length;
        repaint(this.el.collFan, this.fanHtml(collection));
        this.el.collTitle.textContent = collection.name;
        document.title = `${collection.name} — ${t('app.name', 'Сеанс')}`;
        const parts = [
            titlesCount(items.length),
            t('bookmarks.collection.watched', '{n} просмотрено', { n: watched })
        ];
        if (outside) parts.push(t('bookmarks.collection.outside', '{n} не в закладках', { n: outside }));
        this.el.collSummary.textContent = parts.join(' · ');
        const shown = items.slice(0, this.state.collLimit);
        if (items.length) this.renderCards(this.el.collList, shown);
        else {
            repaint(this.el.collList, `<div class="empty-state" data-mascot-empty><span class="empty-state-icon">${window.Icons?.FOLDER || ''}</span>
                <h2 class="empty-state-title">${escapeHtml(t('bookmarks.collection.empty_title', 'Коллекция пуста'))}</h2>
                <p class="empty-state-text">${escapeHtml(t('bookmarks.collection.empty_text', 'Добавьте фильмы кнопкой выше или через «В коллекцию» на любой карточке.'))}</p></div>`);
        }
        this.renderMore(this.el.collMore, shown.length, items.length);
    }

    async createCollection() {
        if (!await openCollectionModal({ collectionService: this.collectionService, t })) return;
        Utils.showToast(t('bookmarks.toast.collection_created', 'Коллекция создана'), 'success');
        await this.followCopies();
    }

    async editCollection() {
        const collection = this.collections.find(entry => entry.id === this.state.collectionId);
        if (!collection) return;
        if (!await openCollectionModal({ collection, collectionService: this.collectionService, t })) return;
        Utils.showToast(t('bookmarks.toast.collection_saved', 'Коллекция сохранена'), 'success');
        await this.followCopies();
    }

    async deleteCollection() {
        const { collectionId } = this.state;
        const collection = this.collections.find(entry => entry.id === collectionId);
        if (!collection) return;
        const confirmed = await ConfirmDialog.confirm({
            title: t('confirm_dialog.delete_collection_title', 'Удалить коллекцию «{name}»?').replace('{name}', collection.name || ''),
            message: t('confirm_dialog.delete_collection_message', 'Фильмы останутся в закладках.'),
            confirmLabel: t('confirm_dialog.delete', 'Удалить'),
            danger: true
        });
        if (!confirmed) return;
        try {
            await this.collectionService.deleteCollection(collectionId);
        } catch (error) {
            console.error('Bookmarks: could not delete the collection', error);
            this.collectionError();
            return;
        }
        Utils.showToast(t('bookmarks.toast.collection_deleted', 'Коллекция удалена'), 'success');
        this.collections = this.collections.filter(entry => entry.id !== collectionId);
        if (this.state.collectionId === collectionId) this.closeCollection();
    }

    collectionError() {
        Utils.showToast(t('bookmarks.toast.collection_error', 'Не удалось изменить коллекцию'), 'error');
    }

    writeError() {
        Utils.showToast(t('bookmarks.toast.write_error', 'Не удалось сохранить: всё осталось как было'), 'error');
    }

    // ---------- films of a collection ----------

    /** Shows films in a collection or out of it. */
    putInCollection(collectionId, movieIds, inCollection) {
        const films = new Set(movieIds.map(Number));
        this.collections = this.collections.map(collection => {
            if (collection.id !== collectionId) return collection;
            const others = (collection.movieIds || []).map(Number).filter(id => inCollection || !films.has(id));
            return { ...collection, movieIds: inCollection ? [...new Set([...others, ...films])] : others, updatedAt: Date.now() };
        });
        this.queueRender();
    }

    async toggleInCollection(collectionId, movieId) {
        const collection = this.collections.find(entry => entry.id === collectionId);
        if (!collection || !movieId) return;
        const inCollection = !Model.inCollection(collection, movieId);
        this.putInCollection(collectionId, [movieId], inCollection);
        const write = this.favoriteService.writeInCollection(this.uid, collectionId, Number(movieId), inCollection);
        if (!await this.written(write)) this.collectionError();
    }

    async createAndAdd(movieIds, name) {
        if (this.creating) return;
        this.creating = true;
        this.renderPopover();
        try {
            const created = await this.collectionService.createCollection(name.trim());
            this.popover.query = '';
            this.collections = [...this.collections.filter(entry => entry.id !== created.id), created];
            this.putInCollection(created.id, movieIds, true);
            void this.writeMany(movieIds, { method: 'setInCollection', value: { collectionId: created.id, inCollection: true } },
                t('bookmarks.toast.collection_created', 'Коллекция создана'));
        } catch (error) {
            if (/already exists/i.test(error?.message || '')) Utils.showToast(t('bookmarks.collection_modal.duplicate', 'Коллекция с таким названием уже есть'), 'error');
            else {
                console.error('Bookmarks: could not create the collection', error);
                this.collectionError();
            }
        } finally {
            this.creating = false;
            this.queueRender();
        }
    }

    // ---------- popover ----------

    openPopover(mode, anchor, id = null, { focusSearch = false } = {}) {
        const { popover } = this.el;
        const isOpen = this.popover.mode === mode && this.popover.anchor === anchor;
        popover.hidePopover();
        if (isOpen) return;
        popover.replaceChildren();
        this.popover = {
            mode, id, anchor, query: '',
            // While the list is open its rows stay where they are, those just added too.
            order: Model.pickerOrder(this.collections, id),
            had: new Set(this.collections.find(collection => collection.id === id)?.movieIds?.map(String))
        };
        this.setAnchor(anchor);
        this.renderPopover();
        popover.showPopover();
        popover.querySelector(focusSearch ? '[data-popover-search]' : 'button, input')?.focus();
    }

    /**
     * The popover stands at this button (`.bm-anchor` in bookmarks.css) and belongs to it: a press on
     * it does not count as one outside, so it can close the popover.
     */
    setAnchor(anchor) {
        for (const old of document.querySelectorAll('.bm-anchor')) {
            if (old === anchor) continue;
            // The closed popover keeps its place at the button while it leaves.
            if (anchor) old.classList.remove('bm-anchor');
            old.removeAttribute('aria-expanded');
            old.popoverTargetElement = null;
        }
        if (!anchor) return;
        anchor.classList.add('bm-anchor');
        anchor.setAttribute('aria-expanded', 'true');
        anchor.popoverTargetElement = this.el.popover;
    }

    /** After a render: a redrawn button gets its marks back; the popover of one that is gone closes. */
    syncPopover() {
        const { mode, anchor } = this.popover;
        if (!mode) return;
        if (!anchor.checkVisibility()) {
            this.el.popover.hidePopover();
            return;
        }
        this.setAnchor(anchor);
        this.renderPopover();
    }

    onPopoverClosed() {
        this.setAnchor(null);
        this.popover = { mode: null };
    }

    renderPopover() {
        const { popover } = this.el;
        const { mode, id } = this.popover;
        const item = this.itemById.get(id);
        const [label, html] = {
            item: () => [t('bookmarks.picker.label', 'Действия и коллекции: {title}', { title: item?.title || '' }), item ? this.itemPopoverHtml(item) : ''],
            add: () => [t('bookmarks.collection.add', 'Добавить'), this.addPopoverHtml(id)],
            collection: () => [t('bookmarks.collection.menu', 'Переименовать, иконка, удалить'), this.collectionMenuHtml()],
            'bulk-status': () => [t('bookmarks.select.status', 'Перенести в статус'), this.bulkStatusHtml()],
            'bulk-collection': () => [t('bookmarks.select.collection', 'В коллекцию'), this.bulkCollectionHtml()]
        }[mode]();
        const isMenu = mode === 'collection' || mode === 'bulk-status';
        popover.setAttribute('role', isMenu ? 'menu' : 'dialog');
        // The arrows move between the items of a menu.
        if (isMenu) popover.setAttribute('focusgroup', 'menu nomemory');
        else popover.removeAttribute('focusgroup');
        popover.setAttribute('aria-label', label);
        popover.classList.toggle('bm-popover--menu', isMenu);
        repaint(popover, html);
    }

    /** A list to choose from: search, rows, «Создать …» and a line with «Готово». */
    pickerHtml({ placeholder, rows, hint, canCreate = false }) {
        const { query } = this.popover;
        const nothing = query.trim() || this.collections.length
            ? t('bookmarks.picker.nothing', 'Ничего не найдено') : t('bookmarks.collections.none', 'Коллекций пока нет.');
        return `<label class="field-box field-box--sm">
                ${icon('SEARCH')}
                <input type="search" data-popover-search autocomplete="off" value="${escapeHtml(query)}" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}">
            </label>
            <div class="bm-pick-list">${rows.join('') || `<span class="bm-pick__none">${escapeHtml(nothing)}</span>`}</div>
            ${canCreate ? `<button type="button" class="btn btn-sm bm-pick-create" data-bm-action="pick-create"${this.creating ? ' disabled' : ''}>${icon('PLUS')}${escapeHtml(t('bookmarks.picker.create', 'Создать «{name}»', { name: query.trim() }))}</button>` : ''}
            <div class="bm-pop__foot"><span>${escapeHtml(hint)}</span><button type="button" class="btn btn-sm" data-bm-action="popover-close">${escapeHtml(t('bookmarks.picker.done', 'Готово'))}</button></div>`;
    }

    /** A row of such a list; `on` is true, false or, for several films, 'mixed'. */
    pickHtml(action, id, name, count, on, { thumb = '', attributes = `role="checkbox" aria-checked="${on}"` } = {}) {
        const key = escapeHtml(id);
        return `<button type="button" class="bm-pick${on === true ? ' is-on' : ''}" data-key="${key}" data-bm-action="${action}" data-id="${key}" ${attributes}>
                <span class="bm-pick__box">${on === true ? icon('CHECK') : on ? icon('MINUS') : ''}</span>${thumb}<span class="bm-pick__name">${escapeHtml(name)}</span><span class="bm-pick__count">${escapeHtml(count)}</span>
            </button>`;
    }

    itemPopoverHtml(item) {
        const { list, canCreate } = Model.pickerList(this.collections, this.popover.query, this.popover.order);
        const holding = Model.collectionsOf(this.collections, item.id).length;
        return `<div class="bm-pop__head"><b class="bm-clamp2">${escapeHtml(item.title)}</b></div>
            <div class="bm-pop__statuses bm-actions" role="group" aria-label="${escapeHtml(t('bookmarks.tabs.label', 'Статус'))}">${this.quickButtonsHtml(item, false, { picker: false })}</div>
            ${this.pickerHtml({
                placeholder: t('bookmarks.picker.search', 'Найти или создать коллекцию'),
                rows: list.map(collection => this.pickHtml('pick-toggle', collection.id, collection.name, collection.movieIds?.length || 0,
                    Model.inCollection(collection, item.id))),
                hint: holding
                    ? plural('bookmarks.picker.in', holding, { one: 'В {n} коллекции', few: 'В {n} коллекциях', many: 'В {n} коллекциях', other: 'В {n} коллекциях' })
                    : t('bookmarks.picker.in_none', 'Ни в одной коллекции'),
                canCreate
            })}`;
    }

    collectionMenuHtml() {
        return `<button type="button" class="menu-item" role="menuitem" data-bm-action="collection-edit">${icon('EDIT')}${escapeHtml(t('bookmarks.collection.edit', 'Переименовать и сменить иконку'))}</button>
            <button type="button" class="menu-item delete-item" role="menuitem" data-bm-action="collection-delete">${icon('TRASH')}${escapeHtml(t('bookmarks.collection.delete', 'Удалить коллекцию'))}</button>`;
    }

    /** Bookmarks that are not in the opened collection, and those added since the list was opened. */
    addPopoverHtml(collectionId) {
        const collection = this.collections.find(entry => entry.id === collectionId);
        const films = Model.filterItems(this.bookmarkedItems(), { query: this.popover.query }).filter(item => !this.popover.had.has(item.id));
        return this.pickerHtml({
            placeholder: t('bookmarks.collection.add_search', 'Найти в закладках'),
            rows: Model.sortItems(films, 'activity').slice(0, 40).map(item => this.pickHtml('coll-add', item.id, item.title, item.year || '',
                Model.inCollection(collection, item.id), { thumb: this.thumbHtml(item) })),
            hint: t('bookmarks.collection.add_hint', 'Из ваших закладок')
        });
    }

    bulkStatusHtml() {
        return Model.STATUSES.map(status => `<button type="button" class="menu-item" role="menuitem" data-bm-action="bulk-set-status" data-status="${status}">${icon(STATUS_ICON[status])}${escapeHtml(this.statusLabel(status))}</button>`).join('');
    }

    bulkCollectionHtml() {
        const { list, canCreate } = Model.pickerList(this.collections, this.popover.query, this.popover.order);
        const selected = [...this.state.selected];
        return this.pickerHtml({
            placeholder: t('bookmarks.picker.search', 'Найти или создать коллекцию'),
            rows: list.map(collection => {
                const holding = selected.filter(id => Model.inCollection(collection, id)).length;
                return this.pickHtml('bulk-add', collection.id, collection.name, collection.movieIds?.length || 0,
                    holding === selected.length || (holding ? 'mixed' : false), { attributes: '' });
            }),
            hint: t('bookmarks.select.add_hint', 'Добавит все выбранные'),
            canCreate
        });
    }

    // ---------- selection ----------

    startSelection() {
        this.state.selecting = true;
        this.state.selected.clear();
        document.body.classList.add('bm-selecting');
        this.render();
    }

    endSelection() {
        if (!this.state.selecting) return;
        this.state.selecting = false;
        this.state.selected.clear();
        document.body.classList.remove('bm-selecting');
        this.el.bulk.hidden = true;
        this.queueRender();
    }

    toggleSelected(id) {
        if (this.state.selected.has(id)) this.state.selected.delete(id);
        else this.state.selected.add(id);
        this.render();
    }

    selectAll() {
        const items = this.libraryItems();
        const allSelected = items.every(item => this.state.selected.has(item.id));
        if (allSelected) this.state.selected.clear();
        else items.forEach(item => this.state.selected.add(item.id));
        this.render();
    }

    renderBulk() {
        const { bulk } = this.el;
        bulk.hidden = !this.state.selecting || this.state.tab === 'collections';
        if (bulk.hidden) return;
        const count = this.state.selected.size;
        this.el.bulkCount.textContent = t('bookmarks.select.count', 'Выбрано {n}', { n: count });
        bulk.querySelectorAll('[data-bm-action="bulk-status"], [data-bm-action="bulk-collection"], [data-bm-action="bulk-remove"]').forEach(button => { button.disabled = count === 0; });
    }

    /**
     * One change of many films: the screen shows it already, the toast can undo it.
     * @param {string[]} movieIds
     * @param {Object} step - `{ method, value }` of FavoriteService.write()
     * @param {string} message
     * @param {Object} [undo] - `{ show, step }`: `show()` puts the screen back
     * @param {Object} [undoes] - the change such an undo takes back
     */
    async writeMany(movieIds, step, message, undo = null, undoes = null) {
        const { uid } = this;
        const change = { id: crypto.randomUUID(), done: null, answer: undefined };
        const toast = Utils.showToast(message, 'success', undefined, undo ? {
            actionLabel: t('confirm_dialog.undo', 'Отменить'),
            onAction: () => {
                if (uid !== this.uid) return;
                undo.show();
                void this.writeMany(movieIds, undo.step, t('movie_card.toast.undone', 'Отменено'), null, change);
            }
        } : {});
        const write = this.favoriteService.write(uid, {
            id: change.id, queue: 'many', movieIds: movieIds.map(Number), value: undoes?.answer, ...step, undoes: undoes?.id
        }, async next => {
            await undoes?.done;
            // A change that was not written has nothing to put back.
            if (undoes && !undoes.answer) return false;
            next.value ??= undoes?.answer;
            return true;
        });
        change.done = this.written(write.then(answer => { change.answer = answer || true; }));
        if (await change.done) return;
        toast.dismiss();
        this.writeError();
    }

    /** Gives bookmarks another status, or takes them off the list (`changes` is null). */
    changeBookmarks(movieIds, changes, message) {
        const show = bookmarks => {
            for (const [id, bookmark] of bookmarks) {
                if (bookmark) this.bookmarks.set(id, bookmark);
                else this.bookmarks.delete(id);
            }
            this.queueRender();
        };
        const before = movieIds.map(id => [id, this.bookmarks.get(id)]);
        show(before.map(([id, bookmark]) => [id, changes && { ...bookmark, ...changes, updatedAt: Date.now() }]));
        return this.writeMany(movieIds, { method: 'changeMany', value: changes }, message,
            { show: () => show(before), step: { method: 'restoreMany' } });
    }

    async bulkStatus(status) {
        const { selected } = this.state;
        const films = [...selected].filter(id => this.bookmarks.get(id)?.status !== status);
        const message = t('bookmarks.toast.bulk_moved', 'Перенесено: {n}', { n: selected.size });
        if (!films.length) {
            Utils.showToast(message, 'success');
            return;
        }
        const written = this.changeBookmarks(films, { status }, message);
        // Moved out of the tab: no longer among what the list shows as selected.
        this.rebuild();
        const shown = new Set(this.libraryItems().map(item => item.id));
        films.filter(id => !shown.has(id)).forEach(id => selected.delete(id));
        await written;
    }

    async bulkAddToCollection(collectionId) {
        const collection = this.collections.find(entry => entry.id === collectionId);
        if (!collection) return;
        const films = [...this.state.selected].filter(id => !Model.inCollection(collection, id));
        const message = t('bookmarks.toast.bulk_added', 'Добавлено в «{name}»', { name: collection.name });
        if (!films.length) {
            Utils.showToast(message, 'success');
            return;
        }
        const step = inCollection => ({ method: 'setInCollection', value: { collectionId, inCollection } });
        this.putInCollection(collectionId, films, true);
        await this.writeMany(films, step(true), message, { show: () => this.putInCollection(collectionId, films, false), step: step(false) });
    }

    async bulkRemove() {
        const films = [...this.state.selected];
        if (!films.length || !(await this.confirmRemove(films))) return;
        await this.changeBookmarks(films, null, t('bookmarks.toast.bulk_removed', 'Удалено: {n}', { n: films.length }));
    }

    // ---------- «Что посмотреть?» ----------

    openRandom() {
        let last = null;
        try { last = sessionStorage.getItem(RANDOM_LAST_KEY); } catch { /* no repeat check */ }
        const pick = Model.pickRandom(this.items, { kind: this.state.kind, exclude: last });
        if (!pick) return;
        try { sessionStorage.setItem(RANDOM_LAST_KEY, pick.id); } catch { /* per click only */ }
        // Same tab, like a card link.
        window.location.href = detailsUrl(pick.id);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const page = new BookmarksPage();
    window.bookmarksPage = page;
    page.init().catch(error => {
        console.error('Bookmarks: the page could not start', error);
        page.el?.loader && (page.el.loader.hidden = true);
    });
});

export { BookmarksPage };
