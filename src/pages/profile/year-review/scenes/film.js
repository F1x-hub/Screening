/**
 * The film of the year, the story's one colour moment. The page is dark in both themes: the
 * poster lies blurred under the whole stage, and on the right a strip of film stops at its
 * frame, sharp and large, between the frames of the runners-up. On the left the title stands
 * as a title card in giant capitals over the ticket of the screening: the score, the director,
 * the year and the day it was rated.
 */

const MAX_LINES = 4;
const MAX_TITLE = 96;
// The title block is about twice as wide as it is tall; a capital is about 0.68em wide and a
// line 0.9em tall. Only the proportions matter: the stage fits the result to the real width.
const BLOCK_RATIO = 2.1;
const CAPITAL = 0.68;
const LINE = 0.9;

/** The widest line of the best split of `lengths` (word lengths) into `count` lines. */
function widest(lengths, count, from = 0, memo = new Map()) {
    const id = `${from}:${count}`;
    if (memo.has(id)) return memo.get(id);
    let best = { width: Infinity, cuts: [] };
    if (count === 1) {
        best = { width: lengths.slice(from).reduce((sum, length) => sum + length + 1, -1), cuts: [] };
    } else {
        let width = -1;
        for (let end = from; end <= lengths.length - count; end++) {
            width += lengths[end] + 1;
            const rest = widest(lengths, count - 1, end + 1, memo);
            const total = Math.max(width, rest.width);
            if (total < best.width) best = { width: total, cuts: [end + 1, ...rest.cuts] };
        }
    }
    memo.set(id, best);
    return best;
}

/**
 * The title as whole lines, never broken inside a word: the split, of one to four lines, that
 * can be set in the largest type. A very long title is cut at a word.
 */
export function titleLines(title) {
    let text = String(title || '').replace(/\s+/g, ' ').trim();
    if (text.length > MAX_TITLE) text = `${text.slice(0, MAX_TITLE).replace(/\s+\S*$/, '').replace(/[\s,:;.–—-]+$/, '')}…`;
    const words = text.split(' ').filter(Boolean);
    if (!words.length) return [''];
    const lengths = words.map(word => word.length);
    let chosen = null;
    for (let count = 1; count <= Math.min(MAX_LINES, words.length); count++) {
        const split = widest(lengths, count);
        const size = Math.min(BLOCK_RATIO / (split.width * CAPITAL), 1 / (count * LINE));
        if (!chosen || size > chosen.size * 1.04) chosen = { size, cuts: split.cuts };
    }
    const bounds = [0, ...chosen.cuts, words.length];
    return bounds.slice(1).map((end, index) => words.slice(bounds[index], end).join(' '));
}

/** A frame of the strip: a runner-up's poster, or a blank frame when there is none. */
function sideFrame(kit, movieId) {
    return `<div class="yr-film__frame${movieId ? '' : ' is-blank'}">${movieId ? kit.poster(movieId) : ''}</div>`;
}

/** The frame the strip stops at. Without a poster it is a frame of film leader with the score. */
function mainFrame(kit, film, info) {
    return info.posterUrl
        ? `<div class="yr-film__frame is-main"><img class="yr-poster" src="${kit.escape(kit.larger(info.posterUrl, 'w780'))}" alt="" decoding="async" referrerpolicy="no-referrer"></div>`
        : `<div class="yr-film__frame is-main is-leader"><b>${film.score}</b></div>`;
}

export default {
    key: 'film',

    build(kit, review) {
        const { film } = review;
        if (!film) return null;
        const info = kit.titleOf(film.movieId);
        const director = kit.directorOf(film.movieId);
        const credit = [director, info.year].filter(Boolean).join(' · ');
        const lines = titleLines(info.title);
        // The best-scored titles after the film itself: the frames beside it and the last line.
        const runners = (review.top || []).map(String).filter(movieId => movieId !== film.movieId).slice(0, 4);
        const strip = [runners[2], runners[0], null, runners[1], runners[3]]
            .map((movieId, index) => (index === 2 ? mainFrame(kit, film, info) : sideFrame(kit, movieId))).join('');
        const scoreLabel = `${film.score} ${kit.t('film_of_ten')}`;
        return {
            ms: 12000,
            own: true,
            dark: true,
            className: `${info.posterUrl ? '' : 'yr-film--bare'}${film.quote ? '' : ' yr-film--terse'}`.trim(),
            html: `
                ${kit.backdrop(info.posterUrl, { veil: 64 })}
                <div class="yr-film__strip" aria-hidden="true"><div class="yr-film__reel">${strip}</div></div>
                <div class="yr-film__shade" aria-hidden="true"></div>
                <div class="yr-film__copy">
                    <div class="yr-kicker yr-rise" style="--d:3">${kit.escape(kit.t('film_kicker'))}</div>
                    <div class="yr-film__title yr-fit" data-fit style="--lines:${lines.length}">${lines.map((line, index) => `<span class="yr-mask" style="--d:${4 + index}"><span>${kit.escape(line)}</span></span>`).join('')}</div>
                    ${film.quote ? `<p class="yr-quote yr-film__quote yr-rise" style="--d:8">${kit.escape(kit.t('film_quote', { quote: film.quote }))}</p>` : ''}
                    <div class="yr-film__ticket yr-rise" style="--d:9">
                        <div class="yr-film__ticket-main">
                            <small>${kit.escape(kit.t('film_ticket'))}</small>
                            ${credit ? `<b>${kit.escape(credit)}</b>` : ''}
                            <span>${kit.escape(kit.t('film_rated', { date: kit.date(film.ratedAt) }))}</span>
                        </div>
                        <div class="yr-film__ticket-stub" role="img" aria-label="${kit.escape(scoreLabel)}">
                            <b aria-hidden="true">${film.score}</b><small aria-hidden="true">${kit.escape(kit.t('film_of_ten'))}</small>
                        </div>
                    </div>
                    ${runners.length ? `<p class="yr-note yr-film__runners yr-rise" style="--d:10"><b>${kit.escape(kit.t('film_runners'))}</b> ${runners.map(movieId => kit.escape(kit.titleOf(movieId).title)).join(' · ')}</p>` : ''}
                </div>`
        };
    }
};
