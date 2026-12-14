/**
 * HomeRenderer - Presentation Layer for Home Page
 * Pure DOM generation and template rendering with zero service dependencies.
 */

// The hero shows one film of the week's top; the list beside it offers this many.
const HOME_HERO_COUNT = 5;
const HOME_GRID_SKELETON_COUNT = 7;
// Community picks shown on Home: HOME_COMMUNITY_TOP_LIMIT in HomeDataController.
const HOME_COMMUNITY_SKELETON_COUNT = 5;
const HOME_ARROW_ICON = '<svg data-icon="ARROW_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10H16M11 5L16 10L11 15"/></svg>';
const HOME_PLAY_ICON = '<svg data-icon="PLAY" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>';
const HOME_BOOKMARK_ICON = '<svg data-icon="BOOKMARK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3L10 13.6L15 17L15 5C15 3.9 14.1 3 13 3L10 3Z"/></svg>';
const HOME_BOOKMARK_FILLED_ICON = '<svg data-icon="BOOKMARK_FILLED" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/></svg>';

class HomeRenderer {
    constructor(options = {}) {
        this.navigationOptions = options;
        this.ratingEnricher = options.ratingEnricher || null;
        this.personalTierStates = new WeakMap();
        this.enteredGrids = new WeakSet();
    }

    /**
     * Localized Home text with a Russian fallback (the page's original copy).
     * @param {string} key
     * @param {string} fallback
     * @param {Object} [params]
     * @returns {string}
     */
    t(key, fallback, params = null) {
        const fullKey = `home.${key}`;
        const value = (typeof window !== 'undefined' && window.i18n?.get) ? window.i18n.get(fullKey) : null;
        let text = value && value !== fullKey ? value : fallback;
        if (params) {
            Object.entries(params).forEach(([name, replacement]) => {
                text = text.replace(`{${name}}`, String(replacement));
            });
        }
        return text;
    }

    bindMovieCardNavigation(container, options = {}) {
        if (typeof Utils !== 'undefined' && Utils.bindMovieCardNavigation) {
            Utils.bindMovieCardNavigation(container, { ...this.navigationOptions, ...options });
        }
    }

    /** Animate only the first mounted, visible batch; later refreshes stay still. */
    enterVisibleGrid(container) {
        if (!container?.isConnected || this.enteredGrids.has(container)) return;
        this.enteredGrids.add(container);
        if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const cards = Array.from(container.children);
        // Read all geometry before adding animation classes.
        const visible = cards.filter(card => {
            const rect = card.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
        }).slice(0, 6);
        visible.forEach((card, index) => {
            card.style.animationDelay = `${Math.min(index * 25, 120)}ms`;
            card.classList.add('home-card-animate');
            card.addEventListener('animationend', () => {
                card.classList.remove('home-card-animate');
                card.style.removeProperty('animation-delay');
            }, { once: true });
        });
    }

    /**
     * Placeholder cards shown while discovery data loads, so sections keep
     * their height instead of popping in and shifting the page.
     * @param {HTMLElement} container
     * @param {number} [count]
     */
    renderGridSkeleton(container, count = HOME_GRID_SKELETON_COUNT) {
        if (!container) return;
        container.setAttribute('aria-busy', 'true');
        container.innerHTML = Array.from({ length: count }, () => `
            <div class="home-skeleton-card" aria-hidden="true">
                <div class="home-skeleton-poster"></div>
                <div class="home-skeleton-line"></div>
                <div class="home-skeleton-line home-skeleton-line--short"></div>
            </div>
        `).join('');
    }

    /**
     * The hero's frame and the top list hold their place while discovery loads.
     * @param {HTMLElement} stage
     * @param {HTMLElement} [list]
     */
    renderHeroSkeleton(stage, list = null) {
        this.setHeroVisible(stage, true);
        if (stage) {
            stage.setAttribute('aria-busy', 'true');
            stage.innerHTML = '<div class="featured-card featured-card--skeleton home-hero__card" aria-hidden="true"><div class="home-skeleton-block home-hero__skeleton"></div></div>';
        }
        if (list) {
            list.innerHTML = Array.from({ length: HOME_HERO_COUNT }, () => (
                '<li class="home-top__row" aria-hidden="true"><span class="home-top__item home-top__item--skeleton"><span class="home-skeleton-block home-top__thumb"></span><span class="home-top__text"><span class="home-skeleton-line"></span><span class="home-skeleton-line home-skeleton-line--short"></span></span></span></li>'
            )).join('');
        }
    }

    /**
     * The hero's section (the stage and «Топ недели») is on the page only while it has
     * films or their placeholders: a failed or empty load leaves no heading over nothing.
     * @param {HTMLElement} stage
     * @param {boolean} visible
     */
    setHeroVisible(stage, visible) {
        const section = stage?.closest?.('.home-hero');
        if (section && section.hidden === visible) section.hidden = !visible;
    }

    /**
     * Show skeletons in every discovery section.
     * @param {HTMLElement} featuredContainer
     * @param {Object} elements
     */
    renderDiscoverySkeletons(featuredContainer, elements = {}) {
        this.renderHeroSkeleton(featuredContainer, elements.topList);
        [elements.filmsGrid, elements.seriesGrid, elements.cartoonsGrid, elements.tvShowsGrid]
            .forEach(grid => this.renderGridSkeleton(grid));
    }

    /**
     * Inline discovery failure: personal sections stay usable while the
     * provider-backed sections offer a retry.
     * @param {HTMLElement} featuredContainer
     * @param {Object} elements
     * @param {Function} onRetry
     */
    renderDiscoveryError(featuredContainer, elements = {}, onRetry = null) {
        if (featuredContainer) {
            featuredContainer.innerHTML = '';
            featuredContainer.removeAttribute('aria-busy');
        }
        if (elements.topList) elements.topList.innerHTML = '';
        // Without films the hero would be an empty «Топ недели» heading.
        this.setHeroVisible(featuredContainer, false);
        // Every tab's panel says it: the user may be on any of them, or open one next.
        const grids = [elements.filmsGrid, elements.seriesGrid, elements.cartoonsGrid, elements.tvShowsGrid].filter(Boolean);
        grids.forEach(grid => {
            grid.removeAttribute('aria-busy');
            grid.innerHTML = `
                <div class="home-section-message" role="alert">
                    <p>${this.escapeHtml(this.t('discovery_error', 'Не удалось загрузить подборки'))}</p>
                    <button type="button" class="home-section-retry">${this.escapeHtml(this.t('retry', 'Повторить'))}</button>
                </div>
            `;
            const retry = grid.querySelector('.home-section-retry');
            if (retry && typeof onRetry === 'function') retry.addEventListener('click', onRetry);
        });
    }

