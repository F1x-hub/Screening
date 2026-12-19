// Pure rendering for the calendar page (no data loading), so it can be reused and checked in isolation.
import { i18n } from '../../shared/i18n/I18n.js';
import { addDays, daysBetween, missedEpisodes, parseDateKey, toDateKey } from '../../shared/utils/CalendarProgress.js';

const DATE_LOCALES = { ru: 'ru-RU', en: 'en-US' };

export const WEEK_EVENT_LIMIT = 3;
export const AGENDA_STEP_DAYS = 30;
export const MONTH_POSTER_LIMIT = 3;
export const MONTHS_AHEAD = 23;
export const MISSED_ROW_LIMIT = 5;

function t(key, values = {}) {
    let text = i18n.get(`calendar.${key}`);
    for (const [name, value] of Object.entries(values)) text = text.replaceAll(`{${name}}`, String(value));
    return text;
}

/** A counted text from `key_one/_few/_many/_other`, the category picked by Intl. */
function tn(key, count, values = {}) {
    const category = new Intl.PluralRules(dateLocale()).select(count);
    const own = i18n.get(`calendar.${key}_${category}`);
    const template = own.startsWith('calendar.') ? i18n.get(`calendar.${key}_other`) : own;
    let text = template.replaceAll('{n}', String(count));
    for (const [name, value] of Object.entries(values)) text = text.replaceAll(`{${name}}`, String(value));
    return text;
}

function dateLocale() {
    return DATE_LOCALES[i18n.currentLocale] || i18n.currentLocale || 'en-US';
}

function formatDate(date, options) {
    return new Intl.DateTimeFormat(dateLocale(), options).format(date);
}

function capitalize(value) {
    return value ? value.charAt(0).toLocaleUpperCase(dateLocale()) + value.slice(1) : value;
}

function icon(name) {
    const svg = globalThis.Icons?.[name] || '';
    return svg ? `<span class="cal-icon" aria-hidden="true">${svg}</span>` : '';
}

export function escapeHtml(value = '') {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** "YYYY-MM-DD" as a local calendar date (new Date("YYYY-MM-DD") is UTC midnight). */
export function parseLocalDate(dateString) {
    return parseDateKey(dateString) || new Date(dateString);
}

export function getDaysUntil(dateString, now = new Date()) {
    return daysBetween(toDateKey(now), dateString);
}

export function formatCountdown(days) {
    if (days === 0) return { text: t('today'), isToday: true };
    if (days === 1) return { text: t('tomorrow'), isToday: false };
    if (days === -1) return { text: t('yesterday'), isToday: false };
    if (days < 0) return { text: tn('days_ago', -days), isToday: false };
    return { text: tn('in_days', days), isToday: false };
}

/** "YYYY-MM" month key as "January 2027", the month name in the page language. */
export function formatMonthTitle(monthKey) {
    const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''));
    if (!match) return String(monthKey || '');
    const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
    return `${capitalize(formatDate(date, { month: 'long' }))} ${match[1]}`;
}

function safeImageUrl(url) {
    const value = typeof url === 'string' ? url.trim() : '';
    return /^https:\/\//i.test(value) ? value : '';
}

function thumb(event, size = '') {
    const src = safeImageUrl(event?.poster);
    return src
        ? `<span class="cal-thumb${size ? ` cal-thumb--${size}` : ''}"><img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async"></span>`
        : `<span class="cal-thumb${size ? ` cal-thumb--${size}` : ''} is-empty" aria-hidden="true"></span>`;
}

function detailsHref(event) {
    if (event.kinoId) return `../movie-details/movie-details.html?movieId=${encodeURIComponent(event.kinoId)}`;
    return '';
}

// ---------- labels ----------

export function releaseLabel(event) {
    if (event.releaseKind === 'theatrical') return t('release_theatrical');
    if (event.releaseKind === 'digital') return t('release_digital');
    return t('movie_premiere');
}

export function tagLabel(tag) {
    if (tag === 'season_premiere') return t('tag_season_premiere');
    if (tag === 'season_finale') return t('tag_season_finale');
    if (tag === 'full_season') return t('tag_full_season');
    return '';
}

