/**
 * TelemetryService — automatic client diagnostics collector.
 *
 * Captures:
 *  - Image loading failures (<img> capture-phase errors + ImageCacheService fetch failures)
 *  - Video source / player failures (hooked via PlayerMetrics.record)
 *  - API / network failures (hooked via TMDBService / KinopoiskService)
 *  - Uncaught JS runtime errors and unhandled promise rejections
 *
 * Events are deduplicated by fingerprint, batched in memory, and flushed to
 * Firestore collection `clientDiagnostics` with `userId` and optional `movieId`.
 * Only approved authenticated users can create documents (enforced by Firestore rules);
 * only admins can read or delete them in the Admin «Диагностика» section.
 */
(function (global) {
    'use strict';

    const COLLECTION = 'clientDiagnostics';
    const BG_QUEUE_KEY = 'telemetryBgQueueV1';
    const DAY_MS = 86400000;
    const FLUSH_INTERVAL_MS = 30000;
    const FLUSH_AT_EVENTS = 10;
    // The rules check every field of every event and stop at 1000 expressions: a report of four is refused.
    const EVENTS_PER_REPORT = 3;
    const MAX_BUFFERED_EVENTS = 30;
    const MAX_REPORTS_PER_SESSION = 40;
    const MAX_EVENT_COUNT = 1000;
    const MAX_DETAIL_LEN = 240;
    const MAX_STACK_LEN = 400;
    const MAX_TARGET_LEN = 120;
    const MAX_REASON_LEN = 64;
    const MAX_SUBTYPE_LEN = 40;
    const MAX_PAGE_LEN = 48;

    const CATEGORIES = new Set(['image', 'source', 'api', 'runtime']);
    const SECRET_PARAM_RE = /([?&](?:api_key|token|auth|key|access_token|signature|sig|alt)=)[^&#]*/gi;
    const EXT_URL_RE = /chrome-extension:\/\/[a-z]{32}\//gi;
    const VERSION_RE = /^[0-9]{1,4}([.][0-9]{1,6}){1,3}$/;

    const epochDay = (now = Date.now()) => Math.floor(now / DAY_MS);

    function truncate(value, maxLen) {
        if (typeof value !== 'string') return '';
        const clean = value.replace(/\s+/g, ' ').trim();
        return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
    }

    function sanitizeText(value, maxLen) {
        if (typeof value !== 'string') return '';
        const redacted = value
            .replace(SECRET_PARAM_RE, '$1[redacted]')
            .replace(EXT_URL_RE, '');
        return truncate(redacted, maxLen);
    }

    function sanitizeStack(stack) {
        if (typeof stack !== 'string') return '';
        const lines = stack
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean)
            .slice(0, 4)
            .map(line => line.replace(EXT_URL_RE, '').replace(SECRET_PARAM_RE, '$1[redacted]'));
        const joined = lines.join(' | ');
        return joined.length > MAX_STACK_LEN ? joined.slice(0, MAX_STACK_LEN) : joined;
    }

    function parseUrlSafe(rawUrl) {
        if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
        try {
            return new URL(rawUrl, global.location?.href || 'https://localhost');
        } catch {
            return null;
        }
    }

    function extractHost(rawUrl) {
        const parsed = parseUrlSafe(rawUrl);
        if (!parsed) return 'unknown';
        if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') return parsed.protocol.slice(0, -1);
        return truncate(parsed.hostname || 'unknown', MAX_TARGET_LEN) || 'unknown';
    }

    function sanitizeUrlPath(rawUrl) {
        const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
        if (!trimmed) return '';
        if (trimmed.startsWith('/')) {
            return sanitizeText(trimmed.split(/[?#]/, 1)[0], MAX_DETAIL_LEN);
        }
        const parsed = parseUrlSafe(trimmed);
        if (!parsed) return sanitizeText(trimmed, MAX_DETAIL_LEN);
        if (parsed.protocol === 'chrome-extension:' || parsed.protocol === 'moz-extension:') {
            return sanitizeText(parsed.pathname.replace(/^\/+/, ''), MAX_DETAIL_LEN);
        }
        const pathPart = `${parsed.hostname}${parsed.pathname}`;
        return sanitizeText(pathPart, MAX_DETAIL_LEN);
    }

    function parsePositiveInt(value) {
        if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647) {
            return value;
        }
        if (typeof value === 'string' && /^\d{1,10}$/.test(value.trim())) {
            const num = Number(value.trim());
            if (Number.isInteger(num) && num > 0 && num <= 2147483647) return num;
        }
        return null;
    }

    function detectPageSlug(loc = global.location) {
        const pathname = String(loc?.pathname || '');
        const match = pathname.match(/\/([^/]+)\.html$/i);
        const slug = (match ? match[1] : 'unknown').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, MAX_PAGE_LEN);
        return slug || 'unknown';
    }

    function detectMovieIdFromUrl(loc = global.location, pageSlug = null) {
        try {
            const search = String(loc?.search || '');
            if (!search) return null;
            const params = new URLSearchParams(search);
            const slug = pageSlug || detectPageSlug(loc);
            const keys = slug === 'movie-details'
                ? ['movieId', 'kpId', 'id']
                : ['movieId', 'kpId'];
            for (const key of keys) {
                const parsed = parsePositiveInt(params.get(key));
                if (parsed) return parsed;
            }
        } catch {
            // Ignore malformed URLs
        }
        return null;
    }

    function detectMovieIdFromElement(el) {
        if (!el || typeof el.closest !== 'function') return null;
        try {
            const holder = el.closest('[data-movie-id], [data-kp-id], a[href*="movie-details.html"]');
            if (!holder) return null;
            for (const attr of ['data-movie-id', 'data-kp-id']) {
                const parsed = parsePositiveInt(holder.getAttribute?.(attr));
                if (parsed) return parsed;
            }
            const href = holder.getAttribute?.('href');
            if (href && href.includes('movie-details.html')) {
                const parsedUrl = parseUrlSafe(href);
                if (parsedUrl) {
                    const fromHref = detectMovieIdFromUrl(parsedUrl, 'movie-details');
                    if (fromHref) return fromHref;
                }
            }
        } catch {
            // Ignore DOM inspection errors
        }
        return null;
    }

    function detectCurrentMovieId(explicitMovieId, element) {
        const explicit = parsePositiveInt(explicitMovieId);
        if (explicit) return explicit;
        const fromEl = detectMovieIdFromElement(element);
        if (fromEl) return fromEl;
        const fromUrl = detectMovieIdFromUrl();
        if (fromUrl) return fromUrl;
        const fromManager = parsePositiveInt(
            global.movieDetailsManager?.movieId
            ?? global.movieDetailsManager?.currentMovie?.id
            ?? global.movieDetailsManager?.currentMovie?.kpId
        );
        return fromManager || null;
    }

    function inferImageRole(imgEl, rawUrl) {
        const hint = [
            imgEl?.dataset?.role,
            imgEl?.dataset?.imageType,
            imgEl?.className,
            imgEl?.id,
            rawUrl
        ].filter(Boolean).join(' ').toLowerCase();
        if (hint.includes('avatar') || hint.includes('user-photo')) return 'avatar';
        if (hint.includes('banner')) return 'banner';
        if (hint.includes('backdrop') || hint.includes('hero')) return 'backdrop';
        if (hint.includes('production-company') || hint.includes('company-logo') || hint.includes('studio-logo')) return 'company-logo';
        if (hint.includes('title-logo') || hint.includes('movie-logo')) return 'title-logo';
        if (hint.includes('poster') || hint.includes('movie-card')) return 'poster';
        if (hint.includes('actor') || hint.includes('person') || hint.includes('cast')) return 'actor';
        if (hint.includes('news') || hint.includes('article')) return 'news';
        return 'image';
    }

    function extensionVersion() {
        try {
            const version = String(global.chrome?.runtime?.getManifest?.()?.version || '');
            return VERSION_RE.test(version) ? version : '0.0.0';
        } catch {
            return '0.0.0';
        }
    }

    function isIgnoredImageUrl(rawUrl) {
        if (typeof rawUrl !== 'string') return true;
        const trimmed = rawUrl.trim();
        if (!trimmed) return true;
        if (trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('chrome-extension://')) {
            return true;
        }
        return !/^https?:\/\//i.test(trimmed);
    }

    function createCollector(deps = {}) {
        const buffer = new Map();
        let reportsSent = 0;
        let flushTimer = null;
        let flushing = false;
        let started = false;
        let lastFlushErrorAt = 0;

        const getDb = () => deps.db || global.firebaseManager?.db || null;
        const getUserId = () => deps.getUserId?.()
            || global.firebaseManager?.auth?.currentUser?.uid
            || global.firebaseManager?.user?.uid
            || null;
        const getFieldValue = () => deps.serverTimestamp
            || global.firebase?.firestore?.FieldValue?.serverTimestamp
            || null;
        const isOnline = () => (typeof global.navigator?.onLine === 'boolean' ? global.navigator.onLine : true);
        const nowFn = () => (typeof deps.now === 'function' ? deps.now() : Date.now());
        const getVersion = () => deps.version || extensionVersion();
        const getPage = () => deps.page || detectPageSlug();

        function normalizeEvent(raw) {
            if (!raw || typeof raw !== 'object') return null;
            const category = CATEGORIES.has(raw.category) ? raw.category : null;
            if (!category) return null;

            const target = sanitizeText(String(raw.target || 'unknown'), MAX_TARGET_LEN) || 'unknown';
            const reason = sanitizeText(String(raw.reason || 'unknown'), MAX_REASON_LEN) || 'unknown';
            const event = {
                category,
                target,
                reason,
                count: 1
            };

            const status = Number(raw.httpStatus);
            if (Number.isInteger(status) && status >= 100 && status <= 599) {
                event.httpStatus = status;
            }
            const movieId = parsePositiveInt(raw.movieId);
            if (movieId) {
                event.movieId = movieId;
            }
            const subType = sanitizeText(String(raw.subType || ''), MAX_SUBTYPE_LEN);
            if (subType) {
                event.subType = subType;
            }
            const detail = sanitizeText(String(raw.detail || ''), MAX_DETAIL_LEN);
            if (detail) {
                event.detail = detail;
            }
            const stack = sanitizeStack(raw.stack);
            if (stack) {
                event.stack = stack;
            }
            return event;
        }

        function fingerprint(event) {
            return [
                event.category,
                event.target,
                event.reason,
                event.httpStatus || 0,
                event.movieId || 0,
                event.subType || '',
                (event.detail || '').slice(0, 80)
            ].join('|');
        }

        function enqueue(rawEvent) {
            try {
                if (reportsSent >= MAX_REPORTS_PER_SESSION) return false;
                const event = normalizeEvent(rawEvent);
                if (!event) return false;

                const key = fingerprint(event);
                const existing = buffer.get(key);
                if (existing) {
                    existing.count = Math.min(MAX_EVENT_COUNT, existing.count + 1);
                    return true;
                }
                if (buffer.size >= MAX_BUFFERED_EVENTS) {
                    void flush();
                    if (buffer.size >= MAX_BUFFERED_EVENTS) return false;
                }
                buffer.set(key, event);
                if (buffer.size >= FLUSH_AT_EVENTS) {
                    void flush();
                } else {
                    scheduleFlush();
                }
                return true;
            } catch {
                return false;
            }
        }

        function scheduleFlush() {
            if (flushTimer !== null || typeof global.setTimeout !== 'function') return;
            const interval = Number.isFinite(deps.flushIntervalMs) ? deps.flushIntervalMs : FLUSH_INTERVAL_MS;
            flushTimer = global.setTimeout(() => {
                flushTimer = null;
                void flush();
            }, interval);
        }

        async function flush() {
            if (flushing || buffer.size === 0) return 'empty';
            if (reportsSent >= MAX_REPORTS_PER_SESSION) {
                buffer.clear();
                return 'capped';
            }
            const now = nowFn();
            if (lastFlushErrorAt && now - lastFlushErrorAt < 60000) return 'backoff';

            const db = getDb();
            const userId = getUserId();
            const serverTimestamp = getFieldValue();
            if (!db?.collection || typeof userId !== 'string' || !userId || typeof serverTimestamp !== 'function') {
                if (buffer.size > 0) scheduleFlush();
                return 'unavailable';
            }

            flushing = true;
            const sendReport = async (entries) => {
                try {
                    await db.collection(COLLECTION).add({
                        schema: 1,
                        userId,
                        createdAt: serverTimestamp(),
                        day: epochDay(now),
                        ver: getVersion(),
                        page: getPage(),
                        online: isOnline(),
                        events: entries.map(([, item]) => ({ ...item }))
                    });
                    return true;
                } catch (error) {
                    reportsSent -= 1;
                    // A report the rules refused would be refused for ever and hold up the rest; any other waits for its turn.
                    if (error?.code !== 'permission-denied') {
                        for (const [key, item] of entries) {
                            if (!buffer.has(key) && buffer.size < MAX_BUFFERED_EVENTS) buffer.set(key, item);
                        }
                    }
                    console.debug('[TelemetryService] Flush skipped:', error?.code || error?.message || 'error');
                    return false;
                }
            };
            try {
                // All at once: a page that is being closed has no time for one after another.
                const reports = [];
                while (buffer.size > 0 && reportsSent < MAX_REPORTS_PER_SESSION) {
                    const entries = Array.from(buffer.entries()).slice(0, EVENTS_PER_REPORT);
                    for (const [key] of entries) buffer.delete(key);
                    reportsSent += 1;
                    reports.push(sendReport(entries));
                }
                const sent = (await Promise.all(reports)).every(Boolean);
                lastFlushErrorAt = sent ? 0 : nowFn();
                return sent ? 'sent' : 'failed';
            } finally {
                flushing = false;
                if (buffer.size > 0 && reportsSent < MAX_REPORTS_PER_SESSION) scheduleFlush();
            }
        }

        function recordImageError({ url, role = 'image', reason = null, httpStatus = null, movieId = null, element = null } = {}) {
            if (isIgnoredImageUrl(url)) return false;
            const resolvedReason = reason || (isOnline() ? 'load-error' : 'offline');
            return enqueue({
                category: 'image',
                target: extractHost(url),
                reason: resolvedReason,
                httpStatus,
                movieId: detectCurrentMovieId(movieId, element),
                subType: role || inferImageRole(element, url),
                detail: sanitizeUrlPath(url)
            });
        }

        function recordSourceError({ providerId, type = 'resolveFail', reason = 'unknown', httpStatus = null, movieId = null, detail = '' } = {}) {
            const safeProvider = global.PlayerDiagnostics?.safeSourceId?.(providerId)
                || String(providerId || 'unknown').replace(/^parser:/, '')
                || 'unknown';
            return enqueue({
                category: 'source',
                target: safeProvider,
                reason: reason || 'unknown',
                httpStatus,
                movieId: detectCurrentMovieId(movieId, null),
                subType: type,
                detail
            });
        }

        function recordApiError({ provider = 'api', endpoint = '', httpStatus = null, reason = 'http', message = '', movieId = null } = {}) {
            const detail = [sanitizeUrlPath(endpoint), sanitizeText(message, 120)].filter(Boolean).join(' — ');
            return enqueue({
                category: 'api',
                target: provider || 'api',
                reason: reason || (httpStatus ? 'http' : 'network'),
                httpStatus,
                movieId: detectCurrentMovieId(movieId, null),
                detail
            });
        }

        function recordRuntimeError({ message = '', stack = '', filename = '', subType = 'error', movieId = null } = {}) {
            const target = sanitizeUrlPath(filename) || getPage();
            return enqueue({
                category: 'runtime',
                target,
                reason: subType === 'unhandledrejection' ? 'unhandled-rejection' : 'uncaught-error',
                movieId: detectCurrentMovieId(movieId, null),
                subType,
                detail: message || 'Unknown runtime error',
                stack
            });
        }

        function handleCaptureError(event) {
            try {
                const target = event?.target;
                if (target && target !== global && target.tagName === 'IMG') {
                    const src = target.currentSrc || target.getAttribute?.('src') || target.src || '';
                    if (isIgnoredImageUrl(src)) return;
                    if (deps.enableImageRecovery !== false && global.Utils?.tryRecoverImageError?.(target)) {
                        event.stopImmediatePropagation?.();
                        return;
                    }
                    recordImageError({
                        url: src,
                        role: inferImageRole(target, src),
                        element: target
                    });
                    return;
                }
                if (event && typeof event.message === 'string' && event.message) {
                    // Ignore generic cross-origin script errors with no useful info
                    if (event.message === 'Script error.' && !event.filename) return;
                    // Not a failure: Chrome delivers the remaining sizes in the next frame.
                    if (/^ResizeObserver loop /.test(event.message)) return;
                    recordRuntimeError({
                        message: event.message,
                        stack: event.error?.stack || '',
                        filename: event.filename || '',
                        subType: 'error'
                    });
                }
            } catch {
                // Never throw from telemetry listeners
            }
        }

        function handleUnhandledRejection(event) {
            try {
                const reason = event?.reason;
                if (reason?.name === 'AbortError') return;
                const message = typeof reason === 'string'
                    ? reason
                    : (reason?.message || String(reason || 'Unhandled promise rejection'));
                recordRuntimeError({
                    message,
                    stack: reason?.stack || '',
                    subType: 'unhandledrejection'
                });
            } catch {
                // Never throw from telemetry listeners
            }
        }

        function handleVisibilityOrHide() {
            if (global.document?.visibilityState === 'hidden' || buffer.size > 0) {
                void flush();
            }
        }

        async function drainBackgroundQueue() {
            const storage = deps.storage || global.chrome?.storage?.local;
            if (!storage?.get || !storage?.remove) return 0;
            const runDrain = async () => {
                const stored = await storage.get(BG_QUEUE_KEY);
                const items = Array.isArray(stored?.[BG_QUEUE_KEY]) ? stored[BG_QUEUE_KEY] : [];
                if (items.length === 0) return 0;
                await storage.remove(BG_QUEUE_KEY);
                let added = 0;
                for (const item of items.slice(0, MAX_BUFFERED_EVENTS)) {
                    if (enqueue({
                        category: 'runtime',
                        target: item?.target || 'background.js',
                        reason: item?.reason || 'uncaught-error',
                        subType: item?.subType || 'background',
                        detail: item?.detail || '',
                        stack: item?.stack || ''
                    })) {
                        added += 1;
                    }
                }
                if (added > 0) void flush();
                return added;
            };
            try {
                return global.navigator?.locks?.request
                    ? await global.navigator.locks.request(BG_QUEUE_KEY, runDrain)
                    : await runDrain();
            } catch {
                return 0;
            }
        }

        function start() {
            if (started || typeof global.addEventListener !== 'function') return;
            started = true;
            global.addEventListener('error', handleCaptureError, true);
            global.addEventListener('unhandledrejection', handleUnhandledRejection);
            if (global.document?.addEventListener) {
                global.document.addEventListener('visibilitychange', () => {
                    if (global.document.visibilityState === 'hidden') void flush();
                });
            }
            global.addEventListener('pagehide', handleVisibilityOrHide);
            global.addEventListener('firebaseManagerReady', () => {
                if (buffer.size > 0) void flush();
            }, { once: true });
            global.addEventListener('authStateChanged', (event) => {
                if (event?.detail?.user) {
                    void drainBackgroundQueue();
                    if (buffer.size > 0) void flush();
                }
            });
            if (getUserId()) {
                void drainBackgroundQueue();
            }
        }

        function pendingCount() {
            return buffer.size;
        }

        function clear() {
            buffer.clear();
            if (flushTimer !== null && typeof global.clearTimeout === 'function') {
                global.clearTimeout(flushTimer);
                flushTimer = null;
            }
        }

        return Object.freeze({
            COLLECTION,
            BG_QUEUE_KEY,
            enqueue,
            flush,
            drainBackgroundQueue,
            start,
            clear,
            pendingCount,
            recordImageError,
            recordSourceError,
            recordApiError,
            recordRuntimeError,
            _internal: Object.freeze({
                epochDay,
                sanitizeText,
                sanitizeStack,
                sanitizeUrlPath,
                extractHost,
                detectPageSlug,
                detectMovieIdFromUrl,
                inferImageRole,
                isIgnoredImageUrl
            })
        });
    }

    const defaultInstance = createCollector();
    const api = Object.freeze({
        ...defaultInstance,
        createCollector,
        COLLECTION
    });

    global.TelemetryService = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (global.document && global.chrome?.runtime?.id && !global.TELEMETRY_SERVICE_MANUAL) {
        api.start();
    }
})(typeof window !== 'undefined' ? window : globalThis);
