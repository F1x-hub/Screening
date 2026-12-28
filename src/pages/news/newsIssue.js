/**
 * What «Выпуск» puts where: the lead, the stories, trailers, dates, short news and anime, and what
 * stays out of it. Pure functions over the items `NewsFeedService.filterNewsItems` lets through, so
 * the user's settings and filters are already applied; the page only draws the answer.
 *
 * The server groups news into stories (`item.story`, functions/newsStories.js) and may mark noise
 * and dates; news without those marks is judged by its type. Every item stands in the issue once,
 * except a trailer, which may also be an event of its story.
 */

const HOUR = 3600000;
const DAY = 24 * HOUR;
/** An issue covers a day; after a quiet one it reaches further back. */
const WINDOWS = [DAY, 2 * DAY, Infinity];
const ENOUGH = 10;
const LIMITS = { sides: 2, leadMore: 2, stories: 6, trailers: 10, dates: 6, brief: 12, anime: 10 };
/** Fewer dates than this are no section of their own: the news goes under «Коротко». */
const MIN_DATES = 3;
/** "… Officially Hits 60-Day Streaming Streak": what an old title does in a service's chart, retold daily. */
const CHART_TITLES = [
    /\bstreaming (?:streak|milestone|hit|success|smash|charts?|sensation|record|domination|surge)\b/i,
    /\b(?:dominat|surg|climb|soar|conquer|storm)(?:e|es|s|ing|ed)?\b.{0,40}\b(?:streaming|(?:on|over) (?:netflix|prime video|hbo max|hulu|disney\+|paramount\+|apple tv|peacock|tubi))\b/i,
    /\b\d+-day\b.{0,30}\b(?:streak|smash|hit)\b/i
];
/** "6 Monocultural Movies That Were …": a list the server did not call one. */
const LIST_TITLE = /^\d{1,2} .*\b(?:movies|films|shows|series|sitcoms|sagas|books|characters|games|villains|heroes|scenes)\b/i;
const TYPE_WEIGHT = { box_office: 2.5, release_date: 2, renewal: 2, cancellation: 2, trailer: 1.5, casting: 1.5, festival: 1, review: 0.5, rumor: -0.5 };

const timeOf = item => Date.parse(item.publishedAt) || 0;
const lastOf = item => Math.max(timeOf(item), Date.parse(item.lastSeenAt) || 0);
const outletsOf = item => [item.displaySourceId || item.sourceId, ...(item.visibleAlso || []).map(entry => entry.sourceId)];
const newestFirst = (left, right) => timeOf(right) - timeOf(left);
/** No kind and no story: goes after the news that has them. */
const isPlain = item => Number(!item.story && (item.types || []).every(type => type === 'other'));
const isTrailer = item => (item.types || []).includes('trailer');

/** Why an item stays out of the issue ('list', 'charts', 'offtopic', 'promo'), or null. */
export function asideReason(item) {
    if (item.noise) return item.noise;
    const types = item.types || [];
    // A list and nothing else; "Doomsday tops the weekend's top 10" is news.
    if (types.includes('digest') && types.every(type => type === 'digest' || type === 'trailer')) return 'list';
    if (types.every(type => type === 'other')) {
        if (LIST_TITLE.test(item.title || '')) return 'list';
        if (CHART_TITLES.some(rule => rule.test(item.title || ''))) return 'charts';
    }
    const isUnknown = !item.story && !(item.titles || []).length && types.every(type => type === 'other');
    return isUnknown && !item.digested && item.category === 'other' ? 'offtopic' : null;
}

/** Stories of these items by key: `{ key, name, nameRu, items (newest first), publications, outlets, last }`. */
export function groupStories(items) {
    const stories = new Map();
    for (const item of items) {
        if (!item.story?.key) continue;
        const story = stories.get(item.story.key) || { ...item.story, items: [] };
        // A later run may have learned the Russian name.
        if (item.story.nameRu) story.nameRu = item.story.nameRu;
        story.items.push(item);
        stories.set(story.key, story);
    }
    for (const story of stories.values()) {
        story.items.sort(newestFirst);
        const outlets = story.items.flatMap(outletsOf);
        story.publications = outlets.length;
        story.outlets = new Set(outlets).size;
        story.last = Math.max(...story.items.map(lastOf));
    }
    return stories;
}

/**
 * @param {object[]} items - visible items of the loaded days
 * @param {{ now?: number, hasPicture?: (item: object, isLarge?: boolean) => boolean, withAnime?: boolean }} [options] -
 *   `isLarge` asks for a picture that fills a card of the front; `withAnime`: anime gets its own shelf (not when only anime is shown)
 */
