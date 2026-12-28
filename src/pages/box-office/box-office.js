import { i18n } from '../../shared/i18n/I18n.js';
import { countryCode } from '../../shared/data/countries.js';
import { intl } from '../../shared/utils/intl.js';
import { repaint } from '../../shared/utils/repaint.js';

/**
 * «Прокат»: a weekend, a year and the all-time records. BoxOfficeService reads and keeps The
 * Numbers' pages and matches films to TMDB; this file only draws. Every sum on screen is The
 * Numbers' own or a sum of its rows.
 *
 * The site closes itself to an address that reads much, so a page is asked for only when the
 * open tab shows it: a film's own page once the film is chosen, a year's tables once it is.
 */

const service = new BoxOfficeService({
    tmdbService: typeof TMDBService === 'function' ? new TMDBService() : null,
    gapMs: 1500
});

const CURRENT_YEAR = new Date().getFullYear();
const TABS = ['now', 'years', 'records'];
const WEEKENDS = 8;
const TOP = 10;
const YEARS = 12;
const MAP_FILMS = 20;
const RECORDS_STEP = 25;
const RACE_FILMS = 5;
/** The map is laid out for this box; its tiles are placed in per cent, so any width will do. */
const MAP = { width: 1248, height: 640 };
const LOADING = Symbol('loading');

const state = {
    tab: 'now',
    /** The newest chart: { data, fetchedAt, stale }. */
    latest: null,
    /** Past charts by date: a chart, LOADING, or null when it did not come. */
    weekends: new Map(),
    date: null,
    film: null,
    /** On a narrow window the film's card opens under its row, and only when asked. */
    isFilmOpen: false,
    showAll: false,
    race: null,
    /** Films' own pages by slug, and the years' tables this browser had already. */
    films: new Map(),
    keptYears: new Map(),
    year: CURRENT_YEAR,
    // Chosen by hand; until then a year without films yet gives way to the last whole one.
    yearChosen: false,
    genre: null,
    showYearList: false,
    worldYears: new Map(),
    usYears: new Map(),
    scope: 'world',
    records: new Map(),
    recordsShown: RECORDS_STEP,
    seen: 'all',
    /** Normalized title → the user's marks of films with it; null for a guest. */
    marks: null,
    errors: new Map(),
    matches: {},
    // Films TMDB has answered for (a match or none); before that a genre is unknown.
    matchAnswered: new Set(),
    stale: new Set(),
    // ?film=<The Numbers slug>: the film a link opened this page for (Home, the film page).
    marked: new URLSearchParams(location.search).get('film'),
    markShown: { now: false, records: false },
    markScrolled: false,
    raceWidth: 1200
};

/** The choices «Back» from a film returns to; the tab is in the address. */
const KEPT_CHOICES = ['date', 'film', 'isFilmOpen', 'showAll', 'race', 'year', 'yearChosen', 'genre', 'showYearList', 'scope', 'recordsShown', 'seen'];

const panels = {
    now: document.getElementById('boPanelNow'),
    years: document.getElementById('boPanelYears'),
    records: document.getElementById('boPanelRecords')
};
const narrow = window.matchMedia('(max-width: 1024px)');

// ----- words and numbers -----

