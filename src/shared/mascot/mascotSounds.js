// Popcorn's voice: short quiet sounds made on the spot with Web Audio, no files. Off until switched on.
// Each sound is a list of notes: [start s, frequency Hz or [from, to], length s, wave, volume]; 'noise' is a puff of air.
const NOTES = {
    pop: [[0, [320, 900], 0.05, 'triangle', 0.5]],
    munch: [
        [0, [900, 500], 0.04, 'noise', 0.4],
        [0.05, [700, 420], 0.05, 'noise', 0.35]
    ],
    jump: [[0, [300, 620], 0.1, 'square', 0.16]],
    land: [[0, [210, 90], 0.07, 'triangle', 0.5]],
    bump: [[0, [260, 110], 0.09, 'square', 0.2]],
    crash: [
        [0, [900, 200], 0.22, 'noise', 0.6],
        [0, [160, 50], 0.2, 'triangle', 0.6]
    ],
    spill: [
        [0, [700, 1200], 0.04, 'triangle', 0.25],
        [0.05, [900, 1400], 0.04, 'triangle', 0.2]
    ],
    squeak: [[0, [700, 1500], 0.09, 'square', 0.15]],
    spring: [
        [0, [160, 720], 0.2, 'triangle', 0.45],
        [0.05, [240, 900], 0.18, 'sine', 0.25]
    ],
    open: [[0, [500, 1500], 0.12, 'noise', 0.35]],
    ignite: [[0, [300, 1600], 0.5, 'noise', 0.35]],
    kick: [[0, [240, 120], 0.06, 'square', 0.25]],
    bounce: [[0, [330, 180], 0.06, 'triangle', 0.4]],
    giggle: [
        [0, [880, 1040], 0.06, 'square', 0.12],
        [0.09, [990, 1170], 0.06, 'square', 0.12],
        [0.18, [880, 1180], 0.08, 'square', 0.12]
    ],
    hello: [
        [0, 660, 0.08, 'square', 0.12],
        [0.1, 880, 0.12, 'square', 0.12]
    ],
    love: [
        [0, 784, 0.1, 'sine', 0.3],
        [0.1, 988, 0.1, 'sine', 0.3],
        [0.2, 1175, 0.18, 'sine', 0.3]
    ],
    purr: [
        [0, [85, 95], 0.16, 'sawtooth', 0.14],
        [0.19, [95, 85], 0.16, 'sawtooth', 0.14]
    ],
    grumble: [
        [0, [170, 120], 0.12, 'sawtooth', 0.14],
        [0.14, [150, 100], 0.16, 'sawtooth', 0.14]
    ],
    dizzy: [
        [0, [700, 400], 0.18, 'sine', 0.25],
        [0.18, [600, 330], 0.18, 'sine', 0.22],
        [0.36, [500, 260], 0.22, 'sine', 0.2]
    ],
    yawn: [
        [0, [420, 620], 0.3, 'sine', 0.2],
        [0.3, [620, 240], 0.45, 'sine', 0.2]
    ],
    inhale: [[0, [600, 1400], 0.4, 'noise', 0.12]],
    sneeze: [
        [0, [2400, 700], 0.14, 'noise', 0.6],
        [0, [760, 300], 0.1, 'square', 0.14]
    ],
    whirl: [[0, [300, 1300], 0.5, 'sine', 0.2]],
    tada: [
        [0, 659, 0.08, 'square', 0.12],
        [0.09, 880, 0.2, 'square', 0.13]
    ],
    charge: [[0, [140, 640], 0.7, 'sawtooth', 0.12]],
    blast: [
        [0, [1500, 200], 0.35, 'noise', 0.6],
        [0, [260, 1200], 0.25, 'triangle', 0.4]
    ],
    clap: [[0, [1700, 1000], 0.035, 'noise', 0.45]],
    hmm: [
        [0, [260, 230], 0.12, 'triangle', 0.35],
        [0.15, [220, 250], 0.16, 'triangle', 0.35]
    ],
    gasp: [
        [0, [500, 1100], 0.1, 'noise', 0.3],
        [0, [500, 760], 0.09, 'square', 0.1]
    ],
    blech: [[0, [300, 150], 0.2, 'sawtooth', 0.15]],
    sad: [
        [0, 494, 0.14, 'triangle', 0.35],
        [0.16, 440, 0.14, 'triangle', 0.35],
        [0.32, [392, 330], 0.32, 'triangle', 0.35]
    ],
    miss: [[0, [320, 170], 0.16, 'triangle', 0.35]],
    gold: [
        [0, 988, 0.07, 'square', 0.13],
        [0.07, 1319, 0.2, 'square', 0.13]
    ],
    fanfare: [
        [0, 523, 0.09, 'square', 0.13],
        [0.1, 659, 0.09, 'square', 0.13],
        [0.2, 784, 0.09, 'square', 0.13],
        [0.3, 1047, 0.28, 'square', 0.14]
    ],
    tune: [
        [0, 523, 0.11, 'triangle', 0.3],
        [0.26, 659, 0.11, 'triangle', 0.3],
        [0.52, 784, 0.11, 'triangle', 0.3],
        [0.78, 659, 0.11, 'triangle', 0.3],
        [1.04, 698, 0.11, 'triangle', 0.3],
        [1.3, 880, 0.11, 'triangle', 0.3],
        [1.56, 784, 0.2, 'triangle', 0.3]
    ],
    tick: [[0, 1200, 0.03, 'square', 0.08]]
};

export function createSounds(isOn, volume = 0.16) {
    let ac = null,
        out = null,
        air = null,
        quiet = 0;
    const last = {};
    function ready() {
        if (!ac) {
            ac = new AudioContext();
            out = ac.createGain();
            out.gain.value = volume;
            out.connect(ac.destination);
            air = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
            const d = air.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        // Before the first press on the page Chrome keeps the sound suspended: nothing plays, nothing waits.
        if (!navigator.userActivation.hasBeenActive) return false;
        if (ac.state === 'suspended') void ac.resume();
        clearTimeout(quiet);
        quiet = setTimeout(() => void ac?.suspend(), 4000); // a silent sound engine still costs the processor
        return true;
    }
    const play = name => {
        if (!isOn() || document.hidden || !NOTES[name]) return;
        const now = performance.now();
        if (now - (last[name] || 0) < 45) return;
        last[name] = now;
        if (!ready()) return;
        for (const [at, f, len, wave, vol] of NOTES[name]) {
            const t = ac.currentTime + at,
                g = ac.createGain(),
                [a, b] = Array.isArray(f) ? f : [f, f];
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(vol, t + 0.006);
            g.gain.exponentialRampToValueAtTime(0.001, t + len);
            g.connect(out);
            if (wave === 'noise') {
                const n = ac.createBufferSource(),
                    q = ac.createBiquadFilter();
                n.buffer = air;
                q.type = 'bandpass';
                q.Q.value = 1.2;
                q.frequency.setValueAtTime(a, t);
                q.frequency.exponentialRampToValueAtTime(b, t + len);
                n.connect(q).connect(g);
                n.start(t, Math.random() * 0.5, len + 0.02);
            } else {
                const o = ac.createOscillator();
                o.type = wave;
                o.frequency.setValueAtTime(a, t);
                if (b !== a) o.frequency.exponentialRampToValueAtTime(b, t + len);
                o.connect(g);
                o.start(t);
                o.stop(t + len + 0.02);
            }
        }
    };
    play.close = () => {
        clearTimeout(quiet);
        void ac?.close();
        ac = null;
    };
    return play;
}
