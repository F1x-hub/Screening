/**
 * Parser Initialization Script
 * Registers all available parsers with the global ParserRegistry.
 * 
 * To add a new parser:
 * 1. Create YourParser.js extending BaseParserService
 * 2. Add <script> tag before this file in HTML
 * 3. Add registry.register(new YourParser()) below
 */
(function() {
    'use strict';

    void window.BalancerDomains?.load();

    const registry = new ParserRegistry(['kinogo', 'exfs', 'seasonvar', 'collaps', 'alloha', 'kodik', 'aniliberty', 'dreamcast', 'animevost', 'animego', 'officialyt', 'vidlink', 'vidfast']);

    // Register KinoGo parser
    if (typeof KinogoParser !== 'undefined') {
        registry.register(new KinogoParser());
    } else {
        console.warn('[ParserInit] KinogoParser is unavailable');
    }

    // Register Ex-FS parser (ex-fs.net)
    if (typeof ExFsParser !== 'undefined') {
        registry.register(new ExFsParser());
    } else {
        console.warn('[ParserInit] ExFsParser is unavailable');
    }

    // Register Seasonvar parser (seasonvar.ru)
    if (typeof SeasonvarParser !== 'undefined') {
        registry.register(new SeasonvarParser());
    } else {
        console.warn('[ParserInit] SeasonvarParser is unavailable');
    }

    // Register AnimeGo parser (animego.me). Anime only; kept last because the
    // Search page treats the first registered parser as its primary source.
    if (typeof AnimeGoParser !== 'undefined') {
        registry.register(new AnimeGoParser());
    } else {
        console.warn('[ParserInit] AnimeGoParser is unavailable');
    }

    // Register AniLiberty parser (official AniLiberty API v1, direct HLS anime).
    if (typeof AniLibertyParser !== 'undefined') {
        registry.register(new AniLibertyParser());
    } else {
        console.warn('[ParserInit] AniLibertyParser is unavailable');
    }

    // Register Dream Cast parser (dreamerscast.com, direct 1080p/720p HLS anime).
    if (typeof DreamCastParser !== 'undefined') {
        registry.register(new DreamCastParser());
    } else {
        console.warn('[ParserInit] DreamCastParser is unavailable');
    }

    // Register AnimeVost parser (api.animevost.org, direct HTTPS MP4 anime).
    if (typeof AnimeVostParser !== 'undefined') {
        registry.register(new AnimeVostParser());
    } else {
        console.warn('[ParserInit] AnimeVostParser is unavailable');
    }

    // Register direct Kodik parser (by Kinopoisk ID, direct HLS via KodikStreamResolver).
    if (typeof KodikParser !== 'undefined') {
        registry.register(new KodikParser());
    } else {
        console.warn('[ParserInit] KodikParser is unavailable');
    }

    // Official free films from studios' own YouTube channels (Мосфильм, Ленфильм, …).
    if (typeof OfficialYouTubeParser !== 'undefined') {
        registry.register(new OfficialYouTubeParser());
    } else {
        console.warn('[ParserInit] OfficialYouTubeParser is unavailable');
    }

    // Balancers asked by Kinopoisk ID: Collaps, Alloha (Veoveo retired).
    if (typeof KpBalancerParser !== 'undefined') {
        KpBalancerParser.IDS.filter(id => id !== 'veoveo').forEach(id => registry.register(new KpBalancerParser(id)));
    } else {
        console.warn('[ParserInit] KpBalancerParser is unavailable');
    }

    // Original-audio + Russian subtitles TMDB embeds: VidLink, VidFast.
    if (typeof TmdbEmbedParser !== 'undefined') {
        TmdbEmbedParser.IDS.forEach(id => registry.register(new TmdbEmbedParser(id)));
    } else {
        console.warn('[ParserInit] TmdbEmbedParser is unavailable');
    }

    // Expose globally
    window.parserRegistry = registry;

    console.info('[ParserInit] Ready', { parsers: registry.getIds() });
})();
