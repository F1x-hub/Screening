/**
 * The settings of this page that chrome.storage.local keeps. A change applies at once: the page
 * shows it, storage takes it, and the open pages learn of it from chrome.storage.onChanged or from
 * the message that `tell` sends. What storage refuses goes back.
 *
 * Other pages change some of them too (the bar its radio station, the player its subtitles):
 * follow() takes those in.
 */
const WRITE_EVERY_MS = 120;

const isSame = (one, other) => JSON.stringify(one) === JSON.stringify(other);

export class SettingsState {
    /**
     * @param {object} options
     * @param {Record<string, { normalize: (stored: unknown) => unknown, show: (values: object) => void }>} options.settings
     *   By storage key: its value out of what storage holds (out of undefined, the default) and what
     *   draws it. Settings may share one `show`.
     * @param {(changes: object) => void} [options.tell] - gets every change that storage has taken
     * @param {(error: unknown) => void} [options.onFail] - a change was refused, the page shows the former value again
     * @param {chrome.storage.StorageArea} [options.storage]
     */
    constructor({ settings, tell = () => {}, onFail = () => {}, storage = chrome.storage.local }) {
        this.settings = settings;
        this.tell = tell;
        this.onFail = onFail;
        this.storage = storage;
        /** What the page shows. */
        this.values = this.normalize({});
        /** What storage holds, as far as this page knows. */
        this.kept = { ...this.values };
        /** Changes not sent to storage yet, and by key how many writes are under way. */
        this.waiting = {};
        this.sent = {};
        this.timer = 0;
    }

    /** Whole settings out of what storage holds: what is missing or broken becomes the default. */
    normalize(stored, keys = Object.keys(this.settings)) {
        return Object.fromEntries(keys.map(key => [key, this.settings[key].normalize(stored[key])]));
    }

    show(keys = Object.keys(this.settings)) {
        for (const show of new Set(keys.map(key => this.settings[key].show))) show(this.values);
    }

    /** Rejects when storage does not answer; the page keeps what it shows. */
    async read() {
        const keys = Object.keys(this.settings);
        const stored = await this.storage.get(keys);
        this.follow(Object.fromEntries(keys.map(key => [key, stored[key]])));
    }

    /**
     * Takes in what storage holds already: read just now, changed by another page or written by a
     * service. A change of this page still on its way is newer and stays.
     * @returns {string[]} the settings that are different now
     */
    follow(stored) {
        const keys = Object.keys(stored).filter(key => Object.hasOwn(this.settings, key));
        const values = this.normalize(stored, keys);
        Object.assign(this.kept, values);
        const news = keys.filter(key => !this.isOnItsWay(key) && !isSame(values[key], this.values[key]));
        for (const key of news) this.values[key] = values[key];
        this.show(news);
        return news;
    }

    /** Resolves with whether storage has taken the change. */
    change(changes) {
        this.changeSoon(changes);
        return this.flush();
    }

    /** For a slider under the hand: every step shows, storage gets the newest one every WRITE_EVERY_MS. */
    changeSoon(changes) {
        Object.assign(this.values, changes);
        Object.assign(this.waiting, changes);
        this.show(Object.keys(changes));
        this.timer ||= setTimeout(() => this.flush(), WRITE_EVERY_MS);
    }

    /** Sends what waits: the slider was let go or the page is being left. */
    async flush() {
        clearTimeout(this.timer);
        this.timer = 0;
        const changes = this.waiting;
        const keys = Object.keys(changes);
        if (!keys.length) return true;
        this.waiting = {};
        for (const key of keys) this.sent[key] = (this.sent[key] || 0) + 1;
        let refusal = null;
        try {
            await this.storage.set(changes);
            Object.assign(this.kept, changes);
        } catch (error) {
            refusal = { error };
        }
        for (const key of keys) this.sent[key] -= 1;
        if (!refusal) {
            this.tell(changes);
            return true;
        }
        const back = keys.filter(key => !this.isOnItsWay(key));
        for (const key of back) this.values[key] = this.kept[key];
        this.show(back);
        this.onFail(refusal.error);
        return false;
    }

    isOnItsWay(key) {
        return Object.hasOwn(this.waiting, key) || this.sent[key] > 0;
    }
}
