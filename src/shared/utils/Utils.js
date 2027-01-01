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

    /** How films kept from TMDB spell a genre that has another name in `genres` of locales.js. */
    static GENRE_SPELLINGS = {
        'боевик и приключения': 'action', 'нф и фэнтези': 'sci_fi', 'война и политика': 'war',
        'реалити-шоу': 'reality', 'телевизионный фильм': 'tv_movie'
    };

    /**
     * A genre's name in the language of the interface; one that is not in the table stays as it is.
     * Only for showing: films are kept and compared by Kinopoisk's own names.
     * @param {string|Object|number} genre
     * @returns {string}
     */
    static genreName(genre) {
        const name = Utils.extractGenreName(genre);
        const i18n = globalThis.i18n;
        if (!name || !i18n?.locales?.ru?.genres) return name;
        Utils.genreKeys ||= new Map([
            ...Object.values(i18n.locales).flatMap(({ genres }) => Object.entries(genres).map(([key, label]) => [label.toLowerCase(), key])),
            ...Object.entries(Utils.GENRE_SPELLINGS)
        ]);
        const key = Utils.genreKeys.get(name.toLowerCase());
        return key ? i18n.get(`genres.${key}`) : name;
    }

    /** The names of a film's genres in the language of the interface, each once. */
    static genreNames(genres) {
        return [...new Set(Utils.normalizeGenres(genres).map(Utils.genreName))];
    }

    /**
     * The same names in one line.
     * @param {Array<string|Object|number>} genres - Array of genres
     * @param {number} [limit] - Optional max items
     * @returns {string} Comma-separated genre string
     */
    static formatGenres(genres, limit) {
        return Utils.genreNames(genres).slice(0, limit).join(', ');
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

    /** A number formatter of the interface's language, one for every set of options: making it takes longer than a hundred uses. */
    static numberFormat(options, locale = globalThis.i18n?.currentLocale) {
        const language = locale === 'en' ? 'en' : 'ru';
        const key = JSON.stringify([language, options]);
        return (Utils.numberFormats ||= {})[key] ||= new Intl.NumberFormat(language, options);
    }

    /**
     * Short count for votes and other large numbers in the page language:
     * "1,2 тыс.", "582 тыс.", "1,1 млн" (ru) or "1.2K" (en). The one format for
     * every page, so the same film shows the same count everywhere.
     * @param {number} num
     * @param {string} [locale] defaults to the current i18n locale
     * @returns {string}
     */
    static formatCompactNumber(num, locale) {
        const value = Number(num);
        return Number.isFinite(value) ? Utils.numberFormat({ notation: 'compact', maximumFractionDigits: 1 }, locale).format(value) : '';
    }

    /**
     * A fraction the way the interface's language writes it: «8,4», “8.4”.
     * @param {number} value
     * @param {{ least?: number, most?: number }} [digits] - fraction digits; `least: 0` writes «8» instead of «8,0»
     */
    static formatDecimal(value, { least = 1, most = 1 } = {}) {
        return Utils.numberFormat({ minimumFractionDigits: least, maximumFractionDigits: most }).format(value);
    }

    /**
     * A sum of money: «$714 123 456», or «$714,1 млн» with `short`; '' for a missing one.
     * @param {number|{ value: number, currency?: string }} sum - dollars unless it names a currency
     */
    static formatMoney(sum, { short = false } = {}) {
        const amount = Number(sum?.value ?? sum);
        if (!(amount > 0)) return '';
        const sign = { USD: '$', RUB: '₽', EUR: '€' }[sum.currency || 'USD'] || sum.currency;
        const text = short ? Utils.formatCompactNumber(amount) : Utils.numberFormat({ maximumFractionDigits: 0 }).format(amount);
        return sign === '₽' ? `${text} ₽` : `${sign}${text}`;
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

    /** A picture's address from somebody's record: from the web or inline, otherwise empty. */
    static safeImageUrl(value) {
        const url = typeof value === 'string' ? value.trim() : '';
        return /^(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp);base64,)/i.test(url) ? url : '';
    }

    /**
     * A person's photo or, without one, the first letter of the name that stands beside it.
     * A photo that does not load gives way to the letter by itself.
     */
    static avatarHtml(name, photo, className, attributes = '') {
        const url = Utils.escapeHtml(Utils.safeImageUrl(photo));
        const letter = Utils.escapeHtml([...String(name || '').trim()][0]?.toLocaleUpperCase() || '?');
        return url
            ? `<img class="${className}" src="${url}" alt="" data-letter="${letter}" referrerpolicy="no-referrer" decoding="async"${attributes}>`
            : `<span class="${className} avatar-letter" aria-hidden="true">${letter}</span>`;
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
        return text.substring(0, maxLength).trim() + '…';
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
     * Shows a short message at the bottom of the window. One that only confirms gives way to the
     * next; an error and one with a button stay for their time, three at most. A toast waits while
     * the pointer or the focus is on it, and while the tab is hidden.
     * @param {string} message
     * @param {string} type - success, error, warning, info
     * @param {number} duration - in milliseconds; a long text or a button makes it longer
     * @param {{ actionLabel?: string, onAction?: Function }} options - its button, for example «Отменить»
     * @returns {{ dismiss: Function }}
     */
    static showToast(message, type = 'info', duration = 3000, { actionLabel, onAction } = {}) {
        const hasAction = Boolean(actionLabel && onAction);
        const toast = document.createElement('div');
        toast.className = `utils-toast utils-toast-${type} motion-toast`;
        toast.dataset.stays = String(hasAction || type === 'error');
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');

        const text = document.createElement('span');
        text.className = 'utils-toast__text';
        text.textContent = message;
        toast.appendChild(text);

        let timer = null;
        let focusedBefore = null;
        const remove = () => {
            if (toast.isConnected) toast.parentNode.remove();
            if (!stack.childElementCount) stack.remove();
        };
        const dismiss = () => {
            clearTimeout(timer);
            if (!toast.isConnected) return;
            if (toast.contains(document.activeElement)) focusedBefore?.focus({ preventScroll: true });
            if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
                remove();
                return;
            }
            toast.classList.add('is-leaving');
            setTimeout(remove, parseFloat(getComputedStyle(toast).getPropertyValue('--motion-duration-fast')) || 120);
        };
        const stay = () => { timer = setTimeout(leave, Math.max(duration, hasAction ? 6000 : 0, 1200 + 60 * String(message).length)); };
        const leave = () => {
            if (document.hidden) document.addEventListener('visibilitychange', stay, { once: true });
            else if (toast.isConnected && stack.matches(':hover, :focus-within')) timer = setTimeout(leave, 1000);
            else dismiss();
        };

        if (hasAction) {
            const action = document.createElement('button');
            action.type = 'button';
            action.className = 'utils-toast__action';
            action.textContent = actionLabel;
            action.addEventListener('focus', event => { focusedBefore = event.relatedTarget; });
            action.addEventListener('click', () => {
                dismiss();
                try { onAction(); } catch (error) { console.error('Toast action failed:', error); }
            });
            toast.appendChild(action);
        }

        // An open dialog keeps the rest of the page out of reach. Shown anew, the stack is above
        // whatever has opened since: a dialog, a video in full screen.
        const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
        const stack = document.querySelector('.toast-stack') || document.createElement('div');
        stack.className = 'toast-stack';
        stack.setAttribute('popover', 'manual');
        if (stack.parentNode !== host) host.append(stack);
        stack.togglePopover?.(false);
        stack.togglePopover?.(true);

        const last = stack.lastElementChild?.firstElementChild;
        const givesWay = last && (last.dataset.stays === 'false' || last.classList.contains('is-leaving'));
        const row = givesWay ? last.parentNode : stack.appendChild(document.createElement('div'));
        row.replaceChildren(toast);
        if (stack.childElementCount > 3) stack.firstElementChild.remove();
        stay();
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

    /** A list under a field closes by itself: a press or the focus elsewhere, or Esc. */
    static closeOnLeave(container, close) {
        // A picture opened from the list lies over the page, and so does a toast: that is not leaving.
        const outside = target => target instanceof Element && !container.contains(target)
            && !target.closest('#shared-image-lightbox-overlay, .toast-stack');
        document.addEventListener('pointerdown', event => { if (outside(event.target)) close(); });
        container.addEventListener('focusout', event => { if (outside(event.relatedTarget)) close(); });
        container.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
    }

    /**
     * Runs the action of a button. Meanwhile the button shows the spinner of `.btn--pending` and takes no second
     * press; afterwards the keyboard finds it under the focus again.
     */
    static async whilePending(button, work) {
        if (button.disabled) return undefined;
        const hadFocus = document.activeElement === button;
        button.disabled = true;
        button.classList.add('btn--pending');
        button.setAttribute('aria-busy', 'true');
        try {
            return await work();
        } finally {
            button.disabled = false;
            button.classList.remove('btn--pending');
            button.removeAttribute('aria-busy');
            if (hadFocus && document.activeElement === document.body) button.focus({ preventScroll: true });
        }
    }

    /**
     * Takes a window or a notice made for one opening off the page. For the code, the keyboard and a screen reader it is
     * gone at once; its node leaves when the closing motion (components.css) has ended, right away where there is none.
     */
    static removeAfterExit(node) {
        node.hidden = true;
        for (const child of node.children) child.inert = true;
        // The next window may already be open, and an ID belongs to that one.
        for (const element of node.querySelectorAll('[id]:not(svg [id])')) element.removeAttribute('id');
        const motion = node.getAnimations?.() ?? [];
        if (motion.length) Promise.allSettled(motion.map(animation => animation.finished)).then(() => node.remove());
        else node.remove();
    }

    /**
     * The address of a film's page. A film known only from TMDB opens by its TMDB number: the page
     * finds it on Kinopoisk and asks which film is meant when several fit. Empty without a number.
     * @param {{movieId?: number|string, tmdbId?: number|string, isTmdbOnly?: boolean, title?: string,
     *   alternativeName?: string, searchTitle?: string, year?: number|string, mediaType?: string}} film
     * @returns {string}
     */
    static filmUrl({ movieId, tmdbId, isTmdbOnly, title, alternativeName, searchTitle, year, mediaType = 'movie' }) {
        const isKnown = Number(movieId) > 0;
        if (!isKnown && !tmdbId) return '';
        const params = new URLSearchParams(isKnown ? { movieId } : { resolveTmdbId: tmdbId });
        if (!isKnown || isTmdbOnly) {
            const film = {
                tmdbId: isKnown ? tmdbId : '', source: 'home-tmdb-only',
                title, originalTitle: alternativeName, searchTitle, year, mediaType
            };
            for (const [name, value] of Object.entries(film)) if (value) params.set(name, value);
        }
        return chrome.runtime.getURL(`src/pages/movie-details/movie-details.html?${params}`);
    }

    /**
     * The names of a film for the language of the interface: `title` to show and `other` for the line under it, '' where
     * there is none. Takes a film, its card, a bookmark or a credit. English takes a name in Latin letters: an original
     * one can be Japanese. A film known only from TMDB came with its title in the language of the interface.
     * @param {Object|null} film
     * @returns {{title: string, other: string}}
     */
    static filmTitles(film) {
        const names = (...fields) => fields.map(field => film?.[field]).filter(name => typeof name === 'string' && name.trim());
        const local = names('movieTitleRu', 'movieTitle', 'name', 'nameRu', 'title');
        const original = names('alternativeName', 'movieTitleOriginal', 'originalTitle', 'originalName');
        const english = names('enName', 'nameEn', 'englishTitle');
        const isEnglish = globalThis.i18n?.currentLocale === 'en';
        // «1917» and «300» can be read in both.
        const isReadable = isEnglish ? name => !/[^\P{L}\p{Script=Latin}]/u.test(name) : name => /\p{Script=Cyrillic}/u.test(name);
        const own = isEnglish && !film?.isTmdbOnly ? [...english, ...original, ...local] : local;
        const title = own.find(isReadable) || local[0] || original[0] || english[0] || '';
        const others = isEnglish ? [...local, ...original, ...english] : [...original, ...english, ...local];
        return { title, other: others.find(name => name !== title) || '' };
    }

    /** The address of a person's profile, empty without their ID. */
    static profileUrl(userId) {
        return userId ? chrome.runtime.getURL(`src/pages/profile/profile.html?userId=${encodeURIComponent(userId)}`) : '';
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
        const match = /^https?:\/\/image\.tmdb\.org\/t\/p\/(w92|w154|w185|w300|w342|w500|w780|w1280|h632|original)\/([A-Za-z0-9_-]{4,128}\.(?:jpg|jpeg|png|webp))(?:[?#].*)?$/i.exec(url.trim());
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

    /** Widths the picture hosts keep ready: any TMDB picture, and Kinopoisk's 2:3 posters. */
    static TMDB_PICTURE_WIDTHS = [92, 154, 185, 342, 500, 780, 1280];
    static KINOPOISK_POSTER_WIDTHS = [60, 120, 180, 300, 400, 600];

    /**
     * A film picture's address for a place `width` CSS pixels wide, ready for an `<img>`.
     * Saved addresses name the picture at 600 px or untouched (up to 2 MB), while a card is
     * about 200 px wide. Never asks for more than the address names.
     * @param {string} url
     * @param {number} width
     * @returns {string}
     */
    static pictureAt(url, width) {
        const needed = width * Math.min(globalThis.devicePixelRatio || 1, 2) * 0.9;
        const fit = (widths, named) => widths.find(one => one >= needed && one < named);
        const sized = Utils.normalizeYandexCdnUrl(url)
            .replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)(?:w(\d+)|original)(?=\/)/, (address, base, named) => {
                const size = fit(Utils.TMDB_PICTURE_WIDTHS, Number(named) || Infinity);
                return size ? `${base}w${size}` : address;
            })
            .replace(/^(https:\/\/avatars\.mds\.yandex\.net\/get-kinopoisk-image\/.+\/)(?:orig|x1000|1000x1500|(300|400|600)x(?:450|600|900))$/, (address, base, named) => {
                const size = fit(Utils.KINOPOISK_POSTER_WIDTHS, Number(named) || Infinity);
                return size ? `${base}${size}x${size * 1.5}` : address;
            });
        return Utils.resolveTmdbImageUrl(sized);
    }

    /**
     * Attempt automatic single-hop recovery for a failed `<img>`:
     *  1) Ephemeral `*.svc.cdn.yandex.net` -> `avatars.mds.yandex.net`
     *  2) Explicit `data-fallback-src` (e.g. Kinopoisk poster/backdrop) — zero proxy cost
     *  3) Direct `image.tmdb.org` -> `tmdbImageProxy` fallback
     * `data-full`, the address a zoom opens, goes too: it names the picture that failed.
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

        if (img.dataset) delete img.dataset.full;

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

        // The mark names the picture: a viewer shows one after another in the same element.
        if (isDirectTmdb && img.dataset?.tmdbProxied !== src) {
            const proxyUrl = Utils.toTmdbImageProxyUrl(src);
            if (proxyUrl) {
                if (img.dataset) img.dataset.tmdbProxied = src;
                img.src = proxyUrl;
                return true;
            }
        }

        return false;
    }

    /** Stands in for a poster a film does not have or that does not load. */
    static NO_POSTER = '/src/shared/assets/icons/app/no-poster.svg';

    /** Posters that did not load on this page: a redrawn list does not ask for them again. */
    static brokenPosters = new Set();

    /**
     * The small poster beside a film's name, `width` CSS pixels wide. The class (or the frame
     * around it) gives the size. One that does not load gives way to the stand-in by itself.
     */
    static posterHtml(poster, width, className = '') {
        const url = Utils.pictureAt(Utils.safeImageUrl(poster), width);
        const source = !url || Utils.brokenPosters.has(url) ? Utils.NO_POSTER : url;
        return `<img${className ? ` class="${className}"` : ''} src="${Utils.escapeHtml(source)}" alt="" data-poster loading="lazy" decoding="async" draggable="false">`;
    }

    /** A poster did not load: its other address if there is one, otherwise the stand-in. */
    static handlePosterError(img, fallback = Utils.NO_POSTER) {
        if (!img || img.getAttribute?.('src') === fallback || Utils.tryRecoverImageError(img)) return;
        Utils.brokenPosters.add(img.getAttribute?.('src'));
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

    /**
     * «Back» and a reload open the page where it was left. Extension pages are not kept in the
     * back/forward cache and their lists come late, so the browser's own scroll restoration stops
     * short: the history entry holds the scroll position and what `describe` returns (how much of
     * a list was open, a filter saved nowhere else).
     * @param {() => Object} [describe]
     * @returns {Object} what this entry holds; {} on a fresh visit
     */
    static keepPlace(describe = () => ({})) {
        window.history.scrollRestoration = 'manual';
        Utils.savePlace = () => window.history.replaceState(
            { ...window.history.state, place: { ...describe(), y: Math.round(window.scrollY) } }, '');
        window.addEventListener('scrollend', Utils.savePlace, { passive: true });
        // A link leaves the page right after a click; a filter changes because of it.
        document.addEventListener('click', () => {
            Utils.savePlace();
            setTimeout(Utils.savePlace);
        }, true);
        return Utils.returnToPlace();
    }

    /** «Back» holds the page at a place down its list: the rows above it are all needed at once. */
    static get isReturning() {
        return Utils.placeHold?.signal.aborted === false;
    }

    /**
     * Holds the page at the place of the current history entry while it fills.
     * A page that moves between its entries (`popstate`) calls it itself.
     * @returns {Object} what the entry holds
     */
    static returnToPlace() {
        Utils.placeHold?.abort();
        const left = window.history.state?.place || {};
        if (left.y) Utils.holdPlace(() => left.y);
        else if (window.scrollY) window.scrollTo(0, 0);
        return left;
    }

    /**
     * Keeps the page scrolled to a place while the page fills; the user's own input ends it.
     * @param {() => number} place - read again each time the page changes its height
     */
    static holdPlace(place) {
        Utils.placeHold?.abort();
        const hold = Utils.placeHold = new AbortController();
        const scroll = () => window.scrollTo({ top: place(), behavior: 'instant' });
        let quiet = 0;
        const growth = new ResizeObserver(() => {
            const missing = place() - (document.documentElement.scrollHeight - window.innerHeight);
            // Within half a screen the same cards are in view already; the rest may come seconds later.
            if (missing < window.innerHeight / 2) scroll();
            clearTimeout(quiet);
            // Nothing more comes: done, or the list is shorter than it was and is shown at its end.
            quiet = setTimeout(missing > 0 ? scroll : () => hold.abort(), 1500);
        });
        growth.observe(document.body);
        for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
            window.addEventListener(type, () => hold.abort(), { capture: true, passive: true, signal: hold.signal });
        }
        hold.signal.addEventListener('abort', () => {
            growth.disconnect();
            clearTimeout(quiet);
        });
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
     * The text key for a failed sign-in or registration. Null when nothing has to be said: the person closed
     * the Google window themselves.
     * @param {Error} error - from Firebase, the Google window or the read of the profile
     * @param {string} [fallback]
     */
    static signInErrorKey(error, fallback = 'popup.auth.login_error') {
        const message = String(error?.message || '');
        const code = error?.code || error?.cause?.code || message.match(/auth\/[a-z-]+/)?.[0] || '';
        const known = {
            'auth/invalid-credential': 'invalid_credentials',
            'auth/invalid-login-credentials': 'invalid_credentials',
            'auth/wrong-password': 'invalid_credentials',
            'auth/user-not-found': 'invalid_credentials',
            'auth/invalid-email': 'email_invalid',
            'auth/weak-password': 'password_min_length',
            'auth/network-request-failed': 'network_error',
            'unavailable': 'network_error',
            'auth/too-many-requests': 'service_unavailable',
            'auth/email-already-in-use': 'email_in_use',
            'auth/popup-closed-by-user': null
        };
        if (code in known) return known[code] && `popup.auth.${known[code]}`;
        return fallback;
    }

    /**
     * A line beside a list that was not refreshed or continued: what happened and «Повторить».
     * The page puts it over or under the list and removes it when the list is loaded anew.
     * @param {string} key - the text
     * @param {'danger'|'warning'} [kind] - warning: a saved copy is still shown
     */
    static retryBanner(key, onRetry, kind = 'danger') {
        const banner = document.createElement('div');
        banner.className = `banner banner--${kind} banner--list`;
        banner.setAttribute('role', 'alert');
        banner.innerHTML = `
            <span class="banner__icon" aria-hidden="true">${window.Icons?.WARNING || ''}</span>
            <p class="banner__body" data-i18n="${key}">${Utils.escapeHtml(window.i18n.get(key))}</p>
            <button type="button" class="btn btn-sm" data-retry data-i18n="errors.actions.retry">${Utils.escapeHtml(window.i18n.get('errors.actions.retry'))}</button>`;
        banner.querySelector('button').addEventListener('click', () => {
            banner.remove();
            onRetry();
        });
        return banner;
    }

    /**
     * What stands in the place of the content: the loader, the content itself, or one card
     * that says what failed or asks a guest to sign in (docs/design-system.md, "Component behavior").
     * @param {Object} els
     * @param {HTMLElement} [els.loader]
     * @param {HTMLElement} els.contentContainer
     * @param {HTMLElement[]} [els.extras] - parts that mean nothing without the content (filters, counters)
     * @param {Function} [els.onRetry] - by default the page loads again
     */
    static createPageStateManager({ loader, contentContainer, extras = [], onRetry = () => window.location.reload() }) {
        // The entry plays when content replaces a loader, a card or nothing. Fresh data
        // for content already on screen must not fade the page out and in again.
        let contentShown = false;
        let card = null;
        let cardEvents = null;
        // The mascot (src/shared/mascot/Mascot.js) waits with the page and is upset by its errors.
        const mascot = detail => document.dispatchEvent(new CustomEvent('mascot:signal', { detail }));
        const toggle = (node, on, display = '') => { if (node) node.style.display = on ? display : 'none'; };
        const show = part => {
            cardEvents?.abort();
            card?.remove();
            mascot({ type: 'loading', on: part === 'loader' });
            toggle(loader, part === 'loader', 'flex');
            toggle(contentContainer, part === 'content');
            extras.forEach(node => toggle(node, part !== 'card'));
            if (part !== 'content') contentShown = false;
        };
        const showCard = (kind, icon, words, press) => {
            show('card');
            cardEvents = new AbortController();
            card = document.createElement('div');
            card.className = `${kind}-state`;
            card.innerHTML = `
                <div class="${kind}-state-icon" aria-hidden="true">${window.Icons?.[icon] || ''}</div>
                <h2 class="${kind}-state-title"></h2>
                <p class="${kind}-state-text"></p>
                <button type="button" class="btn btn-primary ${kind}-state-btn"></button>`;
            card.querySelectorAll('h2, p, button').forEach((node, index) => { node.textContent = words[index]; });
            card.querySelector('button').addEventListener('click', press);
            contentContainer.before(card);
        };
        return {
            showLoader() {
                show('loader');
            },
            hideLoader() {
                mascot({ type: 'loading', on: false });
                toggle(loader, false);
            },
            showContent() {
                const entering = !contentShown;
                show('content');
                if (entering) Utils.revealContent(contentContainer);
                contentShown = true;
            },
            /** @param {{ context?: Object }} [options] - what the page was doing, for the error's wording */
            showError(error, { context } = {}) {
                const shown = window.ErrorPresentation.getPresentation(error, { context });
                const press = {
                    async retry() {
                        card.querySelector('button').disabled = true;
                        if (shown.error?.code === 'KINOPOISK_DAILY_LIMIT') await window.kinopoiskQuota?.resetQuotaState?.();
                        onRetry();
                    },
                    back: () => window.history.back(),
                    home: () => window.location.assign(chrome.runtime.getURL('src/pages/home/home.html'))
                }[shown.primary];
                showCard('error', 'WARNING', [shown.title, shown.message, shown.primaryLabel], press);
                card.setAttribute('role', 'alert');
                card.insertAdjacentHTML('beforeend', `
                    <details class="error-state-details">
                        <summary class="disclosure-summary">${Utils.escapeHtml(shown.detailsLabel)}</summary>
                        <pre>${Utils.escapeHtml(shown.technicalDetails)}</pre>
                    </details>`);
                mascot({ type: 'error' });
                if (shown.primary === 'retry') card.querySelector('button').dataset.retry = '';
            },
            /**
             * @param {string} key - the block of texts with `title` and `text`
             * @param {Function} [onSignedIn] - goes on with the page; without it the page listens itself
             * @param {string} [outline] - of `Utils.guestHtml`
             */
            showSignIn(key, onSignedIn = null, outline = undefined) {
                show('card');
                cardEvents = new AbortController();
                contentContainer.insertAdjacentHTML('beforebegin', Utils.guestHtml(key, outline));
                card = contentContainer.previousElementSibling;
                if (onSignedIn) window.addEventListener('authStateChanged', event => {
                    // The window checks the account's approval first and closes only then.
                    if (event.detail?.user && !window.navigation?.authModal) onSignedIn();
                }, { signal: cardEvents.signal });
            }
        };
    }

    /**
     * What a guest sees in place of a page that works for an account: the page's outline, still and
     * fading, behind the invitation. A button with `data-sign-in` opens the sign-in window on that view.
     * @param {string} key - the block of texts with `title` and `text`
     * @param {'cards'|'rows'|'film'|'profile'} [outline]
     */
    static guestHtml(key, outline = 'cards') {
        // A change of the language translates the card with the rest of the page.
        const words = name => `data-i18n="${name}">${Utils.escapeHtml(window.i18n.get(name))}`;
        return `<section class="guest">
            <div class="guest__outline guest__outline--${outline}" aria-hidden="true">${'<i></i>'.repeat(12)}</div>
            <div class="guest__card">
                <h2 class="guest__title" ${words(`${key}.title`)}</h2>
                <p class="guest__text" ${words(`${key}.text`)}</p>
                <div class="guest__actions">
                    <button type="button" class="btn btn-primary" data-sign-in="login" ${words('navbar.sign_in')}</button>
                    <button type="button" class="btn" data-sign-in="register" ${words('navbar.create_account')}</button>
                </div>
            </div>
        </section>`;
    }

    /**
     * A long text cut after its first lines (`--fold-lines`), with a button for the rest. The page calls
     * `Utils.fitFolds()` once the text stands on it.
     * @param {string} html - safe markup
     * @param {boolean} [isOpen]
     */
    static foldHtml(html, isOpen = false) {
        const label = isOpen ? 'app.read_less' : 'app.read_more';
        return `<div class="fold${isOpen ? ' is-open' : ''}">
            <div class="fold__text">${html}</div>
            <button type="button" class="fold__more" aria-expanded="${isOpen}" hidden><span data-i18n="${label}">${window.i18n.get(label)}</span>${window.Icons.CHEVRON_DOWN}</button>
        </div>`;
    }

    /** Cuts the texts of `root` that hide more than two lines: less is not worth a press. */
    static fitFolds(root = document) {
        for (const fold of root.querySelectorAll('.fold')) {
            const text = fold.firstElementChild;
            const style = getComputedStyle(text);
            const lineHeight = parseFloat(style.lineHeight);
            let lines = Number(style.getPropertyValue('--fold-lines'));
            let height = 0;
            // The gap between two paragraphs is no whole line: the cut stands under a line of its own paragraph.
            for (const { offsetTop, offsetHeight } of text.children) {
                if (lines <= 0) break;
                const shown = Math.min(lines, Math.round(offsetHeight / lineHeight));
                height = offsetTop - text.offsetTop + shown * lineHeight;
                lines -= shown;
            }
            const isCut = text.scrollHeight - height > 2.5 * lineHeight;
            fold.style.setProperty('--fold-height', `${height}px`);
            fold.classList.toggle('is-cut', isCut);
            fold.lastElementChild.hidden = !isCut;
        }
    }

    static toggleFold(button) {
        const fold = button.closest('.fold');
        const isOpen = fold.classList.toggle('is-open');
        const label = button.firstElementChild;
        button.setAttribute('aria-expanded', String(isOpen));
        label.dataset.i18n = isOpen ? 'app.read_less' : 'app.read_more';
        label.textContent = window.i18n.get(label.dataset.i18n);
        // Closed from its end, a long text would leave the reader far below it.
        if (!isOpen && fold.getBoundingClientRect().top < 0) fold.scrollIntoView();
    }

    /** The `.tab-btn` tabs inside `rootEl` and the panes they open. */
    static bindTabs(rootEl) {
        // click (not mousedown) so keyboard Enter/Space activates tabs too.
        rootEl.addEventListener('click', (e) => {
            const tabBtn = e.target.closest('.tab-btn');
            if (!tabBtn) return;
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
            container.querySelector(`#tab-${tabBtn.dataset.tab}`)?.classList.add('active');
        });
    }

}

// Automatically apply the global interceptor to the document IF we are in an extension page
if (typeof document !== 'undefined' && typeof window !== 'undefined' && window.location.protocol === 'chrome-extension:') {
    Utils.enforceLeftClickOnly(document);
    // What did not load while the internet was away loads by itself when it is back.
    window.addEventListener('online', () => document.querySelectorAll('[data-retry]').forEach(button => {
        if (button.checkVisibility()) button.click();
    }));
    document.addEventListener('click', ({ target }) => {
        const button = target.closest?.('[data-sign-in], .fold__more');
        if (button?.dataset.signIn) window.navigation?.showAuthModal?.(button.dataset.signIn);
        else if (button) Utils.toggleFold(button);
    });
    window.addEventListener('resize', () => Utils.fitFolds());
    document.addEventListener('error', ({ target }) => {
        if (target.dataset?.letter) target.outerHTML = Utils.avatarHtml(target.dataset.letter, '', target.className);
        else if (target.dataset?.poster !== undefined) Utils.handlePosterError(target);
    }, true);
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
