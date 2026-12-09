/**
 * Illustrated rank frames: one cinema frame around the avatar that grows up with
 * the rank, each rank being the one before it plus something of its own. The
 * marquee ring, the tub of popcorn at the upper right and the ticket with the
 * rank's name below are there from the first rank to the last; the red lacquer
 * turns to gold on the way, from the ring's outer edge inwards.
 *   I    Newcomer    the plain one: a red ring with lit bulbs, a small tub, one ticket
 *   II   Viewer      the bulbs run and throw their light; a soda cup, a second ticket, gold piping
 *   III  Enthusiast  a strip of film down the left side
 *   IV   Movie buff  the reel that strip winds onto; the band's outer half, studs and the tub's rim in gold
 *   V    Cinephile   a gold band, projector light behind the ring, gold foil on the ticket
 *   VI   Film critic gold all through, engraved, with a glint; laurels and five stars
 *   VII  Legend      a crown on the ring, rubies, a sunburst, a golden tub, a golden ticket on a ribbon
 * A step up has to show wherever the frame is worn, and first of all in the
 * navbar, 26 px across the photo: that picture is drawn on its own (`small`),
 * from what each rank is known by. A rank that changes is checked there first.
 * Drawn in the 120 units of a rank frame, the photo being the circle of radius
 * 39 around (60,60). Like the badges, the pictures are content art: their
 * colours are fixed and do not follow the interface theme, and a dark outline of
 * their own keeps them readable on the cover and on both themes. Their idle
 * motion lives in achievements.css (`.rf-*` classes) and stops under reduced
 * motion; the navbar's compact picture carries none of those classes. All that
 * moves there is a glint on the gold ring of the last two ranks, which
 * navigation.css drives.
 */

const CX = 60;
const CY = 60;
const RAD = Math.PI / 180;
// Gradient ids must be unique per frame on the page: the same frame is drawn in the header, in the picker and in the navbar.
let seq = 0;

const n = value => String(Math.round(value * 100) / 100);
const polar = (r, deg) => [CX + r * Math.cos(deg * RAD), CY + r * Math.sin(deg * RAD)];
/** An arc of the circle around the photo, clockwise from one angle to another (0° is east, 270° north). */
const arc = (r, from, to) => {
    const a = polar(r, from), b = polar(r, to);
    return `M${n(a[0])} ${n(a[1])}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${n(b[0])} ${n(b[1])}`;
};
const circle = (r, attrs) => `<circle cx="60" cy="60" r="${r}" fill="none" ${attrs}/>`;
/** Round dots evenly along a circle of that radius: one dashed stroke instead of a node per dot. */
const dotted = (count, r, every = 1) => `stroke-linecap="round" stroke-dasharray=".01 ${n(2 * Math.PI * r / count * every - 0.01)}"`;
/** Discs as one path; `grow` widens each, for the outline drawn under a cluster of them. */
const discs = (list, grow = 0) => list.map(([x, y, r]) => {
    const k = r + grow;
    return `M${n(x - k)} ${n(y)}a${n(k)} ${n(k)} 0 1 0 ${n(2 * k)} 0a${n(k)} ${n(k)} 0 1 0 ${n(-2 * k)} 0Z`;
}).join('');
/** A short butter-coloured crease on the lower right of each disc, which turns a cluster of them into popcorn. */
const creases = list => list.map(([x, y, r], i) => {
    const turn = (18 + (i * 47) % 50) * RAD, k = r * 0.56;
    const a = [x + k * Math.cos(turn), y + k * Math.sin(turn)], b = [x + k * Math.cos(turn + 1.7), y + k * Math.sin(turn + 1.7)];
    return `M${n(a[0])} ${n(a[1])}A${n(k)} ${n(k)} 0 0 1 ${n(b[0])} ${n(b[1])}`;
}).join('');
const sparkle = (x, y, s) => {
    const k = s * 0.22;
    return `M${n(x)} ${n(y - s)}Q${n(x + k)} ${n(y - k)} ${n(x + s)} ${n(y)}Q${n(x + k)} ${n(y + k)} ${n(x)} ${n(y + s)}Q${n(x - k)} ${n(y + k)} ${n(x - s)} ${n(y)}Q${n(x - k)} ${n(y - k)} ${n(x)} ${n(y - s)}Z`;
};
const star = (x, y, R, r) => 'M' + Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + i * Math.PI / 5, k = i % 2 ? r : R;
    return `${n(x + k * Math.cos(a))} ${n(y + k * Math.sin(a))}`;
}).join('L') + 'Z';
/** A closed outline through points that are moved the way `translate(x y) rotate(lean) scale(k)` moves a part. */
const outline = (points, x, y, k = 1, lean = 0) => {
    const cos = Math.cos(lean * RAD) * k, sin = Math.sin(lean * RAD) * k;
    return 'M' + points.map(([px, py]) => `${n(x + px * cos - py * sin)} ${n(y + px * sin + py * cos)}`).join('L') + 'Z';
};
/** A pointed leaf from its base along a direction. */
const leaf = (x, y, deg, length, width) => {
    const dx = Math.cos(deg * RAD), dy = Math.sin(deg * RAD);
    const mx = x + dx * length * 0.5, my = y + dy * length * 0.5;
    return `M${n(x)} ${n(y)}Q${n(mx - dy * width)} ${n(my + dx * width)} ${n(x + dx * length)} ${n(y + dy * length)}Q${n(mx + dy * width)} ${n(my - dx * width)} ${n(x)} ${n(y)}Z`;
};

const INK = '#4A0E24';
const CREAM = '#FFF4DC';
const BUTTER = '#F0A93B';
const GOLD = '#FFD25A';
const WINE = '#86123F';
const BRONZE = '#5E300A';
const FILM = '#48192F';
// 42 bulbs in the ring's channel; every third one is dark while they run (achievements.css).
const BULB_RADIUS = 41.4;
const BULBS = 42;

