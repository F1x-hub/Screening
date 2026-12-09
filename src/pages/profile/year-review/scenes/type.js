/**
 * The viewer type, the story's climax: two giant lines across the stage («Полуночный» /
 * «ценитель драм»), never broken inside a word, and under them the proof: the numbers behind
 * the words and a fanned hand of the films that gave the viewer away.
 */

/** The posters behind the type; fewer than three make no hand. */
function hand(kit, review) {
    const films = (review.typeTitles || []).filter(movieId => kit.titleOf(movieId).posterUrl).slice(0, 5);
    if (films.length < 3) return '';
    const middle = (films.length - 1) / 2;
    const cards = films.map((movieId, index) => `<div class="yr-type__card" style="--o:${(index - middle).toFixed(1)};--d:${index + 5}">${kit.poster(movieId)}</div>`).join('');
    return `
        <div class="yr-type__hand">
            <div class="yr-type__cards" aria-hidden="true">${cards}</div>
            <div class="yr-kicker yr-rise" style="--d:9">${kit.escape(kit.t('type_films'))}</div>
        </div>`;
}

export default {
    key: 'type',

    build(kit, review) {
        const reasons = [];
        if (review.genre) reasons.push([`${kit.percent(review.genre.top.share)}%`, kit.t('type_reason_genre', { genre: review.genre.top.name.toLowerCase() })]);
        if (review.rhythm.peak) {
            const pad = hour => `${String(hour).padStart(2, '0')}:00`;
            reasons.push([`${kit.percent(review.rhythm.peak.share)}%`, kit.t('type_reason_time', { from: pad(review.rhythm.peak.start), to: pad(review.rhythm.peak.end) })]);
        }
        if (review.temper && Math.round(review.temper.difference * 10)) {
            reasons.push([kit.signed(review.temper.difference), kit.t(review.temper.difference > 0 ? 'type_reason_kind' : 'type_reason_strict')]);
        }
        const [time, genre] = kit.typeWords(review);
        const cards = hand(kit, review);
        return {
            ms: 13000,
            html: `
                <div class="yr-kicker yr-rise">${kit.escape(kit.t('type_kicker'))}</div>
                <div class="yr-display yr-fit yr-type__name" data-fit>
                    <span class="yr-mask" style="--d:1"><span>${kit.escape(time)}</span></span>
                    <span class="yr-mask" style="--d:3"><span>${kit.escape(genre)}</span></span>
                </div>
                <div class="yr-type__proof${cards ? '' : ' yr-type__proof--plain'}">
                    <div class="yr-type__reasons">${reasons.map(([value, text], index) => `<div class="yr-rise" style="--d:${index + 5}"><b class="yr-figure">${kit.escape(value)}</b><span>${kit.escape(text)}</span></div>`).join('')}</div>
                    ${cards}
                </div>`
        };
    }
};
