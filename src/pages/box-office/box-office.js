import { i18n } from '../../shared/i18n/I18n.js';
import { intl } from '../../shared/utils/intl.js';
import { repaint } from '../../shared/utils/repaint.js';

/**
 * «Прокат»: what is in cinemas now, a year and the all-time records, all by worldwide gross.
 * BoxOfficeService reads and keeps the charts from TMDB; this file only draws. Every sum on
 * screen is TMDB's own, a sum of its films or, marked «≈», a day between two sums of its log.
 */

const service = new BoxOfficeService({ tmdbService: typeof TMDBService === 'function' ? new TMDBService() : null });

const CURRENT_YEAR = new Date().getFullYear();
const TABS = ['now', 'years', 'records'];
const TOP = 10;
const YEARS = 12;
const MAP_FILMS = 20;
const RACE_FILMS = 5;
const RECORDS_STEP = 25;
/** The map is laid out for this box; its tiles are placed in per cent, so any width will do. */
const MAP = { width: 1248, height: 640 };

const state = {
    tab: 'now',
    /** Charts by key ('now', 'records', a year): { data, fetchedAt, stale }. */
    charts: new Map(),
    errors: new Map(),
    stale: new Set(),
    film: null,
    /** On a narrow window the film's card opens under its row, and only when asked. */
    isFilmOpen: false,
    showAll: false,
    /** «Кто идёт быстрее»: TMDB's log of the sums, the line chosen by hand, the day pointed at and the measured width. */
    edits: {},
    race: null,
    raceDay: null,
    raceWidth: 1200,
    year: CURRENT_YEAR,
    // Chosen by hand; until then a year without films yet gives way to the last whole one.
    yearChosen: false,
    genre: null,
    showYearList: false,
    recordsShown: RECORDS_STEP,
    seen: 'all',
    /** Normalized title → the user's marks of films with it; null for a guest. */
    marks: null,
    // ?film=<TMDB id>: the film a link opened this page for (Home, the film page).
    marked: Number(new URLSearchParams(location.search).get('film')) || null,
    markShown: { now: false, records: false },
    markScrolled: false
};

/** The choices «Back» from a film returns to; the tab is in the address. */
const KEPT_CHOICES = ['film', 'isFilmOpen', 'showAll', 'race', 'year', 'yearChosen', 'genre', 'showYearList', 'recordsShown', 'seen'];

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

const daysSince = film => Math.floor((Date.now() - Date.parse(`${film.releaseDate}T00:00:00Z`)) / (24 * 60 * 60 * 1000));
const dayName = date => i18n.formatDate(date, { year: 'never', month: 'long' });

const genreName = genre => t(`genres.${genre}`);

const icon = name => (typeof Icons !== 'undefined' && Icons[name]) || '';

// ----- films -----

const titleOf = film => (i18n.currentLocale === 'ru' ? film.titleRu : film.title);

const poster = (film, width, className = 'bo-poster') => Utils.posterHtml(film.posterPath && `https://image.tmdb.org/t/p/original${film.posterPath}`, width, className);

