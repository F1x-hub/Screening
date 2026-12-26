/**
 * Finished games, counted for the game achievements. A result is one update of the
 * signed-in user's document: `gameStats.played.<game>` and `gameStats.won.<game>` grow by
 * increment, so two tabs never overwrite each other, and `gameStats.feats.<game>` turns
 * true once the game's mastery goal is met. Guests and failed writes are silently skipped:
 * the games never wait for this. AchievementEngine reads the counts through `gameTotals`.
 */
import { tellMascot } from '../mascot/mascotSignal.js';

/** The games that report, by the key they are stored under. */
export const GAME_IDS = Object.freeze(['tetris', 'snake', 'g2048', 'quiz', 'wordGuess', 'rubiks', 'chess', 'battleship', 'zalp']);

/** The mastery goals of the games that cannot be won; every other game's goal is a win. */
export const TETRIS_FEAT_LEVEL = 10;
export const SNAKE_FEAT_APPLES = 50;

/**
 * An arcade run lost sooner than this is not a game played: starting and dropping a game
 * would otherwise open «Игрок» and «Знаток игр» in a minute.
 */
export const MIN_COUNTED_RUN_MS = 15000;

const count = value => Math.max(0, Math.floor(Number(value) || 0));

/**
 * Totals of a stored `gameStats` map, counting only known games.
 * @returns {{played: number, won: number, tried: number, feats: number}}
 */
export function gameTotals(stats) {
    const played = stats?.played || {};
    const won = stats?.won || {};
    const feats = stats?.feats || {};
    return GAME_IDS.reduce((totals, id) => {
        const games = count(played[id]);
        totals.played += games;
        totals.won += count(won[id]);
        if (games > 0) totals.tried++;
        if (feats[id] === true) totals.feats++;
        return totals;
    }, { played: 0, won: 0, tried: 0, feats: 0 });
}

/**
 * Reports one finished game of the signed-in user.
 * @param {string} game - one of GAME_IDS
 * @param {{won?: boolean, feat?: boolean, draw?: boolean}} [result] - `feat` defaults to `won`
 * @returns {Promise<boolean>} whether the result was stored
 */
export async function recordGameResult(game, { won = false, feat = won, draw = false } = {}) {
    if (!draw) tellMascot(won || feat ? 'won' : 'lost');
    const manager = globalThis.firebaseManager;
    const uid = manager?.getCurrentUser?.()?.uid;
    const FieldValue = globalThis.firebase?.firestore?.FieldValue;
    if (!GAME_IDS.includes(game) || !uid || !manager?.db || typeof FieldValue?.increment !== 'function') return false;
    const update = { [`gameStats.played.${game}`]: FieldValue.increment(1) };
    if (won) update[`gameStats.won.${game}`] = FieldValue.increment(1);
    if (feat) update[`gameStats.feats.${game}`] = true;
    try {
        await manager.db.collection('users').doc(uid).update(update);
        manager.markAchievementsPending?.(uid);
        return true;
    } catch (error) {
        console.warn('[Games] result not saved:', error?.code || error?.message || error);
        return false;
    }
}
