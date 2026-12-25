/**
 * Reaction notifications shown when the user opens an extension page.
 *
 * Firestore cost: the server keeps one inbox document per user
 * (`userNotifications/{uid}`). This module reads it with a single document
 * get at most once per CHECK_INTERVAL_MS across all extension pages (the
 * result is shared through chrome.storage.local), never subscribes to it, and
 * writes once, when the card is closed or its last reaction is opened. A
 * reaction opened before that is remembered here alone (`opened`).
 */

export const NOTIFICATION_COLLECTION = 'userNotifications';
export const CHECK_INTERVAL_MS = 10 * 60 * 1000;
export const MAX_VISIBLE_ITEMS = 3;
const STORAGE_PREFIX = 'reactionInbox_';
const ROOT_ID = 'reactionInbox';
const CLOSE_ICON = '<svg data-icon="CLOSE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg>';

/**
 * Milliseconds from a Firestore Timestamp, a serialized timestamp, a Date,
 * a number, or an ISO string. Unknown values are 0.
 * @param {*} value
 * @returns {number}
 */
export function toMillis(value) {
    if (!value) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'object' && Number.isFinite(Number(value.seconds))) {
        return Number(value.seconds) * 1000 + Math.floor(Number(value.nanoseconds || 0) / 1e6);
    }
    const parsed = Date.parse(String(value));
    return Number.isFinite(parsed) ? parsed : 0;
}

function safeHttpsUrl(value) {
    const text = String(value ?? '').trim();
    try {
        return new URL(text).protocol === 'https:' ? text : null;
    } catch {
        return null;
    }
}

/**
 * Entries newer than the inbox read stamp, newest first, in a plain
 * serializable shape.
 * @param {Object|null} inbox - userNotifications document data
 * @returns {Array<Object>}
 */
export function getUnreadReactions(inbox) {
    if (!inbox || !Array.isArray(inbox.reactions)) return [];
    const readAt = toMillis(inbox.reactionsReadAt);
    return inbox.reactions
        .map(item => ({
            key: String(item?.key || ''),
            ratingId: item?.ratingId ? String(item.ratingId) : null,
            movieId: item?.movieId != null ? String(item.movieId) : null,
            movieName: item?.movieName ? String(item.movieName) : null,
            reactorName: item?.reactorName ? String(item.reactorName) : null,
            reactorPhoto: safeHttpsUrl(item?.reactorPhoto),
            reactions: (Array.isArray(item?.reactions) ? item.reactions : []).slice(0, 3).map(reaction => ({
                emoji: reaction?.emoji ? String(reaction.emoji) : null,
                imageUrl: safeHttpsUrl(reaction?.imageUrl),
                label: String(reaction?.label || reaction?.id || '')
            })),
            createdAt: toMillis(item?.createdAt)
        }))
        .filter(item => item.key && item.createdAt > readAt)
        .sort((a, b) => b.createdAt - a.createdAt);
}

function defaultStorage() {
    const local = typeof chrome !== 'undefined' ? chrome?.storage?.local : null;
    if (!local?.get) return null;
    return {
        get: async key => (await local.get([key]))?.[key] ?? null,
        set: async (key, value) => local.set({ [key]: value }),
        remove: async key => local.remove([key])
    };
}

/** The film page, opened on the rating that got the reaction. */
function defaultMovieUrl(movieId, ratingId) {
    return `${Utils.filmUrl({ movieId })}${ratingId ? `&ratingId=${encodeURIComponent(ratingId)}` : ''}`;
}

/** One reaction as it was seen: a changed one keeps its key and gets a new time. */
const seenId = item => `${item.key}@${item.createdAt}`;

/** What this browser keeps of an inbox: when it was read, what is unread and what was seen. */
const NOTHING_KEPT = { checkedAt: 0, unread: [], seenUntil: 0, opened: [] };

