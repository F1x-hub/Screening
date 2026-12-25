/**
 * User ratings and reviews on Movie Details: the live ratings list and its
 * Firestore listener, review cards and the review reader, comment reactions,
 * deleting a rating, and this page's side of the shared rating dialog
 * (src/shared/components/RatingDialog.js): the film, its franchise icons and «Оценить».
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsUserRatings(); they reach page state and
 * helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

// Module-scoped helpers of movie-details.js. The installer hands over a getter, read
// when a helper runs, as when these methods still lived inside that module.
let readDeps = () => ({});
const getRatingIconMarkup = (...args) => readDeps().getRatingIconMarkup(...args);
const getRatingTheme = (...args) => readDeps().getRatingTheme(...args);

const REVIEWS_LIMIT = 50;

// Card of a rating → what it was drawn from.
const drawnFrom = new WeakMap();

class MovieDetailsUserRatingsMethods {
    async loadAndDisplayUserRatings(movieId) {
        return this.setupRatingsListener(movieId);
    }

    renderRatingsEmpty(key) {
        return `<div class="empty-state empty-state--sm user-ratings-empty"><span class="empty-state-icon">${globalThis.Icons?.STAR || ''}</span><h3 class="empty-state-title">${i18n.get(`movie_details.${key}`)}</h3></div>`;
    }

    /**
     * What viewers of «Сеанс» gave the film: from the reviews the page listens to, and once there are
     * more of them than it reads, from the film's shared totals. Null until the reviews have answered.
     */
    getViewersSummary(movieId = this.selectedMovie?.kinopoiskId) {
        const totals = this.viewersTotals?.movieId === String(movieId) ? this.viewersTotals : null;
        if (String(this.latestRatingsSnapshotMovieId || '') !== String(movieId)) return totals;
        const scores = this.latestRatingsSnapshot.map(({ rating }) => Number(rating)).filter(score => score >= 1 && score <= 10);
        if (totals?.count > scores.length) return totals;
        return { count: scores.length, average: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : 0 };
    }

    /** Asked for once per film, and only when the list is full: it is then a part of the reviews. */
    async loadViewersTotals(movieId) {
        if (this.latestRatingsSnapshot.length < REVIEWS_LIMIT || this.viewersTotals?.movieId === String(movieId)) return;
        this.viewersTotals = { movieId: String(movieId), count: 0, average: 0 };
        try {
            const film = (await firebaseManager.getMovieCacheService().getFilmCards([movieId], ['avgRating', 'ratingsCount']))[movieId];
            if (this.viewersTotals.movieId !== String(movieId)) return;
            Object.assign(this.viewersTotals, { count: Number(film?.ratingsCount) || 0, average: Number(film?.avgRating) || 0 });
            this.patchViewersScore();
        } catch (error) {
            console.warn('[MovieDetails] The film totals did not load:', error);
        }
    }

    /** The third of the ratings plate with the viewers' average; a press opens their reviews. */
    renderViewersTile(movie) {
        const summary = this.getViewersSummary(movie?.kinopoiskId);
        const name = this.escapeHtml(i18n.get('app.name'));
        const open = this.escapeHtml(i18n.get('movie_details.open_viewers'));
        const score = summary?.count ? Utils.formatDecimal(summary.average) : '';
        const votes = summary?.count ? i18n.plural('movie_card.votes', summary.count, true) : '';
        const body = summary
            ? `<span class="rating-value${score ? '' : ' rating-value--unavailable'}">${score || '—'}</span>
                <span class="rating-votes${votes ? '' : ' rating-votes--placeholder" aria-hidden="true'}">${votes ? this.shortVotes(summary.count) : '&nbsp;'}</span>`
            : `<span class="rating-value rating-value--skeleton" aria-hidden="true"></span>
                <span class="rating-votes rating-votes--skeleton" aria-hidden="true"></span>`;
        return `<button type="button" class="rating-item-large viewers rating-item-large--link" data-action="show-viewers-ratings" title="${open}" aria-label="${name}${score ? `: ${score}, ${votes}` : ''}. ${open}"><span class="rating-label">${name}</span>
                ${body}</button>`;
    }

    patchViewersScore() {
        this.patchRatingsSummary();
        const tile = this.elements?.movieDetailsContainer?.querySelector?.('.rating-item-large.viewers');
        if (!tile) return;
        const holder = document.createElement('div');
        holder.innerHTML = this.renderViewersTile(this.selectedMovie);
        const next = holder.firstElementChild;
        if (tile.innerHTML === next.innerHTML) return;
        tile.innerHTML = next.innerHTML;
        tile.setAttribute('aria-label', next.getAttribute('aria-label'));
    }

    /** From the plate to the reviews: the place is held while the rows above them load. */
    showViewersRatings() {
        const title = document.getElementById('userRatingsTitle');
        if (!title) return;
        Utils.holdPlace(() => window.scrollY + title.getBoundingClientRect().top - parseFloat(getComputedStyle(title).scrollMarginTop || 0));
        title.focus({ preventScroll: true });
    }

    getRatingsRenderElements(movieId) {
        const ratingsSection = document.getElementById('userRatingsSection');
        if (!ratingsSection || String(ratingsSection.dataset.movieId || '') !== String(movieId)) return null;

        return {
            ratingsSection,
            loadingEl: ratingsSection.querySelector('.user-ratings-loading'),
            contentEl: ratingsSection.querySelector('.user-ratings-content')
        };
    }

    renderRatingsSnapshot(movieId, ratings, currentUser) {
        const renderElements = this.getRatingsRenderElements(movieId);
        if (!renderElements || !Array.isArray(ratings)) return false;

        const { contentEl, loadingEl } = renderElements;
        if (!contentEl) return false;

        this.drawRatings(contentEl, ratings, currentUser?.uid);
        this.patchRatingsSummary();
        if (loadingEl) loadingEl.style.display = 'none';
        if (this.pendingReviewRatingId && ratings.some(rating => String(rating.id) === String(this.pendingReviewRatingId))) {
            const ratingId = this.pendingReviewRatingId;
            this.pendingReviewRatingId = null;
            setTimeout(() => this.openReviewReaderByRatingId(ratingId), 0);
        }
        // Opened from «Новые реакции»: the rating that got one comes into view and stays there while the page fills.
        const card = this.askedRatingId && `.user-rating-card[data-rating-id="${CSS.escape(this.askedRatingId)}"]`;
        if (card && contentEl.querySelector(card)) {
            this.askedRatingId = null;
            Utils.holdPlace(() => {
                const box = document.querySelector(card)?.getBoundingClientRect();
                return box ? window.scrollY + box.top - (window.innerHeight - box.height) / 2 : window.scrollY;
            });
            contentEl.querySelector(card).animate([{ background: 'var(--ui-color-surface-muted)' }, {}], { duration: 1600, easing: 'ease-in' });
        }
        return true;
    }

    rehydrateRatingsForCurrentRender(movieId) {
        if (String(this.latestRatingsSnapshotMovieId || '') !== String(movieId)) return false;
        return this.renderRatingsSnapshot(movieId, this.latestRatingsSnapshot || [], this.latestRatingsSnapshotUser);
    }

    setupCommentReactionListeners() {
        if (this._commentReactionListenerBound) return;
        this._commentReactionListenerBound = true;

        document.addEventListener('click', async (event) => {
            const pickerToggle = event.target?.closest?.('[data-action="toggle-comment-reaction-picker"]');
            if (pickerToggle) {
                event.preventDefault();
                event.stopPropagation();
                const reactionBar = pickerToggle.closest('[data-comment-reactions]');
                const picker = reactionBar?.querySelector('[data-comment-reaction-picker]');
                if (reactionBar && picker && typeof CommentReactionBar !== 'undefined') {
                    const open = picker.hidden;
                    CommentReactionBar.setPickerOpen(reactionBar, open);
                    if (open) picker.querySelector('[data-reaction-type]:not([disabled])')?.focus();
                }
                return;
            }

            const button = event.target?.closest?.('[data-action="toggle-comment-reaction"]');
            if (!button) {
                if (!event.target?.closest?.('[data-comment-reactions]') && typeof CommentReactionBar !== 'undefined') {
                    CommentReactionBar.closeOpenPickers();
                }
                return;
            }

            event.preventDefault();
            event.stopPropagation();
            await this.toggleCommentReaction(button);
        });

        this.getModalStack().register('comment-reaction-picker', {
            order: 100,
            isOpen: () => Boolean(
                typeof CommentReactionBar !== 'undefined'
                && document.querySelector('[data-comment-reaction-picker]:not([hidden])')?.closest('[data-comment-reactions]')
            ),
            close: () => {
                const picker = document.querySelector('[data-comment-reaction-picker]:not([hidden])');
                const reactionBar = picker?.closest('[data-comment-reactions]');
                const trigger = reactionBar?.querySelector('[data-action="toggle-comment-reaction-picker"]');
                CommentReactionBar.setPickerOpen(reactionBar, false);
                trigger?.focus();
            }
        });
    }

    async hydrateCommentReactions(ratings, currentUser) {
        const reactionService = firebaseManager.getCommentReactionService?.();
        if (!reactionService || !Array.isArray(ratings) || ratings.length === 0) return;

        const ratingIds = ratings.map((rating) => rating.id).filter(Boolean);
        if (ratingIds.length === 0) return;

        try {
            await reactionService.loadConfig?.();
            if (!this.commentReactionConfigUnsubscribe) {
                this.commentReactionConfigUnsubscribe = reactionService.subscribeToConfig?.(() => {
                    this.refreshCommentReactionBars();
                });
            }
            const [summaryMap, userReactionMap] = await Promise.all([
                reactionService.getSummaryMap(ratingIds),
                currentUser
                    ? reactionService.getUserReactionMap(currentUser.uid, ratingIds)
                    : Promise.resolve(new Map())
            ]);

            ratingIds.forEach((ratingId) => this.commentUserReactions.delete(ratingId));
            summaryMap.forEach((summary, ratingId) => this.commentReactionSummaries.set(ratingId, summary));
            userReactionMap.forEach((types, ratingId) => this.commentUserReactions.set(ratingId, types));

            ratings.forEach((rating) => {
                const bar = document.querySelector(`[data-comment-reactions="true"][data-rating-id="${rating.id}"]`);
                if (bar && typeof CommentReactionBar !== 'undefined') {
                    CommentReactionBar.update(
                        bar,
                        this.commentReactionSummaries.get(rating.id),
                        this.commentUserReactions.get(rating.id) || null
                    );
                }
            });
        } catch (error) {
            console.warn('[CommentReactions] Failed to hydrate reaction state:', error);
        }
    }

    refreshCommentReactionBars() {
        if (typeof CommentReactionBar === 'undefined') return;
        document.querySelectorAll('[data-comment-reactions="true"]').forEach((bar) => {
            const ratingId = bar.getAttribute('data-rating-id');
            if (!ratingId) return;
            CommentReactionBar.update(
                bar,
                this.commentReactionSummaries.get(ratingId),
                this.commentUserReactions.get(ratingId) || null
            );
        });
    }

    async toggleCommentReaction(button) {
        const reactionBar = button.closest('[data-comment-reactions]');
        const ratingId = button.getAttribute('data-rating-id') || reactionBar?.getAttribute('data-rating-id');
        const movieId = button.getAttribute('data-movie-id')
            || reactionBar?.getAttribute('data-movie-id')
            || this.selectedMovie?.kinopoiskId
            || this._currentMovieId;
        const type = button.getAttribute('data-reaction-type');
        if (!ratingId || !movieId || !type || this.commentReactionPending.has(ratingId)) return;

        if (reactionBar && typeof CommentReactionBar !== 'undefined') {
            CommentReactionBar.setPickerOpen(reactionBar, false);
        }

        const currentUser = this.currentUser || firebaseManager.getCurrentUser?.();
        if (!currentUser) {
            Utils.showToast(i18n.get('navbar.sign_in'), 'warning');
            return;
        }

        const reactionService = firebaseManager.getCommentReactionService?.();
        if (!reactionService) return;

        // Own reviews render a read-only bar; this guards a bar drawn before sign-in changed.
        const ratingAuthorId = this.latestRatingsSnapshot?.find(item => String(item.id) === String(ratingId))?.userId ?? null;
        if (typeof CommentReactionService !== 'undefined'
            && CommentReactionService.isOwnRating({ userId: currentUser.uid, ratingId, movieId, ratingAuthorId })) {
            Utils.showToast(i18n.get('movie_details.own_review_reaction'), 'warning');
            return;
        }

        const storedTypes = this.commentUserReactions.get(ratingId);
        const previousTypes = Array.isArray(storedTypes) ? [...storedTypes] : (storedTypes ? [storedTypes] : []);
        const hasReaction = previousTypes.includes(type);
        const maxReactions = typeof CommentReactionService !== 'undefined'
            ? CommentReactionService.MAX_REACTIONS_PER_USER
            : 3;
        if (!hasReaction && previousTypes.length >= maxReactions) {
            Utils.showToast(i18n.get('movie_details.max_reactions'), 'warning');
            return;
        }

        const nextTypes = hasReaction
            ? previousTypes.filter((reactionType) => reactionType !== type)
            : [...previousTypes, type];
        const currentSummary = this.commentReactionSummaries.get(ratingId) || { counts: {} };
        const optimisticCounts = { ...(currentSummary.counts || {}) };

        if (hasReaction) {
            optimisticCounts[type] = Math.max(0, Number(optimisticCounts[type] || 0) - 1);
        } else {
            optimisticCounts[type] = Number(optimisticCounts[type] || 0) + 1;
        }

        const previousOrder = Array.isArray(currentSummary.order)
            ? currentSummary.order
            : Object.keys(currentSummary.counts || {}).filter((k) => Number(currentSummary.counts[k]) > 0);
        const optimisticOrder = [...previousOrder];
        if (!hasReaction && !optimisticOrder.includes(type)) {
            optimisticOrder.push(type);
        } else if (hasReaction && optimisticCounts[type] <= 0) {
            const idx = optimisticOrder.indexOf(type);
            if (idx !== -1) optimisticOrder.splice(idx, 1);
        }

        const optimisticSummary = {
            ...currentSummary,
            ratingId,
            movieId,
            counts: optimisticCounts,
            order: optimisticOrder,
            total: Object.values(optimisticCounts).reduce((sum, c) => sum + c, 0)
        };
        this.commentReactionPending.add(ratingId);
        this.commentUserReactions.set(ratingId, nextTypes);
        this.commentReactionSummaries.set(ratingId, optimisticSummary);

        if (reactionBar && typeof CommentReactionBar !== 'undefined') {
            CommentReactionBar.update(reactionBar, optimisticSummary, nextTypes, { isPending: true });
        }

        try {
            await reactionService.toggleReaction({
                userId: currentUser.uid,
                ratingId,
                movieId,
                type,
                ratingAuthorId
            });
            this.commentReactionSummaries.set(ratingId, optimisticSummary);
            this.commentUserReactions.set(ratingId, nextTypes);
            if (reactionBar && typeof CommentReactionBar !== 'undefined') {
                CommentReactionBar.update(reactionBar, optimisticSummary, nextTypes, { isPending: false });
            }
        } catch (error) {
            this.commentUserReactions.set(ratingId, previousTypes);
            this.commentReactionSummaries.set(ratingId, currentSummary);
            if (reactionBar && typeof CommentReactionBar !== 'undefined') {
                CommentReactionBar.update(reactionBar, currentSummary, previousTypes, { isPending: false });
            }
            console.error('[CommentReactions] Failed to toggle reaction:', error);
            const message = error?.code === 'MAX_COMMENT_REACTIONS'
                ? i18n.get('movie_details.max_reactions')
                : error?.code === 'OWN_COMMENT_REACTION'
                    ? i18n.get('movie_details.own_review_reaction')
                    : i18n.get('movie_details.reaction_failed');
            Utils.showToast(message, 'error');
        } finally {
            this.commentReactionPending.delete(ratingId);
            if (reactionBar && typeof CommentReactionBar !== 'undefined') {
                const latestSummary = this.commentReactionSummaries.get(ratingId) || optimisticSummary;
                const latestTypes = this.commentUserReactions.get(ratingId) || nextTypes;
                CommentReactionBar.update(reactionBar, latestSummary, latestTypes, { isPending: false });
            }
        }
    }

    async setupRatingsListener(movieId) {
        // Отписываемся от предыдущего слушателя (смена фильма)
        this.destroyRatingsListener();

        const elements = this.getRatingsRenderElements(movieId);
        // Back on the tab, the reviews of the same film stay on screen while they are read again.
        if (String(this.latestRatingsSnapshotMovieId || '') !== String(movieId)) {
            this.latestRatingsSnapshot = null;
            this.latestRatingsSnapshotMovieId = null;
            this.latestRatingsSnapshotUser = null;
            if (elements?.loadingEl) elements.loadingEl.style.display = 'flex';
            elements?.contentEl?.replaceChildren();
        }
        if (!elements) return;

        // Карта профилей пользователей (кеш на время жизни страницы)
        if (!this._userProfileCache) this._userProfileCache = new Map();

        // Используем onAuthStateChanged напрямую от Firebase для надежности
        const auth = firebaseManager.auth;

        if (this._unsubscribeAuthWait) {
            this._unsubscribeAuthWait();
            this._unsubscribeAuthWait = null;
        }

        this._unsubscribeAuthWait = auth.onAuthStateChanged(async (user) => {
            // Сразу отписываемся — нужен только первый вызов при инициализации/смене пользователя
            if (this._unsubscribeAuthWait) {
                this._unsubscribeAuthWait();
                this._unsubscribeAuthWait = null;
            }

            if (!user) {
                this.currentUser = null;
                this.currentPersonalRating = null;
                this.currentSeriesEpisodeRatings = {
                    exists: false, episodes: {}
                };
                this.patchPersonalRating(null, this.capturePageContext(this.selectedMovie));
                this.updateSeriesEpisodeRatingUI();
            }

            await this._startSnapshot(movieId, user);
        });
    }

    async _startSnapshot(movieId, currentUser) {
        this._currentMovieId = movieId;
        const previousUid = this.currentUser?.uid || null;
        this.currentUser = currentUser;
        if (previousUid !== (currentUser?.uid || null)) {
            this.episodeRatingUiVersion += 1;
            this.isEpisodeRatingMutationPending = false;
            this.currentPersonalRating = null;
            this.currentSeriesEpisodeRatings = {
                exists: false, episodes: {}
            };
            this.patchPersonalRating(null, this.capturePageContext(this.selectedMovie));
            this.updateSeriesEpisodeRatingUI();
            if (currentUser && this.selectedMovie && String(this.selectedMovie.kinopoiskId) === String(movieId)) {
                void this.loadPersonalState(movieId).catch(error => console.warn('[MovieDetails] Failed to refresh personal state after auth change:', error));
            }
        }
        const userService = firebaseManager.getUserService();

        // Приводим ID фильма к правильному типу данных для точного сопоставления
        const targetMovieId = typeof movieId === 'number' ? movieId : (Number(movieId) || movieId);

        // Top-level коллекция с фильтром по movieId
        const query = firebaseManager.db
            .collection('ratings')
            .where('movieId', '==', targetMovieId)
            .orderBy('createdAt', 'desc')
            .limit(REVIEWS_LIMIT);

        // Before the server answers, a snapshot holds only what this tab happens to know:
        // an empty one does not say that nobody rated the film.
        let answered = false;
        let asked = false;
        const isShown = () => String(this.latestRatingsSnapshotMovieId || '') === String(movieId);
        const fail = (error) => {
            console.error('[RatingsListener] Reviews did not load:', error);
            if (this._ratingsUnsubscribe !== unsubscribe || isShown()) return;
            const { loadingEl, contentEl } = this.getRatingsRenderElements(movieId) || {};
            this.viewersTotals = { movieId: String(movieId), count: 0, average: 0 };
            this.patchViewersScore();
            if (loadingEl) loadingEl.style.display = 'none';
            contentEl?.replaceChildren(Utils.retryBanner('movie_details.error_loading_reviews', () => this.setupRatingsListener(movieId)));
        };

        const unsubscribe = query.onSnapshot(
            { includeMetadataChanges: true },
            async (snapshot) => {
                if (!answered && snapshot.empty && snapshot.metadata.fromCache) {
                    if (asked) return;
                    asked = true;
                    // A read opens the connection anew, and this listener goes on over it.
                    query.limit(1).get().catch(fail);
                    return;
                }

                const isInitialSnapshot = !answered;
                answered ||= !snapshot.metadata.fromCache;

                // Keep the snapshot as the render source so a same-movie DOM replacement
                // can rehydrate immediately instead of waiting for Firestore.
                const ratings = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
                this.latestRatingsSnapshot = ratings;
                this.latestRatingsSnapshotMovieId = String(movieId);
                this.latestRatingsSnapshotUser = currentUser || null;
                this.patchViewersScore();
                void this.loadViewersTotals(movieId);

                // Reviews are useful before the profile lookups settle.
                if (isInitialSnapshot) {
                    this.renderRatingsSnapshot(movieId, ratings, currentUser);
                    this.hydrateCommentReactions(ratings, currentUser);
                }

                // Ждём профили новых пользователей (только для добавленных)
                const addedDocs = snapshot.docChanges().filter(c => c.type === 'added');
                const newUserIds = addedDocs
                    .map(c => c.doc.data().userId)
                    .filter(uid => uid && !this._userProfileCache.has(uid));

                if (newUserIds.length > 0) {
                    try {
                        const profiles = await userService.getUserProfilesByIds([...new Set(newUserIds)]);
                        profiles.forEach(p => {
                            const key = p.userId || p.id;
                            if (key) this._userProfileCache.set(key, p);
                        });
                    } catch (e) {
                        console.warn('[RatingsListener] Failed to load user profiles:', e);
                    }
                }

                // Также обновляем профиль текущего пользователя, если нужен
                if (currentUser && !this._userProfileCache.has(currentUser.uid)) {
                    try {
                        const p = await userService.getUserProfile(currentUser.uid);
                        if (p) this._userProfileCache.set(currentUser.uid, p);
                    } catch { /* ignore */ }
                }

                // Out of a full list a review also leaves when a newer one pushes it out.
                const isWhole = ratings.length < REVIEWS_LIMIT;
                const changes = isInitialSnapshot ? [] : snapshot.docChanges();
                for (const { type, doc } of changes) {
                    if (type !== 'removed' || isWhole) this.followOwnRating({ id: doc.id, ...doc.data() }, type === 'removed');
                }
                // A newer snapshot may have arrived during the lookups: the page shows the newest list, not this one.
                if (!isShown()) return;
                this.renderRatingsSnapshot(movieId, this.latestRatingsSnapshot, currentUser);
                this.hydrateCommentReactions(changes.filter(({ type }) => type !== 'removed').map(({ doc }) => ({ id: doc.id })), currentUser);
            },
            fail
        );
        this._ratingsUnsubscribe = unsubscribe;

        // Регистрируем обработчики отписки (идемпотентны)
        if (!this._ratingsListenerPageBound) {
            this._ratingsListenerPageBound = true;

            window.addEventListener('beforeunload', () => this.destroyRatingsListener());

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') {
                    this.destroyRatingsListener();
                } else if (document.visibilityState === 'visible' && this._currentMovieId) {
                    this.setupRatingsListener(this._currentMovieId);
                }
            });
        }
    }

    /** Отписывается от текущего onSnapshot-слушателя */
    destroyRatingsListener() {
        if (this._unsubscribeAuthWait) {
            this._unsubscribeAuthWait();
            this._unsubscribeAuthWait = null;
        }
        if (this._ratingsUnsubscribe) {
            this._ratingsUnsubscribe();
            this._ratingsUnsubscribe = null;
        }
    }

    /**
     * Рендерит выпадающее меню действий карточки оценки в системном стиле .mc-menu-*
     */
    _renderRatingMenu(ratingId) {
        return `
            <div class="mc-menu-container user-rating-menu-container">
                <button type="button" class="mc-menu-btn" data-rating-id="${this.escapeHtml(ratingId)}" aria-haspopup="menu" aria-expanded="false" aria-label="${i18n.get('movie_card.options')}" title="${i18n.get('movie_card.options')}">
                    <span class="mc-menu-icon"><svg data-icon="MORE_VERTICAL" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 2.4A1.6 1.6 0 1 0 10 5.6A1.6 1.6 0 1 0 10 2.4ZM10 8.4A1.6 1.6 0 1 0 10 11.6A1.6 1.6 0 1 0 10 8.4ZM10 14.4A1.6 1.6 0 1 0 10 17.6A1.6 1.6 0 1 0 10 14.4Z"/></svg></span>
                </button>
                <div class="mc-menu-dropdown" popover="auto"><div focusgroup="menu nomemory">
                    <button class="mc-menu-item" data-rating-id="${this.escapeHtml(ratingId)}" data-action="edit-user-rating">
                        <span class="mc-menu-item-icon"><svg data-icon="EDIT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16L4.8 12.2L12.6 4.4A1.7 1.7 0 0 1 15 4.4L15.6 5A1.7 1.7 0 0 1 15.6 7.4L7.8 15.2Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10.4 6.6L12.6 4.4A1.7 1.7 0 0 1 15 4.4L15.6 5A1.7 1.7 0 0 1 15.6 7.4L13.4 9.6Z"/></svg></span>
                        <span class="mc-menu-item-text">${i18n.get('movie_details.edit')}</span>
                    </button>
                    <button class="mc-menu-item delete-item" data-rating-id="${this.escapeHtml(ratingId)}" data-action="delete-user-rating">
                        <span class="mc-menu-item-icon"><svg data-icon="TRASH" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7 4V3A1 1 0 0 1 8 2H12A1 1 0 0 1 13 3V4H16A1 1 0 0 1 17 5V6A1 1 0 0 1 16 7H4A1 1 0 0 1 3 6V5A1 1 0 0 1 4 4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 8V15A2 2 0 0 0 7 17H13A2 2 0 0 0 15 15V8M10 10V13"/></svg></span>
                        <span class="mc-menu-item-text">${i18n.get('movie_details.delete')}</span>
                    </button>
                </div></div>
            </div>
        `;
    }

    /** The text of a rating: a comment, a longer review or both. */
    hasText(rating) {
        return Boolean(Utils.normalizeRatingComment(rating.comment) || this.normalizeReviewForDisplay(rating.review));
    }

    /**
     * One rating: a card when it says something, a short row when it is only a score. The class of a card and
     * its rating id are the same for both.
     */
    _buildRatingCard(rating, currentUserId) {
        const profile = this._userProfileCache?.get(rating.userId);
        const isOwn = Boolean(currentUserId && rating.userId === currentUserId);
        const userName = profile?.displayName || rating.userName || i18n.get('movie_card.user_fallback');
        const when = i18n.formatRelativeTime(rating.createdAt);
        const comment = Utils.normalizeRatingComment(rating.comment);
        const hasText = this.hasText(rating);
        const reactions = typeof CommentReactionBar === 'undefined' ? '' : CommentReactionBar.render({
            ratingId: rating.id,
            movieId: rating.movieId || rating.kinopoiskId || this.selectedMovie?.kinopoiskId || this._currentMovieId,
            summary: this.commentReactionSummaries?.get(rating.id),
            userReaction: this.commentUserReactions?.get(rating.id) || null,
            // Nobody reacts to their own review or to a bare score: the bar shows the counts there are.
            readOnly: isOwn || !hasText
        });
        const score = this.escapeHtml(rating.rating);

        const card = document.createElement('li');
        card.className = `user-rating-card${hasText ? '' : ' user-rating-card--silent'}${isOwn ? ' current-user' : ''}`;
        card.dataset.ratingId = rating.id;
        card.innerHTML = `
            <div class="user-rating-header">
                ${Utils.avatarHtml(userName, profile?.photoURL, 'user-rating-avatar', ' loading="lazy"')}
                <div class="user-rating-info">
                    <a class="user-rating-name"${rating.userId ? ` href="${this.escapeHtml(Utils.profileUrl(rating.userId))}"` : ''}>${isOwn ? i18n.get('movie_details.you') : this.escapeHtml(userName)}</a>
                    ${when && `<span class="user-rating-date" title="${i18n.formatDate(rating.createdAt)}">${when}</span>`}
                </div>
                ${hasText ? '' : reactions}
                <div class="user-rating-score" role="img" aria-label="${score}/10"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>${score}</div>
                ${isOwn ? this._renderRatingMenu(rating.id) : ''}
            </div>
            ${comment ? `<div class="user-rating-comment">${Utils.parseSpoilers(Utils.linkify(this.escapeHtml(comment)))}</div>` : ''}
            ${this.renderRatingReview(rating)}
            ${hasText ? reactions : ''}
        `;
        return card;
    }

    /**
     * Draws the ratings over what the page shows: those that say something as cards, the newest first, then the
     * bare scores with the viewer's own one ahead. One that did not change stays the element it was, with its open menu.
     */
    drawRatings(contentEl, ratings, currentUserId) {
        if (!ratings.length) {
            contentEl.innerHTML = this.renderRatingsEmpty('be_first');
            return;
        }
        let container = contentEl.querySelector('.user-ratings-container');
        const isFirst = !container;
        if (isFirst) {
            contentEl.innerHTML = this.renderRatingsFrame();
            container = contentEl.firstElementChild;
        }

        const shown = new Map([...container.querySelectorAll('.user-rating-card')].map(card => [card.dataset.ratingId, card]));
        const held = document.activeElement?.closest?.('.user-rating-card');
        const place = (list, wanted) => {
            const cards = wanted.map(rating => {
                const { displayName, photoURL } = this._userProfileCache?.get(rating.userId) || {};
                const source = JSON.stringify([rating, displayName, photoURL, currentUserId === rating.userId]);
                const before = shown.get(String(rating.id));
                if (before && drawnFrom.get(before) === source) return before;
                const card = this._buildRatingCard(rating, currentUserId);
                drawnFrom.set(card, source);
                if (!before && !isFirst) {
                    card.classList.add('rating-card-entering');
                    card.addEventListener('animationend', () => card.classList.remove('rating-card-entering'), { once: true });
                }
                return card;
            });
            [...list.children].filter(card => !cards.includes(card)).forEach(card => card.remove());
            cards.forEach((card, index) => {
                if (list.children[index] !== card) list.insertBefore(card, list.children[index] || null);
            });
        };
        const isOwn = rating => Boolean(currentUserId) && rating.userId === currentUserId;
        const silent = ratings.filter(rating => !this.hasText(rating));
        const [written, scores] = container.querySelectorAll('.user-ratings-list');
        place(written, ratings.filter(rating => this.hasText(rating)));
        place(scores, [...silent.filter(isOwn), ...silent.filter(rating => !isOwn(rating))]);

        if (held && !held.isConnected) {
            container.querySelector(`.user-rating-card[data-rating-id="${CSS.escape(held.dataset.ratingId)}"] .mc-menu-btn`)?.focus({ preventScroll: true });
        }
    }

    renderRatingsFrame() {
        const bars = Array.from({ length: 10 }, (_, index) => `<li><i></i><span aria-hidden="true">${index + 1}</span></li>`).join('');
        return `<div class="user-ratings-container">
                <div class="user-ratings-summary">
                    <div class="user-ratings-average"><b></b><span></span></div>
                    <ul class="user-ratings-spread" aria-label="${i18n.get('movie_details.scores_spread')}">${bars}</ul>
                    <p class="user-ratings-part" hidden>${i18n.get('movie_details.last_scores', { count: REVIEWS_LIMIT })}</p>
                </div>
                <div class="user-ratings-lists">
                    <ul class="user-ratings-list"></ul>
                    <section class="user-ratings-silent"><h3>${i18n.get('movie_details.without_text')}</h3><ul class="user-ratings-list"></ul></section>
                </div>
            </div>`;
    }

    /** The average, the number of ratings and a bar for every score; the viewer's own score stands out. */
    patchRatingsSummary() {
        const summary = document.querySelector?.('#userRatingsSection .user-ratings-summary');
        const totals = this.getViewersSummary();
        if (!summary || !totals || !this.latestRatingsSnapshot) return;
        const ratings = this.latestRatingsSnapshot;
        const uid = this.latestRatingsSnapshotUser?.uid;
        const isPart = totals.count > ratings.length;
        const written = isPart ? 0 : ratings.filter(rating => this.hasText(rating)).length;
        const votes = i18n.plural('movie_card.votes', totals.count);

        const [average, words] = summary.querySelector('.user-ratings-average').children;
        average.textContent = Utils.formatDecimal(totals.average);
        words.textContent = written ? `${votes},\n${i18n.get('movie_details.with_text', { count: written })}` : votes;
        summary.querySelector('.user-ratings-part').hidden = !isPart;

        const counts = Array.from({ length: 10 }, (_, index) => ratings.filter(({ rating }) => Math.round(rating) === index + 1).length);
        const own = Math.round(ratings.find(({ userId }) => uid && userId === uid)?.rating);
        [...summary.querySelector('.user-ratings-spread').children].forEach((bar, index) => {
            const label = i18n.plural('movie_card.votes', counts[index]);
            bar.style.setProperty('--share', `${Math.round(counts[index] / Math.max(...counts) * 100)}%`);
            bar.classList.toggle('is-empty', !counts[index]);
            bar.classList.toggle('is-own', index + 1 === own);
            bar.title = label;
            bar.setAttribute('aria-label', `${index + 1}: ${label}`);
        });
    }

    renderRatingReview(rating) {
        const review = this.normalizeReviewForDisplay(rating?.review);
        if (!review) return '';

        const previewLimit = 360;
        const reviewChars = Array.from(review);
        const preview = reviewChars.slice(0, previewLimit).join('');
        const suffix = reviewChars.length > previewLimit ? '…' : '';
        return `
            <section class="user-rating-review" aria-label="${i18n.get('movie_details.review')}">
                <div class="user-rating-review__preview">${Utils.parseSpoilers(Utils.linkify(this.escapeHtml(preview + suffix)))}</div>
                <button class="user-rating-review__read btn btn-sm" type="button" data-action="read-rating-review" data-rating-id="${this.escapeHtml(rating.id)}">${i18n.get('movie_card.read_review')}</button>
            </section>
        `;
    }

    openReviewReaderByRatingId(ratingId) {
        const rating = this.latestRatingsSnapshot?.find(item => String(item.id) === String(ratingId));
        if (rating) {
            this.openReviewReader(rating);
            return;
        }
        Utils.showToast(i18n.get('movie_details.review_loading'), 'warning');
    }

    openReviewReader(rating) {
        const review = this.normalizeReviewForDisplay(rating?.review);
        if (!review || !this.elements.reviewReaderModal || !this.elements.reviewReaderBody) return;

        const profile = this._userProfileCache?.get(rating.userId);
        this.activeReviewReaderRating = rating;
        this.elements.reviewReaderTitle.textContent = profile?.displayName || rating.userName || i18n.get('movie_card.user_fallback');
        this.elements.reviewReaderMeta.textContent = this.selectedMovie?.name || '';
        this.elements.reviewReaderBody.innerHTML = Utils.parseSpoilers(Utils.linkify(this.escapeHtml(review)));
        Utils.bindSpoilerReveal(this.elements.reviewReaderBody);
        if (this.elements.reviewReaderReport) {
            const isOwnReview = this.currentUser?.uid && this.currentUser.uid === rating.userId;
            this.elements.reviewReaderReport.hidden = Boolean(isOwnReview);
        }
        this.openAccessibleDialog(this.elements.reviewReaderModal, document.activeElement);
    }

    closeReviewReader() {
        this.closeAccessibleDialog(this.elements.reviewReaderModal);
        this.activeReviewReaderRating = null;
    }

    reportActiveReview() {
        const rating = this.activeReviewReaderRating;
        if (!rating) return;
        const review = {
            targetType: 'rating-review',
            targetRatingId: rating.id,
            targetMovieId: Number(rating.movieId || this.selectedMovie?.kinopoiskId),
            targetAuthorId: rating.userId
        };
        this.closeReviewReader();
        window.navigation?.openReport(review);
    }

    /** Deletes the viewer's own rating: it leaves the page at once and comes back if the server refuses. */
    deleteUserRating(ratingId) {
        const movieId = this.selectedMovie.kinopoiskId;
        return this.getRatingDialog().remove({
            user: this.currentUser, service: firebaseManager.getRatingService(), movieId, ratingId,
            hide: () => {
                const before = this.personalStateSnapshot?.rating;
                const ratings = this.latestRatingsSnapshot || [];
                const index = ratings.findIndex(({ id }) => id === ratingId);
                const removed = index < 0 ? [] : ratings.splice(index, 1);
                const show = rating => {
                    this.setPersonalRating(movieId, rating);
                    this.patchViewersScore();
                    this.rehydrateRatingsForCurrentRender(movieId);
                };
                show(null);
                return () => {
                    if (!this.latestRatingsSnapshot?.some(({ id }) => id === ratingId)) this.latestRatingsSnapshot?.splice(index, 0, ...removed);
                    show(before);
                };
            }
        });
    }

    // Rating dialog: the shared RatingDialog (src/shared/components/RatingDialog.js).
    // This page gives it the film, the franchise icons and the place that shows the rating.
    getRatingDialog() {
        return global.RatingDialog.shared();
    }

    isRatingDialogOpen() {
        return Boolean(global.RatingDialog?.instance?.isOpen());
    }

    showRatingModal(movie) {
        if (!this.getViewer()) {
            window.navigation?.showAuthModal?.('login');
            return;
        }
        const theme = getRatingTheme(movie);
        this.getRatingDialog().open({ ...this.getRatingOptions(movie), theme, iconMarkup: getRatingIconMarkup(theme) });
    }

    closeRatingModal() {
        return global.RatingDialog?.instance?.close() || false;
    }

    /** Stores a rating given outside the dialog: on the player's card at the end of the film. */
    saveRating(movie, request) {
        return this.getRatingDialog().store(this.getRatingOptions(movie), request);
    }

    getRatingOptions(movie) {
        const movieId = movie.kinopoiskId;
        const rating = this.personalStateSnapshot?.rating;
        return {
            movie,
            user: this.getViewer(),
            service: firebaseManager.getRatingService(),
            // Undefined until the page has read it, null when there is none.
            known: rating && { comment: '', review: '', ...rating },
            onLoaded: stored => { if (stored) this.setPersonalRating(movieId, stored); },
            show: request => this.showPersonalRating(movieId, request),
            onSaved: saved => this.setPersonalRating(movieId, { ...saved, ...this.currentPersonalRating, id: saved.id })
        };
    }

    /** Puts a rating on the page before it is stored; returns the way back. */
    showPersonalRating(movieId, request) {
        const before = this.personalStateSnapshot?.rating;
        const rating = { ...before, rating: request.rating };
        if (request.commentChanged) rating.comment = request.comment;
        if (request.reviewChanged) rating.review = request.review;
        this.setPersonalRating(movieId, rating);
        return () => this.setPersonalRating(movieId, before);
    }

    /** Shows the viewer's own rating of the page's film and keeps it for a repeated render. */
    setPersonalRating(movieId, rating) {
        if (!this.getViewer() || !this.isPageFilm(movieId)) return;
        this.ratingChanges += 1;
        if (this.personalStateSnapshot) this.personalStateSnapshot.rating = rating;
        this.patchPersonalRating(rating, this.capturePageContext(this.selectedMovie));
    }

    /** The viewer's rating was changed or deleted in another tab, or by a save that a closed page left behind. */
    followOwnRating(rating, isDeleted) {
        if (!this.currentUser || rating.userId !== this.currentUser.uid) return;
        if (!this.isSavingRating(rating.movieId)) this.setPersonalRating(rating.movieId, isDeleted ? null : rating);
    }

    /** A save or a deletion of this page shows its result itself; what the server sends meanwhile may be older. */
    isSavingRating(movieId) {
        const dialog = global.RatingDialog?.instance;
        return Boolean(dialog?.isWriting(firebaseManager.getRatingService().draftKey(this.currentUser.uid, movieId)));
    }

    normalizeReviewForDisplay(value) {
        if (typeof Utils !== 'undefined' && typeof Utils.normalizeRatingReview === 'function') {
            return Utils.normalizeRatingReview(value);
        }
        return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
    }
}

function installMovieDetailsUserRatings(targetClass, getDeps = () => ({})) {
    readDeps = getDeps;
    const source = MovieDetailsUserRatingsMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsUserRatingsMethods = MovieDetailsUserRatingsMethods;
global.installMovieDetailsUserRatings = installMovieDetailsUserRatings;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsUserRatingsMethods, installMovieDetailsUserRatings };
}
})(globalThis);
