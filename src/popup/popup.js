import { i18n } from '../shared/i18n/I18n.js';
import { bannerView, describe, hubDownload, playbackOnly } from '../shared/services/HubUpdateView.js';
import { getRatingTheme } from '../shared/config/franchiseRatingThemes.js';
import { getRatingIconMarkup } from '../shared/components/RatingIcons.js';

/**
 * PopupManager - Main controller for the Movie Rating Extension popup
 * Handles authentication, search, and rating feed display
 */
class PopupManager {
    constructor() {
        this.feedGeneration = 0;
        this.searchGeneration = 0;
        this.authGeneration = 0;
        this.feedRevision = 0;
        this.activeUserId = null;
        this.currentUserProfile = null;
        this.popupMenus = new Map();
        this.cardValues = new WeakMap(); // card → what it says
        this.disposed = false;
        
        this.ratings = [];
        this.searchTimeout = null;
        this.ratingsLoaded = false;
        this.isLoadingRatings = false; // true only during initial load / force refresh
        this.currentFilter = 'all';    // 'all' or 'my'
        this.tooltipTimeout = null;
        this.lockedTooltip = null;
        
        // Pagination state
        this.lastDocId = null;
        this.lastDoc = null; // Store actual document snapshot for better pagination
        this.hasMore = true;
        this.isLoadingMore = false;      // true only while a pagination fetch is in flight
        this.isBackgroundRefreshing = false; // true during background cache refresh (does NOT block scroll)
        this.ITEMS_PER_PAGE = 10;
        this.observer = null;
        this.consecutiveAutoLoads = 0;
        this.MAX_CONSECUTIVE_AUTO_LOADS = 2;
        this.lastLoadMoreTime = 0;
        this.MIN_LOAD_MORE_INTERVAL_MS = 300;
        this.isCircuitBreakerTripped = false;
        this.stopHubStateWatch = null;
        this.updateActionInFlight = false;
        this.updatePlaybackDialogOpen = false;
        
        // Start initialization
        this.start();
    }

    initializeSurface() {
        document.body.classList.add('popup-page');
        let isSidePanel = new URL(window.location.href).searchParams.get('view') === 'sidepanel';
        if (window.location.protocol === 'chrome-extension:' && chrome.extension?.getViews) {
            isSidePanel = !chrome.extension.getViews({ type: 'popup' }).includes(window);
        }
        document.body.classList.toggle('popup-page--sidepanel', isSidePanel);
        document.documentElement.classList.toggle('popup-document--sidepanel', isSidePanel);
    }

    debug(...args) {
        try {
            if (localStorage.getItem('popup_debug') === '1') console.debug('[Popup]', ...args);
        } catch { /* Diagnostics are optional when storage is unavailable. */ }
    }

    getFeedContext() {
        return {
            generation: this.feedGeneration || 0,
            filter: this.currentFilter,
            userId: this.activeUserId || firebaseManager.getCurrentUser()?.uid || null
        };
    }

    isFeedContextCurrent(context) {
        const userId = this.activeUserId || firebaseManager.getCurrentUser()?.uid || null;
        return !this.disposed && context.generation === (this.feedGeneration || 0)
            && context.filter === this.currentFilter && context.userId === userId;
    }

    invalidateFeed(clear = false) {
        this.feedGeneration = (this.feedGeneration || 0) + 1;
        this.isLoadingRatings = false;
        this.isLoadingMore = false;
        this.isBackgroundRefreshing = false;
        this.closePopupMenus();
        this.unlockTooltip();
        this.hideTrigger();
        if (clear) {
            this.removeCards();
            this.ratings = [];
            this.ratingsLoaded = false;
            this.lastDocId = null;
            this.lastDoc = null;
            this.hasMore = true;
            this.elements.feedContent?.replaceChildren();
        }
    }

    syncAccessibleLabels() {
        document.documentElement.lang = i18n.currentLocale;
        this.elements.filterAllRatings?.setAttribute('aria-pressed', String(this.currentFilter === 'all'));
        this.elements.filterMyRatings?.setAttribute('aria-pressed', String(this.currentFilter === 'my'));
    }

    positionOverlay(overlay, anchor, preferAbove = false) {
        const rect = anchor.getBoundingClientRect();
        overlay.style.position = 'fixed';
        const width = overlay.offsetWidth || 190;
        const height = overlay.offsetHeight || 80;
        const margin = 8;
        const below = rect.bottom + 6;
        const above = rect.top - height - 6;
        const top = (preferAbove && above >= margin) || below + height > window.innerHeight - margin
            ? Math.max(margin, above) : below;
        overlay.style.left = `${Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin))}px`;
        overlay.style.top = `${Math.min(top, Math.max(margin, window.innerHeight - height - margin))}px`;
    }

    closePopupMenus(restoreFocus = false) {
        if (restoreFocus) this.activeMenuButton?.focus();
        this.popupMenus?.forEach(menu => { menu.hidden = true; menu.style.display = 'none'; });
        document.querySelectorAll('.rating-menu-btn').forEach(button => button.setAttribute('aria-expanded', 'false'));
        this.activeMenuButton = null;
    }

    /** A film's poster in a row, or the shared stand-in. */
    showPoster(image, source) {
        image.decoding = 'async';
        image.onerror = () => Utils.handlePosterError(image);
        image.src = Utils.pictureAt(Utils.safeImageUrl(source), 48) || Utils.NO_POSTER;
    }

    /** The account's photo or its letter on the menu button, and its name in the menu. */
    showAccount(name, photo) {
        const avatar = Utils.avatarHtml(name, photo, 'user-avatar');
        if (avatar !== this.accountAvatar) this.elements.userAvatarBtn.innerHTML = avatar;
        this.accountAvatar = avatar;
        this.elements.userName.textContent = name;
    }

