/**
 * Image Cache Service
 * Handles local caching of profile images to reduce Firebase Storage usage.
 *
 * Each image is stored under its own key (`profile_cache_img_<uid>_<type>`) with a
 * tiny metadata index (`profile_cache_img_index`) so opening a page reads only the
 * single avatar it needs instead of deserializing every cached avatar and banner.
 * All keys start with `profile_cache_`, so `clearProfileCaches()` removes them on sign-out.
 */
class ImageCacheService {
    constructor() {
        this.LEGACY_CACHE_KEY = 'profile_cache';
        this.KEY_PREFIX = 'profile_cache_img_';
        this.INDEX_KEY = 'profile_cache_img_index';
        this.MAX_CACHE_SIZE = 10 * 1024 * 1024; // 10MB limit across all cached images
        // One entry above this (base64 characters) is not cached: a single large
        // GIF would otherwise evict every other cached avatar and banner.
        this.MAX_ITEM_SIZE = 2 * 1024 * 1024;
        this.CACHE_EXPIRY = 7 * 24 * 60 * 60 * 1000; // 7 days
        // Serialize index and legacy-migration updates to avoid lost concurrent writes.
        this.writeQueue = Promise.resolve();
        this._migratedLegacy = false;
    }

    itemKey(userId, type) {
        return `${this.KEY_PREFIX}${userId}_${type}`;
    }

    async _removeStorageKeys(keys) {
        const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
        if (!list.length) return;
        const storage = chrome.storage?.local;
        if (!storage) return;
        if (typeof storage.remove === 'function') {
            await storage.remove(list);
            return;
        }
        const cleared = {};
        for (const key of list) cleared[key] = null;
        await storage.set(cleared);
    }

    /**
     * Runs an index/storage mutation after the previous one.
     * @param {Function} task
     * @returns {Promise<*>}
     */
    runExclusive(task) {
        const run = this.writeQueue.then(task, task);
        this.writeQueue = run.catch(() => {});
        return run;
    }

    /**
     * One-time migration from the old monolithic `profile_cache` key to per-item keys.
     * Drops expired/invalid entries and removes the old multi-megabyte key immediately.
     */
    async migrateLegacyCacheIfNeeded() {
        if (this._migratedLegacy) return;
        await this.runExclusive(async () => {
            if (this._migratedLegacy) return;
            this._migratedLegacy = true;
            try {
                const stored = await chrome.storage.local.get([this.LEGACY_CACHE_KEY, this.INDEX_KEY]);
                const legacy = stored[this.LEGACY_CACHE_KEY];
                if (!legacy || typeof legacy !== 'object') return;

                const index = (stored[this.INDEX_KEY] && typeof stored[this.INDEX_KEY] === 'object')
                    ? { ...stored[this.INDEX_KEY] }
                    : {};
                const writes = {};
                const now = Date.now();

                for (const [userId, types] of Object.entries(legacy)) {
                    if (!types || typeof types !== 'object') continue;
                    for (const [type, item] of Object.entries(types)) {
                        if (!item || typeof item !== 'object') continue;
                        const age = now - (Number(item.timestamp) || 0);
                        if (age > this.CACHE_EXPIRY) continue;
                        if (!ImageCacheService.isImageDataUrl(item.data) || item.data.length > this.MAX_ITEM_SIZE) continue;
                        const key = this.itemKey(userId, type);
                        if (!index[key]) {
                            writes[key] = {
                                data: item.data,
                                url: item.url || null,
                                timestamp: Number(item.timestamp) || now
                            };
                            index[key] = {
                                userId,
                                type,
                                url: item.url || null,
                                bytes: item.data.length,
                                timestamp: Number(item.timestamp) || now
                            };
                        }
                    }
                }

                const evicted = this.pruneIndex(index, now);
                for (const key of evicted) delete writes[key];
                writes[this.INDEX_KEY] = index;

                await chrome.storage.local.set(writes);
                await this._removeStorageKeys([this.LEGACY_CACHE_KEY, ...evicted]);
            } catch (error) {
                console.warn('Error migrating legacy profile_cache:', error);
            }
        });
    }

    /**
     * Prunes expired entries first, then oldest entries by timestamp until total bytes <= MAX_CACHE_SIZE.
     * Mutates `index` in place and returns the list of evicted storage keys.
     * @param {Object} index
     * @param {number} [now]
     * @returns {string[]}
     */
    pruneIndex(index, now = Date.now()) {
        const removed = [];
        let totalBytes = 0;
        const live = [];

        for (const [key, meta] of Object.entries(index)) {
            const ts = Number(meta?.timestamp) || 0;
            const bytes = Number(meta?.bytes) || 0;
            if (!meta || (now - ts > this.CACHE_EXPIRY) || bytes <= 0) {
                delete index[key];
                removed.push(key);
            } else {
                totalBytes += bytes;
                live.push({ key, bytes, timestamp: ts });
            }
        }

        if (totalBytes > this.MAX_CACHE_SIZE) {
            live.sort((a, b) => a.timestamp - b.timestamp);
            for (const entry of live) {
                if (totalBytes <= this.MAX_CACHE_SIZE) break;
                delete index[entry.key];
                removed.push(entry.key);
                totalBytes -= entry.bytes;
            }
        }

        return removed;
    }

