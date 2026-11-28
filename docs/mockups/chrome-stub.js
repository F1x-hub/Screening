// Mock-up only: the smallest chrome.* surface the real Navigation needs outside the extension.
// Paths resolve from the repository root, so the mock-up must be served over HTTP from there.
// ?nav=full (default) is the busiest bar: signed in, radio, games and downloads on.
// ?nav=plain is signed in with none of them; ?nav=guest is a guest.
(() => {
    const root = new URL('../../', document.currentScript.src).href;
    const mode = new URLSearchParams(location.search).get('nav') || 'full';
    const user = { uid: 'mock', displayName: 'Александр Константинов', photoURL: null };
    const store = { language: 'ru' };
    if (mode !== 'guest') {
        Object.assign(store, {
            isAuthenticated: true,
            authTimestamp: Date.now(),
            user,
            userDisplayCache: { uid: 'mock', displayName: user.displayName, photoURL: null },
        });
    }
    if (mode === 'full') {
        Object.assign(store, {
            showGames: true,
            showAnimeRadio: true,
            mediaPlayerEnabled: true,
            mediaplayer_setup_v1: { enabled: true, status: 'ready', installPath: 'C:\\MediaPlayer' },
        });
    }
    const noop = () => {};
    // Navigation asks this for the signed-in user; without it a page falls back to the guest bar.
    window.firebaseManager = {
        isInitialized: true,
        getCurrentUser: () => (mode === 'guest' ? null : user),
        isAuthenticated: () => mode !== 'guest',
        getFirestore: () => null,
        db: null,
    };
    const get = (keys, cb) => {
        const out = {};
        const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || {});
        list.forEach(k => { if (k in store) out[k] = store[k]; });
        if (typeof cb === 'function') { cb(out); return undefined; }
        return Promise.resolve(out);
    };
    // Writes reach onChanged listeners, as in the extension (as 'local' changes).
    const listeners = [];
    const set = (o, cb) => {
        const changes = {};
        Object.entries(o).forEach(([k, v]) => { changes[k] = { oldValue: store[k], newValue: v }; store[k] = v; });
        setTimeout(() => listeners.forEach(l => l(changes, 'local')));
        cb?.();
        return Promise.resolve();
    };
    const area = { get, set, remove: (k, cb) => { cb?.(); return Promise.resolve(); } };
    window.chrome = {
        runtime: {
            getURL: p => root + String(p).replace(/^\//, ''),
            sendMessage: () => Promise.resolve({}),
            onMessage: { addListener: noop },
            lastError: undefined,
        },
        storage: { local: area, sync: area, session: area, onChanged: { addListener: l => listeners.push(l) } },
    };
})();
