/**
 * AdminDiagnostics — «Диагностика» section in the admin panel.
 * Loads batched client error reports from Firestore `clientDiagnostics`
 * (image failures, video source failures, API failures, JS runtime errors),
 * showing userId, movieId, host/provider, reason, counts, and sanitized details.
 *
 * Extends AdminPanelManager (admin.js); loads after AdminWorkspace.js.
 */
(function (global) {
    'use strict';

    const COLLECTION = 'clientDiagnostics';
    const DAY_MS = 86400000;
    const MAX_RENDERED_ROWS = 200;
    const MAX_QUERY_BATCHES = 300;
    const MAX_USER_LOOKUPS = 25;

    const CATEGORY_LABELS = Object.freeze({
        image: 'Картинка',
        source: 'Источник',
        api: 'API',
        runtime: 'JS-ошибка'
    });

    const REASON_LABELS = Object.freeze({
        'load-error': 'не загрузилась',
        offline: 'нет сети',
        http: 'ошибка HTTP',
        timeout: 'таймаут',
        network: 'ошибка сети',
        'rate-limit': 'лимит (429)',
        'quota-exhausted': 'квота исчерпана',
        auth: 'ошибка доступа',
        'non-image-response': 'не картинка',
        'no-playback': 'не запустился',
        'region-blocked': 'блок по региону',
        markup: 'изменилась разметка',
        parse: 'ошибка разбора',
        token: 'токен отклонён',
        stalled: 'зависло воспроизведение',
        'playback-stalled': 'зависло воспроизведение',
        'media-error': 'ошибка медиа',
        'provider-unavailable': 'провайдер недоступен',
        'provider-empty-page': 'пустая страница',
        'provider-content-not-found': 'не найдено у провайдера',
        'provider-http-error': 'ошибка HTTP провайдера',
        'cdn-forbidden': 'доступ к CDN запрещён',
        'provider-unreachable': 'провайдер не отвечает',
        'embed-missing': 'нет embed-фрейма',
        'player-missing': 'плеер не найден',
        'hls-fatal': 'критическая ошибка HLS',
        'source-rejected': 'источник отклонён',
        'network-retries-exhausted': 'поток не загрузился',
        'media-recovery-exhausted': 'видео не декодируется',
        'fatal-error': 'ошибка потока',
        unsupported: 'формат не поддерживается',
        'stream-failed': 'поток прервался',
        'frame-access': 'нет доступа к новому адресу',
        'uncaught-error': 'ошибка скрипта',
        'unhandled-rejection': 'необработанный промис',
        aborted: 'прервано',
        decode: 'ошибка декодирования',
        policy: 'политика безопасности',
        unknown: 'неизвестно'
    });

    const epochDay = (now = Date.now()) => Math.floor(now / DAY_MS);

    function toTimestampMs(value) {
        if (!value) return 0;
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value?.toMillis === 'function') return value.toMillis();
        if (value instanceof Date) return value.getTime();
        if (typeof value?.seconds === 'number') return value.seconds * 1000;
        return 0;
    }

    function flattenDiagnosticDocs(docs) {
        const rows = [];
        for (const doc of docs || []) {
            const data = typeof doc?.data === 'function' ? doc.data() : doc;
            if (!data || !Array.isArray(data.events)) continue;
            const createdAtMs = toTimestampMs(data.createdAt) || ((Number(data.day) || 0) * DAY_MS);
            const base = {
                docId: doc.id || '',
                userId: typeof data.userId === 'string' ? data.userId : '',
                day: Number(data.day) || 0,
                createdAtMs,
                ver: typeof data.ver === 'string' ? data.ver : '',
                page: typeof data.page === 'string' ? data.page : 'unknown',
                online: data.online !== false
            };
            for (const ev of data.events) {
                if (!ev || typeof ev !== 'object') continue;
                rows.push({
                    ...base,
                    category: typeof ev.category === 'string' ? ev.category : 'runtime',
                    target: typeof ev.target === 'string' ? ev.target : 'unknown',
                    reason: typeof ev.reason === 'string' ? ev.reason : 'unknown',
                    count: Number.isInteger(ev.count) && ev.count > 0 ? ev.count : 1,
                    httpStatus: Number.isInteger(ev.httpStatus) ? ev.httpStatus : null,
                    movieId: Number.isInteger(ev.movieId) && ev.movieId > 0 ? ev.movieId : null,
                    subType: typeof ev.subType === 'string' ? ev.subType : '',
                    detail: typeof ev.detail === 'string' ? ev.detail : '',
                    stack: typeof ev.stack === 'string' ? ev.stack : ''
                });
            }
        }
        rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
        return rows;
    }

    function summarizeDiagnosticRows(rows) {
        const byCategory = { image: 0, source: 0, api: 0, runtime: 0 };
        const users = new Set();
        const targetTotals = new Map();
        let totalEvents = 0;

        for (const row of rows || []) {
            const count = Number(row.count) || 1;
            totalEvents += count;
            if (Object.prototype.hasOwnProperty.call(byCategory, row.category)) {
                byCategory[row.category] += count;
            }
            if (row.userId) users.add(row.userId);
            const targetKey = `${row.category}:${row.target}`;
            const current = targetTotals.get(targetKey) || { category: row.category, target: row.target, count: 0 };
            current.count += count;
            targetTotals.set(targetKey, current);
        }

        const topTargets = Array.from(targetTotals.values())
            .sort((a, b) => b.count - a.count)
            .slice(0, 6);

        return {
            totalEvents,
            byCategory,
            uniqueUsers: users.size,
            topTargets
        };
    }

    function filterDiagnosticRows(rows, { category = 'all', query = '', userLookup = null } = {}) {
        const needle = String(query || '').trim().toLowerCase();
        return (rows || []).filter(row => {
            if (category !== 'all' && row.category !== category) return false;
            if (!needle) return true;
            const userLabel = userLookup?.get?.(row.userId) || '';
            const haystack = [
                row.userId,
                userLabel,
                row.movieId ? String(row.movieId) : '',
                row.target,
                row.reason,
                REASON_LABELS[row.reason] || '',
                row.subType,
                row.page,
                row.ver,
                row.detail,
                row.httpStatus ? String(row.httpStatus) : ''
            ].join(' ').toLowerCase();
            return haystack.includes(needle);
        });
    }

    function formatDiagnosticTime(ms) {
        if (!ms) return '—';
        try {
            return new Date(ms).toLocaleString('ru-RU', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch {
            return '—';
        }
    }

    const helpers = Object.freeze({
        COLLECTION,
        CATEGORY_LABELS,
        REASON_LABELS,
        epochDay,
        flattenDiagnosticDocs,
        summarizeDiagnosticRows,
        filterDiagnosticRows,
        formatDiagnosticTime
    });

    global.AdminDiagnosticsHelpers = helpers;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = helpers;
    }

    if (typeof AdminPanelManager === 'undefined') return;

    const proto = AdminPanelManager.prototype;
    const $ = id => document.getElementById(id);

    proto.initDiagnostics = function initDiagnostics() {
        if (this.diagnosticsBound) return;
        this.diagnosticsBound = true;
        this.diagnosticsRows = [];
        this.diagnosticsDays = 7;
        this.diagnosticsCategory = 'all';
        this.diagnosticsQuery = '';

        $('diagnosticsDaysSelect')?.addEventListener('change', (e) => {
            const next = Number(e.target.value);
            this.diagnosticsDays = [1, 7, 14].includes(next) ? next : 7;
            void this.loadDiagnostics(true);
        });

        $('diagnosticsCategoryTabs')?.addEventListener('click', (e) => {
            const btn = e.target.closest('button[data-diag-category]');
            if (!btn) return;
            this.diagnosticsCategory = btn.dataset.diagCategory || 'all';
            document.querySelectorAll('#diagnosticsCategoryTabs button[data-diag-category]').forEach(el => {
                const active = el === btn;
                el.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            this.renderDiagnostics();
        });

        $('diagnosticsSearchInput')?.addEventListener('input', (e) => {
            this.diagnosticsQuery = e.target.value || '';
            clearTimeout(this._diagnosticsSearchTimer);
            this._diagnosticsSearchTimer = setTimeout(() => {
                this._diagnosticsSearchTimer = null;
                this.renderDiagnostics();
            }, 150);
        });
        window.addEventListener('pagehide', () => {
            clearTimeout(this._diagnosticsSearchTimer);
            this._diagnosticsSearchTimer = null;
        }, { once: true });

        $('refreshDiagnosticsBtn')?.addEventListener('click', () => {
            void this.loadDiagnostics(true);
        });

        $('cleanupDiagnosticsBtn')?.addEventListener('click', () => {
            void this.cleanupOldDiagnostics();
        });
    };

    proto.buildDiagnosticsUserLookup = function buildDiagnosticsUserLookup() {
        const map = new Map();
        const addUsers = (list) => {
            if (!Array.isArray(list)) return;
            for (const user of list) {
                const uid = user?.id || user?.uid;
                if (!uid) continue;
                const label = user.displayName || (user.username ? `@${user.username}` : '') || user.email || '';
                if (label) map.set(uid, label);
            }
        };
        addUsers(this.cacheService?.getCachedUsers?.());
        addUsers(this.users);
        if (this.diagnosticsUserCache instanceof Map) {
            for (const [uid, label] of this.diagnosticsUserCache.entries()) {
                if (label && !map.has(uid)) map.set(uid, label);
            }
        }
        return map;
    };

    proto.hydrateDiagnosticsUsers = async function hydrateDiagnosticsUsers(rows) {
        const db = global.firebaseManager?.db;
        if (!db || !Array.isArray(rows) || rows.length === 0) return;
        if (!(this.diagnosticsUserCache instanceof Map)) {
            this.diagnosticsUserCache = new Map();
        }
        const known = this.buildDiagnosticsUserLookup();
        const missing = [];
        for (const row of rows) {
            if (row.userId && !known.has(row.userId) && !this.diagnosticsUserCache.has(row.userId)) {
                missing.push(row.userId);
                this.diagnosticsUserCache.set(row.userId, '');
                if (missing.length >= MAX_USER_LOOKUPS) break;
            }
        }
        if (missing.length === 0) return;

        let resolvedAny = false;
        const docIdField = global.firebase?.firestore?.FieldPath?.documentId?.();
        if (docIdField && typeof db.collection('users').where === 'function') {
            const chunks = [];
            for (let i = 0; i < missing.length; i += 10) {
                chunks.push(missing.slice(i, i + 10));
            }
            await Promise.allSettled(chunks.map(async (chunk) => {
                try {
                    const snap = await db.collection('users').where(docIdField, 'in', chunk).get();
                    snap.forEach(doc => {
                        const data = doc.data() || {};
                        const label = data.displayName || (data.username ? `@${data.username}` : '') || data.email || '';
                        if (label) {
                            this.diagnosticsUserCache.set(doc.id, label);
                            resolvedAny = true;
                        }
                    });
                } catch {
                    // Fallback to individual gets for this chunk if `in` query is unavailable
                    await Promise.allSettled(chunk.map(async (uid) => {
                        try {
                            const snap = await db.collection('users').doc(uid).get();
                            if (!snap?.exists) return;
                            const data = snap.data() || {};
                            const label = data.displayName || (data.username ? `@${data.username}` : '') || data.email || '';
                            if (label) {
                                this.diagnosticsUserCache.set(uid, label);
                                resolvedAny = true;
                            }
                        } catch {
                            // Ignore individual lookup errors
                        }
                    }));
                }
            }));
        } else {
            await Promise.allSettled(missing.map(async (uid) => {
                try {
                    const snap = await db.collection('users').doc(uid).get();
                    if (!snap?.exists) return;
                    const data = snap.data() || {};
                    const label = data.displayName || (data.username ? `@${data.username}` : '') || data.email || '';
                    if (label) {
                        this.diagnosticsUserCache.set(uid, label);
                        resolvedAny = true;
                    }
                } catch {
                    // Ignore individual lookup errors
                }
            }));
        }
        if (resolvedAny) this.renderDiagnostics();
    };

    proto.loadDiagnostics = async function loadDiagnostics(force = false) {
        this.initDiagnostics();
        if (this.diagnosticsRequest && !force) return this.diagnosticsRequest;
        if (this.diagnosticsLoaded && !force) {
            this.renderDiagnostics();
            return null;
        }

        const db = global.firebaseManager?.db;
        const meta = $('diagnosticsMeta');
        const refreshBtn = $('refreshDiagnosticsBtn');
        if (!db) {
            if (meta) meta.textContent = 'База данных недоступна';
            return null;
        }

        if (meta) meta.textContent = 'Загрузка…';
        if (refreshBtn) refreshBtn.disabled = true;

        const days = this.diagnosticsDays || 7;
        const minDay = epochDay() - Math.max(0, days - 1);

        this.diagnosticsRequest = db.collection(COLLECTION)
            .where('day', '>=', minDay)
            .orderBy('day', 'desc')
            .limit(MAX_QUERY_BATCHES)
            .get()
            .then(snapshot => {
                const docs = [];
                snapshot.forEach(doc => docs.push(doc));
                this.diagnosticsBatchCapped = docs.length >= MAX_QUERY_BATCHES;
                this.diagnosticsRows = flattenDiagnosticDocs(docs);
                this.diagnosticsLoaded = true;
                this.renderDiagnostics();
                void this.hydrateDiagnosticsUsers(this.diagnosticsRows);
            })
            .catch(error => {
                console.error('[AdminDiagnostics] Failed to load diagnostics:', error);
                if (meta) meta.textContent = 'Не удалось загрузить диагностику';
                const tbody = $('diagnosticsRows');
                if (tbody) {
                    tbody.replaceChildren();
                    const tr = document.createElement('tr');
                    const td = document.createElement('td');
                    td.colSpan = 7;
                    td.className = 'admin-note';
                    td.textContent = 'Ошибка загрузки данных. Проверьте права доступа или попробуйте позже.';
                    tr.append(td);
                    tbody.append(tr);
                }
            })
            .finally(() => {
                this.diagnosticsRequest = null;
                if (refreshBtn) refreshBtn.disabled = false;
            });

        return this.diagnosticsRequest;
    };

    proto.renderDiagnostics = function renderDiagnostics() {
        const userLookup = this.buildDiagnosticsUserLookup();
        const allRows = Array.isArray(this.diagnosticsRows) ? this.diagnosticsRows : [];
        const summary = summarizeDiagnosticRows(allRows);
        const filtered = filterDiagnosticRows(allRows, {
            category: this.diagnosticsCategory,
            query: this.diagnosticsQuery,
            userLookup
        });

        const setText = (id, value) => {
            const el = $(id);
            if (el) el.textContent = String(value);
        };

        setText('diagStatTotal', summary.totalEvents.toLocaleString('ru-RU'));
        setText('diagStatImage', summary.byCategory.image.toLocaleString('ru-RU'));
        setText('diagStatSource', summary.byCategory.source.toLocaleString('ru-RU'));
        setText('diagStatApi', summary.byCategory.api.toLocaleString('ru-RU'));
        setText('diagStatRuntime', summary.byCategory.runtime.toLocaleString('ru-RU'));
        setText('diagStatUsers', summary.uniqueUsers.toLocaleString('ru-RU'));

        const navCount = $('adminNavDiagnosticsCount');
        if (navCount) {
            navCount.textContent = summary.totalEvents > 0 ? String(summary.totalEvents) : '';
        }

        const meta = $('diagnosticsMeta');
        if (meta) {
            const capNote = this.diagnosticsBatchCapped ? ` · лимит ${MAX_QUERY_BATCHES} пакетов` : '';
            meta.textContent = filtered.length
                ? `Записей: ${filtered.length}${filtered.length > MAX_RENDERED_ROWS ? ` (показаны последние ${MAX_RENDERED_ROWS})` : ''}${capNote}`
                : 'Сбоев за выбранный период нет';
        }

        // Render top failing targets
        const topEl = $('diagnosticsTopTargets');
        if (topEl) {
            topEl.replaceChildren();
            if (summary.topTargets.length === 0) {
                const empty = document.createElement('span');
                empty.className = 'result-count';
                empty.textContent = 'Пока нет проблемных доменов или источников';
                topEl.append(empty);
            } else {
                for (const item of summary.topTargets) {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'chip';
                    chip.title = 'Нажмите, чтобы отфильтровать по этому источнику';
                    const label = document.createElement('span');
                    label.className = 'diagnostics-top-chip-name';
                    label.textContent = item.target;
                    const count = document.createElement('span');
                    count.className = 'diagnostics-top-chip-count';
                    count.textContent = `×${item.count}`;
                    chip.append(label, count);
                    chip.addEventListener('click', () => {
                        const input = $('diagnosticsSearchInput');
                        if (input) input.value = item.target;
                        this.diagnosticsQuery = item.target;
                        this.renderDiagnostics();
                    });
                    topEl.append(chip);
                }
            }
        }

        // Render table rows
        const tbody = $('diagnosticsRows');
        if (!tbody) return;
        tbody.replaceChildren();

        if (filtered.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 7;
            td.className = 'admin-note';
            td.textContent = allRows.length
                ? 'По текущему фильтру ничего не найдено.'
                : 'За выбранный период автоматических ошибок не зафиксировано.';
            tr.append(td);
            tbody.append(tr);
            return;
        }

        const fragment = document.createDocumentFragment();
        for (const row of filtered.slice(0, MAX_RENDERED_ROWS)) {
            const tr = document.createElement('tr');

            // 1. Time + version/page
            const tdTime = document.createElement('td');
            const timeMain = document.createElement('div');
            timeMain.className = 'diagnostics-cell-primary';
            timeMain.textContent = formatDiagnosticTime(row.createdAtMs);
            const timeSub = document.createElement('div');
            timeSub.className = 'user-email';
            timeSub.textContent = `${row.page}${row.ver ? ` · v${row.ver}` : ''}`;
            tdTime.append(timeMain, timeSub);

            // 2. Category
            const tdCat = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = `tag`;
            badge.textContent = CATEGORY_LABELS[row.category] || row.category;
            tdCat.append(badge);

            // 3. Target + subType
            const tdTarget = document.createElement('td');
            const targetMain = document.createElement('div');
            targetMain.className = 'diagnostics-cell-primary';
            targetMain.textContent = row.target;
            tdTarget.append(targetMain);
            if (row.subType) {
                const targetSub = document.createElement('div');
                targetSub.className = 'user-email';
                targetSub.textContent = row.subType;
                tdTarget.append(targetSub);
            }

            // 4. Reason + HTTP status + count
            const tdReason = document.createElement('td');
            const reasonText = REASON_LABELS[row.reason] || row.reason;
            const reasonMain = document.createElement('div');
            reasonMain.className = 'diagnostics-cell-primary';
            reasonMain.textContent = row.httpStatus ? `${reasonText} (${row.httpStatus})` : reasonText;
            const reasonSub = document.createElement('div');
            reasonSub.className = 'user-email';
            reasonSub.textContent = `×${row.count}${row.online === false ? ' · офлайн' : ''}`;
            tdReason.append(reasonMain, reasonSub);

            // 5. User
            const tdUser = document.createElement('td');
            const displayName = userLookup.get(row.userId);
            const userMain = document.createElement('div');
            userMain.className = 'diagnostics-cell-primary';
            userMain.textContent = displayName || (row.userId ? `${row.userId.slice(0, 8)}…` : '—');
            userMain.title = row.userId || '';
            tdUser.append(userMain);
            if (row.userId) {
                const userSub = document.createElement('div');
                userSub.className = 'admin-code';
                userSub.textContent = row.userId.slice(0, 10);
                userSub.title = row.userId;
                tdUser.append(userSub);
            }

            // 6. Movie ID
            const tdMovie = document.createElement('td');
            if (row.movieId) {
                const link = document.createElement('a');
                link.className = 'admin-link';
                link.href = `../movie-details/movie-details.html?movieId=${encodeURIComponent(String(row.movieId))}`;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = `#${row.movieId}`;
                tdMovie.append(link);
            } else {
                tdMovie.textContent = '—';
            }

            // 7. Details / stack
            const tdDetail = document.createElement('td');
            if (row.detail || row.stack) {
                const details = document.createElement('details');
                details.className = 'diagnostics-details';
                const summaryEl = document.createElement('summary');
                summaryEl.textContent = row.detail ? row.detail.slice(0, 64) + (row.detail.length > 64 ? '…' : '') : 'Стек ошибки';
                const pre = document.createElement('pre');
                pre.className = 'diagnostics-pre';
                pre.textContent = [row.detail, row.stack].filter(Boolean).join('\n\n');
                details.append(summaryEl, pre);
                tdDetail.append(details);
            } else {
                tdDetail.textContent = '—';
            }

            tr.append(tdTime, tdCat, tdTarget, tdReason, tdUser, tdMovie, tdDetail);
            fragment.append(tr);
        }
        tbody.append(fragment);
    };

    proto.cleanupOldDiagnostics = async function cleanupOldDiagnostics() {
        const db = global.firebaseManager?.db;
        if (!db) return;

        const confirmed = typeof global.ConfirmDialog?.confirm === 'function'
            ? await global.ConfirmDialog.confirm({
                title: 'Очистить старую диагностику',
                message: 'Удалить из Firestore все записи диагностики старше 14 дней?',
                confirmLabel: 'Удалить',
                cancelLabel: 'Отмена',
                variant: 'danger'
            })
            : false;
        if (!confirmed) return;

        const btn = $('cleanupDiagnosticsBtn');
        const meta = $('diagnosticsMeta');
        if (btn) btn.disabled = true;
        if (meta) meta.textContent = 'Удаляем старые записи…';

        try {
            const cutoff = epochDay() - 14;
            const snapshot = await db.collection(COLLECTION).where('day', '<', cutoff).limit(200).get();
            if (snapshot.empty) {
                if (meta) meta.textContent = 'Записей старше 14 дней не найдено';
                return;
            }
            const batch = db.batch();
            snapshot.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
            if (meta) meta.textContent = `Удалено старых пакетов: ${snapshot.size}`;
            await this.loadDiagnostics(true);
        } catch (error) {
            console.error('[AdminDiagnostics] Cleanup failed:', error);
            if (meta) meta.textContent = 'Не удалось удалить старые записи';
        } finally {
            if (btn) btn.disabled = false;
        }
    };
})(typeof window !== 'undefined' ? window : globalThis);
