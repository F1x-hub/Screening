/**
 * Reusable Movie Card Component
 * Creates a consistent movie card UI across all pages
 */
class MovieCard {
    static normalizeRating(value) {
        const numeric = Number(value);
        return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
    }

    static formatRating(value) {
        return Utils.formatDecimal(value, { least: 0 });
    }

    /** Provider ratings read the way the sites print them: 7,0, not 7. */
    static formatProviderRating(value) {
        return Utils.formatDecimal(value);
    }

    /** A collection icon in the card menu, at the menu's 16px icon size. */
    static collectionIconHtml(icon) {
        if (typeof CollectionService !== 'undefined' && typeof CollectionService.renderIconHtml === 'function') {
            return CollectionService.renderIconHtml(icon, { size: 16 });
        }
        return '<svg data-icon="FOLDER" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 9V6A2 2 0 0 1 4 4H7.6A2 2 0 0 1 9 4.6L10.4 6H16A2 2 0 0 1 18 8V9Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9V14A2 2 0 0 0 5 16H15A2 2 0 0 0 17 14V9"/></svg>';
    }

    /** «Избранное»: a heart on top of any status, not a status of its own (`isFavorite`). */
    static FAVORITE_MENU_ITEM = {
        action: 'toggle-favorite',
        attribute: 'data-is-favorite',
        labels: ['movie_card.remove_favorite', 'movie_card.add_favorite'],
        icon: '<svg data-icon="HEART" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 5.6L10 16.6L15.8 10.8C17.13 9.25 17.04 6.94 15.6 5.5C14.16 4.06 11.85 3.97 10.3 5.3L10 5.6Z"/></svg>',
        activeIcon: '<svg data-icon="HEART_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 16.6L4.2 10.8A3.9 3.9 0 0 1 9.7 5.3L10 5.6L10.3 5.3A3.9 3.9 0 0 1 15.8 10.8Z"/></svg>'
    };

    /**
     * The three bookmark statuses in the card menu, keyed by the stored status value.
     * A film has at most one of them; `statusMenuItemHtml` draws an item and
     * `setBookmark` repaints a drawn one, so both always agree.
     */
    static STATUS_MENU_ITEMS = {
        watching: {
            action: 'toggle-watching',
            attribute: 'data-is-watching',
            labels: ['movie_card.remove_watching', 'movie_card.add_watching'],
            icon: '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>',
            activeIcon: '<svg data-icon="EYE_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10ZM10 7.6A2.4 2.4 0 1 0 10 12.4A2.4 2.4 0 1 0 10 7.6Z"/></svg>'
        },
        watched: {
            action: 'toggle-watched',
            attribute: 'data-is-watched',
            labels: ['movie_card.remove_watched', 'movie_card.add_watched'],
            icon: '<svg data-icon="WATCHED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6.6 10.2L9 12.6L13.4 7.6"/></svg>',
            activeIcon: '<svg data-icon="WATCHED_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6 2H14A4 4 0 0 1 18 6V14A4 4 0 0 1 14 18H6A4 4 0 0 1 2 14V6A4 4 0 0 1 6 2ZM5.2 10.2L6.6 8.8L9 11.2L12.6 6.9L14.1 8.3L9 14.1Z"/></svg>'
        },
        plan_to_watch: {
            action: 'toggle-watchlist',
            attribute: 'data-is-in-watchlist',
            labels: ['movie_card.remove_watchlist', 'movie_card.add_watchlist'],
            icon: '<svg data-icon="BOOKMARK" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 3L10 13.6L15 17L15 5C15 3.9 14.1 3 13 3L10 3Z"/></svg>',
            activeIcon: '<svg data-icon="BOOKMARK_FILLED" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 5A2 2 0 0 1 7 3H13A2 2 0 0 1 15 5V17L10 13.6L5 17Z"/></svg>'
        }
    };

    // A deferred poster holds this transparent 1×1 GIF until its owner swaps in
    // data-deferred-poster-url: the container's muted background shows meanwhile,
    // with no request and no error event (an empty src would fire one).
    static DEFERRED_POSTER_PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

    /** A card's poster is 170-230 px wide; one size everywhere, so pages share the cached picture. */
    static POSTER_WIDTH = 240;

    /** Stands in for a poster a film does not have. */
    static NO_POSTER = '/src/shared/assets/icons/app/no-poster.svg';

    /** A status item or, for `favorite`, the heart item. */
    static menuItem(key) {
        return key === 'favorite' ? MovieCard.FAVORITE_MENU_ITEM : MovieCard.STATUS_MENU_ITEMS[key];
    }

    static statusIconHtml(status, isActive) {
        const item = MovieCard.menuItem(status);
        return isActive ? item.activeIcon : item.icon;
    }

    static statusLabel(status, isActive) {
        const item = MovieCard.menuItem(status);
        return window.i18n?.get(item.labels[isActive ? 0 : 1]) || '';
    }

    /** One item of the card menu: a button or, with an address in `attributes`, a link. */
    static menuItemHtml(attributes, icon, label, { tag = 'button', after = '' } = {}) {
        return `
                            <${tag} class="mc-menu-item" ${attributes}>
                                <span class="mc-menu-item-icon">${icon}</span>
                                <span class="mc-menu-item-text">${label}</span>${after}
                            </${tag}>`;
    }

    /** The heart (`favorite`) or a status (watching, watched, plan to watch) in the card menu. */
    static statusMenuItemHtml(status, isActive) {
        const { action, attribute } = MovieCard.menuItem(status);
        return MovieCard.menuItemHtml(`data-action="${action}" ${attribute}="${isActive}"${status === 'favorite' ? ' data-press="lively"' : ''}`,
            MovieCard.statusIconHtml(status, isActive), MovieCard.statusLabel(status, isActive));
    }

    /** Paints one menu item (status or heart) as on or off. */
    static paintMenuButton(button, key, isActive) {
        const item = MovieCard.menuItem(key);
        button.setAttribute(item.attribute, String(isActive));
        const icon = button.querySelector('.mc-menu-item-icon');
        if (icon) icon.innerHTML = MovieCard.statusIconHtml(key, isActive);
        const text = button.querySelector('.mc-menu-item-text');
        if (text) text.textContent = MovieCard.statusLabel(key, isActive);
    }

    /** Shows the film's bookmark on `root` (a card or a menu): kept for the next opening, painted into drawn items. */
    static setBookmark(root, { status = null, isFavorite = false } = {}) {
        if (!root) return;
        root.dataset.status = status || '';
        root.dataset.favorite = String(isFavorite === true);
        for (const key of ['favorite', ...Object.keys(MovieCard.STATUS_MENU_ITEMS)]) {
            root.querySelectorAll(`[data-action="${MovieCard.menuItem(key).action}"]`).forEach(button => {
                MovieCard.paintMenuButton(button, key, key === 'favorite' ? isFavorite === true : key === status);
            });
        }
    }

    /** The bookmark `setBookmark` put on `root`. */
    static bookmarkOf(root) {
        return { status: root?.dataset.status || null, isFavorite: root?.dataset.favorite === 'true' };
    }

    static COLLECTION_CHECK_HTML = '<span class="mc-collection-check"><svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg></span>';

