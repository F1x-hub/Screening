/**
 * Normalizes a viewing progress record into canonical shape.
 * @param {Object|null} record 
 * @returns {Object|null}
 */
function normalizeProgressRecord(record) {
    if (!record || typeof record !== 'object') {
        return null;
    }

    let seasonNum = null;
    let episodeNum = null;

    if (record.season != null) {
        if (typeof record.season === 'number' && Number.isInteger(record.season) && record.season >= 0) {
            seasonNum = record.season;
        } else if (typeof record.season === 'string') {
            const match = record.season.match(/(\d+)/);
            if (match) seasonNum = parseInt(match[1], 10);
        }
    }

    if (record.episode != null) {
        if (typeof record.episode === 'number' && Number.isInteger(record.episode) && record.episode > 0) {
            episodeNum = record.episode;
        } else if (typeof record.episode === 'string') {
            const match = record.episode.match(/(\d+)/);
            if (match) episodeNum = parseInt(match[1], 10);
        }
    }

    let timestamp = 0;
    if (record.timestamp != null && record.timestamp !== '') {
        const parsedTs = Number(record.timestamp);
        if (!Number.isNaN(parsedTs) && Number.isFinite(parsedTs) && parsedTs >= 0) {
            timestamp = Math.floor(parsedTs);
        }
    }

    let duration = null;
    if (record.duration != null && record.duration !== '') {
        const parsedDur = Number(record.duration);
        if (!Number.isNaN(parsedDur) && Number.isFinite(parsedDur) && parsedDur > 0) {
            duration = Math.floor(parsedDur);
        }
    }

    const completed = Boolean(record.completed);

    return {
        movieId: record.movieId != null ? record.movieId : null,
        movieTitle: typeof record.movieTitle === 'string' ? record.movieTitle : '',
        season: seasonNum,
        episode: episodeNum,
        seasonLabel: seasonNum != null ? `${seasonNum} сезон` : (record.season || null),
        episodeLabel: episodeNum != null ? `${episodeNum} серия` : (record.episode || null),
        timestamp,
        duration,
        completed,
        providerId: record.providerId || null,
        updatedAt: record.updatedAt || null
    };
}

const PROGRESS_CLOUD_COLLECTION = 'watchProgress';
const PROGRESS_CLOUD_TIMEOUT_MS = 2500;
// Opening a title, «Смотреть» and the frame's resume ask for one position in a row: within this time they share one read.
const PROGRESS_CLOUD_REUSE_MS = 20000;

/**
 * Resolves after `ms` with `fallback`, or with the promise's value if it settles first.
 * A cloud read must never hold up the player or a page for long.
 */
function withProgressTimeout(promise, ms, fallback) {
    let timer = null;
    return Promise.race([
        Promise.resolve(promise).catch(() => fallback),
        new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); })
    ]).finally(() => clearTimeout(timer));
}

function cloudUpdatedAtMs(value) {
    if (!value) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    return 0;
}

/**
 * A `watchProgress/{uid}_{kpId}` document as a local progress record. The document holds
 * only the current position of a title (no per-episode history), with a server `updatedAt`.
 * @param {Object|null} data
 * @returns {Object|null}
 */
function cloudDocToProgressRecord(data) {
    if (!data || typeof data !== 'object') return null;
    const movieId = Number(data.movieId);
    if (!Number.isInteger(movieId) || movieId <= 0) return null;
    return {
        movieId,
        movieTitle: typeof data.movieTitle === 'string' ? data.movieTitle : '',
        season: Number.isInteger(data.season) ? data.season : null,
        episode: Number.isInteger(data.episode) ? data.episode : null,
        timestamp: Number.isFinite(data.timestamp) ? Math.max(0, Math.floor(data.timestamp)) : 0,
        duration: Number.isFinite(data.duration) && data.duration > 0 ? Math.floor(data.duration) : null,
        completed: data.completed === true,
        providerId: typeof data.providerId === 'string' ? data.providerId : null,
        updatedAt: cloudUpdatedAtMs(data.updatedAt)
    };
}