export function buildIssue(items, { now = Date.now(), hasPicture = () => true, withAnime = true } = {}) {
    const aside = [];
    const news = [];
    for (const item of items) (asideReason(item) ? aside : news).push(item);
    const stories = groupStories(news);
    const span = WINDOWS.find(size => news.filter(item => now - timeOf(item) <= size).length >= ENOUGH) || Infinity;
    const isFresh = item => now - timeOf(item) <= span;
    const fresh = news.filter(isFresh).sort(newestFirst);

    const heat = new Map([...stories.values()].map(story => [story.key, new Set(story.items.filter(isFresh).flatMap(outletsOf)).size]));
    const heatOf = item => (item.story ? heat.get(item.story.key) || 0 : 0);
    const score = item => 2 * (outletsOf(item).length - 1)
        + Math.min(6, heatOf(item))
        + Math.max(0, ...(item.types || []).map(type => TYPE_WEIGHT[type] || 0))
        + ((item.types || []).includes('rumor') ? TYPE_WEIGHT.rumor : 0)
        + (item.isMine ? 3 : 0)
        - Math.min(4, (now - timeOf(item)) / (8 * HOUR));

    const used = new Set();
    const usedStories = new Set();
    const use = item => {
        used.add(item);
        if (!item.story) return;
        usedStories.add(item.story.key);
        for (const other of stories.get(item.story.key).items) used.add(other);
    };

    // The front: the strongest news of three different stories. A shelf of its own keeps anime off it
    // unless it is the user's.
    const ranked = fresh
        .filter(item => !withAnime || item.category !== 'anime' || item.isMine)
        .map(item => ({ item, score: score(item) + (hasPicture(item, true) ? 2 : 0) }))
        .sort((left, right) => right.score - left.score);
    const front = [];
    for (const { item } of ranked) {
        if (front.length > LIMITS.sides) break;
        if (used.has(item)) continue;
        front.push(item);
        use(item);
    }

    // What else the lead's story brought: its other news are nowhere else in the issue.
    const leadMore = front[0]?.story
        ? stories.get(front[0].story.key).items.filter(item => item !== front[0]).slice(0, LIMITS.leadMore)
        : [];

    const inStories = [...stories.values()]
        .filter(story => !usedStories.has(story.key) && story.items.length >= 2 && story.items.some(isFresh))
        .sort((left, right) => (heat.get(right.key) + right.items.filter(isFresh).length / 2 + (right.items.some(item => item.isMine) ? 3 : 0))
            - (heat.get(left.key) + left.items.filter(isFresh).length / 2 + (left.items.some(item => item.isMine) ? 3 : 0)) || right.last - left.last)
        .slice(0, LIMITS.stories);

    const recent = news.filter(item => now - timeOf(item) <= Math.max(span, 2 * DAY)).sort(newestFirst);
    const seenTitles = new Set(front.filter(isTrailer).map(item => item.story?.key || item.id));
    const trailers = recent.filter(item => {
        if (!isTrailer(item) || !hasPicture(item)) return false;
        const key = item.story?.key || item.id;
        return !seenTitles.has(key) && Boolean(seenTitles.add(key));
    }).slice(0, LIMITS.trailers);
    for (const story of inStories) for (const item of story.items) used.add(item);
    for (const item of trailers) used.add(item);

    const today = new Date(now - 12 * HOUR).toISOString().slice(0, 10);
    const dated = new Map();
    for (const item of news.slice().sort(newestFirst)) {
        if (!item.event?.date || item.event.date < today) continue;
        const key = `${item.story?.key || item.id}|${item.event.date}`;
        if (!dated.has(key)) dated.set(key, item);
    }
    const comingDates = [...dated.values()].sort((left, right) => (left.event.date < right.event.date ? -1 : 1)).slice(0, LIMITS.dates);
    const dates = comingDates.length >= MIN_DATES ? comingDates : [];
    for (const item of dates) used.add(item);

    const anime = withAnime
        ? recent.filter(item => item.category === 'anime' && !used.has(item) && hasPicture(item))
            .sort((left, right) => isPlain(left) - isPlain(right)).slice(0, LIMITS.anime)
        : [];
    for (const item of anime) used.add(item);

    const rest = fresh.filter(item => !used.has(item));
    const hidden = aside.filter(isFresh).sort(newestFirst);
    return {
        lead: front[0] || null,
        leadMore,
        sides: front.slice(1),
        stories: inStories,
        trailers,
        dates,
        brief: rest.slice(0, LIMITS.brief),
        more: Math.max(0, rest.length - LIMITS.brief),
        anime,
        aside: ['list', 'charts', 'offtopic', 'promo'].map(reason => ({ reason, items: hidden.filter(item => asideReason(item) === reason) })).filter(group => group.items.length),
        freshCount: fresh.length + hidden.length,
        allStories: stories
    };
}

/** Ids in the order the issue shows them, for the arrows of the open news. */
export function issueOrder(issue) {
    return [...new Set([
        issue.lead, ...issue.leadMore, ...issue.sides, ...issue.stories.map(story => story.items[0]), ...issue.trailers, ...issue.dates, ...issue.brief, ...issue.anime
    ].filter(Boolean).map(item => item.id))];
}
