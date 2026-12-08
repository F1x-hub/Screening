/**
 * Torrent source workspace for MovieDetails: the MediaPlayer picker,
 * source ranking/filters, saved downloads library, and torrent playback
 * status/session.
 *
 * Strangler step (plan 2026-10-04, 6.4): the methods were moved here
 * verbatim and are installed onto MovieDetailsManager.prototype, so they
 * still read and write MovieDetails state through `this`. Turning this
 * into a standalone component with its own state is the next step.
 */

// Must match MEDIA_PLAYER_TORRENT_SOURCE in movie-details.js.
const MOVIE_DETAILS_TORRENT_SOURCE = 'mediaplayer:torrent';

const TORRENT_ACTION_ICONS = Object.freeze({
    play: '<svg data-icon="PLAY" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>',
    pause: '<svg data-icon="PAUSE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.2 3H6.8A1.2 1.2 0 0 1 8 4.2V15.8A1.2 1.2 0 0 1 6.8 17H5.2A1.2 1.2 0 0 1 4 15.8V4.2A1.2 1.2 0 0 1 5.2 3ZM13.2 3H14.8A1.2 1.2 0 0 1 16 4.2V15.8A1.2 1.2 0 0 1 14.8 17H13.2A1.2 1.2 0 0 1 12 15.8V4.2A1.2 1.2 0 0 1 13.2 3Z"/></svg>',
    resume: '<svg data-icon="ARROW_DOWN" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 4V16M5 11L10 16L15 11"/></svg>',
    delete: '<svg data-icon="TRASH" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7 4V3A1 1 0 0 1 8 2H12A1 1 0 0 1 13 3V4H16A1 1 0 0 1 17 5V6A1 1 0 0 1 16 7H4A1 1 0 0 1 3 6V5A1 1 0 0 1 4 4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 8V15A2 2 0 0 0 7 17H13A2 2 0 0 0 15 15V8M10 10V13"/></svg>'
});

class MovieDetailsTorrentPanelMethods {
    setTorrentSourceStatus(message, state = '') {
        const status = this.elements?.torrentSourceStatus;
        if (!status) return;
        status.textContent = message || '';
        if (state) status.setAttribute('data-state', state);
        else status.removeAttribute('data-state');
    }

    formatTorrentBytes(value) {
        const bytes = Number(value);
        if (!Number.isFinite(bytes) || bytes < 0) return '—';
        if (bytes < 1024) return `${Math.round(bytes)} Б`;
        const units = ['КБ', 'МБ', 'ГБ', 'ТБ'];
        let amount = bytes;
        let unitIndex = -1;
        do {
            amount /= 1024;
            unitIndex += 1;
        } while (amount >= 1024 && unitIndex < units.length - 1);
        return `${amount.toFixed(amount >= 10 ? 0 : 1)} ${units[unitIndex]}`;
    }

    formatTorrentRate(value) {
        const rate = Number(value);
        return Number.isFinite(rate) && rate > 0 ? `${this.formatTorrentBytes(rate)}/с` : '0 Б/с';
    }

    getTorrentServiceUnavailableMessage() {
        return 'MediaPlayer недоступен. Перезапустите службу и повторите проверку.';
    }

    formatTorrentError(error) {
        if (error?.code === 'tmdb_id_missing') return 'Для этого фильма не найден TMDB ID.';
        if (error?.code === 'torrent_not_configured') return 'Торрент-провайдеры MediaPlayer ещё не настроены.';
        if (error?.code === 'native_host_unavailable') return 'MediaPlayer не подключён. Проверьте установку Native Host.';
        if (error?.code === 'native_host_timeout') return 'Native Host MediaPlayer не ответил. Перезапустите MediaPlayer и обновите страницу.';
        if (error?.code === 'sources_unavailable') return 'Индексеры MediaPlayer временно недоступны.';
        if (error?.code === 'source_search_limit') return 'Слишком много одновременных поисков раздач.';
        if (error?.code === 'source_search_not_found') return 'Задание поиска устарело. Повторите поиск.';
        if (error?.code === 'connection_failed' || error?.code === 'timeout') {
            return this.getTorrentServiceUnavailableMessage();
        }
        return error?.message || 'Не удалось получить торрент-раздачи.';
    }

    isTorrentRequestCurrent(requestId, movie) {
        if (requestId !== this.torrentRequestId) return false;
        const current = this.selectedMovie;
        if (current === movie) return true;
        // Ratings, box office and background refreshes replace the film object with an
        // updated copy of the same film right after load; only another film makes a
        // request stale. Comparing objects left the panel on «Проверяем…» for good.
        return Boolean(current && movie && current.kinopoiskId != null
            && String(current.kinopoiskId) === String(movie.kinopoiskId));
    }

    focusTorrentRegion(target) {
        if (!target || target.hidden) return;
        target.focus?.({ preventScroll: true });
        // Only the stacked narrow layout can leave the target off screen.
        target.scrollIntoView?.({ block: 'nearest' });
    }

    getTorrentToggleButtons() {
        if (typeof document === 'undefined') return [];
        return [
            document.getElementById?.('torrentEntryBtn'),
            ...(document.querySelectorAll?.('.source-btn[data-value="mediaplayer:torrent"]') || [])
        ].filter(Boolean);
    }

    setTorrentPanelTab(tab, { focus = false } = {}) {
        const active = tab === 'downloads' ? 'downloads' : 'sources';
        this.torrentPanelTab = active;
        const tabs = { sources: this.elements?.torrentTabSources, downloads: this.elements?.torrentTabDownloads };
        for (const [name, button] of Object.entries(tabs)) {
            if (!button) continue;
            button.setAttribute('aria-selected', String(name === active));
            button.tabIndex = name === active ? 0 : -1;
        }
        if (this.elements?.torrentSourcesPane) this.elements.torrentSourcesPane.hidden = active !== 'sources';
        if (this.elements?.torrentDownloadLibrary) this.elements.torrentDownloadLibrary.hidden = active !== 'downloads';
        // «Кинозал» names the screen instead of showing tabs: every release, or what is already saved.
        const title = this.elements?.torrentSourcePanel?.querySelector?.('#torrentAllTitle');
        if (title) title.textContent = active === 'downloads' ? 'Уже скачано' : 'Все раздачи';
        if (focus) tabs[active]?.focus();
    }

    resetTorrentFilters() {
        this.torrentQualityFilter = 'all';
        this.torrentLanguageFilter = 'all';
        const qualityChoices = this.elements?.torrentSourceControls?.querySelector('.torrent-source-controls__filters');
        window.FilterChoice?.syncSingleGroup(qualityChoices, {
            value: 'all', attribute: 'data-quality-filter', selector: '[data-quality-filter]'
        });
        if (this.elements?.torrentSourceLanguageFilter) this.elements.torrentSourceLanguageFilter.value = 'all';
        this.torrentSourceLanguageControl?.syncFromNative();
        this.renderTorrentSources(this.torrentSources);
    }

    /** Keeps everything derived from the search and downloads in one place. */
    syncTorrentPanelChrome() {
        const available = this.deduplicateTorrentSources(this.torrentSources);
        const status = this.torrentSearchState?.status || 'idle';
        const searching = status === 'running';
        const panel = this.elements?.torrentSourcePanel;
        if (panel?.dataset) panel.dataset.searching = String(searching);

        const controls = this.elements?.torrentSourceControls;
        if (controls) {
            controls.hidden = available.length === 0;
            const buckets = new Set(available.map(source => this.getTorrentQualityBucket(source)));
            const selected = this.torrentQualityFilter || 'all';
            controls.querySelectorAll('[data-quality-filter]').forEach((chip) => {
                const value = chip.getAttribute('data-quality-filter');
                chip.hidden = value !== 'all' && value !== selected && !buckets.has(value);
            });
        }
        if (this.elements?.torrentSourceSkeleton) {
            this.elements.torrentSourceSkeleton.hidden = !searching || available.length > 0;
        }
        const setCount = (button, value) => {
            const count = button?.querySelector('[data-torrent-tab-count]');
            if (count) count.textContent = value ? String(value) : '';
        };
        setCount(this.elements?.torrentTabSources, available.length);
        setCount(this.elements?.torrentTabDownloads, this.selectedMovie ? this.getMatchingTorrentDownloads().length : 0);

        const open = panel?.hidden === false;
        for (const button of this.getTorrentToggleButtons()) {
            button.setAttribute('aria-expanded', String(open));
            if (available.length) button.setAttribute('data-torrent-count', String(available.length));
            else button.removeAttribute('data-torrent-count');
        }
        // CSS shows the hint only over the untouched stage, so it can never cover a player.
        if (this.elements?.torrentPlayerHint) this.elements.torrentPlayerHint.hidden = !open;
        this.syncTorrentPrepCard?.();
    }


    /** Release ids live for 15 minutes on the service, so a finished search is reused for less. */
    isTorrentSearchReusable(movie = this.selectedMovie) {
        const finishedAt = Number(this.torrentSearchFinishedAt);
        return this.torrentSearchState?.status === 'completed'
            && this.torrentSources?.length > 0
            && this.torrentSearchKey === this.getTorrentSearchKey(movie)
            && Number.isFinite(finishedAt)
            && Date.now() - finishedAt < 10 * 60 * 1000;
    }

    getTorrentSearchKey(movie = this.selectedMovie) {
        const identity = this.getTorrentPlaybackIdentity(movie);
        return [this.getTorrentMovieKey(movie), identity.seasonNumber ?? '', identity.episodeNumber ?? ''].join(':');
    }

    async toggleTorrentPanel() {
        const panel = this.elements?.torrentSourcePanel;
        if (panel && !panel.hidden && panel.classList.contains('is-collapsed')) {
            panel.classList.remove('is-collapsed');
            this.focusTorrentRegion(panel);
            return true;
        }
        if (panel && !panel.hidden) {
            this.closeTorrentPicker();
            return false;
        }
        return this.openTorrentPicker();
    }

    /**
     * Opens the player on one saved download, as the Downloads page asks with
     * `?torrentDownload=`: what the panel's own «Смотреть» does, without searching
     * for releases first. A series first selects the download's episode, because
     * the panel only lists the selected episode's downloads.
     */
    async openTorrentDownloadRoute({ downloadId, seasonNumber = null, episodeNumber = null } = {}) {
        const movie = this.selectedMovie;
        if (!movie || typeof downloadId !== 'string' || !downloadId) return false;
        const isSeries = !this.isTorrentMovie(movie);
        const hasEpisode = Number.isSafeInteger(seasonNumber) && Number.isSafeInteger(episodeNumber);
        if (this.playbackController) {
            this.playbackController.setContainer(this.elements.videoContainer, this.elements.videoPlayerModal);
            this.playbackController.setSelection({
                kinopoiskId: movie.kinopoiskId,
                tmdbId: movie.tmdbId || null,
                imdbId: movie.externalId?.imdb || movie.imdbId || null,
                title: movie.name || movie.nameRu || '',
                mediaType: isSeries ? (movie.type || 'tv-series') : 'movie',
                seasonNumber: isSeries && hasEpisode ? seasonNumber : null,
                episodeNumber: isSeries && hasEpisode ? episodeNumber : null,
                source: 'HERO_WATCH',
                initialTimestamp: 0
            });
        }
        this.showVideoModal(this.selectedMovie);
        this.videoModalMovie = this.selectedMovie;
        this.populateSourceSelector();
        return this.openTorrentPicker({ playDownloadId: isSeries && !hasEpisode ? null : downloadId });
    }

    /**
     * Reads the Downloads page's request from the address and removes it, so a
     * reload or Back does not start the same copy again.
     * @returns {{downloadId:string, seasonNumber:number|null, episodeNumber:number|null}|null}
     */
    takeTorrentDownloadRoute(urlParams) {
        const downloadId = String(urlParams?.get?.('torrentDownload') || '');
        if (!downloadId) return null;
        try {
            const url = new URL(window.location.href);
            ['torrentDownload', 'torrentSeason', 'torrentEpisode'].forEach(key => url.searchParams.delete(key));
            window.history.replaceState(window.history.state, '', url.toString());
        } catch { /* The request still applies to this load. */ }
        if (this.isEmbedded || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(downloadId)) return null;
        const whole = (key) => {
            const raw = urlParams.get(key);
            const value = Number(raw);
            return raw !== null && raw !== '' && Number.isSafeInteger(value) && value >= 0 ? value : null;
        };
        return { downloadId, seasonNumber: whole('torrentSeason'), episodeNumber: whole('torrentEpisode') };
    }

    /** Starts the routed download once the film has loaded; runs at most once. */
    startPendingTorrentDownloadRoute() {
        const route = this.pendingTorrentDownloadRoute;
        this.pendingTorrentDownloadRoute = null;
        if (!route || !this.selectedMovie) return;
        void this.openTorrentDownloadRoute(route).catch((error) => {
            console.warn('[MovieDetails] Saved download could not be opened:', error);
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
        });
    }

    async openTorrentPicker({ playDownloadId = null } = {}) {
        const panel = this.elements?.torrentSourcePanel;
        const movie = this.selectedMovie;
        if (!panel || !movie) return false;
        this.clearTorrentFileSelection(false);

        if (!(await this.refreshMediaPlayerReadiness())) {
            panel.hidden = true;
            this.syncTorrentPanelChrome();
            this.setTorrentSourceStatus('Включите и проверьте MediaPlayer в настройках расширения.', 'error');
            return false;
        }

        const movieKey = this.getTorrentMovieKey(movie);
        if (this.torrentActiveContext && this.torrentActiveContext.movieKey !== movieKey) {
            this.torrentActiveContext = null;
            this.torrentHasPlaybackSnapshot = false;
            this.latestTorrentPlaybackProgress = { state: 'starting' };
        }
        const reopened = panel.hidden && this.isTorrentSearchReusable(movie);
        panel.classList.remove('is-collapsed');
        if (!panel.hidden) {
            // Already open behind the film: show it again as it was.
            this.focusTorrentRegion(panel);
            return true;
        }
        panel.hidden = false;
        this.focusTorrentRegion(panel);
        this.updateActiveSourceButton(MOVIE_DETAILS_TORRENT_SOURCE);
        const requestId = ++this.torrentRequestId;
        this.stopTorrentDownloadMonitoring();
        if (reopened) {
            // Toggling the panel keeps the results, filters and tab it was closed with.
            this.renderTorrentSources(this.torrentSources);
            this.startTorrentDownloadMonitoring(movie, requestId);
            return true;
        }
        this.torrentSources = [];
        this.torrentDownloads = [];
        this.torrentSearchKey = null;
        this.torrentSearchState = { status: 'idle', found: 0 };
        this.setTorrentPanelTab('sources');
        this.torrentPanelView = 'picks';
        this.torrentSort = 'recommended';
        this.torrentQualityFilter = 'all';
        this.torrentLanguageFilter = 'all';
        this.elements.torrentSourceControls?.querySelectorAll('[data-quality-filter]').forEach((item) => {
            item.classList.toggle('is-active', item.getAttribute('data-quality-filter') === 'all');
        });
        if (this.elements.torrentSourceSort) this.elements.torrentSourceSort.value = 'recommended';
        this.torrentSortControl?.syncFromNative();
        if (this.elements.torrentSourceLanguageFilter) this.elements.torrentSourceLanguageFilter.value = 'all';
        this.torrentSourceLanguageControl?.syncFromNative();
        const qualityChoices = this.elements?.torrentSourceControls?.querySelector('.torrent-source-controls__filters');
        window.FilterChoice?.syncSingleGroup(qualityChoices, {
            value: this.torrentQualityFilter || 'all', attribute: 'data-quality-filter', selector: '[data-quality-filter]'
        });
        this.elements.torrentSourceList?.replaceChildren();
        this.elements.torrentDownloadList?.replaceChildren();
        this.elements.torrentCurrentDownload?.replaceChildren();
        this.setTorrentSourceControlsVisible(false);
        this.cancelActiveTorrentSearch();
        this.syncTorrentPanelChrome();
        this.setTorrentSourceStatus('Проверяем локальный MediaPlayer…');

        if (!this.isTorrentAvailable(movie)) {
            this.setTorrentSourceStatus('Для просмотра сериалов обновите MediaPlayer и проверьте подключение в настройках.', 'error');
            return false;
        }
        if (!this.mediaPlayerService) {
            this.setTorrentSourceStatus('Клиент MediaPlayer не загружен. Обновите страницу расширения.', 'error');
            return false;
        }

        try {
            const capabilities = await this.mediaPlayerService.getCapabilities();
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            const moviesCapability = this.isTorrentMovie(movie)
                ? capabilities?.torrents?.movies : capabilities?.torrents?.television;
            if (moviesCapability?.supported === false || moviesCapability?.status !== 'ready') {
                throw new MediaPlayerServiceError(
                    'torrent_not_configured',
                    'Торрент-провайдеры MediaPlayer ещё не настроены.'
                );
            }

            await this.refreshTorrentDownloads(movie, requestId);
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            this.ensureTorrentActiveContextFromDownloads(movie);
            this.startTorrentDownloadMonitoring(movie, requestId);
            this.setTorrentSourceControlsVisible(true);

            if (this.torrentActiveContext && !this.torrentPlaybackSession) {
                this.renderTorrentPlaybackStatus(this.getTorrentProgressFromDownload(this.getTorrentActiveDownload()));
            } else if (this.torrentPlaybackSession) {
                this.renderTorrentPlaybackStatus();
            }

            if (playDownloadId) {
                const routed = this.getMatchingTorrentDownloads(this.torrentDownloads, movie)
                    .find(download => String(download.id) === String(playDownloadId));
                if (routed) {
                    // The person chose this copy in the Downloads list: play it, and leave
                    // the release search for when they ask for it.
                    this.setTorrentPanelTab('downloads');
                    return await this.playSavedTorrent(routed.id);
                }
                this.setTorrentSourceStatus('Эта загрузка не найдена у этого фильма в MediaPlayer. Выберите копию в списке или раздачу.', 'error');
            }

            // Saved copies come first when there are any beyond the pinned current one;
            // the search still runs so the other tab is ready.
            const pinned = this.getTorrentActiveDownload() ? 1 : 0;
            if (this.torrentDownloads.length > pinned) this.setTorrentPanelTab('downloads');
            return await this.searchTorrentSources(requestId);
        } catch (error) {
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        }
    }

    setTorrentSourceControlsVisible(visible) {
        if (this.elements?.torrentSourceSearchBtn) this.elements.torrentSourceSearchBtn.hidden = !visible;
    }

