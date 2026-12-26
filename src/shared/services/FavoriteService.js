/**
 * FavoriteService: the user's bookmarks (`favorites/{uid}_{movieId}`).
 *
 * A record holds a status (watching, plan to watch, watched) and the «Избранное» heart, each
 * independent of the other: `status` is null for a film that only has the heart, and a film
 * with neither has no record. `setStatus` and `setFavorite` return the record they replaced,
 * so a page can undo the change with `restoreBookmark`.
 */
class FavoriteService {
    /** The three statuses. «Избранное» is not one of them: it is the `isFavorite` mark. */
    static STATUSES = ['watching', 'plan_to_watch', 'watched'];

    /** The status older records carry instead of `watched` + `isFavorite: true`. */
    static LEGACY_FAVORITE = 'favorite';

    static FAVORITE_MIGRATION_KEY_PREFIX = 'bookmarks_favorite_mark_migrated_v1_';
    static RATING_MIGRATION_KEY_PREFIX = 'bookmarks_rating_watched_migrated_v1_';
    // One-time moves: the account document decides (users/{uid}/settings/migrations, a field per
    // move); the chrome.storage.local key is only a cache that saves the read.
    static MIGRATIONS = {
        favoriteMark: 'bookmarks_favorite_mark_migrated_v1_',
        ratedToWatched: 'bookmarks_rating_watched_migrated_v1_',
        numericIds: 'bookmarks_numeric_ids_migrated_v1_'
    };
    // A move the rules refused (an unapproved account) is not tried again until the browser restarts.
    static MIGRATION_DENIED_KEY = 'bookmarks_migration_denied_v1';
    static deniedMigrations = new Set();
    static MIGRATION_BATCH_SIZE = 400;

    /** A Kinopoisk ID as a number: cards pass it as text. Anything else stays as it is. */
    static movieKey(value) {
        const id = Number(value);
        return Number.isSafeInteger(id) && id > 0 ? id : value;
    }

    /** What the interface shows of a bookmark: `{ status, isFavorite }`; no record is no status and no heart. */
    static stateOf(bookmark) {
        const { status, isFavorite } = FavoriteService.normalizeBookmark(bookmark) || {};
        return { status: status || null, isFavorite: isFavorite === true };
    }

    /** True when the bookmark carries the heart, in the new field or the legacy status. */
    static isFavoriteBookmark(bookmark) {
        return Boolean(bookmark && (bookmark.isFavorite === true || bookmark.status === FavoriteService.LEGACY_FAVORITE));
    }

    /**
     * A bookmark as the rest of the extension reads it: one of the three statuses and a
     * boolean `isFavorite`. A legacy `favorite` record reads as watched with the heart.
     */
    static normalizeBookmark(bookmark) {
        if (!bookmark || typeof bookmark !== 'object') return bookmark;
        if (bookmark.status === FavoriteService.LEGACY_FAVORITE) {
            return { ...bookmark, status: 'watched', isFavorite: true };
        }
        return { ...bookmark, isFavorite: bookmark.isFavorite === true };
    }

    /** Whether a normalized bookmark belongs to a list: a status, `favorite` (hearts) or `all`. */
    static matchesList(bookmark, list) {
        if (!bookmark) return false;
        if (!list || list === 'all') return true;
        if (list === FavoriteService.LEGACY_FAVORITE) return FavoriteService.isFavoriteBookmark(bookmark);
        return FavoriteService.normalizeBookmark(bookmark).status === list;
    }

    /**
     * «Оценка → Просмотрено»: the status a saved rating sets, or null when nothing is written.
     * No status and «Буду смотреть» become «Просмотрено»; «Смотрю» and «Просмотрено»
     * (the legacy favorite included) stay as they are.
     */
    static statusAfterRating(bookmark) {
        const { status } = FavoriteService.stateOf(bookmark);
        return !status || status === 'plan_to_watch' ? 'watched' : null;
    }

    /**
     * The writes of the one-time move of rated titles: `ratedIds` are the rated Kinopoisk ids,
     * `bookmarksById` maps an id to its bookmark. Returns `{ create: [ids], toWatched: [ids] }`,
     * each id once.
     */
    static planRatingMigration(ratedIds, bookmarksById = {}) {
        const create = [];
        const toWatched = [];
        const seen = new Set();
        for (const raw of ratedIds || []) {
            const id = Number(raw);
            if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
            seen.add(id);
            const bookmark = bookmarksById[id] || bookmarksById[String(id)] || null;
            if (FavoriteService.statusAfterRating(bookmark) !== 'watched') continue;
            (bookmark ? toWatched : create).push(id);
        }
        return { create, toWatched };
    }

    constructor(firebaseManager) {
        this.firebaseManager = firebaseManager;
        this.db = firebaseManager.db;
        this.collection = 'favorites';
        this.validStatuses = [...FavoriteService.STATUSES];
    }

    // ---------- this browser's copies of the lists ----------
    // `bookmarks_cache_{uid}` and `collections_cache_{uid}` in chrome.storage.local: `{ [list], timestamp, changedAt }`.
    // Bookmarks makes them from a full read; every write changes them, so its open tabs follow the write
    // and nobody reads the whole list again.

    // A copy has the changes made in this browser; those of another computer are found by reading.
    static COPY_LIFETIME = 60 * 60 * 1000;

