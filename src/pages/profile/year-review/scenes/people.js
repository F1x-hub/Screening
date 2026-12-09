/**
 * The actor (or, without one, the director) of the year. The name is set in giant lines, with
 * the three best-rated films and, quieter, the director of the year; on the right stands the
 * portrait, a framed picture kept near its own size (person photos are small, and a stretched
 * face is a soft one), over the same picture blurred large across that side of the stage.
 * Without a photo the name takes the whole width of the stage.
 */

const average = films => films.reduce((sum, film) => sum + film.score, 0) / films.length;

/** The director of the year as the second, quieter block; '' when the director is the hero. */
function second(kit, director) {
    if (!director) return '';
    const photo = kit.safeImageUrl(director.photo || '');
    return `
        <div class="yr-people__second yr-rise" style="--d:8">
            ${photo ? `<img class="yr-people__face" src="${kit.escape(photo)}" alt="" referrerpolicy="no-referrer">` : ''}
            <div>
                <span class="yr-note">${kit.escape(kit.t('people_director'))}</span>
                <b>${kit.escape(director.name)}</b>
                <span class="yr-note">${kit.escape(kit.tn('people_director_note', director.count, { average: kit.decimal(average(director.liked)) }))}</span>
            </div>
        </div>`;
}

export default {
    key: 'people',

    build(kit, review) {
        const hero = review.actor || review.director;
        if (!hero) return null;
        const isActor = Boolean(review.actor);
        const photo = kit.safeImageUrl(hero.photo || '');
        const [first, ...rest] = hero.name.split(/\s+/);
        const lines = [first, rest.join(' ')].filter(Boolean);
        const films = hero.liked.slice(0, 3).map((film, index) => `<div class="yr-pop" style="--d:${index + 5}">${kit.poster(film.movieId, 'yr-poster', kit.titleOf(film.movieId).title)}</div>`).join('');
        return {
            className: photo ? '' : 'yr-people--plain',
            html: `
                ${kit.backdrop(photo, { veil: 86 })}
                <div class="yr-people__text">
                    <div class="yr-kicker yr-rise">${kit.escape(kit.t(isActor ? 'people_kicker' : 'people_kicker_director'))}</div>
                    <div class="yr-display yr-fit yr-people__name${lines.length === 1 ? ' is-single' : ''}" data-fit>${lines.map((line, index) => `<span class="yr-mask" style="--d:${index + 1}"><span>${kit.escape(line)}</span></span>`).join('')}</div>
                    <p class="yr-lead yr-rise" style="--d:4">${kit.rich(kit.tn('people_lead', hero.count))}</p>
                    <div class="yr-people__foot">
                        <div class="yr-people__films">${films}</div>
                        ${second(kit, isActor ? review.director : null)}
                    </div>
                </div>
                ${photo ? `<div class="yr-people__portrait"><img src="${kit.escape(kit.larger(photo))}" alt="${kit.escape(hero.name)}" referrerpolicy="no-referrer"></div>` : ''}`
        };
    },

    /** The frame learns the photo's own width, so it never shows the photo far above it. */
    enter(ctx) {
        const frame = ctx.slide.querySelector('.yr-people__portrait');
        const image = frame?.querySelector('img');
        if (!image) return;
        const measure = () => { if (image.naturalWidth) frame.style.setProperty('--own', `${image.naturalWidth}px`); };
        if (image.complete) measure();
        else image.addEventListener('load', measure, { once: true });
    }
};
