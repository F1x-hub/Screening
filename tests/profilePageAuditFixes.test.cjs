const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { dates } = require('./helpers/i18n.cjs');

const projectRoot = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(projectRoot, relativePath), 'utf8');

const pageSource = read('src/pages/profile/profile.js');
const pageHtml = read('src/pages/profile/profile.html');
const Utils = require('../src/shared/utils/Utils.js');

// --- Minimal DOM stand-ins -------------------------------------------------
class FakeClassList {
    constructor(names = []) { this.names = new Set(names); }
    add(name) { this.names.add(name); }
    remove(name) { this.names.delete(name); }
    contains(name) { return this.names.has(name); }
    toggle(name, force) {
        const on = force === undefined ? !this.names.has(name) : Boolean(force);
        if (on) this.names.add(name); else this.names.delete(name);
        return on;
    }
    replace(from, to) {
        if (!this.names.has(from)) return false;
        this.names.delete(from);
        this.names.add(to);
        return true;
    }
}

class FakeElement {
    constructor(attributes = {}, classNames = []) {
        this.attributes = { ...attributes };
        this.classList = new FakeClassList(classNames);
        this.dataset = {};
        this.style = {};
        this.textContent = '';
        this.focused = false;
        this.isConnected = true;
    }
    getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    removeAttribute(name) { delete this.attributes[name]; }
    toggleAttribute(name, force) {
        if (force) this.attributes[name] = ''; else delete this.attributes[name];
        return Boolean(force);
    }
    focus() { this.focused = true; documentStub.activeElement = this; }
    querySelectorAll() { return []; }
    querySelector() { return null; }
    contains() { return false; }
    getClientRects() { return [{}]; }
}

const windowListeners = {};
const documentStub = {
    title: '',
    activeElement: null,
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
};

const translations = {
    'profile.page_title': 'Мой профиль',
    'profile.page_title_other': 'Профиль: {name}',
    'profile.continue_watching.left': 'Осталось {time}',
    'profile.continue_watching.left_hours': '{h} ч {m} мин',
    'profile.continue_watching.left_minutes': '{m} мин',
    'profile.taste.filter_hint': 'Нажмите на оценку',
    'profile.taste.filter_active': 'Оценка {rating}: {count}',
    'profile.taste.filter_reset': 'Показать все',
    'profile.continue_watching.season': 'Сезон {n}',
    'profile.continue_watching.episode': 'Серия {n}',
    'profile.edit_modal.saved': 'Профиль обновлён',
    'profile.edit_modal.save_failed': 'Не удалось сохранить профиль.',
    'profile.edit_modal.wrong_password': 'Текущий пароль указан неверно.',
    'profile.edit_modal.username_taken': 'Этот никнейм уже занят.',
    'profile.edit_modal.username_check_failed': 'Не удалось проверить никнейм.',
    'profile.edit_modal.too_many_requests': 'Слишком много попыток.',
    'profile.edit_modal.network_error': 'Нет связи.',
    'profile.edit_modal.weak_password': 'Слишком простой пароль.'
};

const context = vm.createContext({
    ProgressService: require('../src/shared/services/ProgressService.js').ProgressService,
    console,
    URLSearchParams,
    Map,
    Set,
    Utils,
    document: documentStub,
    window: {
        location: { search: '' },
        addEventListener(type, handler) { (windowListeners[type] ||= []).push(handler); }
    },
    chrome: { runtime: { getURL: (relativePath) => `chrome-extension://test/${relativePath}` } },
    i18n: { get: (key) => translations[key] || key, init: async () => {}, translatePage() {}, ...dates() }
});

const scriptSource = pageSource
    .replace(/^import \{ i18n \} from .*$/m, '')
    .replace(/^import \{ ProfileInsightsView \} from .*$/m, 'class ProfileInsightsView {}')
    .replace(/^import \{ YearReviewView \} from .*$/m, 'class YearReviewView { showKept() {} load() {} }')
    .replace(/^import \{ renderShowcase, SYNC_INTERVAL_MS \} from .*$/m, 'const renderShowcase = () => {}; const SYNC_INTERVAL_MS = 0;')
    .replace(/^import \{ AchievementService \} from .*$/m, 'class AchievementService {}')
    .replace(/^import \{ AchievementsView \} from .*$/m, 'class AchievementsView {}')
    .replace(/^import \{ announceAchievements \} from .*$/m, 'const announceAchievements = () => false;')
    .replace(/^import \{ frameLevel, rankFor, totalPoints \} from .*$/m, 'const frameLevel = () => 0; const rankFor = () => ({ level: 0 }); const totalPoints = () => 0;')
    .replace(/^import \{ catFrameUnlocked \} from .*$/m, 'const catFrameUnlocked = () => false;')
    .replace(/^import \{ renderAvatarFrame \} from .*$/m, 'const renderAvatarFrame = () => "";')
    .replace(/^import \{ setMarkup \} from .*$/m, 'const setMarkup = (node, html) => { node.innerHTML = html; };')
    .replace(/^import \{ compressAnimatedImage \} from .*$/m, 'const compressAnimatedImage = (...args) => globalThis.compressAnimatedImageStub(...args);')
    + '\nglobalThis.ProfilePageManager = ProfilePageManager; globalThis.safeImageUrl = safeImageUrl;';
assert.doesNotMatch(scriptSource, /^import /m, 'every import of profile.js has a stand-in');
vm.runInContext(read('src/shared/errors/AppError.js'), context);
// The real conversion needs a browser; each test sets what it should answer.
context.compressAnimatedImageStub = async () => null;
context.FileReader = class {
    readAsDataURL(file) {
        queueMicrotask(() => {
            this.result = `data:${file.type};base64,AAAA`;
            this.onloadend?.();
        });
    }
};
vm.runInContext(scriptSource, context, { filename: 'profile.js' });
const { ProfilePageManager, safeImageUrl } = context;

function createManager() {
    const manager = Object.create(ProfilePageManager.prototype);
    manager.modalReturnFocus = new Map();
    manager.profileLoadId = 0;
    manager.visitorAsked = false;
    manager.viewingOtherUser = false;
    manager.left = {};
    manager.page = {
        calls: [],
        showError(error) { this.calls.push(['error', error]); },
        showSignIn(key) { this.calls.push(['sign-in', key]); },
        showLoader() { this.calls.push(['loader']); },
        showContent() { this.calls.push(['content']); }
    };
    return manager;
}

