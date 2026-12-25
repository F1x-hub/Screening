// The navigation bar: one set of controls when a page creates Navigation twice (Home does),
// the open page marked with aria-current, «Афиша» and «Моё» with their menus, the radio's
// on/off reaching an open page, and the CSS rules that keep the right side's lines and the
// phone layout in shape.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/shared/components/Navigation.js'), 'utf8');
const utils = fs.readFileSync(path.join(root, 'src/shared/utils/Utils.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/shared/styles/navigation.css'), 'utf8');

async function createWindow({ phone = false, store = {} } = {}) {
    const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
        url: 'chrome-extension://test/src/pages/home/home.html',
        runScripts: 'outside-only',
        pretendToBeVisual: true,
    });
    const { window } = dom;
    const data = { showGames: true, showAnimeRadio: true, ...store };
    const listeners = [];
    const get = (keys, callback) => {
        const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || {});
        const out = {};
        list.forEach(key => { if (key in data) out[key] = data[key]; });
        if (typeof callback === 'function') { callback(out); return undefined; }
        return Promise.resolve(out);
    };
    const set = (values, callback) => {
        const changes = {};
        Object.entries(values).forEach(([key, value]) => {
            changes[key] = { oldValue: data[key], newValue: value };
            data[key] = value;
        });
        listeners.forEach(listener => listener(changes, 'local'));
        callback?.();
        return Promise.resolve();
    };
    const area = { get, set, remove: (keys, callback) => { callback?.(); return Promise.resolve(); } };
    window.chrome = {
        runtime: {
            getURL: p => `chrome-extension://test/${String(p).replace(/^\//, '')}`,
            sendMessage: () => Promise.resolve({}),
            onMessage: { addListener() {} },
        },
        storage: { local: area, sync: area, session: area, onChanged: { addListener: listener => listeners.push(listener) } },
    };
    window.matchMedia = query => ({
        matches: phone && /max-width:\s*(?:640|1024)px/.test(query),
        addEventListener() {},
        removeEventListener() {},
    });
    window.console.warn = () => {};
    window.console.error = () => {};
    // Loaded after DOMContentLoaded, so its auto-init stays out: each test makes the instances it means.
    if (window.document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve));
    window.eval(utils);
    window.eval(source);
    return window;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 60));

async function waitForBar(window) {
    for (let i = 0; i < 50 && !window.document.querySelector('.nav-header'); i++) await settle();
    await settle();
}

