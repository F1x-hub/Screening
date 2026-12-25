/**
 * The scene kit of the year in review («Сеанс года») and the contract every scene follows.
 * The stage (../YearReviewStory.js) owns the dialog, the timer, the keys and the cuts between
 * scenes; a scene owns one page of the story and nothing else.
 *
 * FILES
 *   scenes/<key>.js                               the scene (default export, see below)
 *   ../../../shared/styles/year-review/<key>.css  its styles; the stage loads stage.css and one
 *                                                 file per registered key itself, on any page
 *   scenes.js                                     the registry: the order of the story. A new key
 *                                                 needs an entry there, a <key>.css and a line in
 *                                                 tests/visualDesignContract.test.js
 *   A scene imports no other scene. What two scenes share lives here or in stage.css.
 *
 * A SCENE
 *   export default {
 *       key: 'time',
 *       build(kit, review, memory) { return null | page; },  // null leaves the page out
 *       enter(ctx) {}, leave(ctx) {},                        // optional: the page became / stopped being current
 *       click(event, ctx) { return true; }                   // optional: a click inside the slide; true = handled
 *   };
 *   `review` is buildYearReview() plus the view's extras (spread, marathon, percentile, friend).
 *   `memory` is the scene's own object that lives as long as the story instance (the card style).
 *   A scene that throws in build() is left out with a console warning; the story goes on.
 *
 * A PAGE (what build() returns)
 *   html       the slide's markup (escape everything with kit.escape)
 *   ms         time on screen, 11000 by default
 *   className  extra classes for <section class="yr-slide yr-slide--<key>">
 *   own        true: the page keeps its own background and takes no turn in the alternation
 *   dark       true (with own): dark in both themes (--ui-broadcast-*), light chrome over it
 *   ink        set by the stage: every second alternating page is the reversed pole (.yr-ink).
 *              An `own` page may set it itself
 *   wait       true: the timer stands until ctx.release() (the guess)
 *   cut        how the page comes in: 'wipe' (default), 'fade' (up from black, default for dark)
 *              or 'none'
 *
 * CTX (enter, leave, click)
 *   key, slide (the <section>), dialog, review, kit, memory, reduced (prefers-reduced-motion),
 *   paused (getter), next(), prev(), restart(), release() (ends `wait`), toast(message, type),
 *   busy(button, asyncAction) (the pending state of a button). Attributes the stage handles
 *   anywhere in a slide: data-next, data-prev, data-restart.
 *   A slide ignores the pointer (clicks fall through to the left and right zones) except on
 *   buttons, links, form fields and elements marked [data-live].
 *
 * COLOUR
 *   Two poles only. Inside a slide: --bg, --fg, --muted (secondary text), --line (rules, quiet
 *   bars), --soft (quiet fills). Never a colour literal, never a new accent: colour comes from
 *   posters and photos. Shapes are rounded squares (--radius-*); the one circle is .yr-avatar.
 *
 * THE STAGE IS THE VIEWPORT
 *   Use vw and dvh, or the scale below (declared on .yr-layer, readable anywhere in a slide):
 *   --yr-pad-x, --yr-pad-top (clears the progress bar and the meta row), --yr-pad-bottom,
 *   --yr-gap (between columns), and the type scale
 *   --yr-hero    the scene's one giant numeral (about half the stage height)
 *   --yr-display giant words: a name, a type, a genre
 *   --yr-title   the statement            --yr-figure  secondary big numbers
 *   --yr-lead    running text             --yr-kicker  the line above the hero
 *   --yr-note    small print (never below 12px)
 *   Classes with those sizes: .yr-hero, .yr-display, .yr-title, .yr-figure, .yr-lead, .yr-kicker,
 *   .yr-note. A slide is a flex column padded by the --yr-pad-* values; .yr-bleed on the page's
 *   className removes the padding for a full-bleed composition. .yr-split is the two-column grid
 *   (statement | evidence) that folds into one column in a narrow window; .yr-push takes the
 *   free space above itself (margin-top: auto); .yr-poster is a 2:3 poster, .yr-btn a button,
 *   .yr-seg a segmented choice, .yr-avatar the round avatar, .yr-leader the film leader.
 *
 * NARROW WINDOWS
 *   Landscape is the main case (1280×720 … 2560×1440, also 1000×700). Under 768px wide a scene
 *   is one column: write it in `@media (width < 768px)`. Nothing may scroll: let one block take
 *   the free height (flex: 1; min-height: 0) and shrink before the page overflows.
 *
 * MOTION (all of it stops on pause and is off under prefers-reduced-motion; write only
 * animations scoped to `.yr-slide.is-active`, never transitions that start on their own)
 *   .yr-rise   lifts in            .yr-fade  fades in         .yr-pop  scales in (cards, posters)
 *   .yr-mask   a clipped line: its one child wipes up into it (titles, giant words)
 *   style="--d:3" delays any of them by 3 steps of 110ms; the stage adds the cut's own delay.
 *   Keyframes for scene rules: yr-grow-y, yr-grow-x (bars from their base), yr-loop (a strip that
 *   holds its content twice and runs half its length).
 *   kit.count(value, {format, d, ms}) is a number that counts up from zero when the page opens
 *   (format: 'number' | 'decimal' | 'signed'); it keeps the final width from the first frame.
 *   data-fit on an element shrinks its font-size until its widest child line fits its width
 *   (children are laid out as whole lines); the stage refits on resize. Give it .yr-fit.
 *
 * PICTURES
 *   A picture shown far above its own size is soft. kit.larger(url) asks the hosts that can for
 *   a larger copy (TMDB, Google account photos); kit.avatar(person, className, true) does it for
 *   an avatar. Kinopoisk's person photos are 360px wide and have none: a frame for such a
 *   picture is capped near the picture's own width (see the portrait in people.css).
 *
 * BACKDROPS
 *   kit.backdrop(url) is a full-bleed blurred picture behind the slide under a veil of the
 *   page's own pole, so text keeps its contrast in both themes; kit.backdrop(url, {veil: 60})
 *   sets the veil (percent of --bg, 78 by default). Put it first in the html and add .yr-bleed
 *   only if the content should also run to the edges. For a picture that is the page itself
 *   (the film of the year) return own + dark and draw the image yourself.
 *
 * HARNESS
 *   scratch/year-review-harness/index.html opens the story from a fixture with all fifteen pages,
 *   without Firebase: serve the repository root with a static server and open
 *   http://localhost:<port>/scratch/year-review-harness/index.html?page=<key>&pause=1
 *   &pause=1 pauses once the entrances are over; &still=1 jumps every entrance to its end at
 *   once (use it when the Browser pane is not on screen: there animations and frames do not
 *   run). Also &theme=light, &lang=en, &pending=1 (the waiting stage; &pending=2500 opens after
 *   2.5 s), &card=1 (atCard), &few=1 (a year without the audience parts), &posters=0 (titles
 *   without posters), &motion=reduce, &css=profile,home,movie-details,navigation (other pages'
 *   styles under the story). In the console: story, review, fixture, and
 *   `await still('time', 'light')` moves to a scene and a theme as a still frame without a reload.
 */