const t = (key, values) => i18n.get(`box_office.${key}`, values);
const plural = (key, count) => i18n.plural(`box_office.${key}`, count);
const escapeHtml = value => Utils.escapeHtml(value);
const localeTag = () => (i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US');
const sum = (list, key) => list.reduce((total, item) => total + (item[key] || 0), 0);

/** A sentence whose values stand out; the text and the values are both escaped. */
const say = (key, values) => escapeHtml(t(key)).replace(/\{(\w+)\}/g, (name, field) => {
    const value = values[field];
    if (value === undefined) return name;
    return field === 'film' || field === 'percent' || field === 'times' ? escapeHtml(value) : `<b>${escapeHtml(value)}</b>`;
});

function number(value, digits = 0, least = digits) {
    return intl('NumberFormat', localeTag(), { minimumFractionDigits: least, maximumFractionDigits: digits }).format(value);
}

/** $118 млн, $39,3 млн, $1,55 млрд, $29 696. */
function money(value) {
    if (!Number.isFinite(value)) return '—';
    if (value >= 1e9) return `$${number(value / 1e9, 2)}\u00a0${t('billion')}`;
    if (value >= 999_500) return `$${number(value / 1e6, value >= 99.95e6 ? 0 : 1, 0)}\u00a0${t('million')}`;
    return `$${number(value)}`;
}

/** «в 3,9 раза», «в 31 раз». */
const times = ratio => plural('times', ratio < 10 ? Math.round(ratio * 10) / 10 : Math.round(ratio));

const day = date => new Date(`${date}T00:00:00Z`);
const dayName = (date, month = 'long') => i18n.formatDate(date, { year: 'never', month });

/** «25–27 декабря»: the Friday to Sunday of a chart. */
function weekendName(date) {
    const end = new Date(day(date).getTime() + 2 * 24 * 60 * 60 * 1000);
    return intl('DateTimeFormat', localeTag(), { day: 'numeric', month: 'long', timeZone: 'UTC' }).formatRange(day(date), end);
}

function genreName(genre) {
    const key = String(genre || 'Other').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
    const name = t(`genres.${key}`);
    return name.startsWith('box_office.') ? genre : name;
}

const icon = name => (typeof Icons !== 'undefined' && Icons[name]) || '';

// ----- films -----

const matchOf = film => state.matches[film.slug] || null;
/** Some slugs have no year; TMDB's stands in. */
const yearOf = film => film.year || matchOf(film)?.year || null;
const titleOf = film => (i18n.currentLocale === 'ru' && matchOf(film)?.title) || film.title;

function poster(film, width, className = 'bo-poster') {
    const path = matchOf(film)?.posterPath;
    return Utils.posterHtml(path && `https://image.tmdb.org/t/p/original${path}`, width, className);
}

const filmHref = film => (matchOf(film) ? BoxOfficeService.filmPageUrl(film, matchOf(film)) : '');

/** A film's name, a link to its page over the whole row once TMDB knows the film. */
function filmLink(film) {
    const title = escapeHtml(titleOf(film));
    const href = filmHref(film);
    return href ? `<a class="bo-name bo-name--link" href="${escapeHtml(href)}" title="${title}">${title}</a>` : `<span class="bo-name" title="${title}">${title}</span>`;
}

/*
 * The user's own marks. The charts know no Kinopoisk ids and a kept rating knows only that
 * one, so films meet by title and year in the bookmarks, which hold both.
 */
async function loadMarks() {
    const uid = await window.firebaseManager?.savedUserId?.();
    if (!uid) return;
    const ratings = new RatingService(window.firebaseManager);
    const [bookmarks, kept] = await Promise.all([FavoriteService.readCopy('bookmarks', uid), ratings.readKeptRatings(uid)]);
    if (!bookmarks) return;
    const scores = ratings.scoresOf(kept?.ratings || []);
    const marks = new Map();
    for (const item of bookmarks.items) {
        const mark = { year: Number(item.releaseYear) || null, status: item.status, score: scores.get(String(Number(item.movieId))) || 0 };
        const titles = [item.movieTitle, item.movieTitleRu, item.movieTitleOriginal].map(title => BoxOfficeService.normalizeTitle(title));
        for (const title of new Set(titles.filter(Boolean))) marks.set(title, [...(marks.get(title) || []), mark]);
    }
    state.marks = marks;
    scheduleRepaint();
}

function markOf(film) {
    if (!state.marks) return null;
    const match = matchOf(film);
    const year = yearOf(film);
    const titles = [film.searchTitle, film.title, match?.title, match?.originalTitle].map(title => BoxOfficeService.normalizeTitle(title));
    for (const title of titles) {
        const mark = title && state.marks.get(title)?.find(item => item.year && year && Math.abs(item.year - year) <= 1);
        if (mark) return mark;
    }
    return null;
}

const isSeen = film => {
    const mark = markOf(film);
    return Boolean(mark && (mark.score || mark.status === 'watched'));
};

function markHtml(film) {
    const mark = markOf(film);
    if (!mark) return '';
    const [label, body] = mark.score ? [t('mark_score', { score: mark.score }), `${icon('STAR')}${mark.score}`]
        : mark.status === 'watched' ? [t('mark_watched'), icon('CHECK')]
            : [t(mark.status === 'watching' ? 'mark_watching' : 'mark_plan'), icon('BOOKMARK_FILLED')];
    return `<span class="bo-mark" title="${escapeHtml(label)}"><span class="sr-only">${escapeHtml(label)}</span><span aria-hidden="true">${body}</span></span>`;
}

/*
 * Background answers (pages, TMDB matches) repaint the open tab once per frame. A button
 * moved between mousedown and mouseup loses its click, so none happens while a pointer is
 * down; it runs on release instead.
 */
let repaintFrame = 0;
let pointerDown = false;
let repaintWaiting = false;
function scheduleRepaint() {
    if (pointerDown) {
        repaintWaiting = true;
        return;
    }
    cancelAnimationFrame(repaintFrame);
    repaintFrame = requestAnimationFrame(() => render());
}

function holdRepaintsWhilePressed() {
    document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
    const release = () => {
        if (!pointerDown) return;
        pointerDown = false;
        // After the click handlers of this press have run.
        if (repaintWaiting) setTimeout(() => { repaintWaiting = false; scheduleRepaint(); }, 0);
    };
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
}

/** Matches films to TMDB. Rows on screen go `first`; genre lookups wait behind them. */
function matchFilms(films, { first = true } = {}) {
    const wanted = films.filter(film => film?.slug && !(film.slug in state.matches));
    if (!wanted.length) return;
    wanted.forEach(film => { state.matches[film.slug] = null; });
    service.matchFilms(wanted, {
        first,
        onMatch: (slug, match) => {
            state.matches[slug] = match;
            state.matchAnswered.add(slug);
            scheduleRepaint();
        }
    }).catch(() => ({})).then(() => {
        // Misses and failures are answers too: the film keeps no poster and no TMDB genre.
        wanted.forEach(film => state.matchAnswered.add(film.slug));
        scheduleRepaint();
    });
}

// ----- loading -----

function markStale(key, result) {
    if (result?.stale) state.stale.add(key);
    else state.stale.delete(key);
    document.getElementById('boStale').hidden = state.stale.size === 0;
}

function showUpdated(timestamp) {
    document.getElementById('boUpdated').textContent = timestamp ? `${t('updated')} ${intl('DateTimeFormat', localeTag(), {
        day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
    }).format(new Date(timestamp))}` : '';
}

const waiting = new Set();

/** Asks for something once: not while it loads, nor after it failed until «Повторить» (`force`). */
async function ask(key, load, keep, force = false) {
    if (waiting.has(key) || (state.errors.has(key) && !force)) return;
    waiting.add(key);
    state.errors.delete(key);
    try {
        const result = await load({ force });
        keep(result);
        markStale(key, result);
    } catch (error) {
        state.errors.set(key, error);
    }
    waiting.delete(key);
    scheduleRepaint();
}

function askWeekend(force) {
    if (state.latest && !force) return;
    void ask('weekend', options => service.getWeekend(options), result => {
        state.latest = result;
        void loadPastWeekends(result.data.date);
    }, force);
}

/** The weekends before: those this browser keeps at once, the rest one after another. */
async function loadPastWeekends(latest) {
    if (!latest) return;
    const dates = Array.from({ length: WEEKENDS - 1 }, (_, index) => BoxOfficeService.weekendBefore(latest, index + 1));
    const kept = await service.keptWeekends().catch(() => ({}));
    dates.forEach(date => { if (!state.weekends.get(date)?.films) state.weekends.set(date, kept[date] || LOADING); });
    scheduleRepaint();
    for (const date of dates) {
        const chart = await service.getPastWeekend(date).catch(() => null);
        state.weekends.set(date, chart || kept[date] || null);
        scheduleRepaint();
    }
}

function askFilm(film, force) {
    if (state.films.has(film.slug) && !force) return;
    void ask(`film_${film.slug}`, options => service.getFilm(film.slug, options), ({ data }) => state.films.set(film.slug, data), force);
    if (film.year && !state.keptYears.has(film.year)) {
        state.keptYears.set(film.year, null);
        void service.keptWorldYear(film.year).then(films => {
            state.keptYears.set(film.year, films);
            scheduleRepaint();
        }).catch(() => {});
    }
}

function askYear(year, force) {
    if (!state.worldYears.has(year) || force) {
        void ask(`world_${year}`, options => service.getWorldYear(year, options), result => state.worldYears.set(year, result), force);
    }
    if (!state.usYears.has(year) || force) {
        void ask(`us_${year}`, options => service.getYear(year, options), result => state.usYears.set(year, result), force);
    }
}

/** The sum of a year's hundred films: from its table when it is here, else the one known by heart. */
function yearTotal(year) {
    const films = state.worldYears.get(year)?.data;
    return films ? sum(films, 'worldwide') : BoxOfficeService.YEAR_TOTALS[year] || null;
}

function askRecords(scope, force) {
    if (state.records.has(scope) && !force) return;
    void ask(`records_${scope}`, options => service.getRecords(scope, options), result => state.records.set(scope, result), force);
}

// ----- shared pieces -----

const skeleton = (rows = 6) => `<div class="bo-skeleton" role="status" aria-label="${escapeHtml(t('loading'))}">${'<i></i>'.repeat(rows)}</div>`;

/** The shared page states (components.css). */
function errorState(key) {
    const isBlocked = /BLOCKED|HTTP_(?:401|403|429)/.test(state.errors.get(key)?.message);
    return `<div class="panel"><div class="error-state" role="alert">
        <div class="error-state-icon" aria-hidden="true">${icon('WARNING')}</div>
        <h2 class="error-state-title">${escapeHtml(t('error_title'))}</h2>
        <p class="error-state-text">${escapeHtml(t(isBlocked ? 'error_blocked' : 'error_text'))}</p>
        <button type="button" class="btn btn-primary error-state-btn" data-action="retry">${escapeHtml(t('retry'))}</button>
    </div></div>`;
}

function emptyState(title = t('empty_title'), text = t('empty_text')) {
    return `<div class="empty-state" role="status">
        <div class="empty-state-icon" aria-hidden="true">${icon('CHART_BARS')}</div>
        <h2 class="empty-state-title">${escapeHtml(title)}</h2>
        <p class="empty-state-text">${escapeHtml(text)}</p>
    </div>`;
}

/**
 * The head of a tab: what the numbers say, and the bars that choose another weekend or year.
 * @param {{key: string|number, value: number|null, shown: string, name: string, short: string, label: string, isWaiting?: boolean}[]} bars
 */
function top({ title, text, note, bars, chosen, action, label }) {
    const most = Math.max(...bars.map(bar => bar.value || 0), 1);
    const items = bars.map(bar => `<button type="button" class="bo-bar" data-key="${bar.key}" data-action="${action}" data-value="${bar.key}" aria-pressed="${bar.key === chosen}" aria-label="${escapeHtml(bar.label)}"${bar.value === null && action === 'weekend' ? ' disabled' : ''}>
        <span class="bo-bar__value">${escapeHtml(bar.shown)}</span>
        <span class="bo-bar__track${bar.isWaiting ? ' is-waiting' : ''}"><i style="height:${bar.value === null ? 0 : Math.max(bar.value / most * 100, 2).toFixed(2)}%"></i></span>
        <span class="bo-bar__name"><span>${escapeHtml(bar.name)}</span><span>${escapeHtml(bar.short)}</span></span>
    </button>`).join('');
    return `<section class="panel bo-top">
        <div class="bo-top__text"><h2>${escapeHtml(title)}</h2><p class="bo-say">${text}</p><p class="bo-note">${escapeHtml(note)}</p></div>
        <div class="bo-bars" role="group" aria-label="${escapeHtml(label)}" style="--bars:${bars.length}">${items}</div>
    </section>`;
}

function change(film) {
    if (film.isNew) return `<span class="bo-quiet">${escapeHtml(t('opening'))}</span>`;
    if (film.change === null) return '<span class="bo-quiet">—</span>';
    if (film.change === 0) return '<span class="bo-quiet">0%</span>';
    const isUp = film.change > 0;
    const shown = film.change > 999 ? `×${number(film.change / 100 + 1)}` : `${number(Math.abs(film.change))}%`;
    return `<span class="${isUp ? 'bo-up' : 'bo-down'}">${isUp ? '▲' : '▼'}\u00a0${shown}</span>`;
}

function movement(film, rank) {
    if (film.isNew) return `<small>${escapeHtml(t('new_badge'))}</small>`;
    if (!film.previousRank || film.previousRank === rank) return '';
    const steps = film.previousRank - rank;
    const label = escapeHtml(t(steps > 0 ? 'moved_up' : 'moved_down', { n: Math.abs(steps) }));
    return `<small class="${steps > 0 ? 'bo-up' : 'bo-down'}" title="${label}"><span aria-hidden="true">${steps > 0 ? '▲' : '▼'}\u00a0${Math.abs(steps)}</span><span class="sr-only">${label}</span></small>`;
}

// ----- «Уикенд» -----

/** The charts at hand, the oldest first. */
function weekendCharts() {
    const past = [...state.weekends.values()].filter(chart => chart?.films);
    return [...past, state.latest.data].sort((left, right) => (left.date < right.date ? -1 : 1));
}

const chartOf = date => (date === state.latest.data.date ? state.latest.data : state.weekends.get(date));
const chartBefore = date => {
    const before = state.weekends.get(BoxOfficeService.weekendBefore(date, 1));
    return before?.films ? before : null;
};

function weekendText(chart) {
    const before = chartBefore(chart.date);
    const ratio = before?.total ? chart.total / before.total : null;
    const percent = ratio === null ? null : Math.round(Math.abs(ratio - 1) * 100);
    const key = percent === null ? 'say_total' : percent === 0 ? 'say_total_same' : ratio < 1 ? 'say_total_less' : ratio >= 3 ? 'say_total_times' : 'say_total_more';
    const leader = chart.films[0];
    const fresh = chart.films.slice(0, TOP).filter(film => film.isNew).length;
    return [
        say(key, { total: money(chart.total), percent, times: ratio && times(ratio) }),
        say(leader.isNew ? 'say_leader_new' : 'say_leader', { film: titleOf(leader), gross: money(leader.gross), percent: Math.round(leader.gross / chart.total * 100) }),
        fresh ? escapeHtml(plural('say_new', fresh)) : ''
    ].filter(Boolean).join(' ');
}

function weekendTop(chart) {
    const latest = state.latest.data.date;
    const bars = Array.from({ length: WEEKENDS }, (_, index) => {
        const date = index === WEEKENDS - 1 ? latest : BoxOfficeService.weekendBefore(latest, WEEKENDS - 1 - index);
        const data = chartOf(date);
        const value = data?.total ?? null;
        return {
            key: date,
            value,
            isWaiting: data === LOADING || data === undefined,
            shown: value === null ? '' : number(value / 1e6),
            name: dayName(date, 'short'),
            short: `${day(date).getUTCDate()}.${String(day(date).getUTCMonth() + 1).padStart(2, '0')}`,
            label: `${weekendName(date)}: ${value === null ? t('weekend_missing') : money(value)}`
        };
    });
    return top({
        title: weekendName(chart.date),
        text: weekendText(chart),
        note: t(chart.films.some(film => film.estimate) && chart.date === latest ? 'weekend_note_estimate' : 'weekend_note'),
        bars,
        chosen: chart.date,
        action: 'weekend',
        label: t('weekend_bars')
    });
}

/** A film's weekends up to this one, as small bars; one weekend shows none. */
function pastBars(film, charts, date) {
    const grosses = charts.filter(chart => chart.date <= date)
        .map(chart => chart.films.find(item => item.slug === film.slug)?.gross).filter(Boolean);
    if (grosses.length < 2) return '';
    const most = Math.max(...grosses);
    return grosses.map(gross => `<i style="height:${(gross / most * 100).toFixed(1)}%"></i>`).join('');
}

function weekendRow(film, chart, charts, card) {
    const isChosen = film.slug === state.film && (!narrow.matches || state.isFilmOpen);
    // The Numbers leaves a film whose gross it estimates without a rank, but in its place.
    const rank = film.rank ?? chart.films.indexOf(film) + 1;
    return `<li data-key="${escapeHtml(film.slug)}">
        <button type="button" class="bo-row bo-row--weekend" data-action="film" data-film="${escapeHtml(film.slug)}" aria-pressed="${isChosen}">
            <span class="bo-rank">${rank}${movement(film, rank)}</span>
            ${poster(film, 40)}
            <span class="bo-body"><span class="bo-title"><span class="bo-name">${escapeHtml(titleOf(film))}</span>${markHtml(film)}</span>
                <span class="bo-track"><i style="width:${Math.max(film.gross / chart.films[0].gross * 100, 0.6).toFixed(2)}%"></i></span></span>
            <span class="bo-history" aria-hidden="true">${pastBars(film, charts, chart.date)}</span>
            <span class="bo-gross">${escapeHtml(money(film.gross))}</span>
            <span class="bo-change">${change(film)}</span>
        </button>${isChosen && narrow.matches ? `<div class="bo-film bo-film--inline">${card}</div>` : ''}
    </li>`;
}

/** What happened to the film this weekend, and where that leaves it. */
function verdict(film, chart, page) {
    const says = [];
    const add = (key, values = {}) => says.push(escapeHtml(t(key, values)));
    const before = chartBefore(chart.date)?.films.find(item => item.slug === film.slug);
    const wide = before?.theaters && film.theaters >= 600 && film.theaters >= before.theaters * 3;
    if (film.isNew) add('film_opening');
    else if (film.change !== null) {
        const percent = number(Math.abs(film.change));
        if (film.change <= -60) add('film_crash', { percent });
        else if (film.change < -35) add('film_drop', { percent });
        else if (film.change < 0) add('film_hold', { percent });
        else if (film.change === 0) add('film_same');
        else if (film.change < 200) add('film_growth', { percent });
        else add('film_growth_times', { times: times(film.change / 100 + 1) });
    }
    if (wide) add('film_wide', { before: number(before.theaters), after: plural('theaters', film.theaters) });
    const rank = (state.worldYears.get(film.year)?.data || state.keptYears.get(film.year))?.find(item => item.slug === film.slug)?.rank;
    if (rank) add('film_world_rank', { rank, year: film.year });
    if (page?.budget) {
        const ratio = page.worldwide / page.budget;
        const budget = money(page.budget);
        if (ratio < 0.95) add('film_budget_part', { percent: number(ratio * 100), budget });
        else if (ratio < 1.1) add('film_budget_same', { budget });
        else add('film_budget_times', { times: times(ratio), budget });
    }
    return says.join(' ');
}

function daysChart(days) {
    if (days.length < 3) return '';
    const best = days.reduce((left, right) => (right.gross > left.gross ? right : left));
    const from = days[0].date;
    const to = days.at(-1).date;
    const label = t('film_days_label', { from: dayName(from), to: dayName(to), best: dayName(best.date), gross: money(best.gross) });
    return `<div data-key="days"><h4>${escapeHtml(t('film_days'))}<span>${escapeHtml(t('film_days_note'))}</span></h4>
        <div class="bo-days" role="img" aria-label="${escapeHtml(label)}">${days.map(({ date, gross }) => `<i${[0, 5, 6].includes(day(date).getUTCDay()) ? ' class="is-weekend"' : ''} style="height:${Math.max(gross / best.gross * 100, 1).toFixed(1)}%" title="${escapeHtml(`${dayName(date)}: ${money(gross)}`)}"></i>`).join('')}</div>
        <div class="bo-axis"><span>${escapeHtml(dayName(from, 'short'))}</span><span>${escapeHtml(dayName(to, 'short'))}</span></div></div>`;
}

function countries(list) {
    if (!list.length) return '';
    const most = list[0].gross;
    return `<div data-key="countries"><h4>${escapeHtml(t('film_countries'))}<span>${escapeHtml(t('film_countries_note'))}</span></h4>
        <ul class="bo-countries">${list.slice(0, 5).map(({ name, gross }) => {
        const shown = i18n.countryName(countryCode(name.replace(/\s*\(CIS\)$/, ''))) || name;
        return `<li><span title="${escapeHtml(shown)}">${escapeHtml(shown)}</span><i style="width:${(gross / most * 100).toFixed(1)}%"></i><b>${escapeHtml(money(gross))}</b></li>`;
    }).join('')}</ul></div>`;
}

function filmCard(film, chart) {
    askFilm(film);
    const page = state.films.get(film.slug);
    const hasFailed = !page && state.errors.has(`film_${film.slug}`);
    const minutes = page?.minutes;
    const facts = [
        titleOf(film) === film.title ? '' : film.title,
        minutes ? t('film_duration', { hours: Math.floor(minutes / 60), minutes: minutes % 60 }) : ''
    ].filter(Boolean).join(' · ');
    const href = filmHref(film);
    const figure = (key, value) => `<div><dt>${escapeHtml(t(key))}</dt><dd>${escapeHtml(value)}</dd></div>`;
    return `<div class="bo-film__head" data-key="head-${escapeHtml(film.slug)}">${poster(film, 116, 'bo-film__poster')}
            <div><h3>${escapeHtml(titleOf(film))}</h3>${facts ? `<p class="bo-note">${escapeHtml(facts)}</p>` : ''}<p class="bo-film__say">${verdict(film, chart, page)}</p></div></div>
        <dl class="bo-figures">${figure('film_us', money(page?.domestic ?? film.total))}${figure('film_world', page ? money(page.worldwide) : hasFailed ? '—' : '…')}${figure('film_per_theater', money(film.average))}</dl>
        ${page ? daysChart(page.days) + countries(page.countries)
        : hasFailed ? `<p class="bo-note">${escapeHtml(t('film_failed'))} <button type="button" class="btn btn-sm" data-action="retry-film">${escapeHtml(t('retry'))}</button></p>` : skeleton(3)}
        <div class="bo-film__actions">${href ? `<a class="btn btn-primary" href="${escapeHtml(href)}">${escapeHtml(t('film_open'))}</a>` : ''}
            <a class="btn" href="${escapeHtml(film.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('film_source'))}</a></div>`;
}

/** Films whose run began within the kept weekends: their total at each of them, by day in release. */
function raceLines(charts) {
    const lines = new Map();
    for (const film of charts.flatMap(chart => chart.films)) {
        if (!film.days || !film.total) continue;
        if (!lines.has(film.slug)) lines.set(film.slug, { film, points: [] });
        lines.get(film.slug).points.push({ day: film.days, total: film.total });
    }
    return [...lines.values()].filter(({ points }) => points.length > 1 && points[0].day <= 7)
        .sort((left, right) => right.points.at(-1).total - left.points.at(-1).total).slice(0, RACE_FILMS);
}

function raceSection(charts) {
    const lines = raceLines(charts);
    if (lines.length < 2) return '';
    matchFilms(lines.map(line => line.film));
    const chosen = [state.race, state.film].find(slug => lines.some(line => line.film.slug === slug)) || lines[0].film.slug;
    const width = state.raceWidth;
    const isSmall = width < 640;
    const box = { left: 4, right: isSmall ? 72 : 230, top: 12, bottom: 28, height: 320 };
    const lastDay = Math.max(...lines.map(line => line.points.at(-1).day));
    const most = lines[0].points.at(-1).total;
    const x = value => box.left + value / lastDay * (width - box.left - box.right);
    const y = value => box.height - box.bottom - value / most * (box.height - box.bottom - box.top);
    // Two or more lines of the grid on round sums.
    const step = [1e6, 2e6, 5e6, 1e7, 2e7, 5e7, 1e8, 2e8, 5e8, 1e9].find(size => most / size <= 5) || 1e9;
    const grid = Array.from({ length: Math.floor(most / step) + 1 }, (_, index) => index * step)
        .map(value => `<line x1="${box.left}" x2="${width - box.right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"/>${value ? `<text x="${box.left}" y="${(y(value) - 6).toFixed(1)}">${escapeHtml(money(value))}</text>` : ''}`).join('');
    const ticks = [1, ...[10, 20, 30, 40, 50].filter(value => value <= lastDay)]
        .map(value => `<text x="${x(value).toFixed(1)}" y="${box.height - 8}"${value === 1 ? '' : ' text-anchor="middle"'}>${value === 1 && !isSmall ? escapeHtml(t('race_first_day')) : value}</text>`).join('');
    const drawn = [...lines].sort((left, right) => (left.film.slug === chosen) - (right.film.slug === chosen)).map(({ film, points }) => {
        const path = [{ day: 0, total: 0 }, ...points].map(point => `${x(point.day).toFixed(1)} ${y(point.total).toFixed(1)}`).join('L');
        const dots = points.map(point => `<rect x="${(x(point.day) - 4).toFixed(1)}" y="${(y(point.total) - 4).toFixed(1)}" width="8" height="8" rx="2"><title>${escapeHtml(`${titleOf(film)}. ${t('race_day', { day: point.day, gross: money(point.total) })}`)}</title></rect>`).join('');
        return `<g class="bo-line${film.slug === chosen ? ' is-chosen' : ''}"><path d="M${path}"/>${dots}</g>`;
    }).join('');
    // The names at the ends of the lines: moved apart when they would lie over each other.
    const ends = lines.map(({ film, points }) => ({ film, x: x(points.at(-1).day) + 12, y: y(points.at(-1).total) - 4, total: points.at(-1).total }))
        .filter(end => !isSmall || end.film.slug === chosen).sort((left, right) => left.y - right.y);
    ends.forEach((end, index) => {
        const above = ends.slice(0, index).filter(other => Math.abs(other.x - end.x) < 220).at(-1);
        if (above && end.y - above.y < 17) end.y = above.y + 17;
    });
    const names = ends.map(end => {
        const title = titleOf(end.film);
        const short = title.length > 24 ? `${title.slice(0, 23).trimEnd()}…` : title;
        return `<text class="bo-line__name${end.film.slug === chosen ? ' is-chosen' : ''}" x="${end.x.toFixed(1)}" y="${end.y.toFixed(1)}">${escapeHtml(isSmall ? money(end.total) : `${short} · ${money(end.total)}`)}</text>`;
    }).join('');
    const label = lines.map(({ film, points }) => `${titleOf(film)}: ${t('race_day', { day: points.at(-1).day, gross: money(points.at(-1).total) })}`).join('. ');
    return `<section class="bo-section" data-key="race"><div class="section-header"><h2>${escapeHtml(t('race_title'))}</h2><span class="bo-note">${escapeHtml(t('race_note'))}</span></div>
        <div class="panel"><div class="chips chips--scroll">${lines.map(({ film }) => `<button type="button" class="chip" data-key="${escapeHtml(film.slug)}" data-action="race" data-film="${escapeHtml(film.slug)}" aria-pressed="${film.slug === chosen}">${escapeHtml(titleOf(film))}</button>`).join('')}</div>
            <div class="bo-race" data-race><svg viewBox="0 0 ${width} ${box.height}" role="img" aria-label="${escapeHtml(label)}"><g class="bo-grid">${grid}${ticks}</g>${drawn}${names}</svg></div></div></section>`;
}

function renderNow() {
    askWeekend();
    if (!state.latest) return state.errors.has('weekend') ? errorState('weekend') : `<div class="panel">${skeleton()}</div>`;
    showUpdated(state.latest.fetchedAt);
    if (!state.latest.data.films?.length) return `<div class="panel">${emptyState()}</div>`;
    const chosen = state.date && chartOf(state.date);
    const chart = chosen?.films ? chosen : state.latest.data;
    if (state.marked && !state.markShown.now) {
        state.markShown.now = true;
        const place = chart.films.findIndex(film => film.slug === state.marked);
        if (place >= 0) Object.assign(state, { film: state.marked, isFilmOpen: true, showAll: state.showAll || place >= TOP });
    }
    const film = chart.films.find(item => item.slug === state.film) || chart.films[0];
    state.film = film.slug;
    const shown = state.showAll ? chart.films : chart.films.slice(0, TOP);
    matchFilms(shown.includes(film) ? shown : [...shown, film]);
    const charts = weekendCharts();
    const hidden = chart.films.length - TOP;
    const card = !narrow.matches || state.isFilmOpen ? filmCard(film, chart) : '';
    return `${weekendTop(chart)}
        <div class="bo-columns">
            <section class="panel bo-list" aria-label="${escapeHtml(t('chart_title'))}">
                <ol data-key="${chart.date}">${shown.map(item => weekendRow(item, chart, charts, card)).join('')}</ol>
                ${hidden > 0 ? `<button type="button" class="bo-more" data-action="toggle-all" aria-expanded="${state.showAll}">${escapeHtml(state.showAll ? t('show_less') : plural('more_films', hidden))}</button>` : ''}
            </section>
            ${narrow.matches ? '' : `<aside class="panel bo-film" aria-label="${escapeHtml(t('film_pick'))}">${card}</aside>`}
        </div>
        ${raceSection(charts)}`;
}

// ----- «Год» -----

/** Rectangles of the given areas that fill a box, as square as they come (squarified treemap). */
function squarify(values, { width, height }) {
    const rects = [];
    let box = { x: 0, y: 0, width, height };
    const scale = width * height / values.reduce((total, value) => total + value, 0);
    const areas = values.map(value => value * scale);
    while (rects.length < areas.length) {
        const side = Math.min(box.width, box.height);
        const row = [];
        let total = 0;
        let worst = Infinity;
        for (const area of areas.slice(rects.length)) {
            const next = total + area;
            const ratio = Math.max(...[...row, area].map(one => Math.max(side * side * one / (next * next), next * next / (side * side * one))));
            if (ratio > worst) break;
            row.push(area);
            total = next;
            worst = ratio;
        }
        const depth = total / side;
        const isWide = box.width >= box.height;
        let offset = 0;
        for (const area of row) {
            const length = area / depth;
            rects.push(isWide ? { x: box.x, y: box.y + offset, width: depth, height: length } : { x: box.x + offset, y: box.y, width: length, height: depth });
            offset += length;
        }
        box = isWide ? { ...box, x: box.x + depth, width: box.width - depth } : { ...box, y: box.y + depth, height: box.height - depth };
    }
    return rects;
}

/** Each film's genre: The Numbers' own from its US table, else TMDB's first one; undefined until known. */
function yearGenres(year, films) {
    const table = state.usYears.get(year)?.data;
    if (!table && !state.errors.has(`us_${year}`)) return null;
    const genres = new Map((table || []).map(film => [film.slug, film.genre]));
    matchFilms(films.filter(film => !genres.has(film.slug)), { first: false });
    const known = films.map(film => BoxOfficeService.worldGenre(film, genres, state.matchAnswered.has(film.slug) ? matchOf(film) : undefined));
    return known.includes(undefined) ? null : new Map(films.map((film, index) => [film.slug, known[index]]));
}

function yearTop(year, films) {
    const isRunning = year === CURRENT_YEAR;
    const total = yearTotal(year);
    const before = isRunning ? null : yearTotal(year - 1);
    // A running year against a whole one would read as a fall all year.
    const ratio = before ? total / before : null;
    const percent = ratio === null ? null : Math.round(Math.abs(ratio - 1) * 100);
    const key = isRunning ? 'year_total_running' : percent === null ? 'year_total' : percent === 0 ? 'year_total_same' : ratio < 1 ? 'year_total_less' : ratio >= 2 ? 'year_total_times' : 'year_total_more';
    const billions = films.filter(film => film.worldwide >= 1e9).length;
    const text = films.length ? [
        say(key, { total: money(total), percent, times: ratio && times(ratio) }),
        say('year_leader', { film: titleOf(films[0]), gross: money(films[0].worldwide) }),
        billions ? escapeHtml(plural('year_billion', billions)) : ''
    ].filter(Boolean).join(' ') : escapeHtml(t('empty_text'));
    const bars = Array.from({ length: YEARS }, (_, index) => CURRENT_YEAR - YEARS + 1 + index).map(item => {
        const value = yearTotal(item);
        return {
            key: item,
            value,
            isWaiting: value === null && waiting.has(`world_${item}`),
            shown: value === null ? '' : number(value / 1e9, 1),
            name: String(item),
            short: `’${String(item).slice(2)}`,
            label: `${item}: ${value === null ? t('year_missing') : money(value)}`
        };
    });
    return top({ title: t('year_name', { year }), text, note: t(isRunning ? 'year_note_running' : 'year_note'), bars, chosen: year, action: 'year', label: t('years_bars') });
}

function yearMap(films, genres) {
    const shown = films.slice(0, MAP_FILMS);
    matchFilms(shown);
    const rects = squarify(shown.map(film => film.worldwide), MAP);
    const share = (value, whole) => `${(value / whole * 100).toFixed(3)}%`;
    return `<ol class="bo-map">${shown.map((film, index) => {
        const rect = rects[index];
        const match = matchOf(film);
        const path = rect.width > rect.height * 1.1 && match?.backdropPath ? match.backdropPath : match?.posterPath;
        const href = filmHref(film);
        const title = titleOf(film);
        const body = `${path ? Utils.posterHtml(`https://image.tmdb.org/t/p/original${path}`, Math.round(rect.width), 'bo-tile__picture') : ''}
            <span class="bo-tile__text"><b>${escapeHtml(title)}</b><small>${escapeHtml(money(film.worldwide))}</small></span>`;
        const place = `--x:${share(rect.x, MAP.width)};--y:${share(rect.y, MAP.height)};--w:${share(rect.width, MAP.width)};--h:${share(rect.height, MAP.height)}`;
        const isOff = state.genre && genres && genres.get(film.slug) !== state.genre;
        const label = `title="${escapeHtml(`${film.rank}. ${title}: ${money(film.worldwide)}`)}"`;
        return `<li class="bo-tile${path ? '' : ' is-plain'}${isOff ? ' is-off' : ''}" data-key="${escapeHtml(film.slug)}" style="${place}">${href ? `<a href="${escapeHtml(href)}" ${label}>${body}</a>` : `<div ${label}>${body}</div>`}</li>`;
    }).join('')}</ol>`;
}

function yearRow(film, most, genres) {
    return `<li class="bo-row bo-row--record" data-key="${escapeHtml(film.slug)}"><span class="bo-rank">${film.rank ?? '–'}</span>${poster(film, 40)}
        <span class="bo-body"><span class="bo-title">${filmLink(film)}${markHtml(film)}${genres ? `<span class="bo-quiet bo-title__note">${escapeHtml(genreName(genres.get(film.slug)))}</span>` : ''}</span>${splitBar(film, most)}</span>
        <span class="bo-gross">${escapeHtml(money(film.worldwide))}</span></li>`;
}

function renderYears() {
    // January: The Numbers has no films of the new year yet, so the last whole one opens.
    const isEmptyYet = state.errors.get(`world_${CURRENT_YEAR}`)?.message === 'BOX_OFFICE_PARSE_EMPTY';
    if (!state.yearChosen && isEmptyYet && state.year === CURRENT_YEAR) state.year = CURRENT_YEAR - 1;
    const { year } = state;
    askYear(year);
    for (let item = CURRENT_YEAR; item > CURRENT_YEAR - YEARS; item -= 1) {
        if (yearTotal(item) === null) void askYearTotal(item);
    }
    const result = state.worldYears.get(year);
    if (!result) {
        if (year === CURRENT_YEAR && isEmptyYet) return `${yearTop(year, [])}<div class="panel">${emptyState()}</div>`;
        return state.errors.has(`world_${year}`) ? errorState(`world_${year}`) : `<div class="panel">${skeleton()}</div>`;
    }
    showUpdated(result.fetchedAt);
    const films = result.data;
    const genres = yearGenres(year, films);
    const whole = sum(films, 'worldwide');
    const groups = genres ? [...Map.groupBy(films, film => genres.get(film.slug))]
        .map(([genre, list]) => ({ genre, gross: sum(list, 'worldwide') })).sort((left, right) => right.gross - left.gross) : [];
    if (genres && !groups.some(group => group.genre === state.genre)) state.genre = null;
    const chip = (genre, body) => `<button type="button" class="chip" data-key="${escapeHtml(genre || 'all')}" data-action="genre" data-genre="${escapeHtml(genre || '')}" aria-pressed="${(state.genre || '') === (genre || '')}">${body}</button>`;
    const chips = genres
        ? `<div class="chips chips--scroll" role="group" aria-label="${escapeHtml(t('genres_label'))}">${chip(null, escapeHtml(t('genre_all')))}${groups.map(({ genre, gross }) => {
            const percent = gross / whole * 100;
            return chip(genre, `${escapeHtml(genreName(genre))}<span class="bo-chip__share">${percent < 1 ? '&lt;1' : number(percent)}%</span>`);
        }).join('')}</div>`
        : `<p class="bo-note bo-pending" role="status">${escapeHtml(t('genres_pending'))}</p>`;
    const list = state.genre && genres ? films.filter(film => genres.get(film.slug) === state.genre) : films.slice(MAP_FILMS);
    const isOpen = Boolean(state.genre) || state.showYearList;
    if (isOpen) matchFilms(list);
    const heading = state.genre ? t('year_genre_list', { genre: genreName(state.genre) }) : t('year_list');
    return `${yearTop(year, films)}
        <section class="bo-section bo-section--tight" data-key="map"><div class="section-header"><h2>${escapeHtml(t('year_map', { year }))}</h2><span class="bo-note">${escapeHtml(t('year_map_note'))}</span></div>
            ${chips}${yearMap(films, genres)}</section>
        ${list.length ? `<section class="panel bo-list bo-section--tight" data-key="list">
            ${isOpen ? `<h2 class="bo-list__title">${escapeHtml(heading)}</h2><ol>${list.map(film => yearRow(film, films[0].worldwide, genres)).join('')}</ol>` : ''}
            ${state.genre ? '' : `<button type="button" class="bo-more" data-action="toggle-year-list" aria-expanded="${isOpen}">${escapeHtml(isOpen ? t('show_less') : plural('more_films', list.length))}</button>`}
        </section>` : ''}`;
}

/** A year whose sum is not known by heart: its table, without the genres. */
function askYearTotal(year) {
    return ask(`world_${year}`, options => service.getWorldYear(year, options), result => state.worldYears.set(year, result));
}

// ----- «Рекорды» -----

const grossOf = film => film.worldwide ?? film.domestic;

/** The US part of a gross and the rest of the world, on one scale for the whole list. */
function splitBar(film, most) {
    const home = Math.min(film.domestic || 0, grossOf(film));
    const width = value => `${(value / most * 100).toFixed(2)}%`;
    return `<span class="bo-split"><i style="width:${width(home)}"></i>${film.worldwide ? `<i style="width:${width(grossOf(film) - home)}"></i>` : ''}</span>`;
}

function nearCards(films) {
    const fresh = films.map((film, index) => ({ film, ahead: films[index - 1] })).filter(({ film, ahead }) => film.year === CURRENT_YEAR && ahead).slice(0, 3);
    if (!fresh.length) return '';
    matchFilms(fresh.flatMap(({ film, ahead }) => [film, ahead]));
    return `<section aria-label="${escapeHtml(t('near_title'))}"><ul class="bo-near" data-count="${fresh.length}">${fresh.map(({ film, ahead }) => `<li class="panel" data-key="${escapeHtml(film.slug)}">${poster(film, 64, 'bo-near__poster')}
        <div><h3>${filmLink(film)}</h3><p><b>${escapeHtml(t('near_place', { rank: film.rank }))}</b> ${escapeHtml(t('near_gap', { rank: ahead.rank, film: titleOf(ahead), gross: money(grossOf(ahead) - grossOf(film)) }))}</p></div></li>`).join('')}</ul></section>`;
}

function recordRow(film, most) {
    const isMarked = film.slug === state.marked;
    const note = film.year === CURRENT_YEAR ? `<span class="tag tag--outline">${escapeHtml(t('this_year'))}</span>` : `<span class="bo-quiet bo-title__note">${yearOf(film) || ''}</span>`;
    return `<li class="bo-row bo-row--record${isMarked ? ' is-marked' : ''}" data-key="${escapeHtml(film.slug)}"><span class="bo-rank">${film.rank ?? '–'}</span>${poster(film, 40)}
        <span class="bo-body"><span class="bo-title">${filmLink(film)}${markHtml(film)}${note}</span>${splitBar(film, most)}</span>
        <span class="bo-gross">${escapeHtml(money(grossOf(film)))}</span></li>`;
}

function renderRecords() {
    const { scope } = state;
    askRecords(scope);
    const segmented = (label, action, options, chosen) => `<div class="segmented" role="group" aria-label="${escapeHtml(label)}">${options.map(([value, text]) => `<button type="button" data-action="${action}" data-value="${value}" aria-pressed="${value === chosen}">${escapeHtml(text)}</button>`).join('')}</div>`;
    const head = tools => `<div class="bo-tools"><div class="section-header"><h2>${escapeHtml(t('records_title'))}</h2><span class="bo-note">${escapeHtml(t('records_note'))}</span></div><div class="bo-tools__choices">${tools}${segmented(t('market_label'), 'scope', [['world', t('market_world')], ['domestic', t('market_us')]], scope)}</div></div>`;
    const result = state.records.get(scope);
    if (!result) return head('') + (state.errors.has(`records_${scope}`) ? errorState(`records_${scope}`) : `<div class="panel">${skeleton()}</div>`);
    showUpdated(result.fetchedAt);
    const films = result.data;
    if (!films.length) return `${head('')}<div class="panel">${emptyState()}</div>`;
    if (state.marked && !state.markShown.records) {
        state.markShown.records = true;
        const place = films.findIndex(film => film.slug === state.marked);
        state.recordsShown = Math.max(state.recordsShown, Math.ceil((place + 1) / RECORDS_STEP) * RECORDS_STEP);
    }
    const seen = state.marks ? films.filter(isSeen) : [];
    const listed = !state.marks || state.seen === 'all' ? films : state.seen === 'yes' ? seen : films.filter(film => !seen.includes(film));
    const shown = listed.slice(0, state.recordsShown);
    matchFilms(shown);
    const most = grossOf(films[0]);
    const legend = scope === 'world' ? `<p class="bo-legend"><span><i></i>${escapeHtml(t('market_us'))}</span><span><i></i>${escapeHtml(t('rest_of_world'))}</span></p>` : '';
    const count = state.marks ? `<p class="bo-note">${escapeHtml(t('seen_count', { count: seen.length, total: films.length }))}</p>` : '';
    const filter = state.marks ? segmented(t('seen_label'), 'seen', [['all', t('seen_all')], ['yes', t('seen_yes')], ['no', t('seen_no')]], state.seen) : '';
    return `${nearCards(films)}
        ${head(filter)}
        ${legend || count ? `<div class="bo-under">${count}${legend}</div>` : ''}
        <section class="panel bo-list" data-key="records">${shown.length ? `<ol>${shown.map(film => recordRow(film, most)).join('')}</ol>` : emptyState(t('seen_none'), t(state.seen === 'yes' ? 'seen_none_yes' : 'seen_none_no'))}
            ${listed.length > shown.length ? `<button type="button" class="bo-more" data-action="more-records">${escapeHtml(t('show_more'))}</button>` : ''}</section>`;
}

// ----- page -----

/** The lines are drawn at their measured width, so one unit is one pixel and the names keep their size. */
const raceObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (width > 0 && Math.abs(state.raceWidth - width) > 1) {
        state.raceWidth = width;
        scheduleRepaint();
    }
}) : null;
let watchedRace = null;

