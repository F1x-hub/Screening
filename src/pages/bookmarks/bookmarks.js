import { i18n } from '../../shared/i18n/I18n.js';
import * as Model from './bookmarksModel.js';
import { openCollectionModal } from './collectionModal.js';
import { readCalendarEvents, readRatedEpisodes, missedEpisodes, nextEvent, withRatedEpisodes } from '../../shared/utils/CalendarProgress.js';

/**
 * «Закладки»: header with a summary and search, «Продолжить» (the last of «Смотрю»), recent
 * collections, and the library (status tabs, film/series chips, sort, posters or a table,
 * portions of 48, selection with bulk actions). An open collection is its own screen.
 *
 * Data: bookmarks from FavoriteService (cached in `bookmarks_cache_{uid}`), collections from
 * CollectionService (`collections_cache_{uid}`), both for 7 days; card data from the movie
 * cache; watching progress from ProgressService; the user's scores from RatingService; new
 * episodes and the next air date from the Calendar's saved snapshot (CalendarProgress.js, no
 * TMDB requests of its own). Rules live in bookmarksModel.js.
 */

const DETAILS_URL = '../movie-details/movie-details.html';
const BOOKMARKS_CACHE_KEY_PREFIX = 'bookmarks_cache_';
const COLLECTIONS_CACHE_KEY_PREFIX = 'collections_cache_';
const CACHE_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const VIEW_KEY = 'bookmarks_view_v1';
// The last «Что посмотреть?» pick survives the trip to the film and Back (same tab).
const RANDOM_LAST_KEY = 'bookmarks_random_last_v1';
const STATUS_ICON = { watching: 'EYE', plan_to_watch: 'BOOKMARK', watched: 'WATCHED' };
const STATUS_ACTION = { watching: 'toggle-watching', plan_to_watch: 'toggle-watchlist', watched: 'toggle-watched' };
const STATUS_FALLBACK = { watching: 'Смотрю', plan_to_watch: 'Буду смотреть', watched: 'Просмотрено' };
const BULK_CONCURRENCY = 4;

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

async function eachLimited(list, limit, worker) {
    const queue = [...list];
    const results = [];
    await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
        while (queue.length) {
            const entry = queue.shift();
            try { results.push(await worker(entry)); } catch (error) { results.push(error); }
        }
    }));
    return results;
}

/** Ratings backfill for the table rows of this page (the shared one looks for MovieCard). */
class BookmarksRatingsBackfill extends ProviderRatingsBackfill {
    cards() {
        return Array.from(this.root?.querySelectorAll?.('[data-kp-card][data-movie-id]') || []);
    }
}