    /**
     * The viewer's collections in a menu that has a place for them; `isIn(collection)` tells
     * which of them hold the film. Nothing is redrawn when nothing changed.
     */
    static showCollections(menu, collections, isIn) {
        const place = menu?.querySelector('.mc-menu-collections');
        if (!place) return;
        const next = document.createElement('div');
        next.innerHTML = (collections.length ? '<hr class="mc-menu-divider">' : '') + collections.map(collection => {
            const inCollection = isIn(collection);
            return MovieCard.menuItemHtml(
                `role="menuitemcheckbox" aria-checked="${inCollection}" data-action="toggle-collection" data-collection-id="${MovieCard.escapeHtml(collection.id)}"`,
                MovieCard.collectionIconHtml(collection.icon), MovieCard.escapeHtml(collection.name),
                { after: inCollection ? MovieCard.COLLECTION_CHECK_HTML : '' });
        }).join('');
        if (place.innerHTML === next.innerHTML) return;
        const focused = place.contains(document.activeElement) ? document.activeElement.dataset.collectionId : null;
        place.replaceChildren(...next.childNodes);
        if (focused) [...place.children].find(item => item.dataset.collectionId === focused)?.focus();
    }

    /** The menu of a card, from what the card knows of its film. */
    static menuHtml(card) {
        const { movieId, ratingId, hasReview, editRating } = card.dataset;
        const { status, isFavorite } = MovieCard.bookmarkOf(card);
        const reviewUrl = hasReview && movieId
            ? `${Utils.filmUrl({ movieId })}${ratingId ? `&reviewId=${encodeURIComponent(ratingId)}` : ''}` : '';
        return [
            MovieCard.statusMenuItemHtml('favorite', isFavorite),
            ...Object.keys(MovieCard.STATUS_MENU_ITEMS).map(key => MovieCard.statusMenuItemHtml(key, key === status)),
            reviewUrl && MovieCard.menuItemHtml(`href="${MovieCard.escapeHtml(reviewUrl)}"`,
                '<svg data-icon="DOCUMENT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 3H6A2 2 0 0 0 4 5V15A2 2 0 0 0 6 17H14A2 2 0 0 0 16 15V8"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M11 2H11.2A2 2 0 0 1 12.6 2.6L16.4 6.4A2 2 0 0 1 17 7.8V8H12A1 1 0 0 1 11 7Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 12H12"/></svg>',
                MovieCard.escapeHtml(MovieCard.t('read_review', 'Read the review')), { tag: 'a' }),
            editRating && MovieCard.menuItemHtml('data-action="edit-rating"',
                '<svg data-icon="EDIT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16L4.8 12.2L12.6 4.4A1.7 1.7 0 0 1 15 4.4L15.6 5A1.7 1.7 0 0 1 15.6 7.4L7.8 15.2Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.4 6.6L12.6 4.4A1.7 1.7 0 0 1 15 4.4L15.6 5A1.7 1.7 0 0 1 15.6 7.4L13.4 9.6Z"/></svg>',
                MovieCard.escapeHtml(MovieCard.t('edit_rating', 'Edit rating'))),
            '<div class="mc-menu-collections"></div>'
        ].filter(Boolean).join('');
    }

    /** The ⋮ button of a card; its menu is drawn when it opens. */
    static menuButtonHtml() {
        const label = this.escapeHtml(this.t('options', 'Параметры'));
        return `
                <button type="button" class="mc-menu-btn" aria-label="${label}" title="${label}" aria-haspopup="menu" aria-expanded="false">
                    <span class="mc-menu-icon"><svg data-icon="MORE_VERTICAL" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2.4A1.6 1.6 0 1 0 10 5.6A1.6 1.6 0 1 0 10 2.4ZM10 8.4A1.6 1.6 0 1 0 10 11.6A1.6 1.6 0 1 0 10 8.4ZM10 14.4A1.6 1.6 0 1 0 10 17.6A1.6 1.6 0 1 0 10 14.4Z"/></svg></span>
                </button>`;
    }

    static renderCompactRatingBadges({
        kpRating = 0,
        imdbRating = 0,
        userRating = 0,
        showSkeleton = false,
        showUnavailable = false,
        kpPending = false,
        imdbPending = false,
        kpUnavailable = false,
        imdbUnavailable = false,
        upcoming = null,
        kpForming = false,
        kpVotes = 0,
        kpOnly = false,
        single = false
    } = {}) {
        const kp = this.normalizeRating(kpRating);
        const imdb = this.normalizeRating(imdbRating);
        const user = this.normalizeRating(userRating);
        // Each provider keeps its place whatever its state, so a badge never moves when
        // the other provider's rating arrives.
        const providerBadge = (source, value, isLoading = false, isMissing = false, isForming = false) => {
            const sign = this.sourceSign(source);
            if (value > 0) {
                return `
                <span class="mc-badge mc-badge-${source}" title="${this.t(`rating_${source}`)}">
                    <span class="mc-badge-source">${sign}</span><span>${this.formatProviderRating(value)}</span>
                </span>`;
            }
            if (isForming) {
                const title = this.formingRatingTitle(kpVotes);
                return `
                <span class="mc-badge mc-badge-forming" title="${this.escapeHtml(title)}" aria-label="${this.escapeHtml(title)}">
                    <span class="mc-badge-source">${sign}</span><svg data-icon="CLOCK" class="mc-badge-forming-icon" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>
                </span>`;
            }
            if (isLoading) {
                return `
                <span class="mc-badge mc-badge-loading" aria-label="${this.t(`rating_${source}_loading`)}">
                    <span class="mc-rating-skeleton-label">${sign}</span><span class="mc-rating-skeleton-value"></span>
                </span>`;
            }
            if (isMissing) {
                return `
                <span class="mc-badge mc-badge-unavailable" title="${this.t(`rating_${source}_unavailable`)}">
                    <span class="mc-badge-source">${sign}</span><span>—</span>
                </span>`;
            }
            return '';
        };
        // A compact rail («Похожие» on Movie Details): the Kinopoisk score alone, and
        // nothing when there is none; the personal mark is drawn by setPersonalMark().
        if (kpOnly) return providerBadge('kp', kp);
        // A title not out yet has no ratings to wait for: one «Скоро» badge stands in
        // for the two empty provider badges.
        if (upcoming && kp <= 0 && imdb <= 0 && !kpForming && !(showSkeleton || kpPending || imdbPending)) {
            return `${this.renderUpcomingBadge(upcoming)}${this.renderUserRatingBadge(user)}`;
        }
        // The poster card of Home, the catalogue and the studio page: one score with its
        // source, Kinopoisk first. Nothing stands there once neither source has one.
        if (single) {
            const waiting = showSkeleton || kpPending || imdbPending;
            const badge = kp > 0 || imdb <= 0
                ? providerBadge('kp', kp, waiting, false, kpForming)
                : providerBadge('imdb', imdb);
            return `${badge}${this.renderUserRatingBadge(user)}`;
        }
        return `
            ${providerBadge('kp', kp, !kpForming && (showSkeleton || kpPending), kpUnavailable || showUnavailable, kpForming)}
            ${providerBadge('imdb', imdb, showSkeleton || imdbPending, imdbUnavailable || showUnavailable)}
            ${this.renderUserRatingBadge(user)}
        `;
    }

    /** The short sign of a provider beside its score. */
    static sourceSign(source) {
        return source === 'kp' ? this.t('kp_sign', 'КП') : 'IMDb';
    }

