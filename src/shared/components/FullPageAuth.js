/**
 * FullPageAuth Component (Obsidian-Zinc Design System)
 * Reusable full-page authentication component for extension pages.
 * Supports Login, Registration, a new password, and Approval-Gate states without popup redirects.
 */

class FullPageAuth {
    /**
     * @param {Object} options
     * @param {HTMLElement|string} [options.container] - Target container element or selector
     * @param {'inline'|'modal'} [options.mode='inline'] - Render mode ('inline' or 'modal' overlay)
     * @param {'login'|'register'|'reset'|'approval'} [options.initialView='login'] - Initial view to render
     * @param {string} [options.title] - Custom title
     * @param {string} [options.subtitle] - Custom subtitle
     * @param {string} [options.locale] - Optional locale override for the component
     * @param {Function} [options.onAuthSuccess] - Callback when user is successfully authenticated and approved: (user, profile) => void
     * @param {Function} [options.onCancel] - Callback on modal close / cancel: () => void
     * @param {Function} [options.onError] - Callback on auth errors: (error) => void
     * @param {Function} [options.onViewChange] - Callback when view changes: (viewName) => void
     */
    constructor(options = {}) {
        this.options = {
            mode: 'inline',
            initialView: 'login',
            title: null,
            subtitle: null,
            locale: null,
            onAuthSuccess: null,
            onCancel: null,
            onError: null,
            onViewChange: null,
            ...options
        };

        this.currentView = this.options.initialView;
        this.approvalState = {
            status: 'pending',
            isNewRegistration: false
        };
        this.isLoading = false;
        this.rootElement = null;
        this.containerElement = null;

        if (this.options.container) {
            this.mount(this.options.container);
        }
    }

    /**
     * Translation helper with fallback
     * @param {string} key
     * @param {string} fallback
     * @returns {string}
     */
    t(key, fallback = '') {
        try {
            const locale = this.options.locale;
            const localizedMessages = locale && typeof i18n !== 'undefined' && i18n?.locales?.[locale]
                ? i18n.locales[locale]
                : null;
            if (localizedMessages) {
                const value = key.split('.').reduce((current, part) => current?.[part], i18n.locales[locale]);
                if (value) return value;
            }
            if (typeof i18n !== 'undefined' && i18n && typeof i18n.get === 'function') {
                const val = i18n.get(key);
                if (val && val !== key) return val;
            }
        } catch {
            // Ignore i18n resolution failure
        }
        return fallback;
    }

    /**
     * Mounts the component into a container
     * @param {HTMLElement|string} container
     */
    mount(container) {
        if (typeof container === 'string') {
            this.containerElement = document.querySelector(container);
        } else {
            this.containerElement = container;
        }

        if (!this.containerElement) {
            console.warn('[FullPageAuth] Invalid container specified for mount');
            return;
        }

        this.render();
    }

    /**
     * Unmounts the component and cleans up DOM
     */
    unmount() {
        const root = this.rootElement;
        this.rootElement = null;
        if (this.options.mode === 'modal' && root) {
            root.close();
            Utils.removeAfterExit(root);
        } else root?.remove();
    }

    /** The window was closed without signing in. */
    cancel() {
        this.options.onCancel?.();
        this.unmount();
    }

    /**
     * Alias for unmount
     */
    destroy() {
        this.unmount();
    }

    /**
     * Switch current view
     * @param {'login'|'register'|'reset'|'approval'} view
     * @param {Object} [params]
     */
    switchView(view, params = {}) {
        // The address typed in one view is there in the next.
        this.email = this.rootElement?.querySelector('input[type="email"]')?.value ?? this.email;
        this.currentView = view;
        if (view === 'approval') {
            this.approvalState = {
                status: params.status || 'pending',
                isNewRegistration: !!params.isNewRegistration
            };
        }
        if (typeof this.options.onViewChange === 'function') {
            this.options.onViewChange(view);
        }
        this.render();
    }

