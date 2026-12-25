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

/** A text of the player's group in the page's language. */
const say = (key, fallback, params = {}) =>
    (typeof window !== 'undefined' && window.PlayerLocale?.t?.(key, params, fallback)) || fallback;

const trackLocale = () => (typeof window !== 'undefined' && window.PlayerLocale?.locale) || 'ru';

/** TorrentEpisodes.js; the tests load this file alone. */
const torrentEpisodes = () => (typeof window !== 'undefined' && window.TorrentEpisodes) || require('./TorrentEpisodes.js');

const TORRENT_ACTION_ICONS = Object.freeze({
    pause: '<svg data-icon="PAUSE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.2 3H6.8A1.2 1.2 0 0 1 8 4.2V15.8A1.2 1.2 0 0 1 6.8 17H5.2A1.2 1.2 0 0 1 4 15.8V4.2A1.2 1.2 0 0 1 5.2 3ZM13.2 3H14.8A1.2 1.2 0 0 1 16 4.2V15.8A1.2 1.2 0 0 1 14.8 17H13.2A1.2 1.2 0 0 1 12 15.8V4.2A1.2 1.2 0 0 1 13.2 3Z"/></svg>',
    resume: '<svg data-icon="ARROW_DOWN" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 4V16M5 11L10 16L15 11"/></svg>',
    delete: '<svg data-icon="TRASH" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7 4V3A1 1 0 0 1 8 2H12A1 1 0 0 1 13 3V4H16A1 1 0 0 1 17 5V6A1 1 0 0 1 16 7H4A1 1 0 0 1 3 6V5A1 1 0 0 1 4 4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 8V15A2 2 0 0 0 7 17H13A2 2 0 0 0 15 15V8M10 10V13"/></svg>'
});