import { countryName } from '../../../shared/data/countries.js';

const STAGGER_MS = 110;

export class SceneKit {
    /**
     * @param {object} options
     * @param {object} options.i18n - the page's I18n instance
     * @param {Function} options.escape - quote-safe HTML escaper
     * @param {Function} options.safeImageUrl - image URL filter
     * @param {Function} options.movieUrl - Movie Details URL by movie ID
     */
    constructor({ i18n, escape, safeImageUrl, movieUrl }) {
        this.i18n = i18n;
        this.escape = escape;
        this.safeImageUrl = safeImageUrl;
        this.movieUrl = movieUrl;
        this.titles = new Map();
        this.movies = {};
        this.user = { uid: '', name: '', firstName: '', photo: '' };
    }

    /** The data of one opening: poster and title lookups, movie documents and the viewer. */
    use({ titles, movies, user }) {
        this.titles = titles || new Map();
        this.movies = movies || {};
        this.user = { uid: '', name: '', firstName: '', photo: '', ...(user || {}) };
    }

    // ---- Text ---------------------------------------------------------------------

    get locale() {
        return this.i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
    }

    /** A text of `profile.year_review` with `{name}` parts filled in. */
    t(key, params = {}) {
        let text = this.i18n.get(`profile.year_review.${key}`);
        Object.entries(params).forEach(([name, value]) => { text = text.replaceAll(`{${name}}`, String(value)); });
        return text;
    }

