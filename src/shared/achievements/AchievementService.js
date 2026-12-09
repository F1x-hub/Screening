/**
 * Loads the data achievements are counted from and stores reached tiers.
 *
 * Some sources are readable only by their owner (reactions the user gave), so
 * progress is recomputed only for the signed-in user. The result is stored on
 * users/{uid} as `achievements` ({id: {tier, at: {tier: ISO date}}}; the cat trail adds `steps`) plus
 * `achievementPoints`, and other users see that stored snapshot.
 *
 * Reads: the ratings snapshot ProfileService already shares, the movie metadata the
 * profile's statistics already hold (or one batched read), `in`/equality queries that bill
 * only for matches, two `count()` aggregations for the bookmark lists, and the items of
 * every marathon round, which the profile's statistics share for a minute. A person who
 * brought a watched film adds the current round document and everyone's ratings of the
 * films of those rounds, to find the rounds they won. Game results, the pinned films and
 * the stored record come with the user document, read in the transaction that writes.
 */
import { evaluateAll, computeMetrics, mergeUnlocks, migrateLegacy, totalPoints } from './AchievementEngine.js';
import { TRAIL_ID, TRAIL_STEPS, trailSteps } from './catTrail.js';
import { filmsOfOwnRounds, loadMarathonItems } from '../utils/marathonHistory.js';

const IN_QUERY_CHUNK = 30;
const chunk = (values, size) => {
    const chunks = [];
    for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size));
    return chunks;
};

export class AchievementService {
    constructor({ db, profileService }) {
        this.db = db;
        this.profileService = profileService;
        // One recompute per user at a time: {uid, promise}.
        this.inflight = null;
    }

    async safe(label, work, fallback) {
        try {
            return await work();
        } catch (error) {
            console.warn(`[Achievements] ${label} unavailable:`, error?.code || error?.message || error);
            return fallback;
        }
    }

    /**
     * @param {Object} [options]
     * @param {Object} [options.movies] - movie metadata by id the page already loaded
     */
    async loadData(uid, profile = {}, { movies: knownMovies = null } = {}) {
        const ratings = await this.profileService.getSortedUniqueRatings(uid);
        const movieIds = [...new Set(ratings.map(rating => rating.movieId).filter(Boolean).map(String))];
        const reactableIds = ratings
            .filter(rating => rating?.id && [rating.comment, rating.review].some(text => typeof text === 'string' && text.trim()))
            .map(rating => String(rating.id));
        const documentId = firebase.firestore.FieldPath.documentId();
        const countWhere = (collection, field, value, extra = null) => this.safe(collection, async () => {
            let query = this.db.collection(collection).where(field, '==', value);
            if (extra) query = query.where(extra[0], '==', extra[1]);
            // An aggregation bills one read per thousand matches instead of every document.
            if (typeof query.count === 'function') return Number((await query.count().get()).data().count) || 0;
            return (await query.get()).size;
        }, 0);
        const missing = knownMovies ? movieIds.filter(id => !knownMovies[id] && !knownMovies[Number(id)]) : movieIds;

        const [loadedMovies, reactionSummaries, reactionsGiven, marathonItems, marathonCurrent, watchlistCount, watchingCount, collections] = await Promise.all([
            this.safe('movies', () => missing.length ? this.profileService.movieCacheService.getBatchCachedMovies(missing, { localMaxAgeMs: this.profileService.constructor.MOVIE_LOCAL_MAX_AGE_MS }) : {}, {}),
            this.safe('reactions', async () => {
                const snapshots = await Promise.all(chunk(reactableIds, IN_QUERY_CHUNK).map(part => this.db
                    .collection('commentReactionSummaries').where(documentId, 'in', part).get()));
                return snapshots.flatMap(snapshot => snapshot.docs.map(doc => ({ ratingId: doc.id, ...doc.data() })));
            }, []),
            // The documents, not a count: a reaction to one's own review counts on neither side.
            this.safe('reactions given', async () => (await this.db.collection('commentReactions').where('userId', '==', uid).get())
                .docs.map(doc => {
                    const { ratingId = null, types = null, type = null } = doc.data() || {};
                    return { ratingId, types, type };
                }), []),
            this.safe('marathon', () => loadMarathonItems(this.db), []),
            this.safe('marathon round', async () => {
                const snapshot = await this.db.collection('randomMarathons').doc('current').get();
                return snapshot.exists ? snapshot.data() : null;
            }, undefined),
            countWhere('favorites', 'userId', uid, ['status', 'plan_to_watch']),
            countWhere('favorites', 'userId', uid, ['status', 'watching']),
            this.safe('collections', async () => (await this.db.collection('users').doc(uid)
                .collection('collections').get()).docs.map(doc => doc.data()), [])
        ]);

        // Without the round document the newest round may still be running, so it is left out.
        const roundIds = marathonItems.map(item => Number(item?.roundId)).filter(Number.isInteger);
        const current = marathonCurrent !== undefined ? marathonCurrent
            : roundIds.length ? { roundId: Math.max(...roundIds), status: 'unknown' } : null;
        const films = filmsOfOwnRounds(marathonItems, uid, current);
        const ratingService = this.profileService.ratingService;
        const marathonRatings = films.length && ratingService
            ? await this.safe('marathon ratings', async () => (await ratingService.fetchCurrentRatingsForMovies(films)).currentRatings, [])
            : [];

        return {
            uid,
            ratings,
            movies: { ...(knownMovies || {}), ...loadedMovies },
            reactionSummaries,
            reactionsGiven,
            marathonItems,
            marathonRatings,
            marathonCurrent: current,
            watchlistCount,
            watchingCount,
            collections,
            catTrail: trailSteps(profile.achievements),
            pinned: Array.isArray(profile.pinnedMovies) ? profile.pinnedMovies : [],
            createdAt: profile.createdAt,
            gameStats: profile.gameStats,
            stored: profile.achievements,
            now: Date.now()
        };
    }

