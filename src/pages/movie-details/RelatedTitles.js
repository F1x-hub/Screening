/**
 * Related titles on Movie Details: sequels and prequels, recommendations and the
 * franchise section, with their placeholders, lazy loading and late patches.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsRelatedTitles(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

class MovieDetailsRelatedTitlesMethods {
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

    renderSequelsAndPrequels(sequels, currentMovie = this.selectedMovie) {
        const uniqueSequels = this.deduplicateRelatedContent(sequels, { allowGenericKinopoiskId: true })
            .filter(item => !this.relatedContentItemsMatch(
                item,
                currentMovie,
                { allowGenericKinopoiskId: true },
                { allowGenericKinopoiskId: true }
            ));
        if (uniqueSequels.length === 0) return '';
        
        return `
            <div class="sequels-section" data-relation-count="${uniqueSequels.length}">
                <h3>${i18n.get('movie_details.sequels') || 'Сиквелы и приквелы'}</h3>
                <div class="sequels-container">
                    ${uniqueSequels.map(movie => {
                        const posterUrl = movie.poster?.previewUrl || movie.poster?.url || '/src/shared/assets/icons/app/icon48.png';
                        let name = (i18n.currentLocale === 'en' && movie.enName) ? movie.enName : (movie.name || movie.alternativeName || i18n.get('movie_card.unknown_movie'));
                        
                        // Fallback logic for name if it's missing (rare but possible)
                        if (!name && movie.alternativeName) name = movie.alternativeName;
                        if (!name && movie.enName) name = movie.enName;
                        
                        // Year handling - sometimes it's missing in the simplified object
                        const year = movie.year || (movie.releaseYears && movie.releaseYears.length > 0 ? movie.releaseYears[0].start : '') || '';
                        const identity = this.getRelatedContentIdentity(movie, { allowGenericKinopoiskId: true });
                        const movieId = identity.kinopoiskId;
                        const identityAttributes = `${movieId ? ` data-kinopoisk-id="${movieId}"` : ''}${identity.tmdbId ? ` data-tmdb-id="${identity.tmdbId}"` : ''}`;
                        const tagName = movieId ? 'a' : 'div';
                        const href = movieId ? ` href="movie-details.html?movieId=${movieId}"` : '';
                        const inertClass = movieId ? '' : ' sequel-card--inert';
                        
                        return `
                        <${tagName}${href} class="sequel-card${inertClass}"${identityAttributes}>
                            <div class="sequel-poster-container">
                                <img src="${this.escapeHtml(posterUrl)}"
                                     alt="${this.escapeHtml(name)}" 
                                     class="sequel-poster" 
                                     loading="lazy" 
                                     decoding="async"
                                     data-fallback="sequel-poster"
                                     data-sequel-id="${movieId || ''}"
                                     data-year="${this.escapeHtml(year)}">
                            </div>
                            <div class="sequel-info">
                                <span class="sequel-year">${this.escapeHtml(year)}</span>
                                <span class="sequel-title" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>
                            </div>
                        </${tagName}>
                        `;
                    }).join('')}
                </div>
            </div>
        `;
    }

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

    /**
     * Render lightweight placeholder with skeleton cards for recommendations.
     * @param {Object} movie
     * @returns {string}
     */
    renderRecommendationsSectionPlaceholder(movie) {
        if (!movie) return '';
        const sectionTitle = this.getRecommendationsSectionTitle(movie);

        return `
            <div class="movie-recommendations-section" id="movieRecommendationsSection" data-movie-id="${movie.kinopoiskId}">
                <div class="movie-recommendations-header">
                    <h3 class="movie-recommendations-title">${sectionTitle}</h3>
                    <div class="movie-recommendations-nav" id="movieRecommendationsNav" style="display: none;">
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--prev" data-action="scroll-recommendations-prev" aria-label="Предыдущие">
                            <svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>
                        </button>
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--next" data-action="scroll-recommendations-next" aria-label="Следующие">
                            <svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>
                        </button>
                    </div>
                </div>
                <div class="movie-recommendations-carousel" id="movieRecommendationsCarousel" tabindex="0" role="region" aria-label="${sectionTitle}">
                    ${this.renderRecommendationSkeletons(5)}
                </div>
            </div>
        `;
    }

    /**
     * Render compact skeleton cards.
     * @param {number} [count=5]
     * @returns {string}
     */
    renderRecommendationSkeletons(count = 5) {
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="movie-recommendations-skeleton-card" aria-hidden="true">
                    <div class="movie-recommendations-skeleton-poster"></div>
                    <div class="movie-recommendations-skeleton-title"></div>
                    <div class="movie-recommendations-skeleton-meta"></div>
                </div>
            `;
        }
        return html;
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
            document.getElementById('movieRecommendationsSection')?.remove();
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
            const fbMgr = (typeof firebaseManager !== 'undefined' && firebaseManager) ? firebaseManager : (typeof window !== 'undefined' && window.firebaseManager ? window.firebaseManager : null);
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
                    document.getElementById('movieRecommendationsSection')?.remove();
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

                const excludedKpIds = new Set([Number(movie.kinopoiskId), Number(movie.id)]);
                (movie.sequelsAndPrequels || []).forEach(seq => excludedKpIds.add(Number(seq.id || seq.filmId || seq.kinopoiskId)));
                filteredRecs = Array.isArray(rawRecs)
                    ? rawRecs.filter(r => Number(r.kinopoiskId) > 0 && !excludedKpIds.has(Number(r.kinopoiskId)))
                    : [];
                state.data = filteredRecs;
                state.status = 'ready';
            }

            if (!this.isPageContextCurrent(pageContext)) return;
            const sectionEl = document.getElementById('movieRecommendationsSection');
            const carouselEl = document.getElementById('movieRecommendationsCarousel');
            const navEl = document.getElementById('movieRecommendationsNav');

            // UI minimum viable count: 4
            if (filteredRecs.length < 4) {
                state.status = 'failed';
                if (sectionEl) sectionEl.remove();
                return;
            }

            if (carouselEl) {
                if (this.recommendationPosterObserver) {
                    this.recommendationPosterObserver.disconnect();
                    this.recommendationPosterObserver = null;
                }
                carouselEl.replaceChildren();
                const favService = (typeof FavoriteService !== 'undefined' && fbMgr?.getFavoriteService)
                    ? fbMgr.getFavoriteService()
                    : null;
                const currentUser = this.currentUser || fbMgr?.auth?.currentUser || null;

                let bookmarksMap = {};
                if (favService && currentUser?.uid) {
                    try {
                        const recKpIds = filteredRecs.map(r => Number(r.kinopoiskId)).filter(id => id > 0);
                        if (recKpIds.length > 0 && typeof favService.getBookmarksBatch === 'function') {
                            bookmarksMap = (await favService.getBookmarksBatch(currentUser.uid, recKpIds)) || {};
                            if (!this.isPageContextCurrent(pageContext)) return;
                        }
                    } catch (bErr) {
                        console.warn('[MovieDetails] Failed to load bookmarks batch for recommendations:', bErr);
                        bookmarksMap = {};
                    }
                }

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
                        deferPoster
                    });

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
                        // Keep the preload window smaller than a card. A broad margin
                        // made every deferred large Kinopoisk poster decode during
                        // initial paint on short carousels.
                        }, { root: carouselEl, rootMargin: '0px 96px', threshold: 0.01 });
                        deferredPosterImages.forEach(posterImage => this.recommendationPosterObserver.observe(posterImage));
                    } else {
                        deferredPosterImages.forEach((posterImage, index) => {
                            setTimeout(() => activateDeferredPoster(posterImage), index * 80);
                        });
                    }
                }

                // Show navigation buttons if carousel has horizontal overflow
                if (navEl && hasOverflow) {
                    navEl.style.display = 'flex';
                }

            }
        } catch (err) {
            if (!this.isPageContextCurrent(pageContext)) return;
            state.movieId = movieId;
            state.status = 'failed';
            console.warn('[MovieDetails] Failed to load recommendations asynchronously:', err);
            document.getElementById('movieRecommendationsSection')?.remove();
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

    /**
     * Render initial skeleton placeholder for Franchise section.
     * @param {Object} movie
     * @returns {string}
     */
    renderFranchiseSectionPlaceholder(movie) {
        if (!movie?.collection || !movie.collection.tmdbId) {
            this.logFranchiseDebug('F_PLACEHOLDER', {
                decision: 'skip-no-collection',
                kinopoiskId: movie?.kinopoiskId || movie?.id || null,
                tmdbId: movie?.tmdbId || movie?.identity?.tmdbId || movie?.externalId?.tmdb || null,
                collection: movie?.collection || null
            });
            return '';
        }
        const collection = movie.collection;
        const rawName = typeof collection.name === 'string' ? collection.name.trim() : '';
        if (!rawName) {
            this.logFranchiseDebug('F_PLACEHOLDER', {
                decision: 'skip-empty-collection-name',
                collection
            });
            return '';
        }

        const cleanTitle = this.cleanFranchiseName(rawName) || rawName;
        this.logFranchiseDebug('F_PLACEHOLDER', {
            decision: 'render',
            collectionId: collection.tmdbId,
            collectionName: rawName
        });

        return `
            <div class="movie-franchise-section" id="movieFranchiseSection" data-collection-id="${collection.tmdbId}">
                <div class="movie-franchise-header">
                    <div class="movie-franchise-title-group">
                        <span class="movie-franchise-label">Франшиза</span>
                        <h3 class="movie-franchise-title">${this.escapeHtml(cleanTitle)}</h3>
                    </div>
                    <div class="movie-franchise-nav" id="movieFranchiseNav" style="display: none;">
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--prev" data-action="scroll-franchise-prev" aria-label="Предыдущие">
                            <svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>
                        </button>
                        <button type="button" class="movie-carousel-btn movie-carousel-btn--next" data-action="scroll-franchise-next" aria-label="Следующие">
                            <svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>
                        </button>
                    </div>
                </div>
                <div class="movie-franchise-carousel" id="movieFranchiseCarousel" tabindex="0" role="region" aria-label="Франшиза ${this.escapeHtml(cleanTitle)}">
                    ${this.renderFranchiseSkeletons(4)}
                </div>
            </div>
        `;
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
     * Render compact skeleton cards for franchise carousel.
     * @param {number} [count=4]
     * @returns {string}
     */
    renderFranchiseSkeletons(count = 4) {
        let html = '';
        for (let i = 0; i < count; i++) {
            html += `
                <div class="franchise-skeleton-card" aria-hidden="true">
                    <div class="franchise-skeleton-poster"></div>
                    <div class="franchise-skeleton-title"></div>
                    <div class="franchise-skeleton-meta"></div>
                </div>
            `;
        }
        return html;
    }

    /**
     * Observe franchise section or trigger deferred async load.
     * @param {Object} movie
     */
    observeOrLoadFranchise(movie) {
        this.patchFranchiseSection(movie);
        if (!movie?.collection?.tmdbId) {
            this.logFranchiseDebug('G_OBSERVE', { decision: 'skip-no-collection' });
            return;
        }
        const sectionEl = document.getElementById('movieFranchiseSection');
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
     * Asynchronously fetch and render franchise collection in MovieDetails.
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
        if (state.status === 'empty') return;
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
            const fbMgr = (typeof firebaseManager !== 'undefined' && firebaseManager) ? firebaseManager : (typeof window !== 'undefined' && window.firebaseManager ? window.firebaseManager : null);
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
                state.status = 'ready';
            }

            if (!this.isPageContextCurrent(pageContext)) return;
            const sectionEl = document.getElementById('movieFranchiseSection');
            const carouselEl = document.getElementById('movieFranchiseCarousel');
            const navEl = document.getElementById('movieFranchiseNav');
            if (franchiseParts.length < 2) {
                state.status = 'empty';
                // Remove section if empty or only 1 single part
                if (sectionEl) sectionEl.remove();
                return;
            }

            if (carouselEl) {
                carouselEl.innerHTML = '';

                // Update section header movie count if available
                const titleGroup = sectionEl.querySelector('.movie-franchise-title-group');
                if (titleGroup && !titleGroup.querySelector('.movie-franchise-count')) {
                    const countSpan = document.createElement('span');
                    countSpan.className = 'movie-franchise-count';
                    countSpan.textContent = `· ${franchiseParts.length} фильмов`;
                    titleGroup.appendChild(countSpan);
                }

                franchiseParts.forEach(part => {
                    const isCurrentMovie = (movie.tmdbId && Number(part.tmdbId) === Number(movie.tmdbId)) ||
                        (movie.kinopoiskId && part.kinopoiskId && Number(part.kinopoiskId) === Number(movie.kinopoiskId));
                    const hasKpId = Boolean(part.kinopoiskId && Number(part.kinopoiskId) > 0);
                    const posterUrl = part.posterUrl || '/src/shared/assets/icons/app/icon48.png';
                    const yearDisplay = part.year || (part.releaseDate ? String(part.releaseDate).slice(0, 4) : '');
                    const isUpcoming = Boolean(part.releaseDate && new Date(part.releaseDate) > new Date()) || (!part.releaseDate && !yearDisplay);
                    const titleText = part.title || part.originalTitle || 'Фильм';

                    const cardEl = document.createElement(isCurrentMovie || !hasKpId ? 'div' : 'a');
                    cardEl.className = `franchise-card${isCurrentMovie ? ' franchise-card--current' : ''}${!hasKpId && !isCurrentMovie ? ' franchise-card--inert' : ''}${isUpcoming ? ' franchise-card--upcoming' : ''}`;
                    cardEl.dataset.tmdbId = String(part.tmdbId || '');
                    if (hasKpId) cardEl.dataset.kinopoiskId = String(part.kinopoiskId);
                    if (isCurrentMovie) {
                        cardEl.setAttribute('aria-current', 'true');
                    } else if (hasKpId) {
                        cardEl.href = `movie-details.html?movieId=${part.kinopoiskId}`;
                    }

                    const badgeHtml = isCurrentMovie
                        ? '<span class="franchise-card-badge franchise-card-badge--current">Сейчас</span>'
                        : (isUpcoming ? '<span class="franchise-card-badge franchise-card-badge--upcoming">Скоро</span>' : '');
                    cardEl.innerHTML = `
                        <div class="franchise-poster-wrap">
                            <img src="${this.escapeHtml(posterUrl)}"
                                 alt="${this.escapeHtml(titleText)}"
                                 class="franchise-poster"
                                 loading="lazy"
                                 decoding="async"
                                 data-fallback="franchise-poster"
                                 data-tmdb-id="${part.tmdbId}">
                            ${badgeHtml}
                        </div>
                        <div class="franchise-info">
                            ${yearDisplay ? `<span class="franchise-year">${yearDisplay}</span>` : ''}
                            <span class="franchise-title" title="${this.escapeHtml(titleText)}">${this.escapeHtml(titleText)}</span>
                        </div>
                    `;

                    carouselEl.appendChild(cardEl);
                });

                this.patchSequelsAgainstFranchise(franchiseParts, movieId);

                // Show navigation buttons if carousel has horizontal overflow
                if (navEl && carouselEl.scrollWidth > carouselEl.clientWidth + 10) {
                    navEl.style.display = 'flex';
                }
            }
        } catch (err) {
            if (!this.isPageContextCurrent(pageContext) || Number(this.selectedMovie?.collection?.tmdbId) !== collectionId || state.collectionId !== collectionId) return;
            state.movieId = movieId;
            state.status = 'failed';
            state.retryAfter = Date.now() + 30000;
            console.warn(`[MovieDetails] Failed to load franchise collection ${collectionId}:`, err);
            const carousel = document.getElementById('movieFranchiseCarousel');
            if (carousel) carousel.innerHTML = `<div role="status"><p>${this.escapeHtml(i18n.get('movie_details.franchise_retry_hint'))}</p>${state.attempts < 3 ? `<button type="button" class="btn btn-secondary" data-action="retry-franchise">${this.escapeHtml(i18n.get('movie_details.franchise_retry'))}</button>` : ''}</div>`;
        }
    }

    patchFranchiseSection(movie) {
        const current = document.getElementById('movieFranchiseSection');
        const collectionId = Number(movie?.collection?.tmdbId) || null;
        if (!current && !collectionId) return;
        const state = this.franchiseState;
        if (state?.movieId === String(movie?.kinopoiskId || movie?.id) && state.collectionId === collectionId && state.status === 'empty') return;
        const title = this.cleanFranchiseName(movie?.collection?.name || '');
        if (current && Number(current.dataset?.collectionId) === collectionId && current.querySelector('.movie-franchise-title')?.textContent === title) return;
        const parent = document.querySelector('.movie-detail-description');
        if (!parent) return;
        const html = this.renderFranchiseSectionPlaceholder(movie);
        const holder = document.createElement('div');
        holder.innerHTML = html;
        if (current) {
            if (holder.firstElementChild) current.replaceWith(holder.firstElementChild);
            else current.remove();
        } else if (holder.firstElementChild) {
            const anchor = parent.querySelector('.sequels-section, .movie-recommendations-section, #userRatingsSection');
            if (anchor) anchor.before(holder.firstElementChild);
            else parent.appendChild(holder.firstElementChild);
        }
        // A changed collection must restore relations removed against the old parts.
        const relations = parent.querySelector('.sequels-section');
        const relationsHolder = document.createElement('div');
        relationsHolder.innerHTML = this.renderSequelsAndPrequels(movie?.sequelsAndPrequels, movie);
        if (relations) {
            if (relationsHolder.firstElementChild) relations.replaceWith(relationsHolder.firstElementChild);
            else relations.remove();
        } else if (relationsHolder.firstElementChild) parent.appendChild(relationsHolder.firstElementChild);
        if (state?.collectionId !== collectionId) this.franchiseState = null;
    }

    patchRelatedRelations(movie) {
        const parent = document.querySelector?.('.movie-detail-description');
        if (!parent) return;
        const current = parent.querySelector('.sequels-section');
        const holder = document.createElement('div');
        holder.innerHTML = this.renderSequelsAndPrequels(movie?.sequelsAndPrequels, movie);
        if (current) {
            if (holder.firstElementChild && current.outerHTML !== holder.firstElementChild.outerHTML) current.replaceWith(holder.firstElementChild);
            else if (!holder.firstElementChild) current.remove();
        } else if (holder.firstElementChild) {
            const anchor = parent.querySelector('.movie-recommendations-section, #userRatingsSection');
            if (anchor) anchor.before(holder.firstElementChild);
            else parent.appendChild(holder.firstElementChild);
        }
        const state = this.franchiseState;
        if (state?.movieId === String(movie?.kinopoiskId) && state.status === 'ready') this.patchSequelsAgainstFranchise(state.data, state.movieId);
    }

    patchSequelsAgainstFranchise(franchiseParts, expectedMovieId) {
        const activeMovieId = String(this.selectedMovie?.kinopoiskId || this.selectedMovie?.id || '');
        if (!expectedMovieId || activeMovieId !== String(expectedMovieId)) {
            return { applied: false, removed: 0, remaining: null };
        }

        const uniqueFranchiseParts = this.deduplicateRelatedContent(franchiseParts);
        if (uniqueFranchiseParts.length < 2) {
            return { applied: false, removed: 0, remaining: null };
        }

        const sectionEl = document.querySelector('.sequels-section');
        if (!sectionEl) return { applied: true, removed: 0, remaining: 0 };

        const cards = Array.from(sectionEl.querySelectorAll('.sequel-card'));
        let removed = 0;
        cards.forEach(card => {
            const relationIdentity = {
                kinopoiskId: card.dataset.kinopoiskId || null,
                tmdbId: card.dataset.tmdbId || null
            };
            const overlaps = uniqueFranchiseParts.some(part => this.relatedContentItemsMatch(relationIdentity, part));
            if (overlaps) {
                card.remove();
                removed++;
            }
        });

        const remaining = sectionEl.querySelectorAll('.sequel-card').length;
        if (remaining === 0) {
            sectionEl.remove();
        } else {
            sectionEl.dataset.relationCount = String(remaining);
        }

        return { applied: true, removed, remaining };
    }

    showSequelPlaceholder(img) {
        img.style.display = 'none';
        const container = img.parentElement;
        if (container) {
            container.style.backgroundColor = '#2a2a2a';
            container.style.display = 'flex';
            container.style.alignItems = 'center';
            container.style.justifyContent = 'center';
            container.innerHTML = '<div style="color: #64748b;"><svg data-icon="FILM" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg></div>';
        }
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
