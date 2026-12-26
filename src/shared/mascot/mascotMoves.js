// How Popcorn moves: every movement is a list of poses on top of the breathing pose. A pose is what mascotArt.js
// draws (sq, dy, eyes, mouth, aL, aR, legs, turn, back, parts), plus what only the stage knows: up (cells over the
// ground), rot (degrees), lean. ms: how long a pose stays; loop: it repeats until something else starts;
// emote: [name, from, to) in poses; sfx: { pose: sound }; kick: { pose: speed } throws the popcorn up off the rim;
// burst: { pose: [what, how many] } sends small things flying.
import { TICK, ST, LIVE, IDLE, CX, fly } from './mascotArt.js';

const rep = (n, o) => Array.from({ length: n }, () => ({ ...o }));
const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const mirror = p => ({ ...p, aL: p.aR, aR: p.aL, legs: Array.isArray(p.legs) ? [p.legs[1], p.legs[0]] : p.legs });
const HAPPY = { eyes: 'happy', mouth: 'open', cheeks: true };
// A hop straight up: crouch, rise, top, fall, land. h: height in cells; air: what the face does up there.
const hopUp = (h, air = HAPPY) => [
    { sq: 0.9, aL: 'low', aR: 'low', eyes: air.eyes || 'happy' },
    ...[0.55, 0.85, 1, 0.85, 0.5].map((k, i) => ({
        ...air,
        up: Math.round(h * k),
        sq: i < 2 ? -0.7 : -0.3,
        legs: 'tuck',
        aL: 'up',
        aR: 'up'
    })),
    { ...air, sq: 1, aL: 'out', aR: 'out' },
    { ...air, sq: 0.4 }
];
// All the way round: his face slides aside, his back, his face comes from the other side.
const SPIN = [
    { turn: 1 },
    { turn: 2 },
    { back: true, turn: -2 },
    { back: true, turn: 1 },
    { back: true, turn: 4 },
    { turn: -2 },
    { turn: -1 }
];
const act = (f, o = {}) => ({ ms: TICK, f, ...o });

