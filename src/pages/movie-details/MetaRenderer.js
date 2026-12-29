/**
 * Metadata formatting for the MovieDetails "About" tab: finance, release
 * status, studios, critic scores, vote counts, label text, and
 * localized country names.
 *
 * Strangler step (plan 2026-10-04, 6.6): methods moved verbatim and
 * installed onto MovieDetailsManager.prototype; they read page helpers
 * such as escapeHtml through `this`. The detailed card template itself
 * (createDetailedMovieCard) still lives in movie-details.js.
 *
 * Uses the global `i18n` that src/shared/i18n/I18n.js assigns to window.
 */

class MovieDetailsMetaRendererMethods {
    /**
     * «О фильме» / «О сериале»: who made it, when it came out, what critics say and what it earned.
     * The line under the title already has the year, the countries, the genres and the length. A group
     * whose rows are all hidden is not shown (CSS); the money comes later (updateFinanceSection).
     */
    renderAboutTab(movie, {
        isSeries = false, ageDisplayStr = '', tmdbRating = 0, tmdbVotes = 0, cast = [], crew = [],
        premiereRussiaStr = '', premiereWorldStr = '', premiereDigitalStr = ''
    } = {}) {
        // «keep»: a row whose value may come after the first paint (patchSeriesFacts).
        const row = (key, value, { item = '', valueClass = '', keep = false } = {}) => value || keep
            ? `<div class="meta-item${item ? ` ${item}` : ''}"${value ? '' : ' hidden'}><span class="meta-label">${this.metaLabel(`movie_details.meta.${key}`)}</span><span class="meta-value${valueClass ? ` ${valueClass}` : ''}">${value}</span></div>`
            : '';
        const text = value => this.escapeHtml(value || '');
        const people = (role, limit) => this.formatCrewCategory(crew, role, limit);
        const makers = [
            row('director', people('DIRECTOR', 3)),
            row('writer', people('WRITER', 4)),
            row(crew.filter(person => person?.role === 'PRODUCER').length > 1 ? 'producers' : 'producer', people('PRODUCER', 4)),
            row('cast', this.formatPeople(cast, 4, 'open-cast')),
            row('studios', this.renderProductionCompanies(movie.productionCompanies, { isSeries }), { item: 'meta-item--companies' }),
            this.renderSecondaryCrew([
                row('operator', people('CINEMATOGRAPHY', 3)),
                row('composer', people('COMPOSER', 3)),
                row('designer', people('DESIGNER', 3)),
                row('editor', people('EDITOR', 3))
            ])
        ];
        const release = [
            row('out_world', text(premiereWorldStr)),
            row('out_russia', text(premiereRussiaStr)),
            row('out_digital', text(premiereDigitalStr)),
            ...(isSeries ? [
                row('seasons', text(this.getSeriesCountLabel(movie)), { item: 'meta-item--seasons', keep: true }),
                row('last_episode', this.renderEpisodeDateValue(movie.lastEpisode, movie), { item: 'meta-item--last-episode', keep: true }),
                row('next_episode', this.renderEpisodeDateValue(movie.nextEpisode, movie), { item: 'meta-item--next-episode', keep: true })
            ] : []),
            row('age_rating', text(ageDisplayStr)),
            row('slogan', text(this.quoted(movie.slogan))),
            row('status', text(this.translateStatus(movie.status)), { item: 'meta-item-status', valueClass: `status-badge status-badge--${this.getStatusBadgeClass(movie.status)}` })
        ];
        const { international, russian } = movie.criticRatings || {};
        const ratings = [
            row('critics_world', this.renderCriticScore(international, Number(international?.rating) > 10), { item: 'meta-item--critics' }),
            row('critics_russia', this.renderCriticScore(russian, true), { item: 'meta-item--critics' }),
            row('tmdb', tmdbRating > 0 ? `<strong class="meta-score">${Utils.formatDecimal(tmdbRating, { least: 0 })}</strong>${this.renderVotes('movie_card.votes', tmdbVotes)}` : '', { item: 'meta-item--tmdb' })
        ];

        return `<div class="movie-detail-meta-grid">
                ${this.renderMetaGroup('makers', makers.join(''))}
                ${this.renderMetaGroup('release', release.join(''))}
                ${this.renderMetaGroup('ratings', ratings.join(''))}
                ${this.renderFinanceGroup(movie)}
                <p class="meta-empty">${this.escapeHtml(i18n.get('movie_details.meta.nothing_yet'))}</p>
            </div>`;
    }

