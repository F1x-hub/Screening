// «Пользователи», «Заявки» and «Репорты»: the search, the tabs and the pages run over every account; a decision
// changes the lists in place and can be taken back; a deleted account leaves them all; a report names its page and its author.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const AdminService = require('../src/shared/services/AdminService.js');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const adminJs = read('src/pages/admin/admin.js');
const adminHtml = read('src/pages/admin/admin.html');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const DAY = 86400000;

function createPanel({ kept = null, keptAt = 0 } = {}) {
    const { window } = new JSDOM(adminHtml.replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://page.test/' });
    window.eval('window.CSS ||= { escape: value => value };');
    window.chrome = { runtime: { getURL: address => 'chrome-extension://here/' + address.replace(/^\//, '') } };
    window.eval(read('src/shared/utils/Utils.js'));
    window.eval(read('src/shared/services/AdminRatingsCacheService.js'));
    window.eval(adminJs.slice(0, adminJs.lastIndexOf('// Initialize when DOM is loaded')).replace(/ {8}this\.init\(\);\n/, '') + '\nwindow.__Panel = AdminPanelManager;');
    const panel = new window.__Panel();
    const toasts = [];
    window.Utils.showToast = (message, type, duration, options = {}) => { toasts.push({ message, type, ...options }); };
    const calls = { counts: [], decisions: [] };
    Object.assign(panel, {
        currentUser: { uid: 'admin' },
        cacheService: new window.AdminRatingsCacheService({ db: null }),
        adminService: {
            getUserActivityCounts: async userId => { calls.counts.push(userId); return { ratingsCount: 3, collectionCount: 1 }; },
            batchUpdateUserApprovalStatus: async (userIds, status) => { calls.decisions.push([[...userIds], status]); }
        }
    });
    if (kept) panel.cacheService.saveUsersToCache(kept, keptAt);
    const text = selector => window.document.querySelector(selector).textContent.trim().replace(/\s+/g, ' ');
    const shown = () => [...window.document.querySelectorAll('#usersTableBody tr[data-user-id]')].map(row => row.dataset.userId);
    return { window, panel, toasts, calls, text, shown, $: selector => window.document.querySelector(selector) };
}

/** 45 accounts: person-0 joined last; person-40 has no date; person-7 waits, person-8 is blocked. */
const people = () => Array.from({ length: 45 }, (_, index) => ({
    id: 'person-' + index,
    displayName: index === 30 ? 'Алёна Котова' : 'Участник ' + index,
    email: 'p' + index + '@example.test',
    approvalStatus: { 7: 'pending', 8: 'rejected' }[index] || 'approved',
    ...(index === 40 ? {} : { createdAt: new Date(Date.UTC(2026, 10, 30) - index * DAY).toISOString() })
}));

async function testWholeListIsSearched() {
    const { panel, text, shown, calls, $ } = createPanel();
    panel.adminService.getUsers = async () => people();
    assert.equal(await panel.loadUsers(), true);
    await tick();
    assert.equal(shown().length, 20);
    assert.equal(shown()[0], 'person-0', 'the newest account stands first');
    assert.equal(text('#usersCount'), '45 пользователей');
    assert.equal(text('#user-page-numbers'), 'Страница 1 из 3');
    assert.match(text('#usersAge'), /^Обновлено в \d\d:\d\d$/);

    panel.changeUserPage('next');
    panel.changeUserPage('next');
    assert.equal(shown().at(-1), 'person-40', 'an account without a date is there too, at the end');
    assert.equal(text('#usersPaginationInfo'), 'Показано 41–45 из 45');
    assert.equal($('#user-next-page').disabled, true);

    panel.userSearchTerm = 'котова алена';
    panel.applyUserFilters();
    assert.deepEqual(shown(), ['person-30'], 'the search finds somebody from another page, whatever the order of words, «е» for «ё»');
    assert.equal(text('#usersCount'), '1 из 45 пользователей');
    panel.userSearchTerm = '';
    panel.userStatusFilter = 'rejected';
    panel.applyUserFilters();
    assert.deepEqual(shown(), ['person-8']);
    panel.userStatusFilter = 'pending';
    panel.applyUserFilters();
    assert.deepEqual(shown(), ['person-7']);
    assert.equal(text('#userStatusCountPending'), '1', 'the queue follows the list');
    await tick();

    calls.counts.length = 0;
    panel.userStatusFilter = 'all';
    panel.applyUserFilters();
    await tick();
    assert.equal(calls.counts.some(id => ['person-7', 'person-8', 'person-30'].includes(id)), false, 'counters already asked for are kept');
}

async function testKeptListComesFirst() {
    const kept = [{ id: 'person-1', displayName: 'Прежнее имя', approvalStatus: 'approved', ratingsCount: 12, collectionCount: 2, countedAt: Date.now() - 2 * DAY, createdAt: { seconds: 1700000000 } }];
    const { panel, text, shown, calls } = createPanel({ kept, keptAt: Date.now() - 3 * DAY });
    let answer;
    panel.adminService.getUsers = () => new Promise((resolve, reject) => { answer = { resolve, reject }; });
    let count;
    panel.adminService.getUserActivityCounts = userId => { calls.counts.push(userId); return new Promise(resolve => { count = resolve; }); };
    const loading = panel.loadUsers();
    assert.equal(panel.loadUsers(), loading, 'one request at a time');
    await tick();
    assert.deepEqual(shown(), ['person-1']);
    assert.match(text('#usersAge'), /^Обновлено \d+ \S+ в \d\d:\d\d$/, 'a list of another day says which');
    assert.match(text('#usersTableBody'), /12/, 'the last known counters stand until the new ones come');
    assert.deepEqual(calls.counts, ['person-1'], 'counters older than a day are asked for again');
    count({ ratingsCount: 3, collectionCount: 1 });
    await tick();
    assert.equal(panel.usersMap.get('person-1').ratingsCount, 3);
    answer.resolve(people());
    await loading;
    assert.equal(shown().length, 20);
    assert.equal(panel.usersMap.get('person-1').ratingsCount, 3, 'the counters move over to the new list');
    assert.equal(calls.counts.filter(id => id === 'person-1').length, 1);

    panel.adminService.getUsers = async () => { throw new Error('offline'); };
    assert.equal(await panel.loadUsers(), false);
    assert.equal(shown().length, 20, 'a failed refresh takes nothing away');
}

/** The queue opened by its own address: the list of all accounts has not been read. */
async function testQueueAlone() {
    const { panel, toasts, text } = createPanel();
    panel.adminService.getPendingApprovals = async () => people().slice(0, 3).map(user => ({ ...user, approvalStatus: 'pending' }));
    await panel.loadApprovals();
    panel.selectedApprovalIds.add('person-0').add('person-1');
    panel.updateBatchApproveButton();
    await panel.handleBatchApprove();
    assert.equal(text('#approvalsCount'), '1 заявка');
    await toasts.at(-1).onAction();
    assert.equal(text('#approvalsCount'), '3 заявки', '«Отменить» needs no list of accounts');
    assert.ok(panel.pendingUsers.every(user => user.approvalStatus === 'pending'));
}

async function testDecisions() {
    const { panel, toasts, calls, text, shown, $ } = createPanel();
    const accounts = people();
    accounts[9].approvalStatus = accounts[10].approvalStatus = 'pending';
    panel.adminService.getUsers = async () => accounts;
    await panel.loadUsers();
    assert.equal(text('#approvalsCount'), '3 заявки');

    panel.selectedApprovalIds.add('person-9').add('person-10');
    panel.updateBatchApproveButton();
    assert.equal($('#batchApproveBtn').disabled, false);
    await panel.handleBatchApprove();
    assert.deepEqual(calls.decisions.pop(), [['person-9', 'person-10'], 'approved']);
    assert.equal(toasts.at(-1).message, 'Одобрено заявок: 2');
    assert.equal(text('#approvalsCount'), '1 заявка');
    assert.equal(text('#batchApproveBtn'), 'Одобрить выбранные (0)', 'the button keeps its own label');
    assert.equal($('#batchApproveBtn').disabled, true);
    assert.equal(panel.usersMap.get('person-9').approvalStatus, 'approved');

    await toasts.at(-1).onAction();
    assert.deepEqual(calls.decisions.pop(), [['person-9', 'person-10'], 'pending']);
    assert.equal(text('#approvalsCount'), '3 заявки', '«Отменить» puts them back');

    panel.selectUser('person-7');
    const reject = $('#userDetailPanel [data-action="reject"]');
    reject.click();
    assert.equal(reject.getAttribute('aria-busy'), 'true', 'the pressed button answers at once');
    await tick();
    assert.deepEqual(calls.decisions.pop(), [['person-7'], 'rejected']);
    assert.equal(toasts.at(-1).message, 'Аккаунт «Участник 7» отклонён');
    assert.ok($('#userDetailPanel [data-action="approve"]'), 'the card offers what is left to do');
    await toasts.at(-1).onAction();
    assert.equal(toasts.at(-1).message, 'Аккаунт «Участник 7» снова ждёт решения');

    panel.adminService.batchUpdateUserApprovalStatus = async () => { throw new Error('denied'); };
    await panel.handleUserApprovalAction('person-3', 'reject', $('#refreshUsersBtn'));
    assert.deepEqual([toasts.at(-1).message, toasts.at(-1).type], ['Не удалось изменить статус. Повторите попытку.', 'error']);
    assert.equal(panel.usersMap.get('person-3').approvalStatus, 'approved');
    assert.ok(shown().length);
}

async function testDeletedAccountLeavesEverything() {
    const { panel, text } = createPanel();
    panel.adminService.getUsers = async () => people();
    await panel.loadUsers();
    const readAt = Date.now() - 5 * 60000;
    const ratings = ['person-7', 'person-2', 'person-7'].map((userId, index) => ({ id: 'r' + index, userId, movieId: 300 + index, rating: 7 }));
    panel.cacheService.saveRatingsToCache(ratings, readAt);
    panel.setRatings(ratings);
    assert.equal(text('#ratingsCount'), '3 оценки');
    assert.match(text('#ratingsTableBody'), /Участник 7/, 'the names come from the list of accounts');
    panel.forgetUser('person-7');
    assert.equal(text('#approvalsCount'), '0 заявок');
    assert.equal(text('#usersCount'), '44 пользователя');
    assert.equal(text('#ratingsCount'), '1 оценка');
    assert.deepEqual(Array.from(panel.cacheService.getCachedRatings(), rating => rating.id), ['r1']);
    assert.equal(panel.cacheService.ratingsReadAt(), readAt, 'the rest is as old as it was');
    assert.equal(panel.cacheService.getCachedUsers().length, 44);
}

async function testReports() {
    const { panel, window, $ } = createPanel();
    const answers = [];
    window.firebaseManager = {
        isInitialized: true,
        listenToReports: (onReports, onError) => { answers.push({ onReports, onError }); return () => {}; },
        updateReportStatus: async (...call) => { answers.push(call); }
    };
    panel.usersMap = new Map([['u1', { id: 'u1', displayName: 'Аня <b>' }], ['u2', { id: 'u2', displayName: 'Борис' }]]);
    panel.initReports();
    answers.at(-1).onError(new Error('closed'));
    assert.match($('#pendingReportsList').textContent, /Не удалось загрузить репорты/);
    $('#pendingReportsList button').click();
    assert.equal(answers.length, 2, '«Повторить» subscribes again');

    const page = 'chrome-extension://other/src/pages/movie-details/movie-details.html?movieId=301';
    answers.at(-1).onReports([
        { id: 'a', status: 'pending', text: '<i>текст</i>', userId: 'u1', pageUrl: page },
        { id: 'b', status: 'pending', text: 'Спойлер', userId: null, pageUrl: page, targetType: 'rating-review', targetRatingId: 'u2_301', targetMovieId: 301, targetAuthorId: 'u2' },
        { id: 'c', status: 'resolved', text: 'Готово', userId: 'gone', pageUrl: 'javascript:alert(1)' }
    ]);
    const [first, second] = $('#pendingReportsList').children;
    assert.equal(first.querySelector('.report-from').textContent, 'Аня <b>');
    assert.equal(first.querySelector('.report-text').textContent, '<i>текст</i>');
    assert.equal(first.querySelector('.report-page').textContent, 'movie-details?movieId=301', 'the page is named without the ID of an extension');
    assert.equal(first.querySelector('.report-page a').href, 'chrome-extension://here/src/pages/movie-details/movie-details.html?movieId=301');
    assert.equal(second.querySelector('.report-from').textContent, 'Гость');
    assert.equal(second.querySelector('.report-target').textContent, 'Жалоба на рецензию, автор Борис');
    assert.match(second.querySelector('.report-page a').href, /movieId=301&reviewId=u2_301$/);
    const third = $('#resolvedReportsList').firstElementChild;
    assert.equal(third.querySelector('.report-page a'), null, 'only a page is a link');
    first.querySelector('.btn-resolve').click();
    third.querySelector('.btn-reopen').click();
    await tick();
    assert.deepEqual(answers.slice(-2).map(call => [...call]), [['a', 'resolved'], ['c', 'pending']]);
}

async function testServiceReadsAccounts() {
    const accounts = { a: { displayName: 'Аня', email: 'a@example.test', approvalStatus: 'pending', achievements: { rater: 3 } }, b: { displayName: 'Борис' } };
    const service = new AdminService({
        db: { collection: name => ({ get: async options => {
            assert.deepEqual([name, options], ['users', { source: 'server' }]);
            return { docs: Object.entries(accounts).map(([id, data]) => ({ id, data: () => data })) };
        } }) }
    });
    const [first, second] = await service.getUsers();
    assert.equal(first.id + first.displayName + first.approvalStatus, 'aАняpending');
    assert.equal('achievements' in first, false, 'this browser keeps only what the page shows');
    assert.equal(second.id, 'b');
}

(async () => {
    for (const test of [testWholeListIsSearched, testKeptListComesFirst, testQueueAlone, testDecisions, testDeletedAccountLeavesEverything, testReports, testServiceReadsAccounts]) await test();
    console.log('adminUsers.test.cjs: all tests passed');
    process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