    cancelActiveTorrentSearch() {
        const jobId = this.torrentSearchJobId;
        const tmdbId = this.torrentSearchTmdbId;
        const mediaType = this.torrentSearchMediaType;
        this.torrentSearchJobId = null;
        this.torrentSearchTmdbId = null;
        if (jobId) void this.mediaPlayerService?.cancelMovieSourceSearch(jobId, tmdbId, mediaType).catch(() => undefined);
    }

    async searchTorrentSources(requestId = null) {
        const movie = this.selectedMovie;
        if (!movie || !this.mediaPlayerService) return false;
        const activeRequestId = requestId === null ? ++this.torrentRequestId : requestId;
        this.clearTorrentFileSelection(false);
        if (!this.isTorrentRequestCurrent(activeRequestId, movie)) return false;
        this.startTorrentDownloadMonitoring(movie, activeRequestId);
        this.cancelActiveTorrentSearch();
        this.torrentSources = [];
        this.torrentSearchKey = null;
        this.torrentSearchState = { status: 'running', found: 0 };
        this.elements.torrentSourceList?.replaceChildren();
        if (this.elements?.torrentSourceSearchBtn) this.elements.torrentSourceSearchBtn.disabled = true;
        this.syncTorrentPanelChrome();
        this.setTorrentSourceStatus('Ищем раздачи…');

        const searchArgs = {
            ...this.getTorrentPlaybackIdentity(movie),
            tmdbId: this.getMediaPlayerTmdbId(movie),
            title: movie.name || movie.nameRu || movie.alternativeName,
            originalTitle: movie.nameEn || movie.originalTitle || movie.alternativeName,
            year: movie.year
        };

        try {
            const searchResult = await this.mediaPlayerService.searchMovieSourcesIncrementally(searchArgs, {
                pollIntervalMs: 350,
                onStart: (job) => {
                    if (!this.isTorrentRequestCurrent(activeRequestId, movie)) {
                        void this.mediaPlayerService.cancelMovieSourceSearch(job.jobId, searchArgs.tmdbId, searchArgs.mediaType).catch(() => undefined);
                        return;
                    }
                    this.torrentSearchJobId = job.jobId;
                    this.torrentSearchTmdbId = searchArgs.tmdbId;
                    this.torrentSearchMediaType = searchArgs.mediaType;
                },
                onBatch: (_batch, state) => {
                    if (!this.isTorrentRequestCurrent(activeRequestId, movie)) return;
                    const sources = this.deduplicateTorrentSources(
                        Array.isArray(state?.sources) ? state.sources : [],
                    );
                    this.torrentSources = sources;
                    this.torrentSearchState = {
                        status: state?.status === 'running' ? 'running' : 'completed',
                        found: sources.length
                    };
                    this.renderTorrentSources(sources);
                }
            });
            if (!this.isTorrentRequestCurrent(activeRequestId, movie)) return false;
            this.torrentSources = this.deduplicateTorrentSources(
                Array.isArray(searchResult?.sources) ? searchResult.sources : [],
            );
            this.torrentSearchState = {
                status: 'completed',
                found: this.torrentSources.length
            };
            this.torrentSearchKey = this.getTorrentSearchKey(movie);
            this.torrentSearchFinishedAt = Date.now();
            this.renderTorrentSources(this.torrentSources);
            return true;
        } catch (error) {
            if (!this.isTorrentRequestCurrent(activeRequestId, movie)) return false;
            this.torrentSources = [];
            this.torrentSearchState = { status: 'error', found: 0 };
            this.renderTorrentSources([]);
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        } finally {
            if (this.isTorrentRequestCurrent(activeRequestId, movie)) {
                this.torrentSearchJobId = null;
                this.torrentSearchTmdbId = null;
                if (this.elements?.torrentSourceSearchBtn) this.elements.torrentSourceSearchBtn.disabled = false;
            }
        }
    }

    closeTorrentPicker() {
        this.clearTorrentFileSelection(false);
        this.torrentPrepSourceId = null;
        if (this.elements?.torrentSourcePanel) {
            this.elements.torrentSourcePanel.hidden = true;
            this.elements.torrentSourcePanel.classList.remove('is-collapsed');
        }
        const toggle = this.getTorrentToggleButtons().find(button => !button.hidden);
        this.focusTorrentRegion(toggle || this.elements?.videoContainer);
        this.stopTorrentDownloadMonitoring();
        this.cancelActiveTorrentSearch();
        this.torrentRequestId += 1;
        this.syncTorrentPanelChrome();
    }

    normalizeTorrentLanguage(value) {
        const text = String(
            value && typeof value === 'object'
                ? (value.code || value.language || value.name || value.label || '')
                : value || '',
        ).trim().toLowerCase();
        if (!text) return null;
        if (/^(?:ru|rus|russian|рус|русс|русский|русская|русское)/i.test(text)) return 'ru';
        if (/^(?:en|eng|english|англ|английский|английская)/i.test(text)) return 'en';
        return null;
    }

    getTorrentLanguageValues(value) {
        const values = Array.isArray(value)
            ? value
            : typeof value === 'string'
                ? value.split(/[,;/|]+/)
                : value
                    ? [value]
                    : [];
        return [...new Set(values.map(item => this.normalizeTorrentLanguage(item)).filter(Boolean))];
    }

    hasTorrentToken(value, tokens = []) {
        const normalized = this.normalizeTorrentText(value);
        return tokens.some(token => new RegExp(`(^|[^A-ZА-ЯЁ0-9])${token}(?=$|[^A-ZА-ЯЁ0-9])`, 'i').test(normalized));
    }

    normalizeTorrentText(value) {
        return String(value || '')
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/\[/g, ' ')
            .replace(/\]/g, ' ')
            .replace(/[(){},]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    hasTorrentSubtitleContext(value, start, end) {
        const before = value.slice(Math.max(0, start - 18), start);
        if (this.hasTorrentToken(before, ['SUB', 'SUBS', 'SUBBED', 'SUBTITLE', 'SUBTITLES', 'СУБТИТР'])) {
            return true;
        }
        const after = value.slice(end, Math.min(value.length, end + 16));
        return /^\s*[._-]\s*(?:SUB|SUBS|SUBBED|SUBTITLE|SUBTITLES)(?:\b|[._-])/.test(after);
    }

    hasTorrentAudioToken(value, tokens = []) {
        const normalized = this.normalizeTorrentText(value);
        return tokens.some(token => {
            const escaped = String(token).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const pattern = new RegExp(`(^|[^A-ZА-ЯЁ0-9])${escaped}(?=$|[^A-ZА-ЯЁ0-9])`, 'gi');
            for (const match of normalized.matchAll(pattern)) {
                const start = (match.index || 0) + match[1].length;
                const end = start + String(token).length;
                if (!this.hasTorrentSubtitleContext(normalized, start, end)) return true;
            }
            return false;
        });
    }

    getTorrentSourceLanguages(source = {}) {
        const declaredAudio = this.getTorrentLanguageValues(source.audioLanguages);
        const declaredLanguage = this.normalizeTorrentLanguage(source.language);
        if (declaredLanguage && !declaredAudio.includes(declaredLanguage)) declaredAudio.push(declaredLanguage);

        const text = `${source.quality || ''} ${source.title || ''}`;
        const inferredAudio = [];
        if (this.hasTorrentAudioToken(text, ['RUS', 'RUSSIAN', 'РУС', 'РУССК', 'РУССИЙ', 'РУССКАЯ'])) inferredAudio.push('ru');
        if (this.hasTorrentAudioToken(text, ['ENG', 'ENGLISH', 'АНГЛ', 'АНГЛИЙСК'])) inferredAudio.push('en');
        if (this.hasTorrentToken(text, [
            'DUB',
            'DUBBED',
            'MVO',
            'HDREZKA',
            'PARAGRAPH MEDIA',
            'LOSTFILM',
            'NEWSTUDIO',
            'TVSHOW',
            'JASKIER',
            'КУБИК В КУБЕ',
            'ДВОЙНАЯ ОЗВУЧКА',
            'МНОГОГОЛОСАЯ'
        ])) inferredAudio.push('ru');

        const audioLanguages = [...new Set([...declaredAudio, ...inferredAudio])];
        const subtitleLanguages = this.getTorrentLanguageValues(source.subtitleLanguages);
        const confidence = source.languageConfidence === 'declared' || declaredAudio.length
            ? 'declared'
            : audioLanguages.length
                ? 'title'
                : 'unknown';
        return { audioLanguages, subtitleLanguages, confidence };
    }

    /**
     * Mirrors detectResolution in MediaPlayer's sources/metadata.ts for services that
     * send no quality details: a stated number outranks a name ("UHD BDRip 1080p" is 1080p).
     */
    detectTorrentResolution(value) {
        const text = String(value).replace(/Р/g, 'P').replace(/І/g, 'I').replace(/К/g, 'K');
        const heights = [...text.matchAll(/(?<![\p{L}\d*×])(\d{3,4})[PI](?![\p{L}])/gu)]
            .map(match => Number(match[1]))
            .filter(height => height >= 240 && height <= 4320);
        if (heights.length) {
            const height = Math.max(...heights);
            return height >= 1800 ? 2160 : height >= 1200 ? 1440 : height >= 780 ? 1080
                : height >= 600 ? 720 : height >= 520 ? 576 : 480;
        }
        const widths = [...text.matchAll(/(?<![\p{L}\d])(\d{3,4})\s?[X×*Х]\s?(\d{3,4})(?![\p{L}\d])/gu)]
            .map(match => Number(match[1]))
            .filter(width => width >= 320);
        if (widths.length) {
            const width = Math.max(...widths);
            return width >= 3200 ? 2160 : width >= 2400 ? 1440 : width >= 1800 ? 1080
                : width >= 1200 ? 720 : width >= 900 ? 576 : 480;
        }
        if (this.hasTorrentToken(text, ['4K', 'UHD', 'UHDRIP', 'UHD-RIP', 'UHDVCRIP', 'ULTRAHD', 'ULTRA HD'])) return 2160;
        if (this.hasTorrentToken(text, ['2K', 'QHD'])) return 1440;
        if (this.hasTorrentToken(text, ['FHD', 'FULLHD', 'FULL HD'])) return 1080;
        if (this.hasTorrentToken(text, ['HD'])) return 720;
        if (this.hasTorrentToken(text, ['576'])) return 576;
        if (this.hasTorrentToken(text, ['480', 'SD'])) return 480;
        return null;
    }

    getTorrentQualityDetails(source = {}) {
        const supplied = source.qualityDetails;
        if (supplied && typeof supplied === 'object') {
            const score = Number(supplied.score);
            const resolution = supplied.resolution === null || supplied.resolution === undefined || supplied.resolution === ''
                ? NaN
                : Number(supplied.resolution);
            if (Number.isFinite(score) || (Number.isFinite(resolution) && resolution > 0)) {
                return {
                    ...supplied,
                    score: Number.isFinite(score) ? score : 0,
                    resolution: Number.isFinite(resolution) && resolution > 0 ? resolution : null,
                    label: String(supplied.label || source.quality || 'Качество не указано')
                };
            }
        }

        const text = `${source.quality || ''} ${source.title || ''}`
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase();
        // The release name is the evidence; the provider's short quality is only a fallback.
        const normalizeForResolution = value => String(value || '')
            .normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();
        const resolution = this.detectTorrentResolution(normalizeForResolution(source.title))
            ?? this.detectTorrentResolution(normalizeForResolution(source.quality));
        const releaseSource = this.hasTorrentToken(text, ['REMUX', 'BDREMUX', 'BD-REMUX']) ? 'remux'
            : this.hasTorrentToken(text, ['BLURAY', 'BLU-RAY', 'BR-DISK', 'BD-DISK', 'BDMV']) ? 'bluray'
                : this.hasTorrentToken(text, ['WEB-DL', 'WEBDL']) ? 'web-dl'
                    : this.hasTorrentToken(text, ['WEBRIP', 'WEB-RIP']) ? 'webrip'
                        : this.hasTorrentToken(text, ['BDRIP', 'BD-RIP']) ? 'bdrip'
                            : this.hasTorrentToken(text, ['HDRIP', 'HD-RIP']) ? 'hdrip'
                                : this.hasTorrentToken(text, ['DVDRIP', 'DVD-RIP']) ? 'dvdrip'
                                    : this.hasTorrentToken(text, ['CAM', 'CAMRIP', 'TS', 'TELESYNC', 'TC']) ? 'cam'
                                        : 'unknown';
        const codec = this.hasTorrentToken(text, ['HEVC', 'H265', 'X265']) ? 'hevc'
            : this.hasTorrentToken(text, ['AV1']) ? 'av1'
                : this.hasTorrentToken(text, ['VP9']) ? 'vp9'
                    : this.hasTorrentToken(text, ['H264', 'H.264', 'AVC', 'X264']) ? 'h264'
                        : 'unknown';
        const resolutionScore = { 2160: 40, 1440: 32, 1080: 28, 720: 18, 576: 10, 480: 8 };
        const sourceScore = { remux: 30, bluray: 27, 'web-dl': 25, webrip: 20, bdrip: 19, hdrip: 14, dvdrip: 8, cam: 0, unknown: 4 };
        const codecScore = { hevc: 4, av1: 4, vp9: 3, h264: 2, unknown: 0 };
        const labelSource = { remux: 'Remux', bluray: 'BluRay', 'web-dl': 'WEB-DL', webrip: 'WEBRip', bdrip: 'BDRip', hdrip: 'HDRip', dvdrip: 'DVDRip', cam: 'CAM/TS', unknown: '' };
        const label = [resolution ? `${resolution}p` : null, labelSource[releaseSource] || null, codec === 'unknown' ? null : codec.toUpperCase()]
            .filter(Boolean)
            .join(' · ');
        return {
            resolution,
            source: releaseSource,
            codec,
            score: (resolution ? resolutionScore[resolution] : 0) + sourceScore[releaseSource] + codecScore[codec],
            label: label || String(source.quality || 'Качество не указано')
        };
    }

    getTorrentQualityRank(source = {}) {
        const resolution = this.getTorrentQualityDetails(source).resolution;
        if (resolution >= 2160) return 4;
        if (resolution >= 1440) return 3;
        if (resolution >= 1080) return 2;
        if (resolution >= 720) return 1;
        if (resolution >= 480) return 0;
        return -1;
    }

    getTorrentQualityBucket(source = {}) {
        const rank = this.getTorrentQualityRank(source);
        if (rank === 4) return '4k';
        if (rank === 3) return '2k';
        if (rank === 2) return '1080p';
        if (rank === 1) return '720p';
        if (rank === 0) return 'sd';
        // Trackers name a size only when it is above standard definition, so a rip
        // with no stated size belongs under SD rather than under no filter at all.
        const releaseSource = this.getTorrentQualityDetails(source).source;
        return ['bdrip', 'hdrip', 'dvdrip'].includes(releaseSource) ? 'sd' : 'unknown';
    }

    getTorrentNumber(value, fallback = -1) {
        const number = Number(value);
        return Number.isFinite(number) && number >= 0 ? number : fallback;
    }

    getTorrentSourceIdentity(source = {}) {
        const normalize = (value) => String(value ?? '')
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim()
            .replace(/\s+/g, ' ');

        return [
            normalize(source.title),
            normalize(source.quality),
            this.formatTorrentBytes(source.sizeBytes),
        ].join('\u0000');
    }

    deduplicateTorrentSources(sources = []) {
        const input = Array.isArray(sources) ? sources : [];
        const unique = input.slice(0, 0);
        const byIdentity = new Map();
        for (const source of input) {
            if (!source || this.getTorrentNumber(source.seeders, 0) <= 0) continue;
            const identity = this.getTorrentSourceIdentity(source);
            const existing = byIdentity.get(identity);
            if (!existing || this.compareTorrentSources(source, existing) < 0) {
                byIdentity.set(identity, source);
            }
        }
        unique.push(...byIdentity.values());
        return unique;
    }

    compareTorrentSources(first = {}, second = {}) {
        const firstSeeders = this.getTorrentNumber(first.seeders);
        const secondSeeders = this.getTorrentNumber(second.seeders);
        const firstQualityScore = this.getTorrentQualityDetails(first).score;
        const secondQualityScore = this.getTorrentQualityDetails(second).score;
        const firstSize = this.getTorrentNumber(first.sizeBytes, Number.MAX_SAFE_INTEGER);
        const secondSize = this.getTorrentNumber(second.sizeBytes, Number.MAX_SAFE_INTEGER);
        const sort = this.torrentSort;
        let difference;

        if (sort === 'quality') difference = secondQualityScore - firstQualityScore;
        else if (sort === 'size-asc') difference = firstSize - secondSize;
        else if (sort === 'size-desc') difference = secondSize - firstSize;
        else if (sort === 'recommended') {
            const firstLanguages = this.getTorrentSourceLanguages(first);
            const secondLanguages = this.getTorrentSourceLanguages(second);
            const firstRecommended = firstQualityScore * 100
                + (firstLanguages.audioLanguages.length ? 3 : 0)
                + (firstLanguages.confidence === 'declared' ? 2 : 0)
                + Math.min(firstSeeders, 100);
            const secondRecommended = secondQualityScore * 100
                + (secondLanguages.audioLanguages.length ? 3 : 0)
                + (secondLanguages.confidence === 'declared' ? 2 : 0)
                + Math.min(secondSeeders, 100);
            difference = secondRecommended - firstRecommended;
        } else difference = secondSeeders - firstSeeders;
        if (difference) return difference;

        difference = secondSeeders - firstSeeders;
        if (difference) return difference;
        difference = secondQualityScore - firstQualityScore;
        if (difference) return difference;
        difference = firstSize - secondSize;
        if (difference) return difference;
        difference = String(first.provider || '').localeCompare(String(second.provider || ''), 'ru', { sensitivity: 'base' });
        if (difference) return difference;
        difference = String(first.title || '').localeCompare(String(second.title || ''), 'ru', { sensitivity: 'base' });
        return difference || String(first.sourceId || '').localeCompare(String(second.sourceId || ''));
    }

    getVisibleTorrentSources(sources = this.torrentSources) {
        const qualityFilter = this.torrentQualityFilter || 'all';
        const languageFilter = this.torrentLanguageFilter || 'all';
        return this.deduplicateTorrentSources(sources)
            .filter(source => qualityFilter === 'all' || this.getTorrentQualityBucket(source) === qualityFilter)
            .filter(source => this.hasRequestedTorrentLanguage(source, languageFilter))
            .slice()
            .sort((first, second) => this.compareTorrentSources(first, second));
    }

    hasRequestedTorrentLanguage(source = {}, filter = 'all') {
        if (filter === 'all') return true;
        const languages = new Set(this.getTorrentSourceLanguages(source).audioLanguages);
        if (filter === 'unknown') return languages.size === 0;
        if (filter === 'bilingual') return languages.has('ru') && languages.has('en');
        return languages.has(filter);
    }

    getTorrentSourceLanguageLabel(source = {}) {
        const metadata = this.getTorrentSourceLanguages(source);
        const languages = new Set(metadata.audioLanguages);
        if (languages.has('ru') && languages.has('en')) return 'RU + EN';
        if (languages.has('ru')) return 'RU';
        if (languages.has('en')) return 'EN';
        if (metadata.subtitleLanguages.length) return 'Субтитры';
        return 'Язык не указан';
    }

    getTorrentMovieKey(movie = this.selectedMovie) {
        if (!movie) return '';
        const id = String(this.getMediaPlayerTmdbId(movie) || movie.kinopoiskId || movie.id || '');
        return this.isTorrentMovie(movie) ? id : `tv:${id}`;
    }

    getTorrentPlaybackIdentity(movie = this.selectedMovie) {
        const mediaType = this.isTorrentMovie(movie) ? 'movie' : 'tv';
        const selection = this.playbackController?.getSelection?.();
        return { mediaType, tmdbId: this.getMediaPlayerTmdbId(movie),
            title: movie?.name || movie?.nameRu || movie?.alternativeName,
            year: movie?.year,
            ...(mediaType === 'tv' ? { seasonNumber: selection?.seasonNumber ?? undefined,
                episodeNumber: selection?.episodeNumber ?? undefined } : {}) };
    }

    clearTorrentFileSelection(restoreFocus = true) {
        this.torrentPlaybackGeneration = (this.torrentPlaybackGeneration || 0) + 1;
        this.torrentPreparedSource = null;
        this.torrentStartingFileId = null;
        const picker = this.elements?.torrentSourcePanel?.querySelector('#torrentFilePicker');
        if (picker) picker.hidden = true;
        // «Назад» from the files: the release is no longer being prepared.
        if (!this.torrentPlaybackSession) this.torrentPrepSourceId = null;
        if (!this.torrentPlaybackSession && this.torrentSelectedSourceId) {
            this.torrentSelectedSourceId = null;
            this.renderTorrentSources(this.torrentSources);
        }
        if (restoreFocus) {
            this.setTorrentSourceStatus('Выберите раздачу.');
            this.elements?.torrentSourceList?.querySelector('.torrent-source-card__select')?.focus();
        }
    }

    showTorrentFileSelection(sourceId, files = [], identity = this.getTorrentPlaybackIdentity(), recommendedFileId = null) {
        const picker = this.elements?.torrentSourcePanel?.querySelector('#torrentFilePicker');
        if (!picker) return;
        picker.hidden = false;
        // The file choice comes before the steps: a picked file starts them again.
        this.syncTorrentPrepCard?.();
        const isMovie = identity.mediaType !== 'tv';
        const recommended = files.some(file => file.fileId === recommendedFileId) ? recommendedFileId : null;
        // A disc release lists menus and extras beside the film: put the service's pick first,
        // then the longest (or largest) files, so the film is never buried among numbered .m2ts parts.
        const length = file => (Number(file.durationSeconds) > 0 ? Number(file.durationSeconds) : null);
        const ordered = isMovie
            ? files.slice().sort((first, second) => Number(second.fileId === recommended) - Number(first.fileId === recommended)
                || (length(first) && length(second) ? length(second) - length(first) : 0)
                || (Number(second.sizeBytes) || 0) - (Number(first.sizeBytes) || 0))
            : files;
        // Same-named clips of several discs differ only by their folder.
        const folders = new Set(files.map(file => this.getTorrentFileFolder(file)));
        const showFolders = folders.size > 1;
        const list = picker.querySelector('[data-torrent-files-list]');
        list.replaceChildren();
        for (const file of ordered) {
            const row = document.createElement('div');
            row.setAttribute('role', 'listitem');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'torrent-file-picker__file';
            button.dataset.torrentFileId = file.fileId;
            if (file.fileId === recommended) button.dataset.recommended = 'true';
            const head = document.createElement('span');
            head.className = 'torrent-file-picker__head';
            const title = document.createElement('span');
            title.className = 'torrent-file-picker__name';
            title.textContent = file.name;
            const badge = document.createElement('span');
            badge.className = 'torrent-file-picker__badge';
            badge.hidden = true;
            head.append(title, badge);
            const kind = isMovie ? this.getTorrentFileKind(file) : '';
            const details = document.createElement('span');
            details.className = 'torrent-file-picker__meta';
            details.textContent = [file.seasonNumber != null && file.episodeNumber != null
                ? `S${String(file.seasonNumber).padStart(2, '0')}E${String(file.episodeNumber).padStart(2, '0')}` : '',
            kind, this.formatTorrentFileDuration(file.durationSeconds), this.formatTorrentBytes(file.sizeBytes),
            isMovie && !kind && file.fileId === recommended ? 'самый большой файл — обычно это сам фильм' : '']
                .filter(Boolean).join(' · ');
            button.append(head, details);
            const tracks = this.getTorrentFileTracksText(file);
            if (tracks) {
                const line = document.createElement('span');
                line.className = 'torrent-file-picker__tracks';
                line.textContent = tracks;
                button.append(line);
            }
            const folder = showFolders ? this.getTorrentFileFolder(file) : '';
            if (folder) {
                const line = document.createElement('span');
                line.className = 'torrent-file-picker__folder';
                line.textContent = `Папка: ${folder}`;
                button.append(line);
            }
            row.append(button);
            list.append(row);
        }
        this.torrentPreparedSource = { sourceId, files, identity, recommendedFileId: recommended };
        this.torrentStartingFileId = null;
        this.syncTorrentFilePicker();
        this.focusTorrentRegion(picker);
    }

    getTorrentFilePickerHint(prepared = this.torrentPreparedSource) {
        const identity = prepared?.identity || {};
        const files = prepared?.files || [];
        const starting = files.find(file => file.fileId === this.torrentStartingFileId);
        if (starting) {
            return `Запускаем «${starting.name}», ${this.formatTorrentBytes(starting.sizeBytes)}. Пока идёт подключение, можно выбрать другой файл.`;
        }
        if (identity.mediaType === 'tv') {
            return `Сезон ${identity.seasonNumber ?? '—'}, серия ${identity.episodeNumber ?? '—'}. Проверьте название файла перед запуском.`;
        }
        if (files.some(file => /\.m2ts$/i.test(file.name))) {
            return files.some(file => file.durationSeconds > 0)
                ? 'Это копия Blu-ray-диска: файлы пронумерованы, поэтому у каждого указаны длина и озвучки. Фильм — самый длинный.'
                : 'Это копия Blu-ray-диска: фильм — самый большой файл, остальные обычно меню, трейлеры и доп. материалы.';
        }
        return prepared?.recommendedFileId
            ? 'Выберите видео для просмотра. Первый в списке файл — скорее всего, сам фильм.'
            : 'Выберите видео для просмотра.';
    }

    // What a film release's file is, judged by its length: the film, an extra or a menu-length clip.
    getTorrentFileKind(file = {}) {
        const seconds = Number(file.durationSeconds);
        if (!(seconds > 0)) return '';
        if (seconds >= 60 * 60) return 'Фильм целиком';
        if (seconds >= 3 * 60) return 'Доп. материал';
        return 'Короткий ролик';
    }

    formatTorrentFileDuration(value) {
        const seconds = Math.round(Number(value));
        if (!(seconds > 0)) return '';
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        if (hours) return minutes ? `${hours} ч ${minutes} мин` : `${hours} ч`;
        if (minutes) return `${minutes} мин`;
        return `${seconds} с`;
    }

    // "Озвучка: русский ×3, японский · Субтитры: русский" from the disc's own track list.
    getTorrentFileTracksText(file = {}) {
        const summarize = codes => {
            const counts = new Map();
            let unnamed = 0;
            for (const code of codes) {
                const name = this.getTorrentTrackLanguageName(code)?.toLocaleLowerCase('ru');
                if (name) counts.set(name, (counts.get(name) || 0) + 1);
                else unnamed += 1;
            }
            const parts = [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name));
            const noun = Utils.selectRussianPlural(unnamed, ['дорожка', 'дорожки', 'дорожек']);
            if (unnamed && counts.size) parts.push(`ещё ${unnamed} без языка`);
            else if (unnamed) parts.push(unnamed === 1 ? 'язык не указан' : `${unnamed} ${noun}, язык не указан`);
            return parts.join(', ');
        };
        const audio = summarize((Array.isArray(file.audioTracks) ? file.audioTracks : []).map(track => track?.language));
        const subtitles = summarize(Array.isArray(file.subtitleLanguages) ? file.subtitleLanguages : []);
        return [audio && `Озвучка: ${audio}`, subtitles && `Субтитры: ${subtitles}`].filter(Boolean).join(' · ');
    }

