/**
 * The closing credits. The year's names roll up the whole stage, the role on the left of a
 * centre gutter and the name on the right, and the roll stops on the end card. Its speed is
 * constant: a longer list stays on screen longer, so build() sets the roll's duration and the
 * page's time from the number of rows. Under reduced motion the same rows stand as a sheet.
 */

// The roll's geometry in dvh, the same numbers as in credits.css.
/** One row's pitch. */
const ROW = 11;
/** The end card with the space above it. */
const END = 50;
/** From the roll's first position to its last one, without the roll's own height. */
const LEAD = 21;
/** How fast the roll moves, dvh a second: a row a second, and nine seconds to cross the stage. */
const SPEED = 10;
/** The end card stands still before the story goes on. */
const HOLD_MS = 3200;

export default {
    key: 'credits',

    build(kit, review) {
        const rows = [];
        if (review.actor) rows.push(['credits_actor', review.actor.name]);
        if (review.director) rows.push(['credits_director', review.director.name]);
        if (review.film) rows.push(['credits_film', kit.titleOf(review.film.movieId).title]);
        if (review.guess) rows.push(['credits_room', kit.titleOf(review.guess.answer.movieId).title]);
        if (review.genre) rows.push(['credits_genre', kit.genreLabel(review.genre.top.name)]);
        if (review.friend) rows.push(['credits_friend', review.friend.name]);
        const far = [...review.geo.countries].reverse().find(country => country.isNew) || review.geo.countries[review.geo.countries.length - 1];
        if (far) rows.push(['credits_far', kit.country(far.code)]);
        if (review.watch.films) rows.push(['credits_time', kit.tn('credits_hours', review.hours)]);
        rows.push(['credits_viewer', kit.user.name]);
        const rollMs = Math.round(((LEAD + rows.length * ROW + END) / SPEED) * 1000);
        return {
            ms: rollMs + HOLD_MS,
            className: 'yr-bleed',
            html: `
                <div class="yr-credits__roll" style="--roll:${rollMs}ms">
                    <dl class="yr-credits__rows">
                        ${rows.map(([label, value]) => `<div class="yr-credits__row"><dt>${kit.escape(kit.t(label))}</dt><dd>${kit.escape(value)}</dd></div>`).join('')}
                    </dl>
                    <div class="yr-credits__end"><span>${kit.escape(kit.t('credits_end'))}</span></div>
                </div>`
        };
    },

    enter(ctx) {
        // No roll under reduced motion: the rows stand as one sheet that fits the stage.
        ctx.slide.classList.toggle('yr-credits--still', Boolean(ctx.reduced));
    }
};
