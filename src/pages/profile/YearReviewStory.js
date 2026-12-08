/**
 * The year in review as a full-screen story: one modal <dialog>, pages that alternate
 * the two poles (page colour, then reversed), progress segments with a timer per page,
 * taps and side buttons, hold or Space to pause, Esc to close. The data comes ready from
 * YearReview.js and YearReviewView; a page whose data is missing is left out, never shown
 * with empty numbers. Colour comes only from posters and photos.
 */

import { countryName } from '../../shared/data/countries.js';

const DEFAULT_MS = 11000;
const HOLD_MS = 220;
const LEADER_STEP_MS = 800;
const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1920;
// Neutral pairs of the share card, the same in the page and in the saved picture.
const CARD_STYLES = {
    light: { bg: '#f4f4f5', fg: '#09090b' },
    dark: { bg: '#09090b', fg: '#f4f4f5' },
    poster: { bg: '#09090b', fg: '#ffffff' }
};
// One turn per stamp: the page shows one stamp fewer than this, then «+N».
const STAMP_TURNS = [-4, 3, -2, 5, -6, 2, -3, 4, -5, 3, -2, 6];

function icon(name) {
    return globalThis.Icons?.[name] || '';
}

export class YearReviewStory {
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
        this.dialog = null;
        this.raf = 0;
        this.index = 0;
        this.elapsed = 0;
        this.started = 0;
        this.paused = false;
        this.waiting = false;
        this.cardStyle = '';
        /** Called after the card was saved or copied: the «Итоги года» achievement. */
        this.onCardShared = null;
        this.onVisibility = () => { if (document.hidden) this.setPaused(true); };
    }

    // ---- Text ---------------------------------------------------------------------

    get locale() {
        return this.i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
    }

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

    date(value, options = { day: 'numeric', month: 'long' }) {
        return new Intl.DateTimeFormat(this.locale, options).format(value);
    }

    // ---- Content helpers ---------------------------------------------------------------

    titleOf(movieId) {
        return this.titles.get(String(movieId)) || { title: this.i18n.get('profile.unknown_title'), posterUrl: '', year: null };
    }

    poster(movieId, className = 'yr-poster', alt = '') {
        const { title, posterUrl } = this.titleOf(movieId);
        return posterUrl
            ? `<img class="${className}" src="${this.escape(posterUrl)}" alt="${this.escape(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
            : `<span class="${className} yr-poster--empty" aria-hidden="true">${this.escape(title)}</span>`;
    }

    avatar(person, className = 'yr-avatar') {
        const photo = this.safeImageUrl(person?.photo || '');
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

    // ---- Pages -------------------------------------------------------------------------

    pages(review) {
        const pages = [
            this.pageOpen(review), this.pageTime(review), this.pageRhythm(review), this.pageGenre(review),
            this.pagePeople(review), this.pageGuess(review), this.pageRoom(review), this.pageTemper(review),
            this.pageFilm(review), this.pageGeo(review), this.pageFriend(review), this.pageMarathon(review),
            this.pageType(review), this.pageCredits(review), this.pageFinal(review)
        ].filter(Boolean);
        // The poles alternate; the film and the card keep their own backgrounds.
        let pole = 0;
        for (const page of pages) {
            if (page.own) continue;
            page.ink = pole % 2 === 1;
            pole++;
        }
        return pages;
    }

    pageOpen(review) {
        const posters = [...new Set(review.ratings.map(rating => String(rating.movieId)))]
            .filter(movieId => this.titleOf(movieId).posterUrl).slice(0, 24);
        const wall = posters.length ? Array.from({ length: 4 }, (_, column) => `
            <div class="yr-wall__col">${Array.from({ length: 12 }, (_, row) => this.poster(posters[(column * 3 + row) % posters.length], 'yr-poster yr-wall__poster')).join('')}</div>`).join('') : '';
        return {
            key: 'open', ms: 8500, className: 'yr-open',
            html: `
                <div class="yr-wall" aria-hidden="true">${wall}</div>
                <div class="yr-leader" aria-hidden="true"><div class="yr-leader__frame"><div class="yr-leader__sweep"></div><b>3</b></div></div>
                <div class="yr-open__copy">
                    <div class="yr-kicker yr-rise" style="--d:24">${this.escape(this.t('open_kicker', { name: this.user.firstName || this.user.name }))}</div>
                    <div class="yr-mask" style="--d:25"><div class="yr-mega">${review.year}</div></div>
                    <div class="yr-title yr-rise" style="--d:27">${this.escape(this.t('open_title'))}</div>
                    <p class="yr-note yr-rise" style="--d:29; margin-top: 14px;">${this.escape(this.t('open_hint'))}</p>
                </div>`
        };
    }

    pageTime(review) {
        if (!review.watch.films) return null;
        const days = Math.floor(review.watch.minutes / 1440);
        const note = [
            this.tn('time_ratings', review.count),
            review.series ? `${this.tn('time_films', review.films)} ${this.tn('time_series', review.series)}` : this.tn('time_films_only', review.films)
        ];
        if (review.previousHours !== null && review.hours !== review.previousHours) {
            const diff = Math.abs(review.hours - review.previousHours);
            note.push(this.tn(review.hours > review.previousHours ? 'time_more' : 'time_less', diff, { year: review.year - 1 }));
        }
        const percentile = review.percentile;
        const distribution = percentile ? (() => {
            const max = Math.max(...percentile.buckets, 1);
            const bars = percentile.buckets.map((count, index) => `<i${index === percentile.bucket ? ' class="is-you"' : ''} style="--h:${Math.max(3, Math.round((count / max) * 100))}%"></i>`).join('');
            return `
                <div class="yr-percentile yr-push yr-rise" style="--d:4">
                    <span class="yr-you-tag">${this.escape(this.t('time_percentile', { pct: this.percent(percentile.share) }))}</span>
                    <div class="yr-dist" role="img" aria-label="${this.escape(this.t('time_dist_label'))}">${bars}</div>
                    <div class="yr-dist-axis"><span>${this.escape(this.t('hours_short', { n: 0 }))}</span><span>${this.escape(this.t('time_dist_axis'))}</span><span>${this.escape(this.t('hours_short', { n: this.number(percentile.buckets.length * percentile.size) }))}</span></div>
                    <p class="yr-note">${this.escape(note.join(' · '))}</p>
                </div>`;
        })() : `<p class="yr-note yr-push yr-rise" style="--d:4">${this.escape(note.join(' · '))}</p>`;
        return {
            key: 'time',
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('time_kicker'))}</div>
                <div class="yr-mask" style="--d:1"><div class="yr-mega" style="font-size: 44cqi;">${this.number(review.hours)}</div></div>
                <div class="yr-title yr-rise" style="--d:2; margin-top: 4px;">${this.escape([this.tn('time_unit', review.hours), days >= 1 ? this.tn('time_days', days) : ''].filter(Boolean).join(' '))}</div>
                <div class="yr-strip yr-rise" style="--d:3" aria-hidden="true"><div class="yr-strip__reel">${'<i></i>'.repeat(40)}</div></div>
                ${percentile ? '' : this.timeFacts(review)}
                ${this.monthsChart(review)}
                ${distribution}`
        };
    }

    /** Hours a week and the average film's length, when the page has no audience chart. */
    timeFacts(review) {
        const length = Math.round(review.watch.minutes / review.watch.films);
        const weekly = Math.round((review.watch.minutes / 60 / 52) * 10) / 10;
        return `
                <div class="yr-duo yr-time-facts yr-rise" style="--d:4">
                    <div><b>${this.escape(this.t('hours_short', { n: this.decimal(weekly) }))}</b><span>${this.escape(this.t('time_weekly'))}</span></div>
                    <div><b>${this.escape(this.t('time_length', { h: Math.floor(length / 60), m: length % 60 }))}</b><span>${this.escape(this.t('time_average_film'))}</span></div>
                </div>`;
    }

    /** Hours by month under the film strip, a chart of fixed height at the foot of the page. */
    monthsChart(review) {
        const months = review.months || [];
        if (months.filter(Boolean).length < 2) return '';
        const max = Math.max(...months);
        const peak = months.indexOf(max);
        const month = (index, options) => this.date(new Date(review.year, index, 1), options).replace(/\.$/, '');
        const bars = months.map((minutes, index) => `
            <div${index === peak ? ' class="is-peak"' : ''}>${index === peak ? `<b>${this.number(Math.round(minutes / 60))}</b>` : ''}<i style="--h:${Math.max(2, Math.round((minutes / max) * 100))}%"></i></div>`).join('');
        return `
            <div class="yr-months yr-rise" style="--d:4">
                <div class="yr-kicker">${this.escape(this.t('time_months', { month: month(peak, { month: 'long' }) }))}</div>
                <div class="yr-months__bars" role="img" aria-label="${this.escape(this.t('time_months_label'))}">${bars}</div>
                <div class="yr-months__axis">${months.map((_, index) => `<span>${this.escape(month(index, { month: 'narrow' }))}</span>`).join('')}</div>
            </div>`;
    }

    pageRhythm(review) {
        const { rhythm } = review;
        const streak = rhythm.streak.length >= 2;
        const activeDays = rhythm.weeks.flat().filter(day => day?.count).length;
        const level = count => (count >= 5 ? 4 : count >= 3 ? 3 : count);
        const inStreak = date => streak && date >= rhythm.streak.from && date <= rhythm.streak.to;
        const cells = rhythm.weeks.flat().map(day => {
            if (!day) return '<i class="is-out"></i>';
            return `<i${day.count ? ` data-l="${level(day.count)}"` : ''}${inStreak(day.date) ? ' class="is-streak"' : ''}></i>`;
        }).join('');
        const months = [0, 2, 4, 6, 8, 10].map(month => `<span>${this.escape(this.date(new Date(review.year, month, 1), { month: 'short' }).replace(/\.$/, ''))}</span>`).join('');
        const maxHour = Math.max(...rhythm.hours, 1);
        const peak = rhythm.peak;
        const hot = hour => peak && (hour === peak.start || hour === (peak.start + 1) % 24);
        const bars = rhythm.hours.map((count, hour) => `<i${hot(hour) ? ' class="is-hot"' : ''} style="--h:${Math.max(3, Math.round((count / maxHour) * 100))}%"></i>`).join('');
        const weekday = rhythm.weekday === null ? '' : this.date(new Date(2024, 0, 1 + rhythm.weekday), { weekday: 'long' });
        const pad = hour => `${String(hour).padStart(2, '0')}:00`;
        return {
            key: 'rhythm', ms: 14000,
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('rhythm_kicker'))}</div>
                <div class="yr-mask" style="--d:1"><div class="yr-mega" style="font-size: 40cqi;">${this.number(streak ? rhythm.streak.length : activeDays)}</div></div>
                <div class="yr-title yr-rise" style="--d:2; margin-top: 4px;">${this.escape(streak
                    ? this.tn('rhythm_streak', rhythm.streak.length, { from: this.date(rhythm.streak.from), to: this.date(rhythm.streak.to) })
                    : this.tn('rhythm_days', activeDays))}</div>
                <div class="yr-rise" style="--d:3">
                    <div class="yr-cal" role="img" aria-label="${this.escape(this.t('rhythm_calendar', { year: review.year }))}">${cells}</div>
                    <div class="yr-cal-months">${months}</div>
                </div>
                <div class="yr-hours-block yr-rise" style="--d:4">
                    <div class="yr-kicker" style="margin-bottom: 8px;">${this.escape(this.t('rhythm_hours'))}</div>
                    <div class="yr-hours" role="img" aria-label="${this.escape(this.t('rhythm_hours_label'))}">${bars}</div>
                    <div class="yr-hours-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
                </div>
                <div class="yr-duo yr-rise" style="--d:5; margin-top: 16px;">
                    ${weekday ? `<div><b>${this.escape(weekday.charAt(0).toUpperCase() + weekday.slice(1))}</b><span>${this.escape(this.t('rhythm_weekday'))}</span></div>` : ''}
                    ${peak ? `<div><b>${pad(peak.start)}–${pad(peak.end)}</b><span>${this.escape(this.share(peak.share))}</span></div>` : ''}
                </div>`
        };
    }

    /** «каждая третья оценка» and the like, or a percentage. */
    share(value) {
        if (value >= 0.45) return this.t('share_half');
        if (value >= 0.3) return this.t('share_third');
        if (value >= 0.23) return this.t('share_quarter');
        return this.t('share_pct', { pct: this.percent(value) });
    }

    genreLabel(name) {
        const text = String(name || '');
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    pageGenre(review) {
        const { genre } = review;
        if (!genre) return null;
        const word = this.genreLabel(genre.top.name);
        const half = `<em>${this.escape(word)}</em><em>·</em>`.repeat(2);
        const run = `<span aria-hidden="true">${half}${half}</span>`;
        // Six running lines; .yr-echo takes the free height and fades out the ones that do not fit.
        const solid = Math.min(12.4, 150 / Math.max(word.length, 1)).toFixed(1);
        const comparison = genre.top.average > genre.average + 0.05 ? 'genre_lead_higher' : genre.top.average < genre.average - 0.05 ? 'genre_lead_lower' : 'genre_lead_same';
        return {
            key: 'genre', className: 'yr-genre',
            html: `
                <div class="yr-pad yr-kicker yr-rise">${this.escape(this.t('genre_kicker'))}</div>
                <div class="yr-echo" style="--solid:${solid}cqi" aria-label="${this.escape(word)}"><span>${this.escape(word)}</span>${run.repeat(6)}</div>
                <div class="yr-pad yr-push">
                    <div class="yr-genre-row yr-rise" style="--d:3">
                        <div class="yr-pct">${this.percent(genre.top.share)}%</div>
                        <p class="yr-lead" style="margin: 0;">${this.rich(this.t(comparison, { score: this.decimal(genre.top.average), average: this.decimal(genre.average) }))}</p>
                    </div>
                    ${genre.others.length ? `<div class="yr-others yr-rise" style="--d:4">${genre.others.map(item => `
                        <div><span>${this.escape(this.genreLabel(item.name))}</span><span class="yr-bar"><i style="--w:${Math.round(item.width * 100)}%"></i></span><span class="yr-n">${this.percent(item.share)}%</span></div>`).join('')}</div>` : ''}
                    ${genre.fresh ? `<p class="yr-note yr-rise" style="--d:5; margin-top: 12px;">${this.escape(this.t('genre_fresh', { genre: this.genreLabel(genre.fresh.name), year: review.year - 1 }))}</p>` : ''}
                </div>`
        };
    }

    pagePeople(review) {
        const hero = review.actor || review.director;
        if (!hero) return null;
        const isActor = Boolean(review.actor);
        const photo = this.safeImageUrl(hero.photo || '');
        const heroImage = photo
            ? `<img src="${this.escape(photo)}" alt="${this.escape(hero.name)}" referrerpolicy="no-referrer">`
            : this.poster(hero.liked[0]?.movieId, 'yr-people__fallback', hero.name);
        const [first, ...rest] = hero.name.split(/\s+/);
        const director = isActor ? review.director : null;
        const directorPhoto = director ? this.safeImageUrl(director.photo || '') : '';
        const average = list => list.reduce((sum, film) => sum + film.score, 0) / list.length;
        return {
            key: 'people', className: 'yr-people',
            html: `
                <div class="yr-people__hero">${heroImage}</div>
                <div class="yr-people__over">
                    <div class="yr-kicker yr-rise">${this.escape(this.t(isActor ? 'people_kicker' : 'people_kicker_director'))}</div>
                    <div class="yr-mask" style="--d:1"><div class="yr-people__name">${this.escape(first)}${rest.length ? `<br>${this.escape(rest.join(' '))}` : ''}</div></div>
                    <p class="yr-lead yr-rise" style="--d:2; margin-top: 8px;">${this.rich(this.tn('people_lead', hero.count))}</p>
                    <div class="yr-people__films yr-rise" style="--d:3">${hero.liked.slice(0, 3).map(film => this.poster(film.movieId)).join('')}</div>
                </div>
                ${director ? `
                <div class="yr-director yr-rise" style="--d:4">
                    ${directorPhoto ? `<img class="yr-director__face" src="${this.escape(directorPhoto)}" alt="" referrerpolicy="no-referrer">` : ''}
                    <div><span>${this.escape(this.t('people_director'))}</span><b>${this.escape(director.name)}</b><span>${this.escape(this.tn('people_director_note', director.count, { average: this.decimal(average(director.liked)) }))}</span></div>
                </div>` : ''}`
        };
    }

    pageGuess(review) {
        if (!review.guess) return null;
        const { answer, choices } = review.guess;
        return {
            key: 'guess', wait: true,
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('guess_kicker'))}</div>
                <div class="yr-title yr-rise" style="--d:1; font-size: 34px;">${this.escape(this.t('guess_title'))}</div>
                <p class="yr-lead yr-rise" style="--d:2">${this.escape(this.t('guess_lead'))}</p>
                <div class="yr-choices yr-rise" style="--d:3" data-choices>
                    ${choices.map(choice => `
                    <button class="yr-choice${choice === answer ? ' is-right' : ''}" type="button" data-choice="${this.escape(choice.movieId)}">
                        ${this.poster(choice.movieId)}
                        <span class="yr-choice__title">${this.escape(this.titleOf(choice.movieId).title)}</span>
                        <span class="yr-choice__gap"><b>${this.signed(choice.gap)}</b>${this.escape(this.t('guess_gap', { mine: choice.score, room: this.decimal(choice.room) }))}</span>
                    </button>`).join('')}
                </div>
                <div class="yr-verdict" data-verdict aria-live="polite"><small>${this.escape(this.t('guess_prompt'))}</small></div>
                <button class="yr-btn yr-next-btn yr-push" type="button" data-guess-next hidden>${this.escape(this.t('guess_next'))}${icon('CHEVRON_RIGHT')}</button>`
        };
    }

    guessVerdict(review, right) {
        const { answer } = review.guess;
        const title = this.titleOf(answer.movieId).title;
        return `${this.escape(this.t(right ? 'guess_right' : 'guess_wrong', { title }))}<small>${this.escape(this.t('guess_detail', {
            mine: answer.score, room: this.decimal(answer.room), gap: this.decimal(Math.abs(answer.gap))
        }))}</small>`;
    }

    pageRoom(review) {
        if (!review.guess) return null;
        const { answer } = review.guess;
        const info = this.titleOf(answer.movieId);
        const spread = review.spread;
        const histogram = spread?.total ? (() => {
            const max = Math.max(...spread.counts, 1);
            const roomScore = Math.round(answer.room);
            const columns = spread.counts.map((count, index) => {
                const score = index + 1;
                const height = Math.round((count / max) * 100);
                const role = score === answer.score ? ` class="is-you" data-you="${this.escape(this.t('room_you'))}"` : score === roomScore ? ' class="is-room"' : '';
                return `<div${role} style="--hh:${height}%"><i style="--h:${height}%"></i></div>`;
            }).join('');
            const axis = spread.counts.map((_, index) => {
                const score = index + 1;
                return `<span${score === answer.score ? ' class="is-you"' : score === roomScore ? ' class="is-room"' : ''}>${score}</span>`;
            }).join('');
            return `
                <div class="yr-hist yr-rise" style="--d:3" role="img" aria-label="${this.escape(this.t('room_hist_label'))}">${columns}</div>
                <div class="yr-hist-axis">${axis}</div>
                <p class="yr-lead yr-push yr-rise" style="--d:4">${this.rich(this.t(spread.same ? 'room_same' : 'room_alone', {
                    score: answer.score, same: this.number(spread.same), total: this.number(spread.total), mode: spread.mode
                }))}</p>`;
        })() : '';
        return {
            key: 'room', ms: 15000,
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('room_kicker'))}</div>
                <div class="yr-vs-head yr-rise" style="--d:1">
                    ${this.poster(answer.movieId)}
                    <div><b>${this.escape(info.title)}</b><span>${this.escape([info.year, this.tn('room_viewers', answer.others + 1)].filter(Boolean).join(' · '))}</span></div>
                </div>
                <div class="yr-score-pair yr-rise" style="--d:2">
                    <div><b>${answer.score}</b><span>${this.escape(this.t('room_yours'))}</span></div>
                    <div><b>${this.decimal(answer.room)}</b><span>${this.escape(this.t('room_average'))}</span></div>
                </div>
                ${histogram}
                <p class="yr-note yr-rise${histogram ? '' : ' yr-push'}" style="--d:5; margin-top: 8px;">${this.escape(this.tn('room_rule', 5))}</p>`
        };
    }

    pageTemper(review) {
        const { temper } = review;
        if (!temper) return null;
        const diff = Math.round(temper.difference * 10) / 10;
        const title = diff > 0 ? this.t('temper_kinder', { d: this.decimal(diff) }) : diff < 0 ? this.t('temper_stricter', { d: this.decimal(-diff) }) : this.t('temper_same');
        const x = 50 + Math.max(-1, Math.min(1, temper.difference / 3)) * 45;
        const on = Math.round(temper.agreeShare * 40);
        const opposite = temper.strictest || temper.kindest;
        const oppositeInfo = opposite ? this.titleOf(opposite.movieId) : null;
        return {
            key: 'temper', ms: 14000,
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('temper_kicker'))}</div>
                <div class="yr-title yr-rise" style="--d:1; font-size: 40px;">${this.escape(title)}</div>
                <p class="yr-lead yr-rise" style="--d:2">${this.escape(this.tn('temper_lead', temper.count, { pct: this.percent(temper.higherShare) }))}</p>
                <div class="yr-temper yr-rise" style="--d:3">
                    <div class="yr-temper__track"></div>
                    <div class="yr-temper__zero"></div>
                    <div class="yr-temper__pin" style="--x:${x.toFixed(1)}%"><i></i><b>${this.escape(this.t('room_you'))}</b></div>
                </div>
                <div class="yr-temper-axis"><span>${this.escape(this.t('temper_axis_strict'))}</span><span>${this.escape(this.t('temper_axis_same'))}</span><span>${this.escape(this.t('temper_axis_kind'))}</span></div>
                <div class="yr-push yr-rise" style="--d:4">
                    <div class="yr-kicker">${this.escape(this.t('temper_agree', { pct: this.percent(temper.agreeShare) }))}</div>
                    <div class="yr-agree" aria-hidden="true">${Array.from({ length: 40 }, (_, index) => `<i${index < on ? ' class="is-on"' : ''}></i>`).join('')}</div>
                    ${opposite ? `
                    <div class="yr-opp">
                        ${this.poster(opposite.movieId)}
                        <div><b>${this.escape(this.t(temper.strictest ? 'temper_strictest' : 'temper_kindest', { title: oppositeInfo.title }))}</b><span>${this.escape(this.tn('temper_opp_note', opposite.others + 1, { mine: opposite.score, room: this.decimal(opposite.room) }))}</span></div>
                    </div>` : ''}
                </div>`
        };
    }

    pageFilm(review) {
        const { film } = review;
        if (!film) return null;
        const info = this.titleOf(film.movieId);
        const director = this.directorOf(film.movieId);
        const credit = [director, info.year].filter(Boolean).join(' · ');
        return {
            key: 'film', own: true, className: 'yr-film',
            html: `
                ${info.posterUrl ? `<img class="yr-film__image" src="${this.escape(info.posterUrl)}" alt="" referrerpolicy="no-referrer">` : ''}
                <div class="yr-film__copy">
                    <div class="yr-kicker yr-rise" style="--d:1">${this.escape(this.t('film_kicker'))}</div>
                    <div class="yr-mask" style="--d:2"><div class="yr-title" style="font-size: 44px;">${this.escape(info.title)}</div></div>
                    ${film.quote ? `<p class="yr-quote yr-rise" style="--d:3">${this.escape(this.t('film_quote', { quote: film.quote }))}</p>` : ''}
                    <div class="yr-ticket yr-rise" style="--d:4">
                        <div class="yr-ticket__main"><small>${this.escape(this.t('film_ticket'))}</small>${credit ? `<b>${this.escape(credit)}</b><br>` : ''}<small style="margin-top: 4px;">${this.escape(this.t('film_rated', { date: this.date(film.ratedAt) }).toLocaleUpperCase(this.locale))}</small></div>
                        <div class="yr-ticket__stub"><div><b>${film.score}</b><small>${this.escape(this.t('film_of_ten'))}</small></div></div>
                    </div>
                </div>`
        };
    }

    pageGeo(review) {
        const { countries, decades, oldest } = review.geo;
        if (!countries.length) return null;
        const shown = countries.slice(0, STAMP_TURNS.length - 1);
        const more = countries.length - shown.length;
        const name = code => countryName(code, this.i18n.currentLocale);
        const stamps = shown.map((country, index) => `
            <div class="yr-stamp${country.isNew ? ' is-new' : ''}" style="--r:${STAMP_TURNS[index]}deg;--d:${index}"><b>${this.escape(name(country.code))}</b><span>${this.escape(index ? this.number(country.count) : this.tn('films_count', country.count))}${country.isNew ? ` · ${this.escape(this.t('geo_new'))}` : ''}</span></div>`).join('');
        const shades = [100, 62, 22, 12];
        const label = item => (item.decade === null ? this.t('geo_earlier') : this.t('geo_decade', { decade: item.decade }));
        const oldestInfo = oldest ? this.titleOf(oldest.movieId) : null;
        return {
            key: 'geo', ms: 13000,
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('geo_kicker'))}</div>
                <div class="yr-mask" style="--d:1"><div class="yr-mega" style="font-size: 40cqi;">${this.number(countries.length)}</div></div>
                <div class="yr-title yr-rise" style="--d:2; margin-top: 4px;">${this.escape(this.tn('geo_title', countries.length))}</div>
                <div class="yr-stamps">${stamps}${more ? `<div class="yr-stamp" style="--r:${STAMP_TURNS[shown.length]}deg;--d:${shown.length}"><b>+${this.number(more)}</b><span>${this.escape(this.t('geo_more'))}</span></div>` : ''}</div>
                ${decades.length ? `
                <div class="yr-push yr-rise" style="--d:5">
                    <div class="yr-kicker">${this.escape(oldestInfo ? this.t('geo_oldest', { title: oldestInfo.title, year: oldest.year }) : this.t('geo_eras'))}</div>
                    <div class="yr-decades">${decades.map((item, index) => `<div style="--w:${Math.max(1, Math.round(item.share * 100))};--k:${shades[index]}%">${this.escape(index ? label(item) : `${label(item)} · ${this.percent(item.share)}%`)}</div>`).join('')}</div>
                </div>` : ''}`
        };
    }

    pageFriend(review) {
        const friend = review.friend;
        if (!friend) return null;
        const shared = (friend.shared || []).filter(movieId => this.titleOf(movieId).posterUrl).slice(0, 8);
        const row = shared.length >= 4 ? [...shared, ...shared].map(movieId => this.poster(movieId)).join('') : '';
        return {
            key: 'friend', ms: 13000,
            html: `
                <div class="yr-kicker yr-rise yr-center">${this.escape(this.t('friend_kicker'))}</div>
                <div class="yr-pair yr-rise" style="--d:1">${this.avatar(this.user)}${this.avatar(friend)}</div>
                <div class="yr-center">
                    <div class="yr-mask" style="--d:2"><div class="yr-mega" style="font-size: 30cqi;">${friend.score}%</div></div>
                    <div class="yr-title yr-rise" style="--d:3; margin-top: 6px;">${this.escape(this.t('friend_title', { name: friend.name }))}</div>
                    ${friend.common ? `<p class="yr-lead yr-rise" style="--d:4">${this.escape(this.tn('friend_lead', friend.common, { diff: this.decimal(friend.difference || 0) }))}</p>` : ''}
                </div>
                ${row ? `<div class="yr-shared yr-rise" style="--d:5" aria-hidden="true"><div class="yr-shared__row">${row}</div></div>` : ''}
                ${friend.runners?.length ? `<div class="yr-runners yr-push yr-rise" style="--d:6">${friend.runners.map(runner => `
                    <div class="yr-runner">${this.avatar(runner)}<span class="yr-grow">${this.escape(runner.name)}</span><span class="yr-n">${runner.score}%</span></div>`).join('')}</div>` : ''}`
        };
    }

    pageMarathon(review) {
        const marathon = review.marathon;
        if (!marathon?.taken) return null;
        const title = marathon.myWins
            ? `${this.tn('marathon_wins', marathon.myWins)} ${this.tn('marathon_of', marathon.taken)}`
            : this.tn('marathon_taken', marathon.taken);
        const best = marathon.best;
        const places = marathon.podium.map((entry, index) => ({ ...entry, place: index + 1 }));
        const order = [places[1], places[0], places[2]].filter(Boolean);
        // Shares of the podium's height: the podium takes the page's free space.
        const heights = { 1: '72%', 2: '50%', 3: '34%' };
        const podium = order.length ? `
            <div class="yr-podium">${order.map(entry => {
                const own = entry.userId === this.user.uid;
                const person = own ? this.user : (marathon.people?.get(entry.userId) || { name: '?' });
                const name = own ? this.t('marathon_you') : String(person.name || '?').split(/\s+/)[0];
                return `
                <div class="yr-podium__place${entry.place === 1 ? ' is-first' : ''}">
                    ${this.avatar(person)}<b>${this.escape(name)}</b><span>${this.escape(this.tn('marathon_place_wins', entry.wins))}</span>
                    <div class="yr-podium__block" style="--h:${heights[entry.place]}">${entry.place}</div>
                </div>`;
            }).join('')}</div>` : '';
        return {
            key: 'marathon',
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('marathon_kicker'))}</div>
                <div class="yr-title yr-rise" style="--d:1; font-size: 36px;">${this.escape(title.charAt(0).toUpperCase() + title.slice(1))}</div>
                ${best ? `<p class="yr-lead yr-rise" style="--d:2">${this.rich(this.t('marathon_best', { title: best.title || this.titleOf(best.kpId).title, score: this.decimal(best.average) }))}</p>` : ''}
                ${podium}`
        };
    }

    typeName(review) {
        return `${this.t(`type_time_${review.type.time}`)} ${this.t(`type_genre_${review.type.genre}`)}`;
    }

    /** A fanned hand of the posters behind the type, in the page's free height. */
    typeFilms(review) {
        const films = (review.typeTitles || []).filter(movieId => this.titleOf(movieId).posterUrl).slice(0, 5);
        if (films.length < 3) return '';
        const middle = (films.length - 1) / 2;
        const cards = films.map((movieId, index) => `<div class="yr-hand__card" style="--o:${(index - middle).toFixed(1)};--d:${index + 2}">${this.poster(movieId)}</div>`).join('');
        return `
                <div class="yr-hand">
                    <div class="yr-kicker yr-rise" style="--d:2">${this.escape(this.t('type_films'))}</div>
                    <div class="yr-hand__cards" aria-hidden="true">${cards}</div>
                </div>`;
    }

    pageType(review) {
        const reasons = [];
        if (review.genre) reasons.push([`${this.percent(review.genre.top.share)}%`, this.t('type_reason_genre', { genre: review.genre.top.name.toLowerCase() })]);
        if (review.rhythm.peak) {
            const pad = hour => `${String(hour).padStart(2, '0')}:00`;
            reasons.push([`${this.percent(review.rhythm.peak.share)}%`, this.t('type_reason_time', { from: pad(review.rhythm.peak.start), to: pad(review.rhythm.peak.end) })]);
        }
        if (review.temper && Math.round(review.temper.difference * 10)) {
            reasons.push([this.signed(review.temper.difference), this.t(review.temper.difference > 0 ? 'type_reason_kind' : 'type_reason_strict')]);
        }
        return {
            key: 'type',
            html: `
                <div class="yr-kicker yr-rise">${this.escape(this.t('type_kicker'))}</div>
                <div class="yr-mask" style="--d:1"><div class="yr-type-name" aria-label="${this.escape(this.typeName(review))}">
                    <span aria-hidden="true">${this.escape(this.t(`type_time_${review.type.time}`))}</span>
                    <span aria-hidden="true">${this.escape(this.t(`type_genre_${review.type.genre}`))}</span>
                </div></div>
                ${this.typeFilms(review)}
                <div class="yr-reasons">${reasons.map(([value, text], index) => `<div class="yr-rise" style="--d:${index + 3}"><b>${this.escape(value)}</b><span>${this.escape(text)}</span></div>`).join('')}</div>`
        };
    }

    pageCredits(review) {
        const rows = [];
        if (review.actor) rows.push(['credits_actor', review.actor.name]);
        if (review.director) rows.push(['credits_director', review.director.name]);
        if (review.film) rows.push(['credits_film', this.titleOf(review.film.movieId).title]);
        if (review.guess) rows.push(['credits_room', this.titleOf(review.guess.answer.movieId).title]);
        if (review.genre) rows.push(['credits_genre', this.genreLabel(review.genre.top.name)]);
        if (review.friend) rows.push(['credits_friend', review.friend.name]);
        const far = [...review.geo.countries].reverse().find(country => country.isNew) || review.geo.countries[review.geo.countries.length - 1];
        if (far) rows.push(['credits_far', countryName(far.code, this.i18n.currentLocale)]);
        if (review.watch.films) rows.push(['credits_time', this.tn('credits_hours', review.hours)]);
        rows.push(['credits_viewer', this.user.name]);
        return {
            key: 'credits', ms: 23000, className: 'yr-credits',
            html: `
                <div class="yr-roll">
                    ${rows.map(([label, value]) => `<div><small>${this.escape(this.t(label))}</small><b>${this.escape(value)}</b></div>`).join('')}
                    <div class="yr-roll__end">${this.escape(this.t('credits_end'))}</div>
                </div>`
        };
    }

    cardStats(review) {
        const stats = [];
        if (review.watch.films) stats.push([this.t('hours_short', { n: this.number(review.hours) }), this.t('card_hours')]);
        stats.push([this.number(review.count), this.tn('card_ratings', review.count).replace(/^\S+\s/, '')]);
        if (review.film) stats.push([this.titleOf(review.film.movieId).title, this.t('card_film')]);
        if (review.temper && Math.round(review.temper.difference * 10)) {
            stats.push([this.signed(review.temper.difference), this.t(review.temper.difference > 0 ? 'card_kind' : 'card_strict')]);
        } else if (review.geo.countries.length) {
            stats.push([this.number(review.geo.countries.length), this.tn('card_countries', review.geo.countries.length).replace(/^\S+\s/, '')]);
        }
        return stats.slice(0, 4);
    }

    shortName() {
        const [first, last] = String(this.user.name || '').split(/\s+/);
        return last ? `${first} ${last.charAt(0)}.` : first || '';
    }

    pageFinal(review) {
        const posters = review.top.slice(0, 5);
        const background = this.titleOf(review.film?.movieId || posters[0]).posterUrl;
        const styles = [['', 'card_theme'], ['light', 'card_light'], ['dark', 'card_dark'], ['poster', 'card_poster']];
        return {
            key: 'final', own: true, className: 'yr-final',
            html: `
                <div class="yr-card" data-card>
                    ${background ? `<img class="yr-card__bg" src="${this.escape(background)}" alt="" referrerpolicy="no-referrer">` : ''}
                    <div class="yr-card__top">${this.avatar(this.user)}${this.escape(this.t('card_top', { name: this.shortName() }))}</div>
                    <div class="yr-card__year">${review.year}</div>
                    <div class="yr-card__sub">${this.escape(this.typeName(review))}</div>
                    <div class="yr-card__posters">${posters.map(movieId => this.poster(movieId)).join('')}</div>
                    <div class="yr-card__stats">${this.cardStats(review).map(([value, label]) => `<div><b>${this.escape(value)}</b><span>${this.escape(label)}</span></div>`).join('')}</div>
                    <div class="yr-card__foot">${this.escape(this.t('card_foot'))}</div>
                </div>
                <div class="yr-seg" role="group" aria-label="${this.escape(this.t('card_style'))}">
                    ${styles.map(([value, key]) => `<button type="button" data-card-style="${value}" aria-pressed="${value === this.cardStyle}">${this.escape(this.t(key))}</button>`).join('')}
                </div>
                <div class="yr-final__actions">
                    <button class="yr-btn yr-btn--primary" type="button" data-save>${icon('DOWNLOADS')}${this.escape(this.t('card_save'))}</button>
                    <button class="yr-btn" type="button" data-copy>${icon('COPY')}${this.escape(this.t('card_copy'))}</button>
                    <button class="yr-btn" type="button" data-restart>${icon('RESET')}${this.escape(this.t('card_restart'))}</button>
                </div>`
        };
    }

    // ---- Dialog --------------------------------------------------------------------------

    /**
     * Opens the story.
     * @param {object} review - buildYearReview() plus the view's extra parts
     * @param {object} context - {titles, movies, user, opener, atCard}
     */
    open(review, { titles, movies, user, opener = null, atCard = false }) {
        this.close();
        this.review = review;
        this.titles = titles;
        this.movies = movies || {};
        this.user = user;
        this.opener = opener || document.activeElement;
        this.answered = false;
        this.list = this.pages(review);
        this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

        const dialog = document.createElement('dialog');
        dialog.className = 'yr-layer';
        dialog.setAttribute('aria-label', this.t('dialog_label', { year: review.year }));
        const period = `${this.date(new Date(review.year, 0, 1), { day: 'numeric', month: 'short' })} — ${this.date(new Date(review.year, 11, 31), { day: 'numeric', month: 'short' })}`;
        dialog.innerHTML = `
            <button class="yr-side yr-side--prev" type="button" data-prev aria-label="${this.escape(this.t('prev'))}">${icon('CHEVRON_LEFT')}</button>
            <div class="yr-story" tabindex="-1">
                <div class="yr-top">
                    <div class="yr-progress">${this.list.map(() => '<i></i>').join('')}</div>
                    <div class="yr-meta">
                        ${this.avatar(this.user)}
                        <b>${this.escape(this.t('session', { year: review.year }))}</b>
                        <span>${this.escape(period.replace(/\./g, ''))}</span>
                        <span class="yr-grow"></span>
                        <button class="yr-icon-btn" type="button" data-pause aria-label="${this.escape(this.t('pause'))}">${icon('PAUSE')}</button>
                        <button class="yr-icon-btn" type="button" data-close aria-label="${this.escape(this.t('close'))}">${icon('CLOSE')}</button>
                    </div>
                </div>
                <div class="yr-paused" aria-hidden="true">${this.escape(this.t('paused'))}</div>
                <div class="yr-slides">
                    <div class="yr-tap yr-tap--prev" data-prev aria-hidden="true"></div>
                    <div class="yr-tap yr-tap--next" data-next aria-hidden="true"></div>
                    ${this.list.map((page, index) => `
                    <section class="yr-slide yr-slide--${page.key}${page.className ? ` ${page.className}` : ''}${page.ink ? ' yr-ink' : ''}" data-index="${index}" aria-hidden="true">${page.html}</section>`).join('')}
                </div>
            </div>
            <button class="yr-side yr-side--next" type="button" data-next aria-label="${this.escape(this.t('next'))}">${icon('CHEVRON_RIGHT')}</button>`;
        document.body.append(dialog);
        this.dialog = dialog;
        this.story = dialog.querySelector('.yr-story');
        this.slides = [...dialog.querySelectorAll('.yr-slide')];
        this.bars = [...dialog.querySelectorAll('.yr-progress i')];
        this.bind();
        dialog.showModal();
        this.setPaused(false);
        this.show(atCard ? this.list.length - 1 : 0);
        this.raf = requestAnimationFrame(now => this.tick(now));
        // Focus sits on the story, so Space pauses instead of pressing the close button.
        this.story.focus({ preventScroll: true });
        document.addEventListener('visibilitychange', this.onVisibility);
    }

    close() {
        if (!this.dialog) return;
        cancelAnimationFrame(this.raf);
        cancelAnimationFrame(this.leaderFrame);
        clearTimeout(this.holdTimer);
        document.removeEventListener('visibilitychange', this.onVisibility);
        const dialog = this.dialog;
        this.dialog = null;
        if (dialog.open) dialog.close();
        dialog.remove();
        if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
    }

    duration(index = this.index) {
        return this.list[index]?.ms || DEFAULT_MS;
    }

    paint() {
        const ms = this.duration();
        this.bars.forEach((bar, index) => bar.style.setProperty('--fill', index < this.index ? 1 : index > this.index ? 0 : Math.min(this.elapsed / ms, 1)));
    }

    tick(now) {
        if (!this.dialog) return;
        if (!this.paused && !this.waiting) this.elapsed = now - this.started;
        else this.started = now - this.elapsed;
        this.paint();
        if (this.elapsed >= this.duration() && this.index < this.list.length - 1) this.show(this.index + 1);
        this.raf = requestAnimationFrame(next => this.tick(next));
    }

    show(target) {
        // Moving to another page plays it: a paused page would stay blank before its entrance.
        this.setPaused(false);
        this.index = Math.max(0, Math.min(this.list.length - 1, target));
        this.slides.forEach((slide, index) => {
            const active = index === this.index;
            slide.classList.remove('is-active');
            slide.setAttribute('aria-hidden', String(!active));
            slide.inert = !active;
            if (active) {
                void slide.offsetWidth;
                slide.classList.add('is-active');
            }
        });
        const page = this.list[this.index];
        const top = page.key === 'film' ? 'var(--ui-broadcast-content)' : page.ink ? 'var(--theme-bg-primary)' : 'var(--ui-color-content)';
        this.story.style.setProperty('--yr-top', top);
        this.dialog.querySelector('.yr-side--prev').disabled = this.index === 0;
        this.dialog.querySelector('.yr-side--next').disabled = this.index === this.list.length - 1;
        this.elapsed = 0;
        this.started = performance.now();
        this.waiting = Boolean(page.wait) && !this.answered;
        if (this.index === this.list.length - 1) this.elapsed = this.duration();
        if (page.key === 'open') this.leader();
        if (page.key === 'type') this.fitTypeName(this.slides[this.index]);
        this.paint();
    }

    /**
     * The viewer type is two whole lines («Полуночный» / «ценитель драм»), never broken inside a
     * word: the size is the largest one at which the longer line fits the page's width.
     */
    fitTypeName(slide) {
        const name = slide?.querySelector('.yr-type-name');
        if (!name) return;
        name.style.fontSize = '';
        const max = parseFloat(getComputedStyle(name).fontSize);
        const room = name.clientWidth;
        const widest = Math.max(...[...name.children].map(line => line.scrollWidth));
        if (room > 0 && widest > room) name.style.fontSize = `${Math.floor(max * room / widest)}px`;
    }

    leader() {
        const slide = this.slides[this.index];
        const number = slide.querySelector('.yr-leader b');
        const sweep = slide.querySelector('.yr-leader__sweep');
        cancelAnimationFrame(this.leaderFrame);
        if (this.reduced || !number) return;
        let begin = performance.now();
        let last = begin;
        const step = now => {
            if (!this.dialog || this.list[this.index]?.key !== 'open') return;
            // The countdown holds while the story is paused.
            if (this.paused) begin += now - last;
            last = now;
            const t = (now - begin) / LEADER_STEP_MS;
            const value = 3 - Math.floor(t);
            if (value < 1) return;
            number.textContent = value;
            sweep.style.setProperty('--a', `${(t % 1) * 360}deg`);
            this.leaderFrame = requestAnimationFrame(step);
        };
        this.leaderFrame = requestAnimationFrame(step);
    }

    setPaused(value) {
        if (this.paused === value && this.dialog?.dataset.ready) return;
        this.paused = value;
        if (!this.dialog) return;
        this.dialog.dataset.ready = 'true';
        this.story.classList.toggle('is-paused', value);
        const button = this.dialog.querySelector('[data-pause]');
        button.setAttribute('aria-label', this.t(value ? 'resume' : 'pause'));
        button.setAttribute('aria-pressed', String(value));
        button.innerHTML = icon(value ? 'PLAY' : 'PAUSE');
    }

    answer(button) {
        const choices = button.closest('[data-choices]');
        if (!choices || choices.classList.contains('is-done')) return;
        choices.classList.add('is-done');
        this.answered = true;
        const slide = button.closest('.yr-slide');
        slide.querySelector('[data-verdict]').innerHTML = this.guessVerdict(this.review, button.classList.contains('is-right'));
        const next = slide.querySelector('[data-guess-next]');
        next.hidden = false;
        next.focus({ preventScroll: true });
        this.waiting = false;
        this.elapsed = 0;
        this.started = performance.now();
    }

    bind() {
        const dialog = this.dialog;
        let held = false;
        // Esc closes the dialog natively; the cleanup follows its close event.
        dialog.addEventListener('close', () => { if (this.dialog === dialog) this.close(); });
        dialog.addEventListener('click', event => {
            if (held) {
                held = false;
                return;
            }
            const target = event.target;
            if (target === dialog) { this.close(); return; }
            // A mouse click leaves focus on the story, where Space still pauses.
            if (event.detail > 0 && target.closest('[data-prev], [data-next], [data-pause]')) queueMicrotask(() => this.story?.focus({ preventScroll: true }));
            const choice = target.closest('[data-choice]');
            if (choice) { this.answer(choice); return; }
            if (target.closest('[data-guess-next], [data-next]')) { this.show(this.index + 1); return; }
            if (target.closest('[data-prev]')) { this.show(this.index - 1); return; }
            if (target.closest('[data-close]')) { this.close(); return; }
            if (target.closest('[data-pause]')) { this.setPaused(!this.paused); return; }
            if (target.closest('[data-restart]')) { this.show(0); return; }
            const style = target.closest('[data-card-style]');
            if (style) { this.setCardStyle(style.dataset.cardStyle); return; }
            if (target.closest('[data-save]')) { this.saveCard(target.closest('[data-save]')); return; }
            if (target.closest('[data-copy]')) this.copyCard(target.closest('[data-copy]'));
        });
        const slides = dialog.querySelector('.yr-slides');
        slides.addEventListener('pointerdown', event => {
            if (event.button !== 0 || event.target.closest('button, a')) return;
            clearTimeout(this.holdTimer);
            this.holdTimer = setTimeout(() => {
                held = true;
                this.setPaused(true);
            }, HOLD_MS);
        });
        const release = () => {
            clearTimeout(this.holdTimer);
            if (held) {
                this.setPaused(false);
                // The click that follows a hold is not a tap.
                setTimeout(() => { held = false; }, 0);
            }
        };
        slides.addEventListener('pointerup', release);
        slides.addEventListener('pointercancel', release);
        slides.addEventListener('pointerleave', release);
        dialog.addEventListener('keydown', event => {
            if (event.target.closest?.('button') && (event.key === ' ' || event.key === 'Enter')) return;
            if (event.key === 'ArrowRight') { event.preventDefault(); this.show(this.index + 1); }
            else if (event.key === 'ArrowLeft') { event.preventDefault(); this.show(this.index - 1); }
            else if (event.key === ' ') { event.preventDefault(); this.setPaused(!this.paused); }
        });
    }

    // ---- Share card ------------------------------------------------------------------------

    setCardStyle(value) {
        this.cardStyle = value;
        const card = this.dialog.querySelector('[data-card]');
        card.className = `yr-card${value ? ` yr-card--${value}` : ''}`;
        this.dialog.querySelectorAll('[data-card-style]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.cardStyle === value)));
    }

    colors() {
        if (this.cardStyle) return CARD_STYLES[this.cardStyle];
        const style = getComputedStyle(this.dialog.querySelector('[data-card]'));
        return { bg: style.backgroundColor, fg: style.color };
    }

    async image(url) {
        if (!url) return null;
        try {
            const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
            if (!response.ok) return null;
            return await createImageBitmap(await response.blob());
        } catch {
            return null;
        }
    }

    /** Draws the share card at 1080×1920; posters that cannot be read become plain tiles. */
    async renderCard() {
        const review = this.review;
        const canvas = document.createElement('canvas');
        canvas.width = CARD_WIDTH;
        canvas.height = CARD_HEIGHT;
        const context = canvas.getContext('2d');
        const { bg, fg } = this.colors();
        const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
        await document.fonts?.ready;
        const posters = review.top.slice(0, 5);
        const background = this.titleOf(review.film?.movieId || posters[0]).posterUrl;
        const [backdrop, ...images] = await Promise.all([
            this.cardStyle === 'poster' ? this.image(background) : null,
            ...posters.map(movieId => this.image(this.titleOf(movieId).posterUrl))
        ]);

        context.fillStyle = bg;
        context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
        if (backdrop) {
            const scale = Math.max(CARD_WIDTH / backdrop.width, CARD_HEIGHT / backdrop.height) * 1.06;
            context.filter = 'blur(6px) brightness(0.42)';
            context.drawImage(backdrop, (CARD_WIDTH - backdrop.width * scale) / 2, (CARD_HEIGHT - backdrop.height * scale) / 2, backdrop.width * scale, backdrop.height * scale);
            context.filter = 'none';
        }
        const pad = 88;
        context.fillStyle = fg;
        context.textBaseline = 'alphabetic';
        // The avatar is the one circle.
        context.globalAlpha = 0.3;
        context.lineWidth = 3;
        context.strokeStyle = fg;
        context.beginPath();
        context.arc(pad + 36, 156, 34, 0, Math.PI * 2);
        context.stroke();
        context.globalAlpha = 1;
        context.font = `700 26px ${font}`;
        context.textAlign = 'center';
        const initials = String(this.user.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word.charAt(0).toUpperCase()).join('');
        context.fillText(initials, pad + 36, 165);
        context.textAlign = 'left';
        context.font = `600 34px ${font}`;
        context.fillText(this.t('card_top', { name: this.shortName() }), pad + 92, 168);

        context.font = `800 400px ${font}`;
        context.letterSpacing = '-24px';
        context.fillText(String(review.year), pad - 16, 560);
        context.letterSpacing = '0px';
        context.globalAlpha = 0.7;
        context.font = `600 52px ${font}`;
        context.fillText(this.typeName(review), pad, 660, CARD_WIDTH - pad * 2);
        context.globalAlpha = 1;

        const width = 210;
        const height = width * 1.5;
        posters.forEach((movieId, index) => {
            const x = pad + index * (width - 26);
            const y = 740 + (index % 2 ? 24 : 0);
            context.save();
            context.translate(x + width / 2, y + height / 2);
            context.rotate(((index % 2 ? 4 : -4) * Math.PI) / 180);
            context.shadowColor = 'rgba(0, 0, 0, 0.35)';
            context.shadowBlur = 40;
            context.shadowOffsetY = 18;
            context.beginPath();
            context.roundRect(-width / 2, -height / 2, width, height, 14);
            context.fillStyle = fg;
            context.globalAlpha = images[index] ? 1 : 0.12;
            context.fill();
            context.shadowColor = 'transparent';
            context.globalAlpha = 1;
            if (images[index]) {
                context.clip();
                const image = images[index];
                const scale = Math.max(width / image.width, height / image.height);
                context.drawImage(image, -image.width * scale / 2, -image.height * scale / 2, image.width * scale, image.height * scale);
            }
            context.restore();
        });

        const stats = this.cardStats(review);
        const top = 1420;
        context.globalAlpha = 0.22;
        context.fillRect(pad, top, CARD_WIDTH - pad * 2, 2);
        context.globalAlpha = 1;
        const column = (CARD_WIDTH - pad * 2) / 2;
        stats.forEach(([value, label], index) => {
            const x = pad + (index % 2) * column;
            const y = top + 96 + Math.floor(index / 2) * 150;
            context.font = `800 52px ${font}`;
            let text = value;
            while (context.measureText(text).width > column - 24 && text.length > 4) text = `${text.slice(0, -2)}…`;
            context.fillText(text, x, y);
            context.globalAlpha = 0.65;
            context.font = `500 28px ${font}`;
            context.fillText(label, x, y + 44);
            context.globalAlpha = 1;
        });
        context.globalAlpha = 0.55;
        context.font = `500 28px ${font}`;
        context.fillText(this.t('card_foot'), pad, CARD_HEIGHT - pad);
        context.globalAlpha = 1;
        return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Canvas is empty'))), 'image/png'));
    }

    async withPending(button, action) {
        if (button.disabled) return;
        button.disabled = true;
        button.classList.add('btn--pending');
        button.setAttribute('aria-busy', 'true');
        try {
            await action();
        } finally {
            button.disabled = false;
            button.classList.remove('btn--pending');
            button.removeAttribute('aria-busy');
        }
    }

    saveCard(button) {
        return this.withPending(button, async () => {
            try {
                const blob = await this.renderCard();
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = this.t('card_file', { year: this.review.year });
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
                globalThis.Utils?.showToast?.(this.t('card_saved'), 'success');
                this.onCardShared?.();
            } catch (error) {
                console.warn('YearReview: card not saved', error);
                globalThis.Utils?.showToast?.(this.t('card_failed'), 'error');
            }
        });
    }

    copyCard(button) {
        return this.withPending(button, async () => {
            try {
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': this.renderCard() })]);
                globalThis.Utils?.showToast?.(this.t('card_copied'), 'success');
                this.onCardShared?.();
            } catch (error) {
                console.warn('YearReview: card not copied', error);
                globalThis.Utils?.showToast?.(this.t('card_copy_failed'), 'error');
            }
        });
    }
}