    // The folder a file sits in, without the disc's own BDMV/STREAM levels.
    getTorrentFileFolder(file = {}) {
        const parts = String(file.path || '').split('/').filter(Boolean).slice(0, -1);
        if (parts.length >= 2 && /^stream$/i.test(parts.at(-1)) && /^bdmv$/i.test(parts.at(-2))) parts.splice(-2, 2);
        return parts.at(-1) || '';
    }

    getTorrentPlayingFileId(sourceId = this.torrentPreparedSource?.sourceId) {
        const args = this.torrentPlaybackSourceArgs;
        const session = this.torrentPlaybackSession;
        return session?.sessionId && args?.sessionId === session.sessionId && args.sourceId === sourceId
            ? args.fileId || null : null;
    }

    // Marks what each file is doing: the one starting, the one on screen and the suggested one.
    syncTorrentFilePicker() {
        const picker = this.elements?.torrentSourcePanel?.querySelector('#torrentFilePicker');
        const prepared = this.torrentPreparedSource;
        if (!picker || !prepared) return;
        const startingFileId = this.torrentStartingFileId || null;
        const playingFileId = this.getTorrentPlayingFileId(prepared.sourceId);
        const labels = { starting: 'Запускаем…', playing: 'Сейчас играет', recommended: 'Рекомендуем' };
        picker.querySelectorAll('[data-torrent-file-id]').forEach(button => {
            const fileId = button.dataset.torrentFileId;
            const state = fileId === startingFileId ? 'starting'
                : fileId === playingFileId ? 'playing'
                    : button.dataset.recommended === 'true' ? 'recommended' : '';
            if (state) button.dataset.state = state;
            else delete button.dataset.state;
            button.classList.toggle('is-current', state === 'starting' || state === 'playing');
            if (state === 'playing') button.setAttribute('aria-current', 'true');
            else button.removeAttribute('aria-current');
            if (state === 'starting') button.setAttribute('aria-busy', 'true');
            else button.removeAttribute('aria-busy');
            const badge = button.querySelector('.torrent-file-picker__badge');
            if (badge) {
                badge.textContent = labels[state] || '';
                badge.hidden = !state;
            }
        });
        const hint = picker.querySelector('[data-torrent-files-hint]');
        if (hint) hint.textContent = this.getTorrentFilePickerHint(prepared);
    }

    // The file already on screen is not restarted from the beginning: the choice just closes.
    chooseTorrentFile(fileId) {
        const prepared = this.torrentPreparedSource;
        if (!prepared || !fileId) return Promise.resolve(false);
        // Also cancels a start of another file that is still connecting.
        if (fileId === this.getTorrentPlayingFileId(prepared.sourceId)) {
            this.clearTorrentFileSelection(false);
            this.setTorrentSourceStatus('');
            this.focusTorrentRegion(this.elements?.videoContainer);
            return Promise.resolve(true);
        }
        return this.startTorrentPlayback(prepared.sourceId, fileId);
    }

    getTorrentActiveDownload() {
        const downloadId = this.torrentActiveContext?.downloadId;
        if (!downloadId) return null;
        return this.torrentDownloads.find(download => String(download.id) === String(downloadId)) || null;
    }

    setTorrentActiveContext(context = null) {
        if (!context) {
            this.torrentActiveContext = null;
            return;
        }
        this.torrentActiveContext = {
            movieKey: context.movieKey || this.getTorrentMovieKey(),
            sourceId: context.sourceId || null,
            downloadId: context.downloadId || null,
            title: context.title || 'Без названия',
            provider: context.provider || 'MediaPlayer',
            quality: context.quality || 'Качество не указано',
            sizeBytes: Number.isFinite(Number(context.sizeBytes)) ? Number(context.sizeBytes) : null
        };
    }

    ensureTorrentActiveContextFromDownloads(movie = this.selectedMovie) {
        if (!movie) return null;
        const movieKey = this.getTorrentMovieKey(movie);
        if (this.torrentActiveContext?.movieKey === movieKey && this.torrentActiveContext?.downloadId) {
            return this.getTorrentActiveDownload();
        }

        const active = this.getMatchingTorrentDownloads(this.torrentDownloads, movie)
            .filter(download => ['starting', 'downloading', 'paused', 'error'].includes(download.status));
        if (active.length !== 1) return null;

        const download = active[0];
        this.setTorrentActiveContext({
            movieKey,
            downloadId: download.id,
            title: download.title,
            provider: download.provider,
            quality: download.quality,
            sizeBytes: download.sizeBytes || download.totalBytes
        });
        return download;
    }

    resolveTorrentActiveDownload() {
        const context = this.torrentActiveContext;
        if (!context || context.downloadId) return this.getTorrentActiveDownload();

        const candidates = this.getMatchingTorrentDownloads()
            .filter(download => ['starting', 'downloading', 'paused', 'error', 'complete'].includes(download.status))
            .filter(download => String(download.title || '') === String(context.title || ''))
            .filter(download => String(download.provider || '') === String(context.provider || ''))
            .filter(download => String(download.quality || '') === String(context.quality || ''))
            .filter(download => {
                const contextSize = Number(context.sizeBytes);
                const downloadSize = Number(download.sizeBytes || download.totalBytes);
                return Number.isFinite(contextSize) && Number.isFinite(downloadSize)
                    ? contextSize === downloadSize
                    : !Number.isFinite(contextSize) && !Number.isFinite(downloadSize);
            });

        if (candidates.length !== 1) return null;
        context.downloadId = candidates[0].id;
        return candidates[0];
    }

    getTorrentProgressFromDownload(download = this.getTorrentActiveDownload()) {
        if (!download) return { state: 'starting' };
        return {
            state: download.status || 'starting',
            progress: download.progress,
            downloadSpeedBytesPerSecond: download.downloadSpeedBytesPerSecond,
            peers: download.peers,
            timeRemainingSeconds: download.timeRemainingSeconds,
            playable: download.playable === true,
            errorMessage: download.errorMessage
        };
    }

    updateTorrentSourceSummary() {
        if (this.torrentSearchState.status === 'error') return;
        const found = this.torrentSearchState.found || this.torrentSources.length;
        const visible = this.getVisibleTorrentSources().length;
        const isRunning = this.torrentSearchState.status === 'running';
        if (!found && this.torrentSearchState.status === 'idle') {
            // A copy opened from Downloads plays without a search; nothing was looked for yet.
            this.setTorrentSourceStatus('Другие раздачи не искали. Чтобы найти, нажмите «Искать заново».', 'quiet');
            return;
        }
        if (!found) {
            // The empty block in the list says this visually.
            this.setTorrentSourceStatus(
                isRunning ? 'Ищем раздачи…' : 'Для этого фильма раздачи не найдены.',
                isRunning ? '' : 'quiet'
            );
            return;
        }
        if (isRunning) {
            this.setTorrentSourceStatus(`Найдено раздач: ${found} · поиск продолжается`);
            return;
        }
        // The tab already shows the total; only a narrowed list needs a visible line.
        if (visible !== found) {
            this.setTorrentSourceStatus(`Подходит: ${visible} из ${found}`);
            return;
        }
        this.setTorrentSourceStatus(`Найдено раздач: ${found}`, 'quiet');
    }

    getTorrentSourceHeadline(source = {}) {
        const parts = String(this.getTorrentQualityDetails(source).label || '').split(' · ').filter(Boolean);
        const named = { '2160p': '4K', '1440p': '2K' };
        const resolution = /^\d{3,4}p$/.test(parts[0] || '') ? parts.shift() : null;
        if (resolution) return { lead: named[resolution] || resolution, detail: parts.join(' · ') };
        return { lead: parts.shift() || 'Качество не указано', detail: parts.join(' · ') };
    }

    createTorrentSourceEmptyState(title, text, button) {
        const empty = document.createElement('div');
        empty.className = 'torrent-source-empty';
        empty.setAttribute('role', 'status');
        const heading = document.createElement('h4');
        heading.textContent = title;
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        const action = document.createElement('button');
        action.type = 'button';
        action.textContent = button.label;
        action.setAttribute(button.attribute, '');
        empty.append(heading, paragraph, action);
        return empty;
    }

