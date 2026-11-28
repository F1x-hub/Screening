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
const LEADERS = 5;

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
    years: new Map(),
    yearErrors: new Set(),
    yearsLoading: false,
    selectedYear: CURRENT_YEAR,
    matches: {},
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

let repaintFrame = 0;
function scheduleRepaint() {
    cancelAnimationFrame(repaintFrame);
    repaintFrame = requestAnimationFrame(() => render());
}

/** Matches the shown films; each answer repaints the open tab once per frame. */
function matchFilms(films) {
    const wanted = films.filter(film => film?.slug && !(film.slug in state.matches));
    if (!wanted.length) return;
    wanted.forEach(film => { state.matches[film.slug] = null; });
    service.matchFilms(wanted, {
        onMatch: (slug, match) => {
            state.matches[slug] = match;
            scheduleRepaint();
        }
    }).catch(() => {});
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

function change(value) {
    if (value === null || value === undefined) return '<span class="bo-muted">—</span>';
    const up = value > 0;
    return `<span class="${up ? 'bo-up' : 'bo-down'}">${up ? '▲' : '▼'} ${number(Math.abs(value))}%</span>`;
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

// ----- years: shared by «По жанрам» and «По годам» -----

async function loadYear(year, force = false) {
    state.yearErrors.delete(year);
    try {
        const result = await service.getYear(year, { force });
        state.years.set(year, result);
        markStale(`year_${year}`, result);
    } catch {
        state.yearErrors.add(year);
    }
}

function yearNav(year, action) {
    const first = Math.max(BoxOfficeService.FIRST_YEAR, CURRENT_YEAR - 30);
    return `<div class="bo-year-nav">
        <button type="button" data-action="${action}" data-step="-1" ${year <= first ? 'disabled' : ''} aria-label="${escapeHtml(t('prev_year'))}" title="${escapeHtml(t('prev_year'))}">${icon('CHEVRON_LEFT')}</button>
        <span class="bo-year-nav__value" aria-live="polite">${year}</span>
        <button type="button" data-action="${action}" data-step="1" ${year >= CURRENT_YEAR ? 'disabled' : ''} aria-label="${escapeHtml(t('next_year'))}" title="${escapeHtml(t('next_year'))}">${icon('CHEVRON_RIGHT')}</button>
    </div>`;
}

function leaderList(films, grossKey = 'gross') {
    matchFilms(films);
    return `<div class="bo-leaders">${films.map((film, index) => `<div class="bo-leader">
        ${rank(index + 1, index === 0)}${filmCell(film, genreName(film.genre))}<span class="bo-leader__gross">${escapeHtml(money(film[grossKey]))}</span>
    </div>`).join('')}</div>`;
}

// ----- «По жанрам» -----

function renderGenres() {
    const year = state.genreYear;
    const result = state.years.get(year);
    if (!result && !state.yearErrors.has(year)) loadYear(year).then(render);
    const head = `<div class="bo-card__head"><h2>${escapeHtml(t('genres_title', { year }))}</h2><span class="bo-card__note">${escapeHtml(t('genres_note'))}</span><div class="bo-card__tools">${yearNav(year, 'genre-year')}</div></div>`;
    if (state.yearErrors.has(year)) return `<div class="bo-card">${head}${errorState('retry-genre-year')}</div>`;
    if (!result) return `<div class="bo-card">${head}<div class="bo-card__body">${skeleton(5)}</div></div>`;
    showUpdated(result.fetchedAt);

    const genres = BoxOfficeService.genreTotals(result.data);
    if (!genres.some(entry => entry.genre === state.genre)) state.genre = genres[0]?.genre || null;
    const max = genres[0]?.gross || 1;
    const bars = genres.map(entry => `<div class="bo-hbar${entry.genre === state.genre ? ' is-active' : ''}">
        <button type="button" class="bo-hbar__name" data-action="genre" data-genre="${escapeHtml(entry.genre)}" aria-pressed="${entry.genre === state.genre}">${escapeHtml(genreName(entry.genre))}</button>
        <div class="bo-hbar__track" aria-hidden="true"><div class="bo-hbar__fill" style="width:${(entry.gross / max * 100).toFixed(1)}%"></div></div>
        <div class="bo-hbar__value">${number(entry.share * 100, 1)}%</div>
    </div>`).join('');
    const selected = genres.find(entry => entry.genre === state.genre);
    return `<div class="bo-grid">
        <div class="bo-card">${head}<div class="bo-card__body bo-hbars">${bars}</div></div>
        <div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t('genre_leaders', { genre: genreName(state.genre), year }))}</h2></div>
            <div class="bo-card__body">${selected ? leaderList(selected.films.slice(0, LEADERS)) : ''}</div></div>
    </div>`;
}

// ----- «По годам» -----

const yearsShown = () => Array.from({ length: YEARS_SHOWN }, (_, i) => CURRENT_YEAR - YEARS_SHOWN + 1 + i);

/** One year after another, so the site gets one request at a time. */
async function loadYears() {
    if (state.yearsLoading) return;
    state.yearsLoading = true;
    for (const year of [...yearsShown()].reverse()) {
        if (state.years.has(year)) continue;
        await loadYear(year);
        scheduleRepaint();
    }
    state.yearsLoading = false;
    scheduleRepaint();
}

function yearTotal(year) {
    const result = state.years.get(year);
    return result ? result.data.reduce((sum, film) => sum + (film.gross || 0), 0) : null;
}

function yearChart() {
    const years = yearsShown();
    const totals = years.map(yearTotal);
    const max = Math.max(...totals.filter(Number.isFinite), 1) * 1.1;
    const width = 720, height = 260, left = 44, bottom = 26, top = 8;
    const slot = (width - left) / years.length;
    const plot = height - top - bottom;
    let svg = `<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="${escapeHtml(t('years_title'))}">`;
    for (let i = 0; i <= 4; i += 1) {
        const y = top + plot * (1 - i / 4);
        svg += `<line class="bo-gridline" x1="${left}" x2="${width}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
            <text class="bo-axis" x="${left - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end">${escapeHtml(number(max * i / 4 / 1e9, 1))}</text>`;
    }
    years.forEach((year, i) => {
        const total = totals[i];
        const x = left + i * slot + slot * 0.18;
        const barWidth = slot * 0.64;
        const label = year === CURRENT_YEAR ? `${year}, ${t('year_to_date')}` : String(year);
        if (Number.isFinite(total)) {
            const barHeight = Math.max(2, plot * total / max);
            const active = year === state.selectedYear ? ' is-active' : '';
            svg += `<rect class="bo-bar${active}" data-action="select-year" data-year="${year}" tabindex="0" role="button" aria-pressed="${year === state.selectedYear}"
                aria-label="${escapeHtml(`${label}: ${money(total)}`)}" x="${x.toFixed(1)}" y="${(top + plot - barHeight).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="3"><title>${escapeHtml(`${label}: ${money(total)}`)}</title></rect>`;
        } else {
            svg += `<rect class="bo-bar bo-bar--pending" aria-hidden="true" x="${x.toFixed(1)}" y="${(top + plot - 6).toFixed(1)}" width="${barWidth.toFixed(1)}" height="6" rx="2"></rect>`;
        }
        svg += `<text class="bo-axis" x="${(x + barWidth / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle">${year}</text>`;
    });
    return `${svg}</svg>`;
}

function renderYears() {
    loadYears();
    const pending = yearsShown().some(year => !state.years.has(year) && !state.yearErrors.has(year));
    const selected = state.years.get(state.selectedYear);
    const chart = `<div class="bo-card">
        <div class="bo-card__head"><h2>${escapeHtml(t('years_title'))}</h2><span class="bo-card__note">${escapeHtml(t('years_note'))}${pending ? ` · ${escapeHtml(t('years_loading'))}` : ''}</span></div>
        <div class="bo-card__body bo-chart">${yearChart()}</div>
    </div>`;
    const leaders = selected
        ? `<div class="bo-card"><div class="bo-card__head"><h2>${escapeHtml(t('year_leaders', { year: state.selectedYear }))}</h2>
            <span class="bo-card__note">${escapeHtml(money(yearTotal(state.selectedYear)))}${state.selectedYear === CURRENT_YEAR ? ` · ${escapeHtml(t('year_to_date'))}` : ''}</span></div>
            <div class="bo-card__body"><div class="bo-year-cards">${selected.data.slice(0, LEADERS).map((film, index) => `<div class="bo-year-card">
                <div class="bo-leader">${rank(index + 1, index === 0)}${filmCell(film, genreName(film.genre))}<span class="bo-leader__gross">${escapeHtml(money(film.gross))}</span></div>
            </div>`).join('')}</div></div></div>`
        : '';
    if (selected) {
        showUpdated(selected.fetchedAt);
        matchFilms(selected.data.slice(0, LEADERS));
    }
    return chart + leaders;
}

// ----- page -----

function render() {
    Object.entries(panels).forEach(([name, panel]) => { panel.hidden = name !== state.tab; });
    const panel = panels[state.tab];
    const html = state.tab === 'now' ? renderNow()
        : state.tab === 'records' ? renderRecords()
            : state.tab === 'genres' ? renderGenres()
                : renderYears();
    panel.innerHTML = html;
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
        else if (action === 'genre') { state.genre = target.dataset.genre; render(); }
        else if (action === 'genre-year') { state.genreYear = Math.min(CURRENT_YEAR, state.genreYear + Number(target.dataset.step)); state.genre = null; render(); }
        else if (action === 'retry-genre-year') { state.yearErrors.delete(state.genreYear); render(); }
        else if (action === 'select-year') { state.selectedYear = Number(target.dataset.year); render(); }
    };
    document.querySelector('.bo').addEventListener('click', event => {
        const target = event.target.closest('[data-action]');
        if (target) handle(target);
    });
    document.querySelector('.bo').addEventListener('keydown', event => {
        const target = event.target.closest('[data-action="select-year"]');
        if (!target || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        handle(target);
        document.querySelector(`[data-action="select-year"][data-year="${target.dataset.year}"]`)?.focus();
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
