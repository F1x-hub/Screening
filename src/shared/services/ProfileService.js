/**
 * ProfileService - Service for profile-related operations
 * Handles recent ratings, statistics, and profile data formatting
 */
class ProfileService {
    constructor(firebaseManager) {
        this.firebaseManager = firebaseManager;
        this.db = firebaseManager.db;
        this.ratingService = firebaseManager.getRatingService();
        this.favoriteService = firebaseManager.getFavoriteService();
        this.movieCacheService = firebaseManager.getMovieCacheService();
        this.sortedRatings = new WeakMap(); // the ratings as RatingService read them -> newest first
    }

    static MOVIE_FETCH_CONCURRENCY = 3;

    /**
     * The user's ratings newest first, one per movie, memoized per read.
     * @param {string} userId
     * @returns {Promise<Array<Object>>}
     */
    async getSortedUniqueRatings(userId) {
        const ratings = await this.ratingService.loadUserRatings(userId);
        const known = this.sortedRatings.get(ratings);
        if (known) return known;

        const unique = this.ratingService.newestFirst(ratings);
        this.sortedRatings.set(ratings, unique);
        return unique;
    }

    /** Rounded 1-10 score of a rating document, or null for legacy/invalid values. */
    static normalizeRatingValue(value) {
        // Legacy documents may store the score as a string.
        const ratingValue = Number(value);
        if (!Number.isFinite(ratingValue) || ratingValue <= 0) return null;
        const normalized = Math.round(ratingValue);
        return normalized >= 1 && normalized <= 10 ? normalized : null;
    }

    static toRatingMovie(movieId, movieData) {
        if (!movieData) {
            // An empty name lets the page show its localized "unknown title" text.
            return { id: movieId, name: '', alternativeName: '', posterUrl: '', year: null, genres: [] };
        }
        return {
            id: movieData.id || movieData.kinopoiskId || movieId,
            name: movieData.name || movieData.movieTitle || '',
            alternativeName: movieData.alternativeName || movieData.movieTitleRu || '',
            posterUrl: movieData.posterUrl || movieData.posterPath || '',
            year: movieData.year || movieData.releaseYear || null,
            genres: movieData.genres || []
        };
    }

    /**
     * Get recent ratings with full movie data
     * @param {string} userId - User ID
     * @param {number} limit - Maximum number of ratings to return
     * @param {number} offset - Number of (deduplicated) ratings to skip
     * @param {{throwOnError?: boolean, rating?: number|null}} [options] - throwOnError rethrows read failures
     *   instead of returning an empty list that looks like "no ratings"; rating keeps only
     *   that (rounded) score, matching the profile rating distribution
     * @returns {Promise<Array>} - Array of rating objects with movie data
     */
    async getRecentRatings(userId, limit = 10, offset = 0, { throwOnError = false, rating = null, onlyMovieIds = null, knownMovies = null } = {}) {
        try {
            if (!userId) {
                throw new Error('User ID is required');
            }

            const sortedRatings = await this.getSortedUniqueRatings(userId);
            const uniqueRatings = sortedRatings.filter(item =>
                (rating == null || ProfileService.normalizeRatingValue(item.rating) === Number(rating))
                && (!onlyMovieIds || onlyMovieIds.has(String(item.movieId))));
            // Copies: the shared snapshot must not collect `movie` fields.
            const pagedRatings = uniqueRatings.slice(offset, offset + limit).map(rating => ({ ...rating }));
            if (pagedRatings.length === 0) {
                return [];
            }

            const movieIds = [...new Set(pagedRatings.map(r => r.movieId).filter(Boolean))];
            // Films the page has already read cost no second read.
            const unknownIds = movieIds.filter(movieId => !knownMovies?.[movieId]);
            const cachedMovies = unknownIds.length > 0
                ? await this.movieCacheService.getLibraryFilms(unknownIds)
                : {};
            movieIds.forEach(movieId => { if (knownMovies?.[movieId]) cachedMovies[movieId] = knownMovies[movieId]; });

            // Movies missing from the shared and local caches: a rating document may
            // carry its own title/poster; only the rest go to the Kinopoisk API, a few
            // at a time instead of one after another.
            const missingIds = movieIds.filter(movieId => {
                if (cachedMovies[movieId]) return false;
                const rating = pagedRatings.find(r => r.movieId === movieId);
                return !rating?.movieTitle;
            });
            const fetchedMovies = await this.fetchMissingMovies(missingIds);

            for (const ratingData of pagedRatings) {
                if (!ratingData.movieId) continue;
                const movieData = cachedMovies[ratingData.movieId]
                    || fetchedMovies.get(ratingData.movieId)
                    || (ratingData.movieTitle
                        ? { name: ratingData.movieTitle, posterPath: ratingData.posterPath || '' }
                        : null);
                ratingData.movie = ProfileService.toRatingMovie(ratingData.movieId, movieData);
            }

            return pagedRatings;
        } catch (error) {
            console.error('Error getting recent ratings:', error);
            if (throwOnError) throw error;
            return [];
        }
    }

