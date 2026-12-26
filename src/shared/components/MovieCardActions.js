/**
 * Quick actions of the film menus: the three bookmark statuses (watching, watched, plan to
 * watch), the «Избранное» heart and the collection items. One handler for every page that has
 * them, so a button behaves the same everywhere.
 *
 * Behaviour:
 * - A film has one status at most: choosing the shown one takes it off, another one replaces
 *   it. The heart does not touch the status. Hearts keep their 50-film limit.
 * - A press is answered at once: the buttons repaint, and the toast offers «Отменить», which
 *   puts back the whole stored bookmark, its note included. The write follows
 *   (`FavoriteService.write()`); a page left before it ends leaves it to the next one.
 * - The writes of one film run one after another. After a failed one the page shows what is
 *   stored plus the changes still waiting, and a toast says so.
 * - The same before Firebase has confirmed the saved sign-in: the account this browser keeps is
 *   taken for the user, and the write waits. Guests get a toast with «Войти»; nothing is written.
 * - A menu shows what is stored now: the film's bookmark and the collections are read as it
 *   opens, and already while the pointer is on its button. Pages need not read bookmarks for it.
 *   This browser's copy of the collections is there first: rows that come into an open menu
 *   push it to another side of its button.
 *
 * Pages supply only what differs between them:
 *   getUser()                      signed-in user or null
 *   getMovie(movieId, card)        film data for a new bookmark (null when unknown)
 *   getStatus(movieId, card), getFavorite(movieId, card)   optional: the page's own record of
 *                                  the film (undefined: what the card shows)
 *   onChange(movieId, { status, isFavorite }, card)   optional: the state to show. Called at the
 *                                  press, after an undo, when a failed write is rolled back and
 *                                  when a menu has read the bookmark
 *   wholeMovie(movieId)            optional, for pages that draw a film before all its data has come:
 *                                  waits for it, so that a bookmark is written with it
 *   getItem(card)                  on pages whose cards are drawn without a Kinopoisk ID: the TMDB
 *                                  film of the card
 *   resolveMovie(item, options)    finds that film on Kinopoisk, as HomeMovieNavigationService does
 */
class MovieCardActions {
    static STATUS_BY_ACTION = {
        'toggle-watching': 'watching',
        'toggle-watched': 'watched',
        'toggle-watchlist': 'plan_to_watch'
    };

    /** Toast keys under `movie_card.toast.` for the heart and each status. */
    static TOAST_PREFIX = {
        favorite: 'favorite',
        watching: 'watching',
        watched: 'watched',
        plan_to_watch: 'watchlist'
    };

    static FAVORITES_LIMIT = 50;

    /** What a menu read less than this ago it does not ask for again. */
    static FRESH_MS = 10_000;

    /** The menu opened last, and the account's collections: one list for every menu of the page. */
    static menu = null;
    static known = null;

    /** The account whose sign-in this browser keeps. */
    static savedUid = null;

    constructor(options = {}) {
        this.options = options;
        // Films with changes on their way to the database.
        this.films = new Set();
        this.lookups = new WeakMap();
        // Card (or film page header) → its last read of the bookmark.
        this.reads = new WeakMap();
        this.presses = 0;
    }

    /** True for the actions this handler owns. */
    static handles(action) {
        return action === 'toggle-collection' || action === 'toggle-favorite'
            || Object.hasOwn(MovieCardActions.STATUS_BY_ACTION, action);
    }

    /** The card of a menu or of its button; on the film page, the header that names its film. */
    static holderOf(node) {
        return node?.closest?.('.movie-card-component, [data-movie-id]') || null;
    }

    /**
     * Handles quick actions inside `root` on click, so they run once per press and
     * work from the keyboard (Enter/Space on a menu item). Returns this handler.
     */
    bind(root) {
        root?.addEventListener('click', event => {
            if (event.button !== 0) return;
            const button = event.target.closest?.('[data-action]');
            if (!button || !root.contains(button)) return;
            if (!MovieCardActions.handles(button.getAttribute('data-action'))) return;
            event.preventDefault();
            event.stopPropagation();
            this.handle(button);
        });
        root?.addEventListener('pointerover', event => {
            const holder = MovieCardActions.holderOf(event.target.closest?.('.mc-menu-btn'));
            if (!holder) return;
            void this.readCollections();
            // A film without a number waits for the menu: finding it costs a search.
            if (Number(holder.dataset.movieId)) void this.readBookmark(holder);
        });
        root?.addEventListener('mc-menu-open', event => void this.completeMenu(event.target));
        root?.addEventListener('mc-drop', event => {
            event.stopPropagation();
            void this.addDropped(event.target);
        });
        return this;
    }