    /**
     * The hero: the week's top films, one shown at a time, and the list that picks it.
     * A refresh keeps the cards whose film did not change, with their ratings.
     * @param {Array} items - featured films; the first HOME_HERO_COUNT are used
     * @param {HTMLElement} stage
     * @param {HTMLElement} list
     * @param {number} [activeIndex]
     * @returns {boolean} whether anything was drawn again
     */
    renderHero(items = [], stage, list, activeIndex = 0) {
        if (!stage) return false;
        stage.removeAttribute('aria-busy');
        const films = Array.isArray(items) ? items.slice(0, HOME_HERO_COUNT) : [];
        this.setHeroVisible(stage, films.length > 0);
        if (films.length === 0) {
            stage.innerHTML = '';
            if (list) list.innerHTML = '';
            return true;
        }

        const signatures = films.map(item => this.heroSignature(item));
        const current = Array.from(stage.children).map(node => node.dataset?.discoverySignature || '');
        if (signatures.length === current.length && signatures.every((signature, index) => signature === current[index])) {
            this.showHero(stage, list, activeIndex);
            return false;
        }

        const reusable = this.takeDiscoveryCards(stage);
        const template = document.createElement('template');
        const fragment = document.createDocumentFragment();
        films.forEach((item, index) => {
            let node = reusable.get(signatures[index]);
            if (node) {
                reusable.delete(signatures[index]);
                node.dataset.heroIndex = String(index);
                const eyebrow = node.querySelector('.home-hero__eyebrow');
                if (eyebrow) eyebrow.textContent = this.heroEyebrow(index, films.length);
            } else {
                template.innerHTML = this.renderHeroCard(item, index, films.length);
                node = template.content.firstElementChild;
                node.dataset.discoverySignature = signatures[index];
            }
            fragment.appendChild(node);
        });
        stage.replaceChildren(fragment);
        if (list) list.innerHTML = films.map((item, index) => this.renderTopItem(item, index)).join('');
        if (typeof Utils !== 'undefined') Utils.bindImageReveal?.(stage, 'img.home-hero__image');

        this.showHero(stage, list, activeIndex);
        this.bindMovieCardNavigation(stage);
        this.ratingEnricher?.observe?.(stage);
        return true;
    }

    /**
     * Show one hero card and mark its row in the list.
     * @returns {number} the index shown
     */
    showHero(stage, list, index = 0) {
        const cards = stage ? Array.from(stage.querySelectorAll(':scope > .featured-card[data-hero-index]')) : [];
        if (!cards.length) return 0;
        const active = Math.min(Math.max(0, Number(index) || 0), cards.length - 1);
        cards.forEach((card, cardIndex) => { card.hidden = cardIndex !== active; });
        // The next card's picture is fetched now, so switching to it does not flash.
        const next = cards[(active + 1) % cards.length]?.querySelector('img[loading="lazy"]');
        if (next) next.loading = 'eager';
        list?.querySelectorAll('.home-top__item').forEach((button, buttonIndex) => {
            button.setAttribute('aria-pressed', buttonIndex === active ? 'true' : 'false');
        });
        return active;
    }

    heroEyebrow(index, total) {
        return this.t('hero.eyebrow', 'Популярное на неделе · {index} из {total}', { index: index + 1, total });
    }

    /**
     * «год · жанр»: Home's TMDB cards carry genre numbers, named here in the interface
     * language (the Russian names are Kinopoisk's, as on every other card).
     * @param {Object} item
     * @returns {string[]}
     */
    genreNamesFor(item) {
        if (Array.isArray(item?.genres) && item.genres.length) {
            return item.genres.map(genre => (typeof genre === 'string' ? genre : genre?.name || genre?.genre || '')).filter(Boolean);
        }
        const locale = (typeof window !== 'undefined' && window.i18n?.currentLocale) || 'ru';
        if (typeof RecommendationService === 'undefined' || !RecommendationService.genreNames) return [];
        return RecommendationService.genreNames(item?.genreIds || item?.genre_ids || [], locale);
    }

    /**
     * The attributes card navigation and rating enrichment read from a hero card.
     * @param {Object} item
     * @returns {{attributes: string, movieId: number|null, title: string}}
     */
    heroCardAttributes(item) {
        const movieId = (typeof Utils !== 'undefined' && Utils.extractKinopoiskId) ? Utils.extractKinopoiskId(item) : (item.kinopoiskId || item.movieId || null);
        const tmdbId = Number(item.tmdbId) || null;
        const originalTitle = item.alternativeName || item.originalTitle || item.originalName || item.original_title || item.original_name || item.nameEn || item.englishName || item.movieTitleEn || '';
        const englishTitle = item.englishTitle || item.nameEn || item.englishName || item.movieTitleEn || item.originalTitle || item.original_title || item.original_name || item.alternativeName || '';
        const title = item.name || item.movieTitle || item.title || this.t('untitled', 'Без названия');
        const kpRating = Number(item.kpRating) || 0;
        const imdbRating = Number(item.imdbRating) || 0;
        const imdbId = /^tt\d{7,10}$/.test(item.imdbId || '') ? item.imdbId : '';
        const attributes = [
            `data-movie-id="${this.escapeHtml(movieId || '')}"`,
            tmdbId ? `data-tmdb-id="${tmdbId}"` : '',
            kpRating > 0 ? `data-kp-rating="${kpRating}"` : '',
            imdbRating > 0 ? `data-imdb-rating="${imdbRating}"` : '',
            imdbId ? `data-imdb-id="${imdbId}"` : '',
            `data-is-tmdb-only="${item.isTmdbOnly ? 'true' : 'false'}"`,
            `data-movie-title="${this.escapeHtml(title)}"`,
            `data-movie-original-title="${this.escapeHtml(originalTitle)}"`,
            `data-movie-english-title="${this.escapeHtml(englishTitle)}"`,
            item.searchTitle ? `data-movie-search-title="${this.escapeHtml(item.searchTitle)}"` : '',
            `data-movie-year="${this.escapeHtml(item.year || '')}"`,
            `data-media-type="${this.escapeHtml(item.mediaType || item.type || 'movie')}"`
        ].filter(Boolean).join(' ');
        return { attributes, movieId, title };
    }

