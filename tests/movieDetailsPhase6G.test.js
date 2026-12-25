import assert from 'node:assert';
import { createRequire } from 'node:module';

const { readMovieDetailsSource, getMovieDetailsMethod } = createRequire(import.meta.url)('./helpers/movieDetailsSource.cjs');
const source = readMovieDetailsSource();

assert(source.includes('this.loadPersonalState(movieId);'), 'personal state must start after movie load');
assert(source.includes('this.createDetailedMovieCard(movie)'), 'base render must use neutral personal state');
assert(source.includes('const results = await Promise.allSettled([')
    && ['profilePromise', 'ratingPromise', 'bookmarkPromise', 'episodeRatingPromise']
        .every(name => source.includes(`apply(${name},`)), 'personal reads must patch independently and isolate failures');
assert(source.includes('loadFramesInBackground(movieId, movie, pageContext, kinopoiskService)'), 'frames must be post-render enrichment');
assert(source.includes('patchPersonalRating') && source.includes('patchBookmarkState'), 'personal results need owned patch methods');
assert(source.includes('patchAdminControl'), 'the profile result needs an owned patch method');
assert(!source.includes('getCollections('), 'the ⋮ menu reads the collections itself when it opens');
assert(!source.includes('await ratingService.getRating(this.currentUser.uid, movie.kinopoiskId);'), 'displayMovieDetails must not await personal rating');
assert(!source.includes('await favoriteService.getBookmark(this.currentUser.uid, movie.kinopoiskId);'), 'displayMovieDetails must not await personal bookmark');

const displayMethod = getMovieDetailsMethod('displayMovieDetails');
assert(displayMethod.startsWith('async displayMovieDetails(movie)'), 'displayMovieDetails(movie) must stay async');
const displayEnd = displayMethod.indexOf('createDetailedMovieCard(movie');
assert(displayEnd > 0, 'displayMovieDetails must render the base card');
const displayBody = displayMethod.slice(0, displayEnd);
assert(!displayBody.includes('await '), 'base display must not await user-scoped reads');

console.log('✅ MovieDetails Phase 6G base-first and personal-state orchestration contract passed');
