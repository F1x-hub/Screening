import { i18n } from '../../shared/i18n/I18n.js';
import { setMarkup } from '../../shared/utils/setMarkup.js';
import { fetchCalendarEpisodes, readCalendarSnapshot } from '../../shared/services/CalendarService.js';
import { readRatedEpisodes, readWatchingProgress, toDateKey, withRatedEpisodes } from '../../shared/utils/CalendarProgress.js';
import { changeReminder, loadReminders } from '../../shared/services/CalendarReminderService.js';
import {
    AGENDA_STEP_DAYS,
    MONTHS_AHEAD,
    buildAgenda,
    buildMissed,
    buildMonth,
    buildWeek,
    episodeText,
    filterEvents,
    progressText,
    reminderId,
    renderAgenda,
    renderEmptyState,
    renderErrorState,
    renderMissed,
    renderMonthView,
    renderSkeleton,
    renderWeek,
    subtitleText
} from './CalendarView.js';

const PROGRESS_RENDER_INTERVAL_MS = 400;
const VIEW_STORAGE_KEY = 'calendarView';
const HIDDEN_KEY_PREFIX = 'calendar_missed_hidden_';
const RATED_KEY_PREFIX = 'calendar_rated_';

function ensureNavigationState() {
    if (window.navigation && typeof window.navigation.updateActivePage === 'function') {
        window.navigation.updateActivePage('calendar');
        return;
    }

    if (typeof Navigation !== 'undefined') {
        window.navigation = new Navigation('calendar');
    }
}

function translateStaticPage() {
    i18n.translatePage();
    document.title = i18n.get('calendar.page_title');
}

function readSavedView() {
    try {
        return localStorage.getItem(VIEW_STORAGE_KEY) === 'month' ? 'month' : 'agenda';
    } catch {
        return 'agenda';
    }
}

function saveView(view) {
    try { localStorage.setItem(VIEW_STORAGE_KEY, view); } catch { /* Per-viewer convenience only. */ }
}

/** The account's part of «missed» this browser keeps: hidden titles and the episodes rated by the last visit. */
async function readMissedMarks(userId) {
    try {
        const stored = await chrome.storage.local.get([HIDDEN_KEY_PREFIX + userId, RATED_KEY_PREFIX + userId]);
        const hidden = stored[HIDDEN_KEY_PREFIX + userId];
        return { hidden: new Set(Array.isArray(hidden) ? hidden.map(String) : []), rated: stored[RATED_KEY_PREFIX + userId] || {} };
    } catch {
        return { hidden: new Set(), rated: {} };
    }
}

async function writeHidden(userId, hidden) {
    try {
        await chrome.storage.local.set({ [`${HIDDEN_KEY_PREFIX}${userId}`]: [...hidden] });
    } catch (error) {
        console.warn('[Calendar] Hidden titles were not saved:', error);
    }
}

function fillStaticIcons(root) {
    root.querySelectorAll('[data-cal-icon]').forEach((node) => {
        node.innerHTML = globalThis.Icons?.[node.dataset.calIcon] || '';
    });
}

