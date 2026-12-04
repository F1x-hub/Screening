/**
 * UserService - Service for managing user profiles
 * Handles user profile creation, updates, and retrieval
 */
class UserService {
    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'users';
    }

    /**
     * Create or update user profile
     * @param {string} userId - Firebase Auth user ID
     * @param {Object} userData - User data from Firebase Auth
     * @returns {Promise<Object>} - Created/updated user profile
     */
    async createOrUpdateUserProfile(userId, userData) {
        try {
            const displayName = userData.displayName || userData.name || 'Anonymous User';
            const nameParts = displayName.split(' ');
            const firstName = userData.firstName || nameParts[0] || '';
            const lastName = userData.lastName || nameParts.slice(1).join(' ') || '';
            const username = userData.username || this.generateUsernameFromEmail(userData.email) || 'user';

            const userProfile = {
                userId,
                displayName,
                firstName,
                lastName,
                username,
                usernameLower: username.toLowerCase(),
                photoURL: userData.photoURL || userData.photo || '',
                photoPath: userData.photoPath || '',
                email: userData.email || '',
                createdAt: userData.createdAt || (typeof firebase !== 'undefined' && firebase.firestore ? firebase.firestore.FieldValue.serverTimestamp() : new Date()),
                updatedAt: (typeof firebase !== 'undefined' && firebase.firestore) ? firebase.firestore.FieldValue.serverTimestamp() : new Date(),
                bio: userData.bio || '',
                displayNameFormat: userData.displayNameFormat || 'fullname',
                topGenres: userData.topGenres || [],
                isAdmin: userData.isAdmin || false, // Admin status, defaults to false
                approvalStatus: 'pending', // Explicit approvalStatus for newly created accounts
                socialLinks: userData.socialLinks || {
                    twitter: '',
                    instagram: '',
                    facebook: ''
                },
                preferences: {
                    theme: userData.preferences?.theme || 'dark',
                    language: userData.preferences?.language || 'en',
                    notifications: userData.preferences?.notifications || true
                },
                stats: {
                    totalRatings: 0,
                    averageRating: 0,
                    favoritesCount: 0,
                    watchlistCount: 0,
                    joinDate: userData.createdAt || (typeof firebase !== 'undefined' && firebase.firestore ? firebase.firestore.FieldValue.serverTimestamp() : new Date())
                }
            };

            const userRef = this.db.collection(this.collection).doc(userId);
            const userDoc = await userRef.get();

            if (userDoc.exists) {
                const existingData = userDoc.data();
                const updateData = {
                    displayName: userProfile.displayName,
                    photoURL: userProfile.photoURL,
                    email: userProfile.email,
                    updatedAt: userProfile.updatedAt
                };

                if (userData.firstName !== undefined) updateData.firstName = userData.firstName;
                if (userData.lastName !== undefined) updateData.lastName = userData.lastName;
                if (userData.username !== undefined) {
                    updateData.username = userData.username;
                    updateData.usernameLower = userData.username.toLowerCase();
                }
                if (userData.usernameLower !== undefined) updateData.usernameLower = userData.usernameLower;
                if (userData.bio !== undefined) updateData.bio = userData.bio;
                if (userData.displayNameFormat !== undefined) updateData.displayNameFormat = userData.displayNameFormat;
                if (userData.photoPath !== undefined) updateData.photoPath = userData.photoPath;
                // Preserve isAdmin status - never override unless explicitly set
                if (userData.isAdmin !== undefined) updateData.isAdmin = userData.isAdmin;
                if (userData.socialLinks) {
                    updateData.socialLinks = {
                        ...(existingData.socialLinks || {}),
                        ...userData.socialLinks
                    };
                }
                if (userData.preferences) {
                    updateData.preferences = {
                        ...(existingData.preferences || {}),
                        ...userData.preferences
                    };
                }

                await userRef.update(updateData);
                return { id: userId, ...existingData, ...updateData };
            } else {
                await userRef.set(userProfile);
                return { id: userId, ...userProfile };
            }
        } catch (error) {
            console.error('Error creating/updating user profile:', error);
            throw new Error(`Failed to save user profile: ${error.message}`, { cause: error });
        }
    }

    /**
     * Generate username from email
     * @param {string} email - Email address
     * @returns {string} - Generated username
     */
    generateUsernameFromEmail(email) {
        if (!email) return 'user';
        const username = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_');
        return username || 'user';
    }

    /**
     * Get user profile by ID
     * @param {string} userId - User ID
     * @param {{throwOnError?: boolean}} [options] - throwOnError rethrows read failures
     *   so callers can tell "no profile" from "could not read"
     * @returns {Promise<Object|null>} - User profile or null
     */
    async getUserProfile(userId, { throwOnError = false } = {}) {
        try {
            const userRef = this.db.collection(this.collection).doc(userId);
            const userDoc = await userRef.get();

            if (userDoc.exists) {
                return { id: userDoc.id, ...userDoc.data() };
            }
            return null;
        } catch (error) {
            console.error('Error getting user profile:', error);
            if (throwOnError) throw error;
            return null;
        }
    }

    /**
     * Update user profile fields
     * @param {string} userId - User ID
     * @param {Object} updateData - Fields to update
     * @returns {Promise<Object>} - Updated user profile
     */
    async updateUserProfile(userId, updateData) {
        try {
            const userRef = this.db.collection(this.collection).doc(userId);
            const userDoc = await userRef.get();

            if (!userDoc.exists) {
                throw new Error('User profile not found');
            }

            const updatePayload = {
                ...updateData,
                updatedAt: (typeof firebase !== 'undefined' && firebase.firestore) ? firebase.firestore.FieldValue.serverTimestamp() : new Date()
            };

            if (updateData.username && !updateData.usernameLower) {
                updatePayload.usernameLower = updateData.username.toLowerCase();
            }

            await userRef.update(updatePayload);
            const updatedDoc = await userRef.get();
            return { id: userId, ...updatedDoc.data() };
        } catch (error) {
            console.error('Error updating user profile:', error);
            throw new Error(`Failed to update user profile: ${error.message}`, { cause: error });
        }
    }

    /**
     * Get multiple user profiles by IDs
     * @param {Array<string>} userIds - Array of user IDs
     * @returns {Promise<Array>} - Array of user profiles
     */
    async getUserProfilesByIds(userIds) {
        return (await this.getUserProfilesByIdsDetailed(userIds)).profiles;
    }

    /**
     * Like getUserProfilesByIds(), but reports which IDs could not be looked up.
     * Chunks of 10 IDs (the Firestore 'in' limit) run in parallel, and one failed
     * chunk no longer discards the profiles the other chunks returned.
     * @param {Array<string>} userIds
     * @returns {Promise<{profiles: Array<Object>, failedIds: Array<string>}>}
     */
    async getUserProfilesByIdsDetailed(userIds) {
        const ids = [...new Set((userIds || []).map(id => String(id || '').trim()).filter(Boolean))];
        const batchSize = 10;
        const batches = [];
        for (let i = 0; i < ids.length; i += batchSize) {
            batches.push(ids.slice(i, i + batchSize));
        }

        const results = await Promise.all(batches.map(async batch => {
            try {
                // documentId() indexes by the document ID directly, more reliable
                // than querying a 'userId' field even if it exists.
                const snapshot = await this.db.collection(this.collection)
                    .where(firebase.firestore.FieldPath.documentId(), 'in', batch)
                    .get();
                const profiles = [];
                snapshot.forEach(doc => profiles.push({ id: doc.id, ...doc.data() }));
                return { profiles, failedIds: [] };
            } catch (error) {
                console.error('Error getting user profiles by IDs:', error);
                return { profiles: [], failedIds: batch };
            }
        }));

        return {
            profiles: results.flatMap(result => result.profiles),
            failedIds: results.flatMap(result => result.failedIds)
        };
    }

    /**
     * Get user profile with statistics
     * @param {string} userId - User ID
     * @param {{throwOnError?: boolean}} [options]
     * @returns {Promise<Object>} - User profile with computed stats
     */
    async getUserProfileWithStats(userId, { throwOnError = false } = {}) {
        try {
            const userProfile = await this.getUserProfile(userId, { throwOnError });
            if (!userProfile) {
                return null;
            }

            if (!userProfile.firstName && userProfile.displayName) {
                const nameParts = userProfile.displayName.split(' ');
                userProfile.firstName = nameParts[0] || '';
                userProfile.lastName = nameParts.slice(1).join(' ') || '';
            }

            if (!userProfile.username && userProfile.email) {
                userProfile.username = this.generateUsernameFromEmail(userProfile.email);
            }

            if (userProfile.username && !userProfile.usernameLower) {
                userProfile.usernameLower = userProfile.username.toLowerCase();
            }

            if (!userProfile.socialLinks) {
                userProfile.socialLinks = {
                    twitter: '',
                    instagram: '',
                    facebook: ''
                };
            }

            userProfile.topGenres = Array.isArray(userProfile.topGenres) ? userProfile.topGenres : [];

            return userProfile;
        } catch (error) {
            console.error('Error getting user profile with stats:', error);
            if (throwOnError) throw error;
            return null;
        }
    }

    /**
     * Check if username is available
     * @param {string} username - Username to check
     * @param {string} currentUserId - Current user ID (to exclude from check)
     * @param {{throwOnError?: boolean}} [options] - throwOnError rethrows a failed lookup
     *   instead of reporting the name as taken
     * @returns {Promise<boolean>} - True if username is available
     */
    async isUsernameAvailable(username, currentUserId, { throwOnError = false } = {}) {
        try {
            if (!username || username.trim() === '') {
                return false;
            }

            const usernameLower = username.toLowerCase().trim();
            const query = this.db.collection(this.collection)
                .where('usernameLower', '==', usernameLower);

            const snapshot = await query.get();

            if (snapshot.empty) {
                return true;
            }

            if (snapshot.docs.length === 1 && snapshot.docs[0].id === currentUserId) {
                return true;
            }

            return false;
        } catch (error) {
            console.error('Error checking username availability:', error);
            if (throwOnError) throw error;
            return false;
        }
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = UserService;
}
if (typeof window !== 'undefined') {
    window.UserService = UserService;
}
