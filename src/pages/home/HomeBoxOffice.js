/**
 * Home: «Сейчас в кино», the weekend's top six from The Numbers (BoxOfficeService).
 *
 * It starts once the page is idle, so it never competes with the catalogue rows, and the
 * section stays hidden until a chart is there (it sits below Films, so nothing above Films
 * moves). A card opens the film page when TMDB knows the film, otherwise the «Прокат» page
 * with that film marked.
 */
(() => {
    const COUNT = 6;

    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    const i18n = () => window.i18n;
    const text = (key, vars = {}) => Object.entries(vars).reduce(
        (value, [name, replacement]) => value.replaceAll(`{${name}}`, replacement),
        String(i18n()?.get?.(key) || key)
    );
    const localeTag = () => (i18n()?.currentLocale === 'en' ? 'en-US' : 'ru-RU');
    const number = (value, digits) => new Intl.NumberFormat(localeTag(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);

    function money(value) {
        if (!Number.isFinite(value)) return '—';
        if (value >= 1e9) return `$${number(value / 1e9, 2)} ${text('box_office.billion')}`;
        if (value >= 1e6) return `$${number(value / 1e6, 1)} ${text('box_office.million')}`;
        return `$${number(value, 0)}`;
    }

    function weekendDate(iso) {
        if (!iso) return '';
        const [year, month, day] = iso.split('-').map(Number);
        const date = new Intl.DateTimeFormat(localeTag(), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
        return text('home.box_office_weekend', { date });
    }

    function card(film, index, match) {
        const title = i18n()?.currentLocale !== 'en' && match?.title ? match.title : film.title;
        const href = match ? BoxOfficeService.filmPageUrl(film, match) : BoxOfficeService.pageUrl('now', film.slug);
        const poster = match?.posterPath
            ? `<img src="https://image.tmdb.org/t/p/w342${escapeHtml(match.posterPath)}" alt="" loading="lazy" decoding="async">`
            : '';
        return `<a class="box-office-card" role="listitem" href="${escapeHtml(href)}">
            <span class="box-office-card__poster">${poster}<span class="box-office-card__rank${index < 3 ? ' box-office-card__rank--top' : ''}">${film.rank ?? index + 1}</span></span>
            <span class="box-office-card__title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
            <span class="box-office-card__gross">${escapeHtml(money(film.gross))} <span>${escapeHtml(text('home.box_office_gross'))}</span></span>
        </a>`;
    }

    async function start() {
        const section = document.getElementById('box-office-section');
        const grid = document.getElementById('box-office-grid');
        const dateLabel = document.getElementById('box-office-date');
        if (!section || !grid || typeof BoxOfficeService !== 'function') return;
        try { await i18n()?.init?.(); } catch { /* the page's own language is fine */ }

        const service = new BoxOfficeService({ tmdbService: typeof TMDBService === 'function' ? new TMDBService() : null });
        let weekend;
        try {
            weekend = (await service.getWeekend()).data;
        } catch {
            return; // No chart, no section: Home stays as it was.
        }
        const films = weekend.films.slice(0, COUNT);
        if (!films.length) return;

        const matches = {};
        let frame = 0;
        const paint = () => {
            grid.innerHTML = films.map((film, index) => card(film, index, matches[film.slug])).join('');
            dateLabel.textContent = weekendDate(weekend.date);
            section.hidden = false;
        };
        const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(paint);
        };
        paint();
        service.matchFilms(films, { onMatch: (slug, match) => { matches[slug] = match; schedule(); } }).catch(() => {});
        i18n()?.onLocaleChange?.(schedule);
    }

    const begin = () => (typeof requestIdleCallback === 'function'
        ? requestIdleCallback(() => start(), { timeout: 3000 })
        : setTimeout(start, 1500));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
    else begin();
})();