    renderMetaGroup(id, body) {
        return body ? `
                <section class="meta-group" data-meta-group="${id}" aria-labelledby="metaGroup-${id}">
                    <div class="meta-group__head"><h3 class="meta-group__title" id="metaGroup-${id}">${this.escapeHtml(i18n.get(`movie_details.meta.group_${id}`))}</h3></div>
                    ${body}
                </section>` : '';
    }

    /** «2024 — сейчас» while it airs, «2024 — 2026» once it ended, or one year. */
    getSeriesYears(movie) {
        const start = Number(movie?.year) || 0;
        if (!start) return '';
        const status = String(movie?.status || '').trim().toLowerCase();
        if (status === 'returning series' || status === 'in production') return `${start} — ${i18n.get('movie_details.meta.years_now')}`;
        const end = new Date(movie?.lastEpisode?.airDate || '').getFullYear();
        return Number.isFinite(end) && end > start ? `${start} — ${end}` : String(start);
    }

    /** Seasons and episodes of a series, announced and out; specials are not counted. */
    getSeriesCounts(movie) {
        const list = (Array.isArray(movie?.seasons) && movie.seasons.length ? movie.seasons : movie?.seasonsInfo) || [];
        const regular = list.filter(season => Number(season?.number) > 0);
        const size = season => Number(season?.episodeCount ?? season?.episodesCount) || season?.episodes?.length || 0;
        const total = seasons => seasons.reduce((sum, season) => sum + size(season), 0);
        const released = this.getEpisodeReleaseHelpers?.()?.getReleasedSeasons?.(regular, { lastEpisode: movie?.lastEpisode, nextEpisode: movie?.nextEpisode });
        return { seasons: regular.length, episodes: total(regular), released: total(released || regular) };
    }

    countLabel(count, kind) {
        return i18n.plural(`movie_details.meta.${kind}s_count`, count);
    }

    /** «Сериал · 2 сезона» for the tag above the title. */
    getSeriesTypeLabel(movie, label) {
        const { seasons } = this.getSeriesCounts(movie);
        return seasons > 0 ? `${label} · ${this.countLabel(seasons, 'season')}` : label;
    }

    /** «2 сезона · 20 серий, вышло 16» */
    getSeriesCountLabel(movie) {
        const { seasons, episodes, released } = this.getSeriesCounts(movie);
        if (!seasons) return '';
        const out = released > 0 && released < episodes ? `, ${i18n.get('movie_details.meta.episodes_out').replace('{count}', released)}` : '';
        return this.countLabel(seasons, 'season') + (episodes ? ` · ${this.countLabel(episodes, 'episode')}${out}` : '');
    }

    /** «S2E6 · 17 декабря 2026»; nothing for an announcement of a series that has ended. */
    renderEpisodeDateValue(episode, movie = null) {
        const season = Number(episode?.seasonNumber);
        const number = Number(episode?.episodeNumber);
        if (!Number.isInteger(season) || !Number.isInteger(number)) return '';
        const ended = ['ended', 'canceled', 'cancelled', 'completed'].includes(String(movie?.status || '').trim().toLowerCase());
        if (ended && episode === movie?.nextEpisode) return '';
        const date = i18n.formatDate(episode.airDate);
        return this.escapeHtml(`${this.getEpisodeCode(season, number)}${date ? ` · ${date}` : ''}`);
    }

    /** A slogan or a company in the quotes of the interface's language. */
    quoted(text) {
        return text ? i18n.get('movie_details.meta.quoted').replace('{text}', () => text) : '';
    }

    /** The main facts in one line under the title: «О фильме» does not repeat them. */
    renderHeroFacts(movie, { isSeries = false, localizedCountries = '', localizedGenres = '', age = '', duration = 0 } = {}) {
        const length = duration ? this.formatDurationLabel(duration) : '';
        const facts = [
            isSeries ? this.getSeriesYears(movie) : String(movie.year || ''),
            localizedCountries,
            localizedGenres,
            isSeries && length ? i18n.get('movie_details.meta.episode_length_fact').replace('{time}', length) : length,
            age
        ].filter(Boolean);
        return facts.length ? `<p class="movie-detail-facts">${facts.map(fact => `<span>${this.escapeHtml(fact)}</span>`).join('')}</p>` : '';
    }

    /** The description stands right under the title; a long one is cut after its first lines. */
    renderLead(description, isSeries) {
        const paragraphs = String(description || '').split(/\n+/).map(text => text.trim()).filter(Boolean);
        if (!paragraphs.length) return '';
        return `<section class="movie-detail-lead${isSeries ? ' movie-detail-lead--series' : ''}" aria-label="${this.escapeHtml(i18n.get('movie_details.description'))}">${
            Utils.foldHtml(paragraphs.map(text => `<p>${this.escapeHtml(text)}</p>`).join(''))}</section>`;
    }