/** A film's name, a link to its page over the whole row. */
function filmLink(film) {
    const title = escapeHtml(titleOf(film));
    return `<a class="bo-name bo-name--link" href="${escapeHtml(BoxOfficeService.filmPageUrl(film))}" title="${title}">${title}</a>`;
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
    const titles = [film.title, film.titleRu, film.originalTitle].map(title => BoxOfficeService.normalizeTitle(title));
    for (const title of titles) {
        const mark = title && state.marks.get(title)?.find(item => item.year && film.year && Math.abs(item.year - film.year) <= 1);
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
 * Background answers repaint the open tab once per frame. A button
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

// ----- loading -----

function showUpdated(timestamp) {
    document.getElementById('boUpdated').textContent = timestamp ? `${t('updated')} ${intl('DateTimeFormat', localeTag(), {
        day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
    }).format(new Date(timestamp))}` : '';
}

const asked = new Set();

/**
 * Asks for a chart once, and again only by «Повторить» (`force`). The copy from the last visit
 * shows at once, a fresher chart takes its place when it comes.
 */
async function askChart(key, force = false) {
    if (asked.has(key) && !force) return;
    asked.add(key);
    state.errors.delete(key);
    await showKept(key);
    try {
        const chart = await service.getChart(key, { force });
        state.charts.set(key, chart);
        if (chart.stale) state.stale.add(key);
        else state.stale.delete(key);
        document.getElementById('boStale').hidden = state.stale.size === 0;
    } catch (error) {
        state.errors.set(key, error);
    }
    scheduleRepaint();
}

const keptAsked = new Set();
async function showKept(key) {
    if (keptAsked.has(key)) return;
    keptAsked.add(key);
    const copy = await service.kept(key).catch(() => null);
    if (!copy || state.charts.has(key)) return;
    state.charts.set(key, copy);
    scheduleRepaint();
}

let editsAsked = '';
async function askEdits(films) {
    const racers = films.slice(0, RACE_FILMS);
    const ids = String(racers.map(film => film.id));
    // The leaders can change when the kept chart gives way to a fresh one.
    if (editsAsked === ids) return;
    editsAsked = ids;
    Object.assign(state.edits, await service.getEdits(racers));
    scheduleRepaint();
}

const filmsOf = key => state.charts.get(key)?.data;

/** The sum of a year's hundred films: from its chart when it is here, else the one known by heart. */
function yearTotal(year) {
    const films = filmsOf(year);
    return films ? sum(films, 'worldwide') : BoxOfficeService.YEAR_TOTALS[year] || null;
}

// ----- shared pieces -----

const skeleton = (rows = 6) => `<div class="bo-skeleton" role="status" aria-label="${escapeHtml(t('loading'))}">${'<i></i>'.repeat(rows)}</div>`;

/** The shared page states (components.css). */
function errorState() {
    return `<div class="panel"><div class="error-state" role="alert">
        <div class="error-state-icon" aria-hidden="true">${icon('WARNING')}</div>
        <h2 class="error-state-title">${escapeHtml(t('error_title'))}</h2>
        <p class="error-state-text">${escapeHtml(t('error_text'))}</p>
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

/** The head of a tab: what the numbers say, and `aside` beside it. */
function top({ title, text, note, aside = '' }) {
    return `<section class="panel bo-top${aside ? '' : ' bo-top--plain'}">
        <div class="bo-top__text"><h2>${escapeHtml(title)}</h2><p class="bo-say">${text}</p><p class="bo-note">${escapeHtml(note)}</p></div>
        ${aside}
    </section>`;
}

// ----- «Сейчас в кино» -----

/** A film's gross on the list's scale, and a line where its budget lies. */
function grossBar(film, most) {
    const place = value => `${Math.min(value / most * 100, 100).toFixed(2)}%`;
    return `<span class="bo-track"><i style="width:${place(Math.max(film.worldwide, most * 0.006))}"></i>${film.budget ? `<b style="left:${place(film.budget)}"></b>` : ''}</span>`;
}

/** How many times the gross is the budget: «×3,9». */
function payback(film) {
    if (!film.budget) return `<span class="bo-quiet" title="${escapeHtml(t('budget_unknown'))}">—</span>`;
    const ratio = film.worldwide / film.budget;
    return `<span class="${ratio < 1 ? 'bo-quiet' : ''}">×${number(ratio, ratio < 10 ? 1 : 0)}</span>`;
}

function nowTop(films) {
    const total = sum(films, 'worldwide');
    const paid = films.filter(film => film.budget && film.worldwide >= film.budget).length;
    return top({
        title: t('now_title'),
        text: [
            say('now_total', { total: money(total) }),
            say('now_leader', { film: titleOf(films[0]), gross: money(films[0].worldwide), percent: Math.round(films[0].worldwide / total * 100) }),
            paid ? escapeHtml(plural('now_paid', paid)) : ''
        ].filter(Boolean).join(' '),
        note: t('now_note', { days: BoxOfficeService.NOW_DAYS })
    });
}

function nowRow(film, most, card) {
    const isChosen = film.id === state.film && (!narrow.matches || state.isFilmOpen);
    return `<li data-key="${film.id}">
        <button type="button" class="bo-row bo-row--now" data-action="film" data-film="${film.id}" aria-pressed="${isChosen}">
            <span class="bo-rank">${film.rank}</span>
            ${poster(film, 40)}
            <span class="bo-body"><span class="bo-title"><span class="bo-name">${escapeHtml(titleOf(film))}</span>${markHtml(film)}</span>${grossBar(film, most)}</span>
            <span class="bo-date">${escapeHtml(dayName(film.releaseDate))}</span>
            <span class="bo-gross">${escapeHtml(money(film.worldwide))}</span>
            <span class="bo-payback">${payback(film)}</span>
        </button>${isChosen && narrow.matches ? `<div class="bo-film bo-film--inline">${card}</div>` : ''}
    </li>`;
}

/** What the film's gross means: against its budget, its year and all time. */
function verdict(film) {
    const says = [];
    const add = (key, values = {}) => says.push(escapeHtml(t(key, values)));
    if (film.budget) {
        const ratio = film.worldwide / film.budget;
        if (ratio < 0.95) add('film_budget_part', { percent: number(ratio * 100) });
        else if (ratio < 1.1) add('film_budget_same');
        else add('film_budget_times', { times: times(ratio) });
    }
    const rankIn = key => filmsOf(key)?.find(item => item.id === film.id)?.rank;
    const inYear = rankIn(film.year);
    const everywhere = rankIn('records');
    if (inYear) add('film_year_rank', { rank: inYear, year: film.year });
    if (everywhere) add('film_record_rank', { rank: everywhere });
    return says.join(' ');
}

function filmCard(film) {
    // The places come from the other tabs' charts when this browser has them; nothing is asked for.
    void showKept(film.year);
    void showKept('records');
    const facts = [
        titleOf(film) === film.title ? '' : film.title,
        genreName(film.genre),
        film.minutes ? t('film_duration', { hours: Math.floor(film.minutes / 60), minutes: film.minutes % 60 }) : ''
    ].filter(Boolean).join(' · ');
    const says = verdict(film);
    const figure = (key, value) => `<div><dt>${escapeHtml(t(key))}</dt><dd>${escapeHtml(value)}</dd></div>`;
    return `<div class="bo-film__head" data-key="head-${film.id}">${poster(film, 116, 'bo-film__poster')}
            <div><h3>${escapeHtml(titleOf(film))}</h3><p class="bo-note">${escapeHtml(facts)}</p>${says ? `<p class="bo-film__say">${says}</p>` : ''}</div></div>
        <dl class="bo-figures">${figure('film_world', money(film.worldwide))}${figure('film_budget', money(film.budget ?? NaN))}${figure('film_since', plural('days', daysSince(film)))}</dl>
        <div class="bo-film__actions"><a class="btn btn-primary" href="${escapeHtml(BoxOfficeService.filmPageUrl(film))}">${escapeHtml(t('film_open'))}</a>
            <a class="btn" href="https://www.themoviedb.org/movie/${film.id}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('film_source'))}</a></div>`;
}

/** What the pointer needs of the drawn race: showRaceDay() reads it. */
let race = null;

/**
 * «Кто идёт быстрее»: the leaders' grosses by day in release. The chosen line has a dot for every
 * day, a small one where the sum lies between two known ones.
 */
function raceSection(films) {
    const { fetchedAt } = state.charts.get('now');
    const lines = films.slice(0, RACE_FILMS).map(film => ({ film, points: BoxOfficeService.growth(film, state.edits[film.id], fetchedAt) }));
    if (lines.length < 2) return '';
    const chosen = lines.find(({ film }) => film.id === state.race) || lines.find(({ film }) => film.id === state.film) || lines[0];
    const width = state.raceWidth;
    const isSmall = width < 640;
    const box = { left: 4, right: isSmall ? 72 : 230, top: 12, bottom: 28, height: 320 };
    const floor = box.height - box.bottom;
    const lastDay = Math.max(...lines.map(({ points }) => points.at(-1).day));
    const most = films[0].worldwide;
    const x = day => box.left + day / lastDay * (width - box.left - box.right);
    const y = gross => floor - gross / most * (floor - box.top);
    // Two or more lines of the grid on round sums; on a narrow drawing the leader climbs over their left ends.
    const step = [1e6, 2e6, 5e6, 1e7, 2e7, 5e7, 1e8, 2e8, 5e8, 1e9].find(size => most / size <= 5) || 1e9;
    const grid = Array.from({ length: Math.floor(most / step) + 1 }, (_, index) => index * step)
        .map(value => `<line x1="${box.left}" x2="${width - box.right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"/>${value ? `<text x="${isSmall ? width - box.right : box.left}" y="${(y(value) - 6).toFixed(1)}"${isSmall ? ' text-anchor="end"' : ''}>${escapeHtml(money(value))}</text>` : ''}`).join('');
    const ticks = [1, 10, 20, 30, 40, 50, 60].filter(day => day <= lastDay)
        .map(day => `<text x="${x(day).toFixed(1)}" y="${box.height - 8}"${day === 1 ? '' : ' text-anchor="middle"'}>${day === 1 && !isSmall ? escapeHtml(t('race_first_day')) : day}</text>`).join('');
    const dot = ({ day, gross }, size) => `<rect x="${(x(day) - size / 2).toFixed(1)}" y="${(y(gross) - size / 2).toFixed(1)}" width="${size}" height="${size}" rx="2"/>`;
    const drawn = [...lines.filter(line => line !== chosen), chosen].map(line => {
        const { film, points } = line;
        const path = [{ day: 0, gross: 0 }, ...points].map(point => `${x(point.day).toFixed(1)} ${y(point.gross).toFixed(1)}`).join('L');
        const days = line === chosen ? points.slice(0, -1).map(point => dot(point, point.isKnown ? 8 : 5)).join('') : '';
        return `<g class="bo-line${line === chosen ? ' is-chosen' : ''}" data-key="${film.id}"><path d="M${path}"/>${days}${dot(points.at(-1), 8)}</g>`;
    }).join('');
    // The names at the ends of the lines: moved apart when they would lie over each other.
    const ends = lines.map(line => ({ line, x: x(line.points.at(-1).day) + 12, y: y(line.film.worldwide) - 4 }))
        .filter(end => !isSmall || end.line === chosen).sort((left, right) => left.y - right.y);
    ends.forEach((end, index) => {
        const above = ends.slice(0, index).filter(other => Math.abs(other.x - end.x) < 220).at(-1);
        if (above && end.y - above.y < 17) end.y = above.y + 17;
    });
    const names = ends.map(({ line, ...end }) => {
        const title = titleOf(line.film);
        const short = title.length > 24 ? `${title.slice(0, 23).trimEnd()}…` : title;
        const gross = money(line.film.worldwide);
        return `<text class="bo-line__name${line === chosen ? ' is-chosen' : ''}" x="${end.x.toFixed(1)}" y="${end.y.toFixed(1)}">${escapeHtml(isSmall ? gross : `${short} · ${gross}`)}</text>`;
    }).join('');
    const label = lines.map(({ film, points }) => `${titleOf(film)}: ${t('race_day', { day: points.at(-1).day, gross: money(film.worldwide) })}`).join('. ');
    const { day } = chosen.points.at(-1);
    race = { chosen, others: lines.filter(line => line !== chosen), x, y, width, step: x(1) - x(0) };
    return `<section class="bo-section" data-key="race"><div class="section-header"><h2>${escapeHtml(t('race_title'))}</h2><span class="bo-note">${escapeHtml(t('race_note'))}</span></div>
        <div class="panel"><div class="chips chips--scroll" role="group" aria-label="${escapeHtml(t('race_films'))}">${lines.map(line => `<button type="button" class="chip" data-key="${line.film.id}" data-action="race" data-film="${line.film.id}" aria-pressed="${line === chosen}">${escapeHtml(titleOf(line.film))}</button>`).join('')}</div>
            <p class="bo-race__pace">${say('race_pace', { gross: money(chosen.film.worldwide / day), days: plural('days', day) })}</p>
            <div class="bo-race" data-race tabindex="0" role="slider" aria-label="${escapeHtml(t('race_slider', { film: titleOf(chosen.film) }))}" aria-valuemin="1" aria-valuemax="${day}" aria-valuenow="${day}" aria-valuetext="${escapeHtml(t('race_day', { day, gross: money(chosen.film.worldwide) }))}"><svg viewBox="0 0 ${width} ${box.height}" role="img" aria-label="${escapeHtml(label)}"><g class="bo-grid">${grid}${ticks}</g>${drawn}${names}<g class="bo-race__mark" hidden><line y1="${box.top}" y2="${floor}"/><rect width="12" height="12" rx="3"/></g></svg><div class="bo-race__tip tooltip-surface" hidden></div></div>
            <p class="bo-note bo-race__note">${escapeHtml(t('race_source'))}</p></div></section>`;
}

/** The day pointed at: a line through the chart, its dot and what every film had by that day. */
function showRaceDay(day) {
    state.raceDay = day;
    const chart = panels.now.querySelector('[data-race]');
    if (!chart || !race) return;
    const [mark, tip] = [chart.querySelector('.bo-race__mark'), chart.querySelector('.bo-race__tip')];
    mark.toggleAttribute('hidden', !day);
    tip.hidden = !day;
    if (!day) return;
    const { chosen: { film, points }, others, x, y, width } = race;
    const point = points[Math.min(day, points.length) - 1];
    const about = item => `${item.isKnown ? '' : '≈\u00a0'}${money(item.gross)}`;
    const before = points[point.day - 2];
    const isExact = point.isKnown && before?.isKnown;
    const gain = before && money(before.gross) !== money(point.gross) ? t('race_gain', { gain: `${isExact ? '' : '≈\u00a0'}+${money(point.gross - before.gross)}` }) : '';
    const date = dayName(new Date(Date.parse(film.releaseDate) + (point.day - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
    const rows = others.filter(line => line.points.length >= point.day)
        .map(line => `<li><span>${escapeHtml(titleOf(line.film))}</span><b>${escapeHtml(about(line.points[point.day - 1]))}</b></li>`).join('');
    tip.innerHTML = `<p>${escapeHtml(t('race_tip', { day: point.day, date }))}</p><p class="bo-race__sum"><b>${escapeHtml(about(point))}</b>${gain ? ` <span>${escapeHtml(gain)}</span>` : ''}</p>${rows ? `<ul>${rows}</ul>` : ''}`;
    const [left, top] = [x(point.day), y(point.gross)];
    mark.querySelector('line').setAttribute('x1', left);
    mark.querySelector('line').setAttribute('x2', left);
    mark.querySelector('rect').setAttribute('x', left - 6);
    mark.querySelector('rect').setAttribute('y', top - 6);
    // A gross only grows, so the line leaves free what is below it on the right and above it on the left.
    const { offsetWidth: wide, offsetHeight: high } = tip;
    const isBelow = top + 14 + high <= chart.clientHeight && left + 14 + wide <= width;
    const isRight = isBelow || left - 14 - wide < 0;
    tip.style.left = `${isRight ? Math.min(left + 14, width - wide) : left - 14 - wide}px`;
    tip.style.top = `${isBelow ? top + 14 : Math.max(0, top - 14 - high)}px`;
    chart.setAttribute('aria-valuenow', point.day);
    chart.setAttribute('aria-valuetext', [t('race_day', { day: point.day, gross: about(point) }), gain].filter(Boolean).join(', '));
}

/** The race follows the pointer, a finger and the arrow keys. */
function bindRace() {
    const inChart = event => event.target.closest?.('[data-race]');
    const lastDay = () => race.chosen.points.length;
    const point = event => {
        const chart = inChart(event);
        if (!chart) return;
        const day = Math.round((event.clientX - chart.getBoundingClientRect().left - race.x(0)) / race.step);
        const next = Math.min(Math.max(day, 1), lastDay());
        if (next !== state.raceDay) showRaceDay(next);
    };
    panels.now.addEventListener('pointerdown', point);
    panels.now.addEventListener('pointermove', point);
    panels.now.addEventListener('pointerout', event => {
        // A finger's day stays on screen after it is lifted.
        if (event.pointerType !== 'touch' && inChart(event) && !event.relatedTarget?.closest?.('[data-race]')) showRaceDay(null);
    });
    panels.now.addEventListener('focusin', event => {
        if (inChart(event) && !state.raceDay && event.target.matches(':focus-visible')) showRaceDay(lastDay());
    });
    panels.now.addEventListener('focusout', event => { if (inChart(event)) showRaceDay(null); });
    panels.now.addEventListener('keydown', event => {
        if (!inChart(event)) return;
        const day = state.raceDay || lastDay();
        const next = { ArrowRight: day + 1, ArrowUp: day + 1, ArrowLeft: day - 1, ArrowDown: day - 1, Home: 1, End: lastDay() }[event.key];
        if (event.key === 'Escape') showRaceDay(null);
        if (next === undefined) return;
        event.preventDefault();
        showRaceDay(Math.min(Math.max(next, 1), lastDay()));
    });
}

function renderNow() {
    void askChart('now');
    const films = filmsOf('now');
    if (!films) return state.errors.has('now') ? errorState() : `<div class="panel">${skeleton()}</div>`;
    void askEdits(films);
    showUpdated(state.charts.get('now').fetchedAt);
    if (state.marked && !state.markShown.now) {
        state.markShown.now = true;
        const place = films.findIndex(film => film.id === state.marked);
        if (place >= 0) Object.assign(state, { film: state.marked, isFilmOpen: true, showAll: state.showAll || place >= TOP });
    }
    const film = films.find(item => item.id === state.film) || films[0];
    state.film = film.id;
    const shown = state.showAll ? films : films.slice(0, TOP);
    const hidden = films.length - TOP;
    const card = !narrow.matches || state.isFilmOpen ? filmCard(film) : '';
    const most = films[0].worldwide;
    return `${nowTop(films)}
        <div class="bo-columns">
            <section class="panel bo-list" aria-label="${escapeHtml(t('now_title'))}">
                <div class="bo-row bo-row--now bo-row--head"><span class="bo-body">${escapeHtml(t('column_film'))}</span><span class="bo-date">${escapeHtml(t('column_date'))}</span><span class="bo-gross">${escapeHtml(t('column_gross'))}</span><span class="bo-payback">${escapeHtml(t('column_payback'))}</span></div>
                <ol>${shown.map(item => nowRow(item, most, card)).join('')}</ol>
                ${hidden > 0 ? `<button type="button" class="bo-more" data-action="toggle-all" aria-expanded="${state.showAll}">${escapeHtml(state.showAll ? t('show_less') : plural('more_films', hidden))}</button>` : ''}
            </section>
            ${narrow.matches ? '' : `<aside class="panel bo-film" aria-label="${escapeHtml(t('film_pick'))}">${card}</aside>`}
        </div>
        ${raceSection(films)}`;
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
    const years = Array.from({ length: YEARS }, (_, index) => CURRENT_YEAR - YEARS + 1 + index);
    const most = Math.max(...years.map(yearTotal), 1);
    const bars = years.map(item => {
        const value = yearTotal(item);
        const label = `${item}: ${value === null ? t('year_missing') : money(value)}`;
        return `<button type="button" class="bo-bar" data-key="${item}" data-action="year" data-value="${item}" aria-pressed="${item === year}" aria-label="${escapeHtml(label)}">
        <span class="bo-bar__value">${value === null ? '' : number(value / 1e9, 1)}</span>
        <span class="bo-bar__track${value === null && !state.errors.has(item) ? ' is-waiting' : ''}"><i style="height:${value === null ? 0 : Math.max(value / most * 100, 2).toFixed(2)}%"></i></span>
        <span class="bo-bar__name"><span>${item}</span><span>’${String(item).slice(2)}</span></span>
    </button>`;
    }).join('');
    return top({
        title: t('year_name', { year }),
        text,
        note: t(isRunning ? 'year_note_running' : 'year_note'),
        aside: `<div class="bo-bars" role="group" aria-label="${escapeHtml(t('years_bars'))}" style="--bars:${YEARS}">${bars}</div>`
    });
}

function yearMap(films) {
    const shown = films.slice(0, MAP_FILMS);
    const rects = squarify(shown.map(film => film.worldwide), MAP);
    const share = (value, whole) => `${(value / whole * 100).toFixed(3)}%`;
    return `<ol class="bo-map">${shown.map((film, index) => {
        const rect = rects[index];
        const path = rect.width > rect.height * 1.1 && film.backdropPath ? film.backdropPath : film.posterPath;
        const title = titleOf(film);
        const body = `${path ? Utils.posterHtml(`https://image.tmdb.org/t/p/original${path}`, Math.round(rect.width), 'bo-tile__picture') : ''}
            <span class="bo-tile__text"><b>${escapeHtml(title)}</b><small>${escapeHtml(money(film.worldwide))}</small></span>`;
        const place = `--x:${share(rect.x, MAP.width)};--y:${share(rect.y, MAP.height)};--w:${share(rect.width, MAP.width)};--h:${share(rect.height, MAP.height)}`;
        const isOff = state.genre && film.genre !== state.genre;
        const label = `title="${escapeHtml(`${film.rank}. ${title}: ${money(film.worldwide)}`)}"`;
        return `<li class="bo-tile${path ? '' : ' is-plain'}${isOff ? ' is-off' : ''}" data-key="${film.id}" style="${place}"><a href="${escapeHtml(BoxOfficeService.filmPageUrl(film))}" ${label}>${body}</a></li>`;
    }).join('')}</ol>`;
}

function yearRow(film, most) {
    return `<li class="bo-row bo-row--record" data-key="${film.id}"><span class="bo-rank">${film.rank}</span>${poster(film, 40)}
        <span class="bo-body"><span class="bo-title">${filmLink(film)}${markHtml(film)}<span class="bo-quiet bo-title__note">${escapeHtml(genreName(film.genre))}</span></span>${grossBar(film, most)}</span>
        <span class="bo-gross">${escapeHtml(money(film.worldwide))}</span></li>`;
}

function renderYears() {
    // January: no film of the new year has a sum yet, so the last whole one opens.
    const isEmptyYet = state.errors.get(CURRENT_YEAR)?.message === 'BOX_OFFICE_EMPTY';
    if (!state.yearChosen && isEmptyYet && state.year === CURRENT_YEAR) state.year = CURRENT_YEAR - 1;
    const { year } = state;
    void askChart(year);
    // A year whose sum is not known by heart is read for its bar.
    for (let item = CURRENT_YEAR; item > CURRENT_YEAR - YEARS; item -= 1) {
        if (yearTotal(item) === null) void askChart(item);
    }
    const films = filmsOf(year);
    if (!films) {
        if (year === CURRENT_YEAR && isEmptyYet) return `${yearTop(year, [])}<div class="panel">${emptyState()}</div>`;
        return state.errors.has(year) ? errorState() : `<div class="panel">${skeleton()}</div>`;
    }
    showUpdated(state.charts.get(year).fetchedAt);
    const whole = sum(films, 'worldwide');
    const groups = [...Map.groupBy(films, film => film.genre)]
        .map(([genre, list]) => ({ genre, gross: sum(list, 'worldwide') })).sort((left, right) => right.gross - left.gross);
    if (!groups.some(group => group.genre === state.genre)) state.genre = null;
    const chip = (genre, body) => `<button type="button" class="chip" data-key="${genre || 'all'}" data-action="genre" data-genre="${genre || ''}" aria-pressed="${(state.genre || '') === (genre || '')}">${body}</button>`;
    const chips = `<div class="chips chips--scroll" role="group" aria-label="${escapeHtml(t('genres_label'))}">${chip(null, escapeHtml(t('genre_all')))}${groups.map(({ genre, gross }) => {
        const percent = gross / whole * 100;
        return chip(genre, `${escapeHtml(genreName(genre))}<span class="bo-chip__share">${percent < 1 ? '&lt;1' : number(percent)}%</span>`);
    }).join('')}</div>`;
    const list = state.genre ? films.filter(film => film.genre === state.genre) : films.slice(MAP_FILMS);
    const isOpen = Boolean(state.genre) || state.showYearList;
    const heading = state.genre ? t('year_genre_list', { genre: genreName(state.genre) }) : t('year_list');
    return `${yearTop(year, films)}
        <section class="bo-section bo-section--tight" data-key="map"><div class="section-header"><h2>${escapeHtml(t('year_map', { year }))}</h2><span class="bo-note">${escapeHtml(t('year_map_note'))}</span></div>
            ${chips}${yearMap(films)}</section>
        ${list.length ? `<section class="panel bo-list bo-section--tight" data-key="list">
            ${isOpen ? `<h2 class="bo-list__title">${escapeHtml(heading)}<span class="bo-note">${escapeHtml(t('budget_line'))}</span></h2><ol>${list.map(film => yearRow(film, films[0].worldwide)).join('')}</ol>` : ''}
            ${state.genre ? '' : `<button type="button" class="bo-more" data-action="toggle-year-list" aria-expanded="${isOpen}">${escapeHtml(isOpen ? t('show_less') : plural('more_films', list.length))}</button>`}
        </section>` : ''}`;
}

// ----- «Рекорды» -----

function nearCards(films) {
    const fresh = films.map((film, index) => ({ film, ahead: films[index - 1] })).filter(({ film, ahead }) => film.year === CURRENT_YEAR && ahead).slice(0, 3);
    if (!fresh.length) return '';
    return `<section aria-label="${escapeHtml(t('near_title'))}"><ul class="bo-near" data-count="${fresh.length}">${fresh.map(({ film, ahead }) => `<li class="panel" data-key="${film.id}">${poster(film, 64, 'bo-near__poster')}
        <div><h3>${filmLink(film)}</h3><p><b>${escapeHtml(t('near_place', { rank: film.rank }))}</b> ${escapeHtml(t('near_gap', { rank: ahead.rank, film: titleOf(ahead), gross: money(ahead.worldwide - film.worldwide) }))}</p></div></li>`).join('')}</ul></section>`;
}

function recordRow(film, most) {
    const note = film.year === CURRENT_YEAR ? `<span class="tag tag--outline">${escapeHtml(t('this_year'))}</span>` : `<span class="bo-quiet bo-title__note">${film.year || ''}</span>`;
    return `<li class="bo-row bo-row--record${film.id === state.marked ? ' is-marked' : ''}" data-key="${film.id}"><span class="bo-rank">${film.rank}</span>${poster(film, 40)}
        <span class="bo-body"><span class="bo-title">${filmLink(film)}${markHtml(film)}${note}</span>${grossBar(film, most)}</span>
        <span class="bo-gross">${escapeHtml(money(film.worldwide))}</span></li>`;
}

function renderRecords() {
    void askChart('records');
    const head = tools => `<div class="bo-tools"><div class="section-header"><h2>${escapeHtml(t('records_title'))}</h2><span class="bo-note">${escapeHtml(t('records_note'))}</span></div>${tools}</div>`;
    const films = filmsOf('records');
    if (!films) return head('') + (state.errors.has('records') ? errorState() : `<div class="panel">${skeleton()}</div>`);
    showUpdated(state.charts.get('records').fetchedAt);
    if (state.marked && !state.markShown.records) {
        state.markShown.records = true;
        const place = films.findIndex(film => film.id === state.marked);
        state.recordsShown = Math.max(state.recordsShown, Math.ceil((place + 1) / RECORDS_STEP) * RECORDS_STEP);
    }
    const seen = state.marks ? films.filter(isSeen) : [];
    const listed = !state.marks || state.seen === 'all' ? films : state.seen === 'yes' ? seen : films.filter(film => !seen.includes(film));
    const shown = listed.slice(0, state.recordsShown);
    const filter = state.marks ? `<div class="segmented" role="group" aria-label="${escapeHtml(t('seen_label'))}">${['all', 'yes', 'no'].map(value => `<button type="button" data-action="seen" data-value="${value}" aria-pressed="${value === state.seen}">${escapeHtml(t(`seen_${value}`))}</button>`).join('')}</div>` : '';
    return `${nearCards(films)}
        ${head(filter)}
        ${state.marks ? `<p class="bo-note bo-under">${escapeHtml(t('seen_count', { count: seen.length, total: films.length }))}</p>` : ''}
        <section class="panel bo-list" data-key="records">${shown.length ? `<ol>${shown.map(film => recordRow(film, films[0].worldwide)).join('')}</ol>` : emptyState(t('seen_none'), t(state.seen === 'yes' ? 'seen_none_yes' : 'seen_none_no'))}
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
    const chart = panel.querySelector('[data-race]');
    if (chart && chart !== watchedRace) {
        raceObserver?.disconnect();
        raceObserver?.observe(chart);
        watchedRace = chart;
    }
    if (chart && state.raceDay) showRaceDay(state.raceDay);
    // Bring the marked film into view once, when its row first appears.
    const marked = state.marked && !state.markScrolled && panel.querySelector(`li[data-key="${state.marked}"]:is(.is-marked, :has([data-action="film"]))`);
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
    film: ({ film }) => {
        const id = Number(film);
        state.isFilmOpen = !(state.isFilmOpen && state.film === id);
        state.film = id;
        state.race = null;
    },
    race: ({ film }) => { state.race = Number(film); },
    'toggle-all': () => { state.showAll = !state.showAll; },
    year: ({ value }) => { Object.assign(state, { year: Number(value), yearChosen: true, genre: null, showYearList: false }); },
    genre: ({ genre }) => { state.genre = genre && genre !== state.genre ? genre : null; },
    'toggle-year-list': () => { state.showYearList = !state.showYearList; },
    seen: ({ value }) => { state.seen = value; state.recordsShown = RECORDS_STEP; },
    'more-records': () => { state.recordsShown += RECORDS_STEP; },
    retry: () => void askChart(state.tab === 'years' ? state.year : state.tab, true)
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
    bindRace();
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
