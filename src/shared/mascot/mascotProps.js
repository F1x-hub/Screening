// Popcorn's things: hats, the ball, the umbrella, a film reel. Pixel art in the cells of his own grid.
// A glyph's origin is its bottom centre (the bottom row is y = -1); every glyph gets the outline of the figure.
import { PAL, glyphCells } from './mascotArt.js';

// Zinc and green are only for his things: he wears neither himself.
Object.assign(PAL, { N: '#52525b', n: '#3f3f46', P: '#3ecf6e', p: '#1f9d4d' });

// frames: one or more pictures; sink: how many rows of it sit inside the popcorn; ms: how long a picture stays.
export const HATS = {
    cone: {
        sink: 1,
        frames: [
            [
                '.....W.....',
                '....WWW....',
                '.....W.....',
                '....HYH....',
                '....HHh....',
                '...HHHYh...',
                '...YHHHh...',
                '..HHHYHHh..',
                '..HHHHHYh..',
                '.YHHYHHHhh.'
            ]
        ]
    },
    cap: {
        sink: 2,
        frames: [
            [
                '.....h.......',
                '...HHHHHh....',
                '..HWWHHHHh...',
                '..HWHHHHHhh..',
                '.HHHHHHHHhh..',
                '.hhhhhhhhhhhh',
                '...........hh'
            ]
        ]
    },
    propeller: {
        sink: 2,
        ms: 90,
        frames: [
            [
                '.YYYYY.YYYYY.',
                '......G......',
                '.....HHB.....',
                '...HHHHBBB...',
                '..YHHHHBBBP..',
                '.YYHHHHBBBPP.',
                '.gggggggggggg'
            ],
            [
                '...YYYYYYY...',
                '......G......',
                '.....HHB.....',
                '...HHHHBBB...',
                '..YHHHHBBBP..',
                '.YYHHHHBBBPP.',
                '.gggggggggggg'
            ],
            [
                '.....YYY.....',
                '......G......',
                '.....HHB.....',
                '...HHHHBBB...',
                '..YHHHHBBBP..',
                '.YYHHHHBBBPP.',
                '.gggggggggggg'
            ]
        ]
    },
    tophat: {
        sink: 1,
        frames: [
            [
                '..NNNNNNNNn..',
                '..NGNNNNNNn..',
                '..NGNNNNNNn..',
                '..NNNNNNNNn..',
                '..NNNNNNNNn..',
                '..HHHHHHHHh..',
                '..HHHHHHHHh..',
                'NNNNNNNNNNnnn'
            ]
        ]
    },
    crown: { sink: 1, frames: [['Y....Y....Y', 'YY..YYY..YY', 'YWYYYWYYYYy', 'YWYYYYYYYYy', 'YHhYYBbYHhy', 'yyyyyyyyyyy']] },
    santa: {
        sink: 2,
        frames: [
            [
                '......HHHHH....',
                '....HHHHHHHHh..',
                '...HHHHHHHHhhh.',
                '..HHHHHHHHhh.h.',
                '..HHHHHHHhh.WWW',
                '.HHHHHHHHhh.WWW',
                'WWWWWWWWWWWW.W.',
                'WWWWWWWWWWWr...'
            ]
        ]
    },
    night: {
        sink: 2,
        frames: [
            [
                '......BBBBB....',
                '....BBBBBBBBb..',
                '...BBWBBBBBbbb.',
                '..BBBBBBWBbb.b.',
                '..BBBBBBBbb.YYY',
                '.BBWBBBBBbb.YYy',
                'WWWWWWWWWWWW.y.',
                'WWWWWWWWWWWr...'
            ]
        ]
    }
};
export const hatCells = (name, t = 0) => {
    const h = HATS[name];
    return h ? glyphCells(h.frames[h.ms ? Math.floor(t / h.ms) % h.frames.length : 0]) : null;
};

const outlined = body => {
    const cells = [...body].map(([k, c]) => [...k.split(',').map(Number), c]),
        seen = new Set(body.keys()),
        rim = [];
    for (const [x, y] of cells)
        for (const [a, b] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1]
        ]) {
            const k = x + a + ',' + (y + b);
            if (!seen.has(k)) {
                seen.add(k);
                rim.push([x + a, y + b, 'O']);
            }
        }
    return [...rim, ...cells];
};

// The beach ball: 9 cells across, six slices, its origin in the centre; 12 turned pictures.
const BALL_TURNS = 12;
const balls = Array.from({ length: BALL_TURNS }, (_, turn) => {
    const body = new Map(),
        a0 = (turn / BALL_TURNS) * 2 * Math.PI;
    for (let y = -4; y <= 4; y++)
        for (let x = -4; x <= 4; x++) {
            if (x * x + y * y > 18.5) continue;
            const slice = Math.floor(((((Math.atan2(y - 0.01, x - 0.01) - a0) / (Math.PI / 3)) % 6) + 6) % 6),
                shade = x * 0.6 + y > 2.7;
            body.set(x + ',' + y, x * x + y * y < 1.5 ? 'Y' : slice % 2 ? (shade ? 'h' : 'H') : shade ? 'G' : 'W');
        }
    return outlined(body);
});
export const ballCells = angle =>
    balls[((Math.round((angle / (2 * Math.PI)) * BALL_TURNS) % BALL_TURNS) + BALL_TURNS) % BALL_TURNS];

// The umbrella he comes down with: origin at the bottom of the pole, which he holds behind his popcorn.
export const UMBRELLA = (() => {
    const body = new Map();
    for (let y = -10; y <= 0; y++)
        for (let x = -15; x <= 15; x++) {
            const u = (x + 0) / 15.4,
                v = y / 10.4;
            if (u * u + v * v > 1) continue;
            if (y === 0 && Math.abs(x) % 6 !== 3 && Math.abs(x) % 6 !== 2 && Math.abs(x) % 6 !== 4) continue; // the scalloped edge
            const panel = Math.floor((x / Math.max(0.25, Math.sqrt(1 - v * v)) + 15.4) / 6.2);
            body.set(x + ',' + (y - 13), panel % 2 ? 'W' : x > 8 ? 'h' : 'H');
        }
    body.set('0,-24', 'Y');
    for (let y = -12; y <= 0; y++) body.set('0,' + y, 'J');
    return outlined(body);
})();

export const REEL = glyphCells([
    '..GGGGG..',
    '.GGGGGGg.',
    'GGnnGnnGg',
    'GGnnGnnGg',
    'GGGGNGGGg',
    'GGnnGnnGg',
    'GGnnGnngg',
    '.GGGGGgg.',
    '..ggggg..'
]);
export const HEART = glyphCells(['.H.H.', 'HWHHh', 'HHHHh', '.HHh.', '..h..']);
export const STAR = glyphCells(['..Y..', '.YWY.', 'YYYYy', '.YYy.', '.Y.y.']);
