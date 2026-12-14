/**
 * RatingsRefreshService refreshes public Kinopoisk and IMDb ratings at most once a week.
 */
class RatingsRefreshService {
    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'movies';
        this.refreshIntervalMs = 7 * 24 * 60 * 60 * 1000;
        this.lockLifetimeMs = 60 * 1000;
    }

    getLocalCacheKey(kinopoiskId) {
        return `local_movie_cache_${kinopoiskId}`;
    }

    getCardRatingsCacheKey() {
        return 'movie_card_ratings_v4';
    }

    async getLocalMovie(kinopoiskId) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return {};
        const key = this.getLocalCacheKey(kinopoiskId);
        const stored = await chrome.storage.local.get(key);
        return stored[key] || {};
    }

    async saveLocalMovie(kinopoiskId, movie) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
        await chrome.storage.local.set({ [this.getLocalCacheKey(kinopoiskId)]: movie });
    }

    async getFreshCardRatingRecord(kinopoiskId) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;

        const key = this.getCardRatingsCacheKey();
        const stored = await chrome.storage.local.get(key);
        const record = stored?.[key]?.[`kp:${kinopoiskId}`];
        if (!record || Number(record.expiresAt) <= Date.now()) return null;

        return record;
    }

    static normalizeImdbId(value) {
        const id = String(value || '').trim();
        return /^tt\d{7,10}$/i.test(id) ? id : null;
    }

    mergeRatingSources(result, sharedRecord) {
        if (!sharedRecord) return result;

        const merged = {
            ...(result || {}),
            votes: { ...(result?.votes || {}) }
        };
        // The card cache keeps the IMDb ID found on the Kinopoisk page; the
        // IMDb rating tile needs it to link to the title.
        const sharedImdbId = RatingsRefreshService.normalizeImdbId(sharedRecord.imdbId);
        if (!RatingsRefreshService.normalizeImdbId(merged.imdbId) && sharedImdbId) merged.imdbId = sharedImdbId;
        if (Number(sharedRecord.imdbCheckedAt) > 0) merged.imdbCheckedAt = Number(sharedRecord.imdbCheckedAt);
        const providers = [
            ['kpRating', 'kp'],
            ['imdbRating', 'imdb']
        ];

        providers.forEach(([ratingField, voteField]) => {
            if (Number(merged[ratingField]) <= 0 && Number(sharedRecord[ratingField]) > 0) {
                merged[ratingField] = Number(sharedRecord[ratingField]);
            }
            const currentVotes = Number(merged.votes[voteField]);
            if ((!Number.isFinite(currentVotes) || currentVotes <= 0)
                && Number(sharedRecord.votes?.[voteField]) > 0) {
                merged.votes[voteField] = Number(sharedRecord.votes[voteField]);
            }
        });

        return merged;
    }

    /**
     * Read and refresh ratings from the storage source selected by community rating state.
     */
    async checkAndRefreshRatings(kinopoiskId, imdbId, onRefreshStart, baseRatings = null) {
        if (!kinopoiskId) {
            throw new Error('Kinopoisk ID is required to refresh ratings');
        }

        const sharedCardRecord = await this.getFreshCardRatingRecord(kinopoiskId);
        const cachedBase = this.mergeRatingSources({
            kpRating: Number(baseRatings?.kpRating) || 0,
            imdbRating: Number(baseRatings?.imdbRating) || 0,
            votes: { ...(baseRatings?.votes || {}) }
        }, sharedCardRecord);

        if (sharedCardRecord
            && Number(cachedBase.kpRating) > 0
            && Number(cachedBase.imdbRating) > 0) {
            const cacheComplete = Number(cachedBase.votes?.kp) > 0
                && Number(cachedBase.votes?.imdb) > 0;
            console.info('[RatingsRefresh] Returning provider cache without refresh', {
                kinopoiskId,
                kpRating: Number(cachedBase.kpRating),
                imdbRating: Number(cachedBase.imdbRating),
                kpVotes: Number(cachedBase.votes?.kp) || 0,
                imdbVotes: Number(cachedBase.votes?.imdb) || 0,
                cacheComplete,
                cacheHit: true
            });
            return {
                ...cachedBase,
                refreshed: false,
                cacheComplete,
                cacheHit: true
            };
        }

        const movieRef = this.db.collection(this.collection).doc(kinopoiskId.toString());
        const movieSnapshot = await movieRef.get();
        const isCommunityRated = movieSnapshot.exists && movieSnapshot.data().hasCommunityRating === true;

        if (sharedCardRecord) {
            console.info('[RatingsRefresh] Using fresh Home/Catalog provider cache', {
                kinopoiskId,
                kpRating: Number(sharedCardRecord.kpRating) || 0,
                imdbRating: Number(sharedCardRecord.imdbRating) || 0
            });
        }

        const result = isCommunityRated
            ? this.refreshFirestoreRatings(movieRef, kinopoiskId, imdbId, onRefreshStart, sharedCardRecord)
            : this.refreshLocalRatings(kinopoiskId, imdbId, onRefreshStart, sharedCardRecord);

        return this.fillMissingImdbRating(this.mergeRatingSources(await result, sharedCardRecord), imdbId);
    }

    /**
     * Ratings are parsed at most once a week, and that parse may have run while the IMDb
     * proxy was down. A title still missing its IMDb rating asks the proxy again.
     */
    async fillMissingImdbRating(result, imdbId) {
        const id = RatingsRefreshService.normalizeImdbId(imdbId) || RatingsRefreshService.normalizeImdbId(result?.imdbId);
        if (!id || Number(result?.imdbRating) > 0) return result;
        const parser = new ImdbParsingService();
        if (typeof parser.getImdbRatingsBatch !== 'function') return result;
        const answer = (await parser.getImdbRatingsBatch([id]))?.get(id);
        if (!answer) return result;
        return {
            ...result,
            imdbId: id,
            imdbRating: Number(answer.rating) || 0,
            votes: { ...(result?.votes || {}), ...(Number(answer.votes) > 0 ? { imdb: Number(answer.votes) } : {}) },
            imdbCheckedAt: Date.now(),
            imdbChecked: true
        };
    }

    /** One writer at a time, across pages: each write replaces the whole card cache. */
    withCardCacheLock(callback) {
        const locks = globalThis.navigator?.locks;
        return locks?.request
            ? locks.request(`movie-ratings-cache:${this.getCardRatingsCacheKey()}`, callback)
            : callback();
    }

    persistCardRatingPatch(kinopoiskId, ratings) {
        return this.withCardCacheLock(() => this.writeCardRatingPatch(kinopoiskId, ratings));
    }

    async writeCardRatingPatch(kinopoiskId, ratings) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local || !kinopoiskId) return;

        const key = this.getCardRatingsCacheKey();
        const stored = await chrome.storage.local.get(key);
        const cache = stored?.[key] || {};
        const recordKey = `kp:${kinopoiskId}`;
        const now = Date.now();
        // Movie Details can open titles the card enrichment never saw; start
        // a record in the card-cache shape so the IMDb check is remembered.
        const current = cache[recordKey] || {
            status: 'resolved',
            kpId: Number(kinopoiskId),
            kpRating: 0,
            imdbRating: 0,
            votes: {},
            imdbId: null,
            updatedAt: now,
            expiresAt: now + 7 * 24 * 60 * 60 * 1000
        };

        const nextVotes = { ...(current.votes || {}) };
        if (Number(ratings?.votes?.kp) > 0) nextVotes.kp = Number(ratings.votes.kp);
        if (Number(ratings?.votes?.imdb) > 0) nextVotes.imdb = Number(ratings.votes.imdb);
        const imdbId = RatingsRefreshService.normalizeImdbId(current.imdbId)
            || RatingsRefreshService.normalizeImdbId(ratings?.imdbId);
        const nextKpRating = Number(ratings?.kpRating) > 0 ? Number(ratings.kpRating) : (Number(current.kpRating) || 0);
        const nextImdbRating = Number(ratings?.imdbRating) > 0 ? Number(ratings.imdbRating) : (Number(current.imdbRating) || 0);
        const nextCache = {
            ...cache,
            [recordKey]: {
                ...current,
                kpRating: nextKpRating,
                imdbRating: nextImdbRating,
                ...(imdbId ? { imdbId } : {}),
                kpState: nextKpRating > 0 ? 'available' : (current.kpState || 'unavailable'),
                imdbState: nextImdbRating > 0 ? 'available' : 'unavailable',
                status: nextKpRating > 0 || nextImdbRating > 0 ? 'resolved' : (current.status || 'no-ratings'),
                // The Kinopoisk page was read for IMDb data; Movie Details
                // and card enrichment wait before reading it again.
                ...(ratings?.imdbChecked ? {
                    imdbCheckedAt: now,
                    ...(nextImdbRating > 0 ? {} : { imdbRetryAfter: now + 12 * 60 * 60 * 1000, imdbCheckVersion: 2 })
                } : {}),
                votes: nextVotes,
                updatedAt: now,
                expiresAt: Math.max(Number(current.expiresAt) || 0, now + 7 * 24 * 60 * 60 * 1000)
            }
        };
        const maxEntries = 1000;
        const entries = Object.entries(nextCache);
        if (entries.length > maxEntries) {
            for (const [entryKey, entryVal] of entries) {
                if (entryKey !== recordKey && Number(entryVal?.expiresAt) > 0 && Number(entryVal.expiresAt) <= now) {
                    delete nextCache[entryKey];
                }
            }
            const remaining = Object.entries(nextCache);
            if (remaining.length > maxEntries) {
                remaining.sort((a, b) => (Number(a[1]?.updatedAt) || 0) - (Number(b[1]?.updatedAt) || 0));
                const overflow = remaining.length - maxEntries;
                for (let i = 0; i < overflow; i++) {
                    if (remaining[i][0] !== recordKey) delete nextCache[remaining[i][0]];
                }
            }
        }
        await chrome.storage.local.set({ [key]: nextCache });
    }

    async refreshFirestoreRatings(movieRef, kinopoiskId, imdbId, onRefreshStart, sharedCardRecord = null) {
        const now = Date.now();
        let currentMovie = {};
        let claimedRefreshLock = false;

        await this.db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(movieRef);
            currentMovie = snapshot.exists ? snapshot.data() : {};
            if (this.isFresh(currentMovie.lastRatingsParsedAt, now)) return;

            const parsingStartedAt = this.getTimestampMillis(currentMovie.ratingsParsingStartedAt);
            const hasActiveLock = currentMovie.ratingsParsingInProgress === true &&
                parsingStartedAt && now - parsingStartedAt < this.lockLifetimeMs;
            if (hasActiveLock) return;

            transaction.set(movieRef, {
                ratingsParsingInProgress: true,
                ratingsParsingStartedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            claimedRefreshLock = true;
        });

        if (!claimedRefreshLock) return this.toRatingsResult(currentMovie, false);

        try {
            const updates = await this.parseRatings(kinopoiskId, imdbId, onRefreshStart, false, sharedCardRecord);
            await movieRef.set({ ...updates, ratingsParsingInProgress: false }, { merge: true });
            const updatedSnapshot = await movieRef.get();
            return this.toRatingsResult(updatedSnapshot.data() || currentMovie, updates.lastRatingsParsedAt !== undefined);
        } catch (error) {
            console.error('[RatingsRefresh] Unexpected refresh error:', error);
            await movieRef.set({ ratingsParsingInProgress: false }, { merge: true });
            return this.toRatingsResult(currentMovie, false);
        }
    }

    async refreshLocalRatings(kinopoiskId, imdbId, onRefreshStart, sharedCardRecord = null) {
        const currentMovie = await this.getLocalMovie(kinopoiskId);
        if (this.isFresh(currentMovie.lastRatingsParsedAt, Date.now())) {
            return this.toRatingsResult(currentMovie, false);
        }

        try {
            const updates = await this.parseRatings(kinopoiskId, imdbId, onRefreshStart, true, sharedCardRecord);
            const updatedMovie = {
                ...currentMovie,
                ...updates,
                votes: { ...(currentMovie.votes || {}), ...(updates.votes || {}) },
                kinopoiskId: Number(kinopoiskId)
            };
            await this.saveLocalMovie(kinopoiskId, updatedMovie);
            return this.toRatingsResult(updatedMovie, updates.lastRatingsParsedAt !== undefined);
        } catch (error) {
            console.error('[RatingsRefresh] Unexpected local refresh error:', error);
            return this.toRatingsResult(currentMovie, false);
        }
    }

    /**
     * Kinopoisk's own API answers for both ratings in one quick request. Without it the
     * Kinopoisk page is parsed, which fails for a title that has too few votes for a rating.
     * @returns {Promise<Object|null>}
     */
    async readGraphqlRatings(kinopoiskId) {
        if (typeof KinopoiskGraphqlService !== 'function') return null;
        try {
            return await new KinopoiskGraphqlService().getMovieRatings(kinopoiskId);
        } catch (error) {
            console.warn('[RatingsRefresh] Kinopoisk GraphQL failed:', error?.message || error);
            return null;
        }
    }

    async parseRatings(kinopoiskId, imdbId, onRefreshStart, useLocalTimestamp = false, sharedCardRecord = null) {
        const hasSharedKpRating = Number(sharedCardRecord?.kpRating) > 0;
        const hasSharedImdbRating = Number(sharedCardRecord?.imdbRating) > 0;
        if (typeof onRefreshStart === 'function' && (!hasSharedKpRating || (imdbId && !hasSharedImdbRating))) onRefreshStart();

        const graphql = await this.readGraphqlRatings(kinopoiskId);
        const updates = {};
        let hasValidResult = false;
        if (graphql) {
            if (this.isValidRatingResult({ rating: graphql.kpRating, votes: graphql.kpVotes })) {
                updates.kpRating = graphql.kpRating;
                updates.votes = { kp: graphql.kpVotes };
                hasValidResult = true;
            }
            if (this.isValidRatingResult({ rating: graphql.imdbRating, votes: graphql.imdbVotes })) {
                updates.imdbRating = graphql.imdbRating;
                updates.votes = { ...(updates.votes || {}), imdb: graphql.imdbVotes };
                hasValidResult = true;
            }
        }
        const needsKinopoiskPage = !graphql && !hasSharedKpRating;
        const needsImdbSource = imdbId && !hasSharedImdbRating && updates.imdbRating === undefined;

        const kinopoiskParser = new KinopoiskRatingParsingService();
        const imdbParser = new ImdbParsingService();
        const ratingRequests = [];
        if (needsKinopoiskPage) {
            ratingRequests.push({
                provider: 'kp',
                promise: kinopoiskParser.getKinopoiskRating(kinopoiskId)
            });
        }
        if (needsImdbSource) {
            ratingRequests.push({
                provider: 'imdb',
                promise: imdbParser.getImdbRatingPreferProxy
                    ? imdbParser.getImdbRatingPreferProxy(imdbId)
                    : imdbParser.getImdbRating(imdbId)
            });
        }
        const settledResults = await Promise.allSettled(ratingRequests.map(request => request.promise));
        const resultsByProvider = new Map(
            settledResults.map((result, index) => [ratingRequests[index].provider, result])
        );
        const kinopoiskResult = resultsByProvider.get('kp');
        const imdbResult = resultsByProvider.get('imdb');

        if (kinopoiskResult?.status === 'fulfilled' && this.isValidRatingResult(kinopoiskResult.value)) {
            updates.kpRating = kinopoiskResult.value.rating;
            updates.votes = { kp: kinopoiskResult.value.votes };
            hasValidResult = true;
        } else if (kinopoiskResult?.status === 'rejected') {
            console.warn('[RatingsRefresh] Kinopoisk refresh failed:', kinopoiskResult.reason);
        }

        if (imdbResult?.status === 'fulfilled' && this.isValidRatingResult(imdbResult.value)) {
            updates.imdbRating = imdbResult.value.rating;
            updates.votes = { ...(updates.votes || {}), imdb: imdbResult.value.votes };
            hasValidResult = true;
        } else if (imdbResult?.status === 'rejected') {
            console.warn('[RatingsRefresh] IMDb refresh failed:', imdbResult.reason);
        }

        if (hasValidResult) {
            updates.lastRatingsParsedAt = useLocalTimestamp
                ? new Date().toISOString()
                : firebase.firestore.FieldValue.serverTimestamp();
        }
        return updates;
    }

    isFresh(timestamp, now) {
        const lastParsedAt = this.getTimestampMillis(timestamp);
        return lastParsedAt && now - lastParsedAt < this.refreshIntervalMs;
    }

    getTimestampMillis(value) {
        if (!value) return 0;
        if (typeof value.toMillis === 'function') return value.toMillis();
        if (typeof value.toDate === 'function') return value.toDate().getTime();
        const parsed = new Date(value).getTime();
        return Number.isFinite(parsed) ? parsed : 0;
    }

    isValidRatingResult(result) {
        return Boolean(result) && typeof result.rating === 'number' && Number.isFinite(result.rating) &&
            result.rating >= 0 && result.rating <= 10 && Number.isInteger(result.votes) && result.votes > 0;
    }

    toRatingsResult(movie, refreshed) {
        return {
            kpRating: movie.kpRating || 0,
            imdbRating: movie.imdbRating || 0,
            votes: movie.votes || {},
            refreshed
        };
    }
}

if (typeof window !== 'undefined') {
    window.RatingsRefreshService = RatingsRefreshService;
}
