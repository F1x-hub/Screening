import assert from 'node:assert/strict';
import HomeCacheService from '../src/shared/services/HomeCacheService.js';
import HomeMovieNavigationService from '../src/pages/home/HomeMovieNavigationService.js';
import MediaAggregatorService from '../src/shared/services/MediaAggregatorService.js';

globalThis.chrome = {
    storage: {
        local: {
            store: {},
            get(keys, callback) {
                const result = {};
                for (const key of Array.isArray(keys) ? keys : [keys]) {
                    if (this.store[key] !== undefined) result[key] = this.store[key];
                }
                callback?.(result);
                return Promise.resolve(result);
            },
            set(values, callback) {
                Object.assign(this.store, values);
                callback?.();
                return Promise.resolve();
            },
            remove(keys, callback) {
                for (const key of (Array.isArray(keys) ? keys : [keys])) delete this.store[key];
                callback?.();
                return Promise.resolve();
            }
        }
    }
};

const makeMovie = (id, section) => ({
    tmdbId: id,
    name: `${section} ${id}`,
    alternativeName: `${section} original ${id}`,
    year: 2026,
    releaseDate: '2026-01-01',
    mediaType: section === 'series' || section === 'anime' ? 'tv' : 'movie',
    type: section,
    section,
    posterUrl: `https://image.test/${id}.jpg`,
    voteCount: 500
});

const tmdb = {
    isConfigured: () => true,
    getTrendingMovies: async () => Array.from({ length: 12 }, (_, i) => makeMovie(100 + i, 'featured')),
    getNowPlayingMovies: async () => Array.from({ length: 12 }, (_, i) => makeMovie(200 + i, 'films')),
    getTrendingTvShows: async () => Array.from({ length: 12 }, (_, i) => makeMovie(300 + i, 'series')),
    getFreshAnimation: async () => Array.from({ length: 12 }, (_, i) => makeMovie(400 + i, 'cartoons')),
    getFreshAnime: async () => Array.from({ length: 12 }, (_, i) => makeMovie(500 + i, 'anime')),
    getFreshMovies: async () => []
};

const home = new HomeCacheService(null, null, tmdb);
home.isCandidateForSection = (item, section) => section === 'featured' || item.section === section;

const discovery = await home.getDiscoveryData(null, { tmdbOnly: true });
assert.equal(discovery.isFromCache, false);
assert.equal(globalThis.chrome.storage.local.store.home_discovery_cache_v10, undefined);
assert.ok(globalThis.chrome.storage.local.store.home_discovery_cache_v14);

for (const section of ['featured', 'films', 'series', 'cartoons', 'anime']) {
    assert.ok(discovery.data[section].length >= 3);
    for (const card of discovery.data[section]) {
        assert.equal(card.kinopoiskId, null);
        assert.equal(card.isTmdbOnly, true);
        assert.equal(card.source, 'tmdb-only');
        assert.ok(card.tmdbId > 0);
    }
}

let htmlLookups = 0;
let htmlLookupOptions = null;
const navigation = new HomeMovieNavigationService({
    htmlSearchService: {
        findMovieByTitle: async (titles, year, options) => {
            htmlLookups++;
            htmlLookupOptions = options;
            await new Promise(resolve => setTimeout(resolve, 5));
            return { kinopoiskId: 482, name: 'История игрушек', originalTitle: 'Toy Story', year: 1995, mediaType: 'movie' };
        }
    }
});

const item = { tmdbId: 999, name: 'История игрушек', alternativeName: 'Toy Story', year: 1995, mediaType: 'movie' };
const [first, second] = await Promise.all([navigation.resolve(item), navigation.resolve(item)]);
assert.equal(first.kinopoiskId, 482);
assert.equal(second.kinopoiskId, 482);
assert.equal(htmlLookups, 1);
assert.equal(htmlLookupOptions.allowYearTolerance, true);
assert.equal(htmlLookupOptions.maxYearDelta, 1);
assert.equal(htmlLookupOptions.requireVerifiedIdentity, true);
assert.equal((await navigation.resolve(item)).source, 'html-cache');
assert.equal(htmlLookups, 1);