    /** «Вся съёмочная группа»: the quieter professions behind a full-width row button. */
    renderSecondaryCrew(rows) {
        const body = rows.filter(Boolean).join('');
        if (!body) return '';
        let expanded = false;
        try {
            expanded = localStorage.getItem('movie_details_crew_expanded') === 'true';
        } catch {
            // Safe fallback if localStorage is restricted
        }
        return `
            <div class="meta-item meta-item--secondary-crew">
                ${this.renderMetaToggle('toggle-crew', 'metaSecondaryCrew', this.metaLabel('movie_details.meta.crew'), expanded)}
                <div class="meta-secondary-crew" id="metaSecondaryCrew"${expanded ? '' : ' hidden'}>${body}</div>
            </div>`;
    }

    renderMetaToggle(action, regionId, label, isOpen) {
        return `<button type="button" class="meta-toggle-btn" data-action="${action}" aria-expanded="${isOpen}" aria-controls="${regionId}">${label}${globalThis.Icons?.CHEVRON_DOWN || ''}</button>`;
    }

    /** «Деньги»: the sums Kinopoisk knows and the film's place in «Прокат»; '' when nothing is known. */
    renderFinanceGroup(movie) {
        const money = Utils.formatMoney;
        const plate = [
            ['budget', movie?.budget],
            ['world', movie?.fees?.world],
            ['usa', movie?.fees?.usa],
            ['russia', movie?.fees?.russia]
        ].filter(([, sum]) => money(sum)).map(([key, sum]) =>
            `<div title="${money(sum)}"><dt>${this.escapeHtml(this.metaLabel(`movie_details.meta.finance_${key}`))}</dt><dd>${money(sum, { short: true })}</dd></div>`).join('');
        return this.renderMetaGroup('finance', `${plate && `<dl class="meta-money">${plate}</dl>`}${this.renderBoxOfficePlace(movie?.boxOfficePlace)}`);
    }

    /**
     * «№2 в мире среди новинок проката · Весь прокат», or the film's place in the all-time
     * records; the link opens «Прокат» with this film marked.
     */
    renderBoxOfficePlace(place) {
        if (!place || typeof BoxOfficeService !== 'function' || !Number.isFinite(Number(place.rank))) return '';
        const isNow = place.kind === 'now';
        const label = i18n.get(`box_office.${isNow ? 'place_now' : 'place_records'}`).replace('{rank}', Number(place.rank));
        const href = BoxOfficeService.pageUrl(place.kind, place.id);
        return `<div class="meta-finance-place">
            <span class="meta-finance-place__text">${this.escapeHtml(label)}</span>
            <a class="meta-finance-place__link" href="${this.escapeHtml(href)}">${this.escapeHtml(i18n.get(`box_office.${isNow ? 'open_chart' : 'open_records'}`))}</a>
        </div>`;
    }

    /** How far a title is; '' for a film that is simply out, which its dates already say. */
    translateStatus(status) {
        const key = {
            rumored: 'rumored', planned: 'planned', 'in production': 'in_production', 'post production': 'post_production',
            'returning series': 'returning', ended: 'ended', canceled: 'canceled', cancelled: 'canceled', pilot: 'pilot'
        }[String(status || '').trim().toLowerCase()];
        return key ? i18n.get(`movie_details.status.${key}`) : '';
    }

    getStatusBadgeClass(status) {
        if (!status || typeof status !== 'string') return 'default';
        const s = status.trim().toLowerCase();
        if (s === 'in production' || s === 'post production' || s === 'planned') return 'upcoming';
        if (s === 'returning series') return 'ongoing';
        if (s === 'ended' || s === 'canceled' || s === 'cancelled') return 'ended';
        return 'default';
    }

    /**
     * The «Студии» row. A studio with a TMDB ID links to its studio page (series open on the series tab);
     * one without (a title known only from Kinopoisk) stays a name. The ones that do not fit are opened
     * in place by «и ещё N» (`toggleProductionCompanies`).
     * @param {Array<{tmdbId?: number, name: string}>} companies
     * @param {{ isSeries?: boolean }} [options]
     */
    renderProductionCompanies(companies, { isSeries = false } = {}) {
        const known = (Array.isArray(companies) ? companies : []).filter(company => typeof company?.name === 'string' && company.name.trim());
        const limit = known.length > 5 ? 4 : 5;
        const rest = known.length - limit;
        return known.map(({ tmdbId, name }, index) => {
            const id = Number(tmdbId);
            const studio = this.escapeHtml(name.trim());
            return `<span class="production-company"${index < limit ? '' : ' data-extra hidden'}>${index ? ', ' : ''}${Number.isSafeInteger(id) && id > 0
                ? `<a class="crew-link" href="../studio/studio.html?id=${id}${isSeries ? '&amp;media=tv' : ''}">${studio}</a>` : studio}</span>`;
        }).join('') + (rest > 0 ? ` <button type="button" class="crew-link" data-action="toggle-production-companies" data-rest="${rest}" aria-expanded="false">${this.restLabel(rest)}</button>` : '');
    }