function render() {
    Object.entries(panels).forEach(([name, panel]) => { panel.hidden = name !== state.tab; });
    const panel = panels[state.tab];
    const html = state.tab === 'now' ? renderNow() : state.tab === 'years' ? renderYears() : renderRecords();
    repaint(panel, html);
    panel.setAttribute('aria-busy', String(/bo-skeleton/.test(html)));
    const race = panel.querySelector('[data-race]');
    if (race && race !== watchedRace) {
        raceObserver?.disconnect();
        raceObserver?.observe(race);
        watchedRace = race;
    }
    // Bring the marked film into view once, when its row first appears.
    const marked = state.marked && !state.markScrolled && panel.querySelector(`li[data-key="${CSS.escape(state.marked)}"]:is(.is-marked, :has([data-action="film"]))`);
    if (marked) {
        state.markScrolled = true;
        marked.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
}

function selectTab(tab, focus = false) {
    state.tab = tab;
    document.querySelectorAll('.bo-tabs [role="tab"]').forEach(button => {
        const selected = button.dataset.tab === tab;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
        if (selected && focus) button.focus();
    });
    history.replaceState(history.state, '', `${location.pathname}${location.search}#${tab}`);
    render();
}

function bindTabs() {
    const tabs = [...document.querySelectorAll('.bo-tabs [role="tab"]')];
    tabs.forEach((button, index) => {
        button.addEventListener('click', () => selectTab(button.dataset.tab));
        button.addEventListener('keydown', event => {
            const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            selectTab(tabs[(next + tabs.length) % tabs.length].dataset.tab, true);
        });
    });
}

const actions = {
    weekend: ({ value }) => { state.date = value; state.isFilmOpen = false; state.film = null; },
    film: ({ film }) => {
        state.isFilmOpen = !(state.isFilmOpen && state.film === film);
        state.film = film;
        state.race = null;
    },
    race: ({ film }) => { state.race = film; },
    'toggle-all': () => { state.showAll = !state.showAll; },
    'retry-film': () => {
        const film = weekendCharts().flatMap(chart => chart.films).find(item => item.slug === state.film);
        if (film) askFilm(film, true);
    },
    year: ({ value }) => { Object.assign(state, { year: Number(value), yearChosen: true, genre: null, showYearList: false }); },
    genre: ({ genre }) => { state.genre = genre && genre !== state.genre ? genre : null; },
    'toggle-year-list': () => { state.showYearList = !state.showYearList; },
    scope: ({ value }) => { state.scope = value; state.recordsShown = RECORDS_STEP; },
    seen: ({ value }) => { state.seen = value; state.recordsShown = RECORDS_STEP; },
    'more-records': () => { state.recordsShown += RECORDS_STEP; },
    retry: () => {
        if (state.tab === 'now') askWeekend(true);
        else if (state.tab === 'years') askYear(state.year, true);
        else askRecords(state.scope, true);
    }
};

async function start() {
    const left = Utils.keepPlace(() => ({ view: Object.fromEntries(KEPT_CHOICES.map(name => [name, state[name]])) }));
    // The marked film was chosen and scrolled to when the page was opened by its link.
    if ('y' in left) Object.assign(state, left.view, { markScrolled: true, markShown: { now: true, records: true } });
    await i18n.init();
    i18n.translatePage();
    document.title = t('page_title');
    if (window.navigation?.setActivePage) window.navigation.setActivePage('box-office');
    else if (typeof Navigation !== 'undefined') window.navigation = new Navigation('box-office');
    bindTabs();
    document.querySelector('.bo').addEventListener('click', event => {
        const target = event.target.closest('[data-action]');
        if (!target) return;
        actions[target.dataset.action]?.(target.dataset);
        render();
    });
    holdRepaintsWhilePressed();
    narrow.addEventListener('change', () => render());
    i18n.onLocaleChange(() => {
        document.title = t('page_title');
        render();
    });
    // «По жанрам» was a tab of its own; the genres are in «Год» now.
    const hash = location.hash.replace('#', '').replace(/^genres$/, 'years');
    selectTab(TABS.includes(hash) ? hash : 'now');
    loadMarks().catch(error => console.warn('[box-office] The marks of films were not read:', error));
}

start();
