/**
 * The guess, the story's one question: on the left the question as the statement, on the right
 * three posters as the choices, one of them the title where the viewer and the room parted
 * most. The story waits for the answer (`wait`). Then the verdict takes the question's place as
 * the headline, every poster gets its gap stamped on it, the wrong two lose their colour and
 * the button to the next scene takes focus.
 */

/** A verdict with a long title comes down a size so it keeps to its column. */
const LONG_TITLE = 20;
const VERY_LONG_TITLE = 44;
/**
 * How long the posters go on taking clicks after the answer. Two of them lie over the stage's
 * tap zones, and the second click of a double click must not turn the page under the verdict.
 */
const SETTLE_MS = 600;

function verdict(kit, review, right) {
    const { answer } = review.guess;
    const { title } = kit.titleOf(answer.movieId);
    const size = title.length > VERY_LONG_TITLE ? ' is-small' : title.length > LONG_TITLE ? ' is-medium' : '';
    return `
        <div class="yr-kicker">${kit.escape(kit.t('guess_title'))}</div>
        <div class="yr-guess__headline${size}">${kit.escape(kit.t(right ? 'guess_right' : 'guess_wrong', { title }))}</div>
        <p class="yr-lead">${kit.escape(kit.t('guess_detail', { mine: answer.score, room: kit.decimal(answer.room), gap: kit.decimal(Math.abs(answer.gap)) }))}</p>`;
}

export default {
    key: 'guess',

    build(kit, review) {
        if (!review.guess) return null;
        const { answer, choices } = review.guess;
        const cards = choices.map((choice, index) => `
            <button class="yr-guess__choice yr-pop${choice === answer ? ' is-right' : ''}" type="button" style="--d:${index + 3};--i:${index}" data-choice="${kit.escape(choice.movieId)}">
                <span class="yr-guess__frame">
                    ${kit.poster(choice.movieId)}
                    <span class="yr-guess__tag">${kit.escape(kit.t('guess_yours'))}</span>
                    <span class="yr-guess__gap"><b class="yr-figure">${kit.escape(kit.signed(choice.gap))}</b><span>${kit.escape(kit.t('guess_gap', { mine: choice.score, room: kit.decimal(choice.room) }))}</span></span>
                </span>
                <span class="yr-guess__name">${kit.escape(kit.titleOf(choice.movieId).title)}</span>
            </button>`).join('');
        return {
            wait: true,
            html: `
                <div class="yr-guess" data-guess>
                    <div class="yr-guess__copy">
                        <div class="yr-guess__turn">
                            <div class="yr-guess__ask">
                                <div class="yr-kicker yr-rise">${kit.escape(kit.t('guess_kicker'))}</div>
                                <div class="yr-guess__question yr-rise" style="--d:1">${kit.escape(kit.t('guess_title'))}</div>
                                <p class="yr-lead yr-rise" style="--d:2">${kit.escape(kit.t('guess_lead'))}</p>
                            </div>
                            <div class="yr-guess__verdict" data-verdict aria-live="polite"></div>
                        </div>
                        <div class="yr-guess__foot">
                            <p class="yr-note yr-rise" style="--d:6" data-prompt>${kit.escape(kit.t('guess_prompt'))}</p>
                            <button class="yr-btn yr-btn--primary yr-guess__next" type="button" data-guess-next hidden>${kit.escape(kit.t('guess_next'))}${kit.icon('CHEVRON_RIGHT')}</button>
                        </div>
                    </div>
                    <div class="yr-guess__choices">${cards}</div>
                </div>`
        };
    },

    click(event, ctx) {
        if (event.target.closest('[data-guess-next]')) {
            ctx.next();
            return true;
        }
        const button = event.target.closest('[data-choice]');
        if (!button) return false;
        const guess = button.closest('[data-guess]');
        const next = guess.querySelector('[data-guess-next]');
        if (guess.classList.contains('is-done')) {
            // One answer only. The press took the focus with it: the button gets it back.
            next.focus({ preventScroll: true });
            return true;
        }
        guess.classList.add('is-done');
        button.classList.add('is-picked');
        // Not `disabled`: a disabled button swallows the click, and the scene has to see it.
        for (const choice of guess.querySelectorAll('[data-choice]')) {
            choice.setAttribute('aria-disabled', 'true');
            choice.tabIndex = -1;
        }
        guess.querySelector('[data-verdict]').innerHTML = verdict(ctx.kit, ctx.review, button.classList.contains('is-right'));
        guess.querySelector('[data-prompt]').hidden = true;
        next.hidden = false;
        next.focus({ preventScroll: true });
        // From here a poster is a part of the stage again: a tap on it turns the page.
        setTimeout(() => guess.classList.add('is-settled'), SETTLE_MS);
        // The story waited for the answer; from here the page has its usual time.
        ctx.release();
        return true;
    }
};
