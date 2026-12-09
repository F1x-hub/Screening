import { i18n } from '../../shared/i18n/I18n.js';
import { ProfileInsightsView } from './ProfileInsightsView.js';
import { YearReviewView } from './YearReviewView.js';
import { renderShowcase, SYNC_INTERVAL_MS } from '../../shared/achievements/AchievementShowcase.js';
import { AchievementService } from '../../shared/achievements/AchievementService.js';
import { AchievementsView } from '../../shared/achievements/AchievementsView.js';
import { announceAchievements } from '../../shared/achievements/AchievementNotice.js';
import { frameLevel, rankFor, totalPoints } from '../../shared/achievements/AchievementEngine.js';
import { catFrameUnlocked } from '../../shared/achievements/catTrail.js';
import { renderAvatarFrame } from '../../shared/achievements/AchievementBadge.js';
import { compressAnimatedImage } from '../../shared/utils/animatedWebp.js';
import { setMarkup } from '../../shared/utils/setMarkup.js';

// Movie metadata comes from shared Firestore documents that any approved user may
// edit, so image URLs are limited to the same schemes MovieCard.safeImageUrl allows.
function safeImageUrl(url) {
    const value = typeof url === 'string' ? url.trim() : '';
    if (/^(?:https?|chrome-extension):\/\//i.test(value)) return value;
    if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(value)) return value;
    if (value.startsWith('/') && !value.startsWith('//')) return value;
    return '';
}

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Profile Page Manager
 * Handles the user profile page functionality
 */
class ProfilePageManager {
    static CACHE_KEY_PREFIX = 'profile_cache_';
    static CACHE_LIFETIME = 24 * 60 * 60 * 1000; // 24 hours
    // Index of cached profiles (uid -> timestamp) so old entries can be evicted and
    // sign-out can remove them without listing the whole storage area.
    static CACHE_INDEX_KEY = 'profile_cache_index';
    static MAX_CACHED_PROFILES = 20;
    // Only what the page renders (plus the own storage paths the editor needs);
    // e-mail, admin/approval flags and preferences are never written to disk.
    static CACHED_PROFILE_FIELDS = [
        'uid', 'firstName', 'lastName', 'displayName', 'username', 'bio', 'photoURL',
        'bannerURL', 'displayNameFormat', 'socialLinks', 'stats', 'pinnedMovies', 'achievements', 'showRankFrame', 'rankFrameLevel', 'achievementPoints'
    ];
    static OWN_CACHED_PROFILE_FIELDS = ['photoPath', 'bannerPath'];

    /** JSON-safe subset of a profile document for chrome.storage. */
    static toCachedProfile(profile, { isOwn = false } = {}) {
        const fields = isOwn
            ? [...ProfilePageManager.CACHED_PROFILE_FIELDS, ...ProfilePageManager.OWN_CACHED_PROFILE_FIELDS]
            : ProfilePageManager.CACHED_PROFILE_FIELDS;
        const cached = {};
        for (const field of fields) {
            if (profile?.[field] !== undefined) cached[field] = profile[field];
        }
        // A Firestore Timestamp is stored as {seconds, nanoseconds} and lost toDate(),
        // which rendered "Invalid Date"; keep the join date as an ISO string.
        const createdAt = ProfilePageManager.toDate(profile?.createdAt);
        if (createdAt) cached.createdAt = createdAt.toISOString();
        return cached;
    }

    /** Month and year after «Участник с»: the day asks Russian for the genitive («октября 2025»). */
    static formatJoinDate(date) {
        if (!date) return '';
        const parts = new Intl.DateTimeFormat(i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(date);
        const part = type => parts.find(item => item.type === type)?.value || '';
        return `${part('month')} ${part('year')}`;
    }

    /** Date from a Firestore Timestamp, a cached {seconds} object, a string or a number. */
    static toDate(value) {
        if (!value) return null;
        let date = null;
        if (typeof value.toDate === 'function') date = value.toDate();
        else if (typeof value === 'object' && Number.isFinite(value.seconds)) date = new Date(value.seconds * 1000);
        else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
        else if (value instanceof Date) date = value;
        return date && !Number.isNaN(date.getTime()) ? date : null;
    }

    async saveProfileCache(targetUserId, profile, stats) {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
            const storage = chrome.storage.local;
            const cacheKey = `${ProfilePageManager.CACHE_KEY_PREFIX}${targetUserId}`;
            const isOwn = targetUserId === this.currentUser?.uid;
            const now = Date.now();

            const indexResult = await storage.get([ProfilePageManager.CACHE_INDEX_KEY]);
            const index = { ...(indexResult[ProfilePageManager.CACHE_INDEX_KEY] || {}), [targetUserId]: now };
            const ordered = Object.entries(index).sort((a, b) => b[1] - a[1]);
            const kept = ordered.slice(0, ProfilePageManager.MAX_CACHED_PROFILES);
            const evicted = ordered.slice(ProfilePageManager.MAX_CACHED_PROFILES)
                .map(([uid]) => `${ProfilePageManager.CACHE_KEY_PREFIX}${uid}`);

            await storage.set({
                [cacheKey]: {
                    profile: ProfilePageManager.toCachedProfile(profile, { isOwn }),
                    stats,
                    timestamp: now
                },
                [ProfilePageManager.CACHE_INDEX_KEY]: Object.fromEntries(kept)
            });
            if (evicted.length > 0) await storage.remove(evicted);
        } catch (cacheError) {
            console.warn('ProfilePage: Failed to save cache', cacheError);
        }
    }

