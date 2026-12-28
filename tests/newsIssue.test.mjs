/** «Выпуск»: what newsIssue.js puts where, and what it leaves out. */
import assert from 'node:assert/strict';
import { asideReason, buildIssue, groupStories, issueOrder } from '../src/pages/news/newsIssue.js';

const NOW = Date.parse('2026-12-28T12:00:00Z');
let count = 0;
const item = (hoursAgo, extra = {}) => ({
    id: extra.id || `n${++count}`, sourceId: 'variety', displaySourceId: 'variety', visibleAlso: [], category: 'movie', types: ['other'], titles: [{ tmdbId: 1 }],
    publishedAt: new Date(NOW - hoursAgo * 3600000).toISOString(), ...extra
});
const also = (...ids) => ids.map(sourceId => ({ sourceId }));
const dune = { key: 'movie:3', name: 'Dune: Part Three' };
const wolf = { key: 'name:werwulf', name: 'Werwulf' };
const ids = list => list.map(entry => entry.id);

// Out of the issue: a list with nothing else in it, news of nothing on screen, what the server marked.
assert.equal(asideReason(item(1, { types: ['digest'] })), 'list');
assert.equal(asideReason(item(1, { types: ['digest', 'box_office'] })), null, 'news told in a round-up is news');
assert.equal(asideReason(item(1, { category: 'other', titles: [] })), 'offtopic');
assert.equal(asideReason(item(1, { category: 'other', titles: [], digested: true })), null, 'the server read it and found it fit');
assert.equal(asideReason(item(1, { category: 'other', titles: [], story: dune })), null);
assert.equal(asideReason(item(1, { noise: 'promo' })), 'promo');
// Old titles in a service's chart and lists the server did not call lists.
for (const title of ['Chris Pratt’s ‘Karate Kid’ Replacement Officially Hits 30-Day Streaming Streak', 'Guy Ritchie’s (Very) R-Rated Crime Thriller Officially Surges on Netflix', 'Forget ‘Dune,’ Timothée Chalamet’s First Sci-Fi Masterpiece Is a 30-Day Apple TV Smash']) {
    assert.equal(asideReason(item(1, { title, story: dune })), 'charts', title);
}
assert.equal(asideReason(item(1, { title: '6 Monocultural Movies That Were Actually Quite Bad' })), 'list');
for (const title of ['Pan’s Labyrinth Is Coming to Netflix in January', '‘Jumanji’ Devours Second-Best Franchise Opening With $56M', '28 Years Later Gets a New Trailer', 'HBO’s ‘Harry Potter’ Debuts to Very Magical Streaming Numbers']) {
    assert.equal(asideReason(item(1, { title })), null, title);
}
assert.equal(asideReason(item(1, { title: 'Season 3 Renewed After Dominating Streaming', types: ['renewal'] })), null, 'a renewal is news whatever its headline says');

const feed = [
    item(3, { id: 'dune-1', story: dune, types: ['box_office'], visibleAlso: also('deadline', 'thr') }),
    item(5, { id: 'dune-2', story: { ...dune, nameRu: 'Дюна: Часть третья' }, sourceId: 'collider', displaySourceId: 'collider' }),
    item(60, { id: 'dune-old', story: dune }),
    item(2, { id: 'wolf-1', story: wolf }),
    item(6, { id: 'wolf-2', story: wolf, types: ['trailer'], displaySourceId: 'collider' }),
    item(1, { id: 'cast', types: ['casting'], visibleAlso: also('thr') }),
    item(4, { id: 'renewed', category: 'tv', types: ['renewal'] }),
    item(4, { id: 'trailer', types: ['trailer'] }),
    item(5, { id: 'trailer-bare', types: ['trailer'], noPicture: true }),
    item(7, { id: 'date', types: ['release_date'], event: { date: '2027-01-14' } }),
    item(7, { id: 'date-2', types: ['release_date'], event: { date: '2027-03' } }),
    item(7, { id: 'date-3', types: ['release_date'], event: { date: '2027-02-05' } }),
    item(7, { id: 'date-past', types: ['release_date'], event: { date: '2026-12-20' } }),
    item(8, { id: 'anime', category: 'anime' }),
    item(9, { id: 'list', types: ['digest'] }),
    item(9, { id: 'games', category: 'other', titles: [] }),
    ...Array.from({ length: 15 }, (_, index) => item(10 + index / 10, { id: `plain-${index}` }))
];
const options = { now: NOW, hasPicture: entry => !entry.noPicture };
const issue = buildIssue(feed, options);

assert.equal(issue.lead.id, 'dune-1', 'the story most outlets write about leads');
assert.equal(issue.sides.length, 2);
assert.ok(!ids(issue.sides).includes('dune-2'), 'the front tells three different stories');
assert.ok(!ids(issue.sides).includes('anime'), 'anime has its own shelf');
const front = issue.stories.map(story => story.key);
assert.ok(!front.includes(dune.key), 'a story on the front is not repeated under «Сюжеты»');
assert.ok(ids(issue.trailers).includes('trailer') && !ids(issue.trailers).includes('trailer-bare'), 'a trailer needs a picture');
assert.deepEqual(ids(issue.dates), ['date', 'date-3', 'date-2'], 'only dates to come, the nearest first');
const oneDate = buildIssue(feed.filter(entry => !/^date-[23]$/.test(entry.id)), options);
assert.deepEqual(oneDate.dates, [], 'one date is no section');
assert.ok(ids(oneDate.brief).includes('date'), 'and its news is told in brief');
assert.deepEqual(ids(issue.leadMore), ['dune-2', 'dune-old'], 'the rest of the main story stands under it');
assert.deepEqual(ids(issue.anime), ['anime']);
assert.equal(issue.brief.length, 12);
assert.ok(issue.more > 0, 'the rest is in the feed');
assert.deepEqual(issue.aside.map(group => [group.reason, ids(group.items)]), [['list', ['list']], ['offtopic', ['games']]]);
const order = issueOrder(issue);
assert.equal(order[0], 'dune-1');
assert.equal(new Set(order).size, order.length, 'the arrows meet every news once');

// A story: its whole time, the newest first; outlets counted once, publications all.
const story = groupStories(feed).get(dune.key);
assert.deepEqual(ids(story.items), ['dune-1', 'dune-2', 'dune-old']);
assert.equal(story.nameRu, 'Дюна: Часть третья', 'a name learned later');
assert.equal(story.publications, 5);
assert.equal(story.outlets, 4);

// The user's own film goes first, anime of theirs too.
const mine = buildIssue([...feed, item(2, { id: 'mine', category: 'anime', isMine: true, types: ['release_date'], visibleAlso: also('ann', 'mal') })], options);
assert.ok([mine.lead.id, ...ids(mine.sides)].includes('mine'));

// Anime alone: it takes the front and has no shelf. A quiet day reaches further back.
const quiet = buildIssue([item(40, { id: 'a', category: 'anime' }), item(41, { id: 'b', category: 'anime' })], { ...options, withAnime: false });
assert.deepEqual([quiet.lead.id, ...ids(quiet.sides)], ['a', 'b']);
assert.deepEqual(quiet.anime, []);

// Nothing at all.
const empty = buildIssue([], options);
assert.equal(empty.lead, null);
assert.deepEqual(issueOrder(empty), []);

console.log('News issue tests passed');
