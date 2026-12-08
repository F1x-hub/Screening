/**
 * Achievement catalog: every achievement, its category, icon, the metric it
 * counts and the thresholds of its tiers. Names and descriptions live in the
 * `achievements.items.<id>` locale keys; tier visuals come from the tier index
 * (AchievementBadge), so adding an achievement means one entry here, one icon
 * with its illustrated scene (AchievementScenes) and its locale text.
 *
 * A yearly series (YEARLY_SERIES) is earned anew every year: it becomes one
 * achievement per year, `<series>_<year>` («Хэллоуин 2026», `halloween_2026`),
 * with `series` and `year` on it and its locale text under the series. Its
 * `season` holds the local dates it can be earned in, inclusive (months are
 * 1-based; an end month before the start month falls in the next year, and the
 * window belongs to the year it starts in); `season.id`, when set, names the
 * SeasonalThemeService season whose dates it keeps. Seasonal points are a
 * bonus: they add to the total but not to the maximum that ranks are shares
 * of, because they can be earned only in their season. `bonus` does the same
 * for an achievement outside seasons, and `trail` marks the cat trail
 * (catTrail.js), whose steps are stored next to its tier.
 */
import { CLOSES, OPENS } from '../utils/yearReviewWindow.js';

export const CATEGORIES = ['ratings', 'variety', 'watching', 'lists', 'community', 'marathon', 'games', 'profile', 'special'];

/** Points for reaching tier 1..7; a one-off achievement counts as tier 4. */
export const TIER_POINTS = [10, 25, 50, 100, 200, 350, 500];
export const ONE_OFF_POINTS = 100;

export const ACHIEVEMENTS = [
    { id: 'rater', category: 'ratings', icon: 'clapper', metric: 'ratings', tiers: [5, 10, 50, 100, 250, 500, 1000] },
    { id: 'series', category: 'ratings', icon: 'tv', metric: 'series', tiers: [3, 10, 25, 50, 100] },
    { id: 'perfect', category: 'ratings', icon: 'ten', metric: 'tens', tiers: [1, 5, 10, 25, 50] },
    { id: 'merciless', category: 'ratings', icon: 'thumbsDown', metric: 'lows', tiers: [1, 5, 25, 50] },
    { id: 'streak', category: 'ratings', icon: 'flame', metric: 'streak', tiers: [3, 7, 30, 100, 365] },

    { id: 'traveler', category: 'variety', icon: 'globe', metric: 'countries', tiers: [5, 10, 20, 35, 50] },
    { id: 'genres', category: 'variety', icon: 'shapes', metric: 'genres', tiers: [5, 10, 15, 20] },
    { id: 'time_machine', category: 'variety', icon: 'hourglass', metric: 'decades', tiers: [3, 5, 7, 10] },
    { id: 'classics', category: 'variety', icon: 'landmark', metric: 'classics', tiers: [5, 10, 25, 50] },
    { id: 'anime', category: 'variety', icon: 'sparkles', metric: 'anime', tiers: [5, 10, 50, 100, 250] },
    { id: 'cartoons', category: 'variety', icon: 'smile', metric: 'cartoons', tiers: [5, 25, 50, 100] },
    { id: 'actors', category: 'variety', icon: 'users', metric: 'actors', tiers: [50, 250, 1000, 2500] },
    { id: 'directors', category: 'variety', icon: 'camera', metric: 'directors', tiers: [5, 25, 50, 100] },

    { id: 'hours', category: 'watching', icon: 'clock', metric: 'hours', tiers: [10, 50, 100, 500, 1000] },
    { id: 'in_progress', category: 'watching', icon: 'playCircle', metric: 'watching', tiers: [1, 5, 10, 25] },

    { id: 'collector', category: 'lists', icon: 'bookmark', metric: 'watchlist', tiers: [10, 50, 100, 500] },
    { id: 'curator', category: 'lists', icon: 'folder', metric: 'collections', tiers: [1, 5, 10, 25] },
    { id: 'filler', category: 'lists', icon: 'layers', metric: 'collectionItems', tiers: [10, 50, 200, 500] },

    { id: 'reviewer', category: 'community', icon: 'pen', metric: 'reviews', tiers: [1, 5, 10, 50, 100] },
    { id: 'writer', category: 'community', icon: 'book', metric: 'longReviews', tiers: [1, 5, 25] },
    { id: 'voice', category: 'community', icon: 'heart', metric: 'reactionsReceived', tiers: [5, 10, 50, 100, 500, 1000] },
    { id: 'generous', category: 'community', icon: 'thumbsUp', metric: 'reactionsGiven', tiers: [5, 25, 100, 500] },

    { id: 'marathoner', category: 'marathon', icon: 'wheel', metric: 'marathonRounds', tiers: [1, 5, 10, 25, 50] },
    { id: 'provider', category: 'marathon', icon: 'trophy', metric: 'marathonWatched', tiers: [1, 5, 25, 50] },
    // A round is won by the person who brought its best-liked film (marathonHistory.wonRounds).
    { id: 'champion', category: 'marathon', icon: 'podium', metric: 'marathonWins', tiers: [1, 3, 10, 25] },

    // Results the games report (gameResults.js), kept on the user document as `gameStats`.
    { id: 'gamer', category: 'games', icon: 'gamepad', metric: 'gamesPlayed', tiers: [10, 50, 200, 500, 1000] },
    { id: 'game_winner', category: 'games', icon: 'crown', metric: 'gamesWon', tiers: [1, 10, 50, 150, 300] },
    { id: 'game_explorer', category: 'games', icon: 'dice', metric: 'gamesTried', tiers: [3, 6, 9] },
    { id: 'game_master', category: 'games', icon: 'joystick', metric: 'gameFeats', tiers: [1, 3, 6, 9] },

    { id: 'showcase', category: 'profile', icon: 'pin', metric: 'pinned', tiers: [1, 3, 5] },
    { id: 'tenure', category: 'profile', icon: 'calendar', metric: 'accountDays', tiers: [30, 180, 365, 730, 1095] },

    { id: 'first_step', category: 'special', icon: 'flag', metric: 'ratings', tiers: [1], oneOff: true },
    { id: 'full_spectrum', category: 'special', icon: 'chart', metric: 'distinctScores', tiers: [10], oneOff: true },
    { id: 'night_owl', category: 'special', icon: 'moon', metric: 'nightRatings', tiers: [10], oneOff: true, hidden: true },
    { id: 'cat_trail', category: 'special', icon: 'cat', metric: 'catTrail', tiers: [3], oneOff: true, hidden: true, bonus: true, trail: true }
];

