/**
 * Episode navigation in the player: previous/next arrows, the episode picker popover
 * (seasons, ranges, search) and episode requests from the player frame.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsEpisodeNavigation(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

// Episode picker: long seasons are browsed in ranges and searchable by number.
const PICKER_EPISODE_RANGE_SIZE = 100;
// A last range shorter than this joins the one before it.
const PICKER_EPISODE_RANGE_MIN_TAIL = 25;
// The search by number comes with the ranges: a season that fits one list needs none.
const PICKER_EPISODE_SEARCH_MIN_COUNT = PICKER_EPISODE_RANGE_SIZE + PICKER_EPISODE_RANGE_MIN_TAIL - 1;

/** A text of the player's group in the page's language. */
const say = (key, fallback, params = {}) =>
    (typeof window !== 'undefined' && window.PlayerLocale?.t?.(key, params, fallback)) || fallback;

/** «Серия 5», «Эпизод 5» and a playlist's «5 серия SD/FullHD» say no more than the number. */
const isBareName = name => /^(?:(?:эпизод|серия|episode)\s*\d+|\d+\s*(?:эпизод|серия|episode)(?:\s.*)?)$/i.test(name);

const pickerNote = (text, color = 'var(--theme-text-muted)') =>
    `<div style="padding: 12px; font-size: 12px; color: ${color}; text-align: center;">${text}</div>`;

