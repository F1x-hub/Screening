import { t, escapeHtml } from '../games/gamesI18n.js';

/**
 * Networked-game news on every extension page: a challenge, an opponent who
 * joined your game, your turn in a game nobody has open. Battleship uses it as
 * it is; chess passes its own `config` (ChessNotifier.js), and both share one
 * stack of notices.
 *
 * Firestore cost: one listener on the player's own `battleshipPlayers/{uid}`
 * document, started by Navigation only when mini-games are switched on. What
 * was already shown is kept in chrome.storage.local, so another page or a reload
 * does not repeat it, and a hidden tab waits until it is visible. A page of the
 * game answers a BroadcastChannel ping: the game it has open silences turn news
 * for that game, and what is in front of the person there (the whole lobby, or
 * the games `shown`) is not repeated at all.
 */

export const NOTIFIED_STORAGE_KEY = 'battleshipNotifiedV1';
const ROOT_ID = 'battleshipNotices';
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_KEYS = 80;
const MAX_VISIBLE = 3;
const PING_WAIT_MS = 200;
const INVITE_VISIBLE_MS = 2 * 60 * 1000;
const NEWS_VISIBLE_MS = 20 * 1000;
const KIND_PRIORITY = { invite: 0, rematch: 0, joined: 1, draw: 1, turn: 2 };
const CHALLENGES = new Set(['invite', 'rematch']);

const tb = (key, params) => t(`battleship.${key}`, params);

/**
 * Everything in a player document worth telling about, newest first. Keys are
 * stable per event, so a seen event is never shown again.
 * @param {Object|null} player - battleshipPlayers/{uid} data
 * @param {string} uid
 * @param {number} now - server-independent local time; only expiry uses it
 * @returns {Array<{key: string, kind: string, gameId: string, name: string, photo: string|null, at: number}>}
 */
export function battleshipEvents(player, uid, now) {
    if (!player || !uid) return [];
    const events = [];
    for (const [gameId, invite] of Object.entries(player.invites || {})) {
        if (!invite || Number(invite.expiresAtMs) <= now) continue;
        events.push({
            key: `invite:${gameId}`,
            kind: invite.rematch ? 'rematch' : 'invite',
            gameId,
            name: invite.fromName || tb('game.opponent'),
            photo: invite.fromPhoto || null,
            at: Number(invite.createdAtMs) || 0
        });
    }
    for (const [gameId, summary] of Object.entries(player.games || {})) {
        if (!summary) continue;
        const name = summary.opponentName || tb('game.opponent');
        if (summary.role === 'host' && summary.status === 'placing') {
            events.push({ key: `joined:${gameId}`, kind: 'joined', gameId, name, photo: summary.opponentPhoto || null, at: Number(summary.updatedAtMs) || 0 });
        }
        if (summary.status === 'playing' && summary.turnUid === uid) {
            events.push({
                key: `turn:${gameId}:${Number(summary.updatedAtMs) || 0}`,
                kind: 'turn',
                gameId,
                name,
                photo: summary.opponentPhoto || null,
                at: Number(summary.updatedAtMs) || 0
            });
        }
    }
    return events.sort((a, b) => b.at - a.at);
}

/** Drops entries older than KEEP_MS and keeps the newest MAX_KEYS. */
export function pruneNotified(seen, now) {
    return Object.fromEntries(Object.entries(seen || {})
        .filter(([, at]) => Number(at) > now - KEEP_MS)
        .sort(([, a], [, b]) => Number(b) - Number(a))
        .slice(0, MAX_KEYS));
}

function defaultStorage() {
    const local = globalThis.chrome?.storage?.local;
    if (!local?.get) return null;
    return {
        get: async key => (await local.get([key]))?.[key] ?? null,
        set: async (key, value) => local.set({ [key]: value })
    };
}

function pageUrlFor(pagePath) {
    return gameId => {
        const path = `${pagePath}?game=${encodeURIComponent(gameId)}`;
        return globalThis.chrome?.runtime?.getURL ? globalThis.chrome.runtime.getURL(path) : `/${path}`;
    };
}

/** Where a game keeps its player documents, its page and the texts of its notices. */
export const BATTLESHIP_NOTIFIER_CONFIG = Object.freeze({
    source: 'battleship',
    collection: 'battleshipPlayers',
    channel: 'movielist-battleship',
    pagePath: 'src/pages/battleship/battleship.html',
    storageKey: NOTIFIED_STORAGE_KEY,
    prefix: 'battleship',
    events: battleshipEvents
});

export class BattleshipNotifier {
    constructor({
        db,
        uid,
        config = BATTLESHIP_NOTIFIER_CONFIG,
        document: doc = globalThis.document,
        storage = defaultStorage(),
        now = () => Date.now(),
        pageUrl = pageUrlFor(config.pagePath),
        channelFactory = name => (typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : null)
    }) {
        this.config = config;
        this.db = db;
        this.uid = uid;
        this.document = doc;
        this.storage = storage;
        this.now = now;
        this.pageUrl = pageUrl;
        this.channelFactory = channelFactory;
        this.player = null;
        this.unsubscribe = null;
        this.flushing = null;
        this.timers = new Set();
        this.handleVisibility = () => {
            if (this.document.visibilityState === 'visible') this.flush();
        };
    }

    start() {
        if (this.unsubscribe || !this.db || !this.uid) return;
        this.unsubscribe = this.db.collection(this.config.collection).doc(this.uid).onSnapshot(snapshot => {
            this.player = snapshot.exists ? snapshot.data() : null;
            this.flush();
        }, error => {
            console.warn('[BattleshipNotifier] player document unavailable:', error?.message || error);
        });
        this.document.addEventListener('visibilitychange', this.handleVisibility);
    }

