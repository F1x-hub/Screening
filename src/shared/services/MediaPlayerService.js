/**
 * Local MediaPlayer client.
 *
 * The extension never talks to Jackett directly and never receives torrent
 * locators. MediaPlayer keeps provider credentials and resolves short-lived
 * source/session identifiers on the local machine.
 */
(function exposeMediaPlayerService(global) {
    const DEFAULT_BASE_URL = 'http://127.0.0.1:3000';
    const NATIVE_HOST_NAME = 'com.movielist.mediaplayer';
    const SERVICE_PORT_KEY = 'mediaPlayerServicePort';
    const DEVICE_TOKEN_KEY = 'mediaplayer_device_token_v1';
    const SETUP_STORAGE_KEY = 'mediaplayer_setup_v1';
    const SETUP_STATUSES = new Set(['disabled', 'path_required', 'verifying', 'ready', 'error']);
    const DEFAULT_TIMEOUT_MS = 12_000;
    const JACKETT_CONFIG_TIMEOUT_MS = 30_000;
    const DEFAULT_SOURCE_SEARCH_TIMEOUT_MS = 70_000;
    const DEFAULT_NATIVE_MESSAGE_TIMEOUT_MS = 5_000;
    const FOLDER_SELECTION_TIMEOUT_MS = 120_000;
    const JACKETT_CATEGORY_ALIASES = Object.freeze({
        audio: 'Audio',
        music: 'Audio',
        books: 'Books',
        ebook: 'Books',
        ebooks: 'Books',
        console: 'Console',
        consoles: 'Console',
        games: 'Console',
        movie: 'Movies',
        movies: 'Movies',
        other: 'Other',
        pc: 'PC',
        tv: 'TV',
        television: 'TV',
        xxx: 'XXX'
    });

    class MediaPlayerServiceError extends Error {
        constructor(code, message, status = 0) {
            super(message || code || 'MediaPlayer request failed');
            this.name = 'MediaPlayerServiceError';
            this.code = code || 'mediaplayer_error';
            this.status = Number(status) || 0;
        }
    }

    class MediaPlayerService {
        constructor(options = {}) {
            this.baseUrl = String(options.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
            this.baseUrlResolved = Boolean(options.baseUrl);
            this.nativeHostName = options.nativeHostName || NATIVE_HOST_NAME;
            this.deviceTokenKey = options.deviceTokenKey || DEVICE_TOKEN_KEY;
            this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
            this.sourceSearchTimeoutMs = Number(options.sourceSearchTimeoutMs) > 0
                ? Number(options.sourceSearchTimeoutMs)
                : DEFAULT_SOURCE_SEARCH_TIMEOUT_MS;
            this.nativeMessageTimeoutMs = Number(options.nativeMessageTimeoutMs) > 0
                ? Number(options.nativeMessageTimeoutMs)
                : DEFAULT_NATIVE_MESSAGE_TIMEOUT_MS;
            this.fetchImpl = options.fetchImpl || global.fetch?.bind(global);
            this.chromeApi = options.chromeApi || global.chrome;
            this.serviceHealth = {
                status: 'unknown',
                errorCode: '',
                checkedAt: 0
            };
        }

        getServiceHealth() {
            return { ...this.serviceHealth };
        }

        isServiceUnavailableError(error) {
            return error?.code === 'connection_failed' || error?.code === 'timeout';
        }

        isRequestAbortedError(error) {
            return error?.code === 'request_aborted';
        }

        markServiceAvailable() {
            this.serviceHealth = {
                status: 'healthy',
                errorCode: '',
                checkedAt: Date.now()
            };
        }

        markServiceUnavailable(error) {
            this.serviceHealth = {
                status: 'unavailable',
                errorCode: String(error?.code || 'connection_failed'),
                checkedAt: Date.now()
            };
        }

        async getCapabilities({ signal } = {}) {
            const capabilities = await this.requestJson('/api/capabilities', { authenticated: false, signal });
            this.capabilities = capabilities;
            return capabilities;
        }

        async selectInstallFolder() {
            const response = await this.sendNativeMessage(
                { action: 'select_install_folder' },
                FOLDER_SELECTION_TIMEOUT_MS
            );
            const installPath = String(response?.installPath || response?.path || '').trim();
            if (!installPath) {
                throw new MediaPlayerServiceError(
                    'setup_path_missing',
                    'Native Host не вернул папку установки MediaPlayer.'
                );
            }
            return { installPath };
        }

        async chooseDownloadFolder({ signal } = {}) {
            const response = await this.sendNativeMessage(
                { action: 'select_download_folder' },
                FOLDER_SELECTION_TIMEOUT_MS,
                { signal }
            );
            const downloadPath = typeof response?.downloadPath === 'string' ? response.downloadPath.trim() : '';
            if (!downloadPath) {
                throw new MediaPlayerServiceError('download_path_missing', 'Native Host не вернул папку загрузок.');
            }
            return { downloadPath };
        }

        async grantDownloadFolderAccess(downloadPath, { signal } = {}) {
            const selectedPath = typeof downloadPath === 'string' ? downloadPath.trim() : '';
            if (!selectedPath) throw new MediaPlayerServiceError('download_path_invalid', 'Не выбрана папка загрузок.');
            const response = await this.sendNativeMessage({ action: 'grant_download_folder_access', downloadPath: selectedPath },
                this.nativeMessageTimeoutMs, { signal });
            if (response?.granted !== true || typeof response?.downloadPath !== 'string' || !response.downloadPath.trim()) {
                throw new MediaPlayerServiceError('download_folder_access_denied', 'Не удалось предоставить службе доступ к выбранной папке.');
            }
            return { downloadPath: response.downloadPath.trim(), granted: true };
        }

        async autoConnectInstallation(options = {}) {
            const detected = await this.sendNativeMessage({ action: 'detect_installation' });
            const installPath = String(detected?.installPath || '').trim();
            if (!installPath) {
                throw new MediaPlayerServiceError(
                    'installation_not_found',
                    'Установите актуальный MediaPlayer Suite или выберите папку установки вручную.'
                );
            }
            return this.verifyInstallation(installPath, options);
        }

        async verifyInstallation(installPath, { shouldPersist = () => true } = {}) {
            const normalizedPath = String(installPath || '').trim();
            if (!normalizedPath) {
                throw new MediaPlayerServiceError(
                    'setup_path_missing',
                    'Сначала укажите папку установки MediaPlayer.'
                );
            }

            const response = await this.sendNativeMessage({
                action: 'verify_installation',
                installPath: normalizedPath
            });
            const nativeReady = response?.ready === true
                || response?.status === 'ready'
                || response?.installation?.status === 'ready';
            let state = this.normalizeSetupState({
                ...response,
                enabled: true,
                installPath: normalizedPath,
                status: nativeReady ? 'verifying' : 'error',
                checks: response?.checks || response?.installation?.checks,
                errorCode: nativeReady ? '' : (response?.errorCode || 'setup_verification_failed'),
                errorMessage: nativeReady ? '' : (response?.errorMessage || 'Проверка установки MediaPlayer не пройдена.')
            });

            if (nativeReady) {
                try {
                    const capabilities = await this.getCapabilities();
                    const moviesCapability = capabilities?.torrents?.movies;
                    const capabilitiesReady = moviesCapability?.supported !== false
                        && moviesCapability?.status === 'ready';
                    state = this.normalizeSetupState({
                        ...state,
                        status: capabilitiesReady ? 'ready' : 'error',
                        errorCode: capabilitiesReady ? '' : 'torrent_not_configured',
                        errorMessage: capabilitiesReady
                            ? ''
                            : 'MediaPlayer запущен, но торрент-модуль ещё не готов.'
                    });
                } catch (error) {
                    state = this.normalizeSetupState({
                        ...state,
                        status: 'error',
                        errorCode: error?.code || 'connection_failed',
                        errorMessage: error?.message || 'Не удалось проверить MediaPlayer.'
                    });
                }
            }

            if (shouldPersist()) await this.writeSetupState(state);
            return state;
        }

        async readSetupState() {
            if (this.chromeApi?.storage?.local?.get) {
                const values = await new Promise((resolve, reject) => {
                    this.chromeApi.storage.local.get(SETUP_STORAGE_KEY, result => {
                        const runtimeError = this.chromeApi.runtime?.lastError;
                        if (runtimeError) reject(new MediaPlayerServiceError('storage_failed', runtimeError.message));
                        else resolve(result || {});
                    });
                });
                return this.normalizeSetupState(values?.[SETUP_STORAGE_KEY]);
            }
            try {
                return this.normalizeSetupState(JSON.parse(global.localStorage?.getItem(SETUP_STORAGE_KEY) || 'null'));
            } catch {
                return this.normalizeSetupState(null);
            }
        }

        async writeSetupState(value) {
            const state = this.normalizeSetupState(value);
            if (this.chromeApi?.storage?.local?.set) {
                await new Promise((resolve, reject) => {
                    this.chromeApi.storage.local.set({ [SETUP_STORAGE_KEY]: state }, () => {
                        const runtimeError = this.chromeApi.runtime?.lastError;
                        if (runtimeError) reject(new MediaPlayerServiceError('storage_failed', runtimeError.message));
                        else resolve();
                    });
                });
                return state;
            }
            try {
                global.localStorage?.setItem(SETUP_STORAGE_KEY, JSON.stringify(state));
            } catch { /* Storage can be unavailable in restricted extension contexts. */ }
            return state;
        }

        async getRuntimeReadiness({ signal, shouldPersist = () => true } = {}) {
            const storedState = await this.readSetupState();
            if (!storedState.enabled || storedState.status !== 'ready') return storedState;

            try {
                const capabilities = await this.getCapabilities({ signal });
                const moviesCapability = capabilities?.torrents?.movies;
                const ready = moviesCapability?.supported !== false
                    && moviesCapability?.status === 'ready';
                const state = this.normalizeSetupState({
                    ...storedState,
                    status: ready ? 'ready' : 'error',
                    errorCode: ready ? '' : 'torrent_not_configured',
                    errorMessage: ready ? '' : 'MediaPlayer запущен, но торрент-модуль ещё не готов.'
                });
                if (shouldPersist()) await this.writeSetupState(state);
                return state;
            } catch (error) {
                if (this.isRequestAbortedError(error)) throw error;
                const state = this.normalizeSetupState({
                    ...storedState,
                    status: 'error',
                    errorCode: error?.code || 'connection_failed',
                    errorMessage: error?.message || 'Не удалось проверить MediaPlayer.'
                });
                if (shouldPersist()) await this.writeSetupState(state);
                return state;
            }
        }

        async getSettings({ signal } = {}) {
            const response = await this.requestJson('/api/settings', { scope: 'torrent:control', signal });
            return this.normalizeSettings(response);
        }

        async updateSettings(changes = {}, { signal } = {}) {
            const body = {};
            if (Object.hasOwn(changes, 'torrentRetentionDays')) {
                const days = this.normalizeRetentionDays(changes.torrentRetentionDays);
                if (days === null) {
                    throw new MediaPlayerServiceError('invalid_settings', 'Выберите допустимый срок хранения фильмов.');
                }
                body.torrentRetentionDays = days;
            }
            if (Object.hasOwn(changes, 'downloadPath')) {
                if (typeof changes.downloadPath !== 'string' || !changes.downloadPath.trim() || changes.downloadPath.includes('\0')) {
                    throw new MediaPlayerServiceError('download_path_invalid', 'Укажите корректную папку загрузок.');
                }
                body.downloadPath = changes.downloadPath.trim();
            }
            if (!Object.keys(body).length) throw new MediaPlayerServiceError('invalid_settings', 'Не выбраны настройки для сохранения.');
            const response = await this.requestJson('/api/settings', {
                method: 'PATCH',
                body,
                scope: 'torrent:control',
                signal
            });
            const settings = this.normalizeSettings(response);
            if (Object.hasOwn(body, 'downloadPath') && !settings.storage.supported) {
                throw new MediaPlayerServiceError('download_path_unsupported', 'Обновите MediaPlayer Suite для выбора папки загрузок.');
            }
            return settings;
        }

        async setDownloadPath(downloadPath, options = {}) {
            return this.updateSettings({ downloadPath }, options);
        }

        async getJackettIndexers() {
            const response = await this.requestJson('/api/jackett/indexers', {
                scope: 'torrent:control'
            });
            return this.normalizeJackettIndexers(response);
        }

        async getAvailableJackettIndexers() {
            try {
                const response = await this.requestJson('/api/jackett/indexers/available', {
                    scope: 'torrent:control'
                });
                return this.normalizeJackettIndexerCatalog(response);
            } catch (error) {
                if (error?.status === 404) {
                    throw new MediaPlayerServiceError(
                        'mediaplayer_update_required',
                        'Установленная версия MediaPlayer не поддерживает добавление индексеров. Обновите MediaPlayer Suite.',
                        404
                    );
                }
                throw error;
            }
        }

        async addJackettIndexer(indexerId) {
            const id = this.normalizeJackettIndexerId(indexerId);
            const response = await this.requestJson(`/api/jackett/indexers/${encodeURIComponent(id)}`, {
                method: 'POST',
                scope: 'torrent:control'
            });
            return this.normalizeJackettIndexers(response);
        }

        async updateJackettIndexers(enabledIds = []) {
            const ids = Array.isArray(enabledIds)
                ? enabledIds.map(id => String(id || '').trim().toLowerCase()).filter(Boolean)
                : [];
            const response = await this.requestJson('/api/jackett/indexers', {
                method: 'PATCH',
                body: { enabledIds: ids },
                scope: 'torrent:control'
            });
            return this.normalizeJackettIndexers(response);
        }

        async testJackettIndexer(indexerId) {
            const id = String(indexerId || '').trim().toLowerCase();
            if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(id)) {
                throw new MediaPlayerServiceError('invalid_indexer_selection', 'Выбран некорректный индексер.');
            }
            return this.requestJson(`/api/jackett/indexers/${encodeURIComponent(id)}/test`, {
                method: 'POST',
                scope: 'torrent:control'
            });
        }

        async getJackettIndexerConfig(indexerId) {
            const id = this.normalizeJackettIndexerId(indexerId);
            const response = await this.requestJson(`/api/jackett/indexers/${encodeURIComponent(id)}/config`, {
                scope: 'torrent:control',
                timeoutMs: JACKETT_CONFIG_TIMEOUT_MS
            });
            return this.normalizeJackettIndexerConfig(response);
        }

        async updateJackettIndexerConfig(indexerId, fields = []) {
            const id = this.normalizeJackettIndexerId(indexerId);
            if (!Array.isArray(fields)) {
                throw new MediaPlayerServiceError('indexer_config_invalid', 'Конфигурация индексера имеет неверный формат.');
            }
            const body = {
                fields: fields
                    .filter(field => field && typeof field === 'object')
                    .map(field => ({
                        id: String(field.id || '').trim(),
                        value: field.value === undefined ? null : field.value
                    }))
                    .filter(field => field.id)
            };
            const response = await this.requestJson(`/api/jackett/indexers/${encodeURIComponent(id)}/config`, {
                method: 'PATCH',
                body,
                scope: 'torrent:control'
            });
            return this.normalizeJackettIndexerConfig(response);
        }

        async deleteJackettIndexer(indexerId) {
            const id = this.normalizeJackettIndexerId(indexerId);
            const response = await this.requestJson(`/api/jackett/indexers/${encodeURIComponent(id)}`, {
                method: 'DELETE',
                scope: 'torrent:control'
            });
            return this.normalizeJackettIndexers(response);
        }

        async listDownloads(options = {}) {
            const response = await this.requestJson('/api/downloads', {
                scope: 'torrent:read',
                signal: options.signal
            });
            const downloads = Array.isArray(response) ? response : response?.downloads;
            if (!Array.isArray(downloads)) return [];
            return downloads
                .filter(download => download && typeof download === 'object')
                .map(download => this.normalizeDownload(download));
        }

        async playDownload(downloadId, options = {}) {
            if (!this.isUuid(downloadId)) {
                throw new MediaPlayerServiceError('download_id_invalid', 'Сохранённая загрузка устарела. Обновите список.');
            }
            const response = await this.requestJson(
                `/api/downloads/${encodeURIComponent(downloadId)}/play`,
                {
                    method: 'POST',
                    body: { clientCapabilities: this.getPlaybackCapabilities(),
                        ...(Number.isSafeInteger(options.audioStreamIndex) && options.audioStreamIndex >= 0
                            ? { audioStreamIndex: options.audioStreamIndex } : {}) },
                    scope: 'playback'
                }
            );
            return this.normalizePlaybackSession(response);
        }

        async pauseDownload(downloadId) {
            if (!this.isUuid(downloadId)) {
                throw new MediaPlayerServiceError('download_id_invalid', 'Сохранённая загрузка устарела. Обновите список.');
            }
            const response = await this.requestJson(
                `/api/downloads/${encodeURIComponent(downloadId)}/pause`,
                { method: 'POST', scope: 'torrent:control' }
            );
            return this.normalizeDownload(response);
        }

        async resumeDownload(downloadId) {
            if (!this.isUuid(downloadId)) {
                throw new MediaPlayerServiceError('download_id_invalid', 'Сохранённая загрузка устарела. Обновите список.');
            }
            const response = await this.requestJson(
                `/api/downloads/${encodeURIComponent(downloadId)}/resume`,
                { method: 'POST', scope: 'torrent:control' }
            );
            return this.normalizeDownload(response);
        }

        async deleteDownload(downloadId) {
            if (!this.isUuid(downloadId)) {
                throw new MediaPlayerServiceError('download_id_invalid', 'Сохранённая загрузка устарела. Обновите список.');
            }
            try {
                await this.requestJson(
                    `/api/downloads/${encodeURIComponent(downloadId)}`,
                    { method: 'DELETE', scope: 'torrent:control' }
                );
            } catch (error) {
                // This code's shared text is about pause and resume, which would mislead here.
                if (error?.code === 'download_control_unavailable') {
                    error.message = 'Не удалось удалить файл: он ещё занят или нет доступа к папке. Повторите через несколько минут.';
                }
                throw error;
            }
            return true;
        }

        async searchMovieSources({ tmdbId, title, originalTitle, year, mediaType = 'movie', seasonNumber, episodeNumber } = {}) {
            const numericTmdbId = this.normalizePositiveInteger(tmdbId);
            const cleanTitle = String(title || '').trim();
            if (!numericTmdbId) {
                throw new MediaPlayerServiceError('tmdb_id_missing', 'Для этого фильма не найден TMDB ID.');
            }
            if (!cleanTitle) {
                throw new MediaPlayerServiceError('title_missing', 'У фильма отсутствует название для поиска.');
            }

            const params = new URLSearchParams({ title: cleanTitle });
            const cleanOriginalTitle = String(originalTitle || '').trim();
            if (cleanOriginalTitle) params.set('originalTitle', cleanOriginalTitle);
            const numericYear = this.normalizeOptionalInteger(year);
            if (numericYear) params.set('year', String(numericYear));
            this.addTorrentEpisodeParams(params, { mediaType, seasonNumber, episodeNumber });

            const response = await this.requestJson(
                `/api/catalog/${mediaType === 'tv' ? 'tv' : 'movie'}/${numericTmdbId}/sources?${params.toString()}`,
                { scope: 'torrent:read', timeoutMs: this.sourceSearchTimeoutMs }
            );
            const sources = Array.isArray(response) ? response : response?.sources;
            return Array.isArray(sources) ? sources : [];
        }

        async startMovieSourceSearch({ tmdbId, title, originalTitle, year, mediaType = 'movie', seasonNumber, episodeNumber } = {}) {
            const numericTmdbId = this.normalizePositiveInteger(tmdbId);
            const cleanTitle = String(title || '').trim();
            if (!numericTmdbId) {
                throw new MediaPlayerServiceError('tmdb_id_missing', 'Для этого фильма не найден TMDB ID.');
            }
            if (!cleanTitle) {
                throw new MediaPlayerServiceError('title_missing', 'У фильма отсутствует название для поиска.');
            }

            const params = new URLSearchParams({ title: cleanTitle });
            const cleanOriginalTitle = String(originalTitle || '').trim();
            if (cleanOriginalTitle) params.set('originalTitle', cleanOriginalTitle);
            const numericYear = this.normalizeOptionalInteger(year);
            if (numericYear) params.set('year', String(numericYear));
            this.addTorrentEpisodeParams(params, { mediaType, seasonNumber, episodeNumber });

            const response = await this.requestJson(
                `/api/catalog/${mediaType === 'tv' ? 'tv' : 'movie'}/${numericTmdbId}/sources/search?${params.toString()}`,
                { method: 'POST', scope: 'torrent' }
            );
            if (!response?.jobId || !this.isUuid(response.jobId)) {
                throw new MediaPlayerServiceError('source_search_invalid', 'MediaPlayer не вернул корректное задание поиска.');
            }
            return response;
        }

        async pollMovieSourceSearch(jobId, cursor = 0, tmdbId, mediaType = 'movie') {
            if (!this.isUuid(jobId)) {
                throw new MediaPlayerServiceError('source_search_not_found', 'Задание поиска устарело.');
            }
            const numericTmdbId = this.normalizePositiveInteger(tmdbId);
            if (!numericTmdbId) {
                throw new MediaPlayerServiceError('tmdb_id_missing', 'Для этого фильма не найден TMDB ID.');
            }
            const numericCursor = Number(cursor);
            const safeCursor = Number.isSafeInteger(numericCursor) && numericCursor >= 0 ? numericCursor : 0;
            return this.requestJson(
                `/api/catalog/${mediaType === 'tv' ? 'tv' : 'movie'}/${numericTmdbId}/sources/search/${encodeURIComponent(jobId)}?cursor=${safeCursor}`,
                { scope: 'torrent' }
            );
        }

        async cancelMovieSourceSearch(jobId, tmdbId, mediaType = 'movie') {
            if (!this.isUuid(jobId)) return false;
            const numericTmdbId = this.normalizePositiveInteger(tmdbId);
            if (!numericTmdbId) return false;
            await this.requestJson(
                `/api/catalog/${mediaType === 'tv' ? 'tv' : 'movie'}/${numericTmdbId}/sources/search/${encodeURIComponent(jobId)}`,
                { method: 'DELETE', scope: 'torrent' }
            );
            return true;
        }

        async searchMovieSourcesIncrementally(args = {}, options = {}) {
            const pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs))
                ? Math.max(0, Number(options.pollIntervalMs))
                : 350;
            const started = await this.startMovieSourceSearch(args);
            const jobId = started.jobId;
            const numericTmdbId = this.normalizePositiveInteger(args?.tmdbId);
            let cursor = 0;
            const allSources = [];
            options.onStart?.(started);

            try {
                while (true) {
                    const state = await this.pollMovieSourceSearch(jobId, cursor, numericTmdbId, args.mediaType);
                    if (!state || !['running', 'completed', 'failed', 'cancelled'].includes(state.status)) {
                        throw new MediaPlayerServiceError('source_search_invalid', 'MediaPlayer вернул некорректное состояние поиска.');
                    }
                    const batch = Array.isArray(state?.sources) ? state.sources : [];
                    allSources.push(...batch);
                    const snapshot = { ...state, sources: allSources };
                    options.onBatch?.(batch, snapshot);
                    cursor = Number.isSafeInteger(Number(state?.nextCursor))
                        ? Math.max(cursor, Number(state.nextCursor))
                        : cursor + batch.length;

                    const terminal = ['completed', 'failed', 'cancelled'].includes(state?.status)
                        && state?.hasMore !== true;
                    if (terminal) {
                        if (state.status === 'failed') {
                            throw new MediaPlayerServiceError('sources_unavailable', 'Индексеры MediaPlayer временно недоступны.');
                        }
                        if (state.status === 'cancelled') {
                            throw new MediaPlayerServiceError('source_search_cancelled', 'Поиск торрент-раздач отменён.');
                        }
                        return snapshot;
                    }
                    if (pollIntervalMs > 0) await this.delay(pollIntervalMs);
                }
            } catch (error) {
                await this.cancelMovieSourceSearch(jobId, numericTmdbId, args.mediaType).catch(() => undefined);
                throw error;
            }
        }

        addTorrentEpisodeParams(params, { mediaType, seasonNumber, episodeNumber }) {
            if (mediaType !== 'tv') return;
            if (Number.isSafeInteger(seasonNumber) && seasonNumber >= 0) params.set('seasonNumber', String(seasonNumber));
            if (Number.isSafeInteger(episodeNumber) && episodeNumber > 0) params.set('episodeNumber', String(episodeNumber));
        }

        async preparePlayback({ sourceId, tmdbId, title, year, mediaType = 'movie', seasonNumber, episodeNumber } = {}) {
            if (!this.isUuid(sourceId) || !this.normalizePositiveInteger(tmdbId)) {
                throw new MediaPlayerServiceError('source_id_invalid', 'Раздача устарела. Повторите поиск.');
            }
            const response = await this.requestJson('/api/playback/prepare', {
                method: 'POST', scope: 'playback', timeoutMs: this.sourceSearchTimeoutMs,
                body: { sourceId, tmdbId: Number(tmdbId), title, year, mediaType, seasonNumber, episodeNumber }
            });
            const files = (Array.isArray(response?.files) ? response.files : [])
                .filter(file => typeof file?.fileId === 'string' && file.fileId && typeof file.name === 'string')
                .map(file => this.normalizePlaybackFile(file));
            if (!files.length) throw new MediaPlayerServiceError('torrent_no_video', 'В раздаче не найдено видео. Выберите другую раздачу.');
            return { files, recommendedFileId: typeof response.recommendedFileId === 'string' ? response.recommendedFileId : null };
        }

        // Disc clips can carry their length and dubs from the disc's clip information; older
        // services send none of it, and anything malformed is dropped rather than shown.
        normalizePlaybackFile(file) {
            const language = value => (typeof value === 'string' && /^[a-z]{2,3}$/i.test(value) ? value.toLowerCase() : null);
            const duration = Number(file.durationSeconds);
            return {
                ...file,
                sizeBytes: Number(file.sizeBytes) || 0,
                path: typeof file.path === 'string' && file.path.trim() ? file.path.replaceAll('\\', '/') : null,
                durationSeconds: Number.isFinite(duration) && duration > 0 && duration <= 86_400 ? duration : null,
                audioTracks: (Array.isArray(file.audioTracks) ? file.audioTracks : [])
                    .filter(track => track && typeof track === 'object')
                    .map(track => ({ language: language(track.language),
                        codec: typeof track.codec === 'string' && track.codec.trim() ? track.codec.trim().toLowerCase() : null })),
                subtitleLanguages: (Array.isArray(file.subtitleLanguages) ? file.subtitleLanguages : []).map(language).filter(Boolean)
            };
        }

        async getPlaybackTracks(session, options = {}) {
            const tracksUrl = session.tracksUrl || (() => {
                const url = new URL(this.normalizeServiceUrl(session.hlsUrl));
                url.pathname = `/api/playback/sessions/${encodeURIComponent(session.sessionId)}/tracks`;
                return url.toString();
            })();
            const response = await this.requestAbsoluteJson(this.normalizeServiceUrl(tracksUrl), options);
            return { ...response,
                audio: (Array.isArray(response?.audio) ? response.audio : []).filter(track => Number.isSafeInteger(track.streamIndex)),
                subtitles: (Array.isArray(response?.subtitles) ? response.subtitles : []).map(track => ({ ...track,
                    url: track.url ? this.normalizeServiceUrl(track.url) : null })) };
        }

        async warmPlaybackSession(session) {
            const url = this.normalizeServiceUrl(session.hlsUrl);
            const response = await this.fetchWithTimeout(url, { method: 'GET' });
            if (response.body?.cancel) await response.body.cancel();
            return response.ok;
        }

        async createPlaybackSession({ sourceId, tmdbId, title, year, fileId, mediaType = 'movie', seasonNumber, episodeNumber, audioStreamIndex } = {}) {
            const numericTmdbId = this.normalizePositiveInteger(tmdbId);
            if (!this.isUuid(sourceId)) {
                throw new MediaPlayerServiceError('source_id_invalid', 'Раздача устарела. Повторите поиск.');
            }
            if (!numericTmdbId) {
                throw new MediaPlayerServiceError('tmdb_id_missing', 'Для этого фильма не найден TMDB ID.');
            }

            const body = {
                sourceId,
                mediaType: mediaType === 'tv' ? 'tv' : 'movie',
                tmdbId: numericTmdbId,
                clientCapabilities: this.getPlaybackCapabilities()
            };
            const cleanTitle = String(title || '').trim();
            if (cleanTitle) body.title = cleanTitle;
            const numericYear = this.normalizeOptionalInteger(year);
            if (numericYear) body.year = numericYear;
            if (typeof fileId === 'string' && fileId) body.fileId = fileId;
            if (mediaType === 'tv') {
                if (Number.isSafeInteger(seasonNumber) && seasonNumber >= 0) body.seasonNumber = seasonNumber;
                if (Number.isSafeInteger(episodeNumber) && episodeNumber > 0) body.episodeNumber = episodeNumber;
            }
            if (Number.isSafeInteger(audioStreamIndex) && audioStreamIndex >= 0) body.audioStreamIndex = audioStreamIndex;

            const response = await this.requestJson('/api/playback/sessions', {
                method: 'POST',
                body,
                scope: 'playback'
            });
            if (!response?.sessionId) {
                throw new MediaPlayerServiceError('playback_session_invalid', 'MediaPlayer не вернул playback-сессию.');
            }

            return this.normalizePlaybackSession(response);
        }

        /**
         * «Скачать на потом»: MediaPlayer starts the download with no playback session
         * (POST /api/downloads, capability downloads.start). Returns the download record.
         */
        async startDownload({ sourceId, tmdbId, title, year, fileId, mediaType = 'movie', seasonNumber, episodeNumber } = {}) {
            const numericTmdbId = this.normalizePositiveInteger(tmdbId);
            if (!this.isUuid(sourceId)) throw new MediaPlayerServiceError('source_id_invalid', 'Раздача устарела. Повторите поиск.');
            if (!numericTmdbId) throw new MediaPlayerServiceError('tmdb_id_missing', 'Для этого фильма не найден TMDB ID.');
            const body = { sourceId, mediaType: mediaType === 'tv' ? 'tv' : 'movie', tmdbId: numericTmdbId };
            const cleanTitle = String(title || '').trim();
            if (cleanTitle) body.title = cleanTitle.slice(0, 300);
            const numericYear = this.normalizeOptionalInteger(year);
            if (numericYear) body.year = numericYear;
            if (typeof fileId === 'string' && fileId) body.fileId = fileId;
            if (body.mediaType === 'tv') {
                if (Number.isSafeInteger(seasonNumber) && seasonNumber >= 0) body.seasonNumber = seasonNumber;
                if (Number.isSafeInteger(episodeNumber) && episodeNumber > 0) body.episodeNumber = episodeNumber;
            }
            const response = await this.requestJson('/api/downloads', { method: 'POST', body, scope: 'playback' });
            const download = this.normalizeDownload(response);
            if (!this.isUuid(download.id)) throw new MediaPlayerServiceError('download_invalid', 'MediaPlayer не вернул загрузку.');
            return download;
        }

        async getPlaybackProgress(progressUrl, options = {}) {
            const url = this.normalizeServiceUrl(progressUrl);
            const response = await this.requestAbsoluteJson(url, options);
            return response?.progress || response || null;
        }

        getPlaybackCapabilities() {
            const mediaSource = globalThis.MediaSource;
            if (!mediaSource || typeof mediaSource.isTypeSupported !== 'function') {
                return {
                    mp4H264Aac: true,
                    webmVp9Opus: true,
                    hlsH264: true,
                    hlsHevc: true,
                    hlsVp9: true,
                    hlsAv1: false
                };
            }
            const isSupported = codec => {
                try {
                    return Boolean(mediaSource.isTypeSupported(codec));
                } catch {
                    return false;
                }
            };
            return {
                mp4H264Aac: isSupported('video/mp4; codecs="avc1.42E01E,mp4a.40.2"'),
                webmVp9Opus: isSupported('video/webm; codecs="vp09.00.10.08,opus"'),
                hlsH264: isSupported('video/mp4; codecs="avc1.42E01E,mp4a.40.2"'),
                hlsHevc: isSupported('video/mp4; codecs="hvc1.1.6.L93.B0,mp4a.40.2"')
                    || isSupported('video/mp4; codecs="hev1.1.6.L93.B0,mp4a.40.2"'),
                hlsVp9: isSupported('video/mp4; codecs="vp09.00.10.08,mp4a.40.2"'),
                hlsAv1: isSupported('video/mp4; codecs="av01.0.12M.10,mp4a.40.2"')
                    || isSupported('video/mp4; codecs="av01.0.08M.08,mp4a.40.2"')
            };
        }

        async revokePlaybackSession(sessionId) {
            if (!this.isUuid(sessionId)) return false;
            await this.requestJson(`/api/playback/sessions/${encodeURIComponent(sessionId)}`, {
                method: 'DELETE',
                scope: 'playback'
            });
            return true;
        }

        // The hub reports the Suite's configured PORT; without it the default
        // loopback port remains the contract. An explicit baseUrl always wins.
        async resolveBaseUrl() {
            if (this.baseUrlResolved) return this.baseUrl;
            this.baseUrlResolved = true;
            try {
                const stored = await this.chromeApi?.storage?.local?.get?.([SERVICE_PORT_KEY]);
                const port = Number(stored?.[SERVICE_PORT_KEY]);
                if (Number.isInteger(port) && port >= 1 && port <= 65535) this.baseUrl = `http://127.0.0.1:${port}`;
            } catch {
                // Storage is unavailable in some test pages; keep the default.
            }
            return this.baseUrl;
        }

        async requestJson(path, options = {}) {
            const {
                method = 'GET',
                body,
                authenticated = true,
                scope = null,
                retryUnauthorized = true,
                timeoutMs = this.timeoutMs,
                signal
            } = options;

            if (!this.fetchImpl) {
                throw new MediaPlayerServiceError('fetch_unavailable', 'В этой странице недоступен сетевой клиент.');
            }
            await this.resolveBaseUrl();

            let token = authenticated ? await this.getDeviceToken() : null;
            const headers = { Accept: 'application/json' };
            if (body !== undefined) headers['Content-Type'] = 'application/json';
            if (token) headers.Authorization = `Bearer ${token}`;

            const response = await this.fetchWithTimeout(this.normalizeServiceUrl(path), {
                method,
                headers,
                body: body === undefined ? undefined : JSON.stringify(body),
                signal
            }, timeoutMs);

            if (response.status === 401 && authenticated && retryUnauthorized) {
                await this.clearDeviceToken();
                token = await this.getDeviceToken(true);
                headers.Authorization = `Bearer ${token}`;
                const retryResponse = await this.fetchWithTimeout(this.normalizeServiceUrl(path), {
                    method,
                    headers,
                    body: body === undefined ? undefined : JSON.stringify(body),
                    signal
                }, timeoutMs);
                return this.readJsonResponse(retryResponse, scope);
            }

            return this.readJsonResponse(response, scope);
        }

        async requestAbsoluteJson(url, options = {}) {
            if (!this.fetchImpl) {
                throw new MediaPlayerServiceError('fetch_unavailable', 'В этой странице недоступен сетевой клиент.');
            }
            const response = await this.fetchWithTimeout(url, {
                headers: { Accept: 'application/json' },
                signal: options.signal
            }, options.timeoutMs ?? this.timeoutMs);
            return this.readJsonResponse(response);
        }

        async readJsonResponse(response, scope = null) {
            let payload = null;
            try {
                payload = await response.json();
            } catch {
                // Error responses are allowed to omit JSON; the status still carries the failure.
            }

            if (!response.ok) {
                const code = payload?.error || (response.status === 401 ? 'unauthorized' : 'request_failed');
                const reason = typeof payload?.reason === 'string' ? payload.reason : '';
                const message = reason.startsWith('download_path_') && typeof payload?.message === 'string'
                    ? payload.message.slice(0, 1024)
                    : this.getErrorMessage(code, scope);
                const error = new MediaPlayerServiceError(code, message, response.status);
                if (reason) error.reason = reason;
                throw error;
            }
            return payload;
        }

        async fetchWithTimeout(url, options = {}, timeoutMs = this.timeoutMs) {
            const controller = new AbortController();
            const externalSignal = options.signal;
            const abortFromExternal = () => controller.abort();
            if (externalSignal?.aborted) {
                controller.abort();
            } else {
                externalSignal?.addEventListener('abort', abortFromExternal, { once: true });
            }
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const response = await this.fetchImpl(url, { ...options, signal: controller.signal });
                this.markServiceAvailable();
                return response;
            } catch (error) {
                if (externalSignal?.aborted) {
                    throw new MediaPlayerServiceError('request_aborted', 'Запрос к MediaPlayer отменён.');
                }
                if (error?.name === 'AbortError') {
                    this.markServiceUnavailable({ code: 'timeout' });
                    throw new MediaPlayerServiceError('timeout', 'MediaPlayer не ответил вовремя.');
                }
                this.markServiceUnavailable({ code: 'connection_failed' });
                throw new MediaPlayerServiceError('connection_failed', 'Не удалось подключиться к локальному MediaPlayer.');
            } finally {
                clearTimeout(timer);
                externalSignal?.removeEventListener('abort', abortFromExternal);
            }
        }

        async getDeviceToken(force = false) {
            if (!force) {
                const cachedToken = await this.readStoredToken();
                if (cachedToken) return cachedToken;
            }

            const response = await this.sendNativeMessage({ action: 'pair' });
            const token = typeof response?.accessToken === 'string' ? response.accessToken.trim() : '';
            if (!token) {
                throw new MediaPlayerServiceError('pairing_failed', 'Native Host не вернул device-токен.');
            }
            await this.writeStoredToken(token);
            return token;
        }

        async clearDeviceToken() {
            if (this.chromeApi?.storage?.local?.remove) {
                await new Promise(resolve => this.chromeApi.storage.local.remove(this.deviceTokenKey, resolve));
                return;
            }
            try {
                global.localStorage?.removeItem(this.deviceTokenKey);
            } catch { /* Storage can be unavailable in restricted extension contexts. */ }
        }

        async readStoredToken() {
            if (this.chromeApi?.storage?.local?.get) {
                const values = await new Promise((resolve, reject) => {
                    this.chromeApi.storage.local.get(this.deviceTokenKey, result => {
                        const runtimeError = this.chromeApi.runtime?.lastError;
                        if (runtimeError) reject(new MediaPlayerServiceError('storage_failed', runtimeError.message));
                        else resolve(result || {});
                    });
                });
                return typeof values?.[this.deviceTokenKey] === 'string'
                    ? values[this.deviceTokenKey].trim()
                    : '';
            }
            try {
                return String(global.localStorage?.getItem(this.deviceTokenKey) || '').trim();
            } catch {
                return '';
            }
        }

        async writeStoredToken(token) {
            if (this.chromeApi?.storage?.local?.set) {
                await new Promise((resolve, reject) => {
                    this.chromeApi.storage.local.set({ [this.deviceTokenKey]: token }, () => {
                        const runtimeError = this.chromeApi.runtime?.lastError;
                        if (runtimeError) reject(new MediaPlayerServiceError('storage_failed', runtimeError.message));
                        else resolve();
                    });
                });
                return;
            }
            try {
                global.localStorage?.setItem(this.deviceTokenKey, token);
            } catch { /* Storage can be unavailable in restricted extension contexts. */ }
        }

        sendNativeMessage(message, timeoutMs = this.nativeMessageTimeoutMs, { signal } = {}) {
            if (signal?.aborted) {
                return Promise.reject(new MediaPlayerServiceError('request_aborted', 'Запрос к MediaPlayer отменён.'));
            }
            if (!this.chromeApi?.runtime?.sendNativeMessage) {
                return Promise.reject(new MediaPlayerServiceError(
                    'native_host_unavailable',
                    'Native Host MediaPlayer не установлен или недоступен.'
                ));
            }

            return new Promise((resolve, reject) => {
                let settled = false;
                const timer = setTimeout(() => {
                    finish(reject, new MediaPlayerServiceError(
                        'native_host_timeout',
                        'Native Host MediaPlayer не ответил вовремя.'
                    ));
                }, timeoutMs);
                const finish = (callback, value) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    signal?.removeEventListener('abort', abort);
                    callback(value);
                };
                const abort = () => finish(reject, new MediaPlayerServiceError('request_aborted', 'Запрос к MediaPlayer отменён.'));
                signal?.addEventListener('abort', abort, { once: true });

                try {
                    this.chromeApi.runtime.sendNativeMessage(this.nativeHostName, message, response => {
                        const runtimeError = this.chromeApi.runtime.lastError;
                        if (runtimeError) {
                            finish(reject, new MediaPlayerServiceError(
                                'native_host_unavailable',
                                runtimeError.message
                            ));
                            return;
                        }
                        if (response?.error) {
                            const code = String(response.error);
                            finish(reject, new MediaPlayerServiceError(code, this.getErrorMessage(code)));
                            return;
                        }
                        finish(resolve, response || {});
                    });
                } catch (error) {
                    finish(reject, new MediaPlayerServiceError(
                        'native_host_unavailable',
                        error?.message || 'Native Host MediaPlayer недоступен.'
                    ));
                }
            });
        }

        normalizeServiceUrl(value) {
            if (typeof value !== 'string' || !value.trim()) {
                throw new MediaPlayerServiceError('service_url_missing', 'MediaPlayer не вернул ссылку на ресурс.');
            }
            const url = new URL(value, `${this.baseUrl}/`);
            const base = new URL(`${this.baseUrl}/`);
            if (url.origin !== base.origin) {
                throw new MediaPlayerServiceError('service_url_invalid', 'MediaPlayer вернул ссылку за пределы localhost.');
            }
            return url.toString();
        }

        normalizePlaybackSession(response) {
            if (!response?.sessionId || !this.isUuid(response.sessionId)) {
                throw new MediaPlayerServiceError('playback_session_invalid', 'MediaPlayer не вернул playback-сессию.');
            }
            return {
                ...response,
                downloadId: this.isUuid(response.downloadId) ? response.downloadId : null,
                streamUrl: this.normalizeServiceUrl(response.streamUrl),
                hlsUrl: this.normalizeServiceUrl(response.hlsUrl),
                progressUrl: this.normalizeServiceUrl(response.progressUrl)
            };
        }

        normalizeDownload(value) {
            const id = typeof value?.id === 'string' ? value.id : '';
            const file = value?.selectedFile && typeof value.selectedFile === 'object' ? value.selectedFile : null;
            return {
                id,
                mediaType: String(value?.mediaType || 'movie'),
                tmdbId: Number(value?.tmdbId) || null,
                title: String(value?.title || 'Без названия'),
                provider: String(value?.provider || 'MediaPlayer'),
                quality: value?.quality ? String(value.quality) : null,
                sizeBytes: Number(value?.sizeBytes) || 0,
                status: String(value?.status || 'error'),
                downloadedBytes: Number(value?.downloadedBytes) || 0,
                totalBytes: Number(value?.totalBytes) || 0,
                remainingBytes: Number(value?.remainingBytes) || 0,
                progress: Number(value?.progress) || 0,
                downloadSpeedBytesPerSecond: Number(value?.downloadSpeedBytesPerSecond) || 0,
                uploadSpeedBytesPerSecond: Number(value?.uploadSpeedBytesPerSecond) || 0,
                peers: Number(value?.peers) || 0,
                timeRemainingSeconds: Number.isFinite(Number(value?.timeRemainingSeconds))
                    ? Number(value.timeRemainingSeconds)
                    : null,
                playable: value?.playable === true,
                errorMessage: value?.errorMessage ? String(value.errorMessage) : null,
                createdAt: typeof value?.createdAt === 'string' ? value.createdAt : null,
                updatedAt: typeof value?.updatedAt === 'string' ? value.updatedAt : null,
                seasonNumber: Number.isSafeInteger(file?.seasonNumber) ? file.seasonNumber : (value?.seasonNumber ?? null),
                episodeNumber: Number.isSafeInteger(file?.episodeNumber) ? file.episodeNumber : (value?.episodeNumber ?? null),
                fileId: typeof file?.fileId === 'string' ? file.fileId : (value?.fileId ?? null),
                selectedFile: file,
                completedAt: typeof value?.completedAt === 'string' ? value.completedAt : null,
                // Last completion or playback: completed downloads are kept for the retention days after it.
                lastAccessedAt: typeof value?.lastAccessedAt === 'string' ? value.lastAccessedAt : null
            };
        }

        normalizePositiveInteger(value) {
            const number = Number(value);
            return Number.isSafeInteger(number) && number > 0 ? number : null;
        }

        normalizeOptionalInteger(value) {
            const number = Number(value);
            return Number.isSafeInteger(number) && number > 0 ? number : null;
        }

        normalizeRetentionDays(value) {
            const number = Number(value);
            return [0, 1, 3, 7, 14, 30].includes(number) ? number : null;
        }

        normalizeSettings(value) {
            const days = this.normalizeRetentionDays(value?.torrentRetentionDays);
            if (days === null) {
                throw new MediaPlayerServiceError(
                    'settings_invalid',
                    'MediaPlayer вернул некорректные настройки.'
                );
            }
            const options = Array.isArray(value?.options)
                ? value.options.map(option => this.normalizeRetentionDays(option)).filter(option => option !== null)
                : [0, 1, 3, 7, 14, 30];
            return {
                ...value,
                torrentRetentionDays: days,
                options: options.length ? options : [0, 1, 3, 7, 14, 30],
                storage: this.normalizeStorageSettings(value?.storage)
            };
        }

        normalizeStorageSettings(value) {
            const downloadPath = typeof value?.downloadPath === 'string' ? value.downloadPath.trim() : '';
            const defaultDownloadPath = typeof value?.defaultDownloadPath === 'string' ? value.defaultDownloadPath.trim() : '';
            // The downloads disk's size and free space (MediaPlayer 0.1.9+); absent from older services.
            const totalBytes = Number(value?.totalBytes);
            const freeBytes = Number(value?.freeBytes);
            const disk = Number.isSafeInteger(totalBytes) && totalBytes > 0 && Number.isSafeInteger(freeBytes) && freeBytes >= 0
                ? { totalBytes, freeBytes: Math.min(freeBytes, totalBytes) } : {};
            return {
                supported: value?.supported === true && Boolean(downloadPath) && Boolean(defaultDownloadPath),
                downloadPath,
                defaultDownloadPath,
                ...disk
            };
        }

        normalizeJackettIndexers(value) {
            const indexers = Array.isArray(value?.indexers)
                ? value.indexers
                    .filter(indexer => indexer && typeof indexer === 'object')
                    .map(indexer => ({
                        id: String(indexer.id || '').trim().toLowerCase(),
                        name: String(indexer.name || indexer.id || 'Индексер'),
                        description: String(indexer.description || ''),
                        site: String(indexer.site || ''),
                        language: String(indexer.language || ''),
                        type: String(indexer.type || ''),
                        categories: this.normalizeJackettCategories(indexer.categories),
                        enabled: indexer.enabled === true
                    }))
                    .filter(indexer => /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(indexer.id))
                : [];
            const enabledIds = Array.isArray(value?.enabledIds)
                ? value.enabledIds.map(id => String(id || '').trim().toLowerCase()).filter(Boolean)
                : indexers.filter(indexer => indexer.enabled).map(indexer => indexer.id);
            if (!indexers.length || !enabledIds.length) {
                throw new MediaPlayerServiceError(
                    'indexers_invalid',
                    'MediaPlayer вернул некорректный список индексеров.'
                );
            }
            return {
                indexers,
                enabledIds: [...new Set(enabledIds)]
            };
        }

        normalizeJackettIndexerCatalog(value) {
            const indexers = Array.isArray(value?.indexers)
                ? value.indexers
                    .filter(indexer => indexer && typeof indexer === 'object')
                    .map(indexer => ({
                        id: String(indexer.id || '').trim().toLowerCase(),
                        name: String(indexer.name || indexer.id || 'Индексер'),
                        description: String(indexer.description || ''),
                        site: String(indexer.site || ''),
                        language: String(indexer.language || ''),
                        type: String(indexer.type || ''),
                        categories: this.normalizeJackettCategories(indexer.categories)
                    }))
                    .filter(indexer => /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(indexer.id))
                : null;
            if (!indexers) {
                throw new MediaPlayerServiceError(
                    'available_indexers_invalid',
                    'MediaPlayer вернул некорректный каталог индексеров.'
                );
            }
            return indexers;
        }

        normalizeJackettIndexerId(indexerId) {
            const id = String(indexerId || '').trim().toLowerCase();
            if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(id)) {
                throw new MediaPlayerServiceError('invalid_indexer_selection', 'Выбран некорректный индексер.');
            }
            return id;
        }

        normalizeJackettCategories(value) {
            if (!Array.isArray(value)) return [];
            return [...new Set(value
                .map(category => String(category || '').trim().split('/')[0].trim().toLocaleLowerCase())
                .filter(Boolean)
                .map(category => typeof JACKETT_CATEGORY_ALIASES[category] === 'string'
                    ? JACKETT_CATEGORY_ALIASES[category]
                    : 'Other'))]
                .slice(0, 20);
        }

        normalizeJackettIndexerConfig(value) {
            const id = this.normalizeJackettIndexerId(value?.id);
            const fields = Array.isArray(value?.fields)
                ? value.fields
                    .filter(field => field && typeof field === 'object')
                    .map(field => ({
                        id: String(field.id || '').trim(),
                        name: String(field.name || field.id || 'Параметр'),
                        type: String(field.type || 'inputstring').trim().toLowerCase(),
                        value: field.value === null || typeof field.value === 'string'
                            || typeof field.value === 'boolean' || typeof field.value === 'number'
                            ? field.value
                            : null,
                        options: field.options && typeof field.options === 'object' && !Array.isArray(field.options)
                            ? Object.fromEntries(Object.entries(field.options).map(([key, option]) => [String(key), String(option ?? key)]))
                            : {},
                        pattern: field.pattern ? String(field.pattern) : '',
                        separator: field.separator ? String(field.separator) : '',
                        sensitive: field.sensitive === true,
                        hasValue: field.hasValue === true
                    }))
                    .filter(field => /^[a-z0-9][a-z0-9_.()-]{0,255}$/i.test(field.id))
                : [];
            return { id, fields };
        }

        normalizeSetupState(value) {
            const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
            const enabled = source.enabled === true;
            const requestedStatus = String(source.status || '').trim();
            const status = !enabled
                ? 'disabled'
                : SETUP_STATUSES.has(requestedStatus)
                    ? requestedStatus
                    : 'path_required';
            const checks = Array.isArray(source.checks)
                ? source.checks
                    .filter(check => check && typeof check === 'object')
                    .map(check => ({
                        id: String(check.id || check.name || 'check'),
                        label: String(check.label || check.name || check.id || 'Проверка'),
                        status: String(check.status || 'pending'),
                        message: check.message ? String(check.message) : ''
                    }))
                : [];
            return {
                enabled,
                status,
                installPath: String(source.installPath || '').trim(),
                version: source.version ? String(source.version) : '',
                verifiedAt: source.verifiedAt ? String(source.verifiedAt) : '',
                checks,
                errorCode: source.errorCode ? String(source.errorCode) : '',
                errorMessage: source.errorMessage ? String(source.errorMessage) : ''
            };
        }

        isUuid(value) {
            return typeof value === 'string'
                && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
        }

        getErrorMessage(code, scope = null) {
            const messages = {
                native_host_unavailable: 'Native Host MediaPlayer не установлен или не запущен.',
                pairing_unavailable: 'MediaPlayer ещё не готов к подключению расширения.',
                pairing_failed: 'Не удалось подключить расширение к MediaPlayer.',
                unknown_action: 'Установленный Native Host не поддерживает эту операцию. Обновите MediaPlayer.',
                mediaplayer_update_required: 'Обновите MediaPlayer Suite: установленная версия не поддерживает добавление индексеров.',
                folder_selection_cancelled: 'Выбор папки установки отменён.',
                folder_selection_failed: 'Не удалось открыть системный выбор папки установки MediaPlayer.',
                unauthorized: 'Расширение потеряло подключение к MediaPlayer.',
                forbidden: scope === 'playback'
                    ? 'MediaPlayer не разрешил запуск playback-сессии.'
                    : scope === 'torrent:control'
                        ? 'MediaPlayer не разрешил изменение настроек.'
                        : 'MediaPlayer не разрешил поиск раздач.',
                invalid_settings: 'Выберите допустимый срок хранения фильмов.',
                settings_invalid: 'MediaPlayer вернул некорректные настройки.',
                invalid_indexer_selection: 'Выберите хотя бы один настроенный индексер.',
                available_indexers_invalid: 'MediaPlayer вернул некорректный каталог индексеров.',
                indexer_config_invalid: 'MediaPlayer вернул некорректную конфигурацию индексера.',
                indexers_invalid: 'MediaPlayer вернул некорректный список индексеров.',
                indexers_unavailable: 'Не удалось получить список индексеров Jackett.',
                download_retention_in_progress: 'Этот файл сейчас удаляется. Повторите позже.',
                download_control_unavailable: 'Пауза или продолжение загрузки сейчас недоступны. Повторите позже.',
                torrent_not_configured: 'Торрент-провайдеры MediaPlayer ещё не настроены.',
                sources_unavailable: 'Индексеры MediaPlayer временно недоступны.',
                source_search_invalid: 'MediaPlayer не вернул корректное задание поиска.',
                source_search_not_found: 'Задание поиска устарело. Повторите поиск.',
                source_search_limit: 'Слишком много одновременных поисков раздач.',
                source_search_cancelled: 'Поиск торрент-раздач отменён.',
                source_not_found: 'Раздача устарела. Повторите поиск.',
                source_mismatch: 'Раздача не относится к выбранному фильму.',
                playback_asset_unavailable: 'Файл ещё не готов для просмотра.',
                engine_closed: 'Торрент-движок MediaPlayer остановлен.',
                connection_failed: 'Не удалось подключиться к локальному MediaPlayer.',
                timeout: 'MediaPlayer не ответил вовремя.',
                native_host_timeout: 'Native Host MediaPlayer не ответил вовремя.'
            };
            return messages[code] || 'MediaPlayer не смог выполнить операцию.';
        }

        delay(milliseconds) {
            return new Promise(resolve => setTimeout(resolve, milliseconds));
        }
    }

    MediaPlayerService.SETUP_STORAGE_KEY = SETUP_STORAGE_KEY;
    MediaPlayerService.SETUP_STATUSES = SETUP_STATUSES;
    global.MediaPlayerService = MediaPlayerService;
    global.MediaPlayerServiceError = MediaPlayerServiceError;
})(typeof window !== 'undefined' ? window : globalThis);