export class ReactionNotificationCenter {
    /**
     * @param {Object} options
     * @param {Object} options.db - Firestore (compat) instance
     * @param {Function} [options.serverTimestamp] - FieldValue.serverTimestamp
     * @param {Object} [options.i18n] - i18n with get(key)
     * @param {Object|null} [options.storage] - async get/set/remove store
     * @param {Document} [options.document]
     * @param {Function} [options.now]
     * @param {Function} [options.movieUrl]
     */
    constructor({
        db,
        serverTimestamp = () => globalThis.firebase?.firestore?.FieldValue?.serverTimestamp?.(),
        i18n = null,
        storage = defaultStorage(),
        document: doc = globalThis.document,
        now = () => Date.now(),
        movieUrl = defaultMovieUrl
    } = {}) {
        this.db = db;
        this.serverTimestamp = serverTimestamp;
        this.i18n = i18n;
        this.storage = storage;
        this.document = doc;
        this.now = now;
        this.movieUrl = movieUrl;
        this.checkedUid = null;
        this.kept = NOTHING_KEPT;
    }

    t(key, fallback) {
        const value = this.i18n?.get?.(`reaction_notifications.${key}`);
        return value && value !== `reaction_notifications.${key}` ? value : fallback;
    }

    storageKey(uid) {
        return `${STORAGE_PREFIX}${uid}`;
    }

    /**
     * Show unread reactions for the signed-in user. Runs once per page and
     * reads Firestore at most once per CHECK_INTERVAL_MS for all pages.
     * @param {string} uid
     * @returns {Promise<Array<Object>>} The unread entries shown
     */
    async checkOnOpen(uid) {
        const userId = String(uid || '').trim();
        if (!userId || userId.includes('/') || this.checkedUid === userId) return [];
        this.checkedUid = userId;

        this.kept = { ...NOTHING_KEPT, ...await this.readCache(userId) };
        if (this.now() - this.kept.checkedAt >= CHECK_INTERVAL_MS) {
            const { seenUntil, opened } = this.kept;
            // Claim the interval before the network read so pages opened at
            // the same time do not each read the inbox.
            await this.keep(userId, { checkedAt: this.now(), unread: [] });
            try {
                const snapshot = await this.db.collection(NOTIFICATION_COLLECTION).doc(userId).get();
                const unstamped = snapshot?.exists ? getUnreadReactions(snapshot.data()) : [];
                const unread = unstamped.filter(item => item.createdAt > seenUntil && !opened.includes(seenId(item)));
                // The page that was left through the card closed before its stamp was stored.
                if (unstamped.length && !unread.length) void this.stampRead(userId);
                await this.keep(userId, { unread, opened: unstamped.map(seenId).filter(id => opened.includes(id)) });
            } catch (error) {
                console.warn('[ReactionNotifications] Inbox read failed:', error?.message || error);
                // Release the claim so the next page retries instead of
                // staying silent for the whole interval.
                await this.keep(userId, { checkedAt: 0 });
                this.checkedUid = null;
                return [];
            }
        }

        const { unread } = this.kept;
        if (unread.length > 0) this.render(userId);
        return unread;
    }

    /**
     * Hide the card on every page and stamp the inbox as read. Its page may close before
     * the stamp is stored: the next read of the inbox knows what was seen.
     */
    async markRead(uid) {
        this.removeCard();
        const { unread, seenUntil } = this.kept;
        await this.keep(uid, { checkedAt: this.now(), unread: [], seenUntil: Math.max(seenUntil, ...unread.map(item => item.createdAt)) });
        await this.stampRead(uid);
    }

    /** An opened reaction is read; the others stay in the card, on the next pages too. */
    async markOpened(uid, key) {
        const { unread, opened } = this.kept;
        const item = unread.find(entry => entry.key === key);
        if (!item) return;
        const rest = unread.filter(entry => entry !== item);
        if (rest.length) await this.keep(uid, { unread: rest, opened: [...opened, seenId(item)] });
        else await this.markRead(uid);
    }

    async stampRead(uid) {
        try {
            await this.db.collection(NOTIFICATION_COLLECTION).doc(uid).update({
                reactionsReadAt: this.serverTimestamp()
            });
        } catch (error) {
            console.warn('[ReactionNotifications] Mark-read failed:', error?.message || error);
        }
    }

    async readCache(uid) {
        try {
            return await this.storage?.get(this.storageKey(uid));
        } catch {
            return null;
        }
    }