    renderTorrentSources(sources = []) {
        const list = this.elements?.torrentSourceList;
        if (!list) return;
        list.replaceChildren();
        const availableSources = this.deduplicateTorrentSources(sources);
        const visibleSources = this.getVisibleTorrentSources(availableSources);
        const hasNoFilters = (this.torrentQualityFilter || 'all') === 'all' && (this.torrentLanguageFilter || 'all') === 'all';
        const canRecommend = hasNoFilters && (this.torrentSort || 'recommended') === 'recommended';
        const currentSourceId = this.torrentSelectedSourceId;
        // «Кинозал»: three choices (fast start, best quality, least space) and «Все раздачи (N) ›»;
        // every release with its filters is the second screen. The three ignore the filters.
        const picks = this.getTorrentPicks(availableSources);
        const showPicks = (this.torrentPanelView || 'picks') === 'picks' && picks.length > 0;
        const panel = this.elements?.torrentSourcePanel;
        if (panel?.dataset) {
            panel.dataset.view = showPicks ? 'picks' : 'all';
            panel.dataset.hasPicks = String(picks.length > 0);
        }
        if (showPicks) {
            const block = document.createElement('div');
            block.className = 'torrent-picks';
            block.setAttribute('role', 'listitem');
            for (const pick of picks) block.appendChild(this.createTorrentPickCard(pick, currentSourceId));
            const more = document.createElement('div');
            more.className = 'torrent-picks__more';
            more.setAttribute('role', 'listitem');
            const all = document.createElement('button');
            all.type = 'button';
            all.className = 'torrent-picks__all';
            all.dataset.torrentView = 'all';
            all.textContent = `Все раздачи (${availableSources.length}) ›`;
            more.append(all);
            const saved = this.selectedMovie ? this.getMatchingTorrentDownloads().length : 0;
            if (saved) {
                const downloads = document.createElement('button');
                downloads.type = 'button';
                downloads.className = 'torrent-picks__all';
                downloads.dataset.torrentView = 'all';
                downloads.dataset.torrentViewTab = 'downloads';
                downloads.textContent = `Уже скачано (${saved}) ›`;
                more.append(downloads);
            }
            list.append(block, more);
            this.syncTorrentPanelChrome();
            this.updateTorrentSourceSummary();
            this.syncHeroDownloadButton?.();
            return;
        }
        visibleSources.forEach((source, index) => {
            const sourceId = typeof source?.sourceId === 'string' ? source.sourceId : '';
            if (!sourceId) return;
            const seeders = this.getTorrentNumber(source.seeders, 0);
            const language = this.getTorrentSourceLanguageLabel(source);
            const sizeText = this.formatTorrentBytes(source.sizeBytes);
            const providerName = String(source.provider || 'Неизвестный индексер');
            const releaseTitle = String(source.title || 'Без названия');
            const { lead, detail } = this.getTorrentSourceHeadline(source);

            const item = document.createElement('article');
            item.className = 'torrent-source-card-item';
            item.setAttribute('role', 'listitem');

            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'torrent-source-card';
            card.classList.add('torrent-source-card__select');
            card.setAttribute('data-source-id', sourceId);
            card.title = releaseTitle;
            card.setAttribute('aria-label', `Открыть раздачу: ${[lead, detail, language, sizeText, providerName].filter(Boolean).join(', ')}, сидов: ${seeders}. ${releaseTitle}`);
            if (sourceId === currentSourceId) {
                card.classList.add('is-current');
                card.setAttribute('aria-current', 'true');
            }

            const main = document.createElement('span');
            main.className = 'torrent-source-card__main';

            const head = document.createElement('span');
            head.className = 'torrent-source-card__head';
            // The square already shows the picture; the row leads with the release kind when known.
            const leadText = document.createElement('span');
            leadText.className = `torrent-source-card__lead${detail ? ' is-repeated' : ''}`;
            leadText.textContent = lead;
            head.append(leadText);
            if (detail) {
                const quality = document.createElement('span');
                quality.className = 'torrent-source-card__quality';
                quality.textContent = detail;
                head.append(' ', quality);
            }
            // A release nobody seeds must not be advertised as the best choice.
            if (canRecommend && index === 0 && seeders >= 5) {
                const badge = document.createElement('span');
                badge.className = 'torrent-source-card__badge';
                badge.textContent = 'Рекомендуем';
                head.append(badge);
            }

            // «Все раздачи» (mockup): a square with the picture, the release and its tags,
            // its size and reliability, how many share it, and «Смотреть».
            const square = document.createElement('span');
            square.className = `torrent-source-card__square${lead === '4K' ? ' is-top' : ''}`;
            square.setAttribute('aria-hidden', 'true');
            square.textContent = /^d{3,4}p$/.test(lead) ? lead.slice(0, -1) : lead;

            const line = document.createElement('span');
            line.className = 'torrent-source-card__line';
            const meta = document.createElement('span');
            meta.className = 'torrent-source-card__meta';
            meta.textContent = [language, providerName].join(' · ');
            const title = document.createElement('span');
            title.className = 'torrent-source-card__title';
            title.textContent = releaseTitle;
            line.append(meta, ' · ', title);

            main.append(head, line);

            const side = document.createElement('span');
            side.className = 'torrent-source-card__side';
            const size = document.createElement('span');
            size.className = 'torrent-source-card__size';
            size.textContent = sizeText;
            side.append(size, this.createTorrentHealthBars(seeders));

            const start = document.createElement('span');
            start.className = 'torrent-source-card__start';
            const startLabel = document.createElement('span');
            startLabel.textContent = 'раздают';
            const seeds = document.createElement('span');
            seeds.className = `torrent-source-card__seeds${seeders <= 2 ? ' is-low' : ''}`;
            seeds.title = `Сиды: ${seeders}, личеры: ${this.getTorrentNumber(source.leechers, '—')}`;
            seeds.append(String(seeders));
            start.append(startLabel, seeds);

            const watch = document.createElement('span');
            watch.className = 'torrent-source-card__watch';
            watch.setAttribute('aria-hidden', 'true');
            watch.textContent = sourceId === currentSourceId ? 'Запускаем…' : 'Смотреть';

            card.append(square, main, side, start, watch);
            item.appendChild(card);
            list.appendChild(item);
        });
        const note = this.elements?.torrentSourcePanel?.querySelector?.('#torrentSourceNote');
        if (note) note.hidden = !visibleSources.length;
        const searchStatus = this.torrentSearchState?.status;
        if (!visibleSources.length && availableSources.length) {
            list.appendChild(hasNoFilters
                ? this.createTorrentSourceEmptyState('Подходящих раздач нет', 'Попробуйте искать заново.', { label: 'Искать снова', attribute: 'data-torrent-retry' })
                : this.createTorrentSourceEmptyState(
                    'По выбранным фильтрам раздач нет',
                    `Всего найдено: ${availableSources.length}. Выберите другой язык или формат.`,
                    { label: 'Сбросить фильтры', attribute: 'data-torrent-reset-filters' }
                ));
        } else if (!availableSources.length && searchStatus === 'completed') {
            list.appendChild(this.createTorrentSourceEmptyState(
                'Раздачи не найдены',
                'Трекеры ничего не вернули. Попробуйте позже или проверьте индексеры в настройках.',
                { label: 'Искать снова', attribute: 'data-torrent-retry' }
            ));
        } else if (!availableSources.length && searchStatus === 'error') {
            list.appendChild(this.createTorrentSourceEmptyState(
                'Поиск не удался',
                'Причина указана выше.',
                { label: 'Повторить', attribute: 'data-torrent-retry' }
            ));
        }
        this.syncTorrentPanelChrome();
        this.updateTorrentSourceSummary();
        this.syncHeroDownloadButton?.();
    }

    /** Four bars for how many share a release: the more, the sooner it starts and the fewer pauses. */
    createTorrentHealthBars(seeders) {
        const level = seeders >= 100 ? 4 : seeders >= 30 ? 3 : seeders >= 8 ? 2 : seeders >= 1 ? 1 : 0;
        const bars = document.createElement('span');
        bars.className = 'torrent-health';
        bars.setAttribute('role', 'img');
        bars.setAttribute('aria-label', `Надёжность ${level} из 4`);
        for (let index = 1; index <= 4; index += 1) {
            const bar = document.createElement('i');
            if (index <= level) bar.className = 'is-on';
            bars.append(bar);
        }
        return bars;
    }

    /**
     * The three cards of the torrent picker: the release that starts soonest (most seeders at a
     * good size), the best picture with enough seeders, and the smallest decent copy. Each
     * release appears once; a card is left out when nothing fits it.
     * @returns {Array<{kind:string, label:string, reason:string, source:object}>}
     */
    getTorrentPicks(sources = []) {
        const list = (Array.isArray(sources) ? sources : []).filter(source => typeof source?.sourceId === 'string' && source.sourceId);
        if (list.length < 2) return [];
        const seeds = source => this.getTorrentNumber(source.seeders, 0);
        const rank = source => this.getTorrentQualityRank(source);
        const size = source => (Number(source.sizeBytes) > 0 ? Number(source.sizeBytes) : Infinity);
        const alive = list.filter(source => seeds(source) >= 3);
        const pool = alive.length ? alive : list;
        const used = new Set();
        const take = (candidates) => {
            const pick = candidates.find(source => !used.has(source.sourceId));
            if (pick) used.add(pick.sourceId);
            return pick || null;
        };
        const decent = pool.filter(source => rank(source) >= 1);
        const best = take([...pool].filter(source => seeds(source) >= 5 || pool.length === list.length)
            .sort((a, b) => rank(b) - rank(a) || seeds(b) - seeds(a)));
        const fast = take([...(decent.length ? decent : pool)].filter(source => size(source) <= 8 * 1024 ** 3 || !decent.length)
            .sort((a, b) => seeds(b) - seeds(a) || size(a) - size(b)));
        const small = take([...(decent.length ? decent : pool)].sort((a, b) => size(a) - size(b) || seeds(b) - seeds(a)));
        return [
            fast && { kind: 'fast', label: 'Быстрый старт', reason: 'Больше всего сидов: начнётся раньше', source: fast },
            best && { kind: 'best', label: 'Лучшее качество', reason: 'Самая высокая чёткость', source: best },
            small && { kind: 'small', label: 'Экономно', reason: 'Меньше всего места на диске', source: small }
        ].filter(Boolean);
    }

    /**
     * One of the three cards (mockup): what it is for, the picture in large type, size and dub,
     * how many share it, why it was chosen, and «Смотреть». «Лучшее качество» is the marked one.
     */
    createTorrentPickCard({ kind, label, reason, source }, currentSourceId = null) {
        const { lead, detail } = this.getTorrentSourceHeadline(source);
        const card = document.createElement('div');
        card.className = `torrent-pick torrent-pick--${kind}`;
        card.setAttribute('role', 'group');
        card.setAttribute('aria-label', label);
        card.title = String(source.title || '');
        if (source.sourceId === currentSourceId) card.setAttribute('aria-current', 'true');
        const name = document.createElement('span');
        name.className = 'torrent-pick__label';
        name.textContent = label;
        const quality = document.createElement('b');
        quality.className = 'torrent-pick__quality';
        quality.textContent = [lead, /\bHDR\b/i.test(detail) ? 'HDR' : ''].filter(Boolean).join(' ');
        const facts = document.createElement('span');
        facts.className = 'torrent-pick__facts';
        const language = this.getTorrentSourceLanguageLabel(source);
        facts.textContent = [this.formatTorrentBytes(source.sizeBytes), language === 'Язык не указан' ? '' : language.toLowerCase()]
            .filter(Boolean).join(' · ');
        const seeders = this.getTorrentNumber(source.seeders, 0);
        const swarm = document.createElement('span');
        swarm.className = 'torrent-pick__facts';
        swarm.textContent = [detail, `раздают ${seeders}`].filter(Boolean).join(' · ');
        const why = document.createElement('small');
        why.className = 'torrent-pick__reason';
        why.textContent = reason;
        const watch = document.createElement('button');
        watch.type = 'button';
        watch.className = 'torrent-pick__watch torrent-source-card__select';
        watch.setAttribute('data-source-id', source.sourceId);
        watch.textContent = source.sourceId === currentSourceId ? 'Запускаем…' : 'Смотреть';
        watch.setAttribute('aria-label', `Смотреть: ${label}, ${[quality.textContent, facts.textContent, swarm.textContent].filter(Boolean).join(', ')}`);
        const later = document.createElement('button');
        later.type = 'button';
        later.className = 'torrent-pick__later';
        later.dataset.torrentLater = source.sourceId;
        later.textContent = 'Скачать на потом';
        later.setAttribute('aria-label', `Скачать на потом: ${label}, ${quality.textContent}`);
        card.append(name, quality, facts, swarm, why, watch, later);
        return card;
    }

    /**
     * «Скачать на потом»: the release goes to Downloads without playing here. MediaPlayer 0.1.9+
     * starts it directly (POST /api/downloads, capability downloads.start); an older service
     * makes the download record only with a playback session, so one is opened and revoked at
     * once and the download carries on by itself, as after the player closes. The picker
     * closes and a toast leads to Downloads.
     */
    async downloadTorrentForLater(sourceId) {
        const source = (this.torrentSources || []).find(candidate => candidate?.sourceId === sourceId);
        const movie = this.selectedMovie;
        if (!source || !movie || !this.mediaPlayerService || this.torrentLaterSourceId) return false;
        const button = this.elements?.torrentSourcePanel?.querySelector?.(`[data-torrent-later="${CSS.escape(sourceId)}"]`);
        this.torrentLaterSourceId = sourceId;
        if (button) { button.disabled = true; button.textContent = 'Ставим в загрузки…'; }
        const identity = this.getTorrentPlaybackIdentity(movie);
        try {
            let fileId = null;
            if (this.mediaPlayerService.capabilities?.playback?.fileSelection === true) {
                const prepared = await this.mediaPlayerService.preparePlayback({ sourceId, ...identity });
                const exact = identity.mediaType === 'tv' ? prepared.files.filter(file => file.seasonNumber === identity.seasonNumber
                    && file.episodeNumber === identity.episodeNumber) : [];
                fileId = identity.mediaType === 'movie'
                    ? (prepared.files.length === 1 ? prepared.files[0].fileId : prepared.recommendedFileId)
                    : exact.length === 1 ? exact[0].fileId : null;
                // Which video of a release with several is not guessed: «Смотреть» asks.
                if (!fileId) throw new Error('В раздаче несколько видео: нажмите «Смотреть», чтобы выбрать нужное.');
            }
            if (this.mediaPlayerService.capabilities?.downloads?.start === true) {
                await this.mediaPlayerService.startDownload({ sourceId, ...identity, fileId });
            } else {
                const session = await this.mediaPlayerService.createPlaybackSession({ sourceId, ...identity, fileId });
                await this.mediaPlayerService.revokePlaybackSession(session.sessionId).catch(() => undefined);
            }
            this.closeTorrentPicker();
            const { lead } = this.getTorrentSourceHeadline(source);
            const openDownloads = () => {
                const url = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('src/pages/downloads/downloads.html') : '../downloads/downloads.html';
                if (typeof chrome !== 'undefined' && chrome.tabs?.create) chrome.tabs.create({ url });
                else window.open(url, '_blank', 'noopener');
            };
            window.Utils?.showToast?.(`Скачивается${lead && lead !== 'Качество не указано' ? ` · ${lead}` : ''}`, 'success', 5000,
                { actionLabel: 'Все загрузки ›', onAction: openDownloads });
            void this.refreshTorrentDownloads?.();
            return true;
        } catch (error) {
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            if (button) { button.disabled = false; button.textContent = 'Скачать на потом'; }
            return false;
        } finally {
            this.torrentLaterSourceId = null;
        }
    }

    /** «Все раздачи» and back to the three; `tab` opens the saved downloads at once. */
    setTorrentPanelView(view, { tab = null } = {}) {
        this.torrentPanelView = view === 'all' ? 'all' : 'picks';
        if (this.torrentPanelView === 'all') this.setTorrentPanelTab(tab === 'downloads' ? 'downloads' : 'sources');
        this.renderTorrentSources(this.torrentSources);
        const panel = this.elements?.torrentSourcePanel;
        const target = this.torrentPanelView === 'all'
            ? panel?.querySelector(tab === 'downloads' ? '#torrentTabDownloads' : '.torrent-back')
            : panel?.querySelector('.torrent-pick__watch');
        (target && target.getClientRects?.().length ? target : panel)?.focus?.();
    }

    /**
     * The steps while a chosen release gets ready, centred over the picture (mockup): connect,
     * read the release, check the codecs, prepare the first piece. It goes away once the film
     * plays, on an error, or on «Выбрать другую раздачу» (the start goes on until another pick).
     */
    syncTorrentPrepCard(progress = this.latestTorrentPlaybackProgress || {}) {
        const card = this.elements?.torrentPrepCard;
        const panel = this.elements?.torrentSourcePanel;
        if (!card || !panel) return;
        const pickingFile = this.elements?.torrentFilePicker ? !this.elements.torrentFilePicker.hidden
            : panel.querySelector?.('#torrentFilePicker')?.hidden === false;
        const show = Boolean(this.torrentPrepSourceId) && !this.torrentPrepDismissed && !pickingFile
            && !panel.classList.contains('is-collapsed');
        card.hidden = !show;
        if (panel.dataset) panel.dataset.preparing = String(show);
        if (!show) return;
        const state = this.torrentPlaybackSession ? this.getTorrentWorkspaceState(progress) : 'connecting';
        const step = { connecting: 0, starting: 0, metadata: 1, probing: 2 }[state] ?? 3;
        const names = ['Подключаемся к раздаче', 'Получаем данные раздачи', 'Проверяем кодеки', 'Готовим первый фрагмент'];
        const steps = this.elements.torrentPrepSteps;
        if (steps && steps.dataset.step !== String(step)) {
            steps.dataset.step = String(step);
            const check = window.Icons?.CHECK || '';
            steps.replaceChildren(...names.map((name, index) => {
                const item = document.createElement('li');
                item.className = index < step ? 'is-done' : index === step ? 'is-now' : '';
                item.innerHTML = index < step ? check : '<span class="torrent-prep-card__dot" aria-hidden="true"></span>';
                item.append(index === step ? `${name}…` : name);
                return item;
            }));
        }
        const context = this.torrentActiveContext || {};
        const { lead } = this.getTorrentSourceHeadline({ title: context.title, quality: context.quality });
        if (this.elements.torrentPrepNote) {
            this.elements.torrentPrepNote.textContent = [[lead !== 'Качество не указано' ? lead : '', this.formatTorrentBytes(context.sizeBytes)]
                .filter(Boolean).join(' · '), 'загрузка пойдёт дальше сама'].filter(Boolean).join(' — ');
        }
    }

    dismissTorrentPrep() {
        this.torrentPrepDismissed = true;
        this.syncTorrentPrepCard();
        this.elements?.torrentSourcePanel?.querySelector('.torrent-pick__watch, .torrent-source-card__select')?.focus?.();
    }

