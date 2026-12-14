/**
 * The genre of the year. The word is the picture: set as wide as the stage, with a trail of
 * its own copies stepping down from it and fading, like one title printed on successive
 * frames of film. At the foot, the evidence: the share, the score against the usual one, the
 * genres that came next and the one that is new this year.
 */

/** Copies in the trail under the word; genre.css divides the free height by the same number. */
const TRAIL = 6;

export default {
    key: 'genre',

    build(kit, review) {
        const { genre } = review;
        if (!genre) return null;
        const word = kit.escape(kit.genreLabel(genre.top.name));
        // Farthest first: every copy lies under the one before it.
        const trail = Array.from({ length: TRAIL }, (_, index) => `<span class="yr-genre__echo" style="--n:${TRAIL - index}" aria-hidden="true">${word}</span>`).join('');
        const comparison = genre.top.average > genre.average + 0.05 ? 'genre_lead_higher' : genre.top.average < genre.average - 0.05 ? 'genre_lead_lower' : 'genre_lead_same';
        const others = genre.others.map((item, index) => `
            <div style="--i:${index}"><span>${kit.escape(kit.genreLabel(item.name))}</span><span class="yr-genre__bar"><i style="--w:${Math.round(item.width * 100)}%"></i></span><b>${kit.percent(item.share)}%</b></div>`).join('');
        return {
            html: `
                <div class="yr-kicker yr-rise">${kit.escape(kit.t('genre_kicker'))}</div>
                <div class="yr-genre__stack">
                    <div class="yr-genre__word yr-fit" data-fit style="--trail:${TRAIL}">
                        ${trail}
                        <span class="yr-genre__top yr-mask" style="--d:1"><span>${word}</span></span>
                    </div>
                </div>
                <div class="yr-split yr-genre__proof">
                    <div class="yr-genre__share yr-rise" style="--d:8">
                        <b class="yr-genre__pct">${kit.count(kit.percent(genre.top.share), { d: 8 })}%</b>
                        <div class="yr-genre__text">
                            <p class="yr-lead">${kit.rich(kit.t(comparison, { score: kit.decimal(genre.top.average), average: kit.decimal(genre.average) }))}</p>
                            ${kit.delta(review.vs?.average, { unit: 'points', year: review.vs?.year, label: kit.t('delta_average'), d: 9 })}
                            ${genre.fresh ? `<p class="yr-note">${kit.escape(kit.t('genre_fresh', { genre: kit.genreLabel(genre.fresh.name), year: review.year - 1 }))}</p>` : ''}
                        </div>
                    </div>
                    ${others ? `<div class="yr-genre__others yr-rise" style="--d:9">${others}</div>` : ''}
                </div>`
        };
    }
};
