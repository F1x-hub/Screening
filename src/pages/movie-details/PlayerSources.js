/**
 * Player sources on Movie Details: discovery and its cache, the source selector, dub
 * selector and buttons, switching sources, and loading parser and default sources.
 *
 * Strangler step: methods moved verbatim from movie-details.js and installed onto
 * MovieDetailsManager.prototype by installMovieDetailsPlayerSources(); they reach page state
 * and helpers through `this`. Uses the global `i18n` that I18n.js assigns to window.
 */
(function (global) {
'use strict';

// Module-scoped value of movie-details.js, handed over through the installer's getter.
let MEDIA_PLAYER_TORRENT_SOURCE = null; // a value, copied from the getter by the installer

// How long verifyFrameSiteReachable waits before leaving a slow site to its frame.
const FRAME_SITE_CHECK_MS = 10000;

// «Кинозал»: what each source said about its picture, kept per title (probeSourceQualities).
const SOURCE_PROBE_CACHE_KEY = 'movieExtension.sourceProbeV1';
const SOURCE_PROBE_TTL_MS = 6 * 60 * 60 * 1000;

class MovieDetailsPlayerSourcesMethods {
    // Video Player Methods
    getCachedSources(movieId, mediaType = null) {
        try {
            const data = localStorage.getItem(`movie_sources_${movieId}`);
            if (!data) return null;
            const cached = JSON.parse(data);
            const requestedType = mediaType ? String(mediaType).toLowerCase().replace(/_/g, '-') : null;
            const cachedType = cached.mediaType ? String(cached.mediaType).toLowerCase().replace(/_/g, '-') : null;
            if (requestedType && (!cachedType || cachedType !== requestedType)) {
                console.info('[KinogoSearchTrace] Ignoring source cache with incompatible media type', {
                    movieId,
                    requestedMediaType: requestedType,
                    cachedMediaType: cachedType,
                    cacheHasMediaType: Boolean(cachedType)
                });
                return null;
            }
            const defaultTtl = 15 * 60 * 1000; // 15 minutes aligned with balancer token lifespan
            const ttl = typeof cached.ttl === 'number' ? cached.ttl : defaultTtl;
            if (Date.now() - cached.timestamp > ttl) {
                localStorage.removeItem(`movie_sources_${movieId}`);
                return null;
            }
            return this.normalizeVideoSources(cached.sources || []);
        } catch { return null; }
    }

    async preloadSources(movie) {
        if (!movie) return;
        const requestedMediaType = movie.type || (movie.isSeries ? 'tv-series' : 'movie');
        const cached = this.getCachedSources(movie.kinopoiskId, requestedMediaType);
        if (cached) { 
            this.currentSources = cached; 
            return; 
        }
        
        try {
            const movieType = requestedMediaType;
            console.log('[KinogoSearchTrace] preloadSources searchAll dispatch', {
                title: movie.name,
                year: movie.year || null,
                requestedMediaType: movieType,
                cacheKeyIncludesMediaType: true
            });
            const allSources = [];
            const pendingSourceTasks = [];
            const searchStartedAt = typeof performance !== 'undefined' ? performance.now() : 0;
            const collectSources = async (result, parser) => {
                if (!parser || parser.getPlayerType() === 'custom') return;
                if (!(parser.supportsMedia?.(movie, movieType) ?? (!movieType || parser.supportsType(movieType)))) return;
                try {
                    const sources = await parser.cachedVideoSources(result);
                    if (!sources?.length) return;
                    sources.forEach(s => s.parserId = s.parserId || result.parserId);
                    allSources.push(...sources);

                    // Make the first usable partial result available to an
                    // immediate Watch click while keeping final ordering and
                    // cache persistence below unchanged.
                    if (this.selectedMovie?.kinopoiskId === movie.kinopoiskId) {
                        this.currentSources = this.normalizeVideoSources([
                            ...(this.currentSources || []),
                            ...sources
                        ]);
                    }
                } catch (e) {
                    console.warn(`[Player] ${parser.name} source discovery failed:`, e);
                }
            };
            await this.parserRegistry.searchAll(movie.name || movie.alternativeName, movie.year, {
                mediaType: movieType,
                movie,
                kinopoiskId: movie.kinopoiskId,
                tmdbId: movie.tmdbId || null,
                seasonNumber: this.playbackController?.getSelection?.()?.seasonNumber ?? null,
                fallbackTitle: movie.alternativeName,
                altName: movie.alternativeName || null,
                onResult: (result, parser) => {
                    this.noteSourceSearchTime?.(movie, parser?.id, searchStartedAt);
                    pendingSourceTasks.push(collectSources(result, parser));
                }
            });
            await Promise.allSettled(pendingSourceTasks);
            const normalizedSources = this.normalizeVideoSources(allSources);
            if (normalizedSources.length > 0) {
                this.saveSourcesToCache(movie.kinopoiskId, normalizedSources, movieType);
                if (this.selectedMovie?.kinopoiskId === movie.kinopoiskId) {
                    this.currentSources = normalizedSources;
                }
            }
        } catch (e) { console.warn('[Player] Source discovery failed:', e); }
    }

    /**
     * Start source extraction as parser results arrive, but release the watch
     * path only when the highest-priority settled parser with usable sources
     * is known. This keeps provider priority deterministic without waiting for
     * unrelated slow parsers to finish their searches. After
     * `priorityDeadlineMs` a still-pending higher-priority parser no longer
     * blocks the watch path: the best already-ready parser is released instead.
     */
    startProgressiveSourceDiscovery(movie, { priorityDeadlineMs = 6000 } = {}) {
        const movieType = movie?.type || (movie?.isSeries ? 'tv-series' : 'movie');
        const parsers = (this.parserRegistry?.getAll?.() || [])
            .filter(parser => parser?.getPlayerType?.() !== 'custom')
            .filter(parser => parser.supportsMedia?.(movie, movieType) ?? (!movieType || parser.supportsType?.(movieType)));
        const states = new Map(parsers.map(parser => [parser.id, {
            parser,
            searchSettled: false,
            sourceSettled: true,
            sources: []
        }]));
        const selectedParserId = this.activeSourceValue?.startsWith('parser:')
            ? this.activeSourceValue.slice(7) : null;
        const policy = typeof window !== 'undefined' ? window.WatchSourcePolicy : null;
        const rankOptions = typeof this.getWatchRankOptions === 'function' ? this.getWatchRankOptions() : {};
        const orderedParsers = policy?.orderProviders
            ? policy.orderProviders(parsers, rankOptions)
            : parsers;
        const releaseOrder = [...orderedParsers].sort((a, b) =>
            Number(b.id === selectedParserId) - Number(a.id === selectedParserId));
        const allSources = [];
        const sourceTasks = [];
        let firstResolved = false;
        let priorityDeadlinePassed = false;
        let priorityDeadlineTimer = null;
        let resolveFirstSources;
        const firstSources = new Promise(resolve => {
            resolveFirstSources = resolve;
        });
        const releaseFirstSources = (sources) => {
            firstResolved = true;
            if (priorityDeadlineTimer !== null) clearTimeout(priorityDeadlineTimer);
            priorityDeadlineTimer = null;
            resolveFirstSources(sources);
        };

        const resolveFirstIfReady = () => {
            if (firstResolved) return;
            for (const parser of releaseOrder) {
                const state = states.get(parser.id);
                if (!state.searchSettled || !state.sourceSettled) {
                    // A slow mirror must not hold the watch path indefinitely.
                    if (!priorityDeadlinePassed) return;
                    continue;
                }
                if (state.sources.length > 0) {
                    releaseFirstSources(this.normalizeVideoSources(state.sources));
                    return;
                }
            }
            if (parsers.every(stateParser => {
                const state = states.get(stateParser.id);
                return state.searchSettled && state.sourceSettled;
            })) {
                releaseFirstSources([]);
            }
        };
        if (typeof setTimeout === 'function' && priorityDeadlineMs > 0) {
            priorityDeadlineTimer = setTimeout(() => {
                priorityDeadlineTimer = null;
                priorityDeadlinePassed = true;
                resolveFirstIfReady();
            }, priorityDeadlineMs);
        }

        const collectSources = async (result, parser) => {
            const state = states.get(parser.id);
            if (!state) return;
            state.sourceSettled = false;
            try {
                const sources = await parser.cachedVideoSources(result);
                const normalized = Array.isArray(sources) ? sources : [];
                normalized.forEach(source => {
                    source.parserId = source.parserId || result.parserId || parser.id;
                });
                state.sources = normalized;
                allSources.push(...normalized);
            } catch (error) {
                console.warn(`[Player] ${parser.name} source discovery failed:`, error);
                state.sources = [];
            } finally {
                state.sourceSettled = true;
                resolveFirstIfReady();
            }
        };

        const searchStartedAt = typeof performance !== 'undefined' ? performance.now() : 0;
        const searchPromise = this.parserRegistry.searchAll(movie.name || movie.alternativeName, movie.year, {
            mediaType: movieType,
            movie,
            parsers,
            kinopoiskId: movie.kinopoiskId,
            tmdbId: movie.tmdbId || null,
            seasonNumber: this.playbackController?.getSelection?.()?.seasonNumber ?? null,
            fallbackTitle: movie.alternativeName,
            altName: movie.alternativeName || null,
            onResult: (result, parser) => {
                const state = states.get(parser.id);
                if (!state) return;
                this.noteSourceSearchTime?.(movie, parser.id, searchStartedAt);
                state.sourceSettled = false;
                const sourceTask = collectSources(result, parser);
                sourceTasks.push(sourceTask);
            },
            onSettled: (result, parser) => {
                const state = states.get(parser.id);
                if (!state) return;
                state.searchSettled = true;
                if (!result) state.sourceSettled = true;
                resolveFirstIfReady();
            }
        }).catch(error => {
            console.warn('[Player] Progressive source search failed:', error);
            states.forEach(state => {
                state.searchSettled = true;
                state.sourceSettled = true;
            });
            resolveFirstIfReady();
            return [];
        });

        const finalize = searchPromise.then(async () => {
            await Promise.allSettled(sourceTasks);
            const normalizedSources = this.normalizeVideoSources(allSources);
            if (normalizedSources.length > 0) {
                this.saveSourcesToCache(movie.kinopoiskId, normalizedSources, movieType);
                if (this.selectedMovie?.kinopoiskId === movie.kinopoiskId) {
                    this.currentSources = normalizedSources;
                    this.populateSourceSelector();
                }
            }
            return normalizedSources;
        });

        resolveFirstIfReady();
        return { firstSources, finalize };
    }

    /**
     * Source lists expire after minutes but were only removed when the same
     * movie was opened again, so every visited title left a key behind. Drop
     * expired or unreadable entries and keep at most `maxEntries` newest ones.
     */
    pruneSourceCache({ maxEntries = 30, now = Date.now() } = {}) {
        try {
            const prefix = 'movie_sources_';
            const live = [];
            for (let index = localStorage.length - 1; index >= 0; index -= 1) {
                const key = localStorage.key(index);
                if (!key?.startsWith(prefix)) continue;
                let cached = null;
                try { cached = JSON.parse(localStorage.getItem(key)); } catch { /* unreadable */ }
                const timestamp = Number(cached?.timestamp);
                const ttl = typeof cached?.ttl === 'number' ? cached.ttl : 15 * 60 * 1000;
                if (!Number.isFinite(timestamp) || now - timestamp > ttl) {
                    localStorage.removeItem(key);
                } else {
                    live.push({ key, timestamp });
                }
            }
            live.sort((left, right) => right.timestamp - left.timestamp)
                .slice(maxEntries)
                .forEach(({ key }) => localStorage.removeItem(key));
        } catch { /* storage unavailable */ }
    }

    saveSourcesToCache(movieId, sources, mediaType = null) {
        try {
            const hasShortLivedTokens = Array.isArray(sources) && sources.some(s => {
                const u = s?.url || '';
                return u.includes('cinemar.cc') || u.includes('stravers.live') || u.includes('allarknow.online') || u.includes('stloadi.live');
            });
            const ttl = hasShortLivedTokens ? (5 * 60 * 1000) : (15 * 60 * 1000);
            this.pruneSourceCache();
            localStorage.setItem(`movie_sources_${movieId}`, JSON.stringify({
                timestamp: Date.now(),
                ttl,
                mediaType: mediaType || null,
                sources
            }));
        } catch { /* Ignore */ }
    }

    /**
     * Dynamically populate the source buttons from ParserRegistry + fetched sources.
     */
    normalizeVideoSources(sources = []) {
        const sourceList = Array.isArray(sources) ? sources : [];
        const priorityIds = this.parserRegistry?.getIds?.() || [];
        const priorityByParser = new Map(priorityIds.map((id, index) => [id, index]));
        const fallbackPriority = priorityIds.length;

        const sorted = sourceList
            .filter(source => source?.url)
            .map((source, index) => ({
                source: { ...source, url: String(source.url).trim() },
                index
            }))
            .filter(({ source }) => {
                const parser = source.parserId ? this.parserRegistry?.get?.(source.parserId) : null;
                return !parser || typeof parser.supportsSourceType !== 'function' || parser.supportsSourceType(source);
            })
            .sort((left, right) => {
                const leftParserId = left.source.parserId || '';
                const rightParserId = right.source.parserId || '';
                const priorityDifference = (priorityByParser.get(leftParserId) ?? fallbackPriority)
                    - (priorityByParser.get(rightParserId) ?? fallbackPriority);
                if (priorityDifference !== 0) return priorityDifference;
                if (leftParserId !== rightParserId) return leftParserId < rightParserId ? -1 : 1;
                return left.index - right.index;
            });

        const seenUrls = new Set();
        return sorted.reduce((uniqueSources, { source }) => {
            if (seenUrls.has(source.url)) return uniqueSources;
            seenUrls.add(source.url);
            uniqueSources.push(source);
            return uniqueSources;
        }, []);
    }

    formatSourceLabel(source, index) {
        const parserName = source.parserId ? this.parserRegistry.get(source.parserId)?.name : null;
        const label = String(source.name || `Источник ${index + 1}`).trim();
        if (!parserName || label.toLocaleLowerCase().includes(parserName.toLocaleLowerCase())) {
            return label;
        }
        return `${parserName}: ${label}`;
    }

    /**
     * Searches every source for the current title in the background and keeps a
     * per-source verdict, so the rail only offers sources that really have the
     * film. Uses the same search options as playback, so starting a source then
     * reuses the cached result instead of searching again.
     */
    probeSourceAvailability(movieId = this.selectedMovie?.kinopoiskId) {
        const key = String(movieId || '');
        if (!key || !this.selectedMovie || !this.parserRegistry) return Promise.resolve();
        if (this.sourceProbeMovieId === key && this.sourceProbePromise) return this.sourceProbePromise;
        const PROBE_TIMEOUT_MS = 20000;
        const movie = this.selectedMovie;
        this.sourceProbeMovieId = key;
        this.sourceProbeDone = false;
        this.sourceAvailability = new Map();
        const name = movie.name || movie.alternativeName;
        const altName = movie.alternativeName || null;
        const requestedMediaType = movie.type || (movie.isSeries ? 'tv-series' : null);
        const selection = this.playbackController?.getSelection?.();
        const isCurrent = () => String(this.selectedMovie?.kinopoiskId) === key && this.sourceProbeMovieId === key;
        let repaintQueued = false;
        const repaint = () => {
            if (repaintQueued) return;
            repaintQueued = true;
            setTimeout(() => {
                repaintQueued = false;
                if (isCurrent()) this.populateSourceSelector();
            }, 50);
        };

        const probeOne = async (parser) => {
            let result = null;
            if (parser.searchBestMatch) {
                result = await parser.searchBestMatch(name, altName, movie.year, { mediaType: requestedMediaType });
            } else {
                const titles = [...new Set([name, altName].map(value => (typeof value === 'string' ? value.trim() : '')).filter(Boolean))];
                // Both titles are asked at once; the first one's answer still wins.
                const searches = titles.map(title => Promise.resolve(parser.cachedSearch(title, movie.year, {
                    mediaType: requestedMediaType,
                    kinopoiskId: movie.kinopoiskId,
                    tmdbId: movie.tmdbId || null,
                    seasonNumber: selection?.seasonNumber ?? null,
                    altName
                })));
                searches.forEach(search => search.catch(() => {}));
                for (const search of searches) {
                    result = await search;
                    if (result) break;
                }
            }
            if (result && typeof parser.isSearchResultCompatible === 'function' && !parser.isSearchResultCompatible(result, movie.type)) result = null;
            return Boolean(result);
        };

        const ids = [...this.getParserSelectorIds(movie.type)];
        // Searches that threw or ran out of time: when every one did, the network (not
        // the catalogue) is the likely cause, and the empty screen says so.
        let failedProbes = 0;
        this.sourceProbeAllFailed = false;
        this.sourceProbePromise = Promise.allSettled(ids.map(async id => {
            const parser = this.parserRegistry.get(id);
            if (!parser) return;
            let found;
            try {
                found = await Promise.race([
                    probeOne(parser),
                    new Promise(resolve => setTimeout(() => resolve(null), PROBE_TIMEOUT_MS))
                ]);
            } catch { found = null; }
            if (found === null) failedProbes += 1;
            found = found === true;
            if (!isCurrent()) return;
            this.sourceAvailability.set(id, found ? 'found' : parser.id === 'hdrezka' && parser.accessRequired ? 'access-required' : 'missing');
            repaint();
        })).then(() => {
            if (!isCurrent()) return;
            this.sourceProbeAllFailed = ids.length > 0 && failedProbes >= ids.length;
            this.sourceProbeDone = true;
            repaint();
        });
        return this.sourceProbePromise;
    }

    /** A parser button is offered only once its source confirmed the title (or it is playing). */
    isParserSourceOffered(parserId) {
        if (this.activeSourceValue === `parser:${parserId}`) return true;
        return this.sourceAvailability?.get(parserId) === 'found';
    }

    getParserSelectorIds(movieType = this.selectedMovie?.type) {
        return new Set(
            this.parserRegistry.getAll()
                .filter(parser => parser.supportsMedia?.(this.selectedMovie, movieType) ?? (!movieType || parser.supportsType(movieType)))
                .map(parser => parser.id)
        );
    }

    async refreshMediaPlayerReadiness() {
        const requestId = ++this.mediaPlayerReadinessRequestId;
        const chromeApi = typeof chrome !== 'undefined' ? chrome : null;
        const setupKey = this.mediaPlayerService?.constructor?.SETUP_STORAGE_KEY || 'mediaplayer_setup_v1';
        if (!this.mediaPlayerService || !chromeApi?.storage?.local?.get) {
            this.mediaPlayerReady = false;
            this.mediaPlayerSetupState = { enabled: false, status: 'disabled', installPath: '' };
            return false;
        }

        let values;
        try {
            values = await new Promise((resolve, reject) => {
                chromeApi.storage.local.get(['mediaPlayerEnabled', setupKey], result => {
                    const runtimeError = chromeApi.runtime?.lastError;
                    if (runtimeError) reject(runtimeError);
                    else resolve(result || {});
                });
            });
        } catch {
            if (requestId !== this.mediaPlayerReadinessRequestId) return false;
            this.mediaPlayerReady = false;
            return false;
        }

        if (requestId !== this.mediaPlayerReadinessRequestId) return false;
        const enabled = values.mediaPlayerEnabled === true;
        const storedSetup = this.mediaPlayerService.normalizeSetupState(
            { ...(values[setupKey] || {}), enabled }
        );
        this.mediaPlayerSetupState = storedSetup;
        if (!enabled || storedSetup.status !== 'ready') {
            this.mediaPlayerReady = false;
            if (this.activeSourceValue === MEDIA_PLAYER_TORRENT_SOURCE) {
                this.activeSourceValue = '';
                this.elements?.torrentSourcePanel?.setAttribute('hidden', '');
            }
            return false;
        }

        try {
            const runtimeSetup = await this.mediaPlayerService.getRuntimeReadiness();
            if (requestId !== this.mediaPlayerReadinessRequestId) return false;
            this.mediaPlayerSetupState = runtimeSetup;
            this.mediaPlayerReady = runtimeSetup?.enabled === true && runtimeSetup?.status === 'ready';
        } catch {
            if (requestId !== this.mediaPlayerReadinessRequestId) return false;
            this.mediaPlayerReady = false;
        }
        // The hero's «Скачать» appears once MediaPlayer is ready.
        this.syncHeroDownloadButton?.();
        return this.mediaPlayerReady;
    }

    shouldDisplaySourceButton(source, parserSelectorIds) {
        return !parserSelectorIds.has(source?.parserId);
    }

    isTorrentMovie(movie = this.selectedMovie) {
        if (!movie) return false;

        // Keep torrent eligibility aligned with the playback classifier. Movie
        // DTOs may contain empty seasons arrays; their presence alone must not
        // hide the torrent source from an otherwise valid film.
        if (typeof isSeriesMedia === 'function') return !isSeriesMedia(movie);

        const type = String(movie.type || '').toLowerCase().replace(/_/g, '-');
        const mediaType = String(movie.mediaType || '').toLowerCase().replace(/_/g, '-');
        const seriesTypes = new Set(['tv', 'tv-series', 'tv-show', 'series', 'mini-series', 'animated-series']);
        const hasSeasons = (Array.isArray(movie.seasons) && movie.seasons.length > 0)
            || (Array.isArray(movie.seasonsInfo) && movie.seasonsInfo.length > 0);
        return !movie.isSeries
            && !seriesTypes.has(type)
            && !seriesTypes.has(mediaType)
            && !hasSeasons
            && !(Number(movie.totalSeasons) > 0)
            && movie.first_air_date === undefined;
    }

    getMediaPlayerTmdbId(movie = this.selectedMovie) {
        const value = movie?.tmdbId ?? movie?.identity?.tmdbId ?? movie?.externalId?.tmdb ?? movie?.externalIds?.tmdb;
        const numericId = Number(value);
        return Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;
    }

    isTorrentAvailable(movie = this.selectedMovie) {
        if (this.isTorrentMovie(movie)) return true;
        const television = this.mediaPlayerService?.capabilities?.torrents?.television;
        return Boolean(movie && television?.supported === true && television.status === 'ready');
    }

    populateSourceSelector() {
        this.watchEntryController?.beforeRebuild();
        const container = this.elements.sourceButtonsContainer;
        let savedValue = this.activeSourceValue;
        if (!savedValue && container) {
            savedValue = container.querySelector('.source-btn.active')?.getAttribute('data-value');
        }
        if (!container) return;

        this.currentSources = this.normalizeVideoSources(this.currentSources);

        // Reconcile buttons and HDRezka access controls in-place keyed by data-value
        // so background discovery callbacks never detach a button mid-click.
        const existingButtons = new Map();
        container.querySelectorAll('.source-btn').forEach(btn => {
            const val = btn.getAttribute('data-value');
            if (val && !existingButtons.has(val)) existingButtons.set(val, btn);
        });
        const existingHdrezkaActions = container.querySelector('.hdrezka-access-actions');
        const existingNote = container.querySelector('.source-rail-note');

        const desiredNodes = [];
        const upsertButton = (value, label, ariaLabel = null) => {
            let btn = existingButtons.get(value);
            if (btn) {
                existingButtons.delete(value);
                if (btn.firstChild?.nodeType === 3) {
                    if (btn.firstChild.textContent !== label) btn.firstChild.textContent = label;
                } else {
                    btn.insertBefore(document.createTextNode(label), btn.firstChild);
                }
            } else {
                btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'source-btn';
                btn.setAttribute('data-value', value);
                btn.setAttribute('aria-pressed', 'false');
                btn.textContent = label;
            }
            if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
            else btn.removeAttribute('aria-label');
            desiredNodes.push(btn);
            return btn;
        };

        // Non-iframe parsers need one canonical parser button so source.type is
        // resolved by renderPlayer instead of sending a direct-video URL to an iframe.
        const movieType = this.selectedMovie?.type;
        const parserSelectorIds = this.getParserSelectorIds(movieType);
        // Best source first for this kind of title (film, series, anime), as «Смотреть» ranks them.
        const rankOptions = typeof this.getWatchRankOptions === 'function' ? this.getWatchRankOptions() : {};
        const orderedParsers = window.WatchSourcePolicy?.orderProviders
            ? window.WatchSourcePolicy.orderProviders(this.parserRegistry.getAll(), rankOptions)
            : this.parserRegistry.getAll();
        orderedParsers.forEach(parser => {
            if (parserSelectorIds.has(parser.id) && this.isParserSourceOffered(parser.id)) {
                upsertButton(`parser:${parser.id}`, parser.name);
            }
        });

        // MediaPlayer is a local backend source, not an iframe parser. Keep it
        // in the same provider rail while opening a dedicated torrent picker.
        if (this.mediaPlayerReady && this.isTorrentAvailable() && !this.proPlayerEnabled) {
            upsertButton(MEDIA_PLAYER_TORRENT_SOURCE, 'Торрент', 'Торрент-раздачи через MediaPlayer');
        }

        // Add URL buttons only for parsers without a canonical parser button.
        // Ex-FS, for example, can expose video or iframe sources and must not appear twice.
        if (this.currentSources && this.currentSources.length > 0) {
            this.currentSources.forEach((source, index) => {
                if (!this.shouldDisplaySourceButton(source, parserSelectorIds)) return;
                upsertButton(source.url, this.formatSourceLabel(source, index));
            });
        }

        const hasSourceButton = desiredNodes.length > 0;

        // Access is an action, not a claim that the provider has this film.
        const hdrezka = this.parserRegistry?.get?.('hdrezka');
        const showHdrezkaAccess = Boolean(hdrezka?.accessRequired && hdrezka.supportsMedia(this.selectedMovie, this.selectedMovie?.type));
        if (showHdrezkaAccess) {
            const movieId = String(this.selectedMovie?.kinopoiskId || '');
            const searchQuery = this.selectedMovie?.name || this.selectedMovie?.alternativeName || '';
            const expectedHref = `https://hdrezka.co/search/?do=search&subaction=search&q=${encodeURIComponent(searchQuery)}`;
            if (existingHdrezkaActions && existingHdrezkaActions.dataset.movieId === movieId) {
                const accessLink = existingHdrezkaActions.querySelector('a');
                if (accessLink && accessLink.href !== expectedHref) accessLink.href = expectedHref;
                desiredNodes.push(existingHdrezkaActions);
            } else {
                const access = document.createElement('a');
                access.className = 'btn btn-secondary';
                access.href = expectedHref;
                access.target = '_blank'; access.rel = 'noopener noreferrer';
                access.textContent = 'Открыть HDRezka';
                access.title = 'Откройте сайт и оставьте вкладку открытой, затем повторите поиск здесь';
                access.addEventListener('click', event => {
                    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !hdrezka.service?.openSite) return;
                    event.preventDefault();
                    const currentMovieId = String(this.selectedMovie?.kinopoiskId);
                    void hdrezka.service.openSite(this.selectedMovie.name || this.selectedMovie.alternativeName || '').catch(() => {
                        if (!access.isConnected || String(this.selectedMovie?.kinopoiskId) !== currentMovieId) return;
                        access.title = 'Не удалось открыть сайт. Попробуйте ещё раз.';
                        access.textContent = 'Повторить открытие HDRezka';
                    });
                });
                const retry = document.createElement('button');
                retry.type = 'button'; retry.className = 'btn btn-secondary';
                retry.textContent = 'Повторить поиск HDRezka';
                retry.addEventListener('click', () => { void this.retryHdrezkaSource(); });
                const actions = document.createElement('div');
                actions.className = 'hdrezka-access-actions';
                actions.dataset.movieId = movieId;
                actions.append(access, retry);
                desiredNodes.push(actions);
            }
        }

        // While sources are being checked, or when none has the title, say so instead of an empty rail.
        if (!hasSourceButton) {
            const noteText = showHdrezkaAccess
                ? 'Для HDRezka откройте сайт и оставьте вкладку открытой.' : this.sourceProbeDone
                ? 'Фильм не найден в источниках'
                : 'Ищем фильм в источниках…';
            const note = existingNote || document.createElement('span');
            if (!existingNote) {
                note.className = 'source-rail-note';
                note.setAttribute('role', 'status');
            }
            if (note.textContent !== noteText) note.textContent = noteText;
            desiredNodes.push(note);
        }

        const desiredSet = new Set(desiredNodes);
        [...container.children].forEach(child => {
            if (!desiredSet.has(child)) child.remove();
        });
        desiredNodes.forEach((node, index) => {
            const current = container.children[index];
            if (current !== node) {
                container.insertBefore(node, current || null);
            }
        });

        const hasSavedValue = savedValue && [...container.querySelectorAll('.source-btn')].some(button => button.dataset.value === savedValue);
        if (hasSavedValue) {
            this.updateActiveSourceButton(savedValue);
        } else {
            container.querySelectorAll('.source-btn.active').forEach(btn => {
                btn.classList.remove('active');
                btn.setAttribute('aria-pressed', 'false');
            });
        }
        this.refreshSourceButtonStates();
        void this.probeSourceQualities();
        this.syncWatchEntry?.();
    }

    /**
     * Show the dub selector for the mounted provider player. Parsers publish
     * `__providerDubState` on the video container after rendering (AnimeGo);
     * the selector stays hidden for providers without a host-side dub choice.
     * @param {string|null} providerId - Provider that just mounted, or null to hide
     */
    refreshProviderDubSelector(providerId = null) {
        this.bindProviderDubStateListener();
        const doc = typeof document !== 'undefined' ? document : null;
        const control = doc?.getElementById?.('sourceDubControl');
        const select = doc?.getElementById?.('sourceDubSelect');
        if (!control || !select) return;

        const state = providerId ? this.elements?.videoContainer?.__providerDubState : null;
        const translations = state?.providerId === providerId ? state.translations || [] : [];
        if (state?.controlsLocation === 'settings' || translations.length < 2) {
            control.hidden = true;
            select.replaceChildren();
            return;
        }

        select.replaceChildren(...translations.map(translation => {
            const option = doc.createElement('option');
            option.value = translation.id;
            option.textContent = translation.name;
            option.selected = translation.id === state.activeTranslationId;
            return option;
        }));
        if (!select.dataset.dubBound) {
            select.dataset.dubBound = 'true';
            select.addEventListener('change', () => {
                void this.onProviderDubChange(select.value);
            });
        }
        control.hidden = false;
    }

    async retryHdrezkaSource() {
        const movie = this.selectedMovie;
        const parser = this.parserRegistry?.get('hdrezka');
        if (!movie || !parser) return;
        const request = this.hdrezkaRetryGeneration = (this.hdrezkaRetryGeneration || 0) + 1;
        const resumePlayback = this.activeSourceValue === 'parser:hdrezka';
        const sourceRequestId = this.sourceSwitchRequestId;
        parser.clearCache();
        const id = String(movie.kinopoiskId);
        let found = false;
        for (const title of [...new Set([movie.name, movie.alternativeName].filter(Boolean))]) {
            const result = await parser.cachedSearch(title, movie.year, { mediaType: movie.type, altName: movie.alternativeName || null });
            if (String(this.selectedMovie?.kinopoiskId) !== id || request !== this.hdrezkaRetryGeneration) return;
            if (result) {
                try { found = Boolean((await parser.cachedVideoSources(result))?.length); }
                catch { found = false; }
                break;
            }
            if (found || parser.accessRequired) break;
        }
        if (String(this.selectedMovie?.kinopoiskId) !== id || request !== this.hdrezkaRetryGeneration) return;
        this.sourceAvailability?.set('hdrezka', found ? 'found' : parser.accessRequired ? 'access-required' : 'missing');
        if (found || parser.accessRequired) this.unavailableProviderIds?.delete?.('hdrezka');
        this.populateSourceSelector();
        if (found && resumePlayback && this.activeSourceValue === 'parser:hdrezka' && this.sourceSwitchRequestId === sourceRequestId) {
            await this.changeVideoSource('parser:hdrezka', { manualRetry: true });
        }
    }

    refreshHdrezkaAccessActions() {
        if (!this.parserRegistry?.get('hdrezka')?.accessRequired) return false;
        this.sourceAvailability?.set('hdrezka', 'access-required');
        this.unavailableProviderIds?.delete?.('hdrezka');
        this.populateSourceSelector();
        return true;
    }

    /**
     * A parser can change its dub state without a source switch: when the
     * native stream fails at runtime and its iframe takes over, the toolbar
     * selector must appear and progress tracking must stop. Bound once.
     */
    bindProviderDubStateListener() {
        const container = this.elements?.videoContainer;
        if (!container?.addEventListener || container.dataset?.providerDubStateBound) return;
        if (container.dataset) container.dataset.providerDubStateBound = 'true';
        container.addEventListener('providerdubstatechange', event => {
            const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
            if (!activeProvider || event?.detail?.providerId !== activeProvider) return;
            this.refreshProviderDubSelector(activeProvider);
            this.bindProviderVideoTracking?.(activeProvider);
        });
    }

    /**
     * Attach PlaybackController progress/completion/ended tracking to the
     * native video of an opt-in parser mount (AnimeGo's Kodik stream). Other
     * sources, and AnimeGo's iframe fallback, are detached.
     * @param {string|null} providerId - Provider that just mounted, or null
     * @returns {boolean}
     */
    bindProviderVideoTracking(providerId = null) {
        const controller = this.playbackController;
        if (typeof controller?.attachExternalVideo !== 'function') return false;
        const adapter = providerId ? controller.getAdapter?.(providerId) : null;
        const video = this.elements?.videoContainer?.querySelector?.('video[data-progress-owner="canonical"]');
        const eligible = adapter?.supportsInPlaceSelection?.() === true
            && adapter.getProgressConfidence?.() === 'RELIABLE'
            && Boolean(video);
        if (!eligible) {
            controller.detachExternalVideo?.();
            return false;
        }
        return controller.attachExternalVideo(video, { providerId, selection: controller.getSelection?.() });
    }

    async onProviderDubChange(translationId) {
        const state = this.elements?.videoContainer?.__providerDubState;
        const parser = state ? this.parserRegistry?.get?.(state.providerId) : null;
        if (!parser?.setPreferredTranslation || !translationId || translationId === state.activeTranslationId) return;
        parser.setPreferredTranslation(state.contextId, translationId, this.selectedMovie?.kinopoiskId);
        if (state.providerId === 'hdrezka' && parser.changeTranslation) {
            const video = this.elements.videoContainer.querySelector('video[data-progress-owner="canonical"]');
            const selection = this.playbackController?.getSelection?.();
            if (selection && Number.isFinite(video?.currentTime)) {
                this.playbackController.setSelection({ ...selection, initialTimestamp: video.currentTime });
            }
            await parser.changeTranslation(this.elements.videoContainer, translationId);
            // The parser publishes the completed state through the mounted
            // player's event. Do not refresh a different provider after await.
            return;
        }
        await this.changeVideoSource(`parser:${state.providerId}`);
    }

    /**
     * Canonical (Kinopoisk/TMDB) seasons with their episode counts. Providers
     * that number episodes across a whole title (AnimeGo) map seasons with it.
     * @returns {Array<{seasonNumber: number, episodeCount: number}>}
     */
    getCanonicalSeasonLayout(movie = this.selectedMovie) {
        const seasons = Array.isArray(movie?.seasons) ? movie.seasons : [];
        return seasons
            .filter(season => !season?.isSpecial)
            .map(season => ({
                seasonNumber: Number(season?.number ?? season?.seasonNumber),
                episodeCount: Number(
                    season?.episodeCount
                    ?? season?.episodesCount
                    ?? season?.episodes?.length
                    ?? 0
                ) || 0,
                // Lets providers that name later seasons by subtitle (AnimeGo:
                // "ДжоДжо: Гонка «Стальной шар»") find a season by its year.
                airYear: Number(String(season?.airDate || season?.air_date || '').slice(0, 4)) || null
            }))
            .filter(season => Number.isInteger(season.seasonNumber) && season.seasonNumber > 0);
    }

    /**
     * Episodes of a season as the active provider numbers them (AnimeGo).
     * Cached for the picker's synchronous filler marks.
     * @param {number} seasonNumber
     * @returns {Promise<Array<{episodeNumber: number, filler: boolean}>|null>}
     */
    async loadProviderSeasonEpisodes(seasonNumber) {
        const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
        const parser = activeProvider ? this.parserRegistry?.get?.(activeProvider) : null;
        const sources = activeProvider ? this.playerRegistry?.[activeProvider]?.sources : null;
        if (typeof parser?.getSeasonEpisodeList !== 'function' || !Array.isArray(sources) || sources.length === 0) {
            this.providerSeasonEpisodes = null;
            return null;
        }
        const season = Number(seasonNumber) || 1;
        let episodes = null;
        try {
            episodes = await parser.getSeasonEpisodeList(sources, season, {
                canonicalSeasons: this.getCanonicalSeasonLayout()
            });
        } catch (error) {
            console.warn('[MovieDetails] Provider season episodes unavailable:', error);
        }
        this.providerSeasonEpisodes = { providerId: activeProvider, seasonNumber: season, episodes: episodes || [] };
        return episodes;
    }

    /**
     * Filler episode numbers of the season last loaded for the picker.
     * @param {number} seasonNumber
     * @returns {Set<number>|null}
     */
    getProviderFillerEpisodes(seasonNumber) {
        const activeProvider = this.playbackController?.getActiveProvider?.() || this.activePlayerId;
        const cached = this.providerSeasonEpisodes;
        if (!cached || cached.providerId !== activeProvider || cached.seasonNumber !== Number(seasonNumber)) return null;
        const fillers = new Set(cached.episodes.filter(episode => episode.filler).map(episode => Number(episode.episodeNumber)));
        return fillers.size > 0 ? fillers : null;
    }

    /**
     * What a source said about this title's picture before playing it (probeSourceQualities):
     * `{ height, label, ok, ms }`, or null when it was not asked.
     */
    getSourceProbe(providerId) {
        const movieId = String(this.selectedMovie?.kinopoiskId || '');
        const probes = this.sourceProbes?.movieId === movieId ? this.sourceProbes.byProvider : null;
        return probes?.[providerId] || null;
    }

    /**
     * The picture a source offers for this title: first what the source itself said for it
     * (its playlist or its player page, probeSourceQualities), else the height it really played
     * here before (SourceQualityMemory), else 0. Nothing is guessed.
     */
    getSourceQualityHeight(providerId) {
        const reported = Number(this.getSourceProbe(providerId)?.height) || 0;
        if (reported > 0) return reported;
        const remembered = typeof this.getWatchSourceQuality === 'function' ? Number(this.getWatchSourceQuality()?.[providerId]) : 0;
        return remembered > 0 ? remembered : 0;
    }

    /** «до 2160p», or the copy's kind the source named when it gives no height («WEB-DL»), or ''. */
    getSourceQualityText(providerId) {
        const height = this.getSourceQualityHeight(providerId);
        if (height > 0) return `до ${height}p`;
        return this.getSourceProbe(providerId)?.label || '';
    }

    /**
     * Signal, 0-4, from what is known about the source for this title. 0 when it failed for this
     * title on this page. Otherwise 1 + 3 × the mean of the parts that are known, each 0..1:
     *   search  how fast its search answered for this title: 1 at once, 0 at 8 s or more;
     *   probe   its quality probe for this title: answered (1, less 0.25 for a slow answer over
     *           3 s) or failed (0);
     *   picture the best picture it offers here: 2160p 1, 1080p 0.8, 720p 0.5, lower 0.3,
     *           unknown 0.4 (nothing confirms what it offers);
     *   played  it has played this title here before, or plays it now: 1;
     *   week    its last week in PlayerMetrics (starts against failures, slow starts).
     * With nothing known but «found» it is 2. A button without a provider gets null.
     */
    getSourceSignal(providerId, button = null, lifecycleState = '') {
        if (!providerId) return null;
        const active = Boolean(button?.classList?.contains('active'));
        if (this.unavailableProviderIds?.has?.(providerId) || (active && ['error', 'unavailable'].includes(lifecycleState))) return 0;
        // «Смотреть» moved on from it for this title (it did not start in time).
        const failedHere = this.watchFailedSources?.get?.(this.selectedMovie?.kinopoiskId)
            || this.watchFailedSources?.get?.(String(this.selectedMovie?.kinopoiskId || ''));
        if (failedHere?.has?.(`parser:${providerId}`)) return 0;
        const parts = [];
        const movieId = String(this.selectedMovie?.kinopoiskId || '');
        const searchMs = this.sourceSearchTimes?.movieId === movieId ? Number(this.sourceSearchTimes.byProvider?.[providerId]) : NaN;
        if (Number.isFinite(searchMs)) parts.push(Math.max(0, Math.min(1, 1 - searchMs / 8000)));
        const probe = this.getSourceProbe(providerId);
        if (probe) parts.push(probe.ok ? (Number(probe.ms) > 3000 ? 0.75 : 1) : 0);
        const height = this.getSourceQualityHeight(providerId);
        // A picture nobody has confirmed counts as a doubt, not as nothing.
        parts.push(height >= 2160 ? 1 : height >= 1080 ? 0.8 : height >= 720 ? 0.5 : height > 0 ? 0.3 : 0.4);
        const remembered = typeof this.getWatchSourceQuality === 'function' ? Number(this.getWatchSourceQuality()?.[providerId]) : 0;
        if ((active && lifecycleState === 'ready') || remembered > 0) parts.push(1);
        const week = Number(this.watchSourceHealth?.[providerId]);
        if (Number.isFinite(week)) parts.push(Math.max(0, Math.min(1, week)));
        const mean = parts.reduce((sum, value) => sum + value, 0) / parts.length;
        return Math.max(1, Math.min(4, 1 + Math.round(mean * 3)));
    }

    /** How long each source's search took for this title (ms), for its signal. */
    noteSourceSearchTime(movie, providerId, startedAt) {
        const movieId = String(movie?.kinopoiskId || '');
        if (!movieId || !providerId || typeof performance === 'undefined') return;
        if (this.sourceSearchTimes?.movieId !== movieId) this.sourceSearchTimes = { movieId, byProvider: {} };
        if (!(providerId in this.sourceSearchTimes.byProvider)) {
            this.sourceSearchTimes.byProvider[providerId] = Math.round(performance.now() - startedAt);
        }
    }

    /**
     * Asks each found source, once per title, what picture it offers, without playing anything:
     *   Rutube    its HLS playlist: the highest RESOLUTION;
     *   Alloha    and a KinoGo or Ex-FS whose first frame is the same balancer (stravers.live,
     *             stloadi.live, allarknow.online): its player page, fetched as the parser's own
     *             probe is (the linkpp.ink mark gives it the site's Referer). Its `fileList`
     *             names each copy's kind and `uhd` for a 4K one: 2160p with `uhd`, else the kind;
     *   HDRezka   one `streams` request through the open hdrezka.co tab: its [360p]…[1080p] list.
     * Collaps-family frames (*.ws/embed) answer a frame only, and Veoveo keeps its playlists
     * behind its own sign-in, so they stay without a picture. Results are kept six hours per
     * title in localStorage; the buttons update as answers come.
     */
    async probeSourceQualities() {
        const movie = this.selectedMovie;
        const movieId = String(movie?.kinopoiskId || '');
        if (!movieId || typeof fetch !== 'function') return;
        if (this.sourceProbes?.movieId !== movieId) {
            this.sourceProbes = { movieId, byProvider: this.readSourceProbeCache(movieId) || {}, running: new Set() };
        }
        const probes = this.sourceProbes;
        const isCurrent = () => this.sourceProbes === probes && String(this.selectedMovie?.kinopoiskId || '') === movieId;
        // Every provider offered in the list, HDRezka too (its own player is not a frame source).
        const providers = [...new Set([...(this.elements?.sourceButtonsContainer?.querySelectorAll?.('.source-btn') || [])]
            .map(button => this.getSourceButtonProviderKey(button.dataset.value)).filter(Boolean))];
        const tasks = providers.filter(id => !(id in probes.byProvider) && !probes.running.has(id)).map(async providerId => {
            const job = this.getSourceProbeJob(providerId);
            if (!job) return;
            probes.running.add(providerId);
            const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
            let result;
            try {
                result = { ...(await job()), ok: true };
            } catch {
                result = { height: 0, label: '', ok: false };
            } finally {
                probes.running.delete(providerId);
            }
            if (!isCurrent()) return;
            result.ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);
            probes.byProvider[providerId] = result;
            this.writeSourceProbeCache(movieId, probes.byProvider);
            this.refreshSourceButtonStates();
            const entry = this.watchEntryController;
            if (entry?.lastOptions) entry.sync(entry.lastValue, entry.lastOptions);
        });
        await Promise.allSettled(tasks);
    }

    /** The one light request that tells a source's picture for this title, or null. */
    getSourceProbeJob(providerId) {
        const sources = (this.currentSources || []).filter(source => source?.parserId === providerId);
        const first = sources[0];
        const height = value => window.SourceQualityMemory?.normalizeHeight?.(value) || 0;
        const fetchText = async url => {
            const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.text();
        };
        if (providerId === 'rutube') {
            const playlist = sources.find(source => source.type === 'hls' && /^https:\/\//.test(String(source.url || '')));
            if (!playlist) return null;
            return async () => {
                const text = await fetchText(playlist.url);
                const best = Math.max(0, ...[...text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)]
                    .map(([, width, tall]) => height(Math.max(Number(tall), Math.round(Number(width) * 9 / 16)))));
                if (!best) throw new Error('no renditions');
                return { height: best, label: '' };
            };
        }
        if (providerId === 'hdrezka') {
            const parser = this.parserRegistry?.get?.('hdrezka');
            const movie = this.selectedMovie;
            // While HDRezka itself plays, its player reports the real quality: no second streams request.
            if (!parser?.service?.request || parser.accessRequired || !movie || this.activeSourceValue === 'parser:hdrezka') return null;
            return async () => {
                // Its page is not among the frame sources (HDRezka mounts its own player): the
                // same search and details the player makes when it starts, then its streams.
                let source = first?.type === 'custom' ? first : null;
                if (!source) {
                    const searchOpts = { mediaType: movie.type || 'movie', kinopoiskId: movie.kinopoiskId, tmdbId: movie.tmdbId || null, altName: movie.alternativeName || null };
                    const found = parser.cachedSearch
                        ? await parser.cachedSearch(movie.name || movie.alternativeName, movie.year, searchOpts)
                        : await parser.search(movie.name || movie.alternativeName, movie.year, searchOpts);
                    source = found
                        ? (parser.cachedVideoSources ? await parser.cachedVideoSources(found) : await parser.getVideoSources(found))?.[0]
                        : null;
                }
                const translationId = source?.metadata?.activeTranslationId;
                if (!source?.url || !translationId) throw new Error('no page');
                const details = await parser.service.request('streams', { url: source.url, translationId });
                const ladder = window.HdrezkaProtocol?.qualities?.(details?.response) || [];
                const best = Math.max(0, ...ladder.map(item => height(item.height)));
                if (!best) throw new Error('no streams');
                return { height: best, label: '' };
            };
        }
        // Match BaseParserService.renderPlayer: skip known-failed balancer embeds and
        // recently-failed hosts so KinoGo probes its healthy mirror when a broken frame comes first.
        const isKnownFailed = url => Boolean(
            window.BalancerDomains?.isKnownFailedUrl?.(url)
            || window.BaseParserService?.isEmbedHostFailed?.(url)
        );
        const primaryIframe = sources.find(s => s?.type === 'iframe' && s.url && !isKnownFailed(s.url))
            || sources[0];
        let page = null;
        if (primaryIframe?.type === 'iframe' && primaryIframe.url) {
            try {
                const parsed = new URL(primaryIframe.url);
                if (/(^|\.)(stravers\.live|stloadi\.live|allarknow\.online)$/.test(parsed.hostname)) {
                    page = parsed;
                }
            } catch { /* ignore invalid URL */ }
        }
        if (!page) return null;
        return async () => {
            page.searchParams.set('movieExtensionSite', 'linkpp.ink');
            const text = await fetchText(page.href);
            const raw = /const fileList = JSON\.parse\('(.*?)'\);/.exec(text)?.[1];
            if (!raw) throw new Error('no file list');
            const list = JSON.parse(JSON.parse(`"${raw.replace(/"/g, '\\"')}"`));
            const copies = [];
            const walk = value => {
                if (!value || typeof value !== 'object') return;
                if (typeof value.quality === 'string' && 'uhd' in value) copies.push(value);
                Object.values(value).forEach(walk);
            };
            walk(list.all || list);
            if (!copies.length) throw new Error('no copies');
            if (copies.some(copy => Number(copy.uhd) === 1)) return { height: 2160, label: '' };
            const kinds = [...new Set(copies.map(copy => String(copy.quality).trim()).filter(kind => /^[\w-]{2,12}$/.test(kind)))];
            return { height: 0, label: kinds.slice(0, 2).join(', ') };
        };
    }

    readSourceProbeCache(movieId) {
        try {
            const entry = JSON.parse(localStorage.getItem(SOURCE_PROBE_CACHE_KEY) || '{}')?.[movieId];
            return entry && Date.now() - Number(entry.at) < SOURCE_PROBE_TTL_MS && entry.byProvider && typeof entry.byProvider === 'object'
                ? { ...entry.byProvider } : null;
        } catch { return null; }
    }

    writeSourceProbeCache(movieId, byProvider) {
        try {
            const all = JSON.parse(localStorage.getItem(SOURCE_PROBE_CACHE_KEY) || '{}') || {};
            all[movieId] = { at: Date.now(), byProvider };
            const kept = Object.entries(all).filter(([, entry]) => Date.now() - Number(entry?.at) < SOURCE_PROBE_TTL_MS)
                .sort((a, b) => b[1].at - a[1].at).slice(0, 40);
            localStorage.setItem(SOURCE_PROBE_CACHE_KEY, JSON.stringify(Object.fromEntries(kept)));
        } catch { /* The cache is optional. */ }
    }

    getSourceButtonProviderKey(value) {
        const sourceValue = String(value || '');
        if (sourceValue.startsWith('parser:')) return sourceValue.slice('parser:'.length);
        return null;
    }

    // Status is carried by text (title + hidden label) and dot shape, not only color.
    refreshSourceButtonStates() {
        const container = this.elements?.sourceButtonsContainer;
        if (!container?.querySelectorAll) return;
        const lifecycleState = this.elements.videoContainer?.dataset?.sourceState || '';
        const labels = {
            loading: window?.PlayerLocale?.t('source_loading', {}, 'загружается') || 'загружается',
            ready: window?.PlayerLocale?.t('source_ready', {}, 'воспроизводится') || 'воспроизводится',
            unavailable: window?.PlayerLocale?.t('source_unavailable_hint', {}, 'недоступен — нажмите, чтобы повторить') || 'недоступен — нажмите, чтобы повторить',
            discovered: window?.PlayerLocale?.t('source_discovered', {}, 'обнаружен — воспроизведение ещё не проверено') || 'обнаружен — воспроизведение ещё не проверено',
            pending: window?.PlayerLocale?.t('source_pending', {}, 'проверится при запуске') || 'проверится при запуске'
        };
        container.querySelectorAll('.source-btn').forEach(btn => {
            const providerKey = this.getSourceButtonProviderKey(btn.getAttribute('data-value'));
            // «Кинозал»: «до 1080p» and four bars, from what is known about this source for this title.
            const quality = providerKey ? this.getSourceQualityHeight?.(providerKey) || 0 : 0;
            if (quality > 0) btn.dataset.quality = `${quality}p`;
            else delete btn.dataset.quality;
            const qualityText = providerKey ? this.getSourceQualityText?.(providerKey) || '' : '';
            if (qualityText) btn.dataset.qualityText = qualityText;
            else delete btn.dataset.qualityText;
            const signal = providerKey ? this.getSourceSignal?.(providerKey, btn, lifecycleState) ?? null : null;
            let bars = btn.querySelector('.source-btn__health');
            if (signal !== null) {
                btn.dataset.signal = String(signal);
                if (!bars) {
                    bars = document.createElement('span');
                    bars.className = 'source-btn__health';
                    bars.setAttribute('aria-hidden', 'true');
                    bars.innerHTML = '<i></i><i></i><i></i><i></i>';
                    btn.appendChild(bars);
                }
                [...bars.children].forEach((bar, index) => bar.classList.toggle('is-on', index < signal));
            } else {
                delete btn.dataset.signal;
                bars?.remove();
            }
            let state = '';
            if (btn.classList.contains('active')) {
                if (lifecycleState === 'loading') state = 'loading';
                else if (lifecycleState === 'ready') state = 'ready';
                else if (lifecycleState === 'error' || lifecycleState === 'unavailable') state = 'unavailable';
            } else if (providerKey && this.unavailableProviderIds?.has(providerKey)) {
                state = 'unavailable';
            }
            if (!state && this.proPlayerEnabled) {
                if (providerKey && this.currentSources?.some(source => source.parserId === providerKey)) state = 'discovered';
            }

            if (state) btn.dataset.sourceState = state;
            else delete btn.dataset.sourceState;

            let stateLabel = btn.querySelector('.source-btn__state');
            if (state && !stateLabel) {
                stateLabel = document.createElement('span');
                stateLabel.className = 'source-btn__state';
                btn.appendChild(stateLabel);
            }
            if (stateLabel) stateLabel.textContent = state ? `, ${labels[state]}` : '';
            const name = btn.firstChild?.nodeType === 3 ? btn.firstChild.textContent.trim() : btn.textContent.trim();
            btn.title = state ? `${name}: ${labels[state]}` : name;
        });
    }

    updateActiveSourceButton(value) {
        if (!this.elements.sourceButtonsContainer) return false;
        this.activeSourceValue = value;
        const buttons = this.elements.sourceButtonsContainer.querySelectorAll('.source-btn');
        let found = false;
        buttons.forEach(btn => {
            if (btn.getAttribute('data-value') === value) {
                btn.classList.add('active');
                btn.setAttribute('aria-pressed', 'true');
                found = true;
            } else {
                btn.classList.remove('active');
                btn.setAttribute('aria-pressed', 'false');
            }
        });
        this.refreshSourceButtonStates();
        this.syncWatchEntry?.();
        return found || Boolean(this.proPlayerEnabled && value === 'mediaplayer:torrent' && this.mediaPlayerReady && this.isTorrentAvailable());
    }

    resetHlsRecoveryState() {
        this.hlsPlaybackState = '';
    }

    beginSourceSwitchRequest() {
        this.sourceLifecycleWatcher?.cancel?.();
        this.sourceLifecycleWatcher = null;
        this.sourceSwitchRequestId += 1;
        return this.sourceSwitchRequestId;
    }

    isSourceSwitchRequestCurrent(requestId, movieId = this.selectedMovie?.kinopoiskId) {
        return requestId === this.sourceSwitchRequestId
            && String(this.selectedMovie?.kinopoiskId) === String(movieId);
    }

    setPlayerSourceState(state, options = {}) {
        const lifecycle = window.PlayerSourceLifecycle;
        if (!lifecycle || !this.elements.videoContainer) return;
        this.observePlayerMetrics?.(state, { requestId: this.sourceSwitchRequestId,
            parserId: this.getSourceButtonProviderKey(this.activeSourceValue), reason: options.reason || state });
        if (this.proPlayerEnabled && !this.watchRoomController?.room && options.reason !== 'access-required' && ['error', 'unavailable'].includes(state)) {
            options = { ...options, onTryOther: () => this.tryOtherWatchSource() };
            // A source without this one episode still plays the title: the viewer picks
            // another episode or presses «Другой источник», never a silent switch.
            if (options.reason !== 'episode-unavailable') {
                const requestId = this.sourceSwitchRequestId;
                void this.handleWatchSourceFailure(this.activeSourceValue, requestId, options.reason || state);
                // The run has moved on by itself (the next source is loading) or has ended
                // in its summary: this source's own card would cover either.
                if (this.sourceSwitchRequestId !== requestId || this.watchRunSummaryRequestId === requestId) return;
            }
        }
        if (['error', 'unavailable'].includes(state) && ['cdn-forbidden', 'provider-http-error'].includes(options.reason)) {
            this.silenceDeadPlayerFrame?.();
        }
        lifecycle.setState(this.elements.videoContainer, state, options);
    }

    /** Stops a dead iframe that is looping 403s in the background without disturbing lifecycle overlays. */
    silenceDeadPlayerFrame() {
        const frames = this.elements?.videoContainer?.querySelectorAll?.('iframe');
        if (!frames?.length) return;
        Array.from(frames).forEach(frame => {
            try { frame.src = 'about:blank'; } catch { /* ignore */ }
            frame.remove?.();
        });
    }

    invalidateSourceCache(movieId = this.selectedMovie?.kinopoiskId) {
        if (!movieId) return;
        localStorage.removeItem(`movie_sources_${movieId}`);
    }

    createSourceLifecycleOptions({ url, parserId = null, movieId, requestId }) {
        const isRequestCurrent = () => requestId === null
            || this.isSourceSwitchRequestCurrent(requestId, movieId);
        return {
            requestId,
            movieId,
            isRequestCurrent,
            onRetry: () => this.changeVideoSource(url, { manualRetry: true }),
            onResearch: () => this.forceResearchSources(url, parserId),
            onSourceExpired: parserId && typeof this.refreshExpiredWatchSource === 'function'
                ? ({ status, resource }) => this.refreshExpiredWatchSource({ parserId, movieId, requestId, status, resource }) : undefined,
            onTryOther: this.proPlayerEnabled && !this.watchRoomController?.room ? () => this.tryOtherWatchSource() : undefined,
            onLifecycleState: (state, detail) => {
                if (!isRequestCurrent()) return;
                this.syncWatchEntry?.();
                this.observePlayerMetrics?.(state, { requestId, parserId, reason: detail?.reason || state });
                if (state === 'error' || state === 'unavailable') {
                    this.invalidateSourceCache(movieId);
                    if (parserId === 'hdrezka' && this.refreshHdrezkaAccessActions()) return;
                    void this.handleWatchSourceFailure?.(url, requestId, detail?.reason || state);
                }
            }
        };
    }

    retryKinogoAfterContentError(failedUrl = null, { reason = 'provider-content-not-found' } = {}) {
        const movieId = String(this.selectedMovie?.kinopoiskId || '');
        const selection = this.playbackController?.getSelection?.() || {};
        const recoveryKey = [
            movieId,
            selection.seasonNumber ?? 'na',
            selection.episodeNumber ?? 'na'
        ].join(':');
        const recovery = this.kinogoContentRecovery;
        const maxAttempts = reason === 'provider-content-not-found' ? 1 : 2;

        if (!recovery || !movieId) return false;
        if (recovery.key !== recoveryKey) {
            recovery.key = recoveryKey;
            recovery.attempts = 0;
            recovery.inFlight = null;
        }
        if (recovery.inFlight || recovery.attempts >= maxAttempts) return false;

        const kinogoParser = this.parserRegistry?.get?.('kinogo');
        if (kinogoParser?.demoteMirror && reason !== 'provider-content-not-found') {
            const matchedSource = (this.currentSources || []).find(source =>
                source?.parserId === 'kinogo' && source?.mirror
                && (!failedUrl || source.url === failedUrl || failedUrl.startsWith(source.url.split('?')[0]))
            );
            const failedMirror = matchedSource?.mirror || kinogoParser._activeMirror || null;
            if (failedMirror) kinogoParser.demoteMirror(failedMirror);
        }

        recovery.attempts += 1;
        console.warn('[KinogoSearchTrace] provider frame error; refreshing on alternate mirror', {
            movieId,
            reason,
            seasonNumber: selection.seasonNumber ?? null,
            episodeNumber: selection.episodeNumber ?? null,
            failedUrl: failedUrl || null,
            attempt: recovery.attempts,
            maxAttempts
        });

        recovery.inFlight = this.forceResearchSources('parser:kinogo', 'kinogo')
            .then(result => {
                console.info('[KinogoSearchTrace] fresh embed recovery finished', {
                    movieId,
                    seasonNumber: selection.seasonNumber ?? null,
                    episodeNumber: selection.episodeNumber ?? null,
                    success: Boolean(result)
                });
                return result;
            })
            .catch(error => {
                console.warn('[KinogoSearchTrace] fresh embed recovery failed', {
                    movieId,
                    message: error?.message || String(error)
                });
                return false;
            })
            .finally(() => {
                recovery.inFlight = null;
            });

        return true;
    }

    async forceResearchSources(failedUrl, parserId = null) {
        const movie = this.selectedMovie;
        if (!movie) return false;
        const movieId = String(movie.kinopoiskId);
        const requestId = this.beginSourceSwitchRequest();
        const isRequestCurrent = () => this.isSourceSwitchRequestCurrent(requestId, movieId);

        this.invalidateSourceCache(movieId);
        this.setPlayerSourceState('loading', { message: 'Повторный поиск источников…' });

        if (parserId) {
            const parser = this.parserRegistry.get(parserId);
            parser?.clearCache?.();
            const entry = this.playerRegistry[parserId];
            if (entry?.movieId === movieId) {
                entry.initialized = false;
                entry.ready = false;
                entry.dataOnly = false;
                entry.sources = [];
                entry.container.innerHTML = '';
            }
            return this.loadParserSource(parserId, requestId, { forceRefresh: true });
        }

        this.parserRegistry.getAll().forEach(parser => parser.clearCache?.());
        this.currentSources = [];
        await this.preloadSources(movie);
        if (!isRequestCurrent()) return false;

        this.populateSourceSelector();
        const replacement = this.currentSources.find(source => source.url !== failedUrl);
        if (replacement) return this.changeVideoSource(replacement.url);

        this.setPlayerSourceState('unavailable', {
            message: 'Новые доступные источники не найдены.',
            onRetry: () => this.forceResearchSources(failedUrl)
        });
        return false;
    }

    async changeVideoSource(url, { fromWatchRoom = false, providerSource = null, userInitiated = false, manualRetry = false } = {}) {
        // VidSrc is no longer a source: a choice of it saved earlier starts nothing.
        if (!url || url.startsWith('vidsrc:')) return false;
        const broadcastProviderId = url.startsWith('parser:') ? url.slice(7) : null;
        if (this.broadcastEpisode && !this.canUseBroadcastSource(broadcastProviderId)) return false;
        if (this.broadcastEpisode) {
            this.broadcastConfirmedSelection = null;
            this.broadcastNativeSelectionReady = this.playbackController?.getAdapter(broadcastProviderId)?.getSelectionMode?.() !== 'NATIVE_BRIDGE';
        }
        if (this.proPlayerEnabled && userInitiated && !fromWatchRoom && this.watchRoomController?.room
            && !['owner', 'controller'].includes(this.watchRoomController.role)) return false;
        if (url === MEDIA_PLAYER_TORRENT_SOURCE) {
            if (!this.mediaPlayerReady && !(await this.refreshMediaPlayerReadiness())) return false;
            return this.openTorrentPicker();
        }
        this.closeEpisodePicker();

        const movieId = String(this.selectedMovie?.kinopoiskId || '');
        const requestId = this.beginSourceSwitchRequest();
        if (this.torrentPlaybackSession || this.torrentPlaybackVideo) {
            await this.revokeTorrentPlaybackSession();
            if (!this.isSourceSwitchRequestCurrent(requestId, movieId)) return false;
        }
        this.manualRefreshRequestId = manualRetry ? requestId : null;
        this.sourceRefreshGeneration = (this.sourceRefreshGeneration || 0) + 1;
        if (this.proPlayerEnabled) {
            if (userInitiated || !this.watchSourceRun || this.watchSourceRun.movieId !== movieId) {
                this.watchSourceRun = window.WatchSourcePolicy.createRun(movieId, userInitiated);
            }
            if (fromWatchRoom) this.watchSourceRun.manual = true;
            this.watchSourceRun.requestId = requestId;
            this.watchSourceRun.attempted.add(url);
            if (userInitiated && this.getWatchInnerValues().includes(url)) await window.WatchSourcePolicy.save(movieId, url);
        }
        if (!this.isSourceSwitchRequestCurrent(requestId, movieId)) return false;

        this.updateActiveSourceButton(url);
        // The dub selector belongs to the mounted player; hide it until the
        // new source publishes its own choices.
        this.refreshProviderDubSelector?.(null);
        this.playbackController?.detachExternalVideo?.();

        let providerKey = url;
        if (url.startsWith('parser:')) {
            providerKey = url.replace('parser:', '');
        }
        this.playerMetricsDispose?.();
        // value/movieId: what becomes lastSource once this attempt really starts.
        this.playerMetricsAttempt = { requestId, providerId: providerKey, startAt: globalThis.performance?.now?.() ?? Date.now(), complete: false, attached: false,
            awaitPlayback: Boolean(this.isPlaybackConfirmable?.(providerKey)), value: url, movieId };

        this.unavailableProviderIds?.delete?.(providerKey);

        // Keep the canonical controller provider aligned with legacy/manual source
        // mounting. Without this, a previous provider (for example Ex-FS) remains
        // active in PlaybackController and the next episode selection is routed
        // back to that stale provider instead of the source the user selected.
        if (this.playbackController && url.startsWith('parser:')) {
            this.playbackController.setActiveProvider(providerKey);
        }

        const currentSel = this.playbackController?.getSelection();
        if (this.playbackController && currentSel) {
            this.playbackController.updateSelection({
                providerId: providerKey,
                source: (currentSel.source && ['SEASONS_TAB', 'NEXT_EPISODE_HERO', 'RESUME', 'PLAYER_NAVIGATION', 'AUTO_NEXT', 'PLAYER_PROVIDER_PICKER'].includes(currentSel.source))
                    ? currentSel.source
                    : 'PROVIDER_SWITCH'
            });
        }
        if (url.startsWith('parser:')) this.holdNativeProviderReports?.(providerKey, requestId);

        this.updateSourceGuidance(providerKey);
        this.updatePlayerHeaderTitle();
        // Render provider-capability navigation immediately; it must not wait
        // for the iframe's native player to finish loading.
        this.updatePlayerNavigationControls();

        // An automatic attempt is remembered only once it starts (rememberStartedWatchSource):
        // one that fails, or is left half-way, must not be the next «Смотреть».
        if (movieId && userInitiated) {
            await this.saveLastSource(movieId, url);
        }

        if (!this.isSourceSwitchRequestCurrent(requestId, movieId)) return false;
        
        // Check if this is a parser-based source (e.g. "parser:seasonvar")
        if (url.startsWith('parser:')) {
            const parserId = url.replace('parser:', '');
            const entry = this.playerRegistry[parserId];
            let sourceChanged;
            if (!providerSource && entry && entry.movieId === String(this.selectedMovie?.kinopoiskId) && entry.initialized) {
                sourceChanged = await this.mountPlayer(parserId, movieId, requestId);
            } else {
                sourceChanged = await this.loadParserSource(parserId, requestId, {
                    forceRefresh: Boolean(providerSource),
                    providerSource,
                });
            }
            if (sourceChanged && !fromWatchRoom) {
                this.watchRoomController?.publishHostProvider(parserId, this.getWatchRoomProviderSource());
            }
            if (this.isSourceSwitchRequestCurrent(requestId, movieId)) {
                this.refreshProviderDubSelector?.(sourceChanged ? parserId : null);
                this.bindProviderVideoTracking?.(sourceChanged ? parserId : null);
                this.observePlayerMetrics?.('loading', { requestId, parserId });
                if (sourceChanged) void this.syncNativeProviderEpisode?.(parserId, requestId, movieId);
            }
            return sourceChanged;
        }

        this.currentVideoUrl = url;
        this.isPlaying = false;
        
        // Detach any active parser player before replacing container contents
        this.unmountActivePlayer();
        
        this.renderDefaultPlayer(url, { requestId, movieId });
        return this.isSourceSwitchRequestCurrent(requestId, movieId);
    }

    /**
     * Load video source via a registered parser.
     * @param {string} parserId - ID of the parser to use
     */
    async loadParserSource(parserId, sourceRequestId = null, { forceRefresh = false, providerSource = null } = {}) {
        if (this.broadcastEpisode && !this.canUseBroadcastSource(parserId)) return false;
        if (this.broadcastEpisode) {
            this.broadcastConfirmedSelection = null;
            this.broadcastNativeSelectionReady = this.playbackController?.getAdapter(parserId)?.getSelectionMode?.() !== 'NATIVE_BRIDGE';
        }
        if (!this.selectedMovie) return false;

        this.unavailableProviderIds?.delete?.(parserId);

        const targetMovie = this.selectedMovie;
        const movieId = String(targetMovie.kinopoiskId);
        const loadStartedAt = performance.now();
        const isRequestCurrent = () => sourceRequestId === null
            || this.isSourceSwitchRequestCurrent(sourceRequestId, movieId);
        
        const parser = this.parserRegistry.get(parserId);
        if (!parser) {
            console.error(`[Player] Parser "${parserId}" was not found`, { available: this.parserRegistry.getIds() });
            this.renderPlayerPlaceholder(`Парсер "${parserId}" не найден`);
            return false;
        }

        const entry = this.playerRegistry[parserId];
        if (!entry || entry.movieId !== movieId) {
            console.warn(`[MovieDetails] Ignoring ${parser.name} load for stale movie ${movieId}`);
            return false;
        }

        console.log('[SeasonPickerTrace] loadParserSource started', {
            parserId,
            sourceRequestId,
            forceRefresh,
            canonicalSelection: this.playbackController?.getSelection(),
            existingSeason: entry.sourcesSeasonNumber,
            existingEpisodeCount: entry.sources?.length || 0
        });

        this.setPlayerSourceState('loading', { message: `Загрузка ${parser.name}…` });
        
        try {
            const name = targetMovie.name || targetMovie.alternativeName;
            const selection = this.playbackController?.getSelection();
            const requestedMediaType = targetMovie.type || (targetMovie.isSeries ? 'tv-series' : null);
            const requiresSeasonSpecificSearch = parserId === 'kinogo'
                && parser.isSeriesMediaType?.(requestedMediaType)
                && selection?.seasonNumber != null;

            const usesBaseRenderer = parser.renderPlayer === BaseParserService.prototype.renderPlayer;
            let reusableSources = usesBaseRenderer && !forceRefresh && !requiresSeasonSpecificSearch
                ? (this.currentSources || []).filter(source => {
                    if (source.parserId !== parserId || !source.url) return false;
                    return true;
                })
                : [];
            // If every preloaded embed for this provider is now on a known-failed balancer
            // or a host that just failed in this session (e.g. stravers.live 502 from Alloha),
            // bypass the stale preloaded embeds so KinoGo can pick an independent mirror immediately.
            if (reusableSources.length > 0 && window.BaseParserService?.isUnhealthyEmbedUrl
                && reusableSources.every(source => window.BaseParserService.isUnhealthyEmbedUrl(source.url))) {
                if (parserId === 'kinogo' && typeof parser.demoteMirror === 'function') {
                    const staleMirrors = [...new Set(reusableSources.map(source => source.mirror).filter(Boolean))];
                    staleMirrors.forEach(mirror => parser.demoteMirror(mirror));
                }
                parser.clearCache?.();
                reusableSources = [];
            }
            const reusedDiscoveredSources = reusableSources.length > 0;
            let searchResult = null;
            let sources = reusableSources;

            console.info('[Player] Source load started', {
                parserId,
                movieId,
                requestId: sourceRequestId,
                reusedDiscoveredSources,
                requiresSeasonSpecificSearch,
                requestedSeason: selection?.seasonNumber ?? null
            });

            if (providerSource && parserId === 'rutube') {
                searchResult = parser.getRoomSearchResult?.(providerSource) || null;
            } else if (!reusedDiscoveredSources) {
                // Use enhanced search if available (e.g. SeasonvarParser.searchBestMatch)
                if (parser.searchBestMatch) {
                    searchResult = await parser.searchBestMatch(name, targetMovie.alternativeName, targetMovie.year, {
                        mediaType: requestedMediaType
                    });
                } else {
                    const searchTraceLabel = parserId === 'kinogo' ? '[KinogoSearchTrace]' : '[PlayerSearchTrace]';
                    console.log(`${searchTraceLabel} MovieDetails search dispatch`, {
                        parserId,
                        title: name,
                        year: targetMovie.year || null,
                        requestedMediaType,
                        requestedSeason: selection?.seasonNumber ?? null,
                        isSeries: Boolean(targetMovie.isSeries),
                        cacheKeyIncludesMediaType: true
                    });
                    // The original title is a fallback for providers that list
                    // a title only under it; it never replaces a primary match.
                    const searchTitles = [...new Set(
                        [name, targetMovie.alternativeName]
                            .map(value => (typeof value === 'string' ? value.trim() : ''))
                            .filter(Boolean)
                    )];
                    for (const searchTitle of searchTitles) {
                        // Same options as background discovery, so both share
                        // one cache entry for the title.
                        searchResult = await parser.cachedSearch(searchTitle, targetMovie.year, {
                            mediaType: requestedMediaType,
                            kinopoiskId: targetMovie.kinopoiskId,
                            tmdbId: targetMovie.tmdbId || null,
                            seasonNumber: selection?.seasonNumber ?? null,
                            altName: targetMovie.alternativeName || null
                        });
                        if (searchResult || parserId === 'hdrezka' && parser.accessRequired) break;
                    }
                }

                if (searchResult && typeof parser.isSearchResultCompatible === 'function'
                    && !parser.isSearchResultCompatible(searchResult, targetMovie.type)) {
                    console.warn('[MovieDetails] Ignoring incompatible parser result', {
                        parserId,
                        mediaType: targetMovie.type,
                        result: searchResult
                    });
                    searchResult = null;
                }

                if (String(this.selectedMovie?.kinopoiskId) !== movieId || this.playerRegistry[parserId] !== entry || !isRequestCurrent()) return false;

                if (!searchResult) {
                    if (parserId === 'hdrezka' && this.refreshHdrezkaAccessActions()) {
                        this.setPlayerSourceState('error', {
                            reason: 'access-required',
                            message: 'Для HDRezka откройте сайт и оставьте вкладку открытой, затем повторите поиск.',
                            onRetry: () => this.retryHdrezkaSource()
                        });
                        return false;
                    }
                    this.setPlayerSourceState('unavailable', {
                        message: `Ничего не найдено на ${parser.name}.`,
                        onRetry: () => this.changeVideoSource(`parser:${parserId}`),
                        onResearch: () => this.forceResearchSources(`parser:${parserId}`, parserId)
                    });
                    return false;
                }
            }

            // Part 2 & Part 5: Fetch seasons first (if supported) and resolve target season URL
            let seriesInfo = null;
            let seasons = [];

            if (parser.getSeasons && searchResult?.url) {
                try {
                    seasons = await parser.getSeasons(searchResult.url);
                } catch (e) {
                    console.warn('[MovieDetails] Failed to load seasons:', e);
                }
            }

            let effectiveSeasonUrl = searchResult?.url;

            if (selection?.seasonNumber != null && seasons && seasons.length > 0) {
                const targetSeason = seasons.find(s => Number(s.season_number) === Number(selection.seasonNumber));
                if (targetSeason && targetSeason.url) {
                    effectiveSeasonUrl = targetSeason.url;
                    console.log(`[MovieDetails] Resolved target Season ${selection.seasonNumber} URL: ${effectiveSeasonUrl}`);
                } else {
                    console.warn(`[MovieDetails] Requested Season ${selection.seasonNumber} not found in provider seasons list (${seasons.length} seasons). Preserving canonical selection.`);
                }
            }

            if (parser.getSeriesInfo && effectiveSeasonUrl) {
                try {
                    seriesInfo = await parser.getSeriesInfo(effectiveSeasonUrl);
                } catch (e) {
                    console.warn('[MovieDetails] Failed to load series info:', e);
                }
            }

            if (!reusedDiscoveredSources) {
                if (effectiveSeasonUrl) {
                    const forceFreshSeasonSource = parserId === 'kinogo'
                        && parser.isSeriesMediaType?.(requestedMediaType)
                        && selection?.seasonNumber != null;
                    if (forceFreshSeasonSource) {
                        console.info(`[KinogoSearchTrace] source cache policy ${JSON.stringify({
                            requestedSeason: Number(selection.seasonNumber),
                            effectiveSeasonUrl,
                            forceRefresh: true
                        })}`);
                    }
                    sources = await parser.cachedVideoSources(
                        searchResult?.videoId ? searchResult : { ...(searchResult || {}), url: effectiveSeasonUrl },
                        { forceRefresh: forceFreshSeasonSource }
                    );
                }
            }

            if (String(this.selectedMovie?.kinopoiskId) !== movieId || this.playerRegistry[parserId] !== entry || !isRequestCurrent()) return false;

            if (!sources || sources.length === 0) {
                this.setPlayerSourceState('unavailable', {
                    message: `Источники не найдены на ${parser.name}.`,
                    onRetry: () => this.changeVideoSource(`parser:${parserId}`),
                    onResearch: () => this.forceResearchSources(`parser:${parserId}`, parserId)
                });
                return false;
            }

            sources = this.orderParserSourcesForNativeBridge(parserId, sources, selection);

            // FIX: Save sources to state so PLAYER_READY can use them
            
            // CRITICAL FIX: Separate episodes from provider sources
            // DO NOT overwrite currentSources with episodes!
            this.currentEpisodes = sources;

            // Part 7, 8, 9: Episode resolution
            let resolvedEpisodeUrl = null;
            let resolvedEpisodeNumber = null;
            if (selection?.episodeNumber != null && sources && sources.length > 0) {
                const targetEpNum = Number(selection.episodeNumber);
                const extractEp = (s) => (parser.extractEpisodeNumber
                    ? parser.extractEpisodeNumber(s)
                    : (typeof SeasonvarParser !== 'undefined' && SeasonvarParser.extractEpisodeNumber
                        ? SeasonvarParser.extractEpisodeNumber(s)
                        : null));
                let targetSource = sources.find(s => extractEp(s) === targetEpNum);
                if (!targetSource) {
                    const idx = targetEpNum - 1;
                    if (idx >= 0 && idx < sources.length) {
                        targetSource = sources[idx];
                    }
                }
                if (targetSource) {
                    resolvedEpisodeUrl = targetSource.url;
                    resolvedEpisodeNumber = targetEpNum;
                }
            }

            console.log('[SeasonPickerTrace] Seasonvar resolution', {
                parserId,
                requestedSeason: selection?.seasonNumber,
                requestedEpisode: selection?.episodeNumber,
                effectiveSeasonUrl,
                loadedEpisodeCount: sources?.length || 0,
                resolvedEpisodeNumber,
                resolvedEpisodeUrl,
                firstEpisodeUrl: sources?.[0]?.url || null
            });
            if (parserId === 'kinogo') {
                console.info(`[KinogoSearchTrace] source resolution ${JSON.stringify({
                    requestedSeason: selection?.seasonNumber ?? null,
                    requestedEpisode: selection?.episodeNumber ?? null,
                    effectiveSeasonUrl,
                    loadedSourceCount: sources?.length || 0,
                    resolvedEpisodeNumber,
                    resolvedEpisodeUrl,
                    firstSourceUrl: sources?.[0]?.url || null
                })}`);
            }

            // Delegate rendering to the parser
            const renderOptions = {
                broadcastSelection: Boolean(this.broadcastEpisode),
                translations: seriesInfo?.translations || null,
                canonicalSeasons: this.getCanonicalSeasonLayout?.() || [],
                seasons: seasons || [],
                movieId,
                season: selection?.seasonNumber ?? null,
                episode: selection?.episodeNumber ?? null,
                resolvedSeasonNumber: selection?.seasonNumber ?? null,
                resolvedEpisodeNumber: resolvedEpisodeNumber,
                resolvedSeasonUrl: effectiveSeasonUrl,
                resolvedEpisodeUrl: resolvedEpisodeUrl,
                resolvedTimestamp: this.broadcastEpisode ? 0 : (selection?.initialTimestamp || 0),
                currentSourcesUrl: effectiveSeasonUrl,
                onPlayerReady: () => {
                     this.populateSourceSelector();
                },
                ...this.createSourceLifecycleOptions({
                    url: `parser:${parserId}`,
                    parserId,
                    movieId,
                    requestId: sourceRequestId
                })
            };

            if (String(this.selectedMovie?.kinopoiskId) !== movieId || this.playerRegistry[parserId] !== entry || !isRequestCurrent()) return false;

            if (parser.getPlayerType() === 'custom' || parser.renderPlayer !== BaseParserService.prototype.renderPlayer) {
                // Parser has custom rendering (like Seasonvar with episode selector)
                if (parserId === 'hdrezka') renderOptions.onProviderDubChange = id => this.onProviderDubChange(id);
                const rendered = await parser.renderPlayer(this.elements.videoContainer, sources, renderOptions);
                if (rendered === false) { this.populateSourceSelector(); return false; }
            } else {
                // Default source-aware rendering (iframe/video is selected from source.type)
                await parser.renderPlayer(this.elements.videoContainer, sources, renderOptions);
            }

            if (this.elements.videoContainer?.__seasonvarPlaybackState) {
                this.currentSeasonvarPlaybackState = this.elements.videoContainer.__seasonvarPlaybackState;
                this.updatePlayerNavigationControls();
            }

            if (!isRequestCurrent()) return false;

            // Cache the player for reuse
            const video = this.elements.videoContainer.querySelector('video');
            const videoState = video ? {
                currentTime: video.currentTime,
                paused: video.paused
            } : null;

            if (entry && entry.movieId === movieId) {
                entry.initialized = true;
                entry.ready = !!video && video.readyState >= 2;
                entry.video = video;
                entry.sources = sources;
                entry.renderOptions = renderOptions;
                entry.sourcesSeasonUrl = effectiveSeasonUrl;
                entry.sourcesSeasonNumber = selection?.seasonNumber != null ? Number(selection.seasonNumber) : (renderOptions.resolvedSeasonNumber || 1);
                entry.videoState = videoState;
                entry.timestamp = Date.now();
                entry.dataOnly = true;
                this.activePlayerId = parserId;
                window._playerMounted = true;
            }

            const preferredType = parser.getPlayerType();
            const mountedSource = sources.find(source => parser.getSourcePlayerType?.(source) === preferredType)
                || sources[0];
            console.info('[Player] Source ready', {
                parserId,
                movieId,
                playerType: parser.getSourcePlayerType?.(mountedSource) || preferredType,
                reusedDiscoveredSources,
                iframeCount: this.elements.videoContainer?.querySelectorAll?.('iframe')?.length || 0,
                iframeSources: Array.from(this.elements.videoContainer?.querySelectorAll?.('iframe') || [])
                    .map(iframe => iframe.src || iframe.getAttribute?.('src') || null),
                durationMs: Math.round(performance.now() - loadStartedAt)
            });
            return true;

        } catch (e) {
            console.error(`[MovieDetails] ${parser.name} load error:`, e);
            if (isRequestCurrent()) {
                const accessRequired = parserId === 'hdrezka' && this.refreshHdrezkaAccessActions();
                if (parserId === 'hdrezka' && !accessRequired) this.populateSourceSelector();
                if (!accessRequired) this.unavailableProviderIds?.add?.(parserId);
                this.invalidateSourceCache(movieId);
                this.setPlayerSourceState('error', {
                    reason: accessRequired ? 'access-required' : 'provider-unavailable',
                    message: accessRequired ? 'Для HDRezka откройте сайт и оставьте вкладку открытой, затем повторите поиск.' : `Ошибка загрузки ${parser.name}: ${e.message}`,
                    onRetry: () => accessRequired ? this.retryHdrezkaSource() : this.changeVideoSource(`parser:${parserId}`),
                    onResearch: () => this.forceResearchSources(`parser:${parserId}`, parserId)
                });
                this.updatePlayerNavigationControls();
            }
            return false;
        }
    }

    /** @param {string} url What the frame loads; the source list knows the source by the same address. */
    renderDefaultPlayer(url, { requestId = null, movieId = this.selectedMovie?.kinopoiskId } = {}) {
        if (!this.getPlayerSurface().mountFrame(url, {
            allow: 'autoplay; fullscreen', sandbox: MovieDetailsPlayerSurface.getProviderSandbox(url)
        })) return;
        const iframe = this.elements.videoContainer.querySelector('iframe');
        if (iframe) {
            iframe.dataset.playerSourceActive = 'true';
            if (requestId !== null) iframe.dataset.playerRequestId = String(requestId);
        }
        const lifecycle = window.PlayerSourceLifecycle;
        if (!iframe || !lifecycle) return;
        const lifecycleOptions = this.createSourceLifecycleOptions({ url, movieId, requestId });
        this.sourceLifecycleWatcher = lifecycle.watchIframe(iframe, {
            timeoutMs: 5000,
            isRequestCurrent: lifecycleOptions.isRequestCurrent,
            onState: (state, detail) => {
                if (!lifecycleOptions.isRequestCurrent()) return;
                lifecycle.setState(this.elements.videoContainer, state, {
                    onRetry: lifecycleOptions.onRetry,
                    onResearch: lifecycleOptions.onResearch,
                    onTryOther: lifecycleOptions.onTryOther
                });
                lifecycleOptions.onLifecycleState(state, detail);
            }
        });
        // A site that cannot be reached at all still fires «load», with Chrome's own
        // error page in the frame, so the watcher above calls it ready and the viewer
        // gets a blank player (a provider whose domain does not open).
        void this.verifyFrameSiteReachable(url, lifecycleOptions);
    }

    /**
     * One request to the frame's site. A network failure there (refused, blocked, a
     * broken TLS handshake) means the source cannot open in this browser, whatever the
     * frame's load event said. A slow answer proves nothing and is left to the frame.
     */
    async verifyFrameSiteReachable(url, lifecycleOptions = {}) {
        let origin;
        try { origin = new URL(url).origin; } catch { return true; }
        if (!/^https?:\/\//.test(origin) || typeof fetch !== 'function') return true;
        try {
            await fetch(`${origin}/`, {
                mode: 'no-cors', cache: 'no-store', credentials: 'omit',
                signal: AbortSignal.timeout(FRAME_SITE_CHECK_MS)
            });
            return true;
        } catch (error) {
            if (error?.name !== 'TypeError' || lifecycleOptions.isRequestCurrent?.() === false) return true;
            const container = this.elements?.videoContainer;
            const frame = container?.querySelector?.('iframe[data-player-source-active="true"]');
            if (!frame || (lifecycleOptions.requestId != null
                && frame.dataset?.playerRequestId !== String(lifecycleOptions.requestId))) return true;
            console.warn('[MovieDetails] The source site does not open:', origin);
            this.sourceLifecycleWatcher?.cancel?.();
            this.sourceLifecycleWatcher = null;
            const fallback = 'Сайт источника не открывается в этом браузере.';
            window.PlayerSourceLifecycle?.setState(container, 'unavailable', {
                message: window.PlayerLocale?.t?.('source_unreachable', {}, fallback) || fallback,
                onRetry: lifecycleOptions.onRetry,
                onResearch: lifecycleOptions.onResearch,
                onTryOther: lifecycleOptions.onTryOther
            });
            lifecycleOptions.onLifecycleState?.('unavailable', { reason: 'provider-unreachable' });
            return false;
        }
    }

    async getLastSource(movieId) {
        if (!movieId) return null;
        try {
            const key = `lastSource_${movieId}`;
            const result = await chrome.storage.local.get([key]);
            const saved = result[key];
            if (saved && saved.sourceKey) {
                return saved.sourceKey;
            }
            const oldValue = localStorage.getItem(`last_source_${movieId}`);
            if (oldValue) {
                await this.saveLastSource(movieId, oldValue);
                return oldValue;
            }
            return null;
        } catch (e) {
            console.warn('[getLastSource] Error:', e);
            return null;
        }
    }

    async saveLastSource(movieId, sourceKey) {
        if (!movieId || !sourceKey) return;
        try {
            const key = `lastSource_${movieId}`;
            const data = {
                sourceKey: sourceKey,
                savedAt: Date.now()
            };
            await chrome.storage.local.set({ [key]: data });
            localStorage.removeItem(`last_source_${movieId}`);
        } catch (e) {
            console.warn('[saveLastSource] Error:', e);
            try {
                localStorage.setItem(`last_source_${movieId}`, sourceKey);
            } catch { /* Ignore */ }
        }
    }
}

function installMovieDetailsPlayerSources(targetClass, getDeps = () => ({})) {
    MEDIA_PLAYER_TORRENT_SOURCE = getDeps().MEDIA_PLAYER_TORRENT_SOURCE;
    const source = MovieDetailsPlayerSourcesMethods.prototype;
    Object.getOwnPropertyNames(source).forEach(name => {
        if (name === 'constructor') return;
        if (Object.prototype.hasOwnProperty.call(targetClass.prototype, name)) {
            throw new Error(`MovieDetails already defines ${name}`);
        }
        Object.defineProperty(targetClass.prototype, name, Object.getOwnPropertyDescriptor(source, name));
    });
    return targetClass;
}

global.MovieDetailsPlayerSourcesMethods = MovieDetailsPlayerSourcesMethods;
global.installMovieDetailsPlayerSources = installMovieDetailsPlayerSources;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MovieDetailsPlayerSourcesMethods, installMovieDetailsPlayerSources };
}
})(globalThis);
