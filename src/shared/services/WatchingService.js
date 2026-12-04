/**
 * @deprecated Legacy service for managing the separate 'watching' Firestore collection.
 * Do NOT use for new features. Use FavoriteService instead (unified 'favorites' collection with status='watching').
 */
class WatchingService {
    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'watching';
    }

    /**
     * Check if a movie is in user's watching list
     * @param {string} userId - User ID
     * @param {number} movieId - Kinopoisk movie ID
     * @returns {Promise<boolean>} - True if movie is in watching list
     */
    async isWatching(userId, movieId) {
        try {
            if (!userId || !movieId) {
                return false;
            }

            const docId = `${userId}_${movieId}`;
            const watchingRef = this.db.collection(this.collection).doc(docId);
            const snapshot = await watchingRef.get();
            
            return snapshot.exists;
        } catch (error) {
            console.error('Error checking watching status:', error);
            return false;
        }
    }

    /**
     * Get count of movies in user's watching list
     * @param {string} userId - User ID
     * @returns {Promise<number>} - Count of movies
     */
    async getWatchingCount(userId) {
        try {
            if (!userId) {
                return 0;
            }

            const query = this.db.collection(this.collection)
                .where('userId', '==', userId);
            
            const snapshot = await query.get();
            return snapshot.size;
        } catch (error) {
            console.error('Error getting watching count:', error);
            return 0;
        }
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = WatchingService;
}
if (typeof window !== 'undefined') {
    window.WatchingService = WatchingService;
}