    /** A provider's score in Home's hero: the number, a place held for it while it loads, or a dash. */
    static featuredRatingBadge(source, rating, isLoading) {
        const sign = this.sourceSign(source);
        if (rating > 0) return `<span class="featured-rating-badge featured-rating-badge--${source}" title="${this.t(`rating_${source}`)}"><span class="source-badge source-badge--${source}">${sign}</span> ${this.formatProviderRating(rating)}</span>`;
        return isLoading
            ? `<span class="featured-rating-badge featured-rating-badge--loading" aria-label="${this.t(`rating_${source}_loading`)}"><span class="source-badge">${sign}</span><i aria-hidden="true"></i></span>`
            : `<span class="featured-rating-badge featured-rating-badge--unavailable" title="${this.t(`rating_${source}_unavailable`)}"><span class="source-badge">${sign}</span> —</span>`;
    }

    /** «39 оценок», «12,3 тыс. оценок». */
    static votesText(count) {
        return window.i18n.plural('movie_card.votes', count, true);
    }

    /**
     * Whether a title is not out yet and what to say about when it comes out. A known
     * release date decides alone; without one, a year after the current one is
     * upcoming and the current year counts as upcoming too (Kinopoisk often gives only
     * the year, and a title this year with no rating anywhere has rarely come out).
     * @param {{year?: number|string, date?: string}} release - date as YYYY-MM-DD
     * @returns {{detail: string, title: string}|null}
     */
    static upcomingRelease({ year, date } = {}, now = new Date()) {
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const title = this.t('not_released_title', 'Not released yet');
        const isoDate = /^\d{4}-\d{2}-\d{2}/.test(String(date || '')) ? String(date).slice(0, 10) : '';
        if (isoDate) {
            if (isoDate <= today) return null;
            const day = new Date(`${isoDate}T00:00:00`);
            // Russian adds «г.» after a year; the interface writes dates without it.
            const format = options => this.intl('DateTimeFormat', options).format(day).replace(/\s*г\.$/, '');
            const detail = format({
                day: 'numeric',
                month: 'short',
                ...(day.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {})
            });
            return { detail, title: `${title}: ${format({ day: 'numeric', month: 'long', year: 'numeric' })}` };
        }
        const releaseYear = parseInt(year, 10);
        if (!Number.isFinite(releaseYear) || releaseYear < now.getFullYear()) return null;
        return { detail: releaseYear > now.getFullYear() ? String(releaseYear) : '', title };
    }

