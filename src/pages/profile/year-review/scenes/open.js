/**
 * The opening title card. A film leader counts 3–2–1, the year's posters fill the screen as a
 * drifting wall, then the page's pole floods in and leaves the wall only inside the giant
 * numerals of the year. The numerals are cut out of a plate that blends with the wall
 * (.yr-open__plate); the readable copy lies above it in the same layout, so both hold the
 * same block twice.
 */

const COLUMNS = 16;
/** Posters in one run of a column; a column holds its run twice and drifts by one run. */
const ROWS = 8;
const MIN_POSTERS = 4;

export default {
    key: 'open',

    build(kit, review) {
        const posters = [...new Set(review.ratings.map(rating => String(rating.movieId)))]
            .filter(movieId => kit.titleOf(movieId).posterUrl).slice(0, 42);
        const wall = posters.length >= MIN_POSTERS ? Array.from({ length: COLUMNS }, (_, column) => {
            const run = Array.from({ length: ROWS }, (_, row) => {
                const { posterUrl } = kit.titleOf(posters[(column * 5 + row) % posters.length]);
                return `<img class="yr-poster" src="${kit.escape(posterUrl)}" alt="" decoding="async" referrerpolicy="no-referrer">`;
            }).join('');
            return `<div class="yr-open__col">${run}${run}</div>`;
        }).join('') : '';
        const block = `
            <div class="yr-kicker yr-rise" style="--d:31">${kit.escape(kit.t('open_kicker', { name: kit.user.firstName || kit.user.name }))}</div>
            <div class="yr-open__year"><span class="yr-mask" style="--d:32"><span>${review.year}</span></span></div>
            <div class="yr-title yr-rise" style="--d:36">${kit.escape(kit.t('open_title'))}</div>
            <p class="yr-note yr-rise" style="--d:39"><span class="yr-open__hint-keys">${kit.escape(kit.t('open_hint_keys'))}</span><span class="yr-open__hint-taps">${kit.escape(kit.t('open_hint'))}</span></p>`;
        return {
            ms: 11000,
            className: `yr-bleed${wall ? '' : ' yr-open--plain'}`,
            html: `
                <div class="yr-open__wall" aria-hidden="true">${wall}</div>
                <div class="yr-open__shade" aria-hidden="true"></div>
                <div class="yr-open__plate" aria-hidden="true"><div class="yr-open__block">${block}</div></div>
                <div class="yr-open__copy"><div class="yr-open__block">${block}</div></div>
                <div class="yr-leader" aria-hidden="true"><div class="yr-leader__frame"><div class="yr-leader__sweep"></div><b>3</b><b>2</b><b>1</b></div></div>`
        };
    }
};