    /** Stored in the same turn: a pressed row leaves the page. */
    async keep(uid, change) {
        this.kept = { ...this.kept, ...change };
        try {
            await this.storage?.set(this.storageKey(uid), this.kept);
        } catch {
            // Storage is an optimization; Firestore stays the source of truth.
        }
    }

    removeCard() {
        const card = this.document?.getElementById?.(ROOT_ID);
        if (card) Utils.removeAfterExit(card);
    }

    render(uid) {
        const doc = this.document;
        if (!doc?.body) return;
        this.removeCard();

        const root = doc.createElement('section');
        root.id = ROOT_ID;
        root.className = 'reaction-inbox';
        root.setAttribute('role', 'status');
        root.setAttribute('aria-live', 'polite');

        const header = doc.createElement('div');
        header.className = 'reaction-inbox__header';
        const title = doc.createElement('h2');
        title.className = 'reaction-inbox__title';
        title.textContent = this.t('title', 'Новые реакции');
        const close = doc.createElement('button');
        close.type = 'button';
        close.className = 'icon-btn icon-btn--sm';
        close.setAttribute('aria-label', this.t('close', 'Закрыть'));
        close.innerHTML = CLOSE_ICON;
        close.addEventListener('click', () => { this.markRead(uid); });
        header.append(title, close);
        root.append(header);

        const list = doc.createElement('ul');
        list.className = 'reaction-inbox__list';
        const more = doc.createElement('button');
        more.type = 'button';
        more.className = 'btn btn-ghost btn-sm reaction-inbox__more';
        let limit = MAX_VISIBLE_ITEMS;
        const draw = () => {
            const { unread } = this.kept;
            list.replaceChildren(...unread.slice(0, limit).map(item => this.renderItem(item)));
            more.hidden = unread.length <= limit;
            more.textContent = this.t('more', 'Ещё {count}').replace('{count}', String(unread.length - limit));
        };
        more.addEventListener('click', () => {
            const next = limit;
            limit = Infinity;
            draw();
            list.children[next]?.querySelector('a')?.focus();
        });
        const open = event => {
            const row = event.button < 2 && event.target.closest('a[href]');
            if (!row) return;
            this.markOpened(uid, row.dataset.key);
            // Opened in a new tab: this page stays, and its card goes on without that reaction.
            const elsewhere = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey;
            if (elsewhere) setTimeout(() => this.kept.unread.length && draw());
        };
        list.addEventListener('click', open);
        list.addEventListener('auxclick', open);
        root.append(list, more);
        draw();

        doc.body.append(root);
    }

    renderItem(item) {
        const doc = this.document;
        const li = doc.createElement('li');
        const row = doc.createElement('a');
        row.className = 'reaction-inbox__item';
        row.dataset.key = item.key;
        if (item.movieId) row.href = this.movieUrl(item.movieId, item.ratingId);

        const name = item.reactorName || this.t('unknown_user', 'Кто-то');
        row.innerHTML = Utils.avatarHtml(name, item.reactorPhoto, 'reaction-inbox__avatar', ' loading="lazy"');

        const text = doc.createElement('span');
        text.className = 'reaction-inbox__text';
        const who = doc.createElement('strong');
        who.textContent = name;
        const what = doc.createElement('span');
        what.className = 'reaction-inbox__movie';
        what.textContent = item.movieName
            ? this.t('reacted', 'реагирует на вашу оценку «{movie}»').replace('{movie}', () => item.movieName)
            : this.t('reacted_unnamed', 'реагирует на вашу оценку фильма');
        text.append(who, ' ', what);

        const reactions = doc.createElement('span');
        reactions.className = 'reaction-inbox__reactions';
        item.reactions.forEach(reaction => {
            if (reaction.imageUrl) {
                const img = doc.createElement('img');
                img.src = reaction.imageUrl;
                img.alt = reaction.label;
                img.title = reaction.label;
                reactions.append(img);
            } else if (reaction.emoji) {
                const span = doc.createElement('span');
                span.textContent = reaction.emoji;
                span.title = reaction.label;
                reactions.append(span);
            }
        });

        row.append(text, reactions);
        li.append(row);
        return li;
    }
}