/** "Season 2 · Episode 5 · Name", "Season 3 · Episodes 1–8" or the movie's release kind. */
export function episodeText(event, { withName = true } = {}) {
    if (event.isMovie) return releaseLabel(event);
    if (event.episode == null) return t('season_only', { season: event.season });
    const end = event.episodeEnd ?? event.episode;
    if (end > event.episode) return t('episodes_range', { season: event.season, from: event.episode, to: end });
    return withName && event.episodeName
        ? t('episode_line_named', { season: event.season, episode: event.episode, name: event.episodeName })
        : t('episode_line', { season: event.season, episode: event.episode });
}

/** Compact form for the week columns: "2×05", "3×01–08". */
export function episodeShort(event) {
    if (event.isMovie) return releaseLabel(event);
    if (event.episode == null) return t('season_only', { season: event.season });
    const pad = value => String(value).padStart(2, '0');
    const end = event.episodeEnd ?? event.episode;
    return `${event.season}×${pad(event.episode)}${end > event.episode ? `–${pad(end)}` : ''}`;
}

// ---------- data shaping ----------

export function filterEvents(events, { kind = 'all', onlyWatching = false } = {}) {
    return (events || []).filter((event) => {
        if (kind === 'series' && event.isMovie) return false;
        if (kind === 'movie' && !event.isMovie) return false;
        if (onlyWatching && event.listStatus !== 'watching') return false;
        return true;
    });
}

function eventsByDay(events) {
    const map = new Map();
    for (const event of events) {
        if (!event.airDate) continue;
        if (!map.has(event.airDate)) map.set(event.airDate, []);
        map.get(event.airDate).push(event);
    }
    return map;
}

/** Monday-first week `offset` weeks from this one. */
export function buildWeek(events, { now = new Date(), offset = 0 } = {}) {
    const today = toDateKey(now);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + offset * 7);
    const byDay = eventsByDay(events);
    return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(start);
        date.setDate(start.getDate() + index);
        const key = toDateKey(date);
        return { key, date, isToday: key === today, isPast: key < today, events: byDay.get(key) || [] };
    });
}

/** Dated events from today on within `days` days, grouped by day; the undated ones apart. */
export function buildAgenda(events, { now = new Date(), days = AGENDA_STEP_DAYS } = {}) {
    const today = toDateKey(now);
    const last = addDays(today, days);
    const upcoming = events.filter(event => event.airDate && event.airDate >= today);
    const shown = upcoming.filter(event => event.airDate <= last);
    const byDay = eventsByDay(shown);
    return {
        groups: [...byDay.keys()].sort().map(key => ({ key, events: byDay.get(key) })),
        rest: upcoming.length - shown.length,
        upcomingIn30: upcoming.filter(event => event.airDate <= addDays(today, 30)).length,
        tba: events.filter(event => !event.airDate)
    };
}

/** 7×6 grid for the month `offset` months from now; every title once per day. */
export function buildMonth(events, { now = new Date(), offset = 0 } = {}) {
    const today = toDateKey(now);
    const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const lead = (first.getDay() + 6) % 7;
    const byDay = eventsByDay(events);
    const cells = Array.from({ length: 42 }, (_, index) => {
        const date = new Date(first.getFullYear(), first.getMonth(), 1 - lead + index);
        const key = toDateKey(date);
        const titles = [];
        const seen = new Set();
        for (const event of byDay.get(key) || []) {
            if (seen.has(event.kinoId)) continue;
            seen.add(event.kinoId);
            titles.push(event);
        }
        return { key, date, out: date.getMonth() !== first.getMonth(), isToday: key === today, isPast: key < today, titles };
    });
    return { first, monthKey: `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`, cells };
}

/**
 * The "out while you were away" block: watching series with episodes out after the viewer's
 * position in the last 60 days, the longest-waiting first. Hidden titles are left out.
 */
export function buildMissed(events, progressById, { now = new Date(), hidden = new Set() } = {}) {
    const watching = new Map();
    for (const event of events) {
        if (!event.isMovie && event.listStatus === 'watching' && !hidden.has(String(event.kinoId))) watching.set(String(event.kinoId), event);
    }
    const rows = [];
    for (const [kinoId, sample] of watching) {
        const progress = progressById?.[kinoId];
        const missed = missedEpisodes(events, kinoId, progress, { now });
        if (!missed.count) continue;
        rows.push({ kinoId, sample, progress, count: missed.count, events: missed.events });
    }
    return rows.sort((a, b) => (a.events[0].airDate < b.events[0].airDate ? -1 : a.events[0].airDate > b.events[0].airDate ? 1 : 0));
}