class MovieDetailsEpisodeNavigationMethods {
    /**
     * The episode before or after `selection`, from what is out (PlaybackSelection's
     * shared resolveAdjacentEpisode): announced episodes and seasons never count. An
     * active native source that numbers the seasons itself replaces the catalogue's
     * lengths with its own, so its arrows never ask for an episode it does not have
     * (S1E25 of a 24-episode season).
     */
    resolveAdjacentEpisode(movie, selection, direction, options = {}) {
        if (!movie || !selection || !direction) return null;
        const shared = this.getEpisodeReleaseHelpers();
        if (!shared?.resolveAdjacentEpisode) return null;
        const currentSeasonNum = Number(selection.seasonNumber);
        const now = options.now || new Date();
        movie = this.getReleasedMovie(movie, now);
        const providerLayout = this.getActiveProviderEpisodeLayout?.();
        if (providerLayout && typeof this.applyProviderEpisodeLayout === 'function') {
            movie = this.applyProviderEpisodeLayout(movie, {
                pickerSeasons: this.currentSeasonvarPlaybackState?.seasons || this.playerRegistry?.seasonvar?.renderOptions?.seasons || []
            });
            if (providerLayout.episodeCounts[currentSeasonNum] != null) options = { ...options, loadedEpisodes: null };
        }
        const adjacent = shared.resolveAdjacentEpisode(movie, selection, direction, {
            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep),
            ...options,
            now
        });
        if (adjacent && (!adjacent.episodeTitle || isBareName(adjacent.episodeTitle))) {
            adjacent.episodeTitle = this.getEpisodeTitle(adjacent.seasonNumber, adjacent.episodeNumber) || null;
        }
        return adjacent;
    }

    /** The episode's own name as the page's lists have it, '' where the source counts its episodes in its own way. */
    getEpisodeTitle(seasonNumber, episodeNumber) {
        const season = Number(seasonNumber);
        const catalogue = this.selectedMovie?.seasons?.find?.(item => Number(item?.number ?? item?.seasonNumber ?? item?.season_number) === season);
        const episodes = this.seasonsBrowserCache?.get?.(season)?.episodes || catalogue?.episodes || [];
        const sourceCount = this.getActiveProviderEpisodeLayout?.()?.episodeCounts?.[season];
        if (sourceCount != null && sourceCount !== episodes.length) return '';
        const episode = episodes.find(item => Number(item?.episodeNumber ?? item?.episode_number ?? item?.number) === Number(episodeNumber));
        const name = String(episode?.nameRu || episode?.name || '').trim();
        return isBareName(name) ? '' : name;
    }

    isBareEpisodeName(name) {
        return isBareName(name);
    }

    /** PlaybackSelection's shared episode helpers (a page global, or the window's copy). */
    getEpisodeReleaseHelpers() {
        const scope = typeof window !== 'undefined' ? window : globalThis;
        const release = scope.EpisodeRelease || globalThis.EpisodeRelease || null;
        const adjacent = (typeof resolveAdjacentEpisode === 'function' && resolveAdjacentEpisode)
            || scope.resolveAdjacentEpisode || globalThis.resolveAdjacentEpisode || null;
        if (!release && !adjacent) return null;
        return { ...(release || {}), resolveAdjacentEpisode: adjacent };
    }

    /**
     * The title with only the seasons and episodes that are out
     * (EpisodeRelease.getReleasedSeasons): the source of every count, list, arrow and
     * «next episode» of the page. The stored movie keeps the full catalogue, so an
     * episode appears by itself on the day it airs. Cached per seasons array and day.
     */
    getReleasedMovie(movie = this.selectedMovie, now = new Date()) {
        if (!movie || !Array.isArray(movie.seasons) || movie.seasons.length === 0) return movie;
        const helpers = this.getEpisodeReleaseHelpers();
        if (!helpers?.getReleasedSeasons) return movie;
        const day = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
        const cache = this.releasedSeasonsCache;
        if (cache && cache.seasons === movie.seasons && cache.day === day
            && cache.lastEpisode === movie.lastEpisode && cache.nextEpisode === movie.nextEpisode) {
            return cache.released === movie.seasons ? movie : { ...movie, seasons: cache.released };
        }
        const released = helpers.getReleasedSeasons(movie.seasons, { lastEpisode: movie.lastEpisode, nextEpisode: movie.nextEpisode, now });
        this.releasedSeasonsCache = { seasons: movie.seasons, day, lastEpisode: movie.lastEpisode, nextEpisode: movie.nextEpisode, released };
        return released === movie.seasons ? movie : { ...movie, seasons: released };
    }

    updatePlayerNavigationControls() {
        const navControls = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerNavControls')
            : (this.elements?.playerNavControls || null);
        const prevBtn = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerPrevEpisodeBtn')
            : (this.elements?.playerPrevEpisodeBtn || null);
        const nextBtn = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerNextEpisodeBtn')
            : (this.elements?.playerNextEpisodeBtn || null);
        const episodesListBtn = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);

        const hideEpisodePickerButton = () => {
            if (!episodesListBtn) return;
            episodesListBtn.style.display = 'none';
            episodesListBtn.setAttribute('aria-expanded', 'false');
            episodesListBtn.classList.remove('active');
        };

        if (!navControls) return;

        const movie = this.selectedMovie;
        if (!movie || this.broadcastLock) {
            navControls.style.display = 'none';
            hideEpisodePickerButton();
            this.publishPlayerEpisodeNavigation({ enabled: false });
            return;
        }

        const isSeries = Boolean(movie.isSeries || (movie.type && ['tv-series', 'mini-series', 'animated-series', 'tv'].includes(movie.type)));
        const selection = this.playbackController?.getSelection();
        const navigationPending = Boolean(this.playerEpisodeNavigationPending);

        const activeProviderId = this.playbackController?.getActiveProvider() || this.activePlayerId;
        const activeAdapter = activeProviderId
            ? (this.playbackController?.getAdapter(activeProviderId) || this.providerAdapters?.[activeProviderId])
            : null;
        const activeIframe = this.elements.videoContainer?.querySelector?.('iframe[data-player-source-active="true"]')
            || this.elements.videoContainer?.querySelector?.('iframe');
        const activeIframeUrl = activeIframe?.src || activeIframe?.getAttribute?.('src') || null;
        const providerMarkedUnavailable = Boolean(activeProviderId && this.unavailableProviderIds?.has(activeProviderId));
        const nativeBridgeSourceAvailable = activeProviderId !== 'kinogo'
            || !activeAdapter
            || typeof activeAdapter.supportsNativeBridgeSource !== 'function'
            || activeAdapter.supportsNativeBridgeSource(activeIframeUrl);
        console.info('[ExFsBridgeTrace] navigation capability', {
            activeProviderId,
            activePlayerId: this.activePlayerId,
            adapterId: activeAdapter?.id || null,
            activeIframeUrl,
            providerMarkedUnavailable,
            nativeBridgeSourceAvailable,
            selection,
            selectionMode: typeof activeAdapter?.getSelectionMode === 'function'
                ? activeAdapter.getSelectionMode()
                : null,
            supportsEpisodePicker: typeof activeAdapter?.supportsEpisodePicker === 'function'
                ? activeAdapter.supportsEpisodePicker()
                : null,
            iframeCount: this.elements.videoContainer?.querySelectorAll?.('iframe')?.length || 0
        });
        this._canonicalPickerSyncTimers?.forEach(timer => clearTimeout(timer));
        this._canonicalPickerSyncTimers = [];
        // Canonical picker mode forces the provider's episode arrows on, so it
        // must stay off for films.
        if (isSeries && activeAdapter && ['exfs', 'kinogo', 'collaps', 'alloha'].includes(activeProviderId) && nativeBridgeSourceAvailable && !providerMarkedUnavailable) {

            const dispatchCanonicalPickerMode = () => {
                const iframes = Array.from(this.elements.videoContainer?.querySelectorAll?.('iframe') || []);
                const selectionContext = this.playbackController?.getSelectionContext?.() || {
                    selection,
                    selectionVersion: null
                };
                console.info('[ExFsBridgeTrace] canonical picker dispatch', {
                    provider: activeProviderId,
                    iframeCount: iframes.length,
                    frames: iframes.map((iframe, index) => ({
                        index,
                        src: iframe.src || iframe.getAttribute?.('src') || null,
                        readyState: iframe.contentDocument?.readyState || 'cross-origin',
                        hasContentWindow: Boolean(iframe.contentWindow)
                    }))
                });
                iframes.forEach((iframe, index) => {
                    const enableCanonicalPicker = () => {
                        try {
                            this.postToPlayerFrame(iframe, {
                                type: 'SET_CANONICAL_PICKER_MODE',
                                enabled: true,
                                providerId: activeProviderId,
                                seasonNumber: selectionContext.selection?.seasonNumber ?? null,
                                episodeNumber: selectionContext.selection?.episodeNumber ?? null,
                                selectionVersion: selectionContext.selectionVersion ?? null
                            });
                            console.info('[ExFsBridgeTrace] canonical picker message sent', {
                                provider: activeProviderId,
                                iframeIndex: index,
                                src: iframe.src || iframe.getAttribute?.('src') || null
                            });
                        } catch {
                            console.warn('[ExFsBridgeTrace] canonical picker message failed', {
                                provider: activeProviderId,
                                iframeIndex: index,
                                src: iframe.src || iframe.getAttribute?.('src') || null
                            });
                            // Cross-origin postMessage is intentionally best-effort.
                        }
                    };
                    enableCanonicalPicker();
                    iframe.addEventListener?.('load', enableCanonicalPicker, { once: true });
                });
            };

            // The provider iframe is often inserted after the first navigation
            // render. Query the container again on each retry instead of
            // capturing an empty iframe list from the initial render.
            dispatchCanonicalPickerMode();
            [250, 750, 1500, 3000].forEach(delay => {
                this._canonicalPickerSyncTimers.push(
                    setTimeout(dispatchCanonicalPickerMode, delay)
                );
            });
        }
        const supportsPrevNext = activeAdapter && typeof activeAdapter.supportsPrevNext === 'function'
            ? !providerMarkedUnavailable && nativeBridgeSourceAvailable && activeAdapter.supportsPrevNext() && (typeof activeAdapter.canHandle !== 'function' || activeAdapter.canHandle(selection))
            : false;
        const supportsPicker = (activeAdapter && typeof activeAdapter.supportsEpisodePicker === 'function')
            ? !providerMarkedUnavailable && nativeBridgeSourceAvailable && activeAdapter.supportsEpisodePicker() && (typeof activeAdapter.canHandle !== 'function' || activeAdapter.canHandle(selection))
            : ((activeAdapter && typeof activeAdapter.supportsDirectSeasonEpisode === 'function')
                ? !providerMarkedUnavailable && nativeBridgeSourceAvailable && activeAdapter.supportsDirectSeasonEpisode() && (typeof activeAdapter.canHandle !== 'function' || activeAdapter.canHandle(selection))
                : false);

        console.info('[ExFsBridgeTrace] navigation visibility decision', {
            provider: activeProviderId,
            isSeries,
            hasSelection: Boolean(selection),
            supportsPrevNext,
            supportsPicker,
            showNavigation: isSeries
                && Boolean(selection)
                && selection.seasonNumber != null
                && selection.episodeNumber != null
                && (supportsPrevNext || supportsPicker)
        });

        if (!isSeries || !selection || selection.seasonNumber == null || selection.episodeNumber == null
            || (!supportsPrevNext && !supportsPicker)) {
            navControls.style.display = 'none';
            hideEpisodePickerButton();
            // A film served in parts («Москва слезам не верит» as two episodes) is switched
            // inside its frame: the frame opens the first part and shows its own arrows.
            this.publishPlayerEpisodeNavigation(!isSeries && selection?.mediaType === 'movie' ? { enabled: false, film: true } : { enabled: false });
            return;
        }

        navControls.style.display = 'flex';
        if (prevBtn) prevBtn.style.display = supportsPrevNext ? '' : 'none';
        if (nextBtn) nextBtn.style.display = supportsPrevNext ? '' : 'none';

        const loadedEpisodes = this.currentEpisodes || null;
        const loadedSeasonNumber = this.selectedSeasonNumber || null;

        const prevAdjacent = this.resolveAdjacentEpisode(movie, selection, 'previous', {
            loadedEpisodes,
            loadedSeasonNumber,
            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep)
        });

        const nextAdjacent = this.resolveAdjacentEpisode(movie, selection, 'next', {
            loadedEpisodes,
            loadedSeasonNumber,
            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep)
        });

        const nameArrow = (button, adjacent, action, missing) => {
            if (!button) return;
            button.disabled = !adjacent || navigationPending;
            button.title = adjacent
                ? `${action}\n${window.PlayerLocale.episodeName(adjacent.seasonNumber, adjacent.episodeNumber, adjacent.episodeTitle)}` : missing;
            button.setAttribute('aria-label', button.title);
        };
        nameArrow(prevBtn, prevAdjacent, say('previous_episode', 'Предыдущая серия'), say('no_previous_episode', 'Предыдущая серия недоступна'));
        nameArrow(nextBtn, nextAdjacent, say('next_episode', 'Следующая серия'), say('no_next_episode', 'Следующая серия недоступна'));

        this.publishPlayerEpisodeNavigation({
            enabled: supportsPrevNext,
            hasPrevious: Boolean(prevAdjacent) && !navigationPending,
            hasNext: Boolean(nextAdjacent) && !navigationPending,
            // The player's own «Серии» (and E) open this page's list.
            picker: Boolean(isSeries && supportsPicker && episodesListBtn)
        });

        if (episodesListBtn) {
            if (isSeries && supportsPicker) {
                episodesListBtn.style.display = 'inline-flex';
                episodesListBtn.setAttribute('aria-expanded', String(Boolean(this.isEpisodePickerOpen)));
                if (this.isEpisodePickerOpen) {
                    episodesListBtn.classList.add('active');
                } else {
                    episodesListBtn.classList.remove('active');
                }
            } else {
                episodesListBtn.style.display = 'none';
            }
        }
    }

    /**
     * Gives the player's own controls the header arrows' state, so the arrows in its
     * bottom bar match them: hidden for a film or a source that cannot change the
     * episode, and the one with nothing behind it disabled. Parser videos play in this
     * page, where player-cleaner listens to the page itself; provider frames get it as
     * a message, and a frame that loads later asks for it (PLAYER_EPISODE_NAVIGATION_REQUEST).
     */
    publishPlayerEpisodeNavigation(state = this.playerEpisodeNavigation, { force = false } = {}) {
        if (!state) return;
        const message = {
            type: 'PLAYER_EPISODE_NAVIGATION_STATE',
            enabled: state.enabled === true,
            hasPrevious: state.enabled === true && state.hasPrevious === true,
            hasNext: state.enabled === true && state.hasNext === true,
            picker: state.picker === true
        };
        if (state.enabled !== true && state.film === true) message.film = true;
        const key = `${message.enabled}:${message.hasPrevious}:${message.hasNext}:${message.film === true}:${message.picker}`;
        if (!force && key === this.playerEpisodeNavigationKey) return;
        this.playerEpisodeNavigation = message;
        this.playerEpisodeNavigationKey = key;
        const frames = this.elements?.videoContainer?.querySelectorAll?.('iframe') || [];
        Array.from(frames).forEach(frame => this.postToPlayerFrame(frame, message));
        if (typeof window !== 'undefined' && typeof window.postMessage === 'function' && window.location?.origin) {
            try { window.postMessage(message, window.location.origin); } catch { /* the page is closing */ }
        }
    }

    toggleEpisodePicker(forceState) {
        const targetState = typeof forceState === 'boolean' ? forceState : !this.isEpisodePickerOpen;
        if (targetState) {
            this.openEpisodePicker();
        } else {
            this.closeEpisodePicker();
        }
    }

    openEpisodePicker() {
        const popover = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodePickerPopover')
            : (this.elements?.playerEpisodePickerPopover || null);
        const listBtn = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);
        if (!popover) return;

        this.isEpisodePickerOpen = true;
        popover.style.display = 'flex';
        if (listBtn) {
            listBtn.setAttribute('aria-expanded', 'true');
            listBtn.classList.add('active');
        }

        const selection = this.playbackController?.getSelection();
        this.pickerBrowsingSeasonNumber = selection?.seasonNumber ?? this.selectedSeasonNumber ?? 1;
        this.renderEpisodePickerContent();
    }

    closeEpisodePicker() {
        const popover = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodePickerPopover')
            : (this.elements?.playerEpisodePickerPopover || null);
        const listBtn = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);
        if (popover) {
            popover.style.display = 'none';
        }
        if (listBtn) {
            listBtn.setAttribute('aria-expanded', 'false');
            listBtn.classList.remove('active');
        }
        this.isEpisodePickerOpen = false;
    }

    async renderEpisodePickerContent() {
        const seasonsSection = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('pickerSeasonsSection')
            : (this.elements?.pickerSeasonsSection || null);
        const seasonsList = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('pickerSeasonsList')
            : (this.elements?.pickerSeasonsList || null);
        const episodesList = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('pickerEpisodesList')
            : (this.elements?.pickerEpisodesList || null);
        if (!episodesList) return;
        // «Кинозал»: the list is headed by the series' name.
        const seriesTitle = typeof document !== 'undefined' && typeof document.getElementById === 'function'
            ? document.getElementById('pickerSeriesTitle') : null;
        if (seriesTitle && this.selectedMovie) seriesTitle.textContent = Utils.filmTitles(this.selectedMovie).title || say('episodes', 'Серии');
        void this.syncPickerAutoNextSwitch?.();

        const selection = this.playbackController?.getSelection();
        const activePlayingSeason = selection?.seasonNumber ?? 1;
        // Announced seasons and episodes are not offered: only what is out (getReleasedMovie).
        const catalogueSeasons = this.getReleasedMovie(this.selectedMovie)?.seasons || [];
        const activePlayingEpisode = selection?.episodeNumber || 1;
        const browsingSeason = Number(this.pickerBrowsingSeasonNumber ?? activePlayingSeason);
        const seasonvarEntry = this.playerRegistry?.seasonvar;
        const seasonvarRegistrySeasons = seasonvarEntry?.renderOptions?.seasons || [];
        const normalizePickerSeason = (season, index = 0) => {
            const seasonNumber = Number(
                season?.seasonNumber
                ?? season?.season_number
                ?? season?.number
                ?? index + 1
            );
            const episodeCount = Number(
                season?.episodeCount
                ?? season?.episode_count
                ?? season?.episodes_count
                ?? season?.episodesCount
                ?? season?.episodes?.length
                ?? 0
            );
            return {
                ...season,
                seasonNumber,
                episodeCount,
                url: season?.url || null
            };
        };
        const rawSeasonvarSeasons = this.currentSeasonvarPlaybackState?.seasons?.length
            ? this.currentSeasonvarPlaybackState.seasons
            : seasonvarRegistrySeasons;
        const seasonvarSeasons = rawSeasonvarSeasons.map(normalizePickerSeason);
        const loadedSeasonNumber = Number(seasonvarEntry?.sourcesSeasonNumber);
        const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
        const useLoadedEpisodeSources = String(activeProvider || '').toLowerCase() === 'seasonvar';

        console.info('[SeasonPickerTrace] Picker season normalization', {
            activeProvider,
            browsingSeason,
            source: this.currentSeasonvarPlaybackState?.seasons?.length
                ? 'playback-state'
                : seasonvarRegistrySeasons.length
                    ? 'seasonvar-registry'
                    : 'movie-metadata',
            seasons: seasonvarSeasons.map(season => ({
                seasonNumber: season.seasonNumber,
                episodeCount: season.episodeCount,
                hasUrl: Boolean(season.url),
                name: season.name
            }))
        });

        // 1. Render Seasons
        // A native source that has shown its own seasons is listed as it numbers them.
        const providerLayout = this.getActiveProviderEpisodeLayout?.() || null;
        let seasons = [];
        if (providerLayout) {
            seasons = providerLayout.seasons.map(seasonNumber => ({ seasonNumber, url: null }));
        } else if (seasonvarSeasons.length) {
            seasons = seasonvarSeasons;
        } else if (
            catalogueSeasons.length
            && !seasonvarSeasons.some(s => Number(s.seasonNumber) === Number(browsingSeason) && s.url)
        ) {
            // Season 0 (specials) only from torrents: no online source has it (refuseSpecialOnline).
            const firstSeason = this.playbackController?.getAdapter?.(activeProvider)?.supportsSpecials?.() ? 0 : 1;
            seasons = catalogueSeasons
                .map(s => Number(s.number ?? s.seasonNumber ?? s.season_number))
                .filter((seasonNumber, index, list) => Number.isInteger(seasonNumber) && seasonNumber >= firstSeason
                    && list.indexOf(seasonNumber) === index)
                .map(seasonNumber => ({ seasonNumber, url: null }));
        }

        if (seasonsList && seasonsSection) {
            if (seasons.length > 1) {
                seasonsSection.style.display = 'flex';
                // «Кинозал»: beside the series' name, more than three seasons go by their numbers.
                const short = seasons.length > 3 && Boolean(seasonsList.closest?.('.cinema'));
                seasonsList.innerHTML = seasons.map(s => {
                    const isSelected = Number(s.seasonNumber) === browsingSeason;
                    const name = this.getSeasonLabel(s.seasonNumber);
                    const label = short ? (Number(s.seasonNumber) === 0 ? say('specials_short', 'Спец.') : String(s.seasonNumber)) : name;
                    const named = short ? ` aria-label="${this.escapeHtml(name)}" title="${this.escapeHtml(name)}"` : '';
                    return `<button type="button" class="picker-season-btn ${isSelected ? 'active' : ''}" data-season-number="${this.escapeHtml(s.seasonNumber)}" data-season-url="${this.escapeHtml(s.url || '')}" aria-pressed="${isSelected}"${named}>${this.escapeHtml(label)}</button>`;
                }).join('');

                // Many seasons are one scrolled row: the chosen one is brought to its middle.
                this.bindPickerStripWheel(seasonsList);
                this.revealPickerStripItem(seasonsList.querySelector('.picker-season-btn.active'), seasonsList);

                seasonsList.querySelectorAll('.picker-season-btn').forEach(btn => {
                    btn.addEventListener('click', async (e) => {
                        e.stopPropagation();
                        const sNum = Number(btn.getAttribute('data-season-number'));
                        const sUrl = btn.getAttribute('data-season-url');
                        await this.onPickerSeasonClick(sNum, sUrl);
                    });
                });
            } else {
                seasonsSection.style.display = 'none';
            }
        }

        // 2. Render Episodes for browsingSeason
        let episodes = [];
        const providerSeasonLength = Number(providerLayout?.episodeCounts?.[browsingSeason]) || 0;
        if (providerSeasonLength > 0) {
            const known = this.selectedMovie?.seasons?.find?.(s => Number(s.number ?? s.seasonNumber ?? s.season_number) === browsingSeason);
            const titled = known?.episodes?.length === providerSeasonLength ? known.episodes : null;
            episodes = Array.from({ length: providerSeasonLength }, (_, i) => ({
                episodeNumber: i + 1,
                name: titled?.[i]?.nameRu || titled?.[i]?.name || '',
                url: null
            }));
        } else if (browsingSeason === (this.currentSeasonvarPlaybackState?.activeSeasonNumber || activePlayingSeason) && this.currentSeasonvarPlaybackState?.episodes?.length) {
            episodes = this.currentSeasonvarPlaybackState.episodes;
        } else if (useLoadedEpisodeSources
            && this.currentEpisodes?.length
            && loadedSeasonNumber === Number(browsingSeason)) {
            episodes = this.currentEpisodes.map((ep, i) => ({
                episodeNumber: ep.episodeNumber || i + 1,
                name: ep.nameRu || ep.name || '',
                url: null
            }));
        } else if (
            catalogueSeasons.length
            && !seasonvarSeasons.some(s => Number(s.seasonNumber) === Number(browsingSeason) && s.url)
        ) {
            const matchedSeason = catalogueSeasons.find(s => Number(s.number ?? s.seasonNumber ?? s.season_number) === browsingSeason);
            if (matchedSeason) {
                if (matchedSeason.episodes?.length) {
                    episodes = matchedSeason.episodes.map((ep, i) => ({
                        episodeNumber: ep.episodeNumber || ep.number || i + 1,
                        name: ep.nameRu || ep.name || '',
                        url: null
                    }));
                } else if (matchedSeason.episodeCount > 0) {
                    episodes = Array.from({ length: matchedSeason.episodeCount }, (_, i) => ({ episodeNumber: i + 1, url: null }));
                }
            }
        }

        if (!episodes.length && !useLoadedEpisodeSources) {
            const providerSeason = seasonvarSeasons.find(
                season => season.seasonNumber === browsingSeason
            );
            if (providerSeason?.episodeCount > 0) {
                episodes = Array.from({ length: providerSeason.episodeCount }, (_, i) => ({ episodeNumber: i + 1, url: null }));
                console.info('[SeasonPickerTrace] Provider-independent episode fallback', {
                    activeProvider,
                    browsingSeason,
                    episodeCount: providerSeason.episodeCount,
                    source: 'seasonvar-metadata'
                });
            }
        }

        // Providers that number episodes themselves (AnimeGo) supply the list
        // when the catalog has none, plus filler marks for the picker.
        const providerEpisodes = await this.loadProviderSeasonEpisodes?.(browsingSeason) || null;
        if (Number(this.pickerBrowsingSeasonNumber ?? activePlayingSeason) !== browsingSeason) return;
        if (!episodes.length && providerEpisodes?.length) {
            episodes = providerEpisodes.map(ep => ({ episodeNumber: ep.episodeNumber, url: null }));
        }

        if (episodes.length > 0) {
            console.groupCollapsed?.('[SeasonPickerTrace] Render episode list');
            console.log('[SeasonPickerTrace] Context', {
                browsingSeason,
                activePlayingSeason,
                activePlayingEpisode,
                pickerBrowsingSeasonNumber: this.pickerBrowsingSeasonNumber,
                canonicalSelection: this.playbackController?.getSelection(),
                stateSeason: this.currentSeasonvarPlaybackState?.activeSeasonNumber,
                stateEpisodeCount: this.currentSeasonvarPlaybackState?.episodes?.length || 0,
                registrySeason: seasonvarEntry?.sourcesSeasonNumber,
                registryEpisodeCount: seasonvarEntry?.sources?.length || 0,
                selectedSeasonNumber: this.selectedSeasonNumber,
                episodeCount: episodes.length,
                episodeNumbers: episodes.map(ep => ep.episodeNumber)
            });
            console.groupEnd?.();
            this.renderPickerEpisodeButtons(episodes, activePlayingSeason, activePlayingEpisode, browsingSeason);
        } else {
            // Need to fetch season playlist on demand
            const targetSeasonObj = seasonvarSeasons.find(s => Number(s.seasonNumber) === Number(browsingSeason));
            const seasonvarParser = this.parserRegistry?.get?.('seasonvar')
                || (typeof SeasonvarParser !== 'undefined' ? new SeasonvarParser() : null);
            if (targetSeasonObj?.url && seasonvarParser) {
                episodesList.innerHTML = pickerNote(this.episodeText('loading'));
                try {
                    const seriesInfo = await seasonvarParser.getSeriesInfo(targetSeasonObj.url);
                    if (this.pickerBrowsingSeasonNumber === browsingSeason && seriesInfo?.episodes) {
                        const extractEp = (ep) => (seasonvarParser.extractEpisodeNumber
                            ? seasonvarParser.extractEpisodeNumber(ep)
                            : (typeof SeasonvarParser !== 'undefined' && SeasonvarParser.extractEpisodeNumber
                                ? SeasonvarParser.extractEpisodeNumber(ep)
                                : null));
                        const fetchedEps = seriesInfo.episodes.map(ep => ({
                            name: ep.title,
                            episodeNumber: extractEp(ep),
                            url: ep.url
                        }));
                        this.renderPickerEpisodeButtons(fetchedEps, activePlayingSeason, activePlayingEpisode, browsingSeason);
                    }
                } catch (err) {
                    console.error('[MovieDetails] Failed to load season episodes for picker:', err);
                    episodesList.innerHTML = pickerNote(this.episodeText('load_error'), '#ef4444');
                }
            } else {
                episodesList.innerHTML = pickerNote(this.episodeText('no_info'));
            }
        }
    }

    renderPickerEpisodeButtons(episodes, activePlayingSeason, activePlayingEpisode, browsingSeason, { focus = true } = {}) {
        const byId = id => ((typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById(id)
            : (this.elements?.[id] || null));
        const episodesList = byId('pickerEpisodesList');
        if (!episodesList) return;

        const list = Array.isArray(episodes) ? episodes : [];
        this.pickerEpisodeContext = { episodes: list, activePlayingSeason, activePlayingEpisode, browsingSeason };
        const isPlayingSeason = browsingSeason === activePlayingSeason;

        // Long seasons (AnimeGo's 500-episode titles) are browsed in ranges.
        const ranges = this.buildPickerEpisodeRanges(list);
        let rangeIndex = 0;
        if (ranges.length > 1) {
            const stored = this.pickerEpisodeRange;
            if (stored?.seasonNumber === browsingSeason && stored.index < ranges.length) {
                rangeIndex = stored.index;
            } else if (isPlayingSeason) {
                const playingRange = ranges.findIndex(range => range.episodes.some(ep => ep.episodeNumber === activePlayingEpisode));
                if (playingRange >= 0) rangeIndex = playingRange;
            }
            this.pickerEpisodeRange = { seasonNumber: browsingSeason, index: rangeIndex };
        }
        const visibleEpisodes = ranges.length > 1 ? ranges[rangeIndex].episodes : list;
        this.renderPickerEpisodeRanges(ranges, rangeIndex, byId('pickerEpisodeRanges'));
        this.updatePickerEpisodeHeader(list, isPlayingSeason ? activePlayingEpisode : null, byId);

        const escape = value => String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        const fillerEpisodes = this.getProviderFillerEpisodes?.(browsingSeason) || null;
        const history = this.currentEpisodeHistory || {};
        // «Кинозал»: one row per episode, a frame, its name, length and date; only the episode
        // playing now has a progress bar (progress is kept for the current episode only).
        const rows = Boolean(episodesList.closest?.('.cinema'));
        episodesList.classList?.toggle?.('player-episode-picker__episodes--rows', rows);
        const details = rows ? this.getPickerSeasonDetails?.(browsingSeason) : null;
        const detailOf = this.buildPickerDetailLookup(details?.episodes, list);
        const progress = this.currentProgressRecord;
        if (rows) {
            episodesList.innerHTML = visibleEpisodes.map(ep => {
                const detail = detailOf(ep.episodeNumber);
                const isPlaying = isPlayingSeason && (ep.episodeNumber === activePlayingEpisode);
                const isFiller = Boolean(fillerEpisodes?.has(Number(ep.episodeNumber)));
                const isWatched = Boolean(history[`${browsingSeason}:${ep.episodeNumber}`]);
                const name = [detail?.name, ep.name].find(text => text && !isBareName(text)) || '';
                const still = detail?.stillUrl || '';
                const meta = [this.formatDurationLabel(detail?.runtime), this.formatEpisodeDate(detail?.airDate)].filter(Boolean).join(' · ');
                // A frame often saves no length: the episode's own runtime stands in for it.
                const length = Number(progress?.duration) > 0 ? Number(progress.duration) : Number(detail?.runtime) * 60;
                const position = isPlaying && Number(progress?.season) === Number(browsingSeason) && Number(progress?.episode) === Number(ep.episodeNumber)
                    && length > 0 ? Math.min(100, Math.max(0, Number(progress.timestamp) / length * 100)) : 0;
                const tag = isPlaying ? `<span class="picker-episode-row__tag picker-episode-row__tag--now">${say('episode_now', 'Сейчас')}</span>`
                    : isWatched ? `<span class="picker-episode-row__tag"><svg data-icon="CHECK" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg>${say('episode_watched', 'Просмотрено')}</span>`
                        : isFiller ? `<span class="picker-episode-row__tag">${say('episode_filler', 'Филлер')}</span>` : '';
                const classes = ['picker-episode-btn', 'picker-episode-row', isPlaying ? 'picker-episode-btn--active' : '',
                    isFiller ? 'picker-episode-btn--filler' : '', isWatched ? 'picker-episode-btn--watched' : ''].filter(Boolean).join(' ');
                return `<button type="button" class="${classes}" data-season-number="${browsingSeason}" data-episode-number="${escape(ep.episodeNumber)}" aria-current="${isPlaying ? 'true' : 'false'}">`
                    + `<span class="picker-episode-row__still">${still ? `<img src="${escape(Utils.pictureAt(still, 126))}" alt="" loading="lazy" decoding="async">` : `<span>${escape(ep.episodeNumber)}</span>`}`
                    + `${position ? `<span class="picker-episode-row__bar" aria-hidden="true"><i style="width:${position.toFixed(1)}%"></i></span>` : ''}</span>`
                    + `<span class="picker-episode-row__text"><b>${escape(name ? `${ep.episodeNumber}. ${name}` : this.episodeText('untitled', { number: ep.episodeNumber }))}</b>${meta ? `<small>${escape(meta)}</small>` : ''}</span>`
                    + `${tag}</button>`;
            }).join('');
        } else episodesList.innerHTML = visibleEpisodes.map(ep => {
            const isPlaying = isPlayingSeason && (ep.episodeNumber === activePlayingEpisode);
            const isFiller = Boolean(fillerEpisodes?.has(Number(ep.episodeNumber)));
            const isWatched = Boolean(history[`${browsingSeason}:${ep.episodeNumber}`]);
            const notes = [isFiller ? 'филлер' : null, isWatched ? 'просмотрена' : null].filter(Boolean);
            const title = `${ep.name || `${ep.episodeNumber} серия`}${notes.length ? ` · ${notes.join(', ')}` : ''}`;
            const labelAttr = notes.length ? ` aria-label="Серия ${escape(ep.episodeNumber)}, ${notes.join(', ')}"` : '';
            const classes = [
                'picker-episode-btn',
                isPlaying ? 'picker-episode-btn--active' : '',
                isFiller ? 'picker-episode-btn--filler' : '',
                isWatched ? 'picker-episode-btn--watched' : ''
            ].filter(Boolean).join(' ');
            const fillerBadge = isFiller ? '<span class="picker-episode-btn__filler" aria-hidden="true">F</span>' : '';
            const watchedBadge = isWatched
                ? '<span class="picker-episode-btn__watched" aria-hidden="true"><svg data-icon="CHECK" aria-hidden="true" width="12" height="12" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg></span>'
                : '';
            return `<button type="button" class="${classes}" data-season-number="${browsingSeason}" data-episode-number="${escape(ep.episodeNumber)}" aria-current="${isPlaying ? 'true' : 'false'}" title="${escape(title)}"${labelAttr}>${escape(ep.episodeNumber)}${fillerBadge}${watchedBadge}</button>`;
        }).join('');

        episodesList.querySelectorAll('.picker-episode-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const seasonNum = Number(btn.getAttribute('data-season-number'));
                const epNum = Number(btn.getAttribute('data-episode-number'));
                await this.onPickerEpisodeClick(epNum, seasonNum);
            });
        });

        if (!focus) return;
        // Focus currently playing or first episode
        const activeBtn = episodesList.querySelector('.picker-episode-btn--active') || episodesList.querySelector('.picker-episode-btn');
        if (activeBtn) {
            try { activeBtn.focus(); } catch { /* ignore */ }
        }
    }

    /**
     * A season's catalogue details (frames, air dates, lengths) for the episode rows: what the
     * seasons tab already loaded, else one TMDB request whose answer repaints the open list.
     * @returns {object|null}
     */
    getPickerSeasonDetails(seasonNumber) {
        const number = Number(seasonNumber);
        const cached = this.seasonsBrowserCache?.get?.(number);
        if (cached) return cached;
        const tmdbId = Number(this.seasonsBrowserTmdbId || this.selectedMovie?.externalId?.tmdb) || null;
        if (!tmdbId || !Number.isFinite(number)) return null;
        this.pickerSeasonLoads ||= new Map();
        if (this.pickerSeasonLoads.has(`${tmdbId}:${number}`)) return null;
        const tmdb = typeof firebaseManager !== 'undefined' && firebaseManager.getTMDBService
            ? firebaseManager.getTMDBService() : (this.tmdbService || (typeof TMDBService !== 'undefined' ? new TMDBService() : null));
        if (!tmdb?.getSeasonDetails) return null;
        const key = `${tmdbId}:${number}`;
        const load = Promise.resolve(tmdb.getSeasonDetails(tmdbId, number)).then(raw => {
            // An empty answer is not kept: the next opening of the list asks again.
            if (!raw?.episodes?.length) {
                this.pickerSeasonLoads?.delete(key);
                return;
            }
            this.seasonsBrowserCache ||= new Map();
            const episodes = typeof this.normalizeBrowserEpisodes === 'function'
                ? this.normalizeBrowserEpisodes(raw.episodes, number) : raw.episodes;
            if (!this.seasonsBrowserCache.has(number)) this.seasonsBrowserCache.set(number, { ...raw, episodes });
            this.applySeasonDetails?.(number);
            const context = this.pickerEpisodeContext;
            if (this.isEpisodePickerOpen && context && Number(context.browsingSeason) === number) {
                this.renderPickerEpisodeButtons(context.episodes, context.activePlayingSeason, context.activePlayingEpisode, context.browsingSeason, { focus: false });
            }
        }).catch(() => {
            // The rows stay without frames until the list is opened again.
            this.pickerSeasonLoads?.delete(key);
        });
        this.pickerSeasonLoads.set(key, load);
        return null;
    }

    /**
     * Finds an episode's catalogue details (frame, length, date) by its number in the season.
     * Some TMDB titles number a season's episodes on from the previous ones (One Piece: season 8
     * starts at 196), while the list counts from 1: when no number matches, the catalogue's
     * numbers are read shifted by the difference of the first ones.
     * @returns {(number: number) => object|null}
     */
    buildPickerDetailLookup(detailEpisodes, listEpisodes) {
        const byNumber = new Map();
        (Array.isArray(detailEpisodes) ? detailEpisodes : []).forEach(item => {
            const number = Number(item?.episodeNumber);
            if (Number.isFinite(number) && !byNumber.has(number)) byNumber.set(number, item);
        });
        if (!byNumber.size) return () => null;
        const listNumbers = (Array.isArray(listEpisodes) ? listEpisodes : [])
            .map(ep => Number(ep?.episodeNumber)).filter(Number.isFinite);
        let offset = 0;
        if (listNumbers.length && !listNumbers.some(number => byNumber.has(number))) {
            offset = Math.min(...byNumber.keys()) - Math.min(...listNumbers);
        }
        return number => byNumber.get(Number(number) + offset) || null;
    }

    /**
     * Split a season into ranges of PICKER_EPISODE_RANGE_SIZE episodes.
     * @param {Array<{episodeNumber: number}>} episodes
     * @returns {Array<{label: string, episodes: Array}>}
     */
    buildPickerEpisodeRanges(episodes) {
        const list = Array.isArray(episodes) ? episodes : [];
        // A short tail joins the range before it: 101 episodes are one list, not «1–100» and «101–101».
        const tail = list.length % PICKER_EPISODE_RANGE_SIZE;
        const count = Math.max(1, Math.floor(list.length / PICKER_EPISODE_RANGE_SIZE)
            + (tail >= PICKER_EPISODE_RANGE_MIN_TAIL ? 1 : 0));
        if (count <= 1) return [{ label: '', episodes: list }];
        const ranges = [];
        for (let index = 0; index < count; index += 1) {
            const start = index * PICKER_EPISODE_RANGE_SIZE;
            const chunk = index === count - 1 ? list.slice(start) : list.slice(start, start + PICKER_EPISODE_RANGE_SIZE);
            ranges.push({ label: `${chunk[0].episodeNumber}–${chunk[chunk.length - 1].episodeNumber}`, episodes: chunk });
        }
        return ranges;
    }

    renderPickerEpisodeRanges(ranges, activeIndex, container) {
        if (!container) return;
        if (!Array.isArray(ranges) || ranges.length <= 1) {
            container.hidden = true;
            container.innerHTML = '';
            return;
        }
        container.hidden = false;
        container.innerHTML = ranges.map((range, index) => {
            const isActive = index === activeIndex;
            return `<button type="button" class="picker-range-btn${isActive ? ' picker-range-btn--active' : ''}" data-range-index="${index}" aria-pressed="${isActive}">${range.label}</button>`;
        }).join('');
        this.bindPickerStripWheel(container);
        this.revealPickerStripItem(container.querySelector('.picker-range-btn--active'), container);
        container.querySelectorAll('.picker-range-btn').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();
                const context = this.pickerEpisodeContext;
                if (!context) return;
                this.pickerEpisodeRange = { seasonNumber: context.browsingSeason, index: Number(button.dataset.rangeIndex) };
                this.renderPickerEpisodeButtons(
                    context.episodes,
                    context.activePlayingSeason,
                    context.activePlayingEpisode,
                    context.browsingSeason,
                    { focus: false }
                );
                container.querySelector(`[data-range-index="${button.dataset.rangeIndex}"]`)?.focus?.();
            });
        });
    }

    /**
     * A row of seasons or episode ranges that does not fit scrolls sideways: the mouse wheel
     * moves it too, since most mice have no sideways wheel. A row that fits keeps the wheel
     * for the list.
     */
    bindPickerStripWheel(strip) {
        if (!strip?.addEventListener || strip.dataset?.pickerWheelBound) return;
        strip.dataset.pickerWheelBound = 'true';
        strip.addEventListener('wheel', event => {
            if (strip.scrollWidth <= strip.clientWidth || event.ctrlKey) return;
            const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
            if (!delta) return;
            event.preventDefault();
            strip.scrollBy({ left: delta, behavior: 'instant' });
        }, { passive: false });
        // The arrows at the row's ends show that it goes on, and move it a page at a time.
        strip.addEventListener('scroll', () => this.updatePickerStripArrows(strip), { passive: true });
        strip.parentElement?.querySelectorAll?.(':scope > .picker-strip__arrow').forEach(arrow => {
            arrow.addEventListener('click', event => {
                event.stopPropagation();
                const step = Number(arrow.dataset.stripStep) || 1;
                strip.scrollBy({ left: step * Math.max(80, strip.clientWidth * 0.7), behavior: 'smooth' });
            });
        });
    }

    /** An arrow shows only at an end of the row with more seasons or ranges beyond it. */
    updatePickerStripArrows(strip) {
        const wrapper = strip?.parentElement;
        if (!wrapper?.querySelector) return;
        const max = strip.scrollWidth - strip.clientWidth;
        const prev = wrapper.querySelector(':scope > .picker-strip__arrow--prev');
        const next = wrapper.querySelector(':scope > .picker-strip__arrow--next');
        if (prev) prev.hidden = !(max > 1 && strip.scrollLeft > 1);
        if (next) next.hidden = !(max > 1 && strip.scrollLeft < max - 1);
    }

    /** Bring the chosen season or range to the middle of its row, without moving the page. */
    revealPickerStripItem(item, strip = item?.parentElement) {
        if (item?.scrollIntoView) {
            try {
                item.scrollIntoView({ block: 'nearest', inline: 'center', container: 'nearest', behavior: 'instant' });
            } catch { /* ignore */ }
        }
        this.updatePickerStripArrows(strip);
    }

    /**
     * «Следующая серия сама, после отсчёта на титрах» under the episodes: the credits setting of
     * the player's own settings («Титры: Отсчёт и переход», PlayerSkipControls). On is the
     * countdown; off leaves the «Следующая серия» button on the credits.
     */
    async syncPickerAutoNextSwitch() {
        const doc = typeof document !== 'undefined' ? document : null;
        const button = doc?.getElementById?.('pickerAutoNextSwitch');
        const skip = typeof window !== 'undefined' ? window.PlayerSkipControls : null;
        if (!button) return;
        if (!skip) {
            button.hidden = true;
            return;
        }
        if (!button.dataset.bound) {
            button.dataset.bound = 'true';
            button.addEventListener('click', async () => {
                const prefs = await skip.readPrefs();
                const saved = skip.savePrefs({ ...prefs, credits: prefs.credits === 'countdown' ? 'button' : 'countdown' });
                button.setAttribute('aria-checked', String(saved.credits === 'countdown'));
            });
        }
        const prefs = await skip.readPrefs().catch(() => skip.DEFAULT_PREFS);
        button.setAttribute('aria-checked', String(prefs.credits === 'countdown'));
    }

    updatePickerEpisodeHeader(episodes, playingEpisode, byId) {
        const list = Array.isArray(episodes) ? episodes : [];
        const label = byId('pickerEpisodesLabel');
        if (label) {
            const isListed = playingEpisode != null && list.some(ep => ep.episodeNumber === playingEpisode);
            // «Кинозал»: under the series' name, how many episodes this season has and how many are seen.
            const season = this.pickerEpisodeContext?.browsingSeason;
            if (label.closest?.('.cinema') && list.length && season != null) {
                const history = this.currentEpisodeHistory || {};
                const seen = list.filter(ep => history[`${season}:${ep.episodeNumber}`]).length;
                label.textContent = `${this.countLabel(list.length, 'episode')} · ${say('episodes_watched', 'просмотрено {count}', { count: seen })}`;
            } else if (label.closest?.('.cinema')) {
                label.textContent = '';
            } else {
                label.textContent = isListed
                    ? `Серия ${playingEpisode} из ${list.length}`
                    : (list.length ? `Серий: ${list.length}` : 'Серия');
            }
        }

        const input = byId('pickerEpisodeSearch');
        if (!input) return;
        const searchWrapper = input.closest?.('.player-episode-picker__search') || input;
        searchWrapper.hidden = list.length <= PICKER_EPISODE_SEARCH_MIN_COUNT;
        const hint = byId('pickerEpisodeSearchHint');
        if (hint && searchWrapper.hidden) hint.hidden = true;
        if (input.dataset.pickerSearchBound) return;
        input.dataset.pickerSearchBound = 'true';
        input.addEventListener('input', () => this.onPickerEpisodeSearch(input.value, { submit: false }));
        input.addEventListener('keydown', event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            event.stopPropagation();
            void this.onPickerEpisodeSearch(input.value, { submit: true });
        });
    }

    /**
     * Search by episode number: typing reveals and marks the episode,
     * Enter plays it. A missing number shows a hint and does nothing else.
     */
    async onPickerEpisodeSearch(value, { submit = false } = {}) {
        const byId = id => ((typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById(id)
            : (this.elements?.[id] || null));
        const context = this.pickerEpisodeContext;
        const hint = byId('pickerEpisodeSearchHint');
        const episodesList = byId('pickerEpisodesList');
        episodesList?.querySelectorAll?.('.picker-episode-btn--match').forEach(btn => btn.classList.remove('picker-episode-btn--match'));

        const number = Number.parseInt(String(value || '').trim(), 10);
        if (!context || !Number.isFinite(number)) {
            if (hint) hint.hidden = true;
            return false;
        }
        const episode = context.episodes.find(ep => Number(ep.episodeNumber) === number);
        if (!episode) {
            if (hint) {
                hint.textContent = say('no_such_episode', 'Такой серии нет');
                hint.hidden = false;
            }
            return false;
        }
        if (hint) hint.hidden = true;
        if (submit) {
            await this.onPickerEpisodeClick(number, context.browsingSeason);
            return true;
        }

        const ranges = this.buildPickerEpisodeRanges(context.episodes);
        const rangeIndex = ranges.findIndex(range => range.episodes.includes(episode));
        if (ranges.length > 1 && rangeIndex >= 0 && this.pickerEpisodeRange?.index !== rangeIndex) {
            this.pickerEpisodeRange = { seasonNumber: context.browsingSeason, index: rangeIndex };
            this.renderPickerEpisodeButtons(
                context.episodes,
                context.activePlayingSeason,
                context.activePlayingEpisode,
                context.browsingSeason,
                { focus: false }
            );
        }
        const button = byId('pickerEpisodesList')?.querySelector?.(`.picker-episode-btn[data-episode-number="${number}"]`);
        if (button) {
            button.classList.add('picker-episode-btn--match');
            try { button.scrollIntoView?.({ block: 'nearest' }); } catch { /* ignore */ }
        }
        return true;
    }

    async onPickerSeasonClick(seasonNumber, seasonUrl) {
        console.log('[SeasonPickerTrace] Season clicked', {
            requestedSeason: Number(seasonNumber),
            seasonUrl,
            previousBrowsingSeason: this.pickerBrowsingSeasonNumber,
            canonicalSelection: this.playbackController?.getSelection()
        });
        if (this.pickerBrowsingSeasonNumber === seasonNumber) return;
        this.pickerBrowsingSeasonNumber = seasonNumber;
        await this.renderEpisodePickerContent();
    }

    async onPickerEpisodeClick(episodeNumber, explicitSeasonNumber = null) {
        const movie = this.selectedMovie;
        const currentSel = this.playbackController?.getSelection();
        if (!movie || !currentSel) return;

        const targetSeason = Number(explicitSeasonNumber ?? this.pickerBrowsingSeasonNumber ?? currentSel.seasonNumber ?? 1);

        console.log('[SeasonPickerTrace] Episode clicked', {
            requestedSeason: targetSeason,
            requestedEpisode: Number(episodeNumber),
            explicitSeasonNumber,
            pickerBrowsingSeasonNumber: this.pickerBrowsingSeasonNumber,
            canonicalBefore: currentSel
        });
        
        this.closeEpisodePicker();

        const newSelection = {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || currentSel.tmdbId,
            imdbId: movie.externalId?.imdb || movie.imdbId || currentSel.imdbId,
            title: movie.nameRu || movie.name || currentSel.title,
            mediaType: currentSel.mediaType || 'tv-series',
            seasonNumber: targetSeason,
            episodeNumber: episodeNumber,
            initialTimestamp: 0,
            source: 'PLAYER_PROVIDER_PICKER'
        };

        console.log('[SeasonPickerTrace] Selection dispatched', newSelection);

        try {
            await this.playSelection(newSelection);
        } catch (err) {
            console.error('[MovieDetails] onPickerEpisodeClick failed:', err);
        }

        const listBtn = (typeof document !== 'undefined' && typeof document?.getElementById === 'function')
            ? document.getElementById('playerEpisodesListBtn')
            : (this.elements?.playerEpisodesListBtn || null);
        if (listBtn) {
            try { listBtn.focus(); } catch { /* ignore */ }
        }
    }

    async requestPlayerEpisodeNavigation(direction) {
        if (direction !== 'previous' && direction !== 'next') return false;
        if (this.playerEpisodeNavigationPending) return false;

        this.playerEpisodeNavigationPending = true;
        this.updatePlayerNavigationControls();
        try {
            return await this.handlePlayerNavigate(direction);
        } catch (error) {
            console.error('[MovieDetails] Episode navigation failed:', error);
            return false;
        } finally {
            this.playerEpisodeNavigationPending = false;
            this.updatePlayerNavigationControls();
        }
    }

    async handlePlayerNavigate(direction) {
        if (this.broadcastLock) return false;
        if (direction !== 'previous' && direction !== 'next') return false;
        if (!this.selectedMovie) return false;
        const movie = this.selectedMovie;
        const selection = this.playbackController?.getSelection();
        if (!selection || selection.seasonNumber == null || selection.episodeNumber == null) return false;
        const selectionContext = typeof this.playbackController?.getSelectionContext === 'function'
            ? this.playbackController.getSelectionContext()
            : { selection, selectionVersion: null };
        const selectionVersion = selectionContext.selectionVersion;
        const selectionIdentity = `${selection.kinopoiskId || movie.kinopoiskId || ''}:`
            + `${selection.seasonNumber}:${selection.episodeNumber}:`
            + `${selection.providerId || this.playbackController?.getActiveProvider?.() || ''}`;

        const loadedEpisodes = this.currentEpisodes || null;
        const loadedSeasonNumber = this.selectedSeasonNumber || null;

        const adjacent = this.resolveAdjacentEpisode(movie, selection, direction, {
            loadedEpisodes,
            loadedSeasonNumber,
            isEpisodePlayableByDate: (ep) => this.isEpisodePlayableByDate(ep)
        });

        if (!adjacent) return false;

        const selectionPayload = {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || selection.tmdbId,
            imdbId: movie.externalId?.imdb || movie.imdbId || selection.imdbId,
            title: movie.nameRu || movie.name || selection.title,
            mediaType: selection.mediaType || 'tv-series',
            seasonNumber: adjacent.seasonNumber,
            episodeNumber: adjacent.episodeNumber,
            episodeTitle: adjacent.episodeTitle || null,
            source: 'PLAYER_NAVIGATION',
            initialTimestamp: 0
        };

        // Flush departing episode's progress before switching to adjacent episode (Phase 3E Part 13)
        if (this.playbackController) {
            await this.playbackController.flushProgress({ force: true });
        }

        // The flush above is asynchronous. A user can select another episode
        // while it is pending; never let this older navigation request commit
        // its adjacent episode after that newer intent.
        const latestSelectionContext = typeof this.playbackController?.getSelectionContext === 'function'
            ? this.playbackController.getSelectionContext()
            : { selection: this.playbackController?.getSelection?.(), selectionVersion: null };
        const latestSelection = latestSelectionContext.selection;
        const latestIdentity = latestSelection
            ? `${latestSelection.kinopoiskId || movie.kinopoiskId || ''}:`
                + `${latestSelection.seasonNumber}:${latestSelection.episodeNumber}:`
                + `${latestSelection.providerId || this.playbackController?.getActiveProvider?.() || ''}`
            : null;
        if ((selectionVersion != null && latestSelectionContext.selectionVersion !== selectionVersion)
            || latestIdentity !== selectionIdentity) {
            console.info('[MovieDetails] Discarded stale episode navigation request', {
                direction,
                selectionVersion,
                latestSelectionVersion: latestSelectionContext.selectionVersion,
                selectionIdentity,
                latestIdentity
            });
            return false;
        }

        await this.playSelection(selectionPayload);
        return true;
    }
}

function installMovieDetailsEpisodeNavigation(targetClass) {
    const source = MovieDetailsEpisodeNavigationMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsEpisodeNavigationMethods = MovieDetailsEpisodeNavigationMethods;
global.installMovieDetailsEpisodeNavigation = installMovieDetailsEpisodeNavigation;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsEpisodeNavigationMethods, installMovieDetailsEpisodeNavigation };
}
})(globalThis);