function createCalendarPage(elements) {
    const { content, subtitle, status, viewSwitch, filters, onlyWatchingButton } = elements;
    const state = {
        kind: 'loading',
        userId: null,
        data: null,
        final: false,
        progress: null,
        watchProgress: {},
        rated: {},           // kinoId -> rated "season:episode" keys
        hidden: new Set(),
        reminders: [],
        bellsPressed: 0, // whose lists are not kept yet
        view: readSavedView(),
        filterKind: 'all',
        onlyWatching: false,
        weekOffset: 0,
        weekOpen: null,
        agendaDays: AGENDA_STEP_DAYS,
        monthOffset: 0,
        selectedDay: toDateKey(new Date()),
        missedExpanded: false
    };
    // The choices «Back» from a film returns to; the view itself is remembered on this device.
    const kept = ['filterKind', 'onlyWatching', 'weekOffset', 'weekOpen', 'agendaDays', 'monthOffset', 'selectedDay', 'missedExpanded'];
    Object.assign(state, Utils.keepPlace(() => ({ view: Object.fromEntries(kept.map(name => [name, state[name]])) })).view);

    /** @param {boolean|null} shown - null while it is not known yet: the controls hold their place. */
    const showControls = (shown) => [viewSwitch, filters].forEach((node) => {
        node.hidden = shown === false;
        node.classList.toggle('holds-place', shown === null);
    });

    const syncControls = () => {
        viewSwitch.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === state.view)));
        filters.querySelectorAll('[data-kind]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.kind === state.filterKind)));
        onlyWatchingButton.setAttribute('aria-pressed', String(state.onlyWatching));
    };

    const paint = () => {
        syncControls();
        if (state.kind === 'signed-out') {
            showControls(false);
            subtitle.textContent = i18n.get('calendar.subtitle');
            // A guest has no lists, so the page does not say that they are empty.
            setMarkup(content, Utils.guestHtml('calendar.guest', 'rows'));
            content.setAttribute('aria-busy', 'false');
            return;
        }
        if (state.kind === 'error') {
            showControls(false);
            subtitle.textContent = '';
            setMarkup(content, renderErrorState());
            content.setAttribute('aria-busy', 'false');
            return;
        }
        const events = state.data?.events || [];
        if (state.kind === 'loading' || (!events.length && !state.final)) {
            showControls(null);
            subtitle.textContent = progressText(state.progress);
            setMarkup(content, renderSkeleton());
            content.setAttribute('aria-busy', 'true');
            return;
        }
        if (!events.length) {
            showControls(false);
            subtitle.textContent = i18n.get('calendar.subtitle');
            setMarkup(content, renderEmptyState());
            content.setAttribute('aria-busy', 'false');
            return;
        }

        showControls(true);
        const now = new Date();
        const filtered = filterEvents(events, { kind: state.filterKind, onlyWatching: state.onlyWatching });
        const agenda = buildAgenda(filtered, { now, days: state.agendaDays });
        subtitle.textContent = progressText(state.progress) || subtitleText(agenda.upcomingIn30);

        const reminderIds = new Set(state.reminders.map(item => item.id));
        const missed = state.filterKind === 'movie'
            ? ''
            : renderMissed(buildMissed(events, withRatedEpisodes(state.watchProgress, state.rated), { now, hidden: state.hidden }), {
                expanded: state.missedExpanded,
                hiddenCount: state.hidden.size,
                now
            });
        const body = state.view === 'month'
            ? renderMonthView(buildMonth(filtered, { now, offset: state.monthOffset }), {
                offset: state.monthOffset,
                selectedDay: state.selectedDay,
                events: filtered,
                now
            })
            : renderWeek(buildWeek(filtered, { now, offset: state.weekOffset }), { offset: state.weekOffset, openDay: state.weekOpen })
                + renderAgenda(agenda, { days: state.agendaDays, now, reminders: reminderIds });
        setMarkup(content, missed + body);
        content.setAttribute('aria-busy', String(!state.final));
    };

    const findEventByReminder = id => (state.data?.events || []).find(event => event.airDate && reminderId(event) === id);

    const showReminder = (id, reminder) => {
        state.reminders = [...state.reminders.filter(item => item.id !== id), ...(reminder ? [reminder] : [])];
        paint();
    };
    const toggleReminder = async (button) => {
        const id = button.dataset.reminder;
        const before = state.reminders.find(item => item.id === id) || null;
        const event = findEventByReminder(id);
        if (!before && !event) return;
        const reminder = before ? null : { id, kinoId: event.kinoId, airDate: event.airDate, title: event.showName, text: episodeText(event) };
        showReminder(id, reminder);
        state.bellsPressed += 1;
        let kept = null;
        try {
            kept = await changeReminder(id, reminder, { uid: state.userId });
        } catch (error) {
            console.warn('[Calendar] Reminder was not saved:', error);
            showReminder(id, before);
            Utils.showToast(i18n.get('calendar.remind_failed'), 'error');
        }
        state.bellsPressed -= 1;
        if (!kept || state.bellsPressed) return;
        state.reminders = kept;
        paint();
    };

    const setMissedHidden = (kinoId, isHidden) => {
        state.hidden[isHidden ? 'add' : 'delete'](kinoId);
        void writeHidden(state.userId, state.hidden);
    };
    const hideMissed = (kinoId) => {
        setMissedHidden(kinoId, true);
        const title = state.data.events.find(event => String(event.kinoId) === kinoId)?.showName || '';
        Utils.showToast(i18n.get('calendar.hidden_one').replace('{title}', () => title), 'info', 3000, {
            actionLabel: i18n.get('confirm_dialog.undo'),
            onAction: () => {
                setMissedHidden(kinoId, false);
                paint();
            }
        });
    };

    const handleAction = (button) => {
        const action = button.dataset.action;
        if (action === 'week-prev') state.weekOffset = Math.max(0, state.weekOffset - 1);
        else if (action === 'week-next') state.weekOffset += 1;
        else if (action === 'week-open') state.weekOpen = state.weekOpen === button.dataset.day ? null : button.dataset.day;
        else if (action === 'agenda-more') state.agendaDays += AGENDA_STEP_DAYS;
        else if (action === 'month-prev') state.monthOffset = Math.max(0, state.monthOffset - 1);
        else if (action === 'month-next') state.monthOffset = Math.min(MONTHS_AHEAD, state.monthOffset + 1);
        else if (action === 'select-day') state.selectedDay = button.dataset.day;
        else if (action === 'toggle-missed') state.missedExpanded = !state.missedExpanded;
        else if (action === 'hide-missed') hideMissed(button.dataset.kinoId);
        else if (action === 'unhide-missed') {
            state.hidden = new Set();
            void writeHidden(state.userId, state.hidden);
        } else if (action === 'remind') {
            toggleReminder(button);
            return;
        } else if (action === 'retry') {
            elements.onRetry?.();
            return;
        } else {
            return;
        }
        if (action === 'month-prev' || action === 'month-next') {
            // The chosen day follows the month: today in this month, the 1st in others.
            const now = new Date();
            state.selectedDay = state.monthOffset === 0 ? toDateKey(now) : toDateKey(new Date(now.getFullYear(), now.getMonth() + state.monthOffset, 1));
        }
        let focusKey = `[data-action="${action}"]`;
        if (action === 'select-day') focusKey = `[data-day="${button.dataset.day}"]`;
        // The pressed one is gone: the next title, or the way back to the hidden ones.
        else if (action === 'hide-missed' || action === 'unhide-missed') focusKey = '[data-action$="hide-missed"]';
        paint();
        content.querySelector(focusKey)?.focus({ preventScroll: true });
    };

    content.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-action]');
        if (button && content.contains(button)) handleAction(button);
    });
    viewSwitch.addEventListener('click', (event) => {
        const button = event.target.closest('[data-view]');
        if (!button) return;
        state.view = button.dataset.view;
        saveView(state.view);
        paint();
    });
    filters.addEventListener('click', (event) => {
        const kindButton = event.target.closest('[data-kind]');
        if (kindButton) state.filterKind = kindButton.dataset.kind;
        else if (event.target.closest('#calendarOnlyWatching')) state.onlyWatching = !state.onlyWatching;
        else return;
        paint();
    });

    return {
        state,
        paint,
        reset(kind = 'loading') {
            status.replaceChildren();
            Object.assign(state, { kind, data: null, final: false, progress: null, watchProgress: {}, rated: {}, hidden: new Set(), reminders: [] });
            paint();
        }
    };
}