export const MOVES = {
    // ---------- getting about ----------
    walk: act(LIVE.walk, { ms: 140, loop: true }),
    run: act(
        [
            { dy: -1, legs: [3, 1], aL: 'low', aR: 'out' },
            { legs: [1, 2], up: 1 },
            { dy: -1, legs: [1, 3], aL: 'out', aR: 'low' },
            { legs: [2, 1], up: 1 }
        ],
        { ms: 75, loop: true }
    ),
    tiptoe: act(
        [
            { sq: 0.5, legs: [2, 3], dy: -1, aL: 'out', aR: 'low', eyes: 'right' },
            { sq: 0.7, legs: [2, 2] },
            { sq: 0.5, legs: [3, 2], dy: -1, aL: 'low', aR: 'out', eyes: 'left' },
            { sq: 0.7, legs: [2, 2] }
        ],
        { ms: 170, loop: true }
    ),
    sit: act(
        [{ legs: [3, 2] }, { legs: [3, 3] }, { legs: [2, 3] }, { legs: [3, 3] }].map(p => ({ dy: -1, ...p })),
        { ms: 420, loop: true }
    ),
    held: act(LIVE.held, { ms: 130, loop: true }),
    tired: act(LIVE.resigned, { ms: 600, loop: true }),
    hang: act(
        [
            { dy: -1, legs: [3, 2], aL: 'up', aR: 'up', eyes: 'up', mouth: 'grin' },
            { dy: -1, legs: [2, 3], aL: 'up', aR: 'up', eyes: 'up', mouth: 'grin' }
        ],
        { ms: 200, loop: true }
    ),
    fall: act(LIVE.fall, { ms: 90, loop: true }),
    glide: act(
        [
            { dy: -1, legs: [3, 2], aL: 'up', aR: 'up', eyes: 'down', mouth: 'smile' },
            { dy: -1, legs: [2, 3], aL: 'up', aR: 'up', eyes: 'down', mouth: 'smile' }
        ],
        { ms: 320, loop: true }
    ),
    ignite: act(LIVE.ignite, { loop: true }),
    touch: act(LIVE.touch, { ms: 120 }),
    sleep: act(LIVE.sleep, { ms: 150, loop: true }),
    wake: act(LIVE.wake, { ms: 140, emote: [['question', 0, 5]] }),

    // ---------- at ease ----------
    look: act(
        IDLE.acts.look.f.map(p =>
            p.eyes ? { ...p, eyes: 'open', look: [p.eyes === 'left' ? -1 : 1, 0], turn: p.eyes === 'left' ? -1 : 1 } : p
        )
    ),
    pop: act(IDLE.acts.pop.f, { sfx: { 0: 'pop' } }),
    snack: act(IDLE.acts.snack.f, { sfx: { 11: 'munch', 15: 'munch' } }),
    hum: act(IDLE.acts.hum.f, { emote: [['note', 1, 16]] }),
    yawn: act(IDLE.acts.yawn.f, { sfx: { 2: 'yawn' } }),
    hop: act([...hopUp(5), {}], { ms: 80, kick: { 6: -50 }, sfx: { 1: 'jump', 6: 'land' } }),
    tap: act(IDLE.acts.tap.f),
    doze: act(IDLE.acts.doze.f, { emote: [['surprise', 10, 15]] }),
    scratch: act(
        [
            { aR: 'out', eyes: 'up' },
            ...seq(8, i => ({ aR: i % 2 ? 'w1' : 'up', eyes: i < 5 ? 'half' : 'up', mouth: 'flat', turn: 1 })),
            { aR: 'out', eyes: 'up' },
            {}
        ],
        { emote: [['question', 2, 9]] }
    ),
    sneeze: act(
        [
            ...[0, -0.3, -0.5, -0.7].map(sq => ({ sq, eyes: 'blink', mouth: 'o', aL: 'out', aR: 'out' })),
            { sq: -0.8, eyes: 'squint', mouth: 'o' },
            { sq: -0.8, eyes: 'squint', mouth: 'o' },
            { sq: 1, eyes: 'squint', mouth: 'grin', aL: 'low', aR: 'low', legs: 'tuck' },
            { sq: 0.6, eyes: 'squint', mouth: 'flat' },
            { eyes: 'dot', mouth: 'flat' },
            { eyes: 'dot', mouth: 'flat' },
            { turn: -1, eyes: 'open', mouth: 'smirk' },
            { turn: 1, eyes: 'open', mouth: 'smirk' },
            {}
        ],
        { kick: { 6: -95 }, burst: { 6: ['kernel', 1] }, sfx: { 0: 'inhale', 6: 'sneeze' } }
    ),
    dance: act(
        seq(24, i => {
            const p = {
                ...HAPPY,
                turn: i % 4 < 2 ? -1 : 1,
                sq: [0.7, -0.2][i % 2],
                up: i % 2,
                aL: 'up',
                aR: 'hip',
                mouth: i % 8 < 4 ? 'open' : 'grin',
                legs: i % 4 < 2 ? [2, 1] : [1, 2]
            };
            return i % 4 < 2 ? p : { ...mirror(p), turn: p.turn };
        }),
        { ms: 130, emote: [['music', 0, 24]], sfx: { 0: 'tune' } }
    ),
    peekaboo: act(
        [
            ...rep(5, { aL: 'face', aR: 'face', mouth: 'flat' }),
            ...rep(3, { aL: 'face', aR: 'peek', mouth: 'smirk' }),
            ...rep(3, { aL: 'face', aR: 'face', mouth: 'smirk' }),
            ...hopUp(4)
        ],
        { ms: 100, sfx: { 12: 'giggle' } }
    ),

    // ---------- at the edge of a card ----------
    sitHum: act(
        seq(16, i => (i === 15 ? {} : { eyes: 'happy', mouth: i % 4 < 2 ? 'smile' : 'o', turn: i % 8 < 4 ? -1 : 1 })),
        { ms: 160, emote: [['note', 1, 15]] }
    ),
    sitLook: act([...rep(5, { eyes: 'down' }), ...rep(4, { turn: -1, eyes: 'down' }), ...rep(5, { turn: 1, eyes: 'down' }), {}]),

    // ---------- the hand ----------
    hello: act(ST[1].f, { emote: [['note', 6, 24]], sfx: { 1: 'hello' } }),
    tickle: act(
        seq(12, i => ({
            eyes: 'squint',
            mouth: 'open',
            cheeks: true,
            turn: i % 2 ? 1 : -1,
            sq: i % 2 ? 0.7 : 0,
            aL: i % 2 ? 'low' : 'fwd',
            aR: i % 2 ? 'fwd' : 'low',
            legs: i % 2 ? [2, 1] : [1, 2]
        })),
        { ms: 75, sfx: { 0: 'giggle' } }
    ),
    bonk: act(
        [
            { sq: 1, eyes: 'squint', mouth: 'flat' },
            { sq: 0.6, eyes: 'squint', mouth: 'flat' },
            { sq: -0.4, eyes: 'up', mouth: 'o' },
            { eyes: 'up', mouth: 'o' },
            { eyes: 'up', mouth: 'grin' },
            { mouth: 'grin', eyes: 'happy' },
            {}
        ],
        { ms: 85, kick: { 1: -70 }, burst: { 1: ['kernel', 1] }, sfx: { 0: 'pop' } }
    ),
    stomp: act(
        [
            ...hopUp(3, { eyes: 'wide', mouth: 'o' }),
            { eyes: 'down', mouth: 'o' },
            { eyes: 'down', mouth: 'smirk' },
            { eyes: 'down', mouth: 'smirk' },
            {}
        ],
        { ms: 80, sfx: { 0: 'squeak' } }
    ),
    annoyed: act(
        [
            { eyes: 'mad', mouth: 'flat', aL: 'hip', aR: 'hip' },
            ...seq(9, i => ({ eyes: 'mad', mouth: 'flat', aL: 'hip', aR: 'hip', legs: i % 2 ? [2, 1] : [2, 2] })),
            { eyes: 'half', mouth: 'flat' },
            {}
        ],
        { emote: [['anger', 0, 10]], sfx: { 0: 'grumble' } }
    ),
    knocked: act([...LIVE.land, ...rep(10, LIVE.land[2])], { emote: [['dizzy', 0, 13]], sfx: { 0: 'dizzy' } }),
    petted: act(
        seq(20, i => ({
            eyes: 'happy',
            mouth: 'smile',
            cheeks: true,
            turn: i % 10 < 5 ? -1 : 1,
            sq: 0.3 + 0.2 * Math.sin((i / 20) * 4 * Math.PI)
        })),
        { ms: 120, loop: true }
    ),
    adored: act(
        seq(16, i => ({ eyes: 'heart', mouth: 'open', cheeks: true, sq: i % 4 < 2 ? 0.4 : 0, turn: i % 8 < 4 ? -1 : 1 })),
        { ms: 120, emote: [['heart', 0, 16]], sfx: { 0: 'love' } }
    ),
    scared: act(
        [
            { sq: -0.9, up: 3, eyes: 'dot', mouth: 'o', aL: 'up', aR: 'up', legs: 'tuck' },
            { sq: -0.6, up: 5, eyes: 'dot', mouth: 'o', aL: 'up', aR: 'up', legs: 'tuck' },
            { up: 2, eyes: 'dot', mouth: 'o', aL: 'up', aR: 'up' },
            { sq: 0.9, eyes: 'dot', mouth: 'wave' },
            ...seq(6, i => ({ eyes: 'dot', mouth: 'wave', turn: i % 2 ? 1 : 0 })),
            { eyes: 'half', mouth: 'flat' },
            {}
        ],
        { ms: 80, emote: [['surprise', 0, 6]], sfx: { 0: 'squeak' } }
    ),

    // ---------- tricks ----------
    spin: act(
        [
            { sq: 0.8, aL: 'low', aR: 'low', eyes: 'happy' },
            ...SPIN,
            ...SPIN,
            { sq: 0.6, ...HAPPY, aL: 'out', aR: 'out' },
            { ...HAPPY, aL: 'up', aR: 'up' },
            { ...HAPPY, aL: 'up', aR: 'up' },
            {}
        ].map((p, i) => (i && i < 15 ? { ...HAPPY, aL: 'out', aR: 'out', ...p } : p)),
        { ms: 62, sfx: { 1: 'whirl', 15: 'tada' } }
    ),
    juggle: act(
        seq(33, i => {
            const parts = [],
                n = 3,
                flight = 9;
            if (i < 30)
                for (let k = 0; k < n; k++) {
                    const t = (i + (k * flight) / n) % flight,
                        side = Math.floor((i + (k * flight) / n) / flight) % 2 ? 1 : -1,
                        u = t / flight;
                    parts.push([CX - side * 12 + side * 24 * u, 20 - 4 * 19 * u * (1 - u), true]);
                }
            return i < 30
                ? {
                      eyes: 'up',
                      mouth: i % 10 < 5 ? 'grin' : 'o',
                      aL: i % 3 ? 'out' : 'up',
                      aR: i % 3 === 1 ? 'up' : 'out',
                      turn: i % 6 < 3 ? -1 : 1,
                      parts
                  }
                : { ...HAPPY, aL: 'up', aR: 'up' };
        }),
        { ms: 80, sfx: { 0: 'jump', 9: 'jump', 18: 'jump', 30: 'tada' } }
    ),
    flip: act(
        [
            { sq: 0.9, aL: 'low', aR: 'low', eyes: 'happy' },
            { sq: 1, aL: 'low', aR: 'low', eyes: 'happy' },
            ...seq(10, i => ({
                ...HAPPY,
                up: Math.round(4 * 15 * ((i + 1) / 11) * (1 - (i + 1) / 11)),
                rot: Math.round(i * 36),
                legs: 'tuck',
                aL: 'out',
                aR: 'out'
            })),
            { ...HAPPY, sq: 1, aL: 'out', aR: 'out' },
            { ...HAPPY, sq: 0.4, aL: 'up', aR: 'up' },
            { ...HAPPY, aL: 'up', aR: 'up' },
            { ...HAPPY, aL: 'up', aR: 'up' },
            {}
        ],
        { ms: 52, kick: { 12: -80 }, sfx: { 2: 'jump', 12: 'land', 14: 'tada' } }
    ),
    charge: act(
        seq(12, i => ({ sq: 0.5 + i / 24, eyes: 'squint', mouth: 'grin', aL: 'hip', aR: 'hip', lean: i % 2 ? 0.05 : -0.05 })),
        { ms: 60, sfx: { 0: 'charge' } }
    ),
    blast: act(
        [
            { sq: -1, crown: 0, eyes: 'shine', mouth: 'open', aL: 'up', aR: 'up', up: 2 },
            ...rep(9, { sq: -0.3, eyes: 'up', mouth: 'open', aL: 'up', aR: 'up' })
        ],
        { ms: 90, sfx: { 0: 'blast' } }
    ),
    bow: act([
        { ...HAPPY, aL: 'out', aR: 'out' },
        { sq: 0.8, eyes: 'blink', aL: 'hip', aR: 'low' },
        { sq: 1, eyes: 'blink', aL: 'hip', aR: 'low' },
        { sq: 1, eyes: 'blink', aL: 'hip', aR: 'low' },
        { sq: 0.5, eyes: 'happy' },
        { eyes: 'happy' },
        {}
    ]),

    // ---------- what happens in the extension ----------
    adoreScore: act(
        [
            ...hopUp(9, { ...HAPPY, eyes: 'heart' }),
            ...hopUp(11, { ...HAPPY, eyes: 'heart' }),
            ...seq(10, i => ({
                eyes: 'heart',
                mouth: 'open',
                cheeks: true,
                aL: i % 2 ? 'up' : 'w1',
                aR: i % 2 ? 'w1' : 'up',
                sq: i % 2 ? 0.3 : 0
            })),
            {}
        ],
        {
            ms: 78,
            kick: { 6: -60, 14: -90 },
            burst: { 6: ['heart', 5], 14: ['confetti', 26] },
            emote: [['heart', 16, 26]],
            sfx: { 1: 'jump', 9: 'jump', 14: 'tada' }
        }
    ),
    goodScore: act(
        [
            ...hopUp(5),
            ...seq(12, i => ({ ...HAPPY, aL: i % 2 ? 'fwd' : 'out', aR: i % 2 ? 'fwd' : 'out', sq: i % 2 ? 0.3 : 0 })),
            {}
        ],
        {
            ms: 85,
            kick: { 6: -50 },
            emote: [['sparkle', 6, 20]],
            sfx: { 1: 'jump', 8: 'clap', 10: 'clap', 12: 'clap', 14: 'clap' }
        }
    ),
    sosoScore: act(
        [
            { eyes: 'half', mouth: 'flat' },
            ...seq(12, i => ({
                eyes: 'half',
                mouth: 'smirk',
                turn: i % 6 < 3 ? -1 : 1,
                lean: i % 6 < 3 ? 0.06 : -0.06,
                aL: i % 6 < 3 ? 'out' : 'fwd',
                aR: i % 6 < 3 ? 'fwd' : 'out'
            })),
            { eyes: 'up', mouth: 'flat' },
            {}
        ],
        { emote: [['sigh', 1, 12]], sfx: { 0: 'hmm' } }
    ),
    badScore: act(
        [
            { eyes: 'wide', mouth: 'o' },
            { eyes: 'dot', mouth: 'wave' },
            ...rep(6, { aL: 'face', aR: 'face', mouth: 'wave' }),
            ...rep(4, { aL: 'face', aR: 'peek', mouth: 'wave' }),
            ...rep(2, { aL: 'face', aR: 'face', mouth: 'wave' }),
            ...seq(8, i => ({ eyes: 'squint', mouth: 'tongue', turn: i % 2 ? 2 : -2 })),
            { eyes: 'half', mouth: 'flat' },
            { eyes: 'half', mouth: 'flat' },
            {}
        ],
        {
            ms: 105,
            emote: [
                ['sweat', 2, 13],
                ['cloud', 14, 23]
            ],
            sfx: { 0: 'gasp', 14: 'blech' }
        }
    ),
    gotOne: act(hopUp(6), { ms: 85, kick: { 6: -50 }, emote: [['sparkle', 1, 8]], sfx: { 0: 'munch', 1: 'jump' } }),
    gulp: act(
        [
            { mouth: 'bite', eyes: 'happy', sq: -0.6 },
            { mouth: 'bite', eyes: 'happy', sq: 0.8 },
            ...seq(10, i => ({ mouth: i % 2 ? 'chew' : 'flat', eyes: 'happy', cheeks: true, sq: i % 2 ? 0.4 : 0 })),
            { mouth: 'open', eyes: 'shine', sq: -0.5 },
            ...hopUp(6)
        ],
        {
            ms: 90,
            kick: { 1: -60, 19: -60 },
            emote: [['heart', 12, 21]],
            sfx: { 0: 'munch', 3: 'munch', 6: 'munch', 9: 'munch', 13: 'tada' }
        }
    ),
    goodbye: act(
        [
            { eyes: 'up', mouth: 'o' },
            { eyes: 'up', mouth: 'o', aR: 'out' },
            ...seq(9, i => ({ eyes: i < 5 ? 'up' : 'cry', mouth: 'sad', aR: ['up', 'w1', 'w2', 'w1'][i % 4] })),
            ...rep(4, { eyes: 'down', mouth: 'sad', sq: 0.5 }),
            { eyes: 'blink', mouth: 'flat', sq: 0.8 },
            {}
        ],
        { emote: [['broken', 6, 15]], sfx: { 0: 'pop', 7: 'sad' } }
    ),
    triumph: act(
        [
            ...hopUp(8, { ...HAPPY, eyes: 'shine' }),
            { ...HAPPY, aL: 'out', aR: 'out' },
            ...SPIN.map(p => ({ ...HAPPY, aL: 'up', aR: 'up', ...p })),
            ...hopUp(10),
            ...seq(8, i => ({ ...HAPPY, aL: 'up', aR: 'up', sq: i % 2 ? 0.4 : 0 })),
            {}
        ],
        {
            ms: 78,
            kick: { 6: -50, 22: -80 },
            burst: { 6: ['star', 6], 22: ['confetti', 30] },
            emote: [['trophy', 8, 32]],
            sfx: { 0: 'fanfare' }
        }
    ),
    defeat: act(
        [
            { eyes: 'wide', mouth: 'o' },
            { eyes: 'dot', mouth: 'o' },
            ...seq(18, i => ({
                eyes: 'cry',
                mouth: i % 6 < 3 ? 'sad' : 'wave',
                tears: 1 + (i % 3),
                sq: 0.6 + (i % 4 < 2 ? 0.2 : 0),
                aL: 'low',
                aR: 'low'
            })),
            { eyes: 'blink', mouth: 'flat', sq: 0.9 },
            { eyes: 'half', mouth: 'flat' },
            { eyes: 'open', mouth: 'smirk' },
            {}
        ],
        { emote: [['cloud', 2, 20]], sfx: { 0: 'sad' } }
    ),
    caught: act(
        [
            { sq: 1, eyes: 'squint', mouth: 'o', aL: 'up', aR: 'up' },
            { sq: 0.5, eyes: 'up', mouth: 'o', aL: 'up', aR: 'up' },
            ...seq(10, i => ({ ...HAPPY, eyes: 'shine', aL: 'up', aR: 'up', turn: i % 4 < 2 ? -1 : 1, sq: i % 2 ? 0.3 : 0 }))
        ],
        { ms: 100, kick: { 0: -90 }, sfx: { 0: 'land', 2: 'tada' } }
    ),
    oops: act(
        [
            { sq: -0.6, up: 2, eyes: 'wide', mouth: 'o', aL: 'up', aR: 'up' },
            { sq: 0.7, eyes: 'dot', mouth: 'wave' },
            ...seq(9, i => ({ eyes: 'dot', mouth: 'wave', turn: i % 2 ? 1 : -1 })),
            { eyes: 'half', mouth: 'sad' },
            {}
        ],
        { emote: [['cloud', 1, 12]], sfx: { 0: 'gasp' } }
    ),
    unplugged: act(
        seq(24, i => ({
            eyes: i % 12 < 8 ? 'open' : 'down',
            look: [i % 24 < 12 ? -1 : 1, 0],
            mouth: 'wave',
            sq: 0.5,
            lean: i % 2 ? 0.02 : -0.02,
            aL: 'low',
            aR: 'low'
        })),
        { ms: 120, loop: true, emote: [['plug', 0, 24]] }
    ),
    phew: act(
        [
            { eyes: 'shine', mouth: 'o', sq: -0.5 },
            ...rep(4, { eyes: 'blink', mouth: 'smile', sq: 0.7, aR: 'up' }),
            ...hopUp(5),
            {}
        ],
        {
            emote: [
                ['sigh', 1, 5],
                ['sparkle', 6, 13]
            ],
            sfx: { 0: 'hello' }
        }
    ),
    lightsOn: act(
        [
            { eyes: 'squint', mouth: 'wave' },
            { eyes: 'squint', mouth: 'wave' },
            ...rep(4, { aL: 'face', aR: 'face', mouth: 'flat' }),
            ...rep(2, { eyes: 'shades', aR: 'up', mouth: 'smirk' }),
            ...seq(12, i => ({
                eyes: 'shades',
                mouth: i < 4 ? 'smirk' : 'grin',
                turn: i % 6 < 3 ? -1 : 1,
                aL: 'hip',
                aR: 'hip'
            })),
            {}
        ],
        { emote: [['sun', 0, 20]], sfx: { 0: 'gasp', 6: 'tada' } }
    ),
    lightsOff: act(
        [
            { eyes: 'blink', mouth: 'o' },
            ...seq(10, i => ({ eyes: 'shine', mouth: 'o', look: [0, 0], turn: i < 5 ? -1 : 1 })),
            ...IDLE.acts.yawn.f
        ],
        { emote: [['moon', 1, 21]], sfx: { 0: 'hmm', 13: 'yawn' } }
    ),
    seasick: act(
        seq(16, i => ({
            eyes: i < 12 ? 'x' : 'half',
            mouth: 'wave',
            turn: [-1, 0, 1, 0][i % 4],
            lean: [0.1, 0, -0.1, 0][i % 4],
            aL: 'out',
            aR: 'out'
        })),
        { ms: 100, emote: [['dizzy', 0, 13]], sfx: { 0: 'dizzy' } }
    ),
    idea: act(
        [
            { eyes: 'up', mouth: 'flat' },
            { eyes: 'up', mouth: 'flat' },
            { eyes: 'up', mouth: 'flat' },
            { eyes: 'shine', mouth: 'open', sq: -0.7, aR: 'up' },
            ...rep(8, { eyes: 'shine', mouth: 'grin', aR: 'up' }),
            {}
        ],
        { emote: [['bulb', 3, 12]], sfx: { 3: 'hello' } }
    ),

    // ---------- long states ----------
    busy: act(ST[2].f, { loop: true }),
    cinema: act(ST[6].f, { loop: true, sfx: { 24: 'munch' } }),
    lonely: act(ST[3].f, { loop: true }),
    error: act(ST[7].f, { emote: [['cloud', 0, 40]], sfx: { 0: 'sad' } }),

    // ---------- games ----------
    ready: act(
        seq(8, i => ({
            eyes: 'shine',
            mouth: 'open',
            cheeks: true,
            sq: i % 2 ? 0.7 : 0,
            up: i % 4 === 2 ? 1 : 0,
            aL: i % 2 ? 'low' : 'out',
            aR: i % 2 ? 'low' : 'out'
        })),
        { ms: 110, loop: true }
    ),
    kickBall: act(
        [
            { sq: 0.5, legs: [2, 1], turn: -1, aL: 'out', aR: 'out' },
            { sq: -0.3, legs: [2, 3], turn: 1, aL: 'out', aR: 'low', mouth: 'open' },
            { mouth: 'open', eyes: 'shine' },
            {}
        ],
        { ms: 90, sfx: { 1: 'kick' } }
    ),
    pickUp: act(
        [
            { sq: 1, eyes: 'down', mouth: 'flat', aL: 'low', aR: 'low' },
            { sq: 0.7, eyes: 'happy', aL: 'out', aR: 'out' },
            { sq: -0.4, eyes: 'happy', mouth: 'open', aL: 'up', aR: 'up' }
        ],
        { ms: 90, sfx: { 2: 'pop' } }
    ),
    gape: act([{ mouth: 'bite', eyes: 'up', aL: 'out', aR: 'out', sq: -0.3 }], { loop: true }),
    chomp: act(
        [
            { mouth: 'bite', eyes: 'happy', sq: 0.8 },
            { mouth: 'chew', eyes: 'happy', cheeks: true, sq: 0.4 },
            { mouth: 'flat', eyes: 'happy', cheeks: true }
        ],
        { ms: 70, sfx: { 0: 'munch' } }
    ),
    missed: act(
        [
            { sq: 0.9, eyes: 'squint', mouth: 'flat' },
            { eyes: 'down', mouth: 'sad' },
            { eyes: 'down', mouth: 'sad' }
        ],
        { ms: 110, sfx: { 0: 'miss' } }
    ),
    count: act(
        seq(10, i => ({ aL: 'face', aR: 'face', mouth: i % 4 < 2 ? 'smile' : 'o', sq: i % 4 < 2 ? 0.3 : 0 })),
        { ms: 130 }
    ),
    found: act(
        [
            { sq: -0.9, up: 3, eyes: 'dot', mouth: 'o', aL: 'up', aR: 'up', legs: 'tuck' },
            { sq: 0.9, eyes: 'wide', mouth: 'o', aL: 'out', aR: 'out' },
            ...hopUp(6),
            ...hopUp(6)
        ],
        {
            ms: 82,
            emote: [
                ['surprise', 0, 3],
                ['heart', 6, 18]
            ],
            sfx: { 0: 'squeak', 3: 'giggle' },
            burst: { 8: ['star', 5] }
        }
    ),
    giggle: act(
        seq(8, i => ({ eyes: 'squint', mouth: 'open', cheeks: true, sq: i % 2 ? 0.6 : 0, up: i % 2 })),
        { ms: 85, sfx: { 0: 'giggle' }, burst: { 1: ['kernel', 1] } }
    )
};

// What he does by himself on the ground, with how often; and what a double click may show at each level.
export const IDLE_ACTS = {
    look: 3,
    pop: 2,
    snack: 2,
    hum: 1.5,
    yawn: 0.8,
    hop: 1,
    tap: 0.8,
    doze: 0.6,
    scratch: 1,
    sneeze: 0.8,
    dance: 0.8,
    peekaboo: 0.7
};
export const SIT_ACTS = { sitHum: 2, sitLook: 3, snack: 2, pop: 1, yawn: 0.6 };
export const TRICKS = [
    { id: 'bow', level: 1 },
    { id: 'spin', level: 2 },
    { id: 'juggle', level: 4 },
    { id: 'flip', level: 6 },
    { id: 'fountain', level: 8 },
    { id: 'dance', level: 9 }
];
export const moveMs = m => m.f.length * m.ms;
export { fly };