/**
 * Whether a cloud record should replace the local one: it is newer and differs, and a 0
 * never replaces a real position of the same episode.
 * @param {Object|null} cloud
 * @param {Object|null} local
 * @returns {boolean}
 */
function isCloudProgressNewer(cloud, local) {
    if (!cloud || !cloud.updatedAt) return false;
    if (!local) return true;
    if (cloud.updatedAt <= (Number(local.updatedAt) || 0)) return false;
    const sameEpisode = cloud.season === local.season && cloud.episode === local.episode;
    if (sameEpisode && cloud.timestamp === local.timestamp && cloud.completed === local.completed) return false;
    if (sameEpisode && cloud.timestamp <= 0 && (local.timestamp || 0) > 0 && !cloud.completed) return false;
    return true;
}

/*
 * «Досмотрено»: what is left is the closing credits. An episode counts from 90% of its length or
 * with no more left than the credits' tail: an anime ending (about 1:30) plus the preview and a dub
 * studio's closing card is 2.5-3 min, so 3 min, but never more than 15% of the episode (a 10-minute
 * short keeps 1:30). A film's credits are longer, and leaving it a little before them is not
 * finishing it: 95%, or the same tail. Nothing of 2 min or less is judged by its place.
 */
const EPISODE_WATCHED_RATIO = 0.9;
const FILM_WATCHED_RATIO = 0.95;
const CREDITS_TAIL_S = 180;
const CREDITS_TAIL_MAX_SHARE = 0.15;
const MIN_JUDGED_DURATION_S = 120;

/**
 * Service for managing viewing progress of TV shows.
 * Handles storage and retrieval of season/episode data.
 */
class ProgressService {
    constructor() {
        this.STORAGE_PREFIX = 'watching_progress_';
        this._writeQueues = new Map();
        this._writeGenerations = new Map();
        this._droppedCompletions = new Map();
        this._lastCloudPush = new Map();
        this._cloudReads = new Map(); // {uid}_{kpId} -> { askedAt, answer }
    }

    /**
     * Whether a stored place is in the closing credits, one rule for every page that offers to go on.
     * A finished episode is marked `completed`. A film keeps that mark for ever, also while it is
     * watched again, so with a known length its place decides. Without a length only the mark counts:
     * a place is never guessed into a finished title.
     * @param {Object|null} progress
     * @param {number|null} [durationSeconds] the catalogue's runtime, for a record without a length
     * @returns {boolean}
     */
    static isWatchedThrough(progress, durationSeconds = null) {
        if (!progress) return false;
        const isFilm = progress.season == null && progress.episode == null;
        const isMarked = progress.completed === true;
        const duration = Number(progress.duration) > 0 ? Number(progress.duration) : Number(durationSeconds) || 0;
        if ((isMarked && !isFilm) || !(duration > MIN_JUDGED_DURATION_S)) return isMarked;
        const position = Number(progress.timestamp) || 0;
        return position >= duration * (isFilm && !isMarked ? FILM_WATCHED_RATIO : EPISODE_WATCHED_RATIO)
            || duration - position <= Math.min(CREDITS_TAIL_S, duration * CREDITS_TAIL_MAX_SHARE);
    }

    /** A film in its credits leaves nothing to go on with; a finished episode still leads to the next one. */
    static isFilmOver(progress, durationSeconds = null) {
        return progress?.season == null && progress?.episode == null && ProgressService.isWatchedThrough(progress, durationSeconds);
    }

