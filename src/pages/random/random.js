
import { i18n } from '../../shared/i18n/I18n.js';
import { RandomWheelAudio } from './RandomWheelAudio.js';
import { RandomWheelCanvas, buildPhysicsSpinPlan, buildWheelSectors, computeSpinTargetAngle, sampleSpinCurve, computeAnticipationOffset, secureRandom } from './RandomWheelCanvas.js';
import { describeRound, listRounds, loadMarathonItems, raterIds, scoreWatched } from '../../shared/utils/marathonHistory.js';

const DEFAULT_SPINNER_POSTER = '/src/shared/assets/icons/app/icon128-white.png';
const PREVIEW_POSTERS = [];
const DEFAULT_ROLL_DURATION_SECONDS = 6;
const MIN_ROLL_DURATION_SECONDS = 2;
const MAX_ROLL_DURATION_SECONDS = 1800;
const ROLL_DURATION_STORAGE_KEY = 'random_wheel_duration_seconds';
const ROLL_VOLUME_STORAGE_KEY = 'random_wheel_volume_percent';
const RECENT_RESULTS_STORAGE_KEY = 'random_recent_results';
const SKIP_SEEN_STORAGE_KEY = 'random_skip_seen';
const RECENT_RESULTS_LIMIT = 30;
const POOL_DAILY_BONUS_PERCENT = 5;
const POOL_DAILY_WEIGHT_STEP = POOL_DAILY_BONUS_PERCENT / 100;
// Kinopoisk draws per roll while looking for an unseen movie; each costs API quota.
const SKIP_SEEN_MAX_ATTEMPTS = 3;
const DEFAULT_ROLL_VOLUME_PERCENT = 100;
const MIN_YEAR = 1900;
const MAX_YEAR = new Date().getFullYear();
const MAX_VOTES = 2000000;
// Votes are spread over orders of magnitude: an even scale would squeeze most films into its first pixels.
const VOTE_STOPS = [0, 100, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000, MAX_VOTES];
const DEFAULT_RANGES = {
    year: { min: MIN_YEAR, max: MAX_YEAR, gap: 0, from: 1990, to: MAX_YEAR },
    rating: { min: 1, max: 10, gap: 0.5, from: 7, to: 10 },
    votes: { min: 0, max: MAX_VOTES, gap: 100, from: 10000, to: MAX_VOTES }
};
// Genres the Type group already covers; saved choices move to these types.
const GENRES_COVERED_BY_TYPE = { мультфильм: ['cartoon', 'animated-series'], аниме: ['anime'] };
// Page modes: the URL hash (#pick, #pool, #marathon) wins over the mode remembered on this device.
const RANDOM_MODES = ['pick', 'pool', 'marathon'];
const RANDOM_MODE_STORAGE_KEY = 'random_page_mode';
// Newer rounds of the marathon history; the rest wait behind a button.
const HISTORY_ROUNDS_SHOWN = 6;
function getSafePosterUrl(value) {
    return typeof PosterUrl !== 'undefined' ? PosterUrl.safe(value) : '';
}

function getMarathonPosterUrls(value, kpId) {
    const urls = [];
    const savedUrl = getSafePosterUrl(value);
    if (savedUrl) urls.push(savedUrl);

    const movieId = Number(kpId);
    if (Number.isSafeInteger(movieId) && movieId > 0) {
        const fallbackUrl = `https://st.kp.yandex.net/images/film_iphone/iphone360_${movieId}.jpg`;
        if (!urls.includes(fallbackUrl)) urls.push(fallbackUrl);
    }

    return urls;
}

/**
 * RandomManager - Controller for the Random Movie page
 */
const svgIcon = (name, path, size = 18) => `<svg data-icon="${name}" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="${path}"/></svg>`;
const ADD_ICON = svgIcon('PLUS', 'M10 4V16M4 10H16');
const ADDED_ICON = svgIcon('CHECK', 'M4 10.6L8 14.6L16 5.4');
const RETRY_ICON = svgIcon('REFRESH', 'M3 9A7 7 0 0 1 15.6 5.6L17 7M17 3V7H13M17 11A7 7 0 0 1 4.4 14.4L3 13M3 17V13H7', 16);

class RandomManager {
    constructor() {
        this.types = [];
        this.genres = [];
        this.countries = [];
        this.elements = {
            typeTags: document.getElementById('typeTags'),
            genreTags: document.getElementById('genreTags'),
            countryTags: document.getElementById('countryTags'),
            yearFrom: document.getElementById('yearFrom'),
            yearTo: document.getElementById('yearTo'),
            ratingFrom: document.getElementById('ratingFrom'),
            ratingTo: document.getElementById('ratingTo'),
            votesFrom: document.getElementById('votesFrom'),
            votesTo: document.getElementById('votesTo'),
            resetBtn: document.getElementById('resetFiltersBtn'),
            rollDiceBtn: document.getElementById('rollDiceBtn'),
            initialState: document.getElementById('initialState'),
            loadingState: document.getElementById('loadingState'),
            resultContainer: document.getElementById('resultContainer'),
            movieResult: document.getElementById('movieResult'),
            errorState: document.getElementById('errorState'),
            configHeader: document.getElementById('configHeader'),
            configBody: document.getElementById('configBody'),
            toggleConfigBtn: document.getElementById('toggleConfigBtn'),
            tryAgainBtn: document.getElementById('tryAgainBtn')
        };

        this.kinopoiskService = new KinopoiskService();

        // ── Pool State ──
        this.pool = [];        // [{ kpId, title, year, poster, rating }]
        this.currentMovie = null;
        this.POOL_KEY = 'randomPool';
        this._searchTimer = null;
        this._poolSearchId = 0;
        this._marathonSearchId = 0;
        this._requestId = 0;
        this._findBusy = false;
        this._posterSpinId = 0;
        this._modalFocus = new Map();
        this._modalKeyHandlers = [];
        this.rollAnimRunning = false;
        this._rollAnimationId = 0;
        this._wheelCanvas = null;
        this._marathonRenderDeferred = false;
        const storedRollVolume = localStorage.getItem(ROLL_VOLUME_STORAGE_KEY);
        const savedRollVolume = storedRollVolume === null ? DEFAULT_ROLL_VOLUME_PERCENT : Number(storedRollVolume);
        this.rollVolumePercent = Number.isInteger(savedRollVolume) && savedRollVolume >= 0 && savedRollVolume <= 100
            ? savedRollVolume : DEFAULT_ROLL_VOLUME_PERCENT;
        this._rollAudio = new RandomWheelAudio(this.rollVolumePercent / 100);
        window.addEventListener('pagehide', () => this._cleanup());
        const savedRollDuration = Number(localStorage.getItem(ROLL_DURATION_STORAGE_KEY));
        this.rollDurationSeconds = Number.isInteger(savedRollDuration)
            && savedRollDuration >= MIN_ROLL_DURATION_SECONDS
            && savedRollDuration <= MAX_ROLL_DURATION_SECONDS
            ? savedRollDuration : DEFAULT_ROLL_DURATION_SECONDS;
        this.marathonService = null;
        this.marathonState = { round: null, items: [] };
        this.marathonIsAdmin = false;
        this._marathonUnsubscribe = null;
        this._marathonSearchTimer = null;
        this._marathonMutationRunning = false;
        this._marathonPendingAction = null;
        this._marathonAuthRefreshId = 0;
        this._marathonPendingRemovals = new Set();
        this._marathonPendingAdds = new Map();
        this.activeMode = 'pick';
        // Until auth and the first round snapshot arrive, the Marathon mode says it is loading.
        this._marathonLoading = true;

        this.init();

    }


    async init() {
        await i18n.init();
        if (this._disposed) return;
        // The wheel overlay is built from translated text, so the locale must be loaded first.
        this._buildRollOverlay();
        i18n.translatePage();
        
        this.populateFilterData();
        this.renderTags();
        this.setupSliders();
        this.loadPreferences();
        this._renderConfigSummary();
        this.setupEventListeners();
        this._syncSearchLabels();
        this._setupModeTabs();
        await this.loadPool();
        if (this._disposed) return;
        await this.initMarathon();
        if (this._disposed) return;

        // Listen for language changes
        this._settingsMessageHandler = (message) => {
            if (message.type === 'SETTINGS_UPDATED') {
                this.handleSettingsUpdate(message.settings);
            }
        };
        chrome.runtime.onMessage.addListener(this._settingsMessageHandler);
    }

    async handleSettingsUpdate(settings) {
        if (settings.language && settings.language !== this._renderedLocale) {
            const localeId = this._localeRefreshId = (this._localeRefreshId || 0) + 1;
            await i18n.init();
            if (!this._disposed && localeId === this._localeRefreshId) {
                const filters = this.getFilters();
                i18n.translatePage();
                this.populateFilterData();
                this.renderTags();
                this._restoreTagFilters(filters);
                this._renderConfigSummary();
                // Marathon and pool text is rendered from the locale, not data-i18n.
                this._syncSearchLabels();
                this._syncRollOverlayLocale();
                this._renderMarathon();
                this._renderMarathonHistory();
                this._refreshPoolList();
                this.setupSliders();
                if (this.currentMovie && !this._findBusy && this.elements.movieResult.style.display !== 'none') {
                    const focused = document.activeElement;
                    const focusClass = ['cmc-reload-btn', 'cmc-pool-btn', 'cmc-watch-btn'].find(name => focused?.classList.contains(name));
                    await this.displayMovie(this.currentMovie, { transition: false });
                    if (focusClass) this.elements.movieResult.querySelector(`.${focusClass}`)?.focus();
                }
                if (this.elements.errorState.style.display !== 'none' && this._failureKind) this._showFailure(this._failureKind);
            }
        }
    }

    populateFilterData() {
        Object.assign(this, DiscoveryFilters.getOptions(i18n));
        this.genres = this.genres.filter(genre => !Object.hasOwn(GENRES_COVERED_BY_TYPE, genre.value));
    }

    setupSliders() {
        this.rangeControls?.forEach(control => control.destroy());
        this.rangeControls = [];
        for (const [prefix, range] of Object.entries(DEFAULT_RANGES)) {
            this.initDoubleSlider(prefix, range.min, range.max, range.gap, prefix === 'votes' ? VOTE_STOPS : null);
        }
    }

    _formatVotes(value) {
        const count = Number(value);
        const text = count >= 1000 ? Utils.formatCompactNumber(count, i18n.currentLocale) : String(count);
        return count >= MAX_VOTES ? `${text}+` : text;
    }

    initDoubleSlider(idPrefix, minLimit, maxLimit, minGap, stops = null) {
        const formatValue = val => idPrefix === 'votes' ? this._formatVotes(val) : val;
        const fieldLabel = document.getElementById(`${idPrefix}Slider`).parentElement.querySelector('label').textContent.trim();
        const control = RangeControl.enhance(document.getElementById(`${idPrefix}From`), document.getElementById(`${idPrefix}To`), {
            min: minLimit, max: maxLimit, minGap,
            fromDisplay: document.getElementById(`${idPrefix}MinDisplay`),
            toDisplay: document.getElementById(`${idPrefix}MaxDisplay`),
            rangeBar: document.getElementById(`${idPrefix}RangeBar`),
            formatValue, stops,
            fromLabel: `${fieldLabel}: ${i18n.get('random.config.min')}`,
            toLabel: `${fieldLabel}: ${i18n.get('random.config.max')}`,
            fromFieldLabel: i18n.get('search.from'),
            toFieldLabel: i18n.get('search.to'),
            onCommit: () => this.savePreferences()
        });
        this.rangeControls.push(control);
    }

    renderTags() {
        this._renderedLocale = i18n.currentLocale;
        let legendId = null;
        for (const [type, values, container] of [
            ['type', this.types, this.elements.typeTags],
            ['genre', this.genres, this.elements.genreTags],
            ['country', this.countries, this.elements.countryTags]
        ]) {
            container.replaceChildren(...values.map(value => this.createTag(value, type)));
            const label = container.closest('.filter-disclosure, .filter-section')
                ?.querySelector('.filter-disclosure__label, label')?.textContent.trim() || '';
            FilterChoice.enhanceGroup(container, {
                label, labels: this.getChoiceStateLabels(),
                legendLabels: this.getChoiceStateLegendLabels(),
                showLegend: legendId === null, legendId, compactLimit: 6,
                moreLabel: i18n.get('filter_controls.more'), lessLabel: i18n.get('filter_controls.less')
            });
            legendId ||= container.querySelector('.filter-choices__legend')?.id || null;
            FilterChoice.enhanceSummary(container, {
                empty: i18n.get('filter_controls.any'),
                include: i18n.get('filter_controls.included_count'),
                exclude: i18n.get('filter_controls.excluded_count')
            });
        }
    }

    getChoiceStateLabels() {
        return Object.fromEntries(['neutral', 'include', 'exclude'].map(state => [state, i18n.get(`random.tag_states.${state}`)]));
    }

    getChoiceStateLegendLabels() {
        return Object.fromEntries(['neutral', 'include', 'exclude'].map(state => [state, i18n.get(`random.tag_state_legend.${state}`)]));
    }

    createTag(data, type) {
        const label = typeof data === 'object' && data !== null ? data.label : data;
        const value = typeof data === 'object' && data !== null ? data.value : data;
        const button = FilterChoice.create({ label, value, className: 'tag-btn', labels: this.getChoiceStateLabels() });
        button.dataset.type = type;
        return button;
    }

    _setTagState(button, state) {
        FilterChoice.setState(button, state, { emit: false });
    }

    _restoreTagFilters(filters) {
        for (const button of document.querySelectorAll('.tag-btn')) {
            const keys = { type: 'types', genre: 'genres', country: 'countries' };
            const key = keys[button.dataset.type];
            const exclude = `exclude${key[0].toUpperCase()}${key.slice(1)}`;
            const state = Array.isArray(filters[exclude]) && filters[exclude].includes(button.dataset.value) ? 'exclude'
                : Array.isArray(filters[key]) && filters[key].includes(button.dataset.value) ? 'include' : 'neutral';
            this._setTagState(button, state);
        }
    }

    setDefaultFilters() {
        // Set default values for sliders
        const filterIds = Object.fromEntries(Object.entries(DEFAULT_RANGES).flatMap(([prefix, range]) =>
            [[`${prefix}From`, range.from], [`${prefix}To`, range.to]]));

        Object.keys(filterIds).forEach(id => {
            const el = document.getElementById(id);
            if(el) {
                el.value = filterIds[id];
                // Trigger input event to update slider visuals
                el.dispatchEvent(new Event('input'));
            }
        });
        this.rangeControls?.forEach(control => control.syncFromNative());
    }

    setupEventListeners() {
        // Use Delegation for Tags
        document.body.addEventListener('click', (e) => {
            const btn = e.target.closest('.tag-btn');
            if (btn) {
                this.handleTagClick(btn);
            }
        });

        // Reset
        this.elements.resetBtn.addEventListener('click', (e) => {
            e.stopPropagation(); // Prevent header toggle
            this.resetFilters();
        });

        // Toggle Config
        if (this.elements.configHeader) {
            this.elements.configHeader.addEventListener('click', () => this.toggleConfig());
        }

        // Roll Dice: the placeholder's button, and the one in the open filter panel
        for (const button of [this.elements.rollDiceBtn, document.getElementById('applyConfigBtn')]) {
            button?.addEventListener('click', () => this.findRandomMovie());
        }

        const skipSeenToggle = document.getElementById('skipSeenToggle');
        if (skipSeenToggle) {
            try {
                skipSeenToggle.checked = localStorage.getItem(SKIP_SEEN_STORAGE_KEY) !== 'false';
            } catch {
                // Default stays on.
            }
            skipSeenToggle.addEventListener('change', () => {
                try {
                    localStorage.setItem(SKIP_SEEN_STORAGE_KEY, String(skipSeenToggle.checked));
                } catch {
                    // The toggle still applies to this page view.
                }
            });
        }

        // Try Again
        if (this.elements.tryAgainBtn) {
            this.elements.tryAgainBtn.addEventListener('click', () => {
                if (this._failureKind === 'network') this.findRandomMovie(this._lastRandomFilters);
                else this.toggleConfig(true);
            });
        }

        this.setupPoolListeners();
        this._setupRollShortcut();
    }

    toggleConfig(forceState = null) {
        const body = this.elements.configBody;
        const btn = this.elements.toggleConfigBtn;
        
        if (!body || !btn) return;

        const isCollapsed = body.classList.contains('collapsed');
        const shouldExpand = forceState !== null ? forceState : isCollapsed;
        this.elements.configHeader.setAttribute('aria-expanded', String(shouldExpand));
        body.inert = !shouldExpand;

        if (shouldExpand) {
            body.classList.remove('collapsed');
        } else {
            body.classList.add('collapsed');
        }
    }

    handleTagClick(btn) {
        // FilterChoice owns the state cycle before this delegated persistence handler.
        this.savePreferences();
    }

    resetFilters() {
        this._cancelMovieRequest();
        document.querySelectorAll('.tag-btn').forEach(btn => {
            this._setTagState(btn, 'neutral');
        });
        
        this.setDefaultFilters();
        const skipSeenToggle = document.getElementById('skipSeenToggle');
        if (skipSeenToggle && !skipSeenToggle.checked) {
            skipSeenToggle.checked = true;
            skipSeenToggle.dispatchEvent(new Event('change'));
        }
        this.savePreferences();
        // A shown movie stays: only a cancelled search or a failure gives way to the start screen.
        if (this.elements.movieResult?.style.display !== 'flex') this.showState('initial');
    }