    /**
     * One hero card: the film's frame, its ratings, a short overview and three actions.
     * The card stays a `.featured-card`, so rating enrichment fills its badges.
     * @param {Object} item
     * @param {number} [index=0]
     * @param {number} [total=1]
     * @returns {string}
     */
    renderHeroCard(item, index = 0, total = 1) {
        const { attributes, movieId, title } = this.heroCardAttributes(item);
        const safeTitle = this.escapeHtml(title);
        const linkUrl = movieId ? chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(movieId)}`) : '#';
        // Lists store w780 frames; the hero is about 1060px wide, so it asks for w1280.
        const backdrop = typeof item.backdrop === 'string' && item.backdrop ? item.backdrop.replace('/t/p/w780/', '/t/p/w1280/') : '';
        const poster = this.getFeaturedPosterUrl(item.posterUrl || item.posterPath || item.poster || '');
        const image = backdrop || poster;
        const loading = index === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
        const kpRating = Number(item.kpRating) || 0;
        const imdbRating = Number(item.imdbRating) || 0;
        const badges = [
            kpRating > 0
                ? `<span class="featured-rating-badge featured-rating-badge--kp" title="${this.escapeHtml(this.t('rating_kp', 'Оценка Кинопоиска'))}">КП ${kpRating.toFixed(1)}</span>`
                : `<span class="featured-rating-badge featured-rating-badge--loading" aria-label="${this.escapeHtml(this.t('rating_kp_loading', 'Загрузка рейтинга КП'))}"><span>КП</span><i></i></span>`,
            imdbRating > 0
                ? `<span class="featured-rating-badge featured-rating-badge--imdb" title="${this.escapeHtml(this.t('rating_imdb', 'Оценка IMDb'))}">IMDb ${imdbRating.toFixed(1)}</span>`
                : `<span class="featured-rating-badge featured-rating-badge--loading" aria-label="${this.escapeHtml(this.t('rating_imdb_loading', 'Загрузка рейтинга IMDb'))}"><span>IMDb</span><i></i></span>`
        ].join('');
        const meta = [item.year, this.genreNamesFor(item).slice(0, 2).join(', ')].filter(Boolean).join(' · ');
        const overview = String(item.description || '').trim();

        return `
            <article class="featured-card home-hero__card" data-hero-index="${index}" ${attributes}>
                <div class="home-hero__media${backdrop ? '' : ' home-hero__media--poster'}" aria-hidden="true">
                    ${image ? `<img class="home-hero__image" src="${this.escapeHtml(image)}" alt="" draggable="false" ${loading} decoding="async">` : ''}
                </div>
                <div class="home-hero__body">
                    <p class="home-hero__eyebrow">${this.escapeHtml(this.heroEyebrow(index, total))}</p>
                    <h2 class="home-hero__title"><a href="${linkUrl}" class="featured-title" data-action="view-details">${safeTitle}</a></h2>
                    <div class="featured-badge-overlay home-hero__ratings">${badges}</div>
                    ${meta ? `<p class="home-hero__meta">${this.escapeHtml(meta)}</p>` : ''}
                    ${overview ? `<p class="home-hero__overview">${this.escapeHtml(overview)}</p>` : ''}
                    <div class="home-hero__actions">
                        <button type="button" class="btn btn-primary home-hero__action" data-hero-action="watch">${HOME_PLAY_ICON}<span>${this.escapeHtml(this.t('hero.watch', 'Смотреть'))}</span></button>
                        <button type="button" class="btn btn-secondary home-hero__action" data-hero-action="watchlist" aria-pressed="false">${HOME_BOOKMARK_ICON}<span>${this.escapeHtml(this.t('hero.watchlist_add', 'Буду смотреть'))}</span></button>
                        <a href="${linkUrl}" class="btn btn-ghost home-hero__action" data-action="view-details">${this.escapeHtml(this.t('hero.details', 'Подробнее'))}</a>
                    </div>
                </div>
            </article>
        `;
    }

    /**
     * «Буду смотреть» on a hero card: pressed once the film is in the list.
     * @param {HTMLElement} button
     * @param {boolean} saved
     */
    setHeroWatchlistState(button, saved) {
        if (!button) return;
        button.setAttribute('aria-pressed', saved ? 'true' : 'false');
        button.innerHTML = `${saved ? HOME_BOOKMARK_FILLED_ICON : HOME_BOOKMARK_ICON}<span>${this.escapeHtml(saved
            ? this.t('hero.watchlist_added', 'В списке')
            : this.t('hero.watchlist_add', 'Буду смотреть'))}</span>`;
    }

    /**
     * A row of the «Топ недели» list: it shows its film in the hero.
     * @param {Object} item
     * @param {number} index
     * @returns {string}
     */
    renderTopItem(item, index) {
        const title = item.name || item.movieTitle || item.title || this.t('untitled', 'Без названия');
        const poster = this.getCardPosterUrl(item.posterUrl || item.posterPath || item.poster || '').replace(/\/t\/p\/w\d+\//, '/t/p/w92/');
        const meta = [item.year, this.genreNamesFor(item)[0]].filter(Boolean).join(' · ');
        return `
            <li class="home-top__row">
                <button type="button" class="home-top__item" data-hero-select="${index}" aria-pressed="false">
                    <span class="home-top__rank">${index + 1}</span>
                    ${poster ? `<img class="home-top__thumb" src="${this.escapeHtml(poster)}" alt="" loading="lazy" decoding="async">` : '<span class="home-top__thumb"></span>'}
                    <span class="home-top__text">
                        <span class="home-top__name">${this.escapeHtml(title)}</span>
                        ${meta ? `<span class="home-top__meta">${this.escapeHtml(meta)}</span>` : ''}
                    </span>
                </button>
            </li>
        `;
    }

    /**
     * What a discovery card shows. A refresh keeps a card whose signature did not change,
     * with its poster and ratings, instead of drawing it again.
     * @param {Object} item
     * @returns {string}
     */
    discoverySignature(item) {
        return JSON.stringify(this.discoverySignatureParts(item));
    }

    /**
     * A hero card also shows the frame and the description, which a card saved by an older
     * version lacks: without them here it would keep a blurred poster after the refresh.
     * @param {Object} item
     * @returns {string}
     */
    heroSignature(item) {
        return JSON.stringify([
            ...this.discoverySignatureParts(item),
            typeof item?.backdrop === 'string' ? item.backdrop : '',
            String(item?.description || '').trim().length
        ]);
    }

    discoverySignatureParts(item) {
        return [
            window.i18n?.currentLocale || '',
            item?.tmdbId || null,
            item?.kinopoiskId || item?.movieId || null,
            item?.name || item?.movieTitle || item?.title || '',
            item?.posterUrl || item?.posterPath || item?.poster || '',
            item?.year || '',
            item?.mediaType || item?.type || '',
            item?.airingStatus || '',
            item?.seasonNumber || ''
        ];
    }

    /** @returns {Map<string, HTMLElement>} This container's discovery cards by signature */
    takeDiscoveryCards(container) {
        return new Map(Array.from(container.children)
            .filter(node => node.dataset?.discoverySignature)
            .map(node => [node.dataset.discoverySignature, node]));
    }

    /**
     * Bookmarks and community documents keep whatever poster URL was saved:
     * Kinopoisk `orig` (~220 KB) or TMDB `original` (~1 MB). Cards need ~300px.
     * @param {string} url
     * @returns {string}
     */
    getCardPosterUrl(url) {
        if (typeof url !== 'string' || !url) return '';
        let normalized = url.replace(
            /^https?:\/\/[a-z0-9-]+\.svc\.cdn\.yandex\.net(\/get-kinopoisk-image\/)/i,
            'https://avatars.mds.yandex.net$1'
        );
        if (normalized.includes('image.tmdb.org/t/p/original/')) {
            normalized = normalized.replace('/t/p/original/', '/t/p/w342/');
        }
        if (/^https:\/\/avatars\.mds\.yandex\.net\/get-kinopoisk-image\//.test(normalized)) {
            return normalized.replace(/\/(?:orig|x1000|600x900|1000x1500)$/, '/300x450');
        }
        if (typeof Utils !== 'undefined' && typeof Utils.resolveTmdbImageUrl === 'function') {
            return Utils.resolveTmdbImageUrl(normalized);
        }
        return normalized;
    }

    /**
     * Short "where you stopped" label for a Continue watching card.
     * @param {Object} progress
     * @param {string} type
     * @returns {string}
     */
    formatWatchProgress(progress, type = '') {
        if (!progress) return '';
        const season = progress.season;
        const episode = progress.episode;
        const isMovie = type === 'movie' || type === 'film';
        if (!isMovie && (season || episode)) {
            if (season && episode) return this.t('progress.season_episode', '{season} сезон, {episode} серия', { season, episode });
            if (episode) return this.t('progress.episode', '{episode} серия', { episode });
            return this.t('progress.season', '{season} сезон', { season });
        }
        const seconds = Math.floor(Number(progress.timestamp) || 0);
        if (seconds <= 0) return '';
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const rest = String(seconds % 60).padStart(2, '0');
        const time = hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
        return this.t('progress.time', 'Остановились на {time}', { time });
    }

    renderPersonalSkeleton(container) {
        if (!container) return;
        const current = this.personalTierStates.get(container);
        if (current?.mode === 'content') return;
        if (current?.mode === 'skeleton') {
            current.sections.forEach((section, kind) => {
                this.patchPersonalHeaderText(section, this.getPersonalSectionHeader(kind));
            });
            return;
        }
        this.resetPersonalTier(container);
        container.setAttribute('aria-busy', 'true');
        const sections = new Map();
        ['watching', 'watchlist'].forEach(kind => {
            const section = this.createPersonalSection(kind);
            const count = section.node.querySelector('.section-count-badge');
            count.textContent = '—';
            count.setAttribute('aria-hidden', 'true');
            this.renderGridSkeleton(section.grid);
            sections.set(kind, section);
            container.appendChild(section.node);
        });
        this.personalTierStates.set(container, { mode: 'skeleton', sections });
    }

    /**
     * Takes the guest invitation's exact place, which depends on the width and the
     * language, while the session is unknown. Nobody can see or reach it: only a
     * confirmed guest gets the real one, and any later render replaces this.
     */
    reserveGuestInvitation(container) {
        if (!container) return;
        this.renderPersonalTier({ isAuthenticated: false }, container);
        const card = container.querySelector('.home-cta-card');
        card.classList.add('home-cta-card--reserved');
        card.querySelector('#homeSignInBtn').removeAttribute('id');
        this.personalTierStates.set(container, { mode: 'reserved' });
    }

    resetPersonalTier(container) {
        if (!container) return;
        this.personalTierStates.delete(container);
        if (container.childNodes.length) container.replaceChildren();
        if (container.hasAttribute('aria-busy')) container.removeAttribute('aria-busy');
    }

    getPersonalSectionHeader(kind, total = 0) {
        const watching = kind === 'watching';
        return {
            icon: watching
                ? '<svg data-icon="CLOCK" class="section-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>'
                : '<svg data-icon="BOOKMARK" class="section-header-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3L10 13.6L15 17L15 5C15 3.9 14.1 3 13 3L10 3Z"/></svg>',
            title: watching ? this.t('continue_watching', 'Продолжить просмотр') : this.t('watchlist', 'Буду смотреть'),
            total,
            href: watching ? '../bookmarks/bookmarks.html?filter=watching' : '../bookmarks/bookmarks.html?filter=plan_to_watch',
            linkText: watching ? this.t('see_all.watching', 'Все просмотры') : this.t('see_all.watchlist', 'Все закладки')
        };
    }

    createPersonalSection(kind) {
        const node = document.createElement('div');
        node.className = 'category-section home-personal-category';
        const header = this.getPersonalSectionHeader(kind);
        const rowClass = kind === 'watching' ? 'home-row home-row--wide' : 'home-row';
        node.innerHTML = `${this.renderSectionHeader(header)}<div class="grid-container ${rowClass}" id="home-${kind}-grid"></div>`;
        return { node, grid: node.querySelector('.grid-container'), cards: new Map(), header };
    }

    patchPersonalHeaderText(section, header) {
        if (header.title !== section.header.title) {
            section.node.querySelector('h2').firstChild.nodeValue = `${header.title} `;
        }
        if (header.linkText !== section.header.linkText) {
            section.node.querySelector('.section-see-all span').textContent = header.linkText;
        }
        section.header = header;
    }

    /**
     * Hero cards without a backdrop show the poster; use a larger TMDB size.
     * @param {string} url
     * @returns {string}
     */
    getFeaturedPosterUrl(url) {
        if (typeof url !== 'string') return '';
        return url.replace(/\/t\/p\/(?:w342|original)\//, '/t/p/w500/');
    }

    /**
     * Render a grid of movie cards using MovieCard component
     * @param {Array} items
     * @param {HTMLElement} container
     * @param {Object} [options]
     */
    renderCategoryGrid(items = [], container, options = {}) {
        if (!container) return;

        // Removed and put back in one task, so nothing is painted in between.
        const reusable = this.takeDiscoveryCards(container);
        container.innerHTML = '';
        container.removeAttribute('aria-busy');

        if (!Array.isArray(items) || items.length === 0) {
            // An empty section usually means its provider request failed while
            // the others succeeded, so offer a retry next to the message.
            const onRetry = typeof options.onRetry === 'function' ? options.onRetry : null;
            container.innerHTML = `
                <div class="home-section-message">
                    <p class="home-section-empty">${this.escapeHtml(this.t('no_data', 'Нет данных'))}</p>
                    ${onRetry ? `<button type="button" class="home-section-retry">${this.escapeHtml(this.t('retry', 'Повторить'))}</button>` : ''}
                </div>
            `;
            if (onRetry) container.querySelector('.home-section-retry')?.addEventListener('click', onRetry);
            return;
        }

        const fragment = document.createDocumentFragment();
        items.forEach(item => {
            const signature = this.discoverySignature(item);
            let cardEl = reusable.get(signature);
            if (cardEl) {
                reusable.delete(signature);
                cardEl.classList.remove('home-card-animate');
                cardEl.style.removeProperty('animation-delay');
            } else {
                cardEl = this.createMovieCard(item, options);
                if (cardEl) {
                    cardEl.classList.remove('fade-in');
                    cardEl.dataset.discoverySignature = signature;
                }
            }
            if (cardEl) fragment.appendChild(cardEl);
        });

        container.appendChild(fragment);
        this.enterVisibleGrid(container);
        this.applyAiringBadges(items, container);

        this.bindMovieCardNavigation(container);
        this.ratingEnricher?.observe?.(container);
    }

    /**
     * Label anime that is coming out now, so a series that premiered years
     * ago but has new episodes this week does not read as an old title.
     * @param {Array<Object>} items
     * @param {HTMLElement} container
     */
    applyAiringBadges(items = [], container) {
        if (!container) return;
        const cards = container.querySelectorAll('.movie-card-component');
        items.forEach((item, index) => {
            if (!item?.airingStatus) return;
            const poster = cards[index]?.querySelector('.mc-poster-container');
            // A card kept through a refresh already has its badge.
            if (!poster || poster.querySelector('.home-airing-badge')) return;
            const label = item.airingStatus === 'new'
                ? this.t('badges.new', 'Новинка')
                : (item.seasonNumber
                    ? this.t('badges.season', '{season} сезон', { season: item.seasonNumber })
                    : this.t('badges.airing', 'Новые серии'));
            const badge = document.createElement('span');
            badge.className = `home-airing-badge home-airing-badge--${item.airingStatus === 'new' ? 'new' : 'airing'}`;
            badge.textContent = label;
            poster.appendChild(badge);
        });
    }

    /**
     * Render all discovery categories
     * @param {Object} discoveryData
     * @param {Object} elements
     */
    renderCategoryGrids(discoveryData = {}, elements = {}, onRetry = null, { only = null } = {}) {
        const { filmsGrid, seriesGrid, cartoonsGrid, tvShowsGrid } = elements;
        const options = { onRetry };
        // A section still loading keeps its placeholder; `only` draws just the named ones.
        const pending = Array.isArray(discoveryData.pending) ? discoveryData.pending : [];
        const sections = [
            ['films', discoveryData.films, filmsGrid],
            ['series', discoveryData.series, seriesGrid],
            ['cartoons', discoveryData.cartoons, cartoonsGrid],
            ['anime', discoveryData.anime || discoveryData.shows || [], tvShowsGrid]
        ];
        sections.forEach(([name, items, grid]) => {
            if (pending.includes(name) || (Array.isArray(only) && !only.includes(name))) return;
            this.renderCategoryGrid(items, grid, options);
        });
    }

    renderSectionHeader({ icon, title, total, href, linkText }) {
        return `
            <div class="section-header">
                <div class="section-header-title">
                    ${icon}
                    <h2>${this.escapeHtml(title)} <span class="section-count-badge">${Number(total) || 0}</span></h2>
                </div>
                <a href="${href}" class="section-see-all">
                    <span>${this.escapeHtml(linkText)}</span>
                    <svg data-icon="ARROW_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10H16M11 5L16 10L11 15"/></svg>
                </a>
            </div>
        `;
    }

    /**
     * Render Personal Tier (CTA banner for guests, Watching / Watchlist for users)
     * @param {Object} personalData
     * @param {HTMLElement} container
     * @param {Function} [onSignInClick]
     */
    renderPersonalTier(personalData = {}, container, onSignInClick, onRetry = null) {
        if (!container) return;
        let state = this.personalTierStates.get(container);
        if (state?.userId && personalData.userId && state.userId !== personalData.userId) {
            this.resetPersonalTier(container);
            state = null;
        }

        if (personalData.isAuthenticated && personalData.loadFailed) {
            // A failed refresh must not discard already usable personal cards.
            if (state?.mode === 'content') return;
            const errorText = this.t('personal_error', 'Не удалось загрузить ваши закладки');
            const retryText = this.t('retry', 'Повторить');
            const textSignature = JSON.stringify([errorText, retryText]);
            if (state?.mode === 'error' && state.textSignature === textSignature) {
                state.onRetry = onRetry;
                return;
            }
            this.resetPersonalTier(container);
            container.innerHTML = `
                <div class="home-section-message" role="alert">
                    <p>${this.escapeHtml(errorText)}</p>
                    <button type="button" class="home-section-retry">${this.escapeHtml(retryText)}</button>
                </div>
            `;
            state = { mode: 'error', onRetry, textSignature, userId: personalData.userId };
            this.personalTierStates.set(container, state);
            const retry = container.querySelector('.home-section-retry');
            if (retry) retry.addEventListener('click', () => state.onRetry?.());
            return;
        }

        if (!personalData.isAuthenticated) {
            const titleText = this.t('cta.title', 'Синхронизируйте просмотр и списки');
            const bodyText = this.t('cta.text', 'Сохраняйте фильмы в закладки, продолжайте просмотр с любого места и делитесь оценками с друзьями.');
            const buttonText = this.t('cta.button', 'Войти / Зарегистрироваться');
            const textSignature = JSON.stringify([titleText, bodyText, buttonText]);
            if (state?.mode === 'guest' && state.textSignature === textSignature) {
                state.onSignInClick = onSignInClick;
                return;
            }
            this.resetPersonalTier(container);
            container.innerHTML = `
                <div class="home-cta-card" data-snow-surface>
                    <div class="home-cta-content">
                        <div class="home-cta-icon">
                            <svg data-icon="BOOKMARK" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3L10 13.6L15 17L15 5C15 3.9 14.1 3 13 3L10 3Z"/></svg>
                        </div>
                        <div class="home-cta-text">
                            <h2>${this.escapeHtml(titleText)}</h2>
                            <p>${this.escapeHtml(bodyText)}</p>
                        </div>
                    </div>
                    <button type="button" class="home-cta-btn" id="homeSignInBtn">${this.escapeHtml(buttonText)}</button>
                </div>
            `;

            state = { mode: 'guest', onSignInClick, textSignature };
            this.personalTierStates.set(container, state);
            const signInBtn = container.querySelector('#homeSignInBtn');
            if (signInBtn) signInBtn.addEventListener('click', () => state.onSignInClick?.());
            return;
        }

        if (!personalData.hasContent) {
            const titleText = this.t('empty_personal_title', 'Сделайте главную своей');
            const emptyText = this.t('empty_personal', 'Оцените пару фильмов или добавьте их в закладки: здесь появятся ваши списки и подборки по вашему вкусу.');
            const exploreText = this.t('explore_catalog', 'Найти фильм в каталоге');
            const textSignature = JSON.stringify([titleText, emptyText, exploreText]);
            if (state?.mode === 'empty' && state.textSignature === textSignature) return;
            this.resetPersonalTier(container);
            container.innerHTML = `
                <div class="home-empty-personal" data-snow-surface>
                    <div class="home-empty-personal__text">
                        <h2>${this.escapeHtml(titleText)}</h2>
                        <p>${this.escapeHtml(emptyText)}</p>
                    </div>
                    <a href="../catalog/catalog.html?category=films" class="btn btn-primary home-explore-btn">${this.escapeHtml(exploreText)}</a>
                </div>
            `;
            this.personalTierStates.set(container, { mode: 'empty', userId: personalData.userId, textSignature });
            return;
        }

        if (!state || !['content', 'skeleton'].includes(state.mode)) {
            this.resetPersonalTier(container);
            state = { sections: new Map() };
        }
        if (container.hasAttribute('aria-busy')) container.removeAttribute('aria-busy');
        state.mode = 'content';
        state.userId = personalData.userId;
        this.personalTierStates.set(container, state);

        const gridsToObserve = [];
        ['watching', 'watchlist'].forEach((kind, index) => {
            const items = Array.isArray(personalData[kind]) ? personalData[kind] : [];
            let section = state.sections.get(kind);
            if (!items.length) {
                section?.node.remove();
                state.sections.delete(kind);
                return;
            }
            if (!section) {
                section = this.createPersonalSection(kind);
                state.sections.set(kind, section);
            }
            const header = this.getPersonalSectionHeader(kind, personalData[`${kind}Total`] ?? items.length);
            this.patchPersonalHeaderText(section, header);
            const count = section.node.querySelector('.section-count-badge');
            const totalText = String(Number(header.total) || 0);
            if (count.textContent !== totalText) count.textContent = totalText;
            if (count.hasAttribute('aria-hidden')) count.removeAttribute('aria-hidden');
            const options = kind === 'watching' ? { isWatching: true } : { isInWatchlist: true };
            if (this.patchPersonalGrid(items, section, options)) gridsToObserve.push(section.grid);
            // Mount both sections before handing any card to the observer.
            const preceding = index === 0 ? null : state.sections.get('watching')?.node;
            const anchor = preceding ? preceding.nextSibling : container.firstChild;
            if (anchor !== section.node) container.insertBefore(section.node, anchor);
        });
        gridsToObserve.forEach(grid => {
            this.enterVisibleGrid(grid);
            this.bindMovieCardNavigation(grid);
            if (grid.isConnected) this.ratingEnricher?.observe?.(grid);
        });
    }

    patchPersonalGrid(items, section, options) {
        const { grid, cards } = section;
        const wanted = new Set();
        let newCards = false;
        if (grid.hasAttribute('aria-busy')) {
            grid.replaceChildren();
            grid.removeAttribute('aria-busy');
        }
        items.forEach((item, index) => {
            const data = this.getMovieCardData(item, options);
            const key = String(data.movieId || (data.movie.tmdbId ? `tmdb:${data.movie.type}:${data.movie.tmdbId}` : data.id || index));
            if (wanted.has(key)) return;
            wanted.add(key);
            const signature = JSON.stringify([data, this.t('continue_watching', 'Продолжить просмотр')]);
            let entry = cards.get(key);
            if (!entry || entry.signature !== signature) {
                const node = this.createMovieCard(item, options);
                if (!node) return;
                node.classList.remove('fade-in');
                if (entry) {
                    this.preservePersonalEnrichment(entry, node, data);
                    const active = document.activeElement;
                    const focusedIndex = entry.node.contains(active)
                        ? Array.from(entry.node.querySelectorAll('a, button, [tabindex]')).indexOf(active) : -1;
                    entry.node.replaceWith(node);
                    if (focusedIndex >= 0) node.querySelectorAll('a, button, [tabindex]')[focusedIndex]?.focus({ preventScroll: true });
                }
                entry = { node, signature, data };
                cards.set(key, entry);
                newCards = true;
            }
            const anchor = grid.children[wanted.size - 1] || null;
            if (anchor !== entry.node) {
                const active = document.activeElement;
                const retainedFocus = entry.node.contains(active);
                if (entry.node.isConnected && entry.node.classList.contains('home-card-animate')) {
                    entry.node.classList.remove('home-card-animate');
                    entry.node.style.removeProperty('animation-delay');
                }
                grid.insertBefore(entry.node, anchor);
                if (retainedFocus) active.focus({ preventScroll: true });
            }
            const type = item?.type || item?.movie?.type || '';
            this.patchWatchProgress(entry.node, options.isWatching
                ? this.formatWatchProgress(item?.watchProgress, type) : '');
            if (options.isWatching) {
                this.patchWatchArtwork(entry.node, item);
                this.patchWatchBar(entry.node, item, type);
            }
        });
        cards.forEach((entry, key) => {
            if (!wanted.has(key)) {
                entry.node.remove();
                cards.delete(key);
            }
        });
        this.enterVisibleGrid(grid);
        return newCards;
    }

    preservePersonalEnrichment(entry, node, data) {
        const previous = entry.data.movie;
        if (!this.samePersonalIdentity(previous, data.movie)) return;
        if (Number(entry.node.dataset.movieId) !== Number(node.dataset.movieId)) return;
        const sameProviderInputs = previous.kpRating === data.movie.kpRating && previous.imdbRating === data.movie.imdbRating;
        const oldOverlay = entry.node.querySelector('.mc-badges-overlay');
        const newOverlay = node.querySelector('.mc-badges-overlay');
        if (!sameProviderInputs || !entry.node.dataset.ratingsState || !oldOverlay || !newOverlay) return;
        newOverlay.replaceWith(oldOverlay);
        ['ratingsState', 'ratingsStatus', 'ratingsEnrichmentKey', 'movieId', 'kpRating', 'imdbRating', 'imdbId'].forEach(key => {
            if (entry.node.dataset[key]) node.dataset[key] = entry.node.dataset[key];
        });
        // In-flight work refers to the old element; re-observe its replacement
        // while keeping any already settled provider badge visible.
        if (node.dataset.ratingsState !== 'ready') node.dataset.ratingsState = 'empty';
    }

    samePersonalIdentity(previous, current) {
        const previousKinopoiskId = Number(previous?.kinopoiskId || previous?.movieId) || 0;
        const currentKinopoiskId = Number(current?.kinopoiskId || current?.movieId) || 0;
        if (previousKinopoiskId > 0 || currentKinopoiskId > 0) {
            return previousKinopoiskId > 0 && previousKinopoiskId === currentKinopoiskId;
        }

        const previousTmdbId = Number(previous?.tmdbId) || 0;
        const currentTmdbId = Number(current?.tmdbId) || 0;
        const isTv = value => ['tv', 'tv-series', 'series', 'mini-series', 'animated-series', 'anime', 'cartoon']
            .includes(String(value || '').toLowerCase());
        return previousTmdbId > 0 && previousTmdbId === currentTmdbId
            && isTv(previous?.mediaType || previous?.type) === isTv(current?.mediaType || current?.type);
    }

    patchWatchProgress(card, label) {
        const poster = card.querySelector('.mc-poster-container');
        if (!poster) return;
        let badge = poster.querySelector('.home-progress-badge');
        if (!label) {
            badge?.remove();
            return;
        }
        if (!badge) {
            badge = document.createElement('span');
            badge.className = 'home-progress-badge';
            poster.appendChild(badge);
        }
        if (badge.textContent !== label) badge.textContent = label;
    }

    /**
     * «Продолжить просмотр» cards are wide: the film's frame when this browser has it,
     * otherwise the poster over a blurred copy of itself.
     * @param {HTMLElement} card
     * @param {Object} item
     */
    patchWatchArtwork(card, item) {
        const frame = card.querySelector('.mc-poster-container');
        if (!frame) return;
        // The card is about 330px wide: TMDB's w780 covers it at any pixel density, and the
        // film page's w1280 or original copy is three to ten times the bytes.
        const backdrop = String(item?.backdropUrl || item?.movie?.backdropUrl || '')
            .replace(/(image\.tmdb\.org\/t\/p\/)(?:w1280|original)\//, '$1w780/');
        const poster = frame.querySelector('.mc-poster')?.getAttribute('src') || '';
        const url = backdrop || poster;
        // classList writes the attribute even when nothing changes; an unchanged card stays untouched.
        if (!frame.classList.contains('home-watch-frame')) frame.classList.add('home-watch-frame');
        if (frame.classList.contains('home-watch-frame--poster') === Boolean(backdrop)) {
            frame.classList.toggle('home-watch-frame--poster', !backdrop);
        }
        let art = frame.querySelector(':scope > .home-watch-art');
        if (!url) {
            art?.remove();
            return;
        }
        if (!art) {
            art = document.createElement('img');
            art.className = 'home-watch-art';
            art.alt = '';
            art.decoding = 'async';
            art.loading = 'lazy';
            frame.prepend(art);
        }
        if (art.getAttribute('src') !== url) art.src = url;
    }

    /**
     * A bar of how much is watched, only where the length is known: saved with the
     * position, or the film's runtime. A series without it keeps its «S · E» label.
     * @param {HTMLElement} card
     * @param {Object} item
     * @param {string} type
     */
    patchWatchBar(card, item, type = '') {
        const frame = card.querySelector('.mc-poster-container');
        if (!frame) return;
        const progress = item?.watchProgress || {};
        const isMovie = type === 'movie' || type === 'film';
        const seconds = Number(progress.timestamp) || 0;
        const runtime = isMovie ? (Number(item?.movieLength || item?.movie?.movieLength) || 0) * 60 : 0;
        const duration = Number(progress.duration) || runtime;
        const ratio = duration > 0 && seconds > 0 ? Math.min(1, seconds / duration) : 0;
        let bar = frame.querySelector(':scope > .home-progress-bar');
        if (ratio <= 0) {
            bar?.remove();
            return;
        }
        if (!bar) {
            bar = document.createElement('span');
            bar.className = 'home-progress-bar';
            bar.setAttribute('aria-hidden', 'true');
            bar.appendChild(document.createElement('span'));
            frame.appendChild(bar);
        }
        const width = `${Math.max(2, Math.round(ratio * 100))}%`;
        if (bar.firstElementChild.style.width !== width) bar.firstElementChild.style.width = width;
    }

    /**
     * «{n} оценок» in the page's language.
     * @param {string} key - home.* key without the plural suffix
     * @param {number} count
     * @param {Object} fallbacks - Russian forms by plural category
     * @returns {string}
     */
    plural(key, count, fallbacks) {
        const locale = (typeof window !== 'undefined' && window.i18n?.currentLocale) || 'ru';
        let category = 'other';
        try { category = new Intl.PluralRules(locale === 'en' ? 'en' : 'ru').select(count); } catch { /* other */ }
        const fallback = fallbacks[category] || fallbacks.other || fallbacks.many || '{n}';
        const text = this.t(`${key}_${category}`, fallback, { n: count });
        return text.includes(`home.${key}`) ? fallback.replace('{n}', count) : text;
    }

    formatScore(value) {
        const number = Number(value);
        if (!Number.isFinite(number) || number <= 0) return String(value ?? '—');
        const locale = (typeof window !== 'undefined' && window.i18n?.currentLocale) === 'en' ? 'en-US' : 'ru-RU';
        return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(number);
    }

    /**
     * One line of the user's own numbers, under the community list.
     * @param {Object} stats
     * @returns {string}
     */
    getStatsLineMarkup(stats) {
        const part = (label, value) => `<span class="home-stats-line__part">${this.escapeHtml(label)} <strong>${this.escapeHtml(value)}</strong></span>`;
        return `
            <div class="home-stats-line" role="group" aria-label="${this.escapeHtml(this.t('dashboard.activity', 'Ваша активность'))}">
                ${part(this.t('dashboard.total_ratings', 'Оценок всего'), stats.totalRatings)}
                ${part(this.t('dashboard.average_rating', 'Средний балл'), this.formatScore(stats.averageRating))}
                ${part(this.t('dashboard.watching', 'В процессе'), stats.watchingCount)}
                <a class="home-stats-line__link" href="../profile/profile.html">${this.escapeHtml(this.t('dashboard.profile', 'Профиль'))}${HOME_ARROW_ICON}</a>
            </div>
        `;
    }

    /**
     * A row of the community list.
     * @param {Object} doc - community movie document
     * @param {number} index
     * @returns {string}
     */
    renderCommunityRow(doc, index) {
        const data = this.getMovieCardData(doc);
        const movie = data.movie;
        const movieId = data.movieId;
        const title = movie.name || this.t('untitled', 'Без названия');
        const poster = this.getCardPosterUrl(movie.posterUrl).replace(/\/t\/p\/w\d+\//, '/t/p/w92/');
        const average = Number(data.averageRating) || 0;
        const votes = Number(data.ratingsCount) || 0;
        const meta = [
            average > 0 ? `★ ${this.formatScore(average)}` : '',
            votes > 0 ? this.plural('dashboard.votes', votes, { one: '{n} оценка', few: '{n} оценки', many: '{n} оценок', other: '{n} оценки' }) : ''
        ].filter(Boolean).join(' · ');
        const href = movieId ? chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(movieId)}`) : '#';
        return `
            <li>
                <a class="home-list__item" href="${href}" data-action="view-details" data-movie-id="${this.escapeHtml(movieId || '')}" data-movie-title="${this.escapeHtml(title)}" data-movie-year="${this.escapeHtml(movie.year || '')}" data-media-type="${this.escapeHtml(movie.mediaType || 'movie')}">
                    <span class="home-list__rank">${index + 1}</span>
                    ${poster ? `<img class="home-list__thumb" src="${this.escapeHtml(poster)}" alt="" loading="lazy" decoding="async">` : '<span class="home-list__thumb"></span>'}
                    <span class="home-list__text">
                        <span class="home-list__title">${this.escapeHtml(title)}</span>
                        ${movie.year ? `<span class="home-list__meta">${this.escapeHtml(movie.year)}</span>` : ''}
                    </span>
                    ${meta ? `<span class="home-list__value">${this.escapeHtml(meta)}</span>` : ''}
                </a>
            </li>
        `;
    }

    /**
     * The dashboard frame. The placeholder and the loaded dashboard share it,
     * so replacing one with the other keeps the layout.
     * @param {Object} stats
     * @param {string} [communityMarkup]
     * @returns {string}
     */
    getDashboardMarkup(stats, communityMarkup = '') {
        return `
            <div class="home-panel__header">
                <h2 id="community-title" class="home-panel__title">${this.escapeHtml(this.t('dashboard.community', 'Выбор сообщества'))}</h2>
                <a href="../ratings/ratings.html" class="section-see-all">
                    <span>${this.escapeHtml(this.t('see_all.ratings', 'Все оценки'))}</span>
                    ${HOME_ARROW_ICON}
                </a>
            </div>
            <p class="home-panel__note">${this.escapeHtml(this.t('dashboard.community_note', 'Лучшее по оценкам пользователей'))}</p>
            <ol class="home-list" id="home-community-grid">${communityMarkup}</ol>
            ${stats ? this.getStatsLineMarkup(stats) : ''}
        `;
    }

    /**
     * Holds the dashboard's height while its data loads. Without this the
     * section takes no space until then, so a shorter personal tier above it
     * pulls the sections below into view just before the dashboard pushes them
     * back out.
     * @param {HTMLElement} container
     */
    renderDashboardSkeleton(container) {
        if (!container) return;
        // A dash, as for a failed read: loading must not claim a zero total.
        const pending = '—';
        container.innerHTML = this.getDashboardMarkup({
            totalRatings: pending,
            averageRating: pending,
            watchingCount: pending
        });
        const list = container.querySelector('#home-community-grid');
        list.setAttribute('aria-busy', 'true');
        list.innerHTML = Array.from({ length: HOME_COMMUNITY_SKELETON_COUNT }, () => (
            '<li class="home-list__skeleton" aria-hidden="true"><span class="home-skeleton-block home-list__thumb"></span><span class="home-skeleton-line"></span></li>'
        )).join('');
        container.setAttribute('aria-busy', 'true');
        container.style.display = 'block';
    }

    /**
     * Ends a placeholder whose request failed. A dashboard that already loaded
     * stays on screen.
     * @param {HTMLElement} container
     */
    clearDashboardSkeleton(container) {
        if (container?.hasAttribute('aria-busy')) this.renderDashboard({ isAuthenticated: false }, container);
    }

    /**
     * Render Dashboard Block (User statistics + Community Top)
     * @param {Object} dashboardData
     * @param {HTMLElement} container
     */
    renderDashboard(dashboardData = {}, container) {
        if (!container) return;
        container.removeAttribute('aria-busy');

        if (!dashboardData.isAuthenticated) {
            container.style.display = 'none';
            container.innerHTML = '';
            return;
        }

        const stats = dashboardData.stats || {
            totalRatings: 0,
            averageRating: '—',
            watchingCount: 0
        };

        const communityDocs = (dashboardData.communityTop || []).slice(0, HOME_COMMUNITY_SKELETON_COUNT);
        container.innerHTML = this.getDashboardMarkup(stats, communityDocs.length === 0
            ? `<li class="home-community-empty">${this.escapeHtml(this.t('dashboard.community_empty', 'Пока нет оцененных фильмов'))}</li>`
            : communityDocs.map((doc, index) => this.renderCommunityRow(doc, index)).join(''));

        const communityList = container.querySelector('#home-community-grid');
        if (communityList && communityDocs.length > 0) this.bindMovieCardNavigation(communityList);
        container.style.display = 'block';
    }

    /**
     * Adapter to create MovieCard element from normalized item data
     * @param {Object} item
     * @param {Object} [options]
     * @returns {HTMLElement}
     */
    createMovieCard(item, options = {}) {
        const movieCardComponent = typeof window !== 'undefined' ? window.MovieCard : null;
        if (!movieCardComponent || typeof movieCardComponent.create !== 'function') {
            throw new Error('[HomeRenderer] MovieCard component must be loaded before rendering cards');
        }

        const cardData = this.getMovieCardData(item, options);
        const cardOptions = {
            variant: 'search',
            showThreeDotMenu: false,
            showAverageRating: true,
            showUserRating: false,
            showDescription: false,
            showRatingSkeleton: true,
            lazyPoster: true,
            ...options
        };

        return movieCardComponent.create(cardData, cardOptions);
    }

    getMovieCardData(item, options = {}) {
        const movieObj = item.movie || item;
        const isPersonalBookmark = options.isWatching === true || options.isInWatchlist === true;
        // Bookmarks uses the top-level movieId as the saved identity. Legacy
        // nested movie/kinopoiskId fields may describe an older, conflicting
        // mapping, so personal Home cards must keep the same source of truth.
        const bookmarkMovieId = isPersonalBookmark
            ? ((typeof Utils !== 'undefined' && Utils.extractKinopoiskId
                ? Utils.extractKinopoiskId({ movieId: item.movieId })
                    || Utils.extractKinopoiskId({ kinopoiskId: item.kinopoiskId })
                : Number(item.movieId || item.kinopoiskId)) || null)
            : null;
        const validMovieId = bookmarkMovieId || ((typeof Utils !== 'undefined' && Utils.extractKinopoiskId)
            ? Utils.extractKinopoiskId(movieObj)
            : (movieObj.kinopoiskId || movieObj.movieId || null));
        const nestedMovieId = (typeof Utils !== 'undefined' && Utils.extractKinopoiskId)
            ? Utils.extractKinopoiskId(movieObj)
            : Number(movieObj.kinopoiskId || movieObj.movieId) || null;
        const hasConflictingNestedIdentity = !!bookmarkMovieId && !!nestedMovieId
            && Number(bookmarkMovieId) !== Number(nestedMovieId);

        // Keep provider ratings separate: TMDB must never be shown as Kinopoisk.
        const displayKpRating = hasConflictingNestedIdentity
            ? (item.kpRating || item.ratingKp || 0)
            : (movieObj.kpRating || movieObj.ratingKp || 0);
        const displayImdbRating = hasConflictingNestedIdentity
            ? (item.imdbRating || item.ratingImdb || 0)
            : (movieObj.imdbRating || movieObj.ratingImdb || 0);

        return {
            movie: {
                kinopoiskId: validMovieId,
                tmdbId: movieObj.tmdbId || null,
                imdbId: movieObj.imdbId || item.imdbId || '',
                isTmdbOnly: !bookmarkMovieId && !!movieObj.isTmdbOnly,
                name: movieObj.name || movieObj.movieTitle || movieObj.title || '',
                alternativeName: movieObj.alternativeName || movieObj.originalTitle || movieObj.originalName || movieObj.original_title || movieObj.original_name || movieObj.movieTitleEn || '',
                englishTitle: movieObj.englishTitle || movieObj.nameEn || movieObj.englishName || movieObj.movieTitleEn || movieObj.originalTitle || movieObj.original_title || movieObj.original_name || movieObj.alternativeName || '',
                searchTitle: movieObj.searchTitle || '',
                posterUrl: this.getCardPosterUrl(movieObj.posterUrl || movieObj.posterPath || movieObj.poster || ''),
                year: movieObj.year || movieObj.releaseYear || '',
                releaseDate: movieObj.releaseDate || movieObj.release_date || '',
                mediaType: movieObj.mediaType || movieObj.type || 'movie',
                type: movieObj.type || movieObj.mediaType || 'movie',
                // Discovery cards carry TMDB genre numbers; name them so the card shows «год · жанр».
                genres: this.genreNamesFor(movieObj),
                kpRating: displayKpRating,
                imdbRating: displayImdbRating,
                description: movieObj.description || ''
            },
            id: item.id || item.ratingId || null,
            movieId: validMovieId,
            rating: item.rating || 0,
            averageRating: item.avgRating || item.averageRating || 0,
            ratingsCount: item.ratingsCount || 0,
            isWatching: !!options.isWatching,
            isInWatchlist: !!options.isInWatchlist
        };
    }


    /**
     * Escape special characters for HTML output
     * @param {string} str
     * @returns {string}
     */
    escapeHtml(str) {
        if (str === null || str === undefined || str === '') return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }
}

if (typeof window !== 'undefined') {
    window.HomeRenderer = HomeRenderer;
}