// ---------- rendering ----------

export function reminderId(event) {
    return [event.kinoId, event.airDate, event.isMovie ? (event.releaseKind || 'movie') : `${event.season}x${event.episode}`].join('|');
}

function renderLabels(event) {
    const labels = [];
    const tag = tagLabel(event.tag);
    if (tag) labels.push(`<span class="tag cal-tag--outline">${escapeHtml(tag)}</span>`);
    if (event.isMovie) labels.push(`<span class="tag cal-tag--outline">${escapeHtml(releaseLabel(event))}</span>`);
    if (event.listStatus === 'watching' || event.listStatus === 'plan_to_watch') {
        labels.push(`<span class="tag">${escapeHtml(t(`status_${event.listStatus}`))}</span>`);
    }
    return labels.join('');
}

function renderMissedRow(row, now) {
    const { sample, events, count, progress } = row;
    const first = events[0];
    const last = events[events.length - 1];
    const lastEnd = last.episodeEnd ?? last.episode;
    const single = count === 1;
    const what = single
        ? t('episode_line', { season: first.season, episode: first.episode })
        : first.season === last.season
            ? t('episodes_range', { season: first.season, from: first.episode, to: lastEnd })
            : `${t('episode_line', { season: first.season, episode: first.episode })} – ${t('episode_line', { season: last.season, episode: lastEnd })}`;
    const ago = getDaysUntil(last.airDate, now);
    const when = ago === -1 ? t(single ? 'missed_out_yesterday' : 'missed_last_yesterday') : t('missed_last', { when: formatCountdown(ago).text });
    const finale = events.some(event => event.tag === 'season_finale' || event.tag === 'full_season') ? ` · ${t('missed_finale')}` : '';

    // The strip shows the season of the first missed episode: seen, new, still to come.
    const season = first.season;
    const total = Number(first.seasonEpisodes) || Math.max(...events.filter(event => event.season === season).map(event => event.episodeEnd ?? event.episode));
    const seenUpTo = progress && progress.season === season ? progress.episode : 0;
    const isNew = number => events.some(event => event.season === season && number >= event.episode && number <= (event.episodeEnd ?? event.episode));
    const strip = total > 0 && total <= 60
        ? `<span class="cal-strip" role="img" aria-label="${escapeHtml(t('strip_label', { seen: Math.min(seenUpTo, total), fresh: count, total }))}">${Array.from({ length: total }, (_, index) => {
            const number = index + 1;
            return `<i class="${number <= seenUpTo ? 'is-seen' : isNew(number) ? 'is-new' : ''}"></i>`;
        }).join('')}</span>`
        : '';

    // The button opens the first missed episode; the film page reads season and episode
    // (without them it falls back to resuming from the saved position).
    const play = t('watch_episode', { n: first.episode });
    const href = `../movie-details/movie-details.html?movieId=${encodeURIComponent(row.kinoId)}&autoplay=true&season=${first.season}&episode=${first.episode}`;
    return `<div class="cal-missed-row" data-kino-id="${escapeHtml(row.kinoId)}">
        ${thumb(sample)}
        <div class="cal-missed-info">
            <a class="cal-title-link" href="${escapeHtml(detailsHref(sample))}">${escapeHtml(sample.showName)}</a>
            <span>${escapeHtml(`${what} · ${when}${finale}`)}</span>
        </div>
        ${strip}
        <a class="btn btn-primary btn-sm cal-play" href="${escapeHtml(href)}">${icon('PLAY')}<span>${escapeHtml(play)}</span></a>
        <button type="button" class="icon-btn icon-btn--sm" data-action="hide-missed" data-kino-id="${escapeHtml(row.kinoId)}" title="${escapeHtml(t('hide_title'))}" aria-label="${escapeHtml(t('hide_label', { title: sample.showName }))}">${icon('CLOSE')}</button>
    </div>`;
}

