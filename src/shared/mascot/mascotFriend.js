// The friendship with Popcorn: points for time spent together, a level that only grows, what each level opens, the hat
// he wears and the records of his games. Kept on this computer only; `store` reads and writes one plain object.
import { TRICKS } from './mascotMoves.js';

export const LEVELS = [0, 10, 30, 60, 100, 160, 240, 340, 460, 600];
export const HAT_LEVELS = [
    { id: 'cone', level: 2 },
    { id: 'cap', level: 3 },
    { id: 'propeller', level: 5 },
    { id: 'tophat', level: 7 },
    { id: 'crown', level: 10 }
];
// What earns points, and how many of them a day: a game is worth more than a stroke, and nobody has to grind.
const WORTH = {
    hello: [3, 3],
    pet: [1, 8],
    fetch: [1, 12],
    catch: [5, 15],
    seek: [5, 15],
    rated: [2, 10],
    added: [1, 5],
    watched: [3, 6],
    trick: [1, 5]
};

export function createFriend(store) {
    const today = () => {
        const d = new Date();
        return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    };
    const F = { points: 0, hat: null, best: {}, day: today(), got: {} };
    /** What is kept may have changed in another tab: read it again before every change. */
    const sync = () => Object.assign(F, store.read());
    sync();
    const levelOf = p => LEVELS.filter(n => p >= n).length;
    const save = () => store.write(F);
    return {
        sync,
        get level() {
            return levelOf(F.points);
        },
        get points() {
            return F.points;
        },
        get hat() {
            return F.hat;
        },
        get best() {
            return F.best;
        },
        /** The way to the next level, 0..1; 1 at the last one. */
        get progress() {
            const l = levelOf(F.points);
            return l >= LEVELS.length ? 1 : (F.points - LEVELS[l - 1]) / (LEVELS[l] - LEVELS[l - 1]);
        },
        get tricks() {
            const l = levelOf(F.points);
            return TRICKS.filter(t => t.level <= l).map(t => t.id);
        },
        get hats() {
            const l = levelOf(F.points);
            return HAT_LEVELS.map(h => ({ ...h, open: h.level <= l }));
        },
        /** Gives points for something done together; returns the new level when it has grown, else 0. */
        earn(what) {
            const [n, most] = WORTH[what];
            sync();
            if (F.day !== today()) {
                F.day = today();
                F.got = {};
            }
            const left = most - (F.got[what] || 0);
            if (left <= 0) return 0;
            const was = levelOf(F.points),
                add = Math.min(n, left);
            F.got[what] = (F.got[what] || 0) + add;
            F.points += add;
            save();
            const is = levelOf(F.points);
            return is > was ? is : 0;
        },
        wear(id) {
            sync();
            F.hat = id;
            save();
        },
        /** Keeps a record; more is better unless `less`. Returns true for a new one. */
        record(game, value, less = false) {
            sync();
            const was = F.best[game];
            if (was !== undefined && (less ? value >= was : value <= was)) return false;
            F.best = { ...F.best, [game]: value };
            save();
            return true;
        },
        /** What a level has opened: { tricks, hats }. */
        opened: level => ({
            tricks: TRICKS.filter(t => t.level === level).map(t => t.id),
            hats: HAT_LEVELS.filter(h => h.level === level).map(h => h.id)
        })
    };
}