    constructor() {
        this.currentUser = null;
        this.userProfile = null;
        this.profileService = null;
        this.userService = null;
        this.imageCacheService = window.imageCacheService;
        this.progressService = typeof ProgressService !== 'undefined' ? new ProgressService() : null;
        this.isLoading = false;
        this.photoFile = null;
        this.photoPreview = null;
        this.bannerFile = null;
        this.bannerPreview = null;
        // Conversions of chosen GIFs still running, by image kind; saving waits for them.
        this.imageCompression = {};

        // Infinite scroll state for recent ratings
        this.ratingsOffset = 0;
        this.ratingsLimit = 10;
        this.hasMoreRatings = true;
        this.isLoadingMoreRatings = false;
        this.ratingsObserver = null;
        this.ratingsUserId = null;

        this.viewingOtherUser = false;
        this.firebaseReady = false;
        this.profileLoadId = 0;
        this.modalReturnFocus = new Map();
        // Firestore services are attached in setupFirebase(); pinned favorites
        // already render from the cached profile before that.
        this.insightsView = new ProfileInsightsView({
            db: null,
            profileService: null,
            userService: null,
            i18n,
            safeImageUrl,
            escapeHtml: value => Utils.escapeHtml(value),
            movieUrl: movieId => chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(movieId)}`),
            onPinnedChange: pinned => this.savePinnedMovies(pinned),
            onWatchTime: watch => this.displayWatchTime(watch)
        });
        this.yearReview = new YearReviewView({
            i18n,
            escape: value => Utils.escapeHtml(value),
            safeImageUrl,
            movieUrl: movieId => chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(movieId)}`),
            insights: this.insightsView
        });

        this.init();
    }

    async init() {
        this.initializeElements();
        this.setupTabs();
        this.setupEventListeners();
        
        // The language first (one local read), so the cached profile is painted once.
        await i18n.init();
        i18n.translatePage();
        this.translateExtras();
        await this.loadCachedProfile();

        await this.setupFirebase();
        await this.loadProfile();
    }

    /** Page language and the second localized attribute of elements whose data-i18n sets another. */
    translateExtras() {
        document.documentElement.lang = i18n.currentLocale || 'en';
        [
            [this.elements.removeBannerBtn, 'title', 'profile.edit_modal.remove_banner'],
            [this.elements.removePhotoBtn, 'title', 'profile.edit_modal.remove_photo'],
            [this.elements.cropperSelection, 'aria-label', 'profile.cropper.selection_label']
        ].forEach(([element, attribute, key]) => {
            if (element) element.setAttribute(attribute, i18n.get(key));
        });
    }

    async loadCachedProfile() {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

            // Determine target user ID without waiting for Auth
            const urlParams = new URLSearchParams(window.location.search);
            let targetUserId = urlParams.get('userId');

            // If no ID in URL, try to get current user from storage (stored by AuthManager)
            if (!targetUserId) {
                const result = await chrome.storage.local.get(['user']);
                if (result.user && result.user.uid) {
                    targetUserId = result.user.uid;
                }
            }

            if (!targetUserId) return;

            // Load profile cache
            const cacheKey = `${ProfilePageManager.CACHE_KEY_PREFIX}${targetUserId}`;
            const result = await chrome.storage.local.get([cacheKey]);
            const cache = result[cacheKey];

            if (cache && cache.profile) {
                // Check expiry
                if (Date.now() - (cache.timestamp || 0) < ProfilePageManager.CACHE_LIFETIME) {
                    console.log('ProfilePage: Using cached profile for', targetUserId);
                    this.userProfile = cache.profile;
                    
                    // Determine viewingOtherUser from stored auth state
                    const authResult = await chrome.storage.local.get(['user']);
                    this.viewingOtherUser = ProfilePageManager.isOtherUser(urlParams.get('userId'), authResult.user?.uid);

                    this.displayProfile();
                    if (cache.stats) {
                        this.displayStatistics(cache.stats);
                    }
                    
                    // Hide loading immediately if we have data
                    if (this.page) {
                        this.page.showContent();
                    }
                } else {
                    console.log('ProfilePage: Cache expired for', targetUserId);
                }
            }
        } catch (error) {
            console.error('ProfilePage: Error loading cache', error);
        }
        return false;
    }

    /** A `userId` URL parameter names another user unless it is the signed-in user's own ID. */
    static isOtherUser(profileUserId, currentUid) {
        return Boolean(profileUserId) && profileUserId !== currentUid;
    }

    static getProfileUserIdParam() {
        return new URLSearchParams(window.location.search).get('userId');
    }

    async loadExpiredCacheFallback(targetUserId) {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
            const cacheKey = `${ProfilePageManager.CACHE_KEY_PREFIX}${targetUserId}`;
            const result = await chrome.storage.local.get([cacheKey]);
            const cache = result[cacheKey];

            if (cache && cache.profile) {
                console.log('ProfilePage: Using EXPIRED cache fallback due to connection error for', targetUserId);
                this.userProfile = cache.profile;
                this.displayProfile();
                if (cache.stats) {
                    this.displayStatistics(cache.stats);
                }
                if (this.page) {
                    this.page.showContent();
                }
                return true;
            }
        } catch (error) {
            console.error('ProfilePage: Error loading expired cache fallback', error);
        }
        return false;
    }

    initializeElements() {
        this.elements = {
            // Profile header
            profilePhoto: document.getElementById('profilePhoto'),
            profilePhotoImg: document.getElementById('profilePhotoImg'),
            profilePhotoPlaceholder: document.getElementById('profilePhotoPlaceholder'),
            profileInitials: document.getElementById('profileInitials'),
            profileName: document.getElementById('profileName'),
            profileUsername: document.getElementById('profileUsername'),
            profileBio: document.getElementById('profileBio'),
            profileJoinDate: document.getElementById('profileJoinDate'),
            joinDateText: document.getElementById('joinDateText'),
            profileMenu: document.getElementById('profileMenu'),
profileCover: document.querySelector('.profile-cover'),

            // Statistics
            statTotalRatings: document.getElementById('statTotalRatings'),
            statWatchTime: document.getElementById('statWatchTime'),
            profileFacts: document.getElementById('profileStats'),
            profileStart: document.getElementById('profileStart'),
            recentRatingsSection: document.getElementById('recentRatingsSection'),
            ratingFilterStatus: document.getElementById('ratingFilterStatus'),
            statAverageRating: document.getElementById('statAverageRating'),
            statFavorites: document.getElementById('statFavorites'),
            statWatchlist: document.getElementById('statWatchlist'),

            statCards: Array.from(document.querySelectorAll('#profileStats .profile-fact--link')),

            // Personal dashboard
            continueWatchingSection: document.getElementById('continueWatchingSection'),
            continueWatchingContent: document.getElementById('continueWatchingContent'),
            ratingDistribution: document.getElementById('ratingDistribution'),

            // Recent ratings
            recentRatingsList: document.getElementById('recentRatingsList'),
            recentRatingsSentinel: document.getElementById('recentRatingsSentinel'),
            recentRatingsLoader: document.getElementById('recentRatingsLoader'),
            ratingFilterReset: document.getElementById('ratingFilterReset'),
            ratingFilterResetLabel: document.getElementById('ratingFilterResetLabel'),
            ratingSearch: document.getElementById('ratingSearch'),
            ratingSearchClear: document.getElementById('ratingSearchClear'),
            viewAllRatingsBtn: document.getElementById('viewAllRatingsBtn'),

            // Loading and error states
            loadingSection: document.getElementById('loadingSection'),
            errorState: document.getElementById('errorState'),
            errorMessage: document.getElementById('errorMessage'),
            retryBtn: document.getElementById('retryBtn'),

            // Edit Profile Modal
            editProfileModal: document.getElementById('editProfileModal'),
            editProfileModalClose: document.getElementById('editProfileModalClose'),
            editProfileForm: document.getElementById('editProfileForm'),
            photoPreview: document.getElementById('photoPreview'),
            photoPreviewImg: document.getElementById('photoPreviewImg'),
            photoPlaceholder: document.getElementById('photoPlaceholder'),
            photoInitials: document.getElementById('photoInitials'),
            photoInput: document.getElementById('photoInput'),
            removePhotoBtn: document.getElementById('removePhotoBtn'),
            bannerPreview: document.getElementById('bannerPreview'),
            bannerPreviewImg: document.getElementById('bannerPreviewImg'),
            bannerPlaceholder: document.getElementById('bannerPlaceholder'),
            bannerInput: document.getElementById('bannerInput'),
            removeBannerBtn: document.getElementById('removeBannerBtn'),
            firstNameInput: document.getElementById('firstNameInput'),
            lastNameInput: document.getElementById('lastNameInput'),
            usernameInput: document.getElementById('usernameInput'),
            bioInput: document.getElementById('bioInput'),
            bioCharCount: document.getElementById('bioCharCount'),
            displayNameFormatInput: document.getElementById('displayNameFormatInput'),
passwordSection: document.getElementById('passwordSection'),
            togglePasswordBtn: document.getElementById('togglePasswordBtn'),
            passwordFields: document.getElementById('passwordFields'),
            currentPasswordInput: document.getElementById('currentPasswordInput'),
            newPasswordInput: document.getElementById('newPasswordInput'),
            confirmPasswordInput: document.getElementById('confirmPasswordInput'),
            cancelEditBtn: document.getElementById('cancelEditBtn'),
            saveProfileBtn: document.getElementById('saveProfileBtn'),
            saveBtnText: document.getElementById('saveBtnText'),
            saveBtnLoading: document.getElementById('saveBtnLoading'),
            profileToast: document.getElementById('profileToast'),

            // Cropper elements
            cropperModal: document.getElementById('cropperModal'),
            cropperModalClose: document.getElementById('cropperModalClose'),
            cropperTabs: document.getElementById('cropperTabs'),
            cropperTabAvatar: document.getElementById('cropperTabAvatar'),
            cropperTabBanner: document.getElementById('cropperTabBanner'),
            cropperImage: document.getElementById('cropperImage'),
            cropperSelection: document.getElementById('cropperSelection'),
            cropperCancelBtn: document.getElementById('cropperCancelBtn'),
            cropperApplyBtn: document.getElementById('cropperApplyBtn'),
            cropperContainer: document.getElementById('cropperContainer'),

            // Error messages
            firstNameError: document.getElementById('firstNameError'),
            lastNameError: document.getElementById('lastNameError'),
            usernameError: document.getElementById('usernameError'),
            bioError: document.getElementById('bioError'),
            passwordError: document.getElementById('passwordError')
        };

        // UI State Manager
        this.page = Utils.createPageStateManager({
            loader: this.elements.loadingSection,
            errorScreen: this.elements.errorState,
            errorMessage: this.elements.errorMessage,
            contentContainer: document.getElementById('profileContent')
        });
    }

    setupEventListeners() {
        // Use centralized menu delegation
        Utils.bindTabsAndMenus(document);
        this.setupRatingSearch();

        // Image fallbacks (inline onerror is blocked by the extension CSP)
        document.addEventListener('error', (e) => {
            if (e.target && e.target === this.elements.profilePhotoImg) {
                this.handleAvatarLoadError();
                return;
            }
            if (e.target && e.target.tagName === 'IMG' && e.target.closest('.recent-rating-card .poster, .continue-watching-item .poster')) {
                const posterContainer = e.target.parentElement;
                if (posterContainer) {
                    const placeholderSvg = (typeof Icons !== 'undefined' && Icons.MOVIE_CLAPPER) ? Icons.MOVIE_CLAPPER : '<svg data-icon="FILM" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg>';
                    posterContainer.innerHTML = `<div class="poster-placeholder">${placeholderSvg}</div>`;
                }
            }
        }, true);
        
        // Buttons react to `click` (not `mousedown`) so Enter and Space work as well.
        const onClick = (element, handler) => {
            if (element) element.addEventListener('click', handler);
        };

onClick(document.getElementById('headerEditBtn'), () => this.openEditModal());


        onClick(this.elements.viewAllRatingsBtn, () => {
            if (window.navigation) {
                window.navigation.navigateToPage('ratings');
            } else {
                window.location.href = chrome.runtime.getURL('src/pages/ratings/ratings.html');
            }
        });
        onClick(this.elements.retryBtn, () => this.loadProfile());
        onClick(this.elements.editProfileModalClose, () => this.closeEditModal());
        onClick(this.elements.cancelEditBtn, () => this.closeEditModal());

        // Backdrop dismissal stays on mousedown: a text selection that ends on the
        // backdrop must not close the dialog.
        if (this.elements.editProfileModal) {
            this.elements.editProfileModal.addEventListener('mousedown', (e) => {
                if (e.target === this.elements.editProfileModal) {
                    this.closeEditModal();
                }
            });
        }

        if (this.elements.photoInput) {
            this.elements.photoInput.addEventListener('change', (e) => this.handlePhotoChange(e));
        }
        onClick(this.elements.removePhotoBtn, () => this.handleRemovePhoto());

        if (this.elements.bannerInput) {
            this.elements.bannerInput.addEventListener('change', (e) => this.handleBannerChange(e));
        }
        onClick(this.elements.removeBannerBtn, () => this.handleRemoveBanner());

        if (this.elements.bioInput) {
            this.elements.bioInput.addEventListener('input', () => this.updateBioCharCount());
        }

        onClick(this.elements.togglePasswordBtn, () => this.togglePasswordFields());

        if (this.elements.editProfileForm) {
            this.elements.editProfileForm.addEventListener('submit', (e) => this.handleFormSubmit(e));
        }

        // Cropper Event Listeners
        onClick(this.elements.cropperModalClose, () => this.closeCropper());
        onClick(this.elements.cropperCancelBtn, () => this.closeCropper());
        onClick(this.elements.cropperApplyBtn, () => this.applyCrop());
        onClick(this.elements.cropperTabAvatar, () => this.setCropperMode('avatar'));
        onClick(this.elements.cropperTabBanner, () => this.setCropperMode('banner'));
        this.setupCropperDragAndDrop();

        document.addEventListener('keydown', (e) => this.handleModalKeydown(e));
    }

    // --- MODAL FOCUS ---
    isModalOpen(modal) {
        return Boolean(modal) && modal.style.display !== 'none';
    }

    /** The cropper opens on top of the edit dialog, so it owns the keyboard while visible. */
    getTopModal() {
        if (this.isModalOpen(this.elements.cropperModal)) return this.elements.cropperModal;
        if (this.isModalOpen(this.elements.editProfileModal)) return this.elements.editProfileModal;
        return null;
    }

    showModal(modal, initialFocus) {
        if (!modal) return;
        if (!this.isModalOpen(modal)) {
            this.modalReturnFocus.set(modal, document.activeElement);
        }
        modal.style.display = 'flex';
        modal.hidden = false;
        modal.inert = false;
        const target = initialFocus || modal.querySelector(FOCUSABLE_SELECTOR);
        if (target && typeof target.focus === 'function') target.focus();
    }

    hideModal(modal) {
        if (!modal) return;
        modal.style.display = 'none';
        modal.hidden = true;
        modal.inert = true;
        const returnFocus = this.modalReturnFocus.get(modal);
        this.modalReturnFocus.delete(modal);
        if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') {
            returnFocus.focus();
        }
    }

    handleModalKeydown(e) {
        const modal = this.getTopModal();
        if (!modal) return;

        if (e.key === 'Escape') {
            e.preventDefault();
            if (modal === this.elements.cropperModal) {
                this.closeCropper();
            } else {
                this.closeEditModal();
            }
            return;
        }

        if (e.key !== 'Tab') return;
        const focusable = Array.from(modal.querySelectorAll(FOCUSABLE_SELECTOR))
            .filter(el => el.getClientRects().length > 0 || el.classList.contains('profile-file-input'));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!modal.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    }

    async setupFirebase() {
        if (typeof firebaseManager === 'undefined') {
            await new Promise((resolve) => {
                const checkFirebase = setInterval(() => {
                    if (typeof firebaseManager !== 'undefined' && firebaseManager.isInitialized) {
                        clearInterval(checkFirebase);
                        resolve();
                    }
                }, 100);
            });
        }

        firebaseManager.initializeServices();
        this.userService = firebaseManager.getUserService();
        this.profileService = new ProfileService(firebaseManager);
        this.achievementService = new AchievementService({ db: firebaseManager.db, profileService: this.profileService });
        this.achievementsView = new AchievementsView({
            i18n,
            db: firebaseManager.db,
            service: this.achievementService,
            recompute: uid => this.recomputeAchievements(uid),
            onSynced: ({ stored, points, persist }) => this.applyAchievements(stored, points, persist),
            onFrameChange: (level, options) => this.saveRankFrameLevel(level, options)
        });
        if (this.insightsView) Object.assign(this.insightsView, { db: firebaseManager.db, profileService: this.profileService, userService: this.userService });

        // Subscribe before waiting: a sign-in restored after the wait below (or in
        // another tab) must still load the profile instead of leaving the sign-in error.
        window.addEventListener('authStateChanged', (e) => {
            this.handleAuthStateChanged(e.detail?.user || null);
        });

        if (firebaseManager.waitForAuthReady) {
            // A stored session means Firebase is restoring a sign-in; give it longer
            // than the default 1 s before treating the visitor as signed out.
            const storedUid = await this.getStoredUserId();
            await firebaseManager.waitForAuthReady(storedUid ? 5000 : 1000);
        }

        this.currentUser = firebaseManager.getCurrentUser();
        this.firebaseReady = true;
    }

    async getStoredUserId() {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
            const result = await chrome.storage.local.get(['user']);
            return result.user?.uid || null;
        } catch {
            return null;
        }
    }

    async handleAuthStateChanged(user) {
        // Until setup finishes, setupFirebase() reads the settled user itself.
        if (!this.firebaseReady) return;

        const previousUid = this.currentUser?.uid || null;
        const nextUid = user?.uid || null;
        if (previousUid === nextUid) return;

        this.currentUser = user;
        if (!user) {
            this.showSignInRequired();
            return;
        }
        await this.loadProfile();
    }

    showSignInRequired() {
        this.profileLoadId++;
        this.userProfile = null;
        this.closeCropper();
        this.closeEditModal();
        this.page.showError(i18n.get('profile.sign_in_required'));
    }

    async loadProfile() {
        // Profiles are readable only by signed-in users (Firestore rules), so another
        // user's profile needs a sign-in as well.
        if (!this.currentUser) {
            this.showSignInRequired();
            return;
        }
        if (!this.userService || !this.profileService) return;

        const profileUserId = ProfilePageManager.getProfileUserIdParam();
        const targetUserId = profileUserId || this.currentUser.uid;
        const loadId = ++this.profileLoadId;

        // Only show loading screen if we don't have this user's profile on screen yet
        if (!this.userProfile || this.userProfile.uid !== targetUserId) {
            this.page.showLoader();
        }
        
        this.viewingOtherUser = ProfilePageManager.isOtherUser(profileUserId, this.currentUser.uid);

        try {
            // Read failures must throw: swallowed errors turned a lost connection into
            // "Profile not found" and zero counters that were then cached for 24 hours.
            // An explicit (re)load reads fresh ratings; statistics and the recent
            // ratings pages then share that single read.
            this.profileService.invalidateUserRatings?.(targetUserId);
            const [profile, stats] = await Promise.all([
                this.userService.getUserProfileWithStats(targetUserId, { throwOnError: true }),
                this.profileService.getUserStatistics(targetUserId, { throwOnError: true })
            ]);
            if (loadId !== this.profileLoadId) return;

            if (!profile) {
                this.page.showError(i18n.get('profile.not_found'));
                return;
            }

            // Hours need every film's length; until those arrive the last known value stays.
            if (this.userProfile?.uid === targetUserId && this.userProfile.stats?.watchTime) {
                stats.watchTime = this.userProfile.stats.watchTime;
            }
            this.userProfile = { ...profile, stats, uid: targetUserId };
            this.displayProfile();
            this.displayStatistics(stats);
            this.page.showContent();
            if (this.activeTab === 'achievements') this.showAchievementsTab();

            await Promise.allSettled([
                this.loadRecentRatings(targetUserId),
                this.viewingOtherUser ? Promise.resolve() : this.loadPersonalDashboard(targetUserId),
                this.insightsView?.load({ targetUid: targetUserId, viewerUid: this.currentUser.uid, isOther: this.viewingOtherUser, displayName: this.displayName }),
                this.yearReview?.load({
                    isOwn: !this.viewingOtherUser,
                    uid: targetUserId,
                    profile: this.userProfile,
                    db: firebaseManager.db,
                    profileService: this.profileService,
                    userService: this.userService,
                    onAchievements: () => this.renderAchievements()
                }),
                this.viewingOtherUser ? Promise.resolve() : this.syncAchievements(targetUserId)
            ]);
            if (loadId !== this.profileLoadId) return;

            await this.saveProfileCache(targetUserId, this.userProfile, stats);
        } catch (error) {
            if (loadId !== this.profileLoadId) return;
            console.error('Error loading profile:', error);
            
            // Try to load even expired cache if we are having connection issues
            const hasFallback = await this.loadExpiredCacheFallback(targetUserId);
            if (loadId !== this.profileLoadId) return;

            if (hasFallback) {
                Utils.showToast(i18n.get('profile.offline_cache'), 'info');
                // Parts that only the network fills must not stay as loading placeholders.
                this.insightsView?.showUnavailable?.();
                this.elements.continueWatchingSection?.setAttribute('hidden', '');
                // Replaces the list spinner with the failure message and its retry button.
                this.loadRecentRatings(targetUserId);
            } else {
                this.page.showError(i18n.get('profile.load_failed'));
            }
        }
    }

    displayProfile() {
        if (!this.userProfile) return;

        const profile = this.userProfile;
        const firstName = profile.firstName || '';
        const lastName = profile.lastName || '';
        const fullName = [firstName, lastName].filter(Boolean).join(' ') || profile.displayName || 'User';
        // Fallback for username if userService is not ready
        const username = profile.username || (this.userService ? this.userService.generateUsernameFromEmail(profile.email) : profile.email?.split('@')[0] || 'user');
        const photoURL = profile.photoURL || '';
        const displayNameFormat = profile.displayNameFormat || 'fullname';
        const isUsernameFirst = displayNameFormat === 'username';

        if (this.elements.profileName) {
            if (isUsernameFirst) {
                this.elements.profileName.textContent = username;
            } else {
                this.elements.profileName.textContent = fullName;
            }
        }

        if (this.elements.profileUsername) {
            if (isUsernameFirst) {
                this.elements.profileUsername.textContent = fullName;
            } else {
                this.elements.profileUsername.textContent = username ? `@${username.replace(/^@/, '')}` : '';
            }
        }

        if (this.elements.profileBio) {
            if (profile.bio) {
                this.elements.profileBio.textContent = profile.bio;
                this.elements.profileBio.style.display = 'block';
            } else {
                this.elements.profileBio.style.display = 'none';
            }
        }

        if (photoURL) {
            // Check if imageCacheService is ready
            if (this.imageCacheService && typeof this.imageCacheService.getCachedImage === 'function') {
                // Try to get from cache first, passing photoURL to check if the URL has changed
                this.imageCacheService.getCachedImage(profile.uid || this.currentUser?.uid, 'avatar', photoURL).then(cachedAvatar => {
                    if (cachedAvatar) {
                        if (this.elements.profilePhotoImg) {
                            this.elements.profilePhotoImg.src = cachedAvatar;
                            this.elements.profilePhotoImg.style.display = 'block';
                        }
                        if (this.elements.profilePhotoPlaceholder) {
                            this.elements.profilePhotoPlaceholder.style.display = 'none';
                        }
                    } else {
                        // Fallback to URL and cache it
                        if (this.elements.profilePhotoImg) {
                            this.elements.profilePhotoImg.src = photoURL;
                            this.elements.profilePhotoImg.style.display = 'block';
                        }
                        if (this.elements.profilePhotoPlaceholder) {
                            this.elements.profilePhotoPlaceholder.style.display = 'none';
                        }
                        this.imageCacheService.fetchAndCache(profile.uid || this.currentUser?.uid, 'avatar', photoURL);
                    }
                }).catch(err => {
                    console.warn('ProfilePage: Avatar cache error, falling back to URL', err);
                    if (this.elements.profilePhotoImg) {
                        this.elements.profilePhotoImg.src = photoURL;
                        this.elements.profilePhotoImg.style.display = 'block';
                    }
                    if (this.elements.profilePhotoPlaceholder) {
                        this.elements.profilePhotoPlaceholder.style.display = 'none';
                    }
                });
            } else {
                // imageCacheService not ready, use URL directly
                if (this.elements.profilePhotoImg) {
                    this.elements.profilePhotoImg.src = photoURL;
                    this.elements.profilePhotoImg.style.display = 'block';
                }
                if (this.elements.profilePhotoPlaceholder) {
                    this.elements.profilePhotoPlaceholder.style.display = 'none';
                }
            }
        } else {
            if (this.elements.profilePhotoImg) {
                this.elements.profilePhotoImg.style.display = 'none';
            }
            if (this.elements.profilePhotoPlaceholder && this.elements.profileInitials) {
                this.elements.profileInitials.textContent = 
                    (firstName[0] || '').toUpperCase() + (lastName[0] || '').toUpperCase() || 'U';
                this.elements.profilePhotoPlaceholder.style.display = 'flex';
            }
        }

        if (this.elements.profileJoinDate && profile.createdAt) {
            // Check if profileService is ready for date formatting
            const createdDate = ProfilePageManager.toDate(profile.createdAt);
            const joinDate = ProfilePageManager.formatJoinDate(createdDate);
            if (joinDate) {
                this.elements.joinDateText.textContent = `${i18n.get('profile.joined')} ${joinDate}`;
                this.elements.profileJoinDate.style.display = 'flex';
            } else {
                this.elements.profileJoinDate.style.display = 'none';
            }
        } else if (this.elements.profileJoinDate) {
            this.elements.profileJoinDate.style.display = 'none';
        }

        this.applyViewerMode(isUsernameFirst ? username : fullName);
        this.insightsView?.renderFavorites(profile.pinnedMovies, { isOwn: !this.viewingOtherUser });
        this.renderAchievements();

        if (this.elements.profileCover) {
            if (profile.bannerURL) {
                // Check if imageCacheService is ready
                if (this.imageCacheService && typeof this.imageCacheService.getCachedImage === 'function') {
                    // Try to get from cache first, passing bannerURL to check if the URL has changed
                    this.imageCacheService.getCachedImage(profile.uid || this.currentUser?.uid, 'banner', profile.bannerURL).then(cachedBanner => {
                        if (cachedBanner) {
                            this.elements.profileCover.style.backgroundImage = `url('${cachedBanner}')`;
                            this.elements.profileCover.classList.add('has-banner');
                        } else {
                            // Fallback to URL and cache it
                            this.elements.profileCover.style.backgroundImage = `url('${profile.bannerURL}')`;
                            this.elements.profileCover.classList.add('has-banner');
                            this.imageCacheService.fetchAndCache(profile.uid || this.currentUser?.uid, 'banner', profile.bannerURL);
                        }
                    }).catch(err => {
                        console.warn('ProfilePage: Banner cache error, falling back to URL', err);
                        this.elements.profileCover.style.backgroundImage = `url('${profile.bannerURL}')`;
                        this.elements.profileCover.classList.add('has-banner');
                    });
                } else {
                    // imageCacheService not ready, use URL directly
                    this.elements.profileCover.style.backgroundImage = `url('${profile.bannerURL}')`;
                    this.elements.profileCover.classList.add('has-banner');
                }
            } else {
                this.elements.profileCover.style.backgroundImage = '';
                this.elements.profileCover.classList.remove('has-banner');
            }
        }
    }

    /**
     * Own profile and another user's profile share the markup; everything addressed
     * to the viewer (edit action, continue watching, links to the viewer's own
     * lists) is switched here for both cached and network renders.
     */
    applyViewerMode(displayName = '') {
        const isOther = Boolean(this.viewingOtherUser);

        if (this.elements.profileMenu) {
            this.elements.profileMenu.style.display = isOther ? 'none' : 'flex';
        }

        this.elements.continueWatchingSection?.toggleAttribute('hidden', isOther);
        this.displayName = displayName;

        // Ratings and Bookmarks only show the signed-in user's own data, so another
        // user's counters are not links there.
        this.elements.statCards.forEach(card => {
            if (isOther) {
                if (card.hasAttribute('href')) {
                    card.dataset.href = card.getAttribute('href');
                    card.removeAttribute('href');
                }
            } else {
                if (!card.hasAttribute('href') && card.dataset.href) {
                    card.setAttribute('href', card.dataset.href);
                }
            }
        });

        if (this.elements.viewAllRatingsBtn) {
            this.elements.viewAllRatingsBtn.style.display = isOther ? 'none' : '';
        }

        document.title = isOther && displayName
            ? i18n.get('profile.page_title_other').replace('{name}', displayName)
            : i18n.get('profile.page_title');
    }

    /**
     * A broken avatar URL (deleted file, expired Google photo, bad cache entry) falls
     * back to the initials instead of a broken-image icon.
     */
    handleAvatarLoadError() {
        const img = this.elements.profilePhotoImg;
        if (!img || !img.getAttribute('src')) return;
        img.removeAttribute('src');
        img.style.display = 'none';
        const profile = this.userProfile || {};
        if (this.elements.profileInitials) {
            this.elements.profileInitials.textContent =
                ((profile.firstName || '')[0] || '').toUpperCase() + ((profile.lastName || '')[0] || '').toUpperCase() || 'U';
        }
        if (this.elements.profilePhotoPlaceholder) {
            this.elements.profilePhotoPlaceholder.style.display = 'flex';
        }
        const uid = profile.uid || this.currentUser?.uid;
        if (uid && this.imageCacheService?.invalidateCache) {
            this.imageCacheService.invalidateCache(uid, 'avatar');
        }
    }

    displayStatistics(stats) {
        if (!stats) return;
        const locale = i18n.currentLocale === 'ru' ? 'ru-RU' : 'en-US';
        const total = stats.totalRatings || 0;

        if (this.elements.statTotalRatings) {
            this.elements.statTotalRatings.textContent = total.toLocaleString(locale);
            const label = this.elements.statTotalRatings.parentElement?.querySelector('.profile-fact__label');
            if (label) {
                // translatePage() re-reads data-i18n, so the key carries the noun form.
                label.setAttribute('data-i18n', `profile.stats.rated_${new Intl.PluralRules(locale).select(total)}`);
                label.textContent = i18n.get(label.getAttribute('data-i18n'));
            }
        }
        if (this.elements.statAverageRating) {
            this.elements.statAverageRating.textContent = (stats.averageRating || 0).toLocaleString(locale, { maximumFractionDigits: 1 });
        }
        if (this.elements.statFavorites) {
            this.elements.statFavorites.textContent = stats.favoritesCount || 0;
        }
        if (this.elements.statWatchlist) {
            this.elements.statWatchlist.textContent = stats.watchlistCount || 0;
        }
        if (stats.watchTime) this.displayWatchTime(stats.watchTime);

        this.renderRatingDistribution(stats.ratingDistribution || []);
        this.applyEmptyState(total === 0);
    }

    /** Hours in the header; kept with the statistics, so the cached profile shows them at once. */
    displayWatchTime(watch) {
        if (this.userProfile?.stats) this.userProfile.stats.watchTime = watch;
        if (this.elements.statWatchTime) {
            this.elements.statWatchTime.textContent = this.insightsView.formatWatchTime(watch);
        }
    }

    /** A profile without ratings shows one next step (its owner) instead of empty sections. */
    applyEmptyState(isEmpty) {
        const isOwnEmpty = isEmpty && !this.viewingOtherUser;
        this.elements.profileFacts?.toggleAttribute('hidden', isEmpty);
        this.elements.profileStart?.toggleAttribute('hidden', !isOwnEmpty);
        this.elements.recentRatingsSection?.toggleAttribute('hidden', isOwnEmpty);
        document.getElementById('profileTabOverview')?.classList.toggle('is-empty', isOwnEmpty);
    }

    async loadPersonalDashboard(userId) {
        const section = this.elements.continueWatchingSection;
        if (this.viewingOtherUser) {
            section?.setAttribute('hidden', '');
            return;
        }
        section?.removeAttribute('hidden');
        if (!userId || !this.profileService) return;

        try {
            const watching = this.profileService.favoriteService
                ? await this.profileService.favoriteService.getFavorites(userId, 'watching', 'updatedAt', 'desc')
                : [];
            const progress = this.progressService ? await this.progressService.getAllProgress() : {};
            this.renderContinueWatching(watching, progress);
        } catch (error) {
            console.warn('ProfilePage: Could not load personal dashboard:', error);
            this.renderContinueWatching([], {});
        }
    }

    renderContinueWatching(watchingItems = [], progressMap = {}) {
        const container = this.elements.continueWatchingContent;
        if (!container) return;

        const items = (Array.isArray(watchingItems) ? watchingItems : [])
            .map(item => {
                const movieId = item.movieId || item.id;
                const progress = progressMap[String(movieId)] || null;
                return { ...item, movieId, progress };
            })
            .filter(item => item.movieId)
            .sort((a, b) => {
                const aUpdated = Number(a.progress?.updatedAt || 0);
                const bUpdated = Number(b.progress?.updatedAt || 0);
                return bUpdated - aUpdated;
            })
            .slice(0, 3);

        if (items.length === 0) {
            container.innerHTML = `
                <div class="dashboard-empty-state">
                    <span class="dashboard-empty-state__mark">+</span>
                    <div>
                        <strong>${Utils.escapeHtml(i18n.get('profile.continue_watching.empty_title'))}</strong>
                        <span>${Utils.escapeHtml(i18n.get('profile.continue_watching.empty_text'))}</span>
                    </div>
                </div>`;
            return;
        }

        container.innerHTML = `<div class="continue-watching-items">${items.map(item => this.createContinueWatchingHTML(item)).join('')}</div>`;
    }

    /**
     * Viewing progress as stored, without invented values: null when nothing has
     * been played or the duration is unknown, 100 when the provider confirmed
     * completion, otherwise the real share (at least 1% once playback started).
     */
    static getProgressPercent(progress = {}) {
        if (progress.completed) return 100;
        const duration = Number(progress.duration || 0);
        const timestamp = Number(progress.timestamp || 0);
        if (!(duration > 0) || !(timestamp > 0)) return null;
        return Math.min(100, Math.max(1, Math.round((timestamp / duration) * 100)));
    }

    /** Season/episode label in the interface language (ProgressService labels are Russian-only). */
    static getEpisodeLabel(progress = {}) {
        const parts = [];
        if (Number.isFinite(progress.season)) {
            parts.push(i18n.get('profile.continue_watching.season').replace('{n}', progress.season));
        } else if (progress.seasonLabel) {
            parts.push(String(progress.seasonLabel));
        }
        if (Number.isFinite(progress.episode)) {
            parts.push(i18n.get('profile.continue_watching.episode').replace('{n}', progress.episode));
        } else if (progress.episodeLabel) {
            parts.push(String(progress.episodeLabel));
        }
        return parts.join(' · ');
    }

    /** «Осталось 1 ч 12 мин» while something is being watched, or an empty string. */
    static getTimeLeft(progress = {}) {
        if (ProfilePageManager.getProgressPercent(progress) === null) return '';
        const minutes = Math.ceil((Number(progress.duration) - Number(progress.timestamp)) / 60);
        if (!(minutes > 0)) return '';
        const key = minutes < 60 ? 'left_minutes' : 'left_hours';
        const time = i18n.get(`profile.continue_watching.${key}`)
            .replace('{h}', Math.floor(minutes / 60))
            .replace('{m}', minutes % 60);
        return i18n.get('profile.continue_watching.left').replace('{time}', time);
    }

    createContinueWatchingHTML(item) {
        const movieId = encodeURIComponent(item.movieId);
        const title = item.movieTitleRu || item.movieTitle || item.name || i18n.get('profile.unknown_title');
        const posterUrl = safeImageUrl(item.posterPath || item.posterUrl || '');
        const progress = item.progress || {};
        const percent = ProfilePageManager.getProgressPercent(progress);
        const metaParts = [ProfilePageManager.getEpisodeLabel(progress)];
        if (progress.completed) metaParts.push(i18n.get('profile.continue_watching.completed'));
        else metaParts.push(ProfilePageManager.getTimeLeft(progress));
        const meta = metaParts.filter(Boolean).join(' · ') || i18n.get('profile.continue_watching.start_here');
        const safeTitle = Utils.escapeHtml(title);
        const safePoster = Utils.escapeHtml(posterUrl);
        const moviePlaceholder = (typeof Icons !== 'undefined' && Icons.MOVIE_CLAPPER) ? Icons.MOVIE_CLAPPER : '';
        const poster = safePoster
            ? `<img src="${safePoster}" alt="${safeTitle}" loading="lazy" decoding="async">`
            : `<div class="poster-placeholder">${moviePlaceholder}</div>`;
        const progressLabel = Utils.escapeHtml(i18n.get('profile.continue_watching.progress'));
        const progressMarkup = percent === null
            ? ''
            : `<div class="continue-watching-progress" role="progressbar" aria-label="${progressLabel}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="width: ${percent}%"></span></div>`;

        return `
            <a class="continue-watching-item" href="${Utils.escapeHtml(chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${movieId}`))}" data-movie-id="${Utils.escapeHtml(movieId)}">
                <div class="poster">${poster}</div>
                <div class="continue-watching-info">
                    <h3 class="continue-watching-title">${safeTitle}</h3>
                    <p class="continue-watching-meta">${Utils.escapeHtml(meta)}</p>
                    ${progressMarkup}
                </div>
                <span class="continue-watching-action" aria-hidden="true">
                    <svg data-icon="PLAY" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3.9C5 2.9 5.9 2.3 6.7 2.9L16.2 8.9C17 9.5 17 10.5 16.2 11.1L6.7 17.1C5.9 17.7 5 17.1 5 16.1Z"/></svg>
                </span>
            </a>`;
    }

    renderRatingDistribution(distribution = this.ratingDistribution) {
        const container = this.elements.ratingDistribution;
        if (!container) return;

        const values = Array.isArray(distribution) ? distribution : [];
        this.ratingDistribution = values;
        const isEmpty = !values.some(item => Number(item.count) > 0);
        // While a search is on, the bars count what it found.
        this.ratingCounts = new Map(values.map(item => {
            const score = Number(item.rating || 0);
            return [score, this.ratingMatches ? this.ratingMatches.counts.get(score) || 0 : Number(item.count || 0)];
        }));
        const maxCount = Math.max(...this.ratingCounts.values(), 1);
        container.hidden = isEmpty;
        this.elements.ratingSearch?.parentElement?.toggleAttribute('hidden', isEmpty);
        this.updateRatingFilterStatus();
        if (isEmpty) {
            container.replaceChildren();
            return;
        }

        const rows = [...this.ratingCounts].reverse().map(([rating, count]) => {
            const active = this.ratingFilter === rating;
            const label = i18n.get('profile.taste.filter_by_rating').replace('{rating}', rating).replace('{count}', count);
            return `
                <button type="button" class="rating-distribution__row${active ? ' is-active' : ''}${count === maxCount ? ' is-top' : ''}" data-rating="${rating}"
                    aria-pressed="${active}" aria-label="${Utils.escapeHtml(label)}"${count === 0 && !active ? ' disabled' : ''}>
                    <span>${rating}</span>
                    <span class="rating-distribution__bar"><i style="width: ${(count / maxCount) * 100}%"></i></span>
                    <span class="rating-distribution__count">${count}</span>
                </button>`;
        }).join('');
        setMarkup(container, rows);

        if (!container.dataset.filterBound) {
            container.dataset.filterBound = 'true';
            container.addEventListener('click', event => {
                const row = event.target.closest('.rating-distribution__row');
                if (!row || row.disabled) return;
                const rating = Number(row.dataset.rating);
                // A second click on the active score clears the filter.
                this.setRatingFilter(this.ratingFilter === rating ? null : rating);
            });
        }
    }

    /** Filters the ratings list to one score (null shows every rating). */
    setRatingFilter(rating) {
        this.ratingFilter = rating;
        this.elements.ratingDistribution?.querySelectorAll('.rating-distribution__row').forEach(row => {
            const active = Number(row.dataset.rating) === rating;
            row.classList.toggle('is-active', active);
            row.setAttribute('aria-pressed', String(active));
        });
        this.updateRatingFilterStatus();
        // The list is about to get shorter: a reader deep in it would land past its end.
        const section = this.elements.recentRatingsSection;
        if (section?.getBoundingClientRect().top < 0) section.scrollIntoView({ block: 'start' });
        if (this.ratingsUserId) {
            this.loadRecentRatings(this.ratingsUserId);
        }
    }

    /** Says what the list shows; the reset button leaves with its own focus kept on the filter. */
    updateRatingFilterStatus() {
        const { ratingFilterStatus: status, ratingFilterReset: button, ratingFilterResetLabel: label } = this.elements;
        const active = this.ratingFilter != null;
        const count = this.ratingCounts?.get(this.ratingFilter) || 0;
        const hasRatings = [...(this.ratingCounts?.values() || [])].some(Boolean);
        if (status) {
            const found = active ? count : this.ratingMatches?.movieIds.size;
            status.textContent = this.ratingMatches
                ? i18n.get(active ? 'profile.taste.search_found_score' : 'profile.taste.search_found').replace('{rating}', this.ratingFilter).replace('{count}', found)
                : active
                    ? i18n.get('profile.taste.filter_active').replace('{rating}', this.ratingFilter).replace('{count}', count)
                    : hasRatings ? i18n.get('profile.taste.filter_hint') : '';
        }
        if (!button) return;
        button.hidden = !active;
        if (label) label.textContent = i18n.get('profile.taste.filter_reset');
        if (!button.dataset.bound) {
            button.dataset.bound = 'true';
            button.addEventListener('click', () => {
                const row = this.elements.ratingDistribution?.querySelector('.rating-distribution__row.is-active');
                this.setRatingFilter(null);
                row?.focus({ preventScroll: true });
            });
        }
    }

    /** The search field over the ratings: every title of the profile, not only the cards on screen. */
    setupRatingSearch() {
        const { ratingSearch: input, ratingSearchClear: clear } = this.elements;
        if (!input) return;
        let timer = 0;
        const apply = () => {
            clearTimeout(timer);
            clear.hidden = !input.value;
            const query = input.value.trim();
            if (query === this.ratingQuery) return;
            this.ratingQuery = query;
            if (this.ratingsUserId) this.loadRecentRatings(this.ratingsUserId);
        };
        const reset = () => {
            input.value = '';
            apply();
        };
        input.addEventListener('input', () => {
            clear.hidden = !input.value;
            clearTimeout(timer);
            timer = setTimeout(apply, 150);
        });
        input.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !input.value) return;
            event.preventDefault();
            reset();
        });
        clear.addEventListener('click', () => {
            reset();
            input.focus();
        });
    }

    /** Matches of the search field for the current profile; null without a query. */
    async findRatingMatches() {
        return this.ratingQuery ? this.insightsView.findRatings(this.ratingQuery) : null;
    }

    /** A title with the searched words marked; the pieces are escaped one by one. */
    static highlightTitle(title, query) {
        const words = String(query || '').split(/\s+/).filter(Boolean)
            .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[её]/giu, '[её]'));
        if (!words.length) return Utils.escapeHtml(title);
        return String(title).split(new RegExp(`(${words.join('|')})`, 'giu'))
            .map((part, index) => (index % 2 ? `<mark>${Utils.escapeHtml(part)}</mark>` : Utils.escapeHtml(part))).join('');
    }

    async loadRecentRatings(userId = null) {
        const targetUserId = userId || (this.currentUser ? this.currentUser.uid : null);
        if (!targetUserId) return;

        if (this.ratingsUserId !== targetUserId && this.ratingFilter != null) {
            this.ratingFilter = null;
            this.updateRatingFilterStatus();
        }
        if (this.elements.ratingSearch) {
            const label = i18n.get(this.viewingOtherUser ? 'profile.taste.search_label_other' : 'profile.taste.search_label');
            this.elements.ratingSearch.placeholder = label;
            this.elements.ratingSearch.setAttribute('aria-label', label);
        }
        this.ratingsUserId = targetUserId;
        // Filter switches reload the list; only the latest request may render.
        const requestId = this.ratingsRequestId = (this.ratingsRequestId || 0) + 1;
        this.ratingsOffset = 0;
        this.ratingsLimit = 10;
        this.hasMoreRatings = true;
        this.isLoadingMoreRatings = false;

        try {
            const matches = await this.findRatingMatches();
            if (this.ratingsRequestId !== requestId) return;
            if (matches !== (this.ratingMatches ?? null)) {
                this.ratingMatches = matches;
                this.renderRatingDistribution();
            }
            const ratings = await this.profileService.getRecentRatings(targetUserId, this.ratingsLimit, 0, { throwOnError: true, rating: this.ratingFilter ?? null, onlyMovieIds: matches?.movieIds ?? null, knownMovies: this.insightsView?.data?.movies ?? null });
            if (this.ratingsRequestId !== requestId) return;
            this.displayRecentRatings(ratings);
            this.ratingsOffset = ratings.length;
            if (ratings.length < this.ratingsLimit) {
                this.hasMoreRatings = false;
            } else {
                this.setupRatingsInfiniteScroll();
            }
        } catch (error) {
            if (this.ratingsRequestId !== requestId) return;
            console.error('Error loading recent ratings:', error);
            this.hasMoreRatings = false;
            this.renderRecentRatingsError(() => this.loadRecentRatings(targetUserId));
        }
    }

    /** Replaces the list with a failure message and a retry button. */
    renderRecentRatingsError(onRetry) {
        const list = this.elements.recentRatingsList;
        if (!list) return;
        list.innerHTML = `
            <div class="recent-ratings-error" role="alert">
                <span>${Utils.escapeHtml(i18n.get('profile.recent_ratings_failed'))}</span>
                <button type="button" class="btn-view-all recent-ratings-retry">${Utils.escapeHtml(i18n.get('profile.try_again'))}</button>
            </div>`;
        list.querySelector('.recent-ratings-retry')?.addEventListener('click', () => {
            list.innerHTML = `
                <div class="app-loader app-loader--inline app-loader--compact" role="status">
                    <div class="app-loader__indicator" aria-hidden="true"></div>
                </div>`;
            onRetry();
        });
    }

    setupRatingsInfiniteScroll() {
        if (this.ratingsObserver) {
            this.ratingsObserver.disconnect();
        }

        const sentinel = this.elements.recentRatingsSentinel || document.getElementById('recentRatingsSentinel');
        if (sentinel && 'IntersectionObserver' in window) {
            this.ratingsObserver = new IntersectionObserver((entries) => {
                if (entries[0].isIntersecting && this.hasMoreRatings && !this.isLoadingMoreRatings) {
                    this.loadMoreRecentRatings();
                }
            }, {
                rootMargin: '250px'
            });
            this.ratingsObserver.observe(sentinel);
        }

        if (!this.ratingsScrollHandler) {
            this.ratingsScrollHandler = () => {
                if (this.hasMoreRatings && !this.isLoadingMoreRatings) {
                    const scrollPosition = window.innerHeight + window.scrollY;
                    const threshold = document.body.offsetHeight - 500;
                    if (scrollPosition >= threshold) {
                        this.loadMoreRecentRatings();
                    }
                }
            };
            window.addEventListener('scroll', this.ratingsScrollHandler, { passive: true });
        }
    }

    async loadMoreRecentRatings() {
        if (!this.ratingsUserId || !this.hasMoreRatings || this.isLoadingMoreRatings) return;

        this.isLoadingMoreRatings = true;
        if (this.elements.recentRatingsLoader) {
            this.elements.recentRatingsLoader.style.display = 'block';
        }

        try {
            const requestId = this.ratingsRequestId;
            const newRatings = await this.profileService.getRecentRatings(this.ratingsUserId, this.ratingsLimit, this.ratingsOffset, { throwOnError: true, rating: this.ratingFilter ?? null, onlyMovieIds: this.ratingMatches?.movieIds ?? null, knownMovies: this.insightsView?.data?.movies ?? null });
            if (this.ratingsRequestId !== requestId) return;
            if (newRatings.length < this.ratingsLimit) {
                this.hasMoreRatings = false;
            }

            if (newRatings.length > 0) {
                this.ratingsOffset += newRatings.length;
                this.appendRecentRatings(newRatings);
            }
        } catch (error) {
            // hasMoreRatings stays true, so the next scroll retries this page.
            console.error('Error loading more recent ratings:', error);
        } finally {
            this.isLoadingMoreRatings = false;
            if (this.elements.recentRatingsLoader) {
                this.elements.recentRatingsLoader.style.display = 'none';
            }
        }
    }

    createRatingCardHTML(rating, ratedPrefix) {
        // Title, genres and poster come from shared movie documents that any approved
        // user can edit: every value is escaped and the poster URL scheme is checked.
        const movie = rating.movie || {};
        const movieId = rating.movieId ?? '';
        const movieTitle = movie.name || movie.alternativeName || i18n.get('profile.unknown_title');
        const movieYear = movie.year ? ` (${movie.year})` : '';
        const posterUrl = safeImageUrl(movie.posterUrl);
        const genres = (Array.isArray(movie.genres) ? movie.genres : []).map(g => g?.name || g).filter(Boolean).join(', ') || i18n.get('profile.ui.unknown_genres');
        const ratingDate = this.profileService.formatDate(rating.createdAt);
        const href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(movieId)}`);
        const placeholderSvg = (typeof Icons !== 'undefined' && Icons.MOVIE_CLAPPER) ? Icons.MOVIE_CLAPPER : '<svg data-icon="FILM" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 3H15A3 3 0 0 1 18 6V14A3 3 0 0 1 15 17H5A3 3 0 0 1 2 14V6A3 3 0 0 1 5 3ZM7.5 5H12.5A0.5 0.5 0 0 1 13 5.5V8.5A0.5 0.5 0 0 1 12.5 9H7.5A0.5 0.5 0 0 1 7 8.5V5.5A0.5 0.5 0 0 1 7.5 5ZM7.5 11H12.5A0.5 0.5 0 0 1 13 11.5V14.5A0.5 0.5 0 0 1 12.5 15H7.5A0.5 0.5 0 0 1 7 14.5V11.5A0.5 0.5 0 0 1 7.5 11ZM4 5H5A0.5 0.5 0 0 1 5.5 5.5V6.5A0.5 0.5 0 0 1 5 7H4A0.5 0.5 0 0 1 3.5 6.5V5.5A0.5 0.5 0 0 1 4 5ZM4 9H5A0.5 0.5 0 0 1 5.5 9.5V10.5A0.5 0.5 0 0 1 5 11H4A0.5 0.5 0 0 1 3.5 10.5V9.5A0.5 0.5 0 0 1 4 9ZM4 13H5A0.5 0.5 0 0 1 5.5 13.5V14.5A0.5 0.5 0 0 1 5 15H4A0.5 0.5 0 0 1 3.5 14.5V13.5A0.5 0.5 0 0 1 4 13ZM15 5H16A0.5 0.5 0 0 1 16.5 5.5V6.5A0.5 0.5 0 0 1 16 7H15A0.5 0.5 0 0 1 14.5 6.5V5.5A0.5 0.5 0 0 1 15 5ZM15 9H16A0.5 0.5 0 0 1 16.5 9.5V10.5A0.5 0.5 0 0 1 16 11H15A0.5 0.5 0 0 1 14.5 10.5V9.5A0.5 0.5 0 0 1 15 9ZM15 13H16A0.5 0.5 0 0 1 16.5 13.5V14.5A0.5 0.5 0 0 1 16 15H15A0.5 0.5 0 0 1 14.5 14.5V13.5A0.5 0.5 0 0 1 15 13Z"/></svg>';
        const safeTitle = Utils.escapeHtml(movieTitle);
        // Only the owner pins favorites; the button sits beside the link, not inside it.
        const pinButton = this.viewingOtherUser || !movieId || !this.insightsView ? '' : this.insightsView.pinButtonHTML({
            movieId: String(movieId),
            title: movie.name || movie.alternativeName || '',
            posterUrl,
            year: movie.year || ''
        });

        return `
            <div class="recent-rating-item${pinButton ? ' recent-rating-item--pinnable' : ''}">
            <a href="${Utils.escapeHtml(href)}" class="recent-rating-card" data-movie-id="${Utils.escapeHtml(movieId)}">
                <div class="poster">
                    ${posterUrl 
                        ? `<img src="${Utils.escapeHtml(posterUrl)}" alt="${safeTitle}" loading="lazy" decoding="async">`
                        : `<div class="poster-placeholder">${placeholderSvg}</div>`
                    }
                </div>
                <div class="info">
                    <div class="title">${ProfilePageManager.highlightTitle(movieTitle, this.ratingQuery)}${Utils.escapeHtml(movieYear)}</div>
                    <div class="genres">${Utils.escapeHtml(genres)}</div>
                    <div class="date">${Utils.escapeHtml(ratedPrefix)}${Utils.escapeHtml(ratingDate)}</div>
                </div>
                <div class="rating">
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>
                    <span>${Utils.escapeHtml(rating.rating)}</span>
                </div>
            </a>
            ${pinButton}
            </div>
        `;
    }

    displayRecentRatings(ratings) {
        if (!this.elements.recentRatingsList) return;

        if (ratings.length === 0) {
            const emptyText = this.ratingMatches
                ? i18n.get(this.ratingFilter != null ? 'profile.taste.search_empty_score' : 'profile.taste.search_empty')
                    .replace('{rating}', this.ratingFilter).replace('{query}', () => this.ratingQuery)
                : this.ratingFilter != null
                ? i18n.get('profile.taste.filter_empty')
                : i18n.get(this.viewingOtherUser ? 'profile.ui.ratings_empty_other' : 'profile.ui.ratings_empty');
            this.elements.recentRatingsList.innerHTML = `<p class="recent-ratings-empty">${Utils.escapeHtml(emptyText)}</p>`;
            return;
        }

        const ratedPrefix = i18n.get('profile.ui.rated_prefix');
        
        // Deduplicate ratings array by movieId
        const uniqueRatings = [];
        const seenMovieIds = new Set();
        for (const rating of ratings) {
            const movieId = String(rating.movieId || rating.id);
            if (!seenMovieIds.has(movieId)) {
                seenMovieIds.add(movieId);
                uniqueRatings.push(rating);
            }
        }

        const ratingsHTML = uniqueRatings.map(rating => this.createRatingCardHTML(rating, ratedPrefix)).join('');
        this.elements.recentRatingsList.innerHTML = ratingsHTML;
        this.insightsView?.bindPinButtons(this.elements.recentRatingsList);
    }

    appendRecentRatings(ratings) {
        if (!this.elements.recentRatingsList || ratings.length === 0) return;

        const ratedPrefix = i18n.get('profile.ui.rated_prefix');
        const existingMovieIds = new Set(
            Array.from(this.elements.recentRatingsList.querySelectorAll('.recent-rating-card'))
                .map(el => el.getAttribute('data-movie-id'))
                .filter(Boolean)
        );

        const newUniqueRatings = [];
        for (const rating of ratings) {
            const movieId = String(rating.movieId || rating.id);
            if (!existingMovieIds.has(movieId)) {
                existingMovieIds.add(movieId);
                newUniqueRatings.push(rating);
            }
        }

        if (newUniqueRatings.length === 0) return;

        const tempContainer = document.createElement('div');
        tempContainer.innerHTML = newUniqueRatings.map(rating => this.createRatingCardHTML(rating, ratedPrefix)).join('');

        const fragment = document.createDocumentFragment();
        const newCards = Array.from(tempContainer.children);
        newCards.forEach(card => fragment.appendChild(card));

        this.elements.recentRatingsList.appendChild(fragment);
    }

    static TABS = Object.freeze(['overview', 'statistics', 'achievements']);

    /** Tabs under the profile header; ?tab=statistics and ?tab=achievements open theirs. */
    setupTabs() {
        this.activeTab = new URLSearchParams(window.location.search).get('tab');
        const tabs = Array.from(document.querySelectorAll('[data-profile-tab]'));
        tabs.forEach(tab => {
            tab.addEventListener('click', () => this.setTab(tab.dataset.profileTab));
            tab.addEventListener('keydown', event => {
                if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                event.preventDefault();
                const next = tabs[(tabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
                this.setTab(next.dataset.profileTab);
                next.focus();
            });
        });
        document.getElementById('achFrameToggle')?.addEventListener('change', event => this.saveRankFrameVisibility(event.target.checked));
        // Showcase links point at the tab; inside the profile they switch it in place.
        document.getElementById('profileAchievements')?.addEventListener('click', event => {
            const link = event.target.closest('a[href*="tab=achievements"]');
            if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
            event.preventDefault();
            this.setTab('achievements');
            document.getElementById('profileTabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        this.setTab(this.activeTab, { updateUrl: false });
    }

    setTab(name, { updateUrl = true } = {}) {
        this.activeTab = ProfilePageManager.TABS.includes(name) ? name : 'overview';
        document.querySelectorAll('[data-profile-tab]').forEach(tab => {
            const active = tab.dataset.profileTab === this.activeTab;
            tab.classList.toggle('is-active', active);
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            const panel = document.getElementById(tab.getAttribute('aria-controls'));
            if (panel) panel.hidden = !active;
        });
        if (updateUrl) {
            const url = new URL(window.location.href);
            if (this.activeTab === 'overview') url.searchParams.delete('tab');
            else url.searchParams.set('tab', this.activeTab);
            history.replaceState(history.state, '', url);
        }
        if (this.activeTab === 'achievements') this.showAchievementsTab();
        if (this.activeTab === 'statistics') this.insightsView?.showStatistics();
    }

    showAchievementsTab() {
        if (!this.userProfile || !this.achievementsView) return;
        this.achievementsView.show({
            uid: this.userProfile.uid || this.currentUser?.uid,
            isOwn: !this.viewingOtherUser,
            profile: this.userProfile
        });
    }

    /** Lets the navbar draw the signed-in user's frame without reading Firestore on every page. */
    publishNavRankFrame(level) {
        const uid = this.currentUser?.uid;
        if (!uid || typeof chrome === 'undefined' || !chrome.storage?.local) return;
        chrome.storage.local.set({ navRankFrame: { uid, level } }).catch?.(() => {});
    }

    /** Stores the chosen frame (null follows the current rank); the picker already updated the preview. */
    async saveRankFrameLevel(level, { show = false } = {}) {
        const uid = this.currentUser?.uid;
        if (!uid || this.viewingOtherUser || !this.userProfile) return;
        if (show && this.userProfile.showRankFrame === false) this.saveRankFrameVisibility(true);
        this.renderAchievements();
        clearTimeout(this.frameSaveTimer);
        // Paging through frames quickly writes once, for the last choice.
        this.frameSaveTimer = setTimeout(async () => {
            try {
                await firebaseManager.db.collection('users').doc(uid).update({
                    rankFrameLevel: level ?? firebase.firestore.FieldValue.delete(),
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                });
                await this.saveProfileCache(uid, this.userProfile, this.userProfile.stats);
            } catch (error) {
                console.error('ProfilePage: frame choice save failed', error);
                if (typeof Utils !== 'undefined') Utils.showToast(i18n.get('achievements.frame_save_failed'), 'error');
            }
        }, 500);
    }

    async saveRankFrameVisibility(show) {
        const uid = this.currentUser?.uid;
        if (!uid || this.viewingOtherUser || !this.userProfile) return;
        const previous = this.userProfile.showRankFrame;
        this.userProfile.showRankFrame = show;
        this.renderAchievements();
        try {
            await firebaseManager.db.collection('users').doc(uid).update({
                showRankFrame: show,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            await this.saveProfileCache(uid, this.userProfile, this.userProfile.stats);
        } catch (error) {
            console.error('ProfilePage: frame visibility save failed', error);
            this.userProfile.showRankFrame = previous;
            this.renderAchievements();
            if (typeof Utils !== 'undefined') Utils.showToast(i18n.get('achievements.frame_save_failed'), 'error');
        }
    }

    /** Keeps the showcase and the profile cache in step with a fresh recompute. */
    applyAchievements(stored, points, persist = false) {
        if (!this.userProfile) return;
        this.userProfile.achievements = stored;
        this.userProfile.achievementPoints = points;
        this.renderAchievements();
        // What no recompute can find again must not be missing from the cached profile.
        if (persist && this.currentUser?.uid) this.saveProfileCache(this.currentUser.uid, this.userProfile, this.userProfile.stats);
        try { localStorage.setItem(`achievementsSyncedAt_${this.userProfile.uid}`, String(Date.now())); } catch { /* optional throttle */ }
    }

    renderAchievements() {
        if (!this.userProfile) return;
        // Profile rank frame around the avatar, from the stored achievement tiers.
        const frame = document.getElementById('profileRankFrame');
        const rank = rankFor(totalPoints(this.userProfile.achievements || {}));
        // The owner can hide the frame; it is then hidden for every viewer.
        const showFrame = this.userProfile.showRankFrame !== false;
        const shownLevel = frameLevel(rank.level, this.userProfile.rankFrameLevel, catFrameUnlocked(this.userProfile.achievements));
        const toggleWrap = document.getElementById('achFrameToggleWrap');
        if (toggleWrap) {
            toggleWrap.hidden = this.viewingOtherUser || shownLevel === 0;
            document.getElementById('achFrameToggle').checked = showFrame;
        }
        if (!this.viewingOtherUser) this.publishNavRankFrame(showFrame ? shownLevel : 0);
        if (frame) {
            const visible = shownLevel !== 0 && showFrame;
            frame.hidden = !visible;
            // The ribbon hangs below the photo: keep it clear of the name.
            frame.parentElement?.classList.toggle('has-rank-frame', visible);
            // A rank's frame carries that rank's name on its ticket; the cat's has its own lettering.
            const words = shownLevel > 0 ? i18n.get('achievements.rank_' + shownLevel) : true;
            // Keyed by the level and the words: an illustrated frame's markup differs on every call (its gradient
            // ids), and painting it again would restart its motion.
            setMarkup(frame, visible ? renderAvatarFrame(shownLevel, { label: words }) : '', `frame:${visible ? `${shownLevel}:${words}` : 0}`);
            // The frame is decorative; the rank is spelled out in the header metadata.
            const label = document.getElementById('profileRank');
            const text = document.getElementById('profileRankText');
            if (label && text) {
                label.hidden = rank.level === 0;
                text.textContent = rank.level ? `${i18n.get('achievements.rank')}: ${i18n.get('achievements.rank_' + rank.level)}` : '';
            }
        }
        renderShowcase(document.getElementById('profileAchievements'), this.userProfile.achievements || {}, {
            isOwn: !this.viewingOtherUser,
            uid: this.userProfile.uid || this.currentUser?.uid,
            i18n
        });
    }

    /**
     * Refreshes the owner's achievements in the background: at once when something they
     * count has changed (a rating, a bookmark, a game: FirebaseManager.markAchievementsPending),
     * otherwise at most once per SYNC_INTERVAL_MS. The «Достижения» tab always recomputes.
     */
    async syncAchievements(uid) {
        if (!uid || !this.achievementService || typeof firebaseManager === 'undefined') return;
        if (this.activeTab === 'achievements') return;
        const pending = await firebaseManager.achievementsPendingSince?.(uid);
        try {
            // A recompute that failed (offline, refused by the rules) is not repeated on every visit.
            if (Date.now() - Number(localStorage.getItem(`achievementsSyncFailedAt_${uid}`) || 0) < ProfilePageManager.ACHIEVEMENTS_RETRY_MS) return;
            if (!pending && Date.now() - Number(localStorage.getItem(`achievementsSyncedAt_${uid}`) || 0) < SYNC_INTERVAL_MS) return;
        } catch { /* storage unavailable: sync anyway */ }
        await this.recomputeAchievements(uid).catch(() => {});
    }

    static ACHIEVEMENTS_RETRY_MS = 30 * 60 * 1000;
    static INSIGHTS_WAIT_MS = 15000;

    /** Movie metadata the statistics already read for this user, so the recompute does not read it again. */
    async knownMovies(uid) {
        const ready = this.insightsView?.ready?.promise;
        if (!ready) return null;
        const data = await Promise.race([
            ready.catch(() => null),
            new Promise(resolve => setTimeout(() => resolve(null), ProfilePageManager.INSIGHTS_WAIT_MS))
        ]);
        return data && data.targetUid === uid && data.movies ? data.movies : null;
    }

    /**
     * The owner's one recompute, shared by the background refresh and the «Достижения» tab:
     * it stores the result, clears the pending mark and announces new tiers once.
     */
    recomputeAchievements(uid) {
        if (this.achievementSync?.uid === uid) return this.achievementSync.promise;
        const promise = (async () => {
            const startedAt = Date.now();
            const movies = await this.knownMovies(uid);
            const synced = await this.achievementService.sync(uid, this.userProfile || {}, { movies });
            await firebaseManager.clearAchievementsPending?.(uid, startedAt);
            try {
                localStorage.setItem(`achievementsSyncedAt_${uid}`, String(Date.now()));
                localStorage.removeItem(`achievementsSyncFailedAt_${uid}`);
            } catch { /* optional throttle */ }
            if (this.userProfile && (this.userProfile.uid || this.currentUser?.uid) === uid && !this.viewingOtherUser) {
                this.applyAchievements(synced.stored, synced.points);
                // The open den plays the cat's step itself instead of a toast under its backdrop.
                const denPlayed = synced.trailStep && this.achievementsView?.advanceDen(synced.trailStep);
                announceAchievements(denPlayed ? { ...synced, trailStep: 0 } : synced, {
                    i18n,
                    onOpen: this.activeTab === 'achievements' ? null : () => this.openAchievementsTab()
                });
            }
            return synced;
        })();
        this.achievementSync = { uid, promise };
        promise.catch(error => {
            console.warn('ProfilePage: achievements sync failed', error);
            try { localStorage.setItem(`achievementsSyncFailedAt_${uid}`, String(Date.now())); } catch { /* optional */ }
        }).finally(() => {
            if (this.achievementSync?.promise === promise) this.achievementSync = null;
        });
        return promise;
    }

    /** «Открыть» on the achievements toast. */
    openAchievementsTab() {
        this.setTab('achievements');
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        document.getElementById('profileTabs')?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    }

    /** Stores the pinned top-5 on the user's profile and refreshes the profile cache. */
    async savePinnedMovies(pinnedMovies) {
        const uid = this.currentUser?.uid;
        if (!uid || this.viewingOtherUser || !this.userService) throw new Error('Pinned favorites belong to the signed-in user');
        // One write: updateUserProfile() also reads the document before and after.
        await firebaseManager.db.collection('users').doc(uid).update({
            pinnedMovies,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        if (this.userProfile) {
            this.userProfile.pinnedMovies = pinnedMovies;
            await this.saveProfileCache(uid, this.userProfile, this.userProfile.stats);
        }
    }

    openEditModal() {
        if (!this.userProfile) return;
        
        if (this.viewingOtherUser) {
            return;
        }

        this.populateEditForm();

        const isGoogle = this.currentUser && 
            Array.isArray(this.currentUser.providerData) && 
            this.currentUser.providerData.some(p => p.providerId === 'google.com');

        if (this.elements.passwordSection) {
            this.elements.passwordSection.style.display = isGoogle ? 'none' : 'block';
        }

        this.showModal(this.elements.editProfileModal, this.elements.firstNameInput);
    }

    closeEditModal() {
        this.hideModal(this.elements.editProfileModal);
        this.resetForm();
    }

    populateEditForm() {
        if (!this.userProfile) return;

        const profile = this.userProfile;
        const firstName = profile.firstName || '';
        const lastName = profile.lastName || '';
        const username = profile.username || this.userService.generateUsernameFromEmail(profile.email);
        const bio = profile.bio || '';
        const displayNameFormat = profile.displayNameFormat || 'fullname';
const photoURL = profile.photoURL || '';
        const bannerURL = profile.bannerURL || '';

        if (this.elements.firstNameInput) {
            this.elements.firstNameInput.value = firstName;
        }
        if (this.elements.lastNameInput) {
            this.elements.lastNameInput.value = lastName;
        }
        if (this.elements.usernameInput) {
            this.elements.usernameInput.value = username;
        }
        if (this.elements.bioInput) {
            this.elements.bioInput.value = bio;
            this.updateBioCharCount();
        }
        if (this.elements.displayNameFormatInput) {
            this.elements.displayNameFormatInput.value = displayNameFormat;
        }

        this.photoPreview = photoURL;
        this.updatePhotoPreview();

        this.bannerPreview = bannerURL;
        this.updateBannerPreview();
    }

    updatePhotoPreview() {
        if (this.photoPreview) {
            if (this.elements.photoPreviewImg) {
                this.elements.photoPreviewImg.src = this.photoPreview;
                this.elements.photoPreviewImg.style.display = 'block';
            }
            if (this.elements.photoPlaceholder) {
                this.elements.photoPlaceholder.style.display = 'none';
            }
            if (this.elements.removePhotoBtn) {
                this.elements.removePhotoBtn.style.display = 'block';
            }
        } else {
            if (this.elements.photoPreviewImg) {
                this.elements.photoPreviewImg.style.display = 'none';
            }
            if (this.elements.photoPlaceholder) {
                const firstName = this.elements.firstNameInput?.value || '';
                const lastName = this.elements.lastNameInput?.value || '';
                if (this.elements.photoInitials) {
                    this.elements.photoInitials.textContent = 
                        (firstName[0] || '').toUpperCase() + (lastName[0] || '').toUpperCase() || 'U';
                }
                this.elements.photoPlaceholder.style.display = 'flex';
            }
            if (this.elements.removePhotoBtn) {
                this.elements.removePhotoBtn.style.display = 'none';
            }
        }
    }

    handlePhotoChange(e) {
        const file = e.target.files?.[0];
        if (!file) return;

        const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        if (!validTypes.includes(file.type)) {
            Utils.showToast(i18n.get('profile.edit_modal.file_type_invalid'), 'error');
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            Utils.showToast(i18n.get('profile.edit_modal.file_too_large'), 'error');
            return;
        }

        if (file.type === 'image/gif') {
            this.selectAnimatedImage(file, 'avatar');
            return;
        }

        const reader = new FileReader();
        reader.onloadend = () => {
            this.openCropper(reader.result, 'avatar');
        };
        reader.readAsDataURL(file);
    }

    handleRemovePhoto() {
        this.photoFile = null;
        this.photoPreview = null;
        if (this.elements.photoInput) {
            this.elements.photoInput.value = '';
        }
        this.updatePhotoPreview();
    }

    updateBannerPreview() {
        if (this.bannerPreview) {
            if (this.elements.bannerPreviewImg) {
                this.elements.bannerPreviewImg.src = this.bannerPreview;
                this.elements.bannerPreviewImg.style.display = 'block';
            }
            if (this.elements.bannerPlaceholder) {
                this.elements.bannerPlaceholder.style.display = 'none';
            }
            if (this.elements.removeBannerBtn) {
                this.elements.removeBannerBtn.style.display = 'block';
            }
        } else {
            if (this.elements.bannerPreviewImg) {
                this.elements.bannerPreviewImg.style.display = 'none';
            }
            if (this.elements.bannerPlaceholder) {
                this.elements.bannerPlaceholder.style.display = 'flex';
            }
            if (this.elements.removeBannerBtn) {
                this.elements.removeBannerBtn.style.display = 'none';
            }
        }
    }

    handleBannerChange(e) {
        const file = e.target.files?.[0];
        if (!file) return;

        const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        if (!validTypes.includes(file.type)) {
            Utils.showToast(i18n.get('profile.edit_modal.file_type_invalid'), 'error');
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            Utils.showToast(i18n.get('profile.edit_modal.file_too_large'), 'error');
            return;
        }

        if (file.type === 'image/gif') {
            this.selectAnimatedImage(file, 'banner');
            return;
        }

        const reader = new FileReader();
        reader.onloadend = () => {
            this.openCropper(reader.result, 'banner');
        };
        reader.readAsDataURL(file);
    }

    handleRemoveBanner() {
        this.bannerFile = null;
        this.bannerPreview = null;
        if (this.elements.bannerInput) {
            this.elements.bannerInput.value = '';
        }
        this.updateBannerPreview();
    }

    /**
     * A GIF keeps its animation, so it skips the cropper. It is shown at once and
     * re-encoded in the background as a smaller animated WebP, which replaces it
     * as the file to upload unless the user has chosen something else meanwhile.
     * When the conversion is unavailable or would not make the file smaller, the
     * GIF itself is uploaded.
     */
    selectAnimatedImage(file, mode) {
        const fileKey = mode === 'avatar' ? 'photoFile' : 'bannerFile';
        const previewKey = mode === 'avatar' ? 'photoPreview' : 'bannerPreview';
        const isSelected = (candidate) => this[fileKey] === candidate;
        const showPreview = (candidate) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                if (!isSelected(candidate)) return;
                this[previewKey] = reader.result;
                if (mode === 'avatar') this.updatePhotoPreview();
                else this.updateBannerPreview();
            };
            reader.readAsDataURL(candidate);
        };

        this[fileKey] = file;
        showPreview(file);
        Utils.showToast(i18n.get('profile.cropper.gif_bypass'), 'info');

        (this.imageCompression ||= {})[mode] = compressAnimatedImage(file, mode, { isCurrent: () => isSelected(file) })
            .then(compressed => {
                if (!compressed || !isSelected(file)) return;
                this[fileKey] = compressed;
                showPreview(compressed);
            })
            .catch(error => {
                console.warn('ProfilePage: Could not compress the animated image; the original will be uploaded:', error);
            });
    }

    // --- CROPPER LOGIC ---
    openCropper(dataUrl, mode) {
        this.currentCropperMode = mode;
        if (this.elements.cropperImage) {
            this.elements.cropperImage.src = dataUrl;
        }
        if (this.elements.cropperTabs) {
            this.elements.cropperTabs.style.display = 'flex';
        }
        this.setCropperMode(mode);
        this.showModal(this.elements.cropperModal, this.elements.cropperSelection);
        // Wait for image to load to set initial selection
        this.elements.cropperImage.onload = () => {
            this.resetCropperSelection();
        };
    }

    closeCropper() {
        this.hideModal(this.elements.cropperModal);
        if (this.elements.photoInput) this.elements.photoInput.value = '';
        if (this.elements.bannerInput) this.elements.bannerInput.value = '';
    }

    setCropperMode(mode) {
        this.currentCropperMode = mode;
        if (this.elements.cropperTabAvatar) {
            this.elements.cropperTabAvatar.classList.toggle('active', mode === 'avatar');
        }
        if (this.elements.cropperTabBanner) {
            this.elements.cropperTabBanner.classList.toggle('active', mode === 'banner');
        }
        if (this.elements.cropperSelection) {
            this.elements.cropperSelection.classList.toggle('mode-banner', mode === 'banner');
        }
        if (this.elements.cropperImage && this.elements.cropperImage.complete) {
            this.resetCropperSelection();
        }
    }

    resetCropperSelection() {
        const img = this.elements.cropperImage;
        const container = this.elements.cropperContainer;
        if (!img || !container) return;
        
        const imgRect = img.getBoundingClientRect();
        
        let targetRatio = this.currentCropperMode === 'avatar' ? 1 : 3; // 3:1 for banner, giving it more height than 16:3
        
        let sizeW = imgRect.width * 0.8;
        let sizeH = sizeW / targetRatio;
        
        if (sizeH > imgRect.height * 0.8) {
            sizeH = imgRect.height * 0.8;
            sizeW = sizeH * targetRatio;
        }
        
        this.cropperData = {
            x: (imgRect.width - sizeW) / 2,
            y: (imgRect.height - sizeH) / 2,
            w: sizeW,
            h: sizeH
        };
        
        this.updateCropperDOM();
    }

    updateCropperDOM() {
        if (!this.elements.cropperSelection) return;
        this.elements.cropperSelection.style.left = `${this.cropperData.x}px`;
        this.elements.cropperSelection.style.top = `${this.cropperData.y}px`;
        this.elements.cropperSelection.style.width = `${this.cropperData.w}px`;
        this.elements.cropperSelection.style.height = `${this.cropperData.h}px`;
    }

    setupCropperDragAndDrop() {
        if (!this.elements.cropperSelection || !this.elements.cropperContainer) return;
        
        this.isDraggingCropper = false;
        this.isResizingCropper = false;
        this.resizeHandle = null;
        this.dragStartX = 0;
        this.dragStartY = 0;

        const selection = this.elements.cropperSelection;

        const pointerDown = (e) => {
            if (e.target.classList.contains('cropper-handle')) {
                this.isResizingCropper = true;
                this.resizeHandle = e.target.className.replace('cropper-handle ', '').trim();
            } else if (e.target === selection || selection.contains(e.target)) {
                this.isDraggingCropper = true;
            } else {
                return;
            }
            e.preventDefault();
            // `||` treated a pointer at x/y = 0 as missing and produced NaN.
            this.dragStartX = e.touches?.[0]?.clientX ?? e.clientX;
            this.dragStartY = e.touches?.[0]?.clientY ?? e.clientY;
            this.initialCropperData = { ...this.cropperData };
        };

        const pointerMove = (e) => {
            if (!this.isDraggingCropper && !this.isResizingCropper) return;
            e.preventDefault();

            const clientX = e.touches?.[0]?.clientX ?? e.clientX;
            const clientY = e.touches?.[0]?.clientY ?? e.clientY;
            const dx = clientX - this.dragStartX;
            const dy = clientY - this.dragStartY;
            const imgRect = this.elements.cropperImage.getBoundingClientRect();
            
            let targetRatio = this.currentCropperMode === 'avatar' ? 1 : 3;

            if (this.isDraggingCropper) {
                let newX = this.initialCropperData.x + dx;
                let newY = this.initialCropperData.y + dy;
                
                // bounds
                newX = Math.max(0, Math.min(newX, imgRect.width - this.cropperData.w));
                newY = Math.max(0, Math.min(newY, imgRect.height - this.cropperData.h));
                
                this.cropperData.x = newX;
                this.cropperData.y = newY;
            } else if (this.isResizingCropper) {
                let { x, y, w, h } = this.initialCropperData;
                
                let newW = w;
                let newX = x;
                let newY = y;
                
                if (this.resizeHandle.includes('right')) newW = w + dx;
                if (this.resizeHandle.includes('left')) { newW = w - dx; }
                
                if (newW < 50) newW = 50;
                let newH = newW / targetRatio;
                
                if (this.resizeHandle.includes('left')) {
                    newX = x + (w - newW);
                }
                if (this.resizeHandle.includes('top')) {
                    newY = y + (h - newH);
                }
                
                if (newX < 0) { newW += newX; newX = 0; newH = newW / targetRatio; if(this.resizeHandle.includes('top')) newY = y + (h - newH); }
                if (newY < 0) { newH += newY; newY = 0; newW = newH * targetRatio; if(this.resizeHandle.includes('left')) newX = x + (w - newW); }
                if (newX + newW > imgRect.width) { newW = imgRect.width - newX; newH = newW / targetRatio; if(this.resizeHandle.includes('top')) newY = y + (h - newH); }
                if (newY + newH > imgRect.height) { newH = imgRect.height - newY; newW = newH * targetRatio; if(this.resizeHandle.includes('left')) newX = x + (w - newW); }

                this.cropperData = { x: newX, y: newY, w: newW, h: newH };
            }
            this.updateCropperDOM();
        };

        const pointerUp = () => {
            this.isDraggingCropper = false;
            this.isResizingCropper = false;
        };

        selection.addEventListener('mousedown', pointerDown);
        selection.addEventListener('touchstart', pointerDown, {passive: false});
        document.addEventListener('mousemove', pointerMove);
        document.addEventListener('touchmove', pointerMove, {passive: false});
        document.addEventListener('mouseup', pointerUp);
        document.addEventListener('touchend', pointerUp);

        // Keyboard: arrows move the selection (Shift = 1 px), + / - resize it.
        selection.setAttribute('tabindex', '0');
        selection.setAttribute('role', 'group');
        selection.addEventListener('keydown', (e) => this.handleCropperKeydown(e));

        window.addEventListener('resize', () => {
            if (this.isModalOpen(this.elements.cropperModal)) this.resetCropperSelection();
        });
    }

    handleCropperKeydown(e) {
        if (!this.cropperData || !this.elements.cropperImage) return;
        const step = e.shiftKey ? 1 : 10;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        let resize = 0;
        if (e.key === '+' || e.key === '=') resize = step;
        else if (e.key === '-' || e.key === '_') resize = -step;
        if (!moves[e.key] && resize === 0) return;
        e.preventDefault();

        const imgRect = this.elements.cropperImage.getBoundingClientRect();
        const ratio = this.currentCropperMode === 'avatar' ? 1 : 3;
        let { x, y, w, h } = this.cropperData;
        if (resize !== 0) {
            // Resize around the centre, within the image and at least 50 px wide.
            const maxW = Math.min(imgRect.width, imgRect.height * ratio);
            const newW = Math.max(50, Math.min(maxW, w + resize * 2));
            const newH = newW / ratio;
            x += (w - newW) / 2;
            y += (h - newH) / 2;
            w = newW;
            h = newH;
        } else {
            x += moves[e.key][0];
            y += moves[e.key][1];
        }
        this.cropperData = {
            x: Math.max(0, Math.min(x, imgRect.width - w)),
            y: Math.max(0, Math.min(y, imgRect.height - h)),
            w,
            h
        };
        this.updateCropperDOM();
    }

    static CROP_MAX_SIZE = {
        avatar: { width: 512, height: 512 },
        banner: { width: 1500, height: 500 }
    };

    /** Output size of a crop: never upscaled, at most CROP_MAX_SIZE for the mode. */
    static getCropOutputSize(mode, cropW, cropH) {
        const max = ProfilePageManager.CROP_MAX_SIZE[mode] || ProfilePageManager.CROP_MAX_SIZE.banner;
        const scale = Math.min(1, max.width / cropW, max.height / cropH);
        return {
            width: Math.max(1, Math.round(cropW * scale)),
            height: Math.max(1, Math.round(cropH * scale))
        };
    }

    applyCrop() {
        if (!this.elements.cropperImage) return;
        const img = this.elements.cropperImage;
        const naturalW = img.naturalWidth;
        const naturalH = img.naturalHeight;
        const rect = img.getBoundingClientRect();
        
        const scaleX = naturalW / rect.width;
        const scaleY = naturalH / rect.height;
        
        const cropX = this.cropperData.x * scaleX;
        const cropY = this.cropperData.y * scaleY;
        const cropW = this.cropperData.w * scaleX;
        const cropH = this.cropperData.h * scaleY;
        
        // The avatar and banner are shown small everywhere (cards, navigation, the
        // 7-day base64 image cache), so the crop is scaled down to the display size
        // instead of keeping the photo's full resolution.
        const { width: outputW, height: outputH } = ProfilePageManager.getCropOutputSize(this.currentCropperMode, cropW, cropH);
        const canvas = document.createElement('canvas');
        canvas.width = outputW;
        canvas.height = outputH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, outputW, outputH);
        
        // The crop is stored as WebP whatever the source was: the same picture as a
        // PNG is several times heavier, and WebP keeps transparency.
        const dataUrl = canvas.toDataURL('image/webp', 0.9);
        const file = this.dataURLtoFile(dataUrl, `cropped-${this.currentCropperMode}-${Date.now()}.webp`);
        
        if (this.currentCropperMode === 'avatar') {
            this.photoFile = file;
            this.photoPreview = dataUrl;
            this.updatePhotoPreview();
        } else {
            this.bannerFile = file;
            this.bannerPreview = dataUrl;
            this.updateBannerPreview();
        }
        
        this.closeCropper();
    }

    dataURLtoFile(dataurl, filename) {
        let arr = dataurl.split(','), mime = arr[0].match(/:(.*?);/)[1],
            bstr = atob(arr[1]), n = bstr.length, u8arr = new Uint8Array(n);
        while(n--){
            u8arr[n] = bstr.charCodeAt(n);
        }
        return new File([u8arr], filename, {type:mime});
    }
    // --- END CROPPER LOGIC ---

    updateBioCharCount() {
        if (this.elements.bioInput && this.elements.bioCharCount) {
            const length = this.elements.bioInput.value.length;
            this.elements.bioCharCount.textContent = length;
        }
    }

    togglePasswordFields() {
        if (this.elements.passwordFields) {
            const isVisible = this.elements.passwordFields.style.display !== 'none';
            this.elements.passwordFields.style.display = isVisible ? 'none' : 'block';
            this.elements.togglePasswordBtn?.setAttribute('aria-expanded', String(!isVisible));
        }
    }

    async handleFormSubmit(e) {
        e.preventDefault();
        // A second Enter/click while the first save is still checking or uploading
        // would upload the images and write the profile twice.
        if (this.isLoading) return;
        if (!this.currentUser || !this.userProfile || this.viewingOtherUser) return;
        this.clearErrors();

        const formData = {
            firstName: this.elements.firstNameInput?.value.trim() || '',
            lastName: this.elements.lastNameInput?.value.trim() || '',
            username: this.elements.usernameInput?.value.trim() || '',
            bio: this.elements.bioInput?.value.trim() || '',
            displayNameFormat: this.elements.displayNameFormatInput?.value || 'fullname',
            socialLinks: this.userProfile?.socialLinks || {}
        };

        const errors = this.validateForm(formData);
        if (Object.keys(errors).length > 0) {
            this.displayErrors(errors);
            return;
        }

        const passwordData = this.getPasswordData();
        if (passwordData && passwordData.error) {
            this.showFieldError(passwordData.error, 'passwordError');
            return;
        }

        this.setLoading(true);
        const uid = this.currentUser.uid;
        const previous = this.userProfile;
        const uploadedObjects = [];
        let profileSaved = false;

        try {
            // 1. Checks without side effects come first, so a taken username or a
            // wrong current password never leaves a half-saved profile.
            if (formData.username !== (previous.username || '')) {
                let isAvailable;
                try {
                    isAvailable = await this.userService.isUsernameAvailable(formData.username, uid, { throwOnError: true });
                } catch {
                    this.showFieldError(i18n.get('profile.edit_modal.username_check_failed'), 'usernameError');
                    return;
                }
                if (!isAvailable) {
                    this.showFieldError(i18n.get('profile.edit_modal.username_taken'), 'usernameError');
                    return;
                }
            }

            if (passwordData && passwordData.newPassword) {
                try {
                    await firebaseManager.reauthenticateWithPassword(passwordData.currentPassword);
                } catch (error) {
                    this.showFieldError(this.describeSaveError(error), 'passwordError');
                    return;
                }
            }

            // A GIF chosen a moment ago may still be converting; the smaller copy is
            // the one to upload.
            await Promise.allSettled(Object.values(this.imageCompression || {}));

            // 2. New images get their own object names. The previous files stay valid
            // until the profile document points elsewhere and are deleted afterwards.
            const staleObjects = [];
            let photoURL = previous.photoURL || '';
            let photoPath = previous.photoPath || '';
            if (this.photoFile) {
                const upload = await firebaseManager.uploadAvatar(this.photoFile, { versioned: true });
                uploadedObjects.push(upload.photoPath);
                photoURL = upload.photoURL;
                photoPath = upload.photoPath;
                if (previous.photoPath && previous.photoPath !== photoPath) staleObjects.push(previous.photoPath);
            } else if (!this.photoPreview && photoURL) {
                // Also removes photos that are not stored in Storage, such as the
                // Google account photo (they have no photoPath).
                if (previous.photoPath) staleObjects.push(previous.photoPath);
                photoURL = '';
                photoPath = '';
            }

            let bannerURL = previous.bannerURL || '';
            let bannerPath = previous.bannerPath || '';
            if (this.bannerFile) {
                const upload = await firebaseManager.uploadBanner(this.bannerFile, { versioned: true });
                uploadedObjects.push(upload.bannerPath);
                bannerURL = upload.bannerURL;
                bannerPath = upload.bannerPath;
                if (previous.bannerPath && previous.bannerPath !== bannerPath) staleObjects.push(previous.bannerPath);
            } else if (!this.bannerPreview && bannerURL) {
                if (previous.bannerPath) staleObjects.push(previous.bannerPath);
                bannerURL = '';
                bannerPath = '';
            }

            const displayName = [formData.firstName, formData.lastName].filter(Boolean).join(' ') ||
                               previous.displayName || 'User';

            const updateData = {
                firstName: formData.firstName,
                lastName: formData.lastName,
                username: formData.username,
                usernameLower: formData.username.toLowerCase(),
                displayName,
                bio: formData.bio,
                displayNameFormat: formData.displayNameFormat,
                socialLinks: formData.socialLinks,
                photoURL,
                photoPath,
                bannerURL,
                bannerPath
            };

            // 3. The profile document is the commit point.
            await this.userService.updateUserProfile(uid, updateData);
            profileSaved = true;

            await this.syncProfileImageCache(uid, {
                avatar: this.photoFile ? { file: this.photoFile, url: photoURL } : (photoURL ? null : { removed: true }),
                banner: this.bannerFile ? { file: this.bannerFile, url: bannerURL } : (bannerURL ? null : { removed: true })
            });

            this.userProfile = { ...previous, ...updateData };
            this.displayProfile();
            this.photoFile = null;
            this.bannerFile = null;
            this.photoPreview = photoURL || null;
            this.bannerPreview = bannerURL || null;

            try {
                await firebaseManager.updateAuthProfile({ displayName, photoURL: photoURL || null });
            } catch (authProfileError) {
                // Navigation reads the Firestore profile; the Auth copy is cosmetic.
                console.warn('ProfilePage: Could not update the Auth profile:', authProfileError);
            }

            const deletions = await Promise.allSettled(staleObjects.map(path => firebaseManager.deleteProfilePhoto(path)));
            deletions.forEach(result => {
                if (result.status === 'rejected') console.warn('ProfilePage: Could not delete an old profile image:', result.reason);
            });

            let passwordError = null;
            if (passwordData && passwordData.newPassword) {
                try {
                    await firebaseManager.updatePassword(passwordData.newPassword);
                } catch (error) {
                    passwordError = error;
                }
            }

            if (passwordError) {
                // The profile is saved; keep the dialog open so only the password can be retried.
                const reason = this.describeSaveError(passwordError);
                this.showFieldError(reason, 'passwordError');
                Utils.showToast(i18n.get('profile.edit_modal.password_not_changed').replace('{reason}', reason), 'error');
            } else {
                this.closeEditModal();
                Utils.showToast(i18n.get('profile.edit_modal.saved'), 'success');
            }

            if (window.navigation && window.navigation.updateUserDisplay) {
                const updatedUser = firebaseManager.getCurrentUser();
                await window.navigation.updateUserDisplay(updatedUser);
            }
        } catch (error) {
            console.error('Error saving profile:', error);
            if (!profileSaved && uploadedObjects.length > 0) {
                // Nothing references the new uploads; do not leave them in Storage.
                await Promise.allSettled(uploadedObjects.map(path => firebaseManager.deleteProfilePhoto(path)));
            }
            Utils.showToast(this.describeSaveError(error), 'error');
        } finally {
            this.setLoading(false);
        }
    }

    async syncProfileImageCache(uid, changes) {
        const cache = this.imageCacheService;
        if (!cache) return;
        for (const [type, change] of Object.entries(changes)) {
            if (!change) continue;
            try {
                if (change.removed) {
                    await cache.invalidateCache(uid, type);
                } else {
                    await cache.cacheImage(uid, type, change.file, change.url);
                }
            } catch (error) {
                console.warn(`ProfilePage: Could not update the cached ${type}:`, error);
            }
        }
    }

    /** Localized text for Firebase errors instead of raw SDK messages. */
    describeSaveError(error) {
        const code = String(error?.code || '');
        if (['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials'].includes(code)) {
            return i18n.get('profile.edit_modal.wrong_password');
        }
        if (code === 'auth/too-many-requests') return i18n.get('profile.edit_modal.too_many_requests');
        if (code === 'auth/weak-password') return i18n.get('profile.edit_modal.weak_password');
        if (code === 'auth/network-request-failed' || code === 'unavailable'
            || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
            return i18n.get('profile.edit_modal.network_error');
        }
        return i18n.get('profile.edit_modal.save_failed');
    }

    validateForm(data) {
        const errors = {};

        if (!data.firstName || data.firstName.trim() === '') {
            errors.firstName = i18n.get('profile.edit_modal.first_name_required');
        }

        if (!data.lastName || data.lastName.trim() === '') {
            errors.lastName = i18n.get('profile.edit_modal.last_name_required');
        }

        if (!data.username || data.username.trim() === '') {
            errors.username = i18n.get('profile.edit_modal.username_required');
        } else if (data.username.length < 3 || data.username.length > 20) {
            errors.username = i18n.get('profile.edit_modal.username_length');
        } else if (!/^[a-zA-Z0-9_]+$/.test(data.username)) {
            errors.username = i18n.get('profile.edit_modal.username_chars');
        }

        if (data.bio && data.bio.length > 200) {
            errors.bio = i18n.get('profile.edit_modal.bio_too_long');
        }

        return errors;
    }

    getPasswordData() {
        const isVisible = this.elements.passwordFields?.style.display !== 'none';
        if (!isVisible) return null;

        const currentPassword = this.elements.currentPasswordInput?.value || '';
        const newPassword = this.elements.newPasswordInput?.value || '';
        const confirmPassword = this.elements.confirmPasswordInput?.value || '';

        if (!newPassword && !confirmPassword) {
            return null;
        }

        if (newPassword.length < 6) {
            return { error: i18n.get('profile.edit_modal.password_too_short') };
        }

        if (newPassword !== confirmPassword) {
            return { error: i18n.get('profile.edit_modal.password_mismatch') };
        }

        if (!currentPassword) {
            return { error: i18n.get('profile.edit_modal.current_password_required') };
        }

        return { currentPassword, newPassword };
    }

    displayErrors(errors) {
        Object.keys(errors).forEach(key => {
            const errorElement = this.elements[`${key}Error`];
            if (errorElement) {
                errorElement.textContent = errors[key];
            }
        });
    }

    clearErrors() {
        Object.keys(this.elements).forEach(key => {
            if (key.endsWith('Error') && this.elements[key]) {
                this.elements[key].textContent = '';
            }
        });
    }

    showFieldError(message, elementId) {
        if (elementId && this.elements[elementId]) {
            this.elements[elementId].textContent = message;
        } else if (this.elements.usernameError) {
            this.elements.usernameError.textContent = message;
        }
    }

    resetForm() {
        this.photoFile = null;
        this.photoPreview = this.userProfile?.photoURL || null;
        this.bannerFile = null;
        this.bannerPreview = this.userProfile?.bannerURL || null;
        this.clearErrors();
        if (this.elements.passwordFields) {
            this.elements.passwordFields.style.display = 'none';
        }
        this.elements.togglePasswordBtn?.setAttribute('aria-expanded', 'false');
        // Typed passwords must not survive closing the dialog.
        [this.elements.currentPasswordInput, this.elements.newPasswordInput, this.elements.confirmPasswordInput]
            .forEach(input => { if (input) input.value = ''; });
        if (this.elements.photoInput) {
            this.elements.photoInput.value = '';
        }
        if (this.elements.bannerInput) {
            this.elements.bannerInput.value = '';
        }
    }

    setLoading(loading) {
        this.isLoading = loading;
        if (this.elements.saveProfileBtn) {
            this.elements.saveProfileBtn.disabled = loading;
        }
        if (this.elements.saveBtnText) {
            this.elements.saveBtnText.style.display = loading ? 'none' : 'block';
        }
        if (this.elements.saveBtnLoading) {
            this.elements.saveBtnLoading.style.display = loading ? 'block' : 'none';
        }
    }

    // showLoading, showError, showToast removed in favor of this.page and Utils.showToast
}

let profilePageManager;

document.addEventListener('DOMContentLoaded', () => {
    profilePageManager = new ProfilePageManager();
    window.profilePageManager = profilePageManager;
});
