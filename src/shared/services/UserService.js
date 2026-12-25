/**
 * UserService - Service for managing user profiles
 * Handles user profile creation, updates, and retrieval
 */
class UserService {
    constructor(firebaseManager) {
        this.db = firebaseManager.db;
        this.collection = 'users';
        this.PROFILE_CACHE_TTL_MS = 60 * 1000;
        this.PROFILE_CACHE_MAX_ENTRIES = 100;
        this._profileCache = new Map();
        this._profileInFlight = new Map();
    }

    invalidateProfileCache(userId = null) {
        if (userId) {
            this._profileCache.delete(userId);
            return;
        }
        this._profileCache.clear();
    }

    _cacheProfile(userId, profile) {
        if (!userId) return;
        if (this._profileCache.size >= this.PROFILE_CACHE_MAX_ENTRIES && !this._profileCache.has(userId)) {
            const oldestKey = this._profileCache.keys().next().value;
            if (oldestKey !== undefined) this._profileCache.delete(oldestKey);
        }
        this._profileCache.set(userId, {
            value: profile,
            expiresAt: Date.now() + this.PROFILE_CACHE_TTL_MS
        });
    }

    /** The profile document of a new account. */
    newProfile(userId, userData) {
        const displayName = userData.displayName || userData.name || 'Anonymous User';
        const nameParts = displayName.split(' ');
        const firstName = userData.firstName || nameParts[0] || '';
        const lastName = userData.lastName || nameParts.slice(1).join(' ') || '';
        const username = userData.username || this.generateUsernameFromEmail(userData.email) || 'user';

        return {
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
    }

    /**
     * The profile of an account that signs in, created when there is none. An existing one is left as its
     * owner keeps it: the name and the photo of the Google account are only what a profile starts with.
     * @param {Object} user - Firebase user
     * @returns {Promise<{profile: Object, created: boolean}>} rejects when the profile could not be read
     */
    async ensureUserProfile(user) {
        // Read anew: the administrator may have just approved the request this page remembers as waiting.
        const known = await this.getUserProfile(user.uid, { throwOnError: true, force: true });
        if (known) return { profile: known, created: false };
        const ref = this.db.collection(this.collection).doc(user.uid);
        const fresh = this.newProfile(user.uid, {
            displayName: user.displayName || user.email?.split('@')[0],
            photoURL: user.photoURL,
            email: user.email,
            createdAt: user.metadata?.creationTime
        });
        // Another page may be creating the same profile, with the name typed in the registration form.
        const result = await this.db.runTransaction(async transaction => {
            const doc = await transaction.get(ref);
            if (doc.exists) return { profile: { id: doc.id, ...doc.data() }, created: false };
            transaction.set(ref, fresh);
            return { profile: { id: user.uid, ...fresh }, created: true };
        });
        this._cacheProfile(user.uid, result.profile);
        return result;
    }

    /**
     * Create or update user profile
     * @param {string} userId - Firebase Auth user ID
     * @param {Object} userData - User data from Firebase Auth
     * @returns {Promise<Object>} - Created/updated user profile
     */
    async createOrUpdateUserProfile(userId, userData) {
        try {
            const userProfile = this.newProfile(userId, userData);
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
                const merged = { id: userId, ...existingData, ...updateData };
                this._cacheProfile(userId, merged);
                return merged;
            } else {
                await userRef.set(userProfile);
                const created = { id: userId, ...userProfile };
                this._cacheProfile(userId, created);
                return created;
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
    async getUserProfile(userId, { throwOnError = false, force = false } = {}) {
        if (!userId) return null;
        if (!force) {
            const cached = this._profileCache.get(userId);
            if (cached && cached.expiresAt > Date.now()) {
                return cached.value;
            }
            if (cached) this._profileCache.delete(userId);
        }

        try {
            let pending = !force ? this._profileInFlight.get(userId) : null;
            if (!pending) {
                const userRef = this.db.collection(this.collection).doc(userId);
                pending = userRef.get().then((userDoc) => {
                    const profile = userDoc.exists ? { id: userDoc.id, ...userDoc.data() } : null;
                    this._cacheProfile(userId, profile);
                    return profile;
                }).finally(() => {
                    if (this._profileInFlight.get(userId) === pending) {
                        this._profileInFlight.delete(userId);
                    }
                });
                this._profileInFlight.set(userId, pending);
            }
            return await pending;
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
            const updated = { id: userId, ...updatedDoc.data() };
            this._cacheProfile(userId, updated);
            return updated;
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