    /**
     * Runs the action of a menu button. Returns false when the action is not a
     * quick action, so the page can handle it.
     */
    handle(button) {
        const action = button?.getAttribute?.('data-action');
        if (!MovieCardActions.handles(action)) return false;
        const holder = MovieCardActions.holderOf(button);
        if (action === 'toggle-collection') void this.toggleCollection(holder, button.dataset.collectionId);
        else void this.toggle(holder?.dataset.movieId || '', action, button.closest('.movie-card-component'));
        return true;
    }

    /** Shows a toast; `actionKey` + `onAction` add its button. Returns it for `dismiss()`. */
    static toast(key, type, actionKey = '', onAction = null, { name = '' } = {}) {
        if (typeof Utils === 'undefined') return null;
        const text = (window.i18n?.get(`movie_card.toast.${key}`) || key).replace('{name}', name);
        return Utils.showToast(text, type, undefined, onAction ? { actionLabel: window.i18n?.get(actionKey) || actionKey, onAction } : {});
    }

    /** Whose buttons these are; until Firebase has confirmed the saved sign-in, the account this browser keeps. */
    uid() {
        const manager = globalThis.firebaseManager;
        return (this.options.getUser?.() || manager?.getCurrentUser?.())?.uid || (manager?.isAuthReady ? null : MovieCardActions.savedUid);
    }

    static askToSignIn() {
        MovieCardActions.toast('sign_in', 'warning', 'navbar.sign_in', () => window.navigation?.showAuthModal?.('login'));
    }

    favoriteService() {
        return this.options.favoriteService || firebaseManager.getFavoriteService();
    }

    /** An error that names its own toast instead of the general «Не удалось…». */
    static refusal(toast, type) {
        return Object.assign(new Error(toast), { toast, type });
    }

    /** Says why a change was not made. A film without a single match on Kinopoisk can be opened: its page sorts that out. */
    static report(error, item = null, message = 'status_error') {
        if (error.code === 'unauthenticated') {
            MovieCardActions.askToSignIn();
            return;
        }
        if (!error.toast) console.error('MovieCardActions: the change was not saved', error);
        MovieCardActions.toast(error.toast || message, error.type || 'error', 'movie_card.open_film',
            error.toast === 'not_found' && item ? () => { window.location.href = Utils.filmUrl(item); } : null, { name: item?.title });
    }

    static stateOf(bookmark) {
        return { status: bookmark?.status || null, isFavorite: bookmark?.isFavorite === true };
    }

    // ---------- statuses and the heart ----------

    /** What the page shows of a film: its own record, else the buttons of the card. */
    shownState(movieId, card) {
        const status = this.options.getStatus?.(movieId, card);
        const isFavorite = this.options.getFavorite?.(movieId, card);
        // Bookmarks answers for every film and has no such cards (nor their script).
        const drawn = status === undefined || isFavorite === undefined ? MovieCard.bookmarkOf(card) : {};
        return {
            status: (status === undefined ? drawn.status : status) || null,
            isFavorite: Boolean(isFavorite === undefined ? drawn.isFavorite : isFavorite)
        };
    }

    /** False once the account the change was made in has been left: its buttons are not ours any more. */
    isCurrent(film) {
        return film.uid === this.uid();
    }

    /**
     * The film's changes still on their way, or null. A page that repaints from a read of its
     * own leaves such a film alone: the read is older than the press.
     */
    pending(movieId, card = null) {
        const id = Number(movieId);
        return [...this.films].find(film => this.isCurrent(film)
            && ((card && film.card === card) || (id && Number(film.movieId) === id))) || null;
    }

