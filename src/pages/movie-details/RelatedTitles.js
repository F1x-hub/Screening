/**
 * Related titles on Movie Details: the history section («<Франшиза> — вся история»:
 * the TMDB collection merged with Kinopoisk sequels and prequels) and «Похожие», with
 * their placeholders, personal marks, lazy loading, late patches and folded states.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsRelatedTitles(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

const RAIL_FILM_ICON = '<svg data-icon="FILM" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg>';
// Images that fade in through Utils.bindImageReveal once loaded (one document observer).
const RAIL_REVEAL_SELECTOR = '.md-rail-img';
// Fewer titles than this fold their section away instead of showing a near-empty rail.
const MIN_HISTORY_ITEMS = 2;
const MIN_SIMILAR_CARDS = 4;
// «Скрыть просмотренные» in «Похожие»: '1' while on.
const HIDE_WATCHED_SIMILAR_KEY = 'movie_details_hide_watched_similar';

class MovieDetailsRelatedTitlesMethods {
    /**
     * Prev/next buttons of a rail. They stay hidden until syncRailNavs() sees overflow.
     * @param {string} railId - id of the scrolling element the buttons control
     * @param {string} [navId]
     */
    renderRailNav(railId, navId = '') {
        const idAttr = navId ? ` id="${navId}"` : '';
        return `
                    <div class="md-rail-nav"${idAttr} data-rail-nav="${railId}" hidden>
                        <button type="button" class="icon-btn icon-btn--outline movie-carousel-btn movie-carousel-btn--prev" data-action="scroll-rail" data-direction="prev" aria-controls="${railId}" aria-label="Предыдущие">
                            <svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>
                        </button>
                        <button type="button" class="icon-btn icon-btn--outline movie-carousel-btn movie-carousel-btn--next" data-action="scroll-rail" data-direction="next" aria-controls="${railId}" aria-label="Следующие">
                            <svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>
                        </button>
                    </div>`;
    }

    /** Neutral poster stand-in: theme surface with the film icon in the middle. */
    renderRailPosterPlaceholder() {
        return `<div class="md-rail-placeholder" aria-hidden="true">${RAIL_FILM_ICON}</div>`;
    }

    /** Scrolls the rail a `scroll-rail` button controls by three quarters of its width. */
    scrollRail(button) {
        const rail = button ? document.getElementById(button.getAttribute('aria-controls') || '') : null;
        if (!rail || typeof rail.scrollBy !== 'function') return;
        const direction = button.dataset.direction === 'prev' ? -1 : 1;
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        rail.scrollBy({ left: direction * rail.clientWidth * 0.75, behavior: reduceMotion ? 'auto' : 'smooth' });
    }

    /** Shows each rail's buttons only while the rail overflows. Reads first, then writes. */
    syncRailNavs() {
        if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
        const navs = Array.from(document.querySelectorAll('[data-rail-nav]'));
        const overflows = navs.map(nav => {
            const rail = document.getElementById(nav.dataset.railNav);
            return Boolean(rail && rail.scrollWidth > rail.clientWidth + 1);
        });
        navs.forEach((nav, index) => {
            if (nav.hidden === overflows[index]) nav.hidden = !overflows[index];
        });
    }

    /** Coalesces rail checks after renders and patches into one frame. */
    scheduleRailNavSync() {
        if (this.railNavSyncPending) return;
        this.railNavSyncPending = true;
        const run = () => {
            this.railNavSyncPending = false;
            this.syncRailNavs();
        };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 0);
    }

    /**
     * Once per page: rail images fade in after load (cached ones at once) and
     * rail buttons follow the container's width.
     */
    setupRelatedRails(container) {
        if (!container) return;
        if (typeof Utils !== 'undefined') Utils.bindImageReveal?.(container, RAIL_REVEAL_SELECTOR);
        if (!this.railResizeObserver && typeof ResizeObserver === 'function') {
            this.railResizeObserver = new ResizeObserver(() => this.scheduleRailNavSync());
            this.railResizeObserver.observe(container);
        }
        this.scheduleRailNavSync();
    }

    getRelatedContentIdentity(item, { allowGenericKinopoiskId = false } = {}) {
        if (typeof FranchiseService !== 'undefined' && typeof FranchiseService.getStableIdentity === 'function') {
            return FranchiseService.getStableIdentity(item, { allowGenericKinopoiskId });
        }

        const normalizeId = (value) => {
            const numericId = Number(value);
            return Number.isInteger(numericId) && numericId > 0 ? numericId : null;
        };
        const kpCandidates = [item?.kinopoiskId, item?.filmId, item?.movieId];
        if (allowGenericKinopoiskId) kpCandidates.push(item?.id);
        return {
            kinopoiskId: kpCandidates.map(normalizeId).find(Boolean) || null,
            tmdbId: normalizeId(item?.tmdbId ?? item?.externalId?.tmdb ?? item?.externalIds?.tmdb)
        };
    }

    relatedContentItemsMatch(left, right, leftOptions = {}, rightOptions = {}) {
        const leftIdentity = this.getRelatedContentIdentity(left, leftOptions);
        const rightIdentity = this.getRelatedContentIdentity(right, rightOptions);
        if (leftIdentity.kinopoiskId && rightIdentity.kinopoiskId) {
            return leftIdentity.kinopoiskId === rightIdentity.kinopoiskId;
        }
        return Boolean(
            leftIdentity.tmdbId &&
            rightIdentity.tmdbId &&
            leftIdentity.tmdbId === rightIdentity.tmdbId
        );
    }

    deduplicateRelatedContent(items, { allowGenericKinopoiskId = false } = {}) {
        if (!Array.isArray(items)) return [];
        const accepted = [];
        return items.filter(item => {
            const identity = this.getRelatedContentIdentity(item, { allowGenericKinopoiskId });
            if (!identity.kinopoiskId && !identity.tmdbId) return true;
            if (accepted.some(existing => this.relatedContentItemsMatch(
                existing,
                item,
                { allowGenericKinopoiskId },
                { allowGenericKinopoiskId }
            ))) return false;
            accepted.push(item);
            return true;
        });
    }


    /** Short stable key of rendered relation cards (djb2). */
    hashRelationsMarkup(markup) {
        let hash = 5381;
        for (let index = 0; index < markup.length; index++) {
            hash = ((hash << 5) + hash + markup.charCodeAt(index)) | 0;
        }
        return (hash >>> 0).toString(36);
    }

    /** A localized string with `{name}` placeholders; the fallback covers a missing key. */
    relatedText(key, fallback, params = null) {
        let text = typeof i18n !== 'undefined' && typeof i18n?.get === 'function' ? i18n.get(key) : '';
        if (!text || text === key || typeof text !== 'string') text = fallback;
        if (params) text = text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
        return text;
    }

    /** A score as people write it: 8, 7.5. */
    formatPersonalScore(value) {
        const score = Number(value);
        if (!Number.isFinite(score) || score <= 0) return '';
        return Number.isInteger(score) ? String(score) : score.toFixed(1);
    }

    // ------------------------------------------------------------------
    // Collapsing sections and status rows (shared by history and «Похожие»)
    // ------------------------------------------------------------------

    /**
     * Folds a section away (its height animates to zero) or opens it again. The
     * section stays in the DOM, so a later patch can open it without a jump.
     */
    setRailSectionCollapsed(section, collapsed) {
        if (!section) return;
        const isCollapsed = section.dataset.collapsed === 'true';
        if (collapsed !== isCollapsed) {
            if (collapsed) section.dataset.collapsed = 'true';
            else delete section.dataset.collapsed;
            section.toggleAttribute?.('inert', collapsed);
            if (collapsed) section.setAttribute('aria-hidden', 'true');
            else section.removeAttribute('aria-hidden');
        }
        this.scheduleRailNavSync();
    }

    /** Opens a section inserted after the first paint from zero height, not in one frame. */
    revealRailSection(section) {
        if (!section) return;
        this.setRailSectionCollapsed(section, true);
        const open = () => this.setRailSectionCollapsed(section, false);
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(open));
        else setTimeout(open, 0);
    }

    /** One line in place of a rail: what happened and, when it helps, a retry button. */
    renderRailStatus(message, { action = '', label = '' } = {}) {
        const button = action
            ? `<button type="button" class="btn btn-secondary md-rail-status-btn" data-action="${action}">${this.escapeHtml(label)}</button>`
            : '';
        return `<div class="md-rail-status" role="status"><span class="md-rail-status-text">${this.escapeHtml(message)}</span>${button}</div>`;
    }

    /** Placeholder cards of the history rail: the real card's poster and two text rows. */
    renderHistorySkeletons(count = 4) {
        let html = '';
        for (let index = 0; index < count; index++) {
            html += `
                <div class="md-skeleton-card md-rail-card" aria-hidden="true">
                    <div class="md-rail-thumb md-skeleton"></div>
                    <div class="md-rail-info">
                        <span class="md-rail-meta"><span class="md-skeleton md-skeleton-bar md-skeleton-bar--short"></span></span>
                        <span class="md-rail-title"><span class="md-skeleton md-skeleton-bar"></span></span>
                    </div>
                </div>`;
        }
        return html;
    }

    // ------------------------------------------------------------------
    // Personal marks: bookmarks and own scores, one batch per section
    // ------------------------------------------------------------------

    getRelatedFirebaseManager() {
        if (typeof firebaseManager !== 'undefined' && firebaseManager) return firebaseManager;
        return typeof window !== 'undefined' && window.firebaseManager ? window.firebaseManager : null;
    }

    /**
     * The signed-in viewer's bookmarks and scores for these Kinopoisk IDs, read in one
     * batch each. Null when nobody is signed in. A failed read leaves its part empty:
     * a mark is drawn only from data that was actually read.
     * @param {Array<number|string>} ids
     * @returns {Promise<{bookmarks: Object, marks: Map<string, {rating: number, status: string, watched: boolean, plan: boolean}>}|null>}
     */
    async readPersonalMarks(ids) {
        const fbMgr = this.getRelatedFirebaseManager();
        const user = this.currentUser || fbMgr?.auth?.currentUser || null;
        if (!user?.uid) return null;
        const movieIds = [...new Set((ids || []).map(Number).filter(id => Number.isInteger(id) && id > 0))];
        const result = { bookmarks: {}, marks: new Map() };
        if (movieIds.length === 0) return result;

        const favoriteService = fbMgr?.getFavoriteService?.() || null;
        const ratingService = fbMgr?.getRatingService?.() || null;
        const [bookmarksRead, ratingsRead] = await Promise.allSettled([
            typeof favoriteService?.getBookmarksBatch === 'function' ? favoriteService.getBookmarksBatch(user.uid, movieIds) : {},
            typeof ratingService?.getUserRatingsForMovies === 'function' ? ratingService.getUserRatingsForMovies(user.uid, movieIds) : new Map()
        ]);
        if (bookmarksRead.status === 'rejected') console.warn('[MovieDetails] Bookmarks batch for related titles failed:', bookmarksRead.reason);
        if (ratingsRead.status === 'rejected') console.warn('[MovieDetails] Ratings batch for related titles failed:', ratingsRead.reason);
        const bookmarks = bookmarksRead.status === 'fulfilled' && bookmarksRead.value ? bookmarksRead.value : {};
        const ratings = ratingsRead.status === 'fulfilled' && ratingsRead.value instanceof Map ? ratingsRead.value : new Map();
        result.bookmarks = bookmarks;

        movieIds.forEach(id => {
            const bookmark = bookmarks[id] || bookmarks[String(id)] || null;
            // The legacy «favorite» status is «watched» with a heart.
            const status = bookmark?.status === 'favorite' ? 'watched' : (bookmark?.status || '');
            const rating = Number(ratings.get(String(id))?.rating) || 0;
            if (!status && rating <= 0) return;
            result.marks.set(String(id), {
                rating: rating > 0 ? rating : 0,
                status,
                watched: status === 'watched' || rating > 0,
                plan: status === 'plan_to_watch'
            });
        });
        return result;
    }

    // ------------------------------------------------------------------
    // «<Франшиза> — вся история»: the TMDB collection and Kinopoisk relations
    // ------------------------------------------------------------------

    /** The collection's display name, or null when the movie has none. */
    getHistoryCollection(movie) {
        const collectionId = Number(movie?.collection?.tmdbId) || null;
        const rawName = typeof movie?.collection?.name === 'string' ? movie.collection.name.trim() : '';
        if (!collectionId || !rawName) return null;
        return { id: collectionId, name: this.cleanFranchiseName(rawName) || rawName };
    }

    historyKindOf(type, isSeries = false) {
        if (isSeries === true) return 'series';
        const value = String(type || '').toLowerCase();
        return ['tv-series', 'mini-series', 'animated-series', 'cartoon-series', 'tv', 'series'].includes(value) ? 'series' : 'film';
    }

    historyRelationOf(relationType) {
        const value = String(relationType || '').toUpperCase().replace(/[\s-]/g, '_');
        if (value === 'PREQUEL') return 'prequel';
        if (value === 'SEQUEL') return 'sequel';
        if (value === 'SPIN_OFF' || value === 'SPINOFF') return 'spinoff';
        return '';
    }

    /** A Kinopoisk relation in the history's shape. */
    normalizeHistoryRelation(relation) {
        const identity = this.getRelatedContentIdentity(relation, { allowGenericKinopoiskId: true });
        const name = (i18n?.currentLocale === 'en' && relation?.enName)
            ? relation.enName
            : (relation?.name || relation?.alternativeName || relation?.enName || relation?.title || '');
        const year = relation?.year || (Array.isArray(relation?.releaseYears) && relation.releaseYears.length > 0 ? relation.releaseYears[0].start : '') || '';
        return {
            kinopoiskId: identity.kinopoiskId,
            tmdbId: identity.tmdbId,
            title: name || this.relatedText('movie_card.unknown_movie', 'Без названия'),
            posterUrl: relation?.poster?.previewUrl || relation?.poster?.url || relation?.posterUrl || '',
            year: Number(year) || null,
            releaseDate: '',
            kind: this.historyKindOf(relation?.type, relation?.isSeries),
            relation: this.historyRelationOf(relation?.relationType || relation?.relation),
            source: 'relation',
            unknownDateIsUpcoming: false
        };
    }

    /** A TMDB collection part in the history's shape. */
    normalizeHistoryPart(part) {
        const kinopoiskId = Number(part?.kinopoiskId) > 0 ? Number(part.kinopoiskId) : null;
        const year = Number(part?.year) || Number(String(part?.releaseDate || '').slice(0, 4)) || null;
        return {
            kinopoiskId,
            tmdbId: Number(part?.tmdbId) > 0 ? Number(part.tmdbId) : null,
            title: part?.title || part?.originalTitle || this.relatedText('movie_card.unknown_movie', 'Без названия'),
            posterUrl: part?.posterUrl || '',
            year,
            releaseDate: part?.releaseDate || '',
            kind: 'film',
            relation: '',
            source: 'collection',
            // A collection lists announced parts without a date; they are still to come.
            unknownDateIsUpcoming: true
        };
    }

    /** The page's own title in the history's shape. */
    normalizeHistoryCurrent(movie) {
        const name = (i18n?.currentLocale === 'en' && movie?.alternativeName) ? movie.alternativeName : (movie?.name || movie?.alternativeName || '');
        return {
            kinopoiskId: Number(movie?.kinopoiskId) > 0 ? Number(movie.kinopoiskId) : null,
            tmdbId: Number(movie?.tmdbId) > 0 ? Number(movie.tmdbId) : null,
            title: name || this.relatedText('movie_card.unknown_movie', 'Без названия'),
            posterUrl: /^https?:/.test(String(movie?.posterUrl || '')) ? movie.posterUrl : '',
            year: Number(movie?.year) || null,
            releaseDate: '',
            kind: this.historyKindOf(movie?.type, movie?.isSeries),
            relation: '',
            source: 'current',
            unknownDateIsUpcoming: false
        };
    }

    isHistoryItemCurrent(item, movie) {
        if (!item || !movie) return false;
        const movieKp = Number(movie.kinopoiskId) || null;
        const movieTmdb = Number(movie.tmdbId) || null;
        return Boolean((movieTmdb && item.tmdbId === movieTmdb) || (movieKp && item.kinopoiskId === movieKp));
    }

    isHistoryItemUpcoming(item, now = new Date()) {
        if (item.releaseDate) {
            const date = new Date(item.releaseDate);
            if (!Number.isNaN(date.getTime())) return date > now;
        }
        if (item.year) return item.year > now.getFullYear();
        return item.unknownDateIsUpcoming === true;
    }

    /**
     * One list for the whole story: collection parts, the Kinopoisk relations they do
     * not already cover (stable IDs only, never titles) and the page's own title,
     * ordered by year. Titles without a year go last in their source order.
     */
    buildHistoryItems(movie, franchiseParts = []) {
        const items = [];
        const add = item => {
            if (!item) return;
            const hasIdentity = Boolean(item.kinopoiskId || item.tmdbId);
            if (hasIdentity && items.some(existing => this.relatedContentItemsMatch(existing, item))) return;
            items.push(item);
        };
        this.deduplicateRelatedContent(franchiseParts).forEach(part => add(this.normalizeHistoryPart(part)));
        this.deduplicateRelatedContent(movie?.sequelsAndPrequels, { allowGenericKinopoiskId: true })
            .forEach(relation => add(this.normalizeHistoryRelation(relation)));
        if (movie && !items.some(item => this.isHistoryItemCurrent(item, movie))) add(this.normalizeHistoryCurrent(movie));

        const now = new Date();
        return items
            .map((item, order) => ({ ...item, order, current: this.isHistoryItemCurrent(item, movie), upcoming: false }))
            .map(item => ({ ...item, upcoming: !item.current && this.isHistoryItemUpcoming(item, now) }))
            .sort((left, right) => {
                const leftYear = left.year || Number.POSITIVE_INFINITY;
                const rightYear = right.year || Number.POSITIVE_INFINITY;
                if (leftYear !== rightYear) return leftYear - rightYear;
                const leftDate = String(left.releaseDate || '');
                const rightDate = String(right.releaseDate || '');
                if (leftDate && rightDate && leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
                return left.order - right.order;
            });
    }

    /** «2021 · фильм», «2024 · сериал, приквел». */
    getHistoryMeta(item) {
        const kind = item.kind === 'series'
            ? this.relatedText('movie_details.history.kind_series', 'сериал')
            : this.relatedText('movie_details.history.kind_film', 'фильм');
        const relationLabels = {
            prequel: this.relatedText('movie_details.history.relation_prequel', 'приквел'),
            sequel: this.relatedText('movie_details.history.relation_sequel', 'сиквел'),
            spinoff: this.relatedText('movie_details.history.relation_spinoff', 'спин-офф')
        };
        const type = item.relation && relationLabels[item.relation] ? `${kind}, ${relationLabels[item.relation]}` : kind;
        return [item.year || '', type].filter(Boolean).join(' · ');
    }

    /**
     * The poster badge: «Сейчас» for this page's title, «Смотрел · 8» for a title the
     * viewer watched or scored, «Скоро» for one still to come, nothing otherwise.
     */
    getHistoryBadge({ current = false, upcoming = false } = {}, mark = null) {
        if (current) return { kind: 'current', text: this.relatedText('movie_details.history.badge_current', 'Сейчас') };
        if (mark?.watched) {
            const score = this.formatPersonalScore(mark.rating);
            return {
                kind: 'watched',
                text: score
                    ? this.relatedText('movie_details.history.badge_watched_rated', 'Смотрел · {rating}', { rating: score })
                    : this.relatedText('movie_details.history.badge_watched', 'Смотрел')
            };
        }
        if (upcoming) return { kind: 'soon', text: this.relatedText('movie_details.history.badge_soon', 'Скоро') };
        return null;
    }

    renderHistoryBadge(badge) {
        return badge ? `<span class="md-history-badge md-history-badge--${badge.kind}">${this.escapeHtml(badge.text)}</span>` : '';
    }

    renderHistoryCard(item) {
        const kpId = item.kinopoiskId;
        const linked = Boolean(kpId) && !item.current;
        const tag = linked ? 'a' : 'div';
        const classes = ['md-history-card', 'md-rail-card'];
        if (item.current) classes.push('is-current');
        if (item.upcoming) classes.push('is-upcoming');
        if (!kpId && !item.current) classes.push('is-inert');
        const attributes = [
            linked ? `href="movie-details.html?movieId=${kpId}"` : '',
            kpId ? `data-kinopoisk-id="${kpId}"` : '',
            item.tmdbId ? `data-tmdb-id="${item.tmdbId}"` : '',
            item.current ? 'aria-current="true" data-current="true"' : '',
            item.upcoming ? 'data-upcoming="true"' : '',
            `data-source="${item.source}"`
        ].filter(Boolean).join(' ');
        // Kinopoisk posters can be rescued by the sequel scrape; TMDB ones fall back at once.
        const fallback = item.source === 'relation' ? 'sequel-poster' : 'franchise-poster';
        const poster = item.posterUrl
            ? `<img src="${this.escapeHtml(item.posterUrl)}" alt="${this.escapeHtml(item.title)}" class="md-rail-img" loading="lazy" decoding="async" data-fallback="${fallback}"${fallback === 'sequel-poster' ? ` data-sequel-id="${kpId || ''}" data-year="${this.escapeHtml(item.year || '')}"` : ''}>`
            : this.renderRailPosterPlaceholder();
        return `
                    <${tag} class="${classes.join(' ')}" ${attributes}>
                        <div class="md-rail-thumb">
                            ${poster}
                            ${this.renderHistoryBadge(this.getHistoryBadge(item))}
                        </div>
                        <div class="md-rail-info">
                            <span class="md-rail-meta">${this.escapeHtml(this.getHistoryMeta(item))}</span>
                            <span class="md-rail-title" title="${this.escapeHtml(item.title)}">${this.escapeHtml(item.title)}</span>
                        </div>
                    </${tag}>`;
    }

    /**
     * The history section. With a collection whose parts are not loaded yet
     * (`franchiseParts` undefined) its rail holds skeletons; otherwise it holds the
     * merged cards. Nothing when there is no story of at least two titles.
     */
    renderHistorySection(movie, franchiseParts = undefined) {
        if (!movie) return '';
        const collection = this.getHistoryCollection(movie);
        const relations = this.deduplicateRelatedContent(movie.sequelsAndPrequels, { allowGenericKinopoiskId: true })
            .filter(item => !this.relatedContentItemsMatch(item, movie, { allowGenericKinopoiskId: true }, { allowGenericKinopoiskId: true }));
        if (!collection && relations.length === 0) {
            this.logFranchiseDebug('F_PLACEHOLDER', { decision: 'skip-no-history', kinopoiskId: movie.kinopoiskId || movie.id || null });
            return '';
        }

        let railHtml;
        let key = '';
        let count = 0;
        if (collection && !Array.isArray(franchiseParts)) {
            railHtml = this.renderHistorySkeletons(4);
        } else {
            const items = this.buildHistoryItems(movie, franchiseParts || []);
            if (items.length < MIN_HISTORY_ITEMS) return '';
            railHtml = items.map(item => this.renderHistoryCard(item)).join('');
            key = this.hashRelationsMarkup(railHtml);
            count = items.length;
        }

        const title = collection
            ? this.relatedText('movie_details.history.title', '{name} — вся история', { name: collection.name })
            : this.relatedText('movie_details.history.title_related', 'Связанные фильмы и сериалы');
        const label = this.relatedText('movie_details.history.label', 'Франшиза и связанное');
        // Patches compare data-history-key, not live markup: the image reveal and the
        // rail buttons change attributes after mount.
        return `
            <section class="md-history-section md-rail-section md-collapsible" id="movieHistorySection" aria-labelledby="movieHistoryTitle"${collection ? ` data-collection-id="${collection.id}"` : ''} data-history-key="${key}" data-history-count="${count}">
                <div class="md-collapsible-body">
                    <div class="md-rail-header md-history-header">
                        <div class="md-history-heading">
                            <span class="md-section-label">${this.escapeHtml(label)}</span>
                            <h2 class="md-section-title" id="movieHistoryTitle">${this.escapeHtml(title)}</h2>
                        </div>
                        <div class="md-rail-aside">
                            <div class="md-history-progress" hidden>
                                <span class="md-history-progress-text"></span>
                                <span class="md-history-progress-track" aria-hidden="true"><span class="md-history-progress-fill"></span></span>
                            </div>
                            ${this.renderRailNav('movieHistoryRail', 'movieHistoryNav')}
                        </div>
                    </div>
                    <div class="md-rail md-history-rail" id="movieHistoryRail" tabindex="0" role="region" aria-label="${this.escapeHtml(title)}">
                        ${railHtml}
                    </div>
                </div>
            </section>
        `;
    }

    /** What makes two renders of the section the same: collection, title and cards. */
    getHistorySignature(section) {
        if (!section) return '';
        return [
            section.dataset.collectionId || '',
            section.querySelector('#movieHistoryTitle')?.textContent || '',
            section.dataset.historyKey || ''
        ].join('|');
    }

    /**
     * Brings the mounted history in line with the movie (a late collection, changed
     * relations, a same-movie rerender). Same content keeps the mounted section; no
     * story folds it away instead of removing it in one frame.
     */
    patchHistorySection(movie) {
        const parent = typeof document !== 'undefined' ? document.querySelector?.('.movie-detail-description') : null;
        if (!parent || !movie) return;
        const movieId = String(movie.kinopoiskId || movie.id || '');
        const collectionId = Number(movie.collection?.tmdbId) || null;
        if (this.franchiseState && this.franchiseState.collectionId !== collectionId) this.franchiseState = null;
        const state = this.franchiseState;
        const settled = collectionId && state?.movieId === movieId && (state.status === 'ready' || state.status === 'empty');
        const html = this.renderHistorySection(movie, settled ? (state.data || []) : undefined);
        const holder = document.createElement('div');
        holder.innerHTML = html;
        const next = holder.querySelector('#movieHistorySection');
        const current = document.getElementById('movieHistorySection');

        if (current) {
            if (!next) {
                this.setRailSectionCollapsed(current, true);
            } else if (this.getHistorySignature(current) !== this.getHistorySignature(next)) {
                const wasCollapsed = current.dataset.collapsed === 'true';
                current.replaceWith(next);
                if (wasCollapsed) this.revealRailSection(next);
            } else if (current.dataset.collapsed === 'true') {
                this.setRailSectionCollapsed(current, false);
            }
        } else if (next) {
            const anchor = parent.querySelector('#movieRecommendationsSection, .md-section-divider, #userRatingsSection');
            if (anchor) anchor.before(next);
            else parent.appendChild(next);
            this.revealRailSection(next);
        }

        const mounted = document.getElementById('movieHistorySection');
        if (mounted?.querySelector('.md-history-card')) void this.loadHistoryMarks(movie);
        this.scheduleRailNavSync();
    }

    /** Puts the merged cards into the mounted rail, or folds the section when the story is too short. */
    renderHistoryInto(movie, franchiseParts) {
        const section = document.getElementById('movieHistorySection');
        const rail = document.getElementById('movieHistoryRail');
        if (!section || !rail) return 0;
        const items = this.buildHistoryItems(movie, franchiseParts || []);
        if (items.length < MIN_HISTORY_ITEMS) {
            this.setRailSectionCollapsed(section, true);
            return items.length;
        }
        const cardsHtml = items.map(item => this.renderHistoryCard(item)).join('');
        const key = this.hashRelationsMarkup(cardsHtml);
        if (section.dataset.historyKey !== key || !rail.querySelector('.md-history-card')) {
            rail.innerHTML = cardsHtml;
            section.dataset.historyKey = key;
        }
        section.dataset.historyCount = String(items.length);
        this.setRailSectionCollapsed(section, false);
        void this.loadHistoryMarks(movie);
        this.scheduleRailNavSync();
        return items.length;
    }

    /**
     * Reads the viewer's marks for the history cards once per title and patches
     * the badges and the progress. The section is drawn before, without them.
     */
    async loadHistoryMarks(movie = this.selectedMovie) {
        const section = document.getElementById('movieHistorySection');
        if (!section || !movie) return;
        const pageContext = this.capturePageContext(movie);
        const movieId = String(movie.kinopoiskId || movie.id || '');
        if (this.historyMarks?.movieId !== movieId) this.historyMarks = { movieId, marks: new Map(), signedIn: false };
        const cache = this.historyMarks;
        const ids = [...new Set(Array.from(section.querySelectorAll('.md-history-card[data-kinopoisk-id]'))
            .map(card => card.dataset.kinopoiskId))];
        const missing = ids.filter(id => !cache.marks.has(id));
        if (missing.length > 0) {
            const result = await this.readPersonalMarks(missing);
            if (!this.isPageContextCurrent(pageContext) || this.historyMarks !== cache) return;
            if (result) {
                cache.signedIn = true;
                missing.forEach(id => cache.marks.set(id, result.marks.get(id) || null));
            }
        }
        this.applyHistoryMarks();
    }

    /** Badges and «Вы посмотрели X из Y вышедших» from the cached marks. */
    applyHistoryMarks() {
        const section = typeof document !== 'undefined' ? document.getElementById('movieHistorySection') : null;
        if (!section) return;
        const movieId = String(this.selectedMovie?.kinopoiskId || this.selectedMovie?.id || '');
        const cache = this.historyMarks?.movieId === movieId ? this.historyMarks : null;
        const cards = Array.from(section.querySelectorAll('.md-history-card'));
        let released = 0;
        let watched = 0;
        cards.forEach(card => {
            const mark = cache?.marks.get(card.dataset.kinopoiskId || '') || null;
            const flags = { current: card.dataset.current === 'true', upcoming: card.dataset.upcoming === 'true' };
            if (!flags.upcoming) {
                released += 1;
                if (mark?.watched) watched += 1;
            }
            const badge = this.getHistoryBadge(flags, mark);
            const thumb = card.querySelector('.md-rail-thumb');
            const currentBadge = thumb?.querySelector('.md-history-badge');
            const nextHtml = this.renderHistoryBadge(badge);
            if (!thumb || (currentBadge?.outerHTML || '') === nextHtml) return;
            currentBadge?.remove();
            if (nextHtml) thumb.insertAdjacentHTML('beforeend', nextHtml);
        });

        const progress = section.querySelector('.md-history-progress');
        if (!progress) return;
        const show = Boolean(cache?.signedIn) && released >= MIN_HISTORY_ITEMS;
        progress.hidden = !show;
        if (!show) return;
        const text = this.relatedText('movie_details.history.progress', 'Вы посмотрели {watched} из {total} вышедших', { watched, total: released });
        const textEl = progress.querySelector('.md-history-progress-text');
        if (textEl && textEl.textContent !== text) textEl.textContent = text;
        const fill = progress.querySelector('.md-history-progress-fill');
        if (fill) fill.style.width = `${Math.round((watched / released) * 100)}%`;
    }

    // ------------------------------------------------------------------
    // «Похожие»
    // ------------------------------------------------------------------

    /**
     * Resolve localized recommendations section title based on media classification.
     * @param {Object} movie
     * @returns {string}
     */
    getRecommendationsSectionTitle(movie) {
        const classifier = (typeof MediaClassifier !== 'undefined')
            ? MediaClassifier
            : (typeof globalThis !== 'undefined' && globalThis.MediaClassifier ? globalThis.MediaClassifier : null);

        const section = classifier ? classifier.classifyHomeMedia(movie) : 'film';

        if (section === 'series') {
            return i18n.get('movie_details.similar_series') || 'Похожие сериалы';
        }
        if (section === 'cartoon') {
            return i18n.get('movie_details.similar_cartoons') || 'Похожие мультфильмы';
        }
        if (section === 'anime') {
            return i18n.get('movie_details.similar_anime') || 'Похожее';
        }
        return i18n.get('movie_details.similar_movies') || 'Похожие фильмы';
    }

    isHideWatchedSimilar() {
        if (typeof this.hideWatchedSimilarOverride === 'boolean') return this.hideWatchedSimilarOverride;
        try {
            return globalThis.localStorage?.getItem(HIDE_WATCHED_SIMILAR_KEY) === '1';
        } catch {
            return false;
        }
    }

    /**
     * Render lightweight placeholder with skeleton cards for recommendations.
     * @param {Object} movie
     * @returns {string}
     */
    renderRecommendationsSectionPlaceholder(movie) {
        if (!movie) return '';
        const sectionTitle = this.getRecommendationsSectionTitle(movie);
        const hideWatched = this.isHideWatchedSimilar();

        return `
            <section class="movie-recommendations-section md-rail-section md-collapsible" id="movieRecommendationsSection" data-movie-id="${movie.kinopoiskId}" aria-labelledby="movieRecommendationsTitle">
                <div class="md-collapsible-body">
                    <div class="movie-recommendations-header md-rail-header">
                        <h2 class="movie-recommendations-title md-section-title" id="movieRecommendationsTitle">${this.escapeHtml(sectionTitle)}</h2>
                        <div class="md-rail-aside">
                            <button type="button" class="md-switch" id="movieSimilarHideWatched" role="switch" aria-checked="${hideWatched}" data-action="toggle-hide-watched-similar" hidden>
                                <span class="toggle-switch" aria-hidden="true"><span class="toggle-slider"></span></span>
                                <span class="md-switch-label">${this.escapeHtml(this.relatedText('movie_details.similar.hide_watched', 'Скрыть просмотренные'))}</span>
                            </button>
                            ${this.renderRailNav('movieRecommendationsCarousel', 'movieRecommendationsNav')}
                        </div>
                    </div>
                    <div class="movie-recommendations-carousel md-rail" id="movieRecommendationsCarousel" tabindex="0" role="region" aria-label="${this.escapeHtml(sectionTitle)}">
                        ${this.renderRecommendationSkeletons(5)}
                    </div>
                    <p class="md-rail-empty" id="movieSimilarAllWatched" role="status" hidden>${this.escapeHtml(this.relatedText('movie_details.similar.all_watched', 'Всё похожее вы уже посмотрели'))}</p>
                </div>
            </section>
        `;
    }

    /**
     * Placeholder cards with MovieCard's own structure and classes, so the cards
     * that replace them take exactly the same room.
     * @param {number} [count=5]
     * @returns {string}
     */
    renderRecommendationSkeletons(count = 5) {
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="movie-card-component mc-variant-search md-similar-skeleton" aria-hidden="true">
                    <div class="mc-poster-container md-skeleton"></div>
                    <div class="mc-content">
                        <div class="mc-title-row"><span class="mc-title"><span class="md-skeleton md-skeleton-bar"></span></span></div>
                        <div class="mc-meta-subtitle"><span class="md-skeleton md-skeleton-bar md-skeleton-bar--short"></span></div>
                    </div>
                </div>
            `;
        }
        return html;
    }

    /** «Похожие» could not load: the section keeps its place with a retry row. */
    showSimilarError() {
        const carousel = document.getElementById('movieRecommendationsCarousel');
        if (!carousel) return;
        carousel.innerHTML = this.renderRailStatus(
            this.relatedText('movie_details.similar.error', 'Похожие не загрузились.'),
            { action: 'retry-similar', label: this.relatedText('movie_details.similar.retry', 'Повторить') }
        );
        document.getElementById('movieSimilarAllWatched')?.setAttribute('hidden', '');
        const toggle = document.getElementById('movieSimilarHideWatched');
        if (toggle) toggle.hidden = true;
        this.scheduleRailNavSync();
    }

    /** The «Повторить» button of «Похожие»: skeletons again, then a fresh request. */
    retrySimilar() {
        const movie = this.selectedMovie;
        if (!movie) return;
        const movieId = String(movie.kinopoiskId || movie.id);
        const state = this.recommendationsState;
        if (state?.movieId === movieId && state.status === 'failed') state.status = 'idle';
        const carousel = document.getElementById('movieRecommendationsCarousel');
        if (carousel) carousel.innerHTML = this.renderRecommendationSkeletons(5);
        void this.loadRecommendationsAsync(movie);
    }

    /**
     * «Скрыть просмотренные»: hides watched or scored cards; with fewer than four
     * left the rail gives way to one line instead of an almost empty strip.
     */
    applyHideWatchedSimilar() {
        const carousel = document.getElementById('movieRecommendationsCarousel');
        if (!carousel) return;
        const hide = this.isHideWatchedSimilar();
        const toggle = document.getElementById('movieSimilarHideWatched');
        if (toggle) toggle.setAttribute('aria-checked', String(hide));
        const cards = Array.from(carousel.querySelectorAll('.movie-card-component:not(.md-similar-skeleton)'));
        let visible = 0;
        cards.forEach(card => {
            const hidden = hide && card.dataset.personalWatched === 'true';
            if (card.hidden !== hidden) card.hidden = hidden;
            if (!hidden) visible += 1;
        });
        const empty = document.getElementById('movieSimilarAllWatched');
        const showEmpty = hide && cards.length > 0 && visible < MIN_SIMILAR_CARDS;
        if (carousel.hidden !== showEmpty) carousel.hidden = showEmpty;
        if (empty && empty.hidden !== !showEmpty) empty.hidden = !showEmpty;
        this.scheduleRailNavSync();
    }

    toggleHideWatchedSimilar() {
        const next = !this.isHideWatchedSimilar();
        try {
            if (next) globalThis.localStorage?.setItem(HIDE_WATCHED_SIMILAR_KEY, '1');
            else globalThis.localStorage?.removeItem(HIDE_WATCHED_SIMILAR_KEY);
        } catch {
            // Without storage the switch still works for this page.
        }
        this.hideWatchedSimilarOverride = next;
        this.applyHideWatchedSimilar();
    }

    /** The poster label of «Похожие»: «Ваша 8» for a scored title, «В планах» for the watchlist. */
    getSimilarPersonalMark(mark) {
        const score = this.formatPersonalScore(mark?.rating);
        if (score) return this.relatedText('movie_details.similar.mark_rated', 'Ваша {rating}', { rating: score });
        if (mark?.plan) return this.relatedText('movie_details.similar.mark_plan', 'В планах');
        return '';
    }

    /**
     * Observe recommendation section or trigger deferred async load.
     * @param {Object} movie
     */
    observeOrLoadRecommendations(movie) {
        if (!movie) return;
        const sectionEl = document.getElementById('movieRecommendationsSection');
        if (!sectionEl) return;

        const scheduleLoad = () => {
            const load = () => {
                if (sectionEl.isConnected) this.loadRecommendationsAsync(movie);
            };

            // Let the first content frame and critical enrichment work settle
            // before starting the browser-context Kinopoisk scrape.
            if (typeof requestIdleCallback === 'function') {
                requestIdleCallback(load, { timeout: 1200 });
            } else {
                setTimeout(load, 120);
            }
        };

        if (typeof IntersectionObserver !== 'undefined') {
            if (this.recommendationsObserver) {
                this.recommendationsObserver.disconnect();
            }
            this.recommendationsObserver = new IntersectionObserver((entries) => {
                const entry = entries[0];
                if (entry && entry.isIntersecting) {
                    this.recommendationsObserver.disconnect();
                    this.recommendationsObserver = null;
                    scheduleLoad();
                }
            }, { rootMargin: '300px' });
            this.recommendationsObserver.observe(sectionEl);
        } else {
            scheduleLoad();
        }
    }

    /**
     * Asynchronously fetch, deduplicate, and render recommendations in MovieDetails.
     * @param {Object} movie
     */
    async loadRecommendationsAsync(movie) {
        if (!movie) return;
        const movieId = String(movie.kinopoiskId || movie.id);
        const pageContext = this.capturePageContext(movie);
        const state = this.recommendationsState || (this.recommendationsState = { movieId: null, status: 'idle', data: null });
        if (state.movieId === movieId && state.status === 'failed') {
            this.showSimilarError();
            return;
        }
        if (state.movieId === movieId && state.status === 'empty') {
            this.setRailSectionCollapsed(document.getElementById('movieRecommendationsSection'), true);
            return;
        }
        if (state.movieId === movieId && state.status === 'loading') return;

        let filteredRecs = state.movieId === movieId && state.status === 'ready' ? state.data : null;
        const recommendationUiTraceStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now();
        let recommendationLongTaskCount = 0;
        let recommendationLongTaskTotalMs = 0;
        let recommendationLongTaskObserver = null;
        try {
            if (typeof PerformanceObserver !== 'undefined') {
                recommendationLongTaskObserver = new PerformanceObserver((list) => {
                    list.getEntries().forEach(entry => {
                        recommendationLongTaskCount += 1;
                        recommendationLongTaskTotalMs += Number(entry.duration) || 0;
                    });
                });
                recommendationLongTaskObserver.observe({ type: 'longtask', buffered: false });
            }
        } catch {
            recommendationLongTaskObserver = null;
        }

        try {
            const fbMgr = this.getRelatedFirebaseManager();
            if (!filteredRecs) {
                const recService = (fbMgr && typeof fbMgr.getRecommendationService === 'function')
                    ? fbMgr.getRecommendationService()
                    : (this.recommendationService || (typeof RecommendationService !== 'undefined' ? new RecommendationService({
                        tmdbService: fbMgr?.getTMDBService?.(),
                        idMappingService: fbMgr?.getIdMappingService?.()
                    }) : null));

                if (!recService) {
                    state.movieId = movieId;
                    state.status = 'failed';
                    this.showSimilarError();
                    return;
                }

                state.movieId = movieId;
                state.status = 'loading';
                this.perf?.mark('md:recommendations-start');
                const recommendationsRequest = this.perf?.requestStart('RECOMMENDATIONS', { purpose: 'recommendations' });
                const rawRecs = await recService.getRecommendationsForMovie(movie, {
                    targetCount: 10,
                    minFallbackThreshold: 6
                });
                this.perf?.requestEnd(recommendationsRequest);
                if (!this.isPageContextCurrent(pageContext)) {
                    if (state.movieId === movieId && state.status === 'loading') state.status = 'idle';
                    return;
                }

                // The whole story already sits in the history section above.
                const excludedKpIds = new Set([Number(movie.kinopoiskId), Number(movie.id)]);
                (movie.sequelsAndPrequels || []).forEach(seq => excludedKpIds.add(Number(seq.id || seq.filmId || seq.kinopoiskId)));
                (this.franchiseState?.movieId === movieId ? this.franchiseState.data || [] : [])
                    .forEach(part => { if (Number(part?.kinopoiskId) > 0) excludedKpIds.add(Number(part.kinopoiskId)); });
                filteredRecs = Array.isArray(rawRecs)
                    ? rawRecs.filter(r => Number(r.kinopoiskId) > 0 && !excludedKpIds.has(Number(r.kinopoiskId)))
                    : [];
                state.data = filteredRecs;
                state.status = 'ready';
            }

            if (!this.isPageContextCurrent(pageContext)) return;
            const sectionEl = document.getElementById('movieRecommendationsSection');
            const carouselEl = document.getElementById('movieRecommendationsCarousel');

            // UI minimum viable count: 4. Too few folds the section away smoothly.
            if (filteredRecs.length < MIN_SIMILAR_CARDS) {
                state.status = 'empty';
                this.setRailSectionCollapsed(sectionEl, true);
                return;
            }

            if (carouselEl) {
                if (this.recommendationPosterObserver) {
                    this.recommendationPosterObserver.disconnect();
                    this.recommendationPosterObserver = null;
                }

                // Bookmarks (the card menu) and own scores (the poster mark) in one
                // batch each, before the cards replace the skeletons.
                let personal = null;
                try {
                    personal = await this.readPersonalMarks(filteredRecs.map(r => Number(r.kinopoiskId)));
                    if (!this.isPageContextCurrent(pageContext)) return;
                } catch (bErr) {
                    console.warn('[MovieDetails] Failed to load personal marks for recommendations:', bErr);
                    personal = null;
                }
                const bookmarksMap = personal?.bookmarks || {};
                carouselEl.replaceChildren();

                const renderStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now();
                const cardFragment = document.createDocumentFragment();
                const deferredPosterImages = [];
                const initialPosterCount = Math.min(4, filteredRecs.length);

                filteredRecs.forEach((rec, index) => {
                    const kpId = Number(rec.kinopoiskId);
                    const deferPoster = index >= initialPosterCount;
                    const bookmark = bookmarksMap ? bookmarksMap[kpId] : null;
                    const isFav = bookmark?.isFavorite === true || bookmark?.status === 'favorite';
                    const isWatch = bookmark?.status === 'watching';
                    const isPlan = bookmark?.status === 'plan_to_watch';
                    const isDone = bookmark?.status === 'watched' || bookmark?.status === 'favorite';
                    const mark = personal?.marks.get(String(kpId)) || null;

                    const card = MovieCard.create({
                        movie: {
                            kinopoiskId: kpId,
                            tmdbId: rec.tmdbId,
                            name: rec.name,
                            alternativeName: rec.alternativeName,
                            posterUrl: rec.posterUrl,
                            year: rec.year,
                            genres: rec.genres || RecommendationService.genreNames(rec.genreIds),
                            mediaType: rec.mediaType,
                            kpRating: rec.kpRating || rec.ratingKp,
                            imdbRating: rec.imdbRating,
                            kpVotes: rec.kpVotes,
                            imdbVotes: rec.imdbVotes
                        },
                        isFavorite: isFav,
                        isWatching: isWatch,
                        isInWatchlist: isPlan,
                        isWatched: isDone
                    }, {
                        variant: 'search',
                        showThreeDotMenu: true,
                        showFavorite: true,
                        showWatching: true,
                        showWatched: true,
                        showWatchlist: true,
                        showAddToCollection: true,
                        availableCollections: this.availableCollections,
                        lazyPoster: true,
                        deferPoster,
                        ratingBadges: 'kp',
                        personalMark: this.getSimilarPersonalMark(mark)
                    });
                    if (mark?.watched) card.dataset.personalWatched = 'true';

                    cardFragment.appendChild(card);

                    const posterImage = card.querySelector('.mc-poster');
                    if (posterImage) {
                        if (posterImage.dataset.deferredPosterUrl) {
                            deferredPosterImages.push(posterImage);
                        }
                        let posterMetricsLogged = false;
                        const logPosterMetrics = () => {
                            if (posterMetricsLogged) return;
                            // Deferred cards initially contain the tiny app icon;
                            // only measure the real poster after it is activated.
                            if (posterImage.dataset.deferredPosterUrl) return;
                            posterMetricsLogged = true;
                            const renderedWidth = posterImage.clientWidth || 0;
                            const renderedHeight = posterImage.clientHeight || 0;
                            const naturalWidth = posterImage.naturalWidth || 0;
                            const naturalHeight = posterImage.naturalHeight || 0;
                            const resourceEntry = typeof performance !== 'undefined'
                                && typeof performance.getEntriesByName === 'function'
                                ? performance.getEntriesByName(posterImage.currentSrc || posterImage.src).at(-1)
                                : null;
                            console.info('[RecommendationImageTrace]', {
                                kinopoiskId: kpId,
                                recommendationSource: rec.recommendationSource || 'unknown',
                                posterUrl: rec.posterUrl || null,
                                naturalWidth,
                                naturalHeight,
                                renderedWidth,
                                renderedHeight,
                                widthScale: renderedWidth > 0 ? Number((naturalWidth / renderedWidth).toFixed(2)) : null,
                                heightScale: renderedHeight > 0 ? Number((naturalHeight / renderedHeight).toFixed(2)) : null,
                                resourceDurationMs: resourceEntry?.duration ? Number(resourceEntry.duration.toFixed(2)) : null,
                                transferSize: resourceEntry?.transferSize || null,
                                encodedBodySize: resourceEntry?.encodedBodySize || null,
                                decodedBodySize: resourceEntry?.decodedBodySize || null
                            });
                        };

                        posterImage.addEventListener('load', logPosterMetrics, { once: true });
                        posterImage.addEventListener('error', () => {
                            console.warn('[RecommendationImageTrace] poster-load-failed', {
                                kinopoiskId: kpId,
                                posterUrl: rec.posterUrl || null
                            });
                        }, { once: true });
                        if (posterImage.complete) setTimeout(logPosterMetrics, 0);
                    }
                });

                const appendStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now();
                carouselEl.appendChild(cardFragment);
                const appendMs = (typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now()) - appendStartedAt;

                // The switch matters only to a signed-in viewer with marks to read.
                const toggle = document.getElementById('movieSimilarHideWatched');
                if (toggle) toggle.hidden = !personal;
                this.applyHideWatchedSimilar();

                // This read intentionally happens once, after the batch append,
                // so layout is not forced for every individual recommendation.
                const layoutStartedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now();
                const hasOverflow = carouselEl.scrollWidth > carouselEl.clientWidth + 10;
                const layoutMs = (typeof performance !== 'undefined' && typeof performance.now === 'function'
                    ? performance.now()
                    : Date.now()) - layoutStartedAt;

                console.info('[RecommendationRenderTrace]', {
                    stage: 'cards-mounted',
                    movieId,
                    cardCount: filteredRecs.length,
                    initialPosterCount,
                    deferredPosterCount: deferredPosterImages.length,
                    availableCollectionsCount: Array.isArray(this.availableCollections) ? this.availableCollections.length : 0,
                    buildMs: Number((appendStartedAt - renderStartedAt).toFixed(2)),
                    appendMs: Number(appendMs.toFixed(2)),
                    layoutMs: Number(layoutMs.toFixed(2)),
                    totalMs: Number(((typeof performance !== 'undefined' && typeof performance.now === 'function'
                        ? performance.now()
                        : Date.now()) - renderStartedAt).toFixed(2)),
                    domNodeCount: carouselEl.querySelectorAll('*').length,
                    hasOverflow
                });

                const activateDeferredPoster = (posterImage) => {
                    const sourceUrl = posterImage?.dataset?.deferredPosterUrl;
                    if (!sourceUrl || posterImage.dataset.posterLoading === 'true') return;

                    posterImage.dataset.posterLoading = 'true';
                    delete posterImage.dataset.deferredPosterUrl;
                    posterImage.src = sourceUrl;
                };

                if (deferredPosterImages.length > 0) {
                    if (typeof IntersectionObserver !== 'undefined') {
                        this.recommendationPosterObserver = new IntersectionObserver((entries) => {
                            entries.forEach(entry => {
                                if (!entry.isIntersecting) return;
                                activateDeferredPoster(entry.target);
                                this.recommendationPosterObserver?.unobserve(entry.target);
                            });
                        // About one and a half cards ahead, so a poster is decoded
                        // before it scrolls in. Wider margins made every deferred
                        // Kinopoisk poster decode during initial paint on short carousels.
                        }, { root: carouselEl, rootMargin: '0px 240px', threshold: 0.01 });
                        deferredPosterImages.forEach(posterImage => this.recommendationPosterObserver.observe(posterImage));
                    } else {
                        deferredPosterImages.forEach((posterImage, index) => {
                            setTimeout(() => activateDeferredPoster(posterImage), index * 80);
                        });
                    }
                }

                this.scheduleRailNavSync();

            }
        } catch (err) {
            if (!this.isPageContextCurrent(pageContext)) return;
            state.movieId = movieId;
            state.status = 'failed';
            console.warn('[MovieDetails] Failed to load recommendations asynchronously:', err);
            this.showSimilarError();
        } finally {
            recommendationLongTaskObserver?.disconnect();
            const traceNow = typeof performance !== 'undefined' && typeof performance.now === 'function'
                ? performance.now()
                : Date.now();
            console.info('[RecommendationRenderTrace]', {
                stage: 'complete',
                movieId,
                totalMs: Number((traceNow - recommendationUiTraceStartedAt).toFixed(2)),
                longTaskCount: recommendationLongTaskCount,
                longTaskTotalMs: Number(recommendationLongTaskTotalMs.toFixed(2))
            });
        }
    }


    /**
     * Returns a display label and CSS class for the hero media-type badge.
     * @param {Object} movie - UnifiedMovieDTO
     * @returns {{ label: string, class: string }}
     */
    getMediaTypeBadge(movie) {
        const type = (movie && movie.type) ? String(movie.type).toLowerCase() : '';
        if (type === 'tv-series' || type === 'mini-series' || type === 'tv') {
            return { label: 'Сериал', class: 'series' };
        }
        if (type === 'animated-series' || type === 'cartoon-series') {
            return { label: 'Мультсериал', class: 'cartoon-series' };
        }
        if (type === 'anime') {
            return { label: 'Аниме', class: 'anime' };
        }
        if (type === 'cartoon') {
            return { label: 'Мультфильм', class: 'cartoon' };
        }
        if (type === 'documentary') {
            return { label: 'Документальный', class: 'documentary' };
        }
        // default: film
        return { label: 'Фильм', class: 'film' };
    }

    /**
     * Helper to clean franchise / collection name for display.
     * @param {string} rawName
     * @returns {string}
     */
    cleanFranchiseName(rawName) {
        if (!rawName || typeof rawName !== 'string') return '';
        if (typeof FranchiseService !== 'undefined' && FranchiseService.cleanCollectionName) {
            return FranchiseService.cleanCollectionName(rawName);
        }
        return rawName.replace(/\s*[([]?(?:Коллекция|коллекция|КОЛЛЕКЦИЯ|Collection|collection|COLLECTION)[)\]]?\s*$/i, '').trim();
    }


    isFranchiseDebugEnabled() {
        if (typeof window === 'undefined' || !window.location || typeof URLSearchParams === 'undefined') return false;
        return new URLSearchParams(window.location.search).get('franchiseDebug') === '1';
    }

    logFranchiseDebug(marker, details) {
        if (this.isFranchiseDebugEnabled()) {
            console.log(`[FranchiseDiag:${marker}]`, details);
        }
    }

    /**
     * Mounts or updates the history section, then loads the collection's parts
     * when the section comes near the viewport. Without a collection the story is
     * the Kinopoisk relations alone and only the personal marks are left to read.
     * @param {Object} movie
     */
    observeOrLoadFranchise(movie) {
        this.patchHistorySection(movie);
        if (!movie?.collection?.tmdbId) {
            this.logFranchiseDebug('G_OBSERVE', { decision: 'skip-no-collection' });
            return;
        }
        const sectionEl = document.getElementById('movieHistorySection');
        if (!sectionEl) {
            this.logFranchiseDebug('G_OBSERVE', {
                decision: 'skip-section-missing',
                collectionId: movie.collection.tmdbId
            });
            return;
        }

        this.logFranchiseDebug('G_OBSERVE', {
            decision: 'observe',
            collectionId: movie.collection.tmdbId
        });

        if (typeof IntersectionObserver !== 'undefined') {
            if (this.franchiseObserver) {
                this.franchiseObserver.disconnect();
            }
            const observer = new IntersectionObserver((entries) => {
                const entry = entries[0];
                if (entry && entry.isIntersecting) {
                    void this.loadFranchiseAsync(movie).then(() => {
                        if (this.franchiseState?.status !== 'failed') observer.disconnect();
                    });
                }
            }, { rootMargin: '300px' });
            this.franchiseObserver = observer;
            this.franchiseObserver.observe(sectionEl);
        } else {
            setTimeout(() => this.loadFranchiseAsync(movie), 50);
        }
    }

    /**
     * Fetches the TMDB collection and renders the merged history in place of the
     * skeletons. A failure leaves a retry row; a story under two titles folds the
     * section away.
     * @param {Object} movie
     */
    async loadFranchiseAsync(movie) {
        if (!movie?.collection?.tmdbId) {
            this.logFranchiseDebug('H_LOAD', { decision: 'skip-no-collection' });
            return;
        }
        const movieId = String(movie.kinopoiskId || movie.id);
        const collectionId = Number(movie.collection.tmdbId);
        if (!collectionId) {
            this.logFranchiseDebug('H_LOAD', { decision: 'skip-invalid-collection-id', collection: movie.collection });
            return;
        }
        this.logFranchiseDebug('H_LOAD', { decision: 'start', collectionId, kinopoiskId: movieId });
        const pageContext = this.capturePageContext(movie);
        if (!this.isPageContextCurrent(pageContext) || Number(this.selectedMovie?.collection?.tmdbId) !== collectionId) return;
        const state = this.franchiseState || (this.franchiseState = { movieId: null, status: 'idle', data: null });
        if (state.movieId !== movieId || state.collectionId !== collectionId) {
            Object.assign(state, { movieId, collectionId, status: 'idle', data: null, attempts: 0, retryAfter: 0 });
        }
        if (state.movieId === movieId && state.status === 'failed') {
            if (state.attempts >= 3 || Date.now() < state.retryAfter) return;
        }
        if (state.status === 'empty') {
            // A same-movie rerender brings the skeletons back; the known parts replace them.
            this.renderHistoryInto(movie, state.data || []);
            return;
        }
        if (state.movieId === movieId && state.status === 'loading') return;

        const retainedParts = state.movieId === movieId && state.status === 'ready'
            ? this.deduplicateRelatedContent(state.data)
            : null;
        const retainedDataIsComplete = Array.isArray(retainedParts)
            && retainedParts.length > 0
            && retainedParts.every(part => Number(part?.kinopoiskId) > 0);
        // A ready same-movie state may predate mapping self-healing. Do not
        // render that stale snapshot or let it bypass FranchiseService.
        let franchiseParts = retainedDataIsComplete ? retainedParts : null;
        if (!franchiseParts && state.movieId === movieId && state.status === 'ready') {
            state.status = 'idle';
            state.data = null;
        }

        try {
            const fbMgr = this.getRelatedFirebaseManager();
            if (!franchiseParts) {
                const franchiseService = (fbMgr && typeof fbMgr.getFranchiseService === 'function')
                    ? fbMgr.getFranchiseService()
                    : (this.franchiseService || (typeof FranchiseService !== 'undefined' ? new FranchiseService({
                        tmdbService: fbMgr?.getTMDBService?.(),
                        idMappingService: fbMgr?.getIdMappingService?.(),
                        kinopoiskService: fbMgr?.getKinopoiskService?.()
                    }) : null));

                if (!franchiseService) throw new Error('Franchise service unavailable');

                state.movieId = movieId;
                state.status = 'loading';
                state.attempts = (state.attempts || 0) + 1;
                // A retry puts the skeletons back in place of the error row.
                const rail = document.getElementById('movieHistoryRail');
                if (rail?.querySelector('.md-rail-status')) rail.innerHTML = this.renderHistorySkeletons(4);
                this.perf?.mark('md:franchise-start');
                const franchiseRequest = this.perf?.requestStart('FRANCHISE', { purpose: 'franchise' });
                const franchise = await franchiseService.getFranchise(collectionId);
                this.perf?.requestEnd(franchiseRequest);
                if (!this.isPageContextCurrent(pageContext) || Number(this.selectedMovie?.collection?.tmdbId) !== collectionId) {
                    if (state.collectionId === collectionId && state.status === 'loading') state.status = 'idle';
                    return;
                }
                franchiseParts = this.deduplicateRelatedContent(franchise?.parts);
                state.data = franchiseParts;
                state.status = franchiseParts.length < 2 ? 'empty' : 'ready';
            }

            if (!this.isPageContextCurrent(pageContext)) return;
            this.renderHistoryInto(this.selectedMovie || movie, franchiseParts);
        } catch (err) {
            if (!this.isPageContextCurrent(pageContext) || Number(this.selectedMovie?.collection?.tmdbId) !== collectionId || state.collectionId !== collectionId) return;
            state.movieId = movieId;
            state.status = 'failed';
            state.retryAfter = Date.now() + 30000;
            console.warn(`[MovieDetails] Failed to load franchise collection ${collectionId}:`, err);
            const rail = document.getElementById('movieHistoryRail');
            if (rail) {
                rail.innerHTML = this.renderRailStatus(
                    i18n.get('movie_details.franchise_retry_hint'),
                    state.attempts < 3 ? { action: 'retry-franchise', label: i18n.get('movie_details.franchise_retry') } : {}
                );
                this.scheduleRailNavSync();
            }
        }
    }


    showSequelPlaceholder(img) {
        const container = img?.parentElement;
        if (!container) return;
        if (container.querySelector('.md-rail-placeholder')) {
            img.remove();
            return;
        }
        const holder = document.createElement('div');
        holder.innerHTML = this.renderRailPosterPlaceholder();
        img.replaceWith(holder.firstElementChild);
    }

    async handleSequelPosterError(img) {
        if (!this.selectedMovie || !this.selectedMovie.kinopoiskId) {
            this.showSequelPlaceholder(img);
            return;
        }

        const sequelId = img.getAttribute('data-sequel-id');
        // console.log(`[MovieDetails] Sequel poster failed for ID ${sequelId}, attempting fallback scrape...`);

        try {
            // Fetch sequels from current movie page
            const sequels = await this.sequelsService.getSequels(this.selectedMovie.kinopoiskId);
            
            if (!sequels || sequels.length === 0) {
                console.warn('[MovieDetails] No sequels found in fallback scrape');
                this.showSequelPlaceholder(img);
                return;
            }

            // Find matching sequel
            // Try precise ID match
            let match = sequels.find(s => s.id == sequelId);
            
            // Try fuzzy match if ID mismatch (unlikely but possible with weird API data)
            if (!match) {
                const title = img.alt;
                const year = img.getAttribute('data-year');
                match = sequels.find(s => s.title === title || (year && s.year == year));
            }

            if (match && match.posterUrl) {
                console.log(`[MovieDetails] Found fallback poster for ${sequelId}: ${match.posterUrl}`);
                img.src = match.posterUrl;
                // Don't remove data-fallback immediately, let the new src load. 
                // If the new src fails, the error handler will catch it again, 
                // see that it's in failedSequelImages, and show placeholder.
            } else {
                console.warn(`[MovieDetails] Could not match sequel ${sequelId} in scraped data`);
                this.showSequelPlaceholder(img);
            }

        } catch (error) {
            console.error('[MovieDetails] Error in sequel fallback:', error);
            this.showSequelPlaceholder(img);
        }
    }
}

function installMovieDetailsRelatedTitles(targetClass) {
    const source = MovieDetailsRelatedTitlesMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsRelatedTitlesMethods = MovieDetailsRelatedTitlesMethods;
global.installMovieDetailsRelatedTitles = installMovieDetailsRelatedTitles;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsRelatedTitlesMethods, installMovieDetailsRelatedTitles };
}
})(globalThis);
