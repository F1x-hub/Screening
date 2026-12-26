// Popcorn, the mascot, on the pages of the extension. Off until switched on in Settings: Navigation.js loads this module
// only then. The engine (mascotEngine.js) knows nothing of the extension; here it gets the page's bar and cards, the
// person's choices, and what happens. Pages and services tell it with a document event:
//   document.dispatchEvent(new CustomEvent('mascot:signal', { detail: { type, ... } }))
//     rated { score }, added, removed, achievement, won, lost, downloaded, error    something happened
//     loading { on }, player { on }                                                something lasts
//     settings                                                                     the switch or an option changed here
import { createMascot } from './mascotEngine.js';
import { friendStore, isMascotKey, kept, mascotOn, mascotOptions } from './mascotOptions.js';
import { i18n } from '../i18n/I18n.js';

// The cards whose upper edge he can stand on and hide behind.
const PERCHES = [
    '.movie-card-component .mc-poster-container', '.md-rail-card', '.actor-card', '.user-rating-card', '.torrent-source-card',
    '.featured-card', '.home-panel', '.option-tile', '.bm-card', '.bo-card', '.news-panel', '.dl-tile', '.dl-row', '.settings-section', '.pool-card',
    '.random-panel', '.ach-card', '.recent-rating-card', '.games-page-card', '.search-result-item'
].join();
// Pages where he keeps to the bar: a broadcast and the boards of games need the whole screen for themselves.
const QUIET_PAGE = /\/pages\/(live|games|chess|battleship)\//;
const LOADING_MS = 15000; // a page that shows its loader and never says it is done does not keep him waiting

let popcorn = null,
    heard = false,
    page = null,
    loadingOff = 0,
    fedAt = -Infinity;

/** Puts him on the page if he is switched on; greet: he has just been switched on. Returns the engine, or null. */
export function mountMascot({ greet = false } = {}) {
    if (!heard) {
        heard = true;
        addEventListener('storage', e => {
            if (!isMascotKey(e.key)) return;
            popcorn?.friend.sync();
            apply();
        });
        document.addEventListener('mascot:signal', e => onSignal(e.detail || {}));
    }
    return apply(greet);
}

function onSignal({ type, on, ...data }) {
    if (type === 'settings') {
        apply(true);
        return;
    }
    if (!popcorn) return;
    if (type === 'loading') {
        clearTimeout(loadingOff);
        popcorn.flag('loading', !!on);
        if (on) loadingOff = setTimeout(() => popcorn?.flag('loading', false), LOADING_MS);
    } else if (type === 'player') popcorn.flag('player', on ? playerWindow() : null);
    else if (type === 'added') {
        // He has already eaten a card that was dropped on him.
        if (performance.now() - fedAt < 15000) fedAt = -Infinity;
        else popcorn.signal('added', { el: document.activeElement?.closest('button, a, input') });
    } else popcorn.signal(type, data);
}

const playerWindow = () => document.querySelector('#videoPlayerModal .video-modal') || document.body;

function options() {
    const chosen = mascotOptions();
    return { ...chosen, calm: chosen.calm || QUIET_PAGE.test(location.pathname) };
}

function apply(greet = false) {
    if (!mascotOn()) {
        page?.abort();
        clearTimeout(loadingOff);
        popcorn?.destroy();
        popcorn = page = null;
        return null;
    }
    if (popcorn) {
        popcorn.set(options());
        return popcorn;
    }
    const root = document.documentElement,
        header = document.querySelector('.nav-header'),
        logo = document.getElementById('navLogo');
    if (!header || !logo) return null;
    if (!document.querySelector('link[data-mascot-style]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.dataset.mascotStyle = '';
        link.href = chrome.runtime.getURL('src/shared/styles/mascot.css');
        document.head.appendChild(link);
    }
    popcorn = createMascot({
        place: { header, logo, menu: document.getElementById('navMenu'), perches: PERCHES },
        options: { ...options(), newYear: () => root.classList.contains('season-newyear') },
        i18n,
        store: friendStore(),
        session: kept('mascotPlace', sessionStorage),
        cardOf,
        onCard
    });
    page = new AbortController();
    const light = () => root.classList.contains('light-theme');
    popcorn.theme(light(), false);
    watch(root, { attributes: true, attributeFilter: ['class'] }, () => popcorn.theme(light()));
    watchEmpty();
    if (document.body.classList.contains('player-modal-open')) popcorn.flag('player', playerWindow());
    void hello(greet);
    return popcorn;
}

/** Once in a browser session, and whenever he is switched on. */
async function hello(greet) {
    const { mascotHello } = await chrome.storage.session.get('mascotHello');
    if (mascotHello && !greet) return;
    await chrome.storage.session.set({ mascotHello: true });
    popcorn?.signal('hello');
}

function watch(target, what, run) {
    const observer = new MutationObserver(run);
    observer.observe(target, what);
    page.signal.addEventListener('abort', () => observer.disconnect());
}

// An empty list: pages mark their main empty state with data-mascot-empty (Ratings, Bookmarks, a search that found
// nothing), and he is sad while one is on screen. His own canvases move every frame: those changes are skipped first.
function watchEmpty() {
    let pending = 0;
    const own = node => node.closest?.('body > [class^="mascot-"]');
    const check = () => {
        pending = 0;
        popcorn?.flag('empty', [...document.querySelectorAll('[data-mascot-empty]')].some(e => e.checkVisibility()));
    };
    watch(
        document.body,
        { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'hidden', 'class'] },
        records => {
            if (!pending && !records.every(r => own(r.target))) pending = setTimeout(check, 200);
        }
    );
    check();
}

// ---------- a film card dropped on him goes to «Plan to watch» ----------

/** The film card a drag started on, if the page can put its film into a list (such cards have the menu). */
function cardOf(target, transfer) {
    const card = target.parentElement?.closest('.movie-card-component:not(.mc-is-loading)');
    if (!card?.querySelector('.mc-menu-btn')) return null;
    const poster = card.querySelector('img.mc-poster');
    // A link is dragged as its text: the film's poster says more.
    if (poster?.complete && poster.naturalWidth) {
        const picture = document.createElement('canvas'),
            [w, h] = [80, 120],
            scale = devicePixelRatio;
        picture.className = 'mascot-poster';
        picture.width = w * scale;
        picture.height = h * scale;
        const g = picture.getContext('2d');
        g.beginPath();
        g.roundRect(0, 0, picture.width, picture.height, 8 * scale);
        g.clip();
        g.drawImage(poster, 0, 0, picture.width, picture.height);
        document.body.appendChild(picture);
        transfer.setDragImage(picture, w / 2, h / 2);
        setTimeout(() => picture.remove());
    }
    return card;
}

/** MovieCardActions of the page does the rest: the status, the toast with its undo, a guest's invitation to sign in. */
function onCard(card) {
    fedAt = performance.now();
    card.dispatchEvent(new CustomEvent('mc-drop', { bubbles: true }));
}
