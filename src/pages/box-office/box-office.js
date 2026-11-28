import { i18n } from '../../shared/i18n/I18n.js';

/**
 * «Прокат»: The Numbers charts in four tabs. BoxOfficeService reads and caches the pages
 * and matches films to TMDB; this file only draws. Every number on screen comes from
 * The Numbers; nothing is estimated here except the genre and year totals, which are sums
 * of the yearly top 100 and are labelled so.
 */

const service = new BoxOfficeService({
    tmdbService: typeof TMDBService === 'function' ? new TMDBService() : null
});

const CURRENT_YEAR = new Date().getFullYear();
const YEARS_SHOWN = 12;
const WEEKEND_ROWS = 20;
const RECORDS_STEP = 25;

const state = {
    tab: 'now',
    weekend: null,
    weekendError: null,
    previousWeekend: null,
    showAllWeekend: false,
    recordsScope: 'world',
    records: { world: null, domestic: null },
    recordsError: null,
    recordsShown: RECORDS_STEP,
    genreYear: CURRENT_YEAR,
    genre: null,
    // «Мир» or «США и Канада» on the genre and year tabs.
    market: 'world',
    years: new Map(),
    yearErrors: new Set(),
    worldYears: new Map(),
    worldYearErrors: new Set(),
    selectedYear: CURRENT_YEAR,
    genreShowAll: false,
    yearShowAll: false,
    yearDistributor: null,
    matches: {},
    // Films TMDB has answered for (a match or none); before that a world genre is unknown.
    matchAnswered: new Set(),
    stale: new Set(),
    // ?film=<The Numbers slug>: the film a link opened this page for (Home, the film page).
    marked: new URLSearchParams(location.search).get('film'),
    markShown: { now: false, records: false },
    markScrolled: false
};

const markClass = film => (state.marked && film.slug === state.marked ? ' class="bo-row--marked"' : '');

const panels = {
    now: document.getElementById('boPanelNow'),
    records: document.getElementById('boPanelRecords'),
    genres: document.getElementById('boPanelGenres'),
    years: document.getElementById('boPanelYears')
};

// ----- formatting -----

