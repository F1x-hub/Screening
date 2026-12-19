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
    // Per scope: «Мир» failing says nothing about «США и Канада».
    recordsErrors: { world: null, domestic: null },
    recordsLoading: new Set(),
    recordsShown: RECORDS_STEP,
    genreYear: CURRENT_YEAR,
    genre: null,
    // «Мир» or «США и Канада» on the genre and year tabs.
    market: 'world',
    years: new Map(),
    yearErrors: new Set(),
    worldYears: new Map(),
    worldYearErrors: new Set(),
    // A weekend film's totals from its own page, by slug; null when that page failed.
    filmTotals: new Map(),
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
    markScrolled: false,
    // Measured widths of the bar charts, so one SVG unit is one CSS pixel and labels keep their size.
    chartWidths: {},
    // Poster addresses that failed to load: drawn as the empty frame from then on.
    brokenPosters: new Set()
};

/** A table row: keyed by the film so a repaint updates it in place, marked when a link asked for it. */
const rowAttrs = film => ` data-mk="${escapeHtml(film.slug || '')}"${state.marked && film.slug === state.marked ? ' class="bo-row--marked"' : ''}`;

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

const escapeHtml = value => Utils.escapeHtml(value);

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
    const posterUrl = match?.posterPath ? `https://image.tmdb.org/t/p/w92${match.posterPath}` : '';
    const poster = posterUrl && !state.brokenPosters.has(posterUrl)
        ? `<img class="bo-poster" src="${escapeHtml(posterUrl)}" alt="" loading="lazy" decoding="async">`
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

/**
 * Matches films to TMDB; each answer repaints the open tab once per frame. Rows on screen
 * go `first`; genre lookups for a world year wait behind them in the service's one queue.
 */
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

/**
 * What the TMDB cache already knows about these films, without a search: years the page
 * does not show use it for their genres, and a film not in the cache stays unknown.
 */
const cacheAsked = new Set();
function knownMatches(films) {
    const wanted = films.filter(film => film?.slug && !(film.slug in state.matches) && !cacheAsked.has(film.slug));
    if (!wanted.length) return;
    wanted.forEach(film => cacheAsked.add(film.slug));
    let heard = false;
    service.matchFilms(wanted, {
        search: false,
        onKnown: (slug, match) => {
            if (state.matchAnswered.has(slug)) return;
            state.matches[slug] = match;
            state.matchAnswered.add(slug);
            heard = true;
        }
    }).catch(() => ({})).then(() => { if (heard) scheduleRepaint(); });
}

// ----- shared pieces -----

function skeleton(rows = 6) {
    return `<div class="bo-skeleton" role="status" aria-label="${escapeHtml(t('loading'))}">${'<i></i>'.repeat(rows)}</div>`;
}

/** The shared page states (components.css); inside a card they keep the card's padding. */
function errorState(retryAction) {
    return `<div class="bo-card__state"><div class="error-state" role="alert">
        <div class="error-state-icon" aria-hidden="true">${icon('WARNING')}</div>
        <h2 class="error-state-title">${escapeHtml(t('error_title'))}</h2>
        <p class="error-state-text">${escapeHtml(t('error_text'))}</p>
        <button type="button" class="btn btn-primary error-state-btn" data-action="${retryAction}">${escapeHtml(t('retry'))}</button>
    </div></div>`;
}

/** The Numbers answered, but with no films (a chart not published yet, a page that changed). */
function emptyState() {
    return `<div class="bo-card__state"><div class="empty-state" role="status">
        <div class="empty-state-icon" aria-hidden="true">${icon('CHART_BARS')}</div>
        <h2 class="empty-state-title">${escapeHtml(t('empty_title'))}</h2>
        <p class="empty-state-text">${escapeHtml(t('empty_text'))}</p>
    </div></div>`;
}

/**
 * A scrollable table, named by its card's heading for assistive technology. Long tables
 * scroll inside their own box so the header row can stay in view.
 */