    toggleProductionCompanies(button) {
        const isOpen = button.getAttribute('aria-expanded') !== 'true';
        for (const studio of button.parentElement.querySelectorAll('[data-extra]')) studio.hidden = !isOpen;
        button.setAttribute('aria-expanded', String(isOpen));
        button.textContent = isOpen ? i18n.get('app.read_less') : this.restLabel(button.dataset.rest);
    }

    /** «и ещё 18» after the names that are shown */
    restLabel(count) {
        return this.escapeHtml(i18n.get('movie_details.meta.and_more').replace('{count}', count));
    }

    /** «7,4 из 10 · 186 рецензий»; Russian critics have a share of good reviews instead of an average. */
    renderCriticScore(critics, isShare) {
        if (!(Number(critics?.rating) > 0)) return '';
        const score = Utils.formatDecimal(critics.rating, { least: 0 });
        return i18n.get(`movie_details.meta.${isShare ? 'critics_positive' : 'critics_of_ten'}`)
            .replace(/\{score\}%?/, mark => `<strong class="meta-score">${mark.replace('{score}', score)}</strong>`)
            + this.renderVotes('movie_details.meta.reviews_count', critics.votes);
    }

    renderVotes(key, count) {
        return Number(count) > 0 ? `&nbsp;<span class="meta-votes">·</span> <span class="meta-votes">${i18n.plural(key, Number(count), true)}</span>` : '';
    }

    // Utility Methods
    formatVotes(num) {
        if (!num) return '0';
        return Utils.formatCompactNumber(num, i18n?.currentLocale);
    }

    metaLabel(key) {
        return String(i18n.get(key) || '').replace(/\s*:\s*$/, '');
    }

    // TMDB stores production countries as English names. Resolve them to a
    // region code once, then let Intl provide the page-language name.
    localizeCountryName(name) {
        const englishName = String(name || '').trim();
        if (!englishName || typeof Intl?.DisplayNames !== 'function') return englishName;
        if (!this.countryCodeIndex) {
            const index = new Map();
            try {
                const english = new Intl.DisplayNames(['en'], { type: 'region' });
                for (let first = 65; first <= 90; first += 1) {
                    for (let second = 65; second <= 90; second += 1) {
                        const code = String.fromCharCode(first, second);
                        const regionName = english.of(code);
                        if (regionName && regionName !== code) index.set(regionName.toLowerCase(), code);
                    }
                }
            } catch {
                // Region names are optional; unknown names are shown as-is.
            }
            [
                ['united states of america', 'US'],
                ['czech republic', 'CZ'],
                ['hong kong', 'HK'],
                ['macao', 'MO'],
                ['macedonia', 'MK'],
                ['north macedonia', 'MK'],
                ['korea', 'KR'],
                ['republic of korea', 'KR'],
                ['russian federation', 'RU'],
                ['turkey', 'TR'],
                ['ivory coast', 'CI'],
                ['palestinian territory', 'PS'],
                ['taiwan', 'TW']
            ].forEach(([alias, code]) => index.set(alias, code));
            this.countryCodeIndex = index;
        }
        const code = this.countryCodeIndex.get(englishName.toLowerCase());
        if (!code) return englishName;
        try {
            const locale = i18n?.currentLocale === 'en' ? 'en' : 'ru';
            const localized = new Intl.DisplayNames([locale], { type: 'region' }).of(code);
            if (!localized) return englishName;
            return locale === 'ru' ? localized.charAt(0).toUpperCase() + localized.slice(1) : localized;
        } catch {
            return englishName;
        }
    }
}

function installMovieDetailsMetaRenderer(targetClass) {
    const source = MovieDetailsMetaRendererMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

if (typeof window !== 'undefined') {
    window.MovieDetailsMetaRendererMethods = MovieDetailsMetaRendererMethods;
    window.installMovieDetailsMetaRenderer = installMovieDetailsMetaRenderer;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsMetaRendererMethods, installMovieDetailsMetaRenderer };
}
