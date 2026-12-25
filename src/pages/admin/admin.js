/**
 * Admin Panel Manager
 * Handles admin interface for user management
 */
class AdminPanelManager {
    constructor() {
        this.adminService = null;
        this.cacheService = null;
        this.currentUser = null;
        this.isAdmin = false;
        this.users = [];
        this.usersReadAt = 0; // when the list was read from the database, 0 before the first one
        this.usersRequest = null;
        // Set while a deletion is being confirmed or runs, so a second click waits.
        this.userToDelete = null;
        this.bulkDeleteInFlight = false;
        
        // «Оценки каталога»: every loaded rating, the ones the filters keep, and the current page
        this.ratings = [];
        this.ratingsMap = new Map(); // movieId -> [ratings]
        this.usersMap = new Map();
        this.filteredRatings = [];
        this.displayedRatings = [];

        // Selected ratings, by rating document id
        this.selectedRatings = new Set();
        
        // Pagination state for users
        this.userPagination = {
            currentPage: 1,
            itemsPerPage: 20
        };
        this.userSearchTerm = '';
        this.userStatusFilter = 'all';
        this.userSearchTimeout = null;
        this.filteredUsers = [];
        this.displayedUsers = [];
        this.pendingUsers = [];
        this.selectedApprovalIds = new Set();
        this.firestoreUsage = null;
        this.firestoreUsageRequest = null;
        this.providerKeys = [];
        this.providerKeysRequest = null;
        this.providerKeyActionRequest = null;
        this.providerKeyModalTrigger = null;
        this.commentReactionConfig = null;
        this.commentReactionConfigRequest = null;
        this.commentReactionSavePending = false;
        this.commentReactionAssetPreviewUrl = null;
        this.commentReactionAssetFile = null;
        
        // Pagination state for movies
        this.pagination = {
            currentPage: 1,
            itemsPerPage: 20,
        };

        // Filters
        this.ratingsFilters = {
            movieTitle: '',
            userId: '',
            ratingStatus: 'all' // 'all', 'commented', 'reviewed', 'plain'
        };
        
        // Online status
        this.isOnline = navigator.onLine;
        window.addEventListener('online', () => this.updateOnlineStatus(true));
        window.addEventListener('offline', () => this.updateOnlineStatus(false));
        
        this.init();
    }

    async init() {
        console.time('[Admin Perf] Total Init');
        console.time('[Admin Perf] 1. Navigation & Firebase Wait');
        try {
            // Initialize navigation
            window.adminNav = new Navigation('admin');

            // Wait for Firebase to be ready
            await this.waitForFirebase();
            console.timeEnd('[Admin Perf] 1. Navigation & Firebase Wait');

            // Check if user is admin
            console.time('[Admin Perf] 2. Check Admin Access');
            const isAdmin = await this.checkAdminAccess();
            console.timeEnd('[Admin Perf] 2. Check Admin Access');
            this.setAdminAccessState(isAdmin);
            
            if (!isAdmin && this.adminCheckFailed) {
                this.showAccessError('Не удалось проверить права администратора: Firebase не ответил. Проверьте соединение и повторите.', { retry: true });
                return;
            }
            if (!isAdmin) {
                this.showAccessError('Доступ запрещён. Для просмотра этой страницы требуются права администратора.');
                if (window.adminNav && typeof window.adminNav.showAuthModal === 'function') {
                    window.adminNav.showAuthModal('login');
                }
                return;
            }

            console.time('[Admin Perf] 3. Services Init');
            // Initialize services
            this.adminService = new AdminService(firebaseManager);
            this.cacheService = new AdminRatingsCacheService(firebaseManager);
            void this.cacheService.hydrate();
            console.timeEnd('[Admin Perf] 3. Services Init');

            // Update offline indicator
            this.updateOnlineIndicator();

            console.time('[Admin Perf] 4. UI & Event Setup');
            // Initialize Reports & TMDB Fallbacks / Manual Mapping before data loads
            this.initReports();
            this.initTmdbFallbacks();

            // Bind controls before network work so the shell never becomes inert
            this.setupEventListeners();
            console.timeEnd('[Admin Perf] 4. UI & Event Setup');

            // The shell opens at once; each section loads its own data the first time it is shown
            // (AdminWorkspace.js), so no section waits for another one.
            this.hideLoading();
            this.initWorkspace();
            console.timeEnd('[Admin Perf] Total Init');
        } catch (error) {
            console.error('Error initializing admin panel:', error);
            this.showAccessError('Не удалось открыть админ-панель. Повторите попытку.');
            console.timeEnd('[Admin Perf] Total Init');
        }
    }

    async waitForFirebase() {
        console.log('[Admin Panel] Waiting for Firebase initialization...');
        
        return new Promise((resolve) => {
            let attempts = 0;
            const maxAttempts = 50;
            
            const checkInterval = setInterval(() => {
                attempts++;
                
                if (typeof firebaseManager !== 'undefined' && firebaseManager.isInitialized) {
                    console.log('[Admin Panel] Firebase Manager initialized');
                    clearInterval(checkInterval);
                    
                    // Now wait for auth to be ready
                    if (firebaseManager.waitForAuthReady) {
                        console.log('[Admin Panel] Waiting for auth ready...');
                        firebaseManager.waitForAuthReady().then(() => {
                            console.log('[Admin Panel] Auth is ready');
                            resolve();
                        }, resolve);
                    } else {
                        // Fallback: wait a bit for auth to initialize
                        setTimeout(() => {
                            console.log('[Admin Panel] Auth ready (fallback)');
                            resolve();
                        }, 500);
                    }
                } else if (attempts >= maxAttempts) {
                    console.error('[Admin Panel] Firebase initialization timeout');
                    clearInterval(checkInterval);
                    resolve(); // Resolve anyway to show error message
                }
            }, 100);
        });
    }

    async checkAdminAccess() {
        this.adminCheckFailed = false;
        try {
            console.time('[Admin Perf] checkAdminAccess - getUserManager');
            this.currentUser = firebaseManager.getCurrentUser();
            console.log('[Admin Panel] Checking admin access for user:', this.currentUser?.email);
            
            if (!this.currentUser) {
                console.log('[Admin Panel] No current user found');
                return false;
            }

            const userService = firebaseManager.getUserService();
            if (!userService) {
                console.error('[Admin Panel] UserService not available');
                return false;
            }
            console.timeEnd('[Admin Perf] checkAdminAccess - getUserManager');

            console.time('[Admin Perf] checkAdminAccess - Firestore get');
            console.log('[Admin Panel] Attempting to fetch user profile from Firestore...');
            
            // Try fetching from server first, then cache if offline
            let userProfile;
            try {
                // A read that never settles would keep the loader forever; give up after 15 s.
                userProfile = await this.withTimeout(
                    userService.getUserProfile(this.currentUser.uid, { throwOnError: true }),
                    15000
                );
            } catch (err) {
                console.warn('[Admin Panel] Firestore fetch error (possibly offline), trying again or ignoring:', err);
                throw err;
            }
            
            console.timeEnd('[Admin Perf] checkAdminAccess - Firestore get');
            
            console.log('[Admin Panel] User profile loaded:', {
                userId: this.currentUser.uid,
                email: userProfile?.email,
                isAdmin: userProfile?.isAdmin
            });
            
            if (!userProfile) {
                console.error('[Admin Panel] User profile not found in Firestore');
                return false;
            }

            const hasAdminAccess = userProfile.isAdmin === true;
            console.log('[Admin Panel] Admin access result:', hasAdminAccess);
            
            return hasAdminAccess;
        } catch (error) {
            console.error('[Admin Panel] Error checking admin access:', error);
            // Not a refusal: the check itself failed, so the page offers to retry.
            this.adminCheckFailed = true;
            return false;
        }
    }

    /**
     * «Пользователи»: every account. What this browser keeps is shown at once, then the database's answer. The search,
     * the tabs and the pages run over the whole list; the ratings and the messages take the names from it.
     * @returns {Promise<boolean>} whether the database answered
     */
    loadUsers() {
        this.usersRequest ??= this.readUsers().finally(() => { this.usersRequest = null; });
        return this.usersRequest;
    }

    async readUsers() {
        if (!this.users.length) this.renderUsersSkeleton();
        await this.cacheService.hydrate();
        const kept = this.cacheService.getCachedUsers();
        if (!this.users.length && kept?.length) this.setUsers(kept, this.cacheService.usersReadAt());
        try {
            const users = await this.adminService.getUsers();
            // The counters are not part of an account: the known ones stay until they are asked for again.
            for (const user of users) {
                const { ratingsCount, collectionCount, countedAt } = this.usersMap.get(user.id) || {};
                Object.assign(user, { ratingsCount, collectionCount, countedAt });
            }
            this.setUsers(users, Date.now());
            this.setPendingUsers(users.filter(user => user.approvalStatus === 'pending'));
            return true;
        } catch (error) {
            console.error('Error loading users:', error);
            if (!this.users.length) this.renderUsersError();
            return false;
        }
    }

    /** «Пользователи» opened or refreshed by hand: only then a failure is worth a notice. */
    async refreshUsers() {
        this.clearAdminError();
        if (!await this.loadUsers()) Utils.showToast('Не удалось загрузить пользователей. Повторите попытку.', 'error');
    }

    /** Shows and keeps a list of accounts, newest first; those without a date stand last. */
    setUsers(users, readAt) {
        this.usersReadAt = readAt;
        this.users = users.toSorted((a, b) => this.timeOf(b.createdAt) - this.timeOf(a.createdAt));
        this.usersMap = new Map(this.users.map(user => [user.id, user]));
        this.cacheService.saveUsersToCache(this.users, readAt);
        const age = document.getElementById('usersAge');
        if (age) age.textContent = this.formatReadTime(readAt);
        this.applyUserFilters({ keepPage: true });
        if (this.selectedUserId) this.renderUserDetail(this.findUser(this.selectedUserId));
        if (this.ratings.length) {
            this.populateRatingsUserFilter();
            this.applyMoviesFilters({ keepPage: true });
        }
        if (this.reportsLoaded) this.renderReports(this.reports);
        this.refreshAdminSearch?.();
    }

    findUser(userId) {
        return this.usersMap.get(userId) || this.pendingUsers.find(user => user.id === userId) || null;
    }

    renderUsersSkeleton() {
        const tableBody = document.getElementById('usersTableBody');
        if (!tableBody) return;
        tableBody.innerHTML = '';
        for (let i = 0; i < 5; i++) {
            tableBody.innerHTML += `
                <tr>
                    <td>
                        <div class="user-info">
                            <div class="skeleton-avatar"></div>
                            <div><div class="skeleton-text" style="width: 100px;"></div></div>
                        </div>
                    </td>
                    <td><div class="skeleton-text" style="width: 70px;"></div></td>
                    <td><div class="skeleton-text" style="width: 40px;"></div></td>
                    <td><div class="skeleton-text" style="width: 40px;"></div></td>
                    <td><div class="skeleton-text" style="width: 80px;"></div></td>
                </tr>
            `;
        }
    }

    changeUserPage(action) {
        const step = { next: 1, prev: -1 }[action];
        this.userPagination.currentPage = step ? this.userPagination.currentPage + step : 1;
        this.renderUsersPage();
        document.querySelector('#pane-users .users-table-container')?.scrollTo?.({ top: 0 });
    }

    applyUserFilters({ keepPage = false } = {}) {
        this.filteredUsers = this.users.filter(user => (
            (this.userStatusFilter === 'all' || (user.approvalStatus || 'approved') === this.userStatusFilter)
            && this.matchesSearch([user.displayName, user.email, user.id], this.userSearchTerm)
        ));
        if (!keepPage) this.userPagination.currentPage = 1;
        this.renderUsersPage();
    }

    getUsersPageCount() {
        return Math.max(1, Math.ceil(this.filteredUsers.length / this.userPagination.itemsPerPage));
    }

    renderUsersPage() {
        const { itemsPerPage } = this.userPagination;
        const page = Math.max(1, Math.min(this.userPagination.currentPage, this.getUsersPageCount()));
        this.userPagination.currentPage = page;
        this.displayedUsers = this.filteredUsers.slice((page - 1) * itemsPerPage, page * itemsPerPage);
        this.renderUsers();
        this.renderUserPagination();
        void this.hydrateUserCounts(this.displayedUsers);
    }