const PILE = [[-8.6, -4.4, 4.6], [-2.6, -7.2, 5.4], [4.4, -7, 5.1], [9.6, -3.8, 4.2], [-6, -11.8, 4], [1.2, -13.4, 4.5], [7.4, -11.2, 3.8], [-1.6, -18, 3.3], [4.4, -16.6, 2.7]];
const KERNEL = [[0, 0, 2.9], [2.9, -1.3, 2.4], [-2.4, -1.9, 2.3], [0.5, -3.5, 2.2]];
// Where the tub stands, how it leans and how big it is, by rank: it grows from its foot, which stays near the photo's edge.
const TUB = [null, [98.7, 21.6, 24, 1], [99.5, 23.8, 26, 1.09], [99.5, 23.8, 26, 1.09], [100, 25, 27, 1.14], [100, 25, 27, 1.14], [100, 25, 27, 1.14], [100, 25, 27, 1.14]];
// The loose kernels [x, y, turn in degrees, scale] and the sparkles [x, y, size] give way to what a rank brings:
// the film strip takes the left side, the stars the top. On the right nothing sits below the photo's middle
// further out than x = 112: the name starts there.
// The first rank is the plain one: a single kernel, two sparkles. The last has no loose kernels left, its top
// belongs to the crown.
const KERNELS = [null,
    [[19.6, 28.6, -20, 1.3]],
    [[19.6, 28.6, -20, 1.3], [41.4, 9.6, 30, 1.05], [13.4, 84.4, 150, 1]],
    [[41.4, 9.6, 30, 1.05], [8.6, 22.4, -30, 1.1], [9.4, 106.4, 140, 1]],
    [[41.4, 9.6, 30, 1.05], [8.6, 22.4, -30, 1.1], [5.6, 107.6, 140, 0.9]],
    [[41.4, 9.6, 30, 1.05], [8.6, 22.4, -30, 1.1], [5.6, 107.6, 140, 0.9]],
    [[8.6, 22.4, -30, 1.1]],
    []];
const SPARKLES = [null,
    [[30.6, 16.4, 5], [98.6, 93.4, 4.2]],
    [[30.6, 16.4, 5], [62.4, 5.4, 3.2], [10.6, 58.6, 3], [98.6, 93.4, 4.2]],
    [[25.6, 9.4, 4.4], [62.4, 5.4, 3.2], [98.6, 93.4, 4.2]],
    [[25.6, 9.4, 4.4], [62.4, 5.4, 3.2], [98.6, 93.4, 4.2]],
    [[25.6, 9.4, 4.4], [62.4, 5.4, 3.2], [98.6, 93.4, 4.2]],
    [[16.4, 8.4, 4.2], [116.4, 57.6, 2.6]],
    [[16.4, 8.4, 4.2], [116.4, 57.6, 2.6]]];

/**
 * Chrome draws a part that moves in a layer of its own, and whatever is painted after it in the next layer. A layer
 * begins on a whole unit of the picture, and a unit is seldom a whole number of pixels (5/3 px in the profile), so
 * the layer lands between two pixels and is drawn smeared. An unseen sheet opens every still stretch that follows a
 * moving part and covers all of it: the stretch's layer then begins at the sheet's corner. That corner is one whole
 * picture away from the picture's own, which the browser puts on a whole pixel, so it is on a whole pixel too
 * whenever the picture is a whole number of screen pixels across (profile.css sees to that for the header). (The
 * picture's own corner would not do: Chrome takes a leaning part, the tub, by the box around it, which reaches a
 * few units above the picture's square.)
 */
const SHEET = '<path d="M-120 -120H135V135H-120Z" fill-opacity="0" pointer-events="none"/>';
/**
 * Marks a part of the picture as one that moves, for `stack`. A part that turns, shifts or grows goes into the
 * `rf-crisp` group, which has Chrome draw it finely enough to stay sharp while it moves (achievements.css); one
 * that only fades needs none.
 */
const moving = (markup, crisp = true) => (markup ? { markup: crisp ? `<g class="rf-crisp">${markup}</g>` : markup } : '');
/** Puts the parts one over another, back to front, each still stretch after a moving part beginning with the sheet. */
function stack(parts) {
    let s = '', moved = false;
    for (const part of parts) {
        if (!part) continue;
        const still = typeof part === 'string';
        s += (moved && still ? SHEET : '') + (still ? part : part.markup);
        moved = !still;
    }
    return s;
}

function popcorn(list, uid, outline = 1) {
    return `<path d="${discs(list, outline)}" fill="${INK}"/>`
        + `<path d="${discs(list)}" fill="url(#${uid}p)"/>`
        + `<path d="${creases(list)}" fill="none" stroke="${BUTTER}" stroke-width=".9" stroke-linecap="round"/>`;
}