// Legacy negative mappings without retryAfter must be retried after the
// matching policy changes instead of remaining blocked for the old TTL.
globalThis.chrome.storage.local.store.home_kp_html_mapping_v3 = {
    'movie:1000': {
        status: 'not-found',
        expiresAt: Date.now() + 60_000
    }
};
let recoveredLookups = 0;
const recoveryNavigation = new HomeMovieNavigationService({
    htmlSearchService: {
        findMovieByTitle: async () => {
            recoveredLookups += 1;
            return { kinopoiskId: 1000, name: 'Recovered title', year: 2026, mediaType: 'movie' };
        }
    }
});
const recovered = await recoveryNavigation.resolve({
    tmdbId: 1000,
    name: 'Recovered title',
    year: 2026,
    mediaType: 'movie'
});
assert.equal(recovered.kinopoiskId, 1000);
assert.equal(recoveredLookups, 1);

let identityWithMissingRatingOptions = null;
const identityOnlyNavigation = new HomeMovieNavigationService({
    htmlSearchService: {
        findMovieByTitle: async (titles, year, options) => {
            identityWithMissingRatingOptions = options;
            return { kinopoiskId: 2000, name: 'Identity only', year, mediaType: 'movie' };
        }
    }
});
const identityOnlyResult = await identityOnlyNavigation.resolve({
    tmdbId: 2000,
    name: 'Identity only',
    year: 2026,
    mediaType: 'movie'
}, { lookupRatings: true });
assert.equal(identityOnlyResult.kinopoiskId, 2000);
assert.equal(identityOnlyResult.kpRating, 0);
assert.equal(identityWithMissingRatingOptions.requireRating, false);

const wrongPositiveCacheKey = 'home_kp_html_mapping_v5';
globalThis.chrome.storage.local.store[wrongPositiveCacheKey] = {
    'tv:3000': {
        status: 'resolved', kpId: 178720, tmdbId: 3000, mediaType: 'tv',
        title: 'Светлячок', originalTitle: 'Firefly', year: 2002,
        resolvedMediaType: 'tv', verified: true, updatedAt: Date.now(), kpRating: 8.7
    }
};
let staleMappingLookups = 0;
const checkedNavigation = new HomeMovieNavigationService({
    htmlSearchService: {
        async findMovieByTitle(titles, year, options) {
            staleMappingLookups += 1;
            assert.equal(options.requireVerifiedIdentity, true);
            return { kinopoiskId: 3001, name: 'Хранилище 13', originalTitle: 'Warehouse 13', year: 2009, mediaType: 'tv' };
        }
    }
});
const checkedMapping = await checkedNavigation.resolve({
    tmdbId: 3000, name: 'Хранилище 13', alternativeName: 'Warehouse 13', year: 2009, mediaType: 'tv'
});
assert.equal(staleMappingLookups, 1, 'A fresh cache entry for another title and year must be ignored');
assert.equal(checkedMapping.kinopoiskId, 3001);
assert.equal(checkedMapping.verified, true);

let missingMetadataLookups = 0;
const missingMetadataNavigation = new HomeMovieNavigationService({
    htmlSearchService: {
        async findMovieByTitle() {
            missingMetadataLookups += 1;
            return { kinopoiskId: 4001 };
        }
    }
});
const unverifiedMapping = await missingMetadataNavigation.resolve({
    tmdbId: 4000, name: 'Warehouse 13', year: 2009, mediaType: 'tv'
});
assert.equal(missingMetadataLookups, 1);
assert.equal(unverifiedMapping, null, 'Missing candidate title/year/type cannot authorize navigation');

let forbiddenKpCalls = 0;
const aggregator = new MediaAggregatorService({
    kinopoiskService: {
        getMovieById: async () => {
            forbiddenKpCalls++;
            throw new Error('Kinopoisk API must not be called for Home route');
        }
    },
    tmdbService: {
        isConfigured: () => true,
        getMovieDetails: async () => ({
            tmdbId: 999,
            title: 'История игрушек',
            original_title: 'Toy Story',
            year: 1995,
            posterUrl: 'https://image.test/toy-story.jpg',
            overview: 'A story about toys with enough detail for rendering.',
            genres: [{ name: 'Animation' }]
        })
    },
    movieCacheService: null,
    idMappingService: null
});

