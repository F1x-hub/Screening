const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

function createStorage() {
    const values = new Map();
    return {
        getItem: key => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key),
        clear: () => values.clear()
    };
}

function createElement() {
    const classes = new Set();
    const attributes = new Map();
    return {
        hidden: false,
        textContent: '',
        title: '',
        dataset: {},
        classList: {
            add: name => classes.add(name),
            remove: name => classes.delete(name),
            contains: name => classes.has(name)
        },
        setAttribute: (name, value) => attributes.set(name, String(value)),
        getAttribute: name => attributes.get(name) ?? null,
        addEventListener(type, handler) {
            this[`on${type}`] = handler;
        }
    };
}

const root = createElement();
globalThis.localStorage = createStorage();
globalThis.document = {
    documentElement: root,
    body: null,
    readyState: 'complete',
    visibilityState: 'visible',
    addEventListener() {},
    querySelectorAll: () => [],
    getElementById: () => null
};

const service = require(path.join(__dirname, '../src/shared/services/SeasonalThemeService.js'));
const at = (month, day, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute);

// Window boundaries are inclusive local days: 17 Oct through 7 Nov.
assert.strictEqual(service.getActiveSeason(at(10, 16, 23, 59)), null);
assert.strictEqual(service.getActiveSeason(at(10, 17, 0, 0))?.id, 'halloween');
assert.strictEqual(service.getActiveSeason(at(10, 31))?.id, 'halloween');
assert.strictEqual(service.getActiveSeason(at(11, 7, 23, 59))?.id, 'halloween');
assert.strictEqual(service.getActiveSeason(at(11, 8, 0, 0)), null);
assert.strictEqual(service.getActiveSeason(at(6, 1)), null);
assert.strictEqual(service.getActiveSeason(new Date('invalid')), null);
assert.strictEqual(service.getActiveSeason(new Date(2027, 9, 20)).year, 2027);

// New Year crosses the turn of the year: inclusive 15 Dec through 14 Jan, and the
// whole window belongs to the year it starts in.
const nyAt = (year, month, day, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute);
assert.strictEqual(service.getActiveSeason(nyAt(2026, 12, 14, 23, 59)), null);
assert.strictEqual(service.getActiveSeason(nyAt(2026, 12, 15, 0, 0))?.id, 'newyear');
assert.strictEqual(service.getActiveSeason(nyAt(2026, 12, 31, 23, 59))?.year, 2026);
assert.strictEqual(service.getActiveSeason(nyAt(2027, 1, 1, 0, 0))?.id, 'newyear');
assert.strictEqual(service.getActiveSeason(nyAt(2027, 1, 1, 0, 0))?.year, 2026);
assert.strictEqual(service.getActiveSeason(nyAt(2027, 1, 14, 23, 59))?.year, 2026);
assert.strictEqual(service.getActiveSeason(nyAt(2027, 1, 15, 0, 0)), null);
assert.strictEqual(service.getActiveSeason(nyAt(2027, 12, 20))?.year, 2027);
const newYear = service.getActiveSeason(nyAt(2026, 12, 20));
assert.strictEqual(newYear.peak.getFullYear(), 2027);
assert.strictEqual(newYear.peak.getMonth(), 0);
assert.strictEqual(newYear.peak.getDate(), 1);
assert.strictEqual(newYear.end.getFullYear(), 2027);
assert.strictEqual(service.getDaysUntilPeak(newYear, nyAt(2026, 12, 20)), 12);
assert.strictEqual(service.getDaysUntilPeak(newYear, nyAt(2026, 12, 31, 23, 59)), 1);
assert.strictEqual(service.getDaysUntilPeak(newYear, nyAt(2027, 1, 1, 0, 5)), 0);
assert.strictEqual(service.getDaysUntilPeak(newYear, nyAt(2027, 1, 3)), -2);
assert.ok(service.getActiveSeason(nyAt(2026, 12, 20)).ctaHref.includes('keyword=207317'));
service.apply({ date: nyAt(2026, 12, 20) });
assert.ok(root.classList.contains('season-newyear'));
assert.ok(!root.classList.contains('season-halloween'));
service.apply({ date: at(10, 20) });
assert.ok(root.classList.contains('season-halloween'));
assert.ok(!root.classList.contains('season-newyear'));
service.apply({ date: nyAt(2026, 6, 1) });
assert.ok(!root.classList.contains('season-newyear'));

assert.strictEqual(typeof service.now(), 'number');