    /**
     * Changes the copy of a list, `bookmarks` or `collections`; `change` answers the new list, null
     * empties the copy. With `timestamp: 0` the copy stays on screen, but the next visit reads the list.
     */
    static async changeCopy(list, userId, change, { timestamp } = {}) {
        const key = `${list}_cache_${userId}`;
        try {
            await navigator.locks.request(`copy:${key}`, async () => {
                const copy = (await chrome.storage.local.get(key))[key];
                const items = Array.isArray(copy?.[list]) ? change(copy[list]) : null;
                // Without a list it still says that the lists changed: a full read begun earlier is out of date.
                await chrome.storage.local.set({ [key]: { ...(items ? { ...copy, timestamp: timestamp ?? copy.timestamp, [list]: items } : {}), changedAt: Date.now() } });
            });
        } catch (error) {
            console.warn('FavoriteService: a copy did not follow a change', error);
            await globalThis.chrome?.storage?.local?.remove(key);
        }
    }

    /** A list as this browser keeps it: `{ items, isFresh }`, null when it has to be read. */
    static async storedCopy(list, userId) {
        const key = `${list}_cache_${userId}`;
        const copy = (await chrome.storage.local.get(key))[key];
        return Array.isArray(copy?.[list])
            ? { items: copy[list], isFresh: Date.now() - (copy.timestamp || 0) < FavoriteService.COPY_LIFETIME }
            : null;
    }

    /** The same for the screen: with the user's changes that are still on their way to the database. */
    static async readCopy(list, userId) {
        const copy = await FavoriteService.storedCopy(list, userId);
        return copy && { ...copy, items: FavoriteService.withKept(list, userId, copy.items) };
    }

    /**
     * Makes a list read whole at `readAt` the copy.
     * @returns {Promise<boolean>} false: the list was changed after that, so the read does not have everything
     */
    static keepCopy(list, userId, items, readAt) {
        const key = `${list}_cache_${userId}`;
        return navigator.locks.request(`copy:${key}`, async () => {
            const copy = (await chrome.storage.local.get(key))[key];
            if (copy?.changedAt >= readAt) return false;
            await chrome.storage.local.set({ [key]: { [list]: items, timestamp: readAt } });
            return true;
        });
    }

    /**
     * Brings the copy of the bookmarks up to date; pages follow it through `chrome.storage.onChanged`. The
     * list is read whole when there is no copy, when it is an hour old, or when the database counts another
     * number of films in «Смотрю» or «Буду смотреть»: they were changed on another computer.
     * @returns {Promise<Object[]|null>} the list when it was read, null when the copy holds
     */
    async refreshCopy(userId) {
        // The changes closed pages left are written first, and that needs the sign-in.
        if ((await this.firebaseManager.getVisitor())?.uid !== userId) return null;
        await this.finishKept(userId);
        const copy = await FavoriteService.storedCopy('bookmarks', userId);
        if (copy?.isFresh) {
            const same = await Promise.all(['watching', 'plan_to_watch'].map(async status => {
                // A count that was not answered says nothing against the copy.
                const total = await this.getFavoritesCount(userId, status).catch(() => null);
                return total === null || total === copy.items.filter(bookmark => bookmark.status === status).length;
            }));
            if (same.every(Boolean)) return null;
        }
        const readAt = Date.now();
        const list = await this.getFavorites(userId, 'all', 'createdAt', 'desc', { throwOnError: true });
        // Changed while it was read: the copy has that change and the list may not. A copy that could not
        // be written still leaves the page the list.
        const holds = await FavoriteService.keepCopy('bookmarks', userId, list, readAt).catch(() => true);
        return holds ? list : this.refreshCopy(userId);
    }

