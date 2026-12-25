/**
 * Metadata formatting for the MovieDetails "About" tab: finance and The
 * Numbers chart, release status, studios, critic scores, vote counts,
 * label text, and localized country names.
 *
 * Strangler step (plan 2026-10-04, 6.6): methods moved verbatim and
 * installed onto MovieDetailsManager.prototype; they read page helpers
 * such as escapeHtml through `this`. The detailed card template itself
 * (createDetailedMovieCard) still lives in movie-details.js.
 *
 * Uses the global `i18n` that src/shared/i18n/I18n.js assigns to window.
 */

class MovieDetailsMetaRendererMethods {
    renderTheNumbersChart(movie, { inline = false } = {}) {
        const points = movie?.boxOffice?.chart?.points;
        if (!Array.isArray(points) || points.length < 2) return '';

        // Drawn at the size it is shown: a wide drawing shrunk into a phone has unreadable labels.
        const width = window.innerWidth <= 480 ? 340 : 720;
        const height = 320;
        const padding = { top: 24, right: 18, bottom: 44, left: width < 720 ? 76 : 88 };
        const plotWidth = width - padding.left - padding.right;
        const plotHeight = height - padding.top - padding.bottom;
        const numericValues = points.flatMap(point => [
            point.cumulative,
            point.band?.bottom10,
            point.band?.median,
            point.band?.top10
        ].filter(value => Number.isFinite(Number(value)) && Number(value) >= 0));
        const topValue = Math.max(...numericValues, 0);
        if (!Number.isFinite(topValue) || topValue <= 0) return '';
        // Round numbers on the scale: 0, 20, 40, 60 rather than quarters of the largest sum.
        const power = 10 ** Math.floor(Math.log10(topValue / 4));
        const tickStep = [1, 2, 2.5, 5, 10].find(step => step * power * 4 >= topValue) * power;
        const tickCount = Math.ceil(topValue / tickStep);
        const maxValue = tickStep * tickCount;

        const hasAmount = value => Number.isFinite(Number(value)) && Number(value) >= 0;
        const xAt = index => padding.left + (index / Math.max(points.length - 1, 1)) * plotWidth;
        const yAt = value => padding.top + plotHeight - (Number(value) / maxValue) * plotHeight;
        const pathFor = getter => {
            let path = '';
            let open = false;
            points.forEach((point, index) => {
                const value = getter(point);
                if (!hasAmount(value)) {
                    open = false;
                    return;
                }
                path += `${open ? 'L' : 'M'}${xAt(index).toFixed(2)},${yAt(value).toFixed(2)} `;
                open = true;
            });
            return path.trim();
        };
        const bandPaths = [];
        let bandSegment = [];
        const flushBand = () => {
            if (bandSegment.length >= 2) {
                const upper = bandSegment.map(point => `${xAt(point.index).toFixed(2)},${yAt(point.top).toFixed(2)}`);
                const lower = bandSegment.slice().reverse().map(point => `${xAt(point.index).toFixed(2)},${yAt(point.bottom).toFixed(2)}`);
                bandPaths.push(`M${upper.join(' L')} L${lower.join(' L')} Z`);
            }
            bandSegment = [];
        };
        points.forEach((point, index) => {
            if (hasAmount(point.band?.top10) && hasAmount(point.band?.bottom10)) {
                bandSegment.push({ index, top: point.band.top10, bottom: point.band.bottom10 });
            } else {
                flushBand();
            }
        });
        flushBand();

        const yTicks = Array.from({ length: tickCount + 1 }, (_, index) => {
            const value = tickStep * index;
            const y = yAt(value);
            return `
                <line class="the-numbers-chart__gridline" x1="${padding.left}" y1="${y.toFixed(2)}" x2="${(width - padding.right).toFixed(2)}" y2="${y.toFixed(2)}"></line>
                <text class="the-numbers-chart__axis-label" x="${padding.left - 12}" y="${(y + 4.5).toFixed(2)}" text-anchor="end">${this.escapeHtml(Utils.formatMoney(value, { short: true }) || '$0')}</text>`;
        }).join('');

        const tickIndexes = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])];
        const xTicks = tickIndexes.map((index, place) => {
            const anchor = index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle';
            // The year is written once, at the last date it holds for.
            const nextDate = points[tickIndexes[place + 1]]?.date;
            const year = nextDate?.slice(0, 4) === points[index].date.slice(0, 4) ? 'never' : 'always';
            return `<text class="the-numbers-chart__axis-label" x="${xAt(index).toFixed(2)}" y="${height - 14}" text-anchor="${anchor}">${this.escapeHtml(i18n.formatDate(points[index].date, { month: 'short', year }))}</text>`;
        }).join('');

        const pointTooltips = points.map((point, index) => hasAmount(point.cumulative) ? `
            <circle class="the-numbers-chart__point-hit-area" cx="${xAt(index).toFixed(2)}" cy="${yAt(point.cumulative).toFixed(2)}" r="8" tabindex="0"
                data-chart-index="${index}"
                data-chart-date="${this.escapeHtml(i18n.formatDate(point.date))}"
                data-chart-cume="${point.cumulative}"
                data-chart-median="${hasAmount(point.band?.median) ? point.band.median : ''}"
                data-chart-bottom10="${hasAmount(point.band?.bottom10) ? point.band.bottom10 : ''}"
                data-chart-top10="${hasAmount(point.band?.top10) ? point.band.top10 : ''}"
                aria-label="${this.escapeHtml(`${i18n.formatDate(point.date)}: ${Utils.formatMoney(point.cumulative) || '$0'}`)}"></circle>
            <circle class="the-numbers-chart__data-point${index === points.length - 1 ? ' the-numbers-chart__data-point--current' : ''}" cx="${xAt(index).toFixed(2)}" cy="${yAt(point.cumulative).toFixed(2)}" r="${index === points.length - 1 ? '4' : '3'}"></circle>` : '').join('');
        const medianPointMarkup = points.map((point, index) => hasAmount(point.band?.median)
            ? `<circle class="the-numbers-chart__median-point" data-chart-index="${index}" cx="${xAt(index).toFixed(2)}" cy="${yAt(point.band.median).toFixed(2)}" r="2.5"></circle>`
            : '').join('');
        const activePointMarkup = `
                            <g class="the-numbers-chart__active-points" aria-hidden="true" style="display:none">
                                <line class="the-numbers-chart__crosshair" x1="0" y1="${padding.top}" x2="0" y2="${padding.top + plotHeight}"></line>
                                <circle class="the-numbers-chart__active-point the-numbers-chart__active-point--cume" cx="0" cy="0" r="5"></circle>
                                <circle class="the-numbers-chart__active-point the-numbers-chart__active-point--median" cx="0" cy="0" r="4"></circle>
                            </g>`;
        const sourceUrl = this.escapeHtml(movie?.boxOffice?.sourceUrl || '');
        const label = key => this.escapeHtml(i18n.get(`movie_details.chart.${key}`));
        const chartClass = inline ? 'the-numbers-chart the-numbers-chart--inline' : 'the-numbers-chart';

        return `
            <details class="${chartClass}">
                <summary class="the-numbers-chart__summary">
                    <span class="the-numbers-chart__title">${label('title')}</span>
                    <span class="the-numbers-chart__summary-meta">${label('note')}</span>
                    <span class="the-numbers-chart__chevron" aria-hidden="true"><svg data-icon="CHEVRON_DOWN" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 7.5L10 12.5L15 7.5"/></svg></span>
                </summary>
                <div class="the-numbers-chart__content">
                    <div class="the-numbers-chart__legend" role="group" aria-label="${label('legend')}">
                        <span><i class="the-numbers-chart__legend-line the-numbers-chart__legend-line--cume"></i>${label('film')}</span>
                        <span><i class="the-numbers-chart__legend-line the-numbers-chart__legend-line--median"></i>${label('median')}</span>
                        <span><i class="the-numbers-chart__legend-band"></i>${label('band')}</span>
                    </div>
                    <div class="the-numbers-chart__viewport" data-chart-view-width="${width}" data-chart-plot-left="${padding.left}" data-chart-plot-width="${plotWidth}" data-chart-point-count="${points.length}">
                        <svg class="the-numbers-chart__svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label('title')}. ${label('note')}">
                            ${yTicks}
                            <path class="the-numbers-chart__band" d="${bandPaths.join(' ')}"></path>
                            <path class="the-numbers-chart__median" d="${pathFor(point => point.band?.median)}"></path>
                            <path class="the-numbers-chart__cume" d="${pathFor(point => point.cumulative)}"></path>
                            ${medianPointMarkup}
                            ${pointTooltips}
                            ${activePointMarkup}
                            ${xTicks}
                        </svg>
                        <div class="the-numbers-chart__tooltip" role="tooltip" hidden></div>
                    </div>
                    <div class="the-numbers-chart__footer">
                        <span>${label('data')}</span>
                        ${sourceUrl ? `<a href="${sourceUrl}" target="_blank" rel="noopener noreferrer">${this.escapeHtml(i18n.get('movie_details.meta.finance_source'))}</a>` : ''}
                    </div>
                </div>
            </details>`;
    }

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

    renderMetaGroup(id, body, action = '') {
        return body ? `
                <section class="meta-group" data-meta-group="${id}" aria-labelledby="metaGroup-${id}">
                    <div class="meta-group__head"><h3 class="meta-group__title" id="metaGroup-${id}">${this.escapeHtml(i18n.get(`movie_details.meta.group_${id}`))}</h3>${action}</div>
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

    /** «Деньги»: the main sums on a plate, everything else behind «Подробнее о деньгах»; '' when nothing is known. */
    renderFinanceGroup(movie, { isOpen = false } = {}) {
        const label = key => this.escapeHtml(this.metaLabel(`movie_details.meta.finance_${key}`));
        const money = Utils.formatMoney;
        const boxOffice = movie?.boxOffice;
        const theatrical = boxOffice?.theatrical || {};
        const discs = boxOffice?.physicalMedia || {};
        const worldwide = money(theatrical.worldwide);
        const domestic = money(theatrical.domestic);
        const discSales = item => {
            const amount = money(item?.amount);
            return amount && item.estimated ? `${amount} <span class="meta-finance-estimated">${label('estimate')}</span>` : amount;
        };
        const rows = list => list.filter(([, amount]) => amount).map(([name, amount]) => `
            <div class="meta-finance-row"><span class="meta-finance-tag">${name}</span><span class="meta-finance-val">${amount}</span></div>
        `).join('');

        // Kinopoisk tells what The Numbers does not.
        const kinopoiskRows = rows([
            [label('budget'), money(movie?.budget)],
            [label('world'), worldwide ? '' : money(movie?.fees?.world)],
            [label('usa'), domestic ? '' : money(movie?.fees?.usa)],
            [label('russia'), money(movie?.fees?.russia)]
        ]);
        const cinemaRows = rows([
            [label('domestic'), domestic],
            [label('international'), money(theatrical.international)],
            [label('world'), worldwide]
        ]);
        const discRows = rows([
            ['DVD', discSales(discs.dvdSales)],
            ['Blu-ray', discSales(discs.bluRaySales)],
            [label('total'), discSales(discs.total)]
        ]);
        const chartHtml = this.renderTheNumbersChart(movie, { inline: true });
        const hasMore = Boolean(cinemaRows || discRows || chartHtml);

        const plate = [
            ['budget', movie?.budget],
            ['world', worldwide ? theatrical.worldwide : movie?.fees?.world],
            domestic ? ['domestic', theatrical.domestic] : ['usa', movie?.fees?.usa],
            ['russia', movie?.fees?.russia]
        ].filter(([, sum]) => money(sum)).map(([key, sum]) =>
            `<div title="${money(sum)}"><dt>${label(key)}</dt><dd>${money(sum, { short: true })}</dd></div>`).join('');

        const isStale = boxOffice?.status === 'stale';
        const updatedAt = i18n.formatRelativeTime(boxOffice?.fetchedAt);
        const source = [
            isStale ? label('stale') : updatedAt && label('updated').replace('{when}', this.escapeHtml(updatedAt)),
            boxOffice?.sourceUrl && `<a href="${this.escapeHtml(boxOffice.sourceUrl)}" target="_blank" rel="noopener noreferrer">${label('source')}</a>`
        ].filter(Boolean).join(' · ');
        const group = (title, body) => body ? `
                        <div class="meta-finance-subgroup">
                            <span class="meta-finance-heading">${title}</span>
                            ${body}
                        </div>` : '';

        return this.renderMetaGroup('finance', `${plate && `<dl class="meta-money">${plate}</dl>`}${this.renderBoxOfficePlace(movie?.boxOfficePlace)}${hasMore ? `
                    <div class="meta-finance-group" id="metaFinanceMore"${isOpen ? '' : ' hidden'}>
                        <div class="meta-finance-groups">${group(label('cinema'), cinemaRows)}${group(this.escapeHtml(i18n.get('movie_card.kinopoisk')), kinopoiskRows)}${group(label('discs'), discRows)}
                        </div>
                        ${source ? `<div class="meta-finance-source${isStale ? ' meta-finance-source--stale' : ''}">${source}</div>` : ''}
                        ${chartHtml}
                    </div>` : ''}`, hasMore ? this.renderMetaToggle('toggle-finance', 'metaFinanceMore', label('more'), isOpen) : '');
    }

    /**
     * «№2 в прокате США и Канады · уикенд 20 ноября · Весь прокат», or the film's place in the
     * all-time worldwide records; the link opens «Прокат» with this film marked.
     */
    renderBoxOfficePlace(place) {
        if (!place || typeof BoxOfficeService !== 'function' || !Number.isFinite(Number(place.rank))) return '';
        const get = (key, vars = {}) => Object.entries(vars).reduce(
            (text, [name, value]) => text.replaceAll(`{${name}}`, value),
            String(i18n.get(`box_office.${key}`) || '')
        );
        const weekend = place.kind === 'weekend';
        let note = '';
        if (weekend && place.date) {
            note = ` · ${this.escapeHtml(get('place_weekend_note', { date: i18n.formatDate(place.date, { year: 'other' }) }))}`;
        }
        const label = get(weekend ? 'place_weekend' : 'place_records', { rank: Number(place.rank) });
        const href = BoxOfficeService.pageUrl(weekend ? 'now' : 'records', place.slug);
        return `<div class="meta-finance-place">
            <span class="meta-finance-place__text">${this.escapeHtml(label)}${note}</span>
            <a class="meta-finance-place__link" href="${this.escapeHtml(href)}">${this.escapeHtml(get(weekend ? 'open_chart' : 'open_records'))}</a>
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

    // The Numbers chart: the hover tooltip that follows the pointer over the chart.
    setupTheNumbersChartTooltip() {
        if (this._theNumbersChartTooltipEventsSetup) return;
        this._theNumbersChartTooltipEventsSetup = true;

        document.addEventListener('mousemove', event => {
            const viewport = event.target?.closest?.('.the-numbers-chart__viewport');
            if (viewport) this.showTheNumbersChartTooltipAtX(viewport, event.clientX);
        }, true);

        document.addEventListener('mouseout', event => {
            const viewport = event.target?.closest?.('.the-numbers-chart__viewport');
            const relatedViewport = event.relatedTarget?.closest?.('.the-numbers-chart__viewport');
            if (viewport && viewport !== relatedViewport) this.hideTheNumbersChartTooltip();
        }, true);

        document.addEventListener('focusin', event => {
            const point = event.target?.closest?.('.the-numbers-chart__point-hit-area');
            const viewport = point?.closest?.('.the-numbers-chart__viewport');
            const index = Number(point?.dataset?.chartIndex);
            if (viewport && Number.isInteger(index)) this.showTheNumbersChartTooltipAtIndex(viewport, index);
        });

        document.addEventListener('focusout', event => {
            if (event.target?.closest?.('.the-numbers-chart__point-hit-area')) {
                this.hideTheNumbersChartTooltip();
            }
        });
    }

    getTheNumbersChartIndexAtX(viewport, clientX) {
        const svg = viewport?.querySelector?.('.the-numbers-chart__svg');
        const svgRect = svg?.getBoundingClientRect?.();
        const metadata = viewport?.dataset || {};
        const viewBoxWidth = Number(metadata.chartViewWidth);
        const plotLeft = Number(metadata.chartPlotLeft);
        const plotWidth = Number(metadata.chartPlotWidth);
        const pointCount = Number(metadata.chartPointCount);
        if (!svgRect?.width || !Number.isFinite(clientX) || !Number.isFinite(viewBoxWidth)
            || !Number.isFinite(plotLeft) || !Number.isFinite(plotWidth) || !Number.isInteger(pointCount)
            || pointCount < 2) return null;

        const viewX = ((clientX - svgRect.left) / svgRect.width) * viewBoxWidth;
        const normalizedX = Math.max(0, Math.min(1, (viewX - plotLeft) / plotWidth));
        return Math.round(normalizedX * (pointCount - 1));
    }

    showTheNumbersChartTooltipAtX(viewport, clientX) {
        const index = this.getTheNumbersChartIndexAtX(viewport, clientX);
        if (index !== null) this.showTheNumbersChartTooltipAtIndex(viewport, index);
    }

    showTheNumbersChartTooltipAtIndex(viewport, index) {
        const point = viewport?.querySelector?.(`.the-numbers-chart__point-hit-area[data-chart-index="${index}"]`);
        const chart = viewport?.closest?.('.the-numbers-chart');
        const tooltip = chart?.querySelector('.the-numbers-chart__tooltip');
        if (!point || !tooltip) return;

        if (this._theNumbersChartTooltipViewport !== viewport) this.hideTheNumbersChartTooltip();
        const samePoint = this._theNumbersChartTooltipPoint === point;
        this.updateTheNumbersChartHover(viewport, index, point);
        this._theNumbersChartTooltipViewport = viewport;
        this._theNumbersChartTooltipPoint = point;
        if (samePoint) {
            this.positionTheNumbersChartTooltip(point);
            return;
        }

        const rows = [
            ['film', point.dataset.chartCume, 'cume'],
            ['median_short', point.dataset.chartMedian, 'median'],
            ['band_from', point.dataset.chartBottom10, 'bottom'],
            ['band_to', point.dataset.chartTop10, 'top']
        ].filter(([, value]) => value !== undefined && value !== '');

        tooltip.innerHTML = `
            <div class="the-numbers-chart__tooltip-date">${this.escapeHtml(point.dataset.chartDate || '')}</div>
            ${rows.map(([key, value, tone]) => `
                <div class="the-numbers-chart__tooltip-row">
                    <span class="the-numbers-chart__tooltip-swatch the-numbers-chart__tooltip-swatch--${tone}" aria-hidden="true"></span>
                    <span class="the-numbers-chart__tooltip-label">${this.escapeHtml(i18n.get(`movie_details.chart.${key}`))}</span>
                    <strong>${Utils.formatMoney(value) || '$0'}</strong>
                </div>
            `).join('')}`;
        tooltip.hidden = false;
        tooltip.classList.add('is-visible');
        this.positionTheNumbersChartTooltip(point);
    }

    updateTheNumbersChartHover(viewport, index, point) {
        const svg = viewport?.querySelector?.('.the-numbers-chart__svg');
        const activeGroup = svg?.querySelector?.('.the-numbers-chart__active-points');
        const activeCume = activeGroup?.querySelector?.('.the-numbers-chart__active-point--cume');
        const activeMedian = activeGroup?.querySelector?.('.the-numbers-chart__active-point--median');
        const crosshair = activeGroup?.querySelector?.('.the-numbers-chart__crosshair');
        if (!svg || !activeGroup || !activeCume || !activeMedian || !crosshair) return;

        const cumeX = point.getAttribute('cx');
        const cumeY = point.getAttribute('cy');
        const medianPoint = svg.querySelector(`.the-numbers-chart__median-point[data-chart-index="${index}"]`);
        const medianX = medianPoint?.getAttribute('cx');
        const medianY = medianPoint?.getAttribute('cy');
        if (!cumeX || !cumeY) return;

        crosshair.setAttribute('x1', cumeX);
        crosshair.setAttribute('x2', cumeX);
        activeCume.setAttribute('cx', cumeX);
        activeCume.setAttribute('cy', cumeY);
        activeCume.style.display = '';
        if (medianX && medianY) {
            activeMedian.setAttribute('cx', medianX);
            activeMedian.setAttribute('cy', medianY);
            activeMedian.style.display = '';
        } else {
            activeMedian.style.display = 'none';
        }
        activeGroup.style.display = '';
    }

    positionTheNumbersChartTooltip(point) {
        const chart = point?.closest?.('.the-numbers-chart');
        const tooltip = chart?.querySelector('.the-numbers-chart__tooltip');
        const viewport = point?.closest?.('.the-numbers-chart__viewport');
        if (!tooltip || !viewport || tooltip.hidden) return;

        const viewportRect = viewport.getBoundingClientRect();
        const pointRect = point.getBoundingClientRect();
        const clientX = pointRect.left + pointRect.width / 2;
        const clientY = pointRect.top + pointRect.height / 2;
        const gap = 12;
        let left = clientX - viewportRect.left + gap;
        let top = clientY - viewportRect.top - tooltip.offsetHeight - gap;

        if (left + tooltip.offsetWidth > viewportRect.width - 8) {
            left = clientX - viewportRect.left - tooltip.offsetWidth - gap;
        }
        if (left < 8) left = 8;
        if (top < 8) top = clientY - viewportRect.top + gap;
        if (top + tooltip.offsetHeight > viewportRect.height - 8) {
            top = Math.max(8, viewportRect.height - tooltip.offsetHeight - 8);
        }

        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${top}px`;
    }

    hideTheNumbersChartTooltip() {
        const point = this._theNumbersChartTooltipPoint;
        const viewport = this._theNumbersChartTooltipViewport || point?.closest?.('.the-numbers-chart__viewport');
        const chart = viewport?.closest?.('.the-numbers-chart');
        const tooltip = chart?.querySelector('.the-numbers-chart__tooltip');
        const activeGroup = viewport?.querySelector?.('.the-numbers-chart__active-points');
        if (tooltip) {
            tooltip.classList.remove('is-visible');
            tooltip.hidden = true;
        }
        if (activeGroup) activeGroup.style.display = 'none';
        this._theNumbersChartTooltipPoint = null;
        this._theNumbersChartTooltipViewport = null;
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