    /**
     * Get cached image data (reads only the single requested key)
     * @param {string} userId - User ID
     * @param {string} type - 'avatar' or 'banner'
     * @param {string|null} expectedUrl - The expected URL for the image
     * @returns {Promise<string|null>} - Base64 image data or null
     */
    async getCachedImage(userId, type, expectedUrl = null) {
        try {
            if (!userId || !type) return null;
            await this.migrateLegacyCacheIfNeeded();

            const key = this.itemKey(userId, type);
            const result = await chrome.storage.local.get(key);
            const item = result[key];
            if (!item || typeof item !== 'object') {
                return null;
            }

            // Check if the URL has changed or if it's an old cache entry without a URL
            if (expectedUrl && (!item.url || item.url !== expectedUrl)) {
                await this.invalidateCache(userId, type);
                return null;
            }

            // Check expiry; entries that are not images (an error page cached by an
            // earlier version) are dropped as well.
            if (Date.now() - (Number(item.timestamp) || 0) > this.CACHE_EXPIRY || !ImageCacheService.isImageDataUrl(item.data)) {
                await this.invalidateCache(userId, type);
                return null;
            }

            return item.data;
        } catch (error) {
            console.error('Error getting cached image:', error);
            return null;
        }
    }

    static isImageDataUrl(value) {
        return typeof value === 'string' && /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(value);
    }

    /**
     * Cache image data
     * @param {string} userId - User ID
     * @param {string} type - 'avatar' or 'banner'
     * @param {string|Blob} data - Base64 string or Blob
     * @param {string|null} url - The URL of the image
     */
    async cacheImage(userId, type, data, url = null) {
        try {
            if (!userId || !type) return;
            await this.migrateLegacyCacheIfNeeded();

            let base64Data = data;
            if (data instanceof Blob) {
                base64Data = await this.blobToBase64(data);
            }
            if (!ImageCacheService.isImageDataUrl(base64Data) || base64Data.length > this.MAX_ITEM_SIZE) {
                // Not cacheable: drop a stale entry so the URL is used directly.
                await this.invalidateCache(userId, type);
                return;
            }

            const key = this.itemKey(userId, type);
            const now = Date.now();

            await this.runExclusive(async () => {
                const stored = await chrome.storage.local.get(this.INDEX_KEY);
                const index = (stored[this.INDEX_KEY] && typeof stored[this.INDEX_KEY] === 'object')
                    ? { ...stored[this.INDEX_KEY] }
                    : {};

                index[key] = {
                    userId,
                    type,
                    url: url || null,
                    bytes: base64Data.length,
                    timestamp: now
                };

                const evicted = this.pruneIndex(index, now);
                const writes = { [this.INDEX_KEY]: index };
                if (index[key]) {
                    writes[key] = {
                        data: base64Data,
                        url: url || null,
                        timestamp: now
                    };
                }

                await chrome.storage.local.set(writes);
                if (evicted.length > 0) {
                    await this._removeStorageKeys(evicted);
                }
            });
        } catch (error) {
            console.error('Error caching image:', error);
        }
    }

    /**
     * Remove specific image (or all images for a user) from cache
     * @param {string} userId - User ID
     * @param {string} [type] - 'avatar' or 'banner'
     */
    async invalidateCache(userId, type) {
        try {
            if (!userId) return;
            await this.runExclusive(async () => {
                const stored = await chrome.storage.local.get(this.INDEX_KEY);
                const index = (stored[this.INDEX_KEY] && typeof stored[this.INDEX_KEY] === 'object')
                    ? { ...stored[this.INDEX_KEY] }
                    : {};

                const keysToRemove = [];
                if (type) {
                    const key = this.itemKey(userId, type);
                    delete index[key];
                    keysToRemove.push(key);
                } else {
                    const userPrefix = `${this.KEY_PREFIX}${userId}_`;
                    for (const key of Object.keys(index)) {
                        if (key.startsWith(userPrefix)) {
                            delete index[key];
                            keysToRemove.push(key);
                        }
                    }
                    keysToRemove.push(this.itemKey(userId, 'avatar'), this.itemKey(userId, 'banner'));
                }

                await chrome.storage.local.set({ [this.INDEX_KEY]: index });
                if (keysToRemove.length > 0) {
                    await this._removeStorageKeys([...new Set(keysToRemove)]);
                }
            });
        } catch (error) {
            console.error('Error invalidating cache:', error);
        }
    }

    /**
     * Convert Blob to Base64
     * @param {Blob} blob
     * @returns {Promise<string>}
     */
    blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    /**
     * Fetch image from URL and cache it. Error responses (404/403 pages) and
     * non-image bodies are never cached, so a failed fetch cannot pin a broken
     * avatar for the whole cache lifetime.
     * @param {string} userId
     * @param {string} type
     * @param {string} url
     */
    async fetchAndCache(userId, type, url) {
        if (!url) return;
        try {
            const response = await fetch(url);
            if (!response.ok) {
                globalThis.TelemetryService?.recordImageError?.({
                    url,
                    role: type || 'image',
                    reason: 'http',
                    httpStatus: response.status
                });
                return;
            }
            const blob = await response.blob();
            if (!/^image\//i.test(blob.type || '')) {
                globalThis.TelemetryService?.recordImageError?.({
                    url,
                    role: type || 'image',
                    reason: 'non-image-response'
                });
                return;
            }
            await this.cacheImage(userId, type, blob, url);
        } catch (error) {
            globalThis.TelemetryService?.recordImageError?.({
                url,
                role: type || 'image',
                reason: error?.name === 'AbortError' ? 'aborted' : 'network'
            });
            console.error(`Error fetching image to cache (${type}):`, error);
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ImageCacheService;
}
if (typeof window !== 'undefined') {
    // Export instance
    window.imageCacheService = new ImageCacheService();
}