class BookmarksPage {
    constructor() {
        this.user = null;
        this.uid = null;
        this.favoriteService = null;
        this.collectionService = typeof CollectionService !== 'undefined' ? new CollectionService() : null;
        this.progressService = typeof ProgressService !== 'undefined' ? new ProgressService() : null;
        this.movieCacheService = null;

        this.bookmarks = new Map();       // id -> normalized bookmark
        this.collections = [];
        this.movies = new Map();          // id -> cached film or null (unknown)
        this.moviePending = new Map();
        this.ratings = new Map();         // id -> the user's score
        this.progress = {};          // player positions moved on to the last rated episode
        this.playerProgress = {};    // player positions as saved (this device and the cloud)
        this.ratedEpisodes = {};     // id -> rated "season:episode" keys of «Смотрю» series
        this.calendar = null;
        this.items = [];
        this.itemById = new Map();

        this.loaded = { bookmarks: false, collections: false };
        this.state = {
            tab: 'all', kind: 'all', sort: 'activity', view: 'grid', query: '', limit: Model.PAGE_SIZE,
            collQuery: '', collSort: 'recent', collectionId: null, collLimit: Model.PAGE_SIZE,
            selecting: false, selected: new Set()
        };
        this.popover = { mode: null, id: null, query: '', anchor: null };
        this.reloadTimer = null;
        this.renderQueued = false;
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
            collMenuBtn: document.getElementById('bmCollMenuBtn'),
            collList: document.getElementById('bmCollList'),
            collMore: document.getElementById('bmCollMore'),
            bulk: document.getElementById('bmBulk'),
            bulkCount: document.getElementById('bmBulkCount'),
            popover: document.getElementById('bmPopover')
        };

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
            confirmRemove: id => this.confirmRemove([id]),
            onStatusChange: (id, next) => this.applyStatus(id, next),
            onFavoriteChange: (id, isFavorite, bookmark) => this.applyFavorite(id, isFavorite, bookmark)
        }).bind(document.body);

        const cache = await this.readCache();
        await this.connect();
        this.authKnown = true;
        if (!this.user) {
            this.renderGuest();
            return;
        }
        const initialLoads = [];
        if (!cache.collections) initialLoads.push(this.loadCollections());
        else void this.loadCollections();
        // Bookmarks drawn from the local cache still need their films: the film cache
        // service only exists once the user is known, so readCache could not ask for them.
        if (!cache.bookmarks) initialLoads.push(this.loadBookmarks());
        else void this.loadMovies(this.wantedIds()).then(() => this.queueRender());
        if (initialLoads.length > 0) await Promise.all(initialLoads);
        void this.loadExtras();
        void this.runMigrations();
        this.watchStorage();
        this.backfill = new BookmarksRatingsBackfill({
            root: this.el.page,
            updateCard: (row, ratings) => this.applyProviderRatings(Number(row.dataset.movieId), ratings)
        }).start();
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

    writeAddress() {
        const url = new URL(window.location.href);
        const filter = this.state.collectionId ? `collection:${this.state.collectionId}` : (this.state.tab === 'all' ? null : this.state.tab);
        if (filter) url.searchParams.set('filter', filter); else url.searchParams.delete('filter');
        if (url.href !== window.location.href) history.replaceState(null, '', url);
    }

    // ---------- data ----------

    async readCache() {
        const result = { bookmarks: false, collections: false };
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return result;
            const uid = (await chrome.storage.local.get(['user'])).user?.uid;
            if (!uid) return result;
            const bookmarkKey = `${BOOKMARKS_CACHE_KEY_PREFIX}${uid}`;
            const collectionKey = `${COLLECTIONS_CACHE_KEY_PREFIX}${uid}`;
            const stored = await chrome.storage.local.get([bookmarkKey, collectionKey]);
            const fresh = entry => entry && Date.now() - (entry.timestamp || 0) < CACHE_LIFETIME;
            this.cachedUid = uid;
            if (fresh(stored[collectionKey]) && Array.isArray(stored[collectionKey].collections)) {
                this.collections = stored[collectionKey].collections;
                this.loaded.collections = true;
                result.collections = true;
            }
            if (fresh(stored[bookmarkKey]) && Array.isArray(stored[bookmarkKey].bookmarks)) {
                this.setBookmarks(stored[bookmarkKey].bookmarks);
                this.loaded.bookmarks = true;
                result.bookmarks = true;
            }
            if (result.bookmarks) {
                this.rebuild();
                this.render();
            }
        } catch (error) {
            console.warn('Bookmarks: could not read the cache', error);
        }
        return result;
    }

    async connect() {
        if (typeof firebaseManager === 'undefined') throw new Error('Firebase Manager not available');
        await firebaseManager.waitForAuthReady();
        this.setUser(firebaseManager.getCurrentUser());

        window.addEventListener('authStateChanged', async event => {
            const user = event.detail?.user || null;
            if (!user) {
                this.setUser(null);
                this.renderGuest();
                return;
            }
            if (user.uid === this.uid) return;
            this.setUser(user);
            this.bookmarks.clear();
            this.collections = [];
            this.ratings.clear();
            this.ratedEpisodes = {};
            this.loaded = { bookmarks: false, collections: false };
            this.showLoader();
            await Promise.all([this.loadCollections(), this.loadBookmarks()]);
            void this.loadExtras();
            void this.runMigrations();
        });
    }

    setUser(user) {
        this.user = user || null;
        this.uid = user?.uid || null;
        this.favoriteService = user ? firebaseManager.getFavoriteService() : null;
        this.movieCacheService = firebaseManager.getMovieCacheService?.() || this.movieCacheService
            || (typeof MovieCacheService !== 'undefined' ? new MovieCacheService(firebaseManager) : null);
        if (!user) {
            // Another account's data and a guest's local collections are not shown.
            this.bookmarks.clear();
            this.collections = [];
            this.ratings.clear();
            this.ratedEpisodes = {};
            this.items = [];
            this.itemById.clear();
            this.endSelection();
        }
    }

    setBookmarks(list) {
        this.bookmarks.clear();
        for (const entry of list || []) {
            const id = String(entry?.movieId ?? '');
            if (!id) continue;
            this.bookmarks.set(id, FavoriteService.normalizeBookmark(entry));
        }
    }

    async loadBookmarks() {
        if (!this.uid || !this.favoriteService) return;
        const uid = this.uid;
        try {
            const list = await this.favoriteService.getFavorites(uid, 'all');
            if (uid !== this.uid) return;
            this.setBookmarks(list);
            this.loaded.bookmarks = true;
            await this.writeBookmarksCache();
        } catch (error) {
            console.error('Bookmarks: could not load bookmarks', error);
            this.loaded.bookmarks = true;
        }
        this.rebuild();
        this.render();
        await this.loadMovies(this.wantedIds());
        this.queueRender();
    }

    async writeBookmarksCache() {
        if (!this.uid || typeof chrome === 'undefined' || !chrome.storage?.local) return;
        try {
            await chrome.storage.local.set({
                [`${BOOKMARKS_CACHE_KEY_PREFIX}${this.uid}`]: { bookmarks: [...this.bookmarks.values()], timestamp: Date.now() }
            });
        } catch (error) {
            console.warn('Bookmarks: could not cache bookmarks', error);
        }
    }

    async loadCollections() {
        if (!this.uid || !this.collectionService) return;
        const uid = this.uid;
        try {
            const collections = await this.collectionService.getCollections();
            if (uid !== this.uid) return;
            this.collections = Array.isArray(collections) ? collections : [];
            this.loaded.collections = true;
            await this.writeCollectionsCache();
        } catch (error) {
            console.error('Bookmarks: could not load collections', error);
            this.loaded.collections = true;
        }
        this.rebuild();
        this.render();
        const missing = Model.missingIds(this.collections.flatMap(collection => collection.movieIds || []), this.movies);
        if (missing.length) {
            await this.loadMovies(missing);
            this.queueRender();
        }
    }

    async writeCollectionsCache() {
        if (!this.uid || typeof chrome === 'undefined' || !chrome.storage?.local) return;
        try {
            await chrome.storage.local.set({
                [`${COLLECTIONS_CACHE_KEY_PREFIX}${this.uid}`]: { collections: this.collections, timestamp: Date.now() }
            });
        } catch (error) {
            console.warn('Bookmarks: could not cache collections', error);
        }
    }

    wantedIds() {
        return [...this.bookmarks.keys(), ...this.collections.flatMap(collection => (collection.movieIds || []).map(String))];
    }

    /** Cached film data, fetched once per visit; a film being fetched is waited for. */
    async loadMovies(ids) {
        const wanted = [...new Set((ids || []).filter(Boolean).map(String))];
        const missing = wanted.filter(id => !this.movies.has(id) && !this.moviePending.has(id));
        if (missing.length && this.movieCacheService?.getBatchCachedMovies) {
            const request = this.movieCacheService.getBatchCachedMovies(missing)
                .then(found => {
                    // An empty answer may be a failed request (the service swallows errors).
                    const answered = Object.keys(found || {}).length > 0;
                    for (const id of missing) {
                        if (found?.[id]) this.movies.set(id, found[id]);
                        else if (answered) this.movies.set(id, null);
                    }
                })
                .catch(error => console.warn('Bookmarks: could not load cached films', error))
                .finally(() => missing.forEach(id => this.moviePending.delete(id)));
            missing.forEach(id => this.moviePending.set(id, request));
        }
        await Promise.all(new Set(wanted.map(id => this.moviePending.get(id)).filter(Boolean)));
        const result = {};
        for (const id of wanted) if (this.movies.get(id)) result[id] = this.movies.get(id);
        this.rebuild();
        return result;
    }

    /** Progress, scores and the calendar snapshot: they only add detail, so they come after. */
    async loadExtras() {
        await Promise.all([this.loadProgress(), this.loadRatings(), this.loadCalendar()]);
        this.rebuild();
        this.queueRender();
        await this.loadRatedEpisodes();
        this.queueRender();
    }

    /**
     * Episode scores of the «Смотрю» series: a rated episode counts as watched, so «Продолжить»
     * and the new-episode counts start after it even when it was watched elsewhere.
     */
    async loadRatedEpisodes() {
        if (!this.uid) return;
        let service;
        try { service = window.firebaseManager?.getSeriesEpisodeRatingService?.() || null; } catch { service = null; }
        const ids = this.items.filter(item => item.inBookmarks && item.status === 'watching' && item.kind === 'series').map(item => item.id);
        const uid = this.uid;
        const rated = await readRatedEpisodes(service, uid, ids);
        if (uid !== this.uid) return;
        this.ratedEpisodes = rated;
        this.progress = withRatedEpisodes(this.playerProgress, this.ratedEpisodes);
    }

    async loadProgress() {
        try {
            this.playerProgress = this.progressService ? (await this.progressService.getAllProgress()) || {} : {};
            this.progress = withRatedEpisodes(this.playerProgress, this.ratedEpisodes);
        } catch (error) {
            console.warn('Bookmarks: could not read watching progress', error);
            this.playerProgress = {};
            this.progress = withRatedEpisodes({}, this.ratedEpisodes);
        }
    }

    async loadRatings() {
        const service = window.firebaseManager?.getRatingService?.();
        if (!this.uid || !service?.getUserRatingsForMovies) return;
        const uid = this.uid;
        try {
            const found = await service.getUserRatingsForMovies(uid, [...this.bookmarks.keys(), ...this.collections.flatMap(c => c.movieIds || [])]);
            if (uid !== this.uid) return;
            this.ratings.clear();
            for (const [id, entry] of found || []) {
                const score = Number(entry?.rating ?? entry);
                if (score > 0) this.ratings.set(String(id), score);
            }
        } catch (error) {
            console.warn('Bookmarks: could not read the user\'s scores', error);
        }
    }

    /** The Calendar's saved snapshot: new episodes and the next air date, nothing else. */
    async loadCalendar() {
        if (!this.uid) return;
        const uid = this.uid;
        try {
            const events = await readCalendarEvents({ userId: uid });
            if (uid !== this.uid) return;
            this.calendar = Array.isArray(events) && events.length
                ? { events, missedEpisodes, nextEvent }
                : null;
        } catch (error) {
            console.warn('Bookmarks: the calendar snapshot is not available', error);
            this.calendar = null;
        }
    }

    /** One-time moves: legacy «Избранное» to a heart, then rated titles to «Просмотрено». */
    async runMigrations() {
        const service = this.favoriteService;
        const uid = this.uid;
        if (!service || !uid) return;
        let changed = false;
        try {
            changed = (await service.migrateLegacyFavorites(uid)) > 0;
        } catch (error) {
            console.warn('Bookmarks: the favourites move did not finish; it runs again next time', error);
        }
        try {
            const moved = await service.migrateRatedToWatched(uid, {
                loadMovies: ids => this.loadMovies(ids)
            });
            changed = changed || moved.created > 0 || moved.moved > 0;
        } catch (error) {
            console.warn('Bookmarks: the rated-titles move did not finish; it runs again next time', error);
        }
        if (changed && uid === this.uid) {
            await this.loadBookmarks();
            window.navigation?.updateCounts?.();
        }
    }

    watchStorage() {
        if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || !this.uid) return;
            const keys = Object.keys(changes);
            if (keys.some(key => key.startsWith('watching_progress_'))) {
                void this.loadProgress().then(() => { this.rebuild(); this.queueRender(); });
            }
            if (keys.includes('calendar_snapshot_v2')) {
                void this.loadCalendar().then(() => this.queueRender());
            }
            const bookmarkKey = `${BOOKMARKS_CACHE_KEY_PREFIX}${this.uid}`;
            const collectionKey = `${COLLECTIONS_CACHE_KEY_PREFIX}${this.uid}`;
            // A removed cache means another page changed the data.
            if (changes[bookmarkKey] && changes[bookmarkKey].newValue === undefined) this.scheduleReload('bookmarks');
            if (changes[collectionKey] && changes[collectionKey].newValue === undefined) this.scheduleReload('collections');
        });
        window.addEventListener('bookmarks:changed', event => {
            const { movieId, status } = event.detail || {};
            if (movieId == null) return;
            if (event.detail?.source === 'rating') this.scheduleReload('bookmarks');
            else this.applyStatus(movieId, status ?? null);
        });
    }

    scheduleReload(what) {
        this.pendingReload = new Set([...(this.pendingReload || []), what]);
        clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => {
            const pending = this.pendingReload;
            this.pendingReload = null;
            if (pending.has('collections')) void this.loadCollections();
            if (pending.has('bookmarks')) void this.loadBookmarks();
        }, 250);
    }

    /** Film data for a new bookmark, from the item and the cached film. */
    movieData(id) {
        const key = String(id);
        const item = this.itemById.get(key);
        const movie = this.movies.get(key) || {};
        if (!item && !this.movies.get(key)) return null;
        return {
            ...movie,
            movieId: Number(id),
            name: item?.title || movie.name || '',
            movieTitle: item?.title || movie.name || '',
            alternativeName: item?.original || movie.alternativeName || '',
            posterUrl: item?.poster || movie.posterUrl || '',
            year: item?.year || movie.year || null,
            genres: movie.genres || (item?.genre ? [item.genre] : []),
            type: movie.type || (item?.kind === 'series' ? 'tv-series' : 'movie')
        };
    }

    /** Items for every bookmark and every film of a collection. */
    rebuild() {
        const items = [];
        const seen = new Set();
        const add = (id, bookmark) => {
            const key = String(id);
            if (seen.has(key)) return;
            seen.add(key);
            const item = Model.toItem(key, bookmark, this.movies.get(key) || null, this.ratings.get(key) || 0);
            const movie = this.movies.get(key);
            // The first address that passes the filter: a bookmark may keep a poster on a
            // host the filter refuses while the cached film has a usable one.
            const firstSafe = (...values) => values.map(value => PosterUrl.safe(typeof value === 'string' ? value : '')).find(Boolean) || '';
            item.poster = firstSafe(item.poster, bookmark?.posterPath, bookmark?.posterUrl,
                movie?.posterUrl, movie?.poster?.url, movie?.poster, movie?.posterPreviewUrl, movie?.poster?.previewUrl);
            item.backdrop = firstSafe(movie?.backdrop?.url, movie?.backdropUrl, movie?.backdrop);
            item.imdbFromCard = item.imdb;
            items.push(item);
        };
        for (const [id, bookmark] of this.bookmarks) add(id, bookmark);
        for (const collection of this.collections) for (const id of collection.movieIds || []) add(id, null);
        this.items = items;
        this.itemById = new Map(items.map(item => [item.id, item]));
    }

    bookmarkedItems() {
        return this.items.filter(item => item.inBookmarks);
    }

    // ---------- changes from actions ----------

    applyStatus(id, next) {
        const key = String(id);
        const current = this.bookmarks.get(key);
        if (!next) {
            this.bookmarks.delete(key);
        } else if (current) {
            this.bookmarks.set(key, { ...current, status: next, updatedAt: Date.now() });
        } else {
            const data = this.movieData(key) || { movieId: Number(key) };
            this.bookmarks.set(key, {
                movieId: Number(key), status: next, isFavorite: false,
                movieTitle: data.movieTitle || data.name || '', posterPath: data.posterUrl || '',
                releaseYear: data.year || null, genres: data.genres || [], type: data.type || null,
                createdAt: Date.now(), updatedAt: Date.now()
            });
        }
        this.afterChange();
    }

    applyFavorite(id, isFavorite, bookmark) {
        const key = String(id);
        const current = this.bookmarks.get(key);
        if (bookmark) this.bookmarks.set(key, { ...(current || {}), ...FavoriteService.normalizeBookmark(bookmark), updatedAt: Date.now() });
        else if (current) this.bookmarks.set(key, { ...current, isFavorite, updatedAt: Date.now() });
        this.afterChange();
    }

    afterChange() {
        this.rebuild();
        this.queueRender();
        void this.writeBookmarksCache();
    }

    applyProviderRatings(id, ratings) {
        const key = String(id);
        const movie = this.movies.get(key) || {};
        this.movies.set(key, {
            ...movie,
            kpRating: ratings.kpRating > 0 ? ratings.kpRating : movie.kpRating,
            imdbRating: ratings.imdbRating > 0 ? ratings.imdbRating : movie.imdbRating
        });
        this.rebuild();
        this.queueRender();
    }

    async confirmRemove(ids) {
        if (typeof ConfirmDialog === 'undefined') return true;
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
        let searchTimer = null;
        this.el.search.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                this.state.query = this.el.search.value;
                this.state.limit = Model.PAGE_SIZE;
                if (this.state.tab === 'collections') this.state.tab = 'all';
                this.render();
            }, 120);
        });
        this.el.collSearch.addEventListener('input', () => {
            this.state.collQuery = this.el.collSearch.value;
            this.render();
        });
        this.el.sort.addEventListener('change', () => {
            this.state.sort = this.el.sort.value;
            this.state.limit = Model.PAGE_SIZE;
            this.render();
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
            this.renderPopover({ keepSearchFocus: true });
        });
        this.el.popover.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target.matches('[data-popover-search]')) {
                event.preventDefault();
                this.el.popover.querySelector('[data-bm-action="pick-create"], [data-bm-action="pick-toggle"], [data-bm-action="coll-add"]')?.click();
            }
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && this.state.selecting && !this.popoverOpen() && !document.querySelector('dialog[open]')) {
                this.endSelection();
            }
        });

        this.observer = 'IntersectionObserver' in window
            ? new IntersectionObserver(entries => {
                if (!entries.some(entry => entry.isIntersecting)) return;
                if (this.state.collectionId) this.state.collLimit += Model.PAGE_SIZE;
                else this.state.limit += Model.PAGE_SIZE;
                this.render();
            }, { rootMargin: '400px' })
            : null;
        if (this.observer) {
            this.observer.observe(this.el.more);
            this.observer.observe(this.el.collMore);
        }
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
        this.state.tab = tab;
        this.state.limit = Model.PAGE_SIZE;
        if (tab === 'collections') this.endSelection();
        this.writeAddress();
        this.render();
    }

    async onAction(event) {
        const button = event.target.closest('[data-bm-action]');
        if (!button) return;
        const action = button.dataset.bmAction;
        const id = button.dataset.id || null;
        switch (action) {
            case 'sign-in': window.navigation?.showAuthModal?.('login'); break;
            case 'new-collection': await this.createCollection(); break;
            case 'open-collection': this.openCollection(id); break;
            case 'close-collection': this.closeCollection(); break;
            case 'tab': this.setTab(button.dataset.tab); break;
            case 'more': this.state.limit += Model.PAGE_SIZE; this.render(); break;
            case 'coll-more': this.state.collLimit += Model.PAGE_SIZE; this.render(); break;
            case 'menu': event.preventDefault(); this.openPopover('item', button, id); break;
            case 'pick': event.preventDefault(); this.openPopover('item', button, id, { focusSearch: true }); break;
            case 'pick-toggle': await this.toggleInCollection(this.popover.id, button.dataset.collectionId); break;
            case 'pick-create': await this.createAndAdd(this.popover.id ? [this.popover.id] : [...this.state.selected], this.popover.query); break;
            case 'popover-close': this.el.popover.hidePopover(); break;
            case 'collection-menu': this.openPopover('collection', button, this.state.collectionId); break;
            case 'collection-edit': this.el.popover.hidePopover(); await this.editCollection(); break;
            case 'collection-delete': this.el.popover.hidePopover(); await this.deleteCollection(); break;
            case 'add-to-collection': this.openPopover('add', button, this.state.collectionId, { focusSearch: true }); break;
            case 'coll-add': await this.addToOpenCollection(button.dataset.id); break;
            case 'play': this.play(id, button.dataset.season, button.dataset.episode); break;
            case 'bulk-all': this.selectAll(); break;
            case 'bulk-status': this.openPopover('bulk-status', button, null); break;
            case 'bulk-set-status': this.el.popover.hidePopover(); await this.bulkStatus(button.dataset.status); break;
            case 'bulk-collection': this.openPopover('bulk-collection', button, null, { focusSearch: true }); break;
            case 'bulk-add': await this.bulkAddToCollection(button.dataset.collectionId); break;
            case 'bulk-remove': await this.bulkRemove(); break;
            case 'bulk-done': this.endSelection(); break;
            default: break;
        }
    }

    // ---------- render ----------

    queueRender() {
        if (this.renderQueued) return;
        this.renderQueued = true;
        requestAnimationFrame(() => {
            this.renderQueued = false;
            this.render();
        });
    }

    showLoader() {
        this.el.loader.hidden = false;
        this.el.blank.hidden = true;
        this.el.shelf.hidden = true;
        this.el.collection.hidden = true;
    }

    render() {
        // Before sign-in is known, only a cached copy of the last account paints.
        if (!this.user && (this.authKnown || !this.cachedUid)) return;
        if (!this.loaded.bookmarks) return this.showLoader();
        this.el.loader.hidden = true;
        const focus = this.focusKey();
        if (this.state.collectionId) {
            const collection = this.collections.find(entry => entry.id === this.state.collectionId);
            if (collection) {
                this.renderCollection(collection);
                this.restoreFocus(focus);
                this.syncPopover();
                return;
            }
            if (this.loaded.collections) {
                this.state.collectionId = null;
                this.writeAddress();
            }
        }
        const bookmarked = this.bookmarkedItems();
        if (!bookmarked.length && !this.collections.length && this.loaded.collections) {
            this.renderEmpty();
            return;
        }
        this.el.blank.hidden = true;
        this.el.collection.hidden = true;
        this.el.shelf.hidden = false;
        this.renderHeader(bookmarked);
        this.renderContinue();
        this.renderShelves();
        this.renderTabs(bookmarked);
        this.renderLibrary();
        this.renderBulk();
        this.restoreFocus(focus);
        this.syncPopover();
    }

    /** Which control has focus, so a re-render can give it back. */
    focusKey() {
        const active = document.activeElement;
        if (!active || active === document.body || !this.el.page.contains(active)) return null;
        if (active.id) return `#${CSS.escape(active.id)}`;
        const holder = active.closest('[data-focus-id]');
        const action = active.getAttribute('data-action') || active.getAttribute('data-bm-action');
        if (holder && action) return `[data-focus-id="${CSS.escape(holder.dataset.focusId)}"] [data-${active.hasAttribute('data-action') ? 'action' : 'bm-action'}="${CSS.escape(action)}"]`;
        if (holder && active === holder) return `[data-focus-id="${CSS.escape(holder.dataset.focusId)}"]`;
        return null;
    }

    restoreFocus(selector) {
        if (!selector) return;
        const target = this.el.page.querySelector(selector);
        if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    }

    renderGuest() {
        this.el.loader.hidden = true;
        this.el.shelf.hidden = true;
        this.el.collection.hidden = true;
        this.el.blank.hidden = false;
        this.el.bulk.hidden = true;
        this.el.blank.innerHTML = this.blankHtml('USER',
            t('bookmarks.guest.title', 'Войдите, чтобы видеть закладки'),
            t('bookmarks.guest.text', 'Закладки и коллекции хранятся в аккаунте, поэтому одинаковые на всех ваших компьютерах.'),
            `<button type="button" class="btn" data-bm-action="sign-in">${escapeHtml(t('bookmarks.guest.action', 'Войти'))}</button>`,
            t('bookmarks.title', 'Закладки'));
    }

    renderEmpty() {
        this.el.shelf.hidden = true;
        this.el.collection.hidden = true;
        this.el.blank.hidden = false;
        this.el.bulk.hidden = true;
        this.el.blank.innerHTML = this.blankHtml('BOOKMARK',
            t('bookmarks.empty.title', 'Здесь будут ваши фильмы и сериалы'),
            t('bookmarks.empty.text', 'Нажмите закладку на странице фильма: «Смотрю», «Буду смотреть» или «Просмотрено». Сериалы из «Смотрю» появятся наверху с кнопкой «Продолжить».'),
            `<a class="btn" href="../catalog/catalog.html">${escapeHtml(t('bookmarks.empty.catalog', 'Открыть каталог'))}</a>
             <button type="button" class="btn" data-bm-action="new-collection">${icon('PLUS')}${escapeHtml(t('bookmarks.collections.create', 'Создать коллекцию'))}</button>`,
            t('bookmarks.title', 'Закладки'));
        // The mascot in the bar looks sad while an empty list is on screen (src/shared/mascot/Mascot.js).
        this.el.blank.querySelector('.empty-state')?.setAttribute('data-mascot-empty', '');
    }

    blankHtml(iconName, title, text, actions, heading) {
        return `<header class="page-header"><div class="page-header__body"><h1>${escapeHtml(heading)}</h1></div></header>
            <div class="empty-state">
                <span class="empty-state-icon">${window.Icons?.[iconName] || ''}</span>
                <h2 class="empty-state-title">${escapeHtml(title)}</h2>
                <p class="empty-state-text">${escapeHtml(text)}</p>
                <div class="empty-state-actions">${actions}</div>
            </div>`;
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
        this.setHtml(this.el.summary, parts.join(' · '));
    }

    /** A live region is read out again when it is rewritten, so it changes only with its text. */
    setHtml(element, html) {
        if (element.innerHTML !== html) element.innerHTML = html;
    }

    renderContinue() {
        const cards = Model.continueCards(this.items, this.progress, this.calendar);
        const watchingCount = this.items.filter(item => item.inBookmarks && item.status === 'watching').length;
        this.el.continueSection.hidden = cards.length === 0;
        if (!cards.length) return;
        this.el.continueAll.innerHTML = watchingCount > cards.length
            ? `<button type="button" class="section-header__link" data-bm-action="tab" data-tab="watching">${escapeHtml(t('bookmarks.continue.all', 'Все «Смотрю» · {n}', { n: watchingCount }))}${icon('CHEVRON_RIGHT')}</button>`
            : '';
        this.el.continueList.innerHTML = cards.map(card => this.continueCardHtml(card)).join('');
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
        const right = next ? t('bookmarks.continue.next', 'след. серия {when}', { when: next }) : '';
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
        return `<article class="bm-cont" data-focus-id="cont-${escapeHtml(item.id)}">
            <div class="bm-cont__art card-media">
                ${art ? `<img src="${escapeHtml(art)}" alt="" loading="lazy" decoding="async">` : ''}
                ${badge}
                ${play}
            </div>
            <div class="bm-cont__body">
                <a class="bm-cont__title card-link" href="${detailsUrl(item.id)}" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</a>
                <span class="bm-cont__where">${escapeHtml(where)}</span>
                <div class="bm-bar" role="presentation"><i style="width:${Math.max(0, Math.min(100, card.pct))}%"></i></div>
                <div class="bm-cont__row"><span>${escapeHtml(left)}</span><span>${escapeHtml(right)}</span></div>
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
        const recent = Model.recentCollections(this.collections);
        const extra = this.collections.length - recent.length;
        this.el.collectionsAll.innerHTML = extra > 0
            ? `<button type="button" class="section-header__link" data-bm-action="tab" data-tab="collections">${escapeHtml(t('bookmarks.collections.all', 'Все коллекции · {n}', { n: this.collections.length }))}${icon('CHEVRON_RIGHT')}</button>`
            : '';
        this.el.shelves.innerHTML = recent.map(collection => this.shelfHtml(collection)).join('')
            + (extra > 0 ? `<button type="button" class="bm-shelf bm-shelf--all" data-bm-action="tab" data-tab="collections"><b>${escapeHtml(t('bookmarks.collections.more', 'ещё {n}', { n: extra }))}</b><span>${escapeHtml(t('bookmarks.collections.all_short', 'Все коллекции'))}</span></button>` : '')
            + `<button type="button" class="bm-shelf bm-shelf--add" data-bm-action="new-collection">${icon('PLUS')}<span>${escapeHtml(t('bookmarks.collections.new', 'Новая коллекция'))}</span></button>`;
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
            ? `<span class="bm-thumb"><img src="${escapeHtml(item.poster)}" alt="" loading="lazy" decoding="async"></span>`
            : `<span class="bm-thumb bm-thumb--none">${icon('FILM')}</span>`;
    }

    shelfHtml(collection) {
        const count = collection.movieIds?.length || 0;
        const size = count
            ? titlesCount(count)
            : t('bookmarks.collections.empty', 'пусто');
        return `<button type="button" class="bm-shelf" data-bm-action="open-collection" data-id="${escapeHtml(collection.id)}" data-focus-id="shelf-${escapeHtml(collection.id)}" title="${escapeHtml(collection.name)}">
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
        if (!items.length) {
            const searching = Boolean(this.state.query.trim());
            const message = searching
                ? t('bookmarks.library.no_results', 'По запросу «{query}» ничего нет.', { query: this.state.query.trim() })
                : t('bookmarks.library.empty_tab', 'В этой вкладке пока пусто.');
            this.el.list.innerHTML = this.emptyListHtml(searching ? 'SEARCH' : 'BOOKMARK', message);
        } else {
            this.el.list.innerHTML = this.state.view === 'list' ? this.tableHtml(shown) : `<div class="bm-grid">${shown.map(item => this.cardHtml(item)).join('')}</div>`;
        }
        this.renderMore(this.el.more, shown.length, items.length, 'more');
    }

    /** An empty tab or a search with no match: the shared empty state, one line. */
    emptyListHtml(iconName, title) {
        return `<div class="empty-state empty-state--sm"><span class="empty-state-icon">${window.Icons?.[iconName] || ''}</span><h3 class="empty-state-title">${escapeHtml(title)}</h3></div>`;
    }

    libraryItems() {
        const filtered = Model.filterItems(this.bookmarkedItems(), { tab: this.state.tab, kind: this.state.kind, query: this.state.query });
        return Model.sortItems(filtered, this.state.sort, i18n.currentLocale || 'ru');
    }

    renderMore(holder, shown, total, action) {
        holder.hidden = shown >= total;
        if (holder.hidden) return;
        holder.innerHTML = `<span>${escapeHtml(t('bookmarks.library.shown', 'Показано {shown} из {total}', { shown, total }))}</span>
            <button type="button" class="btn btn-sm" data-bm-action="${action}">${escapeHtml(t('bookmarks.library.show_more', 'Показать ещё'))}</button>`;
    }

    renderAllCollections() {
        const list = Model.sortCollections(this.collections, this.state.collSort, this.state.collQuery, i18n.currentLocale || 'ru');
        this.setHtml(this.el.collCount, `<b>${escapeHtml(plural('bookmarks.collections.count', list.length, { one: '{n} коллекция', few: '{n} коллекции', many: '{n} коллекций', other: '{n} коллекции' }))}</b>`);
        if (list.length) {
            this.el.list.innerHTML = `<div class="bm-shelves">${list.map(collection => this.shelfHtml(collection)).join('')}</div>`;
            return;
        }
        const query = this.state.collQuery.trim();
        this.el.list.innerHTML = this.collections.length && query
            ? this.emptyListHtml('FOLDER', t('bookmarks.collections.not_found', 'Коллекции «{query}» нет.', { query }))
            : this.emptyListHtml('FOLDER', t('bookmarks.collections.none', 'Коллекций пока нет.'));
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
        return [item.year, this.kindLabel(item), item.genre].filter(Boolean).join(' · ');
    }

    progressText(item) {
        const progress = this.progress[item.id] || this.progress[item.movieId];
        if (item.kind === 'movie') {
            const { leftMin } = Model.progressShare(progress);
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
            const { pct } = Model.progressShare(progress);
            overlay = `<div class="bm-card__prog"><span>${escapeHtml(this.progressText(item))}</span><div class="bm-bar bm-bar--light"><i style="width:${pct}%"></i></div></div>`;
        } else if (item.myRating) {
            overlay = `<span class="bm-mark bm-card__mine" title="${escapeHtml(t('bookmarks.card.my_rating', 'Моя оценка'))}">${icon('STAR', 12)}${escapeHtml(t('bookmarks.card.my_rating_short', 'Вы {n}', { n: item.myRating }))}</span>`;
        }
        const label = item.status ? this.statusLabel(item.status) : '';
        const fav = item.isFavorite
            ? `<span class="bm-card__fav" title="${escapeHtml(t('bookmarks.tabs.favorite', 'Избранное'))}">${icon('HEART_FILLED', 12)}</span>`
            : '';
        const notBookmarked = escapeHtml(t('bookmarks.card.not_bookmarked', 'не в закладках'));
        const badge = item.status
            ? `<span class="bm-mark"><span class="bm-card__status" title="${escapeHtml(label)}">${icon(STATUS_ICON[item.status], 12)}<span class="sr-only">${escapeHtml(label)}</span></span>${fav}</span>`
            : `<span class="bm-mark bm-card__nobm"><span title="${notBookmarked}">${notBookmarked}</span>${fav}</span>`;
        const inCollections = Model.collectionsOf(this.collections, item.id).length > 0;
        const poster = item.poster
            ? `<img src="${escapeHtml(item.poster)}" alt="" loading="lazy" decoding="async">`
            : `<span class="bm-poster__none">${icon('FILM', 20)}<span>${title}</span></span>`;
        const selectAttrs = this.state.selecting
            ? ` data-select-id="${id}" tabindex="0" role="checkbox" aria-checked="${selected}" aria-label="${title}"`
            : '';
        return `<article class="bm-card${selected ? ' is-selected' : ''}" data-focus-id="card-${id}"${selectAttrs}>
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
            ? `<button type="button"${inCollections ? ' class="is-on"' : ''} data-bm-action="pick" data-id="${id}" aria-haspopup="dialog" title="${pickLabel}" aria-label="${pickLabel}">${icon('FOLDER')}</button>`
            : '';
        return `${statuses}
            <button type="button" data-action="toggle-favorite" data-movie-id="${id}" aria-pressed="${item.isFavorite}" title="${escapeHtml(favLabel)}" aria-label="${escapeHtml(favLabel)}">${icon(item.isFavorite ? 'HEART_FILLED' : 'HEART')}</button>
            ${pick}`;
    }

    tableHtml(items) {
        const head = [
            t('bookmarks.table.title', 'Название'), t('bookmarks.table.status', 'Статус'), t('bookmarks.table.progress', 'Прогресс / оценка'),
            t('bookmarks.table.kp', 'Кинопоиск'), t('bookmarks.table.length', 'Длительность'), t('bookmarks.table.collections', 'Коллекции')
        ].map(label => `<th scope="col">${escapeHtml(label)}</th>`).join('');
        const rows = items.map(item => {
            const id = escapeHtml(item.id);
            const selected = this.state.selected.has(item.id);
            const collections = Model.collectionsOf(this.collections, item.id);
            const status = item.status
                ? `${icon(STATUS_ICON[item.status])}${escapeHtml(this.statusLabel(item.status))}`
                : '—';
            const fav = item.isFavorite ? ` · ${icon('HEART_FILLED')}<span class="sr-only">${escapeHtml(t('bookmarks.tabs.favorite', 'Избранное'))}</span>` : '';
            let progress = '—';
            if (item.status === 'watching') {
                const record = this.progress[item.id] || this.progress[item.movieId];
                const { pct } = Model.progressShare(record);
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
            return `<tr class="${selected ? 'is-selected' : ''}" data-focus-id="row-${id}" data-kp-card data-movie-id="${id}" data-kp-rating="${item.kp || ''}" data-imdb-rating="${item.imdb || ''}" data-media-type="${item.kind === 'series' ? 'tv' : 'movie'}"${selectAttrs}>
                <td><div class="bm-tt">${this.thumbHtml(item)}<div><a href="${detailsUrl(item.id)}"><b>${escapeHtml(item.title)}</b></a><span>${escapeHtml([item.original, item.year, this.kindLabel(item)].filter(Boolean).join(' · '))}</span></div></div></td>
                <td><span class="bm-status">${status}${fav}</span></td>
                <td class="bm-num">${escapeHtml(progress)}</td>
                <td class="bm-num">${item.kp ? item.kp.toFixed(1) : '—'}</td>
                <td class="bm-num">${escapeHtml(length)}</td>
                <td class="bm-muted">${escapeHtml(collectionText)}</td>
                <td><button type="button" class="icon-btn icon-btn--sm" data-bm-action="menu" data-id="${id}" aria-haspopup="dialog" aria-label="${escapeHtml(t('bookmarks.card.actions', 'Действия: {title}', { title: item.title }))}">${icon('MORE')}</button></td>
            </tr>`;
        }).join('');
        return `<div class="bm-table-wrap"><table class="bm-table"><thead><tr>${head}<th scope="col"><span class="sr-only">${escapeHtml(t('bookmarks.table.actions', 'Действия'))}</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }

    // ---------- open collection ----------

    openCollection(id) {
        if (!id) return;
        this.endSelection();
        this.state.collectionId = id;
        this.state.collLimit = Model.PAGE_SIZE;
        this.writeAddress();
        this.render();
        window.scrollTo({ top: 0 });
        this.el.collTitle.focus?.();
    }

    closeCollection() {
        this.state.collectionId = null;
        this.writeAddress();
        this.render();
        window.scrollTo({ top: 0 });
    }

    renderCollection(collection) {
        this.el.blank.hidden = true;
        this.el.shelf.hidden = true;
        this.el.collection.hidden = false;
        this.el.bulk.hidden = true;
        const items = (collection.movieIds || []).map(id => this.itemById.get(String(id))).filter(Boolean);
        const watched = items.filter(item => item.status === 'watched').length;
        const outside = items.filter(item => !item.inBookmarks).length;
        this.el.collFan.innerHTML = this.fanHtml(collection);
        this.el.collTitle.textContent = collection.name;
        this.el.collTitle.tabIndex = -1;
        document.title = `${collection.name} — ${t('bookmarks.title', 'Закладки')}`;
        const parts = [
            titlesCount(items.length),
            t('bookmarks.collection.watched', '{n} просмотрено', { n: watched })
        ];
        if (outside) parts.push(t('bookmarks.collection.outside', '{n} не в закладках', { n: outside }));
        this.el.collSummary.textContent = parts.join(' · ');
        const shown = items.slice(0, this.state.collLimit);
        this.el.collList.innerHTML = items.length
            ? `<div class="bm-grid">${shown.map(item => this.cardHtml(item)).join('')}</div>`
            : `<div class="empty-state" data-mascot-empty><span class="empty-state-icon">${window.Icons?.FOLDER || ''}</span>
                <h2 class="empty-state-title">${escapeHtml(t('bookmarks.collection.empty_title', 'Коллекция пуста'))}</h2>
                <p class="empty-state-text">${escapeHtml(t('bookmarks.collection.empty_text', 'Добавьте фильмы кнопкой выше или через «В коллекцию» на любой карточке.'))}</p></div>`;
        this.renderMore(this.el.collMore, shown.length, items.length, 'coll-more');
    }

    async createCollection() {
        if (!this.collectionService || !this.user) return;
        const created = await openCollectionModal({ collectionService: this.collectionService, t });
        if (!created) return;
        Utils.showToast(t('bookmarks.toast.collection_created', 'Коллекция создана'), 'success');
        await this.loadCollections();
    }

    async editCollection() {
        const collection = this.collections.find(entry => entry.id === this.state.collectionId);
        if (!collection) return;
        const saved = await openCollectionModal({ collection, collectionService: this.collectionService, t });
        if (!saved) return;
        Utils.showToast(t('bookmarks.toast.collection_saved', 'Коллекция сохранена'), 'success');
        await this.loadCollections();
    }

    async deleteCollection() {
        const collection = this.collections.find(entry => entry.id === this.state.collectionId);
        if (!collection) return;
        const confirmed = await ConfirmDialog.confirm({
            title: t('confirm_dialog.delete_collection_title', 'Удалить коллекцию «{name}»?').replace('{name}', collection.name || ''),
            message: t('confirm_dialog.delete_collection_message', 'Фильмы останутся в закладках.'),
            confirmLabel: t('confirm_dialog.delete', 'Удалить'),
            danger: true
        });
        if (!confirmed) return;
        try {
            await this.collectionService.deleteCollection(collection.id);
            Utils.showToast(t('bookmarks.toast.collection_deleted', 'Коллекция удалена'), 'success');
            this.state.collectionId = null;
            this.writeAddress();
            await this.loadCollections();
        } catch (error) {
            console.error('Bookmarks: could not delete the collection', error);
            Utils.showToast(t('bookmarks.toast.collection_error', 'Не удалось изменить коллекцию'), 'error');
        }
    }

    async addToOpenCollection(movieId) {
        const collectionId = this.state.collectionId;
        if (!collectionId || !movieId) return;
        await this.setInCollection(collectionId, movieId, true);
        this.renderPopover({ keepSearchFocus: true });
    }

    // ---------- collections of a film ----------

    touchCollection(collectionId, change) {
        const collection = this.collections.find(entry => entry.id === collectionId);
        if (!collection) return null;
        change(collection);
        collection.updatedAt = Date.now();
        return collection;
    }

    async setInCollection(collectionId, movieId, add) {
        const id = Number(movieId);
        const collection = this.collections.find(entry => entry.id === collectionId);
        if (!collection || !Number.isSafeInteger(id)) return false;
        const before = [...(collection.movieIds || [])];
        this.touchCollection(collectionId, entry => {
            entry.movieIds = (entry.movieIds || []).filter(existing => String(existing) !== String(id));
            if (add) entry.movieIds.push(id);
        });
        this.rebuild();
        this.queueRender();
        try {
            if (add) await this.collectionService.addMovieToCollection(collectionId, id);
            else await this.collectionService.removeMovieFromCollection(collectionId, id);
        } catch (error) {
            console.error('Bookmarks: collection write failed', error);
            collection.movieIds = before;
            this.rebuild();
            this.queueRender();
            Utils.showToast(t('bookmarks.toast.collection_error', 'Не удалось изменить коллекцию'), 'error');
            return false;
        }
        void this.writeCollectionsCache();
        return true;
    }

    async toggleInCollection(movieId, collectionId) {
        const collection = this.collections.find(entry => entry.id === collectionId);
        if (!collection || !movieId) return;
        await this.setInCollection(collectionId, movieId, !Model.inCollection(collection, movieId));
        this.renderPopover({ keepSearchFocus: true });
    }

    async createAndAdd(movieIds, name) {
        const clean = String(name || '').trim();
        if (!clean || !this.collectionService) return;
        try {
            const created = await this.collectionService.createCollection(clean);
            this.collections.push({ ...created, updatedAt: Date.now() });
            await eachLimited(movieIds, BULK_CONCURRENCY, id => this.setInCollection(created.id, id, true));
            this.popover.query = '';
            Utils.showToast(t('bookmarks.toast.collection_created', 'Коллекция создана'), 'success');
            void this.writeCollectionsCache();
            this.renderPopover({ keepSearchFocus: true });
        } catch (error) {
            console.error('Bookmarks: could not create the collection', error);
            Utils.showToast(/already exists/i.test(error?.message || '')
                ? t('bookmarks.collection_modal.duplicate', 'Коллекция с таким названием уже есть')
                : t('bookmarks.toast.collection_error', 'Не удалось изменить коллекцию'), 'error');
        }
    }

    // ---------- popover ----------

    popoverOpen() {
        try {
            return this.el.popover.matches(':popover-open');
        } catch {
            return false;
        }
    }

    openPopover(mode, anchor, id, { focusSearch = false } = {}) {
        const popover = this.el.popover;
        if (this.popoverOpen() && this.popover.mode === mode && this.popover.id === id && this.popover.anchor === anchor) {
            popover.hidePopover();
            return;
        }
        if (this.popoverOpen()) popover.hidePopover();
        this.popover = { mode, id, query: '', anchor, anchorKey: this.anchorKey(anchor) };
        this.setAnchor(anchor);
        this.renderPopover();
        popover.showPopover();
        anchor.setAttribute('aria-expanded', 'true');
        const first = (focusSearch && popover.querySelector('[data-popover-search]')) || popover.querySelector('button, input');
        first?.focus();
    }

    anchorKey(anchor) {
        const holder = anchor.closest('[data-focus-id]');
        const action = anchor.dataset.bmAction;
        return holder ? `[data-focus-id="${CSS.escape(holder.dataset.focusId)}"] [data-bm-action="${CSS.escape(action)}"]` : (anchor.id ? `#${CSS.escape(anchor.id)}` : null);
    }

    setAnchor(anchor) {
        document.querySelectorAll('.bm-anchor').forEach(element => {
            element.classList.remove('bm-anchor');
            element.removeAttribute('aria-expanded');
        });
        anchor?.classList.add('bm-anchor');
    }

    /** After a re-render the anchor is a new element: point the popover at it again. */
    syncPopover() {
        if (!this.popoverOpen()) return;
        const anchor = this.popover.anchorKey ? document.querySelector(this.popover.anchorKey) : null;
        if (!anchor) {
            this.el.popover.hidePopover();
            return;
        }
        if (anchor !== this.popover.anchor) {
            this.popover.anchor = anchor;
            this.setAnchor(anchor);
            anchor.setAttribute('aria-expanded', 'true');
        }
        this.renderPopover({ keepSearchFocus: true });
    }

    onPopoverClosed() {
        const anchor = this.popover.anchor;
        this.setAnchor(null);
        const restore = anchor?.isConnected && this.el.popover.contains(document.activeElement);
        this.popover = { mode: null, id: null, query: '', anchor: null };
        if (restore || document.activeElement === document.body) anchor?.isConnected && anchor.focus({ preventScroll: true });
    }

    renderPopover({ keepSearchFocus = false } = {}) {
        const popover = this.el.popover;
        const { mode, id } = this.popover;
        if (!mode) return;
        const search = popover.querySelector('[data-popover-search]');
        const hadFocus = keepSearchFocus && search && document.activeElement === search;
        const caret = hadFocus ? search.selectionStart : null;
        // A focused row or status button gets focus back after the list is redrawn.
        const active = popover.contains(document.activeElement) && !hadFocus ? document.activeElement : null;
        const activeKey = active
            ? ['data-action', 'data-collection-id', 'data-bm-action'].map(name => (active.hasAttribute(name) ? `[${name}="${CSS.escape(active.getAttribute(name))}"]` : '')).join('')
            : '';

        let html = '';
        if (mode === 'item') html = this.itemPopoverHtml(this.itemById.get(String(id)));
        else if (mode === 'collection') html = this.collectionMenuHtml();
        else if (mode === 'add') html = this.addPopoverHtml();
        else if (mode === 'bulk-status') html = this.bulkStatusHtml();
        else if (mode === 'bulk-collection') html = this.bulkCollectionHtml();
        popover.innerHTML = html;
        const menu = mode === 'collection' || mode === 'bulk-status';
        popover.setAttribute('role', menu ? 'menu' : 'dialog');
        popover.classList.toggle('bm-popover--menu', menu);
        popover.setAttribute('aria-label', this.popoverLabel());

        if (hadFocus) {
            const next = popover.querySelector('[data-popover-search]');
            next?.focus();
            if (caret != null) next?.setSelectionRange(caret, caret);
        } else if (activeKey) {
            popover.querySelector(activeKey)?.focus();
        }
    }

    popoverLabel() {
        const item = this.itemById.get(String(this.popover.id));
        switch (this.popover.mode) {
            case 'item': return t('bookmarks.picker.label', 'Действия и коллекции: {title}', { title: item?.title || '' });
            case 'collection': return t('bookmarks.collection.menu', 'Переименовать, иконка, удалить');
            case 'add': return t('bookmarks.collection.add', 'Добавить');
            case 'bulk-status': return t('bookmarks.select.status', 'Перенести в статус');
            default: return t('bookmarks.select.collection', 'В коллекцию');
        }
    }

    searchHtml(placeholder) {
        return `<label class="field-box field-box--sm">
            ${icon('SEARCH')}
            <input type="search" data-popover-search autocomplete="off" value="${escapeHtml(this.popover.query)}" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}">
        </label>`;
    }

    itemPopoverHtml(item) {
        if (!item) return '';
        const { list, canCreate } = Model.pickerList(this.collections, item.id, this.popover.query);
        const holding = Model.collectionsOf(this.collections, item.id).length;
        const rows = list.map(collection => {
            const on = Model.inCollection(collection, item.id);
            return `<button type="button" class="bm-pick${on ? ' is-on' : ''}" data-bm-action="pick-toggle" data-collection-id="${escapeHtml(collection.id)}" role="checkbox" aria-checked="${on}">
                <span class="bm-pick__box">${on ? icon('CHECK') : ''}</span><span class="bm-pick__name">${escapeHtml(collection.name)}</span><span class="bm-pick__count">${collection.movieIds?.length || 0}</span>
            </button>`;
        }).join('') || `<span class="bm-pick__none">${escapeHtml(this.collections.length ? t('bookmarks.picker.nothing', 'Ничего не найдено') : t('bookmarks.collections.none', 'Коллекций пока нет.'))}</span>`;
        const footer = holding
            ? plural('bookmarks.picker.in', holding, { one: 'В {n} коллекции', few: 'В {n} коллекциях', many: 'В {n} коллекциях', other: 'В {n} коллекциях' })
            : t('bookmarks.picker.in_none', 'Ни в одной коллекции');
        return `<div class="bm-pop__head"><b class="bm-clamp2">${escapeHtml(item.title)}</b></div>
            <div class="bm-pop__statuses bm-actions" role="group" aria-label="${escapeHtml(t('bookmarks.tabs.label', 'Статус'))}" data-focus-id="pop-${escapeHtml(item.id)}">${this.quickButtonsHtml(item, false, { picker: false })}</div>
            ${this.searchHtml(t('bookmarks.picker.search', 'Найти или создать коллекцию'))}
            <div class="bm-pick-list">${rows}</div>
            ${canCreate ? `<button type="button" class="btn btn-sm bm-pick-create" data-bm-action="pick-create">${icon('PLUS')}${escapeHtml(t('bookmarks.picker.create', 'Создать «{name}»', { name: this.popover.query.trim() }))}</button>` : ''}
            <div class="bm-pop__foot"><span>${escapeHtml(footer)}</span><button type="button" class="btn btn-sm" data-bm-action="popover-close">${escapeHtml(t('bookmarks.picker.done', 'Готово'))}</button></div>`;
    }

    collectionMenuHtml() {
        return `<button type="button" class="menu-item" role="menuitem" data-bm-action="collection-edit">${icon('EDIT')}${escapeHtml(t('bookmarks.collection.edit', 'Переименовать и сменить иконку'))}</button>
            <button type="button" class="menu-item delete-item" role="menuitem" data-bm-action="collection-delete">${icon('TRASH')}${escapeHtml(t('bookmarks.collection.delete', 'Удалить коллекцию'))}</button>`;
    }

    addPopoverHtml() {
        const collection = this.collections.find(entry => entry.id === this.state.collectionId);
        if (!collection) return '';
        const candidates = Model.sortItems(
            Model.filterItems(this.bookmarkedItems(), { query: this.popover.query }).filter(item => !Model.inCollection(collection, item.id)),
            'activity'
        ).slice(0, 40);
        const rows = candidates.map(item => `<button type="button" class="bm-pick" data-bm-action="coll-add" data-id="${escapeHtml(item.id)}">
                ${this.thumbHtml(item)}<span class="bm-pick__name">${escapeHtml(item.title)}</span><span class="bm-pick__count">${escapeHtml(String(item.year || ''))}</span>
            </button>`).join('')
            || `<span class="bm-pick__none">${escapeHtml(t('bookmarks.picker.nothing', 'Ничего не найдено'))}</span>`;
        return `${this.searchHtml(t('bookmarks.collection.add_search', 'Найти в закладках'))}
            <div class="bm-pick-list">${rows}</div>
            <div class="bm-pop__foot"><span>${escapeHtml(t('bookmarks.collection.add_hint', 'Из ваших закладок'))}</span><button type="button" class="btn btn-sm" data-bm-action="popover-close">${escapeHtml(t('bookmarks.picker.done', 'Готово'))}</button></div>`;
    }

    bulkStatusHtml() {
        return Model.STATUSES.map(status => `<button type="button" class="menu-item" role="menuitem" data-bm-action="bulk-set-status" data-status="${status}">${icon(STATUS_ICON[status])}${escapeHtml(this.statusLabel(status))}</button>`).join('');
    }

    bulkCollectionHtml() {
        const query = this.popover.query;
        const list = Model.sortCollections(this.collections, 'recent', query);
        const canCreate = Boolean(Model.searchKey(query)) && !this.collections.some(collection => Model.searchKey(collection.name) === Model.searchKey(query));
        const selected = [...this.state.selected];
        const rows = list.map(collection => {
            const holding = selected.filter(id => Model.inCollection(collection, id)).length;
            const state = holding === 0 ? 'false' : holding === selected.length ? 'true' : 'mixed';
            return `<button type="button" class="bm-pick${state === 'true' ? ' is-on' : ''}" data-bm-action="bulk-add" data-collection-id="${escapeHtml(collection.id)}">
                <span class="bm-pick__box">${state === 'true' ? icon('CHECK') : state === 'mixed' ? icon('MINUS') : ''}</span><span class="bm-pick__name">${escapeHtml(collection.name)}</span><span class="bm-pick__count">${collection.movieIds?.length || 0}</span>
            </button>`;
        }).join('') || `<span class="bm-pick__none">${escapeHtml(t('bookmarks.picker.nothing', 'Ничего не найдено'))}</span>`;
        return `${this.searchHtml(t('bookmarks.picker.search', 'Найти или создать коллекцию'))}
            <div class="bm-pick-list">${rows}</div>
            ${canCreate ? `<button type="button" class="btn btn-sm bm-pick-create" data-bm-action="pick-create">${icon('PLUS')}${escapeHtml(t('bookmarks.picker.create', 'Создать «{name}»', { name: query.trim() }))}</button>` : ''}
            <div class="bm-pop__foot"><span>${escapeHtml(t('bookmarks.select.add_hint', 'Добавит все выбранные'))}</span><button type="button" class="btn btn-sm" data-bm-action="popover-close">${escapeHtml(t('bookmarks.picker.done', 'Готово'))}</button></div>`;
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
        if (this.el?.bulk) this.el.bulk.hidden = true;
        if (this.el) this.queueRender();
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
        const bulk = this.el.bulk;
        bulk.hidden = !this.state.selecting || this.state.tab === 'collections';
        if (bulk.hidden) return;
        const count = this.state.selected.size;
        this.el.bulkCount.textContent = t('bookmarks.select.count', 'Выбрано {n}', { n: count });
        bulk.querySelectorAll('[data-bm-action="bulk-status"], [data-bm-action="bulk-collection"], [data-bm-action="bulk-remove"]').forEach(button => { button.disabled = count === 0; });
    }

    async bulkStatus(status) {
        const ids = [...this.state.selected];
        if (!ids.length || !this.uid) return;
        const service = this.favoriteService;
        let failed = 0;
        await eachLimited(ids, BULK_CONCURRENCY, async id => {
            const current = this.bookmarks.get(id);
            if (current?.status === status) return;
            try {
                if (current) await service.updateStatus(this.uid, id, status);
                else await service.addToFavorites(this.uid, this.movieData(id) || { movieId: Number(id) }, status);
                this.applyStatus(id, status);
            } catch (error) {
                failed++;
                console.error('Bookmarks: bulk status failed', id, error);
            }
        });
        this.bulkToast(ids.length - failed, failed, t('bookmarks.toast.bulk_moved', 'Перенесено: {n}'));
        window.navigation?.updateCounts?.();
    }

    async bulkAddToCollection(collectionId) {
        const ids = [...this.state.selected];
        const collection = this.collections.find(entry => entry.id === collectionId);
        if (!collection || !ids.length) return;
        const missing = ids.filter(id => !Model.inCollection(collection, id));
        await eachLimited(missing, BULK_CONCURRENCY, id => this.setInCollection(collectionId, id, true));
        Utils.showToast(t('bookmarks.toast.bulk_added', 'Добавлено в «{name}»', { name: collection.name }), 'success');
        this.renderPopover({ keepSearchFocus: true });
    }

    async bulkRemove() {
        const ids = [...this.state.selected].filter(id => this.bookmarks.has(id));
        if (!ids.length || !(await this.confirmRemove(ids))) return;
        let failed = 0;
        await eachLimited(ids, BULK_CONCURRENCY, async id => {
            try {
                await this.favoriteService.removeFromFavorites(this.uid, id);
                this.state.selected.delete(id);
                this.applyStatus(id, null);
            } catch (error) {
                failed++;
                console.error('Bookmarks: bulk remove failed', id, error);
            }
        });
        this.bulkToast(ids.length - failed, failed, t('bookmarks.toast.bulk_removed', 'Удалено: {n}'));
        window.navigation?.updateCounts?.();
    }

    bulkToast(done, failed, message) {
        if (failed) Utils.showToast(t('bookmarks.toast.bulk_partial', 'Готово {done}, не удалось {failed}', { done, failed }), 'warning');
        else Utils.showToast(message.replace('{n}', String(done)), 'success');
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