async function run() {
    // Home creates Navigation twice: the bar is drawn once, the same singleton is reused, and the burger opens on one click.
    {
        const window = await createWindow({ phone: true });
        const first = new window.Navigation('');
        const second = new window.Navigation('home');
        assert.equal(second, first, 'second Navigation construction reuses the existing singleton');
        assert.equal(first.currentPage, 'home', 'reused singleton adopts the explicit page name');
        await waitForBar(window);
        assert.equal(window.document.querySelectorAll('.nav-header').length, 1, 'one bar for two instances');
        // Evaluating NewsFeedService.js twice must never throw Identifier already declared.
        const newsServiceSource = fs.readFileSync(path.join(root, 'src/shared/services/NewsFeedService.js'), 'utf8');
        window.eval(newsServiceSource);
        window.eval(newsServiceSource);
        assert.equal(typeof window.NewsFeedService, 'function', 'NewsFeedService survives duplicate script loads');
        const toggle = window.document.getElementById('navMobileToggle');
        const menu = window.document.getElementById('navMenu');
        toggle.click();
        assert.equal(menu.classList.contains('active'), true, 'the burger opens with two instances on the page');
        assert.equal(toggle.getAttribute('aria-expanded'), 'true');
        toggle.click();
        assert.equal(menu.classList.contains('active'), false, 'and closes on the next click');
        window.document.getElementById('navMineBtn').click();
        assert.equal(window.document.getElementById('navMineMenu').classList.contains('active'), true, '«Моё» opens on one click too');
    }

    // «Сообщить об ошибке» in the account menu: the menu closes, and the window finds the focus on its button.
    {
        const window = await createWindow();
        const nav = new window.Navigation('home');
        await waitForBar(window);
        const doc = window.document;
        const menu = doc.getElementById('navUserDropdown');
        let focused = null;
        nav.openReport = () => { focused = doc.activeElement.id; };
        doc.getElementById('navUserProfile').style.display = 'block';
        doc.getElementById('navUserTrigger').click();
        assert.equal(menu.classList.contains('active'), true);
        doc.getElementById('navDropdownReport').click();
        assert.equal(menu.classList.contains('active'), false);
        assert.equal(focused, 'navUserTrigger');
    }

    // «Афиша»: always there on wider screens with «Эфир» and «Прокат», marked when one is open.
    {
        const window = await createWindow();
        const nav = new window.Navigation('ratings');
        await waitForBar(window);
        const doc = window.document;
        const moreBtn = doc.getElementById('navMoreBtn');
        assert.equal(doc.getElementById('navMoreItem').hidden, false, '«Афиша» shows without any overflow');
        assert.match(moreBtn.textContent, /Афиша/);
        const rows = () => [...doc.querySelectorAll('#navMoreMenu [data-page]')].map(row => row.dataset.page);
        assert.deepEqual(rows(), ['live', 'box-office', 'news'], 'its menu holds «Эфир», «Прокат» and «Новости»');
        assert.equal(moreBtn.classList.contains('active'), false);
        nav.setActivePage('live');
        assert.equal(moreBtn.classList.contains('active'), true, '«Афиша» is marked while «Эфир» is open');
        assert.equal(doc.querySelector('#navMoreMenu [data-page="live"]').getAttribute('aria-current'), 'page');
        assert.deepEqual([...doc.querySelectorAll('#navMenu [data-nav-section]')].map(item => item.querySelector('a').dataset.page),
            ['random', 'ratings'], 'only «Случайный» and «Оценённые» stand in the bar');
    }

    // Phones keep the burger as it was: every section is a row, «Афиша» is not there.
    {
        const window = await createWindow({ phone: true });
        new window.Navigation('');
        await waitForBar(window);
        assert.equal(window.document.getElementById('navMoreItem').hidden, true);
        assert.ok(window.document.querySelector('#navMenu .nav-item--afisha #navLive'), '«Эфир» is a row of the burger menu');
    }

    // «Моё»: one button for bookmarks, calendar and downloads; counts by the rows, one dot on the button.
    {
        const window = await createWindow();
        const nav = new window.Navigation('');
        await waitForBar(window);
        const doc = window.document;
        const button = doc.getElementById('navMineBtn');
        const menu = doc.getElementById('navMineMenu');
        const dot = doc.getElementById('navMineDot');
        assert.equal(button.hasAttribute('aria-haspopup'), false, '«Моё» holds links, not a menu');
        assert.match(button.textContent, /Моё/);
        assert.deepEqual([...menu.querySelectorAll('[data-page]')].map(row => row.dataset.page), ['bookmarks', 'calendar', 'downloads']);
        const downloads = () => ['navDownloadsBtn', 'navMenuDownloads'].map(id => doc.getElementById(id).style.display);
        assert.deepEqual(downloads(), ['none', 'none'], 'downloads only once MediaPlayer is set up');
        const setUp = enabled => {
            window.chrome.storage.local.set({ mediaPlayerEnabled: enabled, [window.Navigation.MEDIA_PLAYER_SETUP_KEY]: { enabled, status: 'ready' } });
            return settle();
        };
        await setUp(true);
        assert.deepEqual(downloads(), ['flex', 'flex'], 'the row and its copy in the phone menu follow the setup');
        await setUp(false);
        assert.deepEqual(downloads(), ['none', 'none']);
        assert.equal(menu.hasAttribute('inert'), true, 'a closed menu is out of the tab order');

        button.click();
        assert.equal(menu.classList.contains('active'), true);
        assert.equal(button.getAttribute('aria-expanded'), 'true');
        doc.getElementById('navCalendarBtn').focus();
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(menu.classList.contains('active'), false, 'Escape closes it');
        assert.equal(doc.activeElement, button, 'and takes focus back to its button');
        button.click();
        doc.body.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
        assert.equal(menu.classList.contains('active'), false, 'a click outside closes it');
        button.click();
        doc.getElementById('navMoreBtn').click();
        assert.equal(menu.classList.contains('active'), false, 'opening «Афиша» closes «Моё»');

        assert.equal(dot.hidden, true, 'no dot while nothing is new');
        nav.setCalendarCount(2);
        const slots = [...doc.querySelectorAll('[data-calendar-count]')];
        assert.deepEqual(slots.map(slot => slot.closest('[data-page]').dataset.page), ['calendar', 'calendar'], 'the row and its copy in the phone menu');
        assert.ok(slots.every(slot => !slot.hidden && slot.textContent === '2'), 'the count sits by its row');
        assert.equal(dot.hidden, false, 'one dot on the button');
        nav.setCalendarCount(0);
        assert.ok(dot.hidden && slots.every(slot => slot.hidden));

        nav.setActivePage('bookmarks');
        assert.equal(button.classList.contains('active'), true, '«Моё» is marked while one of its pages is open');
        assert.equal(doc.getElementById('navBookmarksBtn').getAttribute('aria-current'), 'page');
        nav.setActivePage('ratings');
        assert.equal(button.classList.contains('active'), false);
    }

    // The open page is marked for screen readers, in the bar and in the phone menu.
    {
        const window = await createWindow();
        const nav = new window.Navigation('ratings');
        await waitForBar(window);
        nav.setActivePage('bookmarks');
        const current = [...window.document.querySelectorAll('[aria-current="page"]')];
        assert.ok(current.length >= 2, 'the bookmarks icon and its row in the phone menu are current');
        assert.ok(current.every(link => link.dataset.page === 'bookmarks'), 'only the open page is current');
        assert.equal(window.document.getElementById('navRatings').hasAttribute('aria-current'), false, 'the previous page is no longer current');
        nav.setActivePage('box-office');
        assert.equal(window.document.getElementById('navBoxOffice').getAttribute('aria-current'), 'page');
    }

    // Menu semantics: «Афиша» and the radio are disclosures; the stations are toggle buttons.
    {
        const window = await createWindow();
        new window.Navigation('');
        await waitForBar(window);
        const doc = window.document;
        assert.equal(doc.getElementById('navMoreBtn').hasAttribute('aria-haspopup'), false, '«Афиша» holds links, not a menu');
        assert.equal(doc.getElementById('navRadioToggle').hasAttribute('aria-haspopup'), false);
        assert.notEqual(doc.getElementById('navRadioPanel').getAttribute('role'), 'dialog', 'focus does not move into the radio panel');
        assert.ok(doc.getElementById('volumeSlider').getAttribute('aria-label'), 'the volume slider has a name');
        assert.ok(doc.getElementById('radioPlayBtn').getAttribute('aria-label'), 'Play has a name');
        await settle();
        const pressed = [...doc.querySelectorAll('[data-radio-source]')].map(button => button.getAttribute('aria-pressed'));
        assert.deepEqual(pressed, ['true', 'false'], 'the chosen station is pressed');

        // Turning the radio off in Settings reaches an open page and closes its panel.
        doc.getElementById('navRadioToggle').click();
        assert.equal(doc.getElementById('navRadioPanel').classList.contains('active'), true);
        await window.chrome.storage.local.set({ showAnimeRadio: false });
        assert.equal(doc.getElementById('navigationLeft').style.display, 'none', 'the radio hides without a reload');
        assert.equal(doc.getElementById('navRadioPanel').classList.contains('active'), false, 'its panel closes');
    }

    // The browser opens the bar's links itself, so Ctrl+click, the middle button and a press that slides
    // off the link do what they do everywhere; the buttons answer to a click, the keyboard's included.
    {
        const window = await createWindow();
        const nav = new window.Navigation('ratings');
        await waitForBar(window);
        const doc = window.document;
        const links = [...doc.querySelectorAll('.nav-header a')].filter(link => link.id !== 'navDropdownYearReview');
        assert.ok(links.length >= 12);
        const left = [];
        window.addEventListener('click', event => { left.push(event.defaultPrevented); event.preventDefault(); });
        for (const link of links) {
            assert.match(link.getAttribute('href'), /^chrome-extension:/, 'a real address');
            assert.equal(link.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })), true, 'a press alone opens nothing');
            link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
        }
        assert.deepEqual(left, links.map(() => false), 'a click is left to the browser');

        const mine = doc.getElementById('navMineMenu');
        doc.getElementById('navMineBtn').click();
        assert.equal(mine.classList.contains('active'), true);
        doc.getElementById('navCalendarBtn').click();
        assert.equal(mine.classList.contains('active'), false, 'the menu closes behind a chosen link');

        let asked = 0;
        nav.handleSignIn = () => { asked++; };
        const signIn = doc.getElementById('navSignInBtn');
        signIn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
        assert.equal(asked, 0);
        signIn.click();
        assert.equal(asked, 1);

        const play = doc.getElementById('radioPlayBtn');
        const stop = doc.getElementById('radioStopBtn');
        doc.getElementById('navRadioPanel').inert = false;
        play.focus();
        play.click();
        assert.equal(play.style.display, 'none');
        assert.equal(doc.activeElement, stop, 'the keyboard stays on the button that took its place');
        stop.click();
        assert.equal(doc.activeElement, play);

        const mute = doc.getElementById('volumeIcon');
        assert.equal(mute.tagName, 'BUTTON', 'the speaker is reached with Tab');
        assert.ok(mute.getAttribute('aria-label'));
    }

    // CSS: the lines and the phone layout.
    {
        assert.match(css, /\.nav-group::before,\s*\.nav-user::before\s*\{/, 'search | «Моё» | radio and games | account: a line before each group');
        assert.match(css, /\.nav-item--afisha \{\s*display: none;/, '«Эфир» and «Прокат» stand only in «Афиша» on wider screens');
        assert.match(css, /\.nav-mine-dot \{[^}]*border-radius: var\(--radius-xs\)/, 'the dot is a rounded square, not a circle');
        const phone = css.slice(css.indexOf('@media (max-width: 640px) {\n    /* Phones: logo on the left'));
        assert.ok(phone.length > 0, 'the phone block is present');
        assert.match(phone, /\.nav-item--afisha \{\s*display: block;/, 'phones list them in the burger menu');
        assert.match(phone, /\.nav-group--play:not\(:has\(> #navigationLeft:not\(\[style\*="display: none"\]\)\)\)\s*\{\s*display: none;/,
            'on phones games live in the burger, so without the radio the group and its line hide');
        assert.match(css, /\.nav-radio-panel \{[^}]*max-inline-size: calc\(100vw - 32px\)/, 'the radio panel never runs off the screen');
        assert.match(css, /@media \(width < 640px\) \{[\s\S]*?\.nav-radio-panel \{[^}]*position-anchor: --nav-radio-toggle/, 'narrow windows anchor the panel to its button across the bar');
        assert.doesNotMatch(css, /\.nav-link:focus\s*[,{]/, 'focus rings are for keyboard focus only');
    }

    console.log('Navigation bar tests passed: one set of controls for two instances, aria-current, «Афиша», «Моё» with its counts and dot, menu semantics, live radio toggle, CSS lines and phone layout.');
}

run().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
