/**
 * Utility functions for the Movie Rating Extension
 */
class Utils {
    /** Select a Russian noun form: singular, paucal, or plural. */
    static selectRussianPlural(count, forms) {
        const value = Math.abs(Number(count));
        const mod10 = value % 10;
        const mod100 = value % 100;
        if (mod10 === 1 && mod100 !== 11) return forms[0];
        if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1];
        return forms[2];
    }

    /**
     * Check whether cached movie metadata is sufficient for the detail views.
     * Budget and box-office fields are intentionally excluded: they are
     * legitimately unavailable for many films.
     * @param {Object|null|undefined} movie - Cached movie metadata
     * @returns {boolean} True when description, genres, and persons are present
     */
    static hasDetailedMovieInfo(movie) {
        return Boolean(movie) &&
            Boolean(movie.description?.trim()) &&
            Array.isArray(movie.genres) && movie.genres.length > 0 &&
            Array.isArray(movie.persons) && movie.persons.length > 0;
    }

    /**
     * Safely extract a trimmed genre name from string, number, or object ({name: '...'}, {genre: '...'}).
     * @param {string|Object|number} genre - Genre candidate
     * @returns {string} Clean trimmed genre string
     */
    static extractGenreName(genre) {
        if (!genre && genre !== 0) return '';
        if (typeof genre === 'string') return genre.trim();
        if (typeof genre === 'object') {
            const name = genre.name || genre.genre || '';
            return typeof name === 'string' ? name.trim() : (name ? String(name).trim() : '');
        }
        return String(genre).trim();
    }

    /**
     * Safely normalize an array of genres into an array of non-empty strings.
     * @param {Array<string|Object|number>} genres - Array of genres
     * @returns {Array<string>} Clean array of genre strings
     */
    static normalizeGenres(genres) {
        if (!Array.isArray(genres)) return [];
        return genres
            .map(g => Utils.extractGenreName(g))
            .filter(Boolean);
    }

    /**
     * Safely format genres for display.
     * @param {Array<string|Object|number>} genres - Array of genres
     * @param {number} [limit] - Optional max items
     * @returns {string} Comma-separated genre string
     */
    static formatGenres(genres, limit) {
        const normalized = Utils.normalizeGenres(genres);
        const sliced = typeof limit === 'number' ? normalized.slice(0, limit) : normalized;
        return sliced.join(', ');
    }

    /**
     * Safely extract a trimmed country name from string or object ({name: '...'}, {country: '...'}).
     * @param {string|Object} country - Country candidate
     * @returns {string} Clean trimmed country string
     */
    static extractCountryName(country) {
        if (!country) return '';
        if (typeof country === 'string') return country.trim();
        if (typeof country === 'object') {
            const name = country.name || country.country || '';
            return typeof name === 'string' ? name.trim() : (name ? String(name).trim() : '');
        }
        return String(country).trim();
    }

    /**
     * Safely normalize an array of countries into an array of non-empty strings.
     * @param {Array<string|Object>} countries - Array of countries
     * @returns {Array<string>} Clean array of country strings
     */
    static normalizeCountries(countries) {
        if (!Array.isArray(countries)) return [];
        return countries
            .map(c => Utils.extractCountryName(c))
            .filter(Boolean);
    }

    /**
     * Safely format countries for display.
     * @param {Array<string|Object>} countries - Array of countries
     * @param {number} [limit] - Optional max items
     * @returns {string} Comma-separated country string
     */
    static formatCountries(countries, limit) {
        const normalized = Utils.normalizeCountries(countries);
        const sliced = typeof limit === 'number' ? normalized.slice(0, limit) : normalized;
        return sliced.join(', ');
    }

    /**
     * Safely extract a pure numeric Kinopoisk ID from various object shapes
     * (Kinopoisk API docs, Firestore bookmarks, local cache objects, ratings).
     * Handles and sanitizes composite Firestore doc IDs (e.g. "userId_12345").
     * @param {Object|number|string} item - Movie object, DTO, or ID candidate
     * @returns {number|null} Clean numeric Kinopoisk ID, or null if invalid
     */
    static extractKinopoiskId(item) {
        if (item === null || item === undefined) return null;

        // Direct number
        if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
            return item;
        }

        // Direct string
        if (typeof item === 'string') {
            const trimmed = item.trim();
            if (/^\d+$/.test(trimmed)) {
                const parsed = parseInt(trimmed, 10);
                return parsed > 0 ? parsed : null;
            }
            if (trimmed.includes('_')) {
                const parts = trimmed.split('_');
                const lastPart = parts[parts.length - 1];
                if (/^\d+$/.test(lastPart)) {
                    const parsed = parseInt(lastPart, 10);
                    return parsed > 0 ? parsed : null;
                }
            }
            return null;
        }

        if (typeof item !== 'object') return null;

        // 1. Direct kinopoiskId field (highest priority)
        const kpId = item.kinopoiskId || item.kpId;
        if (typeof kpId === 'number' && Number.isInteger(kpId) && kpId > 0) {
            return kpId;
        }
        if (typeof kpId === 'string' && /^\d+$/.test(kpId.trim())) {
            const parsed = parseInt(kpId.trim(), 10);
            if (parsed > 0) return parsed;
        }

        // 2. movieId field (used by FavoriteService, RatingService, Watchlist)
        const movieId = item.movieId;
        if (typeof movieId === 'number' && Number.isInteger(movieId) && movieId > 0) {
            return movieId;
        }
        if (typeof movieId === 'string' && /^\d+$/.test(movieId.trim())) {
            const parsed = parseInt(movieId.trim(), 10);
            if (parsed > 0) return parsed;
        }

        // 3. Nested movie object (e.g. item.movie)
        if (item.movie && typeof item.movie === 'object') {
            const nestedId = Utils.extractKinopoiskId(item.movie);
            if (nestedId) return nestedId;
        }

        // 4. item.id (only if pure numeric integer or numeric string without composite separator)
        const rawId = item.id;
        if (typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0) {
            return rawId;
        }
        if (typeof rawId === 'string') {
            const trimmedId = rawId.trim();
            if (/^\d+$/.test(trimmedId)) {
                const parsed = parseInt(trimmedId, 10);
                if (parsed > 0) return parsed;
            }
            // If composite ID like "${userId}_${movieId}", extract trailing numeric ID as fallback
            if (trimmedId.includes('_')) {
                const parts = trimmedId.split('_');
                const lastPart = parts[parts.length - 1];
                if (/^\d+$/.test(lastPart)) {
                    const parsed = parseInt(lastPart, 10);
                    if (parsed > 0) return parsed;
                }
            }
        }

        return null;
    }

    /**
     * Escape HTML to prevent XSS attacks (generic string escaping primitive)
     * @param {string|number|boolean} text - Primitive to escape
     * @returns {string} - Escaped text
     */
    /**
     * Page-local cache entry `{ timestamp, data }` in localStorage, dropped once older
     * than `maxAgeMs`. Storage failures and damaged entries read as a miss.
     * @param {string} key
     * @param {number} maxAgeMs
     * @returns {*|null}
     */
    static readTtlCache(key, maxAgeMs) {
        try {
            const json = localStorage.getItem(key);
            if (!json) return null;
            const entry = JSON.parse(json);
            if (!entry || Date.now() - entry.timestamp > maxAgeMs) {
                localStorage.removeItem(key);
                return null;
            }
            return entry.data;
        } catch {
            return null;
        }
    }

    /**
     * Writes a `readTtlCache` entry; keeps per-prefix localStorage keys bounded
     * so unbounded per-movie caches (e.g. `kp_trailer_cache_*`) cannot exhaust
     * Chrome's 5 MB synchronous localStorage quota.
     */
    static writeTtlCache(key, data, { maxEntriesPerPrefix = 60 } = {}) {
        try {
            const payload = JSON.stringify({ timestamp: Date.now(), data });
            localStorage.setItem(key, payload);
            const prefixMatch = String(key || '').match(/^([a-z0-9_:-]+_)(?:\d+|[^_:-]+)$/i);
            if (prefixMatch && maxEntriesPerPrefix > 0 && localStorage.length > maxEntriesPerPrefix) {
                const prefix = prefixMatch[1];
                const matching = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (!k || !k.startsWith(prefix)) continue;
                    let ts = 0;
                    try { ts = Number(JSON.parse(localStorage.getItem(k))?.timestamp) || 0; } catch { ts = 0; }
                    matching.push({ key: k, ts });
                }
                if (matching.length > maxEntriesPerPrefix) {
                    matching.sort((a, b) => a.ts - b.ts);
                    const overflow = matching.length - maxEntriesPerPrefix;
                    for (let i = 0; i < overflow; i++) {
                        if (matching[i].key !== key) localStorage.removeItem(matching[i].key);
                    }
                }
            }
        } catch (error) {
            console.warn('[Cache] write skipped:', key, error?.message || error);
        }
    }

    /**
     * Short count for votes and other large numbers in the page language:
     * "1,2 тыс.", "582 тыс.", "1,1 млн" (ru) or "1.2K" (en). The one format for
     * every page, so the same film shows the same count everywhere.
     * @param {number} num
     * @param {string} [locale] defaults to the current i18n locale
     * @returns {string}
     */
    static formatCompactNumber(num, locale = globalThis.i18n?.currentLocale) {
        const value = Number(num);
        if (!Number.isFinite(value)) return '';
        const lang = locale === 'en' ? 'en' : 'ru';
        try {
            return new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
        } catch {
            return String(value);
        }
    }

    static escapeHtml(text) {
        if (text === null || text === undefined) return '';
        // String replacement in every environment: the textContent/innerHTML trick
        // leaves quotes unescaped, which broke out of attribute values.
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    /**
     * Normalize a rating comment/review across string and legacy structured object schemas.
     * Contract:
     * - string -> trimmed string
     * - { text: "hello" } -> "hello"
     * - { comment: "hello" } -> "hello"
     * - null / undefined -> ""
     * - unknown object / other -> "" (Never stringify unknown objects into "[object Object]")
     * @param {*} value - Raw comment value from rating DTO
     * @returns {string} Clean normalized comment string
     */
    static normalizeRatingComment(value) {
        if (value === null || value === undefined) return '';
        if (typeof value === 'string') return value.trim();
        if (typeof value === 'object') {
            if (typeof value.text === 'string') return value.text.trim();
            if (typeof value.comment === 'string') return value.comment.trim();
            return '';
        }
        if (typeof value === 'number' || typeof value === 'boolean') {
            return String(value).trim();
        }
        return '';
    }

    /**
     * Normalize the optional long rating review without accepting structured data.
     * @param {*} value - Raw review value from Firestore or a form
     * @returns {string} Normalized review text
     */
    static normalizeRatingReview(value) {
        if (value === null || value === undefined) return '';
        if (typeof value !== 'string') return '';

        const config = typeof globalThis !== 'undefined' ? globalThis.RatingConfig : null;
        const normalized = config?.normalizeLineBreaks
            ? config.normalizeLineBreaks(value).trim()
            : value.replace(/\r\n?/g, '\n').trim();
        return normalized;
    }

    /**
     * Truncate text to specified length
     * @param {string} text - Text to truncate
     * @param {number} maxLength - Maximum length
     * @returns {string} - Truncated text
     */
    static truncateText(text, maxLength = 100) {
        if (!text || text.length <= maxLength) return text;
        return text.substring(0, maxLength).trim() + '...';
    }

    /**
     * Clean up movie title (remove file paths, extensions)
     * @param {string} title - Title to clean
     * @returns {string} - Cleaned title
     */
    static cleanTitle(title) {
        if (!title) return '';
        
        // Remove file path (forward and backward slashes)
        let clean = title.split(/[/\\]/).pop();
        
        // Remove common video extensions
        clean = clean.replace(/\.(mkv|mp4|avi|mov|wmv|flv|webm|m4v)$/i, '');
        
        // If it looked like a filename (contains dots or underscores instead of spaces), replace them
        // But be careful not to break "Dr. Strange" or "Mr. Robot"
        // Heuristic: if no spaces are present, but dots/underscores are
        if (!clean.includes(' ') && (clean.includes('.') || clean.includes('_'))) {
            clean = clean.replace(/[._]/g, ' ');
        }
        
        return clean;
    }

    /**
     * Deep clone an object
     * @param {Object} obj - Object to clone
     * @returns {Object} - Cloned object
     */
    static deepClone(obj) {
        if (obj === null || typeof obj !== 'object') return obj;
        if (obj instanceof Date) return new Date(obj.getTime());
        if (obj instanceof Array) return obj.map(item => Utils.deepClone(item));
        if (typeof obj === 'object') {
            const clonedObj = {};
            for (const key in obj) {
                if (Object.prototype.hasOwnProperty.call(obj, key)) {
                    clonedObj[key] = Utils.deepClone(obj[key]);
                }
            }
            return clonedObj;
        }
    }

    /**
     * Validate email address
     * @param {string} email - Email to validate
     * @returns {boolean} - True if valid
     */
    static isValidEmail(email) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return emailRegex.test(email);
    }

    /**
     * Show toast notification
     * @param {string} message - Message to show
     * @param {string} type - Type: success, error, warning, info
     * @param {number} duration - Duration in milliseconds
     */
    /**
     * Show a neutral toast. `options.actionLabel` + `options.onAction` add an inline
     * action button (for example «Отменить»); the toast then stays a little longer.
     */
    static showToast(message, type = 'info', duration = 3000, options = {}) {
        // Remove existing toasts
        const existingToasts = document.querySelectorAll('.utils-toast');
        existingToasts.forEach(toast => toast.remove());

        const toast = document.createElement('div');
        toast.className = `utils-toast utils-toast-${type} motion-toast`;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');

        const text = document.createElement('span');
        text.className = 'utils-toast__text';
        text.textContent = message;
        toast.appendChild(text);

        let timer = null;
        const dismiss = () => {
            clearTimeout(timer);
            if (!toast.isConnected) return;
            if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
                toast.remove();
                return;
            }
            toast.classList.add('is-leaving');
            const leaveMs = parseFloat(getComputedStyle(toast).getPropertyValue('--motion-duration-fast')) || 120;
            setTimeout(() => toast.remove(), leaveMs);
        };

        const hasAction = Boolean(options?.actionLabel && typeof options.onAction === 'function');
        if (hasAction) {
            const action = document.createElement('button');
            action.type = 'button';
            action.className = 'utils-toast__action';
            action.textContent = options.actionLabel;
            action.addEventListener('click', () => {
                dismiss();
                try { options.onAction(); } catch (error) { console.error('Toast action failed:', error); }
            });
            toast.appendChild(action);
        }

        document.body.appendChild(toast);
        timer = setTimeout(dismiss, hasAction ? Math.max(duration, 5000) : duration);
        return { dismiss };
    }

    /**
     * Get display name based on user profile settings
     * @param {Object} profile - User profile object
     * @param {Object} fallbackUser - Fallback user object (from Firebase Auth)
     * @returns {string} - Display name
     */
    static getDisplayName(profile, fallbackUser = null) {
        if (!profile && !fallbackUser) {
            return 'Unknown User';
        }

        const displayNameFormat = profile?.displayNameFormat || 'fullname';
        
        if (displayNameFormat === 'username' && profile?.username) {
            return profile.username;
        } else {
            const firstName = profile?.firstName || '';
            const lastName = profile?.lastName || '';
            const fullName = [firstName, lastName].filter(Boolean).join(' ');
            
            if (fullName) {
                return fullName;
            } else {
                return profile?.displayName || fallbackUser?.displayName || fallbackUser?.email || 'Unknown User';
            }
        }
    }

    /**
     * Enforce Left-Click only (LKM) on interactive elements within a given root element.
     * Prevents middle/right-click from triggering custom UI event handlers, 
     * but preserves the native context menu.
     * @param {HTMLElement|Document} rootEl Element or document to attach the interceptor to
     */
    static enforceLeftClickOnly(rootEl) {
        if (!rootEl || rootEl._leftClickEnforcerInstalled) return;
        rootEl._leftClickEnforcerInstalled = true;

        const enforcer = (e) => {
            if (e.target.closest('a')) return;

            if ('button' in e && e.button !== 0) {
                e.stopPropagation();
                // middle-click (button === 1) намеренно НЕ блокируем —
                // браузер должен открыть ссылку в новой вкладке
            }
        };

        rootEl.addEventListener('mousedown', enforcer, true);
        rootEl.addEventListener('mouseup', enforcer, true);
        rootEl.addEventListener('click', enforcer, true);
    }

    /**
     * Открыть страницу фильма
     * @param {string|number} movieId - ID фильма
     * @param {boolean} newTab - Открыть в новой вкладке (default: false)
     * @param {Object} options - Optional route metadata, including tmdbId
     */
    static openMoviePage(movieId, newTab = false, options = {}) {
        const tmdbQuery = options.tmdbId ? `&tmdbId=${encodeURIComponent(options.tmdbId)}` : '';
        const typeQuery = options.mediaType ? `&mediaType=${encodeURIComponent(options.mediaType)}` : '';
        const sourceQuery = options.source ? `&source=${encodeURIComponent(options.source)}` : '';
        const titleQuery = options.title ? `&title=${encodeURIComponent(options.title)}` : '';
        const yearQuery = options.year ? `&year=${encodeURIComponent(options.year)}` : '';
        const url = chrome.runtime.getURL(
            `src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(movieId)}${tmdbQuery}${typeQuery}${sourceQuery}${titleQuery}${yearQuery}`
        );
        if (newTab) {
            const targetWindow = options.targetWindow;
            if (targetWindow && !targetWindow.closed) {
                targetWindow.location.href = url;
            } else {
                window.open(url, '_blank');
            }
        } else {
            window.location.href = url;
        }
    }

    /**
     * Open an immediate internal loading route for a TMDB-only Home card.
     * The Kinopoisk HTML lookup is performed by the details page after the
     * navigation, so the user always gets instant visual feedback.
     */
    static openMovieResolutionPage(info, newTab = false, targetWindow = null) {
        const params = new URLSearchParams({
            resolveTmdbId: String(info.tmdbId || ''),
            source: 'home-tmdb-only',
            title: String(info.title || ''),
            originalTitle: String(info.alternativeName || ''),
            year: String(info.year || ''),
            ...(info.searchTitle ? { searchTitle: String(info.searchTitle) } : {}),
            mediaType: String(info.mediaType || 'movie')
        });
        const url = chrome.runtime.getURL(
            `src/pages/movie-details/movie-details.html?${params.toString()}`
        );
        if (newTab) {
            if (targetWindow && !targetWindow.closed) targetWindow.location.href = url;
            else window.open(url, '_blank');
        } else {
            window.location.href = url;
        }
    }

    /**
     * Навесить обработчики кликов на контейнер с карточками фильмов
     * Поддерживает ЛКМ (переход) и СКМ/auxclick (новая вкладка)
     * @param {HTMLElement} container - Контейнер с карточками
     */
    static bindMovieCardNavigation(container, options = {}) {
        if (!container || container._movieNavBound) return;
        container._movieNavBound = true;

        /**
         * Extract card metadata from the click target.
         */
        function _extractCardInfo(e) {
            const target = e.target.closest('[data-action="view-details"]') || e.target.closest('.featured-card');
            if (!target) return null;

            const cardEl = target.closest('.movie-card-component, .featured-card') || target;
            const movieId = target.getAttribute('data-movie-id') || cardEl.getAttribute('data-movie-id') || '';
            const titleEl = cardEl.querySelector('.mc-title, .featured-title, .card-title');
            const title = target.getAttribute('data-movie-title') || cardEl.getAttribute('data-movie-title')
                || titleEl?.textContent?.trim() || target.getAttribute('title') || target.getAttribute('alt') || 'Unknown';
            const alternativeName = target.getAttribute('data-movie-original-title')
                || cardEl.getAttribute('data-movie-original-title') || '';
            const searchTitle = target.getAttribute('data-movie-search-title')
                || cardEl.getAttribute('data-movie-search-title') || '';
            const year = target.getAttribute('data-movie-year') || cardEl.getAttribute('data-movie-year') || '';
            const tmdbId = target.getAttribute('data-tmdb-id') || cardEl.getAttribute('data-tmdb-id') || '';
            const mediaType = target.getAttribute('data-media-type') || cardEl.getAttribute('data-media-type') || 'movie';
            const isTmdbOnly = target.getAttribute('data-is-tmdb-only') === 'true'
                || cardEl.getAttribute('data-is-tmdb-only') === 'true';
            const hasValidId = movieId && movieId !== 'null' && movieId !== 'undefined' && movieId !== '';

            return { target, cardEl, movieId: hasValidId ? movieId : null, tmdbId, title, alternativeName, searchTitle, year, mediaType, isTmdbOnly };
        }

        async function _resolveAndOpen(info, newTab = false, targetWindow = null) {
            if (info.movieId) {
                const routeOptions = info.isTmdbOnly ? {
                    tmdbId: info.tmdbId,
                    mediaType: info.mediaType,
                    source: 'home-tmdb-only',
                    title: info.title,
                    year: info.year
                } : {};
                if (targetWindow) routeOptions.targetWindow = targetWindow;
                Utils.openMoviePage(info.movieId, newTab, routeOptions);
                return;
            }
            if (info.isTmdbOnly) {
                Utils.openMovieResolutionPage(info, newTab, targetWindow);
                return;
            }
            if (typeof options.resolveMovie !== 'function') return;

            console.log('[MovieCardNavigation] Resolving TMDB-only card through Kinopoisk HTML:', {
                tmdbId: info.tmdbId,
                title: info.title,
                year: info.year,
                mediaType: info.mediaType
            });

            const resolved = await options.resolveMovie(info);
            const resolvedId = resolved?.kinopoiskId || resolved?.movieId || resolved;
            if (!resolvedId) {
                if (targetWindow && !targetWindow.closed) targetWindow.close();
                if (typeof options.onResolveFailure === 'function') {
                    options.onResolveFailure(info);
                }
                return;
            }

            info.cardEl.setAttribute('data-movie-id', String(resolvedId));
            info.target.setAttribute('data-movie-id', String(resolvedId));
            info.target.setAttribute('href', chrome.runtime.getURL(
                `src/pages/movie-details/movie-details.html?movieId=${encodeURIComponent(resolvedId)}${info.tmdbId ? `&tmdbId=${encodeURIComponent(info.tmdbId)}` : ''}`
            ));
            console.log('[MovieCardNavigation] TMDB-only card resolved:', {
                tmdbId: info.tmdbId,
                title: info.title,
                kinopoiskId: resolvedId
            });
            Utils.openMoviePage(resolvedId, newTab, {
                tmdbId: info.tmdbId,
                mediaType: info.mediaType,
                source: 'home-tmdb-only',
                title: info.title,
                year: info.year,
                targetWindow
            });
        }

        function _openInNewTab(info) {
            // Reserve the tab during the trusted user gesture. The actual
            // destination is known only after the asynchronous HTML lookup.
            const targetWindow = window.open('about:blank', '_blank');
            _resolveAndOpen(info, true, targetWindow).catch(error => {
                if (targetWindow && !targetWindow.closed) targetWindow.close();
                console.warn('[MovieCardNavigation] TMDB-only new-tab resolution failed:', error);
            });
        }

        // Left-click handler
        container.addEventListener('click', (e) => {
            if (e.button !== 0) return;
            if (e.target.closest('.mc-menu-btn') || e.target.closest('.mc-menu-dropdown')) return;

            const info = _extractCardInfo(e);
            if (!info || (!info.movieId && !info.isTmdbOnly && typeof options.resolveMovie !== 'function')) return;

            e.preventDefault();

            // Ctrl/Cmd/Shift+click opens a new tab, as for ordinary links.
            if (e.ctrlKey || e.metaKey || e.shiftKey) {
                _openInNewTab(info);
                return;
            }

            console.log('[MovieCardNavigation] Card clicked (LKM):', {
                title: info.title,
                movieId: info.movieId,
                href: info.target.getAttribute('href')
            });

            _resolveAndOpen(info, false).catch(error => {
                console.warn('[MovieCardNavigation] TMDB-only card resolution failed:', error);
            });
        });

        // Middle-click handler
        container.addEventListener('auxclick', (e) => {
            if (e.button !== 1) return;
            if (e.target.closest('.mc-menu-btn') || e.target.closest('.mc-menu-dropdown')) return;

            const info = _extractCardInfo(e);
            if (!info || (!info.movieId && !info.isTmdbOnly && typeof options.resolveMovie !== 'function')) return;

            e.preventDefault();

            // Reserve the tab during the trusted user gesture. The actual
            // destination is known only after the asynchronous HTML lookup.
            const targetWindow = window.open('about:blank', '_blank');

            console.log('[MovieCardNavigation] Card clicked (Middle-Click):', {
                title: info.title,
                movieId: info.movieId,
                href: info.target.getAttribute('href')
            });

            _resolveAndOpen(info, true, targetWindow).catch(error => {
                if (targetWindow && !targetWindow.closed) targetWindow.close();
                console.warn('[MovieCardNavigation] TMDB-only middle-click resolution failed:', error);
            });
        });

    }

    /**
     * Extract a YouTube video ID and optional start time from a public URL.
     *
     * The parser intentionally accepts only known YouTube hosts and URL shapes;
     * arbitrary URLs containing the word "youtube" must remain ordinary links.
     * @param {string} value - Raw or HTML-escaped URL
     * @returns {{id: string, startSeconds: number}|null}
     */
    static extractYouTubeVideoInfo(value) {
        if (typeof value !== 'string' || !value.trim()) return null;

        const normalized = value
            .replace(/&amp;/gi, '&')
            .replace(/&quot;/gi, '"')
            .trim()
            .replace(/[),.;!?]+$/, '');

        let url;
        try {
            url = new URL(normalized);
        } catch {
            return null;
        }

        const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
        const allowedHosts = new Set(['youtube.com', 'm.youtube.com', 'youtu.be', 'youtube-nocookie.com']);
        if (!allowedHosts.has(hostname)) return null;

        const pathParts = url.pathname.split('/').filter(Boolean);
        let id = '';

        if (hostname === 'youtu.be') {
            id = pathParts[0] || '';
        } else if (pathParts[0] === 'watch') {
            id = url.searchParams.get('v') || '';
        } else if (['embed', 'live', 'shorts', 'v', 'e'].includes(pathParts[0])) {
            id = pathParts[1] || '';
        }

        if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;

        const timeValue = url.searchParams.get('start') || url.searchParams.get('t') || '';
        let startSeconds = 0;
        if (/^\d+$/.test(timeValue)) {
            startSeconds = Number.parseInt(timeValue, 10);
        } else {
            const timeMatch = timeValue.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
            if (timeMatch && timeMatch[0]) {
                startSeconds = (Number.parseInt(timeMatch[1] || '0', 10) * 3600)
                    + (Number.parseInt(timeMatch[2] || '0', 10) * 60)
                    + Number.parseInt(timeMatch[3] || '0', 10);
            }
        }

        return {
            id,
            startSeconds: Number.isSafeInteger(startSeconds) && startSeconds > 0 ? startSeconds : 0
        };
    }

    /**
     * Преобразует ссылки в тексте в кликабельные HTML-теги <a>
     * @param {string} text - Исходный текст (уже экранированный HTML)
     * @returns {string} - Текст с кликабельными ссылками
     */
    static linkify(text) {
        if (!text) return '';
        // Регулярное выражение для поиска URL (http, https)
        const urlRegex = /(https?:\/\/[^\s<]+)/g;
        return text.replace(urlRegex, (rawUrl) => {
            // Callers pass escaped text, but DOM-based escaping keeps quotes; never let them close href.
            const url = rawUrl.replace(/"/g, '&quot;');
            const youtubeInfo = Utils.extractYouTubeVideoInfo(url);
            const youtubeClass = youtubeInfo ? ' chat-link--youtube' : '';
            const youtubeDataAttrs = youtubeInfo
                ? ` data-youtube-id="${Utils.escapeHtml(youtubeInfo.id)}"${youtubeInfo.startSeconds ? ` data-youtube-start="${youtubeInfo.startSeconds}"` : ''}`
                : '';

            return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="chat-link${youtubeClass}"${youtubeDataAttrs} style="color: #667eea; text-decoration: underline;">${url}</a>`;
        });
    }

    /**
     * Парсинг спойлеров в тексте (Discord-style ||текст||)
     * @param {string} text - Текст с тегами спойлера
     * @returns {string} - HTML со спойлерами
     */
    static parseSpoilers(text) {
        if (!text) return '';
        return text.replace(/\|\|(.*?)\|\|/g, (match, p1) => {
            return `<span class="spoiler-text" title="Click to show spoiler">${p1}</span>`;
        });
    }

    /**
     * Навесить делегирование раскрытия спойлеров на контейнер
     * @param {HTMLElement|Document} container
     */
    static bindSpoilerReveal(container) {
        if (!container || container._spoilerBound) return;
        container._spoilerBound = true;
        container.addEventListener('click', (e) => {
            const spoiler = e.target.closest('.spoiler-text');
            if (spoiler && !spoiler.classList.contains('revealed')) {
                spoiler.classList.add('revealed');
            }
        });
    }

    /**
     * Обработчик ошибки загрузки постера — подставляет fallback
     * @param {HTMLImageElement} img - Элемент изображения
     * @param {string} fallback - Путь к fallback изображению
     */
    static TMDB_IMAGE_PROXY_URL = 'https://us-central1-movielistdb-13208.cloudfunctions.net/tmdbImageProxy';
    static TMDB_DIRECT_BLOCK_KEY = 'tmdb_img_direct_blocked_until';
    static TMDB_DIRECT_BLOCK_TTL_MS = 30 * 60 * 1000;
    static TMDB_DIRECT_FAILURE_THRESHOLD = 2;
    static _tmdbDirectFailures = 0;
    static _tmdbDirectBlockedUntil = 0;

    /**
     * Normalize ephemeral per-client Yandex CDN hosts (`*.svc.cdn.yandex.net`)
     * to the permanent Kinopoisk image origin (`avatars.mds.yandex.net`).
     * @param {string} url
     * @returns {string}
     */
    static normalizeYandexCdnUrl(url) {
        if (typeof url !== 'string' || !url) return url || '';
        return url.replace(
            /^https?:\/\/[a-z0-9-]+\.svc\.cdn\.yandex\.net(\/get-kinopoisk-image\/)/i,
            'https://avatars.mds.yandex.net$1'
        );
    }

    /**
     * Convert a `https://image.tmdb.org/t/p/<size>/<file>` URL to the fallback
     * `tmdbImageProxy` Cloud Function URL. Maps `original` to `w1280`.
     * @param {string} url
     * @returns {string}
     */
    static toTmdbImageProxyUrl(url) {
        if (typeof url !== 'string' || !url) return '';
        const match = /^https?:\/\/image\.tmdb\.org\/t\/p\/(w92|w154|w185|w300|w342|w500|w780|w1280|original)\/([A-Za-z0-9_-]{4,128}\.(?:jpg|jpeg|png|webp))(?:[?#].*)?$/i.exec(url.trim());
        if (!match) return '';
        const rawSize = match[1].toLowerCase();
        const size = rawSize === 'original' ? 'w1280' : rawSize;
        const file = match[2];
        const base = (typeof globalThis !== 'undefined' && globalThis.TMDB_CONFIG?.TMDB_IMAGE_PROXY_URL)
            || Utils.TMDB_IMAGE_PROXY_URL;
        return `${base}?path=${encodeURIComponent(`/${size}/${file}`)}`;
    }

    /**
     * Whether direct `image.tmdb.org` loads are currently marked blocked in this session.
     * @returns {boolean}
     */
    static isTmdbImageDirectBlocked() {
        const now = Date.now();
        if (Utils._tmdbDirectBlockedUntil > now) return true;
        if (Utils._tmdbDirectBlockedUntil > 0 && Utils._tmdbDirectBlockedUntil <= now) {
            Utils._tmdbDirectBlockedUntil = 0;
        }
        try {
            if (typeof sessionStorage !== 'undefined') {
                const stored = Number(sessionStorage.getItem(Utils.TMDB_DIRECT_BLOCK_KEY) || 0);
                if (Number.isFinite(stored) && stored > now) {
                    Utils._tmdbDirectBlockedUntil = stored;
                    return true;
                }
            }
        } catch { /* ignore storage restrictions */ }
        return false;
    }

    /**
     * Record a direct `image.tmdb.org` load failure; after 2 failures while online,
     * switch subsequent TMDB image renders to the fallback proxy for 30 minutes.
     */
    static noteTmdbImageDirectFailure() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        Utils._tmdbDirectFailures += 1;
        if (Utils._tmdbDirectFailures >= Utils.TMDB_DIRECT_FAILURE_THRESHOLD) {
            const until = Date.now() + Utils.TMDB_DIRECT_BLOCK_TTL_MS;
            Utils._tmdbDirectBlockedUntil = until;
            try {
                if (typeof sessionStorage !== 'undefined') {
                    sessionStorage.setItem(Utils.TMDB_DIRECT_BLOCK_KEY, String(until));
                }
            } catch { /* ignore */ }
        }
    }

    /** Reset direct TMDB failure tracking after any direct `image.tmdb.org` image succeeds. */
    static noteTmdbImageDirectSuccess() {
        Utils._tmdbDirectFailures = 0;
        Utils._tmdbDirectBlockedUntil = 0;
        try {
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.removeItem(Utils.TMDB_DIRECT_BLOCK_KEY);
            }
        } catch { /* ignore */ }
    }

    /**
     * Resolve an image URL for rendering: keeps direct `image.tmdb.org` URLs when
     * direct access works, or routes through `tmdbImageProxy` once direct access
     * is detected as blocked in this session.
     * @param {string} url
     * @returns {string}
     */
    static resolveTmdbImageUrl(url) {
        if (typeof url !== 'string' || !url) return url || '';
        const normalized = Utils.normalizeYandexCdnUrl(url);
        if (Utils.isTmdbImageDirectBlocked() && normalized.includes('image.tmdb.org/t/p/')) {
            return Utils.toTmdbImageProxyUrl(normalized) || normalized;
        }
        return normalized;
    }

    /**
     * Attempt automatic single-hop recovery for a failed `<img>`:
     *  1) Ephemeral `*.svc.cdn.yandex.net` -> `avatars.mds.yandex.net`
     *  2) Explicit `data-fallback-src` (e.g. Kinopoisk poster/backdrop) — zero proxy cost
     *  3) Direct `image.tmdb.org` -> `tmdbImageProxy` fallback
     * @param {HTMLImageElement} img
     * @returns {boolean} True if a recovery src was assigned (error should not hide the image yet)
     */
    static tryRecoverImageError(img) {
        if (!img || img.tagName !== 'IMG') return false;
        const src = String(img.currentSrc || img.getAttribute?.('src') || img.src || '');
        if (!src || src.startsWith('data:') || src.startsWith('blob:') || src.startsWith('chrome-extension:')) {
            return false;
        }

        if (/^https?:\/\/[a-z0-9-]+\.svc\.cdn\.yandex\.net\/get-kinopoisk-image\//i.test(src)
            && !img.dataset?.yandexNormalized) {
            const permanent = Utils.normalizeYandexCdnUrl(src);
            if (permanent && permanent !== src) {
                if (img.dataset) img.dataset.yandexNormalized = '1';
                img.src = permanent;
                return true;
            }
        }

        const isDirectTmdb = /^https?:\/\/image\.tmdb\.org\/t\/p\//i.test(src);
        if (isDirectTmdb) {
            Utils.noteTmdbImageDirectFailure();
        }

        const fallbackSrc = img.dataset?.fallbackSrc;
        if (fallbackSrc && !img.dataset?.fallbackSrcTried && fallbackSrc !== src) {
            img.dataset.fallbackSrcTried = '1';
            img.src = Utils.resolveTmdbImageUrl(fallbackSrc);
            return true;
        }

        if (isDirectTmdb && !img.dataset?.tmdbProxied) {
            const proxyUrl = Utils.toTmdbImageProxyUrl(src);
            if (proxyUrl) {
                if (img.dataset) img.dataset.tmdbProxied = '1';
                img.src = proxyUrl;
                return true;
            }
        }

        return false;
    }

    /**
     * Обработчик ошибки загрузки постера
     * @param {HTMLImageElement} img - Элемент изображения
     * @param {string} fallback - Путь к fallback изображению
     */
    static handlePosterError(img, fallback = '/src/shared/assets/icons/app/icon128-black.png') {
        if (!img) return;
        if (Utils.tryRecoverImageError(img)) return;
        img.onerror = null; // предотвращаем бесконечную рекурсию
        img.src = fallback;
    }

    /**
     * Shows a film's frame as the page's atmosphere (.page-atmosphere in components.css).
     * The picture is blurred, so the smallest TMDB frame is enough. Without a frame the
     * layer is emptied; of several candidates the first that loads is shown.
     * @param {HTMLElement|null} layer
     * @param {string|string[]} [backdropUrl]
     */
    static setPageAtmosphere(layer, backdropUrl = '') {
        if (!layer) return;
        const urls = [backdropUrl].flat().map(item => String(item || '')).filter(item => /^https:\/\//.test(item))
            .map(item => item.replace(/(image\.tmdb\.org\/t\/p\/)(?:w\d+|original)\//, '$1w300/'));
        const url = urls[0] || '';
        if ((layer.dataset.atmosphere || '') === url) return;
        layer.dataset.atmosphere = url;
        const retire = () => layer.querySelectorAll('img:not([data-current])').forEach(old => {
            old.dataset.leaving = 'true';
            setTimeout(() => old.remove(), 600);
        });
        layer.querySelectorAll('img').forEach(old => { delete old.dataset.current; });
        if (!url) {
            retire();
            return;
        }
        const image = layer.ownerDocument.createElement('img');
        image.alt = '';
        image.decoding = 'async';
        image.dataset.current = 'true';
        image.onload = () => {
            if (layer.dataset.atmosphere !== url) return;
            layer.append(image);
            retire();
        };
        image.onerror = () => {
            if (layer.dataset.atmosphere !== url) return;
            if (urls.length > 1) Utils.setPageAtmosphere(layer, urls.slice(1));
            else retire();
        };
        image.src = url;
    }

    /** Reveal decoded images without changing their reserved geometry. Each
     * source change invalidates older decode work, including on reused nodes. */
    static bindImageReveal(root, selector = 'img') {
        if (!root?.querySelectorAll || root._imageRevealBound) return;
        root._imageRevealBound = true;
        const document = root.ownerDocument || root;
        Utils._imageRevealDocuments ||= new WeakMap();
        let coordinator = Utils._imageRevealDocuments.get(document);
        if (!coordinator) {
            coordinator = Utils.createImageRevealCoordinator(document);
            Utils._imageRevealDocuments.set(document, coordinator);
        }
        coordinator.roots.set(root, selector);
        root.querySelectorAll(selector).forEach(coordinator.prepare);
    }

    /** One observer and two capture listeners per document, not per MovieCard.
     * Weak registrations do not retain detached cards or their image closures. */
    static createImageRevealCoordinator(document) {
        const roots = new WeakMap(), images = new WeakMap();
        // Sources already shown once: re-rendered cards display them at once, and
        // fresh markup serializes like the old (owners diff card HTML).
        const revealed = new Set();
        const source = img => img.getAttribute('src');
        const owner = img => {
            for (let node = img.parentNode; node; node = node.parentNode) {
                const selector = roots.get(node);
                if (selector && img.matches(selector)) return node;
            }
        };
        const finish = (img, state) => {
            if (images.get(img) !== state || source(img) !== state.url || !state.root.contains(img)) return;
            if (img.naturalWidth && state.url) revealed.add(state.url);
            img.dataset.motionImage = 'ready';
        };
        const loaded = img => {
            const state = prepare(img);
            if (!state) return;
            if (!img.naturalWidth) { finish(img, state); return; }
            Promise.resolve().then(() => img.decode?.()).catch(() => {}).then(() => finish(img, state));
        };
        // Fallback artwork stays with each owner's error handler; this only ends the reveal.
        const failed = img => {
            const state = prepare(img);
            if (state) finish(img, state);
        };
        const prepare = img => {
            if (img.tagName !== 'IMG') return;
            const root = owner(img);
            if (!root) return;
            const previous = images.get(img), url = source(img);
            if (previous?.url === url && previous.root === root) return previous;
            const state = { root, url };
            images.set(img, state);
            img.classList.add('motion-image');
            if (revealed.has(url)) {
                img.dataset.motionImage = 'ready';
                return state;
            }
            img.dataset.motionImage = 'pending';
            if (img.complete) {
                if (img.naturalWidth) loaded(img);
                else failed(img);
            }
            return state;
        };
        document.addEventListener('load', event => loaded(event.target), true);
        document.addEventListener('error', event => failed(event.target), true);
        const Observer = document.defaultView?.MutationObserver;
        if (Observer) {
            const observer = new Observer(records => records.forEach(record => {
                if (record.type === 'attributes') prepare(record.target);
                else record.addedNodes.forEach(node => {
                    if (node.nodeType !== 1) return;
                    prepare(node);
                    node.querySelectorAll('img').forEach(prepare);
                });
            }));
            observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
        }
        return { roots, prepare };
    }

    /** Visual entry only: content is available synchronously and never awaited. */
    static revealContent(node) {
        if (!node?.animate) return;
        node._contentEntry?.cancel();
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        const style = getComputedStyle(node);
        node._contentEntry = node.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: parseFloat(style.getPropertyValue('--motion-duration-base')) || 180,
            easing: style.getPropertyValue('--motion-ease-out').trim() || 'ease-out'
        });
    }

    /**
     * Управление состояниями страницы (loader / error / content)
     * @param {Object} els - { loader, errorScreen, errorMessage, contentContainer }
     */
    static createPageStateManager(els) {
        // The entry plays when content replaces a loader, an error or nothing. Fresh data
        // for content already on screen must not fade the page out and in again.
        let contentShown = false;
        // The mascot in the bar (src/shared/mascot/Mascot.js) waits with the page and is upset by its errors.
        const mascot = detail => { if (typeof document !== 'undefined' && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('mascot:signal', { detail })); };
        return {
            showLoader() {
                contentShown = false;
                mascot({ type: 'loading', on: true });
                if (window.errorDialog) window.errorDialog.hide();
                if (els.loader)           els.loader.style.display = 'flex';
                if (els.errorScreen)      els.errorScreen.style.display = 'none';
                if (els.contentContainer) els.contentContainer.style.display = 'none';
            },
            hideLoader() {
                mascot({ type: 'loading', on: false });
                if (els.loader) els.loader.style.display = 'none';
            },
            showContent() {
                mascot({ type: 'loading', on: false });
                if (window.errorDialog) window.errorDialog.hide();
                if (els.loader)           els.loader.style.display = 'none';
                if (els.errorScreen)      els.errorScreen.style.display = 'none';
                if (els.contentContainer) els.contentContainer.style.display = '';
                if (!contentShown) Utils.revealContent(els.contentContainer);
                contentShown = true;
            },
            showError(error, options = {}) {
                contentShown = false;
                mascot({ type: 'loading', on: false });
                mascot({ type: 'error' });
                if (els.loader)           els.loader.style.display = 'none';
                if (els.contentContainer) els.contentContainer.style.display = 'none';
                if (window.errorDialog?.show) {
                    window.errorDialog.show(error, {
                        ...options,
                        onRetry: options.onRetry || els.onRetry,
                        onBack: options.onBack || els.onBack
                    });
                    if (els.errorScreen) els.errorScreen.style.display = 'none';
                    return;
                }
                if (els.errorScreen)      els.errorScreen.style.display = 'flex';
                if (els.errorMessage)     els.errorMessage.textContent = error || 'Unknown error';
            }
        };
    }

    /**
     * Универсальный делегат для табов и меню
     * @param {HTMLElement} rootEl - Корень для делегации (обычно document)
     */
    static bindTabsAndMenus(rootEl) {
        const setMenuOpen = (menu, isOpen) => {
            menu.classList.toggle('active', isOpen);
            menu.inert = !isOpen;
            const button = menu.previousElementSibling;
            if (button?.classList.contains('mc-menu-btn')) button.setAttribute('aria-expanded', String(isOpen));
        };

        // click (not mousedown) so keyboard Enter/Space activates tabs and menus too.
        rootEl.addEventListener('click', (e) => {
            // Табы
            const tabBtn = e.target.closest('.tab-btn');
            if (tabBtn) {
                const tabName = tabBtn.dataset.tab;
                const container = tabBtn.closest('.tabs-container') || document;
                
                container.querySelectorAll('.tab-btn').forEach(b => {
                    const isActive = b === tabBtn;
                    b.classList.toggle('active', isActive);
                    if (b.getAttribute('role') === 'tab') {
                        b.setAttribute('aria-selected', String(isActive));
                        b.tabIndex = isActive ? 0 : -1;
                    }
                });
                
                container.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
                const pane = container.querySelector(`#tab-${tabName}`);
                if (pane) pane.classList.add('active');
                return;
            }

            // Меню (Dropdowns)
            const menuBtn = e.target.closest('.mc-menu-btn');
            if (menuBtn) {
                e.stopPropagation();
                const menu = menuBtn.nextElementSibling;
                if (menu?.classList.contains('mc-menu-dropdown')) {
                    document.querySelectorAll('.mc-menu-dropdown.active').forEach(m => {
                        if (m !== menu) setMenuOpen(m, false);
                    });
                    setMenuOpen(menu, !menu.classList.contains('active'));
                }
                return;
            }

            // Закрытие меню при клике вне
            if (!e.target.closest('.mc-menu-dropdown')) {
                rootEl.querySelectorAll('.mc-menu-dropdown.active').forEach(m => setMenuOpen(m, false));
            }
        });

        rootEl.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                rootEl.querySelectorAll('.mc-menu-dropdown.active').forEach(m => {
                    const returnFocus = m.contains(document.activeElement);
                    setMenuOpen(m, false);
                    const button = m.previousElementSibling;
                    if (returnFocus && button?.classList.contains('mc-menu-btn')) button.focus();
                });
            }
        });
    }

    /**
     * Синхронизация состояния кнопок действий (Favorite / Watchlist)
     * @param {HTMLElement} btn - Элемент кнопки
     * @param {boolean} isActive - Активно ли состояние
     * @param {Object} labels - { active: '...', inactive: '...' }
     * @param {Object} icons - { active: '...', inactive: '...' }
     */
    static toggleActionButton(btn, isActive, labels = {}, icons = {}) {
        if (!btn) return;
        
        btn.classList.toggle('active', isActive);
        btn.setAttribute('data-active', isActive);
        
        const textEl = btn.querySelector('.mc-menu-item-text') || btn;
        if (labels.active && labels.inactive) {
            textEl.textContent = isActive ? labels.active : labels.inactive;
        }

        const iconEl = btn.querySelector('svg, i');
        if (iconEl && icons.active && icons.inactive) {
            iconEl.outerHTML = isActive ? icons.active : icons.inactive;
        }
    }
}

// Automatically apply the global interceptor to the document IF we are in an extension page
if (typeof document !== 'undefined' && typeof window !== 'undefined' && window.location.protocol === 'chrome-extension:') {
    Utils.enforceLeftClickOnly(document);
    document.addEventListener('load', (event) => {
        const target = event?.target;
        if (target?.tagName === 'IMG') {
            const src = target.currentSrc || target.getAttribute?.('src') || '';
            if (src.includes('image.tmdb.org/t/p/')) {
                Utils.noteTmdbImageDirectSuccess();
            }
        }
    }, true);
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Utils;
} else {
    window.Utils = Utils;
}
