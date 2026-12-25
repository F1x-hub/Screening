import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { locales } from '../src/shared/i18n/locales.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const service = fs.readFileSync(path.join(root, 'src/shared/services/RandomMarathonService.js'), 'utf8');
const page = fs.readFileSync(path.join(root, 'src/pages/random/random.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src/pages/random/random.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/pages/random/random.css'), 'utf8');
const rules = fs.readFileSync(path.join(root, 'rules/firestore.rules'), 'utf8');
const functions = fs.readFileSync(path.join(root, 'functions/randomMarathon.js'), 'utf8');
const functionsIndex = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const posterHelpersStart = page.indexOf('function getSafePosterUrl');
const posterHelpersEnd = page.indexOf('class RandomManager', posterHelpersStart);
assert.notEqual(posterHelpersStart, -1);
assert.notEqual(posterHelpersEnd, -1);
const posterHelperContext = { URL, Set };
runInNewContext(fs.readFileSync(path.join(root, 'src/shared/utils/PosterUrl.js'), 'utf8'), posterHelperContext);
runInNewContext(
    `${page.slice(posterHelpersStart, posterHelpersEnd)}\nglobalThis.getMarathonPosterUrls = getMarathonPosterUrls;`,
    posterHelperContext
);
assert.deepEqual(
    Array.from(posterHelperContext.getMarathonPosterUrls('http://st.kp.yandex.net/images/film_iphone/iphone360_289.jpg?d=old', 289)),
    ['https://st.kp.yandex.net/images/film_iphone/iphone360_289.jpg?d=old', 'https://st.kp.yandex.net/images/film_iphone/iphone360_289.jpg']
);
assert.deepEqual(
    Array.from(posterHelperContext.getMarathonPosterUrls('https://unsupported.example/poster.jpg', 289)),
    ['https://st.kp.yandex.net/images/film_iphone/iphone360_289.jpg']
);
assert.deepEqual(Array.from(posterHelperContext.getMarathonPosterUrls('', 0)), []);

