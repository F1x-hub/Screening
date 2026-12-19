/**
 * Quick actions from the movie-card menu, shared by Search, Ratings, Bookmarks, Home and Catalogue:
 * the three bookmark statuses (watching, watched, plan to watch), the «Избранное»
 * heart and the collection items. One handler, so a button behaves the same on every page.
 *
 * Behaviour:
 * - A film has one status at most. Choosing the shown status removes the bookmark;
 *   choosing another one switches to it.
 * - Guests get a sign-in toast; nothing is written.
 * - The card repaints at once and rolls back when the write fails.
 * - A second click on the same film (or collection item) while a write is in flight is ignored.
 * - The heart is a mark on top of the status (`isFavorite`); on a film without a bookmark
 *   it also makes the film «Просмотрено». Favorites keep their 50-film limit.
 *
 * Pages supply only what differs between them:
 *   getUser()                      signed-in user or null
 *   getMovie(movieId, card)        film data for a new bookmark (null when unknown)
 *   getStatus(movieId)             optional: the page's own record of the status
 *                                  (defaults to what the card shows)
 *   confirmRemove(movieId, bookmark)   optional: resolves false to keep the bookmark; the
 *                                  bookmark itself comes with syncOnOpen
 *   onStatusChange(movieId, next, previous, card)   optional, after a saved change
 *   getFavorite(movieId)           optional: the page's own record of the heart
 *   onFavoriteChange(movieId, isFavorite, bookmark, card)   optional, after a saved heart
 *   getCollectionService()         CollectionService or null
 *   getCollections()               the page's collection list (its movieIds are kept current)
 *   onCollectionChange(movieId, collectionId, inCollection)   optional, after a saved change
 *   syncOnOpen                     true on pages that draw cards without reading bookmarks:
 *                                  the film's bookmark is read when its menu opens, and an
 *                                  action waits for that read
 *   resolveMovieId(card)           with syncOnOpen: finds the Kinopoisk ID of a card drawn
 *                                  without one (0 or null when there is no match)
 */
class MovieCardActions {
    static STATUS_BY_ACTION = {
        'toggle-watching': 'watching',
        'toggle-watched': 'watched',
        'toggle-watchlist': 'plan_to_watch'
    };

    /** Toast keys under `movie_card.toast.` for each status. */
    static TOAST_PREFIX = {
        favorite: 'favorite',
        watching: 'watching',
        watched: 'watched',
        plan_to_watch: 'watchlist'
    };

    static FAVORITES_LIMIT = 50;

    constructor(options = {}) {
        this.options = options;
        this.pending = new Set();
        this.syncing = new WeakMap();
        this.synced = new WeakMap();
        this.bookmarks = new WeakMap();
    }

    /** True for the actions this handler owns. */
    static handles(action) {
        return action === 'toggle-collection' || action === 'toggle-favorite'
            || Object.hasOwn(MovieCardActions.STATUS_BY_ACTION, action);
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
        if (this.options.syncOnOpen) {
            root?.addEventListener('mc-menu-open', event => {
                const card = event.target.closest?.('.movie-card-component');
                if (!card || !this.options.getUser?.()?.uid || this.isWriting(card)) return;
                this.sync(card).catch(error => console.warn('MovieCardActions: bookmark read failed', error));
            });
        }
        return this;
    }

    /**
     * Runs the action of a menu button. Returns false when the action is not a
     * quick action, so the page can handle it.
     */
    handle(button) {
        const action = button?.getAttribute?.('data-action');
        if (!MovieCardActions.handles(action)) return false;
        const card = button.closest('.movie-card-component');
        if (this.options.syncOnOpen && card) {
            void this.runSynced(button, card, action);
            return true;
        }
        const movieId = button.getAttribute('data-movie-id') || card?.getAttribute('data-movie-id');
        if (movieId) this.run(movieId, action, button);
        return true;
    }

    run(movieId, action, button) {
        if (action === 'toggle-collection') {
            const collectionId = button.getAttribute('data-collection-id');
            if (collectionId) this.toggleCollection(movieId, collectionId, button);
        } else if (action === 'toggle-favorite') {
            this.toggleFavorite(movieId, button);
        } else {
            this.toggleStatus(movieId, MovieCardActions.STATUS_BY_ACTION[action], button);
        }
    }

    isWriting(card) {
        const movieId = card.dataset.movieId;
        return this.pending.has(`status:${movieId}`) || this.pending.has(`favorite:${movieId}`);
    }

