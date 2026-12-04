/**
 * @deprecated Legacy service for managing the separate 'watchlist' Firestore collection.
 * Do NOT use for new features. Use FavoriteService instead (unified 'favorites' collection with status='plan_to_watch').
 */
class WatchlistService {
    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'watchlist';
    }

    /**
     * Remove a movie from user's watchlist
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<boolean>} - Success status
     */
    async removeFromWatchlist(userId, movieId) {
        try {
            if (!userId) {
                throw new Error('User ID is required');
            }

            if (!movieId) {
                throw new Error('Movie ID is required');
            }

            const docId = `${userId}_${movieId}`;
            const watchlistRef = this.db.collection(this.collection).doc(docId);
            
            const doc = await watchlistRef.get();
            if (!doc.exists) {
                return false; // Already not in watchlist
            }

            await watchlistRef.delete();
            return true;
        } catch (error) {
            console.error('Error removing from watchlist:', error);
            throw new Error(`Failed to remove from watchlist: ${error.message}`, { cause: error });
        }
    }

    /**
     * Check if a movie is in user's watchlist
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<boolean>} - True if movie is in watchlist
     */
    async isInWatchlist(userId, movieId) {
        try {
            if (!userId || !movieId) {
                return false;
            }

            const docId = `${userId}_${movieId}`;
            const watchlistRef = this.db.collection(this.collection).doc(docId);
            const snapshot = await watchlistRef.get();
            
            return snapshot.exists;
        } catch (error) {
            console.error('Error checking watchlist status:', error);
            return false;
        }
    }

    /**
     * Get count of movies in user's watchlist
     * @param {string} userId - User ID
     * @returns {Promise<number>} - Count of movies in watchlist
     */
    async getWatchlistCount(userId) {
        try {
            if (!userId) {
                return 0;
            }

            const query = this.db.collection(this.collection)
                .where('userId', '==', userId);
            
            const snapshot = await query.get();
            return snapshot.size;
        } catch (error) {
            console.error('Error getting watchlist count:', error);
            return 0;
        }
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = WatchlistService;
}
if (typeof window !== 'undefined') {
    window.WatchlistService = WatchlistService;
}