    /**
     * Main render function
     */
    render() {
        if (!this.containerElement) return;

        const isModal = this.options.mode === 'modal';
        // Another view of an open form changes only its card: the window does not come up anew.
        const wrapper = this.rootElement || this.createRoot(isModal);
        this.rootElement = wrapper;

        const card = document.createElement('div');
        card.className = 'full-page-auth-card';

        // Close button if modal
        if (isModal) {
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'full-page-auth-close-btn';
            closeBtn.setAttribute('aria-label', this.t('popup.auth.close', 'Закрыть'));
            closeBtn.innerHTML = (typeof Icons !== 'undefined' && Icons.CLOSE) ? Icons.CLOSE : '<svg data-icon="CLOSE" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5L15 15M15 5L5 15"/></svg>';
            closeBtn.addEventListener('click', () => this.cancel());
            card.appendChild(closeBtn);
        }

        // Header
        const header = this.renderHeader();
        card.appendChild(header);

        // Error banner container
        const errorBanner = document.createElement('div');
        errorBanner.className = 'full-page-auth-error-banner';
        errorBanner.id = 'fpaErrorBanner';
        errorBanner.setAttribute('role', 'alert');
        errorBanner.setAttribute('aria-live', 'assertive');
        errorBanner.setAttribute('aria-hidden', 'true');
        errorBanner.style.display = 'none';
        card.appendChild(errorBanner);

        // View Content
        const contentContainer = document.createElement('div');
        contentContainer.className = 'full-page-auth-body';

        if (this.currentView === 'login') {
            contentContainer.appendChild(this.renderLoginForm());
        } else if (this.currentView === 'register') {
            contentContainer.appendChild(this.renderRegisterForm());
        } else if (this.currentView === 'reset') {
            contentContainer.appendChild(this.renderResetForm());
        } else if (this.currentView === 'approval') {
            contentContainer.appendChild(this.renderApprovalState());
        }

        const email = contentContainer.querySelector('input[type="email"]');
        if (email && this.email) email.value = this.email;
        // What was wrong is being corrected.
        contentContainer.addEventListener('input', () => this.clearErrors());

        card.appendChild(contentContainer);
        wrapper.replaceChildren(card);
        if (!wrapper.parentNode) this.containerElement.appendChild(wrapper);

        if (isModal) {
            if (!wrapper.open) wrapper.showModal();
            // With the address known already, the next thing to fill in comes first.
            const next = this.email && [...wrapper.querySelectorAll('input')].find(input => !input.value);
            (next || wrapper.querySelector('input, .full-page-auth-body button'))?.focus();
        }
    }

    /** The box the card stands in: a window over the page, or a place in it. */
    createRoot(isModal) {
        const root = document.createElement(isModal ? 'dialog' : 'div');
        root.className = isModal ? 'modal full-page-auth-window' : 'full-page-auth-container';
        if (isModal) {
            // Esc and a press outside close it; the browser keeps Tab in it and gives the focus back.
            root.setAttribute('closedby', 'any');
            root.setAttribute('aria-labelledby', 'fullPageAuthTitle');
            root.addEventListener('close', () => { if (this.rootElement === root) this.cancel(); });
        }
        return root;
    }

    /**
     * Render common card header
     */
    renderHeader() {
        const header = document.createElement('div');
        header.className = 'full-page-auth-header';

        const logoWrapper = document.createElement('div');
        logoWrapper.className = 'full-page-auth-logo';
        
        let logoIcon = (typeof Icons !== 'undefined' && Icons.MOVIE_CLAPPER) ? Icons.MOVIE_CLAPPER : null;
        if (logoIcon) {
            logoWrapper.innerHTML = logoIcon;
        } else {
            const logoImg = document.createElement('img');
            logoImg.src = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
                ? chrome.runtime.getURL('src/shared/assets/icons/app/icon48.png')
                : '';
            logoImg.alt = this.t('popup.auth.logo_alt', 'Логотип');
            logoWrapper.appendChild(logoImg);
        }
        header.appendChild(logoWrapper);

        const title = document.createElement('h2');
        title.className = 'full-page-auth-title';
        title.id = 'fullPageAuthTitle';
        title.textContent = this.options.title || this.t('popup.header.title', 'Сеанс');
        header.appendChild(title);

        // The waiting view has a heading of its own.
        if (this.currentView !== 'approval') {
            const subtitle = document.createElement('p');
            subtitle.className = 'full-page-auth-subtitle';
            subtitle.textContent = this.currentView === 'reset'
                ? this.t('popup.password_reset.title')
                : this.options.subtitle || (this.currentView === 'login'
                    ? this.t('popup.auth.login_btn', 'Войти в аккаунт')
                    : this.t('popup.auth.create_account', 'Создать новый аккаунт'));
            header.appendChild(subtitle);
        }

        return header;
    }

