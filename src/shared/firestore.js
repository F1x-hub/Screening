// Token validation constants
const TOKEN_VALIDATION_TTL = 24 * 60 * 60 * 1000; // 24 hours
const TOKEN_REFRESH_THRESHOLD = 2 * 60 * 60 * 1000; // 2 hours before expiration

class FirebaseManager {
    constructor() {
        this.db = null;
        this.rtdb = null;
        this.auth = null;
        this.user = null;
        this.isInitialized = false;
        this.isAuthReady = false;
        this.tokenRefreshTimeout = null; // For scheduled token refresh
        this.init();
    }

    init() {
        try {
            const firebaseConfig = {
                apiKey: "AIzaSyC6PI4cBRzn6KLVJ6ikensKus6LaulabO4",
                authDomain: "movielistdb-13208.firebaseapp.com",
                projectId: "movielistdb-13208",
                databaseURL: "https://movielistdb-13208-watchrooms-staging.firebaseio.com",
                storageBucket: "movielistdb-13208.firebasestorage.app",
                messagingSenderId: "532518163829",
                appId: "1:532518163829:web:36a6a62a14adc188f1af3c",
                measurementId: "G-ERR3F3Z7S4"
              };

            if (!firebase.apps.length) {
                firebase.initializeApp(firebaseConfig);
            }

            // Initialize Firestore
            this.db = firebase.firestore();
            FirebaseManager.askTheServer(firebase.firestore);
            
            try {
                this.db.settings({
                    cacheSizeBytes: firebase.firestore.CACHE_SIZE_UNLIMITED,
                    useFetchStreams: false,
                    // A field without a value is left out; without this the whole write is refused.
                    ignoreUndefinedProperties: true,
                    merge: true
                });
            } catch (e) {
                console.warn('[Firestore] settings already applied or failed:', e.message);
            }

            this.auth = firebase.auth();
            this.isInitialized = true;

            this.auth.onAuthStateChanged((user) => {
                this.user = user;
                this.isAuthReady = true;
                this.onAuthStateChanged(user);
            });

            // Listen for cross-tab/cross-context auth state changes via chrome.storage
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
                chrome.storage.onChanged.addListener(async (changes, namespace) => {
                    if (namespace === 'local' && (changes.user !== undefined || changes.isAuthenticated !== undefined)) {
                        const newStorageUser = changes.user ? changes.user.newValue : null;

                        const currentUid = this.user ? this.user.uid : null;
                        const newUid = newStorageUser ? newStorageUser.uid : null;

                        if (currentUid !== newUid) {
                            if (!newStorageUser) {
                                this.user = null;
                                if (this.auth && this.auth.currentUser) {
                                    try {
                                        await this.auth.signOut();
                                    } catch {
                                        // Ignore signOut error during cross-tab sync
                                    }
                                }
                            } else {
                                if (this.auth && this.auth.currentUser && this.auth.currentUser.uid === newUid) {
                                    this.user = this.auth.currentUser;
                                } else {
                                    this.user = newStorageUser;
                                }
                            }

                            window.dispatchEvent(new CustomEvent('authStateChanged', {
                                detail: { user: this.user, isAuthenticated: !!this.user, source: 'cross_tab_sync' }
                            }));
                        }
                    }
                });
            }
        } catch (error) {
            console.error('Firebase initialization error:', error);
            this.isInitialized = false;
        }
    }

    /** How long a read refused for want of a connection is tried again. */
    static READ_RETRY_MS = 8000;

    /**
     * Every Firestore read of the extension. Nothing is stored on disk, so without a server the SDK answers
     * a query with an empty list, which a page would show as «ничего нет»: queries are asked of the server
     * and fail without it, as reads of one document do. After a broken connection the SDK refuses reads at
     * once and waits longer and longer (up to a minute) before it connects again, so such a read is tried
     * again over a connection opened anew.
     */
    static askTheServer({ Query, DocumentReference }) {
        let connection = 0;
        let connecting = null;
        for (const [type, usual] of [[Query, { source: 'server' }], [DocumentReference, undefined]]) {
            const { get } = type.prototype;
            type.prototype.get = function (options = usual) {
                let used;
                return FirebaseManager.keepReading(() => {
                    used = connection;
                    return get.call(this, options);
                }, () => {
                    // Reads that failed together open one new connection, and a late one does not break it.
                    if (used === connection) {
                        connection += 1;
                        connecting = this.firestore.disableNetwork().then(() => this.firestore.enableNetwork());
                    }
                    return connecting;
                });
            };
        }
    }

    /** Tries a read again while the connection is broken, for READ_RETRY_MS at most, before the page hears of it. */
    static async keepReading(read, reconnect = null) {
        const until = Date.now() + FirebaseManager.READ_RETRY_MS;
        for (let pause = 500; ; pause *= 2) {
            try {
                return await read();
            } catch (error) {
                if (error.code !== 'unavailable' || !navigator.onLine || Date.now() + pause > until) throw error;
                await new Promise(resolve => setTimeout(resolve, pause));
                await reconnect?.();
            }
        }
    }

    /**
     * A read through Firestore's REST API, tried again like any other. The SDK reads documents whole, and a
     * film weighs tens of kilobytes, so lists ask here for the fields they show. No sign-in is sent: only
     * for collections that anyone may read.
     * @param {'batchGet'|'runQuery'} method
     * @param {Function} body - gets the path of the documents, returns the request
     * @throws when the server did not answer
     */
    static askRest(method, body) {
        const documents = `projects/${firebase.app().options.projectId}/databases/(default)/documents`;
        const request = JSON.stringify(body(documents));
        return FirebaseManager.keepReading(async () => {
            const response = await fetch(`https://firestore.googleapis.com/v1/${documents}:${method}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: request,
                signal: AbortSignal.timeout(FirebaseManager.READ_RETRY_MS)
            }).catch(error => ({ status: error.name }));
            if (response.ok) return response.json();
            // No answer, too many requests or a server in trouble passes; anything else does not.
            const code = Number(response.status) < 500 && response.status !== 429 ? 'failed-precondition' : 'unavailable';
            const reason = await response.text?.().catch(() => '');
            throw Object.assign(new Error(`Firestore ${method}: ${response.status} ${reason || ''}`.trim()), { code });
        });
    }

    /**
     * Named fields of many documents.
     * @param {string} collectionId
     * @param {string[]} ids
     * @param {string[]} [fields] - `a.b` names a field of a map; every field without it
     * @returns {Promise<Map<string, Object|null>>} by ID; null: there is no such document
     * @throws when the server did not answer
     */
    async readFields(collectionId, ids, fields) {
        const found = new Map();
        const PART = 300;
        await Promise.all(Array.from({ length: Math.ceil(ids.length / PART) }, async (_, index) => {
            const part = ids.slice(index * PART, (index + 1) * PART);
            const answer = await FirebaseManager.askRest('batchGet', documents => (
                { documents: part.map(id => `${documents}/${collectionId}/${id}`), mask: fields && { fieldPaths: fields } }));
            for (const { found: document, missing } of answer) {
                const name = document?.name || missing;
                if (name) found.set(FirebaseManager.documentId(name), document ? FirebaseManager.plainFields(document) : null);
            }
        }));
        return found;
    }

    /**
     * The documents a query finds, with the named fields alone.
     * @param {string} collectionId
     * @param {Object} query
     * @param {Array} [query.where] - [field, operator, value] with ==, in, >= or <= of the SDK; all of them hold
     * @param {Array} [query.orderBy] - [field, 'asc' or 'desc']; `__name__` is the document's ID, the rest are among `fields`
     * @param {number} [query.limit]
     * @param {Object[]} [query.after] - `next` of the part before
     * @param {string[]} [fields] - every field without it
     * @returns {Promise<{rows: Object[], next: Object[]|null}>} rows are `{ id, ...fields }`; next: there is more after `limit`
     * @throws when the server did not answer
     */
    async queryFields(collectionId, { where = [], orderBy = [], limit, after }, fields) {
        const OPERATORS = { '==': 'EQUAL', in: 'IN', '>=': 'GREATER_THAN_OR_EQUAL', '<=': 'LESS_THAN_OR_EQUAL' };
        const field = fieldPath => ({ fieldPath });
        const answer = await FirebaseManager.askRest('runQuery', () => ({ structuredQuery: {
            from: [{ collectionId }],
            select: fields && { fields: fields.map(field) },
            where: where.length ? { compositeFilter: { op: 'AND', filters: where.map(([name, operator, value]) => (
                { fieldFilter: { field: field(name), op: OPERATORS[operator], value: FirebaseManager.restValue(value) } })) } } : undefined,
            orderBy: orderBy.map(([name, direction]) => ({ field: field(name), direction: direction === 'asc' ? 'ASCENDING' : 'DESCENDING' })),
            limit: limit && limit + 1,
            startAt: after ? { values: after, before: false } : undefined
        } }));
        const found = answer.flatMap(({ document }) => document || []);
        const documents = found.slice(0, limit);
        const last = documents.at(-1);
        return {
            rows: documents.map(document => ({ ...FirebaseManager.plainFields(document), id: FirebaseManager.documentId(document.name) })),
            next: found.length > documents.length
                ? orderBy.map(([name]) => (name === '__name__' ? { referenceValue: last.name } : last.fields[name]))
                : null
        };
    }

    static documentId(name) {
        return name.slice(name.lastIndexOf('/') + 1);
    }

    /** A plain value in the REST form. */
    static restValue(value) {
        if (Array.isArray(value)) return { arrayValue: { values: value.map(FirebaseManager.restValue) } };
        if (value instanceof Date) return { timestampValue: value.toISOString() };
        if (typeof value === 'boolean') return { booleanValue: value };
        if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
        return { stringValue: value };
    }

    /** The REST form of a map's fields as plain values; a time stays ISO text. */
    static plainFields({ fields = {} }) {
        const plain = value => {
            const [[type, raw]] = Object.entries(value);
            if (type === 'integerValue' || type === 'doubleValue') return Number(raw);
            if (type === 'mapValue') return FirebaseManager.plainFields(raw);
            if (type === 'arrayValue') return (raw.values || []).map(plain);
            return raw;
        };
        return Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, plain(value)]));
    }

    /**
     * Returns the dedicated watch-room Realtime Database only when a room flow
     * explicitly needs it. Normal pages keep using Firestore and never create
     * an RTDB connection.
     */
    getRealtimeDatabase() {
        if (!this.isInitialized || !this.auth) {
            throw new Error('Firebase is not initialized');
        }
        if (typeof firebase === 'undefined' || typeof firebase.database !== 'function') {
            throw new Error('Realtime Database SDK is not loaded');
        }
        if (!firebase.apps?.[0]?.options?.databaseURL) {
            throw new Error('Realtime Database URL is not configured');
        }
        if (!this.rtdb) {
            this.rtdb = firebase.database();
        }
        return this.rtdb;
    }

    async shouldValidateToken() {
        // Check if token validation is needed (more than 24 hours since last validation)
        try {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                const result = await chrome.storage.local.get(['tokenValidationTimestamp']);
                if (!result.tokenValidationTimestamp) {
                    return true; // No validation timestamp, need to validate
                }
                const timeSinceValidation = Date.now() - result.tokenValidationTimestamp;
                return timeSinceValidation >= TOKEN_VALIDATION_TTL; // More than 24 hours
            }
        } catch (error) {
            console.error('[FirebaseManager] Error checking token validation timestamp:', error);
        }
        return true; // Default to validating if we can't check
    }

    scheduleTokenRefresh(user) {
        // Clear any existing scheduled refresh
        if (this.tokenRefreshTimeout) {
            clearTimeout(this.tokenRefreshTimeout);
            this.tokenRefreshTimeout = null;
        }

        // Schedule background token refresh 1-2 hours before 24-hour validation expires
        if (typeof chrome !== 'undefined' && chrome.storage && user) {
            chrome.storage.local.get(['tokenValidationTimestamp'], async (result) => {
                if (result.tokenValidationTimestamp) {
                    const timeSinceValidation = Date.now() - result.tokenValidationTimestamp;
                    const timeUntilExpiry = TOKEN_VALIDATION_TTL - timeSinceValidation;
                    const refreshTime = timeUntilExpiry - TOKEN_REFRESH_THRESHOLD; // 2 hours before expiry

                    if (refreshTime > 0 && refreshTime < TOKEN_VALIDATION_TTL) {
                        // console.log(`[FirebaseManager] Scheduling token refresh in ${Math.round(refreshTime / 1000 / 60)} minutes`);
                        this.tokenRefreshTimeout = setTimeout(async () => {
                            try {
                                // Refresh token in background
                                const token = await user.getIdToken();
                                const tokenResult = await user.getIdTokenResult();
                                const expiryTime = tokenResult.expirationTime ? new Date(tokenResult.expirationTime).getTime() : Date.now() + (55 * 60 * 1000);
                                
                                await chrome.storage.local.set({
                                    authToken: token,
                                    authTokenExpiry: expiryTime,
                                    tokenValidationTimestamp: Date.now(),
                                    refreshToken: user.refreshToken
                                });
                                
                                // console.log('[FirebaseManager] Token refreshed in background, expires at:', new Date(expiryTime));
                                
                                // Schedule next refresh
                                this.scheduleTokenRefresh(user);
                            } catch (error) {
                                console.error('[FirebaseManager] Error refreshing token in background:', error);
                            }
                        }, refreshTime);
                    }
                }
            });
        }
    }

    async onAuthStateChanged(user) {
        // Sync auth state to chrome.storage for cross-page consistency
        try {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                const storageData = {
                    user: user ? {
                        uid: user.uid,
                        email: user.email,
                        displayName: user.displayName,
                        photoURL: user.photoURL
                    } : null,
                    isAuthenticated: !!user,
                    authTimestamp: Date.now(),
                    refreshToken: user ? user.refreshToken : null
                };

                // If user is authenticated, get and store the auth token
                if (user && typeof user.getIdToken === 'function') {
                    try {
                        const needsValidation = await this.shouldValidateToken();
                        const cachedData = await chrome.storage.local.get(['authToken', 'authTokenExpiry']);
                        const now = Date.now();
                        
                        // Check if cached token is still valid (not expired)
                        const cachedTokenValid = cachedData.authToken && 
                                                cachedData.authTokenExpiry && 
                                                now < cachedData.authTokenExpiry;
                        
                        if (!needsValidation && cachedTokenValid) {
                            // Use cached token if validation is not needed and token is still valid
                            storageData.authToken = cachedData.authToken;
                            storageData.authTokenExpiry = cachedData.authTokenExpiry;
                            // console.log('[FirebaseManager] Using cached auth token (validation not needed)');
                        } else if (!needsValidation && !cachedTokenValid) {
                            // Token expired but validation is still valid, refresh token without server validation
                            const token = await user.getIdToken(false);
                            const tokenResult = await user.getIdTokenResult(false);
                            const expiryTime = tokenResult.expirationTime ? new Date(tokenResult.expirationTime).getTime() : Date.now() + (55 * 60 * 1000);
                            storageData.authToken = token;
                            storageData.authTokenExpiry = expiryTime;
                            // console.log('[FirebaseManager] Auth token refreshed (without server validation), expires at:', new Date(expiryTime));
                        } else {
                            // Need full validation - call getIdToken() which may check with server
                            const token = await user.getIdToken();
                            const tokenResult = await user.getIdTokenResult();
                            const expiryTime = tokenResult.expirationTime ? new Date(tokenResult.expirationTime).getTime() : Date.now() + (55 * 60 * 1000);
                            storageData.authToken = token;
                            storageData.authTokenExpiry = expiryTime;
                            storageData.tokenValidationTimestamp = Date.now();
                            // console.log('[FirebaseManager] Auth token validated and saved to chrome.storage, expires at:', new Date(expiryTime));
                            
                            // Schedule background token refresh
                            this.scheduleTokenRefresh(user);
                        }
                    } catch (tokenError) {
                        console.error('[FirebaseManager] Error getting auth token:', tokenError);
                    }
                } else {
                    // Clear token if user is logged out or user object is invalid
                    storageData.authToken = null;
                    storageData.authTokenExpiry = null;
                    storageData.tokenValidationTimestamp = null;
                    // Clear scheduled refresh
                    if (this.tokenRefreshTimeout) {
                        clearTimeout(this.tokenRefreshTimeout);
                        this.tokenRefreshTimeout = null;
                    }
                }

                await chrome.storage.local.set(storageData);
            }
        } catch (error) {
            console.log('Could not sync auth state to storage:', error);
        }

        const event = new CustomEvent('authStateChanged', { 
            detail: { user: user, isAuthenticated: !!user } 
        });
        window.dispatchEvent(event);
    }

    async updateAuthProfile({ displayName, photoURL }) {
        const user = this.getCurrentUser();
        if (!user) throw new Error('No authenticated user');
        
        const updateData = {};
        if (displayName !== undefined) {
            updateData.displayName = displayName;
        }
        if (photoURL !== undefined) {
            if (photoURL && photoURL.length > 2048) {
                console.warn('Photo URL is too long for Firebase Auth. Skipping photoURL update in auth profile.');
            } else {
                updateData.photoURL = photoURL;
            }
        }
        
        if (Object.keys(updateData).length > 0) {
            await user.updateProfile(updateData);
        await user.reload();
        }
        
        this.user = this.auth.currentUser;
        await this.onAuthStateChanged(this.user);
        return this.user;
    }

    /**
     * Confirms the current password without changing anything, so a caller can
     * reject a wrong password before it writes other data.
     */
    async reauthenticateWithPassword(currentPassword) {
        const user = this.getCurrentUser();
        if (!user || !user.email) throw new Error('No email user');
        const credential = firebase.auth.EmailAuthProvider.credential(user.email, currentPassword);
        await user.reauthenticateWithCredential(credential);
        return true;
    }

    /** Sets a new password; call reauthenticateWithPassword() shortly before. */
    async updatePassword(newPassword) {
        const user = this.getCurrentUser();
        if (!user) throw new Error('No authenticated user');
        await user.updatePassword(newPassword);
        return true;
    }

    /**
     * Object name for a profile image. `versioned` gives every upload its own name,
     * so the stored document keeps pointing at a complete file until it is updated
     * (the caller deletes the previous object afterwards) and the year-long
     * Cache-Control never serves an old image under a reused URL.
     */
    static profileImagePath(folder, uid, baseName, file, versioned) {
        if (!versioned) return `${folder}/${uid}/${baseName}.jpg`;
        const extension = {
            'image/png': 'png',
            'image/webp': 'webp',
            'image/gif': 'gif'
        }[String(file?.type || '').toLowerCase()] || 'jpg';
        return `${folder}/${uid}/${baseName}_${Date.now()}.${extension}`;
    }

    async uploadAvatar(file, { versioned = false } = {}) {
        const user = this.getCurrentUser();
        if (!user) throw new Error('No authenticated user');

        try {
            const token = await user.getIdToken();
            const bucket = 'movielistdb-13208.firebasestorage.app';
            const objectPath = FirebaseManager.profileImagePath('avatars', user.uid, 'profile', file, versioned);
            
            const uploadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o?name=${encodeURIComponent(objectPath)}&uploadType=media`;
            
            /* console.log('Uploading file:', {
                size: file.size,
                type: file.type || 'image/jpeg',
                path: objectPath
            }); */
            
            const res = await fetch(uploadUrl, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': file.type || 'image/jpeg'
                },
                body: file
            });

            if (!res.ok) {
                const errorText = await res.text();
                console.error('Upload error response:', errorText);
                console.error('Upload URL:', uploadUrl);
                console.error('User UID:', user.uid);
                throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
            }

            const info = await res.json();
            // console.log('Upload success, response:', info);
            
            if (info.size && parseInt(info.size) !== file.size) {
                console.warn('File size mismatch! Uploaded:', info.size, 'bytes, Expected:', file.size, 'bytes');
            }
            
            if (info.contentType && info.contentType !== (file.type || 'image/jpeg')) {
                console.warn('Content type mismatch! Uploaded:', info.contentType, 'Expected:', file.type || 'image/jpeg');
            }
            
            const uploadedPath = info.name || objectPath;
            let photoURL;
            if (info && info.downloadTokens && info.downloadTokens.length > 0) {
                const tokenParam = Array.isArray(info.downloadTokens) ? info.downloadTokens[0] : info.downloadTokens;
                photoURL = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media&token=${tokenParam}`;
            } else if (info && info.downloadTokens) {
                photoURL = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media&token=${info.downloadTokens}`;
            } else {
                photoURL = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media`;
            }

            if (photoURL.length > 2048) {
                console.warn('Photo URL is too long for Firebase Auth. Using Storage URL only.');
            }
            
            // Update metadata for cache control
            try {
                const metadataUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(objectPath)}`;
                await fetch(metadataUrl, {
                    method: 'PATCH',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        cacheControl: 'public, max-age=31536000'
                    })
                });
            } catch (metaError) {
                console.warn('Failed to update metadata:', metaError);
            }

            return {
                photoURL,
                photoPath: objectPath
            };
        } catch (e) {
            console.error('Avatar upload error:', e);
            throw e;
        }
    }

    async deleteProfilePhoto(photoPath) {
        if (!photoPath) return;

        try {
            const user = this.getCurrentUser();
            if (!user) throw new Error('No authenticated user');

            const token = await user.getIdToken();
            const bucket = 'movielistdb-13208.firebasestorage.app';
            const encodedPath = encodeURIComponent(photoPath);
            const url = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodedPath}`;
            
            const res = await fetch(url, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (!res.ok && res.status !== 404) {
                const errorText = await res.text();
                console.error('Delete error response:', errorText);
                throw new Error(`Failed to delete photo: ${res.status} ${res.statusText}`);
            }

            return true;
        } catch (error) {
            console.error('Error deleting profile photo:', error);
            throw error;
        }
    }

    async uploadCommentReactionAsset(file, reactionId) {
        const user = this.getCurrentUser();
        if (!user) throw new Error('No authenticated user');

        const allowedTypes = globalThis.CommentReactionService?.REACTION_ASSET_CONTENT_TYPES
            || ['image/png', 'image/webp', 'image/gif'];
        const maxSize = globalThis.CommentReactionService?.MAX_REACTION_ASSET_SIZE || (256 * 1024);
        const contentType = String(file?.type || '').toLowerCase();
        const normalizedId = String(reactionId || '').trim();
        if (!file || !allowedTypes.includes(contentType)) {
            throw new Error('Поддерживаются только PNG, WebP и GIF.');
        }
        if (!Number.isFinite(file.size) || file.size <= 0 || file.size > maxSize) {
            throw new Error('Размер изображения не должен превышать 256 КБ.');
        }
        if (!/^custom_[a-z0-9_-]{1,80}$/i.test(normalizedId)) {
            throw new Error('Некорректный идентификатор реакции.');
        }

        const extension = {
            'image/png': 'png',
            'image/webp': 'webp',
            'image/gif': 'gif'
        }[contentType];
        const objectPath = `comment_reaction_assets/${normalizedId}.${extension}`;
        const token = await user.getIdToken();
        const bucket = 'movielistdb-13208.firebasestorage.app';
        const uploadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o?name=${encodeURIComponent(objectPath)}&uploadType=media`;
        const response = await fetch(uploadUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': contentType
            },
            body: file
        });

        if (!response.ok) {
            throw new Error(`Не удалось загрузить изображение (${response.status}).`);
        }

        const info = await response.json();
        const uploadedPath = info.name || objectPath;
        const tokenValue = Array.isArray(info.downloadTokens)
            ? info.downloadTokens[0]
            : info.downloadTokens;
        const imageUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media${tokenValue ? `&token=${encodeURIComponent(tokenValue)}` : ''}`;

        try {
            const metadataUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}`;
            await fetch(metadataUrl, {
                method: 'PATCH',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ cacheControl: 'public, max-age=31536000' })
            });
        } catch (metadataError) {
            console.warn('Failed to update reaction asset metadata:', metadataError);
        }

        return {
            imageUrl,
            storagePath: uploadedPath,
            contentType,
            size: file.size
        };
    }

    async deleteCommentReactionAsset(storagePath) {
        const normalizedPath = String(storagePath || '').trim();
        if (!normalizedPath.startsWith('comment_reaction_assets/')
            || normalizedPath.includes('..')
            || normalizedPath.includes('\\')) return false;

        const user = this.getCurrentUser();
        if (!user) throw new Error('No authenticated user');
        const token = await user.getIdToken();
        const bucket = 'movielistdb-13208.firebasestorage.app';
        const url = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(normalizedPath)}`;
        const response = await fetch(url, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok && response.status !== 404) {
            throw new Error(`Не удалось удалить изображение (${response.status}).`);
        }
        return true;
    }

    async uploadBanner(file, { versioned = false } = {}) {
        const user = this.getCurrentUser();
        if (!user) throw new Error('No authenticated user');

        try {
            const token = await user.getIdToken();
            const bucket = 'movielistdb-13208.firebasestorage.app';
            const objectPath = FirebaseManager.profileImagePath('banners', user.uid, 'banner', file, versioned);
            
            const uploadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o?name=${encodeURIComponent(objectPath)}&uploadType=media`;
            
            /* console.log('Uploading banner:', {
                size: file.size,
                type: file.type || 'image/jpeg',
                path: objectPath
            }); */
            
            const res = await fetch(uploadUrl, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': file.type || 'image/jpeg'
                },
                body: file
            });

            if (!res.ok) {
                const errorText = await res.text();
                console.error('Upload error response:', errorText);
                throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
            }

            const info = await res.json();
            
            const uploadedPath = info.name || objectPath;
            let bannerURL;
            if (info && info.downloadTokens) {
                const tokenParam = Array.isArray(info.downloadTokens) ? info.downloadTokens[0] : info.downloadTokens;
                bannerURL = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media&token=${tokenParam}`;
            } else {
                bannerURL = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media`;
            }
            
            // Update metadata for cache control
            try {
                const metadataUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(objectPath)}`;
                await fetch(metadataUrl, {
                    method: 'PATCH',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        cacheControl: 'public, max-age=31536000'
                    })
                });
            } catch (metaError) {
                console.warn('Failed to update metadata:', metaError);
            }

            return {
                bannerURL,
                bannerPath: objectPath
            };
        } catch (e) {
            console.error('Banner upload error:', e);
            throw e;
        }
    }

    async signInWithGoogle() {
        try {
            if (!this.isInitialized) {
                throw new Error('Firebase not initialized');
            }

            return new Promise((resolve, reject) => {
                const manifest = chrome.runtime.getManifest();
                const clientId = manifest.oauth2.client_id;
                const scopes = manifest.oauth2.scopes.join(' ');
                const redirectUri = chrome.identity.getRedirectURL();

                const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
                authUrl.searchParams.set('client_id', clientId);
                authUrl.searchParams.set('response_type', 'token');
                authUrl.searchParams.set('redirect_uri', redirectUri);
                authUrl.searchParams.set('scope', scopes);

                const fail = message => reject(Object.assign(new Error(message), {
                    // Chrome's words for a window closed before the end and for a page that did not open.
                    code: /did not approve|access_denied/i.test(message) ? 'auth/popup-closed-by-user'
                        : /could not be loaded/i.test(message) ? 'auth/network-request-failed' : 'auth/internal-error'
                }));

                chrome.identity.launchWebAuthFlow(
                    {
                        url: authUrl.href,
                        interactive: true
                    },
                    (responseUrl) => {
                        if (chrome.runtime.lastError) {
                            fail(chrome.runtime.lastError.message);
                            return;
                        }

                        const params = new URLSearchParams(URL.parse(responseUrl)?.hash.substring(1));
                        const token = params.get('access_token');
                        if (!token) {
                            fail(params.get('error') || 'No access token in response');
                            return;
                        }

                        const credential = firebase.auth.GoogleAuthProvider.credential(null, token);
                        this.auth.signInWithCredential(credential)
                            .then(async (userCredential) => {
                                // Set tokenValidationTimestamp on successful login
                                if (typeof chrome !== 'undefined' && chrome.storage) {
                                    await chrome.storage.local.set({
                                        tokenValidationTimestamp: Date.now()
                                    });
                                }
                                resolve(userCredential.user);
                            })
                            .catch((error) => {
                                reject(error);
                            });
                    }
                );
            });
        } catch (error) {
            throw new Error(`Google Sign-In failed: ${error.message}`, { cause: error });
        }
    }

    async signOut() {
        try {
            await this.auth.signOut();
            try {
                if (chrome.identity && chrome.identity.clearAllCachedAuthTokens) {
                    chrome.identity.clearAllCachedAuthTokens(() => {});
                }
            } catch (e) {
                console.warn('clearAllCachedAuthTokens not supported or failed', e);
            }
            
            // Clear token validation timestamp and cancel scheduled refresh
            if (typeof chrome !== 'undefined' && chrome.storage) {
                await chrome.storage.local.set({
                    tokenValidationTimestamp: null
                });
            }
            
            if (this.tokenRefreshTimeout) {
                clearTimeout(this.tokenRefreshTimeout);
                this.tokenRefreshTimeout = null;
            }

            await this.clearProfileCaches();
        } catch (error) {
            throw new Error(`Sign out failed: ${error.message}`, { cause: error });
        }
    }

    /**
     * Server-side count of a collection, optionally of the documents with these values of fields.
     * The bundled compat SDK has no `count()`, so this uses the Firestore REST aggregation
     * endpoint: the same security rules apply (the user's ID token goes along once they are signed in), it
     * costs one read per thousand matching entries and downloads no document. Resolves to null when unavailable.
     * @param {string} collectionId
     * @param {{field: string, value: string|boolean}|Array<{field: string, value: string|boolean}>} [where]
     * @returns {Promise<number|null>}
     */
    async countDocuments(collectionId, where = []) {
        try {
            if (!this.db) return null;
            const filters = [where].flat().filter(Boolean);
            const query = filters.reduce((all, { field, value }) => all.where(field, '==', value), this.db.collection(collectionId));
            if (typeof query.count === 'function') {
                const snapshot = await query.count().get();
                return snapshot.data().count;
            }

            const user = this.getCurrentUser?.() || this.auth?.currentUser;
            const projectId = typeof firebase !== 'undefined' ? firebase.app?.().options?.projectId : null;
            if (!projectId) return null;

            const structuredQuery = { from: [{ collectionId }] };
            if (filters.length) {
                structuredQuery.where = { compositeFilter: { op: 'AND', filters: filters.map(({ field, value }) => (
                    { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: FirebaseManager.restValue(value) } })) } };
            }
            const idToken = await user?.getIdToken();
            const response = await fetch(
                `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runAggregationQuery`,
                {
                    method: 'POST',
                    headers: { ...(idToken && { Authorization: `Bearer ${idToken}` }), 'Content-Type': 'application/json' },
                    body: JSON.stringify({ structuredAggregationQuery: { structuredQuery, aggregations: [{ alias: 'total', count: {} }] } })
                }
            );
            if (!response.ok) return null;
            const rows = await response.json();
            const value = Array.isArray(rows) ? rows.find((row) => row?.result)?.result?.aggregateFields?.total?.integerValue : null;
            const total = Number(value);
            return Number.isFinite(total) ? total : null;
        } catch (error) {
            console.warn(`[FirebaseManager] Could not count ${collectionId}:`, error?.message || error);
            return null;
        }
    }

    /**
     * Removes profile-page and popup profile data so it does not outlive the session.
     */
    async clearProfileCaches() {
        try {
            const storage = typeof chrome !== 'undefined' ? chrome.storage?.local : null;
            if (!storage) return;
            const indexKey = 'profile_cache_index';
            const keys = new Set(['profile_cache', 'cached_is_admin', indexKey]);
            const indexResult = await storage.get([indexKey]);
            Object.keys(indexResult[indexKey] || {}).forEach(uid => keys.add(`profile_cache_${uid}`));
            let storedKeys;
            if (typeof storage.getKeys === 'function') {
                try {
                    storedKeys = await storage.getKeys();
                } catch {
                    storedKeys = Object.keys(await storage.get(null));
                }
            } else {
                storedKeys = Object.keys(await storage.get(null));
            }
            // Include legacy/orphaned entries that have no profile-cache index.
            storedKeys
                .filter(key => key.startsWith('profile_cache_') || key.startsWith('user_profile_'))
                .forEach(key => keys.add(key));
            await storage.remove([...keys]);
        } catch (error) {
            console.warn('Could not clear cached profiles on sign-out:', error);
        }
    }

    async signInWithEmail(email, password) {
        try {
            if (!this.isInitialized) {
                throw new Error('Firebase not initialized');
            }

            const userCredential = await this.auth.signInWithEmailAndPassword(email, password);
            // Set tokenValidationTimestamp on successful login
            if (typeof chrome !== 'undefined' && chrome.storage) {
                await chrome.storage.local.set({
                    tokenValidationTimestamp: Date.now()
                });
            }
            return userCredential.user;
        } catch (error) {
            throw new Error(`Email sign-in failed: ${error.message}`, { cause: error });
        }
    }

    async sendPasswordResetEmail(email) {
        if (!this.isInitialized || !this.auth) {
            throw new Error('Firebase not initialized');
        }
        await this.auth.sendPasswordResetEmail(email);
    }

    async createUserWithEmail(email, password) {
        try {
            if (!this.isInitialized) {
                throw new Error('Firebase not initialized');
            }

            const userCredential = await this.auth.createUserWithEmailAndPassword(email, password);
            // Set tokenValidationTimestamp on successful registration
            if (typeof chrome !== 'undefined' && chrome.storage) {
                await chrome.storage.local.set({
                    tokenValidationTimestamp: Date.now()
                });
            }
            return userCredential.user;
        } catch (error) {
            throw new Error(`User creation failed: ${error.message}`, { cause: error });
        }
    }

    async getRecords() {
        try {
            if (!this.isInitialized) {
                throw new Error('Firebase not initialized');
            }

            if (!this.user) {
                throw new Error('User not authenticated');
            }

            if (!this.db) {
                throw new Error('Database not available');
            }

            const querySnapshot = await this.db
                .collection('records')
                .where('userId', '==', this.user.uid)
                .orderBy('createdAt', 'desc')
                .get();

            const records = [];
            querySnapshot.forEach((doc) => {
                records.push({
                    id: doc.id,
                    ...doc.data()
                });
            });

            return records;
        } catch (error) {
            console.error('Error getting records:', error);
            throw error;
        }
    }

    isAuthenticated() {
        return !!this.user || !!(this.auth && this.auth.currentUser);
    }

    getCurrentUser() {
        // Return cached user or get from auth directly
        return this.user || (this.auth ? this.auth.currentUser : null);
    }

    /**
     * Achievements wait for a recompute: something they count changed for this user (a rating
     * or review, a bookmark, a film added to a collection, a finished game). The profile then
     * recomputes at once instead of every six hours, and Navigation recomputes in the
     * background on the pages that can (`src/shared/achievements/pendingSync.js`). The key
     * holds the time of the latest change, so a change made during a recompute survives it.
     */
    static achievementsPendingKey(uid) {
        return `achievementsPending_${uid}`;
    }

    markAchievementsPending(uid = this.getCurrentUser()?.uid) {
        if (!uid || typeof chrome === 'undefined' || !chrome.storage?.local) return;
        chrome.storage.local.set({ [FirebaseManager.achievementsPendingKey(uid)]: Date.now() }).catch?.(() => {});
    }

    /** Time of the latest change waiting for a recompute, or 0. */
    async achievementsPendingSince(uid) {
        if (!uid || typeof chrome === 'undefined' || !chrome.storage?.local) return 0;
        const key = FirebaseManager.achievementsPendingKey(uid);
        try {
            return Number((await chrome.storage.local.get(key))?.[key]) || 0;
        } catch {
            return 0;
        }
    }

    /** Clears the mark after a recompute that started once `since` was stored; a later change keeps it. */
    async clearAchievementsPending(uid, since) {
        if (!uid || typeof chrome === 'undefined' || !chrome.storage?.local) return;
        const key = FirebaseManager.achievementsPendingKey(uid);
        try {
            const current = Number((await chrome.storage.local.get(key))?.[key]) || 0;
            if (current && current <= since) await chrome.storage.local.remove(key);
        } catch { /* the next recompute clears it */ }
    }

    /**
     * The account whose sign-in this browser keeps, null for a guest. Firebase checks a kept sign-in
     * over the network, and what this browser has for the account can be on screen by then.
     */
    async savedUserId() {
        return (await this.savedUser())?.uid || null;
    }

    /** The same account as this browser keeps it: { uid, displayName, photoURL, … } or null. */
    async savedUser() {
        try {
            return (await chrome.storage.local.get('user')).user || null;
        } catch {
            return null;
        }
    }

    /**
     * The signed-in user once Firebase has settled, null for a guest. Without `timeoutMs` a saved
     * sign-in gets 15 seconds: Firebase checks it over the network, and an earlier answer would
     * show a signed-in user the guest's page.
     */
    async waitForAuthReady(timeoutMs = 0) {
        if (!this.isAuthReady && !timeoutMs) timeoutMs = await this.savedUserId() ? 15000 : 1000;
        if (this.isAuthReady) {
            return this.getCurrentUser();
        }

        return new Promise((resolve) => {
            let timer = null;
            let handler = null;
            let unsubscribe = null;

            const finish = () => {
                if (timer) clearTimeout(timer);
                if (handler) window.removeEventListener('authStateChanged', handler);
                if (unsubscribe) unsubscribe();
                resolve(this.getCurrentUser());
            };

            timer = setTimeout(finish, timeoutMs);

            handler = () => {
                finish();
            };
            window.addEventListener('authStateChanged', handler);

            if (this.auth && typeof this.auth.onAuthStateChanged === 'function') {
                unsubscribe = this.auth.onAuthStateChanged(() => {
                    finish();
                });
            }
        });
    }

    /**
     * Who opened the page: the user, or null for a guest. A saved sign-in that could not be
     * brought back in time is neither, so it fails like any other read without an answer.
     */
    async getVisitor() {
        const user = await this.waitForAuthReady();
        if (!user && !this.isAuthReady && await this.savedUserId()) {
            throw Object.assign(new Error('The saved sign-in was not restored in time'), { code: 'unavailable' });
        }
        return user;
    }

    // Report System Methods
    async addReport(text, file, pageUrl, context = null) {
        try {
            if (!this.isInitialized) throw new Error('Firebase not initialized');
            
            let photoUrl = null;
            let photoPath = null;
            const reportId = this.db.collection('reports').doc().id;

            if (file) {
                // Upload via REST API similar to uploadAvatar
                const bucket = 'movielistdb-13208.firebasestorage.app';
                const extension = file.name.split('.').pop() || 'jpg';
                photoPath = `reports/${reportId}/photo.${extension}`;
                
                const uploadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o?name=${encodeURIComponent(photoPath)}&uploadType=media`;
                
                let token = null;
                if (this.user) {
                    token = await this.user.getIdToken();
                }

                const headers = { 'Content-Type': file.type || `image/${extension}` };
                if (token) headers['Authorization'] = `Bearer ${token}`;

                const res = await fetch(uploadUrl, {
                    method: 'POST',
                    headers: headers,
                    body: file
                });

                if (!res.ok) {
                    const errorText = await res.text();
                    console.error('Report photo upload error response:', errorText);
                    throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
                }

                const info = await res.json();
                const uploadedPath = info.name || photoPath;
                
                if (info && info.downloadTokens) {
                    const tokenParam = Array.isArray(info.downloadTokens) ? info.downloadTokens[0] : info.downloadTokens;
                    photoUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media&token=${tokenParam}`;
                } else {
                    photoUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(uploadedPath)}?alt=media`;
                }
            }

            const reportData = {
                text: text || '',
                photoUrl: photoUrl,
                photoPath: photoPath,
                status: "pending",
                createdAt: firebase.firestore.FieldValue.serverTimestamp(),
                userId: this.user ? this.user.uid : null,
                pageUrl: pageUrl || window.location.href
            };

            if (context?.targetType === 'rating-review'
                && typeof context.targetRatingId === 'string'
                && Number.isInteger(Number(context.targetMovieId))
                && typeof context.targetAuthorId === 'string') {
                Object.assign(reportData, {
                    targetType: 'rating-review',
                    targetRatingId: context.targetRatingId,
                    targetMovieId: Number(context.targetMovieId),
                    targetAuthorId: context.targetAuthorId
                });
            }

            await this.db.collection('reports').doc(reportId).set(reportData);
            return { id: reportId, ...reportData };
        } catch (error) {
            console.error('Error adding report:', error);
            throw error;
        }
    }

    /** `onError`: the database closed the subscription, nothing comes after it. */
    listenToReports(callback, onError) {
        try {
            if (!this.isInitialized) throw new Error('Firebase not initialized');
            
            return this.db
                .collection('reports')
                .orderBy('createdAt', 'desc')
                .onSnapshot((querySnapshot) => {
                    const reports = [];
                    querySnapshot.forEach((doc) => {
                        reports.push({
                            id: doc.id,
                            ...doc.data()
                        });
                    });
                    callback(reports);
                }, onError);
        } catch (error) {
            console.error('Error listening to reports:', error);
            throw error;
        }
    }

    async updateReportStatus(reportId, status) {
        try {
            if (!this.isInitialized) throw new Error('Firebase not initialized');
            await this.db.collection('reports').doc(reportId).update({
                status: status,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            return true;
        } catch (error) {
            console.error('Error updating report status:', error);
            throw error;
        }
    }

    async deleteReport(reportId, photoPath) {
        try {
            if (!this.isInitialized) throw new Error('Firebase not initialized');
            
            // Delete the photo only at the path addReport() writes: `photoPath` comes from a
            // document any visitor can create, and the admin's token may delete other folders.
            const ownPhoto = new RegExp(`^reports/${String(reportId).replace(/[^\w-]/g, '')}/photo\\.[^/]+$`);
            if (photoPath && ownPhoto.test(photoPath)) {
                try {
                    const bucket = 'movielistdb-13208.firebasestorage.app';
                    const encodedPath = encodeURIComponent(photoPath);
                    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodedPath}`;
                    
                    let token = null;
                    if (this.user) {
                        token = await this.user.getIdToken();
                    }
                    
                    const headers = {};
                    if (token) headers['Authorization'] = `Bearer ${token}`;

                    const res = await fetch(url, {
                        method: 'DELETE',
                        headers: headers
                    });

                    if (!res.ok && res.status !== 404) {
                        console.error('Failed to delete report photo:', await res.text());
                    }
                } catch (photoError) {
                    console.error('Error deleting report photo:', photoError);
                }
            }

            await this.db.collection('reports').doc(reportId).delete();
            return true;
        } catch (error) {
            console.error('Error deleting report:', error);
            throw error;
        }
    }

    // Get service instances
    getMovieCacheService() {
        if (!this.movieCacheService) {
            this.movieCacheService = new MovieCacheService(this);
        }
        return this.movieCacheService;
    }

    getRatingService() {
        if (!this.ratingService) {
            if (typeof RatingService === 'undefined') {
                throw new Error('RatingService class not found. Check if RatingService.js is loaded.');
            }
            this.ratingService = new RatingService(this);
            // A page closed in the middle of saving a rating left the rest to this one.
            this.waitForAuthReady()
                .then(user => user && this.ratingService.finishSaves(user))
                .catch(error => console.warn('[FirebaseManager] An unfinished rating save was not ended:', error));
        }
        return this.ratingService;
    }

    getSeriesEpisodeRatingService() {
        if (!this.seriesEpisodeRatingService) {
            if (typeof SeriesEpisodeRatingService === 'undefined') {
                throw new Error('SeriesEpisodeRatingService class not found. Check if SeriesEpisodeRatingService.js is loaded.');
            }
            this.seriesEpisodeRatingService = new SeriesEpisodeRatingService(this);
        }
        return this.seriesEpisodeRatingService;
    }

    getCommentReactionService() {
        if (!this.commentReactionService) {
            if (typeof CommentReactionService === 'undefined') {
                throw new Error('CommentReactionService class not found. Check if CommentReactionService.js is loaded.');
            }
            this.commentReactionService = new CommentReactionService(this);
        }
        return this.commentReactionService;
    }

    getUserService() {
        if (!this.userService) {
            if (typeof UserService === 'undefined') {
                throw new Error('UserService class not found. Check if UserService.js is loaded.');
            }
            if (!this.db) {
                this.init();
            }
            this.userService = new UserService(this);
        }
        return this.userService;
    }

    getKinopoiskService() {
        if (!this.kinopoiskService) {
            this.kinopoiskService = new KinopoiskService();
        }
        return this.kinopoiskService;
    }

    getRatingsCacheService() {
        if (!this.ratingsCacheService) {
            if (typeof RatingsCacheService === 'undefined') {
                throw new Error('RatingsCacheService class not found. Check if RatingsCacheService.js is loaded.');
            }
            this.ratingsCacheService = new RatingsCacheService(this);
        }
        return this.ratingsCacheService;
    }

    getFavoriteService() {
        if (!this.favoriteService) {
            if (typeof FavoriteService === 'undefined') {
                throw new Error('FavoriteService class not found. Check if FavoriteService.js is loaded.');
            }
            this.favoriteService = new FavoriteService(this);
        }
        return this.favoriteService;
    }

    getHomeCacheService() {
        if (!this.homeCacheService) {
            if (typeof HomeCacheService === 'undefined') {
                throw new Error('HomeCacheService class not found. Check if HomeCacheService.js is loaded.');
            }
            this.homeCacheService = new HomeCacheService(this);
        }
        return this.homeCacheService;
    }

    getIdMappingService() {
        if (!this.idMappingService) {
            if (typeof IdMappingService === 'undefined') {
                throw new Error('IdMappingService class not found. Check if IdMappingService.js is loaded.');
            }
            this.idMappingService = new IdMappingService(this.getKinopoiskService?.());
        }
        return this.idMappingService;
    }

    getTMDBService() {
        if (!this.tmdbService) {
            if (typeof TMDBService === 'undefined') {
                throw new Error('TMDBService class not found. Check if TMDBService.js is loaded.');
            }
            this.tmdbService = new TMDBService();
        }
        return this.tmdbService;
    }

    getMediaAggregatorService() {
        if (!this.mediaAggregatorService) {
            if (typeof MediaAggregatorService === 'undefined') {
                throw new Error('MediaAggregatorService class not found. Check if MediaAggregatorService.js is loaded.');
            }
            this.mediaAggregatorService = new MediaAggregatorService({
                kinopoiskService: this.getKinopoiskService?.(),
                tmdbService: this.getTMDBService?.(),
                idMappingService: this.getIdMappingService?.(),
                movieCacheService: this.getMovieCacheService?.()
            });
        }
        return this.mediaAggregatorService;
    }

    getRecommendationService() {
        if (!this.recommendationService) {
            if (typeof RecommendationService === 'undefined') {
                throw new Error('RecommendationService class not found. Check if RecommendationService.js is loaded.');
            }
            this.recommendationService = new RecommendationService({
                tmdbService: this.getTMDBService?.(),
                idMappingService: this.getIdMappingService?.()
            });
        }
        return this.recommendationService;
    }

    getFranchiseService() {
        if (!this.franchiseService) {
            if (typeof FranchiseService === 'undefined') {
                throw new Error('FranchiseService class not found. Check if FranchiseService.js is loaded.');
            }
            this.franchiseService = new FranchiseService({
                tmdbService: this.getTMDBService?.(),
                idMappingService: this.getIdMappingService?.(),
                kinopoiskService: this.getKinopoiskService?.()
            });
        }
        return this.franchiseService;
    }
}

if (!window.firebaseManager) {
    window.firebaseManager = new FirebaseManager();
}

setTimeout(() => {
    if (window.firebaseManager && window.firebaseManager.isInitialized) {
        window.dispatchEvent(new CustomEvent('firebaseManagerReady'));
    }
}, 100);