    renderUsers() {
        const tableBody = document.getElementById('usersTableBody');
        const usersCount = document.getElementById('usersCount');
        
        if (!tableBody) return;

        if (usersCount) usersCount.textContent = this.formatShare(this.filteredUsers.length, this.users.length, ['пользователь', 'пользователя', 'пользователей']);

        // Clear existing rows
        tableBody.innerHTML = '';

        if (this.displayedUsers.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="5" class="admin-note">
                        Пользователи не найдены
                    </td>
                </tr>
            `;
            return;
        }

        // Render each user
        this.displayedUsers.forEach(user => {
            const row = this.createUserRow(user);
            tableBody.appendChild(row);
        });
    }

    renderUserPagination() {
        const pageInfo = document.getElementById('usersPaginationInfo');
        const pageNumbers = document.getElementById('user-page-numbers');
        const prevBtn = document.getElementById('user-prev-page');
        const nextBtn = document.getElementById('user-next-page');
        const firstBtn = document.getElementById('user-first-page');
        
        if (pageInfo) {
            const start = this.displayedUsers.length > 0
                ? (this.userPagination.currentPage - 1) * this.userPagination.itemsPerPage + 1
                : 0;
            const end = this.displayedUsers.length > 0
                ? start + this.displayedUsers.length - 1
                : 0;
            pageInfo.innerHTML = `Показано <span id="user-range-start">${start}</span>–<span id="user-range-end">${end}</span> из ${this.filteredUsers.length}`;
        }

        const { currentPage } = this.userPagination;
        const pageCount = this.getUsersPageCount();
        if (pageNumbers) pageNumbers.textContent = `Страница ${currentPage} из ${pageCount}`;
        if (prevBtn) prevBtn.disabled = currentPage === 1;
        if (firstBtn) firstBtn.disabled = currentPage === 1;
        if (nextBtn) nextBtn.disabled = currentPage === pageCount;
    }

    createUserRow(user) {
        const row = document.createElement('tr');
        const isCurrentUser = this.currentUser && user.id === this.currentUser.uid;
        const status = user.approvalStatus || 'approved';
        const name = user.displayName || 'Пользователь без имени';
        row.dataset.userId = user.id;
        row.classList.add('admin-user-row');
        row.classList.toggle('is-selected', this.selectedUserId === user.id);

        row.innerHTML = `
            <td>
                <div class="user-info">
                    ${Utils.avatarHtml(name, user.photoURL, 'user-avatar', ' loading="lazy"')}
                    <div class="user-info-text">
                        <button class="user-row-open" type="button" data-user-id="${this.escapeHtml(user.id)}" aria-controls="userDetailPanel">
                            <span class="user-name">${this.escapeHtml(name)}</span>
                            ${user.isAdmin ? '<span class="tag">Админ</span>' : ''}
                            ${isCurrentUser ? '<span class="tag tag--outline">Вы</span>' : ''}
                        </button>
                        <div class="user-email">${this.escapeHtml(user.email || 'Нет email')}</div>
                    </div>
                </div>
            </td>
            <td>${this.renderUserStatusBadge(status)}</td>
            <td class="admin-num"><div class="user-stats" data-user-count="ratings">${this.formatUserCount(user.ratingsCount)}</div></td>
            <td class="admin-num"><div class="user-stats" data-user-count="collections">${this.formatUserCount(user.collectionCount)}</div></td>
            <td class="user-joined">${this.formatUserJoinDate(user)}</td>
        `;

        row.addEventListener('click', (event) => {
            if (event.target.closest('a')) return;
            this.selectUser(user.id);
        });

        return row;
    }

    renderUserStatusBadge(status) {
        if (status === 'approved') return '<span class="tag tag--success">Одобрен</span>';
        if (status === 'pending') return '<span class="tag tag--warning">Ожидает</span>';
        if (status === 'rejected') return '<span class="tag tag--danger">Заблокирован</span>';
        return `<span class="tag">${this.escapeHtml(status)}</span>`;
    }

    formatUserCount(value) {
        return Number.isFinite(value) ? value.toLocaleString('ru-RU') : '<span class="user-stats-pending" aria-label="Загрузка">…</span>';
    }

    formatUserJoinDate(user) {
        const formatted = this.formatAdminDate(user?.createdAt);
        return formatted === '—' ? 'Неизвестно' : formatted;
    }

    // Two queries a person: asked for the shown page only, a few people at a time, and good for a day.
    async hydrateUserCounts(users) {
        const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
        const pending = users.filter(user => !(user.countedAt > dayAgo)).map(user => user.id);
        if (!pending.length) return;
        const run = Symbol('userCounts');
        this.userCountsRun = run;
        for (let index = 0; index < pending.length && this.userCountsRun === run; index += 5) {
            await Promise.all(pending.slice(index, index + 5).map(async (userId) => {
                const { ratingsCount, collectionCount } = await this.adminService.getUserActivityCounts(userId);
                // The list may have been read anew meanwhile.
                const user = this.usersMap.get(userId);
                if (!user) return;
                if (Number.isFinite(ratingsCount)) user.ratingsCount = ratingsCount;
                if (Number.isFinite(collectionCount)) user.collectionCount = collectionCount;
                if (Number.isFinite(ratingsCount) && Number.isFinite(collectionCount)) user.countedAt = Date.now();
                const row = document.querySelector(`#usersTableBody tr[data-user-id="${CSS.escape(userId)}"]`);
                for (const [name, value] of [['ratings', user.ratingsCount], ['collections', user.collectionCount]]) {
                    const cell = row?.querySelector(`[data-user-count="${name}"]`);
                    if (cell) cell.innerHTML = Number.isFinite(value) ? this.formatUserCount(value) : '—';
                }
                if (this.selectedUserId === userId) this.renderUserDetail(user);
            }));
        }
        this.cacheService.saveUsersToCache(this.users, this.usersReadAt);
    }

    selectUser(userId) {
        this.selectedUserId = userId;
        document.querySelectorAll('#usersTableBody tr[data-user-id]').forEach((row) => {
            row.classList.toggle('is-selected', row.dataset.userId === userId);
        });
        const user = this.findUser(userId);
        this.renderUserDetail(user);
        // In one column the card sits under the table.
        if (user && window.matchMedia?.('(max-width: 1024px)').matches) {
            document.getElementById('userDetailPanel')?.scrollIntoView({ block: 'start' });
        }
    }

    renderUserDetail(user) {
        const panel = document.getElementById('userDetailPanel');
        if (!panel) return;
        if (!user) {
            panel.innerHTML = '<p class="admin-note">Выберите пользователя в таблице, чтобы увидеть его карточку и действия.</p>';
            return;
        }

        const isCurrentUser = this.currentUser && user.id === this.currentUser.uid;
        const status = user.approvalStatus || 'approved';
        const name = user.displayName || 'Пользователь без имени';
        const statusButtons = [];
        if (!isCurrentUser) {
            if (status === 'approved') {
                statusButtons.push('<button class="btn btn-danger btn-sm btn-reject-sm" data-action="reject" type="button">Заблокировать</button>');
                statusButtons.push('<button class="btn btn-sm" data-action="pending" type="button">В ожидание</button>');
            } else if (status === 'pending') {
                statusButtons.push('<button class="btn btn-primary btn-sm btn-approve-sm" data-action="approve" type="button">Одобрить</button>');
                statusButtons.push('<button class="btn btn-sm btn-reject-sm" data-action="reject" type="button">Отклонить</button>');
            } else if (status === 'rejected') {
                statusButtons.push('<button class="btn btn-primary btn-sm btn-approve-sm" data-action="approve" type="button">Разблокировать</button>');
                statusButtons.push('<button class="btn btn-sm" data-action="pending" type="button">В ожидание</button>');
            }
        }
        const profileUrl = typeof chrome !== 'undefined' && chrome.runtime?.getURL
            ? chrome.runtime.getURL(`src/pages/profile/profile.html?userId=${encodeURIComponent(user.id)}`)
            : `../profile/profile.html?userId=${encodeURIComponent(user.id)}`;
        const stat = (value, label) => `
            <div class="admin-user-stat">
                <strong>${Number.isFinite(value) ? value.toLocaleString('ru-RU') : '—'}</strong>
                <span>${label}</span>
            </div>`;

        panel.innerHTML = `
            <div class="admin-user-head">
                ${Utils.avatarHtml(name, user.photoURL, 'user-avatar user-avatar--large')}
                <div class="admin-user-head-text">
                    <h3>${this.escapeHtml(name)}</h3>
                    <span>${this.escapeHtml(user.email || 'Нет email')}</span>
                </div>
                ${this.renderUserStatusBadge(status)}
            </div>
            ${status === 'pending' ? '<p class="admin-notice">Заявка ждёт решения. Пока аккаунт не одобрен, его оценки и комментарии не видны другим.</p>' : ''}
            <div class="admin-user-stats">
                ${stat(user.ratingsCount, 'оценок')}
                ${stat(user.collectionCount, 'коллекций')}
            </div>
            <dl class="admin-user-facts">
                <div><dt>С нами с</dt><dd>${this.formatUserJoinDate(user)}</dd></div>
                <div><dt>Роль</dt><dd>${user.isAdmin ? 'Администратор' : 'Участник'}${isCurrentUser ? ' · это вы' : ''}</dd></div>
                <div><dt>UID</dt><dd><code class="admin-code">${this.escapeHtml(user.id)}</code></dd></div>
            </dl>
            <div class="admin-actions">
                ${statusButtons.join('')}
                <a class="btn btn-sm" href="${this.escapeHtml(profileUrl)}">Открыть профиль</a>
                <button class="btn btn-danger btn-sm btn-delete" type="button" ${isCurrentUser ? 'disabled title="Нельзя удалить собственный аккаунт"' : ''}>Удалить</button>
            </div>
        `;

        panel.querySelectorAll('[data-action]').forEach((button) => {
            button.addEventListener('click', () => this.handleUserApprovalAction(user.id, button.dataset.action, button));
        });
        const deleteBtn = panel.querySelector('.btn-delete');
        if (deleteBtn && !isCurrentUser) {
            deleteBtn.addEventListener('click', () => this.showDeleteConfirmation(user, deleteBtn));
        }
    }

    handleUserApprovalAction(userId, action, button) {
        const status = { approve: 'approved', reject: 'rejected', pending: 'pending' }[action];
        return Utils.whilePending(button, () => this.decideAccounts([this.findUser(userId)], status));
    }

    /**
     * One decision about one account or several. Once it is saved the card, the tables and the counters change in place;
     * «Отменить» brings the former status back.
     */
    async decideAccounts(accounts, status, { canUndo = true } = {}) {
        const userIds = accounts.map(account => account.id);
        const former = accounts[0].approvalStatus || 'approved';
        try {
            await this.adminService.batchUpdateUserApprovalStatus(userIds, status, this.currentUser.uid);
        } catch (error) {
            console.error('Error updating approval status:', error);
            Utils.showToast('Не удалось изменить статус. Повторите попытку.', 'error');
            return;
        }

        const decided = new Set(userIds);
        // The queue and the list of accounts can hold two records of one person.
        for (const account of [...accounts, ...this.users]) if (decided.has(account.id)) account.approvalStatus = status;
        const others = this.pendingUsers.filter(user => !decided.has(user.id));
        this.setPendingUsers(status === 'pending' ? [...others, ...accounts] : others);
        if (this.usersReadAt) this.setUsers(this.users, this.usersReadAt);

        const verdict = { approved: 'одобрен', rejected: former === 'pending' ? 'отклонён' : 'заблокирован', pending: 'снова ждёт решения' }[status];
        const message = userIds.length === 1
            ? `Аккаунт «${accounts[0].displayName || accounts[0].email || 'без имени'}» ${verdict}`
            : `${status === 'pending' ? 'Снова ждут решения' : 'Одобрено заявок'}: ${userIds.length}`;
        Utils.showToast(message, 'success', undefined, canUndo ? {
            actionLabel: 'Отменить',
            onAction: () => this.decideAccounts(accounts, former, { canUndo: false })
        } : {});
    }

    async loadApprovals() {
        this.clearAdminError();
        try {
            this.setPendingUsers(await this.adminService.getPendingApprovals());
            // Somebody the list of accounts does not know as waiting: that list is older than the queue.
            if (this.usersReadAt && this.pendingUsers.some(user => this.usersMap.get(user.id)?.approvalStatus !== 'pending')) void this.loadUsers();
        } catch (error) {
            console.error('Error loading approvals:', error);
            Utils.showToast('Не удалось загрузить заявки. Повторите попытку.', 'error');
            // A queue already on screen stays.
            if (this.pendingUsers.length) return;
            const navBadge = document.getElementById('adminNavApprovalsCount');
            const headerBadge = document.getElementById('approvalsCount');
            if (navBadge) {
                navBadge.textContent = '!';
                navBadge.classList.add('admin-nav-count-warning');
            }
            if (headerBadge) headerBadge.textContent = '—';
            this.approvalsLoadFailed = true;
            this.renderApprovalsError();
            this.renderOverview?.();
        }
    }

    /** Who waits for a decision, newest first: the queue, the numbers in the menu and on the tab «Ждут», the overview. */
    setPendingUsers(users) {
        this.pendingUsers = users.toSorted((a, b) => this.timeOf(b.createdAt) - this.timeOf(a.createdAt));
        this.approvalsLoadFailed = false;
        const waiting = new Set(this.pendingUsers.map(user => user.id));
        this.selectedApprovalIds.forEach(userId => { if (!waiting.has(userId)) this.selectedApprovalIds.delete(userId); });

        const count = waiting.size;
        const navBadge = document.getElementById('adminNavApprovalsCount');
        if (navBadge) {
            navBadge.textContent = count > 0 ? String(count) : '';
            navBadge.dataset.tone = count > 0 ? 'warning' : '';
            navBadge.classList.remove('admin-nav-count-warning');
        }
        const headerBadge = document.getElementById('approvalsCount');
        if (headerBadge) headerBadge.textContent = this.formatRussianCount(count, 'заявка', 'заявки', 'заявок');
        const pendingTabCount = document.getElementById('userStatusCountPending');
        if (pendingTabCount) pendingTabCount.textContent = count > 0 ? String(count) : '';

        this.renderApprovalsTable();
        this.updateBatchApproveButton();
        this.renderOverview?.();
    }

    /** «Доли достижений»: the server recounts achievementStats/global from every profile. */
    async rebuildAchievementStats(button) {
        if (!this.adminService || button.disabled) return;
        const confirmed = await ConfirmDialog.confirm({
            title: 'Пересчитать доли достижений?',
            message: 'Функция прочитает каждый профиль один раз и заменит счётчики «Есть у N%» посчитанными заново.',
            confirmLabel: 'Пересчитать'
        });
        if (!confirmed) return;

        const status = document.getElementById('achievementStatsStatus');
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        if (status) status.textContent = 'Пересчитываем…';
        try {
            const result = await this.adminService.rebuildAchievementStats();
            const count = value => (Number(value) || 0).toLocaleString('ru-RU');
            if (status) {
                status.textContent = `Участников: ${count(result.participants)} из ${count(result.users)} профилей · достижений с владельцами: ${count(result.achievements)}`;
            }
            Utils.showToast('Доли достижений пересчитаны', 'success');
        } catch (error) {
            console.error('[Admin] Achievement stats rebuild failed:', error);
            if (status) status.textContent = 'Пересчитать не удалось';
            Utils.showToast(`Не удалось пересчитать доли: ${error.message}`, 'error');
        } finally {
            button.disabled = false;
            button.removeAttribute('aria-busy');
        }
    }

    async loadFirestoreUsage(force = false) {
        if (!this.adminService) return null;
        if (this.firestoreUsageRequest) return this.firestoreUsageRequest;
        if (this.firestoreUsage && !force) {
            this.renderFirestoreUsage(this.firestoreUsage);
            return this.firestoreUsage;
        }

        this.renderFirestoreUsageLoading(true);
        this.firestoreUsageRequest = this.adminService.getFirestoreUsage()
            .then((usage) => {
                this.firestoreUsage = usage;
                this.usageLoadFailed = false;
                this.renderFirestoreUsage(usage);
                return usage;
            })
            .catch((error) => {
                console.error('Error loading Firestore usage:', error);
                this.usageLoadFailed = true;
                this.renderFirestoreUsageError();
                this.renderOverview?.();
                throw error;
            })
            .finally(() => {
                this.firestoreUsageRequest = null;
                this.renderFirestoreUsageLoading(false);
            });

        return this.firestoreUsageRequest;
    }

    renderFirestoreUsageLoading(isLoading) {
        const cards = document.getElementById('firestoreUsageCards');
        const refreshButton = document.getElementById('refreshFirestoreUsageBtn');
        if (cards) cards.setAttribute('aria-busy', String(isLoading));
        if (refreshButton) {
            refreshButton.disabled = isLoading;
            refreshButton.classList.toggle('loading', isLoading);
        }
    }

    renderFirestoreUsageError() {
        const errorBox = document.getElementById('firestoreUsageError');
        const navStatus = document.getElementById('adminNavUsageStatus');
        if (errorBox) {
            errorBox.hidden = false;
            errorBox.textContent = 'Не удалось получить статистику Firestore. Повторите попытку.';
        }
        // Figures read earlier stay, with the time they were read at.
        if (!this.firestoreUsage) {
            document.getElementById('firestoreUsageUpdated').textContent = '';
            document.querySelectorAll('#firestoreUsageCards .tag').forEach((tag) => { tag.textContent = 'Недоступно'; });
        }
        if (navStatus) {
            navStatus.textContent = '!';
            navStatus.classList.add('admin-nav-count-warning');
        }
    }

    renderFirestoreUsage(usage) {
        const errorBox = document.getElementById('firestoreUsageError');
        const updated = document.getElementById('firestoreUsageUpdated');
        const navStatus = document.getElementById('adminNavUsageStatus');
        if (errorBox) {
            errorBox.hidden = true;
            errorBox.textContent = '';
        }

        if (updated) {
            const measuredAt = usage?.measuredAt ? new Date(usage.measuredAt) : null;
            updated.textContent = measuredAt && !Number.isNaN(measuredAt.getTime())
                ? `Снято в ${measuredAt.toLocaleTimeString('ru-RU')}`
                : 'Время неизвестно';
        }
        if (navStatus) {
            const reads = usage?.reads;
            const readsKnown = reads?.available === true && Number.isFinite(reads.percent);
            navStatus.textContent = readsKnown ? `${Math.round(reads.percent)}%` : '';
            navStatus.dataset.tone = readsKnown && (reads.status === 'warning' || reads.status === 'critical') ? 'warning' : '';
            navStatus.classList.remove('admin-nav-count-warning');
        }
        this.renderOverview?.();

        this.renderFirestoreUsageMetric('storage', usage?.storage, {
            valueId: 'firestoreUsageStorageValue',
            limitId: 'firestoreUsageStorageLimit',
            barId: 'firestoreUsageStorageBar',
            statusId: 'firestoreUsageStorageStatus',
            noteId: 'firestoreUsageStorageNote',
            formatValue: (value) => this.formatFirestoreBytes(value),
            formatLimit: (value) => `из ${this.formatFirestoreBytes(value)}`,
            unavailableNote: 'Метрика хранилища недоступна в Cloud Monitoring.'
        });
        this.renderFirestoreUsageMetric('reads', usage?.reads, {
            valueId: 'firestoreUsageReadsValue',
            limitId: 'firestoreUsageReadsLimit',
            barId: 'firestoreUsageReadsBar',
            statusId: 'firestoreUsageReadsStatus',
            noteId: 'firestoreUsageReadsNote',
            formatValue: (value) => this.formatFirestoreCount(value),
            formatLimit: (value) => `из ${this.formatFirestoreCount(value)}`,
            unavailableNote: 'Метрика чтений недоступна в Cloud Monitoring.'
        });
        this.renderFirestoreUsageMetric('writes', usage?.writes, {
            valueId: 'firestoreUsageWritesValue',
            limitId: 'firestoreUsageWritesLimit',
            barId: 'firestoreUsageWritesBar',
            statusId: 'firestoreUsageWritesStatus',
            noteId: 'firestoreUsageWritesNote',
            formatValue: (value) => this.formatFirestoreCount(value),
            formatLimit: (value) => `из ${this.formatFirestoreCount(value)}`,
            unavailableNote: 'Метрика записей недоступна в Cloud Monitoring.'
        });
        this.renderFirestoreHourly(usage?.reads);
    }

    // Reads per hour of the Pacific day, local times: shows when a spike happened.
    renderFirestoreHourly(reads) {
        const card = document.getElementById('firestoreUsageHourlyCard');
        const list = document.getElementById('firestoreUsageHourly');
        const meta = document.getElementById('firestoreUsageHourlyMeta');
        const hours = Array.isArray(reads?.hourly) ? reads.hourly : [];
        if (!card || !list) return;
        card.hidden = hours.length === 0;
        if (!hours.length) return;

        const peak = Math.max(1, ...hours.map((hour) => hour.count));
        const peakHour = hours.reduce((best, hour) => (hour.count > best.count ? hour : best), hours[0]);
        const timeOf = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        if (meta) meta.textContent = `Больше всего в ${timeOf(peakHour.startAt)}: ${this.formatFirestoreCount(peakHour.count)}`;

        list.replaceChildren(...hours.map((hour) => {
            const item = document.createElement('li');
            item.className = 'firestore-hourly-bar';
            const label = `${timeOf(hour.startAt)} — ${this.formatFirestoreCount(hour.count)}`;
            item.title = label;
            item.setAttribute('aria-label', label);
            const fill = document.createElement('span');
            fill.className = 'firestore-hourly-fill';
            fill.style.height = `${Math.max(hour.count > 0 ? 3 : 0, Math.round((hour.count / peak) * 100))}%`;
            const time = document.createElement('span');
            time.className = 'firestore-hourly-time';
            time.textContent = timeOf(hour.startAt).slice(0, 2);
            time.setAttribute('aria-hidden', 'true');
            item.append(fill, time);
            return item;
        }));
    }

    async loadProviderKeys(force = false) {
        if (!this.adminService) return [];
        if (this.providerKeysRequest) return this.providerKeysRequest;
        if (this.providerKeys.length > 0 && !force) {
            this.renderProviderKeys(this.providerKeys);
            return this.providerKeys;
        }

        this.renderProviderKeysLoading(true);
        this.providerKeysRequest = this.adminService.listProviderKeys()
            .then((keys) => {
                this.providerKeys = Array.isArray(keys) ? keys : [];
                this.providerKeysFetched = true;
                this.providerKeysLoadFailed = false;
                this.renderProviderKeys(this.providerKeys);
                return this.providerKeys;
            })
            .catch((error) => {
                console.error('Error loading provider keys:', error?.code || 'unknown error');
                this.providerKeysLoadFailed = true;
                this.renderProviderKeysError(error);
                this.renderOverview?.();
                throw error;
            })
            .finally(() => {
                this.providerKeysRequest = null;
                this.renderProviderKeysLoading(false);
            });

        return this.providerKeysRequest;
    }

    renderProviderKeysLoading(isLoading) {
        const loading = document.getElementById('providerKeysLoading');
        const refreshButton = document.getElementById('refreshProviderKeysBtn');
        const list = document.getElementById('providerKeysList');
        if (loading) loading.hidden = !isLoading;
        if (list) list.setAttribute('aria-busy', String(isLoading));
        if (refreshButton) {
            refreshButton.disabled = isLoading;
            refreshButton.classList.toggle('loading', isLoading);
        }
    }

    getProviderKeyErrorMessage(error, fallback = 'Операция с API-ключом не выполнена. Повторите попытку.') {
        const messages = {
            AUTH_REQUIRED: 'Сессия администратора завершена. Войдите снова.',
            DUPLICATE_KEY: 'Такой ключ уже добавлен в реестр.',
            INVALID_CREDENTIAL: 'Значение ключа отклонено. Проверьте его и попробуйте снова.',
            INVALID_PROVIDER: 'Этот провайдер пока не поддерживается.',
            PROVIDER_UNSUPPORTED: 'Для этого провайдера ещё нет проверки квоты.',
            PROVIDER_UNAVAILABLE: 'Провайдер временно недоступен. Повторите попытку позже.',
            SECRET_REVOKE_FAILED: 'Ключ отключён, но его не удалось полностью отозвать. Проверьте состояние позже.',
            KEY_NOT_FOUND: 'Ключ не найден. Обновите список.',
        };
        return messages[error?.code] || fallback;
    }

    renderProviderKeysError(error) {
        const errorBox = document.getElementById('providerKeysError');
        if (!errorBox) return;
        errorBox.hidden = false;
        errorBox.textContent = this.getProviderKeyErrorMessage(error, 'Не удалось загрузить ключи. Повторите попытку.');
        if (!this.providerKeysFetched) document.getElementById('providerKeysQuotaNote').textContent = 'Остаток неизвестен';
        const count = document.getElementById('adminNavProviderKeysCount');
        if (count) {
            count.textContent = '!';
            count.classList.add('admin-nav-count-warning');
        }
    }

    clearProviderKeysError() {
        const errorBox = document.getElementById('providerKeysError');
        if (errorBox) {
            errorBox.hidden = true;
            errorBox.textContent = '';
        }
    }

    formatProviderKeyDate(value) {
        const date = value?.toDate?.() || (value ? new Date(value) : null);
        return date && !Number.isNaN(date.getTime())
            ? date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
            : 'Ещё не проверялся';
    }

    formatProviderKeyQuota(quota) {
        if (quota?.mode === 'balance' && Number.isFinite(quota.balance)) {
            return `Баланс ${quota.balance.toFixed(2)} ${quota.currency || ''}`.trim();
        }
        if (!quota || quota.mode === 'unavailable') {
            return quota?.unit === 'requests_per_second'
                ? 'Остаток не публикуется'
                : 'Квота недоступна';
        }
        if (Number.isFinite(quota.remaining) && Number.isFinite(quota.limit)) {
            return `${this.formatFirestoreCount(quota.remaining)} из ${this.formatFirestoreCount(quota.limit)}`;
        }
        if (quota.mode === 'local_estimate') return 'Локальная оценка';
        return 'Проверено провайдером';
    }

    renderProviderKeysQuotaSummary(keys) {
        const summary = document.getElementById('providerKeysQuotaSummary');
        const label = document.getElementById('providerKeysQuotaLabel');
        const value = document.getElementById('providerKeysQuotaValue');
        const note = document.getElementById('providerKeysQuotaNote');
        if (!summary || !label || !value || !note) return;

        const activeKeys = (Array.isArray(keys) ? keys : []).filter((key) => key?.status === 'active');
        const kinopoiskKeys = activeKeys.filter((key) => key?.provider === 'kinopoisk');
        const tmdbKeys = activeKeys.filter((key) => key?.provider === 'tmdb');
        const measuredKeys = kinopoiskKeys.filter((key) => (
            key?.quota?.mode === 'provider_exact'
            && Number.isFinite(key.quota.remaining)
            && Number.isFinite(key.quota.limit)
        ));

        if (!activeKeys.length) {
            summary.dataset.state = 'empty';
            label.textContent = 'Дневная квота';
            value.textContent = '— / —';
            note.textContent = 'Нет активных ключей';
            summary.setAttribute('aria-label', 'Квоты провайдеров: нет активных ключей');
            return;
        }

        if (!kinopoiskKeys.length && tmdbKeys.length) {
            summary.dataset.state = 'unavailable';
            label.textContent = 'TMDB · рейт-лимит';
            value.textContent = '— / —';
            note.textContent = 'TMDB не публикует дневной остаток; учитываются ответы 429';
            summary.setAttribute('aria-label', 'TMDB не публикует дневной остаток запросов');
            return;
        }

        if (!measuredKeys.length) {
            summary.dataset.state = 'unavailable';
            label.textContent = 'Кинопоиск · на сегодня';
            value.textContent = '— / —';
            note.textContent = 'Проверьте квоту активных ключей Кинопоиска';
            summary.setAttribute('aria-label', 'Дневная квота Кинопоиска пока недоступна');
            return;
        }

        const remaining = measuredKeys.reduce((total, key) => total + key.quota.remaining, 0);
        const limit = measuredKeys.reduce((total, key) => total + key.quota.limit, 0);
        label.textContent = 'Кинопоиск · на сегодня';
        value.textContent = `${this.formatFirestoreCount(remaining)} / ${this.formatFirestoreCount(limit)}`;

        if (measuredKeys.length === kinopoiskKeys.length) {
            summary.dataset.state = 'exact';
            note.textContent = tmdbKeys.length
                ? `TMDB: ${tmdbKeys.length} активн. · дневной остаток не публикуется`
                : `${this.formatRussianCount(kinopoiskKeys.length, 'активный ключ', 'активных ключа', 'активных ключей')} · по последней проверке`;
            summary.setAttribute('aria-label', `Дневная квота Кинопоиска: осталось ${remaining} из ${limit}`);
            return;
        }

        summary.dataset.state = 'partial';
        note.textContent = `Точные данные: ${measuredKeys.length} из ${kinopoiskKeys.length} ключей Кинопоиска`;
        summary.setAttribute('aria-label', `Частичная дневная квота Кинопоиска: осталось ${remaining} из ${limit}`);
    }

    renderProviderKeys(keys) {
        const list = document.getElementById('providerKeysList');
        const count = document.getElementById('adminNavProviderKeysCount');
        if (!list) return;
        this.clearProviderKeysError();
        this.renderProviderKeysQuotaSummary(keys);
        if (count) {
            const troubled = this.getProviderKeyProblems?.(keys).length || 0;
            count.textContent = troubled > 0 ? String(troubled) : String(keys.length);
            count.dataset.tone = troubled > 0 ? 'warning' : '';
            count.classList.remove('admin-nav-count-warning');
        }
        this.renderOverview?.();

        if (!keys.length) {
            list.innerHTML = '<div class="admin-note">Ключи ещё не добавлены. Добавьте первый ключ для подключения провайдера.</div>';
            return;
        }

        const table = document.createElement('table');
        table.className = 'provider-keys-table';
        table.innerHTML = `
            <thead>
                <tr>
                    <th>Провайдер</th>
                    <th>Название и назначение</th>
                    <th>Ключ</th>
                    <th>Статус</th>
                    <th>Квота</th>
                    <th>Последняя проверка</th>
                    <th><span class="sr-only">Действия</span></th>
                </tr>
            </thead>
            <tbody></tbody>
        `;
        const body = table.querySelector('tbody');
        keys.forEach((key) => {
            const row = document.createElement('tr');
            const status = key.status === 'active' ? 'active' : 'disabled';
            const statusLabel = status === 'active' ? 'Активен' : 'Отключён';
            const actionLabel = status === 'active' ? 'Отключить' : 'Включить';
            const action = status === 'active' ? 'disable' : 'enable';
            row.innerHTML = `
                <td data-label="Провайдер"><span class="provider-key-provider">${this.escapeHtml(key.provider || '—')}</span></td>
                <td data-label="Название и назначение">
                    <strong class="provider-key-label">${this.escapeHtml(key.label || 'Без названия')}</strong>
                    <span class="provider-key-purpose">${this.escapeHtml(key.purpose || 'Назначение не указано')}</span>
                </td>
                <td data-label="Ключ"><code class="admin-code">${this.escapeHtml(key.maskedValue || '••••')}</code></td>
                <td data-label="Статус"><span class="tag${status === 'active' ? ' tag--success' : ''}">${statusLabel}</span></td>
                <td data-label="Квота"><span class="provider-key-quota">${this.escapeHtml(this.formatProviderKeyQuota(key.quota))}</span><small>${key.quota?.mode === 'provider_exact' ? 'Точные данные' : key.quota?.mode === 'balance' ? 'Деньги на счёте DeepSeek' : key.quota?.unit === 'requests_per_second' ? 'TMDB: суточная квота не публикуется' : key.quota?.mode === 'local_estimate' ? 'Оценка' : 'Нет данных'}</small></td>
                <td data-label="Последняя проверка"><span class="provider-key-date">${this.escapeHtml(this.formatProviderKeyDate(key.lastCheckedAt))}</span></td>
                <td data-label="Действия">
                    <div class="provider-key-actions">
                        <button class="btn btn-sm" type="button" data-provider-key-action="test" data-provider-key-id="${this.escapeHtml(key.id || '')}">Проверить</button>
                        <button class="btn btn-sm" type="button" data-provider-key-action="quota" data-provider-key-id="${this.escapeHtml(key.id || '')}">Квота</button>
                        <button class="btn btn-sm" type="button" data-provider-key-action="${action}" data-provider-key-id="${this.escapeHtml(key.id || '')}">${actionLabel}</button>
                        <button class="btn btn-danger btn-sm" type="button" data-provider-key-action="revoke" data-provider-key-id="${this.escapeHtml(key.id || '')}">Отозвать</button>
                    </div>
                </td>
            `;
            body.appendChild(row);
        });
        list.replaceChildren(table);
    }

    async loadCommentReactionConfig(force = false) {
        if (!this.adminService) return null;
        if (this.commentReactionConfigRequest) return this.commentReactionConfigRequest;

        this.renderCommentReactionConfigLoading(true);
        this.commentReactionConfigRequest = this.adminService.getCommentReactionConfig(force)
            .then((config) => {
                this.commentReactionConfig = config;
                this.renderCommentReactionConfig(config);
                return config;
            })
            .catch((error) => {
                console.error('Error loading comment reaction config:', error);
                this.renderCommentReactionConfigError('Не удалось загрузить каталог реакций. Повторите попытку.');
                throw error;
            })
            .finally(() => {
                this.commentReactionConfigRequest = null;
                this.renderCommentReactionConfigLoading(false);
            });

        return this.commentReactionConfigRequest;
    }

    renderCommentReactionConfigLoading(isLoading) {
        const list = document.getElementById('commentReactionList');
        const refreshButton = document.getElementById('refreshCommentReactionsBtn');
        const submitButton = document.getElementById('addCommentReactionBtn');
        if (list) list.setAttribute('aria-busy', String(isLoading));
        if (refreshButton) refreshButton.disabled = isLoading || this.commentReactionSavePending;
        if (submitButton) submitButton.disabled = isLoading || this.commentReactionSavePending;
    }

    renderCommentReactionConfigError(message) {
        const errorBox = document.getElementById('commentReactionError');
        if (!errorBox) return;
        errorBox.hidden = !message;
        errorBox.textContent = message || '';
        const count = document.getElementById('adminNavReactionCount');
        if (count && message) {
            count.textContent = '!';
            count.classList.add('admin-nav-count-warning');
        }
    }

    renderCommentReactionConfig(config) {
        const list = document.getElementById('commentReactionList');
        const count = document.getElementById('commentReactionCount');
        const navCount = document.getElementById('adminNavReactionCount');
        const status = document.getElementById('commentReactionConfigStatus');
        if (!list) return;

        const reactions = Array.isArray(config?.reactions) ? config.reactions : [];
        this.renderCommentReactionConfigError('');
        const maxCatalogSize = typeof CommentReactionService !== 'undefined'
            ? CommentReactionService.MAX_REACTION_CATALOG_SIZE
            : 24;
        if (count) count.textContent = `${reactions.length} из ${maxCatalogSize}`;
        if (navCount) {
            navCount.textContent = String(reactions.length);
            navCount.classList.remove('admin-nav-count-warning');
        }
        if (status) status.textContent = reactions.length ? 'Синхронизировано' : 'Каталог пуст';

        if (!reactions.length) {
            list.innerHTML = '<div class="admin-note">Добавьте первую реакцию.</div>';
            return;
        }

        list.innerHTML = reactions.map((reaction) => `
            <div class="comment-reaction-admin-item">
                ${this.renderCommentReactionAdminPreview(reaction)}
                <span class="comment-reaction-admin-name">${this.escapeHtml(reaction.label)}</span>
                <code class="admin-code comment-reaction-admin-id">${this.escapeHtml(reaction.id)}</code>
                <button type="button" class="btn btn-danger btn-sm comment-reaction-delete" data-reaction-id="${this.escapeHtml(reaction.id)}"
                    aria-label="Удалить реакцию ${this.escapeHtml(reaction.label)}">Удалить</button>
            </div>
        `).join('');

        list.querySelectorAll('[data-reaction-id]').forEach((button) => {
            button.addEventListener('click', () => this.handleCommentReactionDelete(button.dataset.reactionId));
        });
    }

    renderCommentReactionAdminPreview(reaction) {
        const imageUrl = globalThis.CommentReactionService?.normalizeReactionImageUrl?.(reaction?.imageUrl);
        if (reaction?.renderType === 'image' && imageUrl) {
            return `<span class="comment-reaction-admin-preview" aria-hidden="true"><img src="${this.escapeHtml(imageUrl)}" alt="" loading="lazy"></span>`;
        }
        return `<span class="comment-reaction-admin-preview" aria-hidden="true">${this.escapeHtml(reaction?.emoji || '')}</span>`;
    }

    getCommentReactionFormValues() {
        const emojiInput = document.getElementById('commentReactionEmojiInput');
        const labelInput = document.getElementById('commentReactionLabelInput');
        const assetInput = document.getElementById('commentReactionAssetInput');
        return {
            emoji: emojiInput?.value?.trim() || '',
            label: labelInput?.value?.trim() || '',
            file: assetInput?.files?.[0] || this.commentReactionAssetFile || null,
            emojiInput,
            labelInput,
            assetInput
        };
    }

    validateCommentReactionEmoji(emoji) {
        if (!emoji) return 'Укажите эмодзи.';
        if (emoji.length > 32) return 'Эмодзи слишком длинный.';
        const graphemes = typeof Intl?.Segmenter === 'function'
            ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(emoji)]
            : [...emoji];
        return graphemes.length === 1 ? '' : 'Укажите один эмодзи без нескольких символов.';
    }

    validateCommentReactionFallback(value, hasAsset) {
        if (hasAsset) {
            return /^:[a-z0-9](?:[a-z0-9_-]{0,29}):$/i.test(value)
                ? ''
                : 'Для картинки укажите shortcode в формате :название:.';
        }
        if (/^:[a-z0-9](?:[a-z0-9_-]{0,29}):$/i.test(value)) {
            return 'Загрузите картинку для кастомного shortcode.';
        }
        return this.validateCommentReactionEmoji(value);
    }

    validateCommentReactionAsset(file) {
        if (!file) return '';
        const allowedTypes = globalThis.CommentReactionService?.REACTION_ASSET_CONTENT_TYPES
            || ['image/png', 'image/webp', 'image/gif'];
        const maxSize = globalThis.CommentReactionService?.MAX_REACTION_ASSET_SIZE || (256 * 1024);
        if (!allowedTypes.includes(String(file.type || '').toLowerCase())) {
            return 'Поддерживаются только PNG, WebP и GIF.';
        }
        if (!Number.isFinite(file.size) || file.size <= 0 || file.size > maxSize) {
            return 'Размер изображения не должен превышать 256 КБ.';
        }
        return '';
    }

    clearCommentReactionAssetPreview() {
        if (this.commentReactionAssetPreviewUrl && typeof URL !== 'undefined') {
            URL.revokeObjectURL(this.commentReactionAssetPreviewUrl);
        }
        this.commentReactionAssetPreviewUrl = null;
        this.commentReactionAssetFile = null;
        const preview = document.getElementById('commentReactionAssetPreview');
        const image = document.getElementById('commentReactionAssetPreviewImage');
        const name = document.getElementById('commentReactionAssetPreviewName');
        if (preview) preview.hidden = true;
        if (image) image.removeAttribute('src');
        if (name) name.textContent = '';
    }

    previewCommentReactionAsset(file) {
        this.clearCommentReactionAssetPreview();
        const error = this.validateCommentReactionAsset(file);
        if (error || !file || typeof URL === 'undefined') {
            if (error) this.renderCommentReactionConfigError(error);
            return error;
        }

        const preview = document.getElementById('commentReactionAssetPreview');
        const image = document.getElementById('commentReactionAssetPreviewImage');
        const name = document.getElementById('commentReactionAssetPreviewName');
        this.commentReactionAssetPreviewUrl = URL.createObjectURL(file);
        if (image) image.src = this.commentReactionAssetPreviewUrl;
        if (name) name.textContent = file.name || 'Кастомный эмодзи';
        if (preview) preview.hidden = false;
        return '';
    }

    setCommentReactionAssetFile(file) {
        const input = document.getElementById('commentReactionAssetInput');
        const dropzone = document.getElementById('commentReactionAssetDropzone');
        const error = this.previewCommentReactionAsset(file);

        if (error || !file) {
            this.commentReactionAssetFile = null;
            if (input) {
                input.value = '';
                input.setAttribute('aria-invalid', error ? 'true' : 'false');
            }
            dropzone?.setAttribute('data-invalid', error ? 'true' : 'false');
            return error;
        }

        this.commentReactionAssetFile = file;
        if (input && typeof DataTransfer === 'function') {
            try {
                const transfer = new DataTransfer();
                transfer.items.add(file);
                input.files = transfer.files;
            } catch (error) {
                console.warn('Unable to mirror reaction asset into file input:', error);
            }
        }
        input?.setAttribute('aria-invalid', 'false');
        dropzone?.setAttribute('data-invalid', 'false');
        return '';
    }

    handleCommentReactionAssetPaste(event) {
        if (event.defaultPrevented) return;
        const items = Array.from(event.clipboardData?.items || []);
        const file = items
            .filter((item) => item.kind === 'file')
            .map((item) => item.getAsFile?.())
            .find(Boolean);
        if (!file) return;
        event.preventDefault();
        this.setCommentReactionAssetFile(file);
    }

    handleCommentReactionAssetDrop(event) {
        event.preventDefault();
        const dropzone = document.getElementById('commentReactionAssetDropzone');
        dropzone?.classList.remove('is-dragover');
        const files = Array.from(event.dataTransfer?.files || []);
        const allowedTypes = globalThis.CommentReactionService?.REACTION_ASSET_CONTENT_TYPES
            || ['image/png', 'image/webp', 'image/gif'];
        const file = files.find((item) => allowedTypes.includes(String(item.type || '').toLowerCase()))
            || files[0]
            || null;
        this.setCommentReactionAssetFile(file);
    }

    async persistCommentReactionConfig(reactions, successMessage) {
        if (this.commentReactionSavePending) return;
        this.commentReactionSavePending = true;
        this.renderCommentReactionConfigLoading(true);
        try {
            const config = await this.adminService.saveCommentReactionConfig(
                reactions,
                this.currentUser?.uid
            );
            this.commentReactionConfig = config;
            this.renderCommentReactionConfig(config);
            Utils.showToast(successMessage, 'success');
            return true;
        } catch (error) {
            console.error('Error saving comment reaction config:', error);
            this.renderCommentReactionConfigError(error?.message || 'Не удалось сохранить каталог реакций.');
            return false;
        } finally {
            this.commentReactionSavePending = false;
            this.renderCommentReactionConfigLoading(false);
        }
    }

    async handleCommentReactionSubmit(event) {
        event.preventDefault();
        if (this.commentReactionSavePending) return;

        const { emoji, label, file, emojiInput, labelInput } = this.getCommentReactionFormValues();
        const emojiError = this.validateCommentReactionFallback(emoji, !!file);
        const assetError = this.validateCommentReactionAsset(file);
        if (emojiError || assetError || !label) {
            this.renderCommentReactionConfigError(emojiError || assetError || 'Укажите название реакции.');
            emojiInput?.setAttribute('aria-invalid', emojiError ? 'true' : 'false');
            labelInput?.setAttribute('aria-invalid', label ? 'false' : 'true');
            (emojiError || assetError ? emojiInput : labelInput)?.focus();
            return;
        }

        let config = this.commentReactionConfig;
        if (!config) {
            try {
                config = await this.loadCommentReactionConfig();
            } catch {
                return;
            }
        }
        const reactions = Array.isArray(config?.reactions) ? config.reactions : [];
        const maxCatalogSize = typeof CommentReactionService !== 'undefined'
            ? CommentReactionService.MAX_REACTION_CATALOG_SIZE
            : 24;
        if (reactions.length >= maxCatalogSize) {
            this.renderCommentReactionConfigError(`Нельзя добавить больше ${maxCatalogSize} реакций.`);
            return;
        }
        if (reactions.some((reaction) => reaction.emoji === emoji || reaction.shortcode === emoji)) {
            this.renderCommentReactionConfigError('Такая реакция уже есть в каталоге.');
            emojiInput?.focus();
            return;
        }

        const reactionId = typeof CommentReactionService !== 'undefined'
            && typeof CommentReactionService.createCustomReactionId === 'function'
            ? CommentReactionService.createCustomReactionId()
            : `custom_${Date.now().toString(36)}`;
        let uploadedAsset = null;
        if (file) {
            try {
                uploadedAsset = await this.adminService.uploadCommentReactionAsset(
                    file,
                    reactionId,
                    this.currentUser?.uid
                );
            } catch (error) {
                console.error('Error uploading comment reaction asset:', error);
                this.renderCommentReactionConfigError(error?.message || 'Не удалось загрузить изображение.');
                return;
            }
        }

        const reaction = uploadedAsset
            ? {
                id: reactionId,
                emoji,
                shortcode: emoji,
                label,
                renderType: 'image',
                imageUrl: uploadedAsset.imageUrl,
                storagePath: uploadedAsset.storagePath
            }
            : { id: reactionId, emoji, label };
        const saved = await this.persistCommentReactionConfig(
            [...reactions, reaction],
            'Реакция добавлена и опубликована для всех пользователей.'
        );

        if (!saved && uploadedAsset?.storagePath) {
            try {
                await this.adminService.deleteCommentReactionAsset(
                    uploadedAsset.storagePath,
                    this.currentUser?.uid
                );
            } catch (cleanupError) {
                console.warn('Failed to clean up unused reaction asset:', cleanupError);
            }
        }

        if (saved) {
            emojiInput.value = '';
            labelInput.value = '';
            const assetInput = document.getElementById('commentReactionAssetInput');
            if (assetInput) assetInput.value = '';
            this.clearCommentReactionAssetPreview();
            emojiInput.setAttribute('aria-invalid', 'false');
            labelInput.setAttribute('aria-invalid', 'false');
            emojiInput.focus();
        }
    }

    async handleCommentReactionDelete(reactionId) {
        if (!reactionId || this.commentReactionSavePending) return;
        const config = this.commentReactionConfig;
        const reactions = Array.isArray(config?.reactions) ? config.reactions : [];
        const reaction = reactions.find((item) => item.id === reactionId);
        if (!reaction) return;
        if (reactions.length <= 1) {
            this.renderCommentReactionConfigError('Нельзя удалить последнюю реакцию из каталога.');
            return;
        }
        if (!(await ConfirmDialog.confirm({ title: `Удалить реакцию ${reaction.emoji} «${reaction.label}»?`, message: 'Она исчезнет у новых клиентов, а старые записи пользователей сохранятся.', confirmLabel: 'Удалить', danger: true }))) return;

        const saved = await this.persistCommentReactionConfig(
            reactions.filter((item) => item.id !== reactionId),
            'Реакция удалена из общего каталога.'
        );
        if (saved && reaction.storagePath) {
            try {
                await this.adminService.deleteCommentReactionAsset(
                    reaction.storagePath,
                    this.currentUser?.uid
                );
            } catch (error) {
                console.warn('Reaction removed from catalog, but asset cleanup failed:', error);
                this.renderCommentReactionConfigError('Реакция удалена, но её файл не удалось очистить.');
            }
        }
    }

    async handleProviderKeyAction(action, keyId) {
        if (!keyId || this.providerKeyActionRequest) return;
        if (action === 'revoke') {
            await this.confirmProviderKeyRevoke(keyId);
            return;
        }

        this.providerKeyActionRequest = true;
        try {
            if (action === 'test') await this.adminService.testProviderKey(keyId);
            else if (action === 'quota') await this.adminService.getProviderKeyQuota(keyId);
            else if (action === 'enable' || action === 'disable') {
                await this.adminService.setProviderKeyStatus(keyId, action === 'enable' ? 'active' : 'disabled');
            } else return;
            await this.loadProviderKeys(true);
            Utils.showToast(action === 'quota' ? 'Квота обновлена' : 'Состояние ключа обновлено', 'success');
        } catch (error) {
            console.error('Provider key action failed:', error?.code || 'unknown error');
            this.renderProviderKeysError(error);
        } finally {
            this.providerKeyActionRequest = false;
        }
    }

    openAddProviderKeyModal() {
        const modal = document.getElementById('addProviderKeyModal');
        if (!modal) return;
        this.providerKeyModalTrigger = document.activeElement;
        this.setProviderKeyFormError('');
        ['providerKeyLabel', 'providerKeyPurpose', 'providerKeySecret'].forEach((id) => {
            document.getElementById(id)?.setAttribute('aria-invalid', 'false');
        });
        modal.style.display = 'flex';
        document.getElementById('providerKeyLabel')?.focus();
    }

    closeAddProviderKeyModal() {
        const modal = document.getElementById('addProviderKeyModal');
        const form = document.getElementById('providerKeyForm');
        const secret = document.getElementById('providerKeySecret');
        if (modal) modal.style.display = 'none';
        if (form) form.reset();
        if (secret) secret.type = 'password';
        ['providerKeyLabel', 'providerKeyPurpose', 'providerKeySecret'].forEach((id) => {
            document.getElementById(id)?.setAttribute('aria-invalid', 'false');
        });
        this.setProviderKeyFormError('');
        this.providerKeyModalTrigger?.focus?.();
        this.providerKeyModalTrigger = null;
    }

    setProviderKeyFormError(message) {
        const errorBox = document.getElementById('providerKeyFormError');
        if (!errorBox) return;
        errorBox.hidden = !message;
        errorBox.textContent = message || '';
    }

    async handleProviderKeySubmit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const provider = form.elements.provider?.value || 'kinopoisk';
        const label = form.elements.label?.value.trim() || '';
        const purpose = form.elements.purpose?.value.trim() || '';
        const secretInput = form.elements.secret;
        const secret = secretInput?.value || '';
        const submitButton = document.getElementById('submitProviderKeyBtn');
        if (!label || !purpose || !secret.trim()) {
            this.setProviderKeyFormError('Заполните название, назначение и значение ключа.');
            const invalidFields = [
                ['providerKeyLabel', label],
                ['providerKeyPurpose', purpose],
                ['providerKeySecret', secret.trim()]
            ];
            invalidFields.forEach(([id, value]) => document.getElementById(id)?.setAttribute('aria-invalid', value ? 'false' : 'true'));
            document.getElementById(!label ? 'providerKeyLabel' : !purpose ? 'providerKeyPurpose' : 'providerKeySecret')?.focus();
            return;
        }

        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = 'Проверка…';
        }
        this.setProviderKeyFormError('');
        try {
            await this.adminService.addProviderKey({ provider, label, purpose, secret });
            this.closeAddProviderKeyModal();
            await this.loadProviderKeys(true);
            Utils.showToast('API-ключ добавлен и проверен', 'success');
        } catch (error) {
            console.error('Provider key add failed:', error?.code || 'unknown error');
            this.setProviderKeyFormError(this.getProviderKeyErrorMessage(error));
            if (error?.code === 'INVALID_CREDENTIAL') secretInput?.setAttribute('aria-invalid', 'true');
        } finally {
            if (secretInput) secretInput.value = '';
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = 'Проверить и сохранить';
            }
        }
    }

    toggleProviderKeySecret() {
        const input = document.getElementById('providerKeySecret');
        const button = document.getElementById('toggleProviderKeySecretBtn');
        if (!input || !button) return;
        const isVisible = input.type === 'text';
        input.type = isVisible ? 'password' : 'text';
        button.textContent = isVisible ? 'Показать' : 'Скрыть';
        button.setAttribute('aria-label', isVisible ? 'Показать ключ' : 'Скрыть ключ');
    }

    async confirmProviderKeyRevoke(keyId) {
        const key = this.providerKeys.find((item) => item.id === keyId);
        if (!key || this.providerKeyActionRequest) return;
        this.providerKeyActionRequest = true;
        try {
            const confirmed = await ConfirmDialog.confirm({
                title: 'Отозвать ключ?',
                message: `Ключ «${key.label || 'Без названия'}» (${key.provider || 'провайдер'}, ${key.maskedValue || 'маска недоступна'}) будет отключён и удалён из Secret Manager. Это действие нельзя отменить.`,
                confirmLabel: 'Отозвать ключ',
                danger: true
            });
            if (!confirmed) return;
            this.setProviderKeyRowBusy(keyId, true);
            await this.adminService.revokeProviderKey(keyId);
            await this.loadProviderKeys(true);
            Utils.showToast('API-ключ отозван', 'success');
        } catch (error) {
            console.error('Provider key revoke failed:', error?.code || 'unknown error');
            this.renderProviderKeysError(error);
        } finally {
            this.providerKeyActionRequest = false;
            this.setProviderKeyRowBusy(keyId, false);
        }
    }

    setProviderKeyRowBusy(keyId, busy) {
        document.querySelectorAll('[data-provider-key-action]').forEach((button) => {
            if (button.dataset.providerKeyId !== keyId) return;
            button.disabled = busy;
            button.toggleAttribute('aria-busy', busy);
        });
    }

    renderFirestoreUsageMetric(name, metric, options) {
        const valueElement = document.getElementById(options.valueId);
        const limitElement = document.getElementById(options.limitId);
        const barElement = document.getElementById(options.barId);
        const statusElement = document.getElementById(options.statusId);
        const noteElement = document.getElementById(options.noteId);
        const progressElement = barElement?.parentElement;
        const isAvailable = metric?.available === true && Number.isFinite(metric.percent);
        const percent = isAvailable ? Math.max(0, Math.min(100, metric.percent)) : 0;
        const status = isAvailable ? metric.status : 'unavailable';
        const statusLabels = {
            normal: 'В норме',
            warning: 'Внимание',
            critical: 'Критично',
            unavailable: 'Недоступно'
        };
        const statusTones = { normal: ' tag--success', warning: ' tag--warning', critical: ' tag--danger' };

        if (valueElement) {
            valueElement.textContent = isAvailable ? options.formatValue(metric[name === 'storage' ? 'usedBytes' : 'usedToday']) : '—';
        }
        if (limitElement) {
            limitElement.textContent = metric?.limit ? options.formatLimit(metric.limit) : 'Лимит неизвестен';
        }
        if (barElement) barElement.style.width = `${percent}%`;
        if (progressElement) progressElement.setAttribute('aria-valuenow', String(Math.round(percent)));
        if (statusElement) {
            statusElement.className = `tag${statusTones[status] || ''}`;
            statusElement.textContent = statusLabels[status] || statusLabels.unavailable;
        }
        if (noteElement) {
            if (!isAvailable) {
                noteElement.textContent = options.unavailableNote;
            } else if (metric.stale) {
                noteElement.textContent = 'Данные могут быть устаревшими — Cloud Monitoring ещё обновляется.';
            } else {
                noteElement.textContent = `${metric.percent.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}% лимита использовано`;
            }
        }
    }

    formatFirestoreBytes(bytes) {
        if (!Number.isFinite(bytes)) return '—';
        const gib = 1024 ** 3;
        const mib = 1024 ** 2;
        if (bytes >= gib) return `${(bytes / gib).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} GiB`;
        if (bytes >= mib) return `${(bytes / mib).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} MiB`;
        return `${Math.round(bytes / 1024).toLocaleString('ru-RU')} KiB`;
    }

    formatFirestoreCount(count) {
        return Number.isFinite(count) ? count.toLocaleString('ru-RU') : '—';
    }

    formatRussianCount(count, one, few, many) {
        return `${count} ${Utils.selectRussianPlural(count, [one, few, many])}`;
    }

    /** «57 пользователей», with a filter on «3 из 57 пользователей». */
    formatShare(shown, total, [one, few, many]) {
        return shown === total
            ? this.formatRussianCount(total, one, few, many)
            : `${shown} из ${total} ${Utils.selectRussianPlural(total, [few, many, many])}`;
    }

    /** «Обновлено в 19:20», with the day when it was not today. */
    formatReadTime(time) {
        if (!time) return '';
        const read = new Date(time);
        const clock = read.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        const day = read.toDateString() === new Date().toDateString() ? '' : `${read.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })} `;
        return `Обновлено ${day}в ${clock}`;
    }

    renderApprovalsTable() {
        const tableBody = document.getElementById('approvalsTableBody');
        if (!tableBody) return;
        tableBody.innerHTML = '';

        if (this.pendingUsers.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="5" class="admin-note">
                        Нет ожидающих заявок на одобрение
                    </td>
                </tr>
            `;
            return;
        }

        this.pendingUsers.forEach(user => {
            const row = document.createElement('tr');
            const isChecked = this.selectedApprovalIds.has(user.id);
            const name = user.displayName || 'Пользователь без имени';

            row.innerHTML = `
                <td class="col-checkbox">
                    <input type="checkbox" class="admin-checkbox approval-checkbox" aria-label="Выбрать заявку: ${this.escapeHtml(name)}" data-user-id="${this.escapeHtml(user.id)}" ${isChecked ? 'checked' : ''}>
                </td>
                <td>
                    <div class="user-info">
                        ${Utils.avatarHtml(name, user.photoURL, 'user-avatar', ' loading="lazy"')}
                        <div class="user-info-text">
                            <div class="user-name">${this.escapeHtml(name)}</div>
                            <div class="user-email">${this.escapeHtml(user.email || 'Нет email')}</div>
                        </div>
                    </div>
                </td>
                <td class="col-extra">
                    <div class="admin-code" title="${this.escapeHtml(user.id)}">${this.escapeHtml(user.id.length > 12 ? `${user.id.slice(0, 12)}…` : user.id)}</div>
                </td>
                <td class="col-extra">${this.formatUserJoinDate(user)}</td>
                <td class="col-actions">
                    <div class="admin-actions admin-actions--end">
                        <button class="btn btn-primary btn-sm btn-approve-sm" data-action="approve" data-user-id="${user.id}">Одобрить</button>
                        <button class="btn btn-sm btn-reject-sm" data-action="reject" data-user-id="${user.id}">Отклонить</button>
                        <button class="btn btn-danger btn-sm btn-delete" data-user-id="${user.id}">Удалить</button>
                    </div>
                </td>
            `;

            // Checkbox change listener
            const checkbox = row.querySelector('.approval-checkbox');
            if (checkbox) {
                checkbox.addEventListener('change', (e) => {
                    if (e.target.checked) {
                        this.selectedApprovalIds.add(user.id);
                    } else {
                        this.selectedApprovalIds.delete(user.id);
                    }
                    this.updateBatchApproveButton();
                });
            }

            // Action buttons listeners
            const actionBtns = row.querySelectorAll('[data-action]');
            actionBtns.forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.handleUserApprovalAction(btn.dataset.userId, btn.dataset.action, btn);
                });
            });

            // Delete button listener
            const deleteBtn = row.querySelector('.btn-delete');
            if (deleteBtn) {
                deleteBtn.addEventListener('click', () => this.showDeleteConfirmation(user, deleteBtn));
            }

            tableBody.appendChild(row);
        });
    }

    updateBatchApproveButton() {
        const batchBtn = document.getElementById('batchApproveBtn');
        const countSpan = document.getElementById('selectedApprovalsCount');
        const selectAllCb = document.getElementById('selectAllApprovalsCheckbox');
        
        const selectedCount = this.selectedApprovalIds.size;
        if (countSpan) countSpan.textContent = selectedCount;
        if (batchBtn) batchBtn.disabled = selectedCount === 0;

        if (selectAllCb) {
            selectAllCb.checked = this.pendingUsers.length > 0 && selectedCount === this.pendingUsers.length;
            selectAllCb.indeterminate = selectedCount > 0 && selectedCount < this.pendingUsers.length;
        }
    }

    async handleBatchApprove() {
        await Utils.whilePending(document.getElementById('batchApproveBtn'), () => this.decideAccounts(this.pendingUsers.filter(user => this.selectedApprovalIds.has(user.id)), 'approved'));
        this.updateBatchApproveButton();
    }

    renderTableState(tableBodyId, colspan, message, retryLabel, onRetry) {
        const tableBody = document.getElementById(tableBodyId);
        if (!tableBody) return;

        tableBody.innerHTML = '';
        const row = document.createElement('tr');
        row.className = 'admin-table-state-row admin-table-state-row--error';

        const cell = document.createElement('td');
        cell.colSpan = colspan;
        cell.className = 'admin-note admin-table-state-cell';

        const messageElement = document.createElement('div');
        messageElement.className = 'admin-table-state-message';
        messageElement.textContent = message;
        cell.appendChild(messageElement);

        if (typeof onRetry === 'function') {
            const retryButton = document.createElement('button');
            retryButton.type = 'button';
            retryButton.className = 'btn btn-sm admin-table-state-retry';
            retryButton.textContent = retryLabel || 'Повторить';
            retryButton.addEventListener('click', onRetry);
            cell.appendChild(retryButton);
        }

        row.appendChild(cell);
        tableBody.appendChild(row);
    }

    renderUsersError() {
        this.renderTableState(
            'usersTableBody',
            5,
            'Не удалось загрузить пользователей.',
            'Повторить',
            () => this.refreshUsers()
        );
    }

    renderApprovalsError() {
        this.renderTableState(
            'approvalsTableBody',
            7,
            'Не удалось загрузить заявки.',
            'Повторить',
            () => this.loadApprovals()
        );
    }

    async showDeleteConfirmation(user, triggerButton = null) {
        if (!user || this.userToDelete) return;
        this.userToDelete = user;
        try {
            let preview;
            const read = () => this.adminService.getUserDeletionPreview(user.id);
            try {
                preview = await (triggerButton ? Utils.whilePending(triggerButton, read) : read());
            } catch (error) {
                console.error('Error getting deletion preview:', error);
                Utils.showToast('Не удалось получить данные пользователя. Повторите попытку.', 'error');
                return;
            }

            const confirmed = await ConfirmDialog.confirm({
                title: 'Удалить пользователя?',
                message: [
                    'Пользователь будет удалён навсегда:',
                    `Имя: ${preview.user.displayName || 'Пользователь без имени'}`,
                    `Email: ${preview.user.email || 'Нет email'}`,
                    '',
                    'Будут удалены:',
                    `• ${this.formatRussianCount(preview.ratingsCount, 'оценка', 'оценки', 'оценок')}`,
                    `• ${this.formatRussianCount(preview.collectionCount, 'элемент коллекции', 'элемента коллекции', 'элементов коллекции')}`,
                    '• Профиль пользователя и связанные данные',
                    '',
                    'Действие необратимо. Все данные будут удалены.'
                ].join('\n'),
                confirmLabel: 'Удалить пользователя',
                danger: true
            });
            if (!confirmed) return;

            this.setDeleteButtonBusy(triggerButton, true);
            try {
                await this.adminService.deleteUser(user.id, this.currentUser.uid);
            } catch (error) {
                console.error('Error deleting user:', error);
                Utils.showToast('Не удалось удалить пользователя. Повторите попытку.', 'error');
                return;
            }
            Utils.showToast(`Пользователь «${user.displayName || 'без имени'}» удалён`, 'success');
            this.forgetUser(user.id);
        } finally {
            this.setDeleteButtonBusy(triggerButton, false);
            this.userToDelete = null;
        }
    }

    /** A deleted account leaves the list, the queue and the ratings at once, and what this browser keeps of them. */
    forgetUser(userId) {
        if (this.selectedUserId === userId) this.selectUser(null);
        this.setPendingUsers(this.pendingUsers.filter(user => user.id !== userId));
        this.cacheService.dropRatingsOf(userId);
        this.ratings = this.ratings.filter(rating => rating.userId !== userId);
        if (this.usersReadAt) this.setUsers(this.users.filter(user => user.id !== userId), this.usersReadAt);
    }

    setDeleteButtonBusy(button, busy) {
        if (!button?.isConnected) return;
        if (busy) {
            button.dataset.idleLabel = button.textContent;
            button.textContent = 'Удаление…';
        } else if (button.dataset.idleLabel) {
            button.textContent = button.dataset.idleLabel;
            delete button.dataset.idleLabel;
        }
        button.disabled = busy;
        button.toggleAttribute('aria-busy', busy);
    }

    setupEventListeners() {
        // Listen for auth state changes (e.g. user logged out from popup or another tab)
        window.addEventListener('authStateChanged', async (e) => {
            const user = e.detail?.user;
            if (!user) {
                this.currentUser = null;
                this.setAdminAccessState(false);
                this.showAccessError('Сессия завершена. Для доступа к панели администратора необходимо войти в систему.');
                if (window.adminNav && typeof window.adminNav.showAuthModal === 'function') {
                    window.adminNav.showAuthModal('login');
                }
            } else {
                const isAdmin = await this.checkAdminAccess();
                this.setAdminAccessState(isAdmin);
                if (isAdmin) {
                    this.currentUser = user;
                    this.clearAdminError();
                    this.cacheService?.clearUsersCache();
                    this.cacheService?.clearCache();
                    this.reloadWorkspace();
                } else {
                    this.showAccessError('Доступ запрещен. У текущего аккаунта нет прав администратора.');
                }
            }
        });

        // Sidebar Navigation
        const sidebarLinks = document.querySelectorAll('.sidebar-link');
        const settingsPanes = document.querySelectorAll('.settings-pane');

        sidebarLinks.forEach(link => {
            link.addEventListener('click', () => this.showSection(link.dataset.target));
        });
        this.settingsPanes = settingsPanes;

        // User Search Filter (Debounced)
        const userSearchInput = document.getElementById('userSearchFilterInput');
        if (userSearchInput) {
            userSearchInput.addEventListener('input', () => {
                clearTimeout(this.userSearchTimeout);
                this.userSearchTimeout = setTimeout(() => {
                    this.userSearchTerm = userSearchInput.value.trim();
                    this.applyUserFilters();
                }, 120);
            });
        }

        // User status tabs
        document.querySelectorAll('#userStatusTabs [data-user-status]').forEach((tab) => {
            tab.addEventListener('click', () => {
                this.userStatusFilter = tab.dataset.userStatus;
                document.querySelectorAll('#userStatusTabs [data-user-status]').forEach((other) => {
                    const isActive = other === tab;
                    other.setAttribute('aria-pressed', String(isActive));
                });
                this.applyUserFilters();
            });
        });

        // Approvals Pane Listeners
        const refreshApprovalsBtn = document.getElementById('refreshApprovalsBtn');
        if (refreshApprovalsBtn) {
            refreshApprovalsBtn.addEventListener('click', () => Utils.whilePending(refreshApprovalsBtn, () => this.loadApprovals()));
        }
        const refreshUsersBtn = document.getElementById('refreshUsersBtn');
        if (refreshUsersBtn) {
            refreshUsersBtn.addEventListener('click', () => Utils.whilePending(refreshUsersBtn, () => this.refreshUsers()));
        }

        const refreshFirestoreUsageBtn = document.getElementById('refreshFirestoreUsageBtn');
        if (refreshFirestoreUsageBtn) {
            refreshFirestoreUsageBtn.addEventListener('click', () => {
                this.loadFirestoreUsage(true).catch(() => {});
                this.loadSourceHealth?.(true).catch(() => {});
            });
        }

        const rebuildAchievementStatsBtn = document.getElementById('rebuildAchievementStatsBtn');
        if (rebuildAchievementStatsBtn) {
            rebuildAchievementStatsBtn.addEventListener('click', () => this.rebuildAchievementStats(rebuildAchievementStatsBtn));
        }

        const refreshProviderKeysBtn = document.getElementById('refreshProviderKeysBtn');
        if (refreshProviderKeysBtn) {
            refreshProviderKeysBtn.addEventListener('click', () => {
                this.loadProviderKeys(true).catch(() => {});
            });
        }

        const refreshCommentReactionsBtn = document.getElementById('refreshCommentReactionsBtn');
        if (refreshCommentReactionsBtn) {
            refreshCommentReactionsBtn.addEventListener('click', () => {
                this.loadCommentReactionConfig(true).catch(() => {});
            });
        }

        const commentReactionForm = document.getElementById('commentReactionForm');
        if (commentReactionForm) {
            commentReactionForm.addEventListener('submit', (event) => this.handleCommentReactionSubmit(event));
            commentReactionForm.addEventListener('paste', (event) => this.handleCommentReactionAssetPaste(event));
        }

        const commentReactionAssetInput = document.getElementById('commentReactionAssetInput');
        const commentReactionAssetDropzone = document.getElementById('commentReactionAssetDropzone');
        if (commentReactionAssetInput && commentReactionAssetDropzone) {
            commentReactionAssetInput.addEventListener('change', () => {
                this.setCommentReactionAssetFile(commentReactionAssetInput.files?.[0] || null);
            });
            commentReactionAssetDropzone.addEventListener('click', (event) => {
                if (event.target !== commentReactionAssetInput) commentReactionAssetInput.click();
            });
            commentReactionAssetDropzone.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                commentReactionAssetInput.click();
            });
            let dragDepth = 0;
            commentReactionAssetDropzone.addEventListener('dragenter', (event) => {
                event.preventDefault();
                dragDepth += 1;
                commentReactionAssetDropzone.classList.add('is-dragover');
            });
            commentReactionAssetDropzone.addEventListener('dragover', (event) => {
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
            });
            commentReactionAssetDropzone.addEventListener('dragleave', (event) => {
                event.preventDefault();
                dragDepth = Math.max(0, dragDepth - 1);
                if (dragDepth === 0) commentReactionAssetDropzone.classList.remove('is-dragover');
            });
            commentReactionAssetDropzone.addEventListener('drop', (event) => {
                dragDepth = 0;
                this.handleCommentReactionAssetDrop(event);
            });
        }

        const addProviderKeyBtn = document.getElementById('addProviderKeyBtn');
        if (addProviderKeyBtn) addProviderKeyBtn.addEventListener('click', () => this.openAddProviderKeyModal());

        const closeAddProviderKeyBtn = document.getElementById('closeAddProviderKeyBtn');
        const cancelAddProviderKeyBtn = document.getElementById('cancelAddProviderKeyBtn');
        if (closeAddProviderKeyBtn) closeAddProviderKeyBtn.addEventListener('click', () => this.closeAddProviderKeyModal());
        if (cancelAddProviderKeyBtn) cancelAddProviderKeyBtn.addEventListener('click', () => this.closeAddProviderKeyModal());

        const providerKeyForm = document.getElementById('providerKeyForm');
        if (providerKeyForm) providerKeyForm.addEventListener('submit', (event) => this.handleProviderKeySubmit(event));

        const toggleProviderKeySecretBtn = document.getElementById('toggleProviderKeySecretBtn');
        if (toggleProviderKeySecretBtn) toggleProviderKeySecretBtn.addEventListener('click', () => this.toggleProviderKeySecret());

        const addProviderKeyModal = document.getElementById('addProviderKeyModal');
        if (addProviderKeyModal) {
            addProviderKeyModal.addEventListener('mousedown', (event) => {
                if (event.target === addProviderKeyModal) this.closeAddProviderKeyModal();
            });
        }

        const providerKeysList = document.getElementById('providerKeysList');
        if (providerKeysList) {
            providerKeysList.addEventListener('click', (event) => {
                const button = event.target.closest('[data-provider-key-action]');
                if (!button) return;
                this.handleProviderKeyAction(button.dataset.providerKeyAction, button.dataset.providerKeyId);
            });
        }

        const selectAllApprovalsCb = document.getElementById('selectAllApprovalsCheckbox');
        if (selectAllApprovalsCb) {
            selectAllApprovalsCb.addEventListener('change', (e) => {
                if (e.target.checked) {
                    this.pendingUsers.forEach(u => this.selectedApprovalIds.add(u.id));
                } else {
                    this.selectedApprovalIds.clear();
                }
                this.renderApprovalsTable();
                this.updateBatchApproveButton();
            });
        }

        const batchApproveBtn = document.getElementById('batchApproveBtn');
        if (batchApproveBtn) {
            batchApproveBtn.addEventListener('click', () => this.handleBatchApprove());
        }
        
        // Users Pagination controls
        const userFirstPageBtn = document.getElementById('user-first-page');
        const userPrevPageBtn = document.getElementById('user-prev-page');
        const userNextPageBtn = document.getElementById('user-next-page');
        const userPageSizeSelect = document.getElementById('user-page-size-select');
        
        if (userFirstPageBtn) userFirstPageBtn.addEventListener('click', () => this.changeUserPage('first'));
        if (userPrevPageBtn) userPrevPageBtn.addEventListener('click', () => this.changeUserPage('prev'));
        if (userNextPageBtn) userNextPageBtn.addEventListener('click', () => this.changeUserPage('next'));
        
        if (userPageSizeSelect) {
            userPageSizeSelect.addEventListener('change', (e) => {
                this.userPagination.itemsPerPage = parseInt(e.target.value, 10);
                this.applyUserFilters();
            });
        }

        // Movies/Ratings filters
        const movieSearchFilter = document.getElementById('movieSearchFilter');
        const userFilter = document.getElementById('userFilter');
        const ratingStatusFilter = document.getElementById('ratingStatusFilter');
        const clearFiltersBtn = document.getElementById('clearRatingsFilters');

        if (movieSearchFilter) {
            let searchTimer = null;
            movieSearchFilter.addEventListener('input', () => {
                clearTimeout(searchTimer);
                searchTimer = setTimeout(() => {
                    this.ratingsFilters.movieTitle = movieSearchFilter.value.trim();
                    this.applyMoviesFilters();
                }, 120);
            });
        }

        if (userFilter) {
            userFilter.addEventListener('change', () => {
                this.ratingsFilters.userId = userFilter.value;
                this.applyMoviesFilters();
            });
        }

        if (ratingStatusFilter) {
            ratingStatusFilter.addEventListener('change', () => {
                this.ratingsFilters.ratingStatus = ratingStatusFilter.value;
                this.applyMoviesFilters();
            });
        }

        if (clearFiltersBtn) {
            clearFiltersBtn.addEventListener('click', () => {
                this.ratingsFilters = {
                    movieTitle: '',
                    userId: '',
                    ratingStatus: 'all'
                };
                if (movieSearchFilter) movieSearchFilter.value = '';
                if (userFilter) userFilter.value = '';
                if (ratingStatusFilter) ratingStatusFilter.value = 'all';
                this.applyMoviesFilters();
            });
        }

        // Refresh data button
        const refreshBtn = document.getElementById('refreshDataBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => this.forceRefresh());
        }

        // Pagination controls
        const firstPageBtn = document.getElementById('first-page');
        const prevPageBtn = document.getElementById('prev-page');
        const nextPageBtn = document.getElementById('next-page');
        const lastPageBtn = document.getElementById('last-page');
        const pageSizeSelect = document.getElementById('page-size-select');

        if (firstPageBtn) firstPageBtn.addEventListener('click', () => this.changePage('first'));
        if (prevPageBtn) prevPageBtn.addEventListener('click', () => this.changePage('prev'));
        if (nextPageBtn) nextPageBtn.addEventListener('click', () => this.changePage('next'));
        if (lastPageBtn) lastPageBtn.addEventListener('click', () => this.changePage('last'));
        
        if (pageSizeSelect) {
            pageSizeSelect.addEventListener('change', (e) => {
                this.pagination.itemsPerPage = parseInt(e.target.value, 10);
                this.applyMoviesFilters();
            });
        }

        // Select all checkboxes
        const selectAllCheckbox = document.getElementById('selectAllCheckbox');
        if (selectAllCheckbox) {
            selectAllCheckbox.addEventListener('change', (e) => this.handleSelectAll(e.target.checked));
        }
        const headerCheckbox = document.getElementById('headerCheckbox');
        if (headerCheckbox) {
            headerCheckbox.addEventListener('change', (e) => this.handleSelectAll(e.target.checked));
        }

        // Bulk action buttons
        const bulkClearCacheBtn = document.getElementById('bulkClearCacheBtn');
        if (bulkClearCacheBtn) {
            bulkClearCacheBtn.addEventListener('click', () => this.bulkClearCache());
        }

        const bulkUpdateInfoBtn = document.getElementById('bulkUpdateInfoBtn');
        if (bulkUpdateInfoBtn) {
            bulkUpdateInfoBtn.addEventListener('click', () => this.bulkUpdateInfo());
        }

        const bulkDeleteBtn = document.getElementById('bulkDeleteBtn');
        if (bulkDeleteBtn) {
            bulkDeleteBtn.addEventListener('click', () => this.showBulkDeleteConfirmation());
        }

        // Rating editor
        document.getElementById('ratingEditForm')?.addEventListener('submit', (event) => this.handleRatingEditSubmit(event));
        document.getElementById('ratingEditCancel')?.addEventListener('click', () => this.closeRatingEditor());
        document.getElementById('ratingEditClose')?.addEventListener('click', () => this.closeRatingEditor());
        document.getElementById('ratingEditModal')?.addEventListener('mousedown', (event) => {
            if (event.target === event.currentTarget) this.closeRatingEditor();
        });
        ['ratingEditComment', 'ratingEditReview'].forEach((id) => {
            document.getElementById(id)?.addEventListener('input', () => this.updateRatingEditorCounters());
        });

        // Close on escape key
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.closeAddProviderKeyModal();
                if (this.ratingEditorId) this.closeRatingEditor();
            }
        });
    }

    showLoading() {
        const loading = document.getElementById('adminLoading');
        const content = document.getElementById('adminContent');
        
        if (loading) loading.style.display = 'flex';
        if (content) content.style.display = 'none';
    }

    setAdminAccessState(isAdmin) {
        this.isAdmin = Boolean(isAdmin);
        const adminContent = document.getElementById('adminContent');
        const sectionNav = document.getElementById('adminSectionNav');
        const display = this.isAdmin ? 'block' : 'none';

        if (adminContent) adminContent.style.display = display;
        if (sectionNav) sectionNav.style.display = display;
    }

    hideLoading() {
        const loading = document.getElementById('adminLoading');
        
        if (loading) loading.style.display = 'none';
        this.setAdminAccessState(this.isAdmin);
    }

    // The page-level block for states that replace the panel (no access, failed start).
    // Action results go through the shared Utils.showToast.
    showAccessError(message, { retry = false } = {}) {
        const errorDiv = document.getElementById('adminError');
        const errorText = document.getElementById('errorText');
        
        if (errorDiv && errorText) {
            errorText.textContent = message;
            errorDiv.style.display = 'flex';
            errorDiv.setAttribute('aria-hidden', 'false');
            errorDiv.querySelector('.admin-error-retry')?.remove();
            if (retry) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-sm admin-error-retry';
                button.textContent = 'Повторить';
                button.addEventListener('click', () => window.location.reload());
                errorDiv.appendChild(button);
            }
        }
        
        this.hideLoading();
    }

    clearAdminError() {
        const errorDiv = document.getElementById('adminError');
        const errorText = document.getElementById('errorText');

        if (errorDiv) {
            errorDiv.style.display = 'none';
            errorDiv.setAttribute('aria-hidden', 'true');
        }
        if (errorText) errorText.textContent = '';
    }

    // «Оценки каталога»: one row per rating. Every filter runs over all loaded ratings,
    // not over one page of the movies cache, and the pages are cut after filtering.
    /**
     * What this browser keeps is shown at once; when it is older than a day, or with `fresh`, the database's list follows.
     * @returns {Promise<boolean>} whether the asked list is on screen
     */
    async loadMovies({ fresh = false } = {}) {
        this.clearAdminError();
        // The names; a row shows what the rating itself holds until they come.
        void this.loadUsers();
        try {
            if (!this.ratings.length) this.showSkeletonRows(this.pagination.itemsPerPage);
            await this.cacheService.hydrate();
            const kept = this.cacheService.getCachedRatings();
            if (!this.ratings.length && kept?.length) this.setRatings(kept);
            if (kept && !fresh && this.cacheService.isCacheValid()) {
                if (!this.ratings.length) this.setRatings(kept);
                return true;
            }
            const ratings = await this.cacheService.attachMoviesToRatings(await this.cacheService.fetchAllRatings());
            this.cacheService.saveRatingsToCache(ratings);
            this.setRatings(ratings);
            return true;
        } catch (error) {
            console.error('Error loading ratings:', error);
            if (!this.ratings.length) this.renderMoviesError();
            Utils.showToast('Не удалось загрузить оценки. Повторите попытку.', 'error');
            return false;
        }
    }

    setRatings(ratings) {
        this.ratings = ratings;
        this.ratingsMap = this.cacheService.buildRatingsMap(ratings);
        this.populateRatingsUserFilter();
        this.applyMoviesFilters({ keepPage: true });
        const age = document.getElementById('dataAge');
        if (age) age.textContent = this.formatReadTime(this.cacheService.ratingsReadAt());
    }

    renderMoviesError() {
        this.renderTableState(
            'ratingsTableBody',
            7,
            'Не удалось загрузить оценки.',
            'Повторить',
            () => this.loadMovies()
        );
    }

    async changePage(action) {
        const pageCount = this.getRatingsPageCount();
        const current = this.pagination.currentPage;
        if (action === 'next') this.pagination.currentPage = Math.min(pageCount, current + 1);
        else if (action === 'prev') this.pagination.currentPage = Math.max(1, current - 1);
        else if (action === 'first') this.pagination.currentPage = 1;
        else if (action === 'last') this.pagination.currentPage = pageCount;
        if (this.pagination.currentPage === current) return;
        this.renderRatingsPage();
        document.querySelector('#pane-ratings .ratings-table-container')?.scrollTo?.({ top: 0 });
    }

    getRatingsPageCount() {
        return Math.max(1, Math.ceil(this.filteredRatings.length / this.pagination.itemsPerPage));
    }

    renderPagination() {
        const total = this.filteredRatings.length;
        const pageCount = this.getRatingsPageCount();
        const current = this.pagination.currentPage;
        const hasRows = this.displayedRatings.length > 0;
        const start = hasRows ? (current - 1) * this.pagination.itemsPerPage + 1 : 0;
        const end = hasRows ? start + this.displayedRatings.length - 1 : 0;

        const pageInfo = document.getElementById('paginationInfo');
        if (pageInfo) {
            pageInfo.innerHTML = `Показано <span id="range-start">${start}</span>–<span id="range-end">${end}</span> из ${total}`;
        }
        const pageNumbers = document.getElementById('page-numbers');
        if (pageNumbers) pageNumbers.textContent = `Страница ${current} из ${pageCount}`;

        const atStart = current <= 1;
        const atEnd = current >= pageCount;
        const setDisabled = (id, value) => {
            const button = document.getElementById(id);
            if (button) button.disabled = value;
        };
        setDisabled('first-page', atStart);
        setDisabled('prev-page', atStart);
        setDisabled('next-page', atEnd);
        setDisabled('last-page', atEnd);
    }

    getRatingUser(rating) {
        const user = this.usersMap.get(rating.userId) || rating.user || {};
        return {
            displayName: user.displayName || rating.userName || user.email || 'Пользователь без имени',
            email: user.email || '',
            photoURL: user.photoURL || rating.userPhoto || null
        };
    }

    getRatingMovie(rating) {
        const movie = rating.movie || {};
        return {
            title: movie.name || rating.movieTitle || 'Фильм без названия',
            year: movie.year || null,
            posterUrl: movie.posterUrl || rating.posterPath || ''
        };
    }

    getRatingTime(rating) {
        return this.timeOf(rating.updatedAt || rating.createdAt);
    }

    /** Milliseconds of a Firestore time in any of its forms (live, kept as JSON, ISO text), 0 when unknown. */
    timeOf(value) {
        if (value?.toMillis) return value.toMillis();
        if (Number.isFinite(value?.seconds)) return value.seconds * 1000;
        if (Number.isFinite(value?._seconds)) return value._seconds * 1000;
        const parsed = value ? new Date(value).getTime() : 0;
        return Number.isFinite(parsed) ? parsed : 0;
    }

    // The user list holds only people who have ratings, with their count, A to Z.
    populateRatingsUserFilter() {
        const select = document.getElementById('userFilter');
        if (!select) return;
        const counts = new Map();
        this.ratings.forEach((rating) => {
            if (rating.userId) counts.set(rating.userId, (counts.get(rating.userId) || 0) + 1);
        });
        const users = [...counts.entries()].map(([userId, count]) => {
            const rating = this.ratings.find((item) => item.userId === userId);
            const user = this.getRatingUser(rating);
            const label = user.email && user.email !== user.displayName
                ? `${user.displayName} · ${user.email}`
                : user.displayName;
            return { userId, count, label };
        }).sort((a, b) => a.label.localeCompare(b.label, 'ru'));

        if (this.ratingsFilters.userId && !counts.has(this.ratingsFilters.userId)) {
            this.ratingsFilters.userId = '';
        }

        select.replaceChildren(new Option(`Все пользователи (${this.ratings.length})`, ''));
        users.forEach(({ userId, count, label }) => {
            select.append(new Option(`${label} (${count})`, userId));
        });
        select.value = this.ratingsFilters.userId;
    }

    /** Every word of the search stands in one of the values; «ё» and «е» are the same letter. */
    matchesSearch(values, search) {
        const plain = text => text.toLocaleLowerCase('ru').replaceAll('ё', 'е');
        const haystack = plain(values.filter(Boolean).join('\n'));
        return plain(search).split(/\s+/).every(word => haystack.includes(word));
    }

    ratingMatchesSearch(rating, search) {
        if (!search) return true;
        const user = this.getRatingUser(rating);
        const movie = this.getRatingMovie(rating);
        return this.matchesSearch([movie.title, movie.year, rating.movieId, user.displayName, user.email, rating.userId, rating.comment], search);
    }

    applyMoviesFilters({ keepPage = false } = {}) {
        const { movieTitle: search, userId, ratingStatus } = this.ratingsFilters;

        this.filteredRatings = this.ratings
            .filter((rating) => {
                if (userId && rating.userId !== userId) return false;
                const hasComment = Boolean(rating.comment && String(rating.comment).trim());
                const hasReview = rating.hasReview === true;
                if (ratingStatus === 'commented' && !hasComment && !hasReview) return false;
                if (ratingStatus === 'reviewed' && !hasReview) return false;
                if (ratingStatus === 'plain' && (hasComment || hasReview)) return false;
                return this.ratingMatchesSearch(rating, search);
            })
            .sort((a, b) => this.getRatingTime(b) - this.getRatingTime(a));

        const visibleIds = new Set(this.filteredRatings.map((rating) => rating.id));
        this.selectedRatings.forEach((id) => {
            if (!visibleIds.has(id)) this.selectedRatings.delete(id);
        });

        if (!keepPage) this.pagination.currentPage = 1;
        this.pagination.currentPage = Math.min(this.pagination.currentPage, this.getRatingsPageCount());
        this.renderRatingsPage();
    }

    renderRatingsPage() {
        const { currentPage, itemsPerPage } = this.pagination;
        const start = (currentPage - 1) * itemsPerPage;
        this.displayedRatings = this.filteredRatings.slice(start, start + itemsPerPage);
        this.renderMovies();
        this.renderPagination();
        this.updateSelectionUI();
    }

    renderMovies() {
        const tableBody = document.getElementById('ratingsTableBody');
        const ratingsCount = document.getElementById('ratingsCount');
        if (!tableBody) return;

        if (ratingsCount) ratingsCount.textContent = this.formatShare(this.filteredRatings.length, this.ratings.length, ['оценка', 'оценки', 'оценок']);

        tableBody.innerHTML = '';
        if (this.displayedRatings.length === 0) {
            const message = this.ratings.length === 0 ? 'Оценок пока нет' : 'Под эти фильтры оценок нет';
            tableBody.innerHTML = `
                <tr>
                    <td colspan="7" class="admin-note admin-table-state-cell">${message}</td>
                </tr>
            `;
            return;
        }

        this.displayedRatings.forEach((rating) => tableBody.appendChild(this.createMovieRow(rating)));
    }

    createMovieRow(rating) {
        const row = document.createElement('tr');
        const isSelected = this.selectedRatings.has(rating.id);
        const user = this.getRatingUser(rating);
        const movie = this.getRatingMovie(rating);
        const comment = rating.comment ? String(rating.comment) : '';
        const truncatedComment = comment.length > 80 ? `${comment.substring(0, 80)}…` : comment;
        const reviewIndicator = rating.hasReview
            ? `<span class="tag" title="Рецензия: ${rating.reviewLength || 0} символов">Есть рецензия</span>`
            : '';
        const edited = rating.adminEditedAt ? '<span class="admin-rating-edited" title="Изменено администратором">изм.</span>' : '';
        const movieHref = `../movie-details/movie-details.html?movieId=${encodeURIComponent(rating.movieId)}`;

        row.dataset.ratingId = rating.id;
        if (isSelected) row.classList.add('selected');

        row.innerHTML = `
            <td class="col-checkbox">
                <input type="checkbox" class="admin-checkbox row-checkbox"
                       aria-label="Выбрать оценку"
                       data-rating-id="${this.escapeHtml(rating.id)}" ${isSelected ? 'checked' : ''}>
            </td>
            <td>
                <div class="movie-info">
                    ${movie.posterUrl ? `<img src="${this.escapeHtml(movie.posterUrl)}" alt="" class="movie-poster" loading="lazy">` : '<span class="movie-poster movie-poster--empty" aria-hidden="true"></span>'}
                    <div class="movie-info-text">
                        <a class="movie-title" href="${this.escapeHtml(movieHref)}">${this.escapeHtml(movie.title)}${movie.year ? ` (${this.escapeHtml(String(movie.year))})` : ''}</a>
                        <div class="admin-code">ID: ${this.escapeHtml(String(rating.movieId))}</div>
                    </div>
                </div>
            </td>
            <td>
                <div class="user-info">
                    ${Utils.avatarHtml(user.displayName, user.photoURL, 'user-avatar')}
                    <div>
                        <div class="user-name">${this.escapeHtml(user.displayName)}</div>
                        <div class="user-email">${this.escapeHtml(user.email)}</div>
                    </div>
                </div>
            </td>
            <td>
                <div class="rating-value">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                    </svg> ${this.escapeHtml(String(rating.rating ?? '—'))}
                </div>
            </td>
            <td>
                <div class="rating-comment" title="${this.escapeHtml(comment)}">
                    ${comment ? this.escapeHtml(truncatedComment) : '<span class="unrated-cell">—</span>'}
                    ${reviewIndicator}
                </div>
            </td>
            <td>
                <div class="rating-date">${this.formatAdminDate(rating.updatedAt || rating.createdAt)} ${edited}</div>
            </td>
            <td class="col-actions">
                <div class="admin-actions admin-actions--end">
                    <button type="button" class="btn btn-sm" data-rating-action="edit">Изменить</button>
                    <button type="button" class="btn btn-danger btn-sm" data-rating-action="delete">Удалить</button>
                </div>
            </td>
        `;

        row.querySelector('.movie-poster')?.addEventListener?.('error', (event) => {
            event.currentTarget.style.display = 'none';
        });
        row.querySelector('.row-checkbox')?.addEventListener('change', (event) => {
            this.handleCheckboxChange(rating.id, event.target.checked, row);
        });
        row.querySelector('[data-rating-action="edit"]')?.addEventListener('click', (event) => {
            this.openRatingEditor(rating.id, event.currentTarget);
        });
        row.querySelector('[data-rating-action="delete"]')?.addEventListener('click', (event) => {
            this.deleteSingleRating(rating.id, event.currentTarget);
        });

        return row;
    }

    showSkeletonRows(count) {
        const tableBody = document.getElementById('ratingsTableBody');
        if (!tableBody) return;

        tableBody.innerHTML = '';
        const rows = Math.min(count, 12);
        for (let i = 0; i < rows; i++) {
            const row = document.createElement('tr');
            row.className = 'skeleton-row';
            row.innerHTML = `
                <td class="col-checkbox">
                    <div class="skeleton skeleton-text short" style="width: 18px; height: 18px;"></div>
                </td>
                <td>
                    <div class="skeleton-movie">
                        <div class="skeleton skeleton-poster"></div>
                        <div>
                            <div class="skeleton skeleton-title"></div>
                            <div class="skeleton skeleton-subtitle"></div>
                        </div>
                    </div>
                </td>
                <td><div class="skeleton skeleton-avatar"></div></td>
                <td><div class="skeleton skeleton-text short"></div></td>
                <td><div class="skeleton skeleton-text long"></div></td>
                <td><div class="skeleton skeleton-text"></div></td>
                <td><div class="skeleton skeleton-text short"></div></td>
            `;
            tableBody.appendChild(row);
        }
    }

    // Selection management (by rating id)
    handleCheckboxChange(ratingId, isChecked, row) {
        if (isChecked) this.selectedRatings.add(ratingId);
        else this.selectedRatings.delete(ratingId);
        row?.classList.toggle('selected', isChecked);
        this.updateSelectionUI();
    }

    handleSelectAll(isChecked) {
        this.displayedRatings.forEach((rating) => {
            if (isChecked) this.selectedRatings.add(rating.id);
            else this.selectedRatings.delete(rating.id);
        });
        document.querySelectorAll('#ratingsTableBody .row-checkbox').forEach((checkbox) => {
            checkbox.checked = isChecked;
            checkbox.closest('tr')?.classList.toggle('selected', isChecked);
        });
        this.updateSelectionUI();
    }

    getSelectedRatings() {
        return this.ratings.filter((rating) => this.selectedRatings.has(rating.id));
    }

    getSelectedMovieIds() {
        return [...new Set(this.getSelectedRatings().map((rating) => rating.movieId))];
    }

    updateSelectionUI() {
        const selectedCount = this.selectedRatings.size;
        const counter = document.getElementById('selectionCounter');
        if (counter) counter.textContent = `Выбрано: ${selectedCount}`;

        const hasSelection = selectedCount > 0;
        const canWrite = this.isOnline;
        ['bulkClearCacheBtn', 'bulkUpdateInfoBtn', 'bulkDeleteBtn'].forEach((id) => {
            const button = document.getElementById(id);
            if (button) button.disabled = !hasSelection || !canWrite;
        });

        const pageIds = this.displayedRatings.map((rating) => rating.id);
        const allPageSelected = pageIds.length > 0 && pageIds.every((id) => this.selectedRatings.has(id));
        ['selectAllCheckbox', 'headerCheckbox'].forEach((id) => {
            const checkbox = document.getElementById(id);
            if (!checkbox) return;
            checkbox.checked = allPageSelected;
            checkbox.indeterminate = selectedCount > 0 && !allPageSelected;
        });
    }

    // UI state indicators
    updateOnlineStatus(isOnline) {
        this.isOnline = isOnline;
        this.updateOnlineIndicator();
        this.updateSelectionUI();
    }

    updateOnlineIndicator() {
        const indicator = document.getElementById('offlineIndicator');
        if (indicator) {
            indicator.style.display = this.isOnline ? 'none' : 'inline-flex';
        }
    }

    // Force refresh
    async forceRefresh() {
        if (!this.isOnline) {
            Utils.showToast('Нет подключения к интернету', 'warning');
            return;
        }

        await Utils.whilePending(document.getElementById('refreshDataBtn'), async () => {
            if (await this.loadMovies({ fresh: true })) Utils.showToast('Данные обновлены', 'success');
        });
    }

    // Writes the in-memory list back to the local cache after an edit or a deletion.
    persistRatingsCache() {
        this.ratingsMap = this.cacheService.buildRatingsMap(this.ratings);
        this.cacheService.saveRatingsToCache(this.ratings, this.cacheService.ratingsReadAt());
    }

    // Bulk operations
    async bulkClearCache() {
        const movieIds = this.getSelectedMovieIds();
        if (movieIds.length === 0) return;

        // Only what this browser keeps of the films: their pages are read anew. The ratings stay in the list.
        const movieCache = firebaseManager.getMovieCacheService();
        await Utils.whilePending(document.getElementById('bulkClearCacheBtn'), async () => {
            try {
                await Promise.all(movieIds.map(movieId => {
                    localStorage.removeItem(`kp_movie_${movieId}`);
                    return movieCache.removeLocalMovieCache(movieId);
                }));
                Utils.showToast(`Кэш в этом браузере очищен, фильмов: ${movieIds.length}`, 'success');
                this.selectedRatings.clear();
                this.renderRatingsPage();
            } catch (error) {
                console.error('Bulk clear cache error:', error);
                Utils.showToast('Не удалось очистить кэш. Повторите попытку.', 'error');
            }
        });
        this.updateSelectionUI();
    }

    async bulkUpdateInfo() {
        const check = this.cacheService.checkWriteAccess();
        if (!check.canWrite) {
            Utils.showToast(check.reason, 'warning');
            return;
        }

        const movieIds = this.getSelectedMovieIds();
        if (movieIds.length === 0) return;

        const btn = document.getElementById('bulkUpdateInfoBtn');
        if (btn) {
            btn.disabled = true;
            btn.dataset.idleHtml = btn.innerHTML;
        }

        try {
            const result = await this.adminService.bulkUpdateMoviesInfo(
                movieIds,
                this.currentUser.uid,
                (current, total) => {
                    if (btn) btn.textContent = `Обновляем ${current} из ${total}`;
                }
            );
            if (result.errors.length) Utils.showToast(`Обновлено фильмов: ${result.updated}, не удалось: ${result.errors.length}`, 'warning');
            else Utils.showToast(`Обновлено фильмов: ${result.updated}`, 'success');
            await this.loadMovies({ fresh: true });
        } catch (error) {
            console.error('Bulk update error:', error);
            Utils.showToast('Не удалось обновить фильмы. Повторите попытку.', 'error');
        } finally {
            if (btn) {
                if (btn.dataset.idleHtml) btn.innerHTML = btn.dataset.idleHtml;
                this.updateSelectionUI();
            }
        }
    }

    async showBulkDeleteConfirmation() {
        const count = this.selectedRatings.size;
        if (count === 0 || this.bulkDeleteInFlight) return;
        this.bulkDeleteInFlight = true;
        try {
            const users = new Set(this.getSelectedRatings().map((rating) => rating.userId));
            const confirmed = await ConfirmDialog.confirm({
                title: 'Подтверждение удаления',
                message: [
                    `Будут удалены выбранные оценки: ${count}`,
                    `Пользователей: ${users.size}`,
                    '',
                    'Вместе с оценкой пропадают её комментарий и рецензия. Фильмы и оценки других людей остаются.',
                    '',
                    'Это действие необратимо.'
                ].join('\n'),
                confirmLabel: 'Удалить',
                danger: true
            });
            if (confirmed) await this.confirmBulkDelete();
        } finally {
            this.bulkDeleteInFlight = false;
        }
    }

    async confirmBulkDelete() {
        const check = this.cacheService.checkWriteAccess();
        if (!check.canWrite) {
            Utils.showToast(check.reason, 'warning');
            return;
        }

        const ratingIds = [...this.selectedRatings];
        if (ratingIds.length === 0) return;

        const deleteBtn = document.getElementById('bulkDeleteBtn');
        this.setDeleteButtonBusy(deleteBtn, true);

        try {
            const result = await this.adminService.bulkDeleteRatingsAsAdmin(ratingIds, this.currentUser.uid);
            const deleted = new Set(result.deletedIds);
            this.ratings = this.ratings.filter((rating) => !deleted.has(rating.id));
            deleted.forEach((id) => this.selectedRatings.delete(id));
            this.persistRatingsCache();
            this.populateRatingsUserFilter();
            this.applyMoviesFilters({ keepPage: true });

            if (result.errors.length) {
                Utils.showToast(`Удалено оценок: ${deleted.size}, не удалось: ${result.errors.length}`, 'warning');
            } else {
                Utils.showToast(`Удалено оценок: ${deleted.size}`, 'success');
            }
        } catch (error) {
            console.error('Bulk delete error:', error);
            Utils.showToast(`Ошибка удаления: ${error.message}`, 'error');
        } finally {
            this.setDeleteButtonBusy(deleteBtn, false);
            this.updateSelectionUI();
        }
    }

    async deleteSingleRating(ratingId, button) {
        const rating = this.ratings.find((item) => item.id === ratingId);
        if (!rating || button?.disabled) return;
        const user = this.getRatingUser(rating);
        const movie = this.getRatingMovie(rating);
        const confirmed = await ConfirmDialog.confirm({
            title: 'Удалить оценку?',
            message: `${user.displayName} — «${movie.title}», оценка ${rating.rating}.\nКомментарий и рецензия удалятся вместе с ней. Это действие необратимо.`,
            confirmLabel: 'Удалить',
            danger: true
        });
        if (!confirmed) return;

        const check = this.cacheService.checkWriteAccess();
        if (!check.canWrite) {
            Utils.showToast(check.reason, 'warning');
            return;
        }

        this.setDeleteButtonBusy(button, true);
        try {
            await this.adminService.deleteRatingAsAdmin(ratingId, this.currentUser.uid);
            this.ratings = this.ratings.filter((item) => item.id !== ratingId);
            this.selectedRatings.delete(ratingId);
            this.persistRatingsCache();
            this.populateRatingsUserFilter();
            this.applyMoviesFilters({ keepPage: true });
            Utils.showToast('Оценка удалена', 'success');
        } catch (error) {
            console.error('Delete rating error:', error);
            this.setDeleteButtonBusy(button, false);
            Utils.showToast('Не удалось удалить оценку. Повторите попытку.', 'error');
        }
    }

    // Editor: the review is not kept in the local cache, so it is read fresh before editing.
    async openRatingEditor(ratingId, trigger) {
        const rating = this.ratings.find((item) => item.id === ratingId);
        const modal = document.getElementById('ratingEditModal');
        if (!rating || !modal) return;

        this.ratingEditorTrigger = trigger || document.activeElement;
        this.ratingEditorId = ratingId;
        const user = this.getRatingUser(rating);
        const movie = this.getRatingMovie(rating);
        const form = document.getElementById('ratingEditForm');
        const subtitle = document.getElementById('ratingEditSubtitle');
        const valueSelect = document.getElementById('ratingEditValue');
        const comment = document.getElementById('ratingEditComment');
        const review = document.getElementById('ratingEditReview');
        const submit = document.getElementById('ratingEditSubmit');

        form?.reset();
        this.setRatingEditorError('');
        if (subtitle) subtitle.textContent = `${user.displayName} — «${movie.title}»`;
        if (valueSelect) valueSelect.value = String(rating.rating || '');
        if (comment) comment.value = rating.comment || '';
        if (review) {
            review.value = '';
            review.disabled = true;
            review.placeholder = 'Загружаем рецензию…';
        }
        if (submit) submit.disabled = true;
        modal.style.display = 'flex';
        valueSelect?.focus();

        try {
            const fresh = await this.adminService.getRatingForAdmin(ratingId);
            if (this.ratingEditorId !== ratingId) return;
            if (!fresh) {
                this.setRatingEditorError('Оценка уже удалена.');
                return;
            }
            if (valueSelect) valueSelect.value = String(fresh.rating || '');
            if (comment) comment.value = fresh.comment || '';
            if (review) review.value = typeof fresh.review === 'string' ? fresh.review : '';
            this.ratingEditorOriginalReview = typeof fresh.review === 'string' ? fresh.review : null;
            this.ratingEditorOriginalComment = fresh.comment || '';
            if (submit) submit.disabled = false;
        } catch (error) {
            console.error('Load rating for edit error:', error);
            this.setRatingEditorError('Не удалось загрузить оценку. Закройте окно и попробуйте ещё раз.');
        } finally {
            if (review && this.ratingEditorId === ratingId) {
                review.disabled = false;
                review.placeholder = 'Рецензии нет';
            }
            this.updateRatingEditorCounters();
        }
    }

    closeRatingEditor() {
        const modal = document.getElementById('ratingEditModal');
        if (modal) modal.style.display = 'none';
        this.ratingEditorId = null;
        this.ratingEditorOriginalReview = null;
        this.ratingEditorOriginalComment = null;
        this.setRatingEditorError('');
        this.ratingEditorTrigger?.focus?.();
        this.ratingEditorTrigger = null;
    }

    setRatingEditorError(message) {
        const box = document.getElementById('ratingEditError');
        if (!box) return;
        box.hidden = !message;
        box.textContent = message || '';
    }

    updateRatingEditorCounters() {
        [['ratingEditComment', 'ratingEditCommentCount', 500], ['ratingEditReview', 'ratingEditReviewCount', 5000]]
            .forEach(([fieldId, counterId, max]) => {
                const field = document.getElementById(fieldId);
                const counter = document.getElementById(counterId);
                if (field && counter) counter.textContent = `${field.value.length} / ${max}`;
            });
    }

    async handleRatingEditSubmit(event) {
        event.preventDefault();
        const ratingId = this.ratingEditorId;
        const rating = this.ratings.find((item) => item.id === ratingId);
        if (!rating) return;

        const check = this.cacheService.checkWriteAccess();
        if (!check.canWrite) {
            this.setRatingEditorError(check.reason);
            return;
        }

        const value = Number(document.getElementById('ratingEditValue')?.value);
        const comment = (document.getElementById('ratingEditComment')?.value || '').replace(/\r\n?/g, '\n').trim();
        const review = (document.getElementById('ratingEditReview')?.value || '').replace(/\r\n?/g, '\n').trim();
        if (!Number.isInteger(value) || value < 1 || value > 10) {
            this.setRatingEditorError('Оценка должна быть от 1 до 10.');
            return;
        }
        if (comment.length > 500) {
            this.setRatingEditorError('Комментарий длиннее 500 символов.');
            return;
        }
        if (review.length > 5000) {
            this.setRatingEditorError('Рецензия длиннее 5000 символов.');
            return;
        }

        const changes = { rating: value, comment };
        const originalReview = this.ratingEditorOriginalReview;
        if (review !== (originalReview || '').trim()) changes.review = review;

        const submit = document.getElementById('ratingEditSubmit');
        if (submit) {
            submit.disabled = true;
            submit.textContent = 'Сохраняем…';
        }
        try {
            const saved = await this.adminService.updateRatingAsAdmin(ratingId, changes, this.currentUser.uid);
            Object.assign(rating, {
                rating: value,
                comment,
                adminEditedAt: { seconds: Math.floor(Date.now() / 1000) },
                updatedAt: { seconds: Math.floor(Date.now() / 1000) }
            });
            if ('review' in changes) {
                rating.hasReview = review.length > 0;
                rating.reviewLength = Array.from(review).length;
            }
            if (saved?.ratingSource) rating.ratingSource = saved.ratingSource;
            this.persistRatingsCache();
            this.applyMoviesFilters({ keepPage: true });
            this.closeRatingEditor();
            Utils.showToast('Оценка сохранена', 'success');
        } catch (error) {
            console.error('Update rating error:', error);
            this.setRatingEditorError(error?.code === 'permission-denied'
                ? 'Firestore не разрешил правку. Проверьте, что новые правила опубликованы.'
                : 'Не удалось сохранить. Повторите попытку.');
        } finally {
            if (submit) {
                submit.disabled = false;
                submit.textContent = 'Сохранить';
            }
        }
    }

    async clearMovieCache(movieId, movieData) {
        if (!movieId) return;

        const movieTitle = movieData?.name || 'фильм без названия';

        if (!(await ConfirmDialog.confirm({ title: `Очистить кэш для фильма «${movieTitle}»?`, message: 'Все сохранённые данные этого фильма будут удалены из Firestore и localStorage.', confirmLabel: 'Очистить', danger: true }))) {
            return;
        }

        try {
            // Show loading indicator on the button
            const buttons = document.querySelectorAll(`.btn-clear-cache[data-movie-id="${movieId}"]`);
            buttons.forEach(btn => {
                btn.disabled = true;
                btn.textContent = 'Очистка…';
            });

            await this.adminService.clearMovieCacheAsAdmin(movieId, this.currentUser.uid);

            // Show success message
            Utils.showToast(`Кэш очищен: «${movieTitle}»`, 'success');

            // Reset button state
            buttons.forEach(btn => {
                btn.disabled = false;
                btn.textContent = 'Очистить кэш';
            });
        } catch (error) {
            console.error('Error clearing movie cache:', error);
            
            // Reset button state
            const buttons = document.querySelectorAll(`.btn-clear-cache[data-movie-id="${movieId}"]`);
            buttons.forEach(btn => {
                btn.disabled = false;
                btn.textContent = 'Очистить кэш';
            });

            Utils.showToast('Не удалось очистить кэш. Повторите попытку.', 'error');
        }
    }

    initReports() {
        if (typeof firebaseManager === 'undefined' || !firebaseManager.isInitialized) return;
        
        let pendingList = document.getElementById('pendingReportsList');
        let resolvedList = document.getElementById('resolvedReportsList');
        if (!pendingList || !resolvedList) return;
        
        if (typeof this.unsubscribeReports === 'function') {
            this.unsubscribeReports();
            this.unsubscribeReports = null;
        }
        this.unsubscribeReports = firebaseManager.listenToReports(
            (reports) => this.renderReports(reports),
            (error) => this.renderReportsError(error)
        );
        if (!this._reportsPageHideBound) {
            this._reportsPageHideBound = true;
            window.addEventListener('pagehide', () => {
                if (typeof this.unsubscribeReports === 'function') {
                    this.unsubscribeReports();
                    this.unsubscribeReports = null;
                }
            }, { once: true });
        }
    }

    /** The subscription is over: what is on screen stays, the overview offers to open it again. */
    renderReportsError(error) {
        console.error('Error loading reports:', error);
        this.reportsLoadFailed = true;
        this.renderOverview?.();
        if (this.reportsLoaded) return;
        for (const id of ['pendingReportsList', 'resolvedReportsList']) {
            const list = document.getElementById(id);
            list.innerHTML = '<div class="admin-note"><p>Не удалось загрузить репорты.</p><button class="btn btn-sm" type="button">Повторить</button></div>';
            list.querySelector('button').addEventListener('click', () => {
                document.querySelectorAll('.reports-list').forEach(other => { other.innerHTML = '<div class="admin-note">Загрузка репортов…</div>'; });
                this.initReports();
            });
        }
    }

    renderReports(reports) {
        const pendingList = document.getElementById('pendingReportsList');
        const resolvedList = document.getElementById('resolvedReportsList');
        const countSpan = document.getElementById('reportsCount');
        const pendingCountBadge = document.getElementById('pendingReportsCount');
        const resolvedCountBadge = document.getElementById('resolvedReportsCount');
        
        if (!pendingList || !resolvedList) return;
        
        const pending = reports.filter(r => r.status === 'pending');
        const resolved = reports.filter(r => r.status === 'resolved');
        
        if (countSpan) countSpan.textContent = this.formatRussianCount(reports.length, 'репорт', 'репорта', 'репортов');
        if (pendingCountBadge) pendingCountBadge.textContent = pending.length;
        if (resolvedCountBadge) resolvedCountBadge.textContent = resolved.length;
        const navReports = document.getElementById('adminNavReportsCount');
        if (navReports) {
            navReports.textContent = pending.length > 0 ? String(pending.length) : '';
            navReports.dataset.tone = pending.length > 0 ? 'danger' : '';
        }
        this.reports = reports;
        this.pendingReports = pending;
        this.reportsLoaded = true;
        this.reportsLoadFailed = false;

        this.renderReportsList(pendingList, pending, true);
        this.renderReportsList(resolvedList, resolved, false);
        this.renderOverview?.();
    }

    renderReportsList(container, reports, isPending) {
        if (reports.length === 0) {
            container.innerHTML = '<div class="admin-note">Нет репортов</div>';
            return;
        }
        container.replaceChildren(...reports.map(report => this.createReportCard(report, isPending)));
    }

    // A report is written by any visitor, so every field of it is escaped, the picture is
    // shown only from an https address and the page is linked only when it is a page.
    createReportCard(report, isPending) {
        const card = document.createElement('div');
        card.className = 'card report-card';
        const link = (href, text) => (href
            ? `<a href="${this.escapeHtml(href)}" target="_blank" rel="noopener" class="report-url">${this.escapeHtml(text)}</a>`
            : `<span class="report-url">${this.escapeHtml(text)}</span>`);
        const person = userId => link(Utils.profileUrl(userId), this.findUser(userId)?.displayName || (this.usersReadAt ? 'удалённый аккаунт' : 'аккаунт'));
        const page = this.reportPage(report);
        const isAboutReview = report.targetType === 'rating-review';
        const photoUrl = /^https:\/\//.test(report.photoUrl || '') ? this.escapeHtml(report.photoUrl) : '';

        card.innerHTML = `
            <div class="report-header">
                <span class="report-date">${report.createdAt ? this.formatAdminDate(report.createdAt, true) : 'Недавно'}</span>
                <span class="report-from">${report.userId ? person(report.userId) : 'Гость'}</span>
            </div>
            ${isAboutReview ? `<div class="report-target">Жалоба на рецензию, автор ${person(report.targetAuthorId)}</div>` : ''}
            <div class="report-text">${this.escapeHtml(report.text)}</div>
            ${photoUrl ? `<button class="report-photo" type="button" aria-label="Открыть снимок"><img src="${photoUrl}" alt=""></button>` : ''}
            <div class="report-actions">
                <span class="report-page" title="${this.escapeHtml(report.pageUrl)}">${link(page.href, page.label)}</span>
                ${isPending ? '<button class="btn btn-sm btn-resolve" type="button">Решено</button>' : '<button class="btn btn-sm btn-reopen" type="button">Вернуть</button>'}
                <button class="btn btn-danger btn-sm btn-report-delete" type="button">Удалить</button>
            </div>
        `;

        card.querySelector('.report-photo')?.addEventListener('click', () => ImageLightbox.show(report.photoUrl));
        const move = card.querySelector('.btn-resolve, .btn-reopen');
        // The card itself moves to the other column: the subscription shows the change at once.
        move.addEventListener('click', () => Utils.whilePending(move, () => firebaseManager
            .updateReportStatus(report.id, isPending ? 'resolved' : 'pending')
            .catch(() => Utils.showToast('Не удалось изменить репорт. Повторите попытку.', 'error'))));
        const remove = card.querySelector('.btn-report-delete');
        remove.addEventListener('click', async () => {
            if (!(await ConfirmDialog.confirm({ title: 'Удалить репорт?', message: 'Репорт и приложенный скриншот будут удалены.', confirmLabel: 'Удалить', danger: true }))) return;
            await Utils.whilePending(remove, () => firebaseManager
                .deleteReport(report.id, report.photoPath)
                .catch(() => Utils.showToast('Не удалось удалить репорт. Повторите попытку.', 'error')));
        });
        return card;
    }

    /**
     * The page a report was sent from, by its own name («movie-details?movieId=301»): the address in the report begins
     * with the ID the extension had in that browser, so the link leads to the same page here. About a review it is the
     * film's page at that review.
     */
    reportPage({ pageUrl, targetType, targetMovieId, targetRatingId }) {
        const url = URL.parse(pageUrl);
        if (targetType === 'rating-review') {
            return { label: 'Открыть рецензию', href: `${Utils.filmUrl({ movieId: targetMovieId })}&reviewId=${encodeURIComponent(targetRatingId)}` };
        }
        if (url?.protocol === 'chrome-extension:') {
            const address = url.pathname + url.search + url.hash;
            return { label: address.split('/').at(-1).replace('.html', ''), href: chrome.runtime.getURL(address) };
        }
        return { label: pageUrl || 'Страница неизвестна', href: url?.protocol === 'https:' ? url.href : '' };
    }

    initTmdbFallbacks() {
        this.tmdbFallbackService = (typeof TmdbFallbackQueueService !== 'undefined')
            ? new TmdbFallbackQueueService(firebaseManager)
            : null;
        this.idMappingService = (typeof IdMappingService !== 'undefined')
            ? new IdMappingService(null, null, firebaseManager)
            : null;
        this.kinopoiskService = (typeof KinopoiskService !== 'undefined')
            ? new KinopoiskService()
            : null;

        this.activeQueueFilter = 'all';
        this.unmappedQueueData = [];
        this.initIdentityAi?.();

        // «Следующее действие» jumps to the queue.
        document.getElementById('startIdentityWorkflowBtn')?.addEventListener('click', () => {
            document.getElementById('tmdbFocusWorkspace')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            document.querySelector('#tmdbUnmappedList .identity-queue-item.is-active')?.focus({ preventScroll: true });
        });

        // Queue filter bar buttons
        const filterBtns = document.querySelectorAll('#tmdbQueueFilterBar [data-filter]');
        filterBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                filterBtns.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
                this.activeQueueFilter = btn.dataset.filter || 'all';
                this.applyQueueFiltersAndRender();
            });
        });

        // Refresh button
        const refreshBtn = document.getElementById('refreshTmdbFallbacksBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => this.loadTmdbFallbacks());
        }

        // Clear unmapped queue button
        const clearQueueBtn = document.getElementById('clearUnmappedQueueBtn');
        if (clearQueueBtn) {
            clearQueueBtn.addEventListener('click', async () => {
                if (!(await ConfirmDialog.confirm({ title: 'Очистить очередь TMDB?', message: 'Локальная очередь несмаппленных тайтлов TMDB будет очищена.', confirmLabel: 'Очистить', danger: true }))) return;
                if (this.idMappingService) {
                    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                        await new Promise(res => chrome.storage.local.remove([this.idMappingService.UNMAPPED_QUEUE_KEY], res));
                    }
                    await this.loadTmdbFallbacks();
                    Utils.showToast('Очередь TMDB очищена', 'success');
                }
            });
        }

        // Export JSON button
        const exportBtn = document.getElementById('exportManualMappingsBtn');
        if (exportBtn) {
            exportBtn.addEventListener('click', async () => {
                try {
                    if (!this.idMappingService) this.idMappingService = new IdMappingService();
                    const jsonStr = await this.idMappingService.exportManualMappingsJson();
                    const blob = new Blob([jsonStr], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `tmdb-kp-mappings-${new Date().toISOString().slice(0, 10)}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                    Utils.showToast('Файл экспорта успешно скачан', 'success');
                } catch (err) {
                    console.error('Export error:', err);
                    Utils.showToast(`Ошибка экспорта: ${err.message}`, 'error');
                }
            });
        }

        const publishManualMappingsBtn = document.getElementById('publishManualMappingsBtn');
        if (publishManualMappingsBtn) {
            publishManualMappingsBtn.addEventListener('click', async () => {
                if (!this.idMappingService) this.idMappingService = new IdMappingService(null, null, firebaseManager);
                let preview;
                try {
                    preview = await this.idMappingService.getLocalManualMappingPublicationPreview();
                } catch (error) {
                    console.error('Error preparing local mapping publication:', error);
                    Utils.showToast(`Не удалось подготовить публикацию: ${error.message}`, 'error');
                    return;
                }
                if (preview.total === 0) {
                    Utils.showToast('Локальных связей для публикации нет.', 'info');
                    return;
                }
                const invalidHint = preview.invalid > 0 ? ` Некорректных записей: ${preview.invalid}.` : '';
                if (!(await ConfirmDialog.confirm({ title: `Опубликовать ${preview.total} ручных связей?`, message: `Локальные ручные связи попадут в общую базу. Конфликтующие записи не будут перезаписаны.${invalidHint}`, confirmLabel: 'Опубликовать' }))) return;

                publishManualMappingsBtn.disabled = true;
                publishManualMappingsBtn.textContent = 'Публикация…';
                try {
                    const result = await this.idMappingService.publishLocalManualMappings();
                    const conflictText = result.conflicts.length > 0 ? ` Конфликтов: ${result.conflicts.length}.` : '';
                    const invalidText = result.invalid.length > 0 ? ` Некорректных: ${result.invalid.length}.` : '';
                    Utils.showToast(`Проверено: ${result.total}; опубликовано: ${result.published}; уже общие: ${result.alreadyShared}.${conflictText}${invalidText}`, 'success');
                    await this.loadTmdbFallbacks();
                } catch (error) {
                    console.error('Error publishing local manual mappings:', error);
                    Utils.showToast(`Не удалось опубликовать связи: ${error.message}`, 'error');
                } finally {
                    publishManualMappingsBtn.disabled = false;
                    publishManualMappingsBtn.textContent = 'Опубликовать локальные связи';
                }
            });
        }

        // Import JSON button and file picker
        const importBtn = document.getElementById('importManualMappingsBtn');
        const importFile = document.getElementById('importManualMappingsFile');
        if (importBtn && importFile) {
            importBtn.addEventListener('click', () => importFile.click());
            importFile.addEventListener('change', async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                    if (!this.idMappingService) this.idMappingService = new IdMappingService();
                    const text = await file.text();
                    const res = await this.idMappingService.importManualMappingsJson(text);
                    if (res.errors && res.errors.length > 0) {
                        Utils.showToast(`Импортировано: ${res.imported}. Ошибок: ${res.errors.length}`, 'warning');
                        console.warn('Import warnings/errors:', res.errors);
                    } else {
                        Utils.showToast(`Импортировано привязок: ${res.imported}`, 'success');
                    }
                    importFile.value = '';
                    await this.loadTmdbFallbacks();
                } catch (err) {
                    console.error('Import error:', err);
                    Utils.showToast(`Ошибка импорта: ${err.message}`, 'error');
                    importFile.value = '';
                }
            });
        }

        // Quick manual mapping form submit. A manual relationship must first
        // show a real Kinopoisk candidate; direct save would be unreviewable.
        const quickForm = document.getElementById('quickManualMappingForm');
        if (quickForm) {
            quickForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const mediaType = document.getElementById('manualMapMediaType')?.value || 'tv';
                const tmdbInput = document.getElementById('manualMapTmdbId')?.value || '';
                const kpInput = document.getElementById('manualMapKpId')?.value || '';
                const titleInput = document.getElementById('manualMapTitle')?.value || '';

                const tmdbId = this.extractNumericId(tmdbInput);
                const kpId = this.extractNumericId(kpInput);

                if (!tmdbId) {
                    Utils.showToast('Укажите числовой TMDB ID или ссылку на TMDB', 'warning');
                    return;
                }
                if (!kpId) {
                    Utils.showToast('Укажите числовой Kinopoisk ID или ссылку на Кинопоиск', 'warning');
                    return;
                }

                await this.verifyQuickManualMapping({
                    form: quickForm,
                    mediaType,
                    tmdbId,
                    kpId,
                    submittedTitle: titleInput.trim()
                });
            });
        }

        // The queue loads with the overview or when «Проверка ID» opens (AdminWorkspace.js).
    }

    renderIdentityWorkspaceSummary(counts) {
        const summaryEl = document.getElementById('identityWorkspaceSummary');
        const startBtn = document.getElementById('startIdentityWorkflowBtn');
        const total = Number(counts?.all) || 0;
        let summary = 'Всё связано: проверять нечего.';
        if (total > 0) {
            const parts = [];
            if (counts.home) parts.push(`Главная: ${counts.home}${counts.critical ? ` (топ-12: ${counts.critical})` : ''}`);
            if (counts.ratings) parts.push(`оценки: ${counts.ratings}`);
            summary = `${total} ${this.pluralizeTask(total)} — ${parts.join(', ')}. Автопроверка разбирает очередь сама; вам остаются только спорные.`;
        }
        if (summaryEl) summaryEl.textContent = summary;
        if (startBtn) {
            startBtn.hidden = total === 0;
            startBtn.textContent = 'К очереди';
        }
    }

    pluralizeTask(count) {
        return Utils.selectRussianPlural(count, ['задача', 'задачи', 'задач']);
    }

    async verifyQuickManualMapping({ form, mediaType, tmdbId, kpId, submittedTitle }) {
        const preview = document.getElementById('quickManualMappingPreview');
        const submitBtn = form?.querySelector('button[type="submit"]');
        if (!preview || !submitBtn) return;

        submitBtn.disabled = true;
        submitBtn.textContent = 'Проверяем…';
        preview.innerHTML = '<div class="admin-notice">Загружаем карточку Кинопоиска для проверки.</div>';

        try {
            if (!this.idMappingService) this.idMappingService = new IdMappingService();
            if (!this.kinopoiskService) this.kinopoiskService = new KinopoiskService();

            const kpMovie = await this.kinopoiskService.getMovieById(kpId);
            const resolvedKpId = Number(kpMovie?.kinopoiskId || kpMovie?.id);
            if (!kpMovie || !Number.isInteger(resolvedKpId) || resolvedKpId <= 0) {
                throw new Error('Фильм или сериал с таким ID не найден на Кинопоиске');
            }

            const kpType = kpMovie.type || '';
            const isCompatible = this.idMappingService.isCompatibleType(mediaType, kpType, kpMovie);
            const kpYear = Number(kpMovie.year) || null;
            const candidateTitle = kpMovie.name || kpMovie.alternativeName || `Кинопоиск #${resolvedKpId}`;
            const posterUrl = kpMovie.posterUrl || (typeof kpMovie.poster === 'string' ? kpMovie.poster : kpMovie.poster?.url) || '';
            const sourceTitle = submittedTitle || `TMDB #${tmdbId}`;
            const compatibilityText = isCompatible
                ? `Типы совместимы: ${mediaType} и ${kpType || 'не указан'}.`
                : `Типы не совпадают: TMDB ${mediaType}, Кинопоиск ${kpType || 'не указан'}.`;
            const yearText = kpYear ? `Год в Кинопоиске: ${kpYear}.` : 'Год в Кинопоиске не указан.';

            preview.innerHTML = `
                <article class="card identity-verification-card" aria-label="Проверка кандидата Кинопоиска">
                    <div class="identity-verification-heading">
                        <div>
                            <h4>${this.escapeHtml(candidateTitle)}</h4>
                        </div>
                        <a class="btn btn-sm" href="https://www.kinopoisk.ru/film/${resolvedKpId}/" target="_blank" rel="noopener noreferrer">Открыть Кинопоиск</a>
                    </div>
                    <div class="identity-verification-content">
                        ${posterUrl ? `<img class="identity-verification-poster" src="${this.escapeHtml(posterUrl)}" alt="Постер: ${this.escapeHtml(candidateTitle)}">` : ''}
                        <dl class="identity-verification-details">
                            <div><dt>Связь</dt><dd>${this.escapeHtml(sourceTitle)} · TMDB ${mediaType}:${tmdbId}</dd></div>
                            <div><dt>Кандидат</dt><dd>Кинопоиск ${resolvedKpId}${kpYear ? ` · ${kpYear}` : ''}</dd></div>
                            <div><dt>Проверка типа</dt><dd class="${isCompatible ? 'identity-verification-pass' : 'identity-verification-fail'}">${this.escapeHtml(compatibilityText)}</dd></div>
                            <div><dt>Данные</dt><dd>${this.escapeHtml(yearText)}</dd></div>
                        </dl>
                    </div>
                    <div class="identity-verification-actions">
                        ${isCompatible
                            ? '<button class="btn btn-primary identity-confirm-manual-mapping" type="button">Подтвердить связь</button>'
                            : '<p class="admin-alert">Подтверждение заблокировано: выберите совместимый тип медиа или другой ID Кинопоиска.</p>'}
                    </div>
                </article>
            `;

            const confirmBtn = preview.querySelector('.identity-confirm-manual-mapping');
            if (confirmBtn) {
                confirmBtn.addEventListener('click', async () => {
                    confirmBtn.disabled = true;
                    confirmBtn.textContent = 'Сохраняем…';
                    try {
                        await this.idMappingService.setManualMapping(mediaType, tmdbId, resolvedKpId, {
                            title: candidateTitle,
                            year: kpYear,
                            kpType
                        });
                        Utils.showToast(`Связь сохранена: TMDB ${mediaType}:${tmdbId} → Кинопоиск ${resolvedKpId}`, 'success');
                        form.reset();
                        preview.innerHTML = '';
                        await this.loadTmdbFallbacks();
                    } catch (error) {
                        console.error('Error saving verified manual mapping:', error);
                        Utils.showToast(`Ошибка сохранения связи: ${error.message}`, 'error');
                        confirmBtn.disabled = false;
                        confirmBtn.textContent = 'Подтвердить связь';
                    }
                });
            }
        } catch (error) {
            console.error('Error verifying quick manual mapping:', error);
            preview.innerHTML = `<div class="admin-alert">Не удалось проверить кандидата: ${this.escapeHtml(error.message)}</div>`;
        } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Проверить кандидата';
        }
    }

    extractNumericId(input) {
        if (!input) return null;
        const str = String(input).trim();
        if (/^\d+$/.test(str)) return Number(str);
        const match = str.match(/(?:film|movie|series|tv|id)\/(\d+)/i) || str.match(/(\d{3,10})/);
        if (match && match[1]) return Number(match[1]);
        return null;
    }

    async loadTmdbFallbacks() {
        const unmappedList = document.getElementById('tmdbUnmappedList');
        const manualList = document.getElementById('tmdbManualMappingsList');

        if (unmappedList && !this.identityTasks) unmappedList.innerHTML = '<div class="admin-note">Загрузка очереди…</div>';
        if (manualList) manualList.innerHTML = '<div class="admin-note">Загрузка списка привязок…</div>';

        try {
            if (!this.idMappingService) this.idMappingService = new IdMappingService();
            if (!this.tmdbFallbackService && typeof TmdbFallbackQueueService !== 'undefined') {
                this.tmdbFallbackService = new TmdbFallbackQueueService(firebaseManager);
            }

            const [unmappedQueue, manualMappings, pendingRatings] = await Promise.all([
                this.idMappingService ? this.idMappingService.getUnmappedQueue() : Promise.resolve([]),
                this.idMappingService ? this.idMappingService.getManualMappings() : Promise.resolve([]),
                this.tmdbFallbackService ? this.tmdbFallbackService.getPendingItems().catch(err => {
                    console.warn('[Admin] Could not load the ratings queue:', err);
                    return [];
                }) : Promise.resolve([])
            ]);

            this.unmappedQueueData = unmappedQueue || [];
            this.pendingImdbItems = pendingRatings || [];
            // One queue: Home titles without a Kinopoisk card and Kinopoisk films without an IMDb ID.
            this.identityTasks = IdentityAiJudgeService.buildQueueTasks(this.unmappedQueueData, this.pendingImdbItems);
            const counts = IdentityAiJudgeService.countQueueTasks(this.identityTasks);

            const setCount = (id, value) => {
                const el = document.getElementById(id);
                if (el) el.textContent = value;
            };
            setCount('filterCountAll', counts.all);
            setCount('filterCountCritical', counts.critical);
            setCount('filterCountHome', counts.home);
            setCount('filterCountRatings', counts.ratings);
            setCount('filterCountSnoozed', counts.snoozed);
            setCount('tmdbFallbacksCount', `${counts.all} ${this.pluralizeTask(counts.all)}`);
            const navTmdbCountBadge = document.getElementById('adminNavTmdbCount');
            if (navTmdbCountBadge) {
                navTmdbCountBadge.textContent = counts.all > 0 ? String(counts.all) : '';
                navTmdbCountBadge.dataset.tone = counts.all > 0 ? 'warning' : '';
            }
            this.identityCounts = { ...counts, total: counts.all };
            this.identityLoadFailed = false;
            this.renderOverview?.();

            this.renderIdentityWorkspaceSummary(counts);
            this.applyQueueFiltersAndRender();
            this.renderManualMappingsList(manualMappings || []);
            this.maybeStartIdentityAutoRun?.();
        } catch (error) {
            console.error('Error loading the identity queue:', error);
            this.identityLoadFailed = true;
            this.renderOverview?.();
            if (unmappedList) unmappedList.innerHTML = `<div class="admin-note">Ошибка: ${this.escapeHtml(error.message)}</div>`;
            if (manualList) manualList.innerHTML = `<div class="admin-note">Ошибка: ${this.escapeHtml(error.message)}</div>`;
        }
    }

    applyQueueFiltersAndRender() {
        const filter = this.activeQueueFilter || 'all';
        const filtered = (this.identityTasks || []).filter((task) => {
            if (filter === 'snoozed') return task.deferred;
            if (task.deferred) return false;
            if (filter === 'critical') return task.kind === 'home' && task.priority === 'CRITICAL';
            if (filter === 'home') return task.kind === 'home';
            if (filter === 'ratings') return task.kind === 'ratings';
            return true; // 'all'
        });
        this.renderTmdbUnmappedList(IdentityAiJudgeService.sortQueueTasks(filtered));
    }

    // «Проверка ID»: the queue on the left, one title at a time on the right.
    // A link is saved only after the Kinopoisk card was inspected and the admin confirmed it.
    renderTmdbUnmappedList(unmappedItems) {
        const container = document.getElementById('tmdbUnmappedList');
        if (!container) return;
        const items = Array.isArray(unmappedItems) ? unmappedItems : [];
        this.identityQueueItems = items;

        if (!items.length) {
            const filterLabel = this.activeQueueFilter === 'snoozed' ? 'Отложенных тайтлов нет.' : 'В этой категории нечего проверять.';
            container.innerHTML = `<div class="admin-note">${filterLabel}</div>`;
            this.selectedIdentityKey = null;
            this.renderIdentityTask(null);
            return;
        }

        const sectionNames = { films: 'Фильмы', series: 'Сериалы', cartoons: 'Мультфильмы', anime: 'Аниме', featured: 'Витрина Главной' };
        container.replaceChildren(...items.map((item) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'identity-queue-item';
            button.dataset.key = item.key;
            const isRatings = item.kind === 'ratings';
            const section = item.section || (item.mediaType === 'tv' ? 'series' : 'films');
            const where = isRatings ? 'Оценки · нужен IMDb' : `Главная · ${sectionNames[section] || this.escapeHtml(section)}`;
            const fallbackTitle = isRatings ? `Кинопоиск ${item.kinopoiskId}` : `TMDB ${item.tmdbId}`;
            const poster = item.posterUrl
                ? `<img class="identity-queue-poster" src="${this.escapeHtml(item.posterUrl)}" alt="" loading="lazy">`
                : '<span class="identity-queue-poster identity-queue-poster--empty" aria-hidden="true"></span>';
            button.innerHTML = `
                ${poster}
                <span class="identity-queue-text">
                    <span class="identity-queue-title">${this.escapeHtml(item.title || item.originalTitle || fallbackTitle)}</span>
                    <span class="identity-queue-meta">${item.year ? `${this.escapeHtml(String(item.year))} · ` : ''}${where}</span>
                </span>
                ${item.priority === 'CRITICAL' ? '<span class="tag" title="Влияет на топ-12 Главной">Топ-12</span>' : ''}
                ${item.aiNote?.verdict === 'uncertain' ? `<span class="tag" title="ИИ не уверен: ${this.escapeHtml(item.aiNote.reason || 'без причины')}">ИИ?</span>` : ''}
            `;
            button.querySelector('img')?.addEventListener('error', (event) => {
                event.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: 'identity-queue-poster identity-queue-poster--empty' }));
            });
            button.addEventListener('click', () => this.selectIdentityTask(item.key, { focus: true }));
            return button;
        }));

        const stillListed = items.some((item) => item.key === this.selectedIdentityKey);
        const refocus = this.identityRefocus === true;
        this.identityRefocus = false;
        this.selectIdentityTask(stillListed ? this.selectedIdentityKey : items[0].key, { focus: refocus });
    }

    selectIdentityTask(key, { focus = false } = {}) {
        const items = this.identityQueueItems || [];
        const item = items.find((candidate) => candidate.key === key) || null;
        this.selectedIdentityKey = item ? item.key : null;
        document.querySelectorAll('#tmdbUnmappedList .identity-queue-item').forEach((button) => {
            const isActive = button.dataset.key === this.selectedIdentityKey;
            button.classList.toggle('is-active', isActive);
            if (isActive) button.setAttribute('aria-current', 'true');
            else button.removeAttribute('aria-current');
        });
        this.renderIdentityTask(item);
        if (item && focus) {
            document.getElementById('identityTaskKpInput')?.focus({ preventScroll: true });
            document.querySelector(`#tmdbUnmappedList .identity-queue-item[data-key="${CSS.escape(item.key)}"]`)?.scrollIntoView({ block: 'nearest' });
        }
    }

    advanceIdentityTask() {
        const items = this.identityQueueItems || [];
        const index = items.findIndex((item) => item.key === this.selectedIdentityKey);
        const next = items[index + 1] || items[0];
        // The queue reloads right after a decision; keep the keyboard in the next task.
        this.identityRefocus = true;
        if (next && next.key !== this.selectedIdentityKey) this.selectIdentityTask(next.key, { focus: true });
    }

    renderIdentityTask(item) {
        const panel = document.getElementById('tmdbTaskPanel');
        if (!panel) return;
        if (!item) {
            panel.innerHTML = '<p class="admin-note">Очередь пуста. Задачи появятся, когда Главная встретит фильм без связи с Кинопоиском или карточке Кинопоиска не хватит IMDb ID.</p>';
            return;
        }
        // Kinopoisk films without an IMDb ID have their own panel (AdminIdentityAi.js).
        if (item.kind === 'ratings') {
            this.renderRatingsIdentityTask?.(item, panel);
            return;
        }

        const items = this.identityQueueItems || [];
        const position = items.findIndex((candidate) => candidate.key === item.key) + 1;
        const sectionNames = { films: 'Фильмы', series: 'Сериалы', cartoons: 'Мультфильмы', anime: 'Аниме', featured: 'Витрина Главной' };
        const priorityNames = { CRITICAL: 'Топ-12 Главной', HIGH: 'Высокий приоритет', MEDIUM: 'Средний приоритет' };
        const section = item.section || (item.mediaType === 'tv' ? 'series' : 'films');
        const tags = [];
        if (priorityNames[item.priority]) tags.push(`<span class="tag${item.priority === 'CRITICAL' ? ' tag--warning' : ''}">${priorityNames[item.priority]}</span>`);
        tags.push(`<span class="tag">${sectionNames[section] || this.escapeHtml(section)}</span>`);
        if (Number.isInteger(item.productRank) && item.productRank > 0) tags.push(`<span class="tag" title="Позиция в витрине Главной">Витрина #${item.productRank}</span>`);
        if (Number.isInteger(item.tmdbRank) && item.tmdbRank > 0) tags.push(`<span class="tag" title="Позиция в ответе TMDB">TMDB #${item.tmdbRank}</span>`);
        if (Number(item.popularity) > 50 || Number(item.voteCount) > 100) tags.push('<span class="tag">Популярный</span>');
        if (item.timesSeen >= 2) tags.push(`<span class="tag">Встречался ${item.timesSeen} раз</span>`);

        const title = item.title || item.originalTitle || `TMDB ${item.tmdbId}`;
        const tmdbUrl = `https://www.themoviedb.org/${item.mediaType === 'tv' ? 'tv' : 'movie'}/${encodeURIComponent(item.tmdbId)}`;
        const kpSearchUrl = `https://www.kinopoisk.ru/index.php?kp_query=${encodeURIComponent(item.title || item.originalTitle || '')}`;
        const poster = item.posterUrl
            ? `<img class="identity-task-poster" src="${this.escapeHtml(item.posterUrl)}" alt="">`
            : '<div class="identity-task-poster identity-task-poster--empty" aria-hidden="true">Нет постера</div>';
        const subtitle = [
            item.originalTitle && item.originalTitle !== item.title ? this.escapeHtml(item.originalTitle) : '',
            item.year ? this.escapeHtml(String(item.year)) : '',
            `TMDB ${this.escapeHtml(item.mediaType)}:${this.escapeHtml(String(item.tmdbId))}`
        ].filter(Boolean).join(' · ');

        panel.innerHTML = `
            <div class="identity-task-head">
                ${poster}
                <div class="identity-task-info">
                    <div class="admin-tags">${tags.join('')}</div>
                    <h4 class="identity-task-title">${this.escapeHtml(title)}</h4>
                    <p class="identity-task-sub">${subtitle}</p>
                    <div class="identity-task-links">
                        <a href="${tmdbUrl}" target="_blank" rel="noopener noreferrer">Карточка TMDB ↗</a>
                        <a href="${kpSearchUrl}" target="_blank" rel="noopener noreferrer">Искать на Кинопоиске ↗</a>
                    </div>
                </div>
            </div>
            <form class="identity-task-form" novalidate>
                <label class="form-label" for="identityTaskKpInput">Kinopoisk ID или ссылка</label>
                <div class="identity-task-row">
                    <input type="text" id="identityTaskKpInput" class="form-input" autocomplete="off" spellcheck="false" placeholder="например, 1143242">
                    <button class="btn btn-primary btn-verify-action" type="submit">Проверить</button>
                    <button class="btn identity-task-find" type="button">Подобрать</button>
                </div>
                <p class="admin-hint">Enter проверяет карточку, затем «Подтвердить» сохраняет связь. «Подобрать» ищет на Кинопоиске по названию и тратит запрос из квоты.</p>
            </form>
            <div class="identity-candidates" hidden></div>
            <div class="tmdb-preview-container identity-task-preview" hidden></div>
            <div class="identity-task-footer">
                <button class="btn btn-snooze-action" type="button" title="Отложить тайтл на 7 дней: страницы на Кинопоиске ещё нет">Нет страницы на КП</button>
                <button class="btn identity-task-next" type="button"${items.length < 2 ? ' disabled' : ''}>Следующий ›</button>
                <span class="identity-task-progress">${position} из ${items.length}</span>
            </div>
        `;

        panel.querySelector('.identity-task-poster')?.addEventListener('error', (event) => {
            event.currentTarget.replaceWith(Object.assign(document.createElement('div'), {
                className: 'identity-task-poster identity-task-poster--empty',
                textContent: 'Нет постера'
            }));
        });

        const form = panel.querySelector('.identity-task-form');
        const input = panel.querySelector('#identityTaskKpInput');
        const verifyBtn = panel.querySelector('.btn-verify-action');
        const preview = panel.querySelector('.identity-task-preview');

        form.addEventListener('submit', (event) => {
            event.preventDefault();
            this.inspectIdentityCandidate(item, input.value, { verifyBtn, preview });
        });
        panel.querySelector('.identity-task-find').addEventListener('click', (event) => {
            this.findIdentityCandidates(item, event.currentTarget, panel.querySelector('.identity-candidates'), (kpId) => {
                input.value = String(kpId);
                this.inspectIdentityCandidate(item, input.value, { verifyBtn, preview });
            });
        });
        panel.querySelector('.identity-task-next').addEventListener('click', () => this.advanceIdentityTask());
        this.attachIdentityAi?.(item, panel, { input, verifyBtn, preview, title });
        panel.querySelector('.btn-snooze-action').addEventListener('click', async (event) => {
            const btn = event.currentTarget;
            try {
                btn.disabled = true;
                await this.idMappingService.snoozeUnmappedQueueItem(item.key, 7, 'no-kp-page');
                Utils.showToast(`«${title}» отложен на 7 дней: страницы на Кинопоиске ещё нет`, 'success');
                this.advanceIdentityTask();
                await this.loadTmdbFallbacks();
            } catch (err) {
                console.error('Error snoozing unmapped item:', err);
                Utils.showToast(`Не удалось отложить тайтл: ${err.message}`, 'error');
                btn.disabled = false;
            }
        });
    }

    async findIdentityCandidates(item, button, box, onPick) {
        const query = (item.title || item.originalTitle || '').trim();
        if (!query || !box) return;
        if (!this.kinopoiskService) this.kinopoiskService = new KinopoiskService();
        button.disabled = true;
        box.hidden = false;
        box.innerHTML = '<p class="identity-candidates-state">Ищем на Кинопоиске…</p>';
        try {
            const data = await this.kinopoiskService.searchMovies(query, 1, 6, { cardsOnly: true });
            const docs = (data?.docs || [])
                .map((movie) => ({
                    kpId: Number(movie.kinopoiskId || movie.id),
                    name: movie.name || movie.alternativeName || movie.enName || 'Без названия',
                    original: movie.alternativeName || movie.enName || '',
                    year: Number(movie.year) || null,
                    poster: movie.posterUrl || movie.poster?.previewUrl || movie.poster?.url || ''
                }))
                .filter((movie) => Number.isSafeInteger(movie.kpId) && movie.kpId > 0)
                .slice(0, 5);
            if (!docs.length) {
                box.innerHTML = '<p class="identity-candidates-state">Ничего не нашлось. Найдите тайтл по ссылке «Искать на Кинопоиске» и вставьте его ID.</p>';
                return;
            }
            const tmdbYear = Number(item.year) || null;
            const original = (item.originalTitle || '').trim().toLowerCase();
            box.replaceChildren(...docs.map((movie) => {
                const yearMatch = tmdbYear && movie.year ? Math.abs(tmdbYear - movie.year) <= 1 : null;
                const titleMatch = original && movie.original ? movie.original.trim().toLowerCase() === original : null;
                const checks = [];
                if (yearMatch !== null) checks.push(`<span class="tag tag--${yearMatch ? 'success' : 'danger'}">${yearMatch ? 'год совпадает' : 'другой год'}</span>`);
                if (titleMatch !== null) checks.push(`<span class="tag${titleMatch ? ' tag--success' : ''}">${titleMatch ? 'оригинальное название совпадает' : 'другое оригинальное название'}</span>`);
                const candidate = document.createElement('button');
                candidate.type = 'button';
                candidate.className = 'identity-candidate';
                candidate.innerHTML = `
                    ${movie.poster ? `<img class="identity-candidate-poster" src="${this.escapeHtml(Utils.pictureAt(movie.poster, 40))}" alt="" loading="lazy">` : '<span class="identity-candidate-poster" aria-hidden="true"></span>'}
                    <span class="identity-candidate-text">
                        <span class="identity-candidate-title">${this.escapeHtml(movie.name)}${movie.year ? ` <span class="identity-candidate-year">${movie.year}</span>` : ''}</span>
                        <span class="identity-candidate-meta">KP ${movie.kpId}${movie.original ? ` · ${this.escapeHtml(movie.original)}` : ''}</span>
                        <span class="admin-tags">${checks.join('')}</span>
                    </span>
                    <span class="identity-candidate-pick">Проверить</span>
                `;
                candidate.addEventListener('click', () => onPick(movie.kpId));
                return candidate;
            }));
        } catch (error) {
            console.warn('[Admin] Kinopoisk candidate search failed:', error);
            box.innerHTML = '<p class="identity-candidates-state">Поиск Кинопоиска не ответил. Попробуйте позже или вставьте ID вручную.</p>';
        } finally {
            button.disabled = false;
        }
    }

    async inspectIdentityCandidate(item, rawValue, { verifyBtn, preview }) {
        const kpId = this.extractNumericId(rawValue);
        if (!kpId) {
            Utils.showToast('Введите числовой Kinopoisk ID или ссылку на Кинопоиск', 'warning');
            return;
        }
        const mediaType = item.mediaType;
        const tmdbYear = Number(item.year) || null;
        verifyBtn.disabled = true;
        verifyBtn.textContent = 'Проверяем…';
        preview.hidden = false;
        preview.innerHTML = '<p class="identity-candidates-state">Запрашиваем карточку Кинопоиска…</p>';

        try {
            if (!this.kinopoiskService) this.kinopoiskService = new KinopoiskService();
            const kpMovie = await this.kinopoiskService.getMovieById(kpId);
            const resolvedKpId = Number(kpMovie?.kinopoiskId || kpMovie?.id);
            if (!kpMovie || !Number.isInteger(resolvedKpId) || resolvedKpId <= 0) {
                throw new Error('Фильм или сериал с таким ID не найден на Кинопоиске');
            }
            const kpType = kpMovie.type || (mediaType === 'tv' ? 'tv-series' : 'movie');
            const kpYear = Number(kpMovie.year) || null;
            const isCompatible = this.idMappingService.isCompatibleType(mediaType, kpType, kpMovie);
            const yearDiff = tmdbYear && kpYear ? Math.abs(tmdbYear - kpYear) : 0;
            const kpTitle = kpMovie.name || kpMovie.alternativeName || `КП ${resolvedKpId}`;
            const kpPoster = kpMovie.posterUrl || (typeof kpMovie.poster === 'string' ? kpMovie.poster : kpMovie.poster?.url) || '';
            const genres = Array.isArray(kpMovie.genres)
                ? kpMovie.genres.map((genre) => (typeof genre === 'string' ? genre : genre?.name)).filter(Boolean).slice(0, 3).join(', ')
                : '';
            const checks = [
                `<span class="tag tag--${isCompatible ? 'success' : 'danger'}">${isCompatible ? 'тип совпадает' : `другой тип: TMDB ${this.escapeHtml(mediaType)}, КП ${this.escapeHtml(kpType)}`}</span>`
            ];
            if (tmdbYear && kpYear) {
                checks.push(`<span class="tag tag--${yearDiff <= 1 ? 'success' : yearDiff > 3 ? 'danger' : 'warning'}">${yearDiff === 0 ? 'год совпадает' : `год: TMDB ${tmdbYear}, КП ${kpYear}`}</span>`);
            }

            preview.innerHTML = `
                <div class="identity-verdict">
                    ${kpPoster ? `<img class="identity-candidate-poster" src="${this.escapeHtml(kpPoster)}" alt="">` : '<span class="identity-candidate-poster" aria-hidden="true"></span>'}
                    <div class="identity-candidate-text">
                        <span class="identity-candidate-title">${this.escapeHtml(kpTitle)}${kpYear ? ` <span class="identity-candidate-year">${kpYear}</span>` : ''}</span>
                        <span class="identity-candidate-meta">KP ${resolvedKpId}${kpMovie.alternativeName && kpMovie.alternativeName !== kpMovie.name ? ` · ${this.escapeHtml(kpMovie.alternativeName)}` : ''}${genres ? ` · ${this.escapeHtml(genres)}` : ''}</span>
                        <span class="admin-tags">${checks.join('')}</span>
                        <a class="admin-link" href="https://www.kinopoisk.ru/film/${resolvedKpId}/" target="_blank" rel="noopener noreferrer">Открыть на Кинопоиске ↗</a>
                    </div>
                    <button class="btn btn-primary btn-confirm-action" type="button">Подтвердить связь</button>
                </div>
            `;
            preview.querySelector('img')?.addEventListener('error', (event) => {
                event.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: 'identity-candidate-poster' }));
            });

            const confirmBtn = preview.querySelector('.btn-confirm-action');
            confirmBtn.addEventListener('click', async () => {
                try {
                    confirmBtn.disabled = true;
                    confirmBtn.textContent = 'Сохраняем…';
                    await this.idMappingService.setManualMapping(mediaType, item.tmdbId, resolvedKpId, {
                        title: kpMovie.name || kpMovie.alternativeName || '',
                        year: kpYear,
                        kpType
                    });
                    Utils.showToast(`Связь сохранена: «${item.title || item.tmdbId}» → КП ${resolvedKpId}`, 'success');
                    this.advanceIdentityTask();
                    await this.loadTmdbFallbacks();
                } catch (err) {
                    console.error('Error confirming manual mapping:', err);
                    Utils.showToast(`Не удалось сохранить связь: ${err.message}`, 'error');
                    confirmBtn.disabled = false;
                    confirmBtn.textContent = 'Подтвердить связь';
                }
            });
            confirmBtn.focus();
        } catch (err) {
            console.error('Error verifying KP ID:', err);
            preview.innerHTML = `<p class="identity-candidates-state" data-tone="danger">Проверка не удалась: ${this.escapeHtml(err.message)}</p>`;
        } finally {
            verifyBtn.disabled = false;
            verifyBtn.textContent = 'Проверить';
        }
    }

    renderManualMappingsList(manualMappings) {
        const container = document.getElementById('tmdbManualMappingsList');
        if (!container) return;
        container.innerHTML = '';

        if (!manualMappings || manualMappings.length === 0) {
            container.innerHTML = `
                <div class="empty-state empty-state--sm">
                                        <div class="empty-state-title">Нет пользовательских привязок</div>
                    <div class="empty-state-text">Здесь появятся связи TMDB → Кинопоиск, созданные вручную.</div>
                </div>
            `;
            return;
        }

        const table = document.createElement('table');
        table.className = 'tmdb-mappings-table';
        table.innerHTML = `
            <thead>
                <tr>
                    <th>Тайтл / Название</th>
                    <th>Тип</th>
                    <th>TMDB ID</th>
                    <th>Kinopoisk ID</th>
                    <th>Дата привязки</th>
                    <th class="col-actions">Действие</th>
                </tr>
            </thead>
            <tbody></tbody>
        `;

        const tbody = table.querySelector('tbody');

        manualMappings.forEach(item => {
            const tr = document.createElement('tr');
            const dateStr = this.formatAdminDate(item.resolvedAt);

            tr.innerHTML = `
                <td>
                    ${this.escapeHtml(item.title || `TMDB #${item.tmdbId}`)}
                    ${item.year ? `<span class="identity-candidate-year">(${item.year})</span>` : ''}
                    ${item.resolvedBy === 'ai' ? `<span class="tag" title="${this.escapeHtml(`Связал ИИ (${item.ai?.model || 'DeepSeek'}, уверенность ${Math.round((item.ai?.confidence || 0) * 100)}%)${item.ai?.reason ? `: ${item.ai.reason}` : ''}`)}">ИИ</span>` : ''}
                </td>
                <td><span class="tag">${item.mediaType}</span></td>
                <td><code class="admin-code">${item.tmdbId}</code></td>
                <td><a href="https://www.kinopoisk.ru/film/${item.kpId}/" target="_blank" rel="noopener noreferrer" class="admin-link">${item.kpId} ↗</a></td>
                <td class="rating-date">${dateStr}</td>
                <td class="col-actions">
                    <button class="btn btn-danger btn-sm btn-delete-manual-mapping" data-media-type="${item.mediaType}" data-tmdb-id="${item.tmdbId}" type="button">
                        Отвязать
                    </button>
                </td>
            `;

            tbody.appendChild(tr);
        });

        container.appendChild(table);

        // Delete mapping listener
        container.querySelectorAll('.btn-delete-manual-mapping').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!(await ConfirmDialog.confirm({ title: 'Удалить ручную привязку?', message: '', confirmLabel: 'Удалить', danger: true }))) return;
                const mediaType = btn.dataset.mediaType;
                const tmdbId = btn.dataset.tmdbId;
                try {
                    await this.idMappingService.removeManualMapping(mediaType, tmdbId);
                    Utils.showToast('Привязка удалена', 'success');
                    await this.loadTmdbFallbacks();
                } catch (err) {
                    console.error('Error deleting mapping:', err);
                    Utils.showToast(`Ошибка: ${err.message}`, 'error');
                }
            });
        });
    }

    withTimeout(promise, ms) {
        let timer = null;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('ADMIN_CHECK_TIMEOUT')), ms);
        });
        return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    }

    // Firestore Timestamp, its cached {seconds} form, a number or a string; '—' when unknown.
    formatAdminDate(value, withTime = false) {
        let date = null;
        if (value?.toDate) date = value.toDate();
        else if (Number.isFinite(value?.seconds)) date = new Date(value.seconds * 1000);
        else if (Number.isFinite(value?._seconds)) date = new Date(value._seconds * 1000);
        else if (value) date = new Date(value);
        if (!date || Number.isNaN(date.getTime())) return '—';
        return withTime
            ? date.toLocaleString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
            : date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    escapeHtml(text) {
        if (!text) return '';
        return Utils.escapeHtml(text);
    }
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    window.adminPanel = new AdminPanelManager();
});
