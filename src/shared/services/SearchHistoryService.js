/**
 * Search History Service
 * Manages search history storage and retrieval
 */
class SearchHistoryService {
    constructor() {
        this.storageKey = 'movieSearchHistory';
        this.maxHistoryItems = 10; // Maximum number of history items to store
    }

    /**
     * Add a search query to history
     * @param {string} query - Search query to add
     */
    async addToHistory(query) {
        const trimmedQuery = query?.trim();
        if (!trimmedQuery) return;
        try {
            const history = (await this.getHistory()).filter(item => item.query.toLowerCase() !== trimmedQuery.toLowerCase());
            await this.save([{ query: trimmedQuery, timestamp: Date.now(), id: this.generateId() }, ...history]);
        } catch (error) {
            console.error('SearchHistoryService: Error adding to history:', error);
        }
    }

    /**
     * Get search history
     * @returns {Promise<Array>} Array of history items, the newest first
     */
    async getHistory() {
        try {
            const result = await chrome.storage.local.get([this.storageKey]);
            return (result[this.storageKey] || []).sort((a, b) => b.timestamp - a.timestamp);
        } catch (error) {
            console.error('SearchHistoryService: Error getting history:', error);
            return [];
        }
    }

    save(history) {
        return chrome.storage.local.set({ [this.storageKey]: history.slice(0, this.maxHistoryItems) });
    }

    /**
     * Remove a specific item from history
     * @param {string} itemId - ID of the item to remove
     * @returns {Promise<Array>} what was removed, for `restore`
     */
    removeFromHistory(itemId) {
        return this.remove(item => item.id === itemId);
    }

    /**
     * Clear all search history
     * @returns {Promise<Array>} what was removed, for `restore`
     */
    clearHistory() {
        return this.remove(() => true);
    }

    async remove(isUnwanted) {
        try {
            const history = await this.getHistory();
            await this.save(history.filter(item => !isUnwanted(item)));
            return history.filter(isUnwanted);
        } catch (error) {
            console.error('SearchHistoryService: Error removing from history:', error);
            return [];
        }
    }

    /**
     * Puts removed items back in their places; a query searched for again meanwhile stays the newer.
     * @param {Array} items
     */
    async restore(items) {
        try {
            const history = await this.getHistory();
            const known = new Set(history.map(item => item.query.toLowerCase()));
            await this.save([...history, ...items.filter(item => !known.has(item.query.toLowerCase()))]
                .sort((a, b) => b.timestamp - a.timestamp));
        } catch (error) {
            console.error('SearchHistoryService: Error restoring history:', error);
        }
    }

    /**
     * Generate unique ID for history items
     * @returns {string} Unique ID
     */
    generateId() {
        return Date.now().toString(36) + Math.random().toString(36).substr(2);
    }
}

// Make service available globally
window.SearchHistoryService = SearchHistoryService;