    /** Runs an action once the card shows the stored bookmark; what was asked for already may be there. */
    async runSynced(button, card, action) {
        if (!this.options.getUser?.()?.uid) {
            this.toast('sign_in', 'warning');
            return;
        }
        if (this.isWriting(card)) return;
        const key = action === 'toggle-favorite' ? 'favorite' : MovieCardActions.STATUS_BY_ACTION[action];
        const attribute = key && typeof MovieCard !== 'undefined' ? MovieCard.menuItem(key).attribute : '';
        const shown = attribute && button.getAttribute(attribute);
        let movieId;
        try {
            movieId = this.synced.get(card) || await this.sync(card);
        } catch (error) {
            console.error('MovieCardActions: bookmark read failed', error);
            this.toast('status_error', 'error');
            return;
        }
        if (!movieId) {
            this.toast('not_found', 'error');
            return;
        }
        const now = attribute && button.getAttribute(attribute);
        if (attribute && now !== shown) {
            this.toast(`${MovieCardActions.TOAST_PREFIX[key]}_${now === 'true' ? 'added' : 'removed'}`, 'success');
            return;
        }
        // The write changes the bookmark: the next action reads it again.
        this.synced.delete(card);
        this.run(movieId, action, button);
    }

    /** Reads the film's bookmark into the card's menu. Resolves to its Kinopoisk ID, 0 when there is none. */
    sync(card) {
        const running = this.syncing.get(card);
        if (running) return running;
        this.synced.delete(card);
        const menuButton = card.querySelector('.mc-menu-btn');
        menuButton?.setAttribute('aria-busy', 'true');
        const job = this.readBookmark(card).finally(() => {
            this.syncing.delete(card);
            menuButton?.removeAttribute('aria-busy');
        });
        this.syncing.set(card, job);
        return job;
    }

    async readBookmark(card) {
        const uid = this.options.getUser?.()?.uid;
        let movieId = Number(card.dataset.movieId) || 0;
        if (!movieId) {
            movieId = Number(await this.options.resolveMovieId?.(card)) || 0;
            if (!movieId) return 0;
            card.dataset.movieId = String(movieId);
        }
        const bookmark = await this.favoriteService().getBookmark(uid, movieId, { throwOnError: true });
        this.paint(card, bookmark?.status || null);
        this.paintFavorite(card, bookmark?.isFavorite === true);
        this.synced.set(card, movieId);
        this.bookmarks.set(card, bookmark);
        return movieId;
    }

    t(key) {
        return window.i18n?.get(`movie_card.toast.${key}`) || key;
    }

    toast(key, type) {
        if (typeof Utils !== 'undefined') Utils.showToast(this.t(key), type);
    }

    favoriteService() {
        return this.options.favoriteService
            || (typeof firebaseManager !== 'undefined' ? firebaseManager.getFavoriteService() : null);
    }

    currentStatus(movieId, card) {
        const fromPage = this.options.getStatus?.(movieId);
        if (fromPage !== undefined) return fromPage || null;
        return typeof MovieCard !== 'undefined' ? MovieCard.statusFromCard(card) : null;
    }

    paint(card, status) {
        if (card && typeof MovieCard !== 'undefined') MovieCard.setStatusButtons(card, status);
    }

    async toggleStatus(movieId, status, button) {
        const user = this.options.getUser?.();
        if (!user?.uid) {
            this.toast('sign_in', 'warning');
            return;
        }

        const key = `status:${movieId}`;
        if (this.pending.has(key)) return;
        this.pending.add(key);

        const card = button?.closest?.('.movie-card-component') || null;
        try {
            const service = this.favoriteService();
            if (!service) return;

            const previous = this.currentStatus(movieId, card);
            const next = previous === status ? null : status;

            if (next === null && this.options.confirmRemove && !(await this.options.confirmRemove(movieId, this.bookmarks.get(card)))) return;

            const movie = previous === null && next !== null ? this.options.getMovie?.(movieId, card) : null;
            if (previous === null && next !== null && !movie) {
                console.warn('MovieCardActions: no film data to bookmark', movieId);
                return;
            }

            this.paint(card, next);

            try {
                if (next === null) {
                    await service.removeFromFavorites(user.uid, movieId);
                } else if (previous === null) {
                    await service.addToFavorites(user.uid, { ...movie, movieId }, next);
                } else {
                    await service.updateStatus(user.uid, movieId, next);
                }
            } catch (error) {
                console.error('MovieCardActions: status write failed', error);
                this.paint(card, previous);
                this.toast('status_error', 'error');
                return;
            }

            const changed = next ?? previous;
            this.toast(`${MovieCardActions.TOAST_PREFIX[changed]}_${next === null ? 'removed' : 'added'}`, 'success');
            this.options.onStatusChange?.(movieId, next, previous, card);
            window.navigation?.updateCounts?.();
        } finally {
            this.pending.delete(key);
        }
    }