    /**
     * «Скачано 38%» under the source pill while a torrent is the source, and its small window:
     * the copy, its progress, pause or resume, delete, the releases, all downloads.
     */
    syncTorrentDownloadPill() {
        const group = this.elements?.torrentDownloadPillGroup;
        if (!group) return;
        const download = this.getTorrentActiveDownload?.() || null;
        const progress = download ? this.getTorrentProgressFromDownload(download) : (this.latestTorrentPlaybackProgress || {});
        // Only while the torrent's own video is on screen; another source hides it.
        const active = Boolean(this.torrentActiveContext) && Boolean(this.torrentPlaybackVideo?.isConnected);
        group.hidden = !active;
        if (!active) {
            this.toggleTorrentDownloadPopover?.(false);
            this.syncHeroDownloadButton?.();
            return;
        }
        const raw = Number(progress.progress);
        const percent = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw <= 1 ? raw * 100 : raw)) : null;
        const state = this.getTorrentWorkspaceState(progress);
        const done = percent >= 100 || state === 'complete';
        const rate = Number(progress.downloadSpeedBytesPerSecond) > 0 ? this.formatTorrentRate(progress.downloadSpeedBytesPerSecond) : '';
        // «Скачано 38% · 4,2 МБ/с» at the picture's top right, a filling square before it.
        const label = state === 'paused' ? `Скачано ${Math.floor(percent || 0)}% · пауза`
            : done ? 'Скачано полностью'
                : percent === null ? 'Загрузка…' : [`Скачано ${Math.floor(percent)}%`, rate].filter(Boolean).join(' · ');
        if (this.elements.torrentDownloadPillLabel) this.elements.torrentDownloadPillLabel.textContent = label;
        this.elements.torrentDownloadPillRing?.style.setProperty('--dl', `${done ? 100 : (percent || 0).toFixed(1)}%`);
        const context = this.torrentActiveContext || {};
        if (this.elements.torrentDownloadPopoverFilm) {
            this.elements.torrentDownloadPopoverFilm.textContent = this.selectedMovie?.nameRu || this.selectedMovie?.name || 'Загрузка';
        }
        if (this.elements.torrentDownloadPopoverTitle) {
            const lead = this.getTorrentSourceHeadline({ title: context.title, quality: context.quality }).lead;
            this.elements.torrentDownloadPopoverTitle.textContent = [lead === 'Качество не указано' ? '' : lead,
                this.formatTorrentBytes(context.sizeBytes)].filter(Boolean).join(' · ');
        }
        if (this.elements.torrentDownloadPopoverBar) this.elements.torrentDownloadPopoverBar.style.width = `${(percent || 0).toFixed(1)}%`;
        if (this.elements.torrentDownloadPopoverMeta) {
            const left = this.formatTorrentTime(progress.timeRemainingSeconds);
            this.elements.torrentDownloadPopoverMeta.textContent = state === 'paused' ? `Пауза · скачано ${Math.floor(percent || 0)}%`
                : done ? 'Скачано полностью. Можно смотреть без интернета.'
                    : [percent === null ? '' : `Скачано ${Math.floor(percent)}%`, rate, left && left !== '—' ? `осталось ≈ ${left}` : '']
                        .filter(Boolean).join(' · ');
        }
        const pause = this.elements.torrentDownloadPopoverPause;
        if (pause) {
            pause.textContent = state === 'paused' ? 'Продолжить' : 'Пауза';
            pause.disabled = !download || percent >= 100;
        }
        // The pill under the title names the copy: «Торрент · 2160p».
        const pillLabel = typeof document !== 'undefined' ? document.querySelector('#sourcePopoverToggle .watch-entry-pill__label') : null;
        const lead = this.getTorrentSourceHeadline({ title: context.title, quality: context.quality }).lead;
        if (pillLabel && lead && lead !== 'Качество не указано') {
            pillLabel.textContent = `Торрент · ${lead === '4K' ? '2160p' : lead}`;
            pillLabel.dataset.torrentLabel = 'true';
        }
    }

    /**
     * «Скачать» joined to «Смотреть» on a film's page, once MediaPlayer is ready: a square that
     * names the best picture a search found for this film («4K», «1080p»), or only its icon before
     * one. The full «Скачать в 4K» stays in its accessible name and tooltip.
     */
    syncHeroDownloadButton() {
        const root = this.elements?.movieDetailsContainer || (typeof document !== 'undefined' ? document : null);
        const button = root?.querySelector?.('.hero-download-btn');
        const movie = this.selectedMovie;
        if (!button) return;
        const eligible = Boolean(movie && this.mediaPlayerReady && this.isTorrentMovie(movie) && this.isTorrentAvailable?.(movie));
        button.hidden = !eligible;
        if (!eligible) return;
        const key = this.getTorrentSearchKey(movie);
        // The picker's own search wins; until it runs, a quiet search made for this label.
        const found = this.torrentSearchKey === key
            ? this.deduplicateTorrentSources(this.torrentSources)
            : (this.heroTorrentPreview?.key === key ? this.deduplicateTorrentSources(this.heroTorrentPreview.sources) : []);
        if (this.torrentSearchKey !== key && this.heroTorrentPreview?.key !== key) this.scheduleHeroTorrentPreview(movie);
        const best = found.filter(source => this.getTorrentNumber(source.seeders, 0) >= 3)
            .reduce((top, source) => Math.max(top, this.getTorrentQualityRank(source)), -1);
        const names = { 4: '4K', 3: '2K', 2: '1080p', 1: '720p' };
        const label = names[best] ? `Скачать в ${names[best]}` : 'Скачать';
        const text = button.querySelector('.hero-download-label');
        if (text) text.textContent = names[best] || '';
        button.setAttribute('aria-label', `${label}: выбрать торрент-раздачу`);
        button.title = label;
        button.dataset.quality = names[best] || '';
    }

    /**
     * One background release search per film for the hero label («Скачать в 4K»), started a
     * moment after the page settles. It never touches the picker's state: the picker runs its
     * own search when opened. A newer film, or a picker search, makes it stale and cancels it.
     */
    scheduleHeroTorrentPreview(movie) {
        const key = this.getTorrentSearchKey(movie);
        if (!key || this.heroTorrentPreviewTimer?.key === key) return;
        clearTimeout(this.heroTorrentPreviewTimer?.id);
        this.heroTorrentPreviewTimer = {
            key,
            id: setTimeout(() => {
                this.heroTorrentPreviewTimer = null;
                if (this.selectedMovie === movie) void this.prefetchHeroTorrentQuality(movie);
            }, 1200)
        };
    }

    async prefetchHeroTorrentQuality(movie) {
        const key = this.getTorrentSearchKey(movie);
        const tmdbId = this.getMediaPlayerTmdbId(movie);
        const service = this.mediaPlayerService;
        if (!key || !tmdbId || !service?.searchMovieSourcesIncrementally) return false;
        if (this.heroTorrentPreview?.key === key || this.torrentSearchKey === key) return false;
        const preview = { key, sources: [], done: false };
        this.heroTorrentPreview = preview;
        const args = {
            ...this.getTorrentPlaybackIdentity(movie),
            tmdbId,
            title: movie.name || movie.nameRu || movie.alternativeName,
            originalTitle: movie.nameEn || movie.originalTitle || movie.alternativeName,
            year: movie.year
        };
        let jobId = null;
        const stale = () => this.heroTorrentPreview !== preview || this.selectedMovie !== movie
            || this.torrentSearchState?.status === 'running';
        const cancel = () => {
            if (jobId) void service.cancelMovieSourceSearch?.(jobId, args.tmdbId, args.mediaType)?.catch?.(() => undefined);
            jobId = null;
        };
        try {
            const result = await service.searchMovieSourcesIncrementally(args, {
                pollIntervalMs: 800,
                onStart: (job) => {
                    jobId = job?.jobId || null;
                    if (stale()) cancel();
                },
                onBatch: (_batch, state) => {
                    if (stale()) { cancel(); return; }
                    preview.sources = Array.isArray(state?.sources) ? state.sources : [];
                    this.syncHeroDownloadButton();
                }
            });
            if (stale()) return false;
            preview.sources = Array.isArray(result?.sources) ? result.sources : preview.sources;
            preview.done = true;
            this.syncHeroDownloadButton();
            return true;
        } catch {
            if (!stale()) preview.done = true;
            return false;
        }
    }

    /** The hero's «Скачать»: the player opens straight on the releases. */
    async openHeroTorrent() {
        const movie = this.selectedMovie;
        if (!movie) return false;
        if (this.playbackController) {
            this.playbackController.setContainer(this.elements.videoContainer, this.elements.videoPlayerModal);
            this.playbackController.setSelection({
                kinopoiskId: movie.kinopoiskId,
                tmdbId: movie.tmdbId || null,
                imdbId: movie.externalId?.imdb || movie.imdbId || null,
                title: movie.name || movie.nameRu || '',
                mediaType: 'movie',
                seasonNumber: null,
                episodeNumber: null,
                source: 'HERO_WATCH',
                initialTimestamp: 0
            });
        }
        if (this.getPlayerModal?.().isMinimized?.()) this.restorePlayer();
        if (!this.getPlayerModal?.().isShown?.()) {
            this.showVideoModal(movie);
            this.videoModalMovie = movie;
            this.populateSourceSelector();
        }
        return this.openTorrentPicker();
    }

    toggleTorrentDownloadPopover(force) {
        const popover = this.elements?.torrentDownloadPopover;
        const button = this.elements?.torrentDownloadPill;
        if (!popover || !button) return;
        const open = typeof force === 'boolean' ? force : popover.hidden;
        popover.hidden = !open;
        button.setAttribute('aria-expanded', String(open));
    }

    async handleTorrentDownloadPillAction(action) {
        const download = this.getTorrentActiveDownload?.();
        if (action === 'pause' && download) {
            if (this.getTorrentWorkspaceState(this.getTorrentProgressFromDownload(download)) === 'paused') await this.resumeSavedTorrent(download.id);
            else await this.pauseSavedTorrent(download.id);
        } else if (action === 'delete' && download) {
            this.toggleTorrentDownloadPopover(false);
            await this.deleteSavedTorrent(download.id);
        } else if (action === 'releases') {
            this.toggleTorrentDownloadPopover(false);
            await this.openTorrentPicker();
        } else if (action === 'downloads') {
            this.toggleTorrentDownloadPopover(false);
            // Downloads open beside the film, which keeps playing here.
            const url = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('src/pages/downloads/downloads.html') : '../downloads/downloads.html';
            if (typeof chrome !== 'undefined' && chrome.tabs?.create) chrome.tabs.create({ url });
            else window.open(url, '_blank', 'noopener');
        }
        this.syncTorrentDownloadPill();
    }

    getMatchingTorrentDownloads(downloads = this.torrentDownloads, movie = this.selectedMovie) {
        const tmdbId = this.getMediaPlayerTmdbId(movie);
        const identity = this.getTorrentPlaybackIdentity(movie);
        return (Array.isArray(downloads) ? downloads : [])
            .filter(download => String(download?.mediaType || 'movie') === (this.isTorrentMovie(movie) ? 'movie' : 'tv'))
            .filter(download => Number(download?.tmdbId) === tmdbId)
            .filter(download => identity.mediaType !== 'tv' || (download.seasonNumber === identity.seasonNumber
                && download.episodeNumber === identity.episodeNumber))
            .sort((first, second) => {
                const order = { downloading: 0, starting: 1, paused: 2, error: 3, complete: 4 };
                const statusDifference = (order[first.status] ?? 5) - (order[second.status] ?? 5);
                if (statusDifference) return statusDifference;
                return String(second.updatedAt || '').localeCompare(String(first.updatedAt || ''));
            });
    }

    formatTorrentTime(value) {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds <= 0) return '';
        if (seconds >= 86400) return `${Math.ceil(seconds / 86400)} д`;
        if (seconds >= 3600) return `${Math.ceil(seconds / 3600)} ч`;
        if (seconds >= 60) return `${Math.ceil(seconds / 60)} мин`;
        return `${Math.ceil(seconds)} с`;
    }

    getTorrentDownloadStatus(download = {}) {
        const labels = {
            starting: 'Подготавливается',
            downloading: 'Скачивается',
            paused: 'Приостановлено',
            error: 'Нужно повторить',
            complete: 'Файл готов'
        };
        return labels[download.status] || 'Состояние неизвестно';
    }

    getTorrentPlaybackSummary(progress = this.latestTorrentPlaybackProgress || {}) {
        const playback = progress.playback && typeof progress.playback === 'object'
            ? progress.playback
            : null;
        if (!this.torrentPlaybackSession && !playback) return '';

        const state = this.getTorrentWorkspaceState(progress);
        if (state === 'playback-error') {
            const message = playback?.message ? ` · ${String(playback.message)}` : '';
            return `Просмотр: ошибка${message} · загрузка продолжается`;
        }
        if (state === 'probing') return 'Просмотр: определяем формат…';
        if (state === 'remuxing') return 'Просмотр: готовим быстрый поток…';
        if (state === 'transcoding') return 'Просмотр: подготавливаем совместимый поток…';

        const availableSeconds = Number(playback?.availableDurationSeconds);
        if (Number.isFinite(availableSeconds) && availableSeconds > 0) {
            return `Просмотр доступен: ${this.formatTorrentPlaybackDuration(availableSeconds)}`;
        }
        if (state === 'complete') return 'Просмотр: файл готов';
        return 'Просмотр: подключаемся…';
    }

    renderTorrentDownloads(downloads = this.torrentDownloads) {
        const library = this.elements?.torrentDownloadLibrary;
        const list = this.elements?.torrentDownloadList;
        if (!library || !list) return;
        list.replaceChildren();
        const pinnedSlot = this.elements?.torrentCurrentDownload;
        pinnedSlot?.replaceChildren();
        if (pinnedSlot) pinnedSlot.hidden = true;
        const matching = this.getMatchingTorrentDownloads(downloads);
        this.syncTorrentDownloadPill();
        const pinsCurrent = (download) => Boolean(pinnedSlot)
            && String(this.torrentActiveContext?.downloadId || '') === String(download.id);
        if (!matching.some(download => !pinsCurrent(download))) {
            const empty = document.createElement('div');
            empty.className = 'torrent-source-empty';
            const heading = document.createElement('h4');
            heading.textContent = matching.length ? 'Других загрузок нет' : 'Загрузок пока нет';
            const text = document.createElement('p');
            text.textContent = 'Выберите раздачу на вкладке «Раздачи»: она сохранится здесь.';
            empty.append(heading, text);
            list.appendChild(empty);
        }
        this.syncTorrentPanelChrome();

        matching.forEach((download) => {
            const card = document.createElement('article');
            const isCurrent = String(this.torrentActiveContext?.downloadId || '') === String(download.id);
            const serviceUnavailable = this.torrentServiceHealth === 'unavailable';
            card.className = 'torrent-download-card';
            card.dataset.state = String(download.status || 'unknown');
            card.dataset.current = isCurrent ? 'true' : 'false';
            card.dataset.serviceHealth = serviceUnavailable ? 'unavailable' : this.torrentServiceHealth;
            card.setAttribute('role', 'listitem');

            const header = document.createElement('div');
            header.className = 'torrent-download-card__header';
            const state = document.createElement('strong');
            state.className = 'torrent-download-card__state';
            state.textContent = this.getTorrentDownloadStatus(download);
            const quality = document.createElement('span');
            quality.className = 'torrent-download-card__quality';
            quality.textContent = `${String(download.quality || 'Качество не указано')} · ${String(download.provider || 'MediaPlayer')}`;
            header.append(state, quality);

            const title = document.createElement('div');
            title.className = 'torrent-download-card__title';
            title.textContent = String(download.title || this.selectedMovie?.name || 'Без названия');
            title.title = title.textContent;

            const progress = document.createElement('div');
            progress.className = 'torrent-download-card__progress';
            progress.setAttribute('role', 'progressbar');
            const progressValue = Number(download.progress);
            const percent = Number.isFinite(progressValue)
                ? Math.max(0, Math.min(100, progressValue <= 1 ? progressValue * 100 : progressValue))
                : 0;
            progress.setAttribute('aria-valuenow', String(Math.round(percent)));
            progress.setAttribute('aria-valuemin', '0');
            progress.setAttribute('aria-valuemax', '100');
            const progressFill = document.createElement('span');
            progressFill.className = 'torrent-download-card__progress-fill';
            progressFill.style.width = `${percent.toFixed(2)}%`;
            progress.appendChild(progressFill);

            const meta = document.createElement('div');
            meta.className = 'torrent-download-card__meta';
            const downloaded = this.formatTorrentBytes(download.downloadedBytes);
            const total = this.formatTorrentBytes(download.totalBytes || download.sizeBytes);
            const isComplete = download.status === 'complete';
            const progressText = total === '—' ? downloaded : isComplete ? total : `${downloaded} из ${total}`;
            const details = serviceUnavailable
                ? [progressText, 'данные устарели']
                : isComplete
                    ? [progressText]
                    : [progressText, this.formatTorrentRate(download.downloadSpeedBytesPerSecond)];
            if (!serviceUnavailable && !isComplete) {
                details.push(`пиры: ${this.getTorrentNumber(download.peers, 0)}`);
            }
            const remaining = serviceUnavailable ? '' : this.formatTorrentTime(download.timeRemainingSeconds);
            if (remaining) details.push(`осталось: ${remaining}`);
            meta.textContent = details.join(' · ');

            const playbackSummary = this.getTorrentPlaybackSummary();
            const playbackElement = isCurrent && playbackSummary
                ? document.createElement('div')
                : null;
            if (playbackElement) {
                playbackElement.className = 'torrent-download-card__playback';
                playbackElement.dataset.playbackState = this.getTorrentWorkspaceState(
                    this.latestTorrentPlaybackProgress || {}
                );
                playbackElement.textContent = playbackSummary;
                playbackElement.setAttribute('role', 'status');
                playbackElement.setAttribute('aria-live', 'polite');
            }

            const actions = document.createElement('div');
            actions.className = 'torrent-download-card__actions';
            const addAction = (button, label, icon) => {
                button.type = 'button';
                button.dataset.downloadId = download.id;
                button.title = label;
                button.setAttribute('aria-label', `${label}: ${download.title || 'фильм'}`);
                button.innerHTML = icon;
                actions.appendChild(button);
            };
            const isActiveDownload = ['starting', 'downloading'].includes(download.status);
            if (download.status === 'complete' || isActiveDownload) {
                const playButton = document.createElement('button');
                playButton.className = 'torrent-download-card__action torrent-download-card__action--primary';
                playButton.dataset.downloadAction = 'play';
                addAction(playButton, download.status === 'complete' ? 'Смотреть' : 'Открыть просмотр', TORRENT_ACTION_ICONS.play);
            }
            if (isActiveDownload || download.status === 'paused' || download.status === 'error') {
                const controlButton = document.createElement('button');
                controlButton.className = 'torrent-download-card__action torrent-download-card__action--control';
                controlButton.dataset.downloadAction = isActiveDownload ? 'pause' : 'resume';
                addAction(
                    controlButton,
                    isActiveDownload ? 'Пауза' : download.status === 'error' ? 'Повторить' : 'Продолжить',
                    isActiveDownload ? TORRENT_ACTION_ICONS.pause : TORRENT_ACTION_ICONS.resume
                );
            }
            const deleteButton = document.createElement('button');
            deleteButton.className = 'torrent-download-card__action';
            deleteButton.dataset.downloadAction = 'delete';
            addAction(deleteButton, 'Удалить', TORRENT_ACTION_ICONS.delete);

            const top = document.createElement('div');
            top.className = 'torrent-download-card__top';
            top.append(header, actions);
            card.append(top, title);
            // A finished download has nothing left to show progress for.
            if (!isComplete) card.appendChild(progress);
            card.appendChild(meta);
            if (playbackElement) card.appendChild(playbackElement);
            if (pinsCurrent(download)) {
                pinnedSlot.appendChild(card);
                pinnedSlot.hidden = false;
            } else {
                list.appendChild(card);
            }
        });
    }

    async refreshTorrentDownloads(movie = this.selectedMovie, requestId = this.torrentRequestId, options = {}) {
        if (!this.mediaPlayerService || !movie || this.torrentDownloadRequestActive) return false;
        const requestToken = ++this.torrentDownloadRequestToken;
        this.torrentDownloadRequestActive = true;
        try {
            const downloads = await this.mediaPlayerService.listDownloads({ signal: options.signal });
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            this.torrentServiceHealth = 'healthy';
            this.torrentDownloads = this.getMatchingTorrentDownloads(downloads, movie);
            this.resolveTorrentActiveDownload();
            this.renderTorrentDownloads(this.torrentDownloads);
            if (this.torrentActiveContext && !this.torrentPlaybackSession) {
                this.renderTorrentPlaybackStatus(this.getTorrentProgressFromDownload(this.getTorrentActiveDownload()));
            }
            // Once a search has run, its result owns the status: this poll must not
            // replace "nothing found" or a search error with the download summary.
            if (this.torrentSources.length === 0 && this.torrentSearchState?.status === 'completed') {
                this.updateTorrentSourceSummary();
            }
            return true;
        } catch (error) {
            const requestAborted = this.mediaPlayerService?.isRequestAbortedError?.(error) === true
                || error?.code === 'request_aborted';
            if (requestAborted) return false;
            if (this.isTorrentRequestCurrent(requestId, movie)) {
                const serviceUnavailable = this.mediaPlayerService?.isServiceUnavailableError?.(error) === true;
                this.torrentServiceHealth = serviceUnavailable ? 'unavailable' : this.torrentServiceHealth;
                if (serviceUnavailable) {
                    this.renderTorrentDownloads(this.torrentDownloads);
                }
                if (serviceUnavailable || this.torrentDownloads.length === 0) {
                    this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
                }
            }
            return false;
        } finally {
            if (this.torrentDownloadRequestToken === requestToken) {
                this.torrentDownloadRequestActive = false;
            }
        }
    }

    startTorrentDownloadMonitoring(movie = this.selectedMovie, requestId = this.torrentRequestId) {
        this.stopTorrentDownloadMonitoring();
        if (!this.mediaPlayerService || !movie) return;
        const monitorToken = ++this.torrentDownloadMonitorToken;
        const abortController = new AbortController();
        this.torrentDownloadAbortController = abortController;
        this.torrentDownloadPollDelayMs = 2500;
        const poll = async () => {
            if (monitorToken !== this.torrentDownloadMonitorToken) return;
            if (!this.elements?.torrentSourcePanel || this.elements.torrentSourcePanel.hidden) {
                this.torrentDownloadTimer = setTimeout(() => void poll(), 2500);
                return;
            }

            const refreshed = await this.refreshTorrentDownloads(movie, requestId, {
                signal: abortController.signal
            });
            if (monitorToken !== this.torrentDownloadMonitorToken) return;
            if (refreshed) {
                this.torrentDownloadPollDelayMs = 2500;
            } else if (this.torrentServiceHealth === 'unavailable') {
                this.torrentDownloadPollDelayMs = Math.min(
                    30_000,
                    Math.max(5_000, this.torrentDownloadPollDelayMs * 2)
                );
            } else {
                this.torrentDownloadPollDelayMs = 2500;
            }
            this.torrentDownloadTimer = setTimeout(() => void poll(), this.torrentDownloadPollDelayMs);
        };
        void poll();
    }

    stopTorrentDownloadMonitoring() {
        this.torrentDownloadMonitorToken += 1;
        this.torrentDownloadRequestToken += 1;
        this.torrentDownloadAbortController?.abort();
        this.torrentDownloadAbortController = null;
        if (this.torrentDownloadTimer) clearTimeout(this.torrentDownloadTimer);
        this.torrentDownloadTimer = null;
        this.torrentDownloadPollDelayMs = 2500;
        this.torrentDownloadRequestActive = false;
    }

    async playSavedTorrent(downloadId, options = {}) {
        const movie = this.selectedMovie;
        if (!movie || !this.mediaPlayerService) return false;
        const record = this.getMatchingTorrentDownloads(this.torrentDownloads, movie).find(download => String(download.id) === String(downloadId));
        if (!record) return false;
        this.setTorrentActiveContext({
            movieKey: this.getTorrentMovieKey(movie),
            downloadId: record.id,
            title: record.title,
            provider: record.provider,
            quality: record.quality,
            sizeBytes: record.sizeBytes || record.totalBytes
        });
        const requestId = this.torrentRequestId;
        const generation = this.torrentPlaybackGeneration = (this.torrentPlaybackGeneration || 0) + 1;
        const action = Array.from(
            this.elements.torrentDownloadList?.querySelectorAll('[data-download-action="play"]') || []
        ).find(item => item.dataset.downloadId === downloadId);
        if (action) action.disabled = true;
        try {
            const session = await this.mediaPlayerService.playDownload(downloadId, options);
            if (!this.isTorrentRequestCurrent(requestId, movie) || generation !== this.torrentPlaybackGeneration) {
                void this.mediaPlayerService.revokePlaybackSession(session.sessionId).catch(() => undefined);
                return false;
            }
            this.torrentPlaybackResume = options.resume || null;
            return await this.mountTorrentPlaybackSession(session, requestId, movie, generation);
        } catch (error) {
            if (!this.isTorrentRequestCurrent(requestId, movie) || generation !== this.torrentPlaybackGeneration) return false;
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            if (action) action.disabled = false;
            return false;
        }
    }

    updateTorrentDownloadRecord(download) {
        if (!download?.id) return;
        const index = this.torrentDownloads.findIndex(item => item.id === download.id);
        if (index < 0) return;
        this.torrentDownloads[index] = { ...this.torrentDownloads[index], ...download };
        this.renderTorrentDownloads(this.torrentDownloads);
    }

    async pauseSavedTorrent(downloadId) {
        const movie = this.selectedMovie;
        if (!movie || !this.mediaPlayerService) return false;
        const requestId = this.torrentRequestId;
        const action = Array.from(
            this.elements.torrentDownloadList?.querySelectorAll('[data-download-action="pause"]') || []
        ).find(item => item.dataset.downloadId === downloadId);
        if (action) action.disabled = true;
        try {
            const download = await this.mediaPlayerService.pauseDownload(downloadId);
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            this.updateTorrentDownloadRecord(download);
            this.renderTorrentPlaybackStatus(this.getTorrentProgressFromDownload(this.getTorrentActiveDownload()));
            void this.refreshTorrentDownloads(movie, requestId);
            this.setTorrentSourceStatus('Загрузка приостановлена. Файл и скачанные части сохранены.');
            return true;
        } catch (error) {
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        } finally {
            if (action?.isConnected) action.disabled = false;
        }
    }

    async resumeSavedTorrent(downloadId) {
        const movie = this.selectedMovie;
        if (!movie || !this.mediaPlayerService) return false;
        const requestId = this.torrentRequestId;
        const action = Array.from(
            this.elements.torrentDownloadList?.querySelectorAll('[data-download-action="resume"]') || []
        ).find(item => item.dataset.downloadId === downloadId);
        if (action) action.disabled = true;
        try {
            const download = await this.mediaPlayerService.resumeDownload(downloadId);
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            this.updateTorrentDownloadRecord(download);
            this.renderTorrentPlaybackStatus(this.getTorrentProgressFromDownload(this.getTorrentActiveDownload()));
            void this.refreshTorrentDownloads(movie, requestId);
            this.setTorrentSourceStatus('Загрузка продолжена.');
            return true;
        } catch (error) {
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        } finally {
            if (action?.isConnected) action.disabled = false;
        }
    }

    async deleteSavedTorrent(downloadId) {
        const record = this.torrentDownloads.find(download => download.id === downloadId);
        if (!record || !this.mediaPlayerService) return false;
        const question = `Удалить загрузку «${record.title || 'фильм'}»?`;
        if (typeof window !== 'undefined') {
            const confirmed = window.ConfirmDialog
                ? await window.ConfirmDialog.confirm({ title: question, confirmLabel: 'Удалить', danger: true })
                : (typeof window.confirm !== 'function' || window.confirm(question));
            if (!confirmed) return false;
        }
        try {
            // This page's own player would otherwise keep reading the file being removed.
            if (String(this.torrentPlaybackSession?.downloadId || '') === String(downloadId)) {
                await this.revokeTorrentPlaybackSession();
            }
            await this.mediaPlayerService.deleteDownload(downloadId);
            this.torrentDownloads = this.torrentDownloads.filter(download => download.id !== downloadId);
            if (String(this.torrentActiveContext?.downloadId || '') === String(downloadId)) {
                this.torrentActiveContext = null;
                if (!this.torrentPlaybackSession && this.elements?.torrentPlaybackStatus) {
                    this.elements.torrentPlaybackStatus.hidden = true;
                }
            }
            this.renderTorrentDownloads(this.torrentDownloads);
            this.updateTorrentSourceSummary();
            return true;
        } catch (error) {
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        }
    }

    async startTorrentPlayback(sourceId, fileId = null, options = {}) {
        const source = this.torrentSources.find(candidate => candidate?.sourceId === sourceId);
        const movie = this.selectedMovie;
        if (!source || !movie || !this.mediaPlayerService) return false;
        const requestId = this.torrentRequestId;
        const generation = this.torrentPlaybackGeneration = (this.torrentPlaybackGeneration || 0) + 1;
        const isCurrent = () => this.isTorrentRequestCurrent(requestId, movie) && generation === this.torrentPlaybackGeneration;
        const identity = this.getTorrentPlaybackIdentity(movie);
        this.setTorrentActiveContext({
            movieKey: this.getTorrentMovieKey(movie),
            sourceId: source.sourceId,
            title: source.title,
            provider: source.provider,
            quality: source.quality,
            sizeBytes: source.sizeBytes
        });
        this.cancelActiveTorrentSearch();
        this.torrentPrepSourceId = sourceId;
        this.torrentPrepDismissed = false;
        // The list stays usable while connecting: picking another release supersedes
        // this attempt through the playback generation, so a slow swarm cannot trap the panel.
        this.torrentSelectedSourceId = sourceId;
        this.renderTorrentSources(this.torrentSources);
        this.setTorrentSourceStatus('Подключаемся к раздаче…');
        // The pressed file shows at once that it is starting; the list stays open meanwhile.
        this.torrentStartingFileId = fileId && this.torrentPreparedSource?.sourceId === sourceId ? fileId : null;
        this.syncTorrentFilePicker();

        try {
            if (this.mediaPlayerService.capabilities?.playback?.fileSelection === true) {
                const cached = this.torrentPreparedSource;
                let prepared = cached?.sourceId === sourceId && fileId ? cached : null;
                if (!prepared) {
                    prepared = await this.mediaPlayerService.preparePlayback({ sourceId, ...identity });
                    if (!isCurrent()) return false;
                }
                if (fileId && !prepared.files.some(file => file.fileId === fileId)) {
                    throw new Error('Файл отсутствует в выбранной раздаче. Повторите выбор.');
                }
                if (!fileId) {
                    const exact = identity.mediaType === 'tv' ? prepared.files.filter(file =>
                        file.seasonNumber != null && file.episodeNumber != null
                        && file.seasonNumber === identity.seasonNumber && file.episodeNumber === identity.episodeNumber) : [];
                    fileId = identity.mediaType === 'movie' && prepared.files.length === 1
                        ? prepared.files[0].fileId : exact.length === 1 ? exact[0].fileId : null;
                }
                if (!fileId) {
                    this.showTorrentFileSelection(sourceId, prepared.files, identity, prepared.recommendedFileId);
                    this.setTorrentSourceStatus('Выберите видео из раздачи.');
                    return false;
                }
                const file = prepared.files.find(candidate => candidate.fileId === fileId);
                if (identity.mediaType === 'tv' && file.seasonNumber != null && file.episodeNumber != null) {
                    identity.seasonNumber = file.seasonNumber;
                    identity.episodeNumber = file.episodeNumber;
                }
            } else if (identity.mediaType === 'tv') {
                throw new Error('Для выбора серий обновите MediaPlayer.');
            }
            const session = await this.mediaPlayerService.createPlaybackSession({
                sourceId: source.sourceId, ...identity, fileId,
                audioStreamIndex: options.audioStreamIndex
            });
            if (!isCurrent()) {
                void this.mediaPlayerService.revokePlaybackSession(session.sessionId).catch(() => undefined);
                return false;
            }
            this.torrentPlaybackSourceArgs = { sourceId, fileId, ...identity, sessionId: session.sessionId };
            this.torrentPlaybackResume = options.resume || null;
            return await this.mountTorrentPlaybackSession(session, requestId, movie, generation);
        } catch (error) {
            if (!isCurrent()) return false;
            this.torrentStartingFileId = null;
            this.torrentPrepSourceId = null;
            this.syncTorrentFilePicker();
            this.torrentSelectedSourceId = null;
            this.renderTorrentSources(this.torrentSources);
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        }
    }

    async mountTorrentPlaybackSession(session, requestId, movie, generation = this.torrentPlaybackGeneration) {
        if (!session || !this.isTorrentRequestCurrent(requestId, movie) || generation !== this.torrentPlaybackGeneration) {
            if (session?.sessionId) void this.mediaPlayerService?.revokePlaybackSession(session.sessionId).catch(() => undefined);
            return false;
        }

        const obsolete = this.torrentPlaybackSession;
        if (this.torrentPlaybackResume && obsolete?.sessionId && obsolete.sessionId !== session.sessionId) {
            const ready = await this.waitForTorrentReplacement(session, requestId, movie, generation);
            if (!ready) return false;
        }
        if (!this.isTorrentRequestCurrent(requestId, movie) || generation !== this.torrentPlaybackGeneration) {
            void this.mediaPlayerService?.revokePlaybackSession(session.sessionId).catch(() => undefined);
            return false;
        }
        if (obsolete?.sessionId && obsolete.sessionId !== session.sessionId) {
            void this.mediaPlayerService.revokePlaybackSession(obsolete.sessionId).catch(() => undefined);
        }
        const picker = this.elements?.torrentSourcePanel?.querySelector('#torrentFilePicker');
        if (picker) picker.hidden = true;
        this.torrentStartingFileId = null;
        this.beginSourceSwitchRequest();
        this.disposeTorrentPlaybackVideo();
        this.unmountActivePlayer();
        this.resetHlsRecoveryState();
        if (this.currentHls) {
            this.currentHls.destroy();
            this.currentHls = null;
        }
        this.torrentPlaybackSession = session;
        if (!this.torrentPlaybackResume) this.torrentSubtitlePreference = null;
        const selectedFile = session.selectedFile;
        const canonical = this.playbackController?.getSelection?.();
        if (canonical) this.playbackController.setSelection({ ...canonical, providerId: MOVIE_DETAILS_TORRENT_SOURCE });
        if (!this.isTorrentMovie(movie) && canonical && selectedFile?.seasonNumber != null && selectedFile?.episodeNumber != null) {
            this.playbackController.setSelection({ ...canonical, providerId: MOVIE_DETAILS_TORRENT_SOURCE, seasonNumber: selectedFile.seasonNumber,
                episodeNumber: selectedFile.episodeNumber, initialTimestamp: this.torrentPlaybackResume?.currentTime || 0 });
            this.updatePlayerHeaderTitle?.();
            this.updatePlayerNavigationControls?.();
        }
        if (!this.torrentPlaybackResume && canonical?.initialTimestamp > 0
            && (this.isTorrentMovie(movie) || (selectedFile?.seasonNumber === canonical.seasonNumber
                && selectedFile?.episodeNumber === canonical.episodeNumber))) {
            this.torrentPlaybackResume = { currentTime: canonical.initialTimestamp, paused: false,
                volume: 1, muted: false, playbackRate: 1 };
        }
        this.torrentTracksSnapshot = null;
        this.torrentTracksRefreshState = '';
        if (session.downloadId) {
            this.setTorrentActiveContext({
                ...(this.torrentActiveContext || {}),
                movieKey: this.getTorrentMovieKey(movie),
                downloadId: session.downloadId
            });
        }
        this.latestTorrentPlaybackProgress = { state: 'starting' };
        this.torrentHasPlaybackSnapshot = false;
        this.torrentPlaybackAvailableDurationSeconds = null;
        this.currentVideoUrl = session.preferHls ? session.hlsUrl : session.streamUrl;
        this.activePlayerId = null;
        this.isPlaying = true;
        await this.renderCustomPlayer(this.currentVideoUrl, Boolean(session.preferHls));
        this.renderTorrentPlaybackStatus({ state: 'starting' });
        if (session.downloadId) void this.refreshTorrentDownloads(movie, requestId);
        this.startTorrentProgressMonitoring(session);
        // Redraw to mark the chosen release and settle the "preparing" status.
        this.renderTorrentSources(this.torrentSources);
        this.focusTorrentRegion(this.elements.videoContainer);
        return true;
    }

    async waitForTorrentReplacement(session, requestId, movie, generation) {
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline && this.isTorrentRequestCurrent(requestId, movie) && generation === this.torrentPlaybackGeneration) {
            try {
                await this.mediaPlayerService.warmPlaybackSession?.(session);
                const progress = await this.mediaPlayerService.getPlaybackProgress(session.progressUrl);
                if (!this.isTorrentRequestCurrent(requestId, movie) || generation !== this.torrentPlaybackGeneration) break;
                const playback = progress?.playback;
                const audioSwitch = this.torrentAudioSwitch;
                const liveResume = audioSwitch && audioSwitch.session === this.torrentPlaybackSession
                    && audioSwitch.video === this.torrentPlaybackVideo
                    ? this.getTorrentVideoResume(audioSwitch.video) : null;
                const target = (liveResume || this.torrentPlaybackResume)?.currentTime || 0;
                if (['error', 'failed'].includes(playback?.state)) break;
                if (playback?.isReady && (playback.isComplete || playback.availableDurationSeconds >= target + 2)) {
                    if (liveResume) this.torrentPlaybackResume = liveResume;
                    return true;
                }
            } catch { /* The replacement may still be starting; retain the old player. */ }
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        void this.mediaPlayerService.revokePlaybackSession(session.sessionId).catch(() => undefined);
        if (generation === this.torrentPlaybackGeneration) {
            this.torrentPlaybackResume = null;
            this.setTorrentSourceStatus('Не удалось быстро подготовить выбранную озвучку. Предыдущая дорожка сохранена — повторите попытку позже.', 'error');
        }
        return false;
    }

    ensureTorrentPlaybackStatusMarkup(status) {
        if (status.dataset.view === 'active') return;

        status.dataset.view = 'active';
        status.setAttribute('aria-atomic', 'false');
        status.innerHTML = `
            <div class="torrent-playback-status__header">
                <div>
                    <h4 class="torrent-playback-status__title" id="torrentPlaybackTitle" data-status-title>Поток готовится</h4>
                    <div class="torrent-playback-status__context">
                        <span data-status-quality>Качество не указано</span>
                        <span data-status-provider>MediaPlayer</span>
                    </div>
                </div>
                <span class="torrent-playback-status__state" data-status-state>Запуск загрузки</span>
            </div>
            <div class="torrent-playback-status__metrics" aria-label="Состояние торрент-просмотра">
                <div class="torrent-playback-status__metric">
                    <span class="torrent-playback-status__metric-label">Скачано</span>
                    <strong class="torrent-playback-status__metric-value" data-status-download>—</strong>
                </div>
                <div class="torrent-playback-status__metric">
                    <span class="torrent-playback-status__metric-label">Скорость</span>
                    <strong class="torrent-playback-status__metric-value" data-status-speed>0 Б/с</strong>
                </div>
                <div class="torrent-playback-status__metric">
                    <span class="torrent-playback-status__metric-label">Пиры</span>
                    <strong class="torrent-playback-status__metric-value" data-status-peers>—</strong>
                </div>
                <div class="torrent-playback-status__metric torrent-playback-status__metric--available">
                    <span class="torrent-playback-status__metric-label">Доступно для просмотра</span>
                    <strong class="torrent-playback-status__metric-value" data-status-available>Пока нет</strong>
                </div>
                <div class="torrent-playback-status__metric">
                    <span class="torrent-playback-status__metric-label">Размер</span>
                    <strong class="torrent-playback-status__metric-value" data-status-size>—</strong>
                </div>
            </div>
            <div class="torrent-playback-status__download-track" data-status-download-bar role="progressbar"
                aria-label="Прогресс скачивания" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                <span class="torrent-playback-status__download-fill" data-status-download-fill></span>
            </div>
            <div class="torrent-playback-status__actions" data-status-actions></div>
            <div class="torrent-playback-status__footer">
                <span class="torrent-playback-status__note" data-status-note aria-live="polite" aria-atomic="false">Подключаемся к раздаче…</span>
                <span class="torrent-playback-status__remaining" data-status-remaining></span>
            </div>
        `;
    }

    getTorrentWorkspaceState(progress = {}) {
        const playback = progress.playback && typeof progress.playback === 'object'
            ? progress.playback
            : null;
        const downloadState = String(progress.state || 'starting');
        const playbackState = String(playback?.state || 'idle');

        if (downloadState === 'error' || progress.errorMessage || progress.error) {
            return 'error';
        }
        if (playbackState === 'failed') return 'playback-error';
        if (downloadState === 'paused' || playbackState === 'paused') return 'paused';
        if (['probing', 'remuxing', 'transcoding'].includes(playbackState)) return playbackState;
        if (downloadState === 'metadata') return 'metadata';
        if (downloadState === 'complete') {
            return playback?.isComplete || playback?.isReady || progress.playable === true
                ? 'complete'
                : 'preparing';
        }
        if (downloadState === 'downloading') return 'downloading';
        if (playbackState === 'complete' && (playback?.isComplete || playback?.isReady)) return 'complete';
        if (downloadState === 'starting') return 'starting';
        return 'starting';
    }

    formatTorrentPlaybackDuration(value) {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds <= 0) return '—';

        const totalSeconds = Math.floor(seconds);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const remainingSeconds = totalSeconds % 60;
        const paddedMinutes = String(minutes).padStart(2, '0');
        const paddedSeconds = String(remainingSeconds).padStart(2, '0');

        return hours > 0
            ? `${hours}:${paddedMinutes}:${paddedSeconds}`
            : `${paddedMinutes}:${paddedSeconds}`;
    }

    renderTorrentPlaybackStatus(progress = {}) {
        const status = this.elements?.torrentPlaybackStatus;
        if (!status) return;
        if (Object.keys(progress).length) this.latestTorrentPlaybackProgress = progress;
        else progress = this.latestTorrentPlaybackProgress || {};
        this.syncTorrentVideoTimeline(this.torrentPlaybackVideo, progress);
        this.syncTorrentPrepCard(progress);
        const activeDownload = this.getTorrentActiveDownload();
        this.syncTorrentDownloadPill();
        if (activeDownload) {
            this.renderTorrentDownloads(this.torrentDownloads);
            status.hidden = true;
            return;
        }
        this.ensureTorrentPlaybackStatusMarkup(status);

        const playback = progress.playback && typeof progress.playback === 'object'
            ? progress.playback
            : null;
        const videoMode = String(playback?.videoMode || 'unknown');
        const audioMode = String(playback?.audioMode || 'unknown');
        const trackAwareFallback = videoMode === 'copy' && audioMode === 'transcode'
            ? 'audio'
            : videoMode === 'transcode' && audioMode === 'copy'
                ? 'video'
                : null;
        const stateLabels = {
            starting: 'Запуск загрузки',
            metadata: 'Получение метаданных',
            downloading: 'Загрузка',
            paused: 'Пауза',
            complete: 'Файл готов',
            preparing: 'Готовим просмотр',
            error: 'Ошибка загрузки',
            'playback-error': 'Ошибка просмотра',
            probing: 'Определяем формат',
            remuxing: 'Быстрый remux',
            transcoding: trackAwareFallback === 'audio' ? 'Подготовка аудио' : 'Подготовка видео'
        };
        const state = this.getTorrentWorkspaceState(progress);
        const percent = Number(progress.progress);
        const downloadPercent = Number.isFinite(percent)
            ? Math.max(0, Math.min(100, percent <= 1 ? percent * 100 : percent))
            : null;
        const hasDownloadSnapshot = this.torrentHasPlaybackSnapshot || !this.torrentPlaybackSession;
        const speed = hasDownloadSnapshot
            ? this.formatTorrentRate(progress.downloadSpeedBytesPerSecond)
            : 'Получаем данные…';
        const peers = hasDownloadSnapshot && Number.isFinite(Number(progress.peers))
            ? Number(progress.peers)
            : '—';
        const remaining = this.formatTorrentTime(progress.timeRemainingSeconds);

        const hasOfficialPlayback = Boolean(playback);
        const availableDuration = hasOfficialPlayback
            ? Number(playback.availableDurationSeconds)
            : null;
        const hasAvailableDuration = Number.isFinite(availableDuration) && availableDuration > 0;
        const normalizedState = stateLabels[state] ? state : 'starting';
        const activeContext = this.torrentActiveContext || {};
        const title = activeDownload?.title || activeContext.title || this.selectedMovie?.name || 'Торрент-файл';
        const quality = activeDownload?.quality || activeContext.quality || 'Качество не указано';
        const provider = activeDownload?.provider || activeContext.provider || 'MediaPlayer';
        const sizeBytes = activeDownload?.sizeBytes || activeDownload?.totalBytes || activeContext.sizeBytes;
        const titles = {
            starting: 'Поток готовится',
            metadata: 'Получаем данные раздачи',
            downloading: 'Фильм скачивается',
            paused: 'Загрузка на паузе',
            complete: 'Файл готов к просмотру',
            preparing: 'Файл скачан, готовим просмотр',
            error: 'Не удалось продолжить загрузку',
            'playback-error': 'Поток не запустился',
            probing: 'Проверяем кодеки',
            remuxing: 'Запускаем быстрый поток',
            transcoding: trackAwareFallback === 'audio'
                ? 'Подготавливаем только звук, видео копируется без перекодирования.'
                : trackAwareFallback === 'video'
                    ? 'Подготавливаем только видео, аудиодорожка копируется без изменений.'
                    : 'Подготавливаем совместимый поток'
        };
        const notes = {
            starting: 'Подключаемся к раздаче…',
            metadata: 'Получаем список файлов раздачи и готовим начало видео…',
            downloading: hasAvailableDuration
                ? 'Плеер показывает доступный фрагмент. Длина растёт по мере обработки файла.'
                : 'Готовим первый фрагмент видео…',
            paused: 'Скачивание приостановлено. Нажмите «Продолжить», чтобы возобновить его.',
            complete: hasAvailableDuration
                ? 'Торрент скачан. Доступная длительность подтверждена HLS-плейлистом.'
                : progress.playable === true
                    ? 'Файл скачан полностью и отмечен как доступный для просмотра.'
                    : 'Торрент скачан. Ждём подтверждение готовности playback.',
            preparing: 'Торрент скачан, но playback ещё не подтвердил доступный поток.',
            error: playback?.message || progress.errorMessage || 'Проверьте состояние MediaPlayer и повторите запуск загрузки.',
            'playback-error': playback?.message
                ? `Просмотр временно недоступен: ${String(playback.message)}`
                : 'Просмотр временно недоступен. Загрузка торрента продолжается.',
            probing: 'Проверяем заголовок файла и выбираем remux или перекодирование…',
            remuxing: playback?.isReady
                ? 'Поток готов к просмотру и продолжает наполняться по мере загрузки.'
                : 'Собираем первые сегменты без перекодирования…',
            transcoding: playback?.isReady
                ? 'Идёт подготовка потока. Плеер запущен после безопасного буфера.'
                : trackAwareFallback === 'audio'
                    ? 'Видео копируется без перекодирования. Ждём первые 2 секунды звука…'
                    : 'Кодек требует подготовки. Ждём минимум 15 секунд буфера…'
        };

        const titleElement = status.querySelector('[data-status-title]');
        const stateElement = status.querySelector('[data-status-state]');
        const qualityElement = status.querySelector('[data-status-quality]');
        const providerElement = status.querySelector('[data-status-provider]');
        const downloadElement = status.querySelector('[data-status-download]');
        const speedElement = status.querySelector('[data-status-speed]');
        const peersElement = status.querySelector('[data-status-peers]');
        const availableElement = status.querySelector('[data-status-available]');
        const sizeElement = status.querySelector('[data-status-size]');
        const downloadBar = status.querySelector('[data-status-download-bar]');
        const downloadFill = status.querySelector('[data-status-download-fill]');
        const noteElement = status.querySelector('[data-status-note]');
        const remainingElement = status.querySelector('[data-status-remaining]');
        const actionsElement = status.querySelector('[data-status-actions]');

        status.dataset.state = normalizedState;
        titleElement.textContent = title;
        titleElement.setAttribute('data-status-heading', titles[normalizedState]);
        qualityElement.textContent = quality;
        providerElement.textContent = provider;
        stateElement.textContent = stateLabels[normalizedState];
        downloadElement.textContent = downloadPercent === null ? '—' : `${downloadPercent.toFixed(0)}%`;
        speedElement.textContent = speed;
        peersElement.textContent = String(peers);
        availableElement.textContent = hasAvailableDuration
            ? this.formatTorrentPlaybackDuration(availableDuration)
            : progress.playable === true ? 'Весь файл' : 'Пока нет';
        sizeElement.textContent = this.formatTorrentBytes(sizeBytes);
        downloadFill.style.width = `${downloadPercent === null ? 0 : downloadPercent}%`;
        if (downloadPercent === null) {
            downloadBar.removeAttribute('aria-valuenow');
            downloadBar.removeAttribute('aria-valuetext');
        } else {
            downloadBar.setAttribute('aria-valuenow', String(Math.round(downloadPercent)));
            downloadBar.setAttribute('aria-valuetext', `${downloadPercent.toFixed(0)}% скачано`);
        }
        noteElement.textContent = this.hlsPlaybackState || notes[normalizedState] || notes.starting;
        remainingElement.textContent = remaining
            ? `до полной загрузки: ${remaining}`
            : normalizedState === 'complete' ? 'файл скачан целиком' : '';
        actionsElement.replaceChildren();
        if (activeDownload) {
            const addAction = (action, label, primary = false) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = `torrent-playback-status__action${primary ? ' torrent-playback-status__action--primary' : ''}`;
                button.dataset.downloadAction = action;
                button.dataset.downloadId = activeDownload.id;
                button.textContent = label;
                button.setAttribute('aria-label', `${label}: ${title}`);
                actionsElement.appendChild(button);
            };
            if (activeDownload.status === 'complete' && activeDownload.playable === true) {
                addAction('play', 'Смотреть', true);
            } else if (['starting', 'downloading'].includes(activeDownload.status)) {
                addAction('pause', 'Пауза');
            } else if (['paused', 'error'].includes(activeDownload.status)) {
                addAction('resume', activeDownload.status === 'error' ? 'Повторить' : 'Продолжить');
            }
            addAction('delete', 'Удалить');
        } else if (this.torrentPlaybackSession) {
            const hint = document.createElement('span');
            hint.className = 'torrent-playback-status__actions-hint';
            hint.textContent = 'Управление загрузкой появится после сохранения её записи.';
            actionsElement.appendChild(hint);
        }
        status.hidden = false;
    }

    updateTorrentPlaybackAvailability(video = this.torrentPlaybackVideo) {
        // Torrent availability is owned by the MediaPlayer playback snapshot.
        // video.duration describes the current media element, not HLS readiness,
        // and must never replace an authoritative zero from the API.
        if (!video || !this.torrentPlaybackSession) return;
        if (this.latestTorrentPlaybackProgress?.playback) return;
    }

    /**
     * The player's timeline for a session: the whole film's length from ffprobe and how
     * much of the file is on disk. A converted copy or an unknown length leaves the
     * element's own duration in charge (see PlayerMediaControls.Timeline.describe).
     */
    getTorrentMediaTimeline(progress = {}) {
        const playback = progress?.playback;
        const totalSeconds = Number(playback?.totalDurationSeconds);
        if (!playback || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return null;
        const reported = Number(progress.progress);
        const downloadedFraction = Number.isFinite(reported)
            ? Math.max(0, Math.min(1, reported <= 1 ? reported : reported / 100))
            : null;
        return Object.freeze({ totalSeconds, downloadedFraction, complete: playback.isComplete === true });
    }

    syncTorrentVideoTimeline(video, progress = {}) {
        if (!video) return;
        video._torrentPlaybackSnapshot = progress.playback || null;
        video._mediaTimeline = this.getTorrentMediaTimeline(progress);
        if (typeof Event === 'function') video.dispatchEvent?.(new Event('extension-timeline-change'));
    }

    attachTorrentPlaybackVideo(video) {
        this.detachTorrentPlaybackVideo();
        if (!video) return;

        this.torrentPlaybackVideo = video;
        // Prepared preview frames belong to the downloaded file, so they outlive a new
        // playback session or another audio track.
        const session = this.torrentPlaybackSession;
        if (session?.downloadId) video.dataset.previewFramesKey = `torrent:${session.downloadId}:${session.selectedFile?.fileId ?? ''}`;
        const controller = this.playbackController;
        if (controller?.registerAdapter && typeof window.TorrentAdapter === 'function') {
            if (!controller.getAdapter(MOVIE_DETAILS_TORRENT_SOURCE)) controller.registerAdapter(new window.TorrentAdapter());
            video.dataset.progressOwner = 'canonical';
            video._torrentPlaybackSnapshot = this.latestTorrentPlaybackProgress?.playback || null;
            controller.attachExternalVideo(video, { providerId: MOVIE_DETAILS_TORRENT_SOURCE, selection: controller.getSelection() });
        }
        this.syncTorrentVideoTimeline(video, this.latestTorrentPlaybackProgress || {});
        // The releases cover the picture while one is chosen and prepared; once the film plays
        // they step aside (the search and the monitoring go on) and the pill shows the download.
        const stepAside = () => {
            if (this.torrentPlaybackVideo !== video) return;
            this.elements?.torrentSourcePanel?.classList.add('is-collapsed');
            this.torrentPrepSourceId = null;
            this.syncTorrentPrepCard();
            this.syncTorrentDownloadPill();
        };
        video.addEventListener('playing', stepAside, { once: true });
        this.applyTorrentTrackSnapshot(video);
        void this.refreshTorrentTracks();
        const updateAvailability = () => this.updateTorrentPlaybackAvailability(video);
        const events = ['loadedmetadata', 'durationchange', 'progress', 'canplay'];
        events.forEach(eventName => video.addEventListener(eventName, updateAvailability));
        this.torrentPlaybackVideoCleanup = () => {
            events.forEach(eventName => video.removeEventListener(eventName, updateAvailability));
            this.torrentPlaybackVideoCleanup = null;
            this.torrentPlaybackVideo = null;
            this.torrentPlaybackAvailableDurationSeconds = null;
        };
        updateAvailability();
    }

    detachTorrentPlaybackVideo() {
        this.clearTorrentSubtitleResources();
        if (this.torrentPlaybackVideo && this.playbackController?.externalVideoElement === this.torrentPlaybackVideo) {
            this.playbackController.flushProgress({ force: true });
            this.playbackController.detachExternalVideo();
        }
        if (this.torrentPlaybackStartTimer) clearTimeout(this.torrentPlaybackStartTimer);
        this.torrentPlaybackStartTimer = null;
        if (this.torrentPlaybackVideoCleanup) {
            this.torrentPlaybackVideoCleanup();
            this.syncTorrentDownloadPill?.();
            return;
        }
        this.torrentPlaybackVideo = null;
        this.torrentPlaybackAvailableDurationSeconds = null;
        this.syncTorrentDownloadPill?.();
    }

    disposeTorrentPlaybackVideo() {
        const video = this.torrentPlaybackVideo;
        // A newer source may already own currentHls. Dispose only this video's instance.
        const hls = video?._movieExtensionHls
            || (video && this.currentHls?.media === video ? this.currentHls : null);
        video?.pause();
        this.detachTorrentPlaybackVideo();
        if (hls) {
            if (this.currentHls === hls) this.currentHls = null;
            delete video._movieExtensionHls;
            hls.destroy();
        }
        video?.removeAttribute?.('src');
        video?.load?.();
    }

    // "rus"/"jpn" from the file become "Русский"/"Японский"; unknown or placeholder codes give null.
    getTorrentTrackLanguageName(code) {
        const value = String(code || '').trim().toLowerCase();
        if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(value) || /^(?:und|zxx|mis|mul|q[a-t][a-z])$/.test(value)) return null;
        try {
            const name = new Intl.DisplayNames(['ru'], { type: 'language', fallback: 'none' }).of(value);
            return name ? name.charAt(0).toLocaleUpperCase('ru') + name.slice(1) : null;
        } catch {
            return null;
        }
    }

    formatTorrentTrackChannels(channels) {
        const count = Number(channels);
        if (!Number.isSafeInteger(count) || count <= 0) return '';
        return { 1: 'моно', 2: 'стерео', 6: '5.1', 7: '6.1', 8: '7.1' }[count] || `${count} кан.`;
    }

    formatTorrentTrackCodec(codec) {
        const value = String(codec || '').trim().toLowerCase();
        if (!value) return '';
        const known = { pcm_bluray: 'PCM', pcm_s16le: 'PCM', pcm_s24le: 'PCM', truehd: 'TrueHD', eac3: 'E-AC3',
            opus: 'Opus', vorbis: 'Vorbis', subrip: 'SRT', hdmv_pgs_subtitle: 'PGS', dvd_subtitle: 'VobSub',
            webvtt: 'VTT', mov_text: 'Текст' };
        return known[value] || (value.startsWith('pcm_') ? 'PCM' : value.toUpperCase());
    }

    // A title that only repeats the language ("English", "rus") adds nothing to the label.
    isTorrentTrackTitleLanguage(title, code) {
        const value = String(title || '').trim().toLowerCase();
        if (!value || !code) return false;
        const names = [String(code).toLowerCase(), this.getTorrentTrackLanguageName(code)];
        try {
            names.push(new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(String(code).toLowerCase()));
        } catch { /* An invalid code has no English name. */ }
        return names.some(name => name && name.toLowerCase() === value);
    }

    getTorrentTrackLabel(track) {
        const language = this.getTorrentTrackLanguageName(track.language);
        const title = String(track.title || '').trim();
        // The language leads: it is what decides the dub. A title adds the studio or "Дубляж".
        const lead = language || (title ? '' : `Дорожка ${track.streamIndex + 1}`);
        return [lead, title && !(language && this.isTorrentTrackTitleLanguage(title, track.language)) ? title : '',
            this.formatTorrentTrackChannels(track.channels), this.formatTorrentTrackCodec(track.codec)]
            .filter(Boolean).join(' · ');
    }

    clearTorrentSubtitleResources() {
        this.torrentSubtitleAbortController?.abort();
        this.torrentSubtitleAbortController = null;
        for (const url of this.torrentSubtitleBlobUrls || []) URL.revokeObjectURL(url);
        this.torrentSubtitleBlobUrls = new Set();
    }

    async loadTorrentSubtitle(video, track, subtitle, session, controller) {
        const service = this.mediaPlayerService;
        const url = new URL(service.normalizeServiceUrl(subtitle.url));
        const manifest = new URL(service.normalizeServiceUrl(session.hlsUrl));
        if (!Number.isSafeInteger(subtitle.streamIndex) || subtitle.streamIndex < 0
            || url.origin !== manifest.origin
            || url.pathname !== `/api/playback/sessions/${encodeURIComponent(session.sessionId)}/subtitles/${subtitle.streamIndex}.vtt`
            || !manifest.searchParams.get('token') || url.searchParams.get('token') !== manifest.searchParams.get('token')
            || url.username || url.password || url.hash) throw new Error('Invalid subtitle capability');
        const requestController = new AbortController();
        const abort = () => requestController.abort();
        if (controller.signal.aborted) abort();
        else controller.signal.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(abort, 35_000);
        let reader;
        try {
            // Keep the same abort signal through headers and the entire body.
            const response = await service.fetchImpl(url.toString(), {
                headers: { Accept: 'text/vtt' }, redirect: 'error', credentials: 'omit', signal: requestController.signal
            });
            if (!response.ok || !/^text\/vtt(?:\s*;|$)/i.test(response.headers.get('content-type') || '')
                || Number(response.headers.get('content-length')) > 4 * 1024 * 1024 || !response.body) {
                await response.body?.cancel();
                throw new Error('Subtitle unavailable');
            }
            reader = response.body.getReader();
            const chunks = [];
            let bytes = 0;
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                bytes += value.byteLength;
                if (bytes > 4 * 1024 * 1024) throw new Error('Subtitle too large');
                chunks.push(value);
            }
            if (requestController.signal.aborted || this.torrentPlaybackSession !== session
                || this.torrentPlaybackVideo !== video || !video.contains(track)) return;
            const blob = new Blob(chunks, { type: 'text/vtt' });
            if (!/^\uFEFF?WEBVTT(?:\s|$)/.test(await blob.text())) throw new Error('Invalid subtitle content');
            if (requestController.signal.aborted || this.torrentPlaybackSession !== session
                || this.torrentPlaybackVideo !== video || !video.contains(track)) return;
            const blobUrl = URL.createObjectURL(blob);
            this.torrentSubtitleBlobUrls.add(blobUrl);
            track.src = blobUrl;
        } finally {
            clearTimeout(timer);
            controller.signal.removeEventListener('abort', abort);
            await reader?.cancel().catch(() => undefined);
        }
    }

    applyTorrentTrackSnapshot(video = this.torrentPlaybackVideo) {
        const snapshot = this.torrentTracksSnapshot;
        if (!video || !snapshot) return;
        video._movieExtensionMediaTracks = {
            audio: snapshot.audio.map(track => ({ ...track, label: this.getTorrentTrackLabel(track) })),
            subtitles: snapshot.subtitles,
            selectedAudioStreamIndex: snapshot.selectedAudioStreamIndex,
            selectAudio: streamIndex => { void this.changeTorrentAudioTrack(streamIndex); }
        };
        const previousModes = new Map(Array.from(video.querySelectorAll('track[data-torrent-subtitle]'))
            .map(track => [track.dataset.torrentSubtitle, track.track?.mode]));
        this.clearTorrentSubtitleResources();
        const controller = new AbortController();
        this.torrentSubtitleAbortController = controller;
        const session = this.torrentPlaybackSession;
        const pending = [];
        video.querySelectorAll('track[data-torrent-subtitle]').forEach(track => track.remove());
        for (const subtitle of snapshot.subtitles) {
            if (!subtitle.supported || !subtitle.url) continue;
            const track = document.createElement('track');
            track.kind = 'subtitles';
            track.dataset.torrentSubtitle = String(subtitle.streamIndex);
            track.label = this.getTorrentTrackLabel(subtitle);
            track.srclang = subtitle.language || 'und';
            const mode = previousModes.get(String(subtitle.streamIndex))
                || (this.torrentSubtitlePreference === String(subtitle.streamIndex) ? 'showing' : 'disabled');
            video.append(track);
            if (track.track) track.track.mode = mode;
            pending.push({ track, subtitle });
        }
        // Fetch only the selected language, serially, within the converter pool limit.
        const attempted = new Set();
        let loading = false;
        const selectedTrack = () => {
            const enabled = pending.filter(({ track }) => video.contains(track) && track.track?.mode !== 'disabled');
            const selected = enabled.find(({ subtitle }) => this.torrentSubtitlePreference === String(subtitle.streamIndex)) || enabled[0];
            // Native automatic selection can enable extra tracks as they are appended.
            for (const item of enabled) if (item !== selected) item.track.track.mode = 'disabled';
            this.torrentSubtitlePreference = selected ? String(selected.subtitle.streamIndex) : null;
            return selected;
        };
        const loadSelected = async () => {
            if (controller.signal.aborted) return;
            selectedTrack();
            if (loading) return;
            loading = true;
            try {
                let selected;
                while (!controller.signal.aborted && (selected = selectedTrack()) && !attempted.has(selected.track)) {
                    const { track, subtitle } = selected;
                    attempted.add(track);
                    try {
                        await this.loadTorrentSubtitle(video, track, subtitle, session, controller);
                    } catch {
                        if (controller.signal.aborted || this.torrentPlaybackSession !== session || this.torrentPlaybackVideo !== video) return;
                        track.remove();
                        this.setTorrentSourceStatus('Не удалось загрузить субтитры. Повторите запуск просмотра.', 'error');
                        video.dispatchEvent(new Event('extension-player-tracks-ready'));
                    }
                }
            } finally {
                loading = false;
            }
        };
        const onTrackChange = () => { void loadSelected(); };
        video.textTracks.addEventListener('change', onTrackChange);
        controller.signal.addEventListener('abort', () => video.textTracks.removeEventListener('change', onTrackChange), { once: true });
        void loadSelected();
        video.dispatchEvent(new Event('extension-player-tracks-ready'));
    }

    async refreshTorrentTracks() {
        const session = this.torrentPlaybackSession;
        if (!session || !this.mediaPlayerService?.getPlaybackTracks
            || this.mediaPlayerService.capabilities?.playback?.trackSelection !== true) return;
        if (this.torrentTracksRequestSession === session.sessionId) return;
        this.torrentTracksRequestSession = session.sessionId;
        try {
            const tracks = await this.mediaPlayerService.getPlaybackTracks(session);
            if (this.torrentPlaybackSession !== session) return;
            this.torrentTracksSnapshot = tracks;
            this.applyTorrentTrackSnapshot();
            // Blu-ray .m2ts files keep track languages outside the video file, so the menu can only number them.
            const unnamed = tracks.audio.length > 1 && tracks.audio.every(track =>
                !this.getTorrentTrackLanguageName(track.language) && !String(track.title || '').trim());
            if (unnamed) {
                this.setTorrentSourceStatus('В этом файле не подписаны языки озвучки, поэтому дорожки только пронумерованы. Сменить озвучку: настройки плеера → «Озвучка».');
            }
        } catch {
            if (this.torrentPlaybackSession !== session) return;
            if (this.latestTorrentPlaybackProgress?.playback?.isReady) {
                this.setTorrentSourceStatus('Не удалось получить дорожки. Повторите запуск просмотра.', 'error');
            }
        } finally {
            if (this.torrentTracksRequestSession === session.sessionId) this.torrentTracksRequestSession = null;
        }
    }

    getTorrentVideoResume(video) {
        return { currentTime: Number(video?.currentTime) || 0, paused: video?.paused !== false,
            volume: video?.volume ?? 1, muted: video?.muted === true, playbackRate: video?.playbackRate || 1 };
    }

    async changeTorrentAudioTrack(audioStreamIndex) {
        const session = this.torrentPlaybackSession;
        const snapshot = this.torrentTracksSnapshot;
        if (!session || !snapshot?.audio.some(track => track.streamIndex === audioStreamIndex)
            || snapshot.selectedAudioStreamIndex === audioStreamIndex) return false;
        const video = this.torrentPlaybackVideo;
        const pending = this.torrentAudioSwitch;
        const resume = pending?.session === session && pending.video === video
            ? pending.resume : this.getTorrentVideoResume(video);
        const operation = { session, video, resume };
        this.torrentAudioSwitch = operation;
        this.torrentSubtitlePreference = video?.querySelector('track[data-torrent-subtitle]')
            ? Array.from(video.querySelectorAll('track[data-torrent-subtitle]')).find(track => track.track?.mode === 'showing')?.dataset.torrentSubtitle || null : null;
        this.setTorrentSourceStatus('Переключаем озвучку. Позиция просмотра сохранена…');
        try {
            // Keep the old session playing while the selected audio is prepared.
            if (session.downloadId) return await this.playSavedTorrent(session.downloadId, { audioStreamIndex, resume });
            const args = this.torrentPlaybackSourceArgs;
            return args ? await this.startTorrentPlayback(args.sourceId, args.fileId, { audioStreamIndex, resume }) : false;
        } finally {
            if (this.torrentAudioSwitch === operation) this.torrentAudioSwitch = null;
        }
    }

    waitForTorrentPlaybackStart(video, isCurrentPlayer) {
        if (this.torrentPlaybackStartTimer) clearTimeout(this.torrentPlaybackStartTimer);
        this.torrentPlaybackStartTimer = null;

        const attempt = () => {
            if (!isCurrentPlayer()) return;

            const playback = this.latestTorrentPlaybackProgress?.playback || null;
            const requiredSeconds = Number(playback?.startupBufferSeconds)
                || (playback?.mode === 'transcode' ? 15 : 2);
            const availableSeconds = Number(playback?.availableDurationSeconds);
            const bufferedSeconds = video.buffered?.length
                ? Math.max(0, video.buffered.end(video.buffered.length - 1) - video.currentTime)
                : 0;
            const enoughBuffered = bufferedSeconds >= Math.min(
                requiredSeconds,
                Number.isFinite(availableSeconds) && availableSeconds > 0
                    ? availableSeconds
                    : requiredSeconds
            );
            const ready = video.readyState >= 2
                && (playback?.isComplete || enoughBuffered || (playback?.isReady && video.readyState >= 3));

            if (ready) {
                const resume = this.torrentPlaybackResume;
                if (resume) {
                    // A new HLS stream keeps the full timeline. Wait until the
                    // saved position is seekable instead of restarting at zero.
                    const target = resume.currentTime;
                    const seekableEnd = video.seekable?.length ? video.seekable.end(video.seekable.length - 1) : 0;
                    if (target > 0 && seekableEnd < target && !playback?.isComplete) {
                        this.torrentPlaybackSeekDeadline ||= Date.now() + 30_000;
                        if (Date.now() >= this.torrentPlaybackSeekDeadline) {
                            this.torrentPlaybackResume = null;
                            this.torrentPlaybackSeekDeadline = null;
                            this.setTorrentSourceStatus('Позиция просмотра ещё не готова. Возобновите просмотр после буферизации.', 'error');
                            video.pause();
                            return;
                        }
                        this.torrentPlaybackStartTimer = setTimeout(attempt, 400);
                        return;
                    }
                    video.currentTime = Math.min(target, Number.isFinite(video.duration) ? video.duration : target);
                    video.volume = resume.volume;
                    video.muted = resume.muted;
                    video.playbackRate = resume.playbackRate;
                    this.torrentPlaybackResume = null;
                    this.torrentPlaybackSeekDeadline = null;
                }
                this.torrentPlaybackStartTimer = null;
                this.hlsPlaybackState = '';
                this.renderTorrentPlaybackStatus();
                if (resume?.paused) { video.pause(); return; }
                video.play().catch(error => console.log('Autoplay blocked', error));
                return;
            }

            if (playback?.state === 'transcoding' && !playback?.isReady) {
                this.hlsPlaybackState = `Буферизация перед запуском · нужно ${requiredSeconds} с`;
            } else if (playback?.state === 'probing') {
                this.hlsPlaybackState = 'Определяем формат видео…';
            }
            this.renderTorrentPlaybackStatus();
            this.torrentPlaybackStartTimer = setTimeout(attempt, 400);
        };

        attempt();
    }

    startTorrentProgressMonitoring(session) {
        this.stopTorrentProgressMonitoring();
        if (!session?.progressUrl || !this.mediaPlayerService) return;
        const monitorToken = ++this.torrentProgressMonitorToken;
        const abortController = new AbortController();
        this.torrentProgressAbortController = abortController;
        this.torrentProgressPollDelayMs = 2500;
        const schedulePoll = () => {
            if (monitorToken !== this.torrentProgressMonitorToken) return;
            this.torrentProgressTimer = setTimeout(() => void poll(), this.torrentProgressPollDelayMs);
        };
        const poll = async () => {
            if (monitorToken !== this.torrentProgressMonitorToken) return;
            if (this.torrentProgressRequestActive || this.torrentPlaybackSession?.sessionId !== session.sessionId) return;
            this.torrentProgressRequestActive = true;
            try {
                const progress = await this.mediaPlayerService.getPlaybackProgress(session.progressUrl, {
                    signal: abortController.signal
                });
                if (this.torrentPlaybackSession?.sessionId === session.sessionId) {
                    this.torrentServiceHealth = 'healthy';
                    this.torrentProgressPollDelayMs = 2500;
                    this.torrentHasPlaybackSnapshot = true;
                    this.renderTorrentPlaybackStatus(progress || {});
                    const trackState = progress?.playback?.isComplete ? 'complete'
                        : progress?.playback?.isReady ? 'ready' : '';
                    if (trackState && trackState !== this.torrentTracksRefreshState) {
                        this.torrentTracksRefreshState = trackState;
                        void this.refreshTorrentTracks();
                    }
                }
            } catch (error) {
                if (monitorToken !== this.torrentProgressMonitorToken) return;
                const requestAborted = this.mediaPlayerService.isRequestAbortedError?.(error) === true
                    || error?.code === 'request_aborted';
                if (requestAborted) return;
                if (this.torrentPlaybackSession?.sessionId === session.sessionId) {
                    const serviceUnavailable = this.mediaPlayerService.isServiceUnavailableError?.(error) === true;
                    if (serviceUnavailable) {
                        this.torrentServiceHealth = 'unavailable';
                        this.torrentProgressPollDelayMs = Math.min(
                            30_000,
                            Math.max(5_000, this.torrentProgressPollDelayMs * 2)
                        );
                        this.hlsPlaybackState = `${this.getTorrentServiceUnavailableMessage()} · повторяем проверку…`;
                        this.renderTorrentPlaybackStatus();
                    } else {
                        this.torrentProgressPollDelayMs = 2500;
                        this.renderTorrentPlaybackStatus({
                            ...this.latestTorrentPlaybackProgress,
                            state: 'error',
                            errorMessage: error?.message
                        });
                    }
                }
            } finally {
                if (monitorToken === this.torrentProgressMonitorToken) {
                    this.torrentProgressRequestActive = false;
                    if (this.torrentPlaybackSession?.sessionId === session.sessionId) schedulePoll();
                }
            }
        };
        void poll();
    }

    stopTorrentProgressMonitoring() {
        this.torrentProgressMonitorToken += 1;
        this.torrentProgressAbortController?.abort();
        this.torrentProgressAbortController = null;
        if (this.torrentProgressTimer) clearTimeout(this.torrentProgressTimer);
        this.torrentProgressTimer = null;
        this.torrentProgressPollDelayMs = 2500;
        this.torrentProgressRequestActive = false;
    }

    async revokeTorrentPlaybackSession() {
        const session = this.torrentPlaybackSession;
        this.torrentPlaybackSession = null;
        this.torrentPlaybackGeneration = (this.torrentPlaybackGeneration || 0) + 1;
        this.torrentAudioSwitch = null;
        this.torrentPlaybackResume = null;
        this.torrentPlaybackSeekDeadline = null;
        this.stopTorrentProgressMonitoring();
        this.disposeTorrentPlaybackVideo();
        if (!session?.sessionId || !this.mediaPlayerService) return;
        try {
            await this.mediaPlayerService.revokePlaybackSession(session.sessionId);
        } catch (error) {
            console.warn('[MovieDetails] Failed to revoke MediaPlayer playback session:', error?.code || error);
        }
    }
}

function installMovieDetailsTorrentPanel(targetClass) {
    const source = MovieDetailsTorrentPanelMethods.prototype;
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
    window.MovieDetailsTorrentPanelMethods = MovieDetailsTorrentPanelMethods;
    window.installMovieDetailsTorrentPanel = installMovieDetailsTorrentPanel;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsTorrentPanelMethods, installMovieDetailsTorrentPanel, MOVIE_DETAILS_TORRENT_SOURCE };
}