async function init() {
    ensureNavigationState();

    // The language is known before anything is painted.
    await i18n.init();
    translateStaticPage();
    fillStaticIcons(document.querySelector('.calendar-root'));

    const elements = {
        content: document.getElementById('calendarContent'),
        subtitle: document.getElementById('calendarSubtitle'),
        status: document.getElementById('calendarStatus'),
        viewSwitch: document.getElementById('calendarViewSwitch'),
        filters: document.getElementById('calendarFilters'),
        onlyWatchingButton: document.getElementById('calendarOnlyWatching')
    };
    const page = createCalendarPage(elements);
    const { state } = page;
    const manager = window.firebaseManager || null;

    // Each load belongs to one account; a load that an auth change overtook paints nothing.
    let generation = 0;
    let shownUserId;

    // Where the viewer is in each series: the player's position from every device (the cloud
    // copy) and the episodes they rated, so a rated or watched episode is not reported as missed.
    const ratingService = () => {
        try { return manager?.getSeriesEpisodeRatingService?.() || null; } catch { return null; }
    };
    const refreshPositions = async (userId, events, asked, isCurrent) => {
        const ids = [...new Set((events || [])
            .filter(event => !event.isMovie && event.listStatus === 'watching')
            .map(event => String(event.kinoId)))]
            .filter(id => !asked.has(id));
        ids.forEach(id => asked.add(id));
        const [cloud, rated] = await Promise.all([
            typeof ProgressService !== 'undefined' ? new ProgressService().getAllProgress().catch(() => null) : null,
            readRatedEpisodes(ratingService(), userId, ids)
        ]);
        if (!isCurrent()) return;
        if (cloud) state.watchProgress = { ...state.watchProgress, ...cloud };
        Object.assign(state.rated, rated);
        if (state.kind === 'data') page.paint();
        void chrome.storage.local.set({ [RATED_KEY_PREFIX + userId]: state.rated }).catch(() => {});
    };

    // What this browser keeps for the account: on screen before the sign-in is confirmed and fresh
    // dates arrive. Asked for again, it leaves the page as it is.
    const NOTHING_KEPT = { userId: null, found: null };
    let kept = NOTHING_KEPT;
    const showKept = (userId) => {
        if (kept.userId === userId) return kept.found;
        page.reset('loading');
        state.userId = userId;
        const own = kept = { userId, found: null };
        own.found = Promise.all([
            readCalendarSnapshot({ userId }).catch(() => null),
            readWatchingProgress(),
            readMissedMarks(userId),
            loadReminders({ uid: userId, db: null })
        ]).then(([snapshot, watchProgress, marks, reminders]) => {
            if (kept !== own) return;
            Object.assign(state, { watchProgress, ...marks, reminders });
            if (!snapshot?.events?.length) return;
            Object.assign(state, { kind: 'data', data: snapshot });
            page.paint();
        });
        return own.found;
    };
    /** The dates on screen stay under a line that says they were not refreshed. */
    const showStale = () => {
        Object.assign(state, { final: true, progress: null });
        page.paint();
        elements.status.replaceChildren(Utils.retryBanner('errors.refresh_failed', elements.onRetry, 'warning'));
    };

    const load = async (userId) => {
        const current = ++generation;
        shownUserId = userId;
        const isCurrent = () => current === generation;
        if (!userId) {
            kept = NOTHING_KEPT;
            page.reset('signed-out');
            return;
        }
        await showKept(userId);
        if (!isCurrent()) return;
        const shown = state.data?.events;
        const asked = new Set();
        void refreshPositions(userId, shown, asked, isCurrent);
        void loadReminders({ uid: userId }).then((items) => {
            // A bell pressed meanwhile brings its own, newer list.
            if (!isCurrent() || state.bellsPressed) return;
            state.reminders = items;
            if (state.kind === 'data') page.paint();
        });

        // Fresh dates. Without any on the page they are painted as titles resolve; those already
        // there stay as they are until all the fresh ones have come.
        let lastPaint = 0;
        try {
            const result = await fetchCalendarEpisodes({
                userId,
                onProgress: (partial, progress) => {
                    if (!isCurrent() || shown?.length) return;
                    Object.assign(state, { kind: 'data', data: partial, progress });
                    const now = Date.now();
                    if (now - lastPaint < PROGRESS_RENDER_INTERVAL_MS && progress.done < progress.total) return;
                    lastPaint = now;
                    page.paint();
                }
            });
            if (!isCurrent()) return;
            Object.assign(state, { kind: 'data', data: result, final: true, progress: null });
            page.paint();
            void refreshPositions(userId, result?.events, asked, isCurrent);
        } catch (error) {
            console.error('[Calendar]', error);
            if (!isCurrent()) return;
            if (state.data?.events?.length) showStale();
            else page.reset('error');
        }
    };
    const open = async () => {
        try {
            void manager.savedUserId().then(saved => { if (saved && shownUserId === undefined) return showKept(saved); });
            const user = await manager.getVisitor();
            // Signing in meanwhile has started its own load.
            if (shownUserId === undefined) load(user?.uid || null);
        } catch (error) {
            console.error('[Calendar]', error);
            if (state.kind === 'data') showStale();
            else page.reset('error');
        }
    };
    elements.onRetry = () => {
        if (state.kind !== 'data') {
            kept = NOTHING_KEPT;
            page.reset('loading');
        }
        return shownUserId ? load(shownUserId) : open();
    };

    // Signing in or out in another tab reaches this page as authStateChanged.
    window.addEventListener('authStateChanged', (event) => {
        const userId = event.detail?.user?.uid || null;
        if (userId === shownUserId) return;
        load(userId);
    });

    chrome.runtime?.onMessage?.addListener?.((message) => {
        if (message?.type !== 'SETTINGS_UPDATED' || !message.settings?.language) return;
        i18n.init().then(() => {
            translateStaticPage();
            page.paint();
        });
    });

    await open();
}

document.addEventListener('DOMContentLoaded', init);
