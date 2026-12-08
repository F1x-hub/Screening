/**
 * Shares of users per achievement tier («Есть у N%»).
 *
 * Clients store reached tiers on users/{uid}.achievements as
 * {id: {tier, at}}. On every user write this module diffs the counted tiers
 * before and after and turns the difference into counter increments for
 * achievementStats/global:
 *   participants         — approved users whose achievements were computed at least once
 *   tiers.<id>.<tier>    — of them, users who reached at least that tier
 * Writes that do not change what is counted produce no increments.
 *
 * Only approved users count (a document without approvalStatus is a legacy
 * approved one, as isApprovedUser in the rules), so approving or blocking a user
 * is itself the write that adds or removes their tiers. Only catalog
 * achievements count, each clamped to its own number of tiers: the owner's
 * client writes the map, and an unknown id or a tier past the last one would
 * otherwise inflate the counts and grow the stats document. rebuildStats
 * recounts the document from scratch for the admin-only rebuildAchievementStats.
 */

/**
 * Number of tiers of every permanent achievement in
 * src/shared/achievements/AchievementCatalog.js, which Cloud Functions cannot
 * import. tests/achievementStatsCatalog.test.mjs fails until this list matches it.
 */
const ACHIEVEMENT_TIERS = Object.freeze({
  rater: 7,
  series: 5,
  perfect: 5,
  merciless: 4,
  streak: 5,
  traveler: 5,
  genres: 4,
  time_machine: 4,
  classics: 4,
  anime: 5,
  cartoons: 4,
  actors: 4,
  directors: 4,
  hours: 5,
  in_progress: 4,
  collector: 4,
  curator: 4,
  filler: 4,
  reviewer: 5,
  writer: 3,
  voice: 6,
  generous: 4,
  marathoner: 5,
  provider: 4,
  champion: 4,
  gamer: 5,
  game_winner: 5,
  game_explorer: 3,
  game_master: 4,
  showcase: 3,
  tenure: 5,
  first_step: 1,
  full_spectrum: 1,
  night_owl: 1,
  cat_trail: 1,
});

/**
 * The catalog's YEARLY_SERIES: one achievement per year, `<series>_<year>`, from
 * the series' `first` year up to next year (AchievementCatalog LAST_YEAR).
 */
const YEARLY_SERIES = Object.freeze({
  year_review: Object.freeze({ tiers: 1, first: 2026 }),
  halloween: Object.freeze({ tiers: 1, first: 2026 }),
  new_year: Object.freeze({ tiers: 1, first: 2026 }),
});

const YEARLY_ID = new RegExp(`^(${Object.keys(YEARLY_SERIES).join("|")})_(\\d{4})$`);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** Number of tiers of a catalog achievement, or 0 for an id the catalog does not have. */
function tierCount(id, now = new Date()) {
  if (own(ACHIEVEMENT_TIERS, id)) return ACHIEVEMENT_TIERS[id];
  const match = YEARLY_ID.exec(id);
  if (!match) return 0;
  const series = YEARLY_SERIES[match[1]];
  const year = Number(match[2]);
  return year >= series.first && year <= now.getUTCFullYear() + 1 ? series.tiers : 0;
}

/** {id: tier} from a stored achievements map: catalog ids only, tiers clamped to the achievement's own. */
function tierMap(achievements, now = new Date()) {
  const result = {};
  if (!achievements || typeof achievements !== "object" || Array.isArray(achievements)) return result;
  for (const [id, entry] of Object.entries(achievements)) {
    const tiers = tierCount(id, now);
    if (!tiers) continue;
    const tier = Math.min(tiers, Math.max(0, Math.floor(Number(entry?.tier) || 0)));
    if (tier > 0) result[id] = tier;
  }
  return result;
}

/** An approved user, or a legacy one created before approvalStatus existed. */
const isApproved = (data) => !own(data, "approvalStatus") || data.approvalStatus === "approved";

/** Whether a user document counts: approved, with achievements computed at least once. */
const isCounted = (data) => Boolean(data && isApproved(data) && data.achievements
  && typeof data.achievements === "object" && !Array.isArray(data.achievements));

/**
 * Counter changes for one user write.
 * @returns {{participants: number, tiers: Object<string, Object<string, number>>, empty: boolean}}
 */
function achievementStatsDelta(before, after, now = new Date()) {
  const was = isCounted(before);
  const is = isCounted(after);
  const participants = (is ? 1 : 0) - (was ? 1 : 0);
  const previous = was ? tierMap(before.achievements, now) : {};
  const next = is ? tierMap(after.achievements, now) : {};
  const tiers = {};
  for (const id of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    const from = previous[id] || 0;
    const to = next[id] || 0;
    if (from === to) continue;
    const step = to > from ? 1 : -1;
    for (let tier = Math.min(from, to) + 1; tier <= Math.max(from, to); tier++) {
      tiers[id] = tiers[id] || {};
      tiers[id][tier] = step;
    }
  }
  return { participants, tiers, empty: participants === 0 && Object.keys(tiers).length === 0 };
}

/** Firestore set-merge payload with increments for a non-empty delta. */
function statsUpdate(delta, FieldValue) {
  const payload = { updatedAt: FieldValue.serverTimestamp() };
  if (delta.participants) payload.participants = FieldValue.increment(delta.participants);
  const tiers = {};
  for (const [id, byTier] of Object.entries(delta.tiers)) {
    tiers[id] = {};
    for (const [tier, step] of Object.entries(byTier)) tiers[id][tier] = FieldValue.increment(step);
  }
  if (Object.keys(tiers).length) payload.tiers = tiers;
  return payload;
}

/**
 * The stats counted from scratch over user documents (any iterable of their
 * data): the same rules as the deltas, and no zero counts.
 * @returns {{participants: number, tiers: Object<string, Object<string, number>>}}
 */
function rebuildStats(users, now = new Date()) {
  let participants = 0;
  const tiers = {};
  for (const data of users) {
    if (!isCounted(data)) continue;
    participants += 1;
    for (const [id, reached] of Object.entries(tierMap(data.achievements, now))) {
      tiers[id] = tiers[id] || {};
      for (let tier = 1; tier <= reached; tier++) tiers[id][tier] = (tiers[id][tier] || 0) + 1;
    }
  }
  return { participants, tiers };
}

module.exports = {
  ACHIEVEMENT_TIERS,
  YEARLY_SERIES,
  achievementStatsDelta,
  isCounted,
  rebuildStats,
  statsUpdate,
  tierCount,
  tierMap,
};