    /**
     * Render Login Form
     */
    renderLoginForm() {
        const frag = document.createDocumentFragment();

        // Google Login Button
        const googleBtn = document.createElement('button');
        googleBtn.type = 'button';
        googleBtn.className = 'full-page-auth-google-btn';
        googleBtn.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            <span>${this.t('popup.auth.google_btn', 'Продолжить с Google')}</span>
        `;
        googleBtn.addEventListener('click', () => this.handleGoogleLogin(googleBtn));
        frag.appendChild(googleBtn);

        // Divider
        const divider = document.createElement('div');
        divider.className = 'full-page-auth-divider';
        divider.innerHTML = `<span class="full-page-auth-divider-text">${this.t('popup.auth.or', 'или')}</span>`;
        frag.appendChild(divider);

        // Form
        const form = document.createElement('form');
        form.className = 'full-page-auth-form';
        form.noValidate = true;

        // Email Group
        const emailGroup = document.createElement('div');
        emailGroup.className = 'full-page-auth-form-group';
        emailGroup.innerHTML = `
            <label class="full-page-auth-label" for="fpaLoginEmail">${this.t('popup.auth.email_label', 'Электронная почта')}</label>
            <div class="full-page-auth-input-wrapper">
                <input type="email" id="fpaLoginEmail" class="full-page-auth-input" placeholder="${this.t('popup.auth.email_placeholder', 'Ваш email')}" required autocomplete="email" aria-invalid="false" aria-describedby="fpaLoginEmailError">
            </div>
            <div class="full-page-auth-field-error" id="fpaLoginEmailError" role="alert" aria-live="polite" style="display:none;"></div>
        `;
        form.appendChild(emailGroup);

        // Password Group
        const passGroup = document.createElement('div');
        passGroup.className = 'full-page-auth-form-group';
        passGroup.innerHTML = `
            <label class="full-page-auth-label" for="fpaLoginPassword">${this.t('popup.auth.password_label', 'Пароль')}</label>
            <div class="full-page-auth-input-wrapper">
                <input type="password" id="fpaLoginPassword" class="full-page-auth-input has-toggle" placeholder="${this.t('popup.auth.password_placeholder', 'Ваш пароль')}" required autocomplete="current-password" aria-invalid="false" aria-describedby="fpaLoginPassError">
                <button type="button" class="full-page-auth-password-toggle" aria-label="${this.t('popup.auth.password_show', 'Показать пароль')}">
                    ${(typeof Icons !== 'undefined' && Icons.EYE) ? Icons.EYE : '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>'}
                </button>
            </div>
            <div class="full-page-auth-field-error" id="fpaLoginPassError" role="alert" aria-live="polite" style="display:none;"></div>
            <button type="button" class="full-page-auth-switch-link full-page-auth-forgot" id="fpaForgotBtn">${this.t('popup.auth.forgot_password')}</button>
        `;
        passGroup.querySelector('#fpaForgotBtn').addEventListener('click', () => this.switchView('reset'));
        
        // Password toggle listener
        const toggleBtn = passGroup.querySelector('.full-page-auth-password-toggle');
        const passInput = passGroup.querySelector('#fpaLoginPassword');
        toggleBtn.setAttribute('aria-label', this.t('popup.auth.password_show', 'Показать пароль'));
        toggleBtn.addEventListener('click', () => {
            const isPass = passInput.type === 'password';
            passInput.type = isPass ? 'text' : 'password';
            toggleBtn.setAttribute('aria-label', isPass
                ? this.t('popup.auth.password_hide', 'Скрыть пароль')
                : this.t('popup.auth.password_show', 'Показать пароль'));
            toggleBtn.innerHTML = isPass
                ? ((typeof Icons !== 'undefined' && Icons.EYE_OFF) ? Icons.EYE_OFF : '<svg data-icon="EYE_OFF" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 8C4 11.6 6.8 13 10 13C13.2 13 16 11.6 18 8M10 13V16M5.2 11.8L3.6 14.4M14.8 11.8L16.4 14.4"/></svg>')
                : ((typeof Icons !== 'undefined' && Icons.EYE) ? Icons.EYE : '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>');
        });
        form.appendChild(passGroup);

        // Submit Button
        const submitBtn = document.createElement('button');
        submitBtn.type = 'submit';
        submitBtn.className = 'full-page-auth-submit-btn';
        submitBtn.id = 'fpaLoginSubmitBtn';
        submitBtn.innerHTML = `<span class="fpa-btn-text">${this.t('popup.auth.login_btn', 'Войти')}</span>`;
        form.appendChild(submitBtn);

        form.addEventListener('submit', (e) => this.handleEmailLogin(e, form, submitBtn));
        frag.appendChild(form);

        // Footer / Switch to Register
        const footer = document.createElement('div');
        footer.className = 'full-page-auth-footer';
        footer.innerHTML = `
            <span>${this.t('popup.auth.no_account', 'Нет аккаунта?')}</span>
            <button type="button" class="full-page-auth-switch-link" id="fpaGoToRegisterBtn">${this.t('popup.auth.register_btn', 'Регистрация')}</button>
        `;
        footer.querySelector('#fpaGoToRegisterBtn').addEventListener('click', () => {
            this.switchView('register');
        });
        frag.appendChild(footer);

        return frag;
    }

    /**
     * Render Register Form
     */
    renderRegisterForm() {
        const frag = document.createDocumentFragment();

        // Google Register Button
        const googleBtn = document.createElement('button');
        googleBtn.type = 'button';
        googleBtn.className = 'full-page-auth-google-btn';
        googleBtn.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            <span>${this.t('popup.auth.google_btn', 'Продолжить с Google')}</span>
        `;
        googleBtn.addEventListener('click', () => this.handleGoogleLogin(googleBtn));
        frag.appendChild(googleBtn);

        // Divider
        const divider = document.createElement('div');
        divider.className = 'full-page-auth-divider';
        divider.innerHTML = `<span class="full-page-auth-divider-text">${this.t('popup.auth.or', 'или')}</span>`;
        frag.appendChild(divider);

        // Form
        const form = document.createElement('form');
        form.className = 'full-page-auth-form';
        form.noValidate = true;

        // Names Row (2-columns)
        const nameRow = document.createElement('div');
        nameRow.className = 'full-page-auth-row-2';
        nameRow.innerHTML = `
            <div class="full-page-auth-form-group">
                <label class="full-page-auth-label" for="fpaRegFirstName">${this.t('popup.auth.first_name_label', 'Имя')}</label>
                <div class="full-page-auth-input-wrapper">
                    <input type="text" id="fpaRegFirstName" class="full-page-auth-input" placeholder="${this.t('popup.auth.first_name_placeholder', 'Ваше имя')}" required autocomplete="given-name" aria-invalid="false" aria-describedby="fpaRegFirstNameError">
                </div>
                <div class="full-page-auth-field-error" id="fpaRegFirstNameError" role="alert" aria-live="polite" style="display:none;"></div>
            </div>
            <div class="full-page-auth-form-group">
                <label class="full-page-auth-label" for="fpaRegLastName">${this.t('popup.auth.last_name_label', 'Фамилия')}</label>
                <div class="full-page-auth-input-wrapper">
                    <input type="text" id="fpaRegLastName" class="full-page-auth-input" placeholder="${this.t('popup.auth.last_name_placeholder', 'Ваша фамилия')}" required autocomplete="family-name" aria-invalid="false" aria-describedby="fpaRegLastNameError">
                </div>
                <div class="full-page-auth-field-error" id="fpaRegLastNameError" role="alert" aria-live="polite" style="display:none;"></div>
            </div>
        `;
        form.appendChild(nameRow);

        // Email Group
        const emailGroup = document.createElement('div');
        emailGroup.className = 'full-page-auth-form-group';
        emailGroup.innerHTML = `
            <label class="full-page-auth-label" for="fpaRegEmail">${this.t('popup.auth.email_label', 'Электронная почта')}</label>
            <div class="full-page-auth-input-wrapper">
                <input type="email" id="fpaRegEmail" class="full-page-auth-input" placeholder="${this.t('popup.auth.email_placeholder', 'Ваш email')}" required autocomplete="email" aria-invalid="false" aria-describedby="fpaRegEmailError">
            </div>
            <div class="full-page-auth-field-error" id="fpaRegEmailError" role="alert" aria-live="polite" style="display:none;"></div>
        `;
        form.appendChild(emailGroup);

        // Password Group
        const passGroup = document.createElement('div');
        passGroup.className = 'full-page-auth-form-group';
        passGroup.innerHTML = `
            <label class="full-page-auth-label" for="fpaRegPassword">${this.t('popup.auth.password_label', 'Пароль')}</label>
            <div class="full-page-auth-input-wrapper">
                <input type="password" id="fpaRegPassword" class="full-page-auth-input has-toggle" placeholder="${this.t('popup.auth.password_placeholder', 'Придумайте пароль')}" required autocomplete="new-password" aria-invalid="false" aria-describedby="fpaRegPassError">
                <button type="button" class="full-page-auth-password-toggle" aria-label="${this.t('popup.auth.password_show', 'Показать пароль')}">
                    ${(typeof Icons !== 'undefined' && Icons.EYE) ? Icons.EYE : '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>'}
                </button>
            </div>
            <div class="full-page-auth-field-error" id="fpaRegPassError" role="alert" aria-live="polite" style="display:none;"></div>
        `;
        const toggleBtn1 = passGroup.querySelector('.full-page-auth-password-toggle');
        const passInput1 = passGroup.querySelector('#fpaRegPassword');
        toggleBtn1.setAttribute('aria-label', this.t('popup.auth.password_show', 'Показать пароль'));
        toggleBtn1.addEventListener('click', () => {
            const isPass = passInput1.type === 'password';
            passInput1.type = isPass ? 'text' : 'password';
            toggleBtn1.setAttribute('aria-label', isPass
                ? this.t('popup.auth.password_hide', 'Скрыть пароль')
                : this.t('popup.auth.password_show', 'Показать пароль'));
            toggleBtn1.innerHTML = isPass
                ? ((typeof Icons !== 'undefined' && Icons.EYE_OFF) ? Icons.EYE_OFF : '<svg data-icon="EYE_OFF" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 8C4 11.6 6.8 13 10 13C13.2 13 16 11.6 18 8M10 13V16M5.2 11.8L3.6 14.4M14.8 11.8L16.4 14.4"/></svg>')
                : ((typeof Icons !== 'undefined' && Icons.EYE) ? Icons.EYE : '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>');
        });
        form.appendChild(passGroup);

        // Confirm Password Group
        const confirmPassGroup = document.createElement('div');
        confirmPassGroup.className = 'full-page-auth-form-group';
        confirmPassGroup.innerHTML = `
            <label class="full-page-auth-label" for="fpaRegConfirmPassword">${this.t('popup.auth.confirm_password_label', 'Повторите пароль')}</label>
            <div class="full-page-auth-input-wrapper">
                <input type="password" id="fpaRegConfirmPassword" class="full-page-auth-input has-toggle" placeholder="${this.t('popup.auth.confirm_password_placeholder', 'Повторите пароль')}" required autocomplete="new-password" aria-invalid="false" aria-describedby="fpaRegConfirmPassError">
                <button type="button" class="full-page-auth-password-toggle" aria-label="${this.t('popup.auth.password_show', 'Показать пароль')}">
                    ${(typeof Icons !== 'undefined' && Icons.EYE) ? Icons.EYE : '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>'}
                </button>
            </div>
            <div class="full-page-auth-field-error" id="fpaRegConfirmPassError" role="alert" aria-live="polite" style="display:none;"></div>
        `;
        const toggleBtn2 = confirmPassGroup.querySelector('.full-page-auth-password-toggle');
        const passInput2 = confirmPassGroup.querySelector('#fpaRegConfirmPassword');
        toggleBtn2.setAttribute('aria-label', this.t('popup.auth.password_show', 'Показать пароль'));
        toggleBtn2.addEventListener('click', () => {
            const isPass = passInput2.type === 'password';
            passInput2.type = isPass ? 'text' : 'password';
            toggleBtn2.setAttribute('aria-label', isPass
                ? this.t('popup.auth.password_hide', 'Скрыть пароль')
                : this.t('popup.auth.password_show', 'Показать пароль'));
            toggleBtn2.innerHTML = isPass
                ? ((typeof Icons !== 'undefined' && Icons.EYE_OFF) ? Icons.EYE_OFF : '<svg data-icon="EYE_OFF" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 8C4 11.6 6.8 13 10 13C13.2 13 16 11.6 18 8M10 13V16M5.2 11.8L3.6 14.4M14.8 11.8L16.4 14.4"/></svg>')
                : ((typeof Icons !== 'undefined' && Icons.EYE) ? Icons.EYE : '<svg data-icon="EYE" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2 10C3.8 6.6 6.6 5 10 5C13.4 5 16.2 6.6 18 10C16.2 13.4 13.4 15 10 15C6.6 15 3.8 13.4 2 10Z"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 7.5A2.5 2.5 0 1 0 10 12.5A2.5 2.5 0 1 0 10 7.5Z"/></svg>');
        });
        form.appendChild(confirmPassGroup);

        // Submit Button
        const submitBtn = document.createElement('button');
        submitBtn.type = 'submit';
        submitBtn.className = 'full-page-auth-submit-btn';
        submitBtn.id = 'fpaRegisterSubmitBtn';
        submitBtn.innerHTML = `<span class="fpa-btn-text">${this.t('popup.auth.create_account', 'Зарегистрироваться')}</span>`;
        form.appendChild(submitBtn);

        form.addEventListener('submit', (e) => this.handleRegister(e, form, submitBtn));
        frag.appendChild(form);

        // Footer / Switch to Login
        const footer = document.createElement('div');
        footer.className = 'full-page-auth-footer';
        footer.innerHTML = `
            <span>${this.t('popup.auth.have_account', 'Уже есть аккаунт?')}</span>
            <button type="button" class="full-page-auth-switch-link" id="fpaGoToLoginBtn">${this.t('popup.auth.login_btn', 'Войти')}</button>
        `;
        footer.querySelector('#fpaGoToLoginBtn').addEventListener('click', () => {
            this.switchView('login');
        });
        frag.appendChild(footer);

        return frag;
    }