function tableWrap(id, caption, head, body, rowCount) {
    return `<div class="bo-table-wrap${rowCount > 25 ? ' bo-table-wrap--tall' : ''}" role="region" tabindex="0" aria-labelledby="${id}">
        <table class="bo-table"><caption class="bo-sr" id="${id}">${escapeHtml(caption)}</caption>
            <thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function rank(value, top) {
    return `<span class="bo-rank${top ? ' bo-rank--top' : ''}">${value ?? '–'}</span>`;
}

function movement(film) {
    if (film.isNew) return `<span class="tag tag--outline">${escapeHtml(t('new_badge'))}</span>`;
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
    const films = data.films || [];
    if (!films.length) return `<div class="bo-card">${emptyState()}</div>`;
    const leader = films[0];
    const previousTotal = state.previousWeekend?.data?.total;
    const delta = previousTotal ? Math.round((data.total - previousTotal) / previousTotal * 100) : null;
    if (state.marked && !state.markShown.now) {
        state.markShown.now = true;
        if (films.findIndex(film => film.slug === state.marked) >= WEEKEND_ROWS) state.showAllWeekend = true;
    }
    const shown = state.showAllWeekend ? films : films.slice(0, WEEKEND_ROWS);
    matchFilms(shown);
    const worldTotal = weekendWorldTotals(shown);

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

    const rows = shown.map((film, index) => `<tr${rowAttrs(film)}>
        <td class="bo-l"><span class="bo-rankcell">${rank(film.rank, index < 3)}${movement(film)}</span></td>
        <td class="bo-l">${filmCell(film)}</td>
        <td class="bo-strong">${escapeHtml(money(film.gross))}${film.estimate ? `<span class="bo-estimate">${escapeHtml(t('estimate'))}</span>` : ''}</td>
        <td>${change(film.change)}</td>
        <td>${film.theaters === null ? '—' : number(film.theaters)}</td>
        <td>${escapeHtml(money(film.average))}</td>
        <td>${escapeHtml(money(film.total))}</td>
        <td class="bo-strong">${worldTotal(film)}</td>
        <td>${film.days ?? '—'}</td>
    </tr>`).join('');

    return `${kpis}
    <div class="bo-card">
        <div class="bo-card__head"><h2>${escapeHtml(t('chart_title'))}</h2>
            <span class="bo-card__note">${escapeHtml(t('weekend_of', { date: formatDate(data.date) }))} · ${escapeHtml(t('chart_note'))}</span></div>
        ${tableWrap('boCaptionNow', `${t('chart_title')}, ${t('weekend_of', { date: formatDate(data.date) })}`,
        `<th class="bo-l" scope="col">${escapeHtml(t('col_rank'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_film'))}</th>
                <th scope="col">${escapeHtml(t('col_weekend'))}</th><th scope="col">${escapeHtml(t('col_change'))}</th>
                <th scope="col">${escapeHtml(t('col_theaters'))}</th><th scope="col">${escapeHtml(t('col_average'))}</th>
                <th scope="col">${escapeHtml(t('col_total'))}</th><th scope="col">${escapeHtml(t('col_total_world'))}</th><th scope="col">${escapeHtml(t('col_days'))}</th>`,
        rows, shown.length)}
        ${films.length > WEEKEND_ROWS ? `<div class="bo-card__foot"><button type="button" class="btn btn-sm" data-action="toggle-weekend" aria-expanded="${state.showAllWeekend}">${escapeHtml(state.showAllWeekend ? t('show_less') : t('show_all_films', { count: films.length }))}</button></div>` : ''}
    </div>`;
}

/**
 * The weekend chart is US and Canada only. A film's worldwide total comes from the world
 * table of its release year (The Numbers' "released in" records, matched by slug), loaded
 * for this and last year's films. A film outside that table (below its top 100, or older)
 * gets the total from its own page, one page at a time; a dash only when that fails too.
 */
function weekendWorldTotals(films) {
    const years = new Set(films.map(film => film.year).filter(year => year >= CURRENT_YEAR - 1 && year <= CURRENT_YEAR));
    years.forEach(year => queueLoad('world', year, true));
    const bySlug = new Map();
    years.forEach(year => (state.worldYears.get(year)?.data || []).forEach(entry => bySlug.set(entry.slug, entry)));
    const tableLoading = year => years.has(year) && !state.worldYears.has(year) && !state.worldYearErrors.has(year);
    films.forEach(film => {
        if (film.slug && !bySlug.has(film.slug) && !tableLoading(film.year)) queueFilmTotal(film.slug);
    });
    return film => {
        const worldwide = bySlug.get(film.slug)?.worldwide ?? state.filmTotals.get(film.slug)?.data?.worldwide;
        if (worldwide != null) return escapeHtml(money(worldwide));
        const failed = state.filmTotals.get(film.slug) === null;
        return `<span class="bo-muted"${failed ? ` title="${escapeHtml(t('world_total_missing'))}"` : ''}>${failed ? '—' : '…'}</span>`;
    };
}

// Film pages, one request at a time, like the year tables; a film is asked once per page view.
const filmQueue = [];
let filmQueueRunning = false;

function queueFilmTotal(slug) {
    if (state.filmTotals.has(slug) || filmQueue.includes(slug)) return;
    filmQueue.push(slug);
    runFilmQueue();
}

async function runFilmQueue() {
    if (filmQueueRunning) return;
    filmQueueRunning = true;
    while (filmQueue.length) {
        const slug = filmQueue.shift();
        try {
            const result = await service.getFilmTotals(slug);
            state.filmTotals.set(slug, result);
        } catch {
            state.filmTotals.set(slug, null);
        }
        scheduleRepaint();
    }
    filmQueueRunning = false;
}

function leaderTitle(film) {
    if (!film) return '—';
    const match = state.matches[film.slug];
    return i18n.currentLocale === 'ru' && match?.title ? match.title : film.title;
}

// ----- «Рекорды» -----

/** Loads a scope once: not while it loads, not after it failed (until «Повторить»). */
async function loadRecords(scope, force = false) {
    if (state.recordsLoading.has(scope)) return;
    state.recordsLoading.add(scope);
    state.recordsErrors[scope] = null;
    try {
        const result = await service.getRecords(scope, { force });
        state.records[scope] = result;
        markStale(`records_${scope}`, result);
    } catch (error) {
        state.recordsErrors[scope] = error;
    }
    state.recordsLoading.delete(scope);
    scheduleRepaint();
}

function ensureRecords(scope) {
    if (!state.records[scope] && !state.recordsErrors[scope]) loadRecords(scope);
}

function renderRecords() {
    const scope = state.recordsScope;
    const result = state.records[scope];
    const failed = state.recordsErrors[scope];
    const tools = `<div class="bo-card__tools"><div class="segmented" role="group" aria-label="${escapeHtml(t('records_title'))}">
        <button type="button" data-action="records-scope" data-scope="world" aria-pressed="${scope === 'world'}">${escapeHtml(t('market_world'))}</button>
        <button type="button" data-action="records-scope" data-scope="domestic" aria-pressed="${scope === 'domestic'}">${escapeHtml(t('market_us'))}</button>
    </div></div>`;
    const head = `<div class="bo-card__head"><h2>${escapeHtml(t('records_title'))}</h2><span class="bo-card__note">${escapeHtml(t('records_note'))}</span>${tools}</div>`;
    if (failed) return `<div class="bo-card">${head}${errorState('retry-records')}</div>`;
    if (!result) return `<div class="bo-card">${head}<div class="bo-card__body">${skeleton()}</div></div>`;
    showUpdated(result.fetchedAt);
    if (!result.data.length) return `<div class="bo-card">${head}${emptyState()}</div>`;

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
        ? `<tr${rowAttrs(film)}><td class="bo-l">${rank(film.rank, index < 3)}</td><td class="bo-l">${filmCell(film, film.year ? String(film.year) : '')}</td>
            <td class="bo-strong">${escapeHtml(money(film.worldwide))}</td><td>${escapeHtml(money(film.domestic))}</td><td>${escapeHtml(money(film.international))}</td>
            <td class="bo-l"><span class="bo-split"><span class="bo-split__track" aria-hidden="true"><span class="bo-split__fill" style="width:${Math.max(0, Math.min(100, film.domesticShare || 0))}%"></span></span><span class="bo-muted">${film.domesticShare === null ? '—' : `${number(film.domesticShare, 1)}%`}</span></span></td></tr>`
        : `<tr${rowAttrs(film)}><td class="bo-l">${rank(film.rank, index < 3)}</td><td class="bo-l">${filmCell(film, film.year ? String(film.year) : '')}</td>
            <td class="bo-strong">${escapeHtml(money(film.domestic))}</td><td>${film.tickets === null ? '—' : number(film.tickets)}</td>
            <td class="bo-l">${escapeHtml(genreName(film.genre))}</td><td class="bo-l">${escapeHtml(formatDate(film.releaseDate))}</td></tr>`).join('');
    return `<div class="bo-card">${head}
        ${tableWrap('boCaptionRecords', `${t('records_title')}: ${t(scope === 'world' ? 'market_world' : 'market_us')}`, header, body, rows.length)}
        ${result.data.length > state.recordsShown ? `<div class="bo-card__foot"><button type="button" class="btn btn-sm" data-action="more-records">${escapeHtml(t('show_more'))}</button></div>` : ''}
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

/** `first`: the year on screen jumps the queue, so a click is not stuck behind the trend's years. */
function queueLoad(kind, year, first = false) {
    const key = `${kind}:${year}`;
    if (known(kind, year) || year > CURRENT_YEAR || year < BoxOfficeService.FIRST_YEAR) return;
    if (queued.has(key)) {
        const index = loadQueue.findIndex(job => job.key === key);
        if (first && index > 0) loadQueue.unshift(...loadQueue.splice(index, 1));
        return;
    }
    queued.add(key);
    if (first) loadQueue.unshift({ kind, year, key });
    else loadQueue.push({ kind, year, key });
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
function ensureYear(year, first = false) {
    if (isWorld()) {
        // Unshifted in reverse, so the world table still loads first.
        if (year < CURRENT_YEAR) queueLoad('us', year + 1, first);
        queueLoad('us', year, first);
        queueLoad('world', year, first);
    } else {
        queueLoad('us', year, first);
    }
}

/** A year's total only: in «Мир» the world table alone, no US tables and no genres. */
function ensureYearTotal(year) {
    queueLoad(isWorld() ? 'world' : 'us', year);
}

function retryYear(year) {
    [year, year + 1].forEach(each => { state.yearErrors.delete(each); state.worldYearErrors.delete(each); });
    ensureYear(year);
}

const sum = (films, key) => films.reduce((total, film) => total + (film[key] || 0), 0);

function yearError(year) {
    return isWorld() ? state.worldYearErrors.has(year) : state.yearErrors.has(year);
}

/** The Numbers' US genres by slug, from the US tables of a year and the next. */
function usGenresFor(year) {
    const usGenres = new Map();
    [year, year + 1].forEach(each => (state.years.get(each)?.data || []).forEach(film => {
        if (!usGenres.has(film.slug)) usGenres.set(film.slug, film.genre);
    }));
    return usGenres;
}

const usGenresKnown = year => known('us', year) && (year >= CURRENT_YEAR || known('us', year + 1));

/**
 * A year's films in the open market, each with gross (worldwide in «Мир») and genre, or null
 * while loading. In «Мир» a film's genre is undefined until TMDB has answered for it, and
 * only the year the page shows asks TMDB (`lookUp`): other years never start a search.
 */
function marketFilms(year, { lookUp = false } = {}) {
    if (!isWorld()) return state.years.get(year)?.data || null;
    const world = state.worldYears.get(year)?.data;
    if (!world || !usGenresKnown(year)) return null;
    const usGenres = usGenresFor(year);
    const films = world.map(film => ({
        ...film,
        gross: film.worldwide,
        genre: BoxOfficeService.worldGenre(film, usGenres, state.matchAnswered.has(film.slug) ? state.matches[film.slug] : undefined)
    }));
    if (lookUp) matchFilms(films.filter(film => film.genre === undefined), { first: false });
    return films;
}

const genresPending = films => films.filter(film => film.genre === undefined).length;
const withGenres = films => films.map(film => (film.genre === undefined ? { ...film, genre: 'Other' } : film));

/** A year's sum of grosses; in «Мир» it needs only the world table. */
function yearTotal(year) {
    const films = isWorld() ? state.worldYears.get(year)?.data : state.years.get(year)?.data;
    return films ? sum(films, isWorld() ? 'worldwide' : 'gross') : null;
}

/**
 * A genre's share of a year for the trend chart. In «Мир» it counts the films whose genre
 * is already known (The Numbers' US one, or a TMDB answer the page or its cache has), the
 * same rule for every year and no new TMDB search for years the page does not show.
 */
function genreShare(year, genre) {
    if (!isWorld()) {
        const films = state.years.get(year)?.data;
        if (!films) return null;
        const total = sum(films, 'gross');
        return total ? sum(films.filter(film => (film.genre || 'Other') === genre), 'gross') / total : 0;
    }
    const world = state.worldYears.get(year)?.data;
    if (!world || !usGenresKnown(year)) return null;
    const usGenres = usGenresFor(year);
    knownMatches(world.filter(film => !usGenres.has(film.slug)));
    const typed = world
        .map(film => ({ film, genre: BoxOfficeService.worldGenre(film, usGenres, state.matchAnswered.has(film.slug) ? state.matches[film.slug] : undefined) }))
        .filter(entry => entry.genre !== undefined);
    const total = typed.reduce((all, entry) => all + (entry.film.worldwide || 0), 0);
    return total ? typed.filter(entry => (entry.genre || 'Other') === genre).reduce((all, entry) => all + (entry.film.worldwide || 0), 0) / total : 0;
}

function marketSwitch() {
    return `<div class="segmented" role="group" aria-label="${escapeHtml(t('market_label'))}">
        <button type="button" data-action="market" data-market="world" aria-pressed="${isWorld()}">${escapeHtml(t('market_world'))}</button>
        <button type="button" data-action="market" data-market="us" aria-pressed="${!isWorld()}">${escapeHtml(t('market_us'))}</button>
    </div>`;
}

function yearNav(year, action) {
    return `<div class="bo-year-nav">
        <button type="button" class="icon-btn icon-btn--sm" data-action="${action}" data-step="-1" ${year <= firstYear() ? 'disabled' : ''} aria-label="${escapeHtml(t('prev_year'))}" title="${escapeHtml(t('prev_year'))}">${icon('CHEVRON_LEFT')}</button>
        <span class="bo-year-nav__value" aria-live="polite">${year}</span>
        <button type="button" class="icon-btn icon-btn--sm" data-action="${action}" data-step="1" ${year >= CURRENT_YEAR ? 'disabled' : ''} aria-label="${escapeHtml(t('next_year'))}" title="${escapeHtml(t('next_year'))}">${icon('CHEVRON_RIGHT')}</button>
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
function yearTable(films, year, { showGenre = true, caption = '' } = {}) {
    matchFilms(films);
    const world = isWorld();
    const head = world
        ? `<th scope="col">${escapeHtml(t('col_world'))}</th><th scope="col">${escapeHtml(t('col_domestic'))}</th><th scope="col">${escapeHtml(t('col_international'))}</th>`
        : `<th class="bo-l" scope="col">${escapeHtml(t('col_distributor'))}</th><th scope="col">${escapeHtml(t('col_year_gross'))}</th><th scope="col">${escapeHtml(t('col_tickets'))}</th>`;
    const rows = films.map(film => `<tr${rowAttrs(film)}>
        <td class="bo-l">${rank(film.rank, film.rank <= 3)}</td>
        <td class="bo-l">${filmCell(film, releaseNote(film, year))}</td>
        ${showGenre ? `<td class="bo-l">${genreButton(film, year)}</td>` : ''}
        ${world
        ? `<td class="bo-strong">${escapeHtml(money(film.worldwide))}</td><td>${escapeHtml(money(film.domestic))}</td><td>${escapeHtml(money(film.international))}</td>`
        : `<td class="bo-l bo-muted">${escapeHtml(film.distributor || '—')}</td><td class="bo-strong">${escapeHtml(money(film.gross))}</td><td>${film.tickets === null || film.tickets === undefined ? '—' : number(film.tickets)}</td>`}
    </tr>`).join('');
    return tableWrap(showGenre ? 'boCaptionYear' : 'boCaptionGenre', caption,
        `<th class="bo-l" scope="col">${escapeHtml(t('col_rank'))}</th><th class="bo-l" scope="col">${escapeHtml(t('col_film'))}</th>
        ${showGenre ? `<th class="bo-l" scope="col">${escapeHtml(t('col_genre'))}</th>` : ''}${head}`,
        rows, films.length);
}

function showMore(total, shown, action) {
    if (total <= shown.limit) return '';
    return `<div class="bo-card__foot"><button type="button" class="btn btn-sm" data-action="${action}" aria-expanded="${shown.all}">${escapeHtml(shown.all ? t('show_less') : t('show_all_films', { count: total }))}</button></div>`;
}

/**
 * Small bars, one per year: values[] in the order of yearsShown(), null while loading.
 * Each loaded bar is a button that opens its year.
 */
function yearBars(values, { chart, selected, action, format, label, height = 200, fallbackWidth = 720 }) {
    const years = yearsShown();
    // The measured width (see watchCharts): one SVG unit is one pixel, so labels keep the type scale.
    const width = Math.max(240, Math.round(state.chartWidths[chart] || fallbackWidth));
    const max = Math.max(...values.filter(Number.isFinite), 0) * 1.18 || 1;
    const bottom = 24, top = 18;
    const slot = width / years.length;
    const plot = height - top - bottom;
    // Narrow charts: two-digit years, and the amounts only in each bar's label and tooltip.
    const shortYears = slot < 34;
    const showValues = slot >= 30;
    let svg = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="group" aria-label="${escapeHtml(label)}">
        <line class="bo-gridline" x1="0" x2="${width}" y1="${top + plot}" y2="${top + plot}"></line>`;
    years.forEach((year, i) => {
        const value = values[i];
        const x = i * slot + slot * 0.16;
        const barWidth = slot * 0.68;
        const centre = x + barWidth / 2;
        const active = year === selected;
        // The running year is not complete: a dashed outline says so next to the note under the chart.
        const partial = year === CURRENT_YEAR;
        const axis = `<text class="bo-axis" x="${centre.toFixed(1)}" y="${height - 6}" text-anchor="middle">${shortYears ? `’${String(year).slice(2)}` : year}${partial ? '*' : ''}</text>`;
        if (Number.isFinite(value)) {
            const barHeight = Math.max(2, plot * value / max);
            const y = top + plot - barHeight;
            const text = `${partial ? `${year}, ${t('year_to_date')}` : year}: ${format(value)}`;
            svg += `<g class="bo-bar-group${active ? ' is-active' : ''}${partial ? ' is-partial' : ''}" data-action="${action}" data-year="${year}" tabindex="0" role="button" aria-pressed="${active}" aria-label="${escapeHtml(text)}">
                <title>${escapeHtml(text)}</title>
                <rect class="bo-bar-hit" x="${(i * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${height}"></rect>
                <rect class="bo-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}"></rect>
                ${showValues ? `<text class="bo-bar-value" x="${centre.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${escapeHtml(format(value, true))}</text>` : ''}
                ${axis}
            </g>`;
        } else {
            svg += `<rect class="bo-bar bo-bar--pending" aria-hidden="true" x="${x.toFixed(1)}" y="${(top + plot - 6).toFixed(1)}" width="${barWidth.toFixed(1)}" height="6"></rect>
                ${axis}`;
        }
    });
    return `${svg}</svg>`;
}

/** The note under a year chart that explains the starred, dashed bar of the running year. */
const partialNote = () => `<p class="bo-chart-note">${escapeHtml(t('year_partial', { year: CURRENT_YEAR }))}</p>`;

const pendingYears = () => yearsShown().some(year => yearTotal(year) === null && !yearError(year));

function pendingGenresNote(films) {
    const pending = isWorld() ? genresPending(films) : 0;
    return pending ? ` · ${escapeHtml(t('genres_pending', { count: pending }))}` : '';
}

// ----- «По жанрам» -----

function renderGenres() {
    const year = state.genreYear;
    const films = marketFilms(year, { lookUp: true });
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
    // Every year by the same rule (genreShare), so no bar is a guess and no year searches TMDB.
    const shares = yearsShown().map(each => genreShare(each, selected.key));
    const trend = `<div class="bo-card__sub"><h3>${escapeHtml(t('genre_trend', { genre: name }))}</h3>
        <span class="bo-card__note">${escapeHtml(t(isWorld() ? 'genre_trend_note_world' : 'genre_trend_note'))}${shares.some(value => value === null) ? ` · ${escapeHtml(t('years_loading'))}` : ''}</span></div>
        <div class="bo-chart bo-chart--small" data-chart="trend">${yearBars(shares, {
        chart: 'trend',
        selected: year,
        action: 'genre-year-set',
        label: t('genre_trend', { genre: name }),
        fallbackWidth: 440,
        height: 190,
        format: (value, short) => `${number(value * 100, short ? 0 : 1)}%`
    })}</div>${partialNote()}`;
    const limit = 10;
    const shownFilms = state.genreShowAll ? genreFilms : genreFilms.slice(0, limit);
    return `<div class="bo-grid">
        <div class="bo-card">${head}<div class="bo-card__body">${bars}</div></div>
        <div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(name)} · ${year}</h2></div>
            <div class="bo-card__body">${kpis}${trend}</div></div>
    </div>
    <div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t('genre_films_title', { genre: name, year }))}</h2>
        <span class="bo-card__note">${escapeHtml(t(isWorld() ? 'year_films_note_world' : 'year_films_note'))}</span></div>
        ${yearTable(shownFilms, year, { showGenre: false, caption: t('genre_films_title', { genre: name, year }) })}
        ${showMore(count, { limit, all: state.genreShowAll }, 'toggle-genre-films')}
    </div>`;
}

// ----- «По годам» -----

function renderYears() {
    const year = state.selectedYear;
    const world = isWorld();
    const films = marketFilms(year, { lookUp: true });
    const chart = `<div class="bo-card">
        <div class="bo-card__head"><h2>${escapeHtml(t('years_title'))}</h2>
            <span class="bo-card__note">${escapeHtml(t(world ? 'years_note_world' : 'years_note'))}${pendingYears() ? ` · ${escapeHtml(t('years_loading'))}` : ''}</span>
            <div class="bo-card__tools">${marketSwitch()}</div></div>
        <div class="bo-card__body"><div class="bo-chart" data-chart="years">${yearBars(yearsShown().map(yearTotal), {
        chart: 'years',
        selected: year,
        action: 'select-year',
        label: t('years_title'),
        height: 260,
        format: (value, short) => (short ? number(value / 1e9, 1) : money(value))
    })}</div>${partialNote()}</div>
        <p class="bo-data-note">${escapeHtml(t(world ? 'data_note_world' : 'data_note'))}</p>
    </div>`;
    if (!films) {
        return chart + (yearError(year)
            ? `<div class="bo-card">${errorState('retry-selected-year')}</div>`
            : `<div class="bo-card"><div class="bo-card__body">${skeleton(4)}</div></div>`);
    }
    const updated = (world ? state.worldYears : state.years).get(year);
    if (updated) showUpdated(updated.fetchedAt);

    if (!films.length) return `${chart}<div class="bo-card">${emptyState()}</div>`;
    const total = sum(films, 'gross');
    // The running year against a whole one would read as a fall all year, and The Numbers
    // publishes no same-period figure for last year, so the running year shows no change.
    const previous = year === CURRENT_YEAR ? null : yearTotal(year - 1);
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
        ? `<button type="button" class="chip bo-chip" data-action="year-distributor" data-key="${escapeHtml(state.yearDistributor)}" title="${escapeHtml(t('filter_clear'))}">${escapeHtml(t('filter_only', { name: state.yearDistributor }))}${icon('CLOSE')}</button>`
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
        ${yearTable(shownFilms, year, { caption: t(world ? 'year_films_world' : 'year_films', { year }) })}
        ${showMore(filtered.length, { limit, all: state.yearShowAll }, 'toggle-year-films')}
    </div>`;
}

// ----- page -----

const renderedHtml = new WeakMap();

/*
 * Repaints update the panel in place instead of replacing it: an element that is still there
 * keeps its focus, its selection, its hover and its loaded image; only changed attributes and
 * texts are written. Children are paired by position, and an element whose key (data-mk, a
 * film's row; data-key, a bar) or tag differs is replaced instead, so a focused row never
 * turns into another film.
 */
const keyOf = node => (node.nodeType === 1 ? (node.getAttribute('data-mk') ?? node.getAttribute('data-key')) : null);

function morphChildren(target, source) {
    const before = [...target.childNodes];
    const after = [...source.childNodes];
    after.forEach((node, index) => {
        const old = before[index];
        if (!old) {
            target.appendChild(node);
        } else if (old.nodeType !== node.nodeType || old.nodeName !== node.nodeName || keyOf(old) !== keyOf(node)) {
            target.replaceChild(node, old);
        } else if (old.nodeType === 1) {
            morphElement(old, node);
        } else if (old.nodeValue !== node.nodeValue) {
            old.nodeValue = node.nodeValue;
        }
    });
    before.slice(after.length).forEach(node => node.remove());
}

function morphElement(target, source) {
    [...target.attributes].forEach(({ name }) => { if (!source.hasAttribute(name)) target.removeAttribute(name); });
    [...source.attributes].forEach(({ name, value }) => { if (target.getAttribute(name) !== value) target.setAttribute(name, value); });
    morphChildren(target, source);
}

function paint(panel, html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    morphChildren(panel, template.content);
}

/** The pages the open tab needs, the shown year first; every other year waits behind it. */
function requestData() {
    if (state.tab === 'records') {
        ensureRecords(state.recordsScope);
    } else if (state.tab === 'genres') {
        ensureYear(state.genreYear, true);
        // The trend needs every year's table, and in «Мир» the US tables for genres too.
        yearsShown().forEach(year => (isWorld() ? ensureYear(year) : ensureYearTotal(year)));
    } else if (state.tab === 'years') {
        ensureYear(state.selectedYear, true);
        yearsShown().forEach(ensureYearTotal);
    }
}

/*
 * Bar charts are drawn at their measured width. A chart that changes width (a window
 * resize, the grid stacking) asks for one repaint with the new width.
 */
const chartObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
    let changed = false;
    entries.forEach(entry => {
        const name = entry.target.dataset.chart;
        const width = Math.round(entry.contentRect.width);
        if (name && width > 0 && Math.abs((state.chartWidths[name] || 0) - width) > 1) {
            state.chartWidths[name] = width;
            changed = true;
        }
    });
    if (changed) scheduleRepaint();
}) : null;
const watchedCharts = new WeakSet();