assert.match(page, /const DEFAULT_ROLL_DURATION_SECONDS = 6;/);
assert.match(page, /const ROLL_DURATION_STORAGE_KEY = 'random_wheel_duration_seconds';/);
assert.match(page, /localStorage\.setItem\(ROLL_DURATION_STORAGE_KEY, String\(seconds\)\)/);
assert.match(page, /const duration = reducedMotion \? 0 : this\.rollDurationSeconds \* 1000;/);
assert.match(page, /sampleSpinCurve/);
assert.match(service, /maxMoviesPerUser\(\)\s*\{\s*return 3;/);
assert.match(service, /resolveCurrent\(resolution = 'watched', expectedRoundId = null, expectedItemId = null\)/);
assert.match(service, /expectedRoundId/);
assert.match(service, /expectedItemId/);
assert.match(service, /mutationUrl/);
assert.match(service, /_callMutation\('add'/);
assert.match(service, /latestRound !== roundForSubscription/);
assert.match(page, /_marathonAuthRefreshId/);
assert.match(page, /const isAdmin = await this\.marathonService\.isAdmin\(\)\.catch\(\(\) => false\)/);
assert.match(page, /if \(refreshId !== this\._marathonAuthRefreshId\) return;/);
assert.doesNotMatch(service, /item\.data\(\)/);
assert.match(service, /Utils\.getDisplayName\(profile, fallbackUser\)/);
assert.match(service, /_decorateItems\(items\)/);
assert.match(service, /profileByUserId\.get\(item\.addedBy\)/);
assert.match(service, /let active = true/);
assert.match(service, /generation \+= 1/);
assert.match(service, /cached\.expiresAt > Date\.now\(\)/);
assert.match(page, /data-marathon-action="roll"/);
assert.match(page, /const nextState = await action\(\)/);
assert.match(page, /_refreshPoolList\(\)/);
assert.match(page, /Number\(marathonItem\.kpId\) === Number\(m\.kpId\)/);
assert.match(page, /author\.className = 'marathon-item-author'/);
assert.match(page, /item\.addedByName \|\| item\.addedBy/);
assert.match(page, /this\.marathonIsAdmin \|\| ownCount < RandomMarathonService\.maxMoviesPerUser/);
assert.match(page, /data-marathon-action="removed"/);
assert.match(page, /resolveCurrent\('watched', expectedRoundId, expectedItemId\)/);
assert.match(page, /meta\.append\(this\._createFilmLink\(item\), author\)/);
assert.match(page, /_marathonPendingRemovals = new Set/);
assert.match(page, /_marathonPendingAdds = new Map/);
assert.match(page, /_addMovieToMarathon\(movie\)/);
assert.match(page, /_getMarathonDisplayItems\(\)/);
assert.match(page, /this\._marathonPendingRemovals\.add\(item\.id\)/);
assert.match(page, /this\._marathonPendingRemovals\.has\(item\.id\)/);
assert.match(page, /this\._marathonPendingRemovals\.add\(item\.id\);\s*this\._renderMarathon\(\);\s*await this\._runMarathonAction/);
assert.match(page, /pool-list-item-marathon-add/);
assert.match(page, /this\._addMovieToMarathon\(movie\)/);
assert.match(page, /this\._addMovieToMarathon\(m\)/);
assert.match(page, /this\._showRollPendingAnimation\(queuedItems\);\s*const nextState = await this\._runMarathonAction/);
assert.match(page, /wheel\.classList\.add\('roll-wheel--pending'\)/);
assert.match(page, /this\._stopRollAnimation\(\)/);
assert.match(page, /this\._renderRollCandidates\(wheel, candidates\)/);
assert.match(page, /this\._showRollReady\(candidates, \(\) => this\._rollMarathonWithAnimation\(\)\)/);
assert.match(page, /this\._showRollReady\(this\.pool, \(\) => this\._rollFromPool\(\)\)/);
// The wheel stops at a random point inside the winner's slice, away from its edges.
assert.match(page, /computeSpinTargetAngle/);
assert.match(page, /if \(this\.rollAnimRunning\) \{\s*this\._marathonRenderDeferred = true;\s*return;\s*\}/);
assert.match(page, /aria-labelledby="rollTitle"/);
assert.match(page, /id="rollSettingsBtn"/);
assert.match(page, /id="rollDurationInput" type="number" min="2" max="1800"/);
assert.match(page, /class="pool-list-item-actions"/);
assert.match(page, /row\.className = 'pool-list-item marathon-list-item'/);
assert.match(page, /rowActions\.className = 'marathon-item-actions'/);
assert.match(page, /poster\.className = 'marathon-item-poster'/);
assert.match(page, /function getMarathonPosterUrls\(value, kpId\)/);
assert.match(page, /https:\/\/st\.kp\.yandex\.net\/images\/film_iphone\/iphone360_\$\{movieId\}\.jpg/);
assert.match(page, /getMarathonPosterUrls\(item\.poster, item\.kpId\)/);
assert.match(page, /getMarathonPosterUrls\(movie\.poster, movie\.kpId\)/);
assert.match(page, /PosterUrl\.safe\(value\)/);
assert.match(page, /window\.ImageLightbox\.show\(fullPosterUrl\)/);
assert.match(page, /currentLink\.className = 'marathon-current-movie-link'/);
assert.match(page, /currentLink\.href = chrome\.runtime\.getURL\(`src\/pages\/movie-details\/movie-details\.html\?movieId=\$\{selected\.kpId\}`\)/);
assert.match(page, /heading\.appendChild\(currentLink\)/);
// Each marathon movie is drawn by its own spin: the list groups states and never numbers an order.
assert.match(page, /\['group_queued', queued\], \['group_watched', watched\], \['group_removed', removed\]/);
assert.match(page, /data-marathon-action="watched"/);
assert.match(page, /_rollMarathonWithAnimation\(\)/);
assert.match(page, /this\._showRollAnimation\(candidates, winnerIndex/);
assert.match(page, /deferRender = false/);
assert.match(page, /let shouldRender = true/);
assert.match(page, /if \(shouldRender\) this\._renderMarathon\(\)/);
assert.match(page, /actionLabel: \(\) => this\._t\('back_to_marathon'\)/);
assert.match(css, /\.pool-list-item\s*\{[\s\S]*display:\s*grid/);
assert.match(css, /grid-template-columns:\s*48px\s+minmax\(0,\s*1fr\)\s+auto/);
assert.match(css, /\.pool-list-item-actions\s*[,{]/);
assert.match(css, /\.marathon-item-poster\s*\{[\s\S]*cursor:\s*zoom-in/);
assert.match(css, /\.roll-wheel-frame\s*\{[\s\S]*border-radius:\s*var\(--radius-circle\)/);
assert.match(css, /\.roll-wheel\s*\{[\s\S]*width:\s*100%/);
assert.match(css, /\.roll-winner-card\s*\{/);
assert.match(css, /\.roll-ticker-title\s*\{/);
assert.match(page, /new RandomWheelCanvas\(wheelCanvasEl/);
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
assert.match(css, /\.marathon-item-actions\s*[,{]/);
assert.match(html, /role="tablist"/);
assert.match(html, /id="randomModeTabMarathon"[^>]*aria-controls="randomPanelMarathon"/);
assert.match(html, /id="randomPanelMarathon" role="tabpanel"/);
assert.match(html, /id="marathonSearchInput"/);
assert.match(html, /shared\/services\/RandomMarathonService\.js/);
assert.match(rules, /match \/randomMarathons\/current/);
assert.match(rules, /allow create, update, delete: if false;/);
assert.match(functions, /MAX_MOVIES_PER_USER = 3/);
assert.match(functions, /participantCounts/);
assert.match(functions, /createRandomMarathonHandler/);
assert.match(functions, /normalizeMovie/);
assert.match(functions, /round\.status !== "collecting"/);
assert.match(functions, /Math\.random\(\) \* queued\.length/);
assert.match(functions, /ownCount >= MAX_MOVIES_PER_USER/);
assert.match(functions, /INVALID_ITEM/);
assert.match(functions, /CURRENT_MOVIE_STALE/);
assert.match(functions, /expectedRoundId/);
assert.match(functions, /expectedItemId/);
assert.match(functions, /AUTH_REQUIRED/);
assert.match(functions, /readTransactionItems\(transaction, itemsRef\.where\("roundId", "==", round\.roundId\)\)/);
assert.doesNotMatch(functions, /getRoundItemDocs/);
assert.match(functionsIndex, /exports\.randomMarathon = onRequest/);

let visibleButtons = [];
const alerts = [];
const makeButton = (action, label) => {
    const classes = new Set();
    const attributes = new Map();
    return {
        dataset: { marathonAction: action },
        textContent: label,
        disabled: false,
        classList: {
            toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
            contains(name) { return classes.has(name); }
        },
        setAttribute(name, value) { attributes.set(name, value); },
        getAttribute(name) { return attributes.get(name); },
        removeAttribute(name) { attributes.delete(name); }
    };
};
const mockElement = (tag, ns) => {
    const children = [];
    const attributes = new Map();
    const style = {};
    const classList = new Set();
    return {
        tag,
        ns,
        children,
        style,
        dataset: {},
        textContent: '',
        classList: {
            add(c) { classList.add(c); },
            remove(c) { classList.delete(c); },
            contains(c) { return classList.has(c); }
        },
        setAttribute(k, v) { attributes.set(k, String(v)); },
        getAttribute(k) { return attributes.get(k); },
        removeAttribute(k) { attributes.delete(k); },
        appendChild(child) { children.push(child); return child; },
        append(...items) { children.push(...items); },
        replaceChildren(...items) { children.length = 0; children.push(...items); },
        addEventListener() {}
    };
};
const managerContext = {
    URL,
    document: {
        addEventListener() {},
        querySelectorAll() { return visibleButtons; },
        createElement(tag) { return mockElement(tag); },
        createElementNS(ns, tag) { return mockElement(tag, ns); }
    },
    window: { alert(message) { alerts.push(message); } },
    console: { warn() {} },
    i18n: { get: key => key.split('.').reduce((node, part) => node?.[part], locales.ru) ?? key }
};
runInNewContext(`${page.replace(/^import .*;\r?\n/gm, '')}\nglobalThis.RandomManager = RandomManager;`, managerContext);
const manager = Object.create(managerContext.RandomManager.prototype);
manager._marathonMutationRunning = false;
manager._marathonPendingAction = null;
manager._formatMarathonError = (error) => error.message;
manager._renderMarathon = () => manager._syncMarathonActionState();

visibleButtons = [makeButton('watched', 'Отметить просмотренным'), makeButton('removed', 'Удалить выпавший')];
let finishMutation;
const delayedMutation = new Promise((resolve) => { finishMutation = resolve; });
const pendingMutation = manager._runMarathonAction(() => delayedMutation, { pendingAction: 'watched' });
assert.equal(visibleButtons[0].textContent, 'Отмечаем…');
assert.equal(visibleButtons[0].getAttribute('aria-busy'), 'true');
assert.equal(visibleButtons[0].classList.contains('marathon-action-loading'), true);
assert.equal(visibleButtons[1].disabled, true);
assert.equal(await manager._runMarathonAction(() => { throw new Error('duplicate'); }), null);

visibleButtons = [makeButton('roll', 'Крутить рулетку')];
manager._syncMarathonActionState();
assert.equal(visibleButtons[0].textContent, 'Отмечаем…', 'a live update must keep the progress indicator visible');
assert.equal(visibleButtons[0].disabled, true);
finishMutation({ round: { roundId: 1 }, items: [] });
await pendingMutation;
assert.equal(visibleButtons[0].textContent, 'Крутить рулетку');
assert.equal(visibleButtons[0].disabled, false);
assert.equal(visibleButtons[0].getAttribute('aria-busy'), undefined);

visibleButtons = [makeButton('watched', 'Отметить просмотренным')];
const failedMutation = manager._runMarathonAction(
    () => Promise.reject(new Error('Сеть недоступна')),
    { pendingAction: 'watched' }
);
assert.equal(visibleButtons[0].textContent, 'Отмечаем…');
await failedMutation;
assert.deepEqual(alerts, ['Сеть недоступна']);
assert.equal(visibleButtons[0].textContent, 'Отметить просмотренным');
assert.equal(visibleButtons[0].disabled, false);

// Two films removed one right after the other: both presses count, the second waits for the first.
{
    manager._marathonPendingRemovals = new Set(['a', 'b']);
    const sent = [];
    const answers = {};
    const remove = id => manager._runMarathonAction(() => {
        sent.push(id);
        return new Promise((resolve, reject) => { answers[id] = { resolve, reject }; });
    }, { pendingRemovalId: id });
    const removals = [remove('a'), remove('b')];
    assert.deepEqual(sent, ['a']);
    assert.equal(await manager._runMarathonAction(() => { throw new Error('a spin during a removal'); }), null);
    answers.a.reject(new Error('Сеть недоступна'));
    await removals[0];
    assert.deepEqual([...manager._marathonPendingRemovals], ['b'], 'a film that was not removed is back in the list');
    await Promise.resolve();
    assert.deepEqual(sent, ['a', 'b'], 'the second removal is sent even after a failed first one');
    answers.b.resolve({ round: { roundId: 1 }, items: [] });
    await removals[1];
    assert.equal(manager._marathonPendingRemovals.size, 0);
    assert.equal(alerts.length, 2);
}

// Test Wheel Canvas Geometry & Alignment Contract via RandomWheelCanvas helpers
const wheelCanvasModule = await import('../src/pages/random/RandomWheelCanvas.js');
for (const count of [1, 2, 3, 5, 6, 7]) {
    const candidates = Array.from({ length: count }, (_, i) => ({
        kpId: 100 + i,
        title: `Movie ${i + 1}`,
        poster: `p${i + 1}.jpg`
    }));

    const sectors = wheelCanvasModule.buildWheelSectors(candidates);
    assert.equal(sectors.length, count, `Wheel should have ${count} sectors`);
    assert.ok(Math.abs(sectors[0].startDeg) < 0.001);
    assert.ok(Math.abs(sectors.at(-1).endDeg - 360) < 0.001);

    for (let i = 0; i < count; i++) {
        const expectedSpan = 360 / count;
        assert.ok(Math.abs(sectors[i].spanDeg - expectedSpan) < 0.01, `N=${count} sector ${i} span must be equal`);
        const target = wheelCanvasModule.computeSpinTargetAngle(sectors, i, 0, 6);
        assert.equal(wheelCanvasModule.getSectorIndexAtAngle(sectors, target), i, `N=${count} target for ${i} must land on ${i}`);
    }
}

console.log('Random marathon contract passed.');