    /** A film with its stored state and the changes on their way there, oldest first. */
    film(movieId, card) {
        const uid = this.uid();
        return this.pending(movieId, card) || {
            uid, movieId, card, saved: this.shownState(movieId, card), changes: [], toast: null,
            queue: `bookmark:${uid}:${Number(movieId) || crypto.randomUUID()}`
        };
    }

    /** The state to show: what is stored with the waiting changes over it. */
    static stateToShow(film) {
        return Object.assign({}, film.saved, ...film.changes.map(change => change.patch));
    }

    /** Repaints every card of the film: the page may have drawn it anew, or show it twice. */
    show(film) {
        if (!this.isCurrent(film)) return;
        const { movieId, card } = film;
        const state = MovieCardActions.stateToShow(film);
        const cards = new Set(card ? [card] : []);
        if (Number(movieId)) {
            document.querySelectorAll(`.movie-card-component[data-movie-id="${Number(movieId)}"]`).forEach(item => cards.add(item));
        }
        cards.forEach(item => MovieCard.setBookmark(item, state));
        this.options.onChange?.(movieId, state, card);
    }

    /** Turns a status or the heart on when it is not shown, off when it is. Resolves once it is written. */
    async toggle(movieId, action, card = null) {
        try {
            // In the first moments of a page nobody is known yet: such a press is not a guest's.
            if (!this.uid()) await globalThis.firebaseManager?.getVisitor?.();
        } catch (error) {
            MovieCardActions.report(error);
            return;
        }
        if (!this.uid()) {
            MovieCardActions.askToSignIn();
            return;
        }
        const film = this.film(movieId, card);
        const shown = MovieCardActions.stateToShow(film);
        // Read now: by the time of the write the page may have dropped the film from its list.
        const movie = this.options.getMovie?.(movieId, card)
            || { name: card?.querySelector('.mc-title')?.textContent.trim() || '' };

        if (action === 'toggle-favorite') {
            const isFavorite = !shown.isFavorite;
            await this.change(film, { isFavorite }, `favorite_${isFavorite ? 'added' : 'removed'}`,
                { method: 'setFavorite', movie, value: isFavorite });
            return;
        }
        const status = MovieCardActions.STATUS_BY_ACTION[action];
        const off = shown.status === status;
        await this.change(film, { status: off ? null : status }, `${MovieCardActions.TOAST_PREFIX[status]}_${off ? 'removed' : 'added'}`,
            off ? { method: 'clearStatus', value: status } : { method: 'setStatus', movie, value: status });
    }

    /**
     * A card given to the mascot (src/shared/mascot/Mascot.js) goes to «Буду смотреть». A film that has
     * a status keeps it, so the stored one is read first.
     */
    async addDropped(card) {
        try {
            if (!this.uid()) await globalThis.firebaseManager?.getVisitor?.();
        } catch { /* toggle() meets the same error and tells of it */ }
        await this.readBookmark(card);
        const movieId = card.dataset.movieId || '';
        const { status } = MovieCardActions.stateToShow(this.film(movieId, card));
        if (status) MovieCardActions.toast(`${MovieCardActions.TOAST_PREFIX[status]}_already`, 'info');
        else await this.toggle(movieId, 'toggle-watchlist', card);
    }

    /**
     * Shows `patch` at once and starts its write, `step` as `FavoriteService.write()` takes it. The
     * toast can undo it; `undoes` is the change such an undo takes back.
     */
    change(film, patch, message, step, undoes = null) {
        const before = MovieCardActions.stateToShow(film);
        const change = { id: crypto.randomUUID(), patch, step, undoes, written: null, saved: null };
        // The previous toast of the film would undo what this change builds on.
        film.toast?.dismiss?.();
        this.presses += 1;
        this.films.add(film);
        film.changes.push(change);
        this.show(film);
        film.toast = MovieCardActions.toast(message, 'success', 'confirm_dialog.undo', undoes ? null
            : () => {
                if (this.isCurrent(film)) void this.change(this.film(film.movieId, film.card), before, 'undone', { method: 'restoreBookmark' }, change);
            });
        change.saved = this.save(film, change);
        return change.saved;
    }