    /** A link for a new password, sent to the address of the account. */
    renderResetForm() {
        const frag = document.createDocumentFragment();

        const form = document.createElement('form');
        form.className = 'full-page-auth-form';
        form.noValidate = true;
        form.innerHTML = `
            <p class="full-page-auth-help">${this.t('popup.password_reset.help')}</p>
            <div class="full-page-auth-form-group">
                <label class="full-page-auth-label" for="fpaResetEmail">${this.t('popup.password_reset.email_label')}</label>
                <div class="full-page-auth-input-wrapper">
                    <input type="email" id="fpaResetEmail" class="full-page-auth-input" placeholder="${this.t('popup.password_reset.email_placeholder')}" required autocomplete="email" aria-invalid="false" aria-describedby="fpaResetEmailError">
                </div>
                <div class="full-page-auth-field-error" id="fpaResetEmailError" role="alert" aria-live="polite" style="display:none;"></div>
            </div>
            <button type="submit" class="full-page-auth-submit-btn" id="fpaResetSubmitBtn"><span>${this.t('popup.password_reset.request')}</span></button>
        `;
        form.addEventListener('submit', event => this.handleReset(event, form));
        frag.appendChild(form);

        const footer = document.createElement('div');
        footer.className = 'full-page-auth-footer';
        footer.innerHTML = `<button type="button" class="full-page-auth-switch-link">${this.t('popup.approval.back_to_login')}</button>`;
        footer.querySelector('button').addEventListener('click', () => this.switchView('login'));
        frag.appendChild(footer);

        return frag;
    }

