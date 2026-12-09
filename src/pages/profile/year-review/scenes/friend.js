/**
 * The closest viewer by taste. The match is the scene: a giant percentage with the name under
 * it. Beside it stand the two of them (the story's one circle, large), what the match is made
 * of and the runners-up; along the foot the films both have rated run as a strip of film.
 */

/** Frames in one run of the strip: enough to cover the widest stage. The strip holds two runs. */
const RUN = 28;
const MIN_SHARED = 4;
/** A name longer than this is cut in the headline, so the page keeps its height. */
const NAME_LIMIT = 48;

/** The headline's name and the step its length asks for: a long name gets a smaller line. */
function headline(name) {
    const text = String(name || '');
    const shown = text.length > NAME_LIMIT ? `${text.slice(0, NAME_LIMIT - 1).trimEnd()}…` : text;
    return { shown, step: shown.length > 30 ? ' is-small' : shown.length > 18 ? ' is-medium' : '' };
}

export default {
    key: 'friend',

    build(kit, review) {
        const friend = review.friend;
        if (!friend) return null;
        const shared = (friend.shared || []).filter(movieId => kit.titleOf(movieId).posterUrl).slice(0, 8);
        const run = shared.length >= MIN_SHARED ? Array.from({ length: RUN }, (_, index) => kit.poster(shared[index % shared.length])).join('') : '';
        const runners = (friend.runners || []).slice(0, 2);
        const { shown, step } = headline(friend.name);
        return {
            ms: 13000,
            className: run ? 'yr-friend--reel' : '',
            html: `
                <div class="yr-split yr-friend__top">
                    <div class="yr-friend__main">
                        <div class="yr-kicker yr-rise">${kit.escape(kit.t('friend_kicker'))}</div>
                        <div class="yr-hero yr-fit" data-fit><span class="yr-mask" style="--d:1"><span>${kit.count(friend.score, { d: 1, ms: 1600 })}<span class="yr-friend__pct">%</span></span></span></div>
                        <div class="yr-title yr-friend__title${step} yr-rise" style="--d:2">${kit.escape(kit.t('friend_title', { name: shown }))}</div>
                    </div>
                    <div class="yr-friend__side">
                        <div class="yr-friend__pair yr-pop" style="--d:3">
                            <div class="yr-friend__person">${kit.avatar(kit.user, 'yr-avatar', true)}<span>${kit.escape(kit.t('room_you'))}</span></div>
                            <div class="yr-friend__person yr-friend__person--match">${kit.avatar(friend, 'yr-avatar', true)}<span>${kit.escape(friend.name || '')}</span></div>
                        </div>
                        ${friend.common ? `<p class="yr-lead yr-rise" style="--d:4">${kit.escape(kit.tn('friend_lead', friend.common, { diff: kit.decimal(friend.difference || 0) }))}</p>` : ''}
                        ${runners.length ? `
                        <div class="yr-friend__runners">${runners.map((runner, index) => `
                            <div class="yr-friend__runner yr-rise" style="--d:${index + 5}"><b class="yr-figure">${kit.escape(runner.score)}%</b><span>${kit.avatar(runner)}<span>${kit.escape(runner.name || '')}</span></span></div>`).join('')}
                        </div>` : ''}
                    </div>
                </div>
                ${run ? `
                <div class="yr-friend__reel yr-rise" style="--d:4">
                    <div class="yr-kicker yr-friend__caption">${kit.escape(kit.t('friend_shared'))}</div>
                    <div class="yr-friend__band" aria-hidden="true"><div class="yr-friend__run">${run}${run}</div></div>
                </div>` : ''}`
        };
    }
};