    async save(film, change) {
        const { id, step, undoes } = change;
        const item = Number(film.movieId) ? null : this.options.getItem?.(film.card);
        try {
            const written = await this.favoriteService().write(film.uid, {
                id, queue: film.queue, movieId: Number(film.movieId) || 0, item, ...step,
                ...(undoes ? { undoes: undoes.id, value: undoes.written?.previous } : {})
            }, next => this.prepare(film, change, next));
            if (written) {
                change.written = written;
                film.saved = MovieCardActions.stateOf(written.bookmark);
            }
        } catch (error) {
            film.toast?.dismiss?.();
            MovieCardActions.report(error, item);
        }
        const shown = MovieCardActions.stateToShow(film);
        film.changes.splice(film.changes.indexOf(change), 1);
        if (!film.changes.length) this.films.delete(film);
        const now = MovieCardActions.stateToShow(film);
        if (now.status !== shown.status || now.isFavorite !== shown.isFavorite) this.show(film);
    }

    /** Completes a change when its turn comes; false when nothing is left to write. */
    async prepare(film, { step, undoes }, next) {
        film.movieId = next.movieId = Number(film.movieId) || await this.lookUp(film.card);
        if (!film.movieId) throw MovieCardActions.refusal('not_found', 'error');
        if (undoes) {
            await undoes.saved;
            // A change that was not written has nothing to put back.
            if (!undoes.written) return false;
            next.value = undoes.written.previous;
        }
        const whole = next.movie && await this.options.wholeMovie?.(film.movieId);
        if (whole) next.movie = FavoriteService.filmOf(whole);
        if (step.method === 'setFavorite' && step.value
            && await this.favoriteService().isFavoritesLimitReached(film.uid, MovieCardActions.FAVORITES_LIMIT)) {
            throw MovieCardActions.refusal('favorites_limit', 'warning');
        }
        return true;
    }

    // ---------- what an opened menu shows ----------

    /** Fills the menu that is opening: with what is known at once, then with what is stored now. */
    async completeMenu(menu) {
        const holder = MovieCardActions.holderOf(menu);
        if (!holder) return;
        MovieCardActions.menu = menu;
        this.showCollections();
        void this.readCollections();
        const button = menu.previousElementSibling;
        button?.setAttribute('aria-busy', 'true');
        await this.readBookmark(holder);
        button?.removeAttribute('aria-busy');
    }

    /** The Kinopoisk ID of a card drawn without one, 0 when there is none. Looked up once at a time. */
    lookUp(card) {
        if (Number(card?.dataset.movieId)) return Number(card.dataset.movieId);
        let lookup = this.lookups.get(card);
        if (!lookup) {
            lookup = (async () => {
                try {
                    const found = await this.options.resolveMovie?.(this.options.getItem(card), { reportFailure: true });
                    if (found?.failed) throw MovieCardActions.refusal('search_failed', 'error');
                    const movieId = Number(found?.kinopoiskId) || 0;
                    if (movieId) MovieCard.setMovieId(card, movieId);
                    return movieId;
                } finally {
                    this.lookups.delete(card);
                }
            })();
            this.lookups.set(card, lookup);
        }
        return lookup;
    }

    /** Reads the bookmark of a card's film and shows it, unless that was just done. */
    readBookmark(holder) {
        const uid = this.uid();
        if (!uid || this.pending(holder.dataset.movieId, holder)) return null;
        let read = this.reads.get(holder);
        if (read?.uid !== uid || Date.now() - read.at > MovieCardActions.FRESH_MS) {
            read = { uid, at: Date.now(), done: this.sync(holder, uid) };
            this.reads.set(holder, read);
        }
        return read.done;
    }

    async sync(holder, uid) {
        const card = holder.matches('.movie-card-component') ? holder : null;
        const { presses } = this;
        try {
            const movieId = Number(holder.dataset.movieId) || await this.lookUp(card);
            if (!movieId) return;
            const bookmark = await this.favoriteService().getBookmark(uid, movieId, { throwOnError: true });
            // A press made meanwhile is newer than this answer.
            if (this.presses !== presses) this.reads.delete(holder);
            else this.show({ uid, movieId, card, saved: MovieCardActions.stateOf(bookmark), changes: [] });
        } catch (error) {
            this.reads.delete(holder);
            console.warn('MovieCardActions: bookmark read failed', error);
        }
    }