    /**
     * Render Approval Gate Status Screen
     */
    renderApprovalState() {
        const { status, isNewRegistration } = this.approvalState;
        const container = document.createElement('div');
        container.className = 'full-page-auth-approval-card';

        // Icon
        const iconWrapper = document.createElement('div');
        iconWrapper.className = `full-page-auth-approval-icon status-${status}`;
        if (status === 'pending') {
            iconWrapper.innerHTML = (typeof Icons !== 'undefined' && Icons.CLOCK) ? Icons.CLOCK : '<svg data-icon="CLOCK" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 3A7 7 0 1 0 10 17A7 7 0 1 0 10 3Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6V10L12.6 12"/></svg>';
        } else {
            iconWrapper.innerHTML = (typeof Icons !== 'undefined' && Icons.SHIELD_ALERT) ? Icons.SHIELD_ALERT : '<svg data-icon="SHIELD_ALERT" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 2.4C11.8 3.7 13.8 4.4 16 4.5V9.6C16 13.2 13.8 15.9 10 17.6C6.2 15.9 4 13.2 4 9.6V4.5C6.2 4.4 8.2 3.7 10 2.4Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6.6V9.6"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M10 11.55A1.25 1.25 0 1 0 10 14.05A1.25 1.25 0 1 0 10 11.55Z"/></svg>';
        }
        container.appendChild(iconWrapper);

        // Title
        const titleEl = document.createElement('h3');
        titleEl.className = 'full-page-auth-approval-title';
        if (status === 'pending') {
            titleEl.textContent = isNewRegistration
                ? this.t('popup.approval.pending_registered_title', 'Заявка на рассмотрении')
                : this.t('popup.approval.pending_login_title', 'Аккаунт ожидает подтверждения');
        } else {
            titleEl.textContent = this.t('popup.approval.rejected_title', 'Доступ ограничен');
        }
        container.appendChild(titleEl);

        // Message
        const msgEl = document.createElement('p');
        msgEl.className = 'full-page-auth-approval-msg';
        if (status === 'pending') {
            msgEl.textContent = isNewRegistration
                ? this.t('popup.approval.pending_registered_msg', 'Аккаунт создан. Как только администратор его одобрит, откроется всё расширение.')
                : this.t('popup.approval.pending_login_msg', 'Ваша регистрация находится на рассмотрении у администратора. Доступ будет открыт сразу после проверки.');
        } else {
            msgEl.textContent = this.t('popup.approval.rejected_msg', 'Ваша регистрация была отклонена администратором.');
        }
        container.appendChild(msgEl);

        // Action Button: Back to Login
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'full-page-auth-submit-btn';
        backBtn.textContent = this.t('popup.approval.back_to_login', 'Вернуться ко входу');
        backBtn.addEventListener('click', () => {
            this.switchView('login');
        });
        container.appendChild(backBtn);

        return container;
    }