    /**
     * The signed-in user and Firestore, or null (signed out, or a page without Firebase).
     * @param {boolean} [waitForAuth] wait briefly for Firebase Auth to restore the session
     * @returns {Promise<{db: Object, uid: string}|null>}
     */
    async _cloudContext(waitForAuth = false) {
        const manager = typeof window !== 'undefined' ? window.firebaseManager : null;
        if (!manager || !manager.db) return null;
        let user = typeof manager.getCurrentUser === 'function' ? manager.getCurrentUser() : null;
        if (!user && waitForAuth && typeof manager.waitForAuthReady === 'function') {
            user = await withProgressTimeout(manager.waitForAuthReady(1500), 2000, null);
        }
        if (!user || !user.uid) return null;
        return { db: manager.db, uid: user.uid };
    }

    _localKey(movieId) {
        return `${this.STORAGE_PREFIX}${movieId}`;
    }

    async _writeLocalRaw(movieId, record) {
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
        await chrome.storage.local.set({ [this._localKey(movieId)]: record });
    }

    /**
     * Sends the current position to `watchProgress/{uid}_{kpId}`, overwriting the previous
     * one (a new episode replaces the old), so the TV app and other browsers continue from
     * it. Writes follow the player's 15 s throttle and flushes; an unchanged position is not
     * sent again.
     */
    async _pushCloud(movieId, record) {
        const kp = Number(movieId);
        if (!Number.isInteger(kp) || kp <= 0 || !record) return;
        const context = await this._cloudContext();
        if (!context || typeof firebase === 'undefined' || !firebase.firestore) return;
        const fingerprint = [record.season, record.episode, record.timestamp, record.duration, record.completed, record.providerId].join('|');
        const pushKey = `${context.uid}_${kp}`;
        if (this._lastCloudPush.get(pushKey) === fingerprint) return;
        this._lastCloudPush.set(pushKey, fingerprint);
        const isSeries = record.season != null || record.episode != null;
        const payload = {
            userId: context.uid,
            movieId: kp,
            mediaType: isSeries ? 'tv-series' : 'movie',
            season: isSeries ? record.season : null,
            episode: isSeries ? record.episode : null,
            timestamp: Math.max(0, Math.floor(Number(record.timestamp) || 0)),
            duration: Number.isFinite(record.duration) && record.duration > 0 ? Math.floor(record.duration) : null,
            completed: record.completed === true,
            providerId: typeof record.providerId === 'string' && record.providerId ? record.providerId.slice(0, 40) : null,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
            schemaVersion: 1
        };
        if (typeof record.movieTitle === 'string' && record.movieTitle) payload.movieTitle = record.movieTitle.slice(0, 300);
        try {
            await context.db.collection(PROGRESS_CLOUD_COLLECTION).doc(pushKey).set(payload);
        } catch (error) {
            this._lastCloudPush.delete(pushKey);
            console.warn('[ProgressService] cloud progress write failed:', error?.code || error?.message || error);
        }
    }

    /** A title's document, waited for PROGRESS_CLOUD_TIMEOUT_MS from the moment it was first asked for. */
    _readCloudDoc({ db, uid }, kp) {
        const key = `${uid}_${kp}`;
        let read = this._cloudReads.get(key);
        if (!read || Date.now() - read.askedAt > PROGRESS_CLOUD_REUSE_MS) {
            read = { askedAt: Date.now(), answer: db.collection(PROGRESS_CLOUD_COLLECTION).doc(key).get() };
            this._cloudReads.set(key, read);
            read.answer.catch(() => { if (this._cloudReads.get(key) === read) this._cloudReads.delete(key); });
        }
        return withProgressTimeout(read.answer, Math.max(0, read.askedAt + PROGRESS_CLOUD_TIMEOUT_MS - Date.now()), null);
    }