    currentFavorite(movieId, card) {
        const fromPage = this.options.getFavorite?.(movieId);
        if (fromPage !== undefined) return Boolean(fromPage);
        return typeof MovieCard !== 'undefined' ? MovieCard.favoriteFromCard(card) : false;
    }

    paintFavorite(card, isFavorite) {
        if (card && typeof MovieCard !== 'undefined') MovieCard.setFavoriteButton(card, isFavorite);
    }

    /** The «Избранное» heart: on or off, the status stays (none becomes «Просмотрено»). */
    async toggleFavorite(movieId, button) {
        const user = this.options.getUser?.();
        if (!user?.uid) {
            this.toast('sign_in', 'warning');
            return;
        }

        const key = `favorite:${movieId}`;
        if (this.pending.has(key)) return;
        this.pending.add(key);

        const card = button?.closest?.('.movie-card-component') || null;
        try {
            const service = this.favoriteService();
            if (!service) return;

            const previous = this.currentFavorite(movieId, card);
            const next = !previous;
            const previousStatus = this.currentStatus(movieId, card);

            if (next) {
                const limitReached = await service.isFavoritesLimitReached(user.uid, MovieCardActions.FAVORITES_LIMIT);
                if (limitReached) {
                    this.toast('favorites_limit', 'warning');
                    return;
                }
            }

            const movie = this.options.getMovie?.(movieId, card) || null;
            if (next && previousStatus === null && !movie) {
                console.warn('MovieCardActions: no film data to bookmark', movieId);
                return;
            }

            this.paintFavorite(card, next);
            if (next && button) {
                button.classList.add('animating');
                setTimeout(() => button.classList.remove('animating'), 600);
            }

            let bookmark = null;
            try {
                bookmark = await service.setFavorite(user.uid, { ...(movie || {}), movieId }, next);
            } catch (error) {
                console.error('MovieCardActions: favorite write failed', error);
                this.paintFavorite(card, previous);
                this.toast('status_error', 'error');
                return;
            }

            this.toast(`favorite_${next ? 'added' : 'removed'}`, 'success');
            if (previousStatus === null && bookmark?.status) {
                this.paint(card, bookmark.status);
                this.options.onStatusChange?.(movieId, bookmark.status, null, card);
            }
            this.options.onFavoriteChange?.(movieId, next, bookmark, card);
            window.navigation?.updateCounts?.();
        } finally {
            this.pending.delete(key);
        }
    }

    findCollection(collectionId) {
        return (this.options.getCollections?.() || []).find(collection => collection.id === collectionId) || null;
    }

    async toggleCollection(movieId, collectionId, button) {
        const service = this.options.getCollectionService?.();
        if (!service) return;

        const key = `collection:${movieId}:${collectionId}`;
        if (this.pending.has(key)) return;
        this.pending.add(key);

        try {
            const collection = this.findCollection(collectionId);
            const wasIn = collection
                ? (collection.movieIds || []).some(id => String(id) === String(movieId))
                : button?.getAttribute('data-in-collection') === 'true';

            MovieCard.setCollectionItemState(button, !wasIn);
            try {
                await service.toggleMovieInCollection(collectionId, Number(movieId));
            } catch (error) {
                console.error('MovieCardActions: collection write failed', error);
                MovieCard.setCollectionItemState(button, wasIn);
                this.toast('collection_error', 'error');
                return;
            }

            if (collection) {
                collection.movieIds = (collection.movieIds || []).filter(id => String(id) !== String(movieId));
                if (!wasIn) collection.movieIds.push(Number(movieId));
            }
            this.toast(wasIn ? 'collection_removed' : 'collection_added', 'success');
            this.options.onCollectionChange?.(movieId, collectionId, !wasIn);
        } finally {
            this.pending.delete(key);
        }
    }
}

if (typeof window !== 'undefined') {
    window.MovieCardActions = MovieCardActions;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieCardActions };
}