    /**
     * After a write: the copy of the bookmarks gets the same change, open pages follow it and the
     * achievements are counted again.
     * @param {string} userId
     * @param {Array<{movieId: number, bookmark: Object|null}>} [films] - as they are now, null for one
     *   that is gone; without them the copy is emptied and the next page reads the list whole
     */
    async invalidateBookmarksCache(userId, films = null) {
        try {
            if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                const changed = new Set(films?.map(film => String(film.movieId)));
                await FavoriteService.changeCopy('bookmarks', userId, list => films && [
                    ...films.map(film => film.bookmark).filter(Boolean),
                    ...list.filter(bookmark => !changed.has(String(bookmark.movieId)))
                ]);
            }
            // «Буду смотреть» and «Смотрю» count for achievements.
            globalThis.firebaseManager?.markAchievementsPending?.(userId);
        } catch (error) {
            console.warn('FavoriteService: Failed to invalidate cache', error);
        }
    }

    /** The film's fields of a bookmark: those `movieData` has and the stored record does not. */
    static filmFields(movieData = {}, stored = null) {
        const isEmpty = value => (Array.isArray(value) ? value.length === 0 : !value);
        const fields = {
            movieTitle: movieData.movieTitle || movieData.name,
            // The English interface names a film in English: these are its other names.
            movieTitleRu: movieData.movieTitleRu || movieData.searchTitle,
            movieTitleOriginal: movieData.movieTitleOriginal || movieData.alternativeName,
            posterPath: movieData.posterPath || movieData.posterUrl,
            releaseYear: movieData.releaseYear || movieData.year,
            genres: movieData.genres,
            description: movieData.description,
            kpRating: movieData.kpRating,
            imdbRating: movieData.imdbRating,
            avgRating: movieData.avgRating,
            userRating: movieData.userRating,
            notes: movieData.notes,
            type: movieData.type,
            seasonsInfo: movieData.seasonsInfo
        };
        return Object.fromEntries(Object.entries(fields).filter(([key, value]) => !isEmpty(value) && isEmpty(stored?.[key])));
    }

    /** The film as a waiting change carries it. */
    static filmOf(movie) {
        return { kinopoiskId: movie.kinopoiskId, ...FavoriteService.filmFields(movie) };
    }

    /** The stored record of a film: `{ movieId, ref, previous }`, `previous` null when there is none. */
    async readStored(userId, movieData) {
        if (!userId) throw new Error('User ID is required');
        const suppliedId = movieData?.movieId || movieData?.id || movieData?.kinopoiskId;
        if (!suppliedId) throw new Error('Movie data with movieId is required');
        const movieId = FavoriteService.movieKey(suppliedId);
        const kinopoiskId = FavoriteService.movieKey(movieData.kinopoiskId);
        if (typeof kinopoiskId === 'number' && typeof movieId === 'number' && kinopoiskId !== movieId) {
            console.warn('FavoriteService: Refusing bookmark with conflicting movie IDs', { movieId, kinopoiskId });
            throw new Error('Movie ID conflicts with Kinopoisk ID');
        }
        const ref = this.db.collection(this.collection).doc(`${userId}_${movieId}`);
        const doc = await ref.get();
        return { movieId, ref, previous: doc.exists ? doc.data() || {} : null };
    }

    /** Writes `changes` over the stored record, or creates it from the film data. */
    async writeStored(userId, { movieId, ref, previous }, movieData, changes) {
        const stamp = firebase.firestore.FieldValue.serverTimestamp();
        const fields = {
            ...(previous ? {} : {
                movieTitle: '', movieTitleRu: '', posterPath: '', releaseYear: null, genres: [], description: '',
                kpRating: 0, imdbRating: 0, avgRating: 0, userRating: 0, notes: '', type: null, seasonsInfo: [],
                status: null, isFavorite: false, createdAt: stamp, favoritedAt: stamp
            }),
            ...FavoriteService.filmFields(movieData, previous),
            // A legacy favorite is watched with the heart; a change of one keeps the other.
            ...(previous?.status === FavoriteService.LEGACY_FAVORITE ? { status: 'watched', isFavorite: true } : {}),
            ...changes,
            userId,
            movieId,
            updatedAt: stamp
        };
        const now = Date.now();
        await ref.set(fields, { merge: true });
        const times = Object.fromEntries(Object.keys(fields).filter(name => fields[name] === stamp).map(name => [name, now]));
        const bookmark = FavoriteService.normalizeBookmark({ id: ref.id, ...previous, ...fields, ...times });
        await this.invalidateBookmarksCache(userId, [{ movieId, bookmark }]);

        // Not on a change of a film already listed.
        if (!previous) FavoriteService.tellMascot('added');
        return bookmark;
    }

    /**
     * The mascot catches a kernel thrown from the control that added a film, and waves to one that
     * left every list (src/shared/mascot/Mascot.js).
     */
    static tellMascot(type) {
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type } }));
    }

    /**
     * Adds the film data a stored bookmark lacks. Not a change by the user, so `updatedAt`
     * stays and the film keeps its place in the lists.
     */
    async completeBookmark(userId, bookmark, movieData) {
        const fields = FavoriteService.filmFields(movieData, bookmark);
        if (!Object.keys(fields).length) return;
        await this.db.collection(this.collection).doc(`${userId}_${bookmark.movieId}`).update(fields);
        await this.invalidateBookmarksCache(userId, [{ movieId: bookmark.movieId, bookmark: { ...bookmark, ...fields } }]);
    }

    async deleteStored(userId, { movieId, ref }) {
        await ref.delete();
        await this.invalidateBookmarksCache(userId, [{ movieId, bookmark: null }]);
        FavoriteService.tellMascot('removed');
        return null;
    }

    /** The status as it is stored; throws on anything that is not one. */
    checkStatus(status) {
        if (!this.validStatuses.includes(status)) {
            throw new Error(`Invalid status. Must be one of: ${this.validStatuses.join(', ')}`);
        }
        return status;
    }

    /**
     * Sets the film's status. The heart stays as it is.
     * @param {string} userId
     * @param {Object} movieData - `movieId` and, for a film without a record, its film data
     * @param {string} status
     * @returns {Promise<{bookmark: Object|null, previous: Object|null}>} the bookmark after the
     *   write and the record before it, for `restoreBookmark`
     */
    async setStatus(userId, movieData, status) {
        this.checkStatus(status);
        const stored = await this.readStored(userId, movieData);
        return { bookmark: await this.writeStored(userId, stored, movieData, { status }), previous: stored.previous };
    }

    /**
     * Takes `status` off. A film left with the heart alone keeps its record, one left with
     * nothing loses it; one that has got another status meanwhile keeps that status.
     * @returns {Promise<{bookmark: Object|null, previous: Object|null}>} as `setStatus`
     */
    async clearStatus(userId, movieId, status) {
        const stored = await this.readStored(userId, { movieId });
        const { previous } = stored;
        let bookmark = FavoriteService.normalizeBookmark(previous);
        if (FavoriteService.stateOf(previous).status === status) {
            bookmark = FavoriteService.isFavoriteBookmark(previous)
                ? await this.writeStored(userId, stored, {}, { status: null, isFavorite: true })
                : await this.deleteStored(userId, stored);
        }
        return { bookmark, previous };
    }

    /**
     * Puts or takes the «Избранное» heart. The status stays as it is: a film without one gets
     * a record with the heart alone, and loses it together with the heart.
     * @returns {Promise<{bookmark: Object|null, previous: Object|null}>} as `setStatus`
     */
    async setFavorite(userId, movieData, isFavorite) {
        const stored = await this.readStored(userId, movieData);
        const { previous } = stored;
        let bookmark = null;
        if (isFavorite) bookmark = await this.writeStored(userId, stored, movieData, { isFavorite: true });
        else if (FavoriteService.stateOf(previous).status) bookmark = await this.writeStored(userId, stored, {}, { isFavorite: false });
        else if (previous) await this.deleteStored(userId, stored);
        return { bookmark, previous };
    }

    /**
     * Puts back the record a change replaced (`previous` of `setStatus` or `setFavorite`); null deletes it.
     * @returns {Promise<{bookmark: Object|null}>}
     */
    async restoreBookmark(userId, movieId, previous) {
        const ref = this.db.collection(this.collection).doc(`${userId}_${FavoriteService.movieKey(movieId)}`);
        if (!previous) return { bookmark: await this.deleteStored(userId, { movieId, ref }) };
        await ref.set(previous);
        const bookmark = FavoriteService.normalizeBookmark({ id: ref.id, ...previous });
        await this.invalidateBookmarksCache(userId, [{ movieId, bookmark }]);
        return { bookmark };
    }

    /** Puts a film, or several at once, into a collection or takes them out. */
    async setInCollection(userId, movieId, { collectionId, inCollection }) {
        const collections = new CollectionService();
        const movieIds = [movieId].flat();
        if (inCollection) await collections.addMovieToCollection(collectionId, ...movieIds);
        else await collections.removeMovieFromCollection(collectionId, ...movieIds);
    }

    // ---------- many films at once ----------

    /** The stored records of many films: `[{ movieId, ref, previous }]`, `previous` null when there is none. */
    async readMany(userId, movieIds) {
        const collection = this.db.collection(this.collection);
        // By record ID, not by the `movieId` field: older records keep that one as text.
        const films = new Map(movieIds.map(FavoriteService.movieKey).map(movieId => [`${userId}_${movieId}`, movieId]));
        const names = [...films.keys()];
        const documentId = firebase.firestore.FieldPath.documentId();
        const PART = 30;
        const records = new Map();
        await Promise.all(Array.from({ length: Math.ceil(names.length / PART) }, async (_, index) => {
            const snapshot = await collection.where(documentId, 'in', names.slice(index * PART, (index + 1) * PART)).get();
            snapshot.forEach(doc => records.set(doc.id, doc.data()));
        }));
        return names.map(name => ({ movieId: films.get(name), ref: collection.doc(name), previous: records.get(name) || null }));
    }

    /**
     * One change of many bookmarks: `{ status }`, or null to remove them. A film without a record is left out.
     * @returns {Promise<Array<{movieId: number, bookmark: Object|null, previous: Object}>>} for `restoreMany`
     */
    async changeMany(userId, movieIds, changes) {
        if (changes) this.checkStatus(changes.status);
        const updatedAt = firebase.firestore.FieldValue.serverTimestamp();
        const films = (await this.readMany(userId, movieIds)).filter(film => film.previous).map(({ movieId, ref, previous }) => {
            // The heart is written too: a legacy favorite has it in its status.
            const changed = changes && { ...FavoriteService.stateOf(previous), ...changes };
            return {
                movieId, previous, bookmark: changed && { id: ref.id, ...previous, ...changed, updatedAt: Date.now() },
                write: batch => (changed ? batch.update(ref, { ...changed, updatedAt }) : batch.delete(ref))
            };
        });
        await this.writeMany(userId, films);
        if (!changes && films.length) FavoriteService.tellMascot('removed');
        return films.map(({ movieId, bookmark, previous }) => ({ movieId, bookmark, previous }));
    }

    /** Puts back the records `changeMany` replaced: what it answered. */
    async restoreMany(userId, movieIds, films) {
        const collection = this.db.collection(this.collection);
        const restored = films.map(({ movieId, previous }) => {
            const ref = collection.doc(`${userId}_${movieId}`);
            return { movieId, bookmark: FavoriteService.normalizeBookmark({ id: ref.id, ...previous }), write: batch => batch.set(ref, previous) };
        });
        await this.writeMany(userId, restored);
    }

    /** Writes many bookmarks, `[{ movieId, bookmark, write }]`; the copy follows every batch that was written. */
    async writeMany(userId, films) {
        const size = FavoriteService.MIGRATION_BATCH_SIZE;
        for (let start = 0; start < films.length; start += size) {
            const part = films.slice(start, start + size);
            await this.commitInBatches(part.map(film => film.write));
            await this.invalidateBookmarksCache(userId, part);
        }
    }

    // ---------- changes that outlive the page ----------
    // A page shows a change at the press and writes it after that. Until the database has it, the
    // change is kept in this browser, so a page that is left meanwhile leaves it to the next one.

    static KEPT_KEY_PREFIX = 'bookmark_changes_v1_';

    /** The user's changes on their way to the database, oldest first. */
    static kept(userId) {
        // A Firestore timestamp is kept as its two numbers.
        const revive = (key, value) => (Number.isInteger(value?.seconds) && Number.isInteger(value.nanoseconds)
            ? new firebase.firestore.Timestamp(value.seconds, value.nanoseconds) : value);
        return JSON.parse(localStorage.getItem(FavoriteService.KEPT_KEY_PREFIX + userId) || '[]', revive);
    }

    static keep(userId, changes) {
        const key = FavoriteService.KEPT_KEY_PREFIX + userId;
        try {
            if (changes.length) localStorage.setItem(key, JSON.stringify(changes));
            else localStorage.removeItem(key);
        } catch (error) {
            console.warn('FavoriteService: a change is written without being kept', error);
        }
    }

    static drop(userId, id) {
        FavoriteService.keep(userId, FavoriteService.kept(userId).filter(change => change.id !== id));
    }

    /** The changes that will be made: one taken back before it was written is not, and neither is its undo. */
    static standing(changes) {
        const undone = new Set(changes.map(change => change.undoes));
        return changes.filter(change => !undone.has(change.id) && !(change.undoes && change.value === undefined));
    }

    /** What a change makes of a film: the fields it sets, or nothing when the film leaves the lists. */
    static OUTCOMES = {
        setStatus: (state, value) => ({ ...state, status: value }),
        clearStatus: (state, value) => ({ ...state, status: state.status === value ? null : state.status }),
        setFavorite: (state, value) => ({ ...state, isFavorite: value }),
        restoreBookmark: (state, value) => value,
        changeMany: (state, value) => value && { ...state, ...value },
        restoreMany: (state, value, movieId) => value.find(film => film.movieId === movieId)?.previous
    };

    /** A list as it will be once the user's kept changes are written: a page opened right after a press shows it. */
    static withKept(list, userId, items) {
        const changes = FavoriteService.standing(FavoriteService.kept(userId));
        if (!changes.length) return items;
        if (list === 'collections') {
            return changes.filter(change => change.method === 'setInCollection')
                .reduce((collections, { movieId, movieIds = [movieId], value }) => collections.map(collection => (collection.id === value.collectionId ? {
                    ...collection,
                    movieIds: [...(collection.movieIds || []).filter(id => !movieIds.includes(id)), ...(value.inCollection ? movieIds : [])]
                } : collection)), items);
        }
        const films = new Map(items.map(bookmark => [Number(bookmark.movieId), bookmark]));
        const now = Date.now();
        for (const { method, movieId, movieIds = [movieId], movie, value } of changes) {
            // 0: the film is still to be found on Kinopoisk.
            for (const id of method in FavoriteService.OUTCOMES ? movieIds.filter(Boolean) : []) {
                const before = films.get(id);
                const after = FavoriteService.OUTCOMES[method](FavoriteService.stateOf(before), value, id);
                if (after?.status || after?.isFavorite) {
                    films.set(id, {
                        createdAt: now, favoritedAt: now, ...before, ...FavoriteService.filmFields(movie, before), movieId: id, updatedAt: now, ...after
                    });
                } else {
                    films.delete(id);
                }
            }
        }
        return [...films.values()];
    }

    /**
     * Runs `work` in a change's turn, in every tab: the changes of one `queue` follow one another, and
     * one of many films (`movieIds`) waits for all the others and they for it.
     */
    static inTurn(userId, { queue, movieIds }, work, options = {}) {
        return navigator.locks.request(`bookmarks:${userId}`, { mode: movieIds ? 'exclusive' : 'shared' },
            () => navigator.locks.request(queue, options, work));
    }

    /**
     * Makes a change: `{ queue, movieId, method, movie, value }`, where `method` is one of the writes
     * above; `movieIds` instead of `movieId` for one of many films. `prepare(change)` runs when its
     * turn comes: it may complete the change, answer false when nothing is left to write, or throw.
     * Waits for Firebase to confirm the saved sign-in; rejects with `unauthenticated` when it is gone.
     * @returns {Promise<Object|null>} what `method` answers
     */
    async write(userId, { id = crypto.randomUUID(), movie, ...change }, prepare = null) {
        const earlier = this.finishKept(userId);
        change = { id, ...change, ...(movie ? { movie: FavoriteService.filmOf(movie) } : {}) };
        FavoriteService.keep(userId, [...FavoriteService.kept(userId), change]);
        try {
            if ((await this.firebaseManager.getVisitor())?.uid !== userId) {
                throw Object.assign(new Error('The account is not signed in any more'), { code: 'unauthenticated' });
            }
            await earlier;
            return await FavoriteService.inTurn(userId, change, async () => {
                if (prepare) {
                    if (await prepare(change) === false) return null;
                    FavoriteService.keep(userId, FavoriteService.kept(userId).map(other => (other.id === id ? change : other)));
                }
                return this.apply(userId, change);
            });
        } finally {
            FavoriteService.drop(userId, id);
        }
    }

    /** Puts a film into a collection or takes it out, as `write()` does. */
    writeInCollection(userId, collectionId, movieId, inCollection) {
        return this.write(userId, {
            queue: `collection:${collectionId}:${movieId}`, movieId, method: 'setInCollection', value: { collectionId, inCollection }
        });
    }

    apply(userId, { method, movieId, movieIds, movie, value }) {
        return this[method](userId, movieIds || (movie ? { ...movie, movieId } : movieId), value);
    }

    /**
     * Makes the changes closed pages left here. Runs once per page, before its first read, so that
     * the page shows them; a film still to be found on Kinopoisk is not waited for.
     */
    finishKept(userId) {
        this.finished ||= {};
        this.finished[userId] ||= this.finishLeft(userId, FavoriteService.kept(userId));
        return this.finished[userId];
    }

    async finishLeft(userId, left) {
        if (!left.length) return;
        // Written only as their author, and pages read before Firebase has confirmed the saved sign-in.
        const visitor = await this.firebaseManager.getVisitor().catch(() => null);
        if (visitor?.uid !== userId) return;
        await Promise.all([...Map.groupBy(left, change => change.queue).values()].map(changes => {
            const finished = FavoriteService.inTurn(userId, changes[0],
                // Taken: the page that made them is still open and writes them itself.
                lock => lock && this.finishQueue(userId, changes), { ifAvailable: true })
                .catch(error => console.warn('FavoriteService: a change left by a closed page waits for the next one', error));
            return changes[0].movieId || changes[0].movieIds ? finished : null;
        }));
    }

    async finishQueue(userId, changes) {
        const waiting = new Set(FavoriteService.kept(userId).map(change => change.id));
        changes = changes.filter(change => waiting.has(change.id));
        const standing = new Set(FavoriteService.standing(changes));
        let found = 0;
        for (const change of changes) {
            if (standing.has(change)) {
                found ||= change.movieIds || change.movieId || await this.findFilm(change.item);
                try {
                    if (found) await this.apply(userId, { ...change, movieId: found });
                    else MovieCardActions.report(MovieCardActions.refusal('not_found', 'error'), change.item);
                } catch (error) {
                    // Only what the rules refuse is given up; the rest waits for the next page.
                    if (!FavoriteService.isPermissionError(error)) throw error;
                }
            }
            FavoriteService.drop(userId, change.id);
        }
    }

    /**
     * The Kinopoisk ID of a film pressed on a card without one; 0 when it is not there. Throws when
     * the search did not finish or this page has none.
     */
    async findFilm(item) {
        const search = new HomeMovieNavigationService({ kinopoiskService: firebaseManager.getKinopoiskService() });
        const found = await search.resolve(item, { reportFailure: true });
        if (found?.failed) throw new Error('The search did not finish');
        return Number(found?.kinopoiskId) || 0;
    }

    /**
     * Remove a movie from bookmarks completely, its heart included
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<boolean>} - false when there was no record
     */
    async removeFromFavorites(userId, movieId) {
        if (!userId || !movieId) return false;
        const stored = await this.readStored(userId, { movieId });
        if (!stored.previous) return false;
        await this.deleteStored(userId, stored);
        return true;
    }

    /**
     * «Оценка → Просмотрено» after a saved rating. Returns `{ status, previousStatus, previous }`
     * when it wrote (`previous`: the record before it, null when there was none), else null.
     * `movieData` names a newly created bookmark.
     */
    async applyRatingRule(userId, movieId, movieData = null) {
        const id = Number(movieId);
        if (!userId || !Number.isSafeInteger(id) || id <= 0) return null;
        const film = { ...(movieData || {}), movieId: id, name: movieData?.name || movieData?.movieTitle || '' };
        const stored = await this.readStored(userId, film);
        const status = FavoriteService.statusAfterRating(stored.previous);
        if (!status) return null;
        await this.writeStored(userId, stored, film, { status });
        return { status, previousStatus: FavoriteService.stateOf(stored.previous).status, previous: stored.previous };
    }

    /** Undoes `applyRatingRule`: the record goes back to what it was. */
    async undoRatingRule(userId, movieId, change) {
        if (change) await this.restoreBookmark(userId, movieId, change.previous || null);
    }

    migrationsRef(userId) {
        return this.db.collection('users').doc(userId).collection('settings').doc('migrations');
    }

    static isPermissionError(error) {
        return error?.code === 'permission-denied' || /permission/i.test(String(error?.message || ''));
    }

    /**
     * Whether a one-time move is done or must wait: the local cache, a refusal earlier in this
     * browser session, then the account document. An unreadable account document also waits
     * (the move is tried on a later visit), so a move never runs on a guess.
     */
    async isMigrationDone(userId, name) {
        const localKey = `${FavoriteService.MIGRATIONS[name]}${userId}`;
        const deniedKey = `${userId}:${name}`;
        if (FavoriteService.deniedMigrations.has(deniedKey)) return true;
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return true;
            if ((await chrome.storage.local.get(localKey))?.[localKey]) return true;
            if (chrome.storage.session) {
                const key = FavoriteService.MIGRATION_DENIED_KEY;
                if ((await chrome.storage.session.get(key))?.[key]?.[deniedKey]) return true;
            }
        } catch {
            return true;
        }
        try {
            const doc = await this.migrationsRef(userId).get();
            const done = doc.exists ? doc.data()?.[name] : null;
            if (!done) return false;
            await chrome.storage.local.set({ [localKey]: done });
            return true;
        } catch (error) {
            console.warn('FavoriteService: migration state not read; the move waits', error);
            return true;
        }
    }

    async markMigrationDone(userId, name) {
        const now = Date.now();
        try {
            await this.migrationsRef(userId).set({ [name]: now }, { merge: true });
        } catch (error) {
            console.warn('FavoriteService: migration state not saved to the account', error);
        }
        try {
            await chrome.storage.local.set({ [`${FavoriteService.MIGRATIONS[name]}${userId}`]: now });
        } catch (error) {
            console.warn('FavoriteService: migration cache not saved', error);
        }
    }

    async markMigrationDenied(userId, name) {
        const deniedKey = `${userId}:${name}`;
        FavoriteService.deniedMigrations.add(deniedKey);
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.session) return;
            const key = FavoriteService.MIGRATION_DENIED_KEY;
            const denied = (await chrome.storage.session.get(key))?.[key] || {};
            await chrome.storage.session.set({ [key]: { ...denied, [deniedKey]: Date.now() } });
        } catch { /* this page only */ }
    }

    /** Runs a one-time move once per account; a refusal by the rules stops it for this browser session. */
    async runMigrationOnce(userId, name, work, empty) {
        if (!userId || await this.isMigrationDone(userId, name)) return empty;
        try {
            const result = await work();
            await this.markMigrationDone(userId, name);
            return result;
        } catch (error) {
            if (FavoriteService.isPermissionError(error)) await this.markMigrationDenied(userId, name);
            throw error;
        }
    }

    /** Commits `writes` (functions taking a batch) in Firestore batches. */
    async commitInBatches(writes) {
        for (let start = 0; start < writes.length; start += FavoriteService.MIGRATION_BATCH_SIZE) {
            const batch = this.db.batch();
            writes.slice(start, start + FavoriteService.MIGRATION_BATCH_SIZE).forEach(write => write(batch));
            await batch.commit();
        }
    }

    /** Writes a one-time move. The page may be left before its end, so the copy counts as old from the start. */
    async commitMove(userId, writes) {
        if (!writes.length) return;
        await FavoriteService.changeCopy('bookmarks', userId, list => list, { timestamp: 0 });
        await this.commitInBatches(writes);
        await this.invalidateBookmarksCache(userId);
    }

    /**
     * One-time move of legacy `favorite` records to `watched` + `isFavorite: true`.
     * Idempotent; marked done (account + local cache) only after every batch is written.
     * @returns {Promise<number>} how many records were moved (0 when already done)
     */
    async migrateLegacyFavorites(userId) {
        return this.runMigrationOnce(userId, 'favoriteMark', () => this.moveLegacyFavorites(userId), 0);
    }

    async moveLegacyFavorites(userId) {
        const snapshot = await this.db.collection(this.collection)
            .where('userId', '==', userId)
            .where('status', '==', FavoriteService.LEGACY_FAVORITE)
            .get();
        const refs = [];
        snapshot.forEach(doc => refs.push(doc.ref));
        const stamp = firebase.firestore.FieldValue.serverTimestamp();
        await this.commitMove(userId, refs.map(ref => batch => batch.update(ref, { status: 'watched', isFavorite: true, updatedAt: stamp })));
        return refs.length;
    }

    /**
     * One-time move of rated titles by the «оценка → Просмотрено» rule: a rated film without
     * a bookmark becomes «Просмотрено», a rated one in «Буду смотреть» moves there.
     * `loadMovies(ids)` returns `{ id: movie }` to name new bookmarks (optional).
     * @returns {Promise<{created: number, moved: number}>}
     */
    async migrateRatedToWatched(userId, { loadMovies = null } = {}) {
        return this.runMigrationOnce(userId, 'ratedToWatched', () => this.moveRatedToWatched(userId, loadMovies), { created: 0, moved: 0 });
    }

    async moveRatedToWatched(userId, loadMovies) {
        const ratingsSnapshot = await this.db.collection('ratings').where('userId', '==', userId).get();
        const ratedIds = [];
        ratingsSnapshot.forEach(doc => {
            const data = doc.data() || {};
            const score = Number(data.rating);
            if (Number.isInteger(score) && score >= 1 && score <= 10) ratedIds.push(data.movieId);
        });
        const bookmarksSnapshot = await this.db.collection(this.collection).where('userId', '==', userId).get();
        const bookmarksById = {};
        bookmarksSnapshot.forEach(doc => {
            const data = doc.data() || {};
            if (data.movieId != null) bookmarksById[Number(data.movieId)] = data;
        });

        const plan = FavoriteService.planRatingMigration(ratedIds, bookmarksById);
        let movies = {};
        if (plan.create.length && typeof loadMovies === 'function') {
            try { movies = (await loadMovies(plan.create)) || {}; } catch (error) {
                console.warn('FavoriteService: titles for rated films not loaded', error);
            }
        }
        const stamp = firebase.firestore.FieldValue.serverTimestamp();
        const collection = this.db.collection(this.collection);
        const writes = [
            ...plan.toWatched.map(id => batch => batch.update(collection.doc(`${userId}_${id}`), { status: 'watched', updatedAt: stamp })),
            ...plan.create.map(id => {
                const movie = movies[id] || movies[String(id)] || {};
                return batch => batch.set(collection.doc(`${userId}_${id}`), {
                    userId,
                    movieId: id,
                    movieTitle: movie.name || movie.movieTitle || '',
                    movieTitleRu: movie.name || '',
                    movieTitleOriginal: movie.alternativeName || movie.originalName || '',
                    posterPath: movie.posterUrl || movie.posterPath || movie.poster || '',
                    releaseYear: movie.year || movie.releaseYear || null,
                    genres: Array.isArray(movie.genres) ? movie.genres : [],
                    type: movie.type || null,
                    status: 'watched',
                    isFavorite: false,
                    createdAt: stamp,
                    updatedAt: stamp
                }, { merge: true });
            })
        ];
        await this.commitMove(userId, writes);
        return { created: plan.create.length, moved: plan.toWatched.length };
    }

    /**
     * One-time move of IDs saved as text (cards used to pass the attribute as it is) to numbers:
     * `getBookmarksBatch` and the lists compare numbers.
     * @returns {Promise<number>} how many records were changed
     */
    async migrateNumericIds(userId) {
        return this.runMigrationOnce(userId, 'numericIds', () => this.moveNumericIds(userId), 0);
    }

    async moveNumericIds(userId) {
        const snapshot = await this.db.collection(this.collection).where('userId', '==', userId).get();
        const writes = [];
        snapshot.forEach(doc => {
            const { movieId } = doc.data() || {};
            const id = FavoriteService.movieKey(movieId);
            if (typeof movieId === 'string' && typeof id === 'number') writes.push(batch => batch.update(doc.ref, { movieId: id }));
        });
        await this.commitMove(userId, writes);
        return writes.length;
    }

    /**
     * Get user's bookmarks with sorting and filtering by status
     * @param {string} userId - User ID
     * @param {string} status - Filter by status ('all', 'watching', 'plan_to_watch', 'favorite')
     * @param {string} sortBy - Field to sort by
     * @param {string} order - Sort order: 'asc' or 'desc'
     * @param {Object} [options]
     * @param {boolean} [options.throwOnError=false] - Rethrow read failures instead of
     *   returning an empty list, so callers can tell "no bookmarks" from "offline"
     * @returns {Promise<Array>} - Array of entries
     */
    async getFavorites(userId, status = 'all', sortBy = 'createdAt', order = 'desc', options = {}) {
        try {
            if (!userId) {
                return [];
            }
            await this.finishKept(userId);

            // «Смотрю» and «Буду смотреть» are read by status; «Просмотрено» also takes the
            // legacy «favorite» status; «Избранное» (a field or that status) and «all» read
            // every bookmark of the user. The list is checked again in memory.
            let query = this.db.collection(this.collection).where('userId', '==', userId);
            if (status === 'watching' || status === 'plan_to_watch') query = query.where('status', '==', status);
            else if (status === 'watched') query = query.where('status', 'in', ['watched', FavoriteService.LEGACY_FAVORITE]);
            const snapshot = await query.get();
            const favorites = [];

            snapshot.forEach(doc => {
                const bookmark = { id: doc.id, ...doc.data() };
                if (FavoriteService.matchesList(bookmark, status)) favorites.push(FavoriteService.normalizeBookmark(bookmark));
            });

            // Memory sort
            favorites.sort((a, b) => {
                let valA = a[sortBy];
                let valB = b[sortBy];

                // Handle dates (Firestore Timestamp)
                if (valA && typeof valA.toDate === 'function') valA = valA.toDate();
                if (valB && typeof valB.toDate === 'function') valB = valB.toDate();
                
                // Fallback for missing values
                if (!valA) valA = 0;
                if (!valB) valB = 0;

                if (valA < valB) return order === 'asc' ? -1 : 1;
                if (valA > valB) return order === 'asc' ? 1 : -1;
                return 0;
            });

            return favorites;
        } catch (error) {
            console.error('Error getting bookmarks:', error);
            if (options.throwOnError) throw error;
            return [];
        }
    }

    /** How many films a person has in «Смотрю» or «Буду смотреть». Rejects when the database does not answer. */
    async getFavoritesCount(userId, status) {
        await this.finishKept(userId);
        const total = await this.firebaseManager.countDocuments(this.collection,
            [{ field: 'userId', value: userId }, { field: 'status', value: status }]);
        if (total === null) throw Object.assign(new Error('The bookmarks were not counted'), { code: 'unavailable' });
        return total;
    }

    /**
     * Check if a movie is in bookmarks (and optionally check specific status)
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<Object|null>} - Returns the document data if found, null otherwise
     */
    async getBookmark(userId, movieId, { throwOnError = false } = {}) {
        try {
            if (!userId || !movieId) {
                return null;
            }
            await this.finishKept(userId);

            const docId = `${userId}_${movieId}`;
            const doc = await this.db.collection(this.collection).doc(docId).get();

            if (doc.exists) {
                return FavoriteService.normalizeBookmark({ id: doc.id, ...doc.data() });
            }
            return null;
        } catch (error) {
            console.error('Error checking bookmark:', error);
            if (throwOnError) throw error;
            return null;
        }
    }

    /**
     * The bookmarks of these films, from a fresh copy of the list or by their records.
     * @param {string} userId - User ID
     * @param {Array<number>} movieIds - Array of Kinopoisk movie IDs
     * @param {Object} [options]
     * @param {(bookmarks: Object) => void} [options.onRead] - takes the copy at any age for the answer, and gets
     *   what the records say when it was old
     * @returns {Promise<Object>} - Map of movieId to bookmark data
     */
    async getBookmarksBatch(userId, movieIds, { onRead } = {}) {
        try {
            const ids = (movieIds || []).map(Number).filter(Boolean);
            if (!userId || ids.length === 0) return {};
            const read = async () => {
                await this.finishKept(userId);
                return Object.fromEntries((await this.readMany(userId, ids)).filter(film => film.previous)
                    .map(({ movieId, ref, previous }) => [movieId, FavoriteService.normalizeBookmark({ id: ref.id, ...previous })]));
            };
            const copy = await FavoriteService.readCopy('bookmarks', userId);
            if (!copy || !(copy.isFresh || onRead)) return await read();
            if (!copy.isFresh) read().then(onRead).catch(error => console.warn('[FavoriteService] The bookmarks of the films were not checked:', error));
            const wanted = new Set(ids);
            return Object.fromEntries(copy.items.filter(bookmark => wanted.has(Number(bookmark.movieId))).map(bookmark => [bookmark.movieId, bookmark]));
        } catch (error) {
            console.error('Error checking bookmarks batch:', error);
            return {};
        }
    }

    /** Whether the user already has `limit` hearts. Reads at most that many records. */
    async isFavoritesLimitReached(userId, limit) {
        try {
            const snapshot = await this.db.collection(this.collection)
                .where('userId', '==', userId)
                .where('isFavorite', '==', true)
                .limit(limit)
                .get();
            return snapshot.size >= limit;
        } catch (error) {
            console.error('Error checking favorites limit:', error);
            return false; // Fail safe, allow adding if check fails
        }
    }

    // Deprecated / Alias methods for backward compatibility during migration
    async isFavorite(userId, movieId) {
        const item = await this.getBookmark(userId, movieId);
        return FavoriteService.isFavoriteBookmark(item);
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = FavoriteService;
}
if (typeof window !== 'undefined') {
    window.FavoriteService = FavoriteService;
}
