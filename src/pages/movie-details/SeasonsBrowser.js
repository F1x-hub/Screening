/**
 * Seasons on Movie Details: the seasons tab and episode browser, season progress and
 * watched history, the continue banner, and per-episode ratings.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsSeasonsBrowser(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

class MovieDetailsSeasonsBrowserMethods {
    hasEpisodeRatingAccess() {
        const movie = this.selectedMovie;
        return Boolean(this.currentUser
            && typeof isSeriesMedia === 'function'
            && isSeriesMedia(movie)
            && Number.isInteger(Number(movie?.kinopoiskId))
            && Number(movie.kinopoiskId) > 0
            && Number.isInteger(Number(movie?.tmdbId || movie?.externalId?.tmdb))
            && Number(movie.tmdbId || movie.externalId?.tmdb) > 0);
    }

    getEpisodeRatingKey(seasonNumber, episodeNumber) {
        if (typeof SeriesEpisodeRatingService === 'undefined') return null;
        try {
            return SeriesEpisodeRatingService.getEpisodeKey(seasonNumber, episodeNumber);
        } catch {
            return null;
        }
    }

    getEpisodeRatingFor(seasonNumber, episodeNumber) {
        const key = this.getEpisodeRatingKey(seasonNumber, episodeNumber);
        return key ? this.currentSeriesEpisodeRatings?.episodes?.[key] || null : null;
    }

    updateSeriesEpisodeRatingUI() {
        this.ensureEpisodeRatingControls();
        document.querySelectorAll('.episode-rating-control').forEach(control => {
            const score = Number(this.getEpisodeRatingFor(Number(control.dataset.seasonNumber), Number(control.dataset.episodeNumber))?.r) || 0;
            const choices = [...control.querySelectorAll('[data-action="episode-rating-choice"]')];
            choices.forEach(button => {
                const value = Number(button.dataset.rating);
                button.setAttribute('aria-checked', String(value === score));
                button.tabIndex = value === (score || 1) ? 0 : -1;
                button.classList.toggle('is-filled', value <= score);
                button.textContent = value <= score ? '★' : '☆';
                button.disabled = this.isEpisodeRatingMutationPending || control.dataset.released !== 'true';
            });
            const value = control.querySelector('.episode-rating-value');
            if (value) value.textContent = score ? `${score}/10` : '—';
            const remove = control.querySelector('[data-action="episode-rating-remove"]');
            if (remove) {
                remove.hidden = score === 0;
                remove.disabled = this.isEpisodeRatingMutationPending;
            }
        });
        document.querySelectorAll('.episode-column').forEach(column => {
            const mark = column.querySelector('[data-marker="rated"]');
            if (mark) mark.hidden = !this.getEpisodeRatingFor(Number(column.dataset.seasonNumber), Number(column.dataset.episodeNumber));
        });
        const card = document.querySelector('.episode-detail');
        const badge = card?.querySelector('.episode-user-rating-badge');
        if (badge) {
            const score = Number(this.getEpisodeRatingFor(Number(card.dataset.seasonNumber), Number(card.dataset.episodeNumber))?.r) || 0;
            badge.textContent = this.formatMovieDetailsText('movie_details.series_episode_user_badge', { rating: score });
            badge.hidden = !score;
        }
    }

    getEpisodeRatingControlAccess() {
        if (!this.currentUser) return 'guest';
        if (!this.hasEpisodeRatingAccess()) return 'unlinked';
        if (this.hasEpisodeRatingsPermissionDenied()) return 'unavailable';
        return 'ready';
    }

    ensureEpisodeRatingControls() {
        const slot = document.querySelector('.episode-rating-slot');
        const ep = this.seasonsBrowserEpisodes?.find(item => Number(item.episodeNumber) === this.seasonsBrowserEpisode);
        if (!slot || !ep) return;
        const existing = slot.querySelector('.episode-rating-control');
        if (existing?.dataset.access === this.getEpisodeRatingControlAccess()) return;
        slot.innerHTML = this.renderEpisodeRatingControl(ep, this.seasonsBrowserAirDate);
    }

    isEpisodeRatingsPermissionDenied(error) {
        return error?.code === 'permission-denied' || /permission-denied|insufficient permissions/i.test(String(error?.message || ''));
    }

    hasEpisodeRatingsPermissionDenied() {
        return Boolean(this.episodeRatingsPermissionDeniedMovieId)
            && String(this.episodeRatingsPermissionDeniedMovieId) === String(this.selectedMovie?.kinopoiskId);
    }

    patchSeriesEpisodeRatings(state, pageContext) {
        if (!this.isPageContextCurrent(pageContext)) return;
        this.episodeRatingsPermissionDeniedMovieId = null;
        this.currentSeriesEpisodeRatings = state || { exists: false, episodes: {} };
        this.updateSeriesEpisodeRatingUI();
    }

    isEpisodeReleasedForRating(episode, seasonAirDate = null) {
        const now = new Date();
        const episodeDate = episode?.airDate ? new Date(episode.airDate) : null;
        if (episodeDate && !Number.isNaN(episodeDate.getTime()) && episodeDate > now) return false;
        if (!episode?.airDate && seasonAirDate) {
            const seasonDate = new Date(seasonAirDate);
            if (!Number.isNaN(seasonDate.getTime()) && seasonDate > now) return false;
        }
        return true;
    }

    renderEpisodeRatingControl(episode, seasonAirDate = null) {
        const season = Number(episode.seasonNumber), number = Number(episode.episodeNumber);
        const access = this.getEpisodeRatingControlAccess();
        const opening = `<div class="episode-rating-control" data-access="${access}" data-season-number="${season}" data-episode-number="${number}" data-tmdb-episode-id="${Number(episode.tmdbEpisodeId) || 0}"`;
        if (access !== 'ready') {
            const message = i18n.get(`movie_details.${access === 'guest' ? 'series_episode_sign_in' : access === 'unlinked' ? 'series_episode_tmdb_only_hint' : 'series_episode_rules_error'}`);
            return `${opening}><span class="episode-rating-message">${this.escapeHtml(message)}</span></div>`;
        }
        const released = this.isEpisodeReleasedForRating(episode, seasonAirDate);
        const score = Number(this.getEpisodeRatingFor(season, number)?.r) || 0;
        return `${opening} data-released="${released}"><span class="episode-rating-label">${this.escapeHtml(i18n.get('movie_details.series_episode_your_rating'))}</span>
            <div class="episode-rating-scale" role="radiogroup" aria-label="${this.escapeHtml(this.formatMovieDetailsText('movie_details.series_episode_aria', { episode: `S${season}E${number}` }))}">${Array.from({ length: 10 }, (_, index) => {
                const value = index + 1;
                return `<button type="button" class="episode-rating-choice${value <= score ? ' is-filled' : ''}" data-action="episode-rating-choice" data-rating="${value}" role="radio" aria-label="${this.escapeHtml(this.formatMovieDetailsText('movie_details.series_episode_rate_value_aria', { rating: value }))}" aria-checked="${value === score}" tabindex="${value === (score || 1) ? 0 : -1}"${released ? '' : ' disabled'}>${value <= score ? '★' : '☆'}</button>`;
            }).join('')}</div><span class="episode-rating-value" aria-live="polite">${score ? `${score}/10` : '—'}</span>
            <span class="episode-rating-remove-slot"><button type="button" class="episode-rating-remove" data-action="episode-rating-remove" aria-label="${this.escapeHtml(i18n.get('movie_details.series_episode_remove_rating'))}"${score ? '' : ' hidden'}>×</button></span>
            ${released ? '' : `<span class="episode-rating-message">${this.escapeHtml(i18n.get('movie_details.series_episode_unreleased'))}</span>`}</div>`;
    }

    previewEpisodeStars(control, value) {
        control?.querySelectorAll('[data-action="episode-rating-choice"]').forEach(button => {
            const filled = Number(button.dataset.rating) <= value;
            button.classList.toggle('is-filled', filled);
            button.textContent = filled ? '★' : '☆';
        });
    }

    handleEpisodeRatingPointer(event) {
        const choice = event.target?.closest?.('[data-action="episode-rating-choice"]');
        const control = event.target?.closest?.('.episode-rating-control');
        if (!control) return;
        if (event.type === 'mouseover' && choice && !choice.disabled) this.previewEpisodeStars(control, Number(choice.dataset.rating));
        if (event.type === 'mouseout' && !control.contains(event.relatedTarget)) {
            this.previewEpisodeStars(control, Number(this.getEpisodeRatingFor(Number(control.dataset.seasonNumber), Number(control.dataset.episodeNumber))?.r) || 0);
        }
    }

    handleEpisodeRatingKeydown(event) {
        const control = event.target?.closest?.('.episode-rating-control');
        if (!control) return;
        const choices = [...control.querySelectorAll('[data-action="episode-rating-choice"]')];
        const index = choices.indexOf(event.target);
        if (index < 0 || event.target.disabled) return;
        const target = { ArrowLeft: Math.max(0, index - 1), ArrowDown: Math.max(0, index - 1), ArrowRight: Math.min(9, index + 1), ArrowUp: Math.min(9, index + 1), Home: 0, End: 9 }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        choices[target]?.focus();
        void this.changeEpisodeRating(choices[target], target + 1);
    }

    applyOptimisticEpisodeRating(seasonNumber, episodeNumber, rating) {
        const previousState = this.currentSeriesEpisodeRatings;
        const key = SeriesEpisodeRatingService.getEpisodeKey(seasonNumber, episodeNumber);
        const episodes = { ...(previousState?.episodes || {}) };
        if (rating === null) delete episodes[key];
        else episodes[key] = { r: rating, t: new Date() };
        this.currentSeriesEpisodeRatings = {
            ...(previousState || {}), exists: Object.keys(episodes).length > 0, episodes
        };
        return { previousState };
    }

    findEpisodeMetaForRating(seasonNumber, episodeNumber) {
        const s = Number(seasonNumber);
        const e = Number(episodeNumber);
        if (!Number.isInteger(s) || s < 1 || !Number.isInteger(e) || e < 1) return null;
        if (this.seasonsBrowserSeason === s && Array.isArray(this.seasonsBrowserEpisodes)) {
            const loaded = this.seasonsBrowserEpisodes.find(item => Number(item?.episodeNumber) === e);
            if (loaded) {
                return {
                    episode: loaded,
                    seasonAirDate: this.seasonsBrowserAirDate || null,
                    name: loaded.name || loaded.title || '',
                    tmdbEpisodeId: Number(loaded.tmdbEpisodeId) || null
                };
            }
        }
        const seasons = Array.isArray(this.selectedMovie?.seasons) ? this.selectedMovie.seasons : [];
        const season = seasons.find(item => Number(item?.number ?? item?.seasonNumber ?? item?.season_number) === s);
        const epList = Array.isArray(season?.episodes) ? season.episodes : [];
        const found = epList.find(item => Number(item?.episodeNumber ?? item?.episode_number ?? item?.number) === e) || null;
        return {
            episode: found ? { ...found, airDate: found.airDate || found.air_date || null } : null,
            seasonAirDate: season?.airDate || season?.air_date || null,
            name: found?.name || found?.title || '',
            tmdbEpisodeId: Number(found?.tmdbEpisodeId ?? found?.id) || null
        };
    }

    async rateEpisodeByNumbers(seasonNumber, episodeNumber, rating, { tmdbEpisodeId = null, released = true, onFocusRestore = null } = {}) {
        if (!this.hasEpisodeRatingAccess() || this.isEpisodeRatingMutationPending) {
            return { ok: false, error: 'unavailable' };
        }
        const pageContext = this.capturePageContext(this.selectedMovie);
        if (rating !== null && !released) {
            Utils.showToast(i18n.get('movie_details.series_episode_unreleased'), 'warning');
            return { ok: false, error: 'unreleased' };
        }
        const season = Number(seasonNumber);
        const episode = Number(episodeNumber);
        if (!Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1) {
            return { ok: false, error: 'invalid-episode' };
        }
        const requestVersion = ++this.episodeRatingUiVersion;
        const previousPublicStats = this.publicEpisodeStats;
        const oldRating = Number(this.getEpisodeRatingFor(season, episode)?.r) || null;
        const { previousState } = this.applyOptimisticEpisodeRating(season, episode, rating);
        this.adjustPublicEpisodeScore(season, episode, oldRating, rating);
        this.isEpisodeRatingMutationPending = true;
        this.updateSeriesEpisodeRatingUI();
        try {
            const service = firebaseManager.getSeriesEpisodeRatingService();
            const movieId = Number(this.selectedMovie.kinopoiskId);
            const common = {
                userId: this.currentUser.uid,
                movieId,
                tmdbId: Number(this.selectedMovie.tmdbId || this.selectedMovie.externalId?.tmdb) || null,
                tmdbEpisodeId: Number(tmdbEpisodeId) || null,
                seasonNumber: season,
                episodeNumber: episode
            };
            const result = rating === null
                ? await service.removeEpisodeRating(common)
                : await service.setEpisodeRating({ ...common, rating });
            if (requestVersion !== this.episodeRatingUiVersion || !this.isPageContextCurrent(pageContext)) {
                return { ok: false, error: 'stale' };
            }
            this.currentSeriesEpisodeRatings = result.state;
            Utils.showToast(i18n.get(rating === null ? 'movie_details.series_episode_removed' : 'movie_details.series_episode_saved'), 'success');
            if (rating !== null) await this.markRatedEpisodeWatched(movieId, season, episode, pageContext);
            return { ok: true, rating };
        } catch (error) {
            if (requestVersion === this.episodeRatingUiVersion && this.isPageContextCurrent(pageContext)) {
                this.currentSeriesEpisodeRatings = previousState;
                this.publicEpisodeStats = previousPublicStats;
                this.refreshEpisodeCommunityUI();
            }
            if (this.isPageContextCurrent(pageContext)) {
                const permissionDenied = error?.code === 'permission-denied' || /permission|insufficient permissions/i.test(String(error?.message || ''));
                Utils.showToast(i18n.get(permissionDenied ? 'movie_details.series_episode_rules_error' : 'movie_details.series_episode_save_error'), 'error');
            }
            return { ok: false, error: error?.message || 'save-failed' };
        } finally {
            if (requestVersion === this.episodeRatingUiVersion && this.isPageContextCurrent(pageContext)) {
                this.isEpisodeRatingMutationPending = false;
                this.updateSeriesEpisodeRatingUI();
                onFocusRestore?.();
            }
        }
    }

    async changeEpisodeRating(button, rating) {
        const control = button?.closest('.episode-rating-control');
        if (!control) return;
        const seasonNumber = Number(control.dataset.seasonNumber);
        const episodeNumber = Number(control.dataset.episodeNumber);
        await this.rateEpisodeByNumbers(seasonNumber, episodeNumber, rating, {
            tmdbEpisodeId: Number(control.dataset.tmdbEpisodeId) || null,
            released: control.dataset.released === 'true',
            onFocusRestore: () => control.querySelector(`[data-rating="${rating || 1}"]`)?.focus()
        });
    }

    async markRatedEpisodeWatched(movieId, seasonNumber, episodeNumber, pageContext) {
        if (!this.currentUser || !this.isPageContextCurrent(pageContext)) return;
        const episodeKey = `${seasonNumber}:${episodeNumber}`;
        if (this.currentEpisodeHistory?.[episodeKey]) return;
        const key = `${this.pageGeneration || 0}:${movieId}:${episodeKey}`;
        this.ratedEpisodeWatchedLoads ||= new Map();
        if (this.ratedEpisodeWatchedLoads.has(key)) return this.ratedEpisodeWatchedLoads.get(key);
        const load = (async () => {
            try {
                if (!this.episodeHistoryService) throw new Error('Episode history service unavailable');
                const history = await this.episodeHistoryService.markCompleted(movieId, seasonNumber, episodeNumber, { source: 'MANUAL' });
                if (!this.isPageContextCurrent(pageContext)) return;
                this.currentEpisodeHistory = history;
                await this.refreshSeasonsProgress();
            } catch {
                if (this.isPageContextCurrent(pageContext)) Utils.showToast(i18n.get('movie_details.series_episode_watched_error'), 'warning');
            }
        })();
        this.ratedEpisodeWatchedLoads.set(key, load);
        try { await load; } finally {
            if (this.ratedEpisodeWatchedLoads.get(key) === load) this.ratedEpisodeWatchedLoads.delete(key);
        }
    }

    async resolveAndRenderSeasons(movie) {
        if (!movie) return;
        this.bindProgressUpdates(movie);
        const pageContext = this.capturePageContext(movie);
        void this.loadPublicEpisodeStats(movie, pageContext);

        const tabBtn = document.querySelector('.tab-btn[data-tab="seasons"]');
        const tabPane = document.getElementById('tab-seasons');
        // Structured seasons win over a scraper fallback still running from a
        // first render of the partial movie (see loadSeasonsFallback).
        const snapshot = this.getRenderEnrichmentSnapshot(movie.kinopoiskId);
        const hasStructuredSeasons = (Array.isArray(movie.seasons) && movie.seasons.length > 0)
            || (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0);
        if (snapshot && hasStructuredSeasons) snapshot.seasonsStructured = true;

        // Tier 1: TMDB structured seasons
        if (Array.isArray(movie.seasons) && movie.seasons.length > 0) {
            console.log('[MovieDetails] Seasons source: TMDB_STRUCTURED');
            if (tabBtn) tabBtn.style.display = 'inline-block';
            if (tabPane) {
                tabPane.innerHTML = this.renderSeasonsTab(movie.seasons, movie.nextEpisode, movie.lastEpisode, movie.tmdbId, this.currentProgressRecord, this.currentWatchTarget, this.currentEpisodeHistory);
                void this.loadSelectedSeason();
            }
            await this._hydrateSeasonsProgressAndHistory(movie, movie.seasons, pageContext);
            return;
        }

        // Tier 2: KP structured seasonsInfo
        if (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0) {
            console.log('[MovieDetails] Seasons source: KP_STRUCTURED');
            const seasons = movie.seasonsInfo.map(s => ({
                number: s.number,
                name: `Сезон ${s.number}`,
                episodeCount: Number(s.episodesCount) || 0,
                airDate: null,
                overview: null,
                posterUrl: null,
                isSpecial: s.number === 0,
                source: 'kp'
            }));
            if (tabBtn) tabBtn.style.display = 'inline-block';
            if (tabPane) {
                tabPane.innerHTML = this.renderSeasonsTab(seasons, movie.nextEpisode, movie.lastEpisode, movie.tmdbId, this.currentProgressRecord, this.currentWatchTarget, this.currentEpisodeHistory);
                void this.loadSelectedSeason();
            }
            await this._hydrateSeasonsProgressAndHistory(movie, seasons, pageContext);
            return;
        }

        // Tier 3: Scraper Fallback
        console.log('[MovieDetails] Seasons source: SCRAPER (invoking fallback)');
        this.loadSeasonsFallback(movie.kinopoiskId, pageContext);
    }

    async _hydrateSeasonsProgressAndHistory(movie, seasons, pageContext = this.capturePageContext(movie)) {
        if (!movie || !movie.kinopoiskId) return;
        try {
            const [progRes, histRes] = await Promise.all([
                this.progressService ? this.progressService.getProgress(movie.kinopoiskId) : Promise.resolve(null),
                this.episodeHistoryService ? this.episodeHistoryService.getHistory(movie.kinopoiskId) : Promise.resolve({})
            ]);
            if (!this.isPageContextCurrent(pageContext)) return;
            let progress = progRes;
            let history = histRes || {};

            // Lazy migration: Seed single exact completed record if present in progress
            if (progress && progress.completed && this.episodeHistoryService) {
                await this.episodeHistoryService.seedFromProgress(movie.kinopoiskId, progress);
                history = await this.episodeHistoryService.getHistory(movie.kinopoiskId);
                if (!this.isPageContextCurrent(pageContext)) return;
            }

            this.currentProgressRecord = progress;
            this.currentEpisodeHistory = history;
            this.currentWatchTarget = this.resolveWatchTarget(movie, progress);
            this.patchHeroEpisodeCard(movie);

            const tabPane = document.getElementById('tab-seasons');
            if (tabPane && seasons) {
                if (this.seasonsBrowserTouched && tabPane.querySelector('.season-browser-tabs')) {
                    this.updateSeasonsBrowserState();
                    return;
                }
                tabPane.innerHTML = this.renderSeasonsTab(seasons, movie.nextEpisode, movie.lastEpisode, movie.tmdbId, progress, this.currentWatchTarget, history);
                void this.loadSelectedSeason();
            }
        } catch (e) {
            console.warn('[MovieDetails] Failed to hydrate seasons progress/history:', e);
        }
    }

    async loadSeasonsFallback(movieId, pageContext = this.capturePageContext()) {
        try {
            // Resume does not depend on the scraper finding a seasons list.
            if (this.selectedMovie) {
                this.bindProgressUpdates(this.selectedMovie);
                await this._hydrateSeasonsProgressAndHistory(this.selectedMovie, null, pageContext);
                if (!this.isPageContextCurrent(pageContext)) return;
            }
            const seasonsRequest = this.perf?.requestStart('SEASONS_FALLBACK', { purpose: 'seasons-fallback' });
            const seasons = await this.seasonsService.getSeasons(movieId);
            this.perf?.requestEnd(seasonsRequest);
            if (!this.isPageContextCurrent(pageContext)) return;
            // The complete movie already rendered structured seasons: a late
            // scraper answer (often empty on a cold start) must not hide the tab.
            if (this.getRenderEnrichmentSnapshot(movieId)?.seasonsStructured) return;
            const tabBtn = document.querySelector('.tab-btn[data-tab="seasons"]');
            const tabPane = document.getElementById('tab-seasons');

            if (seasons && seasons.length > 0) {
                let progress = null;
                let history = {};
                if (movieId) {
                    try {
                        const [progRes, histRes] = await Promise.all([
                            this.progressService ? this.progressService.getProgress(movieId) : Promise.resolve(null),
                            this.episodeHistoryService ? this.episodeHistoryService.getHistory(movieId) : Promise.resolve({})
                        ]);
                        if (!this.isPageContextCurrent(pageContext)) return;
                        progress = progRes;
                        history = histRes || {};

                        // Lazy migration
                        if (progress && progress.completed && this.episodeHistoryService) {
                            await this.episodeHistoryService.seedFromProgress(movieId, progress);
                            history = await this.episodeHistoryService.getHistory(movieId);
                            if (!this.isPageContextCurrent(pageContext)) return;
                        }
                    } catch (err) {
                        console.debug('[MovieDetails] Progress/history fallback fetch ignored:', err);
                    }
                }
                this.currentProgressRecord = progress;
                this.currentEpisodeHistory = history;
                this.currentWatchTarget = this.resolveWatchTarget(this.selectedMovie || { kinopoiskId: movieId, isSeries: true }, progress);
                this.patchHeroEpisodeCard();

                if (tabBtn) tabBtn.style.display = 'inline-block';
                if (tabPane) {
                    tabPane.innerHTML = this.renderSeasonsTab(seasons, this.selectedMovie?.nextEpisode, this.selectedMovie?.lastEpisode, this.selectedMovie?.tmdbId, progress, this.currentWatchTarget, history);
                    void this.loadSelectedSeason();
                }
                if (this.selectedMovie) {
                    this.selectedMovie.seasons = seasons;
                }
                const snapshot = this.getRenderEnrichmentSnapshot(movieId);
                if (snapshot) snapshot.seasons = seasons;
            } else {
                if (tabBtn) tabBtn.style.display = 'none';
            }
        } catch (e) {
            if (!this.isPageContextCurrent(pageContext)) return;
            if (this.getRenderEnrichmentSnapshot(movieId)?.seasonsStructured) return;
            console.warn('[MovieDetails] Scraper seasons fallback failed (continuing gracefully):', e);
            const tabBtn = document.querySelector('.tab-btn[data-tab="seasons"]');
            if (tabBtn) tabBtn.style.display = 'none';
        }
    }

    getPluralEpisodes(count) {
        return Utils.selectRussianPlural(count, ['серия', 'серии', 'серий']);
    }

    getPluralSeasons(count) {
        return Utils.selectRussianPlural(count, ['сезон', 'сезона', 'сезонов']);
    }

    getPluralRatings(count) {
        // Compact counts (e.g. "1 тыс.") always take the plural genitive.
        return count >= 1000 ? 'оценок' : Utils.selectRussianPlural(count, ['оценка', 'оценки', 'оценок']);
    }

    /**
     * Renders the Continue Watching banner at the top of Seasons tab.
     * @param {Object} movie
     * @param {Object|null} progress
     * @param {Object|null} watchTarget
     * @param {Array} seasons
     * @returns {string}
     */
    getContinueWatchingAction(movie = this.selectedMovie, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, seasons = movie?.seasons || this.seasonsBrowserSeasons || []) {
        if (!movie || !progress || !watchTarget) return null;
        const isSeries = Boolean(movie.isSeries || ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type));
        if (!isSeries) return null;
        // A finished episode (completed, or watched into its credits) moves on to the next
        // one; with the next one announced but not out, that episode is offered again.
        const movedOn = ['NEXT_AFTER_COMPLETED', 'NEXT_AFTER_WATCHED', 'NEXT_NOT_RELEASED'].includes(watchTarget.reason);
        const resume = watchTarget.reason === 'RESUME_IN_PROGRESS' || (!movedOn && !progress.completed && progress.season != null && progress.episode != null);
        if (!resume && !movedOn) return null;
        if ((resume ? progress.season : watchTarget.seasonNumber) == null || (resume ? progress.episode : watchTarget.episodeNumber) == null) return null;
        const seasonNumber = Number(resume ? progress.season : watchTarget.seasonNumber);
        const episodeNumber = Number(resume ? progress.episode : watchTarget.episodeNumber);
        const sameEpisode = Number(progress.season) === seasonNumber && Number(progress.episode) === episodeNumber;
        if (!Number.isInteger(seasonNumber) || seasonNumber < 0 || !Number.isInteger(episodeNumber) || episodeNumber < 1) return null;
        const season = (Array.isArray(seasons) ? seasons.find(item => Number(item.number ?? item.season_number) === seasonNumber && item.episodes) : null)
            || movie.seasons?.find(item => Number(item.number ?? item.season_number) === seasonNumber);
        const episode = season?.episodes?.find(item => Number(item.episodeNumber ?? item.episode_number ?? item.number) === episodeNumber);
        return {
            seasonNumber, episodeNumber,
            episodeTitle: resume || sameEpisode ? (episode?.name || episode?.title || episode?.nameRu || (resume ? progress.episodeLabel : null) || null) : (watchTarget.episodeTitle || episode?.name || episode?.title || null),
            timestamp: resume && Number.isFinite(Number(progress.timestamp)) ? Math.max(0, Number(progress.timestamp)) : 0,
            kind: resume ? 'resume' : watchTarget.reason === 'NEXT_NOT_RELEASED' ? 'rewatch' : 'next',
            upcoming: !resume && watchTarget.reason === 'NEXT_NOT_RELEASED' ? (watchTarget.upcoming || null) : null
        };
    }

    /**
     * A position stored without its length is judged by the catalogue runtime once the
     * episode's season is loaded: the hero may then move on to the next episode.
     */
    refreshWatchTargetFromCatalogue(seasonNumber) {
        const progress = this.currentProgressRecord;
        const movie = this.selectedMovie;
        if (!movie || !progress || progress.completed || Number(progress.duration) > 0
            || Number(progress.season) !== Number(seasonNumber) || !this.currentWatchTarget) return;
        const target = this.resolveWatchTarget(movie, progress);
        if (!target || target.reason === this.currentWatchTarget.reason) return;
        this.currentWatchTarget = target;
        this.patchHeroWatchButtons(movie);
    }

    handleContinueWatching() {
        const action = this.getContinueWatchingAction();
        if (action) this.handleEpisodePlay(action.seasonNumber, action.episodeNumber, action.episodeTitle, action.timestamp);
    }

    stopProgressUpdates() {
        if (this.progressStorageListener) globalThis.chrome?.storage?.onChanged?.removeListener(this.progressStorageListener);
        if (this.progressUpdateTimer != null) clearTimeout(this.progressUpdateTimer);
        this.progressUpdateTimer = null;
        this.progressStorageListener = null;
        this.progressStorageMovieId = null;
    }

    bindProgressUpdates(movie) {
        const movieId = String(movie?.kinopoiskId || '');
        if (!movieId || this.progressStorageMovieId === movieId) return;
        this.stopProgressUpdates();
        const changesEvent = globalThis.chrome?.storage?.onChanged;
        if (!changesEvent) return;
        const context = this.capturePageContext(movie);
        this.progressStorageMovieId = movieId;
        this.progressStorageListener = (changes, area) => {
            if (area !== 'local' || !Object.hasOwn(changes, `watching_progress_${movieId}`) || !this.isPageContextCurrent(context)) return;
            clearTimeout(this.progressUpdateTimer);
            this.progressUpdateTimer = setTimeout(() => {
                this.progressUpdateTimer = null;
                if (this.isPageContextCurrent(context)) void this.refreshSeasonsProgress();
            }, 250);
        };
        changesEvent.addListener(this.progressStorageListener);
    }

    renderSeasonsContinueBanner(movie, progress, watchTarget, seasons = []) {
        const action = this.getContinueWatchingAction(movie, progress, watchTarget, seasons);
        if (!action) return '';
        if (!progress || !watchTarget) return '';

        const isSeries = Boolean(movie?.isSeries || (movie?.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        if (!isSeries) return '';

        // Case 1: Incomplete progress (RESUME_IN_PROGRESS)
        if (action.kind === 'resume') {
            const seasonNum = action.seasonNumber;
            const episodeNum = action.episodeNumber;
            
            const episodeTitle = action.episodeTitle;

            const timestamp = action.timestamp;
            const duration = progress.duration || null;
            const timeFormatter = (typeof formatPlaybackTime === 'function')
                ? formatPlaybackTime
                : (typeof window !== 'undefined' && window.formatPlaybackTime ? window.formatPlaybackTime : null);
            const formattedTime = timeFormatter ? timeFormatter(timestamp) : '00:00';
            
            let progressRowHtml = '';
            if (duration && duration > 0 && timestamp > 0) {
                const formattedDuration = timeFormatter ? timeFormatter(duration) : '00:00';
                const percent = Math.min(100, Math.max(0, (timestamp / duration) * 100)).toFixed(1);
                progressRowHtml = `
                    <div class="seasons-continue-banner__progress-row">
                        <div class="seasons-continue-banner__progress-track">
                            <div class="seasons-continue-banner__progress-bar" style="width: ${percent}%;" role="progressbar" aria-valuenow="${timestamp}" aria-valuemin="0" aria-valuemax="${duration}" aria-label="Прогресс серии"></div>
                        </div>
                        <span class="seasons-continue-banner__time">${formattedTime} / ${formattedDuration}</span>
                    </div>
                `;
            } else if (timestamp > 0) {
                progressRowHtml = `
                    <div class="seasons-continue-banner__time-only">
                        <span class="seasons-continue-banner__time">${formattedTime}</span>
                    </div>
                `;
            }

            return `
                <div class="seasons-continue-banner seasons-continue-banner--resume" id="seasonsContinueBanner">
                    <div class="seasons-continue-banner__content">
                        <div class="seasons-continue-banner__header">
                            <span class="seasons-continue-banner__badge">
                                <svg data-icon="PLAY" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                                <span>${this.escapeHtml(i18n.get('movie_details.continue_watching'))}</span>
                            </span>
                            <div class="seasons-continue-banner__target">
                                <span class="seasons-continue-banner__code">S${seasonNum}E${episodeNum}</span>
                                ${episodeTitle ? `<span class="seasons-continue-banner__title">${this.escapeHtml(episodeTitle)}</span>` : ''}
                            </div>
                        </div>
                        ${progressRowHtml}
                    </div>
                    <div class="seasons-continue-banner__actions">
                        <button type="button" 
                                class="btn btn-primary btn-sm seasons-continue-banner__btn" 
                                data-action="continue-watch-progress" 
                                data-season-number="${seasonNum}" 
                                data-episode-number="${episodeNum}" 
                                data-timestamp="${timestamp}"
                                aria-label="${this.escapeHtml(i18n.get('movie_details.continue_episode_aria').replace('{episode}', `S${seasonNum}E${episodeNum}`))}">
                            <span class="play-icon" aria-hidden="true">▶</span> ${this.escapeHtml(i18n.get('movie_details.continue_action'))}
                        </button>
                    </div>
                </div>
            `;
        }

        // Case 2: Completed progress targeting next episode (NEXT_AFTER_COMPLETED)
        if (action.kind === 'next') {
            const seasonNum = action.seasonNumber;
            const episodeNum = action.episodeNumber;
            const episodeTitle = action.episodeTitle;

            return `
                <div class="seasons-continue-banner seasons-continue-banner--next" id="seasonsContinueBanner">
                    <div class="seasons-continue-banner__content">
                        <div class="seasons-continue-banner__header">
                            <span class="seasons-continue-banner__badge seasons-continue-banner__badge--next">
                                <svg data-icon="CLOCK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>
                                <span>${this.escapeHtml(i18n.get('movie_details.continue_watching'))}</span>
                            </span>
                            <div class="seasons-continue-banner__target">
                                <span class="seasons-continue-banner__subtitle">${this.escapeHtml(i18n.get('movie_details.next_episode'))}:</span>
                                <span class="seasons-continue-banner__code">S${seasonNum}E${episodeNum}</span>
                                ${episodeTitle ? `<span class="seasons-continue-banner__title">${this.escapeHtml(episodeTitle)}</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="seasons-continue-banner__actions">
                        <button type="button" 
                                class="btn btn-primary btn-sm seasons-continue-banner__btn" 
                                data-action="continue-watch-progress" 
                                data-season-number="${seasonNum}" 
                                data-episode-number="${episodeNum}" 
                                data-timestamp="0"
                                aria-label="${this.escapeHtml(i18n.get('movie_details.watch_episode_aria').replace('{episode}', `S${seasonNum}E${episodeNum}`))}">
                            <span class="play-icon" aria-hidden="true">▶</span> ${this.escapeHtml(i18n.get('movie_details.watch_action'))}
                        </button>
                    </div>
                </div>
            `;
        }

        // Case 3: NEW_SERIES or FINAL_EPISODE_COMPLETED or no progress -> Omit banner
        return '';
    }

    /**
     * Calculates completion statistics for a single season (Phase 4C & 4D).
     * Excludes future unreleased episodes from denominator.
     * Specials (Season 0) are tracked independently.
     * @param {Object} season 
     * @param {Record<string, { cAt: number, src: string }>} history 
     * @returns {{ completedCount: number, totalReleasedCount: number, totalCount: number, hasFutureEpisodes: boolean, isFullyCompleted: boolean, isSpecial: boolean, badgeLabel: string, badgeType: string }}
     */
    getSeasonCompletionStats(season, history = this.currentEpisodeHistory) {
        if (!season) {
            return {
                completedCount: 0,
                totalReleasedCount: 0,
                totalCount: 0,
                hasFutureEpisodes: false,
                isFullyCompleted: false,
                isSpecial: false,
                badgeLabel: '',
                badgeType: 'none'
            };
        }

        const seasonNumber = Number(season.number);
        const isSpecial = Boolean(season.isSpecial || seasonNumber === 0);

        let totalReleasedCount;
        let totalCount;
        let completedCount = 0;

        if (Array.isArray(season.episodes) && season.episodes.length > 0) {
            totalCount = season.episodes.length;
            const released = season.episodes.filter(ep => this.isEpisodeReleasedForRating(ep, season.airDate));
            totalReleasedCount = released.length;
            completedCount = released.filter(ep => {
                const epKey = typeof buildEpisodeHistoryKey === 'function'
                    ? buildEpisodeHistoryKey(seasonNumber, ep.episodeNumber)
                    : `${seasonNumber}:${ep.episodeNumber}`;
                return Boolean(history && epKey && history[epKey]);
            }).length;
        } else {
            totalCount = Number(season.episodeCount) || 0;
            totalReleasedCount = totalCount;
            if (history && typeof history === 'object') {
                for (const key of Object.keys(history)) {
                    const parsed = typeof parseEpisodeHistoryKey === 'function'
                        ? parseEpisodeHistoryKey(key)
                        : (() => { const p = key.split(':'); return p.length === 2 ? { seasonNumber: Number(p[0]), episodeNumber: Number(p[1]) } : null; })();
                    if (parsed && parsed.seasonNumber === seasonNumber) {
                        completedCount++;
                    }
                }
            }
        }

        const isFullyCompleted = totalReleasedCount > 0 && completedCount >= totalReleasedCount;
        const hasFutureEpisodes = totalCount > totalReleasedCount;

        let badgeLabel = '';
        let badgeType = 'none';

        if (completedCount > 0) {
            if (isFullyCompleted) {
                if (hasFutureEpisodes) {
                    badgeLabel = 'Все вышедшие просмотрены';
                    badgeType = 'full_released';
                } else {
                    badgeLabel = 'Сезон просмотрен';
                    badgeType = 'full_season';
                }
            } else if (totalReleasedCount > 0) {
                badgeLabel = `${completedCount} / ${totalReleasedCount} просмотрено`;
                badgeType = 'partial';
            } else {
                badgeLabel = `${completedCount} просмотрено`;
                badgeType = 'unknown_total';
            }
        }

        return {
            completedCount,
            totalReleasedCount,
            totalCount,
            hasFutureEpisodes,
            isFullyCompleted,
            isSpecial,
            badgeLabel,
            badgeType
        };
    }

    /**
     * Handles manual toggle of an episode's watched status (Phase 4C).
     * @param {number} seasonNumber 
     * @param {number} episodeNumber 
     * @param {HTMLElement} btn 
     */
    async handleToggleEpisodeWatched(seasonNumber, episodeNumber, btn) {
        if (!this.selectedMovie || !this.episodeHistoryService) return;
        const movieId = this.selectedMovie.kinopoiskId;
        if (!movieId || isNaN(seasonNumber) || isNaN(episodeNumber)) return;

        const epKey = typeof buildEpisodeHistoryKey === 'function'
            ? buildEpisodeHistoryKey(seasonNumber, episodeNumber)
            : `${seasonNumber}:${episodeNumber}`;
        if (!epKey) return;
        if (btn?.disabled) return;
        const pageContext = this.capturePageContext(this.selectedMovie);
        if (btn) btn.disabled = true;

        const isCurrentlyWatched = Boolean(this.currentEpisodeHistory && this.currentEpisodeHistory[epKey]);

        try {
            const history = isCurrentlyWatched
                ? await this.episodeHistoryService.unmarkCompleted(movieId, seasonNumber, episodeNumber)
                : await this.episodeHistoryService.markCompleted(movieId, seasonNumber, episodeNumber, { source: 'MANUAL' });
            if (!this.isPageContextCurrent(pageContext)) return;
            this.currentEpisodeHistory = history;
            await this.refreshSeasonsProgress();
        } catch (err) {
            console.warn('[MovieDetails] Failed to toggle watched state:', err);
        } finally {
            if (btn && this.isPageContextCurrent(pageContext)) btn.disabled = false;
        }
    }

    getDefaultSeasonEpisode(seasons, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory) {
        const ordered = [...(seasons || [])].sort((a, b) => (Number(a.number) === 0 ? Infinity : Number(a.number)) - (Number(b.number) === 0 ? Infinity : Number(b.number)));
        const candidates = [watchTarget && { seasonNumber: Number(watchTarget.seasonNumber), episodeNumber: Number(watchTarget.episodeNumber) },
            progress && { seasonNumber: Number(progress.season), episodeNumber: Number(progress.episode) }];
        const lastWatched = Object.entries(history || {}).sort((a, b) => Number(b[1]?.cAt || b[1]?.completedAt || 0) - Number(a[1]?.cAt || a[1]?.completedAt || 0))[0];
        if (lastWatched) {
            const [seasonNumber, episodeNumber] = lastWatched[0].split(':').map(Number);
            candidates.push({ seasonNumber, episodeNumber });
        }
        const saved = candidates.find(item => item && item.episodeNumber > 0 && ordered.some(season => Number(season.number) === item.seasonNumber));
        if (saved) return saved;
        const season = ordered[0];
        const episode = season?.episodes?.find(ep => this.isEpisodeReleasedForRating(ep, season.airDate));
        return { seasonNumber: Number(season?.number) || 0, episodeNumber: Number(episode?.episodeNumber) || null };
    }

    renderSeasonsTab(seasons, nextEpisode = null, lastEpisode = null, tmdbId = null, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory) {
        if (!Array.isArray(seasons) || seasons.length === 0) return '';
        // Seasons with nothing out yet are left out, and summary counts hold only aired episodes.
        seasons = this.getEpisodeReleaseHelpers()?.getReleasedSeasons?.(seasons, { lastEpisode, nextEpisode }) || seasons;
        const identity = `${this.pageGeneration || 0}:${this.selectedMovie?.kinopoiskId || ''}:${tmdbId || this.selectedMovie?.externalId?.tmdb || ''}`;
        if (this.seasonsBrowserIdentity !== identity) {
            this.seasonsBrowserIdentity = identity;
            this.seasonsBrowserCache = new Map();
            this.seasonsBrowserLoads = new Map();
            this.seasonsBrowserLoadVersions = new Map();
            this.seasonsBrowserRequest = 0;
            this.seasonsBrowserTouched = false;
            this.seasonsBrowserEpisode = null;
            this.seasonsBrowserPlayingSelection = undefined;
        }
        this.seasonsBrowserSeasons = seasons.map(season => ({ ...season, number: Number(season.number), episodeCount: Number(season.episodeCount ?? season.episodesCount) || 0 }))
            .sort((a, b) => (a.number === 0 ? Infinity : a.number) - (b.number === 0 ? Infinity : b.number));
        this.seasonsBrowserTmdbId = Number(tmdbId || this.selectedMovie?.externalId?.tmdb) || null;
        const target = this.getDefaultSeasonEpisode(this.seasonsBrowserSeasons, progress, watchTarget, history);
        if (!this.seasonsBrowserTouched || !this.seasonsBrowserSeasons.some(season => season.number === this.seasonsBrowserSeason)) {
            this.seasonsBrowserSeason = target.seasonNumber;
            this.seasonsBrowserEpisode = target.episodeNumber;
        }
        this.seasonsBrowserSeasons.forEach(season => {
            if (Array.isArray(season.episodes) && season.episodes.length) this.seasonsBrowserCache.set(season.number, { ...season, episodes: this.normalizeBrowserEpisodes(season.episodes, season.number) });
        });
        const active = this.seasonsBrowserSeasons.find(season => season.number === this.seasonsBrowserSeason);
        const data = this.seasonsBrowserCache.get(this.seasonsBrowserSeason);
        const normalCount = this.seasonsBrowserSeasons.filter(season => season.number > 0).length;
        return `<section class="seasons-container">
            <div class="seasons-tab-header"><h3 class="seasons-tab-title">Сезоны</h3><span class="seasons-tab-count">${normalCount} ${this.getPluralSeasons(normalCount)}</span></div>
            <div class="season-browser-continue">${this.renderSeasonsContinueBanner(this.selectedMovie, progress, watchTarget, seasons)}</div>
            <div class="season-browser-nav"><span class="season-browser-label">Сезон</span><div class="season-browser-tabs" role="tablist" aria-label="Выбор сезона">
                ${this.seasonsBrowserSeasons.map(season => {
                    const selected = season.number === this.seasonsBrowserSeason;
                    const completion = this.getSeasonCompletionStats(season, history);
                    return `<button type="button" id="season-browser-tab-${season.number}" class="season-tab${selected ? ' is-selected' : ''}" data-action="select-season-pill" data-season-number="${season.number}" role="tab" aria-controls="season-browser-panel" aria-selected="${selected}" tabindex="${selected ? 0 : -1}">${season.number === 0 ? 'Спецвыпуски' : `S${season.number}`}<span class="season-tab-progress">${completion.completedCount ? ` · ${completion.completedCount}/${completion.totalReleasedCount}` : ''}</span></button>`;
                }).join('')}
            </div></div>
            <div id="season-browser-panel" class="season-browser-panel" role="tabpanel" aria-labelledby="season-browser-tab-${this.seasonsBrowserSeason}">${data ? this.renderEpisodesList(data.episodes, nextEpisode, progress, watchTarget, history, this.playbackController?.currentSelection, active?.airDate || data.airDate) : this.renderSeasonBrowserPlaceholder(active)}</div>
        </section>`;
    }

    /**
     * A season's episode list for the tab: numbered, sorted, one entry per number, and
     * without the undated placeholders announced after the last aired episode. Dated
     * future episodes stay, marked «Выйдет …» and left out of the counts.
     */
    normalizeBrowserEpisodes(episodes, seasonNumber) {
        const seen = new Set();
        const numbered = episodes.filter(ep => Number.isInteger(Number(ep.episodeNumber)) && Number(ep.episodeNumber) > 0)
            .map(ep => ({ ...ep, seasonNumber: Number(seasonNumber), episodeNumber: Number(ep.episodeNumber) }))
            .sort((a, b) => a.episodeNumber - b.episodeNumber)
            .filter(ep => !seen.has(ep.episodeNumber) && seen.add(ep.episodeNumber));
        const helpers = this.getEpisodeReleaseHelpers();
        if (!helpers?.getReleasedEpisodes || !helpers.isEpisodeAired) return numbered;
        const released = new Set(helpers.getReleasedEpisodes(numbered));
        return numbered.filter(ep => released.has(ep) || helpers.isEpisodeAired(ep) === false);
    }

    renderSeasonBrowserPlaceholder(season) {
        if (!this.seasonsBrowserTmdbId) return '<p class="season-empty-notice">Подробный список серий доступен для сериалов с привязкой к TMDB</p>';
        if (!season || season.episodeCount === 0) return '<p class="season-empty-notice">Серии пока не опубликованы</p>';
        return '<div class="season-episodes-loader app-loader app-loader--inline" role="status" aria-live="polite"><div class="app-loader__indicator" aria-hidden="true"></div><span class="app-loader__label">Загрузка серий...</span></div>';
    }

    async loadSelectedSeason(seasonNumber = this.seasonsBrowserSeason, options = {}) {
        const season = this.seasonsBrowserSeasons?.find(item => item.number === Number(seasonNumber));
        if (!season) return;
        const panel = document.getElementById('season-browser-panel');
        if (!panel) return;
        const identity = this.seasonsBrowserIdentity;
        const pageContext = this.capturePageContext(this.selectedMovie);
        const request = ++this.seasonsBrowserRequest;
        const isCurrent = () => identity === this.seasonsBrowserIdentity && request === this.seasonsBrowserRequest
            && Number(seasonNumber) === this.seasonsBrowserSeason && this.isPageContextCurrent(pageContext)
            && document.getElementById('season-browser-panel') === panel;
        const paint = data => {
            if (!isCurrent()) return;
            this.seasonsBrowserEpisodes = data.episodes;
            this.seasonsBrowserAirDate = season.airDate || data.airDate || null;
            if (options.episodeNumber !== undefined) this.seasonsBrowserEpisode = options.episodeNumber;
            panel.innerHTML = this.renderEpisodesList(data.episodes, this.selectedMovie?.nextEpisode, this.currentProgressRecord,
                this.currentWatchTarget, this.currentEpisodeHistory, this.playbackController?.currentSelection, this.seasonsBrowserAirDate);
            this.updateSeasonsBrowserState();
            this.updateEpisodeChartScrollControls();
            const chart = panel.querySelector('.episode-chart');
            chart?.addEventListener('scroll', () => this.updateEpisodeChartScrollControls(), { passive: true });
            this.scrollBrowserSelectionIntoView('.episode-chart', '.episode-column.is-selected');
        };
        if (!options.forceRefresh && this.seasonsBrowserCache.has(season.number)) {
            paint(this.seasonsBrowserCache.get(season.number));
            return;
        }
        panel.innerHTML = this.renderSeasonBrowserPlaceholder(season);
        if (!this.seasonsBrowserTmdbId || season.episodeCount === 0) return;
        panel.setAttribute('aria-busy', 'true');
        let load = this.seasonsBrowserLoads.get(season.number);
        const versions = this.seasonsBrowserLoadVersions ||= new Map();
        let loadVersion = versions.get(season.number) || 0;
        try {
            if (!load || options.forceRefresh) {
                const tmdb = typeof firebaseManager !== 'undefined' && firebaseManager.getTMDBService
                    ? firebaseManager.getTMDBService() : (this.tmdbService || new TMDBService());
                load = tmdb.getSeasonDetails(this.seasonsBrowserTmdbId, season.number, { forceRefresh: Boolean(options.forceRefresh) });
                this.seasonsBrowserLoads.set(season.number, load);
                loadVersion += 1;
                versions.set(season.number, loadVersion);
            }
            const raw = await load;
            if (versions.get(season.number) !== loadVersion) return;
            const data = { ...(raw || {}), episodes: this.normalizeBrowserEpisodes(raw?.episodes || [], season.number) };
            if (identity !== this.seasonsBrowserIdentity || !this.isPageContextCurrent(pageContext)) return;
            this.seasonsBrowserCache.set(season.number, data);
            this.refreshWatchTargetFromCatalogue(season.number);
            if (isCurrent()) {
                if (data.episodes.length) paint(data);
                else panel.innerHTML = '<p class="season-empty-notice">Информация о сериях отсутствует</p>';
            }
        } catch {
            if (isCurrent()) panel.innerHTML = `<div class="season-error-box" role="alert"><p>Не удалось загрузить серии этого сезона</p><button type="button" class="btn btn-secondary" data-action="retry-season" data-season-number="${season.number}">Повторить</button></div>`;
        } finally {
            if (identity === this.seasonsBrowserIdentity && this.seasonsBrowserLoads.get(season.number) === load) this.seasonsBrowserLoads.delete(season.number);
            if (isCurrent()) panel.removeAttribute('aria-busy');
        }
    }

    async handleSeasonPillSelect(seasonNumber, options = {}) {
        if (!this.seasonsBrowserSeasons?.some(season => season.number === Number(seasonNumber))) return;
        this.seasonsBrowserTouched = true;
        this.seasonsBrowserSeason = Number(seasonNumber);
        this.seasonsBrowserEpisode = options.episodeNumber ?? null;
        this.seasonsBrowserEpisodes = [];
        document.querySelectorAll('.season-tab').forEach(tab => {
            const selected = Number(tab.dataset.seasonNumber) === this.seasonsBrowserSeason;
            tab.classList.toggle('is-selected', selected);
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
        });
        const panel = document.getElementById('season-browser-panel');
        panel?.setAttribute('aria-labelledby', `season-browser-tab-${this.seasonsBrowserSeason}`);
        this.scrollBrowserSelectionIntoView('.season-browser-tabs', '.season-tab.is-selected');
        await this.loadSelectedSeason(this.seasonsBrowserSeason, options);
    }

    async loadPublicEpisodeStats(movie, pageContext = this.capturePageContext(movie)) {
        if (typeof isSeriesMedia !== 'function' || !isSeriesMedia(movie)) return;
        const movieId = Number(movie?.kinopoiskId);
        if (!Number.isInteger(movieId) || movieId <= 0) return;
        const identity = `${this.pageGeneration || 0}:${movieId}`;
        if (this.episodeStatsPageIdentity === identity) return this.episodeStatsLoad;
        this.episodeStatsPageIdentity = identity;
        this.publicEpisodeStats = { movieId, episodes: {} };
        this.publicEpisodeStatsRevision = 0;
        this.episodeStatsLoad = (async () => {
            try {
                const db = typeof firebaseManager !== 'undefined' ? firebaseManager.db : null;
                if (!db) return;
                const snapshot = await db.collection('seriesEpisodeStats').doc(String(movieId)).get();
                if (identity !== this.episodeStatsPageIdentity || !this.isPageContextCurrent(pageContext) || this.publicEpisodeStatsRevision > 0) return;
                this.publicEpisodeStats = { movieId, episodes: snapshot.exists ? snapshot.data()?.episodes || {} : {} };
            } catch {
                // Missing rules or a failed public read must not block the catalog.
            } finally {
                if (identity === this.episodeStatsPageIdentity && this.isPageContextCurrent(pageContext)) this.refreshEpisodeCommunityUI();
            }
        })();
        return this.episodeStatsLoad;
    }

    getPublicEpisodeScore(ep) {
        if (Number(this.publicEpisodeStats?.movieId) !== Number(this.selectedMovie?.kinopoiskId)) return null;
        const entry = this.publicEpisodeStats?.episodes?.[`${Number(ep.seasonNumber)}:${Number(ep.episodeNumber)}`];
        if (!Number.isInteger(entry?.count) || entry.count < 1 || !Number.isInteger(entry.sum)
            || entry.sum < entry.count || entry.sum > entry.count * 10) return null;
        return { ...entry, avg: Math.round(entry.sum / entry.count * 10) / 10 };
    }

    adjustPublicEpisodeScore(season, episode, oldRating, newRating) {
        const movieId = Number(this.selectedMovie?.kinopoiskId);
        const episodes = Number(this.publicEpisodeStats?.movieId) === movieId ? { ...this.publicEpisodeStats.episodes } : {};
        const key = `${season}:${episode}`;
        const previous = this.getPublicEpisodeScore({ seasonNumber: season, episodeNumber: episode });
        // An absent/stale projection may not yet contain the user's old vote.
        const removeOld = oldRating && previous && previous.sum >= oldRating;
        const sum = Math.max(0, (previous?.sum || 0) - (removeOld ? oldRating : 0) + (newRating || 0));
        const count = Math.max(0, (previous?.count || 0) - (removeOld ? 1 : 0) + (newRating ? 1 : 0));
        if (count && sum >= count && sum <= count * 10) episodes[key] = { sum, count, avg: Math.round(sum / count * 10) / 10 };
        else delete episodes[key];
        this.publicEpisodeStats = { movieId, episodes };
        this.publicEpisodeStatsRevision = (this.publicEpisodeStatsRevision || 0) + 1;
        this.refreshEpisodeCommunityUI();
    }

    getSeasonEpisodeChartStats(episodes, seasonAirDate = null) {
        const rated = episodes.filter(ep => this.isEpisodeReleasedForRating(ep, seasonAirDate)).map(ep => this.getPublicEpisodeScore(ep)).filter(Boolean);
        return { average: rated.length ? rated.reduce((sum, entry) => sum + entry.avg, 0) / rated.length : null,
            votes: rated.reduce((sum, entry) => sum + entry.count, 0),
            minRating: rated.length ? Math.min(...rated.map(entry => entry.avg)) : null,
            maxRating: rated.length ? Math.max(...rated.map(entry => entry.avg)) : null };
    }

    getEpisodeSeasonSummary(episodes, stats, seasonNumber) {
        const out = episodes.filter(ep => this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate)).length;
        const ratings = stats.average === null ? `${out} ${this.getPluralEpisodes(out)} · оценок пока нет`
            : `★ ${stats.average.toFixed(1)} среднее · ${this.formatVotes(stats.votes)} ${this.getPluralRatings(stats.votes)}`;
        return `Серии ${seasonNumber === 0 ? '· Спецвыпуски' : `S${seasonNumber}`} · ${ratings}`;
    }

    getCommunityEpisodeLabel(ep) {
        const score = this.getPublicEpisodeScore(ep);
        return score ? `★ ${score.avg.toFixed(1)} · ${this.formatVotes(score.count)} ${this.getPluralRatings(score.count)}` : 'Оценок пока нет';
    }

    refreshEpisodeCommunityUI() {
        const episodes = this.seasonsBrowserEpisodes || [];
        if (!episodes.length) return;
        const stats = this.getSeasonEpisodeChartStats(episodes, this.seasonsBrowserAirDate);
        const summary = document.querySelector('.season-browser-summary strong');
        if (summary) summary.textContent = this.getEpisodeSeasonSummary(episodes, stats, this.seasonsBrowserSeason);
        document.querySelectorAll('.episode-column').forEach(column => {
            const ep = episodes.find(item => Number(item.episodeNumber) === Number(column.dataset.episodeNumber));
            if (!ep) return;
            const score = this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate) ? this.getPublicEpisodeScore(ep) : null;
            column.classList.toggle('is-unrated', !score);
            column.setAttribute('aria-label', `Серия ${ep.episodeNumber}, ${score ? `средняя оценка ${score.avg.toFixed(1)}` : 'нет оценок'}`);
            const bar = column.querySelector('.episode-column-bar');
            bar?.style.setProperty('--episode-bar-position', ((this.getEpisodeChartHeight(ep, stats, this.seasonsBrowserAirDate) - 22) / 38).toFixed(6));
            const value = column.querySelector('.episode-column-score');
            if (value) value.textContent = score ? score.avg.toFixed(1) : '—';
        });
        const track = document.querySelector('.episode-chart-track');
        let line = track?.querySelector('.episode-chart-average');
        if (stats.average === null) line?.remove();
        else if (track) {
            if (!line) {
                line = document.createElement('span');
                line.className = 'episode-chart-average';
                line.setAttribute('aria-hidden', 'true');
                track.prepend(line);
            }
            line.style.setProperty('--episode-bar-position', ((this.getEpisodeChartRatingHeight(stats.average, stats) - 22) / 38).toFixed(6));
        }
        const ep = episodes.find(item => Number(item.episodeNumber) === this.seasonsBrowserEpisode);
        const label = document.querySelector('.episode-community-score');
        if (label && ep) label.textContent = this.getCommunityEpisodeLabel(ep);
    }

    getEpisodeChartRatingHeight(rating, stats) {
        const minHeight = 22, maxHeight = 60;
        if (stats.minRating === null || stats.maxRating === null) return minHeight;
        if (stats.minRating === stats.maxRating) return (minHeight + maxHeight) / 2;
        const lo = stats.minRating - 0.3, hi = stats.maxRating;
        const ratio = Math.max(0, Math.min(1, (rating - lo) / (hi - lo)));
        return minHeight + ratio * (maxHeight - minHeight);
    }

    getEpisodeChartHeight(ep, stats, seasonAirDate = null) {
        const score = this.getPublicEpisodeScore(ep);
        if (!this.isEpisodeReleasedForRating(ep, seasonAirDate) || !score) return 22;
        return this.getEpisodeChartRatingHeight(score.avg, stats);
    }

    renderEpisodesList(episodes, nextEpisode = null, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory, currentSelection = this.playbackController?.currentSelection, seasonAirDate = null) {
        if (!Array.isArray(episodes) || !episodes.length) return '';
        const seasonNumber = Number(episodes[0].seasonNumber);
        this.seasonsBrowserEpisodes = episodes;
        this.seasonsBrowserAirDate = seasonAirDate;
        const target = this.getDefaultSeasonEpisode([{ number: seasonNumber, episodes }], progress, watchTarget, history);
        const wanted = this.seasonsBrowserEpisode ?? target.episodeNumber;
        const selected = episodes.find(ep => Number(ep.episodeNumber) === Number(wanted))
            || episodes.find(ep => this.isEpisodeReleasedForRating(ep, seasonAirDate)) || episodes[0];
        this.seasonsBrowserEpisode = Number(selected.episodeNumber);
        const stats = this.getSeasonEpisodeChartStats(episodes, seasonAirDate);
        const season = this.seasonsBrowserSeasons?.find(item => item.number === seasonNumber);
        const summary = this.getEpisodeSeasonSummary(episodes, stats, seasonNumber);
        return `<div class="season-browser-summary"><strong>${this.escapeHtml(summary)}</strong>${season?.airDate ? `<span>Премьера: ${this.escapeHtml(this.formatDate(season.airDate))}</span>` : ''}</div>
            <div class="episode-chart-shell"><button type="button" class="episode-chart-scroll" data-action="scroll-episode-chart" data-direction="prev" aria-label="Прокрутить серии влево" hidden>‹</button>
            <div class="episode-chart" role="tablist" aria-label="Выбор серии"><div class="episode-chart-track" style="--episode-count:${episodes.length}">${stats.average === null ? '' : `<span class="episode-chart-average" aria-hidden="true" style="--episode-bar-position:${((this.getEpisodeChartRatingHeight(stats.average, stats) - 22) / 38).toFixed(6)}"></span>`}${episodes.map(ep => {
                const score = this.isEpisodeReleasedForRating(ep, seasonAirDate) ? this.getPublicEpisodeScore(ep) : null;
                const voted = Boolean(score);
                const isSelected = Number(ep.episodeNumber) === this.seasonsBrowserEpisode;
                const state = this.getBrowserEpisodeState(ep, progress, history, currentSelection);
                return `<button type="button" id="episode-browser-tab-${seasonNumber}-${Number(ep.episodeNumber)}" class="episode-column${isSelected ? ' is-selected' : ''}${voted ? '' : ' is-unrated'}${state.released ? '' : ' is-upcoming'}" data-action="select-browser-episode" data-season-number="${seasonNumber}" data-episode-number="${Number(ep.episodeNumber)}" role="tab" aria-controls="episode-detail-panel" aria-selected="${isSelected}" aria-label="Серия ${Number(ep.episodeNumber)}, средняя оценка ${voted ? score.avg.toFixed(1) : 'нет оценок'}" tabindex="${isSelected ? 0 : -1}"><span class="episode-column-bar" style="--episode-bar-position:${((this.getEpisodeChartHeight(ep, stats, seasonAirDate) - 22) / 38).toFixed(6)}"><span class="episode-column-score">${voted ? score.avg.toFixed(1) : '—'}</span></span><span class="episode-column-label">E${Number(ep.episodeNumber)}<span class="episode-column-markers"><span data-marker="watched" title="Просмотрено"${state.watched ? '' : ' hidden'}>✓</span><span data-marker="resume" title="Продолжить"${state.resume ? '' : ' hidden'}>●</span><span data-marker="rated" title="Вы оценили"${state.rated ? '' : ' hidden'}>★</span><span data-marker="playing" title="Смотрю"${state.playing ? '' : ' hidden'}>▶</span></span></span></button>`;
            }).join('')}</div></div><button type="button" class="episode-chart-scroll" data-action="scroll-episode-chart" data-direction="next" aria-label="Прокрутить серии вправо" hidden>›</button></div>
            <div id="episode-detail-panel" role="tabpanel" aria-labelledby="episode-browser-tab-${seasonNumber}-${this.seasonsBrowserEpisode}">${this.renderSelectedEpisode(selected, progress, watchTarget, history, currentSelection, seasonAirDate)}</div>`;
    }

    getBrowserEpisodeState(ep, progress = this.currentProgressRecord, history = this.currentEpisodeHistory, selection = this.seasonsBrowserPlayingSelection !== undefined ? this.seasonsBrowserPlayingSelection : this.playbackController?.currentSelection) {
        const season = Number(ep.seasonNumber), episode = Number(ep.episodeNumber);
        const same = record => record && Number(record.seasonNumber ?? record.season) === season && Number(record.episodeNumber ?? record.episode) === episode;
        const playing = Boolean(same(selection) && (!selection.kinopoiskId || Number(selection.kinopoiskId) === Number(this.selectedMovie?.kinopoiskId)));
        // An episode watched into its credits is not offered to resume: the target moved on.
        const finished = ['NEXT_AFTER_WATCHED', 'NEXT_NOT_RELEASED'].includes(this.currentWatchTarget?.reason);
        return { watched: Boolean(history?.[`${season}:${episode}`]), resume: Boolean(progress && !progress.completed && !finished && same(progress)), playing,
            rated: Number(this.getEpisodeRatingFor(season, episode)?.r) || 0,
            released: this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate) };
    }

    renderBrowserEpisodeBadges(ep, state) {
        return `<span class="badge-playing-episode"${state.playing ? '' : ' hidden'}>Смотрю</span><span class="badge-watched-episode"${state.watched ? '' : ' hidden'}>✓ Просмотрено</span><span class="badge-resume-episode"${state.resume ? '' : ' hidden'}>Продолжить</span><span class="episode-user-rating-badge"${state.rated ? '' : ' hidden'}>Вы ★ ${state.rated}</span><span class="badge-upcoming"${state.released ? ' hidden' : ''}>${this.escapeHtml(this.getUpcomingEpisodeLabel(ep))}</span>`;
    }

    /** «Выйдет 04.12.2026» for an announced episode, «Серия ещё не вышла» without a date. */
    getUpcomingEpisodeLabel(ep) {
        return ep?.airDate ? `Выйдет ${this.formatDate(ep.airDate)}` : 'Серия ещё не вышла';
    }

    renderSelectedEpisode(ep, progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory, selection = this.seasonsBrowserPlayingSelection !== undefined ? this.seasonsBrowserPlayingSelection : this.playbackController?.currentSelection, seasonAirDate = this.seasonsBrowserAirDate) {
        const state = this.getBrowserEpisodeState(ep, progress, history, selection);
        const season = Number(ep.seasonNumber), episode = Number(ep.episodeNumber);
        const title = this.escapeHtml(ep.name || `Серия ${episode}`);
        const index = this.seasonsBrowserEpisodes?.findIndex(item => Number(item.episodeNumber) === episode) ?? 0;
        const seasonIndex = this.seasonsBrowserSeasons?.findIndex(item => item.number === season) ?? 0;
        const canPrevious = index > 0 || seasonIndex > 0;
        const canNext = index < (this.seasonsBrowserEpisodes?.length || 1) - 1 || seasonIndex < (this.seasonsBrowserSeasons?.length || 1) - 1;
        const fallbackStill = this.selectedMovie?.backdropUrl || this.selectedMovie?.backdrop || this.seasonsBrowserCache?.get(season)?.posterUrl
            || this.seasonsBrowserSeasons?.find(item => item.number === season)?.posterUrl || null;
        const still = ep.stillUrl || fallbackStill;
        const timestamp = state.resume ? Number(progress?.timestamp) || 0 : 0;
        const percent = state.resume && Number(progress?.duration) > 0 ? Math.min(100, Math.max(0, timestamp / Number(progress.duration) * 100)) : 0;
        return `<article class="episode-detail" data-season-number="${season}" data-episode-number="${episode}">
            <button type="button" class="episode-detail-nav episode-detail-nav--prev" data-action="navigate-browser-episode" data-direction="prev" aria-label="Предыдущая серия" aria-disabled="${!canPrevious}"${canPrevious ? '' : ' disabled'}>‹</button>
            <div class="episode-detail-main"><div class="episode-detail-still">${still ? `<img src="${this.escapeHtml(still)}" alt="${title}" loading="lazy" decoding="async" data-episode-still>${ep.stillUrl ? '' : '<span class="episode-still-placeholder-label">Кадр серии недоступен</span>'}` : '<span aria-label="Кадр отсутствует">▶</span>'}</div>
            <div class="episode-detail-content"><p class="episode-detail-meta">S${season}.E${episode}${ep.airDate ? ` · ${this.escapeHtml(this.formatDate(ep.airDate))}` : ''}${Number(ep.runtime) > 0 ? ` (${Number(ep.runtime)} мин)` : ''}</p>
            <h4 class="episode-title">${title}</h4><p class="episode-community-score">${this.escapeHtml(this.getCommunityEpisodeLabel(ep))}</p>
            <div class="episode-badges">${this.renderBrowserEpisodeBadges(ep, state)}</div><p class="episode-overview">${this.escapeHtml(ep.overview || '')}</p>
            <div class="episode-progress"${percent ? '' : ' hidden'} role="progressbar" aria-label="Прогресс серии" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent.toFixed(1)}"><span style="width:${percent.toFixed(1)}%"></span></div>
            <div class="episode-detail-actions"><button type="button" class="episode-watched-btn${state.watched ? ' is-watched' : ''}" data-action="toggle-episode-watched" data-season-number="${season}" data-episode-number="${episode}" aria-label="${state.watched ? 'Снять отметку просмотра' : 'Отметить просмотренной'}" aria-pressed="${state.watched}"${state.released ? '' : ' disabled'}>✓</button>
            <button type="button" class="episode-play-btn${state.resume || state.playing ? ' is-resume' : ''}" data-action="play-episode" data-season-number="${season}" data-episode-number="${episode}" data-timestamp="${timestamp}"${state.released ? '' : ' disabled'}>${state.playing ? '■ Смотрю' : state.resume ? '▶ Продолжить' : '▶ Смотреть'}</button></div></div></div>
            <button type="button" class="episode-detail-nav episode-detail-nav--next" data-action="navigate-browser-episode" data-direction="next" aria-label="Следующая серия" aria-disabled="${!canNext}"${canNext ? '' : ' disabled'}>›</button>
            <div class="episode-rating-slot">${this.renderEpisodeRatingControl(ep, seasonAirDate)}</div></article>`;
    }

    selectSeasonEpisode(episodeNumber, options = {}) {
        const ep = this.seasonsBrowserEpisodes?.find(item => Number(item.episodeNumber) === Number(episodeNumber));
        if (!ep) return;
        this.seasonsBrowserTouched = true;
        this.seasonsBrowserEpisode = Number(episodeNumber);
        const slot = document.getElementById('episode-detail-panel');
        if (slot) {
            slot.setAttribute('aria-labelledby', `episode-browser-tab-${Number(ep.seasonNumber)}-${Number(episodeNumber)}`);
            slot.innerHTML = this.renderSelectedEpisode(ep);
        }
        this.updateSeasonsBrowserState();
        if (options.scroll !== false) this.scrollBrowserSelectionIntoView('.episode-chart', '.episode-column.is-selected');
    }

    async navigateSeasonEpisode(direction) {
        const index = this.seasonsBrowserEpisodes?.findIndex(ep => Number(ep.episodeNumber) === this.seasonsBrowserEpisode) ?? -1;
        if (index < 0) return;
        const delta = direction === 'prev' ? -1 : 1;
        const ep = this.seasonsBrowserEpisodes[index + delta];
        if (ep) this.selectSeasonEpisode(ep.episodeNumber);
        else {
            const seasonIndex = this.seasonsBrowserSeasons.findIndex(season => season.number === this.seasonsBrowserSeason);
            const nextSeason = this.seasonsBrowserSeasons[seasonIndex + delta];
            if (!nextSeason) return;
            await this.handleSeasonPillSelect(nextSeason.number);
            if (this.seasonsBrowserEpisodes?.length && this.seasonsBrowserSeason === nextSeason.number) {
                const boundaryEpisode = delta < 0 ? this.seasonsBrowserEpisodes.at(-1) : this.seasonsBrowserEpisodes[0];
                this.selectSeasonEpisode(boundaryEpisode.episodeNumber);
            }
        }
        document.querySelector(`.episode-detail-nav[data-direction="${direction}"]`)?.focus();
    }

    scrollBrowserSelectionIntoView(containerSelector, itemSelector) {
        const container = document.querySelector(containerSelector), item = container?.querySelector(itemSelector);
        if (!container || !item) return;
        const left = item.offsetLeft - container.offsetLeft;
        if (left < container.scrollLeft || left + item.offsetWidth > container.scrollLeft + container.clientWidth) {
            container.scrollTo?.({ left: Math.max(0, left - container.clientWidth / 2 + item.offsetWidth / 2), behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
    }

    updateEpisodeChartScrollControls() {
        const chart = document.querySelector('.episode-chart');
        if (!chart) return;
        const overflows = chart.scrollWidth > chart.clientWidth + 1;
        document.querySelectorAll('.episode-chart-scroll').forEach(button => {
            button.hidden = !overflows || (button.dataset.direction === 'prev' ? chart.scrollLeft <= 1 : chart.scrollLeft + chart.clientWidth >= chart.scrollWidth - 1);
        });
    }

    handleSeasonsBrowserKeydown(event) {
        const tab = event.target?.closest?.('.season-tab, .episode-column');
        if (!tab) return;
        const parent = tab.parentElement;
        const tabs = [...parent.querySelectorAll('[role="tab"]')];
        const index = tabs.indexOf(tab);
        const next = { ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(tabs.length - 1, index + 1), Home: 0, End: tabs.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const target = tabs[next];
        target?.focus();
        if (target?.classList.contains('season-tab')) void this.handleSeasonPillSelect(Number(target.dataset.seasonNumber));
        else if (target) this.selectSeasonEpisode(Number(target.dataset.episodeNumber));
    }

    updateSeasonsBrowserState() {
        const season = this.seasonsBrowserSeasons?.find(item => item.number === this.seasonsBrowserSeason);
        const episodes = this.seasonsBrowserEpisodes || [];
        document.querySelectorAll('.episode-column').forEach(column => {
            const ep = episodes.find(item => Number(item.episodeNumber) === Number(column.dataset.episodeNumber));
            if (!ep) return;
            const state = this.getBrowserEpisodeState(ep);
            const selected = Number(ep.episodeNumber) === this.seasonsBrowserEpisode;
            column.classList.toggle('is-selected', selected);
            column.setAttribute('aria-selected', String(selected));
            column.tabIndex = selected ? 0 : -1;
            for (const marker of ['watched', 'resume', 'rated', 'playing']) {
                const mark = column.querySelector(`[data-marker="${marker}"]`);
                if (mark) mark.hidden = !state[marker];
            }
        });
        document.querySelectorAll('.season-tab').forEach(tab => {
            const metadata = this.seasonsBrowserSeasons?.find(item => item.number === Number(tab.dataset.seasonNumber));
            const data = this.seasonsBrowserCache?.get(Number(tab.dataset.seasonNumber));
            const stats = this.getSeasonCompletionStats({ ...metadata, ...(data?.episodes ? { episodes: data.episodes } : {}) });
            const label = tab.querySelector('.season-tab-progress');
            if (label) label.textContent = stats.completedCount ? ` · ${stats.completedCount}/${stats.totalReleasedCount}` : '';
        });
        const ep = episodes.find(item => Number(item.episodeNumber) === this.seasonsBrowserEpisode);
        const card = document.querySelector('.episode-detail');
        if (ep && card) {
            const state = this.getBrowserEpisodeState(ep);
            const badges = card.querySelector('.episode-badges');
            if (badges) badges.innerHTML = this.renderBrowserEpisodeBadges(ep, state);
            const play = card.querySelector('[data-action="play-episode"]');
            if (play) {
                play.textContent = state.playing ? '■ Смотрю' : state.resume ? '▶ Продолжить' : '▶ Смотреть';
                play.dataset.timestamp = String(state.resume ? Number(this.currentProgressRecord?.timestamp) || 0 : 0);
                play.classList.toggle('is-resume', state.resume || state.playing);
            }
            const watched = card.querySelector('[data-action="toggle-episode-watched"]');
            if (watched) {
                watched.classList.toggle('is-watched', state.watched);
                watched.setAttribute('aria-pressed', String(state.watched));
                watched.setAttribute('aria-label', state.watched ? 'Снять отметку просмотра' : 'Отметить просмотренной');
            }
            const bar = card.querySelector('.episode-progress');
            if (bar) {
                const percent = state.resume && Number(this.currentProgressRecord?.duration) > 0
                    ? Math.min(100, Math.max(0, Number(this.currentProgressRecord.timestamp) / Number(this.currentProgressRecord.duration) * 100)) : 0;
                bar.hidden = !percent;
                bar.setAttribute('aria-valuenow', percent.toFixed(1));
                const fill = bar.querySelector('span');
                if (fill) fill.style.width = `${percent.toFixed(1)}%`;
            }
        }
        const banner = document.querySelector('.season-browser-continue');
        if (banner && season) {
            const markup = this.renderSeasonsContinueBanner(this.selectedMovie, this.currentProgressRecord, this.currentWatchTarget, this.seasonsBrowserSeasons);
            if (banner.innerHTML !== markup) banner.innerHTML = markup;
        }
        this.updateSeriesEpisodeRatingUI();
    }

    updateActiveEpisodePlayingState(selection) {
        this.seasonsBrowserPlayingSelection = selection;
        const matchesPage = selection && (!selection.kinopoiskId || Number(selection.kinopoiskId) === Number(this.selectedMovie?.kinopoiskId));
        if (matchesPage && Number(selection.seasonNumber) === this.seasonsBrowserSeason
            && Number(selection.episodeNumber) !== this.seasonsBrowserEpisode) {
            this.selectSeasonEpisode(Number(selection.episodeNumber), { scroll: false });
        } else this.updateSeasonsBrowserState();
    }

    async refreshSeasonsProgress() {
        const movie = this.selectedMovie;
        if (movie && typeof isSeriesMedia === 'function' && !isSeriesMedia(movie)) {
            // A film has no seasons, only the hero's «Продолжить с …».
            return this.loadFilmResumeState(movie);
        }
        if (!movie || typeof isSeriesMedia !== 'function' || !isSeriesMedia(movie)) return;
        const pageContext = this.capturePageContext(movie);
        if (movie.kinopoiskId) {
            try {
                const [progress, history] = await Promise.all([
                    this.progressService ? this.progressService.getProgress(movie.kinopoiskId) : Promise.resolve(null),
                    this.episodeHistoryService ? this.episodeHistoryService.getHistory(movie.kinopoiskId) : Promise.resolve({})
                ]);
                if (!this.isPageContextCurrent(pageContext)) return;
                this.currentProgressRecord = progress;
                this.currentEpisodeHistory = history || {};
                this.currentWatchTarget = this.resolveWatchTarget(movie, progress);
            } catch (error) {
                if (!this.isPageContextCurrent(pageContext)) return;
                console.warn('[MovieDetails] Failed to refresh seasons progress and history:', error);
            }
        }
        this.updateSeasonsBrowserState();
        this.updateEpisodeChartScrollControls();
        this.patchHeroEpisodeCard(movie);
    }
}

function installMovieDetailsSeasonsBrowser(targetClass) {
    const source = MovieDetailsSeasonsBrowserMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsSeasonsBrowserMethods = MovieDetailsSeasonsBrowserMethods;
global.installMovieDetailsSeasonsBrowser = installMovieDetailsSeasonsBrowser;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsSeasonsBrowserMethods, installMovieDetailsSeasonsBrowser };
}
})(globalThis);