    /**
     * Reads the cloud position of one title and stores it locally when it is newer.
     * @returns {Promise<Object|null>} the cloud record when it replaced the local one
     */
    async _pullCloud(movieId, local) {
        const kp = Number(movieId);
        if (!Number.isInteger(kp) || kp <= 0) return null;
        const context = await this._cloudContext(true);
        if (!context) return null;
        const snapshot = await this._readCloudDoc(context, kp);
        if (!snapshot || !snapshot.exists) return null;
        const cloud = cloudDocToProgressRecord(snapshot.data());
        if (!isCloudProgressNewer(cloud, local)) return null;
        const record = { ...cloud, movieId, movieTitle: cloud.movieTitle || local?.movieTitle || '' };
        await this._writeLocalRaw(movieId, record).catch(() => {});
        return record;
    }

    /**
     * Copies every newer cloud position of the signed-in user into local storage, so pages
     * that read `watching_progress_*` directly (Home) see where the TV app stopped.
     * @returns {Promise<Object>} map of movieId -> record that replaced the local one
     */
    async syncAllFromCloud() {
        const context = await this._cloudContext(true);
        if (!context || typeof chrome === 'undefined' || !chrome.storage?.local) return {};
        const snapshot = await withProgressTimeout(
            context.db.collection(PROGRESS_CLOUD_COLLECTION).where('userId', '==', context.uid).get(),
            PROGRESS_CLOUD_TIMEOUT_MS,
            null
        );
        if (!snapshot || !Array.isArray(snapshot.docs) || snapshot.docs.length === 0) return {};
        const clouds = snapshot.docs.map(doc => cloudDocToProgressRecord(doc.data())).filter(Boolean);
        if (clouds.length === 0) return {};
        const keys = clouds.map(record => this._localKey(record.movieId));
        const stored = await chrome.storage.local.get(keys).catch(() => ({}));
        const updates = {};
        const replaced = {};
        clouds.forEach(cloud => {
            const key = this._localKey(cloud.movieId);
            const local = normalizeProgressRecord(stored?.[key] ?? null);
            if (!isCloudProgressNewer(cloud, local)) return;
            const record = { ...cloud, movieTitle: cloud.movieTitle || local?.movieTitle || '' };
            updates[key] = record;
            replaced[String(cloud.movieId)] = normalizeProgressRecord(record);
        });
        if (Object.keys(updates).length > 0) await chrome.storage.local.set(updates).catch(() => {});
        return replaced;
    }

    /**
     * Save progress for a specific movie/show with write serialization and monotonic completion.
     * @param {string|number} movieId 
     * @param {Object} data - { season, episode, timestamp, duration, completed, movieTitle, providerId }
     * @returns {Promise<void>}
     */
    async saveProgress(movieId, data) {
        if (!movieId) {
            return;
        }

        const normalizedNew = normalizeProgressRecord(data);
        if (!normalizedNew) return;

        const currentGen = (this._writeGenerations.get(movieId) || 0) + 1;
        this._writeGenerations.set(movieId, currentGen);

        const previousPromise = this._writeQueues.get(movieId) || Promise.resolve();

        const writePromise = previousPromise.then(async () => {
            // Drop stale async writes if a newer write was queued for this movie
            if (this._writeGenerations.get(movieId) !== currentGen) {
                // The write that replaces this one must not lose the episode's completion.
                if (normalizedNew.completed === true) {
                    this._droppedCompletions.set(movieId, { season: normalizedNew.season, episode: normalizedNew.episode });
                }
                return;
            }

            const existing = await this._getLocalProgress(movieId);
            const dropped = this._droppedCompletions.get(movieId);
            this._droppedCompletions.delete(movieId);

            let completed = normalizedNew.completed;
            if (dropped && dropped.season === normalizedNew.season && dropped.episode === normalizedNew.episode) {
                completed = true;
            }
            // Enforce monotonic completion preservation for the exact same S/E
            if (existing && existing.season === normalizedNew.season && existing.episode === normalizedNew.episode) {
                if (existing.completed === true && !completed) {
                    completed = true;
                }
            }

            const storageData = {
                movieId,
                movieTitle: data.movieTitle || existing?.movieTitle || '',
                season: normalizedNew.season,
                episode: normalizedNew.episode,
                timestamp: normalizedNew.timestamp,
                duration: normalizedNew.duration != null ? normalizedNew.duration : (existing?.season === normalizedNew.season && existing?.episode === normalizedNew.episode ? (existing.duration || null) : null),
                completed,
                providerId: data.providerId || existing?.providerId || null,
                updatedAt: Date.now()
            };

            const key = `${this.STORAGE_PREFIX}${movieId}`;
            const saved = await new Promise((resolve, reject) => {
                if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                    chrome.storage.local.set({ [key]: storageData }, () => {
                        if (chrome.runtime && chrome.runtime.lastError) {
                            console.error('Failed to save progress:', chrome.runtime.lastError);
                            reject(chrome.runtime.lastError);
                        } else {
                            resolve(storageData);
                        }
                    });
                } else {
                    resolve(storageData);
                }
            });
            // The cloud copy never delays the local write or the next one.
            this._pushCloud(movieId, storageData).catch(() => {});
            return saved;
        }).catch(e => {
            console.warn('[ProgressService] saveProgress error:', e);
        });