    stop() {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.document.removeEventListener('visibilitychange', this.handleVisibility);
        this.timers.forEach(timer => clearTimeout(timer));
        this.timers.clear();
        // The stack is shared with the other games: take only our notices away.
        const root = this.document.getElementById(ROOT_ID);
        this.notices().forEach(notice => notice.remove());
        if (root && !root.children.length) root.remove();
    }

    flush() {
        // One pass at a time: a second snapshot waits for the first to finish.
        this.flushing = (this.flushing || Promise.resolve()).then(() => this.flushNow()).catch(error => {
            console.warn('[BattleshipNotifier] could not show news:', error?.message || error);
        });
        return this.flushing;
    }

    async flushNow() {
        if (!this.unsubscribe || this.document.visibilityState !== 'visible') return;
        const now = this.now();
        const events = this.config.events(this.player, this.uid, now);
        // A challenge taken back, a move made in another tab: the notice has nothing to lead to.
        this.notices().filter(notice => !events.some(event => event.key === notice.dataset.key)).forEach(notice => Utils.removeAfterExit(notice));
        if (!events.length) return;
        const seen = pruneNotified(await this.readSeen(), now);
        const fresh = events.filter(event => !seen[event.key]);
        if (!fresh.length) return;
        const open = await this.openPages();
        const visible = [];
        const silenced = [];
        for (const event of fresh) {
            const known = open.lobby || open.shown.has(event.gameId) || (!CHALLENGES.has(event.kind) && open.games.has(event.gameId));
            (known ? silenced : visible).push(event);
        }
        // Challenges first; what does not fit now stays unseen for the next pass.
        visible.sort((a, b) => (KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind]) || (b.at - a.at));
        const shown = visible.slice(0, MAX_VISIBLE);
        for (const event of [...shown, ...silenced]) seen[event.key] = now;
        await this.writeSeen(pruneNotified(seen, now));
        if (!this.unsubscribe) return;
        [...shown].reverse().forEach(event => this.show(event));
    }

    /** What the open pages of this game answer within a moment. */
    async openPages() {
        const open = { games: new Set(), shown: new Set(), lobby: false };
        const channel = this.channelFactory(this.config.channel);
        if (!channel) return open;
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const listener = ({ data }) => {
            if (data?.type !== 'pong' || data.id !== id) return;
            if (data.gameId) open.games.add(data.gameId);
            data.shown?.forEach(gameId => open.shown.add(gameId));
            open.lobby ||= Boolean(data.lobby);
        };
        channel.addEventListener('message', listener);
        channel.postMessage({ type: 'ping', id });
        await new Promise(resolve => setTimeout(resolve, PING_WAIT_MS));
        channel.removeEventListener('message', listener);
        channel.close();
        return open;
    }

    /** This game's notices in the shared stack. */
    notices() {
        return [...this.document.querySelectorAll(`#${ROOT_ID} > [data-source="${this.config.source}"]`)];
    }

    async readSeen() {
        try {
            return (await this.storage?.get(this.config.storageKey)) || {};
        } catch {
            return {};
        }
    }

    async writeSeen(seen) {
        try {
            await this.storage?.set(this.config.storageKey, seen);
        } catch {
            // Without storage a reload may show the same news once more.
        }
    }

    root() {
        let root = this.document.getElementById(ROOT_ID);
        if (!root) {
            root = this.document.createElement('section');
            root.id = ROOT_ID;
            root.className = 'battleship-notices';
            root.setAttribute('aria-label', this.translate('notify.title'));
            this.document.body.append(root);
        }
        return root;
    }

    translate(key, params) {
        return t(`${this.config.prefix}.${key}`, params);
    }

    text(event) {
        return this.translate(`notify.${event.kind === 'turn' ? 'your_turn' : event.kind}`, { name: event.name });
    }

    show(event) {
        const doc = this.document;
        const root = this.root();
        this.notices().find(notice => notice.dataset.key === event.key)?.remove();
        const notice = doc.createElement('div');
        notice.className = 'battleship-notice';
        notice.dataset.key = event.key;
        notice.dataset.kind = event.kind;
        notice.dataset.source = this.config.source;
        notice.setAttribute('role', CHALLENGES.has(event.kind) ? 'alert' : 'status');
        notice.innerHTML = `
            ${Utils.avatarHtml(event.name, event.photo, 'battleship-notice__avatar')}
            <span class="battleship-notice__copy">
                <strong>${escapeHtml(this.translate('notify.title'))}</strong>
                <span>${escapeHtml(this.text(event))}</span>
            </span>
            <span class="battleship-notice__actions">
                <a class="battleship-notice__open" href="${escapeHtml(this.pageUrl(event.gameId))}">${escapeHtml(this.translate('notify.open'))}</a>
                <button class="battleship-notice__close" type="button" aria-label="${escapeHtml(this.translate('notify.later'))}" title="${escapeHtml(this.translate('notify.later'))}">×</button>
            </span>`;
        const dismiss = () => Utils.removeAfterExit(notice);
        notice.querySelector('.battleship-notice__close').addEventListener('click', dismiss);
        root.append(notice);
        while (root.children.length > MAX_VISIBLE) root.firstElementChild.remove();
        const timer = setTimeout(() => {
            this.timers.delete(timer);
            dismiss();
        }, CHALLENGES.has(event.kind) ? INVITE_VISIBLE_MS : NEWS_VISIBLE_MS);
        this.timers.add(timer);
    }
}