    // ---------- collections ----------

    collections() {
        const uid = this.uid();
        if (MovieCardActions.known?.uid !== uid) {
            MovieCardActions.known = { uid, list: [], readAt: 0, presses: 0, reading: false, writing: 0, last: null };
        }
        return MovieCardActions.known;
    }

    async readCollections() {
        const known = this.collections();
        if (!known.uid || known.reading || known.writing || Date.now() - known.readAt < MovieCardActions.FRESH_MS) return;
        const { uid, presses } = known;
        known.reading = true;
        try {
            const copy = known.readAt ? null : await FavoriteService.readCopy('collections', uid);
            if (copy && known.presses === presses) {
                known.list = copy.items;
                this.showCollections();
            }
            const readAt = Date.now();
            const list = await new CollectionService().getCollections({ throwOnError: true });
            // A press made meanwhile is newer than this answer.
            if (known.presses === presses) {
                if (JSON.stringify(list) !== JSON.stringify(known.list)) void FavoriteService.keepCopy('collections', uid, list, readAt);
                Object.assign(known, { list, readAt: Date.now() });
            }
        } catch (error) {
            console.warn('MovieCardActions: the collections were not read', error);
        } finally {
            known.reading = false;
        }
        this.showCollections();
    }

    /** Puts the collections known now into the menu opened last. */
    showCollections() {
        const holder = MovieCardActions.holderOf(MovieCardActions.menu);
        if (holder) MovieCard.showCollections(MovieCardActions.menu, this.collections().list, collection => MovieCardActions.isIn(collection, holder));
    }

    /** A film still without a number is in the lists as its card. */
    static isIn(collection, holder) {
        return (collection.movieIds || []).some(id => id === holder || Number(id) === Number(holder.dataset.movieId));
    }

    putInCollection(holder, collectionId, inCollection) {
        const collection = this.collections().list.find(item => item.id === collectionId);
        if (!collection) return;
        const movieId = Number(holder.dataset.movieId);
        collection.movieIds = (collection.movieIds || []).filter(id => id !== holder && Number(id) !== movieId);
        if (inCollection) collection.movieIds.push(movieId || holder);
        this.showCollections();
    }

    toggleCollection(holder, collectionId) {
        const collection = this.collections().list.find(item => item.id === collectionId);
        return collection && this.setInCollection(holder, collectionId, !MovieCardActions.isIn(collection, holder));
    }

    /** Puts the film into a collection or takes it out: shown at once, written as a bookmark is; the toast can undo it. */
    async setInCollection(holder, collectionId, inCollection, message = inCollection ? 'collection_added' : 'collection_removed') {
        const known = this.collections();
        if (!known.uid) return;
        const movieId = Number(holder.dataset.movieId) || 0;
        const item = movieId ? null : this.options.getItem?.(holder);
        const earlier = known.last;
        known.presses += 1;
        known.writing += 1;
        this.putInCollection(holder, collectionId, inCollection);
        const toast = MovieCardActions.toast(message, 'success', 'confirm_dialog.undo', message === 'undone' ? null
            : () => {
                if (this.collections() === known) void this.setInCollection(holder, collectionId, !inCollection, 'undone');
            });
        try {
            const write = this.favoriteService().write(known.uid, {
                queue: `collection:${collectionId}:${movieId || `tmdb-${item?.tmdbId}`}`, movieId, item,
                method: 'setInCollection', value: { collectionId, inCollection }
            }, async change => {
                await earlier;
                change.movieId ||= await this.lookUp(holder);
                if (!change.movieId) throw MovieCardActions.refusal('not_found', 'error');
            });
            known.last = write.catch(() => null);
            await write;
        } catch (error) {
            toast?.dismiss?.();
            MovieCardActions.report(error, item, 'collection_error');
            known.readAt = 0;
            if (this.collections() === known) this.putInCollection(holder, collectionId, !inCollection);
        } finally {
            known.writing -= 1;
        }
    }
}

if (typeof window !== 'undefined') {
    window.MovieCardActions = MovieCardActions;
    void window.firebaseManager?.savedUserId?.().then(uid => { MovieCardActions.savedUid = uid; });
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieCardActions };
}
