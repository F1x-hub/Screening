/**
 * The parts of the year in review that are read when the story opens, each one bounded,
 * capped by a timeout and optional: one `ratings` query for the title the user and the room
 * parted on most, the marathon items with their films' ratings, and the yearly audience
 * documents, which exist only once the server job wrote them. A part that fails or is late
 * is left out of the story.
 */

import { marathonYear, percentileOf, roomSpread } from './YearReview.js';
import { listRounds, loadMarathonItems } from '../../shared/utils/marathonHistory.js';

export const EXTRA_TIMEOUT_MS = 5000;

/** The promise's answer, or null when it is late or fails. */
function capped(promise, ms) {
    let timer;
    return Promise.race([
        Promise.resolve(promise).catch(error => {
            console.warn('YearReview: an extra part is unavailable', error?.code || error);
            return null;
        }),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); })
    ]).finally(() => clearTimeout(timer));
}

/**
 * @param {object} review - buildYearReview()
 * @param {object} source
 * @param {string} source.uid - whose review it is
 * @param {Array<object>} source.ratings - that user's ratings
 * @param {object} source.db - Firestore
 * @param {object} source.ratingService - RatingService (fetchCurrentRatingsForMovies)
 * @param {object} source.userService - UserService (getUserProfile)
 * @returns {Promise<{spread: object|null, marathon: object|null, percentile?: object, friend?: object}>}
 */
export function loadYearReviewExtras(review, source, { timeoutMs = EXTRA_TIMEOUT_MS } = {}) {
    return Promise.all([
        capped(loadSpread(review, source), timeoutMs),
        capped(loadMarathon(review, source), timeoutMs),
        capped(loadAudience(review, source), timeoutMs)
    ]).then(([spread, marathon, audience]) => ({ spread, marathon, ...(audience || {}) }));
}

/** How the room scored the title of the guess: one query by movie ID. */
export async function loadSpread(review, { uid, ratingService }) {
    const answer = review.guess?.answer;
    if (!answer || !ratingService) return null;
    try {
        const { currentRatings } = await ratingService.fetchCurrentRatingsForMovies([answer.movieId]);
        return roomSpread(currentRatings, uid, answer.score);
    } catch (error) {
        console.warn('YearReview: room spread unavailable', error?.code || error);
        return null;
    }
}

async function displayPeople(userService, userIds) {
    const people = new Map();
    await Promise.all(userIds.map(async userId => {
        try {
            const profile = await userService?.getUserProfile(userId);
            if (!profile) return;
            people.set(userId, { name: globalThis.Utils?.getDisplayName?.(profile) || profile.displayName || '', photo: profile.photoURL || '' });
        } catch {
            // A profile that cannot be read shows initials only.
        }
    }));
    return people;
}

export async function loadMarathon(review, { uid, db, ratingService, userService, ratings }) {
    if (!db || !ratingService) return null;
    try {
        const items = await loadMarathonItems(db);
        const rounds = listRounds(items);
        const films = rounds.flatMap(round => round.items.filter(item => item.state === 'watched').map(item => item.kpId));
        if (!films.length) return null;
        const { currentRatings } = await ratingService.fetchCurrentRatingsForMovies(films);
        const result = marathonYear(items, currentRatings, uid, ratings, review.year);
        if (!result.taken) return null;
        result.people = await displayPeople(userService, result.podium.map(entry => entry.userId).filter(userId => userId !== uid));
        return result;
    } catch (error) {
        // Unapproved accounts cannot read the marathon: the page is left out.
        console.warn('YearReview: marathon unavailable', error?.code || error);
        return null;
    }
}

/**
 * Numbers across the whole audience: `yearReviews/{year}` (hours of everyone, as a
 * histogram) and `yearReviews/{year}/viewers/{uid}` (the closest viewer by taste), both
 * written by the server job; until they exist both parts stay hidden.
 */
export async function loadAudience(review, { uid, db, userService }) {
    if (!db) return null;
    const yearRef = db.collection('yearReviews').doc(String(review.year));
    const [audience, viewer] = await Promise.all([
        yearRef.get().then(doc => (doc.exists ? doc.data() : null), () => null),
        yearRef.collection('viewers').doc(uid).get().then(doc => (doc.exists ? doc.data() : null), () => null)
    ]);
    const result = {};
    const percentile = percentileOf(review.hours, audience);
    if (percentile && review.watch.films) result.percentile = percentile;
    const match = viewer?.match;
    if (match?.uid && Number.isFinite(Number(match.score))) {
        const runners = (Array.isArray(viewer.runners) ? viewer.runners : []).filter(entry => entry?.uid).slice(0, 2);
        const people = await displayPeople(userService, [match.uid, ...runners.map(entry => entry.uid)]);
        const person = people.get(match.uid);
        if (person?.name) {
            result.friend = {
                ...person,
                score: Math.round(Number(match.score)),
                common: Number(match.common) || 0,
                difference: Number(match.difference) || 0,
                shared: Array.isArray(match.shared) ? match.shared.map(String) : [],
                runners: runners.map(entry => ({ ...(people.get(entry.uid) || {}), score: Math.round(Number(entry.score) || 0) }))
                    .filter(entry => entry.name)
            };
        }
    }
    return result;
}