const season = service.getActiveSeason(at(10, 19));
assert.strictEqual(service.getDaysUntilPeak(season, at(10, 19, 23, 30)), 12);
assert.strictEqual(service.getDaysUntilPeak(season, at(10, 31, 0, 5)), 0);
assert.strictEqual(service.getDaysUntilPeak(season, at(11, 3)), -3);

// Enabled by default; the class lives on <html> only inside the window.
assert.strictEqual(service.isEnabled(), true);
service.apply({ date: at(10, 20) });
assert.ok(root.classList.contains('season-halloween'));
assert.strictEqual(root.dataset.season, 'halloween');
service.apply({ date: at(11, 20) });
assert.ok(!root.classList.contains('season-halloween'));
assert.strictEqual(root.dataset.season, undefined);

// The opt-out persists through the synchronous mirror.
service.setEnabled(false);
assert.strictEqual(localStorage.getItem(service.MIRROR_KEY), '0');
assert.strictEqual(service.getActiveDecor(at(10, 20)), null);
service.apply({ date: at(10, 20) });
assert.ok(!root.classList.contains('season-halloween'));

// Settings preview is page-local and does not touch storage.
service.preview(true);
assert.strictEqual(service.isEnabled(), true);
assert.strictEqual(localStorage.getItem(service.MIRROR_KEY), '0');
service.preview(null);
assert.strictEqual(service.isEnabled(), false);
service.setEnabled(true);
assert.strictEqual(service.isEnabled(), true);