/**
 * Series earned once a year, from their `first` year on. Their metrics count per
 * year ({2026: 3}); a stored entry of the series' old single id moves to the year
 * its unlock date falls in (AchievementEngine.migrateLegacy).
 */
export const YEARLY_SERIES = [
    // Saving or copying the «Сеанс года» card of that year while its review is offered (YearReviewView).
    { series: 'year_review', category: 'special', icon: 'ticket', metric: 'yearReviewCard', tiers: [1], oneOff: true, first: 2026,
        season: { start: OPENS, end: CLOSES } },
    { series: 'halloween', category: 'special', icon: 'pumpkin', metric: 'halloweenHorror', tiers: [5], oneOff: true, hidden: true, first: 2026,
        season: { id: 'halloween', start: { month: 10, day: 17 }, end: { month: 11, day: 7 } } },
    // The holidays run into the next year but belong to the year they start in: «Кино под ёлкой 2026» lasts until 14 January 2027.
    { series: 'new_year', category: 'special', icon: 'tree', metric: 'newYearRatings', tiers: [10], oneOff: true, first: 2026,
        season: { id: 'newyear', start: { month: 12, day: 15 }, end: { month: 1, day: 14 } } }
];

export const SERIES_BY_ID = Object.fromEntries(YEARLY_SERIES.map(series => [series.series, series]));

/** Up to the year after this one, so a season that opens next year can be shown before it starts. */
export const LAST_YEAR = new Date().getFullYear() + 1;

/** The achievement of one series for one year. */
export function yearlyAchievement(series, year) {
    const def = { ...series, id: `${series.series}_${year}`, year, season: { ...series.season, year } };
    delete def.first;
    return def;
}

// Newest year first, so a series lists the one that runs or opens next before the years already earned.
for (const series of YEARLY_SERIES) {
    for (let year = LAST_YEAR; year >= series.first; year--) ACHIEVEMENTS.push(yearlyAchievement(series, year));
}

export const ACHIEVEMENTS_BY_ID = Object.fromEntries(ACHIEVEMENTS.map(def => [def.id, def]));

/** The locale key of an achievement's texts: a yearly one shares its series' texts, which take `{year}`. */
export const textKey = def => def?.series ?? def?.id;

/** The `{year}` of a yearly achievement's texts: the year its season starts in, «2026». */
export function yearLabel(def) {
    if (def?.year === undefined) return '';
    return String(def.year);
}

/**
 * Profile ranks I–VII as shares of all available points. The top rank needs
 * 90%, not every tier: a few hard tiers (1000 ratings, a year-long streak)
 * should not gate the final frame.
 */
export const RANK_SHARES = [0.02, 0.07, 0.15, 0.27, 0.42, 0.62, 0.9];

/** Points for an achievement at a reached tier count (0 = none). */
export function pointsFor(def, tier) {
    if (!def || !tier) return 0;
    if (def.oneOff) return ONE_OFF_POINTS;
    return TIER_POINTS.slice(0, tier).reduce((sum, value) => sum + value, 0);
}