    /**
     * Show general error banner
     * @param {string} message
     */
    showError(message) {
        const banner = this.rootElement ? this.rootElement.querySelector('#fpaErrorBanner') : null;
        if (banner) {
            banner.textContent = message;
            banner.style.display = 'flex';
            banner.setAttribute('aria-hidden', 'false');
        }
        if (typeof this.options.onError === 'function') {
            this.options.onError(new Error(message));
        }
    }

    /** What to say about a failed sign-in; empty when the person closed the Google window themselves. */
    getSafeAuthErrorMessage(error, fallbackKey) {
        const key = Utils.signInErrorKey(error, fallbackKey);
        return key ? this.t(key, 'Не удалось выполнить операцию. Попробуйте ещё раз.') : '';
    }

    /**
     * Clear error banner and field errors
     */
    clearErrors() {
        const banner = this.rootElement ? this.rootElement.querySelector('#fpaErrorBanner') : null;
        if (banner) {
            banner.textContent = '';
            banner.style.display = 'none';
            banner.setAttribute('aria-hidden', 'true');
        }
        if (this.rootElement) {
            const inputs = this.rootElement.querySelectorAll('.full-page-auth-input');
            inputs.forEach(i => {
                i.classList.remove('error');
                i.setAttribute('aria-invalid', 'false');
            });
            const fieldErrors = this.rootElement.querySelectorAll('.full-page-auth-field-error');
            fieldErrors.forEach(fe => {
                fe.textContent = '';
                fe.style.display = 'none';
            });
        }
    }