    /**
     * Loads movies absent from every cache through the Kinopoisk API with bounded
     * concurrency. Failures leave the movie out (the card shows a placeholder).
     * @param {Array<number|string>} movieIds
     * @returns {Promise<Map>} movieId -> movie data
     */
    async fetchMissingMovies(movieIds) {
        const result = new Map();
        if (!movieIds.length) return result;
        const kinopoiskService = this.firebaseManager.getKinopoiskService?.();
        if (!kinopoiskService?.getMovieById) return result;

        const queue = movieIds.slice();
        const worker = async () => {
            while (queue.length > 0) {
                const movieId = queue.shift();
                try {
                    const movieData = await kinopoiskService.getMovieById(movieId);
                    if (!movieData) continue;
                    result.set(movieId, movieData);
                    await this.movieCacheService.cacheMovie(movieData, true);
                } catch (error) {
                    console.warn(`Could not fetch movie ${movieId} from API:`, error);
                }
            }
        };
        const workers = Math.min(ProfileService.MOVIE_FETCH_CONCURRENCY, queue.length);
        await Promise.all(Array.from({ length: workers }, worker));
        return result;
    }

    /**
     * Get user statistics
     * @param {string} userId - User ID
     * @param {{throwOnError?: boolean}} [options] - throwOnError rethrows read failures
     *   instead of returning zero counters
     * @returns {Promise<Object>} - Statistics object
     */
    async getUserStatistics(userId, { throwOnError = false } = {}) {
        try {
            if (!userId) {
                throw new Error('User ID is required');
            }

            // Get ratings stats and counts from FavoriteService (watching and plan_to_watch)
            const [ratingsStats, watchingCount, watchlistCount] = await Promise.all([
                this.getRatingsStatistics(userId, { throwOnError }),
                this.favoriteService.getFavoritesCount(userId, 'watching'),
                this.favoriteService.getFavoritesCount(userId, 'plan_to_watch')
            ]);

            return {
                totalRatings: ratingsStats.totalRatings,
                averageRating: ratingsStats.averageRating,
                ratingDistribution: ratingsStats.ratingDistribution,
                // We map 'watching' count to 'favoritesCount' because the frontend expects this property name
                // The label in the UI will be updated to "Watching" via locales
                favoritesCount: watchingCount, 
                watchlistCount: watchlistCount
            };
        } catch (error) {
            console.error('Error getting user statistics:', error);
            if (throwOnError) throw error;
            return {
                totalRatings: 0,
                averageRating: 0,
                ratingDistribution: [],
                favoritesCount: 0,
                watchlistCount: 0
            };
        }
    }

    /**
     * Get ratings statistics
     * @param {string} userId - User ID
     * @param {{throwOnError?: boolean}} [options]
     * @returns {Promise<Object>} - Ratings statistics
     */
    async getRatingsStatistics(userId, { throwOnError = false } = {}) {
        try {
            // One rating per movie, like the ratings list, so a score's count equals the cards its filter
            // shows. Legacy documents may store the score as a string.
            const scores = (await this.getSortedUniqueRatings(userId)).map(({ rating }) => Number(rating)).filter(score => score > 0);
            const totalRatings = scores.length;
            const averageRating = totalRatings > 0
                ? Math.round((scores.reduce((sum, score) => sum + score, 0) / totalRatings) * 10) / 10
                : 0;
            const ratingDistribution = Array.from({ length: 10 }, (_, index) => ({
                rating: index + 1,
                count: scores.filter(score => ProfileService.normalizeRatingValue(score) === index + 1).length
            }));

            return {
                totalRatings,
                averageRating,
                ratingDistribution
            };
        } catch (error) {
            console.error('Error getting ratings statistics:', error);
            if (throwOnError) throw error;
            return {
                totalRatings: 0,
                averageRating: 0,
                ratingDistribution: []
            };
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = ProfileService;
} else {
    window.ProfileService = ProfileService;
}