const tmdbOnlyDetails = await aggregator.getMovieDetails(482, {
    title: item.name,
    year: item.year,
    candidateTmdbId: item.tmdbId,
    mediaType: 'movie',
    skipKinopoiskApi: true
});
assert.equal(forbiddenKpCalls, 0);
assert.equal(tmdbOnlyDetails.kinopoiskId, 482);
assert.equal(tmdbOnlyDetails.tmdbId, 999);
assert.equal(tmdbOnlyDetails.name, 'История игрушек');
assert.equal(tmdbOnlyDetails.identity.status, 'UNVERIFIED', 'Synthetic KP data cannot verify its own TMDB mapping');

// A mapping this browser already verified opens the film without any search.
const knownMappingStore = globalThis.chrome.storage.local.store;
knownMappingStore.home_kp_html_mapping_v5 = {
    'movie:5000': {
        status: 'resolved', kpId: 482, tmdbId: 5000, title: 'История игрушек', originalTitle: 'Toy Story',
        year: 1995, resolvedMediaType: 'movie', verified: true, updatedAt: Date.now()
    },
    'movie:5001': { status: 'not-found', updatedAt: Date.now() }
};
const knownLookups = new HomeMovieNavigationService({
    htmlSearchService: { findMovieByTitle: async () => assert.fail('A known mapping must not search') }
});
const toyStory = { tmdbId: 5000, name: 'История игрушек', alternativeName: 'Toy Story', year: 1995, mediaType: 'movie' };
assert.equal(await knownLookups.findKnownMapping(toyStory), 482);
assert.equal(await knownLookups.findKnownMapping({ ...toyStory, name: 'Другой фильм', alternativeName: '' }), null,
    'A mapping for another title opens nothing');
assert.equal(await knownLookups.findKnownMapping({ ...toyStory, year: null }), null, 'Without a year nothing can be verified');
assert.equal(await knownLookups.findKnownMapping({ ...toyStory, tmdbId: 5001 }), null, 'A negative mapping is not a film');
assert.equal(await knownLookups.findKnownMapping({ ...toyStory, tmdbId: 5002 }), null);
knownMappingStore.home_kp_html_mapping_v5['movie:5000'].updatedAt = Date.now() - 31 * 24 * 60 * 60 * 1000;
assert.equal(await knownLookups.findKnownMapping(toyStory), null, 'An expired mapping is searched again');

// An identity IdMappingService already trusts opens the film without a title or
// year: Downloads sends neither while TMDB does not answer.
const trustedAsked = [];
const trustedLookups = new HomeMovieNavigationService({
    htmlSearchService: { findMovieByTitle: async () => assert.fail('A trusted identity must not search') },
    idMappingService: {
        async findTrustedKinopoiskId(tmdbId, mediaType) {
            trustedAsked.push(`${mediaType}:${tmdbId}`);
            return tmdbId === 37686 ? 517433 : null;
        }
    }
});
assert.equal(await trustedLookups.findKnownMapping({ tmdbId: 37686, name: 'Супер 8', mediaType: 'movie' }), 517433);
assert.deepEqual(trustedAsked, ['movie:37686']);
knownMappingStore.home_kp_html_mapping_v5['movie:5000'].updatedAt = Date.now();
assert.equal(await trustedLookups.findKnownMapping(toyStory), 482, 'Without a trusted identity the checked HTML mapping still answers');
assert.equal(await trustedLookups.findKnownMapping({ ...toyStory, year: null }), null, 'and still needs its year');
const brokenLookups = new HomeMovieNavigationService({
    idMappingService: { findTrustedKinopoiskId: async () => { throw new Error('storage unavailable'); } }
});
assert.equal(await brokenLookups.findKnownMapping(toyStory), 482, 'A failed identity read falls back to the HTML mapping');

// The Home route keeps its film in this browser only, and TMDB does not wait for Firestore.
const homeRouteDetails = { tmdbId: 999, title: 'История игрушек', original_title: 'Toy Story', year: 1995,
    posterUrl: 'https://image.test/toy-story.jpg', overview: 'A story about toys with enough detail.', genres: [{ name: 'Animation' }] };
