/**
 * Playback adapter for TMDB-ID original-audio embed providers (VidLink, VidFast).
 * Supports direct movie and season/episode addressing via URL and runs inside
 * the extension's own «Тишина» player (`player-cleaner.js`) with progress,
 * subtitles, and Night audio (`PARTIAL` confidence).
 */
const TMDB_EMBED_ADAPTERS = Object.freeze({
    vidlink: Object.freeze({ label: 'VidLink (Оригинал)' }),
    vidfast: Object.freeze({ label: 'VidFast (Оригинал)' })
});

class TmdbEmbedAdapter extends (typeof BasePlaybackAdapter !== 'undefined' ? BasePlaybackAdapter : (typeof require !== 'undefined' ? require('./BasePlaybackAdapter').BasePlaybackAdapter : Object)) {
    /** @param {'vidlink'|'vidfast'} providerId */
    constructor(providerId, parserService = null) {
        const provider = TMDB_EMBED_ADAPTERS[providerId];
        if (!provider) throw new Error(`Unknown TMDB embed adapter: ${providerId}`);
        super(providerId, provider.label);
        this.parserService = parserService;
        this.activeContainer = null;
    }

    static get IDS() {
        return Object.keys(TMDB_EMBED_ADAPTERS);
    }

    supportsMovies() { return true; }
    supportsSeries() { return true; }
    supportsDirectSeasonEpisode() { return true; }
    getSelectionMode() { return 'DIRECT'; }
    supportsEpisodePicker() { return true; }
    supportsPrevNext() { return true; }
    supportsAutoNext() { return false; }
    supportsTitleOnlyPlayback() { return false; }
    supportsProgressTracking() { return true; }
    supportsDuration() { return true; }
    supportsEnded() { return true; }
    supportsTimestampResume() { return true; }
    getProgressConfidence() { return 'PARTIAL'; }

    getParser(context = {}) {
        if (this.parserService) return this.parserService;
        if (context.parser) return context.parser;
        if (typeof window !== 'undefined' && window.parserRegistry) {
            return window.parserRegistry.get(this.id);
        }
        return null;
    }

    async mount(container, selection, context = {}) {
        if (!container) throw new Error(`TmdbEmbedAdapter(${this.id}).mount: container is required`);
        const parser = this.getParser(context);
        if (!parser) {
            const error = new Error(`${this.name} parser service unavailable`);
            error.code = 'PROVIDER_UNAVAILABLE';
            throw error;
        }
        this.activeContainer = container;

        let sources = context.sources || null;
        if (!sources || sources.length === 0) {
            const result = await parser.cachedSearch(selection.title || '', selection.year || null, {
                tmdbId: selection.tmdbId || null,
                mediaType: selection.mediaType || null,
                seasonNumber: selection.seasonNumber ?? null
            });
            if (result) sources = await parser.cachedVideoSources(result);
        }
        if (!sources || sources.length === 0) {
            const error = new Error(`No ${this.name} sources found`);
            error.code = 'PROVIDER_LOAD_FAILED';
            throw error;
        }

        this._throwIfStale(context);

        const rendered = await parser.renderPlayer(container, sources, {
            movieId: selection.kinopoiskId,
            mediaType: selection.mediaType,
            season: selection.seasonNumber ?? null,
            episode: selection.episodeNumber ?? null,
            resolvedSeasonNumber: selection.seasonNumber ?? null,
            resolvedEpisodeNumber: selection.episodeNumber ?? null,
            isRequestCurrent: context.isRequestCurrent,
            frameHello: false
        });
        if (!rendered) {
            const error = new Error(`${this.name} player could not be mounted`);
            error.code = 'PROVIDER_LOAD_FAILED';
            throw error;
        }
        return {
            element: this._resolveMountedElement(rendered, container, 'iframe'),
            type: 'iframe',
            providerId: this.id,
            rawSources: sources
        };
    }

    unmount(context = {}) {
        this._safeUnmountMedia(context);
    }
}

if (typeof window !== 'undefined') {
    window.TmdbEmbedAdapter = TmdbEmbedAdapter;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { TmdbEmbedAdapter };
}