export function renderMissed(rows, { expanded = false, hiddenCount = 0, now = new Date() } = {}) {
    if (!rows.length && !hiddenCount) return '';
    const shown = expanded ? rows : rows.slice(0, MISSED_ROW_LIMIT);
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    const footer = rows.length > MISSED_ROW_LIMIT || hiddenCount
        ? `<div class="cal-missed-foot">
            <span>${hiddenCount ? `${escapeHtml(t('hidden_count', { n: hiddenCount }))} <button type="button" class="cal-link" data-action="unhide-missed">${escapeHtml(t('unhide'))}</button>` : ''}</span>
            ${rows.length > MISSED_ROW_LIMIT ? `<button type="button" class="cal-link" data-action="toggle-missed" aria-expanded="${expanded}">${escapeHtml(expanded ? t('collapse') : t('show_more', { n: rows.length - MISSED_ROW_LIMIT }))}</button>` : ''}
        </div>`
        : '';
    return `<section class="panel cal-missed" aria-labelledby="calMissedTitle">
        <div class="section-header cal-section-head">
            <h2 id="calMissedTitle">${escapeHtml(t('missed_title'))}</h2>
            ${rows.length ? `<span class="cal-meta">${escapeHtml(tn('missed_meta', total, { days: 60 }))}</span>` : ''}
        </div>
        ${shown.map(row => renderMissedRow(row, now)).join('')}
        ${footer}
    </section>`;
}

export function renderWeek(days, { offset = 0, openDay = null } = {}) {
    const title = offset === 0 ? t('week_this') : offset === 1 ? t('week_next') : t('week_other');
    const range = `${formatDate(days[0].date, { day: 'numeric', month: 'long' })} — ${formatDate(days[6].date, { day: 'numeric', month: 'long' })}`;
    return `<section class="cal-section" aria-labelledby="calWeekTitle">
        <div class="section-header cal-section-head">
            <h2 id="calWeekTitle">${escapeHtml(title)}</h2>
            <span class="cal-meta">${escapeHtml(range)}</span>
            <div class="cal-section-tools">
                <button type="button" class="icon-btn icon-btn--sm icon-btn--outline" data-action="week-prev" aria-label="${escapeHtml(t('week_prev_label'))}"${offset <= 0 ? ' disabled' : ''}>${icon('CHEVRON_LEFT')}</button>
                <button type="button" class="icon-btn icon-btn--sm icon-btn--outline" data-action="week-next" aria-label="${escapeHtml(t('week_next_label'))}">${icon('CHEVRON_RIGHT')}</button>
            </div>
        </div>
        <div class="cal-week">${days.map((day) => {
            const open = openDay === day.key;
            const shown = open ? day.events : day.events.slice(0, WEEK_EVENT_LIMIT);
            const hiddenCount = day.events.length - WEEK_EVENT_LIMIT;
            return `<div class="cal-wday${day.isToday ? ' is-today' : ''}${day.isPast ? ' is-past' : ''}"${day.isToday ? ' aria-current="date"' : ''}>
                <div class="cal-wday-head"><b>${day.date.getDate()}</b><span>${escapeHtml(day.isToday ? t('today_short') : formatDate(day.date, { weekday: 'short' }))}</span></div>
                ${day.events.length ? shown.map(event => `<a class="cal-wev" href="${escapeHtml(detailsHref(event))}" title="${escapeHtml(event.showName)}">${thumb(event, 'xs')}<span class="cal-wev-text"><b>${escapeHtml(event.showName)}</b><span>${escapeHtml(episodeShort(event))}</span></span></a>`).join('') : ''}
                ${hiddenCount > 0 ? `<button type="button" class="cal-wmore" data-action="week-open" data-day="${day.key}" aria-expanded="${open}">${escapeHtml(open ? t('collapse') : t('week_more', { n: hiddenCount }))}</button>` : ''}
            </div>`;
        }).join('')}</div>
    </section>`;
}

function renderAgendaRow(event, days, reminders) {
    const id = reminderId(event);
    const on = reminders.has(id);
    const href = detailsHref(event);
    return `<div class="cal-aev">
        ${thumb(event, 'md')}
        <div class="cal-aev-info">
            ${href ? `<a class="cal-title-link" href="${escapeHtml(href)}">${escapeHtml(event.showName)}</a>` : `<b>${escapeHtml(event.showName)}</b>`}
            <span class="cal-aev-ep">${escapeHtml(event.isMovie ? t('movie') : episodeText(event))}</span>
            <div class="cal-labels">${renderLabels(event)}</div>
        </div>
        <span class="cal-when">${days > 1 ? escapeHtml(formatCountdown(days).text) : ''}</span>
        <button type="button" class="icon-btn icon-btn--sm icon-btn--outline cal-remind" data-action="remind" data-reminder="${escapeHtml(id)}" aria-pressed="${on}" title="${escapeHtml(on ? t('remind_on') : t('remind_off'))}" aria-label="${escapeHtml(`${on ? t('remind_on') : t('remind_off')}: ${event.showName}`)}">${icon(on ? 'BELL_FILLED' : 'BELL')}</button>
    </div>`;
}

