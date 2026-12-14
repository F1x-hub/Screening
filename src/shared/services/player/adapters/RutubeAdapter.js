/**
 * Rutube Playback Adapter.
 * Scraper / API search wrapper for Rutube streams and embeds.
 */
class RutubeAdapter extends (typeof BasePlaybackAdapter !== 'undefined' ? BasePlaybackAdapter : (typeof require !== 'undefined' ? require('./BasePlaybackAdapter').BasePlaybackAdapter : Object)) {
    constructor(parserService = null) {
        super('rutube', 'Rutube');
        this.parserService = parserService;
        this.activeContainer = null;
    }

    supportsMovies() {
        return true;
    }

    supportsSeries() {
        return true;
    }

    supportsDirectSeasonEpisode() {
        return false; // Rutube searches titles; not a deterministic canonical S/E balancer
    }

    supportsEpisodePicker() {
        return false;
    }

    supportsSeasonDiscovery() {
        return false;
    }

    supportsEpisodeDiscovery() {
        return false;
    }

    supportsTitleOnlyPlayback() {
        return true;
    }

    supportsProviderInternalSelection() {
        return true;
    }

    supportsProgressTracking() {
        return false;
    }

    supportsDuration() {
        return false;
    }

    supportsEnded() {
        return false;
    }

    supportsTimestampResume() {
        return false;
    }

    getProgressConfidence() {
        return 'OPAQUE';
    }

    getParser(context = {}) {
        if (this.parserService) return this.parserService;
        if (context.parser) return context.parser;
        if (typeof window !== 'undefined' && window.parserRegistry) {
            return window.parserRegistry.get('rutube');
        }
        return null;
    }

    async mount(container, selection, context = {}) {
        if (!container) throw new Error('RutubeAdapter.mount: container is required');
        const parser = this.getParser(context);
        if (!parser) {
            const error = new Error('Rutube parser service unavailable');
            error.code = 'PROVIDER_UNAVAILABLE';
            throw error;
        }

        this.activeContainer = container;

        let sources = context.sources || null;
        if (!sources || sources.length === 0) {
            let targetUrl = selection.sourceUrl || null;
            if (!targetUrl || (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://'))) {
                const searchTitle = selection.title || '';
                const searchFn = typeof parser.cachedSearch === 'function'
                    ? parser.cachedSearch.bind(parser)
                    : (typeof parser.search === 'function' ? parser.search.bind(parser) : null);
                if (searchTitle && searchFn) {
                    try {
                        // search() resolves one SearchResult (or null); the
                        // selection carries no release year, and a Kinopoisk ID
                        // must never be passed in its place.
                        const searchResult = await searchFn(searchTitle, selection.year || null, {
                            mediaType: selection.mediaType || null,
                            seasonNumber: selection.seasonNumber ?? null
                        });
                        const normalizedResult = Array.isArray(searchResult) ? searchResult[0] : searchResult;
                        if (normalizedResult?.url) {
                            targetUrl = normalizedResult.url;
                        }
                    } catch (err) {
                        console.warn('[RutubeAdapter] Search failed during mount:', err);
                    }
                } else if (searchTitle && typeof parser.getVideoSources === 'function') {
                    targetUrl = searchTitle;
                }
            }

            if (targetUrl) {
                try {
                    const sourcesFn = typeof parser.cachedVideoSources === 'function'
                        ? parser.cachedVideoSources.bind(parser)
                        : parser.getVideoSources.bind(parser);
                    sources = await sourcesFn(targetUrl);
                } catch (err) {
                    console.warn('[RutubeAdapter] getVideoSources failed during mount:', err);
                }
            }
        }

        if (!sources || sources.length === 0) {
            const error = new Error('No Rutube video sources found');
            error.code = 'PROVIDER_LOAD_FAILED';
            throw error;
        }

        this._throwIfStale(context);

        const renderOptions = {
            movieId: selection.kinopoiskId,
            mediaType: selection.mediaType,
            initialTimestamp: selection.initialTimestamp || 0,
            isRequestCurrent: context.isRequestCurrent,
            onReady: context.onReady,
            onError: context.onError
        };

        const renderResult = await parser.renderPlayer(container, sources, renderOptions);

        return {
            element: this._resolveMountedElement(renderResult, container, 'iframe, video'),
            type: 'video',
            providerId: this.id,
            rawSources: sources
        };
    }

    unmount(context = {}) {
        this._safeUnmountMedia(context);
    }
}

if (typeof window !== 'undefined') {
    window.RutubeAdapter = RutubeAdapter;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { RutubeAdapter };
}