    getFilters() {
        const filters = {
            yearFrom: document.getElementById('yearFrom').value,
            yearTo: document.getElementById('yearTo').value,
            ratingFrom: document.getElementById('ratingFrom').value,
            ratingTo: document.getElementById('ratingTo').value,
            votesFrom: document.getElementById('votesFrom').value,
            votesTo: document.getElementById('votesTo').value,
            countries: [],
            excludeCountries: [],
            genres: [],
            excludeGenres: [],
            types: [],
            excludeTypes: []
        };

        document.querySelectorAll('.tag-btn').forEach(btn => {
            const state = btn.dataset.state;
            const value = btn.dataset.value;
            const type = btn.dataset.type; // 'genre' or 'country' or 'type'

            if (state === 'include') {
                if (type === 'type') filters.types.push(value);
                if (type === 'genre') filters.genres.push(value);
                if (type === 'country') filters.countries.push(value);
            } else if (state === 'exclude') {
                if (type === 'type') filters.excludeTypes.push(value);
                if (type === 'genre') filters.excludeGenres.push(value);
                if (type === 'country') filters.excludeCountries.push(value);
            }
        });

        return filters;
    }

    /** The last stop of the votes scale means "no upper limit", as its "2M+" label says. */
    _toRequestFilters(filters) {
        return Number(filters.votesTo) >= MAX_VOTES ? { ...filters, votesTo: '' } : filters;
    }

    savePreferences() {
        const filters = this.getFilters();
        const prefs = {
            year: { from: filters.yearFrom, to: filters.yearTo },
            rating: { from: filters.ratingFrom, to: filters.ratingTo },
            votes: { from: filters.votesFrom, to: filters.votesTo },
            types: filters.types,
            excludeTypes: filters.excludeTypes,
            genres: filters.genres,
            excludeGenres: filters.excludeGenres,
            countries: filters.countries,
            excludeCountries: filters.excludeCountries
        };
        localStorage.setItem('random_filter_preferences', JSON.stringify(prefs));
        this._renderConfigSummary();
    }

    /** One-line digest of the active filters, readable while the panel is collapsed. */
    _renderConfigSummary() {
        const summary = document.getElementById('configSummary');
        if (!summary) return;
        const filters = this.getFilters();
        const parts = [
            `${filters.yearFrom}–${filters.yearTo}`,
            `★ ${Number(filters.ratingFrom).toFixed(1)}–${Number(filters.ratingTo).toFixed(1)}`
        ];
        const votesFrom = Number(filters.votesFrom);
        const votesTo = Number(filters.votesTo);
        if (votesTo < MAX_VOTES) parts.push(this._configText('summary_votes_range', { from: this._formatVotes(votesFrom), to: this._formatVotes(votesTo) }));
        else if (votesFrom > 0) parts.push(this._configText('summary_votes_from', { from: this._formatVotes(votesFrom) }));
        const tags = [...document.querySelectorAll('.tag-btn')]
            .filter(button => button.dataset.state === 'include' || button.dataset.state === 'exclude')
            .map(button => {
                const text = button.querySelector('.tag-text')?.textContent || button.dataset.value;
                return button.dataset.state === 'exclude' ? `−${text}` : text;
            });
        const visibleTags = tags.slice(0, 4);
        if (tags.length > visibleTags.length) visibleTags.push(`+${tags.length - visibleTags.length}`);
        if (visibleTags.length) parts.push(visibleTags.join(', '));
        summary.textContent = parts.join(' · ');
    }

    _configText(key, params = {}) {
        let text = i18n.get(`random.config.${key}`);
        Object.entries(params).forEach(([name, value]) => { text = text.replaceAll(`{${name}}`, String(value)); });
        return text;
    }

    loadPreferences() {
        const saved = localStorage.getItem('random_filter_preferences');
        if (!saved) return;

        try {
            const prefs = JSON.parse(saved);
            if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return;

            // Restore sliders
            for (const [prefix, { min: low, max: high, gap, from: defaultFrom, to: defaultTo }] of Object.entries(DEFAULT_RANGES)) {
                const range = prefs[prefix] || {};
                const normalize = (value, fallback) => value !== null && value !== '' && value !== undefined && Number.isFinite(Number(value))
                    ? Math.max(low, Math.min(high, Number(value))) : fallback;
                let from = normalize(range.from, defaultFrom);
                let to = normalize(range.to, defaultTo);
                if (from > to) [from, to] = [to, from];
                to = Math.min(high, Math.max(to, from + gap));
                from = Math.max(low, Math.min(from, to - gap));
                const minInput = document.getElementById(`${prefix}From`);
                const maxInput = document.getElementById(`${prefix}To`);
                minInput.value = from;
                maxInput.value = to;
                minInput.dispatchEvent(new Event('input'));
            }

            // Restore tags
            const restoreTags = (tagList, type, state) => {
                if (!tagList || !Array.isArray(tagList)) return;
                tagList.forEach(value => {
                    const btn = Array.from(document.querySelectorAll('.tag-btn')).find(button => button.dataset.value === value && button.dataset.type === type);
                    if (btn) {
                        this._setTagState(btn, state);
                    }
                });
            };

            restoreTags(prefs.types, 'type', 'include');
            restoreTags(prefs.excludeTypes, 'type', 'exclude');
            restoreTags(prefs.genres, 'genre', 'include');
            restoreTags(prefs.excludeGenres, 'genre', 'exclude');
            restoreTags(prefs.countries, 'country', 'include');
            restoreTags(prefs.excludeCountries, 'country', 'exclude');
            for (const [genre, types] of Object.entries(GENRES_COVERED_BY_TYPE)) {
                if (Array.isArray(prefs.genres) && prefs.genres.includes(genre)) restoreTags(types, 'type', 'include');
                if (Array.isArray(prefs.excludeGenres) && prefs.excludeGenres.includes(genre)) restoreTags(types, 'type', 'exclude');
            }
            this.rangeControls?.forEach(control => control.syncFromNative());

        } catch {
            console.error('Failed to load preferences');
        }
    }

    async findRandomMovie(retryFilters = null) {
        if (this._findBusy || this._disposed) return;
        clearTimeout(this._reloadTimer);
        this._cancelResultTransition();
        const requestId = ++this._requestId;
        this._findBusy = true;
        this._repeatedDraw = false;
        this.showState('loading');
        this.toggleConfig(false); // Collapse config to show result
        
        try {
            const filters = retryFilters || this.getFilters();
            this._lastRandomFilters = filters;
            
            // Wait for auth to be ready if needed, mostly for services
            if (window.firebaseManager) {
                await window.firebaseManager.waitForAuthReady();
            }
            if (requestId !== this._requestId || this._disposed) return;

            const movie = await this._getUnseenRandomMovie(filters, requestId);
            if (requestId !== this._requestId || this._disposed) return;
            if (movie) this._rememberRecentResult(movie);

            if (movie) {
                await this.displayMovie(movie, { requestId });
            } else {
                this._showFailure('empty');
            }

        } catch (error) {
            console.error('Error finding random movie:', error);
            if (requestId === this._requestId && !this._disposed) this._showFailure('network');
        } finally {
            if (requestId === this._requestId) this._findBusy = false;
        }
    }

    _isSkipSeenEnabled() {
        return document.getElementById('skipSeenToggle')?.checked !== false;
    }

    _readRecentResults() {
        try {
            const list = JSON.parse(localStorage.getItem(RECENT_RESULTS_STORAGE_KEY) || '[]');
            return Array.isArray(list) ? list.map(String) : [];
        } catch {
            return [];
        }
    }

    _rememberRecentResult(movie) {
        const id = movie?.id ?? movie?.kinopoiskId;
        if (id === undefined || id === null) return;
        const list = [String(id), ...this._readRecentResults().filter(item => item !== String(id))];
        try {
            localStorage.setItem(RECENT_RESULTS_STORAGE_KEY, JSON.stringify(list.slice(0, RECENT_RESULTS_LIMIT)));
        } catch {
            // History is a convenience; rolling still works without it.
        }
    }

    /**
     * Whether the signed-in user rated this movie. One batched query pair per
     * candidate (it also matches legacy string IDs); answers are remembered per
     * user for the page session, so repeated draws of a title cost nothing.
     */
    async _isRatedByUser(id, user) {
        if (!user?.uid) return false;
        const ratingService = typeof firebaseManager !== 'undefined' ? firebaseManager.getRatingService?.() : null;
        if (!ratingService?.getUserRatingsForMovies) return false;
        if (this._ratedCheckUid !== user.uid) {
            this._ratedCheckUid = user.uid;
            this._ratedCheckCache = new Map();
        }
        const key = String(Number(id));
        if (!this._ratedCheckCache.has(key)) {
            const ratings = await ratingService.getUserRatingsForMovies(user.uid, [Number(id)]);
            this._ratedCheckCache.set(key, Number(ratings?.get?.(key)?.rating) > 0);
        }
        return this._ratedCheckCache.get(key);
    }

    async _isSeenMovie(movie, recent, user) {
        const id = movie?.id ?? movie?.kinopoiskId;
        if (id === undefined || id === null) return false;
        if (recent.has(String(id))) return true;
        return this._isRatedByUser(id, user);
    }

    /** Draw until an unrated, not recently shown movie appears; fall back to the last draw. */
    async _getUnseenRandomMovie(filters, requestId) {
        const requestFilters = this._toRequestFilters(filters);
        if (!this._isSkipSeenEnabled()) return this.kinopoiskService.getRandomMovie(requestFilters);
        const recent = new Set(this._readRecentResults());
        const user = typeof firebaseManager !== 'undefined' ? firebaseManager.getCurrentUser?.() : null;
        let movie = null;
        for (let attempt = 0; attempt < SKIP_SEEN_MAX_ATTEMPTS; attempt++) {
            let candidate;
            try {
                candidate = await this.kinopoiskService.getRandomMovie(requestFilters);
            } catch (error) {
                // A later draw failing must not discard a movie already in hand.
                if (!movie) throw error;
                this._repeatedDraw = true;
                return movie;
            }
            if (requestId !== this._requestId || this._disposed) return candidate || movie;
            if (!candidate) {
                this._repeatedDraw = Boolean(movie);
                return movie;
            }
            movie = candidate;
            let seen = false;
            try {
                seen = await this._isSeenMovie(candidate, recent, user);
            } catch {
                // An unavailable rating check shows the candidate rather than failing the roll.
            }
            if (!seen) return candidate;
        }
        // Every draw was rated or shown recently: the card says so instead of passing it off as new.
        this._repeatedDraw = true;
        return movie;
    }

    _showFailure(kind) {
        this._failureKind = kind;
        document.getElementById('randomFailureText').textContent = i18n.get(`random.states.${kind === 'empty' ? 'no_movie' : 'load_error'}`);
        document.getElementById('randomFailureHint').textContent = i18n.get(`random.states.${kind === 'empty' ? 'relax_filters' : 'load_error_hint'}`);
        const action = this._escapeHtml(i18n.get(`random.states.${kind === 'empty' ? 'relax_action' : 'retry_load'}`));
        this.elements.tryAgainBtn.innerHTML = kind === 'empty' ? action : `${RETRY_ICON}<span>${action}</span>`;
        const icon = document.getElementById('randomFailureIcon');
        icon.className = kind === 'empty' ? 'empty-state-icon' : 'error-state-icon';
        icon.innerHTML = window.Icons?.[kind === 'empty' ? 'SAD' : 'WARNING'] || '';
        this._renderRelaxSuggestions(kind === 'empty' ? this._lastRandomFilters : null);
        this.showState('error');
    }

    _stateText(key, params = {}) {
        let text = i18n.get(`random.states.${key}`);
        Object.entries(params).forEach(([name, value]) => { text = text.replaceAll(`{${name}}`, String(value)); });
        return text;
    }

    /** Each suggestion loosens one filter, saves it and rolls again. */
    _getRelaxSuggestions(filters) {
        if (!filters) return [];
        const setRange = (prefix, from, to) => {
            const minInput = document.getElementById(`${prefix}From`);
            const maxInput = document.getElementById(`${prefix}To`);
            if (from !== null && minInput) minInput.value = from;
            if (to !== null && maxInput) maxInput.value = to;
            minInput?.dispatchEvent(new Event('input'));
        };
        const suggestions = [];
        if (Number(filters.votesFrom) > 1000) {
            suggestions.push({ label: this._stateText('relax_votes', { count: (1000).toLocaleString(i18n.currentLocale) }), apply: () => setRange('votes', 1000, null) });
        }
        if (Number(filters.ratingFrom) > 6) {
            suggestions.push({ label: this._stateText('relax_rating', { value: '6.0' }), apply: () => setRange('rating', 6, null) });
        }
        if (Number(filters.yearFrom) > MIN_YEAR || Number(filters.yearTo) < MAX_YEAR) {
            suggestions.push({ label: this._stateText('relax_years'), apply: () => setRange('year', MIN_YEAR, MAX_YEAR) });
        }
        const tagCount = ['genres', 'excludeGenres', 'countries', 'excludeCountries']
            .reduce((count, key) => count + (filters[key]?.length || 0), 0);
        if (tagCount > 0) {
            suggestions.push({
                label: this._stateText('relax_tags'),
                apply: () => document.querySelectorAll('.tag-btn[data-type="genre"], .tag-btn[data-type="country"]')
                    .forEach(button => this._setTagState(button, 'neutral'))
            });
        }
        return suggestions;
    }

