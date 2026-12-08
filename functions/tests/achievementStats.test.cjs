const assert = require("node:assert/strict");
const { achievementStatsDelta, rebuildStats, statsUpdate, tierCount, tierMap } = require("../achievementStats");

const NOW = new Date("2026-12-09T12:00:00Z");

// Catalog ids only, each tier clamped to that achievement's own tier count.
assert.deepEqual(tierMap({
  rater: { tier: 3 },
  "bad/id": { tier: 2 },
  voice: { tier: 99 },
  showcase: { tier: 7 },
  first_step: { tier: 4 },
  zero: { tier: 2 },
  made_up_badge: { tier: 1 },
  genres: { tier: 0 },
}, NOW), { rater: 3, voice: 6, showcase: 3, first_step: 1 });
assert.deepEqual(tierMap(null, NOW), {});
assert.deepEqual(tierMap([{ tier: 1 }], NOW), {});

// Yearly series: from the series' first year to next year, no other years or series.
assert.equal(tierCount("halloween_2026", NOW), 1);
assert.equal(tierCount("new_year_2027", NOW), 1);
assert.equal(tierCount("year_review_2025", NOW), 0, "before the series' first year");
assert.equal(tierCount("halloween_2028", NOW), 0, "more than a year ahead");
assert.equal(tierCount("halloween_2099", NOW), 0);
assert.equal(tierCount("halloween", NOW), 0, "the old single id is no longer in the catalog");
assert.equal(tierCount("easter_2026", NOW), 0);
assert.equal(tierCount("halloween_2026x", NOW), 0);
assert.deepEqual(tierMap({ halloween_2026: { tier: 5 }, halloween_2099: { tier: 1 } }, NOW), { halloween_2026: 1 });

// First computation: the user becomes a participant and every reached tier counts.
let delta = achievementStatsDelta({ username: "a" }, { username: "a", achievements: { rater: { tier: 2 }, first_step: { tier: 1 } } }, NOW);
assert.equal(delta.participants, 1);
assert.deepEqual(delta.tiers, { rater: { 1: 1, 2: 1 }, first_step: { 1: 1 } });

// A user with an empty map is still a participant.
assert.equal(achievementStatsDelta(null, { achievements: {} }, NOW).participants, 1);

// A new tier adds only that tier; unrelated profile edits do nothing.
delta = achievementStatsDelta({ achievements: { rater: { tier: 2 } } }, { achievements: { rater: { tier: 4 } } }, NOW);
assert.equal(delta.participants, 0);
assert.deepEqual(delta.tiers, { rater: { 3: 1, 4: 1 } });
assert.equal(achievementStatsDelta({ bio: "x", achievements: { rater: { tier: 2 } } }, { bio: "y", achievements: { rater: { tier: 2, at: {} } } }, NOW).empty, true);
assert.equal(achievementStatsDelta({ bio: "x" }, { bio: "y" }, NOW).empty, true);

// Forged entries change nothing: unknown ids and tiers past the last one.
assert.equal(achievementStatsDelta(
  { achievements: { showcase: { tier: 3 } } },
  { achievements: { showcase: { tier: 7 }, fake_1: { tier: 7 }, fake_2: { tier: 7 } } },
  NOW
).empty, true);

// Lowered tiers and deleted users are subtracted.
delta = achievementStatsDelta({ achievements: { rater: { tier: 3 } } }, { achievements: { rater: { tier: 1 } } }, NOW);
assert.deepEqual(delta.tiers, { rater: { 2: -1, 3: -1 } });
delta = achievementStatsDelta({ achievements: { voice: { tier: 1 } } }, null, NOW);
assert.equal(delta.participants, -1);
assert.deepEqual(delta.tiers, { voice: { 1: -1 } });

// Only approved users count; a document without approvalStatus is a legacy approved one.
const tiers = { rater: { tier: 2 } };
assert.equal(achievementStatsDelta(null, { approvalStatus: "pending", achievements: tiers }, NOW).empty, true);
assert.equal(achievementStatsDelta(
  { approvalStatus: "pending", achievements: tiers },
  { approvalStatus: "pending", achievements: { rater: { tier: 5 } } },
  NOW
).empty, true);
assert.equal(achievementStatsDelta(null, { approvalStatus: null, achievements: tiers }, NOW).empty, true);
assert.equal(achievementStatsDelta(null, { approvalStatus: "approved", achievements: tiers }, NOW).participants, 1);
// Approval is the write that adds the user, blocking the one that removes them.
delta = achievementStatsDelta({ approvalStatus: "pending", achievements: tiers }, { approvalStatus: "approved", achievements: tiers }, NOW);
assert.equal(delta.participants, 1);
assert.deepEqual(delta.tiers, { rater: { 1: 1, 2: 1 } });
delta = achievementStatsDelta({ approvalStatus: "approved", achievements: tiers }, { approvalStatus: "rejected", achievements: tiers }, NOW);
assert.equal(delta.participants, -1);
assert.deepEqual(delta.tiers, { rater: { 1: -1, 2: -1 } });

// The update payload uses increments only for what changed.
const FieldValue = { increment: (n) => ({ inc: n }), serverTimestamp: () => "ts" };
const payload = statsUpdate(achievementStatsDelta(null, { achievements: { rater: { tier: 1 } } }, NOW), FieldValue);
assert.deepEqual(payload, { updatedAt: "ts", participants: { inc: 1 }, tiers: { rater: { 1: { inc: 1 } } } });
assert.equal("participants" in statsUpdate(achievementStatsDelta({ achievements: {} }, { achievements: { rater: { tier: 1 } } }, NOW), FieldValue), false);

// A rebuild counts with the same rules and keeps no zero keys.
const rebuilt = rebuildStats([
  { approvalStatus: "approved", achievements: { rater: { tier: 2 }, voice: { tier: 9 }, fake: { tier: 3 } } },
  { achievements: { rater: { tier: 1 }, halloween_2026: { tier: 1 } } },
  { approvalStatus: "approved", achievements: {} },
  { approvalStatus: "pending", achievements: { rater: { tier: 7 } } },
  { approvalStatus: "rejected", achievements: { genres: { tier: 4 } } },
  { approvalStatus: "approved" },
  { approvalStatus: "approved", achievements: { genres: { tier: 0 } } },
], NOW);
assert.deepEqual(rebuilt, {
  participants: 4,
  tiers: {
    rater: { 1: 2, 2: 1 },
    voice: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 },
    halloween_2026: { 1: 1 },
  },
});
assert.deepEqual(rebuildStats([], NOW), { participants: 0, tiers: {} });

// The rebuild and the deltas agree: replaying every user's first write gives the same counts.
const users = [
  { approvalStatus: "approved", achievements: { rater: { tier: 3 }, streak: { tier: 2 } } },
  { achievements: { rater: { tier: 1 } } },
  { approvalStatus: "pending", achievements: { rater: { tier: 5 } } },
];
const replayed = { participants: 0, tiers: {} };
for (const user of users) {
  const step = achievementStatsDelta(null, user, NOW);
  replayed.participants += step.participants;
  for (const [id, byTier] of Object.entries(step.tiers)) {
    for (const [tier, change] of Object.entries(byTier)) {
      replayed.tiers[id] = replayed.tiers[id] || {};
      replayed.tiers[id][tier] = (replayed.tiers[id][tier] || 0) + change;
    }
  }
}
assert.deepEqual(rebuildStats(users, NOW), replayed);

console.log("Achievement stats tests passed");