function t(key, vars = {}) {
    return Object.entries(vars).reduce(
        (text, [name, value]) => text.replaceAll(`{${name}}`, value),
        i18n.get(`box_office.${key}`)
    );
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

const localeTag = () => (i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US');

function number(value, digits = 0) {
    return new Intl.NumberFormat(localeTag(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/** $119,3 млн / $2,94 млрд / $29 696. */
function money(value) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    const abs = Math.abs(value);
    if (abs >= 1e9) return `$${number(value / 1e9, 2)} ${t('billion')}`;
    if (abs >= 1e6) return `$${number(value / 1e6, 1)} ${t('million')}`;
    return `$${number(value)}`;
}

function formatDate(iso, withYear = true) {
    if (!iso) return '';
    const [year, month, day] = iso.split('-').map(Number);
    return new Intl.DateTimeFormat(localeTag(), { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' })
        .format(new Date(Date.UTC(year, month - 1, day)));
}

function formatTime(timestamp) {
    return new Intl.DateTimeFormat(localeTag(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp));
}

function genreName(genre) {
    const key = String(genre || 'Other').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
    const name = i18n.get(`box_office.genres.${key}`);
    return name.startsWith('box_office.') ? genre : name;
}

function icon(name) {
    return (typeof Icons !== 'undefined' && Icons[name]) || '';
}

// ----- films -----

const filmUrl = (film, match) => BoxOfficeService.filmPageUrl(film, match);

/**
 * A film's poster and names. With a TMDB match it links to the film page and shows the
 * Russian title over The Numbers' English one; without, it shows the English title only.
 */
function filmCell(film, extra = '') {
    const match = state.matches[film.slug] || null;
    const localTitle = i18n.currentLocale === 'ru' && match?.title ? match.title : film.title;
    const subParts = [];
    if (localTitle !== film.title) subParts.push(film.title);
    if (extra) subParts.push(extra);
    const poster = match?.posterPath
        ? `<img class="bo-poster" src="https://image.tmdb.org/t/p/w92${escapeHtml(match.posterPath)}" alt="" loading="lazy" decoding="async">`
        : '<span class="bo-poster" aria-hidden="true"></span>';
    const body = `${poster}<span class="bo-film__names"><span class="bo-film__title" title="${escapeHtml(localTitle)}">${escapeHtml(localTitle)}</span>${subParts.length ? `<span class="bo-film__sub">${escapeHtml(subParts.join(' · '))}</span>` : ''}</span>`;
    return match
        ? `<a class="bo-film" href="${escapeHtml(filmUrl(film, match))}">${body}</a>`
        : `<div class="bo-film">${body}</div>`;
}

/*
 * Background answers (pages, TMDB matches) repaint the open tab once per frame. A repaint
 * replaces the panel's markup, and a button replaced between mousedown and mouseup loses
 * its click, so none happens while a pointer is down; it runs on release instead.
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

/** Matches the shown films; each answer repaints the open tab once per frame. */
function matchFilms(films) {
    const wanted = films.filter(film => film?.slug && !(film.slug in state.matches));
    if (!wanted.length) return;
    wanted.forEach(film => { state.matches[film.slug] = null; });
    service.matchFilms(wanted, {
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

// ----- shared pieces -----

function skeleton(rows = 6) {
    return `<div class="bo-skeleton" role="status" aria-label="${escapeHtml(t('loading'))}">${'<i></i>'.repeat(rows)}</div>`;
}

function errorState(retryAction) {
    return `<div class="bo-state" role="alert">
        <h2>${escapeHtml(t('error_title'))}</h2>
        <p>${escapeHtml(t('error_text'))}</p>
        <button type="button" class="bo-more" data-action="${retryAction}">${escapeHtml(t('retry'))}</button>
    </div>`;
}

function rank(value, top) {
    return `<span class="bo-rank${top ? ' bo-rank--top' : ''}">${value ?? '–'}</span>`;
}

function movement(film) {
    if (film.isNew) return `<span class="bo-new">${escapeHtml(t('new_badge'))}</span>`;
    if (!film.previousRank || !film.rank || film.previousRank === film.rank) return '';
    const up = film.previousRank > film.rank;
    const steps = Math.abs(film.previousRank - film.rank);
    const label = t(up ? 'moved_up' : 'moved_down', { n: steps });
    return `<span class="bo-move ${up ? 'bo-up' : 'bo-down'}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${up ? '▲' : '▼'} ${steps}</span>`;
}

function change(value, digits = 0) {
    if (value === null || value === undefined) return '<span class="bo-muted">—</span>';
    const shown = number(Math.abs(value), digits);
    if (Number(Math.abs(value).toFixed(digits)) === 0) return `<span class="bo-muted">${shown}%</span>`;
    const up = value > 0;
    return `<span class="${up ? 'bo-up' : 'bo-down'}">${up ? '▲' : '▼'} ${shown}%</span>`;
}

function markStale(key, result) {
    if (result?.stale) state.stale.add(key);
    else state.stale.delete(key);
    document.getElementById('boStale').hidden = state.stale.size === 0;
}

function showUpdated(timestamp) {
    const element = document.getElementById('boUpdated');
    element.textContent = timestamp ? ` · ${t('updated')} ${formatTime(timestamp)}` : '';
}

// ----- «Сейчас в прокате» -----

async function loadWeekend(force = false) {
    state.weekendError = null;
    try {
        const result = await service.getWeekend({ force });
        state.weekend = result;
        markStale('weekend', result);
        if (result.data.previousPath) {
            service.getWeekendAt(result.data.previousPath)
                .then(previous => { state.previousWeekend = previous; scheduleRepaint(); })
                .catch(() => {});
        }
    } catch (error) {
        state.weekendError = error;
    }
    render();
}

function renderNow() {
    if (state.weekendError) return errorState('retry-weekend');
    if (!state.weekend) return skeleton();
    const { data, fetchedAt } = state.weekend;
    showUpdated(fetchedAt);
    const films = data.films;
    const leader = films[0];
    const previousTotal = state.previousWeekend?.data?.total;
    const delta = previousTotal ? Math.round((data.total - previousTotal) / previousTotal * 100) : null;
    if (state.marked && !state.markShown.now) {
        state.markShown.now = true;
        if (films.findIndex(film => film.slug === state.marked) >= WEEKEND_ROWS) state.showAllWeekend = true;
    }
    const shown = state.showAllWeekend ? films : films.slice(0, WEEKEND_ROWS);
    matchFilms(shown);

    const kpis = `<div class="bo-kpis">
        <div class="bo-kpi"><div class="bo-kpi__label">${escapeHtml(t('kpi_total'))}</div>
            <div class="bo-kpi__value">${escapeHtml(money(data.total))}</div>
            <div class="bo-kpi__note">${delta === null ? escapeHtml(t('weekend_of', { date: formatDate(data.date) })) : `${change(delta)} ${escapeHtml(t('kpi_vs_prev'))}`}</div></div>
        <div class="bo-kpi"><div class="bo-kpi__label">${escapeHtml(t('kpi_leader'))}</div>
            <div class="bo-kpi__value" title="${escapeHtml(leaderTitle(leader))}">${escapeHtml(leaderTitle(leader))}</div>
            <div class="bo-kpi__note">${escapeHtml(t('kpi_leader_note', { gross: money(leader?.gross), theaters: number(leader?.theaters || 0) }))}</div></div>
        <div class="bo-kpi"><div class="bo-kpi__label">${escapeHtml(t('kpi_new'))}</div>
            <div class="bo-kpi__value">${number(films.filter(film => film.isNew).length)}</div>
            <div class="bo-kpi__note">${escapeHtml(t('kpi_new_note'))}</div></div>
        <div class="bo-kpi"><div class="bo-kpi__label">${escapeHtml(t('kpi_films'))}</div>
            <div class="bo-kpi__value">${number(data.reporting)}</div>
            <div class="bo-kpi__note">${escapeHtml(t('kpi_films_note'))}</div></div>
    </div>`;

    const rows = shown.map((film, index) => `<tr${markClass(film)}>
        <td class="bo-l"><span class="bo-rankcell">${rank(film.rank, index < 3)}${movement(film)}</span></td>
        <td class="bo-l">${filmCell(film)}</td>
        <td class="bo-strong">${escapeHtml(money(film.gross))}${film.estimate ? `<span class="bo-estimate">${escapeHtml(t('estimate'))}</span>` : ''}</td>
        <td>${change(film.change)}</td>
        <td>${film.theaters === null ? '—' : number(film.theaters)}</td>
        <td>${escapeHtml(money(film.average))}</td>
        <td>${escapeHtml(money(film.total))}</td>
        <td>${film.days ?? '—'}</td>
    </tr>`).join('');

    return `${kpis}
    <div class="bo-card">
        <div class="bo-card__head"><h2>${escapeHtml(t('chart_title'))}</h2>
            <span class="bo-card__note">${escapeHtml(t('weekend_of', { date: formatDate(data.date) }))} · ${escapeHtml(t('chart_note'))}</span></div>
        <div class="bo-table-wrap"><table class="bo-table">
            <thead><tr>
                <th class="bo-l" scope="col">${escapeHtml(t('col_rank'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_film'))}</th>
                <th scope="col">${escapeHtml(t('col_weekend'))}</th><th scope="col">${escapeHtml(t('col_change'))}</th>
                <th scope="col">${escapeHtml(t('col_theaters'))}</th><th scope="col">${escapeHtml(t('col_average'))}</th>
                <th scope="col">${escapeHtml(t('col_total'))}</th><th scope="col">${escapeHtml(t('col_days'))}</th>
            </tr></thead>
            <tbody>${rows}</tbody>
        </table></div>
        ${films.length > WEEKEND_ROWS ? `<div class="bo-card__foot"><button type="button" class="bo-more" data-action="toggle-weekend" aria-expanded="${state.showAllWeekend}">${escapeHtml(state.showAllWeekend ? t('show_less') : t('show_all_films', { count: films.length }))}</button></div>` : ''}
    </div>`;
}

function leaderTitle(film) {
    if (!film) return '—';
    const match = state.matches[film.slug];
    return i18n.currentLocale === 'ru' && match?.title ? match.title : film.title;
}

// ----- «Рекорды» -----

async function loadRecords(scope, force = false) {
    state.recordsError = null;
    try {
        const result = await service.getRecords(scope, { force });
        state.records[scope] = result;
        markStale(`records_${scope}`, result);
    } catch (error) {
        state.recordsError = error;
    }
    render();
}

function renderRecords() {
    const scope = state.recordsScope;
    const result = state.records[scope];
    if (!result && !state.recordsError) loadRecords(scope);
    const tools = `<div class="bo-card__tools"><div class="bo-seg" role="group" aria-label="${escapeHtml(t('records_title'))}">
        <button type="button" data-action="records-scope" data-scope="world" aria-pressed="${scope === 'world'}">${escapeHtml(t('market_world'))}</button>
        <button type="button" data-action="records-scope" data-scope="domestic" aria-pressed="${scope === 'domestic'}">${escapeHtml(t('market_us'))}</button>
    </div></div>`;
    const head = `<div class="bo-card__head"><h2>${escapeHtml(t('records_title'))}</h2><span class="bo-card__note">${escapeHtml(t('records_note'))}</span>${tools}</div>`;
    if (state.recordsError) return `<div class="bo-card">${head}${errorState('retry-records')}</div>`;
    if (!result) return `<div class="bo-card">${head}<div class="bo-card__body">${skeleton()}</div></div>`;
    showUpdated(result.fetchedAt);

    if (state.marked && !state.markShown.records) {
        state.markShown.records = true;
        const index = result.data.findIndex(film => film.slug === state.marked);
        if (index >= state.recordsShown) state.recordsShown = Math.ceil((index + 1) / RECORDS_STEP) * RECORDS_STEP;
    }
    const rows = result.data.slice(0, state.recordsShown);
    matchFilms(rows);
    const header = scope === 'world'
        ? `<th class="bo-l" scope="col">${escapeHtml(t('col_rank'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_film'))}</th><th scope="col">${escapeHtml(t('col_world'))}</th><th scope="col">${escapeHtml(t('col_domestic'))}</th><th scope="col">${escapeHtml(t('col_international'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_share'))}</th>`
        : `<th class="bo-l" scope="col">${escapeHtml(t('col_rank'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_film'))}</th><th scope="col">${escapeHtml(t('col_gross'))}</th><th scope="col">${escapeHtml(t('col_tickets'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_genre'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_release'))}</th>`;
    const body = rows.map((film, index) => scope === 'world'
        ? `<tr${markClass(film)}><td class="bo-l">${rank(film.rank, index < 3)}</td><td class="bo-l">${filmCell(film, film.year ? String(film.year) : '')}</td>
            <td class="bo-strong">${escapeHtml(money(film.worldwide))}</td><td>${escapeHtml(money(film.domestic))}</td><td>${escapeHtml(money(film.international))}</td>
            <td class="bo-l"><span class="bo-split"><span class="bo-split__track" aria-hidden="true"><span class="bo-split__fill" style="width:${Math.max(0, Math.min(100, film.domesticShare || 0))}%"></span></span><span class="bo-muted">${film.domesticShare === null ? '—' : `${number(film.domesticShare, 1)}%`}</span></span></td></tr>`
        : `<tr${markClass(film)}><td class="bo-l">${rank(film.rank, index < 3)}</td><td class="bo-l">${filmCell(film, film.year ? String(film.year) : '')}</td>
            <td class="bo-strong">${escapeHtml(money(film.domestic))}</td><td>${film.tickets === null ? '—' : number(film.tickets)}</td>
            <td class="bo-l">${escapeHtml(genreName(film.genre))}</td><td class="bo-l">${escapeHtml(formatDate(film.releaseDate))}</td></tr>`).join('');
    return `<div class="bo-card">${head}
        <div class="bo-table-wrap"><table class="bo-table"><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>
        ${result.data.length > state.recordsShown ? `<div class="bo-card__foot"><button type="button" class="bo-more" data-action="more-records">${escapeHtml(t('show_more'))}</button></div>` : ''}
    </div>`;
}

// ----- years: shared by «По жанрам» и «По годам» -----

/*
 * Two markets. «Мир»: the 100 films released in a year that took the most worldwide, over
 * their whole run (The Numbers' "released in" records). «США и Канада»: the 100 films that
 * took the most there within the calendar year. The world table has no genres: a film gets
 * The Numbers' US genre by slug (from the US tables of its year and the next), else TMDB's.
 */

const yearsShown = () => Array.from({ length: YEARS_SHOWN }, (_, i) => CURRENT_YEAR - YEARS_SHOWN + 1 + i);
const firstYear = () => Math.max(BoxOfficeService.FIRST_YEAR, CURRENT_YEAR - 30);
const isWorld = () => state.market === 'world';

const sources = {
    us: { data: () => state.years, errors: () => state.yearErrors, get: (year, options) => service.getYear(year, options), stale: year => `year_${year}` },
    world: { data: () => state.worldYears, errors: () => state.worldYearErrors, get: (year, options) => service.getWorldYear(year, options), stale: year => `world_year_${year}` }
};
const known = (kind, year) => sources[kind].data().has(year) || sources[kind].errors().has(year);

// One page at a time, so The Numbers gets one request at a time.
const loadQueue = [];
const queued = new Set();
let queueRunning = false;

function queueLoad(kind, year) {
    const key = `${kind}:${year}`;
    if (known(kind, year) || queued.has(key) || year > CURRENT_YEAR || year < BoxOfficeService.FIRST_YEAR) return;
    queued.add(key);
    loadQueue.push({ kind, year, key });
    runQueue();
}

async function runQueue() {
    if (queueRunning) return;
    queueRunning = true;
    while (loadQueue.length) {
        const { kind, year, key } = loadQueue.shift();
        const source = sources[kind];
        try {
            const result = await source.get(year);
            source.data().set(year, result);
            markStale(source.stale(year), result);
        } catch {
            source.errors().add(year);
        }
        queued.delete(key);
        scheduleRepaint();
    }
    queueRunning = false;
}

/** Everything a year needs in the open market; the world also needs the US tables for genres. */
function ensureYear(year) {
    if (isWorld()) {
        queueLoad('world', year);
        queueLoad('us', year);
        if (year < CURRENT_YEAR) queueLoad('us', year + 1);
    } else {
        queueLoad('us', year);
    }
}

function retryYear(year) {
    [year, year + 1].forEach(each => { state.yearErrors.delete(each); state.worldYearErrors.delete(each); });
    ensureYear(year);
}

const sum = (films, key) => films.reduce((total, film) => total + (film[key] || 0), 0);

function yearError(year) {
    return isWorld() ? state.worldYearErrors.has(year) : state.yearErrors.has(year);
}

/**
 * A year's films in the open market, each with gross (worldwide in «Мир») and genre, or null
 * while loading. In «Мир» a film's genre is undefined until TMDB has answered for it.
 */
function marketFilms(year) {
    if (!isWorld()) return state.years.get(year)?.data || null;
    const world = state.worldYears.get(year)?.data;
    if (!world || !known('us', year) || (year < CURRENT_YEAR && !known('us', year + 1))) return null;
    const usGenres = new Map();
    [year, year + 1].forEach(each => (state.years.get(each)?.data || []).forEach(film => {
        if (!usGenres.has(film.slug)) usGenres.set(film.slug, film.genre);
    }));
    const films = world.map(film => ({
        ...film,
        gross: film.worldwide,
        genre: BoxOfficeService.worldGenre(film, usGenres, state.matchAnswered.has(film.slug) ? state.matches[film.slug] : undefined)
    }));
    matchFilms(films.filter(film => film.genre === undefined));
    return films;
}

const genresPending = films => films.filter(film => film.genre === undefined).length;
const withGenres = films => films.map(film => (film.genre === undefined ? { ...film, genre: 'Other' } : film));

function yearTotal(year) {
    const films = marketFilms(year);
    return films ? sum(films, 'gross') : null;
}

function marketSwitch() {
    return `<div class="bo-seg" role="group" aria-label="${escapeHtml(t('market_label'))}">
        <button type="button" data-action="market" data-market="world" aria-pressed="${isWorld()}">${escapeHtml(t('market_world'))}</button>
        <button type="button" data-action="market" data-market="us" aria-pressed="${!isWorld()}">${escapeHtml(t('market_us'))}</button>
    </div>`;
}

function yearNav(year, action) {
    return `<div class="bo-year-nav">
        <button type="button" data-action="${action}" data-step="-1" ${year <= firstYear() ? 'disabled' : ''} aria-label="${escapeHtml(t('prev_year'))}" title="${escapeHtml(t('prev_year'))}">${icon('CHEVRON_LEFT')}</button>
        <span class="bo-year-nav__value" aria-live="polite">${year}</span>
        <button type="button" data-action="${action}" data-step="1" ${year >= CURRENT_YEAR ? 'disabled' : ''} aria-label="${escapeHtml(t('next_year'))}" title="${escapeHtml(t('next_year'))}">${icon('CHEVRON_RIGHT')}</button>
    </div>`;
}

function kpi(label, value, note = '', title = '') {
    return `<div class="bo-kpi"><div class="bo-kpi__label">${escapeHtml(label)}</div>
        <div class="bo-kpi__value"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(value)}</div>
        ${note ? `<div class="bo-kpi__note">${note}</div>` : ''}</div>`;
}

/**
 * Horizontal bars: name, bar, share and the money behind it. With an action each row is a
 * button; without one, a plain row. entries: [{ key, name, value, share, note }]
 */
function barList(entries, { action = null, active = null, extra = '' } = {}) {
    const max = Math.max(...entries.map(entry => entry.value), 1);
    return `<div class="bo-hbars">${entries.map(entry => {
        const isActive = entry.key === active;
        const inner = `<span class="bo-hbar__name">${escapeHtml(entry.name)}</span>
            <span class="bo-hbar__track" aria-hidden="true"><span class="bo-hbar__fill" style="width:${(entry.value / max * 100).toFixed(1)}%"></span></span>
            <span class="bo-hbar__value"><span class="bo-hbar__share">${number(entry.share * 100, 1)}%</span><span class="bo-hbar__note">${escapeHtml(entry.note)}</span></span>`;
        return action
            ? `<button type="button" class="bo-hbar${isActive ? ' is-active' : ''}" data-action="${action}" data-key="${escapeHtml(entry.key)}" ${extra} aria-pressed="${isActive}">${inner}</button>`
            : `<div class="bo-hbar bo-hbar--static">${inner}</div>`;
    }).join('')}</div>`;
}

const genreEntries = films => BoxOfficeService.genreTotals(withGenres(films)).map(entry => ({
    key: entry.genre,
    name: genreName(entry.genre),
    value: entry.gross,
    share: entry.share,
    note: `${money(entry.gross)} · ${t('films_count', { count: entry.films.length })}`,
    films: entry.films
}));

/** A film's sub line in a US year: release date, and the year it opened in when earlier. */
function releaseNote(film, year) {
    if (isWorld() || !film.releaseDate) return '';
    const released = Number(film.releaseDate.slice(0, 4));
    return released && released < year ? t('released_in', { year: released }) : formatDate(film.releaseDate, false);
}

function genreButton(film, year) {
    if (film.genre === undefined) return '<span class="bo-muted">…</span>';
    return `<button type="button" class="bo-link" data-action="open-genre" data-genre="${escapeHtml(film.genre || 'Other')}" data-year="${year}" title="${escapeHtml(t('open_genre', { genre: genreName(film.genre) }))}">${escapeHtml(genreName(film.genre))}</button>`;
}

/**
 * A year's films as a table. «Мир»: worldwide, US and Canada, rest of the world.
 * «США и Канада»: distributor, gross that year, tickets.
 */
function yearTable(films, year, { showGenre = true } = {}) {
    matchFilms(films);
    const world = isWorld();
    const head = world
        ? `<th scope="col">${escapeHtml(t('col_world'))}</th><th scope="col">${escapeHtml(t('col_domestic'))}</th><th scope="col">${escapeHtml(t('col_international'))}</th>`
        : `<th class="bo-l" scope="col">${escapeHtml(t('col_distributor'))}</th><th scope="col">${escapeHtml(t('col_year_gross'))}</th><th scope="col">${escapeHtml(t('col_tickets'))}</th>`;
    const rows = films.map(film => `<tr${markClass(film)}>
        <td class="bo-l">${rank(film.rank, film.rank <= 3)}</td>
        <td class="bo-l">${filmCell(film, releaseNote(film, year))}</td>
        ${showGenre ? `<td class="bo-l">${genreButton(film, year)}</td>` : ''}
        ${world
        ? `<td class="bo-strong">${escapeHtml(money(film.worldwide))}</td><td>${escapeHtml(money(film.domestic))}</td><td>${escapeHtml(money(film.international))}</td>`
        : `<td class="bo-l bo-muted">${escapeHtml(film.distributor || '—')}</td><td class="bo-strong">${escapeHtml(money(film.gross))}</td><td>${film.tickets === null || film.tickets === undefined ? '—' : number(film.tickets)}</td>`}
    </tr>`).join('');
    return `<div class="bo-table-wrap"><table class="bo-table"><thead><tr>
        <th class="bo-l" scope="col">${escapeHtml(t('col_rank'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_film'))}</th>
        ${showGenre ? `<th class="bo-l" scope="col">${escapeHtml(t('col_genre'))}</th>` : ''}${head}
    </tr></thead><tbody>${rows}</tbody></table></div>`;
}

function showMore(total, shown, action) {
    if (total <= shown.limit) return '';
    return `<div class="bo-card__foot"><button type="button" class="bo-more" data-action="${action}" aria-expanded="${shown.all}">${escapeHtml(shown.all ? t('show_less') : t('show_all_films', { count: total }))}</button></div>`;
}

/**
 * Small bars, one per year: values[] in the order of yearsShown(), null while loading.
 * Each loaded bar is a button that opens its year.
 */
function yearBars(values, { selected, action, format, label, height = 200, width = 720 }) {
    const years = yearsShown();
    const max = Math.max(...values.filter(Number.isFinite), 0) * 1.18 || 1;
    const bottom = 24, top = 18;
    const slot = width / years.length;
    const plot = height - top - bottom;
    let svg = `<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${escapeHtml(label)}">
        <line class="bo-gridline" x1="0" x2="${width}" y1="${top + plot}" y2="${top + plot}"></line>`;
    years.forEach((year, i) => {
        const value = values[i];
        const x = i * slot + slot * 0.16;
        const barWidth = slot * 0.68;
        const centre = x + barWidth / 2;
        const active = year === selected;
        if (Number.isFinite(value)) {
            const barHeight = Math.max(2, plot * value / max);
            const y = top + plot - barHeight;
            const text = `${year === CURRENT_YEAR ? `${year}, ${t('year_to_date')}` : year}: ${format(value)}`;
            svg += `<g class="bo-bar-group${active ? ' is-active' : ''}" data-action="${action}" data-year="${year}" tabindex="0" role="button" aria-pressed="${active}" aria-label="${escapeHtml(text)}">
                <title>${escapeHtml(text)}</title>
                <rect class="bo-bar-hit" x="${(i * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${height}"></rect>
                <rect class="bo-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="3"></rect>
                <text class="bo-bar-value" x="${centre.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${escapeHtml(format(value, true))}</text>
                <text class="bo-axis" x="${centre.toFixed(1)}" y="${height - 6}" text-anchor="middle">${year}</text>
            </g>`;
        } else {
            svg += `<rect class="bo-bar bo-bar--pending" aria-hidden="true" x="${x.toFixed(1)}" y="${(top + plot - 6).toFixed(1)}" width="${barWidth.toFixed(1)}" height="6" rx="2"></rect>
                <text class="bo-axis" x="${centre.toFixed(1)}" y="${height - 6}" text-anchor="middle">${year}</text>`;
        }
    });
    return `${svg}</svg>`;
}

const pendingYears = () => yearsShown().some(year => !marketFilms(year) && !yearError(year));

function pendingGenresNote(films) {
    const pending = isWorld() ? genresPending(films) : 0;
    return pending ? ` · ${escapeHtml(t('genres_pending', { count: pending }))}` : '';
}

// ----- «По жанрам» -----

function renderGenres() {
    const year = state.genreYear;
    ensureYear(year);
    yearsShown().forEach(ensureYear);
    const films = marketFilms(year);
    const head = `<div class="bo-card__head"><h2>${escapeHtml(t('genres_title', { year }))}</h2>
        <span class="bo-card__note">${escapeHtml(t(isWorld() ? 'genres_note_world' : 'genres_note'))}${films ? pendingGenresNote(films) : ''}</span>
        <div class="bo-card__tools">${marketSwitch()}${yearNav(year, 'genre-year')}</div></div>`;
    if (yearError(year)) return `<div class="bo-card">${head}${errorState('retry-genre-year')}</div>`;
    if (!films) return `<div class="bo-card">${head}<div class="bo-card__body">${skeleton(5)}</div></div>`;
    const updated = (isWorld() ? state.worldYears : state.years).get(year);
    if (updated) showUpdated(updated.fetchedAt);

    const genres = genreEntries(films);
    if (!genres.some(entry => entry.key === state.genre)) state.genre = genres[0]?.key || null;
    const selected = genres.find(entry => entry.key === state.genre);
    const bars = barList(genres, { action: 'genre', active: state.genre });
    if (!selected) return `<div class="bo-card">${head}<div class="bo-card__body">${bars}</div></div>`;

    const name = selected.name;
    const genreFilms = selected.films;
    const count = genreFilms.length;
    const fourth = isWorld()
        ? kpi(t('genre_us_share'), `${number(sum(genreFilms, 'domestic') / (selected.value || 1) * 100, 1)}%`, escapeHtml(money(sum(genreFilms, 'domestic'))))
        : kpi(t('genre_tickets'), sum(genreFilms, 'tickets') ? number(sum(genreFilms, 'tickets')) : '—', escapeHtml(t('genre_tickets_note')));
    const kpis = `<div class="bo-kpis bo-kpis--compact">
        ${kpi(t('genre_gross'), money(selected.value), escapeHtml(t('genre_gross_note', { share: `${number(selected.share * 100, 1)}%` })))}
        ${kpi(t('genre_films'), number(count), escapeHtml(t('genre_films_note')))}
        ${kpi(t('genre_average'), money(selected.value / count), escapeHtml(t(isWorld() ? 'genre_average_note_world' : 'genre_average_note')))}
        ${fourth}
    </div>`;
    // A year's share shows once all its films have a genre, so no bar is a guess.
    const shares = yearsShown().map(each => {
        const list = marketFilms(each);
        if (!list || (isWorld() && genresPending(list))) return null;
        const yearSum = sum(list, 'gross');
        return yearSum ? sum(list.filter(film => (film.genre || 'Other') === selected.key), 'gross') / yearSum : 0;
    });
    const trend = `<div class="bo-card__sub"><h3>${escapeHtml(t('genre_trend', { genre: name }))}</h3>
        <span class="bo-card__note">${escapeHtml(t('genre_trend_note'))}${shares.some(value => value === null) ? ` · ${escapeHtml(t('years_loading'))}` : ''}</span></div>
        <div class="bo-chart bo-chart--small">${yearBars(shares, {
        selected: year,
        action: 'genre-year-set',
        label: t('genre_trend', { genre: name }),
        width: 440,
        height: 190,
        format: (value, short) => `${number(value * 100, short ? 0 : 1)}%`
    })}</div>`;
    const limit = 10;
    const shownFilms = state.genreShowAll ? genreFilms : genreFilms.slice(0, limit);
    return `<div class="bo-grid">
        <div class="bo-card">${head}<div class="bo-card__body">${bars}</div></div>
        <div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(name)} · ${year}</h2></div>
            <div class="bo-card__body">${kpis}${trend}</div></div>
    </div>
    <div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t('genre_films_title', { genre: name, year }))}</h2>
        <span class="bo-card__note">${escapeHtml(t(isWorld() ? 'year_films_note_world' : 'year_films_note'))}</span></div>
        ${yearTable(shownFilms, year, { showGenre: false })}
        ${showMore(count, { limit, all: state.genreShowAll }, 'toggle-genre-films')}
    </div>`;
}

// ----- «По годам» -----

function renderYears() {
    const year = state.selectedYear;
    ensureYear(year);
    yearsShown().forEach(ensureYear);
    const world = isWorld();
    const films = marketFilms(year);
    const chart = `<div class="bo-card">
        <div class="bo-card__head"><h2>${escapeHtml(t('years_title'))}</h2>
            <span class="bo-card__note">${escapeHtml(t(world ? 'years_note_world' : 'years_note'))}${pendingYears() ? ` · ${escapeHtml(t('years_loading'))}` : ''}</span>
            <div class="bo-card__tools">${marketSwitch()}</div></div>
        <div class="bo-card__body bo-chart">${yearBars(yearsShown().map(yearTotal), {
        selected: year,
        action: 'select-year',
        label: t('years_title'),
        height: 260,
        format: (value, short) => (short ? number(value / 1e9, 1) : money(value))
    })}</div>
        <p class="bo-data-note">${escapeHtml(t(world ? 'data_note_world' : 'data_note'))}</p>
    </div>`;
    if (!films) {
        return chart + (yearError(year)
            ? `<div class="bo-card">${errorState('retry-selected-year')}</div>`
            : `<div class="bo-card"><div class="bo-card__body">${skeleton(4)}</div></div>`);
    }
    const updated = (world ? state.worldYears : state.years).get(year);
    if (updated) showUpdated(updated.fetchedAt);

    const total = sum(films, 'gross');
    const previous = yearTotal(year - 1);
    const delta = previous ? (total - previous) / previous * 100 : null;
    const leader = films[0];
    matchFilms(leader ? [leader] : []);
    const deltaNote = delta === null
        ? (year === CURRENT_YEAR ? escapeHtml(t('year_to_date')) : '')
        : `${change(delta, 1)} ${escapeHtml(t('year_kpi_vs', { year: year - 1 }))}${year === CURRENT_YEAR ? ` · ${escapeHtml(t('year_to_date'))}` : ''}`;
    const domestic = sum(films, 'domestic');
    const second = world
        ? kpi(t('year_kpi_us_share'), `${number(domestic / (total || 1) * 100, 1)}%`, escapeHtml(money(domestic)))
        : kpi(t('year_kpi_tickets'), sum(films, 'tickets') ? number(sum(films, 'tickets')) : '—', escapeHtml(t('genre_tickets_note')));
    const threshold = world ? 1e9 : 1e8;
    const kpis = `<div class="bo-kpis">
        ${kpi(t(world ? 'year_kpi_total_world' : 'year_kpi_total'), money(total), deltaNote)}
        ${second}
        ${kpi(t('year_kpi_leader'), leaderTitle(leader), escapeHtml(money(leader?.gross)), leaderTitle(leader))}
        ${kpi(t(world ? 'year_kpi_billion' : 'year_kpi_big'), number(films.filter(film => film.gross >= threshold).length), escapeHtml(t(world ? 'year_kpi_billion_note' : 'year_kpi_big_note')))}
    </div>`;

    const genreBars = barList(genreEntries(films), { action: 'open-genre', extra: `data-year="${year}"` });
    let sideCard;
    if (world) {
        // Where the year's money came from: no distributors in the world table.
        const split = barList([
            { key: 'us', name: t('market_us'), value: domestic, share: total ? domestic / total : 0, note: money(domestic) },
            { key: 'rest', name: t('col_international'), value: total - domestic, share: total ? (total - domestic) / total : 0, note: money(total - domestic) }
        ]);
        const outside = films.filter(film => film.domestic !== null && film.domesticShare !== null && film.domesticShare < 10).length;
        sideCard = `<div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t('year_where', { year }))}</h2><span class="bo-card__note">${escapeHtml(t('year_where_note', { count: outside }))}</span></div>
            <div class="bo-card__body">${split}</div></div>`;
    } else {
        const byDistributor = new Map();
        films.forEach(film => {
            const key = film.distributor || '—';
            const entry = byDistributor.get(key) || { gross: 0, count: 0 };
            entry.gross += film.gross || 0;
            entry.count += 1;
            byDistributor.set(key, entry);
        });
        const distributors = [...byDistributor.entries()].sort((a, b) => b[1].gross - a[1].gross).slice(0, 8);
        const bars = barList(distributors.map(([key, entry]) => ({
            key,
            name: key,
            value: entry.gross,
            share: total ? entry.gross / total : 0,
            note: `${money(entry.gross)} · ${t('films_count', { count: entry.count })}`
        })), { action: 'year-distributor', active: state.yearDistributor });
        sideCard = `<div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t('year_distributors', { year }))}</h2><span class="bo-card__note">${escapeHtml(t('year_distributors_note'))}</span></div>
            <div class="bo-card__body">${bars}</div></div>`;
    }

    const filtered = !world && state.yearDistributor ? films.filter(film => (film.distributor || '—') === state.yearDistributor) : films;
    const limit = 20;
    const shownFilms = state.yearShowAll ? filtered : filtered.slice(0, limit);
    const filter = !world && state.yearDistributor
        ? `<button type="button" class="bo-chip" data-action="year-distributor" data-key="${escapeHtml(state.yearDistributor)}" title="${escapeHtml(t('filter_clear'))}">${escapeHtml(t('filter_only', { name: state.yearDistributor }))}${icon('CLOSE')}</button>`
        : '';
    return `${chart}
    ${kpis}
    <div class="bo-grid bo-grid--even">
        <div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t('year_genres', { year }))}</h2><span class="bo-card__note">${escapeHtml(t('year_genres_note'))}${pendingGenresNote(films)}</span></div>
            <div class="bo-card__body">${genreBars}</div></div>
        ${sideCard}
    </div>
    <div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t(world ? 'year_films_world' : 'year_films', { year }))}</h2>
        <span class="bo-card__note">${escapeHtml(t(world ? 'year_films_note_world' : 'year_films_note'))}</span>
        <div class="bo-card__tools">${filter}${yearNav(year, 'selected-year-step')}</div></div>
        ${yearTable(shownFilms, year)}
        ${showMore(filtered.length, { limit, all: state.yearShowAll }, 'toggle-year-films')}
    </div>`;
}

// ----- page -----

const renderedHtml = new WeakMap();

function render() {
    Object.entries(panels).forEach(([name, panel]) => { panel.hidden = name !== state.tab; });
    const panel = panels[state.tab];
    const html = state.tab === 'now' ? renderNow()
        : state.tab === 'records' ? renderRecords()
            : state.tab === 'genres' ? renderGenres()
                : renderYears();
    // The same markup again (an answer that changed nothing shown) keeps the elements.
    if (renderedHtml.get(panel) !== html) {
        panel.innerHTML = html;
        renderedHtml.set(panel, html);
    }
    panel.setAttribute('aria-busy', String(/bo-skeleton/.test(html)));
    // Bring the marked film into view once, when its row first appears.
    const marked = !state.markScrolled && panel.querySelector('.bo-row--marked');
    if (marked) {
        state.markScrolled = true;
        marked.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
}

function selectTab(tab, focus = false) {
    state.tab = tab;
    document.querySelectorAll('.bo-tab').forEach(button => {
        const selected = button.dataset.tab === tab;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
        if (selected && focus) button.focus();
    });
    try { history.replaceState(null, '', `${location.pathname}${location.search}#${tab}`); } catch { /* not important */ }
    render();
}

function bindTabs() {
    const tabs = [...document.querySelectorAll('.bo-tab')];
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

function bindActions() {
    const handle = target => {
        const action = target.dataset.action;
        if (action === 'toggle-weekend') { state.showAllWeekend = !state.showAllWeekend; render(); }
        else if (action === 'retry-weekend') { state.weekend = null; render(); loadWeekend(true); }
        else if (action === 'records-scope') { state.recordsScope = target.dataset.scope; state.recordsShown = RECORDS_STEP; render(); }
        else if (action === 'more-records') { state.recordsShown += RECORDS_STEP; render(); }
        else if (action === 'retry-records') { state.recordsError = null; render(); loadRecords(state.recordsScope, true); }
        else if (action === 'genre') { state.genre = target.dataset.key; state.genreShowAll = false; render(); }
        else if (action === 'genre-year') { state.genreYear = Math.min(CURRENT_YEAR, state.genreYear + Number(target.dataset.step)); state.genreShowAll = false; render(); }
        else if (action === 'genre-year-set') { state.genreYear = Number(target.dataset.year); state.genreShowAll = false; render(); }
        else if (action === 'retry-genre-year') { retryYear(state.genreYear); render(); }
        else if (action === 'market') {
            state.market = target.dataset.market === 'us' ? 'us' : 'world';
            state.yearDistributor = null;
            state.genreShowAll = false;
            state.yearShowAll = false;
            render();
        }
        else if (action === 'toggle-genre-films') { state.genreShowAll = !state.genreShowAll; render(); }
        else if (action === 'open-genre') {
            // From «По годам»: the same genre and year in «По жанрам».
            state.genre = target.dataset.genre || target.dataset.key;
            state.genreYear = Number(target.dataset.year) || state.genreYear;
            state.genreShowAll = false;
            selectTab('genres');
            window.scrollTo({ top: 0, behavior: 'auto' });
        }
        else if (action === 'select-year') { setSelectedYear(Number(target.dataset.year)); }
        else if (action === 'selected-year-step') { setSelectedYear(state.selectedYear + Number(target.dataset.step)); }
        else if (action === 'retry-selected-year') { retryYear(state.selectedYear); render(); }
        else if (action === 'year-distributor') {
            state.yearDistributor = state.yearDistributor === target.dataset.key ? null : target.dataset.key;
            state.yearShowAll = false;
            render();
        }
        else if (action === 'toggle-year-films') { state.yearShowAll = !state.yearShowAll; render(); }
    };
    const setSelectedYear = year => {
        const first = Math.max(BoxOfficeService.FIRST_YEAR, CURRENT_YEAR - 30);
        state.selectedYear = Math.max(first, Math.min(CURRENT_YEAR, year));
        state.yearDistributor = null;
        state.yearShowAll = false;
        render();
    };
    document.querySelector('.bo').addEventListener('click', event => {
        const target = event.target.closest('[data-action]');
        if (target) handle(target);
    });
    document.querySelector('.bo').addEventListener('keydown', event => {
        // Chart bars are SVG groups with role="button"; native buttons need no help.
        const target = event.target.closest('[role="button"][data-action]');
        if (!target || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        handle(target);
        document.querySelector(`[data-action="${target.dataset.action}"][data-year="${target.dataset.year}"]`)?.focus();
    });
}

function ensureNavigation() {
    if (window.navigation && typeof window.navigation.setActivePage === 'function') {
        window.navigation.setActivePage('box-office');
        return;
    }
    if (typeof Navigation !== 'undefined') window.navigation = new Navigation('box-office');
}

async function start() {
    await i18n.init();
    i18n.translatePage();
    document.title = t('page_title');
    ensureNavigation();
    bindTabs();
    bindActions();
    holdRepaintsWhilePressed();
    i18n.onLocaleChange(() => {
        document.title = t('page_title');
        render();
    });
    const fromHash = location.hash.replace('#', '');
    if (panels[fromHash]) selectTab(fromHash);
    else render();
    loadWeekend();
}

start();
