// Achievement badge and rank frame artwork: looks per tier, one-offs, secrets, compact frames, node budget.
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, ACHIEVEMENTS_BY_ID } from '../src/shared/achievements/AchievementCatalog.js';
import { badgeLevel, renderAvatarFrame, renderBadge } from '../src/shared/achievements/AchievementBadge.js';
import { CAT_FRAME } from '../src/shared/achievements/catTrail.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const tiered = ACHIEVEMENTS.filter(def => !def.oneOff);
const elements = svg => (svg.match(/<[a-zA-Z][^>]*>/g) || []).length;
// The frame alone: an icon without a scene or glyph, so only the metalwork is left.
const frameOf = level => renderBadge({ icon: 'none' }, level);
// Geometry without colour: what is left of a badge on a grayscale screen.
const shapeOf = svg => svg.replace(/#[0-9A-Fa-f]{3,8}\b/g, '#').replace(/<text[^>]*>[^<]*<\/text>/g, '');
const numeral = svg => /<text[^>]*>([^<]*)<\/text>/.exec(svg)?.[1] ?? null;

// The look follows the share of tiers reached: the first tier is always the plain medal,
// the last always the full parade, and every step of one achievement looks different.
assert.ok(tiered.length > 0);
for (const def of tiered) {
    const looks = def.tiers.map((_, i) => badgeLevel(def, i + 1));
    if (looks.length > 1) assert.equal(looks[0], 1, `${def.id} starts at the first look`);
    assert.equal(looks.at(-1), 7, `${def.id} ends at the last look`);
    looks.forEach((look, i) => i && assert.ok(look > looks[i - 1], `${def.id} tier ${i + 1} looks different from tier ${i}`));
}
assert.deepEqual([1, 2, 3, 4].map(tier => badgeLevel({ tiers: [1, 2, 3, 4] }, tier)), [1, 3, 5, 7]);
assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(tier => badgeLevel({ icon: 'tv' }, tier)), [1, 2, 3, 4, 5, 6, 7], 'without tiers the tier is the look');
assert.equal(badgeLevel({ tiers: [1, 2, 3] }, 9), 7, 'a tier past the last wears the last look');
assert.equal(badgeLevel({ tiers: [10] }, 1), 7);

// The seven looks differ in shape, not only in colour: I and II no longer share a round medal.
const shapes = [1, 2, 3, 4, 5, 6, 7].map(level => shapeOf(frameOf(level)));
assert.equal(new Set(shapes).size, 7, 'every look has its own shape');

// The ribbon shows the real tier, large enough to read; the first tier has no ribbon.
for (const def of tiered) {
    def.tiers.forEach((_, i) => {
        const svg = renderBadge(def, i + 1);
        if (i === 0) assert.equal(numeral(svg), null, `${def.id} tier I has no ribbon number`);
        else {
            assert.equal(numeral(svg), ROMAN[i], `${def.id} tier ${i + 1} shows its own number`);
            assert.match(svg, /<text[^>]*font-size="15"/, 'the numeral is 15 of 120 units, 12 px on a 96 px badge');
        }
        assert.equal(numeral(renderBadge(def, i + 1, { label: false })), null, 'label: false leaves the ribbon blank');
    });
}
// The last tier wears the same parade whatever the tier count; only the number and the scene differ.
const lastLooks = tiered.map(def => shapeOf(renderBadge({ ...def, icon: 'none' }, def.tiers.length)));
assert.equal(new Set(lastLooks).size, 1);

// A one-off wears a rosette with no number or star where tiers have theirs.
for (const def of ACHIEVEMENTS.filter(item => item.oneOff)) {
    const svg = renderBadge(def, 1);
    assert.equal(numeral(svg), null, `${def.id} has no ribbon text`);
    assert.ok(!svg.includes('★'));
    assert.match(svg, /<clipPath id="ach\d+-clip">/, `${def.id} keeps its scene`);
}
const rosette = shapeOf(renderBadge({ icon: 'none', oneOff: true }, 1));
assert.ok(!shapes.includes(rosette), 'the rosette is none of the tier looks');

// A secret achievement not yet earned: the same «?» medal for all of them, with no trace of the real one.
const hidden = ACHIEVEMENTS.filter(def => def.hidden);
assert.ok(hidden.length > 1);
const secrets = hidden.map(def => renderBadge(def, 1, { secret: true, title: 'Секретное достижение' }));
assert.equal(new Set(secrets).size, 1, 'every secret looks the same');
assert.match(secrets[0], /aria-label="Секретное достижение"/);
assert.ok(!secrets[0].includes('clipPath') && !secrets[0].includes('url(#'), 'no scene behind the secret');
assert.match(renderBadge(ACHIEVEMENTS_BY_ID.night_owl, 1, { secret: true }), /aria-hidden="true"/, 'without a title the secret is decorative');
assert.match(renderBadge(ACHIEVEMENTS_BY_ID.night_owl, 1, { title: 'A <b>' }), /role="img" aria-label="A b"/);

// One page of every tier of every badge: ids unique, every reference resolves, no filters.
const page = ACHIEVEMENTS.flatMap(def => def.tiers.map((_, i) => renderBadge(def, i + 1))).join('')
    + hidden.map(def => renderBadge(def, 1, { secret: true })).join('');
const ids = [...page.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique on the page');
for (const [, id] of page.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(id), `url(#${id}) resolves`);
assert.ok(!page.includes('<filter'), 'badges use no SVG filters');
assert.ok(!/(width|height)="-/.test(page), 'no negative sizes');
assert.ok(!/NaN|undefined|\$\{/.test(page), 'every badge renders cleanly');

// Shapes of one fill share a path: the metalwork of a look stays a few dozen nodes.
for (let level = 1; level <= 7; level++) assert.ok(elements(frameOf(level)) <= 32, `look ${level} frame has ${elements(frameOf(level))} nodes`);
assert.ok(elements(renderBadge({ icon: 'none', oneOff: true }, 1)) <= 16);
for (let level = 1; level <= 7; level++) assert.ok(elements(renderAvatarFrame(level)) <= 36, `rank ${level} frame has ${elements(renderAvatarFrame(level))} nodes`);

// Rank frames: compact leaves out the rays and wings that reach past the ring, and keeps the rest.
const RAYS = /fill-opacity="0\.55"/, WINGS = /stroke-opacity="\.5"/;
assert.match(renderAvatarFrame(7), RAYS);
assert.match(renderAvatarFrame(6), WINGS);
for (let level = 1; level <= 7; level++) {
    const compact = renderAvatarFrame(level, { label: false, compact: true });
    assert.match(compact, /^<svg class="rank-frame rank-frame--compact"/);
    assert.ok(!RAYS.test(compact) && !WINGS.test(compact), `compact rank ${level} has no rays or wings`);
    assert.equal(numeral(compact), null);
}
assert.notEqual(renderAvatarFrame(6, { compact: true }), renderAvatarFrame(7, { compact: true }));
assert.equal(numeral(renderAvatarFrame(7)), '★ VII ★', 'the profile frame keeps its ribbon');
assert.equal(renderAvatarFrame(CAT_FRAME, { compact: true }), renderAvatarFrame(CAT_FRAME), 'the cat frame is one picture and stays whole');

console.log('Achievement badge tests passed');
