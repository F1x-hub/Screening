/**
 * The achievements tab opens from this browser's copy of the profile: the tiers are drawn at once,
 * nothing is asked of the database until the profile itself is there, and the recompute that follows
 * does not rebuild the cards.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const { window } = new JSDOM(read('src/pages/profile/profile.html').replace(/<script[\s\S]*?<\/script>/g, ''), { url: 'https://extension.test/' });
Object.assign(globalThis, { window, document: window.document, MutationObserver: window.MutationObserver, localStorage: window.localStorage });

const { locales } = await import('../src/shared/i18n/locales.js');
const { ACHIEVEMENTS } = await import('../src/shared/achievements/AchievementCatalog.js');
const { AchievementsView } = await import('../src/shared/achievements/AchievementsView.js');

const earned = ACHIEVEMENTS.find(def => def.tiers.length > 2 && !def.season);
const profile = { achievements: { [earned.id]: { tier: 2, at: {} } } };
let reads = 0;
let finish;
const asked = [];
const view = new AchievementsView({
    i18n: { currentLocale: 'ru', get: key => key.split('.').reduce((node, part) => node?.[part], locales.ru) ?? key },
    db: { collection: () => ({ doc: () => ({ get: async () => { reads += 1; return { exists: false }; } }) }) },
    service: {},
    recompute: uid => { asked.push(uid); return new Promise(resolve => { finish = resolve; }); }
});
const element = id => document.getElementById(id);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

await view.show({ uid: 'u1', isOwn: true, profile, isKept: true });
const cards = element('achSections').querySelectorAll('.ach-card');
assert.ok(cards.length > 20, 'every achievement is drawn from the copy');
assert.match(element('achTiers').textContent, /2/, 'the kept tiers are counted');
assert.equal(element('achLoader').hidden, true, 'nothing is being loaded yet');
assert.equal(element('achFramePrev').disabled && element('achFrameNext').disabled, true, 'a frame is chosen on the profile itself, not on its copy');
await settle();
assert.deepEqual([reads, asked], [0, []], 'the copy asks the database for nothing');

const shown = view.show({ uid: 'u1', isOwn: true, profile, isKept: false });
await settle();
assert.deepEqual(asked, ['u1'], 'the profile itself is counted once');
assert.equal(reads, 1, 'and the shares of the tiers are read');
assert.equal(element('achSections').querySelector('.ach-card'), cards[0], 'the cards stay while it is counted');
finish({ stored: profile.achievements, results: [] });
await shown;
assert.equal(element('achLoader').hidden, true);

console.log('Achievements from a kept profile: all checks passed.');
