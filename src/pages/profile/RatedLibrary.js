/**
 * A user's rated library as the profile shows it: the ratings (one per title, newest first),
 * the movie documents behind them and the title index. ProfileInsightsView reads it for the
 * profile, YearReviewLauncher for the year in review opened on any other page, so both go
 * through the same caches: `profile_cache_ratings_<uid>` (ProfileService.loadUserRatings) and
 * the compact `slim_movie_<id>` copies that `getBatchCachedMovies` serves with `localMaxAgeMs`.
 */

/**
 * Movie metadata comes from shared Firestore documents that any approved user may edit, so
 * image URLs are limited to the schemes MovieCard.safeImageUrl allows.
 */
export function safeImageUrl(url) {
    const value = typeof url === 'string' ? url.trim() : '';
    if (/^(?:https?|chrome-extension):\/\//i.test(value)) return value;
    if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(value)) return value;
    if (value.startsWith('/') && !value.startsWith('//')) return value;
    return '';
}

/**
 * Movie documents of the rated titles, keyed by movie ID.
 * @param {object} profileService - ProfileService (its movieCacheService and local copy age)
 * @param {Array<object>} ratings
 * @returns {Promise<object>}
 */
export async function loadRatedMovies(profileService, ratings) {
    const movieIds = [...new Set(ratings.map(rating => rating.movieId).filter(Boolean).map(String))];
    if (!movieIds.length) return {};
    return profileService.movieCacheService.getBatchCachedMovies(movieIds, { localMaxAgeMs: profileService.constructor.MOVIE_LOCAL_MAX_AGE_MS });
}

/**
 * movieId -> {title, posterUrl, year} for every rated title; a title without a movie document
 * keeps what its rating carries.
 * @param {Array<object>} ratings
 * @param {object} movies
 * @param {object} options
 * @param {function(string): string} options.safeImageUrl
 * @param {string} options.unknownTitle
 * @returns {Map<string, {title: string, posterUrl: string, year: number|null}>}
 */
export function buildTitleIndex(ratings, movies, { safeImageUrl: safeUrl = safeImageUrl, unknownTitle = '' } = {}) {
    const index = new Map();
    for (const rating of ratings) {
        const movieId = String(rating.movieId ?? '');
        if (!movieId) continue;
        const movie = movies[movieId] || movies[Number(movieId)] || {};
        index.set(movieId, {
            title: movie.name || movie.alternativeName || rating.movieTitle || unknownTitle,
            posterUrl: safeUrl(movie.posterUrl || movie.posterPath || rating.posterPath || ''),
            year: movie.year || null
        });
    }
    return index;
}

/**
 * Ratings, movies and titles of one user. Rejects when the ratings cannot be read; movie
 * documents that cannot be read leave the titles to the ratings' own copies.
 * @returns {Promise<{ratings: Array<object>, movies: object, titles: Map}>}
 */
export async function loadRatedLibrary({ profileService, uid, safeImageUrl: safeUrl = safeImageUrl, unknownTitle = '' }) {
    const ratings = await profileService.getSortedUniqueRatings(uid);
    let movies = {};
    try {
        movies = await loadRatedMovies(profileService, ratings);
    } catch (error) {
        console.warn('RatedLibrary: movie metadata unavailable', error);
    }
    return { ratings, movies, titles: buildTitleIndex(ratings, movies, { safeImageUrl: safeUrl, unknownTitle }) };
}