    /**
     * Recomputes the signed-in user's achievements and saves new tiers. A second call for the
     * same user while one runs (the tab opened during the background recompute) gets the same
     * promise, so nothing is read, written or announced twice.
     * @param {Object} [options] - see loadData
     * @returns {Promise<{results: Array, metrics: Object, stored: Object, unlocked: Array, points: number, firstRecord: boolean, trailStep: number}>}
     */
    sync(uid, profile = {}, options = {}) {
        if (this.inflight?.uid === uid) return this.inflight.promise;
        const promise = this.recompute(uid, profile, options).finally(() => {
            if (this.inflight?.promise === promise) this.inflight = null;
        });
        this.inflight = { uid, promise };
        return promise;
    }

    async recompute(uid, profile, options) {
        const data = await this.loadData(uid, profile, options);
        const ref = this.db.collection('users').doc(uid);
        // The record is read where it is written, not taken from the page: a profile opened
        // long ago in another tab must not earn again what was earned since, move its dates or
        // take the cat's frame back. Game results and pinned films come from the same read.
        return this.db.runTransaction(async transaction => {
            const snapshot = await transaction.get(ref);
            const user = snapshot.exists ? snapshot.data() || {} : profile;
            const stored = user.achievements && typeof user.achievements === 'object' ? user.achievements : {};
            const metrics = computeMetrics({
                ...data,
                catTrail: trailSteps(stored),
                pinned: Array.isArray(user.pinnedMovies) ? user.pinnedMovies : [],
                createdAt: user.createdAt ?? data.createdAt,
                gameStats: user.gameStats,
                stored
            });
            const results = evaluateAll(metrics, stored);
            const merged = mergeUnlocks(stored, results);
            const points = totalPoints(merged.stored);
            if (snapshot.exists && (merged.changed || Number(user.achievementPoints) !== points)) {
                // Only the entries that changed, by field path: petting the cat cannot be
                // recomputed. A yearly series' old single id is deleted once it has moved.
                transaction.update(ref, {
                    ...Object.fromEntries(merged.removedIds.map(id => [`achievements.${id}`, firebase.firestore.FieldValue.delete()])),
                    ...Object.fromEntries(merged.changedIds.map(id => [`achievements.${id}`, merged.stored[id]])),
                    achievementPoints: points,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                });
            }
            const steps = trailSteps(merged.stored);
            return {
                results, metrics, stored: merged.stored, unlocked: merged.unlocked, points,
                // A first recompute turns a whole history into tiers: announced as one summary.
                firstRecord: Object.keys(stored).length === 0,
                trailStep: steps > trailSteps(stored) ? steps : 0,
                // The owner's frame choice, for a page that redraws the navbar frame.
                frame: { chosen: user.rankFrameLevel ?? null, show: user.showRankFrame !== false }
            };
        });
    }

    /**
     * Stores a one-off achievement earned by an action the recompute cannot see (petting the
     * cat, saving the year's card). Only that entry is written, by field path, against the
     * record read in the same transaction (`stored` only stands in when there is none); one
     * already earned keeps its date.
     * @returns {Promise<{stored: Object, points: number}>}
     */
    async earnOneOff(uid, stored = {}, id, extra = {}) {
        // A recompute in flight must not answer after this write with what it read before it.
        await this.inflight?.promise.catch(() => {});
        const ref = this.db.collection('users').doc(uid);
        return this.db.runTransaction(async transaction => {
            const snapshot = await transaction.get(ref);
            const record = snapshot.exists ? snapshot.data()?.achievements : null;
            // The caller keeps what this returns, so an old id is moved here too, not left for the recompute.
            const { stored: current, moved } = migrateLegacy(record && typeof record === 'object' ? record : stored);
            const had = Number(current[id]?.tier) >= 1;
            if (had && !Object.keys(moved).length) return { stored: current, points: totalPoints(current), earned: false };
            const entry = had ? current[id] : { tier: 1, at: { 1: new Date().toISOString() }, ...extra };
            const next = { ...current, [id]: entry };
            const points = totalPoints(next);
            transaction.update(ref, {
                ...Object.fromEntries(Object.entries(moved).flatMap(([from, to]) => [
                    [`achievements.${from}`, firebase.firestore.FieldValue.delete()],
                    ...(to ? [[`achievements.${to}`, next[to]]] : [])
                ])),
                [`achievements.${id}`]: entry,
                achievementPoints: points,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            return { stored: next, points, earned: !had };
        });
    }

    /** The last step of the cat trail. @returns {Promise<{stored: Object, points: number}>} */
    completeTrail(uid, stored = {}) {
        return this.earnOneOff(uid, stored, TRAIL_ID, { steps: TRAIL_STEPS });
    }
}
