/** Native HDRezka playback for films, series, cartoons and anime. */
class HdrezkaAdapter extends (typeof BasePlaybackAdapter !== 'undefined' ? BasePlaybackAdapter : require('./BasePlaybackAdapter').BasePlaybackAdapter) {
    constructor(parserService = null) { super('hdrezka', 'HDRezka'); this.parserService = parserService; this.activeContainer = null; }
    supportsMovies() { return true; }
    supportsSeries() { return true; }
    supportsDirectSeasonEpisode() { return true; }
    getSelectionMode() { return 'DIRECT'; }
    supportsInPlaceSelection() { return true; }
    supportsEpisodePicker() { return true; }
    supportsPrevNext() { return true; }
    supportsTitleOnlyPlayback() { return false; }
    supportsProgressTracking() { return true; }
    supportsDuration() { return true; }
    supportsEnded() { return true; }
    supportsTimestampResume() { return true; }
    getProgressConfidence() { return 'RELIABLE'; }
    async applySelection(selection, context = {}) {
        if (!this.activeContainer || !selection || selection.episodeNumber == null) return false;
        const parser = this.parserService || context.parser || window.parserRegistry?.get('hdrezka');
        if (typeof parser?.applyEpisodeSelection !== 'function') return false;
        try { return await parser.applyEpisodeSelection(this.activeContainer, selection); }
        catch { return false; }
    }
    async mount(container, selection, context = {}) {
        const parser = this.parserService || context.parser || window.parserRegistry?.get('hdrezka');
        if (!parser) throw new Error('HDREZKA_UNAVAILABLE');
        this.activeContainer = container;
        const sources = context.sources || await parser.cachedVideoSources(selection.sourceUrl);
        this._throwIfStale(context);
        const element = await parser.renderPlayer(container, sources, {
            ...context,
            movieId: selection.kinopoiskId,
            mediaType: selection.mediaType,
            season: selection.seasonNumber ?? null,
            episode: selection.episodeNumber ?? null,
            resolvedSeasonNumber: selection.seasonNumber ?? null,
            resolvedEpisodeNumber: selection.episodeNumber ?? null,
            initialTimestamp: selection.initialTimestamp
        });
        if (!element) throw new Error('HDREZKA_UNAVAILABLE');
        return { element: this._resolveMountedElement(element, container, 'video'), type: 'video', providerId: this.id, rawSources: sources };
    }
    unmount(context = {}) {
        if (context?.stale === true) {
            this._safeUnmountMedia(context);
            return;
        }
        this.activeContainer?._hdrezkaDispose?.();
        this.activeContainer = null;
    }
}
if (typeof window !== 'undefined') window.HdrezkaAdapter = HdrezkaAdapter;
if (typeof module !== 'undefined' && module.exports) module.exports = { HdrezkaAdapter };
