import { i18n } from '../../shared/i18n/I18n.js';
import { setMarkup } from '../../shared/utils/setMarkup.js';
import { fetchCalendarEpisodes, readCalendarSnapshot } from '../../shared/services/CalendarService.js';
import { readRatedEpisodes, readWatchingProgress, toDateKey, withRatedEpisodes } from '../../shared/utils/CalendarProgress.js';
import { loadReminders, saveReminders } from '../../shared/services/CalendarReminderService.js';
import {
    AGENDA_STEP_DAYS,
    MONTHS_AHEAD,
    buildAgenda,
    buildMissed,
    buildMonth,
    buildWeek,
    episodeText,
    filterEvents,
    reminderId,
    renderAgenda,
    renderEmptyState,
    renderErrorState,
    renderMissed,
    renderMonthView,
    renderSignedOutState,
    renderSkeleton,
    renderStatusLine,
    renderWeek,
    subtitleText
} from './CalendarView.js';

const PROGRESS_RENDER_INTERVAL_MS = 400;
const AUTH_READY_TIMEOUT_MS = 10000;
const VIEW_STORAGE_KEY = 'calendarView';
const HIDDEN_KEY_PREFIX = 'calendar_missed_hidden_';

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

async function readHidden(userId) {
    try {
        const key = `${HIDDEN_KEY_PREFIX}${userId}`;
        const list = (await chrome.storage.local.get([key]))[key];
        return new Set(Array.isArray(list) ? list.map(String) : []);
    } catch {
        return new Set();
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

    const setControlsVisible = (visible) => {
        viewSwitch.hidden = !visible;
        filters.hidden = !visible;
    };

    const syncControls = () => {
        viewSwitch.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === state.view)));
        filters.querySelectorAll('[data-kind]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.kind === state.filterKind)));
        onlyWatchingButton.setAttribute('aria-pressed', String(state.onlyWatching));
    };

    const paint = () => {
        syncControls();
        setMarkup(status, renderStatusLine(state.progress));
        if (state.kind === 'signed-out') {
            setControlsVisible(false);
            subtitle.textContent = i18n.get('calendar.subtitle');
            setMarkup(content, renderSignedOutState());
            content.setAttribute('aria-busy', 'false');
            return;
        }
        if (state.kind === 'error') {
            setControlsVisible(false);
            setMarkup(content, renderErrorState());
            content.setAttribute('aria-busy', 'false');
            return;
        }
        const events = state.data?.events || [];
        if (state.kind === 'loading' || (!events.length && !state.final)) {
            setControlsVisible(false);
            setMarkup(content, renderSkeleton());
            content.setAttribute('aria-busy', 'true');
            return;
        }
        if (!events.length) {
            setControlsVisible(false);
            subtitle.textContent = i18n.get('calendar.subtitle');
            setMarkup(content, renderEmptyState());
            content.setAttribute('aria-busy', 'false');
            return;
        }

        setControlsVisible(true);
        const now = new Date();
        const filtered = filterEvents(events, { kind: state.filterKind, onlyWatching: state.onlyWatching });
        const agenda = buildAgenda(filtered, { now, days: state.agendaDays });
        subtitle.textContent = subtitleText(agenda.upcomingIn30);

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

    const toggleReminder = async (button) => {
        const id = button.dataset.reminder;
        const previous = state.reminders;
        const exists = previous.some(item => item.id === id);
        let next;
        if (exists) {
            next = previous.filter(item => item.id !== id);
        } else {
            const event = findEventByReminder(id);
            if (!event) return;
            next = [...previous, { id, kinoId: event.kinoId, airDate: event.airDate, title: event.showName, text: episodeText(event) }];
        }
        state.reminders = next;
        paint();
        try {
            state.reminders = await saveReminders(next, { uid: state.userId });
        } catch (error) {
            console.warn('[Calendar] Reminder was not saved:', error);
            state.reminders = previous;
        }
        paint();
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
        else if (action === 'hide-missed') {
            state.hidden.add(String(button.dataset.kinoId));
            void writeHidden(state.userId, state.hidden);
        } else if (action === 'unhide-missed') {
            state.hidden = new Set();
            void writeHidden(state.userId, state.hidden);
        } else if (action === 'remind') {
            void toggleReminder(button);
            return;
        } else if (action === 'sign-in') {
            window.navigation?.showAuthModal?.('login');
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
        const focusKey = button.dataset.action === 'select-day' ? `[data-day="${button.dataset.day}"]` : `[data-action="${action}"]`;
        paint();
        content.querySelector(focusKey)?.focus({ preventScroll: true });
    };

    content.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-action]');
        if (button && content.contains(button)) handleAction(button);
    });
    // Posters that fail to load leave an empty well (the CSP blocks inline onerror).
    content.addEventListener('error', (event) => {
        const img = event.target;
        if (img?.tagName !== 'IMG' || !img.parentElement?.classList.contains('cal-thumb')) return;
        img.parentElement.classList.add('is-empty');
        img.remove();
    }, true);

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
            Object.assign(state, { kind, data: null, final: false, progress: null, watchProgress: {}, rated: {}, hidden: new Set(), reminders: [], missedExpanded: false });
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
    const refreshPositions = async (userId, events, isCurrent) => {
        const ids = [...new Set((events || [])
            .filter(event => !event.isMovie && event.listStatus === 'watching')
            .map(event => String(event.kinoId)))]
            .filter(id => !(id in state.rated));
        const [cloud, rated] = await Promise.all([
            typeof ProgressService !== 'undefined' ? new ProgressService().getAllProgress().catch(() => null) : null,
            readRatedEpisodes(ratingService(), userId, ids)
        ]);
        if (!isCurrent()) return;
        if (cloud) state.watchProgress = { ...state.watchProgress, ...cloud };
        for (const id of ids) state.rated[id] = rated[id] || [];
        if (state.kind === 'data') page.paint();
    };

    const load = async (userId) => {
        const current = ++generation;
        shownUserId = userId;
        const isCurrent = () => current === generation;
        if (!userId) {
            page.reset('signed-out');
            return;
        }
        page.reset('loading');
        state.userId = userId;

        // 1. Instant paint from the last result while fresh data loads.
        const [snapshot, watchProgress, hidden] = await Promise.all([
            readCalendarSnapshot({ userId }).catch(() => null),
            readWatchingProgress(),
            readHidden(userId)
        ]);
        if (!isCurrent()) return;
        Object.assign(state, { watchProgress, hidden });
        if (snapshot?.events?.length) {
            Object.assign(state, { kind: 'data', data: snapshot });
            page.paint();
        }
        void refreshPositions(userId, snapshot?.events, isCurrent);
        void loadReminders({ uid: userId }).then((items) => {
            if (!isCurrent()) return;
            state.reminders = items;
            if (state.kind === 'data') page.paint();
        });

        // 2. Fresh data, painted as titles resolve, with the 'updating N of M' line.
        let lastPaint = 0;
        try {
            const result = await fetchCalendarEpisodes({
                userId,
                onProgress: (partial, progress) => {
                    if (!isCurrent()) return;
                    state.progress = progress;
                    // A snapshot already fills the page: only the status line moves, no flicker.
                    if (!snapshot?.events?.length) Object.assign(state, { kind: 'data', data: partial });
                    const now = Date.now();
                    if (now - lastPaint < PROGRESS_RENDER_INTERVAL_MS && progress.done < progress.total) return;
                    lastPaint = now;
                    page.paint();
                }
            });
            if (!isCurrent()) return;
            Object.assign(state, { kind: 'data', data: result, final: true, progress: null });
            page.paint();
            void refreshPositions(userId, result?.events, isCurrent);
        } catch (error) {
            console.error('[Calendar]', error);
            if (!isCurrent()) return;
            state.progress = null;
            if (state.data?.events?.length) {
                state.final = true; // keep what is already shown
                page.paint();
            } else {
                state.kind = 'error';
                page.paint();
            }
        }
    };
    elements.onRetry = () => load(shownUserId);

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

    // An unresolved auth state is not a guest session: keep the skeleton until Firebase answers.
    if (manager) {
        await manager.waitForAuthReady?.(AUTH_READY_TIMEOUT_MS);
        const userId = manager.getCurrentUser?.()?.uid || null;
        if (!userId && !manager.isAuthReady) return; // authStateChanged will start the load
        if (shownUserId === undefined) load(userId);
        return;
    }
    // A page without Firebase cannot tell who is signed in; the service falls back to the stored account.
    load(await readStoredUserId());
}

async function readStoredUserId() {
    try {
        const result = await chrome.storage.local.get(['user']);
        return result.user?.uid || null;
    } catch {
        return null;
    }
}

document.addEventListener('DOMContentLoaded', init);
