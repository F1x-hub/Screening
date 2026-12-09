/**
 * The viewer against the room on the title of the guess. Two giant numerals face each other
 * across the poster and its title: the viewer's score and the room's average without it. Under
 * them the room's ten scores stand as a wide chart with the viewer's column and the average
 * marked. The chart comes from an extra read (review.spread) that can fail or time out:
 * without it the two numerals and the poster take the stage alone.
 */

/**
 * A numeral's width in em, a little over the real one: both scores get one size at which the
 * wider of them still fits its half of the stage (--em in room.css).
 */
function widthOf(text) {
    return [...String(text)].reduce((sum, char) => sum + (/\d/.test(char) ? 0.56 : 0.32), 0);
}

/** How the room voted: ten columns, «вы» over the viewer's one and a needle at the average. */
function chart(kit, answer, spread) {
    const max = Math.max(...spread.counts, 1);
    const columns = spread.counts.map((count, index) => {
        const you = index + 1 === answer.score;
        return `<div class="yr-room__col${you ? ' is-you' : ''}" style="--h:${Math.round((count / max) * 100)}%;--i:${index}"><i></i>${you ? `<b>${kit.escape(kit.t('room_you'))}</b>` : ''}</div>`;
    }).join('');
    const axis = spread.counts.map((_, index) => `<span${index + 1 === answer.score ? ' class="is-you"' : ''}>${index + 1}</span>`).join('');
    // The middle of column N is at (N - 0.5) / 10 of the chart.
    const position = (Math.max(1, Math.min(10, answer.room)) - 0.5) / 10;
    return `
        <div class="yr-room__chart yr-rise" style="--d:5;--p:${position.toFixed(3)}">
            <div class="yr-room__hist" role="img" aria-label="${kit.escape(kit.t('room_hist_label'))}">
                ${columns}
                <div class="yr-room__needle"></div>
                <div class="yr-room__mark">${kit.escape(kit.t('room_mark', { score: kit.decimal(answer.room) }))}</div>
            </div>
            <div class="yr-room__axis" aria-hidden="true">${axis}</div>
        </div>`;
}

export default {
    key: 'room',

    build(kit, review) {
        if (!review.guess) return null;
        const { answer } = review.guess;
        const info = kit.titleOf(answer.movieId);
        const spread = review.spread?.total ? review.spread : null;
        const em = Math.max(widthOf(answer.score), widthOf(kit.decimal(answer.room)));
        return {
            ms: 15000,
            className: spread ? '' : 'yr-room--plain',
            html: `
                ${kit.backdrop(info.posterUrl, { veil: 86 })}
                <div class="yr-kicker yr-rise">${kit.escape(kit.t('room_kicker'))}</div>
                <div class="yr-room__duel" style="--em:${em.toFixed(2)}">
                    <div class="yr-room__side">
                        <div class="yr-room__label yr-rise" style="--d:2">${kit.escape(kit.t('room_yours'))}</div>
                        <div class="yr-hero yr-room__score"><span class="yr-mask" style="--d:2"><span>${kit.count(answer.score, { d: 2, ms: 1100 })}</span></span></div>
                    </div>
                    <div class="yr-room__film">
                        <div class="yr-room__poster yr-pop" style="--d:1">${kit.poster(answer.movieId)}</div>
                        <div class="yr-room__title yr-rise" style="--d:2">${kit.escape(info.title)}</div>
                        <p class="yr-note yr-room__meta yr-rise" style="--d:3">${kit.escape([info.year, kit.tn('room_viewers', answer.others + 1)].filter(Boolean).join(' · '))}</p>
                    </div>
                    <div class="yr-room__side yr-room__side--room">
                        <div class="yr-room__label yr-rise" style="--d:4">${kit.escape(kit.t('room_average'))}</div>
                        <div class="yr-hero yr-room__score"><span class="yr-mask" style="--d:4"><span>${kit.count(answer.room, { format: 'decimal', d: 4, ms: 1300 })}</span></span></div>
                    </div>
                </div>
                ${spread ? chart(kit, answer, spread) : ''}
                <div class="yr-room__foot">
                    ${spread ? `<p class="yr-lead yr-rise" style="--d:6">${kit.rich(kit.t(spread.same ? 'room_same' : 'room_alone', {
                        score: answer.score, same: kit.number(spread.same), total: kit.number(spread.total), mode: spread.mode
                    }))}</p>` : ''}
                    <p class="yr-note yr-rise" style="--d:7">${kit.escape(kit.tn('room_rule', 5))}</p>
                </div>`
        };
    }
};
