// Achievement badge and rank frame artwork: looks per tier, one-offs, secrets, compact frames, node budget.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
// A rank frame (RankFrameArt) is a picture drawn two or three times on a page, not a hundred, and has a
// wider budget than a badge's metalwork; the navbar's compact one stays a few dozen nodes.
const LEVELS = [1, 2, 3, 4, 5, 6, 7];
const NAMES = ['Новичок', 'Зритель', 'Любитель', 'Киноман', 'Синефил', 'Кинокритик', 'Легенда'];
for (const level of LEVELS) {
    assert.ok(elements(renderAvatarFrame(level)) <= 150, `rank ${level} frame has ${elements(renderAvatarFrame(level))} nodes`);
    const compact = elements(renderAvatarFrame(level, { label: false, compact: true }));
    assert.ok(compact <= 56, `compact rank ${level} frame has ${compact} nodes`);
}

// Every drawing has gradient ids of its own, so the header, the picker and the navbar can show the same
// frame on one page; the picture uses no filters, the compact one has none of the profile's moving parts.
const idsOf = svg => [...svg.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
for (const level of LEVELS) {
    const drawn = [renderAvatarFrame(level, { label: NAMES[level - 1] }), renderAvatarFrame(level, { label: false }), renderAvatarFrame(level, { label: false, compact: true })];
    const all = drawn.flatMap(idsOf);
    assert.ok(all.length > 0);
    assert.equal(new Set(all).size, all.length, `rank ${level} frames share no id`);
    for (const svg of drawn) {
        assert.match(svg, new RegExp(`^<svg class="rank-frame[^"]*" data-rank="${level}"`));
        for (const [, id] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(idsOf(svg).includes(id), `url(#${id}) resolves inside its frame`);
        assert.ok(!svg.includes('<filter') && !/NaN|undefined|Infinity|\$\{/.test(svg), `rank ${level} frame renders cleanly`);
        assert.ok(!/(width|height)="-/.test(svg));
    }
    // The ticket carries the rank's name in capitals; without a label it carries no words.
    assert.equal(numeral(drawn[0]), NAMES[level - 1].toUpperCase(), `rank ${level} frame is named on its ticket`);
    assert.equal(numeral(drawn[1]), null, 'label: false leaves the words out');
    assert.match(drawn[0], /class="rf-/, 'the profile picture has parts that move');
    assert.match(drawn[2], /^<svg class="rank-frame rank-frame--compact"/);
    assert.ok(!/class="rf-/.test(drawn[2]), 'the compact picture has none');
    assert.equal(numeral(drawn[2]), null);
    // What runs only with motion is hidden by an attribute, so a page without the stylesheet's motion shows the still picture.
    for (const [tag] of drawn[0].matchAll(/<[a-z]+ class="rf-(?:chase|gleam)"[^>]*>/g)) assert.match(tag, / opacity="0"/, `${tag.slice(0, 30)} is hidden while still`);
}
assert.equal(numeral(renderAvatarFrame(1)), 'ADMIT ONE', 'without a name the ticket keeps its own words');
assert.equal(numeral(renderAvatarFrame(2, { label: 'a <b> & "c"' })), 'A B  C', 'the name cannot carry markup');
// A short name is set at full size; a long one is made smaller and held to the ticket's width.
assert.ok(!/textLength/.test(renderAvatarFrame(1, { label: 'Новичок' })));
assert.match(renderAvatarFrame(6, { label: 'Film critic' }), /<text[^>]* font-size="[45][0-9.]*"[^>]* textLength="\d+"/);

// One frame that grows up: each rank differs from every other, compact too, and what a rank brings
// stays in all the ranks above it.
assert.equal(new Set(LEVELS.map(level => shapeOf(renderAvatarFrame(level, { label: false })).replace(/rf\d+/g, ''))).size, 7, 'every rank has its own picture');
assert.equal(new Set(LEVELS.map(level => renderAvatarFrame(level, { label: false, compact: true }).replace(/rf\d+/g, '').replace(/data-rank="\d"/, ''))).size, 7, 'in the navbar too');
// The part that marks each addition, and the rank that brings it: the hopping kernel, the bulbs that start
// to run (the first rank's are lit and still), the reel, the light behind the ring, the stars and the glint
// on the gold.
const SINCE = { 'rf-pop': 1, 'rf-chase': 2, 'rf-spin': 4, 'rf-beam': 5, 'rf-star': 6, 'rf-gleam': 6 };
for (const level of LEVELS) {
    const svg = renderAvatarFrame(level);
    for (const [part, since] of Object.entries(SINCE)) assert.equal(svg.includes(`class="${part}`), level >= since, `rank ${level} ${level >= since ? 'has' : 'has no'} ${part}`);
    // The film strip (its frames have a gradient of their own) comes with the third rank, gold with the fourth, the ribbon with the last.
    assert.equal(/id="rf\d+f"/.test(svg), level >= 3, `rank ${level} film strip`);
    assert.equal(/id="rf\d+o"/.test(svg), level >= 4, `rank ${level} gold`);
    assert.equal(/id="rf\d+v"/.test(svg), level === 7, `rank ${level} ribbon`);
    // The marquee's light comes on with the bulbs, in the navbar's picture too, which has its own gold from the reel on.
    const small = renderAvatarFrame(level, { label: false, compact: true });
    assert.equal(/id="rf\d+g"/.test(svg), level >= 2, `rank ${level} light`);
    assert.equal(/id="rf\d+g"/.test(small), level >= 2, `compact rank ${level} light`);
    assert.equal(/id="rf\d+o"/.test(small), level >= 4, `compact rank ${level} gold`);
}
// Chrome draws a moving part in a layer of its own and what is painted after it in the next one, and a layer that
// begins between two pixels comes out blurred. So every still stretch that follows a moving part opens with an
// unseen sheet, whose corner (a whole picture away from the picture's own) is where the stretch's layer begins;
// and whatever turns, shifts or grows sits in the group that has Chrome draw it finer. The rays and the glint
// only fade or are a blur already: the rays carry a sheet of their own instead.
const SHEET = '<path d="M-120 -120H135V135H-120Z" fill-opacity="0" pointer-events="none"/>';
const partsOf = svg => {
    const inner = svg.replace(/^<svg[^>]*>|<\/svg>$/g, '');
    const parts = [];
    let depth = 0, start = 0;
    for (const tag of inner.matchAll(/<(\/?)[a-zA-Z]+[^>]*?(\/?)>/g)) {
        if (tag[1]) depth--; else if (!tag[2]) depth++;
        if (depth) continue;
        parts.push(inner.slice(start, tag.index + tag[0].length));
        start = tag.index + tag[0].length;
    }
    return parts;
};
for (const level of LEVELS) {
    const svg = renderAvatarFrame(level);
    const parts = partsOf(svg);
    const kind = part => (part === SHEET ? 'sheet' : part.includes('class="rf-') ? 'moving' : 'still');
    assert.equal(parts.join(''), svg.replace(/^<svg[^>]*>|<\/svg>$/g, ''), `rank ${level} frame splits into its parts`);
    let sheets = 0;
    parts.forEach((part, i) => {
        const before = i ? kind(parts[i - 1]) : 'still', now = kind(part);
        if (now === 'still') assert.notEqual(before, 'moving', `rank ${level}: a still part after a moving one begins with the sheet`);
        if (now === 'sheet') {
            sheets++;
            assert.equal(before, 'moving', `rank ${level}: a sheet follows a moving part`);
            assert.equal(kind(parts[i + 1] ?? ''), 'still', `rank ${level}: a sheet opens a still stretch`);
        }
        if (now !== 'moving') return;
        const fine = /class="rf-(?:chase|spin|star|float|pop|twinkle)/.test(part);
        assert.equal(part.startsWith('<g class="rf-crisp">'), fine, `rank ${level}: ${part.slice(0, 40)} ${fine ? 'is' : 'is not'} drawn finer`);
        if (part.includes('class="rf-beam"')) assert.ok(part.startsWith(`<g class="rf-beam">${SHEET}`), 'the rays begin with a sheet of their own');
    });
    assert.ok(sheets >= 2, `rank ${level} has still stretches over its moving parts`);
    assert.ok(!renderAvatarFrame(level, { label: false, compact: true }).includes('fill-opacity="0"'), 'the navbar\'s picture needs no sheet: its one moving part comes last');
}

// The navbar's picture is drawn for its size, not scaled down: it is a fraction of the large one, and each rank
// adds to it what can be seen at 26 px (bulbs, the film, the reel, gold, rays and laurels, a crown).
const smallSize = LEVELS.map(level => renderAvatarFrame(level, { label: false, compact: true }).length);
for (const level of LEVELS) assert.ok(smallSize[level - 1] < renderAvatarFrame(level, { label: false }).length / 2, `compact rank ${level} is a picture of its own`);
for (const level of [2, 3, 4, 6, 7]) assert.ok(smallSize[level - 1] > smallSize[level - 2], `compact rank ${level} adds to rank ${level - 1}`);
assert.equal(renderAvatarFrame(CAT_FRAME, { compact: true }), renderAvatarFrame(CAT_FRAME), 'the cat frame is one picture and stays whole');

// One part of the navbar's picture moves: a glint on the gold ring of the last two ranks. It is drawn last (a
// part that moves in the middle of a picture has the browser redraw what lies above it), hidden by an attribute
// until the navbar's stylesheet moves it, and cut out by a clip where the reel, the tub and the crown stand.
for (const level of LEVELS) {
    const small = renderAvatarFrame(level, { label: false, compact: true });
    const glints = small.match(/<path class="rank-frame__glint"[^>]*>/g) || [];
    assert.equal(glints.length, level >= 6 ? 1 : 0, `compact rank ${level} ${level >= 6 ? 'has one glint' : 'has no glint'}`);
    assert.equal(small.includes('<clipPath'), level >= 6, `compact rank ${level} clip`);
    assert.ok(!renderAvatarFrame(level, { label: false }).includes('rank-frame__glint'), 'the profile picture has a glint of its own');
    if (level < 6) continue;
    assert.match(glints[0], / opacity="0"/, 'the glint is hidden while still');
    assert.match(small, /<g clip-path="url\(#(rf\d+c)\)"><path class="rank-frame__glint"[^>]*\/><\/g><\/svg>$/, 'the glint is drawn last, inside its clip');
    assert.match(small, /<defs>.*<clipPath id="rf\d+c"><path clip-rule="evenodd" d="[^"]+"\/><\/clipPath>.*<\/defs>/, 'the clip is a definition, not a part of the picture');
}
// The navbar is on every page, so its glint has to rest for free. Chrome animates `transform` and `opacity` of a
// part of an SVG off the page's own thread; the `rotate` property it recalculates there on every frame.
const navigationCss = readFileSync(new URL('../src/shared/styles/navigation.css', import.meta.url), 'utf8');
const glintFrames = /@keyframes nav-rank-glint \{([^@]*?)\n\}/.exec(navigationCss)?.[1] ?? '';
assert.match(glintFrames, /transform: rotate\(/, 'the glint turns with transform');
for (const [, property] of glintFrames.matchAll(/([a-z-]+):/g)) assert.ok(['transform', 'opacity'].includes(property), `the glint animates ${property}, which the compositor cannot run alone`);
assert.match(navigationCss, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.nav-rank-frame \.rank-frame__glint \{[^}]*animation: nav-rank-glint /, 'the glint moves only where motion is welcome');
// The same holds for the profile's frame: its parts move with `transform` and `opacity` alone, so the page is not
// asked for anything while a frame is on screen.
const achievementsCss = readFileSync(new URL('../src/shared/styles/achievements.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const frameMotion = [...achievementsCss.matchAll(/@keyframes (rf-[a-z]+) \{([^@]*?)\n\}/g)];
assert.deepEqual(frameMotion.map(([, name]) => name).sort(), ['rf-beam', 'rf-chase', 'rf-crisp', 'rf-float', 'rf-gleam', 'rf-pop', 'rf-spin', 'rf-star', 'rf-twinkle']);
for (const [, name, frames] of frameMotion) {
    for (const [, property] of frames.matchAll(/([a-z-]+):/g)) assert.ok(['transform', 'opacity', 'animation-timing-function'].includes(property), `${name} animates ${property}, which the compositor cannot run alone`);
}
// The group around the moving parts names twice their size, which is the size Chrome draws them at, and a step at
// the end of an iteration that never comes keeps them from growing.
assert.match(achievementsCss, /\.rf-crisp \{\s*animation: rf-crisp \d+s step-end infinite;\s*\}/);
assert.match(frameMotion.find(([, name]) => name === 'rf-crisp')[2], /from \{ transform: scale\(1\); \}\s*to \{ transform: scale\(2\); \}/);
// All of it is inside the one block that asks whether motion is welcome.
const motionStart = achievementsCss.lastIndexOf('@media (prefers-reduced-motion: no-preference) {', achievementsCss.indexOf('.rf-crisp {'));
const motionBlock = achievementsCss.slice(motionStart, achievementsCss.indexOf('\n}\n', motionStart));
assert.equal(motionBlock.match(/animation: rf-[a-z]+ /g).length, 9, 'each of the frame\'s nine animations is started there');
assert.equal(achievementsCss.match(/animation: rf-[a-z]+ /g).length, 9, 'and nowhere else');
// The header's frame is a multiple of 4 px, a whole number of screen pixels at 125, 150 and 175 % too, so the
// sheets' corner is a whole pixel; taken down, so that the ring never leaves a gap round the photo; and centred by
// its offsets, which the browser puts on whole pixels, not by a transform, which it leaves between them.
const profileCss = readFileSync(new URL('../src/shared/styles/profile.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const headerFrame = /\n\.profile-rank-frame \{([^}]*)\}/.exec(profileCss)?.[1] ?? '';
assert.match(headerFrame, /--rank-frame-size: round\(down, var\(--profile-avatar-size\) \* 120 \/ 78, 4px\);/);
assert.match(headerFrame, /top: calc\(50% - var\(--rank-frame-size\) \/ 2\);\s*left: calc\(50% - var\(--rank-frame-size\) \/ 2\);/);
assert.match(headerFrame, /width: var\(--rank-frame-size\);\s*height: var\(--rank-frame-size\);/);
assert.ok(!headerFrame.includes('transform'), 'the header\'s frame is not placed by a transform');
// Chrome runs a part's transform animation off the page's thread only where the zoom is exactly 1, and a display at
// 125 % zooms the whole page by 1.25. The pictures take the display's scale back out of themselves; tokens.css
// names the usual scales (CSS cannot read the number), and any other counts as 1, which changes nothing.
const tokensCss = readFileSync(new URL('../src/shared/styles/tokens.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
assert.match(tokensCss, /\n:root \{ --display-scale: 1; \}\n/);
const displayScales = [...tokensCss.matchAll(/@media \(resolution: ([\d.]+)dppx\) \{ :root \{ --display-scale: ([\d.]+); \} \}/g)];
for (const dppx of ['1.25', '1.5', '1.75', '2']) assert.ok(displayScales.some(([, named]) => named === dppx), `${dppx}dppx is named`);
for (const [, dppx, scale] of displayScales) assert.equal(scale, dppx, `${dppx}dppx is a scale of ${dppx}`);
assert.match(achievementsCss, /\n\.rank-frame \{\s*zoom: calc\(1 \/ var\(--display-scale, 1\)\);\s*\}/);
assert.match(navigationCss, /\.nav-rank-frame svg \{[^}]*zoom: calc\(1 \/ var\(--display-scale, 1\)\);/);

console.log('Achievement badge tests passed');
