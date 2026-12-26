/**
 * Seasons on Movie Details: the «Серии» tab (season picker and the list of episodes with
 * their score, rating, watched mark and «Смотреть» in the row), season progress and
 * watched history, and per-episode ratings.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsSeasonsBrowser(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

// Up to this many seasons are segments; more go into a menu with previous/next buttons.
const SEASON_SEGMENTS_MAX = 6;
// A longer season is browsed in ranges, with a field that goes to an episode by number.
const EPISODE_RANGE_MIN = 30;
const EPISODE_RANGE_SIZE = 50;
const EPISODE_RANGE_LARGE_MIN = 1000;
const EPISODE_RANGE_LARGE_SIZE = 100;
// More episodes than this show only those around the current one until asked for the rest.
const EPISODE_WINDOW_MIN = 12;
const EPISODE_WINDOW_BEFORE = 2;
const EPISODE_WINDOW_AFTER = 8;

const EPISODE_ICONS = {
    star: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>',
    play: '<svg data-icon="PLAY" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>',
    watched: '<svg data-icon="WATCHED" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 3H14A3 3 0 0 1 17 6V14A3 3 0 0 1 14 17H6A3 3 0 0 1 3 14V6A3 3 0 0 1 6 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6.6 10.2L9 12.6L13.4 7.6"/></svg>',
    watchedFilled: '<svg data-icon="WATCHED_FILLED" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6 2H14A4 4 0 0 1 18 6V14A4 4 0 0 1 14 18H6A4 4 0 0 1 2 14V6A4 4 0 0 1 6 2ZM5.2 10.2L6.6 8.8L9 11.2L12.6 6.9L14.1 8.3L9 14.1Z"/></svg>',
    close: '<svg data-icon="CLOSE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg>',
    check: '<svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg>',
    search: '<svg data-icon="SEARCH" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 3A6 6 0 1 0 9 15A6 6 0 1 0 9 3Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M9 3L9 15C12.32 15 15 12.31 15 9C15 5.69 12.32 3 9 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M13.6 13.6L17.6 17.6"/></svg>',
    film: '<svg data-icon="FILM" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg>',
    down: '<svg data-icon="CHEVRON_DOWN" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 7.5L10 12.5L15 7.5"/></svg>',
    left: '<svg data-icon="CHEVRON_LEFT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12.5 5L7.5 10L12.5 15"/></svg>',
    right: '<svg data-icon="CHEVRON_RIGHT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7.5 5L12.5 10L7.5 15"/></svg>'
};

class MovieDetailsSeasonsBrowserMethods {
    /** Text under movie_details.episodes.*, with {name} parameters. */
    episodeText(key, params = {}) {
        return this.formatMovieDetailsText(`movie_details.episodes.${key}`, params);
    }

    /** «24 декабря», and the year when it is not this one. */
    formatEpisodeDate(value) {
        return i18n.formatDate(value, { year: 'other' });
    }

    /** «S2E5», or «E232» while only one season is out; an announced season keeps its number. «Спецвыпуск 3» of season 0. */
    getEpisodeCode(seasonNumber, episodeNumber) {
        if (Number(seasonNumber) === 0) return this.formatMovieDetailsText('player.special_number', { episode: episodeNumber });
        const released = this.getReleasedMovie?.()?.seasons;
        const seasons = (released?.length ? released : this.seasonsBrowserSeasons) || [];
        const only = seasons.length === 1 && Number(seasons[0].number) === Number(seasonNumber);
        return only ? `E${episodeNumber}` : `S${seasonNumber}E${episodeNumber}`;
    }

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
        this.updateEpisodeAccessNote();
        this.refreshEpisodeRows();
    }

    getEpisodeRatingControlAccess() {
        if (!this.currentUser) return 'guest';
        if (!this.hasEpisodeRatingAccess()) return 'unlinked';
        if (this.hasEpisodeRatingsPermissionDenied()) return 'unavailable';
        return 'ready';
    }

    /** Why the episodes of this series cannot be rated, above the list; nothing when they can. */
    updateEpisodeAccessNote() {
        const note = document.getElementById('episodeAccessNote');
        if (!note) return;
        const access = this.getEpisodeRatingControlAccess();
        // «guest» lasts only until the sign-in is restored: the page needs an account.
        const key = { unlinked: 'series_episode_tmdb_only_hint', unavailable: 'series_episode_rules_error' }[access];
        note.hidden = !key;
        note.textContent = key ? i18n.get(`movie_details.${key}`) : '';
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

    /** The scale opened inside a row: one press saves the rating. */
    renderEpisodeRatingControl(episode) {
        const season = Number(episode.seasonNumber), number = Number(episode.episodeNumber);
        const score = Number(this.getEpisodeRatingFor(season, number)?.r) || 0;
        const disabled = this.isEpisodeRatingMutationPending ? ' disabled' : '';
        const code = this.getEpisodeCode(season, number);
        return `<div class="episode-rating-control" data-season-number="${season}" data-episode-number="${number}" data-tmdb-episode-id="${Number(episode.tmdbEpisodeId) || 0}">
            <span class="episode-rating-label">${this.escapeHtml(this.episodeText('your_rating', { number }))}</span>
            <div class="episode-rating-scale" role="radiogroup" aria-label="${this.escapeHtml(this.formatMovieDetailsText('movie_details.series_episode_aria', { episode: code }))}">${Array.from({ length: 10 }, (_, index) => {
                const value = index + 1;
                return `<button type="button" class="episode-rating-choice" data-press="lively" data-action="episode-rating-choice" data-rating="${value}" role="radio" aria-label="${this.escapeHtml(this.formatMovieDetailsText('movie_details.series_episode_rate_value_aria', { rating: value }))}" aria-checked="${value === score}" tabindex="${value === (score || 1) ? 0 : -1}"${disabled}>${value}</button>`;
            }).join('')}</div>
            <span class="episode-rating-hint">${this.escapeHtml(this.episodeText('saved_at_once'))}</span>
            ${score
                ? `<button type="button" class="btn btn-ghost btn-sm episode-rating-remove" data-action="episode-rating-remove"${disabled}>${this.escapeHtml(i18n.get('movie_details.series_episode_remove_rating'))}</button>`
                : `<button type="button" class="icon-btn icon-btn--sm episode-rating-close" data-action="close-episode-rating" aria-label="${this.escapeHtml(this.episodeText('close'))}">${EPISODE_ICONS.close}</button>`}
        </div>`;
    }

    previewEpisodeRating(control, value) {
        control?.querySelectorAll('[data-action="episode-rating-choice"]').forEach(button => {
            button.classList.toggle('is-preview', Number(button.dataset.rating) <= value);
        });
    }

    handleEpisodeRatingPointer(event) {
        const choice = event.target?.closest?.('[data-action="episode-rating-choice"]');
        const control = event.target?.closest?.('.episode-rating-control');
        if (!control) return;
        if (event.type === 'mouseover' && choice && !choice.disabled) this.previewEpisodeRating(control, Number(choice.dataset.rating));
        const scale = control.querySelector('.episode-rating-scale');
        if (event.type === 'mouseout' && !scale?.contains(event.relatedTarget)) this.previewEpisodeRating(control, 0);
    }

    /** Arrows move along the scale; Enter or Space rates, so a pass over it saves nothing. */
    handleEpisodeRatingKeydown(event) {
        const control = event.target?.closest?.('.episode-rating-control');
        if (!control) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            this.toggleEpisodeRating(null);
            return;
        }
        const choices = [...control.querySelectorAll('[data-action="episode-rating-choice"]')];
        const index = choices.indexOf(event.target);
        if (index < 0 || event.target.disabled) return;
        const target = { ArrowLeft: Math.max(0, index - 1), ArrowDown: Math.max(0, index - 1), ArrowRight: Math.min(9, index + 1), ArrowUp: Math.min(9, index + 1), Home: 0, End: 9 }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        choices.forEach((button, position) => { button.tabIndex = position === target ? 0 : -1; });
        choices[target]?.focus();
    }

    /** Opens the scale of one episode (and closes any other), or closes it. */
    toggleEpisodeRating(episodeNumber) {
        const view = this.seasonsBrowserView;
        if (!view) return;
        const previous = view.rating;
        view.rating = episodeNumber === null || previous === Number(episodeNumber) ? null : Number(episodeNumber);
        view.bulk = null;
        this.refreshEpisodeRows();
        const row = this.getEpisodeRow(view.rating ?? previous);
        if (view.rating === null) row?.querySelector('[data-action="toggle-episode-rating"]')?.focus();
        else row?.querySelector('.episode-rating-choice[tabindex="0"]')?.focus();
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
        const result = await this.rateEpisodeByNumbers(seasonNumber, episodeNumber, rating, {
            tmdbEpisodeId: Number(control.dataset.tmdbEpisodeId) || null
        });
        const view = this.seasonsBrowserView;
        if (view?.season !== seasonNumber || view.rating !== episodeNumber) return;
        if (result.ok) this.toggleEpisodeRating(null);
        else this.getEpisodeRow(episodeNumber)?.querySelector(`[data-rating="${rating || 1}"]`)?.focus();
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

    /**
     * Without a list of seasons there is no «Серии»: the page falls back to «О сериале», and
     * returns when the list comes after all, unless the viewer is already reading further down.
     * `data-open-tab` marks the tab that the page opened itself.
     */
    setSeasonsTabVisible(visible) {
        const tab = document.querySelector('.tab-btn[data-tab="seasons"]');
        if (!tab) return;
        tab.style.display = visible ? '' : 'none';
        const about = document.querySelector('.tab-btn[data-tab="about"]');
        const [from, to] = visible ? [about, tab] : [tab, about];
        if (!to || !from?.classList.contains('active') || (visible && !(from.dataset.openTab && window.scrollY === 0))) return;
        to.click();
        delete from.dataset.openTab;
        to.dataset.openTab = 'true';
    }

    /** The snapshot remembers it: the next redraw of the same title starts with the tab again. */
    hideEmptySeasonsTab(movieId) {
        const snapshot = this.getRenderEnrichmentSnapshot(movieId);
        if (snapshot) snapshot.seasonsEmpty = true;
        this.setSeasonsTabVisible(false);
    }

    async resolveAndRenderSeasons(movie) {
        if (!movie) return;
        this.bindProgressUpdates(movie);
        const pageContext = this.capturePageContext(movie);
        void this.loadPublicEpisodeStats(movie, pageContext);

        const tabPane = document.getElementById('tab-seasons');
        // Structured seasons win over a scraper fallback still running from a
        // first render of the partial movie (see loadSeasonsFallback).
        const snapshot = this.getRenderEnrichmentSnapshot(movie.kinopoiskId);
        const hasStructuredSeasons = (Array.isArray(movie.seasons) && movie.seasons.length > 0)
            || (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0);
        if (snapshot && hasStructuredSeasons) snapshot.seasonsStructured = true;
        this.settleEpisodeDates(movie);

        // Tier 1: TMDB structured seasons
        if (Array.isArray(movie.seasons) && movie.seasons.length > 0) {
            console.log('[MovieDetails] Seasons source: TMDB_STRUCTURED');
            this.setSeasonsTabVisible(true);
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
                name: this.episodeText('season', { number: s.number }),
                episodeCount: Number(s.episodesCount) || 0,
                airDate: null,
                overview: null,
                posterUrl: null,
                isSpecial: s.number === 0,
                source: 'kp'
            }));
            this.setSeasonsTabVisible(true);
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

            const state = () => JSON.stringify([this.currentProgressRecord, this.currentWatchTarget, this.currentEpisodeHistory]);
            const drawn = state();
            this.currentProgressRecord = progress;
            this.currentEpisodeHistory = history;
            this.currentWatchTarget = this.resolveWatchTarget(movie, progress);
            this.patchHeroEpisodeCard(movie);

            const tabPane = document.getElementById('tab-seasons');
            if (tabPane && seasons) {
                if ((this.seasonsBrowserTouched || state() === drawn) && tabPane.querySelector('#season-browser-panel')) {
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

                this.setSeasonsTabVisible(true);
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
                this.hideEmptySeasonsTab(movieId);
            }
        } catch (e) {
            if (!this.isPageContextCurrent(pageContext)) return;
            if (this.getRenderEnrichmentSnapshot(movieId)?.seasonsStructured) return;
            console.warn('[MovieDetails] Scraper seasons fallback failed (continuing gracefully):', e);
            this.hideEmptySeasonsTab(movieId);
        }
    }

    /**
     * The episode the stored progress leads to: the one in progress, the one after a
     * finished episode, or the finished one again while the next has not come out.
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
        // «7 серия», as a player calls it, says no more than the number.
        const names = [resume || sameEpisode ? null : watchTarget.episodeTitle, episode?.name, episode?.title, episode?.nameRu,
            this.getEpisodeTitle?.(seasonNumber, episodeNumber), resume ? progress.episodeLabel : null];
        return {
            seasonNumber, episodeNumber,
            episodeTitle: names.find(name => name && !this.isBareEpisodeName?.(name)) || null,
            timestamp: resume && Number.isFinite(Number(progress.timestamp)) ? Math.max(0, Number(progress.timestamp)) : 0,
            kind: resume ? 'resume' : watchTarget.reason === 'NEXT_NOT_RELEASED' ? 'rewatch' : 'next',
            upcoming: !resume && watchTarget.reason === 'NEXT_NOT_RELEASED' ? (watchTarget.upcoming || null) : null
        };
    }

    getSeasonsIdentity(movie = this.selectedMovie, tmdbId = movie?.tmdbId) {
        return `${this.pageGeneration || 0}:${movie?.kinopoiskId || ''}:${tmdbId || movie?.externalId?.tmdb || ''}`;
    }

    /**
     * Puts the title's last and next episodes right by the seasons loaded so far (settleEpisodeRefs), so the player's
     * list, the arrows, auto-next and the line under the title count the same episodes as the page's list.
     * @returns {boolean} whether something changed
     */
    settleEpisodeDates(movie = this.selectedMovie) {
        const settle = this.getEpisodeReleaseHelpers?.()?.settleEpisodeRefs;
        if (!movie || !settle || (this.seasonsBrowserIdentity && this.seasonsBrowserIdentity !== this.getSeasonsIdentity(movie))) return false;
        let changed = false;
        for (const [number, season] of this.seasonsBrowserCache || []) {
            const refs = settle(movie, number, season?.episodes);
            if (refs) changed = Boolean(Object.assign(movie, refs));
        }
        return changed;
    }

    /** A season has arrived: what it changes outside its own list. */
    applySeasonDetails(seasonNumber) {
        const movie = this.selectedMovie;
        if (!this.settleEpisodeDates(movie)) {
            this.refreshWatchTargetFromCatalogue(seasonNumber);
            this.patchHeroWatchButtons(movie);
            return;
        }
        if (this.currentWatchTarget) this.currentWatchTarget = this.resolveWatchTarget(movie, this.currentProgressRecord);
        this.patchHeroEpisodeCard(movie);
        this.patchSeriesFacts(movie);
        this.updatePlayerNavigationControls?.();
        if (this.isEpisodePickerOpen) void this.renderEpisodePickerContent();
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

    /**
     * Calculates completion statistics for a single season (Phase 4C & 4D).
     * Excludes future unreleased episodes from denominator.
     * Specials (Season 0) are tracked independently.
     * @param {Object} season 
     * @param {Record<string, { cAt: number, src: string }>} history 
     * @returns {{ completedCount: number, totalReleasedCount: number, totalCount: number, hasFutureEpisodes: boolean, isFullyCompleted: boolean, isSpecial: boolean }}
     */
    getSeasonCompletionStats(season, history = this.currentEpisodeHistory) {
        if (!season) {
            return {
                completedCount: 0,
                totalReleasedCount: 0,
                totalCount: 0,
                hasFutureEpisodes: false,
                isFullyCompleted: false,
                isSpecial: false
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

        return {
            completedCount,
            totalReleasedCount,
            totalCount,
            hasFutureEpisodes,
            isFullyCompleted,
            isSpecial
        };
    }

    /**
     * Handles manual toggle of an episode's watched status (Phase 4C).
     * @param {number} seasonNumber 
     * @param {number} episodeNumber 
     */
    async handleToggleEpisodeWatched(seasonNumber, episodeNumber) {
        if (!this.selectedMovie || !this.episodeHistoryService) return;
        const movieId = this.selectedMovie.kinopoiskId;
        if (!movieId || isNaN(seasonNumber) || isNaN(episodeNumber)) return;

        const epKey = typeof buildEpisodeHistoryKey === 'function'
            ? buildEpisodeHistoryKey(seasonNumber, episodeNumber)
            : `${seasonNumber}:${episodeNumber}`;
        if (!epKey) return;
        // A second press waits for the first; `disabled` would take the keyboard focus away.
        this.episodeWatchedPending ||= new Set();
        const pending = `${movieId}:${epKey}`;
        if (this.episodeWatchedPending.has(pending)) return;
        this.episodeWatchedPending.add(pending);
        const pageContext = this.capturePageContext(this.selectedMovie);

        const isCurrentlyWatched = Boolean(this.currentEpisodeHistory && this.currentEpisodeHistory[epKey]);

        try {
            const history = isCurrentlyWatched
                ? await this.episodeHistoryService.unmarkCompleted(movieId, seasonNumber, episodeNumber)
                : await this.episodeHistoryService.markCompleted(movieId, seasonNumber, episodeNumber, { source: 'MANUAL' });
            if (!this.isPageContextCurrent(pageContext)) return;
            this.currentEpisodeHistory = history;
            this.offerEarlierEpisodes(seasonNumber, isCurrentlyWatched ? null : episodeNumber);
            await this.refreshSeasonsProgress();
        } catch (err) {
            console.warn('[MovieDetails] Failed to toggle watched state:', err);
        } finally {
            this.episodeWatchedPending.delete(pending);
        }
    }

    /** «Отметить и предыдущие?» in the row just marked, when earlier episodes of the season are not. */
    offerEarlierEpisodes(seasonNumber, episodeNumber) {
        const view = this.seasonsBrowserView;
        if (!view) return;
        view.bulk = null;
        if (episodeNumber === null || view.season !== Number(seasonNumber)) return;
        const numbers = (this.seasonsBrowserEpisodes || [])
            .filter(ep => Number(ep.episodeNumber) < Number(episodeNumber) && this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate)
                && !this.currentEpisodeHistory?.[`${seasonNumber}:${ep.episodeNumber}`])
            .map(ep => Number(ep.episodeNumber));
        if (!numbers.length) return;
        view.rating = null;
        view.bulk = { episode: Number(episodeNumber), numbers };
    }

    /** The answer to that offer: marks them all in one write, or only closes it. */
    async handleEarlierEpisodes(accepted, button) {
        const view = this.seasonsBrowserView;
        const bulk = view?.bulk;
        if (!bulk) return;
        const movieId = this.selectedMovie?.kinopoiskId;
        const pageContext = this.capturePageContext(this.selectedMovie);
        if (accepted && movieId && this.episodeHistoryService) {
            if (button) button.disabled = true;
            try {
                const history = await this.episodeHistoryService.markManyCompleted(movieId,
                    bulk.numbers.map(episodeNumber => ({ seasonNumber: view.season, episodeNumber })), { source: 'MANUAL' });
                if (!this.isPageContextCurrent(pageContext)) return;
                this.currentEpisodeHistory = history;
            } catch (error) {
                console.warn('[MovieDetails] Failed to mark the earlier episodes:', error);
                if (button) button.disabled = false;
                if (this.isPageContextCurrent(pageContext)) Utils.showToast(this.episodeText('mark_error'), 'error');
                return;
            }
        }
        view.bulk = null;
        if (accepted) {
            await this.refreshSeasonsProgress();
            // The folded episodes above the window may be watched now: their line says so.
            this.repaintEpisodeList();
        } else this.refreshEpisodeRows();
        this.getEpisodeRow(bulk.episode)?.querySelector('[data-action="toggle-episode-watched"]')?.focus({ preventScroll: true });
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
        const identity = this.getSeasonsIdentity(this.selectedMovie, tmdbId);
        if (this.seasonsBrowserIdentity !== identity) {
            this.seasonsBrowserIdentity = identity;
            this.seasonsBrowserCache = new Map();
            this.seasonsBrowserLoads = new Map();
            this.seasonsBrowserLoadVersions = new Map();
            this.seasonsBrowserRequest = 0;
            this.seasonsBrowserTouched = false;
            this.seasonsBrowserEpisodes = [];
            this.seasonsBrowserView = null;
            this.seasonsBrowserPlayingSelection = undefined;
        }
        this.seasonsBrowserSeasons = seasons.map(season => ({ ...season, number: Number(season.number), episodeCount: Number(season.episodeCount ?? season.episodesCount) || 0 }))
            .sort((a, b) => (a.number === 0 ? Infinity : a.number) - (b.number === 0 ? Infinity : b.number));
        this.seasonsBrowserTmdbId = Number(tmdbId || this.selectedMovie?.externalId?.tmdb) || null;
        const target = this.getDefaultSeasonEpisode(this.seasonsBrowserSeasons, progress, watchTarget, history);
        if (!this.seasonsBrowserTouched || !this.seasonsBrowserSeasons.some(season => season.number === this.seasonsBrowserSeason)) {
            this.seasonsBrowserSeason = target.seasonNumber;
            this.seasonsBrowserView = null;
        }
        this.seasonsBrowserSeasons.forEach(season => {
            if (Array.isArray(season.episodes) && season.episodes.length) this.seasonsBrowserCache.set(season.number, { ...season, episodes: this.normalizeBrowserEpisodes(season.episodes, season.number) });
        });
        const active = this.seasonsBrowserSeasons.find(season => season.number === this.seasonsBrowserSeason);
        const data = this.seasonsBrowserCache.get(this.seasonsBrowserSeason);
        return `<section class="seasons-container">
            <div class="season-bar">${this.renderSeasonPicker(history)}<p class="season-browser-summary" id="season-browser-summary"></p></div>
            <p class="banner episode-access-note" id="episodeAccessNote" hidden></p>
            <div class="episode-ranges" id="season-browser-ranges" hidden></div>
            <div id="season-browser-panel" class="season-browser-panel" role="${this.hasSeasonTabs() ? 'tabpanel' : 'region'}" ${this.getSeasonPanelLabel()}>${data ? this.renderEpisodesList(data.episodes, active?.airDate || data.airDate, { progress, watchTarget, history }) : this.renderSeasonBrowserPlaceholder(active)}</div>
        </section>`;
    }

    hasSeasonTabs() {
        const count = this.seasonsBrowserSeasons?.length || 0;
        return count > 1 && count <= SEASON_SEGMENTS_MAX;
    }

    getSeasonPanelLabel() {
        return this.hasSeasonTabs()
            ? `aria-labelledby="season-browser-tab-${this.seasonsBrowserSeason}"`
            : `aria-label="${this.escapeHtml(this.getSeasonLabel(this.seasonsBrowserSeason))}"`;
    }

    getSeasonLabel(number) {
        return Number(number) === 0 ? this.episodeText('specials') : this.episodeText('season', { number });
    }

    /** How much of a season is watched: «4/6» of the episodes that are out. */
    getSeasonProgressLabel(season, history = this.currentEpisodeHistory) {
        const data = this.seasonsBrowserCache?.get(season.number);
        const stats = this.getSeasonCompletionStats({ ...season, ...(data?.episodes ? { episodes: data.episodes } : {}) }, history);
        return { ...stats, label: stats.totalReleasedCount ? `${Math.min(stats.completedCount, stats.totalReleasedCount)}/${stats.totalReleasedCount}` : '' };
    }

    /** Segments up to six seasons, a menu with previous/next for more, nothing for one. */
    renderSeasonPicker(history = this.currentEpisodeHistory) {
        const seasons = this.seasonsBrowserSeasons || [];
        if (seasons.length < 2) return '';
        if (this.hasSeasonTabs()) {
            return `<div class="segmented segmented--scroll season-browser-tabs" role="tablist" aria-label="${this.escapeHtml(this.episodeText('choose_season'))}">
                ${seasons.map(season => {
                    const selected = season.number === this.seasonsBrowserSeason;
                    return `<button type="button" id="season-browser-tab-${season.number}" class="season-tab" data-action="select-season-pill" data-season-number="${season.number}" role="tab" aria-controls="season-browser-panel" aria-selected="${selected}" tabindex="${selected ? 0 : -1}">${this.escapeHtml(this.getSeasonLabel(season.number))}<span class="season-tab-progress">${this.getSeasonProgressLabel(season, history).label}</span></button>`;
                }).join('')}
            </div>`;
        }
        const index = seasons.findIndex(season => season.number === this.seasonsBrowserSeason);
        const step = (direction, target, label, icon) => `<button type="button" class="icon-btn icon-btn--outline" data-action="step-season" data-direction="${direction}" aria-label="${this.escapeHtml(this.episodeText(label))}"${target ? '' : ' disabled'}>${icon}</button>`;
        const regular = seasons.filter(season => season.number > 0).length;
        return `<div class="season-picker">
            ${step('prev', seasons[index - 1], 'previous_season', EPISODE_ICONS.left)}
            <button type="button" class="btn season-picker__button" popovertarget="seasonMenu">${this.escapeHtml(this.getSeasonLabel(this.seasonsBrowserSeason))}<span class="season-tab-progress">${this.escapeHtml(this.episodeText('of_seasons', { count: regular }))} · ${this.getSeasonProgressLabel(seasons[index] || seasons[0], history).label}</span>${EPISODE_ICONS.down}</button>
            ${step('next', seasons[index + 1], 'next_season', EPISODE_ICONS.right)}
            <div class="popover-surface season-menu" id="seasonMenu" popover aria-label="${this.escapeHtml(this.episodeText('choose_season'))}">
                ${seasons.map(season => {
                    const stats = this.getSeasonProgressLabel(season, history);
                    const mark = stats.isFullyCompleted ? EPISODE_ICONS.check : stats.completedCount ? stats.label : '';
                    return `<button type="button" class="menu-item season-menu__item" data-action="select-season-pill" data-season-number="${season.number}"${season.number === this.seasonsBrowserSeason ? ' aria-current="true"' : ''}>${this.escapeHtml(this.getSeasonLabel(season.number))}<span class="season-tab-progress">${mark}</span></button>`;
                }).join('')}
            </div>
        </div>`;
    }

    /** New progress in the picker: the numbers of the segments, or the menu redrawn while closed. */
    updateSeasonPicker() {
        document.querySelectorAll('.season-tab').forEach(tab => {
            const season = this.seasonsBrowserSeasons?.find(item => item.number === Number(tab.dataset.seasonNumber));
            const label = tab.querySelector('.season-tab-progress');
            if (season && label) label.textContent = this.getSeasonProgressLabel(season).label;
        });
        const picker = document.querySelector('.season-picker');
        const menu = document.getElementById('seasonMenu');
        if (!picker || menu?.matches?.(':popover-open')) return;
        const holder = document.createElement('div');
        holder.innerHTML = this.renderSeasonPicker();
        const next = holder.firstElementChild;
        if (!next || next.innerHTML === picker.innerHTML) return;
        const focused = picker.contains(document.activeElement) ? document.activeElement.dataset?.direction || 'menu' : null;
        // The menu stays the same node: one just closed is still on its way out.
        const nextMenu = next.querySelector('#seasonMenu');
        menu.innerHTML = nextMenu.innerHTML;
        nextMenu.remove();
        for (const part of [...picker.children]) if (part !== menu) part.remove();
        menu.before(...next.children);
        if (focused) (picker.querySelector(`[data-direction="${focused}"]:not(:disabled)`) || picker.querySelector('.season-picker__button'))?.focus();
    }

    stepSeason(direction) {
        const seasons = this.seasonsBrowserSeasons || [];
        const index = seasons.findIndex(season => season.number === this.seasonsBrowserSeason);
        const next = index < 0 ? null : seasons[index + (direction === 'prev' ? -1 : 1)];
        if (next) void this.handleSeasonPillSelect(next.number);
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
        const note = key => `<p class="banner season-empty-notice">${this.escapeHtml(this.episodeText(key))}</p>`;
        if (!this.seasonsBrowserTmdbId) return note('no_tmdb');
        if (!season || season.episodeCount === 0) return note('none_yet');
        return this.renderEpisodeListSkeleton(Math.min(season.episodeCount, 6));
    }

    /** Rows of the height the episodes will take, while they load. */
    renderEpisodeListSkeleton(count = 4) {
        return `<div class="episode-list episode-list--loading" role="status" aria-label="${this.escapeHtml(this.episodeText('loading'))}">${Array.from({ length: Math.max(1, count) }, () => `
            <div class="episode-row" aria-hidden="true"><span class="episode-row__number"></span><div class="episode-row__still"><div class="md-skeleton episode-row__frame"></div></div><div class="episode-row__text"><span class="md-skeleton md-skeleton-bar"></span><span class="md-skeleton md-skeleton-bar md-skeleton-bar--short"></span></div></div>`).join('')}</div>`;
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
            this.resetEpisodeView(data.episodes, { episodeNumber: options.episodeNumber ?? null });
            panel.innerHTML = this.renderEpisodesList(data.episodes, this.seasonsBrowserAirDate);
            this.updateSeasonsBrowserState();
            if (options.episodeNumber != null) this.scrollToEpisode(options.episodeNumber);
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
            this.applySeasonDetails(season.number);
            if (isCurrent()) {
                if (data.episodes.length) paint(data);
                else panel.innerHTML = `<p class="banner season-empty-notice">${this.escapeHtml(this.episodeText('no_info'))}</p>`;
            }
        } catch {
            if (isCurrent()) panel.innerHTML = `<div class="error-state empty-state--sm season-error-box" role="alert"><p class="empty-state-text">${this.escapeHtml(this.episodeText('load_error'))}</p><button type="button" class="btn empty-state-btn" data-action="retry-season" data-retry data-season-number="${season.number}">${this.escapeHtml(this.episodeText('retry'))}</button></div>`;
        } finally {
            if (identity === this.seasonsBrowserIdentity && this.seasonsBrowserLoads.get(season.number) === load) this.seasonsBrowserLoads.delete(season.number);
            if (isCurrent()) panel.removeAttribute('aria-busy');
        }
    }

    async handleSeasonPillSelect(seasonNumber, options = {}) {
        if (!this.seasonsBrowserSeasons?.some(season => season.number === Number(seasonNumber))) return;
        this.seasonsBrowserTouched = true;
        this.seasonsBrowserSeason = Number(seasonNumber);
        this.seasonsBrowserEpisodes = [];
        this.seasonsBrowserView = null;
        document.getElementById('seasonMenu')?.hidePopover?.();
        document.querySelectorAll('.season-tab').forEach(tab => {
            const selected = Number(tab.dataset.seasonNumber) === this.seasonsBrowserSeason;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            if (selected) tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        });
        this.updateSeasonPicker();
        this.updateSeasonSummary();
        const ranges = document.getElementById('season-browser-ranges');
        // Emptied too: the next season's field has its own last number.
        if (ranges) {
            ranges.hidden = true;
            ranges.replaceChildren();
        }
        const panel = document.getElementById('season-browser-panel');
        if (this.hasSeasonTabs()) panel?.setAttribute('aria-labelledby', `season-browser-tab-${this.seasonsBrowserSeason}`);
        else panel?.setAttribute('aria-label', this.getSeasonLabel(this.seasonsBrowserSeason));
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

    /** «★ 8,5 в среднем · 12 тыс. оценок · премьера 12 ноября», beside the season picker. */
    getEpisodeSeasonSummary(episodes, stats, seasonNumber) {
        const season = this.seasonsBrowserSeasons?.find(item => item.number === seasonNumber);
        const out = episodes.filter(ep => this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate)).length;
        const premiere = this.formatEpisodeDate(season?.airDate || episodes[0]?.airDate);
        const parts = stats.average === null
            ? [this.escapeHtml(this.countLabel(out, 'episode'))]
            : [`<b>★ ${Utils.formatDecimal(stats.average)}</b> ${this.escapeHtml(this.episodeText('on_average'))}`,
                this.escapeHtml(i18n.plural('movie_card.votes', stats.votes, true))];
        if (premiere) parts.push(this.escapeHtml(this.episodeText('premiere', { date: premiere })));
        return parts.join(' · ');
    }

    updateSeasonSummary() {
        const summary = document.getElementById('season-browser-summary');
        if (!summary) return;
        const episodes = this.seasonsBrowserEpisodes || [];
        summary.innerHTML = episodes.length
            ? this.getEpisodeSeasonSummary(episodes, this.getSeasonEpisodeChartStats(episodes, this.seasonsBrowserAirDate), this.seasonsBrowserSeason)
            : '';
    }

    refreshEpisodeCommunityUI() {
        if (!this.seasonsBrowserEpisodes?.length) return;
        this.updateSeasonSummary();
        this.refreshEpisodeRows();
    }

    /** Where a score stands between the season's worst and best episode, 8–100. */
    getEpisodeScoreShare(rating, stats) {
        if (stats.minRating === null || stats.maxRating === null) return 0;
        if (stats.minRating === stats.maxRating) return 100;
        const lowest = stats.minRating - 0.3;
        return Math.round(Math.max(8, Math.min(100, (rating - lowest) / (stats.maxRating - lowest) * 100)));
    }

    getEpisodeRangeSize(count) {
        if (count <= EPISODE_RANGE_MIN) return 0;
        return count > EPISODE_RANGE_LARGE_MIN ? EPISODE_RANGE_LARGE_SIZE : EPISODE_RANGE_SIZE;
    }

    /** The season's current episode (playing, in progress or next to watch), or the first one not watched; -1 when all are. */
    getEpisodeAnchorIndex(episodes) {
        const season = Number(episodes[0]?.seasonNumber);
        const current = this.getCurrentEpisodeNumber(season);
        const index = current === null ? -1 : episodes.findIndex(ep => Number(ep.episodeNumber) === current);
        if (index >= 0) return index;
        return episodes.findIndex(ep => this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate)
            && !this.currentEpisodeHistory?.[`${season}:${ep.episodeNumber}`]);
    }

    getCurrentEpisodeNumber(seasonNumber) {
        const playing = this.seasonsBrowserPlayingSelection !== undefined ? this.seasonsBrowserPlayingSelection : this.playbackController?.currentSelection;
        if (playing && Number(playing.seasonNumber) === seasonNumber
            && (!playing.kinopoiskId || Number(playing.kinopoiskId) === Number(this.selectedMovie?.kinopoiskId))) return Number(playing.episodeNumber);
        const action = this.getContinueWatchingAction();
        return action && action.kind !== 'rewatch' && action.seasonNumber === seasonNumber ? action.episodeNumber : null;
    }

    /**
     * Which rows are on screen: the range of a long season, and in it the rows around the
     * asked or the current episode. Kept while progress changes, so a tick never moves the
     * row under the pointer; a new season, range or number makes a new view.
     */
    resetEpisodeView(episodes, { episodeNumber = null, rangeStart = null } = {}) {
        const count = episodes.length;
        const size = this.getEpisodeRangeSize(count);
        const asked = episodeNumber === null ? -1 : episodes.findIndex(ep => Number(ep.episodeNumber) === Number(episodeNumber));
        const anchor = asked >= 0 ? asked : this.getEpisodeAnchorIndex(episodes);
        const start = rangeStart ?? (size ? Math.floor(Math.max(0, anchor) / size) * size : 0);
        const end = size ? Math.min(start + size, count) : count;
        const view = { season: Number(episodes[0]?.seasonNumber), size, start, end, from: start, to: end, watched: false, future: false,
            hit: asked >= 0 ? Number(episodeNumber) : null, rating: null, bulk: null };
        if (count > EPISODE_WINDOW_MIN) {
            const slice = episodes.slice(start, end);
            const released = slice.filter(ep => this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate));
            let centre = anchor >= start && anchor < end ? anchor : -1;
            if (centre < 0) {
                const unseen = slice.findIndex(ep => released.includes(ep) && !this.currentEpisodeHistory?.[`${view.season}:${ep.episodeNumber}`]);
                if (unseen >= 0) centre = start + unseen;
            }
            if (centre < 0 && released.length) view.watched = true;
            else if (centre >= 0) {
                view.from = Math.max(start, centre - EPISODE_WINDOW_BEFORE);
                view.to = Math.min(end, centre + EPISODE_WINDOW_AFTER);
                // One row is not worth a button.
                if (view.from - start < 2) view.from = start;
                if (end - view.to < 2) view.to = end;
            }
        }
        this.seasonsBrowserView = view;
        return view;
    }

    renderEpisodesList(episodes, seasonAirDate = this.seasonsBrowserAirDate, { progress = this.currentProgressRecord, watchTarget = this.currentWatchTarget, history = this.currentEpisodeHistory } = {}) {
        if (!Array.isArray(episodes) || !episodes.length) return '';
        this.seasonsBrowserEpisodes = episodes;
        this.seasonsBrowserAirDate = seasonAirDate;
        this.currentProgressRecord = progress;
        this.currentWatchTarget = watchTarget;
        this.currentEpisodeHistory = history;
        const view = this.seasonsBrowserView?.season === Number(episodes[0].seasonNumber) && this.seasonsBrowserView.end <= episodes.length
            ? this.seasonsBrowserView : this.resetEpisodeView(episodes);
        const stats = this.getSeasonEpisodeChartStats(episodes, seasonAirDate);
        this.episodeRowMarkup = new Map();
        const number = index => Number(episodes[index].episodeNumber);
        const row = index => {
            const html = this.renderEpisodeRow(episodes[index], stats);
            this.episodeRowMarkup.set(number(index), html);
            return html;
        };
        const gap = (text, expand) => `<div class="episode-gap" role="listitem"><span>${this.escapeHtml(text)}</span>${expand ? `<button type="button" class="btn btn-ghost btn-sm" data-action="expand-episodes" data-expand="${expand}">${this.escapeHtml(this.episodeText('show'))}</button>` : ''}</div>`;

        // Episodes still to come close the list; everything before them is out.
        let firstFuture = view.end;
        while (firstFuture > view.start && !this.isEpisodeReleasedForRating(episodes[firstFuture - 1], seasonAirDate)) firstFuture -= 1;
        const rows = [];
        if (view.watched) rows.push(gap(this.episodeText('range_watched', { from: number(view.start), to: number(firstFuture - 1) }), 'watched'));
        else if (view.from > view.start) {
            const seen = episodes.slice(view.start, view.from).every(ep => history?.[`${view.season}:${ep.episodeNumber}`]);
            rows.push(gap(this.episodeText(seen ? 'range_watched' : 'range', { from: number(view.start), to: number(view.from - 1) }), 'before'));
        }
        const last = view.watched ? view.start : Math.min(view.to, firstFuture);
        for (let index = view.from; index < last; index += 1) rows.push(row(index));
        const future = view.end - firstFuture;
        const upcoming = (key, count) => {
            const label = this.countLabel(count, 'episode');
            const date = this.formatEpisodeDate(episodes[view.end - 1].airDate);
            if (!date) return `${label} — ${this.episodeText('soon')}`;
            const one = new Intl.PluralRules(i18n?.currentLocale || 'ru').select(count) === 'one';
            return this.episodeText(one ? `${key}_one` : key, { count: label, date });
        };
        if (!view.watched && last < firstFuture) {
            // One line for all that is left: «Ещё 6 серий — до №18 · 4 серии выйдут до 24 декабря».
            rows.push(gap([this.episodeText('more', { count: this.countLabel(firstFuture - last, 'episode'), to: number(firstFuture - 1) }),
                future > 0 ? upcoming('also_later', future) : ''].filter(Boolean).join(' · '), 'after'));
        } else if (future > 0) {
            rows.push(row(firstFuture));
            if (future <= 2 || view.future) for (let index = firstFuture + 1; index < view.end; index += 1) rows.push(row(index));
            else rows.push(gap(upcoming('later', future - 1), 'future'));
        }
        return `<div class="episode-list" role="list" aria-label="${this.escapeHtml(this.episodeText('list'))}">${rows.join('')}</div>`;
    }

    /** The ranges of a long season and the field that goes to an episode by its number. */
    renderEpisodeRanges() {
        const host = document.getElementById('season-browser-ranges');
        if (!host) return;
        const episodes = this.seasonsBrowserEpisodes || [];
        const view = this.seasonsBrowserView;
        if (!view?.size || !episodes.length) {
            host.hidden = true;
            host.replaceChildren();
            return;
        }
        const segments = [];
        for (let start = 0; start < episodes.length; start += view.size) {
            const slice = episodes.slice(start, start + view.size);
            const released = slice.filter(ep => this.isEpisodeReleasedForRating(ep, this.seasonsBrowserAirDate));
            const seen = released.filter(ep => this.currentEpisodeHistory?.[`${view.season}:${ep.episodeNumber}`]).length;
            const mark = !released.length ? this.episodeText('soon') : seen === released.length ? '✓' : seen ? `${seen}/${released.length}` : '';
            segments.push(`<button type="button" aria-pressed="${start === view.start}" data-action="select-episode-range" data-range="${start}">${slice[0].episodeNumber}–${slice.at(-1).episodeNumber}${mark ? `<span class="season-tab-progress">${this.escapeHtml(mark)}</span>` : ''}</button>`);
        }
        const html = segments.join('');
        const list = host.querySelector('.segmented');
        host.hidden = false;
        if (list) {
            if (list.innerHTML !== html) {
                const focused = list.contains(document.activeElement) ? document.activeElement.dataset.range : null;
                list.innerHTML = html;
                if (focused !== null) list.querySelector(`[data-range="${focused}"]`)?.focus();
            }
            return;
        }
        const first = Number(episodes[0].episodeNumber), last = Number(episodes.at(-1).episodeNumber);
        host.innerHTML = `<div class="segmented episode-ranges__list" role="group" aria-label="${this.escapeHtml(this.episodeText('ranges', { count: view.size }))}">${html}</div>
            <label class="field-box field-box--sm episode-jump">${EPISODE_ICONS.search}<input type="text" inputmode="numeric" autocomplete="off" id="episodeJump" placeholder="${this.escapeHtml(this.episodeText('jump'))}" aria-label="${this.escapeHtml(this.episodeText('jump_aria', { from: first, to: last }))}"></label>`;
    }

    /** Draws the list again for the current view; `refreshEpisodeRows` is enough for new progress. */
    repaintEpisodeList() {
        const panel = document.getElementById('season-browser-panel');
        if (!panel || !this.seasonsBrowserEpisodes?.length) return;
        panel.innerHTML = this.renderEpisodesList(this.seasonsBrowserEpisodes, this.seasonsBrowserAirDate);
        this.renderEpisodeRanges();
    }

    selectEpisodeRange(start) {
        if (!this.seasonsBrowserEpisodes?.length) return;
        this.seasonsBrowserTouched = true;
        this.resetEpisodeView(this.seasonsBrowserEpisodes, { rangeStart: Number(start) || 0 });
        this.repaintEpisodeList();
    }

    expandEpisodes(part) {
        const view = this.seasonsBrowserView;
        if (!view) return;
        const rows = () => [...document.querySelectorAll('#season-browser-panel .episode-row')];
        const shown = new Set(rows().map(row => row.dataset.episodeNumber));
        if (part === 'watched') view.watched = false;
        if (part === 'before') view.from = view.start;
        if (part === 'after') view.to = view.end;
        if (part === 'future') view.future = true;
        this.seasonsBrowserTouched = true;
        this.repaintEpisodeList();
        // The button that was pressed is gone: the focus goes on from the first row it opened.
        // An episode that is not out yet has no buttons, so its row takes the focus itself.
        const opened = rows().find(row => !shown.has(row.dataset.episodeNumber));
        const target = opened?.querySelector('button') || opened;
        if (target && target === opened) opened.tabIndex = -1;
        target?.focus({ preventScroll: true });
    }

    /** Brings an episode of the season on screen; asked for by its number, its row is marked. */
    selectSeasonEpisode(episodeNumber, { scroll = true, mark = true } = {}) {
        const episodes = this.seasonsBrowserEpisodes || [];
        const index = episodes.findIndex(ep => Number(ep.episodeNumber) === Number(episodeNumber));
        if (index < 0) return;
        this.seasonsBrowserTouched = true;
        const view = this.seasonsBrowserView;
        const visible = view && !view.watched && index >= view.from && index < view.to && this.getEpisodeRow(episodeNumber);
        if (!visible) this.resetEpisodeView(episodes, { episodeNumber: Number(episodeNumber) });
        this.seasonsBrowserView.hit = mark ? Number(episodeNumber) : null;
        if (visible) this.refreshEpisodeRows();
        else this.repaintEpisodeList();
        if (scroll) this.scrollToEpisode(episodeNumber);
    }

    /** The number typed into «№ серии», or the nearest one the season has. */
    jumpToEpisode(value) {
        const episodes = this.seasonsBrowserEpisodes || [];
        const wanted = Math.round(Number(value));
        if (!episodes.length || !Number.isFinite(wanted) || wanted < 1) return;
        const nearest = episodes.reduce((best, ep) => Math.abs(ep.episodeNumber - wanted) < Math.abs(best.episodeNumber - wanted) ? ep : best);
        this.selectSeasonEpisode(nearest.episodeNumber);
    }

    getEpisodeRow(episodeNumber) {
        return document.querySelector(`#season-browser-panel .episode-row[data-episode-number="${Number(episodeNumber)}"]`);
    }

    scrollToEpisode(episodeNumber) {
        const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        this.getEpisodeRow(episodeNumber)?.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' });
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

    /** «Выйдет 24 декабря» for an announced episode, «Серия ещё не вышла» without a date. */
    getUpcomingEpisodeLabel(ep) {
        const date = this.formatEpisodeDate(ep?.airDate);
        return date ? this.episodeText('airs', { date }) : this.episodeText('not_out');
    }

    renderEpisodeRow(ep, stats = this.getSeasonEpisodeChartStats(this.seasonsBrowserEpisodes || [], this.seasonsBrowserAirDate)) {
        const state = this.getBrowserEpisodeState(ep);
        const view = this.seasonsBrowserView || {};
        const season = Number(ep.seasonNumber), episode = Number(ep.episodeNumber);
        const code = this.getEpisodeCode(season, episode);
        const title = ep.name || this.episodeText('untitled', { number: episode });
        const progress = this.currentProgressRecord;
        const timestamp = state.resume ? Number(progress?.timestamp) || 0 : 0;
        const percent = state.resume && Number(progress?.duration) > 0 ? Math.min(100, Math.max(0, timestamp / Number(progress.duration) * 100)) : 0;
        const current = state.released && (state.resume || state.playing || this.getCurrentEpisodeNumber(season) === episode);
        const target = `data-season-number="${season}" data-episode-number="${episode}"`;
        const tags = [
            state.playing ? `<span class="tag">${this.escapeHtml(this.episodeText('playing'))}</span>` : '',
            state.resume && !state.playing ? `<span class="tag">${this.escapeHtml(timestamp > 0 ? this.episodeText('resume_at', { time: this.formatResumeTime(timestamp) }) : i18n.get('movie_details.continue_action'))}</span>` : '',
            state.released ? '' : `<span class="tag tag--warning">${this.escapeHtml(this.getUpcomingEpisodeLabel(ep))}</span>`
        ].join('');
        const meta = [code, state.released ? this.formatEpisodeDate(ep.airDate) : '',
            Number(ep.runtime) > 0 ? i18n.get('movie_details.episode_runtime').replace('{minutes}', Number(ep.runtime)) : ''].filter(Boolean).join(' · ');
        const score = state.released ? this.getPublicEpisodeScore(ep) : null;
        const canRate = state.released && this.getEpisodeRatingControlAccess() === 'ready';
        const rating = view.rating === episode && canRate;
        const playLabel = state.playing || state.resume ? i18n.get('movie_details.continue_action') : i18n.get('movie_details.watch_action');
        const watchedLabel = this.episodeText(state.watched ? 'unmark' : 'mark');
        return `<div class="episode-row${current ? ' is-current' : ''}${state.released ? '' : ' is-upcoming'}${view.hit === episode ? ' is-hit' : ''}" role="listitem" ${target}>
            <span class="episode-row__number">${episode}</span>
            <div class="episode-row__still"><div class="episode-row__frame${ep.stillUrl ? '' : ' is-missing'}" data-still="${this.escapeHtml(ep.stillUrl || '')}">${ep.stillUrl ? `<img src="${this.escapeHtml(Utils.pictureAt(ep.stillUrl, 126))}" alt="" loading="lazy" decoding="async" data-episode-still>` : ''}${EPISODE_ICONS.film}</div>${percent ? `<span class="episode-progress" role="progressbar" aria-label="${this.escapeHtml(this.episodeText('progress'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent.toFixed(1)}"><span style="width:${percent.toFixed(1)}%"></span></span>` : ''}</div>
            <div class="episode-row__text"><p class="episode-row__title"><span class="episode-title">${this.escapeHtml(title)}</span>${tags}</p><p class="episode-row__meta">${this.escapeHtml(meta)}</p>${ep.overview ? `<p class="episode-overview">${this.escapeHtml(ep.overview)}</p>` : ''}</div>
            <div class="episode-row__score">${!state.released ? '' : score
                ? `<span class="episode-community-score"><b>★ ${Utils.formatDecimal(score.avg)}</b><span>${this.escapeHtml(this.formatVotes(score.count))}</span></span><span class="episode-score-meter" aria-hidden="true"><span style="width:${this.getEpisodeScoreShare(score.avg, stats)}%"></span></span>`
                : `<span class="episode-community-score"><span>${this.escapeHtml(this.episodeText('no_ratings'))}</span></span>`}</div>
            <div class="episode-row__rate">${!canRate ? '' : `<button type="button" class="btn btn-sm ${state.rated ? 'is-rated' : 'btn-ghost'} episode-rate-btn" data-press="lively" data-action="toggle-episode-rating" ${target} aria-expanded="${rating}" aria-label="${this.escapeHtml(state.rated ? this.episodeText('rated_aria', { episode: code, rating: state.rated }) : this.formatMovieDetailsText('movie_details.series_episode_aria', { episode: code }))}">${EPISODE_ICONS.star}<span class="episode-user-rating-badge">${this.escapeHtml(state.rated ? this.episodeText('rated', { rating: state.rated }) : this.episodeText('rate'))}</span></button>`}</div>
            <div class="episode-row__actions">${!state.released ? '' : `<button type="button" class="icon-btn icon-btn--sm episode-watched-btn" data-action="toggle-episode-watched" ${target} aria-pressed="${state.watched}" aria-label="${this.escapeHtml(watchedLabel)}" title="${this.escapeHtml(watchedLabel)}">${state.watched ? EPISODE_ICONS.watchedFilled : EPISODE_ICONS.watched}</button>
                <button type="button" class="btn btn-sm${current ? ' btn-primary' : ''} episode-play-btn" data-action="play-episode" ${target} data-timestamp="${timestamp}" aria-label="${this.escapeHtml(`${playLabel} ${code}`)}">${EPISODE_ICONS.play}<span class="episode-play-btn__label">${this.escapeHtml(playLabel)}</span></button>`}</div>
            ${rating ? this.renderEpisodeRatingControl(ep) : ''}
            ${view.bulk?.episode === episode ? this.renderEarlierEpisodesOffer(view.bulk) : ''}</div>`;
    }

    renderEarlierEpisodesOffer({ numbers }) {
        const range = numbers.length === 1 ? String(numbers[0]) : `${numbers[0]}–${numbers.at(-1)}`;
        const text = this.escapeHtml(this.episodeText('bulk_question', { count: this.countLabel(numbers.length, 'episode') }))
            .replace('{range}', `<b>${range}</b>`);
        return `<div class="episode-bulk" role="group" aria-label="${this.escapeHtml(this.episodeText('bulk_label'))}"><span>${text}</span>
            <span class="episode-bulk__actions"><button type="button" class="btn btn-primary btn-sm" data-action="mark-earlier-episodes">${this.escapeHtml(this.episodeText('bulk_all'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="skip-earlier-episodes">${this.escapeHtml(this.episodeText('bulk_only'))}</button></span></div>`;
    }

    /** Puts new progress, marks and ratings into the rows on screen; only the changed ones are replaced, stills and focus stay. */
    refreshEpisodeRows() {
        const episodes = this.seasonsBrowserEpisodes || [];
        if (!episodes.length) return;
        const stats = this.getSeasonEpisodeChartStats(episodes, this.seasonsBrowserAirDate);
        this.episodeRowMarkup ||= new Map();
        document.querySelectorAll('#season-browser-panel .episode-row').forEach(row => {
            const number = Number(row.dataset.episodeNumber);
            const ep = episodes.find(item => Number(item.episodeNumber) === number);
            if (!ep) return;
            const html = this.renderEpisodeRow(ep, stats);
            if (this.episodeRowMarkup.get(number) === html) return;
            this.episodeRowMarkup.set(number, html);
            const holder = document.createElement('div');
            holder.innerHTML = html;
            const next = holder.firstElementChild;
            const frame = row.querySelector('.episode-row__frame');
            const nextFrame = next.querySelector('.episode-row__frame');
            if (frame && nextFrame && frame.dataset.still === nextFrame.dataset.still) nextFrame.replaceWith(frame);
            const focused = row.contains(document.activeElement) ? document.activeElement : null;
            row.replaceWith(next);
            if (!focused) return;
            const { action, rating } = focused.dataset;
            next.querySelector(`[data-action="${action}"]${rating ? `[data-rating="${rating}"]` : ''}`)?.focus({ preventScroll: true });
        });
    }

    /** «Просмотрено 14 из 16 вышедших серий» under the watch button; specials are not counted. */
    updateSeriesProgress() {
        const box = document.getElementById('seriesProgress');
        if (!box) return;
        const total = (this.seasonsBrowserSeasons || []).filter(season => season.number > 0).reduce((sum, season) => {
            const stats = this.getSeasonProgressLabel(season);
            return { seen: sum.seen + Math.min(stats.completedCount, stats.totalReleasedCount), out: sum.out + stats.totalReleasedCount };
        }, { seen: 0, out: 0 });
        box.hidden = !total.seen;
        if (!total.seen) return;
        box.querySelector('.series-progress__text').innerHTML = this.escapeHtml(this.episodeText('total'))
            .replace('{progress}', `<b>${this.escapeHtml(this.episodeText('total_progress', { seen: total.seen, out: total.out }))}</b>`);
        box.querySelector('.series-progress__bar > span').style.width = `${Math.round(total.seen / total.out * 100)}%`;
    }

    handleSeasonsBrowserKeydown(event) {
        if (event.target?.id === 'episodeJump') {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.jumpToEpisode(event.target.value);
            }
            return;
        }
        const tab = event.target?.closest?.('.season-tab');
        if (!tab) return;
        const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
        const index = tabs.indexOf(tab);
        const next = { ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(tabs.length - 1, index + 1), Home: 0, End: tabs.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        tabs[next]?.focus();
        if (tabs[next]) void this.handleSeasonPillSelect(Number(tabs[next].dataset.seasonNumber));
    }

    updateSeasonsBrowserState() {
        this.updateSeasonPicker();
        this.updateSeasonSummary();
        this.renderEpisodeRanges();
        this.updateSeriesEpisodeRatingUI();
        this.updateSeriesProgress();
    }

    updateActiveEpisodePlayingState(selection) {
        this.seasonsBrowserPlayingSelection = selection;
        const matchesPage = selection && (!selection.kinopoiskId || Number(selection.kinopoiskId) === Number(this.selectedMovie?.kinopoiskId));
        if (matchesPage && Number(selection.seasonNumber) === this.seasonsBrowserSeason && !this.getEpisodeRow(selection.episodeNumber)) {
            this.selectSeasonEpisode(Number(selection.episodeNumber), { scroll: false, mark: false });
        }
        this.updateSeasonsBrowserState();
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
