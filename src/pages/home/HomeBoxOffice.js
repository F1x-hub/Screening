/**
 * Home: «Сейчас в кино», the six films of the last two months with the highest worldwide gross
 * (BoxOfficeService).
 *
 * A list panel at the bottom of the page, beside «Выбор сообщества». It starts once the
 * page is idle, so it never competes with the catalogue rows, and stays hidden until a chart
 * is there. A row opens the film page.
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

    function row(film) {
        const title = i18n()?.currentLocale === 'en' ? film.title : film.titleRu;
        const poster = film.posterPath && `https://image.tmdb.org/t/p/w92${film.posterPath}`;
        return `<li><a class="home-list__item" href="${escapeHtml(BoxOfficeService.filmPageUrl(film))}">
            <span class="home-list__rank">${film.rank}</span>
            ${Utils.posterHtml(poster, 36, 'home-list__thumb')}
            <span class="home-list__text"><span class="home-list__title" title="${escapeHtml(title)}">${escapeHtml(title)}</span></span>
            <span class="home-list__value">${escapeHtml(money(film.worldwide))}</span>
        </a></li>`;
    }

    async function start() {
        const section = document.getElementById('box-office-section');
        const grid = document.getElementById('box-office-grid');
        const dateLabel = document.getElementById('box-office-date');
        if (!section || !grid || typeof BoxOfficeService !== 'function') return;
        try { await i18n()?.init?.(); } catch { /* the page's own language is fine */ }

        const service = new BoxOfficeService({ tmdbService: typeof TMDBService === 'function' ? new TMDBService() : null });
        let films;
        try {
            films = (await service.getChart('now')).data.slice(0, COUNT);
        } catch {
            return; // No chart, no section: Home stays as it was.
        }
        const paint = () => {
            grid.innerHTML = films.map(row).join('');
            dateLabel.textContent = text('home.box_office_note');
            section.hidden = false;
        };
        paint();
        i18n()?.onLocaleChange?.(paint);
    }

    const begin = () => (typeof requestIdleCallback === 'function'
        ? requestIdleCallback(() => start(), { timeout: 3000 })
        : setTimeout(start, 1500));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
    else begin();
})();