/** The three releases of the first screen, in their order. */
const TORRENT_PICKS = Object.freeze([
    { kind: 'fast', get label() { return say('torrent_pick_fast', 'Быстрый старт'); }, get reason() { return say('torrent_pick_fast_why', 'Много сидов: начнётся раньше'); } },
    { kind: 'best', get label() { return say('torrent_pick_best', 'Лучшее качество'); }, get reason() { return say('torrent_pick_best_why', 'Самая высокая чёткость'); } },
    { kind: 'small', get label() { return say('torrent_pick_small', 'Экономно'); }, get reason() { return say('torrent_pick_small_why', 'Меньше всего места на диске'); } }
]);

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
        if (bytes < 1024) return `${Math.round(bytes)} ${say('size_b', 'Б')}`;
        const units = [say('size_kb', 'КБ'), say('size_mb', 'МБ'), say('size_gb', 'ГБ'), say('size_tb', 'ТБ')];
        let amount = bytes;
        let unitIndex = -1;
        do {
            amount /= 1024;
            unitIndex += 1;
        } while (amount >= 1024 && unitIndex < units.length - 1);
        const digits = amount >= 10 ? 0 : 1;
        return `${Utils.formatDecimal(amount, { least: digits, most: digits })} ${units[unitIndex]}`;
    }

    formatTorrentRate(value) {
        return say('size_rate', '{size}/с', { size: this.formatTorrentBytes(Math.max(0, Number(value) || 0)) });
    }

    formatTorrentError(error) {
        // A failure without a code is a mistake in the code: its words are not for people.
        return (error?.code && window.MediaPlayerService?.errorText(error.code)) || say('torrent_failed', 'Не удалось получить торрент-раздачи.');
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
        this.syncTorrentPanelTitles();
        if (focus) tabs[active]?.focus();
    }

    /**
     * «Кинозал» names the screen instead of showing tabs: every release, or what is already saved.
     * The panel lies over the player's title, so it says itself which episode it is for.
     */
    syncTorrentPanelTitles() {
        const episode = this.getTorrentEpisode();
        const name = episode && window.PlayerLocale.episodeName(episode.seasonNumber, episode.episodeNumber);
        const title = this.elements?.torrentSourcePanel?.querySelector?.('#torrentAllTitle');
        if (title) title.textContent = [this.torrentPanelTab === 'downloads' ? say('torrent_saved', 'Уже скачано') : say('torrent_all', 'Все раздачи'), name].filter(Boolean).join(' · ');
        const intro = this.elements?.torrentSourcePanel?.querySelector?.('.torrent-hello__text');
        if (!intro) return;
        const isSaved = Boolean(this.torrentDownloads?.length) && this.getTorrentPinnedCopy()?.status === 'complete';
        const subject = { title: name || say('torrent_film', 'Фильм') };
        intro.textContent = isSaved
            ? say('torrent_intro_saved', '{title} уже на этом компьютере. Можно смотреть сразу или выбрать другую раздачу.', subject)
            : say('torrent_intro', '{title} скачивается на компьютер и начинает играть почти сразу, не дожидаясь конца загрузки.', subject);
    }

    /** The copy shown over the releases: the one that plays or downloads now, otherwise one that is ready to be watched. */
    getTorrentPinnedCopy(copies = this.getMatchingTorrentDownloads()) {
        const current = this.torrentActiveContext;
        return copies.find(({ id, status }) => (current ? String(id) === String(current.downloadId) : status === 'complete')) || null;
    }

    toggleOtherTorrents() {
        this.torrentOthersShown = !this.torrentOthersShown;
        this.renderTorrentSources(this.torrentSources);
        this.elements?.torrentSourceList?.querySelector('[data-torrent-others]')?.focus?.();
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
        const { fitting, others } = this.splitTorrentSources();
        const available = this.torrentOthersShown ? [...fitting, ...others] : fitting;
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
        setCount(this.elements?.torrentTabSources, fitting.length);
        setCount(this.elements?.torrentTabDownloads, this.selectedMovie ? this.getMatchingTorrentDownloads().length : 0);

        const open = this.isTorrentPanelShown();
        for (const button of this.getTorrentToggleButtons()) {
            button.setAttribute('aria-expanded', String(open));
            if (fitting.length) button.setAttribute('data-torrent-count', String(fitting.length));
            else button.removeAttribute('data-torrent-count');
        }
        // CSS shows the hint only in the small window, over an empty stage.
        if (this.elements?.torrentPlayerHint) this.elements.torrentPlayerHint.hidden = !open;
        this.syncTorrentPrepCard?.();
    }


    /** Release ids live for 15 minutes on the service, so a finished search is reused for less. */
    isTorrentSearchReusable(movie = this.selectedMovie, minutes = 10) {
        const finishedAt = Number(this.torrentSearchFinishedAt);
        return this.torrentSearchState?.status === 'completed'
            && this.torrentSources?.length > 0
            && this.torrentSearchKey === this.getTorrentSearchKey(movie)
            && Number.isFinite(finishedAt)
            && Date.now() - finishedAt < minutes * 60 * 1000;
    }

    /** A search brings the whole season, so its list serves every episode of it. */
    getTorrentSearchKey(movie = this.selectedMovie) {
        return `${this.getTorrentMovieKey(movie)}:${this.getTorrentPlaybackIdentity(movie).seasonNumber ?? ''}`;
    }

    /** What the panel is open for and what a release plays: the film, or one episode. */
    getTorrentEpisodeKey(movie = this.selectedMovie) {
        return `${this.getTorrentSearchKey(movie)}:${this.getTorrentPlaybackIdentity(movie).episodeNumber ?? ''}`;
    }

    /** The panel behind the film comes forward as it was left. */
    unfoldTorrentPanel() {
        const panel = this.elements.torrentSourcePanel;
        panel.classList.remove('is-collapsed');
        this.renderTorrentSources(this.torrentSources);
        this.focusTorrentRegion(panel);
        // A copy from Downloads plays without a search, a start cuts it short, and releases expire while the film plays.
        const { status } = this.torrentSearchState;
        if (status === 'idle' || (this.torrentSources.length && status === 'completed' && !this.isTorrentSearchReusable())) {
            void this.searchTorrentSources();
        }
        return true;
    }

    async toggleTorrentPanel() {
        const panel = this.elements?.torrentSourcePanel;
        // Still open for the episode before: it opens anew for the chosen one.
        if (panel && !panel.hidden && this.torrentPanelKey === this.getTorrentEpisodeKey()) {
            if (panel.classList.contains('is-collapsed')) return this.unfoldTorrentPanel();
            this.leaveTorrentPanel();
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
        const hasEpisode = isSeries && Number.isSafeInteger(seasonNumber) && Number.isSafeInteger(episodeNumber);
        const placed = hasEpisode ? this.openTorrentWindow(seasonNumber, episodeNumber) : this.openTorrentWindow();
        return this.openTorrentPicker({ playDownloadId: isSeries && !hasEpisode ? null : downloadId, placed });
    }

    /**
     * Opens the player's window for a torrent of the film, or of one episode. Resolves once the
     * place the viewer left it at is in the selection. A player folded to the corner only unfolds:
     * it keeps its own episode and place.
     */
    async openTorrentWindow(seasonNumber = null, episodeNumber = null) {
        const movie = this.selectedMovie;
        const modal = this.getPlayerModal();
        if (modal.isMinimized()) {
            this.restorePlayer();
            return;
        }
        const controller = this.playbackController;
        const selection = {
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || null,
            imdbId: movie.externalId?.imdb || movie.imdbId || null,
            title: movie.name || movie.nameRu || '',
            mediaType: this.isTorrentMovie(movie) ? 'movie' : (movie.type || 'tv-series'),
            seasonNumber,
            episodeNumber,
            source: 'HERO_WATCH',
            initialTimestamp: 0
        };
        controller?.setContainer(this.elements.videoContainer, this.elements.videoPlayerModal);
        controller?.setSelection(selection);
        if (!modal.isShown()) {
            this.showVideoModal(movie);
            this.videoModalMovie = movie;
            this.populateSourceSelector();
        }
        const version = () => controller?.getSelectionContext?.().selectionVersion;
        const versionAtOpening = version();
        const initialTimestamp = await this.savedPlace(movie, seasonNumber, episodeNumber);
        // Another episode was chosen, or something has started, while the place was read.
        if (initialTimestamp > 0 && version() === versionAtOpening) controller?.setSelection({ ...selection, initialTimestamp });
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

    /**
     * Another episode was chosen while a torrent is the source: the panel opens for it, and the
     * release that was playing goes on by itself where it has the episode (followTorrentRelease).
     */
    async openTorrentEpisode() {
        const isChosen = this.torrentPlaybackSession || this.torrentPrepSourceId;
        const followed = isChosen ? this.torrentActiveContext : this.torrentFollowed;
        this.beginSourceSwitchRequest();
        void this.dropTorrentPlayer();
        this.torrentFollowed = followed ? { ...followed, tried: new Set(), isBusy: false, isLast: false } : null;
        this.torrentPrepDismissed = false;
        this.torrentPanelKey = null; // opens anew even for the episode that was playing
        return this.openTorrentPicker();
    }

    /** Nothing starts by itself any more: the list comes back with what went wrong. */
    /** No releases will come: the list offers to try again. */
    failTorrentSearch(message) {
        if (!this.torrentSources.length) {
            this.torrentSearchState = { status: 'error', found: 0 };
            this.renderTorrentSources([]);
        }
        return this.failTorrentPanel(message);
    }

    failTorrentPanel(message) {
        this.torrentFollowed = null;
        this.syncTorrentPrepCard();
        this.setTorrentSourceStatus(message, 'error');
        return false;
    }

    /** MediaPlayer does not answer: a notice over a playing film, else the source's card with a way on. */
    showTorrentsUnavailable(onRetry) {
        const code = this.mediaPlayerSetupState?.errorCode;
        const message = code ? this.formatTorrentError({ code }) : say('torrent_needs_setup', 'Включите и проверьте MediaPlayer в настройках расширения.');
        if (this.activePlayerId || this.torrentPlaybackSession) {
            Utils.showToast(message, 'error');
            return;
        }
        window.PlayerSourceLifecycle?.setState(this.elements.videoContainer, 'error', { message, onRetry, onTryOther: this.getOtherSourceAction() });
    }

    /** «Попробовать другой источник», where the page has online sources to try; a watch room chooses them itself. */
    getOtherSourceAction() {
        return this.proPlayerEnabled && !this.watchRoomController?.room ? () => this.tryOtherWatchSource() : undefined;
    }

    /**
     * The release to go on with: the same one, or the one the same group made for this episode.
     * Another group's is never chosen for the viewer: it has another picture and another dub.
     */
    findFollowedTorrent({ title, quality, sizeBytes, tried }) {
        const { family } = torrentEpisodes();
        const identity = source => this.getTorrentSourceIdentity(source);
        const { named, fitting } = this.splitTorrentSources();
        const left = [...named, ...fitting].filter(source => !tried.has(identity(source)));
        const same = identity({ title, quality, sizeBytes });
        const group = family(title);
        return left.find(source => identity(source) === same) || left.find(source => source.title === title)
            || (group && left.find(source => family(source.title) === group)) || null;
    }

    /** A copy of the chosen episode on this computer: of the followed release, else any whole one. */
    findFollowedCopy({ title, provider }) {
        const copies = this.getMatchingTorrentDownloads();
        return copies.find(copy => copy.title === title && copy.provider === provider
            && ['complete', 'downloading', 'starting'].includes(copy.status))
            || copies.find(copy => copy.status === 'complete') || null;
    }

    /**
     * Starts the chosen episode from the followed release once the list has it; called again as the
     * list grows, `isLast` when nothing more will come.
     * @returns {Promise<boolean>} whether the list has been left behind: the episode starts, or the
     *   viewer has to choose its file
     */
    async followTorrentRelease({ isLast = false } = {}) {
        const followed = this.torrentFollowed;
        const movie = this.selectedMovie;
        if (!followed || !movie) return false;
        followed.isLast ||= isLast;
        if (followed.isBusy) return false;
        const requestId = this.torrentRequestId;
        const identity = this.getTorrentPlaybackIdentity(movie);
        const isCurrent = () => this.torrentFollowed === followed && this.isTorrentRequestCurrent(requestId, movie);
        for (let source; (source = this.findFollowedTorrent(followed));) {
            followed.tried.add(this.getTorrentSourceIdentity(source));
            followed.isBusy = true;
            this.syncTorrentPrepCard();
            let prepared = null;
            try {
                prepared = await this.mediaPlayerService.preparePlayback({ sourceId: source.sourceId, ...identity });
            } catch (error) {
                console.warn('[MovieDetails] The release did not open for the next episode:', error?.code || error);
            }
            if (!isCurrent()) return false;
            followed.isBusy = false;
            const files = prepared?.files || [];
            const isThere = files.some(file => file.seasonNumber === identity.seasonNumber && file.episodeNumber === identity.episodeNumber);
            if (isThere || (files.length && files.every(file => file.episodeNumber == null))) {
                // Without a file (two of the episode, names that do not tell) the viewer is asked which.
                const file = torrentEpisodes().findFile(files, identity, { title: source.title, played: followed });
                await this.startTorrentPlayback(source.sourceId, file?.fileId ?? null, { prepared });
                return true;
            }
        }
        if (followed.isLast) {
            this.torrentFollowed = null;
            this.syncTorrentPrepCard();
            if (this.splitTorrentSources().fitting.length) this.setTorrentSourceStatus(say('torrent_same_release_ends', 'В прежней раздаче этой серии нет. Выберите другую.'));
        }
        return false;
    }

    /** `placed` settles when the place `playDownloadId` starts from is known (openTorrentWindow). */
    async openTorrentPicker({ playDownloadId = null, placed = null } = {}) {
        const panel = this.elements?.torrentSourcePanel;
        const movie = this.selectedMovie;
        if (!panel || !movie) return false;
        this.clearTorrentFileSelection(false);

        if (!(await this.refreshMediaPlayerReadiness())) {
            const followed = this.torrentFollowed;
            this.torrentFollowed = null;
            panel.hidden = true;
            this.syncTorrentPanelChrome();
            this.showTorrentsUnavailable(() => {
                this.torrentFollowed = followed;
                void this.openTorrentPicker({ playDownloadId, placed });
            });
            return false;
        }

        const key = this.getTorrentEpisodeKey(movie);
        if (this.torrentActiveContext && this.torrentActiveContext.key !== key) {
            this.torrentActiveContext = null;
            this.latestTorrentPlaybackProgress = { state: 'starting' };
        }
        const isSameEpisode = this.torrentPanelKey === key;
        this.torrentPanelKey = key;
        const next = this.torrentNextList;
        this.torrentNextList = null;
        if (next?.key === this.getTorrentSearchKey(movie)) {
            this.torrentSources = next.sources;
            this.torrentSearchKey = next.key;
            this.torrentSearchFinishedAt = next.finishedAt;
            this.torrentSearchState = { status: 'completed', found: next.sources.length };
        }
        // Going on by itself takes the release at once, without the minutes a viewer needs to choose.
        const isListKept = this.isTorrentSearchReusable(movie, this.torrentFollowed ? 14 : 10);
        const reopened = panel.hidden && isSameEpisode && isListKept;
        if (!panel.hidden && isSameEpisode) return this.unfoldTorrentPanel();
        panel.classList.remove('is-collapsed');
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
        this.cancelActiveTorrentSearch();
        this.torrentDownloads = this.getMatchingTorrentDownloads();
        this.torrentOthersShown = false;
        this.torrentPanelView = 'picks';
        this.setTorrentPanelTab('sources');
        if (isListKept) {
            // Another episode of the season: its releases are in the list, under the same filters.
            this.renderTorrentSources(this.torrentSources);
        } else {
            this.torrentSources = [];
            this.torrentSearchKey = null;
            this.torrentSearchState = { status: 'idle', found: 0 };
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
                value: 'all', attribute: 'data-quality-filter', selector: '[data-quality-filter]'
            });
            this.setTorrentSourceControlsVisible(false);
            this.renderTorrentSources([], { isAwaited: !playDownloadId });
            this.setTorrentSourceStatus(say('torrent_checking_service', 'Проверяем MediaPlayer…'));
        }

        if (!this.isTorrentAvailable(movie)) {
            return this.failTorrentSearch(say('torrent_series_need_update', 'Для просмотра сериалов обновите MediaPlayer и проверьте подключение в настройках.'));
        }

        try {
            const capabilities = await this.mediaPlayerService.getCapabilities();
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            const moviesCapability = this.isTorrentMovie(movie)
                ? capabilities?.torrents?.movies : capabilities?.torrents?.television;
            if (moviesCapability?.supported === false || moviesCapability?.status !== 'ready') {
                throw new MediaPlayerServiceError('torrent_not_configured');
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
                    await placed;
                    if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
                    return await this.playSavedTorrent(routed.id);
                }
                Utils.showToast(say('torrent_copy_gone', 'Этой раздачи больше нет на компьютере. Выберите другую.'), 'error');
            }

            if (this.torrentFollowed) {
                const copy = this.findFollowedCopy(this.torrentFollowed);
                if (copy) return await this.playSavedTorrent(copy.id);
                // «Выбрать другую раздачу» meanwhile: the list is on the screen, nothing is searched again.
                if (isListKept && (await this.followTorrentRelease() || !this.torrentFollowed)) return true;
                if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            } else if (isListKept) return true;
            return await this.searchTorrentSources(requestId);
        } catch (error) {
            return this.isTorrentRequestCurrent(requestId, movie) && this.failTorrentSearch(this.formatTorrentError(error));
        }
    }

    setTorrentSourceControlsVisible(visible) {
        if (this.elements?.torrentSourceSearchBtn) this.elements.torrentSourceSearchBtn.hidden = !visible;
    }

    /** Stops the running search: what it has found stays in the list, its end changes nothing. */
    cancelActiveTorrentSearch() {
        this.torrentSearchToken = (this.torrentSearchToken || 0) + 1;
        if (this.torrentSearchState?.status === 'running') {
            this.torrentSearchState = { status: 'completed', found: this.torrentSources.length };
            if (this.elements?.torrentSourceSearchBtn) this.elements.torrentSourceSearchBtn.disabled = false;
        }
        const jobId = this.torrentSearchJobId;
        const tmdbId = this.torrentSearchTmdbId;
        const mediaType = this.torrentSearchMediaType;
        this.torrentSearchJobId = null;
        this.torrentSearchTmdbId = null;
        if (jobId) void this.mediaPlayerService?.cancelMovieSourceSearch(jobId, tmdbId, mediaType).catch(() => undefined);
    }

    getTorrentSearchArgs(movie, episode = {}) {
        const args = {
            ...this.getTorrentPlaybackIdentity(movie),
            ...episode,
            tmdbId: this.getMediaPlayerTmdbId(movie),
            title: movie.name || movie.nameRu || movie.alternativeName,
            originalTitle: movie.nameEn || movie.originalTitle || movie.alternativeName
        };
        // The service drops releases of another year, and a later season has its own: such a search
        // asks for no year, and splitTorrentSources() looks at the years.
        if ((args.seasonNumber ?? 1) !== 1) delete args.year;
        return args;
    }

    /**
     * An episode lasts longer than release ids live. Near its end the releases are looked for once
     * more, behind the film and beside the shown list, so that the next one starts without a search.
     */
    async prefetchNextTorrents() {
        const movie = this.selectedMovie;
        const session = this.torrentPlaybackSession;
        const next = session && this.resolveAdjacentEpisode(movie, this.playbackController.getSelection(), 'next', {
            loadedEpisodes: this.currentEpisodes || null, loadedSeasonNumber: this.selectedSeasonNumber || null
        });
        if (!next) return;
        const { seasonNumber, episodeNumber } = next;
        const { sources } = await this.mediaPlayerService.searchMovieSourcesIncrementally(
            this.getTorrentSearchArgs(movie, { seasonNumber, episodeNumber }), { pollIntervalMs: 1000 });
        if (this.torrentPlaybackSession !== session || !sources?.length) return;
        this.torrentNextList = {
            key: `${this.getTorrentMovieKey(movie)}:${seasonNumber}`, sources: this.deduplicateTorrentSources(sources), finishedAt: Date.now()
        };
    }

    async searchTorrentSources(requestId = null) {
        const movie = this.selectedMovie;
        if (!movie || !this.mediaPlayerService) return false;
        const activeRequestId = requestId === null ? ++this.torrentRequestId : requestId;
        this.clearTorrentFileSelection(false);
        if (!this.isTorrentRequestCurrent(activeRequestId, movie)) return false;
        this.startTorrentDownloadMonitoring(movie, activeRequestId);
        this.cancelActiveTorrentSearch();
        const token = this.torrentSearchToken;
        const isCurrent = () => token === this.torrentSearchToken && this.isTorrentRequestCurrent(activeRequestId, movie);
        this.torrentSources = [];
        this.torrentSearchKey = null;
        this.torrentOthersShown = false;
        this.torrentSearchState = { status: 'running', found: 0 };
        if (this.elements?.torrentSourceSearchBtn) this.elements.torrentSourceSearchBtn.disabled = true;
        this.renderTorrentSources([]);

        const searchArgs = this.getTorrentSearchArgs(movie);
        try {
            const searchResult = await this.mediaPlayerService.searchMovieSourcesIncrementally(searchArgs, {
                pollIntervalMs: 350,
                onStart: (job) => {
                    if (!isCurrent()) {
                        void this.mediaPlayerService.cancelMovieSourceSearch(job.jobId, searchArgs.tmdbId, searchArgs.mediaType).catch(() => undefined);
                        return;
                    }
                    this.torrentSearchJobId = job.jobId;
                    this.torrentSearchTmdbId = searchArgs.tmdbId;
                    this.torrentSearchMediaType = searchArgs.mediaType;
                },
                onBatch: (_batch, state) => {
                    if (!isCurrent()) return;
                    const sources = this.deduplicateTorrentSources(
                        Array.isArray(state?.sources) ? state.sources : [],
                    );
                    this.torrentSources = sources;
                    this.torrentSearchState = {
                        status: state?.status === 'running' ? 'running' : 'completed',
                        found: sources.length
                    };
                    this.renderTorrentSources(sources);
                    void this.followTorrentRelease();
                }
            });
            if (!isCurrent()) return false;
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
            await this.followTorrentRelease({ isLast: true });
            return true;
        } catch (error) {
            if (!isCurrent()) return false;
            this.torrentSources = [];
            return this.failTorrentSearch(this.formatTorrentError(error));
        } finally {
            if (isCurrent()) {
                this.torrentSearchJobId = null;
                this.torrentSearchTmdbId = null;
                if (this.elements?.torrentSourceSearchBtn) this.elements.torrentSourceSearchBtn.disabled = false;
            }
        }
    }

    /** The viewer closes the panel. A stage with nothing on it says what is next instead of staying black. */
    leaveTorrentPanel() {
        this.closeTorrentPicker();
        const stage = this.elements?.videoContainer;
        if (stage && !stage.querySelector('video, iframe, .player-source-lifecycle')) {
            this.showTorrentChoice(say('torrent_none_chosen', 'Выберите раздачу или другой источник.'));
        }
    }

    /** Nothing plays and the panel is closed: the stage offers the next step. */
    showTorrentChoice(message) {
        window.PlayerSourceLifecycle?.setState(this.elements.videoContainer, 'unavailable', {
            message,
            actions: [{ label: say('torrent', 'Торрент'), action: 'torrent', onClick: () => void this.openTorrentPicker() }],
            onTryOther: this.getOtherSourceAction()
        });
    }

    /** While a torrent plays its open panel stands aside: then it does not count. */
    isTorrentPanelShown() {
        const panel = this.elements?.torrentSourcePanel;
        return panel?.hidden === false && !panel.classList?.contains('is-collapsed');
    }

    /** «Смотреть» on what is on the screen already: back to the film, nothing starts anew. */
    returnToTorrent() {
        this.leaveTorrentPanel();
        void this.torrentPlaybackVideo?.play?.()?.catch?.(() => undefined);
        return true;
    }

    closeTorrentPicker() {
        this.clearTorrentFileSelection(false);
        this.torrentFollowed = null;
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
        // The panel was opened over an online source and nothing was started from it.
        if (!this.torrentPlaybackSession && this.activePlayerId) this.updateActiveSourceButton(`parser:${this.activePlayerId}`);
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
                    label: String(supplied.label || source.quality || '')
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
            label: label || String(source.quality || '')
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

    /** The chosen episode of a series; null for a film. */
    getTorrentEpisode(movie = this.selectedMovie) {
        if (!movie) return null;
        const { mediaType, seasonNumber, episodeNumber } = this.getTorrentPlaybackIdentity(movie);
        return mediaType === 'tv' && Number.isInteger(seasonNumber) && Number.isInteger(episodeNumber)
            ? { seasonNumber, episodeNumber } : null;
    }

    /**
     * The search knows the series only: every season and single episode come back together. Those
     * that name another one wait behind «Раздачи других серий (N)».
     * @returns {{fitting: object[], others: object[], named: object[]}} `named`: the title says that
     *   the episode is there
     */
    splitTorrentSources(sources = this.torrentSources) {
        const all = this.deduplicateTorrentSources(sources);
        const episode = this.getTorrentEpisode();
        if (!episode) return { fitting: all, others: [], named: all };
        const { seasonNumber, episodeNumber } = episode;
        const layout = this.getCanonicalSeasonLayout?.() || [];
        const firstYear = Number(this.selectedMovie.year);
        const lastYear = layout.find(season => season.seasonNumber === seasonNumber)?.airYear || Infinity;
        const isOfItsTime = year => seasonNumber === 1 || !(year && firstYear) || (year >= firstYear - 1 && year <= lastYear + 1);
        const split = { fitting: [], others: [], named: [] };
        for (const source of all) {
            const holds = isOfItsTime(Number(source.year))
                ? torrentEpisodes().holds(source.title, seasonNumber, episodeNumber, layout) : false;
            split[holds === false ? 'others' : 'fitting'].push(source);
            if (holds) split.named.push(source);
        }
        return split;
    }

    /**
     * What playing downloads: only one file of a release is taken, so a season weighs as much as
     * one of its episodes.
     */
    getTorrentDownloadSize(source = {}) {
        const bytes = Number(source.sizeBytes);
        if (!(bytes > 0) || !this.getTorrentEpisode()) return { bytes: source.sizeBytes, isEpisode: false };
        const count = torrentEpisodes().count(source.title, this.getCanonicalSeasonLayout?.() || []);
        return count > 1 ? { bytes: bytes / count, isEpisode: true } : { bytes, isEpisode: false };
    }

    formatTorrentDownloadSize(source = {}) {
        const { bytes, isEpisode } = this.getTorrentDownloadSize(source);
        const size = this.formatTorrentBytes(bytes);
        return isEpisode ? say('torrent_episode_size', 'серия ≈{size}', { size }) : size;
    }

    /** What the current torrent takes on the disk: its own file once MediaPlayer knows it, before that a share of the release. */
    formatTorrentCurrentSize(context = this.torrentActiveContext || {}) {
        const { totalBytes, sizeBytes } = this.getTorrentActiveDownload() || {};
        const bytes = Number(totalBytes) || Number(sizeBytes);
        return bytes > 0 ? this.formatTorrentBytes(bytes) : this.formatTorrentDownloadSize(context);
    }

    compareTorrentSources(first = {}, second = {}) {
        const firstSeeders = this.getTorrentNumber(first.seeders);
        const secondSeeders = this.getTorrentNumber(second.seeders);
        const firstQualityScore = this.getTorrentQualityDetails(first).score;
        const secondQualityScore = this.getTorrentQualityDetails(second).score;
        const firstSize = this.getTorrentNumber(this.getTorrentDownloadSize(first).bytes, Number.MAX_SAFE_INTEGER);
        const secondSize = this.getTorrentNumber(this.getTorrentDownloadSize(second).bytes, Number.MAX_SAFE_INTEGER);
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
        const { fitting, others } = this.splitTorrentSources(sources);
        return this.filterTorrentSources(fitting).concat(this.torrentOthersShown ? this.filterTorrentSources(others) : []);
    }

    filterTorrentSources(sources) {
        const qualityFilter = this.torrentQualityFilter || 'all';
        const languageFilter = this.torrentLanguageFilter || 'all';
        return sources
            .filter(source => qualityFilter === 'all' || this.getTorrentQualityBucket(source) === qualityFilter)
            .filter(source => this.hasRequestedTorrentLanguage(source, languageFilter))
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
        if (metadata.subtitleLanguages.length) return say('torrent_language_subtitles', 'Субтитры');
        return '';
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
        // The start is given up, unless its video is in the stage already.
        if (this.torrentPrepSourceId && !this.getTorrentPrepSession()) {
            this.cancelTorrentPrep();
            this.renderTorrentSources(this.torrentSources);
        }
        if (restoreFocus) {
            this.setTorrentSourceStatus(say('torrent_choose', 'Выберите раздачу.'));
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
            isMovie && !kind && file.fileId === recommended ? say('torrent_file_biggest', 'самый большой файл — обычно это сам фильм') : '']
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
                line.textContent = say('torrent_file_folder', 'Папка: {name}', { name: folder });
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
            return say('torrent_file_starting', 'Запускаем «{name}», {size}. Пока идёт подключение, можно выбрать другой файл.',
                { name: starting.name, size: this.formatTorrentBytes(starting.sizeBytes) });
        }
        if (identity.mediaType === 'tv') {
            return say('torrent_file_check_episode', '{episode}. Проверьте название файла перед запуском.',
                { episode: window.PlayerLocale.episodeName(identity.seasonNumber, identity.episodeNumber) });
        }
        if (files.some(file => /\.m2ts$/i.test(file.name))) {
            return files.some(file => file.durationSeconds > 0)
                ? say('torrent_file_disc', 'Это копия Blu-ray-диска: файлы пронумерованы, поэтому у каждого указаны длина и озвучки. Фильм — самый длинный.')
                : say('torrent_file_disc_sizes', 'Это копия Blu-ray-диска: фильм — самый большой файл, остальные обычно меню, трейлеры и доп. материалы.');
        }
        return prepared?.recommendedFileId
            ? say('torrent_file_choose_first', 'Выберите видео для просмотра. Первый в списке файл — скорее всего, сам фильм.')
            : say('torrent_file_choose', 'Выберите видео для просмотра.');
    }

    // What a film release's file is, judged by its length: the film, an extra or a menu-length clip.
    getTorrentFileKind(file = {}) {
        const seconds = Number(file.durationSeconds);
        if (!(seconds > 0)) return '';
        if (seconds >= 60 * 60) return say('torrent_file_film', 'Фильм целиком');
        if (seconds >= 3 * 60) return say('torrent_file_extra', 'Доп. материал');
        return say('torrent_file_clip', 'Короткий ролик');
    }

    formatTorrentFileDuration(value) {
        const seconds = Math.round(Number(value));
        if (!(seconds > 0)) return '';
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        return [hours && say('time_hours', '{count} ч', { count: hours }), minutes && say('time_minutes', '{count} мин', { count: minutes })]
            .filter(Boolean).join(' ') || say('time_seconds', '{count} с', { count: seconds });
    }

    // "Озвучка: русский ×3, японский · Субтитры: русский" from the disc's own track list.
    getTorrentFileTracksText(file = {}) {
        const summarize = codes => {
            const counts = new Map();
            let unnamed = 0;
            for (const code of codes) {
                const named = this.getTorrentTrackLanguageName(code);
                // English writes the names of languages with a capital letter everywhere.
                const name = trackLocale() === 'ru' ? named?.toLocaleLowerCase('ru') : named;
                if (name) counts.set(name, (counts.get(name) || 0) + 1);
                else unnamed += 1;
            }
            const parts = [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name));
            if (unnamed && counts.size) parts.push(say('torrent_tracks_more', 'ещё {count} без языка', { count: unnamed }));
            else if (unnamed) parts.push(`${say('torrent_tracks_unknown', 'язык не указан')}${unnamed > 1 ? ` ×${unnamed}` : ''}`);
            return parts.join(', ');
        };
        const audio = summarize((Array.isArray(file.audioTracks) ? file.audioTracks : []).map(track => track?.language));
        const subtitles = summarize(Array.isArray(file.subtitleLanguages) ? file.subtitleLanguages : []);
        return [audio && say('torrent_file_audio', 'Озвучка: {tracks}', { tracks: audio }),
            subtitles && say('torrent_file_subtitles', 'Субтитры: {tracks}', { tracks: subtitles })].filter(Boolean).join(' · ');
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
        const labels = { starting: say('torrent_starting', 'Запускаем…'), playing: say('torrent_playing', 'Сейчас играет'), recommended: say('torrent_recommended', 'Рекомендуем') };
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
        if (fileId === this.getTorrentPlayingFileId(prepared.sourceId)) return Promise.resolve(this.returnToTorrent());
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
            key: this.getTorrentEpisodeKey(),
            sourceId: context.sourceId || null,
            downloadId: context.downloadId || null,
            title: context.title || say('torrent_untitled', 'Без названия'),
            provider: context.provider || 'MediaPlayer',
            quality: context.quality || '',
            sizeBytes: Number.isFinite(Number(context.sizeBytes)) ? Number(context.sizeBytes) : null,
            // What of the release plays: the next episode is looked for beside it.
            ...this.getTorrentEpisode(),
            file: context.file || null
        };
    }

    ensureTorrentActiveContextFromDownloads(movie = this.selectedMovie) {
        if (!movie) return null;
        if (this.torrentActiveContext?.key === this.getTorrentEpisodeKey(movie) && this.torrentActiveContext?.downloadId) {
            return this.getTorrentActiveDownload();
        }

        const active = this.getMatchingTorrentDownloads(this.torrentDownloads, movie)
            .filter(download => ['starting', 'downloading', 'paused', 'error'].includes(download.status));
        if (active.length !== 1) return null;

        const download = active[0];
        this.setTorrentActiveContext({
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
        const { fitting, others } = this.splitTorrentSources();
        const isSeries = Boolean(this.getTorrentEpisode());
        const found = isSeries ? fitting.length : this.torrentSearchState.found || this.torrentSources.length;
        const visible = this.filterTorrentSources(fitting).length;
        const isRunning = this.torrentSearchState.status === 'running';
        if (!found && this.torrentSearchState.status === 'idle') {
            // A copy opened from Downloads plays without a search; nothing was looked for yet.
            this.setTorrentSourceStatus(say('torrent_not_searched', 'Другие раздачи не искали. Чтобы найти, нажмите «Искать заново».'), 'quiet');
            return;
        }
        if (!found) {
            // The empty block in the list says this visually.
            this.setTorrentSourceStatus(
                isRunning ? say('torrent_searching', 'Ищем раздачи…') : others.length ? say('torrent_none_for_episode', 'Раздач с этой серией нет.')
                    : isSeries ? say('torrent_none_for_series', 'Для этого сериала раздачи не найдены.') : say('torrent_none_for_film', 'Для этого фильма раздачи не найдены.'),
                isRunning ? '' : 'quiet'
            );
            return;
        }
        if (isRunning) {
            this.setTorrentSourceStatus(say('torrent_found_so_far', 'Найдено раздач: {count} · поиск продолжается', { count: found }));
            return;
        }
        // The tab already shows the total; only a narrowed list needs a visible line.
        if (visible !== found) {
            this.setTorrentSourceStatus(say('torrent_fitting', 'Подходит: {visible} из {count}', { visible, count: found }));
            return;
        }
        this.setTorrentSourceStatus(say('torrent_found', 'Найдено раздач: {count}', { count: found }), 'quiet');
    }

    getTorrentSourceHeadline(source = {}) {
        const parts = String(this.getTorrentQualityDetails(source).label || '').split(' · ').filter(Boolean);
        const named = { '2160p': '4K', '1440p': '2K' };
        const resolution = /^\d{3,4}p$/.test(parts[0] || '') ? parts.shift() : null;
        if (resolution) return { lead: named[resolution] || resolution, detail: parts.join(' · ') };
        return { lead: parts.shift() || '', detail: parts.join(' · ') };
    }

    createTorrentSourceEmptyState(title, text, button) {
        const empty = document.createElement('div');
        empty.className = 'torrent-source-empty';
        empty.dataset.key = 'empty';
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
        return empty.outerHTML;
    }

    /** While a search runs this comes several times a second: `repaintRows` leaves the row being pressed alone. */
    renderTorrentSources(sources = [], { isAwaited = this.torrentSearchState?.status === 'running' } = {}) {
        const list = this.elements?.torrentSourceList;
        if (!list) return;
        // The copies name the same states: «Запускаем…», «Сейчас играет».
        this.renderTorrentDownloads();
        const rows = [];
        const { fitting: availableSources, others: otherSources, named } = this.splitTorrentSources(sources);
        const visibleSources = this.getVisibleTorrentSources(sources);
        const hasNoFilters = (this.torrentQualityFilter || 'all') === 'all' && (this.torrentLanguageFilter || 'all') === 'all';
        const canRecommend = hasNoFilters && (this.torrentSort || 'recommended') === 'recommended';
        // «Кинозал»: three choices (fast start, best quality, least space) and «Все раздачи (N) ›»;
        // every release with its filters is the second screen. The three ignore the filters.
        const picks = this.getTorrentPicks(named.length > 1 ? named : availableSources);
        // While they are looked for their places are held, so nothing moves when they come.
        const showPicks = (this.torrentPanelView || 'picks') === 'picks' && (picks.length > 0 || isAwaited);
        const panel = this.elements?.torrentSourcePanel;
        if (panel?.dataset) {
            panel.dataset.view = showPicks ? 'picks' : 'all';
            panel.dataset.hasPicks = String(picks.length > 0 || isAwaited);
        }
        if (showPicks) {
            if (this.torrentPanelTab === 'downloads') this.setTorrentPanelTab('sources');
            const block = document.createElement('div');
            block.className = 'torrent-picks';
            block.dataset.key = 'picks';
            block.setAttribute('role', 'listitem');
            for (const choice of TORRENT_PICKS) {
                const pick = picks.find(({ kind }) => kind === choice.kind);
                if (pick) block.append(this.createTorrentPickCard(pick));
                else if (isAwaited) block.append(this.createTorrentPickPlace(choice));
            }
            this.repaintRows(list, [block.outerHTML, this.createTorrentLinks(availableSources.length, { isAwaited })]);
            this.syncTorrentPanelChrome();
            this.updateTorrentSourceSummary();
            this.syncHeroDownloadButton?.();
            return;
        }
        const others = this.torrentOthersShown ? new Set(otherSources) : null;
        const othersRow = otherSources.length && availableSources.length ? this.createOtherTorrentsRow(otherSources.length) : '';
        let isOthersRowDrawn = false;
        visibleSources.forEach((source, index) => {
            if (othersRow && !isOthersRowDrawn && others?.has(source)) {
                rows.push(othersRow);
                isOthersRowDrawn = true;
            }
            const sourceId = typeof source?.sourceId === 'string' ? source.sourceId : '';
            if (!sourceId) return;
            const seeders = this.getTorrentNumber(source.seeders, 0);
            const language = this.getTorrentSourceLanguageLabel(source);
            const sizeText = this.formatTorrentDownloadSize(source);
            const providerName = String(source.provider || say('torrent_unknown_indexer', 'Неизвестный индексер'));
            const releaseTitle = String(source.title || say('torrent_untitled', 'Без названия'));
            const { lead: picture, detail } = this.getTorrentSourceHeadline(source);
            const lead = picture || say('torrent_quality_unknown', 'Качество не указано');

            const item = document.createElement('article');
            item.className = 'torrent-source-card-item';
            item.dataset.key = sourceId;
            item.setAttribute('role', 'listitem');

            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'torrent-source-card';
            card.classList.add('torrent-source-card__select');
            card.setAttribute('data-source-id', sourceId);
            card.title = releaseTitle;
            card.setAttribute('aria-label', say('torrent_open_release', 'Открыть раздачу: {facts}, сидов: {seeders}. {title}',
                { facts: [lead, detail, language, sizeText, providerName].filter(Boolean).join(', '), seeders, title: releaseTitle }));
            if (this.getTorrentWatchState(sourceId)) {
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
            if (canRecommend && index === 0 && seeders >= 5 && !others?.has(source)) {
                const badge = document.createElement('span');
                badge.className = 'torrent-source-card__badge';
                badge.textContent = say('torrent_recommended', 'Рекомендуем');
                head.append(badge);
            }

            // «Все раздачи» (mockup): a square with the picture, the release and its tags,
            // its size and reliability, how many share it, and «Смотреть».
            const square = document.createElement('span');
            square.className = `torrent-source-card__square${lead === '4K' ? ' is-top' : ''}`;
            square.setAttribute('aria-hidden', 'true');
            square.textContent = /^\d{3,4}p$/.test(lead) ? lead.slice(0, -1) : lead;

            const line = document.createElement('span');
            line.className = 'torrent-source-card__line';
            const meta = document.createElement('span');
            meta.className = 'torrent-source-card__meta';
            meta.textContent = [language || say('torrent_language_unknown', 'Язык не указан'), providerName].join(' · ');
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
            startLabel.textContent = say('torrent_sharing', 'раздают');
            const seeds = document.createElement('span');
            seeds.className = `torrent-source-card__seeds${seeders <= 2 ? ' is-low' : ''}`;
            seeds.title = say('torrent_seeds_hint', 'Сиды: {seeders}, личеры: {leechers}', { seeders, leechers: this.getTorrentNumber(source.leechers, '—') });
            seeds.append(String(seeders));
            start.append(startLabel, seeds);

            const watch = document.createElement('span');
            watch.className = 'torrent-source-card__watch';
            watch.setAttribute('aria-hidden', 'true');
            watch.textContent = this.getTorrentWatchLabel(sourceId);

            card.append(square, main, side, start, watch);
            item.appendChild(card);
            rows.push(item.outerHTML);
        });
        const note = this.elements?.torrentSourcePanel?.querySelector?.('#torrentSourceNote');
        if (note) note.hidden = !visibleSources.length;
        const searchStatus = this.torrentSearchState?.status;
        if (!visibleSources.length && availableSources.length) {
            rows.push(hasNoFilters
                ? this.createTorrentSourceEmptyState(say('torrent_none_fit', 'Подходящих раздач нет'), say('torrent_none_fit_hint', 'Попробуйте искать заново.'), { label: say('torrent_search_again', 'Искать заново'), attribute: 'data-torrent-retry' })
                : this.createTorrentSourceEmptyState(
                    say('torrent_none_filtered', 'По выбранным фильтрам раздач нет'),
                    say('torrent_none_filtered_hint', 'Всего найдено: {count}. Выберите другой язык или формат.', { count: availableSources.length }),
                    { label: say('torrent_reset_filters', 'Сбросить фильтры'), attribute: 'data-torrent-reset-filters' }
                ));
        } else if (!visibleSources.length && otherSources.length && searchStatus === 'completed') {
            rows.push(this.createTorrentSourceEmptyState(
                say('torrent_none_with_episode', 'Раздач с этой серией нет'),
                say('torrent_others_hint', 'Нашлись раздачи других серий: {count}. Нужная может быть в них под другим номером.', { count: otherSources.length }),
                { label: say('torrent_show_them', 'Показать их'), attribute: 'data-torrent-others' }
            ));
        } else if (!visibleSources.length && searchStatus === 'completed') {
            rows.push(this.createTorrentSourceEmptyState(
                say('torrent_none_found', 'Раздачи не найдены'),
                say('torrent_none_found_hint', 'Трекеры ничего не вернули. Попробуйте позже или проверьте индексеры в настройках.'),
                { label: say('torrent_search_again', 'Искать заново'), attribute: 'data-torrent-retry' }
            ));
        } else if (!availableSources.length && searchStatus === 'error') {
            rows.push(this.createTorrentSourceEmptyState(
                say('torrent_search_failed', 'Поиск не удался'),
                say('torrent_search_failed_hint', 'Причина указана выше.'),
                { label: say('retry', 'Повторить'), attribute: 'data-torrent-retry' }
            ));
        }
        if (othersRow && !isOthersRowDrawn) rows.push(othersRow);
        // Without the first screen this list is the only way to the other copies.
        const links = picks.length ? '' : this.createTorrentLinks();
        if (links) rows.push(links);
        this.repaintRows(list, rows);
        this.syncTorrentPanelChrome();
        this.updateTorrentSourceSummary();
        this.syncHeroDownloadButton?.();
    }

    createOtherTorrentsRow(count) {
        const row = document.createElement('div');
        row.className = 'torrent-picks__more';
        row.dataset.key = 'others';
        row.setAttribute('role', 'listitem');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'torrent-picks__all';
        button.dataset.torrentOthers = '';
        button.setAttribute('aria-expanded', String(Boolean(this.torrentOthersShown)));
        button.textContent = this.torrentOthersShown ? say('torrent_others_hide', 'Скрыть раздачи других серий') : say('torrent_others', 'Раздачи других серий ({count}) ›', { count });
        row.append(button);
        return row.outerHTML;
    }

    /** Four bars for how many share a release: the more, the sooner it starts and the fewer pauses. */
    createTorrentHealthBars(seeders) {
        const level = seeders >= 100 ? 4 : seeders >= 30 ? 3 : seeders >= 8 ? 2 : seeders >= 1 ? 1 : 0;
        const bars = document.createElement('span');
        bars.className = 'torrent-health';
        bars.setAttribute('role', 'img');
        bars.setAttribute('aria-label', say('torrent_reliability', 'Надёжность: {level} из 4', { level }));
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
     * release appears once; a card is left out when nothing fits it, or when what it says would not be
     * true beside the other two.
     * @returns {Array<{kind:string, label:string, reason:string, source:object}>}
     */
    getTorrentPicks(sources = []) {
        const list = (Array.isArray(sources) ? sources : []).filter(source => typeof source?.sourceId === 'string' && source.sourceId);
        if (list.length < 2) return [];
        const seeds = source => this.getTorrentNumber(source.seeders, 0);
        const rank = source => this.getTorrentQualityRank(source);
        const size = source => (Number(source.sizeBytes) > 0 ? this.getTorrentDownloadSize(source).bytes : Infinity);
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
        const light = take([...(decent.length ? decent : pool)].sort((a, b) => size(a) - size(b) || seeds(b) - seeds(a)));
        const small = light && size(light) <= Math.min(...[fast, best].filter(Boolean).map(size)) ? light : null;
        const chosen = { fast, best, small };
        return TORRENT_PICKS.map(choice => ({ ...choice, source: chosen[choice.kind] })).filter(({ source }) => source);
    }

    /** The place of a release that is still looked for: the same card with grey lines instead of its facts. */
    createTorrentPickPlace({ kind, label, reason }) {
        const card = document.createElement('div');
        card.className = `torrent-pick torrent-pick--${kind} is-awaited`;
        card.dataset.key = kind;
        card.setAttribute('aria-hidden', 'true');
        // Without spaces between them, as in the card that takes their place.
        card.innerHTML = [`<span class="torrent-pick__label">${label}</span>`, '<b class="torrent-pick__quality">1080p</b>',
            '<span class="torrent-pick__facts">12,3 GB · ru</span>', `<span class="torrent-pick__facts">WEB-DL · ${say('torrent_shared_by', 'раздают {count}', { count: 10 })}</span>`,
            `<small class="torrent-pick__reason">${reason}</small>`, `<button type="button" class="torrent-pick__watch" disabled>${say('watch', 'Смотреть')}</button>`,
            `<button type="button" class="torrent-pick__later" disabled>${say('torrent_later', 'Скачать на потом')}</button>`].join('');
        return card;
    }

    /** Under the releases: the way to all of them and to the copies that are not shown above; nothing without either. */
    createTorrentLinks(found = 0, { isAwaited = false } = {}) {
        const row = document.createElement('div');
        row.className = 'torrent-picks__more';
        row.dataset.key = 'more';
        row.setAttribute('role', 'listitem');
        const addLink = (text, tab = '') => {
            const link = document.createElement('button');
            link.type = 'button';
            link.className = 'torrent-picks__all';
            link.dataset.torrentView = 'all';
            if (tab) link.dataset.torrentViewTab = tab;
            link.textContent = text;
            row.append(link);
        };
        if (found) addLink(say('torrent_all_count', 'Все раздачи ({count}) ›', { count: found }));
        const copies = this.selectedMovie ? this.getMatchingTorrentDownloads() : [];
        if (copies.length > (this.getTorrentPinnedCopy(copies) ? 1 : 0)) addLink(say('torrent_saved_count', 'Уже скачано ({count}) ›', { count: copies.length }), 'downloads');
        if (isAwaited) {
            // The status line says it to a screen reader.
            const search = document.createElement('span');
            search.className = 'torrent-picks__search';
            search.setAttribute('aria-hidden', 'true');
            search.textContent = found ? say('torrent_searching_more', 'Ищем ещё…') : say('torrent_searching', 'Ищем раздачи…');
            row.append(search);
        }
        return row.childElementCount ? row.outerHTML : '';
    }

    /**
     * One of the three cards (mockup): what it is for, the picture in large type, size and dub,
     * how many share it, why it was chosen, and «Смотреть». «Лучшее качество» is the marked one.
     */
    createTorrentPickCard({ kind, label, reason, source }) {
        const { lead, detail } = this.getTorrentSourceHeadline(source);
        const watchLabel = this.getTorrentWatchLabel(source.sourceId);
        const card = document.createElement('div');
        card.className = `torrent-pick torrent-pick--${kind}`;
        card.dataset.key = kind;
        card.setAttribute('role', 'group');
        card.setAttribute('aria-label', label);
        card.title = String(source.title || '');
        if (this.getTorrentWatchState(source.sourceId)) card.setAttribute('aria-current', 'true');
        const name = document.createElement('span');
        name.className = 'torrent-pick__label';
        name.textContent = label;
        const quality = document.createElement('b');
        quality.className = 'torrent-pick__quality';
        quality.textContent = [lead || say('torrent_quality_unknown', 'Качество не указано'), /\bHDR\b/i.test(detail) ? 'HDR' : ''].filter(Boolean).join(' ');
        const facts = document.createElement('span');
        facts.className = 'torrent-pick__facts';
        facts.textContent = [this.formatTorrentDownloadSize(source), this.getTorrentSourceLanguageLabel(source).toLowerCase()]
            .filter(Boolean).join(' · ');
        const seeders = this.getTorrentNumber(source.seeders, 0);
        const swarm = document.createElement('span');
        swarm.className = 'torrent-pick__facts';
        swarm.textContent = [detail, say('torrent_shared_by', 'раздают {count}', { count: seeders })].filter(Boolean).join(' · ');
        const why = document.createElement('small');
        why.className = 'torrent-pick__reason';
        why.textContent = reason;
        const watch = document.createElement('button');
        watch.type = 'button';
        watch.className = 'torrent-pick__watch torrent-source-card__select';
        watch.setAttribute('data-source-id', source.sourceId);
        watch.textContent = watchLabel;
        watch.setAttribute('aria-label', `${watchLabel}: ${label}, ${[quality.textContent, facts.textContent, swarm.textContent].filter(Boolean).join(', ')}`);
        const later = document.createElement('button');
        later.type = 'button';
        later.className = 'torrent-pick__later';
        later.dataset.torrentLater = source.sourceId;
        later.disabled = source.sourceId === this.torrentLaterSourceId;
        later.textContent = later.disabled ? say('torrent_later_adding', 'Ставим в загрузки…') : say('torrent_later', 'Скачать на потом');
        later.setAttribute('aria-label', `${say('torrent_later', 'Скачать на потом')}: ${label}, ${quality.textContent}`);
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
        this.torrentLaterSourceId = sourceId;
        this.renderTorrentSources(this.torrentSources);
        const identity = this.getTorrentPlaybackIdentity(movie);
        try {
            let fileId = null;
            if (this.mediaPlayerService.capabilities?.playback?.fileSelection === true) {
                const prepared = await this.mediaPlayerService.preparePlayback({ sourceId, ...identity });
                fileId = identity.mediaType === 'movie'
                    ? (prepared.files.length === 1 ? prepared.files[0].fileId : prepared.recommendedFileId)
                    : torrentEpisodes().findFile(prepared.files, identity, { title: source.title })?.fileId;
                // Which video of a release with several is not guessed: «Смотреть» asks.
                if (!fileId) throw new Error(say('torrent_later_many', 'В раздаче несколько видео: нажмите «Смотреть», чтобы выбрать нужное.'));
            }
            if (this.mediaPlayerService.capabilities?.downloads?.start === true) {
                await this.mediaPlayerService.startDownload({ sourceId, ...identity, fileId });
            } else {
                const session = await this.mediaPlayerService.createPlaybackSession({ sourceId, ...identity, fileId });
                await this.mediaPlayerService.revokePlaybackSession(session.sessionId).catch(() => undefined);
            }
            this.leaveTorrentPanel();
            const { lead } = this.getTorrentSourceHeadline(source);
            const openDownloads = () => {
                const url = typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('src/pages/downloads/downloads.html') : '../downloads/downloads.html';
                if (typeof chrome !== 'undefined' && chrome.tabs?.create) chrome.tabs.create({ url });
                else window.open(url, '_blank', 'noopener');
            };
            window.Utils?.showToast?.([say('torrent_status_downloading', 'Скачивается'), lead].filter(Boolean).join(' · '), 'success', 5000,
                { actionLabel: say('torrent_all_downloads', 'Все загрузки ›'), onAction: openDownloads });
            void this.refreshTorrentDownloads?.();
            return true;
        } catch (error) {
            this.torrentLaterSourceId = null;
            this.renderTorrentSources(this.torrentSources);
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        } finally {
            this.torrentLaterSourceId = null;
        }
    }

    /** «Все раздачи» and back to the three; `tab` opens the saved downloads at once. */
    setTorrentPanelView(view, { tab = null } = {}) {
        this.torrentPanelView = view === 'all' ? 'all' : 'picks';
        this.setTorrentPanelTab(view === 'all' && tab === 'downloads' ? 'downloads' : 'sources');
        // A copy from Downloads opened without a search; the releases are looked for once they are asked for.
        if (view !== 'all' && this.torrentSearchState.status === 'idle') void this.searchTorrentSources();
        else this.renderTorrentSources(this.torrentSources);
        const panel = this.elements?.torrentSourcePanel;
        const target = this.torrentPanelView === 'all'
            ? panel?.querySelector('.torrent-back')
            : panel?.querySelector('.torrent-pick__watch:not(:disabled)');
        (target && target.getClientRects?.().length ? target : panel)?.focus?.();
    }

    /** A release starts to get ready; what is on the screen plays on until the release has a session of its own. */
    beginTorrentPrep(id, context) {
        const isAgain = this.torrentPrepSourceId && !this.getTorrentPrepSession();
        this.torrentPrepFormer = { session: this.torrentPlaybackSession || null,
            context: isAgain ? this.torrentPrepFormer?.context : this.torrentActiveContext };
        this.torrentPrepSourceId = id;
        this.torrentPrepDismissed = false;
        this.torrentFollowed = null;
        this.setTorrentActiveContext(context);
    }

    /** The session of the release that gets ready, once it has replaced the one before it. */
    getTorrentPrepSession() {
        const session = this.torrentPlaybackSession;
        return session && session !== this.torrentPrepFormer?.session ? session : null;
    }

    /** The release did not start, or was given up: what is on the screen is the current one again. */
    cancelTorrentPrep() {
        if (this.torrentPlaybackSession && !this.getTorrentPrepSession()) this.torrentActiveContext = this.torrentPrepFormer.context || null;
        this.torrentPrepSourceId = null;
    }

    /** Whether the video in the stage is past its preparation and has not failed. */
    isTorrentOnScreen() {
        return Boolean(this.torrentPlaybackSession?.sessionId) && !(this.torrentPrepSourceId && this.getTorrentPrepSession())
            && !['error', 'playback-error'].includes(this.getTorrentWorkspaceState(this.latestTorrentPlaybackProgress || {}));
    }

    /** Is the film on the screen this release, or this copy on the computer? */
    isTorrentSourceOnScreen(id) {
        const args = this.torrentPlaybackSourceArgs;
        return this.isTorrentOnScreen() && (String(this.torrentPlaybackSession.downloadId) === String(id)
            || (args?.sessionId === this.torrentPlaybackSession.sessionId && args.sourceId === id));
    }

    /** 'starting', 'playing' or nothing: a release or a copy that can be started. */
    getTorrentWatchState(id) {
        if (this.torrentPrepSourceId === id) return 'starting';
        return this.isTorrentSourceOnScreen(id) ? 'playing' : '';
    }

    getTorrentWatchLabel(id) {
        const state = this.getTorrentWatchState(id);
        if (state === 'starting') return say('torrent_starting', 'Запускаем…');
        return state === 'playing' ? say('torrent_playing', 'Сейчас играет') : say('watch', 'Смотреть');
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
        const state = this.getTorrentPrepSession() ? this.getTorrentWorkspaceState(progress) : 'connecting';
        const place = this.getTorrentAwaitedPlace(progress.playback);
        const step = { connecting: 0, starting: 0, metadata: 1, probing: 2 }[state] ?? 3;
        const isSearching = Boolean(this.torrentFollowed) && !this.torrentFollowed.isBusy;
        const names = [isSearching ? say('torrent_step_search', 'Ищем эту серию в раздачах') : say('torrent_step_connect', 'Подключаемся к раздаче'),
            say('torrent_step_files', 'Получаем данные раздачи'), say('torrent_step_codecs', 'Проверяем кодеки'),
            place ? say('torrent_step_place', 'Готовим место, где вы остановились') : say('torrent_step_first', 'Готовим первый фрагмент')];
        this.syncTorrentStageCard(place ? `${names[step]}. ${place}` : `${names[step]}…`);
        const pickingFile = this.elements?.torrentFilePicker ? !this.elements.torrentFilePicker.hidden
            : panel.querySelector?.('#torrentFilePicker')?.hidden === false;
        const show = Boolean(this.torrentPrepSourceId || this.torrentFollowed) && !this.torrentPrepDismissed && !pickingFile
            && this.isTorrentPanelShown();
        card.hidden = !show;
        if (panel.dataset) panel.dataset.preparing = String(show);
        if (!show) return;
        const fromStart = card.querySelector('[data-torrent-prep-start]');
        if (fromStart) fromStart.hidden = !place;
        const steps = this.elements.torrentPrepSteps;
        if (steps && steps.dataset.step !== names[step]) {
            steps.dataset.step = names[step];
            const check = window.Icons?.CHECK || '';
            steps.replaceChildren(...names.map((name, index) => {
                const item = document.createElement('li');
                item.className = index < step ? 'is-done' : index === step ? 'is-now' : '';
                item.innerHTML = index < step ? check : '<span class="torrent-prep-card__dot" aria-hidden="true"></span>';
                item.append(index === step ? `${name}…` : name);
                return item;
            }));
        }
        const context = this.torrentActiveContext || this.torrentFollowed || {};
        const { lead } = this.getTorrentSourceHeadline({ title: context.title, quality: context.quality });
        if (this.elements.torrentPrepNote) {
            const isSaved = this.getTorrentActiveDownload()?.status === 'complete';
            const isSilent = this.torrentServiceHealth === 'unavailable';
            // Until the episode is found there is no release to speak of.
            this.elements.torrentPrepNote.hidden = isSearching && !isSilent;
            this.elements.torrentPrepNote.textContent = isSilent
                ? say('torrent_prep_silent', 'MediaPlayer не отвечает, проверяем снова…') : place || [[lead, this.formatTorrentCurrentSize(context)]
                .filter(Boolean).join(' · '), isSaved ? say('torrent_prep_saved', 'уже на этом компьютере') : say('torrent_prep_goes_on', 'загрузка пойдёт дальше сама')].filter(Boolean).join(' — ');
        }
    }

    /** How far the film is ready to the place it was left at: it is prepared from its beginning. */
    getTorrentAwaitedPlace(playback) {
        const place = this.torrentPlaybackResume?.currentTime;
        if (!place || !playback?.isReady || playback.isComplete || !this.torrentPrepSourceId) return '';
        const [ready, whole] = [Math.min(place, playback.availableDurationSeconds), place].map(seconds => this.formatTorrentPlaybackDuration(seconds));
        return say('torrent_place_ready', 'Готово {ready} из {place}', { ready, place: whole });
    }

    /** «Смотреть с начала»: the first pieces are ready, only the place was waited for. */
    startTorrentFromBeginning() {
        this.torrentPlaybackResume = null;
        this.syncTorrentPrepCard();
    }

    /** A start whose panel is closed goes on: the stage says what it waits for. */
    syncTorrentStageCard(message) {
        const stage = this.elements?.videoContainer;
        const isWaiting = Boolean(this.torrentPrepSourceId && this.getTorrentPrepSession()) && !this.isTorrentPanelShown();
        if (!isWaiting) {
            if (this.torrentStageCard?.isConnected) window.PlayerSourceLifecycle?.setState(stage, 'ready');
            this.torrentStageCard = null;
        } else if (!this.torrentStageCard?.isConnected || this.torrentStageMessage !== message) {
            this.torrentStageCard = window.PlayerSourceLifecycle?.setState(stage, 'loading', { message }) || null;
            this.torrentStageMessage = message;
        }
    }

    /** The film plays, or waits for the viewer's ▶: the releases step aside, the search and the monitoring go on. */
    finishTorrentPrep(video) {
        if (this.torrentPlaybackVideo !== video) return;
        this.elements?.torrentSourcePanel?.classList.add('is-collapsed');
        this.torrentPrepSourceId = null;
        this.syncTorrentPanelChrome();
        this.syncTorrentDownloadPill();
    }

    /** The torrent cannot play any more: the list offers the others over an empty stage, and says why. */
    endTorrentPlayback(message) {
        void this.dropTorrentPlayer();
        this.renderTorrentSources(this.torrentSources);
        this.failTorrentPanel(message);
        if (!this.isTorrentPanelShown()) this.showTorrentChoice(message);
    }

    dismissTorrentPrep() {
        this.torrentPrepDismissed = true;
        this.torrentFollowed = null;
        this.syncTorrentPrepCard();
        if (this.torrentSearchState.status === 'idle') {
            this.setTorrentPanelView('picks'); // a copy from Downloads was starting: the releases were not looked for
            return;
        }
        this.elements?.torrentSourcePanel?.querySelector('.torrent-pick__watch:not(:disabled), .torrent-source-card__select')?.focus?.();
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
        const pausedText = say('torrent_downloaded_paused', 'Скачано {percent}% · пауза', { percent: Math.floor(percent || 0) });
        const percentText = percent === null ? '' : say('torrent_downloaded_percent', 'Скачано {percent}%', { percent: Math.floor(percent) });
        const label = state === 'paused' ? pausedText
            : done ? say('torrent_downloaded_all', 'Скачано полностью') : percentText ? [percentText, rate].filter(Boolean).join(' · ') : say('torrent_downloading', 'Загрузка…');
        if (this.elements.torrentDownloadPillLabel) this.elements.torrentDownloadPillLabel.textContent = label;
        this.elements.torrentDownloadPillRing?.style.setProperty('--dl', `${done ? 100 : (percent || 0).toFixed(1)}%`);
        const context = this.torrentActiveContext || {};
        if (this.elements.torrentDownloadPopoverFilm) {
            this.elements.torrentDownloadPopoverFilm.textContent = this.selectedMovie?.nameRu || this.selectedMovie?.name || say('torrent_film', 'Фильм');
        }
        if (this.elements.torrentDownloadPopoverTitle) {
            const lead = this.getTorrentSourceHeadline({ title: context.title, quality: context.quality }).lead;
            this.elements.torrentDownloadPopoverTitle.textContent = [lead, this.formatTorrentCurrentSize(context)].filter(Boolean).join(' · ');
        }
        if (this.elements.torrentDownloadPopoverBar) this.elements.torrentDownloadPopoverBar.style.width = `${(percent || 0).toFixed(1)}%`;
        if (this.elements.torrentDownloadPopoverMeta) {
            const left = this.formatTorrentTime(progress.timeRemainingSeconds);
            this.elements.torrentDownloadPopoverMeta.textContent = state === 'paused' ? pausedText
                : done ? say('torrent_downloaded_offline', 'Скачано полностью. Можно смотреть без интернета.')
                    : [percentText, rate, left && say('torrent_left_about', 'осталось ≈ {time}', { time: left })].filter(Boolean).join(' · ');
        }
        const pause = this.elements.torrentDownloadPopoverPause;
        if (pause) {
            pause.textContent = state === 'paused' ? say('torrent_resume', 'Продолжить') : say('pause', 'Пауза');
            pause.disabled = !download || percent >= 100;
        }
        // The pill under the title names the copy: «Торрент · 2160p».
        const pillLabel = typeof document !== 'undefined' ? document.querySelector('#sourcePopoverToggle .watch-entry-pill__label') : null;
        const lead = this.getTorrentSourceHeadline({ title: context.title, quality: context.quality }).lead;
        if (pillLabel && lead) {
            pillLabel.textContent = `${say('torrent', 'Торрент')} · ${lead === '4K' ? '2160p' : lead}`;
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
        const text = key => i18n.get(`movie_details.download.${key}`);
        const label = names[best] ? text('in_quality').replace('{quality}', names[best]) : text('title');
        const square = button.querySelector('.hero-download-label');
        if (square) square.textContent = names[best] || '';
        button.setAttribute('aria-label', text('aria').replace('{label}', label));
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
        if (!this.selectedMovie) return false;
        void this.openTorrentWindow();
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
        if (seconds >= 86400) return say('time_days', '{count} д', { count: Math.ceil(seconds / 86400) });
        if (seconds >= 3600) return say('time_hours', '{count} ч', { count: Math.ceil(seconds / 3600) });
        if (seconds >= 60) return say('time_minutes', '{count} мин', { count: Math.ceil(seconds / 60) });
        return say('time_seconds', '{count} с', { count: Math.ceil(seconds) });
    }

    getTorrentDownloadStatus(download = {}) {
        const labels = {
            starting: say('torrent_status_starting', 'Подготавливается'),
            downloading: say('torrent_status_downloading', 'Скачивается'),
            paused: say('torrent_status_paused', 'Приостановлено'),
            error: say('torrent_status_error', 'Нужно повторить'),
            complete: say('torrent_status_complete', 'Файл готов')
        };
        return labels[download.status] || say('torrent_status_unknown', 'Состояние неизвестно');
    }

    getTorrentPlaybackSummary(progress = this.latestTorrentPlaybackProgress || {}) {
        const playback = progress.playback && typeof progress.playback === 'object'
            ? progress.playback
            : null;
        if (!this.torrentPlaybackSession && !playback) return '';

        const state = this.getTorrentWorkspaceState(progress);
        if (state === 'playback-error') {
            // The service names the reason in its own technical words, mostly in English.
            return [say('torrent_watch_failed', 'Просмотр: не удалось подготовить видео'), progress.state === 'downloading' && say('torrent_watch_goes_on', 'загрузка продолжается')]
                .filter(Boolean).join(' · ');
        }
        if (state === 'probing') return say('torrent_watch_probing', 'Просмотр: определяем формат…');
        if (state === 'remuxing') return say('torrent_watch_remuxing', 'Просмотр: готовим быстрый поток…');
        if (state === 'transcoding') return say('torrent_watch_transcoding', 'Просмотр: подготавливаем совместимый поток…');

        const availableSeconds = Number(playback?.availableDurationSeconds);
        if (Number.isFinite(availableSeconds) && availableSeconds > 0) {
            return say('torrent_watch_ready', 'Просмотр доступен: {time}', { time: this.formatTorrentPlaybackDuration(availableSeconds) });
        }
        if (state === 'complete') return say('torrent_watch_complete', 'Просмотр: файл готов');
        return say('torrent_watch_connecting', 'Просмотр: подключаемся…');
    }

    /** Comes with every answer about progress; what did not change stays as it is, a pressed button included. */
    renderTorrentDownloads(downloads = this.torrentDownloads) {
        const library = this.elements?.torrentDownloadLibrary;
        const list = this.elements?.torrentDownloadList;
        if (!library || !list) return;
        const pinnedSlot = this.elements?.torrentCurrentDownload;
        const rows = [];
        const pinned = [];
        const matching = this.getMatchingTorrentDownloads(downloads);
        this.syncTorrentDownloadPill();
        const pinnedCopy = pinnedSlot ? this.getTorrentPinnedCopy(matching) : null;
        const note = library.querySelector?.('.torrent-download-library__note');
        if (note) note.hidden = !matching.some(({ status }) => ['starting', 'downloading'].includes(status));
        if (!matching.some(download => download !== pinnedCopy)) {
            const empty = document.createElement('div');
            empty.className = 'torrent-source-empty';
            empty.dataset.key = 'empty';
            const heading = document.createElement('h4');
            heading.textContent = matching.length ? say('torrent_no_other_copies', 'Других загрузок нет') : say('torrent_no_copies', 'Загрузок пока нет');
            const text = document.createElement('p');
            text.textContent = say('torrent_no_copies_hint', 'Здесь появится всё, что вы начнёте смотреть или скачивать.');
            empty.append(heading, text);
            rows.push(empty.outerHTML);
        }
        this.syncTorrentPanelChrome();

        matching.forEach((download) => {
            const card = document.createElement('article');
            const isCurrent = String(this.torrentActiveContext?.downloadId || '') === String(download.id);
            const serviceUnavailable = this.torrentServiceHealth === 'unavailable';
            card.className = 'torrent-download-card';
            card.dataset.key = download.id;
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
            quality.textContent = `${download.quality || say('torrent_quality_unknown', 'Качество не указано')} · ${download.provider || 'MediaPlayer'}`;
            header.append(state, quality);

            const title = document.createElement('div');
            title.className = 'torrent-download-card__title';
            title.textContent = String(download.title || this.selectedMovie?.name || say('torrent_untitled', 'Без названия'));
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
            const isActiveDownload = ['starting', 'downloading'].includes(download.status);
            const details = [total === '—' ? downloaded : isComplete ? total : say('torrent_size_of', '{downloaded} из {total}', { downloaded, total })];
            if (serviceUnavailable) {
                details.push(say('torrent_stale', 'данные устарели'));
            } else if (isActiveDownload) {
                details.push(
                    this.formatTorrentRate(download.downloadSpeedBytesPerSecond),
                    say('torrent_peers', 'пиры: {count}', { count: this.getTorrentNumber(download.peers, 0) })
                );
                const remaining = this.formatTorrentTime(download.timeRemainingSeconds);
                if (remaining) details.push(say('torrent_left', 'осталось: {time}', { time: remaining }));
            }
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
                button.dataset.key = button.dataset.downloadAction === 'pause' ? 'resume' : button.dataset.downloadAction;
                button.type = 'button';
                button.dataset.downloadId = download.id;
                button.title = label;
                button.setAttribute('aria-label', `${label}: ${download.title || say('torrent_film', 'Фильм')}`);
                if (icon) button.innerHTML = icon;
                else button.textContent = label;
                actions.appendChild(button);
            };
            if (isComplete || isActiveDownload) {
                const playButton = document.createElement('button');
                playButton.className = 'torrent-download-card__action torrent-download-card__action--primary';
                playButton.dataset.downloadAction = 'play';
                addAction(playButton, this.getTorrentWatchLabel(download.id));
            }
            if (isActiveDownload || download.status === 'paused' || download.status === 'error') {
                const controlButton = document.createElement('button');
                controlButton.className = 'torrent-download-card__action torrent-download-card__action--control';
                controlButton.dataset.downloadAction = isActiveDownload ? 'pause' : 'resume';
                if (this.torrentChanging?.has(download.id)) controlButton.setAttribute('aria-busy', 'true');
                addAction(
                    controlButton,
                    isActiveDownload ? say('pause', 'Пауза') : download.status === 'error' ? say('retry', 'Повторить') : say('torrent_resume', 'Продолжить'),
                    isActiveDownload ? TORRENT_ACTION_ICONS.pause : TORRENT_ACTION_ICONS.resume
                );
            }
            const deleteButton = document.createElement('button');
            deleteButton.className = 'torrent-download-card__action';
            deleteButton.dataset.downloadAction = 'delete';
            addAction(deleteButton, say('torrent_delete', 'Удалить'), TORRENT_ACTION_ICONS.delete);

            const top = document.createElement('div');
            top.className = 'torrent-download-card__top';
            top.append(header, actions);
            card.append(top, title);
            // A finished download has nothing left to show progress for.
            if (!isComplete) card.appendChild(progress);
            card.appendChild(meta);
            if (playbackElement) card.appendChild(playbackElement);
            (download === pinnedCopy ? pinned : rows).push(card.outerHTML);
        });
        this.repaintRows(list, rows);
        this.syncTorrentPanelTitles();
        if (!pinnedSlot) return;
        this.repaintRows(pinnedSlot, pinned);
        pinnedSlot.hidden = !pinned.length;
    }

    async refreshTorrentDownloads(movie = this.selectedMovie, requestId = this.torrentRequestId, options = {}) {
        if (!this.mediaPlayerService || !movie || this.torrentDownloadRequestActive) return false;
        const requestToken = ++this.torrentDownloadRequestToken;
        this.torrentDownloadRequestActive = true;
        try {
            const downloads = await this.mediaPlayerService.listDownloads({ signal: options.signal });
            if (!this.isTorrentRequestCurrent(requestId, movie) || requestToken !== this.torrentDownloadRequestToken) return false;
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
        const context = {
            downloadId: record.id,
            title: record.title,
            provider: record.provider,
            quality: record.quality,
            sizeBytes: record.sizeBytes || record.totalBytes
        };
        if (options.resume) this.setTorrentActiveContext(context); // another dub gets ready behind the film
        else if (this.isTorrentSourceOnScreen(record.id)) return this.returnToTorrent();
        else {
            this.beginTorrentPrep(record.id, context);
            this.renderTorrentSources(this.torrentSources);
            this.syncTorrentPrepCard();
        }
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
            this.cancelTorrentPrep();
            this.renderTorrentSources(this.torrentSources);
            this.syncTorrentPrepCard();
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

    pauseSavedTorrent(downloadId) {
        return this.changeSavedTorrent(downloadId, 'pauseDownload', say('torrent_paused_done', 'Загрузка приостановлена. Файл и скачанные части сохранены.'));
    }

    resumeSavedTorrent(downloadId) {
        return this.changeSavedTorrent(downloadId, 'resumeDownload', say('torrent_resumed_done', 'Загрузка продолжена.'));
    }

    async changeSavedTorrent(downloadId, method, done) {
        const movie = this.selectedMovie;
        this.torrentChanging ??= new Set();
        if (!movie || !this.mediaPlayerService || this.torrentChanging.has(downloadId)) return false;
        const requestId = this.torrentRequestId;
        this.torrentChanging.add(downloadId);
        this.renderTorrentDownloads();
        try {
            const download = await this.mediaPlayerService[method](downloadId);
            if (!this.isTorrentRequestCurrent(requestId, movie)) return false;
            this.updateTorrentDownloadRecord(download);
            this.renderTorrentPlaybackStatus(this.getTorrentProgressFromDownload(this.getTorrentActiveDownload()));
            // A list asked for before the change still says the old state.
            this.torrentDownloadRequestToken += 1;
            this.torrentDownloadRequestActive = false;
            void this.refreshTorrentDownloads(movie, requestId);
            this.setTorrentSourceStatus(done);
            return true;
        } catch (error) {
            this.setTorrentSourceStatus(this.formatTorrentError(error), 'error');
            return false;
        } finally {
            this.torrentChanging.delete(downloadId);
            this.renderTorrentDownloads();
        }
    }

    async deleteSavedTorrent(downloadId) {
        const record = this.torrentDownloads.find(download => download.id === downloadId);
        if (!record || !this.mediaPlayerService) return false;
        const question = say('torrent_delete_question', 'Удалить загрузку «{title}»?', { title: record.title || say('torrent_film', 'Фильм') });
        if (typeof window !== 'undefined') {
            const confirmed = window.ConfirmDialog
                ? await window.ConfirmDialog.confirm({ title: question, confirmLabel: say('torrent_delete', 'Удалить'), danger: true })
                : (typeof window.confirm !== 'function' || window.confirm(question));
            if (!confirmed) return false;
        }
        try {
            // This page's own player would otherwise keep reading the file being removed.
            if (String(this.torrentPlaybackSession?.downloadId || '') === String(downloadId)) {
                await this.dropTorrentPlayer();
            }
            await this.mediaPlayerService.deleteDownload(downloadId);
            this.torrentDownloads = this.torrentDownloads.filter(download => download.id !== downloadId);
            if (String(this.torrentActiveContext?.downloadId || '') === String(downloadId)) {
                this.torrentActiveContext = null;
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
        // On the screen already. A release whose file the viewer chose asks again: it may have been the wrong one.
        if (!fileId && !options.resume && this.isTorrentSourceOnScreen(sourceId) && !this.torrentPlaybackSourceArgs.isAsked) return this.returnToTorrent();
        const requestId = this.torrentRequestId;
        const generation = this.torrentPlaybackGeneration = (this.torrentPlaybackGeneration || 0) + 1;
        const isCurrent = () => this.isTorrentRequestCurrent(requestId, movie) && generation === this.torrentPlaybackGeneration;
        const identity = this.getTorrentPlaybackIdentity(movie);
        const isAsked = options.resume ? this.torrentPlaybackSourceArgs?.isAsked : Boolean(fileId) && !options.prepared;
        const context = {
            sourceId: source.sourceId,
            title: source.title,
            provider: source.provider,
            quality: source.quality,
            sizeBytes: source.sizeBytes
        };
        // The list stays usable while connecting: picking another release supersedes
        // this attempt through the playback generation, so a slow swarm cannot trap the panel.
        if (options.resume) this.setTorrentActiveContext(context); // another dub gets ready behind the film
        else this.beginTorrentPrep(sourceId, context);
        this.cancelActiveTorrentSearch();
        this.renderTorrentSources(this.torrentSources);
        this.setTorrentSourceStatus(`${say('torrent_step_connect', say('torrent_step_connect', 'Подключаемся к раздаче'))}…`);
        // The pressed file shows at once that it is starting; the list stays open meanwhile.
        this.torrentStartingFileId = fileId && this.torrentPreparedSource?.sourceId === sourceId ? fileId : null;
        this.syncTorrentFilePicker();

        try {
            if (this.mediaPlayerService.capabilities?.playback?.fileSelection === true) {
                const cached = this.torrentPreparedSource;
                let prepared = options.prepared || (cached?.sourceId === sourceId && fileId ? cached : null);
                if (!prepared) {
                    prepared = await this.mediaPlayerService.preparePlayback({ sourceId, ...identity });
                    if (!isCurrent()) return false;
                }
                if (fileId && !prepared.files.some(file => file.fileId === fileId)) {
                    throw new Error(say('torrent_file_gone', 'Файл отсутствует в выбранной раздаче. Повторите выбор.'));
                }
                if (!fileId && identity.mediaType === 'movie') fileId = prepared.files.length === 1 ? prepared.files[0].fileId : null;
                else if (!fileId) fileId = torrentEpisodes().findFile(prepared.files, identity, { title: source.title })?.fileId ?? null;
                if (!fileId) {
                    this.showTorrentFileSelection(sourceId, prepared.files, identity, prepared.recommendedFileId);
                    this.setTorrentSourceStatus('');
                    return false;
                }
                const file = prepared.files.find(candidate => candidate.fileId === fileId);
                this.setTorrentActiveContext({ ...this.torrentActiveContext, file });
                if (identity.mediaType === 'tv' && file.seasonNumber != null && file.episodeNumber != null) {
                    identity.seasonNumber = file.seasonNumber;
                    identity.episodeNumber = file.episodeNumber;
                }
            } else if (identity.mediaType === 'tv') {
                throw new Error(say('torrent_episodes_need_update', 'Для выбора серий обновите MediaPlayer.'));
            }
            const session = await this.mediaPlayerService.createPlaybackSession({
                sourceId: source.sourceId, ...identity, fileId,
                audioStreamIndex: options.audioStreamIndex
            });
            if (!isCurrent()) {
                void this.mediaPlayerService.revokePlaybackSession(session.sessionId).catch(() => undefined);
                return false;
            }
            this.torrentPlaybackSourceArgs = { sourceId, fileId, ...identity, isAsked, sessionId: session.sessionId };
            this.torrentPlaybackResume = options.resume || null;
            return await this.mountTorrentPlaybackSession(session, requestId, movie, generation);
        } catch (error) {
            if (!isCurrent()) return false;
            this.torrentStartingFileId = null;
            this.cancelTorrentPrep();
            this.syncTorrentFilePicker();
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
        if (this.currentHls) {
            this.currentHls.destroy();
            this.currentHls = null;
        }
        this.torrentPlaybackSession = session;
        this.latestTorrentPlaybackProgress = { state: 'starting' };
        if (!this.torrentPlaybackResume) this.torrentSubtitlePreference = null;
        const selectedFile = session.selectedFile;
        const canonical = this.playbackController?.getSelection?.();
        // The place belongs to this film, or to this very episode.
        if (!this.torrentPlaybackResume && canonical?.initialTimestamp > 0
            && (this.isTorrentMovie(movie) || (selectedFile?.seasonNumber === canonical.seasonNumber
                && selectedFile?.episodeNumber === canonical.episodeNumber))) {
            this.torrentPlaybackResume = { currentTime: canonical.initialTimestamp, paused: false };
        }
        if (canonical) this.playbackController.setSelection({ ...canonical, providerId: MOVIE_DETAILS_TORRENT_SOURCE });
        if (!this.isTorrentMovie(movie) && canonical && selectedFile?.seasonNumber != null && selectedFile?.episodeNumber != null) {
            this.playbackController.setSelection({ ...canonical, providerId: MOVIE_DETAILS_TORRENT_SOURCE, seasonNumber: selectedFile.seasonNumber,
                episodeNumber: selectedFile.episodeNumber, initialTimestamp: this.torrentPlaybackResume?.currentTime || 0 });
            this.updatePlayerHeaderTitle?.();
            this.updatePlayerNavigationControls?.();
        }
        this.torrentTracksSnapshot = null;
        this.torrentTracksRefreshState = '';
        // The file may be of another episode than the chosen one: the panel and the release follow it.
        this.torrentPanelKey = this.getTorrentEpisodeKey(movie);
        const context = this.torrentActiveContext;
        if (session.downloadId || context) {
            this.setTorrentActiveContext({ ...context, downloadId: session.downloadId || context?.downloadId, file: selectedFile || context?.file });
        }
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
        if (generation === this.torrentPlaybackGeneration) this.torrentPlaybackResume = null;
        return false;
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

    /** What the service says about the playing release: the timeline, the preparation card, the pill and the copy. */
    renderTorrentPlaybackStatus(progress = {}) {
        if (Object.keys(progress).length) this.latestTorrentPlaybackProgress = progress;
        else progress = this.latestTorrentPlaybackProgress || {};
        this.syncTorrentVideoTimeline(this.torrentPlaybackVideo, progress);
        this.syncTorrentPrepCard(progress);
        this.syncTorrentDownloadPill();
        if (this.getTorrentActiveDownload()) this.renderTorrentDownloads(this.torrentDownloads);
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
            if (!controller.getAdapter(MOVIE_DETAILS_TORRENT_SOURCE)) {
                controller.registerAdapter(new window.TorrentAdapter({ prefetchNext: () => this.prefetchNextTorrents() }));
            }
            video.dataset.progressOwner = 'canonical';
            video._torrentPlaybackSnapshot = this.latestTorrentPlaybackProgress?.playback || null;
            controller.attachExternalVideo(video, { providerId: MOVIE_DETAILS_TORRENT_SOURCE, selection: controller.getSelection() });
        }
        this.syncTorrentVideoTimeline(video, this.latestTorrentPlaybackProgress || {});
        video.addEventListener('playing', () => {
            // The viewer's own ▶ came before the saved place was ready: the film must not leap there later.
            this.torrentPlaybackResume = null;
            this.finishTorrentPrep(video);
        }, { once: true });
        this.applyTorrentTrackSnapshot(video);
        void this.refreshTorrentTracks();
    }

    detachTorrentPlaybackVideo() {
        this.clearTorrentSubtitleResources();
        if (this.torrentPlaybackVideo && this.playbackController?.externalVideoElement === this.torrentPlaybackVideo) {
            this.playbackController.detachExternalVideo();
        }
        if (this.torrentPlaybackStartTimer) clearTimeout(this.torrentPlaybackStartTimer);
        this.torrentPlaybackStartTimer = null;
        this.torrentPlaybackVideo = null;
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

    // "rus"/"jpn" from the file become "Русский"/"Японский" (in `locale`); unknown or placeholder codes give null.
    getTorrentTrackLanguageName(code, locale = trackLocale()) {
        const value = String(code || '').trim().toLowerCase();
        if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(value) || /^(?:und|zxx|mis|mul|q[a-t][a-z])$/.test(value)) return null;
        try {
            const name = new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(value);
            return name ? name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) : null;
        } catch {
            return null;
        }
    }

    formatTorrentTrackChannels(channels) {
        const count = Number(channels);
        if (!Number.isSafeInteger(count) || count <= 0) return '';
        return { 1: say('torrent_track_mono', 'моно'), 2: say('torrent_track_stereo', 'стерео'), 6: '5.1', 7: '6.1', 8: '7.1' }[count] || say('torrent_track_channels', '{count} кан.', { count });
    }

    formatTorrentTrackCodec(codec) {
        const value = String(codec || '').trim().toLowerCase();
        if (!value) return '';
        const known = { pcm_bluray: 'PCM', pcm_s16le: 'PCM', pcm_s24le: 'PCM', truehd: 'TrueHD', eac3: 'E-AC3',
            opus: 'Opus', vorbis: 'Vorbis', subrip: 'SRT', hdmv_pgs_subtitle: 'PGS', dvd_subtitle: 'VobSub',
            webvtt: 'VTT', mov_text: say('torrent_track_text', 'Текст') };
        return known[value] || (value.startsWith('pcm_') ? 'PCM' : value.toUpperCase());
    }

    // A title that only repeats the language ("English", "rus") adds nothing to the label.
    isTorrentTrackTitleLanguage(title, code) {
        const value = String(title || '').trim().toLowerCase();
        if (!value || !code) return false;
        const names = [String(code), this.getTorrentTrackLanguageName(code, 'ru'), this.getTorrentTrackLanguageName(code, 'en')];
        return names.some(name => name && name.toLowerCase() === value);
    }

    getTorrentTrackLabel(track) {
        const language = this.getTorrentTrackLanguageName(track.language);
        const title = String(track.title || '').trim();
        // The language leads: it is what decides the dub. A title adds the studio or "Дубляж".
        const lead = language || (title ? '' : say('track', 'Дорожка {number}', { number: track.streamIndex + 1 }));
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
                        Utils.showToast(say('subtitles_failed', 'Субтитры не загрузились.'), 'error');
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
                this.setTorrentSourceStatus(say('torrent_tracks_unnamed', 'В этом файле не подписаны языки озвучки, поэтому дорожки только пронумерованы. Сменить озвучку: настройки плеера → «Озвучка».'));
            }
        } catch {
            if (this.torrentPlaybackSession !== session) return;
            if (this.latestTorrentPlaybackProgress?.playback?.isReady) {
                this.setTorrentSourceStatus(say('torrent_tracks_failed', 'Не удалось получить дорожки. Повторите запуск просмотра.'), 'error');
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
        const snapshot = this.torrentTracksSnapshot;
        const track = snapshot?.audio.find(item => item.streamIndex === audioStreamIndex);
        if (!this.torrentPlaybackSession || !track || snapshot.selectedAudioStreamIndex === audioStreamIndex) return false;
        const dub = this.getTorrentTrackLabel(track);
        const notice = Utils.showToast(say('dub_opening', 'Готовим озвучку «{dub}». Пока играет прежняя.', { dub }), 'info', 30_000);
        const isChanged = await this.replaceTorrentSession(audioStreamIndex, () =>
            Utils.showToast(say('dub_failed', 'Озвучка «{dub}» не открылась.', { dub }), 'error'));
        notice.dismiss();
        return isChanged;
    }

    /**
     * The same film in another session, from the same second: the former one plays on until this one is ready.
     * A replacement overtaken by a newer one, or by a closed player, does not count as failed.
     */
    async replaceTorrentSession(audioStreamIndex, onFailure = () => undefined) {
        const session = this.torrentPlaybackSession;
        const video = this.torrentPlaybackVideo;
        const pending = this.torrentAudioSwitch;
        const resume = pending?.session === session && pending.video === video
            ? pending.resume : this.getTorrentVideoResume(video);
        const operation = { session, video, resume };
        this.torrentAudioSwitch = operation;
        this.torrentSubtitlePreference = video?.querySelector('track[data-torrent-subtitle]')
            ? Array.from(video.querySelectorAll('track[data-torrent-subtitle]')).find(track => track.track?.mode === 'showing')?.dataset.torrentSubtitle || null : null;
        let isReplaced = false;
        try {
            const args = this.torrentPlaybackSourceArgs;
            if (session.downloadId) isReplaced = await this.playSavedTorrent(session.downloadId, { audioStreamIndex, resume });
            else if (args) isReplaced = await this.startTorrentPlayback(args.sourceId, args.fileId, { audioStreamIndex, resume });
            return isReplaced;
        } finally {
            if (this.torrentAudioSwitch === operation) {
                this.torrentAudioSwitch = null;
                if (!isReplaced) onFailure();
            }
        }
    }

    /**
     * MediaPlayer does not know the session any more: it was restarted, or the computer slept for over an hour.
     * The film goes on from its second in a new session; the monitor comes back here until that works.
     */
    async renewTorrentSession(session) {
        if (this.torrentPrepSourceId) {
            this.endTorrentPlayback(say('torrent_service_restarted', 'MediaPlayer перезапустился. Нажмите «Смотреть» ещё раз.'));
            return;
        }
        const isListed = await this.refreshTorrentDownloads();
        if (this.torrentPlaybackSession !== session) return;
        if (isListed && session.downloadId && !this.torrentDownloads.some(({ id }) => id === session.downloadId)) {
            this.endTorrentPlayback(say('torrent_copy_gone', 'Этой раздачи больше нет на компьютере. Выберите другую.'));
            return;
        }
        await this.replaceTorrentSession(this.torrentTracksSnapshot?.selectedAudioStreamIndex);
    }

    /** A film that stands because MediaPlayer is silent says so over the picture: the panel is closed then. */
    syncTorrentOutageNotice(isSilent) {
        if (isSilent === Boolean(this.torrentOutageNotice)) return;
        this.torrentOutageNotice?.dismiss();
        this.torrentOutageNotice = isSilent ? Utils.showToast(
            say('torrent_service_silent', 'MediaPlayer не отвечает. Просмотр продолжится, как только он ответит.'), 'error', 3_600_000) : null;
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
                    // saved position is seekable instead of restarting at zero;
                    // the preparation card counts up to it and offers the beginning.
                    const target = resume.currentTime;
                    const seekableEnd = video.seekable?.length ? video.seekable.end(video.seekable.length - 1) : 0;
                    if (target > 0 && seekableEnd < target && !playback?.isComplete) {
                        this.torrentPlaybackStartTimer = setTimeout(attempt, 400);
                        return;
                    }
                    video.currentTime = Math.min(target, Number.isFinite(video.duration) ? video.duration : target);
                    // A saved place carries no volume or speed: the player gives the video the viewer's.
                    for (const key of ['volume', 'muted', 'playbackRate']) if (resume[key] !== undefined) video[key] = resume[key];
                    this.torrentPlaybackResume = null;
                }
                this.torrentPlaybackStartTimer = null;
                this.finishTorrentPrep(video);
                this.renderTorrentPlaybackStatus();
                if (resume?.paused) video.pause();
                else video.play().catch(() => undefined); // Chrome may want a press: the player's ▶ is there
                return;
            }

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
                    this.syncTorrentOutageNotice(false);
                    this.renderTorrentPlaybackStatus(progress || {});
                    const state = this.getTorrentWorkspaceState(progress || {});
                    if (this.torrentPrepSourceId && ['error', 'playback-error'].includes(state)) {
                        this.endTorrentPlayback(state === 'error' ? say('torrent_download_failed', 'Загрузка остановилась с ошибкой. Выберите другую раздачу.')
                            : say('torrent_prepare_failed', 'Это видео не удалось подготовить. Выберите другую раздачу.'));
                        return;
                    }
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
                if (this.torrentPlaybackSession?.sessionId !== session.sessionId) return;
                if (error?.status === 404) {
                    await this.renewTorrentSession(session);
                    return;
                }
                // A short silence passes behind the buffer; a film that stands should say why.
                this.syncTorrentOutageNotice(!this.torrentPrepSourceId && this.torrentPlaybackVideo?.readyState < 3);
                this.torrentServiceHealth = 'unavailable';
                this.torrentProgressPollDelayMs = 5_000;
                this.renderTorrentPlaybackStatus();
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
        this.syncTorrentOutageNotice(false);
    }

    /** The torrent's player leaves the stage; its download goes on. */
    dropTorrentPlayer() {
        const revoked = this.revokeTorrentPlaybackSession();
        this.unmountActivePlayer();
        this.getPlayerSurface().clear();
        return revoked;
    }

    async revokeTorrentPlaybackSession() {
        const session = this.torrentPlaybackSession;
        this.torrentPlaybackSession = null;
        this.torrentPlaybackGeneration = (this.torrentPlaybackGeneration || 0) + 1;
        this.torrentPrepSourceId = null;
        this.syncTorrentPrepCard();
        this.torrentAudioSwitch = null;
        this.torrentPlaybackResume = null;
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