export function renderAgenda(agenda, { days = AGENDA_STEP_DAYS, now = new Date(), reminders = new Set() } = {}) {
    let lastMonth = '';
    const groups = agenda.groups.map((group) => {
        const date = parseLocalDate(group.key);
        const left = getDaysUntil(group.key, now);
        const monthKey = group.key.slice(0, 7);
        const monthHead = monthKey !== lastMonth ? `<h3 class="cal-month-head">${escapeHtml(formatMonthTitle(monthKey))}</h3>` : '';
        lastMonth = monthKey;
        return `${monthHead}<div class="cal-aday">
            <div class="cal-aday-date"><b>${date.getDate()}</b><span>${escapeHtml(formatDate(date, { weekday: 'long' }))}</span>${left <= 1 ? `<span class="tag">${escapeHtml(formatCountdown(left).text)}</span>` : ''}</div>
            <div class="cal-aday-list">${group.events.map(event => renderAgendaRow(event, left, reminders)).join('')}</div>
        </div>`;
    }).join('');
    const tba = agenda.tba.length
        ? `<div class="cal-tba-block">
            <div class="section-header cal-section-head"><h3>${escapeHtml(t('tba_title'))}</h3><span class="cal-meta">${agenda.tba.length}</span></div>
            <div class="cal-tba">${agenda.tba.map(event => `<a class="cal-tba-item" href="${escapeHtml(detailsHref(event))}">${thumb(event, 'xs')}<b>${escapeHtml(event.showName)}</b><span>${escapeHtml(event.isMovie ? t('movie_lower') : t('season_only', { season: event.season }))}</span></a>`).join('')}</div>
        </div>`
        : '';
    return `<section class="cal-section" aria-labelledby="calAgendaTitle">
        <div class="section-header cal-section-head"><h2 id="calAgendaTitle">${escapeHtml(t('agenda_title'))}</h2><span class="cal-meta">${escapeHtml(t('agenda_meta', { n: days }))}</span></div>
        <div class="cal-agenda">${groups || `<div class="empty-state empty-state--sm"><p class="empty-state-text">${escapeHtml(t('agenda_empty'))}</p></div>`}</div>
        ${agenda.rest ? `<div class="cal-loadmore"><span>${escapeHtml(tn('agenda_rest', agenda.rest))}</span><button type="button" class="btn btn-sm" data-action="agenda-more">${escapeHtml(t('agenda_more'))}</button></div>` : ''}
        ${tba}
    </section>`;
}