    /**
     * Show error on a specific field
     * @param {HTMLElement} inputEl
     * @param {HTMLElement} errorEl
     * @param {string} message
     */
    showFieldError(inputEl, errorEl, message) {
        if (inputEl) {
            inputEl.classList.add('error');
            inputEl.setAttribute('aria-invalid', 'true');
            if (errorEl?.id) inputEl.setAttribute('aria-describedby', errorEl.id);
        }
        if (errorEl) {
            errorEl.textContent = message;
            errorEl.style.display = 'block';
        }
        inputEl?.focus();
    }

    /**
     * Toggle button loading state
     * @param {HTMLButtonElement} btn
     * @param {boolean} isLoading
     * @param {string} [loadingTextKey]
     */
    setButtonLoading(btn, isLoading, loadingTextKey = '') {
        if (!btn) return;
        btn.disabled = isLoading;
        if (isLoading) {
            const text = loadingTextKey ? this.t(loadingTextKey, 'Загрузка…') : 'Загрузка…';
            btn.innerHTML = `<span class="full-page-auth-spinner"></span> <span>${text}</span>`;
        } else {
            const defaultText = {
                login: this.t('popup.auth.login_btn', 'Войти'),
                register: this.t('popup.auth.create_account', 'Зарегистрироваться'),
                reset: this.t('popup.password_reset.request')
            }[this.currentView];
            btn.innerHTML = `<span>${defaultText}</span>`;
        }
    }