// --- 1. Recent rating cards escape shared movie metadata ---------------------
{
    const manager = createManager();
    const html = manager.createRatingCardHTML({
        movieId: 42,
        rating: 9,
        createdAt: null,
        movie: {
            name: '<img src=x onerror=alert(1)><a href="https://evil.test">',
            year: 2020,
            genres: [{ name: '<b>Драма</b>' }],
            posterUrl: 'https://img.test/p.jpg" onerror="alert(1)'
        }
    }, 'Оценено: ');

    assert.ok(!html.includes('<img src=x'), 'title markup must be escaped');
    assert.ok(!html.includes('<a href="https://evil.test">'), 'injected links must be escaped');
    assert.ok(!html.includes('<b>'), 'genre markup must be escaped');
    assert.ok(!html.includes('" onerror="'), 'poster URL must not break out of the src attribute');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(html.includes('movieId=42'));

    const javascriptPoster = manager.createRatingCardHTML({
        movieId: 7, rating: 5, movie: { name: 'Film', posterUrl: 'javascript:alert(1)' }
    }, '');
    assert.ok(!javascriptPoster.includes('javascript:'), 'non-image URL schemes are dropped');
    assert.ok(javascriptPoster.includes(`src="${Utils.NO_POSTER}"`), 'the stand-in for a missing poster takes its place');

    assert.equal(safeImageUrl('https://a.test/x.png'), 'https://a.test/x.png');
    assert.equal(safeImageUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
    assert.equal(safeImageUrl('data:text/html;base64,AAAA'), '');
    assert.equal(safeImageUrl('//evil.test/x.png'), '');
}

// --- 2. Keyboard access ------------------------------------------------------
{
    const mousedownBindings = [...pageSource.matchAll(/(\S+)\.addEventListener\('mousedown'/g)].map(match => match[1]);
    assert.deepEqual(
        mousedownBindings.sort(),
        ['selection', 'this.elements.editProfileModal'].sort(),
        'only backdrop dismissal and cropper drag may use mousedown; actions use click'
    );
    assert.ok(!/bindRatingCardListeners/.test(pageSource), 'rating cards stay native links');
    assert.match(pageHtml, /id="photoInput" class="profile-file-input"/);
    assert.match(pageHtml, /id="bannerInput" class="profile-file-input"/);
    assert.doesNotMatch(pageHtml, /id="(?:photo|banner)Input"[^>]*display: none/, 'file inputs must stay focusable');

    const manager = createManager();
    const editModal = new FakeElement();
    editModal.style.display = 'flex';
    const cropperModal = new FakeElement();
    cropperModal.style.display = 'none';
    const opener = new FakeElement();
    manager.modalReturnFocus.set(editModal, opener);
    manager.elements = { editProfileModal: editModal, cropperModal };
    let resetCalls = 0;
    manager.resetForm = () => { resetCalls++; };

    let prevented = false;
    manager.handleModalKeydown({ key: 'Escape', preventDefault: () => { prevented = true; } });
    assert.equal(editModal.style.display, 'none', 'Escape closes the edit dialog');
    assert.equal(resetCalls, 1);
    assert.ok(prevented);
    assert.ok(opener.focused, 'focus returns to the control that opened the dialog');

    // The cropper sits above the edit dialog and closes first.
    editModal.style.display = 'flex';
    cropperModal.style.display = 'flex';
    manager.elements.photoInput = { value: 'x' };
    manager.elements.bannerInput = { value: 'y' };
    manager.handleModalKeydown({ key: 'Escape', preventDefault() {} });
    assert.equal(cropperModal.style.display, 'none');
    assert.equal(editModal.style.display, 'flex');
}

// --- 3. Who is here: one question per load, and a later answer still opens the page ---
(async () => {
    context.ProfileService = function ProfileService() {};
    const signedIn = user => windowListeners.authStateChanged.at(-1)({ detail: { user } });
    const lastCall = manager => manager.page.calls.at(-1);
    const open = () => {
        const manager = createManager();
        manager.showKept = async () => false;
        manager.closeCropper = manager.closeEditModal = () => {};
        manager.setupFirebase();
        const loads = [];
        manager.userService = { getUserProfileWithStats: async uid => { loads.push(uid); return null; } };
        manager.profileService = { getUserStatistics: async () => ({}) };
        return { manager, loads };
    };
    let forgotten = 0;
    context.firebaseManager = {
        getUserService: () => ({}), savedUserId: async () => 'user-1',
        getRatingService: () => ({ forgetUserRatings() { forgotten += 1; } })
    };

    {
        const { manager, loads } = open();
        let answer;
        context.firebaseManager.getVisitor = () => new Promise(resolve => { answer = resolve; });
        const first = manager.loadProfile();
        await new Promise(setImmediate);
        await signedIn({ uid: 'user-1' });
        assert.deepEqual(loads, [], 'the load that waits for the account is the only one');
        answer({ uid: 'user-1' });
        await first;
        assert.deepEqual(loads, ['user-1']);
        assert.equal(lastCall(manager)[1].code, 'PROFILE_NOT_FOUND');
        assert.equal(lastCall(manager)[1].retryable, false);
        await signedIn({ uid: 'user-1' });
        assert.deepEqual(loads, ['user-1'], 'the same user does not reload');

        await signedIn(null);
        assert.equal(manager.userProfile, null);
        assert.deepEqual(lastCall(manager), ['sign-in', 'profile.guest']);
        context.firebaseManager.getVisitor = async () => ({ uid: 'user-2' });
        await signedIn({ uid: 'user-2' });
        assert.deepEqual(loads, ['user-1', 'user-2'], 'the page goes on after the sign-in');
    }

    // A sign-in that was not restored in time is a failure, not a guest; when it comes, the page opens.
    {
        const { manager, loads } = open();
        context.firebaseManager.getVisitor = async () => { throw Object.assign(new Error('late'), { code: 'unavailable' }); };
        const { error } = console;
        console.error = () => {};
        await manager.loadProfile();
        console.error = error;
        assert.equal(lastCall(manager)[1].code, 'unavailable');
        context.firebaseManager.getVisitor = async () => ({ uid: 'user-1' });
        await signedIn({ uid: 'user-1' });
        assert.deepEqual(loads, ['user-1']);
    }

    // Signed-out visitors are asked to sign in, also for ?userId= links.
    {
        const { manager, loads } = open();
        context.firebaseManager.getVisitor = async () => null;
        context.window.location.search = '?userId=other';
        await manager.loadProfile();
        context.window.location.search = '';
        assert.deepEqual(lastCall(manager), ['sign-in', 'profile.guest']);
        assert.deepEqual(loads, []);
    }

    // --- 4. Another user's profile is not presented as the viewer's own ------
    assert.equal(ProfilePageManager.isOtherUser('other', 'me'), true);
    assert.equal(ProfilePageManager.isOtherUser('other', undefined), true);
    assert.equal(ProfilePageManager.isOtherUser('me', 'me'), false);
    assert.equal(ProfilePageManager.isOtherUser(null, 'me'), false);

    const statCard = new FakeElement({ href: '../ratings/ratings.html' }, ['profile-fact', 'profile-fact--link']);
    const viewer = createManager();
    viewer.elements = {
        profileMenu: new FakeElement(),
        continueWatchingSection: new FakeElement(),
        statCards: [statCard],
        viewAllRatingsBtn: new FakeElement()
    };

    viewer.viewingOtherUser = true;
    viewer.applyViewerMode('Анна');
    assert.equal(viewer.elements.profileMenu.style.display, 'none');
    assert.ok(viewer.elements.continueWatchingSection.hasAttribute('hidden'), 'continue watching is hidden');
    assert.equal(statCard.hasAttribute('href'), false, 'counters do not link to the viewer\'s lists');
    assert.equal(viewer.elements.viewAllRatingsBtn.style.display, 'none');
    assert.equal(documentStub.title, 'Профиль: Анна');

    viewer.viewingOtherUser = false;
    viewer.applyViewerMode('Я');
    assert.equal(viewer.elements.profileMenu.style.display, 'flex');
    assert.equal(viewer.elements.continueWatchingSection.hasAttribute('hidden'), false);
    assert.equal(statCard.getAttribute('href'), '../ratings/ratings.html');
    assert.equal(documentStub.title, 'Мой профиль');

    assert.doesNotMatch(pageHtml, /aria-label="Open (?:all ratings|watching list|plan to watch list)"/,
        'stat links expose their visible counter instead of an English label');

    const locales = await import(path.join(projectRoot, 'src/shared/i18n/locales.js').replace(/\\/g, '/').replace(/^([A-Za-z]):/, 'file:///$1:'));
    const allLocales = locales.locales || locales.default;
    for (const lang of ['en', 'ru']) {
        const profile = allLocales[lang].profile;
        for (const key of ['page_title', 'page_title_other']) {
            assert.ok(profile[key], `${lang}.profile.${key}`);
        }
        for (const key of ['filter_label', 'filter_hint', 'filter_active', 'filter_reset', 'search_label', 'search_label_other', 'search_clear', 'search_found', 'search_found_score', 'search_empty', 'search_empty_score']) {
            assert.ok(profile.taste[key], `${lang}.profile.taste.${key}`);
        }
        // Every counted text has the noun forms its language needs.
        const forms = lang === 'ru' ? ['one', 'few', 'many', 'other'] : ['one', 'other'];
        for (const key of ['watch_note', 'watch_days', 'activity_year', 'activity_days', 'activity_streak', 'ratings_count', 'films_count', 'taste_average', 'taste_scored', 'taste_by_films', 'people_liked', 'match_common', 'match_few', 'reactions_count', 'reactions_reviews', 'marathon_rounds', 'marathon_brought', 'marathon_seen']) {
            for (const form of forms) assert.match(profile.insights[`${key}_${form}`] || '', /\{n\}/, `${lang}.profile.insights.${key}_${form}`);
        }
        for (const form of forms) assert.ok(profile.stats[`rated_${form}`], `${lang}.profile.stats.rated_${form}`);
    }

    // Profile texts used by the page exist in both languages, so no raw key reaches the screen.
    const viewSources = read('src/pages/profile/ProfileInsightsView.js') + read('src/pages/profile/ProfileActivityCalendar.js')
        + read('src/pages/profile/ProfileTastePanel.js');
    const insightKeys = new Set([...viewSources.matchAll(/this\.t\('([a-z_]+)'/g)].map(match => match[1]));
    assert.ok(insightKeys.size > 20);
    for (const lang of ['en', 'ru']) {
        for (const key of insightKeys) assert.ok(allLocales[lang].profile.insights[key], `${lang}.profile.insights.${key}`);
    }

    // «Участник с» needs the genitive month; time left is spelled out only while something plays.
    assert.equal(ProfilePageManager.formatJoinDate(null), '');
    context.i18n.currentLocale = 'ru';
    assert.equal(ProfilePageManager.formatJoinDate(new Date(2025, 9, 15)), 'октября 2025');
    assert.equal(ProfilePageManager.getTimeLeft({ timestamp: 600, duration: 4920 }), 'Осталось 1 ч 12 мин');
    assert.equal(ProfilePageManager.getTimeLeft({ timestamp: 600, duration: 1200 }), 'Осталось 10 мин');
    for (const progress of [{}, { timestamp: 600 }, { timestamp: 1200, duration: 1200 }]) {
        assert.equal(ProfilePageManager.getTimeLeft(progress), '');
    }

    // The filter names what the list shows and brings a reader deep in the list back to its start.
    {
        const filtered = createManager();
        let scrolls = 0;
        const reloads = [];
        filtered.elements = {
            ratingFilterStatus: new FakeElement(),
            ratingFilterReset: Object.assign(new FakeElement(), { addEventListener() {}, hidden: true }),
            ratingFilterResetLabel: new FakeElement(),
            recentRatingsSection: { getBoundingClientRect: () => ({ top: -900 }), scrollIntoView: () => { scrolls++; } }
        };
        filtered.ratingCounts = new Map([[9, 41], [8, 75]]);
        filtered.ratingsUserId = 'me';
        filtered.loadRecentRatings = uid => reloads.push([uid, filtered.ratingFilter]);
        filtered.setRatingFilter(9);
        assert.equal(filtered.elements.ratingFilterStatus.textContent, 'Оценка 9: 41');
        assert.equal(filtered.elements.ratingFilterReset.hidden, false);
        assert.equal(scrolls, 1);
        filtered.setRatingFilter(null);
        assert.equal(filtered.elements.ratingFilterStatus.textContent, 'Нажмите на оценку');
        assert.equal(filtered.elements.ratingFilterReset.hidden, true);
        assert.deepEqual(reloads, [['me', 9], ['me', null]]);
    }

    // A search narrows the list and the bars together; the page never holds an older answer.
    {
        const searched = createManager();
        const bars = new FakeElement();
        bars.addEventListener = () => {};
        bars.replaceChildren = () => {};
        searched.elements = {
            ratingDistribution: bars,
            ratingFilterStatus: new FakeElement(),
            ratingFilterReset: Object.assign(new FakeElement(), { addEventListener() {}, hidden: true }),
            ratingFilterResetLabel: new FakeElement(),
            ratingSearch: Object.assign(new FakeElement(), { parentElement: new FakeElement() })
        };
        const shown = [];
        const requests = [];
        searched.displayRecentRatings = ratings => shown.push(ratings.map(rating => rating.movieId));
        searched.setupRatingsInfiniteScroll = () => {};
        searched.profileService = { getRecentRatings: async (uid, limit, offset, options) => { requests.push(options); return [...(options.onlyMovieIds || ['1', '2', '3'])].map(movieId => ({ movieId })); } };
        const answers = { slow: Promise.withResolvers(), fast: Promise.withResolvers() };
        searched.insightsView = { findRatings: query => answers[query].promise };
        searched.renderRatingDistribution([{ rating: 8, count: 2 }, { rating: 9, count: 1 }]);
        searched.ratingQuery = 'slow';
        const slow = searched.loadRecentRatings('me');
        searched.ratingQuery = 'fast';
        const fast = searched.loadRecentRatings('me');
        answers.fast.resolve({ movieIds: new Set(['2']), counts: new Map([[9, 1]]) });
        await fast;
        answers.slow.resolve({ movieIds: new Set(['1', '3']), counts: new Map([[8, 2]]) });
        await slow;
        assert.deepEqual(shown, [['2']], 'a slower earlier search does not replace a later one');
        assert.deepEqual([...requests[0].onlyMovieIds], ['2']);
        assert.deepEqual([...searched.ratingCounts], [[8, 0], [9, 1]]);
        assert.equal(bars.hidden, false);
        searched.ratingQuery = '';
        await searched.loadRecentRatings('me');
        assert.equal(requests.at(-1).onlyMovieIds, null);
        assert.deepEqual([...searched.ratingCounts], [[8, 2], [9, 1]], 'an empty field brings every count back');
        // Nothing found: the bars stay, all at zero.
        answers.none = Promise.withResolvers();
        answers.none.resolve({ movieIds: new Set(), counts: new Map() });
        searched.ratingQuery = 'none';
        await searched.loadRecentRatings('me');
        assert.equal(bars.hidden, false);
        assert.match(bars.innerHTML, /width: 0%/);

        assert.equal(ProfilePageManager.highlightTitle('<b>Чёрный</b> рыцарь', 'черный'), `${Utils.escapeHtml('<b>')}<mark>Чёрный</mark>${Utils.escapeHtml('</b>')} рыцарь`);
        assert.equal(ProfilePageManager.highlightTitle('1+1 (2011)', '1+1 ('), '<mark>1+1</mark> <mark>(</mark>2011)');
        assert.equal(ProfilePageManager.highlightTitle('Лука', ''), 'Лука');
    }

    // --- 5. Read failures are reported, not shown as empty data -------------
    global.firebase = { firestore: {
        FieldValue: { serverTimestamp: () => 'ts' }, FieldPath: { documentId: () => '__name__' },
        Timestamp: { fromMillis: ms => ({ seconds: ms / 1000, nanoseconds: 0, toMillis: () => ms }) }
    } };
    const ProfileService = require('../src/shared/services/ProfileService.js');
    const RatingService = require('../src/shared/services/RatingService.js');
    // The ratings a person has in a database that keeps nothing in this browser.
    const ratingsOf = read => {
        global.chrome = { storage: { local: { get: async () => ({}), set: async () => {}, getKeys: async () => [], remove: async () => {} } } };
        return new RatingService({ queryFields: async () => ({ rows: structuredClone(await read()), next: null }) });
    };
    const UserService = require('../src/shared/services/UserService.js');
    const failingDb = { collection: () => ({ where() { return this; }, doc: () => ({ get: async () => { throw Object.assign(new Error('offline'), { code: 'unavailable' }); } }), get: async () => { throw new Error('offline'); } }) };
    const failingManager = {
        db: failingDb,
        getRatingService: () => ratingsOf(() => { throw new Error('offline'); }),
        getFavoriteService: () => ({ getFavoritesCount: async () => { throw new Error('offline'); } }),
        getMovieCacheService: () => null
    };
    const failingProfiles = new ProfileService(failingManager);
    const zeroStats = await failingProfiles.getUserStatistics('u1');
    assert.equal(zeroStats.totalRatings, 0, 'default callers (Home) keep the tolerant behaviour');
    await assert.rejects(failingProfiles.getUserStatistics('u1', { throwOnError: true }));
    assert.deepEqual(await failingProfiles.getRecentRatings('u1', 10, 0), []);
    await assert.rejects(failingProfiles.getRecentRatings('u1', 10, 0, { throwOnError: true }));
    const failingUsers = new UserService({ db: failingDb });
    assert.equal(await failingUsers.getUserProfileWithStats('u1'), null);
    await assert.rejects(failingUsers.getUserProfileWithStats('u1', { throwOnError: true }));
    assert.equal(await failingUsers.isUsernameAvailable('name', 'u1'), false);
    await assert.rejects(failingUsers.isUsernameAvailable('name', 'u1', { throwOnError: true }));

    const ratingDocs = ['8', 6, null].map((rating, index) => ({ id: `u1_${index + 1}`, userId: 'u1', movieId: index + 1, rating }));
    const stats = await new ProfileService({ ...failingManager, getRatingService: () => ratingsOf(() => ratingDocs) }).getRatingsStatistics('u1', { throwOnError: true });
    assert.equal(stats.totalRatings, 2);
    assert.equal(stats.averageRating, 7, 'string scores are converted before summing');

    const offline = createManager();
    context.firebaseManager.getVisitor = async () => ({ uid: 'me' });
    context.firebaseManager.savedUserId = async () => 'me';
    offline.userService = { getUserProfileWithStats: async (uid, options) => { assert.equal(options?.throwOnError, true); throw new Error('offline'); } };
    offline.profileService = { getUserStatistics: async () => ({}) };
    offline.showKept = async uid => { assert.equal(uid, 'me'); return false; };
    await offline.loadProfile();
    assert.equal(offline.page.calls.at(-1)[1].message, 'offline', 'nothing kept: the error takes the page');

    // The kept profile opens the page whatever its age, and stays under a banner when the refresh fails.
    const year = 365 * 24 * 60 * 60 * 1000;
    context.chrome.storage = { local: { get: async key => ({ [key]: key === 'profile_cache_me'
        ? { profile: { uid: 'me', firstName: 'Кот' }, stats: { totalRatings: 3 }, timestamp: Date.now() - year } : undefined }) } };
    const kept = createManager();
    const drawn = [];
    kept.displayProfile = () => drawn.push(kept.userProfile.firstName);
    kept.displayStatistics = stats => drawn.push(stats.totalRatings);
    assert.equal(await kept.showKept('stranger'), false);
    assert.equal(await kept.showKept('me'), true);
    assert.deepEqual(drawn, ['Кот', 3]);
    assert.deepEqual(kept.page.calls, [['content']]);

    let repeat;
    const banners = [];
    context.Utils = { ...Utils, retryBanner: (key, onRetry) => { repeat = onRetry; return { key, remove() { banners.pop(); } }; } };
    documentStub.getElementById = id => ({ before: node => banners.push([id, node.key]) });
    kept.userService = offline.userService;
    kept.profileService = offline.profileService;
    kept.elements = {};
    kept.loadRecentRatings = () => {};
    await kept.loadProfile();
    assert.deepEqual(kept.page.calls, [['content']], 'the profile on screen gives way neither to a loader nor to the error');
    assert.deepEqual(banners, [['profileContent', 'profile.offline_cache']]);
    kept.userService = { getUserProfileWithStats: async () => null };
    await repeat();
    assert.deepEqual(banners, [], 'the next load takes the banner away');
    context.Utils = Utils;

    // --- 12. Continue watching shows real progress only ----------------------
    assert.equal(ProfilePageManager.getProgressPercent({}), null, 'nothing played: no progress bar');
    assert.equal(ProfilePageManager.getProgressPercent({ timestamp: 0, duration: 3600 }), null);
    assert.equal(ProfilePageManager.getProgressPercent({ timestamp: 120, duration: 0 }), null, 'unknown duration: no guess');
    assert.equal(ProfilePageManager.getProgressPercent({ timestamp: 1800, duration: 3600 }), 50);
    assert.equal(ProfilePageManager.getProgressPercent({ timestamp: 5, duration: 7200 }), 1);
    assert.equal(ProfilePageManager.getProgressPercent({ completed: true, timestamp: 10, duration: 100 }), 100);
    assert.equal(ProfilePageManager.getEpisodeLabel({ season: 2, episode: 5 }), 'Сезон 2 · Серия 5');
    const unstarted = createManager().createContinueWatchingHTML({ movieId: 1, movieTitle: 'X', progress: null });
    assert.ok(!unstarted.includes('continue-watching-progress'), 'an unstarted title has no fake progress bar');
    const started = createManager().createContinueWatchingHTML({ movieId: 1, movieTitle: 'X', progress: { timestamp: 900, duration: 3600 } });
    assert.match(started, /role="progressbar"[^>]*aria-valuenow="25"/);
    const block = createManager();
    block.elements = { continueWatchingContent: { innerHTML: '' } };
    block.renderContinueWatching([{ movieId: 1, movieTitle: 'Film' }, { movieId: 2, movieTitle: 'Series' }], {
        1: { timestamp: 7000, duration: 7200 }, 2: { season: 1, episode: 3, timestamp: 2390, duration: 2400 }
    });
    const { innerHTML } = block.elements.continueWatchingContent;
    assert.doesNotMatch(innerHTML, /data-movie-id="1"/, 'a film left in its credits is not offered for continuing');
    assert.match(innerHTML, /data-movie-id="2"[\s\S]*continue_watching\.completed[\s\S]*aria-valuenow="100"/, 'an episode in its credits is a finished one');

    // --- 8 & 9. Saving the profile -------------------------------------------
    const field = (value = '') => ({ value });
    const makeEditor = (profile, firebaseCalls, overrides = {}) => {
        const editor = createManager();
        editor.currentUser = { uid: 'me' };
        editor.userProfile = { uid: 'me', username: 'me_name', firstName: 'A', lastName: 'B', ...profile };
        editor.elements = {
            firstNameInput: field('A'), lastNameInput: field('B'), usernameInput: field('me_name'),
            bioInput: field(''), displayNameFormatInput: field('fullname'),
            passwordFields: { style: { display: 'none' } },
            usernameError: new FakeElement(), passwordError: new FakeElement(),
            ...overrides.elements
        };
        editor.imageCacheService = { cacheImage: async () => {}, invalidateCache: async () => { firebaseCalls.push('invalidate'); } };
        editor.userService = {
            isUsernameAvailable: async () => true,
            updateUserProfile: async (uid, data) => { firebaseCalls.push(['update', data]); if (overrides.updateFails) throw new Error('denied'); }
        };
        editor.displayProfile = () => {};
        editor.setLoading = (value) => { editor.isLoading = value; };
        editor.closeEditModal = () => { firebaseCalls.push('closed'); };
        return editor;
    };
    const toasts = [];
    Utils.showToast = (message, type) => toasts.push([type, message]);
    const fakeFirebase = (calls, extra = {}) => ({
        uploadAvatar: async (file, options) => { calls.push(['uploadAvatar', options]); return { photoURL: 'https://x/new', photoPath: 'avatars/me/profile_1.png' }; },
        uploadBanner: async () => ({ bannerURL: 'https://x/b', bannerPath: 'banners/me/banner_1.png' }),
        deleteProfilePhoto: async (pathValue) => { calls.push(['delete', pathValue]); },
        updateAuthProfile: async (data) => { calls.push(['auth', data]); },
        reauthenticateWithPassword: async () => { calls.push('reauth'); },
        updatePassword: async () => { calls.push('password'); },
        getCurrentUser: () => ({ uid: 'me' }),
        ...extra
    });
    const submitEvent = { preventDefault() {} };

    // 9: removing a Google photo (no photoPath) is saved
    {
        const calls = [];
        context.firebaseManager = fakeFirebase(calls);
        const editor = makeEditor({ photoURL: 'https://lh3.googleusercontent.com/a/photo', photoPath: '' }, calls);
        editor.photoFile = null;
        editor.photoPreview = null;
        await editor.handleFormSubmit(submitEvent);
        const update = calls.find(call => call[0] === 'update')[1];
        assert.equal(update.photoURL, '', 'the Google photo is cleared');
        assert.ok(!calls.some(call => call[0] === 'delete'), 'nothing to delete in Storage');
        assert.deepEqual(calls.find(call => call[0] === 'auth')[1].photoURL, null);
        assert.ok(calls.includes('closed'));
    }

    // The kept profile is on the page before the sign-in is confirmed: a change made on it waits for the answer.
    {
        const calls = [];
        const written = [];
        const db = { collection: name => ({ doc: id => ({ update: async fields => { written.push([name, id, fields]); } }) }) };
        let visitor;
        context.firebaseManager = fakeFirebase(calls, { db, getVisitor: () => visitor });
        context.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'now' } } };
        const editor = makeEditor({}, calls);
        editor.currentUser = null;
        editor.renderAchievements = () => {};
        const keptCopies = [];
        editor.saveProfileCache = async (uid, profile) => { keptCopies.push([uid, profile.pinnedMovies]); };

        visitor = Promise.resolve({ uid: 'me' });
        await editor.writeOwnProfile({ pinnedMovies: ['film'] }, { pinnedMovies: ['film'] });
        assert.deepEqual(JSON.parse(JSON.stringify(written)), [['users', 'me', { pinnedMovies: ['film'], updatedAt: 'now' }]]);
        assert.deepEqual(keptCopies, [['me', ['film']]]);
        await editor.handleFormSubmit(submitEvent);
        assert.ok(calls.some(call => call[0] === 'update'), 'the editor saves as soon as the owner is known');

        written.length = 0;
        toasts.length = 0;
        for (const answer of [() => Promise.resolve({ uid: 'someone-else' }), () => Promise.reject(Object.assign(new Error('silent'), { code: 'unavailable' }))]) {
            visitor = answer();
            editor.userProfile.showRankFrame = true;
            await editor.saveRankFrameVisibility(false);
            assert.equal(editor.userProfile.showRankFrame, true, 'refused: the frame is as it was');
        }
        assert.deepEqual(written, []);
        assert.equal(toasts.length, 2, 'and the viewer is told');

        // Paging through frames: every choice leaves at once, so none is lost with the page, and a refused one goes back to what is stored.
        visitor = Promise.resolve({ uid: 'me' });
        context.firebase.firestore.FieldValue.delete = () => 'none';
        const answers = [];
        const writeOwnProfile = editor.writeOwnProfile;
        editor.writeOwnProfile = fields => new Promise((stored, refused) => answers.push({ fields, stored, refused }));
        editor.achievementsView = { render: () => answers.push('drawn') };
        const choose = (level, previous) => { editor.userProfile.rankFrameLevel = level; return editor.saveRankFrameLevel(level, { previous }); };
        const saves = [choose(3, 2), choose(4, 3), choose(null, 4)];
        assert.deepEqual(answers.map(answer => answer.fields.rankFrameLevel), [3, 4, 'none']);
        answers[0].stored();
        answers[1].refused(new Error('silent'));
        answers[2].refused(new Error('silent'));
        await Promise.all(saves);
        assert.equal(editor.userProfile.rankFrameLevel, 3, 'the last stored one');
        assert.equal(answers.at(-1), 'drawn', 'in the picker too');
        assert.deepEqual(toasts.slice(2), [['error', 'achievements.frame_save_failed']], 'told once');
        editor.writeOwnProfile = writeOwnProfile;
        visitor = Promise.reject(Object.assign(new Error('silent'), { code: 'unavailable' }));
        await editor.handleFormSubmit(submitEvent);
        assert.deepEqual(toasts.at(-1), ['error', translations['profile.edit_modal.network_error']]);
        assert.equal(editor.isLoading, false);
        delete context.firebase;
    }

    // 8: new avatar is versioned; the old file is deleted only after the document update
    {
        const calls = [];
        context.firebaseManager = fakeFirebase(calls);
        const editor = makeEditor({ photoURL: 'https://x/old', photoPath: 'avatars/me/profile.jpg' }, calls);
        editor.photoFile = { type: 'image/png' };
        editor.photoPreview = 'data:image/png;base64,AAAA';
        await editor.handleFormSubmit(submitEvent);
        assert.equal(calls[0][0], 'uploadAvatar');
        assert.equal(calls[0][1].versioned, true, 'every avatar upload gets its own object name');
        const updateIndex = calls.findIndex(call => call[0] === 'update');
        const deleteIndex = calls.findIndex(call => call[0] === 'delete');
        assert.ok(updateIndex >= 0 && deleteIndex > updateIndex, 'old avatar removed after the profile points to the new one');
        assert.deepEqual(calls[deleteIndex], ['delete', 'avatars/me/profile.jpg']);
        assert.equal(editor.photoFile, null);
    }

    // 8: a failed document update removes the orphaned upload and keeps the old file
    {
        const calls = [];
        context.firebaseManager = fakeFirebase(calls);
        const editor = makeEditor({ photoURL: 'https://x/old', photoPath: 'avatars/me/profile.jpg' }, calls, { updateFails: true });
        editor.photoFile = { type: 'image/png' };
        editor.photoPreview = 'data:image/png;base64,AAAA';
        toasts.length = 0;
        await editor.handleFormSubmit(submitEvent);
        assert.deepEqual(calls.filter(call => call[0] === 'delete'), [['delete', 'avatars/me/profile_1.png']]);
        assert.deepEqual(toasts.at(-1), ['error', translations['profile.edit_modal.save_failed']], 'no raw SDK text');
        assert.equal(editor.isLoading, false);
    }

    // 8: a wrong current password stops before any upload or write
    {
        const calls = [];
        context.firebaseManager = fakeFirebase(calls, {
            reauthenticateWithPassword: async () => { throw Object.assign(new Error('x'), { code: 'auth/invalid-credential' }); }
        });
        const editor = makeEditor({}, calls, {
            elements: {
                passwordFields: { style: { display: 'block' } },
                currentPasswordInput: field('old-pass'), newPasswordInput: field('new-pass-1'), confirmPasswordInput: field('new-pass-1')
            }
        });
        editor.photoFile = { type: 'image/png' };
        editor.photoPreview = 'data:image/png;base64,AAAA';
        await editor.handleFormSubmit(submitEvent);
        assert.deepEqual(calls, [], 'no upload, write or delete after a wrong password');
        assert.equal(editor.elements.passwordError.textContent, translations['profile.edit_modal.wrong_password']);
    }

    // A chosen GIF is uploaded as its smaller animated WebP copy
    {
        const settle = () => new Promise(resolve => setTimeout(resolve, 0));
        const gif = { type: 'image/gif', size: 4_000_000, name: 'dance.gif' };
        const webp = { type: 'image/webp', size: 300_000, name: 'animated-avatar-1.webp' };
        const pick = (editor, handler, file) => editor[handler]({ target: { files: [file] } });
        const makeImageEditor = (calls) => {
            const editor = makeEditor({}, calls);
            editor.updatePhotoPreview = () => {};
            editor.updateBannerPreview = () => {};
            return editor;
        };
        const uploads = [];
        const uploading = (calls) => fakeFirebase(calls, {
            uploadAvatar: async (file) => { uploads.push(['avatar', file]); return { photoURL: 'https://x/a', photoPath: 'avatars/me/profile_2.webp' }; },
            uploadBanner: async (file) => { uploads.push(['banner', file]); return { bannerURL: 'https://x/b', bannerPath: 'banners/me/banner_2.webp' }; }
        });

        // The GIF is usable at once; the copy replaces it and its preview when ready.
        {
            const requests = [];
            context.compressAnimatedImageStub = async (file, mode, options) => { requests.push([file, mode, options.isCurrent()]); return webp; };
            const editor = makeImageEditor([]);
            toasts.length = 0;
            pick(editor, 'handlePhotoChange', gif);
            assert.equal(editor.photoFile, gif, 'the original is selected while the copy is prepared');
            assert.deepEqual(toasts.at(-1), ['info', context.i18n.get('profile.cropper.gif_bypass')]);
            await settle();
            assert.deepEqual(requests, [[gif, 'avatar', true]]);
            assert.equal(editor.photoFile, webp);
            assert.equal(editor.photoPreview, 'data:image/webp;base64,AAAA', 'the preview shows what will be uploaded');
            assert.equal(editor.bannerFile, undefined, 'the banner is untouched');

            pick(editor, 'handleBannerChange', gif);
            await settle();
            assert.deepEqual(requests[1].slice(0, 2), [gif, 'banner']);
            assert.equal(editor.bannerFile, webp);
        }

        // No smaller copy (old browser, or the copy is not smaller): the GIF stays.
        {
            context.compressAnimatedImageStub = async () => null;
            const editor = makeImageEditor([]);
            pick(editor, 'handlePhotoChange', gif);
            await settle();
            assert.equal(editor.photoFile, gif);
            assert.equal(editor.photoPreview, 'data:image/gif;base64,AAAA');

            context.compressAnimatedImageStub = async () => { throw new Error('decode failed'); };
            const originalWarn = console.warn;
            console.warn = () => {};
            try {
                pick(editor, 'handleBannerChange', gif);
                await settle();
            } finally { console.warn = originalWarn; }
            assert.equal(editor.bannerFile, gif, 'a failed conversion keeps the original');
        }

        // A copy that arrives after the user removed or replaced the image is dropped.
        {
            let finish;
            let stillCurrent;
            context.compressAnimatedImageStub = (file, mode, options) => new Promise(resolve => {
                finish = () => { stillCurrent = options.isCurrent(); resolve(webp); };
            });
            const editor = makeImageEditor([]);
            editor.elements.photoInput = field('dance.gif');
            pick(editor, 'handlePhotoChange', gif);
            editor.handleRemovePhoto();
            finish();
            await settle();
            assert.equal(stillCurrent, false, 'the conversion is told to stop');
            assert.equal(editor.photoFile, null);
            assert.equal(editor.photoPreview, null);
        }

        // Saving right after choosing waits for the copy and uploads it.
        {
            let finish;
            context.compressAnimatedImageStub = () => new Promise(resolve => { finish = () => resolve(webp); });
            const calls = [];
            context.firebaseManager = uploading(calls);
            const editor = makeImageEditor(calls);
            uploads.length = 0;
            pick(editor, 'handlePhotoChange', gif);
            const saving = editor.handleFormSubmit(submitEvent);
            await settle();
            assert.deepEqual(uploads, [], 'nothing is uploaded while the copy is still being made');
            finish();
            await saving;
            assert.deepEqual(uploads, [['avatar', webp]]);
            assert.equal(calls.find(call => call[0] === 'update')[1].photoPath, 'avatars/me/profile_2.webp');
        }
        context.compressAnimatedImageStub = async () => null;
    }

    // 8: a failed username lookup is not reported as "taken"; double submit is ignored
    {
        const calls = [];
        context.firebaseManager = fakeFirebase(calls);
        const editor = makeEditor({}, calls, { elements: { usernameInput: field('new_name') } });
        editor.userService.isUsernameAvailable = async (name, uid, options) => {
            assert.equal(options?.throwOnError, true);
            throw new Error('offline');
        };
        await editor.handleFormSubmit(submitEvent);
        assert.equal(editor.elements.usernameError.textContent, translations['profile.edit_modal.username_check_failed']);
        assert.ok(!calls.some(call => call[0] === 'update'));

        editor.isLoading = true;
        let submitted = false;
        editor.userService.isUsernameAvailable = async () => { submitted = true; return true; };
        await editor.handleFormSubmit(submitEvent);
        assert.equal(submitted, false, 'a save in progress ignores another submit');
    }

    assert.equal(createManager().describeSaveError({ code: 'auth/too-many-requests' }), translations['profile.edit_modal.too_many_requests']);
    assert.equal(createManager().describeSaveError(new Error('Firebase: internal')), translations['profile.edit_modal.save_failed']);

    // --- 6. One ratings read serves statistics and every page -----------------
    {
        let ratingReads = 0;
        const at = seconds => new Date(seconds * 1000).toISOString();
        const userRatings = Array.from({ length: 25 }, (_, index) => ({
            id: `r${index}`, userId: 'u1', movieId: index + 1, rating: (index % 10) + 1, createdAt: at(1000 + index)
        }));
        userRatings.push({ id: 'r25', userId: 'u1', movieId: 25, rating: 3, createdAt: at(10) }); // older duplicate
        const ratingService = ratingsOf(() => { ratingReads += 1; return userRatings; });
        let activeFetches = 0;
        let peakFetches = 0;
        const fetchedIds = [];
        const cachedMovieIds = new Set([25, 24, 23]);
        const sharedService = new ProfileService({
            getRatingService: () => ratingService,
            getFavoriteService: () => ({ getFavoritesCount: async () => 0 }),
            getMovieCacheService: () => ({
                getLibraryFilms: async ids => Object.fromEntries(ids.filter(id => cachedMovieIds.has(id)).map(id => [id, { name: `Cached ${id}` }])),
                cacheMovie: async () => {}
            }),
            getKinopoiskService: () => ({
                getMovieById: async (id) => {
                    activeFetches++;
                    peakFetches = Math.max(peakFetches, activeFetches);
                    fetchedIds.push(id);
                    await new Promise(resolve => setTimeout(resolve, 5));
                    activeFetches--;
                    return { kinopoiskId: id, name: `API ${id}` };
                }
            })
        });

        const [sharedStats, firstPage] = await Promise.all([
            sharedService.getUserStatistics('u1', { throwOnError: true }),
            sharedService.getRecentRatings('u1', 10, 0, { throwOnError: true })
        ]);
        const secondPage = await sharedService.getRecentRatings('u1', 10, 10, { throwOnError: true });
        const thirdPage = await sharedService.getRecentRatings('u1', 10, 20, { throwOnError: true });
        assert.equal(ratingReads, 1, 'statistics and three pages use a single ratings read');
        assert.equal(sharedStats.totalRatings, 25, 'a film rated twice is counted once, as in the list');
        assert.deepEqual(firstPage.map(r => r.movieId).slice(0, 3), [25, 24, 23], 'newest first');
        assert.equal(firstPage[0].rating, 5, 'the latest rating per movie is kept, not the older duplicate (3)');
        assert.equal(firstPage.length + secondPage.length + thirdPage.length, 25, 'one card per movie');
        const fives = await sharedService.getRecentRatings('u1', 10, 0, { throwOnError: true, rating: 5 });
        assert.deepEqual(fives.map(r => r.movieId), [25, 15, 5], 'the rating filter keeps newest-first order');
        assert.equal(sharedStats.ratingDistribution[4].count, fives.length, 'a distribution count equals its filtered cards');
        const chosen = await sharedService.getRecentRatings('u1', 10, 0, { throwOnError: true, onlyMovieIds: new Set(['25', '24', '5']) });
        assert.deepEqual(chosen.map(r => r.movieId), [25, 24, 5], 'a search reaches ratings beyond the first page');
        const both = await sharedService.getRecentRatings('u1', 10, 0, { throwOnError: true, rating: 5, onlyMovieIds: new Set(['25', '24']) });
        assert.deepEqual(both.map(r => r.movieId), [25], 'a search and a score narrow the list together');
        const batch = sharedService.movieCacheService.getLibraryFilms;
        const batchReads = [];
        sharedService.movieCacheService.getLibraryFilms = ids => { batchReads.push(...ids); return batch(ids); };
        const known = await sharedService.getRecentRatings('u1', 2, 0, { throwOnError: true, knownMovies: { 25: { name: 'On the page' } } });
        assert.equal(known[0].movie.name, 'On the page');
        assert.deepEqual(batchReads, [24], 'films the page has already read are not read again');
        sharedService.movieCacheService.getLibraryFilms = batch;
        const threes = await sharedService.getRecentRatings('u1', 10, 0, { throwOnError: true, rating: 3 });
        assert.equal(sharedStats.ratingDistribution[2].count, threes.length, 'an older duplicate score is not counted');
        assert.equal(firstPage[0].movie.name, 'Cached 25');
        assert.ok(!fetchedIds.includes(25), 'cached movies are not requested from the API');
        assert.ok(peakFetches > 1 && peakFetches <= 3, `API lookups run with bounded concurrency (peak ${peakFetches})`);
        const snapshotAfterPaging = await ratingService.loadUserRatings('u1');
        assert.ok(snapshotAfterPaging.every(rating => !('movie' in rating)), 'pages do not mutate the shared snapshot');

        ratingService.forgetUserRatings('u1');
        await sharedService.getRecentRatings('u1', 10, 0);
        assert.equal(ratingReads, 2, 'an explicit reload reads fresh ratings');

        // A rating that carries its own title is shown without an API request.
        const titled = new ProfileService({
            ...sharedService.firebaseManager,
            getRatingService: () => ratingsOf(() => [{ id: 'x', userId: 'u2', movieId: 77, rating: 5, movieTitle: 'Own title' }]),
            getMovieCacheService: () => ({ getLibraryFilms: async () => ({}), cacheMovie: async () => {} })
        });
        fetchedIds.length = 0;
        const [titledRating] = await titled.getRecentRatings('u2', 10, 0, { throwOnError: true });
        assert.equal(titledRating.movie.name, 'Own title');
        assert.deepEqual(fetchedIds, []);
        assert.ok(forgotten > 0, 'loadProfile starts from a fresh read');
    }

    // --- 10. Image size and cache -------------------------------------------
    {
        assert.deepEqual({ ...ProfilePageManager.getCropOutputSize('avatar', 3000, 3000) }, { width: 512, height: 512 });
        assert.deepEqual({ ...ProfilePageManager.getCropOutputSize('banner', 4500, 1500) }, { width: 1500, height: 500 });
        assert.deepEqual({ ...ProfilePageManager.getCropOutputSize('avatar', 200, 200) }, { width: 200, height: 200 }, 'never upscaled');

        let stored = {};
        global.chrome = {
            storage: {
                local: {
                    get: async (key) => {
                        await new Promise(resolve => setTimeout(resolve, 2));
                        const keys = Array.isArray(key) ? key : [key];
                        const out = {};
                        for (const k of keys) {
                            if (stored[k] !== undefined) out[k] = JSON.parse(JSON.stringify(stored[k]));
                        }
                        return out;
                    },
                    set: async (values) => {
                        await new Promise(resolve => setTimeout(resolve, 2));
                        Object.assign(stored, JSON.parse(JSON.stringify(values)));
                    }
                }
            }
        };
        const ImageCacheService = require('../src/shared/services/ImageCacheService.js');
        const imageCache = new ImageCacheService();
        const avatarData = 'data:image/png;base64,AAAA';
        const bannerData = 'data:image/webp;base64,BBBB';
        await Promise.all([
            imageCache.cacheImage('u1', 'avatar', avatarData, 'https://x/a'),
            imageCache.cacheImage('u1', 'banner', bannerData, 'https://x/b')
        ]);
        assert.equal(await imageCache.getCachedImage('u1', 'avatar', 'https://x/a'), avatarData, 'parallel writes keep the avatar');
        assert.equal(await imageCache.getCachedImage('u1', 'banner', 'https://x/b'), bannerData, 'parallel writes keep the banner');

        await imageCache.cacheImage('u1', 'avatar', 'data:text/html;base64,PGgxPg==', 'https://x/a');
        assert.equal(await imageCache.getCachedImage('u1', 'avatar', 'https://x/a'), null, 'non-image data is not cached');
        await imageCache.cacheImage('u2', 'avatar', `data:image/gif;base64,${'A'.repeat(imageCache.MAX_ITEM_SIZE)}`, 'https://x/big');
        assert.equal(await imageCache.getCachedImage('u2', 'avatar', 'https://x/big'), null, 'oversized images are not cached');

        global.fetch = async () => ({ ok: false, blob: async () => new Blob(['<h1>403</h1>'], { type: 'text/html' }) });
        await imageCache.fetchAndCache('u3', 'avatar', 'https://x/forbidden');
        assert.equal(stored[imageCache.itemKey('u3', 'avatar')], undefined, 'error responses are not cached');
        global.fetch = async () => ({ ok: true, blob: async () => new Blob(['{}'], { type: 'application/json' }) });
        await imageCache.fetchAndCache('u3', 'avatar', 'https://x/json');
        assert.equal(stored[imageCache.itemKey('u3', 'avatar')], undefined, 'non-image bodies are not cached');

        // Broken avatar URL: initials instead of a broken-image icon.
        const avatarManager = createManager();
        const invalidated = [];
        avatarManager.userProfile = { uid: 'u9', firstName: 'анна', lastName: 'петрова' };
        avatarManager.imageCacheService = { invalidateCache: (uid, type) => invalidated.push([uid, type]) };
        avatarManager.elements = {
            profilePhotoImg: new FakeElement({ src: 'https://x/deleted.png' }),
            profilePhotoPlaceholder: new FakeElement(),
            profileInitials: new FakeElement()
        };
        avatarManager.handleAvatarLoadError();
        assert.equal(avatarManager.elements.profilePhotoImg.style.display, 'none');
        assert.equal(avatarManager.elements.profilePhotoPlaceholder.style.display, 'flex');
        assert.equal(avatarManager.elements.profileInitials.textContent, 'АП');
        assert.deepEqual(invalidated, [['u9', 'avatar']]);
    }

    // --- 4 & 11. Rules, cached profile data and sign-out ----------------------
    {
        const firestoreRules = read('rules/firestore.rules').replace(/\r\n/g, '\n');
        const usersBlock = firestoreRules.slice(firestoreRules.indexOf('match /users/{userId} {'));
        assert.match(usersBlock, /allow read: if isOwner\(userId\) \|\| isApprovedUser\(\) \|\| isAdmin\(\);/,
            'other profiles (with e-mail) are readable only by approved users and admins');
        assert.doesNotMatch(usersBlock.slice(0, usersBlock.indexOf('match /collections/')), /allow read: if isAuthenticated\(\);/);
        assert.match(firestoreRules, /function isValidProfileFieldUpdate\(\)/);
        for (const check of [
            /isSafePhotoUrl\(data\.bannerURL\)/,
            /data\.username\.matches\('\^\[A-Za-z0-9_\]\{3,20\}\$'\)/,
            /data\.usernameLower == data\.username\.lower\(\)/,
            /data\.bio\.size\(\) <= 200/,
            /data\.firstName\.size\(\) <= 50/,
            /data\.displayNameFormat in \['fullname', 'username'\]/
        ]) {
            assert.match(firestoreRules, check);
        }
        assert.match(usersBlock, /isValidProfileFieldUpdate\(\);/, 'owner updates are validated');
        assert.match(usersBlock, /allow create:[\s\S]*isSafePhotoUrl\(request\.resource\.data\.bannerURL\)/);

        const storageRules = read('rules/storage.rules').replace(/\r\n/g, '\n');
        assert.match(storageRules, /request\.resource\.size <= 5 \* 1024 \* 1024/);
        assert.match(storageRules, /request\.resource\.contentType in \['image\/png', 'image\/jpeg', 'image\/webp', 'image\/gif'\]/);
        for (const folder of ['avatars', 'banners']) {
            const block = storageRules.slice(storageRules.indexOf(`match /${folder}/{userId}`));
            assert.match(block.slice(0, block.indexOf('allow delete')), /allow create, update: if [^;]*isValidProfileImage\(\);/,
                `${folder} uploads are limited to raster images up to 5 MB`);
        }

        const timestamp = { toDate: () => new Date('2024-03-05T00:00:00Z') };
        const fullProfile = {
            uid: 'u1', firstName: 'A', lastName: 'B', username: 'ab', email: 'a@b.test', isAdmin: true,
            approvalStatus: 'approved', preferences: { theme: 'dark' }, photoURL: 'https://x/a', photoPath: 'avatars/u1/a.png',
            createdAt: timestamp, stats: { totalRatings: 3 }
        };
        const cachedOther = ProfilePageManager.toCachedProfile(fullProfile);
        for (const privateField of ['email', 'isAdmin', 'approvalStatus', 'preferences', 'photoPath']) {
            assert.equal(privateField in cachedOther, false, `${privateField} is not cached for another user`);
        }
        assert.equal(cachedOther.createdAt, '2024-03-05T00:00:00.000Z', 'join date survives JSON storage');
        assert.equal(ProfilePageManager.toCachedProfile(fullProfile, { isOwn: true }).photoPath, 'avatars/u1/a.png');
        assert.equal(ProfilePageManager.toDate({ seconds: 1700000000, nanoseconds: 0 }).getTime(), 1700000000000,
            'a Timestamp already serialized by chrome.storage still renders');
        assert.equal(ProfilePageManager.toDate({}), null);

        const stored = {
            profile_cache_index: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`old${i}`, i + 1]))
        };
        Array.from({ length: 20 }, (_, i) => { stored[`profile_cache_old${i}`] = { profile: {} }; });
        const profileStorage = {
            get: async (keys) => Object.fromEntries(keys.map(k => [k, stored[k] ? JSON.parse(JSON.stringify(stored[k])) : undefined])),
            set: async (values) => { Object.assign(stored, JSON.parse(JSON.stringify(values))); },
            remove: async (keys) => { keys.forEach(k => delete stored[k]); }
        };
        context.chrome = { ...context.chrome, storage: { local: profileStorage } };
        const cacher = createManager();
        cacher.currentUser = { uid: 'other' };
        await cacher.saveProfileCache('u1', fullProfile, { totalRatings: 3 });
        assert.equal(stored.profile_cache_u1.profile.email, undefined);
        assert.equal(Object.keys(stored.profile_cache_index).length, 20, 'at most 20 cached profiles');
        assert.equal(stored.profile_cache_old0, undefined, 'the oldest cached profile is evicted');
        assert.ok(stored.profile_cache_old19);

        const firestoreSource = read('src/shared/firestore.js');
        const signOutBody = firestoreSource.slice(firestoreSource.indexOf('async signOut()'), firestoreSource.indexOf('async signInWithEmail('));
        assert.match(signOutBody, /await this\.clearProfileCaches\(\);/, 'sign-out removes cached profiles');
        assert.match(firestoreSource, /async clearProfileCaches\(\)[\s\S]*profile_cache_index[\s\S]*storage\.remove/);

        const navigationSource = read('src/shared/components/Navigation.js');
        assert.doesNotMatch(navigationSource, /showProfileModal|uploadAvatar\(/, 'the profile is edited on its own page, not in a Navigation pop-up');
    }

    // --- Localization, dead code, form hygiene, cropper keyboard -------------
    {
        const allLocales = (await import(path.join(projectRoot, 'src/shared/i18n/locales.js').replace(/\\/g, '/').replace(/^([A-Za-z]):/, 'file:///$1:'))).locales;
        const usedKeys = new Set([
            ...[...pageSource.matchAll(/i18n\.get\('(profile\.[\w.]+)'\)/g)].map(m => m[1]),
            ...[...pageSource.matchAll(/'(profile\.[a-z_]+\.[\w.]+)'/g)].map(m => m[1]),
            ...[...pageHtml.matchAll(/data-i18n="(?:\[[^\]]+\])?(profile\.[\w.]+)"/g)].map(m => m[1])
        ]);
        assert.ok(usedKeys.size > 60, `collected ${usedKeys.size} profile keys`);
        for (const key of usedKeys) {
            for (const lang of ['en', 'ru']) {
                const value = key.split('.').reduce((node, part) => node?.[part], allLocales[lang]);
                assert.equal(typeof value, 'string', `${lang}.${key} exists`);
            }
        }
        assert.doesNotMatch(pageSource, /is required'|must be at least|do not match'|Invalid file type|File size must|'Unknown Movie'|'Оценено: '/,
            'no hard-coded English or Russian-only messages remain');
        assert.match(allLocales.ru.profile.cropper.gif_bypass, /нельзя обрезать/);
        assert.doesNotMatch(pageHtml, /profileMenuBtn|profileDropdown|editProfileItem/, 'the never-shown ⋮ menu is removed');
        assert.doesNotMatch(pageSource, /twitterInput|toggleMenu\(|closeMenu\(/);
        assert.match(pageHtml, /id="currentPasswordInput"[^>]*autocomplete="current-password"/);
        assert.match(pageHtml, /id="newPasswordInput"[^>]*autocomplete="new-password"/);
        assert.doesNotMatch(pageHtml, /fonts\.googleapis|data-async-style/, 'the page takes its fonts from the extension, not from the network');

        const formManager = createManager();
        const passwordInputs = [field('a'), field('b'), field('c')].map(input => input);
        formManager.elements = {
            currentPasswordInput: passwordInputs[0], newPasswordInput: passwordInputs[1], confirmPasswordInput: passwordInputs[2],
            togglePasswordBtn: new FakeElement(), passwordFields: { style: {} }
        };
        formManager.resetForm();
        assert.deepEqual(passwordInputs.map(input => input.value), ['', '', ''], 'closing the dialog clears typed passwords');

        const cropManager = createManager();
        cropManager.currentCropperMode = 'avatar';
        cropManager.cropperData = { x: 5, y: 5, w: 100, h: 100 };
        cropManager.elements = {
            cropperImage: { getBoundingClientRect: () => ({ width: 300, height: 200 }) },
            cropperSelection: { style: {} }
        };
        const key = (keyName, extra = {}) => cropManager.handleCropperKeydown({ key: keyName, preventDefault() {}, ...extra });
        key('ArrowLeft');
        assert.equal(cropManager.cropperData.x, 0, 'movement stays inside the image');
        key('ArrowRight', { shiftKey: true });
        assert.equal(cropManager.cropperData.x, 1, 'Shift moves by 1 px');
        key('+');
        assert.equal(cropManager.cropperData.w, 120);
        assert.equal(cropManager.cropperData.h, 120, 'resizing keeps the aspect ratio');
        for (let i = 0; i < 20; i++) key('+');
        assert.equal(cropManager.cropperData.w, 200, 'the selection never exceeds the image');
        for (let i = 0; i < 30; i++) key('-');
        assert.equal(cropManager.cropperData.w, 50, 'minimum 50 px');
    }

    console.log('Profile page audit fixes tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