function watchCharts(panel) {
    panel.querySelectorAll('.bo-chart[data-chart]').forEach(chart => {
        if (watchedCharts.has(chart)) return;
        watchedCharts.add(chart);
        chartObserver?.observe(chart);
    });
}

function render() {
    Object.entries(panels).forEach(([name, panel]) => { panel.hidden = name !== state.tab; });
    const panel = panels[state.tab];
    requestData();
    const html = state.tab === 'now' ? renderNow()
        : state.tab === 'records' ? renderRecords()
            : state.tab === 'genres' ? renderGenres()
                : renderYears();
    // The same markup again (an answer that changed nothing shown) touches nothing.
    if (renderedHtml.get(panel) !== html) {
        paint(panel, html);
        renderedHtml.set(panel, html);
        watchCharts(panel);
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
    document.querySelectorAll('.bo-tabs [role="tab"]').forEach(button => {
        const selected = button.dataset.tab === tab;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
        if (selected && focus) button.focus();
    });
    try { history.replaceState(null, '', `${location.pathname}${location.search}#${tab}`); } catch { /* not important */ }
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

function bindActions() {
    const handle = target => {
        const action = target.dataset.action;
        if (action === 'toggle-weekend') { state.showAllWeekend = !state.showAllWeekend; render(); }
        else if (action === 'retry-weekend') { state.weekend = null; render(); loadWeekend(true); }
        else if (action === 'records-scope') { state.recordsScope = target.dataset.scope; state.recordsShown = RECORDS_STEP; render(); }
        else if (action === 'more-records') { state.recordsShown += RECORDS_STEP; render(); }
        else if (action === 'retry-records') { loadRecords(state.recordsScope, true); render(); }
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
        // The repaint updates the bar in place, so it keeps the focus.
        handle(target);
    });
    // A poster that fails to load turns into the empty poster frame (the CSP forbids inline onerror).
    document.querySelector('.bo').addEventListener('error', event => {
        const image = event.target;
        if (!(image instanceof HTMLImageElement) || !image.classList.contains('bo-poster')) return;
        state.brokenPosters.add(image.getAttribute('src'));
        const frame = document.createElement('span');
        frame.className = 'bo-poster';
        frame.setAttribute('aria-hidden', 'true');
        image.replaceWith(frame);
    }, true);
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