        this._writeQueues.set(movieId, writePromise);
        return writePromise;
    }

    /**
     * Get progress for a specific movie/show
     * @param {string|number} movieId 
     * @returns {Promise<Object|null>}
     */
    async getProgress(movieId, { localOnly = false } = {}) {
        if (!movieId) {
            return null;
        }
        const local = await this._getLocalProgress(movieId);
        if (localOnly) return local;
        const cloud = await this._pullCloud(movieId, local).catch(() => null);
        return cloud ? normalizeProgressRecord(cloud) : local;
    }

    /**
     * Local progress only, without asking the cloud.
     * @param {string|number} movieId
     * @returns {Promise<Object|null>}
     */
    async _getLocalProgress(movieId) {
        if (!movieId) {
            return null;
        }
        
        const key = `${this.STORAGE_PREFIX}${movieId}`;
        
        return new Promise((resolve, reject) => {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                chrome.storage.local.get([key], (result) => {
                    if (chrome.runtime && chrome.runtime.lastError) {
                        console.error('[ProgressService] getProgress FAILED:', chrome.runtime.lastError);
                        reject(chrome.runtime.lastError);
                    } else {
                        const raw = result[key] || null;
                        const normalized = normalizeProgressRecord(raw);
                        resolve(normalized);
                    }
                });
            } else {
                resolve(null);
            }
        });
    }

    /**
     * Progress of every title as this browser has it. The cloud's newer positions come into it
     * through `syncAllFromCloud()`.
     * @returns {Promise<Object>} Map of movieId -> progress object
     */
    async getLocalProgress() {
        const storage = typeof chrome !== 'undefined' ? chrome.storage?.local : null;
        if (!storage) return {};
        // Read only the progress keys. Local storage also holds tens of megabytes
        // of movie and poster caches, and reading all of it took most of a second.
        const keys = (await storage.getKeys()).filter(key => key.startsWith(this.STORAGE_PREFIX));
        const items = keys.length > 0 ? await storage.get(keys) : {};
        return Object.fromEntries(Object.entries(items)
            .map(([key, record]) => [key.slice(this.STORAGE_PREFIX.length), normalizeProgressRecord(record)]));
    }

    /** The same after asking the cloud (useful for lists). */
    async getAllProgress() {
        try {
            const progress = await this.getLocalProgress();
            return { ...progress, ...await this.syncAllFromCloud().catch(() => ({})) };
        } catch (error) {
            console.error('[ProgressService] getAllProgress FAILED:', error);
            throw error;
        }
    }
}

// Export for usage
if (typeof window !== 'undefined') {
    window.ProgressService = ProgressService;
    window.normalizeProgressRecord = normalizeProgressRecord;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        ProgressService,
        normalizeProgressRecord,
        cloudDocToProgressRecord,
        isCloudProgressNewer
    };
}