function defs(rank, uid, compact) {
    const warm = rank >= 5;
    const glow = warm ? '#FFB52E' : '#FF4D66';
    let s = '<defs>'
        + `<linearGradient id="${uid}r" x1=".12" y1="0" x2=".88" y2="1"><stop offset="0" stop-color="#FFB271"/><stop offset=".5" stop-color="#FF4D66"/><stop offset="1" stop-color="#C2185B"/></linearGradient>`
        + `<linearGradient id="${uid}p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFCEC"/><stop offset="1" stop-color="#FFDD86"/></linearGradient>`
        + `<linearGradient id="${uid}b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FF6B6E"/><stop offset="1" stop-color="#D4184C"/></linearGradient>`;
    if (rank >= 3 && !compact) s += `<linearGradient id="${uid}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE7B4"/><stop offset="1" stop-color="#F2B06A"/></linearGradient>`;
    if (rank >= 4) s += `<linearGradient id="${uid}o" x1=".1" y1="0" x2=".9" y2="1"><stop offset="0" stop-color="#FFF6C2"/><stop offset=".42" stop-color="#FFD04A"/><stop offset=".8" stop-color="#F0A020"/><stop offset="1" stop-color="#C9770E"/></linearGradient>`;
    // The marquee's own light on whatever is behind it, from the rank that switches the bulbs on. The navbar's is
    // tighter and stronger: there it has two pixels to show in.
    if (rank >= 2) {
        s += compact
            ? `<radialGradient id="${uid}g" cx="60" cy="60" r="${rank === 7 ? 64 : 62}" gradientUnits="userSpaceOnUse"><stop offset=".72" stop-color="${glow}" stop-opacity="0"/><stop offset=".83" stop-color="${glow}" stop-opacity="${rank === 7 ? '.95' : warm ? '.8' : '.5'}"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>`
            : `<radialGradient id="${uid}g" cx="60" cy="60" r="58" gradientUnits="userSpaceOnUse"><stop offset=".66" stop-color="${glow}" stop-opacity="0"/><stop offset=".78" stop-color="${glow}" stop-opacity="${warm ? '.6' : '.45'}"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>`;
    }
    if (compact && rank >= 6) s += `<clipPath id="${uid}c"><path clip-rule="evenodd" d="${glintWindow(rank)}"/></clipPath>`;
    if (!compact) {
        if (warm) s += `<radialGradient id="${uid}y" cx="60" cy="60" r="${rank === 7 ? 66 : 60}" gradientUnits="userSpaceOnUse"><stop offset=".8" stop-color="#FFD86B" stop-opacity=".95"/><stop offset="1" stop-color="#FFB52E" stop-opacity=".25"/></radialGradient>`;
        if (rank === 7) s += `<linearGradient id="${uid}v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F23A63"/><stop offset="1" stop-color="#A81444"/></linearGradient>`;
    }
    return s + '</defs>' + (rank >= 2 ? `<circle cx="60" cy="60" r="${!compact ? 58 : rank === 7 ? 64 : 62}" fill="url(#${uid}g)"/>` : '');
}

/**
 * The marquee ring. Outside in: the dark outline, the glossy band, the channel the bulbs sit in, a lip at the photo.
 * The gold comes from the outside in: piping at II and III, the band's outer half at IV (studs on what is left of
 * the lacquer), the whole band at V, the channel too at VI, where the gold is engraved; VII sets rubies in it.
 * The bulbs are lit from the first rank and run from the second.
 * @returns {Array} the ring's parts for `stack`, back to front
 */
function ring(rank, uid) {
    const gilded = rank >= 5, gold = rank >= 6;
    let s = circle(43.4, `stroke="${INK}" stroke-width="10.4"`)
        + circle(41.5, `stroke="${gold ? BRONZE : WINE}" stroke-width="4.6"`)
        + circle(45.75, `stroke="url(#${uid}${gilded ? 'o' : 'r'})" stroke-width="4.5"`);
    if (rank === 2 || rank === 3) {
        const width = rank === 2 ? 1.2 : 1.7;
        s += circle(48 - width / 2, `stroke="${GOLD}" stroke-width="${width}"`);
    }
    if (rank === 4) s += circle(46.85, `stroke="url(#${uid}o)" stroke-width="2.3"`) + circle(45.7, `stroke="${INK}" stroke-width=".45" opacity=".5"`);
    s += circle(43.5, `stroke="${INK}" stroke-width=".6" opacity=".55"`);
    // Engraved notches on the gold, 28 around.
    if (gold) s += circle(45.75, `stroke="#A4610B" stroke-width="2.7" stroke-dasharray=".45 ${n(2 * Math.PI * 45.75 / 28 - 0.45)}" opacity=".55"`);
    if (rank === 4) s += circle(44.6, `stroke="${INK}" stroke-width="2.3" opacity=".4" ${dotted(14, 44.6)}`) + circle(44.6, `stroke="${GOLD}" stroke-width="1.55" ${dotted(14, 44.6)}`);
    if (rank === 7) s += circle(45.75, `stroke="#7A0A2E" stroke-width="3.7" ${dotted(12, 45.75)}`) + circle(45.75, `stroke="#FF3358" stroke-width="2.6" ${dotted(12, 45.75)}`);
    // Every bulb is lit; the dark ones are a second layer over each third bulb, shown and turned step by step only while the bulbs run.
    s += `<g fill="none" ${dotted(BULBS, BULB_RADIUS)}>${circle(BULB_RADIUS, `stroke="#FFB83D" stroke-width="${gilded ? 4.3 : 3.7}" opacity="${gilded ? '.6' : '.42'}"`)}`
        + `${circle(BULB_RADIUS, `stroke="#FFF7D6" stroke-width="${rank === 7 ? 2.35 : 2.1}"`)}</g>`;
    const chase = rank >= 2 && `<g class="rf-chase" opacity="0" fill="none" ${dotted(BULBS, BULB_RADIUS, 3)}>${circle(BULB_RADIUS, `stroke="${gold ? BRONZE : WINE}" stroke-width="4"`)}`
        + `${circle(BULB_RADIUS, `stroke="${gold ? '#A87A3C' : '#B9606A'}" stroke-width="1.9"`)}</g>`;
    const lip = (rank >= 3 ? circle(39.6, `stroke="${GOLD}" stroke-width=".9"`) : circle(39.5, 'stroke="#FFC9B0" stroke-width=".7" opacity=".75"'))
        + `<path d="${arc(46.4, 198, 250)}${arc(46.4, 256.5, 259.5)}" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round" opacity="${gilded ? '.9' : '.75'}"/>`
        + `<path d="${arc(46.6, 20, 64)}" fill="none" stroke="${gilded ? '#FFF3B8' : '#FFD3B4'}" stroke-width=".9" stroke-linecap="round" opacity=".5"/>`;
    // On the engraved gold a glint travels round the band.
    const gleam = gold && `<path class="rf-gleam" opacity="0" d="${arc(45.75, -9, 9)}" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>`;
    // The glint is a blur of light already: it gains nothing from being drawn finer. It comes straight after the
    // bulbs, so that the two moving parts have one still stretch after them, not one each.
    return [s, moving(chase), moving(gleam, false), lip];
}

// The film strip's centre line as [angle, radius] knots around the photo, from where it comes out behind the ring's
// top down the left side; between the knots the radius eases, which makes the strip wave. Half of its width is 5.2.
const STRIP = [[258, 45], [236, 53], [206, 55.8], [178, 49], [150, 54.3], [126, 51.5]];
const STRIP_HALF = 5.2;
let stripLine = null;