    movieDetailsUrl(movieId) {
        const id = String(movieId ?? '');
        return /^\d+$/.test(id) && Number(id) > 0
            ? chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(id)}`) : null;
    }

    profileUrl(userId) {
        return userId ? chrome.runtime.getURL(`src/pages/profile/profile.html?userId=${encodeURIComponent(userId)}`) : null;
    }

    bindNavigationLink(link) {
        link.target = '_blank';
        link.rel = 'noopener';
        link.addEventListener('click', event => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            chrome.tabs.create({ url: link.href });
        });
    }

    isAuthContextCurrent(userId, generation) {
        const user = firebaseManager.getCurrentUser();
        return !this.disposed && this.authGeneration === generation && (!user || user.uid === userId);
    }

    compactProfile(profile) {
        const result = {};
        for (const field of ['displayName', 'username', 'displayNameFormat', 'firstName', 'lastName', 'photoURL']) {
            if (typeof profile?.[field] === 'string') result[field] = profile[field];
        }
        return result;
    }

    isSearchContextCurrent(query, generation) {
        return !this.disposed && this.searchGeneration === generation
            && this.elements.searchInput.value.trim() === query && !this.elements.searchLayer.hidden;
    }

    showSearchMessage(key) {
        const message = document.createElement('div');
        message.className = 'search-result-empty';
        message.setAttribute('role', 'status');
        message.textContent = i18n.get(key);
        this.elements.searchResults.replaceChildren(message);
        this.elements.searchResults.hidden = false;
        this.elements.searchResults.style.display = 'block';
        this.elements.searchInput.setAttribute('aria-expanded', 'true');
    }

    /** The bar at the bottom of the popup: 'error' or 'notice' (saved ratings shown). */
    showStatus(message, kind) {
        const status = this.elements.errorMessage;
        if (!status) return;
        const text = status.querySelector('#popupStatusText');
        if (text) text.textContent = message;
        const icon = status.querySelector('#popupStatusIcon');
        if (icon) icon.innerHTML = kind === 'error' ? Icons.WARNING : Icons.INFO;
        status.dataset.kind = kind;
        status.classList.toggle('banner--danger', kind === 'error');
        status.setAttribute('role', 'alert');
        status.hidden = false;
        status.style.display = 'flex';
    }

    dispose() {
        this.disposed = true;
        this.invalidateFeed();
        this.searchGeneration++;
        clearTimeout(this.searchTimeout);
        this.closeDialogs();
        this.observer?.disconnect();
        this.removeCards();
        document.removeEventListener('click', this.dismissClickListener);
        document.removeEventListener('keydown', this.dismissKeyListener);
        window.removeEventListener('resize', this.overlayScrollListener);
        window.removeEventListener('authStateChanged', this.authListener);
        window.removeEventListener('profileUpdated', this.profileListener);
        if (this.languageListener) chrome.storage.onChanged.removeListener?.(this.languageListener);
        this.stopHubStateWatch?.();
        this.stopHubStateWatch = null;
    }

    renderFeedState(kind) {
        const failed = kind === 'error';
        const block = failed ? 'error-state' : 'empty-state';
        const state = document.createElement('div');
        state.className = kind === 'loading' ? 'feed-loading' : `${block} popup-state`;
        state.dataset.state = kind;
        state.setAttribute('role', failed ? 'alert' : 'status');
        const prefix = this.currentFilter === 'my' ? 'empty_my' : 'empty_all';
        if (kind === 'loading') {
            state.innerHTML = '<div class="app-loader app-loader--section"><div class="app-loader__indicator" aria-hidden="true"></div><span class="app-loader__label"></span></div>';
            state.querySelector('.app-loader__label').textContent = i18n.get('popup.content.loading');
        } else {
            const icon = document.createElement('div');
            icon.className = `${block}-icon`;
            icon.setAttribute('aria-hidden', 'true');
            icon.innerHTML = failed ? Icons.WARNING : Icons.RATED;
            const title = document.createElement('h3');
            title.className = `${block}-title`;
            title.textContent = i18n.get(failed ? 'popup.content.load_failed' : 'popup.content.' + prefix + '_title');
            state.append(icon, title);
            if (!failed) {
                const text = document.createElement('p');
                text.className = 'empty-state-text';
                text.textContent = i18n.get('popup.content.' + prefix + '_text');
                state.append(text);
            }
            const action = document.createElement(failed ? 'button' : 'a');
            action.className = failed ? 'btn btn-sm feed-state-retry' : 'btn btn-sm';
            action.innerHTML = failed ? Icons.REFRESH : Icons.SEARCH;
            action.append(i18n.get(failed ? 'popup.content.retry' : 'popup.content.find_movie'));
            action.toggleAttribute('data-retry', failed);
            if (failed) {
                action.type = 'button';
                action.addEventListener('click', () => this.forceRefreshRatings());
            } else {
                action.href = chrome.runtime.getURL('src/pages/search/search.html');
                this.bindNavigationLink(action);
            }
            state.append(action);
        }
        this.elements.feedContent.replaceChildren(state);
        this.hideTrigger();
    }

    commitRatingsPage(result, context) {
        if (!this.isFeedContextCurrent(context)) return false;
        if (result?.isSuperseded) throw new Error('Ratings result superseded');
        this.ratings = Array.isArray(result?.ratings) ? result.ratings : [];
        this.lastDocId = result.lastDocId || null;
        this.lastDoc = result.lastDoc || null;
        this.hasMore = result.hasMore ?? this.ratings.length === this.ITEMS_PER_PAGE;
        this.ratingsLoaded = true;
        this.feedRevision++;
        this.renderRatings();
        this.showMainContent();
        return true;
    }

    observeBackgroundRefresh(promise, context, revision) {
        if (!promise) return;
        this.isBackgroundRefreshing = true;
        promise.then(result => {
            if (!this.isFeedContextCurrent(context) || this.feedRevision !== revision || this.isLoadingMore || result?.isSuperseded) return;
            this.commitRatingsPage(result, context);
        }).catch(error => {
            if (this.isFeedContextCurrent(context) && this.feedRevision === revision) {
                this.showStatus(i18n.get('popup.content.stale_data'), 'notice');
            }
            this.debug('Background ratings refresh unavailable', error);
        }).finally(() => {
            if (this.isFeedContextCurrent(context)) this.isBackgroundRefreshing = false;
        });
    }

    addFeedRetry() {
        if (this.elements.feedContent.querySelector('.feed-state-retry')) return;
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn-sm feed-state-retry';
        retry.dataset.retry = '';
        retry.innerHTML = Icons.REFRESH;
        retry.append(i18n.get('popup.content.retry'));
        retry.addEventListener('click', () => this.forceRefreshRatings());
        this.elements.feedContent.append(retry);
    }

    closeDialogs() {
        this.activeDialog?.close(false);
        window.ConfirmDialog?.cancel();
        const ratingDialog = window.RatingDialog?.instance;
        if (ratingDialog?.isOpen()) ratingDialog.hide();
    }

    openPopupDialog({ title, body, initialFocus, returnFocus = document.activeElement }) {
        this.activeDialog?.close(false);
        this.closePopupMenus();
        this.closeAvatarDropdown(false);
        this.unlockTooltip();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay popup-dialog-overlay';
        const content = document.createElement('section');
        content.className = 'modal popup-dialog';
        content.setAttribute('role', 'dialog');
        content.setAttribute('aria-modal', 'true');
        const titleId = 'popup-dialog-title';
        content.setAttribute('aria-labelledby', titleId);
        content.tabIndex = -1;
        const header = document.createElement('div');
        header.className = 'modal-header';
        const heading = document.createElement('h2');
        heading.className = 'modal-title';
        heading.id = titleId;
        heading.textContent = title;
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'modal-close';
        closeButton.setAttribute('aria-label', i18n.get('popup.auth.close'));
        closeButton.innerHTML = Icons.CLOSE;
        header.append(heading, closeButton);
        content.append(header, body);
        overlay.append(content);
        const container = document.querySelector('.popup-container');
        const previousInert = Boolean(container?.inert);
        if (container) container.inert = true;
        document.body.append(overlay);
        let closed = false;
        const focusable = () => [...content.querySelectorAll('button, input, textarea, a[href], [tabindex]')]
            .filter(element => !element.disabled && !element.hidden && element.tabIndex >= 0);
        const close = (restoreFocus = true) => {
            if (closed) return;
            closed = true;
            document.removeEventListener('keydown', keydown, true);
            document.removeEventListener('focusin', focusin);
            Utils.removeAfterExit(overlay);
            if (container) container.inert = previousInert;
            if (this.activeDialog?.overlay === overlay) this.activeDialog = null;
            if (restoreFocus && returnFocus?.isConnected && !returnFocus.disabled) returnFocus.focus();
        };
        const keydown = event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                close();
            }
            if (event.key !== 'Tab') return;
            const elements = focusable();
            const first = elements[0] || content;
            const last = elements.at(-1) || content;
            if (event.shiftKey && (document.activeElement === first || !content.contains(document.activeElement))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (document.activeElement === last || !content.contains(document.activeElement))) {
                event.preventDefault();
                first.focus();
            }
        };
        const focusin = event => { if (!content.contains(event.target)) (focusable()[0] || content).focus(); };
        document.addEventListener('keydown', keydown, true);
        document.addEventListener('focusin', focusin);
        closeButton.addEventListener('click', () => close());
        overlay.addEventListener('mousedown', event => { if (event.target === overlay) close(); });
        this.activeDialog = { overlay, content, close };
        (body.querySelector(initialFocus) || focusable()[0] || content).focus();
        return this.activeDialog;
    }

    showPasswordResetDialog() {
        const body = document.createElement('form');
        body.id = 'passwordResetFormPopup';
        body.className = 'popup-dialog__form';
        body.noValidate = true;
        body.innerHTML = '<div class="modal-body"><p id="passwordResetHelpPopup" class="popup-dialog__help"></p>' +
            '<div class="form-group"><label class="form-label" for="passwordResetEmailPopup"></label>' +
            '<input id="passwordResetEmailPopup" class="form-input" type="email" autocomplete="email" required aria-invalid="false" aria-describedby="passwordResetHelpPopup passwordResetStatusPopup"></div>' +
            '<p id="passwordResetStatusPopup" class="popup-dialog__status" role="status" hidden></p></div>' +
            '<div class="modal-footer"><button class="btn btn-primary" type="submit" id="passwordResetSubmitPopup"></button></div>';
        body.querySelector('label').textContent = i18n.get('popup.password_reset.email_label');
        body.querySelector('#passwordResetHelpPopup').textContent = i18n.get('popup.password_reset.help');
        const email = body.querySelector('input');
        email.placeholder = i18n.get('popup.password_reset.email_placeholder');
        email.value = this.elements.staticEmail?.value || this.elements.loginEmail?.value || '';
        const submit = body.querySelector('button');
        submit.textContent = i18n.get('popup.password_reset.request');
        const status = body.querySelector('#passwordResetStatusPopup');
        const dialog = this.openPopupDialog({ title: i18n.get('popup.password_reset.title'), body, initialFocus: '#passwordResetEmailPopup' });
        let pending = false;
        email.addEventListener('input', () => { email.setAttribute('aria-invalid', 'false'); status.hidden = true; });
        body.addEventListener('submit', async event => {
            event.preventDefault();
            if (pending || this.activeDialog !== dialog) return;
            const address = email.value.trim();
            if (!this.isValidEmail(address)) {
                email.setAttribute('aria-invalid', 'true');
                status.className = 'banner banner--danger popup-dialog__status';
                status.setAttribute('role', 'alert');
                status.textContent = i18n.get('popup.auth.email_invalid');
                status.hidden = false;
                email.focus();
                return;
            }
            pending = true;
            submit.disabled = true;
            submit.textContent = i18n.get('popup.password_reset.sending');
            body.setAttribute('aria-busy', 'true');
            status.hidden = true;
            try {
                await firebaseManager.sendPasswordResetEmail(address);
                if (this.activeDialog !== dialog) return;
                status.className = 'popup-dialog__status';
                status.setAttribute('role', 'status');
                status.textContent = i18n.get('popup.password_reset.success');
                status.hidden = false;
            } catch (error) {
                if (this.activeDialog !== dialog) return;
                if (error.code === 'auth/user-not-found') {
                    status.className = 'popup-dialog__status';
                    status.setAttribute('role', 'status');
                    status.textContent = i18n.get('popup.password_reset.success');
                    status.hidden = false;
                    return;
                }
                status.className = 'banner banner--danger popup-dialog__status';
                status.setAttribute('role', 'alert');
                status.textContent = i18n.get(Utils.signInErrorKey(error, 'popup.password_reset.error'));
                status.hidden = false;
                this.debug('Password reset unavailable', error);
            } finally {
                pending = false;
                submit.disabled = false;
                submit.textContent = i18n.get('popup.password_reset.request');
                body.setAttribute('aria-busy', 'false');
            }
        });
    }

    async start() {
        this.initializeSurface();
        window.addEventListener('pagehide', () => this.dispose(), { once: true });
        // Initialize theme first
        this.initializeTheme();
        
        this.elements = this.initializeElements();
        this.setupEventListeners();
        this.setupAuthStateListener();
        
        // Initialize i18n BEFORE loading UI
        await this.initI18n();
        Utils.bindSpoilerReveal(document);
        // Release notes open on full extension pages only; the popup is too
        // small for the dialog and closes as soon as focus leaves it.
        await this.initializeUI();
    }

    async initI18n() {
        await i18n.init();
        i18n.translatePage();
        this.syncAccessibleLabels();
        this.languageListener = changes => {
            if (!changes.language || this.disposed) return;
            i18n.currentLocale = changes.language.newValue;
            i18n.translatePage();
            this.syncAccessibleLabels();
            this.removeCards();
            if (this.ratingsLoaded) this.renderRatings();
            if (!this.elements.searchLayer.hidden) this.handleSearch({ target: this.elements.searchInput });
        };
        chrome.storage.onChanged.addListener(this.languageListener);
    }

    initializeTheme() {
        if (window.ThemeService) {
            window.ThemeService.applyCurrentTheme();
        }
    }

    applyTheme(theme) {
        return window.ThemeService ? window.ThemeService.applyTheme(theme) : null;
    }

    initializeElements() {
        return {
            // Auth elements
            initialLoading: document.getElementById('initialLoading'),
            authSection: document.getElementById('authSection'),
            mainContent: document.getElementById('mainContent'),
            authStatus: document.getElementById('authStatus'),
            statusText: document.getElementById('statusText'),
            googleLoginBtn: document.getElementById('googleLoginBtn'),
            
            // Header elements (Row 1)
            headerActionsGroup: document.getElementById('headerActionsGroup'),
            refreshBtn: document.getElementById('refreshBtn'),
            openFullBtn: document.getElementById('openFullBtn'),
            userAvatarBtn: document.getElementById('userAvatarBtn'),
            avatarDropdown: document.getElementById('avatarDropdown'),
            userName: document.getElementById('userName'),
            profileMenuBtn: document.getElementById('profileMenuBtn'),
            settingsBtn: document.getElementById('settingsBtn'),
            logoutBtn: document.getElementById('logoutBtn'),

            // Controls Bar & Filter Chips (Row 2)
            controlsBar: document.getElementById('controlsBar'),
            chipsLayer: document.getElementById('chipsLayer'),
            filterAllRatings: document.getElementById('filterAllRatings'),
            filterMyRatings: document.getElementById('filterMyRatings'),
            searchToggleBtn: document.getElementById('searchToggleBtn'),
            searchLayer: document.getElementById('searchLayer'),
            searchCloseBtn: document.getElementById('searchCloseBtn'),
            
            // Inline error & field error elements
            authErrorMessage: document.getElementById('authErrorMessage'),
            loginEmailError: document.getElementById('loginEmailError'),
            loginPasswordError: document.getElementById('loginPasswordError'),
            registerFirstNameError: document.getElementById('registerFirstNameError'),
            registerLastNameError: document.getElementById('registerLastNameError'),
            registerEmailError: document.getElementById('registerEmailError'),
            registerPasswordError: document.getElementById('registerPasswordError'),
            registerConfirmPasswordError: document.getElementById('registerConfirmPasswordError'),

            // Submit Buttons
            loginEmailSubmitBtn: document.getElementById('loginEmailSubmitBtn'),
            loginPasswordSubmitBtn: document.getElementById('loginPasswordSubmitBtn'),
            registerInfoSubmitBtn: document.getElementById('registerInfoSubmitBtn'),
            registerFinalSubmitBtn: document.getElementById('registerFinalSubmitBtn'),

            // Login Forms (Step 1 & 2)
            loginEmailForm: document.getElementById('loginEmailForm'),
            loginPasswordForm: document.getElementById('loginPasswordForm'),
            
            // Login Inputs & Containers
            loginEmail: document.getElementById('loginEmail'),
            loginPassword: document.getElementById('loginPassword'),
            staticEmail: document.getElementById('staticEmail'),
            loginStep1: document.getElementById('loginStep1'),
            loginStep2: document.getElementById('loginStep2'),
            loginFooter: document.getElementById('loginFooter'),
            backToEmailBtn: document.getElementById('backToEmailBtn'),
            
            // Registration Forms
            registerInfoForm: document.getElementById('registerInfoForm'),
            registerPasswordForm: document.getElementById('registerPasswordForm'),
            
            // Registration Inputs & Containers
            registerForm: document.getElementById('registerForm'),
            registerEmail: document.getElementById('registerEmail'),
            registerPassword: document.getElementById('registerPassword'),
            registerConfirmPassword: document.getElementById('registerConfirmPassword'),
            registerFirstName: document.getElementById('registerFirstName'),
            registerLastName: document.getElementById('registerLastName'),
            
            staticRegisterEmail: document.getElementById('staticRegisterEmail'),
            staticName: document.getElementById('staticName'),
            staticSurname: document.getElementById('staticSurname'),
            
            registerStep1: document.getElementById('registerStep1'),
            registerStep2: document.getElementById('registerStep2'),
            registerFooter: document.getElementById('registerFooter'),
            backToRegisterInfoBtn: document.getElementById('backToRegisterInfoBtn'),
            googleRegisterBtn: document.getElementById('googleRegisterBtn'),
            
            // Auth Switchers
            showRegisterLink: document.getElementById('showRegisterLink'),
            showLoginLink: document.getElementById('showLoginLink'),
            loginFormSection: document.getElementById('loginFormSection'),
            registerFormSection: document.getElementById('registerFormSection'),
            
            // Search elements
            searchInput: document.getElementById('searchInput'),
            searchResults: document.getElementById('searchResults'),
            searchIconBtn: document.getElementById('searchIconBtn'),
            
            // Feed elements
            feedContent: document.getElementById('feedContent'),
            loading: document.getElementById('loading'),
            errorMessage: document.getElementById('errorMessage'),
            infiniteScrollTrigger: document.getElementById('infiniteScrollTrigger'),

            // Approval Status elements
            approvalStatusSection: document.getElementById('approvalStatusSection'),
            approvalStatusIconWrapper: document.getElementById('approvalStatusIconWrapper'),
            approvalStatusIcon: document.getElementById('approvalStatusIcon'),
            approvalStatusTitle: document.getElementById('approvalStatusTitle'),
            approvalStatusMessage: document.getElementById('approvalStatusMessage'),
            approvalBackToLoginBtn: document.getElementById('approvalBackToLoginBtn'),
            approvalBackBtnText: document.getElementById('approvalBackBtnText')
        };
    }

    setButtonLoading(btn, isLoading, loadingTextKey = null) {
        if (!btn) return;
        btn.disabled = isLoading;
        btn.classList.toggle('btn--pending', isLoading);
        btn.setAttribute('aria-busy', String(isLoading));
        if (isLoading && loadingTextKey) btn.setAttribute('aria-label', i18n.get(loadingTextKey));
        else btn.removeAttribute('aria-label');
    }

    showAuthError(message, inputElement = null, errorElement = null) {
        this.clearAuthErrors();
        if (errorElement) {
            errorElement.textContent = message;
            errorElement.style.display = 'block';
            errorElement.hidden = false;
        } else if (this.elements.authErrorMessage) {
            this.elements.authErrorMessage.textContent = message;
            this.elements.authErrorMessage.style.display = 'flex';
        } else {
            this.showError(message);
        }
        if (inputElement) {
            inputElement.setAttribute('aria-invalid', 'true');
            if (errorElement?.id) inputElement.setAttribute('aria-describedby', errorElement.id);
            inputElement.focus();
        }
    }

    clearAuthErrors() {
        if (this.elements.authErrorMessage) {
            this.elements.authErrorMessage.textContent = '';
            this.elements.authErrorMessage.style.display = 'none';
        }
        document.querySelectorAll('.auth-form input').forEach(input => {
            input.setAttribute('aria-invalid', 'false');
        });
        document.querySelectorAll('.field-error-message').forEach(error => {
            error.textContent = '';
            error.style.display = 'none';
        });
        this.hideError();
    }

    setupEventListeners() {
        const on = (element, event, callback) => element?.addEventListener(event, callback);
        on(document.getElementById('popupLogo'), 'click', event => {
            event.preventDefault();
            chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/home/home.html') });
        });
        on(this.elements.googleLoginBtn, 'click', () => this.handleGoogleLogin());
        on(this.elements.googleRegisterBtn, 'click', () => this.handleGoogleLogin());
        on(this.elements.logoutBtn, 'click', () => this.handleLogout());
        on(this.elements.loginEmailForm, 'submit', event => this.handleEmailStep(event));
        on(this.elements.loginPasswordForm, 'submit', event => this.handleEmailLogin(event));
        on(this.elements.backToEmailBtn, 'click', event => this.goToStep1(event));
        on(this.elements.registerInfoForm, 'submit', event => this.handleRegisterStep1(event));
        on(this.elements.registerPasswordForm, 'submit', event => this.handleRegisterFinal(event));
        on(this.elements.backToRegisterInfoBtn, 'click', event => this.goToRegisterStep1(event));
        on(document.getElementById('forgotPasswordBtn'), 'click', () => this.showPasswordResetDialog());
        on(this.elements.approvalBackToLoginBtn, 'click', async event => {
            event.preventDefault();
            const user = firebaseManager.getCurrentUser();
            if (!this.approvalCheckUserId || user?.uid !== this.approvalCheckUserId) {
                this.switchAuthForm('login');
                return;
            }
            const generation = this.authGeneration;
            this.setButtonLoading(this.elements.approvalBackToLoginBtn, true, 'popup.content.loading');
            try {
                if (await this.validateUserApproval(user.uid, false, user) && this.isAuthContextCurrent(user.uid, generation)) {
                    this.updateAuthUI(true, user);
                    await this.loadRatings();
                }
            } finally { this.setButtonLoading(this.elements.approvalBackToLoginBtn, false); }
        });
        document.querySelectorAll('.auth-form input').forEach(input => on(input, 'input', () => {
            input.setAttribute('aria-invalid', 'false');
            const error = input.closest('.form-group')?.querySelector('.field-error-message');
            if (error) { error.textContent = ''; error.style.display = 'none'; }
            if (this.elements.authErrorMessage) this.elements.authErrorMessage.style.display = 'none';
        }));
        this.setupAuthSwitching();
        on(this.elements.filterAllRatings, 'click', () => this.setFilter('all'));
        on(this.elements.filterMyRatings, 'click', () => this.setFilter('my'));
        on(this.elements.searchToggleBtn, 'click', () => this.openSearchLayer());
        on(this.elements.searchCloseBtn, 'click', () => this.closeSearchLayer());
        on(this.elements.searchInput, 'input', event => this.handleSearch(event));
        on(this.elements.searchInput, 'keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); this.openSearchPage(); }
            if (event.key === 'ArrowDown') {
                const first = this.elements.searchResults?.querySelector('a');
                if (first) { event.preventDefault(); first.focus(); }
            }
        });
        on(this.elements.searchIconBtn, 'click', () => this.openSearchPage());
        on(this.elements.userAvatarBtn, 'click', () => this.toggleAvatarDropdown());
        on(this.elements.refreshBtn, 'click', () => this.forceRefreshRatings());
        on(this.elements.openFullBtn, 'click', () => this.openRatingsPage());
        on(this.elements.settingsBtn, 'click', () => {
            this.closeAvatarDropdown();
            chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/settings/settings.html') });
        });
        on(this.elements.profileMenuBtn, 'click', () => {
            this.closeAvatarDropdown();
            this.openUserProfile(this.activeUserId);
        });
        on(document.getElementById('popupStatusDismiss'), 'click', () => this.hideError());
        this.dismissClickListener = event => {
            if (!event.target.closest('#avatarContainer, #avatarDropdown')) this.closeAvatarDropdown(false);
            if (!event.target.closest('.rating-menu, .rating-menu-dropdown')) this.closePopupMenus();
            if (!event.target.closest('.rating-score-badge, .average-score-tooltip')) this.unlockTooltip();
            if (!event.target.closest('#searchLayer, #searchToggleBtn')) this.hideSearchResults();
        };
        this.dismissKeyListener = event => {
            if (event.key !== 'Escape') return;
            if (this.activeMenuButton) { event.preventDefault(); this.closePopupMenus(true); return; }
            if (this.lockedTooltip) { event.preventDefault(); this.unlockTooltip(); return; }
            if (!this.elements.avatarDropdown?.hidden) { this.closeAvatarDropdown(); return; }
            if (this.elements.controlsBar?.classList.contains('search-active')) this.closeSearchLayer();
        };
        document.addEventListener('click', this.dismissClickListener);
        document.addEventListener('keydown', this.dismissKeyListener);
        this.overlayScrollListener = () => {
            this.closePopupMenus();
            this.closeAvatarDropdown(false);
            this.unlockTooltip();
        };
        on(this.elements.feedContent, 'scroll', this.overlayScrollListener);
        const resumePagination = () => {
            this.consecutiveAutoLoads = 0;
            if (this.hasMore && !this.isLoadingMore && !this.isCircuitBreakerTripped) this.showTrigger();
        };
        on(this.elements.feedContent, 'wheel', resumePagination);
        on(this.elements.feedContent, 'touchmove', resumePagination);
        on(this.elements.feedContent, 'keydown', event => {
            if (['PageDown', 'ArrowDown', 'End', ' '].includes(event.key)) resumePagination();
        });
        window.addEventListener('resize', this.overlayScrollListener);
        this.setupPasswordToggles();
        this.setupIntersectionObserver();
    }

    async setFilter(filter) {
        if (!['all', 'my'].includes(filter) || this.currentFilter === filter) return;
        this.currentFilter = filter;
        this.syncAccessibleLabels();
        this.invalidateFeed(true);
        await this.loadRatings();
    }

    openSearchLayer() {
        this.closeAvatarDropdown(false);
        this.elements.searchLayer.hidden = false;
        this.elements.searchLayer.inert = false;
        this.elements.chipsLayer.inert = true;
        this.elements.chipsLayer.hidden = true;
        this.elements.controlsBar.classList.add('search-active');
        this.elements.searchToggleBtn?.setAttribute('aria-expanded', 'true');
        this.elements.searchInput?.focus();
    }

    closeSearchLayer(restoreFocus = true) {
        clearTimeout(this.searchTimeout);
        this.searchGeneration = (this.searchGeneration || 0) + 1;
        this.elements.controlsBar?.classList.remove('search-active');
        if (this.elements.searchLayer) {
            this.elements.searchLayer.inert = true;
            this.elements.searchLayer.hidden = true;
        }
        if (this.elements.chipsLayer) {
            this.elements.chipsLayer.hidden = false;
            this.elements.chipsLayer.inert = false;
        }
        if (this.elements.searchInput) this.elements.searchInput.value = '';
        this.elements.searchToggleBtn?.setAttribute('aria-expanded', 'false');
        this.hideSearchResults();
        if (restoreFocus) this.elements.searchToggleBtn?.focus();
    }

    toggleAvatarDropdown() {
        const dropdown = this.elements.avatarDropdown;
        if (!dropdown) return;
        if (!dropdown.hidden) {
            this.closeAvatarDropdown();
            return;
        }
        this.closePopupMenus();
        this.unlockTooltip();
        document.body.append(dropdown);
        dropdown.hidden = false;
        dropdown.inert = false;
        dropdown.classList.add('active');
        this.elements.userAvatarBtn?.setAttribute('aria-expanded', 'true');
        this.positionOverlay(dropdown, this.elements.userAvatarBtn);
        dropdown.querySelector('button')?.focus();
    }

    closeAvatarDropdown(restoreFocus = true) {
        const dropdown = this.elements.avatarDropdown;
        if (!dropdown) return;
        const containedFocus = dropdown.contains(document.activeElement);
        dropdown.classList.remove('active');
        dropdown.hidden = true;
        dropdown.inert = true;
        this.elements.userAvatarBtn?.setAttribute('aria-expanded', 'false');
        if (restoreFocus && containedFocus) this.elements.userAvatarBtn?.focus();
    }

    setupScoreBadgeTooltip(ratingDiv, ratingId) {
        const badge = ratingDiv.querySelector('.rating-score-badge');
        const tooltip = document.getElementById(`tooltip-${ratingId}`) || ratingDiv.querySelector('.average-score-tooltip');
        if (!badge || !tooltip) return;
        tooltip.hidden = true;
        tooltip.setAttribute('role', 'tooltip');
        badge.setAttribute('aria-describedby', tooltip.id);
        badge.setAttribute('aria-expanded', 'false');
        const show = () => {
            const clickLocked = this.tooltipClickLocked === tooltip;
            this.unlockTooltip();
            if (clickLocked) this.tooltipClickLocked = tooltip;
            document.body.append(tooltip);
            tooltip.hidden = false;
            tooltip.classList.add('active');
            badge.setAttribute('aria-expanded', 'true');
            this.lockedTooltip = tooltip;
            this.tooltipAnchor = badge;
            this.positionOverlay(tooltip, badge, true);
        };
        badge.addEventListener('click', () => {
            if (this.tooltipClickLocked === tooltip) this.unlockTooltip();
            else { show(); this.tooltipClickLocked = tooltip; }
        });
        badge.addEventListener('mouseenter', () => {
            clearTimeout(this.tooltipTimeout);
            this.tooltipTimeout = setTimeout(show, 220);
        });
        badge.addEventListener('mouseleave', () => {
            clearTimeout(this.tooltipTimeout);
            if (document.activeElement !== badge && this.tooltipClickLocked !== tooltip) this.unlockTooltip();
        });
        badge.addEventListener('focus', show);
        badge.addEventListener('blur', () => this.unlockTooltip());
    }

    unlockTooltip() {
        clearTimeout(this.tooltipTimeout);
        this.tooltipTimeout = null;
        if (this.lockedTooltip) {
            this.lockedTooltip.classList.remove('active');
            this.lockedTooltip.hidden = true;
        }
        this.tooltipAnchor?.setAttribute('aria-expanded', 'false');
        this.lockedTooltip = null;
        this.tooltipClickLocked = null;
        this.tooltipAnchor = null;
    }

    setupIntersectionObserver() {
        const options = {
            root: this.elements.feedContent || null,
            rootMargin: '100px',
            threshold: 0.1
        };
        
        this.observer = new IntersectionObserver((entries) => {
            const entry = entries[0];
            if (entry.isIntersecting && this.hasMore && !this.isLoadingMore && this.ratingsLoaded && !this.isCircuitBreakerTripped) {
                this.debug('Infinite scroll: loading the next page');
                this.loadMoreRatings();
            }
        }, options);
        
        if (this.elements.infiniteScrollTrigger) {
            this.observer.observe(this.elements.infiniteScrollTrigger);
        }
    }

    /** Show the infinite scroll trigger and re-attach the observer so it fires reliably */
    showTrigger() {
        const el = this.elements.infiniteScrollTrigger;
        if (!el || !this.elements.feedContent) return;
        if (this.observer) this.observer.unobserve(el);
        
        // Ensure trigger is located inside feedContent at the very bottom
        if (this.elements.feedContent.lastElementChild !== el) {
            this.elements.feedContent.appendChild(el);
        }

        el.style.display = 'flex';
        if (this.observer) this.observer.observe(el);
    }

    /** Hide the infinite scroll trigger and detach the observer */
    hideTrigger() {
        const el = this.elements.infiniteScrollTrigger;
        if (!el) return;
        if (this.observer) this.observer.unobserve(el);
        el.style.display = 'none';
    }

    setupAuthSwitching() {
        if (this.elements.showRegisterLink) {
            this.elements.showRegisterLink.addEventListener('click', (e) => {
                e.preventDefault();
                this.switchAuthForm('register');
            });
        }

        if (this.elements.showLoginLink) {
            this.elements.showLoginLink.addEventListener('click', (e) => {
                e.preventDefault();
                this.switchAuthForm('login');
            });
        }
    }

    switchAuthForm(target) {
        this.clearAuthErrors();
        if (target === 'register') {
            if (this.elements.approvalStatusSection) {
                this.elements.approvalStatusSection.classList.remove('active');
                this.elements.approvalStatusSection.style.display = 'none';
            }
            this.elements.loginFormSection.classList.remove('active');
            setTimeout(() => {
                this.elements.loginFormSection.style.display = 'none';
                this.elements.registerFormSection.style.display = 'block';
                // Trigger reflow
                void this.elements.registerFormSection.offsetWidth;
                this.elements.registerFormSection.classList.add('active');
                
                // Reset registration steps to 1 just in case
                this.goToRegisterStep1();
                
            }, 200);
        } else if (target === 'login') {
            if (this.elements.approvalStatusSection) {
                this.elements.approvalStatusSection.classList.remove('active');
                this.elements.approvalStatusSection.style.display = 'none';
            }
            this.elements.registerFormSection.classList.remove('active');
            setTimeout(() => {
                this.elements.registerFormSection.style.display = 'none';
                this.elements.loginFormSection.style.display = 'block';
                // Trigger reflow
                void this.elements.loginFormSection.offsetWidth;
                this.elements.loginFormSection.classList.add('active');
                
                // Reset login steps to 1
                this.goToStep1();
                
            }, 200);
        } else if (target === 'approval') {
            this.elements.loginFormSection.classList.remove('active');
            this.elements.registerFormSection.classList.remove('active');
            this.elements.loginFormSection.style.display = 'none';
            this.elements.registerFormSection.style.display = 'none';
            if (this.elements.approvalStatusSection) {
                this.elements.approvalStatusSection.style.display = 'block';
                void this.elements.approvalStatusSection.offsetWidth;
                this.elements.approvalStatusSection.classList.add('active');
            }
        }
    }

    setupPasswordToggles() {
        document.querySelectorAll('.toggle-password').forEach(button => button.addEventListener('click', event => {
            event.preventDefault();
            const input = button.previousElementSibling;
            if (input?.tagName !== 'INPUT') return;
            const reveal = input.type === 'password';
            input.type = reveal ? 'text' : 'password';
            button.setAttribute('aria-pressed', String(reveal));
            button.dataset.i18n = `[title,aria-label]popup.auth.password_${reveal ? 'hide' : 'show'}`;
            i18n.translatePage(button.parentElement);
            button.innerHTML = reveal ? Icons.EYE_OFF : Icons.EYE;
        }));
    }

    setupAuthStateListener() {
        this.authListener = async event => {
            const { user, isAuthenticated } = event.detail;
            // The form that is signing this account in checks it and opens the list itself.
            if (user && this.signingIn) return;
            ++this.authGeneration;
            if (!isAuthenticated || !user) { this.updateAuthUI(false, null); return; }
            if (this.activeUserId && this.activeUserId !== user.uid) this.updateAuthUI(false, null);
            await this.openAccount(user);
        };
        this.profileListener = () => {
            if (!this.activeUserId) return;
            this.loadUserDisplayPreferences(this.activeUserId);
            this.forceRefreshRatings();
        };
        window.addEventListener('authStateChanged', this.authListener);
        window.addEventListener('profileUpdated', this.profileListener);
    }

    async initializeUI() {
        this.checkPendingUpdate();
        const generation = this.authGeneration;
        const authData = await AuthManager.getAuthData();
        if (this.disposed || this.authGeneration !== generation) return;
        const user = authData?.user || (firebaseManager.waitForAuthReady
            ? await firebaseManager.waitForAuthReady(400) : firebaseManager.getCurrentUser());
        if (this.disposed || this.authGeneration !== generation) return;
        if (!user) { this.updateAuthUI(false, null); return; }
        await this.openAccount(user);
    }

    /**
     * Opens the list of an account that is approved. One that this browser let in before (its profile
     * is kept) sees the kept list at once, and the check goes on behind it.
     */
    async openAccount(user) {
        const generation = this.authGeneration;
        const kept = await this.getCachedProfile(user.uid);
        const isIn = this.activeUserId === user.uid || Boolean(kept);
        if (!this.isAuthContextCurrent(user.uid, generation)) return;
        const open = () => {
            this.updateAuthUI(true, user);
            this.applyDisplayName(kept);
            return this.ratingsLoaded || this.isLoadingRatings ? null : this.loadRatings();
        };
        const opened = isIn && open();
        if (!await this.validateUserApproval(user.uid) || !this.isAuthContextCurrent(user.uid, generation)) return;
        await (opened || open());
    }

    // The banner shows what the Extension Hub client in the service worker last
    // wrote. Reading it never asks the hub or GitHub.
    checkPendingUpdate() {
        const hub = globalThis.ExtensionHubClient;
        if (!hub) return;
        if (!this.stopHubStateWatch) {
            this.stopHubStateWatch = hub.watchHubState(state => { void this.renderUpdateState(state); });
        }
        hub.readHubState().then(state => this.renderUpdateState(state), () => {});
    }

    async renderUpdateState(state) {
        if (this.disposed) return;
        // A command's reply can arrive after a newer state from storage: keep the newer one.
        if (state && this.hubState && (Number(state.updatedAt) || 0) < (Number(this.hubState.updatedAt) || 0)) return;
        this.hubState = state;
        const banner = document.getElementById('updateBanner');
        if (!banner) return;
        const view = bannerView(state);
        if (!view || await this.updateBannerSnoozed(view.version)) {
            banner.style.display = 'none';
            return;
        }
        this.showUpdateBanner(view);
    }

    // "Dismiss" hides the banner of one version for a day; it does not stop
    // the automatic update, which the settings page turns off.
    async updateBannerSnoozed(version) {
        try {
            const { updateBannerSnooze } = await chrome.storage.local.get('updateBannerSnooze');
            return updateBannerSnooze?.version === version && Number(updateBannerSnooze.until) > Date.now();
        } catch {
            return false;
        }
    }

    async sendHubCommand(command) {
        try {
            return await globalThis.ExtensionHubClient.sendHubCommand(command);
        } catch (error) {
            return { ok: false, code: 'WORKER_SILENT', message: String(error?.message || error) };
        }
    }

    showPlaybackUpdateDialog(version) {
        if (this.updatePlaybackDialogOpen) return Promise.resolve(false);
        this.updatePlaybackDialogOpen = true;
        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'modal-overlay popup-dialog-overlay';
            overlay.setAttribute('role', 'presentation');

            const dialog = document.createElement('div');
            dialog.className = 'modal popup-dialog';
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-modal', 'true');
            dialog.setAttribute('aria-label', i18n.get('settings.updates.playback_warning_title'));

            const header = document.createElement('div');
            header.className = 'modal-header';
            const title = document.createElement('h2');
            title.className = 'modal-title';
            title.textContent = i18n.get('settings.updates.playback_warning_title');
            header.append(title);
            const text = document.createElement('p');
            text.className = 'modal-body popup-dialog__text';
            text.textContent = i18n.get('settings.updates.playback_warning')
                .replace('{version}', version || 'latest');

            const actions = document.createElement('div');
            actions.className = 'modal-footer';
            const declineBtn = document.createElement('button');
            declineBtn.type = 'button';
            declineBtn.className = 'btn';
            declineBtn.textContent = i18n.get('settings.updates.playback_decline_button');
            const confirmBtn = document.createElement('button');
            confirmBtn.type = 'button';
            confirmBtn.className = 'btn btn-primary';
            confirmBtn.textContent = i18n.get('settings.updates.playback_confirm_button');

            let settled = false;
            const previousActiveElement = document.activeElement;
            const getFocusable = () => [declineBtn, confirmBtn].filter(button => !button.disabled);
            const finish = (confirmed) => {
                if (settled) return;
                settled = true;
                this.updatePlaybackDialogOpen = false;
                document.removeEventListener('keydown', onKeyDown);
                Utils.removeAfterExit(overlay);
                if (previousActiveElement && typeof previousActiveElement.focus === 'function'
                    && document.contains(previousActiveElement)) previousActiveElement.focus();
                resolve(confirmed);
            };
            const onKeyDown = (event) => {
                if (event.key === 'Escape') finish(false);
                if (event.key !== 'Tab') return;
                const focusable = getFocusable();
                if (focusable.length === 0) return;
                const currentIndex = focusable.indexOf(document.activeElement);
                const nextIndex = event.shiftKey
                    ? (currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1)
                    : (currentIndex === -1 || currentIndex === focusable.length - 1 ? 0 : currentIndex + 1);
                event.preventDefault();
                focusable[nextIndex].focus();
            };
            declineBtn.addEventListener('click', () => finish(false));
            confirmBtn.addEventListener('click', () => finish(true));
            overlay.addEventListener('mousedown', (event) => {
                if (event.target === overlay) finish(false);
            });
            document.addEventListener('keydown', onKeyDown);

            actions.append(declineBtn, confirmBtn);
            dialog.append(header, text, actions);
            overlay.appendChild(dialog);
            document.body.appendChild(overlay);
            confirmBtn.focus();
        });
    }

    showUpdateBanner(view) {
        const banner = document.getElementById('updateBanner');
        const versionEl = document.getElementById('updateVersion');
        const statusEl = document.getElementById('updateStatus');
        const updateBtn = document.getElementById('updateBtn');
        const dismissBtn = document.getElementById('dismissUpdateBtn');
        if (!banner || !versionEl || !updateBtn) return;
        const t = key => i18n.get(key);

        versionEl.textContent = `${t('popup.update.version')} ${view.version}`;
        if (statusEl) statusEl.textContent = describe(t, view.status);
        banner.style.display = 'flex';
        updateBtn.style.display = view.hideButton === true ? 'none' : '';
        if (!this.updateActionInFlight) {
            updateBtn.textContent = t(view.label);
            updateBtn.disabled = view.disabled;
        }

        updateBtn.onclick = async () => {
            if (this.updateActionInFlight || updateBtn.disabled) return;
            if (view.action === 'download') {
                const { url } = hubDownload(await chrome.runtime.getPlatformInfo());
                chrome.tabs.create({ url }, () => {
                    if (chrome.runtime.lastError) console.error('Could not open Extension Hub download:', chrome.runtime.lastError.message);
                });
                return;
            }
            if (view.action !== 'update' && view.action !== 'reload') return;
            this.updateActionInFlight = true;
            updateBtn.textContent = t('popup.update.installing');
            updateBtn.disabled = true;
            let result = await this.sendHubCommand({ command: view.action });
            if (!result.ok && result.code === 'BUSY' && playbackOnly(result.reasons)) {
                if (await this.showPlaybackUpdateDialog(view.version)) {
                    result = await this.sendHubCommand({ command: view.action, force: true });
                } else {
                    result = { ok: false, code: 'DECLINED' };
                }
            }
            this.updateActionInFlight = false;
            if (result.ok) {
                await this.renderUpdateState(result.state);
                return;
            }
            if (!result.ok && result.code !== 'WORKER_SILENT') console.warn('Update request refused:', result.code, result.message);
            updateBtn.textContent = t(result.code === 'DECLINED' ? 'popup.update.declined' : 'popup.update.error');
            updateBtn.disabled = false;
        };

        if (dismissBtn) {
            dismissBtn.onclick = () => {
                banner.style.display = 'none';
                void chrome.storage.local.set({ updateBannerSnooze: { version: view.version, until: Date.now() + 24 * 60 * 60 * 1000 } });
            };
        }
    }

    async loadUserDisplayPreferences(userId) {
        const generation = this.authGeneration;
        const current = () => this.activeUserId === userId && this.isAuthContextCurrent(userId, generation);
        try {
            const cached = await this.getCachedProfile(userId);
            if (!current()) return;
            if (cached) { this.currentUserProfile = cached; this.applyDisplayName(cached); }
            const profile = await firebaseManager.getUserService().getUserProfile(userId, { throwOnError: true });
            if (!current() || !profile) return;
            this.currentUserProfile = this.compactProfile(profile);
            this.applyDisplayName(this.currentUserProfile);
            await this.cacheProfile(userId, profile);
        } catch (error) { this.debug('Profile display preferences unavailable', error); }
    }

    applyDisplayName(profile) {
        if (!profile || !this.activeUserId) return;
        const user = firebaseManager.getCurrentUser();
        const name = Utils.getDisplayName(profile, user) || i18n.get('popup.rating.unknown_user');
        this.showAccount(name, profile.photoURL || user?.photoURL);
        if (this.elements.statusText) this.elements.statusText.textContent = i18n.get('popup.header.signed_in_as').replace('{user}', name);
    }

    async getCachedProfile(userId) {
        const key = 'user_profile_' + userId;
        const stored = await new Promise(resolve => chrome.storage.local.get([key], resolve));
        return stored[key] ? this.compactProfile(stored[key]) : null;
    }

    cacheProfile(userId, profile) {
        const generation = this.authGeneration;
        const operation = async () => {
            const stored = await new Promise(resolve => chrome.storage.local.get(['user_profile_index'], resolve));
            if (this.activeUserId !== userId || !this.isAuthContextCurrent(userId, generation)) return;
            const previous = Array.isArray(stored.user_profile_index) ? stored.user_profile_index : [];
            const index = [userId, ...previous.filter(id => id !== userId)].slice(0, 20);
            const removed = previous.filter(id => !index.includes(id)).map(id => 'user_profile_' + id);
            if (removed.length) await chrome.storage.local.remove(removed);
            await chrome.storage.local.set({ ['user_profile_' + userId]: this.compactProfile(profile), user_profile_index: index });
        };
        this.profileCacheWritePromise = (this.profileCacheWritePromise || Promise.resolve()).catch(() => {}).then(operation);
        return this.profileCacheWritePromise;
    }

    updateAuthUI(isAuthenticated, user, showContent = true) {
        if (!isAuthenticated || !user) {
            this.activeUserId = null;
            this.currentUserProfile = null;
            this.invalidateFeed(true);
            this.closeAvatarDropdown(false);
            this.closeSearchLayer(false);
            this.closeDialogs();
            this.showLoading(false);
            this.hideError();
            this.elements.initialLoading.style.display = 'none';
            this.elements.mainContent.style.display = 'none';
            this.elements.headerActionsGroup.style.display = 'none';
            this.elements.authSection.style.display = 'block';
            this.elements.authStatus.style.display = 'flex';
            this.elements.statusText.textContent = i18n.get('popup.header.not_authenticated');
            if (this.elements.userName) this.elements.userName.textContent = '';
            this.approvalCheckUserId = null;
            return;
        }
        if (this.activeUserId !== user.uid) {
            this.invalidateFeed(true);
            this.currentUserProfile = null;
            this.closeSearchLayer(false);
            this.closeAvatarDropdown(false);
            this.closeDialogs();
        }
        this.activeUserId = user.uid;
        this.approvalCheckUserId = null;
        this.elements.authSection.style.display = 'none';
        this.elements.authStatus.style.display = 'none';
        this.elements.headerActionsGroup.style.display = 'flex';
        this.showAccount(user.displayName || i18n.get('popup.rating.unknown_user'), user.photoURL);
        this.loadUserDisplayPreferences(user.uid);
        if (showContent) this.showMainContent();
    }

    async handleGoogleLogin() {
        this.clearAuthErrors();
        this.setButtonLoading(this.elements.googleLoginBtn, true, 'popup.auth.loading_google');
        this.setButtonLoading(this.elements.googleRegisterBtn, true, 'popup.auth.loading_google');

        try {
            await this.enter(() => firebaseManager.signInWithGoogle());
        } catch (error) {
            this.showSignInError(error);
        } finally {
            this.setButtonLoading(this.elements.googleLoginBtn, false);
            this.setButtonLoading(this.elements.googleRegisterBtn, false);
        }
    }

    /** Signs an account in, checks its approval and opens the list. Rejects when the sign-in itself failed. */
    async enter(signIn, isNewRegistration = false) {
        this.signingIn = true;
        try {
            const user = await signIn();
            if (!await this.validateUserApproval(user.uid, isNewRegistration, user)) return;
            this.elements.authSection.style.display = 'none';
            this.elements.initialLoading.style.display = 'flex';
            this.updateAuthUI(true, user, false);
            this.loadRatings();
        } finally {
            this.signingIn = false;
        }
    }

    /** Says why a sign-in failed: at the password when it is wrong, over the form otherwise. */
    showSignInError(error, fallback) {
        this.debug('Sign-in failed', error);
        const key = Utils.signInErrorKey(error, fallback);
        if (!key) return;
        const field = key === 'popup.auth.invalid_credentials'
            ? [this.elements.loginPassword, this.elements.loginPasswordError] : [];
        this.showAuthError(i18n.get(key), ...field);
    }

    handleRegisterStep1(e) {
        e.preventDefault();
        this.clearAuthErrors();

        const firstName = this.elements.registerFirstName.value.trim();
        const lastName = this.elements.registerLastName.value.trim();
        const email = this.elements.registerEmail.value.trim();
        
        if (!firstName) {
            this.showAuthError(i18n.get('popup.auth.first_name_required'), this.elements.registerFirstName, this.elements.registerFirstNameError);
            return;
        }

        if (!lastName) {
            this.showAuthError(i18n.get('popup.auth.last_name_required'), this.elements.registerLastName, this.elements.registerLastNameError);
            return;
        }
        
        if (!email) {
            this.showAuthError(i18n.get('popup.auth.email_required'), this.elements.registerEmail, this.elements.registerEmailError);
            return;
        }

        if (!this.isValidEmail(email)) {
            this.showAuthError(i18n.get('popup.auth.email_invalid'), this.elements.registerEmail, this.elements.registerEmailError);
            return;
        }
        
        this.clearAuthErrors();
        
        // Populate static preview fields
        if (this.elements.staticName) this.elements.staticName.value = firstName;
        if (this.elements.staticSurname) this.elements.staticSurname.value = lastName;
        if (this.elements.staticRegisterEmail) this.elements.staticRegisterEmail.value = email;
        
        // Switch views
        this.elements.registerStep1.style.display = 'none';
        
        // Hide Step 1 elements
        const dividers = document.getElementById('registerFormSection').querySelectorAll('.auth-divider');
        dividers.forEach(d => d.style.display = 'none');
        if (this.elements.registerFooter) this.elements.registerFooter.style.display = 'none';
        
        this.elements.registerStep2.style.display = 'block';
        this.elements.registerPassword.focus();
    }
    
    goToRegisterStep1(e) {
        if (e) e.preventDefault();
        this.clearAuthErrors();
        
        this.elements.registerStep2.style.display = 'none';
        this.elements.registerStep1.style.display = 'block';
        
        const dividers = document.getElementById('registerFormSection').querySelectorAll('.auth-divider');
        dividers.forEach(d => d.style.display = 'flex');
        if (this.elements.registerFooter) this.elements.registerFooter.style.display = 'block';
    }

    goToStep1(e) {
        if (e) e.preventDefault();
        this.clearAuthErrors();
        
        this.elements.loginStep2.style.display = 'none';
        this.elements.loginStep1.style.display = 'block';
        
        // Show Google button and footer again
        if (this.elements.googleLoginBtn) this.elements.googleLoginBtn.style.display = 'flex';
        const dividers = document.querySelectorAll('.auth-divider');
        dividers.forEach(d => d.style.display = 'flex');
        
        if (this.elements.loginFooter) this.elements.loginFooter.style.display = 'block';
        
        // Focus email
        this.elements.loginEmail.focus();
    }

    handleEmailStep(e) {
        e.preventDefault();
        this.clearAuthErrors();

        const email = this.elements.loginEmail.value.trim();
        
        if (!email) {
            this.showAuthError(i18n.get('popup.auth.email_required'), this.elements.loginEmail, this.elements.loginEmailError);
            return;
        }
        
        if (!this.isValidEmail(email)) {
            this.showAuthError(i18n.get('popup.auth.email_invalid'), this.elements.loginEmail, this.elements.loginEmailError);
            return;
        }
        
        this.clearAuthErrors();
        if (this.elements.staticEmail) {
            this.elements.staticEmail.value = email;
        }
        
        // Switch to Step 2
        this.elements.loginStep1.style.display = 'none';
        
        // Hide Google button and specific footer for clean look in step 2
        if (this.elements.googleLoginBtn) this.elements.googleLoginBtn.style.display = 'none';
        const dividers = document.querySelectorAll('.auth-divider');
        dividers.forEach(d => d.style.display = 'none');
        
        if (this.elements.loginFooter) this.elements.loginFooter.style.display = 'none';
        
        this.elements.loginStep2.style.display = 'block';
        this.elements.loginPassword.focus();
    }

    isValidEmail(email) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    }

    async handleEmailLogin(e) {
        e.preventDefault();
        this.clearAuthErrors();
        
        const email = this.elements.loginEmail.value.trim();
        const password = this.elements.loginPassword.value;

        if (!password) {
            this.showAuthError(i18n.get('popup.auth.password_required'), this.elements.loginPassword, this.elements.loginPasswordError);
            return;
        }

        this.setButtonLoading(this.elements.loginPasswordSubmitBtn, true, 'popup.auth.loading_login');

        try {
            await this.enter(() => firebaseManager.signInWithEmail(email, password));
            this.elements.loginEmailForm?.reset();
            this.elements.loginPasswordForm?.reset();
        } catch (error) {
            this.showSignInError(error);
        } finally {
            this.setButtonLoading(this.elements.loginPasswordSubmitBtn, false);
        }
    }

    async handleRegisterFinal(e) {
        e.preventDefault();
        this.clearAuthErrors();
        
        const email = this.elements.registerEmail.value.trim();
        const password = this.elements.registerPassword.value;
        const confirmPassword = this.elements.registerConfirmPassword.value;

        if (!password) {
            this.showAuthError(i18n.get('popup.auth.password_required'), this.elements.registerPassword, this.elements.registerPasswordError);
            return;
        }

        if (password.length < 6) {
            this.showAuthError(i18n.get('popup.auth.password_min_length'), this.elements.registerPassword, this.elements.registerPasswordError);
            return;
        }

        if (!confirmPassword) {
            this.showAuthError(i18n.get('popup.auth.confirm_password_required'), this.elements.registerConfirmPassword, this.elements.registerConfirmPasswordError);
            return;
        }
        
        if (password !== confirmPassword) {
            this.showAuthError(i18n.get('popup.auth.passwords_dont_match'), this.elements.registerConfirmPassword, this.elements.registerConfirmPasswordError);
            return;
        }

        this.setButtonLoading(this.elements.registerFinalSubmitBtn, true, 'popup.auth.loading_register');

        try {
            await this.enter(async () => {
                const user = await firebaseManager.createUserWithEmail(email, password);
                const firstName = this.elements.registerFirstName.value.trim();
                const lastName = this.elements.registerLastName.value.trim();
                await firebaseManager.getUserService().createOrUpdateUserProfile(user.uid, {
                    displayName: `${firstName} ${lastName}`,
                    firstName,
                    lastName,
                    photoURL: user.photoURL,
                    email: user.email,
                    createdAt: user.metadata?.creationTime
                });
                return user;
            }, true);
            this.elements.registerInfoForm?.reset();
            this.elements.registerPasswordForm?.reset();
            this.goToRegisterStep1();
        } catch (error) {
            this.showSignInError(error, 'popup.auth.registration_error');
        } finally {
            this.setButtonLoading(this.elements.registerFinalSubmitBtn, false);
        }
    }

    showApprovalScreen({ status, isNewRegistration = false }) {
        this.switchAuthForm('approval');
        
        const iconWrapper = this.elements.approvalStatusIconWrapper;
        const iconEl = this.elements.approvalStatusIcon;
        const titleEl = this.elements.approvalStatusTitle;
        const msgEl = this.elements.approvalStatusMessage;
        if (iconWrapper) iconWrapper.hidden = false;

        if (status === 'pending') {
            if (iconWrapper) iconWrapper.className = 'icon-well approval-status-icon-wrapper';
            if (iconEl) iconEl.innerHTML = (typeof Icons !== 'undefined' && Icons.CLOCK) ? Icons.CLOCK : '<svg data-icon="CLOCK" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>';
            
            if (isNewRegistration) {
                if (titleEl) titleEl.textContent = (typeof i18n !== 'undefined' && i18n.get) ? i18n.get('popup.approval.pending_registered_title') : 'Заявка на рассмотрении';
                if (msgEl) msgEl.textContent = (typeof i18n !== 'undefined' && i18n.get) ? i18n.get('popup.approval.pending_registered_msg') : 'Аккаунт создан. Как только администратор его одобрит, откроется всё расширение.';
            } else {
                if (titleEl) titleEl.textContent = (typeof i18n !== 'undefined' && i18n.get) ? i18n.get('popup.approval.pending_login_title') : 'Аккаунт ожидает подтверждения';
                if (msgEl) msgEl.textContent = (typeof i18n !== 'undefined' && i18n.get) ? i18n.get('popup.approval.pending_login_msg') : 'Ваша регистрация находится на рассмотрении у администратора. Доступ будет открыт сразу после проверки.';
            }
        } else if (status === 'rejected') {
            if (iconWrapper) iconWrapper.className = 'icon-well approval-status-icon-wrapper';
            if (iconEl) iconEl.innerHTML = (typeof Icons !== 'undefined' && Icons.SHIELD_ALERT) ? Icons.SHIELD_ALERT : '<svg data-icon="SHIELD_ALERT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 2.4C11.8 3.7 13.8 4.4 16 4.5V9.6C16 13.2 13.8 15.9 10 17.6C6.2 15.9 4 13.2 4 9.6V4.5C6.2 4.4 8.2 3.7 10 2.4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6.6V9.6"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 11.55A1.25 1.25 0 1 0 10 14.05A1.25 1.25 0 1 0 10 11.55Z"/></svg>';
            if (titleEl) titleEl.textContent = (typeof i18n !== 'undefined' && i18n.get) ? i18n.get('popup.approval.rejected_title') : 'Доступ ограничен';
            if (msgEl) msgEl.textContent = (typeof i18n !== 'undefined' && i18n.get) ? i18n.get('popup.approval.rejected_msg') : 'Ваша регистрация была отклонена администратором.';
        }
    }

    /** @param {Object} [user] - the account a person is signing in with: a newcomer gets a profile */
    async validateUserApproval(userId, isNewRegistration = false, user = null) {
        if (!userId) return false;
        const generation = this.authGeneration;
        const users = firebaseManager.getUserService();
        try {
            const { profile, created } = user
                ? await users.ensureUserProfile(user)
                : { profile: await users.getUserProfile(userId, { throwOnError: true }), created: false };
            if (!this.isAuthContextCurrent(userId, generation)) return false;
            if (!profile) throw new Error('Approval profile unavailable');
            if (['pending', 'rejected'].includes(profile.approvalStatus)) {
                await this.handleApprovalBlocked(profile.approvalStatus, isNewRegistration || created, userId);
                return false;
            }
            if (profile.approvalStatus && profile.approvalStatus !== 'approved') throw new Error('Unknown approval state');
            return true;
        } catch (error) {
            if (!this.isAuthContextCurrent(userId, generation)) return false;
            this.debug('Approval check unavailable', error);
            // No answer (a missing profile is one): an account that is in already stays in.
            if (error?.code && this.activeUserId === userId) return true;
            this.updateAuthUI(false, null);
            this.elements.initialLoading.style.display = 'none';
            this.elements.mainContent.style.display = 'none';
            this.elements.headerActionsGroup.style.display = 'none';
            this.elements.authSection.style.display = 'block';
            this.switchAuthForm('approval');
            this.approvalCheckUserId = userId;
            this.elements.approvalStatusIconWrapper.hidden = true;
            this.elements.approvalStatusTitle.textContent = i18n.get('popup.approval.unavailable_title');
            this.elements.approvalStatusMessage.textContent = i18n.get('popup.approval.unavailable_msg');
            this.elements.approvalBackBtnText.textContent = i18n.get('popup.approval.retry');
            return false;
        }
    }

    async handleApprovalBlocked(status, isNewRegistration = false, userId = null) {
        const user = firebaseManager.getCurrentUser();
        if (userId && user && user.uid !== userId) return;
        this.updateAuthUI(false, null);
        try {
            await this.profileCacheWritePromise;
            await chrome.storage.local.remove('user_profile_' + userId);
            await AuthManager.clearAuthData();
            if (firebaseManager.signOut) await firebaseManager.signOut();
        } catch (error) { this.debug('Blocked account sign out failed', error); }
        if (firebaseManager.getCurrentUser()?.uid && firebaseManager.getCurrentUser().uid !== userId) return;
        this.elements.approvalBackBtnText.textContent = i18n.get('popup.approval.back_to_login');
        this.showApprovalScreen({ status, isNewRegistration });
    }

    async handleLogout() {
        ++this.authGeneration;
        this.updateAuthUI(false, null);
        try {
            await this.profileCacheWritePromise;
            await firebaseManager.getRatingsCacheService().clearCache();
            await AuthManager.clearAuthData();
            await firebaseManager.signOut();
        } catch (error) {
            this.debug('Sign out failed', error);
            this.showError(i18n.get('popup.auth.logout_failed'));
        }
    }

    handleSearch(event) {
        clearTimeout(this.searchTimeout);
        const generation = ++this.searchGeneration;
        const query = event.target.value.trim();
        if (query.length < 2) { this.hideSearchResults(); return; }
        // Films found for the words typed so far stay until the next answer.
        if (this.elements.searchResults.hidden || !this.elements.searchResults.querySelector('a')) {
            this.showSearchMessage('popup.content.search_loading');
        }
        this.searchTimeout = setTimeout(() => this.performSearch(query, generation), 200);
    }

    async performSearch(query, generation = this.searchGeneration) {
        if (!this.isSearchContextCurrent(query, generation)) return;
        try {
            const kinopoiskService = firebaseManager.getKinopoiskService();
            const { docs } = await kinopoiskService.searchMovies(query, 1, 5, { cardsOnly: true, skipOffscreen: true });
            if (this.isSearchContextCurrent(query, generation)) this.displaySearchResults(kinopoiskService.withoutEmptyRecords(docs, query));
        } catch (error) {
            if (this.isSearchContextCurrent(query, generation)) this.showSearchMessage('popup.content.search_error');
            this.debug('Search provider unavailable', error);
        }
    }

    displaySearchResults(movies) {
        const results = this.elements.searchResults;
        results.replaceChildren();
        const query = this.elements.searchInput.value.toLowerCase().trim();
        for (const movie of movies) {
            const href = this.movieDetailsUrl(movie.kinopoiskId);
            if (!href) continue;
            const link = document.createElement('a');
            link.className = 'menu-item search-result-item';
            link.href = href;
            link.dataset.movieId = String(movie.kinopoiskId);
            const name = Utils.filmTitles(movie).title || i18n.get('popup.rating.unknown_movie');
            if (name.toLowerCase() === query) link.classList.add('exact-match');
            const poster = document.createElement('img');
            poster.className = 'search-result-poster';
            poster.loading = 'lazy';
            this.showPoster(poster, movie.posterUrl);
            const info = document.createElement('div');
            info.className = 'search-result-info';
            const title = document.createElement('h4');
            title.className = 'search-result-title';
            title.textContent = name;
            const meta = document.createElement('p');
            meta.className = 'search-result-meta';
            meta.textContent = [
                movie.year,
                movie.isSeries && i18n.get('popup.content.search_series'),
                movie.kpRating > 0 && i18n.get('popup.content.search_score').replace('{rating}', Utils.formatDecimal(movie.kpRating))
            ].filter(Boolean).join(' · ');
            info.append(title, meta);
            link.append(poster, info);
            this.bindNavigationLink(link);
            results.append(link);
        }
        if (!results.childElementCount) { this.showSearchMessage('popup.content.search_empty'); return; }
        results.hidden = false;
        results.style.display = 'block';
        this.elements.searchInput.setAttribute('aria-expanded', 'true');
    }


    hideSearchResults() {
        if (!this.elements.searchResults) return;
        this.elements.searchResults.hidden = true;
        this.elements.searchResults.style.display = 'none';
        this.elements.searchInput?.setAttribute('aria-expanded', 'false');
    }

    openSearchPage() {
        const query = this.elements.searchInput.value.trim();
        
        if (query) {
            const encodedQuery = encodeURIComponent(query);
            const url = chrome.runtime.getURL(`src/pages/search/search.html?query=${encodedQuery}`);
            chrome.tabs.create({ url: url });
        } else {
            chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/search/search.html') });
        }
    }

    openRatingsPage() {
        chrome.tabs.create({ 
            url: chrome.runtime.getURL('src/pages/ratings/ratings.html') 
        });
    }

    openUserProfile(userId) {
        const url = this.profileUrl(userId);
        if (url) chrome.tabs.create({ url });
    }

    openSettings() {
        this.showError('Settings feature coming soon!');
    }

    async loadRatings() {
        if (this.isLoadingRatings || !this.activeUserId || this.disposed) return;
        const context = this.getFeedContext();
        this.isLoadingRatings = true;
        this.consecutiveAutoLoads = 0;
        this.isCircuitBreakerTripped = false;
        this.hideError();
        this.hideTrigger();
        this.showMainContent();
        if (!this.ratings.length) this.renderFeedState('loading');
        try {
            const service = firebaseManager.getRatingsCacheService();
            const result = await service.getCachedRatingsWithBackgroundRefresh(this.ITEMS_PER_PAGE,
                context.filter === 'my' ? context.userId : null);
            if (!this.commitRatingsPage(result, context)) return;
            this.observeBackgroundRefresh(result.refreshPromise, context, this.feedRevision);
        } catch (error) {
            if (!this.isFeedContextCurrent(context)) return;
            if (!this.ratings.length) this.renderFeedState('error');
            this.showError(i18n.get('popup.content.load_failed'));
            this.debug('Initial ratings read unavailable', error);
        } finally {
            if (this.isFeedContextCurrent(context)) this.isLoadingRatings = false;
        }
    }

    async loadMoreRatings() {
        if (this.disposed || !this.activeUserId || this.isLoadingRatings || this.isLoadingMore || !this.ratingsLoaded
            || !this.hasMore || this.isCircuitBreakerTripped) return;
        const now = performance.now();
        if (now - this.lastLoadMoreTime < this.MIN_LOAD_MORE_INTERVAL_MS) return;
        if (this.consecutiveAutoLoads >= this.MAX_CONSECUTIVE_AUTO_LOADS) { this.hideTrigger(); return; }
        const context = this.getFeedContext();
        this.consecutiveAutoLoads++;
        this.lastLoadMoreTime = now;
        this.isLoadingMore = true;
        try {
            const result = await firebaseManager.getRatingsCacheService().fetchAndCacheRatings(this.ITEMS_PER_PAGE,
                this.lastDoc || this.lastDocId, context.filter === 'my' ? context.userId : null);
            if (!this.isFeedContextCurrent(context) || result?.isSuperseded) return;
            const startIndex = this.ratings.length;
            const ids = new Set(this.ratings.map(item => item.id));
            this.ratings.push(...(result.ratings || []).filter(item => !ids.has(item.id)));
            this.lastDocId = result.lastDocId || null;
            this.lastDoc = result.lastDoc || null;
            this.hasMore = result.hasMore ?? result.ratings.length === this.ITEMS_PER_PAGE;
            this.feedRevision++;
            this.renderRatings(true, startIndex);
        } catch (error) {
            if (!this.isFeedContextCurrent(context)) return;
            this.isCircuitBreakerTripped = true;
            this.hideTrigger();
            this.showError(i18n.get('popup.content.load_failed'));
            this.addFeedRetry();
            this.debug('Ratings pagination unavailable', error);
        } finally {
            if (this.isFeedContextCurrent(context)) this.isLoadingMore = false;
        }
    }

    async forceRefreshRatings() {
        if (this.isLoadingRatings || !this.activeUserId || this.disposed) return;
        this.invalidateFeed();
        const context = this.getFeedContext();
        this.isLoadingRatings = true;
        this.consecutiveAutoLoads = 0;
        this.isCircuitBreakerTripped = false;
        this.hideError();
        this.showMainContent();
        this.elements.refreshBtn?.setAttribute('aria-busy', 'true');
        if (this.elements.refreshBtn) this.elements.refreshBtn.disabled = true;
        if (!this.ratings.length) this.renderFeedState('loading');
        try {
            const result = await firebaseManager.getRatingsCacheService().fetchAndCacheRatings(this.ITEMS_PER_PAGE, null,
                context.filter === 'my' ? context.userId : null);
            return this.commitRatingsPage(result, context);
        } catch (error) {
            if (!this.isFeedContextCurrent(context)) return;
            if (!this.ratings.length) this.renderFeedState('error');
            else { this.addFeedRetry(); if (this.hasMore) this.showTrigger(); }
            this.showError(i18n.get('popup.content.load_failed'));
            this.debug('Ratings refresh unavailable', error);
            return false;
        } finally {
            if (this.isFeedContextCurrent(context)) this.isLoadingRatings = false;
            // Filter switches may happen while refreshing; they must not leave the button busy.
            if (this.elements.refreshBtn) this.elements.refreshBtn.disabled = false;
            this.elements.refreshBtn?.setAttribute('aria-busy', 'false');
        }
    }

    /** Puts the list on the page. A card that is there already stays, with its focus, open menu and pictures. */
    renderRatings(append = false, startIndex = 0) {
        const feed = this.elements.feedContent;
        if (!append) {
            const ids = new Set(this.ratings.map(({ id }) => 'rating-' + id));
            this.removeCards([...feed.querySelectorAll('.rating-item')].filter(card => !ids.has(card.id)));
        }
        if (!this.ratings.length) { this.renderFeedState('empty'); return; }
        // A state that stood in place of the list, or the button a failed refresh left under it.
        feed.querySelectorAll(':scope > :not(.rating-item)').forEach(state => state.remove());
        let place = append ? null : feed.firstElementChild;
        for (const item of this.ratings.slice(startIndex)) {
            const card = document.getElementById('rating-' + item.id);
            if (card) this.fillCard(card, item);
            if (card && card === place) place = place.nextElementSibling;
            else if (!card || !append) feed.insertBefore(card || this.createRatingElementSync(item), place);
        }
        if (this.hasMore && this.ratingsLoaded) this.showTrigger();
        else this.hideTrigger();
    }

    /** Cards go with their menus and tooltips, which stand in the body. */
    removeCards(cards = this.elements.feedContent?.querySelectorAll('.rating-item') || []) {
        for (const card of cards) {
            if (card.contains(this.activeMenuButton)) this.closePopupMenus();
            if (card.contains(this.tooltipAnchor)) this.unlockTooltip();
            const id = card.id.slice('rating-'.length);
            this.popupMenus.get(id)?.remove();
            this.popupMenus.delete(id);
            document.getElementById('tooltip-' + id)?.remove();
            card.remove();
        }
    }

    createRatingElementSync(rating) {
        const card = document.createElement('article');
        card.className = 'rating-item';
        card.id = 'rating-' + rating.id;
        // Only trusted structure/icons use HTML. Every provider/user field is assigned as text or a safe URL.
        card.innerHTML = '<img class="rating-poster" alt=""><div class="rating-content">' +
            '<h3 class="rating-movie-title"><a class="rating-movie-link card-link"></a><span class="rating-movie-year"></span></h3>' +
            '<div class="rating-author-row"><a class="rating-author-group"><span class="rating-author-avatar"></span><span class="rating-author-name"></span></a>' +
            '<span class="rating-timestamp"></span></div>' +
            '<p class="rating-comment-snippet"><span class="comment-text"></span></p>' +
            '<p class="rating-genres-snippet"></p></div>' +
            '<div class="rating-side"><button type="button" class="btn btn-sm rating-score-badge">' + Icons.STAR + '<span class="score-value"></span>' +
            '<span class="tooltip-surface average-score-tooltip" hidden></span></button>' +
            '<div class="rating-menu"><button type="button" class="icon-btn icon-btn--sm rating-menu-btn" aria-haspopup="menu" aria-expanded="false">' + Icons.MORE_VERTICAL + '</button>' +
            '<div class="popover-surface rating-menu-dropdown" role="menu" hidden>' +
            '<button type="button" class="menu-item edit-item" role="menuitem" data-action="edit"></button>' +
            '<button type="button" class="menu-item delete-item" role="menuitem" data-action="delete"></button></div></div></div>';
        const movieId = rating.movie?.kinopoiskId || rating.movieId;
        const movieUrl = this.movieDetailsUrl(movieId);
        const film = card.querySelector('.rating-movie-link');
        if (movieUrl) { film.href = movieUrl; this.bindNavigationLink(film); }
        card.dataset.movieId = String(movieId || '');
        const author = card.querySelector('.rating-author-group');
        const authorUrl = this.profileUrl(rating.userId);
        if (authorUrl) { author.href = authorUrl; this.bindNavigationLink(author); }
        card.querySelector('.average-score-tooltip').id = 'tooltip-' + rating.id;
        const menu = card.querySelector('.rating-menu-dropdown');
        menu.id = 'popup-menu-' + rating.id;
        const button = card.querySelector('.rating-menu-btn');
        button.setAttribute('aria-controls', menu.id);
        button.setAttribute('aria-label', i18n.get('popup.rating.menu'));
        const editItem = card.querySelector('.edit-item');
        editItem.innerHTML = Icons.EDIT;
        editItem.append(i18n.get('movie_details.edit'));
        const deleteItem = card.querySelector('.delete-item');
        deleteItem.innerHTML = Icons.TRASH;
        deleteItem.append(i18n.get('movie_details.delete'));
        if (this.activeUserId === rating.userId) this.setupPopupRatingMenu(card, rating.id);
        else card.querySelector('.rating-menu').remove();
        this.setupScoreBadgeTooltip(card, rating.id);
        this.fillCard(card, rating);
        return card;
    }

    /** Writes into a card what may change; one that says it already is left alone. */
    fillCard(card, rating) {
        const movie = rating.movie || {};
        const own = this.activeUserId === rating.userId;
        const profile = own ? this.currentUserProfile : null;
        const account = own ? firebaseManager.getCurrentUser() : null;
        const score = Number(rating.rating);
        const values = {
            title: Utils.filmTitles(movie).title || i18n.get('popup.rating.unknown_movie'),
            year: movie.year ? ' (' + String(movie.year) + ')' : '',
            poster: movie.posterUrl || movie.poster?.previewUrl,
            author: profile ? Utils.getDisplayName(profile, account) : String(rating.userName || i18n.get('popup.rating.unknown_user')),
            photo: profile?.photoURL || account?.photoURL || rating.userPhoto,
            time: i18n.formatRelativeTime(rating.createdAt),
            comment: Utils.normalizeRatingComment(rating.comment),
            genres: Utils.formatGenres(movie.genres, 2) || i18n.get('popup.rating.no_genres'),
            score: Number.isFinite(score) ? String(Math.max(1, Math.min(10, score))) : '—',
            // Until the community's figures count this rating, it is the only one known.
            average: Utils.formatDecimal(movie.ratingsCount > 0 ? movie.avgRating : rating.rating, { least: 0 })
        };
        const shown = this.cardValues.get(card);
        const isNew = name => !shown || shown[name] !== values[name];
        if (!Object.keys(values).some(isNew)) return;
        this.cardValues.set(card, values);
        const $ = selector => card.querySelector(selector);

        $('.rating-movie-link').textContent = values.title;
        $('.rating-movie-title').title = values.title;
        $('.rating-movie-year').textContent = values.year;
        if (isNew('poster')) this.showPoster($('.rating-poster'), values.poster);
        $('.rating-author-name').textContent = values.author;
        if (isNew('photo') || isNew('author')) $('.rating-author-avatar').outerHTML = Utils.avatarHtml(values.author, values.photo, 'rating-author-avatar');
        $('.rating-timestamp').textContent = values.time;
        $('.rating-comment-snippet').hidden = !values.comment;
        if (isNew('comment')) $('.comment-text').innerHTML = Utils.parseSpoilers(this.escapeHtml(values.comment));
        $('.rating-genres-snippet').hidden = Boolean(values.comment);
        $('.rating-genres-snippet').textContent = values.genres;
        $('.score-value').textContent = values.score;
        $('.rating-score-badge').setAttribute('aria-label', values.score + ' / 10. ' + i18n.get('popup.rating.average'));
        // Once shown, the tooltip stands in the body.
        ($('.average-score-tooltip') || document.getElementById('tooltip-' + rating.id)).textContent
            = i18n.get('popup.rating.average') + ': ' + values.average;
    }

    setupPopupRatingMenu(card, ratingId) {
        const button = card.querySelector('.rating-menu-btn');
        const menu = card.querySelector('.rating-menu-dropdown');
        if (!button || !menu) return;
        document.body.append(menu);
        this.popupMenus.set(ratingId, menu);
        const items = [...menu.querySelectorAll('button')];
        const open = () => {
            this.closePopupMenus();
            this.closeAvatarDropdown(false);
            this.unlockTooltip();
            menu.hidden = false;
            menu.style.display = 'flex';
            button.setAttribute('aria-expanded', 'true');
            this.activeMenuButton = button;
            this.positionOverlay(menu, button);
            items[0]?.focus();
        };
        button.addEventListener('click', () => menu.hidden ? open() : this.closePopupMenus(true));
        button.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown') { event.preventDefault(); open(); }
        });
        menu.addEventListener('keydown', event => {
            const index = items.indexOf(document.activeElement);
            let target;
            if (event.key === 'ArrowDown') target = items[(index + 1) % items.length];
            if (event.key === 'ArrowUp') target = items[(index - 1 + items.length) % items.length];
            if (event.key === 'Home') target = items[0];
            if (event.key === 'End') target = items.at(-1);
            if (target) { event.preventDefault(); target.focus(); }
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.closePopupMenus(true); }
            if (event.key === 'Tab') this.closePopupMenus(true);
        });
        for (const item of items) item.addEventListener('click', () => {
            this.closePopupMenus(true);
            if (item.dataset.action === 'edit') this.editPopupRating(ratingId);
            if (item.dataset.action === 'delete') this.deletePopupRating(ratingId);
        });
    }

    /** The shared rating dialog. The card knows the score and the comment; the dialog reads the review. */
    editPopupRating(ratingId) {
        const rating = this.ratings.find(({ id }) => id === ratingId);
        if (!rating) return;
        const movie = { ...rating.movie, kinopoiskId: rating.movieId };
        const theme = getRatingTheme(movie);
        RatingDialog.shared().open({
            movie,
            // The kept list is on screen before the sign-in is confirmed.
            user: firebaseManager.getCurrentUser() || { uid: this.activeUserId },
            service: firebaseManager.getRatingService(),
            theme,
            iconMarkup: getRatingIconMarkup(theme),
            known: { id: ratingId, rating: rating.rating, comment: rating.comment || '' },
            show: ({ rating: score, comment }) => this.showRating(ratingId, { rating: score, comment }),
            onSaved: () => this.rereadFirstPage()
        });
    }

    /** Puts a rating on its card before it is stored; returns the way back. */
    showRating(ratingId, changes) {
        const listed = this.ratings.find(({ id }) => id === ratingId);
        // The list may show other ratings by now.
        if (!listed) return () => {};
        const before = Object.fromEntries(Object.keys(changes).map(name => [name, listed[name]]));
        Object.assign(listed, changes);
        this.showChange();
        return () => { this.showRating(ratingId, before); };
    }

    /** The viewer's own change of the list: what is being read now is older than it. */
    showChange() {
        this.feedRevision++;
        this.renderRatings();
    }

    /**
     * Any change of a rating drops the kept first page: it is read again, so that the popup opens with it the
     * next time. A longer list stays as the change has left it.
     */
    rereadFirstPage() {
        const context = this.getFeedContext();
        const page = firebaseManager.getRatingsCacheService().fetchAndCacheRatings(this.ITEMS_PER_PAGE, null,
            context.filter === 'my' ? context.userId : null);
        if (this.ratings.length > this.ITEMS_PER_PAGE) page.catch(error => this.debug('The first page was not kept', error));
        else this.observeBackgroundRefresh(page, context, this.feedRevision);
    }

    async deletePopupRating(ratingId) {
        const context = this.getFeedContext();
        const listed = this.ratings.find(({ id }) => id === ratingId);
        if (!listed) return;
        const isDeleted = await RatingDialog.shared().remove({
            user: { uid: context.userId }, service: firebaseManager.getRatingService(), movieId: listed.movieId, ratingId,
            hide: () => {
                const index = this.ratings.findIndex(({ id }) => id === ratingId);
                if (index < 0 || !this.isFeedContextCurrent(context)) return null;
                const [rating] = this.ratings.splice(index, 1);
                this.showChange();
                const { feedContent, refreshBtn } = this.elements;
                (feedContent.querySelectorAll('.rating-movie-link')[index] || refreshBtn)?.focus();
                return () => {
                    if (!this.isFeedContextCurrent(context) || this.ratings.some(({ id }) => id === ratingId)) return;
                    this.ratings.splice(index, 0, rating);
                    this.showChange();
                };
            }
        });
        if (isDeleted && this.isFeedContextCurrent(context)) this.rereadFirstPage();
    }

    showLoading(show) {
        this.elements.loading.style.display = show ? 'flex' : 'none';
    }

    showMainContent() {
        this.elements.initialLoading.style.display = 'none';
        this.elements.mainContent.style.display = 'flex';
        this.showLoading(false);
    }

    showError(message) {
        this.showStatus(message, 'error');
    }

    hideError() {
        if (!this.elements.errorMessage) return;
        this.elements.errorMessage.hidden = true;
        this.elements.errorMessage.style.display = 'none';
        const text = this.elements.errorMessage.querySelector('#popupStatusText');
        if (text) text.textContent = '';
    }

    compareVersions(v1, v2) {
        const parts1 = v1.split('.').map(Number);
        const parts2 = v2.split('.').map(Number);

        for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
            const p1 = parts1[i] || 0;
            const p2 = parts2[i] || 0;
            if (p1 > p2) return 1;
            if (p1 < p2) return -1;
        }
        return 0;
    }

    escapeHtml(text) {
        return Utils.escapeHtml(text);
    }

    truncateText(text, maxLength = 100) {
        return Utils.truncateText(text, maxLength);
    }
}

// Initialize popup when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    window.popupManager = new PopupManager();
});