    /** The earliest known premiere of a title, YYYY-MM-DD, or '' when none is known. */
    static earliestReleaseDate(movie = {}) {
        const premiere = movie.premiere || {};
        // Some lists build releaseDate as «<year>-01-01» from a bare year; that is no date.
        const releaseDate = /-01-01/.test(String(movie.releaseDate || '').slice(4, 10)) ? '' : movie.releaseDate;
        return [premiere.world, premiere.russia, releaseDate]
            .map(value => String(value || '').slice(0, 10))
            .filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value))
            .sort()[0] || '';
    }

    /** The upcoming state of a drawn card, read from its data attributes. */
    static upcomingReleaseForCard(card) {
        return this.upcomingRelease({ year: card?.dataset?.movieYear, date: card?.dataset?.releaseDate });
    }

    static renderUpcomingBadge({ detail = '', title = '' } = {}) {
        return `
                <span class="mc-badge mc-badge-upcoming" title="${this.escapeHtml(title)}">
                    <svg data-icon="CLOCK" class="mc-badge-upcoming-icon" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>
                    <span class="mc-badge-source">${this.escapeHtml(this.t('upcoming_badge', 'Скоро'))}</span>${detail ? `<span class="mc-badge-upcoming-detail">${this.escapeHtml(detail)}</span>` : ''}
                </span>`;
    }

    /** «Рейтинг Кинопоиска формируется: 39 оценок» for a title with too few votes yet. */
    static formingRatingTitle(votes = 0) {
        const count = Number(votes) || 0;
        const base = this.t('kp_forming', 'Рейтинг Кинопоиска формируется');
        return count > 0 ? `${base}: ${this.votesText(count)}` : base;
    }

    /** The signed-in user's own score, beside the provider badges; nothing for no score. */
    static renderUserRatingBadge(value) {
        const user = this.normalizeRating(value);
        if (user <= 0) return '';
        return `
                <span class="mc-badge mc-badge-user" title="${window.i18n?.get('movie_card.my_rating') || 'Моя оценка'}: ${this.formatRating(user)}">
                    <span class="mc-badge-star"><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg></span> ${this.formatRating(user)}
                </span>
            `;
    }

    /**
     * Puts the user's score on a card that is already drawn (a card that learns its
     * Kinopoisk ID later). The score stays in `data-user-rating`, so the provider badges
     * redrawn by `updateCompactRatings` keep it.
     * @param {HTMLElement} card
     * @param {number} value - 0 removes the badge
     * @returns {boolean} whether the card has a badge row to show it in
     */
    static setUserRating(card, value) {
        if (!card?.dataset) return false;
        const user = this.normalizeRating(value);
        if (user > 0) card.dataset.userRating = String(user);
        else delete card.dataset.userRating;
        const overlay = card.querySelector?.('.mc-badges-overlay');
        if (!overlay) return false;
        // A compact rail shows the score as its personal mark, not as a badge.
        if (card.dataset.ratingBadges === 'kp') return true;
        const current = overlay.querySelector('.mc-badge-user');
        if (current && user > 0 && current.textContent.trim().endsWith(this.formatRating(user))) return true;
        current?.remove();
        if (user > 0) overlay.insertAdjacentHTML('beforeend', this.renderUserRatingBadge(user));
        return true;
    }

    /**
     * The signed-in viewer's scores on the cards inside `roots`, those drawn there later and those that learn
     * their Kinopoisk ID from the rating enrichment included. This browser keeps the viewer's ratings, so a
     * score comes together with its card and the database is asked behind it.
     * @param {...Element} roots
     */
    static async showOwnScores(...roots) {
        const CARD = '.movie-card-component';
        let owner;
        let scores = new Map();
        const mark = card => this.setUserRating(card, scores.get(card.dataset.movieId));
        const show = next => {
            scores = next;
            roots.forEach(root => root.querySelectorAll(CARD).forEach(mark));
        };
        const observer = new MutationObserver(records => records.forEach(({ target, addedNodes }) => {
            if (target.matches(CARD)) mark(target);
            addedNodes.forEach(node => {
                if (node.matches?.(CARD)) mark(node);
                else node.querySelectorAll?.(CARD).forEach(mark);
            });
        }));
        roots.forEach(root => observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-movie-id'] }));
        const follow = uid => {
            if (uid === owner) return;
            owner = uid;
            show(new Map());
            if (uid) window.firebaseManager.getRatingService().followScores(uid, next => { if (uid === owner) show(next); })
                .catch(error => console.warn('[MovieCard] The own scores did not come:', error));
        };
        window.addEventListener('authStateChanged', event => follow(event.detail.user?.uid || null));
        const saved = await window.firebaseManager.savedUserId();
        if (owner === undefined) follow(saved);
    }

    /**
     * The viewer's own mark on the poster's lower left corner («Ваша 8», «В планах»).
     * The card stays as drawn otherwise; an empty label removes the mark.
     * @param {HTMLElement} card
     * @param {string} label
     * @returns {boolean} whether the card has a poster to carry it
     */
    static setPersonalMark(card, label) {
        const poster = card?.querySelector?.('.mc-poster-container');
        if (!poster) return false;
        const text = typeof label === 'string' ? label.trim() : '';
        let mark = poster.querySelector('.mc-personal-mark');
        if (!text) {
            mark?.remove();
            return true;
        }
        if (!mark) {
            mark = document.createElement('span');
            mark.className = 'mc-personal-mark';
            poster.appendChild(mark);
        }
        if (mark.textContent !== text) mark.textContent = text;
        return true;
    }

    static updateCompactRatings(card, ratings = {}) {
        const overlay = card?.querySelector?.('.mc-badges-overlay');
        if (!overlay) return false;

        // Missing provider responses must not erase a rating already rendered.
        ratings = {
            ...ratings,
            kpRating: this.normalizeRating(ratings.kpRating) || this.normalizeRating(card.dataset.kpRating),
            imdbRating: this.normalizeRating(ratings.imdbRating) || this.normalizeRating(card.dataset.imdbRating)
        };
        if (ratings.kpRating > 0) card.dataset.kpRating = String(ratings.kpRating);
        if (ratings.imdbRating > 0) card.dataset.imdbRating = String(ratings.imdbRating);
        if (/^tt\d{7,10}$/.test(ratings.imdbId || '')) card.dataset.imdbId = ratings.imdbId;

        const showUnavailable = ratings.showUnavailable ?? (
            ratings.status === 'no-ratings'
            || ratings.status === 'not-found'
            || (Number(ratings.kpRating) <= 0 && Number(ratings.imdbRating) <= 0)
        );

        overlay.innerHTML = this.renderCompactRatingBadges({
            kpRating: ratings.kpRating,
            imdbRating: ratings.imdbRating,
            userRating: ratings.userRating ?? card.dataset.userRating,
            kpPending: ratings.kpState === 'pending' || ratings.kpPending === true,
            imdbPending: ratings.imdbState === 'pending' || ratings.imdbPending === true,
            kpUnavailable: ratings.kpState === 'unavailable' || ratings.kpUnavailable === true,
            imdbUnavailable: ratings.imdbState === 'unavailable' || ratings.imdbUnavailable === true,
            showUnavailable,
            upcoming: this.upcomingReleaseForCard(card),
            kpForming: ratings.kpState === 'forming',
            kpVotes: Number(ratings.votes?.kp ?? ratings.kpVotes) || 0,
            kpOnly: card.dataset.ratingBadges === 'kp',
            single: card.dataset.ratingBadges === 'single'
        });
        overlay.dataset.ratingsLoaded = 'true';
        return true;
    }

    /**
     * Create a movie card element
     * @param {Object} data - Movie data object
     * @param {Object} options - Configuration options for the card
     * @returns {HTMLElement} - The movie card element
     */
    static create(data, options = {}) {
        const {
            variant = 'standard', // 'standard' | 'search'
            showUserInfo = false,
            showEditRating = false,
            showThreeDotMenu = true,
            showAverageRating = true,
            showUserRating = true,
            showDescription = true,
            showRatingSkeleton = false,
            lazyPoster = false,
            deferPoster = false,
            // 'kp': the Kinopoisk badge alone (a compact rail); 'single': one score, Kinopoisk or
            // else IMDb, and the viewer's own in the lower right corner; 'all' is the default set.
            ratingBadges = 'all',
            // The viewer's own mark on the poster («Ваша 8», «В планах»); search variant only.
            personalMark = ''
        } = options;
        const kpOnlyBadges = ratingBadges === 'kp';

        const isSearchVariant = variant === 'search';

        // Extract data with fallbacks
        const movie = data.movie || {};
        const title = Utils.filmTitles(movie).title
            || data.movieTitle || window.i18n?.get('movie_card.unknown_movie') || 'Unknown Movie';

        const rawSourcePosterUrl = movie.posterUrl || '';
        const pictureAt = url => (typeof Utils !== 'undefined' && Utils.pictureAt ? Utils.pictureAt(url, this.POSTER_WIDTH) : url);
        const sourcePosterUrl = pictureAt(rawSourcePosterUrl);
        const posterFallbackUrl = movie.posterFallbackUrl && movie.posterFallbackUrl !== rawSourcePosterUrl
            ? pictureAt(movie.posterFallbackUrl)
            : '';
        const isPosterDeferred = deferPoster && Boolean(sourcePosterUrl);
        const posterUrl = isPosterDeferred ? this.DEFERRED_POSTER_PLACEHOLDER : (sourcePosterUrl || this.NO_POSTER);
        const posterLoadingAttributes = lazyPoster ? ' loading="lazy" decoding="async"' : ' decoding="async"';
        const posterDeferredAttributes = (isPosterDeferred ? ` data-deferred-poster-url="${this.escapeHtml(sourcePosterUrl)}"` : '')
            + (posterFallbackUrl ? ` data-fallback-src="${this.escapeHtml(posterFallbackUrl)}"` : '');
        const year = movie.year || data.releaseYear || '';
        
        const genres = Utils.genreNames(movie.genres);

        const description = movie.description || '';
        const rating = data.rating || 0;
        const displayedUserRating = this.normalizeRating(rating);
        const averageRating = data.averageRating || 0;
        const ratingsCount = data.ratingsCount || 0;
        const kinopoiskRating = this.normalizeRating(movie.kpRating || movie.ratingKp || movie.ratingKinopoisk 
            || (typeof movie.rating === 'object' ? movie.rating?.kp : null)
            || (typeof movie.rating === 'number' ? movie.rating : null)
            || data.kpRating || data.ratingKp
            // A number in data.rating is a person's score (displayedUserRating above),
            // never a Kinopoisk rating.
            || (typeof data.rating === 'object' ? data.rating?.kp : null) || 0);

        const imdbRating = this.normalizeRating(movie.imdbRating || movie.ratingImdb 
            || (typeof movie.rating === 'object' ? movie.rating?.imdb : null)
            || data.imdbRating || data.ratingImdb 
            || (typeof data.rating === 'object' ? data.rating?.imdb : null) || 0);

        
        // User info
        const userId = data.userId;
        const userDisplayName = data.userDisplayName || data.userName;
        const userEmail = data.userEmail;
        const userPhoto = data.userPhoto;
        const userName = userDisplayName || userEmail?.split('@')[0] || this.t('user_fallback', 'User');
        
        const status = options.isWatching || data.isWatching ? 'watching'
            : options.isWatched || data.isWatched ? 'watched'
                : options.isInWatchlist || data.isInWatchlist ? 'plan_to_watch' : null;
        const isFavorite = Boolean(data.isFavorite || options.isFavorite);
        const hasReview = data.hasReview === true
            || (typeof data.review === 'string' && data.review.trim().length > 0);
        const reviewMark = hasReview ? `<span class="mc-review-indicator">${this.t('review', 'Рецензия')}</span>` : '';

        // Truncate description
        const truncatedDescription = description.length > 150 
            ? description.substring(0, 150) + '…'
            : description;

        const isLoading = title === 'Loading...' || title === window.i18n?.get('movie_card.unknown_movie');

        // Extract canonical numeric Kinopoisk ID
        const canonicalMovieId = (typeof Utils !== 'undefined' && Utils.extractKinopoiskId)
            ? (Utils.extractKinopoiskId(movie) || Utils.extractKinopoiskId(data))
            : (movie.kinopoiskId || data.movieId || null);

        if (!canonicalMovieId && !isLoading && !movie.isTmdbOnly) {
            console.warn('[MovieCard] No valid Kinopoisk ID found for movie card:', { movie, data });
        }

        // Create card element
        const card = document.createElement('div');
        card.className = `movie-card-component fade-in${isSearchVariant ? ' mc-variant-search' : ''}${isLoading ? ' mc-is-loading' : ''}`;
        if (canonicalMovieId) card.dataset.movieId = String(canonicalMovieId);
        if (movie.tmdbId) card.dataset.tmdbId = String(movie.tmdbId);
        if (movie.isTmdbOnly) card.dataset.isTmdbOnly = 'true';
        if (kinopoiskRating > 0) card.dataset.kpRating = String(kinopoiskRating);
        if (imdbRating > 0) card.dataset.imdbRating = String(imdbRating);
        const imdbId = movie.imdbId || data.imdbId;
        if (/^tt\d{7,10}$/.test(imdbId || '')) card.dataset.imdbId = imdbId;
        if (displayedUserRating > 0) card.dataset.userRating = String(displayedUserRating);
        card.dataset.movieTitle = title;
        if (movie.alternativeName) card.dataset.movieOriginalTitle = movie.alternativeName;
        if (movie.englishTitle) card.dataset.movieEnglishTitle = movie.englishTitle;
        if (movie.searchTitle) card.dataset.movieSearchTitle = movie.searchTitle;
        if (movie.year || movie.releaseDate) card.dataset.movieYear = String(movie.year || String(movie.releaseDate).slice(0, 4));
        else if (year) card.dataset.movieYear = String(year);
        const releaseDate = this.earliestReleaseDate(movie);
        if (releaseDate) card.dataset.releaseDate = releaseDate;
        if (movie.mediaType || movie.type) card.dataset.mediaType = String(movie.mediaType || movie.type);
        if (data.id) card.dataset.ratingId = data.id;
        if (hasReview) card.dataset.hasReview = 'true';
        if (showEditRating) card.dataset.editRating = 'true';
        if (status || isFavorite) this.setBookmark(card, { status, isFavorite });
        if (['kp', 'single'].includes(ratingBadges)) card.dataset.ratingBadges = ratingBadges;

        // The browser opens the card's links. A card that is still loading has no address.
        const detailsUrl = Utils.filmUrl({
            movieId: canonicalMovieId,
            tmdbId: movie.tmdbId,
            isTmdbOnly: movie.isTmdbOnly,
            title,
            alternativeName: movie.alternativeName,
            searchTitle: movie.searchTitle,
            year: card.dataset.movieYear,
            mediaType: card.dataset.mediaType
        });
        const detailsHref = detailsUrl ? ` href="${this.escapeHtml(detailsUrl)}"` : '';

        // Build card HTML. The title link is the card's single keyboard stop and lies over the
        // whole card; the poster link is skipped by Tab.
        if (isSearchVariant) {
            card.innerHTML = `
                <a${detailsHref} class="mc-poster-container ${isLoading ? 'mc-skeleton' : ''}" tabindex="-1" data-action="view-details">
                    <img src="${this.escapeHtml(posterUrl)}"
                         alt="${this.escapeHtml(title)}" 
                         class="mc-poster"${posterLoadingAttributes}${posterDeferredAttributes}>
                    <div class="mc-poster-overlay"></div>
                    
                    <div class="mc-badges-overlay" aria-label="${this.escapeHtml(this.t('ratings_label', 'Рейтинги'))}">${this.renderCompactRatingBadges({ kpRating: kinopoiskRating, imdbRating, userRating: displayedUserRating, showSkeleton: showRatingSkeleton, upcoming: this.upcomingReleaseForCard(card), kpOnly: kpOnlyBadges, single: ratingBadges === 'single' })}</div>
                    ${personalMark ? `<span class="mc-personal-mark">${this.escapeHtml(personalMark)}</span>` : ''}
                </a>

                ${showThreeDotMenu ? this.menuButtonHtml() : ''}

                <div class="mc-content">
                    <div class="mc-title-row">
                        <a${detailsHref} class="mc-title mc-title-link ${isLoading ? 'mc-skeleton' : ''}"
                            title="${this.escapeHtml(title)}"
                            data-action="view-details">
                            ${isLoading ? '' : this.escapeHtml(title)}
                        </a>
                        ${reviewMark}
                    </div>
                    
                    <div class="mc-meta-subtitle ${isLoading ? 'mc-skeleton' : ''}">
                        ${isLoading ? '' : this.escapeHtml(this.subtitle(year, genres))}
                    </div>
                </div>
            `;
        } else {
            // Build standard card HTML
            const allRatersLabel = this.escapeHtml(this.t('all_raters', 'Everyone who rated it'));
            const moreRaters = this.escapeHtml(this.t('more_raters', '+{count} more').replace('{count}', String((data.allRaters?.length || 1) - 1)));
            card.innerHTML = `
            <a${detailsHref} class="mc-poster-container ${isLoading ? 'mc-skeleton' : ''}" tabindex="-1" data-action="view-details">
                <img src="${this.escapeHtml(posterUrl)}"
                     alt="${this.escapeHtml(title)}" 
                     class="mc-poster"${posterLoadingAttributes}${posterDeferredAttributes}>
            </a>

            ${showThreeDotMenu ? this.menuButtonHtml() : ''}

            <div class="mc-content">
                <div class="mc-title-row">
                    <a${detailsHref} class="mc-title mc-title-link ${isLoading ? 'mc-skeleton' : ''}"
                        title="${this.escapeHtml(title)}"
                        data-action="view-details">
                        ${isLoading ? '' : this.escapeHtml(title)}
                    </a>
                    ${reviewMark}
                </div>

                <div class="mc-meta-subtitle ${isLoading ? 'mc-skeleton' : ''}">
                    ${isLoading ? '' : this.escapeHtml(this.subtitle(year, genres, 3))}
                </div>

                ${showDescription && description ? `
                    <p class="mc-description">${this.escapeHtml(truncatedDescription)}</p>
                ` : ''}
                
                ${(kinopoiskRating > 0 || imdbRating > 0 || (showAverageRating && ratingsCount > 0)) ? `
                <div class="mc-ratings-row">
                    <div class="mc-rating-item">
                        <div class="mc-rating-label">${window.i18n?.get('movie_card.kinopoisk') || 'Кинопоиск'}</div>
                        <div class="mc-rating-value mc-rating-kp ${kinopoiskRating > 0 ? '' : 'mc-rating-none'}">${kinopoiskRating > 0 ? this.formatProviderRating(kinopoiskRating) : '—'}</div>
                    </div>
                    <div class="mc-rating-item">
                        <div class="mc-rating-label">IMDb</div>
                        <div class="mc-rating-value mc-rating-imdb ${imdbRating > 0 ? '' : 'mc-rating-none'}">${imdbRating > 0 ? this.formatProviderRating(imdbRating) : '—'}</div>
                    </div>
                    ${showAverageRating ? `
                    <div class="mc-rating-item">
                        <div class="mc-rating-label">${window.i18n?.get('movie_card.avg_rating') || 'Средняя'}</div>
                        <div class="mc-rating-value mc-rating-avg ${ratingsCount > 0 ? '' : 'mc-rating-none'}">
                            ${ratingsCount > 0 ? this.formatRating(averageRating) : '—'}
                        </div>
                    </div>
                    ` : ''}
                </div>
                ` : `
                <div class="mc-ratings-row mc-ratings-unreleased">
                    <div class="mc-unreleased-badge" title="${this.escapeHtml((Number.isFinite(parseInt(year, 10)) && parseInt(year, 10) >= new Date().getFullYear()) ? this.t('not_released_title', 'Not released yet') : this.t('no_ratings_title', 'No ratings yet'))}">
                        <svg data-icon="CLOCK" class="mc-unreleased-icon" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>
                        <span>${this.escapeHtml((Number.isFinite(parseInt(year, 10)) && parseInt(year, 10) >= new Date().getFullYear()) ? this.t('coming_soon', 'Coming soon') : this.t('no_ratings', 'Awaiting ratings'))}</span>
                    </div>
                </div>
                `}
                
                ${showUserInfo && userId ? `
                    <div class="mc-user-info">
                        <a class="mc-user-link" href="${this.escapeHtml(Utils.profileUrl(userId))}" title="${this.escapeHtml(this.t('open_profile', 'Open profile'))}">
                        ${options.userInfoLoading ? '<span class="mc-user-avatar mc-skeleton"></span>' : Utils.avatarHtml(userName, userPhoto, 'mc-user-avatar')}
                        <span class="mc-user-name ${options.userInfoLoading ? 'mc-skeleton' : ''}">
                            ${this.escapeHtml(userName)}
                        </span>
                        ${rating > 0 ? `<span class="mc-user-rating"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg> ${rating}</span>` : ''}
                        </a>
                        ${data.allRaters && data.allRaters.length > 1 ? `
                            <button type="button" class="mc-raters-count" aria-expanded="false" title="${allRatersLabel}" aria-label="${allRatersLabel}, ${moreRaters}">${moreRaters}</button>
                            <div class="mc-raters-popup" role="group" aria-label="${allRatersLabel}" tabindex="-1">
                                <div class="mc-raters-popup-inner">
                                ${data.allRaters.map(r => {
                                    const raterName = r.userDisplayName || r.userEmail?.split('@')[0] || this.t('user_fallback', 'User');
                                    return `
                                    <a class="mc-rater-row" href="${this.escapeHtml(Utils.profileUrl(r.userId))}" data-user-id="${this.escapeHtml(r.userId)}">
                                        ${Utils.avatarHtml(raterName, r.userPhoto, 'mc-rater-avatar')}
                                        <span class="mc-rater-details">
                                            <span class="mc-rater-name">${this.escapeHtml(raterName)}</span>
                                            <span class="mc-rater-date">${globalThis.i18n?.formatRelativeTime(r.createdAt) || ''}</span>
                                        </span>
                                        <span class="mc-rater-score">
                                            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>
                                            ${this.escapeHtml(r.rating)}
                                        </span>
                                    </a>
                                    `;
                                }).join('')}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                ` : rating > 0 && !showUserInfo && showUserRating ? `
                    <div class="mc-my-rating">
                        <span class="mc-rating-icon"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg></span>
                        <span class="mc-rating-text">${window.i18n?.get('movie_card.my_rating')}: ${rating}</span>
                    </div>
                ` : ''}
            </div>
        `;
        }

        // Only cards that name who rated the film (Ratings) can hold the raters list.
        if (showUserInfo) this.bindRatersList(card);
        // CSP blocks inline onerror handlers, so image fallbacks are bound here
        this.bindImageFallbacks(card);
        if (typeof Utils !== 'undefined') Utils.bindImageReveal?.(card, '.mc-poster, .mc-user-avatar, .mc-rater-avatar');
        // A poster already in the memory cache is shown at once instead of
        // fading in from transparent on every re-render.
        card.querySelectorAll('.mc-poster[data-motion-image="pending"]').forEach(img => {
            if (img.complete && img.naturalWidth) img.dataset.motionImage = 'ready';
        });

        return card;
    }

    /** Cards on their way, for a grid; `label` tells a screen reader what is awaited. */
    static skeletons(label, count = 12) {
        const card = '<div class="mc-skeleton-card" aria-hidden="true"><i class="mc-skeleton"></i><i class="mc-skeleton"></i><i class="mc-skeleton"></i></div>';
        return `<span class="sr-only" role="status">${this.escapeHtml(label)}</span>${card.repeat(count)}`;
    }

    /** The line under the title of a poster card: «2010 · фантастика, боевик». */
    static subtitle(year, genres, limit = 2) {
        return [year, genres.slice(0, limit).join(', ')].filter(Boolean).join(' · ');
    }

    /**
     * Completes a poster card drawn from the little a search knows at once: the genres, the premiere,
     * a score and the poster it was drawn without. What the card shows already stays in its place.
     */
    static complete(card, movie) {
        const releaseDate = this.earliestReleaseDate(movie);
        if (releaseDate) card.dataset.releaseDate = releaseDate;
        if (movie.type) card.dataset.mediaType = movie.type;
        card.querySelector('.mc-meta-subtitle').textContent = this.subtitle(movie.year, Utils.genreNames(movie.genres));
        const poster = card.querySelector('.mc-poster');
        if (movie.posterUrl && poster.getAttribute('src') === this.NO_POSTER) poster.src = Utils.pictureAt(movie.posterUrl, this.POSTER_WIDTH);
        this.updateCompactRatings(card, { kpRating: movie.kpRating, imdbRating: movie.imdbRating, showUnavailable: false });
    }

    /** A card drawn from TMDB has learned its Kinopoisk number: its links open that film without a search. */
    static setMovieId(card, movieId) {
        card.dataset.movieId = String(movieId);
        card.querySelectorAll('a[href*="resolveTmdbId="]').forEach(link => {
            const url = new URL(link.href);
            url.searchParams.set('movieId', movieId);
            url.searchParams.set('tmdbId', url.searchParams.get('resolveTmdbId'));
            url.searchParams.delete('resolveTmdbId');
            link.href = url.href;
        });
    }

    /** Localized movie card text with an English fallback. */
    static t(key, fallback = '') {
        const fullKey = `movie_card.${key}`;
        const value = window.i18n?.get?.(fullKey);
        return value && value !== fullKey ? value : fallback;
    }

    /** A formatter of `Intl` shared by all cards: making one takes longer than a hundred uses. */
    static intl(kind, options) {
        const locale = this.dateLocale();
        return (this.formatters ||= {})[JSON.stringify([kind, locale, options])] ||= new Intl[kind](locale, options);
    }

    static dateLocale() {
        return window.i18n?.currentLocale === 'en' ? 'en-US' : 'ru-RU';
    }

    /**
     * A poster of a card (or of any container) that does not load gives way to the stand-in.
     * Bound once per element, it also covers a poster put in later.
     */
    static bindImageFallbacks(root) {
        if (!root || typeof root.addEventListener !== 'function' || root.dataset?.imageFallbacksBound === 'true') return;
        if (root.dataset) root.dataset.imageFallbacksBound = 'true';
        root.addEventListener('error', (event) => {
            const img = event.target;
            if (!img?.classList.contains('mc-poster') || img.dataset?.fallbackApplied === 'true') return;
            if (typeof Utils === 'undefined' || Utils.tryRecoverImageError?.(img)) return;
            img.dataset.fallbackApplied = 'true';
            Utils.handlePosterError?.(img);
        }, true);
    }

    /**
     * The menu of a ⋮ button: the one drawn beside it or a new one. It is a popover, so the
     * browser keeps it over the page, closes it on Escape or a press elsewhere and returns the
     * focus; `focusgroup` moves between the items with the arrows.
     */
    static joinMenu(button) {
        let menu = button.nextElementSibling;
        if (!menu?.classList.contains('mc-menu-dropdown')) {
            menu = document.createElement('div');
            menu.className = 'mc-menu-dropdown';
            menu.popover = 'auto';
            menu.innerHTML = '<div focusgroup="menu nomemory"></div>';
            button.after(menu);
        }
        menu.firstElementChild.setAttribute('aria-label', button.getAttribute('aria-label') || '');
        button.commandForElement = menu;
        button.command = 'toggle-popover';
    }

    /**
     * Every ⋮ menu of the page. A card's menu is drawn as it opens, from the card's state at that
     * moment; `mc-menu-open` lets MovieCardActions complete it with what the database knows.
     * Choosing an item closes the menu before the page acts on the item.
     */
    static bindMenus() {
        const isSwitch = item => item.matches('[data-is-favorite], [data-is-watching], [data-is-watched], [data-is-in-watchlist], [aria-checked]');
        const close = () => open?.hidePopover();
        let open = null;
        let byKeyboard = false;
        let chosen = false;
        let leaving = 0;

        document.addEventListener('click', event => {
            const button = event.target.closest?.('.mc-menu-btn');
            const item = event.target.closest?.('.mc-menu-item');
            // The second click of a double one would close the menu at once, or it lands on what the
            // first has put there: an item of the menu that opened under the pointer, or the film
            // under the menu that closed.
            if (event.detail > 1 && (chosen || item || button)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                return;
            }
            chosen = Boolean(item);
            // The icon of a status shows the answer before the menu leaves; ⋮ pressed meanwhile opens it again.
            if (chosen && event.detail && isSwitch(item)) {
                clearTimeout(leaving);
                leaving = setTimeout(close, 240);
            } else if (chosen || (button && leaving)) close();
            if (!button) return;
            byKeyboard = event.detail === 0;
            MovieCard.joinMenu(button); // the browser opens or closes it after this event
        }, true);

        document.addEventListener('beforetoggle', event => {
            const menu = event.target;
            if (!menu.classList.contains('mc-menu-dropdown')) return;
            const isOpen = event.newState === 'open';
            menu.previousElementSibling.setAttribute('aria-expanded', String(isOpen));
            if (!isOpen) {
                if (open !== menu) return;
                open = null;
                clearTimeout(leaving);
                leaving = 0;
                return;
            }
            open = menu;
            const card = menu.closest('.movie-card-component');
            if (card) menu.firstElementChild.innerHTML = MovieCard.menuHtml(card);
            menu.dispatchEvent(new CustomEvent('mc-menu-open', { bubbles: true }));
            menu.querySelector('.mc-menu-item:not(:disabled)')?.toggleAttribute('autofocus', byKeyboard);
        }, true);

        document.addEventListener('focusin', event => {
            if (open && !open.contains(event.target) && event.target !== open.previousElementSibling) open.hidePopover();
        });

        document.addEventListener('keydown', event => {
            const button = event.key === 'ArrowDown' && event.target.closest?.('.mc-menu-btn');
            if (!button) return;
            event.preventDefault();
            if (open && open === button.nextElementSibling) open.querySelector('.mc-menu-item:not(:disabled)')?.focus();
            else button.click();
        });
    }

    /**
     * The list of everyone who rated the film: its button opens and closes it; Escape and
     * leaving it close it. Bound to the card, because pages replace the row's markup.
     */
    static bindRatersList(card) {
        const toggle = (button, isOpen) => button?.setAttribute('aria-expanded', String(isOpen));
        const openButton = () => card.querySelector('.mc-raters-count[aria-expanded="true"]');

        card.addEventListener('click', (event) => {
            const button = event.target.closest?.('.mc-raters-count');
            if (button) toggle(button, button.getAttribute('aria-expanded') !== 'true');
        });
        card.addEventListener('keydown', (event) => {
            const button = event.key === 'Escape' && openButton();
            if (!button) return;
            event.stopPropagation();
            toggle(button, false);
            button.focus();
        });
        card.addEventListener('focusout', (event) => {
            if (!event.relatedTarget?.closest?.('.mc-raters-count, .mc-raters-popup')) toggle(openButton(), false);
        });
    }

    /**
     * Create a compact detailed movie card for random page
     * Shows all movie info in a two-column layout that fits on screen
     * @param {Object} movie - Full movie data object
     * @param {Object} options - Configuration options
     * @returns {HTMLElement} - The compact movie card element
     */
    static createCompactDetail(movie, options = {}) {
        // options is currently unused but kept for future extensions

        const text = (key, fallback) => {
            const value = globalThis.i18n?.get?.(key);
            return value && value !== key ? value : fallback;
        };
        // The film page's names of the same facts, without the colon they end with there.
        const label = (key, fallback) => text(`movie_details.meta.${key}`, fallback).replace(/:\s*$/, '');

        // Helper to get person names by profession
        const getPersonsByProfession = (persons, profession) => {
            if (!persons || !Array.isArray(persons)) return [];
            return persons.filter(p => p.profession === profession || p.enProfession === profession);
        };
        
        const formatPersonNames = (persons) => {
            if (!persons || persons.length === 0) return '';
            return persons.slice(0, 3).map(p => p.name || p.enName || '').filter(n => n).join(', ');
        };

        // Extract data
        const fullPosterUrl = typeof PosterUrl !== 'undefined' ? PosterUrl.safe(movie.posterUrl) : '';
        const posterUrl = Utils.pictureAt(fullPosterUrl, this.POSTER_WIDTH) || this.NO_POSTER;
        const names = Utils.filmTitles(movie);
        const movieName = names.title || text('movie_card.unknown_movie', 'Неизвестный фильм');
        const movieAltName = names.other;
        const year = movie.year || '';
        const countries = typeof Utils !== 'undefined' && Utils.formatCountries
            ? Utils.formatCountries(movie.countries)
            : (Array.isArray(movie.countries) ? movie.countries.map(c => (typeof c === 'string' ? c : (c?.name || c?.country || ''))).filter(Boolean).join(', ') : '');
        const genres = Utils.formatGenres(movie.genres);
        const slogan = movie.slogan || '';
        const duration = Number(movie.duration || movie.movieLength || 0) || 0;
        const ageRating = movie.ageRating || movie.ratingAgeLimits || '';
        
        const kpRating = Number(movie.kpRating ?? movie.rating?.kp ?? 0) || 0;
        const imdbRating = Number(movie.imdbRating ?? movie.rating?.imdb ?? 0) || 0;
        const votes = Number(movie.votes?.kp ?? movie.votesKp ?? 0) || 0;
        const imdbVotes = Number(movie.votes?.imdb ?? movie.votesImdb ?? 0) || 0;

        // Persons
        const directors = getPersonsByProfession(movie.persons, 'DIRECTOR');
        const writers = getPersonsByProfession(movie.persons, 'WRITER');
        const producers = getPersonsByProfession(movie.persons, 'PRODUCER');
        const operators = getPersonsByProfession(movie.persons, 'OPERATOR');
        const composers = getPersonsByProfession(movie.persons, 'COMPOSER');
        const designers = getPersonsByProfession(movie.persons, 'DESIGNER');
        const editors = getPersonsByProfession(movie.persons, 'EDITOR');

        // Financial
        const budget = Utils.formatMoney(movie.budget);
        const feesWorld = Utils.formatMoney(movie.fees?.world);

        // Premiere dates
        const premiereWorld = globalThis.i18n?.formatDate(movie.premiere?.world) || '';

        // Build meta items array (only items with values)
        const metaItems = [];
        if (year) metaItems.push({ label: label('year', 'Год производства'), value: year });
        if (countries) metaItems.push({ label: label('country', 'Страна'), value: countries });
        if (genres) metaItems.push({ label: label('genre', 'Жанр'), value: genres });
        if (slogan) metaItems.push({ label: label('slogan', 'Слоган'), value: text('movie_details.meta.quoted', '«{text}»').replace('{text}', () => slogan) });
        if (directors.length > 0) metaItems.push({ label: label('director', 'Режиссёр'), value: formatPersonNames(directors) });
        if (writers.length > 0) metaItems.push({ label: label('writer', 'Сценарий'), value: formatPersonNames(writers) });
        if (producers.length > 0) metaItems.push({ label: label('producer', 'Продюсер'), value: formatPersonNames(producers) });
        if (operators.length > 0) metaItems.push({ label: label('operator', 'Оператор'), value: formatPersonNames(operators) });
        if (composers.length > 0) metaItems.push({ label: label('composer', 'Композитор'), value: formatPersonNames(composers) });
        if (designers.length > 0) metaItems.push({ label: label('designer', 'Художник'), value: formatPersonNames(designers) });
        if (editors.length > 0) metaItems.push({ label: label('editor', 'Монтаж'), value: formatPersonNames(editors) });
        if (budget) metaItems.push({ label: label('finance_budget', 'Бюджет'), value: budget });
        if (feesWorld) metaItems.push({ label: label('finance_world', 'Сборы в мире'), value: feesWorld });
        if (premiereWorld) metaItems.push({ label: label('premiere_world', 'Премьера в мире'), value: premiereWorld });
        if (ageRating) metaItems.push({ label: label('age_rating', 'Возраст'), value: `${ageRating}+` });
        if (duration) {
            const hours = Math.floor(duration / 60);
            const minutes = duration % 60;
            const minutesText = `${minutes} ${label('minutes', 'мин')}`;
            const timeStr = hours > 0 ? `${hours} ${label('hours', 'ч')} ${minutesText}` : minutesText;
            metaItems.push({ label: label('duration', 'Время'), value: timeStr });
        }

        // Canonical ID extraction
        const canonicalMovieId = (typeof Utils !== 'undefined' && Utils.extractKinopoiskId)
            ? (Utils.extractKinopoiskId(movie) || movie.kinopoiskId || movie.id)
            : (movie.kinopoiskId || movie.id);

        // Create card element
        const card = document.createElement('div');
        card.className = 'compact-movie-card';
        if (canonicalMovieId) card.dataset.movieId = String(canonicalMovieId);
        const filmUrl = Utils.filmUrl({ movieId: canonicalMovieId });
        const href = (query = '') => (filmUrl ? ` href="${this.escapeHtml(filmUrl + query)}"` : '');

        card.innerHTML = `
            <div class="cmc-layout">
                <div class="cmc-poster-section">
                    <img src="${this.escapeHtml(posterUrl)}"
                         alt="${this.escapeHtml(movieName)}" 
                         class="cmc-poster"${fullPosterUrl ? ` data-full="${this.escapeHtml(fullPosterUrl)}"` : ''}
                         decoding="async">
                    
                    <div class="cmc-ratings">
                        ${kpRating > 0 ? `
                            <div class="cmc-rating-badge cmc-rating-kp">
                                <span class="cmc-rating-label">${this.escapeHtml(text('movie_card.kinopoisk', 'Кинопоиск'))}</span>
                                <span class="cmc-rating-value">${this.formatProviderRating(kpRating)}</span>
                                ${votes > 0 ? `<span class="cmc-rating-votes">${this.escapeHtml(this.votesText(votes))}</span>` : ''}
                            </div>
                        ` : ''}
                        ${imdbRating > 0 ? `
                            <div class="cmc-rating-badge cmc-rating-imdb">
                                <span class="cmc-rating-label">IMDb</span>
                                <span class="cmc-rating-value">${this.formatProviderRating(imdbRating)}</span>
                                ${imdbVotes > 0 ? `<span class="cmc-rating-votes">${this.escapeHtml(this.votesText(imdbVotes))}</span>` : ''}
                            </div>
                        ` : ''}
                    </div>
                </div>
                
                <div class="cmc-info">
                    <div class="cmc-header">
                        <h2 class="cmc-title"><a${href()}>${this.escapeHtml(movieName)}</a></h2>
                        ${movieAltName && movieAltName !== movieName ? `<p class="cmc-subtitle">${this.escapeHtml(movieAltName)}</p>` : ''}
                        
                        <button class="cmc-reload-btn" data-action="reload" title="${this.escapeHtml(text('random.states.roll_again_title', 'Найти другой фильм'))}">
                            <svg data-icon="REFRESH" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9A7 7 0 0 1 15.6 5.6L17 7M17 3V7H13M17 11A7 7 0 0 1 4.4 14.4L3 13M3 17V13H7"/></svg>
                        </button>
                    </div>
                    
                    <div class="cmc-meta-grid">
                        ${metaItems.map(item => `
                            <div class="cmc-meta-item">
                                <span class="cmc-meta-label">${this.escapeHtml(item.label)}</span>
                                <span class="cmc-meta-value" title="${this.escapeHtml(item.value)}">${this.escapeHtml(item.value)}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </div>
            
            <a${href('&autoplay=true')} class="cmc-watch-btn">
                <svg data-icon="PLAY" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                ${this.escapeHtml(text('random.pool_marathon.watch', 'Смотреть'))}
            </a>
        `;

        // Attach poster error listener (CSP-safe, no inline onerror)
        const posterEl = card.querySelector('.cmc-poster');
        if (posterEl) {
            posterEl.addEventListener('error', () => {
                if (typeof Utils !== 'undefined' && Utils.handlePosterError) {
                    Utils.handlePosterError(posterEl);
                } else {
                    posterEl.src = this.NO_POSTER;
                }
            });
        }

        return card;
    }

    /**
     * Escape HTML to prevent XSS (generic string escaping primitive)
     */
    static escapeHtml(text) {
        if (text === null || text === undefined) return '';
        // String replacement in every environment: the textContent/innerHTML trick
        // leaves quotes unescaped, which broke out of attribute values.
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }
}

// Make available globally and for modules
if (typeof window !== 'undefined') {
    window.MovieCard = MovieCard;
}
if (typeof globalThis !== 'undefined') {
    globalThis.MovieCard = MovieCard;
}
if (typeof document !== 'undefined' && document.addEventListener) MovieCard.bindMenus();
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieCard };
}