const logo = service.getLogoMarkup('nav-logo-image');
assert.match(logo, /class="season-logo nav-logo-image"/);
assert.match(logo, /season-logo__ember/);
assert.match(logo, /aria-hidden="true"/);
assert.match(logo, /season-logo__hat-rim/);
assert.match(logo, /season-logo__hat-band/);
assert.doesNotMatch(logo.replace(/url\(#\w+\)/g, ''), /#[0-9a-f]{3,8}\b/i, 'logo color must come from seasonal CSS tokens');
const maskIds = id => [...id.matchAll(/<mask id="([^"]+)"/g)].map(match => match[1]);
assert.notStrictEqual(maskIds(logo)[0], maskIds(service.getLogoMarkup())[0], 'each logo needs its own hat mask id');

// Each season draws its own mark; color stays in tokens and ids stay unique.
const newYearLogo = service.getLogoMarkup('nav-logo-image', 'newyear');
assert.match(newYearLogo, /class="season-logo nav-logo-image"/);
assert.match(newYearLogo, /season-logo__heap/);
assert.match(newYearLogo, /season-logo__warm/);
assert.doesNotMatch(newYearLogo, /season-logo__hat/);
assert.doesNotMatch(newYearLogo.replace(/url\(#\w+\)/g, ''), /#[0-9a-f]{3,8}\b/i, 'logo color must come from seasonal CSS tokens');
const gradientIds = markup => [...markup.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
assert.strictEqual(gradientIds(newYearLogo).filter(id => gradientIds(service.getLogoMarkup('', 'newyear')).includes(id)).length, 0,
    'each logo needs its own gradient and mask ids');
for (const reference of newYearLogo.matchAll(/url\(#(\w+)\)/g)) {
    assert.ok(gradientIds(newYearLogo).includes(reference[1]), `logo references a missing id ${reference[1]}`);
}

const scene = service.getSceneMarkup('season-banner__art');
assert.match(scene, /class="season-scene season-banner__art"/);
assert.match(scene, /season-scene__window/);
assert.doesNotMatch(scene, /#[0-9a-f]{3,8}\b/i, 'scene color must come from seasonal CSS tokens');

// Side art uses gradient references only; colors stay in seasonal.css tokens.
const sideArt = service.getSideArtMarkup();
for (const part of ['seasonal-side__branch', 'seasonal-side__graves', 'seasonal-side__spider', 'seasonal-side__pumpkins',
    'season-ghost', 'season-gy-crow', 'season-gy-candle', 'season-pk-face']) {
    assert.ok(sideArt.includes(part), `side art is missing ${part}`);
}
assert.doesNotMatch(sideArt.replace(/url\(#\w+\)/g, ''), /#[0-9a-f]{3,8}\b/i, 'side art color must come from seasonal CSS tokens');
const sideIds = [...sideArt.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
assert.strictEqual(new Set(sideIds).size, sideIds.length, 'side art gradient ids must be unique');
for (const [, reference] of sideArt.matchAll(/url\(#(\w+)\)/g)) {
    assert.ok(sideIds.includes(reference), `side art references a missing gradient ${reference}`);
}

(async () => {
    const { locales } = await import(pathToFileURL(path.join(__dirname, '../src/shared/i18n/locales.js')).href);
    for (const locale of ['en', 'ru']) {
        const copy = locales[locale].home.season.halloween;
        for (const key of ['title', 'today', 'after', 'cta', 'dismiss']) {
            assert.ok(copy[key], `${locale} home.season.halloween.${key} is missing`);
        }
        assert.match(copy.before.other, /\{count\}/);

        const newYearCopy = locales[locale].home.season.newyear;
        for (const key of ['title', 'title_today', 'message', 'today', 'after', 'cta', 'collapse', 'collapse_hint', 'expand', 'expand_hint', 'strip_left', 'strip_after', 'timer', 'unit_minutes', 'unit_seconds', 'gift_open', 'gift_close', 'gift_tag', 'gift_loading', 'gift_fallback']) {
            assert.ok(newYearCopy[key], `${locale} home.season.newyear.${key} is missing`);
        }
        for (const group of ['days', 'hours']) assert.ok(newYearCopy[group].other, `${locale} home.season.newyear.${group} is missing`);
        assert.match(newYearCopy.timer, /\{days\}/);
    }
    for (const group of ['days', 'hours']) {
        for (const form of ['one', 'few', 'many', 'other']) {
            assert.ok(locales.ru.home.season.newyear[group][form], `ru plural ${group}.${form} is missing`);
        }
    }

    // A seasonal achievement repeats its season's dates; moving a season must move the achievement too.
    // (The year review's window has no theme season: yearReviewWindow.js keeps its dates.)
    const { ACHIEVEMENTS } = await import(pathToFileURL(path.join(__dirname, '../src/shared/achievements/AchievementCatalog.js')).href);
    const seasonal = ACHIEVEMENTS.filter(def => def.season?.id);
    assert.ok(seasonal.some(def => def.season.id === 'newyear'), 'the New Year season has an achievement');
    for (const def of seasonal) {
        const season = service.SEASONS.find(item => item.id === def.season.id);
        assert.ok(season, `${def.id} names an unknown season ${def.season.id}`);
        assert.deepStrictEqual([def.season.start, def.season.end], [{ ...season.start }, { ...season.end }],
            `${def.id} keeps the dates of the ${season.id} season`);
    }

    const makeI18n = locale => ({
        currentLocale: locale,
        get(key) {
            const value = key.split('.').reduce((node, part) => node?.[part], locales[locale]);
            return typeof value === 'string' ? value : key;
        }
    });

    require(path.join(__dirname, '../src/pages/home/HomeSeasonalBanner.js'));
    const parts = {
        '.season-banner__title': createElement(),
        '.season-banner__message': createElement(),
        '.season-banner__cta': createElement(),
        '.season-banner__close': createElement()
    };
    const bannerRoot = createElement();
    bannerRoot.hidden = true;
    bannerRoot.querySelector = selector => parts[selector] || null;

    globalThis.i18n = makeI18n('ru');
    const banner = new globalThis.HomeSeasonalBanner(bannerRoot);
    banner.render(at(10, 30));
    assert.strictEqual(bannerRoot.hidden, false);
    assert.strictEqual(parts['.season-banner__title'].textContent, 'Сезон Хэллоуина');
    assert.match(parts['.season-banner__message'].textContent, /До Хэллоуина 1 день\./);
    banner.render(at(10, 28));
    assert.match(parts['.season-banner__message'].textContent, /До Хэллоуина 3 дня\./);
    banner.render(at(10, 19));
    assert.match(parts['.season-banner__message'].textContent, /До Хэллоуина 12 дней\./);
    banner.render(at(10, 31));
    assert.match(parts['.season-banner__message'].textContent, /Счастливого Хэллоуина/);
    banner.render(at(11, 2));
    assert.match(parts['.season-banner__message'].textContent, /Хэллоуин позади/);
    assert.strictEqual(parts['.season-banner__close'].getAttribute('aria-label'), 'Скрыть баннер Хэллоуина');

    globalThis.i18n = makeI18n('en');
    banner.render(at(10, 30));
    assert.strictEqual(parts['.season-banner__message'].textContent.startsWith('1 day until Halloween'), true);
    banner.render(at(10, 20));
    assert.strictEqual(parts['.season-banner__message'].textContent.startsWith('11 days until Halloween'), true);

    // Off-season and opt-out both hide the banner.
    banner.render(at(12, 1));
    assert.strictEqual(bannerRoot.hidden, true);
    service.setEnabled(false);
    banner.render(at(10, 20));
    assert.strictEqual(bannerRoot.hidden, true);
    service.setEnabled(true);

    // Dismissal lasts for this season's year only.
    banner.render(at(10, 20));
    banner.dismiss();
    assert.strictEqual(bannerRoot.hidden, true);
    banner.render(at(10, 25));
    assert.strictEqual(bannerRoot.hidden, true);
    banner.render(new Date(2027, 9, 20));
    assert.strictEqual(bannerRoot.hidden, false);

    // New Year keeps one dismissal across the turn of the year, then returns next season.
    assert.strictEqual(globalThis.HomeSeasonalBanner.getDismissToken(service.getActiveSeason(nyAt(2026, 12, 20))), 'newyear-2026');
    assert.strictEqual(globalThis.HomeSeasonalBanner.getDismissToken(service.getActiveSeason(nyAt(2027, 1, 10))), 'newyear-2026');
    assert.strictEqual(globalThis.HomeSeasonalBanner.getDismissToken(service.getActiveSeason(nyAt(2027, 12, 20))), 'newyear-2027');

    // The sign replaces the plain banner; off-season pages never load its scripts.
    let loaded = 0;
    const realLoad = service.loadRuntime;
    service.loadRuntime = () => { loaded += 1; return Promise.resolve(); };
    banner.render(at(6, 1));
    assert.strictEqual(loaded, 0);
    banner.render(nyAt(2026, 12, 20));
    assert.strictEqual(bannerRoot.hidden, true);
    service.loadRuntime = realLoad;

    // A page left open applies again just after local midnight, so a season starts or ends without a reload.
    const realSetTimeout = globalThis.setTimeout;
    const scheduled = [];
    globalThis.setTimeout = (fn, ms) => { scheduled.push({ fn, ms }); return { unref() {} }; };
    try {
        service.apply();
    } finally {
        globalThis.setTimeout = realSetTimeout;
    }
    const clock = new Date(service.now());
    const nextMidnight = new Date(clock.getFullYear(), clock.getMonth(), clock.getDate() + 1);
    const dayTimer = scheduled.at(-1);
    assert.ok(dayTimer, 'apply() schedules the next day');
    assert.ok(Math.abs(dayTimer.ms - (nextMidnight - clock + 500)) < 1000, `the day timer waits until just after midnight (${dayTimer.ms} ms)`);

    // A season script that fails to load is tried again on the next call, from the script that failed.
    const appended = [];
    const savedHead = globalThis.document.head;
    const savedCreate = globalThis.document.createElement;
    globalThis.document.head = { appendChild: script => appended.push(script) };
    globalThis.document.createElement = () => ({ remove() {} });
    try {
        const first = service.loadRuntime('newyear');
        await new Promise(resolve => setImmediate(resolve));
        assert.strictEqual(appended.length, 1);
        appended[0].onload();
        await new Promise(resolve => setImmediate(resolve));
        assert.strictEqual(appended.length, 2);
        appended[1].onerror();
        await assert.rejects(first, /Could not load src\/shared\/seasonal\/newyear\/tree\.js/);
        const second = service.loadRuntime('newyear');
        assert.notStrictEqual(second, first, 'a failed load is not cached');
        await new Promise(resolve => setImmediate(resolve));
        assert.match(appended[2].src, /newyear\/tree\.js$/, 'scripts already loaded are not fetched again');
        appended[0].fired = appended[1].fired = true;
        let settled = false;
        second.then(() => { settled = true; });
        for (let index = 2; index < 40 && !settled; index++) {
            await new Promise(resolve => setImmediate(resolve));
            appended.forEach(script => { if (!script.fired) { script.fired = true; script.onload(); } });
        }
        assert.ok(settled, 'the second load finishes');
        const runtimeCount = service.SEASONS.find(item => item.id === 'newyear').runtime.length;
        assert.strictEqual(appended.length, runtimeCount + 1, 'only the failed script is fetched twice');
        assert.strictEqual(service.loadRuntime('newyear'), second, 'a finished load is cached');
    } finally {
        globalThis.document.head = savedHead;
        globalThis.document.createElement = savedCreate;
    }

    console.log('Seasonal theme tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
