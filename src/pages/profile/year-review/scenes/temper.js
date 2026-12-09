/**
 * Kinder or stricter than the room over the whole year. The average gap is the scene: a signed
 * numeral with the sentence under it. Beside it stand the share of agreement as a block of
 * forty seats and the title where the viewer went furthest against the room; along the foot
 * the year's titles are spread over a scale from «строже зала» to «добрее зала», with a needle
 * where the viewer's average falls.
 */

/** Columns of the scale, one per point of the gap; half of them on either side of the room. */
const COLUMNS = 8;
const RANGE = COLUMNS / 2;
const SEATS = 40;

/** How many titles fall into each point of the gap, from -4 and lower to +4 and higher. */
function distribution(titles) {
    const counts = Array(COLUMNS).fill(0);
    for (const title of Array.isArray(titles) ? titles : []) {
        const gap = Number(title?.gap);
        if (Number.isFinite(gap)) counts[Math.max(0, Math.min(COLUMNS - 1, Math.floor(gap) + RANGE))]++;
    }
    return counts.some(Boolean) ? counts : null;
}

function scale(kit, review, statement) {
    const counts = distribution(review.room);
    const max = counts ? Math.max(...counts) : 1;
    const x = 50 + Math.max(-1, Math.min(1, review.temper.difference / RANGE)) * 50;
    // The two columns next to the middle are the titles within a point of the room.
    const columns = counts ? counts.map((count, index) => `<i${index === RANGE - 1 || index === RANGE ? ' class="is-near"' : ''} style="--h:${count ? Math.max(4, Math.round((count / max) * 100)) : 0}%;--i:${index}"></i>`).join('') : '';
    return `
        <div class="yr-temper__scale yr-rise" style="--d:4">
            <div class="yr-temper__field${counts ? '' : ' yr-temper__field--plain'}" role="img" aria-label="${kit.escape(statement)}" style="--x:${x.toFixed(1)}%">
                ${columns ? `<div class="yr-temper__columns">${columns}</div>` : ''}
                <div class="yr-temper__zero"></div>
                <div class="yr-temper__pin"><b>${kit.escape(kit.t('room_you'))}</b></div>
            </div>
            <div class="yr-temper__axis"><span>${kit.escape(kit.t('temper_axis_strict'))}</span><span>${kit.escape(kit.t('temper_axis_same'))}</span><span>${kit.escape(kit.t('temper_axis_kind'))}</span></div>
        </div>`;
}

export default {
    key: 'temper',

    build(kit, review) {
        const { temper } = review;
        if (!temper) return null;
        const diff = Math.round(temper.difference * 10) / 10;
        const title = diff > 0 ? kit.t('temper_kinder', { d: kit.decimal(diff) }) : diff < 0 ? kit.t('temper_stricter', { d: kit.decimal(-diff) }) : kit.t('temper_same');
        const on = Math.round(temper.agreeShare * SEATS);
        const opposite = temper.strictest || temper.kindest;
        const oppositeInfo = opposite ? kit.titleOf(opposite.movieId) : null;
        return {
            ms: 14000,
            html: `
                <div class="yr-split yr-temper__top">
                    <div class="yr-temper__main">
                        <div class="yr-kicker yr-rise">${kit.escape(kit.t('temper_kicker'))}</div>
                        <div class="yr-hero yr-fit" data-fit><span class="yr-mask" style="--d:1"><span>${kit.count(diff, { format: 'signed', d: 1, ms: 1600 })}</span></span></div>
                        <div class="yr-title yr-rise" style="--d:2">${kit.escape(title)}</div>
                    </div>
                    <div class="yr-temper__side">
                        <p class="yr-lead yr-rise" style="--d:3">${kit.escape(kit.tn('temper_lead', temper.count, { pct: kit.percent(temper.higherShare) }))}</p>
                        <div class="yr-temper__agree yr-rise" style="--d:5">
                            <div class="yr-kicker">${kit.escape(kit.t('temper_agree', { pct: kit.percent(temper.agreeShare) }))}</div>
                            <div class="yr-temper__seats" aria-hidden="true">${Array.from({ length: SEATS }, (_, index) => `<i${index < on ? ' class="is-on"' : ''}></i>`).join('')}</div>
                        </div>
                        ${opposite ? `
                        <div class="yr-temper__film yr-rise" style="--d:6">
                            ${kit.poster(opposite.movieId)}
                            <div><b>${kit.escape(kit.t(temper.strictest ? 'temper_strictest' : 'temper_kindest', { title: oppositeInfo.title }))}</b><span>${kit.escape(kit.tn('temper_opp_note', opposite.others + 1, { mine: opposite.score, room: kit.decimal(opposite.room) }))}</span></div>
                        </div>` : ''}
                    </div>
                </div>
                ${scale(kit, review, title)}`
        };
    }
};
