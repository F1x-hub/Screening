/**
 * AuthManager - Utility class for managing authentication state and tokens
 * Provides helper functions for working with chrome.storage.local auth data
 */
class AuthManager {
    // Storage keys for authentication data
    static STORAGE_KEYS = {
        USER: 'user',
        AUTH_TOKEN: 'authToken',
        AUTH_TOKEN_EXPIRY: 'authTokenExpiry',
        IS_AUTHENTICATED: 'isAuthenticated',
        TOKEN_VALIDATION_TIMESTAMP: 'tokenValidationTimestamp',
        AUTH_TIMESTAMP: 'authTimestamp',
        REFRESH_TOKEN: 'refreshToken'
    };

    /**
     * Get stored authentication data from chrome.storage.local
     * @returns {Promise<Object|null>} Auth data object or null if not authenticated
     */
    static async getAuthData() {
        return new Promise((resolve) => {
            chrome.storage.local.get([
                AuthManager.STORAGE_KEYS.USER,
                AuthManager.STORAGE_KEYS.AUTH_TOKEN,
                AuthManager.STORAGE_KEYS.AUTH_TOKEN_EXPIRY,
                AuthManager.STORAGE_KEYS.IS_AUTHENTICATED,
                AuthManager.STORAGE_KEYS.TOKEN_VALIDATION_TIMESTAMP,
                AuthManager.STORAGE_KEYS.REFRESH_TOKEN
            ], (result) => {
                if (chrome.runtime.lastError) {
                    console.error('[AuthManager] Error getting auth data:', chrome.runtime.lastError);
                    resolve(null);
                    return;
                }

                // Check if we have minimum required data
                if (!result.user || !result.isAuthenticated) {
                    resolve(null);
                    return;
                }

                resolve({
                    user: result.user,
                    authToken: result.authToken,
                    authTokenExpiry: result.authTokenExpiry,
                    isAuthenticated: result.isAuthenticated,
                    tokenValidationTimestamp: result.tokenValidationTimestamp,
                    refreshToken: result.refreshToken
                });
            });
        });
    }

    /**
     * Clear all authentication data from storage
     * @returns {Promise<void>}
     */
    static async clearAuthData() {
        return new Promise((resolve) => {
            chrome.storage.local.remove([
                AuthManager.STORAGE_KEYS.USER,
                AuthManager.STORAGE_KEYS.AUTH_TOKEN,
                AuthManager.STORAGE_KEYS.AUTH_TOKEN_EXPIRY,
                AuthManager.STORAGE_KEYS.IS_AUTHENTICATED,
                AuthManager.STORAGE_KEYS.TOKEN_VALIDATION_TIMESTAMP,
                AuthManager.STORAGE_KEYS.AUTH_TIMESTAMP,
                AuthManager.STORAGE_KEYS.REFRESH_TOKEN
            ], () => {
                if (chrome.runtime.lastError) {
                    console.error('[AuthManager] Error clearing auth data:', chrome.runtime.lastError);
                }
                console.log('[AuthManager] Auth data cleared');
                resolve();
            });
        });
    }

    /**
     * Quick synchronous check if user appears to be authenticated
     * This is a fast check that doesn't validate the token
     * @returns {Promise<boolean>}
     */
    static async isAuthenticated() {
        const authData = await AuthManager.getAuthData();
        return authData !== null && authData.isAuthenticated === true;
    }
}

// Make available globally
if (typeof window !== 'undefined') {
    window.AuthManager = AuthManager;
}
