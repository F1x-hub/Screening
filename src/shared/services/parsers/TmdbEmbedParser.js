/**
 * TmdbEmbedParser - Direct TMDB-ID original-audio (1080p/4K + Russian subtitles)
 * embed sources: VidLink (`vidlink.pro`) and VidFast (`vidfast.pro`).
 *
 * Addresses movies and TV/anime episodes directly by TMDB ID + season/episode,
 * avoiding title-search ambiguity and giving viewers a high-quality original
 * audio + subtitles alternative alongside Russian balancers.
 *
 * @extends BaseParserService
 */

const TMDB_EMBED_PROVIDERS = Object.freeze({
    vidlink: Object.freeze({
        name: 'VidLink',
        host: 'vidlink.pro',
        allowedHosts: Object.freeze(['vidlink.pro']),
        movieUrl: id => `https://vidlink.pro/movie/${id}?autoplay=true&nextbutton=false&title=false`,
        tvUrl: (id, season, episode) => `https://vidlink.pro/tv/${id}/${season}/${episode}?autoplay=true&nextbutton=false&title=false`
    }),
    vidfast: Object.freeze({
        name: 'VidFast',
        host: 'vidfast.vc',
        allowedHosts: Object.freeze(['vidfast.vc', 'vidfast.pro', 'vidfast.in', 'vidfast.io', 'vidfast.me', 'vidfast.net', 'vidfast.pm', 'vidfast.xyz']),
        movieUrl: id => `https://vidfast.vc/movie/${id}?autoPlay=true&nextButton=false&title=false`,
        tvUrl: (id, season, episode) => `https://vidfast.vc/tv/${id}/${season}/${episode}?autoPlay=true&nextButton=false&title=false`
    })
});

class TmdbEmbedParser extends BaseParserService {
    /** @param {'vidlink'|'vidfast'} providerId */
    constructor(providerId) {
        const provider = TMDB_EMBED_PROVIDERS[providerId];
        if (!provider) throw new Error(`Unknown TMDB embed provider: ${providerId}`);
        super({
            id: providerId,
            name: provider.name,
            baseUrl: `https://${provider.host}`
        });
        this._provider = provider;
        // «(оригинал)», the original sound, is a word: it follows the language of the page.
        Object.defineProperty(this, 'name', { get: () => this.text('source_original', `${provider.name} (оригинал)`, { source: provider.name }) });
    }

    static get IDS() {
        return Object.keys(TMDB_EMBED_PROVIDERS);
    }

    static tmdbId(value) {
        const id = typeof value === 'number' ? String(value) : value;
        return typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id.trim()) ? id.trim() : null;
    }

    getSupportedTypes() {
        return ['movie', 'film', 'series', 'tv-series', 'mini-series', 'animated-series', 'tv-show', 'anime', 'anime-film', 'cartoon'];
    }

    getSearchCacheKey(_title, _year, options = {}) {
        const id = TmdbEmbedParser.tmdbId(options?.tmdbId) || '';
        const isSeries = this.isSeriesMediaType(options?.mediaType) || Number(options?.seasonNumber) > 0;
        return `tmdb_${this.id}_${id}_${isSeries ? 'tv' : 'movie'}`;
    }

    async search(title, _year, options = {}) {
        const id = TmdbEmbedParser.tmdbId(options?.tmdbId);
        if (!id) return null;
        const isSeries = this.isSeriesMediaType(options?.mediaType) || Number(options?.seasonNumber) > 0;
        const season = Number(options?.seasonNumber) > 0 ? Number(options.seasonNumber) : 1;
        const url = isSeries ? this._provider.tvUrl(id, season, 1) : this._provider.movieUrl(id);
        return {
            url,
            tmdbId: id,
            isSeries,
            title: String(title || ''),
            year: null,
            parserId: this.id,
            source: this.id,
            titleVerified: true
        };
    }

    async getVideoSources(searchResult) {
        const url = typeof searchResult === 'string' ? searchResult : searchResult?.url;
        if (!this.ownsEmbed(url)) return [];
        const tmdbId = (typeof searchResult === 'object' ? TmdbEmbedParser.tmdbId(searchResult.tmdbId) : null)
            || TmdbEmbedParser.extractTmdbId(url);
        const isSeries = typeof searchResult === 'object' && typeof searchResult.isSeries === 'boolean'
            ? searchResult.isSeries
            : /\/tv\/\d+/.test(url);
        return [{
            name: this.name,
            url,
            type: 'iframe',
            parserId: this.id,
            tmdbId,
            isSeries
        }];
    }

    getFrameUrl(source, options = {}) {
        const rawUrl = typeof source === 'string' ? source : source?.url;
        if (!this.ownsEmbed(rawUrl)) return super.getFrameUrl(source, options);
        const tmdbId = (typeof source === 'object' ? TmdbEmbedParser.tmdbId(source.tmdbId) : null)
            || TmdbEmbedParser.extractTmdbId(rawUrl);
        if (!tmdbId) return rawUrl;
        const isSeries = (typeof source === 'object' && source.isSeries) || /\/tv\/\d+/.test(rawUrl);
        if (isSeries) {
            const season = Number(options.season ?? options.resolvedSeasonNumber) || 1;
            const episode = Number(options.episode ?? options.resolvedEpisodeNumber) || 1;
            return this._provider.tvUrl(tmdbId, season, episode);
        }
        return this._provider.movieUrl(tmdbId);
    }

    ownsEmbed(value) {
        try {
            const parsed = new URL(String(value || ''));
            return parsed.protocol === 'https:'
                && this._provider.allowedHosts.includes(parsed.hostname.toLowerCase())
                && /^\/(?:movie|tv)\/[1-9]\d*(?:\/[1-9]\d*\/[1-9]\d*)?$/.test(parsed.pathname);
        } catch {
            return false;
        }
    }

    static extractTmdbId(value) {
        const match = String(value || '').match(/\/(?:movie|tv)\/([1-9]\d*)/);
        return match ? match[1] : null;
    }
}

if (typeof window !== 'undefined') {
    window.TmdbEmbedParser = TmdbEmbedParser;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { TmdbEmbedParser };
}
