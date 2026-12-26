// What a person chose for Popcorn in Settings, kept in localStorage of the extension: other tabs hear a change through the
// `storage` event, the tab itself through the `mascot:signal` of type `settings`.
const SWITCH = 'movieExtension.mascot'; // 'on' while he is switched on; Navigation.js reads it before loading him
const OPTIONS = 'movieExtension.mascotOptions';
const FRIEND = 'movieExtension.mascotFriend';
/** size: CSS pixels in one cell of his picture (32, 64 or 96 px tall on the page). */
const DEFAULTS = { size: 2, calm: false, sound: false };

/** One plain object under a key; an unreadable or missing one is empty. */
export function kept(key, storage = localStorage) {
    return {
        read() {
            try {
                return JSON.parse(storage.getItem(key)) || {};
            } catch {
                return {};
            }
        },
        write(value) {
            try {
                storage.setItem(key, JSON.stringify(value));
            } catch {
                /* no room or no storage: it lives until the page is left */
            }
        }
    };
}

/** His friendship and records: only on this computer. */
export const friendStore = () => kept(FRIEND);
export const isMascotKey = key => key === null || [SWITCH, OPTIONS, FRIEND].includes(key);

export function mascotOn() {
    try {
        return localStorage.getItem(SWITCH) === 'on';
    } catch {
        return false;
    }
}

export function mascotOptions() {
    const { size, calm, sound } = { ...DEFAULTS, ...kept(OPTIONS).read() };
    return { size: [1, 2, 3].includes(size) ? size : DEFAULTS.size, calm: calm === true, sound: sound === true };
}

const tell = () => document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type: 'settings' } }));

export function switchMascot(on) {
    try {
        localStorage.setItem(SWITCH, on ? 'on' : 'off');
    } catch {
        /* storage off: nothing to keep */
    }
    tell();
}

export function changeMascot(patch) {
    kept(OPTIONS).write({ ...mascotOptions(), ...patch });
    tell();
}

/** As a new install has it: switched off, the usual size. The friendship stays: it is not a setting. */
export function resetMascot() {
    kept(OPTIONS).write(DEFAULTS);
    switchMascot(false);
}