    /** A text whose noun form follows the number: `key_one`, `key_few`, `key_many`, `key_other`. */
    tn(key, n, params = {}) {
        let category;
        try { category = new Intl.PluralRules(this.locale).select(n); } catch { category = 'other'; }
        return this.t(`${key}_${category}`, { n: this.number(n), ...params });
    }

    /** Escaped text with `**bold**` parts in <b>. */
    rich(text) {
        return this.escape(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    }

    number(value) {
        return Number(value).toLocaleString(this.locale);
    }

    decimal(value) {
        return Number(value).toLocaleString(this.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    }

    signed(value) {
        const rounded = Math.round(value * 10) / 10;
        if (!rounded) return this.decimal(0);
        return `${rounded > 0 ? '+' : '−'}${this.decimal(Math.abs(rounded))}`;
    }

    percent(share) {
        return Math.round(share * 100);
    }

    /**
     * A change against the year before, signed: «+12%», «−0,4», «+3 дня», «±0%».
     * @param {number} value
     * @param {'percent'|'points'|'days'} [unit]
     */
    change(value, unit = 'percent') {
        const sign = value > 0 ? '+' : value < 0 ? '−' : '±';
        const size = Math.abs(value);
        if (unit === 'points') return `${sign}${this.decimal(size)}`;
        if (unit === 'days') return `${sign}${this.tn('delta_days', size)}`;
        return `${sign}${this.number(size)}%`;
    }

    /**
     * The plate under a page's figure that compares it with the year before: «+12% к 2025».
     * Nothing when there is no change to show (review.vs is null, or that part has no number).
     * @param {number|null} value
     * @param {{unit?: 'percent'|'points'|'days', year: number, label?: string, d?: number}} options
     */
    delta(value, { unit = 'percent', year, label = '', d = 3 } = {}) {
        if (value === null || value === undefined || !Number.isFinite(value)) return '';
        return `
            <div class="yr-delta yr-rise" style="--d:${d}">${label ? `<span>${this.escape(label)}</span>` : ''}<b>${this.escape(this.change(value, unit))}</b><span>${this.escape(this.t('delta_vs', { year }))}</span></div>`;
    }

    date(value, options = { day: 'numeric', month: 'long' }) {
        return new Intl.DateTimeFormat(this.locale, options).format(value);
    }

    /** A value as kit.count() shows it. */
    format(value, format = 'number') {
        if (format === 'decimal') return this.decimal(value);
        if (format === 'signed') return this.signed(value);
        return this.number(Math.round(value));
    }

    // ---- Content ------------------------------------------------------------------

    icon(name) {
        return globalThis.Icons?.[name] || '';
    }

    titleOf(movieId) {
        return this.titles.get(String(movieId)) || { title: this.i18n.get('profile.unknown_title'), posterUrl: '', year: null };
    }

    poster(movieId, className = 'yr-poster', alt = '') {
        const { title, posterUrl } = this.titleOf(movieId);
        return posterUrl
            ? `<img class="${className}" src="${this.escape(posterUrl)}" alt="${this.escape(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
            : `<span class="${className} yr-poster--empty" aria-hidden="true">${this.escape(title)}</span>`;
    }

    /**
     * The same picture at a size fit for a large frame, on the hosts whose addresses carry the
     * size (TMDB, Google account photos); any other address as it is. Kinopoisk's person photos
     * have no larger copy: a scene keeps such a picture near its own size instead.
     * @param {string} url
     * @param {string} [tmdbSize] - a TMDB size: 'original', 'w780', 'h632'
     */
    larger(url, tmdbSize = 'original') {
        const source = this.safeImageUrl(url || '');
        if (!source) return '';
        try {
            const parsed = new URL(source);
            if (parsed.hostname === 'image.tmdb.org') {
                parsed.pathname = parsed.pathname.replace(/^\/t\/p\/[a-z]+\d*\//, `/t/p/${tmdbSize}/`);
                return parsed.href;
            }
            if (/(^|\.)googleusercontent\.com$/.test(parsed.hostname)) return source.replace(/=s\d+(-c)?$/, '=s512-c');
        } catch {
            // Not an absolute address: it stays as it is.
        }
        return source;
    }

    /** @param {boolean} [large] - the avatar is shown large: ask the host for a larger copy */
    avatar(person, className = 'yr-avatar', large = false) {
        const photo = large ? this.larger(person?.photo || '') : this.safeImageUrl(person?.photo || '');
        const initials = String(person?.initials || person?.name || '?').split(/\s+/).filter(Boolean).slice(0, 2)
            .map(word => word.charAt(0).toUpperCase()).join('');
        return `<span class="${className}" aria-hidden="true">${photo ? `<img src="${this.escape(photo)}" alt="" referrerpolicy="no-referrer">` : this.escape(initials)}</span>`;
    }

    directorOf(movieId) {
        const movie = this.movies[movieId] || this.movies[Number(movieId)] || {};
        const person = (Array.isArray(movie.persons) ? movie.persons : [])
            .find(entry => String(entry?.enProfession || '').toLowerCase() === 'director');
        return String(person?.name || person?.enName || '').trim();
    }

    genreLabel(name) {
        const text = Utils.genreName(name);
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    country(code) {
        return countryName(code, this.i18n.currentLocale);
    }

    /** «Полуночный ценитель драм»: the two words of the viewer type. */
    typeWords(review) {
        return [this.t(`type_time_${review.type.time}`), this.t(`type_genre_${review.type.genre}`)];
    }

    typeName(review) {
        return this.typeWords(review).join(' ');
    }

    // ---- Stage primitives ---------------------------------------------------------

    /** A blurred full-bleed picture under a veil of the page's pole; '' without a picture. */
    backdrop(url, { veil = 78 } = {}) {
        const source = this.safeImageUrl(url || '');
        if (!source) return '';
        return `<div class="yr-backdrop" style="--veil:${Number(veil) || 0}%" aria-hidden="true"><img src="${this.escape(source)}" alt="" referrerpolicy="no-referrer"></div>`;
    }

    /**
     * A number that counts up from zero when its page opens.
     * @param {number} value
     * @param {object} [options]
     * @param {'number'|'decimal'|'signed'} [options.format]
     * @param {number} [options.d] - the delay, in the same steps as `--d`
     * @param {number} [options.ms] - how long it counts
     */
    count(value, { format = 'number', d = 0, ms = 1400 } = {}) {
        const text = this.escape(this.format(value, format));
        return `<span class="yr-count" role="img" aria-label="${text}" data-count="${Number(value)}" data-count-format="${format}" data-count-delay="${Math.round(d * STAGGER_MS)}" data-count-ms="${Math.round(ms)}"><span class="yr-count__ghost" aria-hidden="true">${text}</span><span class="yr-count__live" aria-hidden="true">${text}</span></span>`;
    }
}