    /**
     * Validate email format
     * @param {string} email
     * @returns {boolean}
     */
    isValidEmail(email) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    }

    /**
     * Handle email & password login
     */
    async handleEmailLogin(e, form, submitBtn) {
        e.preventDefault();
        this.clearErrors();

        const emailInput = form.querySelector('#fpaLoginEmail');
        const passInput = form.querySelector('#fpaLoginPassword');
        const emailError = form.querySelector('#fpaLoginEmailError');
        const passError = form.querySelector('#fpaLoginPassError');

        const email = emailInput ? emailInput.value.trim() : '';
        const password = passInput ? passInput.value : '';

        if (!email) {
            this.showFieldError(emailInput, emailError, this.t('popup.auth.email_required', 'Введите email'));
            return;
        }

        if (!this.isValidEmail(email)) {
            this.showFieldError(emailInput, emailError, this.t('popup.auth.email_invalid', 'Введите корректный email'));
            return;
        }

        if (!password) {
            this.showFieldError(passInput, passError, this.t('popup.auth.password_required', 'Введите пароль'));
            return;
        }

        this.setButtonLoading(submitBtn, true, 'popup.auth.loading_login');
        await this.enter(() => firebaseManager.signInWithEmail(email, password));
        this.setButtonLoading(submitBtn, false);
    }

    /** Sends the link and says so in place of the form. */
    async handleReset(event, form) {
        event.preventDefault();
        this.clearErrors();
        const input = form.querySelector('#fpaResetEmail');
        const email = input.value.trim();
        if (!this.isValidEmail(email)) {
            this.showFieldError(input, form.querySelector('#fpaResetEmailError'), this.t(email ? 'popup.auth.email_invalid' : 'popup.auth.email_required'));
            return;
        }

        const button = form.querySelector('#fpaResetSubmitBtn');
        this.setButtonLoading(button, true, 'popup.password_reset.sending');
        let failure = null;
        try {
            await firebaseManager.sendPasswordResetEmail(email);
        } catch (error) {
            // An address without an account gets the same answer as the others.
            if (error?.code !== 'auth/user-not-found') failure = error;
        }
        if (!form.isConnected) return;
        if (failure) {
            console.error('[FullPageAuth] Password reset failed:', failure);
            this.setButtonLoading(button, false);
            this.showError(this.t(Utils.signInErrorKey(failure, 'popup.password_reset.error')));
            return;
        }

        this.email = email;
        const sent = document.createElement('p');
        sent.className = 'full-page-auth-help';
        sent.setAttribute('role', 'status');
        sent.textContent = this.t('popup.password_reset.success');
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'full-page-auth-submit-btn';
        back.textContent = this.t('popup.approval.back_to_login');
        back.addEventListener('click', () => this.switchView('login'));
        form.parentElement.replaceChildren(sent, back);
        back.focus();
    }

    /**
     * Handle Google Sign-In
     */
    async handleGoogleLogin(btn) {
        this.clearErrors();
        const label = btn?.querySelector('span');
        const text = label?.textContent;
        if (btn) btn.disabled = true;
        if (label) label.textContent = this.t('popup.auth.loading_google', 'Вход через Google…');
        await this.enter(() => firebaseManager.signInWithGoogle());
        if (btn) btn.disabled = false;
        if (label) label.textContent = text;
    }

    /**
     * Signs an account in and lets it through: its profile (created for a newcomer), the administrator's
     * approval, then the page goes on. Until this ends the header leaves the account to this window.
     * @param {() => Promise<Object>} signIn - resolves with the Firebase user
     * @param {{isNewRegistration?: boolean, failed?: string}} [options] - failed: the text key of an unknown error
     */
    async enter(signIn, { isNewRegistration = false, failed } = {}) {
        this.isLoading = true;
        try {
            const user = await signIn();
            const { profile, created } = await firebaseManager.getUserService().ensureUserProfile(user);
            if (['pending', 'rejected'].includes(profile.approvalStatus)) {
                await this.handleApprovalBlocked(profile.approvalStatus, isNewRegistration || created);
            } else {
                this.options.onAuthSuccess?.(user, profile);
            }
        } catch (error) {
            console.error('[FullPageAuth] Sign-in failed:', error);
            await this.leave();
            const message = this.getSafeAuthErrorMessage(error, failed);
            if (message) this.showError(message);
        } finally {
            this.isLoading = false;
        }
    }

    /**
     * Handle email registration
     */
    async handleRegister(e, form, submitBtn) {
        e.preventDefault();
        this.clearErrors();

        const firstNameInput = form.querySelector('#fpaRegFirstName');
        const lastNameInput = form.querySelector('#fpaRegLastName');
        const emailInput = form.querySelector('#fpaRegEmail');
        const passInput = form.querySelector('#fpaRegPassword');
        const confirmPassInput = form.querySelector('#fpaRegConfirmPassword');

        const firstNameError = form.querySelector('#fpaRegFirstNameError');
        const lastNameError = form.querySelector('#fpaRegLastNameError');
        const emailError = form.querySelector('#fpaRegEmailError');
        const passError = form.querySelector('#fpaRegPassError');
        const confirmPassError = form.querySelector('#fpaRegConfirmPassError');

        const firstName = firstNameInput ? firstNameInput.value.trim() : '';
        const lastName = lastNameInput ? lastNameInput.value.trim() : '';
        const email = emailInput ? emailInput.value.trim() : '';
        const password = passInput ? passInput.value : '';
        const confirmPassword = confirmPassInput ? confirmPassInput.value : '';

        if (!firstName) {
            this.showFieldError(firstNameInput, firstNameError, this.t('popup.auth.first_name_required', 'Введите имя'));
            return;
        }

        if (!lastName) {
            this.showFieldError(lastNameInput, lastNameError, this.t('popup.auth.last_name_required', 'Введите фамилию'));
            return;
        }

        if (!email) {
            this.showFieldError(emailInput, emailError, this.t('popup.auth.email_required', 'Введите email'));
            return;
        }

        if (!this.isValidEmail(email)) {
            this.showFieldError(emailInput, emailError, this.t('popup.auth.email_invalid', 'Введите корректный email'));
            return;
        }

        if (!password) {
            this.showFieldError(passInput, passError, this.t('popup.auth.password_required', 'Придумайте пароль'));
            return;
        }

        if (password.length < 6) {
            this.showFieldError(passInput, passError, this.t('popup.auth.password_min_length', 'Пароль должен быть не менее 6 символов'));
            return;
        }

        if (!confirmPassword) {
            this.showFieldError(confirmPassInput, confirmPassError, this.t('popup.auth.confirm_password_required', 'Повторите пароль'));
            return;
        }

        if (password !== confirmPassword) {
            this.showFieldError(confirmPassInput, confirmPassError, this.t('popup.auth.passwords_dont_match', 'Пароли не совпадают'));
            return;
        }

        this.setButtonLoading(submitBtn, true, 'popup.auth.loading_register');
        await this.enter(async () => {
            const user = await firebaseManager.createUserWithEmail(email, password);
            await firebaseManager.getUserService().createOrUpdateUserProfile(user.uid, {
                displayName: `${firstName} ${lastName}`,
                firstName,
                lastName,
                photoURL: user.photoURL || null,
                email: user.email,
                createdAt: user.metadata?.creationTime || new Date().toISOString()
            });
            return user;
        }, { isNewRegistration: true, failed: 'popup.auth.registration_error' });
        this.setButtonLoading(submitBtn, false);
    }

    /**
     * Handle gated sign out when user is pending or rejected
     * @param {'pending'|'rejected'} status
     * @param {boolean} isNewRegistration
     */
    async handleApprovalBlocked(status, isNewRegistration = false) {
        await this.leave();
        // Closed meanwhile: there is no window to say it in.
        if (this.rootElement) this.switchView('approval', { status, isNewRegistration });
    }

    /** Ends a session that this window has opened and could not let through. */
    async leave() {
        try {
            if (!firebaseManager.getCurrentUser()) return;
            if (typeof AuthManager !== 'undefined') await AuthManager.clearAuthData();
            await firebaseManager.signOut();
        } catch (error) {
            console.error('[FullPageAuth] Could not end the session:', error);
        }
    }
}

// Export for ES modules and global browser scope
if (typeof module !== 'undefined' && module.exports) {
    module.exports = FullPageAuth;
} else if (typeof window !== 'undefined') {
    window.FullPageAuth = FullPageAuth;
} else {
    self.FullPageAuth = FullPageAuth;
}
