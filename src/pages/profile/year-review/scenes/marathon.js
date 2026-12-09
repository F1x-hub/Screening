/**
 * The marathons of the year. The viewer's wins are the scene (or, without a win, the marathons
 * they took part in); beside the number the year's podium rises from the foot of the stage,
 * the viewer's own step in solid ink, and under the statement lies the best of the films they
 * brought, with the score the company gave it.
 */

// The steps of the podium, as shares of its height.
const HEIGHTS = { 1: 68, 2: 47, 3: 31 };

/** The podium: second, first, third, each under the person who stands on it. */
function podium(kit, marathon) {
    const places = marathon.podium.slice(0, 3).map((entry, index) => ({ ...entry, place: index + 1 }));
    if (!places.length) return '';
    const onPodium = places.some(entry => entry.userId === kit.user.uid);
    const steps = [places[1], places[0], places[2]].filter(Boolean).map(entry => {
        const own = entry.userId === kit.user.uid;
        const person = own ? kit.user : (marathon.people?.get(entry.userId) || { name: '?' });
        const name = own ? kit.t('marathon_you') : String(person.name || '?').split(/\s+/)[0];
        // The solid step is the viewer's; when they are not on the podium, the winner's.
        const solid = onPodium ? own : entry.place === 1;
        return `
            <div class="yr-marathon__place${solid ? ' is-solid' : ''}" style="--h:${HEIGHTS[entry.place]}%;--i:${entry.place}">
                <div class="yr-marathon__who yr-pop" style="--d:${entry.place + 4}">
                    ${kit.avatar(person, 'yr-avatar', true)}
                    <b>${kit.escape(name)}</b>
                    <span>${kit.escape(kit.tn('marathon_place_wins', entry.wins))}</span>
                </div>
                <div class="yr-marathon__step"><b>${entry.place}</b></div>
            </div>`;
    }).join('');
    return `<div class="yr-marathon__podium" style="--places:${places.length}">${steps}</div>`;
}

export default {
    key: 'marathon',

    build(kit, review) {
        const marathon = review.marathon;
        if (!marathon?.taken) return null;
        const wins = marathon.myWins || 0;
        const title = wins
            ? `${kit.tn('marathon_wins_unit', wins)} ${kit.tn('marathon_of', marathon.taken)}`
            : kit.tn('marathon_taken_unit', marathon.taken);
        const best = marathon.best;
        const bestInfo = best ? kit.titleOf(best.kpId) : null;
        const bestTitle = best ? (best.title || bestInfo.title) : '';
        const bestPoster = best ? (kit.safeImageUrl(best.poster || '') || bestInfo.posterUrl) : '';
        const poster = bestPoster ? `<img class="yr-poster" src="${kit.escape(bestPoster)}" alt="" decoding="async" referrerpolicy="no-referrer">` : '';
        const steps = podium(kit, marathon);
        // Without a podium the best film's poster is the picture.
        const picture = steps || (poster ? `<div class="yr-marathon__sheet yr-pop" style="--d:4" aria-hidden="true">${poster}</div>` : '');
        return {
            ms: 12000,
            className: picture ? '' : 'yr-marathon--plain',
            html: `
                <div class="yr-marathon__top">
                    <div class="yr-marathon__main">
                        <div class="yr-kicker yr-rise">${kit.escape(kit.t('marathon_kicker'))}</div>
                        <div class="yr-hero yr-fit" data-fit><span class="yr-mask" style="--d:1"><span>${kit.count(wins || marathon.taken, { d: 1, ms: 1000 })}</span></span></div>
                        <div class="yr-title yr-rise" style="--d:2">${kit.escape(title)}</div>
                        ${best ? `
                        <div class="yr-marathon__best yr-rise" style="--d:3">
                            ${steps ? poster : ''}
                            <p class="yr-lead">${kit.rich(kit.t('marathon_best', { title: bestTitle, score: kit.decimal(best.average) }))}</p>
                        </div>` : ''}
                    </div>
                    ${picture}
                </div>`
        };
    }
};