export function renderMonthView(month, { offset = 0, selectedDay, events = [], now = new Date() } = {}) {
    const weekdays = Array.from({ length: 7 }, (_, index) => formatDate(new Date(2026, 10, 30 + index), { weekday: 'short' }));
    const dayEvents = events.filter(event => event.airDate === selectedDay);
    const selectedDate = parseLocalDate(selectedDay);
    const left = getDaysUntil(selectedDay, now);
    return `<section class="cal-section" aria-labelledby="calMonthTitle">
        <div class="section-header cal-section-head">
            <h2 id="calMonthTitle">${escapeHtml(formatMonthTitle(month.monthKey))}</h2>
            <div class="cal-section-tools">
                <button type="button" class="icon-btn icon-btn--sm icon-btn--outline" data-action="month-prev" aria-label="${escapeHtml(t('month_prev_label'))}"${offset <= 0 ? ' disabled' : ''}>${icon('CHEVRON_LEFT')}</button>
                <button type="button" class="icon-btn icon-btn--sm icon-btn--outline" data-action="month-next" aria-label="${escapeHtml(t('month_next_label'))}"${offset >= MONTHS_AHEAD ? ' disabled' : ''}>${icon('CHEVRON_RIGHT')}</button>
            </div>
        </div>
        <div class="cal-month">
            <div class="cal-mgrid">
                ${weekdays.map(day => `<span class="cal-mwd" aria-hidden="true">${escapeHtml(day)}</span>`).join('')}
                ${month.cells.map((cell) => {
                    const label = `${formatDate(cell.date, { day: 'numeric', month: 'long' })}: ${tn('titles', cell.titles.length)}`;
                    return `<button type="button" class="cal-mcell${cell.out ? ' is-out' : ''}${cell.isToday ? ' is-today' : ''}${cell.isPast ? ' is-past' : ''}${cell.key === selectedDay ? ' is-chosen' : ''}" data-action="select-day" data-day="${cell.key}" aria-pressed="${cell.key === selectedDay}" aria-label="${escapeHtml(label)}"${cell.out ? ' tabindex="-1"' : ''}>
                        <span class="cal-mcell-day"><b>${cell.date.getDate()}</b></span>
                        <span class="cal-mcell-stack">${cell.titles.slice(0, MONTH_POSTER_LIMIT).map(event => thumb(event, 'xs')).join('')}${cell.titles.length > MONTH_POSTER_LIMIT ? `<span class="cal-mcell-more">+${cell.titles.length - MONTH_POSTER_LIMIT}</span>` : ''}</span>
                    </button>`;
                }).join('')}
            </div>
            <aside class="panel cal-dayside" aria-live="polite">
                <h3>${escapeHtml(capitalize(formatDate(selectedDate, { weekday: 'long', day: 'numeric', month: 'long' })))}</h3>
                ${dayEvents.length
                    ? dayEvents.map(event => `<a class="cal-sev" href="${escapeHtml(detailsHref(event))}">${thumb(event, 'sm')}<span><b>${escapeHtml(event.showName)}</b><span>${escapeHtml(episodeText(event, { withName: false }))}${tagLabel(event.tag) ? ` · ${escapeHtml(tagLabel(event.tag).toLocaleLowerCase(dateLocale()))}` : ''}</span></span></a>`).join('')
                    : `<span class="cal-meta">${escapeHtml(t('day_empty'))}</span>`}
                <span class="cal-meta">${escapeHtml(capitalize(formatCountdown(left).text))}</span>
            </aside>
        </div>
    </section>`;
}

export function renderStatusLine(progress) {
    if (!progress || !progress.total || progress.done >= progress.total) return '';
    const percent = Math.round(progress.done / progress.total * 100);
    return `<div class="cal-status" role="status">
        <span class="cal-status-bar" aria-hidden="true"><i style="width:${percent}%"></i></span>
        <span>${escapeHtml(t('updating', { done: progress.done, total: progress.total }))}</span>
    </div>`;
}

function renderBlank(iconName, title, message, action) {
    return `<div class="empty-state cal-blank">
        <div class="empty-state-icon" aria-hidden="true">${globalThis.Icons?.[iconName] || ''}</div>
        <h2 class="empty-state-title">${escapeHtml(title)}</h2>
        <p class="empty-state-text">${escapeHtml(message)}</p>
        ${action || ''}
    </div>`;
}

export function renderEmptyState() {
    return renderBlank('CALENDAR', t('empty_title'), t('empty_message'),
        `<a class="btn btn-primary empty-state-btn" href="../bookmarks/bookmarks.html">${escapeHtml(t('empty_action'))}</a>`);
}

/** A signed-out visitor has no lists, so the page asks to sign in instead of saying the lists are empty. */
export function renderSignedOutState() {
    return renderBlank('USER', t('signed_out_title'), t('signed_out_message'),
        `<button type="button" class="btn btn-primary empty-state-btn" data-action="sign-in">${escapeHtml(t('sign_in'))}</button>`);
}

export function renderErrorState(message) {
    return `<div class="error-state cal-blank">
        <div class="error-state-icon" aria-hidden="true">${globalThis.Icons?.WARNING || ''}</div>
        <h2 class="error-state-title">${escapeHtml(t('error_title'))}</h2>
        <p class="error-state-text">${escapeHtml(message || t('error_fallback'))}</p>
        <button type="button" class="btn btn-primary error-state-btn" data-action="retry">${escapeHtml(t('retry'))}</button>
    </div>`;
}

export function renderSkeleton() {
    return `<div class="cal-loading" role="status" aria-label="${escapeHtml(t('loading_label'))}">
        <div class="cal-skeleton cal-skeleton--week"></div>
        <div class="cal-skeleton"></div>
        <div class="cal-skeleton"></div>
    </div>`;
}

export function subtitleText(count) {
    return tn('subtitle_count', count);
}