/** The centre line sampled every degree: points, unit normals and the length run so far. */
function filmLine() {
    if (stripLine) return stripLine;
    const points = [];
    for (let deg = STRIP[0][0]; deg >= STRIP[STRIP.length - 1][0]; deg--) {
        const k = Math.min(STRIP.length - 2, STRIP.findIndex((knot, i) => i < STRIP.length - 1 && deg <= knot[0] && deg >= STRIP[i + 1][0]));
        const [a0, r0] = STRIP[k], [a1, r1] = STRIP[k + 1];
        const ease = (1 - Math.cos(Math.PI * (a0 - deg) / (a0 - a1))) / 2;
        points.push(polar(r0 + (r1 - r0) * ease, deg));
    }
    const run = [0];
    for (let i = 1; i < points.length; i++) run.push(run[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    const normals = points.map((_, i) => {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        // To the right of the way the strip runs, which is away from the photo.
        return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    });
    stripLine = { points, run, normals, first: STRIP[0][0] };
    return stripLine;
}

/** The point at a length along the strip, moved off the centre line by `off` (positive is away from the photo). */
function onFilm(line, at, off) {
    const { points, run, normals } = line;
    let i = 1;
    while (i < run.length - 1 && run[i] < at) i++;
    const t = Math.max(0, Math.min(1, (at - run[i - 1]) / (run[i] - run[i - 1])));
    const mix = (a, b) => a + (b - a) * t;
    return [mix(points[i - 1][0], points[i][0]) + mix(normals[i - 1][0], normals[i][0]) * off, mix(points[i - 1][1], points[i][1]) + mix(normals[i - 1][1], normals[i][1]) * off];
}

/**
 * The stretch of the strip between two angles: its body, its two edges, the frames and the sprocket holes.
 * The frames and holes keep their places along the whole strip, so two stretches that overlap match.
 * @param {boolean} cut - close the far end with a line (a loose end; otherwise it runs under something)
 */
function film(fromDeg, toDeg, cut, uid) {
    const line = filmLine();
    const from = line.run[line.first - fromDeg], to = line.run[line.first - toDeg];
    // Tenths of a unit are enough for the strip, which is hundreds of points.
    const p = (at, off) => { const [x, y] = onFilm(line, at, off); return `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`; };
    const outer = [], inner = [];
    for (let at = from; at < to; at += 1.6) { outer.push(p(at, STRIP_HALF)); inner.push(p(at, -STRIP_HALF)); }
    outer.push(p(to, STRIP_HALF));
    inner.push(p(to, -STRIP_HALF));
    const quad = (a, b, o1, o2) => `M${p(a, o1)}L${p(b, o1)}L${p(b, o2)}L${p(a, o2)}Z`;
    let frames = '', holes = '';
    // A frame every 6.9 with three holes to it on each margin; the margins are wide enough for the holes to show at 130 px.
    const length = line.run[line.run.length - 1];
    for (let at = 0.6; at + 5.7 < length; at += 6.9) if (at >= from && at + 5.7 <= to) frames += quad(at, at + 5.7, 2.75, -2.75);
    for (let at = 0.75; at + 1.2 < length; at += 2.3) {
        if (at < from || at + 1.2 > to) continue;
        holes += quad(at, at + 1.2, STRIP_HALF - 0.55, STRIP_HALF - 1.8) + quad(at, at + 1.2, -STRIP_HALF + 0.55, -STRIP_HALF + 1.8);
    }
    // The ends are left open unless cut: a stretch that goes on under the ring or the reel has no edge there.
    const end = cut ? `M${outer[outer.length - 1]}L${inner[inner.length - 1]}` : '';
    return `<path d="M${outer.join('L')}L${inner.toReversed().join('L')}Z" fill="${FILM}"/>`
        + `<path d="${frames}" fill="url(#${uid}f)"/>`
        + `<path d="${holes}" fill="${CREAM}"/>`
        + `<path d="M${outer.join('L')}M${inner.join('L')}${end}" fill="none" stroke="${INK}" stroke-width="1" stroke-linejoin="round" stroke-linecap="round"/>`;
}

// The reel sits on the strip's end, at the lower left; drawn 10.4 in radius, it is shown a little larger.
const REEL = polar(53, 141);
const REEL_SCALE = 1.16;

/** @returns {{body: string, spin: string, shine: string}} the reel back to front: its body, the turning holes, the shine over them */
function reel(uid) {
    const holes = Array.from({ length: 5 }, (_, i) => [5.3 * Math.cos((i * 72 - 90) * RAD), 5.3 * Math.sin((i * 72 - 90) * RAD), 2.35]);
    const placed = inner => `<g transform="translate(${n(REEL[0])} ${n(REEL[1])}) scale(${REEL_SCALE})">${inner}</g>`;
    return {
        body: placed(`<circle r="10.4" fill="${INK}"/><circle r="9.5" fill="url(#${uid}o)"/>`),
        // The ring inside the turning part keeps its box centred on the axle.
        spin: placed(`<g class="rf-spin"><circle r="8.3" fill="none" stroke="#B8720F" stroke-width=".6" opacity=".6"/>`
            + `<path d="${discs(holes)}" fill="${FILM}" stroke="${INK}" stroke-width=".8"/>`
            + `<circle r="1.9" fill="${CREAM}" stroke="${INK}" stroke-width=".8"/></g>`),
        shine: placed('<path d="M-7.6 -4.4A8.8 8.8 0 0 1 -1.6 -8.6" fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>'),
    };
}

/**
 * Light from behind the ring: a projector's fan over the upper half, and for the last rank a sunburst all round.
 * Below the photo's middle the right side belongs to the name, so there the rays stop at x = 112.
 */
function rays(rank, uid) {
    const all = rank === 7;
    const count = all ? 30 : 13, first = all ? 6 : 198, step = all ? 12 : 12;
    let d = '';
    for (let i = 0; i < count; i++) {
        const deg = (first + i * step) % 360, long = i % 2 === 0;
        // The sunburst fills the frame's square: its rays are longest towards the corners.
        const edge = all ? Math.min(67, 60 / Math.max(Math.abs(Math.cos(deg * RAD)), Math.abs(Math.sin(deg * RAD)))) : 60;
        let reach = long ? edge : edge * 0.92;
        // Nor do they reach lower than the ticket does: the page goes on below it.
        if (deg < 90) reach = Math.min(reach, 52 / Math.cos(deg * RAD));
        if (deg > 0 && deg < 180) reach = Math.min(reach, 53 / Math.sin(deg * RAD));
        if (reach < 51) continue;
        const half = long ? 3.3 : 2.3;
        const a = polar(46, deg - half), tip = polar(reach, deg), b = polar(46, deg + half);
        d += `M${n(a[0])} ${n(a[1])}L${n(tip[0])} ${n(tip[1])}L${n(b[0])} ${n(b[1])}Z`;
    }
    // The thin edge keeps the rays on a light page, where the light itself is nearly lost. The rays breathe, which
    // puts them on a layer of their own; the sheet makes that layer begin on a whole pixel too.
    return `<g class="rf-beam">${SHEET}<path d="${d}" fill="url(#${uid}y)" stroke="#E0931A" stroke-width=".5" stroke-linejoin="round"/></g>`;
}

/**
 * A laurel branch along an arc from one angle to another: a stem with a pair of leaves at each step, the larger
 * one out of the arc and the smaller into it, and a leaf at its tip.
 */
function branch(cx, cy, r, from, to, pairs, size) {
    const sweep = to > from ? 1 : -1;
    const at = deg => [cx + r * Math.cos(deg * RAD), cy + r * Math.sin(deg * RAD)];
    let leaves = '';
    for (let i = 0; i <= pairs; i++) {
        const deg = from + (to - from) * (i + 0.6) / (pairs + 0.6), [x, y] = at(deg);
        // The way the branch grows here, then turned out of and into the arc.
        const along = deg + 90 * sweep, k = size * (1 - 0.05 * i);
        if (i === pairs) leaves += leaf(x, y, along - 8 * sweep, k, k * 0.68);
        else leaves += leaf(x, y, along - 46 * sweep, k, k * 0.68) + leaf(x, y, along + 46 * sweep, k * 0.72, k * 0.5);
    }
    const a = at(from), b = at(to);
    return { leaves, stem: `M${n(a[0])} ${n(a[1])}A${r} ${r} 0 0 ${sweep === 1 ? 1 : 0} ${n(b[0])} ${n(b[1])}` };
}

/**
 * The laurels come out from under the ticket: the right branch up the ring's lower side, ending where the name
 * begins, the left one round the reel that stands in its way.
 */
function laurels(uid) {
    const right = branch(CX, CY, 51.8, 66, 33, 4, 9.8), left = branch(REEL[0], REEL[1], 10.4 * REEL_SCALE + 1.7, 60, 184, 5, 7.7);
    const stems = right.stem + left.stem;
    // A path per branch: the gold's light then falls on each of them, not across the pair.
    const leaves = d => `<path d="${d}" fill="url(#${uid}o)" stroke="${INK}" stroke-width=".8" stroke-linejoin="round"/>`;
    return `<path d="${stems}" fill="none" stroke="${INK}" stroke-width="2.3" stroke-linecap="round"/>`
        + leaves(right.leaves) + leaves(left.leaves)
        + `<path d="${stems}" fill="none" stroke="#E0931A" stroke-width="1" stroke-linecap="round"/>`;
}

/** Five stars over the top of the ring, the middle one the biggest; the last rank's crown takes the place of the middle three. */
function stars(rank, uid) {
    const list = rank === 7 ? [[249, 3.9], [291, 3.9]] : [[249, 3.6], [259.5, 4.4], [270, 5.6], [280.5, 4.4], [291, 3.6]];
    return list.map(([deg, size], i) => {
        const [x, y] = polar(55 - (size - 3.5) * 0.6, deg);
        return `<path class="rf-star rf-d${i % 4 + 1}" d="${star(x, y, size, size * 0.43)}" fill="url(#${uid}o)" stroke="${INK}" stroke-width=".8" stroke-linejoin="round"/>`;
    }).join('');
}

/** The tub leans out of the ring's upper right, as the cat's bow does. From IV its rim is gold; the last rank's is gold all over. */
function tub(rank, uid) {
    const [x, y, lean, scale] = TUB[rank];
    const royal = rank === 7;

    const stripes = [[-8.2, -4.9], [-1.65, 1.65], [4.9, 8.2]].map(([a, b]) => `M${a} 0H${b}L${n(b * 0.713)} 19H${n(a * 0.713)}Z`).join('');
    let s = `<g transform="translate(${x} ${y}) rotate(${lean})${scale === 1 ? '' : ` scale(${scale})`}">`
        + popcorn(PILE, uid, 1)
        + `<path d="M-11.5 0H11.5L8.2 19H-8.2Z" fill="url(#${uid}${royal ? 'o' : 'b'})"/>`
        + `<path d="${stripes}" fill="${royal ? `url(#${uid}b)` : CREAM}"/>`
        + `<path d="M4.2 0H11.5L8.2 19H3Z" fill="#7A0A2E" opacity="${royal ? '.22' : '.16'}"/>`
        + '<path d="M-10.2 1.6L-7.6 17" fill="none" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".55"/>'
        + `<path d="M-11.5 0H11.5L8.2 19H-8.2Z" fill="none" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/>`
        + `<rect x="-12.8" y="-2.4" width="25.6" height="3.8" rx="1.7" fill="${rank >= 4 ? `url(#${uid}o)` : CREAM}" stroke="${INK}" stroke-width="1"/>`
        + `<g transform="translate(-9.4 -1.2) rotate(-24) scale(1.08)">${popcorn(KERNEL, uid, 0.9)}</g>`;
    // From II the tub is full to spilling: a kernel hangs over the other end of the rim too.
    if (rank >= 2) s += `<g transform="translate(10.4 -1) rotate(38) scale(.92)">${popcorn(KERNEL, uid, 0.9)}</g>`;
    return s + '</g>';
}

/** A paper cup with a lid and a straw, beside the tub; it stays above the photo's middle. */
function cup(uid) {
    return '<g transform="translate(109.4 44.8) rotate(11) scale(1.3)">'
        + `<path d="M1 -10.4L3.9 -18.2" fill="none" stroke="${INK}" stroke-width="2.7" stroke-linecap="round"/>`
        + `<path d="M1 -10.4L3.9 -18.2" fill="none" stroke="${CREAM}" stroke-width="1.5" stroke-linecap="round"/>`
        + '<path d="M1.5 -11.8L3.6 -17.4" fill="none" stroke="#E8415C" stroke-width="1.5" stroke-dasharray="1.3 1.5"/>'
        + `<path d="M-5.3 -6.6H5.3L3.9 7.2H-3.9Z" fill="url(#${uid}b)"/>`
        + `<path d="M-5 -2.9H5L4.45 2.5H-4.45Z" fill="${CREAM}"/>`
        + '<path d="M1.9 -6.6H5.3L3.9 7.2H1.4Z" fill="#7A0A2E" opacity=".18"/>'
        + `<path d="M-5.3 -6.6H5.3L3.9 7.2H-3.9Z" fill="none" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/>`
        + `<rect x="-6.3" y="-8.9" width="12.6" height="2.8" rx="1.2" fill="${CREAM}" stroke="${INK}" stroke-width="1"/>`
        + `<rect x="-4.3" y="-10.6" width="8.6" height="2" rx=".9" fill="${CREAM}" stroke="${INK}" stroke-width=".9"/>`
        + '</g>';
}

// The navbar's reel [x, y, radius], star [x, y, outer and inner radius] and crown [x, y, scale]: what its glint passes behind.
const SMALL_REEL = [...polar(54, 141), 12.7];
const SMALL_STAR = [60, 7, 11.2, 4.7];
const SMALL_CROWN = [60, 14, 1.36];

/**
 * The navbar's picture. Its photo is 26 px across, which makes a unit of the frame a third of a pixel: the cup,
 * the studs, the piping and the five small stars that tell the ranks apart in the profile are not there to be
 * seen. So the small picture is not the large one made smaller. What reads at that size is the ring's metal,
 * whatever stands out past the ring, and one thing of five pixels or more, and each rank is given its own in
 * those terms, drawn several times the size it has in the profile:
 *   I plain lacquer · II the bulbs come on, with their light · III the film strip behind the left side ·
 *   IV the reel, a gold edge · V a gold band in gold light · VI all gold, rays, laurels, a star · VII a crown,
 *   a sunburst, rubies, a golden tub.
 * It stands still but for one thing: now and then a glint crosses the gold ring of the last two ranks. The glint
 * is drawn hidden; navigation.css shows it while it moves, so where motion is off it is never seen.
 */
function small(rank, uid) {
    const gold = rank >= 6;
    let s = '';
    if (rank >= 6) {
        // Short rays all round; the last rank's are a sunburst, longer and twice as many. Beside the photo's middle
        // they stop short: the name stands there.
        const count = rank === 7 ? 20 : 12;
        let d = '';
        for (let i = 0; i < count; i++) {
            const deg = 270 + (i + 0.5) * 360 / count, long = rank === 7 && i % 2 === 0;
            const reach = Math.min(rank === 7 ? (long ? 64.5 : 58) : 58.5, 54.5 / Math.max(0.01, Math.cos(deg * RAD)));
            const half = rank === 7 ? 5 : 6.4;
            const a = polar(47, deg - half), tip = polar(reach, deg), b = polar(47, deg + half);
            d += `M${n(a[0])} ${n(a[1])}L${n(tip[0])} ${n(tip[1])}L${n(b[0])} ${n(b[1])}Z`;
        }
        s += `<path d="${d}" fill="#FFC53D" stroke="#C9770E" stroke-width=".9" stroke-linejoin="round"/>`;
        // A wreath: two branches that grow from under the photo up its sides, the left one as far as the reel.
        const right = branch(CX, CY, 51, 82, 30, 2, 16), left = branch(CX, CY, 51, 98, 124, 1, 16);
        s += `<path d="${right.leaves}${left.leaves}" fill="url(#${uid}o)" stroke="#8A4B06" stroke-width="1" stroke-linejoin="round"/>`;
    }
    if (rank >= 3) {
        // The strip stands out behind the ring's left side as a band of its own width again; at III its loose end shows.
        const from = rank === 3 ? 148 : 140;
        s += `<path d="${arc(54.6, from - 1.2, 251.2)}" fill="none" stroke="${INK}" stroke-width="13.4"/>`
            + `<path d="${arc(54.6, from, 250)}" fill="none" stroke="${FILM}" stroke-width="11.2"/>`
            + `<path d="${arc(54.8, from + 1.6, 249.4)}" fill="none" stroke="#FFE2A8" stroke-width="7.4" stroke-dasharray="5.8 3"/>`;
    }
    // The gold comes from the outside in: an edge at III, a wider one at IV, the whole band at V, the channel too at VI.
    s += circle(43.4, `stroke="${INK}" stroke-width="11.4"`)
        + circle(41.3, `stroke="${gold ? BRONZE : WINE}" stroke-width="5.2"`)
        + circle(46.2, `stroke="url(#${uid}${rank >= 5 ? 'o' : 'r'})" stroke-width="4.7"`);
    if (rank === 3 || rank === 4) s += circle(rank === 3 ? 47.8 : 47.35, `stroke="${GOLD}" stroke-width="${rank === 3 ? 1.5 : 2.4}"`);
    // Sixteen bulbs a pixel across stand for the forty-two.
    if (rank >= 2) s += circle(41.3, `stroke="#FFF7D6" stroke-width="3.5" ${dotted(16, 41.3)}`);
    if (rank === 7) s += circle(46.2, `stroke="#E01145" stroke-width="3.3" ${dotted(8, 46.2)}`);
    s += `<path d="${arc(46.6, 200, 246)}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity="${gold ? '.9' : '.7'}"/>`;
    if (rank >= 4) {
        const holes = Array.from({ length: 4 }, (_, i) => [6.1 * Math.cos((i * 90 + 45) * RAD), 6.1 * Math.sin((i * 90 + 45) * RAD), 2.9]);
        s += `<g transform="translate(${n(SMALL_REEL[0])} ${n(SMALL_REEL[1])})"><circle r="${SMALL_REEL[2]}" fill="${INK}"/><circle r="11.5" fill="url(#${uid}o)"/>`
            + `<path d="${discs(holes)}" fill="${FILM}"/><circle r="2.1" fill="${CREAM}"/></g>`;
    }
    const [x, y, lean, scale] = TUB[rank];
    const stripes = [[-8.2, -4.9], [-1.65, 1.65], [4.9, 8.2]].map(([a, b]) => `M${a} 0H${b}L${n(b * 0.713)} 19H${n(a * 0.713)}Z`).join('');
    s += `<g transform="translate(${x} ${y}) rotate(${lean})${scale === 1 ? '' : ` scale(${scale})`}">`
        + `<path d="${discs(PILE, 1.2)}" fill="${INK}"/><path d="${discs(PILE)}" fill="url(#${uid}p)"/>`
        + `<path d="M-11.5 0H11.5L8.2 19H-8.2Z" fill="url(#${uid}${rank === 7 ? 'o' : 'b'})"/>`
        + `<path d="${stripes}" fill="${rank === 7 ? `url(#${uid}b)` : CREAM}"/>`
        + `<path d="M-11.5 0H11.5L8.2 19H-8.2Z" fill="none" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`
        + `<rect x="-12.8" y="-2.4" width="25.6" height="3.8" rx="1.7" fill="${rank >= 4 ? `url(#${uid}o)` : CREAM}" stroke="${INK}" stroke-width="1.1"/></g>`;
    if (rank === 6) s += `<path d="${star(...SMALL_STAR)}" fill="url(#${uid}o)" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`;
    if (rank === 7) s += crown(uid, `translate(${SMALL_CROWN[0]} ${SMALL_CROWN[1]}) scale(${SMALL_CROWN[2]})`, 1);
    // The glint comes last. A part that moves in the middle of the picture makes the browser draw whatever lies
    // above it anew, and at this size that shows; what it has to pass behind is cut out of it instead.
    if (gold) s += `<g clip-path="url(#${uid}c)"><path class="rank-frame__glint" opacity="0" d="${arc(46.2, -11, 11)}" fill="none" stroke="#fff" stroke-width="4.7" stroke-linecap="round"/></g>`;
    return s;
}

/**
 * Where the navbar's glint may show: everywhere but on the reel, the tub and the star or crown, which stand in
 * front of the ring. One path under the even-odd rule, the three being holes in it; they do not overlap.
 */
function glintWindow(rank) {
    const [x, y, lean, scale] = TUB[rank];
    const top = rank === 7
        ? outline([[-13.7, -10.9], [-6.2, -5.8], [0, -13.6], [6.2, -5.8], [13.7, -10.9], [12.1, -1.9], [12.1, 2.5], [-12.1, 2.5], [-12.1, -1.9]], ...SMALL_CROWN)
        : star(SMALL_STAR[0], SMALL_STAR[1], SMALL_STAR[2] + 0.6, SMALL_STAR[3] + 0.4);
    return 'M-12 -12H132V132H-12Z' + discs([SMALL_REEL]) + top
        + outline([[-13.4, -3], [13.4, -3], [13.4, 2], [8.8, 19.6], [-8.8, 19.6], [-13.4, 2]], x, y, scale, lean);
}

/** The last rank's crown: three points with a ball on each, a band with a ruby. `bold` thickens its outline for the navbar. */
function crown(uid, transform, bold = 0) {
    return `<g transform="${transform}">`
        + `<path d="M-11 0L-13.2 -10.4L-6.2 -5.2L0 -13L6.2 -5.2L13.2 -10.4L11 0Z" fill="url(#${uid}o)" stroke="${INK}" stroke-width="${bold ? 1 : 0.9}" stroke-linejoin="round"/>`
        + `<rect x="-11.6" y="-1.6" width="23.2" height="3.6" rx="1.1" fill="url(#${uid}o)" stroke="${INK}" stroke-width="${bold ? 1 : 0.9}"/>`
        + `<path d="${discs([[-13.2, -10.9, 1.5], [0, -13.6, 1.7], [13.2, -10.9, 1.5]])}" fill="${GOLD}" stroke="${INK}" stroke-width=".8"/>`
        + `<path d="${discs(bold ? [[0, 0.2, 1.5]] : [[0, 0.2, 1.3], [-6.4, 0.2, 0.95], [6.4, 0.2, 0.95]])}" fill="#FF3358" stroke="${INK}" stroke-width=".5"/>`
        + '</g>';
}

/** The words on the ticket: the rank's name when one is given, otherwise the ticket's own. */
function words(label) {
    return label === true ? 'ADMIT ONE' : String(label || '').replace(/[&<>"]/g, '').trim().toUpperCase();
}

/**
 * The ticket hangs where a medal would carry its ribbon: its notches and perforated stub say «ticket» without the
 * words. From II a second one shows behind it, from V it is edged with gold foil, the last rank's is golden and
 * lies on a velvet ribbon.
 */
function ticket(rank, uid, label) {
    const golden = rank === 7, foil = rank >= 5;
    // Half of the ticket's width; the stub is always 15 wide.
    const w = golden ? 33 : foil ? 32 : rank >= 2 ? 31.5 : 31;
    const edge = -w + 15;
    const body = `M${-w + 1.5} -8.6H${w - 1.5}Q${w} -8.6 ${w} -7.1V-2.7A2.7 2.7 0 0 0 ${w} 2.7V7.1Q${w} 8.6 ${w - 1.5} 8.6H${-w + 1.5}Q${-w} 8.6 ${-w} 7.1V2.7A2.7 2.7 0 0 0 ${-w} -2.7V-7.1Q${-w} -8.6 ${-w + 1.5} -8.6Z`;
    const stub = `M${edge} -8.6H${-w + 1.5}Q${-w} -8.6 ${-w} -7.1V-2.7A2.7 2.7 0 0 1 ${-w} 2.7V7.1Q${-w} 8.6 ${-w + 1.5} 8.6H${edge}Z`;
    let s = '<g transform="translate(60 101) rotate(-5)">';
    if (golden) {
        // The ribbon's two swallow-tailed ends; its middle is behind the ticket.
        const tail = side => `M${side * (w - 8)} -5L${side * (w + 10)} -2.2L${side * (w + 5.6)} 2.4L${side * (w + 9)} 7.2L${side * (w - 9)} 7Z`;
        s += `<path d="${tail(-1)}${tail(1)}" fill="url(#${uid}v)" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/>`;
    }
    if (rank >= 2) {
        // The second ticket lies the other way round, so its red stub shows at the right end and the pair reads as two.
        const far = `M${-edge} -8.6H${w - 1.5}Q${w} -8.6 ${w} -7.1V-2.7A2.7 2.7 0 0 0 ${w} 2.7V7.1Q${w} 8.6 ${w - 1.5} 8.6H${-edge}Z`;
        s += `<g transform="translate(5.4 .6) rotate(8)"><path d="${body}" fill="#FFD79A"/><path d="${far}" fill="url(#${uid}b)"/>`
            + `<path d="${body}" fill="none" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/></g>`;
    }
    s += `<path d="${body}" transform="translate(.7 1.5)" fill="${INK}" opacity=".35"/>`
        + `<path d="${body}" fill="url(#${uid}${golden ? 'o' : 'p'})"/>`
        + `<path d="${stub}" fill="url(#${uid}b)"/>`
        + `<path d="${body}" fill="none" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/>`
        + `<path d="M${edge} -6.8V6.8" stroke="${INK}" stroke-width=".8" stroke-dasharray="1.3 1.4" stroke-linecap="round" opacity=".7"/>`
        + (foil
            ? `<path d="M${edge + 3.2} -6H${w - 3.8}M${edge + 3.2} 6H${w - 3.8}" stroke="${golden ? '#B8720F' : '#F0A020'}" stroke-width="1.1" stroke-linecap="round"/>`
            : `<path d="M${edge + 3.4} -5.9H${w - 4}M${edge + 3.4} 5.9H${w - 4}" stroke="#E8415C" stroke-width=".6" stroke-linecap="round" opacity=".7"/>`)
        + `<path d="${star(-w + 8.2, 0.2, 4.2, 1.75)}" fill="${foil ? GOLD : CREAM}"/>`;
    const text = words(label);
    if (text) {
        // The name is set as large as its length lets it be, and held to the ticket's width when it would not fit.
        const room = 2 * w - 25, size = Math.min(6.6, room / (0.64 * [...text].length));
        s += `<text x="7.2" y="${n(size * 0.364)}" text-anchor="middle" font-family="Outfit, system-ui, sans-serif" font-size="${n(size)}" font-weight="800"${size < 6.6 ? ` textLength="${room}" lengthAdjust="spacingAndGlyphs"` : ''} fill="${INK}">${text}</text>`;
    } else {
        // Without the words (small previews) two bars stand for the line of text.
        s += `<path d="M-8.4 .1H3.6M9 .1H22.6" stroke="${INK}" stroke-width="3.2" stroke-linecap="round" opacity=".8"/>`;
    }
    return s + '</g>';
}

/**
 * The inside of a rank's illustrated frame.
 * @param {number} rank - 1..7
 * @param {{label?: boolean|string, compact?: boolean}} [options] - as renderAvatarFrame
 */
export function rankFrameArt(rank, { label = true, compact = false } = {}) {
    if (!(rank >= 1 && rank <= 7)) return '';
    const uid = `rf${++seq}`;
    if (compact) return defs(rank, uid, true) + small(rank, uid);

    const kernels = KERNELS[rank].map(([x, y, turn, k], i) => `<g class="rf-float rf-d${i + 1}"><g transform="translate(${x} ${y}) rotate(${turn}) scale(${k})">${popcorn(KERNEL, uid, 0.8)}</g></g>`).join('');
    // One kernel jumps out of the tub now and then; still, it hangs just off the pile.
    const pop = `<g class="rf-pop"><g transform="translate(${rank >= 6 ? '88.4 8.6' : '86.6 6.4'}) rotate(-30) scale(.95)">${popcorn(KERNEL, uid, 0.85)}</g></g>`;
    const sparkles = SPARKLES[rank].map(([x, y, s], i) => `<path class="rf-twinkle rf-d${i + 1}" d="${sparkle(x, y, s)}" fill="#FFE680" stroke="${INK}" stroke-width=".7" stroke-linejoin="round"/>`).join('');

    const wheel = rank >= 4 ? reel(uid) : { body: '', spin: '', shine: '' };
    // Back to front. The film strip comes out from behind the ring's top and crosses over the ring on its way down.
    // Parts that do not touch are put so that the moving ones come together: every still stretch after a moving
    // part costs a layer the size of the picture.
    return stack([
        defs(rank, uid, false),
        rank >= 5 && moving(rays(rank, uid), false),
        rank >= 6 && laurels(uid),
        rank >= 3 && film(258, 226, false, uid),
        ...ring(rank, uid),
        rank >= 3 && film(236, rank === 3 ? 126 : 136, rank === 3, uid),
        wheel.body,
        moving(wheel.spin + (rank >= 6 ? stars(rank, uid) : '') + kernels),
        wheel.shine,
        rank === 7 && crown(uid, 'translate(60 15.2) scale(.96)'),
        tub(rank, uid),
        rank >= 2 && cup(uid),
        moving(pop + sparkles),
        ticket(rank, uid, label),
    ]);
}