    _renderRelaxSuggestions(filters) {
        let container = document.getElementById('randomRelaxOptions');
        if (!container) {
            container = document.createElement('div');
            container.id = 'randomRelaxOptions';
            container.className = 'chips random-relax-options';
            this.elements.tryAgainBtn.before(container);
        }
        const suggestions = this._getRelaxSuggestions(filters);
        container.replaceChildren();
        container.hidden = suggestions.length === 0;
        if (!suggestions.length) return;
        const title = document.createElement('p');
        title.className = 'random-relax-title';
        title.textContent = this._stateText('relax_suggestions');
        container.append(title);
        for (const suggestion of suggestions) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'chip';
            button.textContent = suggestion.label;
            button.addEventListener('click', () => {
                suggestion.apply();
                this.rangeControls?.forEach(control => control.syncFromNative());
                this.savePreferences();
                this.findRandomMovie();
            });
            container.append(button);
        }
    }

    _cancelResultTransition() {
        clearTimeout(this._resultTimer);
        this._resultTimer = null;
        this._resultTransitionResolve?.();
        this._resultTransitionResolve = null;
    }

    _cancelMovieRequest() {
        this._requestId++;
        this._findBusy = false;
        clearTimeout(this._reloadTimer);
        this._cancelResultTransition();
    }

    _cleanup() {
        this._disposed = true;
        this.rangeControls?.forEach(control => control.destroy());
        this._marathonAuthRefreshId++;
        this._cancelMovieRequest();
        this._poolSearchId++;
        this._marathonSearchId++;
        clearTimeout(this._searchTimer);
        clearTimeout(this._marathonSearchTimer);
        this._stopPosterSpinning();
        this._stopRollAnimation();
        this._wheelCanvas?.destroy();
        this._wheelCanvas = null;
        this._marathonUnsubscribe?.();
        for (const handler of this._modalKeyHandlers) document.removeEventListener('keydown', handler);
        if (this._rollShortcutHandler) document.removeEventListener('keydown', this._rollShortcutHandler);
        if (this._modeHashHandler) window.removeEventListener('hashchange', this._modeHashHandler);
        if (this._poolStorageHandler) chrome.storage.onChanged?.removeListener(this._poolStorageHandler);
        if (this._marathonAuthHandler) window.removeEventListener('authStateChanged', this._marathonAuthHandler);
        if (this._settingsMessageHandler) chrome.runtime.onMessage.removeListener(this._settingsMessageHandler);
    }

    async displayMovie(movie, { transition = true, requestId = this._requestId } = {}) {
        this.currentMovie = movie;  // ── Track current movie for pool feature
        this.elements.movieResult.innerHTML = '';
        
        // Use MovieCard component's compact detail view
        if (typeof MovieCard !== 'undefined') {
            // Create compact detailed card
            const card = MovieCard.createCompactDetail(movie);
            
            // Setup poster zoom listener
            const posterImg = card.querySelector('.cmc-poster');
            if (posterImg && typeof window.ImageLightbox !== 'undefined') {
                posterImg.style.cursor = 'zoom-in';
                this._makePosterAccessible(posterImg, movie.name);
            }
            
            this.elements.movieResult.innerHTML = '';
            if (this._repeatedDraw) {
                const note = document.createElement('div');
                note.className = 'banner random-repeat-note';
                note.setAttribute('role', 'status');
                note.innerHTML = `<span class="banner__icon" aria-hidden="true">${window.Icons?.INFO || ''}</span><p class="banner__body"></p>`;
                note.lastElementChild.textContent = this._stateText('repeat_note', { count: SKIP_SEEN_MAX_ATTEMPTS });
                this.elements.movieResult.append(note);
            }
            this.elements.movieResult.appendChild(card);

            this._dressResultCard(card);
            this._injectPoolFab(card, movie);
            this._applyResultPoster(card, movie);
            this._labelReloadShortcut(card);

            // Setup delegation for any interactive elements
            this.setupCardDelegation();

            // Smooth Unblur Transition before showing result
            const skeletonPoster = document.getElementById('skeletonPosterImg');
            if (transition && skeletonPoster && this.elements.loadingState.style.display !== 'none') {
                // 1. Stop dynamic spinning
                this._stopPosterSpinning();
                
                // 2. Focus on actual movie poster
                skeletonPoster.src = getMarathonPosterUrls(movie.posterUrl, movie.id ?? movie.kinopoiskId)[0] || DEFAULT_SPINNER_POSTER;
                skeletonPoster.classList.remove('spinning');
                
                // 3. Wait for blur-out transition (350ms in CSS)
                await new Promise(resolve => {
                    this._resultTransitionResolve = resolve;
                    this._resultTimer = setTimeout(() => {
                        this._resultTimer = null;
                        this._resultTransitionResolve = null;
                        if (requestId === this._requestId && !this._disposed) this.showState('result');
                        resolve();
                    }, 350);
                });
            } else {
                this.showState('result');
            }

        } else {
            console.error('MovieCard component not found');
            this._showFailure('network');
        }
    }

    /** The shared compact card in this page's clothes: a panel, shared buttons, source badges. */
    _dressResultCard(card) {
        card.classList.add('panel', 'random-result');
        card.querySelector('.cmc-reload-btn')?.classList.add('btn', 'btn-sm');
        card.querySelector('.cmc-watch-btn')?.classList.add('btn', 'btn-primary');
        for (const [badge, source] of [['.cmc-rating-kp', 'kp'], ['.cmc-rating-imdb', 'imdb']]) {
            card.querySelector(`${badge} .cmc-rating-label`)?.classList.add('source-badge', `source-badge--${source}`);
        }
    }

    /** Inject "add to pool" button into the card header, right of the reload button */
    _injectPoolFab(card, movie) {
        const header = card.querySelector('.cmc-header');
        if (!header) return;

        const svgPlus = `<svg data-icon="PLUS" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 4V16M4 10H16"/></svg>`;
        const svgCheck = `<svg data-icon="CHECK" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 10.6L8 14.6L16 5.4"/></svg>`;

        const btn = document.createElement('button');
        const inPool = this._isInPool(movie.kinopoiskId);
        btn.className = 'icon-btn icon-btn--sm icon-btn--outline cmc-pool-btn' + (inPool ? ' in-pool' : '');
        btn.type = 'button';
        btn.title = inPool ? this._t('pool_remove') : this._t('pool_add');
        btn.innerHTML = inPool ? svgCheck : svgPlus;
        btn._poolIcons = { added: svgCheck, removed: svgPlus };
        btn.dataset.movieId = RandomPoolService.getMovieId(movie);
        btn.setAttribute('aria-pressed', String(inPool));

        btn.addEventListener('click', async () => {
            const kpId = RandomPoolService.getMovieId(movie);
            if (this._isInPool(kpId)) {
                await this._mutatePool(() => RandomPoolService.removeMovie(kpId), btn);
            } else {
                await this._addCurrentMovieToPool(btn);
            }
        });

        header.appendChild(btn);
        this._syncPoolFab();
    }
    
    /**
     * The card's poster falls back to its small app icon when the API URL is
     * missing or fails PosterUrl's host check. Try the Kinopoisk poster by ID next
     * (as the marathon does) and report a rejected host once so it can be reviewed.
     */
    _applyResultPoster(card, movie) {
        const image = card.querySelector('.cmc-poster');
        if (!image) return;
        const movieId = movie?.id ?? movie?.kinopoiskId;
        const urls = getMarathonPosterUrls(movie?.posterUrl, movieId);
        const raw = typeof movie?.posterUrl === 'string' ? movie.posterUrl.trim() : '';
        if (raw && !getSafePosterUrl(raw)) {
            let host = raw;
            try { host = new URL(raw.startsWith('//') ? `https:${raw}` : raw).hostname; } catch { /* keep raw */ }
            if (!this._reportedPosterHosts?.has(host)) {
                (this._reportedPosterHosts ||= new Set()).add(host);
                console.warn('[Random] Poster host not allowed by PosterUrl, using the Kinopoisk fallback:', host);
            }
        }
        if (!urls.length) return;
        // MovieCard's own placeholder when no URL is usable.
        const fallback = '/src/shared/assets/icons/app/icon48.png';
        let index = 0;
        image.addEventListener('error', function next() {
            index += 1;
            if (index < urls.length) image.src = urls[index];
            else {
                image.removeEventListener('error', next);
                if (fallback) image.src = fallback;
            }
        });
        image.src = urls[0];
    }

    /** The card's own reload button is the roll-again control; it announces the R shortcut. */
    _labelReloadShortcut(card) {
        const reload = card.querySelector('.cmc-reload-btn');
        if (!reload) return;
        const label = `${this._stateText('roll_again_title')} (R)`;
        reload.title = label;
        reload.setAttribute('aria-label', label);
        reload.setAttribute('aria-keyshortcuts', 'R');
        const text = document.createElement('span');
        text.className = 'cmc-reload-text';
        text.textContent = this._stateText('roll_again');
        const key = document.createElement('kbd');
        key.className = 'random-kbd';
        key.textContent = 'R';
        reload.append(text, key);
    }

    /** "R" rolls again in the Pick mode (any layout: matched by physical key) unless typing or a dialog is open. */
    _setupRollShortcut() {
        if (this._rollShortcutHandler) return;
        this._rollShortcutHandler = (event) => {
            if (event.code !== 'KeyR' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            const target = event.target;
            if (target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
            if (this.activeMode !== 'pick') return;
            if (this._activeModalId || this._hasForegroundDialog() || this._findBusy || this._disposed) return;
            event.preventDefault();
            this.findRandomMovie();
        };
        document.addEventListener('keydown', this._rollShortcutHandler);
    }

    setupCardDelegation() {
        // Simple delegation for the result container
        if (this.delegationSetup) return;
        this.delegationSetup = true;

        this.elements.movieResult.addEventListener('click', (e) => {
             // If it's not a left click, let the browser handle it (e.g. middle click for new tab)
             if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;

             const target = e.target;
             const actionBtn = target.closest('[data-action]');
             if (!actionBtn) return;
             
             const action = actionBtn.dataset.action;
             
             if (action === 'reload') {
                 if (this._findBusy || this._disposed) return;
                 actionBtn.classList.add('is-rolling');
                 
                 // Always roll a new random movie (pool rolls only via the pool modal)
                 clearTimeout(this._reloadTimer);
                 this._reloadTimer = setTimeout(() => {
                     this._reloadTimer = null;
                     this.findRandomMovie();
                 }, 300);
                 return;
             }

             
             const movieId = actionBtn.dataset.movieId;
             
             if (action === 'view-details') {
                 // Open details page
                 e.preventDefault();
                 window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${movieId}`);
                 return;
             }
             
             // Handle other actions via helper
             if (window.firebaseManager) {
                 this.handleAction(action, movieId, actionBtn, e);
             }
        });
    }
    
    async handleAction(action, movieId, btn, e) {
        // If it's not a left click, let the browser handle it
        if (e && e.button !== 0) return;

        // Placeholder for quick actions
        // Ideally we should move action logic to a shared helper or mixin
        if (action === 'view-details') {
             if (e) e.preventDefault();
             window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${movieId}`);
        }
    }

    showState(state) {
        this.elements.initialState.style.display = 'none';
        this.elements.loadingState.style.display = 'none';
        this.elements.movieResult.style.display = 'none';
        this.elements.errorState.style.display = 'none';

        if (state === 'initial') {
            this._stopPosterSpinning();
            this.elements.initialState.style.display = 'block';
        }
        if (state === 'loading') {
            this._startPosterSpinning();
            this.elements.loadingState.style.display = 'block';
        }
        if (state === 'result') {
            this._stopPosterSpinning();
            this.elements.movieResult.style.display = 'flex'; // Flex for centering
        }
        if (state === 'error') {
            this._stopPosterSpinning();
            this.elements.errorState.style.display = 'flex';
        }
    }

    _startPosterSpinning() {
        this._stopPosterSpinning(); // Safety check
        const spinId = this._posterSpinId;

        const imgEl = document.getElementById('skeletonPosterImg');
        if (!imgEl) return;

        // Ensure CSP-safe error listener on DOM skeleton image
        if (!this._skeletonImgErrorBound) {
            this._skeletonImgErrorBound = true;
            imgEl.addEventListener('error', () => {
                imgEl.src = DEFAULT_SPINNER_POSTER;
            });
        }

        imgEl.classList.add('spinning');

        // Gather candidates from pool or preview list
        let poolCandidates = [];
        if (this.pool && this.pool.length > 0) {
            poolCandidates = this.pool.map(m => getSafePosterUrl(m.poster)).filter(Boolean);
        }
        
        let candidates = [...poolCandidates, ...PREVIEW_POSTERS];
        let activeCandidates = candidates.length > 0 ? [...candidates] : [DEFAULT_SPINNER_POSTER];

        // Pre-cache remote posters and prune failed URLs from active rotation
        candidates.forEach(url => {
            if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
                const temp = new Image();
                temp.onerror = () => {
                    if (spinId !== this._posterSpinId || this._disposed) return;
                    activeCandidates = activeCandidates.filter(u => u !== url);
                    if (activeCandidates.length === 0) {
                        activeCandidates = [DEFAULT_SPINNER_POSTER];
                        imgEl.src = DEFAULT_SPINNER_POSTER;
                    }
                };
                temp.src = url;
            }
        });

        let idx = 0;
        imgEl.src = activeCandidates[0] || DEFAULT_SPINNER_POSTER;

        if (activeCandidates.length > 1) {
            this._posterSpinInterval = setInterval(() => {
                if (activeCandidates.length === 0) {
                    imgEl.src = DEFAULT_SPINNER_POSTER;
                    return;
                }
                idx = (idx + 1) % activeCandidates.length;
                imgEl.src = activeCandidates[idx];
            }, 70);
        }
    }

    _stopPosterSpinning() {
        this._posterSpinId++;
        if (this._posterSpinInterval) {
            clearInterval(this._posterSpinInterval);
            this._posterSpinInterval = null;
        }
        const imgEl = document.getElementById('skeletonPosterImg');
        if (imgEl) {
            imgEl.classList.remove('spinning');
        }
    }

    // ════════════════════════════════════════════════════════════
    //  POOL FEATURE
    // ════════════════════════════════════════════════════════════

    /** Load pool from chrome.storage.local */
    async loadPool() {
        this._poolStorageHandler = (changes, area) => {
            if (area !== 'local' || !changes[this.POOL_KEY] || this._disposed) return;
            this._poolChangeId = (this._poolChangeId || 0) + 1;
            this.pool = RandomPoolService.normalizePool(changes[this.POOL_KEY].newValue);
            this._updatePoolUI();
        };
        chrome.storage.onChanged?.addListener(this._poolStorageHandler);
        try {
            const version = this._poolChangeId;
            const pool = await RandomPoolService.getPool();
            if (this._disposed) return;
            if (version === this._poolChangeId) this.pool = pool;
            this._updatePoolUI();
        } catch {
            console.warn('RandomManager: Failed to load pool');
        }
    }

    /** Apply an operation to current storage; never write a page-local snapshot. */
    async _mutatePool(action, button = null) {
        if (button?.disabled) return false;
        if (button) button.disabled = true;
        const statuses = ['poolStatus', 'poolListStatus'].map(id => document.getElementById(id)).filter(Boolean);
        for (const status of statuses) status.textContent = '';
        try {
            await action();
            // An onChanged event or another tab may have already published a newer pool.
            const version = this._poolChangeId;
            const pool = await RandomPoolService.getPool();
            if (version === this._poolChangeId) this.pool = pool;
            this._updatePoolUI();
            return true;
        } catch (error) {
            console.warn('RandomManager: Failed to save pool', error);
            for (const status of statuses) status.textContent = i18n.get('random.pool.save_error');
            return false;
        } finally {
            if (button) button.disabled = false;
            this._updatePoolUI();
        }
    }

    /** Update the pool count badge */
    _updatePoolUI() {
        const el = document.getElementById('poolCount');
        if (el) el.textContent = this.pool.length;
        this._syncPoolFab();
        this._refreshPoolList();
        for (const button of document.querySelectorAll('#poolSearchResults .pool-result-add')) {
            const added = this._isInPool(button.dataset.movieId);
            button.classList.toggle('added', added);
            button.innerHTML = added ? ADDED_ICON : ADD_ICON;
            button.setAttribute('aria-pressed', String(added));
            button.title = added ? this._t('pool_already') : this._t('add');
        }
    }

    _syncPoolFab() {
        const button = this.elements.movieResult?.querySelector('.cmc-pool-btn');
        if (!button) return;
        const added = this._isInPool(button.dataset.movieId);
        button.classList.toggle('in-pool', added);
        button.setAttribute('aria-pressed', String(added));
        button.title = added ? this._t('pool_remove') : this._t('pool_add');
        button.setAttribute('aria-label', button.title);
        button.innerHTML = button._poolIcons[added ? 'added' : 'removed'];
    }

    /** Check if a kpId is already in the pool */
    _isInPool(kpId) {
        return RandomPoolService.isInPool(this.pool, kpId);
    }

    /** Calculate days in pool based on calendar dates */
    _getDaysInPool(addedAt) {
        if (!addedAt) return 0;
        const addedDate = new Date(addedAt);
        if (isNaN(addedDate.getTime())) return 0;
        const today = new Date();
        const d1 = new Date(addedDate.getFullYear(), addedDate.getMonth(), addedDate.getDate());
        const d2 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        return Math.max(0, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
    }

    /** Add the currently displayed movie to the pool */
    async _addCurrentMovieToPool(button = null) {
        if (!this.currentMovie) return false;
        return this._mutatePool(() => RandomPoolService.addMovie(this.currentMovie), button);
    }

    /** Setup all pool-related event listeners */
    setupPoolListeners() {
        // Pool search input
        const searchInput = document.getElementById('poolSearchInput');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                clearTimeout(this._searchTimer);
                const searchId = ++this._poolSearchId;
                const q = e.target.value.trim();
                const resultsEl = document.getElementById('poolSearchResults');
                resultsEl.replaceChildren();
                resultsEl.classList.add('hidden');
                this._poolRenderedQuery = null;
                
                if (q.length < 2) { 
                    resultsEl.classList.add('hidden'); 
                    searchInput.style.borderColor = '';
                    return; 
                }
                
                // Показываем что идёт отсчёт
                searchInput.style.borderColor = 'var(--theme-text-secondary, #999)';
                
                this._searchTimer = setTimeout(() => {
                    searchInput.style.borderColor = 'var(--accent-color, #e67e22)';
                    this._searchForPool(q, searchId);
                }, 1000);
            });

            // Re-show results on click if they are hidden but query exists
            searchInput.addEventListener('click', () => {
                const q = searchInput.value.trim();
                const resultsEl = document.getElementById('poolSearchResults');
                if (q.length >= 2 && this._poolRenderedQuery === q && resultsEl?.hasChildNodes()) {
                    resultsEl.classList.remove('hidden');
                }
            });
        }

        // Close dropdown on outside click
        document.addEventListener('click', (e) => {
            // Ignore if clicking inside search wrap or on the lightbox overlay
            if (!e.target.closest('.pool-search-wrap') && !e.target.closest('#shared-image-lightbox-overlay')) {
                const resultsEl = document.getElementById('poolSearchResults');
                if (resultsEl) resultsEl.classList.add('hidden');
            }
        });

        // Clear pool
        const clearPoolBtn = document.getElementById('clearPoolBtn');
        if (clearPoolBtn) {
            clearPoolBtn.addEventListener('click', async () => {
                const confirmed = await window.ConfirmDialog.confirm({
                    title: i18n.get('random.pool.clear_title'), message: i18n.get('random.pool.clear_message'), danger: true
                });
                if (confirmed) await this._mutatePool(() => RandomPoolService.clear(), clearPoolBtn);
            });
        }

        // Roll from pool
        const rollFromPoolBtn = document.getElementById('rollFromPoolBtn');
        if (rollFromPoolBtn) {
            rollFromPoolBtn.addEventListener('click', () => {
                this._showRollReady(this.pool, () => this._rollFromPool());
            });
        }

        // The empty pool offers a way back to the Pick mode.
        document.getElementById('poolList')?.addEventListener('click', (event) => {
            const go = event.target.closest?.('[data-random-mode]');
            if (go) this._selectMode(go.dataset.randomMode, { focus: true });
        });

        const marathonSearchInput = document.getElementById('marathonSearchInput');
        if (marathonSearchInput) {
            marathonSearchInput.addEventListener('input', (event) => {
                clearTimeout(this._marathonSearchTimer);
                const searchId = ++this._marathonSearchId;
                const query = event.target.value.trim();
                const results = document.getElementById('marathonSearchResults');
                results?.replaceChildren();
                results?.classList.add('hidden');
                if (query.length < 2) {
                    results?.classList.add('hidden');
                    return;
                }
                this._marathonSearchTimer = setTimeout(() => this._searchForMarathon(query, searchId), 500);
            });
        }
    }

    /** Search fields have no visible label, so their translated placeholder names them. */
    _syncSearchLabels() {
        for (const id of ['poolSearchInput', 'marathonSearchInput']) {
            const input = document.getElementById(id);
            if (input?.placeholder) input.setAttribute('aria-label', input.placeholder.replace(/(\.{3}|…)$/, '').trim());
        }
    }

    _readStoredMode() {
        try {
            return localStorage.getItem(RANDOM_MODE_STORAGE_KEY);
        } catch {
            return null;
        }
    }

    _modeFromHash() {
        const mode = String(window.location?.hash || '').replace(/^#/, '');
        return RANDOM_MODES.includes(mode) ? mode : null;
    }

    /** Pick, Pool and Marathon tabs: the hash wins, then the mode remembered on this device. */
    _setupModeTabs() {
        const tabs = [...document.querySelectorAll('.random-mode-tab')];
        if (!tabs.length) return;
        tabs.forEach((tab, index) => {
            tab.addEventListener('click', () => this._selectMode(tab.dataset.mode));
            tab.addEventListener('keydown', (event) => {
                const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
                const target = step ? (index + step + tabs.length) % tabs.length
                    : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
                if (target < 0) return;
                event.preventDefault();
                this._selectMode(tabs[target].dataset.mode, { focus: true });
            });
        });
        this._modeHashHandler = () => {
            const mode = this._modeFromHash();
            if (mode && mode !== this.activeMode) this._selectMode(mode);
        };
        window.addEventListener('hashchange', this._modeHashHandler);
        const stored = this._readStoredMode();
        this._selectMode(this._modeFromHash() || (RANDOM_MODES.includes(stored) ? stored : 'pick'));
    }

    _selectMode(mode, { focus = false } = {}) {
        if (!RANDOM_MODES.includes(mode)) mode = 'pick';
        const previous = this.activeMode;
        this.activeMode = mode;
        for (const tab of document.querySelectorAll('.random-mode-tab')) {
            const selected = tab.dataset.mode === mode;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            const panel = document.getElementById(tab.getAttribute('aria-controls'));
            if (panel) panel.hidden = !selected;
            if (selected && focus) tab.focus();
        }
        if (previous === 'marathon' && mode !== 'marathon') {
            this._marathonSearchId++;
            clearTimeout(this._marathonSearchTimer);
            document.getElementById('marathonSearchResults')?.classList.add('hidden');
        }
        if (previous === 'pool' && mode !== 'pool') document.getElementById('poolSearchResults')?.classList.add('hidden');
        if (mode === 'pool') this._renderPoolList();
        if (mode === 'marathon') {
            this._renderMarathon();
            this._loadMarathonHistory();
            this._loadMarathonScores();
        }
        try {
            const url = new URL(window.location.href);
            if (url.hash !== `#${mode}`) {
                url.hash = mode;
                window.history?.replaceState(window.history.state, '', url.href);
            }
        } catch {
            // The mode still applies to this page view.
        }
        try {
            localStorage.setItem(RANDOM_MODE_STORAGE_KEY, mode);
        } catch {
            // Remembering the mode is a convenience.
        }
    }

    _hasForegroundDialog() {
        return window.ConfirmDialog?.isOpen() || document.getElementById('shared-image-lightbox-overlay')?.classList.contains('visible');
    }

    _openModal(id, focusId = null) {
        const modal = document.getElementById(id);
        if (!modal) return;
        const wasHidden = modal.classList.contains('hidden');
        this._activeModalId = id;
        if (wasHidden) this._modalFocus.set(id, document.activeElement);
        modal.classList.remove('hidden');
        if (!modal.dataset.focusBound) {
            modal.dataset.focusBound = 'true';
            const trap = event => {
                if (event.key !== 'Tab' || this._activeModalId !== id || this._hasForegroundDialog() || modal.classList.contains('hidden')) return;
                const controls = Array.from(modal.querySelectorAll('button, a[href], input, select, textarea, [tabindex]'))
                    .filter(control => !control.disabled && control.tabIndex >= 0 && !control.closest('[hidden], .hidden')
                        && getComputedStyle(control).visibility !== 'hidden' && getComputedStyle(control).display !== 'none');
                if (!controls.length) {
                    event.preventDefault();
                    modal.focus();
                    return;
                }
                const first = controls[0];
                const last = controls[controls.length - 1];
                if (!modal.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)
                    || (!event.shiftKey && document.activeElement === last)) {
                    event.preventDefault();
                    (event.shiftKey ? last : first).focus();
                }
            };
            document.addEventListener('keydown', trap);
            this._modalKeyHandlers.push(trap);
        }
        modal.tabIndex = -1;
        if (wasHidden) (document.getElementById(focusId) || modal.querySelector('button:not([disabled])') || modal).focus();
    }

    _closeModal(id) {
        const modal = document.getElementById(id);
        if (!modal || modal.classList.contains('hidden')) return;
        modal.classList.add('hidden');
        if (this._activeModalId === id) this._activeModalId = null;
        const previous = this._modalFocus.get(id);
        this._modalFocus.delete(id);
        if (previous?.isConnected && !previous.disabled && !previous.closest('[hidden], .hidden')) previous.focus();
    }

    _createPoster(value) {
        const image = document.createElement('img');
        image.alt = '';
        const safe = getSafePosterUrl(value);
        if (safe) image.src = safe;
        else image.hidden = true;
        image.addEventListener('error', () => { image.hidden = true; }, { once: true });
        return image;
    }

    _createMovieLink(movieId, title, className) {
        const link = document.createElement('a');
        link.className = className;
        link.textContent = title || '—';
        const id = RandomPoolService.normalizeId(movieId);
        if (id) link.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${id}`);
        return link;
    }

    _makePosterAccessible(image, title) {
        if (image.hidden || typeof window.ImageLightbox === 'undefined') return;
        image.tabIndex = 0;
        image.setAttribute('role', 'button');
        image.setAttribute('aria-label', this._t('open_poster', { title: title || this._t('movie') }));
        const show = () => window.ImageLightbox.show(image.src);
        image.addEventListener('click', show);
        image.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                show();
            }
        });
    }

    async initMarathon() {
        if (this._disposed) return;
        if (typeof RandomMarathonService === 'undefined' || typeof firebaseManager === 'undefined') {
            this._marathonLoading = false;
            this._renderMarathon();
            return;
        }
        try {
            await firebaseManager.waitForAuthReady();
            if (this._disposed) return;
            this.marathonService = new RandomMarathonService(firebaseManager);
            this._marathonAuthHandler = () => this._refreshMarathonForAuth().catch((error) => {
                if (this._disposed) return;
                console.warn('RandomManager: marathon auth refresh failed', error);
                this._marathonLoading = false;
                this.marathonState = { round: null, items: [], error: this._formatMarathonError(error) };
                this._renderMarathon();
            });
            window.addEventListener('authStateChanged', this._marathonAuthHandler);
            await this._refreshMarathonForAuth();
        } catch (error) {
            if (this._disposed) return;
            console.warn('RandomManager: marathon is unavailable', error);
            this._marathonLoading = false;
            this.marathonState = { round: null, items: [], error: this._formatMarathonError(error) };
            this._renderMarathon();
        }
    }

    async _refreshMarathonForAuth() {
        if (this._disposed || !this.marathonService || typeof firebaseManager === 'undefined') return;
        const refreshId = ++this._marathonAuthRefreshId;
        if (this._marathonUnsubscribe) {
            this._marathonUnsubscribe();
            this._marathonUnsubscribe = null;
        }
        const user = firebaseManager.getCurrentUser?.() || null;
        this.marathonIsAdmin = false;
        this.marathonState = { round: null, items: [] };
        this._marathonLoading = Boolean(user);
        this._marathonHistoryKey = null;
        this._marathonHistory = [];
        this._marathonScoresKey = null;
        this._marathonScores = null;
        this._renderMarathonHistory();
        this._renderMarathon();
        if (!user) {
            return;
        }
        const isAdmin = await this.marathonService.isAdmin().catch(() => false);
        if (refreshId !== this._marathonAuthRefreshId || this._disposed) return;
        this.marathonIsAdmin = isAdmin;
        this._marathonUnsubscribe = this.marathonService.subscribe(
            (state) => {
                if (refreshId !== this._marathonAuthRefreshId) return;
                this._marathonLoading = false;
                this.marathonState = state;
                this._renderMarathon();
                this._loadMarathonHistory();
                this._loadMarathonScores();
            },
            (error) => {
                if (refreshId !== this._marathonAuthRefreshId) return;
                console.warn('RandomManager: marathon subscription failed', error);
                this._marathonLoading = false;
                this.marathonState = { round: null, items: [], error: this._formatMarathonError(error) };
                this._renderMarathon();
            }
        );
    }

    _getMarathonMovieId(movieOrItem) {
        if (typeof RandomPoolService !== 'undefined' && typeof RandomPoolService.getMovieId === 'function') {
            return RandomPoolService.getMovieId(movieOrItem);
        }
        const value = movieOrItem?.kinopoiskId ?? movieOrItem?.kpId ?? movieOrItem?.movieId ?? movieOrItem?.id;
        const id = Number(value);
        return Number.isInteger(id) && id > 0 ? id : null;
    }

    _getMarathonMovieKey(roundId, movieOrItem) {
        const movieId = this._getMarathonMovieId(movieOrItem);
        return movieId && roundId !== undefined && roundId !== null
            ? `${roundId}:${movieId}`
            : null;
    }

    _getMarathonDisplayItems() {
        const items = Array.isArray(this.marathonState?.items) ? this.marathonState.items : [];
        const roundId = this.marathonState?.round?.roundId;
        if (roundId === undefined || roundId === null || !this._marathonPendingAdds.size) return items;

        const visibleKeys = new Set(items
            .filter((item) => item.state !== 'removed')
            .map((item) => this._getMarathonMovieKey(roundId, item))
            .filter(Boolean));
        const pendingItems = [...this._marathonPendingAdds.values()]
            .filter((item) => String(item.roundId) === String(roundId))
            .filter((item) => !visibleKeys.has(this._getMarathonMovieKey(roundId, item)));
        return items.concat(pendingItems);
    }

    _addMovieToMarathon(movie) {
        if (this._marathonMutationRunning || !this.marathonService) return null;
        const round = this.marathonState?.round;
        if (!round || round.status !== 'collecting') return null;

        const entry = typeof RandomPoolService !== 'undefined' ? RandomPoolService.createEntry(movie) : null;
        const movieKey = this._getMarathonMovieKey(round.roundId, entry);
        if (!entry || !movieKey) return null;
        entry.poster = getMarathonPosterUrls(entry.poster, entry.kpId)[0] || '';

        const displayItems = this._getMarathonDisplayItems();
        if (displayItems.some((item) => item.state !== 'removed' && this._getMarathonMovieKey(round.roundId, item) === movieKey)) {
            return null;
        }
        const user = typeof firebaseManager !== 'undefined' ? firebaseManager.getCurrentUser?.() : null;
        const ownCount = displayItems.filter((item) => item.addedBy === user?.uid && item.state !== 'removed').length;
        if (!this.marathonIsAdmin && ownCount >= RandomMarathonService.maxMoviesPerUser) {
            const error = new Error(this._t('err_MOVIE_LIMIT'));
            error.code = 'MOVIE_LIMIT';
            if (!this._disposed) (window.ConfirmDialog ? window.ConfirmDialog.alert({ message: this._formatMarathonError(error) }) : window.alert(this._formatMarathonError(error)));
            return null;
        }

        const optimisticItem = {
            ...entry,
            id: `${round.roundId}_${entry.kpId}`,
            roundId: Number(round.roundId),
            addedBy: user?.uid || '',
            addedByName: user?.displayName || user?.email || this._t('participant'),
            state: 'queued',
            resolvedAt: null,
            resolvedBy: null,
            resolution: null,
            __pending: true
        };
        this._marathonPendingAdds.set(movieKey, optimisticItem);
        this._renderMarathon();
        return this._runMarathonAction(() => this.marathonService.addMovie(entry), { pendingAddKey: movieKey });
    }

    /** Tab dot and its spoken text while a round collects movies or runs. */
    _syncMarathonLiveMark(round) {
        const live = Boolean(round) && ['collecting', 'active'].includes(round.status);
        const dot = document.getElementById('marathonLiveDot');
        const text = document.getElementById('marathonLiveText');
        if (dot) dot.hidden = !live;
        if (text) text.textContent = live ? `, ${this._t(round.status === 'active' ? 'live_active' : 'live_collecting')}` : '';
    }

    /**
     * The Marathon mode mirrors functions/randomMarathon.js: collecting → (admin starts) → active →
     * completed. While active, each movie is drawn by its own spin among the queued ones; the admin
     * marks it watched or removes it and spins again. There is no preset order.
     */
    _renderMarathon() {
        // Never leak the newly rolled marathon movie in the background while the wheel is spinning.
        if (this.rollAnimRunning) {
            this._marathonRenderDeferred = true;
            return;
        }
        this._marathonRenderDeferred = false;
        const summary = document.getElementById('marathonSummary');
        const list = document.getElementById('marathonList');
        const actions = document.getElementById('marathonActions');
        if (!summary || !list || !actions) return;
        const current = document.getElementById('marathonCurrent');
        const searchWrap = document.getElementById('marathonSearchWrap');
        const listCard = list.closest('.marathon-card');
        const marathonSearchInput = document.getElementById('marathonSearchInput');
        const { round, error } = this.marathonState || {};
        const user = typeof firebaseManager !== 'undefined' ? firebaseManager.getCurrentUser?.() : null;
        this._syncMarathonLiveMark(error ? null : round);
        if (current) {
            current.hidden = true;
            current.replaceChildren();
        }
        if (listCard) listCard.hidden = false;

        if (this._marathonLoading && !error) {
            if (searchWrap) searchWrap.hidden = true;
            summary.replaceChildren();
            const notice = document.createElement('p');
            notice.className = 'marathon-round-notice';
            notice.textContent = this._t('loading_round');
            summary.appendChild(notice);
            list.innerHTML = '';
            actions.innerHTML = '';
            if (listCard) listCard.hidden = true;
            return;
        }

        if (error || !round) {
            if (searchWrap) searchWrap.hidden = true;
            if (marathonSearchInput) marathonSearchInput.disabled = true;
            summary.replaceChildren();
            const notice = document.createElement('p');
            notice.className = 'marathon-round-notice';
            notice.textContent = error || (user ? this._t('no_round') : this._t('sign_in'));
            summary.appendChild(notice);
            const listText = error ? this._t('try_later') : (user ? this._t('admin_can_create') : '');
            list.innerHTML = listText ? `<div class="pool-list-empty">${this._escapeHtml(listText)}</div>` : '';
            actions.innerHTML = !error && this.marathonIsAdmin
                ? `<button type="button" class="btn btn-primary" data-marathon-action="create">${this._escapeHtml(this._t('create_round'))}</button>` : '';
            if (listCard) listCard.hidden = !listText && !actions.innerHTML;
            this._bindMarathonActions();
            this._syncMarathonActionState();
            this._refreshPoolList();
            return;
        }

        const displayItems = this._getMarathonDisplayItems().filter((item) => !this._marathonPendingRemovals.has(item.id));
        const ownCount = displayItems.filter((item) => item.addedBy === user?.uid && item.state !== 'removed').length;
        const collecting = round.status === 'collecting';
        const active = round.status === 'active';
        if (searchWrap) searchWrap.hidden = !collecting;
        if (marathonSearchInput) {
            const canAdd = collecting
                && (this.marathonIsAdmin || ownCount < RandomMarathonService.maxMoviesPerUser);
            marathonSearchInput.disabled = !canAdd;
            marathonSearchInput.placeholder = canAdd
                ? this._t('search_add')
                : (collecting ? this._t('limit_reached') : this._t('adding_closed'));
        }

        const selected = active && round.currentItemId
            ? displayItems.find((item) => item.id === round.currentItemId) || null : null;
        const queued = displayItems.filter((item) => item.state === 'queued' && item !== selected);
        const watched = displayItems.filter((item) => item.state === 'watched');
        const removed = displayItems.filter((item) => item.state === 'removed');
        const statusLabel = ['collecting', 'active', 'completed', 'cancelled'].includes(round.status) ? this._t(`status_${round.status}`) : round.status;

        // Round card: number, status, one-line counts and the stage track.
        summary.replaceChildren();
        const info = document.createElement('div');
        info.className = 'marathon-round-info';
        const title = document.createElement('h2');
        title.className = 'panel-title marathon-round-title';
        title.textContent = this._t('round_title', { n: Number(round.roundId) || 0 });
        const status = document.createElement('span');
        status.className = `tag${collecting ? ' tag--warning' : active ? ' tag--success' : ''}`;
        status.textContent = statusLabel;
        title.append(' ', status);
        const counts = document.createElement('p');
        counts.className = 'marathon-round-sub';
        counts.textContent = collecting
            ? this._t('round_sub_collecting', { total: displayItems.filter((item) => item.state !== 'removed').length, max: RandomMarathonService.maxMoviesPerUser })
            : active
                ? this._t('round_sub_active', { done: watched.length, queued: queued.length })
                : this._t('round_sub_completed', { done: watched.length });
        const stage = collecting ? 0 : active ? 1 : 2;
        const steps = document.createElement('ol');
        steps.className = 'marathon-steps';
        steps.setAttribute('aria-label', this._t('steps_label'));
        ['step_collecting', 'step_active', 'step_completed'].forEach((key, index) => {
            const step = document.createElement('li');
            step.textContent = this._t(key);
            if (index === stage) step.setAttribute('aria-current', 'step');
            steps.appendChild(step);
        });
        info.append(title, counts, steps);
        summary.appendChild(info);
        if (collecting) {
            const own = document.createElement('div');
            own.className = 'marathon-own';
            const value = document.createElement('strong');
            value.textContent = this.marathonIsAdmin ? this._t('own_unlimited', { n: ownCount }) : `${ownCount}/${RandomMarathonService.maxMoviesPerUser}`;
            const label = document.createElement('span');
            label.textContent = this._t('own_label');
            own.append(value, label);
            summary.appendChild(own);
        }

        // Spotlight: the movie the wheel picked, or the wheel waiting for the next spin.
        if (current && active && (selected || queued.length)) {
            current.hidden = false;
            if (selected) {
                current.appendChild(this._createMarathonPoster(selected));
                const body = document.createElement('div');
                body.className = 'marathon-spotlight-body';
                const eyebrow = document.createElement('span');
                eyebrow.className = 'marathon-spotlight-eyebrow';
                eyebrow.textContent = this._t('spotlight_picked');
                const heading = document.createElement('h2');
                heading.className = 'panel-title marathon-spotlight-title';
                const currentLink = document.createElement('a');
                currentLink.className = 'marathon-current-movie-link';
                currentLink.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${selected.kpId}`);
                currentLink.textContent = selected.title || this._t('untitled');
                heading.appendChild(currentLink);
                const meta = document.createElement('p');
                meta.className = 'marathon-spotlight-meta';
                meta.textContent = [selected.year, `${this._t('added_by')} ${selected.addedByName || selected.addedBy || this._t('participant')}`].filter(Boolean).join(' · ');
                const row = document.createElement('div');
                row.className = 'marathon-spotlight-actions';
                row.innerHTML = this.marathonIsAdmin
                    ? `<button type="button" class="btn btn-primary btn-sm" data-marathon-action="watched">${this._escapeHtml(this._t('mark_watched'))}</button><button type="button" class="btn btn-danger btn-sm" data-marathon-action="removed">${this._escapeHtml(this._t('remove_picked'))}</button>`
                    : `<p class="marathon-spotlight-note">${this._escapeHtml(this._t('current_viewer_hint'))}</p>`;
                body.append(eyebrow, heading, meta, row);
                current.appendChild(body);
            } else {
                const last = queued.length === 1;
                const body = document.createElement('div');
                body.className = 'marathon-spotlight-body';
                const heading = document.createElement('h2');
                heading.className = 'panel-title marathon-spotlight-title';
                heading.textContent = this._t(last ? 'wait_last_title' : 'wait_title');
                const text = document.createElement('p');
                text.className = 'marathon-spotlight-meta';
                text.textContent = last ? this._t('wait_last_text') : this._t('wait_text', { n: queued.length });
                body.append(heading, text);
                const side = document.createElement('div');
                side.className = 'marathon-spotlight-actions';
                side.innerHTML = this.marathonIsAdmin
                    ? `<button type="button" class="btn btn-primary btn-sm" data-marathon-action="roll">${this._escapeHtml(last ? this._t('pick_last') : this._t('spin_wheel'))}</button>`
                    : `<p class="marathon-spotlight-note">${this._escapeHtml(this._t('wait_admin_only'))}</p>`;
                current.append(body, side);
            }
        }

        // List: one flat list while collecting, groups once the marathon runs.
        list.innerHTML = '';
        // A completed round is told by its history entry, opened; this card keeps only the actions.
        const told = round.status === 'completed' && (this._marathonHistory || []).some(past => past.roundId === Number(round.roundId));
        if (told) list.replaceChildren();
        else if (!displayItems.length) list.innerHTML = `<div class="pool-list-empty">${this._escapeHtml(this._t('round_empty'))}</div>`;
        else if (collecting) {
            displayItems.forEach((item) => list.appendChild(this._createMarathonRow(item, round, user)));
        } else {
            for (const [key, items] of [['group_queued', queued], ['group_watched', watched], ['group_removed', removed]]) {
                if (!items.length) continue;
                const group = document.createElement('section');
                group.className = 'marathon-group';
                const heading = document.createElement('h3');
                heading.className = 'marathon-group-title';
                heading.textContent = `${this._t(key)} · ${items.length}`;
                const rows = document.createElement('div');
                rows.className = 'marathon-group-rows';
                items.forEach((item) => rows.appendChild(this._createMarathonRow(item, round, user)));
                group.append(heading, rows);
                list.appendChild(group);
            }
        }

        actions.innerHTML = '';
        if (this.marathonIsAdmin && collecting) {
            actions.innerHTML += `<button type="button" class="btn btn-primary" data-marathon-action="start">${this._escapeHtml(this._t('start_marathon'))}</button>`;
        }
        if (this.marathonIsAdmin && ['completed', 'cancelled'].includes(round.status)) {
            actions.innerHTML += `<button type="button" class="btn btn-primary" data-marathon-action="create">${this._escapeHtml(this._t('open_new_round'))}</button>`;
        }
        if (listCard) listCard.hidden = told && !actions.innerHTML;
        this._bindMarathonActions();
        this._syncMarathonActionState();
        this._refreshPoolList();
    }

    /**
     * Finished rounds under the current one. Items are read when the mode first opens,
     * the ratings of a round when it is expanded.
     */
    async _loadMarathonHistory() {
        const round = this.marathonState?.round;
        if (this.activeMode !== 'marathon' || !round || !this.marathonService?.decorateItems) return;
        const key = `${round.roundId}:${round.status === 'completed'}`;
        if (this._marathonHistoryKey === key) return;
        this._marathonHistoryKey = key;
        try {
            const past = (await loadMarathonItems(this.marathonService.db)).filter(item => Number(item.roundId) !== Number(round.roundId));
            const items = await this.marathonService.decorateItems(past);
            if (this._disposed || this._marathonHistoryKey !== key) return;
            // The live subscription is newer than the shared read about the current round.
            this._marathonHistory = listRounds([...items, ...(this.marathonState.items || [])], round);
            this._renderMarathonHistory();
            if (round.status === 'completed') this._renderMarathon();
        } catch (error) {
            console.warn('RandomManager: marathon history unavailable', error?.code || error);
            // The next opening of the mode tries again.
            if (this._marathonHistoryKey === key) this._marathonHistoryKey = null;
        }
    }

    _renderMarathonHistory() {
        const section = document.getElementById('marathonHistory');
        if (!section) return;
        const rounds = this._marathonHistory || [];
        const open = new Set([...section.querySelectorAll('details[open]')].map(item => Number(item.dataset.round)));
        section.hidden = rounds.length === 0;
        section.replaceChildren();
        if (!rounds.length) return;
        const asked = Number(new URL(window.location.href).searchParams.get('round'));
        const head = document.createElement('div');
        head.className = 'section-header';
        const title = document.createElement('h2');
        title.textContent = this._t('history_title');
        head.append(title);
        const list = document.createElement('div');
        list.className = 'panel random-card marathon-history-list';
        section.append(head, list);
        const current = this.marathonState?.round;
        const finished = current?.status === 'completed' ? Number(current.roundId) : null;
        const entries = rounds.map(round => this._createHistoryRound(round));
        entries.forEach((details, index) => {
            const id = Number(details.dataset.round);
            details.open = open.has(id) || (!this._marathonHistoryAsked && id === asked) || (!open.size && id === finished);
            details.hidden = !this._marathonHistoryFull && index >= HISTORY_ROUNDS_SHOWN && !details.open;
        });
        list.append(...entries);
        const hidden = entries.filter(details => details.hidden);
        if (hidden.length) {
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'btn btn-sm marathon-history-more';
            more.textContent = this._t('history_more', { n: hidden.length });
            more.addEventListener('click', () => {
                this._marathonHistoryFull = true;
                hidden.forEach(details => { details.hidden = false; });
                more.remove();
                hidden[0].querySelector('summary').focus();
            });
            section.append(more);
        }
        if (!this._marathonHistoryAsked && rounds.some(round => round.roundId === asked)) {
            this._marathonHistoryAsked = true;
            list.querySelector(`[data-round="${asked}"]`)?.scrollIntoView({ block: 'start' });
        }
    }

    _createHistoryRound(round) {
        const details = document.createElement('details');
        details.className = 'marathon-history-round';
        details.dataset.round = String(round.roundId);
        const summary = document.createElement('summary');
        summary.className = 'disclosure-summary marathon-history-summary';
        const heading = document.createElement('span');
        heading.className = 'marathon-history-heading';
        const label = document.createElement('span');
        label.className = 'pool-list-item-title';
        label.textContent = this._t('round_title', { n: round.roundId });
        const note = document.createElement('span');
        note.className = 'pool-list-item-sub';
        note.textContent = [
            this._formatRoundDates(round),
            this._t('history_films', { n: round.films }),
            this._t('history_bringers', { n: round.bringers })
        ].filter(Boolean).join(' · ');
        heading.append(label, note);
        summary.append(heading);
        const body = document.createElement('div');
        body.className = 'marathon-history-body';
        details.append(summary, body);
        details.addEventListener('toggle', () => {
            if (details.open) this._fillHistoryRound(round, body);
        });
        return details;
    }

    async _fillHistoryRound(round, body) {
        if (body.dataset.state === 'ready' || body.dataset.state === 'loading') return;
        body.dataset.state = 'loading';
        const notice = document.createElement('p');
        notice.className = 'random-card-note';
        notice.textContent = this._t('history_loading');
        body.replaceChildren(notice);
        try {
            const ratingService = firebaseManager.getRatingService();
            const { currentRatings } = await ratingService.fetchCurrentRatingsForMovies(round.items.map(item => item.kpId));
            if (this._disposed) return;
            const names = await this.marathonService.getDisplayNames(raterIds(currentRatings));
            if (this._disposed) return;
            const result = describeRound(round, currentRatings, names);
            const standings = this._createHistoryStandings(result);
            const films = document.createElement('div');
            films.className = 'card marathon-history-films';
            films.append(...result.films.map(film => this._createHistoryFilm(film, film === result.best)));
            body.replaceChildren(...standings, films);
            body.dataset.state = 'ready';
        } catch (error) {
            console.warn('RandomManager: marathon round unavailable', error?.code || error);
            body.dataset.state = '';
            notice.textContent = this._t('history_failed');
        }
    }

    /** The winner in one line, then everyone's films by their average. */
    _createHistoryStandings({ best, people }) {
        const parts = [];
        if (best) {
            const line = document.createElement('p');
            line.className = 'marathon-history-best';
            const name = document.createElement('b');
            name.textContent = this._t('history_best', { title: best.title, score: this._formatMarathonScore(best.average) });
            line.append(name, ` ${this._t('history_brought_by', { name: best.addedByName || this._t('participant') })}`);
            parts.push(line);
        }
        if (people.length > 1) {
            const label = document.createElement('p');
            label.className = 'form-label';
            label.textContent = this._t('history_people_label');
            const list = document.createElement('ul');
            list.className = 'marathon-history-people';
            list.setAttribute('aria-label', label.textContent);
            for (const person of people) {
                const item = document.createElement('li');
                const name = document.createElement('span');
                name.textContent = person.name || this._t('participant');
                const score = document.createElement('b');
                score.textContent = person.average === null ? '—' : this._formatMarathonScore(person.average);
                item.append(name, score);
                list.append(item);
            }
            const standings = document.createElement('div');
            standings.append(label, list);
            parts.push(standings);
        }
        return parts;
    }

    _createHistoryFilm(film, isBest) {
        const row = document.createElement('article');
        row.className = 'pool-list-item marathon-history-film';
        row.classList.toggle('is-best', isBest);
        const poster = this._createMarathonPoster(film);
        const meta = document.createElement('div');
        meta.className = 'pool-list-item-meta';
        const title = document.createElement('a');
        title.className = 'pool-list-item-title marathon-current-movie-link';
        title.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${film.kpId}`);
        title.textContent = film.title || this._t('untitled');
        const by = document.createElement('p');
        by.className = 'pool-list-item-sub';
        by.textContent = [
            this._t('history_brought_by', { name: film.addedByName || this._t('participant') }),
            film.watchedAt ? new Intl.DateTimeFormat(i18n.currentLocale, { day: 'numeric', month: 'short' }).format(film.watchedAt) : ''
        ].filter(Boolean).join(' · ');
        meta.append(title, by);
        if (film.scores.length) {
            const scores = document.createElement('p');
            scores.className = 'pool-list-item-sub';
            scores.textContent = film.scores.map(entry => `${entry.name || this._t('participant')} ${entry.score}`).join(' · ');
            meta.append(scores);
        }
        const score = document.createElement('span');
        score.className = 'marathon-history-score';
        score.textContent = film.average === null ? '—' : this._formatMarathonScore(film.average);
        if (film.average !== null) score.insertAdjacentHTML('afterbegin', window.Icons?.STAR || '');
        score.title = film.average === null ? this._t('history_unscored') : this._t('history_score_hint');
        row.append(poster, meta, score);
        return row;
    }

    _formatMarathonScore(value) {
        return value.toLocaleString(i18n.currentLocale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    }

    _formatRoundDates({ from, to }) {
        if (!from || !to) return '';
        const thisYear = [from, to].every(value => new Date(value).getFullYear() === new Date().getFullYear());
        return new Intl.DateTimeFormat(i18n.currentLocale, { day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }) }).formatRange(from, to);
    }

    /** Scores of the running round's watched films; read again when another film is watched. */
    async _loadMarathonScores() {
        const { round, items } = this.marathonState || {};
        if (this.activeMode !== 'marathon' || round?.status !== 'active' || !this.marathonService?.decorateItems) return;
        const watched = (items || []).filter(item => item.state === 'watched');
        const key = `${round.roundId}:${watched.map(item => item.kpId).sort().join(',')}`;
        if (!watched.length || this._marathonScoresKey === key) return;
        this._marathonScoresKey = key;
        try {
            const { currentRatings } = await firebaseManager.getRatingService().fetchCurrentRatingsForMovies(watched.map(item => item.kpId));
            if (this._disposed || this._marathonScoresKey !== key) return;
            this._marathonScores = scoreWatched(items, currentRatings);
            this._renderMarathon();
        } catch (error) {
            // Rows without scores are still complete.
            console.warn('RandomManager: marathon scores unavailable', error?.code || error);
        }
    }

    /** Marathon poster with the saved URL, then the Kinopoisk one; it opens in the lightbox. */
    _createMarathonPoster(item) {
        const posterUrls = getMarathonPosterUrls(item.poster, item.kpId);
        const poster = document.createElement('img');
        poster.className = 'marathon-item-poster';
        poster.alt = item.title ? this._t('open_poster_of', { title: item.title }) : this._t('open_poster_plain');
        let posterUrlIndex = 0;
        const markPosterUnavailable = () => {
            poster.classList.add('marathon-item-poster--unavailable');
            // An empty frame, not the alt text spilling out of it; the row link names the movie.
            poster.alt = '';
            poster.removeAttribute('src');
            poster.removeAttribute('role');
            poster.removeAttribute('title');
            poster.tabIndex = -1;
        };
        const loadNextPoster = () => {
            if (posterUrlIndex >= posterUrls.length) {
                markPosterUnavailable();
                return;
            }
            poster.src = posterUrls[posterUrlIndex++];
        };
        poster.tabIndex = posterUrls.length ? 0 : -1;
        if (posterUrls.length) {
            poster.addEventListener('error', loadNextPoster);
            poster.setAttribute('role', 'button');
            poster.title = this._t('zoom_poster');
            const openPoster = (event) => {
                event.stopPropagation();
                if (!poster.hasAttribute('src')) return;
                const currentPosterUrl = poster.currentSrc || poster.src;
                if (currentPosterUrl && typeof window.ImageLightbox !== 'undefined') window.ImageLightbox.show(currentPosterUrl);
            };
            poster.addEventListener('click', openPoster);
            poster.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                openPoster(event);
            });
            loadNextPoster();
        } else {
            markPosterUnavailable();
        }
        return poster;
    }

    _createMarathonRow(item, round, user) {
        const row = document.createElement('div');
        row.className = 'pool-list-item marathon-list-item';
        if (item.state === 'watched' || item.state === 'removed') row.classList.add('is-resolved');
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.setAttribute('aria-label', this._t('open_movie', { title: item.title || this._t('untitled') }));
        const addedBy = item.addedByName || item.addedBy || this._t('participant');
        const poster = this._createMarathonPoster(item);
        const meta = document.createElement('div');
        meta.className = 'pool-list-item-meta';
        const title = document.createElement('div');
        title.className = 'pool-list-item-title';
        title.textContent = item.title || this._t('untitled');
        const author = document.createElement('div');
        author.className = 'marathon-item-author';
        author.textContent = [item.year, `${this._t('added_by')} ${addedBy}`].filter(Boolean).join(' · ');
        meta.append(title, author);
        const rowActions = document.createElement('div');
        rowActions.className = 'marathon-item-actions';
        // Groups name the state; only an optimistic add still needs its own label.
        if (item.__pending) {
            const state = document.createElement('span');
            state.className = 'tag';
            state.textContent = this._t('state_adding');
            rowActions.appendChild(state);
        }
        const film = item.state === 'watched' ? this._marathonScores?.get(Number(item.kpId)) : null;
        if (film && Number(film.roundId) === Number(round.roundId) && film.average !== null) {
            const score = document.createElement('span');
            score.className = 'marathon-history-score';
            score.title = this._t('history_score_hint');
            score.textContent = this._formatMarathonScore(film.average);
            score.insertAdjacentHTML('afterbegin', window.Icons?.STAR || '');
            rowActions.appendChild(score);
        }
        row.append(poster, meta, rowActions);
        row.addEventListener('click', () => {
            window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${item.kpId}`);
        });
        row.addEventListener('keydown', (event) => {
            if (event.target.closest?.('button')) return;
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                row.click();
            }
        });
        if (!item.__pending && ((round.status === 'collecting' && item.addedBy === user?.uid) || (this.marathonIsAdmin && item.state !== 'watched' && item.state !== 'removed'))) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'icon-btn pool-list-item-remove';
            remove.title = this._t('remove_from_marathon');
            remove.setAttribute('aria-label', this._t('remove_title_from_marathon', { title: item.title || this._t('movie') }));
            remove.innerHTML = window.Icons?.TRASH || '';
            remove.addEventListener('click', async (event) => {
                event.stopPropagation();
                this._marathonPendingRemovals.add(item.id);
                this._renderMarathon();
                await this._runMarathonAction(() => this.marathonService.removeMovie(item.id), { pendingRemovalId: item.id });
            });
            rowActions.appendChild(remove);
        }
        return row;
    }

    async _rollMarathonWithAnimation() {
        if (this._marathonMutationRunning || !this.marathonService) return;

        const queuedItems = this._getMarathonDisplayItems()
            .filter((item) => item.state !== 'watched' && item.state !== 'removed');
        if (!queuedItems.length) return;

        // Nothing to choose from: pick the last movie directly, without the wheel
        if (queuedItems.length === 1) {
            await this._runMarathonAction(() => this.marathonService.rollNext());
            return;
        }

        this._showRollPendingAnimation(queuedItems);
        const nextState = await this._runMarathonAction(
            () => this.marathonService.rollNext(),
            { deferRender: true }
        );
        if (!nextState) {
            this._stopRollAnimation();
            return;
        }
        const winnerId = nextState?.round?.currentItemId;
        const candidates = (nextState?.items || [])
            .filter((item) => item.state !== 'watched' && item.state !== 'removed');
        const winnerIndex = candidates.findIndex((item) => String(item.id) === String(winnerId));
        if (winnerIndex < 0) {
            this._stopRollAnimation();
            this._renderMarathon();
            return;
        }

        this._showRollAnimation(candidates, winnerIndex, {
            actionLabel: () => this._t('back_to_marathon'),
            onWinner: async (_winner, overlay) => {
                this._closeModal(overlay.id);
                this._renderMarathon();
            }
        });
    }

    _showRollPendingAnimation(entries) {
        const candidates = Array.isArray(entries) ? entries.filter(Boolean) : [];
        const overlay = document.getElementById('rollAnimOverlay');
        const wheel = document.getElementById('rollWheel');
        const center = document.getElementById('rollCenterBtn');
        const actionsBox = document.getElementById('rollActions');
        const title = overlay?.querySelector('.roll-title');
        if (!candidates.length || !overlay || !wheel || !center || !actionsBox) return;

        this._renderRollCandidates(wheel, candidates);
        if (title) title.textContent = this._t('choosing');
        const result = overlay.querySelector('#rollResult');
        if (result) result.textContent = this._t('choosing');
        actionsBox.hidden = true;
        overlay.querySelector('#rollGestureHint').hidden = true;
        overlay.querySelector('#rollPoolHint').hidden = true;
        center.disabled = true;
        center.textContent = this._t('spinning');
        wheel.classList.add('roll-wheel--pending');
        this._openModal('rollAnimOverlay');
        this._setRollBusy(true);
        this._wheelCanvas?.setInteractive(false);
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        this._wheelCanvas?.startPending(Boolean(reducedMotion));
        this._rollAudio.startSpin();
    }

    _stopRollAnimation() {
        const overlay = document.getElementById('rollAnimOverlay');
        const wheel = document.getElementById('rollWheel');
        this._rollAnimationId++;
        this._rollAudio.stop();
        this._wheelCanvas?.setInteractive(false);
        this._wheelCanvas?.stopPending();
        wheel?.classList.remove('roll-wheel--pending');
        if (wheel) wheel.style.removeProperty('transform');
        const volumePanel = overlay?.querySelector('#rollVolumePanel');
        if (volumePanel) volumePanel.hidden = true;
        overlay?.querySelector('#rollVolumeBtn')?.setAttribute('aria-expanded', 'false');
        this._closeModal('rollAnimOverlay');
        this._setRollBusy(false);
        if (this._marathonRenderDeferred) this._renderMarathon();
    }

    /** Re-render the pool list and keep focus on the same control of the same movie. */
    _refreshPoolList() {
        const list = document.getElementById('poolList');
        if (!list) return;
        const focused = document.activeElement;
        const itemId = list.contains(focused) ? focused?.closest('.pool-list-item')?.dataset.movieId : null;
        const targetClass = ['pool-list-item-remove', 'pool-list-item-marathon-add', 'pool-list-item-title'].find(name => focused?.classList.contains(name));
        this._renderPoolList();
        if (itemId && targetClass) {
            const row = Array.from(list.querySelectorAll('.pool-list-item')).find(item => item.dataset.movieId === itemId);
            (row?.querySelector(`.${targetClass}`) || list.querySelector('.pool-list-item-title, [data-random-mode]') || document.getElementById('poolSearchInput'))?.focus();
        }
    }

    _bindMarathonActions() {
        const round = this.marathonState?.round;
        const expectedRoundId = round?.roundId;
        const expectedItemId = round?.currentItemId;
        document.querySelectorAll('[data-marathon-action]').forEach((button) => {
            button.onclick = async () => {
                const action = button.dataset.marathonAction;
                const handlers = {
                    create: () => this.marathonService.createRound(),
                    start: () => this.marathonService.startRound(),
                    watched: () => this.marathonService.resolveCurrent('watched', expectedRoundId, expectedItemId),
                    removed: () => this.marathonService.resolveCurrent('removed', expectedRoundId, expectedItemId)
                };
                if (action === 'roll') {
                    const candidates = this._getMarathonDisplayItems()
                        .filter((item) => item.state === 'queued');
                    // One movie left: there is nothing to spin, so the wheel never opens.
                    if (candidates.length === 1) await this._rollMarathonWithAnimation();
                    else this._showRollReady(candidates, () => this._rollMarathonWithAnimation());
                } else if (handlers[action]) {
                    await this._runMarathonAction(handlers[action], { pendingAction: action });
                }
            };
        });
    }

    _syncMarathonActionState() {
        const labels = {
            create: this._t('pending_create'),
            start: this._t('pending_start'),
            watched: this._t('pending_watched'),
            removed: this._t('pending_removed')
        };
        const buttons = [...document.querySelectorAll('#randomPanelMarathon [data-marathon-action]')];
        const loadingButton = this._marathonMutationRunning && this._marathonPendingAction
            ? buttons.find((button) => button.dataset.marathonAction === this._marathonPendingAction) || buttons[0]
            : null;
        buttons.forEach((button) => {
            const loading = button === loadingButton;
            button.disabled = this._marathonMutationRunning;
            button.classList.toggle('marathon-action-loading', loading);
            if (loading) {
                button.dataset.marathonIdleLabel ||= button.textContent;
                button.textContent = labels[this._marathonPendingAction] || this._t('pending_saving');
                button.setAttribute('aria-busy', 'true');
            } else {
                if (button.dataset.marathonIdleLabel) {
                    button.textContent = button.dataset.marathonIdleLabel;
                    delete button.dataset.marathonIdleLabel;
                }
                button.removeAttribute('aria-busy');
            }
        });
    }

    async _runMarathonAction(action, { pendingRemovalId = null, pendingAddKey = null, pendingAction = null, deferRender = false } = {}) {
        if (this._marathonMutationRunning) return null;
        this._marathonMutationRunning = true;
        this._marathonPendingAction = pendingAction;
        let shouldRender = true;
        this._syncMarathonActionState();
        try {
            const nextState = await action();
            if (this._disposed) return null;
            if (nextState?.round !== undefined && Array.isArray(nextState.items)) {
                this.marathonState = nextState;
                shouldRender = !deferRender;
            }
            return nextState;
        } catch (error) {
            console.warn('RandomManager: marathon action failed', error);
            if (!this._disposed) (window.ConfirmDialog ? window.ConfirmDialog.alert({ message: this._formatMarathonError(error) }) : window.alert(this._formatMarathonError(error)));
            return null;
        } finally {
            if (pendingRemovalId) this._marathonPendingRemovals.delete(pendingRemovalId);
            if (pendingAddKey) this._marathonPendingAdds.delete(pendingAddKey);
            this._marathonMutationRunning = false;
            this._marathonPendingAction = null;
            if (!this._disposed) {
                if (shouldRender) this._renderMarathon();
                else this._syncMarathonActionState();
            }
        }
    }

    _formatMarathonError(error) {
        const messages = {
            AUTH_REQUIRED: this._t('err_AUTH_REQUIRED'),
            ADMIN_REQUIRED: this._t('err_ADMIN_REQUIRED'),
            APPROVAL_REQUIRED: this._t('err_APPROVAL_REQUIRED'),
            MOVIE_LIMIT: this._t('err_MOVIE_LIMIT'),
            COLLECTION_CLOSED: this._t('err_COLLECTION_CLOSED'),
            DUPLICATE_MOVIE: this._t('err_DUPLICATE_MOVIE'),
            MOVIE_NOT_FOUND: this._t('err_MOVIE_NOT_FOUND'),
            STALE_MOVIE: this._t('err_STALE_MOVIE'),
            INVALID_ITEM: this._t('err_INVALID_ITEM'),
            FORBIDDEN: this._t('err_FORBIDDEN'),
            EMPTY_ROUND: this._t('err_EMPTY_ROUND'),
            ROUND_NOT_FOUND: this._t('err_ROUND_NOT_FOUND'),
            ROUND_NOT_COLLECTING: this._t('err_ROUND_NOT_COLLECTING'),
            CURRENT_MOVIE_EXISTS: this._t('err_CURRENT_MOVIE_EXISTS'),
            CURRENT_MOVIE_MISSING: this._t('err_CURRENT_MOVIE_MISSING'),
            CURRENT_MOVIE_STALE: this._t('err_CURRENT_MOVIE_STALE'),
            ROUND_NOT_ACTIVE: this._t('err_ROUND_NOT_ACTIVE'),
            ROUND_IN_PROGRESS: this._t('err_ROUND_IN_PROGRESS'),
            ORIGIN_NOT_ALLOWED: this._t('err_ORIGIN_NOT_ALLOWED'),
            INVALID_MOVIE: this._t('err_INVALID_MOVIE'),
            INVALID_RESOLUTION: this._t('err_INVALID_RESOLUTION')
        };
        if (error?.code && messages[error.code]) return messages[error.code];
        if (error?.code === 'permission-denied' || /permission|insufficient permissions/i.test(error?.message || '')) {
            return this._t('no_access');
        }
        return error?.message || this._t('action_failed');
    }

    async _searchForMarathon(query, searchId = ++this._marathonSearchId) {
        const results = document.getElementById('marathonSearchResults');
        if (!results || !this.marathonService) return;
        results.innerHTML = `<div class="pool-result-note">${this._escapeHtml(this._t('searching'))}</div>`;
        results.classList.remove('hidden');
        try {
            const data = await this.kinopoiskService.searchMovies(query, 1, 20);
            if (this._disposed || searchId !== this._marathonSearchId || document.getElementById('marathonSearchInput').value.trim() !== query) return;
            const movies = this.kinopoiskService.withoutEmptyRecords?.(data.docs, query) ?? (data.docs || []);
            results.innerHTML = '';
            if (!movies.length) {
                results.innerHTML = `<div class="pool-result-note">${this._escapeHtml(this._t('nothing_found'))}</div>`;
                return;
            }
            movies.slice(0, 8).forEach((movie) => {
                const row = document.createElement('div');
                row.className = 'pool-result-item';
                const poster = this._createPoster(movie.posterUrl);
                const meta = document.createElement('div');
                meta.className = 'pool-result-meta';
                const title = this._createMovieLink(RandomPoolService.getMovieId(movie), movie.name || movie.alternativeName, 'pool-result-title');
                const year = document.createElement('div');
                year.className = 'pool-result-sub';
                year.textContent = movie.year || '';
                meta.append(title, year);
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'icon-btn icon-btn--sm icon-btn--outline pool-result-add';
                button.innerHTML = ADD_ICON;
                button.setAttribute('aria-label', this._t('add_to_marathon'));
                row.append(poster, meta, button);
                this._makePosterAccessible(poster, movie.name || movie.alternativeName);
                row.querySelector('button').addEventListener('click', async (event) => {
                    event.stopPropagation();
                    const pending = this._addMovieToMarathon(movie);
                    if (pending) results.classList.add('hidden');
                    const result = pending ? await pending : null;
                    if (result) results.classList.add('hidden');
                });
                results.appendChild(row);
            });
        } catch (error) {
            if (this._disposed || searchId !== this._marathonSearchId || document.getElementById('marathonSearchInput').value.trim() !== query) return;
            results.innerHTML = `<div class="pool-result-note pool-result-note--error">${this._escapeHtml(error.message || this._t('search_error'))}</div>`;
        }
    }

    /** Marathon, pool and wheel text in the interface language. */
    _t(key, params = {}) {
        let text = i18n.get(`random.pool_marathon.${key}`);
        Object.entries(params).forEach(([name, value]) => { text = text.replaceAll(`{${name}}`, String(value)); });
        return text;
    }

    _escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
    }

    /** Search Kinopoisk and display dropdown results */
    async _searchForPool(query, searchId = ++this._poolSearchId) {
        const resultsEl = document.getElementById('poolSearchResults');
        resultsEl.innerHTML = `<div class="pool-result-note">${this._escapeHtml(this._t('searching'))}</div>`;
        resultsEl.classList.remove('hidden');

        try {
            const data = await this.kinopoiskService.searchMovies(query, 1, 20);
            if (this._disposed || searchId !== this._poolSearchId || document.getElementById('poolSearchInput').value.trim() !== query) return;
            const movies = this.kinopoiskService.withoutEmptyRecords?.(data.docs, query) ?? (data.docs || []);
            const sortedMovies = (data.searchSource === 'kinopoisk-graphql' || data.searchSource === 'kinopoisk-offscreen-scrape' || data.searchSource === 'kinopoisk-scrape')
                ? movies.slice(0, 8)
                : this.kinopoiskService.sortMoviesByRelevance(movies, query).slice(0, 8);
            this._renderSearchResults(sortedMovies, resultsEl);
            this._poolRenderedQuery = query;
        } catch {
            if (this._disposed || searchId !== this._poolSearchId || document.getElementById('poolSearchInput').value.trim() !== query) return;
            resultsEl.innerHTML = `<div class="pool-result-note pool-result-note--error">${this._escapeHtml(this._t('search_error'))}</div>`;
        }
    }

    /** Render dropdown search results */
    _renderSearchResults(movies, container) {
        if (!movies.length) {
            container.innerHTML = `<div class="pool-result-note">${this._escapeHtml(this._t('nothing_found'))}</div>`;
            return;
        }
        container.innerHTML = '';
        movies.forEach(m => {
            const kpId = RandomPoolService.getMovieId(m);
            const inPool = this._isInPool(kpId);
            const item = document.createElement('div');
            item.className = 'pool-result-item';
            const image = this._createPoster(m.posterUrl);
            this._makePosterAccessible(image, m.name || m.alternativeName);
            const meta = document.createElement('div');
            meta.className = 'pool-result-meta';
            const title = this._createMovieLink(kpId, m.name || m.alternativeName, 'pool-result-title');
            const sub = document.createElement('div');
            sub.className = 'pool-result-sub';
            const rawRating = m.kpRating;
            const rating = rawRating !== null && rawRating !== undefined && rawRating !== '' && Number.isFinite(Number(rawRating)) ? Number(rawRating).toFixed(1) : '—';
            sub.textContent = this._t('kp_rating', { year: m.year || '', rating });
            meta.append(title, sub);
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = `icon-btn icon-btn--sm icon-btn--outline pool-result-add${inPool ? ' added' : ''}`;
            addBtn.innerHTML = inPool ? ADDED_ICON : ADD_ICON;
            addBtn.dataset.movieId = kpId;
            addBtn.title = inPool ? this._t('pool_already') : this._t('add');
            addBtn.setAttribute('aria-label', this._t('add_to_pool_title', { title: m.name || m.alternativeName || this._t('movie') }));
            addBtn.setAttribute('aria-pressed', String(inPool));
            addBtn.addEventListener('click', async () => {
                if (!this._isInPool(kpId)) await this._mutatePool(() => RandomPoolService.addMovie(m), addBtn);
            });
            item.append(image, meta, addBtn);
            container.appendChild(item);
        });
    }

    /** Render the Pool mode: its list, count, roll button and footer. */
    _renderPoolList() {
        const list = document.getElementById('poolList');
        if (!list) return;
        list.innerHTML = '';
        const count = document.getElementById('poolTitleCount');
        if (count) count.textContent = this.pool.length ? `· ${this.pool.length}` : '';
        const rollButton = document.getElementById('rollFromPoolBtn');
        if (rollButton) rollButton.disabled = !this.pool.length;
        const foot = document.getElementById('poolFoot');
        if (foot) foot.hidden = !this.pool.length;
        if (!this.pool.length) {
            list.innerHTML = `
                <div class="empty-state">
                    <span class="empty-state-icon" aria-hidden="true">${window.Icons?.GRID || ''}</span>
                    <h3 class="empty-state-title">${this._escapeHtml(this._t('pool_empty_title'))}</h3>
                    <p class="empty-state-text">${this._escapeHtml(this._t('pool_empty'))}</p>
                    <button type="button" class="btn empty-state-btn" data-random-mode="pick">${this._escapeHtml(this._t('go_to_pick'))}</button>
                </div>`;
            return;
        }

        // Calculate total weight to show the actual percentage chance for each movie
        const weights = this._getPoolWeights(this.pool);
        let totalWeight = 0;
        weights.forEach(w => { totalWeight += w; });

        const marathonRound = this.marathonState?.round;
        const marathonUser = typeof firebaseManager !== 'undefined' ? firebaseManager.getCurrentUser?.() : null;
        const marathonItems = this._getMarathonDisplayItems();
        const marathonOwnCount = marathonUser
            ? marathonItems.filter((marathonItem) => marathonItem.addedBy === marathonUser.uid && marathonItem.state !== 'removed').length
            : 0;
        const marathonCanAdd = typeof RandomMarathonService !== 'undefined'
            && this.marathonService
            && marathonRound?.status === 'collecting'
            && (this.marathonIsAdmin || marathonOwnCount < RandomMarathonService.maxMoviesPerUser);

        this.pool.forEach(m => {
            const addedDate = m.addedAt ? new Date(m.addedAt) : new Date();
            const diffDays = this._getDaysInPool(m.addedAt);
            const bonusPercent = diffDays * POOL_DAILY_BONUS_PERCENT;
            const weight = 1.0 + diffDays * POOL_DAILY_WEIGHT_STEP;
            const chancePercent = totalWeight > 0 ? ((weight / totalWeight) * 100).toFixed(1) : '0.0';
            const numericRating = Number(m.rating);
            const subLine = Number.isFinite(numericRating) && numericRating > 0
                ? this._t('kp_rating', { year: m.year || '', rating: numericRating.toFixed(1) })
                : String(m.year || '');

            let dateStr;
            const today = new Date();
            if (today.toDateString() === addedDate.toDateString()) {
                dateStr = this._t('today');
            } else {
                dateStr = addedDate.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
            }

            const inMarathon = marathonRound && marathonItems.some((marathonItem) =>
                marathonItem.roundId === marathonRound.roundId
                && Number(marathonItem.kpId) === Number(m.kpId)
                && marathonItem.state !== 'removed'
            );
            const marathonAction = inMarathon
                ? `<span class="tag tag--success pool-list-item-marathon-state" aria-label="${this._escapeHtml(this._t('in_marathon_label'))}">${this._escapeHtml(this._t('in_marathon'))}</span>`
                : (marathonCanAdd
                    ? `<button type="button" class="btn btn-sm pool-list-item-marathon-add" title="${this._escapeHtml(this._t('to_marathon_title'))}" aria-label="${this._escapeHtml(this._t('to_marathon_aria', { title: m.title || this._t('movie') }))}">${this._escapeHtml(this._t('to_marathon'))}</button>`
                    : '');
            const item = document.createElement('div');
            item.className = 'pool-list-item';
            item.dataset.movieId = m.kpId;
            item.innerHTML = `
                <img alt="">
                <div class="pool-list-item-meta">
                    <a class="pool-list-item-title" href="${chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${m.kpId}`)}">${this._escapeHtml(m.title || '—')}</a>
                    <div class="pool-list-item-sub">${this._escapeHtml(subLine)}</div>
                    <div class="pool-list-item-bonus">
                        <span>${this._escapeHtml(this._t('added_on', { date: dateStr }))}</span>
                        <span class="tag bonus-tag" title="${this._escapeHtml(this._t('bonus_title', { n: bonusPercent }))}">+${bonusPercent}%</span>
                        <span class="tag chance-tag" title="${this._escapeHtml(this._t('chance_title'))}">${chancePercent}%</span>
                    </div>
                </div>
                <div class="pool-list-item-actions">
                    ${marathonAction}
                    <button type="button" class="icon-btn pool-list-item-remove" title="${this._escapeHtml(this._t('pool_remove'))}" aria-label="${this._escapeHtml(this._t('remove_from_pool_aria', { title: m.title || this._t('movie') }))}">
                        ${window.Icons?.TRASH || ''}
                    </button>
                </div>`;

            // Add zoom-in cursor to poster
            const img = item.querySelector('img');
            if (img) {
                // Fall back to the Kinopoisk poster by id; keep the empty slot so the row grid holds.
                const posterUrls = getMarathonPosterUrls(m.poster, m.kpId);
                const showNextPoster = () => {
                    const next = posterUrls.shift();
                    if (next) img.src = next;
                    else { img.removeAttribute('src'); img.style.visibility = 'hidden'; }
                };
                img.addEventListener('error', showNextPoster);
                showNextPoster();
                this._makePosterAccessible(img, m.title);
                img.style.cursor = 'zoom-in';
            }

            const removeButton = item.querySelector('.pool-list-item-remove');
            removeButton.addEventListener('click', async () => {
                await this._mutatePool(() => RandomPoolService.removeMovie(m.kpId), removeButton);
            });

            const addToMarathonBtn = item.querySelector('.pool-list-item-marathon-add');
            if (addToMarathonBtn) {
                addToMarathonBtn.addEventListener('click', async (event) => {
                    event.stopPropagation();
                    await this._addMovieToMarathon(m);
                });
            }

            list.appendChild(item);
        });
    }

    _getPoolWeights(entries) {
        return entries.map((movie) => 1.0 + this._getDaysInPool(movie.addedAt) * POOL_DAILY_WEIGHT_STEP);
    }

    /** Pick a random movie from the pool and display it */
    _rollFromPool() {
        if (!this.pool.length) return;

        // Weighted selection based on days in pool (base weight = 1.0, +5% of base weight per day)
        const weights = this._getPoolWeights(this.pool);
        let totalWeight = 0;
        weights.forEach(w => { totalWeight += w; });

        let random = (typeof secureRandom === 'function' ? secureRandom() : Math.random()) * totalWeight;
        let winnerIdx = 0;
        for (let i = 0; i < this.pool.length; i++) {
            random -= weights[i];
            if (random <= 0) {
                winnerIdx = i;
                break;
            }
        }

        this._showRollAnimation(this.pool, winnerIdx, {
            weights,
            onWinner: async (winner, overlay) => {
                const animationId = this._rollAnimationId;
                // Remove from pool only after the user has seen the result.
                const saved = await this._mutatePool(() => RandomPoolService.removeMovie(winner.kpId));
                if (this._disposed || animationId !== this._rollAnimationId) return;
                if (!saved) {
                    overlay.querySelector('#rollPoolHint').hidden = false;
                    overlay.querySelector('#rollPoolHint').textContent = i18n.get('random.pool.save_error');
                    return;
                }
                this._closeModal('rollAnimOverlay');
                window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${winner.kpId}`);
            },
            reroll: () => this._rollFromPool(),
            poolRemovalHint: true,
            actionLabel: () => this._t('watch')
        });
    }

    // ── Roll Animation ────────────────────────────────────────────

    _buildRollOverlay() {
        const el = document.createElement('div');
        el.id = 'rollAnimOverlay';
        el.className = 'modal-overlay roll-modal-overlay hidden';
        el.innerHTML = `
            <div class="modal roll-modal-box" role="dialog" aria-modal="true" aria-labelledby="rollTitle">
                <div class="modal-header roll-header">
                    <div class="roll-header-controls">
                        <button class="btn btn-ghost btn-sm roll-settings-btn" id="rollSettingsBtn" type="button" aria-label="${this._escapeHtml(this._t('wheel_settings'))}" aria-expanded="false" aria-controls="rollSettingsPanel">
                            <svg data-icon="TIMER" aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 5A6 6 0 1 0 10 17A6 6 0 1 0 10 5Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 8V11M10 2V4M15.6 4.6L16.4 5.4"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8 1H12A1 1 0 0 1 13 2V2A1 1 0 0 1 12 3H8A1 1 0 0 1 7 2V2A1 1 0 0 1 8 1Z"/></svg>
                            <span class="roll-duration-badge" id="rollDurationBadge">${this.rollDurationSeconds}${this._escapeHtml(this._t('seconds').slice(0, 1))}</span>
                        </button>
                        <button class="icon-btn icon-btn--sm roll-volume-btn" id="rollVolumeBtn" type="button" aria-label="${this._escapeHtml(this._t('volume'))}" aria-expanded="false" aria-controls="rollVolumePanel">
                            <svg data-icon="VOLUME_HIGH" class="roll-volume-waves" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.4A3.8 3.8 0 0 1 13.6 12.6M15.8 4.6A7.6 7.6 0 0 1 15.8 15.4"/></svg><svg data-icon="VOLUME_MUTE" class="roll-volume-muted-mark" aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2 8A1 1 0 0 1 3 7H5.4L9.3 3.4A1 1 0 0 1 11 4.1V15.9A1 1 0 0 1 9.3 16.6L5.4 13H3A1 1 0 0 1 2 12Z"/><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.6 7.8L18 12.2M18 7.8L13.6 12.2"/></svg>
                        </button>
                    </div>
                    <h2 class="modal-title roll-title" id="rollTitle">${this._escapeHtml(this._t('wheel_title'))}</h2>
                    <button class="modal-close roll-close-btn" id="rollCloseBtn" type="button" aria-label="${this._escapeHtml(this._t('close_wheel'))}">${window.Icons?.CLOSE || '×'}</button>
                </div>
                <form class="popover-surface roll-settings-panel" id="rollSettingsPanel" novalidate hidden>
                    <label class="form-label" for="rollDurationInput">${this._escapeHtml(this._t('spin_time'))}</label>
                    <div class="segmented segmented--fill roll-duration-presets" id="rollDurationPresets">
                        <button type="button" class="roll-preset-btn" data-roll-preset="3">3${this._escapeHtml(this._t('seconds').slice(0, 1))}</button>
                        <button type="button" class="roll-preset-btn" data-roll-preset="6">6${this._escapeHtml(this._t('seconds').slice(0, 1))}</button>
                        <button type="button" class="roll-preset-btn" data-roll-preset="15">15${this._escapeHtml(this._t('seconds').slice(0, 1))}</button>
                        <button type="button" class="roll-preset-btn" data-roll-preset="30">30${this._escapeHtml(this._t('seconds').slice(0, 1))}</button>
                    </div>
                    <div class="field-box roll-settings-field"><input id="rollDurationInput" type="number" min="2" max="1800" step="1" inputmode="numeric" aria-describedby="rollSettingsHint rollSettingsError" required><span>${this._escapeHtml(this._t('seconds'))}</span></div>
                    <div class="form-hint roll-settings-hint" id="rollSettingsHint">${this._escapeHtml(this._t('spin_hint'))}</div>
                    <div class="roll-settings-error" id="rollSettingsError" aria-live="polite"></div>
                    <button class="btn btn-primary btn-sm roll-settings-save" type="submit">${this._escapeHtml(this._t('save'))}</button>
                </form>
                <div class="popover-surface roll-volume-panel roll-volume-control" id="rollVolumePanel" hidden>
                    <label for="rollVolumeInput">${this._escapeHtml(this._t('volume'))}</label>
                    <output id="rollVolumeValue" for="rollVolumeInput" aria-hidden="true"></output>
                    <input id="rollVolumeInput" class="range" type="range" min="0" max="100" step="1">
                </div>
                <div class="roll-wheel-stage">
                    <div class="roll-wheel-frame"><canvas class="roll-wheel" id="rollWheel" aria-hidden="true"></canvas></div>
                    <button class="roll-wheel-center" id="rollCenterBtn">${this._escapeHtml(this._t('spin'))}</button>
                </div>
                <div class="roll-footer">
                    <div class="roll-result" id="rollResult" aria-live="polite"></div>
                    <p class="roll-gesture-hint" id="rollGestureHint" hidden>${this._escapeHtml(this._t('wheel_gesture_hint'))}</p>
                    <p id="rollPoolHint" hidden aria-live="polite"></p>
                </div>
                <div class="modal-footer roll-actions" id="rollActions" hidden>
                    <button type="button" class="btn" id="rollRerollBtn">${this._escapeHtml(this._t('spin_again'))}</button>
                    <button type="button" class="btn btn-primary" id="rollGoBtn">${this._escapeHtml(this._t('watch'))}</button>
                </div>
            </div>`;
        document.body.appendChild(el);

        const wheelCanvasEl = el.querySelector('#rollWheel');
        this._wheelCanvas = typeof RandomWheelCanvas === 'function' && wheelCanvasEl
            ? new RandomWheelCanvas(wheelCanvasEl, {
                getPosterUrls: (movie) => getMarathonPosterUrls(movie.poster, movie.kpId),
                onTick: (intensity, suspense) => this._rollAudio.playTick?.(intensity, suspense),
                onActiveSectorChange: (movie, _idx, isTense) => this._updateRollTicker(movie, isTense),
                onHoverSector: (movie, chancePercent) => this._updateRollHover(movie, chancePercent),
                onInteractionStart: () => this._rollAudio.unlock?.(),
                onRequestSpin: () => {
                    const startFn = this._rollAnimationReroll || this._rollStart;
                    startFn?.();
                }
            })
            : null;

        const volumeInput = el.querySelector('#rollVolumeInput');
        const volumeValue = el.querySelector('#rollVolumeValue');
        const volumeButton = el.querySelector('#rollVolumeBtn');
        const volumePanel = el.querySelector('#rollVolumePanel');
        const hideVolume = () => {
            volumePanel.hidden = true;
            volumeButton.setAttribute('aria-expanded', 'false');
        };
        const showVolume = () => {
            volumeValue.textContent = `${this.rollVolumePercent}%`;
            volumeInput.style.setProperty('--range-fill', `${this.rollVolumePercent}%`);
            const label = this.rollVolumePercent === 0 ? this._t('volume_off_label') : this._t('volume_label', { n: this.rollVolumePercent });
            volumeButton.setAttribute('aria-label', label);
            volumeButton.title = label;
            volumeButton.classList.toggle('is-muted', this.rollVolumePercent === 0);
            volumeInput.setAttribute('aria-valuetext', this.rollVolumePercent === 0
                ? this._t('volume_off') : `${this.rollVolumePercent}%`);
        };
        this._showRollVolume = showVolume;
        volumeInput.value = this.rollVolumePercent;
        showVolume();
        volumeInput.addEventListener('input', () => {
            this.rollVolumePercent = Number(volumeInput.value);
            this._rollAudio.setVolume(this.rollVolumePercent / 100);
            localStorage.setItem(ROLL_VOLUME_STORAGE_KEY, String(this.rollVolumePercent));
            showVolume();
        });

        const settingsButton = el.querySelector('#rollSettingsBtn');
        const settingsPanel = el.querySelector('#rollSettingsPanel');
        const durationInput = el.querySelector('#rollDurationInput');
        const durationBadge = el.querySelector('#rollDurationBadge');
        const presetButtons = [...el.querySelectorAll('.roll-preset-btn')];
        const settingsError = el.querySelector('#rollSettingsError');
        const syncDurationUi = () => {
            const unit = this._t('seconds').slice(0, 1);
            if (durationBadge) durationBadge.textContent = `${this.rollDurationSeconds}${unit}`;
            for (const btn of presetButtons) {
                btn.textContent = `${btn.dataset.rollPreset}${unit}`;
                const active = Number(btn.dataset.rollPreset) === this.rollDurationSeconds;
                btn.classList.toggle('is-active', active);
                btn.setAttribute('aria-pressed', String(active));
            }
        };
        this._syncRollDurationUi = syncDurationUi;
        syncDurationUi();
        for (const btn of presetButtons) {
            btn.addEventListener('click', () => {
                const seconds = Number(btn.dataset.rollPreset);
                if (!Number.isInteger(seconds)) return;
                this.rollDurationSeconds = seconds;
                durationInput.value = seconds;
                settingsError.textContent = '';
                localStorage.setItem(ROLL_DURATION_STORAGE_KEY, String(seconds));
                syncDurationUi();
                hideSettings();
                settingsButton.focus();
            });
        }
        const hideSettings = () => {
            settingsPanel.hidden = true;
            settingsButton.setAttribute('aria-expanded', 'false');
        };
        volumeButton.addEventListener('click', () => {
            if (volumePanel.hidden) {
                hideSettings();
                volumePanel.hidden = false;
                volumeButton.setAttribute('aria-expanded', 'true');
                volumeInput.focus();
            } else {
                hideVolume();
                volumeButton.focus();
            }
        });
        settingsButton.addEventListener('click', () => {
            if (settingsPanel.hidden) {
                hideVolume();
                durationInput.value = this.rollDurationSeconds;
                settingsError.textContent = '';
                settingsPanel.hidden = false;
                settingsButton.setAttribute('aria-expanded', 'true');
                durationInput.focus();
            } else {
                hideSettings();
                settingsButton.focus();
            }
        });
        settingsPanel.addEventListener('submit', (event) => {
            event.preventDefault();
            const seconds = Number(durationInput.value);
            if (!Number.isInteger(seconds) || seconds < MIN_ROLL_DURATION_SECONDS || seconds > MAX_ROLL_DURATION_SECONDS) {
                settingsError.textContent = this._t('spin_time_error');
                durationInput.focus();
                return;
            }
            this.rollDurationSeconds = seconds;
            localStorage.setItem(ROLL_DURATION_STORAGE_KEY, String(seconds));
            syncDurationUi();
            hideSettings();
            settingsButton.focus();
        });
        const close = () => {
            if (!this.rollAnimRunning) {
                this._rollAudio.stop();
                hideSettings();
                hideVolume();
                this._closeModal('rollAnimOverlay');
                if (this._marathonRenderDeferred) this._renderMarathon();
            }
        };
        el.addEventListener('click', (event) => {
            if (!volumePanel.contains(event.target) && !volumeButton.contains(event.target)) hideVolume();
            if (event.target === el) close();
        });
        el.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !volumePanel.hidden) {
                event.stopPropagation();
                hideVolume();
                volumeButton.focus();
            } else if (event.key === 'Escape' && !this.rollAnimRunning) {
                event.stopPropagation();
                if (!settingsPanel.hidden) {
                    hideSettings();
                    settingsButton.focus();
                } else {
                    close();
                }
            } else if ((event.key === ' ' || event.code === 'Space') && !this.rollAnimRunning && settingsPanel.hidden && volumePanel.hidden) {
                if (event.target?.closest?.('input, textarea, select, button, a')) return;
                const center = el.querySelector('#rollCenterBtn');
                const reroll = el.querySelector('#rollRerollBtn');
                if (center && !center.disabled && this._rollStart) {
                    event.preventDefault();
                    this._rollStart();
                } else if (reroll && !reroll.hidden && !reroll.disabled && this._rollAnimationReroll) {
                    event.preventDefault();
                    this._rollAnimationReroll();
                }
            }
        });
        el.querySelector('#rollCloseBtn').addEventListener('click', close);
        el.querySelector('#rollCenterBtn').addEventListener('click', () => this._rollStart?.());
        el.querySelector('#rollRerollBtn').addEventListener('click', () => this._rollAnimationReroll?.());
    }

    _syncRollOverlayLocale() {
        const overlay = document.getElementById('rollAnimOverlay');
        if (!overlay) return;
        overlay.querySelector('#rollSettingsBtn')?.setAttribute('aria-label', this._t('wheel_settings'));
        overlay.querySelector('#rollCloseBtn')?.setAttribute('aria-label', this._t('close_wheel'));
        const durationLabel = overlay.querySelector('label[for="rollDurationInput"]');
        if (durationLabel) durationLabel.textContent = this._t('spin_time');
        const durationUnit = overlay.querySelector('.roll-settings-field span');
        if (durationUnit) durationUnit.textContent = this._t('seconds');
        const settingsHint = overlay.querySelector('#rollSettingsHint');
        if (settingsHint) settingsHint.textContent = this._t('spin_hint');
        const saveBtn = overlay.querySelector('.roll-settings-save');
        if (saveBtn) saveBtn.textContent = this._t('save');
        const volumeLabel = overlay.querySelector('label[for="rollVolumeInput"]');
        if (volumeLabel) volumeLabel.textContent = this._t('volume');
        const gestureHint = overlay.querySelector('#rollGestureHint');
        if (gestureHint) gestureHint.textContent = this._t('wheel_gesture_hint');
        const rerollBtn = overlay.querySelector('#rollRerollBtn');
        if (rerollBtn) rerollBtn.textContent = this._t('spin_again');
        const poolHint = overlay.querySelector('#rollPoolHint');
        if (poolHint && !poolHint.hidden) poolHint.textContent = i18n.get('random.pool.watch_removes');
        this._syncRollDurationUi?.();
        this._showRollVolume?.();
        if (!this.rollAnimRunning && overlay.querySelector('#rollActions')?.hidden) {
            const title = overlay.querySelector('.roll-title');
            if (title) title.textContent = this._t('wheel_title');
            const center = overlay.querySelector('#rollCenterBtn');
            if (center) center.textContent = this._t('spin');
        }
    }

    _setRollBusy(busy) {
        this.rollAnimRunning = busy;
        const overlay = document.getElementById('rollAnimOverlay');
        if (!overlay) return;
        overlay.querySelector('#rollSettingsBtn').disabled = busy;
        overlay.querySelector('#rollCloseBtn').disabled = busy;
        if (busy) {
            overlay.querySelector('#rollSettingsPanel').hidden = true;
            overlay.querySelector('#rollSettingsBtn').setAttribute('aria-expanded', 'false');
            if (document.activeElement?.disabled && overlay.contains(document.activeElement)) overlay.querySelector('#rollVolumeBtn').focus();
        }
    }

    _updateRollTicker(movie, isTense = false) {
        if (!this.rollAnimRunning || !movie) return;
        const result = document.getElementById('rollResult');
        if (!result) return;
        const label = document.createElement('span');
        label.className = isTense ? 'roll-ticker-title is-tense' : 'roll-ticker-title';
        label.textContent = movie.title || this._t('untitled');
        result.replaceChildren(label);
    }

    _updateRollHover(movie, chancePercent) {
        if (this.rollAnimRunning || (this._wheelCanvas && this._wheelCanvas.winnerIdx >= 0)) return;
        const result = document.getElementById('rollResult');
        if (!result) return;
        if (!movie) {
            result.textContent = this._rollReadySummaryText || '';
            return;
        }
        const label = document.createElement('span');
        label.className = 'roll-ticker-title';
        const title = movie.title || this._t('untitled');
        label.textContent = chancePercent ? `${title} · ${chancePercent}%` : title;
        result.replaceChildren(label);
    }

    _renderRollWinner(result, winner) {
        const title = document.createElement('a');
        title.className = 'roll-result-link';
        title.textContent = winner.title || this._t('untitled');
        const movieId = Number(winner.kpId);
        if (Number.isSafeInteger(movieId) && movieId > 0) {
            title.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${movieId}`);
        } else {
            title.removeAttribute('href');
        }

        const posterUrls = getMarathonPosterUrls(winner.poster, winner.kpId);
        const yearText = winner.year ? String(winner.year) : '';
        const numericRating = Number(winner.rating);
        const hasRating = winner.rating !== null && winner.rating !== undefined && winner.rating !== '' && Number.isFinite(numericRating) && numericRating > 0;
        const hasRichMeta = Boolean(posterUrls.length || yearText || hasRating);

        if (!hasRichMeta) {
            result.replaceChildren(title);
            return;
        }

        const card = document.createElement('div');
        card.className = 'roll-winner-card';

        if (posterUrls.length) {
            const poster = document.createElement('img');
            poster.className = 'roll-winner-poster';
            poster.alt = '';
            let idx = 0;
            const tryNext = () => {
                if (idx >= posterUrls.length) {
                    poster.remove();
                    return;
                }
                poster.src = posterUrls[idx++];
            };
            poster.addEventListener('error', tryNext);
            tryNext();
            card.appendChild(poster);
        }

        const info = document.createElement('div');
        info.className = 'roll-winner-info';
        info.appendChild(title);

        if (yearText || hasRating) {
            const meta = document.createElement('div');
            meta.className = 'roll-winner-meta';
            const parts = [];
            if (yearText) parts.push(yearText);
            if (hasRating) parts.push(`★ ${numericRating.toFixed(1)}`);
            meta.textContent = parts.join(' · ');
            info.appendChild(meta);
        }

        card.appendChild(info);
        result.replaceChildren(card);
    }

    _showRollReady(entries, start, { weights = null } = {}) {
        const candidates = Array.isArray(entries) ? entries.filter(Boolean) : [];
        if (!candidates.length || this.rollAnimRunning) return;
        const overlay = document.getElementById('rollAnimOverlay');
        const wheel = document.getElementById('rollWheel');
        const center = document.getElementById('rollCenterBtn');
        this._rollAnimationId++;
        this._rollAudio.stop();
        this._rollStart = start;
        this._rollAnimationReroll = null;
        wheel.classList.remove('roll-wheel--pending');
        wheel.style.removeProperty('transform');
        const resolvedWeights = weights || (entries === this.pool ? this._getPoolWeights(candidates) : null);
        this._wheelCanvas?.reset(0);
        this._renderRollCandidates(wheel, candidates, resolvedWeights);
        center.disabled = false;
        center.textContent = this._t('spin');
        overlay.querySelector('.roll-title').textContent = this._t('wheel_title');
        this._rollReadySummaryText = this._t('on_wheel', { n: candidates.length });
        overlay.querySelector('#rollResult').textContent = this._rollReadySummaryText;
        overlay.querySelector('#rollGestureHint').hidden = false;
        overlay.querySelector('#rollActions').hidden = true;
        overlay.querySelector('#rollPoolHint').hidden = true;
        this._openModal('rollAnimOverlay', 'rollCenterBtn');
        this._setRollBusy(false);
        this._wheelCanvas?.setInteractive(true);
        this._wheelCanvas?.render();
        center.focus();
    }

    _showRollAnimation(entries, winnerIdx, { weights = null, onWinner = null, reroll = null, actionLabel = null, poolRemovalHint = false } = {}) {
        const candidates = Array.isArray(entries) ? entries.filter(Boolean) : [];
        if (!candidates.length || !Number.isInteger(winnerIdx) || !candidates[winnerIdx]) return;

        const overlay = document.getElementById('rollAnimOverlay');
        const wheel = document.getElementById('rollWheel');
        const center = document.getElementById('rollCenterBtn');
        const result = document.getElementById('rollResult');
        const goBtn = document.getElementById('rollGoBtn');
        const rerollBtn = document.getElementById('rollRerollBtn');
        const actionsBox = document.getElementById('rollActions');

        this._rollAnimationReroll = reroll;
        const finishWinner = onWinner || (async (winner, activeOverlay) => {
            this._closeModal(activeOverlay.id);
            window.location.href = chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?movieId=${winner.kpId}`);
        });
        if (rerollBtn) rerollBtn.hidden = typeof reroll !== 'function';
        rerollBtn.disabled = false;
        actionsBox.hidden = true;
        overlay.querySelector('#rollGestureHint').hidden = true;
        overlay.querySelector('#rollPoolHint').hidden = true;
        goBtn.disabled = true;
        center.disabled = true;
        center.textContent = this._t('spinning');
        this._setRollBusy(true);
        const rollTitle = overlay.querySelector('.roll-title');
        if (rollTitle) rollTitle.textContent = this._t('choosing');
        result.textContent = this._t('choosing');

        const flickLaunch = this._wheelCanvas?.consumeFlickLaunch?.() || null;
        const fromPending = Boolean(this._wheelCanvas?.isPending || wheel.classList.contains('roll-wheel--pending'));
        const fromMotion = Boolean(fromPending || flickLaunch);
        const direction = flickLaunch ? flickLaunch.direction : 1;
        const flickSpeed = flickLaunch ? Math.abs(flickLaunch.velocity) : 0;
        this._wheelCanvas?.stopPending();
        const startAngle = this._wheelCanvas ? this._wheelCanvas.angleDeg : 0;
        wheel.classList.remove('roll-wheel--pending');
        this._renderRollCandidates(wheel, candidates, weights);
        this._wheelCanvas?.beginSpin();
        this._openModal('rollAnimOverlay');

        const sectors = typeof buildWheelSectors === 'function'
            ? buildWheelSectors(candidates, weights)
            : candidates.map((item, index) => ({
                index,
                item,
                weight: 1,
                startDeg: (index * 360) / candidates.length,
                endDeg: ((index + 1) * 360) / candidates.length,
                spanDeg: 360 / candidates.length,
                midDeg: ((index + 0.5) * 360) / candidates.length
            }));
        const spinPlan = typeof buildPhysicsSpinPlan === 'function'
            ? buildPhysicsSpinPlan({
                sectors,
                pegs: this._wheelCanvas?.pegs,
                winnerIdx,
                startAngle,
                durationSeconds: this.rollDurationSeconds,
                direction,
                fromMotion,
                fromPending,
                flickSpeed
            })
            : null;
        const endAngle = spinPlan
            ? spinPlan.finalAngle
            : (typeof computeSpinTargetAngle === 'function'
                ? computeSpinTargetAngle(sectors, winnerIdx, startAngle, this.rollDurationSeconds)
                : startAngle + Math.max(4, Math.round(this.rollDurationSeconds * 1.15)) * 360
                    + ((360 - (winnerIdx + 0.15 + Math.random() * 0.7) * (360 / candidates.length)) % 360 - startAngle + 360) % 360);

        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const duration = reducedMotion ? 0 : this.rollDurationSeconds * 1000;
        const animationId = ++this._rollAnimationId;
        const startTime = performance.now();
        let lastFrameTime = startTime;
        const totalDelta = endAngle - startAngle;
        if (duration > 0) this._rollAudio.startSpin(duration);
        else this._rollAudio.stop();

        const step = (now) => {
            if (animationId !== this._rollAnimationId) return;
            const progress = duration ? Math.min((now - startTime) / duration, 1) : 1;
            const dtSec = Math.max(0.001, (now - lastFrameTime) / 1000);
            lastFrameTime = now;
            let currentAngle;
            let currentSpeed;
            if (spinPlan && !reducedMotion) {
                const state = spinPlan.sample(progress);
                currentAngle = state.angle;
                currentSpeed = state.velocity;
            } else {
                const sample = typeof sampleSpinCurve === 'function'
                    ? sampleSpinCurve(progress, { fromPending: fromMotion, durationSeconds: this.rollDurationSeconds })
                    : { eased: 1 - Math.pow(1 - progress, 2.5), normalizedSpeed: Math.pow(1 - progress, 1.5) };
                const windup = !reducedMotion && typeof computeAnticipationOffset === 'function'
                    ? computeAnticipationOffset(progress, { fromPending: fromMotion, durationSeconds: this.rollDurationSeconds })
                    : 0;
                currentAngle = startAngle + totalDelta * sample.eased + windup;
                currentSpeed = duration ? (totalDelta / (duration / 1000)) * sample.normalizedSpeed * 2.6 : 0;
            }

            if (this._wheelCanvas) {
                this._wheelCanvas.setAngle(currentAngle, dtSec, currentSpeed);
            } else {
                wheel.style.transform = `rotate(${currentAngle}deg)`;
            }

            if (progress < 1) {
                requestAnimationFrame(step);
            } else {
                this._wheelCanvas?.setWinner(winnerIdx, { instant: Boolean(reducedMotion) });
                this._rollAudio.finish();
                this._setRollBusy(false);
                const winner = candidates[winnerIdx];
                this._renderRollWinner(result, winner);
                const hint = overlay.querySelector('#rollPoolHint');
                hint.textContent = i18n.get('random.pool.watch_removes');
                hint.hidden = !poolRemovalHint;
                overlay.querySelector('.roll-title').textContent = this._t('picked');
                goBtn.textContent = typeof actionLabel === 'function'
                    ? actionLabel(winner)
                    : this._t('watch_title', { title: winner.title });
                actionsBox.hidden = false;
                goBtn.disabled = false;
                center.textContent = this._t('done');
                if (typeof reroll === 'function') {
                    this._wheelCanvas?.setInteractive(true);
                }
                goBtn.onclick = async () => {
                    if (animationId !== this._rollAnimationId || this.rollAnimRunning || this._disposed) return;
                    this._rollAudio.stop();
                    goBtn.disabled = true;
                    rerollBtn.disabled = true;
                    this._setRollBusy(true);
                    try {
                        await finishWinner(winner, overlay);
                    } finally {
                        if (animationId === this._rollAnimationId && !this._disposed) {
                            this._setRollBusy(false);
                            goBtn.disabled = false;
                            rerollBtn.disabled = false;
                        }
                    }
                };
            }
        };
        requestAnimationFrame(step);
    }

    _renderRollCandidates(wheel, candidates, weights = null) {
        if (this._wheelCanvas) {
            this._wheelCanvas.setCandidates(candidates, weights);
            return;
        }
        // Fallback metadata when running in non-canvas unit tests.
        if (wheel) wheel.dataset.candidateCount = String(Array.isArray(candidates) ? candidates.length : 0);
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    new RandomManager();
});