const homeRouteOptions = { title: item.name, year: item.year, candidateTmdbId: item.tmdbId, mediaType: 'movie', skipKinopoiskApi: true };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
function homeRouteAggregator({ cachedMovie = null, tmdbDetails = homeRouteDetails, heldCacheRead = null } = {}) {
    const calls = { tmdb: 0, writes: [] };
    const aggregatorUnderTest = new MediaAggregatorService({
        kinopoiskService: { getMovieById: async () => assert.fail('Kinopoisk API must not be called for Home route') },
        tmdbService: {
            isConfigured: () => true,
            getMovieDetails: async () => { calls.tmdb += 1; return tmdbDetails; }
        },
        movieCacheService: {
            getCachedMovie: async () => { if (heldCacheRead) await heldCacheRead; return cachedMovie; },
            cacheMovie: async (movie, isRated, options) => { calls.writes.push({ movie, isRated, options }); }
        },
        idMappingService: null
    });
    return { aggregatorUnderTest, calls };
}

let releaseCacheRead;
const heldCacheRead = new Promise(resolve => { releaseCacheRead = resolve; });
const parallel = homeRouteAggregator({ heldCacheRead });
const parallelLoad = parallel.aggregatorUnderTest.getMovieDetails(482, homeRouteOptions);
await settle();
assert.equal(parallel.calls.tmdb, 1, 'TMDB starts while the Firestore read is still open');
releaseCacheRead();
const parallelMovie = await parallelLoad;
assert.equal(parallelMovie.name, 'История игрушек');
assert.equal(parallel.calls.tmdb, 1, 'The same TMDB answer is used, not requested twice');
await settle();
assert.equal(parallel.calls.writes.length, 1);
assert.deepEqual(parallel.calls.writes[0].options, { localOnly: true }, 'An unverified film never leaves this browser');
assert.equal(parallel.calls.writes[0].isRated, false);
assert.equal(parallel.calls.writes[0].movie.provenance, 'synthetic-tmdb-only');
assert.equal(parallel.calls.writes[0].movie.identity.status, 'UNVERIFIED', 'Caching does not change the identity');

const repeat = homeRouteAggregator({ cachedMovie: { ...parallel.calls.writes[0].movie } });
await repeat.aggregatorUnderTest.getMovieDetails(482, homeRouteOptions);
await settle();
assert.equal(repeat.calls.writes.length, 1, 'A cached Home film is refreshed in place');

const fullRecord = homeRouteAggregator({ cachedMovie: { kinopoiskId: 482, name: 'История игрушек', lastUpdated: '2020-01-01', _cacheExpired: true } });
await fullRecord.aggregatorUnderTest.getMovieDetails(482, homeRouteOptions);
await settle();
assert.equal(fullRecord.calls.writes.length, 0, 'A record from another source is not replaced by a Home film');

const noTmdb = homeRouteAggregator({ tmdbDetails: null });
await noTmdb.aggregatorUnderTest.getMovieDetails(482, homeRouteOptions);
await settle();
assert.equal(noTmdb.calls.writes.length, 0, 'A title from the address alone is not worth keeping');

let earlyTmdbCalls = 0;
const cachedLocally = new MediaAggregatorService({
    tmdbService: { isConfigured: () => true, getMovieDetails: async () => { earlyTmdbCalls += 1; return homeRouteDetails; } },
    movieCacheService: { getCachedMovie: async () => assert.fail('A resolved local read needs no Firestore'), cacheMovie: async () => {} }
});
const verifiedLocalCopy = { kinopoiskId: 482, name: 'История игрушек', tmdbId: 999, lastUpdated: new Date().toISOString(),
    identity: { status: 'VERIFIED' }, _meta: { providers: { kp: { relationsSchemaVersion: 1 }, tmdb: { logoChecked: true, logoSelectionVersion: 99, collectionChecked: true, collectionCheckVersion: 1, castSchemaVersion: MediaAggregatorService.CAST_SCHEMA_VERSION, mediaSchemaVersion: MediaAggregatorService.MEDIA_SCHEMA_VERSION } } },
    sequelsAndPrequels: [], similarMovies: [] };
await cachedLocally.getMovieDetails(482, { ...homeRouteOptions, prefetchedCachedMovie: verifiedLocalCopy, prefetchedCacheResolved: true });
assert.equal(earlyTmdbCalls, 0, 'A film answered by the local cache spends no TMDB request');

console.log('Home TMDB-only discovery and click-time HTML navigation tests passed');
